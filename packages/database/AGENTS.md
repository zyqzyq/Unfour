# Database Scope

Own connection settings and trees, schema browsing, SQL editing and execution
UI, results, table previews, query history, and the [Redis workbench](../../docs/architecture/redis-workbench.md).

- Connection selection may use `@unfour/workspace-core`. Keep editor, result,
  and view state local to Database.
- Preserve backend SQL safety classification and stable safety codes.
  UI execution must never bypass capability or confirmation checks for
  high-risk SQL or Redis writes.
