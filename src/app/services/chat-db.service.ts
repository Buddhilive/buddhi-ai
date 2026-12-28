import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, InjectionToken, PLATFORM_ID, signal } from '@angular/core';
import type { PGlite } from '@electric-sql/pglite';
import { nanoid } from 'nanoid';
import type { ChatMessage, ChatThread, ChatTrace } from '../features/chat/chat.models';
import type { ChatThreadMode, ResearchThreadState } from './research/research.models';
import type { ChatBackupRecord, RestoreMode } from './backup.types';
import {
  normalizeLoadedTraces,
  sanitizeTracesForStorage,
} from '../features/chat/chat-trace.utils';
import type {
  ChatHistoryPage,
  ChatHistoryQuery,
  ChatThreadSummary,
  RecentChatsResult,
} from './chat-db.types';

const CHAT_DB_DATA_DIR = 'idb://buddhi-ai-db';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS chats (
  id                       TEXT PRIMARY KEY,
  title                    TEXT NOT NULL,
  model_id                 TEXT NOT NULL DEFAULT '',
  mode                     TEXT NOT NULL DEFAULT 'chat',
  research_state           JSONB,
  messages                 JSONB NOT NULL DEFAULT '[]'::jsonb,
  traces                   JSONB NOT NULL DEFAULT '[]'::jsonb,
  search_text              TEXT NOT NULL DEFAULT '',
  compacted_summary        TEXT,
  compacted_up_to_message_id TEXT,
  created_at               BIGINT NOT NULL,
  updated_at               BIGINT NOT NULL
);

ALTER TABLE chats ADD COLUMN IF NOT EXISTS traces JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE chats ADD COLUMN IF NOT EXISTS compacted_summary TEXT;
ALTER TABLE chats ADD COLUMN IF NOT EXISTS compacted_up_to_message_id TEXT;
ALTER TABLE chats ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'chat';
ALTER TABLE chats ADD COLUMN IF NOT EXISTS research_state JSONB;

CREATE INDEX IF NOT EXISTS idx_chats_updated_at
  ON chats (updated_at DESC);
`;

export type PGliteFactory = () => Promise<PGlite>;

export const PGLITE_FACTORY = new InjectionToken<PGliteFactory>('PGLITE_FACTORY', {
  providedIn: 'root',
  factory: () => async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    return PGlite.create(CHAT_DB_DATA_DIR);
  },
});

interface ChatSummaryRow {
  readonly id: string;
  readonly title: string;
  readonly model_id: string;
  readonly mode?: string | null;
  readonly updated_at: number | string | bigint;
  readonly message_count: number | string;
  readonly total_count?: number | string;
}

interface ChatDetailRow {
  readonly id: string;
  readonly title: string;
  readonly model_id: string;
  readonly mode?: string | null;
  readonly research_state?: ResearchThreadState | string | null;
  readonly messages: readonly ChatMessage[] | string;
  readonly traces?: readonly ChatTrace[] | string | null;
  readonly compacted_summary?: string | null;
  readonly compacted_up_to_message_id?: string | null;
  readonly updated_at: number | string | bigint;
}

function normalizeThreadMode(raw: string | null | undefined): ChatThreadMode {
  return raw === 'research' ? 'research' : 'chat';
}

function parseResearchState(
  raw: ResearchThreadState | string | null | undefined,
): ResearchThreadState | undefined {
  if (!raw) return undefined;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as ResearchThreadState;
    } catch {
      return undefined;
    }
  }
  return raw;
}

export function formatRelativeTimestamp(updatedAtMs: number): string {
  const diffMs = Date.now() - updatedAtMs;
  if (diffMs < 60_000) return 'Just now';
  if (diffMs < 3_600_000) {
    const mins = Math.floor(diffMs / 60_000);
    return `${mins}m ago`;
  }
  if (diffMs < 86_400_000) {
    const hours = Math.floor(diffMs / 3_600_000);
    return `${hours}h ago`;
  }
  return new Date(updatedAtMs).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function sanitizeMessagesForStorage(messages: readonly ChatMessage[]): readonly ChatMessage[] {
  return messages.map((msg) => {
    const sanitizedAttachments = msg.attachments?.map((att) =>
      att.url?.startsWith('blob:') ? { ...att, url: undefined } : att,
    );
    const sanitizedBranches = msg.branches?.map((branch) => ({
      ...branch,
      isStreaming: false,
      isReasoningStreaming: false,
    }));
    if (!sanitizedAttachments && !sanitizedBranches) return msg;
    return {
      ...msg,
      ...(sanitizedAttachments ? { attachments: sanitizedAttachments } : {}),
      ...(sanitizedBranches ? { branches: sanitizedBranches } : {}),
    };
  });
}

function buildSearchText(messages: readonly ChatMessage[]): string {
  const parts: string[] = [];
  for (const msg of messages) {
    if (msg.content) parts.push(msg.content);
    if (msg.branches) {
      for (const branch of msg.branches) {
        if (branch.content) parts.push(branch.content);
      }
    }
    if (msg.attachments) {
      for (const att of msg.attachments) {
        if (att.filename) parts.push(att.filename);
      }
    }
  }
  return parts.join('\n').trim();
}

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function mapSummaryRow(row: ChatSummaryRow): ChatThreadSummary {
  const updatedAtMs = Number(row.updated_at);
  return {
    id: row.id,
    title: row.title,
    modelId: row.model_id ?? '',
    mode: normalizeThreadMode(row.mode),
    updatedAtMs,
    updatedAt: formatRelativeTimestamp(updatedAtMs),
    messageCount: Number(row.message_count ?? 0),
  };
}

/**
 * Client-side PGlite (PostgreSQL over IndexedDB) persistence service for chat threads.
 */
@Injectable({ providedIn: 'root' })
export class ChatDbService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly pgliteFactory = inject(PGLITE_FACTORY);
  private readonly isDefaultFactory =
    typeof globalThis.indexedDB !== 'undefined' || this.pgliteFactory !== undefined;

  readonly error = signal<string | null>(null);

  private initPromise: Promise<PGlite | null> | null = null;
  private dbInstance: PGlite | null = null;

  createChatId(): string {
    return nanoid();
  }

  async close(): Promise<void> {
    if (this.dbInstance) {
      await this.dbInstance.close();
      this.dbInstance = null;
    }
    this.initPromise = null;
  }

  async upsertChat(thread: ChatThread, updatedAtMs = Date.now()): Promise<void> {
    const db = await this.ensureDb();
    if (!db) return;

    const sanitized = sanitizeMessagesForStorage(thread.messages);
    const searchText = buildSearchText(sanitized);
    const messagesJson = JSON.stringify(sanitized);
    const tracesJson = JSON.stringify(sanitizeTracesForStorage(thread.traces));
    const mode = normalizeThreadMode(thread.mode);
    const researchStateJson = thread.researchState ? JSON.stringify(thread.researchState) : null;
    const compactedSummary = thread.compactedSummary ?? null;
    const compactedUpToMessageId = thread.compactedUpToMessageId ?? null;

    await db.query(
      `INSERT INTO chats (
         id, title, model_id, mode, research_state, messages, traces, search_text,
         compacted_summary, compacted_up_to_message_id, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9, $10, $11, $12)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         model_id = EXCLUDED.model_id,
         mode = EXCLUDED.mode,
         research_state = EXCLUDED.research_state,
         messages = EXCLUDED.messages,
         traces = EXCLUDED.traces,
         search_text = EXCLUDED.search_text,
         compacted_summary = EXCLUDED.compacted_summary,
         compacted_up_to_message_id = EXCLUDED.compacted_up_to_message_id,
         updated_at = EXCLUDED.updated_at`,
      [
        thread.id,
        thread.title,
        thread.modelId,
        mode,
        researchStateJson,
        messagesJson,
        tracesJson,
        searchText,
        compactedSummary,
        compactedUpToMessageId,
        updatedAtMs,
        updatedAtMs,
      ],
    );
  }

  async renameChat(chatId: string, title: string, updatedAtMs = Date.now()): Promise<void> {
    const db = await this.ensureDb();
    if (!db) return;

    await db.query(
      `UPDATE chats
       SET title = $2, updated_at = $3
       WHERE id = $1`,
      [chatId, title, updatedAtMs],
    );
  }

  async deleteChat(chatId: string): Promise<void> {
    const db = await this.ensureDb();
    if (!db) return;

    await db.query(`DELETE FROM chats WHERE id = $1`, [chatId]);
  }

  async getRecentChats(limit = 12): Promise<RecentChatsResult> {
    const db = await this.ensureDb();
    if (!db) {
      return { items: [], totalCount: 0, hasMore: false };
    }

    const result = await db.query<ChatSummaryRow>(
      `SELECT
         id,
         title,
         model_id,
         mode,
         updated_at,
         jsonb_array_length(messages)::int AS message_count,
         COUNT(*) OVER()::int AS total_count
       FROM chats
       ORDER BY updated_at DESC
       LIMIT $1`,
      [limit],
    );

    const items = result.rows.map(mapSummaryRow);
    const totalCount = result.rows.length > 0 ? Number(result.rows[0].total_count ?? 0) : 0;
    return {
      items,
      totalCount,
      hasMore: totalCount > limit,
    };
  }

  async queryChatHistory(query: ChatHistoryQuery): Promise<ChatHistoryPage> {
    const db = await this.ensureDb();
    if (!db) {
      return { items: [], totalCount: 0 };
    }

    const trimmed = query.search?.trim() ?? '';
    const hasSearch = trimmed.length > 0;
    const pattern = hasSearch ? `%${escapeLikePattern(trimmed)}%` : '';

    return db.transaction(async (tx) => {
      const countRes = hasSearch
        ? await tx.query<{ total: number }>(
            `SELECT COUNT(*)::int AS total
             FROM chats
             WHERE title ILIKE $1 ESCAPE '\\' OR search_text ILIKE $1 ESCAPE '\\'`,
            [pattern],
          )
        : await tx.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM chats`);

      const totalCount = Number(countRes.rows[0]?.total ?? 0);

      const rowsRes = hasSearch
        ? await tx.query<ChatSummaryRow>(
            `SELECT
               id,
               title,
               model_id,
               mode,
               updated_at,
               jsonb_array_length(messages)::int AS message_count
             FROM chats
             WHERE title ILIKE $1 ESCAPE '\\' OR search_text ILIKE $1 ESCAPE '\\'
             ORDER BY updated_at DESC
             LIMIT $2 OFFSET $3`,
            [pattern, query.limit, query.offset],
          )
        : await tx.query<ChatSummaryRow>(
            `SELECT
               id,
               title,
               model_id,
               mode,
               updated_at,
               jsonb_array_length(messages)::int AS message_count
             FROM chats
             ORDER BY updated_at DESC
             LIMIT $1 OFFSET $2`,
            [query.limit, query.offset],
          );

      return {
        items: rowsRes.rows.map(mapSummaryRow),
        totalCount,
      };
    });
  }

  async getChatById(chatId: string): Promise<ChatThread | null> {
    const db = await this.ensureDb();
    if (!db) return null;

    const result = await db.query<ChatDetailRow>(
      `SELECT id, title, model_id, mode, research_state, messages, traces, compacted_summary, compacted_up_to_message_id, updated_at
       FROM chats
       WHERE id = $1
       LIMIT 1`,
      [chatId],
    );

    const row = result.rows[0];
    if (!row) return null;

    const messages: readonly ChatMessage[] =
      typeof row.messages === 'string'
        ? (JSON.parse(row.messages) as readonly ChatMessage[])
        : (row.messages ?? []);

    const rawTraces: readonly ChatTrace[] =
      typeof row.traces === 'string'
        ? (JSON.parse(row.traces) as readonly ChatTrace[])
        : (row.traces ?? []);

    const researchState = parseResearchState(row.research_state);

    return {
      id: row.id,
      title: row.title,
      modelId: row.model_id ?? '',
      mode: normalizeThreadMode(row.mode),
      ...(researchState ? { researchState } : {}),
      updatedAt: formatRelativeTimestamp(Number(row.updated_at)),
      messages,
      traces: normalizeLoadedTraces(rawTraces),
      ...(row.compacted_summary ? { compactedSummary: row.compacted_summary } : {}),
      ...(row.compacted_up_to_message_id
        ? { compactedUpToMessageId: row.compacted_up_to_message_id }
        : {}),
    };
  }

  async getAllTracesForBackfill(): Promise<readonly ChatTrace[]> {
    const db = await this.ensureDb();
    if (!db) return [];

    const result = await db.query<{ readonly traces: readonly ChatTrace[] | string | null }>(
      `SELECT traces FROM chats WHERE jsonb_array_length(traces) > 0`,
    );
    const all: ChatTrace[] = [];
    for (const row of result.rows) {
      const raw = typeof row.traces === 'string' ? JSON.parse(row.traces) : row.traces;
      const normalized = normalizeLoadedTraces(raw);
      if (normalized) {
        all.push(...normalized);
      }
    }
    return all;
  }

  async exportAllChats(): Promise<readonly ChatBackupRecord[]> {
    const db = await this.ensureDb();
    if (!db) return [];

    const result = await db.query<{
      readonly id: string;
      readonly title: string;
      readonly model_id: string;
      readonly mode: string | null;
      readonly research_state: ResearchThreadState | string | null;
      readonly messages: readonly ChatMessage[] | string;
      readonly traces: readonly ChatTrace[] | string | null;
      readonly compacted_summary: string | null;
      readonly compacted_up_to_message_id: string | null;
      readonly created_at: number | string | bigint;
      readonly updated_at: number | string | bigint;
    }>(
      `SELECT
         id, title, model_id, mode, research_state, messages, traces,
         compacted_summary, compacted_up_to_message_id,
         created_at, updated_at
       FROM chats
       ORDER BY updated_at DESC`,
    );

    return result.rows.map((row) => {
      const messages: readonly ChatMessage[] =
        typeof row.messages === 'string'
          ? (JSON.parse(row.messages) as readonly ChatMessage[])
          : (row.messages ?? []);
      const rawTraces: readonly ChatTrace[] =
        typeof row.traces === 'string'
          ? (JSON.parse(row.traces) as readonly ChatTrace[])
          : (row.traces ?? []);

      return {
        id: row.id,
        title: row.title,
        modelId: row.model_id ?? '',
        mode: normalizeThreadMode(row.mode),
        researchState: parseResearchState(row.research_state) ?? null,
        messages,
        traces: normalizeLoadedTraces(rawTraces),
        compactedSummary: row.compacted_summary ?? null,
        compactedUpToMessageId: row.compacted_up_to_message_id ?? null,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      };
    });
  }

  async restoreChats(records: readonly ChatBackupRecord[], mode: RestoreMode): Promise<number> {
    const db = await this.ensureDb();
    if (!db) return 0;

    return db.transaction(async (tx) => {
      if (mode === 'replace') {
        await tx.query('DELETE FROM chats');
      }

      let restored = 0;
      for (const record of records) {
        const searchText = buildSearchText(record.messages);
        const traces = sanitizeTracesForStorage(record.traces);
        const mode = normalizeThreadMode(record.mode);
        const researchStateJson = record.researchState
          ? JSON.stringify(record.researchState)
          : null;
        const res = await tx.query<{ id: string }>(
          `INSERT INTO chats (
             id, title, model_id, mode, research_state, messages, traces, search_text,
             compacted_summary, compacted_up_to_message_id, created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9, $10, $11, $12)
           ON CONFLICT (id) DO UPDATE SET
             title = EXCLUDED.title,
             model_id = EXCLUDED.model_id,
             mode = EXCLUDED.mode,
             research_state = EXCLUDED.research_state,
             messages = EXCLUDED.messages,
             traces = EXCLUDED.traces,
             search_text = EXCLUDED.search_text,
             compacted_summary = EXCLUDED.compacted_summary,
             compacted_up_to_message_id = EXCLUDED.compacted_up_to_message_id,
             updated_at = EXCLUDED.updated_at
           WHERE EXCLUDED.updated_at >= chats.updated_at
           RETURNING id`,
          [
            record.id,
            record.title,
            record.modelId,
            mode,
            researchStateJson,
            JSON.stringify(record.messages),
            JSON.stringify(traces),
            searchText,
            record.compactedSummary ?? null,
            record.compactedUpToMessageId ?? null,
            record.createdAt,
            record.updatedAt,
          ],
        );
        if (res.rows.length > 0) {
          restored += 1;
        }
      }
      return restored;
    });
  }

  private async ensureDb(): Promise<PGlite | null> {
    if (!this.isBrowser || !this.isDefaultFactory) {
      return null;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      try {
        const db = await this.pgliteFactory();
        await db.exec(SCHEMA_SQL);
        this.dbInstance = db;
        this.error.set(null);
        return db;
      } catch (err) {
        this.initPromise = null;
        this.error.set(err instanceof Error ? err.message : 'Failed to initialize chat database.');
        return null;
      }
    })();

    return this.initPromise;
  }
}
