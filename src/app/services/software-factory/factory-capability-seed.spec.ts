import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { estimateAgentCapabilityFootprint } from './factory-agent-profiles';
import {
  BUILTIN_CAPABILITY_SEED_VERSION,
  FACTORY_AGENT_SEED_MAP,
  FACTORY_BUILTIN_CAPABILITY_EDGES,
  FACTORY_BUILTIN_CAPABILITY_NODES,
  resetAgentCapabilities,
  seedFactoryCapabilities,
} from './factory-capability-seed';
import { buildNextJsStarterFiles } from './factory-nextjs-starter';
import { FACTORY_SCHEMA_SQL } from './factory-db.sql';
import {
  formatProgressiveCapabilitiesForPrompt,
  parseCodingResponse,
  parseLoadSkillAction,
} from './factory-protocol';
import { ensureFactoryWasm, type FactoryWasmKernel } from './factory-wasm-bridge';
import {
  buildOrTsQuery,
  handleFactoryAttachCapabilityToAgent,
  handleFactoryDetachCapabilityFromAgent,
  handleFactoryHydrateCapabilities,
  handleFactoryListAgentCapabilities,
  handleFactoryLoadAgentSkills,
  handleFactoryToggleAgentCapability,
  handleFactoryUpsertCapabilityEmbeddings,
  handleFactoryUpsertCapabilityNode,
} from './factory-worker-handlers';
import type { FactoryCapabilitySeedEdge, FactoryCapabilitySeedNode } from './factory.types';

interface NodeProcessLike {
  cwd(): string;
  getBuiltinModule(id: 'node:fs'): { readFileSync(path: string): Uint8Array };
  getBuiltinModule(id: 'node:path'): { resolve(...paths: string[]): string };
}

const nodeProcess = (globalThis as unknown as { process: NodeProcessLike }).process;
const nodeFs = nodeProcess.getBuiltinModule('node:fs');
const nodePath = nodeProcess.getBuiltinModule('node:path');
const WASM_PATH = nodePath.resolve(
  nodeProcess.cwd(),
  'public/assets/wasm/factory_core/factory_core_bg.wasm',
);

describe('Phase 2: Procedural Capability Graph Seeding & Hydration', () => {
  let wasm: FactoryWasmKernel;
  let db: PGlite;

  beforeAll(async () => {
    const wasmBytes = new Uint8Array(nodeFs.readFileSync(WASM_PATH));
    wasm = await ensureFactoryWasm({ wasmBytes });
  });

  beforeEach(async () => {
    wasm.clearTokenizer();
    db = await PGlite.create('memory://', { extensions: { vector } });
    await db.exec(FACTORY_SCHEMA_SQL);
  });

  afterEach(async () => {
    await db.close();
  });

  it('idempotently seeds built-in tools, skills, and scoped rules with WASM token_cost', async () => {
    const first = await seedFactoryCapabilities(db, wasm);
    expect(first.alreadySeeded).toBe(false);
    expect(first.seededNodes).toBe(FACTORY_BUILTIN_CAPABILITY_NODES.length);
    expect(first.seededEdges).toBe(FACTORY_BUILTIN_CAPABILITY_EDGES.length);

    const second = await seedFactoryCapabilities(db, wasm);
    expect(second.alreadySeeded).toBe(true);
    expect(second.seededNodes).toBe(0);

    const rowCheck = await db.query<{ cnt: number; min_cost: number }>(
      `SELECT COUNT(*)::int AS cnt, MIN(token_cost)::int AS min_cost FROM cap_nodes`,
    );
    expect(Number(rowCheck.rows[0].cnt)).toBe(FACTORY_BUILTIN_CAPABILITY_NODES.length);
    expect(Number(rowCheck.rows[0].min_cost)).toBeGreaterThan(0);
  });

  it('soft-attaches eligible APPLIES_TO rules for Next.js TypeScript coding and prunes disabled/other-phase nodes', async () => {
    await seedFactoryCapabilities(db, wasm);

    const hydrated = await handleFactoryHydrateCapabilities(db, wasm, {
      query: 'write_file nextjs app router typescript strict',
      context: {
        phase: 'coding',
        role: 'engineer',
        language: 'typescript',
        compute_mode: 'webcontainer',
        flags: [],
      },
      tokenBudget: 1200,
    });

    const selectedIds = hydrated.nodes.map((n) => n.id);
    expect(selectedIds).toContain('tool:write_file');
    expect(selectedIds).toContain('rule:ts-strict-types');
    expect(selectedIds).not.toContain('skill:prd-contract-writer');
    expect(hydrated.totalTokens).toBeLessThanOrEqual(1200);
  });

  it('stays strictly <= 800 tokens across 55+ seeded tools, skills, and rules', async () => {
    const extraNodes: FactoryCapabilitySeedNode[] = [];
    const extraEdges: FactoryCapabilitySeedEdge[] = [];

    for (let i = 1; i <= 35; i++) {
      const kind = i % 3 === 0 ? 'tool' : i % 3 === 1 ? 'skill' : 'rule';
      const id = `${kind}:synthetic_${i}`;
      extraNodes.push({
        id,
        kind,
        name: `synthetic_${kind}_${i}`,
        description: `Synthetic TypeScript coding capability ${i} for module authoring and testing.`,
        payload: {
          body: `Detailed guidance block ${i} for strict TypeScript coding, exports, and deterministic verification.`,
        },
        preconditions: [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }],
      });
      if (kind === 'rule') {
        extraEdges.push({
          sourceId: id,
          targetId: 'tool:write_file',
          relation: 'APPLIES_TO',
          weight: 0.4,
        });
      }
    }

    const allNodes = [...FACTORY_BUILTIN_CAPABILITY_NODES, ...extraNodes];
    const allEdges = [...FACTORY_BUILTIN_CAPABILITY_EDGES, ...extraEdges];
    expect(allNodes.length).toBeGreaterThanOrEqual(55);

    await seedFactoryCapabilities(db, wasm, {
      force: true,
      nodes: allNodes,
      edges: allEdges,
    });

    const hydrated = await handleFactoryHydrateCapabilities(db, wasm, {
      query: 'typescript coding module write_file testing',
      context: {
        phase: 'coding',
        role: 'engineer',
        language: 'typescript',
        compute_mode: 'sandbox',
        flags: ['sandbox_connected'],
      },
      tokenBudget: 800,
    });

    expect(hydrated.nodes.length).toBeGreaterThan(0);
    expect(hydrated.totalTokens).toBeLessThanOrEqual(800);
    expect(hydrated.tokenBudget).toBe(800);
    expect(hydrated.prunedByBudget.length).toBeGreaterThan(0);
  });

  it('supports lazy 768d embedding backfill onto seeded cap_nodes and hybrid vector+FTS hydration', async () => {
    await seedFactoryCapabilities(db, wasm);

    const embA = new Array<number>(768).fill(0);
    embA[0] = 1;
    const embB = new Array<number>(768).fill(0);
    embB[1] = 1;

    const backfill = await handleFactoryUpsertCapabilityEmbeddings(db, {
      'tool:patch_file': embA,
      'tool:write_file': embB,
      'nonexistent:id': embA,
    });
    expect(backfill.updatedCount).toBe(2);

    const hydrated = await handleFactoryHydrateCapabilities(db, wasm, {
      query: 'edit existing code',
      queryEmbedding: embA,
      context: {
        phase: 'verification',
        role: 'qa_engineer',
        language: 'typescript',
        compute_mode: 'auto',
        flags: [],
      },
      tokenBudget: 800,
    });

    expect(hydrated.nodes.length).toBeGreaterThan(0);
    expect(hydrated.nodes[0].id).toBe('tool:patch_file');
    expect(hydrated.totalTokens).toBeLessThanOrEqual(800);
  });

  it('seeds role-specific per-agent graphs and cascades disables to dependent child nodes', async () => {
    await seedFactoryCapabilities(db, wasm);

    const baSnap = await handleFactoryListAgentCapabilities(db, 'business_analyst');
    expect(baSnap.nodes.map((n) => n.id)).toEqual(
      expect.arrayContaining([...FACTORY_AGENT_SEED_MAP.business_analyst]),
    );
    expect(baSnap.nodes.some((n) => n.id === 'skill:nextjs-server-actions')).toBe(false);

    // Disable parent skill `skill:nextjs-app-router` on engineer -> dependent children cascade-disable
    await handleFactoryToggleAgentCapability(db, 'engineer', 'skill:nextjs-app-router', false);
    const engSnap = await handleFactoryListAgentCapabilities(db, 'engineer');
    const rscNode = engSnap.nodes.find((n) => n.id === 'skill:nextjs-rsc-vs-client');
    expect(rscNode?.enabled).toBe(true);
    expect(rscNode?.cascadedDisabled).toBe(true);
    expect(rscNode?.disabledByParentIds).toContain('skill:nextjs-app-router');

    // Runtime hydration skips both disabled parent and cascade-disabled children
    const hydrated = await handleFactoryHydrateCapabilities(db, wasm, {
      query: 'nextjs app router rsc client component',
      context: {
        phase: 'coding',
        role: 'engineer',
        language: 'tsx',
        compute_mode: 'webcontainer',
        flags: [],
      },
      tokenBudget: 1200,
    });
    const hydratedIds = hydrated.nodes.map((n) => n.id);
    expect(hydratedIds).not.toContain('skill:nextjs-app-router');
    expect(hydratedIds).not.toContain('skill:nextjs-rsc-vs-client');
  });

  it('supports shared custom skills, per-agent detach, per-agent reset preserving custom skills, and load_skill progressive disclosure', async () => {
    await seedFactoryCapabilities(db, wasm);

    // Create a custom skill and attach to both engineer and architect
    await handleFactoryUpsertCapabilityNode(db, wasm, {
      id: 'skill:custom-zustand',
      kind: 'skill',
      name: 'custom-zustand',
      description: 'Zustand state store conventions',
      payload: { playbook: 'Use slice pattern with immer middleware.' },
      preconditions: [{ key: 'phase', op: 'in', value: ['architecture', 'coding'] }],
      source: 'user',
    });
    await handleFactoryAttachCapabilityToAgent(db, {
      role: 'engineer',
      nodeId: 'skill:custom-zustand',
      source: 'user',
    });
    await handleFactoryAttachCapabilityToAgent(db, {
      role: 'architect',
      nodeId: 'skill:custom-zustand',
      source: 'user',
    });

    // Detach from architect only — stays on engineer and in catalog
    await handleFactoryDetachCapabilityFromAgent(db, 'architect', 'skill:custom-zustand');
    const archSnap = await handleFactoryListAgentCapabilities(db, 'architect');
    expect(archSnap.nodes.some((n) => n.id === 'skill:custom-zustand')).toBe(false);
    expect(archSnap.catalogNodes.some((n) => n.id === 'skill:custom-zustand')).toBe(true);

    // Disable a built-in on engineer, then reset engineer defaults -> built-in restored, custom skill preserved
    await handleFactoryToggleAgentCapability(db, 'engineer', 'skill:nextjs-app-router', false);
    await resetAgentCapabilities(db, wasm, 'engineer');
    const engResetSnap = await handleFactoryListAgentCapabilities(db, 'engineer');
    expect(engResetSnap.nodes.find((n) => n.id === 'skill:nextjs-app-router')?.enabled).toBe(true);
    expect(engResetSnap.nodes.some((n) => n.id === 'skill:custom-zustand')).toBe(true);

    // Progressive disclosure: load_skill returns full payload + 1-hop unlocked child skills
    const loaded = await handleFactoryLoadAgentSkills(db, 'engineer', ['skill:nextjs-app-router']);
    expect(loaded.loadedNodes.map((n) => n.id)).toEqual(['skill:nextjs-app-router']);
    expect(loaded.unlockedChildren.map((c) => c.id)).toContain('skill:nextjs-rsc-vs-client');

    // Protocol parsing & progressive formatter
    expect(
      parseLoadSkillAction('{"action":"load_skill","skillIds":["skill:nextjs-app-router"]}'),
    ).toEqual(['skill:nextjs-app-router']);
    const parsedCoding = parseCodingResponse(
      '{"action":"load_skill","skillIds":["skill:nextjs-app-router"]}',
      true,
      true,
    );
    expect(parsedCoding.ok && parsedCoding.value.kind === 'load_skill').toBe(true);
    const formatted = formatProgressiveCapabilitiesForPrompt(loaded.loadedNodes, loaded);
    expect(formatted).toContain('LOADED SKILL PLAYBOOKS:');
    expect(formatted).toContain('UNLOCKED CHILD CAPABILITIES');
  });

  it('uses OR-based FTS, progressive compact skill budgeting, excludeIds, and seed version upgrades', async () => {
    expect(buildOrTsQuery('fix error nextjs hydration ts2307')).toBe(
      'fix | error | nextjs | hydration | ts2307',
    );
    expect(BUILTIN_CAPABILITY_SEED_VERSION).toBeGreaterThanOrEqual(2);

    await seedFactoryCapabilities(db, wasm);

    // Multi-word query that previously returned 0 results with AND-only plainto_tsquery
    const hydrated = await handleFactoryHydrateCapabilities(db, wasm, {
      query: 'fix error nextjs hydration ts2307 nonexistentterm',
      context: {
        phase: 'coding',
        role: 'engineer',
        language: 'tsx',
        compute_mode: 'webcontainer',
        flags: [],
      },
      tokenBudget: 400,
      progressive: true,
      excludeIds: ['tool:write_file', 'tool:patch_file', 'tool:run_sandbox_cmd'],
    });
    const ids = hydrated.nodes.map((n) => n.id);
    expect(ids).not.toContain('tool:write_file');
    expect(ids).not.toContain('tool:patch_file');
    expect(ids).not.toContain('tool:run_sandbox_cmd');
    expect(
      ids.includes('skill:nextjs-troubleshooting-diagnostics') ||
        ids.includes('skill:nextjs-hydration-and-rendering'),
    ).toBe(true);

    // Simulate older DB version with one untouched built-in & one customized built-in
    await db.query(
      `UPDATE factory_seed_meta SET value = '1' WHERE key = 'capability_seed_version'`,
    );
    await db.query(
      `UPDATE cap_nodes SET description = 'OLD_UNTOUCHED' WHERE id = 'skill:nextjs-app-router'`,
    );
    await db.query(
      `UPDATE cap_nodes SET description = 'USER_CUSTOM', is_customized = TRUE WHERE id = 'skill:nextjs-rsc-vs-client'`,
    );

    const upgraded = await seedFactoryCapabilities(db, wasm);
    expect(upgraded.alreadySeeded).toBe(false);

    const check = await db.query<{ id: string; description: string }>(
      `SELECT id, description FROM cap_nodes WHERE id IN ('skill:nextjs-app-router', 'skill:nextjs-rsc-vs-client') ORDER BY id`,
    );
    expect(check.rows.find((r) => r.id === 'skill:nextjs-app-router')?.description).not.toBe(
      'OLD_UNTOUCHED',
    );
    expect(check.rows.find((r) => r.id === 'skill:nextjs-rsc-vs-client')?.description).toBe(
      'USER_CUSTOM',
    );
  });

  it('seeds official Next.js 16 AI-agent skills, breaking-changes rule, 1-hop unlocks, cascade disables, and starter AGENTS.md', async () => {
    expect(BUILTIN_CAPABILITY_SEED_VERSION).toBeGreaterThanOrEqual(4);
    await seedFactoryCapabilities(db, wasm);

    const engSnap = await handleFactoryListAgentCapabilities(db, 'engineer');
    const engIds = engSnap.nodes.map((n) => n.id);
    const expectedNewIds = [
      'skill:nextjs-cache-components',
      'skill:nextjs-bundle-optimization',
      'skill:nextjs-devtools-runtime-debug',
      'skill:nextjs-metadata-and-assets',
      'skill:nextjs-upgrade-and-migration',
      'rule:nextjs-16-breaking-changes',
    ];
    expect(engIds).toEqual(expect.arrayContaining(expectedNewIds));

    // Progressive disclosure compresses full graph significantly vs full verbatim injection
    const footprint = estimateAgentCapabilityFootprint(engSnap.nodes);
    expect(footprint.compactIndexTokens).toBeLessThan(footprint.fullGraphTokens * 0.5);

    // 1-hop progressive disclosure unlocks
    const dataLoaded = await handleFactoryLoadAgentSkills(db, 'engineer', [
      'skill:nextjs-data-fetching-and-caching',
    ]);
    expect(dataLoaded.unlockedChildren.map((c) => c.id)).toContain('skill:nextjs-cache-components');

    const diagLoaded = await handleFactoryLoadAgentSkills(db, 'engineer', [
      'skill:nextjs-troubleshooting-diagnostics',
    ]);
    expect(diagLoaded.unlockedChildren.map((c) => c.id)).toContain(
      'skill:nextjs-devtools-runtime-debug',
    );

    const rscLoaded = await handleFactoryLoadAgentSkills(db, 'engineer', [
      'skill:nextjs-rsc-vs-client',
    ]);
    expect(rscLoaded.unlockedChildren.map((c) => c.id)).toContain(
      'skill:nextjs-bundle-optimization',
    );

    // Hydration surfaces newly seeded Next.js 16 skills for targeted queries
    const cacheHydrated = await handleFactoryHydrateCapabilities(db, wasm, {
      query: 'use cache cacheLife cacheTag suspense ppr',
      context: {
        phase: 'coding',
        role: 'engineer',
        language: 'tsx',
        compute_mode: 'webcontainer',
        flags: [],
      },
      tokenBudget: 800,
      progressive: true,
    });
    expect(cacheHydrated.nodes.map((n) => n.id)).toContain('skill:nextjs-cache-components');
    expect(cacheHydrated.totalTokens).toBeLessThanOrEqual(800);

    // Disabling root skill cascades through Tier 1 -> Tier 2 children
    await handleFactoryToggleAgentCapability(db, 'engineer', 'skill:nextjs-app-router', false);
    const afterDisable = await handleFactoryListAgentCapabilities(db, 'engineer');
    expect(
      afterDisable.nodes.find((n) => n.id === 'skill:nextjs-cache-components')?.cascadedDisabled,
    ).toBe(true);
    expect(
      afterDisable.nodes.find((n) => n.id === 'skill:nextjs-devtools-runtime-debug')
        ?.cascadedDisabled,
    ).toBe(true);
    expect(
      afterDisable.nodes.find((n) => n.id === 'skill:nextjs-bundle-optimization')?.cascadedDisabled,
    ).toBe(true);

    // Starter AGENTS.md carries the official Next.js managed rules block
    const starter = buildNextJsStarterFiles('Demo Next App');
    const agentsMd = starter.find((f) => f.path === 'AGENTS.md');
    expect(agentsMd?.content).toContain('<!-- BEGIN:nextjs-agent-rules -->');
    expect(agentsMd?.content).toContain('This is NOT the Next.js you know');
    expect(agentsMd?.content).toContain('<!-- END:nextjs-agent-rules -->');
  });

  it('gives Architect the same Next.js skills and rules as Engineer and hydrates them in architecture phase', async () => {
    expect(BUILTIN_CAPABILITY_SEED_VERSION).toBeGreaterThanOrEqual(5);
    await seedFactoryCapabilities(db, wasm);

    const engNextIds = FACTORY_AGENT_SEED_MAP.engineer.filter(
      (id) =>
        id.startsWith('skill:nextjs-') ||
        id.startsWith('rule:nextjs-') ||
        id === 'rule:ts-strict-types' ||
        id === 'rule:solid-srp-clean-code',
    );
    expect(FACTORY_AGENT_SEED_MAP.architect).toEqual(expect.arrayContaining(engNextIds));

    const archSnap = await handleFactoryListAgentCapabilities(db, 'architect');
    const archIds = archSnap.nodes.map((n) => n.id);
    expect(archIds).toEqual(expect.arrayContaining(engNextIds));

    // Hydrate capabilities in architecture phase with progressive disclosure
    const hydrated = await handleFactoryHydrateCapabilities(db, wasm, {
      query: 'nextjs app router rsc client server actions tailwind forms hydration',
      context: {
        phase: 'architecture',
        role: 'architect',
        language: 'tsx',
        compute_mode: 'webcontainer',
        flags: [],
      },
      tokenBudget: 1200,
      progressive: true,
    });
    const hydratedIds = hydrated.nodes.map((n) => n.id);
    expect(hydratedIds).toContain('skill:nextjs-app-router');
    expect(hydratedIds).toContain('skill:nextjs-rsc-vs-client');
    expect(hydratedIds).toContain('rule:nextjs-16-breaking-changes');
    expect(hydratedIds).not.toContain('skill:nextjs-tdd-rtl');
    expect(hydratedIds).not.toContain('skill:nextjs-testing-verify');
    expect(hydrated.prunedByPrecondition).not.toContain('skill:nextjs-rsc-vs-client');
    expect(hydrated.prunedByPrecondition).not.toContain('skill:nextjs-tailwind-ui');
    expect(hydrated.prunedByPrecondition).not.toContain('skill:nextjs-server-actions');

    const blueprintSkill = archSnap.nodes.find((n) => n.id === 'skill:blueprint-dag-architect');
    expect(String(blueprintSkill?.payload['playbook'] ?? '')).toContain('do NOT plan *.test.*');
    expect(String(blueprintSkill?.payload['playbook'] ?? '')).toContain('src/app/**/page.tsx');
    expect(String(blueprintSkill?.payload['playbook'] ?? '')).toContain('LAST');
    expect(String(blueprintSkill?.payload['playbook'] ?? '')).not.toContain('npx vitest run');

    // Architect can also load full skill playbooks on demand via load_skill
    const loaded = await handleFactoryLoadAgentSkills(db, 'architect', ['skill:nextjs-app-router']);
    expect(loaded.loadedNodes.map((n) => n.id)).toEqual(['skill:nextjs-app-router']);
    expect(loaded.unlockedChildren.map((c) => c.id)).toContain('skill:nextjs-rsc-vs-client');
  });
});
