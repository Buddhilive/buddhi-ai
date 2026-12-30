import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideBookOpen,
  LucideCheck,
  LucideGraduationCap,
  LucideLoader2,
  LucideSparkles,
} from '@lucide/angular';
import { LkBadge } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkSidebarTrigger } from '../../components/ui/sidebar';
import { ModelEngineCoordinatorService } from '../../services/ai-engines/model-engine-coordinator.service';
import { ClassroomSessionService } from '../../services/classroom/classroom-session.service';
import { KnowledgeBaseService } from '../../services/rag/knowledge-base.service';
import type { KnowledgeDocument } from '../../services/rag/knowledge-base.types';

@Component({
  selector: 'app-classroom-new-session-page',
  imports: [FormsModule, RouterLink, LkBadge, LkButton, LkIcon, LkSidebarTrigger],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <header class="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
      <div class="flex items-center gap-2">
        <lk-sidebar-trigger />
        <a lkButton variant="ghost" size="sm" routerLink="/app/classroom">
          <lk-icon [icon]="BackIcon" size="xs" />
          Back
        </a>
        <h1 class="text-base font-semibold">New Classroom Lesson</h1>
      </div>
    </header>

    <div class="flex-1 overflow-y-auto p-6">
      <div class="mx-auto flex max-w-2xl flex-col gap-6">
        <div class="rounded-xl border border-border bg-card p-5">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h2 class="text-base font-semibold">1. Optional Topic / Learning Goal</h2>
              <p class="mt-0.5 text-xs text-muted-foreground">
                Focus the auto-synthesized 4–6 slide lesson on a specific concept or goal.
              </p>
            </div>
            <span lkBadge variant="secondary" class="text-[10px]">
              <lk-icon [icon]="SparklesIcon" size="xs" />
              {{ slmReady() ? 'SLM Ready' : 'Heuristic Outline' }}
            </span>
          </div>

          <input
            type="text"
            class="mt-3 h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
            placeholder="e.g., Key principles of gradient descent (leave blank for full overview)"
            [ngModel]="topic()"
            (ngModelChange)="topic.set($event)"
          />
          @if (!slmReady()) {
            <p class="mt-2 text-[11px] text-muted-foreground">
              No local SLM is currently loaded. A structured extractive outline will be generated immediately from your selected documents. You can load a model anytime in
              <a routerLink="/app/models" class="underline hover:text-foreground">Models</a>.
            </p>
          }
        </div>

        <div class="rounded-xl border border-border bg-card p-5">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 class="text-base font-semibold">2. Select Knowledge Base Documents</h2>
              <p class="mt-0.5 text-xs text-muted-foreground">
                Up to 12 evenly distributed chunks (~2,400 tokens) will be sampled to synthesize your lesson.
              </p>
            </div>
            <span class="text-xs text-muted-foreground tabular-nums">
              {{ selectedIds().length }} selected
            </span>
          </div>

          @if (loadingDocs()) {
            <div class="py-6 text-center text-xs text-muted-foreground">Loading documents…</div>
          } @else if (documents().length === 0) {
            <div class="rounded-lg border border-dashed border-border p-6 text-center">
              <lk-icon [icon]="BookIcon" size="md" class="mx-auto text-muted-foreground" />
              <p class="mt-2 text-sm font-medium">No ready Knowledge Base documents found</p>
              <p class="mt-1 text-xs text-muted-foreground">
                Upload a PDF, Markdown, or text file first to generate a classroom lesson.
              </p>
              <a lkButton size="sm" variant="outline" class="mt-3" routerLink="/app/knowledge-base">
                Go to Knowledge Base
              </a>
            </div>
          } @else {
            <div class="flex flex-col gap-2">
              @for (doc of documents(); track doc.id) {
                <button
                  type="button"
                  class="flex items-center justify-between gap-3 rounded-lg border p-3 text-left transition-colors"
                  [class.border-primary]="isSelected(doc.id)"
                  [class.bg-primary/5]="isSelected(doc.id)"
                  [class.border-border]="!isSelected(doc.id)"
                  (click)="toggleDoc(doc.id)"
                >
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm font-medium text-foreground">{{ doc.title }}</p>
                    <p class="mt-0.5 text-xs text-muted-foreground">
                      {{ doc.filename }} · {{ doc.chunkCount }} chunks
                    </p>
                  </div>
                  <div
                    class="flex size-5 shrink-0 items-center justify-center rounded border"
                    [class.border-primary]="isSelected(doc.id)"
                    [class.bg-primary]="isSelected(doc.id)"
                    [class.text-primary-foreground]="isSelected(doc.id)"
                    [class.border-input]="!isSelected(doc.id)"
                  >
                    @if (isSelected(doc.id)) {
                      <lk-icon [icon]="CheckIcon" size="xs" />
                    }
                  </div>
                </button>
              }
            </div>
          }
        </div>

        @if (error()) {
          <div class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {{ error() }}
          </div>
        }

        <div class="flex items-center justify-end gap-2">
          <a lkButton variant="outline" routerLink="/app/classroom">Cancel</a>
          <button
            type="button"
            lkButton
            [disabled]="selectedIds().length === 0 || creating()"
            (click)="onCreate()"
          >
            @if (creating()) {
              <lk-icon [icon]="SpinnerIcon" size="xs" class="animate-spin" />
              Synthesizing Lesson…
            } @else {
              <lk-icon [icon]="GradIcon" size="xs" />
              Launch 2D Classroom
            }
          </button>
        </div>
      </div>
    </div>
  `,
})
export class ClassroomNewSessionPageComponent implements OnInit {
  private readonly kb = inject(KnowledgeBaseService);
  private readonly coordinator = inject(ModelEngineCoordinatorService);
  private readonly sessionService = inject(ClassroomSessionService);
  private readonly router = inject(Router);

  readonly BackIcon = LucideArrowLeft;
  readonly BookIcon = LucideBookOpen;
  readonly CheckIcon = LucideCheck;
  readonly GradIcon = LucideGraduationCap;
  readonly SparklesIcon = LucideSparkles;
  readonly SpinnerIcon = LucideLoader2;

  readonly documents = signal<readonly KnowledgeDocument[]>([]);
  readonly loadingDocs = signal(true);
  readonly selectedIds = signal<readonly string[]>([]);
  readonly topic = signal('');
  readonly creating = signal(false);
  readonly error = signal<string | null>(null);

  readonly slmReady = computed(
    () => this.coordinator.engineStatus() === 'ready' && !!this.coordinator.activeEngine(),
  );

  async ngOnInit(): Promise<void> {
    this.loadingDocs.set(true);
    try {
      const page = await this.kb.listDocuments('', 1, 50);
      const ready = page.documents.filter((d) => d.status === 'ready');
      this.documents.set(ready);
      if (ready.length === 1) {
        this.selectedIds.set([ready[0].id]);
      }
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Failed to load Knowledge Base documents.');
    } finally {
      this.loadingDocs.set(false);
    }
  }

  isSelected(id: string): boolean {
    return this.selectedIds().includes(id);
  }

  toggleDoc(id: string): void {
    this.selectedIds.update((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async onCreate(): Promise<void> {
    if (this.selectedIds().length === 0 || this.creating()) return;
    this.creating.set(true);
    this.error.set(null);
    try {
      const session = await this.sessionService.createSessionFromKb({
        documentIds: this.selectedIds(),
        topic: this.topic(),
      });
      await this.router.navigate(['/app/classroom', session.id]);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Failed to synthesize lesson.');
    } finally {
      this.creating.set(false);
    }
  }
}
