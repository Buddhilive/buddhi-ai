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

const NEXTJS_ENTRY_PRIORITY = [
  'src/app/page.tsx',
  'src/app/page.jsx',
  'app/page.tsx',
  'app/page.jsx',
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
    .trim();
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
      // Strip @tailwind directives since Tailwind Play CDN handles utilities
      cssParts.push(f.content.replace(/@tailwind\s+[^;]+;/g, ''));
    } else if (/\.(?:tsx?|jsx?|mjs|json)$/i.test(norm)) {
      vfsPayload[norm] = f.content;
    }
  }

  const entryNorm = normalizePreviewPath(entryFile.path);
  const safeVfsJson = JSON.stringify(vfsPayload).replaceAll('</script>', '<\\/script>');
  const safeCss = cssParts.join('\n').replaceAll('</style>', '<\\/style>');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Next.js 16 Live Preview</title>
  <script src="https://cdn.tailwindcss.com"><\/script>
  <script crossorigin src="https://unpkg.com/react@19/umd/react.production.min.js"><\/script>
  <script crossorigin src="https://unpkg.com/react-dom@19/umd/react-dom.production.min.js"><\/script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"><\/script>
  <style>${safeCss}</style>
  <script>
    (function () {
      const TYPE = ${JSON.stringify(FACTORY_PREVIEW_MESSAGE_TYPE)};
      const send = (level, args) => {
        try {
          const message = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
          parent.postMessage({ type: TYPE, level, message, timestamp: Date.now() }, '*');
        } catch {}
      };
      for (const level of ['log', 'info', 'warn', 'error']) {
        const orig = console[level].bind(console);
        console[level] = (...args) => { orig(...args); send(level, args); };
      }
      window.addEventListener('error', (e) => send('error', [e.message || 'Runtime error']));
      window.addEventListener('unhandledrejection', (e) => send('error', [String(e.reason || 'Unhandled rejection')]));
    })();
  <\/script>
</head>
<body class="min-h-screen bg-slate-50 text-slate-900 antialiased">
  <div id="__next">
    <div style="padding:24px;font-family:system-ui;color:#64748b;font-size:13px;">Booting Next.js 16 browser preview…</div>
  </div>
  <script>
    (function () {
      const VFS = ${safeVfsJson};
      const ENTRY = ${JSON.stringify(entryNorm)};
      const moduleCache = new Map();

      function resolvePath(fromPath, spec) {
        if (spec.startsWith('@/')) return 'src/' + spec.slice(2);
        if (!spec.startsWith('.')) return null;
        const base = fromPath.includes('/') ? fromPath.split('/').slice(0, -1) : [];
        for (const part of spec.split('/')) {
          if (!part || part === '.') continue;
          if (part === '..') base.pop();
          else base.push(part);
        }
        return base.join('/');
      }

      function findFile(base) {
        if (VFS[base] !== undefined) return base;
        for (const ext of ['.tsx', '.ts', '.jsx', '.js', '.json']) {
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

        const transformed = Babel.transform(source, {
          filename: path,
          presets: [
            ['typescript', { isTSX: path.endsWith('.tsx') || path.endsWith('.jsx'), allExtensions: true }],
            ['react', { runtime: 'classic' }],
          ],
          plugins: ['transform-modules-commonjs'],
        }).code;

        const localRequire = (spec) => {
          if (spec === 'react') return window.React;
          if (spec === 'react-dom' || spec === 'react-dom/client') return window.ReactDOM;
          if (spec === 'next/link') {
            return {
              __esModule: true,
              default: ({ href, children, ...rest }) =>
                window.React.createElement('a', { href: typeof href === 'string' ? href : '#', ...rest }, children),
            };
          }
          if (spec === 'next/navigation') {
            return {
              useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {}, refresh: () => {} }),
              usePathname: () => '/',
              useSearchParams: () => new URLSearchParams(),
              redirect: () => {},
            };
          }
          if (spec === 'next/cache') {
            return { revalidatePath: () => {}, revalidateTag: () => {} };
          }
          if (spec.endsWith('.css')) return {};
          const resolved = resolvePath(path, spec);
          if (resolved) {
            const found = findFile(resolved);
            if (found) return loadModule(found);
          }
          return {};
        };

        const fn = new Function('require', 'module', 'exports', 'React', transformed);
        fn(localRequire, mod, mod.exports, window.React);
        return mod.exports;
      }

      try {
        const pageMod = loadModule(ENTRY);
        const Page = pageMod.default || pageMod;
        const root = window.ReactDOM.createRoot(document.getElementById('__next'));
        if (typeof Page === 'function') {
          const result = Page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) });
          if (result && typeof result.then === 'function') {
            result.then((el) => root.render(el)).catch((err) => {
              console.error(err);
              root.render(window.React.createElement('pre', { className: 'p-4 text-xs text-rose-600' }, String(err)));
            });
          } else {
            root.render(window.React.createElement(Page));
          }
        }
      } catch (err) {
        console.error(err);
        document.getElementById('__next').innerHTML =
          '<pre style="padding:16px;color:#e11d48;font-family:monospace;font-size:12px;white-space:pre-wrap;">' +
          String(err && err.stack ? err.stack : err) + '</pre>';
      }
    })();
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
  if (files.length === 0) {
    return {
      mode: 'empty',
      entryPath: null,
      availableEntries: [],
      srcdoc: '',
      warnings: [],
    };
  }

  const fileMap = new Map<string, FactoryFileRecord>();
  for (const file of files) {
    fileMap.set(normalizePreviewPath(file.path), file);
  }

  const baseEntries = listAvailableEntries(files);
  const nextJsEntries = NEXTJS_ENTRY_PRIORITY.filter((p) => fileMap.has(p));
  const availableEntries = [
    ...nextJsEntries,
    ...baseEntries.filter((p) => !nextJsEntries.includes(p)),
  ];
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

  if (nextJsEntries.includes(entryPath) || /(?:^|\/)app\/.*page\.(?:tsx|jsx)$/.test(lower)) {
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
