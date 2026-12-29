import type { EngineToolDefinition } from '../ai-engines/ai-engine.types';

export const PATCH_FILE_TOOL: EngineToolDefinition = {
  name: 'patch_file',
  description:
    'Replace one exact existing code block in a project file. Do NOT include "N|" line-number prefixes in search or replace.',
  parameters: {
    type: 'object',
    required: ['path', 'search', 'replace'],
    properties: {
      path: { type: 'string', description: 'Workspace-relative path of the existing file to patch.' },
      search: { type: 'string', description: 'Exact existing lines to replace (no N| prefixes).' },
      replace: { type: 'string', description: 'Replacement lines (no N| prefixes).' },
      bugLesson: { type: 'string', description: 'Optional 1-sentence lesson describing the root cause.' },
    },
  },
};

export const WRITE_FILE_TOOL: EngineToolDefinition = {
  name: 'write_file',
  description: 'Rewrite the complete source content of an existing project file.',
  parameters: {
    type: 'object',
    required: ['path', 'content'],
    properties: {
      path: { type: 'string', description: 'Workspace-relative path of the file to write.' },
      language: { type: 'string', description: 'Optional language identifier (e.g. typescript, tsx, css).' },
      content: { type: 'string', description: 'Complete valid source code for the file (not a JSON envelope).' },
      bugLesson: { type: 'string', description: 'Optional 1-sentence lesson describing the root cause.' },
    },
  },
};

export const LOAD_SKILL_TOOL: EngineToolDefinition = {
  name: 'load_skill',
  description: 'Load full instructions for one or more capability graph skills before fixing.',
  parameters: {
    type: 'object',
    required: ['skillIds'],
    properties: {
      skillIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Skill IDs such as "skill:nextjs-troubleshooting-diagnostics".',
      },
    },
  },
};

export const INSPECT_AST_TOOL: EngineToolDefinition = {
  name: 'inspect_ast',
  description: 'Inspect AST symbols, dependency edges, or a file slice.',
  parameters: {
    type: 'object',
    required: ['query'],
    properties: {
      query: {
        type: 'object',
        required: ['kind'],
        properties: {
          kind: {
            type: 'string',
            enum: ['read_file_slice', 'find_symbol', 'get_edges'],
          },
          path: { type: 'string' },
          symbol: { type: 'string' },
          startLine: { type: 'integer' },
          endLine: { type: 'integer' },
        },
      },
    },
  },
};

export const FIX_ACTION_TOOLS: readonly EngineToolDefinition[] = [
  PATCH_FILE_TOOL,
  WRITE_FILE_TOOL,
  LOAD_SKILL_TOOL,
  INSPECT_AST_TOOL,
];

export type FixToolMode = 'patch' | 'rewrite' | 'all';

/**
 * Returns only the action tools valid for the current fix-loop state,
 * shrinking prompt overhead and preventing invalid escalations.
 */
export function getFixToolsForMode(
  mode: FixToolMode,
  options?: { readonly allowRlm?: boolean; readonly allowLoadSkill?: boolean },
): EngineToolDefinition[] {
  const allowRlm = options?.allowRlm ?? false;
  const allowLoadSkill = options?.allowLoadSkill ?? false;

  if (mode === 'rewrite') {
    return [WRITE_FILE_TOOL];
  }
  const tools: EngineToolDefinition[] = [PATCH_FILE_TOOL, WRITE_FILE_TOOL];
  if (allowLoadSkill) tools.push(LOAD_SKILL_TOOL);
  if (allowRlm) tools.push(INSPECT_AST_TOOL);
  return tools;
}
