import { DatePipe, DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Component, computed, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideAlertTriangle,
  LucideCopy,
  LucideDownload,
  LucideImage,
  LucideSearch,
  LucideSparkles,
  LucideTrash2,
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
import { LkBadge } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import {
  LkDialog,
  LkDialogContent,
  LkDialogDescription,
  LkDialogHeader,
  LkDialogTitle,
} from '../../components/ui/dialog';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkInput } from '../../components/ui/input';
import { GalleryDbService } from '../../services/gallery/gallery-db.service';
import type { GalleryImageView } from '../../services/gallery/gallery.types';
import { LkToastService } from '../../services/toast.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.max(
    0,
    Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1),
  );
  const value = bytes / 1024 ** exp;
  return `${value >= 10 || exp === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exp]}`;
}

@Component({
  selector: 'app-gallery-page',
  imports: [
    DatePipe,
    RouterLink,
    ChatHeaderComponent,
    LkAlert,
    LkAlertTitle,
    LkAlertDescription,
    LkAlertDialog,
    LkAlertDialogAction,
    LkAlertDialogCancel,
    LkAlertDialogContent,
    LkAlertDialogDescription,
    LkAlertDialogFooter,
    LkAlertDialogHeader,
    LkAlertDialogTitle,
    LkBadge,
    LkButton,
    LkDialog,
    LkDialogContent,
    LkDialogHeader,
    LkDialogTitle,
    LkDialogDescription,
    LkIcon,
    LkInput,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Gallery" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex max-w-6xl flex-col gap-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2.5">
              <h1 class="text-2xl font-semibold tracking-tight">Gallery</h1>
              <span lkBadge variant="secondary" data-testid="gallery-storage-badge">
                {{ galleryDb.totalCount() }} {{ galleryDb.totalCount() === 1 ? 'image' : 'images' }} ·
                {{ formatBytes(galleryDb.totalBytes()) }}
              </span>
            </div>
            <p class="text-sm text-muted-foreground">
              Images generated on this device are stored privately in your browser's IndexedDB.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            @if (galleryDb.totalCount() > 0) {
              <button
                lkButton
                variant="outline"
                size="sm"
                type="button"
                data-testid="clear-gallery-btn"
                (click)="clearDialogOpen.set(true)"
              >
                <lk-icon [icon]="TrashIcon" class="size-4" />
                <span>Clear Gallery</span>
              </button>
            }
            <a routerLink="/app/images" lkButton variant="default" size="sm">
              <lk-icon [icon]="SparklesIcon" class="size-4" />
              <span>Generate Image</span>
            </a>
          </div>
        </div>

        @if (galleryDb.error(); as err) {
          <lk-alert variant="destructive" role="alert" data-testid="gallery-error-alert">
            <lk-icon [icon]="AlertIcon" class="size-4" />
            <div lkAlertTitle>Gallery error</div>
            <div lkAlertDescription class="text-xs">{{ err }}</div>
          </lk-alert>
        }

        @if (galleryDb.totalCount() === 0 && !galleryDb.isLoading()) {
          <div
            class="flex min-h-[50vh] flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-border bg-card/40 p-10 text-center"
            data-testid="gallery-empty-state"
          >
            <div class="flex size-12 items-center justify-center rounded-full bg-muted">
              <lk-icon [icon]="ImageIcon" class="size-6 text-muted-foreground" />
            </div>
            <div class="max-w-sm space-y-1">
              <h2 class="text-lg font-medium">No images saved yet</h2>
              <p class="text-sm text-muted-foreground">
                Images you generate with NanoDiffuser are saved locally inside this browser and will
                appear here automatically.
              </p>
            </div>
            <a routerLink="/app/images" lkButton variant="default" data-testid="go-to-images-btn">
              <lk-icon [icon]="SparklesIcon" class="size-4" />
              <span>Go to Images</span>
            </a>
          </div>
        } @else if (galleryDb.totalCount() > 0) {
          <div class="relative max-w-md">
            <lk-icon
              [icon]="SearchIcon"
              class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <input
              lkInput
              type="search"
              placeholder="Search prompts…"
              aria-label="Search gallery prompts"
              class="pl-9"
              data-testid="gallery-search-input"
              [value]="searchQuery()"
              (input)="onSearchInput($event)"
            />
          </div>

          @if (filteredImages().length === 0) {
            <div
              class="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground"
              data-testid="gallery-no-results"
            >
              No images match "{{ searchQuery() }}".
            </div>
          } @else {
            <div
              class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
              data-testid="gallery-grid"
            >
              @for (item of filteredImages(); track item.id) {
                <button
                  type="button"
                  class="group flex flex-col overflow-hidden rounded-xl border border-border bg-card text-left transition-colors hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  [attr.data-testid]="'gallery-card-' + item.id"
                  (click)="openLightbox(item)"
                >
                  <div class="aspect-square w-full overflow-hidden bg-muted">
                    <img
                      [src]="item.objectUrl"
                      [alt]="item.prompt"
                      loading="lazy"
                      class="size-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  </div>
                  <div class="flex flex-1 flex-col justify-between gap-2 p-3">
                    <p class="line-clamp-2 text-xs font-medium text-foreground">{{ item.prompt }}</p>
                    <div class="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                      <span class="tabular-nums">Seed {{ item.seed }}</span>
                      <span class="tabular-nums">
                        {{ item.createdAt | date: 'shortDate' }} · {{ formatBytes(item.sizeBytes) }}
                      </span>
                    </div>
                  </div>
                </button>
              }
            </div>
          }
        }
      </div>
    </div>

    <lk-dialog [(open)]="lightboxOpen">
      @if (selectedImage(); as item) {
        <lk-dialog-content class="sm:max-w-3xl" data-testid="gallery-lightbox-dialog">
          <lk-dialog-header>
            <lk-dialog-title>Generated Image</lk-dialog-title>
            <lk-dialog-description class="line-clamp-2">{{ item.prompt }}</lk-dialog-description>
          </lk-dialog-header>

          <div class="grid gap-5 md:grid-cols-[minmax(0,1fr)_240px]">
            <div class="overflow-hidden rounded-lg border border-border bg-muted">
              <img
                [src]="item.objectUrl"
                [alt]="item.prompt"
                class="aspect-square w-full object-contain"
              />
            </div>

            <div class="flex flex-col justify-between gap-4">
              <div class="space-y-3 text-xs">
                <div class="space-y-1">
                  <div class="font-medium text-muted-foreground">Prompt</div>
                  <p class="max-h-36 overflow-y-auto whitespace-pre-wrap text-foreground">
                    {{ item.prompt }}
                  </p>
                </div>

                <dl class="grid grid-cols-2 gap-2 border-t border-border pt-3">
                  <div>
                    <dt class="text-muted-foreground">Seed</dt>
                    <dd class="font-medium tabular-nums">{{ item.seed }}</dd>
                  </div>
                  <div>
                    <dt class="text-muted-foreground">Size</dt>
                    <dd class="font-medium tabular-nums">{{ formatBytes(item.sizeBytes) }}</dd>
                  </div>
                  <div>
                    <dt class="text-muted-foreground">Dimensions</dt>
                    <dd class="font-medium tabular-nums">{{ item.width }}×{{ item.height }}</dd>
                  </div>
                  <div>
                    <dt class="text-muted-foreground">Time</dt>
                    <dd class="font-medium tabular-nums">{{ (item.durationMs / 1000).toFixed(2) }}s</dd>
                  </div>
                  <div class="col-span-2">
                    <dt class="text-muted-foreground">Model</dt>
                    <dd class="truncate font-mono text-[11px]">{{ item.modelId }}</dd>
                  </div>
                </dl>
              </div>

              <div class="flex flex-col gap-2">
                <button
                  lkButton
                  variant="default"
                  size="sm"
                  type="button"
                  data-testid="lightbox-download-btn"
                  (click)="downloadImage(item)"
                >
                  <lk-icon [icon]="DownloadIcon" class="size-4" />
                  <span>Download PNG</span>
                </button>
                <button
                  lkButton
                  variant="outline"
                  size="sm"
                  type="button"
                  data-testid="lightbox-copy-prompt-btn"
                  (click)="copyPrompt(item.prompt)"
                >
                  <lk-icon [icon]="CopyIcon" class="size-4" />
                  <span>Copy Prompt</span>
                </button>
                <a
                  routerLink="/app/images"
                  [queryParams]="{ prompt: item.prompt, seed: item.seed }"
                  lkButton
                  variant="outline"
                  size="sm"
                  data-testid="lightbox-reuse-btn"
                >
                  <lk-icon [icon]="SparklesIcon" class="size-4" />
                  <span>Reuse in Images</span>
                </a>
                <button
                  lkButton
                  variant="destructive"
                  size="sm"
                  type="button"
                  data-testid="lightbox-delete-btn"
                  (click)="deleteSelected(item)"
                >
                  <lk-icon [icon]="TrashIcon" class="size-4" />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          </div>
        </lk-dialog-content>
      }
    </lk-dialog>

    <lk-alert-dialog [(open)]="clearDialogOpen">
      <lk-alert-dialog-content size="sm" data-testid="clear-gallery-dialog">
        <lk-alert-dialog-header>
          <lk-alert-dialog-title>Clear entire gallery?</lk-alert-dialog-title>
          <lk-alert-dialog-description>
            This will permanently delete all {{ galleryDb.totalCount() }} locally saved images
            ({{ formatBytes(galleryDb.totalBytes()) }}) from your browser's IndexedDB. This action
            cannot be undone.
          </lk-alert-dialog-description>
        </lk-alert-dialog-header>
        <lk-alert-dialog-footer>
          <button
            lkAlertDialogCancel
            type="button"
            data-testid="cancel-clear-gallery-btn"
            (click)="clearDialogOpen.set(false)"
          >
            Cancel
          </button>
          <button
            lkAlertDialogAction
            type="button"
            variant="destructive"
            data-testid="confirm-clear-gallery-btn"
            (click)="confirmClearAll()"
          >
            Clear Gallery
          </button>
        </lk-alert-dialog-footer>
      </lk-alert-dialog-content>
    </lk-alert-dialog>
  `,
})
export class GalleryPageComponent implements OnInit {
  protected readonly galleryDb = inject(GalleryDbService);
  private readonly toast = inject(LkToastService);
  private readonly doc = inject(DOCUMENT);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly searchQuery = signal<string>('');
  protected readonly selectedImage = signal<GalleryImageView | null>(null);
  protected readonly lightboxOpen = signal<boolean>(false);
  protected readonly clearDialogOpen = signal<boolean>(false);

  protected readonly filteredImages = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const list = this.galleryDb.images();
    if (!q) {
      return list;
    }
    return list.filter((img) => img.prompt.toLowerCase().includes(q));
  });

  protected readonly AlertIcon = LucideAlertTriangle;
  protected readonly CopyIcon = LucideCopy;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly ImageIcon = LucideImage;
  protected readonly SearchIcon = LucideSearch;
  protected readonly SparklesIcon = LucideSparkles;
  protected readonly TrashIcon = LucideTrash2;

  protected readonly formatBytes = formatBytes;

  ngOnInit(): void {
    void this.galleryDb.init();
  }

  protected onSearchInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    this.searchQuery.set(target?.value ?? '');
  }

  protected openLightbox(item: GalleryImageView): void {
    this.selectedImage.set(item);
    this.lightboxOpen.set(true);
  }

  protected downloadImage(item: GalleryImageView): void {
    this.galleryDb.downloadImage(item);
  }

  protected async copyPrompt(text: string): Promise<void> {
    if (!this.isBrowser) return;
    try {
      await this.doc.defaultView?.navigator?.clipboard?.writeText(text);
      this.toast.success('Prompt copied');
    } catch {
      this.toast.error('Failed to copy prompt');
    }
  }

  protected async deleteSelected(item: GalleryImageView): Promise<void> {
    await this.galleryDb.deleteImage(item.id);
    this.lightboxOpen.set(false);
    this.selectedImage.set(null);
    this.toast.info('Image deleted');
  }

  protected async confirmClearAll(): Promise<void> {
    await this.galleryDb.clearAll();
    this.clearDialogOpen.set(false);
    this.lightboxOpen.set(false);
    this.selectedImage.set(null);
    this.searchQuery.set('');
    this.toast.info('Gallery cleared');
  }
}
