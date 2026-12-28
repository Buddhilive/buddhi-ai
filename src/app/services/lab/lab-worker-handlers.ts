import type { PGlite } from '@electric-sql/pglite';
import type { RestoreMode } from '../backup.types';
import { escapeKbLikePattern } from '../rag/knowledge-base-db.sql';
import { LAB_LIST_PROJECTS_SQL } from './lab-db.sql';
import type {
  LabArtifact,
  LabBackup,
  LabCheckpointRecord,
  LabCheckpointState,
  LabPhase,
  LabProject,
  LabProjectPage,
  LabProjectStatus,
  LabResearchRewards,
  LabRunMode,
} from './lab.types';

interface RawLabProjectRow {
  readonly id: string;
  readonly title: string;
  readonly hypothesis: string;
  readonly model_id: string;
  readonly status: string;
  readonly current_phase: string;
  readonly run_mode: string;
  readonly rewards_json: LabResearchRewards | string | null;
  readonly created_at: string | number;
  readonly updated_at: string | number;
  readonly total_count?: number;
}

interface RawLabCheckpointRow {
  readonly id: string;
  readonly project_id: string;
  readonly phase: string;
  readonly state_json: LabCheckpointState | string;
  readonly created_at: string | number;
}

interface RawLabArtifactRow {
  readonly id: string;
  readonly project_id: string;
  readonly phase: string;
  readonly kind: string;
  readonly title: string;
  readonly content: string;
  readonly mime_type: string;
  readonly metadata: Readonly<Record<string, unknown>> | string | null;
  readonly created_at: string | number;
}

function parseJsonField<T>(value: T | string | null | undefined, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value;
}

function mapProjectRow(row: RawLabProjectRow): LabProject {
  const rewards = parseJsonField<LabResearchRewards>(row.rewards_json, {
    novelty: 0,
    rigor: 0,
    peerReview: 0,
    citationImpact: 0,
  });
  return {
    id: row.id,
    title: row.title,
    hypothesis: row.hypothesis,
    modelId: row.model_id ?? '',
    status: (row.status as LabProjectStatus) ?? 'idle',
    currentPhase: (row.current_phase as LabPhase) ?? 'idle',
    runMode: (row.run_mode as LabRunMode) ?? 'checkpoint',
    rewards: {
      novelty: Number(rewards?.novelty ?? 0),
      rigor: Number(rewards?.rigor ?? 0),
      peerReview: Number(rewards?.peerReview ?? 0),
      citationImpact: Number(rewards?.citationImpact ?? 0),
    },
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapArtifactRow(row: RawLabArtifactRow): LabArtifact {
  return {
    id: row.id,
    projectId: row.project_id,
    phase: row.phase as LabPhase,
    kind: row.kind as LabArtifact['kind'],
    title: row.title,
    content: row.content,
    mimeType: row.mime_type,
    metadata: parseJsonField<Readonly<Record<string, unknown>>>(row.metadata, {}),
    createdAt: Number(row.created_at),
  };
}

export async function handleLabUpsertProject(db: PGlite, project: LabProject): Promise<LabProject> {
  await db.query(
    `INSERT INTO lab_projects
      (id, title, hypothesis, model_id, status, current_phase, run_mode, rewards_json, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
     ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      hypothesis = EXCLUDED.hypothesis,
      model_id = EXCLUDED.model_id,
      status = EXCLUDED.status,
      current_phase = EXCLUDED.current_phase,
      run_mode = EXCLUDED.run_mode,
      rewards_json = EXCLUDED.rewards_json,
      updated_at = EXCLUDED.updated_at;`,
    [
      project.id,
      project.title,
      project.hypothesis,
      project.modelId,
      project.status,
      project.currentPhase,
      project.runMode,
      JSON.stringify(project.rewards),
      project.createdAt,
      project.updatedAt,
    ],
  );
  return project;
}

export async function handleLabListProjects(
  db: PGlite,
  payload: { readonly search?: string; readonly page: number; readonly pageSize: number },
): Promise<LabProjectPage> {
  const page = Math.max(1, Math.floor(payload.page || 1));
  const pageSize = Math.max(1, Math.min(50, Math.floor(payload.pageSize || 10)));
  const offset = (page - 1) * pageSize;
  const term = (payload.search ?? '').trim();
  const like = term ? `%${escapeKbLikePattern(term)}%` : '';

  const res = await db.query<RawLabProjectRow>(LAB_LIST_PROJECTS_SQL, [like, pageSize, offset]);
  const rows = res.rows;
  const totalCount = rows.length > 0 ? Number(rows[0].total_count ?? rows.length) : 0;
  return {
    items: rows.map(mapProjectRow),
    totalCount,
    page,
    pageSize,
  };
}

export async function handleLabGetProject(db: PGlite, id: string): Promise<LabProject | null> {
  const res = await db.query<RawLabProjectRow>(
    `SELECT * FROM lab_projects WHERE id = $1 LIMIT 1;`,
    [id],
  );
  return res.rows[0] ? mapProjectRow(res.rows[0]) : null;
}

export async function handleLabDeleteProject(db: PGlite, id: string): Promise<boolean> {
  await db.query(`DELETE FROM lab_projects WHERE id = $1;`, [id]);
  return true;
}

export async function handleLabSaveCheckpoint(
  db: PGlite,
  record: LabCheckpointRecord,
): Promise<LabCheckpointRecord> {
  await db.query(
    `INSERT INTO lab_checkpoints (id, project_id, phase, state_json, created_at)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     ON CONFLICT (id) DO UPDATE SET
       phase = EXCLUDED.phase,
       state_json = EXCLUDED.state_json,
       created_at = EXCLUDED.created_at;`,
    [
      record.id,
      record.projectId,
      record.phase,
      JSON.stringify(record.state),
      record.createdAt,
    ],
  );
  return record;
}

export async function handleLabGetLatestCheckpoint(
  db: PGlite,
  projectId: string,
): Promise<LabCheckpointRecord | null> {
  const res = await db.query<RawLabCheckpointRow>(
    `SELECT * FROM lab_checkpoints WHERE project_id = $1 ORDER BY created_at DESC LIMIT 1;`,
    [projectId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    phase: row.phase as LabPhase,
    state: parseJsonField<LabCheckpointState>(row.state_json, {} as LabCheckpointState),
    createdAt: Number(row.created_at),
  };
}

export async function handleLabUpsertArtifact(
  db: PGlite,
  artifact: LabArtifact,
): Promise<LabArtifact> {
  await db.query(
    `INSERT INTO lab_artifacts (id, project_id, phase, kind, title, content, mime_type, metadata, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title,
       content = EXCLUDED.content,
       mime_type = EXCLUDED.mime_type,
       metadata = EXCLUDED.metadata;`,
    [
      artifact.id,
      artifact.projectId,
      artifact.phase,
      artifact.kind,
      artifact.title,
      artifact.content,
      artifact.mimeType,
      JSON.stringify(artifact.metadata ?? {}),
      artifact.createdAt,
    ],
  );
  return artifact;
}

export async function handleLabListArtifacts(
  db: PGlite,
  projectId: string,
): Promise<readonly LabArtifact[]> {
  const res = await db.query<RawLabArtifactRow>(
    `SELECT * FROM lab_artifacts WHERE project_id = $1 ORDER BY created_at ASC;`,
    [projectId],
  );
  return res.rows.map(mapArtifactRow);
}

export async function handleLabExportAll(db: PGlite): Promise<LabBackup> {
  const [projRes, cpRes, artRes] = await Promise.all([
    db.query<RawLabProjectRow>(`SELECT * FROM lab_projects ORDER BY created_at ASC;`),
    db.query<RawLabCheckpointRow>(`SELECT * FROM lab_checkpoints ORDER BY created_at ASC;`),
    db.query<RawLabArtifactRow>(`SELECT * FROM lab_artifacts ORDER BY created_at ASC;`),
  ]);

  return {
    projects: projRes.rows.map(mapProjectRow),
    checkpoints: cpRes.rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      phase: r.phase as LabPhase,
      state: parseJsonField<LabCheckpointState>(r.state_json, {} as LabCheckpointState),
      createdAt: Number(r.created_at),
    })),
    artifacts: artRes.rows.map(mapArtifactRow),
  };
}

export async function handleLabRestoreAll(
  db: PGlite,
  backup: LabBackup,
  mode: RestoreMode,
): Promise<number> {
  if (mode === 'replace') {
    await db.exec(`DELETE FROM lab_artifacts; DELETE FROM lab_checkpoints; DELETE FROM lab_projects;`);
  }

  let restored = 0;
  for (const project of backup.projects ?? []) {
    await handleLabUpsertProject(db, project);
    restored++;
  }
  for (const cp of backup.checkpoints ?? []) {
    await handleLabSaveCheckpoint(db, cp);
  }
  for (const artifact of backup.artifacts ?? []) {
    await handleLabUpsertArtifact(db, artifact);
  }
  return restored;
}
