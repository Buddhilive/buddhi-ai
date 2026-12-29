import { transpileTsEsmToCjs } from './browser-ts-transpiler';
import { createNodeRuntime } from './node-stdlib-shims';
import type { WebContainerWasmKernelLike } from './webcontainer-wasm-bridge';

export interface BrowserTestRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly passed: number;
  readonly failed: number;
}

function createTestVirtualModules(): Record<string, unknown> {
  const createElement = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({
    $$typeof: Symbol.for('react.element'),
    type,
    props: {
      ...(props ?? {}),
      children: children.length === 0 ? props?.['children'] : children.length === 1 ? children[0] : children,
    },
  });
  const Fragment = (props: { children?: unknown }) => props?.children ?? null;
  let idCounter = 0;
  const ReactShim = {
    __esModule: true,
    createElement,
    Fragment,
    useState: <T,>(init: T | (() => T)) => [typeof init === 'function' ? (init as () => T)() : init, () => undefined],
    useReducer: <S, A>(
      reducer: (state: S, action: A) => S,
      initialArg: S,
      init?: (arg: S) => S,
    ) => {
      const initial = typeof init === 'function' ? init(initialArg) : initialArg;
      return [initial, (_action: A) => reducer(initial, _action)] as const;
    },
    useEffect: () => undefined,
    useLayoutEffect: () => undefined,
    useRef: <T,>(init: T) => ({ current: init }),
    useMemo: <T,>(fn: () => T) => fn(),
    useCallback: <T,>(fn: T) => fn,
    useContext: (ctx: { _currentValue?: unknown }) => ctx?._currentValue,
    useId: () => `:r${idCounter++}:`,
    useActionState: <S, P = unknown>(
      action: (state: S, payload: P) => S | Promise<S>,
      initialState: S,
    ) => [initialState, (payload: P) => action(initialState, payload), false] as const,
    useTransition: () => [false, (fn: () => void) => fn()] as const,
    useOptimistic: <S,>(state: S) => [state, () => undefined] as const,
    use: <T,>(usable: T | Promise<T>): T => {
      if (usable && typeof (usable as { then?: unknown }).then === 'function') {
        throw new Error('React.use() received a pending Promise in the synchronous browser test runner.');
      }
      return usable as T;
    },
    createContext: (defaultValue: unknown) => ({
      _currentValue: defaultValue,
      Provider: (props: { children?: unknown }) => props?.children ?? null,
    }),
    memo: <T,>(c: T) => c,
    forwardRef: <T,>(fn: T) => fn,
    StrictMode: Fragment,
  };
  (ReactShim as Record<string, unknown>)['default'] = ReactShim;

  const jsxRuntime = {
    __esModule: true,
    jsx: (type: unknown, props: Record<string, unknown> | null) => createElement(type, props),
    jsxs: (type: unknown, props: Record<string, unknown> | null) => createElement(type, props),
    jsxDEV: (type: unknown, props: Record<string, unknown> | null) => createElement(type, props),
    Fragment,
  };

  const Link = (props: Record<string, unknown>) => createElement('a', props, props?.['children']);
  const Image = (props: Record<string, unknown>) => createElement('img', props);
  const lucideProxy = new Proxy<Record<string, unknown>>(
    { __esModule: true },
    {
      get(_target, prop) {
        if (prop === '__esModule') return true;
        if (typeof prop !== 'string') return undefined;
        return (props: Record<string, unknown>) => createElement('svg', { 'data-icon': prop, ...props });
      },
    },
  );

  class NextRequestShim extends Request {
    nextUrl: URL;
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(input, init);
      this.nextUrl = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    }
    get cookies() {
      return {
        get: () => undefined,
        getAll: () => [],
        has: () => false,
      };
    }
  }

  class NextResponseShim extends Response {
    static override json(body: unknown, init?: ResponseInit) {
      const headers = new Headers(init?.headers);
      if (!headers.has('content-type')) {
        headers.set('content-type', 'application/json');
      }
      return new NextResponseShim(JSON.stringify(body), { ...init, headers });
    }
    static override redirect(url: string | URL, status = 307) {
      const headers = new Headers({ location: typeof url === 'string' ? url : url.toString() });
      return new NextResponseShim(null, { status, headers });
    }
    static next(init?: ResponseInit) {
      return new NextResponseShim(null, { status: 200, ...init });
    }
  }

  const clsxShim = (...args: unknown[]): string => {
    const out: string[] = [];
    for (const arg of args) {
      if (!arg) continue;
      if (typeof arg === 'string' || typeof arg === 'number') out.push(String(arg));
      else if (Array.isArray(arg)) {
        const inner = clsxShim(...arg);
        if (inner) out.push(inner);
      } else if (typeof arg === 'object') {
        for (const [k, v] of Object.entries(arg as Record<string, unknown>)) {
          if (v) out.push(k);
        }
      }
    }
    return out.join(' ');
  };

  return {
    react: ReactShim,
    'react/jsx-runtime': jsxRuntime,
    'react/jsx-dev-runtime': jsxRuntime,
    'next/link': { __esModule: true, default: Link },
    'next/image': { __esModule: true, default: Image },
    'next/navigation': {
      __esModule: true,
      useRouter: () => ({
        push: () => undefined,
        replace: () => undefined,
        back: () => undefined,
        forward: () => undefined,
        refresh: () => undefined,
        prefetch: () => undefined,
      }),
      usePathname: () => '/',
      useSearchParams: () => new URLSearchParams(),
      useParams: () => ({}),
      redirect: (url: string) => {
        const err = new Error(`NEXT_REDIRECT:${url}`);
        (err as unknown as { digest: string }).digest = `NEXT_REDIRECT;replace;${url};307;`;
        throw err;
      },
      notFound: () => {
        const err = new Error('NEXT_HTTP_ERROR_FALLBACK;404');
        (err as unknown as { digest: string }).digest = 'NEXT_HTTP_ERROR_FALLBACK;404';
        throw err;
      },
    },
    'next/server': {
      __esModule: true,
      NextRequest: NextRequestShim,
      NextResponse: NextResponseShim,
    },
    'next/cache': {
      __esModule: true,
      revalidatePath: () => undefined,
      revalidateTag: () => undefined,
      updateTag: () => undefined,
      unstable_cache: <T,>(fn: T) => fn,
    },
    'next/headers': {
      __esModule: true,
      headers: async () => new Headers(),
      cookies: async () => ({
        get: () => undefined,
        getAll: () => [],
        has: () => false,
        set: () => undefined,
        delete: () => undefined,
      }),
    },
    clsx: { __esModule: true, default: clsxShim, clsx: clsxShim },
    'tailwind-merge': { __esModule: true, twMerge: clsxShim, extendTailwindMerge: () => clsxShim },
    'lucide-react': lucideProxy,
    '@testing-library/jest-dom': {},
    '@testing-library/jest-dom/vitest': {},
  };
}

function hoistViMocks(code: string): { hoisted: string[]; rest: string } {
  const hoisted: string[] = [];
  let rest = '';
  let i = 0;

  while (i < code.length) {
    const match = /^[ \t]*vi\.mock\s*\(/.exec(code.slice(i));
    const atLineStart = i === 0 || code[i - 1] === '\n';
    if (atLineStart && match) {
      const parenStart = i + match[0].length - 1;
      let depth = 0;
      let j = parenStart;
      let inStr: string | null = null;
      let escaped = false;
      let inLineComment = false;
      let inBlockComment = false;

      while (j < code.length) {
        const ch = code[j];
        const next = code[j + 1] ?? '';
        if (inLineComment) {
          if (ch === '\n') inLineComment = false;
          j++;
          continue;
        }
        if (inBlockComment) {
          if (ch === '*' && next === '/') {
            inBlockComment = false;
            j += 2;
            continue;
          }
          j++;
          continue;
        }
        if (inStr) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === inStr) inStr = null;
          j++;
          continue;
        }
        if (ch === '/' && next === '/') {
          inLineComment = true;
          j += 2;
          continue;
        }
        if (ch === '/' && next === '*') {
          inBlockComment = true;
          j += 2;
          continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
          inStr = ch;
          j++;
          continue;
        }
        if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0) {
            let end = j + 1;
            while (end < code.length && (code[end] === ' ' || code[end] === '\t')) end++;
            if (code[end] === ';') end++;
            if (code[end] === '\r') end++;
            if (code[end] === '\n') end++;
            hoisted.push(code.slice(i, end).trim());
            i = end;
            break;
          }
        }
        j++;
      }
      if (depth === 0) continue;
    }

    const nextNl = code.indexOf('\n', i);
    if (nextNl === -1) {
      rest += code.slice(i);
      break;
    }
    rest += code.slice(i, nextNl + 1);
    i = nextNl + 1;
  }

  return { hoisted, rest };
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
const __mockBridge = require('__vitest_mock_bridge__');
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
    spy.mockResolvedValue = (val) => { impl = () => Promise.resolve(val); return spy; };
    spy.mockRejectedValue = (err) => { impl = () => Promise.reject(err); return spy; };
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
  mock(moduleId, factory) {
    if (typeof factory === 'function') {
      __mockBridge.register(moduleId, factory());
    } else {
      __mockBridge.register(moduleId, { __esModule: true, default: {} });
    }
  },
  unmock(moduleId) {
    __mockBridge.unregister(moduleId);
  },
  doMock(moduleId, factory) {
    vi.mock(moduleId, factory);
  },
  importActual(moduleId) {
    return __mockBridge.getOriginal(moduleId) || {};
  },
  clearAllMocks() {},
  resetAllMocks() {},
};
// In-browser React Testing Library shim preserving element tree & props for worker execution
let __renderedTree = null;
let __renderedText = '';
const __IMPLICIT_ROLES = {
  button: 'button',
  a: 'link',
  input: 'textbox',
  textarea: 'textbox',
  select: 'combobox',
  img: 'img',
  nav: 'navigation',
  main: 'main',
  header: 'banner',
  footer: 'contentinfo',
  form: 'form',
  ul: 'list',
  ol: 'list',
  li: 'listitem',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
};
function __matchText(text, matcher) {
  const s = String(text ?? '');
  return matcher instanceof RegExp ? matcher.test(s) : s.includes(String(matcher));
}
function __expandNode(node) {
  if (node == null || typeof node === 'boolean') return null;
  if (typeof node === 'string' || typeof node === 'number') {
    return { type: '#text', props: {}, children: [], textContent: String(node) };
  }
  if (Array.isArray(node)) {
    const kids = node.map(__expandNode).filter(Boolean);
    return {
      type: '#fragment',
      props: {},
      children: kids,
      textContent: kids.map((k) => k.textContent).join('').replace(/\\s+/g, ' ').trim(),
    };
  }
  if (typeof node === 'object') {
    if (typeof node.type === 'function') {
      try {
        return __expandNode(node.type(node.props || {}));
      } catch {
        return null;
      }
    }
    const rawProps = node.props || {};
    const rawChildren = rawProps.children;
    const childList = rawChildren === undefined
      ? []
      : (Array.isArray(rawChildren) ? rawChildren : [rawChildren]).map(__expandNode).filter(Boolean);
    const props = Object.assign({}, rawProps);
    delete props.children;
    const textContent = childList
      .map((k) => k.textContent)
      .filter((t) => t.length > 0)
      .reduce((acc, cur, idx) => {
        if (idx === 0) return cur;
        if (/[\s\/]$/.test(acc) || /^[\s\/.,:;!?)]/.test(cur)) {
          return acc + cur;
        }
        return acc + ' ' + cur;
      }, '')
      .replace(/\\s+/g, ' ')
      .trim();
    return {
      type: typeof node.type === 'string' ? node.type : '#element',
      props,
      children: childList,
      textContent,
    };
  }
  return null;
}
function __wrapNode(n) {
  if (!n) return null;
  return {
    type: n.type,
    props: n.props || {},
    textContent: n.textContent || '',
    value: n.props ? n.props.value : undefined,
    __inDoc: true,
    __node: n,
  };
}
function __collectNodes(root, predicate, out = []) {
  if (!root) return out;
  if (predicate(root)) out.push(root);
  for (const child of root.children || []) {
    __collectNodes(child, predicate, out);
  }
  return out;
}
function __findAllByText(matcher) {
  const hits = __collectNodes(
    __renderedTree,
    (n) => n.type !== '#fragment' && n.type !== '#text' && __matchText(n.textContent, matcher),
  );
  // Prefer the most specific (deepest) matching nodes when direct text matches
  const leafish = hits.filter(
    (n) => !hits.some((other) => other !== n && __collectNodes(n, (c) => c === other).length > 0),
  );
  const chosen = leafish.length > 0 ? leafish : hits;
  if (chosen.length === 0 && __matchText(__renderedText, matcher)) {
    return [{ type: '#root', props: {}, children: [], textContent: __renderedText }];
  }
  return chosen;
}
function __inferRole(n) {
  if (n.props && typeof n.props.role === 'string') return n.props.role;
  if (n.type === 'input' && n.props) {
    if (n.props.type === 'checkbox') return 'checkbox';
    if (n.props.type === 'radio') return 'radio';
    if (n.props.type === 'submit' || n.props.type === 'button') return 'button';
  }
  return __IMPLICIT_ROLES[n.type] || null;
}
function __findAllByRole(role, opts) {
  return __collectNodes(__renderedTree, (n) => {
    if (__inferRole(n) !== role) return false;
    if (opts && opts.name !== undefined) {
      const label = n.props && (n.props['aria-label'] || n.props.title || n.props.alt || n.textContent);
      return __matchText(label || n.textContent, opts.name);
    }
    return true;
  });
}
function render(element) {
  __renderedTree = __expandNode(element);
  __renderedText = __renderedTree ? __renderedTree.textContent.trim() : '';
  const container = { textContent: __renderedText, innerHTML: __renderedText };
  return {
    container,
    unmount() {
      __renderedTree = null;
      __renderedText = '';
    },
  };
}
function cleanup() {
  __renderedTree = null;
  __renderedText = '';
}
const screen = {
  getAllByText(matcher) {
    const found = __findAllByText(matcher);
    if (found.length === 0) throw new Error('Unable to find text: ' + String(matcher) + ' in "' + __renderedText + '"');
    return found.map(__wrapNode);
  },
  getByText(matcher) {
    return screen.getAllByText(matcher)[0];
  },
  queryByText(matcher) {
    const found = __findAllByText(matcher);
    return found.length > 0 ? __wrapNode(found[0]) : null;
  },
  getAllByTestId(testId) {
    const found = __collectNodes(__renderedTree, (n) => n.props && __matchText(n.props['data-testid'], testId));
    if (found.length === 0) throw new Error('Unable to find element by data-testid: ' + String(testId));
    return found.map(__wrapNode);
  },
  getByTestId(testId) {
    return screen.getAllByTestId(testId)[0];
  },
  queryByTestId(testId) {
    const found = __collectNodes(__renderedTree, (n) => n.props && __matchText(n.props['data-testid'], testId));
    return found.length > 0 ? __wrapNode(found[0]) : null;
  },
  getByLabelText(matcher) {
    const ariaHits = __collectNodes(__renderedTree, (n) => n.props && n.props['aria-label'] && __matchText(n.props['aria-label'], matcher));
    if (ariaHits.length > 0) return __wrapNode(ariaHits[0]);
    const labelHits = __collectNodes(__renderedTree, (n) => n.type === 'label' && __matchText(n.textContent, matcher));
    if (labelHits.length > 0) {
      const forId = labelHits[0].props && labelHits[0].props.htmlFor;
      if (forId) {
        const target = __collectNodes(__renderedTree, (n) => n.props && n.props.id === forId);
        if (target.length > 0) return __wrapNode(target[0]);
      }
      return __wrapNode(labelHits[0]);
    }
    throw new Error('Unable to find element with label text: ' + String(matcher));
  },
  getByPlaceholderText(matcher) {
    const hits = __collectNodes(__renderedTree, (n) => n.props && n.props.placeholder && __matchText(n.props.placeholder, matcher));
    if (hits.length === 0) throw new Error('Unable to find element with placeholder: ' + String(matcher));
    return __wrapNode(hits[0]);
  },
  getAllByRole(role, opts) {
    const found = __findAllByRole(role, opts);
    if (found.length === 0) throw new Error('Unable to find role "' + role + '"' + (opts && opts.name ? ' with name ' + String(opts.name) : ''));
    return found.map(__wrapNode);
  },
  getByRole(role, opts) {
    return screen.getAllByRole(role, opts)[0];
  },
  queryByRole(role, opts) {
    const found = __findAllByRole(role, opts);
    return found.length > 0 ? __wrapNode(found[0]) : null;
  },
};
const fireEvent = {
  click(el, event) {
    const fn = el && el.props && el.props.onClick;
    if (typeof fn === 'function') fn(event || { preventDefault() {}, stopPropagation() {}, target: el });
  },
  change(el, event) {
    const fn = el && el.props && el.props.onChange;
    if (typeof fn === 'function') fn(event || { target: { value: '' }, preventDefault() {} });
  },
  submit(el, event) {
    const fn = el && el.props && el.props.onSubmit;
    if (typeof fn === 'function') fn(event || { preventDefault() {}, stopPropagation() {}, target: el });
  },
};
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
    toBeLessThanOrEqual(n) {
      const ok = Number(actual) <= n;
      if (negate ? ok : !ok) throw new Error(\`Expected \${actual} \${negate ? 'not ' : ''}to be <= \${n}\`);
    },
    toBeCloseTo(n, digits = 2) {
      const ok = Math.abs(Number(actual) - n) < Math.pow(10, -digits) / 2;
      if (negate ? ok : !ok) throw new Error(\`Expected \${actual} \${negate ? 'not ' : ''}to be close to \${n}\`);
    },
    toBeNaN() {
      const ok = Number.isNaN(actual);
      if (negate ? ok : !ok) throw new Error(\`Expected \${actual} \${negate ? 'not ' : ''}to be NaN\`);
    },
    toBeInstanceOf(ctor) {
      const ok = actual instanceof ctor;
      if (negate ? ok : !ok) throw new Error(\`Expected value \${negate ? 'not ' : ''}to be instance of \${ctor && ctor.name}\`);
    },
    toHaveProperty(keyPath, expectedVal) {
      const keys = Array.isArray(keyPath) ? keyPath : String(keyPath).split('.');
      let cur = actual;
      let has = cur != null;
      for (const k of keys) {
        if (cur != null && (typeof cur === 'object' || typeof cur === 'function') && k in cur) {
          cur = cur[k];
        } else {
          has = false;
          break;
        }
      }
      const ok = has && (arguments.length < 2 || JSON.stringify(cur) === JSON.stringify(expectedVal));
      if (negate ? ok : !ok) {
        throw new Error(\`Expected object \${negate ? 'not ' : ''}to have property "\${String(keyPath)}"\${arguments.length >= 2 ? ' with value ' + JSON.stringify(expectedVal) : ''}\`);
      }
    },
    toMatchObject(expected) {
      const matches = (a, b) => {
        if (b == null || typeof b !== 'object') return Object.is(a, b);
        if (a == null || typeof a !== 'object') return false;
        for (const [k, v] of Object.entries(b)) {
          if (!(k in a) || !matches(a[k], v)) return false;
        }
        return true;
      };
      const ok = matches(actual, expected);
      if (negate ? ok : !ok) throw new Error(\`Expected \${JSON.stringify(actual)} \${negate ? 'not ' : ''}to match object \${JSON.stringify(expected)}\`);
    },
    toContainEqual(item) {
      const itemJson = JSON.stringify(item);
      const ok = Array.isArray(actual) && actual.some((el) => JSON.stringify(el) === itemJson);
      if (negate ? ok : !ok) throw new Error(\`Expected array \${negate ? 'not ' : ''}to contain equal \${itemJson}\`);
    },
    toHaveAttribute(attr, expectedVal) {
      const attrs = actual && actual.props ? actual.props : actual;
      const has = attrs != null && typeof attrs === 'object' && attr in attrs;
      const ok = has && (arguments.length < 2 || String(attrs[attr]) === String(expectedVal));
      if (negate ? ok : !ok) throw new Error(\`Expected element \${negate ? 'not ' : ''}to have attribute "\${attr}"\`);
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
    toHaveBeenCalledWith(...expectedArgs) {
      const calls = actual && actual.mock && Array.isArray(actual.mock.calls) ? actual.mock.calls : [];
      const target = JSON.stringify(expectedArgs);
      const ok = calls.some((c) => JSON.stringify(c) === target);
      if (negate ? ok : !ok) throw new Error(\`Expected spy \${negate ? 'not ' : ''}to have been called with \${target}\`);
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

    // Strip vitest & RTL imports since describe/it/expect/render/screen are injected globally,
    // then transpile remaining TypeScript, JSX, and ESM imports/exports to CommonJS.
    const cleaned = source
      .replace(/^\s*import\s+\{[\s\S]*?\}\s+from\s+['"]vitest['"];?\s*$/gm, '')
      .replace(/^\s*import\s+\{[\s\S]*?\}\s+from\s+['"]@testing-library\/react['"];?\s*$/gm, '')
      .replace(/^\s*import\s+['"]@testing-library\/jest-dom(?:\/vitest)?['"];?\s*$/gm, '')
      .replace(/^\s*import\s+test\s+from\s+['"]node:test['"];?\s*$/gm, '')
      .replace(/^\s*import\s+assert\s+from\s+['"]node:assert(?:\/strict)?['"];?\s*$/gm, 'const assert = { equal: (a,b) => expect(a).toBe(b), deepEqual: (a,b) => expect(a).toEqual(b), ok: (v) => expect(v).toBeTruthy() };');
    const transpiled = transpileTsEsmToCjs(cleaned, { filename: absPath });

    // Hoist top-level `vi.mock(...)` statements ahead of `require(...)` calls (matching Vitest semantics).
    const { hoisted: hoistedMocks, rest: transpiledWithHoist } = hoistViMocks(transpiled);

    const runnerScript = `${harnessPreamble}
${hoistedMocks.join('\n')}
${transpiledWithHoist}
let __p = 0, __f = 0;
for (const __t of __tests) {
  try {
    for (const __hook of __beforeEach) __hook();
    const __r = __t.fn();
    if (__r && typeof __r.then === 'function') {
      __r.catch(() => {});
      throw new Error('Async test returned a Promise; synchronous browser Vitest runner cannot await async rejections or assertions.');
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
    const virtualModules = createTestVirtualModules();
    const originalVirtualModules = { ...virtualModules };
    virtualModules['__vitest_mock_bridge__'] = {
      register(moduleId: string, mockExports: unknown) {
        virtualModules[moduleId] = mockExports;
      },
      unregister(moduleId: string) {
        if (Object.prototype.hasOwnProperty.call(originalVirtualModules, moduleId)) {
          virtualModules[moduleId] = originalVirtualModules[moduleId];
        } else {
          delete virtualModules[moduleId];
        }
      },
      getOriginal(moduleId: string) {
        return originalVirtualModules[moduleId];
      },
    };
    const runtime = createNodeRuntime({
      vfs: kernel,
      cwd,
      env,
      argv: [absPath],
      virtualModules,
      onStdout: (c) => {
        fileOut += c;
      },
      onStderr: (c) => {
        fileErr += c;
      },
    });

    const code = runtime.runCode(runnerScript, absPath);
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
