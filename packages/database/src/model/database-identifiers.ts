import type { DatabaseConnection, DatabaseTable } from "@unfour/command-client";

export function quoteDbIdentifier(driver: DatabaseConnection["driver"], value: string) {
  if (driver === "mysql") {
    return `\`${value.split("`").join("``")}\``;
  }
  return `"${value.split('"').join('""')}"`;
}

export function qualifiedSqlName(driver: DatabaseConnection["driver"], table: DatabaseTable) {
  const name = quoteDbIdentifier(driver, table.name);
  // PostgreSQL qualifies by schema; MySQL qualifies by its database (catalog).
  const qualifier = driver === "mysql" ? table.catalog || table.schema
    : driver === "postgres" ? table.schema || "public" : null;
  return qualifier ? `${quoteDbIdentifier(driver, qualifier)}.${name}` : name;
}
