import { describe, expect, it } from 'vitest';
import { runBrowserTestRunner } from './browser-test-runner';
import { runBrowserTypecheck } from './browser-ts-compiler';
import { createNodeRuntime } from './node-stdlib-shims';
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
});
