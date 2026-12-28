import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  LucideArrowRight,
  LucideFactory,
  LucideFlaskConical,
  LucideNetwork,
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
import { FactoryOrchestratorService } from '../../services/software-factory/factory-orchestrator.service';
import { FactoryPersistenceService } from '../../services/software-factory/factory-persistence.service';
import {
  FACTORY_PHASE_LABELS,
  type FactoryProject,
  type FactoryProjectStatus,
} from '../../services/software-factory/factory.types';
import { LkToastService } from '../../services/toast.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

const PAGE_SIZE = 9;

@Component({
  selector: 'app-factory-projects-page',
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
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Software Factory" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <h1 class="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
              <lk-icon [icon]="FactoryIcon" size="lg" class="text-primary" />
              <span>Software Factory</span>
            </h1>
            <p class="text-sm text-muted-foreground">
              Browser-only Next.js 16.x multi-agent builds powered by local WebGPU inference,
              dedicated PGlite storage, and the Rust WASM WebContainer.
            </p>
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <a lkButton variant="outline" routerLink="/app/factory/capabilities" class="gap-2">
              <lk-icon [icon]="CapabilitiesIcon" size="sm" />
              <span>Capabilities</span>
            </a>
            <a lkButton variant="outline" routerLink="/app/factory/benchmark" class="gap-2">
              <lk-icon [icon]="BenchmarkIcon" size="sm" />
              <span>Benchmarks</span>
            </a>
            <a lkButton routerLink="/app/factory/new" class="gap-2">
              <lk-icon [icon]="PlusIcon" size="sm" />
              <span>New Project</span>
            </a>
          </div>
        </div>

        <div class="relative max-w-xl">
          <lk-icon
            [icon]="SearchIcon"
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            lkInput
            type="search"
            class="pl-9"
            placeholder="Search projects by title or brief…"
            [value]="searchQuery()"
            (input)="onSearchInput($any($event.target).value)"
          />
        </div>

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
              <lk-icon [icon]="FactoryIcon" size="lg" />
            </div>
            <h2 class="text-base font-semibold">
              {{ searchQuery().trim() ? 'No matching factory projects' : 'No projects yet' }}
            </h2>
            <p class="mt-1 max-w-md text-sm text-muted-foreground">
              {{
                searchQuery().trim()
                  ? 'Try a different search term or clear your filter.'
                  : 'Create a Software Factory project to scaffold requirements, file DAG blueprints, and isolated virtual files stored in idb://buddhi-factory.'
              }}
            </p>
            @if (!searchQuery().trim()) {
              <a lkButton routerLink="/app/factory/new" class="mt-5 gap-2">
                <lk-icon [icon]="PlusIcon" class="size-4" />
                <span>New Project</span>
              </a>
            }
          </div>
        } @else {
          <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            @for (project of projects(); track project.id) {
              <div
                lkCard
                class="flex flex-col justify-between gap-4 py-5 transition-colors hover:border-primary/40"
              >
                <div lkCardHeader class="gap-2">
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-1.5">
                      <span lkBadge [variant]="statusVariant(project.status)" class="gap-1.5 text-[11px]">
                        @if (isProjectRunning(project.id)) {
                          <span class="size-1.5 animate-pulse rounded-full bg-emerald-400"></span>
                        }
                        <span>{{ statusLabel(project.status) }}</span>
                      </span>
                      <span lkBadge variant="outline" class="text-[10px]">
                        {{ shortModelLabel(project.modelId) }}
                      </span>
                    </div>
                    <button
                      lkButton
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      class="-mr-1.5 size-7 text-muted-foreground hover:text-destructive"
                      aria-label="Delete project"
                      (click)="promptDelete(project)"
                    >
                      <lk-icon [icon]="TrashIcon" size="xs" />
                    </button>
                  </div>
                  <h3 lkCardTitle class="line-clamp-2 text-base leading-snug">
                    {{ project.title }}
                  </h3>
                  <p lkCardDescription class="line-clamp-2 text-xs">
                    {{ project.brief }}
                  </p>
                </div>

                <div lkCardContent class="space-y-3">
                  <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span class="min-w-0 truncate">Phase: {{ phaseLabel(project.currentPhase) }}</span>
                    <span class="shrink-0 capitalize">
                      {{ project.preset }} · {{ project.computeMode }}
                    </span>
                  </div>
                  <div class="flex items-center justify-between gap-2 border-t border-border pt-3">
                    <span class="min-w-0 truncate text-[11px] text-muted-foreground">
                      Updated {{ formatDate(project.updatedAt) }}
                    </span>
                    <button
                      lkButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      class="h-7 shrink-0 gap-1 px-2.5 text-xs"
                      (click)="openProject(project.id)"
                    >
                      <span>Open</span>
                      <lk-icon [icon]="ArrowRightIcon" size="xs" />
                    </button>
                  </div>
                </div>
              </div>
            }
          </div>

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
          <lk-alert-dialog-title>Delete Software Factory Project?</lk-alert-dialog-title>
          <lk-alert-dialog-description>
            This permanently deletes "{{ deleteTarget()?.title }}" along with its checkpoints,
            artifacts, virtual files, AST index, and turn metrics.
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
export class FactoryProjectsPageComponent implements OnInit {
  private readonly persistence = inject(FactoryPersistenceService);
  private readonly orchestrator = inject(FactoryOrchestratorService);
  private readonly router = inject(Router);
  private readonly toast = inject(LkToastService);

  protected readonly projects = signal<readonly FactoryProject[]>([]);
  protected readonly totalCount = signal<number>(0);
  protected readonly currentPage = signal<number>(1);
  protected readonly searchQuery = signal<string>('');
  protected readonly isLoading = signal<boolean>(true);
  protected readonly deleteDialogOpen = signal<boolean>(false);
  protected readonly deleteTarget = signal<FactoryProject | null>(null);

  protected readonly FactoryIcon = LucideFactory;
  protected readonly CapabilitiesIcon = LucideNetwork;
  protected readonly BenchmarkIcon = LucideFlaskConical;
  protected readonly PlusIcon = LucidePlus;
  protected readonly SearchIcon = LucideSearch;
  protected readonly TrashIcon = LucideTrash2;
  protected readonly ArrowRightIcon = LucideArrowRight;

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
    void this.router.navigate(['/app/factory/project', id]);
  }

  protected promptDelete(project: FactoryProject): void {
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

  protected phaseLabel(phase: FactoryProject['currentPhase']): string {
    return FACTORY_PHASE_LABELS[phase] ?? phase;
  }

  protected isProjectRunning(projectId: string): boolean {
    return this.orchestrator.isRunning() && this.orchestrator.activeProject()?.id === projectId;
  }

  protected shortModelLabel(modelId: string): string {
    if (modelId.includes('e4b')) return 'Gemma 4 E4B';
    if (modelId.includes('e2b')) return 'Gemma 4 E2B';
    return modelId;
  }

  protected statusLabel(status: FactoryProjectStatus): string {
    switch (status) {
      case 'running':
        return 'Running';
      case 'waiting_plan':
        return 'Plan Gate';
      case 'paused':
        return 'Paused';
      case 'completed':
        return 'Completed';
      case 'error':
        return 'Error';
      default:
        return 'Idle';
    }
  }

  protected statusVariant(status: FactoryProjectStatus): BadgeVariant {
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
      console.error('[FactoryProjectsPage] Failed to load projects:', err);
      this.projects.set([]);
      this.totalCount.set(0);
    } finally {
      this.isLoading.set(false);
    }
  }
}
