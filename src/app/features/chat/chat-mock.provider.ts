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

    const reasoningWords = payload.reasoning.split(/(\s+)/);
    const contentWords = payload.content.split(/(\s+)/);
    let rIdx = 0;
    let cIdx = 0;
    const startedAt = Date.now();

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
      cancelled = true;
      if (activeTimer !== null) {
        clearTimeout(activeTimer);
        activeTimer = null;
      }
    };
  }
}
