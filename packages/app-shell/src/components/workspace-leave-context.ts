import { createContext } from "react";

// Lifecycle commands such as create/delete change the workspace in the backend
// themselves. They must pass the same leave gate before executing the command.
export type WorkspaceLeaveOptions = { deleting?: boolean; onReview?: () => void };
export const WorkspaceLeaveContext = createContext<(action: () => void, options?: WorkspaceLeaveOptions) => void>((action) => action());
