import { inject, Injectable } from '@angular/core';
import type {
  EngineTool,
  ModelInferenceEngine,
  OpenAiChatCompletionChunk,
  OpenAiChatMessage,
} from '../ai-engines/ai-engine.types';
import { LiteRtEmbeddingEngineService } from '../ai-engines/litert-embedding-engine.service';
import { ModelEngineCoordinatorService } from '../ai-engines/model-engine-coordinator.service';
import { createStreamSanitizer, sanitizeAssistantOutput } from '../ai-persona';
import { KnowledgeBaseService } from '../rag/knowledge-base.service';
import type { RetrievedContext } from '../rag/knowledge-base.types';
import {
  disambiguateCitationKeys,
  formatOpenAlexAuthorsSummary,
  formatOpenAlexContextBlock,
  OpenAlexSearchService,
} from '../search/openalex-search.service';
import type { OpenAlexWork } from '../search/openalex.types';
import type {
  ChatResponseCallbacks,
  ChatResponseRequest,
  ChatSourceLink,
  ChatThoughtStep,
  ChatTraceSpan,
} from '../../features/chat/chat.models';
import {
  buildFallbackOutline,
  buildFollowUpSystemMessage,
  buildKeywordExtractionMessages,
  buildLiteratureReviewMessages,
  buildOutlinePlanMessages,
  buildRerankMessages,
  KEYWORD_EXTRACTION_SCHEMA,
  parseExtractedKeywords,
  parseRerankScores,
  RERANK_SCHEMA,
} from './litllm-prompts';
import {
  DEFAULT_RESEARCH_OPTIONS,
  type ResearchCheckpointState,
  type ResearchPaperCandidate,
  type ResearchThreadState,
} from './research.models';

function upsertStep(
  steps: readonly ChatThoughtStep[] | undefined,
  next: ChatThoughtStep,
): readonly ChatThoughtStep[] {
  const existing = steps ?? [];
  const idx = existing.findIndex((s) => s.id === next.id);
  if (idx < 0) return [...existing, next];
  return existing.map((s, i) => (i === idx ? next : s));
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function workToSourceLink(work: OpenAlexWork): ChatSourceLink {
  return {
    title: work.title,
    href: work.url,
    citationType: 'openalex',
    citationKey: work.citationKey,
    authors: formatOpenAlexAuthorsSummary(work.authors),
    year: work.year,
    venue: work.venue,
    citedByCount: work.citedByCount,
    snippet: work.abstract ? work.abstract.slice(0, 280) : undefined,
  };
}

function kbToSourceLink(ctx: RetrievedContext): ChatSourceLink {
  const params = new URLSearchParams();
  if (ctx.documentId) params.set('doc', ctx.documentId);
  if (ctx.pageNumber > 0) params.set('page', String(ctx.pageNumber));
  params.set('section', ctx.headingPath?.trim() || 'Document Body');
  return {
    title: ctx.documentTitle,
    href: ctx.documentId ? `/app/knowledge-base?${params.toString()}` : `#citation-${ctx.citationIndex}`,
    citationIndex: ctx.citationIndex,
    citationType: 'kb',
    documentId: ctx.documentId,
    sectionTitle: ctx.headingPath || 'Document Body',
    pageNumber: ctx.pageNumber,
    snippet: ctx.matchedExcerpt.slice(0, 260),
    score: ctx.rrfScore,
  };
}

function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

@Injectable({ providedIn: 'root' })
export class LitLlmPipelineService {
  private readonly engineCoordinator = inject(ModelEngineCoordinatorService);
  private readonly openAlex = inject(OpenAlexSearchService);
  private readonly knowledgeBase = inject(KnowledgeBaseService);
  private readonly embeddingEngine = inject(LiteRtEmbeddingEngineService);

  runTurn(request: ChatResponseRequest, callbacks: ChatResponseCallbacks): () => void {
    const controller = new AbortController();
    let cancelled = false;

    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      controller.abort();
      callbacks.onPatchBranch((b) => ({
        ...b,
        isPending: false,
        isStreaming: false,
        isReasoningStreaming: false,
      }));
      callbacks.onStatusChange('ready');
    };

    void this.execute(request, callbacks, controller.signal, () => cancelled);
    return cancel;
  }

  private async execute(
    request: ChatResponseRequest,
    callbacks: ChatResponseCallbacks,
    signal: AbortSignal,
    isCancelled: () => boolean,
  ): Promise<void> {
    const turnStartedAt = Date.now();
    let spanCounter = 0;

    const startSpan = (
      kind: ChatTraceSpan['kind'],
      name: string,
      input?: unknown,
    ): { readonly id: string; readonly startMs: number } => {
      const id = `span-res-${++spanCounter}-${Date.now()}`;
      const startMs = Date.now();
      callbacks.onTraceEvent?.({
        type: 'span-start',
        span: {
          id,
          kind,
          name,
          status: 'running',
          startedAt: new Date(startMs).toISOString(),
          input,
        },
      });
      return { id, startMs };
    };

    const endSpan = (
      span: { readonly id: string; readonly startMs: number },
      status: 'success' | 'error' | 'aborted' | 'skipped',
      output?: unknown,
      error?: string,
    ): void => {
      const endMs = Date.now();
      callbacks.onTraceEvent?.({
        type: 'span-end',
        spanId: span.id,
        status,
        endedAt: new Date(endMs).toISOString(),
        durationMs: endMs - span.startMs,
        output,
        error,
      });
    };

    const patchStep = (step: ChatThoughtStep) => {
      if (isCancelled()) return;
      callbacks.onPatchBranch((b) => ({
        ...b,
        steps: upsertStep(b.steps, step),
      }));
    };

    try {
      callbacks.onStatusChange('submitted');

      const initSpan = startSpan('init', `Initialize ${request.model.name}`, {
        modelId: request.model.id,
      });
      patchStep({
        id: 'research-init',
        label: `Preparing ${request.model.name}`,
        status: 'active',
        kind: 'init',
      });

      const engine = await this.engineCoordinator.ensureEngineReady(request.model.id, signal);
      if (isCancelled()) return;

      endSpan(initSpan, 'success');
      patchStep({
        id: 'research-init',
        label: `${request.model.name} ready`,
        status: 'complete',
        kind: 'init',
      });

      const existingState = request.researchState;
      const isCompactModel = request.model.engineKind === 'built-in-ai';
      const maxAbstractChars = isCompactModel ? 320 : 650;

      // Case A: Resuming from a Guided checkpoint (either via Confirm button or chat steering)
      if (
        existingState?.checkpoint &&
        (request.researchResumeCheckpoint ||
          existingState.checkpoint.status === 'awaiting_confirmation')
      ) {
        const steeringNote = request.researchResumeCheckpoint ? undefined : request.prompt.trim();
        await this.runStageGenerateFromCheckpoint(
          engine,
          request,
          existingState,
          callbacks,
          signal,
          isCancelled,
          patchStep,
          startSpan,
          endSpan,
          turnStartedAt,
          maxAbstractChars,
          steeringNote,
        );
        return;
      }

      // Case B: Follow-up turn after initial literature review has already been generated
      if (existingState?.hasGeneratedReview) {
        await this.runFollowUpTurn(
          engine,
          request,
          existingState,
          callbacks,
          signal,
          isCancelled,
          patchStep,
          startSpan,
          endSpan,
          turnStartedAt,
          maxAbstractChars,
        );
        return;
      }

      // Case C: Fresh LitLLM 4-stage pipeline
      const options = { ...DEFAULT_RESEARCH_OPTIONS, ...(existingState?.options ?? {}) };
      const executionMode = existingState?.executionMode ?? 'auto';
      const maxPapers = Math.max(4, Math.min(15, options.maxPapers ?? 8));

      // --- Stage 1: Keyword & Query Extraction ---
      const kwSpan = startSpan('research_keywords', 'Extract academic search queries', {
        prompt: request.prompt.slice(0, 300),
        extraKeywords: options.extraKeywords ?? [],
      });
      patchStep({
        id: 'research-keywords',
        label: 'Extracting search keywords (LitLLM Stage 1)',
        status: 'active',
        kind: 'search',
      });

      const kwMessages = buildKeywordExtractionMessages(request.prompt, options.extraKeywords ?? []);
      let kwRaw = '';
      try {
        const kwRes = await engine.chat.completion(
          {
            model: request.model.id,
            messages: kwMessages,
            rawMode: true,
            responseSchema: KEYWORD_EXTRACTION_SCHEMA,
            reasoning: { enabled: false },
            temperature: 0.2,
          },
          { signal },
        );
        kwRaw = kwRes.choices[0]?.message?.content ?? '';
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        kwRaw = '';
      }
      if (isCancelled()) return;

      const queries = parseExtractedKeywords(kwRaw, request.prompt, options.extraKeywords ?? []);
      endSpan(kwSpan, 'success', { queries });
      patchStep({
        id: 'research-keywords',
        label: `Extracted ${queries.length} search ${queries.length === 1 ? 'query' : 'queries'}`,
        status: 'complete',
        kind: 'search',
        searchResults: queries,
      });

      // --- Stage 2: Retrieval (OpenAlex + optional KB) ---
      const retrievalSpan = startSpan('search', 'Retrieve candidate papers from OpenAlex', {
        queries,
        options,
      });
      patchStep({
        id: 'research-retrieval',
        label: 'Retrieving papers from OpenAlex (LitLLM Stage 2)',
        status: 'active',
        kind: 'search',
      });

      const candidatePoolLimit = Math.min(28, Math.max(16, maxPapers * 3));
      const openAlexResult = await this.openAlex.searchMultiQuery(queries, {
        perQuery: 6,
        maxTotal: candidatePoolLimit,
        arxivOnly: Boolean(options.arxivOnly),
        includeArxivPass: !options.arxivOnly,
        yearFrom: options.yearFrom ?? null,
        yearTo: options.yearTo ?? null,
        signal,
      });
      if (isCancelled()) return;

      let kbContexts: readonly RetrievedContext[] = [];
      if (request.ragEnabled && this.knowledgeBase.readyDocumentCount() > 0) {
        try {
          kbContexts = await this.knowledgeBase.hybridSearch(request.prompt, 4, { silent: true });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          kbContexts = [];
        }
      }
      if (isCancelled()) return;

      endSpan(retrievalSpan, 'success', {
        openAlexCount: openAlexResult.works.length,
        kbCount: kbContexts.length,
        rateLimited: openAlexResult.rateLimited,
      });

      if (openAlexResult.works.length === 0 && kbContexts.length === 0) {
        const msg = openAlexResult.rateLimited
          ? 'OpenAlex rate limit reached (429). Please configure a free OpenAlex API key in Settings and retry.'
          : 'No matching papers were found on OpenAlex for this topic. Try broadening your query or adjusting year/arXiv filters in Research options.';
        patchStep({
          id: 'research-retrieval',
          label: 'No matching papers found',
          status: 'complete',
          kind: 'search',
        });
        callbacks.onPatchBranch((b) => ({
          ...b,
          isPending: false,
          isStreaming: false,
          content: msg,
        }));
        callbacks.onTraceEvent?.({
          type: 'trace-finish',
          status: 'success',
          endedAt: new Date().toISOString(),
          durationMs: Date.now() - turnStartedAt,
        });
        callbacks.onStatusChange('ready');
        callbacks.onComplete();
        return;
      }

      patchStep({
        id: 'research-retrieval',
        label: `Retrieved ${openAlexResult.works.length} OpenAlex ${openAlexResult.works.length === 1 ? 'paper' : 'papers'}${kbContexts.length > 0 ? ` + ${kbContexts.length} KB chunks` : ''}`,
        status: 'complete',
        kind: 'search',
      });

      // --- Stage 3: Hybrid Re-ranking ---
      const rerankSpan = startSpan('research_rerank', 'Hybrid re-ranking (Embeddings + LLM)', {
        candidateCount: openAlexResult.works.length,
      });
      patchStep({
        id: 'research-rerank',
        label: 'Re-ranking candidate papers (LitLLM Stage 3)',
        status: 'active',
        kind: 'rerank',
      });

      let candidates: ResearchPaperCandidate[] = openAlexResult.works.map((work) => ({
        id: work.id,
        work,
        selected: false,
        source: 'openalex' as const,
      }));

      // 3a. Optional EmbeddingGemma cosine pre-filter when embedding engine is ready
      let usedEmbeddings = false;
      const embeddingModelId = this.embeddingEngine.activeModelId();
      if (
        this.embeddingEngine.status() === 'ready' &&
        embeddingModelId &&
        candidates.length > 1
      ) {
        try {
          const texts = [
            request.prompt.slice(0, 600),
            ...candidates.map((c) => `${c.work.title}. ${c.work.abstract.slice(0, 500)}`),
          ];
          const embRes = await this.embeddingEngine.embeddings.create(
            { model: embeddingModelId, input: texts },
            { signal },
          );
          const queryVec = embRes.data[0]?.embedding;
          if (Array.isArray(queryVec) && queryVec.length > 0) {
            usedEmbeddings = true;
            candidates = candidates.map((c, idx) => {
              const docVec = embRes.data[idx + 1]?.embedding;
              const sim = Array.isArray(docVec) ? cosineSimilarity(queryVec, docVec) : 0;
              return { ...c, embeddingScore: Math.round(sim * 1000) / 1000 };
            });
            candidates.sort((a, b) => (b.embeddingScore ?? 0) - (a.embeddingScore ?? 0));
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          // Graceful fallback to OpenAlex rank
        }
      }
      if (isCancelled()) return;

      // Cap candidates sent to single-pass LLM reranker for local context budget
      const llmRerankCap = isCompactModel ? 10 : 14;
      const shortlist = candidates.slice(0, llmRerankCap);

      // 3b. Single-pass LLM relevance scoring & attribution
      let llmScores = new Map<number, { readonly index: number; readonly score: number; readonly rationale: string }>();
      if (shortlist.length > 1) {
        try {
          const rerankMessages = buildRerankMessages(
            request.prompt,
            shortlist,
            isCompactModel ? 200 : 340,
          );
          const rerankRes = await engine.chat.completion(
            {
              model: request.model.id,
              messages: rerankMessages,
              rawMode: true,
              responseSchema: RERANK_SCHEMA,
              reasoning: { enabled: false },
              temperature: 0.1,
            },
            { signal },
          );
          const rerankRaw = rerankRes.choices[0]?.message?.content ?? '';
          const parsed = parseRerankScores(rerankRaw, shortlist.length);
          llmScores = new Map(parsed);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          // Graceful fallback to embedding / OpenAlex order
        }
      }
      if (isCancelled()) return;

      const scoredShortlist = shortlist.map((c, idx) => {
        const scoreInfo = llmScores.get(idx);
        return {
          ...c,
          llmScore: scoreInfo?.score,
          rationale: scoreInfo?.rationale || undefined,
        };
      });

      if (llmScores.size > 0) {
        scoredShortlist.sort((a, b) => {
          const scoreDiff = (b.llmScore ?? 0) - (a.llmScore ?? 0);
          if (scoreDiff !== 0) return scoreDiff;
          return (b.embeddingScore ?? 0) - (a.embeddingScore ?? 0);
        });
      }

      const disambiguatedWorks = disambiguateCitationKeys(scoredShortlist.map((c) => c.work));
      const finalPool: ResearchPaperCandidate[] = scoredShortlist.map((c, idx) => ({
        ...c,
        work: disambiguatedWorks[idx] ?? c.work,
        selected: idx < maxPapers,
      }));
      const selectedPapers = finalPool.filter((p) => p.selected);

      endSpan(rerankSpan, 'success', {
        usedEmbeddings,
        llmScoredCount: llmScores.size,
        selectedCount: selectedPapers.length,
      });
      patchStep({
        id: 'research-rerank',
        label: `Selected top ${selectedPapers.length} papers (${usedEmbeddings ? 'Embeddings + LLM' : 'LLM'} rerank)`,
        status: 'complete',
        kind: 'rerank',
        searchResults: selectedPapers.map((p) => `${p.work.citationKey} — ${p.work.title}`),
      });

      // --- Stage 4a: Thematic Outline Planning ---
      const planSpan = startSpan('research_plan', 'Generate thematic literature review outline', {
        selectedCount: selectedPapers.length,
      });
      patchStep({
        id: 'research-plan',
        label: 'Planning literature review outline (LitLLM Stage 4a)',
        status: 'active',
        kind: 'plan',
      });

      let outlineMarkdown = '';
      try {
        const planRes = await engine.chat.completion(
          {
            model: request.model.id,
            messages: buildOutlinePlanMessages(request.prompt, selectedPapers, isCompactModel ? 240 : 420),
            rawMode: true,
            reasoning: { enabled: false },
            temperature: 0.3,
          },
          { signal },
        );
        outlineMarkdown = (planRes.choices[0]?.message?.content ?? '').trim();
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        outlineMarkdown = '';
      }
      if (isCancelled()) return;

      if (!outlineMarkdown) {
        outlineMarkdown = buildFallbackOutline(selectedPapers);
      }

      endSpan(planSpan, 'success', { outlineLength: outlineMarkdown.length });
      patchStep({
        id: 'research-plan',
        label: 'Prepared thematic outline plan',
        status: 'complete',
        kind: 'plan',
      });

      const baseResearchState: ResearchThreadState = {
        executionMode,
        options,
        originalQuery: request.prompt,
        extractedQueries: queries,
        paperPool: finalPool,
        outlineMarkdown,
        checkpoint: null,
        hasGeneratedReview: false,
      };

      // Guided Mode: Pause at Checkpoint!
      if (executionMode === 'guided') {
        const checkpoint: ResearchCheckpointState = {
          status: 'awaiting_confirmation',
          extractedQueries: queries,
          candidates: finalPool,
          outlineMarkdown,
        };
        const pausedState: ResearchThreadState = {
          ...baseResearchState,
          checkpoint,
        };
        callbacks.onUpdateResearchState?.(pausedState);
        const sources = [
          ...selectedPapers.map((p) => workToSourceLink(p.work)),
          ...kbContexts.map(kbToSourceLink),
        ];
        callbacks.onPatchBranch((b) => ({
          ...b,
          isPending: false,
          isStreaming: false,
          sources,
          researchCheckpoint: checkpoint,
          content:
            `Retrieved and ranked **${finalPool.length} candidate papers** and drafted a thematic outline. ` +
            `Review or adjust the selected papers and outline below, then click **Generate Literature Review** (or reply in chat to steer).`,
        }));
        callbacks.onTraceEvent?.({
          type: 'trace-finish',
          status: 'success',
          endedAt: new Date().toISOString(),
          durationMs: Date.now() - turnStartedAt,
        });
        callbacks.onStatusChange('ready');
        callbacks.onComplete();
        return;
      }

      // Auto Mode: Proceed directly to Stage 4b Generation
      await this.streamLiteratureReview(
        engine,
        request,
        baseResearchState,
        selectedPapers,
        kbContexts,
        outlineMarkdown,
        undefined,
        callbacks,
        signal,
        isCancelled,
        startSpan,
        endSpan,
        turnStartedAt,
        maxAbstractChars,
      );
    } catch (err) {
      if (isCancelled() || (err instanceof DOMException && err.name === 'AbortError')) {
        callbacks.onTraceEvent?.({
          type: 'trace-finish',
          status: 'aborted',
          endedAt: new Date().toISOString(),
          durationMs: Date.now() - turnStartedAt,
        });
        callbacks.onStatusChange('ready');
        return;
      }
      const message = err instanceof Error && err.message.trim() ? err.message : 'Research workflow failed.';
      callbacks.onTraceEvent?.({
        type: 'trace-finish',
        status: 'error',
        endedAt: new Date().toISOString(),
        durationMs: Date.now() - turnStartedAt,
        error: message,
      });
      callbacks.onPatchBranch((b) => ({
        ...b,
        isPending: false,
        isStreaming: false,
        isReasoningStreaming: false,
      }));
      callbacks.onStatusChange('error');
      callbacks.onError?.(message, err);
    }
  }

  private async runStageGenerateFromCheckpoint(
    engine: ModelInferenceEngine,
    request: ChatResponseRequest,
    existingState: ResearchThreadState,
    callbacks: ChatResponseCallbacks,
    signal: AbortSignal,
    isCancelled: () => boolean,
    patchStep: (step: ChatThoughtStep) => void,
    startSpan: (kind: ChatTraceSpan['kind'], name: string, input?: unknown) => { readonly id: string; readonly startMs: number },
    endSpan: (span: { readonly id: string; readonly startMs: number }, status: 'success' | 'error' | 'aborted' | 'skipped', output?: unknown, error?: string) => void,
    turnStartedAt: number,
    maxAbstractChars: number,
    steeringNote?: string,
  ): Promise<void> {
    const checkpoint = existingState.checkpoint!;
    const selectedPapers = existingState.paperPool.filter((p) => p.selected);
    const papersToUse = selectedPapers.length > 0 ? selectedPapers : existingState.paperPool.slice(0, 6);
    const outline = existingState.outlineMarkdown || checkpoint.outlineMarkdown || buildFallbackOutline(papersToUse);

    patchStep({
      id: 'research-plan',
      label: `Using confirmed plan (${papersToUse.length} papers)`,
      status: 'complete',
      kind: 'plan',
    });

    let kbContexts: readonly RetrievedContext[] = [];
    if (request.ragEnabled && this.knowledgeBase.readyDocumentCount() > 0) {
      try {
        kbContexts = await this.knowledgeBase.hybridSearch(existingState.originalQuery, 4, {
          silent: true,
        });
      } catch {
        kbContexts = [];
      }
    }
    if (isCancelled()) return;

    const confirmedState: ResearchThreadState = {
      ...existingState,
      outlineMarkdown: outline,
      checkpoint: {
        ...checkpoint,
        status: 'confirmed',
        candidates: existingState.paperPool,
        outlineMarkdown: outline,
      },
    };

    await this.streamLiteratureReview(
      engine,
      request,
      confirmedState,
      papersToUse,
      kbContexts,
      outline,
      steeringNote,
      callbacks,
      signal,
      isCancelled,
      startSpan,
      endSpan,
      turnStartedAt,
      maxAbstractChars,
    );
  }

  private async streamLiteratureReview(
    engine: ModelInferenceEngine,
    request: ChatResponseRequest,
    state: ResearchThreadState,
    selectedPapers: readonly ResearchPaperCandidate[],
    kbContexts: readonly RetrievedContext[],
    outlineMarkdown: string,
    steeringNote: string | undefined,
    callbacks: ChatResponseCallbacks,
    signal: AbortSignal,
    isCancelled: () => boolean,
    startSpan: (kind: ChatTraceSpan['kind'], name: string, input?: unknown) => { readonly id: string; readonly startMs: number },
    endSpan: (span: { readonly id: string; readonly startMs: number }, status: 'success' | 'error' | 'aborted' | 'skipped', output?: unknown, error?: string) => void,
    turnStartedAt: number,
    maxAbstractChars: number,
  ): Promise<void> {
    const genSpan = startSpan('generation', 'Synthesize grounded literature review (LitLLM Stage 4b)', {
      paperCount: selectedPapers.length,
      kbCount: kbContexts.length,
    });

    const sources: readonly ChatSourceLink[] = [
      ...selectedPapers.map((p) => workToSourceLink(p.work)),
      ...kbContexts.map(kbToSourceLink),
    ];

    callbacks.onStatusChange('streaming');
    callbacks.onPatchBranch((b) => ({
      ...b,
      isPending: false,
      isStreaming: true,
      sources,
      isResearchReview: true,
    }));

    const messages = buildLiteratureReviewMessages({
      userQuery: state.originalQuery,
      outlineMarkdown,
      selectedPapers,
      kbContexts,
      steeringNote,
      maxAbstractChars,
    });

    const sanitizer = createStreamSanitizer();
    let fullContent = '';
    let fullReasoning = '';
    let reasoningStartMs: number | null = null;
    let reasoningEndMs: number | null = null;

    const streamFn = engine.chat.completionStream;
    if (streamFn) {
      await streamFn(
        {
          model: request.model.id,
          messages,
          rawMode: true,
          reasoning: { enabled: request.reasoningEnabled },
          temperature: 0.35,
        },
        {
          signal,
          onChunk: (chunk: OpenAiChatCompletionChunk) => {
            if (isCancelled()) return;
            const delta = chunk.delta;
            if (!delta) return;

            if (delta.reasoning) {
              if (reasoningStartMs === null) reasoningStartMs = Date.now();
              fullReasoning += delta.reasoning;
              callbacks.onPatchBranch((b) => ({
                ...b,
                reasoning: fullReasoning,
                isReasoningStreaming: true,
              }));
            }

            if (delta.content) {
              if (reasoningStartMs !== null && reasoningEndMs === null) {
                reasoningEndMs = Date.now();
              }
              const cleanDelta = sanitizer.push(delta.content);
              if (cleanDelta) {
                fullContent += cleanDelta;
                callbacks.onPatchBranch((b) => ({
                  ...b,
                  content: fullContent,
                  isStreaming: true,
                  isReasoningStreaming: false,
                  ...(reasoningStartMs !== null && reasoningEndMs !== null
                    ? { reasoningDuration: Math.max(1, Math.round((reasoningEndMs - reasoningStartMs) / 1000)) }
                    : {}),
                }));
              }
            }
          },
        },
      );
    } else {
      const res = await engine.chat.completion(
        {
          model: request.model.id,
          messages,
          rawMode: true,
          reasoning: { enabled: request.reasoningEnabled },
          temperature: 0.35,
        },
        { signal },
      );
      fullContent = res.choices[0]?.message?.content ?? '';
      fullReasoning = res.choices[0]?.message?.reasoning ?? '';
    }

    if (isCancelled()) return;

    const tail = sanitizer.flush();
    const finalContent = sanitizeAssistantOutput(fullContent + tail);
    const durationMs = Date.now() - turnStartedAt;
    const outputTokens = estimateTokens(finalContent);

    endSpan(genSpan, 'success', { outputTokens });

    callbacks.onUpdateResearchState?.({
      ...state,
      outlineMarkdown,
      hasGeneratedReview: true,
    });

    callbacks.onPatchBranch((b) => ({
      ...b,
      content: finalContent,
      sources,
      isResearchReview: true,
      isPending: false,
      isStreaming: false,
      isReasoningStreaming: false,
      tokensGenerated: outputTokens,
      durationMs,
    }));

    callbacks.onTraceEvent?.({
      type: 'trace-finish',
      status: 'success',
      endedAt: new Date().toISOString(),
      durationMs,
      tokensGenerated: outputTokens,
      outputTokens,
    });
    callbacks.onStatusChange('ready');
    callbacks.onComplete();
  }

  private async runFollowUpTurn(
    engine: ModelInferenceEngine,
    request: ChatResponseRequest,
    existingState: ResearchThreadState,
    callbacks: ChatResponseCallbacks,
    signal: AbortSignal,
    isCancelled: () => boolean,
    patchStep: (step: ChatThoughtStep) => void,
    startSpan: (kind: ChatTraceSpan['kind'], name: string, input?: unknown) => { readonly id: string; readonly startMs: number },
    endSpan: (span: { readonly id: string; readonly startMs: number }, status: 'success' | 'error' | 'aborted' | 'skipped', output?: unknown, error?: string) => void,
    turnStartedAt: number,
    maxAbstractChars: number,
  ): Promise<void> {
    let currentPool: ResearchPaperCandidate[] = [...existingState.paperPool];
    const existingWorks = currentPool.map((p) => p.work);

    const openAlexTool: EngineTool = {
      name: 'search_openalex',
      description:
        'Search OpenAlex for supplementary academic papers when the user asks about a new subtopic or requests additional references not already in the current paper pool.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Concise academic search query' },
        },
        required: ['query'],
      },
      execute: async (args: Record<string, unknown>) => {
        const query = String(args['query'] ?? '').trim();
        if (!query) return 'No query provided.';

        patchStep({
          id: 'research-followup-search',
          label: `Searching OpenAlex: "${query}"`,
          status: 'active',
          kind: 'search',
        });

        const res = await this.openAlex.search(query, {
          perPage: 5,
          existingKeys: existingWorks,
          arxivOnly: Boolean(existingState.options.arxivOnly),
          yearFrom: existingState.options.yearFrom ?? null,
          yearTo: existingState.options.yearTo ?? null,
          signal,
        });

        if (res.works.length > 0) {
          const seenIds = new Set(currentPool.map((p) => p.id));
          const added: ResearchPaperCandidate[] = res.works
            .filter((w) => !seenIds.has(w.id))
            .map((w) => ({
              id: w.id,
              work: w,
              selected: true,
              source: 'openalex' as const,
            }));
          currentPool = [...currentPool, ...added];
          existingWorks.push(...added.map((a) => a.work));
        }

        patchStep({
          id: 'research-followup-search',
          label: `Added ${res.works.length} supplementary OpenAlex ${res.works.length === 1 ? 'paper' : 'papers'}`,
          status: 'complete',
          kind: 'search',
        });

        return formatOpenAlexContextBlock(res.works) || 'No additional papers found.';
      },
    };

    const messages: OpenAiChatMessage[] = [
      buildFollowUpSystemMessage(existingState.originalQuery, currentPool, maxAbstractChars),
    ];

    for (const msg of request.history ?? []) {
      if (msg.isError) continue;
      if (msg.role === 'user' && msg.content?.trim()) {
        messages.push({ role: 'user', content: msg.content.trim() });
      } else if (msg.role === 'assistant') {
        const branch = msg.branches?.[msg.activeBranchIndex ?? 0] ?? msg.branches?.[0];
        const text = branch?.content?.trim() || msg.content?.trim() || '';
        if (text) messages.push({ role: 'assistant', content: text });
      }
    }
    messages.push({ role: 'user', content: request.prompt });

    const genSpan = startSpan('generation', 'Refine literature review (Research follow-up)');
    callbacks.onStatusChange('streaming');
    callbacks.onPatchBranch((b) => ({
      ...b,
      isPending: false,
      isStreaming: true,
      sources: currentPool.filter((p) => p.selected).map((p) => workToSourceLink(p.work)),
      isResearchReview: true,
    }));

    const sanitizer = createStreamSanitizer();
    let fullContent = '';
    let fullReasoning = '';

    const streamFn = engine.chat.completionStream;
    if (streamFn) {
      await streamFn(
        {
          model: request.model.id,
          messages,
          rawMode: true,
          reasoning: { enabled: request.reasoningEnabled },
          tools: [openAlexTool],
          maxToolCalls: 2,
          temperature: 0.35,
        },
        {
          signal,
          onChunk: (chunk: OpenAiChatCompletionChunk) => {
            if (isCancelled()) return;
            const delta = chunk.delta;
            if (!delta) return;
            if (delta.reasoning) {
              fullReasoning += delta.reasoning;
              callbacks.onPatchBranch((b) => ({
                ...b,
                reasoning: fullReasoning,
                isReasoningStreaming: true,
              }));
            }
            if (delta.content) {
              const cleanDelta = sanitizer.push(delta.content);
              if (cleanDelta) {
                fullContent += cleanDelta;
                callbacks.onPatchBranch((b) => ({
                  ...b,
                  content: fullContent,
                  isStreaming: true,
                  isReasoningStreaming: false,
                }));
              }
            }
          },
        },
      );
    } else {
      const res = await engine.chat.completion(
        {
          model: request.model.id,
          messages,
          rawMode: true,
          reasoning: { enabled: request.reasoningEnabled },
          tools: [openAlexTool],
          maxToolCalls: 2,
          temperature: 0.35,
        },
        { signal },
      );
      fullContent = res.choices[0]?.message?.content ?? '';
      fullReasoning = res.choices[0]?.message?.reasoning ?? '';
    }

    if (isCancelled()) return;

    const finalContent = sanitizeAssistantOutput(fullContent + sanitizer.flush());
    const durationMs = Date.now() - turnStartedAt;
    const outputTokens = estimateTokens(finalContent);
    const updatedSources = currentPool.filter((p) => p.selected).map((p) => workToSourceLink(p.work));

    endSpan(genSpan, 'success', { outputTokens, poolSize: currentPool.length });

    callbacks.onUpdateResearchState?.({
      ...existingState,
      paperPool: currentPool,
    });

    callbacks.onPatchBranch((b) => ({
      ...b,
      content: finalContent,
      sources: updatedSources,
      isResearchReview: true,
      isPending: false,
      isStreaming: false,
      isReasoningStreaming: false,
      tokensGenerated: outputTokens,
      durationMs,
    }));

    callbacks.onTraceEvent?.({
      type: 'trace-finish',
      status: 'success',
      endedAt: new Date().toISOString(),
      durationMs,
      tokensGenerated: outputTokens,
      outputTokens,
    });
    callbacks.onStatusChange('ready');
    callbacks.onComplete();
  }
}
