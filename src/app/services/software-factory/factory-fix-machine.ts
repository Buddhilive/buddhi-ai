import { assign, fromPromise, setup } from 'xstate';

export type FixActionOutcome =
  | {
      readonly kind: 'applied';
      readonly mutated: boolean;
      readonly lesson?: string;
      readonly targetPath?: string;
      readonly content?: string;
    }
  | {
      readonly kind: 'ast_error';
      readonly message: string;
      readonly lesson?: string;
    }
  | {
      readonly kind: 'invalid';
      readonly message: string;
    }
  | {
      readonly kind: 'repeat';
      readonly message: string;
      readonly pattern?: string;
    }
  | {
      readonly kind: 'abort';
      readonly message: string;
    };

export interface FixVerifyResult {
  readonly passed: boolean;
  readonly corrupt: boolean;
  readonly errorSignature: string;
  readonly errorSummary: string;
  readonly astValidCount: number;
  readonly status?: string;
  /**
   * Optional faulty file resolved from stack-trace / TS2304 / syntax diagnostics
   * when the error originates in a different file than the paused task's file.
   */
  readonly resolvedTargetPath?: string;
}

export interface FixRestoreResult {
  readonly restored: boolean;
  readonly reason?: string;
}

export interface FactoryFixMachineInput {
  readonly targetPath: string;
  readonly maxAttempts: number;
  readonly maxPatchAttempts?: number;
  readonly maxRewriteAttempts?: number;
  readonly maxZeroProgressTurns?: number;
  readonly skipInitialVerify?: boolean;
  readonly initialVerify?: FixVerifyResult;
}

export interface FactoryFixMachineContext {
  readonly targetPath: string;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly patchAttempts: number;
  readonly maxPatchAttempts: number;
  readonly rewriteAttempts: number;
  readonly maxRewriteAttempts: number;
  readonly rollbacks: number;
  readonly zeroProgressStreak: number;
  readonly maxZeroProgressTurns: number;
  readonly escalateToRewrite: boolean;
  readonly lastErrorSignature: string;
  readonly lastErrorSummary: string;
  readonly lastNudge: string | null;
  readonly pauseReason: string | null;
  readonly lessons: readonly string[];
  readonly lastVerify: FixVerifyResult | null;
  readonly skipInitialVerify: boolean;
}

export interface FactoryFixMachineOutput {
  readonly passed: boolean;
  readonly attempts: number;
  readonly pauseReason?: string;
  readonly lastVerify: FixVerifyResult | null;
  readonly lessons: readonly string[];
  readonly ladder: readonly string[];
}

export interface FactoryFixActors {
  readonly verify: (input: {
    readonly targetPath: string;
    readonly attempt: number;
  }) => Promise<FixVerifyResult>;
  readonly fixStep: (input: {
    readonly targetPath: string;
    readonly mode: 'patch' | 'rewrite';
    readonly attempt: number;
    readonly maxAttempts: number;
    readonly errorSummary: string;
    readonly nudgeMessage: string | null;
  }) => Promise<FixActionOutcome>;
  readonly restore: (input: {
    readonly targetPath: string;
    readonly reason: string;
  }) => Promise<FixRestoreResult>;
  readonly onTransition?: (label: string, ctx: FactoryFixMachineContext) => void;
}

function appendLesson(
  existing: readonly string[],
  lesson?: string,
): readonly string[] {
  if (!lesson || !lesson.trim()) return existing;
  return [...existing, lesson.trim()];
}

/**
 * Creates a pure XState v5 statechart governing the Software Factory developer fix loop:
 *   verifying -> (done | restoringCorrupt | diagnosing)
 *   diagnosing -> (paused | rewriting | patching)
 *   patching -> (verifying | patching | rewriting | paused)
 *   rewriting -> (verifying | rollingBack)
 *   rollingBack -> (diagnosing | paused)
 *
 * All side effects are injected via `actors` so the machine is unit-testable with zero LLM calls.
 */
export function createFactoryFixMachine(actors: FactoryFixActors) {
  const ladder: string[] = [];
  const recordStep = (label: string, ctx: FactoryFixMachineContext) => {
    ladder.push(label);
    actors.onTransition?.(label, ctx);
  };

  return setup({
    types: {
      context: {} as FactoryFixMachineContext,
      input: {} as FactoryFixMachineInput,
      output: {} as FactoryFixMachineOutput,
    },
    actors: {
      verifyActor: fromPromise<
        FixVerifyResult,
        { readonly targetPath: string; readonly attempt: number }
      >(({ input }) => actors.verify(input)),
      fixStepActor: fromPromise<
        FixActionOutcome,
        {
          readonly targetPath: string;
          readonly mode: 'patch' | 'rewrite';
          readonly attempt: number;
          readonly maxAttempts: number;
          readonly errorSummary: string;
          readonly nudgeMessage: string | null;
        }
      >(({ input }) => actors.fixStep(input)),
      restoreActor: fromPromise<
        FixRestoreResult,
        { readonly targetPath: string; readonly reason: string }
      >(({ input }) => actors.restore(input)),
    },
    guards: {
      shouldSkipInitialVerify: ({ context }) =>
        context.skipInitialVerify && context.attempt === 0 && context.lastVerify !== null,
      isZeroProgressOrExhausted: ({ context }) =>
        context.attempt >= context.maxAttempts ||
        context.zeroProgressStreak >= context.maxZeroProgressTurns,
      shouldEscalateToRewrite: ({ context }) =>
        context.escalateToRewrite || context.patchAttempts >= context.maxPatchAttempts,
    },
  }).createMachine({
    id: 'factoryDevFix',
    initial: 'verifying',
    context: ({ input }) => ({
      targetPath:
        input.initialVerify?.resolvedTargetPath && input.initialVerify.resolvedTargetPath.trim().length > 0
          ? input.initialVerify.resolvedTargetPath
          : input.targetPath,
      attempt: 0,
      maxAttempts: Math.max(1, input.maxAttempts),
      patchAttempts: 0,
      maxPatchAttempts: Math.max(1, input.maxPatchAttempts ?? 2),
      rewriteAttempts: 0,
      maxRewriteAttempts: Math.max(1, input.maxRewriteAttempts ?? 1),
      rollbacks: 0,
      zeroProgressStreak: 0,
      maxZeroProgressTurns: Math.max(1, input.maxZeroProgressTurns ?? 3),
      escalateToRewrite: false,
      lastErrorSignature: input.initialVerify?.errorSignature ?? '',
      lastErrorSummary: input.initialVerify?.errorSummary ?? '',
      lastNudge: null,
      pauseReason: null,
      lessons: [],
      lastVerify: input.initialVerify ?? null,
      skipInitialVerify: Boolean(input.skipInitialVerify && input.initialVerify),
    }),
    states: {
      verifying: {
        always: [
          {
            guard: 'shouldSkipInitialVerify',
            target: 'diagnosing',
            actions: assign({ skipInitialVerify: false }),
          },
        ],
        invoke: {
          src: 'verifyActor',
          input: ({ context }) => ({
            targetPath: context.targetPath,
            attempt: context.attempt,
          }),
          onDone: [
            {
              guard: ({ event }) => event.output.passed,
              target: 'done',
              actions: assign(({ context, event }) => {
                recordStep('passed', context);
                return { lastVerify: event.output };
              }),
            },
            {
              guard: ({ context, event }) => event.output.corrupt && context.rollbacks < 1,
              target: 'restoringCorrupt',
              actions: assign(({ context, event }) => {
                const nextTargetPath =
                  event.output.resolvedTargetPath && event.output.resolvedTargetPath.trim().length > 0
                    ? event.output.resolvedTargetPath
                    : context.targetPath;
                recordStep('corrupt_detected', context);
                return {
                  targetPath: nextTargetPath,
                  lastVerify: event.output,
                  lastErrorSignature: event.output.errorSignature,
                  lastErrorSummary: event.output.errorSummary,
                };
              }),
            },
            {
              target: 'diagnosing',
              actions: assign(({ context, event }) => {
                const nextTargetPath =
                  event.output.resolvedTargetPath && event.output.resolvedTargetPath.trim().length > 0
                    ? event.output.resolvedTargetPath
                    : context.targetPath;
                const targetSwitched = nextTargetPath !== context.targetPath;
                const sameError =
                  !targetSwitched &&
                  context.lastErrorSignature.length > 0 &&
                  context.lastErrorSignature === event.output.errorSignature;
                const nextStreak = sameError ? context.zeroProgressStreak + 1 : 0;
                const escalate = targetSwitched ? false : sameError || context.escalateToRewrite;
                recordStep(
                  targetSwitched
                    ? 'target_rerouted'
                    : sameError
                      ? 'same_error_escalate'
                      : 'verify_failed',
                  { ...context, targetPath: nextTargetPath },
                );
                return {
                  targetPath: nextTargetPath,
                  patchAttempts: targetSwitched ? 0 : context.patchAttempts,
                  lastVerify: event.output,
                  lastErrorSignature: event.output.errorSignature,
                  lastErrorSummary: event.output.errorSummary,
                  zeroProgressStreak: nextStreak,
                  escalateToRewrite: escalate,
                };
              }),
            },
          ],
          onError: {
            target: 'paused',
            actions: assign(({ event }) => ({
              pauseReason: `Verification failed unexpectedly: ${
                event.error instanceof Error ? event.error.message : String(event.error)
              }`,
            })),
          },
        },
      },

      restoringCorrupt: {
        invoke: {
          src: 'restoreActor',
          input: ({ context }) => ({
            targetPath: context.targetPath,
            reason: 'corrupted_file_or_tool_envelope',
          }),
          onDone: {
            target: 'diagnosing',
            actions: assign(({ context, event }) => {
              recordStep(event.output.restored ? 'restored_corrupt' : 'restore_unavailable', context);
              return {
                rollbacks: context.rollbacks + 1,
                escalateToRewrite: !event.output.restored,
                lastNudge: event.output.restored
                  ? 'Corrupted file was automatically restored from last-known-good snapshot.'
                  : 'File is corrupted and no valid backup exists. Rewrite the entire valid file cleanly.',
              };
            }),
          },
          onError: {
            target: 'diagnosing',
            actions: assign(({ context }) => ({
              rollbacks: context.rollbacks + 1,
              escalateToRewrite: true,
            })),
          },
        },
      },

      diagnosing: {
        always: [
          {
            guard: 'isZeroProgressOrExhausted',
            target: 'paused',
            actions: assign(({ context }) => {
              recordStep('paused', context);
              const reason =
                context.zeroProgressStreak >= context.maxZeroProgressTurns
                  ? `Zero-progress stall detected on ${context.targetPath} after ${context.zeroProgressStreak} consecutive turns without progress.`
                  : `Dev self-check failed after ${context.attempt} attempt(s): ${context.lastErrorSummary || 'App failed to build or render.'}`;
              return { pauseReason: reason };
            }),
          },
          {
            guard: 'shouldEscalateToRewrite',
            target: 'rewriting',
            actions: assign(({ context }) => {
              recordStep(`rewrite_attempt_${context.rewriteAttempts + 1}`, context);
              return {
                attempt: context.attempt + 1,
                escalateToRewrite: false,
              };
            }),
          },
          {
            target: 'patching',
            actions: assign(({ context }) => {
              recordStep(`patch_attempt_${context.patchAttempts + 1}`, context);
              return {
                attempt: context.attempt + 1,
              };
            }),
          },
        ],
      },

      patching: {
        invoke: {
          src: 'fixStepActor',
          input: ({ context }) => ({
            targetPath: context.targetPath,
            mode: 'patch' as const,
            attempt: context.attempt,
            maxAttempts: context.maxAttempts,
            errorSummary: context.lastErrorSummary,
            nudgeMessage: context.lastNudge,
          }),
          onDone: [
            {
              guard: ({ event }) => event.output.kind === 'applied' && event.output.mutated,
              target: 'verifying',
              actions: assign(({ context, event }) => {
                if (event.output.kind !== 'applied') return {};
                return {
                  patchAttempts: context.patchAttempts + 1,
                  lastNudge: null,
                  lessons: appendLesson(context.lessons, event.output.lesson),
                };
              }),
            },
            {
              guard: ({ event }) => event.output.kind === 'abort',
              target: 'paused',
              actions: assign(({ event }) => ({
                pauseReason: event.output.kind === 'abort' ? event.output.message : 'Aborted',
              })),
            },
            {
              guard: ({ context, event }) =>
                event.output.kind === 'repeat' ||
                context.patchAttempts + 1 >= context.maxPatchAttempts,
              target: 'rewriting',
              actions: assign(({ context, event }) => {
                recordStep('escalate_to_rewrite', context);
                const msg =
                  event.output.kind === 'applied'
                    ? 'Patch did not mutate the file.'
                    : event.output.message;
                return {
                  patchAttempts: context.patchAttempts + 1,
                  lastNudge: `${msg} Escalating to full write_file rewrite.`,
                };
              }),
            },
            {
              target: 'patching',
              actions: assign(({ context, event }) => {
                const msg =
                  event.output.kind === 'applied'
                    ? 'Patch produced no changes.'
                    : event.output.message;
                return {
                  patchAttempts: context.patchAttempts + 1,
                  lastNudge: msg,
                  lessons:
                    event.output.kind === 'ast_error'
                      ? appendLesson(context.lessons, event.output.lesson)
                      : context.lessons,
                };
              }),
            },
          ],
          onError: {
            target: 'rewriting',
            actions: assign(({ event }) => ({
              lastNudge: `Patch turn error: ${
                event.error instanceof Error ? event.error.message : String(event.error)
              }`,
            })),
          },
        },
      },

      rewriting: {
        invoke: {
          src: 'fixStepActor',
          input: ({ context }) => ({
            targetPath: context.targetPath,
            mode: 'rewrite' as const,
            attempt: context.attempt,
            maxAttempts: context.maxAttempts,
            errorSummary: context.lastErrorSummary,
            nudgeMessage:
              context.lastNudge ??
              'Use write_file to emit the complete, valid fixed source file (never a JSON envelope).',
          }),
          onDone: [
            {
              guard: ({ event }) => event.output.kind === 'applied' && event.output.mutated,
              target: 'verifying',
              actions: assign(({ context, event }) => {
                if (event.output.kind !== 'applied') return {};
                return {
                  rewriteAttempts: context.rewriteAttempts + 1,
                  lastNudge: null,
                  lessons: appendLesson(context.lessons, event.output.lesson),
                };
              }),
            },
            {
              target: 'rollingBack',
              actions: assign(({ context, event }) => {
                const msg =
                  event.output.kind === 'applied'
                    ? 'Rewrite produced no mutation.'
                    : event.output.message;
                return {
                  rewriteAttempts: context.rewriteAttempts + 1,
                  lastNudge: msg,
                };
              }),
            },
          ],
          onError: {
            target: 'rollingBack',
            actions: assign(({ context, event }) => ({
              rewriteAttempts: context.rewriteAttempts + 1,
              lastNudge: `Rewrite turn error: ${
                event.error instanceof Error ? event.error.message : String(event.error)
              }`,
            })),
          },
        },
      },

      rollingBack: {
        invoke: {
          src: 'restoreActor',
          input: ({ context }) => ({
            targetPath: context.targetPath,
            reason: 'rewrite_failed_rollback',
          }),
          onDone: [
            {
              guard: ({ context, event }) =>
                event.output.restored &&
                context.rollbacks < 1 &&
                context.attempt < context.maxAttempts,
              target: 'diagnosing',
              actions: assign(({ context }) => {
                recordStep('rollback_restored', context);
                return {
                  rollbacks: context.rollbacks + 1,
                  lastNudge:
                    'Previous rewrite failed and was rolled back to the last-known-good file. Make a minimal valid fix.',
                };
              }),
            },
            {
              target: 'paused',
              actions: assign(({ context, event }) => {
                recordStep('rollback_paused', context);
                return {
                  rollbacks: context.rollbacks + 1,
                  pauseReason: event.output.restored
                    ? `Dev self-check paused after rollback on ${context.targetPath}: ${context.lastErrorSummary}`
                    : `Dev self-check paused on ${context.targetPath}: rewrite failed and no valid rollback snapshot exists (${context.lastNudge ?? context.lastErrorSummary}).`,
                };
              }),
            },
          ],
          onError: {
            target: 'paused',
            actions: assign(({ context }) => ({
              pauseReason: `Rollback failed on ${context.targetPath}: ${context.lastErrorSummary}`,
            })),
          },
        },
      },

      done: {
        type: 'final',
      },
      paused: {
        type: 'final',
      },
    },
    output: ({ context }) => ({
      passed: Boolean(context.lastVerify?.passed),
      attempts: context.attempt,
      pauseReason: context.pauseReason ?? undefined,
      lastVerify: context.lastVerify,
      lessons: context.lessons,
      ladder: [...ladder],
    }),
  });
}
