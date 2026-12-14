import { expect, it } from "vitest";
import { isSensitiveFieldName, isSensitiveUrlKey, urlContainsCredentials } from "./sensitive-url";

it("distinguishes ordinary API settings from credential fields", () => {
  for (const name of ["max_tokens", "tokenCount", "password-length", "secret_enabled", "total_tokens"]) {
    expect(isSensitiveFieldName(name)).toBe(false);
    expect(isSensitiveUrlKey(name)).toBe(false);
  }
  for (const name of ["Authorization", "client_secret", "sessionCookie", "db_password", "SERVICE_API_KEY", "x-auth-token", "privateKey"]) {
    expect(isSensitiveFieldName(name)).toBe(true);
    expect(isSensitiveUrlKey(name)).toBe(true);
  }
  expect(isSensitiveUrlKey("auth")).toBe(true);
  expect(isSensitiveUrlKey("X-Amz-Signature")).toBe(true);
  expect(urlContainsCredentials("https://example.invalid/?client%5Fsecret=x")).toBe(true);
  expect(urlContainsCredentials("https://example.invalid/?max_tokens=250")).toBe(false);
});
