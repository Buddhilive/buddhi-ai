import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID } from '@angular/core';
import { DEFAULT_SANDBOX_IMAGES, SandboxBridgeService } from '../software-factory/sandbox-bridge.service';
import type {
  ComputeExecutionBackend,
  ComputeExecutionRequest,
  ComputeExecutionResult,
  ComputeFigure,
} from './lab.types';

const LAB_SANDBOX_PROJECT_ID = 'agent-lab-compute';
const FIGURES_SENTINEL = '__BUDDHI_LAB_FIGURES_JSON__:';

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

function extractFiguresAndCleanStdout(rawStdout: string): {
  readonly stdout: string;
  readonly figures: readonly ComputeFigure[];
} {
  const lines = rawStdout.split(/\r?\n/);
  const cleanLines: string[] = [];
  let figures: ComputeFigure[] = [];

  for (const line of lines) {
    if (line.startsWith(FIGURES_SENTINEL)) {
      const rawJson = line.slice(FIGURES_SENTINEL.length).trim();
      try {
        const parsed = JSON.parse(rawJson) as ComputeFigure[];
        if (Array.isArray(parsed)) {
          figures = parsed.filter(
            (f) => typeof f?.filename === 'string' && typeof f?.dataUrl === 'string',
          );
        }
      } catch {
        // Ignore malformed figure payload
      }
    } else {
      cleanLines.push(line);
    }
  }

  return {
    stdout: cleanLines.join('\n').trimEnd(),
    figures,
  };
}

function buildLabPythonRunner(): string {
  return `
import io as _buddhi_io
import base64 as _buddhi_b64
import json as _buddhi_json
import runpy as _buddhi_runpy

try:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    plt.close('all')
except Exception:
    plt = None

_buddhi_runpy.run_path('/workspace/experiment.py', run_name='__main__')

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
print(${JSON.stringify(FIGURES_SENTINEL)} + _buddhi_json.dumps(_buddhi_figures))
`;
}

/**
 * Local Compute Bridge backend for Agent Lab, delegating Python experiment execution
 * (stdout, stderr, METRICS_JSON, and Matplotlib figures) to `buddhi-ai-sandbox` OpenSandbox.
 */
@Injectable({ providedIn: 'root' })
export class LocalBridgeComputeBackend implements ComputeExecutionBackend {
  readonly id = 'local-bridge' as const;
  readonly label = 'Local Sandbox Bridge (buddhi-ai-sandbox)';

  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly sandbox = inject(SandboxBridgeService);

  async isAvailable(): Promise<boolean> {
    if (!this.isBrowser) return false;
    const health = await this.sandbox.checkHealth();
    return health.opensandboxReady;
  }

  async execute(request: ComputeExecutionRequest): Promise<ComputeExecutionResult> {
    const started = performance.now();
    if (!this.isBrowser) {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        metricsJson: null,
        figures: [],
        durationMs: 0,
        backendId: this.id,
        error: 'Local Sandbox Bridge requires a browser runtime.',
      };
    }

    if (request.signal?.aborted) {
      throw new DOMException('Experiment execution aborted.', 'AbortError');
    }

    const health = await this.sandbox.checkHealth({ signal: request.signal });
    if (!health.opensandboxReady) {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        metricsJson: null,
        figures: [],
        durationMs: Math.round(performance.now() - started),
        backendId: this.id,
        error: `OpenSandbox is unavailable at ${health.bridgeUrl} (status: ${health.status}).`,
      };
    }

    try {
      await this.sandbox.syncFiles(
        LAB_SANDBOX_PROJECT_ID,
        [
          { path: 'experiment.py', language: 'python', content: request.code },
          { path: '_buddhi_lab_runner.py', language: 'python', content: buildLabPythonRunner() },
        ],
        {
          imageOverride: DEFAULT_SANDBOX_IMAGES.python,
          signal: request.signal,
        },
      );

      const safePackages = (request.packages ?? [])
        .map((p) => p.trim())
        .filter((p) => /^[a-zA-Z0-9._-]+$/.test(p));

      const command =
        safePackages.length > 0
          ? `pip install --quiet ${safePackages.join(' ')} && python3 /workspace/_buddhi_lab_runner.py`
          : 'python3 /workspace/_buddhi_lab_runner.py';

      const result = await this.sandbox.executeCommand(LAB_SANDBOX_PROJECT_ID, command, {
        timeoutMs: request.timeoutMs,
        signal: request.signal,
        imageOverride: DEFAULT_SANDBOX_IMAGES.python,
      });

      const { stdout, figures } = extractFiguresAndCleanStdout(result.stdout);
      const metricsJson = extractMetricsJson(stdout);
      const ok = result.exitCode === 0 && !result.timedOut;

      return {
        ok,
        stdout,
        stderr: result.stderr,
        metricsJson,
        figures,
        durationMs: Math.round(performance.now() - started),
        backendId: this.id,
        error: ok ? undefined : result.stderr || `Process exited with code ${result.exitCode}.`,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      return {
        ok: false,
        stdout: '',
        stderr: '',
        metricsJson: null,
        figures: [],
        durationMs: Math.round(performance.now() - started),
        backendId: this.id,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  dispose(): void {
    void this.sandbox.destroySession(LAB_SANDBOX_PROJECT_ID);
  }
}
