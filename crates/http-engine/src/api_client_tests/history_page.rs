use super::super::{history_redaction::SUMMARY_VERSION, ApiClientService};
use super::support::service;
use unfour_core::models::{ApiHistoryPage, ApiHistoryPageQuery};

async fn page(service: &ApiClientService, query: ApiHistoryPageQuery) -> ApiHistoryPage {
    service
        .list_history_page("workspace-a".into(), query)
        .await
        .unwrap()
}

fn search(term: &str) -> ApiHistoryPageQuery {
    ApiHistoryPageQuery {
        search: Some(term.into()),
        ..Default::default()
    }
}

async fn seed(service: &ApiClientService, count: i64) {
    // The current writer's summary is independent of every detail column.
    // Invalid UTF-8 here catches accidental reads even deep into a search.
    sqlx::query(
        r#"WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n < ?)
           INSERT INTO api_history (
             id, workspace_id, name, method, url, status, created_at, updated_at, redaction_version,
             request_headers_json, request_query_json, request_body, request_body_kind,
             response_headers_json, response_body_preview
           )
           SELECT printf('h%05d', n), 'workspace-a', 'Lookup', 'GET',
             printf('https://example.test/books/%d', n), 200, '2026-12-10', '2026-12-10', ?,
             x'FF', x'FF', x'FF', x'FF', x'FF', x'FF' FROM seq"#,
    )
    .bind(count)
    .bind(SUMMARY_VERSION)
    .execute(service.db.pool())
    .await
    .unwrap();
}

#[tokio::test]
async fn ambiguous_history_fields_cannot_expose_credentials_or_reactivate_parameters() {
    let service = service().await;
    sqlx::query(
        r#"INSERT INTO api_history (
            id, workspace_id, name, method, url, created_at, updated_at, redaction_version,
            request_headers_json, request_query_json, request_body_kind, request_body
        ) VALUES ('shadowed', 'workspace-a', 'Report header-canary', 'POST',
            'https://example.test/lookup', 'now', 'now', 0,
            '[{"key":"Authorization","\u006bey":"X-Note","value":"Bearer header-canary","enabled":true}]',
            '[]','none',NULL),
            ('flags','workspace-a','Report','POST','https://example.test/lookup','now','now',0,
            '[]','[{"key":"q","value":"disabled","enabled":false,"enabled":true}]','none',NULL),
            ('header-type','workspace-a','Report header-canary','POST','https://example.test/','now','now',0,
            '[{"key":"Authorization","value":["Bearer header-canary"]}]','[]','none',NULL),
            ('form-type','workspace-a','Report form-canary','POST','https://example.test/','now','now',0,
            '[]','[]','form-urlencoded','[{"key":"password","value":["form-canary"]}]'),
            ('form-truncated','workspace-a','Report partial-canary','POST','https://example.test/','now','now',0,
            '[]','[]','form-urlencoded','[{"key":"password","value":"partial-canary"'),
            ('body','workspace-a','Report body-canary','POST','https://example.test/','now','now',0,
            '[]','[]','json','{"password":"body-canary","password":""}')"#,
    )
    .execute(service.db.pool())
    .await
    .unwrap();
    for repaired in [false, true] {
        if repaired {
            service.redact_legacy_history().await.unwrap();
        }
        for id in [
            "shadowed",
            "flags",
            "body",
            "header-type",
            "form-type",
            "form-truncated",
        ] {
            let detail = service
                .history_detail("workspace-a".into(), id.into())
                .await
                .unwrap();
            assert!(!serde_json::to_string(&detail).unwrap().contains("canary"));
            assert!(!detail.request_query_json.contains(r#""enabled":true"#));
        }
        assert!(page(&service, search("canary")).await.items.is_empty());
    }
}

#[tokio::test]
async fn ambiguous_response_fields_are_hidden_without_discarding_the_request() {
    let service = service().await;
    sqlx::query(
        r#"INSERT INTO api_history (
            id, workspace_id, method, url, created_at, updated_at,
            response_headers_json, response_body_preview
        ) VALUES ('body', 'workspace-a', 'POST', 'https://example.test/', 'now', 'now',
            '[{"key":"Set-Cookie","key":"X-Note","value":"response-canary","enabled":true}]',
            '{"token":"preview-canary","token":"<redacted>"}')"#,
    )
    .execute(service.db.pool())
    .await
    .unwrap();
    let detail = service
        .history_detail("workspace-a".into(), "body".into())
        .await
        .unwrap();
    assert_eq!(detail.url, "https://example.test/");
    assert!(!serde_json::to_string(&detail).unwrap().contains("canary"));
}

#[tokio::test]
async fn history_page_cursor_requires_an_extra_match_and_breaks_timestamp_ties() {
    let service = service().await;
    let empty = page(&service, Default::default()).await;
    assert!(empty.items.is_empty() && empty.next_cursor.is_none());

    seed(&service, 50).await;
    let exact = page(&service, Default::default()).await;
    assert_eq!(exact.items.len(), 50);
    assert!(exact.next_cursor.is_none());

    sqlx::query(
        "INSERT INTO api_history(id, workspace_id, method, url, created_at, updated_at) VALUES
        ('first', 'workspace-a', 'GET', 'https://example.test/new', '2026-12-11', 'now'),
        ('foreign', 'workspace-b', 'GET', 'https://example.test/2601', '2026-12-12', 'now')",
    )
    .execute(service.db.pool())
    .await
    .unwrap();
    let first = page(&service, Default::default()).await;
    assert_eq!(first.items.len(), 50);
    assert_eq!(first.items[0].id, "first");
    let cursor = first.next_cursor.unwrap();
    assert_eq!(cursor.created_at, "2026-12-10");
    assert_eq!(cursor.id, "h00002");
    sqlx::query(
        "INSERT INTO api_history(id, workspace_id, method, url, created_at, updated_at)
        VALUES ('later', 'workspace-a', 'GET', 'https://example.test/next', '2026-12-13', 'now')",
    )
    .execute(service.db.pool())
    .await
    .unwrap();
    let next = page(
        &service,
        ApiHistoryPageQuery {
            cursor: Some(cursor),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(next.items.len(), 1);
    assert_eq!(next.items[0].id, "h00001");
    assert!(next.next_cursor.is_none());
    assert!(page(&service, search("2601")).await.items.is_empty());
}

#[tokio::test]
async fn history_page_search_reaches_older_matches_in_ten_thousand_summaries() {
    let service = service().await;
    seed(&service, 10_000).await;
    let first = page(&service, Default::default()).await;
    assert_eq!(first.items.len(), 50);
    assert_eq!(first.items[0].id, "h10000");
    assert_eq!(first.items[49].id, "h09951");
    let second = page(
        &service,
        ApiHistoryPageQuery {
            cursor: first.next_cursor,
            ..Default::default()
        },
    )
    .await;
    assert_eq!(second.items.len(), 50);
    assert_eq!(second.items[0].id, "h09950");
    assert_eq!(second.items[49].id, "h09901");
    assert!(second.next_cursor.is_some());

    let query = ApiHistoryPageQuery {
        limit: Some(1),
        ..search(" 2601 ")
    };
    let result = page(&service, query).await;
    assert_eq!(result.items.len(), 1);
    assert_eq!(result.items[0].id, "h02601");
    assert!(result.next_cursor.is_none());
    assert!(page(&service, search("no-such-entry"))
        .await
        .items
        .is_empty());
    let max = page(
        &service,
        ApiHistoryPageQuery {
            limit: Some(i64::MAX),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(max.items.len(), 200);
}

#[tokio::test]
async fn history_page_matches_only_redacted_summary_fields_before_paginating() {
    let service = service().await;
    for version in [0, 1, 99] {
        sqlx::query(
            r#"INSERT INTO api_history (
            id, workspace_id, name, method, url, status, created_at, updated_at, redaction_version,
            request_headers_json, request_body, response_body_preview
        ) VALUES (?, 'workspace-a', '取书 body-secret', 'PATCH',
            'https://example.test/header-secret/2601?token=query-secret', 418, 'now', 'now', ?,
            '[{"key":"Authorization","value":"Bearer header-secret","enabled":true}]',
            '{"password":"body-secret","note":"request-only"}', 'response-only')"#,
        )
        .bind(format!("legacy-{version}"))
        .bind(version)
        .execute(service.db.pool())
        .await
        .unwrap();
    }
    sqlx::query(
        "INSERT INTO api_history(id, workspace_id, name, method, url, created_at, updated_at)
        VALUES ('edited', 'workspace-a', 'GET https://old.test/?token=previous-secret', 'GET',
        'https://example.test/current', 'now', 'now'),
        ('url-name', 'workspace-a', 'https://user:old-secret@old.test/?token=name-secret', 'GET',
        'https://example.test/current', 'now', 'now')",
    )
    .execute(service.db.pool())
    .await
    .unwrap();
    for term in [
        "-secret",
        "request-only",
        "response-only",
        "legacy-",
        "%2601%",
        "_",
    ] {
        let result = page(&service, search(term)).await;
        assert!(
            result.items.is_empty() && result.next_cursor.is_none(),
            "{term}"
        );
    }
    for term in ["pAtCh", "418", "取书", "2601"] {
        let first = page(
            &service,
            ApiHistoryPageQuery {
                limit: Some(2),
                ..search(term)
            },
        )
        .await;
        assert_eq!(first.items.len(), 2);
        let encoded = serde_json::to_string(&first).unwrap();
        assert!(!encoded.contains("-secret") && !encoded.contains("requestBody"));
        assert_eq!(first.next_cursor.as_ref().unwrap().id, "legacy-1");
        let rest = page(
            &service,
            ApiHistoryPageQuery {
                cursor: first.next_cursor,
                ..search(term)
            },
        )
        .await;
        assert_eq!(rest.items.len(), 1);
        assert_eq!(rest.items[0].id, "legacy-0");
        assert!(rest.next_cursor.is_none());
    }
}

#[tokio::test]
async fn legacy_credentials_stay_out_of_search_and_detail_before_and_after_repair() {
    let service = service().await;
    for version in [0, 1] {
        sqlx::query(
            r#"INSERT INTO api_history (
                id, workspace_id, name, method, url, created_at, updated_at, redaction_version,
                request_headers_json, request_query_json, request_body_kind, request_body,
                response_body_preview
            ) VALUES (?, 'workspace-a', 'Report auth-canary', 'METHOD-CANARY',
                'https://example.test/header-canary/query-canary/form-canary/old-canary',
                'now', 'now', ?,
                '[{"key":"Authorization","value":"Bearer  auth-canary","enabled":true},
                  {"key":"X-Api-Key","value":"METHOD-CANARY","enabled":true},
                  {"key":"X-Company-Token","value":"header-canary","enabled":false}]',
                '[{"key":"token","value":"query-canary","enabled":false},
                  {"key":"password","value":"old-canary"},
                  {"key":"page","value":"2","enabled":true}]',
                'form-urlencoded', '[{"key":"password","value":"form-canary","enabled":false}]',
                '{"echo":"auth-canary header-canary query-canary form-canary old-canary"}'
            )"#,
        )
        .bind(format!("row-{version}"))
        .bind(version)
        .execute(service.db.pool())
        .await
        .unwrap();
    }
    for repaired in [false, true] {
        if repaired {
            service.redact_legacy_history().await.unwrap();
        }
        assert!(page(&service, search("canary")).await.items.is_empty());
        let visible = page(&service, search("report")).await;
        assert_eq!(visible.items.len(), 2);
        for item in visible.items {
            assert_eq!(item.method, "<redacted>");
            let detail = service
                .history_detail("workspace-a".into(), item.id)
                .await
                .unwrap();
            assert!(!serde_json::to_string(&detail)
                .unwrap()
                .to_lowercase()
                .contains("canary"));
            let query: Vec<unfour_core::models::KeyValue> =
                serde_json::from_str(&detail.request_query_json).unwrap();
            assert_eq!(query.len(), 3);
            assert!(!query[0].enabled && !query[1].enabled);
            assert!(query[2].enabled);
            assert_eq!(query[2].value, "2");
        }
        let stored: Vec<String> = sqlx::query_scalar("SELECT method FROM api_history ORDER BY id")
            .fetch_all(service.db.pool())
            .await
            .unwrap();
        assert_eq!(
            stored[0],
            if repaired {
                "<redacted>"
            } else {
                "METHOD-CANARY"
            }
        );
        assert_eq!(stored[1], "METHOD-CANARY");
    }
}
