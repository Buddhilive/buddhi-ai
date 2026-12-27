import { describe, expect, it, vi } from 'vitest';
import { labActiveRunGuard, type CanDeactivateLabWorkspace } from './lab-active-run.guard';

describe('labActiveRunGuard', () => {
  it('delegates to component.canDeactivateLab() and returns its boolean/promise result', async () => {
    const allowedComp: CanDeactivateLabWorkspace = {
      canDeactivateLab: vi.fn(() => true),
    };
    const blockedComp: CanDeactivateLabWorkspace = {
      canDeactivateLab: vi.fn(async () => false),
    };

    expect(labActiveRunGuard(allowedComp, {} as never, {} as never, {} as never)).toBe(true);
    await expect(
      labActiveRunGuard(blockedComp, {} as never, {} as never, {} as never),
    ).resolves.toBe(false);
  });
});
