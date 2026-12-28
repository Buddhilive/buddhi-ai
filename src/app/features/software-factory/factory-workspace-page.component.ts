import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideDownload,
  LucideFileCode2,
  LucideHistory,
  LucidePlus,
  LucideTrash2,
} from '@lucide/angular';
import { nanoid } from 'nanoid';
import { LkBadge } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import {
  LkCard,
  LkCardContent,
  LkCardDescription,
  LkCardHeader,
  LkCardTitle,
} from '../../components/ui/card';
import { LkIcon } from '../../components/ui/icon/icon';
import {
  FactoryPersistenceService,
  triggerFactoryZipDownload,
} from '../../services/software-factory/factory-persistence.service';
import {
  FACTORY_PHASE_LABELS,
  type FactoryCheckpointRecord,
  type FactoryFileRecord,
  type FactoryProject,
} from '../../services/software-factory/factory.types';
import { LkToastService } from '../../services/toast.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import type { CanDeactivateFactoryWorkspace } from './factory-active-run.guard';

@Component({
  selector: 'app-factory-workspace-page',
  imports: [
    RouterLink,
    ChatHeaderComponent,
    LkBadge,
    LkButton,
    LkCard,
    LkCardHeader,
    LkCardTitle,
    LkCardDescription,
    LkCardContent,
    LkIcon,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header [threadTitle]="project()?.title || 'Software Factory Workspace'" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <a lkButton routerLink="/app/factory" variant="ghost" size="sm" class="gap-1.5">
            <lk-icon [icon]="ArrowLeftIcon" class="size-4" />
            <span>Back to Projects</span>
          </a>

          @if (project()) {
            <div class="flex flex-wrap items-center gap-2">
              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="gap-1.5"
                (click)="addSampleFile()"
              >
                <lk-icon [icon]="PlusIcon" class="size-4" />
                <span>Add Sample File</span>
              </button>
              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="gap-1.5"
                (click)="saveCheckpoint()"
              >
                <lk-icon [icon]="HistoryIcon" class="size-4" />
                <span>Save Checkpoint</span>
              </button>
              <button
                lkButton
                type="button"
                size="sm"
                class="gap-1.5"
                [disabled]="files().length === 0"
                (click)="exportZip()"
              >
                <lk-icon [icon]="DownloadIcon" class="size-4" />
                <span>Export .zip</span>
              </button>
            </div>
          }
        </div>

        @if (isLoading()) {
          <div class="h-48 animate-pulse rounded-xl border border-border bg-muted/30"></div>
        } @else if (!project()) {
          <div lkCard class="p-8 text-center">
            <h1 class="text-lg font-semibold">Project not found</h1>
            <p class="mt-1 text-sm text-muted-foreground">
              This Software Factory project may have been deleted.
            </p>
            <a lkButton routerLink="/app/factory" class="mt-4">Return to Software Factory</a>
          </div>
        } @else {
          <div lkCard>
            <div lkCardHeader>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h1 lkCardTitle class="text-xl">{{ project()!.title }}</h1>
                <div class="flex items-center gap-2">
                  <span lkBadge variant="secondary">{{ phaseLabel() }}</span>
                  <span lkBadge variant="outline" class="capitalize">{{ project()!.preset }}</span>
                  <span lkBadge variant="outline" class="capitalize">
                    {{ project()!.computeMode }}
                  </span>
                </div>
              </div>
              <p lkCardDescription class="whitespace-pre-wrap">{{ project()!.brief }}</p>
            </div>
            <div lkCardContent class="flex flex-wrap gap-4 text-xs text-muted-foreground">
              <span>Model: <code class="text-foreground">{{ project()!.modelId }}</code></span>
              <span>Storage: <code class="text-foreground">idb://buddhi-factory</code></span>
              <span>Status: <strong class="text-foreground">{{ project()!.status }}</strong></span>
            </div>
          </div>

          <div class="grid gap-6 lg:grid-cols-2">
            <div lkCard>
              <div lkCardHeader>
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="FileCodeIcon" class="size-4 text-primary" />
                  <h2 lkCardTitle class="text-base">Virtual Files ({{ files().length }})</h2>
                </div>
                <p lkCardDescription>
                  Stored in isolated <code>factory_files</code> and exported safely via
                  <code>fflate</code>.
                </p>
              </div>
              <div lkCardContent>
                @if (files().length === 0) {
                  <p class="text-sm text-muted-foreground">
                    No files yet. Phase 4 orchestrator turns (or the sample button above) will
                    populate this VFS.
                  </p>
                } @else {
                  <ul class="divide-y divide-border rounded-md border border-border">
                    @for (file of files(); track file.id) {
                      <li class="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                        <div class="min-w-0">
                          <div class="truncate font-mono text-xs">{{ file.path }}</div>
                          <div class="text-[11px] text-muted-foreground">
                            {{ file.language }} · {{ file.astStatus }} ·
                            {{ file.verified ? 'verified' : 'unverified' }}
                          </div>
                        </div>
                        <button
                          lkButton
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          class="text-muted-foreground hover:text-destructive"
                          [attr.aria-label]="'Delete ' + file.path"
                          (click)="deleteFile(file.path)"
                        >
                          <lk-icon [icon]="TrashIcon" size="xs" />
                        </button>
                      </li>
                    }
                  </ul>
                }
              </div>
            </div>

            <div lkCard>
              <div lkCardHeader>
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="HistoryIcon" class="size-4 text-primary" />
                  <h2 lkCardTitle class="text-base">
                    Checkpoints ({{ checkpoints().length }})
                  </h2>
                </div>
                <p lkCardDescription>
                  Durable phase state snapshots persisted in <code>factory_checkpoints</code>.
                </p>
              </div>
              <div lkCardContent>
                @if (checkpoints().length === 0) {
                  <p class="text-sm text-muted-foreground">No checkpoints recorded yet.</p>
                } @else {
                  <ul class="divide-y divide-border rounded-md border border-border">
                    @for (cp of checkpoints(); track cp.id) {
                      <li class="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div>
                          <div class="font-medium">{{ cp.phase }}</div>
                          <div class="text-muted-foreground">
                            {{ cp.nodeId ? 'Node: ' + cp.nodeId : 'Phase snapshot' }}
                          </div>
                        </div>
                        <span class="text-muted-foreground tabular-nums">
                          {{ formatTime(cp.createdAt) }}
                        </span>
                      </li>
                    }
                  </ul>
                }
              </div>
            </div>
          </div>
        }
      </div>
    </div>
  `,
})
export class FactoryWorkspacePageComponent implements OnInit, CanDeactivateFactoryWorkspace {
  private readonly route = inject(ActivatedRoute);
  private readonly persistence = inject(FactoryPersistenceService);
  private readonly toast = inject(LkToastService);

  protected readonly ArrowLeftIcon = LucideArrowLeft;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly FileCodeIcon = LucideFileCode2;
  protected readonly HistoryIcon = LucideHistory;
  protected readonly PlusIcon = LucidePlus;
  protected readonly TrashIcon = LucideTrash2;

  protected readonly project = signal<FactoryProject | null>(null);
  protected readonly files = signal<readonly FactoryFileRecord[]>([]);
  protected readonly checkpoints = signal<readonly FactoryCheckpointRecord[]>([]);
  protected readonly isLoading = signal<boolean>(true);
  protected readonly isRunActive = signal<boolean>(false);

  protected readonly phaseLabel = computed(() => {
    const p = this.project();
    return p ? (FACTORY_PHASE_LABELS[p.currentPhase] ?? p.currentPhase) : '';
  });

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      void this.loadProject(id);
    } else {
      this.isLoading.set(false);
    }
  }

  canDeactivateFactory(): boolean {
    if (!this.isRunActive()) return true;
    return typeof window === 'undefined'
      ? true
      : window.confirm(
          'A Software Factory turn is currently running. Leave this workspace anyway?',
        );
  }

  protected async addSampleFile(): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    const now = Date.now();
    await this.persistence.upsertFile({
      id: nanoid(12),
      projectId: proj.id,
      path: 'README.md',
      language: 'markdown',
      content: `# ${proj.title}\n\n${proj.brief}\n`,
      astStatus: 'valid',
      verified: false,
      updatedAt: now,
    });
    this.files.set(await this.persistence.listFiles(proj.id));
    this.toast.success('Saved README.md to project VFS.');
  }

  protected async deleteFile(path: string): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    await this.persistence.deleteFile(proj.id, path);
    this.files.set(await this.persistence.listFiles(proj.id));
  }

  protected async saveCheckpoint(): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    await this.persistence.saveCheckpoint({
      id: nanoid(12),
      projectId: proj.id,
      phase: proj.currentPhase,
      nodeId: null,
      state: { fileCount: this.files().length, status: proj.status },
      createdAt: Date.now(),
    });
    this.checkpoints.set(await this.persistence.listCheckpoints(proj.id));
    this.toast.success('Checkpoint saved.');
  }

  protected async exportZip(): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    try {
      const { filename, bytes } = await this.persistence.exportProjectZip(proj.id, {
        includeMetadata: true,
      });
      triggerFactoryZipDownload(bytes, filename);
      this.toast.success(`Exported ${filename}.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to export project ZIP.');
    }
  }

  protected formatTime(ts: number): string {
    try {
      return new Date(ts).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }

  private async loadProject(id: string): Promise<void> {
    this.isLoading.set(true);
    try {
      const [proj, files, checkpoints] = await Promise.all([
        this.persistence.getProject(id),
        this.persistence.listFiles(id),
        this.persistence.listCheckpoints(id),
      ]);
      this.project.set(proj);
      this.files.set(files);
      this.checkpoints.set(checkpoints);
    } catch (err) {
      console.error('[FactoryWorkspacePage] Failed to load project:', err);
      this.project.set(null);
    } finally {
      this.isLoading.set(false);
    }
  }
}
