// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiClientPreferences, ApiRequestInput, RequestExecutionResult } from "../../types";
import { listApiHistory, listApiHistoryPage } from "../api";
import { handleApiRequestMock } from "./api-requests";
import { mockApiRoutes } from "./api-routes";
import * as state from "./state";
import { mockStore, mockWorkspace } from "./state";

describe("API request browser mock execution control", () => {
  beforeEach(() => {
    localStorage.clear();
    mockStore.history = [];
    mockStore.historyDetails = [];
    mockStore.savedRequests = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects stale reviewed variable revisions before browser dispatch", async () => {
    const fetchRequest = vi.fn();
    vi.stubGlobal("fetch", fetchRequest);
    const { environmentId, effective } = mockApiRoutes(mockWorkspace.id);
    await expect(handleApiRequestMock("api_send_request_v2", {
      input: input("https://example.test", 0),
      routing: {
        expectedEnvironmentId: environmentId,
        expectedEffective: effective,
        expectedVariables: { workspace: { removed: 1 }, environment: {} },
      },
    })).rejects.toMatchObject({ code: "ROW_CONFLICT" });
    expect(fetchRequest).not.toHaveBeenCalled();
    expect(mockStore.history).toEqual([]);
  });

  it("persists a zero-default local preference", async () => {
    const initial = await handleApiRequestMock<ApiClientPreferences>(
      "api_client_preferences_get",
    );
    expect(initial).toEqual({ requestTimeoutMs: 0 });

    await handleApiRequestMock("api_client_preferences_update", {
      preferences: { requestTimeoutMs: 120_000 },
    });
    const reloaded = await handleApiRequestMock<ApiClientPreferences>(
      "api_client_preferences_get",
    );
    expect(reloaded).toEqual({ requestTimeoutMs: 120_000 });
  });

  it("cancels only the selected execution and writes history only for success", async () => {
    let resolveSecond!: () => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: URL | RequestInfo, init?: RequestInit) => {
        if (String(url).includes("/first")) {
          return rejectedOnAbort(init?.signal);
        }
        return new Promise<Response>((resolve) => {
          resolveSecond = () => resolve(new Response("ok", { status: 200 }));
        });
      }),
    );

    const first = send("first", input("https://example.test/first", 0));
    const second = send("second", input("https://example.test/second", 0));
    expect(
      await handleApiRequestMock<boolean>("api_cancel_request", {
        executionId: "unknown",
      }),
    ).toBe(false);
    expect(
      await handleApiRequestMock<boolean>("api_cancel_request", {
        executionId: "first",
      }),
    ).toBe(true);
    resolveSecond();

    expect((await first).httpErrorCode).toBe("API_CANCELLED");
    expect((await second).httpErrorCode).toBeNull();
    expect(mockStore.history).toHaveLength(1);
  });

  it("lets custom zero override a positive global timeout", async () => {
    await handleApiRequestMock("api_client_preferences_update", {
      preferences: { requestTimeoutMs: 5 },
    });
    vi.stubGlobal("fetch", vi.fn((_url: URL | RequestInfo, init?: RequestInit) =>
      rejectedOnAbort(init?.signal)));

    const execution = send("unlimited", input("https://example.test/slow", 0));
    await new Promise((resolve) => globalThis.setTimeout(resolve, 15));
    await handleApiRequestMock("api_cancel_request", { executionId: "unlimited" });

    expect((await execution).httpErrorCode).toBe("API_CANCELLED");
  });

  it("keeps ordinary history parameters and masks credentials before the Request panel reads them", async () => {
    vi.spyOn(state, "mockActiveEnvVariables").mockReturnValue([
      { key: "person", value: "alice", enabled: true, isSecret: false },
      { key: "session", value: "private-value", enabled: true, isSecret: true },
      { key: "slot", value: "client", enabled: true, isSecret: false },
      { key: "alias", value: "header-secret", enabled: true, isSecret: false },
    ]);
    const fetchRequest = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchRequest);
    const request = input("https://example.test/books?author={{person}}&access_token=inline-secret", 0);
    request.name = "Search header-secret";
    request.headers = [
      { key: "Authorization", value: "  Bearer  header-secret  ", enabled: true },
      { key: "X-Author-Id", value: "42", enabled: true },
    ];
    request.authJson = JSON.stringify({ type: "api-key", addTo: "query", key: "{{slot}}", value: "query-secret" });
    request.query = [
      { key: "client", value: "query-secret", enabled: true },
      { key: "ref", value: "id-{{session}}", enabled: true },
      { key: "context", value: "{{alias}}", enabled: true },
    ];

    expect((await send("history", request)).httpErrorCode).toBeNull();
    expect(fetchRequest.mock.calls[0][0].searchParams.get("access_token")).toBe("inline-secret");
    expect(fetchRequest.mock.calls[0][0].searchParams.get("ref")).toBe("id-private-value");
    const [detail] = mockStore.historyDetails;
    expect(detail.url).toBe("https://example.test/books");
    expect(detail.name).toBe("<redacted>");
    for (const search of ["header-secret", "inline-secret", "query-secret", "alice"]) {
      expect((await listApiHistoryPage(mockWorkspace.id, { search })).items).toEqual([]);
    }
    expect(JSON.parse(detail.requestQueryJson)).toEqual([
      { key: "author", value: "alice", enabled: true },
      { key: "access_token", value: "<redacted>", enabled: true },
      { key: "client", value: "<redacted>", enabled: true },
      { key: "ref", value: "id-<redacted>", enabled: true },
      { key: "context", value: "<redacted>", enabled: true },
    ]);
    expect(JSON.parse(detail.requestHeadersJson)).toEqual([
      { key: "Authorization", value: "<redacted>", enabled: true },
      { key: "X-Author-Id", value: "42", enabled: true },
    ]);
  });

  it("keeps stale URL names and repeated auth values out of searchable history", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ok")));
    const request = input("https://example.test/books/auth-secret", 0);
    request.name = "GET /old?%74oken=previous-secret";
    request.authJson = JSON.stringify({ type: "api-key", key: "client", value: "auth-secret", addTo: "query" });
    expect((await send("history", request)).httpErrorCode).toBeNull();
    expect(await listApiHistoryPage(mockWorkspace.id, { search: "-secret" })).toEqual({
      items: [], nextCursor: null,
    });
    expect(mockStore.history).toHaveLength(1);
    expect(JSON.stringify(mockStore.history)).not.toContain("-secret");
  });

  it("searches the workspace before taking a stable page of summary fields", async () => {
    const workspaceId = mockWorkspace.id;
    expect(await listApiHistoryPage(workspaceId)).toEqual({ items: [], nextCursor: null });
    const createdAt = "2026-12-01";
    mockStore.history = Array.from({ length: 52 }, (_, n) => ({
      id: String(n).padStart(2, "0"), workspaceId: n === 51 ? "foreign" : workspaceId,
      name: n === 0 ? "下载 File" : null, method: n === 0 ? "PATCH" : "GET",
      url: n === 0 ? "https://example.test/2601" : "https://example.test/books",
      status: n === 0 ? 409 : 200, createdAt, updatedAt: createdAt,
      durationMs: 2601, deletedAt: null, revision: 1, syncStatus: "local", remoteId: null,
    }));
    const first = await listApiHistoryPage(workspaceId);
    expect(first.items).toHaveLength(50);
    expect(first.items[0].id).toBe("50");
    expect(first.nextCursor).toEqual({ createdAt, id: "01" });
    expect(first.items[0]).not.toHaveProperty("revision");
    const last = await listApiHistoryPage(workspaceId, { cursor: first.nextCursor });
    expect(last.items.map(item => item.id)).toEqual(["00"]);
    expect(last.nextCursor).toBeNull();
    for (const search of [" 2601 ", "pAtCh", "409", "下载 file"]) {
      expect(await listApiHistoryPage(workspaceId, { search })).toEqual(last);
    }
    expect((await listApiHistoryPage(workspaceId, { search: "books" })).nextCursor).toBeNull();
    expect(await listApiHistory("foreign")).toEqual([mockStore.history[51]]);
  });

  it("classifies an inherited positive timeout without writing history", async () => {
    await handleApiRequestMock("api_client_preferences_update", {
      preferences: { requestTimeoutMs: 5 },
    });
    vi.stubGlobal("fetch", vi.fn((_url: URL | RequestInfo, init?: RequestInit) =>
      rejectedOnAbort(init?.signal)));

    const result = await send("timed", input("https://example.test/slow", null));

    expect(result.httpErrorCode).toBe("API_TIMEOUT");
    expect(mockStore.history).toHaveLength(0);
  });
});

async function send(
  executionId: string,
  request: ApiRequestInput,
): Promise<RequestExecutionResult> {
  return await handleApiRequestMock<RequestExecutionResult>("api_send_request_v2", {
    executionId,
    input: request,
  }) as RequestExecutionResult;
}

function input(url: string, timeoutMs: number | null): ApiRequestInput {
  return {
    workspaceId: mockWorkspace.id,
    method: "GET",
    url,
    headers: [],
    query: [],
    bodyKind: "none",
    timeoutMs,
  };
}

function rejectedOnAbort(signal?: AbortSignal | null): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal?.addEventListener(
      "abort",
      () => reject(new DOMException("Aborted", "AbortError")),
      { once: true },
    );
  });
}
