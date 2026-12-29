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

/**
 * Strips leading `N|` line-number prefixes (as emitted by `formatWithLineNumbers`)
 * when at least 60% of non-empty lines carry them. Leaves normal code untouched.
 */
export function stripLineNumberPrefixes(text: string): string {
  const lines = normalizeEol(text).split('\n');
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return text;
  const prefixedCount = nonEmpty.filter((l) => LINE_NUMBER_PREFIX_RE.test(l)).length;
  if (prefixedCount / nonEmpty.length < 0.6) return text;
  const eol = detectEol(text);
  return lines.map((l) => l.replace(LINE_NUMBER_PREFIX_RE, '')).join(eol);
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
