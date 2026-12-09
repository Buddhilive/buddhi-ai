import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID } from '@angular/core';
import type { LanguageModelUsage } from '../../components/ui/context';
import { ModelEngineCoordinatorService } from '../../services/ai-engines/model-engine-coordinator.service';
import type { SummarizerApiLike } from '../../services/model-management.types';
import type { ChatMessage, ChatThread } from './chat.models';

export const MAX_CONTEXT_TOKENS = 8000;
export const COMPACTION_TRIGGER_RATIO = 0.8;
export const COMPACTION_TRIGGER_TOKENS = Math.floor(MAX_CONTEXT_TOKENS * COMPACTION_TRIGGER_RATIO);
export const RECENT_MESSAGES_TO_KEEP = 4;
export const MAX_RETAINED_TAIL_TOKENS = 2500;
export const MAX_SUMMARIZE_CHUNK_TOKENS = 1500;

const COMPACTION_SYSTEM_PROMPT =
  'Summarize the following conversation history concisely, preserving key facts, decisions, user preferences, code symbols, file paths, and open questions so the conversation can continue seamlessly.';

export interface EffectiveContextUsage extends LanguageModelUsage {
  readonly totalTokens: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
}

export interface CompactionResult {
  readonly compactedSummary: string;
  readonly compactedUpToMessageId: string;
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

export function extractChatMessageText(msg: ChatMessage): string {
  if (msg.isError) return '';
  if (msg.role === 'user') {
    const content = msg.content?.trim() ?? '';
    const attachmentNotes =
      msg.attachments?.map((att) => `[Attached file: ${att.filename}]`).join(' ') ?? '';
    return [attachmentNotes, content].filter(Boolean).join('\n').trim();
  }
  const activeIndex = msg.activeBranchIndex ?? 0;
  const branch = msg.branches?.[activeIndex] ?? msg.branches?.[0];
  return (branch?.content?.trim() || msg.content?.trim() || '').trim();
}

function getGlobalSummarizerApi(): SummarizerApiLike | null {
  const g = globalThis as {
    Summarizer?: SummarizerApiLike;
    ai?: { summarizer?: SummarizerApiLike };
  };
  return g.Summarizer ?? g.ai?.summarizer ?? null;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function isQuotaExceededError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'QuotaExceededError';
}

function splitTextByTokenBudget(text: string, maxTokens: number): string[] {
  if (estimateTokens(text) <= maxTokens) {
    return [text];
  }
  const maxChars = Math.max(400, maxTokens * 4);
  const chunks: string[] = [];
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(text.length, offset + maxChars);
    if (end < text.length) {
      const newlineIdx = text.lastIndexOf('\n', end);
      const spaceIdx = text.lastIndexOf(' ', end);
      const breakIdx = Math.max(newlineIdx, spaceIdx);
      if (breakIdx > offset + Math.floor(maxChars * 0.5)) {
        end = breakIdx + 1;
      }
    }
    const slice = text.slice(offset, end).trim();
    if (slice) {
      chunks.push(slice);
    }
    offset = end;
  }
  return chunks;
}

@Injectable({ providedIn: 'root' })
export class ChatCompactionService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly coordinator = inject(ModelEngineCoordinatorService);

  computeEffectiveContextTokens(thread: ChatThread): EffectiveContextUsage {
    const { priorSummary, uncompactedMessages } = this.resolveCompactionSlice(thread);
    const cachedInputTokens = priorSummary ? estimateTokens(priorSummary) : 0;
    let inputTokens = cachedInputTokens;
    let outputTokens = 0;

    for (const msg of uncompactedMessages) {
      const text = extractChatMessageText(msg);
      if (!text) continue;
      const tokens = estimateTokens(text);
      if (msg.role === 'user') {
        inputTokens += tokens;
      } else {
        outputTokens += tokens;
      }
    }

    return {
      totalTokens: inputTokens + outputTokens,
      inputTokens,
      outputTokens,
      cachedInputTokens,
    };
  }

  needsCompaction(thread: ChatThread, extraPromptText = ''): boolean {
    const current = this.computeEffectiveContextTokens(thread).totalTokens;
    const extra = extraPromptText ? estimateTokens(extraPromptText) : 0;
    return current + extra >= COMPACTION_TRIGGER_TOKENS;
  }

  async compactThread(
    thread: ChatThread,
    activeModelId: string | null,
    signal?: AbortSignal,
  ): Promise<CompactionResult | null> {
    if (!this.isBrowser) return null;

    const { priorSummary, uncompactedMessages } = this.resolveCompactionSlice(thread);
    const validMessages = uncompactedMessages.filter((m) => extractChatMessageText(m).length > 0);
    if (validMessages.length === 0) return null;

    // Keep at most RECENT_MESSAGES_TO_KEEP recent messages, bounded by MAX_RETAINED_TAIL_TOKENS
    // so post-compaction context always drops well below MAX_CONTEXT_TOKENS.
    let keepCount = 0;
    let tailTokens = 0;
    for (let i = validMessages.length - 1; i >= 0 && keepCount < RECENT_MESSAGES_TO_KEEP; i -= 1) {
      const msgTokens = estimateTokens(extractChatMessageText(validMessages[i]));
      if (tailTokens + msgTokens > MAX_RETAINED_TAIL_TOKENS) {
        break;
      }
      tailTokens += msgTokens;
      keepCount += 1;
    }

    const olderMessages =
      keepCount > 0 ? validMessages.slice(0, validMessages.length - keepCount) : validMessages;

    if (olderMessages.length === 0) return null;

    const compactedUpToMessageId = olderMessages[olderMessages.length - 1].id;
    const entryBudgetTokens = Math.max(600, MAX_SUMMARIZE_CHUNK_TOKENS - 400);
    const entries: string[] = [];
    for (const msg of olderMessages) {
      const speaker = msg.role === 'user' ? 'User' : 'Assistant';
      const formatted = `${speaker}: ${extractChatMessageText(msg)}`;
      entries.push(...splitTextByTokenBudget(formatted, entryBudgetTokens));
    }

    let runningSummary = priorSummary ?? '';
    let idx = 0;
    while (idx < entries.length) {
      const prefix = runningSummary ? `Previous conversation summary:\n${runningSummary}` : '';
      const prefixTokens = prefix ? estimateTokens(prefix) : 0;
      const chunkParts: string[] = [];
      let chunkTokens = prefixTokens;

      while (idx < entries.length) {
        const entry = entries[idx];
        const entryTokens = estimateTokens(entry);
        if (chunkParts.length > 0 && chunkTokens + entryTokens > MAX_SUMMARIZE_CHUNK_TOKENS) {
          break;
        }
        chunkParts.push(entry);
        chunkTokens += entryTokens;
        idx += 1;
      }

      const transcript = [prefix, ...chunkParts].filter(Boolean).join('\n\n');
      const nextSummary = await this.summarizeTranscript(transcript, activeModelId, signal);
      if (!nextSummary) return null;
      runningSummary = nextSummary;
    }

    if (!runningSummary) return null;

    return {
      compactedSummary: runningSummary,
      compactedUpToMessageId,
    };
  }

  private resolveCompactionSlice(thread: ChatThread): {
    readonly priorSummary: string | null;
    readonly uncompactedMessages: readonly ChatMessage[];
  } {
    const summary = thread.compactedSummary?.trim();
    const upToId = thread.compactedUpToMessageId;
    if (summary && upToId) {
      const idx = thread.messages.findIndex((m) => m.id === upToId);
      if (idx >= 0) {
        return {
          priorSummary: summary,
          uncompactedMessages: thread.messages.slice(idx + 1),
        };
      }
    }
    return {
      priorSummary: null,
      uncompactedMessages: thread.messages,
    };
  }

  private async summarizeTranscript(
    transcript: string,
    activeModelId: string | null,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const summarizerApi = getGlobalSummarizerApi();

    if (summarizerApi) {
      try {
        const availability = await summarizerApi.availability();
        if (availability === 'available') {
          const result = await this.summarizeWithBrowserApi(summarizerApi, transcript, signal);
          if (result) {
            return result;
          }
        }
      } catch (err) {
        if (isAbortError(err) && signal?.aborted) throw err;
        console.warn('[ChatCompaction] Summarizer API failed, falling back to active LLM:', err);
      }
    }

    const fallbackModelId = activeModelId?.trim();
    if (!fallbackModelId) {
      return null;
    }

    return this.summarizeWithFallbackModel(fallbackModelId, transcript, signal);
  }

  private async summarizeWithBrowserApi(
    summarizerApi: SummarizerApiLike,
    transcript: string,
    signal?: AbortSignal,
    depth = 0,
  ): Promise<string | null> {
    const session = await summarizerApi.create({ signal });
    try {
      const result = (await session.summarize?.(transcript))?.trim();
      return result || null;
    } catch (err) {
      if (isAbortError(err) && signal?.aborted) throw err;
      if (isQuotaExceededError(err) && transcript.length > 1200 && depth < 3) {
        const halfTokens = Math.max(400, Math.floor(estimateTokens(transcript) / 2));
        const halves = splitTextByTokenBudget(transcript, halfTokens);
        if (halves.length > 1) {
          let running = '';
          for (const part of halves) {
            const input = running ? `Previous summary:\n${running}\n\n${part}` : part;
            const next = await this.summarizeWithBrowserApi(summarizerApi, input, signal, depth + 1);
            if (!next) return null;
            running = next;
          }
          return running || null;
        }
      }
      throw err;
    } finally {
      session.destroy?.();
    }
  }

  private async summarizeWithFallbackModel(
    modelId: string,
    transcript: string,
    signal?: AbortSignal,
    depth = 0,
  ): Promise<string | null> {
    const engine = await this.coordinator.ensureEngineReady(modelId, signal);
    try {
      const response = await engine.chat.completion(
        {
          model: modelId,
          messages: [
            { role: 'system', content: COMPACTION_SYSTEM_PROMPT },
            { role: 'user', content: transcript },
          ],
          temperature: 0.2,
          max_tokens: 1024,
        },
        { signal },
      );
      const content = response.choices[0]?.message?.content?.trim();
      return content || null;
    } catch (err) {
      if (isAbortError(err) && signal?.aborted) throw err;
      if (isQuotaExceededError(err) && transcript.length > 1200 && depth < 3) {
        const halfTokens = Math.max(400, Math.floor(estimateTokens(transcript) / 2));
        const halves = splitTextByTokenBudget(transcript, halfTokens);
        if (halves.length > 1) {
          let running = '';
          for (const part of halves) {
            const input = running ? `Previous summary:\n${running}\n\n${part}` : part;
            const next = await this.summarizeWithFallbackModel(modelId, input, signal, depth + 1);
            if (!next) return null;
            running = next;
          }
          return running || null;
        }
      }
      throw err;
    }
  }
}
