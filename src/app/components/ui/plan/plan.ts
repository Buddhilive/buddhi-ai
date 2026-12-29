import {
  booleanAttribute,
  Component,
  computed,
  Directive,
  inject,
  InjectionToken,
  input,
  model,
} from '@angular/core';
import { LucideChevronsUpDown } from '@lucide/angular';
import { cn } from '../../../lib/utils/cn';
import { buttonVariants } from '../button';
import {
  LkCard,
  LkCardAction,
  LkCardContent,
  LkCardDescription,
  LkCardFooter,
  LkCardHeader,
  LkCardTitle,
} from '../card';
import {
  LK_COLLAPSIBLE,
  LkCollapsibleContent,
} from '../collapsible';

export interface LkPlanContext {
  readonly isStreaming: () => boolean;
}

export const LK_PLAN_CONTEXT = new InjectionToken<LkPlanContext>('LK_PLAN_CONTEXT');

/**
 * Collapsible execution plan card displaying what an AI agent plans to do.
 */
@Component({
  selector: 'lk-plan',
  imports: [LkCard],
  providers: [
    { provide: LK_COLLAPSIBLE, useExisting: LkPlan },
    {
      provide: LK_PLAN_CONTEXT,
      useFactory: () => {
        const host = inject(LkPlan);
        return { isStreaming: () => host.isStreaming() } satisfies LkPlanContext;
      },
    },
  ],
  host: {
    'data-slot': 'plan',
    '[attr.data-state]': 'open() ? "open" : "closed"',
    '[attr.data-streaming]': 'isStreaming() ? "true" : null',
    '[class]': 'hostClass()',
  },
  template: `
    <lk-card class="py-0 gap-0 shadow-none">
      <ng-content />
    </lk-card>
  `,
})
export class LkPlan {
  readonly open = model(true);
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly isStreaming = input(false, { transform: booleanAttribute });
  readonly class = input<string>('');

  protected readonly hostClass = computed(() => cn('block w-full', this.class()));

  toggle(): void {
    if (this.disabled()) return;
    this.open.update((prev) => !prev);
  }
}

@Component({
  selector: 'lk-plan-header',
  imports: [LkCardHeader],
  template: `
    <lk-card-header [class]="headerClass()">
      <ng-content />
    </lk-card-header>
  `,
})
export class LkPlanHeader {
  readonly class = input<string>('');
  protected readonly headerClass = computed(() =>
    cn('flex w-full flex-row items-start justify-between gap-3 p-4', this.class()),
  );
}

@Component({
  selector: 'lk-plan-title',
  imports: [LkCardTitle],
  template: `
    <lk-card-title [class]="titleClass()">
      <span [class.shimmer]="ctx.isStreaming()" class="inline-block">
        <ng-content />
      </span>
    </lk-card-title>
  `,
})
export class LkPlanTitle {
  protected readonly ctx = inject(LK_PLAN_CONTEXT);
  readonly class = input<string>('');
  protected readonly titleClass = computed(() => cn('text-sm font-semibold', this.class()));
}

@Component({
  selector: 'lk-plan-description',
  imports: [LkCardDescription],
  template: `
    <lk-card-description [class]="descClass()">
      <span [class.shimmer]="ctx.isStreaming()" class="inline-block">
        <ng-content />
      </span>
    </lk-card-description>
  `,
})
export class LkPlanDescription {
  protected readonly ctx = inject(LK_PLAN_CONTEXT);
  readonly class = input<string>('');
  protected readonly descClass = computed(() => cn('mt-1 text-xs text-balance', this.class()));
}

@Directive({
  selector: 'lk-plan-action, [lkPlanAction]',
  hostDirectives: [LkCardAction],
  host: {
    'data-slot': 'plan-action',
  },
})
export class LkPlanAction {}

@Component({
  selector: 'lk-plan-trigger, span[lkPlanTrigger]',
  imports: [LucideChevronsUpDown],
  host: {
    'data-slot': 'plan-trigger',
    class: 'inline-flex shrink-0',
  },
  template: `
    <button
      type="button"
      [class]="buttonClass()"
      [attr.aria-expanded]="collapsible.open()"
      [attr.data-state]="collapsible.open() ? 'open' : 'closed'"
      (click)="collapsible.toggle()"
    >
      <svg lucideChevronsUpDown class="size-4" aria-hidden="true" />
      <span class="sr-only">{{ collapsible.open() ? 'Collapse plan' : 'Expand plan' }}</span>
    </button>
  `,
})
export class LkPlanTrigger {
  protected readonly collapsible = inject(LK_COLLAPSIBLE);
  readonly class = input<string>('');

  protected readonly buttonClass = computed(() =>
    cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'shrink-0', this.class()),
  );
}

@Component({
  selector: 'lk-plan-content',
  imports: [LkCollapsibleContent, LkCardContent],
  template: `
    <lk-collapsible-content>
      <lk-card-content [class]="contentClass()">
        <ng-content />
      </lk-card-content>
    </lk-collapsible-content>
  `,
})
export class LkPlanContent {
  readonly class = input<string>('');
  protected readonly contentClass = computed(() =>
    cn('border-t border-border px-4 py-3 text-sm', this.class()),
  );
}

@Directive({
  selector: 'lk-plan-footer, [lkPlanFooter]',
  hostDirectives: [LkCardFooter],
  host: {
    'data-slot': 'plan-footer',
    '[class]': 'hostClass()',
  },
})
export class LkPlanFooter {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn('border-t border-border px-4 py-3 text-xs text-muted-foreground', this.class()),
  );
}
