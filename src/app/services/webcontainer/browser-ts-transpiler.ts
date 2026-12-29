/**
 * Zero-dependency, lightweight TypeScript + JSX + ESM-to-CommonJS transpiler
 * for executing `.ts`, `.tsx`, `.mjs`, and `.jsx` files inside the in-browser
 * Rust WASM WebContainer worker without external npm installs.
 */

export interface TranspileOptions {
  readonly filename?: string;
}

/**
 * Strips TypeScript type-only syntax and rewrites ESM `import`/`export`
 * statements (and basic JSX in `.tsx`/`.jsx` files) to CommonJS so the code
 * can execute inside `new Function(...)` in `node-stdlib-shims.ts`.
 */
export function transpileTsEsmToCjs(source: string, options?: TranspileOptions): string {
  const filename = options?.filename ?? '';
  const isJsx = /\.(?:tsx|jsx)$/i.test(filename);
  const isTs = /\.(?:ts|tsx|mts|cts)$/i.test(filename) || filename === '';

  let code = source;

  // 1. Strip UTF-8 BOM & normalize line endings
  if (code.charCodeAt(0) === 0xfeff) {
    code = code.slice(1);
  }
  code = code.replace(/\r\n/g, '\n');

  // 2. Rewrite ESM imports & exports BEFORE stripping TS types so `import { a as b }`
  //    is not confused with TS `expr as Type`.
  let hasEsmExport = false;
  let importCounter = 0;

  // 2a. Strip `import type ...` and `export type { ... }`
  code = code.replace(
    /^[ \t]*import[ \t]+type\b[\s\S]*?from[ \t]+['"][^'"]+['"][ \t]*;?[ \t]*$/gm,
    '',
  );
  code = code.replace(
    /^[ \t]*export[ \t]+type[ \t]*\{[\s\S]*?\}(?:[ \t]+from[ \t]+['"][^'"]+['"])?[ \t]*;?[ \t]*$/gm,
    '',
  );

  // 2b. Rewrite side-effect imports: `import 'pkg';`
  code = code.replace(
    /^[ \t]*import[ \t]+(['"][^'"]+['"])[ \t]*;?[ \t]*$/gm,
    (_m, spec: string) => `require(${spec});`,
  );

  // 2c. Rewrite general ESM imports:
  //   import Default from 'mod'
  //   import * as Ns from 'mod'
  //   import { a, type B, c as d } from 'mod'
  //   import Default, { a, b as c } from 'mod'
  //   import Default, * as Ns from 'mod'
  code = code.replace(
    /^[ \t]*import[ \t]+([\s\S]*?)[ \t]+from[ \t]+(['"][^'"]+['"])[ \t]*;?[ \t]*$/gm,
    (_match, clauseRaw: string, spec: string) => {
      const clause = clauseRaw.trim();
      const idx = importCounter++;
      const modVar = `__imp_${idx}`;

      // Namespace only: `* as Ns`
      const nsOnly = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(clause);
      if (nsOnly) {
        return `const ${nsOnly[1]} = require(${spec});`;
      }

      // Named only: `{ ... }`
      if (clause.startsWith('{') && clause.endsWith('}')) {
        const bindings = parseNamedImportBindings(clause.slice(1, -1));
        if (bindings.length === 0) return '';
        return `const { ${bindings.join(', ')} } = require(${spec});`;
      }

      // Default + named or default + namespace
      const commaIdx = clause.indexOf(',');
      if (commaIdx !== -1) {
        const defaultName = clause.slice(0, commaIdx).trim();
        const rest = clause.slice(commaIdx + 1).trim();
        const lines = [
          `const ${modVar} = require(${spec});`,
          `const ${defaultName} = ${modVar} && ${modVar}.__esModule ? ${modVar}.default : ${modVar};`,
        ];
        const restNs = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(rest);
        if (restNs) {
          lines.push(`const ${restNs[1]} = ${modVar};`);
        } else if (rest.startsWith('{') && rest.endsWith('}')) {
          const bindings = parseNamedImportBindings(rest.slice(1, -1));
          if (bindings.length > 0) {
            lines.push(`const { ${bindings.join(', ')} } = ${modVar};`);
          }
        }
        return lines.join('\n');
      }

      // Default only: `Foo`
      if (/^[A-Za-z_$][\w$]*$/.test(clause)) {
        return `const ${modVar} = require(${spec}); const ${clause} = ${modVar} && ${modVar}.__esModule ? ${modVar}.default : ${modVar};`;
      }

      return '';
    },
  );

  // 2d. Strip TS `export interface`, `interface`, `export type X = ...`, `type X = ...`, `declare ...`
  if (isTs) {
    code = stripTypeDeclarations(code);
  }

  // 2e. Rewrite ESM exports
  // `export * from 'mod';`
  code = code.replace(
    /^[ \t]*export[ \t]+\*[ \t]+from[ \t]+(['"][^'"]+['"])[ \t]*;?[ \t]*$/gm,
    (_m, spec: string) => {
      hasEsmExport = true;
      return `Object.assign(exports, require(${spec}));`;
    },
  );

  // `export * as Ns from 'mod';`
  code = code.replace(
    /^[ \t]*export[ \t]+\*[ \t]+as[ \t]+([A-Za-z_$][\w$]*)[ \t]+from[ \t]+(['"][^'"]+['"])[ \t]*;?[ \t]*$/gm,
    (_m, name: string, spec: string) => {
      hasEsmExport = true;
      return `exports.${name} = require(${spec});`;
    },
  );

  // `export { a, b as c } from 'mod';`
  code = code.replace(
    /^[ \t]*export[ \t]*\{([\s\S]*?)\}[ \t]+from[ \t]+(['"][^'"]+['"])[ \t]*;?[ \t]*$/gm,
    (_m, inner: string, spec: string) => {
      hasEsmExport = true;
      const idx = importCounter++;
      const modVar = `__re_${idx}`;
      const pairs = parseNamedExportPairs(inner);
      if (pairs.length === 0) return '';
      const assigns = pairs.map(([local, exported]) => `exports.${exported} = ${modVar}.${local};`);
      return `const ${modVar} = require(${spec}); ${assigns.join(' ')}`;
    },
  );

  // `export { a, b as c };`
  code = code.replace(
    /^[ \t]*export[ \t]*\{([\s\S]*?)\}[ \t]*;?[ \t]*$/gm,
    (_m, inner: string) => {
      hasEsmExport = true;
      const pairs = parseNamedExportPairs(inner);
      return pairs.map(([local, exported]) => `exports.${exported} = ${local};`).join(' ');
    },
  );

  // `export default async function Name` / `export default function Name` / `export default class Name`
  code = code.replace(
    /^[ \t]*export[ \t]+default[ \t]+(async[ \t]+)?(function|class)[ \t]+([A-Za-z_$][\w$]*)/gm,
    (_m, asyncKw: string | undefined, kind: string, name: string) => {
      hasEsmExport = true;
      return `exports.default = ${asyncKw ?? ''}${kind} ${name}`;
    },
  );

  // `export default ...`
  code = code.replace(/^[ \t]*export[ \t]+default[ \t]+/gm, () => {
    hasEsmExport = true;
    return 'exports.default = ';
  });

  // Collect exported declaration names (`export const/let/var/function/class/enum`)
  const exportedNames: string[] = [];
  code = code.replace(
    /^[ \t]*export[ \t]+(async[ \t]+)?(function|class|const|let|var)[ \t]+([A-Za-z_$][\w$]*)/gm,
    (_m, asyncKw: string | undefined, kind: string, name: string) => {
      hasEsmExport = true;
      exportedNames.push(name);
      return `${asyncKw ?? ''}${kind} ${name}`;
    },
  );

  // 3. Strip remaining TypeScript syntax (annotations, `as`, `satisfies`, generics, `readonly`, `enum`)
  if (isTs) {
    code = stripInlineTypeScript(code);
  }

  // 4. Transpile basic JSX in `.tsx` / `.jsx` files
  if (isJsx) {
    code = transpileBasicJsx(code);
  }

  // 5. Append named export assignments & `__esModule` marker
  const prefix = hasEsmExport
    ? `Object.defineProperty(exports, '__esModule', { value: true });\n`
    : '';
  const suffix =
    exportedNames.length > 0
      ? `\n${exportedNames.map((n) => `exports.${n} = ${n};`).join('\n')}\n`
      : '';

  return `${prefix}${code}${suffix}`;
}

function parseNamedImportBindings(inner: string): string[] {
  const result: string[] = [];
  for (const rawPart of inner.split(',')) {
    const part = rawPart.trim();
    if (!part) continue;
    // Skip inline `type Foo` or `type Foo as Bar`
    if (/^type\s+/.test(part)) continue;
    const asMatch = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(part);
    if (asMatch) {
      result.push(`${asMatch[1]}: ${asMatch[2]}`);
    } else if (/^[A-Za-z_$][\w$]*$/.test(part)) {
      result.push(part);
    }
  }
  return result;
}

function parseNamedExportPairs(inner: string): Array<[string, string]> {
  const result: Array<[string, string]> = [];
  for (const rawPart of inner.split(',')) {
    const part = rawPart.trim();
    if (!part || /^type\s+/.test(part)) continue;
    const asMatch = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(part);
    if (asMatch) {
      result.push([asMatch[1], asMatch[2]]);
    } else if (/^[A-Za-z_$][\w$]*$/.test(part)) {
      result.push([part, part]);
    }
  }
  return result;
}

/**
 * Strips top-level and nested `interface ... { ... }`, `type ... = ...;`,
 * and `declare ...` blocks using brace/delimiter balancing so multiline
 * interfaces and object type aliases are cleanly removed.
 */
function stripTypeDeclarations(source: string): string {
  let out = '';
  let i = 0;
  const len = source.length;

  const isLineStart = (idx: number): boolean => {
    let j = idx - 1;
    while (j >= 0 && (source[j] === ' ' || source[j] === '\t')) j--;
    return j < 0 || source[j] === '\n' || source[j] === ';';
  };

  while (i < len) {
    // Preserve strings & comments verbatim
    const ch = source[i];
    const next = source[i + 1] ?? '';
    if (ch === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? len : end + 1;
      out += source.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? len : end + 2;
      out += source.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const stop = skipQuoted(source, i);
      out += source.slice(i, stop);
      i = stop;
      continue;
    }

    if (isLineStart(i)) {
      const rest = source.slice(i);

      // `export interface Name ... { ... }` or `interface Name ... { ... }`
      const ifaceMatch = /^(?:export[ \t]+)?(?:declare[ \t]+)?interface[ \t]+[A-Za-z_$][\w$]*/.exec(rest);
      if (ifaceMatch) {
        const braceIdx = source.indexOf('{', i + ifaceMatch[0].length);
        if (braceIdx !== -1) {
          const endBrace = findMatchingDelimiter(source, braceIdx, '{', '}');
          if (endBrace !== -1) {
            // Preserve newlines for accurate stack traces
            out += source.slice(i, endBrace + 1).replace(/[^\n]/g, '');
            i = endBrace + 1;
            continue;
          }
        }
      }

      // `export type Name<T> = ...;` or `type Name = ...;`
      const typeMatch = /^(?:export[ \t]+)?(?:declare[ \t]+)?type[ \t]+[A-Za-z_$][\w$]*(?:<[^>=]*>)?[ \t]*=/.exec(rest);
      if (typeMatch) {
        const endStmt = findTypeAliasEnd(source, i + typeMatch[0].length);
        out += source.slice(i, endStmt).replace(/[^\n]/g, '');
        i = endStmt;
        continue;
      }

      // `declare const/let/var/function/module/global ...`
      const declareMatch = /^declare[ \t]+(?:const|let|var|function|class|namespace|module|global)\b/.exec(rest);
      if (declareMatch) {
        const endStmt = findTypeAliasEnd(source, i + declareMatch[0].length);
        out += source.slice(i, endStmt).replace(/[^\n]/g, '');
        i = endStmt;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out;
}

function skipQuoted(src: string, start: number): number {
  const quote = src[start];
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === '\\') {
      i += 2;
      continue;
    }
    if (src[i] === quote) return i + 1;
    i++;
  }
  return src.length;
}

function findMatchingDelimiter(src: string, openIdx: number, open: string, close: string): number {
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1] ?? '';
    if (ch === '/' && next === '/') {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(src, i);
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

function findTypeAliasEnd(src: string, start: number): number {
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1] ?? '';
    if (ch === '/' && next === '/') {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(src, i);
      continue;
    }
    if (ch === '{') braceDepth++;
    else if (ch === '}') {
      if (braceDepth > 0) braceDepth--;
      if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
        // Check if followed by `;` or newline (not `|` or `&`)
        let k = i + 1;
        while (k < src.length && (src[k] === ' ' || src[k] === '\t')) k++;
        if (src[k] === ';') return k + 1;
        if (src[k] === '\n' || k >= src.length) return k;
      }
    } else if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === ';' && braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      return i + 1;
    } else if (ch === '\n' && braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      // Peek next non-whitespace token; if it's `|` or `&`, continue multiline union/intersection
      let k = i + 1;
      while (k < src.length && (src[k] === ' ' || src[k] === '\t' || src[k] === '\n')) k++;
      if (src[k] !== '|' && src[k] !== '&') {
        return i;
      }
    }
    i++;
  }
  return src.length;
}

/**
 * Strips inline TypeScript annotations (variable types, function param/return types,
 * `as Type`, `satisfies Type`, `readonly`, class access modifiers) while leaving
 * string literals and comments untouched.
 */
function stripInlineTypeScript(source: string): string {
  // Mask string literals and comments so regexes never mutate them
  const slots: string[] = [];
  const mask = (text: string): string => {
    const id = slots.length;
    slots.push(text);
    return `__TS_MASK_${id}__`;
  };

  let masked = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1] ?? '';
    if (ch === '/' && next === '/') {
      const nl = source.indexOf('\n', i);
      const end = nl === -1 ? source.length : nl;
      masked += mask(source.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      masked += mask(source.slice(i, stop));
      i = stop;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const stop = skipQuoted(source, i);
      masked += mask(source.slice(i, stop));
      i = stop;
      continue;
    }
    masked += ch;
    i++;
  }

  // 1. Strip `as const`, `as Type`, `satisfies Type`
  masked = masked.replace(
    /\s+(?:as|satisfies)\s+(?:const|unknown|any|never|string|number|boolean|null|undefined|void|object|[A-Z][\w$.]*(?:<[^>()=;,\n]*>)?(?:\[\])*)/g,
    '',
  );

  // 2. Strip generic parameter lists on function declarations: `function foo<T extends X>(...)`
  masked = masked.replace(
    /\b(function\s+[A-Za-z_$][\w$]*)\s*<[^>()\n]+>\s*\(/g,
    '$1(',
  );

  // 3. Strip variable type annotations: `const x: Type =` / `let y: Type =` / `const x: { a: string } =`
  masked = masked.replace(
    /\b(const|let|var)\s+([A-Za-z_$][\w$]*)\s*:\s*(?:readonly\s+)?(?:[A-Za-z_$][\w$.]*(?:<[^=;\n]*>)?(?:\[\])*(?:\s*\|\s*(?:readonly\s+)?[A-Za-z_$][\w$.]*(?:<[^=;\n]*>)?(?:\[\])*)*)\s*(?=[=;])/g,
    '$1 $2 ',
  );

  // 4. Strip function return type annotations before `{` or `=>`
  masked = masked.replace(
    /\)\s*:\s*(?:readonly\s+)?(?:[A-Za-z_$][\w$.]*(?:<[^=>{}\n]*>)?(?:\[\])*(?:\s*\|\s*(?:readonly\s+)?[A-Za-z_$][\w$.]*(?:<[^=>{}\n]*>)?(?:\[\])*)*)\s*(\{|=>)/g,
    ') $1',
  );

  // 5. Strip typed parameters ONLY inside actual function/arrow parameter lists
  //    (avoids mutating object literals like `{ id: '1', name: 'Espresso' }`).
  masked = stripFunctionParameterTypes(masked);

  // 6. Strip `readonly ` / `public ` / `private ` / `protected ` modifiers in params/classes
  masked = masked.replace(/\b(?:readonly|public|private|protected)\s+(?=[A-Za-z_$][\w$]*\s*[:=,(])/g, '');

  // Unmask strings & comments
  return masked.replace(/__TS_MASK_(\d+)__/g, (_m, idx: string) => slots[Number(idx)] ?? '');
}

/**
 * Strips TypeScript parameter type annotations inside `function(...)` and `(...) =>`
 * parameter lists, supporting both identifier params (`a?: string`) and destructured
 * params (`{ name, price }: Props`).
 */
function stripFunctionParameterTypes(code: string): string {
  const TYPE_EXPR =
    /(?:readonly\s+)?(?:\{[^}]*\}|\[[^\]]*\]|[A-Za-z_$][\w$.]*(?:<[^),=\n]*>)?(?:\[\])*)(?:\s*[|&]\s*(?:readonly\s+)?(?:\{[^}]*\}|\[[^\]]*\]|[A-Za-z_$][\w$.]*(?:<[^),=\n]*>)?(?:\[\])*))*/;

  const stripParamList = (rawParams: string): string => {
    // Split top-level comma-separated parameters respecting nested `{}`, `[]`, `()`, `<>`
    const params: string[] = [];
    let start = 0;
    let brace = 0;
    let bracket = 0;
    let paren = 0;
    let angle = 0;
    for (let i = 0; i < rawParams.length; i++) {
      const ch = rawParams[i];
      if (ch === '{') brace++;
      else if (ch === '}') brace = Math.max(0, brace - 1);
      else if (ch === '[') bracket++;
      else if (ch === ']') bracket = Math.max(0, bracket - 1);
      else if (ch === '(') paren++;
      else if (ch === ')') paren = Math.max(0, paren - 1);
      else if (ch === '<') angle++;
      else if (ch === '>') angle = Math.max(0, angle - 1);
      else if (ch === ',' && brace === 0 && bracket === 0 && paren === 0 && angle === 0) {
        params.push(rawParams.slice(start, i));
        start = i + 1;
      }
    }
    params.push(rawParams.slice(start));

    const cleanedParams = params.map((param) => {
      // Find top-level `:` before any top-level `=`
      let b = 0;
      let br = 0;
      let p = 0;
      let colonIdx = -1;
      let eqIdx = -1;
      for (let i = 0; i < param.length; i++) {
        const ch = param[i];
        if (ch === '{') b++;
        else if (ch === '}') b = Math.max(0, b - 1);
        else if (ch === '[') br++;
        else if (ch === ']') br = Math.max(0, br - 1);
        else if (ch === '(') p++;
        else if (ch === ')') p = Math.max(0, p - 1);
        else if (b === 0 && br === 0 && p === 0) {
          if (ch === ':' && colonIdx === -1) {
            colonIdx = i;
          } else if (ch === '=' && param[i + 1] !== '>' && eqIdx === -1) {
            eqIdx = i;
            break;
          }
        }
      }
      if (colonIdx === -1) {
        return param.replace(/([A-Za-z_$][\w$]*)\?(?=\s*$)/, '$1');
      }
      const lhs = param.slice(0, colonIdx).replace(/\?\s*$/, '');
      const typePart = (eqIdx === -1 ? param.slice(colonIdx + 1) : param.slice(colonIdx + 1, eqIdx)).trim();
      if (!TYPE_EXPR.test(typePart) || typePart.startsWith('__TS_MASK_')) {
        return param;
      }
      const rhs = eqIdx === -1 ? '' : ` ${param.slice(eqIdx).trimStart()}`;
      return `${lhs}${rhs}`;
    });

    return cleanedParams.join(',');
  };

  let out = '';
  let i = 0;
  while (i < code.length) {
    // Match `function [name](...)` or method/arrow `(...) =>`
    const fnHead = /^function(?:\s+[A-Za-z_$][\w$]*)?\s*\(/.exec(code.slice(i));
    if (fnHead) {
      const openParen = i + fnHead[0].length - 1;
      const closeParen = findMatchingDelimiter(code, openParen, '(', ')');
      if (closeParen !== -1) {
        out += code.slice(i, openParen + 1);
        out += stripParamList(code.slice(openParen + 1, closeParen));
        out += ')';
        i = closeParen + 1;
        continue;
      }
    }

    if (code[i] === '(') {
      const closeParen = findMatchingDelimiter(code, i, '(', ')');
      if (closeParen !== -1) {
        // Check if followed by `=>` (possibly after whitespace)
        const after = code.slice(closeParen + 1);
        if (/^\s*=>/.test(after)) {
          out += '(';
          out += stripParamList(code.slice(i + 1, closeParen));
          out += ')';
          i = closeParen + 1;
          continue;
        }
      }
    }

    out += code[i];
    i++;
  }
  return out;
}

/**
 * Lightweight JSX -> `React.createElement` transpiler for basic component rendering
 * inside the browser test runner.
 */
function transpileBasicJsx(source: string): string {
  // Handle JSX fragments `<>...</>` -> `React.createElement(React.Fragment, null, ...)`
  let code = source.replace(/<>/g, '<React.Fragment>').replace(/<\/>/g, '</React.Fragment>');

  const jsxSlots: string[] = [];
  const stashJsx = (expr: string): string => {
    const id = jsxSlots.length;
    jsxSlots.push(expr);
    return `__JSX_NODE_${id}__`;
  };

  // Iteratively replace innermost JSX elements (self-closing and paired tags)
  const selfClosingRe = /<([A-Za-z_$][\w$.]*)((?:\s+[^<>]*?)?)\s*\/>/g;
  const pairedRe = /<([A-Za-z_$][\w$.]*)((?:\s+[^<>]*?)?)>([^<>]*)<\/\1>/g;

  for (let pass = 0; pass < 24; pass++) {
    let changed = false;
    code = code.replace(selfClosingRe, (_m, tag: string, attrs: string) => {
      changed = true;
      const tagExpr = /^[a-z]/.test(tag) ? JSON.stringify(tag) : tag;
      return stashJsx(`React.createElement(${tagExpr}, ${parseJsxAttrs(attrs)})`);
    });
    code = code.replace(pairedRe, (_m, tag: string, attrs: string, body: string) => {
      changed = true;
      const tagExpr = /^[a-z]/.test(tag) ? JSON.stringify(tag) : tag;
      const children = parseJsxChildren(body);
      const childSuffix = children.length > 0 ? `, ${children.join(', ')}` : '';
      return stashJsx(`React.createElement(${tagExpr}, ${parseJsxAttrs(attrs)}${childSuffix})`);
    });
    if (!changed) break;
  }

  // Recursively expand stashed JSX placeholders back to React.createElement expressions
  for (let pass = 0; pass < 24 && code.includes('__JSX_NODE_'); pass++) {
    code = code.replace(/__JSX_NODE_(\d+)__/g, (_m, idx: string) => jsxSlots[Number(idx)] ?? 'null');
  }

  // Ensure React is in scope for automatic-runtime TSX files that don't explicitly import React
  if (jsxSlots.length > 0 && !/\b(?:const|let|var)\s+React\b/.test(code)) {
    code = `var React = typeof React !== 'undefined' ? React : require('react');\n${code}`;
  }

  return code;
}

function parseJsxAttrs(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'null';
  const props: string[] = [];
  let i = 0;
  while (i < trimmed.length) {
    while (i < trimmed.length && /\s/.test(trimmed[i])) i++;
    if (i >= trimmed.length) break;

    // Spread `{...props}`
    if (trimmed.startsWith('{...', i)) {
      const end = findMatchingDelimiter(trimmed, i, '{', '}');
      if (end !== -1) {
        props.push(trimmed.slice(i + 1, end).trim());
        i = end + 1;
        continue;
      }
    }

    // Prop name
    const nameStart = i;
    while (i < trimmed.length && /[A-Za-z0-9_$-]/.test(trimmed[i])) i++;
    const name = trimmed.slice(nameStart, i);
    if (!name) {
      i++;
      continue;
    }
    const key = /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);

    while (i < trimmed.length && /\s/.test(trimmed[i])) i++;
    if (trimmed[i] !== '=') {
      props.push(`${key}: true`);
      continue;
    }
    i++; // skip '='
    while (i < trimmed.length && /\s/.test(trimmed[i])) i++;

    if (trimmed[i] === '"' || trimmed[i] === "'") {
      const end = skipQuoted(trimmed, i);
      props.push(`${key}: ${trimmed.slice(i, end)}`);
      i = end;
    } else if (trimmed[i] === '{') {
      const end = findMatchingDelimiter(trimmed, i, '{', '}');
      if (end !== -1) {
        props.push(`${key}: (${trimmed.slice(i + 1, end).trim()})`);
        i = end + 1;
      } else {
        i++;
      }
    }
  }
  return props.length > 0 ? `{ ${props.join(', ')} }` : 'null';
}

function parseJsxChildren(body: string): string[] {
  const children: string[] = [];
  let i = 0;
  let textBuf = '';

  const flushText = () => {
    const parts = textBuf.split(/(__JSX_NODE_\d+__)/g);
    for (const part of parts) {
      if (!part) continue;
      if (/^__JSX_NODE_\d+__$/.test(part)) {
        children.push(part);
      } else {
        const cleaned = part.replace(/\s+/g, ' ').trim();
        if (cleaned) children.push(JSON.stringify(cleaned));
      }
    }
    textBuf = '';
  };

  while (i < body.length) {
    if (body[i] === '{') {
      flushText();
      const end = findMatchingDelimiter(body, i, '{', '}');
      if (end !== -1) {
        const expr = body.slice(i + 1, end).trim();
        if (expr) children.push(expr);
        i = end + 1;
        continue;
      }
    }
    textBuf += body[i];
    i++;
  }
  flushText();
  return children;
}
