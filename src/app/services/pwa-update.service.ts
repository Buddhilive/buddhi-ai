import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  ApplicationRef,
  DestroyRef,
  Injectable,
  PLATFORM_ID,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate } from '@angular/service-worker';
import { first, interval, switchMap } from 'rxjs';
import { APP_VERSION } from '../version';
import { LkToastService } from './toast.service';

export type PwaUpdateStatus = 'idle' | 'checking' | 'updating' | 'ready' | 'error';

export interface PwaUpdateInitOptions {
  readonly autoReloadOnReady?: boolean;
}

const POLL_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
const LAST_SEEN_VERSION_KEY = 'buddhi_ai_last_seen_version';
const PENDING_CHANGELOG_KEY = 'buddhi_ai_pending_changelog';

/**
 * Coordinates service worker update polling, user reload prompts, and
 * automatic recovery from unrecoverable service worker states.
 */
@Injectable({ providedIn: 'root' })
export class PwaUpdateService {
  private readonly swUpdate = inject(SwUpdate, { optional: true });
  private readonly appRef = inject(ApplicationRef);
  private readonly toast = inject(LkToastService);
  private readonly document = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);

  private readonly _status = signal<PwaUpdateStatus>('idle');
  private readonly _version = signal(APP_VERSION);
  private readonly _showChangelog = signal(false);

  readonly status = this._status.asReadonly();
  readonly version = this._version.asReadonly();
  readonly showChangelog = this._showChangelog.asReadonly();
  readonly isEnabled = this.swUpdate?.isEnabled ?? false;

  private initialized = false;
  private updateToastShown = false;

  init(options?: PwaUpdateInitOptions): void {
    if (this.initialized) return;
    this.initialized = true;

    this.evaluatePostUpdateChangelog();

    if (!isPlatformBrowser(this.platformId) || !this.swUpdate?.isEnabled) {
      return;
    }

    this.swUpdate.versionUpdates
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        switch (event.type) {
          case 'VERSION_DETECTED':
            this._status.set('updating');
            break;
          case 'VERSION_READY':
            this._status.set('ready');
            if (options?.autoReloadOnReady) {
              this.reload();
              return;
            }
            this.notifyUpdateReady();
            break;
          case 'VERSION_INSTALLATION_FAILED':
            this._status.set('error');
            break;
          case 'NO_NEW_VERSION_DETECTED':
            if (this._status() === 'checking') {
              this._status.set('idle');
            }
            break;
        }
      });

    this.swUpdate.unrecoverable
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.reload();
      });

    this.appRef.isStable
      .pipe(
        first((stable) => stable === true),
        switchMap(() => interval(POLL_INTERVAL_MS)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        void this.checkForUpdate();
      });
  }

  async checkForUpdate(): Promise<boolean> {
    if (!isPlatformBrowser(this.platformId) || !this.swUpdate?.isEnabled) {
      return false;
    }

    const current = this._status();
    if (current === 'checking' || current === 'updating') {
      return false;
    }

    this._status.set('checking');
    try {
      const updateFound = await this.swUpdate.checkForUpdate();
      if (!updateFound && this._status() === 'checking') {
        this._status.set('idle');
      }
      return updateFound;
    } catch {
      this._status.set('error');
      return false;
    }
  }

  reload(): void {
    if (this._status() === 'ready') {
      this.writeStorage(PENDING_CHANGELOG_KEY, '1');
    }
    this.document.location.reload();
  }

  dismissChangelog(): void {
    this._showChangelog.set(false);
    this.writeStorage(LAST_SEEN_VERSION_KEY, this._version());
    this.removeStorage(PENDING_CHANGELOG_KEY);
  }

  private evaluatePostUpdateChangelog(): void {
    if (!isPlatformBrowser(this.platformId)) return;

    const pending = this.readStorage(PENDING_CHANGELOG_KEY) === '1';
    const lastSeen = this.readStorage(LAST_SEEN_VERSION_KEY);

    if (pending || (lastSeen !== null && lastSeen !== this._version())) {
      this._showChangelog.set(true);
      return;
    }

    if (lastSeen === null) {
      this.writeStorage(LAST_SEEN_VERSION_KEY, this._version());
    }
  }

  private readStorage(key: string): string | null {
    try {
      return this.document.defaultView?.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  private writeStorage(key: string, value: string): void {
    try {
      this.document.defaultView?.localStorage?.setItem(key, value);
    } catch {
      // Ignore storage quota or privacy-mode restrictions.
    }
  }

  private removeStorage(key: string): void {
    try {
      this.document.defaultView?.localStorage?.removeItem(key);
    } catch {
      // Ignore storage quota or privacy-mode restrictions.
    }
  }

  private notifyUpdateReady(): void {
    if (this.updateToastShown) return;
    this.updateToastShown = true;

    this.toast.info('Update available', {
      description: 'A new version of BuddhiAI is ready.',
      duration: Infinity,
      action: {
        label: 'Reload',
        onClick: () => this.reload(),
      },
    });
  }
}
