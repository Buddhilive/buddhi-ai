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

function hasProjectTestFiles(
  files: readonly Pick<FactoryFileRecord, 'path'>[],
): boolean {
  return files.some((f) => /\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs)$/i.test(f.path));
}

function isVitestCommandSegment(
  segment: string,
  availableScripts: Record<string, string> | null,
): boolean {
  if (
    /^(?:(?:npx|(?:npm|pnpm|yarn)\s+(?:exec|dlx)|pnpm|yarn)\s+(?:(?:-y|--yes|-q|--quiet|--no-install|--no|--)\s+)*)?vitest(?:\s+.*)?$/i.test(
      segment,
    )
  ) {
    return true;
  }
  const scriptName = extractPackageManagerScriptName(segment);
  if (scriptName) {
    const lower = scriptName.toLowerCase();
    const scriptBody = availableScripts?.[scriptName] ?? '';
    if (/\bvitest\b/i.test(scriptBody)) {
      return true;
    }
    if (
      !scriptBody &&
      (lower === 'test' || lower === 'tests' || lower === 'unit' || lower === 'test:unit')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Infers the default Next.js 16.x verification command for the browser WebContainer.
 */
export function inferVerificationCommand(
  files: readonly Pick<FactoryFileRecord, 'path' | 'language'>[],
): string {
  const paths = files.map((f) => f.path.toLowerCase());
  const hasTests = hasProjectTestFiles(files);
  if (paths.some((p) => p.endsWith('package.json'))) {
    return hasTests ? 'npx tsc --noEmit && npx vitest run' : 'npx tsc --noEmit';
  }
  return 'npx tsc --noEmit';
}

const MISSING_SCRIPT_FALLBACKS: Readonly<Record<string, string>> = {
  lint: 'npx tsc --noEmit',
  eslint: 'npx tsc --noEmit',
  check: 'npx tsc --noEmit',
  typecheck: 'npx tsc --noEmit',
  'type-check': 'npx tsc --noEmit',
  types: 'npx tsc --noEmit',
  tsc: 'npx tsc --noEmit',
  verify: 'npx tsc --noEmit',
  validate: 'npx tsc --noEmit',
  build: 'npx next build',
  compile: 'npx next build',
  test: 'npx vitest run --passWithNoTests',
  tests: 'npx vitest run --passWithNoTests',
  unit: 'npx vitest run --passWithNoTests',
  'test:unit': 'npx vitest run --passWithNoTests',
};

const NON_SCRIPT_PM_SUBCOMMANDS = new Set([
  'install',
  'i',
  'add',
  'remove',
  'rm',
  'uninstall',
  'exec',
  'dlx',
  'init',
  'publish',
  'login',
  'logout',
  'config',
  'cache',
  'ls',
  'list',
  'outdated',
  'update',
  'up',
  'upgrade',
  'audit',
  'why',
  'info',
  'view',
  'pack',
  'link',
  'unlink',
  'prune',
  'dedupe',
  'help',
  'version',
]);

function extractPackageManagerScriptName(segment: string): string | null {
  const tokens = segment.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  const pm = tokens[0].toLowerCase();
  if (pm !== 'npm' && pm !== 'pnpm' && pm !== 'yarn') return null;

  const nonFlags = tokens.slice(1).filter((t) => !t.startsWith('-'));
  const sub = nonFlags[0];
  if (!sub) return null;
  const lowerSub = sub.toLowerCase();

  if (lowerSub === 'run' || lowerSub === 'run-script') {
    return nonFlags[1] ?? null;
  }
  if (lowerSub === 'test') {
    return 'test';
  }
  if ((pm === 'pnpm' || pm === 'yarn') && !NON_SCRIPT_PM_SUBCOMMANDS.has(lowerSub)) {
    return sub;
  }
  return null;
}

/**
 * Detects persisted QA failure logs that were caused solely by a missing verification
 * npm script (e.g. `npm error: Missing script: "lint"`) which is now handled automatically
 * by `normalizeVerificationCommand` and WebContainer's built-in script fallbacks.
 */
export function isMissingVerificationScriptError(text: string | undefined | null): boolean {
  if (!text) return false;
  return /missing script:\s*["']?(?:lint|eslint|typecheck|type-check|types|tsc|check|verify|validate|build|compile|test|tests|unit|test:unit)["']?/i.test(
    text,
  );
}

/**
 * Normalizes a Blueprint or QA verification command against the project's `package.json`
 * scripts so missing verification aliases (e.g. `npm run lint` on older persisted projects
 * whose `package.json` lacks a `"lint"` script, or unbundled `npx eslint`) map cleanly to
 * built-in browser WebContainer verification commands instead of failing QA loops.
 */
export function normalizeVerificationCommand(
  command: string,
  files: readonly Pick<FactoryFileRecord, 'path' | 'language' | 'content'>[],
): string {
  const rawSegments = command
    .split(/&&|;/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (rawSegments.length === 0) {
    return inferVerificationCommand(files);
  }

  let availableScripts: Record<string, string> | null = null;
  const pkgFile = files.find(
    (f) => f.path.replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase() === 'package.json',
  );
  if (pkgFile) {
    try {
      const parsed = JSON.parse(pkgFile.content) as { scripts?: unknown };
      if (parsed && typeof parsed.scripts === 'object' && parsed.scripts !== null) {
        availableScripts = parsed.scripts as Record<string, string>;
      } else {
        availableScripts = {};
      }
    } catch {
      availableScripts = null;
    }
  }

  const hasTests = hasProjectTestFiles(files);
  const normalized: string[] = [];
  for (const segment of rawSegments) {
    // Skip Vitest invocations entirely when the project contains no test files
    // so zero-test projects verify cleanly with tsc / next build / lint.
    if (!hasTests && isVitestCommandSegment(segment, availableScripts)) {
      continue;
    }

    let resolved = segment;

    const scriptName = extractPackageManagerScriptName(segment);
    if (scriptName) {
      const hasScript =
        availableScripts !== null &&
        typeof availableScripts[scriptName] === 'string' &&
        availableScripts[scriptName].trim().length > 0;
      if (!hasScript) {
        const fallback = MISSING_SCRIPT_FALLBACKS[scriptName.toLowerCase()];
        if (fallback) {
          resolved = fallback;
        }
      }
    } else if (/^(?:npx\s+(?:(?:-y|--yes|-q|--quiet|--no-install|--no)\s+)*)?eslint(?:\s+.*)?$/i.test(segment)) {
      resolved = 'npx tsc --noEmit';
    }

    if (!normalized.includes(resolved)) {
      normalized.push(resolved);
    }
  }

  return normalized.length > 0 ? normalized.join(' && ') : inferVerificationCommand(files);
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

    const rawBaseCmd = request.command?.trim() || inferVerificationCommand(appFiles);
    const extraChecks = (request.extraVerifyChecks ?? [])
      .map((c) => c.trim())
      .filter((c) => c.length > 0);
    const combinedRaw = [rawBaseCmd, ...extraChecks].join(' && ');
    const fullCommand = normalizeVerificationCommand(combinedRaw, appFiles);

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
        commandExitCode: execRes.exitCode,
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
