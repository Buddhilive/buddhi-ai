import { isWebGpuRecoverableError } from '../ai-engines/litert-lm-engine.service';
import type { OpenAiChatMessage } from '../ai-engines/ai-engine.types';
import { FACTORY_BUILTIN_CAPABILITY_NODES } from './factory-capability-seed';
import type { FactoryHarnessService } from './factory-harness.service';
import type { FactoryLlmAdapter } from './factory-orchestrator.service';
import type { FactoryPersistenceService } from './factory-persistence.service';
import {
  FACTORY_MAX_CONTEXT_WINDOW,
  formatAstSignaturesForPrompt,
  formatCapabilitiesForPrompt,
  inferLanguageFromPath,
} from './factory-protocol';
import type {
  FactoryAstSymbolRecord,
  FactoryBenchmarkTask,
  FactoryFileRecord,
  FactoryProject,
  FactoryTurnTelemetry,
} from './factory.types';

export const BASELINE_MAX_TURNS = 18;
const BASELINE_MAX_INPUT_TOKENS = 7_000; // Leaves ~1,192 tokens generation headroom inside 8,192 window

export interface BaselineArmRunResult {
  readonly files: readonly FactoryFileRecord[];
  readonly turnCount: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly maxInputTokens: number;
  readonly prefillMs: number;
  readonly decodeMs: number;
  readonly webgpuRecoveries: number;
  readonly unrecoveredWebgpuCrashes: number;
}

interface ParsedBaselineAction {
  readonly action: 'write_file' | 'done';
  readonly path?: string;
  readonly content?: string;
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function makeMetricId(): string {
  return `metric:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Formats ALL built-in capability schemas eagerly for the B1 static-prompt baseline.
 */
export function buildEagerCapabilityDump(): string {
  return FACTORY_BUILTIN_CAPABILITY_NODES.map(
    (node) =>
      `[${node.kind.toUpperCase()}] ${node.name}: ${node.description}\n${JSON.stringify(node.payload)}`,
  ).join('\n\n');
}

/**
 * Truncates a FIFO chat history so total estimated tokens stay under the rolling 8K window.
 */
export function trimFifoHistoryToBudget(
  systemPrompt: string,
  history: readonly OpenAiChatMessage[],
  maxTokens = BASELINE_MAX_INPUT_TOKENS,
): OpenAiChatMessage[] {
  const sysTokens = estimateTokens(systemPrompt);
  const remaining = Math.max(512, maxTokens - sysTokens);
  const kept: OpenAiChatMessage[] = [];
  let used = 0;

  for (let i = history.length - 1; i >= 0; i--) {
    const msg = history[i];
    const content = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content);
    const cost = estimateTokens(content) + 6;
    if (kept.length > 0 && used + cost > remaining) {
      break;
    }
    kept.push(msg);
    used += cost;
  }

  kept.reverse();
  return kept;
}

/**
 * Parses a B1/B2 model response expecting either JSON action or fenced code block.
 */
export function parseBaselineAction(raw: string): ParsedBaselineAction | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const jsonMatch =
    trimmed.match(/```json\s*([\s\S]*?)```/i) ?? trimmed.match(/(\{[\s\S]*\})/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]) as Record<string, unknown>;
      if (parsed['action'] === 'done' || parsed['done'] === true) {
        return { action: 'done' };
      }
      if (typeof parsed['path'] === 'string' && typeof parsed['content'] === 'string') {
        return {
          action: 'write_file',
          path: parsed['path'].trim().replace(/^\.\/+/, ''),
          content: parsed['content'],
        };
      }
    } catch {
      // Fall through to heuristic parsing
    }
  }

  if (/\bDONE\b/i.test(trimmed) && trimmed.length < 120) {
    return { action: 'done' };
  }

  const fileHeader = trimmed.match(/(?:file|path)\s*:\s*`?([a-zA-Z0-9_./-]+\.[a-zA-Z0-9]+)`?/i);
  const codeBlock = trimmed.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/);
  if (fileHeader && codeBlock) {
    return {
      action: 'write_file',
      path: fileHeader[1].trim().replace(/^\.\/+/, ''),
      content: codeBlock[1],
    };
  }

  return null;
}

/**
 * Runs the flat FIFO baseline loop for Phase 6 ablation arms:
 * - `B1`: Static 8K prompt + rolling FIFO history + eager dump of all capability schemas.
 * - `B2`: Rolling FIFO history + 1-hop PGlite Capability Subgraph + web-tree-sitter AST signatures.
 */
export async function runFlatFifoBaselineArm(params: {
  readonly arm: 'B1' | 'B2';
  readonly project: FactoryProject;
  readonly task: FactoryBenchmarkTask;
  readonly llm: FactoryLlmAdapter;
  readonly harness: FactoryHarnessService;
  readonly persistence: FactoryPersistenceService;
  readonly signal?: AbortSignal;
  readonly turnTimeoutMs?: number;
  readonly maxWebGpuRecoveries?: number;
  readonly maxTurns?: number;
  readonly onProgress?: (info: {
    readonly turn: number;
    readonly maxTurns: number;
    readonly filesWritten: number;
    readonly streamedChars: number;
  }) => void;
}): Promise<BaselineArmRunResult> {
  const { arm, project, task, llm, harness, persistence } = params;
  const maxTurns = Math.max(
    1,
    Math.min(BASELINE_MAX_TURNS, params.maxTurns ?? task.expectedFileCountRange[1] + 4),
  );
  const maxRecoveries = Math.max(0, params.maxWebGpuRecoveries ?? 2);
  const turnTimeoutMs = params.turnTimeoutMs ?? 0;

  await harness.seedCapabilities().catch(() => undefined);
  await llm.ensureModelReady(project.modelId, params.signal);

  const eagerDump = arm === 'B1' ? buildEagerCapabilityDump() : '';
  const history: OpenAiChatMessage[] = [
    {
      role: 'user',
      content: [
        `Implement the following project one file per turn:`,
        `Title: ${task.title}`,
        `Brief:\n${task.brief}`,
        `Required exports: ${task.requiredExports.join(', ')}`,
        `Respond with JSON: {"action":"write_file","path":"src/...","content":"..."} or {"action":"done"} when all files are complete.`,
      ].join('\n\n'),
    },
  ];

  const writtenFiles = new Map<string, FactoryFileRecord>();
  let turnCount = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let maxInputTokens = 0;
  let prefillMs = 0;
  let decodeMs = 0;
  let webgpuRecoveries = 0;
  let unrecoveredWebgpuCrashes = 0;
  let consecutiveInvalidTurns = 0;

  for (let turn = 0; turn < maxTurns; turn++) {
    if (params.signal?.aborted) {
      throw new DOMException('Baseline benchmark run aborted.', 'AbortError');
    }

    params.onProgress?.({
      turn: turn + 1,
      maxTurns,
      filesWritten: writtenFiles.size,
      streamedChars: 0,
    });

    let systemPrompt: string;
    if (arm === 'B1') {
      systemPrompt = [
        'You are a software engineer building a multi-file project inside an 8K context window.',
        'All available tools, skills, and rules:',
        eagerDump,
      ].join('\n\n');
    } else {
      // B2: 1-hop Capability Subgraph + web-tree-sitter AST signatures
      const [capRes, astHits] = await Promise.all([
        harness
          .hydrateCapabilities({
            query: `${task.title} ${task.runtime} ${task.brief.slice(0, 240)}`,
            context: {
              phase: 'coding',
              role: 'engineer',
              language: task.runtime === 'python' ? 'python' : 'typescript',
              compute_mode: project.computeMode,
              flags: [],
            },
            tokenBudget: 800,
          })
          .catch(() => ({ nodes: [], totalTokens: 0, prunedIds: [] })),
        writtenFiles.size > 0
          ? harness
              .searchAstHybrid({
                projectId: project.id,
                query: task.requiredExports.join(' ') || task.title,
                limit: 20,
              })
              .catch(() => [])
          : Promise.resolve([]),
      ]);

      const capText = formatCapabilitiesForPrompt(capRes.nodes);
      const astSymbols: FactoryAstSymbolRecord[] = astHits.map((h) => h.symbol);
      const astText = formatAstSignaturesForPrompt(astSymbols);
      systemPrompt = [
        'You are a software engineer building a multi-file project.',
        capText ? `Scoped Capabilities:\n${capText}` : '',
        astText ? `Current AST Signatures:\n${astText}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    }

    const fifoMessages = trimFifoHistoryToBudget(systemPrompt, history);
    const fullMessages: OpenAiChatMessage[] = [
      { role: 'system', content: systemPrompt },
      ...fifoMessages,
    ];
    const estimatedInput = fullMessages.reduce(
      (sum, m) => sum + estimateTokens(typeof m.content === 'string' ? m.content : ''),
      0,
    );

    const started = performance.now();
    let responseText = '';
    let resolvedInputTokens = estimatedInput;
    let resolvedOutputTokens = 0;
    let turnPrefill = 0;
    let turnDecode = 0;

    let completed = false;
    while (!completed) {
      const turnController = new AbortController();
      const onParentAbort = () => turnController.abort(params.signal?.reason);
      params.signal?.addEventListener('abort', onParentAbort, { once: true });
      let timedOut = false;
      const timer =
        turnTimeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              turnController.abort(new Error(`WebGPU turn timed out after ${turnTimeoutMs}ms`));
            }, turnTimeoutMs)
          : null;

      try {
        let streamedChars = 0;
        const res = await llm.complete(
          {
            model: project.modelId,
            rawMode: true,
            temperature: 0.2,
            messages: fullMessages,
          },
          {
            signal: turnController.signal,
            onChunk: (chunk) => {
              streamedChars += chunk.length;
              params.onProgress?.({
                turn: turn + 1,
                maxTurns,
                filesWritten: writtenFiles.size,
                streamedChars,
              });
            },
          },
        );
        responseText = res.choices[0]?.message?.content ?? '';
        const elapsed = Math.max(1, Math.round(performance.now() - started));
        resolvedInputTokens =
          res.telemetry?.inputTokens ?? res.usage?.prompt_tokens ?? estimatedInput;
        resolvedOutputTokens =
          res.telemetry?.outputTokens ??
          res.usage?.completion_tokens ??
          estimateTokens(responseText);
        turnPrefill = res.telemetry?.prefillMs ?? Math.round(elapsed * 0.3);
        turnDecode = res.telemetry?.decodeMs ?? Math.max(1, elapsed - turnPrefill);
        completed = true;
      } catch (err) {
        const normalized = timedOut
          ? new Error(`WebGPU inference timeout after ${turnTimeoutMs}ms`)
          : err;
        if (params.signal?.aborted && !timedOut) {
          throw err;
        }
        if (isWebGpuRecoverableError(normalized) && webgpuRecoveries < maxRecoveries) {
          webgpuRecoveries += 1;
          if (llm.recycleModel) {
            await llm.recycleModel(project.modelId, params.signal);
          } else {
            await llm.flushConversation(params.signal).catch(() => undefined);
            await llm.ensureModelReady(project.modelId, params.signal);
          }
          continue;
        }
        if (isWebGpuRecoverableError(normalized)) {
          unrecoveredWebgpuCrashes += 1;
        }
        throw normalized;
      } finally {
        if (timer !== null) clearTimeout(timer);
        params.signal?.removeEventListener('abort', onParentAbort);
      }
    }

    turnCount += 1;
    totalInputTokens += resolvedInputTokens;
    totalOutputTokens += resolvedOutputTokens;
    maxInputTokens = Math.max(maxInputTokens, resolvedInputTokens);
    prefillMs += turnPrefill;
    decodeMs += turnDecode;

    const metric: FactoryTurnTelemetry = {
      id: makeMetricId(),
      projectId: project.id,
      phase: 'coding',
      role: 'engineer',
      inputTokens: Math.min(FACTORY_MAX_CONTEXT_WINDOW, resolvedInputTokens),
      outputTokens: resolvedOutputTokens,
      prefillMs: turnPrefill,
      decodeMs: turnDecode,
      rlmDepth: 0,
      createdAt: Date.now(),
    };
    await persistence.recordTurnMetric(metric).catch(() => undefined);

    history.push({ role: 'assistant', content: responseText });

    const action = parseBaselineAction(responseText);
    if (!action) {
      consecutiveInvalidTurns += 1;
      if (consecutiveInvalidTurns >= 3) {
        break;
      }
      history.push({
        role: 'user',
        content:
          'Invalid response format. Reply with JSON {"action":"write_file","path":"...","content":"..."} or {"action":"done"}.',
      });
      continue;
    }

    consecutiveInvalidTurns = 0;

    if (action.action === 'done') {
      break;
    }

    if (action.path && typeof action.content === 'string') {
      const language = inferLanguageFromPath(action.path);
      const fileRecord: FactoryFileRecord = {
        id: `file:${project.id}:${action.path}`,
        projectId: project.id,
        path: action.path,
        language,
        content: action.content,
        astStatus: 'pending',
        verified: false,
        updatedAt: Date.now(),
      };
      await persistence.upsertFile(fileRecord);
      writtenFiles.set(action.path, fileRecord);

      if (arm === 'B2') {
        await harness
          .indexFileAst(project.id, { path: action.path, language, content: action.content })
          .catch(() => undefined);
      }

      history.push({
        role: 'user',
        content: `Saved ${action.path} (${writtenFiles.size} file(s) written). Write the next file or {"action":"done"}.`,
      });
    }
  }

  return {
    files: Array.from(writtenFiles.values()),
    turnCount,
    totalInputTokens,
    totalOutputTokens,
    maxInputTokens,
    prefillMs,
    decodeMs,
    webgpuRecoveries,
    unrecoveredWebgpuCrashes,
  };
}
