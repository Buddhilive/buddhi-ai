import type { PGlite } from '@electric-sql/pglite';
import { escapeFactoryLikePattern, FACTORY_LIST_PROJECTS_SQL } from './factory-db.sql';
import type { FactoryWasmKernel } from './factory-wasm-bridge';
import {
  FACTORY_ROLES,
  type FactoryAgentCapabilityGraphSnapshot,
  type FactoryAgentCapabilityNodeRecord,
  type FactoryArtifactKind,
  type FactoryArtifactRecord,
  type FactoryAstEdgeRecord,
  type FactoryAstRelation,
  type FactoryAstSearchHit,
  type FactoryAstStatus,
  type FactoryAstSymbolKind,
  type FactoryAstSymbolRecord,
  type FactoryBenchmarkResultRecord,
  type FactoryBenchmarkRunConfig,
  type FactoryBenchmarkRunRecord,
  type FactoryBenchmarkRunStatus,
  type FactoryCapabilityEdgeInput,
  type FactoryCapabilityEdgeRecord,
  type FactoryCapabilityGraphSnapshot,
  type FactoryCapabilityHydratedNode,
  type FactoryCapabilityHydrationResult,
  type FactoryCapabilityKind,
  type FactoryCapabilityNodeInput,
  type FactoryCapabilityNodeRecord,
  type FactoryCapabilityNodeUpsertInput,
  type FactoryCapabilityPredicate,
  type FactoryCapabilityRelation,
  type FactoryCapabilitySource,
  type FactoryChatChannel,
  type FactoryCheckpointRecord,
  type FactoryComputeMode,
  type FactoryDepthGateRequest,
  type FactoryDocChunkInput,
  type FactoryDocRecord,
  type FactoryDocSearchHit,
  type FactoryEpisodicNote,
  type FactoryEpisodicNoteInput,
  type FactoryEpisodicNoteKind,
  type FactoryEpisodicSearchHit,
  type FactoryFileRecord,
  type FactoryGateContext,
  type FactoryLoadedSkillResult,
  type FactoryMessageIntent,
  type FactoryMessageRecord,
  type FactoryMessageSender,
  type FactoryPhase,
  type FactoryPreset,
  type FactoryProject,
  type FactoryProjectPage,
  type FactoryProjectStatus,
  type FactoryRankedEntry,
  type FactoryRlmExecResult,
  type FactoryRole,
  type FactorySalienceEntry,
  type FactorySkillIndexEntry,
  type FactoryTaskPriority,
  type FactoryTaskRecord,
  type FactoryTaskStatus,
  type FactoryTurnTelemetry,
} from './factory.types';

function toNumber(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'bigint') return Number(raw);
  if (typeof raw === 'string') {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

function mapProjectRow(row: Record<string, unknown>): FactoryProject {
  return {
    id: String(row['id']),
    title: String(row['title']),
    brief: String(row['brief']),
    preset: (String(row['preset'] ?? 'quick') as FactoryPreset),
    modelId: String(row['model_id'] ?? ''),
    computeMode: (String(row['compute_mode'] ?? 'auto') as FactoryComputeMode),
    status: (String(row['status'] ?? 'idle') as FactoryProjectStatus),
    currentPhase: (String(row['current_phase'] ?? 'idle') as FactoryPhase),
    createdAt: toNumber(row['created_at']),
    updatedAt: toNumber(row['updated_at']),
  };
}

function mapCheckpointRow(row: Record<string, unknown>): FactoryCheckpointRecord {
  return {
    id: String(row['id']),
    projectId: String(row['project_id']),
    phase: String(row['phase'] ?? 'idle') as FactoryPhase,
    nodeId: row['node_id'] == null ? null : String(row['node_id']),
    state: parseJsonObject(row['state_json']),
    createdAt: toNumber(row['created_at']),
  };
}

function mapArtifactRow(row: Record<string, unknown>): FactoryArtifactRecord {
  return {
    id: String(row['id']),
    projectId: String(row['project_id']),
    kind: String(row['kind'] ?? 'prd') as FactoryArtifactKind,
    version: toNumber(row['version'], 1),
    content: parseJsonObject(row['content_json']),
    createdAt: toNumber(row['created_at']),
  };
}

function mapFileRow(row: Record<string, unknown>): FactoryFileRecord {
  return {
    id: String(row['id']),
    projectId: String(row['project_id']),
    path: String(row['path']),
    language: String(row['language'] ?? 'text'),
    content: String(row['content'] ?? ''),
    astStatus: String(row['ast_status'] ?? 'pending') as FactoryAstStatus,
    verified: row['verified'] === true,
    updatedAt: toNumber(row['updated_at']),
  };
}

function mapTurnMetricRow(row: Record<string, unknown>): FactoryTurnTelemetry {
  return {
    id: String(row['id']),
    projectId: String(row['project_id']),
    phase: String(row['phase'] ?? 'idle') as FactoryPhase,
    role: String(row['role'] ?? 'engineer') as FactoryRole,
    inputTokens: toNumber(row['input_tokens']),
    outputTokens: toNumber(row['output_tokens']),
    prefillMs: toNumber(row['prefill_ms']),
    decodeMs: toNumber(row['decode_ms']),
    rlmDepth: toNumber(row['rlm_depth']),
    createdAt: toNumber(row['created_at']),
  };
}

export async function handleFactoryUpsertProject(
  db: PGlite,
  project: FactoryProject,
): Promise<FactoryProject> {
  await db.query(
    `INSERT INTO factory_projects (
      id, title, brief, preset, model_id, compute_mode, status, current_phase, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      brief = EXCLUDED.brief,
      preset = EXCLUDED.preset,
      model_id = EXCLUDED.model_id,
      compute_mode = EXCLUDED.compute_mode,
      status = EXCLUDED.status,
      current_phase = EXCLUDED.current_phase,
      updated_at = EXCLUDED.updated_at`,
    [
      project.id,
      project.title,
      project.brief,
      project.preset,
      project.modelId,
      project.computeMode,
      project.status,
      project.currentPhase,
      project.createdAt,
      project.updatedAt,
    ],
  );
  return project;
}

export async function handleFactoryListProjects(
  db: PGlite,
  params: { readonly search?: string; readonly page: number; readonly pageSize: number },
): Promise<FactoryProjectPage> {
  const page = Math.max(1, Math.floor(params.page || 1));
  const pageSize = Math.max(1, Math.min(100, Math.floor(params.pageSize || 9)));
  const offset = (page - 1) * pageSize;
  const pattern = escapeFactoryLikePattern(params.search ?? '');

  const res = await db.query<Record<string, unknown>>(FACTORY_LIST_PROJECTS_SQL, [
    pattern,
    pageSize,
    offset,
  ]);
  const totalCount = res.rows.length > 0 ? toNumber(res.rows[0]['total_count']) : 0;

  return {
    items: res.rows.map(mapProjectRow),
    totalCount,
    page,
    pageSize,
  };
}

export async function handleFactoryGetProject(
  db: PGlite,
  id: string,
): Promise<FactoryProject | null> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM factory_projects WHERE id = $1 LIMIT 1`,
    [id],
  );
  return res.rows.length > 0 ? mapProjectRow(res.rows[0]) : null;
}

export async function handleFactoryDeleteProject(db: PGlite, id: string): Promise<boolean> {
  const res = await db.query<{ id: string }>(
    `DELETE FROM factory_projects WHERE id = $1 RETURNING id`,
    [id],
  );
  return res.rows.length > 0;
}

export async function handleFactorySaveCheckpoint(
  db: PGlite,
  record: FactoryCheckpointRecord,
): Promise<FactoryCheckpointRecord> {
  await db.query(
    `INSERT INTO factory_checkpoints (id, project_id, phase, node_id, state_json, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (id) DO UPDATE SET
       phase = EXCLUDED.phase,
       node_id = EXCLUDED.node_id,
       state_json = EXCLUDED.state_json,
       created_at = EXCLUDED.created_at`,
    [
      record.id,
      record.projectId,
      record.phase,
      record.nodeId,
      JSON.stringify(record.state ?? {}),
      record.createdAt,
    ],
  );
  return record;
}

export async function handleFactoryGetLatestCheckpoint(
  db: PGlite,
  projectId: string,
): Promise<FactoryCheckpointRecord | null> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM factory_checkpoints
     WHERE project_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [projectId],
  );
  return res.rows.length > 0 ? mapCheckpointRow(res.rows[0]) : null;
}

export async function handleFactoryListCheckpoints(
  db: PGlite,
  projectId: string,
  limit = 20,
): Promise<readonly FactoryCheckpointRecord[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit || 20)));
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM factory_checkpoints
     WHERE project_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [projectId, safeLimit],
  );
  return res.rows.map(mapCheckpointRow);
}

export async function handleFactoryUpsertArtifact(
  db: PGlite,
  artifact: FactoryArtifactRecord,
): Promise<FactoryArtifactRecord> {
  await db.query(
    `INSERT INTO factory_artifacts (id, project_id, kind, version, content_json, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (id) DO UPDATE SET
       kind = EXCLUDED.kind,
       version = EXCLUDED.version,
       content_json = EXCLUDED.content_json,
       created_at = EXCLUDED.created_at`,
    [
      artifact.id,
      artifact.projectId,
      artifact.kind,
      artifact.version,
      JSON.stringify(artifact.content ?? {}),
      artifact.createdAt,
    ],
  );
  return artifact;
}

export async function handleFactoryListArtifacts(
  db: PGlite,
  projectId: string,
): Promise<readonly FactoryArtifactRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM factory_artifacts
     WHERE project_id = $1
     ORDER BY created_at ASC, version ASC`,
    [projectId],
  );
  return res.rows.map(mapArtifactRow);
}

export async function handleFactoryUpsertFile(
  db: PGlite,
  file: FactoryFileRecord,
): Promise<FactoryFileRecord> {
  const res = await db.query<Record<string, unknown>>(
    `INSERT INTO factory_files (
      id, project_id, path, language, content, ast_status, verified, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    ON CONFLICT (project_id, path) DO UPDATE SET
      language = EXCLUDED.language,
      content = EXCLUDED.content,
      ast_status = EXCLUDED.ast_status,
      verified = EXCLUDED.verified,
      updated_at = EXCLUDED.updated_at
    RETURNING *`,
    [
      file.id,
      file.projectId,
      file.path,
      file.language,
      file.content,
      file.astStatus,
      file.verified,
      file.updatedAt,
    ],
  );
  return res.rows.length > 0 ? mapFileRow(res.rows[0]) : file;
}

export async function handleFactoryListFiles(
  db: PGlite,
  projectId: string,
): Promise<readonly FactoryFileRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM factory_files
     WHERE project_id = $1
     ORDER BY path ASC`,
    [projectId],
  );
  return res.rows.map(mapFileRow);
}

export async function handleFactoryDeleteFile(
  db: PGlite,
  projectId: string,
  path: string,
): Promise<boolean> {
  const res = await db.query<{ id: string }>(
    `DELETE FROM factory_files WHERE project_id = $1 AND path = $2 RETURNING id`,
    [projectId, path],
  );
  return res.rows.length > 0;
}

export async function handleFactoryRecordTurnMetric(
  db: PGlite,
  metric: FactoryTurnTelemetry,
): Promise<FactoryTurnTelemetry> {
  await db.query(
    `INSERT INTO factory_turn_metrics (
      id, project_id, phase, role, input_tokens, output_tokens, prefill_ms, decode_ms, rlm_depth, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    ON CONFLICT (id) DO NOTHING`,
    [
      metric.id,
      metric.projectId,
      metric.phase,
      metric.role,
      metric.inputTokens,
      metric.outputTokens,
      metric.prefillMs,
      metric.decodeMs,
      metric.rlmDepth,
      metric.createdAt,
    ],
  );
  return metric;
}

export async function handleFactoryListTurnMetrics(
  db: PGlite,
  projectId: string,
  limit = 100,
): Promise<readonly FactoryTurnTelemetry[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit || 100)));
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM factory_turn_metrics
     WHERE project_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [projectId, safeLimit],
  );
  return res.rows.map(mapTurnMetricRow);
}

function mapAstSymbolRow(row: Record<string, unknown>): FactoryAstSymbolRecord {
  return {
    id: String(row['id']),
    projectId: String(row['project_id']),
    filePath: String(row['file_path']),
    symbolName: String(row['symbol_name']),
    symbolKind: String(row['symbol_kind'] ?? 'function') as FactoryAstSymbolKind,
    signature: String(row['signature'] ?? ''),
    startLine: toNumber(row['start_line'], 1),
    endLine: toNumber(row['end_line'], 1),
  };
}

function mapAstEdgeRow(row: Record<string, unknown>): FactoryAstEdgeRecord {
  return {
    projectId: String(row['project_id']),
    sourceId: String(row['source_id']),
    targetId: String(row['target_id']),
    relation: String(row['relation'] ?? 'CALLS') as FactoryAstRelation,
  };
}

function parsePreconditions(raw: unknown): FactoryCapabilityPredicate[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  return arr.filter(
    (item): item is FactoryCapabilityPredicate =>
      Boolean(item && typeof item === 'object' && 'key' in item && 'op' in item && 'value' in item),
  );
}

/**
 * Hybrid AST symbol search combining PGlite FTS + optional pgvector cosine similarity
 * fused via Rust WASM RRF, plus 1-hop `ast_edges` hydration.
 */
export async function handleFactorySearchAstHybrid(
  db: PGlite,
  wasm: FactoryWasmKernel,
  params: {
    readonly projectId: string;
    readonly query: string;
    readonly queryEmbedding?: readonly number[];
    readonly limit?: number;
  },
): Promise<readonly FactoryAstSearchHit[]> {
  const limit = Math.max(1, Math.min(50, Math.floor(params.limit ?? 15)));
  const candidateLimit = Math.max(limit * 3, 30);
  const trimmed = params.query.trim();

  const ftsRanks: FactoryRankedEntry[] = [];
  if (trimmed) {
    const ftsRes = await db.query<{ id: string; rank: number }>(
      `SELECT id, ts_rank_cd(fts, plainto_tsquery('english', $2)) AS rank
       FROM ast_symbols
       WHERE project_id = $1 AND fts @@ plainto_tsquery('english', $2)
       ORDER BY rank DESC, id ASC
       LIMIT $3`,
      [params.projectId, trimmed, candidateLimit],
    );
    ftsRes.rows.forEach((row, idx) => {
      ftsRanks.push({ id: row.id, rank: idx + 1, score: Number(row.rank) });
    });

    // Substring fallback when plainto_tsquery misses camelCase/snake_case identifiers
    if (ftsRanks.length === 0) {
      const pattern = escapeFactoryLikePattern(trimmed);
      const likeRes = await db.query<{ id: string }>(
        `SELECT id FROM ast_symbols
         WHERE project_id = $1 AND (symbol_name ILIKE $2 ESCAPE '\\' OR signature ILIKE $2 ESCAPE '\\')
         ORDER BY file_path ASC, start_line ASC
         LIMIT $3`,
        [params.projectId, pattern, candidateLimit],
      );
      likeRes.rows.forEach((row, idx) => {
        ftsRanks.push({ id: row.id, rank: idx + 1 });
      });
    }
  }

  const vectorRanks: FactoryRankedEntry[] = [];
  if (params.queryEmbedding && params.queryEmbedding.length > 0) {
    const vecLiteral = `[${params.queryEmbedding.join(',')}]`;
    const vecRes = await db.query<{ id: string; dist: number }>(
      `SELECT id, (embedding <=> $2::vector) AS dist
       FROM ast_symbols
       WHERE project_id = $1 AND embedding IS NOT NULL
       ORDER BY embedding <=> $2::vector ASC, id ASC
       LIMIT $3`,
      [params.projectId, vecLiteral, candidateLimit],
    );
    vecRes.rows.forEach((row, idx) => {
      vectorRanks.push({ id: row.id, rank: idx + 1, score: 1 - Number(row.dist) });
    });
  }

  if (ftsRanks.length === 0 && vectorRanks.length === 0) {
    return [];
  }

  const fused = wasm.fuseRrf({
    vector_ranks: vectorRanks,
    fts_ranks: ftsRanks,
    limit,
  });
  if (fused.length === 0) return [];

  const ids = fused.map((f) => f.id);
  const symRes = await db.query<Record<string, unknown>>(
    `SELECT id, project_id, file_path, symbol_name, symbol_kind, signature, start_line, end_line
     FROM ast_symbols
     WHERE project_id = $1 AND id = ANY($2::text[])`,
    [params.projectId, ids],
  );
  const symMap = new Map<string, FactoryAstSymbolRecord>();
  for (const row of symRes.rows) {
    const mapped = mapAstSymbolRow(row);
    symMap.set(mapped.id, mapped);
  }

  const edgeRes = await db.query<Record<string, unknown>>(
    `SELECT project_id, source_id, target_id, relation
     FROM ast_edges
     WHERE project_id = $1 AND (source_id = ANY($2::text[]) OR target_id = ANY($2::text[]))`,
    [params.projectId, ids],
  );
  const edgesBySym = new Map<string, FactoryAstEdgeRecord[]>();
  for (const row of edgeRes.rows) {
    const edge = mapAstEdgeRow(row);
    if (symMap.has(edge.sourceId)) {
      const list = edgesBySym.get(edge.sourceId) ?? [];
      list.push(edge);
      edgesBySym.set(edge.sourceId, list);
    }
    if (symMap.has(edge.targetId)) {
      const list = edgesBySym.get(edge.targetId) ?? [];
      list.push(edge);
      edgesBySym.set(edge.targetId, list);
    }
  }

  const hits: FactoryAstSearchHit[] = [];
  for (const item of fused) {
    const symbol = symMap.get(item.id);
    if (!symbol) continue;
    hits.push({
      symbol,
      score: item.score,
      edges: edgesBySym.get(item.id) ?? [],
    });
  }
  return hits;
}

function isFactoryRole(value: unknown): value is FactoryRole {
  return typeof value === 'string' && (FACTORY_ROLES as readonly string[]).includes(value);
}

/**
 * Computes transitive cascade-disable info for an agent's capability graph.
 * When node A has a DEPENDS_ON or REQUIRES edge to node B, and B is disabled,
 * A is also effectively disabled (and B is recorded in disabledByParentIds).
 */
export function computeCascadedDisabledMap(
  nodes: readonly { readonly id: string; readonly enabled: boolean }[],
  edges: readonly { readonly sourceId: string; readonly targetId: string; readonly relation: string }[],
): ReadonlyMap<string, readonly string[]> {
  const directlyDisabled = new Set<string>(nodes.filter((n) => !n.enabled).map((n) => n.id));
  const dependentsOf = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.relation === 'DEPENDS_ON' || edge.relation === 'REQUIRES') {
      const list = dependentsOf.get(edge.targetId) ?? [];
      list.push(edge.sourceId);
      dependentsOf.set(edge.targetId, list);
    }
  }

  const cascadedBy = new Map<string, Set<string>>();
  const queue: { nodeId: string; rootDisabled: string }[] = [];

  for (const disabledId of directlyDisabled) {
    for (const dep of dependentsOf.get(disabledId) ?? []) {
      if (!directlyDisabled.has(dep)) {
        queue.push({ nodeId: dep, rootDisabled: disabledId });
      }
    }
  }

  while (queue.length > 0) {
    const { nodeId, rootDisabled } = queue.shift()!;
    let roots = cascadedBy.get(nodeId);
    if (!roots) {
      roots = new Set<string>();
      cascadedBy.set(nodeId, roots);
    }
    if (roots.has(rootDisabled)) continue;
    roots.add(rootDisabled);

    for (const nextDep of dependentsOf.get(nodeId) ?? []) {
      if (!directlyDisabled.has(nextDep)) {
        queue.push({ nodeId: nextDep, rootDisabled });
      }
    }
  }

  const result = new Map<string, readonly string[]>();
  for (const [id, roots] of cascadedBy) {
    result.set(id, [...roots]);
  }
  return result;
}

/**
 * Hybrid RRF + precondition gating + 1-hop capability hydration under <= tokenBudget.
 * Scopes strictly to the active role's `agent_cap_nodes` & `agent_cap_edges` when populated,
 * applying cascade-disable for any node whose prerequisite is disabled.
 */
export function buildOrTsQuery(rawQuery: string): string {
  const STOP_WORDS = new Set([
    'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'be', 'by', 'at', 'as', 'from', 'that', 'this',
  ]);
  const tokens = rawQuery
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  const unique = [...new Set(tokens)].slice(0, 14);
  return unique.join(' | ');
}

export async function handleFactoryHydrateCapabilities(
  db: PGlite,
  wasm: FactoryWasmKernel,
  params: {
    readonly query: string;
    readonly queryEmbedding?: readonly number[];
    readonly context: FactoryGateContext;
    readonly tokenBudget?: number;
    readonly progressive?: boolean;
    readonly excludeIds?: readonly string[];
  },
): Promise<FactoryCapabilityHydrationResult> {
  const startMs = performance.now();
  const trimmed = params.query.trim();
  const activeRole = isFactoryRole(params.context.role) ? params.context.role : null;
  const excludeSet = new Set(params.excludeIds ?? []);

  let useAgentScope = false;
  if (activeRole) {
    const scopeCheck = await db.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM agent_cap_nodes WHERE role = $1`,
      [activeRole],
    );
    useAgentScope = Number(scopeCheck.rows[0]?.cnt ?? 0) > 0;
  }

  const allNodesRes = useAgentScope
    ? await db.query<Record<string, unknown>>(
        `SELECT c.id, c.kind, c.name, c.description, c.payload_json, c.preconditions,
                c.token_cost, a.enabled AS enabled
         FROM agent_cap_nodes a
         INNER JOIN cap_nodes c ON c.id = a.node_id
         WHERE a.role = $1`,
        [activeRole],
      )
    : await db.query<Record<string, unknown>>(
        `SELECT id, kind, name, description, payload_json, preconditions, token_cost, enabled FROM cap_nodes`,
      );

  if (allNodesRes.rows.length === 0) {
    return {
      nodes: [],
      totalTokens: 0,
      tokenBudget: Math.min(params.tokenBudget ?? 800, 800),
      prunedByPrecondition: [],
      prunedByConflict: [],
      prunedByBudget: [],
      durationMs: Math.round((performance.now() - startMs) * 100) / 100,
    };
  }

  const ftsRanks: FactoryRankedEntry[] = [];
  if (trimmed) {
    const orTsQuery = buildOrTsQuery(trimmed);
    if (orTsQuery.length > 0) {
      const ftsRes = useAgentScope
        ? await db.query<{ id: string; rank: number }>(
            `SELECT c.id, ts_rank_cd(c.fts, to_tsquery('english', $2)) AS rank
             FROM agent_cap_nodes a
             INNER JOIN cap_nodes c ON c.id = a.node_id
             WHERE a.role = $1 AND c.fts @@ to_tsquery('english', $2)
             ORDER BY rank DESC, c.id ASC
             LIMIT 60`,
            [activeRole, orTsQuery],
          )
        : await db.query<{ id: string; rank: number }>(
            `SELECT id, ts_rank_cd(fts, to_tsquery('english', $1)) AS rank
             FROM cap_nodes
             WHERE fts @@ to_tsquery('english', $1)
             ORDER BY rank DESC, id ASC
             LIMIT 60`,
            [orTsQuery],
          );
      ftsRes.rows.forEach((row, idx) => {
        ftsRanks.push({ id: row.id, rank: idx + 1, score: Number(row.rank) });
      });
    }

    if (ftsRanks.length === 0) {
      const fallbackTokens = [...new Set(trimmed.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2))].slice(0, 8);
      if (fallbackTokens.length > 0) {
        const patterns = fallbackTokens.map((t) => escapeFactoryLikePattern(t));
        const likeRes = useAgentScope
          ? await db.query<{ id: string }>(
              `SELECT c.id
               FROM agent_cap_nodes a
               INNER JOIN cap_nodes c ON c.id = a.node_id
               WHERE a.role = $1 AND (
                 c.name ILIKE ANY($2::text[]) ESCAPE '\\'
                 OR c.description ILIKE ANY($2::text[]) ESCAPE '\\'
                 OR array_to_string(c.tags, ' ') ILIKE ANY($2::text[]) ESCAPE '\\'
               )
               ORDER BY c.id ASC
               LIMIT 60`,
              [activeRole, patterns],
            )
          : await db.query<{ id: string }>(
              `SELECT id FROM cap_nodes
               WHERE name ILIKE ANY($1::text[]) ESCAPE '\\'
                 OR description ILIKE ANY($1::text[]) ESCAPE '\\'
                 OR array_to_string(tags, ' ') ILIKE ANY($1::text[]) ESCAPE '\\'
               ORDER BY id ASC
               LIMIT 60`,
              [patterns],
            );
        likeRes.rows.forEach((row, idx) => {
          ftsRanks.push({ id: row.id, rank: idx + 1 });
        });
      }
    }
  }

  const vectorRanks: FactoryRankedEntry[] = [];
  if (params.queryEmbedding && params.queryEmbedding.length > 0) {
    const vecLiteral = `[${params.queryEmbedding.join(',')}]`;
    const vecRes = useAgentScope
      ? await db.query<{ id: string; dist: number }>(
          `SELECT c.id, (c.embedding <=> $2::vector) AS dist
           FROM agent_cap_nodes a
           INNER JOIN cap_nodes c ON c.id = a.node_id
           WHERE a.role = $1 AND c.embedding IS NOT NULL
           ORDER BY c.embedding <=> $2::vector ASC, c.id ASC
           LIMIT 60`,
          [activeRole, vecLiteral],
        )
      : await db.query<{ id: string; dist: number }>(
          `SELECT id, (embedding <=> $1::vector) AS dist
           FROM cap_nodes
           WHERE embedding IS NOT NULL
           ORDER BY embedding <=> $1::vector ASC, id ASC
           LIMIT 60`,
          [vecLiteral],
        );
    vecRes.rows.forEach((row, idx) => {
      vectorRanks.push({ id: row.id, rank: idx + 1, score: 1 - Number(row.dist) });
    });
  }

  const scoreMap = new Map<string, number>();
  if (ftsRanks.length > 0 || vectorRanks.length > 0) {
    const fused = wasm.fuseRrf({
      vector_ranks: vectorRanks,
      fts_ranks: ftsRanks,
    });
    for (const item of fused) {
      scoreMap.set(item.id, item.score);
    }
  }

  const edgesRes = useAgentScope
    ? await db.query<Record<string, unknown>>(
        `SELECT source_id, target_id, relation, weight FROM agent_cap_edges WHERE role = $1`,
        [activeRole],
      )
    : await db.query<Record<string, unknown>>(
        `SELECT source_id, target_id, relation, weight FROM cap_edges`,
      );

  const rawEdges = edgesRes.rows.map((row) => ({
    sourceId: String(row['source_id']),
    targetId: String(row['target_id']),
    relation: String(row['relation'] ?? 'REQUIRES') as FactoryCapabilityRelation,
    weight: toNumber(row['weight'], 1),
  }));

  const cascadedDisabled = computeCascadedDisabledMap(
    allNodesRes.rows.map((r) => ({ id: String(r['id']), enabled: r['enabled'] !== false })),
    rawEdges,
  );

  const rowMap = new Map<string, Record<string, unknown>>();
  const gateNodes: FactoryCapabilityNodeInput[] = [];
  for (const row of allNodesRes.rows) {
    const id = String(row['id']);
    if (excludeSet.has(id)) continue;
    rowMap.set(id, row);
    const kind = String(row['kind'] ?? 'tool') as FactoryCapabilityKind;
    const effectiveEnabled = row['enabled'] !== false && !cascadedDisabled.has(id);
    const rawTokenCost = toNumber(row['token_cost'], 100);
    // In progressive mode, skills appear only as compact index entries until explicitly loaded.
    const gatedTokenCost = params.progressive && kind === 'skill' ? Math.min(rawTokenCost, 20) : rawTokenCost;
    gateNodes.push({
      id,
      kind,
      name: String(row['name'] ?? ''),
      token_cost: gatedTokenCost,
      rrf_score: scoreMap.get(id) ?? 0.001,
      preconditions: parsePreconditions(row['preconditions']),
      enabled: effectiveEnabled,
    });
  }

  const gateEdges: FactoryCapabilityEdgeInput[] = rawEdges
    .filter((edge) => !excludeSet.has(edge.sourceId) && !excludeSet.has(edge.targetId))
    .map((edge) => ({
      source_id: edge.sourceId,
      target_id: edge.targetId,
      relation: edge.relation,
      weight: edge.weight,
    }));

  const gateResult = wasm.gateCapabilities({
    context: params.context,
    nodes: gateNodes,
    edges: gateEdges,
    token_budget: params.tokenBudget,
  });

  const depSet = new Set(gateResult.hydrated_dependency_ids);
  const nodes: FactoryCapabilityHydratedNode[] = [];
  for (const id of gateResult.selected_ids) {
    const row = rowMap.get(id);
    if (!row) continue;
    nodes.push({
      id,
      kind: String(row['kind'] ?? 'tool') as FactoryCapabilityKind,
      name: String(row['name'] ?? ''),
      description: String(row['description'] ?? ''),
      payload: parseJsonObject(row['payload_json']),
      tokenCost: toNumber(row['token_cost'], 100),
      score: scoreMap.get(id) ?? 0.001,
      hydratedViaDependency: depSet.has(id),
    });
  }

  return {
    nodes,
    totalTokens: gateResult.total_tokens,
    tokenBudget: gateResult.token_budget,
    prunedByPrecondition: gateResult.pruned_by_precondition,
    prunedByConflict: gateResult.pruned_by_conflict,
    prunedByBudget: gateResult.pruned_by_budget,
    durationMs: Math.round((performance.now() - startMs) * 100) / 100,
  };
}

/**
 * Executes a depth-bounded (`depth <= 1`) RLM inspection query validated by Rust WASM `depth_gate`
 * and caps the serialized result to `<= 600` tokens.
 */
export async function handleFactoryExecuteRlmQuery(
  db: PGlite,
  wasm: FactoryWasmKernel,
  request: FactoryDepthGateRequest,
): Promise<FactoryRlmExecResult> {
  const plan = wasm.validateRlmQuery(request);
  if (!plan.allowed || !plan.sql) {
    return {
      allowed: false,
      nextDepth: plan.next_depth,
      content: '',
      tokens: 0,
      truncated: false,
      rowCount: 0,
      reason: plan.reason ?? 'RLM query denied by depth_gate.',
    };
  }

  if (request.query.kind === 'read_file_slice') {
    const [projectId, filePath, startLineRaw, endLineRaw] = plan.params;
    const res = await db.query<{ path: string; language: string; content: string }>(plan.sql, [
      projectId,
      filePath,
    ]);
    if (res.rows.length === 0) {
      return {
        allowed: true,
        nextDepth: plan.next_depth,
        content: '',
        tokens: 0,
        truncated: false,
        rowCount: 0,
        reason: null,
      };
    }
    const startLine = Math.max(1, Number(startLineRaw ?? 1));
    const endLine = Math.max(startLine, Number(endLineRaw ?? startLine));
    const lines = res.rows[0].content.split(/\r?\n/);
    const slice = lines
      .slice(startLine - 1, endLine)
      .map((line, idx) => `${startLine + idx}: ${line}`)
      .join('\n');
    const capped = wasm.capRlmOutput(slice, plan.max_output_tokens);
    return {
      allowed: true,
      nextDepth: plan.next_depth,
      content: capped.content,
      tokens: capped.tokens,
      truncated: capped.truncated,
      rowCount: 1,
      reason: null,
    };
  }

  const res = await db.query<Record<string, unknown>>(plan.sql, [...plan.params]);
  const serialized = JSON.stringify(res.rows, null, 2);
  const capped = wasm.capRlmOutput(serialized, plan.max_output_tokens);
  return {
    allowed: true,
    nextDepth: plan.next_depth,
    content: capped.content,
    tokens: capped.tokens,
    truncated: capped.truncated,
    rowCount: res.rows.length,
    reason: null,
  };
}

/**
 * Lazily backfills 768-dim pgvector embeddings onto existing `cap_nodes` rows.
 */
export async function handleFactoryUpsertCapabilityEmbeddings(
  db: PGlite,
  embeddings: Readonly<Record<string, readonly number[]>>,
): Promise<{ readonly updatedCount: number }> {
  const entries = Object.entries(embeddings).filter(
    ([, vec]) => Array.isArray(vec) && vec.length > 0,
  );
  if (entries.length === 0) {
    return { updatedCount: 0 };
  }

  let updatedCount = 0;
  await db.transaction(async (tx) => {
    for (const [id, vec] of entries) {
      const vecLiteral = `[${vec.join(',')}]`;
      const res = await tx.query<{ id: string }>(
        `UPDATE cap_nodes SET embedding = $2::vector WHERE id = $1 RETURNING id`,
        [id, vecLiteral],
      );
      if (res.rows.length > 0) {
        updatedCount++;
      }
    }
  });
  return { updatedCount };
}

function mapDocRow(row: Record<string, unknown>): FactoryDocRecord {
  return {
    id: String(row['id']),
    projectId: String(row['project_id']),
    url: String(row['url']),
    title: String(row['title'] ?? ''),
    chunkIndex: toNumber(row['chunk_index'], 0),
    content: String(row['content'] ?? ''),
    tokenCount: toNumber(row['token_count'], 0),
    createdAt: toNumber(row['created_at'], 0),
  };
}

/**
 * Idempotently replaces documentation chunks for each ingested URL in `factory_docs`.
 */
export async function handleFactoryUpsertDocs(
  db: PGlite,
  wasm: FactoryWasmKernel | null,
  params: {
    readonly projectId: string;
    readonly chunks: readonly FactoryDocChunkInput[];
  },
): Promise<{ readonly upsertedCount: number; readonly urls: readonly string[] }> {
  if (params.chunks.length === 0) {
    return { upsertedCount: 0, urls: [] };
  }

  const now = Date.now();
  const urls = Array.from(new Set(params.chunks.map((c) => c.url)));
  let upsertedCount = 0;

  await db.transaction(async (tx) => {
    for (const url of urls) {
      await tx.query(`DELETE FROM factory_docs WHERE project_id = $1 AND url = $2`, [
        params.projectId,
        url,
      ]);
    }

    for (const chunk of params.chunks) {
      const id = `doc:${params.projectId}:${chunk.url}#${chunk.chunkIndex}`;
      const tokenCount = wasm
        ? wasm.countTokens(chunk.content)
        : Math.max(1, Math.ceil(chunk.content.length / 4));
      const vecLiteral =
        chunk.embedding && chunk.embedding.length > 0
          ? `[${chunk.embedding.join(',')}]`
          : null;

      await tx.query(
        `INSERT INTO factory_docs (
          id, project_id, url, title, chunk_index, content, token_count, embedding, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector, $9)
        ON CONFLICT (project_id, url, chunk_index) DO UPDATE SET
          title = EXCLUDED.title,
          content = EXCLUDED.content,
          token_count = EXCLUDED.token_count,
          embedding = EXCLUDED.embedding,
          created_at = EXCLUDED.created_at`,
        [
          id,
          params.projectId,
          chunk.url,
          chunk.title,
          chunk.chunkIndex,
          chunk.content,
          tokenCount,
          vecLiteral,
          now,
        ],
      );
      upsertedCount++;
    }
  });

  return { upsertedCount, urls };
}

export async function handleFactoryListDocs(
  db: PGlite,
  projectId: string,
  url?: string,
): Promise<readonly FactoryDocRecord[]> {
  if (url) {
    const res = await db.query<Record<string, unknown>>(
      `SELECT id, project_id, url, title, chunk_index, content, token_count, created_at
       FROM factory_docs
       WHERE project_id = $1 AND url = $2
       ORDER BY chunk_index ASC`,
      [projectId, url],
    );
    return res.rows.map(mapDocRow);
  }
  const res = await db.query<Record<string, unknown>>(
    `SELECT id, project_id, url, title, chunk_index, content, token_count, created_at
     FROM factory_docs
     WHERE project_id = $1
     ORDER BY created_at DESC, url ASC, chunk_index ASC`,
    [projectId],
  );
  return res.rows.map(mapDocRow);
}

export async function handleFactoryDeleteDocs(
  db: PGlite,
  projectId: string,
  url?: string,
): Promise<{ readonly deletedCount: number }> {
  if (url) {
    const res = await db.query<{ id: string }>(
      `DELETE FROM factory_docs WHERE project_id = $1 AND url = $2 RETURNING id`,
      [projectId, url],
    );
    return { deletedCount: res.rows.length };
  }
  const res = await db.query<{ id: string }>(
    `DELETE FROM factory_docs WHERE project_id = $1 RETURNING id`,
    [projectId],
  );
  return { deletedCount: res.rows.length };
}

/**
 * Hybrid pgvector + FTS Reciprocal Rank Fusion search over `factory_docs`.
 */
export async function handleFactorySearchDocsHybrid(
  db: PGlite,
  wasm: FactoryWasmKernel,
  params: {
    readonly projectId: string;
    readonly query: string;
    readonly queryEmbedding?: readonly number[];
    readonly limit?: number;
  },
): Promise<readonly FactoryDocSearchHit[]> {
  const limit = Math.max(1, Math.min(30, Math.floor(params.limit ?? 8)));
  const trimmed = params.query.trim();

  const ftsRanks: FactoryRankedEntry[] = [];
  if (trimmed) {
    const ftsRes = await db.query<{ id: string; rank: number }>(
      `SELECT id, ts_rank_cd(fts, plainto_tsquery('english', $2)) AS rank
       FROM factory_docs
       WHERE project_id = $1 AND fts @@ plainto_tsquery('english', $2)
       ORDER BY rank DESC, id ASC
       LIMIT 40`,
      [params.projectId, trimmed],
    );
    ftsRes.rows.forEach((row, idx) => {
      ftsRanks.push({ id: row.id, rank: idx + 1, score: Number(row.rank) });
    });

    if (ftsRanks.length === 0) {
      const pattern = escapeFactoryLikePattern(trimmed);
      const likeRes = await db.query<{ id: string }>(
        `SELECT id FROM factory_docs
         WHERE project_id = $1
           AND (title ILIKE $2 ESCAPE '\\' OR content ILIKE $2 ESCAPE '\\')
         ORDER BY chunk_index ASC, id ASC
         LIMIT 40`,
        [params.projectId, pattern],
      );
      likeRes.rows.forEach((row, idx) => {
        ftsRanks.push({ id: row.id, rank: idx + 1 });
      });
    }
  }

  const vectorRanks: FactoryRankedEntry[] = [];
  if (params.queryEmbedding && params.queryEmbedding.length > 0) {
    const vecLiteral = `[${params.queryEmbedding.join(',')}]`;
    const vecRes = await db.query<{ id: string; dist: number }>(
      `SELECT id, (embedding <=> $2::vector) AS dist
       FROM factory_docs
       WHERE project_id = $1 AND embedding IS NOT NULL
       ORDER BY embedding <=> $2::vector ASC, id ASC
       LIMIT 40`,
      [params.projectId, vecLiteral],
    );
    vecRes.rows.forEach((row, idx) => {
      vectorRanks.push({ id: row.id, rank: idx + 1, score: 1 - Number(row.dist) });
    });
  }

  if (ftsRanks.length === 0 && vectorRanks.length === 0) {
    return [];
  }

  const fused = wasm.fuseRrf({
    vector_ranks: vectorRanks,
    fts_ranks: ftsRanks,
    limit,
  });

  if (fused.length === 0) {
    return [];
  }

  const ids = fused.map((f) => f.id);
  const rowsRes = await db.query<Record<string, unknown>>(
    `SELECT id, project_id, url, title, chunk_index, content, token_count, created_at
     FROM factory_docs
     WHERE project_id = $1 AND id = ANY($2::text[])`,
    [params.projectId, ids],
  );
  const byId = new Map<string, FactoryDocRecord>();
  for (const row of rowsRes.rows) {
    const doc = mapDocRow(row);
    byId.set(doc.id, doc);
  }

  const hits: FactoryDocSearchHit[] = [];
  for (const item of fused) {
    const doc = byId.get(item.id);
    if (!doc) continue;
    hits.push({ doc, score: item.score });
  }
  return hits;
}

function mapEpisodicNoteRow(row: Record<string, unknown>): FactoryEpisodicNote {
  return {
    id: String(row['id']),
    projectId: String(row['project_id']),
    kind: String(row['kind'] ?? 'decision') as FactoryEpisodicNoteKind,
    summary: String(row['summary'] ?? ''),
    importance: toNumber(row['importance'], 5),
    createdAt: toNumber(row['created_at'], 0),
    lastUsedAt: toNumber(row['last_used_at'], 0),
  };
}

export async function handleFactoryUpsertEpisodicNote(
  db: PGlite,
  note: FactoryEpisodicNoteInput,
): Promise<FactoryEpisodicNote> {
  const now = Date.now();
  const id =
    note.id?.trim() ||
    `epi:${note.projectId}:${now.toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
  const summary = note.summary.trim();
  const importance = Number.isFinite(note.importance) ? Number(note.importance) : 5.0;
  const createdAt = note.createdAt ?? now;
  const lastUsedAt = note.lastUsedAt ?? createdAt;
  const vecLiteral =
    note.embedding && note.embedding.length > 0 ? `[${note.embedding.join(',')}]` : null;

  await db.query(
    `INSERT INTO factory_episodic_notes (
      id, project_id, kind, summary, importance, created_at, last_used_at, embedding
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector)
    ON CONFLICT (id) DO UPDATE SET
      kind = EXCLUDED.kind,
      summary = EXCLUDED.summary,
      importance = EXCLUDED.importance,
      last_used_at = EXCLUDED.last_used_at,
      embedding = COALESCE(EXCLUDED.embedding, factory_episodic_notes.embedding)`,
    [id, note.projectId, note.kind, summary, importance, createdAt, lastUsedAt, vecLiteral],
  );

  return {
    id,
    projectId: note.projectId,
    kind: note.kind,
    summary,
    importance,
    createdAt,
    lastUsedAt,
  };
}

export async function handleFactoryListEpisodicNotes(
  db: PGlite,
  projectId: string,
  limit = 20,
): Promise<readonly FactoryEpisodicNote[]> {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const res = await db.query<Record<string, unknown>>(
    `SELECT id, project_id, kind, summary, importance, created_at, last_used_at
     FROM factory_episodic_notes
     WHERE project_id = $1
     ORDER BY importance DESC, last_used_at DESC, id ASC
     LIMIT $2`,
    [projectId, safeLimit],
  );
  return res.rows.map(mapEpisodicNoteRow);
}

export async function handleFactoryTouchEpisodicNotes(
  db: PGlite,
  projectId: string,
  ids: readonly string[],
  usedAt = Date.now(),
): Promise<{ readonly updatedCount: number }> {
  if (ids.length === 0) return { updatedCount: 0 };
  const res = await db.query<{ id: string }>(
    `UPDATE factory_episodic_notes
     SET last_used_at = $3
     WHERE project_id = $1 AND id = ANY($2::text[])
     RETURNING id`,
    [projectId, [...ids], usedAt],
  );
  return { updatedCount: res.rows.length };
}

/**
 * Ranks inline episodic notes via hybrid pgvector + keyword/FTS + salience decay.
 * Gracefully falls back to salience + keyword ranking when embeddings are absent.
 */
export async function handleFactorySearchEpisodicNotes(
  db: PGlite,
  wasm: FactoryWasmKernel | null,
  params: {
    readonly projectId: string;
    readonly query: string;
    readonly queryEmbedding?: readonly number[];
    readonly limit?: number;
  },
): Promise<readonly FactoryEpisodicSearchHit[]> {
  const limit = Math.max(1, Math.min(20, Math.floor(params.limit ?? 3)));
  const allNotes = await handleFactoryListEpisodicNotes(db, params.projectId, 100);
  if (allNotes.length === 0) return [];

  const byId = new Map<string, FactoryEpisodicNote>();
  for (const n of allNotes) {
    byId.set(n.id, n);
  }

  const trimmed = params.query.trim();
  const ftsRanks: FactoryRankedEntry[] = [];
  if (trimmed) {
    const ftsRes = await db.query<{ id: string; rank: number }>(
      `SELECT id, ts_rank_cd(to_tsvector('english', summary), plainto_tsquery('english', $2)) AS rank
       FROM factory_episodic_notes
       WHERE project_id = $1
         AND to_tsvector('english', summary) @@ plainto_tsquery('english', $2)
       ORDER BY rank DESC, importance DESC, id ASC
       LIMIT 40`,
      [params.projectId, trimmed],
    );
    ftsRes.rows.forEach((row, idx) => {
      ftsRanks.push({ id: row.id, rank: idx + 1, score: Number(row.rank) });
    });

    if (ftsRanks.length === 0) {
      const pattern = escapeFactoryLikePattern(trimmed);
      const likeRes = await db.query<{ id: string }>(
        `SELECT id FROM factory_episodic_notes
         WHERE project_id = $1 AND summary ILIKE $2 ESCAPE '\\'
         ORDER BY importance DESC, last_used_at DESC, id ASC
         LIMIT 40`,
        [params.projectId, pattern],
      );
      likeRes.rows.forEach((row, idx) => {
        ftsRanks.push({ id: row.id, rank: idx + 1 });
      });
    }
  }

  const vectorRanks: FactoryRankedEntry[] = [];
  if (params.queryEmbedding && params.queryEmbedding.length > 0) {
    const vecLiteral = `[${params.queryEmbedding.join(',')}]`;
    const vecRes = await db.query<{ id: string; dist: number }>(
      `SELECT id, (embedding <=> $2::vector) AS dist
       FROM factory_episodic_notes
       WHERE project_id = $1 AND embedding IS NOT NULL
       ORDER BY embedding <=> $2::vector ASC, id ASC
       LIMIT 40`,
      [params.projectId, vecLiteral],
    );
    vecRes.rows.forEach((row, idx) => {
      vectorRanks.push({ id: row.id, rank: idx + 1, score: 1 - Number(row.dist) });
    });
  }

  // Always seed salience entries so even if neither vector nor FTS matched, top salient notes surface.
  const nowMs = Date.now();
  const salience: FactorySalienceEntry[] = allNotes.map((n) => ({
    id: n.id,
    importance: n.importance,
    last_used_at: n.lastUsedAt,
  }));

  if (wasm) {
    const fused = wasm.fuseRrf({
      vector_ranks: vectorRanks,
      fts_ranks: ftsRanks.length > 0 ? ftsRanks : allNotes.map((n, i) => ({ id: n.id, rank: i + 1 })),
      salience,
      now_ms: nowMs,
      limit,
    });
    const hits: FactoryEpisodicSearchHit[] = [];
    for (const item of fused) {
      const note = byId.get(item.id);
      if (note) {
        hits.push({ note, score: item.score });
      }
    }
    return hits;
  }

  // Deterministic JS fallback when WASM is unavailable
  const queryTerms = trimmed
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length >= 3);
  const scored = allNotes.map((note) => {
    const lower = note.summary.toLowerCase();
    const keywordHits = queryTerms.reduce((acc, term) => acc + (lower.includes(term) ? 1 : 0), 0);
    const ageHours = Math.max(0, (nowMs - note.lastUsedAt) / (1000 * 60 * 60));
    const recency = Math.pow(0.5, ageHours / 24);
    const score = (note.importance / 10) * (0.5 + 0.5 * recency) + keywordHits * 0.25;
    return { note, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

// ── Phase 6: Benchmark Runs & Checkpointed Results ──────────────────────────

function mapBenchmarkRunRow(row: Record<string, unknown>): FactoryBenchmarkRunRecord {
  const config = parseJsonObject(row['config_json']) as unknown as FactoryBenchmarkRunConfig;
  const lastErrorRaw = row['last_error'];
  return {
    id: String(row['id']),
    title: String(row['title'] ?? ''),
    status: String(row['status'] ?? 'idle') as FactoryBenchmarkRunStatus,
    config,
    completedCells: toNumber(row['completed_cells'], 0),
    totalCells: toNumber(row['total_cells'], 0),
    lastError: typeof lastErrorRaw === 'string' && lastErrorRaw.length > 0 ? lastErrorRaw : undefined,
    createdAt: toNumber(row['created_at'], 0),
    updatedAt: toNumber(row['updated_at'], 0),
  };
}

export async function handleFactoryUpsertBenchmarkRun(
  db: PGlite,
  run: FactoryBenchmarkRunRecord,
): Promise<FactoryBenchmarkRunRecord> {
  await db.query(
    `INSERT INTO factory_benchmark_runs (
      id, title, status, config_json, completed_cells, total_cells, last_error, created_at, updated_at
    ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9)
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      status = EXCLUDED.status,
      config_json = EXCLUDED.config_json,
      completed_cells = EXCLUDED.completed_cells,
      total_cells = EXCLUDED.total_cells,
      last_error = EXCLUDED.last_error,
      updated_at = EXCLUDED.updated_at`,
    [
      run.id,
      run.title,
      run.status,
      JSON.stringify(run.config),
      run.completedCells,
      run.totalCells,
      run.lastError ?? null,
      run.createdAt,
      run.updatedAt,
    ],
  );
  return run;
}

export async function handleFactoryListBenchmarkRuns(
  db: PGlite,
  limit = 20,
): Promise<readonly FactoryBenchmarkRunRecord[]> {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const res = await db.query<Record<string, unknown>>(
    `SELECT id, title, status, config_json, completed_cells, total_cells, last_error, created_at, updated_at
     FROM factory_benchmark_runs
     ORDER BY updated_at DESC, id ASC
     LIMIT $1`,
    [safeLimit],
  );
  return res.rows.map(mapBenchmarkRunRow);
}

export async function handleFactoryGetBenchmarkRun(
  db: PGlite,
  id: string,
): Promise<FactoryBenchmarkRunRecord | null> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT id, title, status, config_json, completed_cells, total_cells, last_error, created_at, updated_at
     FROM factory_benchmark_runs
     WHERE id = $1
     LIMIT 1`,
    [id],
  );
  if (res.rows.length === 0) return null;
  return mapBenchmarkRunRow(res.rows[0]);
}

export async function handleFactoryDeleteBenchmarkRun(
  db: PGlite,
  id: string,
): Promise<boolean> {
  const res = await db.query<{ id: string }>(
    `DELETE FROM factory_benchmark_runs WHERE id = $1 RETURNING id`,
    [id],
  );
  return res.rows.length > 0;
}

export async function handleFactoryUpsertBenchmarkResult(
  db: PGlite,
  result: FactoryBenchmarkResultRecord,
): Promise<FactoryBenchmarkResultRecord> {
  await db.query(
    `INSERT INTO factory_benchmark_results (
      id, run_id, task_id, arm, model_id, result_json, completed_at
    ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
    ON CONFLICT (run_id, task_id, arm) DO UPDATE SET
      id = EXCLUDED.id,
      model_id = EXCLUDED.model_id,
      result_json = EXCLUDED.result_json,
      completed_at = EXCLUDED.completed_at`,
    [
      result.id,
      result.runId,
      result.taskId,
      result.arm,
      result.modelId,
      JSON.stringify(result),
      result.completedAt,
    ],
  );
  return result;
}

export async function handleFactoryListBenchmarkResults(
  db: PGlite,
  runId: string,
): Promise<readonly FactoryBenchmarkResultRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT result_json
     FROM factory_benchmark_results
     WHERE run_id = $1
     ORDER BY completed_at ASC, id ASC`,
    [runId],
  );
  return res.rows.map(
    (row) => parseJsonObject(row['result_json']) as unknown as FactoryBenchmarkResultRecord,
  );
}

function parseTags(raw: unknown): readonly string[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  return arr.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

function mapCapabilityNodeRow(row: Record<string, unknown>): FactoryCapabilityNodeRecord {
  return {
    id: String(row['id'] ?? ''),
    kind: String(row['kind'] ?? 'skill') as FactoryCapabilityKind,
    name: String(row['name'] ?? ''),
    description: String(row['description'] ?? ''),
    payload: parseJsonObject(row['payload_json']),
    preconditions: parsePreconditions(row['preconditions']),
    tokenCost: toNumber(row['token_cost'], 100),
    enabled: row['enabled'] !== false,
    tags: parseTags(row['tags']),
    source: (String(row['source'] ?? 'builtin') === 'user' ? 'user' : 'builtin') as FactoryCapabilitySource,
    isCustomized: Boolean(row['is_customized']),
    updatedAt: toNumber(row['updated_at'], 0),
  };
}

export async function handleFactoryListCapabilities(
  db: PGlite,
): Promise<FactoryCapabilityGraphSnapshot> {
  const [nodesRes, edgesRes] = await Promise.all([
    db.query<Record<string, unknown>>(
      `SELECT id, kind, name, description, payload_json, preconditions, token_cost,
              enabled, tags, source, is_customized, updated_at
       FROM cap_nodes
       ORDER BY kind ASC, name ASC, id ASC`,
    ),
    db.query<Record<string, unknown>>(
      `SELECT source_id, target_id, relation, weight
       FROM cap_edges
       ORDER BY source_id ASC, target_id ASC, relation ASC`,
    ),
  ]);

  return {
    nodes: nodesRes.rows.map(mapCapabilityNodeRow),
    edges: edgesRes.rows.map((row) => ({
      sourceId: String(row['source_id'] ?? ''),
      targetId: String(row['target_id'] ?? ''),
      relation: String(row['relation'] ?? 'REQUIRES') as FactoryCapabilityRelation,
      weight: toNumber(row['weight'], 1),
    })),
  };
}

export async function handleFactoryUpsertCapabilityNode(
  db: PGlite,
  wasm: FactoryWasmKernel | null,
  input: FactoryCapabilityNodeUpsertInput,
): Promise<FactoryCapabilityNodeRecord> {
  const now = Date.now();
  const serialized = `[${input.kind.toUpperCase()}] ${input.name}: ${input.description}\n${JSON.stringify(input.payload)}`;
  const computedCost =
    typeof input.tokenCost === 'number' && input.tokenCost > 0
      ? Math.floor(input.tokenCost)
      : wasm
        ? Math.max(1, wasm.countTokens(serialized))
        : Math.max(1, Math.ceil(serialized.length / 4));

  const existingRes = await db.query<{ source: string }>(
    `SELECT source FROM cap_nodes WHERE id = $1`,
    [input.id],
  );
  const existingSource = existingRes.rows[0]?.source;
  const source: FactoryCapabilitySource =
    input.source ?? (existingSource === 'builtin' ? 'builtin' : 'user');
  const isCustomized = input.isCustomized ?? (source === 'builtin' && existingRes.rows.length > 0);
  const enabled = input.enabled ?? true;
  const tags = input.tags ?? [];

  await db.query(
    `INSERT INTO cap_nodes (
      id, kind, name, description, payload_json, preconditions, token_cost,
      enabled, tags, source, is_customized, updated_at
    ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9::jsonb, $10, $11, $12)
    ON CONFLICT (id) DO UPDATE SET
      kind = EXCLUDED.kind,
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      payload_json = EXCLUDED.payload_json,
      preconditions = EXCLUDED.preconditions,
      token_cost = EXCLUDED.token_cost,
      enabled = EXCLUDED.enabled,
      tags = EXCLUDED.tags,
      source = EXCLUDED.source,
      is_customized = EXCLUDED.is_customized,
      updated_at = EXCLUDED.updated_at`,
    [
      input.id,
      input.kind,
      input.name,
      input.description,
      JSON.stringify(input.payload),
      JSON.stringify(input.preconditions),
      computedCost,
      enabled,
      JSON.stringify(tags),
      source,
      isCustomized,
      now,
    ],
  );

  const res = await db.query<Record<string, unknown>>(
    `SELECT id, kind, name, description, payload_json, preconditions, token_cost,
            enabled, tags, source, is_customized, updated_at
     FROM cap_nodes WHERE id = $1`,
    [input.id],
  );
  return mapCapabilityNodeRow(res.rows[0]);
}

export async function handleFactoryDeleteCapabilityNode(
  db: PGlite,
  id: string,
): Promise<boolean> {
  const res = await db.query<{ id: string }>(
    `DELETE FROM cap_nodes WHERE id = $1 RETURNING id`,
    [id],
  );
  return res.rows.length > 0;
}

export async function handleFactoryToggleCapabilityNode(
  db: PGlite,
  id: string,
  enabled: boolean,
): Promise<FactoryCapabilityNodeRecord | null> {
  const now = Date.now();
  const res = await db.query<Record<string, unknown>>(
    `UPDATE cap_nodes
     SET enabled = $2,
         is_customized = CASE WHEN source = 'builtin' THEN TRUE ELSE is_customized END,
         updated_at = $3
     WHERE id = $1
     RETURNING id, kind, name, description, payload_json, preconditions, token_cost,
               enabled, tags, source, is_customized, updated_at`,
    [id, enabled, now],
  );
  return res.rows[0] ? mapCapabilityNodeRow(res.rows[0]) : null;
}

export async function handleFactoryUpsertCapabilityEdge(
  db: PGlite,
  edge: FactoryCapabilityEdgeRecord,
): Promise<FactoryCapabilityEdgeRecord> {
  await db.query(
    `INSERT INTO cap_edges (source_id, target_id, relation, weight)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (source_id, target_id, relation) DO UPDATE SET
       weight = EXCLUDED.weight`,
    [edge.sourceId, edge.targetId, edge.relation, edge.weight],
  );
  return edge;
}

export async function handleFactoryDeleteCapabilityEdge(
  db: PGlite,
  sourceId: string,
  targetId: string,
  relation: FactoryCapabilityRelation,
): Promise<boolean> {
  const res = await db.query<{ source_id: string }>(
    `DELETE FROM cap_edges
     WHERE source_id = $1 AND target_id = $2 AND relation = $3
     RETURNING source_id`,
    [sourceId, targetId, relation],
  );
  return res.rows.length > 0;
}

// ── Per-Agent Capability Graph Handlers ──────────────────────────────────────

export async function handleFactoryListAgentCapabilities(
  db: PGlite,
  role: FactoryRole,
): Promise<FactoryAgentCapabilityGraphSnapshot> {
  const [agentNodesRes, agentEdgesRes, catalogRes, usageRes] = await Promise.all([
    db.query<Record<string, unknown>>(
      `SELECT c.id, c.kind, c.name, c.description, c.payload_json, c.preconditions,
              c.token_cost, c.tags, c.source, c.is_customized, c.updated_at,
              a.enabled AS agent_enabled, a.source AS agent_source
       FROM agent_cap_nodes a
       INNER JOIN cap_nodes c ON c.id = a.node_id
       WHERE a.role = $1
       ORDER BY c.kind ASC, c.name ASC, c.id ASC`,
      [role],
    ),
    db.query<Record<string, unknown>>(
      `SELECT source_id, target_id, relation, weight
       FROM agent_cap_edges
       WHERE role = $1
       ORDER BY source_id ASC, target_id ASC, relation ASC`,
      [role],
    ),
    db.query<Record<string, unknown>>(
      `SELECT id, kind, name, description, payload_json, preconditions, token_cost,
              enabled, tags, source, is_customized, updated_at
       FROM cap_nodes
       ORDER BY kind ASC, name ASC, id ASC`,
    ),
    db.query<{ role: string; node_id: string }>(
      `SELECT role, node_id FROM agent_cap_nodes ORDER BY role ASC`,
    ),
  ]);

  const roleUsageMap: Record<string, FactoryRole[]> = {};
  for (const row of usageRes.rows) {
    if (!isFactoryRole(row.role)) continue;
    const list = roleUsageMap[row.node_id] ?? [];
    if (!list.includes(row.role)) list.push(row.role);
    roleUsageMap[row.node_id] = list;
  }

  const edges: FactoryCapabilityEdgeRecord[] = agentEdgesRes.rows.map((row) => ({
    sourceId: String(row['source_id'] ?? ''),
    targetId: String(row['target_id'] ?? ''),
    relation: String(row['relation'] ?? 'REQUIRES') as FactoryCapabilityRelation,
    weight: toNumber(row['weight'], 1),
  }));

  const cascadedDisabled = computeCascadedDisabledMap(
    agentNodesRes.rows.map((r) => ({
      id: String(r['id'] ?? ''),
      enabled: r['agent_enabled'] !== false,
    })),
    edges,
  );

  const nodes: FactoryAgentCapabilityNodeRecord[] = agentNodesRes.rows.map((row) => {
    const base = mapCapabilityNodeRow(row);
    const enabled = row['agent_enabled'] !== false;
    const disabledByParentIds = cascadedDisabled.get(base.id) ?? [];
    return {
      ...base,
      enabled,
      role,
      agentSource: (String(row['agent_source'] ?? 'builtin') === 'user'
        ? 'user'
        : 'builtin') as FactoryCapabilitySource,
      attachedRoles: roleUsageMap[base.id] ?? [role],
      cascadedDisabled: disabledByParentIds.length > 0,
      disabledByParentIds,
    };
  });

  return {
    role,
    nodes,
    edges,
    catalogNodes: catalogRes.rows.map(mapCapabilityNodeRow),
    roleUsageMap,
  };
}

export async function handleFactoryAttachCapabilityToAgent(
  db: PGlite,
  params: {
    readonly role: FactoryRole;
    readonly nodeId: string;
    readonly enabled?: boolean;
    readonly source?: FactoryCapabilitySource;
  },
): Promise<boolean> {
  const now = Date.now();
  const enabled = params.enabled ?? true;
  const source: FactoryCapabilitySource = params.source ?? 'user';
  await db.query(
    `INSERT INTO agent_cap_nodes (role, node_id, enabled, source, updated_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (role, node_id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       updated_at = EXCLUDED.updated_at`,
    [params.role, params.nodeId, enabled, source, now],
  );
  return true;
}

export async function handleFactoryDetachCapabilityFromAgent(
  db: PGlite,
  role: FactoryRole,
  nodeId: string,
): Promise<boolean> {
  await db.query(
    `DELETE FROM agent_cap_edges
     WHERE role = $1 AND (source_id = $2 OR target_id = $2)`,
    [role, nodeId],
  );
  const res = await db.query<{ node_id: string }>(
    `DELETE FROM agent_cap_nodes
     WHERE role = $1 AND node_id = $2
     RETURNING node_id`,
    [role, nodeId],
  );
  return res.rows.length > 0;
}

export async function handleFactoryToggleAgentCapability(
  db: PGlite,
  role: FactoryRole,
  nodeId: string,
  enabled: boolean,
): Promise<boolean> {
  const now = Date.now();
  const res = await db.query<{ node_id: string }>(
    `UPDATE agent_cap_nodes
     SET enabled = $3, updated_at = $4
     WHERE role = $1 AND node_id = $2
     RETURNING node_id`,
    [role, nodeId, enabled, now],
  );
  return res.rows.length > 0;
}

export async function handleFactoryUpsertAgentCapabilityEdge(
  db: PGlite,
  role: FactoryRole,
  edge: FactoryCapabilityEdgeRecord,
): Promise<FactoryCapabilityEdgeRecord> {
  await db.query(
    `INSERT INTO agent_cap_edges (role, source_id, target_id, relation, weight)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (role, source_id, target_id, relation) DO UPDATE SET
       weight = EXCLUDED.weight`,
    [role, edge.sourceId, edge.targetId, edge.relation, edge.weight],
  );
  return edge;
}

export async function handleFactoryDeleteAgentCapabilityEdge(
  db: PGlite,
  role: FactoryRole,
  sourceId: string,
  targetId: string,
  relation: FactoryCapabilityRelation,
): Promise<boolean> {
  const res = await db.query<{ source_id: string }>(
    `DELETE FROM agent_cap_edges
     WHERE role = $1 AND source_id = $2 AND target_id = $3 AND relation = $4
     RETURNING source_id`,
    [role, sourceId, targetId, relation],
  );
  return res.rows.length > 0;
}

/**
 * Progressive disclosure skill loader (`load_skill` action):
 * Loads full payloads for the requested `skillIds` from the specified agent's active graph
 * and returns 1-hop child capabilities (`DEPENDS_ON` / `REQUIRES` / `APPLIES_TO`) so the agent
 * can traverse deeper on demand without cluttering the initial context window.
 */
export async function handleFactoryLoadAgentSkills(
  db: PGlite,
  role: FactoryRole,
  skillIds: readonly string[],
): Promise<FactoryLoadedSkillResult> {
  const cleanIds = Array.from(
    new Set(skillIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  );
  if (cleanIds.length === 0) {
    return { loadedNodes: [], unlockedChildren: [], totalTokens: 0 };
  }

  const snap = await handleFactoryListAgentCapabilities(db, role);
  const activeById = new Map<string, FactoryAgentCapabilityNodeRecord>();
  const activeByName = new Map<string, FactoryAgentCapabilityNodeRecord>();
  for (const node of snap.nodes) {
    if (!node.enabled || node.cascadedDisabled) continue;
    activeById.set(node.id, node);
    activeByName.set(node.name.toLowerCase(), node);
  }

  const loadedIds = new Set<string>();
  const loadedNodes: FactoryCapabilityHydratedNode[] = [];
  let totalTokens = 0;

  for (const rawId of cleanIds) {
    const match = activeById.get(rawId) ?? activeByName.get(rawId.toLowerCase());
    if (!match || loadedIds.has(match.id)) continue;
    loadedIds.add(match.id);
    totalTokens += match.tokenCost;
    loadedNodes.push({
      id: match.id,
      kind: match.kind,
      name: match.name,
      description: match.description,
      payload: match.payload,
      tokenCost: match.tokenCost,
      score: 1.0,
      hydratedViaDependency: false,
    });
  }

  // Expose 1-hop child capabilities that depend on or apply to any loaded skill
  const childIdsByParent = new Map<string, Set<string>>();
  for (const edge of snap.edges) {
    if (edge.relation === 'DEPENDS_ON' || edge.relation === 'REQUIRES' || edge.relation === 'APPLIES_TO') {
      const set = childIdsByParent.get(edge.targetId) ?? new Set<string>();
      set.add(edge.sourceId);
      childIdsByParent.set(edge.targetId, set);
    }
  }

  const unlockedSet = new Set<string>();
  const unlockedChildren: FactorySkillIndexEntry[] = [];
  for (const parentId of loadedIds) {
    for (const childId of childIdsByParent.get(parentId) ?? []) {
      if (loadedIds.has(childId) || unlockedSet.has(childId)) continue;
      const child = activeById.get(childId);
      if (!child) continue;
      unlockedSet.add(childId);
      unlockedChildren.push({
        id: child.id,
        name: child.name,
        kind: child.kind,
        description: child.description,
        tokenCost: child.tokenCost,
        childIds: [...(childIdsByParent.get(child.id) ?? [])].filter((id) => activeById.has(id)),
      });
    }
  }

  return {
    loadedNodes,
    unlockedChildren,
    totalTokens,
  };
}

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === 'string');
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === 'string')
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapTaskRow(row: Record<string, unknown>): FactoryTaskRecord {
  return {
    id: String(row['id']),
    projectId: String(row['project_id']),
    displayKey: String(row['display_key'] ?? 'T-01'),
    title: String(row['title'] ?? ''),
    description: String(row['description'] ?? ''),
    status: String(row['column_status'] ?? 'todo') as FactoryTaskStatus,
    priority: String(row['priority'] ?? 'medium') as FactoryTaskPriority,
    assigneeRole: String(row['assignee_role'] ?? 'engineer') as FactoryRole,
    phase: String(row['phase'] ?? 'coding') as FactoryPhase,
    linkedFilePaths: parseJsonStringArray(row['linked_file_paths']),
    dependsOnTaskIds: parseJsonStringArray(row['depends_on_task_ids']),
    acceptanceCriteria: parseJsonStringArray(row['acceptance_criteria']),
    qaAttempts: toNumber(row['qa_attempts']),
    lastAgentNote: row['last_agent_note'] == null ? undefined : String(row['last_agent_note']),
    position: toNumber(row['position']),
    createdAt: toNumber(row['created_at']),
    updatedAt: toNumber(row['updated_at']),
  };
}

function mapMessageRow(row: Record<string, unknown>): FactoryMessageRecord {
  const rawMeta = parseJsonObject(row['meta_json']);
  const sender = String(row['sender'] ?? 'customer') as FactoryMessageSender;
  const intent =
    row['intent'] == null ? undefined : (String(row['intent']) as FactoryMessageIntent);
  const rawChannel = row['channel'] == null ? '' : String(row['channel']);
  const isPipelineMessage =
    sender === 'qa_engineer' ||
    sender === 'engineer' ||
    sender === 'architect' ||
    sender === 'system' ||
    intent === 'task_breakdown';
  const channel: FactoryChatChannel = isPipelineMessage
    ? 'pipeline'
    : rawChannel === 'product_manager' || rawChannel === 'business_analyst' || rawChannel === 'pipeline'
      ? rawChannel
      : sender === 'product_manager'
        ? 'product_manager'
        : 'business_analyst';
  return {
    id: String(row['id']),
    projectId: String(row['project_id']),
    channel,
    sender,
    intent,
    content: String(row['content'] ?? ''),
    linkedTaskIds: parseJsonStringArray(row['linked_task_ids']),
    ...(Object.keys(rawMeta).length > 0 ? { meta: rawMeta as FactoryMessageRecord['meta'] } : {}),
    createdAt: toNumber(row['created_at']),
  };
}

export async function handleFactoryUpsertTask(
  db: PGlite,
  task: FactoryTaskRecord,
): Promise<FactoryTaskRecord> {
  await db.query(
    `INSERT INTO factory_tasks (
      id, project_id, display_key, title, description, column_status, priority,
      assignee_role, phase, linked_file_paths, depends_on_task_ids, acceptance_criteria,
      qa_attempts, last_agent_note, position, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7,
      $8, $9, $10::jsonb, $11::jsonb, $12::jsonb,
      $13, $14, $15, $16, $17
    )
    ON CONFLICT (id) DO UPDATE SET
      display_key = EXCLUDED.display_key,
      title = EXCLUDED.title,
      description = EXCLUDED.description,
      column_status = EXCLUDED.column_status,
      priority = EXCLUDED.priority,
      assignee_role = EXCLUDED.assignee_role,
      phase = EXCLUDED.phase,
      linked_file_paths = EXCLUDED.linked_file_paths,
      depends_on_task_ids = EXCLUDED.depends_on_task_ids,
      acceptance_criteria = EXCLUDED.acceptance_criteria,
      qa_attempts = EXCLUDED.qa_attempts,
      last_agent_note = EXCLUDED.last_agent_note,
      position = EXCLUDED.position,
      updated_at = EXCLUDED.updated_at`,
    [
      task.id,
      task.projectId,
      task.displayKey,
      task.title,
      task.description,
      task.status,
      task.priority,
      task.assigneeRole,
      task.phase,
      JSON.stringify(task.linkedFilePaths),
      JSON.stringify(task.dependsOnTaskIds),
      JSON.stringify(task.acceptanceCriteria),
      task.qaAttempts,
      task.lastAgentNote ?? null,
      task.position,
      task.createdAt,
      task.updatedAt,
    ],
  );
  return task;
}

export async function handleFactoryUpsertTasks(
  db: PGlite,
  tasks: readonly FactoryTaskRecord[],
): Promise<readonly FactoryTaskRecord[]> {
  for (const task of tasks) {
    await handleFactoryUpsertTask(db, task);
  }
  return tasks;
}

export async function handleFactoryListTasks(
  db: PGlite,
  projectId: string,
): Promise<readonly FactoryTaskRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM factory_tasks
     WHERE project_id = $1
     ORDER BY position ASC, created_at ASC`,
    [projectId],
  );
  return res.rows.map(mapTaskRow);
}

export async function handleFactoryUpdateTaskStatus(
  db: PGlite,
  params: {
    readonly id: string;
    readonly status: FactoryTaskStatus;
    readonly assigneeRole?: FactoryRole;
    readonly lastAgentNote?: string;
    readonly qaAttempts?: number;
  },
): Promise<FactoryTaskRecord | null> {
  const now = Date.now();
  const res = await db.query<Record<string, unknown>>(
    `UPDATE factory_tasks
     SET column_status = $2,
         assignee_role = COALESCE($3, assignee_role),
         last_agent_note = COALESCE($4, last_agent_note),
         qa_attempts = COALESCE($5, qa_attempts),
         updated_at = $6
     WHERE id = $1
     RETURNING *`,
    [
      params.id,
      params.status,
      params.assigneeRole ?? null,
      params.lastAgentNote ?? null,
      params.qaAttempts ?? null,
      now,
    ],
  );
  return res.rows.length > 0 ? mapTaskRow(res.rows[0]) : null;
}

export async function handleFactoryDeleteTask(db: PGlite, id: string): Promise<boolean> {
  const res = await db.query<{ id: string }>(
    `DELETE FROM factory_tasks WHERE id = $1 RETURNING id`,
    [id],
  );
  return res.rows.length > 0;
}

export async function handleFactoryAppendMessage(
  db: PGlite,
  message: FactoryMessageRecord,
): Promise<FactoryMessageRecord> {
  const channel: FactoryChatChannel =
    message.channel ?? (message.sender === 'product_manager' ? 'product_manager' : 'business_analyst');
  await db.query(
    `INSERT INTO factory_messages (
      id, project_id, channel, sender, intent, content, linked_task_ids, meta_json, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
    ON CONFLICT (id) DO UPDATE SET
      channel = EXCLUDED.channel,
      content = EXCLUDED.content,
      intent = EXCLUDED.intent,
      linked_task_ids = EXCLUDED.linked_task_ids,
      meta_json = COALESCE(EXCLUDED.meta_json, factory_messages.meta_json)`,
    [
      message.id,
      message.projectId,
      channel,
      message.sender,
      message.intent ?? null,
      message.content,
      JSON.stringify(message.linkedTaskIds),
      message.meta ? JSON.stringify(message.meta) : null,
      message.createdAt,
    ],
  );
  return { ...message, channel };
}

export async function handleFactoryListMessages(
  db: PGlite,
  projectId: string,
  limit = 100,
  channel?: FactoryChatChannel,
): Promise<readonly FactoryMessageRecord[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit || 100)));
  if (channel) {
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM (
         SELECT * FROM factory_messages
         WHERE project_id = $1 AND channel = $2
         ORDER BY created_at DESC
         LIMIT $3
       ) sub
       ORDER BY created_at ASC`,
      [projectId, channel, safeLimit],
    );
    return res.rows.map(mapMessageRow);
  }
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM (
       SELECT * FROM factory_messages
       WHERE project_id = $1
       ORDER BY created_at DESC
       LIMIT $2
     ) sub
     ORDER BY created_at ASC`,
    [projectId, safeLimit],
  );
  return res.rows.map(mapMessageRow);
}
