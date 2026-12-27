import { TestBed } from '@angular/core/testing';
import { MODEL_CACHE_NAME } from './model-catalog';
import { getExpectedModelFilename, ModelManagementService } from './model-management.service';
import { SettingsService } from './settings.service';
import type {
  DownloadProgressEventLike,
  LanguageModelApiLike,
  LanguageModelMonitor,
  LanguageModelSessionLike,
  TranslatorApiLike,
} from './model-management.types';

function createMockCaches() {
  const store = new Map<string, Response>();
  const cacheObj = {
    match: vi.fn(async (url: string) => store.get(url)),
    put: vi.fn(async (url: string, res: Response) => {
      store.set(url, res);
    }),
    delete: vi.fn(async (url: string) => store.delete(url)),
    keys: vi.fn(async () => Array.from(store.keys()).map((url) => ({ url }) as Request)),
  };
  const cachesMock = {
    open: vi.fn(async (name: string) => {
      expect(name).toBe(MODEL_CACHE_NAME);
      return cacheObj;
    }),
  };
  return { store, cacheObj, cachesMock };
}

describe('ModelManagementService', () => {
  const originalLanguageModel = (globalThis as Record<string, unknown>)['LanguageModel'];
  const originalCaches = (globalThis as Record<string, unknown>)['caches'];
  const originalFetch = globalThis.fetch;
  const originalStorageDescriptor = Object.getOwnPropertyDescriptor(navigator, 'storage');

  function mockStorageEstimate(quota: number, usage = 0) {
    Object.defineProperty(navigator, 'storage', {
      value: { estimate: vi.fn(async () => ({ quota, usage })) },
      configurable: true,
    });
  }

  beforeEach(() => {
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    if (originalStorageDescriptor) {
      Object.defineProperty(navigator, 'storage', originalStorageDescriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>)['storage'];
    }
    if (originalLanguageModel === undefined) {
      delete (globalThis as Record<string, unknown>)['LanguageModel'];
    } else {
      (globalThis as Record<string, unknown>)['LanguageModel'] = originalLanguageModel;
    }

    if (originalCaches === undefined) {
      delete (globalThis as Record<string, unknown>)['caches'];
    } else {
      (globalThis as Record<string, unknown>)['caches'] = originalCaches;
    }

    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('reports Prompt API unavailable when LanguageModel is absent', async () => {
    delete (globalThis as Record<string, unknown>)['LanguageModel'];
    const { cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    const profile = service.systemProfile();
    expect(profile.promptApiSupported).toBe(false);
    expect(profile.promptApiStatus).toBe('unavailable');
  });

  it('recommends Gemini Nano (Prompt API) when LanguageModel is downloadable or available', async () => {
    const mockLm: LanguageModelApiLike = {
      availability: vi.fn(async () => 'downloadable' as const),
      create: vi.fn(async () => ({ destroy: vi.fn() })),
    };
    (globalThis as Record<string, unknown>)['LanguageModel'] = mockLm;
    const { cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    expect(service.systemProfile().promptApiSupported).toBe(true);
    expect(service.systemProfile().recommendedModelId).toBe('gemini-nano-prompt');
    const promptModel = service.models().find((m) => m.id === 'gemini-nano-prompt');
    expect(promptModel?.isRecommended).toBe(true);
    expect(promptModel?.status).toBe('downloadable');
  });

  it('blocks download when storage quota is insufficient', async () => {
    const mockLm: LanguageModelApiLike = {
      availability: vi.fn(async () => 'downloadable' as const),
      create: vi.fn(async () => ({})),
    };
    (globalThis as Record<string, unknown>)['LanguageModel'] = mockLm;
    mockStorageEstimate(10_000_000, 5_000_000);

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    const promptModel = service.models().find((m) => m.id === 'gemini-nano-prompt')!;
    expect(promptModel.downloadAbility.allowed).toBe(false);
    expect(promptModel.downloadAbility.reasons).toContain(
      'Insufficient browser storage quota for this model.',
    );
  });

  it('tracks downloadprogress and registers/unregisters beforeunload during Built-in AI download', async () => {
    const addListenerSpy = vi.spyOn(globalThis, 'addEventListener');
    const removeListenerSpy = vi.spyOn(globalThis, 'removeEventListener');

    let resolveCreate!: (val: LanguageModelSessionLike) => void;
    const mockLm: LanguageModelApiLike = {
      availability: vi.fn(async () => 'downloadable' as const),
      create: vi.fn(
        (opts) =>
          new Promise<LanguageModelSessionLike>((resolve) => {
            resolveCreate = resolve;
            const monitor: LanguageModelMonitor = {
              addEventListener: (_type, cb) => {
                cb({ loaded: 500, total: 1000 } as DownloadProgressEventLike);
              },
            };
            opts?.monitor?.(monitor);
          }),
      ),
    };
    (globalThis as Record<string, unknown>)['LanguageModel'] = mockLm;
    mockStorageEstimate(10_000_000_000, 0);

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    const downloadPromise = service.downloadModel('gemini-nano-prompt');
    TestBed.flushEffects();

    expect(service.hasActiveDownloads()).toBe(true);
    expect(addListenerSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));

    const inFlight = service.models().find((m) => m.id === 'gemini-nano-prompt');
    expect(inFlight?.downloadState.status).toBe('downloading');
    expect(inFlight?.downloadState.percentage).toBe(50);

    // Duplicate click while in flight should not call create() a second time
    await service.downloadModel('gemini-nano-prompt');
    expect(mockLm.create).toHaveBeenCalledTimes(1);

    resolveCreate({ destroy: vi.fn() });
    await downloadPromise;
    TestBed.flushEffects();

    expect(service.hasActiveDownloads()).toBe(false);
    expect(removeListenerSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));
    expect(service.models().find((m) => m.id === 'gemini-nano-prompt')?.status).toBe('available');
  });

  it('cancels an active download via AbortController', async () => {
    const mockLm: LanguageModelApiLike = {
      availability: vi.fn(async () => 'downloadable' as const),
      create: vi.fn(
        (opts) =>
          new Promise<LanguageModelSessionLike>((_resolve, reject) => {
            opts?.signal?.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      ),
    };
    (globalThis as Record<string, unknown>)['LanguageModel'] = mockLm;
    mockStorageEstimate(10_000_000_000, 0);

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    const downloadPromise = service.downloadModel('gemini-nano-prompt');
    service.cancelDownload('gemini-nano-prompt');
    await downloadPromise;

    const model = service.models().find((m) => m.id === 'gemini-nano-prompt');
    expect(model?.downloadState.status).toBe('cancelled');
    expect(service.hasActiveDownloads()).toBe(false);
  });

  it('caches, lists, and deletes Cache API models using HF_TOKEN when configured', async () => {
    const { store, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;
    mockStorageEstimate(10_000_000_000, 0);

    const settings = TestBed.inject(SettingsService);
    await settings.saveHfToken('hf_test_secret_123');

    const payload = new Uint8Array([1, 2, 3, 4]);
    const fetchSpy = vi.fn(async () => {
      return new Response(payload, {
        status: 200,
        headers: { 'Content-Length': String(payload.byteLength) },
      });
    });
    globalThis.fetch = fetchSpy;

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    await service.downloadModel('litert-embeddinggemma-2-740m');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm'),
      expect.objectContaining({
        headers: { Authorization: 'Bearer hf_test_secret_123' },
      }),
    );
    expect(store.size).toBe(1);
    expect(await service.getCachedModels()).toHaveLength(1);
    expect(service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m')?.status).toBe(
      'available',
    );
    expect(service.hasActiveModels()).toBe(true);

    await service.deleteModel('litert-embeddinggemma-2-740m');
    expect(store.size).toBe(0);
    expect(service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m')?.status).toBe(
      'downloadable',
    );
    expect(service.hasActiveModels()).toBe(false);
  });

  it('exposes Built-In (including Translate API) and Web LLM model groups with support flags', async () => {
    const mockTranslator: TranslatorApiLike = {
      availability: vi.fn(async () => 'downloadable' as const),
      create: vi.fn(async () => ({ destroy: vi.fn() })),
    };
    (globalThis as Record<string, unknown>)['Translator'] = mockTranslator;

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    expect(service.builtInModels().map((m) => m.id)).toEqual([
      'gemini-nano-prompt',
      'gemini-nano-summarizer',
      'gemini-nano-translator',
    ]);
    expect(service.webLlmModels().map((m) => m.huggingfaceRepo)).toEqual([
      'litert-community/gemma-4-E4B-it-litert-lm',
      'litert-community/gemma-4-E2B-it-litert-lm',
    ]);
    expect(service.embeddingModels().map((m) => m.huggingfaceRepo)).toEqual([
      'litert-community/embeddinggemma-2-740m-litert-lm',
    ]);
    expect(service.systemProfile().translatorSupported).toBe(true);
    expect(service.systemProfile().builtInAiSupported).toBe(true);

    delete (globalThis as Record<string, unknown>)['Translator'];
  });

  it('shows a single Built-in AI entry and passes samplingMode when Experimental Gemma 4 is enabled', async () => {
    const createMock = vi.fn(async () => ({ destroy: vi.fn() }));
    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn(async () => 'downloadable' as const),
      create: createMock,
    };

    const settings = TestBed.inject(SettingsService);
    await settings.setExperimentalGemma4BuiltIn(true);

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    expect(service.builtInModels().map((m) => m.id)).toEqual(['gemini-nano-prompt']);
    expect(service.builtInModels()[0].estimatedSizeBytes).toBe(2 * 1024 ** 3);
    expect(service.systemProfile().recommendationReason).toContain('Gemma 4 Experimental');

    await service.downloadModel('gemini-nano-prompt');
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        samplingMode: 'most-predictable',
      }),
    );
  });

  it('recommends LiteRT-LM Web LLM approach when Built-in AI is unavailable', async () => {
    delete (globalThis as Record<string, unknown>)['LanguageModel'];
    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    expect(service.systemProfile().builtInAiSupported).toBe(false);
    expect(service.systemProfile().recommendationReason).toContain('LiteRT-LM Web LLM');
  });

  it('syncs with Chrome background download after cancel and on refreshStatus', async () => {
    let availabilityState: 'downloadable' | 'downloading' | 'available' = 'downloadable';
    let progressCb: ((e: DownloadProgressEventLike) => void) | undefined;
    let resolveSecondCreate!: (s: LanguageModelSessionLike) => void;

    const createMock = vi
      .fn()
      .mockImplementationOnce((opts?: { signal?: AbortSignal }) => {
        availabilityState = 'downloading';
        return new Promise<LanguageModelSessionLike>((_resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      })
      .mockImplementationOnce((opts?: { monitor?: (m: LanguageModelMonitor) => void }) => {
        opts?.monitor?.({
          addEventListener: (_type, cb) => {
            progressCb = cb;
          },
        });
        return new Promise<LanguageModelSessionLike>((resolve) => {
          resolveSecondCreate = resolve;
        });
      });

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn(async () => availabilityState),
      create: createMock,
    };

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    const firstDownload = service.downloadModel('gemini-nano-prompt');
    service.cancelDownload('gemini-nano-prompt');
    await firstDownload;
    await service.refreshStatus();

    // Broker is still downloading in the background while local state is cancelled
    expect(service.models().find((m) => m.id === 'gemini-nano-prompt')?.status).toBe('downloading');
    expect(service.models().find((m) => m.id === 'gemini-nano-prompt')?.downloadState.status).toBe(
      'cancelled',
    );
    expect(createMock).toHaveBeenCalledTimes(1);

    // Re-triggering download syncs with the background download
    const syncedDownload = service.downloadModel('gemini-nano-prompt');
    const syncedModel = service.models().find((m) => m.id === 'gemini-nano-prompt');
    expect(syncedModel?.downloadState.status).toBe('downloading');
    expect(syncedModel?.downloadState.isBackgroundSync).toBe(true);

    expect(progressCb).toBeDefined();
    progressCb!({ loaded: 0.5, total: 1 } as DownloadProgressEventLike);
    const midModel = service.models().find((m) => m.id === 'gemini-nano-prompt');
    expect(midModel?.downloadState.isBackgroundSync).toBe(true);
    expect(midModel?.downloadState.percentage).toBe(50);
    expect(midModel?.downloadState.totalBytes).toBe(1_700_000_000);

    availabilityState = 'available';
    resolveSecondCreate({ destroy: vi.fn() });
    await syncedDownload;

    expect(service.models().find((m) => m.id === 'gemini-nano-prompt')?.status).toBe('available');
  });

  it('fetches from local Hugging Face mirror URL while keeping canonical Cache API key', async () => {
    const { store, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;
    mockStorageEstimate(10_000_000_000, 0);

    const settings = TestBed.inject(SettingsService);
    await settings.saveHfMirrorUrl('http://127.0.0.1:8080/');

    const payload = new Uint8Array([5, 6, 7, 8]);
    const fetchSpy = vi.fn(async () => {
      return new Response(payload, {
        status: 200,
        headers: { 'Content-Length': String(payload.byteLength) },
      });
    });
    globalThis.fetch = fetchSpy;

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    await service.downloadModel('litert-embeddinggemma-2-740m');
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:8080/litert-community/embeddinggemma-2-740m-litert-lm/resolve/main/embeddinggemma-2-740m.litertlm',
      expect.any(Object),
    );
    expect(
      store.has(
        'https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm/resolve/main/embeddinggemma-2-740m.litertlm',
      ),
    ).toBe(true);
    expect(service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m')?.status).toBe(
      'available',
    );
  });

  it('extracts expected model filename from download URL', () => {
    expect(
      getExpectedModelFilename(
        'https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it.litertlm',
      ),
    ).toBe('gemma-4-E4B-it.litertlm');
    expect(getExpectedModelFilename(undefined)).toBeNull();
    expect(getExpectedModelFilename('')).toBeNull();
  });

  it('uploads a valid local .litertlm file to Cache API offline and without HF_TOKEN', async () => {
    const { store, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;
    mockStorageEstimate(10_000_000_000, 0);
    const originalOnLine = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });

    try {
      const service = TestBed.inject(ModelManagementService);
      await service.refreshStatus();

      const bytes = new Uint8Array([0x4c, 0x49, 0x54, 0x45, 0x52, 0x54, 0x01, 0x02]);
      const file = new File([bytes], 'embeddinggemma-2-740m.litertlm', {
        type: 'application/octet-stream',
      });

      await service.uploadLocalModel('litert-embeddinggemma-2-740m', file);

      const url =
        'https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm/resolve/main/embeddinggemma-2-740m.litertlm';
      expect(store.has(url)).toBe(true);
      expect(store.get(url)?.headers.get('Content-Length')).toBe(String(bytes.byteLength));

      const model = service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m');
      expect(model?.status).toBe('available');
      expect(model?.cachedBytes).toBe(bytes.byteLength);
      expect(model?.downloadState.mode).toBe('upload');
      expect(model?.downloadState.status).toBe('completed');
      expect(service.hasActiveModels()).toBe(true);
    } finally {
      if (originalOnLine) {
        Object.defineProperty(navigator, 'onLine', originalOnLine);
      }
    }
  });

  it('rejects mismatched filename (including case mismatch) with clear error', async () => {
    const { store, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;
    mockStorageEstimate(10_000_000_000, 0);

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    const wrongFile = new File([new Uint8Array([1, 2, 3])], 'EmbeddingGemma-2-740M.litertlm');
    await service.uploadLocalModel('litert-embeddinggemma-2-740m', wrongFile);

    expect(store.size).toBe(0);
    const model = service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m');
    expect(model?.status).toBe('downloadable');
    expect(model?.downloadState.status).toBe('error');
    expect(model?.downloadState.mode).toBe('upload');
    expect(model?.downloadState.errorMessage).toContain('embeddinggemma-2-740m.litertlm');
    expect(model?.downloadState.errorMessage).toContain('EmbeddingGemma-2-740M.litertlm');
  });

  it('rejects empty, Git LFS pointer, and HTML files during local upload', async () => {
    const { store, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;
    mockStorageEstimate(10_000_000_000, 0);

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    const emptyFile = new File([], 'embeddinggemma-2-740m.litertlm');
    await service.uploadLocalModel('litert-embeddinggemma-2-740m', emptyFile);
    expect(
      service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m')?.downloadState
        .errorMessage,
    ).toContain('empty');

    const lfsFile = new File(
      ['version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 123\n'],
      'embeddinggemma-2-740m.litertlm',
    );
    await service.uploadLocalModel('litert-embeddinggemma-2-740m', lfsFile);
    expect(
      service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m')?.downloadState
        .errorMessage,
    ).toContain('Git LFS');

    const htmlFile = new File(
      ['<!DOCTYPE html><html><body>Login required</body></html>'],
      'embeddinggemma-2-740m.litertlm',
    );
    await service.uploadLocalModel('litert-embeddinggemma-2-740m', htmlFile);
    expect(
      service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m')?.downloadState
        .errorMessage,
    ).toContain('HTML');

    expect(store.size).toBe(0);
  });

  it('rejects upload exceeding quota and handles QuotaExceededError from cache.put()', async () => {
    const { cacheObj, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;
    mockStorageEstimate(10, 5);

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    const file = new File([new Uint8Array(20)], 'embeddinggemma-2-740m.litertlm');
    await service.uploadLocalModel('litert-embeddinggemma-2-740m', file);
    expect(
      service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m')?.downloadState
        .errorMessage,
    ).toContain('storage quota');

    mockStorageEstimate(10_000_000_000, 0);
    await service.refreshStatus();

    const quotaErr = new Error('Quota full');
    quotaErr.name = 'QuotaExceededError';
    cacheObj.put.mockRejectedValueOnce(quotaErr);

    await service.uploadLocalModel('litert-embeddinggemma-2-740m', file);
    expect(cacheObj.delete).toHaveBeenCalled();
    expect(
      service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m')?.downloadState
        .errorMessage,
    ).toContain('quota exceeded');
  });

  it('cancels an active local upload and cleans up partial cache entry', async () => {
    const { cacheObj, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;
    mockStorageEstimate(10_000_000_000, 0);

    let resolvePutStarted!: () => void;
    const putStarted = new Promise<void>((resolve) => {
      resolvePutStarted = resolve;
    });
    let rejectPut!: (err: unknown) => void;
    cacheObj.put.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPut = reject;
          resolvePutStarted();
        }),
    );

    const service = TestBed.inject(ModelManagementService);
    await service.refreshStatus();

    const file = new File([new Uint8Array([1, 2, 3, 4])], 'embeddinggemma-2-740m.litertlm');
    const uploadPromise = service.uploadLocalModel('litert-embeddinggemma-2-740m', file);
    await putStarted;
    service.cancelDownload('litert-embeddinggemma-2-740m');
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    rejectPut(abortErr);
    await uploadPromise;

    const model = service.models().find((m) => m.id === 'litert-embeddinggemma-2-740m');
    expect(model?.downloadState.status).toBe('cancelled');
    expect(model?.downloadState.mode).toBe('upload');
    expect(cacheObj.delete).toHaveBeenCalled();
  });
});
