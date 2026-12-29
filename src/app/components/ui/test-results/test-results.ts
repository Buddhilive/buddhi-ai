import {
  Component,
  computed,
  Directive,
  inject,
  InjectionToken,
  input,
  model,
} from '@angular/core';
import {
  LucideChevronRight,
  LucideCircleCheckBig,
  LucideCircleDot,
  LucideCircleX,
} from '@lucide/angular';
import { cn } from '../../../lib/utils/cn';
import { LkBadge } from '../badge';
import {
  LK_COLLAPSIBLE,
  LkCollapsible,
  LkCollapsibleContent,
  LkCollapsibleTrigger,
} from '../collapsible';
import { LkProgress } from '../progress';

export type TestCaseStatus = 'passed' | 'failed' | 'skipped' | 'running';

export interface TestResultsSummaryData {
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly total: number;
  readonly duration?: number;
}

export interface LkTestResultsContext {
  readonly summary: () => TestResultsSummaryData | undefined;
}

export const LK_TEST_RESULTS_CONTEXT = new InjectionToken<LkTestResultsContext>(
  'LK_TEST_RESULTS_CONTEXT',
);

/**
 * Container displaying automated test execution summary, progress bar, suites, and assertion failures.
 */
@Component({
  selector: 'lk-test-results',
  providers: [
    {
      provide: LK_TEST_RESULTS_CONTEXT,
      useFactory: () => {
        const host = inject(LkTestResults);
        return { summary: () => host.summary() } satisfies LkTestResultsContext;
      },
    },
  ],
  host: {
    'data-slot': 'test-results',
    '[class]': 'hostClass()',
  },
  template: `<ng-content />`,
})
export class LkTestResults {
  readonly summary = input<TestResultsSummaryData | undefined>(undefined);
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('block w-full rounded-lg border border-border bg-card text-card-foreground', this.class()),
  );
}

@Directive({
  selector: 'lk-test-results-header, [lkTestResultsHeader]',
  host: {
    'data-slot': 'test-results-header',
    '[class]': 'hostClass()',
  },
})
export class LkTestResultsHeader {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn('flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3', this.class()),
  );
}

@Component({
  selector: 'lk-test-results-summary',
  imports: [LkBadge],
  host: {
    'data-slot': 'test-results-summary',
    '[class]': 'hostClass()',
  },
  template: `
    @if (ctx.summary(); as s) {
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <lk-badge variant="secondary" class="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
          {{ s.passed }} passed
        </lk-badge>
        @if (s.failed > 0) {
          <lk-badge variant="destructive" class="font-mono tabular-nums">
            {{ s.failed }} failed
          </lk-badge>
        }
        @if (s.skipped > 0) {
          <lk-badge variant="outline" class="font-mono tabular-nums text-muted-foreground">
            {{ s.skipped }} skipped
          </lk-badge>
        }
      </div>
    }
    <ng-content />
  `,
})
export class LkTestResultsSummary {
  protected readonly ctx = inject(LK_TEST_RESULTS_CONTEXT);
  readonly class = input<string>('');
  protected readonly hostClass = computed(() => cn('flex items-center gap-2', this.class()));
}

@Component({
  selector: 'lk-test-results-duration',
  host: {
    'data-slot': 'test-results-duration',
    '[class]': 'hostClass()',
  },
  template: `
    <ng-content>
      @if (formattedDuration(); as d) {
        <span>{{ d }}</span>
      }
    </ng-content>
  `,
})
export class LkTestResultsDuration {
  protected readonly ctx = inject(LK_TEST_RESULTS_CONTEXT);
  readonly class = input<string>('');

  protected readonly formattedDuration = computed(() => {
    const ms = this.ctx.summary()?.duration;
    if (ms === undefined) return null;
    return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(2)}s`;
  });

  protected readonly hostClass = computed(() =>
    cn('font-mono text-xs text-muted-foreground tabular-nums', this.class()),
  );
}

@Component({
  selector: 'lk-test-results-progress',
  imports: [LkProgress],
  host: {
    'data-slot': 'test-results-progress',
    '[class]': 'hostClass()',
  },
  template: `
    @if (ctx.summary(); as s) {
      <div class="space-y-1.5 px-4 py-2.5 border-b border-border bg-muted/20">
        <div class="flex justify-between text-xs text-muted-foreground tabular-nums">
          <span>{{ s.passed }} / {{ s.total }} tests passed</span>
          <span class="font-mono">{{ passRate() }}%</span>
        </div>
        <lk-progress [value]="passRate()" [max]="100" class="h-1.5" />
      </div>
    }
  `,
})
export class LkTestResultsProgress {
  protected readonly ctx = inject(LK_TEST_RESULTS_CONTEXT);
  readonly class = input<string>('');
  protected readonly hostClass = computed(() => cn('block', this.class()));

  protected readonly passRate = computed(() => {
    const s = this.ctx.summary();
    if (!s || s.total <= 0) return 0;
    return Math.round((s.passed / s.total) * 100);
  });
}

@Directive({
  selector: 'lk-test-results-content, [lkTestResultsContent]',
  host: {
    'data-slot': 'test-results-content',
    '[class]': 'hostClass()',
  },
})
export class LkTestResultsContent {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() => cn('block space-y-2 p-3', this.class()));
}

@Component({
  selector: 'lk-test-results-suite',
  imports: [LkCollapsible, LkCollapsibleTrigger, LkCollapsibleContent, LucideChevronRight, LucideCircleCheckBig, LucideCircleX],
  host: {
    'data-slot': 'test-results-suite',
    '[class]': 'hostClass()',
  },
  template: `
    <lk-collapsible [(open)]="open">
      <div
        lkCollapsibleTrigger
        class="flex w-full items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-left text-xs font-medium"
      >
        <div class="flex min-w-0 items-center gap-2">
          <svg lucideChevronRight
           
            class="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200"
            [class.rotate-90]="open()"
            aria-hidden="true"
          />
          @if (status() === 'failed') {
            <svg lucideCircleX class="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
          } @else {
            <svg lucideCircleCheckBig class="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          }
          <span class="truncate text-foreground">{{ name() }}</span>
        </div>
        <span class="shrink-0 font-mono text-muted-foreground uppercase">{{ status() }}</span>
      </div>
      <lk-collapsible-content>
        <div class="divide-y divide-border pl-4 pt-1">
          <ng-content />
        </div>
      </lk-collapsible-content>
    </lk-collapsible>
  `,
})
export class LkTestResultsSuite {

  readonly name = input.required<string>();
  readonly status = input<TestCaseStatus>('passed');
  readonly open = model<boolean>(true);
  readonly class = input<string>('');

  protected readonly hostClass = computed(() => cn('block', this.class()));
}

@Component({
  selector: 'lk-test-results-test',
  imports: [LucideCircleCheckBig, LucideCircleDot, LucideCircleX],
  host: {
    'data-slot': 'test-results-test',
    '[attr.data-status]': 'status()',
    '[class]': 'hostClass()',
  },
  template: `
    <div class="flex items-center justify-between gap-2">
      <div class="flex min-w-0 items-center gap-2">
        @switch (status()) {
          @case ('passed') {
            <svg lucideCircleCheckBig class="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          }
          @case ('failed') {
            <svg lucideCircleX class="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
          }
          @default {
            <svg lucideCircleDot class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          }
        }
        <span class="truncate text-foreground">{{ name() }}</span>
      </div>
      @if (duration() !== undefined) {
        <span class="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
          {{ duration() }}ms
        </span>
      }
    </div>
    <ng-content />
  `,
})
export class LkTestResultsTest {

  readonly name = input.required<string>();
  readonly status = input<TestCaseStatus>('passed');
  readonly duration = input<number | undefined>(undefined);
  readonly class = input<string>('');

  protected readonly hostClass = computed(() => cn('block py-1.5 text-xs', this.class()));
}

@Component({
  selector: 'lk-test-results-error',
  host: {
    'data-slot': 'test-results-error',
    '[class]': 'hostClass()',
  },
  template: `
    @if (message()) {
      <p class="font-medium text-destructive">{{ message() }}</p>
    }
    @if (stack()) {
      <pre class="mt-1 overflow-x-auto font-mono text-[11px] text-destructive/80 whitespace-pre-wrap">{{ stack() }}</pre>
    }
    <ng-content />
  `,
})
export class LkTestResultsError {
  readonly message = input<string | undefined>(undefined);
  readonly stack = input<string | undefined>(undefined);
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('mt-1.5 block rounded-md bg-destructive/10 p-2.5 text-xs', this.class()),
  );
}
