import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  PLATFORM_ID,
  signal,
  viewChild,
} from '@angular/core';
import {
  LucideAlertTriangle,
  LucideExternalLink,
  LucideEye,
  LucideMonitor,
  LucideRotateCw,
  LucideSmartphone,
  LucideTablet,
  LucideTerminal,
  LucideTrash2,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import {
  buildFactoryLivePreview,
  FACTORY_PREVIEW_MESSAGE_TYPE,
  FACTORY_PREVIEW_ROUTE_MESSAGE_TYPE,
  previewEntryToRouteLabel,
  type FactoryPreviewConsoleMessage,
  type FactoryPreviewMode,
} from '../../../services/software-factory/factory-live-preview.utils';
import type { FactoryFileRecord } from '../../../services/software-factory/factory.types';

export type FactoryPreviewViewport = 'desktop' | 'tablet' | 'mobile';

const MAX_PREVIEW_CONSOLE_MESSAGES = 100;

@Component({
  selector: 'app-factory-live-preview',
  imports: [LkBadge, LkButton, LkIcon],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background',
  },
  template: `
    <!-- Preview Toolbar -->
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-2.5 py-1.5 text-xs"
    >
      <div class="flex min-w-0 items-center gap-2">
        @if (preview().mode === 'nextjs-app') {
          <div
            class="flex h-7 min-w-0 items-center gap-1 rounded-md border border-input bg-background px-2 font-mono text-[11px]"
          >
            <span class="shrink-0 text-muted-foreground select-none">localhost:3000</span>
            @if (preview().availableEntries.length > 1) {
              <select
                aria-label="App route"
                class="h-full max-w-[160px] truncate bg-transparent font-mono text-[11px] text-foreground outline-none"
                [value]="preview().entryPath ?? ''"
                (change)="selectEntry($any($event.target).value)"
              >
                @for (entry of preview().availableEntries; track entry) {
                  <option [value]="entry" [selected]="entry === preview().entryPath">
                    {{ routeLabel(entry) }}
                  </option>
                }
              </select>
            } @else {
              <span class="truncate font-medium text-foreground" [title]="activeRoute()">
                {{ activeRoute() }}
              </span>
            }
          </div>
        } @else if (preview().availableEntries.length > 1) {
          <select
            aria-label="Preview entry file"
            class="h-7 max-w-[190px] truncate rounded-md border border-input bg-background px-2 font-mono text-[11px] outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
            [value]="preview().entryPath ?? ''"
            (change)="selectEntry($any($event.target).value)"
          >
            @for (entry of preview().availableEntries; track entry) {
              <option [value]="entry" [selected]="entry === preview().entryPath">
                {{ entry }}
              </option>
            }
          </select>
        } @else if (preview().entryPath; as entry) {
          <span class="truncate font-mono text-[11px] font-medium text-foreground" [title]="entry">
            {{ entry }}
          </span>
        }

        @if (preview().mode !== 'empty') {
          <span lkBadge variant="secondary" class="text-[10px]">
            {{ modeLabel(preview().mode) }}
          </span>
        }
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <!-- Viewport Presets -->
        <div
          class="hidden items-center rounded-md border border-border bg-background p-0.5 sm:inline-flex"
          role="group"
          aria-label="Preview viewport size"
        >
          @for (vp of viewports; track vp.id) {
            <button
              type="button"
              class="inline-flex h-6 w-6 items-center justify-center rounded-sm transition-colors"
              [class]="
                viewport() === vp.id
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              "
              [title]="vp.label"
              [attr.aria-label]="vp.label"
              [attr.aria-pressed]="viewport() === vp.id"
              (click)="viewport.set(vp.id)"
            >
              <lk-icon [icon]="vp.icon" size="xs" />
            </button>
          }
        </div>

        <button
          lkButton
          type="button"
          variant="ghost"
          size="sm"
          class="h-7 gap-1 px-2 text-[11px]"
          [class]="showConsole() ? 'bg-accent text-foreground' : ''"
          [disabled]="preview().mode === 'empty'"
          title="Toggle preview console"
          (click)="showConsole.set(!showConsole())"
        >
          <lk-icon [icon]="TerminalIcon" size="xs" />
          @if (errorCount() > 0) {
            <span class="rounded-full bg-destructive px-1.5 text-[10px] text-destructive-foreground tabular-nums">
              {{ errorCount() }}
            </span>
          } @else if (consoleMessages().length > 0) {
            <span class="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">
              {{ consoleMessages().length }}
            </span>
          }
        </button>

        <button
          lkButton
          type="button"
          variant="ghost"
          size="sm"
          class="h-7 w-7 p-0"
          [disabled]="preview().mode === 'empty'"
          title="Reload live preview"
          aria-label="Reload live preview"
          (click)="reloadPreview()"
        >
          <lk-icon [icon]="ReloadIcon" size="xs" />
        </button>

        <button
          lkButton
          type="button"
          variant="ghost"
          size="sm"
          class="h-7 w-7 p-0"
          [disabled]="preview().mode === 'empty'"
          title="Open live preview in new tab"
          aria-label="Open live preview in new tab"
          (click)="openInNewTab()"
        >
          <lk-icon [icon]="ExternalLinkIcon" size="xs" />
        </button>
      </div>
    </div>

    <!-- Warnings Banner -->
    @if (preview().warnings.length > 0) {
      <div
        class="flex shrink-0 items-start gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-300"
      >
        <lk-icon [icon]="AlertIcon" size="xs" class="mt-0.5 shrink-0" />
        <div class="min-w-0 space-y-0.5">
          @for (warn of preview().warnings; track $index) {
            <div>{{ warn }}</div>
          }
        </div>
      </div>
    }

    <!-- Preview Stage -->
    <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-muted/30">
      @if (preview().mode === 'empty') {
        <div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <div
            class="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary"
          >
            <lk-icon [icon]="EyeIcon" size="md" />
          </div>
          <div class="text-sm font-medium text-foreground">Live Preview Ready</div>
          <p class="max-w-xs text-xs text-muted-foreground">
            @if (files().length === 0) {
              Start a Software Factory build to render your generated app live here.
            } @else {
              No browser-previewable HTML, SVG, JS/TS, or Markdown entry was found in the VFS.
            }
          </p>
        </div>
      } @else {
        <div class="flex min-h-0 flex-1 justify-center overflow-auto p-2">
          <iframe
            #previewFrame
            title="Software Factory Live Preview"
            sandbox="allow-scripts allow-forms allow-modals"
            class="h-full rounded-md border border-border bg-white shadow-xs transition-[width] duration-200"
            [style.width]="viewportWidth()"
          ></iframe>
        </div>
      }

      <!-- Collapsible Runtime Console Drawer -->
      @if (showConsole() && preview().mode !== 'empty') {
        <div
          class="flex h-36 shrink-0 flex-col border-t border-border bg-zinc-950 font-mono text-[11px] text-zinc-100"
        >
          <div
            class="flex shrink-0 items-center justify-between border-b border-zinc-800 px-2.5 py-1 text-[10px] text-zinc-400"
          >
            <span>Preview Runtime Console</span>
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              (click)="clearConsole()"
            >
              <lk-icon [icon]="TrashIcon" size="xs" />
              <span>Clear</span>
            </button>
          </div>
          <div class="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            @if (consoleMessages().length === 0) {
              <div class="text-zinc-500">No console messages captured yet.</div>
            }
            @for (item of consoleMessages(); track $index) {
              <div
                class="whitespace-pre-wrap break-words"
                [class]="
                  item.level === 'error'
                    ? 'text-rose-400'
                    : item.level === 'warn'
                      ? 'text-amber-300'
                      : 'text-zinc-200'
                "
              >
                <span class="mr-1.5 uppercase opacity-60">[{{ item.level }}]</span>{{ item.message }}
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
})
export class FactoryLivePreviewComponent {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);

  readonly projectId = input<string>('');
  readonly files = input<readonly FactoryFileRecord[]>([]);
  readonly projectTitle = input<string>('');

  private readonly previewFrame = viewChild<ElementRef<HTMLIFrameElement>>('previewFrame');

  protected readonly AlertIcon = LucideAlertTriangle;
  protected readonly ExternalLinkIcon = LucideExternalLink;
  protected readonly EyeIcon = LucideEye;
  protected readonly ReloadIcon = LucideRotateCw;
  protected readonly TerminalIcon = LucideTerminal;
  protected readonly TrashIcon = LucideTrash2;

  protected readonly viewports = [
    { id: 'desktop' as const, label: 'Desktop width', icon: LucideMonitor },
    { id: 'tablet' as const, label: 'Tablet width (768px)', icon: LucideTablet },
    { id: 'mobile' as const, label: 'Mobile width (375px)', icon: LucideSmartphone },
  ] as const;

  protected readonly selectedEntryPath = signal<string | null>(null);
  protected readonly activeRoute = signal<string>('/');
  protected readonly viewport = signal<FactoryPreviewViewport>('desktop');
  protected readonly showConsole = signal<boolean>(false);
  protected readonly consoleMessages = signal<readonly FactoryPreviewConsoleMessage[]>([]);
  private readonly reloadNonce = signal<number>(0);

  private readonly createdBlobUrls: string[] = [];

  protected readonly preview = computed(() =>
    buildFactoryLivePreview(this.files(), this.selectedEntryPath()),
  );

  protected readonly errorCount = computed(
    () => this.consoleMessages().filter((m) => m.level === 'error').length,
  );

  protected readonly viewportWidth = computed(() => {
    switch (this.viewport()) {
      case 'mobile':
        return '375px';
      case 'tablet':
        return '768px';
      default:
        return '100%';
    }
  });

  constructor() {
    effect(() => {
      // Reset selected entry and route whenever switching projects
      this.projectId();
      this.selectedEntryPath.set(null);
      this.activeRoute.set('/');
    });

    effect(() => {
      const result = this.preview();
      const _nonce = this.reloadNonce();
      const iframe = this.previewFrame()?.nativeElement;
      if (!iframe) return;

      this.consoleMessages.set([]);
      if (result.mode === 'nextjs-app' && result.entryPath) {
        this.activeRoute.set(previewEntryToRouteLabel(result.entryPath));
      }
      iframe.srcdoc = result.mode === 'empty' ? '' : result.srcdoc;
    });

    if (this.isBrowser) {
      const onMessage = (event: MessageEvent): void => {
        const iframeWin = this.previewFrame()?.nativeElement.contentWindow;
        if (!iframeWin || event.source !== iframeWin) return;
        const data = event.data as Partial<FactoryPreviewConsoleMessage> & {
          type?: string;
          pathname?: string;
          search?: string;
        };
        if (!data) return;

        if (data.type === FACTORY_PREVIEW_ROUTE_MESSAGE_TYPE) {
          const nextPath = String(data.pathname || '/');
          const nextSearch = String(data.search || '');
          this.activeRoute.set(`${nextPath}${nextSearch}`);
          return;
        }

        if (data.type !== FACTORY_PREVIEW_MESSAGE_TYPE) return;

        const level =
          data.level === 'error' ||
          data.level === 'warn' ||
          data.level === 'info' ||
          data.level === 'log'
            ? data.level
            : 'log';

        const next: FactoryPreviewConsoleMessage = {
          level,
          message: String(data.message ?? ''),
          timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now(),
        };

        this.consoleMessages.update((prev) => {
          const appended = [...prev, next];
          return appended.length > MAX_PREVIEW_CONSOLE_MESSAGES
            ? appended.slice(appended.length - MAX_PREVIEW_CONSOLE_MESSAGES)
            : appended;
        });

        if (level === 'error') {
          this.showConsole.set(true);
        }
      };

      window.addEventListener('message', onMessage);
      this.destroyRef.onDestroy(() => {
        window.removeEventListener('message', onMessage);
        for (const url of this.createdBlobUrls) {
          URL.revokeObjectURL(url);
        }
      });
    }
  }

  protected selectEntry(path: string): void {
    this.selectedEntryPath.set(path || null);
  }

  protected routeLabel(entryPath: string): string {
    return previewEntryToRouteLabel(entryPath);
  }

  protected reloadPreview(): void {
    this.reloadNonce.update((n) => n + 1);
  }

  protected clearConsole(): void {
    this.consoleMessages.set([]);
  }

  protected openInNewTab(): void {
    if (!this.isBrowser) return;
    const html = this.preview().srcdoc;
    if (!html) return;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    this.createdBlobUrls.push(url);
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  protected modeLabel(mode: FactoryPreviewMode): string {
    switch (mode) {
      case 'nextjs-app':
        return 'Next.js 16 App';
      case 'html-app':
        return 'Web App';
      case 'svg':
        return 'SVG';
      case 'markdown':
        return 'Markdown';
      case 'module-sandbox':
        return 'ES Module';
      default:
        return '';
    }
  }
}
