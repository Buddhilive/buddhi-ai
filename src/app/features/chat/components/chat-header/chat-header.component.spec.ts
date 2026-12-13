import { Component, type Signal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LkSidebarProvider } from '../../../../components/ui/sidebar';
import { PwaUpdateService, type PwaUpdateStatus } from '../../../../services/pwa-update.service';
import { ChatHeaderComponent } from './chat-header.component';

@Component({
  imports: [LkSidebarProvider, ChatHeaderComponent],
  template: `
    <lk-sidebar-provider>
      <app-chat-header threadTitle="Test Thread" />
    </lk-sidebar-provider>
  `,
})
class TestHostComponent {}

describe('ChatHeaderComponent', () => {
  let statusSignal: ReturnType<typeof signal<PwaUpdateStatus>>;
  let pwaUpdateMock: {
    status: Signal<PwaUpdateStatus>;
    version: Signal<string>;
    isEnabled: boolean;
    checkForUpdate: ReturnType<typeof vi.fn>;
    reload: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    statusSignal = signal<PwaUpdateStatus>('idle');
    pwaUpdateMock = {
      status: statusSignal.asReadonly(),
      version: signal('1.2.3').asReadonly(),
      isEnabled: true,
      checkForUpdate: vi.fn().mockResolvedValue(false),
      reload: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [TestHostComponent],
      providers: [
        provideRouter([]),
        { provide: PwaUpdateService, useValue: pwaUpdateMock },
      ],
    }).compileComponents();
  });

  it('renders the version chip, sponsor button, and theme mode toggle in order', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();

    const controls = (fixture.nativeElement as HTMLElement).querySelector('.ml-auto');
    expect(controls).toBeTruthy();

    const chip = controls?.querySelector('button[data-slot="badge"]') as HTMLButtonElement | null;
    const sponsorLink = controls?.querySelector(
      'a[href="https://github.com/sponsors/Buddhilive"]',
    ) as HTMLAnchorElement | null;
    const modeToggle = controls?.querySelector('app-mode-toggle');
    expect(chip).toBeTruthy();
    expect(sponsorLink).toBeTruthy();
    expect(sponsorLink?.textContent?.trim()).toBe('Sponsor');
    expect(sponsorLink?.getAttribute('target')).toBe('_blank');
    expect(sponsorLink?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(modeToggle).toBeTruthy();
    expect(chip!.textContent?.trim()).toBe('v1.2.3');
    expect(chip!.compareDocumentPosition(sponsorLink!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      sponsorLink!.compareDocumentPosition(modeToggle!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('displays checking, updating, and ready states and triggers check/reload on click', () => {
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();

    const chip = (fixture.nativeElement as HTMLElement).querySelector(
      'button[data-slot="badge"]',
    ) as HTMLButtonElement;

    chip.click();
    expect(pwaUpdateMock.checkForUpdate).toHaveBeenCalledTimes(1);

    statusSignal.set('checking');
    fixture.detectChanges();
    expect(chip.textContent).toContain('Checking update');
    expect(chip.querySelector('lk-spinner')).toBeTruthy();

    statusSignal.set('updating');
    fixture.detectChanges();
    expect(chip.textContent).toContain('Updating');
    expect(chip.querySelector('lk-spinner')).toBeTruthy();

    statusSignal.set('ready');
    fixture.detectChanges();
    expect(chip.textContent).toContain('Update ready');
    chip.click();
    expect(pwaUpdateMock.reload).toHaveBeenCalledTimes(1);
  });
});
