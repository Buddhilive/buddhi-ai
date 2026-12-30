import { DOCUMENT, isPlatformBrowser, NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideAlertTriangle,
  LucideCheck,
  LucideCopy,
  LucideCpu,
  LucideDownload,
  LucideExternalLink,
  LucideHardDrive,
  LucideKeyRound,
  LucideRefreshCw,
  LucideRotateCcw,
  LucideSparkles,
  LucideTrash2,
  LucideUpload,
  LucideX,
} from '@lucide/angular';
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
import { OnnxModelCardComponent } from '../../components/onnx-model-card/onnx-model-card.component';
import { ModelManagementService } from '../../services/model-management.service';
import type { CompatibilityStatus, ManagedModelView } from '../../services/model-management.types';
import { OnnxModelManagementService } from '../../services/onnx/onnx-model-management.service';
import { SettingsService } from '../../services/settings.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.max(
    0,
    Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1),
  );
  const value = bytes / 1024 ** exp;
  return `${value >= 10 || exp === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exp]}`;
}

@Component({
  selector: 'app-models-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    ChatHeaderComponent,
    OnnxModelCardComponent,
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
            [disabled]="isRefreshingAny()"
            (click)="refresh()"
          >
            <lk-icon [icon]="RefreshIcon" class="size-4" />
            <span>{{ isRefreshingAny() ? 'Checking…' : 'Refresh Status' }}</span>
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
                <div class="flex flex-wrap items-center gap-2">
                  @if (recommendedModelName(); as bestName) {
                    <span lkBadge variant="default" data-testid="recommended-summary-badge">
                      <lk-icon [icon]="SparklesIcon" class="size-3" />
                      Best for your system: {{ bestName }}
                    </span>
                  }
                  <a
                    routerLink="/app/system-info"
                    lkButton
                    variant="outline"
                    size="sm"
                    data-testid="open-system-info-link"
                  >
                    Full System Info
                  </a>
                </div>
              </div>
              <p lkCardDescription>{{ profile().recommendationReason }}</p>
            </div>
            <div lkCardContent>
              <dl class="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div class="rounded-lg border border-border bg-muted/40 p-3">
                  <dt class="text-xs text-muted-foreground">Active Backend</dt>
                  <dd class="mt-1 font-medium uppercase" data-testid="summary-active-backend">
                    {{ profile().activeBackend ?? 'wasm' }}
                  </dd>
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
                    {{
                      profile().deviceMemoryGb !== null
                        ? (profile().hardwareProfile?.memory?.isDeviceMemoryCapped
                            ? profile().deviceMemoryGb + '+ GB'
                            : profile().deviceMemoryGb + ' GB')
                        : 'Unknown'
                    }}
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

        @if (!settings.hasHfToken()) {
          <lk-alert variant="default" data-testid="hf-token-missing-alert">
            <lk-icon [icon]="KeyIcon" class="size-4" />
            <div lkAlertTitle>Hugging Face token (HF_TOKEN) is not configured</div>
            <div lkAlertDescription class="mt-1.5 flex flex-wrap items-center justify-between gap-3 text-sm">
              <span>
                Configure your <code>HF_TOKEN</code> to download gated or rate-limited LiteRT-LM
                models from Hugging Face.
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

        <section aria-labelledby="model-catalog-heading" class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 id="model-catalog-heading" class="text-lg font-medium">Available Models</h2>
            @if (hasAnyActiveDownloads()) {
              <span lkBadge variant="secondary" data-testid="active-download-indicator">
                Transfer in progress — keep this tab open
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
              <button lkTabsTrigger value="embeddings" data-testid="tab-embeddings">
                <span>Embeddings</span>
              </button>
              <button lkTabsTrigger value="onnx" data-testid="tab-onnx">
                <span>ONNX</span>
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
                    <code>Translator</code>). Built-In models are disabled. For non-Chrome
                    browsers, we recommend using the <strong>LiteRT-LM based Web LLM</strong>
                    approach in the <strong>Web LLM</strong> tab.
                  </div>
                </lk-alert>
              }

              <!-- <div
                class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-card p-4"
                data-testid="experimental-gemma4-card"
              >
                <div class="space-y-1">
                  <div class="flex items-center gap-2">
                    <span id="gemma4-switch-label" class="text-sm font-medium">
                      Experimental Gemma 4 (Built-in AI)
                    </span>
                    <span lkBadge variant="secondary">Experimental</span>
                  </div>
                  <p id="gemma4-switch-desc" class="text-xs text-muted-foreground">
                    Gemini Nano is the default. Toggle on to use Chrome's experimental Gemma 4
                    Built-in AI backend with Multi-Token Prediction (MTP).
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  [attr.aria-checked]="settings.experimentalGemma4BuiltIn()"
                  aria-labelledby="gemma4-switch-label"
                  aria-describedby="gemma4-switch-desc"
                  data-testid="experimental-gemma4-switch"
                  (click)="toggleExperimentalGemma4()"
                  class="inline-flex min-h-9 min-w-16 items-center gap-2 rounded-full border border-border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  [class.bg-primary]="settings.experimentalGemma4BuiltIn()"
                  [class.text-primary-foreground]="settings.experimentalGemma4BuiltIn()"
                  [class.bg-muted]="!settings.experimentalGemma4BuiltIn()"
                  [class.text-foreground]="!settings.experimentalGemma4BuiltIn()"
                >
                  <span
                    class="inline-block size-3.5 rounded-full transition-transform"
                    [class.bg-primary-foreground]="settings.experimentalGemma4BuiltIn()"
                    [class.bg-foreground]="!settings.experimentalGemma4BuiltIn()"
                    [class.translate-x-0.5]="settings.experimentalGemma4BuiltIn()"
                  ></span>
                  <span>{{ settings.experimentalGemma4BuiltIn() ? 'On' : 'Off' }}</span>
                </button>
              </div> -->

              @if (settings.experimentalGemma4BuiltIn()) {
                <lk-alert variant="default" data-testid="gemma4-flags-alert">
                  <lk-icon [icon]="SparklesIcon" class="size-4" />
                  <div lkAlertTitle>Enable Chrome flags for Experimental Gemma 4</div>
                  <div lkAlertDescription class="mt-2 space-y-2 text-sm">
                    <p>
                      To run experimental Gemma 4 with Chrome Built-in AI, enable both flags below,
                      relaunch Chrome, and then click <strong>Download</strong> on the Built-in AI
                      card:
                    </p>
                    <ol class="list-decimal space-y-1.5 pl-5">
                      <li class="flex flex-wrap items-center gap-2">
                        <span>Open</span>
                        <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                          chrome://flags/#gemma4-for-built-in-ai
                        </code>
                        <span>and set it to <strong>Enabled</strong>.</span>
                        <button
                          lkButton
                          variant="ghost"
                          size="sm"
                          type="button"
                          class="h-6 px-2 text-xs"
                          aria-label="Copy Gemma 4 Built-in AI flag URL"
                          (click)="copySnippet('chrome://flags/#gemma4-for-built-in-ai')"
                        >
                          <lk-icon
                            [icon]="copiedSnippet() === 'chrome://flags/#gemma4-for-built-in-ai' ? CheckIcon : CopyIcon"
                            class="size-3.5"
                          />
                          <span>
                            {{
                              copiedSnippet() === 'chrome://flags/#gemma4-for-built-in-ai'
                                ? 'Copied'
                                : 'Copy'
                            }}
                          </span>
                        </button>
                      </li>
                      <li class="flex flex-wrap items-center gap-2">
                        <span>Open</span>
                        <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                          chrome://flags/#built-in-ai-mtp
                        </code>
                        <span>
                          and set it to <strong>Enabled</strong> (enables Multi-Token Prediction
                          speculative decoding with <code>samplingMode: "most-predictable"</code>).
                        </span>
                        <button
                          lkButton
                          variant="ghost"
                          size="sm"
                          type="button"
                          class="h-6 px-2 text-xs"
                          aria-label="Copy Built-in AI MTP flag URL"
                          (click)="copySnippet('chrome://flags/#built-in-ai-mtp')"
                        >
                          <lk-icon
                            [icon]="copiedSnippet() === 'chrome://flags/#built-in-ai-mtp' ? CheckIcon : CopyIcon"
                            class="size-3.5"
                          />
                          <span>
                            {{
                              copiedSnippet() === 'chrome://flags/#built-in-ai-mtp'
                                ? 'Copied'
                                : 'Copy'
                            }}
                          </span>
                        </button>
                      </li>
                      <li>
                        <strong>Relaunch / reload Chrome</strong>, then return here and click
                        <strong>Download</strong> below to start downloading the model.
                      </li>
                    </ol>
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
              <div class="grid gap-4 md:grid-cols-2">
                @for (model of modelService.webLlmModels(); track model.id) {
                  <ng-container
                    *ngTemplateOutlet="modelCardTemplate; context: { $implicit: model }"
                  />
                }
              </div>
            </lk-tabs-content>

            <lk-tabs-content value="embeddings" class="mt-4 space-y-4">
              <div class="grid gap-4 md:grid-cols-2">
                @for (model of modelService.embeddingModels(); track model.id) {
                  <ng-container
                    *ngTemplateOutlet="modelCardTemplate; context: { $implicit: model }"
                  />
                }
              </div>
            </lk-tabs-content>

            <lk-tabs-content value="onnx" class="mt-4 space-y-4">
              <div class="grid gap-4 md:grid-cols-2">
                @for (model of onnxModelService.models(); track model.id) {
                  <app-onnx-model-card [model]="model" />
                }
              </div>
            </lk-tabs-content>
          </lk-tabs>

          <ng-template #modelCardTemplate let-model>
            <article lkCard [attr.data-testid]="'model-card-' + model.id">
              <div lkCardHeader>
                <div class="flex flex-wrap items-start justify-between gap-2">
                  <div class="space-y-1">
                    <h3 lkCardTitle class="text-base">{{ displayModelName(model) }}</h3>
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
                    @if (model.compatibility; as compat) {
                      <span
                        lkBadge
                        [variant]="compatibilityBadgeVariant(compat.status)"
                        [attr.data-testid]="'compatibility-badge-' + model.id"
                        class="capitalize"
                      >
                        {{ compat.status }}
                      </span>
                    }
                  </div>
                </div>
                <p lkCardDescription class="pt-1">{{ displayModelDescription(model) }}</p>
              </div>

              <div lkCardContent class="space-y-3">
                <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span lkBadge variant="outline">
                    <lk-icon [icon]="HardDriveIcon" class="size-3" />
                    {{ model.sourceType === 'built-in' ? 'Chrome Managed' : 'Cache API' }}
                  </span>
                  <span>Est. size: {{ formatBytes(model.estimatedSizeBytes) }}</span>
                  @if (model.compatibility; as compat) {
                    <span lkBadge variant="outline" class="uppercase">
                      {{ compat.recommendedAccelerator }}
                    </span>
                    <span>Est. RAM: {{ compat.estimatedMemoryMB }} MB</span>
                  }
                  @if (model.cachedBytes !== undefined) {
                    <span>Cached: {{ formatBytes(model.cachedBytes) }}</span>
                  }
                </div>

                @if (model.compatibility?.warnings?.length) {
                  <ul
                    class="list-disc space-y-1 pl-4 text-xs text-muted-foreground"
                    [attr.data-testid]="'compatibility-warnings-' + model.id"
                  >
                    @for (warning of model.compatibility?.warnings; track warning) {
                      <li>{{ warning }}</li>
                    }
                  </ul>
                }

                <div class="flex flex-wrap gap-1.5">
                  @for (cap of model.capabilities; track cap) {
                    <span lkBadge variant="secondary">{{ cap }}</span>
                  }
                </div>

                @if (model.sourceType === 'cache-api' && model.expectedFilename) {
                  <p class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground" [attr.data-testid]="'expected-filename-' + model.id">
                    <span>
                      Expected file:
                      <code class="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">{{ model.expectedFilename }}</code>
                    </span>
                    @if (model.downloadUrl) {
                      <a
                        [href]="model.downloadUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 underline-offset-2 hover:text-foreground hover:underline"
                        [attr.data-testid]="'hf-file-link-' + model.id"
                      >
                        <span>Hugging Face</span>
                        <lk-icon [icon]="ExternalLinkIcon" class="size-3" />
                      </a>
                    }
                  </p>
                }

                @if (model.downloadState.status === 'downloading' && !model.downloadState.isBackgroundSync) {
                  <div class="space-y-1.5" [attr.data-testid]="'progress-container-' + model.id">
                    <div class="flex items-center justify-between text-xs">
                      <span class="font-medium">
                        {{
                          model.downloadState.mode === 'upload'
                            ? model.downloadState.indeterminate
                              ? 'Uploading…'
                              : 'Uploading (' + model.downloadState.percentage + '%)'
                            : model.downloadState.indeterminate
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
                      [attr.aria-label]="model.name + (model.downloadState.mode === 'upload' ? ' upload progress' : ' download progress')"
                    />
                  </div>
                } @else if (model.downloadState.status === 'downloading' && model.downloadState.isBackgroundSync) {
                  <div class="flex items-center gap-2" [attr.data-testid]="'bg-sync-chip-' + model.id">
                    <span lkBadge variant="outline">
                      Downloading in background — syncing…
                    </span>
                  </div>
                }

                @if (model.status === 'downloading' && model.downloadState.status !== 'downloading') {
                  <p class="text-xs text-muted-foreground" [attr.data-testid]="'bg-download-note-' + model.id">
                    Chrome is downloading this model in the background. Click
                    <strong>Sync Download</strong> to track progress.
                  </p>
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
                    <span>
                      {{
                        !model.isSupported
                          ? 'Not supported'
                          : model.status === 'downloading'
                            ? 'Sync Download'
                            : 'Download'
                      }}
                    </span>
                  </button>
                  @if (model.sourceType === 'cache-api') {
                    <input
                      #uploadInput
                      type="file"
                      accept=".litertlm"
                      class="hidden"
                      [attr.aria-label]="'Upload local file for ' + model.name"
                      [attr.data-testid]="'upload-input-' + model.id"
                      (change)="onLocalModelSelected(model, $event)"
                    />
                    <button
                      lkButton
                      variant="outline"
                      size="sm"
                      type="button"
                      [disabled]="!model.isSupported || !model.uploadAbility.allowed"
                      [attr.data-testid]="'upload-btn-' + model.id"
                      (click)="uploadInput.click()"
                    >
                      <lk-icon [icon]="UploadIcon" class="size-4" />
                      <span>Upload Local</span>
                    </button>
                  }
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
  protected readonly onnxModelService = inject(OnnxModelManagementService);
  protected readonly settings = inject(SettingsService);
  private readonly doc = inject(DOCUMENT);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly profile = this.modelService.systemProfile;
  protected readonly activeTab = signal<'built-in' | 'web-llm' | 'embeddings' | 'onnx'>('built-in');
  protected readonly hasAnyActiveDownloads = computed(
    () => this.modelService.hasActiveDownloads() || this.onnxModelService.hasActiveDownloads(),
  );
  protected readonly isRefreshingAny = computed(
    () => this.modelService.isRefreshing() || this.onnxModelService.isRefreshing(),
  );
  protected readonly copiedSnippet = signal<string | null>(null);
  protected readonly liveAnnouncement = signal<string>('');

  protected readonly showPromptApiAlert = computed(() => {
    const p = this.profile();
    return !p.promptApiSupported || p.promptApiStatus === 'unavailable';
  });

  protected readonly recommendedModelName = computed(() => {
    const id = this.profile().recommendedModelId;
    if (!id) return null;
    const model = this.modelService.models().find((m) => m.id === id);
    return model ? this.displayModelName(model) : null;
  });

  protected readonly AlertIcon = LucideAlertTriangle;
  protected readonly CheckIcon = LucideCheck;
  protected readonly CopyIcon = LucideCopy;
  protected readonly CpuIcon = LucideCpu;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly ExternalLinkIcon = LucideExternalLink;
  protected readonly HardDriveIcon = LucideHardDrive;
  protected readonly KeyIcon = LucideKeyRound;
  protected readonly RefreshIcon = LucideRefreshCw;
  protected readonly ResetIcon = LucideRotateCcw;
  protected readonly SparklesIcon = LucideSparkles;
  protected readonly TrashIcon = LucideTrash2;
  protected readonly UploadIcon = LucideUpload;
  protected readonly XIcon = LucideX;

  protected readonly formatBytes = formatBytes;

  ngOnInit(): void {
    void Promise.all([
      this.modelService.refreshStatus(),
      this.onnxModelService.refreshStatus(),
    ]);
  }

  protected async refresh(): Promise<void> {
    await Promise.all([
      this.modelService.refreshStatus(),
      this.onnxModelService.refreshStatus(),
    ]);
    this.liveAnnouncement.set('Model availability status refreshed.');
  }

  protected async toggleExperimentalGemma4(): Promise<void> {
    const next = !this.settings.experimentalGemma4BuiltIn();
    await this.settings.setExperimentalGemma4BuiltIn(next);
    this.liveAnnouncement.set(
      next
        ? 'Experimental Gemma 4 for Built-in AI enabled. Follow the Chrome flag instructions before downloading.'
        : 'Experimental Gemma 4 for Built-in AI disabled. Defaulting to Gemini Nano.',
    );
  }

  protected displayModelName(model: ManagedModelView): string {
    if (model.sourceType === 'built-in' && this.settings.experimentalGemma4BuiltIn()) {
      return 'Chrome Built-in AI (Gemma 4 Experimental)';
    }
    return model.name;
  }

  protected displayModelDescription(model: ManagedModelView): string {
    if (model.sourceType === 'built-in' && this.settings.experimentalGemma4BuiltIn()) {
      return 'Experimental on-device Gemma 4 model managed by Chrome Built-in AI with Multi-Token Prediction (MTP) speculative decoding.';
    }
    return model.description;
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

  protected async onLocalModelSelected(model: ManagedModelView, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0] ?? null;
    if (input) {
      input.value = '';
    }
    if (!file) {
      return;
    }

    this.liveAnnouncement.set(`Starting upload for ${model.name}.`);
    await this.modelService.uploadLocalModel(model.id, file);
    const updated = this.modelService.models().find((m) => m.id === model.id);
    if (updated?.status === 'available') {
      this.liveAnnouncement.set(`${model.name} is now available in browser cache.`);
    } else if (updated?.downloadState.status === 'error') {
      this.liveAnnouncement.set(
        `Upload failed for ${model.name}: ${updated.downloadState.errorMessage ?? 'Unknown error'}`,
      );
    }
  }

  protected cancelDownload(model: ManagedModelView): void {
    this.modelService.cancelDownload(model.id);
    this.liveAnnouncement.set(
      model.downloadState.mode === 'upload'
        ? `Cancelled upload for ${model.name}.`
        : `Cancelled download for ${model.name}.`,
    );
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

  protected compatibilityBadgeVariant(status: CompatibilityStatus): BadgeVariant {
    switch (status) {
      case 'optimal':
        return 'default';
      case 'supported':
        return 'secondary';
      case 'marginal':
        return 'outline';
      case 'unsupported':
        return 'destructive';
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
