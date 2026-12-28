import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalBridgeComputeBackend } from '../lab/local-bridge-compute.backend';
import { PyodideComputeBackend } from '../lab/pyodide-compute.backend';
import {
  buildPyodideProjectHarness,
  FactoryComputeRouter,
  inferVerificationCommand,
  isPythonOnlyProject,
} from './factory-compute-router';
import { FactoryHarnessService } from './factory-harness.service';
import type { SandboxHealthSummary } from './factory.types';
import { SandboxBridgeService } from './sandbox-bridge.service';

function makeHealth(overrides: Partial<SandboxHealthSummary> = {}): SandboxHealthSummary {
  return {
    status: 'ready',
    bridgeUrl: 'http://localhost:8080',
    dockerConnected: true,
    services: [],
    opensandboxReady: true,
    crawl4aiReady: false,
    searxngReady: false,
    checkedAt: Date.now(),
    ...overrides,
  };
}

describe('FactoryComputeRouter helpers', () => {
  it('infers verification commands by project files', () => {
    expect(inferVerificationCommand([{ path: 'Cargo.toml', language: 'toml' }])).toBe('cargo test');
    expect(inferVerificationCommand([{ path: 'package.json', language: 'json' }])).toBe('npm test');
    expect(inferVerificationCommand([{ path: 'sum.test.ts', language: 'typescript' }])).toBe('node --test');
    expect(inferVerificationCommand([{ path: 'test_app.py', language: 'python' }])).toBe(
      'python3 -m unittest discover -v',
    );
    expect(inferVerificationCommand([{ path: 'main.py', language: 'python' }])).toBe('python3 main.py');
  });

  it('detects Python-only projects and generates a Pyodide harness', () => {
    expect(
      isPythonOnlyProject([
        { path: 'calc.py', language: 'python' },
        { path: 'README.md', language: 'markdown' },
      ]),
    ).toBe(true);

    expect(
      isPythonOnlyProject([
        { path: 'calc.py', language: 'python' },
        { path: 'index.ts', language: 'typescript' },
      ]),
    ).toBe(false);

    const harness = buildPyodideProjectHarness([
      { path: 'calc.py', language: 'python', content: 'def add(a, b): return a + b' },
      { path: 'test_calc.py', language: 'python', content: 'import unittest\n' },
    ]);
    expect(harness).toContain('unittest');
    expect(harness).toContain('/workspace');
  });
});

describe('FactoryComputeRouter tiered routing & strict_outcomes', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function setupRouter(mocks: {
    sandbox: Partial<SandboxBridgeService>;
    harness: Partial<FactoryHarnessService>;
    pyodide: Partial<PyodideComputeBackend>;
  }): FactoryComputeRouter {
    TestBed.configureTestingModule({
      providers: [
        FactoryComputeRouter,
        { provide: SandboxBridgeService, useValue: mocks.sandbox },
        { provide: FactoryHarnessService, useValue: mocks.harness },
        { provide: PyodideComputeBackend, useValue: mocks.pyodide },
      ],
    });
    return TestBed.inject(FactoryComputeRouter);
  }

  it('fails fast with actionable error when computeMode="sandbox" and OpenSandbox is unavailable', async () => {
    const router = setupRouter({
      sandbox: {
        checkHealth: vi.fn().mockResolvedValue(
          makeHealth({ status: 'disconnected', opensandboxReady: false }),
        ),
      },
      harness: {},
      pyodide: {},
    });

    const result = await router.verifyProject({
      projectId: 'p1',
      files: [{ path: 'index.ts', language: 'typescript', content: 'export const x = 1;' }],
      computeMode: 'sandbox',
    });

    expect(result.tier).toBe('tier2_sandbox');
    expect(result.status).toBe('error');
    expect(result.verified).toBe(false);
    expect(result.error).toContain('OpenSandbox is unavailable');
  });

  it('routes to Tier 2 OpenSandbox when ready and enforces strict_outcomes on exitCode', async () => {
    const syncFiles = vi.fn().mockResolvedValue({
      sandboxId: 'sb-1',
      uploaded: ['/workspace/index.test.js'],
      deleted: [],
      skipped: 0,
    });
    const executeCommand = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdout: 'ok 1 - adds\n',
      stderr: '',
      durationMs: 42,
      timedOut: false,
      sandboxId: 'sb-1',
    });

    const router = setupRouter({
      sandbox: {
        checkHealth: vi.fn().mockResolvedValue(makeHealth()),
        syncFiles,
        executeCommand,
      },
      harness: {},
      pyodide: {},
    });

    const pass = await router.verifyProject({
      projectId: 'p2',
      files: [{ path: 'index.test.js', language: 'javascript', content: '// test' }],
      command: 'node --test',
      computeMode: 'auto',
    });

    expect(pass.tier).toBe('tier2_sandbox');
    expect(pass.status).toBe('verified');
    expect(pass.verified).toBe(true);
    expect(pass.exitCode).toBe(0);

    // Non-zero exit produces failed + log digest
    executeCommand.mockResolvedValueOnce({
      exitCode: 1,
      stdout: '',
      stderr: 'AssertionError: 1 !== 2',
      durationMs: 30,
      timedOut: false,
      sandboxId: 'sb-1',
    });
    const digestLog = vi.fn().mockResolvedValue({
      digest: 'AssertionError: 1 !== 2',
      tokens: 8,
      file_pointers: [],
      error_line_count: 1,
      truncated: false,
    });

    TestBed.resetTestingModule();
    const router2 = setupRouter({
      sandbox: {
        checkHealth: vi.fn().mockResolvedValue(makeHealth()),
        syncFiles,
        executeCommand,
      },
      harness: { digestLog },
      pyodide: {},
    });

    const fail = await router2.verifyProject({
      projectId: 'p2',
      files: [{ path: 'index.test.js', language: 'javascript', content: '// test' }],
      command: 'node --test',
      computeMode: 'sandbox',
    });

    expect(fail.status).toBe('failed');
    expect(fail.verified).toBe(false);
    expect(fail.digest?.digest).toContain('AssertionError');
  });

  it('degrades to Tier 1 AST-only for JS/TS in auto mode and NEVER marks verified=true', async () => {
    const router = setupRouter({
      sandbox: {
        checkHealth: vi.fn().mockResolvedValue(
          makeHealth({ status: 'disconnected', opensandboxReady: false }),
        ),
      },
      harness: {
        indexProjectAst: vi.fn().mockResolvedValue({
          projectId: 'p3',
          filesIndexed: 1,
          symbolCount: 2,
          edgeCount: 0,
          syntaxErrorFiles: [],
          durationMs: 5,
        }),
      },
      pyodide: { isAvailable: vi.fn().mockResolvedValue(true) },
    });

    const res = await router.verifyProject({
      projectId: 'p3',
      files: [{ path: 'app.ts', language: 'typescript', content: 'export function hi(): string { return "hi"; }' }],
      computeMode: 'auto',
    });

    expect(res.tier).toBe('tier1_ast');
    expect(res.status).toBe('ast_only');
    expect(res.verified).toBe(false);
    expect(res.fallbackReason).toContain('Tier 1 Offline');
  });

  it('runs Python-only projects in Tier 1 Pyodide and marks verified=true only when execution succeeds', async () => {
    const router = setupRouter({
      sandbox: {
        checkHealth: vi.fn().mockResolvedValue(
          makeHealth({ status: 'disconnected', opensandboxReady: false }),
        ),
      },
      harness: {
        indexProjectAst: vi.fn().mockResolvedValue({
          projectId: 'p4',
          filesIndexed: 1,
          symbolCount: 1,
          edgeCount: 0,
          syntaxErrorFiles: [],
          durationMs: 4,
        }),
      },
      pyodide: {
        isAvailable: vi.fn().mockResolvedValue(true),
        execute: vi.fn().mockResolvedValue({
          ok: true,
          stdout: 'Ran 1 test in 0.001s\nOK',
          stderr: '',
          metricsJson: null,
          figures: [],
          durationMs: 12,
          backendId: 'pyodide',
        }),
      },
    });

    const res = await router.verifyProject({
      projectId: 'p4',
      files: [{ path: 'test_math.py', language: 'python', content: 'import unittest\n' }],
      computeMode: 'offline',
    });

    expect(res.tier).toBe('tier1_pyodide');
    expect(res.status).toBe('verified');
    expect(res.verified).toBe(true);
    expect(res.exitCode).toBe(0);
  });
});

describe('LocalBridgeComputeBackend (Agent Lab wiring)', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('delegates Python execution to SandboxBridgeService and extracts METRICS_JSON and figures', async () => {
    const syncFiles = vi.fn().mockResolvedValue({
      sandboxId: 'sb-lab',
      uploaded: ['/workspace/experiment.py', '/workspace/_buddhi_lab_runner.py'],
      deleted: [],
      skipped: 0,
    });
    const executeCommand = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdout:
        'Training complete\n' +
        'METRICS_JSON:{"accuracy":0.95}\n' +
        '__BUDDHI_LAB_FIGURES_JSON__:[{"filename":"figure_1.png","dataUrl":"data:image/png;base64,AAAA"}]\n',
      stderr: '',
      durationMs: 100,
      timedOut: false,
      sandboxId: 'sb-lab',
    });

    TestBed.configureTestingModule({
      providers: [
        LocalBridgeComputeBackend,
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: SandboxBridgeService,
          useValue: {
            checkHealth: vi.fn().mockResolvedValue(makeHealth()),
            syncFiles,
            executeCommand,
            destroySession: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    });

    const backend = TestBed.inject(LocalBridgeComputeBackend);
    expect(await backend.isAvailable()).toBe(true);

    const result = await backend.execute({
      code: 'print("Training complete")',
      packages: ['numpy', 'matplotlib'],
    });

    expect(result.ok).toBe(true);
    expect(result.backendId).toBe('local-bridge');
    expect(result.stdout).toBe('Training complete\nMETRICS_JSON:{"accuracy":0.95}');
    expect(result.metricsJson).toBe('{"accuracy":0.95}');
    expect(result.figures).toEqual([
      { filename: 'figure_1.png', dataUrl: 'data:image/png;base64,AAAA' },
    ]);
    expect(executeCommand).toHaveBeenCalledWith(
      'agent-lab-compute',
      'pip install --quiet numpy matplotlib && python3 /workspace/_buddhi_lab_runner.py',
      expect.any(Object),
    );
  });
});
