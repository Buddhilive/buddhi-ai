import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, InjectionToken, PLATFORM_ID, signal } from '@angular/core';
import type {
  WebContainerExecChunk,
  WebContainerExecOptions,
  WebContainerExecResult,
  WebContainerFileInput,
  WebContainerNpmInstallResult,
  WebContainerStatus,
  WebContainerWorkerRequest,
  WebContainerWorkerResponse,
} from './webcontainer.types';

export interface WebContainerWorkerLike {
  postMessage(message: WebContainerWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<WebContainerWorkerResponse> | ErrorEvent) => void,
  ): void;
}

export const WEBCONTAINER_WORKER_FACTORY = new InjectionToken<() => WebContainerWorkerLike | null>(
  'WEBCONTAINER_WORKER_FACTORY',
);

interface PendingWebContainerRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
  readonly onChunk?: (chunk: WebContainerExecChunk) => void;
}

/**
 * Root Angular service managing the 100% client-side Rust WASM Browser WebContainer.
 * Owns the dedicated `webcontainer-kernel.worker.ts` worker and registers the
 * `/sandbox-preview/` Service Worker for Phase 2 live Next.js previews.
 */
@Injectable({ providedIn: 'root' })
export class WebContainerService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly customWorkerFactory = inject(WEBCONTAINER_WORKER_FACTORY, { optional: true });

  readonly status = signal<WebContainerStatus>('idle');
  readonly activeProjectId = signal<string | null>(null);
  readonly isWasmActive = signal<boolean>(false);
  readonly previewSwRegistered = signal<boolean>(false);
  readonly lastError = signal<string | null>(null);

  private worker: WebContainerWorkerLike | null = null;
  private rpcId = 0;
  private readonly pending = new Map<number, PendingWebContainerRpc>();

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.terminate();
    });
  }

  async ensurePreviewServiceWorker(): Promise<boolean> {
    if (!this.isBrowser || !('serviceWorker' in navigator)) {
      return false;
    }
    if (this.previewSwRegistered()) {
      return true;
    }
    try {
      await navigator.serviceWorker.register('/sandbox-preview-sw.js', {
        scope: '/sandbox-preview/',
      });
      this.previewSwRegistered.set(true);
      return true;
    } catch {
      return false;
    }
  }

  async boot(projectId: string): Promise<{ readonly projectId: string; readonly isWasm: boolean }> {
    this.status.set('booting');
    this.lastError.set(null);
    try {
      const res = await this.rpc<{ readonly projectId: string; readonly isWasm: boolean }>({
        id: 0,
        type: 'boot',
        payload: { projectId },
      });
      this.activeProjectId.set(projectId);
      this.isWasmActive.set(res.isWasm);
      this.status.set('ready');
      void this.ensurePreviewServiceWorker();
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError.set(msg);
      this.status.set('error');
      throw err;
    }
  }

  async syncFiles(
    projectId: string,
    files: readonly WebContainerFileInput[],
  ): Promise<{ readonly syncedCount: number }> {
    if (this.activeProjectId() !== projectId || this.status() === 'idle') {
      await this.boot(projectId);
    }
    return this.rpc<{ readonly syncedCount: number }>({
      id: 0,
      type: 'syncFiles',
      payload: { projectId, files },
    });
  }

  async installPackages(
    projectId: string,
    packages?: readonly string[],
    onChunk?: (chunk: WebContainerExecChunk) => void,
  ): Promise<WebContainerNpmInstallResult> {
    if (this.activeProjectId() !== projectId || this.status() === 'idle') {
      await this.boot(projectId);
    }
    this.status.set('installing');
    try {
      const result = await this.rpc<WebContainerNpmInstallResult>(
        {
          id: 0,
          type: 'npmInstall',
          payload: { projectId, packages },
        },
        onChunk,
      );
      this.status.set('ready');
      return result;
    } catch (err) {
      this.status.set('error');
      this.lastError.set(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  async executeCommand(
    projectId: string,
    command: string,
    options?: WebContainerExecOptions,
  ): Promise<WebContainerExecResult> {
    if (this.activeProjectId() !== projectId || this.status() === 'idle') {
      await this.boot(projectId);
    }
    this.status.set('running');
    try {
      const result = await this.rpc<WebContainerExecResult>(
        {
          id: 0,
          type: 'exec',
          payload: {
            projectId,
            command,
            cwd: options?.cwd,
            env: options?.env,
            timeoutMs: options?.timeoutMs,
          },
        },
        options?.onChunk,
      );
      this.status.set('ready');
      return result;
    } catch (err) {
      this.status.set('error');
      this.lastError.set(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  async snapshotWorkspace(projectId: string): Promise<readonly WebContainerFileInput[]> {
    return this.rpc<readonly WebContainerFileInput[]>({
      id: 0,
      type: 'snapshotWorkspace',
      payload: { projectId },
    });
  }

  terminate(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const entry of this.pending.values()) {
      entry.reject(new Error('WebContainer worker terminated.'));
    }
    this.pending.clear();
    this.status.set('idle');
    this.activeProjectId.set(null);
  }

  private ensureWorker(): WebContainerWorkerLike {
    if (this.worker) return this.worker;
    if (!this.isBrowser) {
      throw new Error('WebContainer is only available in browser environments.');
    }

    const created =
      this.customWorkerFactory?.() ??
      new Worker(new URL('./webcontainer-kernel.worker', import.meta.url), {
        type: 'module',
      });

    created.addEventListener('message', (event) => {
      const data = (event as MessageEvent<WebContainerWorkerResponse>).data;
      if (!data) return;
      const entry = this.pending.get(data.id);
      if (!entry) return;

      if ('type' in data && data.type === 'chunk') {
        entry.onChunk?.({ stream: data.stream, data: data.data });
        return;
      }

      this.pending.delete(data.id);
      if ('ok' in data && data.ok) {
        entry.resolve(data.result);
      } else if ('error' in data) {
        entry.reject(new Error(data.error));
      }
    });

    created.addEventListener('error', (event) => {
      const msg = (event as ErrorEvent).message || 'WebContainer worker error';
      this.lastError.set(msg);
      for (const entry of this.pending.values()) {
        entry.reject(new Error(msg));
      }
      this.pending.clear();
    });

    this.worker = created;
    return created;
  }

  private rpc<T>(
    request: WebContainerWorkerRequest,
    onChunk?: (chunk: WebContainerExecChunk) => void,
  ): Promise<T> {
    const worker = this.ensureWorker();
    const id = ++this.rpcId;
    const payload = { ...request, id } as WebContainerWorkerRequest;

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        onChunk,
      });
      worker.postMessage(payload);
    });
  }
}
