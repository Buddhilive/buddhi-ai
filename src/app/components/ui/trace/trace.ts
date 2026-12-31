import {
  booleanAttribute,
  Component,
  computed,
  inject,
  input,
  model,
} from '@angular/core';
import {
  LucideChevronRight,
  LucideCircle,
  LucideCircleCheckBig,
  LucideCircleExclamationPoint,
  LucideLoaderCircle,
} from '@lucide/angular';
import { cn } from '../../../lib/utils/cn';
import {
  LK_COLLAPSIBLE,
  LkCollapsibleContent,
} from '../collapsible';

export type TraceStatus = 'pending' | 'running' | 'complete' | 'error';

/**
 * Foundational collapsible execution trace block for agent steps, reasoning, and subagents.
 */
@Component({
  selector: 'lk-trace',
  providers: [{ provide: LK_COLLAPSIBLE, useExisting: LkTrace }],
  host: {
    'data-slot': 'trace',
    '[attr.data-status]': 'status()',
    '[attr.data-state]': 'open() ? "open" : "closed"',
    '[class]': 'hostClass()',
  },
  template: `<ng-content />`,
})
export class LkTrace {
  readonly open = model(false);
  readonly status = input<TraceStatus>('complete');
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('group/trace block w-full text-sm', this.class()),
  );

  toggle(): void {
    if (this.disabled()) return;
    this.open.update((prev) => !prev);
  }
}

/**
 * Trigger header row for `LkTrace`, showing status icon, label, optional duration, and chevron.
 */
@Component({
  selector: 'lk-trace-trigger',
  imports: [LucideChevronRight, LucideCircle, LucideCircleCheckBig, LucideCircleExclamationPoint, LucideLoaderCircle],
  host: {
    'data-slot': 'trace-trigger',
  },
  template: `
    <button
      type="button"
      [class]="triggerClass()"
      [attr.aria-expanded]="collapsible.open()"
      [attr.data-state]="collapsible.open() ? 'open' : 'closed'"
      (click)="collapsible.toggle()"
    >
      <span class="inline-flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
        @switch (status()) {
          @case ('running') {
            <svg lucideLoaderCircle class="size-3.5 animate-spin text-muted-foreground" />
          }
          @case ('error') {
            <svg lucideCircleExclamationPoint class="size-3.5 text-destructive" />
          }
          @case ('pending') {
            <svg lucideCircle class="size-3 text-muted-foreground/60" />
          }
          @default {
            <svg lucideCircleCheckBig class="size-3.5 text-emerald-600 dark:text-emerald-400" />
          }
        }
      </span>
      <span class="flex min-w-0 flex-1 items-center gap-2 truncate font-medium">
        <ng-content />
      </span>
      @if (duration()) {
        <span class="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
          {{ duration() }}
        </span>
      }
      <svg lucideChevronRight
       
        class="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200"
        [class.rotate-90]="collapsible.open()"
        aria-hidden="true"
      />
    </button>
  `,
})
export class LkTraceTrigger {
  protected readonly collapsible = inject(LK_COLLAPSIBLE);

  readonly status = input<TraceStatus>('complete');
  readonly duration = input<string | undefined>(undefined);
  readonly class = input<string>('');

  protected readonly triggerClass = computed(() =>
    cn(
      'group/trace-trigger flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground',
      this.class(),
    ),
  );
}

/**
 * Collapsible timeline body for `LkTrace` with connected left rail line.
 */
@Component({
  selector: 'lk-trace-content',
  imports: [LkCollapsibleContent],
  template: `
    <lk-collapsible-content [class]="contentClass()">
      <div class="ml-3.5 border-l border-border pl-4 pt-1 pb-2 space-y-2">
        <ng-content />
      </div>
    </lk-collapsible-content>
  `,
})
export class LkTraceContent {
  readonly class = input<string>('');
  protected readonly contentClass = computed(() => cn('block', this.class()));
}

/**
 * Individual step row inside `LkTraceContent`.
 */
@Component({
  selector: 'lk-trace-step',
  imports: [LucideCircle, LucideCircleCheckBig, LucideCircleExclamationPoint, LucideLoaderCircle],
  host: {
    'data-slot': 'trace-step',
    '[attr.data-status]': 'status()',
    '[class]': 'hostClass()',
  },
  template: `
    <span class="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
      @switch (status()) {
        @case ('running') {
          <svg lucideLoaderCircle class="size-3.5 animate-spin text-foreground" />
        }
        @case ('error') {
          <svg lucideCircleExclamationPoint class="size-3.5 text-destructive" />
        }
        @case ('pending') {
          <svg lucideCircle class="size-3 text-muted-foreground/50" />
        }
        @default {
          <svg lucideCircleCheckBig class="size-3.5 text-muted-foreground" />
        }
      }
    </span>
    <div class="min-w-0 flex-1 space-y-1">
      <div class="flex items-center justify-between gap-2 text-xs">
        <span class="font-medium text-foreground">{{ label() }}</span>
        @if (meta()) {
          <span class="font-mono text-muted-foreground tabular-nums">{{ meta() }}</span>
        }
      </div>
      <ng-content />
    </div>
  `,
})
export class LkTraceStep {

  readonly label = input.required<string>();
  readonly status = input<TraceStatus>('complete');
  readonly meta = input<string | undefined>(undefined);
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('flex items-start gap-2.5 text-xs text-muted-foreground', this.class()),
  );
}
