import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { App } from '../../app';
import { routes } from '../../app.routes';
import { LkSidebarService } from '../../services/sidebar.service';
import { ModelManagementService } from '../../services/model-management.service';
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

  it('navigates to /models from sidebar link and preserves download progress across route changes', async () => {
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
    await router.navigateByUrl('/');
    fixture.detectChanges();

    const sidebarModelsLink = (fixture.nativeElement as HTMLElement).querySelector(
      'a[href="/models"]',
    );
    expect(sidebarModelsLink).toBeTruthy();

    await router.navigateByUrl('/models');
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

    // Navigate away to home chat and return to /models
    await router.navigateByUrl('/');
    fixture.detectChanges();
    await router.navigateByUrl('/models');
    fixture.detectChanges();

    const persistedProgress = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="progress-container-gemini-nano-prompt"]',
    );
    expect(persistedProgress).toBeTruthy();
    expect(persistedProgress?.textContent).toContain('42%');

    resolveCreate({ destroy: vi.fn() });
    await downloadPromise;
  });
});
