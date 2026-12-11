import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { routes } from '../../app.routes';
import { ChatDbService } from '../../services/chat-db.service';
import { LkSidebarService } from '../../services/sidebar.service';
import { UsageAnalyticsService } from '../../services/usage-analytics.service';
import type { UsageEventRecord } from '../../services/usage-analytics.types';
import { UsageDbService } from '../../services/usage-db.service';
import { ChatSidebarComponent } from '../chat/components/chat-sidebar/chat-sidebar.component';
import { UsagePageComponent } from './usage-page.component';

function makeSampleEvents(): UsageEventRecord[] {
  const now = Date.now();
  return [
    {
      id: 'u-1',
      timestamp: new Date(now - 60_000).toISOString(),
      timestampMs: now - 60_000,
      modelId: 'gemma-4-e2b',
      modelName: 'Gemma 4 E2B',
      engineKind: 'litert-lm',
      operation: 'turn',
      status: 'success',
      inputTokens: 120,
      outputTokens: 80,
      totalTokens: 200,
      durationMs: 350,
    },
    {
      id: 'u-2',
      timestamp: new Date(now - 120_000).toISOString(),
      timestampMs: now - 120_000,
      modelId: 'gemini-nano-prompt',
      modelName: 'Gemini Nano',
      engineKind: 'built-in-ai',
      operation: 'turn',
      status: 'error',
      inputTokens: 40,
      outputTokens: 0,
      totalTokens: 40,
      durationMs: 900,
      errorMessage: 'Model unavailable',
    },
  ];
}

describe('UsagePageComponent & Sidebar link', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setupTestBed(initialEvents: UsageEventRecord[]) {
    const mockUsageDb = {
      listEvents: vi.fn(async () => initialEvents),
      recordEvent: vi.fn(async () => {}),
      backfillFromTraces: vi.fn(async () => 0),
      clearAll: vi.fn(async () => {}),
    };
    const mockChatDb = {
      getAllTracesForBackfill: vi.fn(async () => []),
    };

    return TestBed.configureTestingModule({
      imports: [UsagePageComponent],
      providers: [
        LkSidebarService,
        provideRouter(routes),
        { provide: UsageDbService, useValue: mockUsageDb },
        { provide: ChatDbService, useValue: mockChatDb },
      ],
    }).compileComponents();
  }

  it('renders empty state when there are no usage events', async () => {
    await setupTestBed([]);

    const fixture = TestBed.createComponent(UsagePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="usage-empty-state"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="usage-kpi-grid"]')).toBeNull();
  });

  it('renders KPIs, charts, model table, filters, and clears data after confirmation', async () => {
    const sample = makeSampleEvents();
    await setupTestBed(sample);

    const usageService = TestBed.inject(UsageAnalyticsService);
    const clearSpy = vi.spyOn(usageService, 'clearAll');

    const fixture = TestBed.createComponent(UsagePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="kpi-total-tokens"]')?.textContent?.trim()).toBe('240');
    expect(el.querySelector('[data-testid="kpi-total-requests"]')?.textContent?.trim()).toBe('2');
    expect(el.querySelector('[data-testid="kpi-success-rate"]')?.textContent?.trim()).toBe('50%');
    expect(el.querySelector('[data-testid="token-trend-chart"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="latency-trend-chart"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="model-breakdown-table"]')?.textContent).toContain('Gemma 4 E2B');
    expect(el.querySelector('[data-testid="recent-errors-card"]')?.textContent).toContain('Model unavailable');

    // Filter by model
    const modelSelect = el.querySelector('[data-testid="usage-model-filter"]') as HTMLSelectElement;
    modelSelect.value = 'gemma-4-e2b';
    modelSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="kpi-total-tokens"]')?.textContent?.trim()).toBe('200');
    expect(el.querySelector('[data-testid="recent-errors-card"]')).toBeNull();

    // Open Clear Usage Data confirmation dialog
    const clearBtn = el.querySelector('[data-testid="clear-usage-btn"]') as HTMLButtonElement;
    clearBtn.click();
    fixture.detectChanges();

    const confirmBtn = document.querySelector('[data-testid="confirm-clear-usage-btn"]') as HTMLButtonElement;
    expect(confirmBtn).toBeTruthy();
    confirmBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[data-testid="usage-empty-state"]')).toBeTruthy();
  });

  it('includes a Usage link in the sidebar footer dropdown menu', async () => {
    await TestBed.configureTestingModule({
      imports: [ChatSidebarComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();

    const fixture = TestBed.createComponent(ChatSidebarComponent);
    fixture.componentRef.setInput('threads', []);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const footerTrigger = el.querySelector('lk-sidebar-footer button') as HTMLButtonElement;
    expect(footerTrigger).toBeTruthy();
    footerTrigger.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const usageLink = document.querySelector('[data-testid="sidebar-usage-link"]') as HTMLAnchorElement;
    expect(usageLink).toBeTruthy();
    expect(usageLink.textContent).toContain('Usage');
    expect(usageLink.getAttribute('href')).toBe('/app/usage');

    const router = TestBed.inject(Router);
    expect(router.config.some((r) => r.path === 'app' && r.children?.some((c) => c.path === 'usage'))).toBe(true);
  });
});
