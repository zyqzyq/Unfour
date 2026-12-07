import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";
import { previewWorkspaceVariable } from "./workspace";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

it("keeps every temporary value on the draft side of preview IPC and materializes only an approved index", async () => {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  const temporaryVariables = [
    { key: "other", value: "@unfour-secret:unrelated-sentinel", enabled: true },
    { key: "v", value: "sensitive-context-sentinel", enabled: true },
  ];
  const input = { workspaceId: "w", key: "v", temporaryVariables, draftOnly: "extra-draft-sentinel" };
  const publicValue = "https://example.test/%2f?q=a%20b~&next=x%2fy";
  vi.mocked(invoke).mockResolvedValueOnce({ state: "temporaryValue", source: "temporary", index: 1 });
  await expect(previewWorkspaceVariable({ ...input, temporaryVariables: [
    temporaryVariables[0], { ...temporaryVariables[1], value: publicValue },
  ] })).resolves.toEqual({ state: "value", source: "temporary", value: publicValue });
  const wire = JSON.stringify(vi.mocked(invoke).mock.calls);
  for (const value of [publicValue, input.draftOnly, ...temporaryVariables.map(v => v.value)]) expect(wire).not.toContain(value);
  expect(vi.mocked(invoke).mock.calls[0]).toEqual(["workspace_variable_preview", { input: {
    workspaceId: "w", key: "v", temporaryVariables: [
      { key: "other", enabled: true, empty: false },
      { key: "v", enabled: true, empty: false },
    ],
  } }]);
});

it.each(["https://demo:synthetic-pw@example.test", "https://example.test/?%61ccess_token=synthetic-query"])(
  "shows the exact draft URL locally with its scope provenance", async value => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    vi.mocked(invoke).mockResolvedValueOnce({ state: "temporaryValue", index: 0, source: "temporary", overriddenScopes: ["workspace", "environment"] });
    await expect(previewWorkspaceVariable({ workspaceId: "w", key: "BASE_URL",
      temporaryVariables: [{ enabled: true, key: "BASE_URL", value }],
    })).resolves.toEqual({ state: "value", value, source: "temporary", overriddenScopes: ["workspace", "environment"] });
    expect(JSON.stringify(vi.mocked(invoke).mock.calls)).not.toContain("synthetic-");
  },
);
