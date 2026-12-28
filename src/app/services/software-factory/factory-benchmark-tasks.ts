import type { FactoryBenchmarkTask } from './factory.types';

/**
 * Phase 6 Benchmark Suite: 16 Multi-File Tasks (10 Tier A + 6 Tier B).
 *
 * Every task bundles a deterministic, zero-network-install oracle test suite
 * executed in OpenSandbox (`node:22-slim` with `--experimental-strip-types --test`,
 * or `python:3.12-slim` with `python3 -m unittest`) so `pass@1` cannot be gamed
 * by trivial model-generated tests and never flakes on npm/pip registry outages.
 */
export const FACTORY_BENCHMARK_TASKS: readonly FactoryBenchmarkTask[] = [
  // ==========================================================================
  // TIER A: 10 Tasks (5–8 files, quick preset)
  // ==========================================================================
  {
    id: 'tier-a-ts-state-store',
    title: 'TypeScript Reactive State Store',
    tier: 'tier_a',
    runtime: 'node',
    preset: 'quick',
    expectedFileCountRange: [5, 8],
    requiredExports: ['createStore'],
    brief: [
      'Build a modular TypeScript reactive state store library (5-8 files) with:',
      '- src/types.ts: Store, Listener, Middleware, Selector types',
      '- src/middleware.ts: logger and validator middleware helpers',
      '- src/history.ts: undo/redo state snapshot manager',
      '- src/store.ts: export function createStore(initialState, options?) returning { getState, setState, subscribe, select, undo, redo, canUndo, canRedo }',
      '- src/index.ts: re-export createStore and helpers',
      'Use standard TypeScript erasable syntax (no enums or parameter properties) so Node 22 strip-types runs it directly. Include relative .ts import extensions.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/index.ts';

test('createStore updates state, notifies subscribers, and supports undo/redo', () => {
  const store = createStore({ count: 0, label: 'init' });
  assert.equal(store.getState().count, 0);

  let notified = 0;
  const unsub = store.subscribe(() => { notified += 1; });

  store.setState((s) => ({ ...s, count: s.count + 1 }));
  store.setState((s) => ({ ...s, count: s.count + 2 }));
  assert.equal(store.getState().count, 3);
  assert.equal(notified, 2);

  unsub();
  store.setState((s) => ({ ...s, label: 'done' }));
  assert.equal(notified, 2);

  if (typeof store.undo === 'function' && typeof store.redo === 'function') {
    store.undo();
    assert.equal(store.getState().label, 'init');
    store.redo();
    assert.equal(store.getState().label, 'done');
  }
});
`,
      },
    ],
  },
  {
    id: 'tier-a-cli-arg-parser',
    title: 'Declarative CLI Argument Parser',
    tier: 'tier_a',
    runtime: 'node',
    preset: 'quick',
    expectedFileCountRange: [5, 8],
    requiredExports: ['parseArgs', 'formatHelp'],
    brief: [
      'Build a modular TypeScript CLI argument & subcommand parser (5-8 files) with:',
      '- src/types.ts: OptionSpec, CommandSpec, ParseResult types',
      '- src/tokenizer.ts: split short (-v, -p 8080), long (--port=8080, --no-color), and positional args',
      '- src/coercer.ts: coerce boolean, number, string, and array values',
      '- src/help.ts: export function formatHelp(spec) returning formatted usage text',
      '- src/parser.ts: export function parseArgs(argv, spec) returning { command, flags, positionals, errors }',
      '- src/index.ts: re-export parseArgs and formatHelp',
      'Use erasable TypeScript syntax with explicit .ts import extensions.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, formatHelp } from '../src/index.ts';

test('parseArgs parses flags, coerced numbers, booleans, and positionals', () => {
  const spec = {
    name: 'demo',
    options: [
      { name: 'port', alias: 'p', type: 'number', default: 3000 },
      { name: 'verbose', alias: 'v', type: 'boolean', default: false },
    ],
  };
  const res = parseArgs(['--port=8080', '-v', 'input.txt'], spec);
  assert.equal(res.flags.port, 8080);
  assert.equal(res.flags.verbose, true);
  assert.deepEqual(res.positionals, ['input.txt']);
  const help = formatHelp(spec);
  assert.equal(typeof help, 'string');
  assert.ok(help.includes('demo'));
});
`,
      },
    ],
  },
  {
    id: 'tier-a-markdown-to-html',
    title: 'Markdown-to-HTML Converter',
    tier: 'tier_a',
    runtime: 'node',
    preset: 'quick',
    expectedFileCountRange: [5, 8],
    requiredExports: ['markdownToHtml'],
    brief: [
      'Build a modular TypeScript Markdown-to-HTML converter (5-8 files) with:',
      '- src/escape.ts: HTML entity escaping for safe output',
      '- src/inline.ts: bold (**text**), italic (*text*), inline code (`code`), and links [label](url)',
      '- src/blocks.ts: headings (# .. ######), unordered lists (- item), fenced code blocks, paragraphs',
      '- src/converter.ts: export function markdownToHtml(markdown: string): string',
      '- src/index.ts: re-export markdownToHtml',
      'Use erasable TypeScript syntax with explicit .ts import extensions.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { markdownToHtml } from '../src/index.ts';

test('markdownToHtml renders headings, inline formatting, lists, and escapes raw HTML', () => {
  const md = '# Title\\n\\nHello **world** with \`code\` and <script>x</script>\\n\\n- one\\n- two';
  const html = markdownToHtml(md);
  assert.ok(html.includes('<h1>Title</h1>'));
  assert.ok(html.includes('<strong>world</strong>'));
  assert.ok(html.includes('<code>code</code>'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('<li>one</li>'));
});
`,
      },
    ],
  },
  {
    id: 'tier-a-cron-scheduler',
    title: 'Cron Expression Parser & Next-Run Calculator',
    tier: 'tier_a',
    runtime: 'node',
    preset: 'quick',
    expectedFileCountRange: [5, 8],
    requiredExports: ['parseCron', 'getNextRun'],
    brief: [
      'Build a modular TypeScript 5-field cron expression parser & next-run calculator (5-8 files):',
      '- src/types.ts: CronSchedule and CronField types',
      '- src/field-parser.ts: parse *, */step, a-b, a,b lists with bounds validation',
      '- src/cron.ts: export function parseCron(expr: string) and export function getNextRun(expr: string, fromDate: Date): Date',
      '- src/index.ts: re-export parseCron and getNextRun',
      'Use UTC date arithmetic and erasable TypeScript syntax with .ts import extensions.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCron, getNextRun } from '../src/index.ts';

test('parseCron and getNextRun compute exact next UTC timestamp', () => {
  const parsed = parseCron('*/15 9 * * *');
  assert.ok(parsed);
  const from = new Date('2026-01-01T09:02:00.000Z');
  const next = getNextRun('*/15 9 * * *', from);
  assert.equal(next.toISOString(), '2026-01-01T09:15:00.000Z');
});
`,
      },
    ],
  },
  {
    id: 'tier-a-json-schema-validator',
    title: 'Lightweight JSON Schema Validator',
    tier: 'tier_a',
    runtime: 'node',
    preset: 'quick',
    expectedFileCountRange: [5, 8],
    requiredExports: ['validateSchema'],
    brief: [
      'Build a modular TypeScript JSON Schema validator (5-8 files):',
      '- src/types.ts: JsonSchema, ValidationError, ValidationResult ({ valid: boolean, errors: ValidationError[] })',
      '- src/primitives.ts: validate string/number/integer/boolean/null, minimum/maximum, minLength/maxLength, enum',
      '- src/containers.ts: validate object (properties, required, additionalProperties) and array (items, minItems)',
      '- src/validator.ts: export function validateSchema(schema, value): ValidationResult',
      '- src/index.ts: re-export validateSchema',
      'Use erasable TypeScript syntax with .ts import extensions.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSchema } from '../src/index.ts';

test('validateSchema accepts valid objects and reports path errors on invalid input', () => {
  const schema = {
    type: 'object',
    required: ['name', 'age'],
    properties: {
      name: { type: 'string', minLength: 2 },
      age: { type: 'number', minimum: 0 },
    },
  };
  assert.equal(validateSchema(schema, { name: 'Ada', age: 36 }).valid, true);
  const bad = validateSchema(schema, { name: 'A', age: -5 });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length >= 2);
});
`,
      },
    ],
  },
  {
    id: 'tier-a-lru-ttl-cache',
    title: 'LRU + TTL Cache with Metrics',
    tier: 'tier_a',
    runtime: 'node',
    preset: 'quick',
    expectedFileCountRange: [5, 8],
    requiredExports: ['LruTtlCache'],
    brief: [
      'Build a modular TypeScript LRU + TTL cache (5-8 files):',
      '- src/types.ts: CacheOptions ({ maxSize, defaultTtlMs?, nowFn? }), CacheStats',
      '- src/list.ts: doubly-linked list or ordered eviction helper',
      '- src/cache.ts: export class LruTtlCache<K, V> with get, set, has, delete, clear, size, getStats()',
      '- src/index.ts: re-export LruTtlCache',
      'Use erasable TypeScript syntax with .ts import extensions.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { LruTtlCache } from '../src/index.ts';

test('LruTtlCache evicts least recently used and expires TTL entries', () => {
  let clock = 1000;
  const cache = new LruTtlCache({ maxSize: 2, defaultTtlMs: 500, nowFn: () => clock });
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1); // 'a' refreshed
  cache.set('c', 3); // evicts 'b'
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('c'), 3);
  clock += 600;
  assert.equal(cache.get('a'), undefined);
});
`,
      },
    ],
  },
  {
    id: 'tier-a-event-bus',
    title: 'Typed Wildcard EventBus',
    tier: 'tier_a',
    runtime: 'node',
    preset: 'quick',
    expectedFileCountRange: [5, 8],
    requiredExports: ['EventBus'],
    brief: [
      'Build a modular TypeScript pub/sub EventBus (5-8 files):',
      '- src/types.ts: EventHandler, EventMiddleware, Subscription',
      '- src/matcher.ts: wildcard topic matching (e.g. "user.*" matches "user.created")',
      '- src/bus.ts: export class EventBus with on, once, off, use, emit',
      '- src/index.ts: re-export EventBus',
      'Use erasable TypeScript syntax with .ts import extensions.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/index.ts';

test('EventBus supports exact, wildcard, and once subscriptions', () => {
  const bus = new EventBus();
  const seen = [];
  bus.on('order.*', (payload) => seen.push(['wild', payload]));
  bus.once('order.paid', (payload) => seen.push(['once', payload]));

  bus.emit('order.paid', { id: 1 });
  bus.emit('order.paid', { id: 2 });

  assert.equal(seen.filter(([k]) => k === 'wild').length, 2);
  assert.equal(seen.filter(([k]) => k === 'once').length, 1);
});
`,
      },
    ],
  },
  {
    id: 'tier-a-csv-query-engine',
    title: 'Python CSV Query & Aggregate Engine',
    tier: 'tier_a',
    runtime: 'python',
    preset: 'quick',
    expectedFileCountRange: [5, 8],
    requiredExports: ['load_csv_text', 'query_rows'],
    brief: [
      'Build a modular Python 3.12 CSV query & aggregation engine (5-8 files, stdlib only):',
      '- src/__init__.py: export load_csv_text, query_rows',
      '- src/parser.py: load_csv_text(text: str) -> list[dict] with automatic numeric coercion',
      '- src/filters.py: predicate evaluation (eq, gt, lt, in)',
      '- src/aggregations.py: group_by + sum/avg/count/min/max',
      '- src/query_engine.py: query_rows(rows, where=None, group_by=None, agg=None, order_by=None)',
    ].join('\n'),
    oracleCommand: 'python3 -m unittest discover -s __oracle__ -p "test_*.py" -v',
    oracleFiles: [
      {
        path: '__oracle__/test_oracle.py',
        language: 'python',
        content: `import unittest
from src import load_csv_text, query_rows

class TestCsvQueryEngine(unittest.TestCase):
    def test_parse_filter_and_aggregate(self):
        csv_text = "dept,salary\\neng,100\\neng,140\\nsales,80\\n"
        rows = load_csv_text(csv_text)
        self.assertEqual(len(rows), 3)
        filtered = query_rows(rows, where={"dept": "eng"})
        self.assertEqual(len(filtered), 2)
        grouped = query_rows(rows, group_by="dept", agg={"salary": "avg"})
        by_dept = {r["dept"]: r for r in grouped}
        self.assertAlmostEqual(by_dept["eng"]["salary"], 120.0)
        self.assertAlmostEqual(by_dept["sales"]["salary"], 80.0)

if __name__ == "__main__":
    unittest.main()
`,
      },
    ],
  },
  {
    id: 'tier-a-semver-resolver',
    title: 'SemVer Parser & Range Resolver',
    tier: 'tier_a',
    runtime: 'node',
    preset: 'quick',
    expectedFileCountRange: [5, 8],
    requiredExports: ['parseSemver', 'compareSemver', 'satisfiesRange', 'maxSatisfying'],
    brief: [
      'Build a modular TypeScript SemVer parser & range resolver (5-8 files):',
      '- src/types.ts: SemverVersion, Comparator types',
      '- src/parser.ts: export function parseSemver(input: string)',
      '- src/compare.ts: export function compareSemver(a: string, b: string): -1 | 0 | 1',
      '- src/range.ts: export function satisfiesRange(version: string, range: string): boolean and maxSatisfying(versions, range)',
      '- src/index.ts: re-export parseSemver, compareSemver, satisfiesRange, maxSatisfying',
      'Support exact, ^, ~, >=, <, and space-separated AND ranges. Use erasable TS with .ts imports.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSemver, satisfiesRange, maxSatisfying } from '../src/index.ts';

test('SemVer comparison and caret/tilde range matching', () => {
  assert.equal(compareSemver('1.2.3', '1.10.0'), -1);
  assert.equal(satisfiesRange('1.4.2', '^1.2.0'), true);
  assert.equal(satisfiesRange('2.0.0', '^1.2.0'), false);
  assert.equal(maxSatisfying(['1.2.0', '1.9.1', '2.0.0'], '^1.2.0'), '1.9.1');
});
`,
      },
    ],
  },
  {
    id: 'tier-a-template-engine',
    title: 'Mustache-Style Template Compiler',
    tier: 'tier_a',
    runtime: 'node',
    preset: 'quick',
    expectedFileCountRange: [5, 8],
    requiredExports: ['renderTemplate'],
    brief: [
      'Build a modular TypeScript Mustache-style template engine (5-8 files):',
      '- src/lexer.ts: tokenize text, {{var}}, {{#if key}}...{{/if}}, {{#each list}}...{{/each}}',
      '- src/parser.ts: build template AST nodes',
      '- src/renderer.ts: evaluate AST against nested context objects',
      '- src/index.ts: export function renderTemplate(template: string, data: Record<string, unknown>): string',
      'Use erasable TypeScript syntax with .ts import extensions.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { renderTemplate } from '../src/index.ts';

test('renderTemplate handles variables, conditionals, and loops', () => {
  const tpl = 'Hi {{user.name}}!{{#if show}} Items:{{#each items}} [{{this}}]{{/each}}{{/if}}';
  const out = renderTemplate(tpl, { user: { name: 'Buddhi' }, show: true, items: ['a', 'b'] });
  assert.equal(out, 'Hi Buddhi! Items: [a] [b]');
});
`,
      },
    ],
  },

  // ==========================================================================
  // TIER B: 6 Tasks (10–15 files, standard preset -> exercises Depth-1 RLM)
  // ==========================================================================
  {
    id: 'tier-b-canvas-arcade-game',
    title: 'HTML5 Canvas Arcade Game Engine',
    tier: 'tier_b',
    runtime: 'node',
    preset: 'standard',
    expectedFileCountRange: [10, 15],
    requiredExports: ['createGameEngine'],
    brief: [
      'Build a modular HTML5 Canvas 2D arcade game architecture (10-15 files) with a headless-testable core:',
      '- src/types.ts, src/math.ts, src/collision.ts (AABB), src/input.ts, src/entities/player.ts, src/entities/enemy.ts, src/entities/projectile.ts',
      '- src/scoring.ts (score, lives, wave progression), src/renderer.ts (Canvas 2D draw calls), src/loop.ts (fixed timestep)',
      '- src/engine.ts & src/index.ts: export function createGameEngine(config?) returning { state, step(dtMs), handleInput(action), spawnEnemy(e), fireProjectile(), reset() }',
      'Keep core simulation completely DOM-free so Node 22 can step physics and collisions headlessly. Use erasable TS with .ts imports.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameEngine } from '../src/index.ts';

test('createGameEngine advances physics, handles input, and resolves collisions', () => {
  const engine = createGameEngine({ width: 400, height: 300 });
  const initialX = engine.state.player.x;
  engine.handleInput('right');
  engine.step(100);
  assert.notEqual(engine.state.player.x, initialX);
  assert.equal(typeof engine.state.score, 'number');
  engine.reset();
  assert.equal(engine.state.score, 0);
});
`,
      },
    ],
  },
  {
    id: 'tier-b-kanban-board-app',
    title: 'Kanban Board Web App Engine',
    tier: 'tier_b',
    runtime: 'node',
    preset: 'standard',
    expectedFileCountRange: [10, 15],
    requiredExports: ['createKanbanBoard'],
    brief: [
      'Build a modular TypeScript Kanban board application architecture (10-15 files):',
      '- src/types.ts, src/ids.ts, src/validation.ts (WIP limits), src/columns.ts, src/cards.ts',
      '- src/search.ts (tag/text filter), src/history.ts (undo/redo), src/serialization.ts (JSON import/export)',
      '- src/view.ts (HTML renderer), src/board.ts & src/index.ts: export function createKanbanBoard(initial?)',
      'Board API must expose: addColumn(title, wipLimit?), addCard(columnId, card), moveCard(cardId, targetColumnId, index?), filterCards(query), undo(), redo(), exportJson(), getState().',
      'Enforce WIP limits when moving/adding cards (throwing or returning error without mutating). Use erasable TS with .ts imports.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { createKanbanBoard } from '../src/index.ts';

test('Kanban board manages columns, cards, WIP limits, search, and undo', () => {
  const board = createKanbanBoard();
  const todo = board.addColumn('Todo');
  const doing = board.addColumn('Doing', 1);
  const c1 = board.addCard(todo.id, { title: 'Build parser', tags: ['core'] });
  const c2 = board.addCard(todo.id, { title: 'Write docs', tags: ['docs'] });

  board.moveCard(c1.id, doing.id);
  const matches = board.filterCards('parser');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].id, c1.id);

  // WIP limit = 1 on Doing should reject moving c2
  let rejected = false;
  try {
    const res = board.moveCard(c2.id, doing.id);
    if (res && res.ok === false) rejected = true;
  } catch {
    rejected = true;
  }
  assert.equal(rejected, true);
});
`,
      },
    ],
  },
  {
    id: 'tier-b-python-data-pipeline',
    title: 'Python Data-Analysis Pipeline',
    tier: 'tier_b',
    runtime: 'python',
    preset: 'standard',
    expectedFileCountRange: [10, 15],
    requiredExports: ['run_pipeline'],
    brief: [
      'Build a modular Python 3.12 data-analysis pipeline (10-15 files, stdlib only):',
      '- src/__init__.py: export run_pipeline',
      '- src/models.py, src/ingest.py (CSV/JSON loader), src/cleaner.py (missing value imputation & dedupe)',
      '- src/outliers.py (IQR/z-score detection), src/stats.py (mean, median, stdev, rolling average)',
      '- src/grouping.py (group_by summaries), src/formatter.py (Markdown & JSON report builder)',
      '- src/pipeline.py: run_pipeline(records, value_field, group_field=None) -> dict with cleaned_count, summary, outliers, grouped, markdown_report',
    ].join('\n'),
    oracleCommand: 'python3 -m unittest discover -s __oracle__ -p "test_*.py" -v',
    oracleFiles: [
      {
        path: '__oracle__/test_oracle.py',
        language: 'python',
        content: `import unittest
from src import run_pipeline

class TestDataPipeline(unittest.TestCase):
    def test_end_to_end_pipeline(self):
        records = [
            {"id": "1", "region": "east", "amount": 10},
            {"id": "2", "region": "east", "amount": 12},
            {"id": "3", "region": "west", "amount": 11},
            {"id": "4", "region": "west", "amount": 500},
            {"id": "5", "region": "east", "amount": None},
        ]
        result = run_pipeline(records, value_field="amount", group_field="region")
        self.assertIn("summary", result)
        self.assertIn("outliers", result)
        self.assertIn("markdown_report", result)
        self.assertGreaterEqual(len(result["outliers"]), 1)
        self.assertIsInstance(result["markdown_report"], str)

if __name__ == "__main__":
    unittest.main()
`,
      },
    ],
  },
  {
    id: 'tier-b-mini-spreadsheet-engine',
    title: 'Formula Spreadsheet Recalculation Engine',
    tier: 'tier_b',
    runtime: 'node',
    preset: 'standard',
    expectedFileCountRange: [10, 15],
    requiredExports: ['createSpreadsheet'],
    brief: [
      'Build a modular TypeScript spreadsheet formula & dependency engine (10-15 files):',
      '- src/types.ts, src/cell-ref.ts (A1 parsing & range expansion), src/lexer.ts, src/parser.ts, src/evaluator.ts',
      '- src/functions.ts (SUM, AVG, MIN, MAX, IF), src/graph.ts (dependency tracking & cycle detection)',
      '- src/sheet.ts & src/index.ts: export function createSpreadsheet() returning { setCell(ref, raw), getCellValue(ref), getFormula(ref), getDependencies(ref) }',
      'Detect circular references cleanly (return error string like "#CYCLE!" or throw). Use erasable TS with .ts imports.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpreadsheet } from '../src/index.ts';

test('Spreadsheet evaluates formulas, ranges, and reactive recalculation', () => {
  const sheet = createSpreadsheet();
  sheet.setCell('A1', 10);
  sheet.setCell('A2', 20);
  sheet.setCell('A3', '=SUM(A1:A2)');
  sheet.setCell('B1', '=A3 * 2');
  assert.equal(sheet.getCellValue('A3'), 30);
  assert.equal(sheet.getCellValue('B1'), 60);

  sheet.setCell('A1', 15);
  assert.equal(sheet.getCellValue('A3'), 35);
  assert.equal(sheet.getCellValue('B1'), 70);
});
`,
      },
    ],
  },
  {
    id: 'tier-b-task-dag-runner',
    title: 'Async Task DAG Workflow Runner',
    tier: 'tier_b',
    runtime: 'node',
    preset: 'standard',
    expectedFileCountRange: [10, 15],
    requiredExports: ['runTaskDag'],
    brief: [
      'Build a modular TypeScript async Task DAG workflow runner (10-15 files):',
      '- src/types.ts, src/graph.ts (topological sort + cycle detection), src/retry.ts, src/context.ts (artifact passing)',
      '- src/trace.ts (execution timeline), src/scheduler.ts, src/runner.ts & src/index.ts: export async function runTaskDag(tasks, options?)',
      'Each task has { id, deps: string[], retries?, run: (ctx) => Promise<unknown> }. Return { status, results, order, trace }.',
      'Reject cyclic DAGs. Use erasable TS with .ts imports.',
    ].join('\n'),
    oracleCommand: 'node --experimental-strip-types --test __oracle__/oracle.test.mjs',
    oracleFiles: [
      {
        path: '__oracle__/oracle.test.mjs',
        language: 'javascript',
        content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { runTaskDag } from '../src/index.ts';

test('runTaskDag executes tasks in dependency order and passes artifacts', async () => {
  let flakyAttempts = 0;
  const out = await runTaskDag([
    { id: 'fetch', deps: [], run: async () => 21 },
    {
      id: 'double',
      deps: ['fetch'],
      retries: 1,
      run: async (ctx) => {
        flakyAttempts += 1;
        if (flakyAttempts === 1) throw new Error('transient');
        return ctx.results.fetch * 2;
      },
    },
  ]);
  assert.equal(out.results.fetch, 21);
  assert.equal(out.results.double, 42);
  assert.deepEqual(out.order, ['fetch', 'double']);
});
`,
      },
    ],
  },
  {
    id: 'tier-b-python-log-analyzer',
    title: 'Python Structured Log & Incident Analyzer',
    tier: 'tier_b',
    runtime: 'python',
    preset: 'standard',
    expectedFileCountRange: [10, 15],
    requiredExports: ['analyze_logs'],
    brief: [
      'Build a modular Python 3.12 structured log & incident analyzer (10-15 files, stdlib only):',
      '- src/__init__.py: export analyze_logs',
      '- src/models.py, src/parser.py (JSONL + key=value log lines), src/sessionizer.py (group by request_id/user_id)',
      '- src/latency.py (p50/p95/p99 latency stats), src/anomalies.py (error burst & slow-request detector)',
      '- src/report.py & src/pipeline.py: analyze_logs(lines: list[str]) -> dict with total_events, error_rate, latency_p95, anomalies, top_errors',
    ].join('\n'),
    oracleCommand: 'python3 -m unittest discover -s __oracle__ -p "test_*.py" -v',
    oracleFiles: [
      {
        path: '__oracle__/test_oracle.py',
        language: 'python',
        content: `import unittest
from src import analyze_logs

class TestLogAnalyzer(unittest.TestCase):
    def test_analyze_mixed_logs(self):
        lines = [
            '{"ts": 1, "level": "INFO", "service": "api", "latency_ms": 40, "msg": "ok"}',
            '{"ts": 2, "level": "INFO", "service": "api", "latency_ms": 55, "msg": "ok"}',
            '{"ts": 3, "level": "ERROR", "service": "api", "latency_ms": 820, "msg": "db_timeout"}',
            '{"ts": 4, "level": "ERROR", "service": "api", "latency_ms": 910, "msg": "db_timeout"}',
        ]
        report = analyze_logs(lines)
        self.assertEqual(report["total_events"], 4)
        self.assertAlmostEqual(report["error_rate"], 0.5)
        self.assertGreaterEqual(report["latency_p95"], 800)
        self.assertTrue(len(report["top_errors"]) >= 1)

if __name__ == "__main__":
    unittest.main()
`,
      },
    ],
  },
];

export function getBenchmarkTaskById(taskId: string): FactoryBenchmarkTask | undefined {
  return FACTORY_BENCHMARK_TASKS.find((t) => t.id === taskId);
}
