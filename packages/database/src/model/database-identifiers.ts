import type { DatabaseConnection, DatabaseTable } from "@unfour/command-client";

// HTML collapses whitespace in labels. Make the name's boundaries visible
// without changing the identifier sent to the engine or copied as SQL.
export function identifierLabel(value: string) {
  return /^\s|\s$|\s\s|[."\t\r\n]/.test(value)
    ? JSON.stringify(value).replace(/ {2,}/g, (spaces) => "\u00a0".repeat(spaces.length))
    : value;
}

export function tableLabel(table: DatabaseTable) {
  return [table.catalog, table.schema, table.name]
    .filter((part): part is string => !!part)
    .map(identifierLabel).join(".");
}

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
