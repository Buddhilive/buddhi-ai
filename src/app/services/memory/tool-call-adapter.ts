import type {
  MemGptExecutionMode,
  MemGptToolCall,
  MemGptToolResult,
} from './memory.types';

const MEM_CALL_PATTERN = /<mem_call>\s*([\s\S]*?)\s*<\/mem_call>/gi;

const ALLOWED_TOOLS = new Set<MemGptToolCall['tool']>([
  'core_memory_append',
  'core_memory_replace',
  'archival_memory_insert',
  'archival_memory_search',
  'recall_memory_search',
  'send_message',
]);

/**
 * Resolves whether the active model should run MemGPT in capable (self-editing +
 * heartbeat loop) mode or deterministic system-managed fallback mode.
 */
export function resolveMemGptExecutionMode(modelId: string): MemGptExecutionMode {
  const normalized = modelId.toLowerCase();
  // Small/nano on-device models default to deterministic system-managed fallback.
  if (
    normalized.includes('nano') ||
    normalized.includes('built-in') ||
    normalized.includes('e2b')
  ) {
    return 'fallback';
  }
  return 'capable';
}

export function buildMemGptProtocolInstructions(pressureWarning: boolean): string {
  const warningLine = pressureWarning
    ? '\n[MEMORY PRESSURE WARNING: Context is above 70% capacity. Persist important facts with core_memory_append or archival_memory_insert now.]'
    : '';
  return (
    `You have OS-style virtual memory managed with optional <mem_call> JSON blocks.\n` +
    `Available tools:\n` +
    `- core_memory_append: {"tool":"core_memory_append","args":{"label":"human|persona","content":"..."},"heartbeat":true}\n` +
    `- core_memory_replace: {"tool":"core_memory_replace","args":{"label":"human|persona","old_content":"...","new_content":"..."},"heartbeat":true}\n` +
    `- archival_memory_insert: {"tool":"archival_memory_insert","args":{"content":"...","tags":["..."]},"heartbeat":true}\n` +
    `- archival_memory_search: {"tool":"archival_memory_search","args":{"query":"...","limit":5},"heartbeat":true}\n` +
    `- recall_memory_search: {"tool":"recall_memory_search","args":{"query":"...","limit":5},"heartbeat":true}\n` +
    `Only emit <mem_call>...</mem_call> when you need to read or update memory. Otherwise respond normally to the user.` +
    warningLine
  );
}

export interface ParsedMemGptOutput {
  readonly calls: readonly MemGptToolCall[];
  readonly visibleText: string;
}

export function parseMemGptToolCalls(raw: string): ParsedMemGptOutput {
  const calls: MemGptToolCall[] = [];
  const visibleText = raw
    .replace(MEM_CALL_PATTERN, (_match, jsonBody: string) => {
      try {
        const parsed = JSON.parse(jsonBody.trim()) as Partial<MemGptToolCall>;
        if (parsed && typeof parsed.tool === 'string' && ALLOWED_TOOLS.has(parsed.tool)) {
          calls.push({
            tool: parsed.tool,
            args:
              parsed.args && typeof parsed.args === 'object' && !Array.isArray(parsed.args)
                ? parsed.args
                : {},
            heartbeat: parsed.heartbeat === true,
          });
        }
      } catch {
        // Malformed tool block is safely stripped without crashing the turn.
      }
      return '';
    })
    .trim();

  return { calls, visibleText };
}

export function formatToolResultsObservation(results: readonly MemGptToolResult[]): string {
  return results
    .map((r) => {
      const payload = r.ok ? JSON.stringify(r.output) : `ERROR: ${r.error ?? 'Unknown error'}`;
      return `<mem_result tool="${r.tool}" ok="${r.ok}">\n${payload}\n</mem_result>`;
    })
    .join('\n');
}

/**
 * Lightweight heuristic to extract user-stated durable facts for fallback mode
 * without requiring an extra LLM call on small on-device models.
 */
export function extractSalientFactHeuristic(userPrompt: string): string | null {
  const trimmed = userPrompt.trim();
  if (trimmed.length < 18 || trimmed.length > 400) return null;
  if (
    /\b(remember that|my name is|i prefer|i work (as|at|on)|i live in|always use|never use|please note)\b/i.test(
      trimmed,
    )
  ) {
    return trimmed;
  }
  return null;
}
