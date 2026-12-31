import type { SyncVfsAdapter } from './node-stdlib-shims';
import type { WebContainerDirEntry, WebContainerStat } from './webcontainer.types';

export interface WebContainerWasmKernelLike extends SyncVfsAdapter {
  readonly isWasm: boolean;
  setClock(nowMs: number): void;
  snapshotWorkspaceFiles(): Array<{ path: string; content: string }>;
  resolveSemver(range: string, versions: readonly string[]): string | null;
  extractTarball(
    tgzBytes: Uint8Array,
    targetDir: string,
    stripComponents: number,
  ): { extracted_files: number; total_bytes: number; target_dir: string };
}

interface RawWasmWebContainerKernel {
  set_clock(nowMs: number): void;
  exists(path: string): boolean;
  stat(path: string): WebContainerStat;
  lstat(path: string): WebContainerStat;
  mkdir(path: string, recursive: boolean): void;
  write_file(path: string, bytes: Uint8Array): void;
  append_file(path: string, bytes: Uint8Array): void;
  read_file(path: string): Uint8Array;
  readdir(path: string): WebContainerDirEntry[];
  symlink(target: string, linkPath: string): void;
  readlink(path: string): string;
  unlink(path: string): void;
  rmdir(path: string, recursive: boolean): void;
  rename(from: string, to: string): void;
  chmod(path: string, mode: number): void;
  snapshot_workspace_files(): Array<{ path: string; content: string }>;
  resolve_semver(range: string, versions: readonly string[]): string | null;
  extract_tarball(
    tgzBytes: Uint8Array,
    targetDir: string,
    stripComponents: number,
  ): { extracted_files: number; total_bytes: number; target_dir: string };
}

interface RawWasmModule {
  default: (moduleOrPath?: string | URL) => Promise<unknown>;
  WebContainerKernel: new (nowMs: number) => RawWasmWebContainerKernel;
}

/**
 * Pure TypeScript fallback VFS kernel used strictly in unit tests or environments
 * where `/assets/wasm/webcontainer/webcontainer.js` cannot be fetched.
 */
export class InMemoryFallbackKernel implements WebContainerWasmKernelLike {
  readonly isWasm = false;
  private nowMs = Date.now();
  private readonly files = new Map<string, Uint8Array>();
  private readonly dirs = new Set<string>(['/', '/workspace', '/tmp']);
  private readonly symlinks = new Map<string, string>();

  setClock(nowMs: number): void {
    this.nowMs = nowMs;
  }

  private norm(raw: string): string {
    const parts = raw.replaceAll('\\', '/').split('/').filter(Boolean);
    const stack: string[] = [];
    for (const seg of parts) {
      if (seg === '.') continue;
      if (seg === '..') stack.pop();
      else stack.push(seg);
    }
    return `/${stack.join('/')}`;
  }

  private resolve(raw: string): string {
    let cur = this.norm(raw);
    for (let i = 0; i < 16; i++) {
      const target = this.symlinks.get(cur);
      if (!target) break;
      cur = this.norm(target);
    }
    return cur;
  }

  exists(path: string): boolean {
    const p = this.resolve(path);
    return this.files.has(p) || this.dirs.has(p);
  }

  stat(path: string): WebContainerStat {
    const p = this.resolve(path);
    if (this.dirs.has(p)) {
      return {
        ino: 1,
        kind: 'directory',
        size: 0,
        mode: 0o755,
        mtime_ms: this.nowMs,
        ctime_ms: this.nowMs,
      };
    }
    const f = this.files.get(p);
    if (f) {
      return {
        ino: 2,
        kind: 'file',
        size: f.length,
        mode: 0o644,
        mtime_ms: this.nowMs,
        ctime_ms: this.nowMs,
      };
    }
    throw new Error(`ENOENT: '${path}'`);
  }

  lstat(path: string): WebContainerStat {
    const p = this.norm(path);
    if (this.symlinks.has(p)) {
      return {
        ino: 3,
        kind: 'symlink',
        size: this.symlinks.get(p)!.length,
        mode: 0o777,
        mtime_ms: this.nowMs,
        ctime_ms: this.nowMs,
      };
    }
    return this.stat(p);
  }

  mkdir(path: string, recursive: boolean): void {
    const p = this.norm(path);
    if (this.dirs.has(p)) {
      if (!recursive) throw new Error(`EEXIST: '${p}'`);
      return;
    }
    const parts = p.split('/').filter(Boolean);
    let cur = '';
    for (const seg of parts) {
      cur = `${cur}/${seg}`;
      this.dirs.add(cur);
    }
  }

  writeFile(path: string, data: Uint8Array): void {
    const p = this.resolve(path);
    const parent = p.slice(0, p.lastIndexOf('/')) || '/';
    this.mkdir(parent, true);
    this.files.set(p, new Uint8Array(data));
  }

  appendFile(path: string, data: Uint8Array): void {
    const p = this.resolve(path);
    const prev = this.files.get(p);
    if (!prev) {
      this.writeFile(p, data);
      return;
    }
    const merged = new Uint8Array(prev.length + data.length);
    merged.set(prev, 0);
    merged.set(data, prev.length);
    this.files.set(p, merged);
  }

  readFile(path: string): Uint8Array {
    const p = this.resolve(path);
    const f = this.files.get(p);
    if (!f) throw new Error(`ENOENT: '${path}'`);
    return new Uint8Array(f);
  }

  readdir(path: string): WebContainerDirEntry[] {
    const p = this.resolve(path);
    if (!this.dirs.has(p)) throw new Error(`ENOENT: '${path}'`);
    const prefix = p === '/' ? '/' : `${p}/`;
    const entries = new Map<string, WebContainerDirEntry>();
    for (const d of this.dirs) {
      if (d !== p && d.startsWith(prefix)) {
        const rest = d.slice(prefix.length);
        if (!rest.includes('/')) entries.set(rest, { name: rest, kind: 'directory' });
      }
    }
    for (const f of this.files.keys()) {
      if (f.startsWith(prefix)) {
        const rest = f.slice(prefix.length);
        if (!rest.includes('/')) entries.set(rest, { name: rest, kind: 'file' });
      }
    }
    for (const s of this.symlinks.keys()) {
      if (s.startsWith(prefix)) {
        const rest = s.slice(prefix.length);
        if (!rest.includes('/')) entries.set(rest, { name: rest, kind: 'symlink' });
      }
    }
    return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  symlink(target: string, linkPath: string): void {
    this.symlinks.set(this.norm(linkPath), target);
  }

  readlink(path: string): string {
    const t = this.symlinks.get(this.norm(path));
    if (!t) throw new Error(`EINVAL: '${path}'`);
    return t;
  }

  unlink(path: string): void {
    const p = this.norm(path);
    if (!this.files.delete(p) && !this.symlinks.delete(p)) {
      throw new Error(`ENOENT: '${path}'`);
    }
  }

  rmdir(path: string, recursive: boolean): void {
    const p = this.norm(path);
    if (!this.dirs.has(p)) throw new Error(`ENOENT: '${path}'`);
    const prefix = `${p}/`;
    if (!recursive) {
      for (const f of this.files.keys()) {
        if (f.startsWith(prefix)) throw new Error(`ENOTEMPTY: '${p}'`);
      }
    }
    for (const f of [...this.files.keys()]) {
      if (f.startsWith(prefix)) this.files.delete(f);
    }
    for (const d of [...this.dirs]) {
      if (d === p || d.startsWith(prefix)) this.dirs.delete(d);
    }
  }

  rename(from: string, to: string): void {
    const f = this.norm(from);
    const t = this.norm(to);
    const data = this.files.get(f);
    if (!data) throw new Error(`ENOENT: '${from}'`);
    this.files.delete(f);
    this.writeFile(t, data);
  }

  chmod(): void {
    // no-op in fallback
  }

  snapshotWorkspaceFiles(): Array<{ path: string; content: string }> {
    const decoder = new TextDecoder();
    const out: Array<{ path: string; content: string }> = [];
    for (const [path, bytes] of this.files.entries()) {
      if (!path.startsWith('/workspace/')) continue;
      if (path.includes('/node_modules/') || path.includes('/.next/')) continue;
      out.push({ path, content: decoder.decode(bytes) });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  resolveSemver(range: string, versions: readonly string[]): string | null {
    if (versions.length === 0) return null;
    if (range === 'latest' || range === '*') return versions[versions.length - 1];
    const clean = range.replace(/^[\^~>=<]+/, '');
    return versions.find((v) => v === clean) ?? versions[versions.length - 1];
  }

  extractTarball(): { extracted_files: number; total_bytes: number; target_dir: string } {
    throw new Error('Tarball extraction requires compiled Rust WASM webcontainer kernel.');
  }
}

export async function loadWebContainerKernel(
  wasmBaseUrl = '/assets/wasm/webcontainer',
): Promise<WebContainerWasmKernelLike> {
  try {
    const jsUrl = `${wasmBaseUrl}/webcontainer.js`;
    const wasmUrl = `${wasmBaseUrl}/webcontainer_bg.wasm`;
    const mod = (await import(/* @vite-ignore */ jsUrl)) as RawWasmModule;
    await mod.default(wasmUrl);
    const raw = new mod.WebContainerKernel(Date.now());
    return {
      isWasm: true,
      setClock: (ms) => raw.set_clock(ms),
      exists: (p) => raw.exists(p),
      stat: (p) => raw.stat(p),
      lstat: (p) => raw.lstat(p),
      mkdir: (p, r) => raw.mkdir(p, r),
      writeFile: (p, d) => raw.write_file(p, d),
      appendFile: (p, d) => raw.append_file(p, d),
      readFile: (p) => raw.read_file(p),
      readdir: (p) => raw.readdir(p),
      symlink: (t, l) => raw.symlink(t, l),
      readlink: (p) => raw.readlink(p),
      unlink: (p) => raw.unlink(p),
      rmdir: (p, r) => raw.rmdir(p, r),
      rename: (f, t) => raw.rename(f, t),
      chmod: (p, m) => raw.chmod(p, m),
      snapshotWorkspaceFiles: () => raw.snapshot_workspace_files(),
      resolveSemver: (range, versions) => raw.resolve_semver(range, versions),
      extractTarball: (bytes, targetDir, strip) => raw.extract_tarball(bytes, targetDir, strip),
    };
  } catch {
    return new InMemoryFallbackKernel();
  }
}

const syncTextEncoder = new TextEncoder();

function normalizeWorkspaceRelPath(rawPath: string): string {
  return rawPath.replaceAll('\\', '/').replace(/^\/+/, '').replace(/^workspace\//, '');
}

/**
 * Completely resets `/workspace` (used when switching between projects in a shared worker).
 */
export function resetWorkspace(kernel: WebContainerWasmKernelLike): void {
  if (kernel.exists('/workspace')) {
    try {
      kernel.rmdir('/workspace', true);
    } catch {
      // Fallback: unlink snapshotted files individually
      for (const existing of kernel.snapshotWorkspaceFiles()) {
        try {
          kernel.unlink(existing.path);
        } catch {
          // ignore
        }
      }
    }
  }
  kernel.mkdir('/workspace', true);
}

/**
 * Mirrors the incoming file manifest into `/workspace`, pruning stale non-`node_modules`
 * files so deleted or prior-run ghost files never pollute TypeScript/test verification.
 */
export function syncWorkspaceFiles(
  kernel: WebContainerWasmKernelLike,
  files: readonly { readonly path: string; readonly content: string }[],
): { readonly syncedCount: number; readonly prunedCount: number } {
  kernel.mkdir('/workspace', true);

  const incoming = new Map<string, string>();
  for (const file of files) {
    const norm = normalizeWorkspaceRelPath(file.path);
    if (!norm) continue;
    incoming.set(norm, file.content);
  }

  let prunedCount = 0;
  for (const existing of kernel.snapshotWorkspaceFiles()) {
    const norm = normalizeWorkspaceRelPath(existing.path);
    if (!norm || norm.startsWith('node_modules/') || norm.startsWith('.next/')) {
      continue;
    }
    if (!incoming.has(norm)) {
      try {
        kernel.unlink(`/workspace/${norm}`);
        prunedCount++;
      } catch {
        // ignore already removed
      }
    }
  }

  for (const [norm, content] of incoming.entries()) {
    kernel.writeFile(`/workspace/${norm}`, syncTextEncoder.encode(content));
  }

  return { syncedCount: incoming.size, prunedCount };
}
