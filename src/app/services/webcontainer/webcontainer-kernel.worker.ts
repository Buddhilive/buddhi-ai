/// <reference lib="webworker" />

import { posixPath } from './node-stdlib-shims';
import { executeShellCommand } from './webcontainer-shell';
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
        const exitCode = await executeShellCommand(kernel, req.payload.command, {
          cwd,
          env,
          emit,
          onNpmInstall: async (pkgs) => {
            const res = await runNpmInstall(kernel, pkgs, (line) => emit('stdout', line));
            for (const w of res.warnings) emit('stderr', `warn: ${w}\n`);
            emit(
              'stdout',
              `Installed ${res.installedPackages.length} packages (${res.totalFiles} files) in ${res.durationMs}ms.\n`,
            );
            return 0;
          },
        });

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
