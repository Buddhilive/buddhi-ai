import { runBrowserTestRunner } from './browser-test-runner';
import { runBrowserTypecheck } from './browser-ts-compiler';
import { createNodeRuntime, posixPath } from './node-stdlib-shims';
import type { WebContainerWasmKernelLike } from './webcontainer-wasm-bridge';

const textDecoder = new TextDecoder();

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

const TYPECHECK_FALLBACK_SCRIPTS = new Set([
  'lint',
  'eslint',
  'typecheck',
  'type-check',
  'types',
  'tsc',
  'check',
  'verify',
  'validate',
  'build',
  'compile',
]);

const TEST_FALLBACK_SCRIPTS = new Set(['test', 'tests', 'unit', 'test:unit']);

const NPX_SKIP_FLAGS = new Set(['-y', '--yes', '-q', '--quiet', '--no-install', '--no']);

export interface WebContainerShellOptions {
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly emit: (stream: 'stdout' | 'stderr', data: string) => void;
  readonly onNpmInstall?: (
    packages: readonly string[] | undefined,
  ) => Promise<number>;
}

export function splitShellChain(command: string): string[] {
  return command
    .split(/&&|;/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function tokenizeCommand(segment: string): string[] {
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

function resolvePackageManagerScript(
  cmd: 'npm' | 'pnpm' | 'yarn',
  args: readonly string[],
): string | null {
  const nonFlags = args.filter((a) => !a.startsWith('-'));
  const sub = nonFlags[0];
  if (!sub) return null;
  if (sub === 'run' || sub === 'run-script') {
    return nonFlags[1] ?? null;
  }
  if (sub === 'test') {
    return 'test';
  }
  if ((cmd === 'pnpm' || cmd === 'yarn') && !NON_SCRIPT_PM_SUBCOMMANDS.has(sub.toLowerCase())) {
    return sub;
  }
  return null;
}

export async function executeShellSegment(
  kernel: WebContainerWasmKernelLike,
  segment: string,
  options: WebContainerShellOptions,
): Promise<number> {
  const { cwd, env, emit, onNpmInstall } = options;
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

  // Package manager commands (npm, pnpm, yarn)
  if (cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn') {
    const firstNonFlag = args.find((a) => !a.startsWith('-'));
    if (firstNonFlag === 'install' || firstNonFlag === 'i' || firstNonFlag === 'add') {
      if (onNpmInstall) {
        const subIdx = args.indexOf(firstNonFlag);
        const pkgs = args.slice(subIdx + 1).filter((a) => !a.startsWith('-'));
        return onNpmInstall(pkgs.length > 0 ? pkgs : undefined);
      }
      emit('stderr', `npm install is not available in this shell environment.\n`);
      return 1;
    }

    const scriptName = resolvePackageManagerScript(cmd, args);
    if (scriptName !== null) {
      if (!scriptName || !kernel.exists('/workspace/package.json')) {
        emit('stderr', `Missing script '${scriptName ?? ''}' or package.json.\n`);
        return 1;
      }
      let pkg: { scripts?: Record<string, string> };
      try {
        pkg = JSON.parse(textDecoder.decode(kernel.readFile('/workspace/package.json'))) as {
          scripts?: Record<string, string>;
        };
      } catch (e) {
        emit('stderr', `Invalid package.json: ${String(e)}\n`);
        return 1;
      }
      const scriptCmd = pkg.scripts?.[scriptName];
      if (!scriptCmd) {
        const lower = scriptName.toLowerCase();
        if (TYPECHECK_FALLBACK_SCRIPTS.has(lower)) {
          const res = runBrowserTypecheck(kernel);
          if (res.stdout) {
            emit('stdout', `Next.js 16 browser ${scriptName} fallback: ${res.stdout}`);
          }
          if (res.stderr) emit('stderr', res.stderr);
          return res.exitCode;
        }
        if (TEST_FALLBACK_SCRIPTS.has(lower)) {
          const res = runBrowserTestRunner(kernel, [], cwd, env);
          if (res.stdout) emit('stdout', res.stdout);
          if (res.stderr) emit('stderr', res.stderr);
          return res.exitCode;
        }
        emit('stderr', `npm error: Missing script: "${scriptName}"\n`);
        return 1;
      }
      for (const part of splitShellChain(scriptCmd)) {
        const code = await executeShellSegment(kernel, part, options);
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

  // npx or local node_modules/.bin binary (e.g. tsc, vitest, next, eslint)
  let binName: string | undefined = cmd;
  let binArgs: string[] = args;
  if (cmd === 'npx') {
    let idx = 0;
    while (idx < args.length && NPX_SKIP_FLAGS.has(args[idx])) {
      idx++;
    }
    binName = args[idx];
    binArgs = args.slice(idx + 1);
  }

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

  // Built-in `eslint` static verification fallback
  if (binName === 'eslint') {
    const res = runBrowserTypecheck(kernel);
    if (res.stdout) emit('stdout', `Next.js 16 browser lint fallback: ${res.stdout}`);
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

export async function executeShellCommand(
  kernel: WebContainerWasmKernelLike,
  command: string,
  options: WebContainerShellOptions,
): Promise<number> {
  const segments = splitShellChain(command);
  let exitCode = 0;
  for (const seg of segments) {
    exitCode = await executeShellSegment(kernel, seg, options);
    if (exitCode !== 0) break;
  }
  return exitCode;
}
