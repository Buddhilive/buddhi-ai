import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { LucideHistory, LucideVolume2, LucideVolumeX } from '@lucide/angular';
import { LkIcon } from '../../../components/ui/icon/icon';
import {
  FACTORY_ROLE_LABELS,
  type FactoryRole,
} from '../../../services/software-factory/factory.types';
import { FACTORY_AGENT_APPEARANCES, USER_PORTRAIT_INDEX } from './factory-pixel-art';
import { FactorySfxService } from './factory-sfx.service';

export type FactoryDialogSpeaker = FactoryRole | 'customer' | 'system';

export interface FactoryDialogEntry {
  readonly id: string;
  readonly speaker: FactoryDialogSpeaker;
  readonly speakerLabel: string;
  readonly text: string;
  readonly kind: 'status' | 'chat' | 'handoff' | 'inspect';
  readonly timestamp: number;
}

const ROLE_ORDER: readonly FactoryRole[] = [
  'business_analyst',
  'product_manager',
  'architect',
  'engineer',
  'qa_engineer',
];

@Component({
  selector: 'app-factory-dialog-box',
  imports: [LkIcon],
  host: {
    class: 'relative block w-full select-none',
  },
  template: `
    <div class="relative flex flex-col gap-1.5 border-t border-border bg-muted/40 px-2.5 pt-2 pb-2 dark:bg-slate-950/80">
      <!-- Optional Compact RPG History Drawer -->
      @if (historyOpen()) {
        <div
          class="absolute right-2.5 bottom-full left-2.5 z-30 mb-1.5 max-h-44 overflow-y-auto rounded-lg border-2 border-[#1b1520] bg-[#fcfcf8] p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900"
          role="log"
          aria-label="Software Factory dialog history"
        >
          <div class="mb-1 flex items-center justify-between border-b border-border/60 pb-1">
            <span
              class="text-[11px] font-bold tracking-wide text-slate-600 uppercase dark:text-slate-300"
              style="font-family: 'Pixelify Sans', var(--font-mono);"
            >
              Studio Dialog Log
            </span>
            <button
              type="button"
              class="rounded px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:bg-muted"
              (click)="historyOpen.set(false)"
            >
              Close
            </button>
          </div>
          @if (history().length === 0) {
            <p class="py-2 text-center text-xs text-muted-foreground">No studio messages yet.</p>
          } @else {
            <div class="flex flex-col gap-1">
              @for (item of history(); track item.id) {
                <div class="flex items-start gap-1.5 text-xs leading-snug">
                  <span
                    class="shrink-0 font-bold"
                    [style.color]="speakerAccent(item.speaker)"
                    style="font-family: 'Pixelify Sans', var(--font-mono);"
                  >
                    {{ item.speakerLabel }}:
                  </span>
                  <span class="text-slate-800 dark:text-slate-200">{{ item.text }}</span>
                </div>
              }
            </div>
          }
        </div>
      }

      <!-- Pokemon Ruby Double-Bordered Dialog Frame -->
      <div
        role="button"
        tabindex="0"
        aria-live="polite"
        aria-label="Software Factory RPG dialog box. Click or press Space to advance."
        class="group relative cursor-pointer rounded-lg border-2 border-[#1b1520] bg-[#60a5fa] p-[3px] shadow-sm transition-colors dark:border-slate-950 dark:bg-sky-700"
        (click)="onBoxActivate()"
        (keydown.space)="$event.preventDefault(); onBoxActivate()"
        (keydown.enter)="$event.preventDefault(); onBoxActivate()"
      >
        <div
          class="flex min-h-[68px] items-center gap-2.5 rounded-[5px] border-2 border-[#93c5fd] bg-[#fcfcf8] px-2.5 py-1.5 dark:border-sky-400/50 dark:bg-slate-900"
        >
          <!-- 48x48 Crisp Pixel Speaker Portrait -->
          @if (portraitIndex() !== null) {
            <div
              class="size-12 shrink-0 overflow-hidden rounded border-2 border-[#1b1520] bg-slate-200 dark:border-slate-600 dark:bg-slate-800"
              style="
                background-image: url('/assets/factory/portraits-sheet.png');
                background-repeat: no-repeat;
                background-size: 288px 48px;
                image-rendering: pixelated;
              "
              [style.background-position-x.px]="-(portraitIndex()! * 48)"
            ></div>
          } @else {
            <div
              class="flex size-12 shrink-0 items-center justify-center rounded border-2 border-[#1b1520] bg-sky-100 text-xs font-bold text-sky-900 dark:border-slate-600 dark:bg-sky-950 dark:text-sky-200"
              style="font-family: 'Pixelify Sans', var(--font-mono);"
            >
              LAB
            </div>
          }

          <!-- Speaker Nameplate + 2-Line Typewriter Text -->
          <div class="flex min-w-0 flex-1 flex-col justify-center">
            <div class="mb-0.5 flex items-center justify-between gap-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <span
                  class="inline-flex items-center rounded px-1.5 py-0.2 text-[11px] font-bold tracking-wide text-white uppercase shadow-xs"
                  [style.background-color]="speakerAccent(currentEntry().speaker)"
                  style="font-family: 'Pixelify Sans', var(--font-mono);"
                >
                  {{ currentEntry().speakerLabel }}
                </span>
                @if (queuedCount() > 0) {
                  <span
                    class="rounded bg-sky-100 px-1 text-[10px] font-semibold text-sky-800 dark:bg-sky-900/60 dark:text-sky-200"
                  >
                    +{{ queuedCount() }}
                  </span>
                }
              </div>

              <!-- History & Sound Controls -->
              <div class="flex shrink-0 items-center gap-1" (click)="$event.stopPropagation()">
                <button
                  type="button"
                  class="inline-flex size-6 items-center justify-center rounded text-slate-500 transition-colors hover:bg-slate-200/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  [class.bg-sky-100]="historyOpen()"
                  [class.text-sky-700]="historyOpen()"
                  title="Toggle dialog history"
                  aria-label="Toggle dialog history"
                  (click)="historyOpen.set(!historyOpen())"
                >
                  <lk-icon [icon]="HistoryIcon" size="xs" />
                </button>
                <button
                  type="button"
                  class="inline-flex size-6 items-center justify-center rounded text-slate-500 transition-colors hover:bg-slate-200/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  [class.text-emerald-600]="sfx.enabled()"
                  [title]="sfx.enabled() ? 'Mute GBA sound effects' : 'Enable GBA sound effects'"
                  [attr.aria-label]="sfx.enabled() ? 'Mute sound effects' : 'Enable sound effects'"
                  (click)="sfx.toggle()"
                >
                  <lk-icon [icon]="sfx.enabled() ? VolumeOnIcon : VolumeOffIcon" size="xs" />
                </button>
              </div>
            </div>

            <!-- 2-line GBA dialog text -->
            <p
              class="line-clamp-2 min-h-[2.4em] pr-4 text-[15px] leading-[1.2] font-medium text-[#1b1520] dark:text-slate-100"
              style="font-family: 'Pixelify Sans', var(--font-mono);"
            >
              {{ visibleText() }}
              @if (isLineComplete()) {
                <span
                  class="ml-1 inline-block animate-bounce text-[11px] text-rose-500"
                  aria-hidden="true"
                >
                  ▼
                </span>
              }
            </p>
          </div>
        </div>
      </div>

      <!-- Compact Clickable Agent Chips -->
      <div
        class="flex flex-wrap items-center justify-center gap-1.5"
        role="group"
        aria-label="Factory team status"
      >
        @for (role of roleOrder; track role) {
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-all"
            [attr.data-active]="activeRole() === role ? 'true' : 'false'"
            [class]="
              activeRole() === role
                ? 'border-primary bg-primary text-primary-foreground shadow-xs ring-2 ring-primary/25'
                : selectedRole() === role
                  ? 'border-foreground/30 bg-background text-foreground'
                  : 'border-border/60 bg-background/70 text-muted-foreground hover:bg-background hover:text-foreground'
            "
            (click)="agentClicked.emit(role)"
          >
            <span
              class="inline-block size-2 shrink-0 rounded-full"
              [class.animate-pulse]="activeRole() === role"
              [style.background-color]="appearances[role].accentHex"
            ></span>
            <span>{{ roleLabels[role] }}</span>
            @if (activeRole() === role) {
              <span class="text-[9px]">●</span>
            }
          </button>
        }
      </div>
    </div>
  `,
})
export class FactoryDialogBoxComponent {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  protected readonly sfx = inject(FactorySfxService);

  readonly latestEntry = input<FactoryDialogEntry | null>(null);
  readonly activeRole = input<FactoryRole | null>(null);
  readonly selectedRole = input<FactoryRole>('business_analyst');

  readonly agentClicked = output<FactoryRole>();

  protected readonly roleOrder = ROLE_ORDER;
  protected readonly roleLabels = FACTORY_ROLE_LABELS;
  protected readonly appearances = FACTORY_AGENT_APPEARANCES;

  protected readonly HistoryIcon = LucideHistory;
  protected readonly VolumeOnIcon = LucideVolume2;
  protected readonly VolumeOffIcon = LucideVolumeX;

  protected readonly historyOpen = signal<boolean>(false);
  protected readonly history = signal<readonly FactoryDialogEntry[]>([]);

  private readonly defaultEntry: FactoryDialogEntry = {
    id: 'welcome',
    speaker: 'system',
    speakerLabel: 'STUDIO',
    text: 'Welcome to the Software Factory! Click any agent or workstation to inspect, or chat with BA & PM.',
    kind: 'status',
    timestamp: 0,
  };

  private readonly queue = signal<readonly FactoryDialogEntry[]>([]);
  protected readonly currentEntry = signal<FactoryDialogEntry>(this.defaultEntry);
  private readonly revealCount = signal<number>(this.defaultEntry.text.length);

  protected readonly queuedCount = computed(() => this.queue().length);
  protected readonly visibleText = computed(() =>
    this.currentEntry().text.slice(0, this.revealCount()),
  );
  protected readonly isLineComplete = computed(
    () => this.revealCount() >= this.currentEntry().text.length,
  );

  protected readonly portraitIndex = computed<number | null>(() => {
    const sp = this.currentEntry().speaker;
    if (sp === 'system') return null;
    if (sp === 'customer') return USER_PORTRAIT_INDEX;
    return FACTORY_AGENT_APPEARANCES[sp].portraitIndex;
  });

  private typingTimer: ReturnType<typeof setInterval> | null = null;
  private autoAdvanceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEnqueuedId: string | null = null;

  constructor() {
    effect(() => {
      const incoming = this.latestEntry();
      if (!incoming || incoming.id === this.lastEnqueuedId) return;
      this.lastEnqueuedId = incoming.id;
      this.enqueueEntry(incoming);
    });

    this.destroyRef.onDestroy(() => {
      this.clearTimers();
    });
  }

  protected speakerAccent(speaker: FactoryDialogSpeaker): string {
    if (speaker === 'customer') return '#10b981';
    if (speaker === 'system') return '#0284c7';
    return FACTORY_AGENT_APPEARANCES[speaker].accentHex;
  }

  protected onBoxActivate(): void {
    const fullLen = this.currentEntry().text.length;
    if (this.revealCount() < fullLen) {
      // Finish typing current line immediately
      this.stopTyping();
      this.revealCount.set(fullLen);
      this.scheduleAutoAdvance();
      return;
    }
    if (this.queue().length > 0) {
      this.sfx.playConfirm();
      this.advanceNext();
    }
  }

  private enqueueEntry(entry: FactoryDialogEntry): void {
    // Append to history (keep latest 30)
    this.history.update((prev) => [entry, ...prev].slice(0, 30));

    // User inspect clicks jump immediately to the front for snappy feedback
    if (entry.kind === 'inspect') {
      this.startEntry(entry);
      return;
    }

    // If current line is already finished and queue is empty, play immediately
    if (this.isLineComplete() && this.queue().length === 0) {
      this.startEntry(entry);
      return;
    }

    // Otherwise queue (cap queue at 6 so status updates never fall far behind)
    this.queue.update((q) => {
      const trimmed = q.length >= 6 ? q.slice(q.length - 5) : q;
      return [...trimmed, entry];
    });
  }

  private advanceNext(): void {
    this.clearTimers();
    const q = this.queue();
    if (q.length === 0) return;
    const [next, ...rest] = q;
    this.queue.set(rest);
    this.startEntry(next);
  }

  private startEntry(entry: FactoryDialogEntry): void {
    this.clearTimers();
    this.currentEntry.set(entry);

    if (!this.isBrowser) {
      this.revealCount.set(entry.text.length);
      return;
    }

    this.revealCount.set(0);
    const total = entry.text.length;
    this.typingTimer = setInterval(() => {
      const next = this.revealCount() + 2;
      if (next >= total) {
        this.revealCount.set(total);
        this.stopTyping();
        this.scheduleAutoAdvance();
      } else {
        this.revealCount.set(next);
        this.sfx.playTextBlip();
      }
    }, 24);
  }

  private scheduleAutoAdvance(): void {
    if (!this.isBrowser) return;
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    if (this.queue().length === 0) return;
    this.autoAdvanceTimer = setTimeout(() => {
      this.advanceNext();
    }, 2800);
  }

  private stopTyping(): void {
    if (this.typingTimer) {
      clearInterval(this.typingTimer);
      this.typingTimer = null;
    }
  }

  private clearTimers(): void {
    this.stopTyping();
    if (this.autoAdvanceTimer) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
  }
}
