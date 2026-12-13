import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideAlertCircle,
  LucideArrowLeft,
  LucideBookOpen,
  LucideCheckCircle2,
  LucideDatabase,
  LucideFileText,
  LucideLoader2,
  LucideSearch,
  LucideTrash2,
  LucideUploadCloud,
} from '@lucide/angular';
import { LkAlert, LkAlertDescription, LkAlertTitle } from '../../components/ui/alert';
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
import { LkMessageResponse } from '../../components/ui/message';
import {
  LkPagination,
  LkPaginationContent,
  LkPaginationItem,
  LkPaginationLink,
  LkPaginationNext,
  LkPaginationPrevious,
} from '../../components/ui/pagination';
import { LkProgress } from '../../components/ui/progress';
import { LkTabs, LkTabsContent, LkTabsList, LkTabsTrigger } from '../../components/ui/tabs';
import { KnowledgeBaseService } from '../../services/rag/knowledge-base.service';
import type {
  IngestionStage,
  KnowledgeDocument,
  ParentSectionInput,
} from '../../services/rag/knowledge-base.types';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import {
  LkTooltip,
  LkTooltipContent,
  LkTooltipProvider,
  LkTooltipTrigger,
} from '../../components/ui/tooltip';

const PAGE_SIZE = 10;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exp;
  return `${value >= 10 || exp === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exp]}`;
}

@Component({
  selector: 'app-knowledge-base-page',
  imports: [
    ChatHeaderComponent,
    LkAlert,
    LkAlertTitle,
    LkAlertDescription,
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
    LkMessageResponse,
    LkPagination,
    LkPaginationContent,
    LkPaginationItem,
    LkPaginationLink,
    LkPaginationNext,
    LkPaginationPrevious,
    LkProgress,
    LkTabs,
    LkTabsList,
    LkTabsTrigger,
    LkTabsContent,
    LkTooltip,
    LkTooltipProvider,
    LkTooltipTrigger,
    LkTooltipContent,
    RouterLink,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Knowledge Base" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex max-w-5xl flex-col gap-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <h1 class="text-2xl font-semibold tracking-tight">Knowledge Base</h1>
            <p class="text-sm text-muted-foreground">
              Index local PDFs, Markdown, and text documents into PGlite using EmbeddingGemma 2 for
              hybrid search and grounded citations.
            </p>
          </div>
          <lk-badge variant="secondary" class="gap-1.5">
            <lk-icon [icon]="DatabaseIcon" class="size-3.5" aria-hidden="true" />
            <span>{{ kb.readyDocumentCount() }} indexed</span>
          </lk-badge>
        </div>

        <lk-tabs [value]="activeTab()" (valueChange)="onTabChange($event)">
          <lk-tabs-list aria-label="Knowledge Base sections">
            <button lkTabsTrigger value="upload">Upload &amp; Pipeline</button>
            <button lkTabsTrigger value="documents">
              Documents ({{ totalCount() }})
            </button>
          </lk-tabs-list>

          <!-- Tab 1: Upload & Ingestion Pipeline -->
          <lk-tabs-content value="upload" class="mt-4 space-y-6">
            @if (validationError()) {
              <lk-alert variant="destructive" role="alert">
                <lk-icon [icon]="AlertCircleIcon" class="size-4" aria-hidden="true" />
                <lk-alert-title>Cannot process batch</lk-alert-title>
                <lk-alert-description>{{ validationError() }}</lk-alert-description>
              </lk-alert>
            }

            <lk-card>
              <lk-card-header>
                <lk-card-title>Upload Documents</lk-card-title>
                <lk-card-description>
                  Select up to 5 files (PDF, Markdown, or Text) totaling at most 25 MB. Processing
                  continues in the background if you navigate within the app.
                </lk-card-description>
              </lk-card-header>
              <lk-card-content>
                <div
                  class="flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-border bg-muted/20 px-6 py-10 text-center transition-colors"
                  [class.border-primary]="isDragOver()"
                  [class.bg-primary/5]="isDragOver()"
                  (dragover)="onDragOver($event)"
                  (dragleave)="onDragLeave($event)"
                  (drop)="onDrop($event)"
                >
                  <lk-icon
                    [icon]="UploadCloudIcon"
                    class="size-10 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div class="space-y-1">
                    <p class="text-sm font-medium">
                      Drag and drop files here, or browse from your device
                    </p>
                    <p class="text-xs text-muted-foreground">
                      Supported: .pdf, .md, .markdown, .txt &bull; Max 5 files &bull; Max 25 MB total
                    </p>
                  </div>
                  <label
                    for="kb-file-input"
                    class="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2"
                    [class.pointer-events-none]="kb.isActive()"
                    [class.opacity-50]="kb.isActive()"
                  >
                    <input
                      #fileInput
                      id="kb-file-input"
                      type="file"
                      multiple
                      accept=".pdf,.md,.markdown,.txt"
                      class="sr-only"
                      [disabled]="kb.isActive()"
                      (change)="onFileSelected($event)"
                    />
                    <span>Select Files</span>
                  </label>
                </div>
              </lk-card-content>
            </lk-card>

            @if (kb.jobState(); as job) {
              <lk-card>
                <lk-card-header class="flex flex-row items-center justify-between gap-4">
                  <div class="space-y-1">
                    <lk-card-title class="flex items-center gap-2">
                      @if (job.isActive) {
                        <lk-icon
                          [icon]="Loader2Icon"
                          class="size-4 animate-spin text-primary"
                          aria-hidden="true"
                        />
                        <span>Indexing Pipeline Active</span>
                      } @else {
                        <lk-icon
                          [icon]="CheckCircle2Icon"
                          class="size-4 text-emerald-600 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                        <span>Pipeline Completed</span>
                      }
                    </lk-card-title>
                    <lk-card-description>
                      Overall progress: {{ job.overallProgress }}%
                    </lk-card-description>
                  </div>
                  @if (!job.isActive) {
                    <button lkButton type="button" variant="outline" size="sm" (click)="kb.clearCompletedJob()">
                      Clear
                    </button>
                  }
                </lk-card-header>
                <lk-card-content class="space-y-4">
                  <lk-progress
                    [value]="job.overallProgress"
                    aria-label="Overall ingestion progress"
                  />

                  <div class="sr-only" role="status" aria-live="polite">
                    {{ pipelineStatusAnnouncement() }}
                  </div>

                  <ul class="space-y-3" aria-label="File ingestion statuses">
                    @for (file of job.files; track file.fileId) {
                      <li class="rounded-md border border-border bg-card p-3">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <div class="flex min-w-0 items-center gap-2">
                            <lk-icon
                              [icon]="FileTextIcon"
                              class="size-4 shrink-0 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <span class="truncate text-sm font-medium">{{ file.filename }}</span>
                            <span class="text-xs text-muted-foreground">
                              ({{ formatSize(file.sizeBytes) }})
                            </span>
                          </div>
                          <lk-badge [variant]="stageBadgeVariant(file.stage)">
                            {{ stageLabel(file.stage) }}
                          </lk-badge>
                        </div>

                        <div class="mt-2 space-y-1">
                          <lk-progress
                            [value]="file.progressPercent"
                            [attr.aria-label]="'Progress for ' + file.filename"
                          />
                          <div class="flex justify-between text-xs text-muted-foreground">
                            <span>
                              @if (file.chunkCount > 0) {
                                Embedded {{ file.embeddedChunks }} / {{ file.chunkCount }} chunks
                              } @else {
                                {{ stageLabel(file.stage) }}
                              }
                            </span>
                            <span>{{ file.progressPercent }}%</span>
                          </div>
                          @if (file.errorMessage) {
                            <p class="text-xs text-destructive" role="alert">
                              {{ file.errorMessage }}
                            </p>
                          }
                        </div>
                      </li>
                    }
                  </ul>
                </lk-card-content>
              </lk-card>
            }
          </lk-tabs-content>

          <!-- Tab 2: Documents Table -->
          <lk-tabs-content value="documents" class="mt-4 space-y-4">
            <div class="sr-only" role="status" aria-live="polite">
              {{ viewerAnnouncement() }}
            </div>

            @if (activeDocId()) {
              <div class="space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                  <button
                    id="kb-viewer-back"
                    lkButton
                    type="button"
                    variant="outline"
                    size="sm"
                    (click)="closeDocumentViewer()"
                  >
                    <lk-icon [icon]="ArrowLeftIcon" class="size-4" aria-hidden="true" />
                    Back to Documents
                  </button>

                  @if (viewerDocument(); as doc) {
                    <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{{ doc.filename }}</span>
                      <span aria-hidden="true">·</span>
                      <span>{{ formatSize(doc.sizeBytes) }}</span>
                      <span aria-hidden="true">·</span>
                      <span>{{ viewerSections().length }} sections</span>
                    </div>
                  }
                </div>

                @if (isLoadingViewer()) {
                  <div class="flex items-center gap-2 rounded-lg border border-border p-8 text-sm text-muted-foreground">
                    <lk-icon [icon]="Loader2Icon" class="size-4 animate-spin" aria-hidden="true" />
                    <span>Loading document sections...</span>
                  </div>
                } @else if (viewerError(); as err) {
                  <lk-alert variant="destructive" role="alert">
                    <lk-icon [icon]="AlertCircleIcon" class="size-4" aria-hidden="true" />
                    <lk-alert-title>Unable to open document</lk-alert-title>
                    <lk-alert-description>{{ err }}</lk-alert-description>
                  </lk-alert>
                } @else if (viewerDocument(); as doc) {
                  <div class="space-y-4">
                    <div class="space-y-1">
                      <h2
                        id="kb-viewer-heading"
                        tabindex="-1"
                        class="text-xl font-semibold tracking-tight focus:outline-none"
                      >
                        {{ doc.title }}
                      </h2>
                      @if (viewerNote(); as note) {
                        <p class="text-xs text-muted-foreground">{{ note }}</p>
                      }
                    </div>

                    @if (viewerSections().length === 0) {
                      <div class="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                        No parsed sections are stored for this document.
                      </div>
                    } @else {
                      <div class="space-y-4">
                        @for (section of viewerSections(); track section.id) {
                          <article
                            [id]="'kb-section-' + section.id"
                            tabindex="-1"
                            [attr.aria-current]="highlightedSectionId() === section.id ? 'location' : null"
                            [class]="
                              highlightedSectionId() === section.id
                                ? 'rounded-lg border border-primary bg-primary/5 p-5 ring-2 ring-primary/40 focus:outline-none'
                                : 'rounded-lg border border-border bg-card p-5 focus:outline-none'
                            "
                          >
                            <header class="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
                              <h3 class="text-sm font-semibold text-foreground">
                                {{ section.headingPath || 'Section ' + (section.sectionOrder + 1) }}
                              </h3>
                              <lk-badge variant="secondary">
                                {{
                                  section.pageStart === section.pageEnd
                                    ? 'p. ' + section.pageStart
                                    : 'pp. ' + section.pageStart + '–' + section.pageEnd
                                }}
                              </lk-badge>
                            </header>
                            <lk-message-response
                              class="text-foreground/90"
                              [content]="section.content"
                            />
                          </article>
                        }
                      </div>
                    }
                  </div>
                }
              </div>
            } @else {
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="relative w-full max-w-sm">
                <label for="kb-doc-search" class="sr-only">Search uploaded documents</label>
                <lk-icon
                  [icon]="SearchIcon"
                  class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  lkInput
                  id="kb-doc-search"
                  type="search"
                  placeholder="Search documents by title or filename..."
                  class="pl-9"
                  [value]="searchQuery()"
                  (input)="onSearchInput($event)"
                />
              </div>
              <p class="text-xs text-muted-foreground" role="status" aria-live="polite">
                Showing {{ documents().length }} of {{ totalCount() }} documents
              </p>
            </div>

            @if (isLoadingDocs()) {
              <div class="rounded-lg border border-border p-8 text-center text-sm text-muted-foreground">
                Loading documents...
              </div>
            } @else if (documents().length === 0) {
              <div class="rounded-lg border border-dashed border-border p-10 text-center">
                @if (searchQuery().trim()) {
                  <p class="text-sm font-medium">No documents match "{{ searchQuery() }}"</p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    Try a different search term or clear the filter.
                  </p>
                } @else {
                  <p class="text-sm font-medium">No documents indexed yet</p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    Upload PDFs or Markdown files in the Upload &amp; Pipeline tab to get started.
                  </p>
                  <button
                    lkButton
                    type="button"
                    variant="outline"
                    size="sm"
                    class="mt-4"
                    (click)="onTabChange('upload')"
                  >
                    Go to Upload
                  </button>
                }
              </div>
            } @else {
              <div class="overflow-x-auto rounded-lg border border-border">
                <table class="w-full border-collapse text-left text-sm">
                  <thead class="bg-muted/50 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th scope="col" class="px-4 py-3 font-medium">Document</th>
                      <th scope="col" class="px-4 py-3 font-medium">Size</th>
                      <th scope="col" class="px-4 py-3 font-medium">Sections / Chunks</th>
                      <th scope="col" class="px-4 py-3 font-medium">Status</th>
                      <th scope="col" class="px-4 py-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-border bg-card">
                    @for (doc of documents(); track doc.id) {
                      <tr class="hover:bg-muted/30">
                        <td class="px-4 py-3">
                          @if (doc.status === 'ready') {
                            <a
                              [routerLink]="[]"
                              [queryParams]="{ doc: doc.id }"
                              class="rounded-sm font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              (click)="rememberViewerTrigger($event)"
                            >
                              {{ doc.title }}
                            </a>
                          } @else {
                            <div class="font-medium text-foreground">{{ doc.title }}</div>
                          }
                          <div class="text-xs text-muted-foreground">{{ doc.filename }}</div>
                        </td>
                        <td class="px-4 py-3 text-muted-foreground">
                          {{ formatSize(doc.sizeBytes) }}
                        </td>
                        <td class="px-4 py-3 text-muted-foreground">
                          {{ doc.parentCount }} sections / {{ doc.chunkCount }} chunks
                        </td>
                        <td class="px-4 py-3">
                          <lk-badge [variant]="doc.status === 'ready' ? 'secondary' : 'destructive'">
                            {{ doc.status }}
                          </lk-badge>
                        </td>
                        <td class="px-4 py-3 text-right">
                          <div class="inline-flex items-center justify-end gap-1">
                          <lk-tooltip-provider [delayDuration]="150">
                            @if (doc.status === 'ready') {
                            <lk-tooltip>
                              <button
                                lkButton
                                lkTooltipTrigger
                                type="button"
                                variant="ghost"
                                size="icon"
                                [attr.aria-label]="'Open ' + doc.title"
                                (click)="openDocumentFromList(doc, $event)"
                              >
                                <lk-icon [icon]="BookOpenIcon" class="size-4" aria-hidden="true" />
                              </button>
                              <lk-tooltip-content>Open Document</lk-tooltip-content>
                            </lk-tooltip>
                            }
                            <lk-tooltip>
                              <button
                                lkButton
                                lkTooltipTrigger
                                type="button"
                                variant="ghost"
                                size="icon"
                                [attr.aria-label]="'Delete ' + doc.title"
                                (click)="requestDelete(doc, $event)"
                              >
                                <lk-icon [icon]="Trash2Icon" class="size-4 text-destructive" aria-hidden="true" />
                              </button>
                              <lk-tooltip-content>Delete</lk-tooltip-content>
                            </lk-tooltip>
                            </lk-tooltip-provider>
                          </div>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>

              @if (totalPages() > 1) {
                <lk-pagination ariaLabel="Documents pagination">
                  <ul lkPaginationContent>
                    <li lkPaginationItem>
                      <button
                        lkPaginationPrevious
                        type="button"
                        [disabled]="currentPage() <= 1"
                        (click)="goToPage(currentPage() - 1)"
                      ></button>
                    </li>
                    @for (page of pageNumbers(); track page) {
                      <li lkPaginationItem>
                        <button
                          lkPaginationLink
                          type="button"
                          [isActive]="page === currentPage()"
                          (click)="goToPage(page)"
                        >
                          {{ page }}
                        </button>
                      </li>
                    }
                    <li lkPaginationItem>
                      <button
                        lkPaginationNext
                        type="button"
                        [disabled]="currentPage() >= totalPages()"
                        (click)="goToPage(currentPage() + 1)"
                      ></button>
                    </li>
                  </ul>
                </lk-pagination>
              }
            }
            }
          </lk-tabs-content>
        </lk-tabs>
      </div>
    </div>

    <lk-alert-dialog [open]="pendingDeleteDoc() !== null" (openChange)="onDeleteDialogOpenChange($event)">
      <lk-alert-dialog-content (keydown.escape)="onDeleteDialogOpenChange(false)">
        <lk-alert-dialog-header>
          <lk-alert-dialog-title>Delete document?</lk-alert-dialog-title>
          <lk-alert-dialog-description>
            This will permanently remove "{{ pendingDeleteDoc()?.title }}" and all of its associated
            parent sections, child chunks, and embeddings from your local Knowledge Base.
          </lk-alert-dialog-description>
        </lk-alert-dialog-header>
        <lk-alert-dialog-footer>
          <button lkAlertDialogCancel type="button" (click)="pendingDeleteDoc.set(null)">
            Cancel
          </button>
          <button
            lkAlertDialogAction
            preventClose
            type="button"
            variant="destructive"
            (click)="confirmDelete()"
          >
            Delete
          </button>
        </lk-alert-dialog-footer>
      </lk-alert-dialog-content>
    </lk-alert-dialog>
  `,
})
export class KnowledgeBasePageComponent implements OnInit {
  protected readonly kb = inject(KnowledgeBaseService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly activeTab = signal<'upload' | 'documents'>('upload');
  readonly isDragOver = signal<boolean>(false);
  readonly validationError = signal<string | null>(null);

  readonly documents = signal<readonly KnowledgeDocument[]>([]);
  readonly totalCount = signal<number>(0);
  readonly currentPage = signal<number>(1);
  readonly searchQuery = signal<string>('');
  readonly isLoadingDocs = signal<boolean>(false);
  readonly pendingDeleteDoc = signal<KnowledgeDocument | null>(null);

  readonly activeDocId = signal<string | null>(null);
  readonly viewerDocument = signal<KnowledgeDocument | null>(null);
  readonly viewerSections = signal<readonly ParentSectionInput[]>([]);
  readonly isLoadingViewer = signal<boolean>(false);
  readonly viewerError = signal<string | null>(null);
  readonly viewerNote = signal<string | null>(null);
  readonly highlightedSectionId = signal<string | null>(null);
  readonly viewerAnnouncement = signal<string>('');

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private lastDeleteTriggerEl: HTMLElement | null = null;
  private lastViewerTriggerEl: HTMLElement | null = null;
  private viewerRequestSeq = 0;

  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalCount() / PAGE_SIZE)));
  readonly pageNumbers = computed(() =>
    Array.from({ length: this.totalPages() }, (_, idx) => idx + 1),
  );

  readonly pipelineStatusAnnouncement = computed(() => {
    const job = this.kb.jobState();
    if (!job) return '';
    return job.isActive
      ? `Ingestion in progress: ${job.overallProgress}% complete.`
      : `Ingestion finished: ${job.overallProgress}% complete.`;
  });

  protected readonly AlertCircleIcon = LucideAlertCircle;
  protected readonly ArrowLeftIcon = LucideArrowLeft;
  protected readonly BookOpenIcon = LucideBookOpen;
  protected readonly CheckCircle2Icon = LucideCheckCircle2;
  protected readonly DatabaseIcon = LucideDatabase;
  protected readonly FileTextIcon = LucideFileText;
  protected readonly Loader2Icon = LucideLoader2;
  protected readonly SearchIcon = LucideSearch;
  protected readonly Trash2Icon = LucideTrash2;
  protected readonly UploadCloudIcon = LucideUploadCloud;

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.searchTimer) clearTimeout(this.searchTimer);
    });
  }

  ngOnInit(): void {
    void this.loadDocuments();
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const docId = params.get('doc')?.trim() ?? '';
        const queryFilter = params.get('q')?.trim() ?? '';
        const pageRaw = params.get('page');
        const parsedPage = pageRaw ? Number.parseInt(pageRaw, 10) : NaN;
        const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : null;
        const section = params.get('section')?.trim() || null;

        if (docId) {
          this.activeTab.set('documents');
          void this.openDocumentViewer(docId, { page, section });
        } else if (queryFilter) {
          this.clearViewerState();
          this.activeTab.set('documents');
          this.searchQuery.set(queryFilter);
          this.currentPage.set(1);
          void this.loadDocuments();
        } else {
          this.clearViewerState();
        }
      });
  }

  rememberViewerTrigger(event: Event): void {
    this.lastViewerTriggerEl = (event.currentTarget as HTMLElement | null) ?? null;
  }

  openDocumentFromList(doc: KnowledgeDocument, event?: Event): void {
    this.lastViewerTriggerEl = (event?.currentTarget as HTMLElement | null) ?? null;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { doc: doc.id },
    });
  }

  closeDocumentViewer(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {},
    });
    this.restoreViewerFocus();
  }

  private clearViewerState(): void {
    this.viewerRequestSeq += 1;
    this.activeDocId.set(null);
    this.viewerDocument.set(null);
    this.viewerSections.set([]);
    this.isLoadingViewer.set(false);
    this.viewerError.set(null);
    this.viewerNote.set(null);
    this.highlightedSectionId.set(null);
    this.viewerAnnouncement.set('');
  }

  private async openDocumentViewer(
    docId: string,
    target: { readonly page: number | null; readonly section: string | null },
  ): Promise<void> {
    const seq = ++this.viewerRequestSeq;
    this.activeDocId.set(docId);
    this.isLoadingViewer.set(true);
    this.viewerError.set(null);
    this.viewerNote.set(null);
    this.highlightedSectionId.set(null);

    try {
      const content = await this.kb.getDocumentContent(docId, { silent: true });
      if (seq !== this.viewerRequestSeq) return;

      if (!content) {
        this.viewerDocument.set(null);
        this.viewerSections.set([]);
        this.viewerError.set(
          'Document not found. It may have been deleted or is not ready in your local Knowledge Base.',
        );
        this.viewerAnnouncement.set('Document not found.');
        return;
      }

      this.viewerDocument.set(content.document);
      this.viewerSections.set(content.sections);

      const matched = this.findMatchingSection(content.sections, target.page, target.section);
      if (matched) {
        this.highlightedSectionId.set(matched.id);
        this.viewerAnnouncement.set(
          `Opened ${content.document.title}, scrolled to ${matched.headingPath || `page ${matched.pageStart}`}.`,
        );
        this.isLoadingViewer.set(false);
        this.scrollToSection(matched.id);
      } else {
        if (target.page !== null || target.section !== null) {
          this.viewerNote.set('Cited section not found; showing start of document.');
        }
        this.viewerAnnouncement.set(`Opened ${content.document.title}.`);
        this.isLoadingViewer.set(false);
        setTimeout(() => {
          if (typeof document !== 'undefined') {
            document.getElementById('kb-viewer-heading')?.focus();
          }
        }, 0);
      }
    } catch (error) {
      if (seq !== this.viewerRequestSeq) return;
      console.error('[KnowledgeBasePageComponent] Failed to open document:', error);
      this.viewerDocument.set(null);
      this.viewerSections.set([]);
      this.viewerError.set('Failed to load document sections from the local Knowledge Base.');
      this.viewerAnnouncement.set('Failed to load document.');
    } finally {
      if (seq === this.viewerRequestSeq) {
        this.isLoadingViewer.set(false);
      }
    }
  }

  private findMatchingSection(
    sections: readonly ParentSectionInput[],
    page: number | null,
    sectionTitle: string | null,
  ): ParentSectionInput | null {
    if (!sections.length) return null;
    const normalizedTitle = sectionTitle?.trim().toLowerCase() ?? '';

    if (normalizedTitle && page !== null) {
      const exactBoth = sections.find(
        (s) =>
          s.headingPath.trim().toLowerCase() === normalizedTitle &&
          s.pageStart <= page &&
          page <= s.pageEnd,
      );
      if (exactBoth) return exactBoth;
    }

    if (normalizedTitle) {
      const byTitle = sections.find(
        (s) => s.headingPath.trim().toLowerCase() === normalizedTitle,
      );
      if (byTitle) return byTitle;
    }

    if (page !== null) {
      const byPage = sections.find((s) => s.pageStart <= page && page <= s.pageEnd);
      if (byPage) return byPage;
    }

    return null;
  }

  private scrollToSection(sectionId: string): void {
    setTimeout(() => {
      if (typeof document === 'undefined') return;
      const el = document.getElementById(`kb-section-${sectionId}`);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      el.focus({ preventScroll: true });
    }, 0);
  }

  private restoreViewerFocus(): void {
    queueMicrotask(() => {
      if (this.lastViewerTriggerEl?.isConnected) {
        this.lastViewerTriggerEl.focus();
      } else if (typeof document !== 'undefined') {
        document.getElementById('kb-doc-search')?.focus();
      }
      this.lastViewerTriggerEl = null;
    });
  }

  onTabChange(tab: string): void {
    const next = tab === 'documents' ? 'documents' : 'upload';
    this.activeTab.set(next);
    if (next === 'documents') {
      void this.loadDocuments();
    }
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!this.kb.isActive()) {
      this.isDragOver.set(true);
    }
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
    if (this.kb.isActive()) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length > 0) {
      void this.handleFiles(files);
    }
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length > 0) {
      void this.handleFiles(files);
    }
  }

  async handleFiles(files: readonly File[]): Promise<void> {
    const error = this.kb.validateBatch(files);
    if (error) {
      this.validationError.set(error);
    } else {
      this.validationError.set(null);
    }
    await this.kb.ingestFiles(files);
    await this.loadDocuments();
  }

  onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.searchQuery.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.currentPage.set(1);
      void this.loadDocuments();
    }, 200);
  }

  goToPage(page: number): void {
    if (page < 1 || page > this.totalPages()) return;
    this.currentPage.set(page);
    void this.loadDocuments();
  }

  requestDelete(doc: KnowledgeDocument, event?: Event): void {
    this.lastDeleteTriggerEl = (event?.currentTarget as HTMLElement | null) ?? null;
    this.pendingDeleteDoc.set(doc);
  }

  onDeleteDialogOpenChange(open: boolean): void {
    if (!open) {
      this.pendingDeleteDoc.set(null);
      this.restoreDeleteFocus();
    }
  }

  async confirmDelete(): Promise<void> {
    const doc = this.pendingDeleteDoc();
    if (!doc) return;
    this.pendingDeleteDoc.set(null);
    const deleted = await this.kb.deleteDocument(doc.id);
    if (deleted) {
      await this.loadDocuments();
    }
    this.restoreDeleteFocus();
  }

  private restoreDeleteFocus(): void {
    queueMicrotask(() => {
      if (this.lastDeleteTriggerEl?.isConnected) {
        this.lastDeleteTriggerEl.focus();
      } else if (typeof document !== 'undefined') {
        document.getElementById('kb-doc-search')?.focus();
      }
      this.lastDeleteTriggerEl = null;
    });
  }

  async loadDocuments(): Promise<void> {
    this.isLoadingDocs.set(true);
    try {
      const page = await this.kb.listDocuments(
        this.searchQuery(),
        this.currentPage(),
        PAGE_SIZE,
      );
      this.documents.set(page.documents);
      this.totalCount.set(page.totalCount);
    } catch (error) {
      console.error('[KnowledgeBasePageComponent] Failed to load documents:', error);
    } finally {
      this.isLoadingDocs.set(false);
    }
  }

  protected formatSize(bytes: number): string {
    return formatBytes(bytes);
  }

  protected stageLabel(stage: IngestionStage): string {
    switch (stage) {
      case 'queued':
        return 'Queued';
      case 'parsing':
        return 'Parsing';
      case 'chunking':
        return 'Chunking';
      case 'embedding':
        return 'Embedding';
      case 'saving':
        return 'Saving';
      case 'ready':
        return 'Ready';
      case 'failed':
        return 'Failed';
    }
  }

  protected stageBadgeVariant(stage: IngestionStage): BadgeVariant {
    if (stage === 'failed') return 'destructive';
    if (stage === 'ready') return 'secondary';
    return 'outline';
  }
}
