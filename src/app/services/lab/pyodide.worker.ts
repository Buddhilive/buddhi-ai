/// <reference lib="webworker" />

export interface PyodideWorkerExecutePayload {
  readonly code: string;
  readonly indexUrl: string;
  readonly packages?: readonly string[];
}

export type PyodideWorkerRequest = {
  readonly id: number;
  readonly type: 'execute';
  readonly payload: PyodideWorkerExecutePayload;
};

export interface PyodideWorkerFigure {
  readonly filename: string;
  readonly dataUrl: string;
}

export type PyodideWorkerResponse =
  | {
      readonly id: number;
      readonly ok: true;
      readonly result: {
        readonly stdout: string;
        readonly stderr: string;
        readonly metricsJson: string | null;
        readonly figures: readonly PyodideWorkerFigure[];
      };
    }
  | {
      readonly id: number;
      readonly ok: false;
      readonly error: string;
      readonly stdout?: string;
      readonly stderr?: string;
    };

interface PyodideInstanceLike {
  loadPackage(packages: string | string[]): Promise<void>;
  loadPackagesFromImports(code: string): Promise<void>;
  runPythonAsync(code: string): Promise<unknown>;
  setStdout(options: { batched: (msg: string) => void }): void;
  setStderr(options: { batched: (msg: string) => void }): void;
}

let pyodidePromise: Promise<PyodideInstanceLike> | null = null;
let loadedIndexUrl: string | null = null;

async function ensurePyodide(indexUrl: string): Promise<PyodideInstanceLike> {
  const normalized = indexUrl.replace(/\/+$/, '') + '/';
  if (pyodidePromise && loadedIndexUrl === normalized) {
    return pyodidePromise;
  }
  loadedIndexUrl = normalized;
  pyodidePromise = (async () => {
    const moduleUrl = `${normalized}pyodide.mjs`;
    // Dynamic ESM import from CDN/mirror (bypassing bundler static resolution)
    const mod = (await (new Function('u', 'return import(u)')(moduleUrl) as Promise<{
      loadPyodide: (opts: { indexURL: string }) => Promise<PyodideInstanceLike>;
    }>));
    const py = await mod.loadPyodide({ indexURL: normalized });
    return py;
  })();
  return pyodidePromise;
}

const MATPLOTLIB_HARNESS_PREFIX = `
import io as _buddhi_io
import base64 as _buddhi_b64
import json as _buddhi_json
try:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    plt.close('all')
except Exception:
    plt = None
`;

const MATPLOTLIB_CAPTURE_SUFFIX = `
_buddhi_figures = []
if plt is not None:
    for _idx, _fignum in enumerate(plt.get_fignums(), start=1):
        _fig = plt.figure(_fignum)
        _buf = _buddhi_io.BytesIO()
        _fig.savefig(_buf, format='png', dpi=130, bbox_inches='tight')
        _buf.seek(0)
        _b64 = _buddhi_b64.b64encode(_buf.read()).decode('ascii')
        _buddhi_figures.append({'filename': f'figure_{_idx}.png', 'dataUrl': f'data:image/png;base64,{_b64}'})
    plt.close('all')
_buddhi_json.dumps(_buddhi_figures)
`;

function extractMetricsJson(stdout: string): string | null {
  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line.startsWith('METRICS_JSON:')) {
      const jsonPart = line.slice('METRICS_JSON:'.length).trim();
      try {
        JSON.parse(jsonPart);
        return jsonPart;
      } catch {
        // continue searching
      }
    }
  }
  return null;
}

addEventListener('message', async (event: MessageEvent<PyodideWorkerRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'execute') return;

  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];

  try {
    const py = await ensurePyodide(req.payload.indexUrl);
    py.setStdout({ batched: (msg) => stdoutLines.push(msg) });
    py.setStderr({ batched: (msg) => stderrLines.push(msg) });

    if (req.payload.packages && req.payload.packages.length > 0) {
      await py.loadPackage([...req.payload.packages]);
    }
    try {
      await py.loadPackagesFromImports(req.payload.code);
    } catch {
      // Non-fatal: let Python execution surface the exact ImportError if needed
    }

    await py.runPythonAsync(MATPLOTLIB_HARNESS_PREFIX);
    await py.runPythonAsync(req.payload.code);
    const figuresRaw = await py.runPythonAsync(MATPLOTLIB_CAPTURE_SUFFIX);

    let figures: PyodideWorkerFigure[] = [];
    if (typeof figuresRaw === 'string') {
      try {
        const parsed = JSON.parse(figuresRaw) as PyodideWorkerFigure[];
        if (Array.isArray(parsed)) figures = parsed;
      } catch {
        figures = [];
      }
    }

    const stdout = stdoutLines.join('\n');
    const stderr = stderrLines.join('\n');
    const metricsJson = extractMetricsJson(stdout);

    const res: PyodideWorkerResponse = {
      id: req.id,
      ok: true,
      result: { stdout, stderr, metricsJson, figures },
    };
    postMessage(res);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const res: PyodideWorkerResponse = {
      id: req.id,
      ok: false,
      error: message,
      stdout: stdoutLines.join('\n'),
      stderr: stderrLines.join('\n'),
    };
    postMessage(res);
  }
});
