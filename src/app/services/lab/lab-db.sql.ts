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
  published_to_agentrxiv   BOOLEAN NOT NULL DEFAULT FALSE,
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

CREATE TABLE IF NOT EXISTS lab_preprints (
  id                 TEXT PRIMARY KEY,
  project_id         TEXT NOT NULL REFERENCES lab_projects(id) ON DELETE CASCADE,
  title              TEXT NOT NULL,
  abstract           TEXT NOT NULL,
  markdown           TEXT NOT NULL,
  citations_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
  peer_review_score  REAL NOT NULL DEFAULT 0,
  citation_count     INTEGER NOT NULL DEFAULT 0,
  created_at         BIGINT NOT NULL,
  embedding          vector(768),
  fts                tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(abstract, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_lab_preprints_created
  ON lab_preprints (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_lab_preprints_fts_gin
  ON lab_preprints USING gin (fts);

CREATE INDEX IF NOT EXISTS idx_lab_preprints_embedding_hnsw
  ON lab_preprints USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;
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
  published_to_agentrxiv,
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

export const LAB_PREPRINTS_HYBRID_SEARCH_SQL = `
WITH
vector_top AS (
  SELECT
    p.id,
    ROW_NUMBER() OVER (ORDER BY (p.embedding <=> $1::vector) ASC, p.created_at DESC, p.id ASC) AS rank
  FROM lab_preprints p
  WHERE p.embedding IS NOT NULL
    AND ($4::text IS NULL OR p.project_id <> $4)
  ORDER BY (p.embedding <=> $1::vector) ASC
  LIMIT 15
),
ts_query AS (
  SELECT websearch_to_tsquery('english', $2) AS q
),
keyword_top AS (
  SELECT
    p.id,
    ROW_NUMBER() OVER (ORDER BY ts_rank_cd(p.fts, tq.q) DESC, p.created_at DESC, p.id ASC) AS rank
  FROM lab_preprints p
  CROSS JOIN ts_query tq
  WHERE numnode(tq.q) > 0
    AND p.fts @@ tq.q
    AND ($4::text IS NULL OR p.project_id <> $4)
  ORDER BY ts_rank_cd(p.fts, tq.q) DESC
  LIMIT 15
),
fused AS (
  SELECT
    COALESCE(v.id, k.id) AS id,
    (COALESCE(1.0 / (60 + v.rank), 0.0) + COALESCE(1.0 / (60 + k.rank), 0.0))::double precision AS rrf_score
  FROM vector_top v
  FULL OUTER JOIN keyword_top k ON v.id = k.id
)
SELECT
  p.id,
  p.project_id,
  p.title,
  p.abstract,
  p.markdown,
  p.citations_json,
  p.peer_review_score,
  p.citation_count,
  p.created_at,
  f.rrf_score AS score
FROM fused f
JOIN lab_preprints p ON p.id = f.id
ORDER BY f.rrf_score DESC, p.created_at DESC
LIMIT $3;
`;

export const LAB_PREPRINTS_FTS_SEARCH_SQL = `
WITH ts_query AS (
  SELECT websearch_to_tsquery('english', $1) AS q
)
SELECT
  p.id,
  p.project_id,
  p.title,
  p.abstract,
  p.markdown,
  p.citations_json,
  p.peer_review_score,
  p.citation_count,
  p.created_at,
  CASE WHEN numnode(tq.q) > 0 THEN ts_rank_cd(p.fts, tq.q)::double precision ELSE 0.0 END AS score
FROM lab_preprints p
CROSS JOIN ts_query tq
WHERE (numnode(tq.q) = 0 OR p.fts @@ tq.q)
  AND ($3::text IS NULL OR p.project_id <> $3)
ORDER BY score DESC, p.created_at DESC
LIMIT $2;
`;
