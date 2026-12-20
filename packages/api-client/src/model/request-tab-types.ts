import type {
  ApiHistorySummary,
  ApiExecutedRequestSnapshot,
  ApiResponse,
  RequestExecutionResult,
} from "@unfour/command-client";

import type {
  ApiSplitDirection,
  ApiTabSource,
  RequestDraft,
  RequestParamsTab,
  ResponseTab,
} from "./types";

export type SaveIdentity = {
  collectionId: string | null;
  createCollectionName?: string;
  name: string;
  newFolderName?: string;
  parentFolderId: string | null;
};

export type ApiRequestTab = {
  baseline: string | null;
  cancelling: boolean;
  cancelError?: string | null;
  draft: RequestDraft;
  // The tab's resource ID changes on first save. Keep the open document's identity.
  editorId: string;
  execution: RequestExecutionResult | null;
  id: string;
  executionId: string | null;
  requestTab: RequestParamsTab;
  lastRequest: ApiExecutedRequestSnapshot | null;
  response: ApiResponse | null;
  responseTab: ResponseTab;
  saveError: string | null;
  /** Interrupted save prompts retain unfinished location names with the owning tab. */
  pendingLocation?: Pick<SaveIdentity, "createCollectionName" | "newFolderName">;
  savedRequestId: string | null;
  savedRevision?: number;
  externalChange?: "updated" | "deleted";
  nameEditing?: boolean;
  sendError: string | null;
  sendErrorCode: string | null;
  sending: boolean;
  saving: boolean;
  savingDraft?: string;
  source: ApiTabSource;
  sourceId: string | null;
};

export type ApiTabsState = {
  activeTabId: string | null;
  splitDirection: ApiSplitDirection;
  tabs: ApiRequestTab[];
  workspaceId: string;
};

export type ApiHistoryGroup = {
  id: string;
  items: ApiHistorySummary[];
  label: string;
};

export type ApiTabVisualState =
  | "saved"
  | "dirty"
  | "unsaved"
  | "saving"
  | "sending"
  | "cancelling"
  | "cancelled"
  | "success"
  | "failed";

export type ApiTabResponseState =
  | "idle"
  | "sending"
  | "cancelling"
  | "cancelled"
  | "success"
  | "empty"
  | "http-error"
  | "network"
  | "timeout"
  | "pre-script-error"
  | "pre-script-timeout"
  | "failed";
