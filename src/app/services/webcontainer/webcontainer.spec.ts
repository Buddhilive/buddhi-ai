import { describe, expect, it } from 'vitest';
import { runBrowserTestRunner } from './browser-test-runner';
import { runBrowserTypecheck } from './browser-ts-compiler';
import { createNodeRuntime } from './node-stdlib-shims';
import { executeShellCommand } from './webcontainer-shell';
import {
  InMemoryFallbackKernel,
  resetWorkspace,
  syncWorkspaceFiles,
} from './webcontainer-wasm-bridge';

describe('WebContainer Node stdlib shims', () => {
  it('executes CommonJS modules with fs, path, process, and assert', () => {
    const kernel = new InMemoryFallbackKernel();
    const enc = new TextEncoder();
    kernel.writeFile(
      '/workspace/lib/math.js',
      enc.encode('exports.add = (a, b) => a + b;\n'),
    );
    kernel.writeFile(
      '/workspace/index.js',
      enc.encode(`
        const fs = require('node:fs');
        const path = require('node:path');
        const assert = require('node:assert');
        const { add } = require('./lib/math');
        assert.strictEqual(add(2, 3), 5);
        fs.writeFileSync(path.join(process.cwd(), 'out.txt'), 'hello-wasm');
        console.log('sum=' + add(10, 20));
      `),
    );

    let stdout = '';
    let stderr = '';
    const runtime = createNodeRuntime({
      vfs: kernel,
      cwd: '/workspace',
      env: { NODE_ENV: 'test' },
      argv: ['/workspace/index.js'],
      onStdout: (c) => (stdout += c),
      onStderr: (c) => (stderr += c),
    });

    const exitCode = runtime.runFile('/workspace/index.js');
    expect(exitCode).toBe(0);
    expect(stderr).toBe('');
    expect(stdout.trim()).toBe('sum=30');
    expect(new TextDecoder().decode(kernel.readFile('/workspace/out.txt'))).toBe('hello-wasm');
  });

  it('resolves packages from node_modules', () => {
    const kernel = new InMemoryFallbackKernel();
    const enc = new TextEncoder();
    kernel.writeFile(
      '/workspace/node_modules/tiny-pkg/package.json',
      enc.encode(JSON.stringify({ name: 'tiny-pkg', main: 'dist/index.js' })),
    );
    kernel.writeFile(
      '/workspace/node_modules/tiny-pkg/dist/index.js',
      enc.encode('module.exports = { version: "1.2.3" };'),
    );

    let stdout = '';
    const runtime = createNodeRuntime({
      vfs: kernel,
      cwd: '/workspace',
      env: {},
      argv: [],
      onStdout: (c) => (stdout += c),
      onStderr: () => undefined,
    });

    const code = runtime.runCode('const pkg = require("tiny-pkg"); console.log(pkg.version);');
    expect(code).toBe(0);
    expect(stdout.trim()).toBe('1.2.3');
  });

  it('prunes stale ghost files on syncWorkspaceFiles while preserving node_modules', () => {
    const kernel = new InMemoryFallbackKernel();
    const enc = new TextEncoder();
    kernel.writeFile(
      '/workspace/src/app/contact/page.tsx',
      enc.encode('export const Broken = 1;\n'),
    );
    kernel.writeFile(
      '/workspace/node_modules/pkg/index.js',
      enc.encode('module.exports = {};\n'),
    );

    const res = syncWorkspaceFiles(kernel, [
      { path: 'src/lib/types.ts', content: 'export interface MenuItem { id: string; }\n' },
    ]);

    expect(res.syncedCount).toBe(1);
    expect(res.prunedCount).toBe(1);
    expect(kernel.exists('/workspace/src/app/contact/page.tsx')).toBe(false);
    expect(kernel.exists('/workspace/src/lib/types.ts')).toBe(true);
    expect(kernel.exists('/workspace/node_modules/pkg/index.js')).toBe(true);

    resetWorkspace(kernel);
    expect(kernel.exists('/workspace/src/lib/types.ts')).toBe(false);
    expect(kernel.exists('/workspace')).toBe(true);
  });

  it('scopes runBrowserTypecheck diagnostics to scopePaths while resolving workspace imports', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      { path: 'src/lib/types.ts', content: 'export interface MenuItem { id: string; }\n' },
      {
        path: 'src/lib/types.test.ts',
        content: "import type { MenuItem } from './types';\nexport const sample: MenuItem = { id: '1' };\n",
      },
      {
        path: 'src/app/menu/page.tsx',
        content: "import MenuItemCard from '@/components/ui/MenuItemCard';\nexport const broken = MenuItemCard;\n",
      },
    ]);

    // Unscoped check catches the broken unfinished page
    const fullRes = runBrowserTypecheck(kernel);
    expect(fullRes.exitCode).toBe(1);
    expect(fullRes.diagnostics.some((d) => d.file === 'src/app/menu/page.tsx')).toBe(true);

    // Task-scoped check only checks T-01 files and passes cleanly
    const scopedRes = runBrowserTypecheck(kernel, {
      scopePaths: ['src/lib/types.ts', 'src/lib/types.test.ts'],
    });
    expect(scopedRes.exitCode).toBe(0);
    expect(scopedRes.diagnostics).toEqual([]);
    expect(scopedRes.checkedFiles).toBe(2);
  });

  it('flags TS2693 when type-only interfaces are exported in export default object', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/lib/types.ts',
        content: `
export interface MenuItem { id: string; name: string; }
export interface ShopData { title: string; }
export default { MenuItem, ShopData };
`,
      },
    ]);

    const res = runBrowserTypecheck(kernel);
    expect(res.exitCode).toBe(1);
    expect(res.diagnostics.some((d) => d.code === 'TS2693' && d.message.includes('MenuItem'))).toBe(
      true,
    );
  });

  it('runs TypeScript Vitest tests with ESM imports, relative paths, and toHaveProperty', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/lib/types.ts',
        content: `
export interface MenuItem {
  id: string;
  name: string;
  price: number;
}
export interface ShopData {
  name: string;
  items: MenuItem[];
}
export interface NavItem {
  label: string;
  href: string;
}
`,
      },
      {
        path: 'src/lib/types.test.ts',
        content: `
import { describe, it, expect } from 'vitest';
import { MenuItem, ShopData, NavItem } from '../lib/types';

describe('src/lib/types', () => {
  it('validates MenuItem and ShopData shapes', () => {
    const item: MenuItem = { id: '1', name: 'Espresso', price: 3.5 };
    const shop: ShopData = { name: 'Simply Coffee', items: [item] };
    const nav: NavItem = { label: 'Menu', href: '/menu' };
    expect(item).toHaveProperty('name', 'Espresso');
    expect(shop).toHaveProperty('items');
    expect(nav).toMatchObject({ href: '/menu' });
  });
});
`,
      },
    ]);

    const res = runBrowserTestRunner(kernel, ['run', 'src/lib/types.test.ts'], '/workspace', {});
    expect(res.stderr).toBe('');
    expect(res.exitCode).toBe(0);
    expect(res.passed).toBe(1);
    expect(res.failed).toBe(0);
  });

  it('runs TSX component tests importing @/ alias modules, next/link, and lucide-react', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/lib/format.ts',
        content: `export function formatPrice(n: number): string { return '$' + n.toFixed(2); }\n`,
      },
      {
        path: 'src/components/MenuCard.tsx',
        content: `
import Link from 'next/link';
import { Coffee } from 'lucide-react';
import { formatPrice } from '@/lib/format';

export interface MenuCardProps {
  name: string;
  price: number;
}

export default function MenuCard({ name, price }: MenuCardProps) {
  return (
    <div>
      <Coffee />
      <Link href="/menu">{name} - {formatPrice(price)}</Link>
    </div>
  );
}
`,
      },
      {
        path: 'src/components/MenuCard.test.tsx',
        content: `
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import MenuCard from '@/components/MenuCard';

describe('MenuCard', () => {
  it('renders formatted coffee item', () => {
    render(<MenuCard name="Cortado" price={4.25} />);
    expect(screen.getByText('Cortado - $4.25')).toBeInTheDocument();
  });
});
`,
      },
    ]);

    const res = runBrowserTestRunner(
      kernel,
      ['run', 'src/components/MenuCard.test.tsx'],
      '/workspace',
      {},
    );
    expect(res.stderr).toBe('');
    expect(res.exitCode).toBe(0);
    expect(res.passed).toBe(1);
    expect(res.failed).toBe(0);
  });

  it('flags hallucinated primitive package imports (TS2307) and duplicate declarations (TS2300)', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'package.json',
        content: JSON.stringify({
          name: 'simply-coffee',
          dependencies: { react: '^19.0.0', next: '^16.0.0' },
        }),
      },
      {
        path: 'src/lib/types.ts',
        content: `
import { number } from 'number';
import { fakePkg } from 'fake-uninstalled-pkg';
export interface MenuItem { id: number; name: string; }
export interface ShopData { shopName: string; }
export interface MenuItem { id: number; name: string; }
`,
      },
    ]);

    const res = runBrowserTypecheck(kernel);
    expect(res.exitCode).toBe(1);
    expect(
      res.diagnostics.some(
        (d) => d.code === 'TS2307' && d.message.includes("Invalid import from 'number'"),
      ),
    ).toBe(true);
    expect(
      res.diagnostics.some(
        (d) => d.code === 'TS2307' && d.message.includes("Cannot find package 'fake-uninstalled-pkg'"),
      ),
    ).toBe(true);
    expect(
      res.diagnostics.some(
        (d) => d.code === 'TS2300' && d.message.includes("Duplicate identifier 'MenuItem'"),
      ),
    ).toBe(true);
  });

  it('avoids false positives on JSX apostrophes, regex literals, comments before use client, and type+value pairs', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/components/Hero.tsx',
        content: `// Hero banner component
'use client';
import { useState } from 'react';

export type BannerMode = 'compact' | 'full';
export const BannerMode = { compact: 'compact', full: 'full' } as const;

export function formatLabel(v: string): string;
export function formatLabel(v: number): string;
export function formatLabel(v: string | number): string {
  return String(v).replace(/['"]/g, '');
}

export default function Hero() {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <h1>Chef's Specials</h1>
      <p>We're glad you're here — don't miss today's brew! {\`\${open ? 'Open' : 'Closed'}\`}</p>
      <button type="button" onClick={() => setOpen(!open)}>Toggle</button>
    </section>
  );
}
`,
      },
    ]);

    const res = runBrowserTypecheck(kernel);
    expect(res.exitCode).toBe(0);
    expect(res.diagnostics).toEqual([]);
  });

  it('emits NEXT_RSC_02, NEXT_RSC_03, and NEXT_RSC_04 diagnostics', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/app/bad-async-client/page.tsx',
        content: `'use client';
export const metadata = { title: 'Bad' };
export default async function Page() {
  return <div>Nope</div>;
}
`,
      },
      {
        path: 'src/components/NavButton.tsx',
        content: `import { useRouter } from 'next/navigation';
export function NavButton() {
  const router = useRouter();
  return <button type="button" onClick={() => router.push('/')}>Go</button>;
}
`,
      },
    ]);

    const res = runBrowserTypecheck(kernel);
    expect(res.exitCode).toBe(1);
    expect(res.diagnostics.some((d) => d.code === 'NEXT_RSC_02')).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'NEXT_RSC_03')).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'NEXT_RSC_04')).toBe(true);
  });

  it('supports next/server, next/cache, next/headers, React 19 hooks, vi.mock, element props, and fails async tests', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/components/ActionForm.tsx',
        content: `'use client';
import React, { useActionState, useTransition, useOptimistic, useReducer, useId } from 'react';
import { useParams } from 'next/navigation';

export function ActionForm({ onPing }: { onPing: () => void }) {
  const id = useId();
  const params = useParams();
  const [state] = useActionState(() => ({ count: 1 }), { count: 0 });
  const [isPending] = useTransition();
  const [optimistic] = useOptimistic(state.count);
  const [reduced] = useReducer((s: number) => s + 1, 2);
  return (
    <div data-testid="form-root" data-pending={String(isPending)}>
      <label htmlFor={id}>Item</label>
      <input id={id} placeholder="Coffee" />
      <button type="button" onClick={onPing}>
        Ping {optimistic}/{reduced}/{String(params['id'] ?? 'none')}
      </button>
    </div>
  );
}
`,
      },
      {
        path: 'src/components/ActionForm.test.tsx',
        content: `
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath, updateTag } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { ActionForm } from '@/components/ActionForm';

vi.mock('next/navigation', () => ({
  __esModule: true,
  useParams: () => ({ id: '42' }),
}));

describe('ActionForm', () => {
  it('supports React 19 hooks, next shims, vi.mock, props assertions, and fireEvent', () => {
    const onPing = vi.fn();
    render(<ActionForm onPing={onPing} />);
    const root = screen.getByTestId('form-root');
    expect(root).toHaveAttribute('data-pending', 'false');
    expect(screen.getByPlaceholderText('Coffee')).toBeInTheDocument();
    expect(screen.getByLabelText('Item')).toBeInTheDocument();
    expect(screen.getByText('Ping 0/2/42')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Ping/ }));
    expect(onPing).toHaveBeenCalledTimes(1);

    const req = new NextRequest('http://localhost/api/test');
    expect(req.nextUrl.pathname).toBe('/api/test');
    const res = NextResponse.json({ ok: true });
    expect(res.status).toBe(200);
    revalidatePath('/');
    updateTag('items');
    expect(typeof cookies).toBe('function');
    expect(typeof headers).toBe('function');
  });
});
`,
      },
      {
        path: 'src/lib/async-reject.test.ts',
        content: `
import { describe, it } from 'vitest';
describe('async rejection', () => {
  it('must not pass silently', async () => {
    throw new Error('boom');
  });
});
`,
      },
    ]);

    const okRes = runBrowserTestRunner(kernel, ['run', 'src/components/ActionForm.test.tsx'], '/workspace', {});
    expect(okRes.stderr).toBe('');
    expect(okRes.exitCode).toBe(0);
    expect(okRes.passed).toBe(1);

    const asyncRes = runBrowserTestRunner(kernel, ['run', 'src/lib/async-reject.test.ts'], '/workspace', {});
    expect(asyncRes.exitCode).toBe(1);
    expect(asyncRes.failed).toBe(1);
    expect(asyncRes.stderr).toContain('Async test returned a Promise');
  });

  it('does not treat JSX closing tags `</` as regex literals on single-line expressions', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      { path: 'package.json', content: JSON.stringify({ dependencies: { next: '16.0.0', react: '19.0.0' } }) },
      {
        path: 'src/components/InlineTags.tsx',
        content: `
export function InlineTags({ items }: { items: string[] }) {
  return <div>{items.length}</div><p>{items.map((x) => (<span>{x}</span>))}</p>;
}
`,
      },
    ]);
    const res = runBrowserTypecheck(kernel);
    expect(res.diagnostics).toEqual([]);
    expect(res.exitCode).toBe(0);
  });

  it('hoists multi-line vi.mock factories containing nested `);` calls', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      { path: 'package.json', content: JSON.stringify({ dependencies: { next: '16.0.0', react: '19.0.0' } }) },
      {
        path: 'src/components/NestedMock.tsx',
        content: `
import { useParams } from 'next/navigation';
export function NestedMock() {
  const params = useParams();
  return <div>{String(params['slug'] ?? 'none')}</div>;
}
`,
      },
      {
        path: 'src/components/NestedMock.test.tsx',
        content: `
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NestedMock } from '@/components/NestedMock';

vi.mock('next/navigation', () => {
  const getSlug = () => String(42);
  return {
    __esModule: true,
    useParams: () => ({ slug: getSlug() }),
  };
});

describe('NestedMock', () => {
  it('uses hoisted mock factory with nested parens', () => {
    render(<NestedMock />);
    expect(screen.getByText('42')).toBeInTheDocument();
  });
});
`,
      },
    ]);
    const res = runBrowserTestRunner(kernel, ['run', 'src/components/NestedMock.test.tsx'], '/workspace', {});
    expect(res.stderr).toBe('');
    expect(res.exitCode).toBe(0);
    expect(res.passed).toBe(1);
  });

  it('does not emit false-positive TS2307 for prose, comments, or strings mentioning built-in types', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/lib/types.ts',
        content: `export interface MenuItem {
  id: number;
  name: string;
}
// import 'number' from 'number'
/* import string from "string" */
export const note = "Bug Lesson: Removed the invalid import 'number' from 'number'.";
export const note2 = 'Error occurred importing number from number';
`,
      },
    ]);
    const res = runBrowserTypecheck(kernel);
    expect(res.exitCode).toBe(0);
    expect(res.diagnostics).toEqual([]);
  });

  it('flags real invalid primitive package imports and corrupted JSON tool envelopes', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/lib/bad-import.ts',
        content: `import { number } from 'number';\nexport const x: number = 1;\n`,
      },
      {
        path: 'src/lib/corrupt-envelope.ts',
        content: `{\n  "action": "patch_file",\n  "path": "src/lib/types.ts",\n  "bugLesson": "TS2307 error was caused by importing 'number'"\n}`,
      },
    ]);
    const res = runBrowserTypecheck(kernel);
    expect(res.exitCode).toBe(1);
    expect(
      res.diagnostics.some((d) => d.file === 'src/lib/bad-import.ts' && d.code === 'TS2307'),
    ).toBe(true);
    expect(
      res.diagnostics.some(
        (d) => d.file === 'src/lib/corrupt-envelope.ts' && d.code === 'FACTORY_JSON_ENVELOPE',
      ),
    ).toBe(true);
  });

  it('executes npm/pnpm/yarn verification scripts with built-in lint/eslint fallbacks and npx flags', async () => {
    const kernel = new InMemoryFallbackKernel();
    const legacyPkg = JSON.stringify({
      name: 'simply-coffee',
      scripts: {
        dev: 'next dev --webpack',
        build: 'next build --webpack',
        typecheck: 'tsc --noEmit',
        test: 'vitest run',
      },
    });
    syncWorkspaceFiles(kernel, [
      { path: 'package.json', content: legacyPkg },
      { path: 'src/lib/types.ts', content: 'export interface MenuItem { id: string; name: string; }\n' },
    ]);

    const runCmd = async (cmd: string) => {
      let stdout = '';
      let stderr = '';
      const exitCode = await executeShellCommand(kernel, cmd, {
        cwd: '/workspace',
        env: {},
        emit: (stream, data) => {
          if (stream === 'stdout') stdout += data;
          else stderr += data;
        },
      });
      return { exitCode, stdout, stderr };
    };

    // Legacy package.json missing "lint": npm/pnpm/yarn all succeed via browser lint fallback
    const legacyNpm = await runCmd('npm run build && npm run lint');
    expect(legacyNpm.exitCode).toBe(0);
    expect(legacyNpm.stderr).toBe('');
    expect(legacyNpm.stdout).toContain('Next.js 16 browser lint fallback');

    const shorthandPnpm = await runCmd('pnpm build && pnpm lint');
    expect(shorthandPnpm.exitCode).toBe(0);
    expect(shorthandPnpm.stderr).toBe('');

    const yarnCmd = await runCmd('yarn run build && yarn lint');
    expect(yarnCmd.exitCode).toBe(0);
    expect(yarnCmd.stderr).toBe('');

    const flaggedNpm = await runCmd('npm run --silent lint && npm run-script typecheck');
    expect(flaggedNpm.exitCode).toBe(0);
    expect(flaggedNpm.stderr).toBe('');

    const npxFlagged = await runCmd('npx -y eslint . && npx --yes tsc --noEmit');
    expect(npxFlagged.exitCode).toBe(0);
    expect(npxFlagged.stderr).toBe('');

    // Unknown custom script still fails cleanly with Missing script error
    const unknownScript = await runCmd('npm run deploy-prod');
    expect(unknownScript.exitCode).toBe(1);
    expect(unknownScript.stderr).toContain('Missing script: "deploy-prod"');

    // Starter package.json with `"lint": "next lint"` also passes cleanly
    syncWorkspaceFiles(kernel, [
      {
        path: 'package.json',
        content: JSON.stringify({
          name: 'simply-coffee',
          scripts: {
            dev: 'next dev --webpack',
            build: 'next build --webpack',
            lint: 'next lint',
            typecheck: 'tsc --noEmit',
            test: 'vitest run',
          },
        }),
      },
      { path: 'src/lib/types.ts', content: 'export interface MenuItem { id: string; name: string; }\n' },
    ]);
    const starterNpm = await runCmd('npm run build && npm run lint');
    expect(starterNpm.exitCode).toBe(0);
    expect(starterNpm.stderr).toBe('');
    expect(starterNpm.stdout).toContain('Next.js 16 browser verify');
  });

  it('flags TS2304 for undefined PascalCase JSX components while ignoring generics, props, and imported/local bindings', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/components/layout/Header.tsx',
        content: 'export default function Header() { return <header>Nav</header>; }\n',
      },
      {
        path: 'src/components/sections/Hero.tsx',
        content: 'export default function Hero() { return <section>Hero</section>; }\n',
      },
      {
        path: 'src/app/page.tsx',
        content: `
import Hero from '@/components/sections/Hero';
import type { Footer } from '@/components/layout/Header';

export default function HomePage() {
  return (
    <main>
      <Header />
      <Hero />
      <Footer>Bye</Footer>
    </main>
  );
}
`,
      },
      {
        path: 'src/components/Safe.tsx',
        content: `
'use client';
import { useState } from 'react';
import Header from '@/components/layout/Header';

interface MenuItem { id: string; }
function LocalBadge() { return <span>Badge</span>; }

export default function Safe({ Icon }: { Icon?: React.ComponentType }) {
  const [items] = useState<MenuItem[]>([]);
  const list: Array<MenuItem> = items;
  // <UnimportedComment />
  const text = '<UnimportedString />';
  return (
    <React.Fragment>
      <Header />
      <LocalBadge />
      {Icon && <Icon />}
      <span>{list.length}{text}</span>
    </React.Fragment>
  );
}
`,
      },
    ]);

    const res = runBrowserTypecheck(kernel);
    expect(res.exitCode).toBe(1);
    const pageDiags = res.diagnostics.filter((d) => d.file === 'src/app/page.tsx');
    expect(pageDiags.some((d) => d.code === 'TS2304' && d.message.includes("'Header'"))).toBe(true);
    // `import type { Footer }` is type-only, not a runtime JSX value
    expect(pageDiags.some((d) => d.code === 'TS2304' && d.message.includes("'Footer'"))).toBe(true);
    expect(pageDiags.some((d) => d.message.includes("'Hero'"))).toBe(false);

    // Safe.tsx must produce 0 diagnostics (no false positives on generics, props, local decls, comments, strings)
    const safeDiags = res.diagnostics.filter((d) => d.file === 'src/components/Safe.tsx');
    expect(safeDiags).toEqual([]);
  });

  it('handles complex TSX props (callback types, nested destructuring, paren-less arrows, BOM) and flags generic JSX tags', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/components/layout/Header.tsx',
        content: 'export default function Header() { return <header>Nav</header>; }\n',
      },
      {
        path: 'src/components/ComplexProps.tsx',
        content: `\uFEFFimport Header from '@/components/layout/Header';

interface Item { id: string; }
interface Kit { ui: { Badge: React.ComponentType }; Tag: React.ComponentType; }

const CallbackCard = ({
  Icon,
}: {
  onSelect: (id: string) => void;
  Icon: React.ComponentType;
}) => <Icon />;

function NestedDestructured({ ui: { Inner }, Footer }: { ui: { Inner: React.ComponentType }; Footer: React.ComponentType }) {
  const kit = {} as Kit;
  const { ui: { Badge }, Tag } = kit;
  const comps: React.ComponentType[] = [];
  return (
    <div>
      <Header />
      <Inner />
      <Footer />
      <Badge />
      <Tag />
      {comps.map(Comp => <Comp />)}
    </div>
  );
}

export default function ComplexProps() {
  return <CallbackCard onSelect={() => {}} Icon={Header} />;
}
`,
      },
      {
        path: 'src/components/GenericMissing.tsx',
        content: `
interface Row { id: string; }
export default function GenericMissing() {
  return (
    <div>
      <Select<Row> />
      <DataTable<Row>>content</DataTable>
    </div>
  );
}
`,
      },
    ]);

    const res = runBrowserTypecheck(kernel);
    expect(res.exitCode).toBe(1);
    expect(res.diagnostics.filter((d) => d.file === 'src/components/ComplexProps.tsx')).toEqual([]);

    const genericDiags = res.diagnostics.filter((d) => d.file === 'src/components/GenericMissing.tsx');
    expect(genericDiags.some((d) => d.code === 'TS2304' && d.message.includes("'Select'"))).toBe(true);
    expect(genericDiags.some((d) => d.code === 'TS2304' && d.message.includes("'DataTable'"))).toBe(true);
  });

  it('flags undefined helper call expressions (TS2304) in TS/TSX without false positives on globals, methods, types, or JSX prose', () => {
    const kernel = new InMemoryFallbackKernel();
    syncWorkspaceFiles(kernel, [
      {
        path: 'src/components/layout/Header.tsx',
        content: `
'use client';
export default function Header() {
  const cls = getThemeClasses('dark');
  return <header className={cls}>Title</header>;
}
`,
      },
      {
        path: 'src/lib/pricing.ts',
        content: `
export function computeTotal(price: number) {
  return formatCurrency(price * 1.1);
}
`,
      },
      {
        path: 'src/components/SafeUsage.tsx',
        content: `
'use client';
import { useState } from 'react';

interface ThemeApi {
  getThemeClasses(mode: string): string;
  applyTheme: (mode: string) => void;
}

class HelperBox {
  computeValue(input: number): number {
    return Math.round(input);
  }
}

export default function SafeUsage({ onRun }: { onRun: (v: string) => void }) {
  const [val, setVal] = useState('');
  const box = new HelperBox();
  const handle = async () => {
    try {
      const res = await fetch('/api/health');
      const parsed = JSON.parse(await res.text());
      onRun(String(parseInt(parsed.id, 10) + box.computeValue(2.4)));
    } catch (err) {
      console.error(err);
    }
  };
  return (
    <section>
      <p>Save (Ctrl+S) or Click (optional)</p>
      <p>Hello, world (beta) - discount (20%) &amp; drinks (5 items)</p>
      <button onClick={() => { setVal('ok'); void handle(); }}>{val}</button>
    </section>
  );
}
`,
      },
    ]);

    const res = runBrowserTypecheck(kernel);
    expect(res.exitCode).toBe(1);

    const headerDiags = res.diagnostics.filter((d) => d.file === 'src/components/layout/Header.tsx');
    expect(headerDiags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'TS2304',
          message: "Cannot find name 'getThemeClasses'.",
        }),
      ]),
    );

    const pricingDiags = res.diagnostics.filter((d) => d.file === 'src/lib/pricing.ts');
    expect(pricingDiags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'TS2304',
          message: "Cannot find name 'formatCurrency'.",
        }),
      ]),
    );

    const safeDiags = res.diagnostics.filter((d) => d.file === 'src/components/SafeUsage.tsx');
    expect(safeDiags).toEqual([]);
  });
});
