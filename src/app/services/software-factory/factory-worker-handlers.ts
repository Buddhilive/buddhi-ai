import type { PGlite } from '@electric-sql/pglite';
import { escapeFactoryLikePattern, FACTORY_LIST_PROJECTS_SQL } from './factory-db.sql';
import type {
  FactoryArtifactKind,
  FactoryArtifactRecord,
  FactoryAstStatus,
  FactoryCheckpointRecord,
  FactoryComputeMode,
  FactoryFileRecord,
  FactoryPhase,
  FactoryPreset,
  FactoryProject,
  FactoryProjectPage,
  FactoryProjectStatus,
  FactoryRole,
  FactoryTurnTelemetry,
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
