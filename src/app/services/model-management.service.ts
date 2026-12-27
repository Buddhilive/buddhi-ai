import { isPlatformBrowser } from '@angular/common';
import {
  computed,
  DestroyRef,
  effect,
  inject,
  Injectable,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { createEmptyHardwareProfile, probeSystemHardware } from './hardware-profiler';
import {
  evaluateModelCompatibility,
  isHardwareWebGpuReady,
  selectActiveBackend,
  STORAGE_QUOTA_HEADROOM_FACTOR,
} from './litert-compatibility';
import { MODEL_CACHE_NAME, MODEL_CATALOG } from './model-catalog';
import { normalizeHfMirrorUrl, SettingsService } from './settings.service';
import type {
  DownloadAbilityResult,
  DownloadProgressEventLike,
  LanguageModelApiLike,
  LanguageModelMonitor,
  LanguageModelSessionLike,
  ManagedModelDefinition,
  ManagedModelView,
  ModelAvailabilityStatus,
  ModelDownloadState,
  SummarizerApiLike,
  SummarizerSessionLike,
  SystemCapabilityProfile,
  TranslatorApiLike,
  TranslatorSessionLike,
} from './model-management.types';

const HUGGINGFACE_ORIGIN = 'https://huggingface.co';
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function isAllowedModelDownloadUrl(url: string): boolean {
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

/**
 * Rewrites a canonical `https://huggingface.co/...` download URL to the configured mirror base URL
 * while leaving non-HF URLs unchanged.
 */
export function resolveModelFetchUrl(canonicalUrl: string, mirrorBaseUrl: string): string {
  const normalizedMirror = normalizeHfMirrorUrl(mirrorBaseUrl);
  if (normalizedMirror && canonicalUrl.startsWith(`${HUGGINGFACE_ORIGIN}/`)) {
    return `${normalizedMirror}${canonicalUrl.slice(HUGGINGFACE_ORIGIN.length)}`;
  }
  return canonicalUrl;
}

export function getExpectedModelFilename(downloadUrl?: string): string | null {
  if (!downloadUrl) return null;
  try {
    const parsed = new URL(downloadUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (!last) return null;
    return decodeURIComponent(last);
  } catch {
    const clean = downloadUrl.split(/[?#]/, 1)[0];
    const segments = clean.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (!last) return null;
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  }
}

const INITIAL_DOWNLOAD_STATE = (modelId: string): ModelDownloadState => ({
  modelId,
  status: 'idle',
  loadedBytes: 0,
  totalBytes: 0,
  percentage: 0,
  indeterminate: false,
});

const INITIAL_SYSTEM_PROFILE: SystemCapabilityProfile = {
  isBrowser: false,
  builtInAiSupported: false,
  promptApiSupported: false,
  promptApiStatus: 'unavailable',
  summarizerSupported: false,
  summarizerStatus: 'unavailable',
  translatorSupported: false,
  translatorStatus: 'unavailable',
  webGpuAvailable: false,
  deviceMemoryGb: null,
  hardwareConcurrency: null,
  availableStorageBytes: null,
  storageQuotaBytes: null,
  online: true,
  recommendedModelId: null,
  recommendationReason: 'Checking system capabilities…',
  activeBackend: 'wasm',
  hardwareProfile: createEmptyHardwareProfile(false),
};

@Injectable({ providedIn: 'root' })
export class ModelManagementService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly settings = inject(SettingsService);

  private readonly catalog = signal<readonly ManagedModelDefinition[]>(MODEL_CATALOG);
  private readonly statuses = signal<Record<string, ModelAvailabilityStatus>>({});
  private readonly cachedBytesMap = signal<Record<string, number>>({});
  private readonly downloadsMap = signal<Record<string, ModelDownloadState>>({});
  readonly systemProfile = signal<SystemCapabilityProfile>(INITIAL_SYSTEM_PROFILE);
  readonly isRefreshing = signal<boolean>(false);

  private readonly abortControllers = new Map<string, AbortController>();
  private refreshPromise: Promise<void> | null = null;
  private readonly activeSessions = new Map<
    string,
    LanguageModelSessionLike | SummarizerSessionLike | TranslatorSessionLike
  >();
  private beforeUnloadAttached = false;

  readonly hasActiveDownloads = computed(() =>
    Object.values(this.downloadsMap()).some((d) => d.status === 'downloading'),
  );

  readonly models = computed<readonly ManagedModelView[]>(() => {
    const statusRecord = this.statuses();
    const cachedRecord = this.cachedBytesMap();
    const downloadRecord = this.downloadsMap();
    const profile = this.systemProfile();

    const isGemma4Experimental = this.settings.experimentalGemma4BuiltIn();

    return this.catalog().map((model) => {
      const effectiveModel =
        isGemma4Experimental && model.id === 'gemini-nano-prompt'
          ? {
              ...model,
              name: 'Gemma 4 (Built-in AI)',
              estimatedSizeBytes: 2 * 1024 ** 3,
            }
          : model;
      const downloadState = downloadRecord[effectiveModel.id] ?? INITIAL_DOWNLOAD_STATE(effectiveModel.id);
      const baseStatus = statusRecord[effectiveModel.id] ?? 'unavailable';
      const status: ModelAvailabilityStatus =
        downloadState.status === 'downloading' ? 'downloading' : baseStatus;
      const isSupported = this.isModelSupported(effectiveModel, profile);
      const compatibility =
        effectiveModel.sourceType === 'cache-api' && profile.hardwareProfile
          ? evaluateModelCompatibility(effectiveModel, profile.hardwareProfile)
          : undefined;

      return {
        ...effectiveModel,
        status,
        isSupported,
        downloadAbility: this.canDownload(effectiveModel, profile, status),
        uploadAbility: this.canUpload(effectiveModel, profile, status),
        expectedFilename:
          effectiveModel.sourceType === 'cache-api'
            ? (getExpectedModelFilename(effectiveModel.downloadUrl) ?? undefined)
            : undefined,
        downloadState,
        isRecommended: profile.recommendedModelId === effectiveModel.id,
        cachedBytes: cachedRecord[effectiveModel.id],
        compatibility,
      };
    });
  });

  readonly builtInModels = computed<readonly ManagedModelView[]>(() => {
    const builtIn = this.models().filter((m) => m.sourceType === 'built-in');
    if (this.settings.experimentalGemma4BuiltIn()) {
      return builtIn.filter((m) => m.id === 'gemini-nano-prompt');
    }
    return builtIn;
  });

  readonly webLlmModels = computed<readonly ManagedModelView[]>(() =>
    this.models().filter((m) => m.sourceType === 'cache-api' && m.category !== 'embedding'),
  );

  readonly embeddingModels = computed<readonly ManagedModelView[]>(() =>
    this.models().filter((m) => m.sourceType === 'cache-api' && m.category === 'embedding'),
  );

  readonly activeModels = computed<readonly ManagedModelView[]>(() =>
    this.models().filter((m) => m.status === 'available'),
  );

  readonly hasActiveModels = computed<boolean>(() => this.activeModels().length > 0);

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
      for (const session of this.activeSessions.values()) {
        session.destroy?.();
      }
      this.activeSessions.clear();
    });
  }

  async refreshStatus(): Promise<void> {
    if (!this.isBrowser) {
      this.systemProfile.set(INITIAL_SYSTEM_PROFILE);
      return;
    }

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = this.runRefreshStatus().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  private async runRefreshStatus(): Promise<void> {

    this.isRefreshing.set(true);
    try {
      const [
        promptStatus,
        summarizerStatus,
        translatorStatus,
        hardwareProfile,
        cachedMap,
      ] = await Promise.all([
        this.probeBuiltInAvailability('language-model'),
        this.probeBuiltInAvailability('summarizer'),
        this.probeBuiltInAvailability('translator'),
        probeSystemHardware(this.isBrowser),
        this.probeCacheEntries(),
      ]);

      const nav = globalThis.navigator as Navigator;
      const webGpuAvailable = isHardwareWebGpuReady(hardwareProfile);
      const activeBackend = selectActiveBackend(hardwareProfile);
      const deviceMemoryGb = hardwareProfile.memory.deviceMemoryGb;
      const hardwareConcurrency = hardwareProfile.cpu.hardwareConcurrency;
      const online = typeof nav?.onLine === 'boolean' ? nav.onLine : true;

      const nextStatuses: Record<string, ModelAvailabilityStatus> = {};
      for (const model of this.catalog()) {
        if (model.sourceType === 'built-in') {
          if (model.apiKind === 'summarizer') {
            nextStatuses[model.id] = summarizerStatus;
          } else if (model.apiKind === 'translator') {
            nextStatuses[model.id] = translatorStatus;
          } else {
            nextStatuses[model.id] = promptStatus;
          }
        } else {
          nextStatuses[model.id] = cachedMap[model.id] !== undefined ? 'available' : 'downloadable';
        }
      }

      const recommendation = this.recommendBestModel(
        {
          promptApiStatus: promptStatus,
          webGpuAvailable,
          deviceMemoryGb,
          availableStorageBytes: hardwareProfile.storage.availableBytes,
          hardwareProfile,
        },
        nextStatuses,
      );

      const promptApiSupported = this.getLanguageModelApi() !== null;
      const summarizerSupported = this.getSummarizerApi() !== null;
      const translatorSupported = this.getTranslatorApi() !== null;

      this.statuses.set(nextStatuses);
      this.cachedBytesMap.set(cachedMap);
      this.systemProfile.set({
        isBrowser: true,
        builtInAiSupported: promptApiSupported || summarizerSupported || translatorSupported,
        promptApiSupported,
        promptApiStatus: promptStatus,
        summarizerSupported,
        summarizerStatus,
        translatorSupported,
        translatorStatus,
        webGpuAvailable,
        deviceMemoryGb,
        hardwareConcurrency,
        availableStorageBytes: hardwareProfile.storage.availableBytes,
        storageQuotaBytes: hardwareProfile.storage.quotaBytes,
        online,
        recommendedModelId: recommendation.modelId,
        recommendationReason: recommendation.reason,
        activeBackend,
        hardwareProfile,
      });

      this.syncBackgroundBuiltInDownloads(nextStatuses);
    } finally {
      this.isRefreshing.set(false);
    }
  }

  canDownload(
    model: ManagedModelDefinition,
    profile: SystemCapabilityProfile = this.systemProfile(),
    currentStatus?: ModelAvailabilityStatus,
  ): DownloadAbilityResult {
    const reasons: string[] = [];

    if (!profile.isBrowser) {
      return { allowed: false, reasons: ['Model downloads require a browser environment.'] };
    }

    if (model.sourceType === 'built-in') {
      if (model.apiKind === 'language-model' && !profile.promptApiSupported) {
        reasons.push('Chrome Prompt API (LanguageModel) is not supported in this browser.');
      } else if (model.apiKind === 'summarizer' && !profile.summarizerSupported) {
        reasons.push('Chrome Summarizer API is not supported in this browser.');
      } else if (model.apiKind === 'translator' && !profile.translatorSupported) {
        reasons.push('Chrome Translate API is not supported in this browser.');
      } else if (currentStatus === 'unavailable') {
        reasons.push('Chrome reported this built-in model as unavailable on this device.');
      }
    } else {
      if (!('caches' in globalThis)) {
        reasons.push('Cache API is unavailable (requires HTTPS or localhost).');
      }
      if (!model.downloadUrl?.startsWith('https://')) {
        reasons.push('Model download URL must use HTTPS.');
      }
      if (model.requiresWebGpu && !profile.webGpuAvailable) {
        reasons.push('WebGPU acceleration is not available on this device.');
      }
    }

    if (!profile.online && currentStatus !== 'available') {
      reasons.push('You are currently offline.');
    }

    if (
      profile.availableStorageBytes !== null &&
      (model.sourceType === 'cache-api'
        ? profile.availableStorageBytes <= model.estimatedSizeBytes * STORAGE_QUOTA_HEADROOM_FACTOR
        : profile.availableStorageBytes < model.estimatedSizeBytes)
    ) {
      reasons.push('Insufficient browser storage quota for this model.');
    }

    if (
      model.minMemoryGb !== undefined &&
      profile.deviceMemoryGb !== null &&
      profile.deviceMemoryGb < model.minMemoryGb
    ) {
      reasons.push(`Device memory (${profile.deviceMemoryGb} GB) is below ${model.minMemoryGb} GB.`);
    }

    return {
      allowed: reasons.length === 0,
      reasons,
    };
  }

  canUpload(
    model: ManagedModelDefinition,
    profile: SystemCapabilityProfile = this.systemProfile(),
    _currentStatus?: ModelAvailabilityStatus,
  ): DownloadAbilityResult {
    const reasons: string[] = [];

    if (!profile.isBrowser) {
      return { allowed: false, reasons: ['Local model uploads require a browser environment.'] };
    }

    if (model.sourceType !== 'cache-api') {
      return { allowed: false, reasons: ['Only Cache API LiteRT models support local upload.'] };
    }

    if (!('caches' in globalThis)) {
      reasons.push('Cache API is unavailable (requires HTTPS or localhost).');
    }

    if (!model.downloadUrl || !getExpectedModelFilename(model.downloadUrl)) {
      reasons.push('Model cache key or expected filename is missing.');
    }

    if (model.requiresWebGpu && !profile.webGpuAvailable) {
      reasons.push('WebGPU acceleration is not available on this device.');
    }

    if (
      model.minMemoryGb !== undefined &&
      profile.deviceMemoryGb !== null &&
      profile.deviceMemoryGb < model.minMemoryGb
    ) {
      reasons.push(`Device memory (${profile.deviceMemoryGb} GB) is below ${model.minMemoryGb} GB.`);
    }

    return {
      allowed: reasons.length === 0,
      reasons,
    };
  }

  async uploadLocalModel(modelId: string, file: File): Promise<void> {
    if (this.abortControllers.has(modelId)) {
      return;
    }

    const model = this.catalog().find((m) => m.id === modelId);
    if (!model) return;

    const ability = this.canUpload(model, this.systemProfile(), this.statuses()[modelId]);
    if (!ability.allowed) {
      this.patchDownloadState(modelId, {
        modelId,
        mode: 'upload',
        status: 'error',
        loadedBytes: 0,
        totalBytes: file.size || model.estimatedSizeBytes,
        percentage: 0,
        indeterminate: false,
        errorMessage: ability.reasons[0] ?? 'Local upload is not possible on this device.',
      });
      return;
    }

    const expectedFilename = getExpectedModelFilename(model.downloadUrl);
    if (!model.downloadUrl || !expectedFilename) {
      this.patchDownloadState(modelId, {
        modelId,
        mode: 'upload',
        status: 'error',
        loadedBytes: 0,
        totalBytes: file.size,
        percentage: 0,
        indeterminate: false,
        errorMessage: 'Model cache key or expected filename is missing.',
      });
      return;
    }

    if (file.name !== expectedFilename) {
      this.patchDownloadState(modelId, {
        modelId,
        mode: 'upload',
        status: 'error',
        loadedBytes: 0,
        totalBytes: file.size,
        percentage: 0,
        indeterminate: false,
        errorMessage: `Invalid filename. Expected "${expectedFilename}", got "${file.name}".`,
      });
      return;
    }

    if (file.size <= 0) {
      this.patchDownloadState(modelId, {
        modelId,
        mode: 'upload',
        status: 'error',
        loadedBytes: 0,
        totalBytes: 0,
        percentage: 0,
        indeterminate: false,
        errorMessage: 'The selected file is empty (0 bytes). Download the full .litertlm bundle and try again.',
      });
      return;
    }

    try {
      const header = (await file.slice(0, 128).text()).trimStart().toLowerCase();
      if (header.startsWith('version https://git-lfs.github.com/spec/v1')) {
        this.patchDownloadState(modelId, {
          modelId,
          mode: 'upload',
          status: 'error',
          loadedBytes: 0,
          totalBytes: file.size,
          percentage: 0,
          indeterminate: false,
          errorMessage:
            'The selected file is a Git LFS pointer, not the model weights. Download the full .litertlm file from Hugging Face.',
        });
        return;
      }
      if (header.startsWith('<!doctype html') || header.startsWith('<html')) {
        this.patchDownloadState(modelId, {
          modelId,
          mode: 'upload',
          status: 'error',
          loadedBytes: 0,
          totalBytes: file.size,
          percentage: 0,
          indeterminate: false,
          errorMessage:
            'The selected file appears to be an HTML page instead of a .litertlm binary. Ensure you downloaded the raw model file (you may need to sign in on Hugging Face).',
        });
        return;
      }
    } catch (error) {
      this.patchDownloadState(modelId, {
        modelId,
        mode: 'upload',
        status: 'error',
        loadedBytes: 0,
        totalBytes: file.size,
        percentage: 0,
        indeterminate: false,
        errorMessage: this.formatUploadError(error),
      });
      return;
    }

    const availableStorageBytes = this.systemProfile().availableStorageBytes;
    if (availableStorageBytes !== null && file.size > availableStorageBytes) {
      this.patchDownloadState(modelId, {
        modelId,
        mode: 'upload',
        status: 'error',
        loadedBytes: 0,
        totalBytes: file.size,
        percentage: 0,
        indeterminate: false,
        errorMessage: 'Insufficient browser storage quota for the selected model file.',
      });
      return;
    }

    const canStream =
      typeof file.stream === 'function' && typeof globalThis.TransformStream !== 'undefined';

    const controller = new AbortController();
    this.abortControllers.set(modelId, controller);
    this.patchDownloadState(modelId, {
      modelId,
      mode: 'upload',
      status: 'downloading',
      loadedBytes: 0,
      totalBytes: file.size,
      percentage: 0,
      indeterminate: !canStream,
      startedAt: Date.now(),
    });

    try {
      const headers = new Headers({
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(file.size),
      });

      let response: Response;
      if (canStream) {
        let loadedBytes = 0;
        const progressStream = new TransformStream<Uint8Array, Uint8Array>({
          transform: (chunk, streamController) => {
            if (controller.signal.aborted) {
              streamController.error(new DOMException('Upload cancelled.', 'AbortError'));
              return;
            }
            loadedBytes += chunk.byteLength;
            this.updateProgress(modelId, loadedBytes, file.size, 'upload');
            streamController.enqueue(chunk);
          },
        });
        const trackedStream = file.stream().pipeThrough(progressStream, {
          signal: controller.signal,
        });
        response = new Response(trackedStream, { status: 200, headers });
      } else {
        response = new Response(file, { status: 200, headers });
      }

      if (controller.signal.aborted) {
        throw new DOMException('Upload cancelled.', 'AbortError');
      }

      const cache = await globalThis.caches.open(MODEL_CACHE_NAME);
      await cache.put(model.downloadUrl, response);

      if (controller.signal.aborted) {
        await cache.delete(model.downloadUrl).catch(() => {});
        throw new DOMException('Upload cancelled.', 'AbortError');
      }

      this.cachedBytesMap.update((prev) => ({ ...prev, [modelId]: file.size }));
      this.statuses.update((prev) => ({ ...prev, [modelId]: 'available' }));
      this.patchDownloadState(modelId, {
        modelId,
        mode: 'upload',
        status: 'completed',
        loadedBytes: file.size,
        totalBytes: file.size,
        percentage: 100,
        indeterminate: false,
      });
    } catch (error) {
      await this.deletePartialCacheEntry(model.downloadUrl);
      if (this.isAbortError(error) || controller.signal.aborted) {
        this.patchDownloadState(modelId, {
          modelId,
          mode: 'upload',
          status: 'cancelled',
          loadedBytes: 0,
          totalBytes: file.size,
          percentage: 0,
          indeterminate: false,
        });
      } else {
        this.patchDownloadState(modelId, {
          modelId,
          mode: 'upload',
          status: 'error',
          loadedBytes: 0,
          totalBytes: file.size,
          percentage: 0,
          indeterminate: false,
          errorMessage: this.formatUploadError(error),
        });
      }
    } finally {
      this.abortControllers.delete(modelId);
    }
  }

  private async deletePartialCacheEntry(downloadUrl: string): Promise<void> {
    if (!this.isBrowser || !('caches' in globalThis)) return;
    try {
      const cache = await globalThis.caches.open(MODEL_CACHE_NAME);
      await cache.delete(downloadUrl);
    } catch {
      // Ignore cleanup failures
    }
  }

  async downloadModel(modelId: string): Promise<void> {
    if (this.abortControllers.has(modelId)) {
      return;
    }

    const model = this.catalog().find((m) => m.id === modelId);
    if (!model) return;

    const ability = this.canDownload(model, this.systemProfile(), this.statuses()[modelId]);
    if (!ability.allowed) {
      this.patchDownloadState(modelId, {
        modelId,
        status: 'error',
        loadedBytes: 0,
        totalBytes: model.estimatedSizeBytes,
        percentage: 0,
        indeterminate: false,
        errorMessage: ability.reasons[0] ?? 'Download is not possible on this device.',
      });
      return;
    }

    const isBackgroundDownloading =
      model.sourceType === 'built-in' && this.statuses()[modelId] === 'downloading';

    const controller = new AbortController();
    this.abortControllers.set(modelId, controller);
    this.patchDownloadState(modelId, {
      modelId,
      mode: 'download',
      status: 'downloading',
      loadedBytes: 0,
      totalBytes: model.estimatedSizeBytes,
      percentage: 0,
      indeterminate: isBackgroundDownloading,
      isBackgroundSync: isBackgroundDownloading,
      startedAt: Date.now(),
    });

    try {
      if (model.sourceType === 'built-in') {
        await this.downloadBuiltInModel(model, controller.signal);
      } else {
        await this.cacheModel(model, controller.signal);
      }

      this.statuses.update((prev) => ({ ...prev, [modelId]: 'available' }));
      this.patchDownloadState(modelId, {
        modelId,
        mode: 'download',
        status: 'completed',
        loadedBytes: model.estimatedSizeBytes,
        totalBytes: model.estimatedSizeBytes,
        percentage: 100,
        indeterminate: false,
      });
    } catch (error) {
      if (this.isAbortError(error) || controller.signal.aborted) {
        this.patchDownloadState(modelId, {
          modelId,
          mode: 'download',
          status: 'cancelled',
          loadedBytes: 0,
          totalBytes: model.estimatedSizeBytes,
          percentage: 0,
          indeterminate: false,
        });
      } else {
        this.patchDownloadState(modelId, {
          modelId,
          mode: 'download',
          status: 'error',
          loadedBytes: 0,
          totalBytes: model.estimatedSizeBytes,
          percentage: 0,
          indeterminate: false,
          errorMessage: this.formatDownloadError(error),
        });
      }
    } finally {
      this.abortControllers.delete(modelId);
    }
  }

  cancelDownload(modelId: string): void {
    const controller = this.abortControllers.get(modelId);
    if (controller) {
      controller.abort();
    }
    const model = this.catalog().find((m) => m.id === modelId);
    if (model?.sourceType === 'built-in') {
      void this.refreshStatus();
    }
  }

  private syncBackgroundBuiltInDownloads(nextStatuses: Record<string, ModelAvailabilityStatus>): void {
    const activeBuiltIn = this.builtInModels();
    const downloads = this.downloadsMap();
    for (const model of activeBuiltIn) {
      if (
        nextStatuses[model.id] === 'downloading' &&
        !this.abortControllers.has(model.id) &&
        downloads[model.id]?.status !== 'cancelled'
      ) {
        void this.downloadModel(model.id);
      }
    }
  }

  async cacheModel(model: ManagedModelDefinition, signal?: AbortSignal): Promise<void> {
    if (!this.isBrowser || !('caches' in globalThis)) {
      throw new Error('Cache API is unavailable in this environment.');
    }
    if (!model.downloadUrl) {
      throw new Error('Model download URL is missing.');
    }

    const mirrorBaseUrl = this.settings.hfMirrorUrl().trim();
    const fetchUrl = resolveModelFetchUrl(model.downloadUrl, mirrorBaseUrl);
    if (!isAllowedModelDownloadUrl(fetchUrl)) {
      throw new Error(
        'Model download URL must use HTTPS or a local loopback address (http://127.0.0.1 or http://localhost).',
      );
    }

    const token = this.settings.hfToken().trim();
    const headers: Record<string, string> = {};
    const isHfOrMirror =
      model.downloadUrl.startsWith(`${HUGGINGFACE_ORIGIN}/`) &&
      (fetchUrl.startsWith(`${HUGGINGFACE_ORIGIN}/`) || mirrorBaseUrl.length > 0);
    if (token && isHfOrMirror) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    let response: Response;
    try {
      response = await globalThis.fetch(fetchUrl, {
        signal,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      });
    } catch (error) {
      if (mirrorBaseUrl.length > 0 && error instanceof TypeError) {
        throw new Error(
          `Failed to reach Hugging Face mirror (${fetchUrl}). Verify the server is running and CORS headers are enabled.`,
          { cause: error },
        );
      }
      throw error;
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          `Hugging Face authentication required or token invalid (HTTP ${response.status}). Configure HF_TOKEN in Settings.`,
        );
      }
      throw new Error(`Download failed with HTTP ${response.status}.`);
    }

    const headerTotal = Number(response.headers.get('Content-Length') ?? '0');
    const totalBytes = Number.isFinite(headerTotal) && headerTotal > 0
      ? headerTotal
      : model.estimatedSizeBytes;

    let cachedResponse: Response;
    let totalLoaded = 0;

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(new Uint8Array(value));
          totalLoaded += value.byteLength;
          this.updateProgress(model.id, totalLoaded, headerTotal > 0 ? headerTotal : totalBytes);
        }
      }

      const blob = new Blob(chunks, {
        type: response.headers.get('Content-Type') ?? 'application/octet-stream',
      });
      totalLoaded = blob.size || totalLoaded;
      cachedResponse = new Response(blob, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    } else {
      const buffer = await response.arrayBuffer();
      totalLoaded = buffer.byteLength;
      this.updateProgress(model.id, totalLoaded, totalBytes);
      cachedResponse = new Response(buffer, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }

    const cache = await globalThis.caches.open(MODEL_CACHE_NAME);
    await cache.put(model.downloadUrl, cachedResponse);
    this.cachedBytesMap.update((prev) => ({ ...prev, [model.id]: totalLoaded }));
  }

  async getCachedModels(): Promise<readonly string[]> {
    if (!this.isBrowser || !('caches' in globalThis)) {
      return [];
    }
    const cache = await globalThis.caches.open(MODEL_CACHE_NAME);
    const keys = await cache.keys();
    return keys.map((req) => req.url);
  }

  async deleteModel(modelId: string): Promise<void> {
    const model = this.catalog().find((m) => m.id === modelId);
    if (!model) return;

    if (model.sourceType === 'cache-api') {
      if (this.isBrowser && 'caches' in globalThis && model.downloadUrl) {
        const cache = await globalThis.caches.open(MODEL_CACHE_NAME);
        await cache.delete(model.downloadUrl);
      }
      this.cachedBytesMap.update((prev) => {
        const next = { ...prev };
        delete next[modelId];
        return next;
      });
      this.statuses.update((prev) => ({ ...prev, [modelId]: 'downloadable' }));
      this.patchDownloadState(modelId, INITIAL_DOWNLOAD_STATE(modelId));
      return;
    }

    const session = this.activeSessions.get(modelId);
    if (session) {
      session.destroy?.();
      this.activeSessions.delete(modelId);
    }
    this.patchDownloadState(modelId, INITIAL_DOWNLOAD_STATE(modelId));
    await this.refreshStatus();
  }

  private async downloadBuiltInModel(
    model: ManagedModelDefinition,
    signal: AbortSignal,
  ): Promise<void> {
    const attachMonitor = (monitor: LanguageModelMonitor) => {
      monitor.addEventListener('downloadprogress', (event: DownloadProgressEventLike) => {
        const rawLoaded = event.loaded ?? 0;
        const rawTotal = event.total && event.total > 0 ? event.total : 0;

        // Chrome Built-in AI reports downloadprogress as normalized 0..1 when total === 1.
        if (rawTotal === 1 && rawLoaded >= 0 && rawLoaded <= 1) {
          const estimatedTotal =
            this.settings.experimentalGemma4BuiltIn() && model.id === 'gemini-nano-prompt'
              ? 2 * 1024 ** 3
              : model.estimatedSizeBytes;
          this.updateProgress(model.id, Math.round(rawLoaded * estimatedTotal), estimatedTotal);
          return;
        }

        this.updateProgress(model.id, rawLoaded, rawTotal);
      });
    };

    if (model.apiKind === 'summarizer') {
      const api = this.getSummarizerApi();
      if (!api) {
        throw new Error('Chrome Summarizer API is not supported.');
      }
      const session = await api.create({ signal, monitor: attachMonitor });
      this.activeSessions.set(model.id, session);
      return;
    }

    if (model.apiKind === 'translator') {
      const api = this.getTranslatorApi();
      if (!api) {
        throw new Error('Chrome Translate API is not supported.');
      }
      const session = await api.create({
        sourceLanguage: 'en',
        targetLanguage: 'es',
        signal,
        monitor: attachMonitor,
      });
      this.activeSessions.set(model.id, session);
      return;
    }

    const api = this.getLanguageModelApi();
    if (!api) {
      throw new Error('Chrome Prompt API (LanguageModel) is not enabled.');
    }
    const baseOptions = {
      expectedInputs: [{ type: 'text', languages: ['en'] }] as const,
      expectedOutputs: [{ type: 'text', languages: ['en'] }] as const,
      signal,
      monitor: attachMonitor,
    };
    let session: LanguageModelSessionLike;
    if (this.settings.experimentalGemma4BuiltIn()) {
      try {
        session = await api.create({
          ...baseOptions,
          samplingMode: 'most-predictable',
        });
      } catch (err) {
        if (
          err instanceof TypeError ||
          (err instanceof DOMException && err.name === 'NotSupportedError')
        ) {
          session = await api.create(baseOptions);
        } else {
          throw err;
        }
      }
    } else {
      session = await api.create(baseOptions);
    }
    this.activeSessions.set(model.id, session);
  }

  private updateProgress(
    modelId: string,
    loaded: number,
    total: number,
    mode?: ModelDownloadState['mode'],
  ): void {
    const indeterminate = total <= 0;
    const percentage = indeterminate ? 0 : Math.min(100, Math.round((loaded / total) * 100));
    const current = this.downloadsMap()[modelId];
    const isBackgroundSync = current?.isBackgroundSync;
    this.patchDownloadState(modelId, {
      modelId,
      mode: mode ?? current?.mode,
      status: 'downloading',
      loadedBytes: loaded,
      totalBytes: total,
      percentage,
      indeterminate,
      isBackgroundSync,
    });
  }

  private patchDownloadState(modelId: string, state: ModelDownloadState): void {
    this.downloadsMap.update((prev) => ({ ...prev, [modelId]: state }));
  }

  private recommendBestModel(
    signals: {
      promptApiStatus: ModelAvailabilityStatus;
      webGpuAvailable: boolean;
      deviceMemoryGb: number | null;
      availableStorageBytes: number | null;
      hardwareProfile?: SystemCapabilityProfile['hardwareProfile'];
    },
    statuses: Record<string, ModelAvailabilityStatus>,
  ): { modelId: string | null; reason: string } {
    if (
      signals.promptApiStatus === 'available' ||
      signals.promptApiStatus === 'downloadable' ||
      signals.promptApiStatus === 'downloading'
    ) {
      return {
        modelId: 'gemini-nano-prompt',
        reason: this.settings.experimentalGemma4BuiltIn()
          ? 'Chrome Built-in AI (Gemma 4 Experimental) is supported by your browser and hardware with zero app-cache overhead.'
          : 'Chrome Built-in AI (Gemini Nano) is supported by your browser and hardware with zero app-cache overhead.',
      };
    }

    const llmCandidates = this.catalog().filter((m) => m.category === 'llm');
    if (signals.hardwareProfile) {
      for (const candidate of llmCandidates) {
        if (statuses[candidate.id] === 'unavailable') continue;
        const diag = evaluateModelCompatibility(candidate, signals.hardwareProfile);
        if (diag.status === 'optimal' || diag.status === 'supported') {
          return {
            modelId: candidate.id,
            reason: `Built-in AI is unavailable; ${candidate.name} is ${diag.status} on ${diag.recommendedAccelerator.toUpperCase()} (~${diag.estimatedMemoryMB} MB est. memory).`,
          };
        }
      }
    }

    const hasRam4 = signals.deviceMemoryGb === null || signals.deviceMemoryGb >= 4;
    const hasRam8 = signals.deviceMemoryGb === null || signals.deviceMemoryGb >= 8;
    const hasStorage45 =
      signals.availableStorageBytes === null || signals.availableStorageBytes > 4_500_000_000 * 1.2;
    const hasStorage25 =
      signals.availableStorageBytes === null || signals.availableStorageBytes > 2_500_000_000 * 1.2;

    if (
      signals.webGpuAvailable &&
      hasRam8 &&
      hasStorage45 &&
      statuses['litert-gemma-4-e4b-it'] !== 'unavailable'
    ) {
      return {
        modelId: 'litert-gemma-4-e4b-it',
        reason:
          'Built-in AI is unavailable; use the LiteRT-LM Web LLM approach — Gemma 4 E4B Instruct runs with WebGPU acceleration and 8+ GB RAM.',
      };
    }

    if (
      signals.webGpuAvailable &&
      hasRam4 &&
      hasStorage25 &&
      statuses['litert-gemma-4-e2b-it'] !== 'unavailable'
    ) {
      return {
        modelId: 'litert-gemma-4-e2b-it',
        reason:
          'Built-in AI is unavailable; use the LiteRT-LM Web LLM approach — Gemma 4 E2B Instruct balances WebGPU speed and memory usage.',
      };
    }

    return {
      modelId: 'litert-embeddinggemma-2-740m',
      reason:
        'Built-in AI is unavailable; use the LiteRT-LM Web LLM approach — EmbeddingGemma 2 740M runs reliably without WebGPU or high memory.',
    };
  }

  private async probeBuiltInAvailability(
    kind: 'language-model' | 'summarizer' | 'translator',
  ): Promise<ModelAvailabilityStatus> {
    try {
      if (kind === 'summarizer') {
        const api = this.getSummarizerApi();
        if (!api) return 'unavailable';
        return await api.availability();
      }
      if (kind === 'translator') {
        const api = this.getTranslatorApi();
        if (!api) return 'unavailable';
        return await api.availability({ sourceLanguage: 'en', targetLanguage: 'es' });
      }
      const api = this.getLanguageModelApi();
      if (!api) return 'unavailable';
      return await api.availability({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      });
    } catch {
      return 'unavailable';
    }
  }

  private async probeCacheEntries(): Promise<Record<string, number>> {
    const result: Record<string, number> = {};
    if (!('caches' in globalThis)) return result;

    try {
      const cache = await globalThis.caches.open(MODEL_CACHE_NAME);
      for (const model of this.catalog()) {
        if (model.sourceType !== 'cache-api' || !model.downloadUrl) continue;
        const match = await cache.match(model.downloadUrl);
        if (match) {
          const headerLen = Number(match.headers.get('Content-Length') ?? '0');
          if (Number.isFinite(headerLen) && headerLen > 0) {
            result[model.id] = headerLen;
          } else {
            const blob = await match.clone().blob();
            result[model.id] = blob.size;
          }
        }
      }
    } catch {
      return result;
    }
    return result;
  }

  private getLanguageModelApi(): LanguageModelApiLike | null {
    const g = globalThis as unknown as {
      LanguageModel?: LanguageModelApiLike;
      ai?: { languageModel?: LanguageModelApiLike };
    };
    return g.LanguageModel ?? g.ai?.languageModel ?? null;
  }

  private getSummarizerApi(): SummarizerApiLike | null {
    const g = globalThis as unknown as {
      Summarizer?: SummarizerApiLike;
      ai?: { summarizer?: SummarizerApiLike };
    };
    return g.Summarizer ?? g.ai?.summarizer ?? null;
  }

  private getTranslatorApi(): TranslatorApiLike | null {
    const g = globalThis as unknown as {
      Translator?: TranslatorApiLike;
      ai?: { translator?: TranslatorApiLike };
    };
    return g.Translator ?? g.ai?.translator ?? null;
  }

  private isModelSupported(
    model: ManagedModelDefinition,
    profile: SystemCapabilityProfile,
  ): boolean {
    if (!profile.isBrowser) return false;
    if (model.sourceType === 'cache-api') {
      return 'caches' in globalThis;
    }
    if (model.apiKind === 'language-model') return profile.promptApiSupported;
    if (model.apiKind === 'summarizer') return profile.summarizerSupported;
    if (model.apiKind === 'translator') return profile.translatorSupported;
    return false;
  }

  private isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
  }

  private formatDownloadError(error: unknown): string {
    if (error instanceof Error) {
      if (error.name === 'NotAllowedError') {
        return 'Download requires a direct user click (browser user-gesture requirement).';
      }
      if (error.name === 'QuotaExceededError') {
        return 'Browser storage quota exceeded while caching the model.';
      }
      return error.message || 'Model download failed.';
    }
    return 'Model download failed.';
  }

  private formatUploadError(error: unknown): string {
    if (error instanceof Error) {
      if (error.name === 'QuotaExceededError') {
        return 'Browser storage quota exceeded while caching the uploaded model.';
      }
      if (error.name === 'NotReadableError') {
        return 'Could not read the selected file. Check file permissions and ensure the file has not been moved or deleted.';
      }
      return error.message || 'Failed to upload the local model file.';
    }
    return 'Failed to upload the local model file.';
  }
}
