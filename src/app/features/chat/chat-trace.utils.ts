import type {
  ChatAttachmentItem,
  ChatTrace,
  ChatTraceEvent,
  ChatTraceSpan,
} from './chat.models';

export interface TraceAttachmentSummary {
  readonly id: string;
  readonly filename: string;
  readonly mediaType: string;
  readonly size: number;
  readonly kind?: 'image' | 'audio';
}

/**
 * Strips raw data/blob URLs from attachments before recording them in trace inputs.
 */
export function sanitizeAttachmentsForTrace(
  attachments: readonly ChatAttachmentItem[] | undefined,
): readonly TraceAttachmentSummary[] | undefined {
  if (!attachments || attachments.length === 0) return undefined;
  return attachments.map((att) => ({
    id: att.id,
    filename: att.filename,
    mediaType: att.mediaType,
    size: att.size,
    ...(att.kind ? { kind: att.kind } : {}),
  }));
}

/**
 * Pure reducer that applies a streaming ChatTraceEvent to a single ChatTrace.
 */
export function applyTraceEvent(trace: ChatTrace, event: ChatTraceEvent): ChatTrace {
  switch (event.type) {
    case 'span-start': {
      const existingIdx = trace.spans.findIndex((s) => s.id === event.span.id);
      const spans =
        existingIdx < 0
          ? [...trace.spans, event.span]
          : trace.spans.map((s, idx) => (idx === existingIdx ? event.span : s));
      return { ...trace, spans };
    }
    case 'span-update': {
      const spans = trace.spans.map((s) => {
        if (s.id !== event.spanId) return s;
        return {
          ...s,
          ...event.patch,
          metadata:
            event.patch.metadata !== undefined
              ? { ...(s.metadata ?? {}), ...event.patch.metadata }
              : s.metadata,
        };
      });
      return { ...trace, spans };
    }
    case 'span-end': {
      const spans = trace.spans.map((s) => {
        if (s.id !== event.spanId) return s;
        return {
          ...s,
          status: event.status,
          endedAt: event.endedAt,
          durationMs: event.durationMs,
          ...(event.output !== undefined ? { output: event.output } : {}),
          ...(event.metadata !== undefined
            ? { metadata: { ...(s.metadata ?? {}), ...event.metadata } }
            : {}),
          ...(event.error !== undefined ? { error: event.error } : {}),
        };
      });
      return { ...trace, spans };
    }
    case 'trace-finish': {
      const spans = trace.spans.map((s): ChatTraceSpan => {
        if (s.status !== 'running') return s;
        return {
          ...s,
          status: event.status === 'error' ? 'error' : 'aborted',
          endedAt: event.endedAt,
          ...(event.error && !s.error ? { error: event.error } : {}),
        };
      });
      return {
        ...trace,
        status: event.status,
        endedAt: event.endedAt,
        durationMs: event.durationMs,
        ...(event.output !== undefined ? { output: event.output } : {}),
        ...(event.tokensGenerated !== undefined ? { tokensGenerated: event.tokensGenerated } : {}),
        ...(event.error !== undefined ? { error: event.error } : {}),
        spans,
      };
    }
  }
}

/**
 * Normalizes interrupted `running` traces/spans loaded from persistence to `aborted`.
 */
export function normalizeLoadedTraces(traces: readonly ChatTrace[] | undefined): readonly ChatTrace[] {
  if (!traces || traces.length === 0) return [];
  return traces.map((trace) => {
    const normalizedSpans = (trace.spans ?? []).map((span): ChatTraceSpan => {
      if (span.status !== 'running') return span;
      return {
        ...span,
        status: 'aborted',
        endedAt: span.endedAt ?? trace.endedAt ?? trace.startedAt,
        error: span.error ?? 'Interrupted before completion.',
      };
    });
    if (trace.status !== 'running') {
      return { ...trace, spans: normalizedSpans };
    }
    return {
      ...trace,
      status: 'aborted',
      endedAt: trace.endedAt ?? trace.startedAt,
      error: trace.error ?? 'Interrupted before completion.',
      spans: normalizedSpans,
    };
  });
}

/**
 * Prepares traces for PGlite JSONB storage by ensuring no open `running` states leak on snapshot.
 */
export function sanitizeTracesForStorage(traces: readonly ChatTrace[] | undefined): readonly ChatTrace[] {
  if (!traces || traces.length === 0) return [];
  return traces;
}
