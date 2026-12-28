import { sanitizeFactoryZipPath } from './factory-persistence.service';
import type {
  FactoryAstSymbolRecord,
  FactoryBlueprintDag,
  FactoryBlueprintFileNode,
  FactoryCapabilityHydratedNode,
  FactoryEpisodicNote,
  FactoryFileRecord,
  FactoryLogDigestResult,
  FactoryPackItem,
  FactoryPrdArtifact,
  FactoryProject,
  FactoryQaReportArtifact,
  FactoryRlmQuery,
} from './factory.types';

export const FACTORY_MAX_ACTIVE_INPUT_TOKENS = 5600;
export const FACTORY_MAX_CONTEXT_WINDOW = 8192;
export const FACTORY_MAX_RLM_DEPTH = 1;
export const FACTORY_MAX_QA_RETRIES = 3;

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export type CodingModelResponse =
  | { readonly kind: 'inspect_ast'; readonly query: FactoryRlmQuery }
  | { readonly kind: 'code'; readonly content: string };

export type QaModelAction =
  | { readonly action: 'inspect_ast'; readonly query: FactoryRlmQuery }
  | {
      readonly action: 'patch_file';
      readonly path: string;
      readonly search: string;
      readonly replace: string;
      readonly bugLesson?: string;
    }
  | {
      readonly action: 'write_file';
      readonly path: string;
      readonly language?: string;
      readonly content: string;
      readonly bugLesson?: string;
    };

export interface DagValidationResult {
  readonly ok: boolean;
  readonly dag?: FactoryBlueprintDag;
  readonly cyclePaths?: readonly string[];
  readonly error?: string;
}

export function inferLanguageFromPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'ts':
      return 'typescript';
    case 'tsx':
      return 'tsx';
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'jsx':
      return 'jsx';
    case 'py':
      return 'python';
    case 'json':
      return 'json';
    case 'html':
    case 'htm':
      return 'html';
    case 'css':
      return 'css';
    case 'md':
      return 'markdown';
    case 'rs':
      return 'rust';
    default:
      return 'text';
  }
}

/**
 * Extracts a JSON object from raw model output, supporting fenced ```json blocks
 * or balanced JSON objects embedded in brief prose.
 */
export function extractJsonObject(raw: string): ParseResult<Record<string, unknown>> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Model returned an empty response.' };
  }

  // 1. Direct parse
  try {
    const direct = JSON.parse(trimmed);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return { ok: true, value: direct as Record<string, unknown> };
    }
  } catch {
    // continue to fence / brace extraction
  }

  // 2. Markdown ```json ... ``` fence
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    const candidate = match[1].trim();
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ok: true, value: parsed as Record<string, unknown> };
      }
    } catch {
      // try next fence
    }
  }

  // 3. Balanced top-level `{ ... }` scan
  const start = trimmed.indexOf('{');
  if (start !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const slice = trimmed.slice(start, i + 1);
          try {
            const parsed = JSON.parse(slice);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              return { ok: true, value: parsed as Record<string, unknown> };
            }
          } catch {
            break;
          }
        }
      }
    }
  }

  return { ok: false, error: 'Response did not contain a valid JSON object.' };
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
}

export function parsePrdArtifact(raw: string): ParseResult<FactoryPrdArtifact> {
  const jsonRes = extractJsonObject(raw);
  if (!jsonRes.ok) return jsonRes;

  const obj = jsonRes.value;
  const goals = asStringArray(obj['goals']);
  const userStories = asStringArray(obj['userStories']);
  const acceptanceCriteria = asStringArray(obj['acceptanceCriteria']);
  const constraints = asStringArray(obj['constraints']);
  const clarifyingQuestions = asStringArray(obj['clarifyingQuestions']);

  if (goals.length === 0 || acceptanceCriteria.length === 0) {
    return {
      ok: false,
      error: 'PRD JSON must include non-empty "goals" and "acceptanceCriteria" string arrays.',
    };
  }

  return {
    ok: true,
    value: {
      goals,
      userStories,
      acceptanceCriteria,
      constraints,
      ...(clarifyingQuestions.length > 0 ? { clarifyingQuestions } : {}),
    },
  };
}

export function parseBlueprintDag(raw: string): ParseResult<FactoryBlueprintDag> {
  const jsonRes = extractJsonObject(raw);
  if (!jsonRes.ok) return jsonRes;

  const obj = jsonRes.value;
  const rawFiles = obj['files'];
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    return { ok: false, error: 'Blueprint JSON must include a non-empty "files" array.' };
  }

  const seenPaths = new Set<string>();
  const files: FactoryBlueprintFileNode[] = [];
  for (const entry of rawFiles) {
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: 'Every entry in "files" must be an object.' };
    }
    const rec = entry as Record<string, unknown>;
    const rawPath = typeof rec['path'] === 'string' ? rec['path'].trim() : '';
    if (!rawPath) {
      return { ok: false, error: 'Blueprint file node is missing a valid "path".' };
    }
    let safePath: string;
    try {
      safePath = sanitizeFactoryZipPath(rawPath);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (seenPaths.has(safePath)) {
      continue;
    }
    seenPaths.add(safePath);

    const language =
      typeof rec['language'] === 'string' && rec['language'].trim().length > 0
        ? rec['language'].trim().toLowerCase()
        : inferLanguageFromPath(safePath);
    const purpose =
      typeof rec['purpose'] === 'string' && rec['purpose'].trim().length > 0
        ? rec['purpose'].trim()
        : `Implement ${safePath}`;
    const dependencies = asStringArray(rec['dependencies']).map((dep) => {
      try {
        return sanitizeFactoryZipPath(dep);
      } catch {
        return dep;
      }
    });
    const exportsList = asStringArray(rec['exports']);

    files.push({
      path: safePath,
      language,
      purpose,
      dependencies,
      ...(exportsList.length > 0 ? { exports: exportsList } : {}),
    });
  }

  const interfaces = asStringArray(obj['interfaces']);
  const verificationCommand =
    typeof obj['verificationCommand'] === 'string' && obj['verificationCommand'].trim().length > 0
      ? obj['verificationCommand'].trim()
      : 'npm test';
  const decisions = asStringArray(obj['decisions']);

  return {
    ok: true,
    value: {
      files,
      interfaces,
      verificationCommand,
      decisions,
    },
  };
}

/**
 * Validates that a Blueprint DAG's internal file dependencies are acyclic and
 * returns a canonically topologically-sorted file list (dependencies first).
 */
export function validateAndSortBlueprintDag(dag: FactoryBlueprintDag): DagValidationResult {
  if (!dag.files || dag.files.length === 0) {
    return { ok: false, error: 'Blueprint DAG has no files.' };
  }

  const fileByPath = new Map<string, FactoryBlueprintFileNode>();
  const orderIndex = new Map<string, number>();
  dag.files.forEach((f, idx) => {
    fileByPath.set(f.path, f);
    orderIndex.set(f.path, idx);
  });

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  const normalizedDeps = new Map<string, string[]>();

  for (const file of dag.files) {
    inDegree.set(file.path, 0);
    dependents.set(file.path, []);
  }

  for (const file of dag.files) {
    const internalDeps = Array.from(
      new Set(file.dependencies.filter((dep) => fileByPath.has(dep) && dep !== file.path)),
    );
    if (file.dependencies.includes(file.path)) {
      return {
        ok: false,
        cyclePaths: [file.path],
        error: `Self-dependency cycle detected on "${file.path}".`,
      };
    }
    normalizedDeps.set(file.path, internalDeps);
    for (const dep of internalDeps) {
      dependents.get(dep)!.push(file.path);
      inDegree.set(file.path, (inDegree.get(file.path) ?? 0) + 1);
    }
  }

  // Kahn's algorithm preserving original relative order as tie-breaker
  const queue: string[] = dag.files
    .filter((f) => (inDegree.get(f.path) ?? 0) === 0)
    .map((f) => f.path);

  const sortedPaths: string[] = [];
  while (queue.length > 0) {
    queue.sort((a, b) => (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0));
    const current = queue.shift()!;
    sortedPaths.push(current);

    for (const next of dependents.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        queue.push(next);
      }
    }
  }

  if (sortedPaths.length !== dag.files.length) {
    const cyclePaths = dag.files
      .filter((f) => !sortedPaths.includes(f.path))
      .map((f) => f.path);
    return {
      ok: false,
      cyclePaths,
      error: `Blueprint DAG contains a dependency cycle involving: ${cyclePaths.join(', ')}`,
    };
  }

  const sortedFiles: FactoryBlueprintFileNode[] = sortedPaths.map((p) => {
    const orig = fileByPath.get(p)!;
    return {
      ...orig,
      dependencies: normalizedDeps.get(p) ?? [],
    };
  });

  return {
    ok: true,
    dag: {
      ...dag,
      files: sortedFiles,
    },
  };
}

function parseRlmQueryObject(raw: unknown): FactoryRlmQuery | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const kind = typeof obj['kind'] === 'string' ? obj['kind'].trim() : '';

  switch (kind) {
    case 'find_symbol': {
      const pattern = typeof obj['pattern'] === 'string' ? obj['pattern'].trim() : '';
      if (!pattern) return null;
      return {
        kind: 'find_symbol',
        pattern,
        ...(typeof obj['file_path'] === 'string' && obj['file_path'].trim()
          ? { file_path: obj['file_path'].trim() }
          : {}),
        ...(typeof obj['limit'] === 'number' ? { limit: obj['limit'] } : {}),
      };
    }
    case 'get_edges': {
      const symbolId = typeof obj['symbol_id'] === 'string' ? obj['symbol_id'].trim() : '';
      if (!symbolId) return null;
      return {
        kind: 'get_edges',
        symbol_id: symbolId,
        ...(typeof obj['limit'] === 'number' ? { limit: obj['limit'] } : {}),
      };
    }
    case 'read_file_slice': {
      const filePath = typeof obj['file_path'] === 'string' ? obj['file_path'].trim() : '';
      const startLine = Number(obj['start_line']);
      const endLine = Number(obj['end_line']);
      if (!filePath || !Number.isFinite(startLine) || !Number.isFinite(endLine)) return null;
      return {
        kind: 'read_file_slice',
        file_path: filePath,
        start_line: Math.max(1, Math.floor(startLine)),
        end_line: Math.max(1, Math.floor(endLine)),
      };
    }
    case 'read_only_sql': {
      const sql = typeof obj['sql'] === 'string' ? obj['sql'].trim() : '';
      if (!sql) return null;
      return {
        kind: 'read_only_sql',
        sql,
        ...(typeof obj['limit'] === 'number' ? { limit: obj['limit'] } : {}),
      };
    }
    default:
      return null;
  }
}

/**
 * Extracts code from a Coding phase turn, or recognizes a Depth-1 `inspect_ast` JSON request
 * when `allowRlm` is true.
 */
export function parseCodingResponse(raw: string, allowRlm: boolean): ParseResult<CodingModelResponse> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Model returned empty code output.' };
  }

  if (allowRlm) {
    const jsonAttempt = extractJsonObject(trimmed);
    if (jsonAttempt.ok) {
      const obj = jsonAttempt.value;
      const action = typeof obj['action'] === 'string' ? obj['action'].trim() : '';
      const rawQuery =
        action === 'inspect_ast'
          ? obj['query'] ?? obj
          : obj['inspect_ast'] && typeof obj['inspect_ast'] === 'object'
            ? obj['inspect_ast']
            : null;
      if (rawQuery) {
        const parsedQuery = parseRlmQueryObject(rawQuery);
        if (parsedQuery) {
          return { ok: true, value: { kind: 'inspect_ast', query: parsedQuery } };
        }
      }
    }
  }

  // Extract largest fenced code block if present
  const fenceRegex = /```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```/g;
  let bestBlock: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    const body = match[1];
    if (bestBlock === null || body.length > bestBlock.length) {
      bestBlock = body;
    }
  }

  if (bestBlock !== null) {
    const code = bestBlock.replace(/\s+$/, '\n');
    if (code.trim().length === 0) {
      return { ok: false, error: 'Code fence was empty.' };
    }
    return { ok: true, value: { kind: 'code', content: code } };
  }

  return { ok: true, value: { kind: 'code', content: trimmed + '\n' } };
}

export function parseQaActionResponse(raw: string): ParseResult<QaModelAction> {
  const jsonRes = extractJsonObject(raw);
  if (!jsonRes.ok) return jsonRes;

  const obj = jsonRes.value;
  const action = typeof obj['action'] === 'string' ? obj['action'].trim() : '';
  const bugLesson =
    typeof obj['bugLesson'] === 'string' && obj['bugLesson'].trim().length > 0
      ? obj['bugLesson'].trim()
      : undefined;

  if (action === 'inspect_ast') {
    const query = parseRlmQueryObject(obj['query'] ?? obj);
    if (!query) {
      return { ok: false, error: 'Invalid inspect_ast query payload.' };
    }
    return { ok: true, value: { action: 'inspect_ast', query } };
  }

  if (action === 'patch_file') {
    const rawPath = typeof obj['path'] === 'string' ? obj['path'].trim() : '';
    const search = typeof obj['search'] === 'string' ? obj['search'] : '';
    const replace = typeof obj['replace'] === 'string' ? obj['replace'] : '';
    if (!rawPath || !search) {
      return { ok: false, error: 'patch_file requires non-empty "path" and "search".' };
    }
    return {
      ok: true,
      value: {
        action: 'patch_file',
        path: sanitizeFactoryZipPath(rawPath),
        search,
        replace,
        bugLesson,
      },
    };
  }

  if (action === 'write_file') {
    const rawPath = typeof obj['path'] === 'string' ? obj['path'].trim() : '';
    const content = typeof obj['content'] === 'string' ? obj['content'] : '';
    if (!rawPath || !content.trim()) {
      return { ok: false, error: 'write_file requires non-empty "path" and "content".' };
    }
    const language =
      typeof obj['language'] === 'string' && obj['language'].trim().length > 0
        ? obj['language'].trim().toLowerCase()
        : undefined;
    return {
      ok: true,
      value: {
        action: 'write_file',
        path: sanitizeFactoryZipPath(rawPath),
        language,
        content,
        bugLesson,
      },
    };
  }

  return {
    ok: false,
    error: `Unsupported QA action "${action}". Expected "patch_file", "write_file", or "inspect_ast".`,
  };
}

export function formatCapabilitiesForPrompt(
  nodes: readonly FactoryCapabilityHydratedNode[],
): string {
  if (nodes.length === 0) return '';
  return nodes
    .map((node) => {
      const parts: string[] = [];
      if (typeof node.payload['playbook'] === 'string') {
        parts.push(node.payload['playbook']);
      } else if (typeof node.payload['rule'] === 'string') {
        parts.push(node.payload['rule']);
      } else {
        parts.push(JSON.stringify(node.payload));
      }
      if (typeof node.payload['starter_snippet'] === 'string' && node.payload['starter_snippet'].trim()) {
        parts.push(`Starter snippet:\n${node.payload['starter_snippet'].trim()}`);
      }
      if (typeof node.payload['verify_check'] === 'string' && node.payload['verify_check'].trim()) {
        parts.push(`Verification check: ${node.payload['verify_check'].trim()}`);
      }
      return `[${node.kind.toUpperCase()}:${node.name}] ${node.description}\n${parts.join('\n')}`;
    })
    .join('\n\n');
}

export function extractVerifyChecksFromCapabilities(
  nodes: readonly FactoryCapabilityHydratedNode[],
): readonly string[] {
  const checks = new Set<string>();
  for (const node of nodes) {
    const raw = node.payload['verify_check'];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      checks.add(raw.trim());
    }
  }
  return [...checks];
}

export function formatEpisodicNotesForPrompt(notes: readonly FactoryEpisodicNote[]): string {
  if (notes.length === 0) return '';
  return notes
    .map((n) => `- (${n.kind}, imp=${n.importance.toFixed(1)}) ${n.summary}`)
    .join('\n');
}

export function formatAstSignaturesForPrompt(
  symbols: readonly FactoryAstSymbolRecord[],
): string {
  if (symbols.length === 0) return '';
  const byFile = new Map<string, FactoryAstSymbolRecord[]>();
  for (const sym of symbols) {
    const list = byFile.get(sym.filePath) ?? [];
    list.push(sym);
    byFile.set(sym.filePath, list);
  }
  const blocks: string[] = [];
  for (const [filePath, list] of byFile) {
    const lines = list
      .sort((a, b) => a.startLine - b.startLine)
      .map((s) => `  L${s.startLine}: [${s.symbolKind}] ${s.signature}`);
    blocks.push(`File: ${filePath}\n${lines.join('\n')}`);
  }
  return blocks.join('\n\n');
}

export function buildRequirementsPackItems(params: {
  readonly project: FactoryProject;
  readonly capabilitiesText: string;
  readonly revisionFeedback?: string;
}): FactoryPackItem[] {
  const fileRange = params.project.preset === 'quick' ? '3-6 files' : '8-15 files';
  const items: FactoryPackItem[] = [
    {
      id: 'sop:pm_requirements',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: Product Manager (Software Factory Phase 1 — Requirements).',
        `TARGET PRESET: ${params.project.preset} (${fileRange}).`,
        'OUTPUT CONTRACT: Return ONLY valid JSON with keys:',
        '{ "goals": string[], "userStories": string[], "acceptanceCriteria": string[], "constraints": string[], "clarifyingQuestions"?: string[] }',
        'No markdown prose outside the JSON object.',
      ].join('\n'),
    },
  ];
  if (params.capabilitiesText) {
    items.push({
      id: 'cap:requirements',
      bucket: 'capabilities',
      priority: 80,
      content: params.capabilitiesText,
    });
  }
  items.push({
    id: 'work:brief',
    bucket: 'working',
    required: true,
    priority: 100,
    content: [
      `PROJECT TITLE: ${params.project.title}`,
      `USER BRIEF:\n${params.project.brief}`,
      params.revisionFeedback ? `USER REVISION FEEDBACK:\n${params.revisionFeedback}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  });
  return items;
}

export function buildArchitecturePackItems(params: {
  readonly project: FactoryProject;
  readonly prd: FactoryPrdArtifact;
  readonly capabilitiesText: string;
  readonly episodicText: string;
  readonly revisionFeedback?: string;
}): FactoryPackItem[] {
  const fileRange = params.project.preset === 'quick' ? '3-6 files' : '8-15 files';
  const items: FactoryPackItem[] = [
    {
      id: 'sop:architect_blueprint',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: Software Architect (Software Factory Phase 2 — Architecture Blueprint DAG).',
        `TARGET PRESET: ${params.project.preset} (${fileRange}).`,
        'Order files[] topologically: leaf types/utils first, entrypoints and tests last. No dependency cycles.',
        'OUTPUT CONTRACT: Return ONLY valid JSON:',
        '{ "files": [{ "path": string, "language": string, "purpose": string, "dependencies": string[], "exports"?: string[] }], "interfaces": string[], "verificationCommand": string, "decisions": string[] }',
      ].join('\n'),
    },
  ];
  if (params.capabilitiesText) {
    items.push({
      id: 'cap:architecture',
      bucket: 'capabilities',
      priority: 80,
      content: params.capabilitiesText,
    });
  }
  if (params.episodicText) {
    items.push({
      id: 'epi:architecture',
      bucket: 'episodic',
      priority: 70,
      content: `PRIOR DECISIONS & CONSTRAINTS:\n${params.episodicText}`,
    });
  }
  items.push({
    id: 'ast:prd',
    bucket: 'ast_blueprint',
    required: true,
    priority: 95,
    content: `APPROVED PRD:\n${JSON.stringify(params.prd, null, 2)}`,
  });
  items.push({
    id: 'work:arch_task',
    bucket: 'working',
    required: true,
    priority: 100,
    content: [
      `PROJECT: ${params.project.title} (computeMode=${params.project.computeMode})`,
      `BRIEF: ${params.project.brief}`,
      params.revisionFeedback ? `USER REVISION FEEDBACK:\n${params.revisionFeedback}` : '',
      'Generate the acyclic File DAG Blueprint JSON now.',
    ]
      .filter(Boolean)
      .join('\n\n'),
  });
  return items;
}

export function buildCodingPackItems(params: {
  readonly project: FactoryProject;
  readonly blueprint: FactoryBlueprintDag;
  readonly targetFile: FactoryBlueprintFileNode;
  readonly capabilitiesText: string;
  readonly episodicText: string;
  readonly dependencySignaturesText: string;
  readonly allowRlm: boolean;
  readonly rlmSliceText?: string;
}): FactoryPackItem[] {
  const rlmInstruction = params.allowRlm
    ? 'If you MUST inspect an implementation detail of an already-written dependency before coding, you may emit ONE JSON object: {"action":"inspect_ast","query":{"kind":"read_file_slice"|"find_symbol"|"get_edges",...}}. Otherwise output ONLY the complete file inside a single fenced code block.'
    : 'Output ONLY the complete file source inside a single fenced code block (```<lang> ... ```). Do not emit prose.';

  const items: FactoryPackItem[] = [
    {
      id: 'sop:engineer_coding',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: Software Engineer (Software Factory Phase 3 — Per-File Implementation).',
        rlmInstruction,
      ].join('\n'),
    },
  ];
  if (params.capabilitiesText) {
    items.push({
      id: 'cap:coding',
      bucket: 'capabilities',
      priority: 80,
      content: params.capabilitiesText,
    });
  }
  if (params.episodicText) {
    items.push({
      id: 'epi:coding',
      bucket: 'episodic',
      priority: 75,
      content: `EPISODIC NOTES:\n${params.episodicText}`,
    });
  }
  const blueprintSummary = [
    `SHARED INTERFACES:\n${params.blueprint.interfaces.join('\n') || '(none)'}`,
    `PLANNED FILES:\n${params.blueprint.files.map((f) => `- ${f.path} (${f.language}): ${f.purpose}`).join('\n')}`,
  ].join('\n\n');

  items.push({
    id: 'ast:blueprint_summary',
    bucket: 'ast_blueprint',
    required: true,
    priority: 90,
    content: blueprintSummary,
  });

  if (params.dependencySignaturesText) {
    items.push({
      id: 'ast:dep_signatures',
      bucket: 'ast_blueprint',
      priority: 85,
      content: `WRITTEN DEPENDENCY AST SIGNATURES:\n${params.dependencySignaturesText}`,
    });
  }

  const workingParts = [
    `TARGET FILE: ${params.targetFile.path}`,
    `LANGUAGE: ${params.targetFile.language}`,
    `PURPOSE: ${params.targetFile.purpose}`,
    params.targetFile.dependencies.length > 0
      ? `DEPENDENCIES: ${params.targetFile.dependencies.join(', ')}`
      : 'DEPENDENCIES: (none)',
    params.targetFile.exports && params.targetFile.exports.length > 0
      ? `REQUIRED EXPORTS: ${params.targetFile.exports.join(', ')}`
      : '',
    params.rlmSliceText ? `RLM DEPTH-1 INSPECTION RESULT:\n${params.rlmSliceText}` : '',
  ].filter(Boolean);

  items.push({
    id: 'work:file_spec',
    bucket: 'working',
    required: true,
    priority: 100,
    content: workingParts.join('\n'),
  });

  return items;
}

export function buildSyntaxRepairPackItems(params: {
  readonly targetFile: FactoryBlueprintFileNode;
  readonly brokenContent: string;
}): FactoryPackItem[] {
  return [
    {
      id: 'sop:syntax_repair',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: Software Engineer (Immediate AST Syntax Repair).',
        'web-tree-sitter detected a syntax error in the file you just wrote.',
        'Fix the syntax error while preserving all logic and exports. Return ONLY the complete fixed file inside a single fenced code block.',
      ].join('\n'),
    },
    {
      id: 'work:broken_file',
      bucket: 'working',
      required: true,
      priority: 100,
      content: `FILE: ${params.targetFile.path} (${params.targetFile.language})\nPURPOSE: ${params.targetFile.purpose}\n\nBROKEN SOURCE:\n\`\`\`${params.targetFile.language}\n${params.brokenContent}\n\`\`\``,
    },
  ];
}

export function buildQaPackItems(params: {
  readonly blueprint: FactoryBlueprintDag;
  readonly targetFile: FactoryFileRecord;
  readonly digest: FactoryLogDigestResult | undefined;
  readonly fallbackStderr: string;
  readonly capabilitiesText: string;
  readonly episodicText: string;
  readonly allowRlm: boolean;
  readonly rlmSliceText?: string;
  readonly nudgeMessage?: string;
  readonly attempt: number;
}): FactoryPackItem[] {
  const items: FactoryPackItem[] = [
    {
      id: 'sop:qa_debugger',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        `ROLE: QA Engineer (Software Factory Phase 4 — Verification Fix Attempt ${params.attempt}/${FACTORY_MAX_QA_RETRIES}).`,
        'Return ONLY valid JSON choosing one action:',
        '1. {"action":"patch_file","path":"...","search":"unique existing block","replace":"fixed block","bugLesson":"short lesson"}',
        '2. {"action":"write_file","path":"...","language":"...","content":"full fixed file","bugLesson":"short lesson"}',
        params.allowRlm
          ? '3. {"action":"inspect_ast","query":{"kind":"read_file_slice"|"find_symbol"|"get_edges",...}} (at most once per attempt)'
          : '',
        'Fix the root cause; never delete or weaken tests.',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];
  if (params.capabilitiesText) {
    items.push({
      id: 'cap:qa',
      bucket: 'capabilities',
      priority: 80,
      content: params.capabilitiesText,
    });
  }
  if (params.episodicText) {
    items.push({
      id: 'epi:qa',
      bucket: 'episodic',
      priority: 75,
      content: `EPISODIC NOTES:\n${params.episodicText}`,
    });
  }
  items.push({
    id: 'ast:qa_target',
    bucket: 'ast_blueprint',
    required: true,
    priority: 95,
    content: [
      `VERIFICATION COMMAND: ${params.blueprint.verificationCommand}`,
      `TARGET FILE: ${params.targetFile.path} (${params.targetFile.language})`,
      `CURRENT SOURCE:\n\`\`\`${params.targetFile.language}\n${params.targetFile.content}\n\`\`\``,
    ].join('\n\n'),
  });

  const errorBlock = params.digest?.digest || params.fallbackStderr.slice(0, 1200);
  items.push({
    id: 'work:qa_error',
    bucket: 'working',
    required: true,
    priority: 100,
    content: [
      `PRUNED ERROR DIGEST:\n${errorBlock}`,
      params.rlmSliceText ? `RLM DEPTH-1 INSPECTION RESULT:\n${params.rlmSliceText}` : '',
      params.nudgeMessage ? `GUARDRAIL NOTICE:\n${params.nudgeMessage}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  return items;
}

export function buildDocumentationPackItems(params: {
  readonly project: FactoryProject;
  readonly prd: FactoryPrdArtifact | undefined;
  readonly blueprint: FactoryBlueprintDag;
  readonly files: readonly FactoryFileRecord[];
  readonly qaReport: FactoryQaReportArtifact | undefined;
  readonly capabilitiesText: string;
}): FactoryPackItem[] {
  const items: FactoryPackItem[] = [
    {
      id: 'sop:pm_docs',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: Product Manager (Software Factory Phase 5 — Documentation).',
        'Write a clear, concise README.md grounded strictly in the verified file manifest and verification command.',
        'Output ONLY raw Markdown for README.md.',
      ].join('\n'),
    },
  ];
  if (params.capabilitiesText) {
    items.push({
      id: 'cap:docs',
      bucket: 'capabilities',
      priority: 70,
      content: params.capabilitiesText,
    });
  }
  const manifest = params.files
    .map((f) => `- ${f.path} (${f.language}, ast=${f.astStatus}, verified=${f.verified})`)
    .join('\n');
  items.push({
    id: 'ast:manifest',
    bucket: 'ast_blueprint',
    required: true,
    priority: 90,
    content: [
      `PROJECT: ${params.project.title}`,
      `BRIEF: ${params.project.brief}`,
      params.prd ? `GOALS:\n${params.prd.goals.map((g) => `- ${g}`).join('\n')}` : '',
      `VERIFICATION COMMAND: ${params.blueprint.verificationCommand}`,
      params.qaReport
        ? `VERIFICATION STATUS: ${params.qaReport.status} (tier=${params.qaReport.tier}, verified=${params.qaReport.verified})`
        : '',
      `FILE MANIFEST:\n${manifest}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  });
  items.push({
    id: 'work:readme_task',
    bucket: 'working',
    required: true,
    priority: 100,
    content: 'Generate README.md now.',
  });
  return items;
}
