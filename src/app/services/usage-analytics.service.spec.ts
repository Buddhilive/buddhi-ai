import { TestBed } from '@angular/core/testing';
import type { PGlite } from '@electric-sql/pglite';
import type { ChatTrace } from '../features/chat/chat.models';
import {
  computeDailyTrend,
  computeModelBreakdown,
  computeSummaryMetrics,
  filterUsageEvents,
  serializeUsageToCsv,
  serializeUsageToJson,
  UsageAnalyticsService,
} from './usage-analytics.service';
import type { UsageEventRecord } from './usage-analytics.types';
import { USAGE_PGLITE_FACTORY, UsageDbService } from './usage-db.service';

function makeEvent(overrides: Partial<UsageEventRecord> = {}): UsageEventRecord {
  const timestampMs = overrides.timestampMs ?? Date.parse('2026-12-10T10:00:00.000Z');
  return {
    id: overrides.id ?? 'ev-1',
    timestamp: overrides.timestamp ?? new Date(timestampMs).toISOString(),
    timestampMs,
    modelId: overrides.modelId ?? 'gemma-4-e2b',
    modelName: overrides.modelName ?? 'Gemma 4 E2B',
    engineKind: overrides.engineKind ?? 'litert-lm',
    operation: overrides.operation ?? 'turn',
    status: overrides.status ?? 'success',
    inputTokens: overrides.inputTokens ?? 100,
    outputTokens: overrides.outputTokens ?? 50,
    totalTokens: overrides.totalTokens ?? 150,
    durationMs: overrides.durationMs ?? 400,
    ...(overrides.errorMessage ? { errorMessage: overrides.errorMessage } : {}),
    ...(overrides.threadId ? { threadId: overrides.threadId } : {}),
    ...(overrides.traceId ? { traceId: overrides.traceId } : {}),
  };
}

describe('UsageAnalyticsService pure helpers & persistence', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    globalThis.localStorage?.removeItem('buddhi_usage_backfill_v1');
  });

  it('computes summary metrics including p95 latency and success rate', () => {
    const events: UsageEventRecord[] = [
      makeEvent({ id: '1', status: 'success', inputTokens: 100, outputTokens: 50, totalTokens: 150, durationMs: 200 }),
      makeEvent({ id: '2', status: 'success', inputTokens: 200, outputTokens: 100, totalTokens: 300, durationMs: 400 }),
      makeEvent({ id: '3', status: 'error', inputTokens: 50, outputTokens: 0, totalTokens: 50, durationMs: 900, errorMessage: 'OOM' }),
      makeEvent({ id: '4', status: 'aborted', inputTokens: 20, outputTokens: 10, totalTokens: 30, durationMs: 100 }),
    ];

    const summary = computeSummaryMetrics(events);
    expect(summary.totalRequests).toBe(4);
    expect(summary.successCount).toBe(2);
    expect(summary.errorCount).toBe(1);
    expect(summary.abortedCount).toBe(1);
    expect(summary.successRatePct).toBe(50);
    expect(summary.totalInputTokens).toBe(370);
    expect(summary.totalOutputTokens).toBe(160);
    expect(summary.totalTokens).toBe(530);
    expect(summary.avgLatencyMs).toBe(400);
    expect(summary.p95LatencyMs).toBe(900);
  });

  it('returns zeroed metrics for empty events', () => {
    const summary = computeSummaryMetrics([]);
    expect(summary).toEqual({
      totalRequests: 0,
      successCount: 0,
      errorCount: 0,
      abortedCount: 0,
      successRatePct: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalTokens: 0,
      avgLatencyMs: 0,
      p95LatencyMs: 0,
    });
  });

  it('groups per-model breakdown and daily trend chronologically', () => {
    const day1 = Date.parse('2026-12-09T12:00:00.000Z');
    const day2 = Date.parse('2026-12-10T12:00:00.000Z');
    const events: UsageEventRecord[] = [
      makeEvent({ id: '1', modelId: 'm1', modelName: 'Model A', totalTokens: 100, inputTokens: 60, outputTokens: 40, durationMs: 300, timestampMs: day1 }),
      makeEvent({ id: '2', modelId: 'm2', modelName: 'Model B', totalTokens: 500, inputTokens: 300, outputTokens: 200, durationMs: 700, timestampMs: day2 }),
    ];

    const breakdown = computeModelBreakdown(events);
    expect(breakdown.map((b) => b.modelId)).toEqual(['m2', 'm1']);
    expect(breakdown[0].totalTokens).toBe(500);

    const trend = computeDailyTrend(events);
    expect(trend).toHaveLength(2);
    expect(trend[0].totalTokens).toBe(100);
    expect(trend[1].totalTokens).toBe(500);
  });

  it('filters events by time range and model id', () => {
    const now = Date.parse('2026-12-11T12:00:00.000Z');
    const events = [
      makeEvent({ id: 'recent', modelId: 'm1', timestampMs: now - 2 * 60 * 60 * 1000 }),
      makeEvent({ id: 'week', modelId: 'm2', timestampMs: now - 3 * 24 * 60 * 60 * 1000 }),
      makeEvent({ id: 'old', modelId: 'm1', timestampMs: now - 40 * 24 * 60 * 60 * 1000 }),
    ];

    expect(filterUsageEvents(events, '24h', 'all', now).map((e) => e.id)).toEqual(['recent']);
    expect(filterUsageEvents(events, '7d', 'm2', now).map((e) => e.id)).toEqual(['week']);
    expect(filterUsageEvents(events, 'all', 'm1', now).map((e) => e.id)).toEqual(['recent', 'old']);
  });

  it('neutralizes CSV formula injection and serializes JSON', () => {
    const ev = makeEvent({
      id: 'ev-csv',
      errorMessage: '=CMD("calc")',
      modelName: '+Evil, Model',
    });

    const csv = serializeUsageToCsv([ev]);
    expect(csv).toContain(`"'=CMD(""calc"")"`);
    expect(csv).toContain(`"'+Evil, Model"`);

    const json = JSON.parse(serializeUsageToJson([ev], computeSummaryMetrics([ev])));
    expect(json.summary.totalRequests).toBe(1);
    expect(json.events[0].id).toBe('ev-csv');
  });

  it('persists, lists, backfills idempotently, and clears via UsageDbService', async () => {
    const storedRows = new Map<string, Record<string, unknown>>();
    const mockDb = {
      exec: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes('INSERT INTO usage_events')) {
          const id = String(params[0]);
          const traceId = params[14] as string | null;
          const duplicateTrace =
            traceId !== null &&
            Array.from(storedRows.values()).some((r) => r['trace_id'] === traceId);
          if (storedRows.has(id) || duplicateTrace) {
            return { rows: [] };
          }
          storedRows.set(id, {
            id,
            timestamp_iso: params[1],
            timestamp_ms: params[2],
            model_id: params[3],
            model_name: params[4],
            engine_kind: params[5],
            operation: params[6],
            status: params[7],
            input_tokens: params[8],
            output_tokens: params[9],
            total_tokens: params[10],
            duration_ms: params[11],
            error_message: params[12],
            thread_id: params[13],
            trace_id: traceId,
          });
          return { rows: [{ id }] };
        }
        if (sql.includes('SELECT')) {
          return { rows: Array.from(storedRows.values()) };
        }
        if (sql.includes('DELETE FROM usage_events')) {
          storedRows.clear();
          return { rows: [] };
        }
        return { rows: [] };
      }),
    };

    await TestBed.configureTestingModule({
      providers: [
        UsageDbService,
        UsageAnalyticsService,
        { provide: USAGE_PGLITE_FACTORY, useValue: async () => mockDb as unknown as PGlite },
      ],
    }).compileComponents();

    const service = TestBed.inject(UsageAnalyticsService);
    const ev = makeEvent({ id: 'live-1', traceId: 'tr-1' });
    await service.recordEvent(ev);
    expect(storedRows.size).toBe(1);

    const traces: ChatTrace[] = [
      {
        id: 'tr-1',
        threadId: 'th-1',
        kind: 'turn',
        name: 'Already tracked',
        status: 'success',
        startedAt: '2026-12-10T10:00:00.000Z',
        endedAt: '2026-12-10T10:00:01.000Z',
        durationMs: 1000,
        modelId: 'gemma-4-e2b',
        modelName: 'Gemma 4 E2B',
        tokensGenerated: 42,
        spans: [],
      },
      {
        id: 'tr-2',
        threadId: 'th-1',
        kind: 'turn',
        name: 'Backfilled turn',
        status: 'error',
        startedAt: '2026-12-10T11:00:00.000Z',
        endedAt: '2026-12-10T11:00:02.000Z',
        durationMs: 2000,
        modelId: 'gemini-nano-prompt',
        modelName: 'Gemini Nano',
        error: 'Session failed',
        spans: [],
      },
    ];

    await service.backfillFromTraces(traces);
    expect(storedRows.size).toBe(2);
    expect(service.events().length).toBe(2);

    await service.clearAll();
    expect(storedRows.size).toBe(0);
    expect(service.events()).toEqual([]);
  });
});
