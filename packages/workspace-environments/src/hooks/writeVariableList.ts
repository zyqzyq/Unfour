import type { QueryClient, QueryKey } from "@tanstack/react-query";

/** A complete list is authoritative only if no other write or refresh won the race. */
export function replaceUnchangedList<Row>(before: Row[] | undefined, rows: Row[], saved: Row[]) {
  return rows === before ? saved : undefined;
}

export async function writeVariableList<Row, Result>(
  client: QueryClient,
  queryKey: QueryKey,
  write: () => Promise<Result>,
  merge: (before: Row[] | undefined, rows: Row[], saved: Result) => Row[] | undefined,
) {
  const before = client.getQueryData<Row[]>(queryKey);
  const saved = await write();
  await client.cancelQueries({ queryKey });
  const current = client.getQueryState<Row[]>(queryKey);
  // Never drop an invalidation when cancelling an earlier reconciliation or
  // a script-triggered refresh. Uncontested saves need no additional read.
  const merged = current?.data && !current.isInvalidated && merge(before, current.data, saved);
  if (merged) client.setQueryData(queryKey, merged);
  else await client.invalidateQueries({ queryKey, refetchType: "all" });
  return saved;
}
