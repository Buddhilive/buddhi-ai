/**
 * PGlite schema for the 2D Virtual Classroom.
 *
 * Initialized inside the shared `idb://buddhi-ai-kb-db` database alongside
 * `KB_SCHEMA_SQL` and `MEMORY_SCHEMA_SQL`. Entity-relation triplets (Mem0g)
 * intentionally reuse the existing `mem_entities` and `mem_relations` tables
 * from `memory-db.sql.ts` instead of duplicating a `mem0_triplets` table.
 */
export const CLASSROOM_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS classroom_sessions (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  topic             TEXT NOT NULL DEFAULT '',
  document_ids      TEXT[] NOT NULL DEFAULT '{}',
  stage             TEXT NOT NULL DEFAULT 'introduce',
  status            TEXT NOT NULL DEFAULT 'active',
  active_concept_id TEXT,
  lesson_plan       JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        BIGINT NOT NULL,
  updated_at        BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_classroom_sessions_updated_at
  ON classroom_sessions (updated_at DESC, id ASC);

CREATE INDEX IF NOT EXISTS idx_classroom_sessions_status
  ON classroom_sessions (status);

CREATE TABLE IF NOT EXISTS concept_graph_nodes (
  id               TEXT PRIMARY KEY,
  session_id       TEXT NOT NULL REFERENCES classroom_sessions(id) ON DELETE CASCADE,
  label            TEXT NOT NULL,
  summary          TEXT NOT NULL DEFAULT '',
  order_index      INTEGER NOT NULL DEFAULT 0,
  prerequisite_ids TEXT[] NOT NULL DEFAULT '{}',
  difficulty       REAL NOT NULL DEFAULT 0.5,
  source_chunk_ids TEXT[] NOT NULL DEFAULT '{}',
  metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
  embedding        vector(768),
  created_at       BIGINT NOT NULL,
  updated_at       BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_concept_graph_nodes_session_order
  ON concept_graph_nodes (session_id, order_index ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_concept_graph_nodes_embedding_hnsw
  ON concept_graph_nodes USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

CREATE TABLE IF NOT EXISTS learner_mastery (
  id               TEXT PRIMARY KEY,
  concept_id       TEXT NOT NULL REFERENCES concept_graph_nodes(id) ON DELETE CASCADE,
  session_id       TEXT NOT NULL REFERENCES classroom_sessions(id) ON DELETE CASCADE,
  mastery          REAL NOT NULL DEFAULT 0.0,
  confidence       REAL NOT NULL DEFAULT 0.0,
  stability        REAL NOT NULL DEFAULT 1.0,
  misconceptions   JSONB NOT NULL DEFAULT '[]'::jsonb,
  attempts         INTEGER NOT NULL DEFAULT 0,
  last_reviewed_at BIGINT,
  next_review_at   BIGINT,
  updated_at       BIGINT NOT NULL,
  UNIQUE (concept_id)
);

CREATE INDEX IF NOT EXISTS idx_learner_mastery_session
  ON learner_mastery (session_id);

CREATE INDEX IF NOT EXISTS idx_learner_mastery_next_review
  ON learner_mastery (next_review_at)
  WHERE next_review_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS trace_forest_nodes (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES classroom_sessions(id) ON DELETE CASCADE,
  parent_id  TEXT REFERENCES trace_forest_nodes(id) ON DELETE CASCADE,
  level      SMALLINT NOT NULL CHECK (level IN (1, 2, 3)),
  role       TEXT NOT NULL,
  speaker_id TEXT NOT NULL DEFAULT '',
  concept_id TEXT REFERENCES concept_graph_nodes(id) ON DELETE SET NULL,
  content    TEXT NOT NULL DEFAULT '',
  metadata   JSONB NOT NULL DEFAULT '{}'::jsonb,
  embedding  vector(768),
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trace_forest_nodes_session_created
  ON trace_forest_nodes (session_id, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_trace_forest_nodes_parent
  ON trace_forest_nodes (parent_id)
  WHERE parent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trace_forest_nodes_embedding_hnsw
  ON trace_forest_nodes USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;
`;
