export const FACTORY_DB_DATA_DIR = 'idb://buddhi-factory';

/**
 * Isolated PGlite schema for Software Factory.
 * Uses dedicated factory_*, ast_*, and cap_* tables inside idb://buddhi-factory
 * and never touches Chat's mem_* or knowledge base tables.
 */
export const FACTORY_SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Projects & Durable SOP DAG Checkpoints
CREATE TABLE IF NOT EXISTS factory_projects (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  brief           TEXT NOT NULL,
  preset          TEXT NOT NULL DEFAULT 'quick',
  model_id        TEXT NOT NULL,
  compute_mode    TEXT NOT NULL DEFAULT 'auto',
  status          TEXT NOT NULL DEFAULT 'idle',
  current_phase   TEXT NOT NULL DEFAULT 'idle',
  created_at      BIGINT NOT NULL,
  updated_at      BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_factory_projects_updated
  ON factory_projects (updated_at DESC, id ASC);

CREATE TABLE IF NOT EXISTS factory_checkpoints (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  phase           TEXT NOT NULL,
  node_id         TEXT,
  state_json      JSONB NOT NULL,
  created_at      BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_factory_checkpoints_project_created
  ON factory_checkpoints (project_id, created_at DESC);

-- 2. MetaGPT Typed Artifact Pool & Virtual Filesystem
CREATE TABLE IF NOT EXISTS factory_artifacts (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,
  version         INTEGER NOT NULL DEFAULT 1,
  content_json    JSONB NOT NULL,
  created_at      BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_factory_artifacts_project_kind
  ON factory_artifacts (project_id, kind, version DESC);

CREATE TABLE IF NOT EXISTS factory_files (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  path            TEXT NOT NULL,
  language        TEXT NOT NULL,
  content         TEXT NOT NULL,
  ast_status      TEXT NOT NULL DEFAULT 'pending',
  verified        BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at      BIGINT NOT NULL,
  UNIQUE (project_id, path)
);

CREATE INDEX IF NOT EXISTS idx_factory_files_project_path
  ON factory_files (project_id, path ASC);

-- 3. Semantic AST Symbol & Call-Graph Store (Zero-LLM Deterministic Index)
CREATE TABLE IF NOT EXISTS ast_symbols (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  file_path       TEXT NOT NULL,
  symbol_name     TEXT NOT NULL,
  symbol_kind     TEXT NOT NULL,
  signature       TEXT NOT NULL,
  start_line      INTEGER NOT NULL,
  end_line        INTEGER NOT NULL,
  embedding       vector(768),
  fts             tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(symbol_name, '') || ' ' || coalesce(signature, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_ast_symbols_project_file
  ON ast_symbols (project_id, file_path);

CREATE INDEX IF NOT EXISTS idx_ast_symbols_fts
  ON ast_symbols USING gin (fts);

CREATE TABLE IF NOT EXISTS ast_edges (
  project_id      TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  source_id       TEXT NOT NULL REFERENCES ast_symbols(id) ON DELETE CASCADE,
  target_id       TEXT NOT NULL REFERENCES ast_symbols(id) ON DELETE CASCADE,
  relation        TEXT NOT NULL,
  PRIMARY KEY (project_id, source_id, target_id, relation)
);

-- 4. Procedural Capability Graph (Tools, Skills, Rules)
CREATE TABLE IF NOT EXISTS cap_nodes (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT NOT NULL,
  payload_json    JSONB NOT NULL,
  preconditions   JSONB NOT NULL DEFAULT '[]'::jsonb,
  token_cost      INTEGER NOT NULL DEFAULT 100,
  enabled         BOOLEAN NOT NULL DEFAULT TRUE,
  tags            JSONB NOT NULL DEFAULT '[]'::jsonb,
  source          TEXT NOT NULL DEFAULT 'builtin',
  is_customized   BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at      BIGINT NOT NULL DEFAULT 0,
  embedding       vector(768),
  fts             tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(name, '') || ' ' || coalesce(description, ''))
  ) STORED
);

ALTER TABLE cap_nodes ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE cap_nodes ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE cap_nodes ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'builtin';
ALTER TABLE cap_nodes ADD COLUMN IF NOT EXISTS is_customized BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE cap_nodes ADD COLUMN IF NOT EXISTS updated_at BIGINT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_cap_nodes_fts
  ON cap_nodes USING gin (fts);

CREATE TABLE IF NOT EXISTS cap_edges (
  source_id       TEXT NOT NULL REFERENCES cap_nodes(id) ON DELETE CASCADE,
  target_id       TEXT NOT NULL REFERENCES cap_nodes(id) ON DELETE CASCADE,
  relation        TEXT NOT NULL,
  weight          REAL NOT NULL DEFAULT 1.0,
  PRIMARY KEY (source_id, target_id, relation)
);

-- 4b. Per-Agent Capability Graph Membership & Edges (Role-Scoped Views over Shared Catalog)
CREATE TABLE IF NOT EXISTS agent_cap_nodes (
  role            TEXT NOT NULL,
  node_id         TEXT NOT NULL REFERENCES cap_nodes(id) ON DELETE CASCADE,
  enabled         BOOLEAN NOT NULL DEFAULT TRUE,
  source          TEXT NOT NULL DEFAULT 'builtin',
  updated_at      BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (role, node_id)
);

CREATE INDEX IF NOT EXISTS idx_agent_cap_nodes_role
  ON agent_cap_nodes (role);

CREATE TABLE IF NOT EXISTS agent_cap_edges (
  role            TEXT NOT NULL,
  source_id       TEXT NOT NULL REFERENCES cap_nodes(id) ON DELETE CASCADE,
  target_id       TEXT NOT NULL REFERENCES cap_nodes(id) ON DELETE CASCADE,
  relation        TEXT NOT NULL,
  weight          REAL NOT NULL DEFAULT 1.0,
  PRIMARY KEY (role, source_id, target_id, relation)
);

CREATE INDEX IF NOT EXISTS idx_agent_cap_edges_role
  ON agent_cap_edges (role);

-- 5. Inline Episodic Memory & Per-Turn Telemetry
CREATE TABLE IF NOT EXISTS factory_episodic_notes (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,
  summary         TEXT NOT NULL,
  importance      REAL NOT NULL DEFAULT 5.0,
  created_at      BIGINT NOT NULL,
  last_used_at    BIGINT NOT NULL,
  embedding       vector(768)
);

CREATE INDEX IF NOT EXISTS idx_factory_episodic_project_importance
  ON factory_episodic_notes (project_id, importance DESC, last_used_at DESC);

CREATE TABLE IF NOT EXISTS factory_turn_metrics (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  phase           TEXT NOT NULL,
  role            TEXT NOT NULL,
  input_tokens    INTEGER NOT NULL,
  output_tokens   INTEGER NOT NULL,
  prefill_ms      INTEGER NOT NULL,
  decode_ms       INTEGER NOT NULL,
  rlm_depth       INTEGER NOT NULL DEFAULT 0,
  created_at      BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_factory_turn_metrics_project_created
  ON factory_turn_metrics (project_id, created_at DESC);

-- 6. External Documentation Semantic Store (SearXNG + Crawl4AI ingested chunks)
CREATE TABLE IF NOT EXISTS factory_docs (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  url             TEXT NOT NULL,
  title           TEXT NOT NULL DEFAULT '',
  chunk_index     INTEGER NOT NULL DEFAULT 0,
  content         TEXT NOT NULL,
  token_count     INTEGER NOT NULL DEFAULT 0,
  embedding       vector(768),
  fts             tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, ''))
  ) STORED,
  created_at      BIGINT NOT NULL,
  UNIQUE (project_id, url, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_factory_docs_project_url
  ON factory_docs (project_id, url, chunk_index ASC);

CREATE INDEX IF NOT EXISTS idx_factory_docs_fts
  ON factory_docs USING gin (fts);

-- 7. Phase 6: 4-Arm Ablation Benchmark Runs & Checkpointed Results
CREATE TABLE IF NOT EXISTS factory_benchmark_runs (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'idle',
  config_json     JSONB NOT NULL,
  completed_cells INTEGER NOT NULL DEFAULT 0,
  total_cells     INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  created_at      BIGINT NOT NULL,
  updated_at      BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_factory_benchmark_runs_updated
  ON factory_benchmark_runs (updated_at DESC, id ASC);

CREATE TABLE IF NOT EXISTS factory_benchmark_results (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES factory_benchmark_runs(id) ON DELETE CASCADE,
  task_id         TEXT NOT NULL,
  arm             TEXT NOT NULL,
  model_id        TEXT NOT NULL,
  result_json     JSONB NOT NULL,
  completed_at    BIGINT NOT NULL,
  UNIQUE (run_id, task_id, arm)
);

CREATE INDEX IF NOT EXISTS idx_factory_benchmark_results_run
  ON factory_benchmark_results (run_id, completed_at ASC);

-- 8. Customer <-> Agent Chat Messages (isolated BA & PM channels)
CREATE TABLE IF NOT EXISTS factory_messages (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  channel         TEXT NOT NULL DEFAULT 'business_analyst',
  sender          TEXT NOT NULL,
  intent          TEXT,
  content         TEXT NOT NULL,
  linked_task_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  meta_json       JSONB,
  created_at      BIGINT NOT NULL
);

ALTER TABLE factory_messages ADD COLUMN IF NOT EXISTS meta_json JSONB;
ALTER TABLE factory_messages ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'business_analyst';

CREATE INDEX IF NOT EXISTS idx_factory_messages_project_created
  ON factory_messages (project_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_factory_messages_project_channel_created
  ON factory_messages (project_id, channel, created_at ASC);

-- 9. PM-Maintained Kanban Task Board
CREATE TABLE IF NOT EXISTS factory_tasks (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  display_key         TEXT NOT NULL,
  title               TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  column_status       TEXT NOT NULL DEFAULT 'todo',
  priority            TEXT NOT NULL DEFAULT 'medium',
  assignee_role       TEXT NOT NULL DEFAULT 'engineer',
  phase               TEXT NOT NULL DEFAULT 'coding',
  linked_file_paths   JSONB NOT NULL DEFAULT '[]'::jsonb,
  depends_on_task_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  acceptance_criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
  qa_attempts         INTEGER NOT NULL DEFAULT 0,
  last_agent_note     TEXT,
  position            INTEGER NOT NULL DEFAULT 0,
  created_at          BIGINT NOT NULL,
  updated_at          BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_factory_tasks_project_status
  ON factory_tasks (project_id, column_status, position ASC);

-- 10. Unified MemGPT + Mem0/Mem0g Tables (isolated per idb://buddhi-factory DB, scoped by project_id)
CREATE TABLE IF NOT EXISTS mem_core_blocks (
  id           TEXT PRIMARY KEY,
  persona_id   TEXT NOT NULL DEFAULT 'default',
  label        TEXT NOT NULL,
  content      TEXT NOT NULL DEFAULT '',
  char_limit   INTEGER NOT NULL DEFAULT 1500,
  updated_at   BIGINT NOT NULL,
  UNIQUE (persona_id, label)
);

CREATE TABLE IF NOT EXISTS mem_archival_entries (
  id            TEXT PRIMARY KEY,
  thread_id     TEXT,
  scope         TEXT NOT NULL DEFAULT 'thread',
  persona_id    TEXT NOT NULL DEFAULT 'default',
  tags          TEXT[] NOT NULL DEFAULT '{}',
  content       TEXT NOT NULL,
  source        TEXT NOT NULL DEFAULT 'mem0',
  valid_from    BIGINT,
  valid_to      BIGINT,
  superseded_by TEXT,
  metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    BIGINT NOT NULL,
  updated_at    BIGINT NOT NULL,
  embedding     vector(768),
  fts           tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(content, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_factory_mem_archival_scope_active
  ON mem_archival_entries (persona_id, thread_id)
  WHERE valid_to IS NULL;

CREATE INDEX IF NOT EXISTS idx_factory_mem_archival_fts_gin
  ON mem_archival_entries USING gin (fts);

CREATE TABLE IF NOT EXISTS mem_entities (
  id              TEXT PRIMARY KEY,
  scope           TEXT NOT NULL DEFAULT 'thread',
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

CREATE UNIQUE INDEX IF NOT EXISTS uq_factory_mem_entities_scope_name
  ON mem_entities (scope, persona_id, COALESCE(thread_id, ''), normalized_name);

CREATE TABLE IF NOT EXISTS mem_relations (
  id               TEXT PRIMARY KEY,
  scope            TEXT NOT NULL DEFAULT 'thread',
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

CREATE INDEX IF NOT EXISTS idx_factory_mem_relations_active
  ON mem_relations (persona_id, thread_id, source_entity_id)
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

CREATE INDEX IF NOT EXISTS idx_factory_mem_history_thread
  ON mem_memory_history (thread_id, created_at DESC);

-- 8. Test-Time Learning: Project-Local Dynamic Cheatsheet + Version History
CREATE TABLE IF NOT EXISTS factory_cheatsheets (
  project_id      TEXT PRIMARY KEY REFERENCES factory_projects(id) ON DELETE CASCADE,
  content_md      TEXT NOT NULL DEFAULT '',
  token_count     INTEGER NOT NULL DEFAULT 0,
  version         INTEGER NOT NULL DEFAULT 0,
  updated_at      BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS factory_cheatsheet_versions (
  project_id      TEXT NOT NULL REFERENCES factory_projects(id) ON DELETE CASCADE,
  version         INTEGER NOT NULL,
  content_md      TEXT NOT NULL,
  token_count     INTEGER NOT NULL DEFAULT 0,
  task_id         TEXT,
  verifier_status TEXT,
  created_at      BIGINT NOT NULL,
  PRIMARY KEY (project_id, version)
);

-- 9. Test-Time Learning: Global Cross-Project Memento Case Bank
CREATE TABLE IF NOT EXISTS factory_memento_cases (
  id                     TEXT PRIMARY KEY,
  language               TEXT NOT NULL,
  framework              TEXT NOT NULL DEFAULT 'generic',
  task_kind              TEXT NOT NULL DEFAULT 'code',
  error_signature        TEXT NOT NULL DEFAULT '',
  problem_summary        TEXT NOT NULL,
  verified_solution      TEXT NOT NULL,
  outcome                TEXT NOT NULL DEFAULT 'pass',
  reuse_count            INTEGER NOT NULL DEFAULT 0,
  quality_score          REAL NOT NULL DEFAULT 0.5,
  source_project_id      TEXT,
  promoted_capability_id TEXT,
  created_at             BIGINT NOT NULL,
  updated_at             BIGINT NOT NULL,
  embedding              vector(768),
  fts                    tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(error_signature, '') || ' ' || coalesce(problem_summary, '') || ' ' || coalesce(verified_solution, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_factory_memento_scope
  ON factory_memento_cases (language, framework, outcome);

CREATE INDEX IF NOT EXISTS idx_factory_memento_err_sig
  ON factory_memento_cases (error_signature);

CREATE INDEX IF NOT EXISTS idx_factory_memento_fts
  ON factory_memento_cases USING gin (fts);

-- 10. SkillNet 5-Axis Evaluation Scores
CREATE TABLE IF NOT EXISTS factory_skill_evals (
  case_id          TEXT PRIMARY KEY REFERENCES factory_memento_cases(id) ON DELETE CASCADE,
  capability_id    TEXT,
  safety           REAL NOT NULL,
  completeness     REAL NOT NULL,
  executability    REAL NOT NULL,
  maintainability  REAL NOT NULL,
  cost_awareness   REAL NOT NULL,
  composite_score  REAL NOT NULL,
  eligible         BOOLEAN NOT NULL DEFAULT FALSE,
  evaluated_at     BIGINT NOT NULL
);
`;

export const FACTORY_LIST_PROJECTS_SQL = `
SELECT
  id,
  title,
  brief,
  preset,
  model_id,
  compute_mode,
  status,
  current_phase,
  created_at,
  updated_at,
  COUNT(*) OVER()::int AS total_count
FROM factory_projects
WHERE (
  $1 = ''
  OR title ILIKE $1 ESCAPE '\\'
  OR brief ILIKE $1 ESCAPE '\\'
)
ORDER BY updated_at DESC, id ASC
LIMIT $2 OFFSET $3;
`;

export function escapeFactoryLikePattern(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const escaped = trimmed
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '\\%')
    .replaceAll('_', '\\_');
  return `%${escaped}%`;
}
