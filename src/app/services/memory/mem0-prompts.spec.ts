import { beforeAll, describe, expect, it } from 'vitest';
import { ensureFactoryWasm } from '../software-factory/factory-wasm-bridge';
import {
  parseMem0Pass1Output,
  parseMem0Pass2Output,
  safeParseJsonObject,
} from './mem0-prompts';

interface NodeProcessLike {
  cwd(): string;
  getBuiltinModule(id: 'node:fs'): { readFileSync(path: string): Uint8Array };
  getBuiltinModule(id: 'node:path'): { resolve(...paths: string[]): string };
}

beforeAll(async () => {
  const proc = (globalThis as unknown as { process: NodeProcessLike }).process;
  const fs = proc.getBuiltinModule('node:fs');
  const path = proc.getBuiltinModule('node:path');
  const wasmPath = path.resolve(proc.cwd(), 'public/assets/wasm/factory_core/factory_core_bg.wasm');
  await ensureFactoryWasm({ wasmBytes: new Uint8Array(fs.readFileSync(wasmPath)) });
});

describe('mem0-prompts', () => {
  it('parses fenced JSON and strips trailing commas', () => {
    const raw = 'Sure! Here you go:\n```json\n{"facts":[{"text":"Lives in Colombo","scope":"user",},],"triplets":[],}\n```';
    const parsed = safeParseJsonObject(raw);
    expect(parsed).not.toBeNull();
    expect(Array.isArray(parsed?.['facts'])).toBe(true);
  });

  it('normalizes Pass 1 facts and triplets', () => {
    const raw = JSON.stringify({
      facts: [
        { text: 'User lives in Singapore', scope: 'user', tags: ['location'] },
        { text: '   ', scope: 'user' },
      ],
      triplets: [
        {
          source: 'User',
          sourceType: 'Person',
          relation: 'lives in',
          target: 'Singapore',
          targetType: 'Place',
          scope: 'invalid-scope',
        },
      ],
    });
    const out = parseMem0Pass1Output(raw);
    expect(out.facts).toHaveLength(1);
    expect(out.facts[0]).toEqual({
      text: 'User lives in Singapore',
      scope: 'user',
      tags: ['location'],
    });
    expect(out.triplets).toHaveLength(1);
    expect(out.triplets[0].relation).toBe('LIVES_IN');
    expect(out.triplets[0].scope).toBe('user');
  });

  it('fails safely to NOOP on invalid Pass 2 JSON', () => {
    const out = parseMem0Pass2Output('not valid json at all', {
      facts: [{ text: 'Some fact', scope: 'user', tags: [] }],
      triplets: [],
    });
    expect(out.factOps).toEqual([]);
    expect(out.relationOps).toEqual([]);
  });

  it('filters out invalid UPDATE/DELETE ops missing target IDs', () => {
    const raw = JSON.stringify({
      factOps: [
        { op: 'ADD', text: 'Uses Angular', scope: 'user' },
        { op: 'UPDATE', targetId: null, text: 'Missing target', scope: 'user' },
        { op: 'DELETE', targetId: 'fact-1', text: '', scope: 'user', reason: 'Outdated' },
        { op: 'NOOP', text: 'Duplicate', scope: 'user' },
      ],
      relationOps: [
        {
          op: 'UPDATE',
          targetRelationId: 'rel-1',
          source: 'User',
          relation: 'lives_in',
          target: 'Singapore',
          scope: 'user',
        },
        {
          op: 'DELETE',
          targetRelationId: null,
          source: 'User',
          relation: 'LIVES_IN',
          target: 'Colombo',
          scope: 'user',
        },
      ],
    });
    const out = parseMem0Pass2Output(raw);
    expect(out.factOps.map((o) => o.op)).toEqual(['ADD', 'DELETE']);
    expect(out.relationOps.map((o) => o.op)).toEqual(['UPDATE']);
    expect(out.relationOps[0].relation).toBe('LIVES_IN');
  });
});
