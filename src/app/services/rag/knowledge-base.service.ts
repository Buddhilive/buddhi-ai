import { isPlatformBrowser } from '@angular/common';
import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  InjectionToken,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { nanoid } from 'nanoid';
import type { KnowledgeBaseBackup, RestoreMode } from '../backup.types';
import { LiteRtEmbeddingEngineService } from '../ai-engines/litert-embedding-engine.service';
import { ModelManagementService } from '../model-management.service';
import { LkToastService } from '../toast.service';
import type {
  DocumentListPage,
  IngestionFileProgress,
  IngestionJobState,
  KbWorkerRequest,
  KbWorkerResponse,
  KnowledgeDocument,
  KnowledgeDocumentContent,
  ParseAndChunkResult,
  RetrievedContext,
} from './knowledge-base.types';

export const KB_EMBEDDING_MODEL_ID = 'litert-embeddinggemma-2-740m';
export const KB_MAX_BATCH_FILES = 5;
export const KB_MAX_BATCH_BYTES = 25 * 1024 * 1024;
const EMBEDDING_BATCH_SIZE = 16;

const SUPPORTED_EXTENSIONS = ['.pdf', '.md', '.markdown', '.txt'] as const;

export interface KbWorkerLike {
  postMessage(message: KbWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<KbWorkerResponse> | ErrorEvent) => void,
  ): void;
}

export const KB_WORKER_FACTORY = new InjectionToken<() => KbWorkerLike | null>(
  'KB_WORKER_FACTORY',
);

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
}

@Injectable({ providedIn: 'root' })
export class KnowledgeBaseService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly embeddingEngine = inject(LiteRtEmbeddingEngineService);
  private readonly modelManagement = inject(ModelManagementService);
  private readonly toast = inject(LkToastService);
  private readonly customWorkerFactory = inject(KB_WORKER_FACTORY, { optional: true });

  readonly jobState = signal<IngestionJobState | null>(null);
  readonly readyDocumentCount = signal<number>(0);
  readonly isSearching = signal<boolean>(false);

  readonly isActive = computed(() => this.jobState()?.isActive ?? false);

  private worker: KbWorkerLike | null = null;
  private initPromise: Promise<void> | null = null;
  private rpcId = 0;
  private readonly pendingRpcs = new Map<number, PendingRpc>();
  private beforeUnloadAttached = false;

  private readonly beforeUnloadHandler = (event: BeforeUnloadEvent): void => {
    if (this.isActive()) {
      event.preventDefault();
      event.returnValue = '';
    }
  };

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.detachBeforeUnload();
      this.terminateWorker();
    });

    if (this.isBrowser && (this.customWorkerFactory || typeof Worker !== 'undefined')) {
      void this.refreshReadyCount().catch((err) => {
        console.error('[KnowledgeBaseService] Initial ready count failed:', err);
      });
    }
  }

  validateBatch(files: readonly File[]): string | null {
    if (files.length === 0) {
      return 'Please select at least one document to upload.';
    }
    if (files.length > KB_MAX_BATCH_FILES) {
      return `You can upload at most ${KB_MAX_BATCH_FILES} files at a time (selected ${files.length}).`;
    }
    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
    if (totalBytes > KB_MAX_BATCH_BYTES) {
      const mb = (totalBytes / (1024 * 1024)).toFixed(1);
      return `Total batch size (${mb} MB) exceeds the 25 MB limit.`;
    }
    const unsupported = files.find((f) => !this.isSupportedFile(f));
    if (unsupported) {
      return `Unsupported file "${unsupported.name}". Supported formats: PDF, Markdown (.md), and Text (.txt).`;
    }
    return null;
  }

  async ensureEmbeddingEngineReady(options?: { readonly silent?: boolean }): Promise<boolean> {
    const silent = options?.silent ?? false;
    if (this.embeddingEngine.status() === 'ready') {
      return true;
    }

    let model = this.modelManagement.models().find((m) => m.id === KB_EMBEDDING_MODEL_ID);
    if (model && model.status !== 'available' && model.status !== 'downloading') {
      await this.modelManagement.refreshStatus?.();
      model = this.modelManagement.models().find((m) => m.id === KB_EMBEDDING_MODEL_ID);
    }

    if (model && model.status !== 'available') {
      const isDownloading = model.status === 'downloading';
      const msg = isDownloading
        ? 'EmbeddingGemma 2 is currently downloading. Please wait for the download to finish in Models.'
        : 'EmbeddingGemma 2 is not downloaded yet. Open Models to download "EmbeddingGemma 2 740M" first.';
      if (!silent) {
        console.error('[KnowledgeBaseService] Embedding model unavailable:', model.status);
        this.toast.error(
          isDownloading ? 'Embedding model downloading' : 'Embedding model required',
          { description: msg },
        );
      }
      return false;
    }

    try {
      await this.embeddingEngine.initialize(KB_EMBEDDING_MODEL_ID);
      return true;
    } catch (error) {
      if (!silent) {
        console.error('[KnowledgeBaseService] Failed to initialize EmbeddingGemma 2:', error);
        this.toast.error('Failed to initialize EmbeddingGemma 2', {
          description:
            error instanceof Error
              ? error.message
              : 'Ensure EmbeddingGemma 2 740M is downloaded in Models.',
        });
      }
      return false;
    }
  }

  async ingestFiles(files: readonly File[]): Promise<void> {
    if (this.isActive()) {
      this.toast.warning('Ingestion already in progress', {
        description: 'Please wait for the current batch to finish.',
      });
      return;
    }

    const validationError = this.validateBatch(files);
    if (validationError) {
      console.error('[KnowledgeBaseService] Batch validation failed:', validationError);
      this.toast.error('Upload rejected', { description: validationError });
      return;
    }

    const modelReady = await this.ensureEmbeddingEngineReady();
    if (!modelReady) {
      return;
    }

    const initialFiles: IngestionFileProgress[] = files.map((file) => ({
      fileId: nanoid(),
      filename: file.name,
      sizeBytes: file.size,
      stage: 'queued',
      progressPercent: 0,
      chunkCount: 0,
      embeddedChunks: 0,
    }));

    this.jobState.set({
      jobId: nanoid(),
      isActive: true,
      overallProgress: 0,
      files: initialFiles,
    });
    this.attachBeforeUnload();

    let successCount = 0;

    try {
      await this.ensureInitialized();

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const fileProgress = initialFiles[i];

        try {
          this.updateFileProgress(fileProgress.fileId, { stage: 'parsing', progressPercent: 10 });
          const buffer = await file.arrayBuffer();
          const title = file.name.replace(/\.[^.]+$/, '');

          const parsed = await this.callWorker<ParseAndChunkResult>(
            {
              id: 0,
              type: 'parseAndChunk',
              payload: {
                documentId: fileProgress.fileId,
                title,
                filename: file.name,
                mimeType: file.type || 'application/octet-stream',
                sizeBytes: file.size,
                bytes: buffer,
              },
            },
            [buffer],
          );

          this.updateFileProgress(fileProgress.fileId, {
            stage: 'embedding',
            progressPercent: 30,
            chunkCount: parsed.chunks.length,
          });

          const embeddedChunks = [];
          const totalChunks = parsed.chunks.length;

          for (let offset = 0; offset < totalChunks; offset += EMBEDDING_BATCH_SIZE) {
            const batch = parsed.chunks.slice(offset, offset + EMBEDDING_BATCH_SIZE);
            const response = await this.embeddingEngine.embeddings.create({
              model: KB_EMBEDDING_MODEL_ID,
              input: batch.map((c) => c.content),
              taskType: 'search_document',
              normalize: true,
            });

            for (let j = 0; j < batch.length; j++) {
              const vec = response.data[j]?.embedding;
              if (!Array.isArray(vec)) {
                throw new Error(`Missing embedding vector for chunk ${offset + j + 1}.`);
              }
              embeddedChunks.push({ ...batch[j], embedding: vec });
            }

            const embeddedCount = Math.min(totalChunks, offset + batch.length);
            const embedPct = 30 + Math.round((embeddedCount / totalChunks) * 55);
            this.updateFileProgress(fileProgress.fileId, {
              embeddedChunks: embeddedCount,
              progressPercent: embedPct,
            });
          }

          this.updateFileProgress(fileProgress.fileId, { stage: 'saving', progressPercent: 90 });

          const now = Date.now();
          await this.callWorker<KnowledgeDocument>({
            id: 0,
            type: 'persistDocument',
            payload: {
              document: {
                ...parsed.document,
                status: 'ready',
                errorMessage: null,
                createdAt: now,
                updatedAt: now,
              },
              parents: parsed.parents,
              chunks: embeddedChunks,
            },
          });

          this.updateFileProgress(fileProgress.fileId, {
            stage: 'ready',
            progressPercent: 100,
          });
          successCount++;
        } catch (error) {
          const message = this.formatFriendlyError(error, file.name);
          console.error(`[KnowledgeBaseService] Failed ingesting "${file.name}":`, error);
          this.updateFileProgress(fileProgress.fileId, {
            stage: 'failed',
            progressPercent: 100,
            errorMessage: message,
          });
          this.toast.error(`Failed to process ${file.name}`, { description: message });
        }
      }

      await this.refreshReadyCount();

      if (successCount > 0) {
        this.toast.success(
          successCount === 1
            ? 'Document indexed in Knowledge Base'
            : `${successCount} documents indexed in Knowledge Base`,
        );
      }
    } catch (error) {
      console.error('[KnowledgeBaseService] Pipeline initialization error:', error);
      this.toast.error('Knowledge Base pipeline error', {
        description: this.formatFriendlyError(error),
      });
    } finally {
      const current = this.jobState();
      if (current) {
        this.jobState.set({ ...current, isActive: false, overallProgress: 100 });
      }
      this.detachBeforeUnload();
    }
  }

  isEmbeddingModelAvailable(): boolean {
    if (this.embeddingEngine.status() === 'ready') {
      return true;
    }
    const model = this.modelManagement.models().find((m) => m.id === KB_EMBEDDING_MODEL_ID);
    return model?.status === 'available';
  }

  async hybridSearch(
    queryText: string,
    topK = 4,
    options?: { readonly silent?: boolean },
  ): Promise<readonly RetrievedContext[]> {
    const trimmed = queryText.trim();
    if (!trimmed) return [];

    this.isSearching.set(true);
    try {
      const ready = await this.ensureEmbeddingEngineReady({ silent: options?.silent });
      if (!ready) return [];

      await this.ensureInitialized();

      const embedRes = await this.embeddingEngine.embeddings.create({
        model: KB_EMBEDDING_MODEL_ID,
        input: trimmed,
        taskType: 'search_query',
        normalize: true,
      });
      const queryEmbedding = embedRes.data[0]?.embedding;
      if (!Array.isArray(queryEmbedding)) {
        throw new Error('EmbeddingGemma 2 returned an invalid query embedding.');
      }

      return await this.callWorker<readonly RetrievedContext[]>({
        id: 0,
        type: 'hybridSearch',
        payload: { queryText: trimmed, queryEmbedding, topK },
      });
    } catch (error) {
      console.error('[KnowledgeBaseService] Hybrid search failed:', error);
      this.toast.error('Knowledge Base search failed', {
        description: this.formatFriendlyError(error),
      });
      return [];
    } finally {
      this.isSearching.set(false);
    }
  }

  async listDocuments(query = '', page = 1, pageSize = 10): Promise<DocumentListPage> {
    await this.ensureInitialized();
    return this.callWorker<DocumentListPage>({
      id: 0,
      type: 'listDocuments',
      payload: { query, page, pageSize },
    });
  }

  /**
   * Loads a Knowledge Base document and its ordered parent sections for viewing.
   */
  async getDocumentContent(
    documentId: string,
    options?: { readonly silent?: boolean },
  ): Promise<KnowledgeDocumentContent | null> {
    const trimmedId = documentId.trim();
    if (!this.isBrowser || !trimmedId) {
      return null;
    }

    try {
      await this.ensureInitialized();
      const result = await this.callWorker<KnowledgeDocumentContent | null>({
        id: 0,
        type: 'getDocumentContent',
        payload: { documentId: trimmedId },
      });

      if (!result) {
        if (!options?.silent) {
          this.toast.warning('Document not found', {
            description: 'The requested document is no longer in the Knowledge Base.',
          });
        }
        return null;
      }

      if (result.document.status !== 'ready') {
        if (!options?.silent) {
          const msg =
            result.document.status === 'failed'
              ? result.document.errorMessage || 'Document indexing failed.'
              : 'Document is still being indexed. Please try again once it is ready.';
          this.toast.warning('Document not ready', { description: msg });
        }
        return null;
      }

      return result;
    } catch (error) {
      console.error('[KnowledgeBaseService] Failed to fetch document content:', error);
      if (!options?.silent) {
        this.toast.error('Failed to load document', {
          description: this.formatFriendlyError(error),
        });
      }
      return null;
    }
  }

  async deleteDocument(documentId: string): Promise<boolean> {
    try {
      await this.ensureInitialized();
      await this.callWorker<boolean>({
        id: 0,
        type: 'deleteDocument',
        payload: { documentId },
      });
      await this.refreshReadyCount();
      this.toast.success('Document deleted', {
        description: 'Document and all associated embeddings were removed.',
      });
      return true;
    } catch (error) {
      console.error('[KnowledgeBaseService] Delete document failed:', error);
      this.toast.error('Failed to delete document', {
        description: this.formatFriendlyError(error),
      });
      return false;
    }
  }

  async refreshReadyCount(): Promise<number> {
    if (!this.isBrowser) return 0;
    await this.ensureInitialized();
    const count = await this.callWorker<number>({ id: 0, type: 'countReadyDocuments' });
    this.readyDocumentCount.set(count);
    return count;
  }

  async exportKnowledgeBase(): Promise<KnowledgeBaseBackup> {
    if (!this.isBrowser) {
      return { documents: [], parentSections: [], chunks: [] };
    }
    if (this.isActive()) {
      throw new Error('Cannot export Knowledge Base while document ingestion is active.');
    }
    await this.ensureInitialized();
    return this.callWorker<KnowledgeBaseBackup>({ id: 0, type: 'exportAll' });
  }

  async restoreKnowledgeBase(backup: KnowledgeBaseBackup, mode: RestoreMode): Promise<number> {
    if (!this.isBrowser) return 0;
    if (this.isActive()) {
      throw new Error('Cannot restore Knowledge Base while document ingestion is active.');
    }
    await this.ensureInitialized();
    const restored = await this.callWorker<number>({
      id: 0,
      type: 'restoreAll',
      payload: { backup, mode },
    });
    await this.refreshReadyCount();
    return restored;
  }

  clearCompletedJob(): void {
    if (!this.isActive()) {
      this.jobState.set(null);
    }
  }

  private isSupportedFile(file: File): boolean {
    const lower = file.name.toLowerCase();
    return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
  }

  private updateFileProgress(fileId: string, patch: Partial<IngestionFileProgress>): void {
    const current = this.jobState();
    if (!current) return;

    const files = current.files.map((f) => (f.fileId === fileId ? { ...f, ...patch } : f));
    const overallProgress = Math.round(
      files.reduce((sum, f) => sum + f.progressPercent, 0) / Math.max(1, files.length),
    );
    this.jobState.set({ ...current, files, overallProgress });
  }

  private formatFriendlyError(error: unknown, filename?: string): string {
    const raw = error instanceof Error ? error.message : String(error);
    const name = (error as { name?: string })?.name ?? '';
    if (name === 'QuotaExceededError' || /quota/i.test(raw)) {
      return 'Browser storage quota exceeded. Free up space by deleting unused documents or models.';
    }
    if (/password|encrypted/i.test(raw)) {
      return filename
        ? `"${filename}" appears to be password-protected or encrypted.`
        : 'This PDF appears to be password-protected or encrypted.';
    }
    return raw || 'An unexpected error occurred.';
  }

  async executeWorkerRpc<T>(request: KbWorkerRequest): Promise<T> {
    await this.ensureInitialized();
    return this.callWorker<T>(request);
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.isBrowser) {
      throw new Error('Knowledge Base is only available in a browser environment.');
    }
    if (!this.initPromise) {
      this.initPromise = (async () => {
        this.ensureWorker();
        await this.callWorker<boolean>({ id: 0, type: 'init' });
      })();
    }
    return this.initPromise;
  }

  private ensureWorker(): void {
    if (this.worker) return;

    const worker = this.customWorkerFactory
      ? this.customWorkerFactory()
      : typeof Worker !== 'undefined'
        ? new Worker(new URL('./knowledge-base.worker', import.meta.url), { type: 'module' })
        : null;

    if (!worker) {
      throw new Error('Web Workers are not supported in this environment.');
    }

    worker.addEventListener('message', (event) => {
      const msgEvent = event as MessageEvent<KbWorkerResponse>;
      const data = msgEvent.data;
      const pending = this.pendingRpcs.get(data.id);
      if (!pending) return;
      this.pendingRpcs.delete(data.id);
      if (data.ok) {
        pending.resolve(data.result);
      } else {
        const err = new Error(data.error);
        if (data.code) err.name = data.code;
        pending.reject(err);
      }
    });

    worker.addEventListener('error', (event) => {
      const errEvent = event as ErrorEvent;
      console.error('[KnowledgeBaseService] Worker error:', errEvent.message || errEvent);
      for (const [, pending] of this.pendingRpcs) {
        pending.reject(new Error(errEvent.message || 'Knowledge Base worker crashed.'));
      }
      this.pendingRpcs.clear();
    });

    this.worker = worker;
  }

  private callWorker<T>(request: KbWorkerRequest, transfer: Transferable[] = []): Promise<T> {
    this.ensureWorker();
    const id = ++this.rpcId;
    const payload = { ...request, id } as KbWorkerRequest;

    return new Promise<T>((resolve, reject) => {
      this.pendingRpcs.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
      });
      this.worker!.postMessage(payload, transfer);
    });
  }

  private attachBeforeUnload(): void {
    if (!this.isBrowser || this.beforeUnloadAttached) return;
    window.addEventListener('beforeunload', this.beforeUnloadHandler);
    this.beforeUnloadAttached = true;
  }

  private detachBeforeUnload(): void {
    if (!this.isBrowser || !this.beforeUnloadAttached) return;
    window.removeEventListener('beforeunload', this.beforeUnloadHandler);
    this.beforeUnloadAttached = false;
  }

  private terminateWorker(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.initPromise = null;
  }
}
