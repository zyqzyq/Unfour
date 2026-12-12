// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { listTemporaryRoutes, listSshConnections, revealConnectionSecret, type DatabaseConnectionInput, type SshConnection } from "@unfour/command-client";
import { DatabaseConnectionEditor } from "./DatabaseConnectionEditor";
import { DatabaseTestResultDialog } from "./DatabaseTestResultDialog";

vi.mock("@unfour/command-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@unfour/command-client")>(),
  listTemporaryRoutes: vi.fn().mockResolvedValue([]), listSshConnections: vi.fn().mockResolvedValue([]),
  revealConnectionSecret: vi.fn().mockResolvedValue("saved-db-secret"),
}));

afterEach(cleanup);

const draftActions = { onResetSqlDraft: () => {}, onOpenRedis: () => {}, onRedisSaved: () => {} };

it("makes saved and live SSH sources selectable for a network database", async () => {
  vi.mocked(listTemporaryRoutes).mockResolvedValueOnce([{ handle: "session-12345678", displayName: "Production node", endpoint: "10.0.0.8:22" }]);
  vi.mocked(listSshConnections).mockResolvedValueOnce([{ id: "jump", workspaceId: "ws", name: "Gateway", revision: 7,
    host: "fixture", port: 22, username: "user" } as SshConnection]);
  const update = vi.fn();
  render(<DatabaseConnectionEditor {...draftActions} canTest error={null} form={{ workspaceId: "ws", name: "DB", driver: "mysql" }}
    password="" onPasswordChange={vi.fn()} onClose={vi.fn()} onUpdate={update} onTest={vi.fn()} onSubmit={vi.fn()}
    savePending={false} testPending={false} />);
  await screen.findByRole("option", { name: /Gateway/ });
  fireEvent.change(screen.getByLabelText("Network route"), { target: { value: "saved:jump" } });
  expect(update).toHaveBeenLastCalledWith({ sshConnectionId: "jump", expectedSshRevision: 7, temporaryHandle: null });
  fireEvent.change(screen.getByLabelText("Network route"), { target: { value: "live:session-12345678" } });
  expect(update).toHaveBeenLastCalledWith({ temporaryHandle: "session-12345678", sshConnectionId: null, expectedSshRevision: undefined });
});

it("prevents editing and closing while a connection save is pending", () => {
  const close = vi.fn();
  render(<DatabaseConnectionEditor {...draftActions} canTest error={null} savePending testPending={false} onClose={close}
    form={{ workspaceId: "ws", name: "Database", driver: "sqlite" }} password=""
    onPasswordChange={vi.fn()} onSubmit={vi.fn()} onTest={vi.fn()} onUpdate={vi.fn()} />);
  expect(screen.getByRole("textbox", { name: "Name" })).toBeDisabled();
  expect(screen.getByRole("combobox", { name: "Database type" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
});

it("saves the openGauss preset as postgres and reopens from the saved driver", () => {
  const save = vi.fn();
  function Editor() {
    const [open, setOpen] = useState(true);
    const [form, setForm] = useState<DatabaseConnectionInput>({ workspaceId: "ws", name: "Gauss", driver: "postgres" });
    return <>
      <button onClick={() => setOpen(true)}>Reopen</button>
      {open && <DatabaseConnectionEditor {...draftActions} canTest error={null} form={form}
        onClose={() => setOpen(false)} onResetSqlDraft={setForm} onPasswordChange={() => {}} password=""
        onSubmit={(event) => { event.preventDefault(); save(form); setForm({ ...form, id: "saved" }); setOpen(false); }}
        onTest={() => {}} onUpdate={(patch) => setForm((current) => ({ ...current, ...patch }))}
        savePending={false} testPending={false} />}
    </>;
  }
  render(<Editor />);
  const driver = () => screen.getByRole("combobox", { name: "Database type" });
  expect(within(driver()).getAllByRole("option").map((option) => option.textContent)).toEqual(["PostgreSQL", "openGauss", "MySQL / MariaDB", "SQLite", "Redis"]);
  fireEvent.change(driver(), { target: { value: "opengauss" } });
  expect(driver()).toHaveValue("opengauss");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(save).toHaveBeenCalledWith({ workspaceId: "ws", name: "Gauss", driver: "postgres", port: 5432 });
  expect(JSON.stringify(save.mock.calls[0][0])).not.toContain("opengauss");
  fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
  expect(driver()).toHaveValue("postgres");
  expect(driver()).toBeDisabled();
});

it("shows runtime detection separately from the protocol and raw banner", () => {
  render(<DatabaseTestResultDialog onOpenChange={() => {}} result={{ ok: true, message: "openGauss connection OK", protocol: "postgres", detectedServer: "openGauss", serverVersion: "PostgreSQL 9.2.4 (openGauss 6.0.3)" }} />);
  expect(screen.getByText("openGauss connection OK")).toBeInTheDocument();
  expect(screen.getByText("Protocol: PostgreSQL")).toBeInTheDocument();
  expect(screen.getByText("Detected server: openGauss")).toBeInTheDocument();
  expect(screen.getByText("PostgreSQL 9.2.4 (openGauss 6.0.3)")).toBeInTheDocument();
});

it("views a saved database password without saving plaintext and keeps clear reversible", async () => {
  const save = vi.fn();
  function Editor() {
    const [form, setForm] = useState<DatabaseConnectionInput>({ workspaceId: "ws", id: "db", name: "Database", driver: "postgres", credentialRef: "saved-ref" });
    const [password, setPassword] = useState("");
    return <DatabaseConnectionEditor {...draftActions} canTest error={null} form={form} onClose={() => {}}
      onPasswordChange={setPassword} password={password} onSubmit={(event) => { event.preventDefault(); save(form, password); }}
      onTest={() => {}} onUpdate={(patch) => setForm((current) => ({ ...current, ...patch }))} savePending={false} testPending={false} />;
  }
  render(<Editor />);
  fireEvent.click(screen.getByRole("button", { name: "Show secret value" }));
  await screen.findByDisplayValue("saved-db-secret");
  expect(revealConnectionSecret).toHaveBeenCalledWith({ workspaceId: "ws", connectionId: "db", connectionType: "database", credentialRef: "saved-ref" });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(save.mock.lastCall).toEqual([expect.objectContaining({ credentialRef: "saved-ref" }), ""]);
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(save.mock.lastCall).toEqual([expect.objectContaining({ credentialRef: null }), ""]);
  fireEvent.click(screen.getByRole("button", { name: "Keep saved" }));
  fireEvent.change(screen.getByPlaceholderText("Saved credential; type to replace"), { target: { value: "replacement" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(save.mock.lastCall).toEqual([expect.objectContaining({ credentialRef: "saved-ref" }), "replacement"]);
});
