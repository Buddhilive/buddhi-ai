import { describe, expect, it } from 'vitest';
import {
  exportCapabilityToSkillMarkdown,
  importCapabilityFromSkillMarkdown,
} from './factory-capability-graph.service';
import { inferVerificationCommand } from './factory-compute-router';
import { buildNextJsStarterFiles } from './factory-nextjs-starter';
import { buildDeveloperQaFixPackItems, parseBlueprintDag } from './factory-protocol';
import type { FactoryCapabilityNodeRecord } from './factory.types';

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
