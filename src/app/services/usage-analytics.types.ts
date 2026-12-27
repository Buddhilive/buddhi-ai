import type { EngineKind } from './ai-engines/ai-engine.types';

export type UsageTimeRange = '24h' | '7d' | '30d' | 'all';

export type UsageOperationKind = 'turn' | 'compaction' | 'memory_maintenance';

export type UsageEventStatus = 'success' | 'error' | 'aborted';

export interface UsageEventRecord {
  readonly id: string;
  readonly timestamp: string;
  readonly timestampMs: number;
  readonly modelId: string;
  readonly modelName: string;
  readonly engineKind: EngineKind | 'unknown';
  readonly operation: UsageOperationKind;
  readonly status: UsageEventStatus;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly durationMs: number;
  readonly errorMessage?: string;
  readonly threadId?: string;
  readonly traceId?: string;
}

export interface UsageSummaryMetrics {
  readonly totalRequests: number;
  readonly successCount: number;
  readonly errorCount: number;
  readonly abortedCount: number;
  readonly successRatePct: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly totalTokens: number;
  readonly avgLatencyMs: number;
  readonly p95LatencyMs: number;
}

export interface ModelUsageBreakdown extends UsageSummaryMetrics {
  readonly modelId: string;
  readonly modelName: string;
  readonly engineKind: EngineKind | 'unknown';
}

export interface DailyUsagePoint {
  readonly date: string;
  readonly label: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly avgLatencyMs: number;
  readonly requestCount: number;
  readonly errorCount: number;
}
