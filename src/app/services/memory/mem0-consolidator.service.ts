import { inject, Injectable, signal } from '@angular/core';
import type { ChatMessage } from '../../features/chat/chat.models';
import { BuiltInAiEngineService } from '../ai-engines/built-in-ai-engine.service';
import { LiteRtLmEngineService } from '../ai-engines/litert-lm-engine.service';
import type { EngineTool, ModelInferenceEngine } from '../ai-engines/ai-engine.types';
import { ensureFactoryWasm } from '../software-factory/factory-wasm-bridge';
import { SettingsService } from '../settings.service';
import {
  buildMem0Pass1SystemPrompt,
  buildMem0Pass1UserPrompt,
  buildMem0Pass2SystemPrompt,
  buildMem0Pass2UserPrompt,
  MEM0_PASS1_RESPONSE_SCHEMA,
  MEM0_PASS1_TOOL_NAME,
  MEM0_PASS2_RESPONSE_SCHEMA,
  MEM0_PASS2_TOOL_NAME,
  type Mem0ExtractionOutput,
  type Mem0ReconcileOutput,
  normalizeMem0Pass1Object,
  normalizeMem0Pass2Object,
  parseMem0Pass1Output,
  parseMem0Pass2Output,
} from './mem0-prompts';
import { DEFAULT_PERSONA_ID, MemoryService } from './memory.service';
import type {
  ArchivalMemoryEntry,
  Mem0ConsolidationResult,
  Mem0GraphTripletHit,
} from './memory.types';

export interface Mem0ConsolidationInput {
  readonly threadId: string;
  readonly messages: readonly ChatMessage[];
  readonly activeModelId: string;
  readonly rollingSummary?: string;
  readonly personaId?: string;
  readonly force?: boolean;
}

@Injectable({ providedIn: 'root' })
export class Mem0ConsolidatorService {
  private readonly memory = inject(MemoryService);
  private readonly settings = inject(SettingsService);
  private readonly builtInAi = inject(BuiltInAiEngineService);
  private readonly liteRt = inject(LiteRtLmEngineService);

  readonly isConsolidating = signal<boolean>(false);
  readonly statusMessage = signal<string>('');
  readonly lastResult = signal<Mem0ConsolidationResult | null>(null);

  private activeController: AbortController | null = null;
  private readonly pendingTurnCountByThread = new Map<string, number>();

  /** Immediately cancels any in-flight background consolidation (e.g. when a user sends a new turn). */
  abortIfRunning(): void {
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
      this.isConsolidating.set(false);
      this.statusMessage.set('Paused for active chat turn');
    }
  }

  /** Tracks completed turns per thread and returns true when the batch threshold is met. */
  recordTurnAndCheckDue(threadId: string): boolean {
    const config = this.settings.memGpt();
    if (config.mode !== 'mem0' && config.mode !== 'hybrid') return false;
    const next = (this.pendingTurnCountByThread.get(threadId) ?? 0) + 1;
    const interval = Math.max(1, config.mem0BatchTurnInterval ?? 5);
    if (next >= interval) {
      this.pendingTurnCountByThread.set(threadId, 0);
      return true;
    }
    this.pendingTurnCountByThread.set(threadId, next);
    return false;
  }

  resetThreadCounter(threadId: string): void {
    this.pendingTurnCountByThread.set(threadId, 0);
  }

  /**
   * Runs the consolidated 2-pass Mem0g extraction and reconciliation pipeline.
   * Pass 1: Extract atomic facts + (subject, relation, object) triplets + scope.
   * Lookup: Retrieve matching active facts and graph triplets from PGlite.
   * Pass 2: Reconcile ADD / UPDATE / DELETE / NOOP and commit atomically.
   */
  async consolidateThread(input: Mem0ConsolidationInput): Promise<Mem0ConsolidationResult> {
    const started = performance.now();
    const config = this.settings.memGpt();
    if (!input.force && config.mode !== 'mem0' && config.mode !== 'hybrid') {
      return this.emptyResult(input.threadId, started, 'none');
    }

    const snippet = this.extractPlainMessages(input.messages).slice(-12);
    if (snippet.length === 0) {
      return this.emptyResult(input.threadId, started, 'none');
    }

    // Preempt any prior run cleanly before starting a new one.
    this.abortIfRunning();
    const controller = new AbortController();
    this.activeController = controller;
    this.isConsolidating.set(true);
    this.statusMessage.set('Extracting facts & relations…');

    const personaId = input.personaId ?? DEFAULT_PERSONA_ID;
    let engineUsed: 'built-in-ai' | 'active' | 'none' = 'none';

    try {
      await ensureFactoryWasm();
      const target = this.selectEngine(input.activeModelId, config.mem0PreferBuiltInAi);
      if (!target) {
        return this.emptyResult(input.threadId, started, 'none', 'No local LLM engine is ready for consolidation.');
      }
      engineUsed = target.kind;

      // Pass 1: Extract candidate facts + triplets (native tool calling primary, JSON fallback)
      let toolExtracted: Mem0ExtractionOutput | null = null;
      const extractTool: EngineTool = {
        name: MEM0_PASS1_TOOL_NAME,
        description:
          'Submit extracted durable atomic facts and entity-relation triplets from the conversation.',
        parameters: MEM0_PASS1_RESPONSE_SCHEMA,
        execute: (args) => {
          toolExtracted = normalizeMem0Pass1Object(args);
          return {
            status: 'recorded',
            factsCount: toolExtracted.facts.length,
            tripletsCount: toolExtracted.triplets.length,
          };
        },
      };

      const pass1UserPrompt = buildMem0Pass1UserPrompt(snippet, input.rollingSummary);
      const pass1Res = await this.runWithNativeToolFallback(
        target.engine,
        {
          model: target.modelId,
          rawMode: true,
          temperature: 0.1,
          responseSchema: MEM0_PASS1_RESPONSE_SCHEMA,
          tools: [extractTool],
          maxToolCalls: 1,
          messages: [
            { role: 'system', content: buildMem0Pass1SystemPrompt(true) },
            { role: 'user', content: pass1UserPrompt },
          ],
        },
        {
          model: target.modelId,
          rawMode: true,
          temperature: 0.1,
          responseSchema: MEM0_PASS1_RESPONSE_SCHEMA,
          messages: [
            { role: 'system', content: buildMem0Pass1SystemPrompt(false) },
            { role: 'user', content: pass1UserPrompt },
          ],
        },
        controller.signal,
      );

      if (controller.signal.aborted) {
        return { ...this.emptyResult(input.threadId, started, engineUsed), aborted: true };
      }

      const extracted =
        toolExtracted ?? parseMem0Pass1Output(pass1Res.choices[0]?.message?.content ?? '');
      if (extracted.facts.length === 0 && extracted.triplets.length === 0) {
        const res = this.emptyResult(input.threadId, started, engineUsed);
        this.lastResult.set(res);
        this.statusMessage.set('No new durable memories found.');
        return res;
      }

      // Neighbor lookup from PGlite (hybrid vector/FTS or FTS/name fallback)
      this.statusMessage.set('Comparing against existing memory…');
      const queryText = [
        ...extracted.facts.map((f) => f.text),
        ...extracted.triplets.map((t) => `${t.source} ${t.target}`),
      ]
        .join(' ')
        .slice(0, 600);

      const [existingFactsRes, existingRelations] = await Promise.all([
        this.memory.searchArchival({
          query: queryText,
          threadId: input.threadId,
          personaId,
          useScopeFilter: true,
          includeInactive: false,
          limit: 12,
        }),
        this.memory.searchGraph({
          query: queryText,
          personaId,
          threadId: input.threadId,
          maxHops: 1,
          limit: 16,
        }),
      ]);

      if (controller.signal.aborted) {
        return { ...this.emptyResult(input.threadId, started, engineUsed), aborted: true };
      }

      // Pass 2: Reconcile operations against existing active memory (native tool calling primary, JSON fallback)
      this.statusMessage.set('Reconciling updates & conflicts…');
      let toolReconciled: Mem0ReconcileOutput | null = null;
      const reconcileTool: EngineTool = {
        name: MEM0_PASS2_TOOL_NAME,
        description:
          'Submit reconciled ADD/UPDATE/DELETE/NOOP operations for facts and knowledge graph relations.',
        parameters: MEM0_PASS2_RESPONSE_SCHEMA,
        execute: (args) => {
          toolReconciled = normalizeMem0Pass2Object(args, extracted);
          return {
            status: 'recorded',
            factOpsCount: toolReconciled.factOps.length,
            relationOpsCount: toolReconciled.relationOps.length,
          };
        },
      };

      const pass2UserPrompt = buildMem0Pass2UserPrompt({
        extracted,
        existingFacts: existingFactsRes.items as readonly ArchivalMemoryEntry[],
        existingRelations: existingRelations as readonly Mem0GraphTripletHit[],
      });
      const pass2Res = await this.runWithNativeToolFallback(
        target.engine,
        {
          model: target.modelId,
          rawMode: true,
          temperature: 0,
          responseSchema: MEM0_PASS2_RESPONSE_SCHEMA,
          tools: [reconcileTool],
          maxToolCalls: 1,
          messages: [
            { role: 'system', content: buildMem0Pass2SystemPrompt(true) },
            { role: 'user', content: pass2UserPrompt },
          ],
        },
        {
          model: target.modelId,
          rawMode: true,
          temperature: 0,
          responseSchema: MEM0_PASS2_RESPONSE_SCHEMA,
          messages: [
            { role: 'system', content: buildMem0Pass2SystemPrompt(false) },
            { role: 'user', content: pass2UserPrompt },
          ],
        },
        controller.signal,
      );

      if (controller.signal.aborted) {
        return { ...this.emptyResult(input.threadId, started, engineUsed), aborted: true };
      }

      const reconciled =
        toolReconciled ??
        parseMem0Pass2Output(pass2Res.choices[0]?.message?.content ?? '', extracted);

      if (reconciled.factOps.length === 0 && reconciled.relationOps.length === 0) {
        const res = this.emptyResult(input.threadId, started, engineUsed);
        this.lastResult.set(res);
        this.statusMessage.set('Memory already up to date.');
        return res;
      }

      const applied = await this.memory.applyMem0Batch({
        threadId: input.threadId,
        personaId,
        factOps: reconciled.factOps,
        relationOps: reconciled.relationOps,
      });

      const result: Mem0ConsolidationResult = {
        threadId: input.threadId,
        ...applied,
        durationMs: Math.max(0, Math.round(performance.now() - started)),
        engineUsed,
      };
      this.lastResult.set(result);
      this.statusMessage.set(
        `Consolidated: +${applied.factsAdded}/~${applied.factsUpdated}/-${applied.factsDeleted} facts, +${applied.relationsAdded}/~${applied.relationsUpdated} links`,
      );
      return result;
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        return { ...this.emptyResult(input.threadId, started, engineUsed), aborted: true };
      }
      const message = err instanceof Error ? err.message : String(err);
      const res = this.emptyResult(input.threadId, started, engineUsed, message);
      this.lastResult.set(res);
      this.statusMessage.set(`Consolidation failed: ${message}`);
      return res;
    } finally {
      if (this.activeController === controller) {
        this.activeController = null;
        this.isConsolidating.set(false);
      }
    }
  }

  private async runWithNativeToolFallback(
    engine: ModelInferenceEngine,
    nativeToolRequest: Parameters<ModelInferenceEngine['chat']['completion']>[0],
    jsonFallbackRequest: Parameters<ModelInferenceEngine['chat']['completion']>[0],
    signal: AbortSignal,
  ) {
    try {
      return await engine.chat.completion(nativeToolRequest, { signal });
    } catch (err) {
      if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      console.warn(
        '[Mem0Consolidator] Native tool call failed; retrying with JSON structured output fallback:',
        err,
      );
      return await engine.chat.completion(jsonFallbackRequest, { signal });
    }
  }

  private selectEngine(
    activeModelId: string,
    preferBuiltInAi: boolean,
  ): { readonly engine: ModelInferenceEngine; readonly modelId: string; readonly kind: 'built-in-ai' | 'active' } | null {
    if (preferBuiltInAi && this.builtInAi.status() === 'ready') {
      return {
        engine: this.builtInAi,
        modelId: this.builtInAi.activeModelId() ?? 'gemini-nano-prompt',
        kind: 'built-in-ai',
      };
    }
    if (this.liteRt.status() === 'ready' && this.liteRt.activeModelId()) {
      return {
        engine: this.liteRt,
        modelId: this.liteRt.activeModelId()!,
        kind: 'active',
      };
    }
    if (this.builtInAi.status() === 'ready') {
      return {
        engine: this.builtInAi,
        modelId: this.builtInAi.activeModelId() ?? 'gemini-nano-prompt',
        kind: 'built-in-ai',
      };
    }
    if (activeModelId.includes('gemini-nano')) {
      return { engine: this.builtInAi, modelId: activeModelId, kind: 'built-in-ai' };
    }
    return null;
  }

  private extractPlainMessages(
    messages: readonly ChatMessage[],
  ): { readonly role: 'user' | 'assistant'; readonly content: string }[] {
    const out: { readonly role: 'user' | 'assistant'; readonly content: string }[] = [];
    for (const m of messages) {
      if (m.role === 'user') {
        const text = (m.content ?? '').trim();
        if (text) out.push({ role: 'user', content: text });
      } else if (m.role === 'assistant') {
        const branch = m.branches?.[m.activeBranchIndex ?? 0];
        const text = (branch?.content ?? m.content ?? '').trim();
        if (text) out.push({ role: 'assistant', content: text });
      }
    }
    return out;
  }

  private emptyResult(
    threadId: string,
    started: number,
    engineUsed: 'built-in-ai' | 'active' | 'none',
    error?: string,
  ): Mem0ConsolidationResult {
    return {
      threadId,
      factsAdded: 0,
      factsUpdated: 0,
      factsDeleted: 0,
      relationsAdded: 0,
      relationsUpdated: 0,
      relationsDeleted: 0,
      durationMs: Math.max(0, Math.round(performance.now() - started)),
      engineUsed,
      ...(error ? { error } : {}),
    };
  }
}
