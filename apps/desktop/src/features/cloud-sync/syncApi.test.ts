import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { getWorkspaceState } from "@unfour/command-client";
import { getLocalWorkspaces, keepLocalConflict, useRemoteConflict } from "./syncApi";
import type { SyncConflictReview } from "./syncTypes";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@unfour/command-client", () => ({ getWorkspaceState: vi.fn() }));
vi.mock("../account/accountApi", () => ({ isTauriRuntime: () => true }));

describe("Cloud Sync desktop adapter", () => {
  it("uses the shared local workspace reader", async () => {
    const state = { activeWorkspaceId: "local", workspaces: [] };
    vi.mocked(getWorkspaceState).mockResolvedValueOnce(state);
    expect(await getLocalWorkspaces()).toBe(state);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("returns the original review to either resolution command without converting version strings", async () => {
    const review: SyncConflictReview = {
      cloudWorkspaceId: "cloud",
      entityType: "workspaceVariable",
      entityId: "variable",
      serverVersion: "9007199254740993",
      operation: "upsert",
      pulledCursor: "9007199254740994",
      localRevision: "14",
    };
    await keepLocalConflict("local", review);
    await useRemoteConflict("local", review);
    expect(invoke).toHaveBeenCalledWith("cloud_sync_keep_local", { workspaceId: "local", review });
    expect(invoke).toHaveBeenCalledWith("cloud_sync_use_remote", { workspaceId: "local", review });
  });
});
