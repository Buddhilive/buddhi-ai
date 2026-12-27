import type { CanDeactivateFn } from '@angular/router';

export interface CanDeactivateLabWorkspace {
  canDeactivateLab(): boolean | Promise<boolean>;
}

/**
 * Blocks in-app navigation away from an active running Agent Laboratory turn
 * until the user confirms via the in-page alert dialog.
 */
export const labActiveRunGuard: CanDeactivateFn<CanDeactivateLabWorkspace> = (component) => {
  if (!component || typeof component.canDeactivateLab !== 'function') {
    return true;
  }
  return component.canDeactivateLab();
};
