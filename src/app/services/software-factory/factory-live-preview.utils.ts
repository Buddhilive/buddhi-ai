import { isBuddhiDocPath } from './factory-buddhi-docs';
import type { FactoryFileRecord } from './factory.types';

export type FactoryPreviewMode =
  | 'nextjs-app'
  | 'html-app'
  | 'svg'
  | 'module-sandbox'
  | 'markdown'
  | 'empty';

export interface FactoryLivePreviewResult {
  readonly mode: FactoryPreviewMode;
  readonly entryPath: string | null;
  readonly availableEntries: readonly string[];
  readonly srcdoc: string;
  readonly warnings: readonly string[];
}

export interface FactoryPreviewConsoleMessage {
  readonly level: 'log' | 'info' | 'warn' | 'error';
  readonly message: string;
  readonly timestamp: number;
}

export const FACTORY_PREVIEW_MESSAGE_TYPE = 'buddhi-factory-preview-console';
export const FACTORY_PREVIEW_ROUTE_MESSAGE_TYPE = 'buddhi-factory-preview-route';

const NEXTJS_ENTRY_PRIORITY = [
  'src/app/page.tsx',
  'src/app/page.jsx',
  'app/page.tsx',
  'app/page.jsx',
  'src/app/page.ts',
  'app/page.ts',
  'src/pages/index.tsx',
  'src/pages/index.jsx',
  'pages/index.tsx',
  'pages/index.jsx',
  'src/App.tsx',
  'src/App.jsx',
  'App.tsx',
  'App.jsx',
];

const HTML_ENTRY_PRIORITY = [
  'index.html',
  'public/index.html',
  'src/index.html',
  'app/index.html',
  'dist/index.html',
];

const SCRIPT_ENTRY_PRIORITY = [
  'src/index.ts',
  'src/index.js',
  'src/main.ts',
  'src/main.js',
  'index.ts',
  'index.js',
  'main.ts',
  'main.js',
  'app.ts',
  'app.js',
];

const MARKDOWN_ENTRY_PRIORITY = ['README.md', 'readme.md', 'docs/README.md'];

const JS_TS_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx'];
const PREVIEWABLE_EXTENSIONS = ['.html', '.htm', '.svg', '.md', ...JS_TS_EXTENSIONS];

/**
 * Normalizes a VFS file path to forward-slash relative form without leading `./` or `/`.
 */
export function normalizePreviewPath(rawPath: string): string {
  return rawPath
    .replaceAll('\\', '/')
    .replace(/^\/+/, '')
    .replace(/^\.\//, '')
    .replace(/^workspace\//, '')
    .trim();
}

/**
 * Converts a Next.js / React page file path into a clean browser route path (e.g. `src/app/about/page.tsx` -> `/about`).
 */
export function previewEntryToRouteLabel(entryPath: string): string {
  const norm = normalizePreviewPath(entryPath);
  if (/^(?:src\/)?App\.(?:tsx|jsx|ts|js)$/.test(norm)) {
    return '/';
  }
  if (/^(?:src\/)?pages\//.test(norm)) {
    const stripped = norm
      .replace(/^(?:src\/)?pages\/?/, '')
      .replace(/(?:^|\/)index\.(?:tsx|jsx|ts|js)$/, '')
      .replace(/\.(?:tsx|jsx|ts|js)$/, '');
    return stripped ? `/${stripped}` : '/';
  }
  const stripped = norm
    .replace(/^(?:src\/)?app\/?/, '')
    .replace(/(?:^|\/)page\.(?:tsx|jsx|ts|js)$/, '');
  const segments = stripped
    .split('/')
    .filter((s) => s.length > 0 && !/^\([^)]+\)$/.test(s));
  return `/${segments.join('/')}`;
}

/**
 * Resolves a relative or root-anchored path from `fromFilePath` into a normalized VFS path.
 */
export function resolveRelativeVfsPath(fromFilePath: string, specifier: string): string {
  const cleanSpec = specifier.split('?')[0].split('#')[0].trim();
  if (!cleanSpec) return '';
  if (cleanSpec.startsWith('/')) {
    return normalizePreviewPath(cleanSpec);
  }

  const fromNorm = normalizePreviewPath(fromFilePath);
  const baseParts = fromNorm.includes('/') ? fromNorm.split('/').slice(0, -1) : [];
  const specParts = cleanSpec.replaceAll('\\', '/').split('/');

  for (const part of specParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join('/');
}

/**
 * Looks up a VFS file matching a resolved path, trying common JS/TS/index extension fallbacks.
 */
export function findVfsFile(
  fileMap: ReadonlyMap<string, FactoryFileRecord>,
  resolvedPath: string,
): FactoryFileRecord | null {
  const direct = fileMap.get(resolvedPath);
  if (direct) return direct;

  // Strip .js/.mjs extension and try .ts/.tsx (TypeScript ESM convention)
  const withoutJsExt = resolvedPath.replace(/\.(?:m?js|cjs)$/i, '');
  if (withoutJsExt !== resolvedPath) {
    for (const ext of ['.ts', '.tsx', '.js', '.mjs']) {
      const candidate = fileMap.get(`${withoutJsExt}${ext}`);
      if (candidate) return candidate;
    }
  }

  // Try appending extensions or /index.*
  for (const ext of ['.ts', '.tsx', '.js', '.mjs', '.json', '.css']) {
    const candidate = fileMap.get(`${resolvedPath}${ext}`);
    if (candidate) return candidate;
  }
  for (const ext of ['.ts', '.tsx', '.js', '.mjs']) {
    const indexCandidate = fileMap.get(`${resolvedPath}/index${ext}`);
    if (indexCandidate) return indexCandidate;
  }

  return null;
}

/**
 * Lightweight, dependency-free erasable TypeScript stripper for in-browser ES module preview.
 * Handles interfaces, type aliases, `import type`, parameter/variable/return annotations,
 * `readonly` modifiers, and `as` / `satisfies` assertions without corrupting JS syntax or strings.
 */
export function stripErasableTypeScript(source: string): string {
  // Mask string literals, template literals, and comments so regexes never mutate them.
  const placeholders: string[] = [];
  const mask = (text: string): string => {
    const idx = placeholders.length;
    placeholders.push(text);
    return `__BUDDHI_MASK_${idx}__`;
  };

  let code = source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g,
    (match) => mask(match),
  );

  // 1. Remove `import type ... from ...;` and `export type ... from ...;`
  code = code.replace(/^\s*import\s+type\s+[\s\S]*?from\s+__BUDDHI_MASK_\d+__\s*;?/gm, '');
  code = code.replace(/^\s*export\s+type\s+\{[\s\S]*?\}\s*(?:from\s+__BUDDHI_MASK_\d+__)?\s*;?/gm, '');

  // 2. Remove inline `type Foo` specifiers inside `import { type Foo, bar } from '...'`
  code = code.replace(
    /\b(import|export)\s*\{([^}]*)\}/g,
    (_full, kw: string, body: string) => {
      const kept = body
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && !/^type\s+/.test(part));
      if (kept.length === 0) return '';
      return `${kw} { ${kept.join(', ')} }`;
    },
  );
  // Clean up empty import statements left behind if all specifiers were `type`
  code = code.replace(/^\s*import\s+from\s+__BUDDHI_MASK_\d+__\s*;?/gm, '');

  // 3. Remove `export interface ... { ... }` and `interface ... { ... }` blocks (balanced braces)
  code = removeBraceDeclarations(code, /(?:export\s+)?interface\s+[A-Za-z_$][\w$]*(?:<[^>{}]*>)?(?:\s+extends\s+[^{}]+)?\s*\{/g);

  // 4. Remove `export type Foo = ...;` and `type Foo = ...;` declarations
  code = removeTypeAliases(code);

  // 5. Remove `declare ...;` statements
  code = code.replace(/^\s*(?:export\s+)?declare\s+[^\n;]+;?/gm, '');

  // 6. Remove `as const` / `as Type` / `satisfies Type`
  code = code.replace(
    /\s+(?:as|satisfies)\s+(?:const|unknown|any|never|void|string|number|boolean|object|bigint|symbol|[A-Za-z_$][\w$.]*(?:<[^;,\n)=}]+>)?(?:\[\])*)/g,
    '',
  );

  // 7. Remove access & readonly modifiers in classes / parameters
  code = code.replace(/\b(?:public|private|protected|readonly|override)\s+(?=[A-Za-z_$#])/g, '');

  // 8. Remove generic type parameter lists on function / class declarations: `function foo<T, U>(...)`
  code = code.replace(/\b(function\s+[A-Za-z_$][\w$]*)<[^()\n{}]+>(?=\s*\()/g, '$1');
  code = code.replace(/\b(class\s+[A-Za-z_$][\w$]*)<[^()\n{}]+>(?=\s*(?:extends|implements|\{))/g, '$1');
  code = code.replace(/\s+implements\s+[^{]+(?=\{)/g, ' ');

  // 9. Strip type annotations on function parameters & return types
  code = stripFunctionAnnotations(code);

  // 10. Strip variable type annotations: `const x: Type = ...` / `let y: Type;`
  code = code.replace(
    /\b(const|let|var)\s+([A-Za-z_$][\w$]*)\s*:\s*[^=;\n]+?(?=\s*[=;])/g,
    '$1 $2',
  );

  // Unmask literals and comments
  return code.replace(/__BUDDHI_MASK_(\d+)__/g, (_m, idxStr: string) => placeholders[Number(idxStr)] ?? '');
}

function removeBraceDeclarations(code: string, pattern: RegExp): string {
  let result = '';
  let lastIndex = 0;
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(code)) !== null) {
    result += code.slice(lastIndex, match.index);
    let depth = 1;
    let i = match.index + match[0].length;
    while (i < code.length && depth > 0) {
      if (code[i] === '{') depth++;
      else if (code[i] === '}') depth--;
      i++;
    }
    lastIndex = i;
    pattern.lastIndex = i;
  }

  result += code.slice(lastIndex);
  return result;
}

function removeTypeAliases(code: string): string {
  const pattern = /(?:^|\n)[ \t]*(?:export\s+)?type\s+[A-Za-z_$][\w$]*(?:<[^=\n>]+>)?\s*=/g;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(code)) !== null) {
    result += code.slice(lastIndex, match.index);
    let braceDepth = 0;
    let parenDepth = 0;
    let angleDepth = 0;
    let i = match.index + match[0].length;

    while (i < code.length) {
      const ch = code[i];
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (ch === '<') angleDepth++;
      else if (ch === '>') angleDepth = Math.max(0, angleDepth - 1);
      else if (ch === ';' && braceDepth === 0 && parenDepth === 0 && angleDepth === 0) {
        i++;
        break;
      } else if (
        ch === '\n' &&
        braceDepth === 0 &&
        parenDepth === 0 &&
        angleDepth === 0 &&
        !/^\s*[|&]/.test(code.slice(i + 1, i + 16))
      ) {
        break;
      }
      i++;
    }

    lastIndex = i;
    pattern.lastIndex = i;
  }

  result += code.slice(lastIndex);
  return result;
}

function stripFunctionAnnotations(code: string): string {
  // Strip parameter types and optional `?` inside parameter lists of functions & arrow functions
  const cleanParams = (rawParams: string): string => {
    const params = splitTopLevelCommas(rawParams);
    return params
      .map((param) => {
        const trimmed = param.trim();
        if (!trimmed) return trimmed;
        // Split default value at top-level `=`
        const eqIdx = findTopLevelChar(trimmed, '=');
        const lhs = eqIdx >= 0 ? trimmed.slice(0, eqIdx).trim() : trimmed;
        const rhs = eqIdx >= 0 ? ` = ${trimmed.slice(eqIdx + 1).trim()}` : '';
        const colonIdx = findTopLevelChar(lhs, ':');
        const cleanedLhs = (colonIdx >= 0 ? lhs.slice(0, colonIdx).trim() : lhs).replace(/\?$/, '');
        return `${cleanedLhs}${rhs}`;
      })
      .join(', ');
  };

  // Named functions: `function foo(a: number, b?: string): ReturnType {`
  code = code.replace(
    /\b((?:async\s+)?function\s*\*?\s*[A-Za-z_$]?[\w$]*\s*)\(([^)]*)\)(\s*:\s*[^{=]+)?(?=\s*\{)/g,
    (_full, prefix: string, params: string) => `${prefix}(${cleanParams(params)})`,
  );

  // Arrow functions: `(a: number, b?: string): ReturnType =>`
  code = code.replace(
    /\(([^()]*)\)(\s*:\s*[^=;\n{]+)?(?=\s*=>)/g,
    (_full, params: string) => `(${cleanParams(params)})`,
  );

  return code;
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(' || ch === '{' || ch === '[' || ch === '<') depth++;
    else if (ch === ')' || ch === '}' || ch === ']' || ch === '>') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

function findTopLevelChar(input: string, target: string): number {
  let depth = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(' || ch === '{' || ch === '[' || ch === '<') depth++;
    else if (ch === ')' || ch === '}' || ch === ']' || ch === '>') depth = Math.max(0, depth - 1);
    else if (ch === target && depth === 0) return i;
  }
  return -1;
}

/**
 * Rewrites local relative/root ES module specifiers in `code` to `@vfs/<resolvedPath>`
 * so they resolve cleanly via an inline import map inside an `about:srcdoc` iframe.
 */
function rewriteModuleSpecifiers(
  fromPath: string,
  code: string,
  fileMap: ReadonlyMap<string, FactoryFileRecord>,
  warnings: string[],
): string {
  const rewriteSpec = (rawSpec: string): string => {
    if (
      rawSpec.startsWith('http://') ||
      rawSpec.startsWith('https://') ||
      rawSpec.startsWith('data:') ||
      rawSpec.startsWith('blob:')
    ) {
      return rawSpec;
    }

    if (rawSpec.startsWith('.') || rawSpec.startsWith('/')) {
      const resolved = resolveRelativeVfsPath(fromPath, rawSpec);
      const target = findVfsFile(fileMap, resolved);
      if (target) {
        return `@vfs/${normalizePreviewPath(target.path)}`;
      }
      warnings.push(`Unresolved local import "${rawSpec}" in ${fromPath}`);
      return rawSpec;
    }

    return rawSpec;
  };

  // Static `import ... from 'spec'`, `export ... from 'spec'`
  let rewritten = code.replace(
    /(\b(?:import|export)\b[\s\S]*?\bfrom\s*)(['"])([^'"]+)\2/g,
    (_m, prefix: string, quote: string, spec: string) =>
      `${prefix}${quote}${rewriteSpec(spec)}${quote}`,
  );

  // Side-effect `import 'spec'`
  rewritten = rewritten.replace(
    /(\bimport\s+)(['"])([^'"]+)\2/g,
    (_m, prefix: string, quote: string, spec: string) =>
      `${prefix}${quote}${rewriteSpec(spec)}${quote}`,
  );

  // Dynamic `import('spec')`
  rewritten = rewritten.replace(
    /(\bimport\s*\(\s*)(['"])([^'"]+)\2(\s*\))/g,
    (_m, prefix: string, quote: string, spec: string, suffix: string) =>
      `${prefix}${quote}${rewriteSpec(spec)}${quote}${suffix}`,
  );

  return rewritten;
}

function escapeInlineScript(content: string): string {
  return content.replace(/<\/script/gi, '<\\/script');
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function buildConsoleBridgeScript(): string {
  return `<script>
(function () {
  var TYPE = ${JSON.stringify(FACTORY_PREVIEW_MESSAGE_TYPE)};
  function formatArg(arg) {
    if (typeof arg === 'string') return arg;
    if (arg instanceof Error) return arg.stack || arg.message || String(arg);
    try { return JSON.stringify(arg, null, 2); } catch (_) { return String(arg); }
  }
  function emit(level, args) {
    try {
      var msg = Array.prototype.map.call(args, formatArg).join(' ');
      window.parent.postMessage({ type: TYPE, level: level, message: msg, timestamp: Date.now() }, '*');
    } catch (_) {}
  }
  ['log', 'info', 'warn', 'error'].forEach(function (lvl) {
    var orig = console[lvl];
    console[lvl] = function () {
      emit(lvl, arguments);
      if (orig) return orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function (ev) {
    emit('error', [ev.message || 'Uncaught runtime error']);
  });
  window.addEventListener('unhandledrejection', function (ev) {
    emit('error', ['Unhandled promise rejection:', ev.reason]);
  });
})();
<\/script>`;
}

/**
 * Builds the virtual ES module bootstrap that creates `blob:` URLs for all VFS modules
 * and registers an `<script type="importmap">` before dynamically importing entry modules.
 */
function buildVfsModuleRegistry(
  files: readonly FactoryFileRecord[],
  fileMap: ReadonlyMap<string, FactoryFileRecord>,
  warnings: string[],
): Record<string, string> {
  const registry: Record<string, string> = {};

  for (const file of files) {
    const normPath = normalizePreviewPath(file.path);
    const lower = normPath.toLowerCase();

    if (lower.endsWith('.css')) {
      registry[`@vfs/${normPath}`] =
        `const style = document.createElement('style');\n` +
        `style.dataset.vfsPath = ${JSON.stringify(normPath)};\n` +
        `style.textContent = ${JSON.stringify(file.content)};\n` +
        `document.head.appendChild(style);\n` +
        `export default ${JSON.stringify(file.content)};\n`;
      continue;
    }

    if (lower.endsWith('.json')) {
      registry[`@vfs/${normPath}`] = `export default ${file.content.trim() || '{}'};\n`;
      continue;
    }

    if (JS_TS_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      const isTs = lower.endsWith('.ts') || lower.endsWith('.tsx') || file.language === 'typescript' || file.language === 'tsx';
      const stripped = isTs ? stripErasableTypeScript(file.content) : file.content;
      registry[`@vfs/${normPath}`] = rewriteModuleSpecifiers(normPath, stripped, fileMap, warnings);
    }
  }

  return registry;
}

function buildModuleLoaderScript(
  registry: Record<string, string>,
  entrySpecifiers: readonly string[],
): string {
  const serializedRegistry = escapeInlineScript(JSON.stringify(registry));
  const serializedEntries = escapeInlineScript(JSON.stringify(entrySpecifiers));

  return `<script>
(function () {
  var registry = ${serializedRegistry};
  var imports = {};
  Object.keys(registry).forEach(function (spec) {
    var blob = new Blob([registry[spec]], { type: 'text/javascript' });
    imports[spec] = URL.createObjectURL(blob);
  });
  var mapEl = document.createElement('script');
  mapEl.type = 'importmap';
  mapEl.textContent = JSON.stringify({ imports: imports });
  document.head.appendChild(mapEl);

  window.__buddhiVfsImports = imports;
  var entries = ${serializedEntries};
  if (entries.length > 0) {
    var boot = document.createElement('script');
    boot.type = 'module';
    boot.textContent = entries.map(function (s) { return 'import ' + JSON.stringify(s) + ';'; }).join('\\n');
    document.body ? document.body.appendChild(boot) : document.addEventListener('DOMContentLoaded', function () {
      document.body.appendChild(boot);
    });
  }
})();
<\/script>`;
}

function listAvailableEntries(files: readonly FactoryFileRecord[]): string[] {
  const normPaths = files.map((f) => normalizePreviewPath(f.path));
  const htmlFiles = normPaths.filter((p) => /\.(?:html|htm)$/i.test(p));
  const svgFiles = normPaths.filter((p) => /\.svg$/i.test(p));
  const scriptFiles = normPaths.filter((p) => JS_TS_EXTENSIONS.some((ext) => p.toLowerCase().endsWith(ext)));
  const mdFiles = normPaths.filter((p) => /\.md$/i.test(p));

  const sortByPriority = (list: string[], priority: readonly string[]): string[] =>
    [...list].sort((a, b) => {
      const ia = priority.indexOf(a);
      const ib = priority.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });

  return [
    ...sortByPriority(htmlFiles, HTML_ENTRY_PRIORITY),
    ...svgFiles.sort(),
    ...sortByPriority(scriptFiles, SCRIPT_ENTRY_PRIORITY),
    ...sortByPriority(mdFiles, MARKDOWN_ENTRY_PRIORITY),
  ].filter((p) => PREVIEWABLE_EXTENSIONS.some((ext) => p.toLowerCase().endsWith(ext)));
}

function buildHtmlAppSrcdoc(
  entryFile: FactoryFileRecord,
  files: readonly FactoryFileRecord[],
  fileMap: ReadonlyMap<string, FactoryFileRecord>,
  warnings: string[],
): string {
  const entryPath = normalizePreviewPath(entryFile.path);
  let html = entryFile.content;
  const moduleEntriesToBoot: string[] = [];

  // 1. Inline local <link rel="stylesheet" href="...">
  html = html.replace(
    /<link\b([^>]*?)\bhref=(["'])([^"']+)\2([^>]*)>/gi,
    (full, before: string, _q: string, href: string, after: string) => {
      const attrs = `${before} ${after}`;
      if (!/rel=(["'])?stylesheet\1?/i.test(attrs)) return full;
      if (/^(?:https?:|data:|\/\/)/i.test(href)) return full;

      const resolved = resolveRelativeVfsPath(entryPath, href);
      const target = findVfsFile(fileMap, resolved);
      if (!target) {
        warnings.push(`Stylesheet "${href}" not found in VFS.`);
        return full;
      }
      return `<style data-vfs-path="${escapeHtml(normalizePreviewPath(target.path))}">\n${target.content}\n</style>`;
    },
  );

  // 2. Inline or register local <script src="...">
  let inlineModuleCounter = 0;
  const registry = buildVfsModuleRegistry(files, fileMap, warnings);

  html = html.replace(
    /<script\b([^>]*?)\bsrc=(["'])([^"']+)\2([^>]*)>([\s\S]*?)<\/script>/gi,
    (full, before: string, _q: string, src: string, after: string) => {
      if (/^(?:https?:|data:|blob:|\/\/)/i.test(src)) return full;

      const resolved = resolveRelativeVfsPath(entryPath, src);
      const target = findVfsFile(fileMap, resolved);
      if (!target) {
        warnings.push(`Script "${src}" not found in VFS.`);
        return full;
      }

      const targetNorm = normalizePreviewPath(target.path);
      const attrs = `${before} ${after}`;
      const isModule =
        /type=(["'])?module\1?/i.test(attrs) ||
        /\b(?:import|export)\b/.test(target.content);

      if (isModule) {
        moduleEntriesToBoot.push(`@vfs/${targetNorm}`);
        return `<!-- booted module: ${escapeHtml(targetNorm)} -->`;
      }

      const isTs = targetNorm.toLowerCase().endsWith('.ts') || target.language === 'typescript';
      const jsCode = isTs ? stripErasableTypeScript(target.content) : target.content;
      return `<script data-vfs-path="${escapeHtml(targetNorm)}">\n${escapeInlineScript(jsCode)}\n<\/script>`;
    },
  );

  // 3. Rewrite inline `<script type="module">...</script>` so local relative imports resolve via @vfs/
  html = html.replace(
    /<script\b([^>]*type=(["'])?module\2?[^>]*)>([\s\S]*?)<\/script>/gi,
    (_full, _attrs: string, _q: string, body: string) => {
      const virtualSpec = `@vfs/__inline_module_${++inlineModuleCounter}.js`;
      registry[virtualSpec] = rewriteModuleSpecifiers(entryPath, body, fileMap, warnings);
      moduleEntriesToBoot.push(virtualSpec);
      return `<!-- booted inline module ${inlineModuleCounter} -->`;
    },
  );

  // 4. Inline local SVG `<img src="...">` as data URIs
  html = html.replace(
    /<img\b([^>]*?)\bsrc=(["'])([^"']+)\2([^>]*)>/gi,
    (full, before: string, quote: string, src: string, after: string) => {
      if (/^(?:https?:|data:|blob:|\/\/)/i.test(src)) return full;
      const resolved = resolveRelativeVfsPath(entryPath, src);
      const target = findVfsFile(fileMap, resolved);
      if (!target || !normalizePreviewPath(target.path).toLowerCase().endsWith('.svg')) {
        return full;
      }
      const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(target.content)}`;
      return `<img${before}src=${quote}${dataUri}${quote}${after}>`;
    },
  );

  const consoleBridge = buildConsoleBridgeScript();
  const hasModules = Object.keys(registry).length > 0 && moduleEntriesToBoot.length > 0;
  const moduleLoader = hasModules ? buildModuleLoaderScript(registry, moduleEntriesToBoot) : '';

  const injectedHead = `${consoleBridge}\n${moduleLoader}`;

  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${injectedHead}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>${injectedHead}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${injectedHead}</head><body>${html}</body></html>`;
}

function buildSvgSrcdoc(entryFile: FactoryFileRecord): string {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    html, body { margin: 0; height: 100%; display: grid; place-items: center; background: #0f172a; color: #e2e8f0; font-family: system-ui, sans-serif; }
    svg { max-width: 92vw; max-height: 92vh; height: auto; }
  </style>
</head>
<body>${entryFile.content}</body>
</html>`;
}

function buildMarkdownSrcdoc(entryFile: FactoryFileRecord): string {
  const escaped = escapeHtml(entryFile.content);
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 24px; font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; color: #111827; background: #ffffff; max-width: 780px; }
    h1, h2, h3 { margin-top: 1.25em; margin-bottom: 0.5em; line-height: 1.25; }
    code { background: #f3f4f6; padding: 0.15em 0.35em; border-radius: 4px; font-family: ui-monospace, monospace; font-size: 0.9em; }
    pre { background: #111827; color: #f9fafb; padding: 12px; border-radius: 8px; overflow-x: auto; }
    pre code { background: transparent; padding: 0; color: inherit; }
    ul { padding-left: 1.4em; }
  </style>
</head>
<body>
  <article id="md"></article>
  <script>
    var raw = ${escapeInlineScript(JSON.stringify(entryFile.content))};
    function esc(s) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
    var html = esc(raw)
      .replace(/\`\`\`[\\w-]*\\n([\\s\\S]*?)\`\`\`/g, '<pre><code>$1</code></pre>')
      .replace(/^### (.+)$/gm, '<h3>$1</h3>')
      .replace(/^## (.+)$/gm, '<h2>$1</h2>')
      .replace(/^# (.+)$/gm, '<h1>$1</h1>')
      .replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>')
      .replace(/\`([^\`]+)\`/g, '<code>$1</code>')
      .replace(/^- (.+)$/gm, '<li>$1</li>')
      .replace(/(<li>.*<\\/li>\\n?)+/g, function (m) { return '<ul>' + m + '</ul>'; })
      .replace(/\\n{2,}/g, '</p><p>');
    document.getElementById('md').innerHTML = '<p>' + html + '</p>';
  <\/script>
  <noscript><pre>${escaped}</pre></noscript>
</body>
</html>`;
}

function buildModuleSandboxSrcdoc(
  entryFile: FactoryFileRecord,
  files: readonly FactoryFileRecord[],
  fileMap: ReadonlyMap<string, FactoryFileRecord>,
  warnings: string[],
): string {
  const entryPath = normalizePreviewPath(entryFile.path);
  const entrySpec = `@vfs/${entryPath}`;
  const registry = buildVfsModuleRegistry(files, fileMap, warnings);
  const consoleBridge = buildConsoleBridgeScript();
  const serializedRegistry = escapeInlineScript(JSON.stringify(registry));

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    :root { color-scheme: light dark; }
    body { margin: 0; padding: 20px; font-family: system-ui, -apple-system, sans-serif; font-size: 13px; background: #0b0f19; color: #e5e7eb; }
    .header { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #1f2937; padding-bottom: 10px; margin-bottom: 14px; }
    .title { font-weight: 600; font-family: ui-monospace, monospace; color: #93c5fd; }
    .badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #1e293b; color: #cbd5e1; }
    .section { margin-bottom: 16px; }
    .section h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #9ca3af; margin: 0 0 8px; }
    .exports { display: flex; flex-direction: column; gap: 6px; }
    .exp-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border: 1px solid #1f2937; border-radius: 8px; background: #111827; }
    .exp-name { font-family: ui-monospace, monospace; font-weight: 600; color: #f8fafc; }
    .exp-type { font-size: 11px; color: #a78bfa; font-family: ui-monospace, monospace; }
    .output { font-family: ui-monospace, monospace; font-size: 12px; background: #030712; border: 1px solid #1f2937; border-radius: 8px; padding: 10px; white-space: pre-wrap; word-break: break-word; min-height: 48px; }
    .err { color: #f87171; }
    .ok { color: #34d399; }
    button { background: #2563eb; color: #fff; border: 0; border-radius: 6px; padding: 4px 10px; font-size: 11px; cursor: pointer; }
    button:hover { background: #1d4ed8; }
  </style>
  ${consoleBridge}
  <script>
    (function () {
      var registry = ${serializedRegistry};
      var imports = {};
      Object.keys(registry).forEach(function (spec) {
        var blob = new Blob([registry[spec]], { type: 'text/javascript' });
        imports[spec] = URL.createObjectURL(blob);
      });
      var mapEl = document.createElement('script');
      mapEl.type = 'importmap';
      mapEl.textContent = JSON.stringify({ imports: imports });
      document.head.appendChild(mapEl);
    })();
  <\/script>
</head>
<body>
  <div class="header">
    <span class="title">${escapeHtml(entryPath)}</span>
    <span class="badge" id="status">Loading module…</span>
  </div>
  <div class="section">
    <h3>Module Exports</h3>
    <div class="exports" id="exports"></div>
  </div>
  <div class="section">
    <h3>Runtime Output</h3>
    <div class="output" id="output">Evaluating ${escapeHtml(entryPath)}…</div>
  </div>
  <script type="module">
    const statusEl = document.getElementById('status');
    const exportsEl = document.getElementById('exports');
    const outputEl = document.getElementById('output');
    const lines = [];
    const origLog = console.log;
    console.log = (...args) => {
      lines.push(args.map((a) => typeof a === 'string' ? a : JSON.stringify(a)).join(' '));
      outputEl.textContent = lines.join('\\n');
      origLog(...args);
    };
    try {
      const mod = await import(${JSON.stringify(entrySpec)});
      const keys = Object.keys(mod);
      statusEl.textContent = keys.length + ' export' + (keys.length === 1 ? '' : 's') + ' loaded';
      statusEl.classList.add('ok');
      if (lines.length === 0) {
        outputEl.textContent = 'Module loaded successfully with no runtime errors.';
      }
      if (keys.length === 0) {
        exportsEl.innerHTML = '<div class="exp-row"><span class="exp-type">No named exports (side-effect module)</span></div>';
      } else {
        for (const key of keys) {
          const val = mod[key];
          const row = document.createElement('div');
          row.className = 'exp-row';
          const left = document.createElement('div');
          left.innerHTML = '<span class="exp-name">' + key + '</span> <span class="exp-type">(' + typeof val + ')</span>';
          row.appendChild(left);
          if (typeof val === 'function') {
            const btn = document.createElement('button');
            btn.textContent = 'Invoke ()';
            btn.onclick = async () => {
              try {
                const res = await val();
                console.log(key + '() =>', res);
              } catch (err) {
                lines.push('Error in ' + key + '(): ' + (err?.message || String(err)));
                outputEl.textContent = lines.join('\\n');
                console.error(err);
              }
            };
            row.appendChild(btn);
          } else {
            const preview = document.createElement('span');
            preview.className = 'exp-type';
            try { preview.textContent = JSON.stringify(val); } catch { preview.textContent = String(val); }
            row.appendChild(preview);
          }
          exportsEl.appendChild(row);
        }
      }
    } catch (err) {
      statusEl.textContent = 'Load failed';
      statusEl.classList.add('err');
      outputEl.classList.add('err');
      outputEl.textContent = err?.stack || err?.message || String(err);
      console.error(err);
    }
  <\/script>
</body>
</html>`;
}

function buildNextJsAppSrcdoc(
  entryFile: FactoryFileRecord,
  files: readonly FactoryFileRecord[],
): string {
  const vfsPayload: Record<string, string> = {};
  const cssParts: string[] = [];

  for (const f of files) {
    const norm = normalizePreviewPath(f.path);
    if (norm.endsWith('.css')) {
      // Strip Tailwind v3 (@tailwind) and v4 (@import "tailwindcss") directives since Tailwind Play CDN handles utilities
      cssParts.push(
        f.content
          .replace(/@tailwind\s+[^;]+;/g, '')
          .replace(/@import\s+['"]tailwindcss(?:\/[^'"]*)?['"]\s*;/g, ''),
      );
    } else if (/\.(?:tsx?|jsx?|mjs|json)$/i.test(norm)) {
      vfsPayload[norm] = f.content;
    }
  }

  const entryNorm = normalizePreviewPath(entryFile.path);
  const safeVfsJson = escapeInlineScript(JSON.stringify(vfsPayload));
  const safeCss = cssParts.join('\n').replace(/<\/style/gi, '<\\/style');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Next.js 16 Live Preview</title>
  <script>
    (function () {
      var TYPE = ${JSON.stringify(FACTORY_PREVIEW_MESSAGE_TYPE)};
      function formatArg(arg) {
        if (typeof arg === 'string') return arg;
        if (arg instanceof Error) return arg.stack || arg.message || String(arg);
        try { return JSON.stringify(arg); } catch (_) { return String(arg); }
      }
      function send(level, args) {
        try {
          var message = Array.prototype.map.call(args, formatArg).join(' ');
          window.parent.postMessage({ type: TYPE, level: level, message: message, timestamp: Date.now() }, '*');
        } catch (_) {}
      }
      ['log', 'info', 'warn', 'error'].forEach(function (level) {
        var orig = console[level] ? console[level].bind(console) : null;
        console[level] = function () {
          if (orig) orig.apply(console, arguments);
          send(level, arguments);
        };
      });
      window.addEventListener('error', function (e) {
        send('error', [e.error || e.message || 'Uncaught runtime error']);
      });
      window.addEventListener('unhandledrejection', function (e) {
        send('error', ['Unhandled promise rejection:', e.reason]);
      });

      // Safe in-memory Storage fallback for sandboxed iframes without allow-same-origin
      function createMemoryStorage() {
        var store = new Map();
        return {
          get length() { return store.size; },
          clear: function () { store.clear(); },
          getItem: function (key) { return store.has(String(key)) ? store.get(String(key)) : null; },
          key: function (index) { return Array.from(store.keys())[index] ?? null; },
          removeItem: function (key) { store.delete(String(key)); },
          setItem: function (key, value) { store.set(String(key), String(value)); },
        };
      }
      ['localStorage', 'sessionStorage'].forEach(function (name) {
        try {
          window[name].getItem('__buddhi_probe__');
        } catch (_) {
          try {
            Object.defineProperty(window, name, {
              value: createMemoryStorage(),
              configurable: true,
              writable: true,
            });
          } catch (_) {}
        }
      });
    })();
  <\/script>
  <script src="https://cdn.tailwindcss.com"><\/script>
  <script crossorigin="anonymous" src="https://unpkg.com/@babel/standalone@7/babel.min.js"><\/script>
  <style>${safeCss}</style>
</head>
<body class="min-h-screen bg-slate-50 text-slate-900 antialiased">
  <div id="__next">
    <div style="padding:24px;font-family:system-ui;color:#64748b;font-size:13px;">Booting Next.js 16 browser preview…</div>
  </div>
  <script type="module">
    const VFS = ${safeVfsJson};
    const ENTRY = ${JSON.stringify(entryNorm)};
    const rootEl = document.getElementById('__next');

    function renderFatalError(title, err) {
      const detail = err && err.stack ? err.stack : String(err || 'Unknown error');
      console.error(title + ': ' + detail);
      rootEl.innerHTML =
        '<div style="margin:16px;padding:16px;border-radius:8px;border:1px solid #fecdd3;background:#fff1f2;color:#9f1239;font-family:ui-monospace,monospace;font-size:12px;">' +
        '<div style="font-weight:700;margin-bottom:8px;font-family:system-ui,sans-serif;font-size:13px;">' +
        String(title).replace(/</g, '&lt;') + '</div>' +
        '<pre style="margin:0;white-space:pre-wrap;word-break:break-word;">' +
        detail.replace(/</g, '&lt;') + '</pre></div>';
    }

    async function importWithFallback(urls) {
      let lastErr;
      for (const url of urls) {
        try {
          return await import(url);
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error('Failed to load ESM module from CDN');
    }

    function ensureBabelLoaded() {
      if (window.Babel && typeof window.Babel.transform === 'function') {
        return Promise.resolve(window.Babel);
      }
      return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/@babel/standalone@7/babel.min.js';
        script.crossOrigin = 'anonymous';
        script.onload = () => {
          if (window.Babel && typeof window.Babel.transform === 'function') {
            resolve(window.Babel);
          } else {
            reject(new Error('Babel loaded but window.Babel.transform is unavailable.'));
          }
        };
        script.onerror = () => reject(new Error('Failed to load @babel/standalone from CDN.'));
        document.head.appendChild(script);
      });
    }

    try {
      const [Babel, reactMod, reactDomMod, reactDomClientMod, jsxRuntimeMod] = await Promise.all([
        ensureBabelLoaded(),
        importWithFallback([
          'https://esm.sh/react@19',
          'https://cdn.jsdelivr.net/npm/react@19/+esm',
        ]),
        importWithFallback([
          'https://esm.sh/react-dom@19',
          'https://cdn.jsdelivr.net/npm/react-dom@19/+esm',
        ]),
        importWithFallback([
          'https://esm.sh/react-dom@19/client',
          'https://cdn.jsdelivr.net/npm/react-dom@19/client/+esm',
        ]),
        importWithFallback([
          'https://esm.sh/react@19/jsx-runtime',
          'https://cdn.jsdelivr.net/npm/react@19/jsx-runtime/+esm',
        ]),
      ]);

      const React = reactMod.default || reactMod;
      const ReactDOMBase = reactDomMod.default || reactDomMod;
      const ReactDOMClient = reactDomClientMod.default || reactDomClientMod;
      const ReactDOM = Object.assign({}, ReactDOMBase, ReactDOMClient);

      window.React = React;
      window.ReactDOM = ReactDOM;

      const reactCjs = Object.assign({ __esModule: true }, reactMod, React, { default: React });
      const reactDomCjs = Object.assign({ __esModule: true }, reactDomMod, ReactDOM, { default: ReactDOM });
      const reactDomClientCjs = Object.assign({ __esModule: true }, reactDomClientMod, ReactDOMClient, {
        default: ReactDOMClient,
      });
      const jsxRuntimeBase = jsxRuntimeMod.default || jsxRuntimeMod;
      const jsxRuntimeCjs = Object.assign(
        { __esModule: true },
        jsxRuntimeMod,
        jsxRuntimeBase,
        { Fragment: React.Fragment },
      );

      // Wrap React for RootLayout so <html> and <body> render safely inside #__next
      const layoutReact = Object.assign({}, React, {
        createElement: function (type, props, ...children) {
          if (type === 'html') {
            return React.createElement(React.Fragment, null, ...children);
          }
          if (type === 'body') {
            const safeProps = Object.assign({}, props, { 'data-next-body': 'true' });
            return React.createElement('div', safeProps, ...children);
          }
          return React.createElement(type, props, ...children);
        },
      });
      const layoutReactCjs = Object.assign({ __esModule: true }, reactCjs, layoutReact, { default: layoutReact });

      // Route discovery for App Router pages & API route handlers
      function appPathToRoutePattern(filePath, suffixRe) {
        const stripped = filePath
          .replace(/^src\\/app\\/?/, '')
          .replace(/^app\\/?/, '')
          .replace(suffixRe, '');
        const segments = stripped
          .split('/')
          .filter((s) => s.length > 0 && !/^\\([^)]+\\)$/.test(s));
        return '/' + segments.join('/');
      }

      function matchRoutePattern(pathname, pattern) {
        const cleanPath = (pathname || '/').split('?')[0].split('#')[0].replace(/\\/+$/, '') || '/';
        const cleanPattern = pattern.replace(/\\/+$/, '') || '/';
        if (cleanPattern === cleanPath) return {};

        const pathSegs = cleanPath === '/' ? [] : cleanPath.slice(1).split('/');
        const patSegs = cleanPattern === '/' ? [] : cleanPattern.slice(1).split('/');
        const params = {};

        for (let i = 0; i < patSegs.length; i++) {
          const seg = patSegs[i];
          const catchAll = /^\\[\\[\\.\\.\\.([^\\]]+)\\]\\]$|^\\[\\.\\.\\.([^\\]]+)\\]$/.exec(seg);
          if (catchAll) {
            const key = catchAll[1] || catchAll[2];
            params[key] = pathSegs.slice(i);
            return params;
          }
          if (i >= pathSegs.length) return null;
          const dyn = /^\\[([^\\]]+)\\]$/.exec(seg);
          if (dyn) {
            params[dyn[1]] = decodeURIComponent(pathSegs[i]);
          } else if (seg !== pathSegs[i]) {
            return null;
          }
        }
        return pathSegs.length === patSegs.length ? params : null;
      }

      const pageRoutes = Object.keys(VFS)
        .filter(
          (p) =>
            /^(?:src\\/)?app(?:\\/.*)?\\/page\\.(?:tsx|jsx|ts|js)$/.test(p) ||
            (/^(?:src\\/)?pages\\/.*\\.(?:tsx|jsx|ts|js)$/.test(p) &&
              !/^(?:src\\/)?pages\\/(?:_app|_document|api\\/)/.test(p)) ||
            /^(?:src\\/)?App\\.(?:tsx|jsx)$/.test(p),
        )
        .map((filePath) => {
          let pattern = '/';
          if (/^(?:src\\/)?App\\.(?:tsx|jsx)$/.test(filePath)) {
            pattern = '/';
          } else if (/^(?:src\\/)?pages\\//.test(filePath)) {
            const stripped = filePath
              .replace(/^(?:src\\/)?pages\\/?/, '')
              .replace(/(?:^|\\/)index\\.(?:tsx|jsx|ts|js)$/, '')
              .replace(/\\.(?:tsx|jsx|ts|js)$/, '');
            pattern = stripped ? '/' + stripped : '/';
          } else {
            pattern = appPathToRoutePattern(filePath, /(?:^|\\/)page\\.(?:tsx|jsx|ts|js)$/);
          }
          return { filePath, pattern };
        })
        .sort((a, b) => {
          const aDyn = a.pattern.includes('[') ? 1 : 0;
          const bDyn = b.pattern.includes('[') ? 1 : 0;
          if (aDyn !== bDyn) return aDyn - bDyn;
          return b.pattern.length - a.pattern.length;
        });

      const apiRoutes = Object.keys(VFS)
        .filter((p) => /^(?:src\\/)?app\\/api(?:\\/.*)?\\/route\\.(?:tsx|jsx|ts|js|mjs)$/.test(p))
        .map((filePath) => ({
          filePath,
          pattern: appPathToRoutePattern(filePath, /(?:^|\\/)route\\.(?:tsx|jsx|ts|js|mjs)$/),
        }))
        .sort((a, b) => {
          const aDyn = a.pattern.includes('[') ? 1 : 0;
          const bDyn = b.pattern.includes('[') ? 1 : 0;
          if (aDyn !== bDyn) return aDyn - bDyn;
          return b.pattern.length - a.pattern.length;
        });

      const rootLayoutPath =
        ['src/app/layout.tsx', 'src/app/layout.jsx', 'app/layout.tsx', 'app/layout.jsx'].find(
          (p) => VFS[p] !== undefined,
        ) || null;

      // Router state context
      const RouterContext = React.createContext({
        pathname: '/',
        search: '',
        params: {},
        push: () => {},
        replace: () => {},
        back: () => {},
        refresh: () => {},
      });

      function parseHref(href) {
        if (typeof href === 'object' && href !== null) {
          const pathname = href.pathname || '/';
          const q = href.query ? new URLSearchParams(href.query).toString() : '';
          return { pathname, search: q ? '?' + q : '' };
        }
        const raw = String(href || '/');
        const qIdx = raw.indexOf('?');
        const hIdx = raw.indexOf('#');
        const end = hIdx >= 0 ? hIdx : raw.length;
        if (qIdx >= 0 && qIdx < end) {
          return { pathname: raw.slice(0, qIdx) || '/', search: raw.slice(qIdx, end) };
        }
        return { pathname: raw.slice(0, end) || '/', search: '' };
      }

      // Lightweight UI utility shims
      function clsxShim() {
        const out = [];
        for (let i = 0; i < arguments.length; i++) {
          const arg = arguments[i];
          if (!arg) continue;
          if (typeof arg === 'string' || typeof arg === 'number') {
            out.push(String(arg));
          } else if (Array.isArray(arg)) {
            const inner = clsxShim.apply(null, arg);
            if (inner) out.push(inner);
          } else if (typeof arg === 'object') {
            for (const k in arg) {
              if (Object.prototype.hasOwnProperty.call(arg, k) && arg[k]) out.push(k);
            }
          }
        }
        return out.join(' ');
      }

      const fontProxy = new Proxy(
        { __esModule: true },
        {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => ({
              className: '',
              variable: '',
              style: { fontFamily: 'system-ui, -apple-system, sans-serif' },
            });
          },
        },
      );

      const lucideProxy = new Proxy(
        { __esModule: true },
        {
          get(target, prop) {
            if (prop in target) return target[prop];
            if (typeof prop !== 'string') return undefined;
            return function LucideIconShim(props) {
              const size = (props && props.size) || 16;
              const className = (props && props.className) || '';
              return React.createElement(
                'svg',
                {
                  width: size,
                  height: size,
                  viewBox: '0 0 24 24',
                  fill: 'none',
                  stroke: 'currentColor',
                  strokeWidth: 2,
                  strokeLinecap: 'round',
                  strokeLinejoin: 'round',
                  className,
                  'aria-hidden': 'true',
                  'data-lucide-shim': prop,
                },
                React.createElement('circle', { cx: 12, cy: 12, r: 9 }),
              );
            };
          },
        },
      );

      class NextResponseShim extends Response {
        static json(data, init) {
          const headers = new Headers((init && init.headers) || {});
          if (!headers.has('content-type')) headers.set('content-type', 'application/json');
          return new Response(JSON.stringify(data), Object.assign({}, init, { headers }));
        }
        static next() {
          return new Response(null, { status: 200 });
        }
        static redirect(url, status) {
          return new Response(null, { status: status || 307, headers: { location: String(url) } });
        }
      }

      class NextRequestShim extends Request {
        constructor(input, init) {
          const url = typeof input === 'string' && input.startsWith('/') ? 'http://localhost' + input : input;
          super(url, init);
          this.nextUrl = new URL(this.url);
        }
      }

      const moduleCache = new Map();

      function resolveCandidates(fromPath, spec) {
        if (spec.startsWith('@/')) {
          const rest = spec.slice(2);
          return ['src/' + rest, rest];
        }
        if (!spec.startsWith('.') && !spec.startsWith('/')) return [];
        if (spec.startsWith('/')) return [spec.replace(/^\\/+/, '')];
        const base = fromPath.includes('/') ? fromPath.split('/').slice(0, -1) : [];
        for (const part of spec.split('/')) {
          if (!part || part === '.') continue;
          if (part === '..') base.pop();
          else base.push(part);
        }
        return [base.join('/')];
      }

      function findFile(base) {
        if (VFS[base] !== undefined) return base;
        const withoutJs = base.replace(/\\.(?:m?js|cjs)$/i, '');
        if (withoutJs !== base) {
          for (const ext of ['.tsx', '.ts', '.jsx', '.js']) {
            if (VFS[withoutJs + ext] !== undefined) return withoutJs + ext;
          }
        }
        for (const ext of ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.json']) {
          if (VFS[base + ext] !== undefined) return base + ext;
        }
        for (const ext of ['.tsx', '.ts', '.jsx', '.js']) {
          if (VFS[base + '/index' + ext] !== undefined) return base + '/index' + ext;
        }
        return null;
      }

      function loadModule(path) {
        if (moduleCache.has(path)) return moduleCache.get(path).exports;
        const source = VFS[path];
        if (source === undefined) throw new Error('Module not found in VFS: ' + path);

        if (path.endsWith('.json')) {
          const parsed = JSON.parse(source);
          moduleCache.set(path, { exports: parsed });
          return parsed;
        }

        const mod = { exports: {} };
        moduleCache.set(path, mod);

        try {
          const isLayout = path === rootLayoutPath;
          const transformed = Babel.transform(source, {
            filename: path,
            presets: [
              ['typescript', { isTSX: path.endsWith('.tsx') || path.endsWith('.jsx'), allExtensions: true }],
              ['react', { runtime: 'classic' }],
            ],
            plugins: ['transform-modules-commonjs'],
          }).code;

        const localRequire = (spec) => {
          if (spec === 'react') return isLayout ? layoutReactCjs : reactCjs;
          if (spec === 'react/jsx-runtime' || spec === 'react/jsx-dev-runtime') return jsxRuntimeCjs;
          if (spec === 'react-dom') return reactDomCjs;
          if (spec === 'react-dom/client') return reactDomClientCjs;
          if (spec === 'next/link') {
            return {
              __esModule: true,
              default: function NextLinkShim({ href, children, onClick, replace: shouldReplace, ...rest }) {
                const router = React.useContext(RouterContext);
                const parsed = parseHref(href);
                const hrefStr = typeof href === 'string' ? href : parsed.pathname + parsed.search;
                const isExternal = /^https?:\\/\\//i.test(hrefStr);
                return React.createElement(
                  'a',
                  Object.assign({}, rest, {
                    href: hrefStr,
                    target: isExternal ? (rest.target || '_blank') : rest.target,
                    rel: isExternal ? (rest.rel || 'noopener noreferrer') : rest.rel,
                    onClick: (ev) => {
                      if (typeof onClick === 'function') onClick(ev);
                      if (ev.defaultPrevented || isExternal) return;
                      ev.preventDefault();
                      if (shouldReplace) router.replace(hrefStr);
                      else router.push(hrefStr);
                    },
                  }),
                  children,
                );
              },
            };
          }
          if (spec === 'next/navigation') {
            return {
              __esModule: true,
              useRouter: () => React.useContext(RouterContext),
              usePathname: () => React.useContext(RouterContext).pathname,
              useSearchParams: () => new URLSearchParams(React.useContext(RouterContext).search),
              useParams: () => React.useContext(RouterContext).params,
              redirect: (url) => {
                if (typeof window.__buddhiNavigate === 'function') window.__buddhiNavigate(url, true);
              },
              notFound: () => {
                throw new Error('NEXT_NOT_FOUND');
              },
            };
          }
          if (spec === 'next/image') {
            return {
              __esModule: true,
              default: function NextImageShim(props) {
                const {
                  src,
                  alt,
                  fill,
                  priority,
                  unoptimized,
                  loader,
                  quality,
                  placeholder,
                  blurDataURL,
                  style,
                  ...rest
                } = props || {};
                const resolvedSrc = typeof src === 'object' && src && src.src ? src.src : src;
                const imgStyle = fill
                  ? Object.assign({ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }, style)
                  : style;
                return React.createElement('img', Object.assign({ src: resolvedSrc, alt: alt || '', style: imgStyle }, rest));
              },
            };
          }
          if (spec === 'next/font/google' || spec === 'next/font/local') return fontProxy;
          if (spec === 'next/head' || spec === 'next/script') {
            return { __esModule: true, default: () => null };
          }
          if (spec === 'next/cache') {
            return {
              __esModule: true,
              revalidatePath: () => {},
              revalidateTag: () => {},
              updateTag: () => {},
              unstable_cache: (fn) => fn,
            };
          }
          if (spec === 'next/headers') {
            return {
              __esModule: true,
              headers: async () => new Headers(),
              cookies: async () => ({
                get: () => undefined,
                getAll: () => [],
                has: () => false,
                set: () => {},
                delete: () => {},
              }),
            };
          }
          if (spec === 'next/server') {
            return {
              __esModule: true,
              NextRequest: NextRequestShim,
              NextResponse: NextResponseShim,
            };
          }
          if (spec === 'clsx') {
            return { __esModule: true, default: clsxShim, clsx: clsxShim };
          }
          if (spec === 'tailwind-merge') {
            return { __esModule: true, twMerge: clsxShim, extendTailwindMerge: () => clsxShim };
          }
          if (spec === 'class-variance-authority') {
            const cvaShim = (base, config) => (props) => {
              const parts = [base];
              if (config && config.variants && props) {
                const defaults = config.defaultVariants || {};
                for (const key of Object.keys(config.variants)) {
                  const val = props[key] !== undefined ? props[key] : defaults[key];
                  if (val !== undefined && config.variants[key][String(val)]) {
                    parts.push(config.variants[key][String(val)]);
                  }
                }
              }
              if (props && props.className) parts.push(props.className);
              if (props && props.class) parts.push(props.class);
              return clsxShim(...parts);
            };
            return { __esModule: true, cva: cvaShim, default: cvaShim, cx: clsxShim };
          }
          if (spec === 'zod') {
            const createZodSchema = () => {
              const schema = {
                parse: (v) => v,
                safeParse: (v) => ({ success: true, data: v }),
                parseAsync: async (v) => v,
                safeParseAsync: async (v) => ({ success: true, data: v }),
                optional: () => schema,
                nullable: () => schema,
                nullish: () => schema,
                default: () => schema,
                min: () => schema,
                max: () => schema,
                length: () => schema,
                email: () => schema,
                url: () => schema,
                uuid: () => schema,
                regex: () => schema,
                trim: () => schema,
                int: () => schema,
                positive: () => schema,
                nonnegative: () => schema,
                refine: () => schema,
                superRefine: () => schema,
                transform: () => schema,
                pipe: () => schema,
                extend: () => schema,
                pick: () => schema,
                omit: () => schema,
                partial: () => schema,
                required: () => schema,
                merge: () => schema,
                array: () => schema,
                describe: () => schema,
                shape: {},
              };
              return schema;
            };
            const zShim = new Proxy(
              {
                string: () => createZodSchema(),
                number: () => createZodSchema(),
                boolean: () => createZodSchema(),
                date: () => createZodSchema(),
                bigint: () => createZodSchema(),
                any: () => createZodSchema(),
                unknown: () => createZodSchema(),
                null: () => createZodSchema(),
                undefined: () => createZodSchema(),
                void: () => createZodSchema(),
                never: () => createZodSchema(),
                literal: () => createZodSchema(),
                enum: () => createZodSchema(),
                nativeEnum: () => createZodSchema(),
                object: () => createZodSchema(),
                array: () => createZodSchema(),
                tuple: () => createZodSchema(),
                record: () => createZodSchema(),
                map: () => createZodSchema(),
                set: () => createZodSchema(),
                union: () => createZodSchema(),
                discriminatedUnion: () => createZodSchema(),
                intersection: () => createZodSchema(),
                coerce: {
                  string: () => createZodSchema(),
                  number: () => createZodSchema(),
                  boolean: () => createZodSchema(),
                  date: () => createZodSchema(),
                },
                ZodError: class ZodError extends Error {
                  constructor(issues = []) {
                    super('ZodError');
                    this.issues = issues;
                  }
                },
              },
              {
                get(target, prop) {
                  if (prop in target) return target[prop];
                  if (prop === '__esModule') return true;
                  return () => createZodSchema();
                },
              },
            );
            return { __esModule: true, z: zShim, default: zShim };
          }
          if (spec === 'lucide-react') return lucideProxy;
          if (spec.endsWith('.css')) return {};

          const candidates = resolveCandidates(path, spec);
          for (const candidate of candidates) {
            const found = findFile(candidate);
            if (found) return loadModule(found);
          }

          console.warn('[Next.js Preview] Unshimmed external package "' + spec + '" imported in ' + path);
          return { __esModule: true, default: {} };
        };

          const fn = new Function('require', 'module', 'exports', 'React', transformed);
          fn(localRequire, mod, mod.exports, isLayout ? layoutReact : React);
          return mod.exports;
        } catch (loadErr) {
          moduleCache.delete(path);
          throw loadErr;
        }
      }

      // Intercept relative /api/* fetch calls and dispatch to VFS route handlers
      if (apiRoutes.length > 0) {
        const origFetch = window.fetch.bind(window);
        window.fetch = async function (input, init) {
          const rawUrl = typeof input === 'string' ? input : (input && input.url ? input.url : '');
          if (rawUrl.startsWith('/api/')) {
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            for (const route of apiRoutes) {
              const params = matchRoutePattern(rawUrl, route.pattern);
              if (params !== null) {
                try {
                  const routeMod = loadModule(route.filePath);
                  const handler = routeMod[method];
                  if (typeof handler !== 'function') {
                    return NextResponseShim.json(
                      { error: 'Method ' + method + ' not allowed' },
                      { status: 405 },
                    );
                  }
                  const req = new NextRequestShim(rawUrl, init);
                  const res = await handler(req, { params: Promise.resolve(params) });
                  return res instanceof Response ? res : NextResponseShim.json(res);
                } catch (err) {
                  console.error('API route error (' + route.filePath + '):', err);
                  return NextResponseShim.json(
                    { error: err && err.message ? err.message : String(err) },
                    { status: 500 },
                  );
                }
              }
            }
          }
          return origFetch(input, init);
        };
      }

      class PreviewErrorBoundary extends React.Component {
        constructor(props) {
          super(props);
          this.state = { error: null };
        }
        static getDerivedStateFromError(error) {
          return { error };
        }
        componentDidCatch(error) {
          console.error(error);
        }
        render() {
          if (this.state.error) {
            const err = this.state.error;
            const detail = err && err.stack ? err.stack : String(err);
            return React.createElement(
              'div',
              {
                style: {
                  margin: '16px',
                  padding: '16px',
                  borderRadius: '8px',
                  border: '1px solid #fecdd3',
                  background: '#fff1f2',
                  color: '#9f1239',
                  fontFamily: 'ui-monospace, monospace',
                  fontSize: '12px',
                },
              },
              React.createElement(
                'div',
                { style: { fontWeight: 700, marginBottom: '8px', fontFamily: 'system-ui, sans-serif', fontSize: '13px' } },
                'Next.js Preview Runtime Error',
              ),
              React.createElement('pre', { style: { margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, detail),
            );
          }
          return this.props.children;
        }
      }

      function isAsyncFunction(fn) {
        return (
          typeof fn === 'function' &&
          ((fn.constructor && fn.constructor.name === 'AsyncFunction') ||
            Object.prototype.toString.call(fn) === '[object AsyncFunction]')
        );
      }

      function isReactComponentType(value) {
        if (typeof value === 'function') return true;
        if (value && typeof value === 'object' && value.$$typeof) return true;
        return false;
      }

      function resolveDefaultComponent(mod) {
        let candidate = mod && mod.default !== undefined ? mod.default : mod;
        if (
          candidate &&
          typeof candidate === 'object' &&
          candidate.__esModule &&
          candidate.default !== undefined
        ) {
          candidate = candidate.default;
        }
        return isReactComponentType(candidate) ? candidate : null;
      }

      function unwrapAsyncComponent(comp) {
        if (isAsyncFunction(comp)) return comp;
        if (comp && typeof comp === 'object') {
          if (comp.$$typeof === Symbol.for('react.memo') && isAsyncFunction(comp.type)) {
            return comp.type;
          }
          if (comp.$$typeof === Symbol.for('react.forward_ref') && isAsyncFunction(comp.render)) {
            return comp.render;
          }
        }
        return null;
      }

      const PROMISE_CHILD_ERROR_RE = /\\[object Promise\\]|async Client Component|suspended while responding/i;

      class PromiseChildFallbackBoundary extends React.Component {
        constructor(props) {
          super(props);
          this.state = { fellBackToAsync: false, passthroughError: null };
        }
        static getDerivedStateFromError(error) {
          const msg = error && error.message ? String(error.message) : String(error || '');
          if (PROMISE_CHILD_ERROR_RE.test(msg)) {
            return { fellBackToAsync: true, passthroughError: null };
          }
          return { fellBackToAsync: false, passthroughError: error };
        }
        componentDidCatch(error) {
          const msg = error && error.message ? String(error.message) : String(error || '');
          if (PROMISE_CHILD_ERROR_RE.test(msg)) {
            if (typeof this.props.onPromiseDetected === 'function') {
              this.props.onPromiseDetected();
            }
          }
        }
        render() {
          if (this.state.passthroughError) {
            throw this.state.passthroughError;
          }
          if (this.state.fellBackToAsync) return null;
          return this.props.children;
        }
      }

      class LayoutErrorBoundary extends React.Component {
        constructor(props) {
          super(props);
          this.state = { failed: false };
        }
        static getDerivedStateFromError() {
          return { failed: true };
        }
        componentDidCatch(error) {
          console.warn('Root layout render failed; falling back to page without layout:', error);
        }
        render() {
          if (this.state.failed) return this.props.fallback;
          return this.props.children;
        }
      }

      function LayoutRunner({ Layout, children }) {
        const asyncLayout = unwrapAsyncComponent(Layout);
        const [asyncState, setAsyncState] = React.useState({ status: 'loading', node: null, error: null });

        React.useEffect(() => {
          if (!asyncLayout) return;
          let cancelled = false;
          setAsyncState({ status: 'loading', node: null, error: null });
          Promise.resolve(asyncLayout({ children }))
            .then((node) => {
              if (!cancelled) setAsyncState({ status: 'ready', node, error: null });
            })
            .catch((error) => {
              if (!cancelled) setAsyncState({ status: 'error', node: null, error });
            });
          return () => {
            cancelled = true;
          };
        }, [asyncLayout, children]);

        if (!asyncLayout) {
          return React.createElement(Layout, null, children);
        }
        if (asyncState.status === 'error') {
          throw asyncState.error;
        }
        if (asyncState.status === 'loading') {
          return children;
        }
        return asyncState.node;
      }

      function PageRunner({ Component, params, searchParams }) {
        const unwrappedAsync = unwrapAsyncComponent(Component);
        const [forcedAsync, setForcedAsync] = React.useState(false);
        const asyncMode = Boolean(unwrappedAsync) || forcedAsync;
        const asyncFn = unwrappedAsync || (forcedAsync && typeof Component === 'function' ? Component : null);
        const [asyncState, setAsyncState] = React.useState({ status: 'loading', node: null, error: null });

        React.useEffect(() => {
          if (!asyncMode || !asyncFn) return;
          let cancelled = false;
          setAsyncState({ status: 'loading', node: null, error: null });
          Promise.resolve(
            asyncFn({
              params: Promise.resolve(params),
              searchParams: Promise.resolve(searchParams),
            }),
          )
            .then((node) => {
              if (!cancelled) setAsyncState({ status: 'ready', node, error: null });
            })
            .catch((error) => {
              if (!cancelled) setAsyncState({ status: 'error', node: null, error });
            });
          return () => {
            cancelled = true;
          };
        }, [asyncMode, asyncFn, params, searchParams]);

        const loadingFallback = React.createElement(
          'div',
          { style: { padding: '24px', fontFamily: 'system-ui', color: '#64748b', fontSize: '13px' } },
          'Rendering page…',
        );

        if (!asyncMode) {
          const syncNode = React.createElement(
            React.Suspense,
            { fallback: loadingFallback },
            React.createElement(Component, {
              params: Promise.resolve(params),
              searchParams: Promise.resolve(searchParams),
            }),
          );
          if (typeof Component === 'function') {
            return React.createElement(
              PromiseChildFallbackBoundary,
              { onPromiseDetected: () => setForcedAsync(true) },
              syncNode,
            );
          }
          return syncNode;
        }
        if (asyncState.status === 'error') {
          throw asyncState.error;
        }
        if (asyncState.status === 'loading') {
          return loadingFallback;
        }
        return asyncState.node;
      }

      function PageLoader({ filePath, params, searchParams, revision }) {
        const pageMod = loadModule(filePath);
        const Page = resolveDefaultComponent(pageMod);
        if (!Page) {
          throw new Error('Default export in ' + filePath + ' is not a React component.');
        }
        return React.createElement(PageRunner, {
          key: filePath + ':' + revision,
          Component: Page,
          params,
          searchParams,
        });
      }

      const initialRouteMatch = pageRoutes.find((r) => r.filePath === ENTRY);
      const initialPathname = initialRouteMatch
        ? initialRouteMatch.pattern
        : appPathToRoutePattern(ENTRY, /(?:^|\\/)page\\.(?:tsx|jsx|ts|js)$/);
      let RootLayoutComponent = null;
      if (rootLayoutPath) {
        try {
          const layoutMod = loadModule(rootLayoutPath);
          const candidate = resolveDefaultComponent(layoutMod);
          if (candidate) RootLayoutComponent = candidate;
        } catch (layoutErr) {
          console.warn('Could not load root layout (' + rootLayoutPath + '):', layoutErr);
        }
      }

      function PreviewApp() {
        const [historyState, setHistoryState] = React.useState({
          stack: [{ pathname: initialPathname, search: '' }],
          index: 0,
          revision: 0,
        });

        const current = historyState.stack[historyState.index] || { pathname: '/', search: '' };

        React.useEffect(() => {
          try {
            window.parent.postMessage(
              {
                type: ${JSON.stringify(FACTORY_PREVIEW_ROUTE_MESSAGE_TYPE)},
                pathname: current.pathname,
                search: current.search,
              },
              '*',
            );
          } catch (_) {}
        }, [current.pathname, current.search]);

        const navigate = React.useCallback((href, replace) => {
          const next = parseHref(href);
          setHistoryState((prev) => {
            const stack = prev.stack.slice(0, prev.index + 1);
            if (replace) {
              stack[stack.length - 1] = next;
              return { stack, index: stack.length - 1, revision: prev.revision + 1 };
            }
            stack.push(next);
            return { stack, index: stack.length - 1, revision: prev.revision + 1 };
          });
        }, []);

        window.__buddhiNavigate = navigate;

        let matchedFile = ENTRY;
        let matchedParams = {};
        let foundMatch = false;
        for (const route of pageRoutes) {
          const p = matchRoutePattern(current.pathname, route.pattern);
          if (p !== null) {
            matchedFile = route.filePath;
            matchedParams = p;
            foundMatch = true;
            break;
          }
        }

        const searchObj = React.useMemo(() => {
          const obj = {};
          const usp = new URLSearchParams(current.search);
          usp.forEach((v, k) => { obj[k] = v; });
          return obj;
        }, [current.search]);

        const routerValue = React.useMemo(
          () => ({
            pathname: current.pathname,
            search: current.search,
            params: matchedParams,
            push: (href) => navigate(href, false),
            replace: (href) => navigate(href, true),
            back: () =>
              setHistoryState((prev) => ({
                stack: prev.stack,
                index: Math.max(0, prev.index - 1),
                revision: prev.revision + 1,
              })),
            refresh: () =>
              setHistoryState((prev) => Object.assign({}, prev, { revision: prev.revision + 1 })),
          }),
          [current.pathname, current.search, matchedParams, navigate],
        );

        let pageElement;
        if (!foundMatch && pageRoutes.length > 0 && current.pathname !== initialPathname) {
          pageElement = React.createElement(
            'div',
            { className: 'mx-auto max-w-md p-8 text-center' },
            React.createElement('h1', { className: 'text-2xl font-bold' }, '404'),
            React.createElement('p', { className: 'mt-2 text-sm text-slate-600' }, 'No page found for ' + current.pathname),
            React.createElement(
              'button',
              {
                type: 'button',
                className: 'mt-4 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white',
                onClick: () => navigate(initialPathname, true),
              },
              'Return Home',
            ),
          );
        } else {
          pageElement = React.createElement(PageLoader, {
            key: matchedFile + ':' + historyState.revision,
            filePath: matchedFile,
            params: matchedParams,
            searchParams: searchObj,
            revision: historyState.revision,
          });
        }

        const pageBoundary = React.createElement(
          PreviewErrorBoundary,
          { key: current.pathname + ':' + historyState.revision },
          pageElement,
        );

        const content = RootLayoutComponent
          ? React.createElement(
              LayoutErrorBoundary,
              { key: 'layout:' + current.pathname + ':' + historyState.revision, fallback: pageBoundary },
              React.createElement(LayoutRunner, { Layout: RootLayoutComponent }, pageBoundary),
            )
          : pageBoundary;

        return React.createElement(
          RouterContext.Provider,
          { value: routerValue },
          content,
        );
      }

      const root = ReactDOM.createRoot(rootEl);
      root.render(React.createElement(PreviewApp));
    } catch (err) {
      renderFatalError('Next.js Preview Boot Failed', err);
    }
  <\/script>
</body>
</html>`;
}

/**
 * Bundles the Software Factory VFS into a self-contained HTML `srcdoc` for live preview
 * inside a sandboxed iframe. Works 100% client-side with zero backend dependencies.
 */
export function buildFactoryLivePreview(
  files: readonly FactoryFileRecord[],
  requestedEntryPath?: string | null,
): FactoryLivePreviewResult {
  const appFiles = files.filter((f) => !isBuddhiDocPath(f.path));
  if (appFiles.length === 0) {
    return {
      mode: 'empty',
      entryPath: null,
      availableEntries: [],
      srcdoc: '',
      warnings: [],
    };
  }

  const fileMap = new Map<string, FactoryFileRecord>();
  for (const file of appFiles) {
    fileMap.set(normalizePreviewPath(file.path), file);
  }

  const baseEntries = listAvailableEntries(appFiles);
  const nextJsPriorityEntries = NEXTJS_ENTRY_PRIORITY.filter((p) => fileMap.has(p));
  const nextJsSubPageEntries = baseEntries
    .filter(
      (p) =>
        !nextJsPriorityEntries.includes(p) &&
        (/(?:^|\/)app\/.*page\.(?:tsx|jsx|ts|js)$/i.test(p) ||
          (/^(?:src\/)?pages\/.*\.(?:tsx|jsx|ts|js)$/i.test(p) &&
            !/^(?:src\/)?pages\/(?:_app|_document|api\/)/i.test(p))),
    )
    .sort();
  const nextJsEntries = [...nextJsPriorityEntries, ...nextJsSubPageEntries];
  const htmlEntries = baseEntries.filter((p) => /\.(?:html|htm)$/i.test(p));

  // For Next.js / React apps, only expose navigable app routes — never raw config/lib files.
  // For HTML apps, only expose HTML entry documents.
  const availableEntries =
    nextJsEntries.length > 0
      ? nextJsEntries
      : htmlEntries.length > 0
        ? htmlEntries
        : baseEntries;
  const warnings: string[] = [];

  if (availableEntries.length === 0) {
    const hasNonWebRuntime = files.some((f) => /\.(?:py|rs)$/i.test(f.path));
    if (hasNonWebRuntime) {
      warnings.push(
        'This project contains non-browser source files (Python/Rust) that cannot be rendered in the Next.js browser preview.',
      );
    }
    return {
      mode: 'empty',
      entryPath: null,
      availableEntries: [],
      srcdoc: '',
      warnings,
    };
  }

  const requestedNorm = requestedEntryPath ? normalizePreviewPath(requestedEntryPath) : null;
  const entryPath =
    requestedNorm && availableEntries.includes(requestedNorm)
      ? requestedNorm
      : availableEntries[0];

  const entryFile = fileMap.get(entryPath)!;
  const lower = entryPath.toLowerCase();

  if (nextJsEntries.length > 0) {
    return {
      mode: 'nextjs-app',
      entryPath,
      availableEntries,
      srcdoc: buildNextJsAppSrcdoc(entryFile, files),
      warnings,
    };
  }

  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    return {
      mode: 'html-app',
      entryPath,
      availableEntries,
      srcdoc: buildHtmlAppSrcdoc(entryFile, files, fileMap, warnings),
      warnings,
    };
  }

  if (lower.endsWith('.svg')) {
    return {
      mode: 'svg',
      entryPath,
      availableEntries,
      srcdoc: buildSvgSrcdoc(entryFile),
      warnings,
    };
  }

  if (lower.endsWith('.md')) {
    return {
      mode: 'markdown',
      entryPath,
      availableEntries,
      srcdoc: buildMarkdownSrcdoc(entryFile),
      warnings,
    };
  }

  return {
    mode: 'module-sandbox',
    entryPath,
    availableEntries,
    srcdoc: buildModuleSandboxSrcdoc(entryFile, files, fileMap, warnings),
    warnings,
  };
}
