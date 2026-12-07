export interface VariableToken {
  start: number;
  end: number;
  key: string;
  fieldKey?: string;
}

function decodeQueryPart(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    return undefined;
  }
}

function scanPart(
  tokens: VariableToken[],
  raw: string,
  offset: number,
  queryKey?: string,
) {
  // Query rows reach the sender after one form decode. Match delimiters in the
  // original text so even mixed literal/encoded braces have exact input offsets.
  const encoded = queryKey !== undefined;
  const opening = encoded ? /(?:\{|%7b){2}/gi : /\{\{/g;
  const closing = encoded ? /(?:\}|%7d){2}/gi : /\}\}/g;
  for (let open = opening.exec(raw); open; open = opening.exec(raw)) {
    closing.lastIndex = opening.lastIndex;
    const close = closing.exec(raw);
    if (!close) break;
    const name = raw.slice(opening.lastIndex, close.index);
    // Rust str::trim uses Unicode White_Space, including U+0085.
    const key = (encoded ? decodeQueryPart(name) : name)?.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
    if (key) {
      const token = { start: offset + open.index, end: offset + closing.lastIndex, key };
      tokens.push(encoded ? { ...token, fieldKey: queryKey } : token);
    }
    opening.lastIndex = closing.lastIndex;
  }
}

export function variableTokens(value: string, kind: "url" | "field"): VariableToken[] {
  const tokens: VariableToken[] = [];
  if (kind === "field") {
    scanPart(tokens, value, 0);
    return tokens;
  }

  const beforeHash = value.split("#", 1)[0];
  const question = beforeHash.indexOf("?");
  const base = question < 0 ? beforeHash : beforeHash.slice(0, question);
  // The last @ in the authority terminates userinfo, which can contain credentials.
  const authority = base.match(/^(?:[^/\\:]*:)?[/\\]*[^/\\]*/)?.[0] ?? "";
  const start = authority.lastIndexOf("@") + 1;
  scanPart(tokens, base.slice(start), start);
  if (question < 0) return tokens;

  // queryFromUrl passes the substring after '?' to URLSearchParams, whose
  // string constructor also strips a leading '?' if one is present.
  let offset = question + (beforeHash[question + 1] === "?" ? 2 : 1);
  for (const pair of beforeHash.slice(offset).split("&")) {
    const equals = pair.indexOf("=");
    const rawKey = equals < 0 ? pair : pair.slice(0, equals);
    const fieldKey = decodeQueryPart(rawKey)?.trim();
    if (fieldKey) {
      scanPart(tokens, rawKey, offset, fieldKey);
      if (equals >= 0) scanPart(tokens, pair.slice(equals + 1), offset + equals + 1, fieldKey);
    }
    offset += pair.length + 1;
  }
  return tokens;
}
