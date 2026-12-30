import { TestBed } from '@angular/core/testing';
import { SettingsService } from '../settings.service';
import {
  NANO_DIFFUSER_MODEL_ID,
  ONNX_MODEL_CACHE_NAME,
  ONNX_MODEL_CATALOG,
} from './onnx-model-catalog';
import { OnnxModelManagementService } from './onnx-model-management.service';

interface MockNavigatorHardwareOptions {
  shaderF16?: boolean;
  maxBufferSize?: number;
  isFallbackAdapter?: boolean;
  quota?: number;
  usage?: number;
  deviceMemory?: number;
}

function createMockCaches() {
  const store = new Map<string, Response>();
  const cacheObj = {
    match: vi.fn(async (url: string) => {
      const res = store.get(url);
      return res ? res.clone() : undefined;
    }),
    put: vi.fn(async (url: string, res: Response) => {
      store.set(url, res);
    }),
    delete: vi.fn(async (url: string) => store.delete(url)),
    keys: vi.fn(async () => Array.from(store.keys()).map((url) => ({ url }) as Request)),
  };
  const cachesMock = {
    open: vi.fn(async (name: string) => {
      expect(name).toBe(ONNX_MODEL_CACHE_NAME);
      return cacheObj;
    }),
  };
  return { store, cacheObj, cachesMock };
}

function makeStreamingResponse(bytes: Uint8Array, contentType = 'application/octet-stream'): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': contentType },
  });
}

describe('OnnxModelManagementService', () => {
  const nanoDiffuser = ONNX_MODEL_CATALOG.find((m) => m.id === NANO_DIFFUSER_MODEL_ID)!;
  const originalCaches = (globalThis as Record<string, unknown>)['caches'];
  const originalFetch = globalThis.fetch;
  const originalGpuDescriptor = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  const originalStorageDescriptor = Object.getOwnPropertyDescriptor(navigator, 'storage');
  const originalDeviceMemoryDescriptor = Object.getOwnPropertyDescriptor(navigator, 'deviceMemory');

  function mockNavigatorHardware(options: MockNavigatorHardwareOptions = {}) {
    const {
      shaderF16 = true,
      maxBufferSize = 1024 * 1024 * 1024,
      isFallbackAdapter = false,
      quota = 50_000_000_000,
      usage = 0,
      deviceMemory = 8,
    } = options;

    Object.defineProperty(navigator, 'gpu', {
      value: {
        requestAdapter: vi.fn(async () => ({
          info: { vendor: 'nvidia', architecture: 'ada', isFallbackAdapter },
          isFallbackAdapter,
          limits: {
            maxBufferSize,
            maxStorageBufferBindingSize: 512 * 1024 * 1024,
            maxComputeWorkgroupStorageSize: 32768,
          },
          features: {
            has: (feature: string) => feature === 'shader-f16' && shaderF16,
          },
        })),
      },
      configurable: true,
    });

    Object.defineProperty(navigator, 'storage', {
      value: { estimate: vi.fn(async () => ({ quota, usage })) },
      configurable: true,
    });

    Object.defineProperty(navigator, 'deviceMemory', {
      value: deviceMemory,
      configurable: true,
    });
  }

  function restoreDescriptor(prop: string, descriptor: PropertyDescriptor | undefined) {
    if (descriptor) {
      Object.defineProperty(navigator, prop, descriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>)[prop];
    }
  }

  beforeEach(() => {
    TestBed.configureTestingModule({});
    mockNavigatorHardware();
  });

  afterEach(() => {
    restoreDescriptor('gpu', originalGpuDescriptor);
    restoreDescriptor('storage', originalStorageDescriptor);
    restoreDescriptor('deviceMemory', originalDeviceMemoryDescriptor);
    if (originalCaches === undefined) {
      delete (globalThis as Record<string, unknown>)['caches'];
    } else {
      (globalThis as Record<string, unknown>)['caches'] = originalCaches;
    }
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('reports downloadable when compatible and no files cached', async () => {
    const { cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;

    const service = TestBed.inject(OnnxModelManagementService);
    await service.refreshStatus();

    const view = service.getModelView(NANO_DIFFUSER_MODEL_ID)();
    expect(view?.status).toBe('downloadable');
    expect(view?.isSupported).toBe(true);
    expect(view?.cachedFileCount).toBe(0);
    expect(view?.totalFileCount).toBe(nanoDiffuser.files.length);
  });

  it('reports partial cache as downloadable with accurate cachedFileCount and cachedBytes', async () => {
    const { store, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;

    const first = nanoDiffuser.files[0];
    store.set(
      first.url,
      new Response(new Uint8Array(679), {
        status: 200,
        headers: { 'content-length': '679' },
      }),
    );

    const service = TestBed.inject(OnnxModelManagementService);
    await service.refreshStatus();

    const view = service.getModelView(NANO_DIFFUSER_MODEL_ID)();
    expect(view?.status).toBe('downloadable');
    expect(view?.cachedFileCount).toBe(1);
    expect(view?.cachedBytes).toBe(679);
  });

  it('reports unavailable when shader-f16 is missing', async () => {
    mockNavigatorHardware({ shaderF16: false });
    const { cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;

    const service = TestBed.inject(OnnxModelManagementService);
    await service.refreshStatus();

    const view = service.getModelView(NANO_DIFFUSER_MODEL_ID)();
    expect(view?.status).toBe('unavailable');
    expect(view?.isSupported).toBe(false);
    expect(view?.downloadAbility.allowed).toBe(false);
  });

  it('downloads all files sequentially using mirror URL and HF token, then reads cached buffers', async () => {
    const { store, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;

    const settings = TestBed.inject(SettingsService);
    settings.hfMirrorUrl.set('https://hf-mirror.example.com');
    settings.hfToken.set('hf_test_token_123');

    const requestedUrls: string[] = [];
    const authHeaders: (string | null)[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrls.push(String(input));
      const headers = new Headers(init?.headers);
      authHeaders.push(headers.get('Authorization'));
      return makeStreamingResponse(new Uint8Array([1, 2, 3, 4]));
    }) as typeof fetch;

    const service = TestBed.inject(OnnxModelManagementService);
    await service.downloadModel(NANO_DIFFUSER_MODEL_ID);

    expect(requestedUrls).toHaveLength(nanoDiffuser.files.length);
    expect(requestedUrls.every((u) => u.startsWith('https://hf-mirror.example.com/'))).toBe(true);
    expect(authHeaders.every((h) => h === 'Bearer hf_test_token_123')).toBe(true);
    expect(store.size).toBe(nanoDiffuser.files.length);

    const view = service.getModelView(NANO_DIFFUSER_MODEL_ID)();
    expect(view?.status).toBe('available');
    expect(view?.cachedFileCount).toBe(nanoDiffuser.files.length);

    const buffers = await service.readCachedModelFiles(NANO_DIFFUSER_MODEL_ID);
    expect(Object.keys(buffers)).toHaveLength(nanoDiffuser.files.length);
    expect(buffers.manifest.byteLength).toBe(4);
  });

  it('cleans up all cached entries on download error and sets error status', async () => {
    const { store, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;

    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      if (calls === 3) {
        return new Response('server error', { status: 500, statusText: 'Internal Server Error' });
      }
      return makeStreamingResponse(new Uint8Array([1, 2, 3]));
    }) as typeof fetch;

    const service = TestBed.inject(OnnxModelManagementService);
    await service.downloadModel(NANO_DIFFUSER_MODEL_ID);

    expect(store.size).toBe(0);
    const view = service.getModelView(NANO_DIFFUSER_MODEL_ID)();
    expect(view?.status).toBe('error');
    expect(view?.cachedFileCount).toBe(0);
    expect(view?.downloadState.errorMessage).toContain('HTTP 500');
  });

  it('cleans up cached entries when download is cancelled', async () => {
    const { store, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;

    const service = TestBed.inject(OnnxModelManagementService);
    let calls = 0;
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      if (calls === 2) {
        service.cancelDownload(NANO_DIFFUSER_MODEL_ID);
        if (init?.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
      }
      return makeStreamingResponse(new Uint8Array([1, 2]));
    }) as typeof fetch;

    await service.downloadModel(NANO_DIFFUSER_MODEL_ID);

    expect(store.size).toBe(0);
    const view = service.getModelView(NANO_DIFFUSER_MODEL_ID)();
    expect(view?.status).toBe('downloadable');
    expect(view?.downloadState.status).toBe('cancelled');
  });

  it('invokes registered unload hooks before deleting cached model files', async () => {
    const { store, cachesMock } = createMockCaches();
    (globalThis as Record<string, unknown>)['caches'] = cachesMock;

    for (const file of nanoDiffuser.files) {
      store.set(file.url, new Response(new Uint8Array([1])));
    }

    const service = TestBed.inject(OnnxModelManagementService);
    const order: string[] = [];
    const unregister = service.registerUnloadHook(NANO_DIFFUSER_MODEL_ID, async () => {
      order.push(`unload:size=${store.size}`);
    });

    await service.deleteModel(NANO_DIFFUSER_MODEL_ID);

    expect(order).toEqual([`unload:size=${nanoDiffuser.files.length}`]);
    expect(store.size).toBe(0);
    const view = service.getModelView(NANO_DIFFUSER_MODEL_ID)();
    expect(view?.status).toBe('downloadable');

    unregister();
    await service.deleteModel(NANO_DIFFUSER_MODEL_ID);
    expect(order).toHaveLength(1);
  });
});
