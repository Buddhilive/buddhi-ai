import type { PGlite } from '@electric-sql/pglite';
import type { RestoreMode } from '../backup.types';
import { escapeKbLikePattern, serializeVectorLiteral } from '../rag/knowledge-base-db.sql';
import {
  LAB_LIST_PROJECTS_SQL,
  LAB_PREPRINTS_FTS_SEARCH_SQL,
  LAB_PREPRINTS_HYBRID_SEARCH_SQL,
} from './lab-db.sql';
import type {
  LabArtifact,
  LabBackup,
  LabCheckpointRecord,
  LabCheckpointState,
  LabPhase,
  LabPreprint,
  LabProject,
  LabProjectPage,
  LabProjectStatus,
  LabResearchRewards,
  LabRunMode,
  LabSourceItem,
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
  readonly published_to_agentrxiv: boolean;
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

interface RawLabPreprintRow {
  readonly id: string;
  readonly project_id: string;
  readonly title: string;
  readonly abstract: string;
  readonly markdown: string;
  readonly citations_json: readonly LabSourceItem[] | string | null;
  readonly peer_review_score: number;
  readonly citation_count: number;
  readonly created_at: string | number;
  readonly score?: number;
  readonly embedding_text?: string | null;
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
    publishedToAgentRxiv: Boolean(row.published_to_agentrxiv),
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

function mapPreprintRow(row: RawLabPreprintRow): LabPreprint {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    abstract: row.abstract,
    markdown: row.markdown,
    citationsJson: parseJsonField<readonly LabSourceItem[]>(row.citations_json, []),
    peerReviewScore: Number(row.peer_review_score ?? 0),
    citationCount: Number(row.citation_count ?? 0),
    createdAt: Number(row.created_at),
    ...(row.score != null ? { score: Number(row.score) } : {}),
  };
}

function parseVectorText(raw: string | null | undefined): readonly number[] | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
  const parts = trimmed.slice(1, -1).split(',');
  const nums: number[] = [];
  for (const p of parts) {
    const n = Number(p);
    if (!Number.isFinite(n)) return null;
    nums.push(n);
  }
  return nums.length > 0 ? nums : null;
}

export async function handleLabUpsertProject(db: PGlite, project: LabProject): Promise<LabProject> {
  await db.query(
    `INSERT INTO lab_projects
      (id, title, hypothesis, model_id, status, current_phase, run_mode, rewards_json, published_to_agentrxiv, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)
     ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      hypothesis = EXCLUDED.hypothesis,
      model_id = EXCLUDED.model_id,
      status = EXCLUDED.status,
      current_phase = EXCLUDED.current_phase,
      run_mode = EXCLUDED.run_mode,
      rewards_json = EXCLUDED.rewards_json,
      published_to_agentrxiv = EXCLUDED.published_to_agentrxiv,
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
      project.publishedToAgentRxiv,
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

export async function handleLabPublishPreprint(
  db: PGlite,
  payload: {
    readonly preprint: LabPreprint;
    readonly embedding?: readonly number[] | null;
  },
): Promise<LabPreprint> {
  const { preprint, embedding } = payload;
  const vectorLiteral =
    embedding && embedding.length > 0 ? serializeVectorLiteral(embedding) : null;
  await db.query(
    `INSERT INTO lab_preprints
      (id, project_id, title, abstract, markdown, citations_json, peer_review_score, citation_count, created_at, embedding)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::vector)
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title,
       abstract = EXCLUDED.abstract,
       markdown = EXCLUDED.markdown,
       citations_json = EXCLUDED.citations_json,
       peer_review_score = EXCLUDED.peer_review_score,
       embedding = COALESCE(EXCLUDED.embedding, lab_preprints.embedding);`,
    [
      preprint.id,
      preprint.projectId,
      preprint.title,
      preprint.abstract,
      preprint.markdown,
      JSON.stringify(preprint.citationsJson),
      preprint.peerReviewScore,
      preprint.citationCount,
      preprint.createdAt,
      vectorLiteral,
    ],
  );
  await db.query(
    `UPDATE lab_projects SET published_to_agentrxiv = TRUE, updated_at = $2 WHERE id = $1;`,
    [preprint.projectId, Date.now()],
  );
  return preprint;
}

export async function handleLabSearchPreprints(
  db: PGlite,
  payload: {
    readonly query: string;
    readonly queryEmbedding?: readonly number[] | null;
    readonly excludeProjectId?: string | null;
    readonly limit?: number;
  },
): Promise<readonly LabPreprint[]> {
  const limit = Math.max(1, Math.min(20, payload.limit ?? 5));
  const excludeProjectId = payload.excludeProjectId ?? null;
  if (payload.queryEmbedding && payload.queryEmbedding.length > 0) {
    const vec = serializeVectorLiteral(payload.queryEmbedding);
    const res = await db.query<RawLabPreprintRow>(LAB_PREPRINTS_HYBRID_SEARCH_SQL, [
      vec,
      payload.query,
      limit,
      excludeProjectId,
    ]);
    return res.rows.map(mapPreprintRow);
  }
  const res = await db.query<RawLabPreprintRow>(LAB_PREPRINTS_FTS_SEARCH_SQL, [
    payload.query,
    limit,
    excludeProjectId,
  ]);
  return res.rows.map(mapPreprintRow);
}

export async function handleLabIncrementPreprintCitations(
  db: PGlite,
  preprintIds: readonly string[],
): Promise<void> {
  if (preprintIds.length === 0) return;
  await db.query(
    `UPDATE lab_preprints SET citation_count = citation_count + 1 WHERE id = ANY($1::text[]);`,
    [preprintIds],
  );
}

export async function handleLabExportAll(db: PGlite): Promise<LabBackup> {
  const [projRes, cpRes, artRes, prepRes] = await Promise.all([
    db.query<RawLabProjectRow>(`SELECT * FROM lab_projects ORDER BY created_at ASC;`),
    db.query<RawLabCheckpointRow>(`SELECT * FROM lab_checkpoints ORDER BY created_at ASC;`),
    db.query<RawLabArtifactRow>(`SELECT * FROM lab_artifacts ORDER BY created_at ASC;`),
    db.query<RawLabPreprintRow>(
      `SELECT id, project_id, title, abstract, markdown, citations_json, peer_review_score, citation_count, created_at, embedding::text AS embedding_text FROM lab_preprints ORDER BY created_at ASC;`,
    ),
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
    preprints: prepRes.rows.map((r) => ({
      ...mapPreprintRow(r),
      embedding: parseVectorText(r.embedding_text),
    })),
  };
}

export async function handleLabRestoreAll(
  db: PGlite,
  backup: LabBackup,
  mode: RestoreMode,
): Promise<number> {
  if (mode === 'replace') {
    await db.exec(`DELETE FROM lab_preprints; DELETE FROM lab_artifacts; DELETE FROM lab_checkpoints; DELETE FROM lab_projects;`);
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
  for (const prep of backup.preprints ?? []) {
    await handleLabPublishPreprint(db, {
      preprint: prep,
      embedding: prep.embedding ?? null,
    });
  }
  return restored;
}
