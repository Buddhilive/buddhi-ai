import { booleanAttribute, Component, computed, input, model } from '@angular/core';
import { LucideBot } from '@lucide/angular';
import { cn } from '../../../lib/utils/cn';
import { LkBadge } from '../badge';
import { LK_COLLAPSIBLE } from '../collapsible';
import { LkTraceContent, LkTraceTrigger, type TraceStatus } from '../trace';

/**
 * Nested subagent execution block built on `LkTrace` showing delegated runs and results.
 */
@Component({
  selector: 'lk-subagent',
  providers: [{ provide: LK_COLLAPSIBLE, useExisting: LkSubagent }],
  host: {
    'data-slot': 'subagent',
    '[attr.data-status]': 'status()',
    '[attr.data-state]': 'open() ? "open" : "closed"',
    '[class]': 'hostClass()',
  },
  template: `<ng-content />`,
})
export class LkSubagent {
  readonly open = model(false);
  readonly status = input<TraceStatus>('complete');
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('block w-full rounded-lg border border-border bg-card/70 px-2.5 py-1.5 text-sm', this.class()),
  );

  toggle(): void {
    if (this.disabled()) return;
    this.open.update((prev) => !prev);
  }
}

/**
 * Subagent trigger row displaying delegated agent name, optional model tag, and duration.
 */
@Component({
  selector: 'lk-subagent-trigger',
  imports: [LkTraceTrigger, LkBadge, LucideBot],
  template: `
    <lk-trace-trigger [status]="status()" [duration]="duration()">
      <svg lucideBot class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span class="truncate font-medium text-foreground">{{ name() }}</span>
      @if (modelName()) {
        <lk-badge variant="outline" class="font-mono text-[10px]">{{ modelName() }}</lk-badge>
      }
      <ng-content />
    </lk-trace-trigger>
  `,
})
export class LkSubagentTrigger {
  readonly name = input.required<string>();
  readonly modelName = input<string | undefined>(undefined);
  readonly status = input<TraceStatus>('complete');
  readonly duration = input<string | undefined>(undefined);
}

/**
 * Collapsible container for delegated subagent steps and summary output.
 */
@Component({
  selector: 'lk-subagent-content',
  imports: [LkTraceContent],
  template: `
    <lk-trace-content [class]="class()">
      <ng-content />
    </lk-trace-content>
  `,
})
export class LkSubagentContent {
  readonly class = input<string>('');
}
