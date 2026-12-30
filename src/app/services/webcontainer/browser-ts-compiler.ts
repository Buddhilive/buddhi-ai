import type { WebContainerWasmKernelLike } from './webcontainer-wasm-bridge';

const textDecoder = new TextDecoder();

export interface BrowserTypecheckDiagnostic {
  readonly file: string;
  readonly line: number;
  readonly code: string;
  readonly message: string;
}

export interface BrowserTypecheckResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly diagnostics: readonly BrowserTypecheckDiagnostic[];
  readonly checkedFiles: number;
}

const CLIENT_HOOK_RE =
  /\b(useState|useEffect|useRef|useReducer|useContext|useCallback|useMemo|useActionState|useTransition|useOptimistic|useId)\s*\(/;

const NEXT_NAV_CLIENT_HOOK_RE =
  /\b(useRouter|usePathname|useSearchParams|useParams|useSelectedLayoutSegment|useSelectedLayoutSegments)\s*\(/;

const JSX_EVENT_HANDLER_RE =
  /\bon(?:Click|Change|Submit|Input|KeyDown|KeyUp|KeyPress|Focus|Blur|MouseDown|MouseUp|MouseEnter|MouseLeave|TouchStart|TouchEnd|PointerDown|PointerUp|DoubleClick|DragStart|DragOver|Drop)\s*=\s*\{/;

const REGEX_PRECEDE_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'new',
  'yield',
  'await',
  'else',
  'do',
]);

const IMPORT_STMT_RE =
  /^[ \t]*(?:import\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?|export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+)(['"])([^'"\n]+)\1/gm;

/**
 * Returns a same-length copy of `source` with comments, string/template literal bodies
 * (outside `${...}`), and regex literal bodies replaced with spaces so regex-based
 * statement scanners never match prose inside comments, strings, or JSON values.
 */
function maskNonCode(source: string, isJsx = false): string {
  const chars = source.split('');
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let inRegex = false;
  let inRegexCharClass = false;
  let escaped = false;
  const braceStack: boolean[] = [];

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1] ?? '';

    if (ch === '\n') {
      inLineComment = false;
      inSingle = false;
      inDouble = false;
      inRegex = false;
      inRegexCharClass = false;
      escaped = false;
      continue;
    }

    if (inLineComment) {
      chars[i] = ' ';
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        inBlockComment = false;
        i++;
      } else {
        chars[i] = ' ';
      }
      continue;
    }
    if (inRegex) {
      chars[i] = ' ';
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '[') inRegexCharClass = true;
      else if (ch === ']') inRegexCharClass = false;
      else if (ch === '/' && !inRegexCharClass) inRegex = false;
      continue;
    }
    if (inSingle) {
      if (escaped) {
        chars[i] = ' ';
        escaped = false;
      } else if (ch === '\\') {
        chars[i] = ' ';
        escaped = true;
      } else if (ch === "'") {
        inSingle = false;
      } else {
        chars[i] = ' ';
      }
      continue;
    }
    if (inDouble) {
      if (escaped) {
        chars[i] = ' ';
        escaped = false;
      } else if (ch === '\\') {
        chars[i] = ' ';
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      } else {
        chars[i] = ' ';
      }
      continue;
    }
    if (inTemplate) {
      if (escaped) {
        chars[i] = ' ';
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        chars[i] = ' ';
        escaped = true;
        continue;
      }
      if (ch === '$' && next === '{') {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        inTemplate = false;
        braceStack.push(true);
        i++;
        continue;
      }
      if (ch === '`') {
        inTemplate = false;
        continue;
      }
      chars[i] = ' ';
      continue;
    }

    if (ch === '/' && next === '/') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '/' && canStartRegexLiteral(source, i, isJsx)) {
      chars[i] = ' ';
      inRegex = true;
      inRegexCharClass = false;
      continue;
    }
    if (ch === "'") {
      const prev = i > 0 ? source[i - 1] : '';
      if (isJsx && /[A-Za-z0-9]/.test(prev)) {
        continue;
      }
      if (hasClosingQuoteOnLine(source, i, "'")) {
        inSingle = true;
      }
      continue;
    }
    if (ch === '"') {
      if (hasClosingQuoteOnLine(source, i, '"')) {
        inDouble = true;
      }
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }
    if (ch === '{') {
      braceStack.push(false);
    } else if (ch === '}') {
      const wasTemplateExpr = braceStack.pop();
      if (wasTemplateExpr) inTemplate = true;
    }
  }

  return chars.join('');
}

function isCorruptedToolEnvelope(source: string): boolean {
  const trimmed = source.trim();
  if (!trimmed.startsWith('{')) return false;
  return (
    /"action"\s*:\s*"(?:patch_file|write_file|load_skill|inspect_ast)"/.test(trimmed) ||
    (/"path"\s*:/.test(trimmed) && /"search"\s*:/.test(trimmed) && /"replace"\s*:/.test(trimmed))
  );
}

/** Built-in TS primitive/global type names frequently hallucinated as npm packages by SLMs. */
const INVALID_PRIMITIVE_PACKAGE_IMPORTS = new Set([
  'number',
  'string',
  'boolean',
  'object',
  'symbol',
  'bigint',
  'any',
  'unknown',
  'never',
  'void',
  'null',
  'undefined',
  'array',
  'date',
  'promise',
  'record',
  'map',
  'set',
  'error',
  'function',
]);

/** Common framework/runtime packages allowed even without an explicit package.json entry. */
const ALLOWED_BUILTIN_PACKAGES = new Set([
  'react',
  'react-dom',
  'next',
  'vitest',
  'lucide-react',
  '@testing-library/react',
  '@testing-library/jest-dom',
  '@testing-library/user-event',
  'zod',
  'clsx',
  'tailwind-merge',
  'class-variance-authority',
]);

function getPackageRootName(specifier: string): string {
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return specifier.split('/')[0];
}

function normalizeVfsPath(p: string): string {
  return p.replaceAll('\\', '/').replace(/^\/+/, '').replace(/^workspace\//, '');
}

function resolveImportTarget(fromFile: string, specifier: string): string | null {
  if (specifier.startsWith('@/')) {
    return `src/${specifier.slice(2)}`;
  }
  if (!specifier.startsWith('.')) {
    return null; // external package
  }
  const dirParts = fromFile.includes('/') ? fromFile.split('/').slice(0, -1) : [];
  for (const part of specifier.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') dirParts.pop();
    else dirParts.push(part);
  }
  return dirParts.join('/');
}

function existsResolvedModule(vfsFiles: ReadonlySet<string>, basePath: string): boolean {
  if (vfsFiles.has(basePath)) return true;
  const withoutJs = basePath.replace(/\.(?:m?js|cjs)$/i, '');
  const candidates = [
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.js`,
    `${basePath}.jsx`,
    `${basePath}.mjs`,
    `${basePath}.json`,
    `${basePath}.css`,
    `${basePath}/index.ts`,
    `${basePath}/index.tsx`,
    `${basePath}/index.js`,
    `${basePath}/index.jsx`,
    `${withoutJs}.ts`,
    `${withoutJs}.tsx`,
  ];
  return candidates.some((c) => vfsFiles.has(c));
}

function hasUseClientDirective(source: string): boolean {
  let i = 0;
  if (source.charCodeAt(0) === 0xfeff) i = 1;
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
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    break;
  }
  const rest = source.slice(i);
  return /^['"]use client['"]\s*(?:;|\r?\n|$)/.test(rest);
}

function hasClosingQuoteOnLine(source: string, startIdx: number, quote: string): boolean {
  let escaped = false;
  for (let j = startIdx + 1; j < source.length; j++) {
    const c = source[j];
    if (c === '\n') return false;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (c === '\\') {
      escaped = true;
      continue;
    }
    if (c === quote) return true;
  }
  return false;
}

function canStartRegexLiteral(source: string, slashIdx: number, isJsx = false): boolean {
  let j = slashIdx - 1;
  while (j >= 0 && (source[j] === ' ' || source[j] === '\t' || source[j] === '\r' || source[j] === '\n')) {
    j--;
  }
  if (j < 0) return true;
  const prev = source[j];
  // In JSX files, `</` (closing tag) and `/>` (self-closing tag) never start a regex literal.
  if (isJsx && (prev === '<' || source[slashIdx + 1] === '>')) return false;
  if ('([{:;,=!&|?+-*%~^<>'.includes(prev)) return true;
  if (/[A-Za-z0-9_$]/.test(prev)) {
    let k = j;
    while (k >= 0 && /[A-Za-z0-9_$]/.test(source[k])) k--;
    const word = source.slice(k + 1, j + 1);
    return REGEX_PRECEDE_KEYWORDS.has(word);
  }
  return false;
}

function checkBalancedDelimiters(
  source: string,
  isJsx = false,
): { line: number; message: string } | null {
  const stack: Array<{ ch: string; line: number; isTemplateExpr?: boolean }> = [];
  let line = 1;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let inRegex = false;
  let inRegexCharClass = false;
  let escaped = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1] ?? '';

    if (ch === '\n') {
      line++;
      inLineComment = false;
      inSingle = false;
      inDouble = false;
      inRegex = false;
      inRegexCharClass = false;
      escaped = false;
      continue;
    }
    if (inLineComment) continue;
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inRegex) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '[') inRegexCharClass = true;
      else if (ch === ']') inRegexCharClass = false;
      else if (ch === '/' && !inRegexCharClass) inRegex = false;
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
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '$' && next === '{') {
        inTemplate = false;
        stack.push({ ch: '{', line, isTemplateExpr: true });
        i++;
        continue;
      }
      if (ch === '`') {
        inTemplate = false;
      }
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
    if (ch === '/' && canStartRegexLiteral(source, i, isJsx)) {
      inRegex = true;
      inRegexCharClass = false;
      continue;
    }
    if (ch === "'") {
      const prev = i > 0 ? source[i - 1] : '';
      // In JSX text, apostrophes/contractions like `Don't`, `Chef's`, `users'` are plain text.
      if (isJsx && /[A-Za-z0-9]/.test(prev)) {
        continue;
      }
      if (hasClosingQuoteOnLine(source, i, "'")) {
        inSingle = true;
      }
      continue;
    }
    if (ch === '"') {
      if (hasClosingQuoteOnLine(source, i, '"')) {
        inDouble = true;
      }
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }

    if (ch === '{' || ch === '(' || ch === '[') {
      stack.push({ ch, line });
    } else if (ch === '}' || ch === ')' || ch === ']') {
      const expected = ch === '}' ? '{' : ch === ')' ? '(' : '[';
      const top = stack.pop();
      if (!top || top.ch !== expected) {
        return { line, message: `Unexpected closing '${ch}'` };
      }
      if (ch === '}' && top.isTemplateExpr) {
        inTemplate = true;
      }
    }
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    return { line: unclosed.line, message: `Unclosed '${unclosed.ch}'` };
  }
  return null;
}

const BUILTIN_JSX_VALUE_GLOBALS = new Set(['React']);

const JS_TS_KEYWORDS = new Set([
  'abstract',
  'any',
  'as',
  'assert',
  'asserts',
  'async',
  'await',
  'bigint',
  'boolean',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'constructor',
  'continue',
  'debugger',
  'declare',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'from',
  'function',
  'get',
  'if',
  'implements',
  'import',
  'in',
  'infer',
  'instanceof',
  'interface',
  'is',
  'keyof',
  'let',
  'module',
  'namespace',
  'never',
  'new',
  'null',
  'number',
  'object',
  'of',
  'override',
  'package',
  'private',
  'protected',
  'public',
  'readonly',
  'require',
  'return',
  'satisfies',
  'set',
  'static',
  'string',
  'super',
  'switch',
  'symbol',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'unique',
  'unknown',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

const EXPRESSION_PRECEDE_KEYWORDS = new Set([
  'return',
  'await',
  'throw',
  'new',
  'typeof',
  'void',
  'delete',
  'yield',
  'case',
  'else',
  'in',
  'of',
  'export',
  'default',
  'const',
  'let',
  'var',
  'do',
]);

const KNOWN_RUNTIME_GLOBALS = new Set([
  // JavaScript built-ins
  'AggregateError',
  'Array',
  'ArrayBuffer',
  'Atomics',
  'BigInt',
  'BigInt64Array',
  'BigUint64Array',
  'Boolean',
  'DataView',
  'Date',
  'Error',
  'EvalError',
  'FinalizationRegistry',
  'Float32Array',
  'Float64Array',
  'Function',
  'Infinity',
  'Int16Array',
  'Int32Array',
  'Int8Array',
  'Intl',
  'JSON',
  'Map',
  'Math',
  'NaN',
  'Number',
  'Object',
  'Promise',
  'Proxy',
  'RangeError',
  'ReferenceError',
  'Reflect',
  'RegExp',
  'Set',
  'SharedArrayBuffer',
  'String',
  'Symbol',
  'SyntaxError',
  'TypeError',
  'URIError',
  'Uint16Array',
  'Uint32Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'WeakMap',
  'WeakRef',
  'WeakSet',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'escape',
  'eval',
  'globalThis',
  'isFinite',
  'isNaN',
  'parseFloat',
  'parseInt',
  'undefined',
  'unescape',
  // Web / Browser / DOM / Fetch / WebAPI globals
  'AbortController',
  'AbortSignal',
  'Audio',
  'Blob',
  'BroadcastChannel',
  'Crypto',
  'CustomEvent',
  'DOMParser',
  'Document',
  'Element',
  'Event',
  'EventTarget',
  'File',
  'FileReader',
  'FormData',
  'HTMLElement',
  'Headers',
  'Image',
  'IntersectionObserver',
  'MessageChannel',
  'MessagePort',
  'MutationObserver',
  'Node',
  'Option',
  'PerformanceObserver',
  'ReadableStream',
  'Request',
  'ResizeObserver',
  'Response',
  'SVGElement',
  'SubtleCrypto',
  'TextDecoder',
  'TextEncoder',
  'TransformStream',
  'URL',
  'URLSearchParams',
  'WebAssembly',
  'WebSocket',
  'Window',
  'Worker',
  'WritableStream',
  'XMLHttpRequest',
  'XMLSerializer',
  'alert',
  'atob',
  'btoa',
  'caches',
  'cancelAnimationFrame',
  'cancelIdleCallback',
  'clearImmediate',
  'clearInterval',
  'clearTimeout',
  'close',
  'confirm',
  'console',
  'crypto',
  'document',
  'fetch',
  'getComputedStyle',
  'history',
  'indexedDB',
  'localStorage',
  'location',
  'matchMedia',
  'navigator',
  'open',
  'performance',
  'print',
  'prompt',
  'queueMicrotask',
  'requestAnimationFrame',
  'requestIdleCallback',
  'scrollBy',
  'scrollTo',
  'self',
  'sessionStorage',
  'setImmediate',
  'setInterval',
  'setTimeout',
  'structuredClone',
  'window',
  // Node / Module / TS / React / Test globals
  'Buffer',
  'JSX',
  'NodeJS',
  'React',
  '__dirname',
  '__filename',
  'afterAll',
  'afterEach',
  'beforeAll',
  'beforeEach',
  'describe',
  'expect',
  'exports',
  'global',
  'it',
  'jest',
  'module',
  'process',
  'require',
  'suite',
  'test',
  'vi',
]);

function collectDestructuredIdentifiers(body: string, out: Set<string>): void {
  let depth = 0;
  let tokenStart = 0;
  const parts: string[] = [];
  for (let i = 0; i <= body.length; i++) {
    const ch = body[i] ?? ',';
    if (ch === '{' || ch === '[' || ch === '(') depth++;
    else if (ch === '}' || ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(body.slice(tokenStart, i));
      tokenStart = i + 1;
    }
  }
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    // Strip default value assignment `= ...` at depth 0
    let eqIdx = -1;
    let d = 0;
    for (let i = 0; i < part.length; i++) {
      const ch = part[i];
      if (ch === '{' || ch === '[' || ch === '(') d++;
      else if (ch === '}' || ch === ']' || ch === ')') d = Math.max(0, d - 1);
      else if (ch === '=' && d === 0) {
        eqIdx = i;
        break;
      }
    }
    const lhs = (eqIdx >= 0 ? part.slice(0, eqIdx) : part).trim().replace(/^\.\.\./, '').trim();
    if (!lhs) continue;
    const colonIdx = lhs.indexOf(':');
    if (colonIdx >= 0) {
      const rhs = lhs.slice(colonIdx + 1).trim();
      if (rhs.startsWith('{') && rhs.endsWith('}')) {
        collectDestructuredIdentifiers(rhs.slice(1, -1), out);
      } else if (rhs.startsWith('[') && rhs.endsWith(']')) {
        collectDestructuredIdentifiers(rhs.slice(1, -1), out);
      } else {
        const id = /^([A-Za-z_$][\w$]*)/.exec(rhs);
        if (id) out.add(id[1]);
      }
    } else if (lhs.startsWith('{') && lhs.endsWith('}')) {
      collectDestructuredIdentifiers(lhs.slice(1, -1), out);
    } else if (lhs.startsWith('[') && lhs.endsWith(']')) {
      collectDestructuredIdentifiers(lhs.slice(1, -1), out);
    } else {
      const id = /^([A-Za-z_$][\w$]*)/.exec(lhs);
      if (id) out.add(id[1]);
    }
  }
}

function extractBalancedRange(
  source: string,
  openIdx: number,
  openCh: string,
  closeCh: string,
): { readonly inner: string; readonly endIdx: number } | null {
  if (source[openIdx] !== openCh) return null;
  let depth = 0;
  for (let i = openIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) {
        return { inner: source.slice(openIdx + 1, i), endIdx: i };
      }
    }
  }
  return null;
}

function collectParamListIdentifiers(paramList: string, out: Set<string>): void {
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  let angle = 0;
  let start = 0;
  const parts: string[] = [];

  for (let i = 0; i <= paramList.length; i++) {
    const ch = paramList[i] ?? ',';
    if (ch === '{') brace++;
    else if (ch === '}') brace = Math.max(0, brace - 1);
    else if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === '<') angle++;
    else if (ch === '>' && paramList[i - 1] !== '=') angle = Math.max(0, angle - 1);
    else if (ch === ',' && brace === 0 && paren === 0 && bracket === 0 && angle === 0) {
      parts.push(paramList.slice(start, i));
      start = i + 1;
    }
  }

  for (const raw of parts) {
    const trimmed = raw.trim().replace(/^\.\.\./, '').trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('{')) {
      const range = extractBalancedRange(trimmed, 0, '{', '}');
      if (range) collectDestructuredIdentifiers(range.inner, out);
    } else if (trimmed.startsWith('[')) {
      const range = extractBalancedRange(trimmed, 0, '[', ']');
      if (range) collectDestructuredIdentifiers(range.inner, out);
    } else {
      const id = /^([A-Za-z_$][\w$]*)/.exec(trimmed);
      if (id) out.add(id[1]);
    }
  }
}

/**
 * Collects all runtime value identifiers in scope within a TSX/JSX file
 * (non-type imports, local declarations, destructured bindings, and function parameters).
 */
function collectInScopeJsxValueNames(maskedContent: string): Set<string> {
  const names = new Set<string>(BUILTIN_JSX_VALUE_GLOBALS);
  const src = maskedContent.charCodeAt(0) === 0xfeff ? maskedContent.slice(1) : maskedContent;

  // 1. Non-type imports
  const importClauseRe = /^[ \t]*import\s+(type\s+)?([^;'"]+?)\s+from\s+['"]/gm;
  let m: RegExpExecArray | null;
  while ((m = importClauseRe.exec(src)) !== null) {
    if (m[1]) continue; // `import type ...` does not bind runtime JSX values
    const clause = m[2].trim();
    const nsMatch = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(clause);
    if (nsMatch) {
      names.add(nsMatch[1]);
      continue;
    }
    const defAndNamed = /^([A-Za-z_$][\w$]*)\s*,\s*\{([\s\S]*)\}$/.exec(clause);
    const namedOnly = /^\{([\s\S]*)\}$/.exec(clause);
    const defOnly = /^([A-Za-z_$][\w$]*)$/.exec(clause);
    let namedBody: string | null = null;
    if (defAndNamed) {
      names.add(defAndNamed[1]);
      namedBody = defAndNamed[2];
    } else if (namedOnly) {
      namedBody = namedOnly[1];
    } else if (defOnly) {
      names.add(defOnly[1]);
    }
    if (namedBody !== null) {
      for (const rawPart of namedBody.split(',')) {
        const part = rawPart.trim();
        if (!part || /^type\s+/.test(part)) continue;
        const specMatch = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);
        if (specMatch) {
          names.add(specMatch[2] ?? specMatch[1]);
        }
      }
    }
  }

  // 2. Local value declarations (top-level and nested)
  const declRe = /(?:^|[^\w$.])(?:function|class|const|let|var|enum)\s+([A-Za-z_$][\w$]*)\b/g;
  while ((m = declRe.exec(src)) !== null) {
    names.add(m[1]);
  }

  // 3. Destructured variable declarations (balanced for nested `{ ui: { Header }, Footer }` / `[Comp]`)
  const destructStartRe = /(?:^|[^\w$.])(?:const|let|var)\s*([{\[])/g;
  while ((m = destructStartRe.exec(src)) !== null) {
    const openCh = m[1];
    const closeCh = openCh === '{' ? '}' : ']';
    const openIdx = m.index + m[0].length - 1;
    const range = extractBalancedRange(src, openIdx, openCh, closeCh);
    if (range) {
      collectDestructuredIdentifiers(range.inner, names);
    }
  }

  // 4. Named/anonymous `function` parameter lists (balanced to handle nested callback types)
  const fnHeadRe = /(?:^|[^\w$.])function\s*(?:[A-Za-z_$][\w$]*)?\s*(?:<[^>{;]*>)?\s*\(/g;
  while ((m = fnHeadRe.exec(src)) !== null) {
    const openIdx = m.index + m[0].length - 1;
    const range = extractBalancedRange(src, openIdx, '(', ')');
    if (range) {
      collectParamListIdentifiers(range.inner, names);
    }
  }

  // 5. Parenthesized arrow function parameter lists `(...) =>` (balanced for nested callback types)
  for (let i = 0; i < src.length; i++) {
    if (src[i] !== '(') continue;
    const range = extractBalancedRange(src, i, '(', ')');
    if (!range) continue;
    const afterParen = src.slice(range.endIdx + 1, range.endIdx + 160);
    if (/^\s*(?::[^={;]+?)?=>/.test(afterParen)) {
      collectParamListIdentifiers(range.inner, names);
    }
  }

  // 6. Single-identifier paren-less arrow parameters (`Comp => <Comp />`)
  const singleArrowRe = /(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=>/g;
  while ((m = singleArrowRe.exec(src)) !== null) {
    names.add(m[1]);
  }

  // 7. Catch clause parameters (`catch (err)`)
  const catchParamRe = /\bcatch\s*\(\s*([A-Za-z_$][\w$]*)/g;
  while ((m = catchParamRe.exec(src)) !== null) {
    names.add(m[1]);
  }

  // 8. Class / object method parameter lists (`myMethod(a, b) {`)
  const methodHeadRe = /(?:^|[\n;{,]\s*)(?:(?:public|private|protected|static|readonly|override|async|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>{;\n]*>)?\s*\(/g;
  while ((m = methodHeadRe.exec(src)) !== null) {
    const methodName = m[1];
    if (JS_TS_KEYWORDS.has(methodName) && methodName !== 'constructor') continue;
    const openIdx = m.index + m[0].length - 1;
    const range = extractBalancedRange(src, openIdx, '(', ')');
    if (!range) continue;
    const afterParen = src.slice(range.endIdx + 1, range.endIdx + 160);
    if (/^\s*(?::[^{;=\n]+?)?\{/.test(afterParen)) {
      collectParamListIdentifiers(range.inner, names);
    }
  }

  return names;
}

/**
 * Collects character ranges `[start, end]` of top-level / nested `interface ... { ... }`
 * and `type ... = { ... }` bodies so type-level method signatures are never misread as calls.
 */
function collectTypeDeclarationRanges(maskedContent: string): Array<readonly [number, number]> {
  const ranges: Array<readonly [number, number]> = [];
  const ifaceRe = /(?:^|[^\w$.])(?:interface|type)\s+[A-Za-z_$][\w$]*[^{;=]*?(?:=\s*)?\{/g;
  let m: RegExpExecArray | null;
  while ((m = ifaceRe.exec(maskedContent)) !== null) {
    const openIdx = m.index + m[0].length - 1;
    const range = extractBalancedRange(maskedContent, openIdx, '{', '}');
    if (range) {
      ranges.push([openIdx, range.endIdx]);
    }
  }
  return ranges;
}

function isInsideRanges(idx: number, ranges: readonly (readonly [number, number])[]): boolean {
  for (const [start, end] of ranges) {
    if (idx >= start && idx <= end) return true;
  }
  return false;
}

function getPreviousTokenInfo(
  source: string,
  identStartIdx: number,
): { readonly prevChar: string; readonly prevWord: string | null } {
  let j = identStartIdx - 1;
  while (j >= 0 && (source[j] === ' ' || source[j] === '\t' || source[j] === '\r' || source[j] === '\n')) {
    j--;
  }
  if (j < 0) return { prevChar: '', prevWord: null };
  const prevChar = source[j];
  if (/[A-Za-z0-9_$]/.test(prevChar)) {
    let k = j;
    while (k >= 0 && /[A-Za-z0-9_$]/.test(source[k])) k--;
    return { prevChar, prevWord: source.slice(k + 1, j + 1) };
  }
  return { prevChar, prevWord: null };
}

/**
 * Conservative undefined-identifier detector for bare call expressions `foo(...)`
 * and `new Foo(...)` in TS/TSX files. Emits TS2304 when an identifier is not
 * declared, imported, a local parameter/binding, or a known JS/Web/Node/React/Test global.
 */
function findUndefinedIdentifierCallDiagnostics(
  filePath: string,
  content: string,
  maskedContent: string,
  isJsxFile: boolean,
  alreadyReported: Set<string>,
): BrowserTypecheckDiagnostic[] {
  const inScope = collectInScopeJsxValueNames(maskedContent);
  const typeRanges = collectTypeDeclarationRanges(maskedContent);
  const diagnostics: BrowserTypecheckDiagnostic[] = [];

  // Match bare call expressions `ident(` or generic calls `ident<T>(`.
  const callRe = /\b([A-Za-z_$][\w$]*)([ \t]*)(?:<[^;{}()\n]*>[ \t]*)?\(/g;
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(maskedContent)) !== null) {
    const name = m[1];
    const wsBeforeParen = m[2];
    const identIdx = m.index;

    if (
      inScope.has(name) ||
      KNOWN_RUNTIME_GLOBALS.has(name) ||
      JS_TS_KEYWORDS.has(name) ||
      alreadyReported.has(name)
    ) {
      continue;
    }

    if (isInsideRanges(identIdx, typeRanges)) continue;

    // Inspect preceding token to exclude property accesses (`obj.foo(`),
    // declarations (`function foo(`), and JSX prose (`Save (Ctrl+S)`).
    const { prevChar, prevWord } = getPreviousTokenInfo(maskedContent, identIdx);
    if (prevChar === '.') continue;
    if (prevWord !== null && !EXPRESSION_PRECEDE_KEYWORDS.has(prevWord)) {
      continue;
    }
    if (isJsxFile && wsBeforeParen.length > 0) {
      // In JSX text, prose like `Save (Ctrl+S)` or `Hello, world (beta)` has whitespace before `(`.
      // Conservative: ignore whitespace-separated `ident (` in JSX files to avoid prose false positives.
      continue;
    }

    // Locate the matching `)` to distinguish calls from method definitions (`foo(x) {`)
    // and type/abstract method signatures (`foo(x: number): void;`).
    const openParenIdx = m.index + m[0].length - 1;
    const parenRange = extractBalancedRange(maskedContent, openParenIdx, '(', ')');
    if (parenRange) {
      const afterParen = maskedContent.slice(parenRange.endIdx + 1, parenRange.endIdx + 160);
      // Method definition: `foo(...) {` or `foo(...): ReturnType {`
      if (/^\s*(?::[^{;=\n]+?)?\{/.test(afterParen)) {
        continue;
      }
      // Ambient/abstract/interface method signature: `foo(...): ReturnType;`
      if (/^\s*:[^{;=\n]+?;/.test(afterParen)) {
        continue;
      }
    }

    alreadyReported.add(name);
    const line = content.slice(0, identIdx).split('\n').length;
    diagnostics.push({
      file: filePath,
      line,
      code: 'TS2304',
      message: `Cannot find name '${name}'.`,
    });
  }

  return diagnostics;
}

/**
 * Finds undefined PascalCase JSX component tags (`<Header />`, `<Header>...</Header>`,
 * `<Foo.Bar />`, `<Select<Item> />`) in a TSX/JSX file, while ignoring TypeScript generics
 * (`useState<Item>()`, `Array<T>`, `<T extends X>`).
 */
function findUndefinedJsxComponentDiagnostics(
  filePath: string,
  content: string,
  maskedContent: string,
): BrowserTypecheckDiagnostic[] {
  const inScope = collectInScopeJsxValueNames(maskedContent);
  const diagnostics: BrowserTypecheckDiagnostic[] = [];
  const reported = new Set<string>();

  const tagRe = /<([A-Z][A-Za-z0-9_$]*)((?:\.[A-Za-z0-9_$]+)*)(?=[\s/><])/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(maskedContent)) !== null) {
    const rootName = m[1];
    const fullTag = `${m[1]}${m[2]}`;
    if (inScope.has(rootName) || reported.has(rootName)) continue;

    // Skip `<<Foo` shift operators
    if (m.index > 0 && maskedContent[m.index - 1] === '<') continue;

    // Skip generic constraints `<T extends ...>`
    let afterTagStart = m.index + m[0].length;
    const afterSlice = maskedContent.slice(afterTagStart, afterTagStart + 16);
    if (/^\s+extends\b/.test(afterSlice)) continue;

    // Support JSX generic type arguments (`<Select<Item> />` / `<DataTable<Row>>...</DataTable>`)
    if (maskedContent[afterTagStart] === '<') {
      let angleDepth = 0;
      let p = afterTagStart;
      const angleMax = Math.min(maskedContent.length, afterTagStart + 400);
      while (p < angleMax) {
        const ch = maskedContent[p];
        if (ch === '<') angleDepth++;
        else if (ch === '>' && maskedContent[p - 1] !== '=') {
          angleDepth--;
          if (angleDepth === 0) {
            afterTagStart = p + 1;
            break;
          }
        } else if (ch === ';') {
          break;
        }
        p++;
      }
      if (angleDepth !== 0) continue;
      const nextAfterGeneric = maskedContent[afterTagStart] ?? '';
      if (!/[\s/>]/.test(nextAfterGeneric)) continue;
    }

    // Scan forward balancing `{...}` and `(...)` to locate `/>` or `>`
    let pos = afterTagStart;
    const maxScan = Math.min(maskedContent.length, afterTagStart + 2000);
    let braceDepth = 0;
    let parenDepth = 0;
    let isSelfClosing = false;
    let openTagEnd = -1;

    while (pos < maxScan) {
      const ch = maskedContent[pos];
      if (ch === '{') {
        braceDepth++;
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === '(') {
        parenDepth++;
      } else if (ch === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
      } else if (braceDepth === 0 && parenDepth === 0) {
        if (ch === ';') {
          break;
        }
        if (ch === '/' && maskedContent[pos + 1] === '>') {
          isSelfClosing = true;
          openTagEnd = pos + 1;
          break;
        }
        if (ch === '>') {
          openTagEnd = pos;
          break;
        }
      }
      pos++;
    }

    if (openTagEnd === -1) continue;

    let isConfirmedJsx = isSelfClosing;
    if (!isConfirmedJsx) {
      // Paired JSX tag must have a matching closing tag `</FullTag>` later in the file.
      const closeNeedle = `</${fullTag}`;
      let searchFrom = openTagEnd + 1;
      while (searchFrom < maskedContent.length) {
        const closeIdx = maskedContent.indexOf(closeNeedle, searchFrom);
        if (closeIdx === -1) break;
        const afterClose = maskedContent[closeIdx + closeNeedle.length] ?? '';
        if (afterClose === '>' || /\s/.test(afterClose)) {
          isConfirmedJsx = true;
          break;
        }
        searchFrom = closeIdx + closeNeedle.length;
      }
    }

    if (!isConfirmedJsx) continue;

    reported.add(rootName);
    const line = content.slice(0, m.index).split('\n').length;
    diagnostics.push({
      file: filePath,
      line,
      code: 'TS2304',
      message: `Cannot find name '${rootName}'.`,
    });
  }

  return diagnostics;
}

export interface BrowserTypecheckOptions {
  /**
   * Optional list of workspace-relative file paths to restrict diagnostics to.
   * All workspace files are still used for import resolution.
   */
  readonly scopePaths?: readonly string[];
}

/**
 * Zero-network, in-browser TypeScript & Next.js 16 App Router static checker
 * backed directly by the Rust WASM WebContainer VFS.
 */
export function runBrowserTypecheck(
  kernel: WebContainerWasmKernelLike,
  options?: BrowserTypecheckOptions,
): BrowserTypecheckResult {
  const snapshot = kernel.snapshotWorkspaceFiles();
  const normalizedFiles = snapshot.map((f) => ({
    path: normalizeVfsPath(f.path),
    content: f.content,
  }));
  const fileSet = new Set(normalizedFiles.map((f) => f.path));

  const scopeSet =
    options?.scopePaths && options.scopePaths.length > 0
      ? new Set(options.scopePaths.map((p) => normalizeVfsPath(p)).filter(Boolean))
      : null;

  const tsFiles = normalizedFiles.filter(
    (f) =>
      (f.path.endsWith('.ts') || f.path.endsWith('.tsx')) &&
      !f.path.startsWith('node_modules/') &&
      (!scopeSet || scopeSet.has(f.path)),
  );

  const diagnostics: BrowserTypecheckDiagnostic[] = [];

  // Parse package.json dependencies (if present) to catch hallucinated npm imports.
  let declaredPackages: Set<string> | null = null;
  if (kernel.exists('/workspace/package.json')) {
    try {
      const pkg = JSON.parse(textDecoder.decode(kernel.readFile('/workspace/package.json'))) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
      };
      declaredPackages = new Set([
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
        ...Object.keys(pkg.peerDependencies ?? {}),
      ]);
    } catch (err) {
      diagnostics.push({
        file: 'package.json',
        line: 1,
        code: 'TS5014',
        message: `Invalid JSON in package.json: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  for (const file of tsFiles) {
    const content = file.content;

    // 0. Guard against corrupted tool-call JSON envelopes written directly into code files
    if (isCorruptedToolEnvelope(content)) {
      diagnostics.push({
        file: file.path,
        line: 1,
        code: 'FACTORY_JSON_ENVELOPE',
        message: 'File contains a tool-call JSON envelope instead of source code; restore source.',
      });
      continue;
    }

    // 1. Balanced delimiter / syntax check
    const isJsxFile = file.path.endsWith('.tsx') || file.path.endsWith('.jsx');
    const balanceErr = checkBalancedDelimiters(content, isJsxFile);
    if (balanceErr) {
      diagnostics.push({
        file: file.path,
        line: balanceErr.line,
        code: 'TS1005',
        message: balanceErr.message,
      });
    }

    // 2. Relative, `@/`, primitive-type hallucination, & unlisted package import check
    // Mask comments, string/template bodies, and regex literals so prose is never flagged.
    const maskedContent = maskNonCode(content, isJsxFile);
    IMPORT_STMT_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = IMPORT_STMT_RE.exec(maskedContent)) !== null) {
      const fullMatch = match[0];
      const specOffset = fullMatch.lastIndexOf(match[2]);
      const absStart = match.index + (specOffset >= 0 ? specOffset : 0);
      const specifier =
        specOffset >= 0 ? content.slice(absStart, absStart + match[2].length) : '';
      if (!specifier.trim()) continue;
      const line = content.slice(0, match.index).split('\n').length;
      const target = resolveImportTarget(file.path, specifier);
      if (target) {
        if (!existsResolvedModule(fileSet, target)) {
          diagnostics.push({
            file: file.path,
            line,
            code: 'TS2307',
            message: `Cannot find module '${specifier}' or its corresponding type declarations.`,
          });
        }
        continue;
      }

      if (specifier.startsWith('node:')) continue;
      if (INVALID_PRIMITIVE_PACKAGE_IMPORTS.has(specifier.toLowerCase())) {
        diagnostics.push({
          file: file.path,
          line,
          code: 'TS2307',
          message: `Invalid import from '${specifier}'. '${specifier}' is a built-in TypeScript type/global, not an npm package. Remove this import line.`,
        });
        continue;
      }

      if (declaredPackages && !ALLOWED_BUILTIN_PACKAGES.has(specifier)) {
        const pkgRoot = getPackageRootName(specifier);
        if (!declaredPackages.has(pkgRoot) && !ALLOWED_BUILTIN_PACKAGES.has(pkgRoot)) {
          diagnostics.push({
            file: file.path,
            line,
            code: 'TS2307',
            message: `Cannot find package '${specifier}' in package.json dependencies. Remove the import or use an installed package.`,
          });
        }
      }
    }

    // 3. Next.js 16 App Router RSC vs Client Component checks
    const isClientFile = hasUseClientDirective(content);
    if (
      file.path.endsWith('.tsx') &&
      (file.path.startsWith('src/app/') || file.path.startsWith('src/components/'))
    ) {
      const hasClientHook = CLIENT_HOOK_RE.test(content);
      const hasNextNavClientHook = NEXT_NAV_CLIENT_HOOK_RE.test(content);
      const hasJsxEventHandler = JSX_EVENT_HANDLER_RE.test(content);

      if (hasClientHook && !isClientFile) {
        diagnostics.push({
          file: file.path,
          line: 1,
          code: 'NEXT_RSC_01',
          message:
            'File uses React client hooks but is missing the `"use client";` directive on line 1.',
        });
      } else if ((hasNextNavClientHook || hasJsxEventHandler) && !isClientFile) {
        diagnostics.push({
          file: file.path,
          line: 1,
          code: 'NEXT_RSC_04',
          message: hasNextNavClientHook
            ? 'File uses `next/navigation` client hooks (useRouter/usePathname/useSearchParams/useParams) without the `"use client";` directive.'
            : 'File uses JSX event handlers (onClick/onChange/onSubmit) without the `"use client";` directive.',
        });
      }

      if (isClientFile) {
        const asyncDefaultMatch = /\bexport\s+default\s+async\s+function\b/.exec(content);
        if (asyncDefaultMatch) {
          const line = content.slice(0, asyncDefaultMatch.index).split('\n').length;
          diagnostics.push({
            file: file.path,
            line,
            code: 'NEXT_RSC_02',
            message:
              'Client Component (`"use client"`) cannot be an `async` default export function. Move async data fetching to a Server Component.',
          });
        }

        const metadataMatch =
          /\bexport\s+(?:const|let|var)\s+metadata\b|\bexport\s+(?:async\s+)?function\s+generateMetadata\b/.exec(
            content,
          );
        if (metadataMatch) {
          const line = content.slice(0, metadataMatch.index).split('\n').length;
          diagnostics.push({
            file: file.path,
            line,
            code: 'NEXT_RSC_03',
            message:
              'Client Component (`"use client"`) cannot export `metadata` or `generateMetadata`. Move metadata exports to a Server Component `layout.tsx` or `page.tsx`.',
          });
        }
      }
    }

    // 4. Next.js App Router page/layout default export check
    if (
      (file.path.endsWith('/page.tsx') || file.path.endsWith('/layout.tsx')) &&
      !/\bexport\s+default\b/.test(content)
    ) {
      diagnostics.push({
        file: file.path,
        line: 1,
        code: 'NEXT_APP_01',
        message: `Next.js App Router file '${file.path}' must have a default export.`,
      });
    }

    // 5. Next.js Route Handler HTTP method export check
    if (/src\/app\/api\/.*\/route\.ts$/.test(file.path)) {
      if (!/\bexport\s+(?:async\s+)?function\s+(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.test(content) &&
          !/\bexport\s+const\s+(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.test(content)) {
        diagnostics.push({
          file: file.path,
          line: 1,
          code: 'NEXT_API_01',
          message: `Route handler '${file.path}' must export at least one HTTP method handler (GET, POST, etc.).`,
        });
      }
    }

    // 6. Type-only declaration (`interface` / `type`) exported as a runtime value in `export default`
    const typeOnlyNames = new Set<string>();
    const valueNames = new Set<string>();
    for (const m of content.matchAll(/^\s*(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][\w$]*)\b/gm)) {
      typeOnlyNames.add(m[1]);
    }
    for (const m of content.matchAll(/^\s*(?:export\s+)?(?:async\s+)?(?:function|class|const|let|var|enum)\s+([A-Za-z_$][\w$]*)\b/gm)) {
      valueNames.add(m[1]);
    }
    for (const v of valueNames) typeOnlyNames.delete(v);

    if (typeOnlyNames.size > 0) {
      const defaultObjMatch = /\bexport\s+default\s*\{([\s\S]*?)\}/.exec(content);
      if (defaultObjMatch) {
        const line = content.slice(0, defaultObjMatch.index).split('\n').length;
        for (const entry of defaultObjMatch[1].split(',')) {
          const ident = entry.trim().split(/[\s:]/)[0];
          if (ident && typeOnlyNames.has(ident)) {
            diagnostics.push({
              file: file.path,
              line,
              code: 'TS2693',
              message: `'${ident}' only refers to a type, but is being used as a value here. Remove type-only exports from 'export default'.`,
            });
          }
        }
      } else {
        const defaultIdentMatch = /\bexport\s+default\s+([A-Za-z_$][\w$]*)\s*;?/.exec(content);
        if (defaultIdentMatch && typeOnlyNames.has(defaultIdentMatch[1])) {
          const line = content.slice(0, defaultIdentMatch.index).split('\n').length;
          diagnostics.push({
            file: file.path,
            line,
            code: 'TS2693',
            message: `'${defaultIdentMatch[1]}' only refers to a type, but is being used as a value here. Remove type-only default export.`,
          });
        }
      }
    }

    // 7. Duplicate top-level declarations (track type-space & value-space separately; allow overloads & interface merging)
    const seenTypeSpace = new Map<string, number>();
    const seenValueSpace = new Map<string, number>();
    const topLevelDeclRe =
      /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?(interface|type|function|class|const|let|var|enum)\s+([A-Za-z_$][\w$]*)\b/gm;
    let declMatch: RegExpExecArray | null;
    while ((declMatch = topLevelDeclRe.exec(content)) !== null) {
      const kind = declMatch[1];
      const name = declMatch[2];
      const line = content.slice(0, declMatch.index).split('\n').length;

      // Skip function overload signatures (declarations terminated by `;` without a `{` body).
      if (kind === 'function') {
        const afterDecl = content.slice(declMatch.index + declMatch[0].length);
        const braceIdx = afterDecl.indexOf('{');
        const semiIdx = afterDecl.indexOf(';');
        const nextNewlineFn = afterDecl.search(/\r?\n(?:export\s+)?(?:declare\s+)?(?:async\s+)?function\s+/);
        const isOverload =
          (semiIdx !== -1 && (braceIdx === -1 || semiIdx < braceIdx)) ||
          (nextNewlineFn !== -1 && (braceIdx === -1 || nextNewlineFn < braceIdx));
        if (isOverload) {
          continue;
        }
      }

      const targetMap = kind === 'type' || kind === 'interface' ? seenTypeSpace : seenValueSpace;
      const prevLine = targetMap.get(name);
      if (prevLine !== undefined) {
        diagnostics.push({
          file: file.path,
          line,
          code: 'TS2300',
          message: `Duplicate identifier '${name}' (already declared on line ${prevLine}). Remove the duplicate declaration.`,
        });
      } else {
        targetMap.set(name, line);
      }
    }

    // 8. Undefined PascalCase JSX component tags & bare call expressions (TS2304: Cannot find name 'X')
    if (!file.path.endsWith('.d.ts')) {
      const reportedUndefinedNames = new Set<string>();
      if (isJsxFile) {
        const jsxDiags = findUndefinedJsxComponentDiagnostics(file.path, content, maskedContent);
        for (const d of jsxDiags) {
          const m = /Cannot find name '([^']+)'/.exec(d.message);
          if (m) reportedUndefinedNames.add(m[1]);
        }
        diagnostics.push(...jsxDiags);
      }
      diagnostics.push(
        ...findUndefinedIdentifierCallDiagnostics(
          file.path,
          content,
          maskedContent,
          isJsxFile,
          reportedUndefinedNames,
        ),
      );
    }
  }

  if (diagnostics.length === 0) {
    return {
      exitCode: 0,
      stdout: `Browser TypeScript & Next.js check passed (${tsFiles.length} files, 0 errors).\n`,
      stderr: '',
      diagnostics: [],
      checkedFiles: tsFiles.length,
    };
  }

  const stderr =
    diagnostics
      .map((d) => `${d.file}(${d.line},1): error ${d.code}: ${d.message}`)
      .join('\n') + '\n';

  return {
    exitCode: 1,
    stdout: '',
    stderr,
    diagnostics,
    checkedFiles: tsFiles.length,
  };
}
