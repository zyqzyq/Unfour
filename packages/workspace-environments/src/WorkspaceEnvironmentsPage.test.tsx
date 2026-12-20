// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import type { ReactNode } from "react";
import type {
  WorkspaceEnvironment,
  WorkspaceEnvironmentVariable,
  WorkspaceVariable,
} from "@unfour/command-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@unfour/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceEnvironmentsPage } from "./WorkspaceEnvironmentsPage";

vi.mock("@unfour/command-client", () => ({
  createWorkspaceEnvironment: vi.fn(),
  previewEnvironmentImport: vi.fn(),
  importEnvironment: vi.fn(),
  exportEnvironment: vi.fn(),
  deleteWorkspaceEnvironment: vi.fn(),
  listWorkspaceEnvironments: vi.fn(),
  listWorkspaceVariables: vi.fn(),
  replaceWorkspaceVariables: vi.fn(),
  setActiveWorkspaceEnvironment: vi.fn(),
  updateWorkspaceEnvironmentVariables: vi.fn(),
}));

import {
  createWorkspaceEnvironment,
  previewEnvironmentImport,
  importEnvironment,
  exportEnvironment,
  listWorkspaceEnvironments,
  listWorkspaceVariables,
  replaceWorkspaceVariables,
  setActiveWorkspaceEnvironment,
  updateWorkspaceEnvironmentVariables,
} from "@unfour/command-client";

const listEnvironmentsMock = vi.mocked(listWorkspaceEnvironments);
const listVariablesMock = vi.mocked(listWorkspaceVariables);
const createMock = vi.mocked(createWorkspaceEnvironment);
const updateMock = vi.mocked(updateWorkspaceEnvironmentVariables);
const replaceMock = vi.mocked(replaceWorkspaceVariables);
const activateMock = vi.mocked(setActiveWorkspaceEnvironment);

function environmentVariable(
  overrides: Partial<WorkspaceEnvironmentVariable> = {},
): WorkspaceEnvironmentVariable {
  return {
    id: "var-1",
    workspaceId: "ws-1",
    environmentId: "env-1",
    key: "base_url",
    value: "https://local.example.com",
    isSecret: false,
    isEnabled: true,
    description: null,
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    deletedAt: null,
    revision: 1,
    ...overrides,
  };
}

function environment(overrides: Partial<WorkspaceEnvironment> = {}): WorkspaceEnvironment {
  return {
    id: "env-1",
    workspaceId: "ws-1",
    name: "Local",
    sortOrder: 0,
    variables: [],
    isActive: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    deletedAt: null,
    revision: 1,
    ...overrides,
  };
}

function workspaceVariable(overrides: Partial<WorkspaceVariable> = {}): WorkspaceVariable {
  const variable = environmentVariable(overrides);
  const { environmentId: _environmentId, ...workspaceVariable } = variable;
  return workspaceVariable;
}

function createWrapper(client = new QueryClient({
  defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
})) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <I18nProvider initialLocale="en">
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </I18nProvider>
    );
  };
}

function renderPage(
  initialEnvironmentId: string | null = "env-1",
  variableDecoration?: (
    variable: WorkspaceVariable | WorkspaceEnvironmentVariable,
  ) => ReactNode,
) {
  render(
    <WorkspaceEnvironmentsPage
      initialEnvironmentId={initialEnvironmentId}
      onClose={vi.fn()}
      variableDecoration={variableDecoration}
      workspaceId="ws-1"
    />,
    { wrapper: createWrapper() },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  listEnvironmentsMock.mockResolvedValue([
    environment({ id: "env-1", name: "Local", isActive: true }),
    environment({ id: "env-2", name: "Test" }),
  ]);
  listVariablesMock.mockResolvedValue([]);
  createMock.mockResolvedValue(environment({ id: "env-3", name: "QA" }));
  updateMock.mockResolvedValue(environment({ id: "env-3", name: "QA" }));
  replaceMock.mockResolvedValue([
    workspaceVariable({ key: "base_url", value: "https://workspace.example.com" }),
  ]);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("edits during variable and environment saves", () => {
  it("retains a newly persisted variable ID across a rename while saving", async () => {
    let finish!: () => void;
    const first = workspaceVariable({ key: "HOST", value: "" });
    replaceMock.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve([first]); }))
      .mockResolvedValueOnce([{ ...first, key: "URL", revision: 2 }]);
    renderPage(null);
    await screen.findByRole("button", { name: "Local" });
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));
    const name = screen.getByPlaceholderText("Key");
    fireEvent.change(name, { target: { value: "HOST" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(replaceMock).toHaveBeenCalledOnce());
    fireEvent.change(name, { target: { value: "URL" } });
    await act(async () => finish());
    const save = await screen.findByRole("button", { name: "Save" });
    expect(screen.getByDisplayValue("URL")).toBe(name);
    fireEvent.click(save);
    await waitFor(() => expect(replaceMock).toHaveBeenCalledTimes(2));
    expect(replaceMock.mock.calls[1][1][0]).toEqual({
      id: first.id, key: "URL", value: "", isSecret: false, isEnabled: true, description: null, sortOrder: 0,
    });
  });

  it("keeps edits back to the original name when a refresh sees a pending save first", async () => {
    const client = new QueryClient();
    const committed = environment({ name: "Submitted", revision: 2 });
    listEnvironmentsMock.mockResolvedValueOnce([environment()]).mockResolvedValue([committed]);
    let finish!: () => void;
    updateMock.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(committed); }))
      .mockResolvedValueOnce({ ...committed, revision: 3, name: "Local" });
    render(<WorkspaceEnvironmentsPage initialEnvironmentId="env-1" workspaceId="ws-1" onClose={vi.fn()} />, {
      wrapper: createWrapper(client),
    });
    const name = await screen.findByDisplayValue("Local");
    fireEvent.change(name, { target: { value: "Submitted" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledOnce());
    fireEvent.change(name, { target: { value: "Local" } });
    await act(async () => client.refetchQueries({ queryKey: ["workspace-environments", "ws-1"] }));
    await screen.findByRole("button", { name: "Submitted" });
    await act(async () => finish());
    await screen.findByRole("button", { name: "Save" });
    expect(screen.getByLabelText("Name")).toHaveValue("Local");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateMock).toHaveBeenLastCalledWith("ws-1", "env-1", "Local", [], committed));
    await screen.findByRole("button", { name: "Local" });
    expect(screen.getByLabelText("Name")).toHaveValue("Local");
  });
});

describe("WorkspaceEnvironmentsPage", () => {
  it.each(["create", "update", "replace"] as const)("reports a pending %s write independently of selection and editing", async (operation) => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    createMock.mockImplementationOnce(async () => { await pending; return environment({ id: "new", name: "Edited" }); });
    updateMock.mockImplementationOnce(async () => { await pending; return environment({ name: "Edited" }); });
    replaceMock.mockImplementationOnce(async () => { await pending; return [workspaceVariable({ key: "edited" })]; });
    const onSavingChange = vi.fn();
    render(<WorkspaceEnvironmentsPage workspaceId="ws-1" onClose={vi.fn()} onSavingChange={onSavingChange} />, {
      wrapper: createWrapper(),
    });
    const local = await screen.findByRole("button", { name: "Local" });
    if (operation === "replace") {
      fireEvent.click(screen.getByRole("button", { name: "Add variable" }));
      fireEvent.change(screen.getByPlaceholderText("Key"), { target: { value: "edited" } });
    } else {
      fireEvent.click(operation === "create" ? screen.getByRole("button", { name: "New variable environment" }) : local);
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Edited" } });
    }
    expect(onSavingChange).not.toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(true));
    expect(screen.getByRole("button", { name: "Close workspace variables" })).toBeDisabled();
    expect({ create: createMock, update: updateMock, replace: replaceMock }[operation]).toHaveBeenCalledOnce();
    await act(async () => finish());
    await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(false));
    expect(screen.getByRole("button", { name: "Close workspace variables" })).toBeEnabled();
  });

  it("keeps an earlier save protected after copying a different environment finishes", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const copy = environment({ id: "copy", name: "Test 2" });
    createMock.mockResolvedValueOnce(copy);
    updateMock.mockImplementationOnce(async () => { await pending; return environment({ name: "Edited" }); });
    updateMock.mockResolvedValueOnce(copy);
    const onSavingChange = vi.fn();
    render(<WorkspaceEnvironmentsPage initialEnvironmentId="env-1" workspaceId="ws-1" onClose={vi.fn()}
      onSavingChange={onSavingChange} />, { wrapper: createWrapper() });
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Edited" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(true));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Variable environment actions for Test" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    await waitFor(() => expect(updateMock).toHaveBeenLastCalledWith("ws-1", copy.id, copy.name, [], copy));
    await screen.findByRole("button", { name: copy.name });
    expect(onSavingChange.mock.calls).toEqual([[false], [true]]);
    expect(screen.getByRole("button", { name: "Close workspace variables" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Edited again" } });
    await act(async () => finish());
    await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(false));
    expect(screen.getByLabelText("Name")).toHaveValue("Edited again");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("retries a failed variable write against the already created environment", async () => {
    const created = environment({ id: "new", name: "QA" });
    createMock.mockResolvedValueOnce(created);
    listEnvironmentsMock.mockResolvedValueOnce([]).mockResolvedValue([created]);
    updateMock.mockRejectedValueOnce(new Error("Write failed")).mockResolvedValueOnce({
      ...created,
      variables: [environmentVariable({ environmentId: created.id, key: "HOST", value: "" })],
    });
    renderPage(null);
    fireEvent.click(await screen.findByRole("button", { name: "New variable environment" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "QA" } });
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));
    fireEvent.change(screen.getByPlaceholderText("Key"), { target: { value: "HOST" } });
    const save = screen.getByRole("button", { name: "Save" });
    fireEvent.click(save);
    await screen.findByText("Write failed");
    expect(screen.getByDisplayValue("HOST")).toBeVisible();
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(2));
    expect(updateMock).toHaveBeenLastCalledWith("ws-1", "new", "QA", [expect.objectContaining({ key: "HOST" })], created);
    expect(createMock).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled());
    expect(screen.queryByText("Write failed")).toBeNull();
    expect(screen.getByDisplayValue("HOST")).toBeVisible();
  });

  it("keeps a failed write reviewable after releasing the save lock", async () => {
    updateMock.mockRejectedValueOnce(new Error("Write failed"));
    const onDirtyChange = vi.fn();
    const onSavingChange = vi.fn();
    const onClose = vi.fn();
    render(<WorkspaceEnvironmentsPage initialEnvironmentId="env-1" workspaceId="ws-1" onClose={onClose}
      onSavingChange={onSavingChange} onDirtyChange={onDirtyChange} />, { wrapper: createWrapper() });
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Edited" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Write failed");
    expect(onSavingChange).toHaveBeenLastCalledWith(false);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByLabelText("Name")).toHaveValue("Edited");
    fireEvent.click(screen.getByRole("button", { name: "Close workspace variables" }));
    expect(screen.getByText("Discard unsaved variable environment changes?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("passes the original environment snapshot from the editor through its hook", async () => {
    const original = environment({ variables: [environmentVariable()] });
    listEnvironmentsMock.mockResolvedValue([original]);
    updateMock.mockResolvedValue({ ...original, name: "Changed" });
    renderPage();
    const name = await screen.findByDisplayValue("Local");
    fireEvent.change(name, { target: { value: "Changed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledWith("ws-1", "env-1", "Changed", expect.any(Array), original));
  });
  it.each(["workspace", "environment"])("hides and reveals a SQLite %s Secret without dirtying it, then saves its exact value", async (scope) => {
    const value = "sqlite-secret-canary";
    const variable = workspaceVariable({ key: "access_token", value, isSecret: true });
    listVariablesMock.mockResolvedValue(scope === "workspace" ? [variable] : []);
    listEnvironmentsMock.mockResolvedValue([
      environment({ variables: scope === "environment" ? [{ ...variable, environmentId: "env-1" }] : [] }),
    ]);
    renderPage(scope === "workspace" ? null : "env-1");
    const input = await screen.findByDisplayValue(value);
    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show secret value" }));
    expect(input).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Hide secret value" }));
    expect(input).toHaveAttribute("type", "password");
    fireEvent.change(screen.getByPlaceholderText("Description"), { target: { value: "changed metadata" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      const call = scope === "workspace" ? replaceMock.mock.calls[0]?.[1] : updateMock.mock.calls[0]?.[3];
      expect(call?.[0]).toMatchObject({ value, isSecret: true });
    });
  });

  it("previews a same-name environment and imports only after confirmation", async () => {
    vi.mocked(previewEnvironmentImport).mockResolvedValue({content:"environment-content",preview:{format:"postman",name:"Local",variables:[{key:"credential",isSecret:true,isEnabled:false}],conflict:true,warnings:["environmentCopy"]}});
    vi.mocked(importEnvironment).mockResolvedValue(environment({id:"copy",name:"Local (Copy 1)"}));
    renderPage();
    fireEvent.click(await screen.findByRole("button",{name:"Import",exact:true}));
    await screen.findByText("An environment with this name exists. A copy will be created.");
    expect(importEnvironment).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button",{name:"Import",exact:true}).at(-1)!);
    await waitFor(() => expect(importEnvironment).toHaveBeenCalledWith("ws-1","environment-content"));
    expect(updateMock).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("exports an environment from its menu with a format choice", async () => {
    vi.mocked(exportEnvironment).mockResolvedValue({saved:true});
    renderPage();
    fireEvent.pointerDown(await screen.findByRole("button",{name:"Variable environment actions for Local"}));
    fireEvent.click(await screen.findByRole("menuitem",{name:"Export",exact:true}));
    fireEvent.change(await screen.findByRole("combobox",{name:"Format"}),{target:{value:"postman"}});
    fireEvent.click(screen.getByRole("button",{name:"Export",exact:true}));
    await waitFor(() => expect(exportEnvironment).toHaveBeenCalledWith("ws-1","env-1","postman"));
  });

  it("edits the fixed workspace variable collection", async () => {
    renderPage(null);

    expect(
      await screen.findByRole("heading", { name: "Workspace Variables" }),
    ).toBeTruthy();
    expect(screen.getByText("Variable environments")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));
    fireEvent.change(screen.getByPlaceholderText("Key"), {
      target: { value: "base_url" },
    });
    fireEvent.change(screen.getByPlaceholderText("Value"), {
      target: { value: "https://workspace.example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith("ws-1", [
        {
          key: "base_url",
          value: "https://workspace.example.com",
          isSecret: false,
          isEnabled: true,
          description: null,
          sortOrder: 0,
        },
      ], []),
    );
  });

  it("selecting an environment for editing does not activate it", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Local" });

    fireEvent.click(screen.getByRole("button", { name: "Test" }));

    expect(await screen.findByRole("heading", { name: "Test" })).toBeTruthy();
    expect(activateMock).not.toHaveBeenCalled();
  });

  it("creates an environment from the workspace manager", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Local" });
    fireEvent.click(screen.getByRole("button", { name: "New variable environment" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "QA" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(createMock).toHaveBeenCalledWith("ws-1", "QA"));
  });

  it("decorates persisted workspace and environment variables", async () => {
    const environmentValue = environmentVariable({ id: "env-var" });
    listEnvironmentsMock.mockResolvedValue([
      environment({ isActive: true, variables: [environmentValue] }),
    ]);
    listVariablesMock.mockResolvedValue([workspaceVariable({ id: "workspace-var" })]);
    renderPage("env-1", (variable) => (
      <span>{`decor-${"environmentId" in variable ? "environment" : "workspace"}-${variable.id}`}</span>
    ));

    expect(await screen.findByText("decor-environment-env-var")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Workspace Variables" }));
    expect(await screen.findByText("decor-workspace-workspace-var")).toBeTruthy();
  });
});
