/**
 * Deterministic Software Factory code guardrails protecting Gemma 4 E4B/E2B
 * from patch drift, repetitive tool loops, and zero-progress stalls.
 */

export type FuzzyMatchStage =
  | 'exact'
  | 'line_trimmed'
  | 'block_anchor'
  | 'whitespace_normalized'
  | 'indentation_flexible';

export interface FuzzyReplaceResult {
  readonly ok: boolean;
  readonly content: string;
  readonly stage: FuzzyMatchStage | null;
  readonly matchCount: number;
  readonly startLine: number | null;
  readonly endLine: number | null;
  readonly reason: string | null;
}

interface LineSpanMatch {
  readonly startLineIdx: number;
  readonly endLineIdx: number; // exclusive
}

function detectEol(text: string): '\r\n' | '\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

function splitLines(text: string): string[] {
  return normalizeEol(text).split('\n');
}

function collapseWhitespace(line: string): string {
  return line.trim().replace(/\s+/g, ' ');
}

function getLeadingWhitespace(line: string): string {
  const match = line.match(/^[\t ]*/);
  return match ? match[0] : '';
}

function getMinIndentLength(lines: readonly string[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    if (line.trim().length === 0) continue;
    const indentLen = getLeadingWhitespace(line).length;
    if (indentLen < min) min = indentLen;
  }
  return Number.isFinite(min) ? min : 0;
}

function getBaseIndentPrefix(lines: readonly string[]): string {
  let best: string | null = null;
  for (const line of lines) {
    if (line.trim().length === 0) continue;
    const ws = getLeadingWhitespace(line);
    if (best === null || ws.length < best.length) {
      best = ws;
    }
  }
  return best ?? '';
}

function reindentBlock(
  replaceLines: readonly string[],
  searchLines: readonly string[],
  matchedTargetLines: readonly string[],
): string[] {
  const searchMin = getMinIndentLength(searchLines);
  const replaceMin = getMinIndentLength(replaceLines);
  const baseStrip = Math.min(searchMin, replaceMin);
  const targetPrefix = getBaseIndentPrefix(matchedTargetLines);

  return replaceLines.map((line) => {
    if (line.trim().length === 0) return '';
    const stripped = line.slice(Math.min(baseStrip, getLeadingWhitespace(line).length));
    return targetPrefix + stripped;
  });
}

function findLineWindowMatches(
  sourceLines: readonly string[],
  searchLines: readonly string[],
  comparator: (srcLine: string, searchLine: string) => boolean,
): LineSpanMatch[] {
  const m = searchLines.length;
  if (m === 0 || m > sourceLines.length) return [];

  const matches: LineSpanMatch[] = [];
  for (let i = 0; i <= sourceLines.length - m; i++) {
    let allMatch = true;
    for (let j = 0; j < m; j++) {
      if (!comparator(sourceLines[i + j], searchLines[j])) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      matches.push({ startLineIdx: i, endLineIdx: i + m });
    }
  }
  return matches;
}

/**
 * Stage 3: Block-anchor matcher.
 * Requires >= 3 lines: first and last non-empty lines match (trimmed), and
 * at least 50% of inner lines match (trimmed) within a window of equal length.
 */
function findBlockAnchorMatches(
  sourceLines: readonly string[],
  searchLines: readonly string[],
): LineSpanMatch[] {
  const m = searchLines.length;
  if (m < 3 || m > sourceLines.length) return [];

  const firstAnchor = searchLines[0].trim();
  const lastAnchor = searchLines[m - 1].trim();
  if (!firstAnchor || !lastAnchor) return [];

  const matches: LineSpanMatch[] = [];
  for (let i = 0; i <= sourceLines.length - m; i++) {
    if (sourceLines[i].trim() !== firstAnchor) continue;
    if (sourceLines[i + m - 1].trim() !== lastAnchor) continue;

    const innerCount = m - 2;
    let innerHits = 0;
    for (let j = 1; j < m - 1; j++) {
      if (collapseWhitespace(sourceLines[i + j]) === collapseWhitespace(searchLines[j])) {
        innerHits++;
      }
    }
    if (innerCount === 0 || innerHits / innerCount >= 0.5) {
      matches.push({ startLineIdx: i, endLineIdx: i + m });
    }
  }
  return matches;
}

/**
 * Stage 5: Indentation-flexible matcher.
 * Strips each block's minimum common indentation and compares relative indentation + content.
 */
function findIndentationFlexibleMatches(
  sourceLines: readonly string[],
  searchLines: readonly string[],
): LineSpanMatch[] {
  const m = searchLines.length;
  if (m === 0 || m > sourceLines.length) return [];

  const searchMin = getMinIndentLength(searchLines);
  const normalizedSearch = searchLines.map((line) =>
    line.trim().length === 0 ? '' : line.slice(Math.min(searchMin, getLeadingWhitespace(line).length)),
  );

  const matches: LineSpanMatch[] = [];
  for (let i = 0; i <= sourceLines.length - m; i++) {
    const slice = sourceLines.slice(i, i + m);
    const sliceMin = getMinIndentLength(slice);
    let allMatch = true;
    for (let j = 0; j < m; j++) {
      const normSrc =
        slice[j].trim().length === 0
          ? ''
          : slice[j].slice(Math.min(sliceMin, getLeadingWhitespace(slice[j]).length));
      if (normSrc !== normalizedSearch[j]) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      matches.push({ startLineIdx: i, endLineIdx: i + m });
    }
  }
  return matches;
}

function applyLineSpanReplace(
  sourceLines: readonly string[],
  span: LineSpanMatch,
  replacementLines: readonly string[],
  eol: '\r\n' | '\n',
): string {
  const updated = [
    ...sourceLines.slice(0, span.startLineIdx),
    ...replacementLines,
    ...sourceLines.slice(span.endLineIdx),
  ];
  return updated.join(eol);
}

/**
 * 5-stage cascading patch matcher:
 * 1. exact
 * 2. line_trimmed
 * 3. block_anchor
 * 4. whitespace_normalized
 * 5. indentation_flexible (with automatic target-indentation re-indent)
 *
 * Rejects ambiguous multi-matches at any stage to prevent silent corruption.
 */
const LINE_NUMBER_PREFIX_RE = /^\s*\d+\|\s?/;
const STRAY_SOURCE_FENCE_LINE_RE = /^[ \t]*`{3,}[ \t]*(?:[A-Za-z0-9_+-]+)?[ \t]*$/;

/**
 * Strips leading `N|` line-number prefixes (as emitted by `formatWithLineNumbers`)
 * when at least `minRatio` (default 60%) of non-empty lines carry them. Leaves normal code untouched.
 */
export function stripLineNumberPrefixes(text: string, minRatio = 0.6): string {
  const lines = normalizeEol(text).split('\n');
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return text;
  const prefixedCount = nonEmpty.filter((l) => LINE_NUMBER_PREFIX_RE.test(l)).length;
  if (prefixedCount / nonEmpty.length < minRatio) return text;
  const eol = detectEol(text);
  return lines.map((l) => l.replace(LINE_NUMBER_PREFIX_RE, '')).join(eol);
}

/**
 * Deterministic sanitizer for generated/patched source files:
 * 1. Strips leading `N|` line-number gutters when >= 80% of non-empty lines carry them.
 * 2. Removes stray markdown fence lines (e.g. ```` ``` ````, ```` ```tsx ````) outside template literals.
 * Leaves markdown files (`.md`/`.mdx`) untouched.
 */
export function sanitizeSourceFileContent(
  source: string,
  filePath?: string,
): {
  readonly content: string;
  readonly changed: boolean;
  readonly removedFenceLines: number;
  readonly strippedLineNumbers: boolean;
} {
  if (!source) {
    return { content: source, changed: false, removedFenceLines: 0, strippedLineNumbers: false };
  }
  if (filePath && /\.(?:md|mdx)$/i.test(filePath)) {
    return { content: source, changed: false, removedFenceLines: 0, strippedLineNumbers: false };
  }

  const eol = detectEol(source);
  const afterGutter = stripLineNumberPrefixes(source, 0.8);
  const strippedLineNumbers = afterGutter !== source;

  const lines = normalizeEol(afterGutter).split('\n');
  const kept: string[] = [];
  let removedFenceLines = 0;
  let inTemplate = false;
  let inBlockComment = false;

  for (const line of lines) {
    if (!inTemplate && !inBlockComment && STRAY_SOURCE_FENCE_LINE_RE.test(line)) {
      removedFenceLines++;
      continue;
    }

    kept.push(line);

    // Track template literal and block comment state across lines so fences inside
    // legitimate template strings (e.g. markdown fixtures) are preserved.
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const next = line[i + 1] ?? '';

      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (inTemplate) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '`') {
          inTemplate = false;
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

      if (ch === '/' && next === '/') break;
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === "'") {
        inSingle = true;
      } else if (ch === '"') {
        inDouble = true;
      } else if (ch === '`') {
        inTemplate = true;
      }
    }
  }

  let sanitized = removedFenceLines > 0 ? kept.join(eol) : afterGutter;
  let finalStrippedLineNumbers = strippedLineNumbers;
  if (removedFenceLines > 0 && !strippedLineNumbers) {
    const secondGutterPass = stripLineNumberPrefixes(sanitized, 0.8);
    if (secondGutterPass !== sanitized) {
      sanitized = secondGutterPass;
      finalStrippedLineNumbers = true;
    }
  }
  const changed = sanitized !== source;
  return {
    content: sanitized,
    changed,
    removedFenceLines,
    strippedLineNumbers: finalStrippedLineNumbers,
  };
}

/**
 * Normalizes patch text for semantic equality/repeat-call hashing.
 */
export function normalizePatchText(text: string): string {
  return stripLineNumberPrefixes(normalizeEol(text)).trim();
}

/**
 * Detects whether text looks like a raw Software Factory JSON tool-call envelope
 * (valid or malformed) rather than source code.
 */
export function looksLikeToolEnvelope(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) return false;
  const hasActionKey = /"action"\s*:\s*"(?:patch_file|write_file|load_skill|inspect_ast)"/.test(
    trimmed,
  );
  if (hasActionKey) return true;
  const hasPatchPair =
    /"search"\s*:/.test(trimmed) && /"replace"\s*:/.test(trimmed) && /"path"\s*:/.test(trimmed);
  const hasEnvelopeExtras = /"bugLesson"\s*:/.test(trimmed) || /"context"\s*:\s*\[/.test(trimmed);
  return hasPatchPair || (hasEnvelopeExtras && /"path"\s*:/.test(trimmed));
}

export class FuzzyReplaceEngine {
  replace(source: string, search: string, replacement: string): FuzzyReplaceResult {
    if (search.length === 0) {
      return {
        ok: false,
        content: source,
        stage: null,
        matchCount: 0,
        startLine: null,
        endLine: null,
        reason: 'Search block must not be empty.',
      };
    }

    const eol = detectEol(source);
    const normSource = normalizeEol(source);
    const normSearch = stripLineNumberPrefixes(normalizeEol(search));
    const normReplace = stripLineNumberPrefixes(normalizeEol(replacement));

    // Stage 1: Exact substring match
    const exactIndices: number[] = [];
    let pos = normSource.indexOf(normSearch);
    while (pos !== -1) {
      exactIndices.push(pos);
      pos = normSource.indexOf(normSearch, pos + 1);
    }
    if (exactIndices.length === 1) {
      const idx = exactIndices[0];
      const startLine = normSource.slice(0, idx).split('\n').length;
      const endLine = startLine + normSearch.split('\n').length - 1;
      const replaced =
        normSource.slice(0, idx) + normReplace + normSource.slice(idx + normSearch.length);
      return {
        ok: true,
        content: eol === '\r\n' ? replaced.replace(/\n/g, '\r\n') : replaced,
        stage: 'exact',
        matchCount: 1,
        startLine,
        endLine,
        reason: null,
      };
    }
    if (exactIndices.length > 1) {
      return {
        ok: false,
        content: source,
        stage: 'exact',
        matchCount: exactIndices.length,
        startLine: null,
        endLine: null,
        reason: `Ambiguous patch: matched ${exactIndices.length} exact occurrences. Add more surrounding context.`,
      };
    }

    const sourceLines = splitLines(normSource);
    const searchLines = splitLines(normSearch);
    const replaceLines = splitLines(normReplace);

    const stages: readonly {
      readonly name: FuzzyMatchStage;
      readonly find: () => LineSpanMatch[];
      readonly reindent?: boolean;
    }[] = [
      {
        name: 'line_trimmed',
        find: () =>
          findLineWindowMatches(sourceLines, searchLines, (a, b) => a.trimEnd() === b.trimEnd()),
      },
      {
        name: 'block_anchor',
        find: () => {
          // Defer uniform indentation-only shifts to stage 5 (indentation_flexible) so re-indenting applies
          if (findIndentationFlexibleMatches(sourceLines, searchLines).length > 0) {
            return [];
          }
          return findBlockAnchorMatches(sourceLines, searchLines);
        },
      },
      {
        name: 'whitespace_normalized',
        find: () =>
          findLineWindowMatches(
            sourceLines,
            searchLines,
            (a, b) =>
              getLeadingWhitespace(a) === getLeadingWhitespace(b) &&
              collapseWhitespace(a) === collapseWhitespace(b),
          ),
      },
      {
        name: 'indentation_flexible',
        find: () => findIndentationFlexibleMatches(sourceLines, searchLines),
        reindent: true,
      },
    ];

    for (const stage of stages) {
      const matches = stage.find();
      if (matches.length === 1) {
        const span = matches[0];
        const matchedTargetLines = sourceLines.slice(span.startLineIdx, span.endLineIdx);
        const finalReplaceLines = stage.reindent
          ? reindentBlock(replaceLines, searchLines, matchedTargetLines)
          : replaceLines;
        return {
          ok: true,
          content: applyLineSpanReplace(sourceLines, span, finalReplaceLines, eol),
          stage: stage.name,
          matchCount: 1,
          startLine: span.startLineIdx + 1,
          endLine: span.endLineIdx,
          reason: null,
        };
      }
      if (matches.length > 1) {
        return {
          ok: false,
          content: source,
          stage: stage.name,
          matchCount: matches.length,
          startLine: null,
          endLine: null,
          reason: `Ambiguous patch at stage "${stage.name}": matched ${matches.length} locations. Provide more unique context lines.`,
        };
      }
    }

    return {
      ok: false,
      content: source,
      stage: null,
      matchCount: 0,
      startLine: null,
      endLine: null,
      reason: 'Search block was not found across all 5 matching stages.',
    };
  }
}

export type RepeatCallAction = 'allow' | 'nudge' | 'abort';

export interface RepeatCallDecision {
  readonly action: RepeatCallAction;
  readonly fingerprint: string;
  readonly repeatCount: number;
  readonly pattern: 'none' | 'single_repeat' | 'alternating_cycle';
  readonly message: string | null;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.trim().replace(/\s+/g, ' ');
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalizeValue);

  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    sorted[key] = canonicalizeValue((value as Record<string, unknown>)[key]);
  }
  return sorted;
}

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Tracks `(toolName, normalizedArgs)` fingerprints per subtask:
 * - 2nd identical call -> 'nudge' (inject corrective system reminder)
 * - 3rd identical call -> 'abort' (halt / escalate subtask)
 * - Consecutive A-B-A-B cycle-2 oscillation -> 'abort'
 */
export class RepeatCallTracker {
  private readonly counts = new Map<string, number>();
  private readonly history: string[] = [];

  record(toolName: string, args: unknown): RepeatCallDecision {
    const normalized = JSON.stringify({
      tool: toolName.trim().toLowerCase(),
      args: canonicalizeValue(args),
    });
    const fingerprint = `${toolName.trim().toLowerCase()}:${fnv1aHash(normalized)}`;

    const nextCount = (this.counts.get(fingerprint) ?? 0) + 1;
    this.counts.set(fingerprint, nextCount);
    this.history.push(fingerprint);

    // Check A-B-A-B cycle-2 oscillation (last 4 calls: A, B, A, B with A !== B)
    const len = this.history.length;
    if (len >= 4) {
      const a1 = this.history[len - 4];
      const b1 = this.history[len - 3];
      const a2 = this.history[len - 2];
      const b2 = this.history[len - 1];
      if (a1 === a2 && b1 === b2 && a1 !== b1) {
        return {
          action: 'abort',
          fingerprint,
          repeatCount: nextCount,
          pattern: 'alternating_cycle',
          message: `Detected alternating A-B-A-B tool loop (${a1} <-> ${b1}). Aborting subtask to prevent infinite oscillation.`,
        };
      }
    }

    if (nextCount >= 3) {
      return {
        action: 'abort',
        fingerprint,
        repeatCount: nextCount,
        pattern: 'single_repeat',
        message: `Tool "${toolName}" was invoked 3 times with identical arguments. Aborting subtask.`,
      };
    }

    if (nextCount === 2) {
      return {
        action: 'nudge',
        fingerprint,
        repeatCount: nextCount,
        pattern: 'single_repeat',
        message: `You already called "${toolName}" with the same arguments. Change your approach or inspect the error before retrying.`,
      };
    }

    return {
      action: 'allow',
      fingerprint,
      repeatCount: nextCount,
      pattern: 'none',
      message: null,
    };
  }

  reset(): void {
    this.counts.clear();
    this.history.length = 0;
  }

  getHistory(): readonly string[] {
    return [...this.history];
  }
}

export interface EvidenceTurnObservation {
  readonly filesWritten?: readonly { readonly path: string; readonly content: string }[];
  readonly astValidCount?: number;
  readonly testsPassed?: number;
  readonly artifactsSaved?: number;
}

export interface EvidenceTurnResult {
  readonly madeProgress: boolean;
  readonly progressReasons: readonly string[];
  readonly consecutiveZeroProgressTurns: number;
  readonly shouldPause: boolean;
  readonly totals: {
    readonly filesMutated: number;
    readonly astValidCount: number;
    readonly testsPassed: number;
    readonly artifactsSaved: number;
  };
}

/**
 * Tracks concrete engineering mutations across turns and triggers a user pause
 * after `maxZeroProgressTurns` (default: 3) consecutive turns without real progress.
 * Rewriting a file with identical bytes does not count as progress.
 */
export class EvidenceLedger {
  private readonly fileHashes = new Map<string, string>();
  private filesMutated = 0;
  private bestAstValidCount = 0;
  private bestTestsPassed = 0;
  private artifactsSaved = 0;
  private zeroProgressStreak = 0;

  constructor(private readonly maxZeroProgressTurns = 3) {}

  recordTurn(obs: EvidenceTurnObservation): EvidenceTurnResult {
    const reasons: string[] = [];

    if (obs.filesWritten && obs.filesWritten.length > 0) {
      let mutatedThisTurn = 0;
      for (const file of obs.filesWritten) {
        const nextHash = fnv1aHash(file.content);
        const prevHash = this.fileHashes.get(file.path);
        if (prevHash !== nextHash) {
          this.fileHashes.set(file.path, nextHash);
          mutatedThisTurn++;
        }
      }
      if (mutatedThisTurn > 0) {
        this.filesMutated += mutatedThisTurn;
        reasons.push(`mutated ${mutatedThisTurn} file(s)`);
      }
    }

    if (typeof obs.astValidCount === 'number' && obs.astValidCount > this.bestAstValidCount) {
      reasons.push(`astValidCount ${this.bestAstValidCount} -> ${obs.astValidCount}`);
      this.bestAstValidCount = obs.astValidCount;
    }

    if (typeof obs.testsPassed === 'number' && obs.testsPassed > this.bestTestsPassed) {
      reasons.push(`testsPassed ${this.bestTestsPassed} -> ${obs.testsPassed}`);
      this.bestTestsPassed = obs.testsPassed;
    }

    if (typeof obs.artifactsSaved === 'number' && obs.artifactsSaved > 0) {
      this.artifactsSaved += obs.artifactsSaved;
      reasons.push(`saved ${obs.artifactsSaved} artifact(s)`);
    }

    const madeProgress = reasons.length > 0;
    if (madeProgress) {
      this.zeroProgressStreak = 0;
    } else {
      this.zeroProgressStreak++;
    }

    return {
      madeProgress,
      progressReasons: reasons,
      consecutiveZeroProgressTurns: this.zeroProgressStreak,
      shouldPause: this.zeroProgressStreak >= this.maxZeroProgressTurns,
      totals: {
        filesMutated: this.filesMutated,
        astValidCount: this.bestAstValidCount,
        testsPassed: this.bestTestsPassed,
        artifactsSaved: this.artifactsSaved,
      },
    };
  }

  reset(): void {
    this.fileHashes.clear();
    this.filesMutated = 0;
    this.bestAstValidCount = 0;
    this.bestTestsPassed = 0;
    this.artifactsSaved = 0;
    this.zeroProgressStreak = 0;
  }
}

// ============================================================================
// Deterministic Post-Write Normalizer, Self-Check Auto-Fix & Single-File Stop
// ============================================================================

const GUARDRAIL_CLIENT_HOOK_RE =
  /\b(useState|useEffect|useRef|useReducer|useContext|useCallback|useMemo|useActionState|useTransition|useOptimistic|useId)\s*(?:<[^\n;]+?>\s*)?\(/;

const GUARDRAIL_NEXT_NAV_CLIENT_HOOK_RE =
  /\b(useRouter|usePathname|useSearchParams|useParams|useSelectedLayoutSegment|useSelectedLayoutSegments)\s*\(/;

const GUARDRAIL_JSX_EVENT_HANDLER_RE =
  /\bon(?:Click|Change|Submit|Input|KeyDown|KeyUp|KeyPress|Focus|Blur|MouseDown|MouseUp|MouseEnter|MouseLeave|TouchStart|TouchEnd|PointerDown|PointerUp|DoubleClick|DragStart|DragOver|Drop)\s*=\s*\{/;

const GUARDRAIL_SERVER_ONLY_RE =
  /\bexport\s+default\s+async\s+function\b|\bexport\s+(?:const|let|var)\s+metadata\b|\bexport\s+(?:async\s+)?function\s+generateMetadata\b/;

function normalizeFactoryPath(filePath: string): string {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function hasClosingQuoteOnLine(text: string, openIdx: number, quote: "'" | '"'): boolean {
  let escaped = false;
  for (let i = openIdx + 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n' || ch === '\r') return false;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === quote) return true;
  }
  return false;
}

/**
 * Strips line and block comments (preserving string literals) so regex checks
 * do not match identifiers mentioned in comments.
 */
function stripCommentsForScan(source: string): string {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1] ?? '';

    if (inSingle) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === "'" || ch === '\n') inSingle = false;
      i++;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"' || ch === '\n') inDouble = false;
      i++;
      continue;
    }
    if (inTemplate) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '`') inTemplate = false;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }

    if (ch === "'") {
      const prev = i > 0 ? source[i - 1] : '';
      if (!/[A-Za-z0-9]/.test(prev) && hasClosingQuoteOnLine(source, i, "'")) {
        inSingle = true;
      }
    } else if (ch === '"') {
      if (hasClosingQuoteOnLine(source, i, '"')) {
        inDouble = true;
      }
    } else if (ch === '`') {
      inTemplate = true;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Scans past optional UTF-8 BOM, leading whitespace, and leading line/block comments.
 * Returns the index of the first non-comment code character and the end of the last leading comment.
 */
function scanLeadingTrivia(source: string): {
  readonly bomEnd: number;
  readonly afterLastComment: number;
  readonly firstCodeIdx: number;
} {
  const bomEnd = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  let i = bomEnd;
  let afterLastComment = bomEnd;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1] ?? '';
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      afterLastComment = i;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i = Math.min(source.length, i + 2);
      afterLastComment = i;
      continue;
    }
    break;
  }

  return { bomEnd, afterLastComment, firstCodeIdx: i };
}

/**
 * Returns true if the source file already has a leading `"use client"` or `'use client'`
 * directive (after optional BOM and leading comments).
 */
export function hasUseClientDirective(source: string): boolean {
  const { firstCodeIdx } = scanLeadingTrivia(source);
  return /^['"]use client['"]\s*(?:;|\r?\n|$)/.test(source.slice(firstCodeIdx));
}

/**
 * Deterministically prepends `"use client";\n\n` before imports/code and after any
 * leading UTF-8 BOM and leading comments. Skips if already present or empty.
 */
export function prependUseClientDirective(source: string): {
  readonly content: string;
  readonly changed: boolean;
} {
  if (!source || source.trim().length === 0) {
    return { content: source, changed: false };
  }
  if (hasUseClientDirective(source)) {
    return { content: source, changed: false };
  }

  const { bomEnd, afterLastComment, firstCodeIdx } = scanLeadingTrivia(source);
  const rest = source.slice(firstCodeIdx);

  if (afterLastComment > bomEnd) {
    const leading = source.slice(0, afterLastComment);
    const sep = leading.endsWith('\n') ? '' : '\n';
    return {
      content: `${leading}${sep}"use client";\n\n${rest}`,
      changed: true,
    };
  }

  const bom = bomEnd > 0 ? source.slice(0, bomEnd) : '';
  return {
    content: `${bom}"use client";\n\n${rest}`,
    changed: true,
  };
}

/**
 * Post-write normalizer: ensures `"use client";` is present whenever a Next.js
 * App Router `.tsx`/`.jsx` file under `src/app/` or `src/components/` uses React
 * client hooks, `next/navigation` client hooks, or JSX event handlers.
 */
export function ensureUseClientIfNeeded(
  filePath: string,
  source: string,
): { readonly content: string; readonly changed: boolean } {
  const normalized = normalizeFactoryPath(filePath);
  const lower = normalized.toLowerCase();
  const isReactFile = lower.endsWith('.tsx') || lower.endsWith('.jsx');
  const isTestFile = /\.(?:test|spec)\.(?:tsx|jsx)$/.test(lower);
  const isNextAppOrComponent =
    normalized.startsWith('src/app/') || normalized.startsWith('src/components/');

  if (!isReactFile || isTestFile || !isNextAppOrComponent) {
    return { content: source, changed: false };
  }
  if (!source || source.trim().length === 0 || looksLikeToolEnvelope(source)) {
    return { content: source, changed: false };
  }
  if (hasUseClientDirective(source)) {
    return { content: source, changed: false };
  }

  const codeOnly = stripCommentsForScan(source);
  if (GUARDRAIL_SERVER_ONLY_RE.test(codeOnly)) {
    return { content: source, changed: false };
  }

  const needsClient =
    GUARDRAIL_CLIENT_HOOK_RE.test(codeOnly) ||
    GUARDRAIL_NEXT_NAV_CLIENT_HOOK_RE.test(codeOnly) ||
    GUARDRAIL_JSX_EVENT_HANDLER_RE.test(codeOnly);

  if (!needsClient) {
    return { content: source, changed: false };
  }

  return prependUseClientDirective(source);
}

interface TopLevelDeclBlock {
  readonly space: 'type' | 'value' | 'import';
  readonly kind?: string;
  readonly name: string;
  readonly startLine: number;
  readonly endLine: number; // inclusive
  readonly text: string;
}

const DIFFERING_DUP_ALLOWED_KINDS = new Set(['const', 'let', 'function', 'interface', 'type']);

/**
 * Finds contiguous comment lines immediately preceding `startLine` (no blank line gap)
 * so dropping a duplicate declaration also cleans up its orphaned preceding comment.
 */
function findOrphanedPrecedingCommentLines(
  lines: readonly string[],
  startLine: number,
  alreadyRemoved: ReadonlySet<number>,
): number[] {
  const commentLines: number[] = [];
  let ln = startLine - 1;
  while (ln >= 0 && !alreadyRemoved.has(ln)) {
    const trimmed = lines[ln].trim();
    if (trimmed.length === 0) break;
    if (trimmed.startsWith('//')) {
      commentLines.push(ln);
      ln--;
      continue;
    }
    if (trimmed.endsWith('*/')) {
      // Walk back to the opening `/*` of the block comment
      const blockLines: number[] = [ln];
      let foundStart = trimmed.startsWith('/*');
      let scan = ln - 1;
      while (!foundStart && scan >= 0 && !alreadyRemoved.has(scan)) {
        const t = lines[scan].trim();
        blockLines.push(scan);
        if (t.startsWith('/*')) {
          foundStart = true;
          break;
        }
        scan--;
      }
      if (foundStart) {
        commentLines.push(...blockLines);
        ln = scan - 1;
        continue;
      }
      break;
    }
    break;
  }
  return commentLines;
}

const TOP_LEVEL_DECL_RE =
  /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?(interface|type|function|class|const|let|var|enum)\s+([A-Za-z_$][\w$]*)\b/;
const TOP_LEVEL_IMPORT_RE = /^[ \t]*import(?:\s+|['"{*])/;

function updateDelimiterDepthForLine(
  line: string,
  state: { brace: number; paren: number; bracket: number; inBlockComment: boolean },
): void {
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1] ?? '';

    if (state.inBlockComment) {
      if (ch === '*' && next === '/') {
        state.inBlockComment = false;
        i++;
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

    if (ch === '/' && next === '/') break;
    if (ch === '/' && next === '*') {
      state.inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      const prev = i > 0 ? line[i - 1] : '';
      if (!/[A-Za-z0-9]/.test(prev) && hasClosingQuoteOnLine(line, i, "'")) {
        inSingle = true;
      }
      continue;
    }
    if (ch === '"') {
      if (hasClosingQuoteOnLine(line, i, '"')) {
        inDouble = true;
      }
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }

    if (ch === '{') state.brace++;
    else if (ch === '}') state.brace = Math.max(0, state.brace - 1);
    else if (ch === '(') state.paren++;
    else if (ch === ')') state.paren = Math.max(0, state.paren - 1);
    else if (ch === '[') state.bracket++;
    else if (ch === ']') state.bracket = Math.max(0, state.bracket - 1);
  }
}

function areBlocksExactOrNearIdentical(aText: string, bText: string): boolean {
  const normalizeBlockLines = (text: string): string[] => {
    const raw = normalizeEol(text)
      .split('\n')
      .map((l) => collapseWhitespace(l))
      .filter((l) => l.length > 0);
    if (raw.length > 0) {
      // Ignore leading `export` / `export default` modifier differences on the header line
      // so short components (e.g. `function HomePage()` vs `export default function HomePage()`)
      // still compare as structurally identical duplicates.
      raw[0] = raw[0].replace(/^export\s+(?:default\s+)?/, '');
    }
    return raw;
  };
  const aLines = normalizeBlockLines(aText);
  const bLines = normalizeBlockLines(bText);

  if (aLines.length === 0 || bLines.length === 0) return false;
  if (aLines.join('\n') === bLines.join('\n')) return true;

  // For single-line declarations, require exact normalized equality so distinct
  // values (e.g. `const x = 1;` vs `const x = 2;`) are never dropped.
  if (aLines.length === 1 || bLines.length === 1) return false;

  const freq = new Map<string, number>();
  for (const line of aLines) {
    freq.set(line, (freq.get(line) ?? 0) + 1);
  }
  let matched = 0;
  for (const line of bLines) {
    const count = freq.get(line) ?? 0;
    if (count > 0) {
      matched++;
      freq.set(line, count - 1);
    }
  }
  const denom = Math.max(aLines.length, bLines.length);
  return matched / denom >= 0.85;
}

interface ParsedNamedImportSpec {
  readonly isType: boolean;
  readonly imported: string;
  readonly local: string;
  dropped: boolean;
}

interface ParsedImportBlock {
  readonly kind: 'side-effect' | 'structured' | 'raw';
  readonly block: TopLevelDeclBlock;
  readonly moduleSpec: string;
  readonly quote: '"' | "'";
  readonly isTypeOnly: boolean;
  defaultBinding: string | null;
  namespaceBinding: string | null;
  readonly namedSpecs: ParsedNamedImportSpec[];
  changed: boolean;
  dropEntirely: boolean;
}

const SIDE_EFFECT_IMPORT_RE = /^\s*import\s+(['"])([^'"]+)\1\s*;?\s*$/;
const STRUCTURED_IMPORT_RE =
  /^\s*import\s+(type\s+)?([\s\S]+?)\s+from\s+(['"])([^'"]+)\3\s*;?\s*$/;
const STANDALONE_DEFAULT_EXPORT_RE = /^\s*export\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/;
const NEXT_DEFAULT_EXPORT_ROUTE_RE =
  /(?:^|\/)(?:app\/(?:.*\/)?(?:page|layout|template|loading|error|not-found|global-error)|pages\/(?:(?!api\/).)+)\.(?:tsx|jsx|ts|js)$/i;

/** Returns true if a file path is a Next.js route/layout file that requires a default export component. */
export function isNextDefaultExportRoutePath(filePath: string): boolean {
  return NEXT_DEFAULT_EXPORT_ROUTE_RE.test(normalizeFactoryPath(filePath));
}

function hasDefaultExportStatement(source: string): boolean {
  const codeOnly = stripCommentsForScan(source);
  return (
    /\bexport\s+default\b/.test(codeOnly) ||
    /\bexport\s*\{[^}]*\bas\s+default\b/.test(codeOnly)
  );
}

function parseImportBlock(block: TopLevelDeclBlock): ParsedImportBlock {
  const collapsed = block.text.trim();
  const sideMatch = SIDE_EFFECT_IMPORT_RE.exec(collapsed);
  if (sideMatch) {
    return {
      kind: 'side-effect',
      block,
      quote: sideMatch[1] as '"' | "'",
      moduleSpec: sideMatch[2],
      isTypeOnly: false,
      defaultBinding: null,
      namespaceBinding: null,
      namedSpecs: [],
      changed: false,
      dropEntirely: false,
    };
  }

  const structMatch = STRUCTURED_IMPORT_RE.exec(collapsed);
  if (!structMatch) {
    return {
      kind: 'raw',
      block,
      quote: "'",
      moduleSpec: '',
      isTypeOnly: false,
      defaultBinding: null,
      namespaceBinding: null,
      namedSpecs: [],
      changed: false,
      dropEntirely: false,
    };
  }

  const isTypeOnly = Boolean(structMatch[1]);
  const clause = structMatch[2].trim();
  const quote = structMatch[3] as '"' | "'";
  const moduleSpec = structMatch[4];

  let defaultBinding: string | null = null;
  let namespaceBinding: string | null = null;
  const namedSpecs: ParsedNamedImportSpec[] = [];

  const nsMatch = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(clause);
  if (nsMatch) {
    namespaceBinding = nsMatch[1];
  } else {
    const defAndNamed = /^([A-Za-z_$][\w$]*)\s*,\s*\{([\s\S]*)\}$/.exec(clause);
    const namedOnly = /^\{([\s\S]*)\}$/.exec(clause);
    const defOnly = /^([A-Za-z_$][\w$]*)$/.exec(clause);

    let namedBody: string | null = null;
    if (defAndNamed) {
      defaultBinding = defAndNamed[1];
      namedBody = defAndNamed[2];
    } else if (namedOnly) {
      namedBody = namedOnly[1];
    } else if (defOnly) {
      defaultBinding = defOnly[1];
    } else {
      return {
        kind: 'raw',
        block,
        quote,
        moduleSpec,
        isTypeOnly,
        defaultBinding: null,
        namespaceBinding: null,
        namedSpecs: [],
        changed: false,
        dropEntirely: false,
      };
    }

    if (namedBody !== null) {
      for (const rawPart of namedBody.split(',')) {
        const part = rawPart.trim();
        if (!part) continue;
        const specMatch = /^(type\s+)?([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(
          part,
        );
        if (!specMatch) {
          return {
            kind: 'raw',
            block,
            quote,
            moduleSpec,
            isTypeOnly,
            defaultBinding: null,
            namespaceBinding: null,
            namedSpecs: [],
            changed: false,
            dropEntirely: false,
          };
        }
        namedSpecs.push({
          isType: Boolean(specMatch[1]),
          imported: specMatch[2],
          local: specMatch[3] ?? specMatch[2],
          dropped: false,
        });
      }
    }
  }

  return {
    kind: 'structured',
    block,
    moduleSpec,
    quote,
    isTypeOnly,
    defaultBinding,
    namespaceBinding,
    namedSpecs,
    changed: false,
    dropEntirely: false,
  };
}

function formatParsedImport(parsed: ParsedImportBlock): string | null {
  const activeNamed = parsed.namedSpecs.filter((s) => !s.dropped);
  if (!parsed.defaultBinding && !parsed.namespaceBinding && activeNamed.length === 0) {
    return null;
  }

  const parts: string[] = [];
  if (parsed.defaultBinding) {
    parts.push(parsed.defaultBinding);
  }
  if (parsed.namespaceBinding) {
    parts.push(`* as ${parsed.namespaceBinding}`);
  }
  if (activeNamed.length > 0) {
    const specs = activeNamed
      .map((s) => {
        const typePrefix = !parsed.isTypeOnly && s.isType ? 'type ' : '';
        return s.imported === s.local
          ? `${typePrefix}${s.imported}`
          : `${typePrefix}${s.imported} as ${s.local}`;
      })
      .join(', ');
    parts.push(`{ ${specs} }`);
  }

  const typePrefix = parsed.isTypeOnly ? 'type ' : '';
  return `import ${typePrefix}${parts.join(', ')} from ${parsed.quote}${parsed.moduleSpec}${parsed.quote};`;
}

function declCompletenessScore(block: TopLevelDeclBlock): number {
  const hasExportDefault = /^\s*export\s+default\b/.test(block.text);
  const hasExport = /^\s*export\b/.test(block.text);
  const nonEmptyLines = block.text
    .split('\n')
    .filter((l) => l.trim().length > 0).length;
  return (hasExportDefault ? 1000 : 0) + (hasExport ? 100 : 0) + nonEmptyLines;
}

/**
 * Ensures a React component file has a valid `export default` when none is present
 * and a single top-level PascalCase component declaration (function/const/class) exists.
 */
export function ensureDefaultExportComponent(source: string): {
  readonly content: string;
  readonly changed: boolean;
  readonly exportedName?: string;
} {
  if (!source || source.trim().length === 0) {
    return { content: source, changed: false };
  }
  if (hasDefaultExportStatement(source)) {
    return { content: source, changed: false };
  }

  const eol = detectEol(source);
  const lines = normalizeEol(source).split('\n');
  const depth = { brace: 0, paren: 0, bracket: 0, inBlockComment: false };
  const candidates: string[] = [];
  const pascalComponentNameRe = /^[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*$/;

  for (const line of lines) {
    const trimmed = line.trim();
    if (
      depth.brace === 0 &&
      depth.paren === 0 &&
      depth.bracket === 0 &&
      !depth.inBlockComment &&
      trimmed.length > 0 &&
      !trimmed.startsWith('//') &&
      !trimmed.startsWith('/*')
    ) {
      const fnOrClassMatch =
        /^(?:export\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)\b/.exec(line);
      if (fnOrClassMatch && pascalComponentNameRe.test(fnOrClassMatch[1])) {
        if (!candidates.includes(fnOrClassMatch[1])) {
          candidates.push(fnOrClassMatch[1]);
        }
      } else {
        const constCompMatch =
          /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)(?:\s*:\s*[^=]+)?\s*=\s*(?:async\s*)?(?:\(|[A-Za-z_$][\w$]*\s*=>|function\b|(?:React\.)?(?:memo|forwardRef)\s*\()/.exec(
            line,
          );
        if (constCompMatch && pascalComponentNameRe.test(constCompMatch[1])) {
          if (!candidates.includes(constCompMatch[1])) {
            candidates.push(constCompMatch[1]);
          }
        }
      }
    }
    updateDelimiterDepthForLine(line, depth);
  }

  if (candidates.length !== 1) {
    return { content: source, changed: false };
  }

  const chosen = candidates[0];
  const trailingNewline = source.endsWith('\n') ? eol : '';
  const trimmedEnd = source.replace(/(?:\r?\n)+$/, '');
  return {
    content: `${trimmedEnd}${eol}${eol}export default ${chosen};${trailingNewline}`,
    changed: true,
    exportedName: chosen,
  };
}

/**
 * Deterministically removes duplicate top-level declarations (preferring the copy
 * that carries `export default` or is more complete) and unconditionally dedupes
 * duplicate import statements and named import specifiers.
 * Leaves genuinely different declarations and nested declarations untouched.
 */
export function fixDuplicateTopLevelDeclarations(
  source: string,
  targetIdentifiers?: readonly string[],
  options?: {
    readonly requireDefaultExport?: boolean;
    readonly resolveDifferingDuplicates?: boolean;
  },
): {
  readonly content: string;
  readonly changed: boolean;
  readonly removedIdentifiers: readonly string[];
} {
  if (!source || source.trim().length === 0) {
    return { content: source, changed: false, removedIdentifiers: [] };
  }

  const eol = detectEol(source);
  const lines = normalizeEol(source).split('\n');
  const filterSet =
    targetIdentifiers && targetIdentifiers.length > 0 ? new Set(targetIdentifiers) : null;
  const originalHasDefaultExport = hasDefaultExportStatement(source);

  const blocks: TopLevelDeclBlock[] = [];
  const standaloneDefaultExports: { readonly name: string; readonly lineIdx: number }[] = [];
  const depth = { brace: 0, paren: 0, bracket: 0, inBlockComment: false };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (
      depth.brace === 0 &&
      depth.paren === 0 &&
      depth.bracket === 0 &&
      !depth.inBlockComment &&
      trimmed.length > 0 &&
      !trimmed.startsWith('//') &&
      !trimmed.startsWith('/*')
    ) {
      const standaloneDefaultMatch = STANDALONE_DEFAULT_EXPORT_RE.exec(line);
      if (standaloneDefaultMatch) {
        standaloneDefaultExports.push({ name: standaloneDefaultMatch[1], lineIdx: i });
        updateDelimiterDepthForLine(line, depth);
        i++;
        continue;
      }

      const declMatch = TOP_LEVEL_DECL_RE.exec(line);
      const isImport = !declMatch && TOP_LEVEL_IMPORT_RE.test(line);

      if (declMatch || isImport) {
        const startLine = i;
        updateDelimiterDepthForLine(line, depth);

        let endLine = i;
        if (isImport) {
          // Multi-line import continues until balanced and contains `from` or `;`
          while (
            endLine + 1 < lines.length &&
            (depth.brace > 0 ||
              depth.paren > 0 ||
              depth.bracket > 0 ||
              (!/;\s*$/.test(lines[endLine]) &&
                !/\bfrom\s+['"][^'"]+['"]/.test(lines[endLine]) &&
                !SIDE_EFFECT_IMPORT_RE.test(lines[endLine])))
          ) {
            endLine++;
            updateDelimiterDepthForLine(lines[endLine], depth);
          }
        } else {
          // Multi-line declaration continues until all delimiters are balanced AND
          // any indented / union-type continuation lines (e.g. `export type X =\n  | 'a'\n  | 'b';`
          // or paren-less arrow components) are consumed.
          while (endLine + 1 < lines.length) {
            if (depth.brace > 0 || depth.paren > 0 || depth.bracket > 0 || depth.inBlockComment) {
              endLine++;
              updateDelimiterDepthForLine(lines[endLine], depth);
              continue;
            }
            const curTrimmed = lines[endLine].trim();
            const nextLine = lines[endLine + 1];
            const nextTrimmed = nextLine.trim();
            if (
              curTrimmed.endsWith(';') ||
              curTrimmed.endsWith('}') ||
              nextTrimmed.length === 0
            ) {
              break;
            }
            const isExplicitContinuation =
              /[=,&|?:]$|=>$/.test(curTrimmed) ||
              /^[|&?:.]/.test(nextTrimmed) ||
              (/^[ \t]+/.test(nextLine) && !TOP_LEVEL_DECL_RE.test(nextTrimmed));
            if (!isExplicitContinuation) {
              break;
            }
            endLine++;
            updateDelimiterDepthForLine(lines[endLine], depth);
          }
        }

        const blockText = lines.slice(startLine, endLine + 1).join('\n');

        if (isImport) {
          blocks.push({
            space: 'import',
            name: collapseWhitespace(blockText),
            startLine,
            endLine,
            text: blockText,
          });
        } else if (declMatch) {
          const kind = declMatch[1];
          const name = declMatch[2];
          // Skip TypeScript function overload signatures (no `{` body)
          const isOverload = kind === 'function' && !blockText.includes('{');
          if (!isOverload) {
            blocks.push({
              space: kind === 'type' || kind === 'interface' ? 'type' : 'value',
              kind,
              name,
              startLine,
              endLine,
              text: blockText,
            });
          }
        }

        i = endLine + 1;
        continue;
      }
    }

    updateDelimiterDepthForLine(line, depth);
    i++;
  }

  const linesToRemove = new Set<number>();
  const lineReplacements = new Map<number, string>();
  const removedIdentifiers: string[] = [];

  // 1. Unconditionally dedupe duplicate import statements & duplicate named import specifiers
  const parsedImports = blocks
    .filter((b) => b.space === 'import')
    .map((b) => parseImportBlock(b));

  const seenSideEffects = new Set<string>();
  const seenRawImports = new Set<string>();
  const seenBindings = new Map<
    string,
    { parsedIdx: number; isTypeOnly: boolean; kind: 'default' | 'namespace' | 'named'; specIdx?: number }
  >();

  const removeBindingFromEarlier = (entry: {
    parsedIdx: number;
    kind: 'default' | 'namespace' | 'named';
    specIdx?: number;
  }): void => {
    const prev = parsedImports[entry.parsedIdx];
    if (!prev) return;
    if (entry.kind === 'default') prev.defaultBinding = null;
    else if (entry.kind === 'namespace') prev.namespaceBinding = null;
    else if (entry.kind === 'named' && entry.specIdx !== undefined) {
      prev.namedSpecs[entry.specIdx].dropped = true;
    }
    prev.changed = true;
  };

  for (let idx = 0; idx < parsedImports.length; idx++) {
    const p = parsedImports[idx];
    if (p.kind === 'side-effect') {
      if (seenSideEffects.has(p.moduleSpec)) {
        p.dropEntirely = true;
      } else {
        seenSideEffects.add(p.moduleSpec);
      }
      continue;
    }
    if (p.kind === 'raw') {
      const key = collapseWhitespace(p.block.text);
      if (seenRawImports.has(key)) {
        p.dropEntirely = true;
      } else {
        seenRawImports.add(key);
      }
      continue;
    }

    // Dedupe default binding
    if (p.defaultBinding) {
      const existing = seenBindings.get(p.defaultBinding);
      if (existing) {
        if (existing.isTypeOnly && !p.isTypeOnly) {
          removeBindingFromEarlier(existing);
          seenBindings.set(p.defaultBinding, {
            parsedIdx: idx,
            isTypeOnly: false,
            kind: 'default',
          });
        } else {
          p.defaultBinding = null;
          p.changed = true;
        }
      } else {
        seenBindings.set(p.defaultBinding, {
          parsedIdx: idx,
          isTypeOnly: p.isTypeOnly,
          kind: 'default',
        });
      }
    }

    // Dedupe namespace binding
    if (p.namespaceBinding) {
      const existing = seenBindings.get(p.namespaceBinding);
      if (existing) {
        if (existing.isTypeOnly && !p.isTypeOnly) {
          removeBindingFromEarlier(existing);
          seenBindings.set(p.namespaceBinding, {
            parsedIdx: idx,
            isTypeOnly: false,
            kind: 'namespace',
          });
        } else {
          p.namespaceBinding = null;
          p.changed = true;
        }
      } else {
        seenBindings.set(p.namespaceBinding, {
          parsedIdx: idx,
          isTypeOnly: p.isTypeOnly,
          kind: 'namespace',
        });
      }
    }

    // Dedupe named specifiers (both intra-statement and cross-statement)
    for (let sIdx = 0; sIdx < p.namedSpecs.length; sIdx++) {
      const spec = p.namedSpecs[sIdx];
      const specIsType = p.isTypeOnly || spec.isType;
      const existing = seenBindings.get(spec.local);
      if (existing) {
        if (existing.isTypeOnly && !specIsType) {
          removeBindingFromEarlier(existing);
          seenBindings.set(spec.local, {
            parsedIdx: idx,
            isTypeOnly: false,
            kind: 'named',
            specIdx: sIdx,
          });
        } else {
          spec.dropped = true;
          p.changed = true;
        }
      } else {
        seenBindings.set(spec.local, {
          parsedIdx: idx,
          isTypeOnly: specIsType,
          kind: 'named',
          specIdx: sIdx,
        });
      }
    }
  }

  for (const p of parsedImports) {
    if (p.dropEntirely) {
      for (let ln = p.block.startLine; ln <= p.block.endLine; ln++) {
        linesToRemove.add(ln);
      }
      if (!removedIdentifiers.includes('import')) {
        removedIdentifiers.push('import');
      }
    } else if (p.changed) {
      const formatted = formatParsedImport(p);
      if (formatted === null) {
        for (let ln = p.block.startLine; ln <= p.block.endLine; ln++) {
          linesToRemove.add(ln);
        }
      } else {
        lineReplacements.set(p.block.startLine, formatted);
        for (let ln = p.block.startLine + 1; ln <= p.block.endLine; ln++) {
          linesToRemove.add(ln);
        }
      }
      if (!removedIdentifiers.includes('import')) {
        removedIdentifiers.push('import');
      }
    }
  }

  // 2. Dedupe duplicate standalone `export default Name;` lines
  const seenStandaloneDefaults = new Set<string>();
  for (const def of standaloneDefaultExports) {
    if (seenStandaloneDefaults.has(def.name)) {
      linesToRemove.add(def.lineIdx);
      if (!removedIdentifiers.includes(def.name)) {
        removedIdentifiers.push(def.name);
      }
    } else {
      seenStandaloneDefaults.add(def.name);
    }
  }

  // 3. Dedupe duplicate top-level value/type declarations, preferring the copy
  //    that carries `export default` or is more complete.
  const keptByKey = new Map<string, TopLevelDeclBlock[]>();
  let droppedDefaultExportName: string | null = null;

  for (const block of blocks) {
    if (block.space === 'import') continue;
    if (filterSet && !filterSet.has(block.name)) {
      continue;
    }

    const key = `${block.space}::${block.name}`;
    const prior = keptByKey.get(key) ?? [];
    const dupIdx = prior.findIndex((p) => areBlocksExactOrNearIdentical(p.text, block.text));
    if (dupIdx >= 0) {
      const existing = prior[dupIdx];
      const keepNew = declCompletenessScore(block) > declCompletenessScore(existing);
      const dropped = keepNew ? existing : block;
      if (keepNew) {
        prior[dupIdx] = block;
      }
      for (let ln = dropped.startLine; ln <= dropped.endLine; ln++) {
        linesToRemove.add(ln);
      }
      for (const commentLn of findOrphanedPrecedingCommentLines(lines, dropped.startLine, linesToRemove)) {
        linesToRemove.add(commentLn);
      }
      if (/^\s*export\s+default\b/.test(dropped.text)) {
        droppedDefaultExportName = dropped.name;
      }
      if (!removedIdentifiers.includes(block.name)) {
        removedIdentifiers.push(block.name);
      }
    } else if (
      options?.resolveDifferingDuplicates &&
      block.kind &&
      DIFFERING_DUP_ALLOWED_KINDS.has(block.kind)
    ) {
      const differingIdx = prior.findIndex(
        (p) => Boolean(p.kind && DIFFERING_DUP_ALLOWED_KINDS.has(p.kind)),
      );
      if (differingIdx >= 0) {
        const existing = prior[differingIdx];
        const firstIsExported = /^\s*export\b/.test(existing.text);
        const secondIsExported = /^\s*export\b/.test(block.text);
        // Keep the LAST declaration (most recently written by patch) unless the first is exported
        // and the second is not.
        const keepNew = !(firstIsExported && !secondIsExported);
        const dropped = keepNew ? existing : block;
        if (keepNew) {
          prior[differingIdx] = block;
        }
        for (let ln = dropped.startLine; ln <= dropped.endLine; ln++) {
          linesToRemove.add(ln);
        }
        for (const commentLn of findOrphanedPrecedingCommentLines(lines, dropped.startLine, linesToRemove)) {
          linesToRemove.add(commentLn);
        }
        if (/^\s*export\s+default\b/.test(dropped.text)) {
          droppedDefaultExportName = dropped.name;
        }
        if (!removedIdentifiers.includes(block.name)) {
          removedIdentifiers.push(block.name);
        }
      } else {
        prior.push(block);
        keptByKey.set(key, prior);
      }
    } else {
      prior.push(block);
      keptByKey.set(key, prior);
    }
  }

  // If any kept top-level declaration already carries `export default`, drop any
  // standalone `export default Name;` lines so we never emit TS2528 duplicate default exports.
  const hasKeptInlineDefaultExport = blocks.some(
    (b) =>
      b.space !== 'import' &&
      !linesToRemove.has(b.startLine) &&
      /^\s*export\s+default\b/.test(b.text),
  );
  if (hasKeptInlineDefaultExport) {
    for (const def of standaloneDefaultExports) {
      if (!linesToRemove.has(def.lineIdx)) {
        linesToRemove.add(def.lineIdx);
        if (!removedIdentifiers.includes(def.name)) {
          removedIdentifiers.push(def.name);
        }
      }
    }
  }

  let changed = linesToRemove.size > 0 || lineReplacements.size > 0;
  let resultContent = source;

  if (changed) {
    const remaining: string[] = [];
    let consecutiveBlanks = 0;
    for (let idx = 0; idx < lines.length; idx++) {
      if (linesToRemove.has(idx)) continue;
      const line = lineReplacements.get(idx) ?? lines[idx];
      if (line.trim().length === 0) {
        consecutiveBlanks++;
        if (consecutiveBlanks > 2) continue;
      } else {
        consecutiveBlanks = 0;
      }
      remaining.push(line);
    }
    resultContent = remaining.join(eol);
  }

  // 4. Verify default export preservation / recovery after auto-fix
  if (!hasDefaultExportStatement(resultContent)) {
    if (droppedDefaultExportName) {
      const trailingNewline = resultContent.endsWith('\n') ? eol : '';
      const trimmedEnd = resultContent.replace(/(?:\r?\n)+$/, '');
      resultContent = `${trimmedEnd}${eol}${eol}export default ${droppedDefaultExportName};${trailingNewline}`;
      changed = true;
    } else if (originalHasDefaultExport || options?.requireDefaultExport) {
      const ensured = ensureDefaultExportComponent(resultContent);
      if (ensured.changed) {
        resultContent = ensured.content;
        changed = true;
      }
    }
  }

  if (!changed) {
    return { content: source, changed: false, removedIdentifiers: [] };
  }

  return {
    content: resultContent,
    changed: true,
    removedIdentifiers,
  };
}

export interface DeterministicSelfCheckTargets {
  readonly useClientFiles: readonly string[];
  readonly duplicateDeclTargets: ReadonlyMap<string, readonly string[]>;
  readonly missingDefaultExportFiles: readonly string[];
  readonly missingImportTargets: ReadonlyMap<string, readonly string[]>;
}

/**
 * Deterministic post-write import normalizer:
 * - Removes identical import statements (side-effect, raw, and structured)
 * - Removes duplicate specifiers imported twice from the same module (value beats `import type`)
 * - Merges repeated `import type { ... }` statements from the same module
 */
export function dedupeDuplicateImports(source: string): {
  readonly content: string;
  readonly changed: boolean;
  readonly removedCount: number;
} {
  if (!source || !/\bimport\b/.test(source)) {
    return { content: source, changed: false, removedCount: 0 };
  }

  const eol = detectEol(source);
  const hasBom = source.charCodeAt(0) === 0xfeff;
  const body = hasBom ? source.slice(1) : source;
  const lines = normalizeEol(body).split('\n');
  const importBlocks: TopLevelDeclBlock[] = [];
  const depth = { brace: 0, paren: 0, bracket: 0, inBlockComment: false };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (
      depth.brace === 0 &&
      depth.paren === 0 &&
      depth.bracket === 0 &&
      !depth.inBlockComment &&
      trimmed.length > 0 &&
      !trimmed.startsWith('//') &&
      !trimmed.startsWith('/*') &&
      TOP_LEVEL_IMPORT_RE.test(line)
    ) {
      const startLine = i;
      updateDelimiterDepthForLine(line, depth);

      let endLine = i;
      while (
        endLine + 1 < lines.length &&
        (depth.brace > 0 ||
          depth.paren > 0 ||
          depth.bracket > 0 ||
          (!/;\s*$/.test(lines[endLine]) &&
            !/\bfrom\s+['"][^'"]+['"]/.test(lines[endLine]) &&
            !SIDE_EFFECT_IMPORT_RE.test(lines[endLine])))
      ) {
        endLine++;
        updateDelimiterDepthForLine(lines[endLine], depth);
      }

      const blockText = lines.slice(startLine, endLine + 1).join('\n');
      importBlocks.push({
        space: 'import',
        name: collapseWhitespace(blockText),
        startLine,
        endLine,
        text: blockText,
      });

      i = endLine + 1;
      continue;
    }

    updateDelimiterDepthForLine(line, depth);
    i++;
  }

  if (importBlocks.length === 0) {
    return { content: source, changed: false, removedCount: 0 };
  }

  const parsedImports = importBlocks.map((b) => parseImportBlock(b));
  const seenSideEffects = new Set<string>();
  const seenRawImports = new Set<string>();
  const seenModuleBindings = new Map<
    string,
    { parsedIdx: number; isTypeOnly: boolean; kind: 'default' | 'namespace' | 'named'; specIdx?: number }
  >();
  let removedCount = 0;

  const removeBindingFromEarlier = (entry: {
    parsedIdx: number;
    kind: 'default' | 'namespace' | 'named';
    specIdx?: number;
  }): void => {
    const prev = parsedImports[entry.parsedIdx];
    if (!prev) return;
    if (entry.kind === 'default') prev.defaultBinding = null;
    else if (entry.kind === 'namespace') prev.namespaceBinding = null;
    else if (entry.kind === 'named' && entry.specIdx !== undefined) {
      prev.namedSpecs[entry.specIdx].dropped = true;
    }
    prev.changed = true;
    removedCount++;
  };

  for (let idx = 0; idx < parsedImports.length; idx++) {
    const p = parsedImports[idx];
    if (p.kind === 'side-effect') {
      if (seenSideEffects.has(p.moduleSpec)) {
        p.dropEntirely = true;
        removedCount++;
      } else {
        seenSideEffects.add(p.moduleSpec);
      }
      continue;
    }
    if (p.kind === 'raw') {
      const key = collapseWhitespace(p.block.text);
      if (seenRawImports.has(key)) {
        p.dropEntirely = true;
        removedCount++;
      } else {
        seenRawImports.add(key);
      }
      continue;
    }

    if (p.defaultBinding) {
      const key = `${p.moduleSpec}::${p.defaultBinding}`;
      const existing = seenModuleBindings.get(key);
      if (existing) {
        if (existing.isTypeOnly && !p.isTypeOnly) {
          removeBindingFromEarlier(existing);
          seenModuleBindings.set(key, { parsedIdx: idx, isTypeOnly: false, kind: 'default' });
        } else {
          p.defaultBinding = null;
          p.changed = true;
          removedCount++;
        }
      } else {
        seenModuleBindings.set(key, { parsedIdx: idx, isTypeOnly: p.isTypeOnly, kind: 'default' });
      }
    }

    if (p.namespaceBinding) {
      const key = `${p.moduleSpec}::${p.namespaceBinding}`;
      const existing = seenModuleBindings.get(key);
      if (existing) {
        if (existing.isTypeOnly && !p.isTypeOnly) {
          removeBindingFromEarlier(existing);
          seenModuleBindings.set(key, { parsedIdx: idx, isTypeOnly: false, kind: 'namespace' });
        } else {
          p.namespaceBinding = null;
          p.changed = true;
          removedCount++;
        }
      } else {
        seenModuleBindings.set(key, { parsedIdx: idx, isTypeOnly: p.isTypeOnly, kind: 'namespace' });
      }
    }

    for (let sIdx = 0; sIdx < p.namedSpecs.length; sIdx++) {
      const spec = p.namedSpecs[sIdx];
      const specIsType = p.isTypeOnly || spec.isType;
      const key = `${p.moduleSpec}::${spec.local}`;
      const existing = seenModuleBindings.get(key);
      if (existing) {
        if (existing.isTypeOnly && !specIsType) {
          removeBindingFromEarlier(existing);
          seenModuleBindings.set(key, {
            parsedIdx: idx,
            isTypeOnly: false,
            kind: 'named',
            specIdx: sIdx,
          });
        } else {
          spec.dropped = true;
          p.changed = true;
          removedCount++;
        }
      } else {
        seenModuleBindings.set(key, {
          parsedIdx: idx,
          isTypeOnly: specIsType,
          kind: 'named',
          specIdx: sIdx,
        });
      }
    }
  }

  // Merge repeated `import type { ... } from 'mod'` statements from the same module
  const firstTypeNamedByModule = new Map<string, ParsedImportBlock>();
  for (const p of parsedImports) {
    if (p.dropEntirely || p.kind !== 'structured' || !p.isTypeOnly) continue;
    if (p.defaultBinding || p.namespaceBinding) continue;
    const activeNamed = p.namedSpecs.filter((s) => !s.dropped);
    if (activeNamed.length === 0) continue;

    const first = firstTypeNamedByModule.get(p.moduleSpec);
    if (!first) {
      firstTypeNamedByModule.set(p.moduleSpec, p);
    } else {
      for (const spec of activeNamed) {
        first.namedSpecs.push({ ...spec, dropped: false });
      }
      first.changed = true;
      p.dropEntirely = true;
      removedCount++;
    }
  }

  const linesToRemove = new Set<number>();
  const lineReplacements = new Map<number, string>();

  for (const p of parsedImports) {
    if (p.dropEntirely) {
      for (let ln = p.block.startLine; ln <= p.block.endLine; ln++) {
        linesToRemove.add(ln);
      }
    } else if (p.changed) {
      const formatted = formatParsedImport(p);
      if (formatted === null) {
        for (let ln = p.block.startLine; ln <= p.block.endLine; ln++) {
          linesToRemove.add(ln);
        }
      } else {
        lineReplacements.set(p.block.startLine, formatted);
        for (let ln = p.block.startLine + 1; ln <= p.block.endLine; ln++) {
          linesToRemove.add(ln);
        }
      }
    }
  }

  if (linesToRemove.size === 0 && lineReplacements.size === 0) {
    return { content: source, changed: false, removedCount: 0 };
  }

  const remaining: string[] = [];
  let consecutiveBlanks = 0;
  for (let idx = 0; idx < lines.length; idx++) {
    if (linesToRemove.has(idx)) continue;
    const line = lineReplacements.get(idx) ?? lines[idx];
    if (line.trim().length === 0) {
      consecutiveBlanks++;
      if (consecutiveBlanks > 2) continue;
    } else {
      consecutiveBlanks = 0;
    }
    remaining.push(line);
  }

  const resultContent = (hasBom ? '\uFEFF' : '') + remaining.join(eol);
  if (resultContent === source) {
    return { content: source, changed: false, removedCount: 0 };
  }
  return { content: resultContent, changed: true, removedCount };
}

export interface WorkspaceExportCandidate {
  readonly filePath: string;
  readonly specifier: string;
  readonly kind: 'default' | 'named' | 'type';
  readonly isBlueprintDep: boolean;
}

function toPascalCaseBasename(filePath: string): string {
  const norm = normalizeFactoryPath(filePath);
  const parts = norm.split('/').filter(Boolean);
  if (parts.length === 0) return '';
  let raw = parts[parts.length - 1].replace(/\.(?:tsx|ts|jsx|js|mjs|cjs)$/i, '');
  if (raw.toLowerCase() === 'index' && parts.length >= 2) {
    raw = parts[parts.length - 2];
  }
  return raw
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((seg) => seg[0].toUpperCase() + seg.slice(1))
    .join('');
}

function buildImportSpecifier(fromFilePath: string, toFilePath: string): string {
  const normTo = normalizeFactoryPath(toFilePath)
    .replace(/\.(?:tsx|ts|jsx|js|mjs|cjs)$/i, '')
    .replace(/\/index$/i, '');
  if (normTo.startsWith('src/')) {
    return `@/${normTo.slice(4)}`;
  }
  const normFrom = normalizeFactoryPath(fromFilePath);
  const fromDir = normFrom.includes('/') ? normFrom.split('/').slice(0, -1) : [];
  const toParts = normTo.split('/').filter(Boolean);
  let shared = 0;
  while (shared < fromDir.length && shared < toParts.length && fromDir[shared] === toParts[shared]) {
    shared++;
  }
  const up = fromDir.length - shared;
  const down = toParts.slice(shared);
  const prefix = up === 0 ? './' : '../'.repeat(up);
  return `${prefix}${down.join('/')}`;
}

function stripCommentsForExportScan(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1 ');
}

function detectExportKindForIdentifier(
  filePath: string,
  content: string,
  identifier: string,
): 'default' | 'named' | 'type' | null {
  const cleaned = stripCommentsForExportScan(content);
  const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const basenamePascal = toPascalCaseBasename(filePath);

  // 1. Default export matching identifier by function/class/const name, HOC-wrapped name, or PascalCase basename
  const defaultNamedFnOrClass = new RegExp(
    `\\bexport\\s+default\\s+(?:async\\s+)?(?:function|class)\\s+${escaped}\\b`,
  );
  const defaultIdent = new RegExp(
    `\\bexport\\s+default\\s+(?:(?:React\\.)?(?:memo|forwardRef)\\s*\\(\\s*)?${escaped}\\b(?:\\s*\\))?(?:\\s*;|$|\\r?\\n)`,
    'm',
  );
  const hasAnyDefaultExport = /\bexport\s+default\b/.test(cleaned);
  if (
    defaultNamedFnOrClass.test(cleaned) ||
    defaultIdent.test(cleaned) ||
    (hasAnyDefaultExport && basenamePascal === identifier)
  ) {
    return 'default';
  }

  // 2. Named value export
  const namedValueDecl = new RegExp(
    `(?:^|\\r?\\n)\\s*export\\s+(?:declare\\s+)?(?:async\\s+)?(?:function|class|const|let|var|enum)\\s+${escaped}\\b`,
  );
  if (namedValueDecl.test(cleaned)) {
    return 'named';
  }

  let hasNamedTypeExport = false;
  const exportBraceRe = /(?:^|\r?\n)\s*export\s+(type\s+)?\{([^}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = exportBraceRe.exec(cleaned)) !== null) {
    const stmtIsType = Boolean(m[1]);
    for (const rawSpec of m[2].split(',')) {
      const spec = rawSpec.trim();
      if (!spec) continue;
      const sm = /^(type\s+)?([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(spec);
      if (!sm) continue;
      const exportedName = sm[3] ?? sm[2];
      if (exportedName !== identifier) continue;
      if (!stmtIsType && !sm[1]) {
        return 'named';
      }
      hasNamedTypeExport = true;
    }
  }

  // 3. Pure type export (`export interface X` / `export type X` / `export type { X }`)
  const namedTypeDecl = new RegExp(
    `(?:^|\\r?\\n)\\s*export\\s+(?:declare\\s+)?(?:interface|type)\\s+${escaped}\\b`,
  );
  if (hasNamedTypeExport || namedTypeDecl.test(cleaned)) {
    return 'type';
  }

  return null;
}

/**
 * Resolves a missing identifier against workspace files' exports.
 * Prefers files listed in `blueprintDeps`; returns null when ambiguous (>1 candidate and
 * not uniquely disambiguated by blueprint deps).
 */
export function resolveMissingImportCandidate(params: {
  readonly identifier: string;
  readonly targetFilePath: string;
  readonly workspaceFiles: readonly { readonly path: string; readonly content: string }[];
  readonly blueprintDeps?: readonly string[];
}): WorkspaceExportCandidate | null {
  const { identifier, targetFilePath, workspaceFiles, blueprintDeps } = params;
  if (!identifier || !/^[A-Za-z_$][\w$]*$/.test(identifier)) return null;

  const normTarget = normalizeFactoryPath(targetFilePath);
  const depSet = new Set((blueprintDeps ?? []).map((p) => normalizeFactoryPath(p)));
  const candidates: WorkspaceExportCandidate[] = [];

  for (const file of workspaceFiles) {
    const normPath = normalizeFactoryPath(file.path);
    if (normPath === normTarget) continue;
    if (normPath.startsWith('node_modules/')) continue;
    if (!/\.(?:tsx|ts|jsx|js|mjs|cjs)$/i.test(normPath)) continue;
    if (/\.d\.ts$/i.test(normPath)) continue;
    if (/\.(?:spec|test)\.(?:tsx|ts|jsx|js)$/i.test(normPath)) continue;

    const kind = detectExportKindForIdentifier(normPath, file.content, identifier);
    if (!kind) continue;

    candidates.push({
      filePath: normPath,
      specifier: buildImportSpecifier(normTarget, normPath),
      kind,
      isBlueprintDep: depSet.has(normPath),
    });
  }

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const depCandidates = candidates.filter((c) => c.isBlueprintDep);
  if (depCandidates.length === 1) return depCandidates[0];

  return null;
}

/**
 * Prepends missing import statements after any `"use client"` / `"use server"` directive
 * (and leading BOM), skipping identifiers already imported in `source`.
 */
export function prependMissingImports(
  source: string,
  imports: readonly {
    readonly identifier: string;
    readonly specifier: string;
    readonly kind: 'default' | 'named' | 'type';
  }[],
): {
  readonly content: string;
  readonly changed: boolean;
  readonly addedImports: readonly string[];
} {
  if (!source || imports.length === 0) {
    return { content: source, changed: false, addedImports: [] };
  }

  const eol = detectEol(source);
  const hasBom = source.charCodeAt(0) === 0xfeff;
  const body = hasBom ? source.slice(1) : source;
  const lines = normalizeEol(body).split('\n');

  // Collect already-imported local bindings to avoid inserting duplicates
  const existingBindings = new Set<string>();
  const importBlocks: TopLevelDeclBlock[] = [];
  const depth = { brace: 0, paren: 0, bracket: 0, inBlockComment: false };
  let idx = 0;
  while (idx < lines.length) {
    const line = lines[idx];
    const trimmed = line.trim();
    if (
      depth.brace === 0 &&
      depth.paren === 0 &&
      depth.bracket === 0 &&
      !depth.inBlockComment &&
      TOP_LEVEL_IMPORT_RE.test(line)
    ) {
      const startLine = idx;
      updateDelimiterDepthForLine(line, depth);
      let endLine = idx;
      while (
        endLine + 1 < lines.length &&
        (depth.brace > 0 ||
          depth.paren > 0 ||
          depth.bracket > 0 ||
          (!/;\s*$/.test(lines[endLine]) &&
            !/\bfrom\s+['"][^'"]+['"]/.test(lines[endLine]) &&
            !SIDE_EFFECT_IMPORT_RE.test(lines[endLine])))
      ) {
        endLine++;
        updateDelimiterDepthForLine(lines[endLine], depth);
      }
      importBlocks.push({
        space: 'import',
        name: '',
        startLine,
        endLine,
        text: lines.slice(startLine, endLine + 1).join('\n'),
      });
      idx = endLine + 1;
      continue;
    }
    if (trimmed.length > 0) updateDelimiterDepthForLine(line, depth);
    idx++;
  }

  for (const blk of importBlocks) {
    const parsed = parseImportBlock(blk);
    if (parsed.kind !== 'structured') continue;
    if (parsed.defaultBinding) existingBindings.add(parsed.defaultBinding);
    if (parsed.namespaceBinding) existingBindings.add(parsed.namespaceBinding);
    for (const spec of parsed.namedSpecs) existingBindings.add(spec.local);
  }

  const linesToInsert: string[] = [];
  const addedImports: string[] = [];
  for (const imp of imports) {
    if (existingBindings.has(imp.identifier)) continue;
    existingBindings.add(imp.identifier);
    const stmt =
      imp.kind === 'default'
        ? `import ${imp.identifier} from '${imp.specifier}';`
        : imp.kind === 'type'
          ? `import type { ${imp.identifier} } from '${imp.specifier}';`
          : `import { ${imp.identifier} } from '${imp.specifier}';`;
    linesToInsert.push(stmt);
    addedImports.push(stmt);
  }

  if (linesToInsert.length === 0) {
    return { content: source, changed: false, addedImports: [] };
  }

  // Locate insertion index: immediately after `"use client"` / `"use server"` directive if present
  let insertAt = 0;
  let inBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (inBlock) {
      if (trimmed.includes('*/')) inBlock = false;
      continue;
    }
    if (trimmed === '' || trimmed.startsWith('//')) continue;
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) inBlock = true;
      continue;
    }
    if (/^['"]use (?:client|server)['"]\s*;?$/.test(trimmed)) {
      insertAt = i + 1;
    }
    break;
  }

  const nextLines = [...lines.slice(0, insertAt), ...linesToInsert, ...lines.slice(insertAt)];
  const joined = (hasBom ? '\uFEFF' : '') + nextLines.join(eol);
  const deduped = dedupeDuplicateImports(joined);
  return {
    content: deduped.content,
    changed: deduped.content !== source,
    addedImports,
  };
}

function resolveFileDeclaringComponent(
  componentName: string,
  workspaceFiles?: readonly { readonly path: string; readonly content: string }[],
): string | null {
  if (!componentName || !workspaceFiles || workspaceFiles.length === 0) return null;
  const escaped = componentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declRe = new RegExp(
    `(?:^|\\r?\\n)\\s*(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?(?:function|class|const|let|var)\\s+${escaped}\\b`,
  );
  const matches: string[] = [];
  const basenameMatches: string[] = [];
  for (const file of workspaceFiles) {
    const normPath = normalizeFactoryPath(file.path);
    if (normPath.startsWith('node_modules/')) continue;
    if (!/\.(?:tsx|ts|jsx|js|mjs|cjs)$/i.test(normPath)) continue;
    if (declRe.test(stripCommentsForExportScan(file.content))) {
      matches.push(normPath);
    } else if (toPascalCaseBasename(normPath) === componentName) {
      basenameMatches.push(normPath);
    }
  }
  if (matches.length === 1) return matches[0];
  if (matches.length === 0 && basenameMatches.length === 1) return basenameMatches[0];
  return null;
}

/**
 * Extracts deterministic auto-fix targets from Dev Self-Check stderr/digest output
 * for `NEXT_RSC_01`/`NEXT_RSC_04` (missing `"use client"`), `TS2300` / Babel duplicate
 * identifier errors, missing default React component exports, and `TS2304`/`TS2552`/
 * runtime `ReferenceError` missing imports.
 */
export function parseDeterministicAutoFixTargets(
  errorText: string,
  fallbackTargetPath?: string,
  workspaceFiles?: readonly { readonly path: string; readonly content: string }[],
): DeterministicSelfCheckTargets {
  const useClientSet = new Set<string>();
  const duplicateMap = new Map<string, Set<string>>();
  const missingDefaultSet = new Set<string>();
  const missingImportMap = new Map<string, Set<string>>();

  if (!errorText || errorText.trim().length === 0) {
    return {
      useClientFiles: [],
      duplicateDeclTargets: new Map(),
      missingDefaultExportFiles: [],
      missingImportTargets: new Map(),
    };
  }

  // Match NEXT_RSC_01 and NEXT_RSC_04 diagnostics with explicit file path
  const rscWithPathRe =
    /([^\s(:]+)(?:\(\d+,\d+\):\s*|:\d+:\d+\s*-\s*)error\s+NEXT_RSC_0[14]\b/g;
  let m: RegExpExecArray | null;
  while ((m = rscWithPathRe.exec(errorText)) !== null) {
    useClientSet.add(normalizeFactoryPath(m[1]));
  }
  if (useClientSet.size === 0 && /\bNEXT_RSC_0[14]\b/.test(errorText) && fallbackTargetPath) {
    useClientSet.add(normalizeFactoryPath(fallbackTargetPath));
  }

  // Match TS2300 diagnostics with explicit file path and identifier name
  const ts2300WithPathRe =
    /([^\s(:]+)(?:\(\d+,\d+\):\s*|:\d+:\d+\s*-\s*)error\s+TS2300:\s*Duplicate identifier\s+['"`]([A-Za-z_$][\w$]*)['"`]/g;
  while ((m = ts2300WithPathRe.exec(errorText)) !== null) {
    const filePath = normalizeFactoryPath(m[1]);
    const ident = m[2];
    const set = duplicateMap.get(filePath) ?? new Set<string>();
    set.add(ident);
    duplicateMap.set(filePath, set);
  }

  if (duplicateMap.size === 0 && /\bTS2300\b/.test(errorText) && fallbackTargetPath) {
    const bareIdRe = /TS2300:\s*Duplicate identifier\s+['"`]([A-Za-z_$][\w$]*)['"`]/g;
    const filePath = normalizeFactoryPath(fallbackTargetPath);
    while ((m = bareIdRe.exec(errorText)) !== null) {
      const set = duplicateMap.get(filePath) ?? new Set<string>();
      set.add(m[1]);
      duplicateMap.set(filePath, set);
    }
  }

  // Match Babel/Preview duplicate identifier SyntaxError (e.g. layout.tsx duplicate `import type { Metadata }`)
  let matchedPathQualifiedBabelDup = false;
  const babelLayoutDupRe =
    /Could not load root layout \(([^)]+)\):\s*SyntaxError:\s*(?:[^\s:]+:\s*)?Identifier\s+['"`]([A-Za-z_$][\w$]*)['"`]\s+has already been declared/g;
  while ((m = babelLayoutDupRe.exec(errorText)) !== null) {
    const filePath = normalizeFactoryPath(m[1]);
    const ident = m[2];
    const set = duplicateMap.get(filePath) ?? new Set<string>();
    set.add(ident);
    duplicateMap.set(filePath, set);
    matchedPathQualifiedBabelDup = true;
  }

  const babelPathDupRe =
    /SyntaxError:\s*([^\s:]+\.(?:tsx?|jsx?|mjs|cjs)):\s*Identifier\s+['"`]([A-Za-z_$][\w$]*)['"`]\s+has already been declared/g;
  while ((m = babelPathDupRe.exec(errorText)) !== null) {
    const filePath = normalizeFactoryPath(m[1]);
    const ident = m[2];
    const set = duplicateMap.get(filePath) ?? new Set<string>();
    set.add(ident);
    duplicateMap.set(filePath, set);
    matchedPathQualifiedBabelDup = true;
  }

  if (!matchedPathQualifiedBabelDup && fallbackTargetPath) {
    const babelBareDupRe =
      /SyntaxError:\s*Identifier\s+['"`]([A-Za-z_$][\w$]*)['"`]\s+has already been declared/g;
    while ((m = babelBareDupRe.exec(errorText)) !== null) {
      const filePath = normalizeFactoryPath(fallbackTargetPath);
      const set = duplicateMap.get(filePath) ?? new Set<string>();
      set.add(m[1]);
      duplicateMap.set(filePath, set);
    }
  }

  // Match Live Preview missing default export component runtime error
  const missingDefaultRe =
    /Default export in ([^\s]+?) is not a React component/g;
  while ((m = missingDefaultRe.exec(errorText)) !== null) {
    missingDefaultSet.add(normalizeFactoryPath(m[1]));
  }

  // Match TS2304 / TS2552 missing name diagnostics with explicit file path
  let matchedPathQualifiedMissing = false;
  const tsMissingWithPathRe =
    /([^\s(:]+)(?:\(\d+,\d+\):\s*|:\d+:\d+\s*-\s*)error\s+TS(?:2304|2552):\s*Cannot find name\s+['"`]?([A-Za-z_$][\w$]*)['"`]?/g;
  while ((m = tsMissingWithPathRe.exec(errorText)) !== null) {
    const filePath = normalizeFactoryPath(m[1]);
    const set = missingImportMap.get(filePath) ?? new Set<string>();
    set.add(m[2]);
    missingImportMap.set(filePath, set);
    matchedPathQualifiedMissing = true;
  }

  if (!matchedPathQualifiedMissing && /\bTS(?:2304|2552)\b/.test(errorText) && fallbackTargetPath) {
    const bareTsMissingRe = /TS(?:2304|2552):\s*Cannot find name\s+['"`]?([A-Za-z_$][\w$]*)['"`]?/g;
    const filePath = normalizeFactoryPath(fallbackTargetPath);
    while ((m = bareTsMissingRe.exec(errorText)) !== null) {
      const set = missingImportMap.get(filePath) ?? new Set<string>();
      set.add(m[1]);
      missingImportMap.set(filePath, set);
    }
  }

  // Match runtime `ReferenceError: X is not defined` (e.g. `ReferenceError: Header is not defined at HomePage`,
  // multi-frame stacks `at eval ... at renderWithHooks ... at Header (blob:...)`, or React error boundary stacks).
  const refErrRe =
    /(?:([^\s(:]+\.(?:tsx?|jsx?|mjs|cjs))[:\s-]+)?(?:Uncaught\s+)?ReferenceError:\s*([A-Za-z_$][\w$]*)\s+is not defined\b(?:\s+at\s+([A-Za-z_$][\w$]*)(?:\s*\(([^\s):]+\.(?:tsx?|jsx?|mjs|cjs))(?::\d+)*\))?)?/g;
  while ((m = refErrRe.exec(errorText)) !== null) {
    const explicitFile = m[1] || m[4];
    const componentHint = m[3];
    let resolvedFromStack: string | null = null;
    if (!explicitFile) {
      if (componentHint && !GENERIC_STACK_FRAME_NAMES.has(componentHint)) {
        resolvedFromStack = resolveFileDeclaringComponent(componentHint, workspaceFiles);
      }
      if (!resolvedFromStack && workspaceFiles && workspaceFiles.length > 0) {
        const afterMatchIdx = m.index + m[0].length;
        const nextRefErrIdx = errorText.indexOf('ReferenceError:', afterMatchIdx);
        const tailEnd =
          nextRefErrIdx >= 0 ? Math.min(nextRefErrIdx, afterMatchIdx + 1200) : afterMatchIdx + 1200;
        const tail = errorText.slice(afterMatchIdx, tailEnd);
        resolvedFromStack =
          resolveWorkspaceFileFromStackTail(tail, workspaceFiles) ??
          resolveUniqueCallerFileForIdentifier(m[2], workspaceFiles);
      }
    }
    const filePath = explicitFile
      ? normalizeFactoryPath(explicitFile)
      : resolvedFromStack ?? (fallbackTargetPath ? normalizeFactoryPath(fallbackTargetPath) : null);
    if (!filePath) continue;
    const set = missingImportMap.get(filePath) ?? new Set<string>();
    set.add(m[2]);
    missingImportMap.set(filePath, set);
  }

  const duplicateDeclTargets = new Map<string, readonly string[]>();
  for (const [file, ids] of duplicateMap.entries()) {
    duplicateDeclTargets.set(file, [...ids]);
  }

  const missingImportTargets = new Map<string, readonly string[]>();
  for (const [file, ids] of missingImportMap.entries()) {
    missingImportTargets.set(file, [...ids]);
  }

  return {
    useClientFiles: [...useClientSet],
    duplicateDeclTargets,
    missingDefaultExportFiles: [...missingDefaultSet],
    missingImportTargets,
  };
}

export interface RuntimeErrorTargetResolution {
  readonly filePath: string;
  readonly missingIdentifier?: string;
  readonly stackComponent?: string;
}

const GENERIC_STACK_FRAME_NAMES = new Set([
  'Object',
  'Array',
  'Function',
  'Promise',
  'eval',
  'anonymous',
  'renderWithHooks',
  'mountIndeterminateComponent',
  'beginWork',
  'performUnitOfWork',
  'workLoopSync',
  'renderRootSync',
  'performConcurrentWorkOnRoot',
  'React',
]);

function resolveUniqueCallerFileForIdentifier(
  identifier: string,
  workspaceFiles?: readonly { readonly path: string; readonly content: string }[],
): string | null {
  if (!identifier || !workspaceFiles || workspaceFiles.length === 0) return null;
  const callers: string[] = [];
  for (const f of workspaceFiles) {
    if (isIdentifierCalledInSource(f.content, identifier)) {
      callers.push(normalizeFactoryPath(f.path));
    }
  }
  return callers.length === 1 ? callers[0] : null;
}

function resolveWorkspaceFileFromStackTail(
  tail: string,
  workspaceFiles: readonly { readonly path: string; readonly content: string }[],
): string | null {
  if (!tail || workspaceFiles.length === 0) return null;
  const normPaths = new Set(workspaceFiles.map((f) => normalizeFactoryPath(f.path)));

  const stackFileRe = /\bat\s+([A-Za-z_$][\w$]*)?\s*\(([^\s):]+\.(?:tsx?|jsx?|mjs|cjs))(?::\d+)*\)/g;
  let sm: RegExpExecArray | null;
  while ((sm = stackFileRe.exec(tail)) !== null) {
    const candidate = normalizeFactoryPath(sm[2]);
    if (normPaths.has(candidate)) return candidate;
  }

  const stackFrameRe = /\bat\s+([A-Za-z_$][\w$]*)\b/g;
  while ((sm = stackFrameRe.exec(tail)) !== null) {
    const frameName = sm[1];
    if (GENERIC_STACK_FRAME_NAMES.has(frameName)) continue;
    const resolved = resolveFileDeclaringComponent(frameName, workspaceFiles);
    if (resolved) return resolved;
  }
  return null;
}

/**
 * Resolves the actual faulty workspace file from runtime ReferenceError / TS2304 diagnostics
 * or JS/React stack-trace frames (`at Header` -> `src/components/layout/Header.tsx`).
 * Prevents the fix loop from repeatedly patching `src/app/page.tsx` when the error originates
 * in an already-done component file.
 */
export function resolveRuntimeErrorTargetFile(
  errorText: string,
  workspaceFiles: readonly { readonly path: string; readonly content: string }[],
): RuntimeErrorTargetResolution | null {
  if (!errorText || workspaceFiles.length === 0) return null;

  const fileByNorm = new Map<string, string>();
  for (const f of workspaceFiles) {
    fileByNorm.set(normalizeFactoryPath(f.path), f.path);
  }

  // 1. Check explicit TS2304 / TS2552 / ReferenceError targets without fallbackTargetPath
  const targets = parseDeterministicAutoFixTargets(errorText, undefined, workspaceFiles);
  for (const [normPath, ids] of targets.missingImportTargets.entries()) {
    const actualPath = fileByNorm.get(normPath);
    if (!actualPath) continue;
    return {
      filePath: actualPath,
      missingIdentifier: ids[0],
    };
  }

  // 2. Check explicit file paths inside stack-trace frames: `at Header (src/components/layout/Header.tsx:12:5)`
  const stackFileRe = /\bat\s+([A-Za-z_$][\w$]*)?\s*\(([^\s):]+\.(?:tsx?|jsx?|mjs|cjs))(?::\d+)*\)/g;
  let m: RegExpExecArray | null;
  while ((m = stackFileRe.exec(errorText)) !== null) {
    const candidate = normalizeFactoryPath(m[2]);
    const actualPath = fileByNorm.get(candidate);
    if (actualPath) {
      return {
        filePath: actualPath,
        stackComponent: m[1] || undefined,
      };
    }
  }

  // 3. Check component/function stack-trace frames: `at Header`
  const stackFrameRe = /\bat\s+([A-Za-z_$][\w$]*)\b/g;
  while ((m = stackFrameRe.exec(errorText)) !== null) {
    const frameName = m[1];
    if (GENERIC_STACK_FRAME_NAMES.has(frameName)) continue;
    const resolved = resolveFileDeclaringComponent(frameName, workspaceFiles);
    if (resolved) {
      const actualPath = fileByNorm.get(resolved) ?? resolved;
      return {
        filePath: actualPath,
        stackComponent: frameName,
      };
    }
  }

  return null;
}

/**
 * Extracts real exported symbols from `src/lib/*` (and `src/utils/*`) workspace files
 * so an Engineer fix turn replacing a hallucinated helper sees only real workspace exports.
 */
export function buildWorkspaceLibExportsDigest(
  workspaceFiles: readonly { readonly path: string; readonly content: string }[],
): string {
  const libFiles = workspaceFiles.filter((f) => {
    const norm = normalizeFactoryPath(f.path);
    return (
      /^src\/(?:lib|utils)\//i.test(norm) &&
      /\.(?:tsx?|jsx?|mjs|cjs)$/i.test(norm) &&
      !/\.d\.ts$/i.test(norm) &&
      !/\.(?:spec|test)\.(?:tsx?|jsx?)$/i.test(norm)
    );
  });

  if (libFiles.length === 0) {
    return '(No helper modules exist in src/lib/* — implement helper logic inline or use Tailwind classes directly.)';
  }

  const lines: string[] = [];
  for (const file of libFiles) {
    const norm = normalizeFactoryPath(file.path);
    const cleaned = stripCommentsForExportScan(file.content);
    const exportsSet = new Set<string>();

    const defaultNamed = /\bexport\s+default\s+(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)\b/.exec(
      cleaned,
    );
    if (defaultNamed) {
      exportsSet.add(`default ${defaultNamed[1]}`);
    } else if (/\bexport\s+default\b/.test(cleaned)) {
      exportsSet.add('default');
    }

    const namedDeclRe =
      /(?:^|\r?\n)\s*export\s+(?:declare\s+)?(?:async\s+)?(?:function|class|const|let|var|enum|interface|type)\s+([A-Za-z_$][\w$]*)\b/g;
    let m: RegExpExecArray | null;
    while ((m = namedDeclRe.exec(cleaned)) !== null) {
      exportsSet.add(m[1]);
    }

    const braceExportRe = /(?:^|\r?\n)\s*export\s+(?:type\s+)?\{([^}]+)\}/g;
    while ((m = braceExportRe.exec(cleaned)) !== null) {
      for (const rawSpec of m[1].split(',')) {
        const spec = rawSpec.trim().replace(/^type\s+/, '');
        if (!spec) continue;
        const sm = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(spec);
        if (sm) exportsSet.add(sm[2] ?? sm[1]);
      }
    }

    if (exportsSet.size > 0) {
      const specifier = buildImportSpecifier('src/app/page.tsx', norm);
      lines.push(`- ${norm} (import from '${specifier}'): ${[...exportsSet].join(', ')}`);
    }
  }

  if (lines.length === 0) {
    return '(No exported helpers found in src/lib/* — implement helper logic inline or use Tailwind classes directly.)';
  }
  return lines.join('\n');
}

/**
 * When `errorText` reports a `ReferenceError` or `TS2304`/`TS2552` for an identifier
 * that does NOT exist as any export in the workspace, returns explicit Engineer guidance
 * with the real `src/lib/*` exports digest so the model removes/replaces the hallucinated helper.
 */
export function buildUnresolvedIdentifierGuidance(params: {
  readonly errorText: string;
  readonly targetFilePath: string;
  readonly workspaceFiles: readonly { readonly path: string; readonly content: string }[];
}): string | null {
  const { errorText, targetFilePath, workspaceFiles } = params;
  if (!errorText) return null;

  const targets = parseDeterministicAutoFixTargets(errorText, targetFilePath, workspaceFiles);
  const normTarget = normalizeFactoryPath(targetFilePath);
  const ids = targets.missingImportTargets.get(normTarget) ?? [];
  const unresolved: string[] = [];

  for (const id of ids) {
    const candidate = resolveMissingImportCandidate({
      identifier: id,
      targetFilePath,
      workspaceFiles,
    });
    if (!candidate) {
      unresolved.push(id);
    }
  }

  if (unresolved.length === 0) return null;

  const libDigest = buildWorkspaceLibExportsDigest(workspaceFiles);
  const namesFormatted = unresolved.map((n) => `\`${n}\``).join(', ');
  return [
    `UNRESOLVED HELPER / IDENTIFIER IN ${targetFilePath}: ${namesFormatted} does NOT exist anywhere in this workspace (not exported by any file).`,
    `Remove or replace every call/reference to ${namesFormatted} in ${targetFilePath} with inline logic, Tailwind classes, or one of the real src/lib/* exports below (do NOT import ${namesFormatted}):`,
    `REAL WORKSPACE EXPORTS (src/lib/*):`,
    libDigest,
  ].join('\n');
}

export function extractReact31ObjectKeys(errorText: string): readonly string[] | null {
  if (!errorText) return null;
  let decoded = errorText;
  if (/%[0-9A-Fa-f]{2}/.test(errorText)) {
    try {
      decoded = decodeURIComponent(errorText.replace(/%(?![0-9A-Fa-f]{2})/g, '%25'));
    } catch {
      decoded = errorText;
    }
  }
  const keysMatch = /object with keys\s*\{([^}]+)\}/i.exec(decoded);
  if (!keysMatch) return null;
  const rawKeys = keysMatch[1]
    .split(',')
    .map((k) => k.trim().replace(/^['"]|['"]$/g, ''))
    .filter((k) => /^[A-Za-z_$][\w$]*$/.test(k));
  return rawKeys.length > 0 ? rawKeys : null;
}

function isReact31ErrorText(errorText: string): boolean {
  if (!errorText) return false;
  let decoded = errorText;
  if (/%[0-9A-Fa-f]{2}/.test(errorText)) {
    try {
      decoded = decodeURIComponent(errorText.replace(/%(?![0-9A-Fa-f]{2})/g, '%25'));
    } catch {
      decoded = errorText;
    }
  }
  return (
    /object with keys\s*\{[^}]+\}/i.test(decoded) ||
    /Objects are not valid as a React child/i.test(decoded) ||
    /React error #31\b/i.test(decoded) ||
    /errors\/31\b/i.test(decoded) ||
    /invariant=31\b/i.test(decoded)
  );
}

/**
 * Walks from `{` at `openBraceIdx` to its matching `}` and extracts top-level
 * object literal property keys (ignoring nested objects/arrays/parens/strings/comments).
 * Returns null if the block does not look like a plain object literal.
 */
function extractTopLevelObjectLiteralKeys(
  source: string,
  openBraceIdx: number,
): { readonly keys: readonly string[]; readonly closeBraceIdx: number } | null {
  if (source[openBraceIdx] !== '{') return null;
  const keys: string[] = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;
  let expectingKey = true;

  for (let i = openBraceIdx; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1] ?? '';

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

    if (i === openBraceIdx) {
      braceDepth = 1;
      continue;
    }

    if (braceDepth === 1 && parenDepth === 0 && bracketDepth === 0) {
      if (ch === '}') {
        return { keys, closeBraceIdx: i };
      }
      if (ch === ',') {
        expectingKey = true;
        continue;
      }
      if (expectingKey) {
        if (/\s/.test(ch)) continue;
        if (ch === '.' && next === '.' && source[i + 2] === '.') {
          return null; // Spread object — keys not statically exact
        }
        const rest = source.slice(i);
        const keyMatch = /^(?:(['"])([A-Za-z_$][\w$]*)\1|([A-Za-z_$][\w$]*))\s*(?::|(?=[,}]))/.exec(
          rest,
        );
        if (!keyMatch) {
          return null; // Not a plain object literal (e.g. code block with statements)
        }
        const keyName = keyMatch[2] ?? keyMatch[3];
        keys.push(keyName);
        expectingKey = false;
        const colonIdx = keyMatch[0].indexOf(':');
        if (colonIdx >= 0) {
          i += keyMatch[0].length - 1;
        } else {
          // Shorthand property `{ title, content }`
          i += (keyMatch[1] ? keyMatch[2].length + 2 : keyMatch[3].length) - 1;
        }
        continue;
      }
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    else if (ch === '{') braceDepth++;
    else if (ch === '}') {
      braceDepth--;
      if (braceDepth === 0) return { keys, closeBraceIdx: i };
    } else if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
  }

  return null;
}

export interface React31CandidateLocation {
  readonly line: number;
  readonly expression: string;
  readonly startIndex: number;
  readonly endIndex: number;
}

export interface React31FixResult {
  readonly changed: boolean;
  readonly content: string;
  readonly rewrittenExpressions: readonly string[];
  readonly candidateLocations: readonly React31CandidateLocation[];
  readonly keys: readonly string[];
}

const REACT31_SKIP_EXPRESSIONS = new Set([
  'children',
  'null',
  'undefined',
  'true',
  'false',
  'className',
  'style',
  'key',
  'index',
  'idx',
  'i',
]);

/**
 * Finds standalone JSX child expressions `{x}` / `{x.y}` (not inside JSX attributes `prop={x}`)
 * along with their 1-based line numbers and byte offsets.
 */
function findJsxChildSimpleExpressions(source: string): React31CandidateLocation[] {
  const results: React31CandidateLocation[] = [];
  // Match JSX child `{expr}` preceded by `>` or whitespace on a JSX line and followed by `<` or newline/whitespace
  const exprRe = /\{\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\}/g;
  let m: RegExpExecArray | null;
  while ((m = exprRe.exec(source)) !== null) {
    const startIdx = m.index;
    const endIdx = startIdx + m[0].length;
    const expr = m[1];
    if (REACT31_SKIP_EXPRESSIONS.has(expr)) continue;

    // Look backward skipping whitespace for the preceding significant char
    let prevIdx = startIdx - 1;
    while (prevIdx >= 0 && /[ \t\r\n]/.test(source[prevIdx])) prevIdx--;
    const prevChar = prevIdx >= 0 ? source[prevIdx] : '';

    // Look forward skipping whitespace for JSX closing/sibling context (`<` or `{` or text before `<`)
    let nextIdx = endIdx;
    while (nextIdx < source.length && /[ \t\r\n]/.test(source[nextIdx])) nextIdx++;
    const nextChar = nextIdx < source.length ? source[nextIdx] : '';
    const followedByClosingTag = source.slice(nextIdx, nextIdx + 2) === '</';

    // Exclude JSX attributes (`prop={x}`), object literals (`key: {x}` unless followed by `</tag>`),
    // destructuring (`const {x} =`), imports (`import {x}`), exports (`export {x}`),
    // arrow params (`({x}) =>`), and TS types (`: {x}`)
    if (prevChar === '=' || prevChar === '(' || prevChar === ',') continue;
    if (prevChar === ':' && !followedByClosingTag) continue;
    const prefixBeforeBrace = source.slice(Math.max(0, startIdx - 24), startIdx);
    if (/\b(?:import|export|const|let|var|function|return|type|interface)\s*$/.test(prefixBeforeBrace)) {
      continue;
    }

    // Require strong JSX child context: preceded by `>` (closing an opening tag or sibling tag,
    // NOT an arrow function `=>`) OR followed by `</` (closing tag)
    const precededByTag = prevChar === '>' && (prevIdx === 0 || source[prevIdx - 1] !== '=');
    if (!precededByTag && !followedByClosingTag) continue;
    if (nextChar === '=' || nextChar === ';') continue;

    const line = source.slice(0, startIdx).split('\n').length;
    results.push({ line, expression: expr, startIndex: startIdx, endIndex: endIdx });
  }
  return results;
}

/**
 * Conservatively locates and rewrites React #31 JSX child expressions `{x}` / `{x.y}`
 * when the attributed file declares an object literal (or mapped array of object literals)
 * with the exact key set reported by React error #31.
 */
export function fixReactChildObjectRender(source: string, errorText: string): React31FixResult {
  const keys = extractReact31ObjectKeys(errorText);
  if (!source || !keys || keys.length === 0) {
    return {
      changed: false,
      content: source,
      rewrittenExpressions: [],
      candidateLocations: [],
      keys: keys ?? [],
    };
  }

  const targetSig = [...keys].sort().join(',');
  const matchingObjectExprs = new Set<string>();
  const matchingArrayExprs = new Set<string>();

  // 1. Find `const/let/var foo = { ... }` and nested `const data = { bar: { ... } }`
  const varObjRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)(?:\s*:[^=]+)?\s*=\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = varObjRe.exec(source)) !== null) {
    const varName = m[1];
    const openBraceIdx = m.index + m[0].length - 1;
    const parsed = extractTopLevelObjectLiteralKeys(source, openBraceIdx);
    if (!parsed) continue;
    if (parsed.keys.length === keys.length && [...parsed.keys].sort().join(',') === targetSig) {
      matchingObjectExprs.add(varName);
    } else {
      // Check immediate nested object properties `const data = { card: { title: ..., content: ... } }`
      const innerBody = source.slice(openBraceIdx + 1, parsed.closeBraceIdx);
      const propObjRe = /([A-Za-z_$][\w$]*)\s*:\s*\{/g;
      let pm: RegExpExecArray | null;
      while ((pm = propObjRe.exec(innerBody)) !== null) {
        const innerOpen = openBraceIdx + 1 + pm.index + pm[0].length - 1;
        const innerParsed = extractTopLevelObjectLiteralKeys(source, innerOpen);
        if (
          innerParsed &&
          innerParsed.keys.length === keys.length &&
          [...innerParsed.keys].sort().join(',') === targetSig
        ) {
          matchingObjectExprs.add(`${varName}.${pm[1]}`);
        }
      }
      // Check immediate nested array properties `const data = { items: [ { title: ..., content: ... } ] }`
      const propArrRe = /([A-Za-z_$][\w$]*)\s*:\s*\[\s*\{/g;
      while ((pm = propArrRe.exec(innerBody)) !== null) {
        const elemOpen = openBraceIdx + 1 + pm.index + pm[0].length - 1;
        const elemParsed = extractTopLevelObjectLiteralKeys(source, elemOpen);
        if (
          elemParsed &&
          elemParsed.keys.length === keys.length &&
          [...elemParsed.keys].sort().join(',') === targetSig
        ) {
          matchingArrayExprs.add(`${varName}.${pm[1]}`);
        }
      }
    }
  }

  // 2. Find `const/let/var items = [ { ... }, ... ]`
  const varArrRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)(?:\s*:[^=]+)?\s*=\s*\[\s*\{/g;
  while ((m = varArrRe.exec(source)) !== null) {
    const arrName = m[1];
    const openBraceIdx = m.index + m[0].length - 1;
    const parsed = extractTopLevelObjectLiteralKeys(source, openBraceIdx);
    if (
      parsed &&
      parsed.keys.length === keys.length &&
      [...parsed.keys].sort().join(',') === targetSig
    ) {
      matchingArrayExprs.add(arrName);
    }
  }

  // 2b. Find `const [stateVar, ...] = useState({ ... })` and `useState([{ ... }])`
  const useStateObjRe =
    /(?:const|let|var)\s*\[\s*([A-Za-z_$][\w$]*)(?:\s*,[^\]]*)?\]\s*=\s*(?:React\.)?useState(?:<[^>]*>)?\s*\(\s*\{/g;
  while ((m = useStateObjRe.exec(source)) !== null) {
    const stateVar = m[1];
    const openBraceIdx = m.index + m[0].length - 1;
    const parsed = extractTopLevelObjectLiteralKeys(source, openBraceIdx);
    if (
      parsed &&
      parsed.keys.length === keys.length &&
      [...parsed.keys].sort().join(',') === targetSig
    ) {
      matchingObjectExprs.add(stateVar);
    }
  }

  const useStateArrRe =
    /(?:const|let|var)\s*\[\s*([A-Za-z_$][\w$]*)(?:\s*,[^\]]*)?\]\s*=\s*(?:React\.)?useState(?:<[^>]*>)?\s*\(\s*\[\s*\{/g;
  while ((m = useStateArrRe.exec(source)) !== null) {
    const arrVar = m[1];
    const openBraceIdx = m.index + m[0].length - 1;
    const parsed = extractTopLevelObjectLiteralKeys(source, openBraceIdx);
    if (
      parsed &&
      parsed.keys.length === keys.length &&
      [...parsed.keys].sort().join(',') === targetSig
    ) {
      matchingArrayExprs.add(arrVar);
    }
  }

  // 3. Find `.map((param, ...) => ...)` on any matching array expression
  for (const arrExpr of matchingArrayExprs) {
    const escapedArr = arrExpr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const mapRe = new RegExp(
      `\\b${escapedArr}\\s*\\.\\s*map\\s*\\(\\s*(?:\\(\\s*([A-Za-z_$][\\w$]*)(?:\\s*:[^,)]+)?(?:\\s*,[^)]*)?\\)|([A-Za-z_$][\\w$]*))\\s*=>`,
      'g',
    );
    let mm: RegExpExecArray | null;
    while ((mm = mapRe.exec(source)) !== null) {
      const paramName = mm[1] ?? mm[2];
      if (paramName) matchingObjectExprs.add(paramName);
    }
  }

  const candidateLocations = findJsxChildSimpleExpressions(source);
  const toRewrite = candidateLocations.filter((loc) => matchingObjectExprs.has(loc.expression));

  if (toRewrite.length === 0) {
    return {
      changed: false,
      content: source,
      rewrittenExpressions: [],
      candidateLocations,
      keys,
    };
  }

  // Order keys nicely: title/name/heading/label first, then content/description/text, then rest
  const preferredOrder = ['title', 'name', 'heading', 'label', 'content', 'description', 'text', 'value'];
  const orderedKeys = [...keys].sort((a, b) => {
    const ia = preferredOrder.indexOf(a.toLowerCase());
    const ib = preferredOrder.indexOf(b.toLowerCase());
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return 0;
  });

  // Apply replacements from end to start so earlier offsets remain valid
  let updated = source;
  const rewrittenExpressions: string[] = [];
  for (let i = toRewrite.length - 1; i >= 0; i--) {
    const loc = toRewrite[i];
    const parts = orderedKeys.map((k, idx) =>
      idx === 0
        ? `<span className="font-semibold">{${loc.expression}.${k}}</span>`
        : `<span>{${loc.expression}.${k}}</span>`,
    );
    const replacement = `<>${parts.join("{' '}")}</>`;
    updated = updated.slice(0, loc.startIndex) + replacement + updated.slice(loc.endIndex);
    rewrittenExpressions.unshift(loc.expression);
  }

  return {
    changed: updated !== source,
    content: updated,
    rewrittenExpressions,
    candidateLocations,
    keys,
  };
}

/**
 * Detects React error #31 ("Objects are not valid as a React child (found: object with keys {...})")
 * in both development and minified production formats, returning targeted Engineer guidance
 * that lists the exact object keys (and exact candidate JSX line numbers when `targetFile` is given).
 */
export function buildReactChildObjectGuidance(
  errorText: string,
  targetFile?: { readonly path: string; readonly content: string },
): string | null {
  if (!errorText || !isReact31ErrorText(errorText)) return null;

  const rawKeys = extractReact31ObjectKeys(errorText);
  const candidateLinesBlock = (() => {
    if (!targetFile?.content) return '';
    const candidates = findJsxChildSimpleExpressions(targetFile.content).slice(0, 8);
    if (candidates.length === 0) return '';
    const list = candidates.map((c) => `line ${c.line}: \`{${c.expression}}\``).join(', ');
    return `CANDIDATE JSX EXPRESSIONS IN ${targetFile.path}: ${list}`;
  })();

  if (rawKeys && rawKeys.length > 0) {
    const keyList = rawKeys.join(', ');
    const fieldExamples = rawKeys.slice(0, 4).map((k) => `item.${k}`).join(' / ');
    return [
      `REACT ERROR #31 (Object rendered directly as JSX child):`,
      `An object with keys {${keyList}} was rendered directly inside JSX.`,
      `Do NOT render the object itself (e.g. \`{item}\`). Instead, render its primitive fields explicitly (e.g. \`${fieldExamples}\`, such as \`.title\` / \`.content\`) inside JSX elements.`,
      candidateLinesBlock,
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    `REACT ERROR #31 (Object rendered directly as JSX child):`,
    `A plain JS object was rendered directly inside JSX. Render its primitive fields explicitly (e.g. \`.title\`, \`.content\`, \`.name\`, \`.label\`) instead of rendering the object itself.`,
    candidateLinesBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

// ============================================================================
// Deterministic Auto-Stub for Hallucinated Helper Functions
// ============================================================================

const AUTO_STUB_SKIP_IDENTIFIERS = new Set([
  'React',
  'console',
  'window',
  'document',
  'Object',
  'Array',
  'Promise',
  'Error',
  'TypeError',
  'ReferenceError',
  'SyntaxError',
  'Date',
  'Math',
  'JSON',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'Number',
  'String',
  'Boolean',
  'Symbol',
  'BigInt',
  'RegExp',
  'URL',
  'URLSearchParams',
  'fetch',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'parseInt',
  'parseFloat',
  'isNaN',
  'isFinite',
  'encodeURIComponent',
  'decodeURIComponent',
  'require',
  'module',
  'exports',
  'process',
  'globalThis',
  'Infinity',
  'NaN',
  'undefined',
  'structuredClone',
  'atob',
  'btoa',
  'Intl',
  'Proxy',
  'Reflect',
]);

const STRING_PROTO_METHODS = new Set([
  'trim',
  'trimStart',
  'trimEnd',
  'split',
  'toLowerCase',
  'toUpperCase',
  'replace',
  'replaceAll',
  'slice',
  'substring',
  'includes',
  'startsWith',
  'endsWith',
  'length',
  'toString',
  'valueOf',
  'join',
  'match',
  'concat',
  'padStart',
  'padEnd',
  'charAt',
  'indexOf',
]);

export type HelperStubReturnShape =
  | { readonly kind: 'object'; readonly keys: readonly string[] }
  | { readonly kind: 'string' }
  | { readonly kind: 'null' };

export interface SynthesizeHelperStubResult {
  readonly ok: boolean;
  readonly utilsFilePath: string;
  readonly utilsContent: string;
  readonly offendingContent: string;
  readonly returnShape: HelperStubReturnShape;
  readonly stubCode: string;
  readonly addedImport: string | null;
  readonly utilsChanged: boolean;
  readonly offendingChanged: boolean;
}

/**
 * Returns true if `identifier` is called as a standalone function `identifier(...)`
 * (not a property method `.identifier(...)` and not inside a comment).
 */
export function isIdentifierCalledInSource(source: string, identifier: string): boolean {
  if (!source || !identifier || !/^[A-Za-z_$][\w$]*$/.test(identifier)) return false;
  if (AUTO_STUB_SKIP_IDENTIFIERS.has(identifier)) return false;
  const cleaned = stripCommentsForExportScan(source);
  const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const callRe = new RegExp(`(?<![.\\w$])${escaped}\\s*(?:<[^;\\n]*?>)?\\s*\\(`);
  return callRe.test(cleaned);
}

/**
 * Infers a conservative, type-safe return shape for a hallucinated helper `X(...)`
 * from how it is called in the offending file:
 * - `const { a, b } = X(...)` or `X(...).a` -> object `{ a: '', b: '' }`
 * - `className={...X(...)}` / template `${X(...)}` / `const x = X(...)` -> `''`
 * - JSX child `{X(...)}` -> `null`
 * - Default -> `''`
 */
export function inferHelperStubReturnShape(
  source: string,
  identifier: string,
): HelperStubReturnShape {
  const cleaned = stripCommentsForScan(source);
  const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // 1. Destructuring assignment: `const { a, b: alias, c = 'x' } = X(...)`
  const destructureKeys = new Set<string>();
  const destructureRe = new RegExp(
    `\\b(?:const|let|var)\\s*\\{([^}]+)\\}\\s*=\\s*${escaped}\\s*(?:<[^;\\n]*?>)?\\s*\\(`,
    'g',
  );
  let m: RegExpExecArray | null;
  while ((m = destructureRe.exec(cleaned)) !== null) {
    for (const rawPart of m[1].split(',')) {
      const part = rawPart.trim();
      if (!part || part.startsWith('...')) continue;
      const keyMatch = /^([A-Za-z_$][\w$]*)/.exec(part);
      if (keyMatch) destructureKeys.add(keyMatch[1]);
    }
  }

  // Also detect direct property access `X(...).prop` (excluding String prototype methods)
  const propAccessRe = new RegExp(
    `(?<![.\\w$])${escaped}\\s*(?:<[^;\\n]*?>)?\\s*\\([^;\\n)]*\\)\\s*\\.\\s*([A-Za-z_$][\\w$]*)`,
    'g',
  );
  while ((m = propAccessRe.exec(cleaned)) !== null) {
    if (!STRING_PROTO_METHODS.has(m[1])) {
      destructureKeys.add(m[1]);
    }
  }

  if (destructureKeys.size > 0) {
    return { kind: 'object', keys: [...destructureKeys] };
  }

  // 2. Used as className / template interpolation / scalar variable assignment -> string ''
  const classOrTemplateRe = new RegExp(
    `className\\s*=\\s*\\{[^}]*\\b${escaped}\\s*\\(|\\$\\{[^}]*\\b${escaped}\\s*\\(`,
  );
  if (classOrTemplateRe.test(cleaned)) {
    return { kind: 'string' };
  }
  const scalarAssignRe = new RegExp(
    `\\b(?:const|let|var)\\s+[A-Za-z_$][\\w$]*\\s*(?::[^=]+)?=\\s*${escaped}\\s*(?:<[^;\\n]*?>)?\\s*\\(`,
  );
  if (scalarAssignRe.test(cleaned)) {
    return { kind: 'string' };
  }

  // 3. JSX child position `>{X(...)}<` (not preceded by `=`) -> null
  const jsxCallRe = new RegExp(
    `>[\\s]*\\{\\s*${escaped}\\s*(?:<[^;\\n]*?>)?\\s*\\([^;\\n]*\\)\\s*\\}`,
  );
  if (jsxCallRe.test(cleaned)) {
    return { kind: 'null' };
  }

  return { kind: 'string' };
}

/**
 * Deterministically synthesizes a missing helper function `X(..._args: any[])` in
 * `src/lib/utils.ts` and prepends its import into the offending file.
 */
export function synthesizeMissingHelperStub(params: {
  readonly identifier: string;
  readonly offendingFilePath: string;
  readonly offendingFileContent: string;
  readonly utilsFilePath?: string;
  readonly utilsFileContent?: string;
}): SynthesizeHelperStubResult {
  const utilsFilePath = params.utilsFilePath ?? 'src/lib/utils.ts';
  const existingUtils = params.utilsFileContent ?? '';
  const returnShape = inferHelperStubReturnShape(params.offendingFileContent, params.identifier);

  if (
    !params.identifier ||
    !/^[A-Za-z_$][\w$]*$/.test(params.identifier) ||
    AUTO_STUB_SKIP_IDENTIFIERS.has(params.identifier) ||
    !isIdentifierCalledInSource(params.offendingFileContent, params.identifier)
  ) {
    return {
      ok: false,
      utilsFilePath,
      utilsContent: existingUtils,
      offendingContent: params.offendingFileContent,
      returnShape,
      stubCode: '',
      addedImport: null,
      utilsChanged: false,
      offendingChanged: false,
    };
  }

  const stubCode =
    returnShape.kind === 'object'
      ? [
          `export function ${params.identifier}(..._args: any[]): { ${returnShape.keys.map((k) => `${k}: string`).join('; ')} } {`,
          `  return { ${returnShape.keys.map((k) => `${k}: ''`).join(', ')} };`,
          `}`,
        ].join('\n')
      : returnShape.kind === 'null'
        ? [`export function ${params.identifier}(..._args: any[]): null {`, `  return null;`, `}`].join('\n')
        : [`export function ${params.identifier}(..._args: any[]): string {`, `  return '';`, `}`].join('\n');

  const alreadyExported =
    existingUtils.trim().length > 0 &&
    detectExportKindForIdentifier(utilsFilePath, existingUtils, params.identifier) !== null;

  const eol = existingUtils ? detectEol(existingUtils) : '\n';
  const utilsContent = alreadyExported
    ? existingUtils
    : existingUtils.trim().length > 0
      ? `${existingUtils.trimEnd()}${eol}${eol}${stubCode.replace(/\n/g, eol)}${eol}`
      : `${stubCode}${eol}`;
  const utilsChanged = utilsContent !== existingUtils;

  const isSameFile =
    normalizeFactoryPath(params.offendingFilePath) === normalizeFactoryPath(utilsFilePath);
  if (isSameFile) {
    return {
      ok: utilsChanged,
      utilsFilePath,
      utilsContent,
      offendingContent: utilsContent,
      returnShape,
      stubCode,
      addedImport: null,
      utilsChanged,
      offendingChanged: utilsChanged,
    };
  }

  const specifier = buildImportSpecifier(params.offendingFilePath, utilsFilePath);
  const importRes = prependMissingImports(params.offendingFileContent, [
    { identifier: params.identifier, specifier, kind: 'named' },
  ]);

  return {
    ok: utilsChanged || importRes.changed,
    utilsFilePath,
    utilsContent,
    offendingContent: importRes.content,
    returnShape,
    stubCode,
    addedImport: importRes.addedImports[0] ?? null,
    utilsChanged,
    offendingChanged: importRes.changed,
  };
}

// ============================================================================
// Structured Per-File / Per-Code / Per-Identifier Error Signature
// ============================================================================

export interface StructuredErrorEntry {
  readonly raw: string;
  readonly filePath: string | null;
  readonly code: string;
  readonly identifier: string | null;
  readonly priorityRank: number;
}

export interface StructuredErrorSignatureResult {
  readonly signature: string;
  readonly attributedFilePath: string;
  readonly code: string;
  readonly identifier: string | null;
  readonly prioritizedErrorText: string;
  readonly entries: readonly StructuredErrorEntry[];
}

function splitErrorTextIntoChunks(errorText: string): string[] {
  const chunks: string[] = [];
  const rawLines = normalizeEol(errorText).split('\n');
  let currentBlock: string[] = [];
  let inRuntimeConsoleSection = false;
  let runtimeConsoleLines: string[] = [];

  const flushBlock = () => {
    if (currentBlock.length === 0) return;
    const text = currentBlock.join('\n').trim();
    if (text) chunks.push(text);
    currentBlock = [];
  };

  const flushRuntimeConsoleSection = () => {
    if (!inRuntimeConsoleSection) return;
    inRuntimeConsoleSection = false;
    const joined = runtimeConsoleLines.join('\n').trim();
    runtimeConsoleLines = [];
    if (!joined) return;
    for (const part of joined.split(/\s+\|\s+/)) {
      const clean = part.trim();
      if (clean) chunks.push(clean);
    }
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushRuntimeConsoleSection();
      flushBlock();
      continue;
    }
    if (/^Runtime\/Console errors:\s*/i.test(trimmed)) {
      flushRuntimeConsoleSection();
      flushBlock();
      inRuntimeConsoleSection = true;
      const body = trimmed.replace(/^Runtime\/Console errors:\s*/i, '');
      if (body) runtimeConsoleLines.push(body);
      continue;
    }
    if (/^\[Runtime Verification Errors\]$/i.test(trimmed)) {
      flushRuntimeConsoleSection();
      flushBlock();
      continue;
    }
    if (inRuntimeConsoleSection) {
      const isCompilerDiag =
        /^[^\s(:]+(?:\(\d+,\d+\):\s*|:\d+:\d+\s*-\s*)error\s+(?:TS\d+|NEXT_RSC_\d+)/.test(trimmed);
      if (!isCompilerDiag) {
        runtimeConsoleLines.push(rawLine);
        continue;
      }
      flushRuntimeConsoleSection();
    }
    // Continuation stack frame lines belong to the current runtime error block
    if (/^(?:at\s+|The above error occurred in\b)/.test(trimmed) && currentBlock.length > 0) {
      currentBlock.push(rawLine);
      continue;
    }
    // Compiler / syntax diagnostic lines are standalone entries
    if (
      /^[^\s(:]+(?:\(\d+,\d+\):\s*|:\d+:\d+\s*-\s*)error\s+(?:TS\d+|NEXT_RSC_\d+)/.test(trimmed) ||
      /^(?:Uncaught\s+)?(?:ReferenceError|TypeError|SyntaxError|RangeError|Error):/.test(trimmed) ||
      /^Minified React error #\d+/.test(trimmed) ||
      /^Objects are not valid as a React child/.test(trimmed) ||
      /^Default export in\s+/.test(trimmed)
    ) {
      flushBlock();
      currentBlock.push(rawLine);
      continue;
    }
    if (currentBlock.length > 0) {
      currentBlock.push(rawLine);
    } else {
      chunks.push(trimmed);
    }
  }
  flushRuntimeConsoleSection();
  flushBlock();
  return chunks;
}

function parseSingleStructuredError(
  chunk: string,
  workspaceFiles: readonly { readonly path: string; readonly content: string }[],
  fileByNorm: ReadonlyMap<string, string>,
): StructuredErrorEntry {
  // 1. TS / NEXT_RSC compiler error
  const tsMatch =
    /([^\s(:]+)(?:\(\d+,\d+\):\s*|:\d+:\d+\s*-\s*)error\s+(TS\d+|NEXT_RSC_\d+):\s*(.+)/.exec(chunk);
  if (tsMatch) {
    const normPath = normalizeFactoryPath(tsMatch[1]);
    const filePath = fileByNorm.get(normPath) ?? normPath;
    const code = tsMatch[2];
    const msg = tsMatch[3];
    const idMatch =
      /(?:Cannot find name|Duplicate identifier|Property|Module)\s+['"`]?([A-Za-z_$][\w$./-]*)['"`]?/.exec(
        msg,
      );
    return {
      raw: chunk,
      filePath,
      code,
      identifier: idMatch ? idMatch[1] : msg.slice(0, 48).trim(),
      priorityRank: 1,
    };
  }

  // 2. ReferenceError: X is not defined
  const refMatch = /(?:Uncaught\s+)?ReferenceError:\s*([A-Za-z_$][\w$]*)\s+is not defined\b/.exec(
    chunk,
  );
  if (refMatch) {
    const resolved = resolveRuntimeErrorTargetFile(chunk, workspaceFiles);
    return {
      raw: chunk,
      filePath: resolved?.filePath ?? null,
      code: 'ReferenceError',
      identifier: refMatch[1],
      priorityRank: 1,
    };
  }

  // 3. React #31 object as child
  if (isReact31ErrorText(chunk)) {
    const keys = extractReact31ObjectKeys(chunk);
    const resolved = resolveRuntimeErrorTargetFile(chunk, workspaceFiles);
    return {
      raw: chunk,
      filePath: resolved?.filePath ?? null,
      code: 'REACT_31',
      identifier: keys ? [...keys].sort().join(',') : 'object',
      priorityRank: 2,
    };
  }

  // 4. SyntaxError
  if (/\bSyntaxError\b/.test(chunk)) {
    const resolved = resolveRuntimeErrorTargetFile(chunk, workspaceFiles);
    const dupId = /Identifier\s+['"`]([A-Za-z_$][\w$]*)['"`]/.exec(chunk);
    return {
      raw: chunk,
      filePath: resolved?.filePath ?? null,
      code: 'SyntaxError',
      identifier: dupId ? dupId[1] : chunk.slice(0, 48).replace(/\s+/g, ' ').trim(),
      priorityRank: 1,
    };
  }

  // 5. TypeError
  const typeErrMatch = /\bTypeError:\s*(.+)/.exec(chunk);
  if (typeErrMatch) {
    const resolved = resolveRuntimeErrorTargetFile(chunk, workspaceFiles);
    const propMatch =
      /reading\s+['"`]([A-Za-z_$][\w$]*)['"`]|([A-Za-z_$][\w$]*)\s+is not a function/.exec(
        typeErrMatch[1],
      );
    return {
      raw: chunk,
      filePath: resolved?.filePath ?? null,
      code: 'TypeError',
      identifier: propMatch ? (propMatch[1] ?? propMatch[2]) : typeErrMatch[1].slice(0, 48).trim(),
      priorityRank: 2,
    };
  }

  // 6. Missing default export
  const defMatch = /Default export in ([^\s]+?) is not a React component/.exec(chunk);
  if (defMatch) {
    const normPath = normalizeFactoryPath(defMatch[1]);
    return {
      raw: chunk,
      filePath: fileByNorm.get(normPath) ?? normPath,
      code: 'DEFAULT_EXPORT',
      identifier: null,
      priorityRank: 1,
    };
  }

  // 7. Generic fallback
  const resolved = resolveRuntimeErrorTargetFile(chunk, workspaceFiles);
  return {
    raw: chunk,
    filePath: resolved?.filePath ?? null,
    code: 'ERROR',
    identifier: chunk.replace(/\s+/g, ' ').trim().slice(0, 64),
    priorityRank: 3,
  };
}

/**
 * Builds a per-file, per-error-code/identifier signature for `same_error_escalate`,
 * prioritizing errors attributed to the current target file FIRST so an unrelated
 * persistent error (e.g. React #31 in `page.tsx`) does not mask target-file progress.
 */
export function buildStructuredErrorSignature(params: {
  readonly errorText: string;
  readonly targetFilePath: string;
  readonly workspaceFiles: readonly { readonly path: string; readonly content: string }[];
  readonly preferredTargetPath?: string;
}): StructuredErrorSignatureResult {
  const activeTarget = normalizeFactoryPath(params.preferredTargetPath ?? params.targetFilePath);
  const fileByNorm = new Map<string, string>();
  for (const f of params.workspaceFiles) {
    fileByNorm.set(normalizeFactoryPath(f.path), f.path);
  }
  const actualActiveTarget = fileByNorm.get(activeTarget) ?? params.preferredTargetPath ?? params.targetFilePath;

  const chunks = splitErrorTextIntoChunks(params.errorText);
  if (chunks.length === 0) {
    return {
      signature: `${actualActiveTarget}::UNKNOWN`,
      attributedFilePath: actualActiveTarget,
      code: 'UNKNOWN',
      identifier: null,
      prioritizedErrorText: params.errorText,
      entries: [],
    };
  }

  const parsed = chunks.map((c) => parseSingleStructuredError(c, params.workspaceFiles, fileByNorm));

  // Partition: (1) attributed to active target file, (2) attributed to another specific file, (3) unattributed
  const forActiveTarget: StructuredErrorEntry[] = [];
  const forOtherFiles: StructuredErrorEntry[] = [];
  const unattributed: StructuredErrorEntry[] = [];

  for (const entry of parsed) {
    if (entry.filePath && normalizeFactoryPath(entry.filePath) === activeTarget) {
      forActiveTarget.push(entry);
    } else if (entry.filePath) {
      forOtherFiles.push(entry);
    } else {
      unattributed.push(entry);
    }
  }

  const byRank = (a: StructuredErrorEntry, b: StructuredErrorEntry) => a.priorityRank - b.priorityRank;
  forActiveTarget.sort(byRank);
  forOtherFiles.sort(byRank);
  unattributed.sort(byRank);

  const ordered = [...forActiveTarget, ...forOtherFiles, ...unattributed];
  const primary = ordered[0];
  const attributedFilePath = primary.filePath ?? actualActiveTarget;
  const signature = `${normalizeFactoryPath(attributedFilePath)}::${primary.code}${
    primary.identifier ? `:${primary.identifier}` : ''
  }`;

  return {
    signature,
    attributedFilePath,
    code: primary.code,
    identifier: primary.identifier,
    prioritizedErrorText: ordered.map((e) => e.raw).join('\n'),
    entries: ordered,
  };
}

// ============================================================================
// Graceful Degradation Classifier (TS passed, runtime-preview-only failure)
// ============================================================================

/**
 * Returns true ONLY when TypeScript / AST / test checks passed with 0 errors and
 * the only remaining failure is a runtime-preview error.
 * Keeps hard pause for all TS, syntax, RSC, and unit-test failures.
 */
export function isRuntimePreviewOnlyFailure(
  verifyRes:
    | {
        readonly verified: boolean;
        readonly status: string;
        readonly syntaxErrorFiles: readonly string[];
        readonly stderr: string;
        readonly digest?: { readonly digest: string };
        readonly runtimeCheck?: { readonly ok: boolean };
        readonly commandExitCode?: number | null;
      }
    | undefined,
): boolean {
  if (!verifyRes) return false;
  if (verifyRes.verified || verifyRes.status === 'error' || verifyRes.status === 'ast_only') {
    return false;
  }
  if (verifyRes.syntaxErrorFiles.length > 0) return false;
  if (!verifyRes.runtimeCheck || verifyRes.runtimeCheck.ok) return false;

  if (verifyRes.commandExitCode !== undefined && verifyRes.commandExitCode !== 0) {
    return false;
  }

  // Strip the `[Runtime Verification Errors]` block appended by verifyProject and ensure
  // no TS / NEXT_RSC / SyntaxError / Vitest failures exist in the remaining compiler output.
  const runtimeMarkerIdx = verifyRes.stderr.indexOf('[Runtime Verification Errors]');
  const compilerStderr =
    runtimeMarkerIdx >= 0 ? verifyRes.stderr.slice(0, runtimeMarkerIdx) : verifyRes.stderr;

  if (
    /\berror\s+TS\d+\b/.test(compilerStderr) ||
    /\bTS\d{4}:/.test(compilerStderr) ||
    /\bNEXT_RSC_\d+\b/.test(compilerStderr) ||
    /\bSyntaxError\b/.test(compilerStderr) ||
    /\bFACTORY_JSON_ENVELOPE\b/.test(compilerStderr) ||
    /^\s*FAIL\s+/m.test(compilerStderr)
  ) {
    return false;
  }

  const digestText = verifyRes.digest?.digest ?? '';
  if (
    /\berror\s+TS\d+\b/.test(digestText) ||
    /\bTS\d{4}:/.test(digestText) ||
    /\bNEXT_RSC_\d+\b/.test(digestText) ||
    /\bFACTORY_JSON_ENVELOPE\b/.test(digestText)
  ) {
    return false;
  }

  return true;
}

const STANDALONE_FILE_HEADER_RE =
  /^[ \t]*(?:\/\/|\/\*+)\s*(?:file\s*:\s*)?(?:\.?\/)?((?:src|app|components|lib|pages)\/[A-Za-z0-9_./-]+\.(?:tsx?|jsx?|css|scss|json|mjs|cjs))(?:\s*\*\/)?[ \t]*$/i;

const OPENING_FENCE_RE = /^[ \t]*```([^\r\n]*)$/;
const CLOSING_FENCE_RE = /^[ \t]*```[ \t]*$/;

export interface SingleFileStreamStopResult {
  readonly shouldStop: boolean;
  readonly truncated: string;
  readonly reason?: 'fenced_block_closed' | 'next_file_header';
}

/**
 * Inspects accumulated streaming output for a single-file Engineer coding turn
 * and signals early stop as soon as:
 *   1. The target file's fenced code block closes, OR
 *   2. A standalone file-header comment for a DIFFERENT file (e.g. `// src/components/Other.tsx`) begins.
 *
 * Only inspects newline-terminated lines so partial tokens are never misclassified.
 */
export function detectSingleFileStreamStop(
  accumulated: string,
  targetFilePath: string,
): SingleFileStreamStopResult {
  const normalizedTarget = normalizeFactoryPath(targetFilePath).toLowerCase();
  if (normalizedTarget.endsWith('.md') || normalizedTarget.endsWith('.mdx')) {
    return { shouldStop: false, truncated: accumulated };
  }

  let inFence = false;
  let fenceLineCount = 0;
  let fenceBodyChars = 0;
  let unfencedCodeLines = 0;
  let unfencedCodeChars = 0;
  const trimmedStart = accumulated.trimStart();
  const looksLikeBareJson = trimmedStart.startsWith('{');

  let pos = 0;
  while (pos < accumulated.length) {
    const nlIdx = accumulated.indexOf('\n', pos);
    if (nlIdx === -1) break; // Wait until line is complete

    const rawLine = accumulated.slice(pos, nlIdx);
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const lineEnd = nlIdx + 1;

    if (!inFence) {
      if (OPENING_FENCE_RE.test(line)) {
        inFence = true;
        fenceLineCount = 0;
        fenceBodyChars = 0;
      } else if (!looksLikeBareJson) {
        const trimmed = line.trim();
        if (unfencedCodeLines >= 3 && unfencedCodeChars >= 40) {
          const headerMatch = STANDALONE_FILE_HEADER_RE.exec(line);
          if (headerMatch) {
            const headerPath = normalizeFactoryPath(headerMatch[1]).toLowerCase();
            if (headerPath !== normalizedTarget) {
              return {
                shouldStop: true,
                truncated: accumulated.slice(0, pos).trimEnd() + '\n',
                reason: 'next_file_header',
              };
            }
          }
        }
        if (trimmed.length > 0) {
          unfencedCodeLines++;
          unfencedCodeChars += trimmed.length;
        }
      }
    } else {
      if (CLOSING_FENCE_RE.test(line)) {
        if (fenceBodyChars >= 16) {
          return {
            shouldStop: true,
            truncated: accumulated.slice(0, lineEnd),
            reason: 'fenced_block_closed',
          };
        }
        inFence = false;
        fenceLineCount = 0;
        fenceBodyChars = 0;
        pos = lineEnd;
        continue;
      }

      if (fenceLineCount >= 2 && fenceBodyChars >= 20) {
        const headerMatch = STANDALONE_FILE_HEADER_RE.exec(line);
        if (headerMatch) {
          const headerPath = normalizeFactoryPath(headerMatch[1]).toLowerCase();
          if (headerPath !== normalizedTarget) {
            return {
              shouldStop: true,
              truncated: accumulated.slice(0, pos).trimEnd() + '\n```\n',
              reason: 'next_file_header',
            };
          }
        }
      }

      fenceLineCount++;
      fenceBodyChars += line.trim().length;
    }

    pos = lineEnd;
  }

  return { shouldStop: false, truncated: accumulated };
}

/**
 * Truncates extracted source code to the target file only if the model appended
 * another file separated by a standalone `// src/...` header comment.
 */
export function truncateCodeToTargetFile(code: string, targetFilePath: string): string {
  const normalizedTarget = normalizeFactoryPath(targetFilePath).toLowerCase();
  if (normalizedTarget.endsWith('.md') || normalizedTarget.endsWith('.mdx')) {
    return code;
  }

  const eol = detectEol(code);
  const lines = normalizeEol(code).split('\n');
  let nonEmptySeen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (nonEmptySeen >= 2) {
      const headerMatch = STANDALONE_FILE_HEADER_RE.exec(line);
      if (headerMatch) {
        const headerPath = normalizeFactoryPath(headerMatch[1]).toLowerCase();
        if (headerPath !== normalizedTarget) {
          return lines.slice(0, i).join(eol).trimEnd() + eol;
        }
      }
    }
    if (line.trim().length > 0) {
      nonEmptySeen++;
    }
  }

  return code;
}
