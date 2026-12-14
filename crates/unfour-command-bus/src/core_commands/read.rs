use crate::{
    truncate_url_preview, ActivityItem, ActivityListResult, ApiCollectionListResult,
    ApiCollectionSummary, ApiEnvironmentListResult, ApiHistoryDetailResult, ApiHistoryListResult,
    ApiRequestDetailResult, ApiRequestListResult, ApiRequestSummary, AppResult, CommandBus,
    ConnectionListResult, ConnectionType, CurrentWorkspaceResult, ReadCommand, ReadCommandResult,
    SafeConnection, SafeConnectionSummary, WorkspaceListResult, WorkspaceState, WorkspaceSummary,
    DEFAULT_ACTIVITY_LIMIT, MAX_ACTIVITY_LIMIT,
};

impl CommandBus {
    pub(crate) async fn read_workspace_state(&self) -> AppResult<WorkspaceState> {
        self.workspace.state_read_only().await
    }

    pub async fn execute_read(&self, command: ReadCommand) -> AppResult<ReadCommandResult> {
        match command {
            ReadCommand::CurrentWorkspace => {
                let state = self.read_workspace_state().await?;
                let workspace = state
                    .workspaces
                    .into_iter()
                    .find(|workspace| workspace.id == state.active_workspace_id)
                    .ok_or_else(|| {
                        unfour_core::AppError::NotFound(
                            "active workspace is not available".to_string(),
                        )
                    })?;

                Ok(ReadCommandResult::CurrentWorkspace(
                    CurrentWorkspaceResult {
                        workspace_id: workspace.id,
                        workspace_name: workspace.name,
                        environment_type: workspace.environment_type,
                        mcp_policy: workspace.mcp_policy,
                        workspace_root: None,
                        mode: "local".to_string(),
                        source: "command-bus".to_string(),
                    },
                ))
            }
            ReadCommand::ListWorkspaces => {
                let state = self.read_workspace_state().await?;
                let active_workspace_id = state.active_workspace_id.clone();
                let workspaces = state
                    .workspaces
                    .into_iter()
                    .map(|workspace| WorkspaceSummary {
                        is_active: workspace.id == active_workspace_id,
                        id: workspace.id,
                        name: workspace.name,
                        is_default: workspace.is_default,
                        last_opened_at: workspace.last_opened_at,
                        environment_type: workspace.environment_type,
                        mcp_policy: workspace.mcp_policy,
                    })
                    .collect::<Vec<_>>();

                Ok(ReadCommandResult::Workspaces(WorkspaceListResult {
                    count: workspaces.len(),
                    workspaces,
                    active_workspace_id,
                    source: "command-bus".to_string(),
                }))
            }
            ReadCommand::ListConnections { connection_type } => {
                let workspace_id = self.read_workspace_state().await?.active_workspace_id;
                self.read_connections(workspace_id, connection_type).await
            }
            ReadCommand::ListConnectionsInWorkspace {
                workspace_id,
                connection_type,
            } => self.read_connections(workspace_id, connection_type).await,
            ReadCommand::ApiListCollections { workspace_id } => {
                let ws_id = self.resolve_read_workspace(workspace_id).await?;
                let collections = self.api_client.list_collections(ws_id.clone()).await?;
                let requests = self.api_client.list_saved_requests(ws_id.clone()).await?;

                let mut request_counts: std::collections::BTreeMap<String, usize> =
                    std::collections::BTreeMap::new();
                for request in &requests {
                    *request_counts
                        .entry(request.collection_id.clone())
                        .or_insert(0) += 1;
                }

                let summaries = collections
                    .into_iter()
                    .map(|collection| {
                        let count = request_counts.remove(&collection.id).unwrap_or(0);
                        ApiCollectionSummary {
                            id: collection.id,
                            name: collection.name,
                            request_count: count,
                            workspace_id: collection.workspace_id,
                        }
                    })
                    .collect::<Vec<_>>();

                Ok(ReadCommandResult::ApiCollections(ApiCollectionListResult {
                    count: summaries.len(),
                    collections: summaries,
                    source: "command-bus".to_string(),
                }))
            }
            ReadCommand::ApiListRequests {
                workspace_id,
                collection_id,
            } => {
                let ws_id = self.resolve_read_workspace(workspace_id).await?;
                let requests = self.api_client.list_saved_requests(ws_id.clone()).await?;

                let filtered: Vec<_> = if let Some(ref cid) = collection_id {
                    let cid = cid.trim();
                    requests
                        .into_iter()
                        .filter(|r| r.collection_id == cid)
                        .collect()
                } else {
                    requests
                };

                let summaries = filtered
                    .into_iter()
                    .map(|r| {
                        let header_count =
                            serde_json::from_str::<Vec<serde_json::Value>>(&r.headers_json)
                                .map(|v| v.len())
                                .unwrap_or(0);
                        let has_body = r.body.as_ref().is_some_and(|b| !b.is_empty());
                        let (name, url) = crate::saved_request_summary(&r);
                        let url_preview = truncate_url_preview(&url);
                        ApiRequestSummary {
                            id: r.id,
                            name,
                            method: r.method,
                            url_preview,
                            collection_id: r.collection_id,
                            workspace_id: r.workspace_id,
                            has_body,
                            header_count,
                        }
                    })
                    .collect::<Vec<_>>();

                Ok(ReadCommandResult::ApiRequests(ApiRequestListResult {
                    count: summaries.len(),
                    requests: summaries,
                    source: "command-bus".to_string(),
                }))
            }
            ReadCommand::ApiGetRequest { request_id } => {
                let request = self.api_client.get_saved_request(&request_id).await?;
                Ok(ReadCommandResult::ApiRequest(ApiRequestDetailResult {
                    request,
                    source: "command-bus".to_string(),
                }))
            }
            ReadCommand::ApiListHistory {
                workspace_id,
                limit,
            } => {
                let ws_id = self.resolve_read_workspace(workspace_id).await?;
                let history = self.api_client.list_history(ws_id, limit).await?;
                Ok(ReadCommandResult::ApiHistory(ApiHistoryListResult {
                    count: history.len(),
                    history,
                    source: "command-bus".to_string(),
                }))
            }
            ReadCommand::ApiGetHistory {
                workspace_id,
                history_id,
            } => {
                let ws_id = self.resolve_read_workspace(workspace_id).await?;
                let detail = self.api_client.history_detail(ws_id, history_id).await?;
                Ok(ReadCommandResult::ApiHistoryDetailResult(
                    ApiHistoryDetailResult {
                        detail,
                        source: "command-bus".to_string(),
                    },
                ))
            }
            ReadCommand::ApiListEnvironments { workspace_id } => {
                let ws_id = self.resolve_read_workspace(workspace_id).await?;
                let environments = self.api_environments_list(ws_id).await?;
                Ok(ReadCommandResult::ApiEnvironments(
                    ApiEnvironmentListResult {
                        count: environments.len(),
                        environments,
                        source: "command-bus".to_string(),
                    },
                ))
            }
            ReadCommand::ListActivity {
                workspace_id,
                limit,
            } => {
                let ws_id = self.resolve_read_workspace(workspace_id).await?;
                let limit = limit
                    .unwrap_or(DEFAULT_ACTIVITY_LIMIT)
                    .clamp(1, MAX_ACTIVITY_LIMIT);
                let entries = self.activity_log.list_recent(Some(&ws_id), limit).await?;
                let activity = entries
                    .into_iter()
                    .map(|entry| ActivityItem {
                        id: entry.id,
                        workspace_id: entry.workspace_id,
                        action: entry.action,
                        target: entry.target,
                        details: serde_json::from_str(&entry.details_json)
                            .unwrap_or(serde_json::Value::Null),
                        created_at: entry.created_at,
                    })
                    .collect::<Vec<_>>();
                Ok(ReadCommandResult::Activity(ActivityListResult {
                    count: activity.len(),
                    activity,
                    source: "command-bus".to_string(),
                }))
            }
        }
    }

    async fn resolve_read_workspace(&self, workspace_id: Option<String>) -> AppResult<String> {
        match workspace_id {
            Some(id) => Ok(id),
            None => Ok(self.read_workspace_state().await?.active_workspace_id),
        }
    }

    async fn read_connections(
        &self,
        workspace_id: String,
        connection_type: ConnectionType,
    ) -> AppResult<ReadCommandResult> {
        let mut connections = Vec::new();

        if matches!(
            connection_type,
            ConnectionType::All | ConnectionType::Database
        ) {
            connections.extend(
                self.list_database_connections(workspace_id.clone())
                    .await?
                    .into_iter()
                    .map(|connection| SafeConnection {
                        id: connection.id,
                        name: connection.name,
                        connection_type: "database".to_string(),
                        workspace_id: connection.workspace_id,
                        safe_summary: SafeConnectionSummary {
                            host: connection.host,
                            database_type: Some(connection.driver),
                            api_base_url: None,
                        },
                    }),
            );
        }

        if matches!(connection_type, ConnectionType::All | ConnectionType::Redis) {
            connections.extend(
                self.list_redis_connections(&workspace_id)
                    .await?
                    .into_iter()
                    .map(|record| SafeConnection {
                        id: record.id,
                        name: record.name,
                        connection_type: "redis".into(),
                        workspace_id: record.workspace_id,
                        safe_summary: SafeConnectionSummary {
                            host: Some(record.host),
                            database_type: Some("redis".into()),
                            api_base_url: None,
                        },
                    }),
            );
        }
        if matches!(connection_type, ConnectionType::All | ConnectionType::Ssh) {
            connections.extend(
                self.list_ssh_connections(workspace_id)
                    .await?
                    .into_iter()
                    .map(|connection| SafeConnection {
                        id: connection.id,
                        name: connection.name,
                        connection_type: "ssh".to_string(),
                        workspace_id: connection.workspace_id,
                        safe_summary: SafeConnectionSummary {
                            host: Some(connection.host),
                            database_type: None,
                            api_base_url: None,
                        },
                    }),
            );
        }

        Ok(ReadCommandResult::Connections(ConnectionListResult {
            count: connections.len(),
            connections,
            source: "command-bus".to_string(),
        }))
    }
}
