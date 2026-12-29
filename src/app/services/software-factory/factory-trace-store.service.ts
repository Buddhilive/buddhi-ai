import { Injectable, signal } from '@angular/core';
import type {
  FactoryPhase,
  FactoryRole,
  FactoryTrace,
  FactoryTraceSpan,
  FactoryTraceStatus,
} from './factory.types';
import { makeFactoryTraceId, toIsoTimestamp } from './factory-trace.utils';

const MAX_TRACES_PER_PROJECT = 80;

/**
 * Reactive in-memory store for live Software Factory workflow traces across
 * both `FactoryPmChatService` and `FactoryOrchestratorService`.
 */
@Injectable({ providedIn: 'root' })
export class FactoryTraceStoreService {
  private readonly tracesByProject = signal<Readonly<Record<string, readonly FactoryTrace[]>>>({});

  tracesForProject(projectId: string): readonly FactoryTrace[] {
    return this.tracesByProject()[projectId] ?? [];
  }

  startTrace(params: {
    readonly id?: string;
    readonly projectId: string;
    readonly name: string;
    readonly phase: FactoryPhase;
    readonly role: FactoryRole | null;
    readonly modelId?: string;
    readonly input?: unknown;
  }): FactoryTrace {
    const trace: FactoryTrace = {
      id: params.id ?? makeFactoryTraceId('ftrace'),
      projectId: params.projectId,
      name: params.name,
      phase: params.phase,
      role: params.role,
      status: 'running',
      startedAt: toIsoTimestamp(),
      modelId: params.modelId,
      input: params.input,
      spans: [],
    };
    this.tracesByProject.update((map) => {
      const existing = map[params.projectId] ?? [];
      const next = [...existing, trace].slice(-MAX_TRACES_PER_PROJECT);
      return { ...map, [params.projectId]: next };
    });
    return trace;
  }

  appendSpan(projectId: string, traceId: string, span: FactoryTraceSpan): void {
    this.tracesByProject.update((map) => {
      const list = map[projectId];
      if (!list) return map;
      const updated = list.map((t) => {
        if (t.id !== traceId) return t;
        const idx = t.spans.findIndex((s) => s.id === span.id);
        const spans =
          idx < 0 ? [...t.spans, span] : t.spans.map((s, i) => (i === idx ? span : s));
        return { ...t, spans };
      });
      return { ...map, [projectId]: updated };
    });
  }

  finishSpan(
    projectId: string,
    traceId: string,
    spanId: string,
    patch: {
      readonly status: FactoryTraceStatus;
      readonly durationMs?: number;
      readonly output?: unknown;
      readonly metadata?: Readonly<Record<string, unknown>>;
      readonly error?: string;
    },
  ): void {
    const endedAt = toIsoTimestamp();
    this.tracesByProject.update((map) => {
      const list = map[projectId];
      if (!list) return map;
      const updated = list.map((t) => {
        if (t.id !== traceId) return t;
        const spans = t.spans.map((s) => {
          if (s.id !== spanId) return s;
          return {
            ...s,
            status: patch.status,
            endedAt,
            durationMs: patch.durationMs ?? s.durationMs,
            ...(patch.output !== undefined ? { output: patch.output } : {}),
            ...(patch.metadata !== undefined
              ? { metadata: { ...(s.metadata ?? {}), ...patch.metadata } }
              : {}),
            ...(patch.error !== undefined ? { error: patch.error } : {}),
          };
        });
        return { ...t, spans };
      });
      return { ...map, [projectId]: updated };
    });
  }

  finishTrace(
    projectId: string,
    traceId: string,
    patch: {
      readonly status: FactoryTraceStatus;
      readonly durationMs?: number;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly rlmDepth?: number;
      readonly output?: unknown;
      readonly error?: string;
    },
  ): void {
    const endedAt = toIsoTimestamp();
    this.tracesByProject.update((map) => {
      const list = map[projectId];
      if (!list) return map;
      const updated = list.map((t) => {
        if (t.id !== traceId) return t;
        const closedSpans = t.spans.map((s): FactoryTraceSpan =>
          s.status === 'running'
            ? {
                ...s,
                status: patch.status === 'error' ? 'error' : 'aborted',
                endedAt,
                ...(patch.error && !s.error ? { error: patch.error } : {}),
              }
            : s,
        );
        return {
          ...t,
          status: patch.status,
          endedAt,
          durationMs: patch.durationMs ?? t.durationMs,
          inputTokens: patch.inputTokens ?? t.inputTokens,
          outputTokens: patch.outputTokens ?? t.outputTokens,
          rlmDepth: patch.rlmDepth ?? t.rlmDepth,
          ...(patch.output !== undefined ? { output: patch.output } : {}),
          ...(patch.error !== undefined ? { error: patch.error } : {}),
          spans: closedSpans,
        };
      });
      return { ...map, [projectId]: updated };
    });
  }

  clearProject(projectId: string): void {
    this.tracesByProject.update((map) => {
      if (!(projectId in map)) return map;
      const next = { ...map };
      delete next[projectId];
      return next;
    });
  }
}
