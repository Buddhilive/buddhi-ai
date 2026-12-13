import { DOCUMENT } from '@angular/common';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SwUpdate, type UnrecoverableStateEvent, type VersionEvent } from '@angular/service-worker';
import { BehaviorSubject, Subject } from 'rxjs';
import { PwaUpdateService } from './pwa-update.service';
import { LkToastService } from './toast.service';

describe('PwaUpdateService', () => {
  let versionUpdates$: Subject<VersionEvent>;
  let unrecoverable$: Subject<UnrecoverableStateEvent>;
  let isStable$: BehaviorSubject<boolean>;
  let swUpdateMock: {
    isEnabled: boolean;
    versionUpdates: Subject<VersionEvent>;
    unrecoverable: Subject<UnrecoverableStateEvent>;
    checkForUpdate: ReturnType<typeof vi.fn>;
  };
  let toastMock: { info: ReturnType<typeof vi.fn> };
  let reloadSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();

    versionUpdates$ = new Subject<VersionEvent>();
    unrecoverable$ = new Subject<UnrecoverableStateEvent>();
    isStable$ = new BehaviorSubject<boolean>(false);

    swUpdateMock = {
      isEnabled: true,
      versionUpdates: versionUpdates$,
      unrecoverable: unrecoverable$,
      checkForUpdate: vi.fn().mockResolvedValue(false),
    };
    toastMock = {
      info: vi.fn().mockReturnValue('toast-1'),
    };
    reloadSpy = vi.fn();

    TestBed.configureTestingModule({
      providers: [
        { provide: SwUpdate, useValue: swUpdateMock },
        { provide: ApplicationRef, useValue: { isStable: isStable$.asObservable() } },
        { provide: LkToastService, useValue: toastMock },
        {
          provide: DOCUMENT,
          useValue: {
            location: { reload: reloadSpy },
            defaultView: window,
          },
        },
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls for updates every hour only after ApplicationRef.isStable emits true', async () => {
    const service = TestBed.inject(PwaUpdateService);
    service.init();

    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(swUpdateMock.checkForUpdate).not.toHaveBeenCalled();

    isStable$.next(true);
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(swUpdateMock.checkForUpdate).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(swUpdateMock.checkForUpdate).toHaveBeenCalledTimes(2);
  });

  it('transitions status on VERSION_DETECTED and prompts reload on VERSION_READY', () => {
    const service = TestBed.inject(PwaUpdateService);
    service.init();

    versionUpdates$.next({ type: 'VERSION_DETECTED', version: { hash: 'v2' } });
    expect(service.status()).toBe('updating');

    versionUpdates$.next({
      type: 'VERSION_READY',
      currentVersion: { hash: 'v1' },
      latestVersion: { hash: 'v2' },
    });
    expect(service.status()).toBe('ready');
    expect(toastMock.info).toHaveBeenCalledTimes(1);

    const options = toastMock.info.mock.calls[0]?.[1] as { action?: { onClick: (e: MouseEvent) => void } };
    options.action?.onClick(new MouseEvent('click'));
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('reloads immediately on VERSION_READY when autoReloadOnReady is true', () => {
    const service = TestBed.inject(PwaUpdateService);
    service.init({ autoReloadOnReady: true });

    versionUpdates$.next({
      type: 'VERSION_READY',
      currentVersion: { hash: 'v1' },
      latestVersion: { hash: 'v2' },
    });

    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(toastMock.info).not.toHaveBeenCalled();
  });

  it('reloads automatically when an unrecoverable state occurs', () => {
    const service = TestBed.inject(PwaUpdateService);
    service.init();

    unrecoverable$.next({ type: 'UNRECOVERABLE_STATE', reason: 'missing chunk' });
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('does nothing when SwUpdate is disabled', async () => {
    swUpdateMock.isEnabled = false;
    const service = TestBed.inject(PwaUpdateService);
    service.init();

    isStable$.next(true);
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(swUpdateMock.checkForUpdate).not.toHaveBeenCalled();
    await expect(service.checkForUpdate()).resolves.toBe(false);
  });

  it('suppresses changelog on first visit and shows it after version change or VERSION_READY reload', () => {
    const service = TestBed.inject(PwaUpdateService);
    service.init();

    expect(service.showChangelog()).toBe(false);
    expect(localStorage.getItem('buddhi_ai_last_seen_version')).toBe(service.version());

    // Simulate reload after VERSION_READY
    versionUpdates$.next({
      type: 'VERSION_READY',
      currentVersion: { hash: 'v1' },
      latestVersion: { hash: 'v2' },
    });
    service.reload();
    expect(localStorage.getItem('buddhi_ai_pending_changelog')).toBe('1');

    // Simulate fresh boot after reload
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: SwUpdate, useValue: swUpdateMock },
        { provide: ApplicationRef, useValue: { isStable: isStable$.asObservable() } },
        { provide: LkToastService, useValue: toastMock },
        {
          provide: DOCUMENT,
          useValue: {
            location: { reload: reloadSpy },
            defaultView: window,
          },
        },
      ],
    });
    const reloadedService = TestBed.inject(PwaUpdateService);
    reloadedService.init();

    expect(reloadedService.showChangelog()).toBe(true);
    reloadedService.dismissChangelog();
    expect(reloadedService.showChangelog()).toBe(false);
    expect(localStorage.getItem('buddhi_ai_pending_changelog')).toBeNull();
  });

  it('shows changelog when stored last_seen_version differs from current version', () => {
    localStorage.setItem('buddhi_ai_last_seen_version', '0.0.1-old');
    const service = TestBed.inject(PwaUpdateService);
    service.init();

    expect(service.showChangelog()).toBe(true);
  });
});
