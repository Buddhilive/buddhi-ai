import { isPlatformBrowser } from '@angular/common';
import { computed, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';

const SETTINGS_DB_NAME = 'buddhi-ai-settings';
const SETTINGS_DB_VERSION = 1;
const SETTINGS_STORE_NAME = 'settings';
const HF_TOKEN_KEY = 'hf_token';
const EXPERIMENTAL_GEMMA4_KEY = 'experimental_gemma4_builtin';

/**
 * Persists user configuration (such as the Hugging Face access token) in browser IndexedDB.
 */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly hfToken = signal<string>('');
  readonly hasHfToken = computed(() => this.hfToken().trim().length > 0);
  readonly experimentalGemma4BuiltIn = signal<boolean>(false);
  readonly isLoaded = signal<boolean>(false);
  readonly isSaving = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  constructor() {
    void this.loadSettings();
  }

  async loadSettings(): Promise<void> {
    if (!this.isBrowser || !this.hasIndexedDb()) {
      this.isLoaded.set(true);
      return;
    }

    try {
      const [tokenValue, gemma4Value] = await Promise.all([
        this.readFromStore<string>(HF_TOKEN_KEY),
        this.readFromStore<boolean>(EXPERIMENTAL_GEMMA4_KEY),
      ]);
      this.hfToken.set(typeof tokenValue === 'string' ? tokenValue : '');
      this.experimentalGemma4BuiltIn.set(gemma4Value === true);
      this.error.set(null);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Failed to load settings from IndexedDB.');
    } finally {
      this.isLoaded.set(true);
    }
  }

  async saveHfToken(token: string): Promise<void> {
    const normalized = token.trim();
    this.isSaving.set(true);
    this.error.set(null);

    try {
      if (this.isBrowser && this.hasIndexedDb()) {
        if (normalized.length > 0) {
          await this.writeToStore(HF_TOKEN_KEY, normalized);
        } else {
          await this.deleteFromStore(HF_TOKEN_KEY);
        }
      }
      this.hfToken.set(normalized);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to save HF_TOKEN to IndexedDB.';
      this.error.set(message);
      throw err;
    } finally {
      this.isSaving.set(false);
    }
  }

  async clearHfToken(): Promise<void> {
    await this.saveHfToken('');
  }

  async setExperimentalGemma4BuiltIn(enabled: boolean): Promise<void> {
    this.isSaving.set(true);
    this.error.set(null);

    try {
      if (this.isBrowser && this.hasIndexedDb()) {
        await this.writeToStore(EXPERIMENTAL_GEMMA4_KEY, enabled);
      }
      this.experimentalGemma4BuiltIn.set(enabled);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Failed to save Experimental Gemma 4 setting to IndexedDB.';
      this.error.set(message);
      throw err;
    } finally {
      this.isSaving.set(false);
    }
  }

  private hasIndexedDb(): boolean {
    return typeof globalThis.indexedDB !== 'undefined';
  }

  private openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = globalThis.indexedDB.open(SETTINGS_DB_NAME, SETTINGS_DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SETTINGS_STORE_NAME)) {
          db.createObjectStore(SETTINGS_STORE_NAME);
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error ?? new Error('Unable to open IndexedDB settings database.'));
    });
  }

  private async readFromStore<T>(key: string): Promise<T | undefined> {
    const db = await this.openDatabase();
    try {
      return await new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(SETTINGS_STORE_NAME, 'readonly');
        const store = tx.objectStore(SETTINGS_STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed.'));
      });
    } finally {
      db.close();
    }
  }

  private async writeToStore(key: string, value: unknown): Promise<void> {
    const db = await this.openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SETTINGS_STORE_NAME, 'readwrite');
        const store = tx.objectStore(SETTINGS_STORE_NAME);
        const req = store.put(value, key);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error ?? new Error('IndexedDB write failed.'));
      });
    } finally {
      db.close();
    }
  }

  private async deleteFromStore(key: string): Promise<void> {
    const db = await this.openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SETTINGS_STORE_NAME, 'readwrite');
        const store = tx.objectStore(SETTINGS_STORE_NAME);
        const req = store.delete(key);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error ?? new Error('IndexedDB delete failed.'));
      });
    } finally {
      db.close();
    }
  }
}
