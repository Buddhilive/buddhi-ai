import { computed, inject, Injectable, signal } from '@angular/core';
import type { ChatTrace } from '../features/chat/chat.models';
import type {
  DailyUsagePoint,
  ModelUsageBreakdown,
  UsageEventRecord,
  UsageSummaryMetrics,
  UsageTimeRange,
} from './usage-analytics.types';
import { UsageDbService } from './usage-db.service';

const RANGE_MS: Record<Exclude<UsageTimeRange, 'all'>, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

function computePercentile(sortedValues: readonly number[], percentile: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil(percentile * sortedValues.length) - 1),
  );
  return sortedValues[idx];
}

export function filterUsageEvents(
  events: readonly UsageEventRecord[],
  timeRange: UsageTimeRange,
  modelId: string,
  nowMs = Date.now(),
): readonly UsageEventRecord[] {
  const cutoff = timeRange === 'all' ? null : nowMs - RANGE_MS[timeRange];
  return events.filter((ev) => {
    if (cutoff !== null && ev.timestampMs < cutoff) return false;
    if (modelId !== 'all' && ev.modelId !== modelId) return false;
    return true;
  });
}

export function computeSummaryMetrics(events: readonly UsageEventRecord[]): UsageSummaryMetrics {
  const totalRequests = events.length;
  if (totalRequests === 0) {
    return {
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
    };
  }

  let successCount = 0;
  let errorCount = 0;
  let abortedCount = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalTokens = 0;
  let latencySum = 0;
  const latencies: number[] = [];

  for (const ev of events) {
    if (ev.status === 'success') successCount += 1;
    else if (ev.status === 'error') errorCount += 1;
    else abortedCount += 1;

    totalInputTokens += ev.inputTokens;
    totalOutputTokens += ev.outputTokens;
    totalTokens += ev.totalTokens;
    latencySum += ev.durationMs;
    latencies.push(ev.durationMs);
  }

  latencies.sort((a, b) => a - b);

  return {
    totalRequests,
    successCount,
    errorCount,
    abortedCount,
    successRatePct: Math.round((successCount / totalRequests) * 1000) / 10,
    totalInputTokens,
    totalOutputTokens,
    totalTokens,
    avgLatencyMs: Math.round(latencySum / totalRequests),
    p95LatencyMs: Math.round(computePercentile(latencies, 0.95)),
  };
}

export function computeModelBreakdown(
  events: readonly UsageEventRecord[],
): readonly ModelUsageBreakdown[] {
  const grouped = new Map<string, UsageEventRecord[]>();
  for (const ev of events) {
    const list = grouped.get(ev.modelId) ?? [];
    list.push(ev);
    grouped.set(ev.modelId, list);
  }

  const rows: ModelUsageBreakdown[] = [];
  for (const [modelId, list] of grouped.entries()) {
    const latest = list[0];
    const summary = computeSummaryMetrics(list);
    rows.push({
      modelId,
      modelName: latest.modelName,
      engineKind: latest.engineKind,
      ...summary,
    });
  }

  return rows.sort((a, b) => b.totalTokens - a.totalTokens || b.totalRequests - a.totalRequests);
}

function toLocalDateKey(timestampMs: number): string {
  const d = new Date(timestampMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function computeDailyTrend(events: readonly UsageEventRecord[]): readonly DailyUsagePoint[] {
  const byDay = new Map<
    string,
    {
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      latencySum: number;
      requestCount: number;
      errorCount: number;
    }
  >();

  for (const ev of events) {
    const dateKey = toLocalDateKey(ev.timestampMs);
    const current = byDay.get(dateKey) ?? {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      latencySum: 0,
      requestCount: 0,
      errorCount: 0,
    };
    current.inputTokens += ev.inputTokens;
    current.outputTokens += ev.outputTokens;
    current.totalTokens += ev.totalTokens;
    current.latencySum += ev.durationMs;
    current.requestCount += 1;
    if (ev.status === 'error') current.errorCount += 1;
    byDay.set(dateKey, current);
  }

  return Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, agg]) => ({
      date,
      label: date.slice(5),
      inputTokens: agg.inputTokens,
      outputTokens: agg.outputTokens,
      totalTokens: agg.totalTokens,
      avgLatencyMs: agg.requestCount > 0 ? Math.round(agg.latencySum / agg.requestCount) : 0,
      requestCount: agg.requestCount,
      errorCount: agg.errorCount,
    }));
}

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function serializeUsageToCsv(events: readonly UsageEventRecord[]): string {
  const headers = [
    'id',
    'timestamp',
    'modelId',
    'modelName',
    'engineKind',
    'operation',
    'status',
    'inputTokens',
    'outputTokens',
    'totalTokens',
    'durationMs',
    'errorMessage',
    'threadId',
  ];
  const lines = [headers.join(',')];
  for (const ev of events) {
    lines.push(
      [
        ev.id,
        ev.timestamp,
        ev.modelId,
        ev.modelName,
        ev.engineKind,
        ev.operation,
        ev.status,
        ev.inputTokens,
        ev.outputTokens,
        ev.totalTokens,
        ev.durationMs,
        ev.errorMessage ?? '',
        ev.threadId ?? '',
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return lines.join('\n');
}

export function serializeUsageToJson(
  events: readonly UsageEventRecord[],
  summary: UsageSummaryMetrics,
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      summary,
      events,
    },
    null,
    2,
  );
}

/**
 * Reactive analytics state and persistence coordinator for model usage telemetry.
 */
@Injectable({ providedIn: 'root' })
export class UsageAnalyticsService {
  private readonly usageDb = inject(UsageDbService);

  readonly events = signal<readonly UsageEventRecord[]>([]);
  readonly timeRange = signal<UsageTimeRange>('7d');
  readonly selectedModelId = signal<string>('all');
  readonly isLoading = signal<boolean>(false);
  readonly isLoaded = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly availableModels = computed<readonly { readonly id: string; readonly name: string }[]>(
    () => {
      const seen = new Map<string, string>();
      for (const ev of this.events()) {
        if (!seen.has(ev.modelId)) {
          seen.set(ev.modelId, ev.modelName);
        }
      }
      return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
    },
  );

  readonly filteredEvents = computed<readonly UsageEventRecord[]>(() =>
    filterUsageEvents(this.events(), this.timeRange(), this.selectedModelId()),
  );

  readonly summary = computed<UsageSummaryMetrics>(() =>
    computeSummaryMetrics(this.filteredEvents()),
  );

  readonly modelBreakdown = computed<readonly ModelUsageBreakdown[]>(() =>
    computeModelBreakdown(this.filteredEvents()),
  );

  readonly dailyTrend = computed<readonly DailyUsagePoint[]>(() =>
    computeDailyTrend(this.filteredEvents()),
  );

  readonly recentErrors = computed<readonly UsageEventRecord[]>(() =>
    this.filteredEvents()
      .filter((ev) => ev.status === 'error' || ev.status === 'aborted')
      .slice(0, 10),
  );

  async loadEvents(): Promise<void> {
    this.isLoading.set(true);
    this.error.set(null);
    try {
      const loaded = await this.usageDb.listEvents();
      this.events.set(loaded);
      this.isLoaded.set(true);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Failed to load usage analytics.');
    } finally {
      this.isLoading.set(false);
    }
  }

  async recordEvent(event: UsageEventRecord): Promise<void> {
    this.events.update((list) => [event, ...list]);
    try {
      await this.usageDb.recordEvent(event);
    } catch (err) {
      console.error('[UsageAnalyticsService] Failed to persist usage event', err);
    }
  }

  async backfillFromTraces(traces: readonly ChatTrace[]): Promise<void> {
    try {
      const inserted = await this.usageDb.backfillFromTraces(traces);
      if (inserted > 0 || !this.isLoaded()) {
        await this.loadEvents();
      }
    } catch (err) {
      console.error('[UsageAnalyticsService] Failed to backfill usage traces', err);
    }
  }

  async clearAll(): Promise<void> {
    this.error.set(null);
    await this.usageDb.clearAll();
    this.events.set([]);
    this.selectedModelId.set('all');
  }

  setTimeRange(range: UsageTimeRange): void {
    this.timeRange.set(range);
  }

  setSelectedModelId(modelId: string): void {
    this.selectedModelId.set(modelId);
  }
}
