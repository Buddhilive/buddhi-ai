import { Component, computed, inject, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideCpu,
  LucideHardDrive,
  LucideMemoryStick,
  LucideRefreshCw,
  LucideSparkles,
  LucideZap,
} from '@lucide/angular';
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
import { ModelManagementService } from '../../services/model-management.service';
import type { CompatibilityStatus, ManagedModelView } from '../../services/model-management.types';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return 'Unknown';
  }
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.max(
    0,
    Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1),
  );
  const value = bytes / 1024 ** exp;
  return `${value >= 10 || exp === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exp]}`;
}

@Component({
  selector: 'app-system-info-page',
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
    <app-chat-header threadTitle="System Info" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex max-w-5xl flex-col gap-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <h1 class="text-2xl font-semibold tracking-tight">System Info &amp; Hardware Profiler</h1>
            <p class="text-sm text-muted-foreground">
              Detected browser hardware capabilities, active LiteRT-LM accelerator backend, and
              per-model compatibility diagnostics.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <a
              routerLink="/app/models"
              lkButton
              variant="outline"
              size="sm"
              data-testid="back-to-models-link"
            >
              <lk-icon [icon]="ArrowLeftIcon" class="size-4" />
              <span>Models</span>
            </a>
            <button
              lkButton
              variant="outline"
              size="sm"
              type="button"
              [disabled]="modelService.isRefreshing()"
              (click)="refresh()"
              data-testid="refresh-system-info-btn"
            >
              <lk-icon [icon]="RefreshIcon" class="size-4" />
              <span>{{ modelService.isRefreshing() ? 'Probing…' : 'Re-run Probes' }}</span>
            </button>
          </div>
        </div>

        <section aria-labelledby="active-backend-heading">
          <div lkCard size="sm" data-testid="active-backend-card">
            <div lkCardHeader>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="ZapIcon" class="size-4 text-primary" />
                  <h2 id="active-backend-heading" lkCardTitle class="text-base">
                    Active LiteRT-LM Backend &amp; Recommendation
                  </h2>
                </div>
                <span lkBadge variant="default" data-testid="active-backend-badge">
                  {{ activeBackendLabel() }}
                </span>
              </div>
              <p lkCardDescription>{{ profile().recommendationReason }}</p>
            </div>
            <div lkCardContent>
              <dl class="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div class="rounded-lg border border-border bg-muted/40 p-3">
                  <dt class="text-xs text-muted-foreground">Selected Backend</dt>
                  <dd class="mt-1 font-medium uppercase">{{ profile().activeBackend ?? 'wasm' }}</dd>
                </div>
                <div class="rounded-lg border border-border bg-muted/40 p-3">
                  <dt class="text-xs text-muted-foreground">Built-in AI</dt>
                  <dd class="mt-1 font-medium capitalize">{{ profile().promptApiStatus }}</dd>
                </div>
                <div class="rounded-lg border border-border bg-muted/40 p-3">
                  <dt class="text-xs text-muted-foreground">Device Memory</dt>
                  <dd class="mt-1 font-medium">{{ deviceMemoryLabel() }}</dd>
                </div>
                <div class="rounded-lg border border-border bg-muted/40 p-3">
                  <dt class="text-xs text-muted-foreground">Available Storage</dt>
                  <dd class="mt-1 font-medium">{{ formatBytes(profile().availableStorageBytes) }}</dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        <section aria-labelledby="hardware-specs-heading" class="grid gap-4 md:grid-cols-2">
          <h2 id="hardware-specs-heading" class="sr-only">Detected Hardware Specifications</h2>

          <div lkCard size="sm" data-testid="gpu-specs-card">
            <div lkCardHeader>
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="CpuIcon" class="size-4 text-primary" />
                  <h3 lkCardTitle class="text-base">GPU &amp; WebGPU</h3>
                </div>
                <span
                  lkBadge
                  [variant]="webgpuBadgeVariant()"
                  data-testid="webgpu-status-badge"
                >
                  {{ webgpuStatusLabel() }}
                </span>
              </div>
            </div>
            <div lkCardContent>
              <dl class="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt class="text-xs text-muted-foreground">Adapter</dt>
                  <dd class="mt-0.5 font-medium">{{ gpuDisplayName() }}</dd>
                </div>
                <div>
                  <dt class="text-xs text-muted-foreground">Vendor / Arch</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ hardware()?.webgpu?.vendor ?? 'Unknown' }}
                    @if (hardware()?.webgpu?.architecture) {
                      <span>({{ hardware()?.webgpu?.architecture }})</span>
                    }
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-muted-foreground">Max Buffer Size</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ formatBytes(hardware()?.webgpu?.maxBufferSize) }}
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-muted-foreground">shader-f16</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ hardware()?.webgpu?.shaderF16Supported ? 'Supported' : 'Unavailable' }}
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-muted-foreground">Storage Binding Limit</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ formatBytes(hardware()?.webgpu?.maxStorageBufferBindingSize) }}
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-muted-foreground">Workgroup Storage</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ formatBytes(hardware()?.webgpu?.maxComputeWorkgroupStorageSize) }}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <div lkCard size="sm" data-testid="npu-cpu-specs-card">
            <div lkCardHeader>
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="MemoryIcon" class="size-4 text-primary" />
                  <h3 lkCardTitle class="text-base">NPU (WebNN), CPU &amp; Memory</h3>
                </div>
                <span
                  lkBadge
                  [variant]="hardware()?.webnn?.npuAvailable ? 'default' : 'secondary'"
                >
                  {{ hardware()?.webnn?.npuAvailable ? 'WebNN NPU Ready' : 'No NPU Context' }}
                </span>
              </div>
            </div>
            <div lkCardContent>
              <dl class="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt class="text-xs text-muted-foreground">WebNN API</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ hardware()?.webnn?.supported ? 'Available' : 'Unavailable' }}
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-muted-foreground">WebNN GPU Context</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ hardware()?.webnn?.gpuAvailable ? 'Available' : 'Unavailable' }}
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-muted-foreground">CPU Cores</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ hardware()?.cpu?.hardwareConcurrency ?? 'Unknown' }}
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-muted-foreground">CPU Architecture</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ cpuArchLabel() }}
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-muted-foreground">JS Heap Limit</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ formatBytes(hardware()?.memory?.jsHeapSizeLimitBytes) }}
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-muted-foreground">Storage Quota</dt>
                  <dd class="mt-0.5 font-medium">
                    {{ formatBytes(hardware()?.storage?.quotaBytes) }}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        <section aria-labelledby="ranked-models-heading" class="space-y-3">
          <div class="flex items-center gap-2">
            <lk-icon [icon]="SparklesIcon" class="size-4 text-primary" />
            <h2 id="ranked-models-heading" class="text-lg font-medium">
              Ranked LiteRT-LM Model Compatibility
            </h2>
          </div>

          <div class="grid gap-4 md:grid-cols-2">
            @for (model of rankedLiteRtModels(); track model.id) {
              <article lkCard size="sm" [attr.data-testid]="'system-model-' + model.id">
                <div lkCardHeader>
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 lkCardTitle class="text-base">{{ model.name }}</h3>
                      <p class="text-xs text-muted-foreground">
                        {{ formatBytes(model.estimatedSizeBytes) }} · Est. runtime
                        {{ model.compatibility?.estimatedMemoryMB ?? 0 }} MB
                      </p>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span lkBadge variant="outline" class="uppercase">
                        {{ model.compatibility?.recommendedAccelerator ?? 'wasm' }}
                      </span>
                      <span
                        lkBadge
                        [variant]="compatibilityBadgeVariant(model.compatibility?.status)"
                        [attr.data-testid]="'compatibility-badge-' + model.id"
                        class="capitalize"
                      >
                        {{ model.compatibility?.status ?? 'unsupported' }}
                      </span>
                    </div>
                  </div>
                </div>
                @if (model.compatibility?.warnings?.length) {
                  <div lkCardContent>
                    <ul class="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                      @for (warning of model.compatibility?.warnings; track warning) {
                        <li>{{ warning }}</li>
                      }
                    </ul>
                  </div>
                }
              </article>
            }
          </div>
        </section>
      </div>
    </div>
  `,
})
export class SystemInfoPageComponent implements OnInit {
  protected readonly modelService = inject(ModelManagementService);
  protected readonly profile = this.modelService.systemProfile;
  protected readonly hardware = computed(() => this.profile().hardwareProfile);

  protected readonly ArrowLeftIcon = LucideArrowLeft;
  protected readonly CpuIcon = LucideCpu;
  protected readonly HardDriveIcon = LucideHardDrive;
  protected readonly MemoryIcon = LucideMemoryStick;
  protected readonly RefreshIcon = LucideRefreshCw;
  protected readonly SparklesIcon = LucideSparkles;
  protected readonly ZapIcon = LucideZap;

  protected readonly rankedLiteRtModels = computed<readonly ManagedModelView[]>(() => {
    const rank: Record<CompatibilityStatus, number> = {
      optimal: 0,
      supported: 1,
      marginal: 2,
      unsupported: 3,
    };
    return this.modelService
      .models()
      .filter((m) => m.sourceType === 'cache-api')
      .slice()
      .sort((a, b) => {
        const ra = rank[a.compatibility?.status ?? 'unsupported'];
        const rb = rank[b.compatibility?.status ?? 'unsupported'];
        return ra - rb;
      });
  });

  ngOnInit(): void {
    void this.modelService.refreshStatus();
  }

  protected refresh(): void {
    void this.modelService.refreshStatus();
  }

  protected formatBytes(bytes: number | null | undefined): string {
    return formatBytes(bytes);
  }

  protected activeBackendLabel(): string {
    const backend = this.profile().activeBackend ?? 'wasm';
    switch (backend) {
      case 'webgpu':
        return 'WebGPU Hardware';
      case 'webnn':
        return 'WebNN NPU';
      case 'wasm':
        return 'WASM CPU';
    }
  }

  protected deviceMemoryLabel(): string {
    const mem = this.hardware()?.memory;
    if (!mem || mem.deviceMemoryGb === null) return 'Unknown';
    return mem.isDeviceMemoryCapped ? `${mem.deviceMemoryGb}+ GB` : `${mem.deviceMemoryGb} GB`;
  }

  protected webgpuStatusLabel(): string {
    const gpu = this.hardware()?.webgpu;
    if (!gpu?.available) return 'Unavailable';
    if (gpu.isFallbackAdapter) return 'Software Fallback';
    return 'Hardware Accelerated';
  }

  protected webgpuBadgeVariant(): BadgeVariant {
    const gpu = this.hardware()?.webgpu;
    if (!gpu?.available) return 'destructive';
    if (gpu.isFallbackAdapter) return 'secondary';
    return 'default';
  }

  protected gpuDisplayName(): string {
    const gpu = this.hardware()?.webgpu;
    if (!gpu) return 'Unknown';
    return (
      gpu.description ??
      gpu.device ??
      gpu.webglFallbackRenderer ??
      (gpu.available ? 'WebGPU Adapter' : 'Unavailable')
    );
  }

  protected cpuArchLabel(): string {
    const cpu = this.hardware()?.cpu;
    if (!cpu?.architecture) return 'Unknown';
    return cpu.bitness ? `${cpu.architecture} (${cpu.bitness}-bit)` : cpu.architecture;
  }

  protected compatibilityBadgeVariant(status?: CompatibilityStatus): BadgeVariant {
    switch (status) {
      case 'optimal':
        return 'default';
      case 'supported':
        return 'secondary';
      case 'marginal':
        return 'outline';
      default:
        return 'destructive';
    }
  }
}
