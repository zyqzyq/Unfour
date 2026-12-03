// Keep collapsed records compact without serializing potentially large payloads.
export function compactValue(value: unknown) {
  if (Array.isArray(value)) return value.length ? `Array(${value.length})` : "[]";
  if (value && typeof value === "object") {
    for (const key in value) {
      if (Object.prototype.hasOwnProperty.call(value, key)) return "{…}";
    }
    return "{}";
  }
  const text = typeof value === "string" && !value.length ? '""' : String(value);
  return text.length > 156 ? text.slice(0, 155) + "…" : text;
}

// A condition can compare structured values too. A bounded preview preserves
// differences between small arrays/objects without formatting a whole response.
export function observedValue(value: unknown, depth = 0): string {
  if (typeof value === "string") {
    // Keep ordinary status labels readable. Quote everything that can look like
    // another JSON type, checking only a preview even for a very long value.
    const prefix = value.slice(0, 154);
    if (value === "<redacted>" || (/^[\p{L}_][\p{L}\p{N}_-]*$/u.test(prefix) && !["true", "false", "null"].includes(prefix))) return compactValue(value);
    return JSON.stringify(value.length > prefix.length ? prefix + "…" : prefix);
  }
  if (depth === 2 || !value || typeof value !== "object") return compactValue(value);
  if (Array.isArray(value)) {
    const preview = value.slice(0, 3).map((item) => observedValue(item, depth + 1));
    if (value.length > preview.length) preview.push("…");
    return compactValue(`[${preview.join(", ")}]`);
  }
  const entries: string[] = [];
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    if (entries.length === 3) { entries.push("…"); break; }
    const item = (value as Record<string, unknown>)[key];
    entries.push(`${key}: ${observedValue(item, depth + 1)}`);
  }
  return compactValue(`{${entries.join(", ")}}`);
}

export function recordedValueAt(root: unknown, path: string[]): unknown {
  let value = root;
  for (const key of path) {
    if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, key)) return undefined;
    if (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}
