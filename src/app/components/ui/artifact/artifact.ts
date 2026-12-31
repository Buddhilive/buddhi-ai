import { Component, computed, Directive, input, output } from '@angular/core';
import { LucideX } from '@lucide/angular';
import { cn } from '../../../lib/utils/cn';
import { buttonVariants, type ButtonSize, type ButtonVariant } from '../button';

/**
 * Framed container surface for AI-generated artifacts (documents, code files, previews).
 */
@Directive({
  selector: 'lk-artifact, [lkArtifact]',
  host: {
    'data-slot': 'artifact',
    '[class]': 'hostClass()',
  },
})
export class LkArtifact {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn(
      'flex flex-col overflow-hidden rounded-lg border border-border bg-background shadow-xs',
      this.class(),
    ),
  );
}

@Directive({
  selector: 'lk-artifact-header, [lkArtifactHeader]',
  host: {
    'data-slot': 'artifact-header',
    '[class]': 'hostClass()',
  },
})
export class LkArtifactHeader {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn(
      'flex items-center justify-between gap-2 border-b border-border bg-muted/50 px-4 py-3',
      this.class(),
    ),
  );
}

@Directive({
  selector: 'lk-artifact-title, [lkArtifactTitle]',
  host: {
    'data-slot': 'artifact-title',
    '[class]': 'hostClass()',
  },
})
export class LkArtifactTitle {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn('text-sm font-medium text-foreground', this.class()),
  );
}

@Directive({
  selector: 'lk-artifact-description, [lkArtifactDescription]',
  host: {
    'data-slot': 'artifact-description',
    '[class]': 'hostClass()',
  },
})
export class LkArtifactDescription {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn('text-xs text-muted-foreground', this.class()),
  );
}

@Directive({
  selector: 'lk-artifact-actions, [lkArtifactActions]',
  host: {
    'data-slot': 'artifact-actions',
    '[class]': 'hostClass()',
  },
})
export class LkArtifactActions {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() => cn('flex items-center gap-1', this.class()));
}

@Directive({
  selector: 'button[lkArtifactAction], lk-artifact-action',
  host: {
    'data-slot': 'artifact-action',
    type: 'button',
    '[attr.aria-label]': 'label() ?? tooltip() ?? null',
    '[attr.title]': 'tooltip() ?? label() ?? null',
    '[class]': 'hostClass()',
  },
})
export class LkArtifactAction {
  readonly tooltip = input<string | undefined>(undefined);
  readonly label = input<string | undefined>(undefined);
  readonly variant = input<ButtonVariant>('ghost');
  readonly size = input<ButtonSize>('icon-sm');
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn(
      buttonVariants({ variant: this.variant(), size: this.size() }),
      'size-8 text-muted-foreground hover:text-foreground',
      this.class(),
    ),
  );
}

@Component({
  selector: 'button[lkArtifactClose], lk-artifact-close',
  imports: [LucideX],
  host: {
    'data-slot': 'artifact-close',
    type: 'button',
    'aria-label': 'Close artifact',
    '[class]': 'hostClass()',
    '(click)': 'closed.emit()',
  },
  template: `
    <ng-content>
      <svg lucideX class="size-4" aria-hidden="true" />
      <span class="sr-only">Close</span>
    </ng-content>
  `,
})
export class LkArtifactClose {
  readonly class = input<string>('');
  readonly closed = output<void>();

  protected readonly hostClass = computed(() =>
    cn(
      buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
      'size-8 text-muted-foreground hover:text-foreground',
      this.class(),
    ),
  );
}

@Directive({
  selector: 'lk-artifact-content, [lkArtifactContent]',
  host: {
    'data-slot': 'artifact-content',
    '[class]': 'hostClass()',
  },
})
export class LkArtifactContent {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() => cn('flex-1 overflow-auto p-4', this.class()));
}
