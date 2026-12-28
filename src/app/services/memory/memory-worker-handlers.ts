import type { PGlite } from '@electric-sql/pglite';
import type { RestoreMode } from '../backup.types';
import {
  ARCHIVAL_FTS_SEARCH_SQL,
  ARCHIVAL_HYBRID_SEARCH_SQL,
  GRAPH_TRAVERSAL_SQL,
  RECALL_FTS_SEARCH_SQL,
  RECALL_HYBRID_SEARCH_SQL,
} from './memory-db.sql';
import type {
  ArchivalMemoryEntry,
  ArchivalMemorySource,
  ArchivalSearchOptions,
  CoreMemoryBlock,
  Mem0Entity,
  Mem0FactOperation,
  Mem0GraphTripletHit,
  Mem0HistoryEvent,
  Mem0LifecycleEvent,
  Mem0Relation,
  Mem0RelationOperation,
  MemoryBackup,
  MemoryScope,
  MemorySearchResult,
  MemoryStats,
  RecallMemoryMessage,
  RecallSearchOptions,
} from './memory.types';
import { serializeVectorLiteral } from '../rag/knowledge-base-db.sql';
import { stripNullBytes } from '../rag/rag-chunker.utils';

export async function handleMemGetCoreBlocks(
  db: PGlite,
  personaId = 'default',
): Promise<readonly CoreMemoryBlock[]> {
  const res = await db.query<{
    id: string;
    persona_id: string;
    label: string;
    content: string;
    char_limit: number;
    updated_at: number | string | bigint;
  }>(
    `SELECT id, persona_id, label, content, char_limit, updated_at
     FROM mem_core_blocks
     WHERE persona_id = $1
     ORDER BY CASE label WHEN 'persona' THEN 0 WHEN 'human' THEN 1 ELSE 2 END, label ASC`,
    [personaId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    personaId: r.persona_id,
    label: r.label,
    content: r.content,
    charLimit: Number(r.char_limit),
    updatedAt: Number(r.updated_at),
  }));
}

export async function handleMemUpsertCoreBlock(
  db: PGlite,
  payload: {
    readonly id: string;
    readonly personaId: string;
    readonly label: string;
    readonly content: string;
    readonly charLimit: number;
  },
): Promise<CoreMemoryBlock> {
  const now = Date.now();
  const safeContent = stripNullBytes(payload.content).slice(0, Math.max(100, payload.charLimit));
  const res = await db.query<{
    id: string;
    persona_id: string;
    label: string;
    content: string;
    char_limit: number;
    updated_at: number | string | bigint;
  }>(
    `INSERT INTO mem_core_blocks (id, persona_id, label, content, char_limit, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (persona_id, label) DO UPDATE SET
       content = EXCLUDED.content,
       char_limit = EXCLUDED.char_limit,
       updated_at = EXCLUDED.updated_at
     RETURNING id, persona_id, label, content, char_limit, updated_at`,
    [payload.id, payload.personaId, payload.label, safeContent, payload.charLimit, now],
  );
  const r = res.rows[0];
  return {
    id: r.id,
    personaId: r.persona_id,
    label: r.label,
    content: r.content,
    charLimit: Number(r.char_limit),
    updatedAt: Number(r.updated_at),
  };
}

export async function handleMemUpsertRecallMessages(
  db: PGlite,
  messages: readonly (Omit<RecallMemoryMessage, 'hasEmbedding' | 'score'> & {
    readonly embedding?: readonly number[] | null;
  })[],
): Promise<number> {
  if (messages.length === 0) return 0;
  let count = 0;
  await db.transaction(async (tx) => {
    for (const msg of messages) {
      const vec = msg.embedding && msg.embedding.length > 0 ? serializeVectorLiteral(msg.embedding) : null;
      await tx.query(
        `INSERT INTO mem_recall_messages (
          id, thread_id, message_id, role, content, token_count, evicted, created_at, embedding
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector)
        ON CONFLICT (thread_id, message_id) DO UPDATE SET
          content = EXCLUDED.content,
          token_count = EXCLUDED.token_count,
          evicted = mem_recall_messages.evicted OR EXCLUDED.evicted,
          embedding = COALESCE(EXCLUDED.embedding, mem_recall_messages.embedding)`,
        [
          msg.id,
          msg.threadId,
          msg.messageId,
          msg.role,
          stripNullBytes(msg.content),
          msg.tokenCount,
          msg.evicted,
          msg.createdAt,
          vec,
        ],
      );
      count++;
    }
  });
  return count;
}

export async function handleMemMarkRecallEvicted(
  db: PGlite,
  threadId: string,
  messageIds: readonly string[],
): Promise<number> {
  if (messageIds.length === 0) return 0;
  const res = await db.query<{ id: string }>(
    `UPDATE mem_recall_messages
     SET evicted = TRUE
     WHERE thread_id = $1 AND message_id = ANY($2::text[])
     RETURNING id`,
    [threadId, messageIds],
  );
  return res.rows.length;
}

export async function handleMemSearchRecall(
  db: PGlite,
  payload: RecallSearchOptions & { readonly queryEmbedding?: readonly number[] | null },
): Promise<MemorySearchResult<RecallMemoryMessage>> {
  const query = payload.query.trim();
  const limit = Math.max(1, Math.min(50, payload.limit ?? 10));
  const offset = Math.max(0, payload.offset ?? 0);
  const startDate = payload.startDate ?? null;
  const endDate = payload.endDate ?? null;
  const useHybrid = Boolean(query && payload.queryEmbedding && payload.queryEmbedding.length > 0);

  if (useHybrid) {
    const res = await db.query<{
      id: string;
      thread_id: string;
      message_id: string;
      role: 'user' | 'assistant' | 'system';
      content: string;
      token_count: number;
      evicted: boolean;
      created_at: number | string | bigint;
      has_embedding: boolean;
      score: number;
      total_count: number;
    }>(RECALL_HYBRID_SEARCH_SQL, [
      payload.threadId,
      serializeVectorLiteral(payload.queryEmbedding!),
      query,
      startDate,
      endDate,
      limit,
      offset,
    ]);
    const items = res.rows.map(mapRecallRow);
    return {
      items,
      mode: 'hybrid',
      totalCount: res.rows[0] ? Number(res.rows[0].total_count) : 0,
    };
  }

  const res = await db.query<{
    id: string;
    thread_id: string;
    message_id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    token_count: number;
    evicted: boolean;
    created_at: number | string | bigint;
    has_embedding: boolean;
    score: number;
    total_count: number;
  }>(RECALL_FTS_SEARCH_SQL, [payload.threadId, query, startDate, endDate, limit, offset]);
  const items = res.rows.map(mapRecallRow);
  return {
    items,
    mode: query ? 'fts' : 'recent',
    totalCount: res.rows[0] ? Number(res.rows[0].total_count) : 0,
  };
}

function mapRecallRow(r: {
  id: string;
  thread_id: string;
  message_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  token_count: number;
  evicted: boolean;
  created_at: number | string | bigint;
  has_embedding: boolean;
  score: number;
}): RecallMemoryMessage {
  return {
    id: r.id,
    threadId: r.thread_id,
    messageId: r.message_id,
    role: r.role,
    content: r.content,
    tokenCount: Number(r.token_count),
    evicted: Boolean(r.evicted),
    createdAt: Number(r.created_at),
    hasEmbedding: Boolean(r.has_embedding),
    score: Number(r.score ?? 0),
  };
}

export async function handleMemInsertArchival(
  db: PGlite,
  payload: {
    readonly id: string;
    readonly threadId: string | null;
    readonly scope?: MemoryScope;
    readonly personaId?: string;
    readonly tags: readonly string[];
    readonly content: string;
    readonly source: ArchivalMemorySource;
    readonly embedding?: readonly number[] | null;
  },
): Promise<ArchivalMemoryEntry> {
  const now = Date.now();
  const vec =
    payload.embedding && payload.embedding.length > 0
      ? serializeVectorLiteral(payload.embedding)
      : null;
  const cleanTags = payload.tags.map((t) => stripNullBytes(t.trim())).filter(Boolean);
  const scope: MemoryScope = payload.scope ?? 'user';
  const personaId = payload.personaId ?? 'default';
  const res = await db.query<ArchivalRow>(
    `INSERT INTO mem_archival_entries (
      id, thread_id, scope, persona_id, tags, content, source, created_at, updated_at, valid_from, valid_to, embedding
    ) VALUES ($1, $2, $3, $4, $5::text[], $6, $7, $8, $8, $8, NULL, $9::vector)
    RETURNING id, thread_id, scope, persona_id, tags, content, source, created_at, updated_at,
              valid_from, valid_to, superseded_by, metadata, (embedding IS NOT NULL) AS has_embedding`,
    [
      payload.id,
      scope === 'thread' ? payload.threadId : payload.threadId,
      scope,
      personaId,
      cleanTags,
      stripNullBytes(payload.content),
      payload.source,
      now,
      vec,
    ],
  );
  return mapArchivalRow(res.rows[0]);
}

export async function handleMemUpdateArchival(
  db: PGlite,
  payload: {
    readonly id: string;
    readonly content: string;
    readonly tags: readonly string[];
    readonly embedding?: readonly number[] | null;
  },
): Promise<ArchivalMemoryEntry | null> {
  const now = Date.now();
  const vec =
    payload.embedding && payload.embedding.length > 0
      ? serializeVectorLiteral(payload.embedding)
      : null;
  const cleanTags = payload.tags.map((t) => stripNullBytes(t.trim())).filter(Boolean);
  const res = await db.query<ArchivalRow>(
    `UPDATE mem_archival_entries
     SET content = $2,
         tags = $3::text[],
         updated_at = $4,
         embedding = COALESCE($5::vector, embedding)
     WHERE id = $1
     RETURNING id, thread_id, scope, persona_id, tags, content, source, created_at, updated_at,
               valid_from, valid_to, superseded_by, metadata, (embedding IS NOT NULL) AS has_embedding`,
    [payload.id, stripNullBytes(payload.content), cleanTags, now, vec],
  );
  return res.rows[0] ? mapArchivalRow(res.rows[0]) : null;
}

export async function handleMemDeleteArchival(db: PGlite, id: string): Promise<void> {
  await db.query('DELETE FROM mem_archival_entries WHERE id = $1', [id]);
}

export async function handleMemSearchArchival(
  db: PGlite,
  payload: ArchivalSearchOptions & { readonly queryEmbedding?: readonly number[] | null },
): Promise<MemorySearchResult<ArchivalMemoryEntry>> {
  const query = payload.query.trim();
  const limit = Math.max(1, Math.min(50, payload.limit ?? 10));
  const offset = Math.max(0, payload.offset ?? 0);
  const threadId = payload.threadId ?? null;
  const personaId = payload.personaId ?? 'default';
  const scope = payload.scope ?? null;
  const includeInactive = payload.includeInactive === true;
  const useScopeFilter = payload.useScopeFilter === true;
  const tags = payload.tags && payload.tags.length > 0 ? [...payload.tags] : null;
  const useHybrid = Boolean(query && payload.queryEmbedding && payload.queryEmbedding.length > 0);

  if (useHybrid) {
    const res = await db.query<ArchivalRow & { total_count: number }>(ARCHIVAL_HYBRID_SEARCH_SQL, [
      serializeVectorLiteral(payload.queryEmbedding!),
      query,
      threadId,
      tags,
      limit,
      offset,
      includeInactive,
      scope,
      useScopeFilter,
      personaId,
    ]);
    return {
      items: res.rows.map(mapArchivalRow),
      mode: 'hybrid',
      totalCount: res.rows[0] ? Number(res.rows[0].total_count) : 0,
    };
  }

  const res = await db.query<ArchivalRow & { total_count: number }>(ARCHIVAL_FTS_SEARCH_SQL, [
    query,
    threadId,
    tags,
    limit,
    offset,
    includeInactive,
    scope,
    useScopeFilter,
    personaId,
  ]);
  return {
    items: res.rows.map(mapArchivalRow),
    mode: query ? 'fts' : 'recent',
    totalCount: res.rows[0] ? Number(res.rows[0].total_count) : 0,
  };
}

interface ArchivalRow {
  id: string;
  thread_id: string | null;
  scope?: MemoryScope | null;
  persona_id?: string | null;
  tags: string[];
  content: string;
  source: ArchivalMemorySource;
  created_at: number | string | bigint;
  updated_at: number | string | bigint;
  valid_from?: number | string | bigint | null;
  valid_to?: number | string | bigint | null;
  superseded_by?: string | null;
  metadata?: Record<string, unknown> | null;
  has_embedding: boolean;
  score?: number;
}

function mapArchivalRow(r: ArchivalRow): ArchivalMemoryEntry {
  return {
    id: r.id,
    threadId: r.thread_id,
    scope: (r.scope ?? 'user') as MemoryScope,
    personaId: r.persona_id ?? 'default',
    tags: Array.isArray(r.tags) ? r.tags : [],
    content: r.content,
    source: r.source,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    validFrom: r.valid_from !== null && r.valid_from !== undefined ? Number(r.valid_from) : null,
    validTo: r.valid_to !== null && r.valid_to !== undefined ? Number(r.valid_to) : null,
    supersededBy: r.superseded_by ?? null,
    metadata: r.metadata ?? {},
    hasEmbedding: Boolean(r.has_embedding),
    ...(r.score !== undefined ? { score: Number(r.score) } : {}),
  };
}

export async function handleMemGetStats(db: PGlite): Promise<MemoryStats> {
  const res = await db.query<{
    core_count: number;
    recall_count: number;
    archival_count: number;
    active_fact_count: number;
    entity_count: number;
    active_relation_count: number;
    pending_embeddings: number;
  }>(`
    SELECT
      (SELECT COUNT(*)::int FROM mem_core_blocks) AS core_count,
      (SELECT COUNT(*)::int FROM mem_recall_messages) AS recall_count,
      (SELECT COUNT(*)::int FROM mem_archival_entries) AS archival_count,
      (SELECT COUNT(*)::int FROM mem_archival_entries WHERE valid_to IS NULL) AS active_fact_count,
      (SELECT COUNT(*)::int FROM mem_entities) AS entity_count,
      (SELECT COUNT(*)::int FROM mem_relations WHERE valid_to IS NULL) AS active_relation_count,
      (
        (SELECT COUNT(*)::int FROM mem_recall_messages WHERE embedding IS NULL) +
        (SELECT COUNT(*)::int FROM mem_archival_entries WHERE embedding IS NULL AND valid_to IS NULL) +
        (SELECT COUNT(*)::int FROM mem_entities WHERE embedding IS NULL)
      ) AS pending_embeddings
  `);
  const r = res.rows[0];
  return {
    coreBlockCount: Number(r?.core_count ?? 0),
    recallMessageCount: Number(r?.recall_count ?? 0),
    archivalEntryCount: Number(r?.archival_count ?? 0),
    activeFactCount: Number(r?.active_fact_count ?? 0),
    entityCount: Number(r?.entity_count ?? 0),
    activeRelationCount: Number(r?.active_relation_count ?? 0),
    pendingEmbeddingCount: Number(r?.pending_embeddings ?? 0),
  };
}

export async function handleMemGetPendingEmbeddings(
  db: PGlite,
  limit = 32,
): Promise<{
  readonly recall: readonly { readonly id: string; readonly content: string }[];
  readonly archival: readonly { readonly id: string; readonly content: string }[];
  readonly entities: readonly { readonly id: string; readonly content: string }[];
}> {
  const safeLimit = Math.max(1, Math.min(128, limit));
  const [recallRes, archivalRes, entityRes] = await Promise.all([
    db.query<{ id: string; content: string }>(
      `SELECT id, content FROM mem_recall_messages WHERE embedding IS NULL ORDER BY created_at DESC LIMIT $1`,
      [safeLimit],
    ),
    db.query<{ id: string; content: string }>(
      `SELECT id, content FROM mem_archival_entries WHERE embedding IS NULL AND valid_to IS NULL ORDER BY created_at DESC LIMIT $1`,
      [safeLimit],
    ),
    db.query<{ id: string; content: string }>(
      `SELECT id, (name || CASE WHEN summary <> '' THEN ': ' || summary ELSE '' END) AS content
       FROM mem_entities WHERE embedding IS NULL ORDER BY updated_at DESC LIMIT $1`,
      [safeLimit],
    ),
  ]);
  return { recall: recallRes.rows, archival: archivalRes.rows, entities: entityRes.rows };
}

export async function handleMemSetEmbeddings(
  db: PGlite,
  table: 'recall' | 'archival' | 'entities',
  updates: readonly { readonly id: string; readonly embedding: readonly number[] }[],
): Promise<number> {
  if (updates.length === 0) return 0;
  const tableName =
    table === 'recall'
      ? 'mem_recall_messages'
      : table === 'entities'
        ? 'mem_entities'
        : 'mem_archival_entries';
  let count = 0;
  await db.transaction(async (tx) => {
    for (const u of updates) {
      if (u.embedding.length === 0) continue;
      await tx.query(`UPDATE ${tableName} SET embedding = $2::vector WHERE id = $1`, [
        u.id,
        serializeVectorLiteral(u.embedding),
      ]);
      count++;
    }
  });
  return count;
}

export async function handleMemExportAll(db: PGlite): Promise<MemoryBackup> {
  const [coreRes, recallRes, archivalRes, entityRes, relationRes, historyRes] = await Promise.all([
    db.query<{
      id: string;
      persona_id: string;
      label: string;
      content: string;
      char_limit: number;
      updated_at: number | string | bigint;
    }>(`SELECT id, persona_id, label, content, char_limit, updated_at FROM mem_core_blocks`),
    db.query<{
      id: string;
      thread_id: string;
      message_id: string;
      role: 'user' | 'assistant' | 'system';
      content: string;
      token_count: number;
      evicted: boolean;
      created_at: number | string | bigint;
    }>(
      `SELECT id, thread_id, message_id, role, content, token_count, evicted, created_at
       FROM mem_recall_messages ORDER BY created_at ASC`,
    ),
    db.query<{
      id: string;
      thread_id: string | null;
      scope: MemoryScope;
      persona_id: string;
      tags: string[];
      content: string;
      source: ArchivalMemorySource;
      created_at: number | string | bigint;
      updated_at: number | string | bigint;
      valid_from: number | string | bigint | null;
      valid_to: number | string | bigint | null;
      superseded_by: string | null;
      metadata: Record<string, unknown> | null;
    }>(
      `SELECT id, thread_id, scope, persona_id, tags, content, source, created_at, updated_at,
              valid_from, valid_to, superseded_by, metadata
       FROM mem_archival_entries ORDER BY created_at ASC`,
    ),
    db.query<{
      id: string;
      scope: MemoryScope;
      persona_id: string;
      thread_id: string | null;
      name: string;
      normalized_name: string;
      entity_type: string;
      summary: string;
      created_at: number | string | bigint;
      updated_at: number | string | bigint;
    }>(
      `SELECT id, scope, persona_id, thread_id, name, normalized_name, entity_type, summary, created_at, updated_at
       FROM mem_entities ORDER BY created_at ASC`,
    ),
    db.query<{
      id: string;
      scope: MemoryScope;
      persona_id: string;
      thread_id: string | null;
      source_entity_id: string;
      relation: string;
      target_entity_id: string;
      fact_id: string | null;
      confidence: number;
      valid_from: number | string | bigint;
      valid_to: number | string | bigint | null;
      superseded_by: string | null;
      created_at: number | string | bigint;
    }>(
      `SELECT id, scope, persona_id, thread_id, source_entity_id, relation, target_entity_id,
              fact_id, confidence, valid_from, valid_to, superseded_by, created_at
       FROM mem_relations ORDER BY created_at ASC`,
    ),
    db.query<{
      id: string;
      target_type: 'fact' | 'relation';
      target_id: string;
      event: Mem0LifecycleEvent;
      previous_text: string | null;
      new_text: string | null;
      reason: string | null;
      thread_id: string | null;
      created_at: number | string | bigint;
    }>(
      `SELECT id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at
       FROM mem_memory_history ORDER BY created_at ASC`,
    ),
  ]);

  return {
    coreBlocks: coreRes.rows.map((r) => ({
      id: r.id,
      personaId: r.persona_id,
      label: r.label,
      content: r.content,
      charLimit: Number(r.char_limit),
      updatedAt: Number(r.updated_at),
    })),
    recallMessages: recallRes.rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      messageId: r.message_id,
      role: r.role,
      content: r.content,
      tokenCount: Number(r.token_count),
      evicted: Boolean(r.evicted),
      createdAt: Number(r.created_at),
    })),
    archivalEntries: archivalRes.rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      scope: r.scope ?? 'user',
      personaId: r.persona_id ?? 'default',
      tags: Array.isArray(r.tags) ? r.tags : [],
      content: r.content,
      source: r.source,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
      validFrom: r.valid_from !== null ? Number(r.valid_from) : null,
      validTo: r.valid_to !== null ? Number(r.valid_to) : null,
      supersededBy: r.superseded_by ?? null,
      metadata: r.metadata ?? {},
    })),
    entities: entityRes.rows.map((r) => ({
      id: r.id,
      scope: r.scope,
      personaId: r.persona_id,
      threadId: r.thread_id,
      name: r.name,
      normalizedName: r.normalized_name,
      entityType: r.entity_type,
      summary: r.summary,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    })),
    relations: relationRes.rows.map((r) => ({
      id: r.id,
      scope: r.scope,
      personaId: r.persona_id,
      threadId: r.thread_id,
      sourceEntityId: r.source_entity_id,
      relation: r.relation,
      targetEntityId: r.target_entity_id,
      factId: r.fact_id,
      confidence: Number(r.confidence),
      validFrom: Number(r.valid_from),
      validTo: r.valid_to !== null ? Number(r.valid_to) : null,
      supersededBy: r.superseded_by ?? null,
      createdAt: Number(r.created_at),
    })),
    history: historyRes.rows.map((r) => ({
      id: r.id,
      targetType: r.target_type,
      targetId: r.target_id,
      event: r.event,
      previousText: r.previous_text,
      newText: r.new_text,
      reason: r.reason,
      threadId: r.thread_id,
      createdAt: Number(r.created_at),
    })),
  };
}

export async function handleMemRestoreAll(
  db: PGlite,
  backup: MemoryBackup,
  mode: RestoreMode,
): Promise<number> {
  let restored = 0;
  await db.transaction(async (tx) => {
    if (mode === 'replace') {
      await tx.query('DELETE FROM mem_memory_history');
      await tx.query('DELETE FROM mem_relations');
      await tx.query('DELETE FROM mem_entities');
      await tx.query('DELETE FROM mem_core_blocks');
      await tx.query('DELETE FROM mem_recall_messages');
      await tx.query('DELETE FROM mem_archival_entries');
    }

    for (const block of backup.coreBlocks ?? []) {
      await tx.query(
        `INSERT INTO mem_core_blocks (id, persona_id, label, content, char_limit, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (persona_id, label) DO UPDATE SET
           content = EXCLUDED.content, char_limit = EXCLUDED.char_limit, updated_at = EXCLUDED.updated_at`,
        [block.id, block.personaId, block.label, stripNullBytes(block.content), block.charLimit, block.updatedAt],
      );
      restored++;
    }

    for (const msg of backup.recallMessages ?? []) {
      await tx.query(
        `INSERT INTO mem_recall_messages (
          id, thread_id, message_id, role, content, token_count, evicted, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (thread_id, message_id) DO NOTHING`,
        [msg.id, msg.threadId, msg.messageId, msg.role, stripNullBytes(msg.content), msg.tokenCount, msg.evicted, msg.createdAt],
      );
      restored++;
    }

    for (const entry of backup.archivalEntries ?? []) {
      await tx.query(
        `INSERT INTO mem_archival_entries (
          id, thread_id, scope, persona_id, tags, content, source, created_at, updated_at, valid_from, valid_to, superseded_by, metadata
        ) VALUES ($1, $2, $3, $4, $5::text[], $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
        ON CONFLICT (id) DO NOTHING`,
        [
          entry.id,
          entry.threadId,
          entry.scope ?? 'user',
          entry.personaId ?? 'default',
          [...(entry.tags ?? [])],
          stripNullBytes(entry.content),
          entry.source,
          entry.createdAt,
          entry.updatedAt,
          entry.validFrom ?? entry.createdAt,
          entry.validTo ?? null,
          entry.supersededBy ?? null,
          JSON.stringify(entry.metadata ?? {}),
        ],
      );
      restored++;
    }

    for (const ent of backup.entities ?? []) {
      await tx.query(
        `INSERT INTO mem_entities (
          id, scope, persona_id, thread_id, name, normalized_name, entity_type, summary, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (id) DO NOTHING`,
        [
          ent.id,
          ent.scope,
          ent.personaId,
          ent.threadId,
          stripNullBytes(ent.name),
          stripNullBytes(ent.normalizedName),
          ent.entityType,
          stripNullBytes(ent.summary),
          ent.createdAt,
          ent.updatedAt,
        ],
      );
      restored++;
    }

    for (const rel of backup.relations ?? []) {
      await tx.query(
        `INSERT INTO mem_relations (
          id, scope, persona_id, thread_id, source_entity_id, relation, target_entity_id,
          fact_id, confidence, valid_from, valid_to, superseded_by, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        ON CONFLICT (id) DO NOTHING`,
        [
          rel.id,
          rel.scope,
          rel.personaId,
          rel.threadId,
          rel.sourceEntityId,
          stripNullBytes(rel.relation),
          rel.targetEntityId,
          rel.factId,
          rel.confidence,
          rel.validFrom,
          rel.validTo,
          rel.supersededBy,
          rel.createdAt,
        ],
      );
      restored++;
    }

    for (const h of backup.history ?? []) {
      await tx.query(
        `INSERT INTO mem_memory_history (
          id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (id) DO NOTHING`,
        [
          h.id,
          h.targetType,
          h.targetId,
          h.event,
          h.previousText ? stripNullBytes(h.previousText) : null,
          h.newText ? stripNullBytes(h.newText) : null,
          h.reason ? stripNullBytes(h.reason) : null,
          h.threadId,
          h.createdAt,
        ],
      );
      restored++;
    }
  });
  return restored;
}

function makeSimpleId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

async function upsertEntityInTx(
  tx: { query: PGlite['query'] },
  params: {
    readonly id: string;
    readonly scope: MemoryScope;
    readonly personaId: string;
    readonly threadId: string | null;
    readonly name: string;
    readonly entityType: string;
    readonly embedding?: readonly number[] | null;
    readonly now: number;
  },
): Promise<string> {
  const cleanName = stripNullBytes(params.name.trim());
  const normalizedName = cleanName.toLowerCase();
  const threadId = params.scope === 'thread' ? params.threadId : null;
  const vec =
    params.embedding && params.embedding.length > 0
      ? serializeVectorLiteral(params.embedding)
      : null;

  const existing = await tx.query<{ id: string }>(
    `SELECT id FROM mem_entities
     WHERE scope = $1 AND persona_id = $2 AND COALESCE(thread_id, '') = COALESCE($3, '') AND normalized_name = $4
     LIMIT 1`,
    [params.scope, params.personaId, threadId, normalizedName],
  );
  if (existing.rows[0]) {
    if (vec) {
      await tx.query(
        `UPDATE mem_entities SET embedding = COALESCE($2::vector, embedding), updated_at = $3 WHERE id = $1`,
        [existing.rows[0].id, vec, params.now],
      );
    }
    return existing.rows[0].id;
  }

  await tx.query(
    `INSERT INTO mem_entities (
      id, scope, persona_id, thread_id, name, normalized_name, entity_type, summary, created_at, updated_at, embedding
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, '', $8, $8, $9::vector)`,
    [
      params.id,
      params.scope,
      params.personaId,
      threadId,
      cleanName,
      normalizedName,
      params.entityType || 'concept',
      params.now,
      vec,
    ],
  );
  return params.id;
}

export async function handleMemApplyMem0Batch(
  db: PGlite,
  payload: {
    readonly threadId: string | null;
    readonly personaId: string;
    readonly factOps: readonly (Mem0FactOperation & {
      readonly newId?: string;
      readonly embedding?: readonly number[] | null;
    })[];
    readonly relationOps: readonly (Mem0RelationOperation & {
      readonly newId?: string;
      readonly sourceEntityId?: string;
      readonly targetEntityId?: string;
      readonly sourceEmbedding?: readonly number[] | null;
      readonly targetEmbedding?: readonly number[] | null;
      readonly factId?: string | null;
    })[];
  },
): Promise<{
  readonly factsAdded: number;
  readonly factsUpdated: number;
  readonly factsDeleted: number;
  readonly relationsAdded: number;
  readonly relationsUpdated: number;
  readonly relationsDeleted: number;
}> {
  const now = Date.now();
  let factsAdded = 0;
  let factsUpdated = 0;
  let factsDeleted = 0;
  let relationsAdded = 0;
  let relationsUpdated = 0;
  let relationsDeleted = 0;

  await db.transaction(async (tx) => {
    for (const op of payload.factOps) {
      const text = stripNullBytes(op.text.trim());
      if (op.op === 'NOOP' || (!text && op.op !== 'DELETE')) continue;

      const scope: MemoryScope = op.scope ?? 'user';
      const threadId = scope === 'thread' ? payload.threadId : payload.threadId;
      const tags = (op.tags ?? []).map((t) => stripNullBytes(t.trim())).filter(Boolean);
      const vec =
        op.embedding && op.embedding.length > 0 ? serializeVectorLiteral(op.embedding) : null;

      if (op.op === 'ADD') {
        const newId = op.newId ?? makeSimpleId('fact');
        await tx.query(
          `INSERT INTO mem_archival_entries (
            id, thread_id, scope, persona_id, tags, content, source, created_at, updated_at, valid_from, valid_to, embedding
          ) VALUES ($1, $2, $3, $4, $5::text[], $6, 'mem0', $7, $7, $7, NULL, $8::vector)
          ON CONFLICT (id) DO NOTHING`,
          [newId, threadId, scope, payload.personaId, tags, text, now, vec],
        );
        await tx.query(
          `INSERT INTO mem_memory_history (id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at)
           VALUES ($1, 'fact', $2, 'ADD', NULL, $3, $4, $5, $6)`,
          [makeSimpleId('hist'), newId, text, op.reason ?? null, payload.threadId, now],
        );
        factsAdded++;
      } else if (op.op === 'UPDATE' && op.targetId) {
        const prevRes = await tx.query<{ content: string; scope: MemoryScope; tags: string[] }>(
          `SELECT content, scope, tags FROM mem_archival_entries WHERE id = $1 LIMIT 1`,
          [op.targetId],
        );
        const prev = prevRes.rows[0];
        if (!prev) continue;
        const newId = op.newId ?? makeSimpleId('fact');
        await tx.query(
          `UPDATE mem_archival_entries SET valid_to = $2, superseded_by = $3, updated_at = $2 WHERE id = $1`,
          [op.targetId, now, newId],
        );
        await tx.query(
          `INSERT INTO mem_archival_entries (
            id, thread_id, scope, persona_id, tags, content, source, created_at, updated_at, valid_from, valid_to, embedding
          ) VALUES ($1, $2, $3, $4, $5::text[], $6, 'mem0', $7, $7, $7, NULL, $8::vector)`,
          [
            newId,
            threadId,
            op.scope ?? prev.scope,
            payload.personaId,
            tags.length > 0 ? tags : prev.tags ?? [],
            text,
            now,
            vec,
          ],
        );
        await tx.query(
          `INSERT INTO mem_memory_history (id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at)
           VALUES ($1, 'fact', $2, 'UPDATE', $3, $4, $5, $6, $7)`,
          [makeSimpleId('hist'), op.targetId, prev.content, text, op.reason ?? null, payload.threadId, now],
        );
        await tx.query(
          `INSERT INTO mem_memory_history (id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at)
           VALUES ($1, 'fact', $2, 'ADD', $3, $4, $5, $6, $7)`,
          [makeSimpleId('hist'), newId, prev.content, text, op.reason ?? 'Supersedes previous fact', payload.threadId, now],
        );
        factsUpdated++;
      } else if (op.op === 'DELETE' && op.targetId) {
        const prevRes = await tx.query<{ content: string }>(
          `SELECT content FROM mem_archival_entries WHERE id = $1 LIMIT 1`,
          [op.targetId],
        );
        if (!prevRes.rows[0]) continue;
        await tx.query(
          `UPDATE mem_archival_entries SET valid_to = $2, updated_at = $2 WHERE id = $1 AND valid_to IS NULL`,
          [op.targetId, now],
        );
        await tx.query(
          `INSERT INTO mem_memory_history (id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at)
           VALUES ($1, 'fact', $2, 'DELETE', $3, NULL, $4, $5, $6)`,
          [makeSimpleId('hist'), op.targetId, prevRes.rows[0].content, op.reason ?? null, payload.threadId, now],
        );
        factsDeleted++;
      }
    }

    for (const rel of payload.relationOps) {
      if (rel.op === 'NOOP') continue;
      const scope: MemoryScope = rel.scope ?? 'user';
      const relName = stripNullBytes(rel.relation.trim().toUpperCase().replace(/\s+/g, '_'));
      const sourceName = stripNullBytes(rel.source.trim());
      const targetName = stripNullBytes(rel.target.trim());

      if (rel.op === 'DELETE' && rel.targetRelationId) {
        await tx.query(
          `UPDATE mem_relations SET valid_to = $2 WHERE id = $1 AND valid_to IS NULL`,
          [rel.targetRelationId, now],
        );
        await tx.query(
          `INSERT INTO mem_memory_history (id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at)
           VALUES ($1, 'relation', $2, 'DELETE', $3, NULL, $4, $5, $6)`,
          [
            makeSimpleId('hist'),
            rel.targetRelationId,
            `${sourceName} -[${relName}]-> ${targetName}`,
            rel.reason ?? null,
            payload.threadId,
            now,
          ],
        );
        relationsDeleted++;
        continue;
      }

      if (!sourceName || !targetName || !relName) continue;

      const sourceEntityId = await upsertEntityInTx(tx, {
        id: rel.sourceEntityId ?? makeSimpleId('ent'),
        scope,
        personaId: payload.personaId,
        threadId: payload.threadId,
        name: sourceName,
        entityType: rel.sourceType ?? 'concept',
        embedding: rel.sourceEmbedding,
        now,
      });
      const targetEntityId = await upsertEntityInTx(tx, {
        id: rel.targetEntityId ?? makeSimpleId('ent'),
        scope,
        personaId: payload.personaId,
        threadId: payload.threadId,
        name: targetName,
        entityType: rel.targetType ?? 'concept',
        embedding: rel.targetEmbedding,
        now,
      });

      const threadId = scope === 'thread' ? payload.threadId : null;
      const newRelId = rel.newId ?? makeSimpleId('rel');

      if (rel.op === 'UPDATE' && rel.targetRelationId) {
        await tx.query(
          `UPDATE mem_relations SET valid_to = $2, superseded_by = $3 WHERE id = $1`,
          [rel.targetRelationId, now, newRelId],
        );
        await tx.query(
          `INSERT INTO mem_relations (
            id, scope, persona_id, thread_id, source_entity_id, relation, target_entity_id,
            fact_id, confidence, valid_from, valid_to, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1.0, $9, NULL, $9)`,
          [newRelId, scope, payload.personaId, threadId, sourceEntityId, relName, targetEntityId, rel.factId ?? null, now],
        );
        await tx.query(
          `INSERT INTO mem_memory_history (id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at)
           VALUES ($1, 'relation', $2, 'UPDATE', NULL, $3, $4, $5, $6)`,
          [
            makeSimpleId('hist'),
            rel.targetRelationId,
            `${sourceName} -[${relName}]-> ${targetName}`,
            rel.reason ?? null,
            payload.threadId,
            now,
          ],
        );
        relationsUpdated++;
      } else if (rel.op === 'ADD') {
        const dup = await tx.query<{ id: string }>(
          `SELECT id FROM mem_relations
           WHERE source_entity_id = $1 AND relation = $2 AND target_entity_id = $3 AND valid_to IS NULL
           LIMIT 1`,
          [sourceEntityId, relName, targetEntityId],
        );
        if (dup.rows[0]) continue;
        await tx.query(
          `INSERT INTO mem_relations (
            id, scope, persona_id, thread_id, source_entity_id, relation, target_entity_id,
            fact_id, confidence, valid_from, valid_to, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1.0, $9, NULL, $9)`,
          [newRelId, scope, payload.personaId, threadId, sourceEntityId, relName, targetEntityId, rel.factId ?? null, now],
        );
        await tx.query(
          `INSERT INTO mem_memory_history (id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at)
           VALUES ($1, 'relation', $2, 'ADD', NULL, $3, $4, $5, $6)`,
          [
            makeSimpleId('hist'),
            newRelId,
            `${sourceName} -[${relName}]-> ${targetName}`,
            rel.reason ?? null,
            payload.threadId,
            now,
          ],
        );
        relationsAdded++;
      }
    }
  });

  return {
    factsAdded,
    factsUpdated,
    factsDeleted,
    relationsAdded,
    relationsUpdated,
    relationsDeleted,
  };
}

export async function handleMemSearchGraph(
  db: PGlite,
  payload: {
    readonly query: string;
    readonly queryEmbedding?: readonly number[] | null;
    readonly personaId: string;
    readonly threadId: string | null;
    readonly maxHops?: number;
    readonly limit?: number;
    readonly seedLimit?: number;
  },
): Promise<readonly Mem0GraphTripletHit[]> {
  const query = payload.query.trim();
  const seedLimit = Math.max(1, Math.min(12, payload.seedLimit ?? 5));
  const maxHops = Math.max(1, Math.min(3, payload.maxHops ?? 2));
  const limit = Math.max(1, Math.min(40, payload.limit ?? 12));

  let seedIds: string[] = [];

  if (payload.queryEmbedding && payload.queryEmbedding.length > 0) {
    const vecRes = await db.query<{ id: string }>(
      `SELECT id FROM mem_entities
       WHERE embedding IS NOT NULL
         AND (
           scope = 'user'
           OR (scope = 'persona' AND persona_id = $2)
           OR (scope = 'thread' AND $3::text IS NOT NULL AND thread_id = $3)
         )
       ORDER BY (embedding <=> $1::vector) ASC
       LIMIT $4`,
      [serializeVectorLiteral(payload.queryEmbedding), payload.personaId, payload.threadId, seedLimit],
    );
    seedIds = vecRes.rows.map((r) => r.id);
  }

  if (query && seedIds.length < seedLimit) {
    const ftsRes = await db.query<{ id: string }>(
      `WITH tq AS (SELECT websearch_to_tsquery('english', $1) AS q)
       SELECT e.id FROM mem_entities e, tq
       WHERE (
           e.scope = 'user'
           OR (e.scope = 'persona' AND e.persona_id = $2)
           OR (e.scope = 'thread' AND $3::text IS NOT NULL AND e.thread_id = $3)
         )
         AND (
           (numnode(tq.q) > 0 AND e.fts @@ tq.q)
           OR position(e.normalized_name in lower($1)) > 0
           OR e.normalized_name LIKE '%' || lower($1) || '%'
         )
       ORDER BY e.updated_at DESC
       LIMIT $4`,
      [query, payload.personaId, payload.threadId, seedLimit],
    );
    for (const r of ftsRes.rows) {
      if (!seedIds.includes(r.id)) seedIds.push(r.id);
    }
  }

  if (seedIds.length === 0) return [];

  const graphRes = await db.query<{
    relation_id: string;
    source_name: string;
    relation: string;
    target_name: string;
    scope: MemoryScope;
    valid_from: number | string | bigint;
    hop: number;
  }>(GRAPH_TRAVERSAL_SQL, [seedIds.slice(0, seedLimit), payload.personaId, payload.threadId, maxHops, limit]);

  return graphRes.rows.map((r) => ({
    relationId: r.relation_id,
    sourceName: r.source_name,
    relation: r.relation,
    targetName: r.target_name,
    scope: r.scope,
    validFrom: Number(r.valid_from),
    hop: Number(r.hop),
  }));
}

export async function handleMemListEntities(
  db: PGlite,
  payload: {
    readonly query?: string;
    readonly scope?: MemoryScope | null;
    readonly personaId?: string | null;
    readonly threadId?: string | null;
    readonly limit?: number;
  },
): Promise<readonly Mem0Entity[]> {
  const limit = Math.max(1, Math.min(200, payload.limit ?? 50));
  const query = (payload.query ?? '').trim().toLowerCase();
  const res = await db.query<{
    id: string;
    scope: MemoryScope;
    persona_id: string;
    thread_id: string | null;
    name: string;
    normalized_name: string;
    entity_type: string;
    summary: string;
    created_at: number | string | bigint;
    updated_at: number | string | bigint;
    has_embedding: boolean;
  }>(
    `SELECT id, scope, persona_id, thread_id, name, normalized_name, entity_type, summary,
            created_at, updated_at, (embedding IS NOT NULL) AS has_embedding
     FROM mem_entities
     WHERE ($1::text IS NULL OR scope = $1)
       AND ($2::text = '' OR normalized_name LIKE '%' || $2 || '%' OR lower(entity_type) LIKE '%' || $2 || '%')
       AND ($3::text IS NULL OR persona_id = $3)
       AND ($4::text IS NULL OR thread_id = $4)
     ORDER BY updated_at DESC
     LIMIT $5`,
    [payload.scope ?? null, query, payload.personaId ?? null, payload.threadId ?? null, limit],
  );
  return res.rows.map((r) => ({
    id: r.id,
    scope: r.scope,
    personaId: r.persona_id,
    threadId: r.thread_id,
    name: r.name,
    normalizedName: r.normalized_name,
    entityType: r.entity_type,
    summary: r.summary,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    hasEmbedding: Boolean(r.has_embedding),
  }));
}

export async function handleMemListRelations(
  db: PGlite,
  payload: {
    readonly query?: string;
    readonly scope?: MemoryScope | null;
    readonly includeInactive?: boolean;
    readonly limit?: number;
  },
): Promise<readonly Mem0Relation[]> {
  const limit = Math.max(1, Math.min(200, payload.limit ?? 80));
  const query = (payload.query ?? '').trim().toLowerCase();
  const res = await db.query<{
    id: string;
    scope: MemoryScope;
    persona_id: string;
    thread_id: string | null;
    source_entity_id: string;
    source_name: string;
    relation: string;
    target_entity_id: string;
    target_name: string;
    fact_id: string | null;
    confidence: number;
    valid_from: number | string | bigint;
    valid_to: number | string | bigint | null;
    superseded_by: string | null;
    created_at: number | string | bigint;
  }>(
    `SELECT r.id, r.scope, r.persona_id, r.thread_id, r.source_entity_id, se.name AS source_name,
            r.relation, r.target_entity_id, te.name AS target_name, r.fact_id, r.confidence,
            r.valid_from, r.valid_to, r.superseded_by, r.created_at
     FROM mem_relations r
     JOIN mem_entities se ON se.id = r.source_entity_id
     JOIN mem_entities te ON te.id = r.target_entity_id
     WHERE ($1::boolean OR r.valid_to IS NULL)
       AND ($2::text IS NULL OR r.scope = $2)
       AND ($3::text = '' OR lower(se.name) LIKE '%' || $3 || '%' OR lower(te.name) LIKE '%' || $3 || '%' OR lower(r.relation) LIKE '%' || $3 || '%')
     ORDER BY r.valid_from DESC
     LIMIT $4`,
    [payload.includeInactive === true, payload.scope ?? null, query, limit],
  );
  return res.rows.map((r) => ({
    id: r.id,
    scope: r.scope,
    personaId: r.persona_id,
    threadId: r.thread_id,
    sourceEntityId: r.source_entity_id,
    sourceEntityName: r.source_name,
    relation: r.relation,
    targetEntityId: r.target_entity_id,
    targetEntityName: r.target_name,
    factId: r.fact_id,
    confidence: Number(r.confidence),
    validFrom: Number(r.valid_from),
    validTo: r.valid_to !== null ? Number(r.valid_to) : null,
    supersededBy: r.superseded_by ?? null,
    createdAt: Number(r.created_at),
  }));
}

export async function handleMemGetHistory(
  db: PGlite,
  targetId: string,
): Promise<readonly Mem0HistoryEvent[]> {
  const res = await db.query<{
    id: string;
    target_type: 'fact' | 'relation';
    target_id: string;
    event: Mem0LifecycleEvent;
    previous_text: string | null;
    new_text: string | null;
    reason: string | null;
    thread_id: string | null;
    created_at: number | string | bigint;
  }>(
    `SELECT id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at
     FROM mem_memory_history
     WHERE target_id = $1
     ORDER BY created_at DESC`,
    [targetId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    targetType: r.target_type,
    targetId: r.target_id,
    event: r.event,
    previousText: r.previous_text,
    newText: r.new_text,
    reason: r.reason,
    threadId: r.thread_id,
    createdAt: Number(r.created_at),
  }));
}

export async function handleMemToggleFactActive(
  db: PGlite,
  id: string,
  active: boolean,
): Promise<void> {
  const now = Date.now();
  await db.query(
    `UPDATE mem_archival_entries
     SET valid_to = $2, updated_at = $3
     WHERE id = $1`,
    [id, active ? null : now, now],
  );
  await db.query(
    `INSERT INTO mem_memory_history (id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at)
     VALUES ($1, 'fact', $2, $3, NULL, NULL, $4, NULL, $5)`,
    [makeSimpleId('hist'), id, active ? 'ADD' : 'DELETE', active ? 'Restored by user' : 'Invalidated by user', now],
  );
}
