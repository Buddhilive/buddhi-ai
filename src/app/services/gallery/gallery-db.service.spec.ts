import { TestBed } from '@angular/core/testing';
import {
  GALLERY_CREATED_AT_INDEX,
  GALLERY_STORE_NAME,
  GalleryDbService,
} from './gallery-db.service';
import type { GalleryImageRecord } from './gallery.types';

interface MockDbState {
  records: Map<string, GalleryImageRecord>;
  failPutWithQuota: boolean;
}

function createMockRequest<T>(executor: () => T): IDBRequest<T> {
  const req = {
    result: undefined as unknown as T,
    error: null as DOMException | null,
    onsuccess: null as ((this: IDBRequest<T>, ev: Event) => unknown) | null,
    onerror: null as ((this: IDBRequest<T>, ev: Event) => unknown) | null,
  };
  queueMicrotask(() => {
    try {
      req.result = executor();
      req.onsuccess?.call(req as unknown as IDBRequest<T>, new Event('success'));
    } catch (err) {
      req.error =
        err instanceof DOMException
          ? err
          : new DOMException(err instanceof Error ? err.message : 'IDB error', 'UnknownError');
      req.onerror?.call(req as unknown as IDBRequest<T>, new Event('error'));
    }
  });
  return req as unknown as IDBRequest<T>;
}

function createMockIndexedDb(state: MockDbState): IDBFactory {
  const stores = new Set<string>();

  const makeStore = () => ({
    createIndex: vi.fn(),
    index: (name: string) => {
      expect(name).toBe(GALLERY_CREATED_AT_INDEX);
      return {
        getAll: () => createMockRequest(() => Array.from(state.records.values())),
      };
    },
    get: (id: string) => createMockRequest(() => state.records.get(id)),
    put: (record: GalleryImageRecord) =>
      createMockRequest(() => {
        if (state.failPutWithQuota) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        state.records.set(record.id, record);
        return record.id;
      }),
    delete: (id: string) =>
      createMockRequest(() => {
        state.records.delete(id);
        return undefined;
      }),
    clear: () =>
      createMockRequest(() => {
        state.records.clear();
        return undefined;
      }),
  });

  const db = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore: (name: string) => {
      stores.add(name);
      return makeStore();
    },
    transaction: (storeName: string) => {
      expect(storeName).toBe(GALLERY_STORE_NAME);
      return {
        objectStore: () => makeStore(),
        error: null,
        onabort: null,
      };
    },
    close: vi.fn(),
  } as unknown as IDBDatabase;

  return {
    open: () => {
      const req = {
        result: db,
        error: null,
        onupgradeneeded: null as ((this: IDBOpenDBRequest, ev: Event) => unknown) | null,
        onsuccess: null as ((this: IDBOpenDBRequest, ev: Event) => unknown) | null,
        onerror: null as ((this: IDBOpenDBRequest, ev: Event) => unknown) | null,
      };
      queueMicrotask(() => {
        if (!stores.has(GALLERY_STORE_NAME)) {
          req.onupgradeneeded?.call(req as unknown as IDBOpenDBRequest, new Event('upgradeneeded'));
        }
        req.onsuccess?.call(req as unknown as IDBOpenDBRequest, new Event('success'));
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

describe('GalleryDbService', () => {
  const originalIndexedDb = (globalThis as Record<string, unknown>)['indexedDB'];
  const originalStorageDescriptor = Object.getOwnPropertyDescriptor(navigator, 'storage');
  const originalCreateObjectUrl = globalThis.URL.createObjectURL;
  const originalRevokeObjectUrl = globalThis.URL.revokeObjectURL;

  let dbState: MockDbState;
  let createdUrls: string[];
  let revokedUrls: string[];

  beforeEach(() => {
    dbState = { records: new Map(), failPutWithQuota: false };
    createdUrls = [];
    revokedUrls = [];

    (globalThis as Record<string, unknown>)['indexedDB'] = createMockIndexedDb(dbState);

    Object.defineProperty(navigator, 'storage', {
      value: { estimate: vi.fn(async () => ({ quota: 100_000_000, usage: 0 })) },
      configurable: true,
    });

    let counter = 0;
    globalThis.URL.createObjectURL = vi.fn(() => {
      const url = `blob:test-${++counter}`;
      createdUrls.push(url);
      return url;
    });
    globalThis.URL.revokeObjectURL = vi.fn((url: string) => {
      revokedUrls.push(url);
    });

    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    if (originalIndexedDb === undefined) {
      delete (globalThis as Record<string, unknown>)['indexedDB'];
    } else {
      (globalThis as Record<string, unknown>)['indexedDB'] = originalIndexedDb;
    }
    if (originalStorageDescriptor) {
      Object.defineProperty(navigator, 'storage', originalStorageDescriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>)['storage'];
    }
    globalThis.URL.createObjectURL = originalCreateObjectUrl;
    globalThis.URL.revokeObjectURL = originalRevokeObjectUrl;
    vi.restoreAllMocks();
  });

  it('loads existing records sorted newest-first on init', async () => {
    dbState.records.set('old', {
      id: 'old',
      prompt: 'older prompt',
      seed: 1,
      width: 512,
      height: 512,
      modelId: 'nano-diffuser-sdxs-512',
      mimeType: 'image/png',
      sizeBytes: 10,
      durationMs: 1200,
      createdAt: 1000,
      blob: new Blob([new Uint8Array(10)], { type: 'image/png' }),
    });
    dbState.records.set('new', {
      id: 'new',
      prompt: 'newer prompt',
      seed: 2,
      width: 512,
      height: 512,
      modelId: 'nano-diffuser-sdxs-512',
      mimeType: 'image/png',
      sizeBytes: 20,
      durationMs: 900,
      createdAt: 2000,
      blob: new Blob([new Uint8Array(20)], { type: 'image/png' }),
    });

    const service = TestBed.inject(GalleryDbService);
    await service.init();

    expect(service.images().map((i) => i.id)).toEqual(['new', 'old']);
    expect(service.totalCount()).toBe(2);
    expect(service.totalBytes()).toBe(30);
    expect(createdUrls).toHaveLength(2);
  });

  it('saves a binary Blob, prepends to signals, and retrieves it via getImageBlob', async () => {
    const service = TestBed.inject(GalleryDbService);
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });

    const saved = await service.saveImage({
      prompt: 'minimalist sunset over mountains',
      seed: 42,
      width: 512,
      height: 512,
      modelId: 'nano-diffuser-sdxs-512',
      durationMs: 850,
      blob,
    });

    expect(service.totalCount()).toBe(1);
    expect(service.totalBytes()).toBe(4);
    expect(service.images()[0].id).toBe(saved.id);
    expect(service.images()[0].objectUrl).toBe('blob:test-1');

    const storedBlob = await service.getImageBlob(saved.id);
    expect(storedBlob).not.toBeNull();
    expect(storedBlob?.size).toBe(4);
  });

  it('throws explicit quota error when storage.estimate() reports insufficient space', async () => {
    Object.defineProperty(navigator, 'storage', {
      value: { estimate: vi.fn(async () => ({ quota: 100, usage: 99 })) },
      configurable: true,
    });

    const service = TestBed.inject(GalleryDbService);
    await expect(
      service.saveImage({
        prompt: 'quota test',
        seed: 7,
        width: 512,
        height: 512,
        modelId: 'nano-diffuser-sdxs-512',
        durationMs: 500,
        blob: new Blob([new Uint8Array(50)], { type: 'image/png' }),
      }),
    ).rejects.toThrow(/storage quota/i);
    expect(service.totalCount()).toBe(0);
    expect(service.error()).toMatch(/storage quota/i);
  });

  it('maps IndexedDB QuotaExceededError to a user-friendly message', async () => {
    dbState.failPutWithQuota = true;

    const service = TestBed.inject(GalleryDbService);
    await expect(
      service.saveImage({
        prompt: 'idb quota test',
        seed: 8,
        width: 512,
        height: 512,
        modelId: 'nano-diffuser-sdxs-512',
        durationMs: 500,
        blob: new Blob([new Uint8Array(10)], { type: 'image/png' }),
      }),
    ).rejects.toThrow(/quota exceeded/i);
  });

  it('revokes object URL on deleteImage and clearAll', async () => {
    const service = TestBed.inject(GalleryDbService);
    const first = await service.saveImage({
      prompt: 'one',
      seed: 1,
      width: 512,
      height: 512,
      modelId: 'nano-diffuser-sdxs-512',
      durationMs: 100,
      blob: new Blob([new Uint8Array(5)], { type: 'image/png' }),
    });
    const second = await service.saveImage({
      prompt: 'two',
      seed: 2,
      width: 512,
      height: 512,
      modelId: 'nano-diffuser-sdxs-512',
      durationMs: 100,
      blob: new Blob([new Uint8Array(5)], { type: 'image/png' }),
    });

    await service.deleteImage(first.id);
    expect(revokedUrls).toContain(first.objectUrl);
    expect(service.totalCount()).toBe(1);

    await service.clearAll();
    expect(revokedUrls).toContain(second.objectUrl);
    expect(service.totalCount()).toBe(0);
    expect(service.totalBytes()).toBe(0);
  });

  it('revokes tracked object URLs when TestBed destroys the service', async () => {
    const service = TestBed.inject(GalleryDbService);
    const saved = await service.saveImage({
      prompt: 'cleanup test',
      seed: 9,
      width: 512,
      height: 512,
      modelId: 'nano-diffuser-sdxs-512',
      durationMs: 100,
      blob: new Blob([new Uint8Array(5)], { type: 'image/png' }),
    });

    TestBed.resetTestingModule();
    expect(revokedUrls).toContain(saved.objectUrl);
  });
});
