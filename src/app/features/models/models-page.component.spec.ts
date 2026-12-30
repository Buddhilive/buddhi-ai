import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { App } from '../../app';
import { routes } from '../../app.routes';
import { LkSidebarService } from '../../services/sidebar.service';
import { ModelManagementService } from '../../services/model-management.service';
import { NANO_DIFFUSER_MODEL_ID, ONNX_MODEL_CATALOG } from '../../services/onnx/onnx-model-catalog';
import { OnnxModelManagementService } from '../../services/onnx/onnx-model-management.service';
import type { OnnxModelView } from '../../services/onnx/onnx-model-management.types';
import { SettingsService } from '../../services/settings.service';
import type {
  DownloadProgressEventLike,
  LanguageModelApiLike,
  LanguageModelMonitor,
  LanguageModelSessionLike,
} from '../../services/model-management.types';
import { ModelsPageComponent } from './models-page.component';

describe('ModelsPageComponent', () => {
  const originalLanguageModel = (globalThis as Record<string, unknown>)['LanguageModel'];
  const originalStorageDescriptor = Object.getOwnPropertyDescriptor(navigator, 'storage');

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
    vi.restoreAllMocks();
  });

  it('shows the experimental Prompt API alert when LanguageModel is unavailable', async () => {
    delete (globalThis as Record<string, unknown>)['LanguageModel'];

    await TestBed.configureTestingModule({
      imports: [ModelsPageComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();

    const modelService = TestBed.inject(ModelManagementService);
    const fixture = TestBed.createComponent(ModelsPageComponent);
    fixture.detectChanges();
    await modelService.refreshStatus();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const alert = el.querySelector('[data-testid="prompt-api-alert"]');
    expect(alert).toBeTruthy();
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toContain('chrome://flags/#prompt-api-for-gemini-nano');
    expect(el.querySelector('[data-testid="best-model-badge"]')).toBeTruthy();
  });

  it('navigates to /app/models from sidebar link and preserves download progress across route changes', async () => {
    let resolveCreate!: (val: LanguageModelSessionLike) => void;
    const mockLm: LanguageModelApiLike = {
      availability: vi.fn(async () => 'downloadable' as const),
      create: vi.fn(
        (opts) =>
          new Promise<LanguageModelSessionLike>((resolve) => {
            resolveCreate = resolve;
            const monitor: LanguageModelMonitor = {
              addEventListener: (_type, cb) => {
                cb({ loaded: 420, total: 1000 } as DownloadProgressEventLike);
              },
            };
            opts?.monitor?.(monitor);
          }),
      ),
    };
    (globalThis as Record<string, unknown>)['LanguageModel'] = mockLm;
    Object.defineProperty(navigator, 'storage', {
      value: { estimate: vi.fn(async () => ({ quota: 10_000_000_000, usage: 0 })) },
      configurable: true,
    });

    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter(routes)],
    }).compileComponents();

    const router = TestBed.inject(Router);
    const modelService = TestBed.inject(ModelManagementService);
    const fixture = TestBed.createComponent(App);
    await router.navigateByUrl('/app/chat');
    fixture.detectChanges();

    const sidebarModelsLink = (fixture.nativeElement as HTMLElement).querySelector(
      'a[href="/app/models"]',
    );
    expect(sidebarModelsLink).toBeTruthy();

    await router.navigateByUrl('/app/models');
    fixture.detectChanges();
    await modelService.refreshStatus();
    fixture.detectChanges();

    const downloadPromise = modelService.downloadModel('gemini-nano-prompt');
    fixture.detectChanges();

    expect(
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="progress-container-gemini-nano-prompt"]',
      )?.textContent,
    ).toContain('42%');

    // Navigate away to chat and return to /app/models
    await router.navigateByUrl('/app/chat');
    fixture.detectChanges();
    await router.navigateByUrl('/app/models');
    fixture.detectChanges();

    const persistedProgress = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="progress-container-gemini-nano-prompt"]',
    );
    expect(persistedProgress).toBeTruthy();
    expect(persistedProgress?.textContent).toContain('42%');

    resolveCreate({ destroy: vi.fn() });
    await downloadPromise;
  });

  it('renders Built-In and Web LLM tabs, disables unsupported Built-In AI, and links to /app/settings for HF_TOKEN', async () => {
    delete (globalThis as Record<string, unknown>)['LanguageModel'];
    delete (globalThis as Record<string, unknown>)['Summarizer'];
    delete (globalThis as Record<string, unknown>)['Translator'];

    await TestBed.configureTestingModule({
      imports: [ModelsPageComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();

    const modelService = TestBed.inject(ModelManagementService);
    const fixture = TestBed.createComponent(ModelsPageComponent);
    fixture.detectChanges();
    await modelService.refreshStatus();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const builtInTab = el.querySelector('[data-testid="tab-built-in"]') as HTMLButtonElement;
    const webLlmTab = el.querySelector('[data-testid="tab-web-llm"]') as HTMLButtonElement;
    expect(builtInTab).toBeTruthy();
    expect(webLlmTab).toBeTruthy();

    expect(el.querySelector('[data-testid="built-in-not-supported-badge"]')).toBeTruthy();
    const unsupportedAlert = el.querySelector('[data-testid="built-in-unsupported-alert"]');
    expect(unsupportedAlert).toBeTruthy();
    expect(unsupportedAlert?.textContent).toContain('LiteRT-LM based Web LLM');
    expect(el.querySelector('[data-testid="model-card-gemini-nano-translator"]')).toBeTruthy();
    const promptDownloadBtn = el.querySelector(
      '[data-testid="download-btn-gemini-nano-prompt"]',
    ) as HTMLButtonElement;
    expect(promptDownloadBtn.disabled).toBe(true);
    expect(promptDownloadBtn.textContent).toContain('Not supported');

    // Switch to Web LLM tab
    webLlmTab.click();
    fixture.detectChanges();

    const hfAlert = el.querySelector('[data-testid="hf-token-missing-alert"]');
    const settingsLink = el.querySelector('[data-testid="configure-hf-token-link"]');
    expect(hfAlert).toBeTruthy();
    expect(settingsLink?.getAttribute('href')).toBe('/app/settings');

    expect(el.querySelector('[data-testid="model-card-litert-gemma-4-e4b-it"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="model-card-litert-gemma-4-e2b-it"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="model-card-litert-embeddinggemma-2-740m"]')).toBeTruthy();
  });

  it('toggles Experimental Gemma 4 mode, displays Chrome flag docs, and shows a single Built-in AI card', async () => {
    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn(async () => 'downloadable' as const),
      create: vi.fn(async () => ({ destroy: vi.fn() })),
    };

    await TestBed.configureTestingModule({
      imports: [ModelsPageComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();

    const modelService = TestBed.inject(ModelManagementService);
    const fixture = TestBed.createComponent(ModelsPageComponent);
    fixture.detectChanges();
    await modelService.refreshStatus();
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="gemma4-flags-alert"]')).toBeFalsy();
    expect(el.querySelector('[data-testid="model-card-gemini-nano-summarizer"]')).toBeTruthy();

    const gemma4Switch = el.querySelector(
      '[data-testid="experimental-gemma4-switch"]',
    ) as HTMLButtonElement;
    expect(gemma4Switch.getAttribute('aria-checked')).toBe('false');

    gemma4Switch.click();
    await fixture.whenStable();
    fixture.detectChanges();

    const settings = TestBed.inject(SettingsService);
    expect(settings.experimentalGemma4BuiltIn()).toBe(true);
    expect(gemma4Switch.getAttribute('aria-checked')).toBe('true');

    const flagsAlert = el.querySelector('[data-testid="gemma4-flags-alert"]');
    expect(flagsAlert).toBeTruthy();
    expect(flagsAlert?.textContent).toContain('chrome://flags/#gemma4-for-built-in-ai');
    expect(flagsAlert?.textContent).toContain('chrome://flags/#built-in-ai-mtp');

    expect(el.querySelector('[data-testid="model-card-gemini-nano-summarizer"]')).toBeFalsy();
    const promptCard = el.querySelector('[data-testid="model-card-gemini-nano-prompt"]');
    expect(promptCard?.textContent).toContain('Chrome Built-in AI (Gemma 4 Experimental)');
  });

  it('shows status chip instead of progress bar when syncing an active background download', async () => {
    let resolveCreate!: (val: LanguageModelSessionLike) => void;
    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn(async () => 'downloading' as const),
      create: vi.fn(
        () =>
          new Promise<LanguageModelSessionLike>((resolve) => {
            resolveCreate = resolve;
          }),
      ),
    };

    await TestBed.configureTestingModule({
      imports: [ModelsPageComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();

    const modelService = TestBed.inject(ModelManagementService);
    const fixture = TestBed.createComponent(ModelsPageComponent);
    fixture.detectChanges();
    await modelService.refreshStatus();
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="bg-sync-chip-gemini-nano-prompt"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="progress-container-gemini-nano-prompt"]')).toBeFalsy();

    resolveCreate({ destroy: vi.fn() });
    await fixture.whenStable();
  });

  it('links to /app/system-info, moves EmbeddingGemma to Embeddings tab, and shows Web LLM compatibility', async () => {
    await TestBed.configureTestingModule({
      imports: [ModelsPageComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();

    const modelService = TestBed.inject(ModelManagementService);
    const fixture = TestBed.createComponent(ModelsPageComponent);
    fixture.detectChanges();
    await modelService.refreshStatus();
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const sysInfoLink = el.querySelector('[data-testid="open-system-info-link"]') as HTMLAnchorElement | null;
    expect(sysInfoLink).toBeTruthy();
    expect(sysInfoLink?.getAttribute('href')).toBe('/app/system-info');

    // Switch to Web LLM tab
    const webLlmTab = el.querySelector('[data-testid="tab-web-llm"]') as HTMLButtonElement;
    webLlmTab.click();
    fixture.detectChanges();

    expect(
      el.querySelector('lk-tabs-content[value="web-llm"] [data-testid="model-card-litert-gemma-4-e4b-it"]'),
    ).toBeTruthy();
    expect(
      el.querySelector('lk-tabs-content[value="web-llm"] [data-testid="model-card-litert-gemma-4-e2b-it"]'),
    ).toBeTruthy();
    expect(
      el.querySelector('[data-testid="compatibility-badge-litert-gemma-4-e2b-it"]'),
    ).toBeTruthy();
    expect(
      el.querySelector('lk-tabs-content[value="web-llm"] [data-testid="model-card-litert-embeddinggemma-2-740m"]'),
    ).toBeFalsy();

    // Switch to Embeddings tab
    const embeddingsTab = el.querySelector('[data-testid="tab-embeddings"]') as HTMLButtonElement;
    embeddingsTab.click();
    fixture.detectChanges();

    expect(
      el.querySelector('lk-tabs-content[value="embeddings"] [data-testid="model-card-litert-embeddinggemma-2-740m"]'),
    ).toBeTruthy();
  });

  it('places the HF_TOKEN alert just below System Compatibility & Recommendation and hides it when configured', async () => {
    await TestBed.configureTestingModule({
      imports: [ModelsPageComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();

    const settings = TestBed.inject(SettingsService);
    const modelService = TestBed.inject(ModelManagementService);
    settings.hfToken.set('');

    const fixture = TestBed.createComponent(ModelsPageComponent);
    fixture.detectChanges();
    await modelService.refreshStatus();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const systemSection = el.querySelector('section[aria-labelledby="system-profile-heading"]');
    const hfAlert = el.querySelector('[data-testid="hf-token-missing-alert"]');
    expect(systemSection).toBeTruthy();
    expect(hfAlert).toBeTruthy();
    expect(systemSection?.nextElementSibling).toBe(hfAlert);

    settings.hfToken.set('hf_configured_token');
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="hf-token-missing-alert"]')).toBeFalsy();
  });

  it('shows Upload Local button with .litertlm accept only on LiteRT cards and handles valid/invalid selection', async () => {
    const store = new Map<string, Response>();
    const originalCaches = (globalThis as Record<string, unknown>)['caches'];
    (globalThis as Record<string, unknown>)['caches'] = {
      open: vi.fn(async () => ({
        match: vi.fn(async (url: string) => store.get(url)),
        put: vi.fn(async (url: string, res: Response) => {
          store.set(url, res);
        }),
        delete: vi.fn(async (url: string) => store.delete(url)),
        keys: vi.fn(async () => Array.from(store.keys()).map((url) => ({ url }) as Request)),
      })),
    };
    Object.defineProperty(navigator, 'storage', {
      value: { estimate: vi.fn(async () => ({ quota: 10_000_000_000, usage: 0 })) },
      configurable: true,
    });

    try {
      await TestBed.configureTestingModule({
        imports: [ModelsPageComponent],
        providers: [LkSidebarService, provideRouter(routes)],
      }).compileComponents();

      const modelService = TestBed.inject(ModelManagementService);
      const fixture = TestBed.createComponent(ModelsPageComponent);
      fixture.detectChanges();
      await modelService.refreshStatus();
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      // Built-in card should NOT have Upload Local button
      expect(el.querySelector('[data-testid="upload-btn-gemini-nano-prompt"]')).toBeFalsy();

      // Switch to Embeddings tab and verify Upload Local button + input
      (el.querySelector('[data-testid="tab-embeddings"]') as HTMLButtonElement).click();
      fixture.detectChanges();

      const uploadBtn = el.querySelector(
        '[data-testid="upload-btn-litert-embeddinggemma-2-740m"]',
      ) as HTMLButtonElement;
      const uploadInput = el.querySelector(
        '[data-testid="upload-input-litert-embeddinggemma-2-740m"]',
      ) as HTMLInputElement;
      expect(uploadBtn).toBeTruthy();
      expect(uploadInput).toBeTruthy();
      expect(uploadInput.getAttribute('accept')).toBe('.litertlm');

      // Mismatched filename shows inline error alert
      const badFile = new File([new Uint8Array([1, 2, 3])], 'wrong-name.litertlm');
      Object.defineProperty(uploadInput, 'files', { value: [badFile], configurable: true });
      uploadInput.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();

      expect(el.textContent).toContain('Invalid filename. Expected "embeddinggemma-2-740m.litertlm"');

      // Valid matching filename transitions card to Available + Delete from Cache
      const goodFile = new File(
        [new Uint8Array([0x4c, 0x49, 0x54, 0x45])],
        'embeddinggemma-2-740m.litertlm',
      );
      Object.defineProperty(uploadInput, 'files', { value: [goodFile], configurable: true });
      uploadInput.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();

      expect(
        el.querySelector('[data-testid="status-badge-litert-embeddinggemma-2-740m"]')?.textContent,
      ).toContain('Available');
      expect(
        el.querySelector('[data-testid="delete-btn-litert-embeddinggemma-2-740m"]'),
      ).toBeTruthy();
    } finally {
      if (originalCaches === undefined) {
        delete (globalThis as Record<string, unknown>)['caches'];
      } else {
        (globalThis as Record<string, unknown>)['caches'] = originalCaches;
      }
    }
  });

  it('renders the ONNX tab with OnnxModelCardComponent and reflects live download state', async () => {
    const base = ONNX_MODEL_CATALOG[0];
    const onnxModels = signal<readonly OnnxModelView[]>([
      {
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
      },
    ]);
    const hasActiveDownloads = signal(false);
    const mockOnnxService = {
      models: onnxModels.asReadonly(),
      isRefreshing: signal(false),
      hasActiveDownloads: hasActiveDownloads.asReadonly(),
      refreshStatus: vi.fn(async () => undefined),
      downloadModel: vi.fn(async () => undefined),
      cancelDownload: vi.fn(),
      deleteModel: vi.fn(async () => undefined),
    };

    await TestBed.configureTestingModule({
      imports: [ModelsPageComponent],
      providers: [
        LkSidebarService,
        provideRouter(routes),
        { provide: OnnxModelManagementService, useValue: mockOnnxService },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(ModelsPageComponent);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const onnxTab = el.querySelector('[data-testid="tab-onnx"]') as HTMLButtonElement;
    expect(onnxTab).toBeTruthy();
    onnxTab.click();
    fixture.detectChanges();

    expect(el.querySelector(`[data-testid="onnx-model-card-${NANO_DIFFUSER_MODEL_ID}"]`)).toBeTruthy();
    expect(el.querySelector('[data-testid="onnx-model-license-badge"]')?.textContent).toContain(
      'OpenRAIL++-M',
    );
    expect(el.querySelector('[data-testid="active-download-indicator"]')).toBeNull();

    hasActiveDownloads.set(true);
    onnxModels.update((list) =>
      list.map((m) => ({
        ...m,
        status: 'downloading',
        activeFileLabel: 'unet_mixed_q4q8.onnx.data',
        downloadState: {
          ...m.downloadState,
          status: 'downloading',
          loadedBytes: 100_000_000,
          percentage: 25,
        },
      })),
    );
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="active-download-indicator"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="onnx-download-progress"]')?.textContent).toContain(
      'unet_mixed_q4q8.onnx.data',
    );
  });
});
