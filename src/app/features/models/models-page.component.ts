import { DOCUMENT, isPlatformBrowser, NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  Download,
  HardDrive,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-angular';
import { LkAlert, LkAlertDescription, LkAlertTitle } from '../../components/ui/alert';
import { LkBadge, type BadgeVariant } from '../../components/ui/badge';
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
import { LkTabs, LkTabsContent, LkTabsList, LkTabsTrigger } from '../../components/ui/tabs';
import { ModelManagementService } from '../../services/model-management.service';
import type { ManagedModelView } from '../../services/model-management.types';
import { SettingsService } from '../../services/settings.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exp;
  return `${value >= 10 || exp === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exp]}`;
}

@Component({
  selector: 'app-models-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    ChatHeaderComponent,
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
    <app-chat-header threadTitle="Models" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex max-w-5xl flex-col gap-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <h1 class="text-2xl font-semibold tracking-tight">Local &amp; Built-in AI Models</h1>
            <p class="text-sm text-muted-foreground">
              Check Chrome Built-in AI availability, download on-device models, and manage Cache API
              storage.
            </p>
          </div>
          <button
            lkButton
            variant="outline"
            size="sm"
            type="button"
            [disabled]="modelService.isRefreshing()"
            (click)="refresh()"
          >
            <lk-icon [icon]="RefreshIcon" class="size-4" />
            <span>{{ modelService.isRefreshing() ? 'Checking…' : 'Refresh Status' }}</span>
          </button>
        </div>

        <div class="sr-only" aria-live="polite">{{ liveAnnouncement() }}</div>

        @if (showPromptApiAlert()) {
          <lk-alert variant="destructive" role="alert" data-testid="prompt-api-alert">
            <lk-icon [icon]="AlertIcon" class="size-4" />
            <div lkAlertTitle>Chrome Prompt API (Experimental) is not enabled</div>
            <div lkAlertDescription class="mt-2 space-y-2 text-sm">
              <p>
                <code>BuddhiAI</code> uses Chrome's experimental Built-in AI
                (<code>LanguageModel</code>). Enable it in Chrome before downloading Gemini Nano:
              </p>
              <ol class="list-decimal space-y-1.5 pl-5">
                <li>Use Chrome 138+ (Desktop) on a supported device with sufficient free storage.</li>
                <li class="flex flex-wrap items-center gap-2">
                  <span>Open</span>
                  <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                    chrome://flags/#prompt-api-for-gemini-nano
                  </code>
                  <span>and set it to <strong>Enabled</strong>.</span>
                  <button
                    lkButton
                    variant="ghost"
                    size="sm"
                    type="button"
                    class="h-6 px-2 text-xs"
                    aria-label="Copy Prompt API flag URL"
                    (click)="copySnippet('chrome://flags/#prompt-api-for-gemini-nano')"
                  >
                    <lk-icon
                      [icon]="copiedSnippet() === 'chrome://flags/#prompt-api-for-gemini-nano' ? CheckIcon : CopyIcon"
                      class="size-3.5"
                    />
                    <span>{{ copiedSnippet() === 'chrome://flags/#prompt-api-for-gemini-nano' ? 'Copied' : 'Copy' }}</span>
                  </button>
                </li>
                <li class="flex flex-wrap items-center gap-2">
                  <span>Open</span>
                  <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                    chrome://flags/#optimization-guide-on-device-model
                  </code>
                  <span>and set it to <strong>Enabled BypassPerfRequirement</strong>.</span>
                  <button
                    lkButton
                    variant="ghost"
                    size="sm"
                    type="button"
                    class="h-6 px-2 text-xs"
                    aria-label="Copy Optimization Guide flag URL"
                    (click)="copySnippet('chrome://flags/#optimization-guide-on-device-model')"
                  >
                    <lk-icon
                      [icon]="copiedSnippet() === 'chrome://flags/#optimization-guide-on-device-model' ? CheckIcon : CopyIcon"
                      class="size-3.5"
                    />
                    <span>{{ copiedSnippet() === 'chrome://flags/#optimization-guide-on-device-model' ? 'Copied' : 'Copy' }}</span>
                  </button>
                </li>
                <li>
                  Relaunch Chrome, then visit
                  <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                    chrome://components
                  </code>
                  and check for updates on <strong>Optimization Guide On Device Model</strong>.
                </li>
              </ol>
            </div>
          </lk-alert>
        }

        <section aria-labelledby="system-profile-heading">
          <div lkCard size="sm" data-testid="system-profile-card">
            <div lkCardHeader>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="CpuIcon" class="size-4 text-primary" />
                  <h2 id="system-profile-heading" lkCardTitle class="text-base">
                    System Compatibility &amp; Recommendation
                  </h2>
                </div>
                @if (recommendedModelName(); as bestName) {
                  <span lkBadge variant="default" data-testid="recommended-summary-badge">
                    <lk-icon [icon]="SparklesIcon" class="size-3" />
                    Best for your system: {{ bestName }}
                  </span>
                }
              </div>
              <p lkCardDescription>{{ profile().recommendationReason }}</p>
            </div>
            <div lkCardContent>
              <dl class="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div class="rounded-lg border border-border bg-muted/40 p-3">
                  <dt class="text-xs text-muted-foreground">Prompt API</dt>
                  <dd class="mt-1 font-medium capitalize">{{ profile().promptApiStatus }}</dd>
                </div>
                <div class="rounded-lg border border-border bg-muted/40 p-3">
                  <dt class="text-xs text-muted-foreground">WebGPU</dt>
                  <dd class="mt-1 font-medium">
                    {{ profile().webGpuAvailable ? 'Available' : 'Unavailable' }}
                  </dd>
                </div>
                <div class="rounded-lg border border-border bg-muted/40 p-3">
                  <dt class="text-xs text-muted-foreground">Device Memory</dt>
                  <dd class="mt-1 font-medium">
                    {{ profile().deviceMemoryGb !== null ? profile().deviceMemoryGb + ' GB' : 'Unknown' }}
                  </dd>
                </div>
                <div class="rounded-lg border border-border bg-muted/40 p-3">
                  <dt class="text-xs text-muted-foreground">Available Storage</dt>
                  <dd class="mt-1 font-medium">
                    {{
                      profile().availableStorageBytes !== null
                        ? formatBytes(profile().availableStorageBytes)
                        : 'Unknown'
                    }}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        <section aria-labelledby="model-catalog-heading" class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 id="model-catalog-heading" class="text-lg font-medium">Available Models</h2>
            @if (modelService.hasActiveDownloads()) {
              <span lkBadge variant="secondary" data-testid="active-download-indicator">
                Download in progress — keep this tab open
              </span>
            }
          </div>

          <lk-tabs [(value)]="activeTab" data-testid="models-tabs">
            <lk-tabs-list>
              <button lkTabsTrigger value="built-in" data-testid="tab-built-in">
                <span>Built-In</span>
                @if (!profile().builtInAiSupported) {
                  <span lkBadge variant="destructive" class="ml-1.5" data-testid="built-in-not-supported-badge">
                    Not supported
                  </span>
                }
              </button>
              <button lkTabsTrigger value="web-llm" data-testid="tab-web-llm">
                <span>Web LLM</span>
              </button>
            </lk-tabs-list>

            <lk-tabs-content value="built-in" class="mt-4 space-y-4">
              @if (!profile().builtInAiSupported) {
                <lk-alert variant="destructive" data-testid="built-in-unsupported-alert">
                  <lk-icon [icon]="AlertIcon" class="size-4" />
                  <div lkAlertTitle>Built-In AI is not supported in this browser</div>
                  <div lkAlertDescription class="text-sm">
                    Your current browser does not expose Chrome Built-in AI APIs
                    (<code>LanguageModel</code>, <code>Summarizer</code>, or
                    <code>Translator</code>). Built-In models are disabled. Switch to the
                    <strong>Web LLM</strong> tab to download LiteRT-LM models from Hugging Face.
                  </div>
                </lk-alert>
              }

              <div class="grid gap-4 md:grid-cols-2">
                @for (model of modelService.builtInModels(); track model.id) {
                  <ng-container
                    *ngTemplateOutlet="modelCardTemplate; context: { $implicit: model }"
                  />
                }
              </div>
            </lk-tabs-content>

            <lk-tabs-content value="web-llm" class="mt-4 space-y-4">
              @if (!settings.hasHfToken()) {
                <lk-alert variant="default" data-testid="hf-token-missing-alert">
                  <lk-icon [icon]="KeyIcon" class="size-4" />
                  <div lkAlertTitle>Hugging Face token (HF_TOKEN) is not configured</div>
                  <div lkAlertDescription class="mt-1.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                    <span>
                      Configure your <code>HF_TOKEN</code> to download gated or rate-limited
                      LiteRT-LM models from Hugging Face.
                    </span>
                    <a
                      routerLink="/app/settings"
                      lkButton
                      variant="outline"
                      size="sm"
                      data-testid="configure-hf-token-link"
                    >
                      Configure HF_TOKEN in Settings
                    </a>
                  </div>
                </lk-alert>
              }

              <div class="grid gap-4 md:grid-cols-2">
                @for (model of modelService.webLlmModels(); track model.id) {
                  <ng-container
                    *ngTemplateOutlet="modelCardTemplate; context: { $implicit: model }"
                  />
                }
              </div>
            </lk-tabs-content>
          </lk-tabs>

          <ng-template #modelCardTemplate let-model>
            <article lkCard [attr.data-testid]="'model-card-' + model.id">
              <div lkCardHeader>
                <div class="flex flex-wrap items-start justify-between gap-2">
                  <div class="space-y-1">
                    <h3 lkCardTitle class="text-base">{{ model.name }}</h3>
                    <p class="text-xs text-muted-foreground">
                      {{ model.huggingfaceRepo ? model.huggingfaceRepo : model.provider }}
                    </p>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    @if (model.isRecommended) {
                      <span lkBadge variant="default" data-testid="best-model-badge">
                        <lk-icon [icon]="SparklesIcon" class="size-3" />
                        Best for your system
                      </span>
                    }
                    <span
                      lkBadge
                      [variant]="statusBadgeVariant(model)"
                      [attr.data-testid]="'status-badge-' + model.id"
                    >
                      {{ statusLabel(model) }}
                    </span>
                  </div>
                </div>
                <p lkCardDescription class="pt-1">{{ model.description }}</p>
              </div>

              <div lkCardContent class="space-y-3">
                <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span lkBadge variant="outline">
                    <lk-icon [icon]="HardDriveIcon" class="size-3" />
                    {{ model.sourceType === 'built-in' ? 'Chrome Managed' : 'Cache API' }}
                  </span>
                  <span>Est. size: {{ formatBytes(model.estimatedSizeBytes) }}</span>
                  @if (model.cachedBytes !== undefined) {
                    <span>Cached: {{ formatBytes(model.cachedBytes) }}</span>
                  }
                </div>

                <div class="flex flex-wrap gap-1.5">
                  @for (cap of model.capabilities; track cap) {
                    <span lkBadge variant="secondary">{{ cap }}</span>
                  }
                </div>

                @if (model.downloadState.status === 'downloading') {
                  <div class="space-y-1.5" [attr.data-testid]="'progress-container-' + model.id">
                    <div class="flex items-center justify-between text-xs">
                      <span class="font-medium">
                        {{
                          model.downloadState.indeterminate
                            ? 'Downloading…'
                            : 'Downloading (' + model.downloadState.percentage + '%)'
                        }}
                      </span>
                      <span class="text-muted-foreground">
                        {{ formatBytes(model.downloadState.loadedBytes) }}
                        @if (model.downloadState.totalBytes > 0) {
                          / {{ formatBytes(model.downloadState.totalBytes) }}
                        }
                      </span>
                    </div>
                    <lk-progress
                      [value]="model.downloadState.indeterminate ? null : model.downloadState.percentage"
                      [attr.aria-label]="model.name + ' download progress'"
                    />
                  </div>
                }

                @if (model.downloadState.status === 'error' && model.downloadState.errorMessage) {
                  <p class="text-xs text-destructive" role="alert">
                    {{ model.downloadState.errorMessage }}
                  </p>
                }

                @if (!model.downloadAbility.allowed && model.status !== 'available') {
                  <ul class="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                    @for (reason of model.downloadAbility.reasons; track reason) {
                      <li>{{ reason }}</li>
                    }
                  </ul>
                }

                @if (model.sourceType === 'built-in') {
                  <p class="text-xs text-muted-foreground">
                    Chrome manages built-in model binaries, updates, and automatic disk purges.
                  </p>
                }
              </div>

              <div lkCardFooter class="mt-auto flex flex-wrap items-center gap-2">
                @if (model.downloadState.status === 'downloading') {
                  <button
                    lkButton
                    variant="outline"
                    size="sm"
                    type="button"
                    [attr.data-testid]="'cancel-btn-' + model.id"
                    (click)="cancelDownload(model)"
                  >
                    <lk-icon [icon]="XIcon" class="size-4" />
                    <span>Cancel</span>
                  </button>
                } @else if (model.status !== 'available') {
                  <button
                    lkButton
                    variant="default"
                    size="sm"
                    type="button"
                    [disabled]="!model.isSupported || !model.downloadAbility.allowed"
                    [attr.data-testid]="'download-btn-' + model.id"
                    (click)="startDownload(model)"
                  >
                    <lk-icon [icon]="DownloadIcon" class="size-4" />
                    <span>{{ model.isSupported ? 'Download' : 'Not supported' }}</span>
                  </button>
                } @else if (model.sourceType === 'cache-api') {
                  <button
                    lkButton
                    variant="destructive"
                    size="sm"
                    type="button"
                    [attr.data-testid]="'delete-btn-' + model.id"
                    (click)="deleteModel(model)"
                  >
                    <lk-icon [icon]="TrashIcon" class="size-4" />
                    <span>Delete from Cache</span>
                  </button>
                } @else {
                  <button
                    lkButton
                    variant="outline"
                    size="sm"
                    type="button"
                    [attr.data-testid]="'reset-btn-' + model.id"
                    (click)="deleteModel(model)"
                  >
                    <lk-icon [icon]="ResetIcon" class="size-4" />
                    <span>Reset Session</span>
                  </button>
                }
              </div>
            </article>
          </ng-template>
        </section>
      </div>
    </div>
  `,
})
export class ModelsPageComponent implements OnInit {
  protected readonly modelService = inject(ModelManagementService);
  protected readonly settings = inject(SettingsService);
  private readonly doc = inject(DOCUMENT);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly profile = this.modelService.systemProfile;
  protected readonly activeTab = signal<'built-in' | 'web-llm'>('built-in');
  protected readonly copiedSnippet = signal<string | null>(null);
  protected readonly liveAnnouncement = signal<string>('');

  protected readonly showPromptApiAlert = computed(() => {
    const p = this.profile();
    return !p.promptApiSupported || p.promptApiStatus === 'unavailable';
  });

  protected readonly recommendedModelName = computed(() => {
    const id = this.profile().recommendedModelId;
    if (!id) return null;
    return this.modelService.models().find((m) => m.id === id)?.name ?? null;
  });

  protected readonly AlertIcon = AlertTriangle;
  protected readonly CheckIcon = Check;
  protected readonly CopyIcon = Copy;
  protected readonly CpuIcon = Cpu;
  protected readonly DownloadIcon = Download;
  protected readonly HardDriveIcon = HardDrive;
  protected readonly KeyIcon = KeyRound;
  protected readonly RefreshIcon = RefreshCw;
  protected readonly ResetIcon = RotateCcw;
  protected readonly SparklesIcon = Sparkles;
  protected readonly TrashIcon = Trash2;
  protected readonly XIcon = X;

  protected readonly formatBytes = formatBytes;

  ngOnInit(): void {
    void this.modelService.refreshStatus();
  }

  protected async refresh(): Promise<void> {
    await this.modelService.refreshStatus();
    this.liveAnnouncement.set('Model availability status refreshed.');
  }

  protected async startDownload(model: ManagedModelView): Promise<void> {
    this.liveAnnouncement.set(`Starting download for ${model.name}.`);
    await this.modelService.downloadModel(model.id);
    const updated = this.modelService.models().find((m) => m.id === model.id);
    if (updated?.status === 'available') {
      this.liveAnnouncement.set(`${model.name} is now available.`);
    } else if (updated?.downloadState.status === 'error') {
      this.liveAnnouncement.set(
        `Download failed for ${model.name}: ${updated.downloadState.errorMessage ?? 'Unknown error'}`,
      );
    }
  }

  protected cancelDownload(model: ManagedModelView): void {
    this.modelService.cancelDownload(model.id);
    this.liveAnnouncement.set(`Cancelled download for ${model.name}.`);
  }

  protected async deleteModel(model: ManagedModelView): Promise<void> {
    await this.modelService.deleteModel(model.id);
    this.liveAnnouncement.set(
      model.sourceType === 'cache-api'
        ? `Removed ${model.name} from browser cache.`
        : `Reset active session for ${model.name}.`,
    );
  }

  protected async copySnippet(text: string): Promise<void> {
    if (!this.isBrowser) return;
    try {
      await this.doc.defaultView?.navigator?.clipboard?.writeText(text);
      this.copiedSnippet.set(text);
      this.liveAnnouncement.set(`Copied ${text} to clipboard.`);
      setTimeout(() => {
        if (this.copiedSnippet() === text) {
          this.copiedSnippet.set(null);
        }
      }, 2000);
    } catch {
      this.copiedSnippet.set(null);
    }
  }

  protected statusLabel(model: ManagedModelView): string {
    if (!model.isSupported) {
      return 'Not supported';
    }
    switch (model.status) {
      case 'available':
        return 'Available';
      case 'downloadable':
        return 'Downloadable';
      case 'downloading':
        return 'Downloading';
      case 'error':
        return 'Error';
      default:
        return 'Unavailable';
    }
  }

  protected statusBadgeVariant(model: ManagedModelView): BadgeVariant {
    if (!model.isSupported) {
      return 'destructive';
    }
    switch (model.status) {
      case 'available':
        return 'default';
      case 'downloadable':
        return 'secondary';
      case 'downloading':
        return 'outline';
      case 'error':
      case 'unavailable':
        return 'destructive';
    }
  }
}
