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
  /\b(useState|useEffect|useRef|useReducer|useContext|useCallback|useMemo|useActionState|useTransition|useOptimistic)\s*\(/;

const IMPORT_SPECIFIER_RE =
  /(?:import\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?|export\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})\s+from\s+)['"]([^'"]+)['"]/g;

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

function checkBalancedDelimiters(source: string): { line: number; message: string } | null {
  const stack: Array<{ ch: string; line: number }> = [];
  let line = 1;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1] ?? '';

    if (ch === '\n') {
      line++;
      inLineComment = false;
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

    if (ch === '{' || ch === '(' || ch === '[') {
      stack.push({ ch, line });
    } else if (ch === '}' || ch === ')' || ch === ']') {
      const expected = ch === '}' ? '{' : ch === ')' ? '(' : '[';
      const top = stack.pop();
      if (!top || top.ch !== expected) {
        return { line, message: `Unexpected closing '${ch}'` };
      }
    }
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    return { line: unclosed.line, message: `Unclosed '${unclosed.ch}'` };
  }
  return null;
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

    // 1. Balanced delimiter / syntax check
    const balanceErr = checkBalancedDelimiters(content);
    if (balanceErr) {
      diagnostics.push({
        file: file.path,
        line: balanceErr.line,
        code: 'TS1005',
        message: balanceErr.message,
      });
    }

    // 2. Relative, `@/`, primitive-type hallucination, & unlisted package import check
    IMPORT_SPECIFIER_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = IMPORT_SPECIFIER_RE.exec(content)) !== null) {
      const specifier = match[1];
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

    // 3. Next.js 16 App Router RSC vs Client Component check
    if (
      file.path.endsWith('.tsx') &&
      (file.path.startsWith('src/app/') || file.path.startsWith('src/components/')) &&
      CLIENT_HOOK_RE.test(content)
    ) {
      const firstLine = content.trimStart().split('\n')[0]?.trim() ?? '';
      if (!/^['"]use client['"];?$/.test(firstLine)) {
        diagnostics.push({
          file: file.path,
          line: 1,
          code: 'NEXT_RSC_01',
          message:
            'File uses React client hooks but is missing the `"use client";` directive on line 1.',
        });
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

    // 7. Duplicate top-level declarations (common SLM copy/paste hallucination)
    const seenTopLevel = new Map<string, number>();
    const topLevelDeclRe =
      /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?(?:interface|type|function|class|const|let|var|enum)\s+([A-Za-z_$][\w$]*)\b/gm;
    let declMatch: RegExpExecArray | null;
    while ((declMatch = topLevelDeclRe.exec(content)) !== null) {
      const name = declMatch[1];
      const line = content.slice(0, declMatch.index).split('\n').length;
      const prevLine = seenTopLevel.get(name);
      if (prevLine !== undefined) {
        diagnostics.push({
          file: file.path,
          line,
          code: 'TS2300',
          message: `Duplicate identifier '${name}' (already declared on line ${prevLine}). Remove the duplicate declaration.`,
        });
      } else {
        seenTopLevel.set(name, line);
      }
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
