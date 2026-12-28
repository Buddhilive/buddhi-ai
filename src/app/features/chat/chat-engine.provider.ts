import { inject, Injectable } from '@angular/core';
import type {
  EngineTool,
  OpenAiChatCompletionChunk,
  OpenAiChatCompletionRequest,
  OpenAiChatMessage,
  OpenAiContentPart,
} from '../../services/ai-engines/ai-engine.types';
import {
  formatOpenAlexAuthorsSummary,
  formatOpenAlexContextBlock,
  OpenAlexSearchService,
} from '../../services/search/openalex-search.service';
import type { OpenAlexWork } from '../../services/search/openalex.types';
import { ModelEngineCoordinatorService } from '../../services/ai-engines/model-engine-coordinator.service';
import {
  buildTwoPassPolishPrompt,
  createStreamSanitizer,
  sanitizeAssistantOutput,
} from '../../services/ai-persona';
import { KnowledgeBaseService } from '../../services/rag/knowledge-base.service';
import { MemGptOrchestratorService } from '../../services/memory/memgpt-orchestrator.service';
import { Mem0ConsolidatorService } from '../../services/memory/mem0-consolidator.service';
import { SettingsService } from '../../services/settings.service';
import { LitLlmPipelineService } from '../../services/research/litllm-pipeline.service';
import type { RetrievedContext } from '../../services/rag/knowledge-base.types';
import type {
  ChatAttachmentItem,
  ChatMessage,
  ChatResponseCallbacks,
  ChatResponseProvider,
  ChatResponseRequest,
  ChatSourceLink,
  ChatThoughtStep,
  ChatTraceSpan,
} from './chat.models';

function upsertThoughtStep(
  steps: readonly ChatThoughtStep[] | undefined,
  nextStep: ChatThoughtStep,
): readonly ChatThoughtStep[] {
  const existing = steps ?? [];
  const idx = existing.findIndex((s) => s.id === nextStep.id);
  if (idx < 0) {
    return [...existing, nextStep];
  }
  return existing.map((s, i) => (i === idx ? nextStep : s));
}

function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

function toOpenAiUserContent(
  prompt: string,
  attachments: readonly ChatAttachmentItem[] | undefined,
): string | readonly OpenAiContentPart[] {
  if (!attachments || attachments.length === 0) {
    return prompt;
  }

  const parts: OpenAiContentPart[] = [];
  const otherNotes: string[] = [];

  for (const att of attachments) {
    if (att.mediaType.startsWith('image/') && att.url) {
      parts.push({ type: 'image_url', image_url: { url: att.url, detail: 'auto' } });
    } else if (att.mediaType.startsWith('audio/') && att.url?.startsWith('data:')) {
      const commaIdx = att.url.indexOf(',');
      const base64 = commaIdx >= 0 ? att.url.slice(commaIdx + 1) : '';
      const format = att.mediaType.split('/')[1] || 'wav';
      if (base64) {
        parts.push({ type: 'input_audio', input_audio: { data: base64, format } });
      }
    } else {
      otherNotes.push(`[Attached file: ${att.filename} (${att.mediaType || 'unknown'})]`);
    }
  }

  const textBody = otherNotes.length > 0 ? `${otherNotes.join('\n')}\n\n${prompt}` : prompt;
  if (parts.length === 0) {
    return textBody;
  }

  return [{ type: 'text', text: textBody }, ...parts];
}

function buildConversationMessages(request: ChatResponseRequest): OpenAiChatMessage[] {
  const messages: OpenAiChatMessage[] = [];
  const fullHistory: readonly ChatMessage[] = request.history ?? [];

  let historyToSend = fullHistory;
  const summary = request.compactedSummary?.trim();
  const upToId = request.compactedUpToMessageId;

  if (summary && upToId) {
    const compactedIdx = fullHistory.findIndex((m) => m.id === upToId);
    if (compactedIdx >= 0) {
      messages.push({
        role: 'user',
        content: `Previous conversation summary:\n${summary}`,
      });
      historyToSend = fullHistory.slice(compactedIdx + 1);
    }
  }

  for (const msg of historyToSend) {
    if (msg.isError) continue;
    if (msg.role === 'user') {
      const content = msg.content?.trim() ?? '';
      if (!content && (!msg.attachments || msg.attachments.length === 0)) continue;
      messages.push({
        role: 'user',
        content: toOpenAiUserContent(content, msg.attachments),
      });
    } else if (msg.role === 'assistant') {
      const activeIndex = msg.activeBranchIndex ?? 0;
      const branch = msg.branches?.[activeIndex] ?? msg.branches?.[0];
      const text = branch?.content?.trim() || msg.content?.trim() || '';
      if (!text) continue;
      messages.push({
        role: 'assistant',
        content: text,
      });
    }
  }

  messages.push({
    role: 'user',
    content: toOpenAiUserContent(request.prompt, request.attachments),
  });

  return messages;
}

const MAX_RAG_CONTEXT_TOKENS = 2500;

export function buildKnowledgeBaseSourceUrl(ctx: {
  readonly citationIndex: number;
  readonly documentId?: string;
  readonly headingPath?: string;
  readonly pageNumber?: number;
}): string {
  const docId = ctx.documentId?.trim();
  if (!docId) {
    return `#citation-${ctx.citationIndex}`;
  }
  const params = new URLSearchParams();
  params.set('doc', docId);
  if (ctx.pageNumber != null && Number.isFinite(ctx.pageNumber) && ctx.pageNumber > 0) {
    params.set('page', String(ctx.pageNumber));
  }
  const section = ctx.headingPath?.trim() || 'Document Body';
  params.set('section', section);
  return `/app/knowledge-base?${params.toString()}`;
}

const GROUNDED_SYSTEM_INSTRUCTION =
  'Answer exclusively using the provided context blocks. Cite the source heading/page. If the answer is not in the context, say so.';

function buildRagSystemMessage(contexts: readonly RetrievedContext[]): {
  readonly systemMessage: OpenAiChatMessage;
  readonly usedContexts: readonly RetrievedContext[];
} {
  const usedContexts: RetrievedContext[] = [];
  const blocks: string[] = [];
  let usedTokens = estimateTokens(GROUNDED_SYSTEM_INSTRUCTION) + 20;

  for (const ctx of contexts) {
    const heading = ctx.headingPath || 'Document Body';
    const block = `[${ctx.citationIndex}] Document: ${ctx.documentTitle} | Heading: ${heading} | Page: ${ctx.pageNumber}\n${ctx.parentContent}`;
    const blockTokens = estimateTokens(block);
    if (usedContexts.length > 0 && usedTokens + blockTokens > MAX_RAG_CONTEXT_TOKENS) {
      break;
    }
    usedContexts.push(ctx);
    blocks.push(block);
    usedTokens += blockTokens;
  }

  return {
    systemMessage: {
      role: 'system',
      content: `${GROUNDED_SYSTEM_INSTRUCTION}\n\nContext Blocks:\n${blocks.join('\n\n---\n\n')}`,
    },
    usedContexts,
  };
}

function formatUserError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

function openAlexWorkToSourceLink(work: OpenAlexWork): ChatSourceLink {
  return {
    title: work.title,
    href: work.url,
    citationType: 'openalex',
    citationKey: work.citationKey,
    authors: formatOpenAlexAuthorsSummary(work.authors),
    year: work.year,
    venue: work.venue,
    citedByCount: work.citedByCount,
    snippet: work.abstract || undefined,
  };
}

const OPENALEX_GROUNDING_INSTRUCTION =
  'When using information from OpenAlex research results, ALWAYS cite sources inline using the exact author-year key in parentheses, e.g. (Smith et al., 2023) or grouped (Smith et al., 2023; Jones, 2024). Do not invent papers or citations not present in the results.';

const MAX_OPENALEX_CALLS_PER_TURN = 2;
const MAX_OPENALEX_CONTEXT_TOKENS = 2000;

@Injectable({ providedIn: 'root' })
export class ChatEngineProvider implements ChatResponseProvider {
  private readonly coordinator = inject(ModelEngineCoordinatorService);
  private readonly knowledgeBase = inject(KnowledgeBaseService);
  private readonly openAlexSearch = inject(OpenAlexSearchService);
  private readonly memGpt = inject(MemGptOrchestratorService);
  private readonly mem0Consolidator = inject(Mem0ConsolidatorService);
  private readonly settings = inject(SettingsService);
  private readonly litLlmPipeline = inject(LitLlmPipelineService);

  streamResponse(request: ChatResponseRequest, callbacks: ChatResponseCallbacks): () => void {
    if (request.mode === 'research') {
      this.mem0Consolidator.abortIfRunning();
      return this.litLlmPipeline.runTurn(request, callbacks);
    }

    const controller = new AbortController();

    void this.executeStream(request, callbacks, controller.signal);

    return () => {
      controller.abort();
    };
  }

  private async executeStream(
    request: ChatResponseRequest,
    callbacks: ChatResponseCallbacks,
    signal: AbortSignal,
  ): Promise<void> {
    // Active chat turns always preempt background Mem0g consolidation.
    this.mem0Consolidator.abortIfRunning();
    const requestStartMs = performance.now();
    let reasoningStartMs: number | null = null;
    let reasoningEndMs: number | null = null;
    let hasEmittedChunk = false;
    let fullReasoning = '';
    let fullContent = '';
    let activeSpanId: string | null = null;
    let activeSpanStartMs = requestStartMs;

    const emitSpanStart = (span: ChatTraceSpan) => {
      activeSpanId = span.id;
      activeSpanStartMs = performance.now();
      callbacks.onTraceEvent?.({ type: 'span-start', span });
    };

    const emitSpanEnd = (
      spanId: string,
      status: ChatTraceSpan['status'],
      extra?: {
        readonly output?: unknown;
        readonly metadata?: Readonly<Record<string, unknown>>;
        readonly error?: string;
      },
    ) => {
      const durationMs = Math.max(1, Math.round(performance.now() - activeSpanStartMs));
      if (activeSpanId === spanId) {
        activeSpanId = null;
      }
      callbacks.onTraceEvent?.({
        type: 'span-end',
        spanId,
        status,
        endedAt: new Date().toISOString(),
        durationMs,
        ...(extra?.output !== undefined ? { output: extra.output } : {}),
        ...(extra?.metadata !== undefined ? { metadata: extra.metadata } : {}),
        ...(extra?.error !== undefined ? { error: extra.error } : {}),
      });
    };

    callbacks.onStatusChange('submitted');
    callbacks.onPatchBranch((b) => ({
      ...b,
      isPending: true,
      steps: upsertThoughtStep(b.steps, {
        id: 'init',
        kind: 'init',
        label: 'Initializing model engine',
        status: 'active',
      }),
    }));

    emitSpanStart({
      id: `${request.branchId}-init`,
      kind: 'init',
      name: 'Engine Initialization',
      status: 'running',
      startedAt: new Date().toISOString(),
      input: { modelId: request.model.id, engineKind: request.model.engineKind ?? 'unknown' },
    });

    try {
      const engine = await this.coordinator.ensureEngineReady(request.model.id, signal);
      if (signal.aborted) {
        callbacks.onTraceEvent?.({
          type: 'trace-finish',
          status: 'aborted',
          endedAt: new Date().toISOString(),
          durationMs: Math.max(1, Math.round(performance.now() - requestStartMs)),
        });
        return;
      }

      emitSpanEnd(`${request.branchId}-init`, 'success', {
        output: { ready: true, modelId: request.model.id },
      });

      callbacks.onPatchBranch((b) => ({
        ...b,
        steps: upsertThoughtStep(b.steps, {
          id: 'init',
          kind: 'init',
          label: 'Model engine ready',
          status: 'complete',
        }),
      }));

      const messages = buildConversationMessages(request);
      const persona = this.settings.persona();
      const humanizer = this.settings.humanizer();
      const humanizerActive = humanizer.enabled && humanizer.level !== 'off';

      let topKbSimilarity: number | null = null;
      let kbMatchCount = 0;

      if (request.ragEnabled) {
        const embeddingAvailable = this.knowledgeBase.isEmbeddingModelAvailable?.() ?? true;
        if (!embeddingAvailable) {
          emitSpanStart({
            id: `${request.branchId}-rag`,
            kind: 'rag',
            name: 'RAG Retrieval',
            status: 'running',
            startedAt: new Date().toISOString(),
            input: { query: request.prompt },
          });
          emitSpanEnd(`${request.branchId}-rag`, 'skipped', {
            metadata: { reason: 'Embedding model is not downloaded.' },
          });
          callbacks.onPatchBranch((b) => ({
            ...b,
            steps: upsertThoughtStep(b.steps, {
              id: 'rag',
              kind: 'rag',
              label: 'Skipped Knowledge Base',
              description: 'Embedding model is not downloaded.',
              status: 'complete',
            }),
          }));
        } else {
          emitSpanStart({
            id: `${request.branchId}-rag`,
            kind: 'rag',
            name: 'RAG Retrieval',
            status: 'running',
            startedAt: new Date().toISOString(),
            input: { query: request.prompt, topK: 4 },
          });
          callbacks.onPatchBranch((b) => ({
            ...b,
            steps: upsertThoughtStep(b.steps, {
              id: 'rag',
              kind: 'rag',
              label: 'Searching Knowledge Base',
              status: 'active',
            }),
          }));

          const retrieved = await this.knowledgeBase.hybridSearch(request.prompt, 4, {
            silent: true,
          });
          if (signal.aborted) {
            callbacks.onTraceEvent?.({
              type: 'trace-finish',
              status: 'aborted',
              endedAt: new Date().toISOString(),
              durationMs: Math.max(1, Math.round(performance.now() - requestStartMs)),
            });
            return;
          }

          if (retrieved.length > 0) {
            kbMatchCount = retrieved.length;
            topKbSimilarity = Math.max(
              ...retrieved.map((ctx) =>
                typeof ctx.cosineSimilarity === 'number' && Number.isFinite(ctx.cosineSimilarity)
                  ? ctx.cosineSimilarity
                  : 0,
              ),
            );
            const { systemMessage, usedContexts } = buildRagSystemMessage(retrieved);
            messages.unshift(systemMessage);
            emitSpanEnd(`${request.branchId}-rag`, 'success', {
              output: {
                passages: usedContexts.map((ctx) => ({
                  citationIndex: ctx.citationIndex,
                  documentId: ctx.documentId,
                  documentTitle: ctx.documentTitle,
                  headingPath: ctx.headingPath || 'Document Body',
                  pageNumber: ctx.pageNumber,
                  score: ctx.rrfScore,
                  snippet: ctx.matchedExcerpt,
                })),
              },
              metadata: {
                retrievedCount: retrieved.length,
                usedCount: usedContexts.length,
                maxRagContextTokens: MAX_RAG_CONTEXT_TOKENS,
              },
            });
            callbacks.onPatchBranch((b) => ({
              ...b,
              steps: upsertThoughtStep(b.steps, {
                id: 'rag',
                kind: 'rag',
                label: 'Searched Knowledge Base',
                description: `Retrieved ${usedContexts.length} grounded ${usedContexts.length === 1 ? 'passage' : 'passages'}`,
                status: 'complete',
                searchResults: usedContexts.map((ctx) =>
                  ctx.pageNumber
                    ? `${ctx.documentTitle} (p. ${ctx.pageNumber})`
                    : ctx.documentTitle,
                ),
              }),
              sources: usedContexts.map((ctx) => ({
                title: ctx.documentTitle,
                href: buildKnowledgeBaseSourceUrl(ctx),
                citationIndex: ctx.citationIndex,
                citationType: 'kb' as const,
                documentId: ctx.documentId,
                sectionTitle: ctx.headingPath || 'Document Body',
                pageNumber: ctx.pageNumber,
                snippet: ctx.matchedExcerpt,
                score: ctx.cosineSimilarity ?? ctx.rrfScore,
              })),
            }));
          } else {
            emitSpanEnd(`${request.branchId}-rag`, 'success', {
              output: { passages: [] },
              metadata: { retrievedCount: 0, usedCount: 0 },
            });
            callbacks.onPatchBranch((b) => ({
              ...b,
              steps: upsertThoughtStep(b.steps, {
                id: 'rag',
                kind: 'rag',
                label: 'Searched Knowledge Base',
                description: 'No matching Knowledge Base passages found.',
                status: 'complete',
              }),
            }));
          }
        }
      }

      const searchEnabled = request.webSearch === true;
      const kbThreshold = this.settings.kbSimilarityThreshold();
      const collectedOpenAlexWorks: OpenAlexWork[] = [];
      let openAlexCallCount = 0;

      const executeOpenAlexSearch = async (
        query: string,
        mode: 'forced' | 'tool',
        reason?: string,
      ): Promise<{
        readonly ok: boolean;
        readonly works: readonly OpenAlexWork[];
        readonly rateLimited: boolean;
        readonly error?: string;
      }> => {
        if (openAlexCallCount >= MAX_OPENALEX_CALLS_PER_TURN) {
          return {
            ok: false,
            works: [],
            rateLimited: false,
            error: 'Maximum OpenAlex search calls reached for this turn.',
          };
        }
        openAlexCallCount += 1;
        const callIndex = openAlexCallCount;
        const stepId = `search-${callIndex}`;
        const spanId = `${request.branchId}-search-${callIndex}`;
        const stepLabel =
          mode === 'forced'
            ? `Searching OpenAlex: ${query}`
            : `Tool search (OpenAlex): ${query}`;

        emitSpanStart({
          id: spanId,
          kind: 'search',
          name: mode === 'forced' ? 'OpenAlex Search (Forced)' : 'OpenAlex Search (Tool)',
          status: 'running',
          startedAt: new Date().toISOString(),
          input: { query, mode, reason, callIndex },
        });
        callbacks.onPatchBranch((b) => ({
          ...b,
          steps: upsertThoughtStep(b.steps, {
            id: stepId,
            kind: 'search',
            label: stepLabel,
            ...(reason ? { description: reason } : {}),
            status: 'active',
          }),
        }));

        const result = await this.openAlexSearch.search(query, {
          perPage: 5,
          signal,
          existingKeys: collectedOpenAlexWorks,
        });

        if (result.works.length > 0) {
          collectedOpenAlexWorks.push(...result.works);
          const newLinks = result.works.map(openAlexWorkToSourceLink);
          callbacks.onPatchBranch((b) => ({
            ...b,
            steps: upsertThoughtStep(b.steps, {
              id: stepId,
              kind: 'search',
              label: `Searched OpenAlex: ${query}`,
              description: `Found ${result.works.length} research ${result.works.length === 1 ? 'paper' : 'papers'}${reason ? ` (${reason})` : ''}`,
              status: 'complete',
              searchResults: result.works.map((w) => `(${w.citationKey}) ${w.title}`),
            }),
            sources: [...b.sources, ...newLinks],
          }));
          emitSpanEnd(spanId, 'success', {
            output: {
              count: result.works.length,
              works: result.works.map((w) => ({
                citationKey: w.citationKey,
                title: w.title,
                year: w.year,
                url: w.url,
              })),
            },
            metadata: { mode, reason },
          });
          return { ok: true, works: result.works, rateLimited: false };
        }

        const failureNote = result.rateLimited
          ? 'Rate limited (429). Add a free OpenAlex API key in Settings.'
          : result.error
            ? `Search unavailable: ${result.error}`
            : 'No matching OpenAlex papers found.';
        callbacks.onPatchBranch((b) => ({
          ...b,
          steps: upsertThoughtStep(b.steps, {
            id: stepId,
            kind: 'search',
            label: `Searched OpenAlex: ${query}`,
            description: failureNote,
            status: 'complete',
          }),
        }));
        emitSpanEnd(spanId, result.error ? 'error' : 'success', {
          output: { count: 0 },
          ...(result.error ? { error: result.error } : {}),
          metadata: { mode, reason, rateLimited: result.rateLimited },
        });
        return {
          ok: false,
          works: [],
          rateLimited: result.rateLimited,
          error: result.error,
        };
      };

      const shouldForceSearch =
        searchEnabled &&
        (!request.ragEnabled ||
          kbMatchCount === 0 ||
          (topKbSimilarity !== null && topKbSimilarity < kbThreshold));

      if (shouldForceSearch) {
        const forceReason = !request.ragEnabled
          ? 'Knowledge Base disabled'
          : kbMatchCount === 0
            ? 'no Knowledge Base matches'
            : `low KB similarity ${(topKbSimilarity ?? 0).toFixed(2)} < ${kbThreshold.toFixed(2)}`;
        const forced = await executeOpenAlexSearch(request.prompt, 'forced', forceReason);
        if (signal.aborted) {
          callbacks.onTraceEvent?.({
            type: 'trace-finish',
            status: 'aborted',
            endedAt: new Date().toISOString(),
            durationMs: Math.max(1, Math.round(performance.now() - requestStartMs)),
          });
          return;
        }
        if (forced.works.length > 0) {
          const budget = request.ragEnabled && kbMatchCount > 0 ? 1500 : MAX_OPENALEX_CONTEXT_TOKENS;
          const { text } = formatOpenAlexContextBlock(forced.works, budget);
          messages.unshift({
            role: 'system',
            content: `${OPENALEX_GROUNDING_INSTRUCTION}\n\nOpenAlex Research Results:\n${text}`,
          });
        }
      }

      const remainingToolCalls = Math.max(0, MAX_OPENALEX_CALLS_PER_TURN - openAlexCallCount);
      const searchTools: readonly EngineTool[] | undefined =
        searchEnabled && remainingToolCalls > 0
          ? [
              {
                name: 'search_openalex',
                description:
                  'Search OpenAlex for scholarly research papers, authors, publication years, DOIs, and abstracts.',
                parameters: {
                  type: 'object',
                  properties: {
                    query: {
                      type: 'string',
                      description: 'Concise academic search query keywords.',
                    },
                  },
                  required: ['query'],
                },
                execute: async (args) => {
                  const rawQuery = typeof args['query'] === 'string' ? args['query'].trim() : '';
                  const q = rawQuery || request.prompt;
                  const res = await executeOpenAlexSearch(q, 'tool', 'model tool call');
                  if (!res.ok) {
                    return {
                      query: q,
                      count: 0,
                      message: res.error ?? 'No results found.',
                    };
                  }
                  const { text } = formatOpenAlexContextBlock(res.works, 1500);
                  return {
                    query: q,
                    count: res.works.length,
                    results: text,
                    instruction: OPENALEX_GROUNDING_INSTRUCTION,
                  };
                },
              },
            ]
          : undefined;

      let memGptBudget: unknown;
      let memGptMode: 'capable' | 'fallback' | null = null;
      let memGptNativeTools: readonly EngineTool[] = [];
      const memoryMode = this.settings.memGpt().mode ?? (this.settings.memGpt().enabled ? 'memgpt' : 'off');
      const memGptEnabled = memoryMode !== 'off';
      if (memGptEnabled) {
        try {
          const ragSystemText = messages
            .filter((m) => m.role === 'system')
            .map((m) => (typeof m.content === 'string' ? m.content : ''))
            .join('\n');
          const memCtx = await this.memGpt.prepareTurnContext({
            threadId: request.threadId,
            modelId: request.model.id,
            prompt: request.prompt,
            baseSystemPrompt: persona.identityStatement,
            summaryText: request.compactedSummary ?? '',
            ragText: ragSystemText,
            fifoMessages: request.history ?? [],
            useNativeTools: true,
            onTraceEvent: callbacks.onTraceEvent,
          });
          memGptBudget = memCtx.budget;
          memGptMode = memCtx.mode;
          if (memoryMode === 'memgpt' && memGptMode === 'capable') {
            memGptNativeTools = this.memGpt.buildNativeTools({
              threadId: request.threadId,
              onTraceEvent: callbacks.onTraceEvent,
            });
          }
          const memSystemParts = [memCtx.systemMemorySection, memCtx.retrievedMemoryText].filter(
            Boolean,
          );
          if (memSystemParts.length > 0) {
            messages.unshift({
              role: 'system',
              content: memSystemParts.join('\n\n'),
            });
          }
        } catch (memErr) {
          console.warn('[ChatEngineProvider] MemGPT pre-turn load failed:', memErr);
        }
      }

      emitSpanStart({
        id: `${request.branchId}-prompt`,
        kind: 'prompt',
        name: 'Prompt Assembly',
        status: 'running',
        startedAt: new Date().toISOString(),
        input: {
          messageCount: messages.length,
          hasCompactedSummary: Boolean(request.compactedSummary),
          ragEnabled: Boolean(request.ragEnabled),
          memGptEnabled,
          reasoningEnabled: request.reasoningEnabled,
        },
        ...(memGptBudget ? { metadata: { budget: memGptBudget } } : {}),
      });
      emitSpanEnd(`${request.branchId}-prompt`, 'success', {
        output: {
          messages: messages.map((m) => ({
            role: m.role,
            content:
              typeof m.content === 'string'
                ? m.content
                : m.content.map((p) => (p.type === 'text' ? p.text : `[${p.type}]`)).join('\n'),
          })),
        },
      });

      const combinedTools: readonly EngineTool[] = [
        ...(searchTools ?? []),
        ...memGptNativeTools,
      ];
      const maxCombinedToolCalls =
        remainingToolCalls +
        (memGptNativeTools.length > 0 ? Math.max(1, this.settings.memGpt().maxHeartbeats) : 0);

      const completionRequest: OpenAiChatCompletionRequest = {
        model: request.model.id,
        messages,
        stream: true,
        reasoning: { enabled: request.reasoningEnabled },
        ...(combinedTools.length > 0
          ? { tools: combinedTools, maxToolCalls: maxCombinedToolCalls }
          : {}),
      };

      emitSpanStart({
        id: `${request.branchId}-generation`,
        kind: 'generation',
        name: 'LLM Generation',
        status: 'running',
        startedAt: new Date().toISOString(),
        input: {
          model: request.model.id,
          reasoningEnabled: request.reasoningEnabled,
          messageCount: messages.length,
        },
      });

      const useTwoPassPolish = humanizerActive && humanizer.enableTwoPassPolish;
      const streamSanitizer = humanizerActive ? createStreamSanitizer() : null;
      let draftContent = '';

      if (useTwoPassPolish) {
        callbacks.onPatchBranch((b) => ({
          ...b,
          steps: upsertThoughtStep(b.steps, {
            id: 'polish',
            kind: 'reasoning',
            label: 'Drafting response',
            status: 'active',
          }),
        }));
      }

      const emitContentDelta = (rawDelta: string) => {
        const sanitizedDelta = streamSanitizer ? streamSanitizer.push(rawDelta) : rawDelta;
        if (!sanitizedDelta) return;
        if (!hasEmittedChunk) {
          hasEmittedChunk = true;
          callbacks.onStatusChange('streaming');
        }
        fullContent += sanitizedDelta;
        callbacks.onPatchBranch((b) => ({
          ...b,
          content: b.content + sanitizedDelta,
          isPending: false,
          isStreaming: true,
        }));
      };

      const onChunk = (chunk: OpenAiChatCompletionChunk) => {
        if (signal.aborted) return;

        const reasoningDelta = chunk.delta.reasoning ?? '';
        const contentDelta = chunk.delta.content ?? '';

        if (reasoningDelta) {
          reasoningStartMs ??= performance.now();
          fullReasoning += reasoningDelta;
          callbacks.onPatchBranch((b) => ({
            ...b,
            reasoning: (b.reasoning ?? '') + reasoningDelta,
            isReasoningStreaming: true,
            steps: upsertThoughtStep(b.steps, {
              id: 'reasoning',
              kind: 'reasoning',
              label: 'Reasoning',
              status: 'active',
              content: fullReasoning,
            }),
          }));
        }

        if (contentDelta) {
          let closedReasoningDuration: number | undefined;
          if (reasoningStartMs !== null && reasoningEndMs === null) {
            reasoningEndMs = performance.now();
            closedReasoningDuration = Math.max(
              1,
              Math.round((reasoningEndMs - reasoningStartMs) / 1000),
            );
          }
          if (closedReasoningDuration !== undefined) {
            callbacks.onPatchBranch((b) => ({
              ...b,
              isReasoningStreaming: false,
              reasoningDuration: closedReasoningDuration,
              steps: upsertThoughtStep(b.steps, {
                id: 'reasoning',
                kind: 'reasoning',
                label: 'Reasoning',
                description: `Thought for ${closedReasoningDuration}s`,
                status: 'complete',
                content: fullReasoning,
              }),
            }));
          }

          if (useTwoPassPolish) {
            draftContent += contentDelta;
          } else {
            emitContentDelta(contentDelta);
          }
        }
      };

      let response = engine.chat.completionStream
        ? await engine.chat.completionStream(completionRequest, { signal, onChunk })
        : await engine.chat.completion(completionRequest, { signal }).then((res) => {
            const msg = res.choices[0]?.message;
            if (msg?.reasoning || msg?.content) {
              onChunk({
                id: res.id,
                model: res.model,
                delta: {
                  ...(msg.reasoning ? { reasoning: msg.reasoning } : {}),
                  ...(msg.content ? { content: msg.content } : {}),
                },
              });
            }
            return res;
          });

      if (!signal.aborted && useTwoPassPolish) {
        const draftToPolish =
          draftContent.trim() || response.choices[0]?.message?.content?.trim() || '';
        if (draftToPolish) {
          callbacks.onPatchBranch((b) => ({
            ...b,
            steps: upsertThoughtStep(b.steps, {
              id: 'polish',
              kind: 'reasoning',
              label: 'Polishing response',
              status: 'active',
            }),
          }));

          const polishRequest = {
            model: request.model.id,
            messages: [
              {
                role: 'user' as const,
                content: buildTwoPassPolishPrompt(draftToPolish, persona, humanizer),
              },
            ],
            stream: true,
            reasoning: { enabled: false },
          };

          const onPolishChunk = (chunk: OpenAiChatCompletionChunk) => {
            if (signal.aborted) return;
            if (chunk.delta.content) {
              emitContentDelta(chunk.delta.content);
            }
          };

          response = engine.chat.completionStream
            ? await engine.chat.completionStream(polishRequest, { signal, onChunk: onPolishChunk })
            : await engine.chat.completion(polishRequest, { signal }).then((res) => {
                const text = res.choices[0]?.message?.content;
                if (text) emitContentDelta(text);
                return res;
              });
        }

        callbacks.onPatchBranch((b) => ({
          ...b,
          steps: upsertThoughtStep(b.steps, {
            id: 'polish',
            kind: 'reasoning',
            label: 'Polished response',
            status: 'complete',
          }),
        }));
      }

      if (!signal.aborted && streamSanitizer) {
        const remaining = streamSanitizer.flush();
        if (remaining) {
          if (!hasEmittedChunk) {
            hasEmittedChunk = true;
            callbacks.onStatusChange('streaming');
          }
          fullContent += remaining;
          callbacks.onPatchBranch((b) => ({
            ...b,
            content: b.content + remaining,
            isPending: false,
            isStreaming: true,
          }));
        }
        if (fullContent) {
          fullContent = sanitizeAssistantOutput(fullContent);
        }
      }

      if (signal.aborted) {
        const partialTokens = estimateTokens(fullReasoning + fullContent);
        callbacks.onTraceEvent?.({
          type: 'trace-finish',
          status: 'aborted',
          endedAt: new Date().toISOString(),
          durationMs: Math.max(1, Math.round(performance.now() - requestStartMs)),
          ...(partialTokens > 0 ? { tokensGenerated: partialTokens, outputTokens: partialTokens } : {}),
          output: { content: fullContent, ...(fullReasoning ? { reasoning: fullReasoning } : {}) },
        });
        return;
      }

      const durationMs = Math.max(1, Math.round(performance.now() - requestStartMs));
      const finalReasoningDuration =
        reasoningStartMs !== null && reasoningEndMs === null
          ? Math.max(1, Math.round((performance.now() - reasoningStartMs) / 1000))
          : undefined;
      const reportedInputTokens = response.usage?.prompt_tokens ?? 0;
      const estimatedInputTokens = messages.reduce((sum, msg) => {
        if (typeof msg.content === 'string') return sum + estimateTokens(msg.content);
        const textOnly = msg.content
          .filter((p): p is { readonly type: 'text'; readonly text: string } => p.type === 'text')
          .map((p) => p.text)
          .join(' ');
        return sum + estimateTokens(textOnly);
      }, 0);
      const inputTokens = reportedInputTokens > 0 ? reportedInputTokens : estimatedInputTokens;
      const reportedTokens = response.usage?.completion_tokens ?? 0;
      const tokensGenerated =
        reportedTokens > 0 ? reportedTokens : estimateTokens(fullReasoning + fullContent);

      emitSpanEnd(`${request.branchId}-generation`, 'success', {
        output: {
          content: fullContent,
          ...(fullReasoning ? { reasoning: fullReasoning } : {}),
        },
        metadata: {
          tokensGenerated,
          inputTokens,
          ...(finalReasoningDuration !== undefined
            ? { reasoningDurationSec: finalReasoningDuration }
            : {}),
        },
      });

      if (memGptEnabled && memGptMode) {
        if (memoryMode === 'memgpt' && memGptMode === 'capable') {
          const maxHeartbeats = Math.max(1, this.settings.memGpt().maxHeartbeats);
          let currentText = fullContent;
          let hb = 1;
          while (hb <= maxHeartbeats && !signal.aborted) {
            const parsed = this.memGpt.parseOutput(currentText);
            if (parsed.calls.length === 0) {
              fullContent = parsed.visibleText || currentText;
              break;
            }
            const hbSpan = this.memGpt.createHeartbeatSpan(hb);
            const hbStart = performance.now();
            callbacks.onTraceEvent?.({ type: 'span-start', span: hbSpan });
            const toolResults = await this.memGpt.executeToolCalls({
              threadId: request.threadId,
              calls: parsed.calls,
              parentSpanId: hbSpan.id,
              onTraceEvent: callbacks.onTraceEvent,
            });
            const shouldLoop = parsed.calls.some((c) => c.heartbeat) && hb < maxHeartbeats;
            if (!shouldLoop) {
              fullContent = parsed.visibleText || currentText;
              callbacks.onTraceEvent?.({
                type: 'span-end',
                spanId: hbSpan.id,
                status: 'success',
                endedAt: new Date().toISOString(),
                durationMs: Math.max(1, Math.round(performance.now() - hbStart)),
                output: { toolCount: toolResults.length, continued: false },
              });
              break;
            }
            messages.push({ role: 'assistant', content: currentText });
            messages.push({ role: 'user', content: this.memGpt.formatObservation(toolResults) });
            const followUpSpanId = `${hbSpan.id}-gen`;
            const followUpStart = performance.now();
            callbacks.onTraceEvent?.({
              type: 'span-start',
              span: {
                id: followUpSpanId,
                parentSpanId: hbSpan.id,
                kind: 'generation',
                name: `Heartbeat #${hb} Generation`,
                status: 'running',
                startedAt: new Date().toISOString(),
                input: { messageCount: messages.length },
              },
            });
            const followUp = await engine.chat.completion(
              { model: request.model.id, messages, stream: false },
              { signal },
            );
            currentText = followUp.choices[0]?.message?.content ?? '';
            callbacks.onTraceEvent?.({
              type: 'span-end',
              spanId: followUpSpanId,
              status: 'success',
              endedAt: new Date().toISOString(),
              durationMs: Math.max(1, Math.round(performance.now() - followUpStart)),
              output: { content: currentText },
            });
            callbacks.onTraceEvent?.({
              type: 'span-end',
              spanId: hbSpan.id,
              status: 'success',
              endedAt: new Date().toISOString(),
              durationMs: Math.max(1, Math.round(performance.now() - hbStart)),
              output: { toolCount: toolResults.length, continued: true },
            });
            fullContent = this.memGpt.parseOutput(currentText).visibleText || currentText;
            callbacks.onPatchBranch((b) => ({ ...b, content: fullContent }));
            hb++;
          }
        }

        try {
          await this.memGpt.postTurnSync({
            threadId: request.threadId,
            userMessageId: request.messageId,
            userPrompt: request.prompt,
            assistantMessageId: request.branchId,
            assistantContent: fullContent,
            mode: memGptMode,
            onTraceEvent: callbacks.onTraceEvent,
          });
        } catch (syncErr) {
          console.warn('[ChatEngineProvider] MemGPT post-turn sync failed:', syncErr);
        }

        if (
          (memoryMode === 'mem0' || memoryMode === 'hybrid') &&
          this.mem0Consolidator.recordTurnAndCheckDue(request.threadId)
        ) {
          const nowIso = new Date().toISOString();
          const turnMessages: ChatMessage[] = [
            ...(request.history ?? []),
            {
              id: request.messageId,
              role: 'user',
              content: request.prompt,
              timestamp: nowIso,
            },
            {
              id: request.branchId,
              role: 'assistant',
              content: fullContent,
              timestamp: nowIso,
            },
          ];
          void this.mem0Consolidator.consolidateThread({
            threadId: request.threadId,
            messages: turnMessages,
            activeModelId: request.model.id,
            rollingSummary: request.compactedSummary,
          });
        }
      }

      callbacks.onTraceEvent?.({
        type: 'trace-finish',
        status: 'success',
        endedAt: new Date().toISOString(),
        durationMs,
        tokensGenerated,
        inputTokens,
        outputTokens: tokensGenerated,
        output: {
          content: fullContent,
          ...(fullReasoning ? { reasoning: fullReasoning } : {}),
        },
      });

      callbacks.onPatchBranch((b) => ({
        ...b,
        isPending: false,
        isStreaming: false,
        isReasoningStreaming: false,
        ...(finalReasoningDuration !== undefined
          ? {
              reasoningDuration: finalReasoningDuration,
              steps: upsertThoughtStep(b.steps, {
                id: 'reasoning',
                kind: 'reasoning',
                label: 'Reasoning',
                description: `Thought for ${finalReasoningDuration}s`,
                status: 'complete',
                content: fullReasoning,
              }),
            }
          : {}),
        tokensGenerated,
        durationMs,
      }));
      callbacks.onStatusChange('ready');
      callbacks.onComplete();
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        const partialTokens = estimateTokens(fullReasoning + fullContent);
        callbacks.onTraceEvent?.({
          type: 'trace-finish',
          status: 'aborted',
          endedAt: new Date().toISOString(),
          durationMs: Math.max(1, Math.round(performance.now() - requestStartMs)),
          ...(partialTokens > 0 ? { tokensGenerated: partialTokens, outputTokens: partialTokens } : {}),
          output: { content: fullContent, ...(fullReasoning ? { reasoning: fullReasoning } : {}) },
        });
        return;
      }

      console.error('[ChatEngineProvider] Chat inference failed', {
        engineId: request.model.engineKind ?? 'unknown',
        modelId: request.model.id,
        threadId: request.threadId,
        messageId: request.messageId,
        reasoningEnabled: request.reasoningEnabled,
        error: err,
      });

      const userMessage = formatUserError(
        err,
        `Unable to generate a response with ${request.model.name}. Please check model availability and try again.`,
      );

      if (activeSpanId) {
        emitSpanEnd(activeSpanId, 'error', { error: userMessage });
      }
      callbacks.onTraceEvent?.({
        type: 'trace-finish',
        status: 'error',
        endedAt: new Date().toISOString(),
        durationMs: Math.max(1, Math.round(performance.now() - requestStartMs)),
        error: userMessage,
      });

      callbacks.onPatchBranch((b) => ({
        ...b,
        isPending: false,
        isStreaming: false,
        isReasoningStreaming: false,
        steps: b.steps?.map((s) => (s.status === 'active' ? { ...s, status: 'complete' as const } : s)),
      }));
      callbacks.onStatusChange('ready');
      callbacks.onError?.(userMessage, err);
    }
  }
}
