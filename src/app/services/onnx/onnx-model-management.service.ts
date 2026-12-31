import { isPlatformBrowser } from '@angular/common';
import {
  computed,
  DestroyRef,
  effect,
  inject,
  Injectable,
  PLATFORM_ID,
  signal,
  type Signal,
} from '@angular/core';
import { createEmptyHardwareProfile, probeSystemHardware } from '../hardware-profiler';
import { resolveModelFetchUrl } from '../model-management.service';
import type {
  DownloadAbilityResult,
  HardwareProfile,
  ModelAvailabilityStatus,
  ModelDownloadState,
} from '../model-management.types';
import { SettingsService } from '../settings.service';
import { evaluateOnnxCompatibility } from './onnx-compatibility';
import { ONNX_MODEL_CACHE_NAME, ONNX_MODEL_CATALOG } from './onnx-model-catalog';
import type {
  OnnxModelDefinition,
  OnnxModelFileSpec,
  OnnxModelView,
} from './onnx-model-management.types';

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function isAllowedDownloadUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') {
      return true;
    }
    return parsed.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function initialDownloadState(modelId: string): ModelDownloadState {
  return {
    modelId,
    mode: 'download',
    status: 'idle',
    loadedBytes: 0,
    totalBytes: 0,
    percentage: 0,
    indeterminate: false,
  };
}

function getFileDisplayName(repoPath: string): string {
  const segments = repoPath.split('/').filter(Boolean);
  return segments[segments.length - 1] ?? repoPath;
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  return err instanceof Error && err.name === 'AbortError';
}

interface CacheInspectionResult {
  readonly cachedBytes: number;
  readonly cachedFileCount: number;
}

type UnloadHook = () => Promise<void> | void;

@Injectable({ providedIn: 'root' })
export class OnnxModelManagementService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly settings = inject(SettingsService);

  private readonly catalog = signal<readonly OnnxModelDefinition[]>(ONNX_MODEL_CATALOG);
  private readonly hardwareProfile = signal<HardwareProfile>(createEmptyHardwareProfile(false));
  private readonly cacheInspections = signal<Record<string, CacheInspectionResult>>({});
  private readonly downloadsMap = signal<Record<string, ModelDownloadState>>({});
  private readonly activeFileLabels = signal<Record<string, string | undefined>>({});
  private readonly statusErrors = signal<Record<string, string | undefined>>({});

  readonly isRefreshing = signal<boolean>(false);

  private readonly abortControllers = new Map<string, AbortController>();
  private readonly unloadHooks = new Map<string, Set<UnloadHook>>();
  private refreshPromise: Promise<void> | null = null;
  private beforeUnloadAttached = false;

  readonly hasActiveDownloads = computed(() =>
    Object.values(this.downloadsMap()).some((d) => d.status === 'downloading'),
  );

  readonly models = computed<readonly OnnxModelView[]>(() => {
    const hardware = this.hardwareProfile();
    const inspections = this.cacheInspections();
    const downloads = this.downloadsMap();
    const fileLabels = this.activeFileLabels();
    const errors = this.statusErrors();

    return this.catalog().map((model) => {
      const compatibility = evaluateOnnxCompatibility(model, hardware);
      const isSupported = compatibility.status !== 'unsupported';
      const inspection = inspections[model.id] ?? { cachedBytes: 0, cachedFileCount: 0 };
      const totalFileCount = model.files.length;
      const downloadState = downloads[model.id] ?? initialDownloadState(model.id);
      const errorMessage = errors[model.id] ?? downloadState.errorMessage;

      let status: ModelAvailabilityStatus;
      if (downloadState.status === 'downloading') {
        status = 'downloading';
      } else if (inspection.cachedFileCount === totalFileCount && totalFileCount > 0) {
        status = 'available';
      } else if (downloadState.status === 'error' || errorMessage) {
        status = 'error';
      } else if (isSupported) {
        status = 'downloadable';
      } else {
        status = 'unavailable';
      }

      const downloadAbility = this.computeDownloadAbility(compatibility.warnings, status, isSupported);

      return {
        ...model,
        status,
        isSupported,
        downloadAbility,
        downloadState,
        cachedBytes: inspection.cachedBytes,
        cachedFileCount: inspection.cachedFileCount,
        totalFileCount,
        compatibility,
        activeFileLabel: fileLabels[model.id],
      };
    });
  });

  private readonly beforeUnloadHandler = (event: BeforeUnloadEvent): void => {
    if (!this.hasActiveDownloads()) return;
    event.preventDefault();
    event.returnValue = '';
  };

  constructor() {
    effect(() => {
      if (!this.isBrowser) return;
      const active = this.hasActiveDownloads();
      if (active && !this.beforeUnloadAttached) {
        globalThis.addEventListener('beforeunload', this.beforeUnloadHandler);
        this.beforeUnloadAttached = true;
      } else if (!active && this.beforeUnloadAttached) {
        globalThis.removeEventListener('beforeunload', this.beforeUnloadHandler);
        this.beforeUnloadAttached = false;
      }
    });

    this.destroyRef.onDestroy(() => {
      if (this.isBrowser && this.beforeUnloadAttached) {
        globalThis.removeEventListener('beforeunload', this.beforeUnloadHandler);
        this.beforeUnloadAttached = false;
      }
      for (const controller of this.abortControllers.values()) {
        controller.abort();
      }
      this.abortControllers.clear();
      this.unloadHooks.clear();
    });
  }

  getModelView(modelId: string): Signal<OnnxModelView | undefined> {
    return computed(() => this.models().find((m) => m.id === modelId));
  }

  /**
   * Registers an unload callback invoked before cached weights are deleted.
   * Returns an unregister function.
   */
  registerUnloadHook(modelId: string, hook: UnloadHook): () => void {
    let hooks = this.unloadHooks.get(modelId);
    if (!hooks) {
      hooks = new Set<UnloadHook>();
      this.unloadHooks.set(modelId, hooks);
    }
    hooks.add(hook);
    return () => {
      hooks?.delete(hook);
      if (hooks && hooks.size === 0) {
        this.unloadHooks.delete(modelId);
      }
    };
  }

  async refreshStatus(): Promise<void> {
    if (!this.isBrowser) {
      this.hardwareProfile.set(createEmptyHardwareProfile(false));
      return;
    }

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.isRefreshing.set(true);
    this.refreshPromise = this.performRefresh().finally(() => {
      this.isRefreshing.set(false);
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  async downloadModel(modelId: string): Promise<void> {
    const model = this.catalog().find((m) => m.id === modelId);
    if (!model) {
      throw new Error(`Unknown ONNX model: ${modelId}`);
    }
    if (!this.isBrowser || typeof globalThis.caches === 'undefined') {
      throw new Error('Cache API is unavailable in this environment.');
    }
    if (this.abortControllers.has(modelId)) {
      return;
    }

    // Ensure hardware compatibility has been evaluated before downloading.
    await this.refreshStatus();
    const view = this.models().find((m) => m.id === modelId);
    if (view && !view.isSupported) {
      const reason = view.compatibility.warnings[0] ?? 'Device does not meet model requirements.';
      throw new Error(reason);
    }

    const totalBytes = model.files.reduce((sum, f) => sum + f.sizeBytes, 0);
    const controller = new AbortController();
    this.abortControllers.set(modelId, controller);
    this.setStatusError(modelId, undefined);
    this.setDownloadState(modelId, {
      modelId,
      mode: 'download',
      status: 'downloading',
      loadedBytes: 0,
      totalBytes,
      percentage: 0,
      indeterminate: totalBytes <= 0,
      startedAt: Date.now(),
    });

    const mirrorBaseUrl = this.settings.hfMirrorUrl();
    const hfToken = this.settings.hfToken().trim();
    const cache = await globalThis.caches.open(ONNX_MODEL_CACHE_NAME);

    let completedBytes = 0;

    try {
      for (let i = 0; i < model.files.length; i++) {
        const file = model.files[i];
        if (controller.signal.aborted) {
          throw new DOMException('Download cancelled', 'AbortError');
        }

        const label = `${getFileDisplayName(file.repoPath)} (${i + 1}/${model.files.length})`;
        this.setActiveFileLabel(modelId, label);

        const fetchUrl = resolveModelFetchUrl(file.url, mirrorBaseUrl);
        if (!isAllowedDownloadUrl(fetchUrl)) {
          throw new Error(`Blocked disallowed model download URL: ${fetchUrl}`);
        }

        const headers = new Headers();
        if (hfToken.length > 0) {
          headers.set('Authorization', `Bearer ${hfToken}`);
        }

        const response = await fetch(fetchUrl, {
          headers,
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(
            `Failed to download ${file.repoPath}: HTTP ${response.status} ${response.statusText}`,
          );
        }

        const contentType = response.headers.get('content-type') || 'application/octet-stream';
        const fileBytes = await this.readResponseWithProgress(
          response,
          file.sizeBytes,
          (fileLoadedBytes) => {
            const loadedBytes = completedBytes + fileLoadedBytes;
            const effectiveTotal = Math.max(totalBytes, loadedBytes);
            const percentage =
              effectiveTotal > 0 ? Math.min(99, Math.round((loadedBytes / effectiveTotal) * 100)) : 0;
            this.setDownloadState(modelId, {
              modelId,
              mode: 'download',
              status: 'downloading',
              loadedBytes,
              totalBytes: effectiveTotal,
              percentage,
              indeterminate: effectiveTotal <= 0,
            });
          },
        );

        const bodyBuffer = fileBytes.buffer.slice(
          fileBytes.byteOffset,
          fileBytes.byteOffset + fileBytes.byteLength,
        ) as ArrayBuffer;

        await cache.put(
          file.url,
          new Response(bodyBuffer, {
            status: 200,
            headers: {
              'content-type': contentType,
              'content-length': String(fileBytes.byteLength),
            },
          }),
        );

        completedBytes += fileBytes.byteLength || file.sizeBytes;
      }

      this.setDownloadState(modelId, {
        modelId,
        mode: 'download',
        status: 'completed',
        loadedBytes: completedBytes,
        totalBytes: Math.max(totalBytes, completedBytes),
        percentage: 100,
        indeterminate: false,
      });
      this.setActiveFileLabel(modelId, undefined);
      await this.inspectAllModels();
    } catch (err) {
      await this.deleteModelFilesFromCache(model, cache);
      this.setActiveFileLabel(modelId, undefined);

      if (isAbortError(err)) {
        this.setDownloadState(modelId, {
          modelId,
          mode: 'download',
          status: 'cancelled',
          loadedBytes: 0,
          totalBytes,
          percentage: 0,
          indeterminate: false,
        });
      } else {
        const message = err instanceof Error ? err.message : 'Failed to download ONNX model.';
        this.setStatusError(modelId, message);
        this.setDownloadState(modelId, {
          modelId,
          mode: 'download',
          status: 'error',
          loadedBytes: 0,
          totalBytes,
          percentage: 0,
          indeterminate: false,
          errorMessage: message,
        });
      }
      await this.inspectAllModels();
    } finally {
      this.abortControllers.delete(modelId);
    }
  }

  cancelDownload(modelId: string): void {
    const controller = this.abortControllers.get(modelId);
    if (controller) {
      controller.abort();
    }
  }

  async deleteModel(modelId: string): Promise<void> {
    const model = this.catalog().find((m) => m.id === modelId);
    if (!model) {
      throw new Error(`Unknown ONNX model: ${modelId}`);
    }

    this.cancelDownload(modelId);

    const hooks = this.unloadHooks.get(modelId);
    if (hooks) {
      for (const hook of hooks) {
        await hook();
      }
    }

    if (this.isBrowser && typeof globalThis.caches !== 'undefined') {
      const cache = await globalThis.caches.open(ONNX_MODEL_CACHE_NAME);
      await this.deleteModelFilesFromCache(model, cache);
    }

    this.setStatusError(modelId, undefined);
    this.setActiveFileLabel(modelId, undefined);
    this.setDownloadState(modelId, initialDownloadState(modelId));
    await this.refreshStatus();
  }

  async readCachedModelFiles(modelId: string): Promise<Record<OnnxModelFileSpec['key'], ArrayBuffer>> {
    const model = this.catalog().find((m) => m.id === modelId);
    if (!model) {
      throw new Error(`Unknown ONNX model: ${modelId}`);
    }
    if (!this.isBrowser || typeof globalThis.caches === 'undefined') {
      throw new Error('Cache API is unavailable in this environment.');
    }

    const cache = await globalThis.caches.open(ONNX_MODEL_CACHE_NAME);
    const result = {} as Record<OnnxModelFileSpec['key'], ArrayBuffer>;

    for (const file of model.files) {
      const response = await cache.match(file.url);
      if (!response) {
        throw new Error(`Missing cached ONNX file: ${file.repoPath}`);
      }
      result[file.key] = await response.arrayBuffer();
    }

    return result;
  }

  private async performRefresh(): Promise<void> {
    const hardware = await probeSystemHardware(this.isBrowser);
    this.hardwareProfile.set(hardware);
    await this.inspectAllModels();
  }

  private async inspectAllModels(): Promise<void> {
    if (!this.isBrowser || typeof globalThis.caches === 'undefined') {
      this.cacheInspections.set({});
      return;
    }

    const cache = await globalThis.caches.open(ONNX_MODEL_CACHE_NAME);
    const inspections: Record<string, CacheInspectionResult> = {};

    for (const model of this.catalog()) {
      let cachedBytes = 0;
      let cachedFileCount = 0;

      for (const file of model.files) {
        const match = await cache.match(file.url);
        if (!match) continue;
        cachedFileCount += 1;
        const headerLen = Number(match.headers.get('content-length'));
        if (Number.isFinite(headerLen) && headerLen > 0) {
          cachedBytes += headerLen;
        } else {
          cachedBytes += file.sizeBytes;
        }
      }

      inspections[model.id] = { cachedBytes, cachedFileCount };
    }

    this.cacheInspections.set(inspections);
  }

  private async deleteModelFilesFromCache(model: OnnxModelDefinition, cache: Cache): Promise<void> {
    for (const file of model.files) {
      await cache.delete(file.url);
    }
  }

  private async readResponseWithProgress(
    response: Response,
    fallbackSizeBytes: number,
    onProgress: (loadedBytes: number) => void,
  ): Promise<Uint8Array> {
    if (!response.body || typeof response.body.getReader !== 'function') {
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      onProgress(bytes.byteLength || fallbackSizeBytes);
      return bytes;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loadedBytes += value.byteLength;
        onProgress(loadedBytes);
      }
    }

    const merged = new Uint8Array(loadedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }

  private computeDownloadAbility(
    warnings: readonly string[],
    status: ModelAvailabilityStatus,
    isSupported: boolean,
  ): DownloadAbilityResult {
    if (status === 'available') {
      return { allowed: false, reasons: ['Model is already downloaded and cached.'] };
    }
    if (status === 'downloading') {
      return { allowed: false, reasons: ['Model download is already in progress.'] };
    }
    if (!isSupported) {
      return {
        allowed: false,
        reasons: warnings.length > 0 ? [...warnings] : ['Device does not meet model requirements.'],
      };
    }
    return { allowed: true, reasons: [] };
  }

  private setDownloadState(modelId: string, state: ModelDownloadState): void {
    this.downloadsMap.update((prev) => ({ ...prev, [modelId]: state }));
  }

  private setActiveFileLabel(modelId: string, label: string | undefined): void {
    this.activeFileLabels.update((prev) => ({ ...prev, [modelId]: label }));
  }

  private setStatusError(modelId: string, message: string | undefined): void {
    this.statusErrors.update((prev) => ({ ...prev, [modelId]: message }));
  }
}
