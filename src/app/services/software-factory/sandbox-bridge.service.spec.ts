import { TestBed } from '@angular/core/testing';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsService } from '../settings.service';
import { FACTORY_SCHEMA_SQL } from './factory-db.sql';
import {
  handleFactoryDeleteDocs,
  handleFactoryListDocs,
  handleFactorySearchDocsHybrid,
  handleFactoryUpsertDocs,
  handleFactoryUpsertProject,
} from './factory-worker-handlers';
import type { FactoryWasmKernel } from './factory-wasm-bridge';
import {
  FACTORY_DEFAULT_MODEL_ID,
  type FactoryProject,
  type SandboxCommandChunk,
} from './factory.types';
import {
  chunkMarkdownForDocs,
  DEFAULT_SANDBOX_IMAGES,
  hashFileContent,
  normalizeSandboxWorkspacePath,
  resolveSandboxImage,
  SANDBOX_FETCH_FN,
  SANDBOX_WEBSOCKET_CTOR,
  SandboxBridgeService,
  type SandboxFetchFn,
  type SandboxWebSocketLike,
} from './sandbox-bridge.service';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSseResponse(frames: readonly string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(encoder.encode(frame));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

class MockWebSocket implements SandboxWebSocketLike {
  static instances: MockWebSocket[] = [];
  readyState = 1; // OPEN
  readonly sent: unknown[] = [];
  closedWith: { code?: number; reason?: string } | null = null;
  private readonly listeners = new Map<string, Set<(ev: any) => void>>();

  constructor(readonly url: string) {
    MockWebSocket.instances.push(this);
  }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedWith = { code, reason };
    this.emit('close', { code: code ?? 1000, reason: reason ?? '' });
  }

  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (ev: any) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (ev: any) => void,
  ): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, event: any): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

const mockWasmKernel: FactoryWasmKernel = {
  loadTokenizerJson: () => ({ mode: 'fallback', vocab_size: 0, special_tokens: 0 }),
  clearTokenizer: () => undefined,
  activeTokenizerInfo: () => ({ mode: 'fallback', vocab_size: 0, special_tokens: 0 }),
  countTokens: (text: string) => Math.max(1, Math.ceil(text.length / 4)),
  truncateToTokens: (text: string, maxTokens: number) => text.slice(0, maxTokens * 4),
  packContext: () => {
    throw new Error('not used');
  },
  fuseRrf: (req) => {
    const scores = new Map<string, { score: number; vr: number | null; fr: number | null }>();
    const k = req.k ?? 60;
    for (const r of req.fts_ranks ?? []) {
      const prev = scores.get(r.id) ?? { score: 0, vr: null, fr: null };
      prev.score += 1 / (k + r.rank);
      prev.fr = r.rank;
      scores.set(r.id, prev);
    }
    for (const r of req.vector_ranks ?? []) {
      const prev = scores.get(r.id) ?? { score: 0, vr: null, fr: null };
      prev.score += 1 / (k + r.rank);
      prev.vr = r.rank;
      scores.set(r.id, prev);
    }
    return Array.from(scores.entries())
      .map(([id, v]) => ({
        id,
        score: v.score,
        vector_rank: v.vr,
        fts_rank: v.fr,
        salience_multiplier: 1,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, req.limit ?? 10);
  },
  gateCapabilities: () => {
    throw new Error('not used');
  },
  validateRlmQuery: () => {
    throw new Error('not used');
  },
  capRlmOutput: (content: string) => ({ content, tokens: Math.ceil(content.length / 4), truncated: false }),
  digestLog: () => ({
    digest: '',
    tokens: 0,
    file_pointers: [],
    error_line_count: 0,
    truncated: false,
  }),
  formatCoreMemoryXml: () => '',
  applyCoreMemoryMutation: () => ({ ok: true, content: '' }),
  computeContextBudget: () => {
    throw new Error('not used');
  },
  resolveMemGptMode: () => {
    throw new Error('not used');
  },
  parseMemGptToolCalls: () => ({ calls: [], visibleText: '' }),
  formatToolResultsObservation: () => '',
  extractSalientFactHeuristic: () => null,
  safeParseJsonObject: () => null,
  normalizeEntityName: (name: string) => name.trim().toLowerCase(),
  normalizeRelation: (relation: string) => relation.trim().toLowerCase(),
  parseMem0Pass1: () => ({ facts: [], triplets: [] }),
  normalizeMem0Pass1: () => ({ facts: [], triplets: [] }),
  parseMem0Pass2: () => ({ factOps: [], relationOps: [] }),
  normalizeMem0Pass2: () => ({ factOps: [], relationOps: [] }),
  reconcileMem0Deterministic: () => ({ factOps: [], relationOps: [] }),
  computeSalience: () => 0,
  sanitizeAndCapCheatsheet: () => {
    throw new Error('not used');
  },
  buildCuratorInput: () => {
    throw new Error('not used');
  },
  normalizeErrorSignature: (raw: string) => raw,
  selectMementoCases: () => {
    throw new Error('not used');
  },
  evaluateSkillCandidate: () => {
    throw new Error('not used');
  },
  renderPromotedSkillMd: () => {
    throw new Error('not used');
  },
};

describe('SandboxBridgeService pure helpers', () => {
  it('resolves language-aware default Docker images and respects overrides', () => {
    expect(
      resolveSandboxImage([{ path: 'package.json', language: 'json' }, { path: 'src/app.ts', language: 'typescript' }]),
    ).toBe(DEFAULT_SANDBOX_IMAGES.node);

    expect(
      resolveSandboxImage([{ path: 'pyproject.toml', language: 'toml' }, { path: 'main.py', language: 'python' }]),
    ).toBe(DEFAULT_SANDBOX_IMAGES.python);

    expect(
      resolveSandboxImage([{ path: 'Cargo.toml', language: 'toml' }, { path: 'src/main.rs', language: 'rust' }]),
    ).toBe(DEFAULT_SANDBOX_IMAGES.rust);

    expect(resolveSandboxImage([{ path: 'README.md', language: 'markdown' }])).toBe(
      DEFAULT_SANDBOX_IMAGES.fallback,
    );

    expect(
      resolveSandboxImage([{ path: 'main.py', language: 'python' }], 'custom/gpu-py:latest'),
    ).toBe('custom/gpu-py:latest');
  });

  it('normalizes workspace paths and rejects traversal attempts', () => {
    expect(normalizeSandboxWorkspacePath('src/utils/math.ts')).toBe('/workspace/src/utils/math.ts');
    expect(normalizeSandboxWorkspacePath('/src\\index.js')).toBe('/workspace/src/index.js');
    expect(() => normalizeSandboxWorkspacePath('../etc/passwd')).toThrow(/Unsafe file path/);
    expect(() => normalizeSandboxWorkspacePath('   ')).toThrow(/empty/);
  });

  it('hashes file content deterministically and chunks Markdown cleanly', () => {
    expect(hashFileContent('abc')).toBe(hashFileContent('abc'));
    expect(hashFileContent('abc')).not.toBe(hashFileContent('abd'));

    const md = '# Intro\nHello world.\n\n## API\n' + 'Line of docs.\n'.repeat(120);
    const chunks = chunkMarkdownForDocs('https://docs.example.com', 'Example Docs', md, 400);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks[0].chunkIndex).toBe(0);
    expect(chunks.every((c) => c.content.length <= 400)).toBe(true);
  });
});

describe('SandboxBridgeService HTTP/SSE/WS contract', () => {
  let fetchMock: ReturnType<typeof vi.fn<SandboxFetchFn>>;
  let service: SandboxBridgeService;
  let settings: SettingsService;

  beforeEach(() => {
    MockWebSocket.instances = [];
    fetchMock = vi.fn<SandboxFetchFn>();
    TestBed.configureTestingModule({
      providers: [
        SettingsService,
        SandboxBridgeService,
        { provide: SANDBOX_FETCH_FN, useValue: fetchMock },
        { provide: SANDBOX_WEBSOCKET_CTOR, useValue: MockWebSocket },
      ],
    });
    settings = TestBed.inject(SettingsService);
    settings.localComputeBridgeUrl.set('http://localhost:8080');
    settings.sandboxApiKey.set('secret-token-123');
    service = TestBed.inject(SandboxBridgeService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('discovers running services via /api/v1/services with Bearer auth and caches health', async () => {
    fetchMock.mockResolvedValueOnce(
      makeJsonResponse({
        docker_connected: true,
        services: [
          { id: 'opensandbox', display_name: 'OpenSandbox', state: 'running', proxy_path: '/proxy/opensandbox', supports_websocket: true },
          { id: 'crawl4ai', display_name: 'Crawl4AI', state: 'running', proxy_path: '/proxy/crawl4ai', supports_websocket: false },
          { id: 'searxng', display_name: 'SearXNG', state: 'stopped', proxy_path: '/proxy/searxng', supports_websocket: false },
        ],
      }),
    );

    const h1 = await service.checkHealth();
    expect(h1.status).toBe('ready');
    expect(h1.opensandboxReady).toBe(true);
    expect(h1.crawl4aiReady).toBe(true);
    expect(h1.searxngReady).toBe(false);
    expect(service.isSandboxReady()).toBe(true);

    // Cached second call should not re-fetch
    const h2 = await service.checkHealth();
    expect(h2).toBe(h1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1/services');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer secret-token-123');
  });

  it('reuses per-project container, performs incremental hash-diff file sync, and deletes removed files', async () => {
    fetchMock
      // 1. POST /v1/sandboxes
      .mockResolvedValueOnce(makeJsonResponse({ id: 'sb-1', status: { state: 'Running' } }))
      // 2. GET /v1/sandboxes/sb-1/endpoints/44772
      .mockResolvedValueOnce(makeJsonResponse({ headers: { 'X-EXECD-ACCESS-TOKEN': 'execd-tok-1' } }))
      // 3. First upload (2 files)
      .mockResolvedValueOnce(makeJsonResponse({ ok: true }))
      // 4. Second upload (1 modified file)
      .mockResolvedValueOnce(makeJsonResponse({ ok: true }))
      // 5. Delete removed file
      .mockResolvedValueOnce(makeJsonResponse({ ok: true }));

    const first = await service.syncFiles('proj-a', [
      { path: 'src/a.ts', language: 'typescript', content: 'export const a = 1;' },
      { path: 'src/b.ts', language: 'typescript', content: 'export const b = 2;' },
    ]);
    expect(first.sandboxId).toBe('sb-1');
    expect(first.uploaded).toEqual(['/workspace/src/a.ts', '/workspace/src/b.ts']);
    expect(first.skipped).toBe(0);

    // Second sync: a.ts unchanged, b.ts modified, a.ts kept -> wait: remove a.ts and keep b.ts modified
    const second = await service.syncFiles('proj-a', [
      { path: 'src/b.ts', language: 'typescript', content: 'export const b = 200;' },
    ]);
    expect(second.sandboxId).toBe('sb-1');
    expect(second.uploaded).toEqual(['/workspace/src/b.ts']);
    expect(second.deleted).toEqual(['/workspace/src/a.ts']);
    expect(second.skipped).toBe(0);
    // Container was created only once and included required resourceLimits
    const createCalls = fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/v1/sandboxes'));
    expect(createCalls.length).toBe(1);
    const createBody = JSON.parse(String(createCalls[0][1]?.body ?? '{}'));
    expect(createBody.resourceLimits).toEqual({ cpu: '1', memory: '1Gi' });
  });

  it('auto-recreates container on 404 eviction during sync', async () => {
    fetchMock
      .mockResolvedValueOnce(makeJsonResponse({ id: 'sb-old', status: 'Running' }))
      .mockResolvedValueOnce(makeJsonResponse({}))
      // First upload returns 404 (evicted)
      .mockResolvedValueOnce(new Response('not found', { status: 404 }))
      // Recreate container
      .mockResolvedValueOnce(makeJsonResponse({ id: 'sb-new', status: 'Running' }))
      .mockResolvedValueOnce(makeJsonResponse({}))
      // Retry upload succeeds
      .mockResolvedValueOnce(makeJsonResponse({ ok: true }));

    const res = await service.syncFiles('proj-evict', [
      { path: 'index.js', language: 'javascript', content: 'console.log(1);' },
    ]);
    expect(res.sandboxId).toBe('sb-new');
    expect(res.uploaded).toEqual(['/workspace/index.js']);
  });

  it('streams SSE stdout/stderr chunks and parses final exit code from POST /command', async () => {
    fetchMock
      .mockResolvedValueOnce(makeJsonResponse({ id: 'sb-sse', status: 'Running' }))
      .mockResolvedValueOnce(makeJsonResponse({ headers: { 'X-EXECD-ACCESS-TOKEN': 'tok-sse' } }))
      .mockResolvedValueOnce(
        makeSseResponse([
          'event: stdout\ndata: {"type":"stdout","text":"running tests...\\n"}\n\n',
          'event: stderr\ndata: {"type":"stderr","text":"warn: minor\\n"}\n\n',
          'event: result\ndata: {"type":"result","exit_code":0}\n\n',
        ]),
      );

    const chunks: SandboxCommandChunk[] = [];
    const result = await service.executeCommand('proj-sse', 'node --test', {
      onChunk: (c) => chunks.push(c),
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('running tests...\n');
    expect(result.stderr).toBe('warn: minor\n');
    expect(chunks.map((c) => c.stream)).toEqual(['stdout', 'stderr', 'status']);
  });

  it('opens an interactive WebSocket PTY session with ?api_key auth and handles I/O + resize', async () => {
    fetchMock
      .mockResolvedValueOnce(makeJsonResponse({ id: 'sb-pty', status: 'Running' }))
      .mockResolvedValueOnce(makeJsonResponse({ headers: { 'X-EXECD-ACCESS-TOKEN': 'pty-tok' } }));

    const pty = await service.openPtySession('proj-pty', { cols: 100, rows: 30 });
    expect(MockWebSocket.instances.length).toBe(1);
    const ws = MockWebSocket.instances[0];
    expect(ws.url).toContain('ws://localhost:8080/proxy/opensandbox/v1/sandboxes/sb-pty/proxy/44772/command/pty');
    expect(ws.url).toContain('api_key=secret-token-123');
    expect(ws.url).toContain('token=pty-tok');

    const received: string[] = [];
    pty.onData((chunk) => received.push(chunk));
    ws.emit('message', { data: '$ ' });
    expect(received).toEqual(['$ ']);

    pty.sendInput('ls -la\n');
    pty.resize(120, 40);
    expect(ws.sent[0]).toBe('ls -la\n');
    expect(ws.sent[1]).toBe(JSON.stringify({ type: 'resize', cols: 120, rows: 40 }));

    let closed = false;
    pty.onClose(() => {
      closed = true;
    });
    pty.close();
    expect(closed).toBe(true);
    expect(pty.isOpen()).toBe(false);
  });

  it('ingests SearXNG + Crawl4AI docs into isolated PGlite factory_docs and supports hybrid RRF search', async () => {
    const db = new PGlite({ extensions: { vector } });
    await db.exec(FACTORY_SCHEMA_SQL);

    const project: FactoryProject = {
      id: 'proj-docs',
      title: 'Docs Test',
      brief: 'Test docs ingestion',
      preset: 'quick',
      modelId: FACTORY_DEFAULT_MODEL_ID,
      computeMode: 'auto',
      status: 'idle',
      currentPhase: 'idle',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await handleFactoryUpsertProject(db, project);

    fetchMock
      // SearXNG
      .mockResolvedValueOnce(
        makeJsonResponse({
          results: [
            { title: 'Vitest Guide', url: 'https://vitest.dev/guide/', content: 'Fast unit test framework' },
          ],
        }),
      )
      // Crawl4AI
      .mockResolvedValueOnce(
        makeJsonResponse({
          title: 'Vitest Guide',
          markdown: {
            fit_markdown: '# Vitest Getting Started\nUse describe, it, and expect for fast TypeScript unit tests.',
          },
        }),
      );

    const ingested = await service.ingestDocsForProject(
      'proj-docs',
      'vitest typescript guide',
      {
        upsertDocs: (projectId, chunks) =>
          handleFactoryUpsertDocs(db, mockWasmKernel, { projectId, chunks }),
      },
      { maxResults: 1 },
    );

    expect(ingested.crawledUrls).toEqual(['https://vitest.dev/guide/']);
    expect(ingested.upsertedChunks).toBe(1);

    const listed = await handleFactoryListDocs(db, 'proj-docs');
    expect(listed.length).toBe(1);
    expect(listed[0].url).toBe('https://vitest.dev/guide/');

    const hits = await handleFactorySearchDocsHybrid(db, mockWasmKernel, {
      projectId: 'proj-docs',
      query: 'Vitest unit tests',
      limit: 5,
    });
    expect(hits.length).toBe(1);
    expect(hits[0].doc.title).toBe('Vitest Guide');

    const del = await handleFactoryDeleteDocs(db, 'proj-docs', 'https://vitest.dev/guide/');
    expect(del.deletedCount).toBe(1);
    await db.close();
  });
});

const liveEnv =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

// Opt-in live integration test against a running local buddhi-ai-sandbox stack (`SANDBOX_LIVE=1`)
describe.skipIf(liveEnv['SANDBOX_LIVE'] !== '1')('SandboxBridgeService LIVE integration', () => {
  it('connects to local buddhi-ai-sandbox, syncs a Node test, and executes with exitCode 0', async () => {
    TestBed.configureTestingModule({
      providers: [SettingsService, SandboxBridgeService],
    });
    const settings = TestBed.inject(SettingsService);
    settings.localComputeBridgeUrl.set(liveEnv['SANDBOX_URL'] || 'http://localhost:8080');
    if (liveEnv['SANDBOX_API_KEY']) {
      settings.sandboxApiKey.set(liveEnv['SANDBOX_API_KEY']);
    }

    const bridge = TestBed.inject(SandboxBridgeService);
    const health = await bridge.checkHealth({ force: true });
    expect(health.opensandboxReady).toBe(true);

    const projectId = `live-test-${Date.now()}`;
    try {
      await bridge.syncFiles(projectId, [
        {
          path: 'math.test.mjs',
          language: 'javascript',
          content: `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('adds', () => assert.equal(2 + 2, 4));\n`,
        },
      ]);
      const res = await bridge.executeCommand(projectId, 'node --test math.test.mjs');
      expect(res.exitCode).toBe(0);
    } finally {
      await bridge.destroySession(projectId);
      TestBed.resetTestingModule();
    }
  }, 120_000);
});
