import { Component, computed, input, signal } from '@angular/core';
import { LucideHistory, LucideX } from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkIcon } from '../../../components/ui/icon/icon';
import type {
  ClassroomDialogEntry,
  ClassroomSpeakerRole,
} from '../../../services/classroom/classroom.types';
import { LEARNER_PORTRAIT_INDEX } from './classroom-pixel-art';

@Component({
  selector: 'app-classroom-dialog-box',
  imports: [LkBadge, LkIcon],
  host: {
    class: 'relative block w-full',
  },
  template: `
    <div class="relative border-t border-border bg-muted/40 px-3 py-2.5 dark:bg-slate-950/90">
      @if (historyOpen()) {
        <div
          class="absolute right-3 bottom-full left-3 z-30 mb-1.5 max-h-56 overflow-y-auto rounded-lg border-2 border-[#1e1b24] bg-[#fcfcf8] p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900"
          role="log"
          aria-label="Classroom dialog transcript"
        >
          <div class="mb-2 flex items-center justify-between border-b border-border/60 pb-1.5">
            <span class="text-xs font-bold tracking-wide uppercase text-foreground">
              Classroom Dialog Log ({{ entries().length }})
            </span>
            <button
              type="button"
              class="rounded p-0.5 text-muted-foreground hover:bg-muted"
              (click)="historyOpen.set(false)"
              aria-label="Close dialog log"
            >
              <lk-icon [icon]="CloseIcon" size="xs" />
            </button>
          </div>
          @if (entries().length === 0) {
            <p class="py-2 text-center text-xs text-muted-foreground">No turns yet.</p>
          } @else {
            <div class="flex flex-col gap-2">
              @for (item of entries(); track item.id) {
                <div class="text-xs leading-relaxed">
                  <span class="font-semibold" [style.color]="speakerAccent(item.speaker)">
                    {{ item.speakerLabel }}:
                  </span>
                  <span class="ml-1 whitespace-pre-wrap text-foreground">{{ item.text }}</span>
                </div>
              }
            </div>
          }
        </div>
      }

      <div
        class="rounded-lg border-2 border-[#1e1b24] p-[3px] shadow-sm dark:border-slate-950"
        [style.backgroundColor]="speakerAccent(activeEntry()?.speaker ?? activeSpeaker())"
      >
        <div class="flex items-start gap-3 rounded-[5px] border border-[#1e1b24]/40 bg-[#fcfcf8] px-3 py-2.5 dark:bg-slate-900">
          <!-- Speaker Portrait -->
          <div
            class="h-12 w-12 shrink-0 overflow-hidden rounded border-2 border-[#1e1b24] bg-muted"
            style="image-rendering: pixelated;"
          >
            <img
              src="/assets/classroom/portraits-sheet.png"
              alt=""
              class="h-12 w-[192px] max-w-none"
              [style.transform]="'translateX(-' + portraitIndex() * 48 + 'px)'"
            />
          </div>

          <div class="min-w-0 flex-1">
            <div class="mb-1 flex items-center justify-between gap-2">
              <span
                class="text-xs font-bold tracking-wide uppercase"
                [style.color]="speakerAccent(isGenerating() ? activeSpeaker() : (activeEntry()?.speaker ?? 'teacher'))"
              >
                {{ isGenerating() ? thinkingLabel() : (activeEntry()?.speakerLabel ?? 'Teacher') }}
              </span>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted"
                (click)="historyOpen.set(!historyOpen())"
              >
                <lk-icon [icon]="HistoryIcon" size="xs" />
                <span>Log ({{ entries().length }})</span>
              </button>
            </div>

            <p class="whitespace-pre-wrap text-xs leading-relaxed text-slate-900 dark:text-slate-100">
              {{ activeEntry()?.text ?? 'Ask a question below to begin discussing this slide.' }}
            </p>

            @if ((activeEntry()?.citations?.length ?? 0) > 0) {
              <div class="mt-2 flex flex-wrap gap-1">
                @for (cit of activeEntry()!.citations; track cit.chunkId) {
                  <span
                    lkBadge
                    variant="outline"
                    class="text-[10px]"
                    [title]="cit.headingPath + ': ' + cit.excerpt"
                  >
                    [{{ cit.index }}] {{ cit.documentTitle }} · p.{{ cit.pageNumber }}
                  </span>
                }
              </div>
            }
          </div>
        </div>
      </div>
    </div>
  `,
})
export class ClassroomDialogBoxComponent {
  readonly entries = input<readonly ClassroomDialogEntry[]>([]);
  readonly isGenerating = input<boolean>(false);
  readonly activeSpeaker = input<ClassroomSpeakerRole>('teacher');

  readonly HistoryIcon = LucideHistory;
  readonly CloseIcon = LucideX;
  readonly historyOpen = signal(false);

  readonly thinkingLabel = computed(() => {
    const sp = this.activeSpeaker();
    if (sp === 'peer_inquisitive') return 'Alex is thinking…';
    if (sp === 'peer_misconception') return 'Sam is thinking…';
    return 'Teacher is thinking…';
  });

  readonly activeEntry = computed<ClassroomDialogEntry | null>(() => {
    const list = this.entries();
    return list.length > 0 ? list[list.length - 1] : null;
  });

  readonly portraitIndex = computed(() => {
    const speaker = this.activeEntry()?.speaker ?? 'teacher';
    if (speaker === 'teacher') return 0;
    if (speaker === 'peer_inquisitive') return 1;
    if (speaker === 'peer_misconception') return 2;
    return LEARNER_PORTRAIT_INDEX;
  });

  speakerAccent(role: ClassroomSpeakerRole): string {
    switch (role) {
      case 'teacher':
        return '#0f766e';
      case 'peer_inquisitive':
        return '#2563eb';
      case 'peer_misconception':
        return '#d97706';
      case 'learner':
        return '#7c3aed';
      default:
        return '#475569';
    }
  }
}
