import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  LucideActivity,
  LucideArrowRight,
  LucideGraduationCap,
  LucidePlus,
  LucideSearch,
  LucideTrash2,
} from '@lucide/angular';
import { LkBadge } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkSidebarTrigger } from '../../components/ui/sidebar';
import { ClassroomDbService } from '../../services/classroom/classroom-db.service';
import type { ClassroomSessionRecord } from '../../services/classroom/classroom.types';
import { ClassroomBenchmarkModalComponent } from './components/classroom-benchmark-modal.component';

@Component({
  selector: 'app-classroom-sessions-page',
  imports: [
    FormsModule,
    RouterLink,
    LkBadge,
    LkButton,
    LkIcon,
    LkSidebarTrigger,
    ClassroomBenchmarkModalComponent,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <header class="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
      <div class="flex items-center gap-2">
        <lk-sidebar-trigger />
        <lk-icon [icon]="GradIcon" size="sm" class="text-primary" />
        <h1 class="text-base font-semibold">2D Classroom</h1>
        <span lkBadge variant="secondary" class="text-[10px]">MVP</span>
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          lkButton
          variant="outline"
          size="sm"
          (click)="showBenchmark.set(true)"
        >
          <lk-icon [icon]="ActivityIcon" size="xs" />
          Benchmark
        </button>
        <a lkButton size="sm" routerLink="/app/classroom/new">
          <lk-icon [icon]="PlusIcon" size="xs" />
          New Lesson
        </a>
      </div>
    </header>

    <div class="flex-1 overflow-y-auto p-6">
      <div class="mx-auto flex max-w-4xl flex-col gap-5">
        <div class="flex flex-col gap-1">
          <h2 class="text-lg font-semibold">Your Virtual Classrooms</h2>
          <p class="text-sm text-muted-foreground">
            Turn any Knowledge Base document into an interactive 2D lesson grounded in local RAG.
          </p>
        </div>

        <div class="relative">
          <lk-icon
            [icon]="SearchIcon"
            size="sm"
            class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="text"
            class="h-9 w-full rounded-md border border-input bg-background pr-3 pl-9 text-sm outline-none focus:ring-2 focus:ring-ring"
            placeholder="Search classroom sessions…"
            [ngModel]="query()"
            (ngModelChange)="query.set($event)"
          />
        </div>

        @if (loading()) {
          <div class="rounded-lg border border-border p-8 text-center text-sm text-muted-foreground">
            Loading classroom sessions…
          </div>
        } @else if (filteredSessions().length === 0) {
          <div class="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border p-10 text-center">
            <div class="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <lk-icon [icon]="GradIcon" size="md" />
            </div>
            <div>
              <p class="text-sm font-semibold">No classroom sessions yet</p>
              <p class="mt-1 text-xs text-muted-foreground">
                Pick one or more Knowledge Base documents to auto-generate your first interactive lesson.
              </p>
            </div>
            <a lkButton size="sm" routerLink="/app/classroom/new">
              <lk-icon [icon]="PlusIcon" size="xs" />
              Create First Lesson
            </a>
          </div>
        } @else {
          <div class="grid gap-3 sm:grid-cols-2">
            @for (sess of filteredSessions(); track sess.id) {
              <div
                class="group flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40"
              >
                <div>
                  <div class="flex items-start justify-between gap-2">
                    <h3 class="font-semibold leading-snug text-foreground">{{ sess.title }}</h3>
                    <span lkBadge variant="outline" class="shrink-0 text-[10px] capitalize">
                      {{ sess.stage }}
                    </span>
                  </div>
                  <p class="mt-1 line-clamp-2 text-xs text-muted-foreground">
                    {{ sess.documentIds.length }} KB document(s) ·
                    {{ sess.metadata['slideCount'] ?? 0 }} slides
                    @if (sess.metadata['generatedBy'] === 'slm') {
                      · SLM Plan
                    } @else {
                      · KB Outline
                    }
                  </p>
                </div>

                <div class="flex items-center justify-between pt-2 border-t border-border/60">
                  <button
                    type="button"
                    lkButton
                    variant="ghost"
                    size="sm"
                    class="text-muted-foreground hover:text-destructive"
                    (click)="onDelete(sess.id)"
                  >
                    <lk-icon [icon]="TrashIcon" size="xs" />
                    Delete
                  </button>
                  <button
                    type="button"
                    lkButton
                    size="sm"
                    (click)="openSession(sess.id)"
                  >
                    Open
                    <lk-icon [icon]="ArrowIcon" size="xs" />
                  </button>
                </div>
              </div>
            }
          </div>
        }
      </div>
    </div>

    @if (showBenchmark()) {
      <app-classroom-benchmark-modal (closed)="showBenchmark.set(false)" />
    }
  `,
})
export class ClassroomSessionsPageComponent implements OnInit {
  private readonly db = inject(ClassroomDbService);
  private readonly router = inject(Router);

  readonly GradIcon = LucideGraduationCap;
  readonly PlusIcon = LucidePlus;
  readonly SearchIcon = LucideSearch;
  readonly TrashIcon = LucideTrash2;
  readonly ArrowIcon = LucideArrowRight;
  readonly ActivityIcon = LucideActivity;

  readonly showBenchmark = signal(false);

  readonly sessions = signal<readonly ClassroomSessionRecord[]>([]);
  readonly loading = signal(true);
  readonly query = signal('');

  readonly filteredSessions = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return this.sessions();
    return this.sessions().filter(
      (s) => s.title.toLowerCase().includes(q) || s.topic.toLowerCase().includes(q),
    );
  });

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(): Promise<void> {
    this.loading.set(true);
    try {
      const list = await this.db.listSessions();
      this.sessions.set(list);
    } catch (err) {
      console.error('[ClassroomSessionsPage] Failed to list sessions:', err);
    } finally {
      this.loading.set(false);
    }
  }

  openSession(id: string): void {
    void this.router.navigate(['/app/classroom', id]);
  }

  async onDelete(id: string): Promise<void> {
    await this.db.deleteSession(id);
    this.sessions.update((prev) => prev.filter((s) => s.id !== id));
  }
}
