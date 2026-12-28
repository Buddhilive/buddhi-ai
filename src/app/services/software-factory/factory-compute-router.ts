import { inject, Injectable } from '@angular/core';
import { PyodideComputeBackend } from '../lab/pyodide-compute.backend';
import { FactoryHarnessService } from './factory-harness.service';
import type {
  FactoryFileRecord,
  FactoryLogDigestResult,
  FactoryVerificationRequest,
  FactoryVerificationResult,
} from './factory.types';
import { SandboxBridgeService } from './sandbox-bridge.service';

const PYTHON_EXTENSIONS = new Set(['py']);
const NON_CODE_EXTENSIONS = new Set(['md', 'txt', 'json', 'toml', 'yaml', 'yml', 'csv', 'env']);

/**
 * Infers a default verification command from the project's VFS files when the Blueprint
 * did not supply an explicit command.
 */
export function inferVerificationCommand(
  files: readonly Pick<FactoryFileRecord, 'path' | 'language'>[],
): string {
  const paths = files.map((f) => f.path.toLowerCase());
  if (paths.some((p) => p.endsWith('cargo.toml'))) {
    return 'cargo test';
  }
  if (paths.some((p) => p.endsWith('package.json'))) {
    return 'npm test';
  }
  if (paths.some((p) => p.endsWith('.test.ts') || p.endsWith('.spec.ts') || p.endsWith('.test.js'))) {
    return 'node --test';
  }
  if (paths.some((p) => p.endsWith('.py'))) {
    const hasTests = paths.some((p) => /(^|\/)test_[^/]+\.py$|_test\.py$/.test(p));
    return hasTests ? 'python3 -m unittest discover -v' : 'python3 main.py';
  }
  return 'echo "No verification command specified" && exit 1';
}

/**
 * Checks whether a project's executable code files are strictly Python (eligible for Tier 1 Pyodide).
 */
export function isPythonOnlyProject(
  files: readonly Pick<FactoryFileRecord, 'path' | 'language'>[],
): boolean {
  let hasPython = false;
  for (const file of files) {
    const ext = file.path.split('.').pop()?.toLowerCase() ?? '';
    const lang = file.language.toLowerCase();
    if (lang === 'python' || PYTHON_EXTENSIONS.has(ext)) {
      hasPython = true;
      continue;
    }
    if (NON_CODE_EXTENSIONS.has(ext) || lang === 'json' || lang === 'markdown' || lang === 'text') {
      continue;
    }
    return false;
  }
  return hasPython;
}

/**
 * Builds a self-contained Pyodide script that materializes all project files into `/workspace`
 * in Pyodide's in-memory FS and runs either Python unit tests or the main entrypoint.
 */
export function buildPyodideProjectHarness(
  files: readonly Pick<FactoryFileRecord, 'path' | 'language' | 'content'>[],
): string {
  const serializedFiles = JSON.stringify(
    files.map((f) => ({
      path: f.path.replaceAll('\\', '/').replace(/^\/+/, ''),
      content: f.content,
    })),
  );

  const testFiles = files
    .map((f) => f.path.replaceAll('\\', '/').replace(/^\/+/, ''))
    .filter((p) => /(^|\/)test_[^/]+\.py$|_test\.py$/.test(p.toLowerCase()));

  const entryFile =
    files
      .map((f) => f.path.replaceAll('\\', '/').replace(/^\/+/, ''))
      .find((p) => p.toLowerCase() === 'main.py' || p.toLowerCase() === 'src/main.py') ??
    files
      .map((f) => f.path.replaceAll('\\', '/').replace(/^\/+/, ''))
      .find((p) => p.toLowerCase().endsWith('.py'));

  const runBlock =
    testFiles.length > 0
      ? `
import unittest as _buddhi_ut
_loader = _buddhi_ut.TestLoader()
_suite = _loader.discover('/workspace', pattern='*test*.py')
_runner = _buddhi_ut.TextTestRunner(verbosity=2)
_result = _runner.run(_suite)
if not _result.wasSuccessful():
    raise SystemExit(1)
`
      : entryFile
        ? `
import runpy as _buddhi_runpy
_buddhi_runpy.run_path(${JSON.stringify(`/workspace/${entryFile}`)}, run_name='__main__')
`
        : '';

  return `
import os as _buddhi_os
import sys as _buddhi_sys
import json as _buddhi_json

_buddhi_root = '/workspace'
_buddhi_os.makedirs(_buddhi_root, exist_ok=True)
for _entry in _buddhi_json.loads(${JSON.stringify(serializedFiles)}):
    _dest = _buddhi_os.path.join(_buddhi_root, _entry['path'])
    _buddhi_os.makedirs(_buddhi_os.path.dirname(_dest), exist_ok=True)
    with open(_dest, 'w', encoding='utf-8') as _fh:
        _fh.write(_entry['content'])

if _buddhi_root not in _buddhi_sys.path:
    _buddhi_sys.path.insert(0, _buddhi_root)
_buddhi_os.chdir(_buddhi_root)
${runBlock}
`;
}

/**
 * Tiered execution router for Software Factory verification:
 * - Tier 2 (Local Sandbox Connected): Syncs VFS into `buddhi-ai-sandbox` OpenSandbox and runs
 *   the real build/test command with `strict_outcomes` (`verified = exitCode === 0`).
 * - Tier 1 (Offline Browser): Validates syntax via `web-tree-sitter` AST indexing, and for
 *   Python-only projects executes tests/entrypoints in `PyodideComputeBackend`.
 *   AST-only checks strictly return `status: 'ast_only'` and `verified: false`.
 */
@Injectable({ providedIn: 'root' })
export class FactoryComputeRouter {
  private readonly sandbox = inject(SandboxBridgeService);
  private readonly harness = inject(FactoryHarnessService);
  private readonly pyodide = inject(PyodideComputeBackend);

  async verifyProject(request: FactoryVerificationRequest): Promise<FactoryVerificationResult> {
    if (request.computeMode === 'offline') {
      return this.runTier1Offline(request);
    }

    const health = await this.sandbox.checkHealth({ signal: request.signal });

    if (request.computeMode === 'sandbox') {
      if (!health.opensandboxReady) {
        return {
          tier: 'tier2_sandbox',
          status: 'error',
          verified: false,
          exitCode: null,
          stdout: '',
          stderr: '',
          durationMs: 0,
          syntaxErrorFiles: [],
          error:
            `OpenSandbox is unavailable at ${health.bridgeUrl} (status: ${health.status}). ` +
            `Start the 'opensandbox' service in buddhi-ai-sandbox or switch Compute Mode to 'auto' or 'offline'.`,
        };
      }
      return this.runTier2Sandbox(request);
    }

    // computeMode === 'auto'
    if (health.opensandboxReady) {
      return this.runTier2Sandbox(request);
    }

    const fallbackReason =
      health.status === 'disconnected'
        ? `buddhi-ai-sandbox unreachable at ${health.bridgeUrl}; fell back to Tier 1 Offline.`
        : `OpenSandbox service is not running at ${health.bridgeUrl}; fell back to Tier 1 Offline.`;
    return this.runTier1Offline(request, fallbackReason);
  }

  private async runTier2Sandbox(
    request: FactoryVerificationRequest,
  ): Promise<FactoryVerificationResult> {
    const started = performance.now();
    const command = request.command?.trim() || inferVerificationCommand(request.files);

    try {
      await this.sandbox.syncFiles(request.projectId, request.files, {
        imageOverride: request.imageOverride,
        signal: request.signal,
      });

      const cmdResult = await this.sandbox.executeCommand(request.projectId, command, {
        timeoutMs: request.timeoutMs,
        signal: request.signal,
        onChunk: request.onChunk,
        imageOverride: request.imageOverride,
      });

      const verified = cmdResult.exitCode === 0 && !cmdResult.timedOut;
      const digest = verified
        ? undefined
        : await this.tryDigestLog(cmdResult.stdout, cmdResult.stderr);

      return {
        tier: 'tier2_sandbox',
        status: verified ? 'verified' : 'failed',
        verified,
        exitCode: cmdResult.exitCode,
        stdout: cmdResult.stdout,
        stderr: cmdResult.stderr,
        durationMs: cmdResult.durationMs,
        syntaxErrorFiles: [],
        digest,
        error: cmdResult.timedOut ? cmdResult.stderr : undefined,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        tier: 'tier2_sandbox',
        status: 'error',
        verified: false,
        exitCode: null,
        stdout: '',
        stderr: message,
        durationMs: Math.round(performance.now() - started),
        syntaxErrorFiles: [],
        error: message,
      };
    }
  }

  private async runTier1Offline(
    request: FactoryVerificationRequest,
    fallbackReason?: string,
  ): Promise<FactoryVerificationResult> {
    const started = performance.now();

    // 1. Deterministic web-tree-sitter AST syntax check
    const astResult = await this.harness.indexProjectAst(request.projectId, request.files);
    if (astResult.syntaxErrorFiles.length > 0) {
      const stderr = `Syntax errors detected in: ${astResult.syntaxErrorFiles.join(', ')}`;
      return {
        tier: 'tier1_ast',
        status: 'failed',
        verified: false,
        exitCode: 1,
        stdout: '',
        stderr,
        durationMs: Math.round(performance.now() - started),
        syntaxErrorFiles: astResult.syntaxErrorFiles,
        digest: await this.tryDigestLog('', stderr),
        fallbackReason,
      };
    }

    // 2. Python-only projects can execute real tests/scripts in Pyodide WASM
    if (isPythonOnlyProject(request.files) && (await this.pyodide.isAvailable())) {
      const code = buildPyodideProjectHarness(request.files);
      const pyRes = await this.pyodide.execute({
        code,
        timeoutMs: request.timeoutMs,
        signal: request.signal,
      });

      const verified = pyRes.ok;
      const stderr = pyRes.stderr || pyRes.error || '';
      const digest = verified ? undefined : await this.tryDigestLog(pyRes.stdout, stderr);

      return {
        tier: 'tier1_pyodide',
        status: verified ? 'verified' : 'failed',
        verified,
        exitCode: verified ? 0 : 1,
        stdout: pyRes.stdout,
        stderr,
        durationMs: Math.round(performance.now() - started),
        syntaxErrorFiles: [],
        digest,
        fallbackReason,
        error: pyRes.error,
      };
    }

    // 3. Strict outcomes: AST-only validation never sets verified = true
    return {
      tier: 'tier1_ast',
      status: 'ast_only',
      verified: false,
      exitCode: null,
      stdout: `AST syntax check passed for ${astResult.filesIndexed} file(s) (${astResult.symbolCount} symbols). Runtime verification requires buddhi-ai-sandbox OpenSandbox.`,
      stderr: '',
      durationMs: Math.round(performance.now() - started),
      syntaxErrorFiles: [],
      fallbackReason:
        fallbackReason ??
        'Offline AST validation passed, but runtime test execution requires buddhi-ai-sandbox OpenSandbox.',
    };
  }

  private async tryDigestLog(
    stdout: string,
    stderr: string,
  ): Promise<FactoryLogDigestResult | undefined> {
    try {
      return await this.harness.digestLog({ stdout, stderr });
    } catch {
      return undefined;
    }
  }
}
