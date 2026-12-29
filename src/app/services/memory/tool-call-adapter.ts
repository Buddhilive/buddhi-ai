import type { EngineToolDefinition } from '../ai-engines/ai-engine.types';
import { getLoadedFactoryWasm } from '../software-factory/factory-wasm-bridge';
import type {
  MemGptExecutionMode,
  MemGptToolCall,
  MemGptToolResult,
} from './memory.types';

function requireWasm() {
  const wasm = getLoadedFactoryWasm();
  if (!wasm) {
    throw new Error(
      'Rust WASM memory kernel (factory-core) is not initialized. Call ensureFactoryWasm() first.',
    );
  }
  return wasm;
}

export const MEMGPT_NATIVE_TOOL_DEFINITIONS: readonly (EngineToolDefinition & {
  readonly name: Exclude<MemGptToolCall['tool'], 'send_message'>;
})[] = [
  {
    name: 'core_memory_append',
    description: 'Append durable information to a Core Memory block ("human" or "persona").',
    parameters: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          enum: ['human', 'persona'],
          description: 'Target core memory block label.',
        },
        content: {
          type: 'string',
          description: 'Concise text to append to the core memory block.',
        },
      },
      required: ['label', 'content'],
    },
  },
  {
    name: 'core_memory_replace',
    description: 'Replace an outdated substring in a Core Memory block ("human" or "persona").',
    parameters: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          enum: ['human', 'persona'],
          description: 'Target core memory block label.',
        },
        old_content: {
          type: 'string',
          description: 'Existing substring to replace.',
        },
        new_content: {
          type: 'string',
          description: 'Updated replacement text.',
        },
      },
      required: ['label', 'old_content', 'new_content'],
    },
  },
  {
    name: 'archival_memory_insert',
    description: 'Store a durable long-term fact or note in Archival Memory.',
    parameters: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'Durable fact or note to persist.',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional categorization tags.',
        },
      },
      required: ['content'],
    },
  },
  {
    name: 'archival_memory_search',
    description: 'Search long-term Archival Memory for relevant facts or notes.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query keywords.',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of results to return (default 5).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'recall_memory_search',
    description: 'Search earlier conversation messages in Recall Memory for this thread.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query keywords.',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of messages to return (default 5).',
        },
      },
      required: ['query'],
    },
  },
];

/**
 * Resolves whether the active model should run MemGPT in capable (self-editing +
 * tool-calling) mode or deterministic system-managed fallback mode via Rust/WASM.
 */
export function resolveMemGptExecutionMode(modelId: string): MemGptExecutionMode {
  return requireWasm().resolveMemGptMode(modelId);
}

export function buildMemGptNativeInstructions(pressureWarning: boolean): string {
  const warningLine = pressureWarning
    ? '\n[MEMORY PRESSURE WARNING: Context is above 70% capacity. Persist important facts with core_memory_append or archival_memory_insert now.]'
    : '';
  return (
    `You have OS-style virtual memory managed via your memory tools (core_memory_append, core_memory_replace, archival_memory_insert, archival_memory_search, recall_memory_search).\n` +
    `Call a memory tool only when you need to read or update memory. Otherwise answer the user directly.` +
    warningLine
  );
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
  return requireWasm().parseMemGptToolCalls(raw);
}

export function formatToolResultsObservation(results: readonly MemGptToolResult[]): string {
  return requireWasm().formatToolResultsObservation(results);
}

/**
 * Lightweight heuristic to extract user-stated durable facts for fallback mode
 * via the shared Rust/WASM kernel without requiring an extra LLM call.
 */
export function extractSalientFactHeuristic(userPrompt: string): string | null {
  return requireWasm().extractSalientFactHeuristic(userPrompt);
}
