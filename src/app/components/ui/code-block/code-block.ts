import { isPlatformBrowser } from '@angular/common';
import {
  booleanAttribute,
  Component,
  computed,
  DestroyRef,
  Directive,
  effect,
  inject,
  InjectionToken,
  input,
  output,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import {
  LucideCheck,
  LucideCopy,
  LucideDynamicIcon,
  LucideFileCodeCorner,
} from '@lucide/angular';
import { AiMarkdownService } from '../../../services/ai-markdown.service';
import { ThemeService } from '../../../services/theme.service';
import { cn } from '../../../lib/utils/cn';
import { buttonVariants, type ButtonSize, type ButtonVariant } from '../button';

export interface LkCodeBlockContext {
  readonly code: () => string;
  readonly language: () => string;
}

export const LK_CODE_BLOCK_CONTEXT = new InjectionToken<LkCodeBlockContext>(
  'LK_CODE_BLOCK_CONTEXT',
);

/**
 * Dual-theme Shiki syntax-highlighted code block with optional line numbers,
 * header actions, and streaming-safe plain fallback.
 */
@Component({
  selector: 'lk-code-block',
  providers: [
    {
      provide: LK_CODE_BLOCK_CONTEXT,
      useFactory: () => {
        const host = inject(LkCodeBlock);
        return {
          code: () => host.code(),
          language: () => host.language(),
        } satisfies LkCodeBlockContext;
      },
    },
  ],
  host: {
    'data-slot': 'code-block',
    '[attr.data-language]': 'language()',
    '[class]': 'hostClass()',
  },
  template: `
    <ng-content select="lk-code-block-header, [lkCodeBlockHeader]" />
    <div
      data-slot="code-block-body"
      class="relative overflow-x-auto bg-background text-xs [&_pre]:m-0 [&_pre]:bg-transparent! [&_pre]:p-4 [&_pre]:font-mono [&_pre]:text-xs [&_pre]:leading-relaxed"
      [innerHTML]="renderedHtml()"
    ></div>
  `,
})
export class LkCodeBlock {
  private readonly markdown = inject(AiMarkdownService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly theme = inject(ThemeService, { optional: true });

  readonly code = input.required<string>();
  readonly language = input<string>('typescript');
  readonly showLineNumbers = input(false, { transform: booleanAttribute });
  readonly class = input<string>('');

  private readonly htmlString = signal<string>('');
  private renderToken = 0;

  protected readonly renderedHtml = computed<SafeHtml>(() =>
    this.sanitizer.bypassSecurityTrustHtml(this.htmlString()),
  );

  protected readonly hostClass = computed(() =>
    cn('group relative block w-full overflow-hidden rounded-lg border border-border bg-card text-card-foreground', this.class()),
  );

  constructor() {
    effect(() => {
      const code = this.code();
      const lang = this.language();
      const lineNumbers = this.showLineNumbers();
      const mode = this.theme?.resolvedMode() ?? 'light';
      const token = ++this.renderToken;

      this.htmlString.set(this.markdown.renderPlainCodeHtml(code, lineNumbers));

      void this.markdown.highlightCode(code, lang, mode, lineNumbers).then((html) => {
        if (token === this.renderToken) {
          this.htmlString.set(html);
        }
      });
    });
  }
}

/**
 * Top bar inside `LkCodeBlock` holding filename/language title and actions.
 */
@Directive({
  selector: 'lk-code-block-header, [lkCodeBlockHeader]',
  host: {
    'data-slot': 'code-block-header',
    '[class]': 'hostClass()',
  },
})
export class LkCodeBlockHeader {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn(
      'flex items-center justify-between gap-2 border-b border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground',
      this.class(),
    ),
  );
}

/**
 * Filename or language title slot inside `LkCodeBlockHeader`.
 */
@Component({
  selector: 'lk-code-block-title',
  imports: [LucideFileCodeCorner],
  host: {
    'data-slot': 'code-block-title',
    '[class]': 'hostClass()',
  },
  template: `
    <svg lucideFileCodeCorner class="size-3.5 shrink-0" aria-hidden="true" />
    <span class="truncate font-mono"><ng-content /></span>
  `,
})
export class LkCodeBlockTitle {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn('flex min-w-0 items-center gap-2 font-medium text-foreground', this.class()),
  );
}

/**
 * Action button cluster inside `LkCodeBlockHeader`.
 */
@Directive({
  selector: 'lk-code-block-actions, [lkCodeBlockActions]',
  host: {
    'data-slot': 'code-block-actions',
    '[class]': 'hostClass()',
  },
})
export class LkCodeBlockActions {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() => cn('flex items-center gap-1', this.class()));
}

/**
 * Copy-to-clipboard button reading the enclosing `LkCodeBlock` source text.
 */
@Component({
  selector: 'button[lkCodeBlockCopyButton], lk-code-block-copy-button',
  imports: [LucideDynamicIcon],
  host: {
    'data-slot': 'code-block-copy-button',
    type: 'button',
    '[attr.aria-label]': 'copied() ? "Copied" : "Copy code"',
    '[class]': 'hostClass()',
    '(click)': 'copyCode()',
  },
  template: `
    <svg [lucideIcon]="copied() ? CheckIcon : CopyIcon" class="size-3.5" aria-hidden="true" />
    <span class="sr-only">{{ copied() ? 'Copied' : 'Copy code' }}</span>
  `,
})
export class LkCodeBlockCopyButton {
  private readonly ctx = inject(LK_CODE_BLOCK_CONTEXT, { optional: true });
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);

  protected readonly CopyIcon = LucideCopy;
  protected readonly CheckIcon = LucideCheck;

  readonly code = input<string | undefined>(undefined);
  readonly timeout = input<number>(2000);
  readonly variant = input<ButtonVariant>('ghost');
  readonly size = input<ButtonSize>('icon-xs');
  readonly class = input<string>('');

  readonly copiedChange = output<boolean>();
  readonly copied = signal(false);
  private resetTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly hostClass = computed(() =>
    cn(buttonVariants({ variant: this.variant(), size: this.size() }), this.class()),
  );

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.resetTimer !== null) clearTimeout(this.resetTimer);
    });
  }

  protected async copyCode(): Promise<void> {
    const text = this.code() ?? this.ctx?.code() ?? '';
    if (!this.isBrowser || !text) return;
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
    this.copied.set(true);
    this.copiedChange.emit(true);
    if (this.resetTimer !== null) clearTimeout(this.resetTimer);
    this.resetTimer = setTimeout(() => {
      this.copied.set(false);
      this.copiedChange.emit(false);
      this.resetTimer = null;
    }, this.timeout());
  }
}

/**
 * Compact native `<select>` language switcher inside `LkCodeBlockActions`.
 */
@Component({
  selector: 'lk-code-block-language-selector',
  host: {
    'data-slot': 'code-block-language-selector',
    '[class]': 'hostClass()',
  },
  template: `
    <select
      aria-label="Code language"
      class="h-6 rounded-sm border border-border bg-background px-1.5 font-mono text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      [value]="value()"
      (change)="onChange($event)"
    >
      @for (lang of languages(); track lang) {
        <option [value]="lang">{{ lang }}</option>
      }
    </select>
  `,
})
export class LkCodeBlockLanguageSelector {
  readonly value = input<string>('typescript');
  readonly languages = input<readonly string[]>([
    'typescript',
    'javascript',
    'html',
    'css',
    'json',
    'bash',
    'python',
  ]);
  readonly class = input<string>('');
  readonly valueChange = output<string>();

  protected readonly hostClass = computed(() => cn('inline-flex items-center', this.class()));

  protected onChange(event: Event): void {
    this.valueChange.emit((event.target as HTMLSelectElement).value);
  }
}
