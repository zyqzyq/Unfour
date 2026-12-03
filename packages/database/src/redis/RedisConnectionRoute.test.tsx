// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindRedisSession, listSshConnections, listTemporaryRoutes, saveRedisConnection, testRedisConnectionInput, type RedisConnection, type SshConnection } from "@unfour/command-client";
import { deferred } from "../hooks/database-controller.test-fixtures";
import { RedisConnectionDialog } from "./RedisConnectionDialog";

vi.mock("@unfour/command-client", async (load) => ({
  ...await load<typeof import("@unfour/command-client")>(),
  listSshConnections: vi.fn(), saveRedisConnection: vi.fn(), testRedisConnectionInput: vi.fn(),
  listTemporaryRoutes: vi.fn().mockResolvedValue([]),
  bindRedisSession: vi.fn(),
}));
const cache: RedisConnection = {
  id: "cache", workspaceId: "w", name: "Cache", host: "cache.internal", port: 6379, username: null,
  dbIndex: 2, tls: true, allowWrites: true, hasPassword: true, revision: 5, sshConnectionId: null,
};
const jump: SshConnection = {
  id: "jump", workspaceId: "w", name: "Staging", host: "jump.internal", port: 22, username: "tester",
  authKind: "none", keyPath: null, credentialRef: null, createdAt: "", updatedAt: "",
  deletedAt: null, revision: 1, syncStatus: "", remoteId: null,
};
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it("keeps the temporary target password separate from the saved Redis password", async () => {
  vi.mocked(listTemporaryRoutes).mockResolvedValue([{ handle: "session-12345678", displayName: "Production node", endpoint: "10.0.0.8:22" }]);
  vi.mocked(listSshConnections).mockResolvedValue([]);
  const stale = { ...cache, sshConnectionId: "deleted-jump", routeNeedsReview: true };
  render(<RedisConnectionDialog workspaceId="w" original={stale} latest={stale} initialName="" onClose={vi.fn()} onSaved={vi.fn()} />);
  await screen.findByRole("option", { name: "Production node · 10.0.0.8:22" });
  fireEvent.change(screen.getByLabelText("Network route"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Network route"), { target: { value: "live:session-12345678" } });
  expect(screen.getByRole("button", { name: "Test connection" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Redis password for this session"), { target: { value: "runtime-only" } });
  fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
  await waitFor(() => expect(testRedisConnectionInput).toHaveBeenCalledWith(expect.objectContaining({ sshConnectionId: "deleted-jump" }), "runtime-only", "session-12345678"));
  await screen.findByText("Connection succeeded");
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
  await waitFor(() => expect(bindRedisSession).toHaveBeenCalledWith("w", cache.id, cache.revision, "session-12345678", "runtime-only"));
  expect(saveRedisConnection).not.toHaveBeenCalled();
});

it("tests and saves the selected SSH route, requiring a new password after retargeting", async () => {
  vi.mocked(listSshConnections).mockResolvedValue([jump, { ...jump, workspaceId: "other", id: "foreign", name: "Other" }]);
  render(<RedisConnectionDialog workspaceId="w" original={cache} latest={cache} initialName="" onClose={vi.fn()} onSaved={vi.fn()} />);
  expect(screen.getByLabelText("Database type")).toHaveValue("redis");
  expect(screen.getByLabelText("Database type")).toBeDisabled();
  await screen.findByRole("option", { name: /Staging/ });
  expect(screen.queryByRole("option", { name: /Other/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Network route"), { target: { value: "jump" } });
  expect(screen.getByLabelText("Allow manual Redis writes on this device")).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Password", { exact: true }), { target: { value: "new-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
  await waitFor(() => expect(testRedisConnectionInput).toHaveBeenCalledWith(expect.objectContaining({
    sshConnectionId: "jump", expectedSshRevision: 1, host: "cache.internal", tls: true, dbIndex: 2, allowWrites: false,
  }), "new-password"));
  await screen.findByText("Connection succeeded");
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
  await waitFor(() => expect(saveRedisConnection).toHaveBeenCalledWith(expect.objectContaining({ sshConnectionId: "jump", expectedSshRevision: 1 }), "new-password"));
});

it("preserves an unavailable reference until the user explicitly chooses another route", async () => {
  vi.mocked(listSshConnections).mockResolvedValue([]);
  const missing = { ...cache, sshConnectionId: "removed" };
  render(<RedisConnectionDialog workspaceId="w" original={missing} latest={missing} initialName="" onClose={vi.fn()} onSaved={vi.fn()} />);
  expect(await screen.findByRole("option", { name: "SSH connection unavailable" })).toBeInTheDocument();
  expect(screen.getByLabelText("Network route")).toHaveValue("removed");
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});

it("updates the cache without applying an old save to a reopened Redis settings dialog", async () => {
  vi.mocked(listSshConnections).mockResolvedValue([]);
  vi.mocked(listTemporaryRoutes).mockResolvedValue([]);
  const save = deferred<RedisConnection>();
  const nextTest = deferred<void>();
  vi.mocked(saveRedisConnection).mockReturnValueOnce(save.promise);
  vi.mocked(testRedisConnectionInput).mockReturnValueOnce(nextTest.promise);
  const onCacheSaved = vi.fn();
  const onSaved = vi.fn();
  const settings = <RedisConnectionDialog workspaceId="w" original={cache} latest={cache} initialName=""
    onClose={vi.fn()} onCacheSaved={onCacheSaved} onSaved={onSaved} />;
  const { rerender } = render(settings);
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  rerender(<></>);
  rerender(settings);

  fireEvent.change(screen.getByLabelText("Name", { exact: true }), { target: { value: "Reopened draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
  const saved = { ...cache, revision: 6 };
  await act(async () => save.resolve(saved));
  expect(onCacheSaved).toHaveBeenCalledWith(saved);
  expect(onSaved).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Testing…" })).toBeDisabled();
  expect(screen.getByLabelText("Name", { exact: true })).toHaveValue("Reopened draft");
  await act(async () => nextTest.resolve());
  expect(screen.getByText("Connection succeeded")).toBeVisible();
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
});
