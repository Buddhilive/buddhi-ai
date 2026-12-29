import { inject, Injectable } from '@angular/core';
import { nanoid } from 'nanoid';
import type { ChatMessage, ChatTraceEvent, ChatTraceSpan } from '../../features/chat/chat.models';
import type { EngineTool } from '../ai-engines/ai-engine.types';
import { SettingsService } from '../settings.service';
import { ensureFactoryWasm } from '../software-factory/factory-wasm-bridge';
import { computeContextBudget, formatCoreMemoryBlockXml, truncateToTokenBudget } from './context-budget';
import { MemoryService } from './memory.service';
import type {
  ContextBudgetBreakdown,
  CoreMemoryBlock,
  MemGptExecutionMode,
  MemGptToolCall,
  MemGptToolResult,
} from './memory.types';
import {
  buildMemGptNativeInstructions,
  buildMemGptProtocolInstructions,
  extractSalientFactHeuristic,
  formatToolResultsObservation,
  MEMGPT_NATIVE_TOOL_DEFINITIONS,
  parseMemGptToolCalls,
  resolveMemGptExecutionMode,
} from './tool-call-adapter';

export interface MemGptPreTurnContext {
  readonly mode: MemGptExecutionMode;
  readonly coreBlocks: readonly CoreMemoryBlock[];
  readonly systemMemorySection: string;
  readonly retrievedMemoryText: string;
  readonly budget: ContextBudgetBreakdown;
  readonly recallHits: number;
  readonly archivalHits: number;
  readonly graphHits?: number;
  readonly recallMode: 'hybrid' | 'fts' | 'recent';
  readonly archivalMode: 'hybrid' | 'fts' | 'recent';
}

@Injectable({ providedIn: 'root' })
export class MemGptOrchestratorService {
  private readonly memory = inject(MemoryService);
  private readonly settings = inject(SettingsService);

  resolveMode(modelId: string): MemGptExecutionMode {
    return resolveMemGptExecutionMode(modelId);
  }

  /**
   * Loads Core Memory + auto-retrieves relevant Recall & Archival entries,
   * computes the 20/15/15/50 token budget breakdown, and emits a `memory_load` span.
   */
  async prepareTurnContext(params: {
    readonly threadId: string;
    readonly modelId: string;
    readonly prompt: string;
    readonly baseSystemPrompt: string;
    readonly summaryText: string;
    readonly ragText: string;
    readonly fifoMessages: readonly ChatMessage[];
    readonly useNativeTools?: boolean;
    readonly onTraceEvent?: (event: ChatTraceEvent) => void;
  }): Promise<MemGptPreTurnContext> {
    const config = this.settings.memGpt();
    const mode = this.resolveMode(params.modelId);
    const spanId = `mem-load-${nanoid(8)}`;
    const startedMs = performance.now();
    const startedAt = new Date().toISOString();

    params.onTraceEvent?.({
      type: 'span-start',
      span: {
        id: spanId,
        kind: 'memory_load',
        name: 'MemGPT Memory Load',
        status: 'running',
        startedAt,
        input: { threadId: params.threadId, mode, query: params.prompt.slice(0, 200) },
      },
    });

    try {
      await ensureFactoryWasm();
      const memoryMode = config.mode ?? (config.enabled ? 'memgpt' : 'off');
      const useCoreAndRecall = memoryMode === 'memgpt' || memoryMode === 'hybrid';
      const useMem0g = memoryMode === 'mem0' || memoryMode === 'hybrid';

      const [coreBlocks, recallRes, archivalRes, graphHits] = await Promise.all([
        useCoreAndRecall ? this.memory.getCoreBlocks() : Promise.resolve([] as readonly CoreMemoryBlock[]),
        useCoreAndRecall
          ? this.memory.searchRecall({
              threadId: params.threadId,
              query: params.prompt,
              limit: 4,
            })
          : Promise.resolve({ items: [], mode: 'recent' as const, totalCount: 0 }),
        this.memory.searchArchival({
          query: params.prompt,
          threadId: params.threadId,
          useScopeFilter: useMem0g,
          includeInactive: false,
          limit: useMem0g ? 6 : 4,
        }),
        useMem0g
          ? this.memory.searchGraph({
              query: params.prompt,
              threadId: params.threadId,
              maxHops: config.mem0MaxGraphHops ?? 2,
              limit: 12,
            })
          : Promise.resolve([]),
      ]);

      const coreXml = useCoreAndRecall ? formatCoreMemoryBlockXml(coreBlocks) : '';
      const retrievedParts: string[] = [];
      if (archivalRes.items.length > 0) {
        const heading = useMem0g ? '[Long-Term Facts (Mem0)]' : '[Archival Memory]';
        retrievedParts.push(
          `${heading}\n${archivalRes.items
            .map((a) => (useMem0g ? `- [${a.scope ?? 'user'}] ${a.content}` : `- ${a.content}`))
            .join('\n')}`,
        );
      }
      if (graphHits.length > 0) {
        retrievedParts.push(
          `[Knowledge Graph Relations (Mem0g)]\n${graphHits
            .map((g) => `- ${g.sourceName} -[${g.relation}]-> ${g.targetName}`)
            .join('\n')}`,
        );
      }
      if (recallRes.items.length > 0) {
        const evictedHits = recallRes.items.filter((r) => r.evicted);
        if (evictedHits.length > 0) {
          retrievedParts.push(
            `[Recalled Earlier Messages]\n${evictedHits.map((r) => `- ${r.role}: ${r.content}`).join('\n')}`,
          );
        }
      }

      const rawRetrieved = [params.ragText, ...retrievedParts].filter(Boolean).join('\n\n');
      const fifoText = params.fifoMessages
        .map((m) => {
          if (m.role === 'user') return m.content ?? '';
          const branch = m.branches?.[m.activeBranchIndex ?? 0];
          return branch?.content ?? m.content ?? '';
        })
        .join('\n');

      const draftSystem = [params.baseSystemPrompt, coreXml].filter(Boolean).join('\n\n');
      const draftBudget = computeContextBudget({
        config,
        systemAndCoreText: draftSystem,
        summaryText: params.summaryText,
        retrievedText: rawRetrieved,
        fifoText,
      });

      const useNativeTools = params.useNativeTools !== false;
      const protocol =
        memoryMode === 'memgpt' && mode === 'capable'
          ? useNativeTools
            ? buildMemGptNativeInstructions(draftBudget.pressureLevel !== 'ok')
            : buildMemGptProtocolInstructions(draftBudget.pressureLevel !== 'ok')
          : '';
      const systemMemorySection = [coreXml, protocol].filter(Boolean).join('\n\n');
      const retrievedMemoryText = truncateToTokenBudget(
        retrievedParts.join('\n\n'),
        draftBudget.retrievedBudget,
      );

      const finalBudget = computeContextBudget({
        config,
        systemAndCoreText: [params.baseSystemPrompt, systemMemorySection].filter(Boolean).join('\n\n'),
        summaryText: params.summaryText,
        retrievedText: [params.ragText, retrievedMemoryText].filter(Boolean).join('\n\n'),
        fifoText,
      });

      const endedAt = new Date().toISOString();
      params.onTraceEvent?.({
        type: 'span-end',
        spanId,
        status: 'success',
        endedAt,
        durationMs: Math.max(0, performance.now() - startedMs),
        output: {
          mode,
          memoryMode,
          coreBlocksLoaded: coreBlocks.length,
          recallHits: recallRes.items.length,
          recallMode: recallRes.mode,
          archivalHits: archivalRes.items.length,
          archivalMode: archivalRes.mode,
          graphHits: graphHits.length,
        },
        metadata: { budget: finalBudget },
      });

      return {
        mode,
        coreBlocks,
        systemMemorySection,
        retrievedMemoryText,
        budget: finalBudget,
        recallHits: recallRes.items.length,
        archivalHits: archivalRes.items.length,
        graphHits: graphHits.length,
        recallMode: recallRes.mode,
        archivalMode: archivalRes.mode,
      };
    } catch (err) {
      const endedAt = new Date().toISOString();
      const message = err instanceof Error ? err.message : String(err);
      params.onTraceEvent?.({
        type: 'span-end',
        spanId,
        status: 'error',
        endedAt,
        durationMs: Math.max(0, performance.now() - startedMs),
        error: message,
      });
      throw err;
    }
  }

  /**
   * Builds native `EngineTool` definitions for MemGPT so capable engines execute memory
   * operations via native tool calling (AutoToolChat / Prompt API tools), emitting
   * `memory_tool` trace spans for each invocation.
   */
  buildNativeTools(params: {
    readonly threadId: string;
    readonly onTraceEvent?: (event: ChatTraceEvent) => void;
    readonly onToolExecuted?: (tool: MemGptToolCall['tool']) => void;
  }): readonly EngineTool[] {
    return MEMGPT_NATIVE_TOOL_DEFINITIONS.map((def) => ({
      name: def.name,
      description: def.description,
      parameters: def.parameters,
      execute: async (args: Readonly<Record<string, unknown>>) => {
        const [result] = await this.executeToolCalls({
          threadId: params.threadId,
          calls: [{ tool: def.name, args }],
          onTraceEvent: params.onTraceEvent,
        });
        params.onToolExecuted?.(def.name);
        if (!result) {
          return { ok: false, error: 'Memory tool returned no result.' };
        }
        return result.ok
          ? { ok: true, output: result.output }
          : { ok: false, error: result.error ?? 'Memory tool failed.' };
      },
    }));
  }

  /**
   * Executes parsed MemGPT tool calls against MemoryService, emitting a `memory_tool`
   * span for each tool call (nested under `parentSpanId` when inside a heartbeat).
   */
  async executeToolCalls(params: {
    readonly threadId: string;
    readonly calls: readonly MemGptToolCall[];
    readonly parentSpanId?: string;
    readonly onTraceEvent?: (event: ChatTraceEvent) => void;
  }): Promise<readonly MemGptToolResult[]> {
    const results: MemGptToolResult[] = [];
    for (const call of params.calls) {
      const spanId = `mem-tool-${nanoid(8)}`;
      const startedMs = performance.now();
      const startedAt = new Date().toISOString();

      params.onTraceEvent?.({
        type: 'span-start',
        span: {
          id: spanId,
          ...(params.parentSpanId ? { parentSpanId: params.parentSpanId } : {}),
          kind: 'memory_tool',
          name: `Tool: ${call.tool}`,
          status: 'running',
          startedAt,
          input: call.args,
        },
      });

      try {
        const output = await this.runSingleTool(params.threadId, call);
        const result: MemGptToolResult = { tool: call.tool, ok: true, output };
        results.push(result);
        params.onTraceEvent?.({
          type: 'span-end',
          spanId,
          status: 'success',
          endedAt: new Date().toISOString(),
          durationMs: Math.max(0, performance.now() - startedMs),
          output,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        results.push({ tool: call.tool, ok: false, output: null, error: message });
        params.onTraceEvent?.({
          type: 'span-end',
          spanId,
          status: 'error',
          endedAt: new Date().toISOString(),
          durationMs: Math.max(0, performance.now() - startedMs),
          error: message,
        });
      }
    }
    return results;
  }

  parseOutput(raw: string): { readonly calls: readonly MemGptToolCall[]; readonly visibleText: string } {
    return parseMemGptToolCalls(raw);
  }

  formatObservation(results: readonly MemGptToolResult[]): string {
    return formatToolResultsObservation(results);
  }

  /**
   * Indexes user/assistant messages into Recall memory and runs lightweight heuristic
   * fact extraction when enabled in fallback mode.
   */
  async postTurnSync(params: {
    readonly threadId: string;
    readonly userMessageId: string;
    readonly userPrompt: string;
    readonly assistantMessageId: string;
    readonly assistantContent: string;
    readonly mode: MemGptExecutionMode;
    readonly onTraceEvent?: (event: ChatTraceEvent) => void;
  }): Promise<void> {
    const now = Date.now();
    await this.memory.indexRecallMessages([
      {
        id: `${params.threadId}:${params.userMessageId}`,
        threadId: params.threadId,
        messageId: params.userMessageId,
        role: 'user',
        content: params.userPrompt,
        tokenCount: Math.ceil(params.userPrompt.length / 4),
        evicted: false,
        createdAt: now,
      },
      {
        id: `${params.threadId}:${params.assistantMessageId}`,
        threadId: params.threadId,
        messageId: params.assistantMessageId,
        role: 'assistant',
        content: params.assistantContent,
        tokenCount: Math.ceil(params.assistantContent.length / 4),
        evicted: false,
        createdAt: now + 1,
      },
    ]);

    const memoryMode = this.settings.memGpt().mode;
    if (memoryMode === 'memgpt' && params.mode === 'fallback' && this.settings.memGpt().autoExtract) {
      const fact = extractSalientFactHeuristic(params.userPrompt);
      if (fact) {
        await this.executeToolCalls({
          threadId: params.threadId,
          calls: [
            {
              tool: 'archival_memory_insert',
              args: { content: fact, tags: ['auto-extracted'] },
            },
          ],
          onTraceEvent: params.onTraceEvent,
        });
      }
    }
  }

  createHeartbeatSpan(iteration: number): ChatTraceSpan {
    return {
      id: `heartbeat-${iteration}-${nanoid(6)}`,
      kind: 'heartbeat',
      name: `Heartbeat #${iteration}`,
      status: 'running',
      startedAt: new Date().toISOString(),
      metadata: { iteration },
    };
  }

  private async runSingleTool(threadId: string, call: MemGptToolCall): Promise<unknown> {
    const args = call.args;
    switch (call.tool) {
      case 'core_memory_append': {
        const label = String(args['label'] ?? 'human');
        const content = String(args['content'] ?? '');
        return this.memory.appendCoreBlock(label, content);
      }
      case 'core_memory_replace': {
        const label = String(args['label'] ?? 'human');
        const oldContent = String(args['old_content'] ?? '');
        const newContent = String(args['new_content'] ?? '');
        return this.memory.replaceInCoreBlock(label, oldContent, newContent);
      }
      case 'archival_memory_insert': {
        const content = String(args['content'] ?? '');
        const tags = Array.isArray(args['tags']) ? args['tags'].map(String) : [];
        return this.memory.insertArchival(content, {
          threadId,
          tags,
          source: tags.includes('auto-extracted') ? 'extractor' : 'agent',
        });
      }
      case 'archival_memory_search': {
        const query = String(args['query'] ?? '');
        const limit = typeof args['limit'] === 'number' ? args['limit'] : 5;
        return this.memory.searchArchival({ query, limit });
      }
      case 'recall_memory_search': {
        const query = String(args['query'] ?? '');
        const limit = typeof args['limit'] === 'number' ? args['limit'] : 5;
        return this.memory.searchRecall({ threadId, query, limit });
      }
      case 'send_message': {
        return { message: String(args['content'] ?? '') };
      }
    }
  }
}
