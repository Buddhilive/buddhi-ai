import { OverlayContainer } from '@angular/cdk/overlay';
import { TestBed } from '@angular/core/testing';
import { ThemeService } from '../../services/theme.service';
import { ModeToggleComponent } from './mode-toggle.component';

describe('ModeToggleComponent', () => {
  let overlayContainer: OverlayContainer;

  beforeEach(async () => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');

    await TestBed.configureTestingModule({
      imports: [ModeToggleComponent],
    }).compileComponents();

    overlayContainer = TestBed.inject(OverlayContainer);
  });

  afterEach(() => {
    overlayContainer.ngOnDestroy();
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('renders an accessible theme toggle trigger', () => {
    const fixture = TestBed.createComponent(ModeToggleComponent);
    fixture.detectChanges();

    const trigger = (fixture.nativeElement as HTMLElement).querySelector(
      'button[aria-label="Toggle theme"]',
    );
    expect(trigger).toBeTruthy();
  });

  it('opens the dropdown menu, highlights the active mode, and switches between Light, Dark, and System', () => {
    const theme = TestBed.inject(ThemeService);
    const fixture = TestBed.createComponent(ModeToggleComponent);
    fixture.detectChanges();

    const trigger = (fixture.nativeElement as HTMLElement).querySelector(
      'button[aria-label="Toggle theme"]',
    ) as HTMLButtonElement;

    trigger.click();
    fixture.detectChanges();

    const items = Array.from(
      overlayContainer
        .getContainerElement()
        .querySelectorAll<HTMLButtonElement>('[lkDropdownMenuRadioItem]'),
    );
    expect(items.map((el) => el.textContent?.trim())).toEqual(['Light', 'Dark', 'System']);
    expect(items.find((el) => el.textContent?.trim() === 'System')?.getAttribute('data-state')).toBe(
      'checked',
    );
    expect(items.find((el) => el.textContent?.trim() === 'Dark')?.getAttribute('data-state')).toBe(
      'unchecked',
    );

    const darkItem = items.find((el) => el.textContent?.trim() === 'Dark');
    darkItem?.click();
    fixture.detectChanges();
    expect(theme.mode()).toBe('dark');
    expect(theme.resolvedMode()).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    trigger.click();
    fixture.detectChanges();
    const reopenedAfterDark = Array.from(
      overlayContainer
        .getContainerElement()
        .querySelectorAll<HTMLButtonElement>('[lkDropdownMenuRadioItem]'),
    );
    expect(
      reopenedAfterDark.find((el) => el.textContent?.trim() === 'Dark')?.getAttribute('data-state'),
    ).toBe('checked');
    expect(
      reopenedAfterDark
        .find((el) => el.textContent?.trim() === 'System')
        ?.getAttribute('data-state'),
    ).toBe('unchecked');

    const lightItem = reopenedAfterDark.find((el) => el.textContent?.trim() === 'Light');
    lightItem?.click();
    fixture.detectChanges();
    expect(theme.mode()).toBe('light');
    expect(theme.resolvedMode()).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    trigger.click();
    fixture.detectChanges();
    const systemItem = Array.from(
      overlayContainer
        .getContainerElement()
        .querySelectorAll<HTMLButtonElement>('[lkDropdownMenuRadioItem]'),
    ).find((el) => el.textContent?.trim() === 'System');
    systemItem?.click();
    fixture.detectChanges();
    expect(theme.mode()).toBe('system');
  });
});
