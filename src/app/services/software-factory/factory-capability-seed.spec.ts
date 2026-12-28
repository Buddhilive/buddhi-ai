import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FACTORY_BUILTIN_CAPABILITY_EDGES,
  FACTORY_BUILTIN_CAPABILITY_NODES,
  seedFactoryCapabilities,
} from './factory-capability-seed';
import { FACTORY_SCHEMA_SQL } from './factory-db.sql';
import { ensureFactoryWasm, type FactoryWasmKernel } from './factory-wasm-bridge';
import {
  handleFactoryHydrateCapabilities,
  handleFactoryUpsertCapabilityEmbeddings,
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

  it('soft-attaches eligible APPLIES_TO rules for TypeScript coding while pruning Python/offline/other-phase nodes', async () => {
    await seedFactoryCapabilities(db, wasm);

    const hydrated = await handleFactoryHydrateCapabilities(db, wasm, {
      query: 'write typescript strict module file',
      context: {
        phase: 'coding',
        role: 'engineer',
        language: 'typescript',
        compute_mode: 'offline',
        flags: [],
      },
      tokenBudget: 800,
    });

    const selectedIds = hydrated.nodes.map((n) => n.id);
    expect(selectedIds).toContain('tool:write_file');
    expect(selectedIds).toContain('rule:ts-strict-types');
    expect(selectedIds).not.toContain('rule:python-pyodide-safe');
    expect(selectedIds).not.toContain('tool:run_sandbox_cmd');
    expect(selectedIds).not.toContain('skill:prd-contract-writer');
    expect(hydrated.totalTokens).toBeLessThanOrEqual(800);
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
});
