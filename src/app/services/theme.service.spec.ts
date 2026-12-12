import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ThemeService } from './theme.service';

describe('ThemeService backup & restore', () => {
  afterEach(() => {
    localStorage.removeItem('lk-theme-preferences');
  });

  it('exports preferences and sanitizes restored values in merge and replace modes', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: PLATFORM_ID, useValue: 'browser' }],
    });
    const service = TestBed.inject(ThemeService);

    service.setMode('dark');
    const exported = service.exportPreferences();
    expect(exported.mode).toBe('dark');

    service.restorePreferences(
      {
        mode: 'light',
        theme: 'not-a-valid-theme',
        style: 'not-a-valid-style',
      },
      'merge',
    );

    expect(service.mode()).toBe('light');
    expect(service.theme()).toBe('neutral');
    expect(service.style()).toBe('vega');

    service.restorePreferences(undefined, 'replace');
    expect(service.mode()).toBe('system');
  });
});
