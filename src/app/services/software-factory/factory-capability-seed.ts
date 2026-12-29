import type { PGlite } from '@electric-sql/pglite';
import type { FactoryWasmKernel } from './factory-wasm-bridge';
import type {
  FactoryCapabilitySeedEdge,
  FactoryCapabilitySeedNode,
  FactoryCapabilitySeedResult,
} from './factory.types';

/**
 * Built-in Software Factory procedural capability graph (Next.js 16.x Browser WebContainer):
 * - 4 core tools (write_file, patch_file, inspect_ast, run_sandbox_cmd)
 * - 2 SOP planning skills (prd-contract-writer, blueprint-dag-architect)
 * - 7 hierarchical Next.js 16.x App Router capability skills with executable metadata
 *   (`playbook`, `starter_snippet`, `verify_check`)
 * - Scoped rules attached via APPLIES_TO / REQUIRES / DEPENDS_ON
 */
export const FACTORY_BUILTIN_CAPABILITY_NODES: readonly FactoryCapabilitySeedNode[] = [
  // ---- Core Tools (4) ----
  {
    id: 'tool:write_file',
    kind: 'tool',
    name: 'write_file',
    description: 'Create or replace a file in the Software Factory virtual filesystem.',
    tags: ['core', 'vfs'],
    payload: {
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path from Blueprint DAG.' },
          language: { type: 'string', description: 'Language identifier (typescript, tsx, css, json).' },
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
    tags: ['core', 'vfs'],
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
    tags: ['core', 'ast'],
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
      'Execute a Node.js, npm, TypeScript, Vitest, or Next.js command inside the browser Rust WASM WebContainer.',
    tags: ['core', 'webcontainer', 'verification'],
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
    preconditions: [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }],
  },
  {
    id: 'tool:pm_manage_kanban',
    kind: 'tool',
    name: 'pm_manage_kanban',
    description:
      'Create new Kanban tasks or reopen existing tasks on the Software Factory board from Customer <-> BA/PM chat instructions.',
    tags: ['core', 'pm', 'ba', 'kanban'],
    payload: {
      schema: {
        type: 'object',
        properties: {
          reply: { type: 'string', description: 'Concise reply to the customer.' },
          newTasks: { type: 'array', description: 'New Kanban tasks to add to To Do.' },
          reopenTaskKeys: { type: 'array', description: 'Existing T-XX task keys to reopen.' },
        },
        required: ['reply'],
      },
    },
    preconditions: [
      { key: 'role', op: 'in', value: ['business_analyst', 'product_manager'] },
      { key: 'flags', op: 'has', value: 'pm_chat' },
    ],
  },
  {
    id: 'tool:search_knowledge_base',
    kind: 'tool',
    name: 'search_knowledge_base',
    description:
      'Search the user local Knowledge Base (RAG) for domain specifications, guidelines, or existing documentation.',
    tags: ['core', 'ba', 'rag', 'knowledge-base'],
    payload: {
      schema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query for local Knowledge Base.' },
          topK: { type: 'integer', description: 'Max number of passages to retrieve (default 4).' },
        },
        required: ['query'],
      },
    },
    preconditions: [
      { key: 'role', op: 'eq', value: 'business_analyst' },
    ],
  },
  {
    id: 'tool:search_openalex',
    kind: 'tool',
    name: 'search_openalex',
    description:
      'Search OpenAlex academic literature for algorithms, domain research, or best-practice references.',
    tags: ['core', 'ba', 'research', 'openalex'],
    payload: {
      schema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Academic search query for OpenAlex.' },
          perPage: { type: 'integer', description: 'Number of papers to retrieve (default 3).' },
        },
        required: ['query'],
      },
    },
    preconditions: [
      { key: 'role', op: 'eq', value: 'business_analyst' },
    ],
  },

  // ---- SOP Planning Skills (2) ----
  {
    id: 'skill:prd-contract-writer',
    kind: 'skill',
    name: 'prd-contract-writer',
    description: 'Author a concise, testable JSON PRD scoped for a Next.js 16.x App Router web app.',
    tags: ['sop', 'prd', 'nextjs'],
    payload: {
      playbook: [
        '1. Distill the user brief into 3-6 concrete goals and measurable acceptance criteria.',
        '2. Target Next.js 16.x App Router with React 19, TypeScript, Tailwind CSS, and optional in-browser PGlite.',
        '3. Emit strictly valid JSON with keys: goals, userStories, acceptanceCriteria, constraints.',
      ].join('\n'),
    },
    preconditions: [
      { key: 'phase', op: 'eq', value: 'requirements' },
      { key: 'role', op: 'in', value: ['business_analyst', 'product_manager'] },
    ],
  },
  {
    id: 'skill:blueprint-dag-architect',
    kind: 'skill',
    name: 'blueprint-dag-architect',
    description: 'Design a topological SOLID/SRP Next.js 16.x App Router File DAG Blueprint sized for an 8,000-token context window.',
    tags: ['sop', 'architecture', 'nextjs', 'solid', 'srp'],
    payload: {
      playbook: [
        '1. Follow SOLID principles, especially Single-Responsibility Principle (SRP): each file must have one focused responsibility so its implementation task fits comfortably inside an 8,000-token context window.',
        '2. Order files[] topologically: shared types/lib/db first, focused UI components and API routes next, app/page.tsx and Vitest tests last. Never combine unrelated logic into one monolithic file.',
        '3. Specify deterministic verificationCommand (e.g. npx tsc --noEmit && npx vitest run).',
      ].join('\n'),
    },
    preconditions: [
      { key: 'phase', op: 'eq', value: 'architecture' },
      { key: 'role', op: 'eq', value: 'architect' },
    ],
  },

  // ---- 7 Hierarchical Next.js 16.x App Router Capability Skills ----
  {
    id: 'skill:nextjs-app-router',
    kind: 'skill',
    name: 'nextjs-app-router',
    description: 'Core Next.js 16.x App Router architecture: layouts, pages, metadata, loading and error boundaries.',
    tags: ['nextjs', 'app-router', 'routing'],
    payload: {
      playbook: [
        '1. Place routes under src/app/ with layout.tsx, page.tsx, loading.tsx, and error.tsx.',
        '2. Export static Metadata or generateMetadata() from Server Components only.',
        '3. Await async params and searchParams in Next.js 16 page/layout/route handlers.',
      ].join('\n'),
      starter_snippet: `import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'App',
  description: 'Built with Next.js 16 App Router',
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  return <main className="mx-auto max-w-5xl p-6">{JSON.stringify(params)}</main>;
}`,
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
  {
    id: 'skill:nextjs-rsc-vs-client',
    kind: 'skill',
    name: 'nextjs-rsc-vs-client',
    description: 'Enforce React 19 Server vs Client Component boundaries and serializable props.',
    tags: ['nextjs', 'rsc', 'react19'],
    payload: {
      playbook: [
        '1. Default components to Server Components; add "use client" at line 1 only when using hooks, event handlers, or browser APIs.',
        '2. Keep Client Components small leaf islands; pass only JSON-serializable props across the RSC boundary.',
        '3. Never import server-only DB/fs modules inside "use client" files.',
      ].join('\n'),
      starter_snippet: `'use client';

import { useState } from 'react';

export function CounterIsland({ initialCount }: { initialCount: number }) {
  const [count, setCount] = useState(initialCount);
  return (
    <button type="button" onClick={() => setCount((c) => c + 1)}>
      Count: {count}
    </button>
  );
}`,
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification'] },
      { key: 'language', op: 'in', value: ['typescript', 'tsx'] },
    ],
  },
  {
    id: 'skill:nextjs-route-handlers',
    kind: 'skill',
    name: 'nextjs-route-handlers',
    description: 'Build typed REST API endpoints in src/app/api/**/route.ts with NextRequest/NextResponse and validation.',
    tags: ['nextjs', 'api', 'route-handlers'],
    payload: {
      playbook: [
        '1. Export named HTTP handlers (GET, POST, PATCH, DELETE) from src/app/api/<resource>/route.ts.',
        '2. Validate JSON request payloads and return explicit HTTP status codes (200, 201, 400, 404, 500).',
        '3. Keep business logic in pure helper functions under src/lib/ so Vitest can test them directly.',
      ].join('\n'),
      starter_snippet: `import { NextRequest, NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({ ok: true });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  return NextResponse.json({ created: body }, { status: 201 });
}`,
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
  {
    id: 'skill:nextjs-server-actions',
    kind: 'skill',
    name: 'nextjs-server-actions',
    description: 'Implement Next.js "use server" mutations, form actions, and revalidatePath cache invalidation.',
    tags: ['nextjs', 'server-actions', 'mutations'],
    payload: {
      playbook: [
        '1. Place server mutations in dedicated src/app/actions/*.ts modules starting with "use server".',
        '2. Validate FormData or typed arguments, return structured { ok, data, error } objects, and call revalidatePath().',
        '3. Pair with React 19 useActionState / useTransition in Client Components for pending UI states.',
      ].join('\n'),
      starter_snippet: `'use server';

import { revalidatePath } from 'next/cache';

export async function createItemAction(formData: FormData) {
  const title = String(formData.get('title') ?? '').trim();
  if (!title) return { ok: false as const, error: 'Title is required' };
  revalidatePath('/');
  return { ok: true as const, title };
}`,
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification'] },
    ],
  },
  {
    id: 'skill:nextjs-tailwind-ui',
    kind: 'skill',
    name: 'nextjs-tailwind-ui',
    description: 'Craft responsive, accessible React 19 UI components with Tailwind CSS utility classes.',
    tags: ['nextjs', 'tailwind', 'ui', 'a11y'],
    payload: {
      playbook: [
        '1. Use semantic HTML landmarks (<header>, <main>, <section>, <nav>), labels, and keyboard-accessible controls.',
        '2. Compose responsive Tailwind layouts with clean spacing, dark/light contrast, and focus-visible rings.',
        '3. Extract reusable UI primitives under src/components/ui/.',
      ].join('\n'),
      starter_snippet: `export function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <h2 className="mb-3 text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}`,
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification'] },
    ],
  },
  {
    id: 'skill:nextjs-pglite-data',
    kind: 'skill',
    name: 'nextjs-pglite-data',
    description: 'In-browser PostgreSQL persistence using @electric-sql/pglite with parameterized SQL queries.',
    tags: ['nextjs', 'pglite', 'database', 'sql'],
    payload: {
      playbook: [
        '1. Lazily initialize a singleton PGlite instance in src/lib/db.ts with idempotent CREATE TABLE IF NOT EXISTS migrations.',
        '2. Always use parameterized queries ($1, $2) — never interpolate user input into SQL strings.',
        '3. Expose typed repository functions testable with in-memory PGlite inside Vitest.',
      ].join('\n'),
      starter_snippet: `import { PGlite } from '@electric-sql/pglite';

let dbPromise: Promise<PGlite> | null = null;

export function getDb(): Promise<PGlite> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = new PGlite();
      await db.exec(\`CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, title TEXT NOT NULL);\`);
      return db;
    })();
  }
  return dbPromise;
}`,
      verify_check: 'npx vitest run',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
  {
    id: 'skill:nextjs-testing-verify',
    kind: 'skill',
    name: 'nextjs-testing-verify',
    description: 'Write deterministic Vitest unit/component tests and verify with tsc and Next.js build checks.',
    tags: ['nextjs', 'vitest', 'testing', 'verification'],
    payload: {
      playbook: [
        '1. Author colocated *.test.ts(x) suites covering core business logic, route handlers, and edge cases.',
        '2. Keep tests deterministic with zero external network calls or real wall-clock waits.',
        '3. Run npx tsc --noEmit and npx vitest run inside the browser WebContainer before completing.',
      ].join('\n'),
      starter_snippet: `import { describe, expect, it } from 'vitest';

describe('domain logic', () => {
  it('validates input cleanly', () => {
    expect(true).toBe(true);
  });
});`,
      verify_check: 'npx tsc --noEmit && npx vitest run',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification'] },
    ],
  },

  // ---- Scoped Rules (7) ----
  {
    id: 'rule:ts-strict-types',
    kind: 'rule',
    name: 'ts-strict-types',
    description: 'Enforce strict TypeScript typing with zero implicit any or unsafe casts.',
    tags: ['typescript', 'rule'],
    payload: {
      rule: 'All function parameters, return types, and exported interfaces must be explicitly typed.',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['coding', 'verification'] },
      { key: 'language', op: 'in', value: ['typescript', 'tsx'] },
    ],
  },
  {
    id: 'rule:nextjs-webpack-wasm-compat',
    kind: 'rule',
    name: 'nextjs-webpack-wasm-compat',
    description: 'Keep next.config and dependencies compatible with browser WebContainer (webpack + @next/swc-wasm-nodejs).',
    tags: ['nextjs', 'webcontainer', 'rule'],
    payload: {
      rule: 'Never depend on native C++/Rust OS binaries (sharp, better-sqlite3, canvas). Use pure JS/WASM packages such as @electric-sql/pglite and next/image unoptimized: true.',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
  {
    id: 'rule:minimal-diff-patch',
    kind: 'rule',
    name: 'minimal-diff-patch',
    description: 'Prefer surgical patch_file edits over full-file rewrites during QA fixes.',
    tags: ['core', 'qa', 'rule'],
    payload: {
      rule: 'Include 2-3 surrounding context lines in search blocks so FuzzyReplaceEngine matches uniquely.',
    },
    preconditions: [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }],
  },
  {
    id: 'rule:rlm-depth-1-budget',
    kind: 'rule',
    name: 'rlm-depth-1-budget',
    description: 'Keep AST inspections bounded to depth 1 and focused symbol queries.',
    tags: ['core', 'ast', 'rule'],
    payload: {
      rule: 'Use inspect_ast only to verify exact exported signatures before writing dependent files.',
    },
    preconditions: [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }],
  },
  {
    id: 'rule:qa-root-cause-fix',
    kind: 'rule',
    name: 'qa-root-cause-fix',
    description: 'Fix the root cause of test/typecheck failures rather than weakening assertions.',
    tags: ['qa', 'verification', 'rule'],
    payload: {
      rule: 'Never delete or loosen failing tests to make verification pass; patch the underlying implementation.',
    },
    preconditions: [{ key: 'phase', op: 'eq', value: 'verification' }],
  },
  {
    id: 'rule:prd-json-only',
    kind: 'rule',
    name: 'prd-json-only',
    description: 'Emit strictly valid JSON for the PRD artifact.',
    tags: ['sop', 'prd', 'rule'],
    payload: {
      rule: 'Return pure JSON with goals, userStories, acceptanceCriteria, and constraints.',
    },
    preconditions: [{ key: 'phase', op: 'eq', value: 'requirements' }],
  },
  {
    id: 'rule:dag-acyclic-order',
    kind: 'rule',
    name: 'dag-acyclic-order',
    description: 'Ensure Blueprint file dependencies form a strict acyclic DAG.',
    tags: ['sop', 'architecture', 'rule'],
    payload: {
      rule: 'Every dependency listed on a file node must appear earlier in Blueprint.files[].',
    },
    preconditions: [{ key: 'phase', op: 'eq', value: 'architecture' }],
  },
];

export const FACTORY_BUILTIN_CAPABILITY_EDGES: readonly FactoryCapabilitySeedEdge[] = [
  // Hierarchical Next.js Skill dependencies (DEPENDS_ON)
  { sourceId: 'skill:nextjs-rsc-vs-client', targetId: 'skill:nextjs-app-router', relation: 'DEPENDS_ON', weight: 1.0 },
  { sourceId: 'skill:nextjs-route-handlers', targetId: 'skill:nextjs-app-router', relation: 'DEPENDS_ON', weight: 1.0 },
  { sourceId: 'skill:nextjs-server-actions', targetId: 'skill:nextjs-rsc-vs-client', relation: 'DEPENDS_ON', weight: 1.0 },
  { sourceId: 'skill:nextjs-tailwind-ui', targetId: 'skill:nextjs-app-router', relation: 'DEPENDS_ON', weight: 0.9 },
  { sourceId: 'skill:nextjs-pglite-data', targetId: 'skill:nextjs-route-handlers', relation: 'DEPENDS_ON', weight: 0.9 },
  { sourceId: 'skill:nextjs-testing-verify', targetId: 'skill:nextjs-app-router', relation: 'DEPENDS_ON', weight: 0.9 },

  // Skill -> Tool REQUIRES edges
  { sourceId: 'skill:nextjs-app-router', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-rsc-vs-client', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-route-handlers', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-server-actions', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-tailwind-ui', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-pglite-data', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-testing-verify', targetId: 'tool:run_sandbox_cmd', relation: 'REQUIRES', weight: 1.0 },

  // Rule -> Skill / Tool APPLIES_TO edges
  { sourceId: 'rule:ts-strict-types', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:ts-strict-types', targetId: 'tool:patch_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:ts-strict-types', targetId: 'skill:nextjs-app-router', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:nextjs-webpack-wasm-compat', targetId: 'skill:nextjs-app-router', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:nextjs-webpack-wasm-compat', targetId: 'skill:nextjs-pglite-data', relation: 'APPLIES_TO', weight: 0.95 },
  { sourceId: 'rule:minimal-diff-patch', targetId: 'tool:patch_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:rlm-depth-1-budget', targetId: 'tool:inspect_ast', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:qa-root-cause-fix', targetId: 'tool:patch_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:qa-root-cause-fix', targetId: 'tool:run_sandbox_cmd', relation: 'APPLIES_TO', weight: 0.95 },
  { sourceId: 'rule:prd-json-only', targetId: 'skill:prd-contract-writer', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:dag-acyclic-order', targetId: 'skill:blueprint-dag-architect', relation: 'APPLIES_TO', weight: 1.0 },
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
 * Non-destructive capability seeder:
 * - Inserts missing built-in nodes and auto-updates untouched built-ins (`source = 'builtin' AND is_customized = FALSE`).
 * - Preserves user-created nodes (`source = 'user'`) and user-edited built-ins (`is_customized = TRUE`) unless `force: true`.
 * - Removes retired built-in nodes (e.g. `tool:search_docs`) only if untouched.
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
  const now = Date.now();

  if (!force && !options?.nodes) {
    const activeIds = nodes.map((n) => n.id);
    const existingRes = await db.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM cap_nodes WHERE id = ANY($1::text[])`,
      [activeIds],
    );
    if (Number(existingRes.rows[0]?.cnt ?? 0) === nodes.length) {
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
    // Clean up retired untouched built-ins when seeding default built-in set
    if (!options?.nodes) {
      const activeBuiltinIds = nodes.map((n) => n.id);
      await tx.query(
        `DELETE FROM cap_nodes
         WHERE source = 'builtin'
           AND is_customized = FALSE
           AND NOT (id = ANY($1::text[]))`,
        [activeBuiltinIds],
      );
    }

    for (const node of nodes) {
      const tokenCost = computeCapabilityTokenCost(node, wasm);
      const tags = node.tags ?? [];
      const enabled = node.enabled ?? true;

      const sql = force
        ? `INSERT INTO cap_nodes (id, kind, name, description, payload_json, preconditions, token_cost, enabled, tags, source, is_customized, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9::jsonb, 'builtin', FALSE, $10)
           ON CONFLICT (id) DO UPDATE SET
             kind = EXCLUDED.kind,
             name = EXCLUDED.name,
             description = EXCLUDED.description,
             payload_json = EXCLUDED.payload_json,
             preconditions = EXCLUDED.preconditions,
             token_cost = EXCLUDED.token_cost,
             enabled = EXCLUDED.enabled,
             tags = EXCLUDED.tags,
             source = 'builtin',
             is_customized = FALSE,
             updated_at = EXCLUDED.updated_at`
        : `INSERT INTO cap_nodes (id, kind, name, description, payload_json, preconditions, token_cost, enabled, tags, source, is_customized, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9::jsonb, 'builtin', FALSE, $10)
           ON CONFLICT (id) DO UPDATE SET
             kind = EXCLUDED.kind,
             name = EXCLUDED.name,
             description = EXCLUDED.description,
             payload_json = EXCLUDED.payload_json,
             preconditions = EXCLUDED.preconditions,
             token_cost = EXCLUDED.token_cost,
             tags = EXCLUDED.tags,
             updated_at = EXCLUDED.updated_at
           WHERE cap_nodes.source = 'builtin' AND cap_nodes.is_customized = FALSE`;

      await tx.query(sql, [
        node.id,
        node.kind,
        node.name,
        node.description,
        JSON.stringify(node.payload),
        JSON.stringify(node.preconditions),
        tokenCost,
        enabled,
        JSON.stringify(tags),
        now,
      ]);
      seededNodes++;
    }

    for (const edge of edges) {
      const weight = edge.weight ?? 1.0;
      await tx.query(
        `INSERT INTO cap_edges (source_id, target_id, relation, weight)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (source_id, target_id, relation) DO UPDATE SET
           weight = EXCLUDED.weight`,
        [edge.sourceId, edge.targetId, edge.relation, weight],
      );
      seededEdges++;
    }
  });

  return {
    seededNodes,
    seededEdges,
    alreadySeeded: false,
  };
}

/**
 * Resets a single built-in capability node (or all built-in nodes when `nodeId` is omitted)
 * back to its factory-default definition and re-attaches its built-in edges.
 */
export async function resetBuiltinCapabilities(
  db: PGlite,
  wasm?: FactoryWasmKernel | null,
  nodeId?: string,
): Promise<FactoryCapabilitySeedResult> {
  if (!nodeId) {
    return seedFactoryCapabilities(db, wasm, { force: true });
  }
  const target = FACTORY_BUILTIN_CAPABILITY_NODES.find((n) => n.id === nodeId);
  if (!target) {
    return { seededNodes: 0, seededEdges: 0, alreadySeeded: true };
  }
  const relatedEdges = FACTORY_BUILTIN_CAPABILITY_EDGES.filter(
    (e) => e.sourceId === nodeId || e.targetId === nodeId,
  );
  return seedFactoryCapabilities(db, wasm, {
    force: true,
    nodes: [target],
    edges: relatedEdges,
  });
}
