import { isSensitiveUrlKey as credentialField } from "../../sensitive-url";
import type {
  ApiHistoryCursor, ApiHistoryItem, ApiHistoryPage, ApiHistoryPageQuery, ApiRequestInput, KeyValue,
} from "../../types";
import { resolveInput, resolveTemplate } from "./helpers";

const masked = "<redacted>";

function newestFirst(left: ApiHistoryCursor, right: ApiHistoryCursor) {
  if (left.createdAt !== right.createdAt) return left.createdAt > right.createdAt ? -1 : 1;
  return left.id === right.id ? 0 : left.id > right.id ? -1 : 1;
}

export function mockHistoryPage(
  history: ApiHistoryItem[],
  workspaceId: string,
  { search, cursor, limit = 50 }: ApiHistoryPageQuery = {},
): ApiHistoryPage {
  const size = Math.max(1, Math.min(200, limit));
  const term = search?.trim().toLowerCase();
  const matches = history.filter(item =>
    item.workspaceId === workspaceId && (!cursor || newestFirst(item, cursor) > 0)
    && (!term || [item.method, item.status, item.name, item.url].some(value =>
      value != null && String(value).toLowerCase().includes(term))),
  ).sort(newestFirst);
  const items = matches.slice(0, size).map(
    ({ id, workspaceId, name, method, url, status, durationMs, createdAt, updatedAt }) =>
      ({ id, workspaceId, name, method, url, status, durationMs, createdAt, updatedAt }),
  );
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: matches.length > size ? { createdAt: last.createdAt, id: last.id } : null,
  };
}

/** The browser preview has no Rust backend. Mask its history at the mock command boundary. */
export function mockHistoryRequest(
  request: ApiRequestInput,
  variables: (KeyValue & { isSecret: boolean })[],
) {
  const displayVariables = variables.map(variable =>
    variable.isSecret || credentialField(variable.key) ? { ...variable, value: masked } : variable,
  );
  const safe = resolveInput(request, displayVariables);
  const credentials = variables.filter(v => v.isSecret || credentialField(v.key)).map(v => v.value);
  const apiKey = mockAuthCredentials(request.authJson, displayVariables, credentials);
  const sensitiveKey = (raw: string, location: "header" | "query") => {
    const key = location === "header" ? raw.trim().toLowerCase() : raw;
    return credentialField(key) || (apiKey?.location === location && apiKey.key === key);
  };
  // A masked variable in the authority or port can make a valid sent URL unparsable.
  const url = URL.canParse(safe.url) ? new URL(safe.url) : null;
  const query: KeyValue[] = [];
  if (url) {
    url.searchParams.forEach((value, key) => query.push({ key, value, enabled: true }));
    url.search = "";
    url.hash = "";
    if (url.password) {
      credentials.push(url.password);
      url.password = masked;
    }
  }
  query.push(...safe.query.filter(row => row.enabled && row.key));
  const headers = safe.headers.filter(row => row.enabled && row.key);
  for (const header of headers.filter(row => sensitiveKey(row.key, "header"))) {
    credentials.push(header.value);
    if (/^(proxy-)?authorization$/i.test(header.key.trim())) {
      credentials.push(header.value.trim().replace(/^\S+\s+/, ""));
    }
  }
  credentials.push(...query.filter(row => sensitiveKey(row.key, "query")).map(row => row.value));
  const scrub = historyValueScrubber(credentials);
  const mask = (row: KeyValue, location: "header" | "query") => ({
    ...row,
    key: scrub(row.key),
    value: sensitiveKey(row.key, location) ? masked : scrub(row.value),
  });
  function historyName(name: string | undefined) {
    if (name == null) return null;
    // Old titles can contain a relative or templated URL after the request changes.
    const title = name.trim().replace(/^[a-z]+\s+/i, "");
    const base = "https://example.invalid";
    if (!URL.canParse(title, base)) return title.includes("://") ? masked : scrub(name);
    const parsed = new URL(title, base);
    if (parsed.password || Array.from(parsed.searchParams.keys()).some(key => sensitiveKey(key, "query"))) return masked;
    return scrub(name);
  }
  return {
    name: historyName(request.name),
    method: scrub(request.method),
    url: scrub(url?.toString() ?? masked),
    requestHeadersJson: JSON.stringify(headers.map(row => mask(row, "header"))),
    requestQueryJson: JSON.stringify(query.map(row => mask(row, "query"))),
  };
}

// One credential can also occur under a business field name or in the URL path.
function historyValueScrubber(credentials: string[]) {
  const variants = new Set<string>();
  for (const value of credentials) {
    if (!value || value === masked) continue;
    const encoded = new URLSearchParams([["v", value]]).toString().slice(2);
    variants.add(value);
    variants.add(encoded);
    variants.add(encoded.replace(/\+/g, "%20"));
  }
  return (value: string) => {
    for (const secret of variants) {
      if (value.includes(secret)) return masked;
    }
    return value;
  };
}

function mockAuthCredentials(authJson: string | undefined, variables: KeyValue[], credentials: string[]) {
  try {
    const auth = JSON.parse(authJson ?? "null");
    // Mirror the native auth allowlist even though the preview doesn't execute Auth.
    for (const [field, value] of Object.entries(auth ?? {})) {
      if (typeof value === "string" && !["type", "addTo", "key", "username"].includes(field)) {
        credentials.push(resolveTemplate(value, variables));
      }
    }
    if (auth?.type === "api-key" && typeof auth.key === "string") {
      const key = resolveTemplate(auth.key, variables).trim();
      return auth.addTo === "query" ? { location: "query", key } : { location: "header", key: key.toLowerCase() };
    }
  } catch {
    // The preview does not execute Auth configurations.
  }
}
