/// <reference lib="webworker" />

import { runBrowserTestRunner } from './browser-test-runner';
import { runBrowserTypecheck } from './browser-ts-compiler';
import { createNodeRuntime, posixPath } from './node-stdlib-shims';
import {
  loadWebContainerKernel,
  resetWorkspace,
  syncWorkspaceFiles,
  type WebContainerWasmKernelLike,
} from './webcontainer-wasm-bridge';
import type {
  WebContainerExecResult,
  WebContainerFileInput,
  WebContainerNpmInstallResult,
  WebContainerWorkerRequest,
  WebContainerWorkerResponse,
} from './webcontainer.types';

const NPM_REGISTRY_BASE = 'https://registry.npmjs.org';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

let kernelPromise: Promise<WebContainerWasmKernelLike> | null = null;
let activeProjectId: string | null = null;

async function ensureKernel(): Promise<WebContainerWasmKernelLike> {
  if (!kernelPromise) {
    kernelPromise = loadWebContainerKernel('/assets/wasm/webcontainer');
  }
  const kernel = await kernelPromise;
  kernel.setClock(Date.now());
  return kernel;
}

function postResp(resp: WebContainerWorkerResponse): void {
  self.postMessage(resp);
}

function splitShellChain(command: string): string[] {
  return command
    .split(/&&|;/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function tokenizeCommand(segment: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

async function fetchNpmPackageIntoVfs(
  kernel: WebContainerWasmKernelLike,
  pkgName: string,
  versionRange: string,
  visited: Set<string>,
  warnings: string[],
  onLog: (line: string) => void,
): Promise<{ files: number; bytes: number }> {
  const key = `${pkgName}@${versionRange}`;
  if (visited.has(key)) return { files: 0, bytes: 0 };
  visited.add(key);

  const encodedName = pkgName.startsWith('@')
    ? `@${encodeURIComponent(pkgName.slice(1))}`
    : encodeURIComponent(pkgName);
  const metaResp = await fetch(`${NPM_REGISTRY_BASE}/${encodedName}`, {
    headers: { Accept: 'application/vnd.npm.install-v1+json, application/json' },
  });
  if (!metaResp.ok) {
    warnings.push(`Failed fetching metadata for ${pkgName}: HTTP ${metaResp.status}`);
    return { files: 0, bytes: 0 };
  }

  const meta = (await metaResp.json()) as {
    versions?: Record<
      string,
      {
        dist?: { tarball?: string };
        dependencies?: Record<string, string>;
        bin?: string | Record<string, string>;
      }
    >;
    'dist-tags'?: Record<string, string>;
  };

  const versionKeys = Object.keys(meta.versions ?? {});
  const resolvedVersion =
    (versionRange === 'latest' ? meta['dist-tags']?.['latest'] : null) ??
    kernel.resolveSemver(versionRange, versionKeys);
  if (!resolvedVersion || !meta.versions?.[resolvedVersion]) {
    warnings.push(`No matching version for ${pkgName}@${versionRange}`);
    return { files: 0, bytes: 0 };
  }

  const versionMeta = meta.versions[resolvedVersion];
  const tarballUrl = versionMeta.dist?.tarball;
  if (!tarballUrl) {
    warnings.push(`Missing tarball URL for ${pkgName}@${resolvedVersion}`);
    return { files: 0, bytes: 0 };
  }

  onLog(`+ ${pkgName}@${resolvedVersion}\n`);
  const tgzResp = await fetch(tarballUrl);
  if (!tgzResp.ok) {
    warnings.push(`Failed downloading tarball for ${pkgName}@${resolvedVersion}`);
    return { files: 0, bytes: 0 };
  }
  const tgzBytes = new Uint8Array(await tgzResp.arrayBuffer());
  const targetDir = `/workspace/node_modules/${pkgName}`;
  const extracted = kernel.extractTarball(tgzBytes, targetDir, 1);

  // Wire .bin shims
  if (versionMeta.bin) {
    kernel.mkdir('/workspace/node_modules/.bin', true);
    const binMap =
      typeof versionMeta.bin === 'string'
        ? { [pkgName.split('/').pop() ?? pkgName]: versionMeta.bin }
        : versionMeta.bin;
    for (const [binName, relTarget] of Object.entries(binMap)) {
      const binTarget = posixPath.resolve(targetDir, relTarget);
      kernel.symlink(binTarget, `/workspace/node_modules/.bin/${binName}`);
    }
  }

  let totalFiles = extracted.extracted_files;
  let totalBytes = extracted.total_bytes;

  // Install direct runtime dependencies (bounded recursion for Phase 1 responsiveness)
  const deps = versionMeta.dependencies ?? {};
  for (const [depName, depRange] of Object.entries(deps)) {
    const depDir = `/workspace/node_modules/${depName}`;
    if (kernel.exists(`${depDir}/package.json`)) continue;
    const sub = await fetchNpmPackageIntoVfs(
      kernel,
      depName,
      depRange,
      visited,
      warnings,
      onLog,
    );
    totalFiles += sub.files;
    totalBytes += sub.bytes;
  }

  return { files: totalFiles, bytes: totalBytes };
}

async function runNpmInstall(
  kernel: WebContainerWasmKernelLike,
  extraPackages: readonly string[] | undefined,
  onLog: (line: string) => void,
): Promise<WebContainerNpmInstallResult> {
  const started = performance.now();
  const warnings: string[] = [];
  const visited = new Set<string>();
  const installedPackages: string[] = [];
  let totalFiles = 0;
  let totalBytes = 0;

  const targets: Array<[string, string]> = [];
  if (extraPackages && extraPackages.length > 0) {
    for (const spec of extraPackages) {
      const atIdx = spec.lastIndexOf('@');
      if (atIdx > 0) {
        targets.push([spec.slice(0, atIdx), spec.slice(atIdx + 1)]);
      } else {
        targets.push([spec, 'latest']);
      }
    }
  } else if (kernel.exists('/workspace/package.json')) {
    const raw = textDecoder.decode(kernel.readFile('/workspace/package.json'));
    const pkg = JSON.parse(raw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    for (const [k, v] of Object.entries(pkg.dependencies ?? {})) targets.push([k, v]);
    for (const [k, v] of Object.entries(pkg.devDependencies ?? {})) targets.push([k, v]);
  }

  for (const [pkgName, range] of targets) {
    const res = await fetchNpmPackageIntoVfs(kernel, pkgName, range, visited, warnings, onLog);
    if (res.files > 0) {
      installedPackages.push(pkgName);
      totalFiles += res.files;
      totalBytes += res.bytes;
    }
  }

  return {
    installedPackages,
    totalFiles,
    totalBytes,
    durationMs: Math.round(performance.now() - started),
    warnings,
  };
}

async function executeSingleSegment(
  kernel: WebContainerWasmKernelLike,
  segment: string,
  cwd: string,
  env: Record<string, string>,
  emit: (stream: 'stdout' | 'stderr', data: string) => void,
): Promise<number> {
  const tokens = tokenizeCommand(segment);
  if (tokens.length === 0) return 0;
  const [cmd, ...args] = tokens;

  // Shell built-ins
  if (cmd === 'pwd') {
    emit('stdout', `${cwd}\n`);
    return 0;
  }
  if (cmd === 'echo') {
    emit('stdout', `${args.join(' ')}\n`);
    return 0;
  }
  if (cmd === 'ls') {
    const target = args[0] ? posixPath.resolve(cwd, args[0]) : cwd;
    try {
      const entries = kernel.readdir(target);
      emit('stdout', `${entries.map((e) => e.name).join('\n')}\n`);
      return 0;
    } catch (e) {
      emit('stderr', `${String(e)}\n`);
      return 1;
    }
  }
  if (cmd === 'cat') {
    if (!args[0]) return 1;
    try {
      const bytes = kernel.readFile(posixPath.resolve(cwd, args[0]));
      emit('stdout', textDecoder.decode(bytes));
      return 0;
    } catch (e) {
      emit('stderr', `${String(e)}\n`);
      return 1;
    }
  }
  if (cmd === 'mkdir') {
    const recursive = args.includes('-p');
    const dirs = args.filter((a) => !a.startsWith('-'));
    for (const d of dirs) {
      kernel.mkdir(posixPath.resolve(cwd, d), recursive);
    }
    return 0;
  }

  // npm commands
  if (cmd === 'npm' || cmd === 'pnpm') {
    const sub = args[0];
    if (sub === 'install' || sub === 'i' || sub === 'add') {
      const pkgs = args.slice(1).filter((a) => !a.startsWith('-'));
      const res = await runNpmInstall(kernel, pkgs.length > 0 ? pkgs : undefined, (line) =>
        emit('stdout', line),
      );
      for (const w of res.warnings) emit('stderr', `warn: ${w}\n`);
      emit(
        'stdout',
        `Installed ${res.installedPackages.length} packages (${res.totalFiles} files) in ${res.durationMs}ms.\n`,
      );
      return 0;
    }
    if (sub === 'run' || sub === 'test') {
      const scriptName = sub === 'test' ? 'test' : args[1];
      if (!scriptName || !kernel.exists('/workspace/package.json')) {
        emit('stderr', `Missing script '${scriptName ?? ''}' or package.json.\n`);
        return 1;
      }
      const pkg = JSON.parse(textDecoder.decode(kernel.readFile('/workspace/package.json'))) as {
        scripts?: Record<string, string>;
      };
      const scriptCmd = pkg.scripts?.[scriptName];
      if (!scriptCmd) {
        emit('stderr', `npm error: Missing script: "${scriptName}"\n`);
        return 1;
      }
      for (const part of splitShellChain(scriptCmd)) {
        const code = await executeSingleSegment(kernel, part, cwd, env, emit);
        if (code !== 0) return code;
      }
      return 0;
    }
  }

  // node command
  if (cmd === 'node') {
    if (args[0] === '-v' || args[0] === '--version') {
      emit('stdout', 'v22.0.0\n');
      return 0;
    }
    const runtime = createNodeRuntime({
      vfs: kernel,
      cwd,
      env,
      argv: args,
      onStdout: (c) => emit('stdout', c),
      onStderr: (c) => emit('stderr', c),
    });
    if (args[0] === '-e' || args[0] === '--eval') {
      return runtime.runCode(args.slice(1).join(' '));
    }
    if (args[0]) {
      return runtime.runFile(posixPath.resolve(cwd, args[0]));
    }
    emit('stderr', 'Interactive node REPL is not supported in non-interactive exec.\n');
    return 1;
  }

  // npx or local node_modules/.bin binary (e.g. tsc, vitest, next)
  const binName = cmd === 'npx' ? args[0] : cmd;
  const binArgs = cmd === 'npx' ? args.slice(1) : args;

  // Built-in zero-network Browser TypeScript & Next.js checker
  if (binName === 'tsc') {
    const scopePaths = binArgs.filter(
      (arg) => !arg.startsWith('-') && (arg.endsWith('.ts') || arg.endsWith('.tsx')),
    );
    const res = runBrowserTypecheck(
      kernel,
      scopePaths.length > 0 ? { scopePaths } : undefined,
    );
    if (res.stdout) emit('stdout', res.stdout);
    if (res.stderr) emit('stderr', res.stderr);
    return res.exitCode;
  }

  // Built-in zero-network Browser Vitest runner
  if (binName === 'vitest') {
    const res = runBrowserTestRunner(kernel, binArgs, cwd, env);
    if (res.stdout) emit('stdout', res.stdout);
    if (res.stderr) emit('stderr', res.stderr);
    return res.exitCode;
  }

  // Built-in `next build` / `next lint` static verification fallback
  if (binName === 'next' && (binArgs[0] === 'build' || binArgs[0] === 'lint')) {
    const res = runBrowserTypecheck(kernel);
    if (res.stdout) emit('stdout', `Next.js 16 browser verify: ${res.stdout}`);
    if (res.stderr) emit('stderr', res.stderr);
    return res.exitCode;
  }

  const binPath = `/workspace/node_modules/.bin/${binName}`;
  if (binName && kernel.exists(binPath)) {
    const runtime = createNodeRuntime({
      vfs: kernel,
      cwd,
      env,
      argv: [binPath, ...binArgs],
      onStdout: (c) => emit('stdout', c),
      onStderr: (c) => emit('stderr', c),
    });
    return runtime.runFile(binPath);
  }

  emit('stderr', `sh: ${cmd}: command not found (run 'npm install' first if it is a project binary)\n`);
  return 127;
}

self.addEventListener('message', async (event: MessageEvent<WebContainerWorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.type) {
      case 'boot': {
        const kernel = await ensureKernel();
        if (activeProjectId !== null && activeProjectId !== req.payload.projectId) {
          resetWorkspace(kernel);
        }
        activeProjectId = req.payload.projectId;
        postResp({
          id: req.id,
          ok: true,
          result: { projectId: activeProjectId, isWasm: kernel.isWasm },
        });
        break;
      }
      case 'syncFiles': {
        const kernel = await ensureKernel();
        if (activeProjectId !== null && activeProjectId !== req.payload.projectId) {
          resetWorkspace(kernel);
        }
        activeProjectId = req.payload.projectId;
        const { syncedCount } = syncWorkspaceFiles(
          kernel,
          req.payload.files as readonly WebContainerFileInput[],
        );
        postResp({
          id: req.id,
          ok: true,
          result: { syncedCount },
        });
        break;
      }
      case 'npmInstall': {
        const kernel = await ensureKernel();
        const res = await runNpmInstall(kernel, req.payload.packages, (line) =>
          postResp({ id: req.id, type: 'chunk', stream: 'stdout', data: line }),
        );
        postResp({ id: req.id, ok: true, result: res });
        break;
      }
      case 'exec': {
        const kernel = await ensureKernel();
        const started = performance.now();
        let stdout = '';
        let stderr = '';
        const emit = (stream: 'stdout' | 'stderr', data: string) => {
          if (stream === 'stdout') stdout += data;
          else stderr += data;
          postResp({ id: req.id, type: 'chunk', stream, data });
        };

        const cwd = req.payload.cwd ?? '/workspace';
        const env = { ...(req.payload.env ?? {}) };
        let exitCode = 0;

        for (const segment of splitShellChain(req.payload.command)) {
          exitCode = await executeSingleSegment(kernel, segment, cwd, env, emit);
          if (exitCode !== 0) break;
        }

        const result: WebContainerExecResult = {
          exitCode,
          stdout,
          stderr,
          durationMs: Math.round(performance.now() - started),
          timedOut: false,
        };
        postResp({ id: req.id, ok: true, result });
        break;
      }
      case 'snapshotWorkspace': {
        const kernel = await ensureKernel();
        postResp({ id: req.id, ok: true, result: kernel.snapshotWorkspaceFiles() });
        break;
      }
      case 'dispose': {
        kernelPromise = null;
        activeProjectId = null;
        postResp({ id: req.id, ok: true, result: { disposed: true } });
        break;
      }
    }
  } catch (err) {
    postResp({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
