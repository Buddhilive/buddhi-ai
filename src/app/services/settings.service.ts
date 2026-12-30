import { isPlatformBrowser } from '@angular/common';
import { computed, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import type { RestoreMode, SettingsBackup } from './backup.types';
import {
  DEFAULT_AGENT_PERSONA,
  DEFAULT_ENGINE_OVERRIDES,
  DEFAULT_HUMANIZER_CONFIG,
  type AgentPersona,
  type EngineOverridesConfig,
  type HumanizerConfig,
} from './ai-persona';
import { DEFAULT_MEMGPT_CONFIG, type MemGptConfig } from './memory/memory.types';

const SETTINGS_DB_NAME = 'buddhi-ai-settings';
const SETTINGS_DB_VERSION = 1;
const SETTINGS_STORE_NAME = 'settings';
const HF_TOKEN_KEY = 'hf_token';
const HF_MIRROR_URL_KEY = 'hf_mirror_url';
const OPENALEX_API_KEY_KEY = 'openalex_api_key';
const PYODIDE_MIRROR_URL_KEY = 'pyodide_mirror_url';
const LOCAL_COMPUTE_BRIDGE_URL_KEY = 'local_compute_bridge_url';
const SANDBOX_API_KEY_KEY = 'sandbox_api_key';
const KB_SIMILARITY_THRESHOLD_KEY = 'kb_similarity_threshold';
const EXPERIMENTAL_GEMMA4_KEY = 'experimental_gemma4_builtin';
const EXPERIMENTAL_SOFTWARE_FACTORY_KEY = 'experimental_software_factory';

export const DEFAULT_KB_SIMILARITY_THRESHOLD = 0.45;
export const DEFAULT_SANDBOX_BRIDGE_URL = 'http://localhost:8080';
const PERSONA_CONFIG_KEY = 'persona_config';
const HUMANIZER_CONFIG_KEY = 'humanizer_config';
const ENGINE_OVERRIDES_KEY = 'engine_overrides';
const MEMGPT_CONFIG_KEY = 'memgpt_config';

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/**
 * Validates and normalizes an optional Hugging Face mirror base URL.
 * Allows empty string (default huggingface.co), HTTPS URLs, or HTTP loopback addresses.
 */
export function normalizeHfMirrorUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid URL (for example, http://127.0.0.1:8080 or https://hf-mirror.example.com).');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Mirror URL must not include embedded credentials.');
  }

  const isHttps = parsed.protocol === 'https:';
  const isLoopbackHttp =
    parsed.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());

  if (!isHttps && !isLoopbackHttp) {
    throw new Error(
      'Mirror URL must use HTTPS or a local loopback address (http://127.0.0.1 or http://localhost).',
    );
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

/**
 * Persists user configuration (such as the Hugging Face access token) in browser IndexedDB.
 */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly hfToken = signal<string>('');
  readonly hasHfToken = computed(() => this.hfToken().trim().length > 0);
  readonly hfMirrorUrl = signal<string>('');
  readonly hasHfMirrorUrl = computed(() => this.hfMirrorUrl().trim().length > 0);
  readonly openAlexApiKey = signal<string>('');
  readonly hasOpenAlexApiKey = computed(() => this.openAlexApiKey().trim().length > 0);
  readonly pyodideMirrorUrl = signal<string>('');
  readonly localComputeBridgeUrl = signal<string>('');
  readonly sandboxApiKey = signal<string>('');
  readonly hasSandboxApiKey = computed(() => this.sandboxApiKey().trim().length > 0);
  readonly kbSimilarityThreshold = signal<number>(DEFAULT_KB_SIMILARITY_THRESHOLD);
  readonly experimentalGemma4BuiltIn = signal<boolean>(false);
  readonly experimentalSoftwareFactory = signal<boolean>(false);
  readonly persona = signal<AgentPersona>(DEFAULT_AGENT_PERSONA);
  readonly humanizer = signal<HumanizerConfig>(DEFAULT_HUMANIZER_CONFIG);
  readonly engineOverrides = signal<EngineOverridesConfig>(DEFAULT_ENGINE_OVERRIDES);
  readonly memGpt = signal<MemGptConfig>(DEFAULT_MEMGPT_CONFIG);
  readonly aiSettingsVersion = signal<number>(0);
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
      const [
        tokenValue,
        mirrorUrlValue,
        openAlexKeyValue,
        pyodideMirrorValue,
        localBridgeValue,
        sandboxApiKeyValue,
        kbThresholdValue,
        gemma4Value,
        softwareFactoryValue,
        personaValue,
        humanizerValue,
        overridesValue,
        memGptValue,
      ] = await Promise.all([
        this.readFromStore<string>(HF_TOKEN_KEY),
        this.readFromStore<string>(HF_MIRROR_URL_KEY),
        this.readFromStore<string>(OPENALEX_API_KEY_KEY),
        this.readFromStore<string>(PYODIDE_MIRROR_URL_KEY),
        this.readFromStore<string>(LOCAL_COMPUTE_BRIDGE_URL_KEY),
        this.readFromStore<string>(SANDBOX_API_KEY_KEY),
        this.readFromStore<number>(KB_SIMILARITY_THRESHOLD_KEY),
        this.readFromStore<boolean>(EXPERIMENTAL_GEMMA4_KEY),
        this.readFromStore<boolean>(EXPERIMENTAL_SOFTWARE_FACTORY_KEY),
        this.readFromStore<Partial<AgentPersona>>(PERSONA_CONFIG_KEY),
        this.readFromStore<Partial<HumanizerConfig>>(HUMANIZER_CONFIG_KEY),
        this.readFromStore<Partial<EngineOverridesConfig>>(ENGINE_OVERRIDES_KEY),
        this.readFromStore<Partial<MemGptConfig>>(MEMGPT_CONFIG_KEY),
      ]);
      this.hfToken.set(typeof tokenValue === 'string' ? tokenValue : '');
      this.hfMirrorUrl.set(typeof mirrorUrlValue === 'string' ? mirrorUrlValue : '');
      this.openAlexApiKey.set(typeof openAlexKeyValue === 'string' ? openAlexKeyValue : '');
      this.pyodideMirrorUrl.set(typeof pyodideMirrorValue === 'string' ? pyodideMirrorValue : '');
      this.localComputeBridgeUrl.set(typeof localBridgeValue === 'string' ? localBridgeValue : '');
      this.sandboxApiKey.set(typeof sandboxApiKeyValue === 'string' ? sandboxApiKeyValue : '');
      this.kbSimilarityThreshold.set(this.normalizeKbThreshold(kbThresholdValue));
      this.experimentalGemma4BuiltIn.set(gemma4Value === true);
      this.experimentalSoftwareFactory.set(softwareFactoryValue === true);
      this.persona.set(this.mergePersona(personaValue));
      this.humanizer.set(this.mergeHumanizer(humanizerValue));
      this.engineOverrides.set(this.mergeEngineOverrides(overridesValue));
      this.memGpt.set(this.mergeMemGpt(memGptValue));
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

  async saveHfMirrorUrl(url: string): Promise<void> {
    this.isSaving.set(true);
    this.error.set(null);

    try {
      const normalized = normalizeHfMirrorUrl(url);
      if (this.isBrowser && this.hasIndexedDb()) {
        if (normalized.length > 0) {
          await this.writeToStore(HF_MIRROR_URL_KEY, normalized);
        } else {
          await this.deleteFromStore(HF_MIRROR_URL_KEY);
        }
      }
      this.hfMirrorUrl.set(normalized);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to save Hugging Face mirror URL to IndexedDB.';
      this.error.set(message);
      throw err;
    } finally {
      this.isSaving.set(false);
    }
  }

  async clearHfMirrorUrl(): Promise<void> {
    await this.saveHfMirrorUrl('');
  }

  async saveOpenAlexApiKey(key: string): Promise<void> {
    const normalized = key.trim();
    this.isSaving.set(true);
    this.error.set(null);

    try {
      if (this.isBrowser && this.hasIndexedDb()) {
        if (normalized.length > 0) {
          await this.writeToStore(OPENALEX_API_KEY_KEY, normalized);
        } else {
          await this.deleteFromStore(OPENALEX_API_KEY_KEY);
        }
      }
      this.openAlexApiKey.set(normalized);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to save OpenAlex API key to IndexedDB.';
      this.error.set(message);
      throw err;
    } finally {
      this.isSaving.set(false);
    }
  }

  async clearOpenAlexApiKey(): Promise<void> {
    await this.saveOpenAlexApiKey('');
  }

  async savePyodideMirrorUrl(url: string): Promise<void> {
    const normalized = normalizeHfMirrorUrl(url);
    this.isSaving.set(true);
    this.error.set(null);
    try {
      if (this.isBrowser && this.hasIndexedDb()) {
        if (normalized.length > 0) {
          await this.writeToStore(PYODIDE_MIRROR_URL_KEY, normalized);
        } else {
          await this.deleteFromStore(PYODIDE_MIRROR_URL_KEY);
        }
      }
      this.pyodideMirrorUrl.set(normalized);
    } finally {
      this.isSaving.set(false);
    }
  }

  async saveLocalComputeBridgeUrl(url: string): Promise<void> {
    const trimmed = url.trim();
    let normalized = '';
    if (trimmed) {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new Error('Enter a valid loopback URL (for example, http://localhost:8080).');
      }
      if (!LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
        throw new Error('Local Compute Bridge URL must point to 127.0.0.1 or localhost.');
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Local Compute Bridge URL must use HTTP or HTTPS.');
      }
      normalized = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }

    this.isSaving.set(true);
    this.error.set(null);
    try {
      if (this.isBrowser && this.hasIndexedDb()) {
        if (normalized.length > 0) {
          await this.writeToStore(LOCAL_COMPUTE_BRIDGE_URL_KEY, normalized);
        } else {
          await this.deleteFromStore(LOCAL_COMPUTE_BRIDGE_URL_KEY);
        }
      }
      this.localComputeBridgeUrl.set(normalized);
    } finally {
      this.isSaving.set(false);
    }
  }

  async saveSandboxApiKey(key: string): Promise<void> {
    const normalized = key.trim();
    this.isSaving.set(true);
    this.error.set(null);

    try {
      if (this.isBrowser && this.hasIndexedDb()) {
        if (normalized.length > 0) {
          await this.writeToStore(SANDBOX_API_KEY_KEY, normalized);
        } else {
          await this.deleteFromStore(SANDBOX_API_KEY_KEY);
        }
      }
      this.sandboxApiKey.set(normalized);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to save Sandbox API key to IndexedDB.';
      this.error.set(message);
      throw err;
    } finally {
      this.isSaving.set(false);
    }
  }

  async clearSandboxApiKey(): Promise<void> {
    await this.saveSandboxApiKey('');
  }

  async saveKbSimilarityThreshold(threshold: number): Promise<void> {
    const normalized = this.normalizeKbThreshold(threshold);
    await this.persistSetting(
      KB_SIMILARITY_THRESHOLD_KEY,
      normalized,
      'Failed to save Knowledge Base similarity threshold.',
    );
    this.kbSimilarityThreshold.set(normalized);
  }

  private normalizeKbThreshold(raw: unknown): number {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      return DEFAULT_KB_SIMILARITY_THRESHOLD;
    }
    return Math.round(Math.min(0.95, Math.max(0.05, raw)) * 100) / 100;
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

  async setExperimentalSoftwareFactory(enabled: boolean): Promise<void> {
    this.isSaving.set(true);
    this.error.set(null);

    try {
      if (this.isBrowser && this.hasIndexedDb()) {
        await this.writeToStore(EXPERIMENTAL_SOFTWARE_FACTORY_KEY, enabled);
      }
      this.experimentalSoftwareFactory.set(enabled);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Failed to save Experimental Software Factory setting to IndexedDB.';
      this.error.set(message);
      throw err;
    } finally {
      this.isSaving.set(false);
    }
  }

  async savePersona(next: AgentPersona): Promise<void> {
    const normalized = this.mergePersona(next);
    await this.persistSetting(PERSONA_CONFIG_KEY, normalized, 'Failed to save agent persona.');
    this.persona.set(normalized);
    this.aiSettingsVersion.update((v) => v + 1);
  }

  async saveHumanizer(next: HumanizerConfig): Promise<void> {
    const normalized = this.mergeHumanizer(next);
    await this.persistSetting(HUMANIZER_CONFIG_KEY, normalized, 'Failed to save humanizer config.');
    this.humanizer.set(normalized);
    this.aiSettingsVersion.update((v) => v + 1);
  }

  async saveEngineOverrides(next: EngineOverridesConfig): Promise<void> {
    const normalized = this.mergeEngineOverrides(next);
    await this.persistSetting(
      ENGINE_OVERRIDES_KEY,
      normalized,
      'Failed to save engine overrides.',
    );
    this.engineOverrides.set(normalized);
    this.aiSettingsVersion.update((v) => v + 1);
  }

  async resetEngineOverrides(): Promise<void> {
    await this.saveEngineOverrides(DEFAULT_ENGINE_OVERRIDES);
  }

  async saveMemGpt(next: MemGptConfig): Promise<void> {
    const normalized = this.mergeMemGpt(next);
    await this.persistSetting(MEMGPT_CONFIG_KEY, normalized, 'Failed to save MemGPT settings.');
    this.memGpt.set(normalized);
  }

  async resetAllCustomizations(): Promise<void> {
    this.isSaving.set(true);
    this.error.set(null);
    try {
      if (this.isBrowser && this.hasIndexedDb()) {
        await Promise.all([
          this.writeToStore(PERSONA_CONFIG_KEY, DEFAULT_AGENT_PERSONA),
          this.writeToStore(HUMANIZER_CONFIG_KEY, DEFAULT_HUMANIZER_CONFIG),
          this.writeToStore(ENGINE_OVERRIDES_KEY, DEFAULT_ENGINE_OVERRIDES),
        ]);
      }
      this.persona.set(DEFAULT_AGENT_PERSONA);
      this.humanizer.set(DEFAULT_HUMANIZER_CONFIG);
      this.engineOverrides.set(DEFAULT_ENGINE_OVERRIDES);
      this.aiSettingsVersion.update((v) => v + 1);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to reset customizations in IndexedDB.';
      this.error.set(message);
      throw err;
    } finally {
      this.isSaving.set(false);
    }
  }

  private async persistSetting(key: string, value: unknown, fallbackError: string): Promise<void> {
    this.isSaving.set(true);
    this.error.set(null);
    try {
      if (this.isBrowser && this.hasIndexedDb()) {
        await this.writeToStore(key, value);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : fallbackError;
      this.error.set(message);
      throw err;
    } finally {
      this.isSaving.set(false);
    }
  }

  async exportSettings(): Promise<Omit<SettingsBackup, 'theme'>> {
    if (!this.isLoaded()) {
      await this.loadSettings();
    }
    return {
      experimentalGemma4BuiltIn: this.experimentalGemma4BuiltIn(),
      experimentalSoftwareFactory: this.experimentalSoftwareFactory(),
      kbSimilarityThreshold: this.kbSimilarityThreshold(),
      persona: this.persona(),
      humanizer: this.humanizer(),
      engineOverrides: this.engineOverrides(),
      memGpt: this.memGpt(),
    };
  }

  async restoreSettings(
    backup: Omit<SettingsBackup, 'theme'> | undefined,
    mode: RestoreMode,
  ): Promise<void> {
    if (!backup && mode === 'merge') {
      return;
    }

    const nextExperimental =
      backup?.experimentalGemma4BuiltIn !== undefined
        ? backup.experimentalGemma4BuiltIn === true
        : mode === 'replace'
          ? false
          : this.experimentalGemma4BuiltIn();

    const nextSoftwareFactory =
      backup?.experimentalSoftwareFactory !== undefined
        ? backup.experimentalSoftwareFactory === true
        : mode === 'replace'
          ? false
          : this.experimentalSoftwareFactory();

    const nextKbThreshold =
      backup?.kbSimilarityThreshold !== undefined
        ? this.normalizeKbThreshold(backup.kbSimilarityThreshold)
        : mode === 'replace'
          ? DEFAULT_KB_SIMILARITY_THRESHOLD
          : this.kbSimilarityThreshold();

    const nextPersona =
      backup?.persona !== undefined
        ? this.mergePersona(backup.persona)
        : mode === 'replace'
          ? DEFAULT_AGENT_PERSONA
          : this.persona();

    const nextHumanizer =
      backup?.humanizer !== undefined
        ? this.mergeHumanizer(backup.humanizer)
        : mode === 'replace'
          ? DEFAULT_HUMANIZER_CONFIG
          : this.humanizer();

    const nextEngineOverrides =
      backup?.engineOverrides !== undefined
        ? this.mergeEngineOverrides(backup.engineOverrides)
        : mode === 'replace'
          ? DEFAULT_ENGINE_OVERRIDES
          : this.engineOverrides();

    const nextMemGpt =
      backup?.memGpt !== undefined
        ? this.mergeMemGpt(backup.memGpt)
        : mode === 'replace'
          ? DEFAULT_MEMGPT_CONFIG
          : this.memGpt();

    this.isSaving.set(true);
    this.error.set(null);

    try {
      if (this.isBrowser && this.hasIndexedDb()) {
        await this.writeEntriesToStore([
          [EXPERIMENTAL_GEMMA4_KEY, nextExperimental],
          [EXPERIMENTAL_SOFTWARE_FACTORY_KEY, nextSoftwareFactory],
          [KB_SIMILARITY_THRESHOLD_KEY, nextKbThreshold],
          [PERSONA_CONFIG_KEY, nextPersona],
          [HUMANIZER_CONFIG_KEY, nextHumanizer],
          [ENGINE_OVERRIDES_KEY, nextEngineOverrides],
          [MEMGPT_CONFIG_KEY, nextMemGpt],
        ]);
      }

      this.experimentalGemma4BuiltIn.set(nextExperimental);
      this.experimentalSoftwareFactory.set(nextSoftwareFactory);
      this.kbSimilarityThreshold.set(nextKbThreshold);
      this.persona.set(nextPersona);
      this.humanizer.set(nextHumanizer);
      this.engineOverrides.set(nextEngineOverrides);
      this.memGpt.set(nextMemGpt);
      this.aiSettingsVersion.update((v) => v + 1);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to restore settings to IndexedDB.';
      this.error.set(message);
      throw err;
    } finally {
      this.isSaving.set(false);
    }
  }

  private mergePersona(raw?: Partial<AgentPersona>): AgentPersona {
    if (!raw || typeof raw !== 'object') return DEFAULT_AGENT_PERSONA;
    return {
      name: raw.name?.trim() || DEFAULT_AGENT_PERSONA.name,
      role: raw.role?.trim() || DEFAULT_AGENT_PERSONA.role,
      identityStatement:
        raw.identityStatement?.trim() || DEFAULT_AGENT_PERSONA.identityStatement,
    };
  }

  private mergeHumanizer(raw?: Partial<HumanizerConfig>): HumanizerConfig {
    if (!raw || typeof raw !== 'object') return DEFAULT_HUMANIZER_CONFIG;
    return {
      ...DEFAULT_HUMANIZER_CONFIG,
      ...raw,
      bannedPhrases: Array.isArray(raw.bannedPhrases)
        ? raw.bannedPhrases
        : DEFAULT_HUMANIZER_CONFIG.bannedPhrases,
    };
  }

  private mergeMemGpt(raw?: Partial<MemGptConfig>): MemGptConfig {
    if (!raw || typeof raw !== 'object') return DEFAULT_MEMGPT_CONFIG;
    const validModes = ['off', 'memgpt', 'mem0', 'hybrid'] as const;
    const mode =
      raw.mode && validModes.includes(raw.mode)
        ? raw.mode
        : raw.enabled === true
          ? 'memgpt'
          : 'off';
    return {
      mode,
      enabled: mode !== 'off',
      warnRatio:
        typeof raw.warnRatio === 'number' && raw.warnRatio > 0.2 && raw.warnRatio < 1
          ? raw.warnRatio
          : DEFAULT_MEMGPT_CONFIG.warnRatio,
      evictRatio:
        typeof raw.evictRatio === 'number' && raw.evictRatio > 0.4 && raw.evictRatio <= 1
          ? raw.evictRatio
          : DEFAULT_MEMGPT_CONFIG.evictRatio,
      maxHeartbeats:
        typeof raw.maxHeartbeats === 'number' && raw.maxHeartbeats >= 1 && raw.maxHeartbeats <= 10
          ? Math.round(raw.maxHeartbeats)
          : DEFAULT_MEMGPT_CONFIG.maxHeartbeats,
      maxContextTokens:
        typeof raw.maxContextTokens === 'number' && raw.maxContextTokens >= 2048
          ? Math.round(raw.maxContextTokens)
          : DEFAULT_MEMGPT_CONFIG.maxContextTokens,
      autoExtract: raw.autoExtract !== false,
      mem0BatchTurnInterval:
        typeof raw.mem0BatchTurnInterval === 'number' &&
        raw.mem0BatchTurnInterval >= 1 &&
        raw.mem0BatchTurnInterval <= 50
          ? Math.round(raw.mem0BatchTurnInterval)
          : DEFAULT_MEMGPT_CONFIG.mem0BatchTurnInterval,
      mem0PreferBuiltInAi: raw.mem0PreferBuiltInAi !== false,
      mem0MaxGraphHops:
        typeof raw.mem0MaxGraphHops === 'number' &&
        raw.mem0MaxGraphHops >= 1 &&
        raw.mem0MaxGraphHops <= 3
          ? Math.round(raw.mem0MaxGraphHops)
          : DEFAULT_MEMGPT_CONFIG.mem0MaxGraphHops,
    };
  }

  private mergeEngineOverrides(raw?: Partial<EngineOverridesConfig>): EngineOverridesConfig {
    if (!raw || typeof raw !== 'object') return DEFAULT_ENGINE_OVERRIDES;
    return {
      builtInAi: {
        ...DEFAULT_ENGINE_OVERRIDES.builtInAi,
        ...(raw.builtInAi ?? {}),
      },
      litertE2b: {
        ...DEFAULT_ENGINE_OVERRIDES.litertE2b,
        ...(raw.litertE2b ?? {}),
      },
      litertE4b: {
        ...DEFAULT_ENGINE_OVERRIDES.litertE4b,
        ...(raw.litertE4b ?? {}),
      },
    };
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

  private async writeEntriesToStore(entries: readonly (readonly [string, unknown])[]): Promise<void> {
    const db = await this.openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SETTINGS_STORE_NAME, 'readwrite');
        const store = tx.objectStore(SETTINGS_STORE_NAME);
        for (const [key, value] of entries) {
          if (key === HF_TOKEN_KEY || key === OPENALEX_API_KEY_KEY || key === SANDBOX_API_KEY_KEY) {
            continue;
          }
          store.put(value, key);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB batch write failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB batch write aborted.'));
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
