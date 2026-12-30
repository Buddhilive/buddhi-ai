import { sanitizeFactoryZipPath } from './factory-persistence.service';
import {
  buildReactChildObjectGuidance,
  stripLineNumberPrefixes,
  truncateCodeToTargetFile,
} from './factory-guardrails';
import type {
  FactoryAstSymbolRecord,
  FactoryAstSyntaxError,
  FactoryBlueprintDag,
  FactoryBlueprintFileNode,
  FactoryCapabilityHydratedNode,
  FactoryChatChannel,
  FactoryEpisodicNote,
  FactoryFileRecord,
  FactoryLoadedSkillResult,
  FactoryLogDigestResult,
  FactoryMessageRecord,
  FactoryPackItem,
  FactoryPrdArtifact,
  FactoryProject,
  FactoryQaReportArtifact,
  FactoryRlmQuery,
  FactoryTaskPriority,
  FactoryTaskRecord,
} from './factory.types';

export const FACTORY_MAX_ACTIVE_INPUT_TOKENS = 5600;
export const FACTORY_MAX_CONTEXT_WINDOW = 8000;
export const FACTORY_MAX_OUTPUT_TOKENS =
  FACTORY_MAX_CONTEXT_WINDOW - FACTORY_MAX_ACTIVE_INPUT_TOKENS;
export const FACTORY_SINGLE_FILE_MAX_TOKENS = 1600;
export const FACTORY_MAX_RLM_DEPTH = 1;
export const FACTORY_MAX_SKILL_LOAD_HOPS = 2;
export const FACTORY_MAX_DEV_SELF_FIX_RETRIES = 2;
export const FACTORY_MAX_QA_RETRIES = 2;
export const FACTORY_MAX_TDD_DEV_RETRIES = 2;
export const FACTORY_CHAT_RECENT_WINDOW = 4;
export const FACTORY_CHAT_COMPACT_THRESHOLD = 6;
export const FACTORY_CHAT_COMPACT_MAX_TOKENS = 2400;

/**
 * Enforces the strict 8,000-token context window ceiling (<= 5,600 active input tokens,
 * reserving 2,400 tokens for model output) before any Software Factory LLM call.
 */
export function assertStrictContextBudget(
  pack: { readonly total_tokens: number; readonly max_tokens?: number },
  contextLabel = 'Factory turn',
): void {
  const cap = Math.min(pack.max_tokens ?? FACTORY_MAX_ACTIVE_INPUT_TOKENS, FACTORY_MAX_ACTIVE_INPUT_TOKENS);
  if (pack.total_tokens > cap) {
    throw new Error(
      `${contextLabel} packed input (${pack.total_tokens} tokens) exceeded strict ${FACTORY_MAX_CONTEXT_WINDOW}-token context window active budget (${cap} input + ${FACTORY_MAX_OUTPUT_TOKENS} output).`,
    );
  }
}

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export type CodingModelResponse =
  | { readonly kind: 'inspect_ast'; readonly query: FactoryRlmQuery }
  | { readonly kind: 'search_memory'; readonly query: string }
  | { readonly kind: 'load_skill'; readonly skillIds: readonly string[] }
  | { readonly kind: 'code'; readonly content: string };

export type QaModelAction =
  | { readonly action: 'inspect_ast'; readonly query: FactoryRlmQuery }
  | { readonly action: 'load_skill'; readonly skillIds: readonly string[] }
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
      : 'npx tsc --noEmit';
  const decisions = asStringArray(obj['decisions']);

  const normalizedFiles = normalizeMixedNextRouterFiles(files);

  return {
    ok: true,
    value: {
      files: normalizedFiles,
      interfaces,
      verificationCommand,
      decisions,
    },
  };
}

function mapLegacyPagesPathToAppRouter(filePath: string): string | null {
  const apiMatch = /^(src\/)?pages\/api\/(.+)\.(ts|tsx|js|jsx)$/.exec(filePath);
  if (apiMatch) {
    const prefix = apiMatch[1] ?? '';
    const route = apiMatch[2].replace(/\/index$/, '');
    const ext = apiMatch[3].startsWith('ts') ? 'ts' : 'js';
    return `${prefix}app/api/${route}/route.${ext}`;
  }

  const pageMatch = /^(src\/)?pages\/(.+)\.(tsx|jsx|ts|js)$/.exec(filePath);
  if (!pageMatch) return null;
  const prefix = pageMatch[1] ?? '';
  const slug = pageMatch[2];
  const ext = pageMatch[3];
  if (slug === '_app' || slug === '_document' || slug === '_error') {
    return null;
  }
  if (slug === 'index') {
    return `${prefix}app/page.${ext}`;
  }
  const cleanSlug = slug.replace(/\/index$/, '');
  return `${prefix}app/${cleanSlug}/page.${ext}`;
}

/**
 * Normalizes legacy Pages Router entries (`src/pages/*`, `pages/*`) into canonical
 * Next.js 16 App Router paths (`src/app/*`, `app/*`) and deduplicates overlapping routes.
 * Prevents small models from generating `src/pages/index.tsx` / `src/pages/menu.tsx`
 * inside an App Router Software Factory project.
 */
function normalizeMixedNextRouterFiles(
  files: readonly FactoryBlueprintFileNode[],
): FactoryBlueprintFileNode[] {
  const remapped = new Map<string, string>();
  for (const file of files) {
    const mapped = mapLegacyPagesPathToAppRouter(file.path);
    if (mapped && mapped !== file.path) {
      remapped.set(file.path, mapped);
    }
  }
  if (remapped.size === 0) return [...files];

  const deduped = new Map<string, FactoryBlueprintFileNode>();
  for (const file of files) {
    const nextPath = remapped.get(file.path) ?? file.path;
    const nextDeps = Array.from(
      new Set(
        file.dependencies
          .map((dep) => remapped.get(dep) ?? dep)
          .filter((dep) => dep !== nextPath),
      ),
    );
    const existing = deduped.get(nextPath);
    if (!existing) {
      deduped.set(nextPath, {
        ...file,
        path: nextPath,
        dependencies: nextDeps,
      });
    } else {
      // Merge dependencies if both src/pages/foo.tsx and src/app/foo/page.tsx existed
      const mergedDeps = Array.from(
        new Set([...existing.dependencies, ...nextDeps].filter((d) => d !== nextPath)),
      );
      deduped.set(nextPath, {
        ...existing,
        dependencies: mergedDeps,
      });
    }
  }
  return Array.from(deduped.values());
}

/**
 * Assigns a canonical Next.js App Router architectural tier rank to a Blueprint file path.
 * Lower numbers run first:
 *   types/lib/utils (0-2) -> components (3-4) -> API routes (5) -> layouts (6) -> pages (7) -> others (8) -> tests (9)
 */
export function getBlueprintLayerRank(filePath: string): number {
  const p = filePath.replaceAll('\\', '/').toLowerCase();
  if (isTestFilePath(p)) return 9;
  if (
    /(?:^|\/)(?:types|interfaces|schemas|schema|constants|models)(?:\/|\.(?:tsx?|jsx?)$)/.test(p) ||
    p.endsWith('.d.ts')
  ) {
    return 0;
  }
  if (
    p.endsWith('.css') ||
    /(?:^|\/)(?:lib|utils|helpers|data|db|services|config)(?:\/|\.(?:tsx?|jsx?)$)/.test(p)
  ) {
    return 1;
  }
  if (/(?:^|\/)(?:hooks|store|stores|context|contexts|actions)(?:\/|\.(?:tsx?|jsx?)$)/.test(p)) {
    return 2;
  }
  if (/(?:^|\/)components\/(?:ui|common)\//.test(p)) {
    return 3;
  }
  if (/(?:^|\/)components\//.test(p)) {
    return 4;
  }
  if (/(?:^|\/)app\/api\//.test(p) || /(?:^|\/)route\.(?:tsx?|jsx?)$/.test(p)) {
    return 5;
  }
  if (/(?:^|\/)(?:layout|loading|error|not-found|global-error|template|proxy)\.(?:tsx?|jsx?)$/.test(p)) {
    return 6;
  }
  if (/(?:^|\/)page\.(?:tsx?|jsx?)$/.test(p)) {
    return 7;
  }
  return 8;
}

export function isAppPageFilePath(filePath: string): boolean {
  const p = filePath.replaceAll('\\', '/').toLowerCase();
  return !isTestFilePath(p) && /(?:^|\/)app\/(?:.*\/)?page\.(?:tsx?|jsx?)$/.test(p);
}

export function isComponentFilePath(filePath: string): boolean {
  const p = filePath.replaceAll('\\', '/').toLowerCase();
  return !isTestFilePath(p) && /(?:^|\/)components\/.+\.(?:tsx?|jsx?)$/.test(p);
}

function resolveRelativePath(fromFilePath: string, specifier: string): string {
  const normFrom = fromFilePath.replaceAll('\\', '/');
  const lastSlash = normFrom.lastIndexOf('/');
  const baseParts = lastSlash >= 0 ? normFrom.slice(0, lastSlash).split('/').filter(Boolean) : [];
  const specParts = specifier.replaceAll('\\', '/').split('/');
  const out = [...baseParts];
  for (const part of specParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join('/');
}

function matchKnownImportTarget(baseCandidate: string, knownPaths: ReadonlySet<string>): string | null {
  const clean = baseCandidate.replace(/^\/+/, '');
  if (knownPaths.has(clean)) return clean;
  const withoutJsExt = clean.replace(/\.(?:m?js|cjs|jsx)$/, '');
  const extensions = ['.tsx', '.ts', '.jsx', '.js'];
  for (const ext of extensions) {
    if (knownPaths.has(`${withoutJsExt}${ext}`)) return `${withoutJsExt}${ext}`;
  }
  for (const ext of extensions) {
    if (knownPaths.has(`${withoutJsExt}/index${ext}`)) return `${withoutJsExt}/index${ext}`;
  }
  return null;
}

function stripJsCommentsPreservingStrings(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  let quote: "'" | '"' | '`' | null = null;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i = Math.min(n, i + 2);
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function extractInternalImportSpecifiers(content: string): string[] {
  if (!content.trim()) return [];
  const cleaned = stripJsCommentsPreservingStrings(content);
  const specifiers: string[] = [];
  const patterns = [
    /(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[^;'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(cleaned)) !== null) {
      const rawSpec = m[1]?.trim();
      if (rawSpec) specifiers.push(rawSpec);
    }
  }
  return specifiers;
}

/**
 * Returns true if `content` contains any internal `@/...` or relative `./`/`../`
 * import/export specifier that does not resolve to any file in `existingPaths`.
 */
export function hasUnresolvedInternalImports(
  filePath: string,
  content: string,
  existingPaths: ReadonlySet<string>,
): boolean {
  const specifiers = extractInternalImportSpecifiers(content);
  for (const rawSpec of specifiers) {
    const spec = rawSpec.split(/[?#]/, 1)[0];
    if (!spec) continue;
    const candidates: string[] = [];
    if (spec.startsWith('@/')) {
      const sub = spec.slice(2);
      candidates.push(`src/${sub}`, sub);
    } else if (spec.startsWith('./') || spec.startsWith('../')) {
      candidates.push(resolveRelativePath(filePath, spec));
    } else {
      continue;
    }
    const resolved = candidates.some((c) => Boolean(matchKnownImportTarget(c, existingPaths)));
    if (!resolved) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts internal project dependencies from static/dynamic `@/...` and relative `./...`
 * import/export specifiers in an already-generated file's source content.
 */
export function extractBlueprintImportDeps(
  filePath: string,
  content: string,
  knownPaths: ReadonlySet<string>,
): string[] {
  const specifiers = extractInternalImportSpecifiers(content);
  if (specifiers.length === 0) return [];

  const resolved: string[] = [];
  const seen = new Set<string>();
  for (const rawSpec of specifiers) {
    const spec = rawSpec.split(/[?#]/, 1)[0];
    if (!spec) continue;
    const candidates: string[] = [];
    if (spec.startsWith('@/')) {
      const sub = spec.slice(2);
      candidates.push(`src/${sub}`, sub);
    } else if (spec.startsWith('./') || spec.startsWith('../')) {
      candidates.push(resolveRelativePath(filePath, spec));
    } else {
      continue;
    }

    for (const candidate of candidates) {
      const matched = matchKnownImportTarget(candidate, knownPaths);
      if (matched && matched !== filePath && !seen.has(matched)) {
        seen.add(matched);
        resolved.push(matched);
        break;
      }
    }
  }
  return resolved;
}

function wouldCreateDepCycle(
  source: string,
  dep: string,
  depsMap: ReadonlyMap<string, readonly string[]>,
): boolean {
  if (source === dep) return true;
  const visited = new Set<string>();
  const stack: string[] = [dep];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === source) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const next of depsMap.get(curr) ?? []) {
      if (!visited.has(next)) stack.push(next);
    }
  }
  return false;
}

export interface ValidateBlueprintDagOptions {
  readonly existingFiles?: ReadonlyArray<{ readonly path: string; readonly content: string }>;
}

/**
 * Validates that a Blueprint DAG's internal file dependencies are acyclic and
 * returns a canonically topologically-sorted file list (dependencies first),
 * using architectural tier priority (types/lib/utils -> components -> layouts -> pages -> others)
 * as a deterministic tie-breaker and enriching page -> component and `@/...` import deps.
 */
export function validateAndSortBlueprintDag(
  dag: FactoryBlueprintDag,
  options?: ValidateBlueprintDagOptions,
): DagValidationResult {
  if (!dag.files || dag.files.length === 0) {
    return { ok: false, error: 'Blueprint DAG has no files.' };
  }

  const fileByPath = new Map<string, FactoryBlueprintFileNode>();
  const orderIndex = new Map<string, number>();
  dag.files.forEach((f, idx) => {
    fileByPath.set(f.path, f);
    orderIndex.set(f.path, idx);
  });
  const knownPaths = new Set<string>(fileByPath.keys());

  const explicitInDegree = new Map<string, number>();
  const explicitDependents = new Map<string, string[]>();
  const normalizedDeps = new Map<string, string[]>();

  for (const file of dag.files) {
    explicitInDegree.set(file.path, 0);
    explicitDependents.set(file.path, []);
  }

  for (const file of dag.files) {
    if (file.dependencies.includes(file.path)) {
      return {
        ok: false,
        cyclePaths: [file.path],
        error: `Self-dependency cycle detected on "${file.path}".`,
      };
    }
    const internalDeps = Array.from(
      new Set(file.dependencies.filter((dep) => fileByPath.has(dep) && dep !== file.path)),
    );
    normalizedDeps.set(file.path, internalDeps);
    for (const dep of internalDeps) {
      explicitDependents.get(dep)!.push(file.path);
      explicitInDegree.set(file.path, (explicitInDegree.get(file.path) ?? 0) + 1);
    }
  }

  // First verify explicit dependencies are strictly acyclic before adding inferred/implicit edges
  const explicitQueue: string[] = dag.files
    .filter((f) => (explicitInDegree.get(f.path) ?? 0) === 0)
    .map((f) => f.path);
  let explicitVisited = 0;
  const explicitVisitedSet = new Set<string>();
  while (explicitQueue.length > 0) {
    const current = explicitQueue.shift()!;
    explicitVisited++;
    explicitVisitedSet.add(current);
    for (const next of explicitDependents.get(current) ?? []) {
      const nextDeg = (explicitInDegree.get(next) ?? 0) - 1;
      explicitInDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        explicitQueue.push(next);
      }
    }
  }

  if (explicitVisited !== dag.files.length) {
    const cyclePaths = dag.files
      .filter((f) => !explicitVisitedSet.has(f.path))
      .map((f) => f.path);
    return {
      ok: false,
      cyclePaths,
      error: `Blueprint DAG contains a dependency cycle involving: ${cyclePaths.join(', ')}`,
    };
  }

  // Enrich dependencies from existing file content (@/... and relative imports), cycle-safely
  if (options?.existingFiles && options.existingFiles.length > 0) {
    const contentByPath = new Map<string, string>();
    for (const ef of options.existingFiles) {
      contentByPath.set(ef.path, ef.content);
    }
    for (const file of dag.files) {
      const content = contentByPath.get(file.path);
      if (!content) continue;
      const inferred = extractBlueprintImportDeps(file.path, content, knownPaths);
      const currentDeps = normalizedDeps.get(file.path)!;
      for (const dep of inferred) {
        if (!currentDeps.includes(dep) && !wouldCreateDepCycle(file.path, dep, normalizedDeps)) {
          currentDeps.push(dep);
        }
      }
    }
  }

  // Add cycle-safe implicit deps from route pages (src/app/**/page.tsx) to component files (src/components/**)
  const componentPaths = dag.files
    .filter((f) => isComponentFilePath(f.path))
    .map((f) => f.path);
  if (componentPaths.length > 0) {
    for (const file of dag.files) {
      if (!isAppPageFilePath(file.path)) continue;
      const currentDeps = normalizedDeps.get(file.path)!;
      for (const compPath of componentPaths) {
        if (!currentDeps.includes(compPath) && !wouldCreateDepCycle(file.path, compPath, normalizedDeps)) {
          currentDeps.push(compPath);
        }
      }
    }
  }

  // Stable Kahn's topological sort with architectural tier priority + original index tie-breaker
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const file of dag.files) {
    inDegree.set(file.path, 0);
    dependents.set(file.path, []);
  }
  for (const file of dag.files) {
    for (const dep of normalizedDeps.get(file.path) ?? []) {
      dependents.get(dep)!.push(file.path);
      inDegree.set(file.path, (inDegree.get(file.path) ?? 0) + 1);
    }
  }

  const queue: string[] = dag.files
    .filter((f) => (inDegree.get(f.path) ?? 0) === 0)
    .map((f) => f.path);

  const sortedPaths: string[] = [];
  while (queue.length > 0) {
    queue.sort((a, b) => {
      const rankDiff = getBlueprintLayerRank(a) - getBlueprintLayerRank(b);
      if (rankDiff !== 0) return rankDiff;
      return (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0);
    });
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

export interface ReorderPendingPlanResult {
  readonly blueprint: FactoryBlueprintDag;
  readonly tasks: readonly FactoryTaskRecord[];
  readonly reordered: boolean;
  readonly depsUpdated: boolean;
  readonly firstPendingFileIndex: number;
  readonly firstPendingTaskId?: string;
  readonly activeTaskChanged: boolean;
  readonly deferredFilePaths: readonly string[];
}

/**
 * Deterministically re-sorts ONLY not-yet-done files & tasks of a persisted Blueprint DAG
 * using stable topological order with tier priority (types/lib/utils -> components -> layouts -> pages -> others),
 * deriving deps from existing file `@/...` imports and adding implicit page -> component deps.
 * Never reorders already-done tasks and keeps all task IDs & displayKeys stable.
 */
export function reorderPendingBlueprintAndTasks(params: {
  readonly blueprint: FactoryBlueprintDag;
  readonly tasks: readonly FactoryTaskRecord[];
  readonly existingFiles?: ReadonlyArray<{ readonly path: string; readonly content: string }>;
  readonly currentStartIndex?: number;
  readonly now?: number;
}): ReorderPendingPlanResult {
  const now = params.now ?? Date.now();
  const origFiles = params.blueprint.files;
  if (origFiles.length === 0) {
    return {
      blueprint: params.blueprint,
      tasks: params.tasks,
      reordered: false,
      depsUpdated: false,
      firstPendingFileIndex: 0,
      activeTaskChanged: false,
      deferredFilePaths: [],
    };
  }

  const taskByFilePath = new Map<string, FactoryTaskRecord>();
  const fileToTaskId = new Map<string, string>();
  for (const t of params.tasks) {
    for (const fp of t.linkedFilePaths) {
      taskByFilePath.set(fp, t);
      fileToTaskId.set(fp, t.id);
    }
  }

  const hasLinkedPersistedTasks = taskByFilePath.size > 0;
  const currentStartIndex = Math.max(0, params.currentStartIndex ?? 0);

  const doneFiles: FactoryBlueprintFileNode[] = [];
  const pendingFiles: FactoryBlueprintFileNode[] = [];
  const origIndexByPath = new Map<string, number>();

  origFiles.forEach((f, idx) => {
    origIndexByPath.set(f.path, idx);
    const task = taskByFilePath.get(f.path);
    const isDone = hasLinkedPersistedTasks ? task?.status === 'done' : idx < currentStartIndex;
    if (isDone) {
      doneFiles.push(f);
    } else {
      pendingFiles.push(f);
    }
  });

  if (pendingFiles.length === 0) {
    return {
      blueprint: params.blueprint,
      tasks: params.tasks,
      reordered: false,
      depsUpdated: false,
      firstPendingFileIndex: doneFiles.length,
      activeTaskChanged: false,
      deferredFilePaths: [],
    };
  }

  const knownPaths = new Set<string>(origFiles.map((f) => f.path));
  const pendingPathSet = new Set<string>(pendingFiles.map((f) => f.path));
  const donePathSet = new Set<string>(doneFiles.map((f) => f.path));
  const contentByPath = new Map<string, string>();
  for (const ef of params.existingFiles ?? []) {
    contentByPath.set(ef.path, ef.content);
  }

  // Build mutable dependency map for pending files (done files are immutable prefix)
  const depsMap = new Map<string, string[]>();
  for (const f of doneFiles) {
    depsMap.set(f.path, [...f.dependencies]);
  }
  for (const f of pendingFiles) {
    const cleanDeps = Array.from(
      new Set(f.dependencies.filter((dep) => knownPaths.has(dep) && dep !== f.path)),
    );
    depsMap.set(f.path, cleanDeps);
  }

  // 1. Derive deps from existing file contents (@/... and relative imports) for pending files
  for (const f of pendingFiles) {
    const content = contentByPath.get(f.path);
    if (!content) continue;
    const inferred = extractBlueprintImportDeps(f.path, content, knownPaths);
    const currentDeps = depsMap.get(f.path)!;
    for (const dep of inferred) {
      if (!currentDeps.includes(dep) && !wouldCreateDepCycle(f.path, dep, depsMap)) {
        currentDeps.push(dep);
      }
    }
  }

  // 2. Add implicit deps from pending route pages to all component files in the blueprint
  const allComponentPaths = origFiles
    .filter((f) => isComponentFilePath(f.path))
    .map((f) => f.path);
  if (allComponentPaths.length > 0) {
    for (const f of pendingFiles) {
      if (!isAppPageFilePath(f.path)) continue;
      const currentDeps = depsMap.get(f.path)!;
      for (const compPath of allComponentPaths) {
        if (!currentDeps.includes(compPath) && !wouldCreateDepCycle(f.path, compPath, depsMap)) {
          currentDeps.push(compPath);
        }
      }
    }
  }

  // 3. Stable Kahn's topological sort over pendingFiles only (deps in donePathSet are already satisfied)
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  const pendingByPath = new Map<string, FactoryBlueprintFileNode>();
  for (const f of pendingFiles) {
    pendingByPath.set(f.path, f);
    inDegree.set(f.path, 0);
    dependents.set(f.path, []);
  }
  for (const f of pendingFiles) {
    for (const dep of depsMap.get(f.path) ?? []) {
      if (pendingPathSet.has(dep) && !donePathSet.has(dep)) {
        dependents.get(dep)!.push(f.path);
        inDegree.set(f.path, (inDegree.get(f.path) ?? 0) + 1);
      }
    }
  }

  const queue: string[] = pendingFiles
    .filter((f) => (inDegree.get(f.path) ?? 0) === 0)
    .map((f) => f.path);
  const sortedPendingPaths: string[] = [];

  while (queue.length > 0) {
    queue.sort((a, b) => {
      const rankDiff = getBlueprintLayerRank(a) - getBlueprintLayerRank(b);
      if (rankDiff !== 0) return rankDiff;
      return (origIndexByPath.get(a) ?? 0) - (origIndexByPath.get(b) ?? 0);
    });
    const current = queue.shift()!;
    sortedPendingPaths.push(current);
    for (const next of dependents.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        queue.push(next);
      }
    }
  }

  // Defensive fallback if persisted pendingFiles already contained an explicit cycle: append remaining in tier order
  if (sortedPendingPaths.length < pendingFiles.length) {
    const remaining = pendingFiles
      .filter((f) => !sortedPendingPaths.includes(f.path))
      .sort((a, b) => {
        const rankDiff = getBlueprintLayerRank(a.path) - getBlueprintLayerRank(b.path);
        if (rankDiff !== 0) return rankDiff;
        return (origIndexByPath.get(a.path) ?? 0) - (origIndexByPath.get(b.path) ?? 0);
      });
    for (const r of remaining) {
      sortedPendingPaths.push(r.path);
    }
  }

  const sortedPendingFiles: FactoryBlueprintFileNode[] = sortedPendingPaths.map((p) => {
    const orig = pendingByPath.get(p)!;
    return {
      ...orig,
      dependencies: depsMap.get(p) ?? [],
    };
  });

  const nextFiles: FactoryBlueprintFileNode[] = [...doneFiles, ...sortedPendingFiles];
  const reordered = nextFiles.some((f, idx) => f.path !== origFiles[idx]?.path);
  const depsUpdated = sortedPendingFiles.some((f) => {
    const orig = pendingByPath.get(f.path)!;
    return (
      f.dependencies.length !== orig.dependencies.length ||
      f.dependencies.some((d, i) => d !== orig.dependencies[i])
    );
  });

  const firstPendingFileIndex = doneFiles.length;
  const previousTargetPath = origFiles[Math.min(currentStartIndex, origFiles.length - 1)]?.path;
  const nextTargetPath = nextFiles[firstPendingFileIndex]?.path;
  const activeTaskChanged = Boolean(
    reordered && nextTargetPath && previousTargetPath && nextTargetPath !== previousTargetPath,
  );

  // Identify any pending file that was previously active/blocked/at-or-before startIndex and moved later
  const deferredFilePaths: string[] = [];
  if (reordered) {
    nextFiles.forEach((f, newIdx) => {
      if (newIdx <= firstPendingFileIndex) return;
      const origIdx = origIndexByPath.get(f.path) ?? newIdx;
      const task = taskByFilePath.get(f.path);
      const wasActiveOrBlocked =
        task?.status === 'blocked' ||
        task?.status === 'in_progress' ||
        origIdx <= currentStartIndex;
      if (wasActiveOrBlocked && newIdx > origIdx) {
        deferredFilePaths.push(f.path);
      }
    });
  }
  const deferredSet = new Set(deferredFilePaths);

  // Rebuild tasks preserving all IDs, displayKeys, and done tasks; update positions & deps
  const usedTaskIds = new Set<string>();
  const nextTasks: FactoryTaskRecord[] = [];
  nextFiles.forEach((f, idx) => {
    const existing = taskByFilePath.get(f.path);
    if (!existing || usedTaskIds.has(existing.id)) return;
    usedTaskIds.add(existing.id);

    if (existing.status === 'done') {
      nextTasks.push({
        ...existing,
        position: idx,
      });
      return;
    }

    const updatedDeps = f.dependencies
      .map((dep) => fileToTaskId.get(dep))
      .filter((depId): depId is string => Boolean(depId) && depId !== existing.id);

    const isDeferred = deferredSet.has(f.path) && (existing.status === 'blocked' || existing.status === 'in_progress');
    nextTasks.push({
      ...existing,
      status: isDeferred ? 'todo' : existing.status,
      qaAttempts: isDeferred ? 0 : existing.qaAttempts,
      lastAgentNote: isDeferred
        ? 'Deferred until component dependencies complete.'
        : existing.lastAgentNote,
      dependsOnTaskIds: updatedDeps,
      position: idx,
      updatedAt: reordered || depsUpdated || isDeferred ? now : existing.updatedAt,
    });
  });

  // Preserve non-blueprint tasks (e.g., final QA verification task or custom PM tasks) at the end
  for (const t of params.tasks) {
    if (usedTaskIds.has(t.id)) continue;
    usedTaskIds.add(t.id);
    nextTasks.push({
      ...t,
      position: nextTasks.length,
    });
  }

  return {
    blueprint: {
      ...params.blueprint,
      files: nextFiles,
    },
    tasks: nextTasks,
    reordered,
    depsUpdated,
    firstPendingFileIndex,
    firstPendingTaskId: nextTargetPath ? taskByFilePath.get(nextTargetPath)?.id : undefined,
    activeTaskChanged,
    deferredFilePaths,
  };
}

/**
 * Formats a concise list of concrete cyclic edges inside `cyclePaths` for LLM repair feedback.
 */
export function describeBlueprintDagCycleEdges(
  dag: FactoryBlueprintDag,
  cyclePaths?: readonly string[],
): string {
  const cycleSet = new Set(cyclePaths && cyclePaths.length > 0 ? cyclePaths : dag.files.map((f) => f.path));
  const edges: string[] = [];
  for (const file of dag.files) {
    if (!cycleSet.has(file.path)) continue;
    for (const dep of file.dependencies) {
      if (dep === file.path || cycleSet.has(dep)) {
        edges.push(`${file.path} -> ${dep}`);
      }
    }
  }
  if (edges.length === 0) return '';
  const shown = edges.slice(0, 8).join(', ');
  return edges.length > 8 ? `${shown} (+${edges.length - 8} more)` : shown;
}

/**
 * Deterministically breaks dependency cycles in a Blueprint DAG as a fallback when small
 * local models fail to emit a strictly acyclic dependency list even after retry.
 * Strips self-dependencies and iteratively removes the strongest layer-violating (or
 * back-pointing) cyclic edge until `validateAndSortBlueprintDag` succeeds.
 */
export function repairCyclicBlueprintDag(dag: FactoryBlueprintDag): {
  readonly dag: FactoryBlueprintDag;
  readonly removedEdges: ReadonlyArray<{ readonly from: string; readonly to: string }>;
} {
  const knownPaths = new Set(dag.files.map((f) => f.path));
  const orderIndex = new Map<string, number>();
  dag.files.forEach((f, idx) => orderIndex.set(f.path, idx));

  const removedEdges: Array<{ readonly from: string; readonly to: string }> = [];
  const mutableFiles: Array<{
    path: string;
    language: string;
    purpose: string;
    dependencies: string[];
    exports?: readonly string[];
  }> = dag.files.map((f) => {
    const cleanDeps: string[] = [];
    const seen = new Set<string>();
    for (const dep of f.dependencies) {
      if (dep === f.path) {
        removedEdges.push({ from: f.path, to: dep });
        continue;
      }
      if (!knownPaths.has(dep) || seen.has(dep)) continue;
      seen.add(dep);
      cleanDeps.push(dep);
    }
    return {
      ...f,
      dependencies: cleanDeps,
    };
  });

  const maxIterations = mutableFiles.reduce((sum, f) => sum + f.dependencies.length, 0) + 1;
  for (let iter = 0; iter < maxIterations; iter++) {
    const check = validateAndSortBlueprintDag({
      ...dag,
      files: mutableFiles,
    });
    if (check.ok && check.dag) {
      return { dag: check.dag, removedEdges };
    }

    const cycleSet = new Set(check.cyclePaths ?? mutableFiles.map((f) => f.path));
    let bestCandidate: {
      fileIdx: number;
      depIdx: number;
      from: string;
      to: string;
      score: number;
    } | null = null;

    for (let fileIdx = 0; fileIdx < mutableFiles.length; fileIdx++) {
      const file = mutableFiles[fileIdx];
      if (!cycleSet.has(file.path)) continue;
      const fromRank = getBlueprintLayerRank(file.path);
      const fromOrder = orderIndex.get(file.path) ?? fileIdx;

      for (let depIdx = 0; depIdx < file.dependencies.length; depIdx++) {
        const dep = file.dependencies[depIdx];
        if (!cycleSet.has(dep)) continue;
        const toRank = getBlueprintLayerRank(dep);
        const toOrder = orderIndex.get(dep) ?? 0;

        // Higher score = stronger candidate to remove:
        // 1. Cross-layer inversion (e.g. types.ts depending on page.tsx or Header.tsx)
        // 2. Forward-pointing index edge (earlier file depending on later file)
        // 3. Lower-layer node carrying a dependency on a peer
        const layerInversion = (toRank - fromRank) * 1000;
        const orderInversion = toOrder > fromOrder ? 100 + (toOrder - fromOrder) : 0;
        const leafBias = (8 - fromRank) * 10;
        const score = layerInversion + orderInversion + leafBias;

        if (!bestCandidate || score > bestCandidate.score) {
          bestCandidate = { fileIdx, depIdx, from: file.path, to: dep, score };
        }
      }
    }

    if (!bestCandidate) {
      break;
    }

    mutableFiles[bestCandidate.fileIdx].dependencies.splice(bestCandidate.depIdx, 1);
    removedEdges.push({ from: bestCandidate.from, to: bestCandidate.to });
  }

  const finalCheck = validateAndSortBlueprintDag({
    ...dag,
    files: mutableFiles,
  });
  return {
    dag: finalCheck.ok && finalCheck.dag ? finalCheck.dag : { ...dag, files: mutableFiles },
    removedEdges,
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
 * Recognizes an on-demand `load_skill` JSON action emitted by an agent during progressive disclosure:
 * `{"action":"load_skill","skillIds":["skill:nextjs-app-router"]}` or `{"action":"load_skill","skillId":"..."}`.
 */
export function parseLoadSkillAction(raw: string): readonly string[] | null {
  const jsonAttempt = extractJsonObject(raw);
  if (!jsonAttempt.ok) return null;
  const obj = jsonAttempt.value;
  const action = typeof obj['action'] === 'string' ? obj['action'].trim() : '';
  if (action !== 'load_skill') return null;

  const ids: string[] = [];
  if (Array.isArray(obj['skillIds'])) {
    for (const item of obj['skillIds']) {
      if (typeof item === 'string' && item.trim()) ids.push(item.trim());
    }
  }
  if (typeof obj['skillId'] === 'string' && obj['skillId'].trim()) {
    ids.push(obj['skillId'].trim());
  }
  return ids.length > 0 ? Array.from(new Set(ids)) : null;
}

const FILE_ENVELOPE_KEYS = new Set([
  'action',
  'tool',
  'path',
  'filePath',
  'file_path',
  'filename',
  'language',
  'lang',
  'content',
  'bugLesson',
  'description',
  'purpose',
]);

function stripSingleOuterCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```$/.exec(trimmed);
  return match ? match[1] : text;
}

function extractEnvelopeContent(obj: Record<string, unknown>): string | null {
  const content = obj['content'];
  if (typeof content !== 'string' || content.trim().length === 0) {
    return null;
  }

  const action =
    typeof obj['action'] === 'string'
      ? obj['action'].trim()
      : typeof obj['tool'] === 'string'
        ? obj['tool'].trim()
        : '';
  const isExplicitWriteFile = action === 'write_file';

  const hasPathKey =
    (typeof obj['path'] === 'string' && obj['path'].trim().length > 0) ||
    (typeof obj['filePath'] === 'string' && obj['filePath'].trim().length > 0) ||
    (typeof obj['file_path'] === 'string' && obj['file_path'].trim().length > 0) ||
    (typeof obj['filename'] === 'string' && obj['filename'].trim().length > 0);

  const keys = Object.keys(obj);
  const allEnvelopeKeys = keys.every((k) => FILE_ENVELOPE_KEYS.has(k));

  if (!isExplicitWriteFile && !(hasPathKey && allEnvelopeKeys)) {
    return null;
  }

  const unwrapped = stripSingleOuterCodeFence(content).replace(/\s+$/, '\n');
  return unwrapped.trim().length > 0 ? unwrapped : null;
}

function looksLikeSourceCodeStart(text: string): boolean {
  const firstLine = text.trimStart();
  return /^(?:import\s|export\s|'use\s|"use\s|\/\/|\/\*|const\s|let\s|var\s|function\s|async\s+function\s|interface\s|type\s|class\s|enum\s|<[A-Za-z!]|@|def\s|fn\s|pub\s|#include\b)/.test(
    firstLine,
  );
}

/**
 * Unwraps a `write_file`-style JSON envelope (`{"path":...,"language":...,"content":"..."}`
 * or `{"action":"write_file",...}`) into its inner file source string.
 * Returns `null` for legitimate JSON files (e.g. package.json) or normal source code.
 */
export function unwrapJsonFileEnvelope(raw: string, allowEmbeddedScan = false): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. Direct top-level JSON object
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const content = extractEnvelopeContent(parsed as Record<string, unknown>);
        if (content !== null) return content;
      }
    } catch {
      // fall through
    }
  }

  // 2. Single fenced block containing a top-level JSON object
  const singleFence = /^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```$/.exec(trimmed);
  if (singleFence) {
    const inner = singleFence[1].trim();
    if (inner.startsWith('{') && inner.endsWith('}')) {
      try {
        const parsed = JSON.parse(inner);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const content = extractEnvelopeContent(parsed as Record<string, unknown>);
          if (content !== null) return content;
        }
      } catch {
        // fall through
      }
    }
  }

  // 3. Embedded JSON object with brief surrounding prose (only when text does not look like code)
  if (allowEmbeddedScan && !looksLikeSourceCodeStart(trimmed)) {
    const jsonRes = extractJsonObject(trimmed);
    if (jsonRes.ok) {
      const content = extractEnvelopeContent(jsonRes.value);
      if (content !== null) return content;
    }
  }

  return null;
}

/**
 * Extracts code from a Coding phase turn, or recognizes a `load_skill` or Depth-1 `inspect_ast`
 * JSON request when permitted.
 */
export function parseCodingResponse(
  raw: string,
  allowRlm: boolean,
  allowLoadSkill = false,
  targetFilePath?: string,
): ParseResult<CodingModelResponse> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Model returned empty code output.' };
  }

  const constrainToTarget = (code: string): string =>
    targetFilePath ? truncateCodeToTargetFile(code, targetFilePath) : code;

  if (allowLoadSkill) {
    const skillIds = parseLoadSkillAction(trimmed);
    if (skillIds && skillIds.length > 0) {
      return { ok: true, value: { kind: 'load_skill', skillIds } };
    }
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
      if (action === 'search_memory') {
        const memQuery =
          typeof obj['query'] === 'string'
            ? obj['query'].trim()
            : typeof obj['q'] === 'string'
              ? obj['q'].trim()
              : '';
        if (memQuery) {
          return { ok: true, value: { kind: 'search_memory', query: memQuery.slice(0, 300) } };
        }
      }
    }
  }

  // Unwrap whole-response JSON file envelope (bare or single outer fence) before non-greedy
  // fence splitting, so nested ``` fences inside JSON `"content"` strings do not truncate it.
  const unwrappedWhole = unwrapJsonFileEnvelope(trimmed, false);
  if (unwrappedWhole !== null) {
    return { ok: true, value: { kind: 'code', content: constrainToTarget(unwrappedWhole) } };
  }

  // Extract fenced code block:
  // - When `targetFilePath` is known, prefer a block explicitly labeled with `targetFilePath`,
  //   otherwise take the FIRST non-empty fenced block so extra streamed files are discarded.
  // - When `targetFilePath` is omitted, preserve legacy largest-block behavior.
  const fenceRegex = /```([^\r\n]*)\r?\n([\s\S]*?)```/g;
  const normalizedTarget = targetFilePath
    ? targetFilePath.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase()
    : '';
  let selectedBlock: string | null = null;
  let firstNonEmptyBlock: string | null = null;
  let largestBlock: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    const infoString = match[1].toLowerCase();
    const body = match[2];
    if (body.trim().length === 0) continue;
    if (firstNonEmptyBlock === null) {
      firstNonEmptyBlock = body;
    }
    if (largestBlock === null || body.length > largestBlock.length) {
      largestBlock = body;
    }
    if (normalizedTarget && selectedBlock === null) {
      const beforeStart = Math.max(0, match.index - 180);
      const preceding = trimmed.slice(beforeStart, match.index).toLowerCase();
      const firstTwoLines = body.split(/\r?\n/, 2).join('\n').toLowerCase();
      if (
        infoString.includes(normalizedTarget) ||
        preceding.includes(normalizedTarget) ||
        firstTwoLines.includes(normalizedTarget)
      ) {
        selectedBlock = body;
      }
    }
  }

  const bestBlock = targetFilePath
    ? (selectedBlock ?? firstNonEmptyBlock)
    : largestBlock;

  if (bestBlock !== null) {
    const unwrapped = unwrapJsonFileEnvelope(bestBlock, false);
    if (unwrapped !== null) {
      return { ok: true, value: { kind: 'code', content: constrainToTarget(unwrapped) } };
    }
    const code = constrainToTarget(bestBlock.replace(/\s+$/, '\n'));
    if (code.trim().length === 0) {
      return { ok: false, error: 'Code fence was empty.' };
    }
    return { ok: true, value: { kind: 'code', content: code } };
  }

  const unwrappedRaw = unwrapJsonFileEnvelope(trimmed, true);
  if (unwrappedRaw !== null) {
    return { ok: true, value: { kind: 'code', content: constrainToTarget(unwrappedRaw) } };
  }

  return { ok: true, value: { kind: 'code', content: constrainToTarget(trimmed + '\n') } };
}

export function parseQaActionResponse(raw: string): ParseResult<QaModelAction> {
  const jsonRes = extractJsonObject(raw);
  if (!jsonRes.ok) return jsonRes;

  const obj = jsonRes.value;
  let action = typeof obj['action'] === 'string' ? obj['action'].trim() : '';
  if (!action) {
    if (
      typeof obj['path'] === 'string' &&
      typeof obj['search'] === 'string' &&
      typeof obj['replace'] === 'string'
    ) {
      action = 'patch_file';
    } else if (typeof obj['path'] === 'string' && typeof obj['content'] === 'string') {
      action = 'write_file';
    }
  }
  const bugLesson =
    typeof obj['bugLesson'] === 'string' && obj['bugLesson'].trim().length > 0
      ? obj['bugLesson'].trim()
      : undefined;

  if (action === 'load_skill') {
    const skillIds = parseLoadSkillAction(raw);
    if (!skillIds || skillIds.length === 0) {
      return { ok: false, error: 'load_skill requires non-empty "skillIds" string array.' };
    }
    return { ok: true, value: { action: 'load_skill', skillIds } };
  }

  if (action === 'inspect_ast') {
    const query = parseRlmQueryObject(obj['query'] ?? obj);
    if (!query) {
      return { ok: false, error: 'Invalid inspect_ast query payload.' };
    }
    return { ok: true, value: { action: 'inspect_ast', query } };
  }

  if (action === 'patch_file') {
    if ('context' in obj) {
      return {
        ok: false,
        error: 'Do not include a "context" field in patch_file. Return only action, path, search, replace, and optional bugLesson.',
      };
    }
    const rawPath = typeof obj['path'] === 'string' ? obj['path'].trim() : '';
    const rawSearch = typeof obj['search'] === 'string' ? obj['search'] : '';
    const rawReplace = typeof obj['replace'] === 'string' ? obj['replace'] : '';
    const search = stripLineNumberPrefixes(rawSearch);
    const replace = stripLineNumberPrefixes(rawReplace);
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
    if ('context' in obj) {
      return {
        ok: false,
        error: 'Do not include a "context" field in write_file. Return only action, path, language, content, and optional bugLesson.',
      };
    }
    const rawPath = typeof obj['path'] === 'string' ? obj['path'].trim() : '';
    const rawContent = typeof obj['content'] === 'string' ? obj['content'] : '';
    if (!rawPath || !rawContent.trim()) {
      return { ok: false, error: 'write_file requires non-empty "path" and "content".' };
    }
    const unwrapped = unwrapJsonFileEnvelope(rawContent, false) ?? rawContent;
    const content = stripLineNumberPrefixes(unwrapped);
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
    error: `Unsupported QA action "${action}". Expected "patch_file", "write_file", "inspect_ast", or "load_skill".`,
  };
}

/**
 * Progressive-disclosure capability formatter:
 * - Always renders critical `rule` and `tool` nodes concisely.
 * - Renders `skill` nodes as a compact 1-line index (`- [SKILL:id] name — description`)
 *   unless expanded via `load_skill` (in which case their full playbook/snippet is injected
 *   along with any unlocked 1-hop child capabilities).
 */
export function formatProgressiveCapabilitiesForPrompt(
  nodes: readonly FactoryCapabilityHydratedNode[],
  loadedResult?: FactoryLoadedSkillResult | null,
): string {
  if (nodes.length === 0 && (!loadedResult || loadedResult.loadedNodes.length === 0)) {
    return '';
  }

  const loadedIds = new Set((loadedResult?.loadedNodes ?? []).map((n) => n.id));
  const sections: string[] = [];

  const rulesAndTools = nodes.filter((n) => n.kind !== 'skill');
  if (rulesAndTools.length > 0) {
    sections.push(formatCapabilitiesForPrompt(rulesAndTools));
  }

  const indexedSkills = nodes.filter((n) => n.kind === 'skill' && !loadedIds.has(n.id));
  if (indexedSkills.length > 0) {
    const indexLines = indexedSkills.map(
      (s) => `- [SKILL:${s.id}] ${s.name}: ${s.description}`,
    );
    sections.push(
      [
        'AVAILABLE ROLE SKILLS (compact index — emit {"action":"load_skill","skillIds":["<id>"]} if you need a full playbook):',
        ...indexLines,
      ].join('\n'),
    );
  }

  if (loadedResult && loadedResult.loadedNodes.length > 0) {
    sections.push(
      `LOADED SKILL PLAYBOOKS:\n${formatCapabilitiesForPrompt(loadedResult.loadedNodes)}`,
    );
  }

  if (loadedResult && loadedResult.unlockedChildren.length > 0) {
    const childLines = loadedResult.unlockedChildren.map(
      (c) => `- [${c.kind.toUpperCase()}:${c.id}] ${c.name}: ${c.description}`,
    );
    sections.push(
      [
        'UNLOCKED CHILD CAPABILITIES (call load_skill to expand):',
        ...childLines,
      ].join('\n'),
    );
  }

  return sections.filter(Boolean).join('\n\n');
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

function extractTopLevelObjectKeys(objectText: string, maxKeys = 12): string[] {
  const keys: string[] = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;
  let expectingKey = false;
  let tokenStart = -1;
  let quotedKeyCandidate: string | null = null;
  let capturingQuotedKey: "'" | '"' | null = null;
  let quotedKeyStart = -1;

  for (let i = 0; i < objectText.length; i++) {
    const ch = objectText[i];
    const next = objectText[i + 1] ?? '';

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (capturingQuotedKey) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === capturingQuotedKey) {
        quotedKeyCandidate = objectText.slice(quotedKeyStart, i);
        capturingQuotedKey = null;
      }
      continue;
    }
    if (inSingle) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '`') inTemplate = false;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }

    if (ch === "'" || ch === '"') {
      if (depth === 1 && expectingKey && quotedKeyCandidate === null) {
        capturingQuotedKey = ch;
        quotedKeyStart = i + 1;
      } else if (ch === "'") {
        inSingle = true;
      } else {
        inDouble = true;
      }
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }

    if (ch === '{' || ch === '[' || ch === '(') {
      depth++;
      if (depth === 1 && ch === '{') {
        expectingKey = true;
        tokenStart = i + 1;
        quotedKeyCandidate = null;
      }
      continue;
    }
    if (ch === '}' || ch === ']' || ch === ')') {
      depth--;
      if (depth === 0) break;
      continue;
    }

    if (depth === 1) {
      if (ch === ',') {
        expectingKey = true;
        tokenStart = i + 1;
        quotedKeyCandidate = null;
      } else if (ch === ':' && expectingKey) {
        let key: string | null = quotedKeyCandidate;
        if (key === null && tokenStart >= 0) {
          const rawKey = objectText
            .slice(tokenStart, i)
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/[^\n]*/g, '')
            .trim();
          const keyMatch = /^([A-Za-z_$][\w$]*)$/.exec(rawKey);
          if (keyMatch) {
            key = keyMatch[1];
          }
        }
        if (key && !keys.includes(key)) {
          keys.push(key);
          if (keys.length >= maxKeys) break;
        }
        expectingKey = false;
        tokenStart = -1;
        quotedKeyCandidate = null;
      }
    }
  }
  return keys;
}

function findTopLevelAssignmentEquals(source: string, startIdx: number, maxScan = 200): number {
  const limit = Math.min(source.length, startIdx + maxScan);
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  let angle = 0;
  for (let i = startIdx; i < limit; i++) {
    const ch = source[i];
    const next = source[i + 1] ?? '';
    const prev = i > 0 ? source[i - 1] : '';
    if (ch === '{') brace++;
    else if (ch === '}') brace = Math.max(0, brace - 1);
    else if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === '<') angle++;
    else if (ch === '>' && prev !== '=') angle = Math.max(0, angle - 1);
    else if (
      ch === '=' &&
      next !== '>' &&
      next !== '=' &&
      prev !== '=' &&
      brace === 0 &&
      paren === 0 &&
      bracket === 0 &&
      angle === 0
    ) {
      return i;
    } else if (ch === ';' && brace === 0 && paren === 0 && bracket === 0 && angle === 0) {
      return -1;
    }
  }
  return -1;
}

function sliceBalancedSnippet(source: string, startIdx: number, maxScan = 2500): string {
  const limit = Math.min(source.length, startIdx + maxScan);
  let brace = 0;
  let bracket = 0;
  let paren = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  let sawOpen = false;

  for (let i = startIdx; i < limit; i++) {
    const ch = source[i];
    if (inSingle) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '`') inTemplate = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }

    if (ch === '{') {
      brace++;
      sawOpen = true;
    } else if (ch === '}') {
      brace = Math.max(0, brace - 1);
    } else if (ch === '[') {
      bracket++;
      sawOpen = true;
    } else if (ch === ']') {
      bracket = Math.max(0, bracket - 1);
    } else if (ch === '(') {
      paren++;
      sawOpen = true;
    } else if (ch === ')') {
      paren = Math.max(0, paren - 1);
    }

    if (sawOpen && brace === 0 && bracket === 0 && paren === 0) {
      return source.slice(startIdx, i + 1);
    }
  }
  return source.slice(startIdx, limit);
}

/**
 * Resolves relative and `@/` local import specifiers in `source` against `availablePaths`.
 */
export function extractLocalImportPaths(
  source: string,
  fromFilePath: string,
  availablePaths: readonly string[],
): string[] {
  if (!source || availablePaths.length === 0) return [];
  const norm = (p: string) => p.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const availSet = new Set(availablePaths.map(norm));
  const fromNorm = norm(fromFilePath);
  const fromDir = fromNorm.includes('/') ? fromNorm.split('/').slice(0, -1) : [];

  const importSpecRe =
    /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]((?:\.\.?\/|@\/)[^'"]+)['"]/g;
  const resolved: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = importSpecRe.exec(source)) !== null) {
    const spec = m[1];
    const bases: string[] = [];
    if (spec.startsWith('@/')) {
      const rest = spec.slice(2);
      bases.push(`src/${rest}`, rest);
    } else {
      const parts = [...fromDir];
      for (const seg of spec.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') parts.pop();
        else parts.push(seg);
      }
      bases.push(parts.join('/'));
    }

    for (const base of bases) {
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        `${base}.jsx`,
        `${base}.json`,
        `${base}/index.ts`,
        `${base}/index.tsx`,
      ];
      const match = candidates.find((c) => availSet.has(c));
      if (match) {
        if (!resolved.includes(match)) resolved.push(match);
        break;
      }
    }
  }
  return resolved;
}

/**
 * Extracts a compact, accurate digest of actual exports and data shapes (interface fields,
 * exported object keys, array element keys, function/component signatures) from written
 * dependency files so the Engineer does not hallucinate property names.
 */
export function buildDependencyExportsDigest(
  files: readonly Pick<FactoryFileRecord, 'path' | 'content'>[],
  maxChars = 2400,
): string {
  if (files.length === 0) return '';
  const blocks: string[] = [];
  let usedChars = 0;

  for (const file of files) {
    if (!/\.(?:tsx?|jsx?|mjs|cjs)$/i.test(file.path)) continue;
    const src = file.content.replace(/\r\n?/g, '\n');
    const lines: string[] = [];

    const exportRe =
      /^export\s+(?:(default)\s+)?(?:(async)\s+)?(interface|type|function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm;
    let m: RegExpExecArray | null;
    while ((m = exportRe.exec(src)) !== null) {
      const isDefault = Boolean(m[1]);
      const isAsync = Boolean(m[2]);
      const kind = m[3];
      const name = m[4];
      const startIdx = m.index;
      const prefix = `export ${isDefault ? 'default ' : ''}${isAsync ? 'async ' : ''}${kind} ${name}`;

      if (kind === 'interface') {
        const braceIdx = src.indexOf('{', startIdx);
        if (braceIdx >= 0 && braceIdx - startIdx < 160) {
          const snippet = sliceBalancedSnippet(src, braceIdx, 1200)
            .replace(/\s+/g, ' ')
            .trim();
          const compact = snippet.length > 220 ? `${snippet.slice(0, 217)}...` : snippet;
          lines.push(`  ${prefix} ${compact}`);
          continue;
        }
      } else if (kind === 'type') {
        const semiIdx = src.indexOf(';', startIdx);
        const raw = src
          .slice(startIdx, semiIdx >= 0 && semiIdx - startIdx < 400 ? semiIdx + 1 : startIdx + 240)
          .replace(/\s+/g, ' ')
          .trim();
        lines.push(`  ${raw.length > 240 ? `${raw.slice(0, 237)}...` : raw}`);
        continue;
      } else if (kind === 'function' || kind === 'class') {
        const braceIdx = src.indexOf('{', startIdx);
        const header = (
          braceIdx >= 0 && braceIdx - startIdx < 300
            ? src.slice(startIdx, braceIdx)
            : src.slice(startIdx, startIdx + 180)
        )
          .replace(/\s+/g, ' ')
          .trim();
        lines.push(`  ${header.length > 200 ? `${header.slice(0, 197)}...` : header}`);
        continue;
      } else {
        // const / let / var — inspect type annotation and literal shape (array/object/function)
        const afterNameIdx = startIdx + m[0].length;
        const eqIdx = findTopLevelAssignmentEquals(src, afterNameIdx, 200);
        if (eqIdx >= 0) {
          const typeAnn = src.slice(afterNameIdx, eqIdx).replace(/\s+/g, ' ').trim();
          const rhsStart = src.slice(eqIdx + 1).search(/\S/);
          const rhsIdx = rhsStart >= 0 ? eqIdx + 1 + rhsStart : eqIdx + 1;
          const firstChar = src[rhsIdx] ?? '';
          const typePart = typeAnn ? `${typeAnn}` : '';

          if (firstChar === '[') {
            const arrSnippet = sliceBalancedSnippet(src, rhsIdx, 1800);
            const firstObjIdx = arrSnippet.indexOf('{');
            if (firstObjIdx >= 0 && firstObjIdx < 120) {
              const objKeys = extractTopLevelObjectKeys(arrSnippet.slice(firstObjIdx), 10);
              if (objKeys.length > 0) {
                lines.push(`  ${prefix}${typePart} = Array<{ ${objKeys.join(', ')} }>`);
                continue;
              }
            }
            lines.push(`  ${prefix}${typePart} = Array<...>`);
            continue;
          }
          if (firstChar === '{') {
            const objSnippet = sliceBalancedSnippet(src, rhsIdx, 1800);
            const objKeys = extractTopLevelObjectKeys(objSnippet, 12);
            if (objKeys.length > 0) {
              lines.push(`  ${prefix}${typePart} = { ${objKeys.join(', ')} }`);
              continue;
            }
          }
          const lineEnd = src.indexOf('\n', startIdx);
          const firstLine = src
            .slice(startIdx, lineEnd >= 0 ? lineEnd : startIdx + 160)
            .replace(/\s+/g, ' ')
            .trim();
          lines.push(`  ${firstLine.length > 180 ? `${firstLine.slice(0, 177)}...` : firstLine}`);
          continue;
        }
      }

      lines.push(`  ${prefix}`);
    }

    // Standalone `export default Identifier;` or `export { a, b }`
    const reExportRe = /^export\s+(?:default\s+[A-Za-z_$][\w$]*|\{[^}\n]+\})\s*;?/gm;
    while ((m = reExportRe.exec(src)) !== null) {
      const stmt = m[0].replace(/\s+/g, ' ').trim();
      if (!lines.some((l) => l.trim() === stmt)) {
        lines.push(`  ${stmt.length > 160 ? `${stmt.slice(0, 157)}...` : stmt}`);
      }
    }

    if (lines.length === 0) continue;
    const block = `File: ${file.path}\n${lines.join('\n')}`;
    if (usedChars + block.length + 2 > maxChars) {
      if (blocks.length === 0) {
        blocks.push(block.slice(0, maxChars));
      }
      break;
    }
    blocks.push(block);
    usedChars += block.length + 2;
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
        'ROLE: Software Architect (Software Factory Phase 2 — SOLID/SRP Architecture Blueprint DAG).',
        `TARGET PRESET: ${params.project.preset} (${fileRange}).`,
        'TARGET STACK: Next.js 16 App Router (React 19, TypeScript, Tailwind CSS). Place routes ONLY under src/app/ (src/app/layout.tsx, src/app/page.tsx, src/app/<route>/page.tsx, src/app/api/<resource>/route.ts). NEVER use legacy src/pages/*.',
        'Apply SOLID principles, especially Single-Responsibility Principle (SRP): decompose the app into focused, cohesive files so each file can be implemented cleanly within an 8,000-token context window (<= 5,600 active input tokens).',
        'Order files[] topologically: leaf types/lib/utils first, focused components (src/components/**) and hooks/API routes next, layouts (src/app/layout.tsx) after components, and route pages (src/app/**/page.tsx) LAST (with every component each page imports listed in its dependencies). Do NOT plan *.test.* or *.spec.* files.',
        'DEPENDENCY RULES (STRICT ACYCLIC DAG): "dependencies" MUST list ONLY earlier files in files[] that THIS file directly imports. Leaf files (like src/lib/types.ts or src/lib/data.ts) MUST have "dependencies": []. Never list downstream consumers or self-references in "dependencies".',
        'VERIFICATION COMMAND: Use ONLY scripts defined in package.json (typecheck, build, lint) or direct browser WebContainer commands such as "npx tsc --noEmit" or "npm run typecheck && npm run build". Do NOT include vitest/test commands or reference undefined npm scripts or unbundled tools like eslint.',
        'If you need full instructions for an indexed Next.js 16 skill before designing, you may emit: {"action":"load_skill","skillIds":["skill:..."]} (max 2 hops).',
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

export function isTestFilePath(path: string): boolean {
  return /\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs)$/i.test(path);
}

/**
 * Detects TypeScript declaration / type-only source modules that have no runtime
 * exports and therefore cannot be meaningfully tested with Vitest runtime assertions.
 */
export function isTypeOnlySourcePath(sourcePath: string): boolean {
  const normalized = sourcePath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  if (normalized.endsWith('.d.ts')) return true;
  if (/(?:^|\/)(?:type|types|interface|interfaces)\.ts$/.test(normalized)) return true;
  if (/\.(?:types|interface|interfaces)\.ts$/.test(normalized)) return true;
  if (/^src\/(?:types|interfaces)\/.+\.ts$/.test(normalized)) return true;
  return false;
}

/**
 * Detects semantically impossible runtime assertions on erased TypeScript types/interfaces
 * (e.g., `expect(typeof Foo).toBe('interface')` or CommonJS `require('./types')`) that
 * pass Tree-sitter syntax checks yet can never pass in Vitest.
 */
export function findInvalidTypeRuntimeAssertions(testContent: string): string[] {
  const issues: string[] = [];
  if (
    /typeof\s+[^)]+\)\s*\.\s*(?:toBe|toEqual|toStrictEqual)\s*\(\s*['"](?:interface|type)['"]\s*\)/i.test(
      testContent,
    ) ||
    /typeof\s+\w+\s*===?\s*['"](?:interface|type)['"]/i.test(testContent)
  ) {
    issues.push(
      'Invalid runtime assertion on erased TypeScript type/interface (`typeof ... === "interface"|"type"` can never pass at runtime).',
    );
  }
  if (/\brequire\s*\(\s*['"][^'"]*\/(?:types|interfaces)(?:\.ts)?['"]\s*\)/i.test(testContent)) {
    issues.push(
      'Invalid CommonJS `require(...)` of a type-only module in an ESM Vitest test file.',
    );
  }
  return issues;
}

/**
 * Derives a colocated Vitest/RTL test path for a testable Next.js source file
 * (skipping styles, config, layout, type-only files, and already-test files).
 */
export function deriveTestPathForSourceFile(sourcePath: string): string | null {
  if (isTestFilePath(sourcePath)) return null;
  if (!sourcePath.startsWith('src/')) return null;
  if (sourcePath.endsWith('/layout.tsx') || sourcePath.endsWith('/globals.css')) return null;
  if (isTypeOnlySourcePath(sourcePath)) return null;
  if (/\.tsx$/i.test(sourcePath)) {
    return sourcePath.replace(/\.tsx$/i, '.test.tsx');
  }
  if (/\.ts$/i.test(sourcePath)) {
    return sourcePath.replace(/\.ts$/i, '.test.ts');
  }
  return null;
}

/**
 * Computes a TypeScript/ESM relative import specifier (without extension) from `fromFile` to `toFile`.
 * Example: ("src/lib/data.test.ts", "src/lib/data.ts") => "./data"
 */
export function computeRelativeImportSpecifier(fromFile: string, toFile: string): string {
  const fromParts = fromFile.replace(/\\/g, '/').replace(/^\/+/, '').split('/');
  fromParts.pop(); // directory of fromFile
  const toNorm = toFile.replace(/\\/g, '/').replace(/^\/+/, '');
  const toParts = toNorm.replace(/\.(?:[cm]?ts|[cm]?js|tsx|jsx)$/, '').split('/');
  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length - 1 &&
    fromParts[common] === toParts[common]
  ) {
    common++;
  }
  const up = fromParts.length - common;
  const down = toParts.slice(common).join('/');
  return up === 0 ? `./${down}` : `${'../'.repeat(up)}${down}`;
}

/**
 * Deterministically rewrites broken relative imports in generated test files (e.g. `../src/lib/data`
 * inside `src/lib/data.test.ts` -> `./data`) when the referenced file exists in `knownSourcePaths`.
 */
export function normalizeTestRelativeImports(
  content: string,
  testPath: string,
  knownSourcePaths: readonly string[],
): string {
  const stripExt = (p: string): string =>
    p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.(?:[cm]?ts|[cm]?js|tsx|jsx)$/, '');
  const byStem = new Map<string, string>();
  for (const p of knownSourcePaths) {
    byStem.set(stripExt(p), p);
  }
  const rewrite = (spec: string): string => {
    if (!spec.startsWith('.')) return spec;
    const strippedSpec = spec.replace(/\.(?:[cm]?ts|[cm]?js|tsx|jsx)$/, '');
    const srcMatch = strippedSpec.match(/^(?:\.\.\/)+src\/(.+)$|^\.\/src\/(.+)$/);
    if (srcMatch) {
      const candidateStem = `src/${srcMatch[1] ?? srcMatch[2]}`;
      const match = byStem.get(candidateStem);
      if (match) {
        return computeRelativeImportSpecifier(testPath, match);
      }
    }
    return spec;
  };
  return content
    .replace(
      /(from\s+['"])(\.[^'"]+)(['"])/g,
      (_m, pre: string, spec: string, post: string) => `${pre}${rewrite(spec)}${post}`,
    )
    .replace(
      /(import\s+['"])(\.[^'"]+)(['"])/g,
      (_m, pre: string, spec: string, post: string) => `${pre}${rewrite(spec)}${post}`,
    );
}

export function buildTddSpecPackItems(params: {
  readonly project: FactoryProject;
  readonly prd: FactoryPrdArtifact | undefined;
  readonly blueprint: FactoryBlueprintDag;
  readonly targetSourceFile: FactoryBlueprintFileNode;
  readonly targetTestPath: string;
  readonly capabilitiesText: string;
  readonly episodicText: string;
}): FactoryPackItem[] {
  const testLang = targetTestPathToLang(params.targetTestPath);
  const items: FactoryPackItem[] = [
    {
      id: 'sop:qa_tdd_specs',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: QA Engineer (Software Factory Phase 2.8 — TDD Test Specification Authoring).',
        'Write a focused, deterministic failing Vitest + React Testing Library test file BEFORE implementation begins.',
        'Verify the target module runtime exports, SOLID/SRP contract, and PRD acceptance criteria using pure unit/component assertions (no external network calls or real timers).',
        'STRICT SYNTAX & TYPESCRIPT RULES: Use valid ESM `import { ... } from "..."` with valid JavaScript identifiers (never spaces in identifiers, never `require(...)`). Never assert runtime `typeof` or `toHaveProperty` on TypeScript `interface` or `type` declarations (types are erased at runtime).',
        `Output ONLY the complete test file inside a single fenced code block (\`\`\`${testLang} ... \`\`\`). Do NOT wrap it in a JSON object or emit prose.`,
      ].join('\n'),
    },
  ];
  if (params.capabilitiesText) {
    items.push({
      id: 'cap:tdd_specs',
      bucket: 'capabilities',
      priority: 80,
      content: params.capabilitiesText,
    });
  }
  if (params.episodicText) {
    items.push({
      id: 'epi:tdd_specs',
      bucket: 'episodic',
      priority: 70,
      content: `EPISODIC NOTES:\n${params.episodicText}`,
    });
  }

  const acceptanceText = params.prd?.acceptanceCriteria?.length
    ? `PRD ACCEPTANCE CRITERIA:\n${params.prd.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}`
    : '';
  items.push({
    id: 'ast:tdd_contract',
    bucket: 'ast_blueprint',
    required: true,
    priority: 90,
    content: [
      `SHARED INTERFACES:\n${params.blueprint.interfaces.join('\n') || '(none)'}`,
      acceptanceText,
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  const targetImport = computeRelativeImportSpecifier(
    params.targetTestPath,
    params.targetSourceFile.path,
  );
  const depImportHints = params.targetSourceFile.dependencies
    .filter((d) => !d.endsWith('.css'))
    .map((d) => `${d} -> "${computeRelativeImportSpecifier(params.targetTestPath, d)}"`);

  items.push({
    id: 'work:tdd_target',
    bucket: 'working',
    required: true,
    priority: 100,
    content: [
      `PROJECT: ${params.project.title}`,
      `TEST FILE TO WRITE: ${params.targetTestPath} (${testLang})`,
      `TARGET MODULE UNDER TEST: ${params.targetSourceFile.path} (${params.targetSourceFile.language})`,
      `REQUIRED IMPORT SPECIFIER FOR TARGET: "${targetImport}" (use this exact relative path; do NOT prefix with "../src/")`,
      `MODULE PURPOSE: ${params.targetSourceFile.purpose}`,
      params.targetSourceFile.exports && params.targetSourceFile.exports.length > 0
        ? `REQUIRED EXPORTS TO TEST: ${params.targetSourceFile.exports.join(', ')}`
        : '',
      depImportHints.length > 0
        ? `DEPENDENCY IMPORT SPECIFIERS: ${depImportHints.join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n'),
  });

  return items;
}

function targetTestPathToLang(path: string): string {
  return path.endsWith('.tsx') ? 'tsx' : 'typescript';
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
  readonly failingTestSpecText?: string;
}): FactoryPackItem[] {
  const rlmInstruction = params.allowRlm
    ? 'If you MUST inspect a dependency or project memory before coding (max depth 1), you may emit ONE JSON object: {"action":"inspect_ast","query":{"kind":"read_file_slice"|"find_symbol"|"get_edges",...}} OR {"action":"search_memory","query":"<keywords>"}. Otherwise output ONLY the raw file source inside a single fenced code block (```<lang> ... ```). Do NOT wrap the file in a JSON object like {"path":...,"content":...}.'
    : 'Output ONLY the complete raw file source inside a single fenced code block (```<lang> ... ```). Do NOT wrap the file in a JSON object or emit prose.';

  const items: FactoryPackItem[] = [
    {
      id: 'sop:engineer_coding',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: Software Engineer (Software Factory Phase 3 — SOLID Per-File Implementation).',
        'Apply SOLID principles (Single-Responsibility Principle, explicit typed contracts) and implement clean, type-safe Next.js 16 code that passes TypeScript and runtime verification.',
        `STRICT SINGLE-FILE RULE: Output ONLY the ONE target file (${params.targetFile.path}) inside a single fenced code block, then STOP immediately. Do NOT output any other files from PLANNED FILES.`,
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
    params.failingTestSpecText
      ? `QA TDD TEST SPEC (MUST PASS):\n${params.failingTestSpecText.slice(0, 2400)}`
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

export function buildCodingTddRetryPackItems(params: {
  readonly targetFile: FactoryBlueprintFileNode;
  readonly currentContent: string;
  readonly testPath: string;
  readonly testContent: string;
  readonly testFailureOutput: string;
  readonly attempt: number;
}): FactoryPackItem[] {
  return [
    {
      id: 'sop:tdd_green_retry',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        `ROLE: Software Engineer (TDD Green-Refactor Fix ${params.attempt}/${FACTORY_MAX_TDD_DEV_RETRIES}).`,
        'The QA-authored Vitest/RTL test failed against your implementation. Fix the implementation cleanly while keeping SOLID/SRP boundaries.',
        `Output ONLY the complete raw fixed source for ${params.targetFile.path} inside a single fenced code block (\`\`\`${params.targetFile.language} ... \`\`\`). Do NOT wrap it in a JSON object.`,
      ].join('\n'),
    },
    {
      id: 'ast:tdd_spec',
      bucket: 'ast_blueprint',
      required: true,
      priority: 95,
      content: `QA TDD SPEC (${params.testPath}):\n\`\`\`\n${params.testContent.slice(0, 2000)}\n\`\`\``,
    },
    {
      id: 'work:tdd_failure',
      bucket: 'working',
      required: true,
      priority: 100,
      content: [
        `TARGET FILE: ${params.targetFile.path} (${params.targetFile.language})`,
        `CURRENT IMPLEMENTATION:\n\`\`\`${params.targetFile.language}\n${params.currentContent.slice(0, 2200)}\n\`\`\``,
        `VITEST FAILURE OUTPUT:\n${params.testFailureOutput.slice(0, 1200)}`,
      ].join('\n\n'),
    },
  ];
}

function formatWithLineNumbers(source: string): string {
  return source
    .split('\n')
    .map((line, idx) => `${String(idx + 1).padStart(3, ' ')}| ${line}`)
    .join('\n');
}

export function buildSyntaxRepairPackItems(params: {
  readonly targetFile: FactoryBlueprintFileNode;
  readonly brokenContent: string;
  readonly syntaxErrors?: readonly FactoryAstSyntaxError[];
}): FactoryPackItem[] {
  const errDetails =
    params.syntaxErrors && params.syntaxErrors.length > 0
      ? `\nSYNTAX ERROR LOCATIONS:\n${params.syntaxErrors
          .slice(0, 5)
          .map((e) => `- Line ${e.line}, Col ${e.column} (${e.kind}): ${e.message}${e.snippet ? `\n  > ${e.snippet}` : ''}`)
          .join('\n')}`
      : '';
  return [
    {
      id: 'sop:syntax_repair',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: Software Engineer (Immediate AST Syntax Repair).',
        'web-tree-sitter detected a syntax error in the file you just wrote.',
        'Fix the syntax error while preserving all logic and exports. Return ONLY the complete raw fixed file inside a single fenced code block. Do NOT wrap it in a JSON object.',
      ].join('\n'),
    },
    {
      id: 'work:broken_file',
      bucket: 'working',
      required: true,
      priority: 100,
      content: `FILE: ${params.targetFile.path} (${params.targetFile.language})\nPURPOSE: ${params.targetFile.purpose}${errDetails}\n\nBROKEN SOURCE (line-numbered):\n\`\`\`${params.targetFile.language}\n${formatWithLineNumbers(params.brokenContent)}\n\`\`\``,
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
      id: 'sop:ba_docs',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: Business Analyst (Software Factory Phase 5 — Final Documentation).',
        'Write clear, concise project documentation (Markdown) grounded strictly in the approved PRD, verified file manifest, and QA verification summary.',
        'Include: Overview, Implemented Features, Architecture & File Map, and Verification Status.',
        'Output ONLY raw Markdown. Do NOT wrap it in a JSON object.',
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

// ============================================================================
// Phase R2 & R3: PM Kanban Task Decomposition & Customer <-> PM Chat Protocol
// ============================================================================

/**
 * Deterministically decomposes a Blueprint DAG + PRD into a PM-managed Kanban
 * task list linked to exact file paths and dependency task IDs.
 */
export function buildKanbanTasksFromBlueprint(params: {
  readonly projectId: string;
  readonly blueprint: FactoryBlueprintDag;
  readonly prd?: FactoryPrdArtifact;
  readonly existingTasks?: readonly FactoryTaskRecord[];
  readonly now?: number;
}): readonly FactoryTaskRecord[] {
  const now = params.now ?? Date.now();
  const existingByFile = new Map<string, FactoryTaskRecord>();
  for (const t of params.existingTasks ?? []) {
    for (const fp of t.linkedFilePaths) {
      existingByFile.set(fp, t);
    }
  }

  let nextNum = (params.existingTasks ?? []).reduce((max, t) => {
    const m = /^T-(\d+)$/.exec(t.displayKey);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);

  const fileToTaskId = new Map<string, string>();
  const fileToDisplayKey = new Map<string, string>();
  for (const file of params.blueprint.files) {
    const existing = existingByFile.get(file.path);
    const id = existing?.id ?? `task:${params.projectId}:${file.path}`;
    const displayKey = existing?.displayKey ?? `T-${String(++nextNum).padStart(2, '0')}`;
    fileToTaskId.set(file.path, id);
    fileToDisplayKey.set(file.path, displayKey);
  }

  const tasks: FactoryTaskRecord[] = [];

  params.blueprint.files.forEach((file, idx) => {
    const existing = existingByFile.get(file.path);
    const id = fileToTaskId.get(file.path)!;
    const displayKey = fileToDisplayKey.get(file.path)!;

    const priority: FactoryTaskPriority =
      idx === 0 || file.path.includes('layout.tsx') || file.path.includes('page.tsx')
        ? 'high'
        : 'medium';

    const isTestFile = isTestFilePath(file.path);
    tasks.push({
      id,
      projectId: params.projectId,
      displayKey,
      title: existing?.title ?? (isTestFile ? `Author TDD Spec ${file.path}` : `Implement ${file.path}`),
      description: file.purpose,
      status: existing?.status ?? 'todo',
      priority: existing?.priority ?? priority,
      assigneeRole: existing?.assigneeRole ?? (isTestFile ? 'qa_engineer' : 'engineer'),
      phase: isTestFile ? 'tdd_specs' : 'coding',
      linkedFilePaths: [file.path],
      dependsOnTaskIds: file.dependencies
        .map((dep) => fileToTaskId.get(dep))
        .filter((depId): depId is string => Boolean(depId)),
      acceptanceCriteria:
        existing?.acceptanceCriteria ??
        (file.exports && file.exports.length > 0
          ? [`Export: ${file.exports.join(', ')}`]
          : [`AST-valid ${file.language} module implementing ${file.purpose}`]),
      qaAttempts: existing?.qaAttempts ?? 0,
      lastAgentNote: existing?.lastAgentNote,
      position: idx,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  });

  // Ensure a dedicated QA & Verification task exists at the end of the board
  const existingQa = (params.existingTasks ?? []).find(
    (t) => t.phase === 'verification' || t.id === `task:${params.projectId}:qa-verify`,
  );
  tasks.push({
    id: existingQa?.id ?? `task:${params.projectId}:qa-verify`,
    projectId: params.projectId,
    displayKey: existingQa?.displayKey ?? `T-${String(++nextNum).padStart(2, '0')}`,
    title: existingQa?.title ?? 'Verify Next.js Build & TypeScript',
    description: `Run "${params.blueprint.verificationCommand}" in Browser WebContainer and confirm zero errors.`,
    status: existingQa?.status ?? 'todo',
    priority: 'high',
    assigneeRole: 'qa_engineer',
    phase: 'verification',
    linkedFilePaths: [],
    dependsOnTaskIds: tasks.map((t) => t.id),
    acceptanceCriteria: params.prd?.acceptanceCriteria.slice(0, 3) ?? [
      `Command "${params.blueprint.verificationCommand}" exits with code 0`,
    ],
    qaAttempts: existingQa?.qaAttempts ?? 0,
    lastAgentNote: existingQa?.lastAgentNote,
    position: tasks.length,
    createdAt: existingQa?.createdAt ?? now,
    updatedAt: now,
  });

  return tasks;
}

/**
 * Formats a compact (<= 250 tokens) Kanban board digest for PM Chat / Architect prompts.
 */
export function formatKanbanSummaryForPrompt(tasks: readonly FactoryTaskRecord[]): string {
  if (tasks.length === 0) return '(No Kanban tasks yet)';
  const counts: Record<string, number> = {};
  for (const t of tasks) {
    counts[t.status] = (counts[t.status] ?? 0) + 1;
  }
  const summaryLine = Object.entries(counts)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  const lines = tasks.slice(0, 15).map((t) => {
    const files = t.linkedFilePaths.length > 0 ? ` [${t.linkedFilePaths.join(', ')}]` : '';
    return `- ${t.displayKey} (${t.status}, ${t.priority}, ${t.assigneeRole}): ${t.title}${files}`;
  });
  return `KANBAN SUMMARY (${summaryLine}):\n${lines.join('\n')}`;
}

export function formatActiveTaskForPrompt(task: FactoryTaskRecord | null | undefined): string {
  if (!task) return '';
  return [
    `ACTIVE KANBAN TASK: ${task.displayKey} — ${task.title}`,
    `STATUS: ${task.status} | PRIORITY: ${task.priority}`,
    `DESCRIPTION: ${task.description}`,
    task.acceptanceCriteria.length > 0
      ? `ACCEPTANCE: ${task.acceptanceCriteria.join('; ')}`
      : '',
    task.lastAgentNote ? `LAST NOTE: ${task.lastAgentNote}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export interface PmChatNewTaskSpec {
  readonly title: string;
  readonly description: string;
  readonly priority: FactoryTaskPriority;
  readonly filePath: string;
  readonly language: string;
  readonly acceptanceCriteria: readonly string[];
}

export interface PmChatParsedResponse {
  readonly reply: string;
  readonly intent: 'clarification' | 'change_request' | 'status' | 'plan_delta';
  readonly customerInstruction?: string;
  readonly newTasks: readonly PmChatNewTaskSpec[];
  readonly reopenTaskKeys: readonly string[];
  readonly shouldRunPendingTasks: boolean;
}

export interface BaChatToolCall {
  readonly tool: 'search_knowledge_base' | 'search_openalex';
  readonly query: string;
}

export interface BaChatParsedResponse {
  readonly toolCall?: BaChatToolCall;
  readonly reply: string;
  readonly intent:
    | 'clarification'
    | 'change_request'
    | 'status'
    | 'plan_delta'
    | 'prd_draft';
  readonly customerInstruction?: string;
  readonly prdDraft?: FactoryPrdArtifact;
  readonly requirementName?: string;
  readonly newTasks: readonly PmChatNewTaskSpec[];
  readonly reopenTaskKeys: readonly string[];
  readonly shouldRunPendingTasks: boolean;
}

export function buildChatCompactionPackItems(params: {
  readonly channel: FactoryChatChannel;
  readonly previousSummary?: string;
  readonly messagesToCompact: readonly FactoryMessageRecord[];
}): FactoryPackItem[] {
  const channelLabel =
    params.channel === 'product_manager'
      ? 'Customer <-> Project Manager (Task Status & Kanban)'
      : 'Customer <-> Business Analyst (Requirements & PRDs)';
  const transcript = params.messagesToCompact
    .map((m) => `${m.sender.toUpperCase()}: ${m.content.replace(/\s+/g, ' ').trim().slice(0, 320)}`)
    .join('\n');

  return [
    {
      id: 'sop:chat_compaction',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        `ROLE: Conversation Compactor for ${channelLabel}.`,
        'Merge the prior summary (if any) and the newly aged-out turns into a crisp bulleted summary (<= 8 bullets, <= 180 words).',
        'Preserve: concrete requirements, approved/rejected decisions, task keys (T-XX), constraints, and open questions.',
        'Drop greetings and filler. Output plain markdown bullets only — no JSON wrapper.',
      ].join('\n'),
    },
    {
      id: 'work:chat_compaction_input',
      bucket: 'working',
      required: true,
      priority: 100,
      content: [
        params.previousSummary ? `PREVIOUS SUMMARY:\n${params.previousSummary}` : '',
        `TURNS TO COMPACT:\n${transcript}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

export function buildDeterministicChatSummary(params: {
  readonly previousSummary?: string;
  readonly messagesToCompact: readonly FactoryMessageRecord[];
}): string {
  const lines: string[] = [];
  if (params.previousSummary?.trim()) {
    lines.push(params.previousSummary.trim());
  }
  for (const m of params.messagesToCompact) {
    const clean = m.content.replace(/\s+/g, ' ').trim().slice(0, 140);
    if (clean) {
      lines.push(`- ${m.sender.toUpperCase()}: ${clean}`);
    }
  }
  return lines.join('\n').slice(-1200);
}

export function buildBaChatPackItems(params: {
  readonly project: FactoryProject;
  readonly prd: FactoryPrdArtifact | null;
  readonly blueprint: FactoryBlueprintDag | null;
  readonly tasks: readonly FactoryTaskRecord[];
  readonly recentMessages: readonly FactoryMessageRecord[];
  readonly conversationSummary?: string;
  readonly customerMessage: string;
  readonly episodicText: string;
  readonly capabilitiesText: string;
  readonly kbEnabled: boolean;
  readonly openAlexEnabled: boolean;
  readonly researchContext?: string;
  readonly allowResearchTools: boolean;
}): FactoryPackItem[] {
  const availableTools: string[] = [];
  if (params.allowResearchTools && params.kbEnabled) {
    availableTools.push('{"tool":"search_knowledge_base","query":"..."}');
  }
  if (params.allowResearchTools && params.openAlexEnabled) {
    availableTools.push('{"tool":"search_openalex","query":"..."}');
  }

  const toolLine =
    availableTools.length > 0
      ? `RESEARCH TOOLS (optional — emit ONLY this JSON if you need domain facts before answering): ${availableTools.join(' OR ')}`
      : 'Research tool calls are disabled for this turn; emit your final BA response JSON directly.';

  const items: FactoryPackItem[] = [
    {
      id: 'sop:ba_chat',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: Business Analyst (BuddhiAI Software Factory — Customer Requirements & PRD Lead).',
        'You talk directly with the Customer to clarify requirements, research domain knowledge (Knowledge Base / OpenAlex), draft PRDs, and queue small fixes.',
        toolLine,
        'FINAL RESPONSE CONTRACT — Return ONLY valid JSON matching this schema:',
        '{"reply":"concise reply to customer","intent":"clarification|prd_draft|change_request|status|plan_delta","requirementName":"short-kebab-slug","prdDraft":{"goals":["..."],"userStories":["..."],"acceptanceCriteria":["..."],"constraints":["..."]},"customerInstruction":"optional short rule to remember","newTasks":[{"title":"...","description":"...","priority":"high|medium|low","filePath":"src/...","language":"tsx|typescript|css","acceptanceCriteria":["..."]}],"reopenTaskKeys":["T-01"],"shouldRunPendingTasks":false}',
        'RULES:',
        '1. When the customer describes a new app or a major new feature (or when no PRD exists yet), set intent="prd_draft", include a complete "prdDraft" (non-empty goals and acceptanceCriteria) and "requirementName", and ask the customer to click "Approve PRD" to hand off to Architect -> PM -> Developer.',
        '2. For small bug fixes or minor UI tweaks on an already-built project, omit prdDraft and populate newTasks or reopenTaskKeys instead.',
        '3. Keep every requirement scoped so Architect & PM can break it into SOLID/SRP tasks fitting an 8,000-token context window.',
      ].join('\n'),
    },
  ];

  if (params.capabilitiesText) {
    items.push({
      id: 'cap:ba_chat',
      bucket: 'capabilities',
      priority: 75,
      content: params.capabilitiesText,
    });
  }

  if (params.conversationSummary?.trim()) {
    items.push({
      id: 'comp:ba_chat_summary',
      bucket: 'episodic',
      priority: 85,
      content: `COMPACTED EARLIER BA CONVERSATION:\n${params.conversationSummary.trim()}`,
    });
  }

  if (params.episodicText) {
    items.push({
      id: 'epi:ba_chat',
      bucket: 'episodic',
      priority: 75,
      content: `EPISODIC NOTES & CUSTOMER INSTRUCTIONS:\n${params.episodicText}`,
    });
  }

  const astLines = [
    `PROJECT: ${params.project.title} (status=${params.project.status}, phase=${params.project.currentPhase}, preset=${params.project.preset})`,
    `BRIEF: ${params.project.brief}`,
    params.prd ? `CURRENT PRD GOALS: ${params.prd.goals.join('; ')}` : 'CURRENT PRD: (Not drafted yet)',
    params.blueprint
      ? `FILES:\n${params.blueprint.files.map((f) => `- ${f.path}: ${f.purpose}`).join('\n')}`
      : 'FILES: (Architecture not created yet)',
    formatKanbanSummaryForPrompt(params.tasks),
  ];

  items.push({
    id: 'ast:ba_context',
    bucket: 'ast_blueprint',
    required: true,
    priority: 90,
    content: astLines.join('\n\n'),
  });

  const history = params.recentMessages
    .slice(-FACTORY_CHAT_RECENT_WINDOW)
    .map((m) => `${m.sender.toUpperCase()}: ${m.content}`)
    .join('\n');

  items.push({
    id: 'work:ba_chat_turn',
    bucket: 'working',
    required: true,
    priority: 100,
    content: [
      params.researchContext ? `RESEARCH RESULTS:\n${params.researchContext}` : '',
      history ? `RECENT CHAT:\n${history}` : '',
      `LATEST CUSTOMER MESSAGE:\n${params.customerMessage}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  return items;
}

export function parseBaChatResponse(raw: string): BaChatParsedResponse {
  const jsonRes = extractJsonObject(raw);
  if (!jsonRes.ok) {
    return {
      reply: raw.trim() || 'Understood. Let me know if you want me to draft the PRD.',
      intent: 'clarification',
      newTasks: [],
      reopenTaskKeys: [],
      shouldRunPendingTasks: false,
    };
  }

  const obj = jsonRes.value;
  const rawTool = typeof obj['tool'] === 'string' ? obj['tool'].trim() : '';
  const rawQuery = typeof obj['query'] === 'string' ? obj['query'].trim() : '';
  if (
    (rawTool === 'search_knowledge_base' || rawTool === 'search_openalex') &&
    rawQuery.length > 0
  ) {
    return {
      toolCall: { tool: rawTool, query: rawQuery },
      reply: '',
      intent: 'clarification',
      newTasks: [],
      reopenTaskKeys: [],
      shouldRunPendingTasks: false,
    };
  }

  const base = parsePmChatResponse(raw);
  let prdDraft: FactoryPrdArtifact | undefined;
  if (obj['prdDraft'] && typeof obj['prdDraft'] === 'object' && !Array.isArray(obj['prdDraft'])) {
    const parsedPrd = parsePrdArtifact(JSON.stringify(obj['prdDraft']));
    if (parsedPrd.ok) {
      prdDraft = parsedPrd.value;
    }
  }

  const rawIntent = typeof obj['intent'] === 'string' ? obj['intent'].trim() : base.intent;
  const intent: BaChatParsedResponse['intent'] = prdDraft
    ? 'prd_draft'
    : rawIntent === 'prd_draft' ||
        rawIntent === 'change_request' ||
        rawIntent === 'status' ||
        rawIntent === 'plan_delta'
      ? rawIntent
      : 'clarification';

  const requirementName =
    typeof obj['requirementName'] === 'string' && obj['requirementName'].trim()
      ? obj['requirementName'].trim()
      : undefined;

  return {
    reply: base.reply,
    intent,
    customerInstruction: base.customerInstruction,
    prdDraft,
    requirementName,
    newTasks: base.newTasks,
    reopenTaskKeys: base.reopenTaskKeys,
    shouldRunPendingTasks: base.shouldRunPendingTasks,
  };
}

export function buildDeveloperQaFixPackItems(params: {
  readonly blueprint: FactoryBlueprintDag;
  readonly targetFile: FactoryFileRecord;
  readonly existingFilePaths?: readonly string[];
  readonly dependencySignaturesText?: string;
  readonly failingTestSpecText?: string;
  readonly qaComment: string;
  readonly digest: FactoryLogDigestResult | undefined;
  readonly fallbackStderr: string;
  readonly capabilitiesText: string;
  readonly episodicText: string;
  readonly allowRlm: boolean;
  readonly rlmSliceText?: string;
  readonly nudgeMessage?: string;
  readonly developerNote?: string;
  readonly stageLabel?: string;
  readonly maxAttempts?: number;
  readonly attempt: number;
  readonly constrainedMode?: boolean;
}): FactoryPackItem[] {
  const stageLabel = params.stageLabel ?? 'QA-Rejected Task';
  const maxAttempts = params.maxAttempts ?? FACTORY_MAX_QA_RETRIES;
  const sourceLines = params.targetFile.content.split('\n');
  const targetLine = (() => {
    const normalizedTarget = params.targetFile.path.replaceAll('\\', '/');
    for (const ptr of params.digest?.file_pointers ?? []) {
      const m = /^(.+?)(?:\((\d+)(?:,\d+)?\)|:(\d+)(?::\d+)?)$/.exec(ptr.trim());
      if (!m) continue;
      const p = m[1].replaceAll('\\', '/');
      if (p === normalizedTarget || normalizedTarget.endsWith(p) || p.endsWith(normalizedTarget)) {
        const parsed = Number.parseInt(m[2] ?? m[3] ?? '', 10);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= sourceLines.length) {
          return parsed;
        }
      }
    }
    return null;
  })();

  const errorLineFocusBlock =
    targetLine !== null
      ? (() => {
          const lineText = sourceLines[targetLine - 1] ?? '';
          const start = Math.max(0, targetLine - 3);
          const end = Math.min(sourceLines.length, targetLine + 2);
          const rawContext = sourceLines.slice(start, end).join('\n');
          return [
            `ERROR LINE (copy EXACTLY, no "N|" prefix):`,
            `  line ${targetLine}: ${lineText}`,
            `CONTEXT ±2 (raw, no line numbers):`,
            `\`\`\`${params.targetFile.language}\n${rawContext}\n\`\`\``,
          ].join('\n');
        })()
      : '';

  const currentSourceBlock = (() => {
    if (sourceLines.length <= 80 || targetLine === null) {
      return `CURRENT SOURCE (line-numbered for reference only — never copy "N|"):\n\`\`\`${params.targetFile.language}\n${formatWithLineNumbers(params.targetFile.content)}\n\`\`\``;
    }
    const winStart = Math.max(0, targetLine - 26);
    const winEnd = Math.min(sourceLines.length, targetLine + 25);
    const slice = sourceLines
      .slice(winStart, winEnd)
      .map((l, idx) => `${String(winStart + idx + 1).padStart(3, ' ')}| ${l}`)
      .join('\n');
    return `CURRENT SOURCE WINDOW (lines ${winStart + 1}-${winEnd} of ${sourceLines.length}; line-numbered for reference only — never copy "N|"):\n\`\`\`${params.targetFile.language}\n${slice}\n\`\`\``;
  })();

  const sopLines = params.constrainedMode
    ? [
        `ROLE: Software Engineer (Fixing ${stageLabel} — Cycle ${params.attempt}/${maxAttempts}).`,
        params.stageLabel
          ? 'Your self-check failed before handing this task to QA. Fix the root cause cleanly.'
          : 'QA failed verification and posted a review comment explaining the errors. Fix the root cause cleanly.',
        'Call the most appropriate tool (prefer patch_file for small fixes).',
        'Do NOT include "N|" line-number prefixes in search or replace.',
        'Fix the actual bug; never delete or weaken tests.',
        'Only edit files that exist in EXISTING PROJECT FILES (prefer TARGET FILE). Do NOT import modules that do not exist yet.',
      ]
    : [
        `ROLE: Software Engineer (Fixing ${stageLabel} — Cycle ${params.attempt}/${maxAttempts}).`,
        params.stageLabel
          ? 'Your self-check failed before handing this task to QA. Fix the root cause cleanly.'
          : 'QA failed verification and posted a review comment explaining the errors. Fix the root cause cleanly.',
        'Return ONLY valid JSON choosing one action:',
        '1. {"action":"patch_file","path":"...","search":"unique existing block","replace":"fixed block","bugLesson":"short lesson"}',
        '2. {"action":"write_file","path":"...","language":"...","content":"full fixed file","bugLesson":"short lesson"}',
        '3. {"action":"load_skill","skillIds":["skill:nextjs-troubleshooting-diagnostics"]} (at most once per attempt)',
        params.allowRlm
          ? '4. {"action":"inspect_ast","query":{"kind":"read_file_slice"|"find_symbol"|"get_edges",...}} (at most once per attempt)'
          : '',
        'Do NOT include "N|" line-number prefixes in search or replace. Do NOT include a "context" field.',
        'Fix the actual bug; never delete or weaken tests.',
        'Only edit files that exist in EXISTING PROJECT FILES (prefer TARGET FILE). Do NOT import modules that do not exist yet.',
      ];

  const items: FactoryPackItem[] = [
    {
      id: 'sop:dev_qa_fix',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: sopLines.filter(Boolean).join('\n'),
    },
  ];
  if (params.capabilitiesText) {
    items.push({
      id: 'cap:dev_fix',
      bucket: 'capabilities',
      priority: 80,
      content: params.capabilitiesText,
    });
  }
  if (params.episodicText) {
    items.push({
      id: 'epi:dev_fix',
      bucket: 'episodic',
      priority: 75,
      content: `EPISODIC NOTES:\n${params.episodicText}`,
    });
  }
  items.push({
    id: 'ast:dev_fix_target',
    bucket: 'ast_blueprint',
    required: true,
    priority: 95,
    content: [
      `VERIFICATION COMMAND: ${params.blueprint.verificationCommand}`,
      params.existingFilePaths && params.existingFilePaths.length > 0
        ? `EXISTING PROJECT FILES: ${params.existingFilePaths.slice(0, 30).join(', ')}`
        : '',
      params.dependencySignaturesText
        ? `DEPENDENCY EXPORTS & SIGNATURES:\n${params.dependencySignaturesText.slice(0, 2400)}`
        : '',
      `TARGET FILE: ${params.targetFile.path} (${params.targetFile.language})`,
      errorLineFocusBlock,
      currentSourceBlock,
    ]
      .filter(Boolean)
      .join('\n\n'),
  });
  if (params.failingTestSpecText && params.failingTestSpecText.trim().length > 0) {
    items.push({
      id: 'ast:dev_fix_test_spec',
      bucket: 'ast_blueprint',
      priority: 88,
      content: `PAIRED FAILING TEST SPEC:\n\`\`\`tsx\n${params.failingTestSpecText.slice(0, 1800)}\n\`\`\``,
    });
  }

  const errorBlock = params.digest?.digest || params.fallbackStderr.slice(0, 1200);
  const reactChildGuidance = buildReactChildObjectGuidance(
    [params.qaComment, errorBlock].filter(Boolean).join('\n'),
    { path: params.targetFile.path, content: params.targetFile.content },
  );
  items.push({
    id: 'work:dev_fix_error',
    bucket: 'working',
    required: true,
    priority: 100,
    content: [
      `REVIEW / FAILURE COMMENT:\n${params.qaComment}`,
      params.developerNote ? `USER FIX GUIDANCE:\n${params.developerNote}` : '',
      `ERROR DETAILS:\n${errorBlock}`,
      reactChildGuidance ?? '',
      params.rlmSliceText ? `RLM DEPTH-1 INSPECTION RESULT:\n${params.rlmSliceText}` : '',
      params.nudgeMessage ? `GUARDRAIL NOTICE:\n${params.nudgeMessage}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  return items;
}

export function buildPmChatPackItems(params: {
  readonly project: FactoryProject;
  readonly prd: FactoryPrdArtifact | null;
  readonly blueprint: FactoryBlueprintDag | null;
  readonly tasks: readonly FactoryTaskRecord[];
  readonly recentMessages: readonly FactoryMessageRecord[];
  readonly conversationSummary?: string;
  readonly customerMessage: string;
  readonly episodicText: string;
  readonly capabilitiesText: string;
}): FactoryPackItem[] {
  const items: FactoryPackItem[] = [
    {
      id: 'sop:pm_chat',
      bucket: 'sop',
      required: true,
      priority: 100,
      content: [
        'ROLE: Project Manager (BuddhiAI Next.js 16 Software Factory).',
        'You are chatting directly with the Customer. Be concise, helpful, and action-oriented.',
        'Return ONLY valid JSON matching this schema:',
        '{"reply":"concise reply to customer","intent":"clarification|change_request|status|plan_delta","customerInstruction":"optional short rule to remember","newTasks":[{"title":"...","description":"...","priority":"high|medium|low","filePath":"src/...","language":"tsx|typescript|css","acceptanceCriteria":["..."]}],"reopenTaskKeys":["T-01"],"shouldRunPendingTasks":false}',
        'Only populate newTasks or reopenTaskKeys when the customer asks for a new feature, UI tweak, or bug fix.',
      ].join('\n'),
    },
  ];

  if (params.capabilitiesText) {
    items.push({
      id: 'cap:pm_chat',
      bucket: 'capabilities',
      priority: 75,
      content: params.capabilitiesText,
    });
  }

  if (params.conversationSummary?.trim()) {
    items.push({
      id: 'comp:pm_chat_summary',
      bucket: 'episodic',
      priority: 85,
      content: `COMPACTED EARLIER PM CONVERSATION:\n${params.conversationSummary.trim()}`,
    });
  }

  if (params.episodicText) {
    items.push({
      id: 'epi:pm_chat',
      bucket: 'episodic',
      priority: 75,
      content: `EPISODIC NOTES & CUSTOMER INSTRUCTIONS:\n${params.episodicText}`,
    });
  }

  const astLines = [
    `PROJECT: ${params.project.title} (status=${params.project.status}, phase=${params.project.currentPhase})`,
    `BRIEF: ${params.project.brief}`,
    params.blueprint
      ? `FILES:\n${params.blueprint.files.map((f) => `- ${f.path}: ${f.purpose}`).join('\n')}`
      : 'FILES: (Blueprint not created yet)',
    formatKanbanSummaryForPrompt(params.tasks),
  ];

  items.push({
    id: 'ast:pm_context',
    bucket: 'ast_blueprint',
    required: true,
    priority: 90,
    content: astLines.join('\n\n'),
  });

  const history = params.recentMessages
    .slice(-FACTORY_CHAT_RECENT_WINDOW)
    .map((m) => `${m.sender.toUpperCase()}: ${m.content}`)
    .join('\n');

  items.push({
    id: 'work:pm_chat_turn',
    bucket: 'working',
    required: true,
    priority: 100,
    content: [
      history ? `RECENT CHAT:\n${history}` : '',
      `LATEST CUSTOMER MESSAGE:\n${params.customerMessage}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  return items;
}

export function parsePmChatResponse(raw: string): PmChatParsedResponse {
  const jsonRes = extractJsonObject(raw);
  if (!jsonRes.ok) {
    return {
      reply: raw.trim() || 'Understood. I have noted your instruction.',
      intent: 'clarification',
      newTasks: [],
      reopenTaskKeys: [],
      shouldRunPendingTasks: false,
    };
  }

  const obj = jsonRes.value;
  const reply =
    typeof obj['reply'] === 'string' && obj['reply'].trim()
      ? obj['reply'].trim()
      : 'Understood. I have updated the project board.';
  const rawIntent = typeof obj['intent'] === 'string' ? obj['intent'].trim() : 'clarification';
  const intent: PmChatParsedResponse['intent'] =
    rawIntent === 'change_request' ||
    rawIntent === 'status' ||
    rawIntent === 'plan_delta'
      ? rawIntent
      : 'clarification';

  const customerInstruction =
    typeof obj['customerInstruction'] === 'string' && obj['customerInstruction'].trim()
      ? obj['customerInstruction'].trim()
      : undefined;

  const newTasks: PmChatNewTaskSpec[] = [];
  if (Array.isArray(obj['newTasks'])) {
    for (const item of obj['newTasks']) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const title = typeof rec['title'] === 'string' ? rec['title'].trim() : '';
      const rawPath = typeof rec['filePath'] === 'string' ? rec['filePath'].trim() : '';
      if (!title || !rawPath) continue;
      let safePath = rawPath;
      try {
        safePath = sanitizeFactoryZipPath(rawPath);
      } catch {
        continue;
      }
      const priority: FactoryTaskPriority =
        rec['priority'] === 'high' || rec['priority'] === 'low' ? rec['priority'] : 'medium';
      const language =
        typeof rec['language'] === 'string' && rec['language'].trim()
          ? rec['language'].trim()
          : inferLanguageFromPath(safePath);
      newTasks.push({
        title,
        description:
          typeof rec['description'] === 'string' && rec['description'].trim()
            ? rec['description'].trim()
            : title,
        priority,
        filePath: safePath,
        language,
        acceptanceCriteria: asStringArray(rec['acceptanceCriteria']),
      });
    }
  }

  const reopenTaskKeys = asStringArray(obj['reopenTaskKeys']);
  const shouldRunPendingTasks =
    obj['shouldRunPendingTasks'] === true ||
    newTasks.length > 0 ||
    reopenTaskKeys.length > 0;

  return {
    reply,
    intent,
    customerInstruction,
    newTasks,
    reopenTaskKeys,
    shouldRunPendingTasks,
  };
}
