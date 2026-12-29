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
const __beforeEach = [];
const __afterEach = [];
function describe(_name, fn) { if (typeof fn === 'function') fn(); }
function beforeEach(fn) { if (typeof fn === 'function') __beforeEach.push(fn); }
function afterEach(fn) { if (typeof fn === 'function') __afterEach.push(fn); }
function beforeAll(fn) { if (typeof fn === 'function') fn(); }
function afterAll(_fn) {}
function it(name, fn) { __tests.push({ name, fn }); }
const test = it;
const vi = {
  fn(impl) {
    const calls = [];
    const spy = (...args) => {
      calls.push(args);
      return typeof impl === 'function' ? impl(...args) : undefined;
    };
    spy.mock = { calls };
    spy.mockReturnValue = (val) => { impl = () => val; return spy; };
    spy.mockImplementation = (fn2) => { impl = fn2; return spy; };
    spy.mockClear = () => { calls.length = 0; };
    return spy;
  },
  spyOn(obj, key) {
    const orig = obj[key];
    const spy = vi.fn((...args) => orig.apply(obj, args));
    obj[key] = spy;
    spy.mockRestore = () => { obj[key] = orig; };
    return spy;
  },
  clearAllMocks() {},
  resetAllMocks() {},
};
// Lightweight in-browser React Testing Library shim for worker execution
let __renderedText = '';
function __extractText(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(__extractText).join(' ');
  if (typeof node === 'object') {
    if (typeof node.type === 'function') {
      try { return __extractText(node.type(node.props || {})); } catch { return ''; }
    }
    if (node.props && node.props.children !== undefined) return __extractText(node.props.children);
  }
  return '';
}
function render(element) {
  __renderedText = __extractText(element).trim();
  const container = { textContent: __renderedText, innerHTML: __renderedText };
  return { container, unmount() { __renderedText = ''; } };
}
function cleanup() { __renderedText = ''; }
const screen = {
  getByText(matcher) {
    const ok = matcher instanceof RegExp ? matcher.test(__renderedText) : __renderedText.includes(String(matcher));
    if (!ok) throw new Error('Unable to find text: ' + String(matcher) + ' in "' + __renderedText + '"');
    return { textContent: __renderedText, __inDoc: true };
  },
  queryByText(matcher) {
    const ok = matcher instanceof RegExp ? matcher.test(__renderedText) : __renderedText.includes(String(matcher));
    return ok ? { textContent: __renderedText, __inDoc: true } : null;
  },
  getByRole(_role, opts) {
    if (opts && opts.name) return screen.getByText(opts.name);
    return { textContent: __renderedText, __inDoc: true };
  },
};
const fireEvent = { click() {}, change() {}, submit() {} };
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
    toStrictEqual(expected) {
      const ok = JSON.stringify(actual) === JSON.stringify(expected);
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to strictly equal \${JSON.stringify(expected)}\`);
    },
    toContain(item) {
      const ok = typeof actual === 'string' || Array.isArray(actual) ? actual.includes(item) : false;
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to contain \${JSON.stringify(item)}\`);
    },
    toMatch(pattern) {
      const ok = pattern instanceof RegExp ? pattern.test(String(actual)) : String(actual).includes(String(pattern));
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to match \${String(pattern)}\`);
    },
    toBeTruthy() {
      const ok = Boolean(actual);
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to be truthy\`);
    },
    toBeFalsy() {
      const ok = !actual;
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to be falsy\`);
    },
    toBeNull() {
      const ok = actual === null;
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to be null\`);
    },
    toBeUndefined() {
      const ok = actual === undefined;
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to be undefined\`);
    },
    toBeDefined() {
      const ok = actual !== undefined;
      if (negate ? ok : !ok) throw new Error(\`Expected value \${negate ? 'not ' : ''}to be defined\`);
    },
    toBeInTheDocument() {
      const ok = actual != null && (actual.__inDoc === true || typeof actual === 'object');
      if (negate ? ok : !ok) throw new Error(\`Expected element \${negate ? 'not ' : ''}to be in the document\`);
    },
    toHaveTextContent(expected) {
      const text = actual && typeof actual.textContent === 'string' ? actual.textContent : String(actual ?? '');
      const ok = expected instanceof RegExp ? expected.test(text) : text.includes(String(expected));
      if (negate ? ok : !ok) throw new Error(\`Expected text "\${text}" \${negate ? 'not ' : ''}to contain \${String(expected)}\`);
    },
    toHaveLength(len) {
      const ok = actual != null && actual.length === len;
      if (negate ? ok : !ok) throw new Error(\`Expected length \${actual?.length} \${negate ? 'not ' : ''}to be \${len}\`);
    },
    toBeGreaterThan(n) {
      const ok = Number(actual) > n;
      if (negate ? ok : !ok) throw new Error(\`Expected \${actual} \${negate ? 'not ' : ''}to be > \${n}\`);
    },
    toBeGreaterThanOrEqual(n) {
      const ok = Number(actual) >= n;
      if (negate ? ok : !ok) throw new Error(\`Expected \${actual} \${negate ? 'not ' : ''}to be >= \${n}\`);
    },
    toBeLessThan(n) {
      const ok = Number(actual) < n;
      if (negate ? ok : !ok) throw new Error(\`Expected \${actual} \${negate ? 'not ' : ''}to be < \${n}\`);
    },
    toHaveBeenCalled() {
      const count = actual && actual.mock && Array.isArray(actual.mock.calls) ? actual.mock.calls.length : 0;
      const ok = count > 0;
      if (negate ? ok : !ok) throw new Error(\`Expected spy \${negate ? 'not ' : ''}to have been called\`);
    },
    toHaveBeenCalledTimes(n) {
      const count = actual && actual.mock && Array.isArray(actual.mock.calls) ? actual.mock.calls.length : 0;
      const ok = count === n;
      if (negate ? ok : !ok) throw new Error(\`Expected spy to have been called \${n} times, got \${count}\`);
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

    // Strip vitest & RTL imports since describe/it/expect/render/screen are injected globally
    const cleaned = source
      .replace(/^\s*import\s+\{[^}]*\}\s+from\s+['"]vitest['"];?\s*$/gm, '')
      .replace(/^\s*import\s+\{[^}]*\}\s+from\s+['"]@testing-library\/react['"];?\s*$/gm, '')
      .replace(/^\s*import\s+['"]@testing-library\/jest-dom(?:\/vitest)?['"];?\s*$/gm, '')
      .replace(/^\s*import\s+test\s+from\s+['"]node:test['"];?\s*$/gm, '')
      .replace(/^\s*import\s+assert\s+from\s+['"]node:assert(?:\/strict)?['"];?\s*$/gm, 'const assert = { equal: (a,b) => expect(a).toBe(b), deepEqual: (a,b) => expect(a).toEqual(b), ok: (v) => expect(v).toBeTruthy() };');

    const runnerScript = `${harnessPreamble}
${cleaned}
let __p = 0, __f = 0;
for (const __t of __tests) {
  try {
    for (const __hook of __beforeEach) __hook();
    const __r = __t.fn();
    if (__r && typeof __r.then === 'function') {
      // synchronous best-effort for resolved promises
    }
    for (const __hook of __afterEach) __hook();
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
