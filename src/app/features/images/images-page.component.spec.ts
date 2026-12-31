import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { NanoDiffuserEngineService } from '../../services/ai-engines/nano-diffuser-engine.service';
import type { ImageGenStage, ImageGenStatus } from '../../services/ai-engines/nano-diffuser.types';
import { GalleryDbService } from '../../services/gallery/gallery-db.service';
import type { GalleryImageView } from '../../services/gallery/gallery.types';
import { NANO_DIFFUSER_MODEL_ID, ONNX_MODEL_CATALOG } from '../../services/onnx/onnx-model-catalog';
import { OnnxModelManagementService } from '../../services/onnx/onnx-model-management.service';
import type { OnnxModelView } from '../../services/onnx/onnx-model-management.types';
import { LkSidebarService } from '../../services/sidebar.service';
import { LkToastService } from '../../services/toast.service';
import { ImagesPageComponent } from './images-page.component';

function makeOnnxView(overrides: Partial<OnnxModelView> = {}): OnnxModelView {
  const base = ONNX_MODEL_CATALOG[0];
  return {
    ...base,
    status: 'downloadable',
    isSupported: true,
    downloadAbility: { allowed: true, reasons: [] },
    downloadState: {
      modelId: base.id,
      mode: 'download',
      status: 'idle',
      loadedBytes: 0,
      totalBytes: base.estimatedSizeBytes,
      percentage: 0,
      indeterminate: false,
    },
    cachedBytes: 0,
    cachedFileCount: 0,
    totalFileCount: base.files.length,
    compatibility: {
      status: 'optimal',
      recommendedAccelerator: 'webgpu',
      estimatedMemoryMB: 650,
      warnings: [],
    },
    ...overrides,
  };
}

function makeGalleryItem(id: string, prompt: string, seed: number): GalleryImageView {
  return {
    id,
    prompt,
    seed,
    width: 512,
    height: 512,
    modelId: NANO_DIFFUSER_MODEL_ID,
    mimeType: 'image/png',
    sizeBytes: 2048,
    durationMs: 1200,
    createdAt: Date.now(),
    objectUrl: `blob:mock/${id}`,
  };
}

describe('ImagesPageComponent', () => {
  function setup(options?: {
    initialModel?: OnnxModelView;
    queryParams?: Record<string, string>;
    initialGallery?: readonly GalleryImageView[];
  }) {
    const modelSig = signal<OnnxModelView | undefined>(options?.initialModel ?? makeOnnxView());
    const engineStatus = signal<ImageGenStatus>('idle');
    const engineStage = signal<ImageGenStage | null>(null);
    const galleryImages = signal<readonly GalleryImageView[]>(options?.initialGallery ?? []);

    const mockOnnxService = {
      models: signal<readonly OnnxModelView[]>([]),
      isRefreshing: signal(false),
      hasActiveDownloads: signal(false),
      getModelView: vi.fn(() => modelSig),
      refreshStatus: vi.fn(async () => undefined),
      downloadModel: vi.fn(async () => undefined),
      cancelDownload: vi.fn(),
      deleteModel: vi.fn(async () => undefined),
    };

    const mockEngine = {
      status: engineStatus,
      activeStage: engineStage,
      lastError: signal<string | null>(null),
      generate: vi.fn(async (req: { prompt: string; seed?: number }) => ({
        blob: new Blob(['png'], { type: 'image/png' }),
        width: 512,
        height: 512,
        seed: req.seed ?? 12345,
        durationMs: 850,
        prompt: req.prompt,
        modelId: NANO_DIFFUSER_MODEL_ID,
      })),
      unload: vi.fn(async () => {
        engineStatus.set('idle');
      }),
    };

    const mockGalleryDb = {
      images: galleryImages,
      totalCount: () => galleryImages().length,
      totalBytes: () => galleryImages().reduce((s, i) => s + i.sizeBytes, 0),
      isLoading: signal(false),
      error: signal<string | null>(null),
      init: vi.fn(async () => undefined),
      saveImage: vi.fn(async (input: { prompt: string; seed: number }) => {
        const saved = makeGalleryItem('saved-1', input.prompt, input.seed);
        galleryImages.update((list) => [saved, ...list]);
        return saved;
      }),
      downloadImage: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [ImagesPageComponent],
      providers: [
        LkSidebarService,
        provideRouter(routes),
        { provide: OnnxModelManagementService, useValue: mockOnnxService },
        { provide: NanoDiffuserEngineService, useValue: mockEngine },
        { provide: GalleryDbService, useValue: mockGalleryDb },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of(convertToParamMap(options?.queryParams ?? {})),
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(ImagesPageComponent);
    const toast = TestBed.inject(LkToastService);
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    fixture.detectChanges();

    return {
      fixture,
      el: fixture.nativeElement as HTMLElement,
      modelSig,
      engineStatus,
      mockOnnxService,
      mockEngine,
      mockGalleryDb,
      toastSuccessSpy,
    };
  }

  it('renders inline OnnxModelCardComponent when model is not downloaded and switches when available', () => {
    const { fixture, el, modelSig } = setup({
      initialModel: makeOnnxView({ status: 'downloadable' }),
    });

    expect(el.querySelector('[data-testid="images-setup-view"]')).toBeTruthy();
    expect(el.querySelector(`[data-testid="onnx-model-card-${NANO_DIFFUSER_MODEL_ID}"]`)).toBeTruthy();
    expect(el.querySelector('[data-testid="images-studio-view"]')).toBeNull();

    modelSig.set(makeOnnxView({ status: 'available', cachedBytes: 400_500_000, cachedFileCount: 9 }));
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="images-setup-view"]')).toBeNull();
    expect(el.querySelector('[data-testid="images-studio-view"]')).toBeTruthy();
  });

  it('pre-fills prompt and seed from query params and auto-saves generated image to GalleryDbService', async () => {
    const { fixture, el, mockEngine, mockGalleryDb, toastSuccessSpy } = setup({
      initialModel: makeOnnxView({ status: 'available', cachedBytes: 400_500_000, cachedFileCount: 9 }),
      queryParams: { prompt: 'neon lotus temple', seed: '777' },
    });

    const promptInput = el.querySelector('[data-testid="image-prompt-input"]') as HTMLTextAreaElement;
    const seedInput = el.querySelector('[data-testid="image-seed-input"]') as HTMLInputElement;
    expect(promptInput.value).toBe('neon lotus temple');
    expect(seedInput.value).toBe('777');

    const generateBtn = el.querySelector('[data-testid="generate-image-btn"]') as HTMLButtonElement;
    generateBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(mockEngine.generate).toHaveBeenCalledWith(
      { prompt: 'neon lotus temple', seed: 777 },
      expect.any(AbortSignal),
    );
    expect(mockGalleryDb.saveImage).toHaveBeenCalledTimes(1);
    expect(toastSuccessSpy).toHaveBeenCalledWith('Saved to Gallery', expect.any(Object));
    expect(el.querySelector('[data-testid="generated-image-preview"]')).toBeTruthy();
  });

  it('loads recent strip image into preview and populates prompt and seed on click', () => {
    const item = makeGalleryItem('img-1', 'misty mountain lake', 42);
    const { fixture, el } = setup({
      initialModel: makeOnnxView({ status: 'available', cachedBytes: 400_500_000, cachedFileCount: 9 }),
      initialGallery: [item],
    });

    const thumb = el.querySelector('[data-testid="recent-image-thumb-img-1"]') as HTMLButtonElement;
    expect(thumb).toBeTruthy();
    thumb.click();
    fixture.detectChanges();

    const promptInput = el.querySelector('[data-testid="image-prompt-input"]') as HTMLTextAreaElement;
    const seedInput = el.querySelector('[data-testid="image-seed-input"]') as HTMLInputElement;
    const preview = el.querySelector('[data-testid="generated-image-preview"]') as HTMLImageElement;

    expect(promptInput.value).toBe('misty mountain lake');
    expect(seedInput.value).toBe('42');
    expect(preview.getAttribute('src')).toBe('blob:mock/img-1');
  });

  it('exposes Cancel button while generating and aborts the active signal', async () => {
    let capturedSignal: AbortSignal | undefined;
    const { fixture, el, engineStatus, mockEngine } = setup({
      initialModel: makeOnnxView({ status: 'available', cachedBytes: 400_500_000, cachedFileCount: 9 }),
      queryParams: { prompt: 'cyberpunk pagoda' },
    });

    mockEngine.generate.mockImplementationOnce((_req, signal?: AbortSignal) => {
      capturedSignal = signal;
      engineStatus.set('generating');
      return new Promise(() => undefined);
    });

    const generateBtn = el.querySelector('[data-testid="generate-image-btn"]') as HTMLButtonElement;
    generateBtn.click();
    fixture.detectChanges();

    const cancelBtn = el.querySelector('[data-testid="cancel-generation-btn"]') as HTMLButtonElement;
    expect(cancelBtn).toBeTruthy();
    cancelBtn.click();
    fixture.detectChanges();

    expect(capturedSignal?.aborted).toBe(true);
  });
});
