import { DatePipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideAlertTriangle,
  LucideArchive,
  LucideCheckCircle2,
  LucideDownload,
  LucideFileJson,
  LucideShieldAlert,
  LucideUpload,
} from '@lucide/angular';
import { LkAlert, LkAlertDescription, LkAlertTitle } from '../../components/ui/alert';
import { LkBadge } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import {
  LkCard,
  LkCardContent,
  LkCardDescription,
  LkCardFooter,
  LkCardHeader,
  LkCardTitle,
} from '../../components/ui/card';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkProgress } from '../../components/ui/progress';
import {
  LkTabs,
  LkTabsContent,
  LkTabsList,
  LkTabsTrigger,
} from '../../components/ui/tabs';
import {
  ALL_BACKUP_CATEGORIES,
  type BackupCategory,
  type ParsedBackupPreview,
  type RestoreMode,
  type RestoreSummary,
} from '../../services/backup.types';
import { BackupService, type LocalBackupSummary } from '../../services/backup.service';
import { LkToastService } from '../../services/toast.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import { ReplaceRestoreAlertDialogComponent } from './replace-restore-alert-dialog.component';

const CATEGORY_LABELS: Record<BackupCategory, string> = {
  chats: 'Chats',
  knowledgeBase: 'Knowledge Base',
  memory: 'MemGPT Memory',
  lab: 'Agent Laboratory',
  classroom: '2D Classroom',
  settings: 'Settings & Theme',
  usage: 'Usage Analytics',
};

@Component({
  selector: 'app-backup-page',
  imports: [
    DatePipe,
    RouterLink,
    ChatHeaderComponent,
    ReplaceRestoreAlertDialogComponent,
    LkAlert,
    LkAlertTitle,
    LkAlertDescription,
    LkBadge,
    LkButton,
    LkCard,
    LkCardHeader,
    LkCardTitle,
    LkCardDescription,
    LkCardContent,
    LkCardFooter,
    LkIcon,
    LkProgress,
    LkTabs,
    LkTabsList,
    LkTabsTrigger,
    LkTabsContent,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Backup & Restore" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex max-w-4xl flex-col gap-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <h1 class="text-2xl font-semibold tracking-tight">Backup &amp; Restore</h1>
            <p class="text-sm text-muted-foreground">
              Export your local BuddhiAI data to a versioned JSON file or restore from an existing
              backup. Everything stays on your device.
            </p>
          </div>
          <a routerLink="/app/settings" lkButton variant="outline" size="sm">
            Back to Settings
          </a>
        </div>

        <div class="sr-only" role="status" aria-live="polite">{{ statusAnnouncement() }}</div>

        <lk-tabs [(value)]="activeTab" class="w-full">
          <lk-tabs-list>
            <button lkTabsTrigger value="backup" data-testid="tab-backup">Backup</button>
            <button lkTabsTrigger value="restore" data-testid="tab-restore">Restore</button>
          </lk-tabs-list>

          <lk-tabs-content value="backup" class="mt-4">
            <div lkCard data-testid="backup-export-card">
              <div lkCardHeader>
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <lk-icon [icon]="ArchiveIcon" class="size-4 text-primary" aria-hidden="true" />
                    <h2 lkCardTitle class="text-base">Create Local Backup</h2>
                  </div>
                  <button
                    lkButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid="toggle-all-export-btn"
                    (click)="toggleAllExportCategories()"
                  >
                    {{ allExportSelected() ? 'Deselect all' : 'Select all' }}
                  </button>
                </div>
                <p lkCardDescription>
                  Choose which categories to include in your backup archive. Cached model weights
                  are excluded to keep files portable.
                </p>
              </div>

              <div lkCardContent class="space-y-4">
                <lk-alert variant="default" data-testid="hf-token-excluded-notice">
                  <lk-icon [icon]="ShieldAlertIcon" class="size-4" aria-hidden="true" />
                  <div lkAlertTitle>Credentials are never exported</div>
                  <div lkAlertDescription>
                    Your Hugging Face access token (<code>HF_TOKEN</code>) is excluded from all
                    backups and will never be overwritten during restore.
                  </div>
                </lk-alert>

                <fieldset class="space-y-3">
                  <legend class="sr-only">Backup categories</legend>

                  <label
                    class="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-muted/40"
                  >
                    <input
                      type="checkbox"
                      class="accent-primary mt-0.5 size-4 rounded border-input focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      [checked]="exportCategories().chats"
                      (change)="toggleExportCategory('chats', $any($event.target).checked)"
                      data-testid="export-cat-chats"
                    />
                    <div class="flex flex-1 flex-wrap items-center justify-between gap-2">
                      <div>
                        <div class="text-sm font-medium">Chats</div>
                        <div class="text-xs text-muted-foreground">
                          Conversation threads, messages, traces, and compacted summaries.
                        </div>
                      </div>
                      <span lkBadge variant="secondary" data-testid="local-count-chats">
                        {{ localSummary()?.counts?.chats ?? 0 }} threads
                      </span>
                    </div>
                  </label>

                  <label
                    class="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-muted/40"
                  >
                    <input
                      type="checkbox"
                      class="accent-primary mt-0.5 size-4 rounded border-input focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      [checked]="exportCategories().knowledgeBase"
                      (change)="toggleExportCategory('knowledgeBase', $any($event.target).checked)"
                      data-testid="export-cat-kb"
                    />
                    <div class="flex flex-1 flex-wrap items-center justify-between gap-2">
                      <div>
                        <div class="text-sm font-medium">Knowledge Base</div>
                        <div class="text-xs text-muted-foreground">
                          Indexed documents, parent sections, chunks, and vector embeddings.
                        </div>
                      </div>
                      <span lkBadge variant="secondary" data-testid="local-count-kb">
                        {{ localSummary()?.counts?.knowledgeDocuments ?? 0 }} docs
                      </span>
                    </div>
                  </label>

                  <label
                    class="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-muted/40"
                  >
                    <input
                      type="checkbox"
                      class="accent-primary mt-0.5 size-4 rounded border-input focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      [checked]="exportCategories().settings"
                      (change)="toggleExportCategory('settings', $any($event.target).checked)"
                      data-testid="export-cat-settings"
                    />
                    <div class="flex flex-1 flex-wrap items-center justify-between gap-2">
                      <div>
                        <div class="text-sm font-medium">Settings &amp; Theme</div>
                        <div class="text-xs text-muted-foreground">
                          Persona, humanizer, model overrides, experimental toggles, and theme
                          preferences (excludes <code>HF_TOKEN</code>).
                        </div>
                      </div>
                      <span lkBadge variant="secondary">Configured</span>
                    </div>
                  </label>

                  <label
                    class="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-muted/40"
                  >
                    <input
                      type="checkbox"
                      class="accent-primary mt-0.5 size-4 rounded border-input focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      [checked]="exportCategories().usage"
                      (change)="toggleExportCategory('usage', $any($event.target).checked)"
                      data-testid="export-cat-usage"
                    />
                    <div class="flex flex-1 flex-wrap items-center justify-between gap-2">
                      <div>
                        <div class="text-sm font-medium">Usage Analytics</div>
                        <div class="text-xs text-muted-foreground">
                          Local token counts, request latency, and model usage history.
                        </div>
                      </div>
                      <span lkBadge variant="secondary" data-testid="local-count-usage">
                        {{ localSummary()?.counts?.usageEvents ?? 0 }} events
                      </span>
                    </div>
                  </label>
                </fieldset>

                @if (exportProgress() !== null) {
                  <div class="space-y-1.5">
                    <div class="flex justify-between text-xs text-muted-foreground">
                      <span>Preparing backup archive...</span>
                      <span>{{ exportProgress() }}%</span>
                    </div>
                    <lk-progress
                      [value]="exportProgress() ?? 0"
                      aria-label="Backup export progress"
                    />
                  </div>
                }

                @if (exportError(); as err) {
                  <lk-alert variant="destructive" role="alert" data-testid="export-error-alert">
                    <lk-icon [icon]="AlertTriangleIcon" class="size-4" aria-hidden="true" />
                    <div lkAlertTitle>Export failed</div>
                    <div lkAlertDescription>{{ err }}</div>
                  </lk-alert>
                }
              </div>

              <div lkCardFooter class="flex flex-wrap items-center justify-between gap-3">
                <span class="text-xs text-muted-foreground">
                  {{ selectedExportCount() }} of 4 categories selected
                </span>
                <button
                  lkButton
                  type="button"
                  [disabled]="!canDownload()"
                  (click)="onDownloadBackup()"
                  data-testid="download-backup-btn"
                >
                  <lk-icon [icon]="DownloadIcon" class="size-4" aria-hidden="true" />
                  <span>{{ isExporting() ? 'Exporting...' : 'Download Backup' }}</span>
                </button>
              </div>
            </div>
          </lk-tabs-content>

          <lk-tabs-content value="restore" class="mt-4 space-y-6">
            <div lkCard data-testid="backup-restore-upload-card">
              <div lkCardHeader>
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="UploadIcon" class="size-4 text-primary" aria-hidden="true" />
                  <h2 lkCardTitle class="text-base">Select Backup File</h2>
                </div>
                <p lkCardDescription>
                  Upload a <code>.json</code> backup file exported from BuddhiAI to preview its
                  contents before restoring.
                </p>
              </div>

              <div lkCardContent class="space-y-4">
                <div
                  class="flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-border p-6 text-center transition-colors"
                  [class.border-primary]="isDragOver()"
                  [class.bg-primary/5]="isDragOver()"
                  (dragover)="onDragOver($event)"
                  (dragleave)="onDragLeave($event)"
                  (drop)="onDrop($event)"
                >
                  <lk-icon
                    [icon]="FileJsonIcon"
                    class="size-8 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div class="space-y-1">
                    <p class="text-sm font-medium">
                      {{ selectedFileName() ?? 'Drop a BuddhiAI backup .json file here' }}
                    </p>
                    <p class="text-xs text-muted-foreground">
                      Maximum file size: 50 MB. Schema is validated before any changes are made.
                    </p>
                  </div>
                  <label
                    lkButton
                    variant="outline"
                    size="sm"
                    class="cursor-pointer"
                    for="backup-file-input"
                  >
                    Choose Backup File
                    <input
                      id="backup-file-input"
                      type="file"
                      accept=".json,application/json"
                      class="sr-only"
                      data-testid="backup-file-input"
                      (change)="onFileInputChange($event)"
                    />
                  </label>
                </div>

                @if (parseError(); as err) {
                  <lk-alert variant="destructive" role="alert" data-testid="restore-parse-error">
                    <lk-icon [icon]="AlertTriangleIcon" class="size-4" aria-hidden="true" />
                    <div lkAlertTitle>Invalid backup file</div>
                    <div lkAlertDescription>{{ err }}</div>
                  </lk-alert>
                }
              </div>
            </div>

            @if (parsedBackup(); as preview) {
              <div lkCard data-testid="backup-preview-card">
                <div lkCardHeader>
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                      <h2 lkCardTitle class="text-base">Backup Preview &amp; Restore Options</h2>
                      <span lkBadge variant="secondary">v{{ preview.version }}</span>
                    </div>
                    <span class="text-xs text-muted-foreground">
                      Exported {{ preview.exportedAt | date: 'medium' }}
                    </span>
                  </div>
                  @if (hasAnyExistingDataInSelection()) {
                    <div class="pt-1">
                      <span lkBadge variant="outline" data-testid="existing-data-badge">
                        Existing local data detected
                      </span>
                    </div>
                  }
                </div>

                <div lkCardContent class="space-y-5">
                  <fieldset class="space-y-2.5">
                    <legend class="text-sm font-medium">Categories to restore</legend>

                    <label
                      class="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
                      [class.opacity-50]="!preview.availableCategories.chats"
                    >
                      <span class="flex items-center gap-3">
                        <input
                          type="checkbox"
                          class="accent-primary size-4 rounded border-input"
                          [disabled]="!preview.availableCategories.chats"
                          [checked]="restoreCategories().chats"
                          (change)="toggleRestoreCategory('chats', $any($event.target).checked)"
                          data-testid="restore-cat-chats"
                        />
                        <span class="text-sm font-medium">Chats</span>
                      </span>
                      <span lkBadge variant="secondary" data-testid="preview-count-chats">
                        {{ preview.counts.chats }} threads
                      </span>
                    </label>

                    <label
                      class="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
                      [class.opacity-50]="!preview.availableCategories.knowledgeBase"
                    >
                      <span class="flex items-center gap-3">
                        <input
                          type="checkbox"
                          class="accent-primary size-4 rounded border-input"
                          [disabled]="!preview.availableCategories.knowledgeBase"
                          [checked]="restoreCategories().knowledgeBase"
                          (change)="
                            toggleRestoreCategory('knowledgeBase', $any($event.target).checked)
                          "
                          data-testid="restore-cat-kb"
                        />
                        <span class="text-sm font-medium">Knowledge Base</span>
                      </span>
                      <span lkBadge variant="secondary" data-testid="preview-count-kb">
                        {{ preview.counts.knowledgeDocuments }} docs ({{
                          preview.counts.knowledgeChunks
                        }}
                        chunks)
                      </span>
                    </label>

                    <label
                      class="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
                      [class.opacity-50]="!preview.availableCategories.settings"
                    >
                      <span class="flex items-center gap-3">
                        <input
                          type="checkbox"
                          class="accent-primary size-4 rounded border-input"
                          [disabled]="!preview.availableCategories.settings"
                          [checked]="restoreCategories().settings"
                          (change)="toggleRestoreCategory('settings', $any($event.target).checked)"
                          data-testid="restore-cat-settings"
                        />
                        <span class="text-sm font-medium">Settings &amp; Theme</span>
                      </span>
                      <span lkBadge variant="secondary">
                        {{ preview.availableCategories.settings ? 'Included' : 'Not in backup' }}
                      </span>
                    </label>

                    <label
                      class="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
                      [class.opacity-50]="!preview.availableCategories.usage"
                    >
                      <span class="flex items-center gap-3">
                        <input
                          type="checkbox"
                          class="accent-primary size-4 rounded border-input"
                          [disabled]="!preview.availableCategories.usage"
                          [checked]="restoreCategories().usage"
                          (change)="toggleRestoreCategory('usage', $any($event.target).checked)"
                          data-testid="restore-cat-usage"
                        />
                        <span class="text-sm font-medium">Usage Analytics</span>
                      </span>
                      <span lkBadge variant="secondary" data-testid="preview-count-usage">
                        {{ preview.counts.usageEvents }} events
                      </span>
                    </label>
                  </fieldset>

                  <fieldset class="space-y-2.5">
                    <legend class="text-sm font-medium">Restore mode</legend>

                    <label
                      class="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-muted/40"
                    >
                      <input
                        type="radio"
                        name="restore-mode"
                        value="merge"
                        class="accent-primary mt-0.5 size-4"
                        [checked]="restoreMode() === 'merge'"
                        (change)="restoreMode.set('merge')"
                        data-testid="restore-mode-merge"
                      />
                      <div>
                        <div class="text-sm font-medium">Merge with existing data (Safe default)</div>
                        <div class="text-xs text-muted-foreground">
                          Keeps existing local records and adds non-conflicting items from the
                          backup.
                        </div>
                      </div>
                    </label>

                    <label
                      class="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-muted/40"
                    >
                      <input
                        type="radio"
                        name="restore-mode"
                        value="replace"
                        class="accent-primary mt-0.5 size-4"
                        [checked]="restoreMode() === 'replace'"
                        (change)="restoreMode.set('replace')"
                        data-testid="restore-mode-replace"
                      />
                      <div>
                        <div class="text-sm font-medium">Replace existing data</div>
                        <div class="text-xs text-muted-foreground">
                          Clears selected local categories before importing backup data. Existing
                          <code>HF_TOKEN</code> is preserved.
                        </div>
                      </div>
                    </label>
                  </fieldset>

                  @if (restoreMode() === 'replace') {
                    <lk-alert variant="destructive" data-testid="replace-warning-alert">
                      <lk-icon [icon]="AlertTriangleIcon" class="size-4" aria-hidden="true" />
                      <div lkAlertTitle>Destructive replace selected</div>
                      <div lkAlertDescription>
                        Existing local records in {{ selectedRestoreCategoryLabels().join(', ') }}
                        will be deleted before restoring. You will be asked to confirm.
                      </div>
                    </lk-alert>
                  }

                  @if (restoreError(); as err) {
                    <lk-alert variant="destructive" role="alert" data-testid="restore-error-alert">
                      <lk-icon [icon]="AlertTriangleIcon" class="size-4" aria-hidden="true" />
                      <div lkAlertTitle>Restore failed</div>
                      <div lkAlertDescription>{{ err }}</div>
                    </lk-alert>
                  }

                  @if (restoreResult(); as summary) {
                    <lk-alert
                      [variant]="summary.hasErrors ? 'destructive' : 'default'"
                      data-testid="restore-result-alert"
                    >
                      <lk-icon [icon]="CheckCircleIcon" class="size-4" aria-hidden="true" />
                      <div lkAlertTitle>
                        {{ summary.hasErrors ? 'Restore completed with errors' : 'Restore complete' }}
                      </div>
                      <div lkAlertDescription>
                        <ul class="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                          @for (outcome of summary.outcomes; track outcome.category) {
                            <li>
                              {{ labelFor(outcome.category) }}:
                              @if (outcome.status === 'restored') {
                                restored {{ outcome.restoredCount }} item(s)
                              } @else if (outcome.status === 'skipped') {
                                skipped (not in backup)
                              } @else {
                                failed ({{ outcome.error }})
                              }
                            </li>
                          }
                        </ul>
                      </div>
                    </lk-alert>
                  }
                </div>

                <div lkCardFooter class="flex justify-end">
                  <button
                    lkButton
                    type="button"
                    [variant]="restoreMode() === 'replace' ? 'destructive' : 'default'"
                    [disabled]="!canRestore()"
                    (click)="onRestoreClick()"
                    data-testid="restore-backup-btn"
                  >
                    {{ isRestoring() ? 'Restoring...' : 'Restore Backup' }}
                  </button>
                </div>
              </div>
            }
          </lk-tabs-content>
        </lk-tabs>
      </div>
    </div>

    <app-replace-restore-alert-dialog
      [(open)]="replaceConfirmOpen"
      [categoryLabels]="selectedRestoreCategoryLabels()"
      (confirmReplace)="executeRestore()"
    />
  `,
})
export class BackupPageComponent implements OnInit {
  private readonly backupService = inject(BackupService);
  private readonly toast = inject(LkToastService);

  protected readonly ArchiveIcon = LucideArchive;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly UploadIcon = LucideUpload;
  protected readonly FileJsonIcon = LucideFileJson;
  protected readonly AlertTriangleIcon = LucideAlertTriangle;
  protected readonly ShieldAlertIcon = LucideShieldAlert;
  protected readonly CheckCircleIcon = LucideCheckCircle2;

  protected readonly activeTab = signal<string>('backup');
  protected readonly statusAnnouncement = signal<string>('');
  protected readonly localSummary = signal<LocalBackupSummary | null>(null);

  protected readonly exportCategories = signal<Record<BackupCategory, boolean>>({
    chats: true,
    knowledgeBase: true,
    memory: true,
    lab: true,
    classroom: true,
    settings: true,
    usage: true,
  });
  protected readonly isExporting = signal<boolean>(false);
  protected readonly exportProgress = signal<number | null>(null);
  protected readonly exportError = signal<string | null>(null);

  protected readonly selectedExportCount = computed(
    () => ALL_BACKUP_CATEGORIES.filter((k) => this.exportCategories()[k]).length,
  );
  protected readonly allExportSelected = computed(
    () => this.selectedExportCount() === ALL_BACKUP_CATEGORIES.length,
  );
  protected readonly canDownload = computed(
    () => !this.isExporting() && this.selectedExportCount() > 0,
  );

  protected readonly isDragOver = signal<boolean>(false);
  protected readonly selectedFileName = signal<string | null>(null);
  protected readonly parseError = signal<string | null>(null);
  protected readonly parsedBackup = signal<ParsedBackupPreview | null>(null);
  protected readonly restoreCategories = signal<Record<BackupCategory, boolean>>({
    chats: false,
    knowledgeBase: false,
    memory: false,
    lab: false,
    classroom: false,
    settings: false,
    usage: false,
  });
  protected readonly restoreMode = signal<RestoreMode>('merge');
  protected readonly replaceConfirmOpen = signal<boolean>(false);
  protected readonly isRestoring = signal<boolean>(false);
  protected readonly restoreError = signal<string | null>(null);
  protected readonly restoreResult = signal<RestoreSummary | null>(null);

  protected readonly selectedRestoreCategoryLabels = computed(() =>
    ALL_BACKUP_CATEGORIES.filter((k) => this.restoreCategories()[k]).map((k) => CATEGORY_LABELS[k]),
  );
  protected readonly canRestore = computed(
    () =>
      !this.isRestoring() &&
      this.parsedBackup() !== null &&
      this.selectedRestoreCategoryLabels().length > 0,
  );
  protected readonly hasAnyExistingDataInSelection = computed(() => {
    const summary = this.localSummary();
    if (!summary) return false;
    return ALL_BACKUP_CATEGORIES.some(
      (k) => this.restoreCategories()[k] && summary.hasExistingData[k],
    );
  });

  ngOnInit(): void {
    void this.refreshLocalSummary();
  }

  protected labelFor(category: BackupCategory): string {
    return CATEGORY_LABELS[category];
  }

  protected toggleExportCategory(category: BackupCategory, checked: boolean): void {
    this.exportCategories.update((prev) => ({ ...prev, [category]: checked }));
  }

  protected toggleAllExportCategories(): void {
    const next = !this.allExportSelected();
    this.exportCategories.set({
      chats: next,
      knowledgeBase: next,
      memory: next,
      lab: next,
      classroom: next,
      settings: next,
      usage: next,
    });
  }

  protected async onDownloadBackup(): Promise<void> {
    this.isExporting.set(true);
    this.exportError.set(null);
    this.exportProgress.set(0);

    try {
      await this.backupService.downloadBackup(this.exportCategories(), (pct) => {
        this.exportProgress.set(pct);
      });
      this.toast.success('Backup downloaded.');
      this.statusAnnouncement.set('Backup archive downloaded.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create backup.';
      this.exportError.set(msg);
      this.toast.error(msg);
    } finally {
      this.isExporting.set(false);
      this.exportProgress.set(null);
    }
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(true);
  }

  protected onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void this.handleSelectedFile(file);
    }
  }

  protected onFileInputChange(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (file) {
      void this.handleSelectedFile(file);
    }
  }

  protected toggleRestoreCategory(category: BackupCategory, checked: boolean): void {
    this.restoreCategories.update((prev) => ({ ...prev, [category]: checked }));
  }

  protected onRestoreClick(): void {
    if (!this.canRestore()) return;
    if (this.restoreMode() === 'replace') {
      this.replaceConfirmOpen.set(true);
      return;
    }
    void this.executeRestore();
  }

  protected async executeRestore(): Promise<void> {
    const preview = this.parsedBackup();
    if (!preview) return;

    this.isRestoring.set(true);
    this.restoreError.set(null);
    this.restoreResult.set(null);

    try {
      const summary = await this.backupService.restoreBackup(
        preview.archive,
        this.restoreCategories(),
        this.restoreMode(),
      );
      this.restoreResult.set(summary);
      await this.refreshLocalSummary();

      if (summary.hasErrors) {
        this.toast.error('Restore completed with errors.');
        this.statusAnnouncement.set('Restore completed with some errors.');
      } else {
        this.toast.success('Backup restored successfully.');
        this.statusAnnouncement.set('Backup restored successfully.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to restore backup.';
      this.restoreError.set(msg);
      this.toast.error(msg);
    } finally {
      this.isRestoring.set(false);
    }
  }

  private async handleSelectedFile(file: File): Promise<void> {
    this.selectedFileName.set(file.name);
    this.parseError.set(null);
    this.parsedBackup.set(null);
    this.restoreResult.set(null);
    this.restoreError.set(null);

    try {
      const preview = await this.backupService.parseBackupFile(file);
      this.parsedBackup.set(preview);
      this.restoreCategories.set({ ...preview.availableCategories });
      this.statusAnnouncement.set(`Loaded backup preview from ${file.name}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to parse backup file.';
      this.parseError.set(msg);
    }
  }

  private async refreshLocalSummary(): Promise<void> {
    try {
      const summary = await this.backupService.getLocalSummary();
      this.localSummary.set(summary);
    } catch {
      // Ignore background count refresh errors.
    }
  }
}
