import { inject, Injectable } from '@angular/core';
import { isBuddhiDocPath } from './factory-buddhi-docs';
import { FactoryHarnessService } from './factory-harness.service';
import { FactoryRuntimeVerifierService } from './factory-runtime-verifier.service';
import type {
  FactoryFileRecord,
  FactoryLogDigestResult,
  FactoryVerificationRequest,
  FactoryVerificationResult,
} from './factory.types';
import { WebContainerService } from '../webcontainer/webcontainer.service';

/**
 * Infers the default Next.js 16.x verification command for the browser WebContainer.
 */
export function inferVerificationCommand(
  files: readonly Pick<FactoryFileRecord, 'path' | 'language'>[],
): string {
  const paths = files.map((f) => f.path.toLowerCase());
  const hasTests = paths.some(
    (p) => p.endsWith('.test.ts') || p.endsWith('.test.tsx') || p.endsWith('.spec.ts'),
  );
  if (paths.some((p) => p.endsWith('package.json'))) {
    return hasTests ? 'npx tsc --noEmit && npx vitest run' : 'npx tsc --noEmit';
  }
  return 'npx tsc --noEmit';
}

/**
 * Browser-only verification router powered exclusively by the Rust WASM WebContainer.
 * Zero OpenSandbox / external daemon / Pyodide dependencies.
 *
 * Execution flow:
 * 1. Index VFS AST via `web-tree-sitter` to catch immediate syntax errors.
 * 2. Sync project VFS files into the Rust WASM WebContainer (`/workspace`).
 * 3. Run the Blueprint verification command plus any active Capability Graph `verify_check` commands.
 */
@Injectable({ providedIn: 'root' })
export class FactoryComputeRouter {
  private readonly webcontainer = inject(WebContainerService);
  private readonly harness = inject(FactoryHarnessService);
  private readonly runtimeVerifier = inject(FactoryRuntimeVerifierService);

  /**
   * Task-scoped Developer self-check gate run BEFORE marking any task Ready for QA (`in_review`):
   * 1. Fast `web-tree-sitter` AST syntax pre-check.
   * 2. `npx tsc --noEmit` plus any paired task unit test files via `npx vitest run <paths>`.
   * 3. Hidden verification iframe runtime & console error check (`verifyAppRuntime`).
   */
  async verifyDeveloperSmokeCheck(
    request: FactoryVerificationRequest & {
      readonly taskTestPaths?: readonly string[];
      readonly targetFilePath?: string;
      readonly dependencyPaths?: readonly string[];
    },
  ): Promise<FactoryVerificationResult> {
    const testPaths = (request.taskTestPaths ?? [])
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    const uniqueTests = [...new Set(testPaths)];

    const existingPaths = new Set(
      request.files.filter((f) => !isBuddhiDocPath(f.path)).map((f) => f.path),
    );
    const rawScope = [
      ...(request.targetFilePath ? [request.targetFilePath.trim()] : []),
      ...(request.dependencyPaths ?? []).map((p) => p.trim()),
      ...uniqueTests,
    ].filter((p) => p.length > 0 && existingPaths.has(p));
    const scopePaths = [...new Set(rawScope)];
    const tsScopePaths = scopePaths.filter((p) => p.endsWith('.ts') || p.endsWith('.tsx'));

    const tscCmd =
      tsScopePaths.length > 0
        ? `npx tsc --noEmit ${tsScopePaths.join(' ')}`
        : 'npx tsc --noEmit';
    const command =
      uniqueTests.length > 0
        ? `${tscCmd} && npx vitest run ${uniqueTests.join(' ')}`
        : tscCmd;

    // Skip full-app runtime iframe check during incremental coding unless a runnable
    // app entry exists AND the current target file is an entry/page/layout file.
    // Full verifyProject during QA still executes verifyAppRuntime.
    const RUNNABLE_ENTRIES = new Set([
      'src/app/page.tsx',
      'src/app/page.jsx',
      'app/page.tsx',
      'app/page.jsx',
      'src/App.tsx',
      'src/App.jsx',
      'index.html',
    ]);
    const hasRunnableEntry = request.files.some((f) => {
      const normalized = f.path.replaceAll('\\', '/').replace(/^\/+/, '');
      return !isBuddhiDocPath(normalized) && RUNNABLE_ENTRIES.has(normalized);
    });
    const targetPath = (request.targetFilePath?.trim() ?? '').replaceAll('\\', '/').replace(/^\/+/, '');
    const isEntryOrPageTarget =
      targetPath.length === 0 ||
      RUNNABLE_ENTRIES.has(targetPath) ||
      /(?:^|\/)(?:page|layout)\.(?:tsx|jsx)$/i.test(targetPath);
    const shouldRunRuntimeCheck = hasRunnableEntry && isEntryOrPageTarget;

    return this.verifyProject({
      ...request,
      command,
      extraVerifyChecks: [],
      scopePaths: scopePaths.length > 0 ? scopePaths : undefined,
      skipRuntimeCheck: !shouldRunRuntimeCheck,
    });
  }

  async verifyProject(
    request: FactoryVerificationRequest & {
      readonly extraVerifyChecks?: readonly string[];
      readonly scopePaths?: readonly string[];
      readonly skipRuntimeCheck?: boolean;
    },
  ): Promise<FactoryVerificationResult> {
    const started = performance.now();
    const appFiles = request.files.filter((f) => !isBuddhiDocPath(f.path));
    const scopeSet =
      request.scopePaths && request.scopePaths.length > 0
        ? new Set(request.scopePaths)
        : null;

    // 1. Fast AST syntax pre-check
    let syntaxErrorFiles: readonly string[] = [];
    try {
      const astResult = await this.harness.indexProjectAst(request.projectId, appFiles);
      syntaxErrorFiles = scopeSet
        ? astResult.syntaxErrorFiles.filter((p) => scopeSet.has(p))
        : astResult.syntaxErrorFiles;
    } catch {
      syntaxErrorFiles = [];
    }

    const baseCmd = request.command?.trim() || inferVerificationCommand(appFiles);
    const extraChecks = (request.extraVerifyChecks ?? [])
      .map((c) => c.trim())
      .filter((c) => c.length > 0 && c !== baseCmd);
    const fullCommand =
      extraChecks.length > 0 ? [baseCmd, ...new Set(extraChecks)].join(' && ') : baseCmd;

    try {
      await this.webcontainer.syncFiles(
        request.projectId,
        appFiles.map((f) => ({ path: f.path, content: f.content })),
      );

      const execRes = await this.webcontainer.executeCommand(request.projectId, fullCommand, {
        timeoutMs: request.timeoutMs,
        signal: request.signal,
        onChunk: request.onChunk
          ? (chunk) =>
              request.onChunk?.({
                stream: chunk.stream,
                data: chunk.data,
                timestamp: Date.now(),
              })
          : undefined,
      });

      // 2. Hidden verification iframe runtime & console error check
      const runtimeCheck = request.skipRuntimeCheck
        ? undefined
        : await this.runtimeVerifier.verifyAppRuntime(appFiles, {
            signal: request.signal,
          });
      const runtimeOk = runtimeCheck ? runtimeCheck.ok : true;
      if (runtimeCheck && !runtimeCheck.ok) {
        const runtimeMsg = [...runtimeCheck.errors, ...runtimeCheck.consoleErrors].join('\n');
        request.onChunk?.({
          stream: 'stderr',
          data: `[QA Runtime Check Failed]\n${runtimeMsg}\n`,
          timestamp: Date.now(),
        });
      }

      const combinedStderr = [
        execRes.stderr,
        runtimeCheck && !runtimeCheck.ok
          ? `[Runtime Verification Errors]\n${[...runtimeCheck.errors, ...runtimeCheck.consoleErrors].join('\n')}`
          : '',
      ]
        .filter((s) => s.trim().length > 0)
        .join('\n\n');

      const verified =
        execRes.exitCode === 0 &&
        !execRes.timedOut &&
        syntaxErrorFiles.length === 0 &&
        runtimeOk;
      const digest = verified
        ? undefined
        : await this.tryDigestLog(execRes.stdout, combinedStderr);

      return {
        tier: 'webcontainer',
        status: verified ? 'verified' : 'failed',
        verified,
        exitCode: runtimeOk ? execRes.exitCode : execRes.exitCode || 1,
        stdout: execRes.stdout,
        stderr: combinedStderr,
        durationMs: Math.round(performance.now() - started),
        syntaxErrorFiles,
        digest,
        runtimeCheck,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        tier: 'webcontainer',
        status: 'error',
        verified: false,
        exitCode: null,
        stdout: '',
        stderr: message,
        durationMs: Math.round(performance.now() - started),
        syntaxErrorFiles,
        error: `WebContainer verification failed: ${message}`,
      };
    }
  }

  private async tryDigestLog(
    stdout: string,
    stderr: string,
  ): Promise<FactoryLogDigestResult | undefined> {
    try {
      return await this.harness.digestLog({ stdout, stderr, max_tokens: 400 });
    } catch {
      return undefined;
    }
  }
}
