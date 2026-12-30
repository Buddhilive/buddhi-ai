import { PLATFORM_ID, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  OpenAiChatCompletionRequest,
  OpenAiChatCompletionResponse,
} from '../ai-engines/ai-engine.types';
import { LiteRtLmEngineService } from '../ai-engines/litert-lm-engine.service';
import { FactoryComputeRouter } from './factory-compute-router';
import { FACTORY_SCHEMA_SQL } from './factory-db.sql';
import { FactoryHarnessService } from './factory-harness.service';
import {
  FACTORY_LLM_ADAPTER,
  FactoryOrchestratorService,
  type FactoryLlmAdapter,
} from './factory-orchestrator.service';
import { FactoryPersistenceService } from './factory-persistence.service';
import { FactoryTraceStoreService } from './factory-trace-store.service';
import {
  describeBlueprintDagCycleEdges,
  FACTORY_MAX_ACTIVE_INPUT_TOKENS,
  parseBlueprintDag,
  parseCodingResponse,
  parsePrdArtifact,
  parseQaActionResponse,
  repairCyclicBlueprintDag,
  unwrapJsonFileEnvelope,
  validateAndSortBlueprintDag,
} from './factory-protocol';
import {
  handleFactoryListEpisodicNotes,
  handleFactorySearchEpisodicNotes,
  handleFactoryTouchEpisodicNotes,
  handleFactoryUpsertEpisodicNote,
  handleFactoryUpsertProject,
} from './factory-worker-handlers';
import type {
  FactoryArtifactRecord,
  FactoryBlueprintDag,
  FactoryCheckpointRecord,
  FactoryEpisodicNote,
  FactoryEpisodicNoteInput,
  FactoryFileRecord,
  FactoryOrchestratorEvent,
  FactoryPackRequest,
  FactoryPackResult,
  FactoryProject,
  FactoryTurnTelemetry,
  FactoryVerificationResult,
} from './factory.types';
import { SandboxBridgeService } from './sandbox-bridge.service';

function makeProject(overrides: Partial<FactoryProject> = {}): FactoryProject {
  const now = Date.now();
  return {
    id: 'proj-1',
    title: 'Math Lib',
    brief: 'Build a tiny TypeScript math library with tests.',
    preset: 'quick',
    modelId: 'litert-gemma-4-e4b-it',
    computeMode: 'auto',
    status: 'idle',
    currentPhase: 'idle',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCompletion(content: string, inputTokens = 420, outputTokens = 120): OpenAiChatCompletionResponse {
  return {
    id: 'cmp-1',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'litert-gemma-4-e4b-it',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop',
      },
    ],
    usage: {
      prompt_tokens: inputTokens,
      completion_tokens: outputTokens,
      total_tokens: inputTokens + outputTokens,
    },
    telemetry: {
      inputTokens,
      outputTokens,
      prefillMs: 40,
      decodeMs: 110,
      prefillTokPerSec: 10500,
      decodeTokPerSec: 1090,
    },
  };
}

interface InMemoryStore {
  projects: Map<string, FactoryProject>;
  checkpoints: FactoryCheckpointRecord[];
  artifacts: FactoryArtifactRecord[];
  files: Map<string, FactoryFileRecord>;
  metrics: FactoryTurnTelemetry[];
  episodicNotes: FactoryEpisodicNote[];
}

function createInMemoryPersistence(store: InMemoryStore): Partial<FactoryPersistenceService> {
  return {
    getProject: vi.fn(async (id: string) => store.projects.get(id) ?? null),
    upsertProject: vi.fn(async (project: FactoryProject) => {
      store.projects.set(project.id, project);
      return project;
    }),
    saveCheckpoint: vi.fn(async (record: FactoryCheckpointRecord) => {
      store.checkpoints.push(record);
      return record;
    }),
    getLatestCheckpoint: vi.fn(async (projectId: string) => {
      const matching = store.checkpoints.filter((c) => c.projectId === projectId);
      return matching.length > 0 ? matching[matching.length - 1] : null;
    }),
    listCheckpoints: vi.fn(async (projectId: string) =>
      store.checkpoints.filter((c) => c.projectId === projectId).reverse(),
    ),
    upsertArtifact: vi.fn(async (artifact: FactoryArtifactRecord) => {
      store.artifacts.push(artifact);
      return artifact;
    }),
    listArtifacts: vi.fn(async (projectId: string) =>
      store.artifacts.filter((a) => a.projectId === projectId),
    ),
    upsertFile: vi.fn(async (file: FactoryFileRecord) => {
      store.files.set(`${file.projectId}:${file.path}`, file);
      return file;
    }),
    deleteFile: vi.fn(async (projectId: string, path: string) =>
      store.files.delete(`${projectId}:${path}`),
    ),
    listFiles: vi.fn(async (projectId: string) =>
      Array.from(store.files.values())
        .filter((f) => f.projectId === projectId)
        .sort((a, b) => a.path.localeCompare(b.path)),
    ),
    recordTurnMetric: vi.fn(async (metric: FactoryTurnTelemetry) => {
      store.metrics.push(metric);
      return metric;
    }),
    listTurnMetrics: vi.fn(async (projectId: string) =>
      store.metrics.filter((m) => m.projectId === projectId),
    ),
  };
}

function createMockHarness(store: InMemoryStore): Partial<FactoryHarnessService> {
  return {
    seedCapabilities: vi.fn(async () => ({
      seededNodes: 0,
      seededEdges: 0,
      alreadySeeded: true,
    })),
    hydrateCapabilities: vi.fn(async () => ({
      nodes: [],
      totalTokens: 0,
      tokenBudget: 800,
      prunedByPrecondition: [],
      prunedByConflict: [],
      prunedByBudget: [],
      durationMs: 1,
    })),
    packContext: vi.fn(async (req: FactoryPackRequest): Promise<FactoryPackResult> => {
      const maxTokens = req.max_tokens ?? FACTORY_MAX_ACTIVE_INPUT_TOKENS;
      const joined = req.items.map((i) => i.content).join('\n\n');
      const rawTokens = Math.max(1, Math.ceil(joined.length / 4));
      const totalTokens = Math.min(maxTokens, rawTokens);
      const prompt = rawTokens > maxTokens ? joined.slice(0, maxTokens * 4) : joined;
      return {
        prompt,
        sections: [],
        total_tokens: totalTokens,
        max_tokens: maxTokens,
        bucket_tokens: { working: totalTokens },
        dropped_ids: [],
        truncated_ids: [],
      };
    }),
    indexFileAst: vi.fn(async (projectId: string, file: Pick<FactoryFileRecord, 'path' | 'language' | 'content'>) => {
      const hasSyntaxError = file.content.includes('SYNTAX_BROKEN');
      return {
        projectId,
        filesIndexed: 1,
        symbolCount: hasSyntaxError ? 0 : 1,
        edgeCount: 0,
        syntaxErrorFiles: hasSyntaxError ? [file.path] : [],
        durationMs: 2,
      };
    }),
    searchAstHybrid: vi.fn(async () => []),
    executeRlmQuery: vi.fn(async (req) => {
      if (req.current_depth >= 1) {
        return {
          allowed: false,
          nextDepth: req.current_depth,
          content: '',
          tokens: 0,
          truncated: false,
          rowCount: 0,
          reason: 'Depth cap reached',
        };
      }
      return {
        allowed: true,
        nextDepth: 1,
        content: 'export function add(a: number, b: number): number { return a + b; }',
        tokens: 24,
        truncated: false,
        rowCount: 1,
        reason: null,
      };
    }),
    upsertEpisodicNote: vi.fn(async (note: FactoryEpisodicNoteInput) => {
      const now = Date.now();
      const created: FactoryEpisodicNote = {
        id: note.id ?? `epi:${store.episodicNotes.length + 1}`,
        projectId: note.projectId,
        kind: note.kind,
        summary: note.summary,
        importance: note.importance ?? 5,
        createdAt: now,
        lastUsedAt: now,
      };
      store.episodicNotes.push(created);
      return created;
    }),
    searchEpisodicNotes: vi.fn(async (params) =>
      store.episodicNotes
        .filter((n) => n.projectId === params.projectId)
        .slice(0, params.limit ?? 3)
        .map((note) => ({ note, score: 1 })),
    ),
    touchEpisodicNotes: vi.fn(async () => ({ updatedCount: 0 })),
  };
}

describe('factory-protocol parsers & DAG validator', () => {
  it('parses PRD JSON from fenced markdown and rejects missing required arrays', () => {
    const ok = parsePrdArtifact(
      'Here is the PRD:\n```json\n{"goals":["Add math"],"userStories":["As user"],"acceptanceCriteria":["add(1,2)===3"],"constraints":["Pure TS"]}\n```',
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.goals).toEqual(['Add math']);
      expect(ok.value.constraints).toEqual(['Pure TS']);
    }

    const bad = parsePrdArtifact('{"goals":[]}');
    expect(bad.ok).toBe(false);
  });

  it('topologically sorts valid Blueprint DAGs and rejects dependency cycles', () => {
    const parsed = parseBlueprintDag(
      JSON.stringify({
        files: [
          {
            path: 'src/index.ts',
            language: 'typescript',
            purpose: 'Entrypoint',
            dependencies: ['src/math.ts'],
          },
          {
            path: 'src/math.ts',
            language: 'typescript',
            purpose: 'Core math',
            dependencies: [],
          },
        ],
        interfaces: ['add(a: number, b: number): number'],
        verificationCommand: 'vitest run',
        decisions: ['Use pure ESM exports'],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const sorted = validateAndSortBlueprintDag(parsed.value);
    expect(sorted.ok).toBe(true);
    expect(sorted.dag?.files.map((f) => f.path)).toEqual(['src/math.ts', 'src/index.ts']);

    const cyclic: FactoryBlueprintDag = {
      files: [
        { path: 'a.ts', language: 'typescript', purpose: 'A', dependencies: ['b.ts'] },
        { path: 'b.ts', language: 'typescript', purpose: 'B', dependencies: ['a.ts'] },
      ],
      interfaces: [],
      verificationCommand: 'npm test',
      decisions: [],
    };
    const cycleCheck = validateAndSortBlueprintDag(cyclic);
    expect(cycleCheck.ok).toBe(false);
    expect(cycleCheck.cyclePaths).toEqual(['a.ts', 'b.ts']);
  });

  it('normalizes legacy pure src/pages/* blueprints to App Router and repairs cyclic DAGs deterministically', () => {
    const parsed = parseBlueprintDag(
      JSON.stringify({
        files: [
          {
            path: 'src/lib/types.ts',
            language: 'typescript',
            purpose: 'Shared domain types',
            dependencies: ['src/lib/data.ts', 'src/pages/index.tsx'],
          },
          {
            path: 'src/lib/data.ts',
            language: 'typescript',
            purpose: 'Menu dataset',
            dependencies: ['src/lib/types.ts'],
          },
          {
            path: 'src/components/ui/MenuItemCard.tsx',
            language: 'tsx',
            purpose: 'Menu card',
            dependencies: ['src/lib/types.ts', 'src/components/layout/Header.tsx'],
          },
          {
            path: 'src/components/layout/Header.tsx',
            language: 'tsx',
            purpose: 'Site header',
            dependencies: ['src/pages/index.tsx'],
          },
          {
            path: 'src/pages/index.tsx',
            language: 'tsx',
            purpose: 'Home page',
            dependencies: ['src/components/layout/Header.tsx', 'src/components/ui/MenuItemCard.tsx', 'src/lib/data.ts'],
          },
          {
            path: 'src/pages/menu.tsx',
            language: 'tsx',
            purpose: 'Menu page',
            dependencies: ['src/pages/menu.tsx', 'src/components/ui/MenuItemCard.tsx'],
          },
          {
            path: 'src/pages/shop-details.tsx',
            language: 'tsx',
            purpose: 'Shop details page',
            dependencies: ['src/components/layout/Header.tsx'],
          },
        ],
        interfaces: [],
        verificationCommand: 'npx tsc --noEmit',
        decisions: [],
      }),
    );

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // Pure src/pages/* routes are remapped to App Router src/app/*
    const paths = parsed.value.files.map((f) => f.path);
    expect(paths).not.toContain('src/pages/index.tsx');
    expect(paths).not.toContain('src/pages/menu.tsx');
    expect(paths).not.toContain('src/pages/shop-details.tsx');
    expect(paths).toContain('src/app/page.tsx');
    expect(paths).toContain('src/app/menu/page.tsx');
    expect(paths).toContain('src/app/shop-details/page.tsx');

    // Initial validation detects the cycle
    const initialCheck = validateAndSortBlueprintDag(parsed.value);
    expect(initialCheck.ok).toBe(false);
    expect(describeBlueprintDagCycleEdges(parsed.value, initialCheck.cyclePaths)).toContain('->');

    // Deterministic cycle repair produces a strictly acyclic, topologically sorted DAG
    const repaired = repairCyclicBlueprintDag(parsed.value);
    expect(repaired.removedEdges.length).toBeGreaterThan(0);

    const recheck = validateAndSortBlueprintDag(repaired.dag);
    expect(recheck.ok).toBe(true);
    const sortedPaths = recheck.dag!.files.map((f) => f.path);
    // Leaf types & data must come before UI components and pages
    expect(sortedPaths.indexOf('src/lib/types.ts')).toBeLessThan(sortedPaths.indexOf('src/lib/data.ts'));
    expect(sortedPaths.indexOf('src/lib/data.ts')).toBeLessThan(sortedPaths.indexOf('src/app/page.tsx'));
    expect(sortedPaths.indexOf('src/components/ui/MenuItemCard.tsx')).toBeLessThan(
      sortedPaths.indexOf('src/app/page.tsx'),
    );
  });

  it('parses Coding responses for fenced code and Depth-1 inspect_ast only when allowed', () => {
    const rlmJson = JSON.stringify({
      action: 'inspect_ast',
      query: { kind: 'read_file_slice', file_path: 'src/math.ts', start_line: 1, end_line: 20 },
    });
    const allowed = parseCodingResponse(rlmJson, true);
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.value.kind).toBe('inspect_ast');
    }

    const disallowed = parseCodingResponse(rlmJson, false);
    expect(disallowed.ok).toBe(true);
    if (disallowed.ok) {
      expect(disallowed.value.kind).toBe('code');
    }

    const qaPatch = parseQaActionResponse(
      JSON.stringify({
        action: 'patch_file',
        path: 'src/math.ts',
        search: 'return a - b;',
        replace: 'return a + b;',
        bugLesson: 'Use addition in add()',
      }),
    );
    expect(qaPatch.ok).toBe(true);
    if (qaPatch.ok) {
      expect(qaPatch.value.action).toBe('patch_file');
    }
  });

  it('unwraps write_file JSON envelopes in parseCodingResponse without corrupting real JSON or TS files', () => {
    const tsxSource = `import React from 'react';\n\nexport default function ContactPage() {\n  return <div>Hello</div>;\n}\n`;
    const envelopeJson = JSON.stringify({
      path: 'src/app/contact/page.tsx',
      language: 'react/nextjs/typescript/tailwind css',
      content: tsxSource,
    });

    // 1. Bare JSON envelope
    const bare = parseCodingResponse(envelopeJson, true, true);
    expect(bare.ok).toBe(true);
    if (bare.ok && bare.value.kind === 'code') {
      expect(bare.value.content).toBe(tsxSource);
    }

    // 2. Fenced ```json envelope
    const fencedJson = parseCodingResponse(`\`\`\`json\n${envelopeJson}\n\`\`\``, false, false);
    expect(fencedJson.ok).toBe(true);
    if (fencedJson.ok && fencedJson.value.kind === 'code') {
      expect(fencedJson.value.content).toBe(tsxSource);
    }

    // 3. Fenced ```tsx envelope with action: "write_file"
    const actionEnvelope = JSON.stringify({
      action: 'write_file',
      path: 'src/app/contact/page.tsx',
      language: 'tsx',
      content: `\`\`\`tsx\n${tsxSource}\`\`\``,
    });
    const fencedAction = parseCodingResponse(`\`\`\`tsx\n${actionEnvelope}\n\`\`\``, false, false);
    expect(fencedAction.ok).toBe(true);
    if (fencedAction.ok && fencedAction.value.kind === 'code') {
      expect(fencedAction.value.content).toBe(tsxSource);
    }

    // 4. Envelope preceded by prose
    const proseWrapped = parseCodingResponse(`Here is the file:\n${envelopeJson}`, false, false);
    expect(proseWrapped.ok).toBe(true);
    if (proseWrapped.ok && proseWrapped.value.kind === 'code') {
      expect(proseWrapped.value.content).toBe(tsxSource);
    }

    // 5. Legitimate JSON file (e.g. package.json / data JSON) must NOT be unwrapped
    const pkgJson = JSON.stringify({ name: 'demo', version: '1.0.0', content: 'not-a-file' }, null, 2);
    expect(unwrapJsonFileEnvelope(pkgJson, true)).toBeNull();
    const parsedPkg = parseCodingResponse(`\`\`\`json\n${pkgJson}\n\`\`\``, false, false);
    expect(parsedPkg.ok).toBe(true);
    if (parsedPkg.ok && parsedPkg.value.kind === 'code') {
      expect(parsedPkg.value.content.trim()).toBe(pkgJson);
    }

    // 6. Legitimate TS file containing an inline object literal with path & content must NOT be unwrapped
    const tsWithLiteral = `export const sample = { "path": "a.tsx", "content": "hello" };\n`;
    const parsedTs = parseCodingResponse(tsWithLiteral, false, false);
    expect(parsedTs.ok).toBe(true);
    if (parsedTs.ok && parsedTs.value.kind === 'code') {
      expect(parsedTs.value.content).toBe(tsWithLiteral);
    }

    // 7. parseQaActionResponse infers write_file when action is omitted
    const inferredQaWrite = parseQaActionResponse(envelopeJson);
    expect(inferredQaWrite.ok).toBe(true);
    if (inferredQaWrite.ok && inferredQaWrite.value.action === 'write_file') {
      expect(inferredQaWrite.value.path).toBe('src/app/contact/page.tsx');
      expect(inferredQaWrite.value.content).toBe(tsxSource);
    }
  });
});

describe('FactoryOrchestratorService state machine', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function setupOrchestrator(params: {
    project: FactoryProject;
    responses: readonly (string | (() => Promise<string>))[];
    verifyFn: (req?: { readonly command?: string }) => Promise<FactoryVerificationResult>;
  }) {
    const store: InMemoryStore = {
      projects: new Map([[params.project.id, params.project]]),
      checkpoints: [],
      artifacts: [],
      files: new Map(),
      metrics: [],
      episodicNotes: [],
    };

    let callIdx = 0;
    const llmRequests: OpenAiChatCompletionRequest[] = [];
    const llmAdapter: FactoryLlmAdapter = {
      ensureModelReady: vi.fn(async () => undefined),
      complete: vi.fn(async (req, opts) => {
        llmRequests.push(req);
        const entry = params.responses[callIdx++];
        if (!entry) {
          throw new Error(`Unexpected LLM call #${callIdx}`);
        }
        const text = typeof entry === 'function' ? await entry() : entry;
        opts?.onChunk?.(text);
        return makeCompletion(text, Math.min(FACTORY_MAX_ACTIVE_INPUT_TOKENS, 450), 100);
      }),
      flushConversation: vi.fn(async () => undefined),
    };

    const persistence = createInMemoryPersistence(store);
    const harness = createMockHarness(store);
    const computeRouter: Partial<FactoryComputeRouter> = {
      verifyProject: vi.fn(params.verifyFn),
    };
    const sandboxBridge: Partial<SandboxBridgeService> = {
      health: signal(null),
    };

    TestBed.configureTestingModule({
      providers: [
        FactoryOrchestratorService,
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: FactoryPersistenceService, useValue: persistence },
        { provide: FactoryHarnessService, useValue: harness },
        { provide: FactoryComputeRouter, useValue: computeRouter },
        { provide: SandboxBridgeService, useValue: sandboxBridge },
        { provide: LiteRtLmEngineService, useValue: {} },
        { provide: FACTORY_LLM_ADAPTER, useValue: llmAdapter },
      ],
    });

    const orchestrator = TestBed.inject(FactoryOrchestratorService);
    const events: FactoryOrchestratorEvent[] = [];
    orchestrator.events$.subscribe((e) => events.push(e));

    return { orchestrator, store, llmAdapter, llmRequests, harness, computeRouter, events };
  }

  const PRD_JSON = JSON.stringify({
    goals: ['Implement add helper'],
    userStories: ['As a dev I can add two numbers'],
    acceptanceCriteria: ['add(2, 3) returns 5'],
    constraints: ['Zero external runtime dependencies'],
  });

  const BLUEPRINT_JSON = JSON.stringify({
    files: [
      {
        path: 'src/math.ts',
        language: 'typescript',
        purpose: 'Export add(a, b)',
        dependencies: [],
        exports: ['add'],
      },
      {
        path: 'src/index.ts',
        language: 'typescript',
        purpose: 'Re-export add and run demo',
        dependencies: ['src/math.ts'],
      },
    ],
    interfaces: ['export function add(a: number, b: number): number'],
    verificationCommand: 'vitest run',
    decisions: ['Keep math functions pure and synchronous'],
  });

  it('runs Phases 1 -> 2 -> Plan Gate -> 3 -> 4 (verified) -> 5 (completed) with <= 5600 input tokens', async () => {
    const project = makeProject();
    const { orchestrator, store, llmAdapter } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        BLUEPRINT_JSON,
        '```ts\nexport function add(a: number, b: number): number {\n  return a + b;\n}\n```',
        '```ts\nimport { add } from "./math";\nexport const demo = add(2, 3);\n```',
        '# Math Lib\n\nRun `vitest run` to verify.',
      ],
      verifyFn: async () => ({
        tier: 'tier2_sandbox',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: '1 passed',
        stderr: '',
        durationMs: 80,
        syntaxErrorFiles: [],
      }),
    });

    // Phase 1 & 2 pause cleanly at Plan Gate
    const waiting = await orchestrator.startProject(project.id);
    expect(waiting.status).toBe('waiting_plan');
    expect(waiting.currentPhase).toBe('plan_gate');
    expect(store.episodicNotes.some((n) => n.kind === 'decision')).toBe(true);
    expect(store.episodicNotes.some((n) => n.kind === 'constraint')).toBe(true);

    // Approve plan -> Phases 3, 4, 5 (non-TDD baseline)
    const completed = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: false });
    expect(completed.status).toBe('completed');
    expect(completed.currentPhase).toBe('completed');

    const files = Array.from(store.files.values());
    expect(files.map((f) => f.path).sort()).toEqual([
      '.buddhi/001-math-lib/architecture.md',
      '.buddhi/001-math-lib/docs.md',
      '.buddhi/001-math-lib/prd.md',
      '.buddhi/001-math-lib/qa-report.md',
      'README.md',
      'src/index.ts',
      'src/math.ts',
    ]);
    expect(files.every((f) => f.verified)).toBe(true);
    expect(store.metrics.length).toBe(5);
    expect(store.metrics.every((m) => m.inputTokens <= FACTORY_MAX_ACTIVE_INPUT_TOKENS)).toBe(true);
    expect(store.metrics.every((m) => m.rlmDepth === 0)).toBe(true);
    expect(llmAdapter.flushConversation).toHaveBeenCalled();
  });

  it('supports bounded Depth-1 RLM inspection in standard preset and never exceeds depth 1', async () => {
    const project = makeProject({ preset: 'standard' });
    const { orchestrator, store, harness } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        BLUEPRINT_JSON,
        // File 0 (leaf): depth 0
        '```ts\nexport function add(a: number, b: number): number { return a + b; }\n```',
        // File 1 (dependent): Exchange 1 = inspect_ast (depth 0 -> 1)
        JSON.stringify({
          action: 'inspect_ast',
          query: { kind: 'read_file_slice', file_path: 'src/math.ts', start_line: 1, end_line: 10 },
        }),
        // File 1: Exchange 2 = final code
        '```ts\nimport { add } from "./math";\nexport const sum = add(1, 2);\n```',
        '# Math Lib\n',
      ],
      verifyFn: async () => ({
        tier: 'tier2_sandbox',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: 'ok',
        stderr: '',
        durationMs: 25,
        syntaxErrorFiles: [],
      }),
    });

    await orchestrator.startProject(project.id);
    const done = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: false });

    expect(done.status).toBe('completed');
    expect(harness.executeRlmQuery).toHaveBeenCalledTimes(1);
    expect(Math.max(...store.metrics.map((m) => m.rlmDepth))).toBe(1);
    expect(store.metrics.every((m) => m.rlmDepth <= 1)).toBe(true);
  });

  it('resumes cleanly mid-Phase 3 from exact file index checkpoint after crash/abort', async () => {
    const project = makeProject();
    let fileCallCount = 0;

    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        BLUEPRINT_JSON,
        // File 0 succeeds and checkpoints nextFileIndex = 1
        '```ts\nexport function add(a: number, b: number): number { return a + b; }\n```',
        // File 1 simulates sudden abort/crash
        async () => {
          fileCallCount++;
          throw new DOMException('Simulated tab reload / abort', 'AbortError');
        },
        // Resume picks up directly at File 1 (no re-run of File 0!)
        async () => {
          fileCallCount++;
          return '```ts\nimport { add } from "./math";\nexport const ok = add(3, 4);\n```';
        },
        '# Math Lib\n',
      ],
      verifyFn: async () => ({
        tier: 'tier2_sandbox',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: 'ok',
        stderr: '',
        durationMs: 20,
        syntaxErrorFiles: [],
      }),
    });

    await orchestrator.startProject(project.id);
    const paused = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: false });
    expect(paused.status).toBe('paused');
    expect(paused.currentPhase).toBe('coding');
    expect(store.files.has('proj-1:src/math.ts')).toBe(true);
    expect(store.files.has('proj-1:src/index.ts')).toBe(false);

    // Resume from checkpoint -> only File 1 + Docs execute
    const resumed = await orchestrator.resumeProject(project.id, { tddEnabled: false });
    expect(resumed.status).toBe('completed');
    expect(fileCallCount).toBe(2);
    expect(store.files.has('proj-1:src/index.ts')).toBe(true);
    expect(store.files.has('proj-1:README.md')).toBe(true);
  });

  it('self-heals failing task via FuzzyReplaceEngine and records inline bug_lesson note before next task', async () => {
    const project = makeProject();
    let verifyCount = 0;

    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        BLUEPRINT_JSON,
        // Task 1: src/math.ts (buggy)
        '```ts\nexport function add(a: number, b: number): number {\n  return a - b;\n}\n```',
        // Task 1 self-check fails -> Developer patches `return a - b;` -> `return a + b;`
        JSON.stringify({
          action: 'patch_file',
          path: 'src/math.ts',
          search: '  return a - b;',
          replace: '  return a + b;',
          bugLesson: 'Ensure add() sums arguments instead of subtracting.',
        }),
        // Task 2 starts only AFTER Task 1 passes Dev self-check + QA
        '```ts\nimport { add } from "./math";\nexport const demo = add(2, 3);\n```',
        '# Math Lib\n',
      ],
      verifyFn: async () => {
        verifyCount++;
        if (verifyCount === 1) {
          return {
            tier: 'tier2_sandbox',
            status: 'failed',
            verified: false,
            exitCode: 1,
            stdout: '',
            stderr: 'AssertionError in src/math.ts:2 expected 5 got -1',
            durationMs: 50,
            syntaxErrorFiles: [],
            digest: {
              digest: 'AssertionError in src/math.ts:2 expected 5 got -1',
              tokens: 15,
              file_pointers: ['src/math.ts:2'],
              error_line_count: 1,
              truncated: false,
            },
          };
        }
        return {
          tier: 'tier2_sandbox',
          status: 'verified',
          verified: true,
          exitCode: 0,
          stdout: '1 passed',
          stderr: '',
          durationMs: 40,
          syntaxErrorFiles: [],
        };
      },
    });

    await orchestrator.startProject(project.id);
    const done = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: false });
    expect(done.status).toBe('completed');
    // Task 1: fail (1) -> self-check pass (2) -> QA pass (3); Task 2: self-check pass (4) -> QA pass (5)
    expect(verifyCount).toBe(5);
    expect(store.files.get('proj-1:src/math.ts')?.content).toContain('return a + b;');
    expect(store.episodicNotes.some((n) => n.kind === 'bug_lesson')).toBe(true);
  });

  it('pauses at Dev self-check after 2 retries without marking task ready for QA, then recovers via sendQaFailureToDeveloper()', async () => {
    const project = makeProject();
    let verifyCount = 0;
    let shouldPass = false;

    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        BLUEPRINT_JSON,
        // Task 1 initial code (broken)
        '```ts\nexport function add(a: number, b: number): number {\n  return 0;\n}\n```',
        // 2 Dev self-fix retries that still fail
        JSON.stringify({
          action: 'patch_file',
          path: 'src/math.ts',
          search: '  return 0;',
          replace: '  return 1;',
        }),
        JSON.stringify({
          action: 'patch_file',
          path: 'src/math.ts',
          search: '  return 1;',
          replace: '  return 2;',
        }),
        // After sendQaFailureToDeveloper(): Developer runs fix FIRST, then self-check & QA pass
        JSON.stringify({
          action: 'patch_file',
          path: 'src/math.ts',
          search: '  return 2;',
          replace: '  return a + b;',
        }),
        // Task 2 starts only after Task 1 is done
        '```ts\nimport { add } from "./math";\nexport const demo = add(2, 3);\n```',
        '# Math Lib\n',
      ],
      verifyFn: async () => {
        verifyCount++;
        if (!shouldPass) {
          return {
            tier: 'tier2_sandbox',
            status: 'failed',
            verified: false,
            exitCode: 1,
            stdout: '',
            stderr: 'Test failed in src/math.ts:2',
            durationMs: 30,
            syntaxErrorFiles: [],
            digest: {
              digest: 'Test failed in src/math.ts:2',
              tokens: 10,
              file_pointers: ['src/math.ts:2'],
              error_line_count: 1,
              truncated: false,
            },
          };
        }
        return {
          tier: 'tier2_sandbox',
          status: 'verified',
          verified: true,
          exitCode: 0,
          stdout: 'ok',
          stderr: '',
          durationMs: 20,
          syntaxErrorFiles: [],
        };
      },
    });

    await orchestrator.startProject(project.id);
    const paused = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: false });
    expect(paused.status).toBe('paused');
    expect(paused.currentPhase).toBe('coding');
    expect(orchestrator.pausedStage()).toBe('dev_self_check');
    // 1 initial Dev self-check + 2 post-fix Dev self-checks = 3 verify invocations
    expect(verifyCount).toBe(3);
    expect(orchestrator.qaReport()?.haltedReason).toContain('2');
    // Task 2 must NOT have started while Task 1 is blocked
    expect(store.files.has('proj-1:src/index.ts')).toBe(false);

    // User clicks "Send to developer to fix" -> resets retries & runs Dev fix FIRST
    shouldPass = true;
    const completed = await orchestrator.sendQaFailureToDeveloper(
      project.id,
      'Return a + b in src/math.ts',
      { tddEnabled: false },
    );
    expect(completed.status).toBe('completed');
    expect(store.files.get('proj-1:src/math.ts')?.content).toContain('return a + b;');
    expect(store.files.has('proj-1:src/index.ts')).toBe(true);
    expect(store.files.has('proj-1:README.md')).toBe(true);
  });

  it('proceeds to Phase 5 on Tier 1 offline ast_only with verified=false', async () => {
    const project = makeProject({ computeMode: 'offline' });
    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        BLUEPRINT_JSON,
        '```ts\nexport function add(a: number, b: number): number { return a + b; }\n```',
        '```ts\nimport { add } from "./math";\nexport const demo = add(2, 3);\n```',
        '# Math Lib\n',
      ],
      verifyFn: async () => ({
        tier: 'tier1_ast',
        status: 'ast_only',
        verified: false,
        exitCode: null,
        stdout: 'AST syntax check passed',
        stderr: '',
        durationMs: 12,
        syntaxErrorFiles: [],
        fallbackReason: 'Offline mode',
      }),
    });

    await orchestrator.startProject(project.id);
    const done = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: false });
    expect(done.status).toBe('completed');
    expect(orchestrator.qaReport()?.status).toBe('ast_only');
    expect(store.files.get('proj-1:src/math.ts')?.astStatus).toBe('valid');
    expect(store.files.get('proj-1:src/math.ts')?.verified).toBe(false);
  });

  it('runs QA-in-the-loop TDD (Plan Gate -> tdd_specs -> coding -> verification -> completed)', async () => {
    const project = makeProject();
    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        BLUEPRINT_JSON,
        // Phase 2.8: QA writes failing TDD specs first
        '```ts\nimport { describe, expect, it } from "vitest";\nimport { add } from "./math";\ndescribe("add", () => { it("adds", () => { expect(add(2, 3)).toBe(5); }); });\n```',
        '```ts\nimport { describe, expect, it } from "vitest";\nimport { demo } from "./index";\ndescribe("demo", () => { it("is 5", () => { expect(demo).toBe(5); }); });\n```',
        // Phase 3: Engineer implements modules to pass QA specs
        '```ts\nexport function add(a: number, b: number): number { return a + b; }\n```',
        '```ts\nimport { add } from "./math";\nexport const demo = add(2, 3);\n```',
        // Phase 5: Docs
        '# Math Lib (TDD Verified)\n',
      ],
      verifyFn: async () => ({
        tier: 'webcontainer',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: '2 passed',
        stderr: '',
        durationMs: 40,
        syntaxErrorFiles: [],
      }),
    });

    const waiting = await orchestrator.startProject(project.id);
    expect(waiting.currentPhase).toBe('plan_gate');

    const completed = await orchestrator.approvePlan(project.id);
    expect(completed.status).toBe('completed');
    expect(completed.currentPhase).toBe('completed');
    expect(store.files.has('proj-1:src/math.test.ts')).toBe(true);
    expect(store.files.has('proj-1:src/index.test.ts')).toBe(true);
    expect(store.metrics.some((m) => m.phase === 'tdd_specs' && m.role === 'qa_engineer')).toBe(true);
    expect(store.metrics.every((m) => m.inputTokens <= 5600)).toBe(true);
  });

  it('supports Plan Gate revisePlan() re-running Architect with feedback', async () => {
    const project = makeProject();
    const revisedBlueprint = JSON.stringify({
      files: [
        {
          path: 'src/math.ts',
          language: 'typescript',
          purpose: 'Export add and multiply',
          dependencies: [],
        },
      ],
      interfaces: ['add', 'multiply'],
      verificationCommand: 'vitest run',
      decisions: ['Added multiply per user feedback'],
    });

    const { orchestrator } = setupOrchestrator({
      project,
      responses: [PRD_JSON, BLUEPRINT_JSON, revisedBlueprint],
      verifyFn: async () => ({
        tier: 'tier1_ast',
        status: 'ast_only',
        verified: false,
        exitCode: null,
        stdout: '',
        stderr: '',
        durationMs: 10,
        syntaxErrorFiles: [],
      }),
    });

    await orchestrator.startProject(project.id);
    expect(orchestrator.blueprint()?.files.length).toBe(2);

    const revised = await orchestrator.revisePlan(project.id, 'Combine into one file with multiply');
    expect(revised.status).toBe('waiting_plan');
    expect(orchestrator.blueprint()?.files.length).toBe(1);
    expect(orchestrator.blueprint()?.decisions).toContain('Added multiply per user feedback');
  });

  it('skips TDD authoring for type-only files (src/lib/types.ts) and delivers cleanly', async () => {
    const project = makeProject({ id: 'proj-coffee-types', title: 'Simply Coffee' });
    const typesBlueprint = JSON.stringify({
      files: [
        {
          path: 'src/lib/types.ts',
          language: 'typescript',
          purpose: 'MenuItem and ContactInfo interfaces',
          dependencies: [],
        },
      ],
      interfaces: ['MenuItem', 'ContactInfo'],
      verificationCommand: 'npx tsc --noEmit',
      decisions: ['Keep shared interfaces in src/lib/types.ts'],
    });

    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        typesBlueprint,
        // Notice: NO QA TDD spec response is consumed for src/lib/types.ts!
        '```typescript\nexport interface MenuItem { id: string; name: string; price: number; }\nexport interface ContactInfo { name: string; email: string; }\n```',
        '```markdown\n# Simply Coffee\nMinimalistic coffee shop website.\n```',
      ],
      verifyFn: async () => ({
        tier: 'webcontainer',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: 'OK',
        stderr: '',
        durationMs: 12,
        syntaxErrorFiles: [],
      }),
    });

    const completed = await orchestrator.startProject(project.id, {
      autoApprovePlanGate: true,
      tddEnabled: true,
    });

    expect(completed.status).toBe('completed');
    expect(store.files.has(`${project.id}:src/lib/types.ts`)).toBe(true);
    expect(store.files.has(`${project.id}:src/lib/types.test.ts`)).toBe(false);
  });

  it('discards malformed QA TDD spec after failed syntax repair so it does not block Dev Self-Check', async () => {
    const project = makeProject({ id: 'proj-bad-tdd', title: 'Simply Coffee' });
    const menuBlueprint = JSON.stringify({
      files: [
        {
          path: 'src/lib/menu.ts',
          language: 'typescript',
          purpose: 'Export coffee menu items',
          dependencies: [],
        },
      ],
      interfaces: ['MENU_ITEMS'],
      verificationCommand: 'npx tsc --noEmit',
      decisions: ['Pure data module'],
    });

    const { orchestrator, store, harness, events } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        menuBlueprint,
        // QA TDD spec turn -> syntactically invalid
        '```typescript\nimport { Menu Item } from "./menu";\n```',
        // QA syntax repair turn -> still syntactically invalid
        '```typescript\nimport { Menu Item } from "./menu";\n```',
        // Engineer coding turn -> valid src/lib/menu.ts
        '```typescript\nexport const MENU_ITEMS = [{ id: "1", name: "Espresso", price: 3.5 }];\n```',
        // Documentation turn
        '```markdown\n# Simply Coffee\nDone.\n```',
      ],
      verifyFn: async () => ({
        tier: 'webcontainer',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: 'OK',
        stderr: '',
        durationMs: 12,
        syntaxErrorFiles: [],
      }),
    });

    // Make AST indexer flag `Menu Item` space-in-identifier as a syntax error
    (harness.indexFileAst as ReturnType<typeof vi.fn>).mockImplementation(
      async (_projectId: string, file: Pick<FactoryFileRecord, 'path' | 'content'>) => {
        const broken = file.content.includes('Menu Item');
        return {
          projectId: project.id,
          filesIndexed: 1,
          symbolCount: broken ? 0 : 1,
          edgeCount: 0,
          syntaxErrorFiles: broken ? [file.path] : [],
          syntaxErrors: broken
            ? [{ filePath: file.path, line: 1, column: 10, snippet: 'import { Menu Item }' }]
            : [],
          durationMs: 2,
        };
      },
    );

    const completed = await orchestrator.startProject(project.id, {
      autoApprovePlanGate: true,
      tddEnabled: true,
    });

    expect(completed.status).toBe('completed');
    // Broken TDD spec was deleted from persistence and never blocked Dev Self-Check
    expect(store.files.has(`${project.id}:src/lib/menu.test.ts`)).toBe(false);
    expect(store.files.has(`${project.id}:src/lib/menu.ts`)).toBe(true);
    expect(
      events.some(
        (e) =>
          e.kind === 'guardrail_nudge' &&
          e.message.includes('Discarded malformed QA TDD spec src/lib/menu.test.ts'),
      ),
    ).toBe(true);
  });

  it('closes active phase trace when pipeline pauses at waiting_plan or dev_self_check', async () => {
    const project = makeProject({ id: 'proj-trace-close', title: 'Trace Pause Test' });
    const singleFileBlueprint = JSON.stringify({
      files: [
        {
          path: 'src/lib/types.ts',
          language: 'typescript',
          purpose: 'Shared types',
          dependencies: [],
        },
      ],
      interfaces: ['Item'],
      verificationCommand: 'npx tsc --noEmit',
      decisions: ['Single file'],
    });

    const { orchestrator } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        singleFileBlueprint,
        // Engineer coding turn
        '```typescript\nexport interface Item { id: string; }\n```',
        // Dev fix turns (all return unparseable / non-mutating output so fix loop pauses)
        'not valid json',
        'not valid json',
        'not valid json',
        'not valid json',
        'not valid json',
        'not valid json',
        'not valid json',
        'not valid json',
        'not valid json',
        'not valid json',
        'not valid json',
        'not valid json',
      ],
      verifyFn: async () => ({
        tier: 'webcontainer',
        status: 'failed',
        verified: false,
        exitCode: 1,
        stdout: '',
        stderr: 'TS2304: Cannot find name Foo',
        durationMs: 10,
        syntaxErrorFiles: [],
      }),
    });

    const traceStore = TestBed.inject(FactoryTraceStoreService);

    // 1. Pausing at waiting_plan closes the plan_gate trace
    const waiting = await orchestrator.startProject(project.id, {
      autoApprovePlanGate: false,
      tddEnabled: false,
    });
    expect(waiting.status).toBe('waiting_plan');
    const tracesAfterPlan = traceStore.tracesForProject(project.id);
    expect(tracesAfterPlan.length).toBeGreaterThan(0);
    expect(tracesAfterPlan.every((t) => t.status !== 'running')).toBe(true);

    // 2. Approving plan and failing dev_self_check closes the Coding · Engineer trace
    const paused = await orchestrator.approvePlan(project.id, undefined, {
      tddEnabled: false,
    });
    expect(paused.status).toBe('paused');
    const tracesAfterPause = traceStore.tracesForProject(project.id);
    const codingTraces = tracesAfterPause.filter((t) => t.phase === 'coding');
    expect(codingTraces.length).toBeGreaterThan(0);
    expect(codingTraces.every((t) => t.status !== 'running')).toBe(true);
    expect(codingTraces.every((t) => typeof t.durationMs === 'number')).toBe(true);
  });

  it('discards syntactically valid QA TDD specs with impossible runtime type assertions and prunes stale broken test files on resume', async () => {
    const project = makeProject({ id: 'proj-semantic-tdd' });
    const singleFileBlueprint = JSON.stringify({
      files: [
        {
          path: 'src/lib/menu.ts',
          language: 'typescript',
          purpose: 'Menu helpers',
          dependencies: [],
        },
      ],
      interfaces: ['getMenu'],
      verificationCommand: 'npx tsc --noEmit',
      decisions: ['Single file'],
    });

    const verifiedFileLists: string[][] = [];
    let storeRef: { files: Map<string, { path: string; content: string }> } | null = null;
    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        singleFileBlueprint,
        // QA TDD spec: syntactically valid JS, but asserts typeof on TypeScript interface!
        '```typescript\nconst { ContactInfo } = require("./types");\nexpect(typeof ContactInfo).toBe("interface");\n```',
        // QA repair turn: still returns impossible runtime type assertion -> must be discarded
        '```typescript\nconst { ContactInfo } = require("./types");\nexpect(typeof ContactInfo).toBe("interface");\n```',
        // Engineer coding turn
        '```typescript\nexport function getMenu() { return ["Espresso"]; }\n```',
        // Documentation
        '# Simply Coffee\n',
      ],
      verifyFn: async () => {
        verifiedFileLists.push(
          Array.from(storeRef?.files.values() ?? []).map((f) => f.path),
        );
        return {
          tier: 'webcontainer',
          status: 'verified',
          verified: true,
          exitCode: 0,
          stdout: 'ok',
          stderr: '',
          durationMs: 10,
          syntaxErrorFiles: [],
        };
      },
    });
    storeRef = store;

    // Seed a stale syntax_error test file left over from an earlier paused run
    store.files.set('proj-semantic-tdd:src/lib/types.test.ts', {
      id: 'file:proj-semantic-tdd:src/lib/types.test.ts',
      projectId: project.id,
      path: 'src/lib/types.test.ts',
      language: 'typescript',
      content: 'import { Menu Item } from "./types";',
      astStatus: 'syntax_error',
      verified: false,
      updatedAt: Date.now(),
    });

    await orchestrator.startProject(project.id, { autoApprovePlanGate: false });
    const done = await orchestrator.approvePlan(project.id);

    expect(done.status).toBe('completed');
    // Stale broken types.test.ts was pruned on pipeline entry
    expect(store.files.has('proj-semantic-tdd:src/lib/types.test.ts')).toBe(false);
    // Semantically impossible menu.test.ts was discarded after repair failed
    expect(store.files.has('proj-semantic-tdd:src/lib/menu.test.ts')).toBe(false);
    // Neither broken test file ever reached verification
    expect(verifiedFileLists.every((paths) => !paths.includes('src/lib/types.test.ts'))).toBe(true);
    expect(verifiedFileLists.every((paths) => !paths.includes('src/lib/menu.test.ts'))).toBe(true);
  });

  it('re-evaluates supportsConstrainedTools() on inner fix-loop retries so step 1+ gets explicit JSON SOP instructions', async () => {
    const project = makeProject({ id: 'proj-constrained-recheck' });
    const singleFileBlueprint = JSON.stringify({
      files: [
        {
          path: 'src/lib/menu.ts',
          language: 'typescript',
          purpose: 'Menu helpers',
          dependencies: [],
        },
      ],
      interfaces: ['getMenu'],
      verificationCommand: 'npx tsc --noEmit',
      decisions: ['Single file'],
    });

    const promptsSeen: string[] = [];
    let constrainedSupported = true;
    let verifyCount = 0;
    let storeRef2: { files: Map<string, { path: string; content: string }> } | null = null;

    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        singleFileBlueprint,
        // Engineer coding turn (buggy)
        '```typescript\nexport function getMenu() { return []; }\n```',
        // Fix step 0: constrained mode fails & flips supportsConstrainedTools() -> false, returns unparseable prose
        'I will fix the menu file.',
        // Fix step 1: now unconstrained -> receives JSON SOP and returns valid patch
        '{"action":"write_file","path":"src/lib/menu.ts","language":"typescript","content":"export function getMenu() { return [\\"Latte\\"]; }"}',
        // Docs
        '# Simply Coffee\n',
      ],
      verifyFn: async () => {
        verifyCount++;
        const menu = Array.from(storeRef2?.files.values() ?? []).find(
          (f) => f.path === 'src/lib/menu.ts',
        );
        const fixed = Boolean(menu?.content.includes('Latte'));
        return {
          tier: 'webcontainer',
          status: fixed ? 'verified' : 'failed',
          verified: fixed,
          exitCode: fixed ? 0 : 1,
          stdout: fixed ? 'ok' : '',
          stderr: fixed ? '' : 'Expected Latte',
          durationMs: 10,
          syntaxErrorFiles: [],
        };
      },
    });
    storeRef2 = store;

    // Override liteRt & capture packed prompts for fix turns
    const fakeLiteRt = {
      supportsConstrainedTools: () => constrainedSupported,
    };
    (orchestrator as unknown as { liteRt: unknown }).liteRt = fakeLiteRt;
    const origRunPacked = (
      orchestrator as unknown as {
        runPackedTurn: (p: { items: { id: string; content: string }[]; tools?: unknown[] }) => Promise<string>;
      }
    ).runPackedTurn.bind(orchestrator);
    (
      orchestrator as unknown as {
        runPackedTurn: (p: { items: { id: string; content: string }[]; tools?: unknown[] }) => Promise<string>;
      }
    ).runPackedTurn = async (p) => {
      const sop = p.items.find((it) => it.id === 'sop:dev_qa_fix');
      if (sop) {
        promptsSeen.push(sop.content);
        if (promptsSeen.length === 1) {
          // Simulate worker emitting constrainedUnsupported during step 0
          constrainedSupported = false;
        }
      }
      return origRunPacked(p);
    };

    await orchestrator.startProject(project.id, { autoApprovePlanGate: false, tddEnabled: false });
    const done = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: false });

    expect(done.status).toBe('completed');
    expect(verifyCount).toBeGreaterThanOrEqual(2);
    expect(promptsSeen.length).toBe(2);
    // Step 0 used constrained SOP; Step 1 switched to explicit JSON action SOP!
    expect(promptsSeen[0]).toContain('Call the most appropriate tool');
    expect(promptsSeen[1]).toContain('Return ONLY valid JSON choosing one action:');
  });

  it('skips redundant Engineer patch on resume when a blocked task failed solely due to Missing script: "lint"', async () => {
    const project = makeProject({ id: 'proj-resume-missing-lint' });
    const singleFileBlueprint = JSON.stringify({
      files: [
        {
          path: 'src/lib/types.ts',
          language: 'typescript',
          purpose: 'Shared domain types',
          dependencies: [],
        },
      ],
      interfaces: ['MenuItem'],
      verificationCommand: 'npm run build && npm run lint',
      decisions: ['Single type module'],
    });

    let simulateMissingLint = true;
    let isResuming = false;
    const rolesAfterResume: string[] = [];
    const taskRecords = new Map<string, { id: string; projectId: string; status: string; linkedFilePaths: readonly string[]; displayKey: string; title: string }>();

    const { orchestrator } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        singleFileBlueprint,
        // Initial Engineer coding turn for src/lib/types.ts
        '```typescript\nexport interface MenuItem { id: string; name: string; }\n```',
        // QA cycle 1 & 2 Engineer fix turns (and curator turns) while missing-lint bug is active
        ...Array.from({ length: 25 }, () => async () =>
          isResuming
            ? '# Simply Coffee\n'
            : '{"action":"write_file","path":"src/lib/types.ts","language":"typescript","content":"export interface MenuItem { id: string; name: string; }"}',
        ),
      ],
      verifyFn: async (req) => {
        const isQa = Boolean(req?.command?.includes('npm run lint'));
        if (isQa && simulateMissingLint) {
          return {
            tier: 'webcontainer',
            status: 'failed',
            verified: false,
            exitCode: 1,
            stdout: 'Next.js 16 browser verify: Browser TypeScript & Next.js check passed (6 files, 0 errors).\n',
            stderr: 'npm error: Missing script: "lint"\n',
            durationMs: 10,
            syntaxErrorFiles: [],
          };
        }
        return {
          tier: 'webcontainer',
          status: 'verified',
          verified: true,
          exitCode: 0,
          stdout: 'Browser TypeScript & Next.js check passed (6 files, 0 errors).\n',
          stderr: '',
          durationMs: 10,
          syntaxErrorFiles: [],
        };
      },
    });

    const origRunPacked = (
      orchestrator as unknown as {
        runPackedTurn: (p: { role: string }) => Promise<string>;
      }
    ).runPackedTurn.bind(orchestrator);
    (
      orchestrator as unknown as {
        runPackedTurn: (p: { role: string }) => Promise<string>;
      }
    ).runPackedTurn = async (p) => {
      if (isResuming) rolesAfterResume.push(p.role);
      return origRunPacked(p);
    };

    // Attach in-memory task persistence matching PGlite so T-01 transitions to `blocked` on pause
    const persistence = (
      orchestrator as unknown as {
        persistence: Record<string, unknown>;
      }
    ).persistence;
    persistence['listTasks'] = vi.fn(async (pid: string) =>
      Array.from(taskRecords.values()).filter((t) => t.projectId === pid),
    );
    persistence['upsertTasks'] = vi.fn(async (tasks: { id: string; projectId: string; status: string; linkedFilePaths: readonly string[]; displayKey: string; title: string }[]) => {
      for (const t of tasks) taskRecords.set(t.id, { ...t });
      return tasks;
    });
    persistence['updateTaskStatus'] = vi.fn(async (params: { id: string; status: string }) => {
      const existing = taskRecords.get(params.id);
      if (!existing) return null;
      const updated = { ...existing, status: params.status };
      taskRecords.set(params.id, updated);
      return updated;
    });

    await orchestrator.startProject(project.id, { autoApprovePlanGate: false, tddEnabled: false });
    const paused = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: false });
    expect(paused.status).toBe('paused');
    expect(Array.from(taskRecords.values()).some((t) => t.status === 'blocked')).toBe(true);

    // Now the missing-lint fix is active; resume should NOT invoke Engineer fix on src/lib/types.ts
    simulateMissingLint = false;
    isResuming = true;
    const resumed = await orchestrator.resumeProject(project.id, { tddEnabled: false });
    expect(resumed.status).toBe('completed');
    expect(rolesAfterResume).not.toContain('engineer');
  });
});

describe('factory_episodic_notes PGlite worker handlers', () => {
  it('upserts, ranks with salience/keyword fallback, and touches episodic notes', async () => {
    const db = await PGlite.create({ extensions: { vector } });
    await db.exec(FACTORY_SCHEMA_SQL);

    const project = makeProject({ id: 'proj-epi' });
    await handleFactoryUpsertProject(db, project);

    const n1 = await handleFactoryUpsertEpisodicNote(db, {
      projectId: project.id,
      kind: 'decision',
      summary: 'Use pure ESM exports for math utilities',
      importance: 8.5,
    });
    const n2 = await handleFactoryUpsertEpisodicNote(db, {
      projectId: project.id,
      kind: 'bug_lesson',
      summary: 'Avoid floating point drift in canvas physics step',
      importance: 6.0,
    });

    const listed = await handleFactoryListEpisodicNotes(db, project.id);
    expect(listed.length).toBe(2);

    const hits = await handleFactorySearchEpisodicNotes(db, null, {
      projectId: project.id,
      query: 'math ESM exports',
      limit: 2,
    });
    expect(hits.length).toBe(2);
    expect(hits[0].note.id).toBe(n1.id);

    const touched = await handleFactoryTouchEpisodicNotes(db, project.id, [n2.id], Date.now() + 5000);
    expect(touched.updatedCount).toBe(1);

    await db.close();
  });
});
