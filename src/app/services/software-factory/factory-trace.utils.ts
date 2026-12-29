import {
  FACTORY_PHASE_LABELS,
  FACTORY_ROLE_LABELS,
  type FactoryCheckpointRecord,
  type FactoryOrchestratorEvent,
  type FactoryPackResult,
  type FactoryPhase,
  type FactoryRole,
  type FactoryTrace,
  type FactoryTraceSpan,
  type FactoryTraceSpanKind,
  type FactoryTraceStatus,
  type FactoryTurnTelemetry,
} from './factory.types';

export function makeFactoryTraceId(prefix: string): string {
  return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

export function toIsoTimestamp(ms: number = Date.now()): string {
  return new Date(ms).toISOString();
}

export function mapFactoryStatusToLkTraceStatus(
  status: FactoryTraceStatus,
): 'pending' | 'running' | 'complete' | 'error' {
  switch (status) {
    case 'running':
      return 'running';
    case 'error':
      return 'error';
    case 'skipped':
      return 'pending';
    default:
      return 'complete';
  }
}

export function formatFactoryDuration(ms: number | undefined): string {
  if (ms === undefined || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function factorySpanKindLabel(kind: FactoryTraceSpanKind): string {
  switch (kind) {
    case 'capability_hydration':
      return 'CAP_GATE';
    case 'context_pack':
      return 'PACK_8K';
    case 'research_tool':
      return 'RESEARCH';
    case 'rlm_inspect':
      return 'RLM';
    case 'llm_turn':
      return 'LLM';
    case 'file_op':
      return 'FILE';
    case 'verification':
      return 'VERIFY';
    case 'guardrail':
      return 'GUARDRAIL';
    case 'checkpoint':
      return 'CHECKPOINT';
  }
}

export interface FactoryPackBudgetView {
  readonly maxTokens: number;
  readonly totalTokens: number;
  readonly sop: number;
  readonly capabilities: number;
  readonly episodic: number;
  readonly astBlueprint: number;
  readonly working: number;
  readonly droppedCount: number;
  readonly truncatedCount: number;
}

export function toPackBudgetView(pack: FactoryPackResult): FactoryPackBudgetView {
  const b = pack.bucket_tokens ?? {};
  return {
    maxTokens: pack.max_tokens || 5600,
    totalTokens: pack.total_tokens ?? 0,
    sop: b['sop'] ?? 0,
    capabilities: b['capabilities'] ?? 0,
    episodic: b['episodic'] ?? 0,
    astBlueprint: b['ast_blueprint'] ?? 0,
    working: b['working'] ?? 0,
    droppedCount: pack.dropped_ids?.length ?? 0,
    truncatedCount: pack.truncated_ids?.length ?? 0,
  };
}

/**
 * Reconstructs historical FactoryTrace entries from persisted turn telemetry and checkpoints
 * so opening an existing project immediately shows a rich workflow trace.
 */
export function reconstructTracesFromHistory(params: {
  readonly projectId: string;
  readonly turnMetrics: readonly FactoryTurnTelemetry[];
  readonly checkpoints: readonly FactoryCheckpointRecord[];
  readonly modelId?: string;
}): readonly FactoryTrace[] {
  const { projectId, turnMetrics, checkpoints, modelId } = params;
  if (turnMetrics.length === 0 && checkpoints.length === 0) return [];

  // Group chronologically (turnMetrics is typically newest-first from DB)
  const orderedTurns = [...turnMetrics].sort((a, b) => a.createdAt - b.createdAt);
  const orderedCheckpoints = [...checkpoints].sort((a, b) => a.createdAt - b.createdAt);

  const byPhase = new Map<FactoryPhase, FactoryTurnTelemetry[]>();
  for (const m of orderedTurns) {
    const list = byPhase.get(m.phase) ?? [];
    list.push(m);
    byPhase.set(m.phase, list);
  }

  const traces: FactoryTrace[] = [];

  for (const [phase, turns] of byPhase.entries()) {
    const first = turns[0];
    const last = turns[turns.length - 1];
    const totalInput = turns.reduce((s, t) => s + t.inputTokens, 0);
    const totalOutput = turns.reduce((s, t) => s + t.outputTokens, 0);
    const totalDuration = turns.reduce((s, t) => s + t.prefillMs + t.decodeMs, 0);
    const maxRlm = turns.reduce((m, t) => Math.max(m, t.rlmDepth), 0);

    const spans: FactoryTraceSpan[] = turns.map((t, idx) => {
      const dur = t.prefillMs + t.decodeMs;
      const decTps = t.decodeMs > 0 ? Number(((t.outputTokens * 1000) / t.decodeMs).toFixed(1)) : 0;
      return {
        id: `hist-span:${t.id}`,
        kind: 'llm_turn',
        name: `${FACTORY_ROLE_LABELS[t.role]} Turn #${idx + 1}`,
        role: t.role,
        phase: t.phase,
        status: 'success',
        startedAt: toIsoTimestamp(Math.max(0, t.createdAt - dur)),
        endedAt: toIsoTimestamp(t.createdAt),
        durationMs: dur,
        metadata: {
          inputTokens: t.inputTokens,
          outputTokens: t.outputTokens,
          prefillMs: t.prefillMs,
          decodeMs: t.decodeMs,
          decodeTokPerSec: decTps,
          rlmDepth: t.rlmDepth,
        },
      };
    });

    const phaseCheckpoints = orderedCheckpoints.filter((cp) => cp.phase === phase);
    for (const cp of phaseCheckpoints) {
      spans.push({
        id: `hist-cp:${cp.id}`,
        kind: 'checkpoint',
        name: cp.nodeId ? `Checkpoint: ${cp.nodeId}` : `Checkpoint (${FACTORY_PHASE_LABELS[cp.phase]})`,
        phase: cp.phase,
        status: 'success',
        startedAt: toIsoTimestamp(cp.createdAt),
        endedAt: toIsoTimestamp(cp.createdAt),
        durationMs: 0,
        metadata: { nodeId: cp.nodeId, checkpointId: cp.id },
      });
    }

    traces.push({
      id: `hist-trace:${projectId}:${phase}`,
      projectId,
      name: `${FACTORY_PHASE_LABELS[phase]} (${turns.length} ${turns.length === 1 ? 'turn' : 'turns'})`,
      phase,
      role: last.role,
      status: 'success',
      startedAt: toIsoTimestamp(Math.max(0, first.createdAt - (first.prefillMs + first.decodeMs))),
      endedAt: toIsoTimestamp(last.createdAt),
      durationMs: totalDuration,
      modelId,
      inputTokens: totalInput,
      outputTokens: totalOutput,
      rlmDepth: maxRlm,
      spans,
    });
  }

  return traces;
}

export function eventToSpanKind(kind: FactoryOrchestratorEvent['kind']): FactoryTraceSpanKind | null {
  switch (kind) {
    case 'rlm_inspected':
      return 'rlm_inspect';
    case 'file_written':
    case 'file_patched':
      return 'file_op';
    case 'verification_started':
    case 'verification_finished':
      return 'verification';
    case 'guardrail_nudge':
    case 'guardrail_pause':
      return 'guardrail';
    case 'turn_started':
    case 'turn_completed':
      return 'llm_turn';
    default:
      return null;
  }
}

export function roleShortLabel(role: FactoryRole | null | undefined): string {
  switch (role) {
    case 'business_analyst':
      return 'BA';
    case 'product_manager':
      return 'PM';
    case 'architect':
      return 'Architect';
    case 'engineer':
      return 'Engineer';
    case 'qa_engineer':
      return 'QA';
    default:
      return 'System';
  }
}
