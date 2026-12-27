import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideBookOpen,
  LucideFlaskConical,
  LucidePlus,
  LucideSearch,
  LucideTrash2,
} from '@lucide/angular';
import {
  LkAlertDialog,
  LkAlertDialogAction,
  LkAlertDialogCancel,
  LkAlertDialogContent,
  LkAlertDialogDescription,
  LkAlertDialogFooter,
  LkAlertDialogHeader,
  LkAlertDialogTitle,
} from '../../components/ui/alert-dialog';
import { LkBadge, type BadgeVariant } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import {
  LkCard,
  LkCardContent,
  LkCardDescription,
  LkCardHeader,
  LkCardTitle,
} from '../../components/ui/card';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkInput } from '../../components/ui/input';
import {
  LkPagination,
  LkPaginationContent,
  LkPaginationItem,
  LkPaginationLink,
  LkPaginationNext,
  LkPaginationPrevious,
} from '../../components/ui/pagination';
import { LabPersistenceService } from '../../services/lab/lab-persistence.service';
import {
  LAB_PHASE_LABELS,
  type LabProject,
  type LabProjectStatus,
} from '../../services/lab/lab.types';
import { LkToastService } from '../../services/toast.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

const PAGE_SIZE = 9;

@Component({
  selector: 'app-lab-projects-page',
  imports: [
    RouterLink,
    ChatHeaderComponent,
    LkAlertDialog,
    LkAlertDialogContent,
    LkAlertDialogHeader,
    LkAlertDialogTitle,
    LkAlertDialogDescription,
    LkAlertDialogFooter,
    LkAlertDialogCancel,
    LkAlertDialogAction,
    LkBadge,
    LkButton,
    LkCard,
    LkCardHeader,
    LkCardTitle,
    LkCardDescription,
    LkCardContent,
    LkIcon,
    LkInput,
    LkPagination,
    LkPaginationContent,
    LkPaginationItem,
    LkPaginationLink,
    LkPaginationPrevious,
    LkPaginationNext,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background',
  },
  template: `
    <app-chat-header threadTitle="Agent Laboratory" />

    <div class="flex-1 overflow-y-auto px-6 py-6">
      <div class="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <!-- Header Row with Top-Right "New Research" CTA -->
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <h1 class="flex items-center gap-2 text-2xl font-semibold tracking-tight">
              <lk-icon [icon]="FlaskIcon" class="size-6 text-primary" />
              <span>Agent Laboratory</span>
            </h1>
            <p class="text-sm text-muted-foreground">
              Autonomous browser-local multi-agent research with interactive 3D simulation, Pyodide
              experiments, and local AgentRxiv preprints.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <a lkButton routerLink="/app/lab/agentrxiv" variant="outline" class="gap-2">
              <lk-icon [icon]="BookIcon" class="size-4" />
              <span>AgentRxiv</span>
            </a>
            <a lkButton routerLink="/app/lab/new" class="gap-2">
              <lk-icon [icon]="PlusIcon" class="size-4" />
              <span>New Research</span>
            </a>
          </div>
        </div>

        <!-- Search Bar -->
        <div class="relative max-w-md">
          <lk-icon
            [icon]="SearchIcon"
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            lkInput
            type="search"
            class="pl-9"
            placeholder="Search research projects by title or hypothesis…"
            [value]="searchQuery()"
            (input)="onSearchInput($any($event.target).value)"
          />
        </div>

        <!-- Project List / Empty State -->
        @if (isLoading()) {
          <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            @for (item of [1, 2, 3]; track item) {
              <div class="h-44 animate-pulse rounded-xl border border-border bg-muted/30"></div>
            }
          </div>
        } @else if (projects().length === 0) {
          <div
            class="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 px-6 py-16 text-center"
          >
            <div
              class="mb-4 flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary"
            >
              <lk-icon [icon]="FlaskIcon" class="size-6" />
            </div>
            <h2 class="text-base font-semibold">
              {{ searchQuery().trim() ? 'No matching research projects' : 'No projects yet' }}
            </h2>
            <p class="mt-1 max-w-md text-sm text-muted-foreground">
              {{
                searchQuery().trim()
                  ? 'Try a different search term or clear your filter.'
                  : 'Launch the 3D Agent Laboratory to enter a hypothesis and watch your AI research team investigate, run Python experiments, and publish preprints.'
              }}
            </p>
            @if (!searchQuery().trim()) {
              <a lkButton routerLink="/app/lab/new" class="mt-5 gap-2">
                <lk-icon [icon]="PlusIcon" class="size-4" />
                <span>New Research</span>
              </a>
            }
          </div>
        } @else {
          <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            @for (project of projects(); track project.id) {
              <div lkCard class="flex flex-col justify-between transition-colors hover:border-primary/40">
                <div lkCardHeader class="space-y-2 pb-3">
                  <div class="flex items-start justify-between gap-2">
                    <span lkBadge [variant]="statusVariant(project.status)" class="text-[11px]">
                      {{ statusLabel(project.status) }}
                    </span>
                    <div class="flex items-center gap-1">
                      @if (project.publishedToAgentRxiv) {
                        <span lkBadge variant="outline" class="gap-1 text-[10px]">
                          <lk-icon [icon]="BookIcon" class="size-3" />
                          <span>AgentRxiv</span>
                        </span>
                      }
                      <button
                        lkButton
                        type="button"
                        variant="ghost"
                        size="icon"
                        class="size-7 text-muted-foreground hover:text-destructive"
                        aria-label="Delete project"
                        (click)="promptDelete(project)"
                      >
                        <lk-icon [icon]="TrashIcon" class="size-3.5" />
                      </button>
                    </div>
                  </div>
                  <h3 lkCardTitle class="line-clamp-2 text-base leading-snug">
                    {{ project.title }}
                  </h3>
                  <p lkCardDescription class="line-clamp-2 text-xs">
                    {{ project.hypothesis }}
                  </p>
                </div>

                <div lkCardContent class="space-y-3 pt-0">
                  <div class="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Phase: {{ phaseLabel(project.currentPhase) }}</span>
                    @if (project.rewards.peerReview > 0) {
                      <span class="font-medium text-foreground">
                        Review {{ project.rewards.peerReview }}/10
                      </span>
                    }
                  </div>
                  <div class="flex items-center justify-between border-t border-border pt-3">
                    <span class="text-[11px] text-muted-foreground">
                      Updated {{ formatDate(project.updatedAt) }}
                    </span>
                    <button
                      lkButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      class="h-7 gap-1 px-2.5 text-xs"
                      (click)="openProject(project.id)"
                    >
                      <span>Open Lab</span>
                      <lk-icon [icon]="ArrowRightIcon" class="size-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            }
          </div>

          <!-- Pagination -->
          @if (totalPages() > 1) {
            <lk-pagination class="pt-2">
              <lk-pagination-content>
                <lk-pagination-item>
                  <button
                    lkPaginationPrevious
                    type="button"
                    [disabled]="currentPage() <= 1"
                    (click)="goToPage(currentPage() - 1)"
                  ></button>
                </lk-pagination-item>
                @for (p of pageNumbers(); track p) {
                  <lk-pagination-item>
                    <button
                      lkPaginationLink
                      type="button"
                      [isActive]="p === currentPage()"
                      (click)="goToPage(p)"
                    >
                      {{ p }}
                    </button>
                  </lk-pagination-item>
                }
                <lk-pagination-item>
                  <button
                    lkPaginationNext
                    type="button"
                    [disabled]="currentPage() >= totalPages()"
                    (click)="goToPage(currentPage() + 1)"
                  ></button>
                </lk-pagination-item>
              </lk-pagination-content>
            </lk-pagination>
          }
        }
      </div>
    </div>

    <lk-alert-dialog [(open)]="deleteDialogOpen">
      <lk-alert-dialog-content>
        <lk-alert-dialog-header>
          <lk-alert-dialog-title>Delete Research Project?</lk-alert-dialog-title>
          <lk-alert-dialog-description>
            This permanently deletes "{{ deleteTarget()?.title }}" along with its saved checkpoints,
            experiment artifacts, and any indexed local AgentRxiv preprint.
          </lk-alert-dialog-description>
        </lk-alert-dialog-header>
        <lk-alert-dialog-footer>
          <button lkAlertDialogCancel type="button">Cancel</button>
          <button lkAlertDialogAction type="button" (click)="confirmDelete()">Delete</button>
        </lk-alert-dialog-footer>
      </lk-alert-dialog-content>
    </lk-alert-dialog>
  `,
})
export class LabProjectsPageComponent implements OnInit {
  private readonly persistence = inject(LabPersistenceService);
  private readonly router = inject(Router);
  private readonly toast = inject(LkToastService);

  protected readonly projects = signal<readonly LabProject[]>([]);
  protected readonly totalCount = signal<number>(0);
  protected readonly currentPage = signal<number>(1);
  protected readonly searchQuery = signal<string>('');
  protected readonly isLoading = signal<boolean>(true);
  protected readonly deleteDialogOpen = signal<boolean>(false);
  protected readonly deleteTarget = signal<LabProject | null>(null);

  protected readonly FlaskIcon = LucideFlaskConical;
  protected readonly PlusIcon = LucidePlus;
  protected readonly SearchIcon = LucideSearch;
  protected readonly TrashIcon = LucideTrash2;
  protected readonly ArrowRightIcon = LucideArrowRight;
  protected readonly BookIcon = LucideBookOpen;

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.totalCount() / PAGE_SIZE)),
  );

  protected readonly pageNumbers = computed(() =>
    Array.from({ length: this.totalPages() }, (_, i) => i + 1),
  );

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    void this.loadPage(1);
  }

  protected onSearchInput(value: string): void {
    this.searchQuery.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      void this.loadPage(1);
    }, 220);
  }

  protected goToPage(page: number): void {
    const clamped = Math.max(1, Math.min(this.totalPages(), page));
    if (clamped === this.currentPage()) return;
    void this.loadPage(clamped);
  }

  protected openProject(id: string): void {
    void this.router.navigate(['/app/lab/project', id]);
  }

  protected promptDelete(project: LabProject): void {
    this.deleteTarget.set(project);
    this.deleteDialogOpen.set(true);
  }

  protected async confirmDelete(): Promise<void> {
    const target = this.deleteTarget();
    if (!target) return;
    this.deleteDialogOpen.set(false);
    await this.persistence.deleteProject(target.id);
    this.toast.success(`Deleted "${target.title}".`);
    await this.loadPage(this.currentPage());
  }

  protected phaseLabel(phase: LabProject['currentPhase']): string {
    return LAB_PHASE_LABELS[phase] ?? phase;
  }

  protected statusLabel(status: LabProjectStatus): string {
    switch (status) {
      case 'running':
        return 'Running';
      case 'paused_checkpoint':
        return 'Checkpoint';
      case 'completed':
        return 'Completed';
      case 'error':
        return 'Needs Attention';
      default:
        return 'Idle';
    }
  }

  protected statusVariant(status: LabProjectStatus): BadgeVariant {
    switch (status) {
      case 'completed':
        return 'default';
      case 'error':
        return 'destructive';
      default:
        return 'secondary';
    }
  }

  protected formatDate(ts: number): string {
    try {
      return new Date(ts).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }

  private async loadPage(page: number): Promise<void> {
    this.isLoading.set(true);
    try {
      const res = await this.persistence.listProjects({
        search: this.searchQuery(),
        page,
        pageSize: PAGE_SIZE,
      });
      this.projects.set(res.items);
      this.totalCount.set(res.totalCount);
      this.currentPage.set(res.page);
    } catch (err) {
      console.error('[LabProjectsPage] Failed to load projects:', err);
      this.projects.set([]);
      this.totalCount.set(0);
    } finally {
      this.isLoading.set(false);
    }
  }
}
