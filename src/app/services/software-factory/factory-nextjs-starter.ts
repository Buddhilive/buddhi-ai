import type { FactoryFileRecord } from './factory.types';

export const FACTORY_NEXTJS_STACK_VERSION = '16.1.0';

export interface NextJsStarterFile {
  readonly path: string;
  readonly language: string;
  readonly content: string;
}

/**
 * Generates the pinned Next.js 16.x App Router starter VFS files for every Software Factory project.
 * Configured for browser WebContainer execution:
 * - webpack mode + `@next/swc-wasm-nodejs` (no native platform binaries)
 * - React 19 + TypeScript + Tailwind CSS (PostCSS-compatible)
 * - Vitest for deterministic unit/component verification
 * - `@electric-sql/pglite` available for optional in-browser SQL persistence
 */
export function buildNextJsStarterFiles(projectTitle: string): readonly NextJsStarterFile[] {
  const safeSlug =
    projectTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'buddhi-nextjs-app';

  return [
    {
      path: 'AGENTS.md',
      language: 'markdown',
      content: `<!-- BEGIN:nextjs-agent-rules -->
## This is NOT the Next.js you know

This version (${FACTORY_NEXTJS_STACK_VERSION}) has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in \`node_modules/next/dist/docs/\` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## BuddhiAI WebContainer Notes
- Bundler: Next.js ${FACTORY_NEXTJS_STACK_VERSION} running in webpack mode with \`@next/swc-wasm-nodejs\`.
- Images: Keep \`images: { unoptimized: true }\` in \`next.config.mjs\`.
- Verification: Verify changes with TypeScript (\`npx tsc --noEmit\`) and Next.js build (\`npm run build\`).
- In BuddhiAI Software Factory, call \`load_skill\` for any unfamiliar Next.js 16 capability before writing code.
`,
    },
    {
      path: 'package.json',
      language: 'json',
      content: JSON.stringify(
        {
          name: safeSlug,
          version: '0.1.0',
          private: true,
          scripts: {
            dev: 'next dev --webpack',
            build: 'next build --webpack',
            lint: 'next lint',
            typecheck: 'tsc --noEmit',
            test: 'vitest run',
          },
          dependencies: {
            next: FACTORY_NEXTJS_STACK_VERSION,
            '@next/swc-wasm-nodejs': FACTORY_NEXTJS_STACK_VERSION,
            react: '^19.0.0',
            'react-dom': '^19.0.0',
            '@electric-sql/pglite': '^0.6.2',
          },
          devDependencies: {
            '@testing-library/jest-dom': '^6.6.3',
            '@testing-library/react': '^16.2.0',
            '@types/node': '^22.0.0',
            '@types/react': '^19.0.0',
            '@types/react-dom': '^19.0.0',
            '@vitejs/plugin-react': '^4.3.4',
            autoprefixer: '^10.4.20',
            jsdom: '^26.0.0',
            postcss: '^8.4.49',
            tailwindcss: '^3.4.17',
            typescript: '^5.8.0',
            vitest: '^3.0.0',
          },
        },
        null,
        2,
      ),
    },
    {
      path: 'next.config.mjs',
      language: 'javascript',
      content: `/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
`,
    },
    {
      path: 'tsconfig.json',
      language: 'json',
      content: JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            lib: ['dom', 'dom.iterable', 'esnext'],
            allowJs: true,
            skipLibCheck: true,
            strict: true,
            noEmit: true,
            esModuleInterop: true,
            module: 'esnext',
            moduleResolution: 'bundler',
            resolveJsonModule: true,
            isolatedModules: true,
            jsx: 'preserve',
            incremental: true,
            plugins: [{ name: 'next' }],
            paths: { '@/*': ['./src/*'] },
          },
          include: ['next-env.d.ts', '**/*.ts', '**/*.tsx'],
          exclude: ['node_modules'],
        },
        null,
        2,
      ),
    },
    {
      path: 'postcss.config.mjs',
      language: 'javascript',
      content: `export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
`,
    },
    {
      path: 'tailwind.config.ts',
      language: 'typescript',
      content: `import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {},
  },
  plugins: [],
};

export default config;
`,
    },
    {
      path: 'vitest.config.ts',
      language: 'typescript',
      content: `import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
`,
    },
    {
      path: 'src/test/setup.ts',
      language: 'typescript',
      content: `import '@testing-library/jest-dom/vitest';
`,
    },
    {
      path: 'src/app/globals.css',
      language: 'css',
      content: `@tailwind base;
@tailwind components;
@tailwind utilities;
`,
    },
    {
      path: 'src/app/layout.tsx',
      language: 'tsx',
      content: `import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: ${JSON.stringify(projectTitle)},
  description: 'Generated by BuddhiAI Software Factory (Next.js 16 App Router)',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
`,
    },
    {
      path: 'src/app/page.tsx',
      language: 'tsx',
      content: `export default function HomePage() {
  return (
    <main className="mx-auto max-w-4xl p-8">
      <h1 className="text-2xl font-bold">${projectTitle.replaceAll('<', '&lt;')}</h1>
      <p className="mt-2 text-slate-600">Next.js 16 App Router starter ready.</p>
    </main>
  );
}
`,
    },
  ];
}

export function createStarterFileRecords(
  projectId: string,
  projectTitle: string,
  now = Date.now(),
): readonly FactoryFileRecord[] {
  return buildNextJsStarterFiles(projectTitle).map((file, idx) => ({
    id: `file-${projectId}-starter-${idx}`,
    projectId,
    path: file.path,
    language: file.language,
    content: file.content,
    astStatus: 'pending',
    verified: false,
    updatedAt: now,
  }));
}
