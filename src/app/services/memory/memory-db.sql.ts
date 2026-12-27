export const MEMORY_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS mem_core_blocks (
  id           TEXT PRIMARY KEY,
  persona_id   TEXT NOT NULL DEFAULT 'default',
  label        TEXT NOT NULL,
  content      TEXT NOT NULL DEFAULT '',
  char_limit   INTEGER NOT NULL DEFAULT 1500,
  updated_at   BIGINT NOT NULL,
  UNIQUE (persona_id, label)
);

CREATE TABLE IF NOT EXISTS mem_recall_messages (
  id           TEXT PRIMARY KEY,
  thread_id    TEXT NOT NULL,
  message_id   TEXT NOT NULL,
  role         TEXT NOT NULL,
  content      TEXT NOT NULL,
  token_count  INTEGER NOT NULL DEFAULT 0,
  evicted      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   BIGINT NOT NULL,
  embedding    vector(768),
  fts          tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(content, ''))
  ) STORED,
  UNIQUE (thread_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_mem_recall_thread_created
  ON mem_recall_messages (thread_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mem_recall_fts_gin
  ON mem_recall_messages USING gin (fts);

CREATE INDEX IF NOT EXISTS idx_mem_recall_embedding_hnsw
  ON mem_recall_messages USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

CREATE TABLE IF NOT EXISTS mem_archival_entries (
  id           TEXT PRIMARY KEY,
  thread_id    TEXT,
  tags         TEXT[] NOT NULL DEFAULT '{}',
  content      TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'agent',
  created_at   BIGINT NOT NULL,
  updated_at   BIGINT NOT NULL,
  embedding    vector(768),
  fts          tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(content, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_mem_archival_thread
  ON mem_archival_entries (thread_id)
  WHERE thread_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_mem_archival_created
  ON mem_archival_entries (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mem_archival_fts_gin
  ON mem_archival_entries USING gin (fts);

CREATE INDEX IF NOT EXISTS idx_mem_archival_embedding_hnsw
  ON mem_archival_entries USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;
`;

export const RECALL_HYBRID_SEARCH_SQL = `
WITH
vector_top AS (
  SELECT
    r.id,
    ROW_NUMBER() OVER (ORDER BY (r.embedding <=> $2::vector) ASC, r.created_at DESC, r.id ASC) AS rank
  FROM mem_recall_messages r
  WHERE r.thread_id = $1
    AND r.embedding IS NOT NULL
    AND ($4::bigint IS NULL OR r.created_at >= $4)
    AND ($5::bigint IS NULL OR r.created_at <= $5)
  ORDER BY (r.embedding <=> $2::vector) ASC
  LIMIT 20
),
ts_query AS (
  SELECT websearch_to_tsquery('english', $3) AS q
),
keyword_top AS (
  SELECT
    r.id,
    ROW_NUMBER() OVER (ORDER BY ts_rank_cd(r.fts, tq.q) DESC, r.created_at DESC, r.id ASC) AS rank
  FROM mem_recall_messages r
  CROSS JOIN ts_query tq
  WHERE r.thread_id = $1
    AND numnode(tq.q) > 0
    AND r.fts @@ tq.q
    AND ($4::bigint IS NULL OR r.created_at >= $4)
    AND ($5::bigint IS NULL OR r.created_at <= $5)
  ORDER BY ts_rank_cd(r.fts, tq.q) DESC
  LIMIT 20
),
fused AS (
  SELECT
    COALESCE(v.id, k.id) AS id,
    (COALESCE(1.0 / (60 + v.rank), 0.0) + COALESCE(1.0 / (60 + k.rank), 0.0))::double precision AS rrf_score
  FROM vector_top v
  FULL OUTER JOIN keyword_top k ON v.id = k.id
)
SELECT
  r.id, r.thread_id, r.message_id, r.role, r.content, r.token_count,
  r.evicted, r.created_at, (r.embedding IS NOT NULL) AS has_embedding,
  f.rrf_score AS score,
  COUNT(*) OVER()::int AS total_count
FROM fused f
JOIN mem_recall_messages r ON r.id = f.id
ORDER BY f.rrf_score DESC, r.created_at DESC
LIMIT $6 OFFSET $7;
`;

export const RECALL_FTS_SEARCH_SQL = `
WITH ts_query AS (
  SELECT websearch_to_tsquery('english', $2) AS q
)
SELECT
  r.id, r.thread_id, r.message_id, r.role, r.content, r.token_count,
  r.evicted, r.created_at, (r.embedding IS NOT NULL) AS has_embedding,
  CASE WHEN numnode(tq.q) > 0 THEN ts_rank_cd(r.fts, tq.q)::double precision ELSE 0.0 END AS score,
  COUNT(*) OVER()::int AS total_count
FROM mem_recall_messages r
CROSS JOIN ts_query tq
WHERE r.thread_id = $1
  AND (numnode(tq.q) = 0 OR r.fts @@ tq.q)
  AND ($3::bigint IS NULL OR r.created_at >= $3)
  AND ($4::bigint IS NULL OR r.created_at <= $4)
ORDER BY score DESC, r.created_at DESC
LIMIT $5 OFFSET $6;
`;

export const ARCHIVAL_HYBRID_SEARCH_SQL = `
WITH
vector_top AS (
  SELECT
    a.id,
    ROW_NUMBER() OVER (ORDER BY (a.embedding <=> $1::vector) ASC, a.created_at DESC, a.id ASC) AS rank
  FROM mem_archival_entries a
  WHERE a.embedding IS NOT NULL
    AND ($3::text IS NULL OR a.thread_id = $3)
    AND ($4::text[] IS NULL OR a.tags && $4::text[])
  ORDER BY (a.embedding <=> $1::vector) ASC
  LIMIT 20
),
ts_query AS (
  SELECT websearch_to_tsquery('english', $2) AS q
),
keyword_top AS (
  SELECT
    a.id,
    ROW_NUMBER() OVER (ORDER BY ts_rank_cd(a.fts, tq.q) DESC, a.created_at DESC, a.id ASC) AS rank
  FROM mem_archival_entries a
  CROSS JOIN ts_query tq
  WHERE numnode(tq.q) > 0
    AND a.fts @@ tq.q
    AND ($3::text IS NULL OR a.thread_id = $3)
    AND ($4::text[] IS NULL OR a.tags && $4::text[])
  ORDER BY ts_rank_cd(a.fts, tq.q) DESC
  LIMIT 20
),
fused AS (
  SELECT
    COALESCE(v.id, k.id) AS id,
    (COALESCE(1.0 / (60 + v.rank), 0.0) + COALESCE(1.0 / (60 + k.rank), 0.0))::double precision AS rrf_score
  FROM vector_top v
  FULL OUTER JOIN keyword_top k ON v.id = k.id
)
SELECT
  a.id, a.thread_id, a.tags, a.content, a.source, a.created_at, a.updated_at,
  (a.embedding IS NOT NULL) AS has_embedding,
  f.rrf_score AS score,
  COUNT(*) OVER()::int AS total_count
FROM fused f
JOIN mem_archival_entries a ON a.id = f.id
ORDER BY f.rrf_score DESC, a.created_at DESC
LIMIT $5 OFFSET $6;
`;

export const ARCHIVAL_FTS_SEARCH_SQL = `
WITH ts_query AS (
  SELECT websearch_to_tsquery('english', $1) AS q
)
SELECT
  a.id, a.thread_id, a.tags, a.content, a.source, a.created_at, a.updated_at,
  (a.embedding IS NOT NULL) AS has_embedding,
  CASE WHEN numnode(tq.q) > 0 THEN ts_rank_cd(a.fts, tq.q)::double precision ELSE 0.0 END AS score,
  COUNT(*) OVER()::int AS total_count
FROM mem_archival_entries a
CROSS JOIN ts_query tq
WHERE (numnode(tq.q) = 0 OR a.fts @@ tq.q)
  AND ($2::text IS NULL OR a.thread_id = $2)
  AND ($3::text[] IS NULL OR a.tags && $3::text[])
ORDER BY score DESC, a.created_at DESC
LIMIT $4 OFFSET $5;
`;
