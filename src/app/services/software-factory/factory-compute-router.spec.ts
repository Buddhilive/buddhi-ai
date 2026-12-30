import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  exportCapabilityToSkillMarkdown,
  importCapabilityFromSkillMarkdown,
} from './factory-capability-graph.service';
import {
  FactoryComputeRouter,
  inferVerificationCommand,
  isMissingVerificationScriptError,
  normalizeVerificationCommand,
} from './factory-compute-router';
import { FactoryHarnessService } from './factory-harness.service';
import { buildNextJsStarterFiles } from './factory-nextjs-starter';
import { buildDeveloperQaFixPackItems, parseBlueprintDag } from './factory-protocol';
import { FactoryRuntimeVerifierService } from './factory-runtime-verifier.service';
import type { FactoryCapabilityNodeRecord } from './factory.types';
import { WebContainerService } from '../webcontainer/webcontainer.service';

describe('FactoryComputeRouter & Next.js 16 Starter helpers', () => {
  it('infers Next.js TypeScript and Vitest verification commands', () => {
    expect(inferVerificationCommand([{ path: 'package.json', language: 'json' }])).toBe(
      'npx tsc --noEmit',
    );
    expect(
      inferVerificationCommand([
        { path: 'package.json', language: 'json' },
        { path: 'src/lib/math.test.ts', language: 'typescript' },
      ]),
    ).toBe('npx tsc --noEmit && npx vitest run');
  });

  it('scaffolds pinned Next.js 16.x webpack + @next/swc-wasm-nodejs starter files', () => {
    const files = buildNextJsStarterFiles('Task Tracker');
    const pkgFile = files.find((f) => f.path === 'package.json');
    expect(pkgFile).toBeDefined();
    const pkg = JSON.parse(pkgFile!.content) as {
      dependencies: Record<string, string>;
      scripts: Record<string, string>;
    };
    expect(pkg.dependencies['next']).toMatch(/^16\./);
    expect(pkg.dependencies['@next/swc-wasm-nodejs']).toMatch(/^16\./);
    expect(pkg.scripts['dev']).toContain('--webpack');
    expect(pkg.scripts['lint']).toBe('next lint');
    expect(pkg.scripts['build']).toContain('--webpack');
    expect(pkg.scripts['typecheck']).toBe('tsc --noEmit');
    expect(pkg.scripts['test']).toBe('vitest run');
  });

  it('normalizes missing package.json verification scripts like npm run lint for persisted projects', () => {
    const legacyPkg = {
      path: 'package.json',
      language: 'json',
      content: JSON.stringify({
        name: 'simply-coffee',
        scripts: {
          dev: 'next dev --webpack',
          build: 'next build --webpack',
          typecheck: 'tsc --noEmit',
          test: 'vitest run',
        },
      }),
    };

    // Persisted project missing "lint" script: maps `npm run lint` -> `npx tsc --noEmit`
    expect(normalizeVerificationCommand('npm run build && npm run lint', [legacyPkg])).toBe(
      'npm run build && npx tsc --noEmit',
    );
    // Deduplicates redundant `npx tsc --noEmit` from extraVerifyChecks
    expect(
      normalizeVerificationCommand('npm run build && npm run lint && npx tsc --noEmit', [legacyPkg]),
    ).toBe('npm run build && npx tsc --noEmit');
    // Handles unbundled eslint invocations and missing type-check alias
    expect(
      normalizeVerificationCommand('npm run type-check && npx eslint .', [legacyPkg]),
    ).toBe('npx tsc --noEmit');
    // Preserves unknown custom scripts so genuine errors are not swallowed
    expect(normalizeVerificationCommand('npm run deploy-prod', [legacyPkg])).toBe(
      'npm run deploy-prod',
    );
    // Preserves scoped tsc command untouched
    expect(
      normalizeVerificationCommand('npx tsc --noEmit src/lib/types.ts', [legacyPkg]),
    ).toBe('npx tsc --noEmit src/lib/types.ts');
    // Falls back to inferred command when blank
    expect(normalizeVerificationCommand('   ', [legacyPkg])).toBe('npx tsc --noEmit');

    // New starter project that defines "lint": preserves `npm run lint` as-is
    const starterFiles = buildNextJsStarterFiles('Simply Coffee');
    expect(normalizeVerificationCommand('npm run build && npm run lint', starterFiles)).toBe(
      'npm run build && npm run lint',
    );

    // Gracefully handles malformed package.json
    const brokenPkg = { path: 'package.json', language: 'json', content: '{invalid json' };
    expect(normalizeVerificationCommand('npm run build && npm run lint', [brokenPkg])).toBe(
      'npx next build && npx tsc --noEmit',
    );

    // Handles semicolon-chained commands, pnpm/yarn shorthand scripts, npm flags, and npx -y eslint
    expect(normalizeVerificationCommand('npm run build; npm run lint', [legacyPkg])).toBe(
      'npm run build && npx tsc --noEmit',
    );
    expect(normalizeVerificationCommand('pnpm build && pnpm lint', [legacyPkg])).toBe(
      'pnpm build && npx tsc --noEmit',
    );
    expect(normalizeVerificationCommand('yarn build && yarn lint', [legacyPkg])).toBe(
      'yarn build && npx tsc --noEmit',
    );
    expect(normalizeVerificationCommand('npm run --silent lint && npm run-script check', [legacyPkg])).toBe(
      'npx tsc --noEmit',
    );
    expect(normalizeVerificationCommand('npx -y eslint . && npx --yes eslint src', [legacyPkg])).toBe(
      'npx tsc --noEmit',
    );
    expect(isMissingVerificationScriptError('npm error: Missing script: "lint"\n')).toBe(true);
    expect(isMissingVerificationScriptError('npm error: Missing script: "deploy-prod"\n')).toBe(false);
    expect(isMissingVerificationScriptError('TS2307: Cannot find module')).toBe(false);
  });

  it('executes normalized verification command in verifyProject when persisted package.json lacks lint', async () => {
    const executeCommand = vi.fn(async () => ({
      exitCode: 0,
      stdout: 'Browser TypeScript & Next.js check passed (6 files, 0 errors).\n',
      stderr: '',
      timedOut: false,
      durationMs: 12,
    }));
    const syncFiles = vi.fn(async () => undefined);

    TestBed.configureTestingModule({
      providers: [
        FactoryComputeRouter,
        { provide: WebContainerService, useValue: { syncFiles, executeCommand } },
        {
          provide: FactoryHarnessService,
          useValue: {
            indexProjectAst: vi.fn(async () => ({
              projectId: 'p-legacy',
              filesIndexed: 2,
              symbolCount: 1,
              edgeCount: 0,
              syntaxErrorFiles: [],
              durationMs: 3,
            })),
            digestLog: vi.fn(async () => undefined),
          },
        },
        {
          provide: FactoryRuntimeVerifierService,
          useValue: {
            verifyAppRuntime: vi.fn(async () => ({
              ok: true,
              entryPath: 'src/app/page.tsx',
              errors: [],
              consoleErrors: [],
              durationMs: 5,
            })),
          },
        },
      ],
    });

    const router = TestBed.inject(FactoryComputeRouter);
    const res = await router.verifyProject({
      projectId: 'p-legacy',
      files: [
        {
          path: 'package.json',
          language: 'json',
          content: JSON.stringify({
            name: 'simply-coffee',
            scripts: {
              dev: 'next dev --webpack',
              build: 'next build --webpack',
              typecheck: 'tsc --noEmit',
              test: 'vitest run',
            },
          }),
        },
        {
          path: 'src/lib/types.ts',
          language: 'typescript',
          content: 'export interface MenuItem { id: string; name: string; }',
        },
      ],
      command: 'npm run build && npm run lint',
      extraVerifyChecks: ['npx tsc --noEmit'],
      computeMode: 'auto',
    });

    expect(res.verified).toBe(true);
    expect(res.exitCode).toBe(0);
    expect(executeCommand).toHaveBeenCalledWith(
      'p-legacy',
      'npm run build && npx tsc --noEmit',
      expect.any(Object),
    );
  });

  it('skips vitest segments in normalizeVerificationCommand when no test files exist and keeps them when tests exist', () => {
    const starterFiles = buildNextJsStarterFiles('Simply Coffee');
    expect(
      normalizeVerificationCommand('npx tsc --noEmit && npx vitest run', starterFiles),
    ).toBe('npx tsc --noEmit');
    expect(
      normalizeVerificationCommand('npm run typecheck && npm run test', starterFiles),
    ).toBe('npm run typecheck');
    expect(normalizeVerificationCommand('npm test', starterFiles)).toBe('npx tsc --noEmit');
    expect(normalizeVerificationCommand('npx vitest run', starterFiles)).toBe('npx tsc --noEmit');
    expect(
      normalizeVerificationCommand('npx tsc --noEmit && pnpm exec vitest run', starterFiles),
    ).toBe('npx tsc --noEmit');
    expect(normalizeVerificationCommand('pnpm vitest run', starterFiles)).toBe('npx tsc --noEmit');
    expect(normalizeVerificationCommand('yarn vitest run', starterFiles)).toBe('npx tsc --noEmit');
    expect(
      normalizeVerificationCommand('npm run typecheck && npm exec -- vitest run', starterFiles),
    ).toBe('npm run typecheck');
    expect(
      normalizeVerificationCommand('npm run build && npm run lint && npm run test', starterFiles),
    ).toBe('npm run build && npm run lint');

    // When a non-starter test file exists, vitest commands are preserved
    const withUserTest = [
      ...starterFiles,
      { path: 'src/lib/math.test.ts', language: 'typescript', content: 'expect(1).toBe(1);' },
    ];
    expect(
      normalizeVerificationCommand('npx tsc --noEmit && npx vitest run', withUserTest),
    ).toBe('npx tsc --noEmit && npx vitest run');
    expect(
      normalizeVerificationCommand('npm run typecheck && npm run test', withUserTest),
    ).toBe('npm run typecheck && npm run test');
  });

  it('defaults missing verificationCommand in parseBlueprintDag to tsc --noEmit', () => {
    const parsed = parseBlueprintDag(
      JSON.stringify({
        files: [
          { path: 'src/lib/types.ts', language: 'typescript', purpose: 'Types', dependencies: [] },
        ],
        interfaces: [],
        decisions: [],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.verificationCommand).toBe('npx tsc --noEmit');
  });

  it('round-trips capability nodes via SKILL.md export and import', () => {
    const sample: FactoryCapabilityNodeRecord = {
      id: 'skill:nextjs-app-router',
      kind: 'skill',
      name: 'nextjs-app-router',
      description: 'Core App Router skill',
      payload: {
        playbook: '1. Use src/app/layout.tsx',
        starter_snippet: 'export default function Page() { return <main />; }',
        verify_check: 'npx tsc --noEmit',
      },
      preconditions: [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }],
      tokenCost: 140,
      enabled: true,
      tags: ['nextjs', 'routing'],
      source: 'builtin',
      isCustomized: false,
      updatedAt: 1000,
    };

    const md = exportCapabilityToSkillMarkdown(sample);
    const imported = importCapabilityFromSkillMarkdown(md);
    expect(imported.id).toBe(sample.id);
    expect(imported.name).toBe(sample.name);
    expect(imported.tags).toEqual(['nextjs', 'routing']);
    expect(imported.payload['verify_check']).toBe('npx tsc --noEmit');
    expect(imported.payload['starter_snippet']).toContain('export default function Page');
  });

  it('normalizes mixed Pages Router entries into canonical App Router paths in parseBlueprintDag', () => {
    const raw = JSON.stringify({
      files: [
        { path: 'src/lib/types.ts', language: 'typescript', purpose: 'Types', dependencies: [] },
        { path: 'src/pages/index.tsx', language: 'tsx', purpose: 'Home', dependencies: ['src/lib/types.ts'] },
        { path: 'src/pages/menu.tsx', language: 'tsx', purpose: 'Menu', dependencies: ['src/lib/types.ts'] },
        { path: 'src/app/layout.tsx', language: 'tsx', purpose: 'Layout', dependencies: [] },
        { path: 'src/app/menu/page.tsx', language: 'tsx', purpose: 'Menu App Route', dependencies: [] },
      ],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    });

    const parsed = parseBlueprintDag(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const paths = parsed.value.files.map((f) => f.path);
    expect(paths).not.toContain('src/pages/index.tsx');
    expect(paths).not.toContain('src/pages/menu.tsx');
    expect(paths).toContain('src/app/page.tsx');
    expect(paths).toContain('src/app/menu/page.tsx');
    expect(paths.filter((p) => p === 'src/app/menu/page.tsx').length).toBe(1);
  });

  it('includes existing project file paths in buildDeveloperQaFixPackItems', () => {
    const items = buildDeveloperQaFixPackItems({
      blueprint: {
        files: [{ path: 'src/lib/types.ts', language: 'typescript', purpose: 'Types', dependencies: [] }],
        interfaces: [],
        verificationCommand: 'npx tsc --noEmit',
        decisions: [],
      },
      targetFile: {
        id: 'f1',
        projectId: 'p1',
        path: 'src/lib/types.ts',
        language: 'typescript',
        content: 'export interface MenuItem { id: string; }',
        astStatus: 'valid',
        verified: false,
        updatedAt: 1,
      },
      existingFilePaths: ['package.json', 'src/lib/types.ts'],
      qaComment: 'Fix type error',
      digest: undefined,
      fallbackStderr: 'TS1005',
      capabilitiesText: '',
      episodicText: '',
      allowRlm: false,
      attempt: 1,
    });

    const astItem = items.find((i) => i.id === 'ast:dev_fix_target');
    expect(astItem?.content).toContain('EXISTING PROJECT FILES: package.json, src/lib/types.ts');
  });
});
