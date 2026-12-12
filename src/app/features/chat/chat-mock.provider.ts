import { Injectable } from '@angular/core';
import { buildSimulatedResponse } from './chat.data';
import type {
  ChatResponseCallbacks,
  ChatResponseProvider,
  ChatResponseRequest,
} from './chat.models';

@Injectable({ providedIn: 'root' })
export class ChatMockProvider implements ChatResponseProvider {
  streamResponse(request: ChatResponseRequest, callbacks: ChatResponseCallbacks): () => void {
    let activeTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const payload = buildSimulatedResponse({
      prompt: request.prompt,
      modelName: request.model.name,
      webSearch: request.webSearch ?? request.reasoningEnabled,
      attachmentNames: request.attachmentNames,
      variantIndex: request.variantIndex,
    });

    callbacks.onStatusChange('submitted');
    const startedAt = Date.now();
    const promptSpanId = `${request.branchId}-prompt`;
    const genSpanId = `${request.branchId}-generation`;
    callbacks.onTraceEvent?.({
      type: 'span-start',
      span: {
        id: promptSpanId,
        kind: 'prompt',
        name: 'Prompt Assembly',
        status: 'running',
        startedAt: new Date(startedAt).toISOString(),
        input: { prompt: request.prompt, model: request.model.id },
      },
    });
    callbacks.onTraceEvent?.({
      type: 'span-end',
      spanId: promptSpanId,
      status: 'success',
      endedAt: new Date(startedAt).toISOString(),
      durationMs: 1,
      output: { prompt: request.prompt },
    });
    callbacks.onTraceEvent?.({
      type: 'span-start',
      span: {
        id: genSpanId,
        kind: 'generation',
        name: 'LLM Generation',
        status: 'running',
        startedAt: new Date(startedAt).toISOString(),
        input: { model: request.model.id, reasoningEnabled: request.reasoningEnabled },
      },
    });

    const reasoningWords = payload.reasoning.split(/(\s+)/);
    const contentWords = payload.content.split(/(\s+)/);
    let rIdx = 0;
    let cIdx = 0;

    const stepReasoning = () => {
      if (cancelled) return;
      callbacks.onStatusChange('streaming');
      if (rIdx < reasoningWords.length) {
        const chunk = reasoningWords.slice(rIdx, rIdx + 3).join('');
        rIdx += 3;
        callbacks.onPatchBranch((b) => ({
          ...b,
          reasoning: (b.reasoning ?? '') + chunk,
          isReasoningStreaming: true,
        }));
        activeTimer = setTimeout(stepReasoning, 32);
        return;
      }

      const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      callbacks.onPatchBranch((b) => ({
        ...b,
        isReasoningStreaming: false,
        reasoningDuration: elapsed,
        sources: payload.sources,
      }));
      activeTimer = setTimeout(stepContent, 140);
    };

    const stepContent = () => {
      if (cancelled) return;
      if (cIdx < contentWords.length) {
        const chunk = contentWords.slice(cIdx, cIdx + 4).join('');
        cIdx += 4;
        callbacks.onPatchBranch((b) => ({
          ...b,
          content: b.content + chunk,
          isStreaming: true,
        }));
        activeTimer = setTimeout(stepContent, 26);
        return;
      }

      const durationMs = Math.max(1, Date.now() - startedAt);
      callbacks.onTraceEvent?.({
        type: 'span-end',
        spanId: genSpanId,
        status: 'success',
        endedAt: new Date().toISOString(),
        durationMs,
        output: { content: payload.content, reasoning: payload.reasoning },
      });
      callbacks.onTraceEvent?.({
        type: 'trace-finish',
        status: 'success',
        endedAt: new Date().toISOString(),
        durationMs,
        output: { content: payload.content },
      });
      callbacks.onPatchBranch((b) => ({
        ...b,
        isStreaming: false,
      }));
      callbacks.onStatusChange('ready');
      callbacks.onComplete();
      activeTimer = null;
    };

    activeTimer = setTimeout(stepReasoning, 220);

    return () => {
      if (!cancelled) {
        cancelled = true;
        callbacks.onTraceEvent?.({
          type: 'trace-finish',
          status: 'aborted',
          endedAt: new Date().toISOString(),
          durationMs: Math.max(1, Date.now() - startedAt),
        });
      }
      if (activeTimer !== null) {
        clearTimeout(activeTimer);
        activeTimer = null;
      }
    };
  }
}
