import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideAlertTriangle,
  LucideCopy,
  LucideDices,
  LucideDownload,
  LucideImage,
  LucideLayoutGrid,
  LucidePower,
  LucideSparkles,
  LucideX,
} from '@lucide/angular';
import { OnnxModelCardComponent } from '../../components/onnx-model-card/onnx-model-card.component';
import { LkAlert, LkAlertDescription, LkAlertTitle } from '../../components/ui/alert';
import { LkBadge } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkInput } from '../../components/ui/input';
import { LkLabel } from '../../components/ui/label';
import { LkSpinner } from '../../components/ui/spinner';
import { NanoDiffuserEngineService } from '../../services/ai-engines/nano-diffuser-engine.service';
import type { ImageGenStage } from '../../services/ai-engines/nano-diffuser.types';
import { GalleryDbService } from '../../services/gallery/gallery-db.service';
import type { GalleryImageView } from '../../services/gallery/gallery.types';
import { NANO_DIFFUSER_MODEL_ID } from '../../services/onnx/onnx-model-catalog';
import { OnnxModelManagementService } from '../../services/onnx/onnx-model-management.service';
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

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  return err instanceof Error && err.name === 'AbortError';
}

function randomSeed(): number {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0];
  }
  return Math.floor(Math.random() * 0x1_0000_0000) >>> 0;
}

@Component({
  selector: 'app-images-page',
  imports: [
    RouterLink,
    ChatHeaderComponent,
    OnnxModelCardComponent,
    LkAlert,
    LkAlertTitle,
    LkAlertDescription,
    LkBadge,
    LkButton,
    LkIcon,
    LkInput,
    LkLabel,
    LkSpinner,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Images" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      @if (nanoModel()?.status !== 'available') {
        <div
          class="mx-auto flex min-h-[60vh] max-w-2xl flex-col items-center justify-center gap-6"
          data-testid="images-setup-view"
        >
          <div class="space-y-1.5 text-center">
            <h1 class="text-2xl font-semibold tracking-tight">Local Image Generation</h1>
            <p class="text-sm text-muted-foreground">
              Download NanoDiffuser to generate 512×512 images privately on your device using WebGPU.
            </p>
          </div>
          @if (nanoModel(); as model) {
            <div class="w-full">
              <app-onnx-model-card [model]="model" />
            </div>
          }
        </div>
      } @else {
        <div class="mx-auto flex max-w-6xl flex-col gap-6" data-testid="images-studio-view">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="space-y-0.5">
              <h1 class="text-2xl font-semibold tracking-tight">Images</h1>
              <p class="text-sm text-muted-foreground">
                1-step 512×512 generation with NanoDiffuser · 100% local on WebGPU.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <span lkBadge variant="outline" class="capitalize">
                Engine: {{ engine.status() }}
              </span>
              @if (canUnload()) {
                <button
                  lkButton
                  variant="outline"
                  size="sm"
                  type="button"
                  data-testid="unload-gpu-btn"
                  (click)="unloadEngine()"
                >
                  <lk-icon [icon]="PowerIcon" class="size-4" />
                  <span>Unload from GPU</span>
                </button>
              }
            </div>
          </div>

          <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_512px] lg:items-start">
            <div class="flex flex-col gap-5">
              <form class="flex flex-col gap-4 rounded-xl border border-border bg-card p-5" (submit)="onSubmit($event)">
                <div class="space-y-2">
                  <label lkLabel for="image-prompt-input">Prompt</label>
                  <textarea
                    id="image-prompt-input"
                    rows="4"
                    class="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
                    placeholder="Describe the image you want to generate…"
                    data-testid="image-prompt-input"
                    [disabled]="isBusy()"
                    [value]="prompt()"
                    (input)="onPromptInput($event)"
                  ></textarea>
                </div>

                <div class="flex flex-wrap items-end gap-3">
                  <div class="min-w-44 flex-1 space-y-2">
                    <label lkLabel for="image-seed-input">Seed (optional)</label>
                    <input
                      lkInput
                      id="image-seed-input"
                      type="number"
                      min="0"
                      step="1"
                      placeholder="Random"
                      data-testid="image-seed-input"
                      [disabled]="isBusy()"
                      [value]="seedInput()"
                      (input)="onSeedInput($event)"
                    />
                  </div>
                  <button
                    lkButton
                    variant="outline"
                    size="default"
                    type="button"
                    data-testid="random-seed-btn"
                    [disabled]="isBusy()"
                    (click)="randomizeSeed()"
                  >
                    <lk-icon [icon]="DicesIcon" class="size-4" />
                    <span>Random</span>
                  </button>
                </div>

                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    lkButton
                    variant="default"
                    size="default"
                    type="submit"
                    class="flex-1 sm:flex-none"
                    data-testid="generate-image-btn"
                    [disabled]="isBusy() || !canGenerate()"
                  >
                    @if (isBusy()) {
                      <lk-spinner class="size-4" />
                      <span>{{ stageLabel() }}</span>
                    } @else {
                      <lk-icon [icon]="SparklesIcon" class="size-4" />
                      <span>Generate</span>
                    }
                  </button>

                  @if (isBusy()) {
                    <button
                      lkButton
                      variant="outline"
                      size="default"
                      type="button"
                      data-testid="cancel-generation-btn"
                      (click)="cancelGeneration()"
                    >
                      <lk-icon [icon]="XIcon" class="size-4" />
                      <span>Cancel</span>
                    </button>
                  }
                </div>

                @if (isBusy()) {
                  <div
                    class="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
                    role="status"
                    aria-live="polite"
                    data-testid="generation-stage-indicator"
                  >
                    <lk-spinner class="size-3.5" />
                    <span>{{ stageLabel() }}</span>
                  </div>
                }

                @if (errorMessage(); as err) {
                  <lk-alert variant="destructive" role="alert" data-testid="images-error-alert">
                    <lk-icon [icon]="AlertIcon" class="size-4" />
                    <div lkAlertTitle>Generation error</div>
                    <div lkAlertDescription class="text-xs">{{ err }}</div>
                  </lk-alert>
                }
              </form>

              <p class="px-1 text-xs text-muted-foreground">
                {{ nanoModel()?.licenseNotice }}
              </p>

              @if (recentImages().length > 0) {
                <section class="space-y-3" aria-labelledby="recent-images-heading" data-testid="recent-images-strip">
                  <div class="flex items-center justify-between gap-2">
                    <h2 id="recent-images-heading" class="text-sm font-medium">Recent Images</h2>
                    <a
                      routerLink="/app/gallery"
                      class="inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline"
                    >
                      <lk-icon [icon]="GalleryIcon" class="size-3.5" />
                      <span>View all in Gallery</span>
                    </a>
                  </div>
                  <div class="grid grid-cols-4 gap-2.5">
                    @for (item of recentImages(); track item.id) {
                      <button
                        type="button"
                        class="group relative aspect-square overflow-hidden rounded-lg border bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        [class.border-primary]="previewImage()?.id === item.id"
                        [class.ring-2]="previewImage()?.id === item.id"
                        [class.ring-primary/30]="previewImage()?.id === item.id"
                        [class.border-border]="previewImage()?.id !== item.id"
                        [attr.aria-label]="'Load image: ' + item.prompt"
                        [attr.data-testid]="'recent-image-thumb-' + item.id"
                        (click)="selectRecentImage(item)"
                      >
                        <img
                          [src]="item.objectUrl"
                          [alt]="item.prompt"
                          class="size-full object-cover transition-transform duration-150 group-hover:scale-105"
                        />
                      </button>
                    }
                  </div>
                </section>
              }
            </div>

            <div class="flex flex-col gap-3 lg:sticky lg:top-6">
              <div class="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
                <div class="relative flex aspect-square w-full max-w-[512px] items-center justify-center bg-muted/40">
                  @if (previewImage(); as current) {
                    <img
                      [src]="current.objectUrl"
                      [alt]="current.prompt"
                      width="512"
                      height="512"
                      class="size-full object-contain"
                      data-testid="generated-image-preview"
                    />
                  } @else {
                    <div class="flex flex-col items-center gap-2 px-6 text-center text-muted-foreground">
                      <lk-icon [icon]="ImageIcon" class="size-10 opacity-40" />
                      <p class="text-sm font-medium text-foreground/80">Your image will appear here</p>
                      <p class="text-xs">Enter a prompt and click Generate to create a 512×512 PNG.</p>
                    </div>
                  }
                </div>

                @if (previewImage(); as current) {
                  <div class="space-y-3 border-t border-border p-4">
                    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span class="tabular-nums">Seed: {{ current.seed }}</span>
                      <span class="tabular-nums">
                        {{ current.width }}×{{ current.height }} · {{ formatBytes(current.sizeBytes) }} ·
                        {{ (current.durationMs / 1000).toFixed(2) }}s
                      </span>
                    </div>
                    <p class="line-clamp-2 text-xs text-foreground/90">{{ current.prompt }}</p>
                    <div class="flex flex-wrap items-center gap-2">
                      <button
                        lkButton
                        variant="default"
                        size="sm"
                        type="button"
                        data-testid="preview-download-btn"
                        (click)="downloadCurrent(current)"
                      >
                        <lk-icon [icon]="DownloadIcon" class="size-4" />
                        <span>Download PNG</span>
                      </button>
                      <button
                        lkButton
                        variant="outline"
                        size="sm"
                        type="button"
                        data-testid="preview-copy-prompt-btn"
                        (click)="copyPrompt(current.prompt)"
                      >
                        <lk-icon [icon]="CopyIcon" class="size-4" />
                        <span>Copy Prompt</span>
                      </button>
                      <a
                        routerLink="/app/gallery"
                        lkButton
                        variant="ghost"
                        size="sm"
                        class="ml-auto"
                        data-testid="view-in-gallery-link"
                      >
                        <lk-icon [icon]="GalleryIcon" class="size-4" />
                        <span>View in Gallery</span>
                      </a>
                    </div>
                  </div>
                }
              </div>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class ImagesPageComponent implements OnInit {
  protected readonly onnxModelService = inject(OnnxModelManagementService);
  protected readonly engine = inject(NanoDiffuserEngineService);
  protected readonly galleryDb = inject(GalleryDbService);
  private readonly toast = inject(LkToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly doc = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly nanoModel = this.onnxModelService.getModelView(NANO_DIFFUSER_MODEL_ID);

  protected readonly prompt = signal<string>('');
  protected readonly seedInput = signal<string>('');
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly previewImage = signal<GalleryImageView | null>(null);

  protected readonly recentImages = computed(() => this.galleryDb.images().slice(0, 4));
  protected readonly isBusy = computed(
    () => this.engine.status() === 'initializing' || this.engine.status() === 'generating',
  );
  protected readonly canGenerate = computed(() => this.prompt().trim().length > 0);
  protected readonly canUnload = computed(
    () => this.engine.status() === 'ready' || this.engine.status() === 'error',
  );

  protected readonly stageLabel = computed(() => {
    const stage: ImageGenStage | null = this.engine.activeStage();
    switch (stage) {
      case 'loading-models':
        return 'Loading models…';
      case 'tokenizing':
        return 'Tokenizing…';
      case 'text-encoding':
        return 'Encoding prompt…';
      case 'denoising':
        return 'Generating…';
      case 'decoding':
        return 'Decoding…';
      case 'done':
        return 'Done';
      default:
        return this.engine.status() === 'initializing' ? 'Loading models…' : 'Generating…';
    }
  });

  protected readonly AlertIcon = LucideAlertTriangle;
  protected readonly CopyIcon = LucideCopy;
  protected readonly DicesIcon = LucideDices;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly GalleryIcon = LucideLayoutGrid;
  protected readonly ImageIcon = LucideImage;
  protected readonly PowerIcon = LucidePower;
  protected readonly SparklesIcon = LucideSparkles;
  protected readonly XIcon = LucideX;

  protected readonly formatBytes = formatBytes;

  private activeAbortController: AbortController | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.activeAbortController?.abort();
      this.activeAbortController = null;
    });
  }

  ngOnInit(): void {
    void this.onnxModelService.refreshStatus();
    void this.galleryDb.init();

    this.route.queryParamMap.subscribe((params) => {
      const promptParam = params.get('prompt');
      const seedParam = params.get('seed');
      if (promptParam !== null) {
        this.prompt.set(promptParam);
      }
      if (seedParam !== null && seedParam !== '') {
        const parsed = Number.parseInt(seedParam, 10);
        if (Number.isFinite(parsed) && parsed >= 0) {
          this.seedInput.set(String(parsed));
        }
      }
    });
  }

  protected onPromptInput(event: Event): void {
    const target = event.target as HTMLTextAreaElement | null;
    this.prompt.set(target?.value ?? '');
  }

  protected onSeedInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    this.seedInput.set(target?.value ?? '');
  }

  protected randomizeSeed(): void {
    this.seedInput.set(String(randomSeed()));
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    void this.generate();
  }

  protected async generate(): Promise<void> {
    const trimmedPrompt = this.prompt().trim();
    if (!trimmedPrompt || this.isBusy()) {
      return;
    }

    this.errorMessage.set(null);
    this.activeAbortController?.abort();
    const controller = new AbortController();
    this.activeAbortController = controller;

    const rawSeed = this.seedInput().trim();
    const parsedSeed = rawSeed === '' ? undefined : Number.parseInt(rawSeed, 10);
    const seed =
      parsedSeed !== undefined && Number.isFinite(parsedSeed) && parsedSeed >= 0
        ? parsedSeed
        : undefined;

    try {
      const result = await this.engine.generate(
        {
          prompt: trimmedPrompt,
          ...(seed !== undefined ? { seed } : {}),
        },
        controller.signal,
      );

      if (controller.signal.aborted) {
        return;
      }

      const saved = await this.galleryDb.saveImage({
        prompt: result.prompt,
        seed: result.seed,
        width: result.width,
        height: result.height,
        modelId: result.modelId,
        durationMs: result.durationMs,
        blob: result.blob,
      });

      this.previewImage.set(saved);
      this.toast.success('Saved to Gallery', {
        description: `Seed ${saved.seed} · ${formatBytes(saved.sizeBytes)}`,
      });
    } catch (err) {
      if (isAbortError(err)) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to generate image.';
      this.errorMessage.set(message);
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
    }
  }

  protected cancelGeneration(): void {
    this.activeAbortController?.abort();
    this.activeAbortController = null;
    this.toast.info('Generation cancelled');
  }

  protected async unloadEngine(): Promise<void> {
    await this.engine.unload();
    this.toast.info('NanoDiffuser unloaded from GPU');
  }

  protected selectRecentImage(item: GalleryImageView): void {
    this.previewImage.set(item);
    this.prompt.set(item.prompt);
    this.seedInput.set(String(item.seed));
    this.errorMessage.set(null);
  }

  protected downloadCurrent(item: GalleryImageView): void {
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
}
