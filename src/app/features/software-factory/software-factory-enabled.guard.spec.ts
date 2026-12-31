import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PartialMatchRouteSnapshot, Route, Router, UrlSegment, UrlTree } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { SettingsService } from '../../services/settings.service';
import { softwareFactoryEnabledGuard } from './software-factory-enabled.guard';

describe('softwareFactoryEnabledGuard', () => {
  function setup(options: { enabled: boolean; loaded: boolean }) {
    const isLoaded = signal(options.loaded);
    const experimentalSoftwareFactory = signal(options.enabled);
    const loadSettings = vi.fn(async () => {
      isLoaded.set(true);
    });

    TestBed.configureTestingModule({
      providers: [
        {
          provide: SettingsService,
          useValue: {
            isLoaded,
            experimentalSoftwareFactory,
            loadSettings,
          },
        },
      ],
    });

    const router = TestBed.inject(Router);
    const run = () =>
      TestBed.runInInjectionContext(() =>
        softwareFactoryEnabledGuard(
          { path: 'factory' } as Route,
          [new UrlSegment('factory', {})],
          {} as PartialMatchRouteSnapshot,
        ),
      );

    return { run, router, loadSettings };
  }

  it('redirects to /app/chat when experimentalSoftwareFactory is false', async () => {
    const { run, router, loadSettings } = setup({ enabled: false, loaded: true });
    const result = await run();
    expect(loadSettings).not.toHaveBeenCalled();
    expect(result).toBeInstanceOf(UrlTree);
    expect(router.serializeUrl(result as UrlTree)).toBe('/app/chat');
  });

  it('allows matching when experimentalSoftwareFactory is true', async () => {
    const { run, loadSettings } = setup({ enabled: true, loaded: true });
    const result = await run();
    expect(loadSettings).not.toHaveBeenCalled();
    expect(result).toBe(true);
  });

  it('awaits loadSettings when settings are not yet loaded', async () => {
    const { run, loadSettings } = setup({ enabled: true, loaded: false });
    const result = await run();
    expect(loadSettings).toHaveBeenCalledTimes(1);
    expect(result).toBe(true);
  });
});
