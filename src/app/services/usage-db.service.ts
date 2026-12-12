import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, InjectionToken, PLATFORM_ID } from '@angular/core';
import type { PGlite } from '@electric-sql/pglite';
import type { ChatTrace } from '../features/chat/chat.models';
import type { RestoreMode } from './backup.types';
import type { EngineKind } from './ai-engines/ai-engine.types';
import type {
  UsageEventRecord,
  UsageEventStatus,
  UsageOperationKind,
} from './usage-analytics.types';

const USAGE_DB_DATA_DIR = 'idb://buddhi-ai-usage-db';
const BACKFILL_FLAG_KEY = 'buddhi_usage_backfill_v1';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS usage_events (
  id             TEXT PRIMARY KEY,
  timestamp_iso  TEXT NOT NULL,
  timestamp_ms   BIGINT NOT NULL,
  model_id       TEXT NOT NULL,
  model_name     TEXT NOT NULL,
  engine_kind    TEXT NOT NULL DEFAULT 'unknown',
  operation      TEXT NOT NULL DEFAULT 'turn',
  status         TEXT NOT NULL,
  input_tokens   INTEGER NOT NULL DEFAULT 0,
  output_tokens  INTEGER NOT NULL DEFAULT 0,
  total_tokens   INTEGER NOT NULL DEFAULT 0,
  duration_ms    INTEGER NOT NULL DEFAULT 0,
  error_message  TEXT,
  thread_id      TEXT,
  trace_id       TEXT
);

CREATE INDEX IF NOT EXISTS idx_usage_events_timestamp_ms
  ON usage_events (timestamp_ms DESC);

CREATE INDEX IF NOT EXISTS idx_usage_events_model_id
  ON usage_events (model_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_events_trace_id_unique
  ON usage_events (trace_id)
  WHERE trace_id IS NOT NULL;
`;

export type UsagePGliteFactory = () => Promise<PGlite>;

export const USAGE_PGLITE_FACTORY = new InjectionToken<UsagePGliteFactory>(
  'USAGE_PGLITE_FACTORY',
  {
    providedIn: 'root',
    factory: () => async () => {
      const { PGlite } = await import('@electric-sql/pglite');
      return PGlite.create(USAGE_DB_DATA_DIR);
    },
  },
);

interface UsageEventRow {
  readonly id: string;
  readonly timestamp_iso: string;
  readonly timestamp_ms: number | string | bigint;
  readonly model_id: string;
  readonly model_name: string;
  readonly engine_kind: string;
  readonly operation: string;
  readonly status: string;
  readonly input_tokens: number | string;
  readonly output_tokens: number | string;
  readonly total_tokens: number | string;
  readonly duration_ms: number | string;
  readonly error_message: string | null;
  readonly thread_id: string | null;
  readonly trace_id: string | null;
}

function mapUsageRow(row: UsageEventRow): UsageEventRecord {
  return {
    id: row.id,
    timestamp: row.timestamp_iso,
    timestampMs: Number(row.timestamp_ms ?? 0),
    modelId: row.model_id,
    modelName: row.model_name,
    engineKind: (row.engine_kind as EngineKind | 'unknown') || 'unknown',
    operation: (row.operation as UsageOperationKind) || 'turn',
    status: (row.status as UsageEventStatus) || 'success',
    inputTokens: Math.max(0, Number(row.input_tokens ?? 0)),
    outputTokens: Math.max(0, Number(row.output_tokens ?? 0)),
    totalTokens: Math.max(0, Number(row.total_tokens ?? 0)),
    durationMs: Math.max(0, Number(row.duration_ms ?? 0)),
    ...(row.error_message ? { errorMessage: row.error_message } : {}),
    ...(row.thread_id ? { threadId: row.thread_id } : {}),
    ...(row.trace_id ? { traceId: row.trace_id } : {}),
  };
}

function toUsageEventFromTrace(trace: ChatTrace): UsageEventRecord | null {
  if (trace.status === 'running') return null;
  const timestamp = trace.endedAt ?? trace.startedAt;
  const parsedMs = Date.parse(timestamp);
  const timestampMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
  const outputTokens = Math.max(0, trace.tokensGenerated ?? 0);
  const modelId = trace.modelId ?? 'unknown';
  const modelName = trace.modelName ?? modelId;

  return {
    id: `trace-${trace.id}`,
    timestamp,
    timestampMs,
    modelId,
    modelName,
    engineKind: 'unknown',
    operation: trace.kind,
    status: trace.status,
    inputTokens: 0,
    outputTokens,
    totalTokens: outputTokens,
    durationMs: Math.max(0, trace.durationMs ?? 0),
    ...(trace.error ? { errorMessage: trace.error } : {}),
    ...(trace.threadId ? { threadId: trace.threadId } : {}),
    traceId: trace.id,
  };
}

/**
 * Client-side PGlite/IndexedDB persistence for model usage telemetry events.
 */
@Injectable({ providedIn: 'root' })
export class UsageDbService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly pgliteFactory = inject(USAGE_PGLITE_FACTORY);

  private dbInstance: PGlite | null = null;
  private initPromise: Promise<PGlite | null> | null = null;

  private async ensureDb(): Promise<PGlite | null> {
    if (!this.isBrowser) return null;
    if (this.dbInstance) return this.dbInstance;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const db = await this.pgliteFactory();
        await db.exec(SCHEMA_SQL);
        this.dbInstance = db;
        return db;
      })().catch((err) => {
        this.initPromise = null;
        console.error('[UsageDbService] Failed to initialize PGlite usage store', err);
        return null;
      });
    }
    return this.initPromise;
  }

  async close(): Promise<void> {
    if (this.dbInstance) {
      await this.dbInstance.close();
      this.dbInstance = null;
    }
    this.initPromise = null;
  }

  async recordEvent(event: UsageEventRecord): Promise<void> {
    const db = await this.ensureDb();
    if (!db) return;

    await db.query(
      `INSERT INTO usage_events (
         id, timestamp_iso, timestamp_ms, model_id, model_name, engine_kind,
         operation, status, input_tokens, output_tokens, total_tokens,
         duration_ms, error_message, thread_id, trace_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (id) DO NOTHING`,
      [
        event.id,
        event.timestamp,
        event.timestampMs,
        event.modelId,
        event.modelName,
        event.engineKind,
        event.operation,
        event.status,
        event.inputTokens,
        event.outputTokens,
        event.totalTokens,
        event.durationMs,
        event.errorMessage ?? null,
        event.threadId ?? null,
        event.traceId ?? null,
      ],
    );
  }

  async listEvents(): Promise<readonly UsageEventRecord[]> {
    const db = await this.ensureDb();
    if (!db) return [];

    const result = await db.query<UsageEventRow>(
      `SELECT
         id, timestamp_iso, timestamp_ms, model_id, model_name, engine_kind,
         operation, status, input_tokens, output_tokens, total_tokens,
         duration_ms, error_message, thread_id, trace_id
       FROM usage_events
       ORDER BY timestamp_ms DESC`,
    );

    return result.rows.map(mapUsageRow);
  }

  async backfillFromTraces(traces: readonly ChatTrace[]): Promise<number> {
    if (!this.isBrowser || traces.length === 0) return 0;
    try {
      if (globalThis.localStorage?.getItem(BACKFILL_FLAG_KEY) === 'done') {
        return 0;
      }
    } catch {
      // Ignore storage access errors in restricted contexts.
    }

    const db = await this.ensureDb();
    if (!db) return 0;

    let inserted = 0;
    for (const trace of traces) {
      const event = toUsageEventFromTrace(trace);
      if (!event) continue;

      const res = await db.query<{ id: string }>(
        `INSERT INTO usage_events (
           id, timestamp_iso, timestamp_ms, model_id, model_name, engine_kind,
           operation, status, input_tokens, output_tokens, total_tokens,
           duration_ms, error_message, thread_id, trace_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (trace_id) WHERE trace_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [
          event.id,
          event.timestamp,
          event.timestampMs,
          event.modelId,
          event.modelName,
          event.engineKind,
          event.operation,
          event.status,
          event.inputTokens,
          event.outputTokens,
          event.totalTokens,
          event.durationMs,
          event.errorMessage ?? null,
          event.threadId ?? null,
          event.traceId ?? null,
        ],
      );
      if (res.rows.length > 0) {
        inserted += 1;
      }
    }

    try {
      globalThis.localStorage?.setItem(BACKFILL_FLAG_KEY, 'done');
    } catch {
      // Ignore storage access errors.
    }
    return inserted;
  }

  async clearAll(): Promise<void> {
    const db = await this.ensureDb();
    if (!db) return;

    await db.query(`DELETE FROM usage_events`);
    try {
      globalThis.localStorage?.setItem(BACKFILL_FLAG_KEY, 'done');
    } catch {
      // Ignore storage access errors.
    }
  }

  async exportAllEvents(): Promise<readonly UsageEventRecord[]> {
    return this.listEvents();
  }

  async restoreEvents(events: readonly UsageEventRecord[], mode: RestoreMode): Promise<number> {
    const db = await this.ensureDb();
    if (!db) return 0;

    const restored = await db.transaction(async (tx) => {
      if (mode === 'replace') {
        await tx.query(`DELETE FROM usage_events`);
      }

      let count = 0;
      for (const event of events) {
        const res = await tx.query<{ id: string }>(
          `INSERT INTO usage_events (
             id, timestamp_iso, timestamp_ms, model_id, model_name, engine_kind,
             operation, status, input_tokens, output_tokens, total_tokens,
             duration_ms, error_message, thread_id, trace_id
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [
            event.id,
            event.timestamp,
            event.timestampMs,
            event.modelId,
            event.modelName,
            event.engineKind,
            event.operation,
            event.status,
            event.inputTokens,
            event.outputTokens,
            event.totalTokens,
            event.durationMs,
            event.errorMessage ?? null,
            event.threadId ?? null,
            event.traceId ?? null,
          ],
        );
        if (res.rows.length > 0) {
          count += 1;
        }
      }
      return count;
    });

    try {
      globalThis.localStorage?.setItem(BACKFILL_FLAG_KEY, 'done');
    } catch {
      // Ignore storage access errors.
    }

    return restored;
  }
}
