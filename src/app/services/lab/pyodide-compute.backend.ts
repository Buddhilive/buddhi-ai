import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, PLATFORM_ID } from '@angular/core';
import { SettingsService } from '../settings.service';
import type {
  ComputeExecutionBackend,
  ComputeExecutionRequest,
  ComputeExecutionResult,
} from './lab.types';
import type { PyodideWorkerRequest, PyodideWorkerResponse } from './pyodide.worker';

export const DEFAULT_PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.5/full/';
const DEFAULT_TIMEOUT_MS = 60_000;

@Injectable({ providedIn: 'root' })
export class PyodideComputeBackend implements ComputeExecutionBackend {
  readonly id = 'pyodide' as const;
  readonly label = 'Pyodide (In-Browser Python WASM)';

  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly settings = inject(SettingsService);
  private readonly destroyRef = inject(DestroyRef);

  private worker: Worker | null = null;
  private rpcId = 0;

  constructor() {
    this.destroyRef.onDestroy(() => this.dispose());
  }

  async isAvailable(): Promise<boolean> {
    return this.isBrowser && typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined';
  }

  async execute(request: ComputeExecutionRequest): Promise<ComputeExecutionResult> {
    const started = performance.now();
    if (!this.isBrowser || typeof Worker === 'undefined') {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        metricsJson: null,
        figures: [],
        durationMs: 0,
        backendId: this.id,
        error: 'Pyodide sandbox requires a browser environment with Web Workers.',
      };
    }

    if (request.signal?.aborted) {
      throw new DOMException('Experiment execution aborted.', 'AbortError');
    }

    const indexUrl = this.settings.pyodideMirrorUrl().trim() || DEFAULT_PYODIDE_INDEX_URL;
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const worker = this.ensureWorker();
    const id = ++this.rpcId;

    return new Promise<ComputeExecutionResult>((resolve, reject) => {
      let settled = false;

      const cleanup = (): void => {
        clearTimeout(timer);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        request.signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        this.dispose();
        reject(new DOMException('Experiment execution aborted.', 'AbortError'));
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        // Terminate hung worker so infinite loops cannot freeze the tab
        this.dispose();
        resolve({
          ok: false,
          stdout: '',
          stderr: '',
          metricsJson: null,
          figures: [],
          durationMs: Math.round(performance.now() - started),
          backendId: this.id,
          error: `Python execution timed out after ${Math.round(timeoutMs / 1000)}s.`,
        });
      }, timeoutMs);

      const onMessage = (event: MessageEvent<PyodideWorkerResponse>): void => {
        const data = event.data;
        if (!data || data.id !== id) return;
        if (settled) return;
        settled = true;
        cleanup();
        const durationMs = Math.round(performance.now() - started);
        if (data.ok) {
          resolve({
            ok: true,
            stdout: data.result.stdout,
            stderr: data.result.stderr,
            metricsJson: data.result.metricsJson,
            figures: data.result.figures,
            durationMs,
            backendId: this.id,
          });
        } else {
          resolve({
            ok: false,
            stdout: data.stdout ?? '',
            stderr: data.stderr ?? '',
            metricsJson: null,
            figures: [],
            durationMs,
            backendId: this.id,
            error: data.error,
          });
        }
      };

      const onError = (event: ErrorEvent): void => {
        if (settled) return;
        settled = true;
        cleanup();
        this.dispose();
        resolve({
          ok: false,
          stdout: '',
          stderr: '',
          metricsJson: null,
          figures: [],
          durationMs: Math.round(performance.now() - started),
          backendId: this.id,
          error: event.message || 'Pyodide worker crashed.',
        });
      };

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      request.signal?.addEventListener('abort', onAbort, { once: true });

      const msg: PyodideWorkerRequest = {
        id,
        type: 'execute',
        payload: {
          code: request.code,
          indexUrl,
          packages: request.packages,
        },
      };
      worker.postMessage(msg);
    });
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./pyodide.worker', import.meta.url), { type: 'module' });
    }
    return this.worker;
  }
}
