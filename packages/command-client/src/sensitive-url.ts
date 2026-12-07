// Keep the query-key policy aligned with unfour_core::redaction::is_sensitive_key.
const sensitiveKeys = new Set([
  "authorization", "cookie", "proxy-authorization", "x-api-key", "x-auth-token",
  "password", "passwd", "token", "access_token", "refresh_token", "secret",
  "private_key", "api_key", "license_key",
]);

export function isSensitiveUrlKey(key: string) {
  return sensitiveKeys.has(key.trim().toLowerCase());
}

export function urlContainsCredentials(value: string) {
  try {
    const url = new URL(value);
    return Boolean(url.password) || Array.from(url.searchParams.keys()).some(isSensitiveUrlKey);
  } catch {
    return false;
  }
}
