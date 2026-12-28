import type { PGlite } from '@electric-sql/pglite';
import type { FactoryWasmKernel } from './factory-wasm-bridge';
import type {
  FactoryCapabilitySeedEdge,
  FactoryCapabilitySeedNode,
  FactoryCapabilitySeedResult,
} from './factory.types';

/**
 * Built-in Software Factory procedural capability graph:
 * - 5 core tools (write_file, patch_file, inspect_ast, run_sandbox_cmd, search_docs)
 * - 6 SKILL.md-style playbooks
 * - 13 scoped language/phase rules attached via APPLIES_TO / REQUIRES
 */
export const FACTORY_BUILTIN_CAPABILITY_NODES: readonly FactoryCapabilitySeedNode[] = [
  // ---- Core Tools (5) ----
  {
    id: 'tool:write_file',
    kind: 'tool',
    name: 'write_file',
    description: 'Create or replace a file in the Software Factory virtual filesystem.',
    payload: {
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path from Blueprint DAG.' },
          language: { type: 'string', description: 'Language identifier (typescript, python, etc.).' },
          content: { type: 'string', description: 'Complete file source contents.' },
        },
        required: ['path', 'language', 'content'],
      },
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification', 'documentation'] },
    ],
  },
  {
    id: 'tool:patch_file',
    kind: 'tool',
    name: 'patch_file',
    description: 'Apply a targeted search-and-replace patch to an existing file via FuzzyReplaceEngine.',
    payload: {
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Existing file path to patch.' },
          search: { type: 'string', description: 'Unique existing code block to replace.' },
          replace: { type: 'string', description: 'Replacement code block.' },
        },
        required: ['path', 'search', 'replace'],
      },
    },
    preconditions: [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }],
  },
  {
    id: 'tool:inspect_ast',
    kind: 'tool',
    name: 'inspect_ast',
    description:
      'Execute a depth-1 read-only AST symbol lookup, call-graph edge query, or bounded line slice.',
    payload: {
      schema: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['find_symbol', 'get_edges', 'read_file_slice'],
          },
          pattern: { type: 'string' },
          symbol_id: { type: 'string' },
          file_path: { type: 'string' },
          start_line: { type: 'integer' },
          end_line: { type: 'integer' },
        },
        required: ['kind'],
      },
    },
    preconditions: [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }],
  },
  {
    id: 'tool:run_sandbox_cmd',
    kind: 'tool',
    name: 'run_sandbox_cmd',
    description:
      'Execute a build, typecheck, or test command inside the local OpenSandbox container.',
    payload: {
      schema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Non-interactive shell command to run.' },
          timeoutMs: { type: 'integer', description: 'Execution timeout in milliseconds.' },
        },
        required: ['command'],
      },
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification'] },
      { key: 'compute_mode', op: 'neq', value: 'offline' },
      { key: 'flags', op: 'has', value: 'sandbox_connected' },
    ],
  },
  {
    id: 'tool:search_docs',
    kind: 'tool',
    name: 'search_docs',
    description:
      'Query SearXNG and Crawl4AI via buddhi-ai-sandbox to fetch external library documentation.',
    payload: {
      schema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Focused documentation search query.' },
          maxResults: { type: 'integer', description: 'Maximum docs pages to ingest (1-3).' },
        },
        required: ['query'],
      },
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
      { key: 'compute_mode', op: 'neq', value: 'offline' },
      { key: 'flags', op: 'has', value: 'sandbox_connected' },
    ],
  },

  // ---- Core Skills (6) ----
  {
    id: 'skill:prd-contract-writer',
    kind: 'skill',
    name: 'prd-contract-writer',
    description: 'Author a concise, testable JSON PRD with goals, user stories, and acceptance criteria.',
    payload: {
      playbook: [
        '1. Distill the user brief into 3-6 concrete goals and measurable acceptance criteria.',
        '2. Keep scope bounded to the selected preset (quick: 3-6 files, standard: 8-15 files).',
        '3. Emit strictly valid JSON with keys: goals, userStories, acceptanceCriteria, constraints.',
      ].join('\n'),
    },
    preconditions: [
      { key: 'phase', op: 'eq', value: 'requirements' },
      { key: 'role', op: 'eq', value: 'product_manager' },
    ],
  },
  {
    id: 'skill:blueprint-dag-architect',
    kind: 'skill',
    name: 'blueprint-dag-architect',
    description: 'Design a topological ReWOO File DAG Blueprint with interfaces and verification command.',
    payload: {
      playbook: [
        '1. Order files[] topologically: leaf types/utils first, entrypoints and tests last.',
        '2. Declare shared interfaces[] and exact exports per file so sibling turns stay consistent.',
        '3. Specify one deterministic verificationCommand (e.g. vitest run, tsc --noEmit, pytest).',
      ].join('\n'),
    },
    preconditions: [
      { key: 'phase', op: 'eq', value: 'architecture' },
      { key: 'role', op: 'eq', value: 'architect' },
    ],
  },
  {
    id: 'skill:ts-strict-module',
    kind: 'skill',
    name: 'ts-strict-module',
    description: 'Write strict, well-typed TypeScript modules with clean exports and zero implicit any.',
    payload: {
      playbook: [
        '1. Honor exported signatures from the Blueprint DAG and imported AST symbols.',
        '2. Prefer pure functions, readonly data structures, and explicit error handling.',
        '3. Avoid circular imports and unused variables.',
      ].join('\n'),
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification'] },
      { key: 'language', op: 'in', value: ['typescript', 'tsx'] },
    ],
  },
  {
    id: 'skill:canvas-game-loop',
    kind: 'skill',
    name: 'canvas-game-loop',
    description: 'Build 60 FPS 2D HTML5 Canvas loops with fixed-timestep physics and clean state separation.',
    payload: {
      playbook: [
        '1. Separate pure simulation step(state, dt, input) from Canvas2D render(ctx, state).',
        '2. Clamp delta time (dt <= 0.05s) and support pause/reset cleanly.',
        '3. Avoid WebGL contexts to prevent WebGPU contention.',
      ].join('\n'),
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification'] },
      { key: 'language', op: 'in', value: ['typescript', 'javascript', 'html'] },
    ],
  },
  {
    id: 'skill:vitest-unit-author',
    kind: 'skill',
    name: 'vitest-unit-author',
    description: 'Write fast, deterministic Vitest unit tests covering happy paths and edge cases.',
    payload: {
      playbook: [
        '1. Import only public exports from the target module.',
        '2. Structure tests with clear Arrange-Act-Assert blocks and zero network/clock flakiness.',
        '3. Assert exact outputs, boundary inputs, and error conditions.',
      ].join('\n'),
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification'] },
      { key: 'language', op: 'in', value: ['typescript', 'tsx', 'javascript'] },
    ],
  },
  {
    id: 'skill:python-data-script',
    kind: 'skill',
    name: 'python-data-script',
    description: 'Write clean, typed Python modules compatible with Pyodide and pytest.',
    payload: {
      playbook: [
        '1. Use standard type hints and dataclasses for structured records.',
        '2. Keep core transforms in pure functions and guard CLI entrypoints with __main__.',
        '3. Prefer stdlib modules unless extra packages are declared in the Blueprint.',
      ].join('\n'),
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification'] },
      { key: 'language', op: 'eq', value: 'python' },
    ],
  },

  // ---- Scoped Rules (13) ----
  {
    id: 'rule:ts-strict-types',
    kind: 'rule',
    name: 'ts-strict-types',
    description: 'Enforce strict TypeScript types, explicit exported return types, and null safety.',
    payload: {
      rule: 'Never use `any`. Annotate exported function parameters and return types explicitly.',
    },
    preconditions: [{ key: 'language', op: 'in', value: ['typescript', 'tsx'] }],
  },
  {
    id: 'rule:esm-relative-imports',
    kind: 'rule',
    name: 'esm-relative-imports',
    description: 'Restrict imports to approved Blueprint files and declared dependencies.',
    payload: {
      rule: 'Use relative ESM imports matching Blueprint paths. Never invent undeclared npm packages.',
    },
    preconditions: [{ key: 'language', op: 'in', value: ['typescript', 'tsx', 'javascript'] }],
  },
  {
    id: 'rule:minimal-diff-patch',
    kind: 'rule',
    name: 'minimal-diff-patch',
    description: 'Keep patch_file edits tightly scoped with unique surrounding context.',
    payload: {
      rule: 'Include 2-3 unique context lines around edits in patch_file; never rewrite untouched functions.',
    },
    preconditions: [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }],
  },
  {
    id: 'rule:rlm-depth-1-budget',
    kind: 'rule',
    name: 'rlm-depth-1-budget',
    description: 'Cap RLM AST inspection to one concise query per file turn.',
    payload: {
      rule: 'Emit at most 1 inspect_ast query per turn; check signatures before requesting line slices.',
    },
    preconditions: [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }],
  },
  {
    id: 'rule:sandbox-deterministic-cmd',
    kind: 'rule',
    name: 'sandbox-deterministic-cmd',
    description: 'Run only non-interactive, bounded commands inside OpenSandbox.',
    payload: {
      rule: 'Pass non-interactive flags (e.g. --run, --watch=false, CI=1); never launch watch servers.',
    },
    preconditions: [{ key: 'compute_mode', op: 'neq', value: 'offline' }],
  },
  {
    id: 'rule:python-pyodide-safe',
    kind: 'rule',
    name: 'python-pyodide-safe',
    description: 'Keep Python scripts free of blocking interactive stdin or OS-specific calls.',
    payload: {
      rule: 'Avoid input() and OS-specific subprocess calls so scripts run identically in Pyodide and Linux.',
    },
    preconditions: [{ key: 'language', op: 'eq', value: 'python' }],
  },
  {
    id: 'rule:html-semantic-a11y',
    kind: 'rule',
    name: 'html-semantic-a11y',
    description: 'Use semantic HTML landmarks, accessible labels, and responsive viewport meta.',
    payload: {
      rule: 'Include <!DOCTYPE html>, lang attribute, viewport meta, semantic landmarks, and aria-labels.',
    },
    preconditions: [{ key: 'language', op: 'in', value: ['html', 'tsx'] }],
  },
  {
    id: 'rule:css-scoped-tokens',
    kind: 'rule',
    name: 'css-scoped-tokens',
    description: 'Use CSS custom properties and modern layout primitives cleanly.',
    payload: {
      rule: 'Define :root color/spacing tokens and use flex/grid; avoid !important overrides.',
    },
    preconditions: [{ key: 'language', op: 'eq', value: 'css' }],
  },
  {
    id: 'rule:json-strict-syntax',
    kind: 'rule',
    name: 'json-strict-syntax',
    description: 'Emit strictly valid RFC 8259 JSON without comments or trailing commas.',
    payload: {
      rule: 'Output strict JSON only: double-quoted keys, no trailing commas, no JS comments.',
    },
    preconditions: [{ key: 'language', op: 'eq', value: 'json' }],
  },
  {
    id: 'rule:qa-root-cause-fix',
    kind: 'rule',
    name: 'qa-root-cause-fix',
    description: 'Resolve failing verification errors at the root cause without weakening tests.',
    payload: {
      rule: 'Fix the underlying bug causing the test or compiler error; never delete or weaken assertions.',
    },
    preconditions: [
      { key: 'phase', op: 'eq', value: 'verification' },
      { key: 'role', op: 'eq', value: 'qa_engineer' },
    ],
  },
  {
    id: 'rule:prd-json-only',
    kind: 'rule',
    name: 'prd-json-only',
    description: 'Return raw JSON PRD payload without markdown chatter.',
    payload: {
      rule: 'Return strictly valid JSON matching the PRD contract with no prose outside JSON.',
    },
    preconditions: [{ key: 'phase', op: 'eq', value: 'requirements' }],
  },
  {
    id: 'rule:dag-acyclic-order',
    kind: 'rule',
    name: 'dag-acyclic-order',
    description: 'Ensure Blueprint file dependencies form an acyclic topological ordering.',
    payload: {
      rule: 'Every dependency listed in files[i].dependencies must appear at an earlier index j < i.',
    },
    preconditions: [{ key: 'phase', op: 'eq', value: 'architecture' }],
  },
  {
    id: 'rule:readme-grounded-manifest',
    kind: 'rule',
    name: 'readme-grounded-manifest',
    description: 'Ground README documentation strictly in verified files and real commands.',
    payload: {
      rule: 'Reference only files present in the verified manifest and the exact verificationCommand.',
    },
    preconditions: [{ key: 'phase', op: 'eq', value: 'documentation' }],
  },
];

export const FACTORY_BUILTIN_CAPABILITY_EDGES: readonly FactoryCapabilitySeedEdge[] = [
  // Skill -> Tool REQUIRES edges
  { sourceId: 'skill:ts-strict-module', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:canvas-game-loop', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:vitest-unit-author', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:python-data-script', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },

  // Rule -> Tool / Skill APPLIES_TO soft-attachment edges
  { sourceId: 'rule:ts-strict-types', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:ts-strict-types', targetId: 'tool:patch_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:ts-strict-types', targetId: 'skill:ts-strict-module', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:esm-relative-imports', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 0.9 },
  { sourceId: 'rule:esm-relative-imports', targetId: 'tool:patch_file', relation: 'APPLIES_TO', weight: 0.9 },
  { sourceId: 'rule:minimal-diff-patch', targetId: 'tool:patch_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:rlm-depth-1-budget', targetId: 'tool:inspect_ast', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:sandbox-deterministic-cmd', targetId: 'tool:run_sandbox_cmd', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:python-pyodide-safe', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:python-pyodide-safe', targetId: 'skill:python-data-script', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:html-semantic-a11y', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 0.85 },
  { sourceId: 'rule:css-scoped-tokens', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 0.85 },
  { sourceId: 'rule:json-strict-syntax', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 0.85 },
  { sourceId: 'rule:qa-root-cause-fix', targetId: 'tool:patch_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:qa-root-cause-fix', targetId: 'tool:run_sandbox_cmd', relation: 'APPLIES_TO', weight: 0.95 },
  { sourceId: 'rule:prd-json-only', targetId: 'skill:prd-contract-writer', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:dag-acyclic-order', targetId: 'skill:blueprint-dag-architect', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:readme-grounded-manifest', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 0.95 },
];

export function serializeCapabilityForTokenCount(node: FactoryCapabilitySeedNode): string {
  return `[${node.kind.toUpperCase()}] ${node.name}: ${node.description}\n${JSON.stringify(node.payload)}`;
}

export function computeCapabilityTokenCost(
  node: FactoryCapabilitySeedNode,
  wasm?: FactoryWasmKernel | null,
): number {
  const serialized = serializeCapabilityForTokenCount(node);
  if (wasm) {
    return Math.max(1, wasm.countTokens(serialized));
  }
  if (typeof node.fallbackTokenCost === 'number' && node.fallbackTokenCost > 0) {
    return Math.floor(node.fallbackTokenCost);
  }
  return Math.max(1, Math.ceil(serialized.length / 4));
}

/**
 * Idempotently seeds `cap_nodes` and `cap_edges` in PGlite with WASM-computed `token_cost`.
 */
export async function seedFactoryCapabilities(
  db: PGlite,
  wasm?: FactoryWasmKernel | null,
  options?: {
    readonly force?: boolean;
    readonly nodes?: readonly FactoryCapabilitySeedNode[];
    readonly edges?: readonly FactoryCapabilitySeedEdge[];
  },
): Promise<FactoryCapabilitySeedResult> {
  const nodes = options?.nodes ?? FACTORY_BUILTIN_CAPABILITY_NODES;
  const edges = options?.edges ?? FACTORY_BUILTIN_CAPABILITY_EDGES;
  const force = options?.force ?? false;

  if (!force && !options?.nodes) {
    const countRes = await db.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM cap_nodes`,
    );
    const existingCount = Number(countRes.rows[0]?.cnt ?? 0);
    if (existingCount >= nodes.length) {
      return {
        seededNodes: 0,
        seededEdges: 0,
        alreadySeeded: true,
      };
    }
  }

  let seededNodes = 0;
  let seededEdges = 0;

  await db.transaction(async (tx) => {
    for (const node of nodes) {
      const tokenCost = computeCapabilityTokenCost(node, wasm);
      const sql = force
        ? `INSERT INTO cap_nodes (id, kind, name, description, payload_json, preconditions, token_cost)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
           ON CONFLICT (id) DO UPDATE SET
             kind = EXCLUDED.kind,
             name = EXCLUDED.name,
             description = EXCLUDED.description,
             payload_json = EXCLUDED.payload_json,
             preconditions = EXCLUDED.preconditions,
             token_cost = EXCLUDED.token_cost`
        : `INSERT INTO cap_nodes (id, kind, name, description, payload_json, preconditions, token_cost)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
           ON CONFLICT (id) DO NOTHING`;

      await tx.query(sql, [
        node.id,
        node.kind,
        node.name,
        node.description,
        JSON.stringify(node.payload),
        JSON.stringify(node.preconditions),
        tokenCost,
      ]);
      seededNodes++;
    }

    for (const edge of edges) {
      const weight = edge.weight ?? 1.0;
      const sql = force
        ? `INSERT INTO cap_edges (source_id, target_id, relation, weight)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (source_id, target_id, relation) DO UPDATE SET
             weight = EXCLUDED.weight`
        : `INSERT INTO cap_edges (source_id, target_id, relation, weight)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (source_id, target_id, relation) DO NOTHING`;

      await tx.query(sql, [edge.sourceId, edge.targetId, edge.relation, weight]);
      seededEdges++;
    }
  });

  return {
    seededNodes,
    seededEdges,
    alreadySeeded: false,
  };
}
