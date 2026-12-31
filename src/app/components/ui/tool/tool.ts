import { booleanAttribute, Component, computed, inject, input, model } from '@angular/core';
import {
  LucideChevronDown,
  LucideCircle,
  LucideCircleCheckBig,
  LucideCircleX,
  LucideClock,
  LucideWrench,
} from '@lucide/angular';
import { cn } from '../../../lib/utils/cn';
import { LkBadge } from '../badge';
import { LkCodeBlock } from '../code-block';
import {
  LK_COLLAPSIBLE,
  LkCollapsibleContent,
} from '../collapsible';

export type ToolState =
  | 'input-streaming'
  | 'input-available'
  | 'approval-requested'
  | 'approval-responded'
  | 'output-available'
  | 'output-error'
  | 'output-denied';

const TOOL_STATE_LABELS: Record<ToolState, string> = {
  'input-streaming': 'Pending',
  'input-available': 'Running',
  'approval-requested': 'Awaiting Approval',
  'approval-responded': 'Responded',
  'output-available': 'Completed',
  'output-error': 'Error',
  'output-denied': 'Denied',
};

/**
 * Collapsible tool call display wrapper tracking AI tool invocation lifecycle states.
 */
@Component({
  selector: 'lk-tool',
  providers: [{ provide: LK_COLLAPSIBLE, useExisting: LkTool }],
  host: {
    'data-slot': 'tool',
    '[attr.data-state]': 'open() ? "open" : "closed"',
    '[class]': 'hostClass()',
  },
  template: `<ng-content />`,
})
export class LkTool {
  readonly open = model<boolean>(false);
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('not-prose mb-4 block w-full rounded-md border border-border bg-card', this.class()),
  );

  toggle(): void {
    if (this.disabled()) return;
    this.open.update((prev) => !prev);
  }
}

/**
 * Header trigger for `LkTool` displaying tool icon, name, lifecycle badge, and chevron.
 */
@Component({
  selector: 'lk-tool-header',
  imports: [LkBadge, LucideChevronDown, LucideCircle, LucideCircleCheckBig, LucideCircleX, LucideClock, LucideWrench],
  template: `
    <button
      type="button"
      data-slot="tool-header"
      [class]="triggerClass()"
      [attr.aria-expanded]="collapsible.open()"
      [attr.data-state]="collapsible.open() ? 'open' : 'closed'"
      (click)="collapsible.toggle()"
    >
      <div class="flex min-w-0 items-center gap-2">
        <svg lucideWrench class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span class="truncate text-sm font-medium text-foreground">{{ displayTitle() }}</span>
        <lk-badge variant="secondary" class="gap-1 rounded-full text-xs">
          @switch (state()) {
            @case ('input-streaming') {
              <svg lucideCircle class="size-3" aria-hidden="true" />
            }
            @case ('input-available') {
              <svg lucideClock class="size-3 animate-pulse" aria-hidden="true" />
            }
            @case ('approval-requested') {
              <svg lucideClock class="size-3 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            }
            @case ('approval-responded') {
              <svg lucideCircleCheckBig class="size-3 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            }
            @case ('output-available') {
              <svg lucideCircleCheckBig class="size-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            }
            @case ('output-error') {
              <svg lucideCircleX class="size-3 text-destructive" aria-hidden="true" />
            }
            @case ('output-denied') {
              <svg lucideCircleX class="size-3 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            }
          }
          <span>{{ stateLabel() }}</span>
        </lk-badge>
      </div>
      <svg lucideChevronDown
       
        class="size-4 shrink-0 text-muted-foreground transition-transform duration-200"
        [class.rotate-180]="collapsible.open()"
        aria-hidden="true"
      />
    </button>
  `,
})
export class LkToolHeader {
  protected readonly collapsible = inject(LK_COLLAPSIBLE);

  readonly type = input<string>('tool-call');
  readonly title = input<string | undefined>(undefined);
  readonly state = input<ToolState>('input-available');
  readonly class = input<string>('');

  protected readonly displayTitle = computed(() => {
    const custom = this.title();
    if (custom) return custom;
    const raw = this.type();
    return raw.startsWith('tool-') ? raw.slice(5) : raw;
  });

  protected readonly stateLabel = computed(() => TOOL_STATE_LABELS[this.state()]);

  protected readonly triggerClass = computed(() =>
    cn('flex w-full items-center justify-between gap-4 p-3 text-left', this.class()),
  );
}

/**
 * Collapsible details body inside `LkTool`.
 */
@Component({
  selector: 'lk-tool-content',
  imports: [LkCollapsibleContent],
  template: `
    <lk-collapsible-content>
      <div [class]="innerClass()">
        <ng-content />
      </div>
    </lk-collapsible-content>
  `,
})
export class LkToolContent {
  readonly class = input<string>('');
  protected readonly innerClass = computed(() =>
    cn('space-y-4 border-t border-border p-4 text-popover-foreground', this.class()),
  );
}

/**
 * Syntax-highlighted JSON parameters block inside `LkToolContent`.
 */
@Component({
  selector: 'lk-tool-input',
  imports: [LkCodeBlock],
  host: {
    'data-slot': 'tool-input',
    '[class]': 'hostClass()',
  },
  template: `
    <h4 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
      Parameters
    </h4>
    <lk-code-block [code]="formattedInput()" language="json" />
  `,
})
export class LkToolInput {
  readonly input = input<unknown>(undefined);
  readonly class = input<string>('');

  protected readonly formattedInput = computed(() => {
    const val = this.input();
    if (typeof val === 'string') return val;
    try {
      return JSON.stringify(val ?? {}, null, 2);
    } catch {
      return String(val);
    }
  });

  protected readonly hostClass = computed(() => cn('block space-y-2', this.class()));
}

/**
 * Result or error output block inside `LkToolContent`.
 */
@Component({
  selector: 'lk-tool-output',
  imports: [LkCodeBlock],
  host: {
    'data-slot': 'tool-output',
    '[class]': 'hostClass()',
  },
  template: `
    @if (hasOutput()) {
      <h4 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {{ errorText() ? 'Error' : 'Result' }}
      </h4>
      <div
        class="overflow-x-auto rounded-md text-xs"
        [class]="errorText() ? 'bg-destructive/10 text-destructive p-3 font-mono' : 'bg-muted/40'"
      >
        @if (errorText(); as err) {
          <div>{{ err }}</div>
        } @else if (formattedOutput(); as code) {
          <lk-code-block [code]="code" language="json" />
        }
        <ng-content />
      </div>
    }
  `,
})
export class LkToolOutput {
  readonly output = input<unknown>(undefined);
  readonly errorText = input<string | undefined>(undefined);
  readonly class = input<string>('');

  protected readonly hasOutput = computed(
    () => this.output() !== undefined || Boolean(this.errorText()),
  );

  protected readonly formattedOutput = computed(() => {
    const val = this.output();
    if (val === undefined || val === null) return null;
    if (typeof val === 'string') return val;
    try {
      return JSON.stringify(val, null, 2);
    } catch {
      return String(val);
    }
  });

  protected readonly hostClass = computed(() => cn('block space-y-2', this.class()));
}
