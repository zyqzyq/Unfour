// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { SshSessionSummary } from "@unfour/command-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";

vi.mock("@unfour/command-client", () => ({
  listSshSessions: vi.fn(),
}));

import { listSshSessions } from "@unfour/command-client";
import { useTerminalSessions } from "./useTerminalSessions";

const listMock = vi.mocked(listSshSessions);

function createWrapper(client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.resetAllMocks());

describe("useTerminalSessions", () => {
  it("loads sessions for the workspace", async () => {
    const local = { sessionId: "s1", workspaceId: "ws-1" } as SshSessionSummary;
    listMock.mockResolvedValue([local, { ...local, workspaceId: "ws-2", sessionId: "other" }]);

    const { result } = renderHook(() => useTerminalSessions("ws-1"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.data).toEqual([local]));
    expect(listMock).toHaveBeenCalledWith("ws-1");
  });

  it("stays disabled while the workspace id is empty", () => {
    renderHook(() => useTerminalSessions(""), { wrapper: createWrapper() });
    expect(listMock).not.toHaveBeenCalled();
  });

  it("disables fetching and polling while the Connections surface is inactive", () => {
    listMock.mockResolvedValue([]);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    renderHook(() => useTerminalSessions("ws-1", { active: false }), {
      wrapper: createWrapper(client),
    });

    expect(listMock).not.toHaveBeenCalled();
    const query = client.getQueryCache().find({ queryKey: ["ssh-sessions", "ws-1"] });
    expect(query?.options.enabled).toBe(false);
    expect(query?.options.refetchInterval).toBe(false);
  });
});
