import type { PGlite } from '@electric-sql/pglite';
import type { FactoryWasmKernel } from './factory-wasm-bridge';
import {
  FACTORY_ROLES,
  type FactoryCapabilityPredicate,
  type FactoryCapabilitySeedEdge,
  type FactoryCapabilitySeedNode,
  type FactoryCapabilitySeedResult,
  type FactoryRole,
} from './factory.types';

/**
 * Built-in Software Factory procedural capability graph (Next.js 16.x Browser WebContainer):
 * - 4 core tools (write_file, patch_file, inspect_ast, run_sandbox_cmd)
 * - 2 SOP planning skills (prd-contract-writer, blueprint-dag-architect)
 * - 7 hierarchical Next.js 16.x App Router capability skills with executable metadata
 *   (`playbook`, `starter_snippet`, `verify_check`)
 * - Scoped rules attached via APPLIES_TO / REQUIRES / DEPENDS_ON
 */
export const BUILTIN_CAPABILITY_SEED_VERSION = 7;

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
        '2. Order files[] topologically: shared types/lib/utils/db first, focused UI & section components (src/components/**) and API routes next, layouts (src/app/layout.tsx) after components, and ALL route pages (src/app/**/page.tsx) LAST with every imported component listed in their dependencies. Never combine unrelated logic into one monolithic file, and do NOT plan *.test.* or *.spec.* files.',
        '3. Specify deterministic verificationCommand (e.g. npx tsc --noEmit or npm run typecheck && npm run build) without vitest/test commands.',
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
    description: 'Core Next.js 16.x App Router architecture: layouts, pages, metadata, loading and error boundaries, and async request APIs.',
    tags: ['nextjs', 'app-router', 'routing', 'nextjs16'],
    payload: {
      playbook: [
        '1. Place routes under src/app/ with layout.tsx, page.tsx, loading.tsx, error.tsx, and not-found.tsx.',
        '2. Every page.tsx and layout.tsx MUST have a default export (NEXT_APP_01).',
        '3. Export static metadata or generateMetadata() from Server Components only (never in "use client" files — NEXT_RSC_03).',
        '4. In Next.js 16, params, searchParams, cookies(), headers(), and draftMode() are async Promises — always await them.',
        '5. Wrap client components calling useSearchParams() in a <Suspense> boundary.',
        '6. Use global-error.tsx (with "use client", <html>, and <body>) for root-level error recovery.',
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
    description: 'Enforce React 19 Server vs Client Component boundaries, "use client" placement, and serializable props.',
    tags: ['nextjs', 'rsc', 'react19', 'use-client', 'hooks'],
    payload: {
      playbook: [
        '1. Default components to Server Components; add "use client"; as the first directive (before imports) whenever using React hooks (useState, useEffect, useRef, useActionState, useTransition, useOptimistic, useId), next/navigation client hooks (useRouter, usePathname, useSearchParams, useParams), or JSX event handlers (onClick, onChange, onSubmit).',
        '2. NEVER mark a "use client" default export as async function (NEXT_RSC_02). Fetch data in a parent Server Component and pass serializable props down.',
        '3. NEVER export metadata or generateMetadata from a "use client" file (NEXT_RSC_03).',
        '4. Keep Client Components as small leaf islands; never import server-only DB/fs modules inside "use client" files.',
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
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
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
        '2. Validate FormData or typed arguments, return structured { ok, data, error } objects, and call revalidatePath() or updateTag().',
        '3. Treat every "use server" export as a public HTTP endpoint: verify authentication, authorization, and ownership inside each action.',
        '4. Pair with React 19 useActionState / useTransition in Client Components for pending UI states.',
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
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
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
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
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
    description: 'Write deterministic synchronous Vitest unit/component tests for the in-browser WebContainer runner and verify with tsc.',
    tags: ['nextjs', 'vitest', 'testing', 'verification', 'webcontainer'],
    payload: {
      playbook: [
        '1. Author colocated *.test.ts(x) suites covering core business logic, exported helpers, and UI components.',
        '2. The in-browser Vitest runner executes synchronously — avoid async tests returning unawaited Promises, real timers, or live network calls.',
        '3. Use available virtual shims: react (incl. React 19 hooks), next/link, next/image, next/navigation, next/server, next/cache, next/headers, lucide-react, clsx, tailwind-merge.',
        '4. Run npx tsc --noEmit and npx vitest run inside the browser WebContainer before completing.',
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
      { key: 'phase', op: 'in', value: ['tdd_specs'] },
    ],
  },
  {
    id: 'skill:nextjs-tdd-rtl',
    kind: 'skill',
    name: 'nextjs-tdd-rtl',
    description: 'Test-Driven Development (Red-Green-Refactor) for Next.js 16 with Vitest + React Testing Library in the browser WebContainer.',
    tags: ['nextjs', 'tdd', 'vitest', 'rtl', 'testing', 'webcontainer'],
    payload: {
      playbook: [
        '1. Red phase (QA): Write synchronous Vitest + RTL specs covering exported functions and client UI behavior using getByText, queryByText, getByTestId, queryByTestId, getByLabelText, getByPlaceholderText, getByRole, queryByRole, toHaveAttribute, and fireEvent.',
        '2. Green phase (Engineer): Implement minimal, SOLID/SRP-compliant code to pass the failing spec without modifying or weakening assertions.',
        '3. Use vi.mock(moduleId, factory) for mocking next/navigation or virtual modules when needed, and avoid async test callbacks in the browser runner.',
        '4. Refactor phase: Keep modules cohesive and dependencies injected so tests remain deterministic.',
      ].join('\n'),
      starter_snippet: `import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ExampleCard } from './ExampleCard';

describe('ExampleCard', () => {
  it('renders the provided title', () => {
    render(<ExampleCard title="Tasks" />);
    expect(screen.getByText('Tasks')).toBeInTheDocument();
  });
});`,
      verify_check: 'npx vitest run',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['tdd_specs'] },
    ],
  },

  // ---- Next.js 16 Diagnostics & Best-Practice Skills (5) ----
  {
    id: 'skill:nextjs-troubleshooting-diagnostics',
    kind: 'skill',
    name: 'nextjs-troubleshooting-diagnostics',
    description: 'Deterministic error-code-to-fix guide for Next.js 16, TypeScript, and React 19 compiler/runtime failures.',
    tags: ['nextjs', 'troubleshooting', 'debug', 'error', 'fix', 'diagnostics', 'ts2307', 'ts2693', 'ts2300', 'next_rsc'],
    payload: {
      playbook: [
        'NEXT_RSC_01: File uses React hooks without "use client". Fix: Add `\'use client\';` at the top of the file before imports.',
        'NEXT_RSC_02: Client Component has `export default async function`. Fix: Remove `async`; move data fetching to a Server Component parent and pass props.',
        'NEXT_RSC_03: Client Component exports `metadata` or `generateMetadata`. Fix: Move metadata export to a Server Component `layout.tsx` or `page.tsx`.',
        'NEXT_RSC_04: File uses `next/navigation` client hooks (`useRouter`/`usePathname`/`useSearchParams`/`useParams`) or JSX event handlers (`onClick`/`onChange`/`onSubmit`) without `\'use client\';`. Fix: Add `\'use client\';` at top or extract an interactive leaf island.',
        'NEXT_APP_01: `page.tsx` or `layout.tsx` missing default export. Fix: Export the root component with `export default function`.',
        'NEXT_API_01: `route.ts` missing HTTP handler export. Fix: Export `GET`, `POST`, `PUT`, `PATCH`, or `DELETE`.',
        'TS2307: Cannot find module or package. Fix: Check relative/`@/` import path against existing project files; remove hallucinated primitive imports (`import { number } from "number"`) or unlisted packages.',
        'TS2693: Type-only declaration (`type`/`interface`) used as runtime value in `export default`. Fix: Export a real value/component or use `export type`.',
        'TS2300: Duplicate identifier in same scope (type-space or value-space). Fix: Delete the duplicate declaration.',
        'TS1005: Unbalanced delimiter (`{`, `(`, `[`). Fix: Check the reported line for missing closing braces, parens, JSX tags, or template `${...}`.',
        'FACTORY_JSON_ENVELOPE: Source file contains a raw tool-call JSON envelope. Fix: Restore or rewrite the complete valid TypeScript/TSX source file.',
        'RUNTIME_CONSOLE_ERROR: For browser console/hydration errors or unhandled exceptions, load `skill:nextjs-devtools-runtime-debug` to triage the failing route and patch cleanly.',
        'PATCH DISCIPLINE: Always copy exact raw lines from ERROR LINE without "N|" line-number prefixes. Never include a "context" field in patch_file/write_file JSON.',
      ].join('\n'),
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
  {
    id: 'skill:nextjs-hydration-and-rendering',
    kind: 'skill',
    name: 'nextjs-hydration-and-rendering',
    description: 'Prevent SSR/CSR hydration mismatches and invalid HTML nesting in Next.js 16 / React 19.',
    tags: ['nextjs', 'hydration', 'ssr', 'rendering', 'react19', 'useeffect'],
    payload: {
      playbook: [
        '1. Never read `window`, `document`, `localStorage`, `Math.random()`, or `Date.now()` directly during render output.',
        '2. Gate client-only values behind a `const [mounted, setMounted] = useState(false); useEffect(() => setMounted(true), []);` pattern.',
        '3. Ensure valid HTML nesting: never nest `<p>` inside `<p>`, `<div>` inside `<p>`, `<button>` inside `<button>`, or `<a>` inside `<a>`.',
        '4. Format dates and numbers deterministically (explicit locale/timezone) to avoid server/client text divergence.',
      ].join('\n'),
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
      { key: 'language', op: 'in', value: ['typescript', 'tsx'] },
    ],
  },
  {
    id: 'skill:nextjs-forms-and-validation',
    kind: 'skill',
    name: 'nextjs-forms-and-validation',
    description: 'Build accessible forms with React 19 useActionState, useTransition, and pure TypeScript validation.',
    tags: ['nextjs', 'forms', 'validation', 'react19', 'useactionstate', 'zod'],
    payload: {
      playbook: [
        '1. In React 19 Client Components, prefer `useActionState(action, initialState)` or `useTransition()` for form submission state instead of deprecated `useFormState`.',
        '2. Keep validation schemas and pure validator functions in `src/lib/` so they are directly unit-testable with Vitest.',
        '3. Wire every input to a visible `<label htmlFor="...">` or `aria-label`, expose errors with `role="alert"`, and disable submit buttons while `isPending` is true.',
      ].join('\n'),
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
      { key: 'language', op: 'in', value: ['typescript', 'tsx'] },
    ],
  },
  {
    id: 'skill:nextjs-data-fetching-and-caching',
    kind: 'skill',
    name: 'nextjs-data-fetching-and-caching',
    description: 'Next.js 16 data-layer architecture, avoiding localhost self-fetch anti-patterns, and cache revalidation.',
    tags: ['nextjs', 'data', 'fetching', 'caching', 'revalidate', 'updatetag'],
    payload: {
      playbook: [
        '1. Server Components should import shared functions from `src/lib/` directly — NEVER `fetch("http://localhost:3000/api/...")` during render.',
        '2. Fetch independent server data sources in parallel with `Promise.all(...)` to avoid request waterfalls.',
        '3. After mutations, use `updateTag(tag)` in Server Actions for immediate read-your-own-writes or `revalidatePath(path)` / `revalidateTag(tag, profile)` for stale-while-revalidate.',
        '4. Pair async routes with `loading.tsx`, `error.tsx` (must have `\'use client\';`), and `not-found.tsx` boundaries. Load `skill:nextjs-cache-components` for `\'use cache\'` directives.',
      ].join('\n'),
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
  {
    id: 'skill:nextjs-navigation-and-routing',
    kind: 'skill',
    name: 'nextjs-navigation-and-routing',
    description: 'Dynamic [id] routes, async params/searchParams, next/navigation hooks, Suspense boundaries, and Next.js 16 proxy.ts.',
    tags: ['nextjs', 'navigation', 'routing', 'params', 'suspense', 'proxy'],
    payload: {
      playbook: [
        '1. In dynamic routes (`src/app/items/[id]/page.tsx`), type `params: Promise<{ id: string }>` and `const { id } = await params;`.',
        '2. Use `next/link` for internal navigation and `next/navigation` (`useRouter`, `usePathname`, `useSearchParams`, `useParams`, `redirect`, `notFound`).',
        '3. Any component using `useSearchParams()` must be a Client Component wrapped in `<Suspense>` inside its parent page/layout.',
        '4. In Next.js 16, request interception uses `src/proxy.ts` (replacing deprecated `middleware.ts`).',
      ].join('\n'),
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },

  // ---- Official Next.js 16 AI-Agent Skills (5) ----
  {
    id: 'skill:nextjs-cache-components',
    kind: 'skill',
    name: 'nextjs-cache-components',
    description: 'Next.js 16 Cache Components: "use cache", cacheLife(), cacheTag(), PPR static shells, and Suspense dynamic holes.',
    tags: ['nextjs', 'nextjs16', 'cache-components', 'use-cache', 'ppr', 'suspense', 'caching'],
    payload: {
      playbook: [
        '1. Opt in via `cacheComponents: true` in `next.config` when using Partial Pre-Rendering (PPR) and `"use cache"` boundaries.',
        '2. Add `\'use cache\';` at the file, component, or async function level to cache deterministic server output; configure freshness with `cacheLife(...)` and invalidation keys with `cacheTag(...)` from `next/cache`.',
        '3. Separate static cached shells from dynamic runtime data (`cookies()`, `headers()`, `searchParams`, `draftMode()`) by wrapping dynamic child components in `<Suspense fallback={...}>`.',
        '4. Never pass non-serializable values or read request-scoped cookies/headers directly inside a `"use cache"` scope; keep browser WebContainer builds webpack-compatible.',
      ].join('\n'),
      starter_snippet: `import { Suspense } from 'react';
import { cacheLife, cacheTag } from 'next/cache';

async function CachedItems() {
  'use cache';
  cacheLife('hours');
  cacheTag('items');
  const items = await Promise.resolve(['Alpha', 'Beta']);
  return <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>;
}

export default function ItemsPage() {
  return (
    <main>
      <Suspense fallback={<p>Loading items...</p>}>
        <CachedItems />
      </Suspense>
    </main>
  );
}`,
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
  {
    id: 'skill:nextjs-bundle-optimization',
    kind: 'skill',
    name: 'nextjs-bundle-optimization',
    description: 'Keep Next.js 16 client bundles small using leaf "use client" islands, next/dynamic lazy loading, and direct imports.',
    tags: ['nextjs', 'nextjs16', 'bundle', 'performance', 'dynamic', 'code-splitting', 'client-bundle'],
    payload: {
      playbook: [
        '1. Keep `"use client"` directives on the smallest interactive leaf islands so static markup and heavy libraries stay on the server.',
        '2. Avoid barrel re-exports (`index.ts` re-exporting unrelated modules) that pull unused code into client chunks; import icons and utilities directly.',
        '3. Lazy-load heavy client widgets (charts, rich editors, modals) via `next/dynamic` with a lightweight `loading` fallback.',
        '4. Keep server-only DB, SDK, and filesystem imports strictly inside Server Components, Route Handlers, or `src/lib/` server modules.',
        '5. In local Node environments, run `npx next analyze` to inspect the Turbopack module graph and trace unexpected static import chains.',
      ].join('\n'),
      starter_snippet: `'use client';

import dynamic from 'next/dynamic';

const HeavyChart = dynamic(() => import('./HeavyChart'), {
  loading: () => <div className="h-48 animate-pulse rounded bg-slate-100" />,
});

export function AnalyticsPanel() {
  return <HeavyChart />;
}`,
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
      { key: 'language', op: 'in', value: ['typescript', 'tsx'] },
    ],
  },
  {
    id: 'skill:nextjs-devtools-runtime-debug',
    kind: 'skill',
    name: 'nextjs-devtools-runtime-debug',
    description: 'Runtime verification loop using browser console/hydration logs, next-devtools-mcp (/_next/mcp), and version-matched docs.',
    tags: ['nextjs', 'nextjs16', 'devtools', 'mcp', 'runtime', 'browser-logs', 'debug', 'hydration'],
    payload: {
      playbook: [
        '1. Inspect runtime errors, console.error output, hydration mismatches, and unhandled exceptions from the BuddhiAI iframe runtime verifier or Next.js browser log forwarding.',
        '2. Isolate the failing route/component using `inspect_ast` (`find_symbol`, `get_edges`, `read_file_slice`) before editing.',
        '3. Apply a surgical `patch_file` root-cause fix and re-verify with `npx tsc --noEmit`.',
        '4. In local Next.js 16 dev environments, connect `next-devtools-mcp` to `/_next/mcp` for live runtime tools (`nextjs_index`, `nextjs_call`, `nextjs_docs`, `browser_eval`) and check bundled docs in `node_modules/next/dist/docs/` plus `AGENTS.md`.',
      ].join('\n'),
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
  {
    id: 'skill:nextjs-metadata-and-assets',
    kind: 'skill',
    name: 'nextjs-metadata-and-assets',
    description: 'Server-only Metadata/generateMetadata SEO, next/image sizing, next/font setup, and robots.ts/sitemap.ts routes.',
    tags: ['nextjs', 'metadata', 'seo', 'images', 'fonts', 'assets', 'opengraph'],
    payload: {
      playbook: [
        '1. Export static `metadata: Metadata` or async `generateMetadata({ params })` from Server Component `layout.tsx` / `page.tsx` only — never from `"use client"` files.',
        '2. Await `params: Promise<...>` inside `generateMetadata` in Next.js 16.',
        '3. Use `next/image` with explicit `width`/`height` or `fill` (`images: { unoptimized: true }` for WebContainer compatibility).',
        '4. Configure web fonts in root `layout.tsx` with `next/font` CSS variables and author `src/app/robots.ts` / `src/app/sitemap.ts` for SEO metadata routes.',
      ].join('\n'),
      starter_snippet: `import type { Metadata } from 'next';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return {
    title: slug,
    description: \`Details for \${slug}\`,
  };
}`,
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
  {
    id: 'skill:nextjs-upgrade-and-migration',
    kind: 'skill',
    name: 'nextjs-upgrade-and-migration',
    description: 'Next.js 16 migration and anti-regression checklist: proxy.ts, async request APIs, useActionState, and codemods.',
    tags: ['nextjs', 'nextjs16', 'upgrade', 'migration', 'breaking-changes', 'proxy', 'codemod'],
    payload: {
      playbook: [
        '1. Request interception uses `src/proxy.ts` with exported `proxy()` (replacing deprecated `middleware.ts`).',
        '2. Always await `params`, `searchParams`, `cookies()`, `headers()`, and `draftMode()` in pages, layouts, and route handlers.',
        '3. Use React 19 `useActionState` instead of deprecated `useFormState`, and pass a cache profile when using `revalidateTag(tag, profile)` or use `updateTag(tag)` in Server Actions.',
        '4. Keep `next.config.mjs` compatible with browser WebContainer (`images: { unoptimized: true }`, webpack mode + `@next/swc-wasm-nodejs`).',
        '5. For local CLI upgrades, use `npx next upgrade --agent=latest` and `npx @next/codemod@canary agents-md`.',
      ].join('\n'),
      verify_check: 'npx tsc --noEmit',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },

  // ---- Scoped Rules (11) ----
  {
    id: 'rule:nextjs-16-breaking-changes',
    kind: 'rule',
    name: 'nextjs-16-breaking-changes',
    description: 'Always-available Next.js 16 AGENTS.md guardrail: APIs differ from older training data; verify with load_skill before coding.',
    tags: ['nextjs', 'nextjs16', 'agents-md', 'breaking-changes', 'rule'],
    payload: {
      rule: 'This is NOT the Next.js you know: Next.js 16 has breaking changes vs older training data (await params/searchParams/cookies/headers/draftMode, src/proxy.ts replaces middleware.ts, React 19 useActionState replaces useFormState, metadata is Server-only, "use cache" + <Suspense> for dynamic data). Emit load_skill for any unfamiliar Next.js 16 pattern before coding.',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
  {
    id: 'rule:solid-srp-clean-code',
    kind: 'rule',
    name: 'solid-srp-clean-code',
    description: 'Enforce SOLID principles (SRP, Open/Closed, Dependency Inversion) across architecture, coding, and QA fixes.',
    tags: ['solid', 'srp', 'architecture', 'coding', 'rule'],
    payload: {
      rule: 'Each module must have a single clear responsibility, small focused exports, and explicit typed dependencies so it is independently testable with Vitest + RTL within an 8,000-token context window.',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'tdd_specs', 'coding', 'verification'] },
    ],
  },
  {
    id: 'rule:nextjs-no-hallucinated-imports',
    kind: 'rule',
    name: 'nextjs-no-hallucinated-imports',
    description: 'Forbid importing built-in TS primitives, unlisted npm packages, or nonexistent project files.',
    tags: ['nextjs', 'imports', 'ts2307', 'rule'],
    payload: {
      rule: 'Only import from existing project files (using relative paths or @/), Node built-ins, or allowed packages (react, react-dom, next, vitest, lucide-react, zod, clsx, tailwind-merge, class-variance-authority, @testing-library/*). Never import TS primitive names like "number" or "string" as packages.',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'tdd_specs', 'verification'] },
    ],
  },
  {
    id: 'rule:nextjs-async-request-apis',
    kind: 'rule',
    name: 'nextjs-async-request-apis',
    description: 'Require awaiting Next.js 16 async request APIs (params, searchParams, cookies, headers).',
    tags: ['nextjs', 'nextjs16', 'async', 'params', 'cookies', 'headers', 'rule'],
    payload: {
      rule: 'In Next.js 16 App Router pages, layouts, and route handlers, always treat params, searchParams, cookies(), and headers() as Promises and await them before reading properties.',
    },
    preconditions: [
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
    ],
  },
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
      { key: 'phase', op: 'in', value: ['architecture', 'coding', 'verification'] },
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
  { sourceId: 'skill:nextjs-tdd-rtl', targetId: 'skill:nextjs-testing-verify', relation: 'DEPENDS_ON', weight: 1.0 },

  // Skill -> Tool REQUIRES edges
  { sourceId: 'skill:nextjs-app-router', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-rsc-vs-client', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-route-handlers', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-server-actions', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-tailwind-ui', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-pglite-data', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-testing-verify', targetId: 'tool:run_sandbox_cmd', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-tdd-rtl', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-tdd-rtl', targetId: 'tool:run_sandbox_cmd', relation: 'REQUIRES', weight: 1.0 },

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
  { sourceId: 'rule:solid-srp-clean-code', targetId: 'skill:blueprint-dag-architect', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:solid-srp-clean-code', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:solid-srp-clean-code', targetId: 'tool:patch_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:solid-srp-clean-code', targetId: 'skill:nextjs-tdd-rtl', relation: 'APPLIES_TO', weight: 0.95 },

  // New Next.js 16 skills & rules edges
  { sourceId: 'skill:nextjs-troubleshooting-diagnostics', targetId: 'skill:nextjs-app-router', relation: 'DEPENDS_ON', weight: 1.0 },
  { sourceId: 'skill:nextjs-troubleshooting-diagnostics', targetId: 'skill:nextjs-rsc-vs-client', relation: 'DEPENDS_ON', weight: 1.0 },
  { sourceId: 'skill:nextjs-hydration-and-rendering', targetId: 'skill:nextjs-rsc-vs-client', relation: 'DEPENDS_ON', weight: 0.95 },
  { sourceId: 'skill:nextjs-forms-and-validation', targetId: 'skill:nextjs-rsc-vs-client', relation: 'DEPENDS_ON', weight: 0.9 },
  { sourceId: 'skill:nextjs-data-fetching-and-caching', targetId: 'skill:nextjs-app-router', relation: 'DEPENDS_ON', weight: 0.95 },
  { sourceId: 'skill:nextjs-navigation-and-routing', targetId: 'skill:nextjs-app-router', relation: 'DEPENDS_ON', weight: 0.95 },
  { sourceId: 'skill:nextjs-cache-components', targetId: 'skill:nextjs-data-fetching-and-caching', relation: 'DEPENDS_ON', weight: 1.0 },
  { sourceId: 'skill:nextjs-cache-components', targetId: 'skill:nextjs-rsc-vs-client', relation: 'DEPENDS_ON', weight: 0.9 },
  { sourceId: 'skill:nextjs-bundle-optimization', targetId: 'skill:nextjs-rsc-vs-client', relation: 'DEPENDS_ON', weight: 0.95 },
  { sourceId: 'skill:nextjs-devtools-runtime-debug', targetId: 'skill:nextjs-troubleshooting-diagnostics', relation: 'DEPENDS_ON', weight: 1.0 },
  { sourceId: 'skill:nextjs-metadata-and-assets', targetId: 'skill:nextjs-app-router', relation: 'DEPENDS_ON', weight: 0.9 },
  { sourceId: 'skill:nextjs-upgrade-and-migration', targetId: 'skill:nextjs-app-router', relation: 'DEPENDS_ON', weight: 0.85 },

  // Skill -> Tool REQUIRES edges for diagnostics & Next.js 16 AI-agent skills
  { sourceId: 'skill:nextjs-troubleshooting-diagnostics', targetId: 'tool:patch_file', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-troubleshooting-diagnostics', targetId: 'tool:inspect_ast', relation: 'REQUIRES', weight: 0.95 },
  { sourceId: 'skill:nextjs-troubleshooting-diagnostics', targetId: 'tool:run_sandbox_cmd', relation: 'REQUIRES', weight: 0.9 },
  { sourceId: 'skill:nextjs-devtools-runtime-debug', targetId: 'tool:run_sandbox_cmd', relation: 'REQUIRES', weight: 1.0 },
  { sourceId: 'skill:nextjs-devtools-runtime-debug', targetId: 'tool:inspect_ast', relation: 'REQUIRES', weight: 0.95 },
  { sourceId: 'skill:nextjs-devtools-runtime-debug', targetId: 'tool:patch_file', relation: 'REQUIRES', weight: 0.95 },
  { sourceId: 'skill:nextjs-hydration-and-rendering', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 0.9 },
  { sourceId: 'skill:nextjs-forms-and-validation', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 0.9 },
  { sourceId: 'skill:nextjs-data-fetching-and-caching', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 0.9 },
  { sourceId: 'skill:nextjs-navigation-and-routing', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 0.9 },
  { sourceId: 'skill:nextjs-cache-components', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 0.95 },
  { sourceId: 'skill:nextjs-bundle-optimization', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 0.9 },
  { sourceId: 'skill:nextjs-metadata-and-assets', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 0.9 },
  { sourceId: 'skill:nextjs-upgrade-and-migration', targetId: 'tool:write_file', relation: 'REQUIRES', weight: 0.85 },

  { sourceId: 'rule:nextjs-no-hallucinated-imports', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:nextjs-no-hallucinated-imports', targetId: 'tool:patch_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:nextjs-async-request-apis', targetId: 'skill:nextjs-app-router', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:nextjs-async-request-apis', targetId: 'skill:nextjs-route-handlers', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:nextjs-async-request-apis', targetId: 'skill:nextjs-navigation-and-routing', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:nextjs-16-breaking-changes', targetId: 'skill:nextjs-app-router', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:nextjs-16-breaking-changes', targetId: 'tool:write_file', relation: 'APPLIES_TO', weight: 1.0 },
  { sourceId: 'rule:nextjs-16-breaking-changes', targetId: 'tool:patch_file', relation: 'APPLIES_TO', weight: 1.0 },
];

/**
 * Role-specific built-in capability membership for each specialized Software Factory agent.
 * Keeps each agent's capability graph focused on its role responsibilities to minimize context clutter.
 */
export const FACTORY_AGENT_SEED_MAP: Readonly<Record<FactoryRole, readonly string[]>> = {
  business_analyst: [
    'tool:search_knowledge_base',
    'tool:search_openalex',
    'tool:pm_manage_kanban',
    'tool:write_file',
    'skill:prd-contract-writer',
    'rule:prd-json-only',
  ],
  product_manager: [
    'tool:pm_manage_kanban',
    'skill:prd-contract-writer',
    'rule:prd-json-only',
  ],
  architect: [
    'skill:blueprint-dag-architect',
    'skill:nextjs-app-router',
    'skill:nextjs-rsc-vs-client',
    'skill:nextjs-route-handlers',
    'skill:nextjs-server-actions',
    'skill:nextjs-tailwind-ui',
    'skill:nextjs-pglite-data',
    'skill:nextjs-testing-verify',
    'skill:nextjs-tdd-rtl',
    'skill:nextjs-troubleshooting-diagnostics',
    'skill:nextjs-devtools-runtime-debug',
    'skill:nextjs-hydration-and-rendering',
    'skill:nextjs-forms-and-validation',
    'skill:nextjs-data-fetching-and-caching',
    'skill:nextjs-cache-components',
    'skill:nextjs-bundle-optimization',
    'skill:nextjs-metadata-and-assets',
    'skill:nextjs-upgrade-and-migration',
    'skill:nextjs-navigation-and-routing',
    'rule:solid-srp-clean-code',
    'rule:dag-acyclic-order',
    'rule:ts-strict-types',
    'rule:nextjs-webpack-wasm-compat',
    'rule:nextjs-no-hallucinated-imports',
    'rule:nextjs-async-request-apis',
    'rule:nextjs-16-breaking-changes',
  ],
  engineer: [
    'tool:write_file',
    'tool:patch_file',
    'tool:inspect_ast',
    'tool:run_sandbox_cmd',
    'skill:nextjs-app-router',
    'skill:nextjs-rsc-vs-client',
    'skill:nextjs-route-handlers',
    'skill:nextjs-server-actions',
    'skill:nextjs-tailwind-ui',
    'skill:nextjs-pglite-data',
    'skill:nextjs-testing-verify',
    'skill:nextjs-tdd-rtl',
    'skill:nextjs-troubleshooting-diagnostics',
    'skill:nextjs-devtools-runtime-debug',
    'skill:nextjs-hydration-and-rendering',
    'skill:nextjs-forms-and-validation',
    'skill:nextjs-data-fetching-and-caching',
    'skill:nextjs-cache-components',
    'skill:nextjs-bundle-optimization',
    'skill:nextjs-metadata-and-assets',
    'skill:nextjs-upgrade-and-migration',
    'skill:nextjs-navigation-and-routing',
    'rule:solid-srp-clean-code',
    'rule:ts-strict-types',
    'rule:nextjs-webpack-wasm-compat',
    'rule:nextjs-no-hallucinated-imports',
    'rule:nextjs-async-request-apis',
    'rule:nextjs-16-breaking-changes',
    'rule:minimal-diff-patch',
    'rule:rlm-depth-1-budget',
  ],
  qa_engineer: [
    'tool:run_sandbox_cmd',
    'tool:patch_file',
    'tool:write_file',
    'tool:inspect_ast',
    'skill:nextjs-testing-verify',
    'skill:nextjs-tdd-rtl',
    'skill:nextjs-app-router',
    'skill:nextjs-rsc-vs-client',
    'skill:nextjs-route-handlers',
    'skill:nextjs-pglite-data',
    'skill:nextjs-troubleshooting-diagnostics',
    'skill:nextjs-devtools-runtime-debug',
    'skill:nextjs-hydration-and-rendering',
    'skill:nextjs-forms-and-validation',
    'skill:nextjs-data-fetching-and-caching',
    'skill:nextjs-cache-components',
    'skill:nextjs-navigation-and-routing',
    'rule:solid-srp-clean-code',
    'rule:qa-root-cause-fix',
    'rule:minimal-diff-patch',
    'rule:ts-strict-types',
    'rule:nextjs-no-hallucinated-imports',
    'rule:nextjs-async-request-apis',
    'rule:nextjs-16-breaking-changes',
    'rule:rlm-depth-1-budget',
    'rule:nextjs-webpack-wasm-compat',
  ],
};

function resolveRolesForNode(
  nodeId: string,
  preconditions: readonly FactoryCapabilityPredicate[],
): readonly FactoryRole[] {
  const mappedRoles = FACTORY_ROLES.filter((role) => FACTORY_AGENT_SEED_MAP[role].includes(nodeId));
  if (mappedRoles.length > 0) {
    return mappedRoles;
  }

  const rolePred = preconditions.find((p) => p.key === 'role');
  if (rolePred) {
    if (rolePred.op === 'eq' && typeof rolePred.value === 'string') {
      const matched = FACTORY_ROLES.filter((r) => r === rolePred.value);
      if (matched.length > 0) return matched;
    }
    if (rolePred.op === 'in' && Array.isArray(rolePred.value)) {
      const matched = FACTORY_ROLES.filter((r) => (rolePred.value as unknown[]).includes(r));
      if (matched.length > 0) return matched;
    }
  }

  const phasePred = preconditions.find((p) => p.key === 'phase');
  if (phasePred) {
    const phases =
      phasePred.op === 'eq' && typeof phasePred.value === 'string'
        ? [phasePred.value]
        : phasePred.op === 'in' && Array.isArray(phasePred.value)
          ? phasePred.value.filter((v): v is string => typeof v === 'string')
          : [];
    const roles = new Set<FactoryRole>();
    for (const ph of phases) {
      if (ph === 'requirements') {
        roles.add('business_analyst');
        roles.add('product_manager');
      } else if (ph === 'architecture') {
        roles.add('architect');
      } else if (ph === 'coding') {
        roles.add('engineer');
      } else if (ph === 'verification') {
        roles.add('qa_engineer');
      } else if (ph === 'documentation') {
        roles.add('business_analyst');
      }
    }
    if (roles.size > 0) return [...roles];
  }

  return ['engineer'];
}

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
    await db.query(
      `CREATE TABLE IF NOT EXISTS factory_seed_meta (
         key TEXT PRIMARY KEY,
         value TEXT NOT NULL,
         updated_at BIGINT NOT NULL
       )`,
    );
    const activeIds = nodes.map((n) => n.id);
    const [existingRes, agentCountRes, versionRes] = await Promise.all([
      db.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM cap_nodes WHERE id = ANY($1::text[])`,
        [activeIds],
      ),
      db.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM agent_cap_nodes`),
      db.query<{ value: string }>(
        `SELECT value FROM factory_seed_meta WHERE key = 'capability_seed_version'`,
      ),
    ]);
    const currentVersion = Number(versionRes.rows[0]?.value ?? 0);
    if (
      currentVersion >= BUILTIN_CAPABILITY_SEED_VERSION &&
      Number(existingRes.rows[0]?.cnt ?? 0) === nodes.length &&
      Number(agentCountRes.rows[0]?.cnt ?? 0) > 0
    ) {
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

    // Seed per-agent capability graph membership (agent_cap_nodes)
    const roleNodeSets = new Map<FactoryRole, Set<string>>();
    for (const role of FACTORY_ROLES) {
      roleNodeSets.set(role, new Set<string>());
    }

    for (const node of nodes) {
      const roles = resolveRolesForNode(node.id, node.preconditions);
      const enabled = node.enabled ?? true;
      for (const role of roles) {
        roleNodeSets.get(role)!.add(node.id);
        const agentSql = force
          ? `INSERT INTO agent_cap_nodes (role, node_id, enabled, source, updated_at)
             VALUES ($1, $2, $3, 'builtin', $4)
             ON CONFLICT (role, node_id) DO UPDATE SET
               enabled = EXCLUDED.enabled,
               source = 'builtin',
               updated_at = EXCLUDED.updated_at`
          : `INSERT INTO agent_cap_nodes (role, node_id, enabled, source, updated_at)
             VALUES ($1, $2, $3, 'builtin', $4)
             ON CONFLICT (role, node_id) DO NOTHING`;
        await tx.query(agentSql, [role, node.id, enabled, now]);
      }
    }

    // Seed per-agent capability edges (agent_cap_edges) where both endpoints belong to the role
    for (const edge of edges) {
      const weight = edge.weight ?? 1.0;
      for (const role of FACTORY_ROLES) {
        const set = roleNodeSets.get(role)!;
        if (set.has(edge.sourceId) && set.has(edge.targetId)) {
          await tx.query(
            `INSERT INTO agent_cap_edges (role, source_id, target_id, relation, weight)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (role, source_id, target_id, relation) DO UPDATE SET
               weight = EXCLUDED.weight`,
            [role, edge.sourceId, edge.targetId, edge.relation, weight],
          );
        }
      }
    }

    // Migrate any orphaned user-created cap_nodes from pre-agent-scoped schema into agent_cap_nodes
    if (!options?.nodes) {
      const orphanRes = await tx.query<{ id: string; preconditions: unknown; enabled: boolean }>(
        `SELECT c.id, c.preconditions, c.enabled
         FROM cap_nodes c
         WHERE c.source = 'user'
           AND NOT EXISTS (SELECT 1 FROM agent_cap_nodes a WHERE a.node_id = c.id)`,
      );
      for (const row of orphanRes.rows) {
        const rawPreconds = Array.isArray(row.preconditions)
          ? (row.preconditions as FactoryCapabilityPredicate[])
          : [];
        const roles = resolveRolesForNode(row.id, rawPreconds);
        for (const role of roles) {
          await tx.query(
            `INSERT INTO agent_cap_nodes (role, node_id, enabled, source, updated_at)
             VALUES ($1, $2, $3, 'user', $4)
             ON CONFLICT (role, node_id) DO NOTHING`,
            [role, row.id, row.enabled !== false, now],
          );
        }
      }
    }

    if (!options?.nodes) {
      await tx.query(
        `CREATE TABLE IF NOT EXISTS factory_seed_meta (
           key TEXT PRIMARY KEY,
           value TEXT NOT NULL,
           updated_at BIGINT NOT NULL
         )`,
      );
      await tx.query(
        `INSERT INTO factory_seed_meta (key, value, updated_at)
         VALUES ('capability_seed_version', $1, $2)
         ON CONFLICT (key) DO UPDATE SET
           value = EXCLUDED.value,
           updated_at = EXCLUDED.updated_at`,
        [String(BUILTIN_CAPABILITY_SEED_VERSION), now],
      );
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

/**
 * Resets only the specified agent's built-in capability graph (restoring default seeded nodes,
 * re-enabling them, and restoring built-in edges) while preserving any user-added skills attached to that agent.
 */
export async function resetAgentCapabilities(
  db: PGlite,
  wasm: FactoryWasmKernel | null,
  role: FactoryRole,
): Promise<FactoryCapabilitySeedResult> {
  const now = Date.now();
  const seededIds = new Set(FACTORY_AGENT_SEED_MAP[role]);
  const builtinNodes = FACTORY_BUILTIN_CAPABILITY_NODES.filter((n) => seededIds.has(n.id));
  const builtinEdges = FACTORY_BUILTIN_CAPABILITY_EDGES.filter(
    (e) => seededIds.has(e.sourceId) && seededIds.has(e.targetId),
  );

  let seededNodes = 0;
  let seededEdges = 0;

  await db.transaction(async (tx) => {
    // Ensure catalog built-in definitions exist and are up to date
    for (const node of builtinNodes) {
      const tokenCost = computeCapabilityTokenCost(node, wasm);
      await tx.query(
        `INSERT INTO cap_nodes (id, kind, name, description, payload_json, preconditions, token_cost, enabled, tags, source, is_customized, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, TRUE, $8::jsonb, 'builtin', FALSE, $9)
         ON CONFLICT (id) DO UPDATE SET
           kind = EXCLUDED.kind,
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           payload_json = EXCLUDED.payload_json,
           preconditions = EXCLUDED.preconditions,
           token_cost = EXCLUDED.token_cost,
           tags = EXCLUDED.tags,
           updated_at = EXCLUDED.updated_at
         WHERE cap_nodes.source = 'builtin'`,
        [
          node.id,
          node.kind,
          node.name,
          node.description,
          JSON.stringify(node.payload),
          JSON.stringify(node.preconditions),
          tokenCost,
          JSON.stringify(node.tags ?? []),
          now,
        ],
      );
    }

    // Re-attach and re-enable all built-in nodes for this role (preserving user-attached nodes)
    await tx.query(
      `DELETE FROM agent_cap_nodes WHERE role = $1 AND source = 'builtin'`,
      [role],
    );
    for (const node of builtinNodes) {
      await tx.query(
        `INSERT INTO agent_cap_nodes (role, node_id, enabled, source, updated_at)
         VALUES ($1, $2, TRUE, 'builtin', $3)
         ON CONFLICT (role, node_id) DO UPDATE SET
           enabled = TRUE,
           source = 'builtin',
           updated_at = EXCLUDED.updated_at`,
        [role, node.id, now],
      );
      seededNodes++;
    }

    // Restore built-in edges for this role (keep any edges involving user-created nodes)
    const builtinIdList = [...seededIds];
    await tx.query(
      `DELETE FROM agent_cap_edges
       WHERE role = $1
         AND source_id = ANY($2::text[])
         AND target_id = ANY($2::text[])`,
      [role, builtinIdList],
    );
    for (const edge of builtinEdges) {
      await tx.query(
        `INSERT INTO agent_cap_edges (role, source_id, target_id, relation, weight)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (role, source_id, target_id, relation) DO UPDATE SET
           weight = EXCLUDED.weight`,
        [role, edge.sourceId, edge.targetId, edge.relation, edge.weight ?? 1.0],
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
