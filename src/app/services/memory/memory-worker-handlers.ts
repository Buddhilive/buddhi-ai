import type { PGlite } from '@electric-sql/pglite';
import type { RestoreMode } from '../backup.types';
import {
  ARCHIVAL_FTS_SEARCH_SQL,
  ARCHIVAL_HYBRID_SEARCH_SQL,
  RECALL_FTS_SEARCH_SQL,
  RECALL_HYBRID_SEARCH_SQL,
} from './memory-db.sql';
import type {
  ArchivalMemoryEntry,
  ArchivalMemorySource,
  ArchivalSearchOptions,
  CoreMemoryBlock,
  MemoryBackup,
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
  const res = await db.query<{
    id: string;
    thread_id: string | null;
    tags: string[];
    content: string;
    source: ArchivalMemorySource;
    created_at: number | string | bigint;
    updated_at: number | string | bigint;
    has_embedding: boolean;
  }>(
    `INSERT INTO mem_archival_entries (
      id, thread_id, tags, content, source, created_at, updated_at, embedding
    ) VALUES ($1, $2, $3::text[], $4, $5, $6, $7, $8::vector)
    RETURNING id, thread_id, tags, content, source, created_at, updated_at, (embedding IS NOT NULL) AS has_embedding`,
    [payload.id, payload.threadId, cleanTags, stripNullBytes(payload.content), payload.source, now, now, vec],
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
  const res = await db.query<{
    id: string;
    thread_id: string | null;
    tags: string[];
    content: string;
    source: ArchivalMemorySource;
    created_at: number | string | bigint;
    updated_at: number | string | bigint;
    has_embedding: boolean;
  }>(
    `UPDATE mem_archival_entries
     SET content = $2,
         tags = $3::text[],
         updated_at = $4,
         embedding = COALESCE($5::vector, embedding)
     WHERE id = $1
     RETURNING id, thread_id, tags, content, source, created_at, updated_at, (embedding IS NOT NULL) AS has_embedding`,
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
  const tags = payload.tags && payload.tags.length > 0 ? [...payload.tags] : null;
  const useHybrid = Boolean(query && payload.queryEmbedding && payload.queryEmbedding.length > 0);

  if (useHybrid) {
    const res = await db.query<{
      id: string;
      thread_id: string | null;
      tags: string[];
      content: string;
      source: ArchivalMemorySource;
      created_at: number | string | bigint;
      updated_at: number | string | bigint;
      has_embedding: boolean;
      score: number;
      total_count: number;
    }>(ARCHIVAL_HYBRID_SEARCH_SQL, [
      serializeVectorLiteral(payload.queryEmbedding!),
      query,
      threadId,
      tags,
      limit,
      offset,
    ]);
    return {
      items: res.rows.map(mapArchivalRow),
      mode: 'hybrid',
      totalCount: res.rows[0] ? Number(res.rows[0].total_count) : 0,
    };
  }

  const res = await db.query<{
    id: string;
    thread_id: string | null;
    tags: string[];
    content: string;
    source: ArchivalMemorySource;
    created_at: number | string | bigint;
    updated_at: number | string | bigint;
    has_embedding: boolean;
    score: number;
    total_count: number;
  }>(ARCHIVAL_FTS_SEARCH_SQL, [query, threadId, tags, limit, offset]);
  return {
    items: res.rows.map(mapArchivalRow),
    mode: query ? 'fts' : 'recent',
    totalCount: res.rows[0] ? Number(res.rows[0].total_count) : 0,
  };
}

function mapArchivalRow(r: {
  id: string;
  thread_id: string | null;
  tags: string[];
  content: string;
  source: ArchivalMemorySource;
  created_at: number | string | bigint;
  updated_at: number | string | bigint;
  has_embedding: boolean;
  score?: number;
}): ArchivalMemoryEntry {
  return {
    id: r.id,
    threadId: r.thread_id,
    tags: Array.isArray(r.tags) ? r.tags : [],
    content: r.content,
    source: r.source,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    hasEmbedding: Boolean(r.has_embedding),
    ...(r.score !== undefined ? { score: Number(r.score) } : {}),
  };
}

export async function handleMemGetStats(db: PGlite): Promise<MemoryStats> {
  const res = await db.query<{
    core_count: number;
    recall_count: number;
    archival_count: number;
    pending_embeddings: number;
  }>(`
    SELECT
      (SELECT COUNT(*)::int FROM mem_core_blocks) AS core_count,
      (SELECT COUNT(*)::int FROM mem_recall_messages) AS recall_count,
      (SELECT COUNT(*)::int FROM mem_archival_entries) AS archival_count,
      (
        (SELECT COUNT(*)::int FROM mem_recall_messages WHERE embedding IS NULL) +
        (SELECT COUNT(*)::int FROM mem_archival_entries WHERE embedding IS NULL)
      ) AS pending_embeddings
  `);
  const r = res.rows[0];
  return {
    coreBlockCount: Number(r?.core_count ?? 0),
    recallMessageCount: Number(r?.recall_count ?? 0),
    archivalEntryCount: Number(r?.archival_count ?? 0),
    pendingEmbeddingCount: Number(r?.pending_embeddings ?? 0),
  };
}

export async function handleMemGetPendingEmbeddings(
  db: PGlite,
  limit = 32,
): Promise<{
  readonly recall: readonly { readonly id: string; readonly content: string }[];
  readonly archival: readonly { readonly id: string; readonly content: string }[];
}> {
  const safeLimit = Math.max(1, Math.min(128, limit));
  const [recallRes, archivalRes] = await Promise.all([
    db.query<{ id: string; content: string }>(
      `SELECT id, content FROM mem_recall_messages WHERE embedding IS NULL ORDER BY created_at DESC LIMIT $1`,
      [safeLimit],
    ),
    db.query<{ id: string; content: string }>(
      `SELECT id, content FROM mem_archival_entries WHERE embedding IS NULL ORDER BY created_at DESC LIMIT $1`,
      [safeLimit],
    ),
  ]);
  return { recall: recallRes.rows, archival: archivalRes.rows };
}

export async function handleMemSetEmbeddings(
  db: PGlite,
  table: 'recall' | 'archival',
  updates: readonly { readonly id: string; readonly embedding: readonly number[] }[],
): Promise<number> {
  if (updates.length === 0) return 0;
  const tableName = table === 'recall' ? 'mem_recall_messages' : 'mem_archival_entries';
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
  const [coreRes, recallRes, archivalRes] = await Promise.all([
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
      tags: string[];
      content: string;
      source: ArchivalMemorySource;
      created_at: number | string | bigint;
      updated_at: number | string | bigint;
    }>(
      `SELECT id, thread_id, tags, content, source, created_at, updated_at
       FROM mem_archival_entries ORDER BY created_at ASC`,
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
      tags: Array.isArray(r.tags) ? r.tags : [],
      content: r.content,
      source: r.source,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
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
          id, thread_id, tags, content, source, created_at, updated_at
        ) VALUES ($1, $2, $3::text[], $4, $5, $6, $7)
        ON CONFLICT (id) DO NOTHING`,
        [
          entry.id,
          entry.threadId,
          [...(entry.tags ?? [])],
          stripNullBytes(entry.content),
          entry.source,
          entry.createdAt,
          entry.updatedAt,
        ],
      );
      restored++;
    }
  });
  return restored;
}
