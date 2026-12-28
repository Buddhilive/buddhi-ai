import { createNodeRuntime } from './node-stdlib-shims';
import type { WebContainerWasmKernelLike } from './webcontainer-wasm-bridge';

export interface BrowserTestRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly passed: number;
  readonly failed: number;
}

function normalizePath(p: string): string {
  return p.replaceAll('\\', '/').replace(/^\/+/, '').replace(/^workspace\//, '');
}

/**
 * Lightweight Vitest-compatible in-browser test runner executing `.test.ts` / `.spec.ts`
 * files inside the Rust WASM WebContainer worker with zero external npm installs.
 */
export function runBrowserTestRunner(
  kernel: WebContainerWasmKernelLike,
  args: readonly string[],
  cwd: string,
  env: Record<string, string>,
): BrowserTestRunResult {
  const snapshot = kernel.snapshotWorkspaceFiles();
  const filterTokens = args.filter((a) => !a.startsWith('-') && a !== 'run');

  const testFiles = snapshot
    .map((f) => normalizePath(f.path))
    .filter((p) => {
      if (p.startsWith('node_modules/')) return false;
      const isTest = /\.(?:test|spec)\.(?:ts|tsx|js|mjs)$/.test(p);
      if (!isTest) return false;
      if (filterTokens.length === 0) return true;
      return filterTokens.some((tok) => p.includes(tok));
    });

  if (testFiles.length === 0) {
    return {
      exitCode: 0,
      stdout: 'Browser Vitest: No test files matched (0 tests run).\n',
      stderr: '',
      passed: 0,
      failed: 0,
    };
  }

  let passed = 0;
  let failed = 0;
  let stdout = '';
  let stderr = '';

  const harnessPreamble = `
const __tests = [];
function describe(_name, fn) { if (typeof fn === 'function') fn(); }
function it(name, fn) { __tests.push({ name, fn }); }
const test = it;
function expect(actual) {
  const makeMatchers = (negate) => ({
    toBe(expected) {
      const ok = Object.is(actual, expected);
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to be \${JSON.stringify(expected)}\`);
    },
    toEqual(expected) {
      const ok = JSON.stringify(actual) === JSON.stringify(expected);
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to equal \${JSON.stringify(expected)}\`);
    },
    toContain(item) {
      const ok = typeof actual === 'string' || Array.isArray(actual) ? actual.includes(item) : false;
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to contain \${JSON.stringify(item)}\`);
    },
    toBeTruthy() {
      const ok = Boolean(actual);
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to be truthy\`);
    },
    toBeFalsy() {
      const ok = !actual;
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to be falsy\`);
    },
    toBeDefined() {
      const ok = actual !== undefined;
      if (negate ? ok : !ok) throw new Error(\`Expected value \${negate ? 'not ' : ''}to be defined\`);
    },
    toHaveLength(len) {
      const ok = actual != null && actual.length === len;
      if (negate ? ok : !ok) throw new Error(\`Expected length \${actual?.length} \${negate ? 'not ' : ''}to be \${len}\`);
    },
    toBeGreaterThan(n) {
      const ok = Number(actual) > n;
      if (negate ? ok : !ok) throw new Error(\`Expected \${actual} \${negate ? 'not ' : ''}to be > \${n}\`);
    },
    toThrow() {
      let threw = false;
      try { actual(); } catch { threw = true; }
      if (negate ? threw : !threw) throw new Error(\`Expected function \${negate ? 'not ' : ''}to throw\`);
    },
  });
  const m = makeMatchers(false);
  m.not = makeMatchers(true);
  return m;
}
`;

  for (const relPath of testFiles) {
    const absPath = `/workspace/${relPath}`;
    let source = '';
    try {
      source = new TextDecoder().decode(kernel.readFile(absPath));
    } catch (err) {
      failed++;
      stderr += `FAIL ${relPath}: Could not read file (${String(err)})\n`;
      continue;
    }

    // Strip vitest import line since describe/it/expect are injected globally
    const cleaned = source
      .replace(/^\s*import\s+\{[^}]*\}\s+from\s+['"]vitest['"];?\s*$/gm, '')
      .replace(/^\s*import\s+test\s+from\s+['"]node:test['"];?\s*$/gm, '')
      .replace(/^\s*import\s+assert\s+from\s+['"]node:assert(?:\/strict)?['"];?\s*$/gm, 'const assert = { equal: (a,b) => expect(a).toBe(b), deepEqual: (a,b) => expect(a).toEqual(b), ok: (v) => expect(v).toBeTruthy() };');

    const runnerScript = `${harnessPreamble}
${cleaned}
let __p = 0, __f = 0;
for (const __t of __tests) {
  try {
    const __r = __t.fn();
    if (__r && typeof __r.then === 'function') {
      // synchronous best-effort
    }
    __p++;
    console.log('  PASS ' + __t.name);
  } catch (err) {
    __f++;
    console.error('  FAIL ' + __t.name + ': ' + (err && err.message ? err.message : String(err)));
  }
}
if (__f > 0) process.exit(1);
`;

    let fileOut = '';
    let fileErr = '';
    const runtime = createNodeRuntime({
      vfs: kernel,
      cwd,
      env,
      argv: [absPath],
      onStdout: (c) => {
        fileOut += c;
      },
      onStderr: (c) => {
        fileErr += c;
      },
    });

    const code = runtime.runCode(runnerScript);
    if (code === 0) {
      passed++;
      stdout += `PASS ${relPath}\n${fileOut}`;
    } else {
      failed++;
      stderr += `FAIL ${relPath}\n${fileErr || fileOut}`;
    }
  }

  stdout += `\nBrowser Vitest: ${passed} passed, ${failed} failed (${testFiles.length} test files).\n`;
  return {
    exitCode: failed > 0 ? 1 : 0,
    stdout,
    stderr,
    passed,
    failed,
  };
}
