import { Component, computed, Directive, inject, InjectionToken, input } from '@angular/core';
import { cn } from '../../../lib/utils/cn';
import { LkAlert } from '../alert';
import { LkButton, type ButtonSize, type ButtonVariant } from '../button';
import type { ToolState } from '../tool';

export interface ToolApproval {
  readonly id: string;
  readonly approved?: boolean;
  readonly reason?: string;
}

export interface LkConfirmationContext {
  readonly approval: () => ToolApproval | undefined;
  readonly state: () => ToolState;
}

export const LK_CONFIRMATION_CONTEXT = new InjectionToken<LkConfirmationContext>(
  'LK_CONFIRMATION_CONTEXT',
);

/**
 * Human-in-the-loop confirmation card for approving or denying sensitive AI tool calls.
 */
@Component({
  selector: 'lk-confirmation',
  imports: [LkAlert],
  providers: [
    {
      provide: LK_CONFIRMATION_CONTEXT,
      useFactory: () => {
        const host = inject(LkConfirmation);
        return {
          approval: () => host.approval(),
          state: () => host.state(),
        } satisfies LkConfirmationContext;
      },
    },
  ],
  host: {
    'data-slot': 'confirmation',
    '[attr.data-state]': 'state()',
    '[class]': 'hostClass()',
  },
  template: `
    @if (isVisible()) {
      <lk-alert class="flex flex-col gap-2">
        <ng-content />
      </lk-alert>
    }
  `,
})
export class LkConfirmation {
  readonly approval = input<ToolApproval | undefined>(undefined);
  readonly state = input<ToolState>('approval-requested');
  readonly class = input<string>('');

  protected readonly isVisible = computed(
    () => Boolean(this.approval()) && this.state() !== 'input-streaming' && this.state() !== 'input-available',
  );

  protected readonly hostClass = computed(() => cn('block w-full', this.class()));
}

@Directive({
  selector: 'lk-confirmation-title, [lkConfirmationTitle]',
  host: {
    'data-slot': 'confirmation-title',
    '[class]': 'hostClass()',
  },
})
export class LkConfirmationTitle {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn('inline text-sm font-medium text-foreground leading-relaxed', this.class()),
  );
}

@Component({
  selector: 'lk-confirmation-request',
  template: `
    @if (ctx.state() === 'approval-requested') {
      <ng-content />
    }
  `,
})
export class LkConfirmationRequest {
  protected readonly ctx = inject(LK_CONFIRMATION_CONTEXT);
}

@Component({
  selector: 'lk-confirmation-accepted',
  template: `
    @if (isAccepted()) {
      <ng-content />
    }
  `,
})
export class LkConfirmationAccepted {
  protected readonly ctx = inject(LK_CONFIRMATION_CONTEXT);
  protected readonly isAccepted = computed(() => {
    const app = this.ctx.approval();
    const s = this.ctx.state();
    return Boolean(app?.approved) && (s === 'approval-responded' || s === 'output-available' || s === 'output-denied');
  });
}

@Component({
  selector: 'lk-confirmation-rejected',
  template: `
    @if (isRejected()) {
      <ng-content />
    }
  `,
})
export class LkConfirmationRejected {
  protected readonly ctx = inject(LK_CONFIRMATION_CONTEXT);
  protected readonly isRejected = computed(() => {
    const app = this.ctx.approval();
    const s = this.ctx.state();
    return app?.approved === false && (s === 'approval-responded' || s === 'output-available' || s === 'output-denied');
  });
}

@Directive({
  selector: 'lk-confirmation-actions, [lkConfirmationActions]',
  host: {
    'data-slot': 'confirmation-actions',
    '[class]': 'hostClass()',
  },
})
export class LkConfirmationActions {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn('mt-1 flex items-center justify-end gap-2 self-end', this.class()),
  );
}

@Directive({
  selector: 'button[lkConfirmationAction], lk-confirmation-action',
  hostDirectives: [
    {
      directive: LkButton,
      inputs: ['variant', 'size', 'disabled'],
    },
  ],
  host: {
    'data-slot': 'confirmation-action',
    type: 'button',
    '[class]': 'hostClass()',
  },
})
export class LkConfirmationAction {
  readonly variant = input<ButtonVariant>('default');
  readonly size = input<ButtonSize>('sm');
  readonly class = input<string>('');
  protected readonly hostClass = computed(() => cn('h-8 px-3 text-xs', this.class()));
}
