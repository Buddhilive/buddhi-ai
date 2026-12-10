import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { isPlatformBrowser } from '@angular/common';
import {
  booleanAttribute,
  Component,
  computed,
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  Injectable,
  InjectionToken,
  input,
  model,
  output,
  PLATFORM_ID,
  signal,
  type TemplateRef,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  LucideCornerDownLeft,
  LucideDynamicIcon,
  LucideFile,
  LucideImage,
  LucideMic,
  LucidePlus,
  LucideSquare,
  LucideX,
} from '@lucide/angular';
import { cn } from '../../../lib/utils/cn';
import {
  buildConnectedPositions,
  type OverlayAlign,
  type OverlaySide,
} from '../../../lib/utils/overlay-positions';
import { buttonVariants, type ButtonSize, type ButtonVariant } from '../button';
import { LkDropdownMenuItem } from '../dropdown-menu';
import {
  inputGroupButtonVariants,
  LkInputGroup,
  LkInputGroupTextarea,
  type InputGroupButtonSize,
} from '../input-group';
import { menuContentVariants } from '../menu/menu-variants';
import { LkSpinner } from '../spinner';

export type ChatSubmitStatus = 'ready' | 'submitted' | 'streaming' | 'error';

export interface PromptAttachmentFile {
  readonly id: string;
  readonly filename: string;
  readonly mediaType: string;
  readonly size: number;
  readonly url?: string;
  readonly file?: File;
}

export interface PromptSubmitMessage {
  readonly text: string;
  readonly files: readonly PromptAttachmentFile[];
}

export interface PromptInputError {
  readonly code: 'max_files' | 'max_file_size' | 'accept';
  readonly message: string;
}

let nextAttachmentId = 0;

/**
 * Signal controller shared across `LkPromptInput` and optional `LkPromptInputProvider`.
 */
@Injectable()
export class LkPromptInputController {
  readonly text = signal<string>('');
  readonly files = signal<readonly PromptAttachmentFile[]>([]);
  readonly isDragging = signal<boolean>(false);

  private openFileDialogFn: (() => void) | null = null;

  registerFileDialog(fn: () => void): void {
    this.openFileDialogFn = fn;
  }

  openFileDialog(): void {
    this.openFileDialogFn?.();
  }

  setText(value: string): void {
    this.text.set(value);
  }

  appendText(chunk: string): void {
    const trimmed = chunk.trim();
    if (!trimmed) return;
    this.text.update((prev) => (prev ? `${prev.trimEnd()} ${trimmed}` : trimmed));
  }

  addFiles(
    fileList: FileList | readonly File[],
    options?: {
      accept?: string;
      maxFiles?: number;
      maxFileSize?: number;
      onError?: (err: PromptInputError) => void;
    },
  ): void {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const current = this.files();
    const maxFiles = options?.maxFiles;
    const maxFileSize = options?.maxFileSize;
    const accept = options?.accept;

    const accepted: PromptAttachmentFile[] = [];
    for (const file of incoming) {
      if (maxFiles !== undefined && current.length + accepted.length >= maxFiles) {
        options?.onError?.({
          code: 'max_files',
          message: `Maximum of ${maxFiles} files allowed.`,
        });
        break;
      }

      if (maxFileSize !== undefined && file.size > maxFileSize) {
        options?.onError?.({
          code: 'max_file_size',
          message: `"${file.name}" exceeds maximum size limit.`,
        });
        continue;
      }

      if (accept && !matchesAccept(file, accept)) {
        options?.onError?.({
          code: 'accept',
          message: `"${file.name}" does not match accepted file types.`,
        });
        continue;
      }

      const url = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : undefined;

      accepted.push({
        id: `lk-att-${++nextAttachmentId}`,
        filename: file.name || 'attachment',
        mediaType: file.type || 'application/octet-stream',
        size: file.size,
        url,
        file,
      });
    }

    if (accepted.length > 0) {
      this.files.update((prev) => [...prev, ...accepted]);
    }
  }

  removeFile(id: string): void {
    const target = this.files().find((f) => f.id === id);
    if (target?.url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(target.url);
    }
    this.files.update((prev) => prev.filter((f) => f.id !== id));
  }

  clearFiles(): void {
    for (const item of this.files()) {
      if (item.url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(item.url);
      }
    }
    this.files.set([]);
  }

  clearAll(): void {
    this.text.set('');
    this.clearFiles();
  }
}

function matchesAccept(file: File, accept: string): boolean {
  const patterns = accept
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (patterns.length === 0) return true;
  const mime = file.type.toLowerCase();
  const name = file.name.toLowerCase();

  return patterns.some((pattern) => {
    if (pattern.startsWith('.')) return name.endsWith(pattern);
    if (pattern.endsWith('/*')) return mime.startsWith(pattern.slice(0, -1));
    return mime === pattern;
  });
}

export const LK_PROMPT_INPUT_CONTEXT = new InjectionToken<LkPromptInput>('LK_PROMPT_INPUT_CONTEXT');

/**
 * Optional outer provider sharing `LkPromptInputController` across sibling UI elements.
 */
@Directive({
  selector: 'lk-prompt-input-provider, [lkPromptInputProvider]',
  providers: [LkPromptInputController],
  host: {
    'data-slot': 'prompt-input-provider',
  },
})
export class LkPromptInputProvider {
  readonly controller = inject(LkPromptInputController);
}

/**
 * Multi-modal AI prompt composer form supporting auto-growing textarea, file drag-and-drop,
 * clipboard paste, validation, and streaming status control.
 */
@Component({
  selector: 'lk-prompt-input',
  imports: [LkInputGroup],
  providers: [
    {
      provide: LkPromptInputController,
      useFactory: () =>
        inject(LkPromptInputProvider, { optional: true })?.controller ??
        new LkPromptInputController(),
    },
    { provide: LK_PROMPT_INPUT_CONTEXT, useExisting: LkPromptInput },
  ],
  host: {
    'data-slot': 'prompt-input',
    '[attr.data-dragging]': 'controller.isDragging() ? "true" : null',
    '[class]': 'hostClass()',
    '(dragenter)': 'onDragEnter($event)',
    '(dragover)': 'onDragOver($event)',
    '(dragleave)': 'onDragLeave($event)',
    '(drop)': 'onDrop($event)',
  },
  template: `
    <input
      #fileInput
      type="file"
      class="sr-only"
      aria-hidden="true"
      tabindex="-1"
      [attr.accept]="accept() ?? null"
      [attr.multiple]="multiple() ? '' : null"
      (change)="onFileSelected($event)"
    />
    <form class="w-full" (submit)="onFormSubmit($event)">
      <lk-input-group
        class="h-auto flex-col items-stretch rounded-xl border-border bg-card shadow-xs transition-colors"
      >
        <ng-content />
      </lk-input-group>
    </form>
  `,
})
export class LkPromptInput {
  readonly controller = inject(LkPromptInputController);
  private readonly outerProvider = inject(LkPromptInputProvider, { optional: true });
  private readonly destroyRef = inject(DestroyRef);

  readonly accept = input<string | undefined>(undefined);
  readonly multiple = input(true, { transform: booleanAttribute });
  readonly maxFiles = input<number | undefined>(undefined);
  readonly maxFileSize = input<number | undefined>(undefined);
  readonly status = input<ChatSubmitStatus>('ready');
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly clearOnSubmit = input(true, { transform: booleanAttribute });
  readonly class = input<string>('');

  readonly promptSubmit = output<PromptSubmitMessage>();
  readonly promptStop = output<void>();
  readonly promptError = output<PromptInputError>();

  private readonly fileInputRef = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');
  private dragDepth = 0;

  protected readonly hostClass = computed(() =>
    cn(
      'relative block w-full data-[dragging=true]:ring-2 data-[dragging=true]:ring-ring/50 rounded-xl',
      this.class(),
    ),
  );

  constructor() {
    this.controller.registerFileDialog(() => {
      if (this.disabled()) return;
      this.fileInputRef().nativeElement.click();
    });

    this.destroyRef.onDestroy(() => {
      if (!this.outerProvider) {
        this.controller.clearFiles();
      }
    });
  }

  readonly canSubmit = computed(() => {
    if (this.disabled()) return false;
    if (this.status() === 'streaming' || this.status() === 'submitted') return true;
    return this.controller.text().trim().length > 0 || this.controller.files().length > 0;
  });

  submit(): void {
    if (this.disabled()) return;
    if (this.status() === 'streaming') {
      this.promptStop.emit();
      return;
    }

    const text = this.controller.text().trim();
    const files = this.controller.files();
    if (!text && files.length === 0) return;

    this.promptSubmit.emit({ text, files: [...files] });
    if (this.clearOnSubmit()) {
      this.controller.clearAll();
    }
  }

  addFiles(list: FileList | readonly File[]): void {
    this.controller.addFiles(list, {
      accept: this.accept(),
      maxFiles: this.maxFiles(),
      maxFileSize: this.maxFileSize(),
      onError: (err) => this.promptError.emit(err),
    });
  }

  protected onFormSubmit(event: Event): void {
    event.preventDefault();
    this.submit();
  }

  protected onFileSelected(event: Event): void {
    const inputEl = event.target as HTMLInputElement;
    if (inputEl.files) {
      this.addFiles(inputEl.files);
      inputEl.value = '';
    }
  }

  protected onDragEnter(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth += 1;
    this.controller.isDragging.set(true);
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
  }

  protected onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) {
      this.controller.isDragging.set(false);
    }
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth = 0;
    this.controller.isDragging.set(false);
    if (this.disabled()) return;
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      this.addFiles(files);
    }
  }
}

/**
 * Top attachment/context header inside `LkPromptInput`.
 */
@Directive({
  selector: 'lk-prompt-input-header, [lkPromptInputHeader]',
  host: {
    role: 'group',
    'data-slot': 'prompt-input-header',
    'data-align': 'block-start',
    '[class]': 'hostClass()',
    '(click)': 'onClick($event)',
  },
})
export class LkPromptInputHeader {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn(
      'order-first flex w-full cursor-text flex-wrap items-center justify-start gap-2 px-3 pt-3 pb-0 text-sm font-medium text-muted-foreground select-none has-[>[data-slot=prompt-input-attachments].hidden:only-child]:hidden',
      this.class(),
    ),
  );

  protected onClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, a[href]')) return;
    const control = this.el.nativeElement.parentElement?.querySelector<HTMLElement>(
      '[data-slot="input-group-control"]',
    );
    control?.focus();
  }
}

/**
 * Primary textarea body inside `LkPromptInput`.
 */
@Directive({
  selector: 'lk-prompt-input-body, [lkPromptInputBody]',
  host: {
    'data-slot': 'prompt-input-body',
    '[class]': 'hostClass()',
  },
})
export class LkPromptInputBody {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() => cn('flex w-full flex-col', this.class()));
}

/**
 * Auto-growing prompt textarea supporting `Enter` submit, `Shift+Enter` newline,
 * `Backspace` attachment removal, and clipboard file pasting.
 */
@Directive({
  selector: 'textarea[lkPromptInputTextarea]',
  hostDirectives: [LkInputGroupTextarea],
  host: {
    'data-slot': 'prompt-input-textarea',
    '[value]': 'controller.text()',
    '[disabled]': 'promptInput.disabled()',
    '[placeholder]': 'placeholder()',
    '[class]': 'hostClass()',
    '(input)': 'onInput($event)',
    '(keydown)': 'onKeydown($event)',
    '(paste)': 'onPaste($event)',
  },
})
export class LkPromptInputTextarea {
  protected readonly controller = inject(LkPromptInputController);
  protected readonly promptInput = inject(LK_PROMPT_INPUT_CONTEXT);

  readonly placeholder = input<string>('What would you like to know?');
  readonly class = input<string>('');

  protected readonly hostClass = computed(() =>
    cn('max-h-48 min-h-14 w-full px-3.5 py-3 text-sm', this.class()),
  );

  protected onInput(event: Event): void {
    this.controller.setText((event.target as HTMLTextAreaElement).value);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      this.promptInput.submit();
      return;
    }

    if (event.key === 'Backspace' && this.controller.text().length === 0) {
      const files = this.controller.files();
      const last = files[files.length - 1];
      if (last) {
        event.preventDefault();
        this.controller.removeFile(last.id);
      }
    }
  }

  protected onPaste(event: ClipboardEvent): void {
    const items = event.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item?.kind === 'file') {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      event.preventDefault();
      this.promptInput.addFiles(pastedFiles);
    }
  }
}

/**
 * Bottom toolbar container inside `LkPromptInput`.
 */
@Directive({
  selector: 'lk-prompt-input-footer, [lkPromptInputFooter]',
  host: {
    role: 'group',
    'data-slot': 'prompt-input-footer',
    'data-align': 'block-end',
    '[class]': 'hostClass()',
    '(click)': 'onClick($event)',
  },
})
export class LkPromptInputFooter {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn(
      'order-last flex w-full cursor-text items-center justify-between gap-2 px-3 pt-1 pb-2.5 text-sm font-medium text-muted-foreground select-none',
      this.class(),
    ),
  );

  protected onClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, a[href]')) return;
    const control = this.el.nativeElement.parentElement?.querySelector<HTMLElement>(
      '[data-slot="input-group-control"]',
    );
    control?.focus();
  }
}

/**
 * Leading tool action cluster inside `LkPromptInputFooter`.
 */
@Directive({
  selector: 'lk-prompt-input-tools, [lkPromptInputTools]',
  host: {
    'data-slot': 'prompt-input-tools',
    '[class]': 'hostClass()',
  },
})
export class LkPromptInputTools {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn('flex flex-wrap items-center gap-1', this.class()),
  );
}

/**
 * Compact toolbar button inside `LkPromptInputTools` with optional `pressed` toggle state.
 */
@Directive({
  selector: 'button[lkPromptInputButton], lk-prompt-input-button',
  host: {
    'data-slot': 'prompt-input-button',
    type: 'button',
    '[attr.data-size]': 'size()',
    '[attr.aria-pressed]': 'pressed() === undefined ? null : pressed()',
    '[attr.data-state]': 'pressed() === undefined ? null : pressed() ? "on" : "off"',
    '[class]': 'hostClass()',
  },
})
export class LkPromptInputButton {
  readonly variant = input<ButtonVariant>('ghost');
  readonly size = input<InputGroupButtonSize>('sm');
  readonly pressed = input<boolean | undefined>(undefined);
  readonly class = input<string>('');

  protected readonly hostClass = computed(() => {
    const isOn = this.pressed() === true;
    const resolvedVariant: ButtonVariant =
      isOn && this.variant() === 'ghost' ? 'default' : this.variant();

    return cn(
      buttonVariants({ variant: resolvedVariant, size: 'default' }),
      inputGroupButtonVariants({ size: this.size() }),
      isOn
        ? 'bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground'
        : 'text-muted-foreground hover:text-foreground',
      this.class(),
    );
  });
}

/**
 * Status-aware submit/stop button inside `LkPromptInputFooter`.
 */
@Component({
  selector: 'button[lkPromptInputSubmit], lk-prompt-input-submit',
  imports: [LucideCornerDownLeft, LucideSquare, LucideX, LkSpinner],
  host: {
    'data-slot': 'prompt-input-submit',
    '[attr.type]': 'promptInput.status() === "streaming" ? "button" : "submit"',
    '[attr.aria-label]': 'ariaLabel()',
    '[attr.disabled]': 'isDisabled() ? "" : null',
    '[class]': 'hostClass()',
    '(click)': 'onClick($event)',
  },
  template: `
    @switch (promptInput.status()) {
      @case ('submitted') {
        <lk-spinner class="size-4" />
      }
      @case ('streaming') {
        <svg lucideSquare class="size-3.5 fill-current" aria-hidden="true" />
      }
      @case ('error') {
        <svg lucideX class="size-4" aria-hidden="true" />
      }
      @default {
        <svg lucideCornerDownLeft class="size-4" aria-hidden="true" />
      }
    }
  `,
})
export class LkPromptInputSubmit {
  protected readonly promptInput = inject(LK_PROMPT_INPUT_CONTEXT);

  readonly variant = input<ButtonVariant>('default');
  readonly size = input<ButtonSize>('icon-sm');
  readonly class = input<string>('');

  protected readonly isDisabled = computed(() => {
    if (this.promptInput.disabled()) return true;
    if (this.promptInput.status() === 'streaming') return false;
    return !this.promptInput.canSubmit();
  });

  protected readonly ariaLabel = computed(() => {
    switch (this.promptInput.status()) {
      case 'streaming':
        return 'Stop generation';
      case 'submitted':
        return 'Submitting prompt';
      default:
        return 'Submit prompt';
    }
  });

  protected readonly hostClass = computed(() =>
    cn(buttonVariants({ variant: this.variant(), size: this.size() }), 'rounded-lg', this.class()),
  );

  protected onClick(event: Event): void {
    if (this.promptInput.status() === 'streaming') {
      event.preventDefault();
      this.promptInput.promptStop.emit();
    }
  }
}

/**
 * Renders the list of files attached to `LkPromptInput`.
 */
@Component({
  selector: 'lk-prompt-input-attachments',
  imports: [LucideDynamicIcon, LucideX],
  host: {
    'data-slot': 'prompt-input-attachments',
    '[attr.hidden]': 'controller.files().length === 0 ? "" : null',
    '[class]': 'hostClass()',
  },
  template: `
    @for (file of controller.files(); track file.id) {
      <div
        data-slot="prompt-input-attachment"
        class="group relative flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs text-foreground"
      >
        @if (file.mediaType.startsWith('image/') && file.url) {
          <img
            [src]="file.url"
            [alt]="file.filename"
            class="size-6 rounded-sm object-cover"
          />
        } @else {
          <svg [lucideIcon]="file.mediaType.startsWith('image/') ? ImageIcon : FileIcon"
           
            class="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        }
        <span class="max-w-36 truncate font-medium">{{ file.filename }}</span>
        <button
          type="button"
          class="inline-flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          [attr.aria-label]="'Remove ' + file.filename"
          (click)="controller.removeFile(file.id)"
        >
          <svg lucideX class="size-3" aria-hidden="true" />
        </button>
      </div>
    }
  `,
})
export class LkPromptInputAttachments {
  protected readonly controller = inject(LkPromptInputController);
  protected readonly FileIcon = LucideFile;
  protected readonly ImageIcon = LucideImage;

  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn(
      'flex w-full flex-wrap items-center gap-2',
      this.controller.files().length === 0 && 'hidden',
      this.class(),
    ),
  );
}

/**
 * Action menu wrapper inside `LkPromptInputTools`.
 */
@Directive({
  selector: 'lk-prompt-input-action-menu, [lkPromptInputActionMenu]',
  host: {
    'data-slot': 'prompt-input-action-menu',
  },
})
export class LkPromptInputActionMenu {}

@Component({
  selector: 'button[lkPromptInputActionMenuTrigger], lk-prompt-input-action-menu-trigger',
  imports: [LucidePlus],
  hostDirectives: [
    {
      directive: CdkMenuTrigger,
      inputs: ['cdkMenuTriggerFor: lkPromptInputActionMenuTrigger'],
    },
  ],
  host: {
    'data-slot': 'prompt-input-action-menu-trigger',
    type: 'button',
    'aria-label': 'More actions',
    '[attr.data-state]': 'isOpen() ? "open" : "closed"',
    '[class]': 'hostClass()',
  },
  template: `
    <ng-content>
      <svg lucidePlus class="size-4" aria-hidden="true" />
    </ng-content>
  `,
})
export class LkPromptInputActionMenuTrigger {
  private readonly cdkTrigger = inject(CdkMenuTrigger, { self: true });
  readonly lkPromptInputActionMenuTrigger = input.required<TemplateRef<unknown>>();
  readonly side = input<OverlaySide>('top');
  readonly align = input<OverlayAlign>('start');
  readonly sideOffset = input<number>(6);
  readonly class = input<string>('');
  readonly isOpen = signal(false);

  protected readonly hostClass = computed(() =>
    cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), this.class()),
  );

  constructor() {
    this.cdkTrigger.menuPosition = buildConnectedPositions(
      this.side(),
      this.align(),
      this.sideOffset(),
    );
    this.cdkTrigger.opened.pipe(takeUntilDestroyed()).subscribe(() => this.isOpen.set(true));
    this.cdkTrigger.closed.pipe(takeUntilDestroyed()).subscribe(() => this.isOpen.set(false));
  }
}

@Component({
  selector: 'lk-prompt-input-action-menu-content',
  hostDirectives: [CdkMenu],
  host: {
    'data-slot': 'prompt-input-action-menu-content',
    '[class]': 'hostClass()',
  },
  template: `<ng-content />`,
})
export class LkPromptInputActionMenuContent {
  readonly class = input<string>('');
  protected readonly hostClass = computed(() =>
    cn(menuContentVariants(), 'min-w-44', this.class()),
  );
}

@Directive({
  selector: 'button[lkPromptInputActionMenuItem], lk-prompt-input-action-menu-item',
  hostDirectives: [LkDropdownMenuItem],
  host: {
    'data-slot': 'prompt-input-action-menu-item',
    '[attr.type]': 'isNativeButton ? "button" : null',
  },
})
export class LkPromptInputActionMenuItem {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly isNativeButton = this.el.nativeElement.tagName === 'BUTTON';
}

/**
 * Pre-wired menu item that opens the native file picker for `LkPromptInput`.
 */
@Component({
  selector: 'button[lkPromptInputActionAddAttachments], lk-prompt-input-action-add-attachments',
  imports: [LucideImage],
  hostDirectives: [LkDropdownMenuItem],
  host: {
    'data-slot': 'prompt-input-action-add-attachments',
    '[attr.type]': 'isNativeButton ? "button" : null',
  },
  template: `
    <svg lucideImage class="size-4" aria-hidden="true" />
    <span>{{ label() }}</span>
  `,
})
export class LkPromptInputActionAddAttachments {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdkMenuItem = inject(CdkMenuItem, { self: true });
  protected readonly controller = inject(LkPromptInputController);
  protected readonly isNativeButton = this.el.nativeElement.tagName === 'BUTTON';
  readonly label = input<string>('Add photos or files');

  constructor() {
    this.cdkMenuItem.triggered
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.controller.openFileDialog());
  }
}

/**
 * Toolbar speech-to-text toggle button appending recognized dictation into `LkPromptInput`.
 */
@Component({
  selector: 'button[lkPromptInputSpeechButton], lk-prompt-input-speech-button',
  imports: [LucideMic],
  host: {
    'data-slot': 'prompt-input-speech-button',
    type: 'button',
    '[attr.aria-label]': 'listening() ? "Stop dictation" : "Start voice dictation"',
    '[attr.aria-pressed]': 'listening()',
    '[attr.data-state]': 'listening() ? "on" : "off"',
    '[class]': 'hostClass()',
    '(click)': 'toggleListening()',
  },
  template: `
    <svg lucideMic class="size-4" aria-hidden="true" />
    <span class="sr-only">{{ listening() ? 'Stop dictation' : 'Start dictation' }}</span>
  `,
})
export class LkPromptInputSpeechButton {
  private readonly controller = inject(LkPromptInputController);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);

  readonly lang = input<string>('en-US');
  readonly class = input<string>('');
  readonly listening = model<boolean>(false);

  private recognition: { stop: () => void } | null = null;

  protected readonly hostClass = computed(() =>
    cn(
      buttonVariants({ variant: this.listening() ? 'destructive' : 'ghost', size: 'icon-sm' }),
      'rounded-md',
      this.listening()
        ? 'ring-2 ring-destructive/30'
        : 'text-muted-foreground hover:text-foreground',
      this.class(),
    ),
  );

  constructor() {
    this.destroyRef.onDestroy(() => {
      try {
        this.recognition?.stop();
      } catch {
        // Ignore cleanup errors if speech recognition never started
      }
    });
  }

  protected toggleListening(): void {
    if (this.listening()) {
      try {
        this.recognition?.stop();
      } catch {
        // Ignore stop errors
      }
      this.recognition = null;
      this.listening.set(false);
      return;
    }

    this.listening.set(true);
    if (!this.isBrowser) return;

    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };

    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) return;

    try {
      let hadError = false;
      const rec = new Ctor();
      rec.lang = this.lang();
      rec.interimResults = false;
      rec.onresult = (event) => {
        const parts: string[] = [];
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i]?.[0]?.transcript;
          if (res) parts.push(res);
        }
        if (parts.length > 0) {
          this.controller.appendText(parts.join(' '));
        }
      };
      rec.onerror = () => {
        hadError = true;
        this.recognition = null;
      };
      rec.onend = () => {
        this.recognition = null;
        if (!hadError) {
          this.listening.set(false);
        }
      };
      this.recognition = rec;
      rec.start();
    } catch {
      this.recognition = null;
    }
  }
}
