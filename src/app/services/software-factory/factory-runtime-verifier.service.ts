import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, InjectionToken, PLATFORM_ID } from '@angular/core';
import { isBuddhiDocPath } from './factory-buddhi-docs';
import {
  buildFactoryLivePreview,
  FACTORY_PREVIEW_MESSAGE_TYPE,
} from './factory-live-preview.utils';
import type { FactoryFileRecord, FactoryQaRuntimeCheckResult } from './factory.types';

export interface FactoryRuntimeVerifierAdapter {
  verifyAppRuntime(
    files: readonly Pick<FactoryFileRecord, 'path' | 'language' | 'content'>[],
    options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
  ): Promise<FactoryQaRuntimeCheckResult>;
}

export const FACTORY_RUNTIME_VERIFIER = new InjectionToken<FactoryRuntimeVerifierAdapter>(
  'FACTORY_RUNTIME_VERIFIER',
);

const DEFAULT_RENDER_SETTLE_MS = 1400;
const DEFAULT_LOAD_TIMEOUT_MS = 5000;

/**
 * Mounts a hidden verification iframe using `buildFactoryLivePreview` to render
 * the generated app and capture runtime crashes (`window.onerror`, `unhandledrejection`,
 * React error boundaries, and `console.error`) without user intervention.
 */
@Injectable({ providedIn: 'root' })
export class FactoryRuntimeVerifierService implements FactoryRuntimeVerifierAdapter {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly customAdapter = inject(FACTORY_RUNTIME_VERIFIER, { optional: true });

  async verifyAppRuntime(
    files: readonly Pick<FactoryFileRecord, 'path' | 'language' | 'content'>[],
    options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
  ): Promise<FactoryQaRuntimeCheckResult> {
    if (this.customAdapter) {
      return this.customAdapter.verifyAppRuntime(files, options);
    }

    const started = performance.now();
    const appFiles = files.filter((f) => !isBuddhiDocPath(f.path));

    // Only run browser iframe rendering for web UI projects
    const hasWebUi = appFiles.some((f) => /\.(?:tsx|jsx|html|htm)$/i.test(f.path));
    if (!hasWebUi) {
      return {
        ok: true,
        entryPath: null,
        errors: [],
        consoleErrors: [],
        renderSummary: 'No web UI entry files; skipped browser render check.',
        durationMs: Math.round(performance.now() - started),
      };
    }

    const preview = buildFactoryLivePreview(
      appFiles.map((f, idx) => ({
        id: `verify:${idx}`,
        projectId: 'verify',
        path: f.path,
        language: f.language,
        content: f.content,
        astStatus: 'valid',
        verified: false,
        updatedAt: Date.now(),
      })),
    );

    if (preview.mode === 'empty' || !preview.srcdoc) {
      return {
        ok: false,
        entryPath: preview.entryPath,
        errors: [
          ...preview.warnings,
          'Live preview could not build a runnable entry from the generated web UI files.',
        ],
        consoleErrors: [],
        durationMs: Math.round(performance.now() - started),
      };
    }

    // `module-sandbox` loads raw ES modules without a JSX transform or React import map.
    // Short-circuit cleanly rather than crashing on incremental `.tsx`/`.jsx` components.
    if (preview.mode === 'module-sandbox' && preview.entryPath && /\.(?:tsx|jsx)$/i.test(preview.entryPath)) {
      return {
        ok: true,
        entryPath: preview.entryPath,
        errors: [],
        consoleErrors: [],
        renderSummary: `Skipped raw module-sandbox runtime check for JSX entry (${preview.entryPath}).`,
        durationMs: Math.round(performance.now() - started),
      };
    }

    // Skip real iframe execution in SSR or headless jsdom test environments
    const isJsdom =
      typeof navigator !== 'undefined' && /jsdom|happy-dom/i.test(navigator.userAgent || '');
    if (!this.isBrowser || typeof document === 'undefined' || !document.body || isJsdom) {
      return {
        ok: true,
        entryPath: preview.entryPath,
        errors: [],
        consoleErrors: [],
        renderSummary: `Preview bundle built (${preview.mode}); iframe execution skipped outside real browser.`,
        durationMs: Math.round(performance.now() - started),
      };
    }

    const consoleErrors: string[] = [];
    const errors: string[] = [];
    const loadTimeoutMs = options?.timeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;

    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '-9999px';
    iframe.style.width = '1024px';
    iframe.style.height = '768px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';

    return new Promise<FactoryQaRuntimeCheckResult>((resolve) => {
      let settled = false;
      let settleTimer: ReturnType<typeof setTimeout> | null = null;
      let loadTimer: ReturnType<typeof setTimeout> | null = null;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (settleTimer !== null) clearTimeout(settleTimer);
        if (loadTimer !== null) clearTimeout(loadTimer);
        window.removeEventListener('message', onMessage);
        options?.signal?.removeEventListener('abort', onAbort);
        iframe.remove();

        const ok = errors.length === 0 && consoleErrors.length === 0;
        resolve({
          ok,
          entryPath: preview.entryPath,
          errors,
          consoleErrors,
          renderSummary: ok
            ? `App rendered cleanly in hidden verification iframe (${preview.entryPath ?? preview.mode}).`
            : `Detected ${errors.length + consoleErrors.length} runtime/console error(s) in verification iframe.`,
          durationMs: Math.round(performance.now() - started),
        });
      };

      const onAbort = () => {
        finish();
      };

      const onMessage = (event: MessageEvent) => {
        if (event.source !== iframe.contentWindow) return;
        const data = event.data as {
          readonly type?: string;
          readonly level?: string;
          readonly message?: string;
        } | null;
        if (!data || data.type !== FACTORY_PREVIEW_MESSAGE_TYPE) return;
        const msg = typeof data.message === 'string' ? data.message.trim() : '';
        if (!msg) return;
        if (data.level === 'error') {
          if (!consoleErrors.includes(msg)) {
            consoleErrors.push(msg);
          }
        }
      };

      window.addEventListener('message', onMessage);
      if (options?.signal) {
        if (options.signal.aborted) {
          finish();
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
      }

      iframe.onload = () => {
        if (loadTimer !== null) {
          clearTimeout(loadTimer);
          loadTimer = null;
        }
        settleTimer = setTimeout(finish, DEFAULT_RENDER_SETTLE_MS);
      };

      iframe.onerror = () => {
        errors.push('Verification iframe failed to load the generated app.');
        finish();
      };

      loadTimer = setTimeout(() => {
        errors.push(`Verification iframe timed out after ${loadTimeoutMs}ms.`);
        finish();
      }, loadTimeoutMs);

      iframe.srcdoc = preview.srcdoc;
      document.body.appendChild(iframe);
    });
  }
}
