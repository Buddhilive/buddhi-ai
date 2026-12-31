import { isPlatformBrowser } from '@angular/common';
import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { nanoid } from 'nanoid';
import type {
  GalleryImageRecord,
  GalleryImageView,
  SaveGalleryImageInput,
} from './gallery.types';

export const GALLERY_DB_NAME = 'buddhi-ai-gallery-v1';
export const GALLERY_DB_VERSION = 1;
export const GALLERY_STORE_NAME = 'images';
export const GALLERY_CREATED_AT_INDEX = 'createdAt';

function isQuotaExceededError(err: unknown): boolean {
  if (err instanceof DOMException) {
    return err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED';
  }
  return err instanceof Error && err.name === 'QuotaExceededError';
}

function toView(record: GalleryImageRecord, objectUrl: string): GalleryImageView {
  return {
    id: record.id,
    prompt: record.prompt,
    seed: record.seed,
    width: record.width,
    height: record.height,
    modelId: record.modelId,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    durationMs: record.durationMs,
    createdAt: record.createdAt,
    objectUrl,
  };
}

@Injectable({ providedIn: 'root' })
export class GalleryDbService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);

  private readonly _images = signal<readonly GalleryImageView[]>([]);
  private readonly _isLoading = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  readonly images = this._images.asReadonly();
  readonly totalCount = computed(() => this._images().length);
  readonly totalBytes = computed(() =>
    this._images().reduce((sum, img) => sum + img.sizeBytes, 0),
  );
  readonly isLoading = this._isLoading.asReadonly();
  readonly error = this._error.asReadonly();

  private readonly objectUrls = new Map<string, string>();
  private db: IDBDatabase | null = null;
  private initPromise: Promise<void> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.revokeAllObjectUrls();
      this.db?.close();
      this.db = null;
      this.initPromise = null;
    });
  }

  /**
   * Idempotently opens the IndexedDB database and loads existing gallery entries sorted newest-first.
   * Safe no-op outside browser environments (SSR).
   */
  async init(): Promise<void> {
    if (!this.isBrowser || typeof globalThis.indexedDB === 'undefined') {
      return;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this._isLoading.set(true);
    this._error.set(null);

    this.initPromise = this.openAndLoad()
      .catch((err) => {
        const message =
          err instanceof Error ? err.message : 'Failed to initialize local image gallery.';
        this._error.set(message);
        this.initPromise = null;
        throw err;
      })
      .finally(() => {
        this._isLoading.set(false);
      });

    return this.initPromise;
  }

  async saveImage(input: SaveGalleryImageInput): Promise<GalleryImageView> {
    if (!this.isBrowser || typeof globalThis.indexedDB === 'undefined') {
      throw new Error('IndexedDB is unavailable in this environment.');
    }

    await this.init();
    const db = this.requireDb();
    this._error.set(null);

    await this.assertStorageQuota(input.blob.size);

    const record: GalleryImageRecord = {
      id: nanoid(),
      prompt: input.prompt,
      seed: input.seed,
      width: input.width,
      height: input.height,
      modelId: input.modelId,
      mimeType: input.mimeType ?? 'image/png',
      sizeBytes: input.blob.size,
      durationMs: input.durationMs,
      createdAt: Date.now(),
      blob: input.blob,
    };

    try {
      await this.putRecord(db, record);
    } catch (err) {
      const error = isQuotaExceededError(err)
        ? new Error(
            'Browser storage quota exceeded. Delete older gallery images to save new ones.',
          )
        : err instanceof Error
          ? err
          : new Error('Failed to save image to local gallery.');
      this._error.set(error.message);
      throw error;
    }

    const objectUrl = this.createAndTrackObjectUrl(record.id, record.blob);
    const view = toView(record, objectUrl);
    this._images.update((list) => [view, ...list]);
    return view;
  }

  async getImageBlob(id: string): Promise<Blob | null> {
    if (!this.isBrowser || typeof globalThis.indexedDB === 'undefined') {
      return null;
    }

    await this.init();
    const db = this.requireDb();
    const record = await this.getRecord(db, id);
    return record?.blob ?? null;
  }

  async deleteImage(id: string): Promise<void> {
    if (!this.isBrowser || typeof globalThis.indexedDB === 'undefined') {
      return;
    }

    await this.init();
    const db = this.requireDb();
    this._error.set(null);

    try {
      await this.deleteRecord(db, id);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to delete image from local gallery.';
      this._error.set(message);
      throw err;
    }

    this.revokeObjectUrl(id);
    this._images.update((list) => list.filter((item) => item.id !== id));
  }

  async clearAll(): Promise<void> {
    if (!this.isBrowser || typeof globalThis.indexedDB === 'undefined') {
      return;
    }

    await this.init();
    const db = this.requireDb();
    this._error.set(null);

    try {
      await this.clearStore(db);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to clear local image gallery.';
      this._error.set(message);
      throw err;
    }

    this.revokeAllObjectUrls();
    this._images.set([]);
  }

  downloadImage(item: GalleryImageView): void {
    if (!this.isBrowser || typeof globalThis.document === 'undefined') {
      return;
    }

    const anchor = globalThis.document.createElement('a');
    anchor.href = item.objectUrl;
    anchor.download = `buddhi-ai-${item.seed}-${item.id}.png`;
    anchor.style.display = 'none';
    globalThis.document.body.appendChild(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
    }
  }

  private async openAndLoad(): Promise<void> {
    const db = await this.openDatabase();
    this.db = db;

    const records = await this.getAllRecordsSortedNewestFirst(db);
    this.revokeAllObjectUrls();

    const views = records.map((record) => {
      const objectUrl = this.createAndTrackObjectUrl(record.id, record.blob);
      return toView(record, objectUrl);
    });
    this._images.set(views);
  }

  private requireDb(): IDBDatabase {
    if (!this.db) {
      throw new Error('Gallery database is not initialized.');
    }
    return this.db;
  }

  private async assertStorageQuota(requiredBytes: number): Promise<void> {
    try {
      const estimate = await globalThis.navigator?.storage?.estimate?.();
      if (
        estimate &&
        typeof estimate.quota === 'number' &&
        Number.isFinite(estimate.quota) &&
        typeof estimate.usage === 'number' &&
        Number.isFinite(estimate.usage)
      ) {
        const availableBytes = Math.max(0, estimate.quota - estimate.usage);
        if (availableBytes < requiredBytes) {
          const message =
            'Insufficient browser storage quota to save this image. Delete older gallery images to free space.';
          this._error.set(message);
          throw new Error(message);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('storage quota')) {
        throw err;
      }
      // Ignore storage.estimate() failures on restricted browsers and let IndexedDB decide.
    }
  }

  private createAndTrackObjectUrl(id: string, blob: Blob): string {
    this.revokeObjectUrl(id);
    const url = globalThis.URL.createObjectURL(blob);
    this.objectUrls.set(id, url);
    return url;
  }

  private revokeObjectUrl(id: string): void {
    const existing = this.objectUrls.get(id);
    if (!existing) return;
    globalThis.URL.revokeObjectURL(existing);
    this.objectUrls.delete(id);
  }

  private revokeAllObjectUrls(): void {
    for (const url of this.objectUrls.values()) {
      globalThis.URL.revokeObjectURL(url);
    }
    this.objectUrls.clear();
  }

  private openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = globalThis.indexedDB.open(GALLERY_DB_NAME, GALLERY_DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(GALLERY_STORE_NAME)) {
          const store = db.createObjectStore(GALLERY_STORE_NAME, { keyPath: 'id' });
          store.createIndex(GALLERY_CREATED_AT_INDEX, 'createdAt', { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error ?? new Error(`Failed to open ${GALLERY_DB_NAME}`));
    });
  }

  private getAllRecordsSortedNewestFirst(db: IDBDatabase): Promise<GalleryImageRecord[]> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(GALLERY_STORE_NAME, 'readonly');
      const store = tx.objectStore(GALLERY_STORE_NAME);
      const index = store.index(GALLERY_CREATED_AT_INDEX);
      const request = index.getAll();

      request.onsuccess = () => {
        const rows = (request.result as GalleryImageRecord[] | undefined) ?? [];
        rows.sort((a, b) => b.createdAt - a.createdAt);
        resolve(rows);
      };
      request.onerror = () =>
        reject(request.error ?? new Error('Failed to load gallery images from IndexedDB.'));
    });
  }

  private getRecord(db: IDBDatabase, id: string): Promise<GalleryImageRecord | undefined> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(GALLERY_STORE_NAME, 'readonly');
      const store = tx.objectStore(GALLERY_STORE_NAME);
      const request = store.get(id);

      request.onsuccess = () => resolve(request.result as GalleryImageRecord | undefined);
      request.onerror = () =>
        reject(request.error ?? new Error(`Failed to read gallery image ${id}.`));
    });
  }

  private putRecord(db: IDBDatabase, record: GalleryImageRecord): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(GALLERY_STORE_NAME, 'readwrite');
      const store = tx.objectStore(GALLERY_STORE_NAME);
      const request = store.put(record);

      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(request.error ?? new Error('Failed to write gallery image to IndexedDB.'));
      tx.onabort = () =>
        reject(tx.error ?? new Error('IndexedDB transaction aborted while saving image.'));
    });
  }

  private deleteRecord(db: IDBDatabase, id: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(GALLERY_STORE_NAME, 'readwrite');
      const store = tx.objectStore(GALLERY_STORE_NAME);
      const request = store.delete(id);

      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(request.error ?? new Error(`Failed to delete gallery image ${id}.`));
    });
  }

  private clearStore(db: IDBDatabase): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(GALLERY_STORE_NAME, 'readwrite');
      const store = tx.objectStore(GALLERY_STORE_NAME);
      const request = store.clear();

      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(request.error ?? new Error('Failed to clear gallery object store.'));
    });
  }
}
