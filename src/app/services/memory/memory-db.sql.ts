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

ALTER TABLE mem_archival_entries ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'user';
ALTER TABLE mem_archival_entries ADD COLUMN IF NOT EXISTS persona_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE mem_archival_entries ADD COLUMN IF NOT EXISTS valid_from BIGINT;
ALTER TABLE mem_archival_entries ADD COLUMN IF NOT EXISTS valid_to BIGINT;
ALTER TABLE mem_archival_entries ADD COLUMN IF NOT EXISTS superseded_by TEXT;
ALTER TABLE mem_archival_entries ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE mem_archival_entries SET valid_from = created_at WHERE valid_from IS NULL;

CREATE INDEX IF NOT EXISTS idx_mem_archival_scope_active
  ON mem_archival_entries (scope, persona_id, thread_id)
  WHERE valid_to IS NULL;

CREATE TABLE IF NOT EXISTS mem_entities (
  id              TEXT PRIMARY KEY,
  scope           TEXT NOT NULL DEFAULT 'user',
  persona_id      TEXT NOT NULL DEFAULT 'default',
  thread_id       TEXT,
  name            TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  entity_type     TEXT NOT NULL DEFAULT 'concept',
  summary         TEXT NOT NULL DEFAULT '',
  created_at      BIGINT NOT NULL,
  updated_at      BIGINT NOT NULL,
  embedding       vector(768),
  fts             tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(name, '') || ' ' || coalesce(summary, ''))
  ) STORED
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mem_entities_scope_name
  ON mem_entities (scope, persona_id, COALESCE(thread_id, ''), normalized_name);

CREATE INDEX IF NOT EXISTS idx_mem_entities_scope
  ON mem_entities (scope, persona_id, thread_id);

CREATE INDEX IF NOT EXISTS idx_mem_entities_fts_gin
  ON mem_entities USING gin (fts);

CREATE INDEX IF NOT EXISTS idx_mem_entities_embedding_hnsw
  ON mem_entities USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

CREATE TABLE IF NOT EXISTS mem_relations (
  id               TEXT PRIMARY KEY,
  scope            TEXT NOT NULL DEFAULT 'user',
  persona_id       TEXT NOT NULL DEFAULT 'default',
  thread_id        TEXT,
  source_entity_id TEXT NOT NULL REFERENCES mem_entities(id) ON DELETE CASCADE,
  relation         TEXT NOT NULL,
  target_entity_id TEXT NOT NULL REFERENCES mem_entities(id) ON DELETE CASCADE,
  fact_id          TEXT REFERENCES mem_archival_entries(id) ON DELETE SET NULL,
  confidence       REAL NOT NULL DEFAULT 1.0,
  valid_from       BIGINT NOT NULL,
  valid_to         BIGINT,
  superseded_by    TEXT,
  created_at       BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_relations_source_active
  ON mem_relations (source_entity_id)
  WHERE valid_to IS NULL;

CREATE INDEX IF NOT EXISTS idx_mem_relations_target_active
  ON mem_relations (target_entity_id)
  WHERE valid_to IS NULL;

CREATE INDEX IF NOT EXISTS idx_mem_relations_scope_active
  ON mem_relations (scope, persona_id, thread_id)
  WHERE valid_to IS NULL;

CREATE TABLE IF NOT EXISTS mem_memory_history (
  id            TEXT PRIMARY KEY,
  target_type   TEXT NOT NULL,
  target_id     TEXT NOT NULL,
  event         TEXT NOT NULL,
  previous_text TEXT,
  new_text      TEXT,
  reason        TEXT,
  thread_id     TEXT,
  created_at    BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_history_target_created
  ON mem_memory_history (target_id, created_at DESC);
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
    AND ($7::boolean OR a.valid_to IS NULL)
    AND ($8::text IS NULL OR a.scope = $8)
    AND (
      CASE WHEN $9::boolean THEN
        (a.scope = 'user'
          OR (a.scope = 'persona' AND a.persona_id = $10)
          OR (a.scope = 'thread' AND $3::text IS NOT NULL AND a.thread_id = $3))
      ELSE
        ($3::text IS NULL OR a.thread_id = $3)
      END
    )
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
    AND ($7::boolean OR a.valid_to IS NULL)
    AND ($8::text IS NULL OR a.scope = $8)
    AND (
      CASE WHEN $9::boolean THEN
        (a.scope = 'user'
          OR (a.scope = 'persona' AND a.persona_id = $10)
          OR (a.scope = 'thread' AND $3::text IS NOT NULL AND a.thread_id = $3))
      ELSE
        ($3::text IS NULL OR a.thread_id = $3)
      END
    )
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
  a.id, a.thread_id, a.scope, a.persona_id, a.tags, a.content, a.source,
  a.created_at, a.updated_at, a.valid_from, a.valid_to, a.superseded_by, a.metadata,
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
  a.id, a.thread_id, a.scope, a.persona_id, a.tags, a.content, a.source,
  a.created_at, a.updated_at, a.valid_from, a.valid_to, a.superseded_by, a.metadata,
  (a.embedding IS NOT NULL) AS has_embedding,
  CASE WHEN numnode(tq.q) > 0 THEN ts_rank_cd(a.fts, tq.q)::double precision ELSE 0.0 END AS score,
  COUNT(*) OVER()::int AS total_count
FROM mem_archival_entries a
CROSS JOIN ts_query tq
WHERE (numnode(tq.q) = 0 OR a.fts @@ tq.q)
  AND ($6::boolean OR a.valid_to IS NULL)
  AND ($7::text IS NULL OR a.scope = $7)
  AND (
    CASE WHEN $8::boolean THEN
      (a.scope = 'user'
        OR (a.scope = 'persona' AND a.persona_id = $9)
        OR (a.scope = 'thread' AND $2::text IS NOT NULL AND a.thread_id = $2))
    ELSE
      ($2::text IS NULL OR a.thread_id = $2)
    END
  )
  AND ($3::text[] IS NULL OR a.tags && $3::text[])
ORDER BY score DESC, a.created_at DESC
LIMIT $4 OFFSET $5;
`;

export const GRAPH_TRAVERSAL_SQL = `
WITH RECURSIVE walk AS (
  SELECT
    r.id AS relation_id,
    r.source_entity_id,
    r.target_entity_id,
    r.relation,
    r.scope,
    r.valid_from,
    1 AS hop,
    ARRAY[r.source_entity_id, r.target_entity_id] AS visited
  FROM mem_relations r
  WHERE r.valid_to IS NULL
    AND (r.source_entity_id = ANY($1::text[]) OR r.target_entity_id = ANY($1::text[]))
    AND (
      r.scope = 'user'
      OR (r.scope = 'persona' AND r.persona_id = $2)
      OR (r.scope = 'thread' AND $3::text IS NOT NULL AND r.thread_id = $3)
    )
  UNION ALL
  SELECT
    r.id AS relation_id,
    r.source_entity_id,
    r.target_entity_id,
    r.relation,
    r.scope,
    r.valid_from,
    w.hop + 1 AS hop,
    w.visited || CASE WHEN r.source_entity_id = ANY(w.visited) THEN r.target_entity_id ELSE r.source_entity_id END
  FROM walk w
  JOIN mem_relations r
    ON r.valid_to IS NULL
    AND (r.source_entity_id = w.target_entity_id OR r.target_entity_id = w.source_entity_id
         OR r.source_entity_id = w.source_entity_id OR r.target_entity_id = w.target_entity_id)
  WHERE w.hop < $4
    AND NOT (
      r.source_entity_id = ANY(w.visited) AND r.target_entity_id = ANY(w.visited)
    )
    AND (
      r.scope = 'user'
      OR (r.scope = 'persona' AND r.persona_id = $2)
      OR (r.scope = 'thread' AND $3::text IS NOT NULL AND r.thread_id = $3)
    )
),
dedup AS (
  SELECT DISTINCT ON (w.relation_id)
    w.relation_id,
    w.source_entity_id,
    w.target_entity_id,
    w.relation,
    w.scope,
    w.valid_from,
    w.hop
  FROM walk w
  ORDER BY w.relation_id, w.hop ASC
)
SELECT
  d.relation_id,
  se.name AS source_name,
  d.relation,
  te.name AS target_name,
  d.scope,
  d.valid_from,
  d.hop
FROM dedup d
JOIN mem_entities se ON se.id = d.source_entity_id
JOIN mem_entities te ON te.id = d.target_entity_id
ORDER BY d.hop ASC, d.valid_from DESC
LIMIT $5;
`;
