import { Component, computed, inject, input } from '@angular/core';
import {
  LucideAlertTriangle,
  LucideDownload,
  LucideExternalLink,
  LucideHardDrive,
  LucideScale,
  LucideTrash2,
  LucideX,
} from '@lucide/angular';
import { LkAlert, LkAlertDescription, LkAlertTitle } from '../ui/alert';
import { LkBadge, type BadgeVariant } from '../ui/badge';
import { LkButton } from '../ui/button';
import { LkIcon } from '../ui/icon/icon';
import { LkProgress } from '../ui/progress';
import type { CompatibilityStatus } from '../../services/model-management.types';
import { OnnxModelManagementService } from '../../services/onnx/onnx-model-management.service';
import type { OnnxModelView } from '../../services/onnx/onnx-model-management.types';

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
  selector: 'app-onnx-model-card',
  imports: [
    LkAlert,
    LkAlertTitle,
    LkAlertDescription,
    LkBadge,
    LkButton,
    LkIcon,
    LkProgress,
  ],
  template: `
    @let m = model();
    <article
      class="flex h-full flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5 text-card-foreground shadow-xs"
      [attr.data-testid]="'onnx-model-card-' + m.id"
    >
      <div class="space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-base font-semibold leading-snug">{{ m.name }}</h3>
              <span lkBadge variant="outline" data-testid="onnx-model-license-badge">
                <lk-icon [icon]="ScaleIcon" class="size-3" />
                OpenRAIL++-M
              </span>
            </div>
            <p class="text-xs text-muted-foreground">
              {{ m.provider }} · {{ m.runtime }} · WebGPU FP16
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <span
              lkBadge
              [variant]="compatibilityBadgeVariant(m.compatibility.status)"
              [attr.data-testid]="'onnx-compat-badge-' + m.id"
            >
              {{ compatibilityLabel(m.compatibility.status) }}
            </span>
            <span
              lkBadge
              [variant]="statusBadgeVariant(m)"
              [attr.data-testid]="'onnx-status-badge-' + m.id"
            >
              {{ statusLabel(m) }}
            </span>
          </div>
        </div>

        <p class="text-sm text-muted-foreground">{{ m.description }}</p>

        <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span class="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5">
            <lk-icon [icon]="HardDriveIcon" class="size-3" />
            <span>{{ formatBytes(m.status === 'available' ? m.cachedBytes : m.estimatedSizeBytes) }}</span>
          </span>
          <span class="rounded-md border border-border bg-muted/40 px-2 py-0.5">
            {{ m.totalFileCount }} files
          </span>
          @for (cap of m.capabilities; track cap) {
            <span class="rounded-md border border-border bg-muted/40 px-2 py-0.5">{{ cap }}</span>
          }
          <a
            [href]="huggingFaceUrl()"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
          >
            <span>{{ m.huggingfaceRepo }}</span>
            <lk-icon [icon]="ExternalLinkIcon" class="size-3" />
          </a>
        </div>

        <p
          class="rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
          data-testid="onnx-license-notice"
        >
          {{ m.licenseNotice }}
        </p>

        @if (m.status === 'downloading') {
          <div class="space-y-2 rounded-lg border border-border bg-muted/30 p-3" data-testid="onnx-download-progress">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span class="font-medium text-foreground">
                @if (m.activeFileLabel) {
                  Downloading {{ m.activeFileLabel }}…
                } @else {
                  Downloading model package…
                }
              </span>
              <span class="tabular-nums text-muted-foreground">
                {{ formatBytes(m.downloadState.loadedBytes) }} /
                {{ formatBytes(m.downloadState.totalBytes || m.estimatedSizeBytes) }}
                @if (!m.downloadState.indeterminate) {
                  · {{ m.downloadState.percentage }}%
                }
              </span>
            </div>
            <lk-progress
              [value]="m.downloadState.indeterminate ? null : m.downloadState.percentage"
              [max]="100"
              [attr.aria-label]="'Downloading ' + m.name"
            />
          </div>
        }

        @if (m.status === 'error' && m.downloadState.errorMessage) {
          <lk-alert variant="destructive" role="alert" data-testid="onnx-error-alert">
            <lk-icon [icon]="AlertIcon" class="size-4" />
            <div lkAlertTitle>Download failed</div>
            <div lkAlertDescription class="text-xs">
              {{ m.downloadState.errorMessage }}
            </div>
          </lk-alert>
        }

        @if (m.status === 'unavailable' || !m.isSupported) {
          <lk-alert variant="destructive" role="alert" data-testid="onnx-unavailable-alert">
            <lk-icon [icon]="AlertIcon" class="size-4" />
            <div lkAlertTitle>Unsupported on this device</div>
            <div lkAlertDescription class="space-y-1 text-xs">
              @if (m.compatibility.warnings.length > 0) {
                <ul class="list-disc space-y-0.5 pl-4">
                  @for (warning of m.compatibility.warnings; track warning) {
                    <li>{{ warning }}</li>
                  }
                </ul>
              } @else {
                <p>Requires a WebGPU adapter with <code>shader-f16</code> support and sufficient storage.</p>
              }
            </div>
          </lk-alert>
        }
      </div>

      <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
        @if (m.status === 'downloading') {
          <button
            lkButton
            variant="outline"
            size="sm"
            type="button"
            [attr.data-testid]="'onnx-cancel-btn-' + m.id"
            (click)="cancelDownload()"
          >
            <lk-icon [icon]="XIcon" class="size-4" />
            <span>Cancel</span>
          </button>
        } @else if (m.status === 'available') {
          <span class="mr-auto text-xs text-muted-foreground">
            Cached: {{ formatBytes(m.cachedBytes) }} ({{ m.cachedFileCount }}/{{ m.totalFileCount }} files)
          </span>
          <button
            lkButton
            variant="destructive"
            size="sm"
            type="button"
            [attr.data-testid]="'onnx-delete-btn-' + m.id"
            (click)="deleteModel()"
          >
            <lk-icon [icon]="TrashIcon" class="size-4" />
            <span>Delete</span>
          </button>
        } @else if (m.status === 'error') {
          <button
            lkButton
            variant="default"
            size="sm"
            type="button"
            [disabled]="!m.isSupported"
            [attr.data-testid]="'onnx-retry-btn-' + m.id"
            (click)="downloadModel()"
          >
            <lk-icon [icon]="DownloadIcon" class="size-4" />
            <span>Retry</span>
          </button>
        } @else {
          <button
            lkButton
            variant="default"
            size="sm"
            type="button"
            [disabled]="!m.isSupported || !m.downloadAbility.allowed"
            [attr.data-testid]="'onnx-download-btn-' + m.id"
            (click)="downloadModel()"
          >
            <lk-icon [icon]="DownloadIcon" class="size-4" />
            <span>Download</span>
          </button>
        }
      </div>
    </article>
  `,
})
export class OnnxModelCardComponent {
  readonly model = input.required<OnnxModelView>();

  private readonly onnxModelService = inject(OnnxModelManagementService);

  protected readonly huggingFaceUrl = computed(
    () => `https://huggingface.co/${this.model().huggingfaceRepo}`,
  );

  protected readonly AlertIcon = LucideAlertTriangle;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly ExternalLinkIcon = LucideExternalLink;
  protected readonly HardDriveIcon = LucideHardDrive;
  protected readonly ScaleIcon = LucideScale;
  protected readonly TrashIcon = LucideTrash2;
  protected readonly XIcon = LucideX;

  protected readonly formatBytes = formatBytes;

  protected downloadModel(): void {
    void this.onnxModelService.downloadModel(this.model().id);
  }

  protected cancelDownload(): void {
    this.onnxModelService.cancelDownload(this.model().id);
  }

  protected deleteModel(): void {
    void this.onnxModelService.deleteModel(this.model().id);
  }

  protected compatibilityLabel(status: CompatibilityStatus): string {
    switch (status) {
      case 'optimal':
        return 'Optimal';
      case 'supported':
        return 'Supported';
      case 'marginal':
        return 'Marginal';
      case 'unsupported':
        return 'Unsupported';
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

  protected statusLabel(model: OnnxModelView): string {
    if (!model.isSupported && model.status !== 'available') {
      return 'Unsupported';
    }
    switch (model.status) {
      case 'available':
        return 'Ready';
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

  protected statusBadgeVariant(model: OnnxModelView): BadgeVariant {
    if (!model.isSupported && model.status !== 'available') {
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
