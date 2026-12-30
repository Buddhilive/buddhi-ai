import type { PGlite } from '@electric-sql/pglite';
import type {
  ClassroomBackup,
  ClassroomCreateSessionInput,
  ClassroomPedagogicalStage,
  ClassroomSampledChunk,
  ClassroomSessionBundle,
  ClassroomSessionRecord,
  ClassroomSessionStatus,
  ClassroomSpeakerRole,
  ClassroomUpdateSessionInput,
  ConceptGraphNodeRecord,
  LearnerMasteryRecord,
  TraceForestLevel,
  TraceForestNodeRecord,
} from './classroom.types';

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item));
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item));
      }
    } catch {
      return [];
    }
  }
  return [];
}

function mapSessionRow(row: Record<string, unknown>): ClassroomSessionRecord {
  return {
    id: String(row['id']),
    title: String(row['title']),
    topic: String(row['topic'] ?? ''),
    documentIds: asStringArray(row['document_ids']),
    stage: (row['stage'] ?? 'introduce') as ClassroomPedagogicalStage,
    status: (row['status'] ?? 'active') as ClassroomSessionStatus,
    activeConceptId: row['active_concept_id'] ? String(row['active_concept_id']) : null,
    lessonPlan: asRecord(row['lesson_plan']),
    metadata: asRecord(row['metadata']),
    createdAt: Number(row['created_at'] ?? 0),
    updatedAt: Number(row['updated_at'] ?? 0),
  };
}

function mapConceptRow(row: Record<string, unknown>): ConceptGraphNodeRecord {
  return {
    id: String(row['id']),
    sessionId: String(row['session_id']),
    label: String(row['label']),
    summary: String(row['summary'] ?? ''),
    orderIndex: Number(row['order_index'] ?? 0),
    prerequisiteIds: asStringArray(row['prerequisite_ids']),
    difficulty: Number(row['difficulty'] ?? 0.5),
    sourceChunkIds: asStringArray(row['source_chunk_ids']),
    metadata: asRecord(row['metadata']),
    hasEmbedding: Boolean(row['has_embedding']),
    createdAt: Number(row['created_at'] ?? 0),
    updatedAt: Number(row['updated_at'] ?? 0),
  };
}

function mapMasteryRow(row: Record<string, unknown>): LearnerMasteryRecord {
  return {
    id: String(row['id']),
    conceptId: String(row['concept_id']),
    sessionId: String(row['session_id']),
    mastery: Number(row['mastery'] ?? 0),
    confidence: Number(row['confidence'] ?? 0),
    stability: Number(row['stability'] ?? 1),
    misconceptions: asStringArray(row['misconceptions']),
    attempts: Number(row['attempts'] ?? 0),
    lastReviewedAt: row['last_reviewed_at'] != null ? Number(row['last_reviewed_at']) : null,
    nextReviewAt: row['next_review_at'] != null ? Number(row['next_review_at']) : null,
    updatedAt: Number(row['updated_at'] ?? 0),
  };
}

function mapTraceRow(row: Record<string, unknown>): TraceForestNodeRecord {
  return {
    id: String(row['id']),
    sessionId: String(row['session_id']),
    parentId: row['parent_id'] ? String(row['parent_id']) : null,
    level: Number(row['level'] ?? 3) as TraceForestLevel,
    role: String(row['role'] ?? 'system') as ClassroomSpeakerRole,
    speakerId: String(row['speaker_id'] ?? ''),
    conceptId: row['concept_id'] ? String(row['concept_id']) : null,
    content: String(row['content'] ?? ''),
    metadata: asRecord(row['metadata']),
    hasEmbedding: Boolean(row['has_embedding']),
    createdAt: Number(row['created_at'] ?? 0),
  };
}

export async function handleClassroomSampleChunks(
  db: PGlite,
  payload: { readonly documentIds: readonly string[]; readonly maxChunks?: number },
): Promise<ClassroomSampledChunk[]> {
  const docIds = payload.documentIds.filter(Boolean);
  if (docIds.length === 0) return [];
  const maxChunks = Math.max(1, Math.min(24, payload.maxChunks ?? 12));

  const res = await db.query<Record<string, unknown>>(
    `SELECT
       c.id AS chunk_id,
       c.parent_id,
       c.document_id,
       COALESCE(d.title, d.filename, 'Document') AS document_title,
       COALESCE(NULLIF(c.breadcrumb, ''), NULLIF(p.heading_path, ''), 'Section') AS heading_path,
       COALESCE(c.page_number, 1) AS page_number,
       c.content,
       COALESCE(p.section_order, 0) AS section_order
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     LEFT JOIN parent_sections p ON p.id = c.parent_id
     WHERE c.document_id = ANY($1::text[])
       AND d.status = 'ready'
     ORDER BY d.created_at ASC, COALESCE(p.section_order, 0) ASC, c.page_number ASC, c.id ASC;`,
    [docIds],
  );

  const rows = res.rows;
  if (rows.length === 0) return [];

  let picked: Record<string, unknown>[];
  if (rows.length <= maxChunks) {
    picked = rows;
  } else {
    picked = [];
    const lastIdx = rows.length - 1;
    const step = lastIdx / (maxChunks - 1);
    const seen = new Set<number>();
    for (let i = 0; i < maxChunks; i++) {
      const idx = Math.min(lastIdx, Math.round(i * step));
      if (!seen.has(idx)) {
        seen.add(idx);
        picked.push(rows[idx]);
      }
    }
  }

  return picked.map((row, idx) => ({
    chunkId: String(row['chunk_id']),
    parentId: String(row['parent_id'] ?? ''),
    documentId: String(row['document_id']),
    documentTitle: String(row['document_title']),
    headingPath: String(row['heading_path']),
    pageNumber: Number(row['page_number'] ?? 1),
    content: String(row['content'] ?? ''),
    orderIndex: idx,
  }));
}

export async function handleClassroomSearchChunksForDocs(
  db: PGlite,
  payload: {
    readonly documentIds: readonly string[];
    readonly query: string;
    readonly limit?: number;
  },
): Promise<ClassroomSampledChunk[]> {
  const docIds = payload.documentIds.filter(Boolean);
  if (docIds.length === 0) return [];
  const limit = Math.max(1, Math.min(10, payload.limit ?? 4));
  const cleaned = payload.query.trim();

  if (!cleaned) {
    return handleClassroomSampleChunks(db, { documentIds: docIds, maxChunks: limit });
  }

  const tokens = cleaned
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3)
    .slice(0, 6);

  if (tokens.length === 0) {
    return handleClassroomSampleChunks(db, { documentIds: docIds, maxChunks: limit });
  }

  const patterns = tokens.map((t) => `%${t}%`);
  const res = await db.query<Record<string, unknown>>(
    `SELECT
       c.id AS chunk_id,
       c.parent_id,
       c.document_id,
       COALESCE(d.title, d.filename, 'Document') AS document_title,
       COALESCE(NULLIF(c.breadcrumb, ''), NULLIF(p.heading_path, ''), 'Section') AS heading_path,
       COALESCE(c.page_number, 1) AS page_number,
       c.content,
       COALESCE(p.section_order, 0) AS section_order
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     LEFT JOIN parent_sections p ON p.id = c.parent_id
     WHERE c.document_id = ANY($1::text[])
       AND d.status = 'ready'
       AND LOWER(c.content) LIKE ANY($2::text[])
     ORDER BY COALESCE(p.section_order, 0) ASC, c.page_number ASC
     LIMIT $3;`,
    [docIds, patterns, limit],
  );

  if (res.rows.length === 0) {
    return handleClassroomSampleChunks(db, { documentIds: docIds, maxChunks: limit });
  }

  return res.rows.map((row, idx) => ({
    chunkId: String(row['chunk_id']),
    parentId: String(row['parent_id'] ?? ''),
    documentId: String(row['document_id']),
    documentTitle: String(row['document_title']),
    headingPath: String(row['heading_path']),
    pageNumber: Number(row['page_number'] ?? 1),
    content: String(row['content'] ?? ''),
    orderIndex: idx,
  }));
}

export async function handleClassroomCreateSession(
  db: PGlite,
  input: ClassroomCreateSessionInput,
): Promise<ClassroomSessionBundle> {
  const { session, concepts, mastery, traces } = input;

  await db.query(
    `INSERT INTO classroom_sessions (
       id, title, topic, document_ids, stage, status, active_concept_id,
       lesson_plan, metadata, created_at, updated_at
     ) VALUES ($1, $2, $3, $4::text[], $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11);`,
    [
      session.id,
      session.title,
      session.topic,
      [...session.documentIds],
      session.stage,
      session.status,
      session.activeConceptId,
      JSON.stringify(session.lessonPlan),
      JSON.stringify(session.metadata),
      session.createdAt,
      session.updatedAt,
    ],
  );

  for (const c of concepts) {
    await db.query(
      `INSERT INTO concept_graph_nodes (
         id, session_id, label, summary, order_index, prerequisite_ids,
         difficulty, source_chunk_ids, metadata, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8::text[], $9::jsonb, $10, $11);`,
      [
        c.id,
        c.sessionId,
        c.label,
        c.summary,
        c.orderIndex,
        [...c.prerequisiteIds],
        c.difficulty,
        [...c.sourceChunkIds],
        JSON.stringify(c.metadata),
        c.createdAt,
        c.updatedAt,
      ],
    );
  }

  for (const m of mastery) {
    await db.query(
      `INSERT INTO learner_mastery (
         id, concept_id, session_id, mastery, confidence, stability,
         misconceptions, attempts, last_reviewed_at, next_review_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11);`,
      [
        m.id,
        m.conceptId,
        m.sessionId,
        m.mastery,
        m.confidence,
        m.stability,
        JSON.stringify(m.misconceptions),
        m.attempts,
        m.lastReviewedAt,
        m.nextReviewAt,
        m.updatedAt,
      ],
    );
  }

  for (const t of traces) {
    await db.query(
      `INSERT INTO trace_forest_nodes (
         id, session_id, parent_id, level, role, speaker_id,
         concept_id, content, metadata, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10);`,
      [
        t.id,
        t.sessionId,
        t.parentId,
        t.level,
        t.role,
        t.speakerId,
        t.conceptId,
        t.content,
        JSON.stringify(t.metadata),
        t.createdAt,
      ],
    );
  }

  const bundle = await handleClassroomGetSession(db, session.id);
  if (!bundle) {
    throw new Error(`Failed to reload newly created classroom session ${session.id}`);
  }
  return bundle;
}

export async function handleClassroomListSessions(
  db: PGlite,
  payload: { readonly search?: string; readonly limit?: number },
): Promise<ClassroomSessionRecord[]> {
  const limit = Math.max(1, Math.min(100, payload.limit ?? 50));
  const search = payload.search?.trim();

  if (search) {
    const pattern = `%${search.toLowerCase()}%`;
    const res = await db.query<Record<string, unknown>>(
      `SELECT *
       FROM classroom_sessions
       WHERE LOWER(title) LIKE $1 OR LOWER(topic) LIKE $1
       ORDER BY updated_at DESC, id ASC
       LIMIT $2;`,
      [pattern, limit],
    );
    return res.rows.map(mapSessionRow);
  }

  const res = await db.query<Record<string, unknown>>(
    `SELECT *
     FROM classroom_sessions
     ORDER BY updated_at DESC, id ASC
     LIMIT $1;`,
    [limit],
  );
  return res.rows.map(mapSessionRow);
}

export async function handleClassroomGetSession(
  db: PGlite,
  id: string,
): Promise<ClassroomSessionBundle | null> {
  const sessRes = await db.query<Record<string, unknown>>(
    `SELECT * FROM classroom_sessions WHERE id = $1 LIMIT 1;`,
    [id],
  );
  if (sessRes.rows.length === 0) return null;

  const [conceptsRes, masteryRes, tracesRes] = await Promise.all([
    db.query<Record<string, unknown>>(
      `SELECT
         id, session_id, label, summary, order_index, prerequisite_ids,
         difficulty, source_chunk_ids, metadata, (embedding IS NOT NULL) AS has_embedding,
         created_at, updated_at
       FROM concept_graph_nodes
       WHERE session_id = $1
       ORDER BY order_index ASC, id ASC;`,
      [id],
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM learner_mastery WHERE session_id = $1 ORDER BY concept_id ASC;`,
      [id],
    ),
    db.query<Record<string, unknown>>(
      `SELECT
         id, session_id, parent_id, level, role, speaker_id,
         concept_id, content, metadata, (embedding IS NOT NULL) AS has_embedding,
         created_at
       FROM trace_forest_nodes
       WHERE session_id = $1
       ORDER BY created_at ASC, id ASC;`,
      [id],
    ),
  ]);

  return {
    session: mapSessionRow(sessRes.rows[0]),
    concepts: conceptsRes.rows.map(mapConceptRow),
    mastery: masteryRes.rows.map(mapMasteryRow),
    traces: tracesRes.rows.map(mapTraceRow),
  };
}

export async function handleClassroomUpdateSession(
  db: PGlite,
  input: ClassroomUpdateSessionInput,
): Promise<ClassroomSessionRecord | null> {
  const sets: string[] = ['updated_at = $2'];
  const params: unknown[] = [input.id, input.updatedAt];

  if (input.stage !== undefined) {
    params.push(input.stage);
    sets.push(`stage = $${params.length}`);
  }
  if (input.status !== undefined) {
    params.push(input.status);
    sets.push(`status = $${params.length}`);
  }
  if (input.activeConceptId !== undefined) {
    params.push(input.activeConceptId);
    sets.push(`active_concept_id = $${params.length}`);
  }
  if (input.metadata !== undefined) {
    params.push(JSON.stringify(input.metadata));
    sets.push(`metadata = $${params.length}::jsonb`);
  }

  const res = await db.query<Record<string, unknown>>(
    `UPDATE classroom_sessions
     SET ${sets.join(', ')}
     WHERE id = $1
     RETURNING *;`,
    params,
  );
  if (res.rows.length === 0) return null;
  return mapSessionRow(res.rows[0]);
}

export async function handleClassroomDeleteSession(
  db: PGlite,
  id: string,
): Promise<boolean> {
  const res = await db.query<{ id: string }>(
    `DELETE FROM classroom_sessions WHERE id = $1 RETURNING id;`,
    [id],
  );
  return res.rows.length > 0;
}

export async function handleClassroomAppendTrace(
  db: PGlite,
  node: Omit<TraceForestNodeRecord, 'hasEmbedding'>,
): Promise<TraceForestNodeRecord> {
  const res = await db.query<Record<string, unknown>>(
    `INSERT INTO trace_forest_nodes (
       id, session_id, parent_id, level, role, speaker_id,
       concept_id, content, metadata, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
     RETURNING
       id, session_id, parent_id, level, role, speaker_id,
       concept_id, content, metadata, (embedding IS NOT NULL) AS has_embedding,
       created_at;`,
    [
      node.id,
      node.sessionId,
      node.parentId,
      node.level,
      node.role,
      node.speakerId,
      node.conceptId,
      node.content,
      JSON.stringify(node.metadata),
      node.createdAt,
    ],
  );
  return mapTraceRow(res.rows[0]);
}

export async function handleClassroomUpsertMastery(
  db: PGlite,
  rows: readonly LearnerMasteryRecord[],
): Promise<LearnerMasteryRecord[]> {
  if (rows.length === 0) return [];
  const saved: LearnerMasteryRecord[] = [];
  for (const m of rows) {
    const res = await db.query<Record<string, unknown>>(
      `INSERT INTO learner_mastery (
         id, concept_id, session_id, mastery, confidence, stability,
         misconceptions, attempts, last_reviewed_at, next_review_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)
       ON CONFLICT (concept_id) DO UPDATE SET
         mastery = EXCLUDED.mastery,
         confidence = EXCLUDED.confidence,
         stability = EXCLUDED.stability,
         misconceptions = EXCLUDED.misconceptions,
         attempts = EXCLUDED.attempts,
         last_reviewed_at = EXCLUDED.last_reviewed_at,
         next_review_at = EXCLUDED.next_review_at,
         updated_at = EXCLUDED.updated_at
       RETURNING *;`,
      [
        m.id,
        m.conceptId,
        m.sessionId,
        m.mastery,
        m.confidence,
        m.stability,
        JSON.stringify(m.misconceptions),
        m.attempts,
        m.lastReviewedAt,
        m.nextReviewAt,
        m.updatedAt,
      ],
    );
    if (res.rows[0]) {
      saved.push(mapMasteryRow(res.rows[0]));
    }
  }
  return saved;
}

export async function handleClassroomExportAll(db: PGlite): Promise<ClassroomBackup> {
  const [sessionsRes, conceptsRes, masteryRes, tracesRes] = await Promise.all([
    db.query<Record<string, unknown>>(
      `SELECT * FROM classroom_sessions ORDER BY updated_at DESC, id ASC;`,
    ),
    db.query<Record<string, unknown>>(
      `SELECT id, session_id, label, summary, order_index, prerequisite_ids,
              difficulty, source_chunk_ids, metadata, created_at, updated_at
       FROM concept_graph_nodes ORDER BY session_id ASC, order_index ASC, id ASC;`,
    ),
    db.query<Record<string, unknown>>(`SELECT * FROM learner_mastery ORDER BY session_id ASC, id ASC;`),
    db.query<Record<string, unknown>>(
      `SELECT id, session_id, parent_id, level, role, speaker_id,
              concept_id, content, metadata, created_at
       FROM trace_forest_nodes ORDER BY session_id ASC, created_at ASC, id ASC;`,
    ),
  ]);

  const stripEmbed = <T extends { hasEmbedding: boolean }>(row: T): Omit<T, 'hasEmbedding'> => {
    const { hasEmbedding: _h, ...rest } = row;
    return rest;
  };

  return {
    sessions: sessionsRes.rows.map(mapSessionRow),
    concepts: conceptsRes.rows.map((r) => stripEmbed(mapConceptRow(r))),
    mastery: masteryRes.rows.map(mapMasteryRow),
    traces: tracesRes.rows.map((r) => stripEmbed(mapTraceRow(r))),
  };
}

export async function handleClassroomRestoreAll(
  db: PGlite,
  backup: ClassroomBackup,
  mode: 'merge' | 'replace',
): Promise<number> {
  if (mode === 'replace') {
    await db.exec(`
      DELETE FROM trace_forest_nodes;
      DELETE FROM learner_mastery;
      DELETE FROM concept_graph_nodes;
      DELETE FROM classroom_sessions;
    `);
  }

  for (const s of backup.sessions ?? []) {
    await db.query(
      `INSERT INTO classroom_sessions (
         id, title, topic, document_ids, stage, status, active_concept_id,
         lesson_plan, metadata, created_at, updated_at
       ) VALUES ($1, $2, $3, $4::text[], $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         topic = EXCLUDED.topic,
         document_ids = EXCLUDED.document_ids,
         stage = EXCLUDED.stage,
         status = EXCLUDED.status,
         active_concept_id = EXCLUDED.active_concept_id,
         lesson_plan = EXCLUDED.lesson_plan,
         metadata = EXCLUDED.metadata,
         updated_at = EXCLUDED.updated_at;`,
      [
        s.id,
        s.title,
        s.topic,
        s.documentIds,
        s.stage,
        s.status,
        s.activeConceptId,
        JSON.stringify(s.lessonPlan),
        JSON.stringify(s.metadata),
        s.createdAt,
        s.updatedAt,
      ],
    );
  }

  for (const c of backup.concepts ?? []) {
    await db.query(
      `INSERT INTO concept_graph_nodes (
         id, session_id, label, summary, order_index, prerequisite_ids,
         difficulty, source_chunk_ids, metadata, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8::text[], $9::jsonb, $10, $11)
       ON CONFLICT (id) DO UPDATE SET
         label = EXCLUDED.label,
         summary = EXCLUDED.summary,
         order_index = EXCLUDED.order_index,
         prerequisite_ids = EXCLUDED.prerequisite_ids,
         difficulty = EXCLUDED.difficulty,
         source_chunk_ids = EXCLUDED.source_chunk_ids,
         metadata = EXCLUDED.metadata,
         updated_at = EXCLUDED.updated_at;`,
      [
        c.id,
        c.sessionId,
        c.label,
        c.summary,
        c.orderIndex,
        c.prerequisiteIds,
        c.difficulty,
        c.sourceChunkIds,
        JSON.stringify(c.metadata),
        c.createdAt,
        c.updatedAt,
      ],
    );
  }

  if ((backup.mastery?.length ?? 0) > 0) {
    await handleClassroomUpsertMastery(db, backup.mastery);
  }

  for (const t of backup.traces ?? []) {
    await db.query(
      `INSERT INTO trace_forest_nodes (
         id, session_id, parent_id, level, role, speaker_id,
         concept_id, content, metadata, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
       ON CONFLICT (id) DO UPDATE SET
         content = EXCLUDED.content,
         metadata = EXCLUDED.metadata;`,
      [
        t.id,
        t.sessionId,
        t.parentId,
        t.level,
        t.role,
        t.speakerId,
        t.conceptId,
        t.content,
        JSON.stringify(t.metadata),
        t.createdAt,
      ],
    );
  }

  return backup.sessions?.length ?? 0;
}
