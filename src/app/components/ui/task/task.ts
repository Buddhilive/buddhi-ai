import { booleanAttribute, Component, computed, Directive, inject, input, model } from '@angular/core';
import { LucideChevronDown, LucideFile, LucideSearch } from '@lucide/angular';
import { cn } from '../../../lib/utils/cn';
import {
  LK_COLLAPSIBLE,
  LkCollapsibleContent,
} from '../collapsible';

/**
 * Collapsible container representing a synchronous agent task and its sub-items.
 */
@Component({
  selector: 'lk-task',
  providers: [{ provide: LK_COLLAPSIBLE, useExisting: LkTask }],
  host: {
    'data-slot': 'task',
    '[attr.data-state]': 'open() ? "open" : "closed"',
    '[class]': 'hostClass()',
  },
  template: `<ng-content />`,
})
export class LkTask {
  readonly open = model(true);
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly class = input<string>('');

  protected readonly hostClass = computed(() => cn('block w-full', this.class()));

  toggle(): void {
    if (this.disabled()) return;
    this.open.update((prev) => !prev);
  }
}

/**
 * Trigger header row for `LkTask`.
 */
@Component({
  selector: 'lk-task-trigger',
  imports: [LucideChevronDown, LucideSearch],
  template: `
    <button
      type="button"
      data-slot="task-trigger"
      [class]="triggerClass()"
      [attr.aria-expanded]="collapsible.open()"
      [attr.data-state]="collapsible.open() ? 'open' : 'closed'"
      (click)="collapsible.toggle()"
    >
      <ng-content>
        <svg lucideSearch class="size-4 shrink-0" aria-hidden="true" />
        <span class="flex-1 text-left">{{ title() }}</span>
        <svg lucideChevronDown
         
          class="size-4 shrink-0 transition-transform duration-200"
          [class.rotate-180]="collapsible.open()"
          aria-hidden="true"
        />
      </ng-content>
    </button>
  `,
})
export class LkTaskTrigger {
  protected readonly collapsible = inject(LK_COLLAPSIBLE);

  readonly title = input<string>('Task');
  readonly class = input<string>('');

  protected readonly triggerClass = computed(() =>
    cn(
      'flex w-full items-center gap-2 rounded-md py-1 text-sm text-muted-foreground transition-colors hover:text-foreground',
      this.class(),
    ),
  );
}

/**
 * Collapsible body holding `LkTaskItem` rows along a left border guide.
 */
@Component({
  selector: 'lk-task-content',
  imports: [LkCollapsibleContent],
  template: `
    <lk-collapsible-content>
      <div [class]="innerClass()">
        <ng-content />
      </div>
    </lk-collapsible-content>
  `,
})
export class LkTaskContent {
  readonly class = input<string>('');
  protected readonly innerClass = computed(() =>
    cn('mt-2 space-y-2 border-l-2 border-muted pl-4', this.class()),
  );
}

/**
 * Individual task execution line inside `LkTaskContent`.
 */
@Directive({
  selector: 'lk-task-item, [lkTaskItem]',
  host: {
    'data-slot': 'task-item',
    '[class]': 'hostClass()',
  },
})
export class LkTaskItem {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn('flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground', this.class()),
  );
}

/**
 * Inline file reference chip inside `LkTaskItem`.
 */
@Component({
  selector: 'lk-task-item-file, span[lkTaskItemFile]',
  imports: [LucideFile],
  host: {
    'data-slot': 'task-item-file',
    '[class]': 'hostClass()',
  },
  template: `
    <svg lucideFile class="size-3 shrink-0" aria-hidden="true" />
    <span><ng-content /></span>
  `,
})
export class LkTaskItemFile {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn(
      'inline-flex items-center gap-1 rounded-md border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs text-foreground',
      this.class(),
    ),
  );
}
