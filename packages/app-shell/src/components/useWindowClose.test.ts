// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useWindowClose } from "./useWindowClose";

const windowMock = vi.hoisted(() => ({
  destroy: vi.fn(), onCloseRequested: vi.fn(), handleError: vi.fn(),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => windowMock }));
vi.mock("@unfour/ui", () => ({ useFeedbackErrorHandler: () => windowMock.handleError }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("uses the latest close decision, cancels native auto-destroy and deduplicates repeated close events", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const remove = vi.fn();
  windowMock.onCloseRequested.mockResolvedValue(remove);
  const request = vi.fn();
  const { rerender, unmount } = renderHook((handler) => useWindowClose(handler), { initialProps: request });
  const event = { preventDefault: vi.fn() };
  const handler = windowMock.onCloseRequested.mock.calls[0][0];
  act(() => handler(event));
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
  expect(windowMock.destroy).not.toHaveBeenCalled();
  const allow = vi.fn((close: () => void) => close());
  rerender(allow);
  expect(windowMock.onCloseRequested).toHaveBeenCalledOnce();
  windowMock.destroy.mockRejectedValueOnce(new Error("close failed")).mockResolvedValueOnce(undefined);
  act(() => { handler(event); handler(event); });
  await waitFor(() => expect(windowMock.handleError).toHaveBeenCalledOnce());
  expect(windowMock.destroy).toHaveBeenCalledOnce();
  act(() => handler(event));
  expect(windowMock.destroy).toHaveBeenCalledTimes(2);
  expect(allow).toHaveBeenCalledTimes(2);
  unmount();
  expect(remove).toHaveBeenCalledOnce();
});

it("unregisters a late listener without allowing a disposed instance to destroy the window", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const remove = vi.fn();
  windowMock.onCloseRequested.mockResolvedValue(remove);
  const request = vi.fn();
  const { unmount } = renderHook(() => useWindowClose(request));
  unmount();
  const preventDefault = vi.fn();
  windowMock.onCloseRequested.mock.calls[0][0]({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
  await waitFor(() => expect(remove).toHaveBeenCalledOnce());
});

it("does not register a native listener in browser preview", () => {
  renderHook(() => useWindowClose(vi.fn()));
  expect(windowMock.onCloseRequested).not.toHaveBeenCalled();
});
