import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  InjectionToken,
  signal,
} from '@angular/core';
import { DEFAULT_SANDBOX_BRIDGE_URL, SettingsService } from '../settings.service';
import type { FactoryHarnessService } from './factory-harness.service';
import type {
  FactoryDocChunkInput,
  FactoryFileRecord,
  SandboxBridgeStatus,
  SandboxCommandChunk,
  SandboxCommandOptions,
  SandboxCommandResult,
  SandboxCrawlResult,
  SandboxHealthSummary,
  SandboxPtyOptions,
  SandboxPtySession,
  SandboxSearchResult,
  SandboxServiceInfo,
  SandboxServiceState,
  SandboxSessionInfo,
} from './factory.types';

export type SandboxFetchFn = typeof fetch;

export interface SandboxWebSocketLike {
  readonly readyState: number;
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (ev: any) => void): void;
  removeEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (ev: any) => void,
  ): void;
}

export type SandboxWebSocketCtor = new (url: string) => SandboxWebSocketLike;

export const SANDBOX_FETCH_FN = new InjectionToken<SandboxFetchFn>('SANDBOX_FETCH_FN');
export const SANDBOX_WEBSOCKET_CTOR = new InjectionToken<SandboxWebSocketCtor>(
  'SANDBOX_WEBSOCKET_CTOR',
);

export const DEFAULT_SANDBOX_IMAGES = {
  node: 'node:22-slim',
  python: 'python:3.12-slim',
  rust: 'rust:1.85-slim',
  fallback: 'ubuntu:24.04',
} as const;

const HEALTH_CACHE_TTL_MS = 15_000;
const SESSION_TTL_SECONDS = 1800;
const SESSION_RENEW_INTERVAL_MS = 5 * 60_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 60_000;
const EXECD_PORT = 44772;
const WORKSPACE_ROOT = '/workspace';
const SANDBOX_READY_POLL_MS = 250;
const SANDBOX_READY_MAX_WAIT_MS = 90_000;
const WS_OPEN_STATE = 1;

interface InternalSandboxSession {
  readonly projectId: string;
  readonly sandboxId: string;
  readonly image: string;
  readonly createdAt: number;
  lastUsedAt: number;
  execdToken?: string;
  readonly syncedHashes: Map<string, string>;
}

interface RawServicesResponse {
  readonly services?: readonly {
    readonly id?: string;
    readonly display_name?: string;
    readonly state?: string;
    readonly proxy_path?: string;
    readonly supports_websocket?: boolean;
  }[];
  readonly docker_connected?: boolean;
}

/**
 * Deterministic fast 64-bit (dual 32-bit FNV-1a) content hash for incremental file sync.
 */
export function hashFileContent(content: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Normalizes a project-relative VFS path into a safe path under `/workspace`.
 */
export function normalizeSandboxWorkspacePath(rawPath: string): string {
  const cleaned = rawPath.replaceAll('\\', '/').replace(/^\/+/, '').trim();
  if (!cleaned) {
    throw new Error('File path must not be empty.');
  }
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.some((seg) => seg === '..' || seg === '.')) {
    throw new Error(`Unsafe file path rejected: "${rawPath}"`);
  }
  return `${WORKSPACE_ROOT}/${segments.join('/')}`;
}

/**
 * Resolves the default Docker image for a project based on its files and optional override.
 */
export function resolveSandboxImage(
  files: readonly Pick<FactoryFileRecord, 'path' | 'language'>[],
  imageOverride?: string,
): string {
  const override = imageOverride?.trim();
  if (override) {
    return override;
  }

  let nodeScore = 0;
  let pythonScore = 0;
  let rustScore = 0;

  for (const file of files) {
    const lowerPath = file.path.toLowerCase();
    const lang = file.language.toLowerCase();

    if (lowerPath.endsWith('cargo.toml') || lowerPath.endsWith('.rs') || lang === 'rust') {
      rustScore += lowerPath.endsWith('cargo.toml') ? 5 : 1;
    } else if (
      lowerPath.endsWith('package.json') ||
      lowerPath.endsWith('tsconfig.json') ||
      lowerPath.endsWith('.ts') ||
      lowerPath.endsWith('.tsx') ||
      lowerPath.endsWith('.js') ||
      lowerPath.endsWith('.mjs') ||
      lang === 'typescript' ||
      lang === 'tsx' ||
      lang === 'javascript'
    ) {
      nodeScore += lowerPath.endsWith('package.json') ? 5 : 1;
    } else if (
      lowerPath.endsWith('pyproject.toml') ||
      lowerPath.endsWith('requirements.txt') ||
      lowerPath.endsWith('.py') ||
      lang === 'python'
    ) {
      pythonScore += lowerPath.endsWith('pyproject.toml') || lowerPath.endsWith('requirements.txt') ? 5 : 1;
    }
  }

  if (rustScore > 0 && rustScore >= nodeScore && rustScore >= pythonScore) {
    return DEFAULT_SANDBOX_IMAGES.rust;
  }
  if (nodeScore > 0 && nodeScore >= pythonScore) {
    return DEFAULT_SANDBOX_IMAGES.node;
  }
  if (pythonScore > 0) {
    return DEFAULT_SANDBOX_IMAGES.python;
  }
  return DEFAULT_SANDBOX_IMAGES.fallback;
}

/**
 * Splits fetched Markdown documentation into bounded chunks for PGlite `factory_docs` ingestion.
 */
export function chunkMarkdownForDocs(
  url: string,
  title: string,
  markdown: string,
  maxChunkChars = 1600,
): readonly FactoryDocChunkInput[] {
  const normalized = markdown.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return [];
  }

  const sections = normalized.split(/\n(?=#{1,3}\s+)/);
  const chunks: FactoryDocChunkInput[] = [];
  let buffer = '';

  const flush = (): void => {
    const trimmed = buffer.trim();
    if (!trimmed) return;
    chunks.push({
      url,
      title,
      chunkIndex: chunks.length,
      content: trimmed,
    });
    buffer = '';
  };

  for (const section of sections) {
    if (section.length <= maxChunkChars) {
      if (buffer.length + section.length + 2 > maxChunkChars) {
        flush();
      }
      buffer = buffer ? `${buffer}\n\n${section}` : section;
      continue;
    }

    flush();
    const paragraphs = section.split(/\n{2,}/);
    for (const para of paragraphs) {
      if (para.length <= maxChunkChars) {
        if (buffer.length + para.length + 2 > maxChunkChars) {
          flush();
        }
        buffer = buffer ? `${buffer}\n\n${para}` : para;
      } else {
        flush();
        for (let offset = 0; offset < para.length; offset += maxChunkChars) {
          chunks.push({
            url,
            title,
            chunkIndex: chunks.length,
            content: para.slice(offset, offset + maxChunkChars).trim(),
          });
        }
      }
    }
  }

  flush();
  return chunks;
}

/**
 * HTTP / SSE / WebSocket client for the local `buddhi-ai-sandbox` daemon:
 * - Service discovery (`/api/v1/services`)
 * - OpenSandbox container lifecycle, incremental VFS sync, streaming SSE command exec, and WS PTY
 * - SearXNG metasearch (`/proxy/searxng/search`) and Crawl4AI Markdown extraction (`/proxy/crawl4ai/md`)
 */
@Injectable({ providedIn: 'root' })
export class SandboxBridgeService {
  private readonly settings = inject(SettingsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fetchFn: SandboxFetchFn =
    inject(SANDBOX_FETCH_FN, { optional: true }) ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  private readonly wsCtor: SandboxWebSocketCtor | null =
    inject(SANDBOX_WEBSOCKET_CTOR, { optional: true }) ??
    (typeof WebSocket !== 'undefined' ? (WebSocket as unknown as SandboxWebSocketCtor) : null);

  readonly health = signal<SandboxHealthSummary | null>(null);
  readonly status = computed<SandboxBridgeStatus>(() => this.health()?.status ?? 'unknown');
  readonly isSandboxReady = computed(() => this.health()?.opensandboxReady ?? false);
  readonly isSearchReady = computed(() => this.health()?.searxngReady ?? false);
  readonly isCrawlReady = computed(() => this.health()?.crawl4aiReady ?? false);

  private readonly sessions = new Map<string, InternalSandboxSession>();

  constructor() {
    this.destroyRef.onDestroy(() => {
      void this.destroyAllSessions();
    });
  }

  getBridgeUrl(): string {
    const configured = this.settings.localComputeBridgeUrl().trim();
    return (configured || DEFAULT_SANDBOX_BRIDGE_URL).replace(/\/+$/, '');
  }

  getApiKey(): string {
    return this.settings.sandboxApiKey().trim();
  }

  getActiveSession(projectId: string): SandboxSessionInfo | null {
    const s = this.sessions.get(projectId);
    if (!s) return null;
    return {
      projectId: s.projectId,
      sandboxId: s.sandboxId,
      image: s.image,
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
      execdToken: s.execdToken,
    };
  }

  /**
   * Probes `GET {bridgeUrl}/api/v1/services` to discover whether `opensandbox`, `crawl4ai`,
   * and `searxng` are running. Caches the result for 15 seconds unless `force: true`.
   */
  async checkHealth(options?: { readonly force?: boolean; readonly signal?: AbortSignal }): Promise<SandboxHealthSummary> {
    const cached = this.health();
    const bridgeUrl = this.getBridgeUrl();
    if (
      !options?.force &&
      cached &&
      cached.bridgeUrl === bridgeUrl &&
      Date.now() - cached.checkedAt < HEALTH_CACHE_TTL_MS
    ) {
      return cached;
    }

    const checkedAt = Date.now();
    try {
      const resp = await this.fetchFn(`${bridgeUrl}/api/v1/services`, {
        method: 'GET',
        headers: this.buildAuthHeaders({ Accept: 'application/json' }),
        signal: options?.signal,
      });

      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        const summary: SandboxHealthSummary = {
          status: 'disconnected',
          bridgeUrl,
          dockerConnected: false,
          services: [],
          opensandboxReady: false,
          crawl4aiReady: false,
          searxngReady: false,
          checkedAt,
          error: `Bridge responded with HTTP ${resp.status}${text ? `: ${text.slice(0, 160)}` : ''}`,
        };
        this.health.set(summary);
        return summary;
      }

      const data = (await resp.json()) as RawServicesResponse;
      const services: SandboxServiceInfo[] = (data.services ?? []).map((svc) => ({
        id: String(svc.id ?? ''),
        displayName: String(svc.display_name ?? svc.id ?? ''),
        state: (String(svc.state ?? 'not_installed') as SandboxServiceState),
        proxyPath: String(svc.proxy_path ?? `/proxy/${svc.id ?? ''}`),
        supportsWebsocket: Boolean(svc.supports_websocket),
      }));

      const opensandboxReady = services.some((s) => s.id === 'opensandbox' && s.state === 'running');
      const crawl4aiReady = services.some((s) => s.id === 'crawl4ai' && s.state === 'running');
      const searxngReady = services.some((s) => s.id === 'searxng' && s.state === 'running');

      const summary: SandboxHealthSummary = {
        status: opensandboxReady ? 'ready' : 'reachable_no_sandbox',
        bridgeUrl,
        dockerConnected: Boolean(data.docker_connected),
        services,
        opensandboxReady,
        crawl4aiReady,
        searxngReady,
        checkedAt,
      };
      this.health.set(summary);
      return summary;
    } catch (err) {
      const summary: SandboxHealthSummary = {
        status: 'disconnected',
        bridgeUrl,
        dockerConnected: false,
        services: [],
        opensandboxReady: false,
        crawl4aiReady: false,
        searxngReady: false,
        checkedAt,
        error: err instanceof Error ? err.message : String(err),
      };
      this.health.set(summary);
      return summary;
    }
  }

  /**
   * Ensures a reusable OpenSandbox container exists for `projectId` with the requested `image`.
   */
  async ensureSession(
    projectId: string,
    image: string,
    signal?: AbortSignal,
  ): Promise<SandboxSessionInfo> {
    const existing = this.sessions.get(projectId);
    if (existing && existing.image === image) {
      if (Date.now() - existing.lastUsedAt > SESSION_RENEW_INTERVAL_MS) {
        await this.renewSessionTtl(existing.sandboxId, signal).catch(() => undefined);
      }
      existing.lastUsedAt = Date.now();
      return this.toSessionInfo(existing);
    }

    if (existing && existing.image !== image) {
      await this.destroySession(projectId);
    }

    const created = await this.createSandboxContainer(projectId, image, signal);
    this.sessions.set(projectId, created);
    return this.toSessionInfo(created);
  }

  /**
   * Destroys the active OpenSandbox container for `projectId` and clears its sync cache.
   */
  async destroySession(projectId: string): Promise<void> {
    const existing = this.sessions.get(projectId);
    this.sessions.delete(projectId);
    if (!existing) return;

    const bridgeUrl = this.getBridgeUrl();
    try {
      await this.fetchFn(
        `${bridgeUrl}/proxy/opensandbox/v1/sandboxes/${encodeURIComponent(existing.sandboxId)}`,
        {
          method: 'DELETE',
          headers: this.buildAuthHeaders(),
        },
      );
    } catch {
      // Best-effort cleanup
    }
  }

  async destroyAllSessions(): Promise<void> {
    const projectIds = Array.from(this.sessions.keys());
    await Promise.all(projectIds.map((id) => this.destroySession(id)));
  }

  /**
   * Incrementally syncs `factory_files` into `/workspace` inside the project's OpenSandbox container.
   * Only modified/added files are uploaded; removed files are deleted.
   * Automatically recreates the container and performs a full sync if the container was evicted (404/410).
   */
  async syncFiles(
    projectId: string,
    files: readonly Pick<FactoryFileRecord, 'path' | 'language' | 'content'>[],
    options?: { readonly imageOverride?: string; readonly signal?: AbortSignal },
  ): Promise<{
    readonly sandboxId: string;
    readonly uploaded: readonly string[];
    readonly deleted: readonly string[];
    readonly skipped: number;
  }> {
    const image = resolveSandboxImage(files, options?.imageOverride);
    await this.ensureSession(projectId, image, options?.signal);

    try {
      return await this.syncFilesOnce(projectId, files, options?.signal);
    } catch (err) {
      if (isContainerEvictedError(err)) {
        this.sessions.delete(projectId);
        await this.ensureSession(projectId, image, options?.signal);
        return this.syncFilesOnce(projectId, files, options?.signal);
      }
      throw err;
    }
  }

  /**
   * Executes a shell command inside the project's OpenSandbox container via streaming SSE
   * (`POST /proxy/opensandbox/v1/sandboxes/{id}/proxy/44772/command`).
   */
  async executeCommand(
    projectId: string,
    command: string,
    options?: SandboxCommandOptions,
  ): Promise<SandboxCommandResult> {
    const existing = this.sessions.get(projectId);
    const image = options?.imageOverride?.trim() || existing?.image || DEFAULT_SANDBOX_IMAGES.fallback;
    await this.ensureSession(projectId, image, options?.signal);

    try {
      return await this.executeCommandOnce(projectId, command, options);
    } catch (err) {
      if (isContainerEvictedError(err)) {
        this.sessions.delete(projectId);
        await this.ensureSession(projectId, image, options?.signal);
        return this.executeCommandOnce(projectId, command, options);
      }
      throw err;
    }
  }

  /**
   * Opens an interactive WebSocket PTY session to the project's OpenSandbox container.
   * Uses `?api_key=<key>` query parameter auth because browser WebSockets cannot set custom headers.
   */
  async openPtySession(
    projectId: string,
    options?: SandboxPtyOptions,
  ): Promise<SandboxPtySession> {
    if (!this.wsCtor) {
      throw new Error('WebSocket is not available in this runtime environment.');
    }

    const existing = this.sessions.get(projectId);
    const image = options?.imageOverride?.trim() || existing?.image || DEFAULT_SANDBOX_IMAGES.fallback;
    const session = await this.ensureSession(projectId, image);

    const wsBase = this.getBridgeUrl().replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    const params = new URLSearchParams();
    params.set('workdir', options?.workdir ?? WORKSPACE_ROOT);
    if (options?.command) params.set('command', options.command);
    if (options?.cols) params.set('cols', String(options.cols));
    if (options?.rows) params.set('rows', String(options.rows));
    const apiKey = this.getApiKey();
    if (apiKey) params.set('api_key', apiKey);
    if (session.execdToken) params.set('token', session.execdToken);

    const wsUrl = `${wsBase}/proxy/opensandbox/v1/sandboxes/${encodeURIComponent(session.sandboxId)}/proxy/${EXECD_PORT}/command/pty?${params.toString()}`;
    const socket = new this.wsCtor(wsUrl);

    const dataListeners = new Set<(chunk: string) => void>();
    const closeListeners = new Set<(code: number, reason: string) => void>();

    socket.addEventListener('message', (event: MessageEvent) => {
      const text = typeof event.data === 'string' ? event.data : String(event.data ?? '');
      for (const listener of dataListeners) {
        listener(text);
      }
    });

    socket.addEventListener('close', (event: CloseEvent) => {
      for (const listener of closeListeners) {
        listener(event.code ?? 1000, event.reason ?? '');
      }
    });

    return {
      sandboxId: session.sandboxId,
      isOpen: () => socket.readyState === WS_OPEN_STATE,
      sendInput: (data: string) => {
        if (socket.readyState === WS_OPEN_STATE) {
          socket.send(data);
        }
      },
      resize: (cols: number, rows: number) => {
        if (socket.readyState === WS_OPEN_STATE) {
          socket.send(JSON.stringify({ type: 'resize', cols, rows }));
        }
      },
      onData: (listener) => {
        dataListeners.add(listener);
        return () => dataListeners.delete(listener);
      },
      onClose: (listener) => {
        closeListeners.add(listener);
        return () => closeListeners.delete(listener);
      },
      close: () => {
        socket.close(1000, 'client_closed');
      },
    };
  }

  /**
   * Queries SearXNG via `/proxy/searxng/search?format=json`.
   */
  async searchWeb(
    query: string,
    maxResults = 5,
    signal?: AbortSignal,
  ): Promise<readonly SandboxSearchResult[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const bridgeUrl = this.getBridgeUrl();
    const url = `${bridgeUrl}/proxy/searxng/search?q=${encodeURIComponent(trimmed)}&format=json`;
    const resp = await this.fetchFn(url, {
      method: 'GET',
      headers: this.buildAuthHeaders({ Accept: 'application/json' }),
      signal,
    });

    if (!resp.ok) {
      throw new Error(`SearXNG search failed with HTTP ${resp.status}.`);
    }

    const data = (await resp.json()) as {
      readonly results?: readonly {
        readonly title?: string;
        readonly url?: string;
        readonly content?: string;
        readonly snippet?: string;
        readonly engine?: string;
      }[];
    };

    return (data.results ?? [])
      .filter((r) => Boolean(r.url))
      .slice(0, Math.max(1, Math.min(20, maxResults)))
      .map((r) => ({
        title: String(r.title ?? r.url ?? ''),
        url: String(r.url ?? ''),
        snippet: String(r.content ?? r.snippet ?? ''),
        engine: r.engine ? String(r.engine) : undefined,
      }));
  }

  /**
   * Extracts clean LLM-friendly Markdown from a URL via Crawl4AI (`/proxy/crawl4ai/md`).
   */
  async crawlMarkdown(url: string, signal?: AbortSignal): Promise<SandboxCrawlResult> {
    const bridgeUrl = this.getBridgeUrl();
    const resp = await this.fetchFn(`${bridgeUrl}/proxy/crawl4ai/md`, {
      method: 'POST',
      headers: this.buildAuthHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify({ url }),
      signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        url,
        title: url,
        markdown: '',
        success: false,
        error: `Crawl4AI failed with HTTP ${resp.status}${errText ? `: ${errText.slice(0, 160)}` : ''}`,
      };
    }

    const data = (await resp.json()) as Record<string, unknown>;
    const markdown = extractCrawlMarkdown(data);
    const title = extractCrawlTitle(data, url);

    return {
      url,
      title,
      markdown,
      success: markdown.length > 0,
      error: markdown.length > 0 ? undefined : 'Crawl4AI returned empty markdown content.',
    };
  }

  /**
   * Searches docs with SearXNG, crawls top pages via Crawl4AI, chunks the Markdown,
   * and persists chunks into the project's isolated PGlite `factory_docs` store.
   */
  async ingestDocsForProject(
    projectId: string,
    query: string,
    harness: Pick<FactoryHarnessService, 'upsertDocs'>,
    options?: { readonly maxResults?: number; readonly signal?: AbortSignal },
  ): Promise<{
    readonly searched: readonly SandboxSearchResult[];
    readonly crawledUrls: readonly string[];
    readonly upsertedChunks: number;
  }> {
    const maxResults = Math.max(1, Math.min(3, options?.maxResults ?? 2));
    const searched = await this.searchWeb(query, maxResults, options?.signal);
    const allChunks: FactoryDocChunkInput[] = [];
    const crawledUrls: string[] = [];

    for (const hit of searched.slice(0, maxResults)) {
      const crawled = await this.crawlMarkdown(hit.url, options?.signal);
      if (!crawled.success || !crawled.markdown) continue;
      crawledUrls.push(hit.url);
      const chunks = chunkMarkdownForDocs(hit.url, crawled.title || hit.title, crawled.markdown);
      allChunks.push(...chunks);
    }

    if (allChunks.length === 0) {
      return { searched, crawledUrls, upsertedChunks: 0 };
    }

    const res = await harness.upsertDocs(projectId, allChunks);
    return {
      searched,
      crawledUrls,
      upsertedChunks: res.upsertedCount,
    };
  }

  private async syncFilesOnce(
    projectId: string,
    files: readonly Pick<FactoryFileRecord, 'path' | 'language' | 'content'>[],
    signal?: AbortSignal,
  ): Promise<{
    readonly sandboxId: string;
    readonly uploaded: readonly string[];
    readonly deleted: readonly string[];
    readonly skipped: number;
  }> {
    const session = this.sessions.get(projectId);
    if (!session) {
      throw new Error(`No active sandbox session for project "${projectId}".`);
    }

    const currentMap = new Map<string, { readonly workspacePath: string; readonly content: string; readonly hash: string }>();
    for (const file of files) {
      const workspacePath = normalizeSandboxWorkspacePath(file.path);
      currentMap.set(workspacePath, {
        workspacePath,
        content: file.content,
        hash: hashFileContent(file.content),
      });
    }

    const toUpload: { readonly workspacePath: string; readonly content: string; readonly hash: string }[] = [];
    let skipped = 0;
    for (const entry of currentMap.values()) {
      if (session.syncedHashes.get(entry.workspacePath) === entry.hash) {
        skipped++;
      } else {
        toUpload.push(entry);
      }
    }

    const toDelete: string[] = [];
    for (const prevPath of session.syncedHashes.keys()) {
      if (!currentMap.has(prevPath)) {
        toDelete.push(prevPath);
      }
    }

    const bridgeUrl = this.getBridgeUrl();
    const execdBase = `${bridgeUrl}/proxy/opensandbox/v1/sandboxes/${encodeURIComponent(session.sandboxId)}/proxy/${EXECD_PORT}`;

    if (toUpload.length > 0) {
      const { contentType, body } = buildOpenSandboxMultipartBody(toUpload);

      const resp = await this.fetchFn(`${execdBase}/files/upload`, {
        method: 'POST',
        headers: this.buildExecdHeaders(session.execdToken, {
          'Content-Type': contentType,
        }),
        body: body as unknown as BodyInit,
        signal,
      });

      if (!resp.ok) {
        throw createHttpError(resp.status, await resp.text().catch(() => ''), 'OpenSandbox file upload failed');
      }

      for (const entry of toUpload) {
        session.syncedHashes.set(entry.workspacePath, entry.hash);
      }
    }

    if (toDelete.length > 0) {
      for (const path of toDelete) {
        const resp = await this.fetchFn(
          `${execdBase}/files?path=${encodeURIComponent(path)}`,
          {
            method: 'DELETE',
            headers: this.buildExecdHeaders(session.execdToken),
            signal,
          },
        );
        if (!resp.ok && resp.status !== 404) {
          throw createHttpError(resp.status, await resp.text().catch(() => ''), 'OpenSandbox file delete failed');
        }
        session.syncedHashes.delete(path);
      }
    }

    session.lastUsedAt = Date.now();
    return {
      sandboxId: session.sandboxId,
      uploaded: toUpload.map((e) => e.workspacePath),
      deleted: toDelete,
      skipped,
    };
  }

  private async executeCommandOnce(
    projectId: string,
    command: string,
    options?: SandboxCommandOptions,
  ): Promise<SandboxCommandResult> {
    const session = this.sessions.get(projectId);
    if (!session) {
      throw new Error(`No active sandbox session for project "${projectId}".`);
    }

    const started = performance.now();
    const timeoutMs = options?.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = (): void => controller.abort();
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const bridgeUrl = this.getBridgeUrl();
    const url = `${bridgeUrl}/proxy/opensandbox/v1/sandboxes/${encodeURIComponent(session.sandboxId)}/proxy/${EXECD_PORT}/command`;

    try {
      const resp = await this.fetchFn(url, {
        method: 'POST',
        headers: this.buildExecdHeaders(session.execdToken, {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        }),
        body: JSON.stringify({
          command,
          workdir: options?.workdir ?? WORKSPACE_ROOT,
          env: options?.env,
          timeout: Math.max(1, Math.ceil(timeoutMs / 1000)),
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        throw createHttpError(resp.status, await resp.text().catch(() => ''), 'OpenSandbox command execution failed');
      }

      const contentType = resp.headers.get('content-type')?.toLowerCase() ?? '';
      let stdout = '';
      let stderr = '';
      let exitCode = 0;

      if (contentType.includes('application/json')) {
        const payload = (await resp.json()) as Record<string, unknown>;
        stdout = String(payload['stdout'] ?? '');
        stderr = String(payload['stderr'] ?? '');
        exitCode = Number(payload['exit_code'] ?? payload['exitCode'] ?? 0);
        if (stdout) {
          options?.onChunk?.({ stream: 'stdout', data: stdout, timestamp: Date.now() });
        }
        if (stderr) {
          options?.onChunk?.({ stream: 'stderr', data: stderr, timestamp: Date.now() });
        }
      } else if (resp.body) {
        const parsed = await this.readSseCommandStream(resp.body, options?.onChunk);
        stdout = parsed.stdout;
        stderr = parsed.stderr;
        exitCode = parsed.exitCode;
      } else {
        const raw = await resp.text();
        const parsed = parseSsePayloadBuffer(raw, options?.onChunk);
        stdout = parsed.stdout;
        stderr = parsed.stderr;
        exitCode = parsed.exitCode;
      }

      session.lastUsedAt = Date.now();
      return {
        exitCode,
        stdout,
        stderr,
        durationMs: Math.round(performance.now() - started),
        timedOut: false,
        sandboxId: session.sandboxId,
      };
    } catch (err) {
      if (timedOut) {
        return {
          exitCode: 124,
          stdout: '',
          stderr: `Command timed out after ${Math.round(timeoutMs / 1000)}s.`,
          durationMs: Math.round(performance.now() - started),
          timedOut: true,
          sandboxId: session.sandboxId,
        };
      }
      throw err;
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  private async readSseCommandStream(
    body: ReadableStream<Uint8Array>,
    onChunk?: (chunk: SandboxCommandChunk) => void,
  ): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const state = { stdout: '', stderr: '', exitCode: 0 };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary = findSseBoundary(buffer);
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary.length);
          applySseFrame(frame, state, onChunk);
          boundary = findSseBoundary(buffer);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        applySseFrame(buffer, state, onChunk);
      }
    } finally {
      reader.releaseLock();
    }

    return state;
  }

  private async createSandboxContainer(
    projectId: string,
    image: string,
    signal?: AbortSignal,
  ): Promise<InternalSandboxSession> {
    const bridgeUrl = this.getBridgeUrl();
    const resp = await this.fetchFn(`${bridgeUrl}/proxy/opensandbox/v1/sandboxes`, {
      method: 'POST',
      headers: this.buildAuthHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify({
        image: { uri: image },
        timeout: SESSION_TTL_SECONDS,
        entrypoint: ['/bin/sh', '-c', 'sleep infinity'],
        resourceLimits: {
          cpu: '1',
          memory: '1Gi',
        },
        metadata: { projectId, source: 'buddhi-ai-factory' },
      }),
      signal,
    });

    if (!resp.ok) {
      throw createHttpError(resp.status, await resp.text().catch(() => ''), 'Failed to create OpenSandbox container');
    }

    const created = (await resp.json()) as Record<string, unknown>;
    const sandboxId = String(created['id'] ?? created['sandboxId'] ?? '');
    if (!sandboxId) {
      throw new Error('OpenSandbox create response did not include a sandbox ID.');
    }

    const initialState = extractSandboxState(created);
    if (initialState && initialState !== 'running') {
      await this.waitForSandboxRunning(sandboxId, signal);
    }

    const execdToken = await this.resolveExecdToken(sandboxId, signal).catch(() => undefined);
    const now = Date.now();
    return {
      projectId,
      sandboxId,
      image,
      createdAt: now,
      lastUsedAt: now,
      execdToken,
      syncedHashes: new Map<string, string>(),
    };
  }

  private async waitForSandboxRunning(sandboxId: string, signal?: AbortSignal): Promise<void> {
    const bridgeUrl = this.getBridgeUrl();
    const deadline = Date.now() + SANDBOX_READY_MAX_WAIT_MS;

    while (Date.now() < deadline) {
      if (signal?.aborted) {
        throw new DOMException('Sandbox startup aborted.', 'AbortError');
      }
      const resp = await this.fetchFn(
        `${bridgeUrl}/proxy/opensandbox/v1/sandboxes/${encodeURIComponent(sandboxId)}`,
        {
          method: 'GET',
          headers: this.buildAuthHeaders({ Accept: 'application/json' }),
          signal,
        },
      );
      if (resp.ok) {
        const data = (await resp.json()) as Record<string, unknown>;
        const state = extractSandboxState(data);
        if (state === 'running') {
          return;
        }
        if (state === 'failed' || state === 'terminated' || state === 'error') {
          throw new Error(`OpenSandbox container "${sandboxId}" entered state "${state}".`);
        }
      }
      await delay(SANDBOX_READY_POLL_MS, signal);
    }
  }

  private async resolveExecdToken(
    sandboxId: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    const bridgeUrl = this.getBridgeUrl();
    const resp = await this.fetchFn(
      `${bridgeUrl}/proxy/opensandbox/v1/sandboxes/${encodeURIComponent(sandboxId)}/endpoints/${EXECD_PORT}`,
      {
        method: 'GET',
        headers: this.buildAuthHeaders({ Accept: 'application/json' }),
        signal,
      },
    );
    if (!resp.ok) return undefined;
    const data = (await resp.json()) as Record<string, unknown>;
    const headers = data['headers'];
    if (headers && typeof headers === 'object') {
      const record = headers as Record<string, unknown>;
      const token = record['X-EXECD-ACCESS-TOKEN'] ?? record['x-execd-access-token'];
      if (typeof token === 'string' && token.trim()) {
        return token.trim();
      }
    }
    if (typeof data['token'] === 'string' && data['token'].trim()) {
      return data['token'].trim();
    }
    return undefined;
  }

  private async renewSessionTtl(sandboxId: string, signal?: AbortSignal): Promise<void> {
    const bridgeUrl = this.getBridgeUrl();
    await this.fetchFn(
      `${bridgeUrl}/proxy/opensandbox/v1/sandboxes/${encodeURIComponent(sandboxId)}/renew-expiration`,
      {
        method: 'POST',
        headers: this.buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
        }),
        signal,
      },
    );
  }

  private buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = { ...(extra ?? {}) };
    const apiKey = this.getApiKey();
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }
    return headers;
  }

  private buildExecdHeaders(
    execdToken?: string,
    extra?: Record<string, string>,
  ): Record<string, string> {
    const headers = this.buildAuthHeaders(extra);
    if (execdToken) {
      headers['X-EXECD-ACCESS-TOKEN'] = execdToken;
    }
    return headers;
  }

  private toSessionInfo(s: InternalSandboxSession): SandboxSessionInfo {
    return {
      projectId: s.projectId,
      sandboxId: s.sandboxId,
      image: s.image,
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
      execdToken: s.execdToken,
    };
  }
}

function buildOpenSandboxMultipartBody(
  entries: readonly { readonly workspacePath: string; readonly content: string }[],
): { readonly contentType: string; readonly body: Uint8Array } {
  const boundary = `----BuddhiOpenSandbox${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`;
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];

  for (const entry of entries) {
    const filename = entry.workspacePath.split('/').pop() || 'file';
    const metaJson = JSON.stringify({ path: entry.workspacePath, mode: 644 });
    parts.push(
      encoder.encode(
        `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="metadata"; filename="metadata"\r\n` +
          `Content-Type: application/json\r\n\r\n` +
          `${metaJson}\r\n` +
          `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="file"; filename="${filename.replaceAll('"', '_')}"\r\n` +
          `Content-Type: application/octet-stream\r\n\r\n`,
      ),
    );
    parts.push(encoder.encode(entry.content));
    parts.push(encoder.encode('\r\n'));
  }

  parts.push(encoder.encode(`--${boundary}--\r\n`));

  const totalLength = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const body = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.byteLength;
  }

  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body,
  };
}

interface HttpStatusError extends Error {
  readonly status: number;
}

function createHttpError(status: number, body: string, prefix: string): HttpStatusError {
  const detail = body.trim().slice(0, 200);
  const err = new Error(`${prefix} (HTTP ${status})${detail ? `: ${detail}` : ''}`) as Error & {
    status: number;
  };
  err.status = status;
  return err;
}

function isContainerEvictedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const status = (err as { status?: unknown }).status;
  return status === 404 || status === 410;
}

function extractSandboxState(payload: Record<string, unknown>): string {
  const statusField = payload['status'];
  if (typeof statusField === 'string') {
    return statusField.toLowerCase();
  }
  if (statusField && typeof statusField === 'object') {
    const nested = (statusField as Record<string, unknown>)['state'];
    if (typeof nested === 'string') {
      return nested.toLowerCase();
    }
  }
  const stateField = payload['state'];
  if (typeof stateField === 'string') {
    return stateField.toLowerCase();
  }
  return '';
}

function findSseBoundary(buffer: string): { readonly index: number; readonly length: number } | -1 {
  const crlf = buffer.indexOf('\r\n\r\n');
  const lf = buffer.indexOf('\n\n');
  if (crlf === -1 && lf === -1) return -1;
  if (crlf !== -1 && (lf === -1 || crlf < lf)) {
    return { index: crlf, length: 4 };
  }
  return { index: lf, length: 2 };
}

function applySseFrame(
  frame: string,
  state: { stdout: string; stderr: string; exitCode: number },
  onChunk?: (chunk: SandboxCommandChunk) => void,
): void {
  const lines = frame.split(/\r?\n/);
  let eventName = '';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith('event:')) {
      eventName = line.slice('event:'.length).trim().toLowerCase();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice('data:'.length).trimStart());
    }
  }

  if (dataLines.length === 0) return;
  const rawData = dataLines.join('\n');

  let parsed: Record<string, unknown> | null = null;
  try {
    const candidate = JSON.parse(rawData);
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      parsed = candidate as Record<string, unknown>;
    }
  } catch {
    // Plain-text SSE data payload
  }

  if (parsed) {
    const kind = String(parsed['type'] ?? eventName ?? '').toLowerCase();
    const text =
      typeof parsed['text'] === 'string'
        ? parsed['text']
        : typeof parsed['data'] === 'string'
          ? parsed['data']
          : typeof parsed['line'] === 'string'
            ? parsed['line']
            : '';

    if (kind === 'stdout') {
      state.stdout += text;
      if (text) onChunk?.({ stream: 'stdout', data: text, timestamp: Date.now() });
      return;
    }
    if (kind === 'stderr') {
      state.stderr += text;
      if (text) onChunk?.({ stream: 'stderr', data: text, timestamp: Date.now() });
      return;
    }
    if (kind === 'error') {
      const msg = String(parsed['message'] ?? parsed['error'] ?? text ?? 'Sandbox command error');
      state.stderr += state.stderr ? `\n${msg}` : msg;
      onChunk?.({ stream: 'stderr', data: msg, timestamp: Date.now() });
      if (state.exitCode === 0) state.exitCode = 1;
      return;
    }

    const exitCandidate = parsed['exit_code'] ?? parsed['exitCode'];
    if (typeof exitCandidate === 'number' && Number.isFinite(exitCandidate)) {
      state.exitCode = exitCandidate;
      onChunk?.({ stream: 'status', data: `exit:${exitCandidate}`, timestamp: Date.now() });
      return;
    }

    if (text) {
      state.stdout += text;
      onChunk?.({ stream: 'stdout', data: text, timestamp: Date.now() });
    }
    return;
  }

  if (eventName === 'stderr') {
    state.stderr += rawData;
    onChunk?.({ stream: 'stderr', data: rawData, timestamp: Date.now() });
  } else {
    state.stdout += rawData;
    onChunk?.({ stream: 'stdout', data: rawData, timestamp: Date.now() });
  }
}

function parseSsePayloadBuffer(
  raw: string,
  onChunk?: (chunk: SandboxCommandChunk) => void,
): { readonly stdout: string; readonly stderr: string; readonly exitCode: number } {
  const state = { stdout: '', stderr: '', exitCode: 0 };
  const frames = raw.split(/\r?\n\r?\n/);
  for (const frame of frames) {
    if (frame.trim()) {
      applySseFrame(frame, state, onChunk);
    }
  }
  return state;
}

function extractCrawlMarkdown(data: Record<string, unknown>): string {
  const direct = data['markdown'];
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  if (direct && typeof direct === 'object') {
    const obj = direct as Record<string, unknown>;
    const fit = obj['fit_markdown'] ?? obj['raw_markdown'] ?? obj['markdown_with_citations'];
    if (typeof fit === 'string' && fit.trim()) {
      return fit.trim();
    }
  }
  const result = data['result'];
  if (result && typeof result === 'object') {
    return extractCrawlMarkdown(result as Record<string, unknown>);
  }
  if (typeof data['content'] === 'string' && data['content'].trim()) {
    return data['content'].trim();
  }
  return '';
}

function extractCrawlTitle(data: Record<string, unknown>, fallbackUrl: string): string {
  if (typeof data['title'] === 'string' && data['title'].trim()) {
    return data['title'].trim();
  }
  const metadata = data['metadata'];
  if (metadata && typeof metadata === 'object') {
    const t = (metadata as Record<string, unknown>)['title'];
    if (typeof t === 'string' && t.trim()) {
      return t.trim();
    }
  }
  return fallbackUrl;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
