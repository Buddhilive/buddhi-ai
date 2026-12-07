import {
  booleanAttribute,
  Component,
  computed,
  contentChildren,
  Directive,
  effect,
  inject,
  InjectionToken,
  input,
  model,
  signal,
} from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { ChevronLeftIcon, ChevronRightIcon, LucideAngularModule } from 'lucide-angular';
import { AiMarkdownService } from '../../../services/ai-markdown.service';
import { ThemeService } from '../../../services/theme.service';
import { cn } from '../../../lib/utils/cn';
import { buttonVariants, type ButtonSize, type ButtonVariant } from '../button';

export type MessageAlign = 'start' | 'end';

/**
 * Vertical stack of chat messages.
 */
@Directive({
  selector: 'lk-message-group, [lkMessageGroup]',
  host: {
    'data-slot': 'message-group',
    '[class]': 'hostClass()',
  },
})
export class LkMessageGroup {
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('flex min-w-0 flex-col gap-2', this.class()),
  );
}

/**
 * Individual conversation turn supporting `start` (incoming) and `end` (outgoing) alignment.
 */
@Directive({
  selector: 'lk-message, [lkMessage]',
  host: {
    'data-slot': 'message',
    '[attr.data-align]': 'align()',
    '[class]': 'hostClass()',
  },
})
export class LkMessage {
  readonly align = input<MessageAlign>('start');
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn(
      'group/message relative flex w-full min-w-0 gap-2 text-sm data-[align=end]:flex-row-reverse',
      this.class(),
    ),
  );
}

/**
 * Avatar slot anchored to the bottom edge of a message, shifting up when a footer is present.
 */
@Directive({
  selector: 'lk-message-avatar, [lkMessageAvatar]',
  host: {
    'data-slot': 'message-avatar',
    '[class]': 'hostClass()',
  },
})
export class LkMessageAvatar {
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn(
      'flex w-fit min-w-8 shrink-0 items-center justify-center self-end overflow-hidden rounded-full bg-muted group-has-data-[slot=message-footer]/message:-translate-y-8',
      this.class(),
    ),
  );
}

/**
 * Content column inside a message holding headers, bubbles, attachments, and footers.
 */
@Directive({
  selector: 'lk-message-content, [lkMessageContent]',
  host: {
    'data-slot': 'message-content',
    '[class]': 'hostClass()',
  },
})
export class LkMessageContent {
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn(
      'flex w-full min-w-0 flex-col gap-2.5 wrap-break-word group-data-[align=end]/message:*:data-slot:self-end',
      this.class(),
    ),
  );
}

/**
 * Metadata header row (sender name, model badge) aligned with message bubbles.
 */
@Directive({
  selector: 'lk-message-header, [lkMessageHeader]',
  host: {
    'data-slot': 'message-header',
    '[class]': 'hostClass()',
  },
})
export class LkMessageHeader {
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn(
      'flex max-w-full min-w-0 items-center px-3 text-xs font-medium text-muted-foreground group-has-data-[variant=ghost]/message:px-0',
      this.class(),
    ),
  );
}

/**
 * Metadata footer row (timestamps, delivery status, actions) aligned with message bubbles.
 */
@Directive({
  selector: 'lk-message-footer, [lkMessageFooter]',
  host: {
    'data-slot': 'message-footer',
    '[class]': 'hostClass()',
  },
})
export class LkMessageFooter {
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn(
      'flex max-w-full min-w-0 items-center px-3 text-xs font-medium text-muted-foreground group-has-data-[variant=ghost]/message:px-0 group-data-[align=end]/message:justify-end',
      this.class(),
    ),
  );
}

/**
 * Streaming-resilient Markdown + Shiki response renderer for assistant messages.
 */
@Component({
  selector: 'lk-message-response',
  host: {
    'data-slot': 'message-response',
    '[class]': 'hostClass()',
    '[innerHTML]': 'renderedHtml()',
  },
  template: ``,
})
export class LkMessageResponse {
  private readonly markdown = inject(AiMarkdownService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly theme = inject(ThemeService, { optional: true });

  readonly content = input<string>('');
  readonly streaming = input(false, { transform: booleanAttribute });
  readonly class = input<string>('');

  private readonly htmlString = signal<string>('');
  private renderToken = 0;

  protected readonly renderedHtml = computed<SafeHtml>(() =>
    this.sanitizer.bypassSecurityTrustHtml(this.htmlString()),
  );

  protected readonly hostClass = computed(() =>
    cn(
      'block max-w-full min-w-0 space-y-3 text-sm leading-relaxed wrap-break-word [&>h1]:text-lg [&>h1]:font-semibold [&>h2]:text-base [&>h2]:font-semibold [&>h3]:text-sm [&>h3]:font-semibold [&>ol]:list-decimal [&>ol]:pl-5 [&>p]:leading-relaxed [&>pre]:overflow-x-auto [&>pre]:rounded-lg [&>pre]:border [&>pre]:border-border [&>pre]:p-3 [&>ul]:list-disc [&>ul]:pl-5 [&_code:not(pre_code)]:rounded-sm [&_code:not(pre_code)]:bg-muted [&_code:not(pre_code)]:px-1.5 [&_code:not(pre_code)]:py-0.5 [&_code:not(pre_code)]:font-mono [&_code:not(pre_code)]:text-xs [&_a]:underline [&_a]:underline-offset-3 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:bg-muted/50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left',
      this.class(),
    ),
  );

  constructor() {
    effect(() => {
      const text = this.content();
      const isStreaming = this.streaming();
      const mode = this.theme?.resolvedMode() ?? 'light';
      const token = ++this.renderToken;

      const syncHtml = this.markdown.renderMarkdownSync(text, isStreaming);
      this.htmlString.set(syncHtml);

      void this.markdown
        .renderMarkdown(text, { streaming: isStreaming, mode })
        .then((enhanced) => {
          if (token === this.renderToken) {
            this.htmlString.set(enhanced);
          }
        });
    });
  }
}

/**
 * Horizontal row of message action buttons (copy, regenerate, feedback).
 */
@Directive({
  selector: 'lk-message-actions, [lkMessageActions]',
  host: {
    'data-slot': 'message-actions',
    role: 'group',
    'aria-label': 'Message actions',
    '[class]': 'hostClass()',
  },
})
export class LkMessageActions {
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('flex items-center gap-1', this.class()),
  );
}

/**
 * Individual action button inside `LkMessageActions`.
 */
@Directive({
  selector: 'button[lkMessageAction], lk-message-action',
  host: {
    'data-slot': 'message-action',
    type: 'button',
    '[attr.aria-label]': 'label() ?? tooltip() ?? null',
    '[attr.title]': 'tooltip() ?? label() ?? null',
    '[class]': 'hostClass()',
  },
})
export class LkMessageAction {
  readonly tooltip = input<string | undefined>(undefined);
  readonly label = input<string | undefined>(undefined);
  readonly variant = input<ButtonVariant>('ghost');
  readonly size = input<ButtonSize>('icon-xs');
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn(
      buttonVariants({ variant: this.variant(), size: this.size() }),
      'text-muted-foreground hover:text-foreground',
      this.class(),
    ),
  );
}

/**
 * Persistent or hover-revealed toolbar anchoring branch navigation and message actions.
 */
@Directive({
  selector: 'lk-message-toolbar, [lkMessageToolbar]',
  host: {
    'data-slot': 'message-toolbar',
    '[class]': 'hostClass()',
  },
})
export class LkMessageToolbar {
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('mt-2 flex w-full items-center justify-between gap-2', this.class()),
  );
}

export interface LkMessageBranchContext {
  readonly currentBranch: () => number;
  readonly totalBranches: () => number;
  readonly goToPrevious: () => void;
  readonly goToNext: () => void;
  readonly setTotalBranches: (count: number) => void;
}

export const LK_MESSAGE_BRANCH_CONTEXT = new InjectionToken<LkMessageBranchContext>(
  'LK_MESSAGE_BRANCH_CONTEXT',
);

/**
 * Coordinates switching between regenerated response alternatives (`1 of N`).
 */
@Component({
  selector: 'lk-message-branch',
  providers: [
    {
      provide: LK_MESSAGE_BRANCH_CONTEXT,
      useFactory: () => inject(LkMessageBranch).context,
    },
  ],
  host: {
    'data-slot': 'message-branch',
    '[class]': 'hostClass()',
  },
  template: `<ng-content />`,
})
export class LkMessageBranch {
  readonly defaultBranch = input<number>(0);
  readonly branch = model<number | undefined>(undefined);
  readonly class = input<string>('');

  private readonly totalCount = signal(0);
  private readonly internalIndex = signal(0);

  readonly currentIndex = computed(() => this.branch() ?? this.internalIndex());

  protected readonly hostClass = computed(() =>
    cn('grid w-full gap-2 [&>div]:pb-0', this.class()),
  );

  constructor() {
    effect(() => {
      if (this.branch() === undefined) {
        this.internalIndex.set(this.defaultBranch());
      }
    });
  }

  readonly context: LkMessageBranchContext = {
    currentBranch: () => this.currentIndex(),
    totalBranches: () => this.totalCount(),
    goToPrevious: () => {
      const total = this.totalCount();
      if (total <= 1) return;
      const next = (this.currentIndex() - 1 + total) % total;
      this.setBranch(next);
    },
    goToNext: () => {
      const total = this.totalCount();
      if (total <= 1) return;
      const next = (this.currentIndex() + 1) % total;
      this.setBranch(next);
    },
    setTotalBranches: (count: number) => this.totalCount.set(count),
  };

  private setBranch(next: number): void {
    this.internalIndex.set(next);
    this.branch.set(next);
  }
}

/**
 * Individual branch item slot inside `LkMessageBranchContent`.
 */
@Directive({
  selector: 'lk-message-branch-item, [lkMessageBranchItem]',
  host: {
    'data-slot': 'message-branch-item',
    '[attr.hidden]': 'isActive() ? null : ""',
  },
})
export class LkMessageBranchItem {
  readonly index = input.required<number>();
  private readonly ctx = inject(LK_MESSAGE_BRANCH_CONTEXT);
  protected readonly isActive = computed(() => this.ctx.currentBranch() === this.index());
}

/**
 * Container tracking branch items and syncing branch count with `LkMessageBranch`.
 */
@Component({
  selector: 'lk-message-branch-content',
  host: {
    'data-slot': 'message-branch-content',
    '[class]': 'hostClass()',
  },
  template: `<ng-content />`,
})
export class LkMessageBranchContent {
  private readonly ctx = inject(LK_MESSAGE_BRANCH_CONTEXT);
  private readonly items = contentChildren(LkMessageBranchItem);
  readonly class = input<string>('');

  protected readonly hostClass = computed(() => cn('block w-full', this.class()));

  constructor() {
    effect(() => {
      this.ctx.setTotalBranches(this.items().length);
    });
  }
}

/**
 * Inline branch pagination controls (`< 1 of 3 >`).
 */
@Directive({
  selector: 'lk-message-branch-selector, [lkMessageBranchSelector]',
  host: {
    'data-slot': 'message-branch-selector',
    role: 'group',
    'aria-label': 'Response branches',
    '[attr.hidden]': 'ctx.totalBranches() <= 1 ? "" : null',
    '[class]': 'hostClass()',
  },
})
export class LkMessageBranchSelector {
  protected readonly ctx = inject(LK_MESSAGE_BRANCH_CONTEXT);
  readonly from = input<MessageAlign>('start');
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn(
      'inline-flex items-center gap-0.5 text-xs text-muted-foreground',
      this.from() === 'end' ? 'justify-end' : 'justify-start',
      this.class(),
    ),
  );
}

/**
 * Button navigating to the previous response branch.
 */
@Component({
  selector: 'button[lkMessageBranchPrevious], lk-message-branch-previous',
  imports: [LucideAngularModule],
  host: {
    'data-slot': 'message-branch-previous',
    type: 'button',
    'aria-label': 'Previous branch',
    '[attr.disabled]': 'ctx.totalBranches() <= 1 ? "" : null',
    '[class]': 'hostClass()',
    '(click)': 'ctx.goToPrevious()',
  },
  template: `
    <ng-content>
      <lucide-icon [img]="ChevronLeftIcon" class="size-3.5" aria-hidden="true" />
    </ng-content>
  `,
})
export class LkMessageBranchPrevious {
  protected readonly ctx = inject(LK_MESSAGE_BRANCH_CONTEXT);
  protected readonly ChevronLeftIcon = ChevronLeftIcon;
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn(buttonVariants({ variant: 'ghost', size: 'icon-xs' }), this.class()),
  );
}

/**
 * Button navigating to the next response branch.
 */
@Component({
  selector: 'button[lkMessageBranchNext], lk-message-branch-next',
  imports: [LucideAngularModule],
  host: {
    'data-slot': 'message-branch-next',
    type: 'button',
    'aria-label': 'Next branch',
    '[attr.disabled]': 'ctx.totalBranches() <= 1 ? "" : null',
    '[class]': 'hostClass()',
    '(click)': 'ctx.goToNext()',
  },
  template: `
    <ng-content>
      <lucide-icon [img]="ChevronRightIcon" class="size-3.5" aria-hidden="true" />
    </ng-content>
  `,
})
export class LkMessageBranchNext {
  protected readonly ctx = inject(LK_MESSAGE_BRANCH_CONTEXT);
  protected readonly ChevronRightIcon = ChevronRightIcon;
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn(buttonVariants({ variant: 'ghost', size: 'icon-xs' }), this.class()),
  );
}

/**
 * Text readout showing the active branch index (`1 of 3`).
 */
@Component({
  selector: 'lk-message-branch-page',
  host: {
    'data-slot': 'message-branch-page',
    '[class]': 'hostClass()',
  },
  template: `{{ ctx.currentBranch() + 1 }} of {{ Math.max(1, ctx.totalBranches()) }}`,
})
export class LkMessageBranchPage {
  protected readonly ctx = inject(LK_MESSAGE_BRANCH_CONTEXT);
  protected readonly Math = Math;
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('px-1 text-xs text-muted-foreground tabular-nums select-none', this.class()),
  );
}

