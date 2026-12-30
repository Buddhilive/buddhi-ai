import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common';
import { Component, computed, input, output, signal } from '@angular/core';
import {
  LucideAlertCircle,
  LucideBookOpen,
  LucideBrain,
  LucideChevronDown,
  LucideChevronRight,
  LucideClock,
  LucideGitBranch,
  LucideLoader2,
  LucideRefreshCw,
  LucideSparkles,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import type {
  ClassroomCitation,
  ClassroomCrossSessionLink,
  ClassroomLearnerProfile,
  EffectiveMasterySnapshot,
  TraceForestNodeRecord,
  ZpdBand,
} from '../../../services/classroom/classroom.types';

type DrawerSubTab = 'mastery' | 'profile' | 'trace';

interface TraceTreeGroup {
  readonly node: TraceForestNodeRecord;
  readonly children: readonly TraceForestNodeRecord[];
}

@Component({
  selector: 'app-classroom-mastery-drawer',
  imports: [DatePipe, DecimalPipe, PercentPipe, LkBadge, LkButton, LkIcon],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-card text-card-foreground',
  },
  template: `
    <!-- 3 Compact Sub-Tabs -->
    <div
      class="flex shrink-0 items-center gap-1 border-b border-border bg-muted/30 px-2 py-1.5"
      role="tablist"
      aria-label="Mastery and trace views"
    >
      <button
        type="button"
        role="tab"
        [attr.aria-selected]="activeSubTab() === 'mastery'"
        class="flex flex-1 items-center justify-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors"
        [class]="activeSubTab() === 'mastery'
          ? 'bg-background text-foreground shadow-sm'
          : 'text-muted-foreground hover:text-foreground'"
        (click)="activeSubTab.set('mastery')"
      >
        <lk-icon [icon]="BrainIcon" size="xs" />
        Mastery
      </button>
      <button
        type="button"
        role="tab"
        [attr.aria-selected]="activeSubTab() === 'profile'"
        class="flex flex-1 items-center justify-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors"
        [class]="activeSubTab() === 'profile'
          ? 'bg-background text-foreground shadow-sm'
          : 'text-muted-foreground hover:text-foreground'"
        (click)="activeSubTab.set('profile')"
      >
        <lk-icon [icon]="SparklesIcon" size="xs" />
        Profile
      </button>
      <button
        type="button"
        role="tab"
        [attr.aria-selected]="activeSubTab() === 'trace'"
        class="flex flex-1 items-center justify-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors"
        [class]="activeSubTab() === 'trace'
          ? 'bg-background text-foreground shadow-sm'
          : 'text-muted-foreground hover:text-foreground'"
        (click)="activeSubTab.set('trace')"
      >
        <lk-icon [icon]="TreeIcon" size="xs" />
        Trace
      </button>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-3">
      @switch (activeSubTab()) {
        @case ('mastery') {
          <div class="space-y-3">
            @if (snapshots().length === 0) {
              <p class="py-6 text-center text-xs text-muted-foreground">
                No concept mastery records yet.
              </p>
            } @else {
              @for (s of snapshots(); track s.conceptId) {
                <div
                  class="rounded-md border p-2.5 transition-colors"
                  [class]="s.conceptId === activeConceptId()
                    ? 'border-primary/50 bg-primary/5'
                    : 'border-border bg-background/50'"
                >
                  <div class="flex items-start justify-between gap-2">
                    <span class="text-xs font-semibold leading-snug">{{ s.conceptLabel }}</span>
                    <span
                      lkBadge
                      variant="outline"
                      class="shrink-0 px-1.5 py-0 text-[10px] uppercase"
                      [class]="zpdBadgeClass(s.zpdBand)"
                    >
                      {{ s.zpdBand }}
                    </span>
                  </div>

                  <!-- Effective (decayed) vs raw mastery bar -->
                  <div class="mt-2">
                    <div class="mb-1 flex items-center justify-between text-[10px] text-muted-foreground">
                      <span>Effective {{ s.effectiveMastery | percent:'1.0-0' }}</span>
                      @if (s.rawMastery !== s.effectiveMastery) {
                        <span>Stored {{ s.rawMastery | percent:'1.0-0' }}</span>
                      } @else {
                        <span>{{ s.attempts }} {{ s.attempts === 1 ? 'attempt' : 'attempts' }}</span>
                      }
                    </div>
                    <div class="relative h-2 w-full overflow-hidden rounded-full bg-muted">
                      @if (s.rawMastery > s.effectiveMastery) {
                        <div
                          class="absolute inset-y-0 left-0 rounded-full bg-muted-foreground/25"
                          [style.width.%]="s.rawMastery * 100"
                        ></div>
                      }
                      <div
                        class="absolute inset-y-0 left-0 rounded-full transition-all"
                        [class]="masteryBarClass(s.zpdBand)"
                        [style.width.%]="s.effectiveMastery * 100"
                      ></div>
                    </div>
                  </div>

                  <div class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
                    <span class="inline-flex items-center gap-1">
                      <lk-icon [icon]="ClockIcon" size="xs" />
                      S={{ s.stability | number:'1.1-1' }}d
                    </span>
                    <span>R={{ s.retention | percent:'1.0-0' }}</span>
                    @if (s.isDue) {
                      <span
                        lkBadge
                        variant="outline"
                        class="border-amber-500/50 px-1.5 py-0 text-[9px] text-amber-600 dark:text-amber-400"
                      >
                        Due for review
                      </span>
                    } @else if (s.nextReviewAt) {
                      <span>Next: {{ s.nextReviewAt | date:'MMM d' }}</span>
                    }
                  </div>

                  @if (s.misconceptions.length > 0) {
                    <div class="mt-2 space-y-1 border-t border-border/60 pt-1.5">
                      @for (m of s.misconceptions; track m) {
                        <div class="flex items-start gap-1 text-[10px] text-amber-700 dark:text-amber-400">
                          <lk-icon [icon]="AlertIcon" size="xs" class="mt-0.5 shrink-0" />
                          <span>{{ m }}</span>
                        </div>
                      }
                    </div>
                  }
                </div>
              }
            }
          </div>
        }

        @case ('profile') {
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 p-2.5">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="text-xs font-semibold">Learner Profile</span>
                  <span lkBadge variant="secondary" class="px-1.5 py-0 text-[9px] uppercase">
                    {{ profile().source }}
                  </span>
                </div>
                <p class="mt-0.5 truncate text-[10px] text-muted-foreground">
                  @if (profile().lastAnalyzedAt; as ts) {
                    Updated {{ ts | date:'shortTime' }} · {{ profile().analyzedTurnCount }} learner turns
                  } @else {
                    Auto-updates on stage change or every 4 turns
                  }
                </p>
              </div>
              <button
                type="button"
                lkButton
                size="sm"
                variant="outline"
                class="h-7 shrink-0 gap-1 px-2 text-[11px]"
                [disabled]="isReflecting() || traces().length === 0"
                (click)="analyzeNow.emit()"
              >
                <lk-icon
                  [icon]="isReflecting() ? SpinnerIcon : RefreshIcon"
                  size="xs"
                  [class.animate-spin]="isReflecting()"
                />
                Analyze
              </button>
            </div>

            @if (reflectionNotice(); as notice) {
              <p class="text-[10px] text-muted-foreground">{{ notice }}</p>
            }

            <section class="space-y-1.5">
              <h3 class="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                Strengths (D_s)
              </h3>
              @if (profile().strengths.length === 0) {
                <p class="text-xs text-muted-foreground">None captured yet.</p>
              } @else {
                <ul class="space-y-1">
                  @for (item of profile().strengths; track item) {
                    <li class="rounded border border-emerald-500/20 bg-emerald-500/5 px-2 py-1 text-[11px]">
                      {{ item }}
                    </li>
                  }
                </ul>
              }
            </section>

            <section class="space-y-1.5">
              <h3 class="text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                Weaknesses (D_w)
              </h3>
              @if (profile().weaknesses.length === 0) {
                <p class="text-xs text-muted-foreground">None flagged yet.</p>
              } @else {
                <ul class="space-y-1">
                  @for (item of profile().weaknesses; track item) {
                    <li class="rounded border border-amber-500/20 bg-amber-500/5 px-2 py-1 text-[11px]">
                      {{ item }}
                    </li>
                  }
                </ul>
              }
            </section>

            @if (profile().misconceptions.length > 0) {
              <section class="space-y-1.5">
                <h3 class="text-[10px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-400">
                  Detected Misconceptions
                </h3>
                <ul class="space-y-1">
                  @for (item of profile().misconceptions; track item) {
                    <li class="rounded border border-rose-500/20 bg-rose-500/5 px-2 py-1 text-[11px]">
                      {{ item }}
                    </li>
                  }
                </ul>
              </section>
            }

            <section class="space-y-1.5 border-t border-border/60 pt-2.5">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-[10px] font-semibold uppercase tracking-wide text-primary">
                  Cross-Session Links (A-MEM)
                </h3>
                <button
                  type="button"
                  lkButton
                  variant="ghost"
                  size="sm"
                  class="h-6 gap-1 px-1.5 text-[10px]"
                  [disabled]="isLinkingAmem()"
                  (click)="refreshLinks.emit()"
                >
                  <lk-icon
                    [icon]="isLinkingAmem() ? SpinnerIcon : RefreshIcon"
                    size="xs"
                    [class.animate-spin]="isLinkingAmem()"
                  />
                  Refresh Links
                </button>
              </div>
              @if (crossSessionLinks().length === 0) {
                <p class="text-[11px] text-muted-foreground">
                  No related prior sessions linked yet.
                </p>
              } @else {
                <ul class="space-y-1.5">
                  @for (link of crossSessionLinks(); track link.id) {
                    <li class="rounded border border-border bg-muted/20 p-2 text-[11px]">
                      <div class="flex items-center justify-between gap-1.5">
                        <span class="truncate font-medium">{{ link.targetLabel }}</span>
                        <span lkBadge variant="outline" class="shrink-0 px-1 py-0 text-[9px]">
                          {{ link.relation }}
                        </span>
                      </div>
                      <p class="mt-0.5 text-[10px] text-muted-foreground">
                        {{ link.targetSessionTitle }} · {{ link.source }}
                      </p>
                      <p class="mt-1 line-clamp-2 text-[10px] text-muted-foreground">
                        {{ link.snippet }}
                      </p>
                    </li>
                  }
                </ul>
              }
            </section>
          </div>
        }

        @case ('trace') {
          <div class="space-y-2">
            @if (l1Node(); as root) {
              <div class="rounded-md border border-border bg-muted/20 p-2">
                <div class="flex items-center gap-1.5">
                  <span lkBadge variant="secondary" class="px-1 py-0 text-[9px]">L1</span>
                  <span class="truncate text-[11px] font-semibold">Session Root</span>
                </div>
                <p class="mt-1 line-clamp-2 text-[10px] text-muted-foreground">{{ root.content }}</p>
              </div>
            }

            @for (group of l2Groups(); track group.node.id) {
              <div class="rounded-md border border-border bg-background/60">
                <button
                  type="button"
                  class="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[11px] font-medium hover:bg-muted/40"
                  (click)="toggleL2(group.node.id)"
                >
                  <lk-icon
                    [icon]="isExpanded(group.node.id) ? ChevronDownIcon : ChevronRightIcon"
                    size="xs"
                    class="shrink-0 text-muted-foreground"
                  />
                  <span lkBadge variant="outline" class="px-1 py-0 text-[9px]">L2</span>
                  <span class="min-w-0 flex-1 truncate">{{ group.node.content }}</span>
                  <span class="text-[10px] text-muted-foreground">{{ group.children.length }}</span>
                </button>

                @if (isExpanded(group.node.id)) {
                  <div class="space-y-1 border-t border-border/60 p-1.5">
                    @for (turn of group.children; track turn.id) {
                      <button
                        type="button"
                        class="w-full rounded px-2 py-1 text-left transition-colors hover:bg-muted/60"
                        [class.bg-muted]="selectedTraceId() === turn.id"
                        (click)="selectedTraceId.set(selectedTraceId() === turn.id ? null : turn.id)"
                      >
                        <div class="flex items-center justify-between gap-1 text-[10px]">
                          <span class="font-semibold capitalize">{{ formatRole(turn.role) }}</span>
                          <span class="text-muted-foreground">{{ turn.createdAt | date:'shortTime' }}</span>
                        </div>
                        <p class="mt-0.5 line-clamp-2 text-[10px] text-muted-foreground">
                          {{ turn.content }}
                        </p>
                      </button>

                      @if (selectedTraceId() === turn.id) {
                        <div class="mx-1 mb-1 rounded border border-border/70 bg-muted/30 p-2 text-[10px]">
                          <div class="mb-1 flex flex-wrap gap-1.5 text-muted-foreground">
                            @if (readStage(turn); as st) {
                              <span lkBadge variant="outline" class="px-1 py-0 text-[9px] uppercase">{{ st }}</span>
                            }
                            @if (readReason(turn); as rsn) {
                              <span lkBadge variant="secondary" class="px-1 py-0 text-[9px]">{{ rsn }}</span>
                            }
                          </div>
                          <p class="whitespace-pre-wrap text-[11px] leading-snug text-foreground">
                            {{ turn.content }}
                          </p>
                          @if (readCitations(turn).length > 0) {
                            <div class="mt-1.5 space-y-1 border-t border-border/60 pt-1.5">
                              @for (c of readCitations(turn); track c.chunkId) {
                                <div class="flex items-start gap-1 text-[10px] text-muted-foreground">
                                  <lk-icon [icon]="BookIcon" size="xs" class="mt-0.5 shrink-0" />
                                  <span>
                                    [{{ c.index }}] {{ c.documentTitle }} (p.{{ c.pageNumber }})
                                  </span>
                                </div>
                              }
                            </div>
                          }
                        </div>
                      }
                    }
                  </div>
                }
              </div>
            }
          </div>
        }
      }
    </div>
  `,
})
export class ClassroomMasteryDrawerComponent {
  readonly snapshots = input.required<readonly EffectiveMasterySnapshot[]>();
  readonly activeConceptId = input<string | null>(null);
  readonly profile = input.required<ClassroomLearnerProfile>();
  readonly traces = input.required<readonly TraceForestNodeRecord[]>();
  readonly isReflecting = input<boolean>(false);
  readonly reflectionNotice = input<string | null>(null);
  readonly crossSessionLinks = input<readonly ClassroomCrossSessionLink[]>([]);
  readonly isLinkingAmem = input<boolean>(false);
  readonly analyzeNow = output<void>();
  readonly refreshLinks = output<void>();

  readonly BrainIcon = LucideBrain;
  readonly SparklesIcon = LucideSparkles;
  readonly TreeIcon = LucideGitBranch;
  readonly ClockIcon = LucideClock;
  readonly AlertIcon = LucideAlertCircle;
  readonly RefreshIcon = LucideRefreshCw;
  readonly SpinnerIcon = LucideLoader2;
  readonly ChevronDownIcon = LucideChevronDown;
  readonly ChevronRightIcon = LucideChevronRight;
  readonly BookIcon = LucideBookOpen;

  readonly activeSubTab = signal<DrawerSubTab>('mastery');
  readonly selectedTraceId = signal<string | null>(null);
  private readonly collapsedL2Ids = signal<ReadonlySet<string>>(new Set());

  readonly l1Node = computed<TraceForestNodeRecord | null>(
    () => this.traces().find((t) => t.level === 1) ?? null,
  );

  readonly l2Groups = computed<readonly TraceTreeGroup[]>(() => {
    const all = this.traces();
    const l2Nodes = all.filter((t) => t.level === 2);
    const l3Nodes = all.filter((t) => t.level === 3);
    return l2Nodes.map((node) => ({
      node,
      children: l3Nodes.filter((c) => c.parentId === node.id),
    }));
  });

  isExpanded(id: string): boolean {
    return !this.collapsedL2Ids().has(id);
  }

  toggleL2(id: string): void {
    this.collapsedL2Ids.update((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  zpdBadgeClass(band: ZpdBand): string {
    if (band === 'high') return 'border-emerald-500/40 text-emerald-700 dark:text-emerald-400';
    if (band === 'mid') return 'border-blue-500/40 text-blue-700 dark:text-blue-400';
    return 'border-amber-500/40 text-amber-700 dark:text-amber-400';
  }

  masteryBarClass(band: ZpdBand): string {
    if (band === 'high') return 'bg-emerald-500';
    if (band === 'mid') return 'bg-blue-500';
    return 'bg-amber-500';
  }

  formatRole(role: string): string {
    if (role === 'peer_inquisitive') return 'Alex';
    if (role === 'peer_misconception') return 'Sam';
    if (role === 'learner') return 'You';
    return role;
  }

  readStage(node: TraceForestNodeRecord): string | null {
    return typeof node.metadata['stage'] === 'string' ? node.metadata['stage'] : null;
  }

  readReason(node: TraceForestNodeRecord): string | null {
    return typeof node.metadata['turnReason'] === 'string' ? node.metadata['turnReason'] : null;
  }

  readCitations(node: TraceForestNodeRecord): readonly ClassroomCitation[] {
    const raw = node.metadata['citations'];
    return Array.isArray(raw) ? (raw as ClassroomCitation[]) : [];
  }
}
