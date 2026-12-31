import { inject } from '@angular/core';
import { CanMatchFn, Router } from '@angular/router';
import { SettingsService } from '../../services/settings.service';

/**
 * Gates legacy `/app/factory/**` routes behind the default-off
 * `experimentalSoftwareFactory` feature flag. Uses `canMatch` so lazy
 * factory chunks are not downloaded when the feature is disabled.
 */
export const softwareFactoryEnabledGuard: CanMatchFn = async () => {
  const settings = inject(SettingsService);
  const router = inject(Router);

  if (!settings.isLoaded()) {
    await settings.loadSettings();
  }

  return settings.experimentalSoftwareFactory() ? true : router.createUrlTree(['/app/chat']);
};
