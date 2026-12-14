// Presentation and mock diagnostics mirror unfour_core::redaction. Explicit
// Secret flags and configured auth targets take precedence over this fallback.
const metricNames = new Set([
  "maxtokens", "maxcompletiontokens", "maxoutputtokens", "tokencount",
  "prompttokens", "completiontokens", "totaltokens", "inputtokens",
  "outputtokens", "passwordlength", "secretenabled",
]);

export function isSensitiveFieldName(name: string) {
  const key = name.trim().toLowerCase().replace(/[_ -]/g, "");
  return !metricNames.has(key) &&
    /authorization|cookie|password|passwd|secret|token|apikey|privatekey|passphrase|credential|licensekey|^(pwd|connectionstring|databaseurl)$/.test(key);
}

export function isSensitiveUrlKey(key: string) {
  return isSensitiveFieldName(key) || /^(auth|x-auth|sig)$/i.test(key.trim()) || /signature/i.test(key);
}

export function urlContainsCredentials(value: string) {
  try {
    const url = new URL(value);
    return Boolean(url.password) || Array.from(url.searchParams.keys()).some(isSensitiveUrlKey);
  } catch {
    return false;
  }
}
