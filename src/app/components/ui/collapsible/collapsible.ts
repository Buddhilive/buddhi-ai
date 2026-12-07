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
import { cn } from '../../../lib/utils/cn';

export const LK_COLLAPSIBLE = new InjectionToken<LkCollapsible>('LK_COLLAPSIBLE');

/**
 * Interactive disclosure component wrapping native `<details>` / `<summary>`
 * with controlled `open` `model()` synchronization.
 */
@Component({
  selector: 'lk-collapsible',
  template: `
    <details
      [open]="open()"
      [attr.data-state]="open() ? 'open' : 'closed'"
      [attr.data-disabled]="disabled() ? '' : null"
      (toggle)="onToggle($event)"
    >
      <summary
        class="focus-visible:border-ring focus-visible:ring-ring/50 cursor-pointer list-none rounded-md outline-none focus-visible:ring-[3px] [&::-webkit-details-marker]:hidden"
        (click)="onSummaryClick($event)"
      >
        <ng-content select="[lkCollapsibleTrigger], lk-collapsible-trigger" />
      </summary>
      <ng-content />
    </details>
  `,
  providers: [{ provide: LK_COLLAPSIBLE, useExisting: LkCollapsible }],
  host: {
    '[class]': 'hostClasses()',
    'data-slot': 'collapsible',
    '[attr.data-state]': 'open() ? "open" : "closed"',
    '[attr.data-disabled]': 'disabled() ? "" : null',
  },
})
export class LkCollapsible {
  readonly open = model(false);
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly class = input<string>('');

  protected readonly hostClasses = computed(() => cn('block', this.class()));

  toggle(): void {
    if (this.disabled()) return;
    this.open.update((prev) => !prev);
  }

  protected onSummaryClick(event: MouseEvent): void {
    if (this.disabled()) {
      event.preventDefault();
    }
  }

  protected onToggle(event: Event): void {
    const details = event.target as HTMLDetailsElement | null;
    if (!details) return;

    if (this.disabled()) {
      details.open = this.open();
      return;
    }

    if (this.open() !== details.open) {
      this.open.set(details.open);
    }
  }
}

/**
 * Trigger directive for `LkCollapsible`. Marks the element for projection into `<summary>`.
 */
@Directive({
  selector: '[lkCollapsibleTrigger], lk-collapsible-trigger',
  host: {
    'data-slot': 'collapsible-trigger',
    '[attr.data-state]': 'collapsible.open() ? "open" : "closed"',
    '[attr.aria-expanded]': 'collapsible.open()',
    '[attr.aria-disabled]': 'collapsible.disabled() ? "true" : null',
    '(click)': 'onClick($event)',
  },
})
export class LkCollapsibleTrigger {
  protected readonly collapsible = inject(LK_COLLAPSIBLE);

  protected onClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    const interactive = target?.closest('button, a[href], input, select, textarea');
    if (interactive && target?.closest('summary')?.contains(interactive)) {
      event.preventDefault();
      this.collapsible.toggle();
    }
  }
}

/**
 * Collapsible content container with smooth CSS grid-row transition.
 */
@Component({
  selector: 'lk-collapsible-content',
  template: `
    <div class="lk-disclosure-panel" [attr.data-state]="collapsible.open() ? 'open' : 'closed'">
      <div class="lk-disclosure-inner">
        <ng-content />
      </div>
    </div>
  `,
  host: {
    '[class]': 'hostClasses()',
    'data-slot': 'collapsible-content',
    '[attr.data-state]': 'collapsible.open() ? "open" : "closed"',
  },
})
export class LkCollapsibleContent {
  protected readonly collapsible = inject(LK_COLLAPSIBLE);
  readonly class = input<string>('');

  protected readonly hostClasses = computed(() => cn('block', this.class()));
}
