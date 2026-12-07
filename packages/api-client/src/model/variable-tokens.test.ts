import { describe, expect, it } from "vitest";
import { tabToInput } from "../hooks/useApiRequestTabs";
import { reconcileDraftPatch } from "../request-utils";
import { createNewRequestTab, emptyApiTabsState } from "./request-tabs";
import { variableTokens } from "./variable-tokens";

describe("request variable ranges", () => {
  it("uses independent UTF-16 ranges for repeated and adjacent URL variables", () => {
    const url = "{{BASE_URL}}/🧾/{{ORDER_ID}}{{ORDER_ID}}";
    expect(variableTokens(url, "url")).toEqual([
      { key: "BASE_URL", start: 0, end: 12 },
      { key: "ORDER_ID", start: 16, end: 28 },
      { key: "ORDER_ID", start: 28, end: 40 },
    ]);
  });

  it("matches the sender's first-closing-braces grammar, whitespace and case", () => {
    const value = "Bearer {{ \u0085v }} {{ }} {{a{{b}} {{unfinished";
    expect(variableTokens(value, "field").map(({ start, end, key }) => [value.slice(start, end), key]))
      .toEqual([["{{ \u0085v }}", "v"], ["{{a{{b}}", "a{{b"]]);
    expect(variableTokens("%7B%7Bvalue%7D%7D", "field")).toEqual([]);
  });

  it("tracks the decoded Query row used by send, keeping the exact URL spelling", () => {
    const tab = createNewRequestTab(emptyApiTabsState("test"), "request").tabs[0];
    const query = [
      { key: "order", value: "{{ORDER_ID}}", enabled: true },
      { key: "literal", value: "%7B%7BORDER_ID%7D%7D", enabled: true },
      { key: "{{rowKey}}", value: "{{ORDER_ID}}", enabled: true },
    ];
    const base = "{{BASE_URL}}/orders/{{ORDER_ID}}/%7B%7BORDER_ID%7D%7D";
    const draft = reconcileDraftPatch(tab.draft, { url: base, query });
    expect(draft.url).toBe(base + "?order=%7B%7BORDER_ID%7D%7D&literal=%257B%257BORDER_ID%257D%257D&%7B%7BrowKey%7D%7D=%7B%7BORDER_ID%7D%7D");
    expect(variableTokens(draft.url, "url").map(({ start, end, key, fieldKey }) =>
      [draft.url.slice(start, end), key, fieldKey])).toEqual([
      ["{{BASE_URL}}", "BASE_URL", undefined],
      ["{{ORDER_ID}}", "ORDER_ID", undefined],
      ["%7B%7BORDER_ID%7D%7D", "ORDER_ID", "order"],
      ["%7B%7BrowKey%7D%7D", "rowKey", "{{rowKey}}"],
      ["%7B%7BORDER_ID%7D%7D", "ORDER_ID", "{{rowKey}}"],
    ]);
    expect(tabToInput({ ...tab, draft }, "test")).toMatchObject({ url: base, query });
  });

  it("maps encoded UTF-8, mixed braces and the decoded field name", () => {
    const url = "https://test/??%41uthorization=Bearer+{%7b%E5%80%BC+one%7d}&x={{two}}#{{unused}}";
    const tokens = variableTokens(url, "url");
    expect(tokens.map(({ start, end, key, fieldKey }) => [url.slice(start, end), key, fieldKey]))
      .toEqual([["{%7b%E5%80%BC+one%7d}", "值 one", "Authorization"], ["{{two}}", "two", "x"]]);
  });

  it("marks URL credentials and skips malformed names, fragments and blank-key rows", () => {
    const url = "https://{{account}}:{{pw}}@{{host}}/p/{{path}}@orders"
      + "?=%7B%7Bignored%7D%7D&bad%ff={{v}}&x={{%ff}}&to={{recipient}}@example.test#{{fragment}}";
    expect(variableTokens(url, "url").map(({ key, start, end }) => [key, url.slice(start, end)])).toEqual([
      ["account", "{{account}}"],
      ["pw", "{{pw}}"],
      ["host", "{{host}}"],
      ["path", "{{path}}"],
      ["recipient", "{{recipient}}"],
    ]);
  });
});
