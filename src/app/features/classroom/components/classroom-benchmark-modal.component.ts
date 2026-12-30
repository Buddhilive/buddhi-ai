import { Component, inject, output, signal } from '@angular/core';
import {
  LucideActivity,
  LucideCheckCircle2,
  LucideLoader2,
  LucidePlay,
  LucideX,
  LucideXCircle,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import { ModelEngineCoordinatorService } from '../../../services/ai-engines/model-engine-coordinator.service';
import { ClassroomBenchmarkService } from '../../../services/classroom/classroom-benchmark.service';
import type { ClassroomBenchmarkReport } from '../../../services/classroom/classroom.types';

@Component({
  selector: 'app-classroom-benchmark-modal',
  imports: [LkBadge, LkButton, LkIcon],
  template: `
    <div
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Classroom Local Benchmark Suite"
      (click)="closed.emit()"
    >
      <div
        class="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-2xl"
        (click)="$event.stopPropagation()"
      >
        <div class="flex items-center justify-between border-b border-border px-4 py-3">
          <div class="flex items-center gap-2">
            <lk-icon [icon]="ActivityIcon" size="sm" class="text-primary" />
            <h2 class="text-sm font-semibold">Classroom Benchmark Suite</h2>
            @if (isSlmReady()) {
              <span lkBadge variant="secondary" class="text-[10px]">SLM Ready</span>
            } @else {
              <span lkBadge variant="outline" class="text-[10px]">Offline / Heuristic</span>
            }
          </div>
          <button type="button" lkButton variant="ghost" size="sm" (click)="closed.emit()">
            <lk-icon [icon]="CloseIcon" size="xs" />
          </button>
        </div>

        <div class="flex-1 space-y-4 overflow-y-auto p-4">
          <p class="text-xs text-muted-foreground">
            Validates Phase 4 targets: TTFT &lt; 1.5s, Sam misconception hold rate &ge; 85%,
            Teacher KB grounding fidelity &ge; 90%, prompt budget &le; 3,500 tokens, and Depth=1 guardrail.
          </p>

          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              lkButton
              size="sm"
              variant="outline"
              [disabled]="running()"
              (click)="runDeterministic()"
            >
              <lk-icon [icon]="PlayIcon" size="xs" />
              Run Deterministic
            </button>
            <button
              type="button"
              lkButton
              size="sm"
              [disabled]="running() || !isSlmReady()"
              (click)="runLive()"
            >
              @if (running()) {
                <lk-icon [icon]="LoaderIcon" size="xs" class="animate-spin" />
                Running…
              } @else {
                <lk-icon [icon]="ActivityIcon" size="xs" />
                Run Live On-Device SLM
              }
            </button>
          </div>

          @if (report(); as r) {
            <div class="rounded-lg border border-border bg-muted/30 p-3">
              <div class="mb-2 flex items-center justify-between">
                <span class="text-xs font-semibold">
                  {{ r.mode === 'live_slm' ? 'Live SLM Report' : 'Deterministic Report' }}
                  @if (r.modelId) {
                    <span class="font-normal text-muted-foreground">· {{ r.modelId }}</span>
                  }
                </span>
                <span
                  lkBadge
                  [variant]="r.allPassed ? 'secondary' : 'outline'"
                  class="text-[10px]"
                  [class.text-emerald-600]="r.allPassed"
                  [class.text-amber-600]="!r.allPassed"
                >
                  {{ r.allPassed ? 'All Targets Met' : 'Needs Tuning' }}
                </span>
              </div>

              <div class="space-y-2">
                @for (item of r.items; track item.id) {
                  <div class="flex items-start gap-2 rounded-md border border-border/70 bg-card p-2.5">
                    <lk-icon
                      [icon]="item.passed ? PassIcon : FailIcon"
                      size="xs"
                      class="mt-0.5 shrink-0"
                      [class]="item.passed ? 'text-emerald-600' : 'text-amber-600'"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-xs font-medium">{{ item.label }}</span>
                        <span class="font-mono text-[11px] font-semibold">
                          {{ item.value }}{{ item.unit === 'pass' ? '' : item.unit }}
                          @if (item.unit !== 'pass') {
                            <span class="font-normal text-muted-foreground">
                              / {{ item.target }}{{ item.unit }}
                            </span>
                          }
                        </span>
                      </div>
                      <p class="mt-0.5 text-[11px] text-muted-foreground">{{ item.detail }}</p>
                    </div>
                  </div>
                }
              </div>
            </div>
          }
        </div>
      </div>
    </div>
  `,
})
export class ClassroomBenchmarkModalComponent {
  private readonly benchmark = inject(ClassroomBenchmarkService);
  private readonly coordinator = inject(ModelEngineCoordinatorService);

  readonly closed = output<void>();
  readonly running = signal(false);
  readonly report = signal<ClassroomBenchmarkReport | null>(null);

  protected readonly ActivityIcon = LucideActivity;
  protected readonly CloseIcon = LucideX;
  protected readonly PlayIcon = LucidePlay;
  protected readonly LoaderIcon = LucideLoader2;
  protected readonly PassIcon = LucideCheckCircle2;
  protected readonly FailIcon = LucideXCircle;

  isSlmReady(): boolean {
    return Boolean(this.coordinator.activeEngine() && this.coordinator.engineStatus() === 'ready');
  }

  runDeterministic(): void {
    this.report.set(this.benchmark.runDeterministic());
  }

  async runLive(): Promise<void> {
    if (this.running()) return;
    this.running.set(true);
    try {
      const res = await this.benchmark.runLiveOnDevice();
      this.report.set(res);
    } finally {
      this.running.set(false);
    }
  }
}
