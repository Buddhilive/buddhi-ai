import type { CanDeactivateFn } from '@angular/router';

export interface CanDeactivateFactoryWorkspace {
  canDeactivateFactory(): boolean | Promise<boolean>;
}

/**
 * Blocks in-app navigation away from an active running Software Factory turn
 * until the user confirms via the workspace confirmation handler.
 */
export const factoryActiveRunGuard: CanDeactivateFn<CanDeactivateFactoryWorkspace> = (
  component,
) => {
  if (!component || typeof component.canDeactivateFactory !== 'function') {
    return true;
  }
  return component.canDeactivateFactory();
};
