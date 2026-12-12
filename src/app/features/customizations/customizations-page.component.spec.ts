import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGINE_OVERRIDES } from '../../services/ai-persona';
import { SettingsService } from '../../services/settings.service';
import { LkSidebarService } from '../../services/sidebar.service';
import { CustomizationsPageComponent } from './customizations-page.component';

describe('CustomizationsPageComponent', () => {
  let fixture: ComponentFixture<CustomizationsPageComponent>;
  let settings: SettingsService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CustomizationsPageComponent],
      providers: [LkSidebarService, provideRouter([])],
    }).compileComponents();

    settings = TestBed.inject(SettingsService);
    fixture = TestBed.createComponent(CustomizationsPageComponent);
    fixture.detectChanges();
  });

  it('defaults agent name to Buddhi and exposes humanizer level controls', () => {
    const nameInput = fixture.nativeElement.querySelector(
      '[data-testid="agent-name-input"]',
    ) as HTMLInputElement;
    expect(nameInput.value).toBe('Buddhi');

    const naturalRadio = fixture.nativeElement.querySelector(
      '[data-testid="humanizer-level-natural"]',
    ) as HTMLInputElement;
    expect(naturalRadio.checked).toBe(true);
  });

  it('resets engine overrides to defaults when Reset to Engine Defaults is clicked', async () => {
    const resetSpy = vi.spyOn(settings, 'resetEngineOverrides').mockResolvedValue();
    const toggleBtn = fixture.nativeElement.querySelector(
      '[data-testid="advanced-overrides-toggle"]',
    ) as HTMLButtonElement;
    toggleBtn.click();
    fixture.detectChanges();

    const tempInput = fixture.nativeElement.querySelector(
      '[data-testid="e2b-temp-input"]',
    ) as HTMLInputElement;
    tempInput.value = '0.5';
    tempInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const resetBtn = fixture.nativeElement.querySelector(
      '[data-testid="reset-engine-defaults-btn"]',
    ) as HTMLButtonElement;
    resetBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(resetSpy).toHaveBeenCalled();
    expect(tempInput.value).toBe(String(DEFAULT_ENGINE_OVERRIDES.litertE2b.temperature));
  });

  it('persists LiteRT-LM thinking toggles when Save is clicked without resetting drafts mid-save', async () => {
    await settings.saveEngineOverrides({
      ...DEFAULT_ENGINE_OVERRIDES,
      litertE2b: { ...DEFAULT_ENGINE_OVERRIDES.litertE2b, thinkingEnabled: false },
      litertE4b: { ...DEFAULT_ENGINE_OVERRIDES.litertE4b, thinkingEnabled: false },
    });

    const toggleBtn = fixture.nativeElement.querySelector(
      '[data-testid="advanced-overrides-toggle"]',
    ) as HTMLButtonElement;
    toggleBtn.click();
    fixture.detectChanges();

    const e2bToggle = fixture.nativeElement.querySelector(
      '[data-testid="e2b-thinking-toggle"]',
    ) as HTMLInputElement;
    const e4bToggle = fixture.nativeElement.querySelector(
      '[data-testid="e4b-thinking-toggle"]',
    ) as HTMLInputElement;

    e2bToggle.checked = true;
    e2bToggle.dispatchEvent(new Event('change'));
    e4bToggle.checked = true;
    e4bToggle.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(settings.engineOverrides().litertE2b.thinkingEnabled).toBe(true);
    expect(settings.engineOverrides().litertE4b.thinkingEnabled).toBe(true);
    expect(e2bToggle.checked).toBe(true);
    expect(e4bToggle.checked).toBe(true);
  });
});
