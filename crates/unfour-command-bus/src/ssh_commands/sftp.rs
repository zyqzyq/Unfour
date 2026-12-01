use crate::{
    transaction::CommandActivity, AppResult, CommandBus, SftpCancelTransferInput, SftpDeleteInput,
    SftpDirectoryListing, SftpFileEntry, SftpMutationResult, SftpOpenResult, SftpPathInput,
    SftpRenameInput, SftpSessionInput, SftpTransferInput, SftpTransferState,
};

impl CommandBus {
    pub async fn open_ssh_sftp(&self, input: SftpSessionInput) -> AppResult<SftpOpenResult> {
        self.ssh.sftp_open(input).await
    }

    pub async fn list_ssh_sftp_directory(
        &self,
        input: SftpPathInput,
    ) -> AppResult<SftpDirectoryListing> {
        self.ssh.sftp_list_directory(input).await
    }

    /// Ephemeral read: deliberately bypasses activity and transfer recording.
    pub async fn preview_ssh_sftp_text(
        &self,
        input: SftpPathInput,
    ) -> AppResult<unfour_core::models::SftpTextPreview> {
        self.ssh.sftp_preview_text(input).await
    }

    pub async fn stat_ssh_sftp_path(&self, input: SftpPathInput) -> AppResult<SftpFileEntry> {
        self.ssh.sftp_stat(input).await
    }

    pub async fn create_ssh_sftp_directory(
        &self,
        input: SftpPathInput,
    ) -> AppResult<SftpMutationResult> {
        let workspace_id = input.workspace_id.clone();
        let session_id = input.session_id.clone();
        self.ssh.sftp_create_directory(input).await?;
        Ok(self
            .finish_sftp_mutation(
                workspace_id,
                session_id,
                "ssh.sftp.mkdir",
                "sftp_mkdir",
                serde_json::json!({}),
            )
            .await)
    }

    pub async fn rename_ssh_sftp_path(
        &self,
        input: SftpRenameInput,
    ) -> AppResult<SftpMutationResult> {
        let workspace_id = input.workspace_id.clone();
        let session_id = input.session_id.clone();
        self.ssh.sftp_rename(input).await?;
        Ok(self
            .finish_sftp_mutation(
                workspace_id,
                session_id,
                "ssh.sftp.rename",
                "sftp_rename",
                serde_json::json!({}),
            )
            .await)
    }

    pub async fn delete_ssh_sftp_path(
        &self,
        input: SftpDeleteInput,
    ) -> AppResult<SftpMutationResult> {
        let workspace_id = input.workspace_id.clone();
        let session_id = input.session_id.clone();
        let is_directory = input.is_directory;
        self.ssh.sftp_delete(input).await?;
        Ok(self
            .finish_sftp_mutation(
                workspace_id,
                session_id,
                "ssh.sftp.delete",
                "sftp_delete",
                serde_json::json!({ "isDirectory": is_directory }),
            )
            .await)
    }

    pub async fn download_ssh_sftp_file(
        &self,
        input: SftpTransferInput,
    ) -> AppResult<SftpTransferState> {
        let mut transfer = self.ssh.sftp_download(input).await?;
        transfer
            .warnings
            .extend(self.record_sftp_transfer_started(&transfer).await);
        Ok(transfer)
    }

    pub async fn upload_ssh_sftp_file(
        &self,
        input: SftpTransferInput,
    ) -> AppResult<SftpTransferState> {
        let mut transfer = self.ssh.sftp_upload(input).await?;
        transfer
            .warnings
            .extend(self.record_sftp_transfer_started(&transfer).await);
        Ok(transfer)
    }

    pub async fn cancel_ssh_sftp_transfer(
        &self,
        input: SftpCancelTransferInput,
    ) -> AppResult<SftpTransferState> {
        self.ssh.sftp_cancel_transfer(input).await
    }

    pub async fn list_ssh_sftp_transfers(
        &self,
        input: SftpSessionInput,
    ) -> AppResult<Vec<SftpTransferState>> {
        self.ssh.sftp_list_transfers(input).await
    }

    async fn finish_sftp_mutation(
        &self,
        workspace_id: String,
        session_id: String,
        action: &'static str,
        operation: &'static str,
        details: serde_json::Value,
    ) -> SftpMutationResult {
        SftpMutationResult {
            warnings: self
                .record_completion_activity(
                    CommandActivity {
                        workspace_id: Some(workspace_id),
                        action,
                        target: Some(session_id),
                        details,
                    },
                    "ssh",
                    operation,
                )
                .await,
        }
    }

    async fn record_sftp_transfer_started(&self, transfer: &SftpTransferState) -> Vec<String> {
        self.record_completion_activity(
            CommandActivity {
                workspace_id: Some(transfer.workspace_id.clone()),
                action: "ssh.sftp.transfer.start",
                target: Some(transfer.transfer_id.clone()),
                details: serde_json::json!({
                    "connectionId": transfer.connection_id,
                    "direction": transfer.direction,
                }),
            },
            "ssh",
            "sftp_transfer_start",
        )
        .await
    }
}
