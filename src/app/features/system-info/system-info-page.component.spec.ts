import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { routes } from '../../app.routes';
import { ModelManagementService } from '../../services/model-management.service';
import { LkSidebarService } from '../../services/sidebar.service';
import { SystemInfoPageComponent } from './system-info-page.component';

describe('SystemInfoPageComponent', () => {
  const originalGpuDescriptor = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  const originalStorageDescriptor = Object.getOwnPropertyDescriptor(navigator, 'storage');
  const originalMemoryDescriptor = Object.getOwnPropertyDescriptor(navigator, 'deviceMemory');

  afterEach(() => {
    if (originalGpuDescriptor) {
      Object.defineProperty(navigator, 'gpu', originalGpuDescriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>)['gpu'];
    }
    if (originalStorageDescriptor) {
      Object.defineProperty(navigator, 'storage', originalStorageDescriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>)['storage'];
    }
    if (originalMemoryDescriptor) {
      Object.defineProperty(navigator, 'deviceMemory', originalMemoryDescriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>)['deviceMemory'];
    }
    vi.restoreAllMocks();
  });

  it('renders detected hardware specs, active backend, and ranked LiteRT-LM compatibility cards', async () => {
    Object.defineProperty(navigator, 'gpu', {
      value: {
        requestAdapter: vi.fn(async () => ({
          info: {
            vendor: 'amd',
            architecture: 'rdna3',
            device: 'rx-7800',
            description: 'AMD Radeon RX 7800 XT',
            isFallbackAdapter: false,
          },
          limits: {
            maxBufferSize: 1024 * 1024 * 1024,
            maxStorageBufferBindingSize: 512 * 1024 * 1024,
            maxComputeWorkgroupStorageSize: 32768,
          },
          features: { has: (f: string) => f === 'shader-f16' },
        })),
      },
      configurable: true,
    });
    Object.defineProperty(navigator, 'storage', {
      value: { estimate: vi.fn(async () => ({ quota: 60_000_000_000, usage: 0 })) },
      configurable: true,
    });
    Object.defineProperty(navigator, 'deviceMemory', {
      value: 8,
      configurable: true,
    });

    await TestBed.configureTestingModule({
      imports: [SystemInfoPageComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();

    const modelService = TestBed.inject(ModelManagementService);
    const fixture = TestBed.createComponent(SystemInfoPageComponent);
    fixture.detectChanges();
    await modelService.refreshStatus();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="active-backend-badge"]')?.textContent).toContain(
      'WebGPU Hardware',
    );
    expect(el.querySelector('[data-testid="gpu-specs-card"]')?.textContent).toContain(
      'AMD Radeon RX 7800 XT',
    );
    expect(
      el.querySelector('[data-testid="compatibility-badge-litert-gemma-4-e2b-it"]')?.textContent,
    ).toContain('optimal');
  });
});
