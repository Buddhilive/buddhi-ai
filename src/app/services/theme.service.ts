import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  computed,
  DestroyRef,
  effect,
  inject,
  Injectable,
  InjectionToken,
  type EnvironmentProviders,
  makeEnvironmentProviders,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { FONT_DEFINITIONS, type FontName } from '../lib/tokens/fonts';
import { STYLE_PRESETS, type StyleName } from '../lib/tokens/styles';
import { THEMES, type ThemeName } from '../lib/tokens/themes';

import type { RestoreMode, ThemeBackupPreferences } from './backup.types';

export type ColorMode = 'light' | 'dark' | 'system';

export interface LkThemeConfig {
  readonly defaultMode?: ColorMode;
  readonly defaultTheme?: ThemeName | string;
  readonly defaultStyle?: StyleName | string;
  readonly defaultBodyFont?: FontName | string;
  readonly defaultHeadingFont?: FontName | string;
  readonly storageKey?: string;
  readonly syncThemeAttribute?: boolean;
}

export const LK_THEME_CONFIG = new InjectionToken<LkThemeConfig>('LK_THEME_CONFIG');

const DEFAULT_STORAGE_KEY = 'lk-theme-preferences';

const VALID_THEMES = new Set<string>(THEMES.map((t) => t.name));
const VALID_STYLES = new Set<string>(STYLE_PRESETS.map((s) => s.name));
const FONT_BY_NAME = new Map<string, (typeof FONT_DEFINITIONS)[number]>(
  FONT_DEFINITIONS.map((f) => [f.name, f]),
);

interface StoredThemePrefs {
  mode?: ColorMode;
  theme?: string;
  style?: string;
  bodyFont?: string;
  headingFont?: string;
}

/**
 * Signal-based runtime theme, color-mode, style-preset, and font manager.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly config = inject(LK_THEME_CONFIG, { optional: true });

  private readonly storageKey = this.config?.storageKey ?? DEFAULT_STORAGE_KEY;
  private readonly shouldSyncThemeAttribute = this.config?.syncThemeAttribute ?? true;
  private readonly defaultMode: ColorMode = this.config?.defaultMode ?? 'system';
  private readonly defaultTheme = this.sanitizeTheme(this.config?.defaultTheme ?? 'neutral');
  private readonly defaultStyle = this.sanitizeStyle(this.config?.defaultStyle ?? 'vega');
  private readonly defaultBodyFont = this.sanitizeFont(this.config?.defaultBodyFont ?? 'inter');
  private readonly defaultHeadingFont = this.sanitizeFont(
    this.config?.defaultHeadingFont ?? 'inter',
  );

  private readonly systemDark = signal(false);

  private readonly _mode = signal<ColorMode>(this.defaultMode);
  private readonly _theme = signal<string>(this.defaultTheme);
  private readonly _style = signal<string>(this.defaultStyle);
  private readonly _bodyFont = signal<string>(this.defaultBodyFont);
  private readonly _headingFont = signal<string>(this.defaultHeadingFont);

  readonly mode = this._mode.asReadonly();
  readonly theme = this._theme.asReadonly();
  readonly style = this._style.asReadonly();
  readonly bodyFont = this._bodyFont.asReadonly();
  readonly headingFont = this._headingFont.asReadonly();

  readonly resolvedMode = computed<'light' | 'dark'>(() => {
    const current = this._mode();
    if (current === 'dark') return 'dark';
    if (current === 'light') return 'light';
    return this.systemDark() ? 'dark' : 'light';
  });

  constructor() {
    this.restoreFromStorage();
    this.initSystemColorSchemeListener();

    effect(() => {
      this.syncDom(
        this.resolvedMode(),
        this._theme(),
        this._style(),
        this._bodyFont(),
        this._headingFont(),
      );
    });
  }

  setMode(mode: ColorMode): void {
    this._mode.set(mode);
    this.saveToStorage();
  }

  setTheme(theme: string): void {
    this._theme.set(this.sanitizeTheme(theme));
    this.saveToStorage();
  }

  setStyle(style: string): void {
    this._style.set(this.sanitizeStyle(style));
    this.saveToStorage();
  }

  setBodyFont(font: string): void {
    this._bodyFont.set(this.sanitizeFont(font));
    this.saveToStorage();
  }

  setHeadingFont(font: string): void {
    this._headingFont.set(this.sanitizeFont(font));
    this.saveToStorage();
  }

  reset(): void {
    this._mode.set(this.defaultMode);
    this._theme.set(this.defaultTheme);
    this._style.set(this.defaultStyle);
    this._bodyFont.set(this.defaultBodyFont);
    this._headingFont.set(this.defaultHeadingFont);
    this.saveToStorage();
  }

  exportPreferences(): ThemeBackupPreferences {
    return {
      mode: this._mode(),
      theme: this._theme(),
      style: this._style(),
      bodyFont: this._bodyFont(),
      headingFont: this._headingFont(),
    };
  }

  restorePreferences(prefs: ThemeBackupPreferences | undefined, mode: RestoreMode): void {
    if (!prefs) {
      if (mode === 'replace') {
        this.reset();
      }
      return;
    }

    if (mode === 'replace') {
      this._mode.set(
        prefs.mode === 'light' || prefs.mode === 'dark' || prefs.mode === 'system'
          ? prefs.mode
          : this.defaultMode,
      );
      this._theme.set(
        typeof prefs.theme === 'string' ? this.sanitizeTheme(prefs.theme) : this.defaultTheme,
      );
      this._style.set(
        typeof prefs.style === 'string' ? this.sanitizeStyle(prefs.style) : this.defaultStyle,
      );
      this._bodyFont.set(
        typeof prefs.bodyFont === 'string'
          ? this.sanitizeFont(prefs.bodyFont)
          : this.defaultBodyFont,
      );
      this._headingFont.set(
        typeof prefs.headingFont === 'string'
          ? this.sanitizeFont(prefs.headingFont)
          : this.defaultHeadingFont,
      );
    } else {
      if (prefs.mode === 'light' || prefs.mode === 'dark' || prefs.mode === 'system') {
        this._mode.set(prefs.mode);
      }
      if (typeof prefs.theme === 'string') {
        this._theme.set(this.sanitizeTheme(prefs.theme));
      }
      if (typeof prefs.style === 'string') {
        this._style.set(this.sanitizeStyle(prefs.style));
      }
      if (typeof prefs.bodyFont === 'string') {
        this._bodyFont.set(this.sanitizeFont(prefs.bodyFont));
      }
      if (typeof prefs.headingFont === 'string') {
        this._headingFont.set(this.sanitizeFont(prefs.headingFont));
      }
    }

    this.saveToStorage();
  }

  private sanitizeTheme(theme: string): string {
    return VALID_THEMES.has(theme) ? theme : 'neutral';
  }

  private sanitizeStyle(style: string): string {
    return VALID_STYLES.has(style) ? style : 'vega';
  }

  private sanitizeFont(font: string): string {
    return FONT_BY_NAME.has(font) ? font : 'inter';
  }

  private initSystemColorSchemeListener(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const win = this.document.defaultView;
    if (!win || typeof win.matchMedia !== 'function') return;

    const mql = win.matchMedia('(prefers-color-scheme: dark)');
    this.systemDark.set(mql.matches);

    const onChange = (event: MediaQueryListEvent) => {
      this.systemDark.set(event.matches);
    };

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      this.destroyRef.onDestroy(() => mql.removeEventListener('change', onChange));
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(onChange);
      this.destroyRef.onDestroy(() => mql.removeListener(onChange));
    }
  }

  private syncDom(
    resolvedMode: 'light' | 'dark',
    theme: string,
    style: string,
    bodyFont: string,
    headingFont: string,
  ): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const root = this.document.documentElement;
    if (!root) return;

    root.classList.toggle('dark', resolvedMode === 'dark');
    if (this.shouldSyncThemeAttribute) {
      root.setAttribute('data-theme', theme);
    }
    root.setAttribute('data-style', style);

    const bodyDef = FONT_BY_NAME.get(bodyFont);
    if (bodyDef) {
      root.style.setProperty('--font-sans', bodyDef.family);
    }

    const headingDef = FONT_BY_NAME.get(headingFont);
    if (headingDef) {
      root.style.setProperty('--font-heading', headingDef.family);
    }
  }

  private restoreFromStorage(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const raw = this.document.defaultView?.localStorage?.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as StoredThemePrefs;
      if (parsed.mode === 'light' || parsed.mode === 'dark' || parsed.mode === 'system') {
        this._mode.set(parsed.mode);
      }
      if (typeof parsed.theme === 'string') {
        this._theme.set(this.sanitizeTheme(parsed.theme));
      }
      if (typeof parsed.style === 'string') {
        this._style.set(this.sanitizeStyle(parsed.style));
      }
      if (typeof parsed.bodyFont === 'string') {
        this._bodyFont.set(this.sanitizeFont(parsed.bodyFont));
      }
      if (typeof parsed.headingFont === 'string') {
        this._headingFont.set(this.sanitizeFont(parsed.headingFont));
      }
    } catch {
      // Gracefully degrade when localStorage is unavailable or throws SecurityError
    }
  }

  private saveToStorage(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const payload: StoredThemePrefs = {
        mode: this._mode(),
        theme: this._theme(),
        style: this._style(),
        bodyFont: this._bodyFont(),
        headingFont: this._headingFont(),
      };
      this.document.defaultView?.localStorage?.setItem(
        this.storageKey,
        JSON.stringify(payload),
      );
    } catch {
      // Gracefully degrade when localStorage throws SecurityError or QuotaExceededError
    }
  }
}

/**
 * Configures default theme, color-mode, style preset, and font options for `ThemeService`.
 */
export function provideLkTheme(config: LkThemeConfig = {}): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: LK_THEME_CONFIG, useValue: config },
  ]);
}
