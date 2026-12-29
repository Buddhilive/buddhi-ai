import { transpileTsEsmToCjs } from './browser-ts-transpiler';
import type { WebContainerDirEntry, WebContainerStat } from './webcontainer.types';

/**
 * Synchronous VFS contract satisfied by the Rust WASM WebContainerKernel (or SharedArrayBuffer
 * syscall client inside child Node process workers).
 */
export interface SyncVfsAdapter {
  exists(path: string): boolean;
  stat(path: string): WebContainerStat;
  lstat(path: string): WebContainerStat;
  mkdir(path: string, recursive: boolean): void;
  writeFile(path: string, data: Uint8Array): void;
  appendFile(path: string, data: Uint8Array): void;
  readFile(path: string): Uint8Array;
  readdir(path: string): WebContainerDirEntry[];
  symlink(target: string, linkPath: string): void;
  readlink(path: string): string;
  unlink(path: string): void;
  rmdir(path: string, recursive: boolean): void;
  rename(from: string, to: string): void;
  chmod(path: string, mode: number): void;
}

export interface NodeRuntimeOptions {
  readonly vfs: SyncVfsAdapter;
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly argv: string[];
  readonly onStdout: (chunk: string) => void;
  readonly onStderr: (chunk: string) => void;
  readonly onSpawnSync?: (command: string, args: string[], cwd: string) => {
    readonly status: number;
    readonly stdout: string;
    readonly stderr: string;
  };
  readonly onRegisterHttpServer?: (
    port: number,
    handler: (req: unknown, res: unknown) => void,
  ) => void;
  /** Optional virtual modules (e.g. `vitest`, `react`, `next/link`) resolved before `node_modules`. */
  readonly virtualModules?: Readonly<Record<string, unknown>>;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// ---- POSIX path shim ----
export const posixPath = {
  sep: '/',
  delimiter: ':',
  isAbsolute(p: string): boolean {
    return p.startsWith('/');
  },
  normalize(raw: string): string {
    if (!raw) return '.';
    const isAbs = raw.startsWith('/');
    const parts = raw.replaceAll('\\', '/').split('/');
    const stack: string[] = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (stack.length > 0 && stack[stack.length - 1] !== '..') {
          stack.pop();
        } else if (!isAbs) {
          stack.push('..');
        }
      } else {
        stack.push(part);
      }
    }
    const joined = stack.join('/');
    if (isAbs) return `/${joined}`;
    return joined || '.';
  },
  join(...segments: string[]): string {
    const filtered = segments.filter((s) => s.length > 0);
    if (filtered.length === 0) return '.';
    return posixPath.normalize(filtered.join('/'));
  },
  resolve(...segments: string[]): string {
    let resolved = '';
    for (let i = segments.length - 1; i >= 0; i--) {
      const seg = segments[i];
      if (!seg) continue;
      resolved = resolved ? `${seg}/${resolved}` : seg;
      if (seg.startsWith('/')) break;
    }
    if (!resolved.startsWith('/')) {
      resolved = `/${resolved}`;
    }
    return posixPath.normalize(resolved);
  },
  dirname(p: string): string {
    const norm = posixPath.normalize(p);
    if (norm === '/') return '/';
    const idx = norm.lastIndexOf('/');
    if (idx < 0) return '.';
    if (idx === 0) return '/';
    return norm.slice(0, idx);
  },
  basename(p: string, ext?: string): string {
    const norm = posixPath.normalize(p);
    if (norm === '/') return '';
    const idx = norm.lastIndexOf('/');
    const base = idx >= 0 ? norm.slice(idx + 1) : norm;
    if (ext && base.endsWith(ext)) {
      return base.slice(0, base.length - ext.length);
    }
    return base;
  },
  extname(p: string): string {
    const base = posixPath.basename(p);
    const idx = base.lastIndexOf('.');
    return idx > 0 ? base.slice(idx) : '';
  },
  relative(from: string, to: string): string {
    const f = posixPath.resolve(from).split('/').filter(Boolean);
    const t = posixPath.resolve(to).split('/').filter(Boolean);
    let common = 0;
    while (common < f.length && common < t.length && f[common] === t[common]) {
      common++;
    }
    const ups = new Array(f.length - common).fill('..');
    const rest = t.slice(common);
    return [...ups, ...rest].join('/') || '';
  },
  parse(p: string) {
    const dir = posixPath.dirname(p);
    const base = posixPath.basename(p);
    const ext = posixPath.extname(base);
    const name = ext ? base.slice(0, -ext.length) : base;
    return { root: p.startsWith('/') ? '/' : '', dir, base, ext, name };
  },
};

// ---- Minimal Buffer shim ----
export class NodeBuffer extends Uint8Array {
  static fromInput(
    input: string | ArrayLike<number> | ArrayBuffer | Uint8Array,
    encoding: 'utf8' | 'utf-8' | 'base64' | 'hex' = 'utf8',
  ): NodeBuffer {
    if (typeof input === 'string') {
      if (encoding === 'base64') {
        const bin = atob(input);
        const out = new NodeBuffer(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
      }
      if (encoding === 'hex') {
        const clean = input.length % 2 === 0 ? input : `0${input}`;
        const out = new NodeBuffer(clean.length / 2);
        for (let i = 0; i < out.length; i++) {
          out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
        }
        return out;
      }
      const encoded = textEncoder.encode(input);
      const out = new NodeBuffer(encoded.length);
      out.set(encoded);
      return out;
    }
    if (input instanceof ArrayBuffer) {
      const view = new Uint8Array(input);
      const out = new NodeBuffer(view.length);
      out.set(view);
      return out;
    }
    const out = new NodeBuffer(input.length);
    out.set(input);
    return out;
  }

  static alloc(size: number, fill = 0): NodeBuffer {
    const buf = new NodeBuffer(size);
    if (fill !== 0) buf.fill(fill);
    return buf;
  }

  static concat(list: readonly Uint8Array[]): NodeBuffer {
    const total = list.reduce((sum, item) => sum + item.length, 0);
    const out = new NodeBuffer(total);
    let offset = 0;
    for (const item of list) {
      out.set(item, offset);
      offset += item.length;
    }
    return out;
  }

  static isBuffer(val: unknown): val is NodeBuffer {
    return val instanceof NodeBuffer || val instanceof Uint8Array;
  }

  override toString(encoding: 'utf8' | 'utf-8' | 'base64' | 'hex' = 'utf8'): string {
    if (encoding === 'base64') {
      let bin = '';
      for (let i = 0; i < this.length; i++) bin += String.fromCharCode(this[i]);
      return btoa(bin);
    }
    if (encoding === 'hex') {
      return Array.from(this, (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return textDecoder.decode(this);
  }
}

export const NodeBufferGlobal = Object.assign(NodeBuffer, {
  from: NodeBuffer.fromInput,
});

// ---- Minimal EventEmitter shim ----
export class NodeEventEmitter {
  private readonly listeners = new Map<string | symbol, Array<(...args: unknown[]) => void>>();

  on(event: string | symbol, fn: (...args: unknown[]) => void): this {
    const list = this.listeners.get(event) ?? [];
    list.push(fn);
    this.listeners.set(event, list);
    return this;
  }

  addListener(event: string | symbol, fn: (...args: unknown[]) => void): this {
    return this.on(event, fn);
  }

  once(event: string | symbol, fn: (...args: unknown[]) => void): this {
    const wrapper = (...args: unknown[]) => {
      this.off(event, wrapper);
      fn(...args);
    };
    return this.on(event, wrapper);
  }

  off(event: string | symbol, fn: (...args: unknown[]) => void): this {
    const list = this.listeners.get(event);
    if (!list) return this;
    this.listeners.set(
      event,
      list.filter((l) => l !== fn),
    );
    return this;
  }

  removeListener(event: string | symbol, fn: (...args: unknown[]) => void): this {
    return this.off(event, fn);
  }

  removeAllListeners(event?: string | symbol): this {
    if (event === undefined) {
      this.listeners.clear();
    } else {
      this.listeners.delete(event);
    }
    return this;
  }

  emit(event: string | symbol, ...args: unknown[]): boolean {
    const list = this.listeners.get(event);
    if (!list || list.length === 0) return false;
    for (const fn of [...list]) {
      fn(...args);
    }
    return true;
  }
}

class ProcessExitSignal extends Error {
  constructor(readonly code: number) {
    super(`Process exited with code ${code}`);
  }
}

/**
 * Create a self-contained Node.js-compatible runtime environment (CommonJS `require`,
 * stdlib builtins, `process`, `Buffer`, `console`) backed by `SyncVfsAdapter`.
 */
export function createNodeRuntime(options: NodeRuntimeOptions) {
  let currentCwd = posixPath.resolve(options.cwd || '/workspace');
  const env: Record<string, string> = {
    NODE_ENV: 'development',
    PATH: '/workspace/node_modules/.bin:/usr/local/bin:/usr/bin:/bin',
    HOME: '/workspace',
    ...options.env,
  };

  const resolveFsPath = (raw: string): string =>
    posixPath.isAbsolute(raw) ? posixPath.normalize(raw) : posixPath.resolve(currentCwd, raw);

  const toStatObj = (st: WebContainerStat) => ({
    ...st,
    isFile: () => st.kind === 'file',
    isDirectory: () => st.kind === 'directory',
    isSymbolicLink: () => st.kind === 'symlink',
    mtimeMs: st.mtime_ms,
    ctimeMs: st.ctime_ms,
    mtime: new Date(st.mtime_ms),
    ctime: new Date(st.ctime_ms),
  });

  const fsSync = {
    existsSync: (p: string) => options.vfs.exists(resolveFsPath(p)),
    statSync: (p: string) => toStatObj(options.vfs.stat(resolveFsPath(p))),
    lstatSync: (p: string) => toStatObj(options.vfs.lstat(resolveFsPath(p))),
    mkdirSync: (p: string, opts?: { recursive?: boolean }) =>
      options.vfs.mkdir(resolveFsPath(p), Boolean(opts?.recursive)),
    readFileSync: (p: string, enc?: string | { encoding?: string }) => {
      const bytes = options.vfs.readFile(resolveFsPath(p));
      const encoding = typeof enc === 'string' ? enc : enc?.encoding;
      const buf = NodeBuffer.fromInput(bytes);
      return encoding ? buf.toString(encoding as 'utf8') : buf;
    },
    writeFileSync: (p: string, data: string | Uint8Array) => {
      const bytes = typeof data === 'string' ? textEncoder.encode(data) : data;
      options.vfs.writeFile(resolveFsPath(p), bytes);
    },
    appendFileSync: (p: string, data: string | Uint8Array) => {
      const bytes = typeof data === 'string' ? textEncoder.encode(data) : data;
      options.vfs.appendFile(resolveFsPath(p), bytes);
    },
    readdirSync: (p: string, opts?: { withFileTypes?: boolean }) => {
      const entries = options.vfs.readdir(resolveFsPath(p));
      if (opts?.withFileTypes) {
        return entries.map((e) => ({
          name: e.name,
          isFile: () => e.kind === 'file',
          isDirectory: () => e.kind === 'directory',
          isSymbolicLink: () => e.kind === 'symlink',
        }));
      }
      return entries.map((e) => e.name);
    },
    unlinkSync: (p: string) => options.vfs.unlink(resolveFsPath(p)),
    rmdirSync: (p: string, opts?: { recursive?: boolean }) =>
      options.vfs.rmdir(resolveFsPath(p), Boolean(opts?.recursive)),
    rmSync: (p: string, opts?: { recursive?: boolean; force?: boolean }) => {
      const target = resolveFsPath(p);
      if (!options.vfs.exists(target)) {
        if (opts?.force) return;
        throw new Error(`ENOENT: no such file or directory '${target}'`);
      }
      const st = options.vfs.lstat(target);
      if (st.kind === 'directory') {
        options.vfs.rmdir(target, Boolean(opts?.recursive));
      } else {
        options.vfs.unlink(target);
      }
    },
    renameSync: (from: string, to: string) =>
      options.vfs.rename(resolveFsPath(from), resolveFsPath(to)),
    symlinkSync: (target: string, linkPath: string) =>
      options.vfs.symlink(target, resolveFsPath(linkPath)),
    readlinkSync: (p: string) => options.vfs.readlink(resolveFsPath(p)),
    realpathSync: (p: string) => resolveFsPath(p),
    chmodSync: (p: string, mode: number) => options.vfs.chmod(resolveFsPath(p), mode),
    promises: {
      readFile: async (p: string, enc?: string | { encoding?: string }) =>
        fsSync.readFileSync(p, enc),
      writeFile: async (p: string, data: string | Uint8Array) => fsSync.writeFileSync(p, data),
      appendFile: async (p: string, data: string | Uint8Array) => fsSync.appendFileSync(p, data),
      mkdir: async (p: string, opts?: { recursive?: boolean }) => fsSync.mkdirSync(p, opts),
      readdir: async (p: string, opts?: { withFileTypes?: boolean }) => fsSync.readdirSync(p, opts),
      stat: async (p: string) => fsSync.statSync(p),
      lstat: async (p: string) => fsSync.lstatSync(p),
      unlink: async (p: string) => fsSync.unlinkSync(p),
      rm: async (p: string, opts?: { recursive?: boolean; force?: boolean }) =>
        fsSync.rmSync(p, opts),
      rename: async (from: string, to: string) => fsSync.renameSync(from, to),
      access: async (p: string) => {
        if (!fsSync.existsSync(p)) {
          throw new Error(`ENOENT: '${p}'`);
        }
      },
    },
  };

  const processObj = Object.assign(new NodeEventEmitter(), {
    argv: ['node', ...options.argv],
    env,
    platform: 'linux',
    arch: 'wasm32',
    version: 'v22.0.0',
    versions: { node: '22.0.0', v8: '12.0.0', modules: '127' },
    cwd: () => currentCwd,
    chdir: (dir: string) => {
      const next = resolveFsPath(dir);
      const st = options.vfs.stat(next);
      if (st.kind !== 'directory') throw new Error(`ENOTDIR: '${next}'`);
      currentCwd = next;
    },
    exit: (code = 0): never => {
      throw new ProcessExitSignal(code);
    },
    nextTick: (fn: (...a: unknown[]) => void, ...args: unknown[]) =>
      queueMicrotask(() => fn(...args)),
    hrtime: Object.assign(
      (prev?: [number, number]): [number, number] => {
        const ms = performance.now();
        const sec = Math.floor(ms / 1000);
        const ns = Math.floor((ms % 1000) * 1e6);
        if (!prev) return [sec, ns];
        return [sec - prev[0], ns - prev[1]];
      },
      { bigint: () => BigInt(Math.floor(performance.now() * 1e6)) },
    ),
    stdout: {
      isTTY: false,
      write: (chunk: string | Uint8Array) => {
        options.onStdout(typeof chunk === 'string' ? chunk : textDecoder.decode(chunk));
        return true;
      },
    },
    stderr: {
      isTTY: false,
      write: (chunk: string | Uint8Array) => {
        options.onStderr(typeof chunk === 'string' ? chunk : textDecoder.decode(chunk));
        return true;
      },
    },
  });

  const formatConsoleArgs = (args: unknown[]): string =>
    args
      .map((a) => {
        if (typeof a === 'string') return a;
        try {
          return JSON.stringify(a);
        } catch {
          return String(a);
        }
      })
      .join(' ');

  const nodeConsole = {
    log: (...args: unknown[]) => options.onStdout(`${formatConsoleArgs(args)}\n`),
    info: (...args: unknown[]) => options.onStdout(`${formatConsoleArgs(args)}\n`),
    warn: (...args: unknown[]) => options.onStderr(`${formatConsoleArgs(args)}\n`),
    error: (...args: unknown[]) => options.onStderr(`${formatConsoleArgs(args)}\n`),
    debug: (...args: unknown[]) => options.onStdout(`${formatConsoleArgs(args)}\n`),
  };

  const assertShim = Object.assign(
    (condition: unknown, message?: string) => {
      if (!condition) throw new Error(message ?? 'Assertion failed');
    },
    {
      ok: (condition: unknown, message?: string) => {
        if (!condition) throw new Error(message ?? 'Assertion failed');
      },
      strictEqual: (actual: unknown, expected: unknown, message?: string) => {
        if (!Object.is(actual, expected)) {
          throw new Error(
            message ?? `Expected ${JSON.stringify(actual)} === ${JSON.stringify(expected)}`,
          );
        }
      },
      notStrictEqual: (actual: unknown, expected: unknown, message?: string) => {
        if (Object.is(actual, expected)) {
          throw new Error(
            message ?? `Expected ${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`,
          );
        }
      },
      deepStrictEqual: (actual: unknown, expected: unknown, message?: string) => {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          throw new Error(
            message ??
              `Deep equality failed:\nActual:   ${JSON.stringify(actual)}\nExpected: ${JSON.stringify(expected)}`,
          );
        }
      },
      throws: (fn: () => void, message?: string) => {
        let threw = false;
        try {
          fn();
        } catch {
          threw = true;
        }
        if (!threw) throw new Error(message ?? 'Expected function to throw');
      },
      fail: (message?: string) => {
        throw new Error(message ?? 'Assertion failed');
      },
    },
  );

  const builtins: Record<string, unknown> = {
    fs: fsSync,
    'fs/promises': fsSync.promises,
    path: posixPath,
    'path/posix': posixPath,
    process: processObj,
    buffer: { Buffer: NodeBufferGlobal },
    events: { EventEmitter: NodeEventEmitter },
    url: {
      URL,
      URLSearchParams,
      fileURLToPath: (u: string | URL) => new URL(String(u)).pathname,
      pathToFileURL: (p: string) => new URL(`file://${resolveFsPath(p)}`),
    },
    os: {
      platform: () => 'linux',
      arch: () => 'wasm32',
      tmpdir: () => '/tmp',
      homedir: () => '/workspace',
      EOL: '\n',
      cpus: () => [{ model: 'WebContainer WASM CPU', speed: 2400 }],
      endianness: () => 'LE',
    },
    util: {
      TextEncoder,
      TextDecoder,
      inspect: (v: unknown) => {
        try {
          return JSON.stringify(v, null, 2);
        } catch {
          return String(v);
        }
      },
      format: (...args: unknown[]) => formatConsoleArgs(args),
      promisify: <T extends (...a: unknown[]) => unknown>(fn: T) => fn,
      types: {
        isUint8Array: (v: unknown) => v instanceof Uint8Array,
        isDate: (v: unknown) => v instanceof Date,
        isRegExp: (v: unknown) => v instanceof RegExp,
      },
    },
    crypto: {
      randomUUID: () => globalThis.crypto.randomUUID(),
      randomBytes: (size: number) => {
        const buf = NodeBuffer.alloc(size);
        globalThis.crypto.getRandomValues(buf);
        return buf;
      },
    },
    assert: assertShim,
    'assert/strict': assertShim,
    stream: {
      Stream: NodeEventEmitter,
      Readable: NodeEventEmitter,
      Writable: NodeEventEmitter,
      PassThrough: NodeEventEmitter,
      Transform: NodeEventEmitter,
    },
    http: {
      createServer: (handler: (req: unknown, res: unknown) => void) => {
        const server = Object.assign(new NodeEventEmitter(), {
          listen: (port: number, cb?: () => void) => {
            options.onRegisterHttpServer?.(port, handler);
            cb?.();
            return server;
          },
          close: (cb?: () => void) => {
            cb?.();
            return server;
          },
        });
        return server;
      },
    },
    child_process: {
      spawnSync: (cmd: string, args: string[] = [], opts?: { cwd?: string }) => {
        if (!options.onSpawnSync) {
          return { status: 1, stdout: '', stderr: 'spawnSync not wired in this runtime' };
        }
        return options.onSpawnSync(cmd, args, opts?.cwd ?? currentCwd);
      },
    },
  };

  const moduleCache = new Map<string, { exports: unknown }>();

  const tryResolveFile = (candidate: string): string | null => {
    const extensions = ['', '.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs', '.json'];
    for (const ext of extensions) {
      const p = `${candidate}${ext}`;
      if (options.vfs.exists(p) && options.vfs.stat(p).kind === 'file') {
        return p;
      }
    }
    // Support ESM TypeScript convention where imports reference `.js`/`.mjs` for `.ts`/`.tsx` files
    if (/\.(?:m?js|cjs)$/i.test(candidate)) {
      const stem = candidate.replace(/\.(?:m?js|cjs)$/i, '');
      for (const ext of ['.ts', '.tsx', '.jsx']) {
        const p = `${stem}${ext}`;
        if (options.vfs.exists(p) && options.vfs.stat(p).kind === 'file') {
          return p;
        }
      }
    }
    if (options.vfs.exists(candidate) && options.vfs.stat(candidate).kind === 'directory') {
      const pkgPath = `${candidate}/package.json`;
      if (options.vfs.exists(pkgPath)) {
        try {
          const pkg = JSON.parse(textDecoder.decode(options.vfs.readFile(pkgPath))) as {
            main?: string;
          };
          if (pkg.main) {
            const resolvedMain = tryResolveFile(posixPath.resolve(candidate, pkg.main));
            if (resolvedMain) return resolvedMain;
          }
        } catch {
          // ignore malformed package.json
        }
      }
      for (const idx of ['index.ts', 'index.tsx', 'index.js', 'index.jsx', 'index.cjs', 'index.json']) {
        const idxPath = `${candidate}/${idx}`;
        if (options.vfs.exists(idxPath) && options.vfs.stat(idxPath).kind === 'file') {
          return idxPath;
        }
      }
    }
    return null;
  };

  const resolveModulePath = (specifier: string, fromDir: string): string => {
    if (options.virtualModules && Object.prototype.hasOwnProperty.call(options.virtualModules, specifier)) {
      return `virtual:${specifier}`;
    }

    const clean = specifier.startsWith('node:') ? specifier.slice(5) : specifier;
    if (clean in builtins) return `node:${clean}`;

    // Ignore CSS/style side-effect imports inside Node/Vitest worker runtime
    if (/\.(?:css|scss|sass|less)$/i.test(clean)) {
      return `style:${clean}`;
    }

    // Next.js / tsconfig `@/` alias -> `/workspace/src/`
    if (clean.startsWith('@/')) {
      const aliasTarget = posixPath.join('/workspace/src', clean.slice(2));
      const found = tryResolveFile(aliasTarget);
      if (found) return found;
      throw new Error(`MODULE_NOT_FOUND: Cannot find module '${specifier}' from '${fromDir}'`);
    }

    // Phase 2 hook: map native @next/swc-* bindings to @next/swc-wasm-nodejs
    if (clean.startsWith('@next/swc-') && clean !== '@next/swc-wasm-nodejs') {
      return resolveModulePath('@next/swc-wasm-nodejs', fromDir);
    }

    if (clean.startsWith('.') || clean.startsWith('/')) {
      const target = clean.startsWith('/') ? clean : posixPath.resolve(fromDir, clean);
      const found = tryResolveFile(target);
      if (found) return found;
      throw new Error(`MODULE_NOT_FOUND: Cannot find module '${specifier}' from '${fromDir}'`);
    }

    // Walk up node_modules directories
    let dir = fromDir;
    while (true) {
      const nmCandidate = posixPath.join(dir, 'node_modules', clean);
      const found = tryResolveFile(nmCandidate);
      if (found) return found;
      const parent = posixPath.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }

    throw new Error(`MODULE_NOT_FOUND: Cannot find package '${specifier}' from '${fromDir}'`);
  };

  const createRequire = (fromDir: string) => {
    const req = (specifier: string): unknown => {
      const resolved = resolveModulePath(specifier, fromDir);
      if (resolved.startsWith('virtual:')) {
        return options.virtualModules?.[resolved.slice(8)];
      }
      if (resolved.startsWith('node:')) {
        return builtins[resolved.slice(5)];
      }
      if (resolved.startsWith('style:')) {
        return new Proxy<Record<string, string>>(
          {},
          { get: (_target, prop) => (typeof prop === 'string' ? prop : '') },
        );
      }
      const cached = moduleCache.get(resolved);
      if (cached) return cached.exports;

      const rawSource = textDecoder.decode(options.vfs.readFile(resolved));
      if (resolved.endsWith('.json')) {
        const parsed = JSON.parse(rawSource);
        moduleCache.set(resolved, { exports: parsed });
        return parsed;
      }

      const needsTranspile =
        /\.(?:ts|tsx|mts|cts|mjs|jsx)$/i.test(resolved) ||
        /^\s*(?:import|export)\s/m.test(rawSource);
      const source = needsTranspile
        ? transpileTsEsmToCjs(rawSource, { filename: resolved })
        : rawSource;

      const mod: { exports: unknown } = { exports: {} };
      moduleCache.set(resolved, mod);
      const modDir = posixPath.dirname(resolved);
      const modRequire = createRequire(modDir);

      const wrapped = new Function(
        'exports',
        'require',
        'module',
        '__filename',
        '__dirname',
        'process',
        'Buffer',
        'console',
        source,
      );
      wrapped(
        mod.exports,
        modRequire,
        mod,
        resolved,
        modDir,
        processObj,
        NodeBufferGlobal,
        nodeConsole,
      );
      return mod.exports;
    };
    req.resolve = (specifier: string) => resolveModulePath(specifier, fromDir);
    return req;
  };

  builtins['module'] = {
    builtinModules: Object.keys(builtins),
    createRequire: (filename: string) => createRequire(posixPath.dirname(resolveFsPath(filename))),
  };

  const runFile = (filePath: string): number => {
    const resolved = resolveFsPath(filePath);
    try {
      const rootRequire = createRequire(posixPath.dirname(resolved));
      rootRequire(resolved);
      return 0;
    } catch (err) {
      if (err instanceof ProcessExitSignal) {
        return err.code;
      }
      const msg = err instanceof Error ? err.stack ?? err.message : String(err);
      options.onStderr(`${msg}\n`);
      return 1;
    }
  };

  const runCode = (code: string, filename = '/workspace/__eval__.cjs'): number => {
    try {
      const resolvedFilename = resolveFsPath(filename);
      const codeDir = posixPath.dirname(resolvedFilename);
      const mod: { exports: unknown } = { exports: {} };
      const req = createRequire(codeDir);
      const fn = new Function(
        'exports',
        'require',
        'module',
        '__filename',
        '__dirname',
        'process',
        'Buffer',
        'console',
        code,
      );
      fn(mod.exports, req, mod, resolvedFilename, codeDir, processObj, NodeBuffer, nodeConsole);
      return 0;
    } catch (err) {
      if (err instanceof ProcessExitSignal) {
        return err.code;
      }
      const msg = err instanceof Error ? err.stack ?? err.message : String(err);
      options.onStderr(`${msg}\n`);
      return 1;
    }
  };

  return { runFile, runCode, createRequire, process: processObj, fs: fsSync };
}
