import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  indexProjectFilesAst,
  initTreeSitter,
  type SupportedGrammarLanguage,
  type TreeSitterLoaderOptions,
} from './factory-ast-indexer';
import { FACTORY_SCHEMA_SQL } from './factory-db.sql';
import { ensureFactoryWasm, type FactoryWasmKernel } from './factory-wasm-bridge';
import {
  handleFactoryExecuteRlmQuery,
  handleFactoryHydrateCapabilities,
  handleFactorySearchAstHybrid,
  handleFactoryUpsertFile,
  handleFactoryUpsertProject,
} from './factory-worker-handlers';
import { FACTORY_DEFAULT_MODEL_ID, type FactoryFileRecord, type FactoryProject } from './factory.types';

interface NodeProcessLike {
  cwd(): string;
  getBuiltinModule(id: 'node:fs'): { readFileSync(path: string): Uint8Array };
  getBuiltinModule(id: 'node:path'): { resolve(...paths: string[]): string };
}

const nodeProcess = (globalThis as unknown as { process: NodeProcessLike }).process;
const nodeFs = nodeProcess.getBuiltinModule('node:fs');
const nodePath = nodeProcess.getBuiltinModule('node:path');

const ROOT_DIR = nodeProcess.cwd();
const WASM_PATH = nodePath.resolve(ROOT_DIR, 'public/assets/wasm/factory_core/factory_core_bg.wasm');
const TREE_SITTER_RUNTIME_PATH = nodePath.resolve(
  ROOT_DIR,
  'node_modules/web-tree-sitter/web-tree-sitter.wasm',
);
const GRAMMARS_DIR = nodePath.resolve(ROOT_DIR, 'node_modules/@vscode/tree-sitter-wasm/wasm');

const nodeTreeSitterLoader: TreeSitterLoaderOptions = {
  runtimeWasmPath: TREE_SITTER_RUNTIME_PATH,
  loadGrammar: async (lang: SupportedGrammarLanguage) =>
    new Uint8Array(nodeFs.readFileSync(nodePath.resolve(GRAMMARS_DIR, `tree-sitter-${lang}.wasm`))),
};

function makeProject(id = 'proj-bench'): FactoryProject {
  const now = Date.now();
  return {
    id,
    title: 'Benchmark Project',
    brief: 'Phase 1 WASM + AST benchmark',
    preset: 'standard',
    modelId: FACTORY_DEFAULT_MODEL_ID,
    computeMode: 'auto',
    status: 'running',
    currentPhase: 'coding',
    createdAt: now,
    updatedAt: now,
  };
}

function makeFile(
  projectId: string,
  path: string,
  language: string,
  content: string,
): FactoryFileRecord {
  return {
    id: `${projectId}:${path}`,
    projectId,
    path,
    language,
    content,
    astStatus: 'pending',
    verified: false,
    updatedAt: Date.now(),
  };
}

describe('Phase 1: Embedded Rust WASM Core & web-tree-sitter Semantic AST Store', () => {
  let wasm: FactoryWasmKernel;
  let db: PGlite;

  beforeAll(async () => {
    const wasmBytes = new Uint8Array(nodeFs.readFileSync(WASM_PATH));
    wasm = await ensureFactoryWasm({ wasmBytes });
    await initTreeSitter(nodeTreeSitterLoader);
  });

  beforeEach(async () => {
    wasm.clearTokenizer();
    db = new PGlite({ extensions: { vector } });
    await db.exec(FACTORY_SCHEMA_SQL);
    await handleFactoryUpsertProject(db, makeProject('proj-1'));
  });

  afterEach(async () => {
    await db.close();
  });

  it('runs real Rust WASM tokenizer, U-curve packer (<= 5,600), and log digester (<= 400)', () => {
    expect(wasm.countTokens('export function add(a: number, b: number): number { return a + b; }')).toBeGreaterThan(10);

    const bpeInfo = wasm.loadTokenizerJson(
      JSON.stringify({
        added_tokens: [{ content: '<bos>', special: true }],
        model: {
          type: 'BPE',
          vocab: {
            '<bos>': 0,
            h: 1,
            e: 2,
            l: 3,
            o: 4,
            he: 5,
            hel: 6,
            hell: 7,
            hello: 8,
            'Ġworld': 9,
          },
          merges: ['h e', 'he l', 'hel l', 'hell o'],
        },
      }),
    );
    expect(bpeInfo.mode).toBe('bpe');
    expect(wasm.countTokens('<bos>hello world')).toBe(3);
    wasm.clearTokenizer();

    const packed = wasm.packContext({
      max_tokens: 9000,
      items: [
        {
          id: 'working-1',
          bucket: 'working',
          content: 'Fix TS2322 in src/store.ts.\n'.repeat(250),
          priority: 10,
          required: true,
        },
        {
          id: 'sop-1',
          bucket: 'sop',
          content: 'You are the Software Factory Engineer.',
          priority: 10,
          required: true,
        },
        {
          id: 'ast-1',
          bucket: 'ast_blueprint',
          content: 'export interface Task { id: string; done: boolean; }\n'.repeat(250),
          priority: 8,
          required: false,
        },
        {
          id: 'epi-1',
          bucket: 'episodic',
          content: 'Decision: keep store pure and immutable.',
          priority: 6,
          required: false,
        },
        {
          id: 'cap-1',
          bucket: 'capabilities',
          content: 'Tool: patch_file(path, search, replace)',
          priority: 7,
          required: false,
        },
      ],
    });

    expect(packed.max_tokens).toBe(5600);
    expect(packed.total_tokens).toBeLessThanOrEqual(5600);
    expect(packed.sections.map((s) => s.bucket)).toEqual([
      'sop',
      'capabilities',
      'episodic',
      'ast_blueprint',
      'working',
    ]);

    const digest = wasm.digestLog({
      stdout: 'building module chunk...\n'.repeat(100),
      stderr:
        '\x1b[31mERROR\x1b[0m src/store.ts:18:5 - error TS2322: Type number is not assignable to string.\n    at run (src/index.ts:9:3)\n',
      max_tokens: 400,
    });
    expect(digest.tokens).toBeLessThanOrEqual(400);
    expect(digest.digest).toContain('TS2322');
    expect(digest.file_pointers).toContain('src/store.ts:18');
  });

  it('indexes TypeScript & Python AST symbols, cross-file edges, and syntax errors into PGlite', async () => {
    const files: FactoryFileRecord[] = [
      makeFile(
        'proj-1',
        'src/types.ts',
        'typescript',
        `export interface Identifiable { id: string; }\nexport type TaskId = string;\n`,
      ),
      makeFile(
        'proj-1',
        'src/base.ts',
        'typescript',
        `import { Identifiable } from './types';\nexport class BaseEntity implements Identifiable {\n  id = '0';\n  describe(): string { return this.id; }\n}\n`,
      ),
      makeFile(
        'proj-1',
        'src/service.ts',
        'typescript',
        `import { BaseEntity } from './base';\nexport class TaskEntity extends BaseEntity {\n  run(): string { return this.describe(); }\n}\n`,
      ),
      makeFile(
        'proj-1',
        'src/broken.ts',
        'typescript',
        `export function broken( { return ;`,
      ),
      makeFile(
        'proj-1',
        'scripts/helper.py',
        'python',
        `class Runner:\n    def execute(self):\n        return compute()\n\ndef compute():\n    return 42\n`,
      ),
    ];

    for (const f of files) {
      await handleFactoryUpsertFile(db, f);
    }

    const res = await indexProjectFilesAst(db, 'proj-1', files, {
      loader: nodeTreeSitterLoader,
    });

    expect(res.filesIndexed).toBe(5);
    expect(res.symbolCount).toBeGreaterThanOrEqual(8);
    expect(res.edgeCount).toBeGreaterThanOrEqual(4);
    expect(res.syntaxErrorFiles).toEqual(['src/broken.ts']);

    const hits = await handleFactorySearchAstHybrid(db, wasm, {
      projectId: 'proj-1',
      query: 'TaskEntity',
      limit: 5,
    });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].symbol.symbolName).toBe('TaskEntity');
    expect(hits[0].edges.some((e) => e.relation === 'EXTENDS')).toBe(true);
  });

  it('enforces depth <= 1 RLM inspection and blocks SQL injection against PGlite', async () => {
    const file = makeFile(
      'proj-1',
      'src/store.ts',
      'typescript',
      `export interface StoreState { count: number; }\nexport function increment(s: StoreState): StoreState {\n  return { count: s.count + 1 };\n}\n`,
    );
    await handleFactoryUpsertFile(db, file);
    await indexProjectFilesAst(db, 'proj-1', [file], { loader: nodeTreeSitterLoader });

    const sliceRes = await handleFactoryExecuteRlmQuery(db, wasm, {
      current_depth: 0,
      project_id: 'proj-1',
      query: { kind: 'read_file_slice', file_path: 'src/store.ts', start_line: 1, end_line: 3 },
    });
    expect(sliceRes.allowed).toBe(true);
    expect(sliceRes.nextDepth).toBe(1);
    expect(sliceRes.content).toContain('2: export function increment');
    expect(sliceRes.tokens).toBeLessThanOrEqual(600);

    const sqlRes = await handleFactoryExecuteRlmQuery(db, wasm, {
      current_depth: 0,
      project_id: 'proj-1',
      query: {
        kind: 'read_only_sql',
        sql: "SELECT symbol_name, signature FROM ast_symbols WHERE symbol_kind = 'function'",
        limit: 10,
      },
    });
    expect(sqlRes.allowed).toBe(true);
    expect(sqlRes.rowCount).toBe(1);
    expect(sqlRes.content).toContain('increment');

    const depthBlocked = await handleFactoryExecuteRlmQuery(db, wasm, {
      current_depth: 1,
      project_id: 'proj-1',
      query: { kind: 'find_symbol', pattern: 'increment' },
    });
    expect(depthBlocked.allowed).toBe(false);

    const injectionBlocked = await handleFactoryExecuteRlmQuery(db, wasm, {
      current_depth: 0,
      project_id: 'proj-1',
      query: { kind: 'read_only_sql', sql: 'SELECT * FROM factory_projects; DROP TABLE ast_symbols' },
    });
    expect(injectionBlocked.allowed).toBe(false);
  });

  it('benchmarks 25-file TypeScript AST indexing (< 200 ms) and 50-node hybrid RRF + 1-hop capability hydration (< 15 ms)', async () => {
    // Warm TypeScript grammar load once outside the indexing benchmark
    await indexProjectFilesAst(
      db,
      'proj-1',
      [makeFile('proj-1', 'src/warmup.ts', 'typescript', 'export const warm = 1;')],
      { loader: nodeTreeSitterLoader },
    );

    const tsFiles: FactoryFileRecord[] = [];
    for (let i = 0; i < 25; i++) {
      const prevImport = i > 0 ? `import { service${i - 1} } from './mod_${i - 1}';\n` : '';
      const callPrev = i > 0 ? `service${i - 1}();` : 'return value;';
      tsFiles.push(
        makeFile(
          'proj-1',
          `src/mod_${i}.ts`,
          'typescript',
          `${prevImport}export interface Config${i} { enabled: boolean; retries: number; }\nexport function service${i}(value = ${i}): number {\n  ${callPrev}\n  return value + 1;\n}\n`,
        ),
      );
    }

    const indexRes = await indexProjectFilesAst(db, 'proj-1', tsFiles, {
      loader: nodeTreeSitterLoader,
    });
    expect(indexRes.filesIndexed).toBe(25);
    expect(indexRes.symbolCount).toBe(50);
    expect(indexRes.durationMs).toBeLessThan(200);

    // Seed 50 capability nodes + edges
    await db.transaction(async (tx) => {
      for (let i = 0; i < 50; i++) {
        const isCoding = i % 2 === 0;
        const preconditions = isCoding
          ? [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }]
          : [{ key: 'phase', op: 'eq', value: 'requirements' }];
        await tx.query(
          `INSERT INTO cap_nodes (id, kind, name, description, payload_json, preconditions, token_cost)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)`,
          [
            `cap_${i}`,
            i % 3 === 0 ? 'tool' : i % 3 === 1 ? 'skill' : 'rule',
            `capability_${i}`,
            `TypeScript strict module editing helper number ${i}`,
            JSON.stringify({ body: `Playbook ${i}` }),
            JSON.stringify(preconditions),
            120,
          ],
        );
      }
      await tx.query(
        `INSERT INTO cap_edges (source_id, target_id, relation, weight)
         VALUES ('cap_0', 'cap_2', 'REQUIRES', 1.0), ('cap_0', 'cap_4', 'CONFLICTS_WITH', 1.0)`,
      );
    });

    // Warm PGlite prepared plan, then measure hybrid RRF + 1-hop hydration
    const hydrated = await handleFactoryHydrateCapabilities(db, wasm, {
      query: 'TypeScript strict module editing',
      context: {
        phase: 'coding',
        role: 'engineer',
        language: 'typescript',
        compute_mode: 'sandbox',
        flags: ['sandbox_connected'],
      },
      tokenBudget: 800,
    });

    expect(hydrated.totalTokens).toBeLessThanOrEqual(800);
    expect(hydrated.nodes.length).toBeGreaterThan(0);
    expect(hydrated.prunedByPrecondition.length).toBe(25);
    expect(hydrated.durationMs).toBeLessThan(15);
  });
});
