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
import { FACTORY_AGENT_PROFILES } from './factory-agent-profiles';
import { FactoryComputeRouter, normalizeVerificationCommand } from './factory-compute-router';
import { FACTORY_SCHEMA_SQL } from './factory-db.sql';
import { FactoryHarnessService } from './factory-harness.service';
import {
  FACTORY_LLM_ADAPTER,
  FactoryOrchestratorService,
  TDD_PHASE_ENABLED,
  type FactoryLlmAdapter,
} from './factory-orchestrator.service';
import { FactoryPersistenceService } from './factory-persistence.service';
import { FactoryTraceStoreService } from './factory-trace-store.service';
import {
  buildCodingPackItems,
  describeBlueprintDagCycleEdges,
  extractBlueprintImportDeps,
  FACTORY_MAX_ACTIVE_INPUT_TOKENS,
  FACTORY_SINGLE_FILE_MAX_TOKENS,
  getBlueprintLayerRank,
  hasUnresolvedInternalImports,
  parseBlueprintDag,
  parseCodingResponse,
  parsePrdArtifact,
  parseQaActionResponse,
  reorderPendingBlueprintAndTasks,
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
  FactoryTaskRecord,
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

  it('disables QA TDD spec authoring via TDD_PHASE_ENABLED = false and completes via coding -> verification -> completed', async () => {
    expect(TDD_PHASE_ENABLED).toBe(false);
    const project = makeProject();
    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        BLUEPRINT_JSON,
        // Phase 3: Engineer implements modules directly without QA TDD spec turns
        '```ts\nexport function add(a: number, b: number): number { return a + b; }\n```',
        '```ts\nimport { add } from "./math";\nexport const demo = add(2, 3);\n```',
        // Phase 5: Docs
        '# Math Lib (Verified)\n',
      ],
      verifyFn: async () => ({
        tier: 'webcontainer',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: 'TypeScript check passed',
        stderr: '',
        durationMs: 40,
        syntaxErrorFiles: [],
      }),
    });

    const waiting = await orchestrator.startProject(project.id);
    expect(waiting.currentPhase).toBe('plan_gate');

    // Even if caller passes tddEnabled: true, TDD_PHASE_ENABLED = false prevents *.test.* authoring
    const completed = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: true });
    expect(completed.status).toBe('completed');
    expect(completed.currentPhase).toBe('completed');
    expect(store.files.has('proj-1:src/math.test.ts')).toBe(false);
    expect(store.files.has('proj-1:src/index.test.ts')).toBe(false);
    expect(store.files.has('proj-1:src/math.ts')).toBe(true);
    expect(store.files.has('proj-1:src/index.ts')).toBe(true);
    expect(store.metrics.some((m) => m.phase === 'tdd_specs')).toBe(false);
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

  it('prunes QA-generated TDD spec files and clears stale test-failure state on resume so blocked T-02 retries cleanly', async () => {
    const project = makeProject({
      id: 'proj-resume-prune-tdd',
      title: 'Simply Coffee',
      status: 'paused',
      currentPhase: 'coding',
    });
    const blueprint = {
      files: [
        {
          path: 'src/lib/types.ts',
          language: 'typescript',
          purpose: 'Shared menu and contact interfaces',
          dependencies: [],
        },
        {
          path: 'src/lib/data.ts',
          language: 'typescript',
          purpose: 'Export mockMenuData coffee menu items',
          dependencies: ['src/lib/types.ts'],
        },
      ],
      interfaces: ['MenuItem', 'mockMenuData'],
      verificationCommand: 'npx tsc --noEmit && npx vitest run',
      decisions: ['Pure data module'],
    };

    const verifiedFileLists: string[][] = [];
    let storeRef: { files: Map<string, FactoryFileRecord> } | null = null;
    const { orchestrator, store, events } = setupOrchestrator({
      project,
      responses: [
        // Engineer re-implements T-02 (src/lib/data.ts) cleanly without stale data.test.ts
        '```typescript\nimport type { MenuItem } from "./types";\nexport const mockMenuData: MenuItem[] = [{ id: "1", name: "Espresso", price: 3.5 }];\n```',
        // Documentation turn
        '```markdown\n# Simply Coffee\nDone.\n```',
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
          stdout: 'OK',
          stderr: '',
          durationMs: 12,
          syntaxErrorFiles: [],
        };
      },
    });
    storeRef = store;

    // Seed starter setup file (must NOT be pruned) + T-01 file + stale QA-generated data.test.ts (MUST be pruned)
    store.files.set(`${project.id}:src/test/setup.ts`, {
      id: `file-${project.id}-starter-7`,
      projectId: project.id,
      path: 'src/test/setup.ts',
      language: 'typescript',
      content: "import '@testing-library/jest-dom/vitest';\n",
      astStatus: 'valid',
      verified: true,
      updatedAt: Date.now(),
    });
    store.files.set(`${project.id}:src/lib/types.ts`, {
      id: `file:${project.id}:src/lib/types.ts`,
      projectId: project.id,
      path: 'src/lib/types.ts',
      language: 'typescript',
      content: 'export interface MenuItem { id: string; name: string; price: number; }\n',
      astStatus: 'valid',
      verified: true,
      updatedAt: Date.now(),
    });
    store.files.set(`${project.id}:src/lib/data.ts`, {
      id: `file:${project.id}:src/lib/data.ts`,
      projectId: project.id,
      path: 'src/lib/data.ts',
      language: 'typescript',
      content: 'export const mockMenuData = [];\n',
      astStatus: 'valid',
      verified: false,
      updatedAt: Date.now(),
    });
    store.files.set(`${project.id}:src/lib/data.test.ts`, {
      id: `file:${project.id}:src/lib/data.test.ts`,
      projectId: project.id,
      path: 'src/lib/data.test.ts',
      language: 'typescript',
      content: 'import { MenuData } from "./types"; expect("Signature Latte").toBeTruthy();',
      astStatus: 'valid',
      verified: false,
      updatedAt: Date.now(),
    });

    // Seed blocked T-02 task via persistence and stale checkpoint referencing src/lib/data.test.ts
    const taskRecords = new Map<string, Record<string, unknown>>([
      [
        'task-t02',
        {
          id: 'task-t02',
          projectId: project.id,
          displayKey: 'T-02',
          title: 'Implement src/lib/data.ts',
          description: 'Export mockMenuData',
          status: 'blocked',
          priority: 'medium',
          assigneeRole: 'engineer',
          phase: 'coding',
          linkedFilePaths: ['src/lib/data.ts'],
          dependsOnTaskIds: [],
          acceptanceCriteria: ['Export mockMenuData'],
          qaAttempts: 2,
          position: 1,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
    ]);
    const persistence = (
      orchestrator as unknown as {
        persistence: Record<string, unknown>;
      }
    ).persistence;
    persistence['listTasks'] = vi.fn(async (pid: string) =>
      Array.from(taskRecords.values()).filter((t) => t['projectId'] === pid),
    );
    persistence['updateTaskStatus'] = vi.fn(async (params: { id: string; status: string }) => {
      const existing = taskRecords.get(params.id);
      if (!existing) return null;
      const updated = { ...existing, status: params.status };
      taskRecords.set(params.id, updated);
      return updated;
    });

    store.checkpoints.push({
      id: 'cp-t02-stuck',
      projectId: project.id,
      phase: 'coding',
      nodeId: 'src/lib/data.ts',
      state: {
        blueprint,
        activeTaskIndex: 1,
        activeTaskId: 'task-t02',
        nextFileIndex: 1,
        devFixAttempts: 2,
        qaAttempts: 0,
        pendingDeveloperFix: true,
        pausedStage: 'dev_self_check',
        pauseReason: 'Dev self-check failed on src/lib/data.test.ts: expected Signature Latte',
        lastFailureSummary: 'Vitest failed in src/lib/data.test.ts',
        lastFailurePointers: ['src/lib/data.test.ts'],
        lastQaStderr: 'FAIL src/lib/data.test.ts: expected 3 items including Signature Latte',
        lastDeveloperNote: 'Fix src/lib/data.test.ts vitest assertions',
      },
      createdAt: Date.now(),
    });

    const resumed = await orchestrator.resumeProject(project.id);

    expect(resumed.status).toBe('completed');
    // QA-generated data.test.ts was pruned on resume and never recreated
    expect(store.files.has(`${project.id}:src/lib/data.test.ts`)).toBe(false);
    // Starter setup.ts and T-01/T-02 source files remain intact
    expect(store.files.has(`${project.id}:src/test/setup.ts`)).toBe(true);
    expect(store.files.has(`${project.id}:src/lib/types.ts`)).toBe(true);
    expect(store.files.has(`${project.id}:src/lib/data.ts`)).toBe(true);
    // Pruned test file never reached verification
    expect(verifiedFileLists.every((paths) => !paths.includes('src/lib/data.test.ts'))).toBe(true);
    // Emitted pruning guardrail event
    expect(
      events.some(
        (e) =>
          e.kind === 'guardrail_nudge' &&
          e.message.includes('Pruned QA-generated TDD spec src/lib/data.test.ts'),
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

  it('prunes stale test files on pipeline entry and never generates paired QA TDD specs', async () => {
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
        // Engineer coding turn (no QA TDD spec turn)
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

    // Seed a stale test file left over from an earlier paused run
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
    // Stale types.test.ts was pruned on pipeline entry
    expect(store.files.has('proj-semantic-tdd:src/lib/types.test.ts')).toBe(false);
    // No paired menu.test.ts was authored
    expect(store.files.has('proj-semantic-tdd:src/lib/menu.test.ts')).toBe(false);
    // Neither test file ever reached verification
    expect(verifiedFileLists.every((paths) => !paths.includes('src/lib/types.test.ts'))).toBe(true);
    expect(verifiedFileLists.every((paths) => !paths.includes('src/lib/menu.test.ts'))).toBe(true);
  });

  it('resumes a verification-phase checkpoint by pruning QA test specs, saving a clean checkpoint, and stripping npm run test', async () => {
    const project = makeProject({
      id: 'proj-verify-resume',
      status: 'paused',
      currentPhase: 'verification',
    });
    const blueprint = {
      files: [
        {
          path: 'src/lib/data.ts',
          language: 'typescript',
          purpose: 'Menu data',
          dependencies: [],
        },
      ],
      interfaces: ['mockMenuData'],
      verificationCommand: 'npm run typecheck && npm run test',
      decisions: ['App Router'],
    };

    const verifiedCommands: string[] = [];
    const verifiedFileLists: string[][] = [];
    let storeRef: { files: Map<string, { path: string; content: string; language: string }> } | null =
      null;
    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: ['# Verified README\n'],
      verifyFn: async () => {
        const currentFiles = Array.from(storeRef?.files.values() ?? []);
        verifiedFileLists.push(currentFiles.map((f) => f.path));
        verifiedCommands.push(
          normalizeVerificationCommand(blueprint.verificationCommand, currentFiles),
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

    store.files.set(`${project.id}:package.json`, {
      id: `${project.id}-starter-pkg`,
      projectId: project.id,
      path: 'package.json',
      language: 'json',
      content: JSON.stringify({
        name: 'demo',
        scripts: { typecheck: 'tsc --noEmit', test: 'vitest run' },
      }),
      astStatus: 'valid',
      verified: false,
      updatedAt: Date.now(),
    });
    store.files.set(`${project.id}:src/lib/data.ts`, {
      id: `file:${project.id}:src/lib/data.ts`,
      projectId: project.id,
      path: 'src/lib/data.ts',
      language: 'typescript',
      content: 'export const mockMenuData = ["Espresso"];',
      astStatus: 'valid',
      verified: false,
      updatedAt: Date.now(),
    });
    store.files.set(`${project.id}:src/lib/data.test.ts`, {
      id: `file:${project.id}:src/lib/data.test.ts`,
      projectId: project.id,
      path: 'src/lib/data.test.ts',
      language: 'typescript',
      content: 'import { expect, it } from "vitest"; it("fails", () => expect(1).toBe(2));',
      astStatus: 'valid',
      verified: false,
      updatedAt: Date.now(),
    });
    store.checkpoints.push({
      id: 'cp-verify-paused',
      projectId: project.id,
      phase: 'verification',
      nodeId: null,
      state: {
        blueprint,
        nextFileIndex: 1,
        devFixAttempts: 0,
        qaAttempts: 1,
        pendingDeveloperFix: false,
        pausedStage: 'qa_verification',
        pauseReason: 'FAIL src/lib/data.test.ts',
        lastQaStderr: 'FAIL src/lib/data.test.ts: expected 1 to be 2',
      },
      createdAt: Date.now(),
    });

    const resumed = await orchestrator.resumeProject(project.id);

    expect(resumed.status).toBe('completed');
    expect(store.files.has(`${project.id}:src/lib/data.test.ts`)).toBe(false);
    expect(verifiedFileLists.every((paths) => !paths.includes('src/lib/data.test.ts'))).toBe(true);
    expect(verifiedCommands).toEqual(['npm run typecheck']);
    const cleanedCheckpoint = store.checkpoints.find(
      (cp) => cp.id !== 'cp-verify-paused' && cp.phase === 'verification',
    );
    expect(cleanedCheckpoint).toBeDefined();
    expect(cleanedCheckpoint?.state['lastQaStderr']).toBeUndefined();
  });

  it('retryBlockedTask resets activeTaskIndex to the retried task index and prunes stale QA test specs', async () => {
    const project = makeProject({
      id: 'proj-retry-blocked-index',
      status: 'paused',
      currentPhase: 'coding',
    });
    const blueprint = {
      files: [
        {
          path: 'src/lib/types.ts',
          language: 'typescript',
          purpose: 'Types',
          dependencies: [],
        },
        {
          path: 'src/lib/data.ts',
          language: 'typescript',
          purpose: 'Menu data',
          dependencies: ['src/lib/types.ts'],
        },
      ],
      interfaces: ['mockMenuData'],
      verificationCommand: 'npx tsc --noEmit',
      decisions: ['App Router'],
    };

    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [
        '```typescript\nexport const mockMenuData = [{ id: "1", name: "Espresso" }];\n```',
        '# README\n',
      ],
      verifyFn: async () => ({
        tier: 'webcontainer',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: 'ok',
        stderr: '',
        durationMs: 10,
        syntaxErrorFiles: [],
      }),
    });

    store.files.set(`${project.id}:src/lib/types.ts`, {
      id: `file:${project.id}:src/lib/types.ts`,
      projectId: project.id,
      path: 'src/lib/types.ts',
      language: 'typescript',
      content: 'export interface MenuItem { id: string; name: string; }',
      astStatus: 'valid',
      verified: true,
      updatedAt: Date.now(),
    });
    store.files.set(`${project.id}:src/lib/data.test.ts`, {
      id: `file:${project.id}:src/lib/data.test.ts`,
      projectId: project.id,
      path: 'src/lib/data.test.ts',
      language: 'typescript',
      content: 'import { expect, it } from "vitest"; it("hallucinates", () => expect(1).toBe(2));',
      astStatus: 'valid',
      verified: false,
      updatedAt: Date.now(),
    });
    const taskRecords = new Map<string, Record<string, unknown>>([
      [
        'task-t02',
        {
          id: 'task-t02',
          projectId: project.id,
          displayKey: 'T-02',
          title: 'Implement src/lib/data.ts',
          description: 'Menu data',
          status: 'blocked',
          priority: 'high',
          assigneeRole: 'engineer',
          phase: 'coding',
          linkedFilePaths: ['src/lib/data.ts'],
          dependsOnTaskIds: [],
          acceptanceCriteria: ['Export mockMenuData'],
          qaAttempts: 2,
          position: 1,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
    ]);
    const persistence = (
      orchestrator as unknown as { persistence: Record<string, unknown> }
    ).persistence;
    persistence['listTasks'] = vi.fn(async (pid: string) =>
      Array.from(taskRecords.values()).filter((t) => t['projectId'] === pid),
    );
    persistence['updateTaskStatus'] = vi.fn(async (params: { id: string; status: string }) => {
      const existing = taskRecords.get(params.id);
      if (!existing) return null;
      const updated = { ...existing, status: params.status };
      taskRecords.set(params.id, updated);
      return updated;
    });
    // Deliberately set activeTaskIndex to 2 (past T-02's index 1) to verify retryBlockedTask resets it
    store.checkpoints.push({
      id: 'cp-mismatched-index',
      projectId: project.id,
      phase: 'coding',
      nodeId: 'src/lib/data.ts',
      state: {
        blueprint,
        activeTaskIndex: 2,
        nextFileIndex: 2,
        devFixAttempts: 2,
        qaAttempts: 0,
        pendingDeveloperFix: true,
        lastQaStderr: 'FAIL src/lib/data.test.ts',
      },
      createdAt: Date.now(),
    });

    const retried = await orchestrator.retryBlockedTask(project.id, 'task-t02');

    expect(retried.status).toBe('completed');
    expect(store.files.has(`${project.id}:src/lib/data.test.ts`)).toBe(false);
    expect(store.files.has(`${project.id}:src/lib/data.ts`)).toBe(true);
    expect(store.files.get(`${project.id}:src/lib/data.ts`)?.content).toContain('mockMenuData');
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

  it('truncates multi-file coding responses to targetFilePath and includes single-file rule in coding prompt', () => {
    const multiFence = [
      'Here is src/components/layout/Header.tsx:',
      '```tsx',
      '"use client";',
      'export function Header() { return <header>Hi</header>; }',
      '```',
      '',
      'And here is a much larger src/app/page.tsx:',
      '```tsx',
      'export default function HomePage() {',
      '  return <main>' + 'x'.repeat(200) + '</main>;',
      '}',
      '```',
    ].join('\n');

    const parsed = parseCodingResponse(multiFence, false, false, 'src/components/layout/Header.tsx');
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.value.kind === 'code') {
      expect(parsed.value.content).toContain('export function Header');
      expect(parsed.value.content).not.toContain('HomePage');
    }

    const singleFenceConcat = [
      '```tsx',
      '"use client";',
      'export function Header() { return <header>Hi</header>; }',
      '// src/components/layout/Footer.tsx',
      'export function Footer() { return <footer />; }',
      '```',
    ].join('\n');
    const parsedConcat = parseCodingResponse(
      singleFenceConcat,
      false,
      false,
      'src/components/layout/Header.tsx',
    );
    expect(parsedConcat.ok).toBe(true);
    if (parsedConcat.ok && parsedConcat.value.kind === 'code') {
      expect(parsedConcat.value.content).toContain('export function Header');
      expect(parsedConcat.value.content).not.toContain('Footer');
    }

    const project = makeProject();
    const items = buildCodingPackItems({
      project,
      blueprint: {
        files: [
          {
            path: 'src/components/layout/Header.tsx',
            language: 'tsx',
            purpose: 'Site header',
            dependencies: [],
          },
        ],
        interfaces: [],
        verificationCommand: 'npx tsc --noEmit',
        decisions: [],
      },
      targetFile: {
        path: 'src/components/layout/Header.tsx',
        language: 'tsx',
        purpose: 'Site header',
        dependencies: [],
      },
      capabilitiesText: '',
      episodicText: '',
      dependencySignaturesText: '',
      allowRlm: false,
    });
    const sopItem = items.find((i) => i.id === 'sop:engineer_coding');
    expect(sopItem?.content).toContain('STRICT SINGLE-FILE RULE');
    expect(sopItem?.content).toContain('src/components/layout/Header.tsx');
  });

  it('deterministically auto-fixes NEXT_RSC_01 and TS2300 in Dev Self-Check without spending an LLM fix turn', async () => {
    const project = makeProject({ id: 'proj-autofix', preset: 'standard' });
    const headerBlueprint = JSON.stringify({
      files: [
        {
          path: 'src/components/layout/Header.tsx',
          language: 'tsx',
          purpose: 'Interactive site header',
          dependencies: [],
          exports: ['Header'],
        },
      ],
      interfaces: ['export function Header(): JSX.Element'],
      verificationCommand: 'npx tsc --noEmit',
      decisions: ['Keep header client-side'],
    });

    // Deliberately emit a file without standard hook name (so post-write normalizer leaves it alone)
    // AND with a duplicated top-level declaration so Dev Self-Check exercises both NEXT_RSC_01 and TS2300.
    const duplicatedHeader = [
      '```tsx',
      '// Header component',
      'export function Header() {',
      '  return <header>Cafe</header>;',
      '}',
      '',
      'export function Header() {',
      '  return <header>Cafe</header>;',
      '}',
      '```',
    ].join('\n');

    let verifyCalls = 0;
    const { orchestrator, store, llmAdapter, events } = setupOrchestrator({
      project,
      responses: [
        PRD_JSON,
        headerBlueprint,
        duplicatedHeader,
        // README (no Dev fix LLM turn should be consumed!)
        '# Cafe App\nVerified.',
      ],
      verifyFn: async () => {
        verifyCalls++;
        const saved =
          store.files.get(`${project.id}:src/components/layout/Header.tsx`)?.content ?? '';
        const hasUseClient = saved.includes('"use client";');
        const declCount = (saved.match(/export function Header/g) ?? []).length;
        if (!hasUseClient || declCount > 1) {
          const errs: string[] = [];
          if (!hasUseClient) {
            errs.push(
              'src/components/layout/Header.tsx(1,1): error NEXT_RSC_01: File uses React client hooks but is missing "use client".',
            );
          }
          if (declCount > 1) {
            errs.push(
              "src/components/layout/Header.tsx(7,1): error TS2300: Duplicate identifier 'Header' (already declared on line 2).",
            );
          }
          return {
            tier: 'webcontainer',
            status: 'failed',
            verified: false,
            exitCode: 1,
            stdout: '',
            stderr: errs.join('\n'),
            syntaxErrorFiles: [],
            durationMs: 10,
          };
        }
        return {
          tier: 'webcontainer',
          status: 'verified',
          verified: true,
          exitCode: 0,
          stdout: '0 errors',
          stderr: '',
          syntaxErrorFiles: [],
          durationMs: 10,
        };
      },
    });

    await orchestrator.startProject(project.id, { autoApprovePlanGate: false, tddEnabled: false });
    const done = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: false });
    expect(done.status).toBe('completed');

    // Only 4 LLM calls total (PRD, Blueprint, Header coding, README) — 0 fix LLM turns!
    expect(llmAdapter.complete).toHaveBeenCalledTimes(4);
    expect(verifyCalls).toBeGreaterThanOrEqual(2);

    const finalHeader =
      store.files.get(`${project.id}:src/components/layout/Header.tsx`)?.content ?? '';
    expect(finalHeader).toContain('// Header component\n"use client";\n\n');
    expect((finalHeader.match(/export function Header/g) ?? []).length).toBe(1);
    expect(
      events.some(
        (e) => e.kind === 'guardrail_nudge' && e.message.includes('Deterministic auto-fix applied'),
      ),
    ).toBe(true);
  });

  it('aborts Engineer streaming early on closing fence, caps max_tokens, and auto-applies "use client" post-write', async () => {
    const project = makeProject({ id: 'proj-earlystop', preset: 'standard' });
    const headerBlueprint = JSON.stringify({
      files: [
        {
          path: 'src/components/layout/Header.tsx',
          language: 'tsx',
          purpose: 'Interactive site header with menu toggle',
          dependencies: [],
          exports: ['Header'],
        },
      ],
      interfaces: ['export function Header(): JSX.Element'],
      verificationCommand: 'npx tsc --noEmit',
      decisions: ['Use React state for menu toggle'],
    });

    const store: InMemoryStore = {
      projects: new Map([[project.id, project]]),
      checkpoints: [],
      artifacts: [],
      files: new Map(),
      metrics: [],
      episodicNotes: [],
    };

    let callIdx = 0;
    let codingTurnAbortedEarly = false;
    let codingTurnMaxTokens: number | undefined;

    const llmAdapter: FactoryLlmAdapter = {
      ensureModelReady: vi.fn(async () => undefined),
      complete: vi.fn(async (req, opts) => {
        const idx = callIdx++;
        if (idx === 0) return makeCompletion(PRD_JSON, 300, 100);
        if (idx === 1) return makeCompletion(headerBlueprint, 300, 100);
        if (idx === 2) {
          codingTurnMaxTokens = req.max_tokens;
          const chunks = [
            '```tsx\n',
            "import { useState } from 'react';\n",
            'export function Header() {\n  const [open, setOpen] = useState(false);\n  return <button onClick={() => setOpen(!open)}>Menu</button>;\n}\n',
            '```\n',
            'Now here is src/components/layout/Footer.tsx:\n',
            '```tsx\nexport function Footer() { return <footer />; }\n```\n',
          ];
          for (const chunk of chunks) {
            if (opts?.signal?.aborted) {
              codingTurnAbortedEarly = true;
              throw new DOMException('Aborted early', 'AbortError');
            }
            opts?.onChunk?.(chunk);
          }
          if (opts?.signal?.aborted) {
            codingTurnAbortedEarly = true;
            throw new DOMException('Aborted early', 'AbortError');
          }
          return makeCompletion(chunks.join(''), 400, 200);
        }
        return makeCompletion('# README\nDone.', 200, 50);
      }),
      flushConversation: vi.fn(async () => undefined),
    };

    const persistence = createInMemoryPersistence(store);
    const harness = createMockHarness(store);
    const computeRouter: Partial<FactoryComputeRouter> = {
      verifyProject: vi.fn(async () => ({
        tier: 'webcontainer' as const,
        status: 'verified' as const,
        verified: true,
        exitCode: 0,
        stdout: 'ok',
        stderr: '',
        syntaxErrorFiles: [],
        durationMs: 10,
      })),
    };

    TestBed.configureTestingModule({
      providers: [
        FactoryOrchestratorService,
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: FactoryPersistenceService, useValue: persistence },
        { provide: FactoryHarnessService, useValue: harness },
        { provide: FactoryComputeRouter, useValue: computeRouter },
        { provide: SandboxBridgeService, useValue: { health: signal(null) } },
        { provide: LiteRtLmEngineService, useValue: {} },
        { provide: FACTORY_LLM_ADAPTER, useValue: llmAdapter },
      ],
    });

    const orchestrator = TestBed.inject(FactoryOrchestratorService);
    await orchestrator.startProject(project.id, { autoApprovePlanGate: false, tddEnabled: false });
    const done = await orchestrator.approvePlan(project.id, undefined, { tddEnabled: false });

    expect(done.status).toBe('completed');
    expect(codingTurnAbortedEarly).toBe(true);
    expect(codingTurnMaxTokens).toBe(FACTORY_SINGLE_FILE_MAX_TOKENS);

    const savedHeader =
      store.files.get(`${project.id}:src/components/layout/Header.tsx`)?.content ?? '';
    expect(savedHeader.startsWith('"use client";\n\n')).toBe(true);
    expect(savedHeader).toContain('export function Header');
    expect(savedHeader).not.toContain('Footer');
  });

  it('validateAndSortBlueprintDag applies tier priority (types/lib/utils -> components -> layouts -> pages -> others) with implicit page->component and @/ import deps', () => {
    const dag: FactoryBlueprintDag = {
      files: [
        { path: 'src/app/page.tsx', language: 'tsx', purpose: 'Home page', dependencies: ['src/lib/data.ts'] },
        { path: 'src/app/menu/page.tsx', language: 'tsx', purpose: 'Menu page', dependencies: ['src/lib/data.ts'] },
        { path: 'src/app/contact/page.tsx', language: 'tsx', purpose: 'Contact page', dependencies: ['src/lib/data.ts'] },
        { path: 'src/app/layout.tsx', language: 'tsx', purpose: 'Root layout', dependencies: ['src/lib/data.ts'] },
        { path: 'src/entry.ts', language: 'typescript', purpose: 'Misc entry', dependencies: [] },
        { path: 'src/components/sections/HeroSection.tsx', language: 'tsx', purpose: 'Hero', dependencies: ['src/lib/data.ts'] },
        { path: 'src/components/sections/AboutSection.tsx', language: 'tsx', purpose: 'About', dependencies: ['src/lib/data.ts'] },
        { path: 'src/components/sections/ContactInfo.tsx', language: 'tsx', purpose: 'Contact info', dependencies: ['src/lib/data.ts'] },
        { path: 'src/lib/data.ts', language: 'typescript', purpose: 'Data', dependencies: ['src/lib/types.ts'] },
        { path: 'src/lib/types.ts', language: 'typescript', purpose: 'Types', dependencies: [] },
      ],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    };

    const result = validateAndSortBlueprintDag(dag);
    expect(result.ok).toBe(true);
    const paths = result.dag!.files.map((f) => f.path);
    expect(paths).toEqual([
      'src/lib/types.ts',
      'src/lib/data.ts',
      'src/components/sections/HeroSection.tsx',
      'src/components/sections/AboutSection.tsx',
      'src/components/sections/ContactInfo.tsx',
      'src/app/layout.tsx',
      'src/app/page.tsx',
      'src/app/menu/page.tsx',
      'src/app/contact/page.tsx',
      'src/entry.ts',
    ]);

    // Implicit page -> component deps added without breaking stability
    const pageNode = result.dag!.files.find((f) => f.path === 'src/app/page.tsx')!;
    expect(pageNode.dependencies).toContain('src/lib/data.ts');
    expect(pageNode.dependencies).toContain('src/components/sections/HeroSection.tsx');
    expect(pageNode.dependencies).toContain('src/components/sections/AboutSection.tsx');
    expect(pageNode.dependencies).toContain('src/components/sections/ContactInfo.tsx');

    // Tier ranks strictly follow types/lib/utils < components < layouts < pages < others
    expect(getBlueprintLayerRank('src/lib/types.ts')).toBeLessThan(getBlueprintLayerRank('src/components/sections/HeroSection.tsx'));
    expect(getBlueprintLayerRank('src/components/sections/HeroSection.tsx')).toBeLessThan(getBlueprintLayerRank('src/app/layout.tsx'));
    expect(getBlueprintLayerRank('src/app/layout.tsx')).toBeLessThan(getBlueprintLayerRank('src/app/page.tsx'));
    expect(getBlueprintLayerRank('src/app/page.tsx')).toBeLessThan(getBlueprintLayerRank('src/entry.ts'));

    // Deriving deps from existing @/ and relative imports
    const knownPaths = new Set([
      'src/lib/data.ts',
      'src/hooks/useCart.ts',
      'src/components/sections/HeroSection.tsx',
      'src/app/page.tsx',
    ]);
    const extracted = extractBlueprintImportDeps(
      'src/app/page.tsx',
      `import { HeroSection } from '@/components/sections/HeroSection';\nimport { useCart } from '@/hooks/useCart';\nimport Link from 'next/link';\nimport { data } from '../lib/data';`,
      knownPaths,
    );
    expect(extracted).toEqual([
      'src/components/sections/HeroSection.tsx',
      'src/hooks/useCart.ts',
      'src/lib/data.ts',
    ]);

    // Cycle-safe when a component explicitly depends on a page (acyclic, must not create cycle)
    const weirdAcyclic: FactoryBlueprintDag = {
      files: [
        { path: 'src/app/page.tsx', language: 'tsx', purpose: 'Page', dependencies: [] },
        { path: 'src/components/Weird.tsx', language: 'tsx', purpose: 'Weird', dependencies: ['src/app/page.tsx'] },
      ],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    };
    const weirdRes = validateAndSortBlueprintDag(weirdAcyclic);
    expect(weirdRes.ok).toBe(true);
    expect(weirdRes.dag!.files.map((f) => f.path)).toEqual([
      'src/app/page.tsx',
      'src/components/Weird.tsx',
    ]);

    // Architect profile text explicitly instructs ordering pages last
    const archPrompt = FACTORY_AGENT_PROFILES.architect.prompts[0].prompt;
    expect(archPrompt).toContain('src/app/**/page.tsx');
    expect(archPrompt).toContain('LAST');
  });

  it('reorderPendingBlueprintAndTasks keeps done tasks immutable, preserves task IDs, and moves components before blocked pages', () => {
    const projectId = 'proj-reorder-unit';
    const now = 1_700_000_000_000;
    const blueprint: FactoryBlueprintDag = {
      files: [
        { path: 'src/lib/types.ts', language: 'typescript', purpose: 'Types', dependencies: [] },
        { path: 'src/lib/data.ts', language: 'typescript', purpose: 'Data', dependencies: ['src/lib/types.ts'] },
        { path: 'src/app/layout.tsx', language: 'tsx', purpose: 'Layout', dependencies: ['src/lib/data.ts'] },
        { path: 'src/app/page.tsx', language: 'tsx', purpose: 'Home', dependencies: ['src/lib/data.ts'] },
        { path: 'src/app/menu/page.tsx', language: 'tsx', purpose: 'Menu', dependencies: ['src/lib/data.ts'] },
        { path: 'src/components/sections/HeroSection.tsx', language: 'tsx', purpose: 'Hero', dependencies: ['src/lib/data.ts'] },
        { path: 'src/components/sections/AboutSection.tsx', language: 'tsx', purpose: 'About', dependencies: ['src/lib/data.ts'] },
      ],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    };

    const makeTask = (
      idx: number,
      path: string,
      status: FactoryTaskRecord['status'],
      deps: string[] = [],
    ): FactoryTaskRecord => ({
      id: `task:${projectId}:${path}`,
      projectId,
      displayKey: `T-${String(idx + 1).padStart(2, '0')}`,
      title: `Implement ${path}`,
      description: path,
      status,
      priority: 'medium',
      assigneeRole: 'engineer',
      phase: 'coding',
      linkedFilePaths: [path],
      dependsOnTaskIds: deps,
      acceptanceCriteria: [],
      qaAttempts: status === 'blocked' ? 3 : 0,
      position: idx,
      createdAt: now,
      updatedAt: now,
    });

    const tasks: FactoryTaskRecord[] = [
      makeTask(0, 'src/lib/types.ts', 'done'),
      makeTask(1, 'src/lib/data.ts', 'done', [`task:${projectId}:src/lib/types.ts`]),
      makeTask(2, 'src/app/layout.tsx', 'done', [`task:${projectId}:src/lib/data.ts`]),
      makeTask(3, 'src/app/page.tsx', 'blocked', [`task:${projectId}:src/lib/data.ts`]),
      makeTask(4, 'src/app/menu/page.tsx', 'todo', [`task:${projectId}:src/lib/data.ts`]),
      makeTask(5, 'src/components/sections/HeroSection.tsx', 'todo', [`task:${projectId}:src/lib/data.ts`]),
      makeTask(6, 'src/components/sections/AboutSection.tsx', 'todo', [`task:${projectId}:src/lib/data.ts`]),
      {
        id: `task:${projectId}:qa-verify`,
        projectId,
        displayKey: 'T-08',
        title: 'Verify Next.js Build & TypeScript',
        description: 'Verify build',
        status: 'todo',
        priority: 'high',
        assigneeRole: 'qa_engineer',
        phase: 'verification',
        linkedFilePaths: [],
        dependsOnTaskIds: [],
        acceptanceCriteria: [],
        qaAttempts: 0,
        position: 7,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const res = reorderPendingBlueprintAndTasks({
      blueprint,
      tasks,
      existingFiles: [
        {
          path: 'src/app/page.tsx',
          content: `import { HeroSection } from '@/components/sections/HeroSection';\nimport { AboutSection } from '@/components/sections/AboutSection';\nexport default function Page() { return <><HeroSection /><AboutSection /></>; }`,
        },
      ],
      currentStartIndex: 3,
      now: now + 1000,
    });

    expect(res.reordered).toBe(true);
    expect(res.activeTaskChanged).toBe(true);
    expect(res.firstPendingFileIndex).toBe(3);
    expect(res.firstPendingTaskId).toBe(`task:${projectId}:src/components/sections/HeroSection.tsx`);
    expect(res.deferredFilePaths).toEqual(['src/app/page.tsx']);

    // Done prefix (including src/app/layout.tsx at index 2) is NEVER reordered
    expect(res.blueprint.files.map((f) => f.path)).toEqual([
      'src/lib/types.ts',
      'src/lib/data.ts',
      'src/app/layout.tsx',
      'src/components/sections/HeroSection.tsx',
      'src/components/sections/AboutSection.tsx',
      'src/app/page.tsx',
      'src/app/menu/page.tsx',
    ]);

    // Task IDs & displayKeys stay stable; T-04 (page.tsx) is deferred to 'todo' after T-06/T-07
    expect(res.tasks.map((t) => t.displayKey)).toEqual([
      'T-01',
      'T-02',
      'T-03',
      'T-06',
      'T-07',
      'T-04',
      'T-05',
      'T-08',
    ]);
    const pageTask = res.tasks.find((t) => t.displayKey === 'T-04')!;
    expect(pageTask.id).toBe(`task:${projectId}:src/app/page.tsx`);
    expect(pageTask.status).toBe('todo');
    expect(pageTask.position).toBe(5);
    expect(pageTask.dependsOnTaskIds).toContain(`task:${projectId}:src/components/sections/HeroSection.tsx`);
    expect(pageTask.dependsOnTaskIds).toContain(`task:${projectId}:src/components/sections/AboutSection.tsx`);

    // Already-sorted pending tasks are not reordered and blocked task stays blocked
    const alreadySorted = reorderPendingBlueprintAndTasks({
      blueprint: res.blueprint,
      tasks: res.tasks.map((t) =>
        t.displayKey === 'T-06' ? { ...t, status: 'blocked' as const } : t,
      ),
      currentStartIndex: 3,
      now: now + 2000,
    });
    expect(alreadySorted.reordered).toBe(false);
    expect(alreadySorted.activeTaskChanged).toBe(false);
    expect(alreadySorted.tasks.find((t) => t.displayKey === 'T-06')?.status).toBe('blocked');
  });

  it('resumeProject reorders persisted pending pages after components, prunes premature uncompiled page, and starts at the first component task', async () => {
    const project = makeProject({
      id: 'proj-resume-reorder',
      status: 'paused',
      currentPhase: 'coding',
    });

    const blueprint: FactoryBlueprintDag = {
      files: [
        { path: 'src/lib/data.ts', language: 'typescript', purpose: 'Data', dependencies: [] },
        { path: 'src/app/page.tsx', language: 'tsx', purpose: 'Home page', dependencies: ['src/lib/data.ts'] },
        { path: 'src/components/sections/HeroSection.tsx', language: 'tsx', purpose: 'Hero section', dependencies: ['src/lib/data.ts'] },
        { path: 'src/components/sections/AboutSection.tsx', language: 'tsx', purpose: 'About section', dependencies: ['src/lib/data.ts'] },
      ],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    };

    const now = Date.now();
    const store: InMemoryStore = {
      projects: new Map([[project.id, project]]),
      checkpoints: [
        {
          id: 'ckpt-resume-reorder-1',
          projectId: project.id,
          phase: 'coding',
          nodeId: 'src/app/page.tsx',
          state: {
            blueprint,
            nextFileIndex: 1,
            activeTaskIndex: 1,
            activeTaskId: `task:${project.id}:src/app/page.tsx`,
            pendingDeveloperFix: true,
            lastFailureSummary: "TS2307: Cannot find module '@/components/sections/HeroSection'",
            pauseReason: '[T-02] Dev self-check failed: TS2307',
            pausedStage: 'dev_self_check',
          },
          createdAt: now,
        },
      ],
      artifacts: [],
      files: new Map<string, FactoryFileRecord>([
        [
          `${project.id}:src/lib/data.ts`,
          {
            id: `file:${project.id}:src/lib/data.ts`,
            projectId: project.id,
            path: 'src/lib/data.ts',
            language: 'typescript',
            content: 'export const SITE_NAME = "Demo";\n',
            astStatus: 'valid',
            verified: true,
            updatedAt: now,
          },
        ],
        [
          `${project.id}:src/app/page.tsx`,
          {
            id: `file:${project.id}:src/app/page.tsx`,
            projectId: project.id,
            path: 'src/app/page.tsx',
            language: 'tsx',
            content:
              "import { HeroSection } from '@/components/sections/HeroSection';\nimport { AboutSection } from '@/components/sections/AboutSection';\nexport default function Home() { return <main><HeroSection /><AboutSection /></main>; }\n",
            astStatus: 'valid',
            verified: false,
            updatedAt: now,
          },
        ],
      ]),
      metrics: [],
      episodicNotes: [],
    };

    let persistedTasks: FactoryTaskRecord[] = [
      {
        id: `task:${project.id}:src/lib/data.ts`,
        projectId: project.id,
        displayKey: 'T-01',
        title: 'Implement src/lib/data.ts',
        description: 'Data',
        status: 'done',
        priority: 'high',
        assigneeRole: 'engineer',
        phase: 'coding',
        linkedFilePaths: ['src/lib/data.ts'],
        dependsOnTaskIds: [],
        acceptanceCriteria: [],
        qaAttempts: 0,
        position: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `task:${project.id}:src/app/page.tsx`,
        projectId: project.id,
        displayKey: 'T-02',
        title: 'Implement src/app/page.tsx',
        description: 'Home page',
        status: 'blocked',
        priority: 'high',
        assigneeRole: 'engineer',
        phase: 'coding',
        linkedFilePaths: ['src/app/page.tsx'],
        dependsOnTaskIds: [`task:${project.id}:src/lib/data.ts`],
        acceptanceCriteria: [],
        qaAttempts: 3,
        position: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `task:${project.id}:src/components/sections/HeroSection.tsx`,
        projectId: project.id,
        displayKey: 'T-03',
        title: 'Implement src/components/sections/HeroSection.tsx',
        description: 'Hero section',
        status: 'todo',
        priority: 'medium',
        assigneeRole: 'engineer',
        phase: 'coding',
        linkedFilePaths: ['src/components/sections/HeroSection.tsx'],
        dependsOnTaskIds: [`task:${project.id}:src/lib/data.ts`],
        acceptanceCriteria: [],
        qaAttempts: 0,
        position: 2,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `task:${project.id}:src/components/sections/AboutSection.tsx`,
        projectId: project.id,
        displayKey: 'T-04',
        title: 'Implement src/components/sections/AboutSection.tsx',
        description: 'About section',
        status: 'todo',
        priority: 'medium',
        assigneeRole: 'engineer',
        phase: 'coding',
        linkedFilePaths: ['src/components/sections/AboutSection.tsx'],
        dependsOnTaskIds: [`task:${project.id}:src/lib/data.ts`],
        acceptanceCriteria: [],
        qaAttempts: 0,
        position: 3,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const generatedOrder: string[] = [];
    const llmAdapter: FactoryLlmAdapter = {
      ensureModelReady: vi.fn(async () => undefined),
      complete: vi.fn(async (req: OpenAiChatCompletionRequest) => {
        const promptText = req.messages.map((m) => String(m.content)).join('\n');
        const targetMatch = /TARGET FILE:\s*([^\s(]+)/.exec(promptText);
        const targetPath = targetMatch?.[1] ?? '';
        if (targetPath) {
          generatedOrder.push(targetPath);
        }
        if (targetPath === 'src/components/sections/HeroSection.tsx') {
          return makeCompletion(
            '```tsx\nexport function HeroSection() { return <section>Hero</section>; }\n```',
          );
        }
        if (targetPath === 'src/components/sections/AboutSection.tsx') {
          return makeCompletion(
            '```tsx\nexport function AboutSection() { return <section>About</section>; }\n```',
          );
        }
        if (targetPath === 'src/app/page.tsx') {
          return makeCompletion(
            "```tsx\nimport { HeroSection } from '@/components/sections/HeroSection';\nimport { AboutSection } from '@/components/sections/AboutSection';\nexport default function Home() { return <main><HeroSection /><AboutSection /></main>; }\n```",
          );
        }
        return makeCompletion('# Summary\nCompleted.');
      }),
      flushConversation: vi.fn(async () => undefined),
    };

    const basePersistence = createInMemoryPersistence(store);
    const persistence = {
      ...basePersistence,
      listTasks: vi.fn(async () => persistedTasks),
      upsertTasks: vi.fn(async (next: readonly FactoryTaskRecord[]) => {
        persistedTasks = [...next];
      }),
      updateTaskStatus: vi.fn(
        async (params: {
          readonly id: string;
          readonly status: FactoryTaskRecord['status'];
          readonly assigneeRole?: FactoryTaskRecord['assigneeRole'];
          readonly lastAgentNote?: string;
          readonly qaAttempts?: number;
        }) => {
          let updated: FactoryTaskRecord | undefined;
          persistedTasks = persistedTasks.map((t) => {
            if (t.id !== params.id) return t;
            updated = {
              ...t,
              status: params.status,
              assigneeRole: params.assigneeRole ?? t.assigneeRole,
              lastAgentNote: params.lastAgentNote ?? t.lastAgentNote,
              qaAttempts: params.qaAttempts ?? t.qaAttempts,
            };
            return updated;
          });
          return updated ?? persistedTasks[0];
        },
      ),
      deleteFile: vi.fn(async (projId: string, path: string) => {
        store.files.delete(`${projId}:${path}`);
      }),
    };
    const harness = createMockHarness(store);
    const computeRouter: Partial<FactoryComputeRouter> = {
      verifyProject: vi.fn(async (req: { readonly files: ReadonlyArray<{ readonly path: string }> }) => {
        // Simulate real tsc: fail with TS2307 if page.tsx exists without HeroSection & AboutSection!
        const paths = new Set(req.files.map((f) => f.path));
        if (
          paths.has('src/app/page.tsx') &&
          (!paths.has('src/components/sections/HeroSection.tsx') ||
            !paths.has('src/components/sections/AboutSection.tsx'))
        ) {
          return {
            tier: 'webcontainer' as const,
            status: 'failed' as const,
            verified: false,
            exitCode: 2,
            stdout: '',
            stderr:
              "src/app/page.tsx(1,29): error TS2307: Cannot find module '@/components/sections/HeroSection'.",
            syntaxErrorFiles: [],
            durationMs: 10,
          };
        }
        return {
          tier: 'webcontainer' as const,
          status: 'verified' as const,
          verified: true,
          exitCode: 0,
          stdout: 'ok',
          stderr: '',
          syntaxErrorFiles: [],
          durationMs: 10,
        };
      }),
    };

    TestBed.configureTestingModule({
      providers: [
        FactoryOrchestratorService,
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: FactoryPersistenceService, useValue: persistence },
        { provide: FactoryHarnessService, useValue: harness },
        { provide: FactoryComputeRouter, useValue: computeRouter },
        { provide: SandboxBridgeService, useValue: { health: signal(null) } },
        { provide: LiteRtLmEngineService, useValue: {} },
        { provide: FACTORY_LLM_ADAPTER, useValue: llmAdapter },
      ],
    });

    const orchestrator = TestBed.inject(FactoryOrchestratorService);
    const resumed = await orchestrator.resumeProject(project.id, { tddEnabled: false });

    expect(resumed.status).toBe('completed');
    // Components were generated BEFORE src/app/page.tsx!
    expect(generatedOrder).toEqual([
      'src/components/sections/HeroSection.tsx',
      'src/components/sections/AboutSection.tsx',
      'src/app/page.tsx',
    ]);

    // Persisted tasks kept stable IDs & displayKeys and all completed cleanly
    expect(persistedTasks.map((t) => t.displayKey)).toEqual(['T-01', 'T-03', 'T-04', 'T-02']);
    expect(persistedTasks.every((t) => t.status === 'done')).toBe(true);
  });

  it('ranks directory-based types/models and top-level utils/lib before components, layouts, and pages, and ignores commented/string-literal imports', () => {
    // Directory-based types/models and top-level utils/lib must rank before components (3-4), layouts (6), and pages (7)
    expect(getBlueprintLayerRank('src/types/menu.ts')).toBeLessThan(getBlueprintLayerRank('src/components/Hero.tsx'));
    expect(getBlueprintLayerRank('src/models/coffee.ts')).toBeLessThan(getBlueprintLayerRank('src/components/Hero.tsx'));
    expect(getBlueprintLayerRank('src/utils.ts')).toBeLessThan(getBlueprintLayerRank('src/components/Hero.tsx'));
    expect(getBlueprintLayerRank('src/lib.ts')).toBeLessThan(getBlueprintLayerRank('src/components/Hero.tsx'));
    expect(getBlueprintLayerRank('src/components/Hero.tsx')).toBeLessThan(getBlueprintLayerRank('src/app/layout.tsx'));
    expect(getBlueprintLayerRank('src/app/layout.tsx')).toBeLessThan(getBlueprintLayerRank('src/app/page.jsx'));

    const known = new Set([
      'src/components/HeroSection.tsx',
      'src/components/Fake.tsx',
      'src/components/Real.tsx',
    ]);
    const source = [
      `// import { Fake } from '@/components/Fake';`,
      `/* import { HeroSection } from '@/components/HeroSection'; */`,
      `import { Real } from '@/components/Real';`,
      `export const copy = "Roasted from '@/components/HeroSection'";`,
      `export default function Page() { return <Real />; }`,
    ].join('\n');

    expect(extractBlueprintImportDeps('src/app/page.tsx', source, known)).toEqual([
      'src/components/Real.tsx',
    ]);

    // Unresolved hallucinated @/... import is detected even if not in blueprint paths
    expect(
      hasUnresolvedInternalImports(
        'src/app/page.tsx',
        `import { HeroSection } from '@/components/sections/HeroSection';\nexport default function Page() { return <HeroSection />; }`,
        new Set(['src/lib/data.ts', 'src/app/page.tsx']),
      ),
    ).toBe(true);
    expect(
      hasUnresolvedInternalImports(
        'src/app/page.tsx',
        `import { SITE_NAME } from '@/lib/data';\nexport default function Page() { return <h1>{SITE_NAME}</h1>; }`,
        new Set(['src/lib/data.ts', 'src/app/page.tsx']),
      ),
    ).toBe(false);
  });

  it('reorderPendingBlueprintAndTasks preserves done prefix using currentStartIndex when tasks only contain non-blueprint rows', () => {
    const blueprint: FactoryBlueprintDag = {
      files: [
        { path: 'src/types/menu.ts', language: 'typescript', purpose: 'Types', dependencies: [] },
        { path: 'src/app/page.tsx', language: 'tsx', purpose: 'Page', dependencies: ['src/types/menu.ts'] },
        { path: 'src/components/MenuCard.tsx', language: 'tsx', purpose: 'Card', dependencies: ['src/types/menu.ts'] },
      ],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    };
    const qaOnlyTask: FactoryTaskRecord = {
      id: 'task:p-legacy:qa-verify',
      projectId: 'p-legacy',
      displayKey: 'T-01',
      title: 'QA Verification',
      description: 'Verify',
      status: 'todo',
      priority: 'high',
      assigneeRole: 'qa_engineer',
      phase: 'verification',
      linkedFilePaths: [],
      dependsOnTaskIds: [],
      acceptanceCriteria: [],
      qaAttempts: 0,
      position: 0,
      createdAt: 1,
      updatedAt: 1,
    };

    const res = reorderPendingBlueprintAndTasks({
      blueprint,
      tasks: [qaOnlyTask],
      currentStartIndex: 1,
    });

    expect(res.reordered).toBe(true);
    expect(res.firstPendingFileIndex).toBe(1);
    expect(res.blueprint.files.map((f) => f.path)).toEqual([
      'src/types/menu.ts',
      'src/components/MenuCard.tsx',
      'src/app/page.tsx',
    ]);
  });

  it('tryDeterministicSelfCheckAutoFix resolves ReferenceError: Header is not defined without an LLM turn', async () => {
    const project = makeProject({ id: 'proj-missing-import-autofix' });
    const { orchestrator, store, llmRequests } = setupOrchestrator({
      project,
      responses: [],
      verifyFn: async () => ({
        tier: 'webcontainer',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: '',
        stderr: '',
        durationMs: 1,
        syntaxErrorFiles: [],
      }),
    });

    const headerFile: FactoryFileRecord = {
      id: `file:${project.id}:src/components/layout/Header.tsx`,
      projectId: project.id,
      path: 'src/components/layout/Header.tsx',
      language: 'tsx',
      content: 'export default function Header() { return <header>Cafe</header>; }\n',
      astStatus: 'valid',
      verified: true,
      updatedAt: 1,
    };
    const pageFile: FactoryFileRecord = {
      id: `file:${project.id}:src/app/page.tsx`,
      projectId: project.id,
      path: 'src/app/page.tsx',
      language: 'tsx',
      content: 'export default function HomePage() { return <main><Header /></main>; }\n',
      astStatus: 'valid',
      verified: false,
      updatedAt: 1,
    };
    store.files.set(`${project.id}:${headerFile.path}`, headerFile);
    store.files.set(`${project.id}:${pageFile.path}`, pageFile);

    const autoFix = await (orchestrator as any).tryDeterministicSelfCheckAutoFix({
      projectId: project.id,
      verifyRes: {
        tier: 'webcontainer',
        status: 'failed',
        verified: false,
        exitCode: 1,
        stdout: '',
        stderr: '',
        durationMs: 5,
        syntaxErrorFiles: [],
        runtimeCheck: {
          ok: false,
          entryPath: 'src/app/page.tsx',
          errors: ['ReferenceError: Header is not defined at HomePage'],
          consoleErrors: [],
        },
      },
      appFiles: [headerFile, pageFile],
      fallbackTargetPath: 'src/app/page.tsx',
      blueprint: {
        files: [
          { path: 'src/components/layout/Header.tsx', language: 'tsx', purpose: 'Header', dependencies: [] },
          {
            path: 'src/app/page.tsx',
            language: 'tsx',
            purpose: 'Home page',
            dependencies: ['src/components/layout/Header.tsx'],
          },
        ],
        interfaces: [],
        verificationCommand: 'npx tsc --noEmit',
        decisions: [],
      },
    });

    expect(autoFix.fixed).toBe(true);
    expect(llmRequests.length).toBe(0);
    const updatedPage = store.files.get(`${project.id}:${pageFile.path}`);
    expect(updatedPage?.content).toContain("import Header from '@/components/layout/Header';");
  });

  it('saveFactoryFile post-write normalizer and resume sweep dedupe duplicate layout.tsx imports', async () => {
    const project = makeProject({ id: 'proj-dedupe-imports', status: 'paused', currentPhase: 'coding' });
    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: [],
      verifyFn: async () => ({
        tier: 'webcontainer',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: '',
        stderr: '',
        durationMs: 1,
        syntaxErrorFiles: [],
      }),
    });

    const dupLayout = [
      'import type { Metadata } from "next";',
      'import type { Metadata } from "next";',
      'import "./globals.css";',
      'import "./globals.css";',
      '',
      'export const metadata: Metadata = { title: "Cafe" };',
      'export default function RootLayout({ children }: { children: React.ReactNode }) {',
      '  return <html><body>{children}</body></html>;',
      '}',
    ].join('\n');

    // 1. Post-write normalizer on saveFactoryFile
    const saved = await (orchestrator as any).saveFactoryFile(
      project.id,
      'src/app/page.tsx',
      'tsx',
      dupLayout,
      'valid',
      false,
    );
    expect(saved.content.match(/import type \{ Metadata \} from "next";/g)?.length).toBe(1);
    expect(saved.content.match(/import "\.\/globals\.css";/g)?.length).toBe(1);

    // 2. Resume-time sweep cleans already-persisted layout.tsx
    const persistedLayout: FactoryFileRecord = {
      id: `file:${project.id}:src/app/layout.tsx`,
      projectId: project.id,
      path: 'src/app/layout.tsx',
      language: 'tsx',
      content: dupLayout,
      astStatus: 'syntax_error',
      verified: false,
      updatedAt: 1,
    };
    store.files.set(`${project.id}:${persistedLayout.path}`, persistedLayout);

    await (orchestrator as any).sweepWorkspaceDuplicateImportsOnResume(project.id);
    const cleaned = store.files.get(`${project.id}:${persistedLayout.path}`);
    expect(cleaned?.content.match(/import type \{ Metadata \} from "next";/g)?.length).toBe(1);
    expect(cleaned?.content.match(/import "\.\/globals\.css";/g)?.length).toBe(1);
  });

  it('attributes runtime ReferenceError at a child component to that child file instead of entryPath, and resumeProject sweeps persisted duplicate layout imports end-to-end', async () => {
    const project = makeProject({
      id: 'proj-resume-sweep-e2e',
      status: 'paused',
      currentPhase: 'verification',
    });
    const blueprint: FactoryBlueprintDag = {
      files: [
        { path: 'src/components/ui/Button.tsx', language: 'tsx', purpose: 'Button', dependencies: [] },
        {
          path: 'src/components/sections/HeroSection.tsx',
          language: 'tsx',
          purpose: 'Hero',
          dependencies: ['src/components/ui/Button.tsx'],
        },
        { path: 'src/app/layout.tsx', language: 'tsx', purpose: 'Layout', dependencies: [] },
        {
          path: 'src/app/page.tsx',
          language: 'tsx',
          purpose: 'Home',
          dependencies: ['src/components/sections/HeroSection.tsx'],
        },
      ],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    };

    const { orchestrator, store } = setupOrchestrator({
      project,
      responses: ['# README\n'],
      verifyFn: async () => ({
        tier: 'webcontainer',
        status: 'verified',
        verified: true,
        exitCode: 0,
        stdout: 'ok',
        stderr: '',
        durationMs: 1,
        syntaxErrorFiles: [],
      }),
    });

    const buttonFile: FactoryFileRecord = {
      id: `file:${project.id}:src/components/ui/Button.tsx`,
      projectId: project.id,
      path: 'src/components/ui/Button.tsx',
      language: 'tsx',
      content: 'export default function Button() { return <button>Go</button>; }\n',
      astStatus: 'valid',
      verified: true,
      updatedAt: 1,
    };
    const heroFile: FactoryFileRecord = {
      id: `file:${project.id}:src/components/sections/HeroSection.tsx`,
      projectId: project.id,
      path: 'src/components/sections/HeroSection.tsx',
      language: 'tsx',
      content: 'export default function HeroSection() { return <section><Button /></section>; }\n',
      astStatus: 'valid',
      verified: true,
      updatedAt: 1,
    };
    const pageFile: FactoryFileRecord = {
      id: `file:${project.id}:src/app/page.tsx`,
      projectId: project.id,
      path: 'src/app/page.tsx',
      language: 'tsx',
      content:
        "import HeroSection from '@/components/sections/HeroSection';\nexport default function HomePage() { return <main><HeroSection /></main>; }\n",
      astStatus: 'valid',
      verified: true,
      updatedAt: 1,
    };
    const dupLayoutFile: FactoryFileRecord = {
      id: `file:${project.id}:src/app/layout.tsx`,
      projectId: project.id,
      path: 'src/app/layout.tsx',
      language: 'tsx',
      content: [
        'import type { Metadata } from "next";',
        'import type { Metadata } from "next";',
        'export const metadata: Metadata = { title: "Cafe" };',
        'export default function RootLayout({ children }: { children: React.ReactNode }) {',
        '  return <html><body>{children}</body></html>;',
        '}',
      ].join('\n'),
      astStatus: 'syntax_error',
      verified: false,
      updatedAt: 1,
    };

    for (const f of [buttonFile, heroFile, pageFile, dupLayoutFile]) {
      store.files.set(`${project.id}:${f.path}`, f);
    }

    // 1. Child-component ReferenceError fixes HeroSection.tsx, not src/app/page.tsx
    const autoFix = await (orchestrator as any).tryDeterministicSelfCheckAutoFix({
      projectId: project.id,
      verifyRes: {
        tier: 'webcontainer',
        status: 'failed',
        verified: false,
        exitCode: 1,
        stdout: '',
        stderr: '',
        durationMs: 5,
        syntaxErrorFiles: [],
        runtimeCheck: {
          ok: false,
          entryPath: 'src/app/page.tsx',
          errors: ['ReferenceError: Button is not defined at HeroSection'],
          consoleErrors: [],
        },
      },
      appFiles: [buttonFile, heroFile, pageFile, dupLayoutFile],
      fallbackTargetPath: 'src/app/page.tsx',
      blueprint,
    });

    expect(autoFix.fixed).toBe(true);
    expect(store.files.get(`${project.id}:src/components/sections/HeroSection.tsx`)?.content).toContain(
      "import Button from '@/components/ui/Button';",
    );
    expect(store.files.get(`${project.id}:src/app/page.tsx`)?.content).not.toContain('Button');

    // 2. End-to-end resumeProject sweeps persisted duplicate imports in src/app/layout.tsx
    store.checkpoints.push({
      id: 'cp-paused-layout-dup',
      projectId: project.id,
      phase: 'verification',
      nodeId: null,
      state: {
        blueprint,
        nextFileIndex: 4,
        devFixAttempts: 0,
        qaAttempts: 0,
        pendingDeveloperFix: false,
      },
      createdAt: Date.now(),
    });

    const resumed = await orchestrator.resumeProject(project.id, { tddEnabled: false });
    expect(resumed.status).toBe('completed');
    const sweptLayout = store.files.get(`${project.id}:src/app/layout.tsx`);
    expect(sweptLayout?.content.match(/import type \{ Metadata \} from "next";/g)?.length).toBe(1);
    expect(sweptLayout?.astStatus).toBe('valid');
  });

  it('Round 7: resume sweep strips stray fences/line gutters and fix statechart reroutes ReferenceError at Header to Header.tsx with src/lib/* digest', async () => {
    const project = makeProject({
      id: 'proj-round7-e2e',
      status: 'paused',
      currentPhase: 'coding',
    });
    const blueprint: FactoryBlueprintDag = {
      files: [
        { path: 'src/lib/utils.ts', language: 'typescript', purpose: 'Utilities', dependencies: [] },
        {
          path: 'src/components/layout/Header.tsx',
          language: 'tsx',
          purpose: 'Header',
          dependencies: ['src/lib/utils.ts'],
        },
        {
          path: 'src/app/page.tsx',
          language: 'tsx',
          purpose: 'Home page',
          dependencies: ['src/components/layout/Header.tsx'],
        },
      ],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    };

    let verifyCalls = 0;
    const { orchestrator, store, llmRequests } = setupOrchestrator({
      project,
      responses: [
        JSON.stringify({
          action: 'patch_file',
          path: 'src/components/layout/Header.tsx',
          search: "const cls = getThemeClasses('dark');",
          replace: "const cls = 'bg-slate-900 text-white';",
          bugLesson: 'Replaced non-existent getThemeClasses helper with inline Tailwind classes.',
        }),
      ],
      verifyFn: async () => {
        verifyCalls++;
        const header = store.files.get(`${project.id}:src/components/layout/Header.tsx`)?.content ?? '';
        if (header.includes('getThemeClasses')) {
          return {
            tier: 'webcontainer',
            status: 'failed',
            verified: false,
            exitCode: 1,
            stdout: '',
            stderr: '',
            durationMs: 5,
            syntaxErrorFiles: [],
            runtimeCheck: {
              ok: false,
              entryPath: 'src/app/page.tsx',
              errors: ['ReferenceError: getThemeClasses is not defined at Header'],
              consoleErrors: [],
              durationMs: 5,
            },
          };
        }
        return {
          tier: 'webcontainer',
          status: 'verified',
          verified: true,
          exitCode: 0,
          stdout: 'ok',
          stderr: '',
          durationMs: 2,
          syntaxErrorFiles: [],
          runtimeCheck: {
            ok: true,
            entryPath: 'src/app/page.tsx',
            errors: [],
            consoleErrors: [],
            durationMs: 2,
          },
        };
      },
    });

    // Seed workspace: page.tsx has stray fence + line numbers, Header.tsx calls unknown getThemeClasses()
    store.files.set(`${project.id}:src/lib/utils.ts`, {
      id: `file:${project.id}:src/lib/utils.ts`,
      projectId: project.id,
      path: 'src/lib/utils.ts',
      language: 'typescript',
      content: 'export function cn(...xs: string[]) { return xs.filter(Boolean).join(" "); }\nexport const SITE_NAME = "Roast";\n',
      astStatus: 'valid',
      verified: true,
      updatedAt: 1,
    });
    store.files.set(`${project.id}:src/components/layout/Header.tsx`, {
      id: `file:${project.id}:src/components/layout/Header.tsx`,
      projectId: project.id,
      path: 'src/components/layout/Header.tsx',
      language: 'tsx',
      content: [
        '"use client";',
        'export default function Header() {',
        "  const cls = getThemeClasses('dark');",
        '  return <header className={cls}>Roast</header>;',
        '}',
      ].join('\n'),
      astStatus: 'valid',
      verified: true,
      updatedAt: 1,
    });
    store.files.set(`${project.id}:src/app/page.tsx`, {
      id: `file:${project.id}:src/app/page.tsx`,
      projectId: project.id,
      path: 'src/app/page.tsx',
      language: 'tsx',
      content: [
        '  1| import Header from "@/components/layout/Header";',
        '  2| export default function HomePage() {',
        '  3|   return <main><Header /></main>;',
        '  4| }',
        '  5| ```',
      ].join('\n'),
      astStatus: 'syntax_error',
      verified: false,
      updatedAt: 1,
    });

    // 1. Resume sweep strips line-number gutters & stray ``` fence from src/app/page.tsx
    await (orchestrator as any).sweepWorkspaceDuplicateImportsOnResume(project.id);
    const cleanedPage = store.files.get(`${project.id}:src/app/page.tsx`);
    expect(cleanedPage?.content).not.toContain('```');
    expect(cleanedPage?.content).not.toMatch(/^\s*\d+\|/m);
    expect(cleanedPage?.content).toContain('export default function HomePage()');

    // 2. Fix statechart on paused target src/app/page.tsx reroutes to Header.tsx, passes src/lib/* digest, edits Header.tsx, and re-verifies
    const selfCheck = await (orchestrator as any).runDeveloperSelfCheckLoop({
      project,
      blueprint,
      targetFile: blueprint.files[2], // src/app/page.tsx
      linkedTask: null,
      taskTestPaths: [],
      initialAttempts: 0,
      rlmEnabled: false,
      signal: new AbortController().signal,
    });

    expect(selfCheck.passed).toBe(true);
    expect(verifyCalls).toBe(2);
    expect(llmRequests.length).toBe(1);
    const promptText = llmRequests[0].messages.map((m) => m.content).join('\n');
    expect(promptText).toContain('TARGET FILE: src/components/layout/Header.tsx');
    expect(promptText).toContain('`getThemeClasses`');
    expect(promptText).toContain('src/lib/utils.ts');
    expect(promptText).toContain('cn, SITE_NAME');
    const updatedHeader = store.files.get(`${project.id}:src/components/layout/Header.tsx`);
    expect(updatedHeader?.content).not.toContain('getThemeClasses');
    expect(updatedHeader?.content).toContain("const cls = 'bg-slate-900 text-white';");
  });

  it('auto-stubs hallucinated helper in src/lib/utils.ts after a patch introduces a new missing helper (GUARDRAIL auto-stub)', async () => {
    const store: InMemoryStore = {
      projects: new Map(),
      checkpoints: [],
      artifacts: [],
      files: new Map(),
      metrics: [],
      episodicNotes: [],
    };
    const project = makeProject({ id: 'proj-autostub', status: 'running', currentPhase: 'coding' });
    store.projects.set(project.id, project);

    const blueprint: FactoryBlueprintDag = {
      files: [
        { path: 'src/lib/utils.ts', language: 'typescript', purpose: 'Utils', dependencies: [] },
        { path: 'src/components/layout/Header.tsx', language: 'tsx', purpose: 'Header', dependencies: ['src/lib/utils.ts'] },
        { path: 'src/app/page.tsx', language: 'tsx', purpose: 'Home page', dependencies: ['src/components/layout/Header.tsx'] },
      ],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    };

    const seedFile = (path: string, language: string, content: string) => {
      store.files.set(`${project.id}:${path}`, {
        id: `file-${path}`,
        projectId: project.id,
        path,
        language,
        content,
        astStatus: 'valid',
        verified: false,
        updatedAt: Date.now(),
      });
    };

    seedFile('src/lib/utils.ts', 'typescript', 'export function cn(...a: string[]) { return a.join(" "); }\n');
    seedFile(
      'src/components/layout/Header.tsx',
      'tsx',
      '"use client";\nexport default function Header() {\n  const { container, nav } = getThemeClasses("dark");\n  return <header className={`${container} ${nav}`}>Roast</header>;\n}\n',
    );
    seedFile(
      'src/app/page.tsx',
      'tsx',
      'import Header from "@/components/layout/Header";\nexport default function HomePage() {\n  return <main><Header /></main>;\n}\n',
    );

    const llmAdapter: FactoryLlmAdapter = {
      ensureModelReady: vi.fn(async () => undefined),
      // Simulate Gemma 2B hallucinating a brand-new helper name `useThemeClasses` instead of removing it
      complete: vi.fn(async () =>
        makeCompletion(
          JSON.stringify({
            action: 'patch_file',
            path: 'src/components/layout/Header.tsx',
            search: 'const { container, nav } = getThemeClasses("dark");',
            replace: 'const { container, nav } = useThemeClasses("dark");',
          }),
        ),
      ),
      flushConversation: vi.fn(async () => undefined),
    };

    const persistence = createInMemoryPersistence(store);
    const harness = createMockHarness(store);
    const computeRouter: Partial<FactoryComputeRouter> = {
      verifyDeveloperSmokeCheck: vi.fn(async (req: { readonly files: readonly { readonly path: string; readonly content: string }[] }) => {
        const header = req.files.find((f) => f.path === 'src/components/layout/Header.tsx');
        const utils = req.files.find((f) => f.path === 'src/lib/utils.ts');
        if (header?.content.includes('getThemeClasses(')) {
          return {
            tier: 'webcontainer' as const,
            status: 'failed' as const,
            verified: false,
            exitCode: 1,
            commandExitCode: 0,
            stdout: '',
            stderr: '[Runtime Verification Errors]\nReferenceError: getThemeClasses is not defined at Header',
            syntaxErrorFiles: [],
            runtimeCheck: {
              ok: false,
              entryPath: 'src/app/page.tsx',
              errors: ['ReferenceError: getThemeClasses is not defined at Header'],
              consoleErrors: [],
              durationMs: 5,
            },
            durationMs: 10,
          };
        }
        if (
          header?.content.includes('useThemeClasses(') &&
          (!utils?.content.includes('export function useThemeClasses') ||
            !header.content.includes("import { useThemeClasses } from '@/lib/utils'"))
        ) {
          return {
            tier: 'webcontainer' as const,
            status: 'failed' as const,
            verified: false,
            exitCode: 1,
            commandExitCode: 0,
            stdout: '',
            stderr: '[Runtime Verification Errors]\nReferenceError: useThemeClasses is not defined at Header',
            syntaxErrorFiles: [],
            runtimeCheck: {
              ok: false,
              entryPath: 'src/app/page.tsx',
              errors: ['ReferenceError: useThemeClasses is not defined at Header'],
              consoleErrors: [],
              durationMs: 5,
            },
            durationMs: 10,
          };
        }
        return {
          tier: 'webcontainer' as const,
          status: 'verified' as const,
          verified: true,
          exitCode: 0,
          commandExitCode: 0,
          stdout: 'ok',
          stderr: '',
          syntaxErrorFiles: [],
          runtimeCheck: { ok: true, entryPath: 'src/app/page.tsx', errors: [], consoleErrors: [], durationMs: 5 },
          durationMs: 10,
        };
      }),
    };

    TestBed.configureTestingModule({
      providers: [
        FactoryOrchestratorService,
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: FactoryPersistenceService, useValue: persistence },
        { provide: FactoryHarnessService, useValue: harness },
        { provide: FactoryComputeRouter, useValue: computeRouter },
        { provide: SandboxBridgeService, useValue: { health: signal(null) } },
        { provide: LiteRtLmEngineService, useValue: {} },
        { provide: FACTORY_LLM_ADAPTER, useValue: llmAdapter },
      ],
    });

    const orchestrator = TestBed.inject(FactoryOrchestratorService);
    const events: string[] = [];
    orchestrator.events$.subscribe((ev) => events.push(ev.message));

    const selfCheck = await (orchestrator as any).runDeveloperSelfCheckLoop({
      project,
      blueprint,
      targetFile: blueprint.files[2],
      linkedTask: null,
      taskTestPaths: [],
      initialAttempts: 0,
      rlmEnabled: false,
      signal: new AbortController().signal,
    });

    expect(selfCheck.passed).toBe(true);
    expect(llmAdapter.complete).toHaveBeenCalledTimes(1);
    const updatedUtils = store.files.get(`${project.id}:src/lib/utils.ts`);
    const updatedHeader = store.files.get(`${project.id}:src/components/layout/Header.tsx`);
    expect(updatedUtils?.content).toContain(
      'export function useThemeClasses(..._args: any[]): { container: string; nav: string }',
    );
    expect(updatedHeader?.content).toContain("import { useThemeClasses } from '@/lib/utils';");
    expect(events.some((m) => m.includes('GUARDRAIL auto-stub'))).toBe(true);
  });

  it('deterministically auto-fixes locatable React #31 object-child renders without spending an LLM turn', async () => {
    const store: InMemoryStore = {
      projects: new Map(),
      checkpoints: [],
      artifacts: [],
      files: new Map(),
      metrics: [],
      episodicNotes: [],
    };
    const project = makeProject({ id: 'proj-r31', status: 'running', currentPhase: 'coding' });
    store.projects.set(project.id, project);

    const blueprint: FactoryBlueprintDag = {
      files: [{ path: 'src/app/page.tsx', language: 'tsx', purpose: 'Home', dependencies: [] }],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    };
    store.files.set(`${project.id}:src/app/page.tsx`, {
      id: 'file-page',
      projectId: project.id,
      path: 'src/app/page.tsx',
      language: 'tsx',
      content: [
        'const items = [',
        "  { title: 'Espresso', content: 'Bold' },",
        '];',
        'export default function HomePage() {',
        '  return <main>{items.map((item, i) => <div key={i}>{item}</div>)}</main>;',
        '}',
      ].join('\n'),
      astStatus: 'valid',
      verified: false,
      updatedAt: Date.now(),
    });

    const llmAdapter: FactoryLlmAdapter = {
      ensureModelReady: vi.fn(async () => undefined),
      complete: vi.fn(async () => makeCompletion('should not be called')),
      flushConversation: vi.fn(async () => undefined),
    };
    const persistence = createInMemoryPersistence(store);
    const harness = createMockHarness(store);
    const computeRouter: Partial<FactoryComputeRouter> = {
      verifyDeveloperSmokeCheck: vi.fn(async (req: { readonly files: readonly { readonly path: string; readonly content: string }[] }) => {
        const page = req.files.find((f) => f.path === 'src/app/page.tsx');
        if (page?.content.includes('>{item}<')) {
          return {
            tier: 'webcontainer' as const,
            status: 'failed' as const,
            verified: false,
            exitCode: 1,
            commandExitCode: 0,
            stdout: '',
            stderr:
              '[Runtime Verification Errors]\nObjects are not valid as a React child (found: object with keys {title, content}).',
            syntaxErrorFiles: [],
            runtimeCheck: {
              ok: false,
              entryPath: 'src/app/page.tsx',
              errors: ['Objects are not valid as a React child (found: object with keys {title, content}).'],
              consoleErrors: [],
              durationMs: 5,
            },
            durationMs: 10,
          };
        }
        return {
          tier: 'webcontainer' as const,
          status: 'verified' as const,
          verified: true,
          exitCode: 0,
          commandExitCode: 0,
          stdout: 'ok',
          stderr: '',
          syntaxErrorFiles: [],
          runtimeCheck: { ok: true, entryPath: 'src/app/page.tsx', errors: [], consoleErrors: [], durationMs: 5 },
          durationMs: 10,
        };
      }),
    };

    TestBed.configureTestingModule({
      providers: [
        FactoryOrchestratorService,
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: FactoryPersistenceService, useValue: persistence },
        { provide: FactoryHarnessService, useValue: harness },
        { provide: FactoryComputeRouter, useValue: computeRouter },
        { provide: SandboxBridgeService, useValue: { health: signal(null) } },
        { provide: LiteRtLmEngineService, useValue: {} },
        { provide: FACTORY_LLM_ADAPTER, useValue: llmAdapter },
      ],
    });

    const orchestrator = TestBed.inject(FactoryOrchestratorService);
    const selfCheck = await (orchestrator as any).runDeveloperSelfCheckLoop({
      project,
      blueprint,
      targetFile: blueprint.files[0],
      linkedTask: null,
      taskTestPaths: [],
      initialAttempts: 0,
      rlmEnabled: false,
      signal: new AbortController().signal,
    });

    expect(selfCheck.passed).toBe(true);
    expect(llmAdapter.complete).not.toHaveBeenCalled();
    const updatedPage = store.files.get(`${project.id}:src/app/page.tsx`);
    expect(updatedPage?.content).toContain('{item.title}');
    expect(updatedPage?.content).toContain('{item.content}');
  });

  it('gracefully degrades runtime-preview-only failures (TS passed) to done-with-warning and continues to next task, while hard-pausing TS errors', async () => {
    const store: InMemoryStore = {
      projects: new Map(),
      checkpoints: [],
      artifacts: [],
      files: new Map(),
      metrics: [],
      episodicNotes: [],
    };
    const project = makeProject({ id: 'proj-degrade', status: 'running', currentPhase: 'coding' });
    store.projects.set(project.id, project);

    const blueprint: FactoryBlueprintDag = {
      files: [
        { path: 'src/app/page.tsx', language: 'tsx', purpose: 'Home page', dependencies: [] },
        { path: 'src/components/Footer.tsx', language: 'tsx', purpose: 'Footer', dependencies: [] },
      ],
      interfaces: [],
      verificationCommand: 'npx tsc --noEmit',
      decisions: [],
    };
    const prd = {
      goals: ['Ship site'],
      userStories: ['User views page'],
      acceptanceCriteria: ['Builds cleanly'],
      constraints: [],
    };

    let persistedTasks: FactoryTaskRecord[] = [
      {
        id: 't-1',
        projectId: project.id,
        displayKey: 'T-07',
        title: 'Build page',
        description: 'Build src/app/page.tsx',
        status: 'todo',
        priority: 'high',
        assigneeRole: 'engineer',
        phase: 'coding',
        linkedFilePaths: ['src/app/page.tsx'],
        dependsOnTaskIds: [],
        acceptanceCriteria: [],
        qaAttempts: 0,
        position: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 't-2',
        projectId: project.id,
        displayKey: 'T-08',
        title: 'Build footer',
        description: 'Build src/components/Footer.tsx',
        status: 'todo',
        priority: 'medium',
        assigneeRole: 'engineer',
        phase: 'coding',
        linkedFilePaths: ['src/components/Footer.tsx'],
        dependsOnTaskIds: [],
        acceptanceCriteria: [],
        qaAttempts: 0,
        position: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ];

    const llmAdapter: FactoryLlmAdapter = {
      ensureModelReady: vi.fn(async () => undefined),
      complete: vi.fn(async (req: { readonly messages: readonly { readonly content: unknown }[] }) => {
        const text = req.messages
          .map((m: { readonly content: unknown }) => (typeof m.content === 'string' ? m.content : ''))
          .join('\n');
        if (text.includes('src/components/Footer.tsx')) {
          return makeCompletion('```tsx\nexport function Footer() { return <footer>Footer</footer>; }\n```');
        }
        return makeCompletion('```tsx\nexport default function HomePage() { return <main>Home</main>; }\n```');
      }),
      flushConversation: vi.fn(async () => undefined),
    };

    const basePersistence = createInMemoryPersistence(store);
    const persistence = {
      ...basePersistence,
      listTasks: vi.fn(async () => persistedTasks),
      upsertTasks: vi.fn(async (next: readonly FactoryTaskRecord[]) => {
        persistedTasks = [...next];
      }),
      updateTaskStatus: vi.fn(
        async (params: {
          readonly id: string;
          readonly status: FactoryTaskRecord['status'];
          readonly assigneeRole?: FactoryTaskRecord['assigneeRole'];
          readonly lastAgentNote?: string;
          readonly qaAttempts?: number;
        }) => {
          let updated: FactoryTaskRecord | undefined;
          persistedTasks = persistedTasks.map((t) => {
            if (t.id !== params.id) return t;
            updated = {
              ...t,
              status: params.status,
              assigneeRole: params.assigneeRole ?? t.assigneeRole,
              lastAgentNote: params.lastAgentNote ?? t.lastAgentNote,
              qaAttempts: params.qaAttempts ?? t.qaAttempts,
            };
            return updated;
          });
          return updated ?? persistedTasks[0];
        },
      ),
    };
    const harness = createMockHarness(store);
    const computeRouter: Partial<FactoryComputeRouter> = {
      verifyDeveloperSmokeCheck: vi.fn(async (req: { readonly targetFilePath?: string }) => {
        if (req.targetFilePath === 'src/app/page.tsx') {
          // TS passed (commandExitCode 0), persistent unlocatable runtime-only error
          return {
            tier: 'webcontainer' as const,
            status: 'failed' as const,
            verified: false,
            exitCode: 1,
            commandExitCode: 0,
            stdout: '',
            stderr: '[Runtime Verification Errors]\nTypeError: Cannot read properties of undefined (reading "theme")',
            syntaxErrorFiles: [],
            runtimeCheck: {
              ok: false,
              entryPath: 'src/app/page.tsx',
              errors: ['TypeError: Cannot read properties of undefined (reading "theme")'],
              consoleErrors: [],
              durationMs: 5,
            },
            durationMs: 10,
          };
        }
        return {
          tier: 'webcontainer' as const,
          status: 'verified' as const,
          verified: true,
          exitCode: 0,
          commandExitCode: 0,
          stdout: 'ok',
          stderr: '',
          syntaxErrorFiles: [],
          runtimeCheck: { ok: true, entryPath: 'src/app/page.tsx', errors: [], consoleErrors: [], durationMs: 5 },
          durationMs: 10,
        };
      }),
      verifyProject: vi.fn(async () => ({
        tier: 'webcontainer' as const,
        status: 'verified' as const,
        verified: true,
        exitCode: 0,
        commandExitCode: 0,
        stdout: 'ok',
        stderr: '',
        syntaxErrorFiles: [],
        runtimeCheck: { ok: true, entryPath: 'src/app/page.tsx', errors: [], consoleErrors: [], durationMs: 5 },
        durationMs: 10,
      })),
    };

    TestBed.configureTestingModule({
      providers: [
        FactoryOrchestratorService,
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: FactoryPersistenceService, useValue: persistence },
        { provide: FactoryHarnessService, useValue: harness },
        { provide: FactoryComputeRouter, useValue: computeRouter },
        { provide: SandboxBridgeService, useValue: { health: signal(null) } },
        { provide: LiteRtLmEngineService, useValue: {} },
        { provide: FACTORY_LLM_ADAPTER, useValue: llmAdapter },
      ],
    });

    const orchestrator = TestBed.inject(FactoryOrchestratorService);
    orchestrator.tasks.set(persistedTasks);
    const events: string[] = [];
    orchestrator.events$.subscribe((ev) => events.push(ev.message));

    const codingRes = await (orchestrator as any).runTaskByTaskPipeline({
      project,
      blueprint,
      targetFiles: blueprint.files,
      state: { prd, blueprint, nextFileIndex: 0, qaAttempts: 0 },
      signal: new AbortController().signal,
      enablePrefixCache: false,
      rlmEnabled: false,
      tddEnabled: false,
    });

    expect(codingRes.paused).toBe(false);
    expect(persistedTasks[0].status).toBe('done');
    expect(persistedTasks[0].lastAgentNote).toContain('Done with runtime warning');
    expect(persistedTasks[1].status).toBe('done');
    expect(events.some((m) => m.includes('GUARDRAIL done-with-warning'))).toBe(true);
    expect(store.files.has(`${project.id}:src/components/Footer.tsx`)).toBe(true);

    // Contrast: a real TS error MUST still hard-pause and block the task
    (computeRouter.verifyDeveloperSmokeCheck as ReturnType<typeof vi.fn>).mockResolvedValue({
      tier: 'webcontainer' as const,
      status: 'failed' as const,
      verified: false,
      exitCode: 1,
      commandExitCode: 1,
      stdout: '',
      stderr: "src/app/page.tsx(2,10): error TS2304: Cannot find name 'MissingSym'.",
      syntaxErrorFiles: [],
      runtimeCheck: {
        ok: false,
        entryPath: 'src/app/page.tsx',
        errors: ['ReferenceError: MissingSym is not defined'],
        consoleErrors: [],
        durationMs: 5,
      },
      durationMs: 10,
    });
    persistedTasks = persistedTasks.map((t) => ({ ...t, status: 'todo' as const, lastAgentNote: undefined }));
    orchestrator.tasks.set(persistedTasks);
    const tsPauseRes = await (orchestrator as any).runTaskByTaskPipeline({
      project,
      blueprint,
      targetFiles: blueprint.files,
      state: { prd, blueprint, nextFileIndex: 0, qaAttempts: 0 },
      signal: new AbortController().signal,
      enablePrefixCache: false,
      rlmEnabled: false,
      tddEnabled: false,
    });
    expect(tsPauseRes.paused).toBe(true);
    expect(persistedTasks[0].status).toBe('blocked');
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
