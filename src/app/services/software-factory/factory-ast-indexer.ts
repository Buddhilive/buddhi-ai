import type { PGlite } from '@electric-sql/pglite';
import { Language, Parser, type Node as SyntaxNode } from 'web-tree-sitter';
import type {
  FactoryAstEdgeRecord,
  FactoryAstIndexResult,
  FactoryAstRelation,
  FactoryAstStatus,
  FactoryAstSymbolKind,
  FactoryAstSymbolRecord,
  FactoryAstSyntaxError,
  FactoryFileRecord,
} from './factory.types';

export type SupportedGrammarLanguage =
  | 'typescript'
  | 'tsx'
  | 'javascript'
  | 'python'
  | 'json'
  | 'html'
  | 'css';

export interface TreeSitterLoaderOptions {
  /** URL or path to `web-tree-sitter.wasm` (browser defaults to `/assets/grammars/web-tree-sitter.wasm`). */
  readonly runtimeWasmPath?: string;
  /** Custom loader returning grammar `.wasm` bytes or URL for a supported language. */
  readonly loadGrammar?: (lang: SupportedGrammarLanguage) => Promise<Uint8Array | string>;
}

export interface ParsedFileAst {
  readonly filePath: string;
  readonly language: SupportedGrammarLanguage;
  readonly astStatus: FactoryAstStatus;
  readonly syntaxErrors?: readonly FactoryAstSyntaxError[];
  readonly symbols: readonly ParsedSymbol[];
  readonly imports: readonly string[];
  readonly heritage: readonly { readonly symbolName: string; readonly target: string; readonly relation: 'EXTENDS' | 'IMPLEMENTS' }[];
  readonly calls: readonly { readonly callerSymbol: string; readonly calleeName: string }[];
}

export interface ParsedSymbol {
  readonly symbolName: string;
  readonly symbolKind: FactoryAstSymbolKind;
  readonly signature: string;
  readonly startLine: number;
  readonly endLine: number;
}

let parserInitPromise: Promise<void> | null = null;
let sharedParser: Parser | null = null;
const languageCache = new Map<SupportedGrammarLanguage, Promise<Language>>();
let activeLoaderOptions: TreeSitterLoaderOptions = {};

export function resolveGrammarLanguage(
  language?: string,
  filePath?: string,
): SupportedGrammarLanguage | null {
  const norm = (language ?? '').trim().toLowerCase();
  const ext = (filePath ?? '').split('.').pop()?.toLowerCase() ?? '';

  if (norm === 'tsx' || ext === 'tsx') return 'tsx';
  if (norm === 'typescript' || norm === 'ts' || ext === 'ts' || ext === 'mts' || ext === 'cts') {
    return 'typescript';
  }
  if (
    norm === 'javascript' ||
    norm === 'js' ||
    norm === 'jsx' ||
    ext === 'js' ||
    ext === 'mjs' ||
    ext === 'cjs' ||
    ext === 'jsx'
  ) {
    return 'javascript';
  }
  if (norm === 'python' || norm === 'py' || ext === 'py') return 'python';
  if (norm === 'json' || ext === 'json') return 'json';
  if (norm === 'html' || ext === 'html' || ext === 'htm') return 'html';
  if (norm === 'css' || ext === 'css') return 'css';
  return null;
}

export async function initTreeSitter(options?: TreeSitterLoaderOptions): Promise<Parser> {
  if (options) {
    activeLoaderOptions = options;
  }
  if (!parserInitPromise) {
    const runtimePath =
      activeLoaderOptions.runtimeWasmPath ??
      (typeof self !== 'undefined' && self.location?.origin
        ? `${self.location.origin}/assets/grammars/web-tree-sitter.wasm`
        : '/assets/grammars/web-tree-sitter.wasm');

    parserInitPromise = Parser.init({
      locateFile: () => runtimePath,
    }).catch((err) => {
      parserInitPromise = null;
      throw err;
    });
  }
  await parserInitPromise;
  if (!sharedParser) {
    sharedParser = new Parser();
  }
  return sharedParser;
}

async function getGrammar(lang: SupportedGrammarLanguage): Promise<Language> {
  let cached = languageCache.get(lang);
  if (!cached) {
    cached = (async () => {
      const input = activeLoaderOptions.loadGrammar
        ? await activeLoaderOptions.loadGrammar(lang)
        : typeof self !== 'undefined' && self.location?.origin
          ? `${self.location.origin}/assets/grammars/tree-sitter-${lang}.wasm`
          : `/assets/grammars/tree-sitter-${lang}.wasm`;
      return Language.load(input);
    })().catch((err) => {
      languageCache.delete(lang);
      throw err;
    });
    languageCache.set(lang, cached);
  }
  return cached;
}

export function resetTreeSitterForTests(): void {
  if (sharedParser) {
    sharedParser.delete();
    sharedParser = null;
  }
  languageCache.clear();
  parserInitPromise = null;
  activeLoaderOptions = {};
}

function compactSignature(node: SyntaxNode): string {
  const firstLine = node.text.split(/\r?\n/, 1)[0]?.trim() ?? '';
  const bodyIdx = firstLine.indexOf('{');
  const trimmed = bodyIdx > 0 ? firstLine.slice(0, bodyIdx).trim() : firstLine;
  return trimmed.length > 220 ? `${trimmed.slice(0, 217)}...` : trimmed;
}

function makeSymbolId(projectId: string, filePath: string, symbolKind: string, symbolName: string, startLine: number): string {
  return `${projectId}::${filePath}::${symbolKind}::${symbolName}:${startLine}`;
}

function collectCallsInNode(node: SyntaxNode, callerSymbol: string, out: { callerSymbol: string; calleeName: string }[]): void {
  const stack: SyntaxNode[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur.type === 'call_expression' || cur.type === 'call') {
      const fnNode = cur.childForFieldName('function') ?? cur.namedChild(0);
      if (fnNode) {
        let name: string | null = null;
        if (fnNode.type === 'identifier') {
          name = fnNode.text;
        } else if (fnNode.type === 'member_expression' || fnNode.type === 'attribute') {
          const prop = fnNode.childForFieldName('property') ?? fnNode.childForFieldName('attribute');
          if (prop) name = prop.text;
        }
        if (name && name !== callerSymbol) {
          out.push({ callerSymbol, calleeName: name });
        }
      }
    }
    for (let i = cur.namedChildCount - 1; i >= 0; i--) {
      const child = cur.namedChild(i);
      if (child) stack.push(child);
    }
  }
}

function extractTsJsSymbols(
  root: SyntaxNode,
  symbols: ParsedSymbol[],
  imports: string[],
  heritage: { symbolName: string; target: string; relation: 'EXTENDS' | 'IMPLEMENTS' }[],
  calls: { callerSymbol: string; calleeName: string }[],
): void {
  const visitTop = (node: SyntaxNode, exported: boolean): void => {
    switch (node.type) {
      case 'export_statement': {
        const decl = node.childForFieldName('declaration');
        if (decl) {
          visitTop(decl, true);
        } else {
          // Re-exports or export { a, b }
          for (let i = 0; i < node.namedChildCount; i++) {
            const child = node.namedChild(i);
            if (!child) continue;
            if (child.type === 'export_clause') {
              for (let j = 0; j < child.namedChildCount; j++) {
                const spec = child.namedChild(j);
                const nameNode = spec?.childForFieldName('alias') ?? spec?.childForFieldName('name');
                if (nameNode) {
                  symbols.push({
                    symbolName: nameNode.text,
                    symbolKind: 'export',
                    signature: compactSignature(node),
                    startLine: node.startPosition.row + 1,
                    endLine: node.endPosition.row + 1,
                  });
                }
              }
            }
          }
        }
        return;
      }
      case 'import_statement': {
        const sourceNode = node.childForFieldName('source');
        if (sourceNode) {
          const raw = sourceNode.text.replace(/^['"]|['"]$/g, '');
          if (raw) imports.push(raw);
        }
        return;
      }
      case 'function_declaration':
      case 'generator_function_declaration': {
        const nameNode = node.childForFieldName('name');
        if (nameNode) {
          symbols.push({
            symbolName: nameNode.text,
            symbolKind: 'function',
            signature: compactSignature(node),
            startLine: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
          });
          collectCallsInNode(node, nameNode.text, calls);
        }
        return;
      }
      case 'class_declaration':
      case 'abstract_class_declaration': {
        const nameNode = node.childForFieldName('name');
        if (nameNode) {
          const className = nameNode.text;
          symbols.push({
            symbolName: className,
            symbolKind: 'class',
            signature: compactSignature(node),
            startLine: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
          });

          // Class heritage (extends / implements)
          for (let i = 0; i < node.namedChildCount; i++) {
            const child = node.namedChild(i);
            if (!child) continue;
            if (child.type === 'class_heritage') {
              for (let j = 0; j < child.namedChildCount; j++) {
                const clause = child.namedChild(j);
                if (!clause) continue;
                if (clause.type === 'extends_clause') {
                  for (let k = 0; k < clause.namedChildCount; k++) {
                    const target = clause.namedChild(k);
                    if (target) {
                      heritage.push({
                        symbolName: className,
                        target: target.text.split('<')[0].trim(),
                        relation: 'EXTENDS',
                      });
                    }
                  }
                } else if (clause.type === 'implements_clause') {
                  for (let k = 0; k < clause.namedChildCount; k++) {
                    const target = clause.namedChild(k);
                    if (target) {
                      heritage.push({
                        symbolName: className,
                        target: target.text.split('<')[0].trim(),
                        relation: 'IMPLEMENTS',
                      });
                    }
                  }
                }
              }
            }
            if (child.type === 'class_body') {
              for (let j = 0; j < child.namedChildCount; j++) {
                const member = child.namedChild(j);
                if (!member) continue;
                if (member.type === 'method_definition') {
                  const mName = member.childForFieldName('name');
                  if (mName && mName.text !== 'constructor') {
                    const fullName = `${className}.${mName.text}`;
                    symbols.push({
                      symbolName: fullName,
                      symbolKind: 'function',
                      signature: compactSignature(member),
                      startLine: member.startPosition.row + 1,
                      endLine: member.endPosition.row + 1,
                    });
                    collectCallsInNode(member, fullName, calls);
                  }
                }
              }
            }
          }
        }
        return;
      }
      case 'interface_declaration': {
        const nameNode = node.childForFieldName('name');
        if (nameNode) {
          symbols.push({
            symbolName: nameNode.text,
            symbolKind: 'interface',
            signature: compactSignature(node),
            startLine: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
          });
        }
        return;
      }
      case 'type_alias_declaration': {
        const nameNode = node.childForFieldName('name');
        if (nameNode) {
          symbols.push({
            symbolName: nameNode.text,
            symbolKind: 'type',
            signature: compactSignature(node),
            startLine: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
          });
        }
        return;
      }
      case 'lexical_declaration':
      case 'variable_declaration': {
        for (let i = 0; i < node.namedChildCount; i++) {
          const decl = node.namedChild(i);
          if (!decl || decl.type !== 'variable_declarator') continue;
          const nameNode = decl.childForFieldName('name');
          const valueNode = decl.childForFieldName('value');
          if (!nameNode) continue;
          const isFn =
            valueNode?.type === 'arrow_function' ||
            valueNode?.type === 'function_expression' ||
            valueNode?.type === 'function';
          if (isFn || exported) {
            symbols.push({
              symbolName: nameNode.text,
              symbolKind: isFn ? 'function' : 'export',
              signature: compactSignature(node),
              startLine: node.startPosition.row + 1,
              endLine: node.endPosition.row + 1,
            });
            if (isFn && valueNode) {
              collectCallsInNode(valueNode, nameNode.text, calls);
            }
          }
        }
        return;
      }
    }
  };

  for (let i = 0; i < root.namedChildCount; i++) {
    const child = root.namedChild(i);
    if (child) visitTop(child, false);
  }
}

function extractPythonSymbols(
  root: SyntaxNode,
  symbols: ParsedSymbol[],
  imports: string[],
  heritage: { symbolName: string; target: string; relation: 'EXTENDS' | 'IMPLEMENTS' }[],
  calls: { callerSymbol: string; calleeName: string }[],
): void {
  const visitNode = (node: SyntaxNode): void => {
    if (node.type === 'decorated_definition') {
      const def = node.childForFieldName('definition');
      if (def) visitNode(def);
      return;
    }
    if (node.type === 'import_statement' || node.type === 'import_from_statement') {
      const mod = node.childForFieldName('module_name');
      if (mod) imports.push(mod.text);
      return;
    }
    if (node.type === 'function_definition') {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        symbols.push({
          symbolName: nameNode.text,
          symbolKind: 'function',
          signature: compactSignature(node),
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
        });
        collectCallsInNode(node, nameNode.text, calls);
      }
      return;
    }
    if (node.type === 'class_definition') {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        const className = nameNode.text;
        symbols.push({
          symbolName: className,
          symbolKind: 'class',
          signature: compactSignature(node),
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
        });
        const supers = node.childForFieldName('superclasses');
        if (supers) {
          for (let i = 0; i < supers.namedChildCount; i++) {
            const base = supers.namedChild(i);
            if (base) {
              heritage.push({
                symbolName: className,
                target: base.text,
                relation: 'EXTENDS',
              });
            }
          }
        }
        const body = node.childForFieldName('body');
        if (body) {
          for (let i = 0; i < body.namedChildCount; i++) {
            const member = body.namedChild(i);
            if (member?.type === 'function_definition') {
              const mName = member.childForFieldName('name');
              if (mName && mName.text !== '__init__') {
                const fullName = `${className}.${mName.text}`;
                symbols.push({
                  symbolName: fullName,
                  symbolKind: 'function',
                  signature: compactSignature(member),
                  startLine: member.startPosition.row + 1,
                  endLine: member.endPosition.row + 1,
                });
                collectCallsInNode(member, fullName, calls);
              }
            }
          }
        }
      }
    }
  };

  for (let i = 0; i < root.namedChildCount; i++) {
    const child = root.namedChild(i);
    if (child) visitNode(child);
  }
}

export async function parseFileAst(
  file: Pick<FactoryFileRecord, 'path' | 'language' | 'content'>,
  options?: TreeSitterLoaderOptions,
): Promise<ParsedFileAst | null> {
  const grammarLang = resolveGrammarLanguage(file.language, file.path);
  if (!grammarLang) return null;

  if (grammarLang === 'json') {
    try {
      const parsed = JSON.parse(file.content);
      const symbols: ParsedSymbol[] = [];
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const key of Object.keys(parsed as Record<string, unknown>)) {
          symbols.push({
            symbolName: key,
            symbolKind: 'export',
            signature: `"${key}"`,
            startLine: 1,
            endLine: 1,
          });
        }
      }
      return {
        filePath: file.path,
        language: 'json',
        astStatus: 'valid',
        symbols,
        imports: [],
        heritage: [],
        calls: [],
      };
    } catch {
      return {
        filePath: file.path,
        language: 'json',
        astStatus: 'syntax_error',
        symbols: [],
        imports: [],
        heritage: [],
        calls: [],
      };
    }
  }

  if (grammarLang === 'html') {
    const trimmed = file.content.trim();
    return {
      filePath: file.path,
      language: 'html',
      astStatus: trimmed.length === 0 || trimmed.includes('<') ? 'valid' : 'syntax_error',
      symbols: [],
      imports: [],
      heritage: [],
      calls: [],
    };
  }

  const parser = await initTreeSitter(options);
  const grammar = await getGrammar(grammarLang);
  parser.setLanguage(grammar);

  const tree = parser.parse(file.content);
  if (!tree) return null;

  try {
    const root = tree.rootNode;
    const astStatus: FactoryAstStatus = root.hasError ? 'syntax_error' : 'valid';
    const syntaxErrors = root.hasError ? extractSyntaxErrors(root, file.path, file.content) : [];
    const symbols: ParsedSymbol[] = [];
    const imports: string[] = [];
    const heritage: { symbolName: string; target: string; relation: 'EXTENDS' | 'IMPLEMENTS' }[] = [];
    const calls: { callerSymbol: string; calleeName: string }[] = [];

    if (grammarLang === 'typescript' || grammarLang === 'tsx' || grammarLang === 'javascript') {
      extractTsJsSymbols(root, symbols, imports, heritage, calls);
    } else if (grammarLang === 'python') {
      extractPythonSymbols(root, symbols, imports, heritage, calls);
    }

    return {
      filePath: file.path,
      language: grammarLang,
      astStatus,
      syntaxErrors,
      symbols,
      imports,
      heritage,
      calls,
    };
  } finally {
    tree.delete();
  }
}

function extractSyntaxErrors(
  root: SyntaxNode,
  filePath: string,
  source: string,
  maxErrors = 5,
): FactoryAstSyntaxError[] {
  const errors: FactoryAstSyntaxError[] = [];
  const lines = source.split('\n');
  const stack: SyntaxNode[] = [root];

  while (stack.length > 0 && errors.length < maxErrors) {
    const node = stack.pop()!;
    if (node.isMissing) {
      const line = node.startPosition.row + 1;
      const column = node.startPosition.column + 1;
      errors.push({
        filePath,
        line,
        column,
        kind: 'MISSING',
        message: `Missing expected token '${node.type}' at line ${line}, col ${column}.`,
        snippet: (lines[line - 1] ?? '').slice(0, 140),
      });
      continue;
    }
    if (node.type === 'ERROR') {
      const line = node.startPosition.row + 1;
      const column = node.startPosition.column + 1;
      errors.push({
        filePath,
        line,
        column,
        kind: 'ERROR',
        message: `Syntax error near '${node.text.replace(/\s+/g, ' ').slice(0, 48)}' at line ${line}, col ${column}.`,
        snippet: (lines[line - 1] ?? '').slice(0, 140),
      });
      continue;
    }
    if (node.hasError) {
      for (let i = node.childCount - 1; i >= 0; i--) {
        const child = node.child(i);
        if (child && (child.hasError || child.isMissing || child.type === 'ERROR')) {
          stack.push(child);
        }
      }
    }
  }
  return errors;
}

function normalizeRelativeImport(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const parts = fromFile.replaceAll('\\', '/').split('/');
  parts.pop();
  for (const seg of specifier.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

function formatVectorParam(vec: readonly number[] | undefined): string | null {
  if (!vec || vec.length === 0) return null;
  return `[${vec.join(',')}]`;
}

/**
 * Indexes a batch of files (or a single file) for `projectId` into `ast_symbols` and `ast_edges`,
 * and updates `factory_files.ast_status`.
 */
export async function indexProjectFilesAst(
  db: PGlite,
  projectId: string,
  files: readonly Pick<FactoryFileRecord, 'path' | 'language' | 'content'>[],
  options?: {
    readonly loader?: TreeSitterLoaderOptions;
    readonly embeddings?: Readonly<Record<string, readonly number[]>>;
  },
): Promise<FactoryAstIndexResult> {
  const startMs = performance.now();
  const parsedFiles: ParsedFileAst[] = [];
  const syntaxErrorFiles: string[] = [];
  const syntaxErrors: FactoryAstSyntaxError[] = [];

  for (const file of files) {
    const parsed = await parseFileAst(file, options?.loader);
    if (!parsed) continue;
    parsedFiles.push(parsed);
    if (parsed.astStatus === 'syntax_error') {
      syntaxErrorFiles.push(file.path);
      if (parsed.syntaxErrors && parsed.syntaxErrors.length > 0) {
        syntaxErrors.push(...parsed.syntaxErrors);
      }
    }
  }

  let symbolCount = 0;
  const insertedSymbolsByFile = new Map<string, FactoryAstSymbolRecord[]>();

  await db.transaction(async (tx) => {
    for (const parsed of parsedFiles) {
      await tx.query(
        `UPDATE factory_files SET ast_status = $1 WHERE project_id = $2 AND path = $3`,
        [parsed.astStatus, projectId, parsed.filePath],
      );

      await tx.query(
        `DELETE FROM ast_symbols WHERE project_id = $1 AND file_path = $2`,
        [projectId, parsed.filePath],
      );

      const fileRecords: FactoryAstSymbolRecord[] = [];
      for (const sym of parsed.symbols) {
        const id = makeSymbolId(
          projectId,
          parsed.filePath,
          sym.symbolKind,
          sym.symbolName,
          sym.startLine,
        );
        const embStr = formatVectorParam(
          options?.embeddings?.[id] ?? options?.embeddings?.[sym.symbolName],
        );

        await tx.query(
          `INSERT INTO ast_symbols (
            id, project_id, file_path, symbol_name, symbol_kind, signature, start_line, end_line, embedding
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector)
          ON CONFLICT (id) DO UPDATE SET
            signature = EXCLUDED.signature,
            end_line = EXCLUDED.end_line,
            embedding = EXCLUDED.embedding`,
          [
            id,
            projectId,
            parsed.filePath,
            sym.symbolName,
            sym.symbolKind,
            sym.signature,
            sym.startLine,
            sym.endLine,
            embStr,
          ],
        );

        fileRecords.push({
          id,
          projectId,
          filePath: parsed.filePath,
          symbolName: sym.symbolName,
          symbolKind: sym.symbolKind,
          signature: sym.signature,
          startLine: sym.startLine,
          endLine: sym.endLine,
        });
        symbolCount += 1;
      }
      insertedSymbolsByFile.set(parsed.filePath, fileRecords);
    }

    // Build project-wide symbol lookup for cross-file edge resolution
    const allSymbolsRes = await tx.query<Record<string, unknown>>(
      `SELECT id, file_path, symbol_name FROM ast_symbols WHERE project_id = $1`,
      [projectId],
    );
    const symbolsByName = new Map<string, string[]>();
    const firstSymbolByFile = new Map<string, string>();
    for (const row of allSymbolsRes.rows) {
      const id = String(row['id']);
      const fp = String(row['file_path']);
      const name = String(row['symbol_name']);
      const shortName = name.includes('.') ? name.split('.').pop()! : name;
      if (!firstSymbolByFile.has(fp)) firstSymbolByFile.set(fp, id);
      const list = symbolsByName.get(name) ?? [];
      list.push(id);
      symbolsByName.set(name, list);
      if (shortName !== name) {
        const shortList = symbolsByName.get(shortName) ?? [];
        shortList.push(id);
        symbolsByName.set(shortName, shortList);
      }
    }

    const edgesToInsert = new Map<string, FactoryAstEdgeRecord>();
    const pushEdge = (sourceId: string, targetId: string, relation: FactoryAstRelation): void => {
      if (sourceId === targetId) return;
      const key = `${sourceId}|${targetId}|${relation}`;
      if (!edgesToInsert.has(key)) {
        edgesToInsert.set(key, { projectId, sourceId, targetId, relation });
      }
    };

    for (const parsed of parsedFiles) {
      const fileSyms = insertedSymbolsByFile.get(parsed.filePath) ?? [];
      const primarySourceId = fileSyms[0]?.id;
      const localByName = new Map<string, string>();
      for (const s of fileSyms) {
        localByName.set(s.symbolName, s.id);
      }

      // IMPORTS edges
      if (primarySourceId) {
        for (const imp of parsed.imports) {
          const resolvedBase = normalizeRelativeImport(parsed.filePath, imp);
          if (!resolvedBase) continue;
          const candidates = [
            resolvedBase,
            `${resolvedBase}.ts`,
            `${resolvedBase}.tsx`,
            `${resolvedBase}.js`,
            `${resolvedBase}/index.ts`,
            `${resolvedBase}/index.js`,
          ];
          for (const cand of candidates) {
            const targetId = firstSymbolByFile.get(cand);
            if (targetId) {
              pushEdge(primarySourceId, targetId, 'IMPORTS');
              break;
            }
          }
        }
      }

      // EXTENDS / IMPLEMENTS edges
      for (const h of parsed.heritage) {
        const srcId = localByName.get(h.symbolName);
        const targets = symbolsByName.get(h.target);
        if (srcId && targets && targets.length > 0) {
          pushEdge(srcId, targets[0], h.relation);
        }
      }

      // Best-effort intra-project CALLS edges
      for (const c of parsed.calls) {
        const srcId = localByName.get(c.callerSymbol);
        const targets = symbolsByName.get(c.calleeName);
        if (srcId && targets && targets.length > 0) {
          pushEdge(srcId, targets[0], 'CALLS');
        }
      }
    }

    for (const edge of edgesToInsert.values()) {
      await tx.query(
        `INSERT INTO ast_edges (project_id, source_id, target_id, relation)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (project_id, source_id, target_id, relation) DO NOTHING`,
        [edge.projectId, edge.sourceId, edge.targetId, edge.relation],
      );
    }
  });

  const edgeCountRes = await db.query<{ count: string | number }>(
    `SELECT COUNT(*)::int AS count FROM ast_edges WHERE project_id = $1`,
    [projectId],
  );
  const edgeCount = Number(edgeCountRes.rows[0]?.count ?? 0);

  return {
    projectId,
    filesIndexed: parsedFiles.length,
    symbolCount,
    edgeCount,
    syntaxErrorFiles,
    syntaxErrors,
    durationMs: Math.round((performance.now() - startMs) * 100) / 100,
  };
}
