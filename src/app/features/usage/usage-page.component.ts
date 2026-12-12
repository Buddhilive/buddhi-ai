import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Component, computed, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideActivity,
  LucideAlertCircle,
  LucideBarChart3,
  LucideCheckCircle2,
  LucideClock,
  LucideDownload,
  LucideTrash2,
  LucideZap,
} from '@lucide/angular';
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
import { ChatDbService } from '../../services/chat-db.service';
import {
  serializeUsageToCsv,
  serializeUsageToJson,
  UsageAnalyticsService,
} from '../../services/usage-analytics.service';
import type { UsageTimeRange } from '../../services/usage-analytics.types';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import { ClearUsageAlertDialogComponent } from './clear-usage-alert-dialog.component';

const TIME_RANGE_OPTIONS: readonly { readonly value: UsageTimeRange; readonly label: string }[] = [
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: 'all', label: 'All time' },
];

function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

function formatLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 ms';
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)} s`;
  }
  return `${Math.round(ms)} ms`;
}

interface BarRect {
  readonly date: string;
  readonly label: string;
  readonly x: number;
  readonly width: number;
  readonly inputY: number;
  readonly inputHeight: number;
  readonly outputY: number;
  readonly outputHeight: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
}

interface LatencyPoint {
  readonly date: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly avgLatencyMs: number;
  readonly requestCount: number;
}

@Component({
  selector: 'app-usage-page',
  imports: [
    RouterLink,
    ChatHeaderComponent,
    ClearUsageAlertDialogComponent,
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
    <app-chat-header threadTitle="Usage" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex max-w-5xl flex-col gap-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <h1 class="text-2xl font-semibold tracking-tight">Model Usage Analytics</h1>
            <p class="text-sm text-muted-foreground">
              On-device token consumption, inference latency, and request reliability stored
              locally in your browser.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              lkButton
              variant="outline"
              size="sm"
              type="button"
              data-testid="export-csv-btn"
              [disabled]="!hasFilteredEvents()"
              (click)="exportCsv()"
            >
              <lk-icon [icon]="DownloadIcon" class="size-4" />
              <span>Export CSV</span>
            </button>
            <button
              lkButton
              variant="outline"
              size="sm"
              type="button"
              data-testid="export-json-btn"
              [disabled]="!hasFilteredEvents()"
              (click)="exportJson()"
            >
              <lk-icon [icon]="DownloadIcon" class="size-4" />
              <span>Export JSON</span>
            </button>
            <button
              lkButton
              variant="destructive"
              size="sm"
              type="button"
              data-testid="clear-usage-btn"
              [disabled]="usageService.events().length === 0"
              (click)="clearDialogOpen.set(true)"
            >
              <lk-icon [icon]="Trash2Icon" class="size-4" />
              <span>Clear Usage Data</span>
            </button>
          </div>
        </div>

        <div class="sr-only" role="status" aria-live="polite">{{ liveAnnouncement() }}</div>

        <!-- Filters -->
        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
        >
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Time range">
            @for (opt of timeRangeOptions; track opt.value) {
              <button
                lkButton
                type="button"
                size="sm"
                [variant]="usageService.timeRange() === opt.value ? 'default' : 'ghost'"
                [attr.aria-pressed]="usageService.timeRange() === opt.value"
                [attr.data-testid]="'range-' + opt.value"
                (click)="onTimeRangeChange(opt.value)"
              >
                {{ opt.label }}
              </button>
            }
          </div>

          <div class="flex items-center gap-2">
            <label for="usage-model-filter" class="text-xs font-medium text-muted-foreground">
              Model
            </label>
            <select
              id="usage-model-filter"
              data-testid="usage-model-filter"
              class="h-8 rounded-md border border-input bg-background px-2.5 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              [value]="usageService.selectedModelId()"
              (change)="onModelFilterChange($event)"
            >
              <option value="all">All models</option>
              @for (model of usageService.availableModels(); track model.id) {
                <option [value]="model.id">{{ model.name }}</option>
              }
            </select>
          </div>
        </div>

        @if (!hasFilteredEvents()) {
          <lk-card data-testid="usage-empty-state">
            <lk-card-content class="flex flex-col items-center justify-center gap-3 py-12 text-center">
              <div class="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <lk-icon [icon]="BarChart3Icon" class="size-5" />
              </div>
              <div class="space-y-1">
                <p class="text-base font-medium">No usage data for this selection</p>
                <p class="max-w-md text-sm text-muted-foreground">
                  Send a message in Chat or widen your time-range filter to inspect token usage,
                  latency, and reliability metrics.
                </p>
              </div>
              <a lkButton variant="outline" size="sm" routerLink="/app/chat">
                Go to Chat
              </a>
            </lk-card-content>
          </lk-card>
        } @else {
          <!-- Summary KPI Cards -->
          <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="usage-kpi-grid">
            <lk-card>
              <lk-card-header class="pb-2">
                <lk-card-description class="flex items-center justify-between">
                  <span>Total Tokens</span>
                  <lk-icon [icon]="ZapIcon" class="size-4 text-muted-foreground" />
                </lk-card-description>
                <lk-card-title class="text-2xl tabular-nums" data-testid="kpi-total-tokens">
                  {{ formatNumber(summary().totalTokens) }}
                </lk-card-title>
              </lk-card-header>
              <lk-card-content class="text-xs text-muted-foreground tabular-nums">
                {{ formatNumber(summary().totalInputTokens) }} in ·
                {{ formatNumber(summary().totalOutputTokens) }} out
              </lk-card-content>
            </lk-card>

            <lk-card>
              <lk-card-header class="pb-2">
                <lk-card-description class="flex items-center justify-between">
                  <span>Average Latency</span>
                  <lk-icon [icon]="ClockIcon" class="size-4 text-muted-foreground" />
                </lk-card-description>
                <lk-card-title class="text-2xl tabular-nums" data-testid="kpi-avg-latency">
                  {{ formatLatency(summary().avgLatencyMs) }}
                </lk-card-title>
              </lk-card-header>
              <lk-card-content class="text-xs text-muted-foreground tabular-nums">
                P95: {{ formatLatency(summary().p95LatencyMs) }}
              </lk-card-content>
            </lk-card>

            <lk-card>
              <lk-card-header class="pb-2">
                <lk-card-description class="flex items-center justify-between">
                  <span>Success Rate</span>
                  <lk-icon [icon]="CheckCircle2Icon" class="size-4 text-muted-foreground" />
                </lk-card-description>
                <lk-card-title class="text-2xl tabular-nums" data-testid="kpi-success-rate">
                  {{ summary().successRatePct }}%
                </lk-card-title>
              </lk-card-header>
              <lk-card-content class="text-xs text-muted-foreground tabular-nums">
                {{ summary().successCount }} ok · {{ summary().errorCount }} err ·
                {{ summary().abortedCount }} aborted
              </lk-card-content>
            </lk-card>

            <lk-card>
              <lk-card-header class="pb-2">
                <lk-card-description class="flex items-center justify-between">
                  <span>Total Requests</span>
                  <lk-icon [icon]="ActivityIcon" class="size-4 text-muted-foreground" />
                </lk-card-description>
                <lk-card-title class="text-2xl tabular-nums" data-testid="kpi-total-requests">
                  {{ formatNumber(summary().totalRequests) }}
                </lk-card-title>
              </lk-card-header>
              <lk-card-content class="text-xs text-muted-foreground">
                Across {{ modelBreakdown().length }} model(s)
              </lk-card-content>
            </lk-card>
          </div>

          <!-- Visual Charts -->
          <div class="grid gap-4 lg:grid-cols-2">
            <!-- Daily Token Usage Chart -->
            <lk-card>
              <lk-card-header>
                <lk-card-title class="text-base">Daily Token Usage</lk-card-title>
                <lk-card-description>
                  Input vs. output tokens per day
                </lk-card-description>
              </lk-card-header>
              <lk-card-content class="space-y-3">
                <div class="flex items-center gap-4 text-xs text-muted-foreground">
                  <span class="inline-flex items-center gap-1.5">
                    <span class="inline-block size-2.5 rounded-xs bg-primary"></span>
                    Output tokens
                  </span>
                  <span class="inline-flex items-center gap-1.5">
                    <span class="inline-block size-2.5 rounded-xs border border-primary bg-primary/30"></span>
                    Input tokens
                  </span>
                </div>
                <svg
                  role="img"
                  aria-labelledby="token-chart-title token-chart-desc"
                  viewBox="0 0 480 180"
                  class="h-44 w-full overflow-visible"
                  data-testid="token-trend-chart"
                >
                  <title id="token-chart-title">Daily Token Usage</title>
                  <desc id="token-chart-desc">
                    {{ tokenChartDescription() }}
                  </desc>
                  <g aria-hidden="true">
                    <line x1="0" y1="150" x2="480" y2="150" class="stroke-border" stroke-width="1" />
                    @for (bar of tokenBars(); track bar.date) {
                      <rect
                        [attr.x]="bar.x"
                        [attr.y]="bar.inputY"
                        [attr.width]="bar.width"
                        [attr.height]="bar.inputHeight"
                        rx="2"
                        class="fill-primary/30 stroke-primary"
                        stroke-width="1"
                      />
                      <rect
                        [attr.x]="bar.x"
                        [attr.y]="bar.outputY"
                        [attr.width]="bar.width"
                        [attr.height]="bar.outputHeight"
                        rx="2"
                        class="fill-primary"
                      />
                      <text
                        [attr.x]="bar.x + bar.width / 2"
                        y="168"
                        text-anchor="middle"
                        class="fill-muted-foreground text-[10px]"
                      >
                        {{ bar.label }}
                      </text>
                    }
                  </g>
                </svg>
                <details class="text-xs text-muted-foreground">
                  <summary class="cursor-pointer hover:text-foreground">
                    View daily token data as a table
                  </summary>
                  <div class="mt-2 overflow-x-auto">
                    <table class="w-full text-left text-xs">
                      <caption class="sr-only">Daily token usage breakdown</caption>
                      <thead>
                        <tr class="border-b border-border">
                          <th scope="col" class="py-1 pr-3 font-medium">Date</th>
                          <th scope="col" class="py-1 pr-3 font-medium">Input</th>
                          <th scope="col" class="py-1 pr-3 font-medium">Output</th>
                          <th scope="col" class="py-1 font-medium">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (day of dailyTrend(); track day.date) {
                          <tr class="border-b border-border/50">
                            <th scope="row" class="py-1 pr-3 font-normal">{{ day.date }}</th>
                            <td class="py-1 pr-3 tabular-nums">{{ formatNumber(day.inputTokens) }}</td>
                            <td class="py-1 pr-3 tabular-nums">{{ formatNumber(day.outputTokens) }}</td>
                            <td class="py-1 tabular-nums">{{ formatNumber(day.totalTokens) }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                </details>
              </lk-card-content>
            </lk-card>

            <!-- Daily Average Latency Chart -->
            <lk-card>
              <lk-card-header>
                <lk-card-title class="text-base">Daily Average Latency</lk-card-title>
                <lk-card-description>
                  Mean response duration per day (ms)
                </lk-card-description>
              </lk-card-header>
              <lk-card-content class="space-y-3">
                <div class="flex items-center gap-4 text-xs text-muted-foreground">
                  <span class="inline-flex items-center gap-1.5">
                    <span class="inline-block h-0.5 w-4 bg-primary"></span>
                    Avg latency (ms)
                  </span>
                </div>
                <svg
                  role="img"
                  aria-labelledby="latency-chart-title latency-chart-desc"
                  viewBox="0 0 480 180"
                  class="h-44 w-full overflow-visible"
                  data-testid="latency-trend-chart"
                >
                  <title id="latency-chart-title">Daily Average Latency</title>
                  <desc id="latency-chart-desc">
                    {{ latencyChartDescription() }}
                  </desc>
                  <g aria-hidden="true">
                    <line x1="0" y1="150" x2="480" y2="150" class="stroke-border" stroke-width="1" />
                    @if (latencyPolyline()) {
                      <polyline
                        fill="none"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        class="stroke-primary"
                        [attr.points]="latencyPolyline()"
                      />
                    }
                    @for (pt of latencyPoints(); track pt.date) {
                      <circle
                        [attr.cx]="pt.x"
                        [attr.cy]="pt.y"
                        r="4"
                        class="fill-primary stroke-background"
                        stroke-width="1.5"
                      />
                      <text
                        [attr.x]="pt.x"
                        y="168"
                        text-anchor="middle"
                        class="fill-muted-foreground text-[10px]"
                      >
                        {{ pt.label }}
                      </text>
                    }
                  </g>
                </svg>
                <details class="text-xs text-muted-foreground">
                  <summary class="cursor-pointer hover:text-foreground">
                    View daily latency data as a table
                  </summary>
                  <div class="mt-2 overflow-x-auto">
                    <table class="w-full text-left text-xs">
                      <caption class="sr-only">Daily average latency breakdown</caption>
                      <thead>
                        <tr class="border-b border-border">
                          <th scope="col" class="py-1 pr-3 font-medium">Date</th>
                          <th scope="col" class="py-1 pr-3 font-medium">Requests</th>
                          <th scope="col" class="py-1 font-medium">Avg Latency</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (day of dailyTrend(); track day.date) {
                          <tr class="border-b border-border/50">
                            <th scope="row" class="py-1 pr-3 font-normal">{{ day.date }}</th>
                            <td class="py-1 pr-3 tabular-nums">{{ day.requestCount }}</td>
                            <td class="py-1 tabular-nums">{{ formatLatency(day.avgLatencyMs) }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                </details>
              </lk-card-content>
            </lk-card>
          </div>

          <!-- Per-Model Breakdown Table -->
          <lk-card>
            <lk-card-header>
              <lk-card-title class="text-base">Usage by Model</lk-card-title>
              <lk-card-description>
                Token usage, latency percentiles, and outcome counts per model
              </lk-card-description>
            </lk-card-header>
            <lk-card-content>
              <div class="overflow-x-auto">
                <table class="w-full text-left text-sm" data-testid="model-breakdown-table">
                  <caption class="sr-only">Model usage breakdown</caption>
                  <thead>
                    <tr class="border-b border-border text-xs text-muted-foreground">
                      <th scope="col" class="py-2 pr-4 font-medium">Model</th>
                      <th scope="col" class="py-2 pr-4 font-medium">Requests</th>
                      <th scope="col" class="py-2 pr-4 font-medium">Input Tokens</th>
                      <th scope="col" class="py-2 pr-4 font-medium">Output Tokens</th>
                      <th scope="col" class="py-2 pr-4 font-medium">Total Tokens</th>
                      <th scope="col" class="py-2 pr-4 font-medium">Avg Latency</th>
                      <th scope="col" class="py-2 pr-4 font-medium">P95 Latency</th>
                      <th scope="col" class="py-2 font-medium">Outcomes</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (row of modelBreakdown(); track row.modelId) {
                      <tr class="border-b border-border/60 last:border-b-0">
                        <th scope="row" class="py-3 pr-4 font-medium">
                          <div class="flex flex-col">
                            <span>{{ row.modelName }}</span>
                            <span class="text-xs font-normal text-muted-foreground">
                              {{ row.engineKind }}
                            </span>
                          </div>
                        </th>
                        <td class="py-3 pr-4 tabular-nums">{{ formatNumber(row.totalRequests) }}</td>
                        <td class="py-3 pr-4 tabular-nums">{{ formatNumber(row.totalInputTokens) }}</td>
                        <td class="py-3 pr-4 tabular-nums">{{ formatNumber(row.totalOutputTokens) }}</td>
                        <td class="py-3 pr-4 font-medium tabular-nums">
                          {{ formatNumber(row.totalTokens) }}
                        </td>
                        <td class="py-3 pr-4 tabular-nums">{{ formatLatency(row.avgLatencyMs) }}</td>
                        <td class="py-3 pr-4 tabular-nums">{{ formatLatency(row.p95LatencyMs) }}</td>
                        <td class="py-3">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <lk-badge variant="secondary">{{ row.successCount }} ok</lk-badge>
                            @if (row.errorCount > 0) {
                              <lk-badge variant="destructive">{{ row.errorCount }} err</lk-badge>
                            }
                            @if (row.abortedCount > 0) {
                              <lk-badge variant="outline">{{ row.abortedCount }} aborted</lk-badge>
                            }
                          </div>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </lk-card-content>
          </lk-card>

          <!-- Recent Errors & Aborts -->
          @if (recentErrors().length > 0) {
            <lk-card data-testid="recent-errors-card">
              <lk-card-header>
                <lk-card-title class="flex items-center gap-2 text-base">
                  <lk-icon [icon]="AlertCircleIcon" class="size-4 text-destructive" />
                  <span>Recent Errors &amp; Aborted Requests</span>
                </lk-card-title>
              </lk-card-header>
              <lk-card-content>
                <ul class="divide-y divide-border/60 text-sm">
                  @for (ev of recentErrors(); track ev.id) {
                    <li class="flex flex-wrap items-start justify-between gap-2 py-2.5">
                      <div class="space-y-0.5">
                        <div class="flex items-center gap-2">
                          <span class="font-medium">{{ ev.modelName }}</span>
                          <lk-badge [variant]="ev.status === 'error' ? 'destructive' : 'outline'">
                            {{ ev.status }}
                          </lk-badge>
                        </div>
                        <p class="text-xs text-muted-foreground">
                          {{ ev.errorMessage || 'Request aborted before completion.' }}
                        </p>
                      </div>
                      <span class="text-xs text-muted-foreground tabular-nums">
                        {{ formatLatency(ev.durationMs) }} · {{ formatTimestamp(ev.timestamp) }}
                      </span>
                    </li>
                  }
                </ul>
              </lk-card-content>
            </lk-card>
          }
        }
      </div>
    </div>

    <app-clear-usage-alert-dialog
      [(open)]="clearDialogOpen"
      (confirmClear)="onConfirmClear()"
    />
  `,
})
export class UsagePageComponent implements OnInit {
  protected readonly usageService = inject(UsageAnalyticsService);
  private readonly chatDb = inject(ChatDbService);
  private readonly document = inject(DOCUMENT);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly timeRangeOptions = TIME_RANGE_OPTIONS;
  protected readonly clearDialogOpen = signal<boolean>(false);
  protected readonly liveAnnouncement = signal<string>('');

  protected readonly ActivityIcon = LucideActivity;
  protected readonly AlertCircleIcon = LucideAlertCircle;
  protected readonly BarChart3Icon = LucideBarChart3;
  protected readonly CheckCircle2Icon = LucideCheckCircle2;
  protected readonly ClockIcon = LucideClock;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly Trash2Icon = LucideTrash2;
  protected readonly ZapIcon = LucideZap;

  protected readonly summary = this.usageService.summary;
  protected readonly modelBreakdown = this.usageService.modelBreakdown;
  protected readonly dailyTrend = this.usageService.dailyTrend;
  protected readonly recentErrors = this.usageService.recentErrors;
  protected readonly hasFilteredEvents = computed(
    () => this.usageService.filteredEvents().length > 0,
  );

  protected readonly tokenBars = computed<readonly BarRect[]>(() => {
    const days = this.dailyTrend();
    if (days.length === 0) return [];
    const maxTokens = Math.max(1, ...days.map((d) => d.totalTokens));
    const slotWidth = 480 / days.length;
    const barWidth = Math.min(36, Math.max(10, slotWidth * 0.6));
    const plotHeight = 140;
    const baselineY = 150;

    return days.map((d, idx) => {
      const totalH = (d.totalTokens / maxTokens) * plotHeight;
      const outputH = d.totalTokens > 0 ? (d.outputTokens / d.totalTokens) * totalH : 0;
      const inputH = Math.max(0, totalH - outputH);
      const outputY = baselineY - outputH;
      const inputY = outputY - inputH;
      return {
        date: d.date,
        label: d.label,
        x: idx * slotWidth + (slotWidth - barWidth) / 2,
        width: barWidth,
        inputY,
        inputHeight: inputH,
        outputY,
        outputHeight: outputH,
        inputTokens: d.inputTokens,
        outputTokens: d.outputTokens,
        totalTokens: d.totalTokens,
      };
    });
  });

  protected readonly latencyPoints = computed<readonly LatencyPoint[]>(() => {
    const days = this.dailyTrend();
    if (days.length === 0) return [];
    const maxLatency = Math.max(1, ...days.map((d) => d.avgLatencyMs));
    const plotHeight = 130;
    const baselineY = 145;

    return days.map((d, idx) => {
      const x = days.length === 1 ? 240 : 24 + (idx / (days.length - 1)) * 432;
      const y = baselineY - (d.avgLatencyMs / maxLatency) * plotHeight;
      return {
        date: d.date,
        label: d.label,
        x,
        y,
        avgLatencyMs: d.avgLatencyMs,
        requestCount: d.requestCount,
      };
    });
  });

  protected readonly latencyPolyline = computed<string>(() => {
    const pts = this.latencyPoints();
    if (pts.length < 2) return '';
    return pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  });

  protected readonly tokenChartDescription = computed<string>(() => {
    const days = this.dailyTrend();
    if (days.length === 0) return 'No daily token data available.';
    const total = days.reduce((s, d) => s + d.totalTokens, 0);
    return `${days.length} day(s), ${formatNumber(total)} total tokens.`;
  });

  protected readonly latencyChartDescription = computed<string>(() => {
    const days = this.dailyTrend();
    if (days.length === 0) return 'No daily latency data available.';
    return `${days.length} day(s), overall average ${formatLatency(this.summary().avgLatencyMs)}.`;
  });

  async ngOnInit(): Promise<void> {
    await this.usageService.loadEvents();
    if (this.isBrowser) {
      const traces = await this.chatDb.getAllTracesForBackfill();
      if (traces.length > 0) {
        await this.usageService.backfillFromTraces(traces);
      }
    }
  }

  protected formatNumber = formatNumber;
  protected formatLatency = formatLatency;

  protected formatTimestamp(iso: string): string {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return iso;
    return new Date(ms).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  protected onTimeRangeChange(range: UsageTimeRange): void {
    this.usageService.setTimeRange(range);
    this.liveAnnouncement.set(
      `Filtered usage to ${range}: ${this.summary().totalRequests} request(s).`,
    );
  }

  protected onModelFilterChange(event: Event): void {
    const select = event.target as HTMLSelectElement | null;
    const value = select?.value ?? 'all';
    this.usageService.setSelectedModelId(value);
    this.liveAnnouncement.set(
      `Filtered usage by model: ${this.summary().totalRequests} request(s).`,
    );
  }

  protected exportCsv(): void {
    const csv = serializeUsageToCsv(this.usageService.filteredEvents());
    this.triggerDownload(csv, 'text/csv;charset=utf-8;', 'buddhi-ai-usage.csv');
    this.liveAnnouncement.set('Exported usage analytics as CSV.');
  }

  protected exportJson(): void {
    const json = serializeUsageToJson(
      this.usageService.filteredEvents(),
      this.usageService.summary(),
    );
    this.triggerDownload(json, 'application/json;charset=utf-8;', 'buddhi-ai-usage.json');
    this.liveAnnouncement.set('Exported usage analytics as JSON.');
  }

  protected async onConfirmClear(): Promise<void> {
    await this.usageService.clearAll();
    this.liveAnnouncement.set('Cleared all local usage analytics data.');
  }

  private triggerDownload(content: string, mimeType: string, filename: string): void {
    if (!this.isBrowser) return;
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = this.document.createElement('a');
    link.href = url;
    link.download = filename;
    this.document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
}
