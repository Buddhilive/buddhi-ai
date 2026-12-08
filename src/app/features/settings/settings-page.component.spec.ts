import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { routes } from '../../app.routes';
import { LkSidebarService } from '../../services/sidebar.service';
import { SettingsService } from '../../services/settings.service';
import { SettingsPageComponent } from './settings-page.component';

describe('SettingsPageComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SettingsPageComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();
  });

  it('displays HF_TOKEN instructions and saves/clears token via SettingsService', async () => {
    const settings = TestBed.inject(SettingsService);
    const fixture = TestBed.createComponent(SettingsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="hf-token-instructions"]')?.textContent).toContain(
      'huggingface.co/settings/tokens',
    );
    expect(el.querySelector('[data-testid="hf-token-status-badge"]')?.textContent?.trim()).toBe(
      'Not configured',
    );

    const input = el.querySelector('[data-testid="hf-token-input"]') as HTMLInputElement;
    input.value = 'hf_abc123456';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const form = el.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(settings.hfToken()).toBe('hf_abc123456');
    expect(settings.hasHfToken()).toBe(true);
    expect(el.querySelector('[data-testid="hf-token-status-badge"]')?.textContent?.trim()).toBe(
      'Configured',
    );
    expect(el.querySelector('[data-testid="hf-token-saved-msg"]')?.textContent).toContain(
      'HF_TOKEN saved to IndexedDB.',
    );

    const clearBtn = el.querySelector('[data-testid="clear-hf-token-btn"]') as HTMLButtonElement;
    expect(clearBtn).toBeTruthy();
    clearBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(settings.hasHfToken()).toBe(false);
    expect(el.querySelector('[data-testid="hf-token-status-badge"]')?.textContent?.trim()).toBe(
      'Not configured',
    );
  });
});
