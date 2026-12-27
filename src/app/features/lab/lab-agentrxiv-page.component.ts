import { Component, inject, OnInit, signal } from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideBookOpen,
  LucideExternalLink,
  LucideFileText,
  LucideFlaskConical,
  LucidePrinter,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import { Marked } from 'marked';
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
import { LkInput } from '../../components/ui/input';
import {
  openPrintToPdfWindow,
  renderKatexInHtml,
  triggerBlobDownload,
} from '../../services/lab/lab-export.utils';
import { LabPersistenceService } from '../../services/lab/lab-persistence.service';
import type { LabPreprint } from '../../services/lab/lab.types';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

const preprintMarked = new Marked({ gfm: true, breaks: false });

@Component({
  selector: 'app-lab-agentrxiv-page',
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
    LkInput,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background',
  },
  template: `
    <app-chat-header threadTitle="Local AgentRxiv" />

    <div class="flex-1 overflow-y-auto px-6 py-6">
      <div class="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <!-- Header -->
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <h1 class="flex items-center gap-2 text-2xl font-semibold tracking-tight">
              <lk-icon [icon]="BookIcon" class="size-6 text-primary" />
              <span>Local AgentRxiv</span>
            </h1>
            <p class="text-sm text-muted-foreground">
              Your local preprint archive indexed with EmbeddingGemma 2 &amp; PGlite pgvector. Future
              Agent Laboratory runs automatically retrieve and build on papers published here.
            </p>
          </div>

          <div class="flex items-center gap-2">
            <a lkButton routerLink="/app/lab" variant="outline" size="sm" class="gap-1.5">
              <lk-icon [icon]="ArrowLeftIcon" class="size-4" />
              <span>Projects</span>
            </a>
            <a lkButton routerLink="/app/lab/new" size="sm" class="gap-1.5">
              <lk-icon [icon]="FlaskIcon" class="size-4" />
              <span>New Research</span>
            </a>
          </div>
        </div>

        <!-- Semantic + Keyword Search -->
        <div class="relative max-w-md">
          <lk-icon
            [icon]="SearchIcon"
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            lkInput
            type="search"
            class="pl-9"
            placeholder="Semantic search local AgentRxiv preprints…"
            [value]="searchQuery()"
            (input)="onSearchInput($any($event.target).value)"
          />
        </div>

        <!-- Reader View (when a preprint is selected) -->
        @if (selectedPreprint(); as paper) {
          <div lkCard class="border-primary/40">
            <div lkCardHeader class="flex flex-row flex-wrap items-start justify-between gap-3">
              <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span lkBadge variant="default">
                    Peer Review {{ paper.peerReviewScore }}/10
                  </span>
                  <span lkBadge variant="secondary">
                    Cited {{ paper.citationCount }}x locally
                  </span>
                  <span class="text-xs text-muted-foreground">
                    {{ formatDate(paper.createdAt) }}
                  </span>
                </div>
                <h2 lkCardTitle class="text-lg">{{ paper.title }}</h2>
              </div>

              <div class="flex flex-wrap items-center gap-1.5">
                <button lkButton type="button" variant="outline" size="sm" class="h-7 gap-1 text-xs" (click)="exportMd(paper)">
                  <lk-icon [icon]="FileTextIcon" class="size-3.5" />
                  <span>.md</span>
                </button>
                <button lkButton type="button" variant="outline" size="sm" class="h-7 gap-1 text-xs" (click)="printPaper(paper)">
                  <lk-icon [icon]="PrinterIcon" class="size-3.5" />
                  <span>Print PDF</span>
                </button>
                <a
                  lkButton
                  [routerLink]="['/app/lab/project', paper.projectId]"
                  variant="secondary"
                  size="sm"
                  class="h-7 gap-1 text-xs"
                >
                  <lk-icon [icon]="ExternalIcon" class="size-3.5" />
                  <span>Open Project</span>
                </a>
                <button
                  lkButton
                  type="button"
                  variant="ghost"
                  size="icon"
                  class="size-7"
                  aria-label="Close reader"
                  (click)="selectedPreprint.set(null)"
                >
                  <lk-icon [icon]="CloseIcon" class="size-4" />
                </button>
              </div>
            </div>

            <div lkCardContent>
              <div
                class="prose prose-sm dark:prose-invert max-w-none rounded-lg border border-border bg-muted/20 p-4"
                [innerHTML]="renderPaperHtml(paper.markdown)"
              ></div>
            </div>
          </div>
        }

        <!-- Preprint List / Empty State -->
        @if (isLoading()) {
          <div class="grid gap-4 md:grid-cols-2">
            @for (item of [1, 2]; track item) {
              <div class="h-44 animate-pulse rounded-xl border border-border bg-muted/30"></div>
            }
          </div>
        } @else if (preprints().length === 0) {
          <div
            class="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 px-6 py-16 text-center"
          >
            <div
              class="mb-4 flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary"
            >
              <lk-icon [icon]="BookIcon" class="size-6" />
            </div>
            <h2 class="text-base font-semibold">
              {{ searchQuery().trim() ? 'No matching preprints' : 'No local preprints published yet' }}
            </h2>
            <p class="mt-1 max-w-md text-sm text-muted-foreground">
              Completed research projects that pass Automated Peer Review (score &ge; 6/10) or are
              manually published from the Artifacts tab will appear here.
            </p>
            @if (!searchQuery().trim()) {
              <a lkButton routerLink="/app/lab/new" class="mt-5 gap-2">
                <lk-icon [icon]="FlaskIcon" class="size-4" />
                <span>Start New Research</span>
              </a>
            }
          </div>
        } @else {
          <div class="grid gap-4 md:grid-cols-2">
            @for (prep of preprints(); track prep.id) {
              <div lkCard class="flex flex-col justify-between transition-colors hover:border-primary/40">
                <div lkCardHeader class="space-y-2 pb-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span lkBadge variant="default" class="text-[11px]">
                      Review {{ prep.peerReviewScore }}/10
                    </span>
                    <span lkBadge variant="outline" class="text-[11px]">
                      {{ prep.citationCount }} local {{ prep.citationCount === 1 ? 'citation' : 'citations' }}
                    </span>
                  </div>
                  <h3 lkCardTitle class="line-clamp-2 text-base leading-snug">
                    {{ prep.title }}
                  </h3>
                  <p lkCardDescription class="line-clamp-3 text-xs">
                    {{ prep.abstract }}
                  </p>
                </div>

                <div lkCardContent class="flex items-center justify-between border-t border-border pt-3">
                  <span class="text-[11px] text-muted-foreground">
                    Published {{ formatDate(prep.createdAt) }}
                  </span>
                  <div class="flex items-center gap-1.5">
                    <button
                      lkButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      class="h-7 px-2.5 text-xs"
                      (click)="selectedPreprint.set(prep)"
                    >
                      Read Paper
                    </button>
                    <a
                      lkButton
                      [routerLink]="['/app/lab/project', prep.projectId]"
                      variant="ghost"
                      size="sm"
                      class="h-7 px-2 text-xs"
                    >
                      Project
                    </a>
                  </div>
                </div>
              </div>
            }
          </div>
        }
      </div>
    </div>
  `,
})
export class LabAgentRxivPageComponent implements OnInit {
  private readonly persistence = inject(LabPersistenceService);
  private readonly sanitizer = inject(DomSanitizer);

  protected readonly preprints = signal<readonly LabPreprint[]>([]);
  protected readonly selectedPreprint = signal<LabPreprint | null>(null);
  protected readonly searchQuery = signal<string>('');
  protected readonly isLoading = signal<boolean>(true);

  protected readonly BookIcon = LucideBookOpen;
  protected readonly FlaskIcon = LucideFlaskConical;
  protected readonly ArrowLeftIcon = LucideArrowLeft;
  protected readonly SearchIcon = LucideSearch;
  protected readonly PrinterIcon = LucidePrinter;
  protected readonly FileTextIcon = LucideFileText;
  protected readonly ExternalIcon = LucideExternalLink;
  protected readonly CloseIcon = LucideX;

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    void this.loadPreprints();
  }

  protected onSearchInput(value: string): void {
    this.searchQuery.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      void this.loadPreprints();
    }, 220);
  }

  protected renderPaperHtml(markdown: string): SafeHtml {
    const rawHtml = preprintMarked.parse(markdown, { async: false }) as string;
    return this.sanitizer.bypassSecurityTrustHtml(renderKatexInHtml(rawHtml));
  }

  protected exportMd(paper: LabPreprint): void {
    const slug = paper.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'preprint';
    triggerBlobDownload(
      new Blob([paper.markdown], { type: 'text/markdown;charset=utf-8' }),
      `${slug}.md`,
    );
  }

  protected async printPaper(paper: LabPreprint): Promise<void> {
    const artifacts = await this.persistence.listArtifacts(paper.projectId).catch(() => []);
    const figures = artifacts.filter((a) => a.kind === 'figure');
    const rawHtml = preprintMarked.parse(paper.markdown, { async: false }) as string;
    openPrintToPdfWindow({
      title: paper.title,
      htmlBody: renderKatexInHtml(rawHtml),
      figures,
    });
  }

  protected formatDate(ts: number): string {
    try {
      return new Date(ts).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    } catch {
      return '';
    }
  }

  private async loadPreprints(): Promise<void> {
    this.isLoading.set(true);
    try {
      const results = await this.persistence.searchPreprints({
        query: this.searchQuery(),
        limit: 20,
      });
      this.preprints.set(results);
    } catch (err) {
      console.error('[LabAgentRxivPage] Failed to load preprints:', err);
      this.preprints.set([]);
    } finally {
      this.isLoading.set(false);
    }
  }
}
