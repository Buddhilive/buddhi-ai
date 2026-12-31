import { describe, expect, it } from 'vitest';
import { createActor } from 'xstate';
import { createFactoryFixMachine, type FixActionOutcome, type FixVerifyResult } from './factory-fix-machine';

function waitForDone<T>(actor: ReturnType<typeof createActor>): Promise<T> {
  return new Promise((resolve, reject) => {
    actor.subscribe({
      complete: () => resolve(actor.getSnapshot().output as T),
      error: (err) => reject(err),
    });
    actor.start();
  });
}

describe('factoryFixMachine (XState v5)', () => {
  it('completes immediately when initial verification passes', async () => {
    const machine = createFactoryFixMachine({
      verify: async (): Promise<FixVerifyResult> => ({
        passed: true,
        corrupt: false,
        errorSignature: '',
        errorSummary: '',
        astValidCount: 1,
      }),
      fixStep: async () => {
        throw new Error('fixStep should not be called');
      },
      restore: async () => ({ restored: false }),
    });

    const out = await waitForDone<any>(
      createActor(machine, { input: { targetPath: 'src/lib/types.ts', maxAttempts: 3 } }),
    );
    expect(out.passed).toBe(true);
    expect(out.attempts).toBe(0);
    expect(out.ladder).toEqual(['passed']);
  });

  it('patches then re-verifies to pass', async () => {
    let verifyCount = 0;
    const machine = createFactoryFixMachine({
      verify: async () => {
        verifyCount++;
        return verifyCount === 1
          ? {
              passed: false,
              corrupt: false,
              errorSignature: 'TS2307:missing',
              errorSummary: 'Missing module',
              astValidCount: 1,
            }
          : {
              passed: true,
              corrupt: false,
              errorSignature: '',
              errorSummary: '',
              astValidCount: 2,
            };
      },
      fixStep: async ({ mode }) => {
        expect(mode).toBe('patch');
        return { kind: 'applied', mutated: true, lesson: 'Fixed import path.' };
      },
      restore: async () => ({ restored: false }),
    });

    const out = await waitForDone<any>(
      createActor(machine, { input: { targetPath: 'src/lib/types.ts', maxAttempts: 3 } }),
    );
    expect(out.passed).toBe(true);
    expect(out.attempts).toBe(1);
    expect(out.lessons).toEqual(['Fixed import path.']);
  });

  it('escalates from repeated patch to rewrite, then rolls back and pauses when rewrite fails', async () => {
    const modes: string[] = [];
    let restoredCalls = 0;
    const machine = createFactoryFixMachine({
      verify: async () => ({
        passed: false,
        corrupt: false,
        errorSignature: 'TS1005:brace',
        errorSummary: 'Unclosed {',
        astValidCount: 0,
      }),
      fixStep: async ({ mode }): Promise<FixActionOutcome> => {
        modes.push(mode);
        if (mode === 'patch') {
          return { kind: 'repeat', message: 'Identical patch repeated' };
        }
        return { kind: 'invalid', message: 'Malformed envelope rejected' };
      },
      restore: async () => {
        restoredCalls++;
        return { restored: true };
      },
    });

    const out = await waitForDone<any>(
      createActor(machine, {
        input: { targetPath: 'src/lib/types.ts', maxAttempts: 1, maxPatchAttempts: 2 },
      }),
    );
    expect(out.passed).toBe(false);
    expect(modes).toEqual(['patch', 'rewrite']);
    expect(restoredCalls).toBe(1);
    expect(out.ladder).toContain('escalate_to_rewrite');
    expect(out.ladder).toContain('rollback_paused');
  });

  it('restores corrupted tool-envelope file automatically before diagnosing (Tzt1Bn3LXCoY replay)', async () => {
    let verifyCount = 0;
    let restored = false;
    const machine = createFactoryFixMachine({
      verify: async () => {
        verifyCount++;
        if (verifyCount === 1) {
          return {
            passed: false,
            corrupt: true,
            errorSignature: 'FACTORY_JSON_ENVELOPE',
            errorSummary: 'File contains a tool-call JSON envelope instead of source code',
            astValidCount: 0,
          };
        }
        return {
          passed: true,
          corrupt: false,
          errorSignature: '',
          errorSummary: '',
          astValidCount: 1,
        };
      },
      restore: async () => {
        restored = true;
        return { restored: true };
      },
      fixStep: async () => ({ kind: 'applied', mutated: true, lesson: 'Re-applied clean fix' }),
    });

    const out = await waitForDone<any>(
      createActor(machine, { input: { targetPath: 'src/lib/types.ts', maxAttempts: 3 } }),
    );
    expect(restored).toBe(true);
    expect(out.passed).toBe(true);
    expect(out.ladder).toContain('corrupt_detected');
    expect(out.ladder).toContain('restored_corrupt');
  });

  it('reroutes fixStep to a different faulty file resolved from stack trace and re-verifies whole preview', async () => {
    let verifyCount = 0;
    const patchedTargets: string[] = [];
    const machine = createFactoryFixMachine({
      verify: async () => {
        verifyCount++;
        if (verifyCount === 1) {
          return {
            passed: false,
            corrupt: false,
            errorSignature: 'ReferenceError: getThemeClasses is not defined at Header',
            errorSummary: 'ReferenceError: getThemeClasses is not defined at Header',
            astValidCount: 3,
            resolvedTargetPath: 'src/components/layout/Header.tsx',
          };
        }
        return {
          passed: true,
          corrupt: false,
          errorSignature: '',
          errorSummary: '',
          astValidCount: 3,
        };
      },
      restore: async () => ({ restored: false }),
      fixStep: async ({ targetPath, mode }) => {
        patchedTargets.push(`${mode}:${targetPath}`);
        return { kind: 'applied', mutated: true, lesson: 'Removed unknown getThemeClasses helper' };
      },
    });

    const out = await waitForDone<any>(
      createActor(machine, { input: { targetPath: 'src/app/page.tsx', maxAttempts: 3 } }),
    );
    expect(out.passed).toBe(true);
    expect(patchedTargets).toEqual(['patch:src/components/layout/Header.tsx']);
    expect(out.ladder).toContain('target_rerouted');
    expect(out.ladder).toContain('passed');
    expect(verifyCount).toBe(2);
  });

  it('honors initialVerify.resolvedTargetPath when skipInitialVerify is true', async () => {
    const patchedTargets: string[] = [];
    const machine = createFactoryFixMachine({
      verify: async () => ({
        passed: true,
        corrupt: false,
        errorSignature: '',
        errorSummary: '',
        astValidCount: 3,
      }),
      restore: async () => ({ restored: false }),
      fixStep: async ({ targetPath, mode }) => {
        patchedTargets.push(`${mode}:${targetPath}`);
        return { kind: 'applied', mutated: true };
      },
    });

    const out = await waitForDone<any>(
      createActor(machine, {
        input: {
          targetPath: 'src/app/page.tsx',
          maxAttempts: 3,
          skipInitialVerify: true,
          initialVerify: {
            passed: false,
            corrupt: false,
            errorSignature: 'ReferenceError: getThemeClasses is not defined at Header',
            errorSummary: 'ReferenceError: getThemeClasses is not defined at Header',
            astValidCount: 3,
            resolvedTargetPath: 'src/components/layout/Header.tsx',
          },
        },
      }),
    );
    expect(out.passed).toBe(true);
    expect(patchedTargets).toEqual(['patch:src/components/layout/Header.tsx']);
  });
});
