ALTER TABLE api_collections ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0
CHECK (typeof(sort_order) = 'integer' AND sort_order >= 0);
ALTER TABLE api_collections ADD COLUMN sort_order_needs_sync INTEGER NOT NULL DEFAULT 0;

-- Use the legacy SQLite list's deterministic name order in each workspace.
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (
    PARTITION BY workspace_id ORDER BY name COLLATE NOCASE, id
  ) - 1 AS position
  FROM api_collections
  WHERE deleted_at IS NULL
)
UPDATE api_collections
SET sort_order = (SELECT position FROM ranked WHERE ranked.id = api_collections.id),
    sort_order_needs_sync = 1
WHERE deleted_at IS NULL;

CREATE INDEX idx_api_collections_workspace_order
ON api_collections(workspace_id, deleted_at, sort_order, name COLLATE NOCASE, id);
