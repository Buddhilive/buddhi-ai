import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, InjectionToken, PLATFORM_ID } from '@angular/core';
import type { FactoryWorkerRequest, FactoryWorkerResponse } from './factory.types';

export interface FactoryWorkerLike {
  postMessage(message: FactoryWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<FactoryWorkerResponse> | ErrorEvent) => void,
  ): void;
}

export const FACTORY_WORKER_FACTORY = new InjectionToken<() => FactoryWorkerLike | null>(
  'FACTORY_WORKER_FACTORY',
);

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
}

/**
 * Main-thread RPC client for the dedicated Software Factory Web Worker
 * (`factory-harness.worker.ts`), which owns the isolated `idb://buddhi-factory`
 * PGlite database and (in Phase 1+) the embedded Rust WASM core & web-tree-sitter.
 */
@Injectable({ providedIn: 'root' })
export class FactoryHarnessService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly customWorkerFactory = inject(FACTORY_WORKER_FACTORY, { optional: true });

  private worker: FactoryWorkerLike | null = null;
  private rpcId = 0;
  private readonly pendingRpcs = new Map<number, PendingRpc>();

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.terminateWorker();
    });
  }

  async executeWorkerRpc<T>(request: FactoryWorkerRequest, transfer?: Transferable[]): Promise<T> {
    if (!this.isBrowser) {
      throw new Error('Software Factory worker is unavailable during server-side rendering.');
    }
    const worker = this.ensureWorker();
    const id = ++this.rpcId;
    const payload = { ...request, id } as FactoryWorkerRequest;

    return new Promise<T>((resolve, reject) => {
      this.pendingRpcs.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      worker.postMessage(payload, transfer);
    });
  }

  async ping(): Promise<{ ready: boolean; db: string }> {
    return this.executeWorkerRpc<{ ready: boolean; db: string }>({
      id: 0,
      type: 'factoryPing',
    });
  }

  private ensureWorker(): FactoryWorkerLike {
    if (this.worker) return this.worker;

    const worker = this.customWorkerFactory
      ? this.customWorkerFactory()
      : typeof Worker !== 'undefined'
        ? new Worker(new URL('./factory-harness.worker', import.meta.url), {
            type: 'module',
          })
        : null;

    if (!worker) {
      throw new Error('Web Workers are not supported in this environment.');
    }

    worker.addEventListener('message', (event) => {
      const data = (event as MessageEvent<FactoryWorkerResponse>).data;
      if (!data || typeof data.id !== 'number') return;
      const pending = this.pendingRpcs.get(data.id);
      if (!pending) return;
      this.pendingRpcs.delete(data.id);
      if (data.ok) {
        pending.resolve(data.result);
      } else {
        pending.reject(new Error(data.error));
      }
    });

    worker.addEventListener('error', (event) => {
      const err =
        (event as ErrorEvent).error instanceof Error
          ? (event as ErrorEvent).error
          : new Error((event as ErrorEvent).message || 'Factory harness worker failed.');
      for (const [, pending] of this.pendingRpcs) {
        pending.reject(err);
      }
      this.pendingRpcs.clear();
      this.terminateWorker();
    });

    this.worker = worker;
    return worker;
  }

  private terminateWorker(): void {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    for (const [, pending] of this.pendingRpcs) {
      pending.reject(new Error('Factory harness worker terminated.'));
    }
    this.pendingRpcs.clear();
  }
}
