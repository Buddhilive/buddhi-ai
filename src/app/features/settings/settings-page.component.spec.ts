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

  it('validates, saves, and resets Hugging Face mirror URL via SettingsService', async () => {
    const settings = TestBed.inject(SettingsService);
    const fixture = TestBed.createComponent(SettingsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="hf-mirror-status-badge"]')?.textContent?.trim()).toBe(
      'Default (huggingface.co)',
    );

    const mirrorInput = el.querySelector('[data-testid="hf-mirror-input"]') as HTMLInputElement;
    const mirrorForm = el.querySelector('[data-testid="hf-mirror-form"]') as HTMLFormElement;

    // Non-loopback HTTP URL should be rejected with an accessible error message
    mirrorInput.value = 'http://192.168.1.50:8080';
    mirrorInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    mirrorForm.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(settings.hasHfMirrorUrl()).toBe(false);
    expect(mirrorInput.getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelector('[data-testid="hf-mirror-error-msg"]')?.textContent).toContain(
      'local loopback',
    );

    // Loopback HTTP URL should normalize trailing slash and save
    mirrorInput.value = 'http://127.0.0.1:8080/';
    mirrorInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    mirrorForm.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(settings.hfMirrorUrl()).toBe('http://127.0.0.1:8080');
    expect(settings.hasHfMirrorUrl()).toBe(true);
    expect(mirrorInput.getAttribute('aria-invalid')).toBeNull();
    expect(el.querySelector('[data-testid="hf-mirror-status-badge"]')?.textContent?.trim()).toBe(
      'Configured',
    );
    expect(el.querySelector('[data-testid="hf-mirror-saved-msg"]')?.textContent).toContain(
      'Hugging Face mirror URL saved to IndexedDB.',
    );

    const clearBtn = el.querySelector('[data-testid="clear-hf-mirror-btn"]') as HTMLButtonElement;
    expect(clearBtn).toBeTruthy();
    clearBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(settings.hasHfMirrorUrl()).toBe(false);
    expect(el.querySelector('[data-testid="hf-mirror-status-badge"]')?.textContent?.trim()).toBe(
      'Default (huggingface.co)',
    );
  });

  it('hides the legacy Software Factory toggle card', async () => {
    const fixture = TestBed.createComponent(SettingsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="legacy-experimental-card"]')).toBeNull();
    expect(el.querySelector('[data-testid="toggle-software-factory-btn"]')).toBeNull();
    expect(el.querySelector('[data-testid="sandbox-bridge-card"]')).toBeTruthy();
  });
});
