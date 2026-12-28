export const KB_DB_DATA_DIR = 'idb://buddhi-ai-kb-db';

export const KB_SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS documents (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  filename      TEXT NOT NULL,
  mime_type     TEXT NOT NULL,
  size_bytes    BIGINT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'indexing',
  error_message TEXT,
  parent_count  INTEGER NOT NULL DEFAULT 0,
  chunk_count   INTEGER NOT NULL DEFAULT 0,
  created_at    BIGINT NOT NULL,
  updated_at    BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_documents_created_at
  ON documents (created_at DESC, id ASC);

CREATE TABLE IF NOT EXISTS parent_sections (
  id            TEXT PRIMARY KEY,
  document_id   TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  heading_path  TEXT NOT NULL DEFAULT '',
  page_start    INTEGER NOT NULL DEFAULT 1,
  page_end      INTEGER NOT NULL DEFAULT 1,
  content       TEXT NOT NULL,
  token_count   INTEGER NOT NULL DEFAULT 0,
  section_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_parent_sections_document_id
  ON parent_sections (document_id);

CREATE INDEX IF NOT EXISTS idx_parent_sections_document_id_order
  ON parent_sections (document_id, section_order ASC, id ASC);

CREATE TABLE IF NOT EXISTS chunks (
  id          TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  parent_id   TEXT NOT NULL REFERENCES parent_sections(id) ON DELETE CASCADE,
  breadcrumb  TEXT NOT NULL DEFAULT '',
  content     TEXT NOT NULL,
  page_number INTEGER NOT NULL DEFAULT 1,
  bbox        JSONB,
  embedding   vector(768) NOT NULL,
  fts         tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(breadcrumb, '') || ' ' || coalesce(content, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_chunks_document_id
  ON chunks (document_id);

CREATE INDEX IF NOT EXISTS idx_chunks_parent_id
  ON chunks (parent_id);

CREATE INDEX IF NOT EXISTS idx_chunks_embedding_hnsw
  ON chunks USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS idx_chunks_fts_gin
  ON chunks USING gin (fts);
`;

export const HYBRID_SEARCH_RRF_SQL = `
WITH
vector_top AS (
  SELECT
    c.id,
    c.parent_id,
    c.document_id,
    c.page_number,
    c.content AS chunk_content,
    (c.embedding <=> $1::vector) AS distance
  FROM chunks c
  ORDER BY c.embedding <=> $1::vector ASC
  LIMIT 20
),
vector_matches AS (
  SELECT
    id,
    parent_id,
    document_id,
    page_number,
    chunk_content,
    distance,
    ROW_NUMBER() OVER (ORDER BY distance ASC, id ASC) AS rank
  FROM vector_top
),
ts_query AS (
  SELECT websearch_to_tsquery('english', $2) AS q
),
keyword_matches AS (
  SELECT
    c.id,
    c.parent_id,
    c.document_id,
    c.page_number,
    c.content AS chunk_content,
    ROW_NUMBER() OVER (
      ORDER BY ts_rank_cd(c.fts, tq.q) DESC, c.id ASC
    ) AS rank
  FROM chunks c
  CROSS JOIN ts_query tq
  WHERE numnode(tq.q) > 0
    AND c.fts @@ tq.q
  ORDER BY ts_rank_cd(c.fts, tq.q) DESC, c.id ASC
  LIMIT 20
),
fused_chunks AS (
  SELECT
    COALESCE(v.id, k.id) AS chunk_id,
    COALESCE(v.parent_id, k.parent_id) AS parent_id,
    COALESCE(v.document_id, k.document_id) AS document_id,
    COALESCE(v.page_number, k.page_number) AS page_number,
    COALESCE(v.chunk_content, k.chunk_content) AS chunk_content,
    COALESCE(GREATEST(0.0, LEAST(1.0, 1.0 - v.distance)), 0.0)::double precision AS cosine_similarity,
    (COALESCE(1.0 / (60 + v.rank), 0.0) + COALESCE(1.0 / (60 + k.rank), 0.0))::double precision AS rrf_score
  FROM vector_matches v
  FULL OUTER JOIN keyword_matches k ON v.id = k.id
),
deduped_parents AS (
  SELECT
    fc.parent_id,
    fc.document_id,
    fc.page_number,
    fc.chunk_content AS matched_excerpt,
    fc.cosine_similarity,
    fc.rrf_score,
    ROW_NUMBER() OVER (
      PARTITION BY fc.parent_id
      ORDER BY fc.rrf_score DESC, fc.chunk_id ASC
    ) AS parent_rn
  FROM fused_chunks fc
)
SELECT
  dp.parent_id,
  dp.document_id,
  d.title AS document_title,
  d.filename,
  ps.heading_path,
  ps.page_start,
  ps.page_end,
  dp.page_number,
  ps.content AS parent_content,
  dp.matched_excerpt,
  dp.cosine_similarity,
  dp.rrf_score
FROM deduped_parents dp
JOIN parent_sections ps ON ps.id = dp.parent_id
JOIN documents d ON d.id = dp.document_id
WHERE dp.parent_rn = 1
  AND d.status = 'ready'
ORDER BY dp.rrf_score DESC, dp.parent_id ASC
LIMIT $3;
`;

export const LIST_DOCUMENTS_SQL = `
SELECT
  id,
  title,
  filename,
  mime_type,
  size_bytes,
  status,
  error_message,
  parent_count,
  chunk_count,
  created_at,
  updated_at,
  COUNT(*) OVER()::int AS total_count
FROM documents
WHERE (
  $1 = ''
  OR title ILIKE $1 ESCAPE '\\'
  OR filename ILIKE $1 ESCAPE '\\'
)
ORDER BY created_at DESC, id ASC
LIMIT $2 OFFSET $3;
`;

export const GET_DOCUMENT_BY_ID_SQL = `
SELECT
  id,
  title,
  filename,
  mime_type,
  size_bytes,
  status,
  error_message,
  parent_count,
  chunk_count,
  created_at,
  updated_at
FROM documents
WHERE id = $1;
`;

export const GET_DOCUMENT_PARENT_SECTIONS_SQL = `
SELECT
  id,
  document_id,
  heading_path,
  page_start,
  page_end,
  content,
  token_count,
  section_order
FROM parent_sections
WHERE document_id = $1
ORDER BY section_order ASC, id ASC;
`;

export function escapeKbLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function serializeVectorLiteral(vector: readonly number[]): string {
  return `[${vector.join(',')}]`;
}

