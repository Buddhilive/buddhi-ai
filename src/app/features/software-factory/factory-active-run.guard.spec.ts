import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { describe, expect, it } from 'vitest';
import {
  factoryActiveRunGuard,
  type CanDeactivateFactoryWorkspace,
} from './factory-active-run.guard';

describe('factoryActiveRunGuard', () => {
  const dummyRoute = {} as ActivatedRouteSnapshot;
  const dummyState = {} as RouterStateSnapshot;

  it('allows deactivation when component has no canDeactivateFactory method', () => {
    const result = factoryActiveRunGuard(
      {} as CanDeactivateFactoryWorkspace,
      dummyRoute,
      dummyState,
      dummyState,
    );
    expect(result).toBe(true);
  });

  it('delegates to component.canDeactivateFactory()', () => {
    expect(
      factoryActiveRunGuard(
        { canDeactivateFactory: () => true },
        dummyRoute,
        dummyState,
        dummyState,
      ),
    ).toBe(true);

    expect(
      factoryActiveRunGuard(
        { canDeactivateFactory: () => false },
        dummyRoute,
        dummyState,
        dummyState,
      ),
    ).toBe(false);
  });
});
