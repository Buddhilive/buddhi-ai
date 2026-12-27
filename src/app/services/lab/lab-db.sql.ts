export const LAB_SCHEMA_SQL = `
ALTER TABLE mem_archival_entries ADD COLUMN IF NOT EXISTS importance REAL NOT NULL DEFAULT 5.0;
ALTER TABLE mem_archival_entries ADD COLUMN IF NOT EXISTS last_accessed_at BIGINT;

CREATE TABLE IF NOT EXISTS lab_projects (
  id                       TEXT PRIMARY KEY,
  title                    TEXT NOT NULL,
  hypothesis               TEXT NOT NULL,
  model_id                 TEXT NOT NULL DEFAULT '',
  status                   TEXT NOT NULL DEFAULT 'idle',
  current_phase            TEXT NOT NULL DEFAULT 'idle',
  run_mode                 TEXT NOT NULL DEFAULT 'checkpoint',
  rewards_json             JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at               BIGINT NOT NULL,
  updated_at               BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lab_projects_updated
  ON lab_projects (updated_at DESC, id ASC);

CREATE TABLE IF NOT EXISTS lab_checkpoints (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES lab_projects(id) ON DELETE CASCADE,
  phase       TEXT NOT NULL,
  state_json  JSONB NOT NULL,
  created_at  BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lab_checkpoints_project_created
  ON lab_checkpoints (project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS lab_artifacts (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES lab_projects(id) ON DELETE CASCADE,
  phase       TEXT NOT NULL,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  content     TEXT NOT NULL,
  mime_type   TEXT NOT NULL DEFAULT 'text/plain',
  metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lab_artifacts_project_created
  ON lab_artifacts (project_id, created_at ASC);

DROP TABLE IF EXISTS lab_preprints;
`;

export const LAB_LIST_PROJECTS_SQL = `
SELECT
  id,
  title,
  hypothesis,
  model_id,
  status,
  current_phase,
  run_mode,
  rewards_json,
  created_at,
  updated_at,
  COUNT(*) OVER()::int AS total_count
FROM lab_projects
WHERE (
  $1 = ''
  OR title ILIKE $1 ESCAPE '\\'
  OR hypothesis ILIKE $1 ESCAPE '\\'
)
ORDER BY updated_at DESC, id ASC
LIMIT $2 OFFSET $3;
`;
