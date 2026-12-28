import { Component, computed, inject, input, output, signal } from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import {
  LucideAlertTriangle,
  LucideArchive,
  LucideBrain,
  LucideCheckCircle2,
  LucideClipboardList,
  LucideCpu,
  LucideDatabase,
  LucideDownload,
  LucideEdit3,
  LucideExternalLink,
  LucideFileCode,
  LucideFileText,
  LucideFlaskConical,
  LucideImage,
  LucidePlay,
  LucidePrinter,
  LucideRotateCcw,
  LucideSave,
  LucideSend,
  LucideSparkles,
  LucideSquare,
  LucideUpload,
} from '@lucide/angular';
import { Marked } from 'marked';
import { LkAlert, LkAlertDescription, LkAlertTitle } from '../../../components/ui/alert';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import {
  LkChainOfThought,
  LkChainOfThoughtContent,
  LkChainOfThoughtHeader,
  LkChainOfThoughtSearchResult,
  LkChainOfThoughtSearchResults,
  LkChainOfThoughtStep,
  type ChainOfThoughtStepStatus,
} from '../../../components/ui/chain-of-thought';
import { LkIcon } from '../../../components/ui/icon/icon';
import { LkMessageResponse } from '../../../components/ui/message';
import { LkProgress } from '../../../components/ui/progress';
import {
  LkReasoning,
  LkReasoningContent,
  LkReasoningTrigger,
} from '../../../components/ui/reasoning';
import { LkShimmer } from '../../../components/ui/shimmer';
import {
  LkSource,
  LkSources,
  LkSourcesContent,
  LkSourcesTrigger,
} from '../../../components/ui/sources';
import { LkTabs, LkTabsContent, LkTabsList, LkTabsTrigger } from '../../../components/ui/tabs';
import {
  buildColabNotebookJson,
  buildOverleafZipBytes,
  openPrintToPdfWindow,
  renderKatexInHtml,
  triggerBlobDownload,
} from '../../../services/lab/lab-export.utils';
import {
  LAB_AGENT_PROFILES,
  LAB_PHASE_LABELS,
  LAB_PHASE_ORDER,
  type LabAgentRole,
  type LabComputePreference,
  type LabExternalResultsPayload,
  type LabPhase,
  type LabRunMode,
  type LabSolverPreset,
  type LabStepLog,
} from '../../../services/lab/lab.types';
import { LabWorkflowService } from '../../../services/lab/lab-workflow.service';

const paperMarked = new Marked({ gfm: true, breaks: false });

function unwrapOuterMarkdownFence(raw: string): string {
  const trimmed = raw.trim();
  const closed = /^```(?:markdown|md)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(trimmed);
  if (closed) return closed[1].trim();
  const unclosed = /^```(?:markdown|md)\s*\r?\n([\s\S]+)$/i.exec(trimmed);
  if (unclosed) return unclosed[1].trim();
  return trimmed;
}

type EditableField = 'experimentalPlan' | 'dataPrepCode' | 'experimentCode' | 'manuscriptMarkdown';

const REWINDABLE_PHASES: readonly LabPhase[] = LAB_PHASE_ORDER.filter(
  (p) => p !== 'idle' && p !== 'completed',
);

@Component({
  selector: 'app-lab-progress-panel',
  imports: [
    LkAlert,
    LkAlertTitle,
    LkAlertDescription,
    LkBadge,
    LkButton,
    LkChainOfThought,
    LkChainOfThoughtHeader,
    LkChainOfThoughtContent,
    LkChainOfThoughtStep,
    LkChainOfThoughtSearchResults,
    LkChainOfThoughtSearchResult,
    LkIcon,
    LkMessageResponse,
    LkProgress,
    LkReasoning,
    LkReasoningTrigger,
    LkReasoningContent,
    LkShimmer,
    LkSources,
    LkSourcesTrigger,
    LkSourcesContent,
    LkSource,
    LkTabs,
    LkTabsList,
    LkTabsTrigger,
    LkTabsContent,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background',
  },
  template: `
    <!-- Panel Header -->
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <lk-icon [icon]="FlaskIcon" size="sm" class="text-primary" />
          <h2 class="truncate text-sm font-semibold">Research Console</h2>
        </div>
        <p class="truncate text-xs text-muted-foreground">
          {{ currentPhaseLabel() }}
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <button
          lkButton
          type="button"
          size="sm"
          [variant]="runMode() === 'checkpoint' ? 'secondary' : 'default'"
          class="h-7 px-2.5 text-[11px]"
          (click)="toggleRunMode()"
          [title]="
            runMode() === 'checkpoint'
              ? 'Checkpoint mode: pauses after each phase for approval'
              : 'Autonomous mode: runs phases end-to-end'
          "
        >
          {{ runMode() === 'checkpoint' ? 'Checkpoints' : 'Autonomous' }}
        </button>
      </div>
    </div>

    <!-- Compute Tier & Solver Budget Controls + Progress Bar -->
    <div class="shrink-0 space-y-2 border-b border-border px-4 py-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <button
            lkButton
            type="button"
            variant="outline"
            size="xs"
            class="h-6 px-2 text-[10px]"
            [disabled]="workflow.isRunning()"
            (click)="cycleComputePreference()"
            title="Switch compute routing: Auto-detect, Local Pyodide, or Google Colab Handoff"
          >
            <lk-icon [icon]="CpuIcon" size="xs" class="size-3" />
            <span>{{ computePrefLabel() }}</span>
          </button>
          <button
            lkButton
            type="button"
            variant="outline"
            size="xs"
            class="h-6 px-2 text-[10px]"
            [disabled]="workflow.isRunning()"
            (click)="cycleSolverPreset()"
            title="Switch solver iteration depth for local models: Auto, Quick (2B/Nano), or Deep (4B+)"
          >
            {{ solverPresetLabel() }}
          </button>
        </div>
        <span class="shrink-0 text-[11px] font-medium tabular-nums text-foreground">
          {{ workflow.progressPercent() }}%
        </span>
      </div>
      <lk-progress [value]="workflow.progressPercent()" class="h-1.5" />
    </div>

    <!-- Tabbed Content -->
    <lk-tabs [(value)]="activeTab" class="flex min-h-0 flex-1 flex-col gap-0">
      <div class="shrink-0 border-b border-border px-4 py-2">
        <lk-tabs-list class="grid w-full grid-cols-3">
          <button lkTabsTrigger value="progress" class="min-w-0 truncate px-1.5 text-[11px]">
            Live Progress
          </button>
          <button lkTabsTrigger value="artifacts" class="min-w-0 truncate px-1.5 text-[11px]">
            Artifacts ({{ workflow.artifacts().length }})
          </button>
          <button lkTabsTrigger value="memory" class="min-w-0 truncate px-1.5 text-[11px]">
            Agent Memory
          </button>
        </lk-tabs-list>
      </div>

      <!-- TAB 1: LIVE PROGRESS -->
      <lk-tabs-content
        value="progress"
        class="flex min-h-0 flex-1 flex-col overflow-hidden focus-visible:ring-0"
      >
        <div class="flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-4">
          @if (workflow.errorMessage(); as errMsg) {
            <lk-alert variant="destructive">
              <lk-icon [icon]="AlertIcon" size="sm" />
              <div lkAlertTitle>Research Turn Error</div>
              <div lkAlertDescription>{{ errMsg }}</div>
            </lk-alert>
          }

          <!-- Compute Assessment Banner -->
          @if (workflow.state().computeAssessment; as assessment) {
            <div
              class="space-y-1 rounded-lg border p-2.5 text-xs"
              [class]="
                assessment.tier === 'heavy_external'
                  ? 'border-amber-500/40 bg-amber-500/10'
                  : 'border-border bg-muted/30'
              "
            >
              <div class="flex items-start justify-between gap-2">
                <span class="flex min-w-0 items-center gap-1.5 font-semibold">
                  <lk-icon
                    [icon]="assessment.tier === 'heavy_external' ? AlertIcon : CpuIcon"
                    size="xs"
                    class="shrink-0"
                  />
                  <span class="truncate">
                    {{
                      assessment.tier === 'heavy_external'
                        ? 'Heavy Compute Needed (Colab Handoff)'
                        : 'In-Browser Pyodide ($0 Local)'
                    }}
                  </span>
                </span>
                <span lkBadge variant="outline" class="shrink-0 text-[10px]">
                  {{ assessment.recommendedHardware }}
                </span>
              </div>
              @if (assessment.reasons.length > 0) {
                <p class="text-[11px] text-muted-foreground">
                  {{ assessment.reasons[0] }}
                </p>
              }
            </div>
          }

          @if (!workflow.activeProject()) {
            <div class="rounded-lg border border-dashed border-border bg-muted/30 p-4 text-center">
              <lk-icon [icon]="SparklesIcon" size="lg" class="mx-auto mb-2 text-primary" />
              <p class="text-sm font-medium">Scientists are idle in the lab</p>
              <p class="mt-1 text-xs text-muted-foreground">
                Enter a research hypothesis below to run the 8-phase local ($0) research pipeline.
                Lightweight tasks run in Pyodide; heavy GPU tasks export a ready-to-run Colab
                notebook.
              </p>
            </div>
          }

          @if (workflow.state().stepLogs.length > 0) {
            <lk-chain-of-thought [open]="true" class="max-w-none">
              <lk-chain-of-thought-header>
                Research Steps ({{ workflow.state().stepLogs.length }})
              </lk-chain-of-thought-header>
              <lk-chain-of-thought-content>
                @for (step of workflow.state().stepLogs; track step.id) {
                  <lk-chain-of-thought-step
                    [label]="step.title"
                    [description]="agentProfiles[step.role].name + ' • ' + agentProfiles[step.role].title"
                    [status]="mapStepStatus(step)"
                  >
                    @if (step.sources && step.sources.length > 0) {
                      <lk-chain-of-thought-search-results>
                        @for (src of step.sources.slice(0, 6); track src.id) {
                          <span lkChainOfThoughtSearchResult>
                            {{ src.isArxiv ? 'arXiv • ' : '' }}{{ src.citationKey }}
                          </span>
                        }
                      </lk-chain-of-thought-search-results>
                    }
                    @if (step.output && step.status !== 'active') {
                      <div
                        class="mt-1.5 max-h-40 overflow-x-hidden overflow-y-auto rounded-md border border-border/60 bg-muted/30 p-2 text-xs"
                      >
                        <lk-message-response
                          [content]="step.output.slice(0, 900)"
                          class="space-y-2 text-xs [&>h1]:text-xs [&>h2]:text-xs [&>h3]:text-xs"
                        />
                      </div>
                    }
                  </lk-chain-of-thought-step>
                }
              </lk-chain-of-thought-content>
            </lk-chain-of-thought>
          }

          <!-- Live Streaming Reasoning & Output -->
          @if (workflow.isRunning()) {
            <div class="space-y-3 rounded-lg border border-border bg-card p-3">
              <div class="flex items-center justify-between gap-2">
                <lk-shimmer class="text-xs text-primary">
                  {{ activeAgentLabel() }}
                </lk-shimmer>
                <button
                  lkButton
                  type="button"
                  variant="ghost"
                  size="xs"
                  class="h-6 shrink-0 gap-1 px-2 text-xs text-destructive hover:text-destructive"
                  (click)="workflow.abortActiveTurn()"
                >
                  <lk-icon [icon]="StopIcon" size="xs" class="size-3" />
                  <span>Stop</span>
                </button>
              </div>

              @if (workflow.streamingReasoning()) {
                <lk-reasoning [isStreaming]="true" [defaultOpen]="true" class="mb-0">
                  <lk-reasoning-trigger />
                  <lk-reasoning-content [content]="workflow.streamingReasoning()" />
                </lk-reasoning>
              }

              @if (workflow.streamingText()) {
                <div class="max-h-56 overflow-y-auto text-xs">
                  <lk-message-response
                    [content]="workflow.streamingText()"
                    [streaming]="true"
                  />
                </div>
              }
            </div>
          }

          <!-- Sources Tray -->
          @if (workflow.state().sources.length > 0) {
            <lk-sources [open]="false" class="mb-0">
              <lk-sources-trigger [count]="workflow.state().sources.length" />
              <lk-sources-content class="w-full">
                @for (src of workflow.state().sources; track src.id) {
                  <lk-source
                    [href]="src.url"
                    [title]="(src.isArxiv ? '[arXiv] ' : '') + src.citationKey + ' — ' + src.title"
                  />
                }
              </lk-sources-content>
            </lk-sources>
          }

          <!-- External Heavy-Compute Handoff Panel -->
          @if (isAwaitingExternalCompute()) {
            <div class="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
              <div class="flex items-start gap-2">
                <lk-icon [icon]="AlertIcon" class="mt-0.5 size-4 shrink-0 text-amber-500" />
                <div class="space-y-1 text-xs">
                  <div class="font-semibold text-foreground">
                    External Compute Required (Google Colab)
                  </div>
                  <p class="text-muted-foreground">
                    Download the generated notebook, run it in Google Colab, then upload
                    <code class="rounded bg-muted px-1">buddhi_lab_results.json</code> (or paste
                    metrics below) to resume Analysis, Writing &amp; Peer Review.
                  </p>
                </div>
              </div>

              <div class="flex flex-wrap gap-1.5">
                <button
                  lkButton
                  type="button"
                  size="sm"
                  class="h-7 gap-1.5 text-xs"
                  (click)="exportColabNotebook()"
                >
                  <lk-icon [icon]="DownloadIcon" class="size-3.5" />
                  <span>Download .ipynb</span>
                </button>
                <a
                  lkButton
                  href="https://colab.research.google.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="outline"
                  size="sm"
                  class="h-7 gap-1.5 text-xs"
                >
                  <lk-icon [icon]="ExternalLinkIcon" class="size-3.5" />
                  <span>Open Colab</span>
                </a>
                <button
                  lkButton
                  type="button"
                  variant="secondary"
                  size="sm"
                  class="h-7 gap-1 text-xs"
                  (click)="workflow.simplifyAndRunInPyodide()"
                >
                  <lk-icon [icon]="CpuIcon" class="size-3.5" />
                  <span>Simplify for Pyodide</span>
                </button>
              </div>

              <!-- Import Results Form -->
              <div class="space-y-2 border-t border-border/70 pt-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="text-[11px] font-medium">Import Colab Results</span>
                  <label
                    class="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-input bg-background px-2 py-1 text-[11px] hover:bg-muted"
                  >
                    <lk-icon [icon]="UploadIcon" size="xs" class="size-3" />
                    <span>Upload JSON / PNGs</span>
                    <input
                      type="file"
                      accept=".json,image/png,image/jpeg"
                      multiple
                      class="hidden"
                      (change)="onExternalResultFilesSelected($event)"
                    />
                  </label>
                </div>

                @if (importedFigures().length > 0) {
                  <p class="text-[11px] text-primary">
                    Attached {{ importedFigures().length }} figure(s) ready to import.
                  </p>
                }

                <textarea
                  class="min-h-16 w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  placeholder='Paste METRICS_JSON or Colab stdout here (or upload buddhi_lab_results.json above)…'
                  [value]="externalMetricsInput()"
                  (input)="externalMetricsInput.set($any($event.target).value)"
                ></textarea>

                <button
                  lkButton
                  type="button"
                  size="sm"
                  class="h-auto min-h-8 w-full gap-1.5 whitespace-normal px-3 py-1.5 text-center text-xs leading-snug"
                  [disabled]="!externalMetricsInput().trim() && importedFigures().length === 0"
                  (click)="onSubmitExternalResults()"
                >
                  <lk-icon [icon]="PlayIcon" size="xs" class="shrink-0" />
                  <span>Import Results &amp; Continue to Analysis</span>
                </button>
              </div>
            </div>
          }

          <!-- Standard Checkpoint Action Banner + Rewind Control -->
          @if (isPausedAtCheckpoint()) {
            <div class="space-y-2.5 rounded-lg border border-primary/30 bg-primary/5 p-3">
              <div class="flex items-center gap-2 text-xs font-medium text-foreground">
                <lk-icon [icon]="CheckIcon" class="size-4 text-primary" />
                <span>Checkpoint saved. Ready for next phase.</span>
              </div>
              <p class="text-xs text-muted-foreground">
                Review or inline-edit artifacts, add an optional steering note below, or rewind to an
                earlier phase.
              </p>
              <button
                lkButton
                type="button"
                size="sm"
                class="h-auto min-h-8 w-full gap-1.5 whitespace-normal px-3 py-1.5 text-center text-xs leading-snug"
                (click)="onContinueCheckpoint()"
              >
                <lk-icon [icon]="PlayIcon" size="xs" class="shrink-0" />
                <span>Continue to {{ nextPhaseLabel() }}</span>
              </button>
            </div>
          }

          <!-- Rewind & Re-run Phase (available whenever paused, completed, or errored) -->
          @if (canRewind()) {
            <div class="space-y-1.5 rounded-lg border border-border bg-muted/20 p-2.5">
              <div class="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <lk-icon [icon]="RewindIcon" class="size-3.5" />
                <span>Rewind &amp; Re-run Phase</span>
              </div>
              <div class="flex items-center gap-1.5">
                <select
                  class="h-7 min-w-0 flex-1 truncate rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  [value]="rewindPhase()"
                  (change)="rewindPhase.set($any($event.target).value)"
                >
                  @for (p of rewindablePhases; track p) {
                    <option [value]="p">{{ phaseLabels[p] }}</option>
                  }
                </select>
                <button
                  lkButton
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-7 shrink-0 px-2.5 text-xs"
                  (click)="onRewindPhase()"
                >
                  Re-run
                </button>
              </div>
            </div>
          }
        </div>

        <!-- Bottom Prompt / Steering Input -->
        <div class="shrink-0 border-t border-border bg-muted/20 p-3">
          <form class="flex flex-col gap-2" (submit)="onSubmitPrompt($event)">
            <textarea
              class="min-h-16 w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              [placeholder]="promptPlaceholder()"
              [value]="promptText()"
              [disabled]="workflow.isRunning()"
              (input)="promptText.set($any($event.target).value)"
              (keydown.control.enter)="onSubmitPrompt($event)"
              (keydown.meta.enter)="onSubmitPrompt($event)"
            ></textarea>
            <div class="flex items-center justify-between gap-2">
              <span class="min-w-0 truncate text-[11px] text-muted-foreground">
                Ctrl+Enter • $0 Local
              </span>
              <button
                lkButton
                type="submit"
                size="sm"
                class="h-7 shrink-0 gap-1.5 px-3 text-xs"
                [disabled]="
                  workflow.isRunning() ||
                  isAwaitingExternalCompute() ||
                  (!promptText().trim() && !isPausedAtCheckpoint())
                "
              >
                <lk-icon [icon]="SendIcon" size="xs" />
                <span>{{ submitButtonLabel() }}</span>
              </button>
            </div>
          </form>
        </div>
      </lk-tabs-content>

      <!-- TAB 2: ARTIFACTS -->
      <lk-tabs-content
        value="artifacts"
        class="min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-4 focus-visible:ring-0"
      >
        @if (workflow.artifacts().length === 0) {
          <p class="py-8 text-center text-xs text-muted-foreground">
            No artifacts generated yet. Start a research run to see literature notes, datasets,
            Python experiments, Colab notebooks, figures, and the final manuscript here.
          </p>
        } @else {
          <!-- Export Actions -->
          <div class="grid grid-cols-2 gap-1.5">
            @if (workflow.state().experimentCode || workflow.state().colabNotebookJson) {
              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="h-7 w-full justify-center gap-1.5 text-xs"
                (click)="exportColabNotebook()"
              >
                <lk-icon [icon]="DownloadIcon" size="xs" />
                <span>Colab .ipynb</span>
              </button>
            }
            @if (workflow.state().manuscriptMarkdown) {
              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="h-7 w-full justify-center gap-1.5 text-xs"
                (click)="exportMarkdown()"
              >
                <lk-icon [icon]="FileTextIcon" size="xs" />
                <span>Markdown .md</span>
              </button>
              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="h-7 w-full justify-center gap-1.5 text-xs"
                (click)="exportOverleafZip()"
              >
                <lk-icon [icon]="ArchiveIcon" size="xs" />
                <span>Overleaf .zip</span>
              </button>
              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="h-7 w-full justify-center gap-1.5 text-xs"
                (click)="printPdf()"
              >
                <lk-icon [icon]="PrinterIcon" size="xs" />
                <span>Print PDF</span>
              </button>
            }
          </div>

          <!-- Peer Review Summary & Refinement History -->
          @if (workflow.state().peerReview; as review) {
            <div class="space-y-2 rounded-lg border border-border bg-card p-3">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="text-xs font-semibold">Automated Peer Review</div>
                  @if (workflow.state().refinementRoundsCompleted > 0) {
                    <div class="text-[11px] text-muted-foreground">
                      After {{ workflow.state().refinementRoundsCompleted }} refinement{{ workflow.state().refinementRoundsCompleted > 1 ? 's' : '' }}
                    </div>
                  }
                </div>
                <span lkBadge [variant]="review.decision === 'accept' ? 'default' : 'secondary'" class="shrink-0">
                  {{ review.overallScore }}/10 • {{ review.decision.toUpperCase() }}
                </span>
              </div>
              <p class="wrap-break-word text-xs leading-relaxed text-muted-foreground">
                {{ review.summary }}
              </p>
              <div class="grid grid-cols-3 gap-2 pt-1 text-center text-[11px]">
                <div class="rounded bg-muted/50 p-1.5">
                  <div class="text-muted-foreground">Novelty</div>
                  <div class="font-semibold">{{ review.noveltyScore }}/10</div>
                </div>
                <div class="rounded bg-muted/50 p-1.5">
                  <div class="text-muted-foreground">Soundness</div>
                  <div class="font-semibold">{{ review.soundnessScore }}/10</div>
                </div>
                <div class="rounded bg-muted/50 p-1.5">
                  <div class="text-muted-foreground">Clarity</div>
                  <div class="font-semibold">{{ review.clarityScore }}/10</div>
                </div>
              </div>
            </div>
          }

          <!-- Discovered Hugging Face Datasets -->
          @if (workflow.state().datasets.length > 0) {
            <div class="space-y-1.5">
              <div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <lk-icon [icon]="DatabaseIcon" class="size-3.5" />
                <span>Hugging Face Datasets ({{ workflow.state().datasets.length }})</span>
              </div>
              <div class="space-y-1.5">
                @for (ds of workflow.state().datasets; track ds.id) {
                  <a
                    [href]="ds.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="block rounded-md border border-border bg-card p-2 text-xs transition-colors hover:border-primary/40"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="truncate font-medium text-foreground">{{ ds.id }}</span>
                      <span class="shrink-0 text-[10px] text-muted-foreground">
                        ↓ {{ ds.downloads }}
                      </span>
                    </div>
                    <p class="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                      {{ ds.description }}
                    </p>
                  </a>
                }
              </div>
            </div>
          }

          <!-- mle-solver Top-K Candidates -->
          @if (workflow.state().mleCandidates.length > 0) {
            <div class="space-y-1.5">
              <h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                mle-solver Top Candidates
              </h3>
              <div class="space-y-1.5">
                @for (cand of workflow.state().mleCandidates; track cand.attempt) {
                  <div class="rounded-md border border-border bg-muted/20 p-2 text-xs">
                    <div class="flex items-center justify-between">
                      <span class="font-medium">Round {{ cand.attempt }}</span>
                      <span lkBadge [variant]="cand.ok ? 'default' : 'destructive'" class="text-[10px]">
                        {{ cand.score }}/10 • {{ cand.figureCount }} fig
                      </span>
                    </div>
                    <p class="mt-0.5 text-[11px] text-muted-foreground">{{ cand.reflection }}</p>
                  </div>
                }
              </div>
            </div>
          }

          <!-- Generated Matplotlib Figures -->
          @if (figureArtifacts().length > 0) {
            <div class="space-y-2">
              <div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <lk-icon [icon]="ImageIcon" size="xs" />
                <span>Experimental Figures</span>
              </div>
              @for (fig of figureArtifacts(); track fig.id) {
                <figure class="overflow-hidden rounded-lg border border-border bg-card p-2">
                  <img
                    [src]="fig.content"
                    [alt]="fig.title"
                    class="w-full rounded bg-white object-contain"
                  />
                  <figcaption class="mt-1.5 text-center text-[11px] text-muted-foreground">
                    {{ fig.title }}
                  </figcaption>
                </figure>
              }
            </div>
          }

          <!-- Rendered / Inline-Editable Manuscript -->
          @if (workflow.state().manuscriptMarkdown) {
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <lk-icon [icon]="FileTextIcon" size="xs" />
                  <span>Research Manuscript</span>
                </div>
                @if (!workflow.isRunning()) {
                  <button
                    lkButton
                    type="button"
                    variant="ghost"
                    size="xs"
                    class="h-6 shrink-0 gap-1 px-2 text-[11px]"
                    (click)="toggleEdit('manuscriptMarkdown')"
                  >
                    <lk-icon [icon]="editingField() === 'manuscriptMarkdown' ? SaveIcon : EditIcon" size="xs" class="size-3" />
                    <span>{{ editingField() === 'manuscriptMarkdown' ? 'Save' : 'Edit' }}</span>
                  </button>
                }
              </div>
              @if (editingField() === 'manuscriptMarkdown') {
                <textarea
                  class="min-h-64 w-full rounded-lg border border-input bg-background p-2.5 font-mono text-[11px]"
                  [value]="editDraft()"
                  (input)="editDraft.set($any($event.target).value)"
                ></textarea>
              } @else if (renderedManuscriptHtml(); as paperHtml) {
                <div
                  class="max-w-full min-w-0 space-y-2.5 overflow-hidden rounded-lg border border-border bg-card p-3.5 text-xs leading-relaxed text-card-foreground wrap-break-word [&>h1]:mt-1 [&>h1]:border-b [&>h1]:border-border/60 [&>h1]:pb-1 [&>h1]:text-sm [&>h1]:font-semibold [&>h2]:pt-2 [&>h2]:text-[13px] [&>h2]:font-semibold [&>h3]:pt-1 [&>h3]:text-xs [&>h3]:font-semibold [&>h4]:text-xs [&>h4]:font-semibold [&>p]:leading-relaxed [&>ul]:list-disc [&>ul]:space-y-1 [&>ul]:pl-4 [&>ol]:list-decimal [&>ol]:space-y-1 [&>ol]:pl-4 [&_strong]:font-semibold [&_code:not(pre_code)]:rounded [&_code:not(pre_code)]:bg-muted [&_code:not(pre_code)]:px-1 [&_code:not(pre_code)]:py-0.5 [&_code:not(pre_code)]:font-mono [&_code:not(pre_code)]:text-[11px] [&_code:not(pre_code)]:break-all [&>pre]:max-w-full [&>pre]:overflow-x-auto [&>pre]:rounded-md [&>pre]:border [&>pre]:border-border [&>pre]:bg-muted/50 [&>pre]:p-2.5 [&>pre]:font-mono [&>pre]:text-[11px] [&>pre]:leading-normal [&>blockquote]:border-l-2 [&>blockquote]:border-border [&>blockquote]:pl-3 [&>blockquote]:text-muted-foreground [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:text-[11px] [&_th]:border [&_th]:border-border [&_th]:bg-muted/50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2"
                  [innerHTML]="paperHtml"
                ></div>
              }
            </div>
          }

          <!-- Editable Experimental Plan -->
          @if (workflow.state().experimentalPlan) {
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <lk-icon [icon]="PlanIcon" size="xs" />
                  <span>Experimental Plan</span>
                </div>
                @if (!workflow.isRunning()) {
                  <button
                    lkButton
                    type="button"
                    variant="ghost"
                    size="xs"
                    class="h-6 shrink-0 gap-1 px-2 text-[11px]"
                    (click)="toggleEdit('experimentalPlan')"
                  >
                    <lk-icon [icon]="editingField() === 'experimentalPlan' ? SaveIcon : EditIcon" size="xs" class="size-3" />
                    <span>{{ editingField() === 'experimentalPlan' ? 'Save' : 'Edit' }}</span>
                  </button>
                }
              </div>
              @if (editingField() === 'experimentalPlan') {
                <textarea
                  class="min-h-40 w-full rounded-lg border border-input bg-background p-2.5 font-mono text-[11px]"
                  [value]="editDraft()"
                  (input)="editDraft.set($any($event.target).value)"
                ></textarea>
              } @else {
                <div class="max-h-60 overflow-x-hidden overflow-y-auto rounded-lg border border-border bg-muted/30 p-3 text-xs">
                  <lk-message-response
                    [content]="workflow.state().experimentalPlan"
                    class="space-y-2 text-xs [&>h1]:text-sm [&>h2]:text-[13px] [&>h3]:text-xs"
                  />
                </div>
              }
            </div>
          }

          <!-- Editable Data Prep Code -->
          @if (workflow.state().dataPrepCode) {
            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <lk-icon [icon]="CodeIcon" class="size-3.5" />
                  <span>Data Preparation (data_prep.py)</span>
                </div>
                @if (!workflow.isRunning()) {
                  <button
                    lkButton
                    type="button"
                    variant="ghost"
                    size="xs"
                    class="h-6 gap-1 px-2 text-[11px]"
                    (click)="toggleEdit('dataPrepCode')"
                  >
                    <lk-icon [icon]="editingField() === 'dataPrepCode' ? SaveIcon : EditIcon" size="xs" class="size-3" />
                    <span>{{ editingField() === 'dataPrepCode' ? 'Save' : 'Edit' }}</span>
                  </button>
                }
              </div>
              @if (editingField() === 'dataPrepCode') {
                <textarea
                  class="min-h-40 w-full rounded-lg border border-input bg-background p-2.5 font-mono text-[11px]"
                  [value]="editDraft()"
                  (input)="editDraft.set($any($event.target).value)"
                ></textarea>
              } @else {
                <pre
                  class="max-h-48 overflow-auto rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-[11px]"
                ><code>{{ workflow.state().dataPrepCode }}</code></pre>
              }
            </div>
          }

          <!-- Editable Experiment Code -->
          @if (workflow.state().experimentCode) {
            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <lk-icon [icon]="CodeIcon" class="size-3.5" />
                  <span>Experiment Script (experiment.py)</span>
                </div>
                @if (!workflow.isRunning()) {
                  <button
                    lkButton
                    type="button"
                    variant="ghost"
                    size="xs"
                    class="h-6 gap-1 px-2 text-[11px]"
                    (click)="toggleEdit('experimentCode')"
                  >
                    <lk-icon [icon]="editingField() === 'experimentCode' ? SaveIcon : EditIcon" size="xs" class="size-3" />
                    <span>{{ editingField() === 'experimentCode' ? 'Save' : 'Edit' }}</span>
                  </button>
                }
              </div>
              @if (editingField() === 'experimentCode') {
                <textarea
                  class="min-h-56 w-full rounded-lg border border-input bg-background p-2.5 font-mono text-[11px]"
                  [value]="editDraft()"
                  (input)="editDraft.set($any($event.target).value)"
                ></textarea>
              } @else {
                <pre
                  class="max-h-56 overflow-auto rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-[11px]"
                ><code>{{ workflow.state().experimentCode }}</code></pre>
              }
            </div>
          }
        }
      </lk-tabs-content>

      <!-- TAB 3: AGENT MEMORY & REWARDS -->
      <lk-tabs-content
        value="memory"
        class="min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-4 focus-visible:ring-0"
      >
        <div class="rounded-lg border border-border bg-card p-3">
          <div class="flex items-center gap-2.5">
            <span
              class="inline-block size-3 rounded-full"
              [style.background-color]="selectedProfile().colorHex"
            ></span>
            <div class="min-w-0">
              <div class="text-xs font-semibold">{{ selectedProfile().name }}</div>
              <div class="text-[11px] text-muted-foreground">{{ selectedProfile().title }}</div>
            </div>
          </div>
          <p class="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            {{ selectedProfile().systemInstruction }}
          </p>
        </div>

        <div class="space-y-2 rounded-lg border border-border bg-card p-3">
          <div class="flex items-center gap-1.5 text-xs font-semibold">
            <lk-icon [icon]="BrainIcon" class="size-3.5 text-primary" />
            <span>Research Reward Vector</span>
          </div>
          <div class="grid grid-cols-2 gap-2 text-xs">
            <div class="rounded-md bg-muted/40 p-2">
              <div class="text-[11px] text-muted-foreground">Novelty</div>
              <div class="font-semibold">{{ workflow.state().rewards.novelty }}/10</div>
            </div>
            <div class="rounded-md bg-muted/40 p-2">
              <div class="text-[11px] text-muted-foreground">Empirical Rigor</div>
              <div class="font-semibold">{{ workflow.state().rewards.rigor }}/10</div>
            </div>
            <div class="rounded-md bg-muted/40 p-2">
              <div class="text-[11px] text-muted-foreground">Peer Review</div>
              <div class="font-semibold">{{ workflow.state().rewards.peerReview }}/10</div>
            </div>
            <div class="rounded-md bg-muted/40 p-2">
              <div class="text-[11px] text-muted-foreground">Grounded Sources</div>
              <div class="font-semibold">{{ workflow.state().rewards.citationImpact }}</div>
            </div>
          </div>
        </div>

        <div class="space-y-2">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Memory Stream ({{ filteredMemories().length }})
          </h3>
          @if (filteredMemories().length === 0) {
            <p class="text-xs text-muted-foreground">
              No memories logged for {{ selectedProfile().name }} yet.
            </p>
          } @else {
            @for (mem of filteredMemories(); track mem.id) {
              <div class="rounded-md border border-border/70 bg-muted/20 p-2.5 text-xs">
                <div class="mb-1 flex items-center justify-between gap-2">
                  <span lkBadge variant="outline" class="text-[10px] uppercase">
                    {{ mem.kind }}
                  </span>
                  <span class="text-[10px] text-muted-foreground">
                    Importance {{ mem.importance }}/10
                  </span>
                </div>
                <p class="text-foreground">{{ mem.content }}</p>
              </div>
            }
          }
        </div>
      </lk-tabs-content>
    </lk-tabs>
  `,
})
export class LabProgressPanelComponent {
  protected readonly workflow = inject(LabWorkflowService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly selectedRole = input<LabAgentRole>('professor');
  readonly hypothesisSubmitted = output<{
    readonly hypothesis: string;
    readonly runMode: LabRunMode;
    readonly computePreference: LabComputePreference;
    readonly solverPreset: LabSolverPreset;
  }>();

  protected readonly activeTab = signal<string>('progress');
  protected readonly promptText = signal<string>('');
  protected readonly localRunMode = signal<LabRunMode>('checkpoint');
  protected readonly localComputePref = signal<LabComputePreference>('auto');
  protected readonly localSolverPreset = signal<LabSolverPreset>('auto');

  protected readonly editingField = signal<EditableField | null>(null);
  protected readonly editDraft = signal<string>('');
  protected readonly rewindPhase = signal<LabPhase>('planning');

  protected readonly externalMetricsInput = signal<string>('');
  protected readonly externalStdoutInput = signal<string>('');
  protected readonly importedFigures = signal<readonly { filename: string; dataUrl: string }[]>([]);

  protected readonly agentProfiles = LAB_AGENT_PROFILES;
  protected readonly phaseLabels = LAB_PHASE_LABELS;
  protected readonly rewindablePhases = REWINDABLE_PHASES;

  protected readonly FlaskIcon = LucideFlaskConical;
  protected readonly SparklesIcon = LucideSparkles;
  protected readonly StopIcon = LucideSquare;
  protected readonly PlayIcon = LucidePlay;
  protected readonly SendIcon = LucideSend;
  protected readonly CheckIcon = LucideCheckCircle2;
  protected readonly FileTextIcon = LucideFileText;
  protected readonly ArchiveIcon = LucideArchive;
  protected readonly PrinterIcon = LucidePrinter;
  protected readonly CodeIcon = LucideFileCode;
  protected readonly BrainIcon = LucideBrain;
  protected readonly CpuIcon = LucideCpu;
  protected readonly AlertIcon = LucideAlertTriangle;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly UploadIcon = LucideUpload;
  protected readonly ExternalLinkIcon = LucideExternalLink;
  protected readonly EditIcon = LucideEdit3;
  protected readonly SaveIcon = LucideSave;
  protected readonly RewindIcon = LucideRotateCcw;
  protected readonly DatabaseIcon = LucideDatabase;
  protected readonly ImageIcon = LucideImage;
  protected readonly PlanIcon = LucideClipboardList;

  protected readonly runMode = computed<LabRunMode>(
    () => this.workflow.activeProject()?.runMode ?? this.localRunMode(),
  );

  protected readonly computePref = computed<LabComputePreference>(() =>
    this.workflow.activeProject() ? this.workflow.state().computePreference : this.localComputePref(),
  );

  protected readonly solverPreset = computed<LabSolverPreset>(() =>
    this.workflow.activeProject() ? this.workflow.state().solverPreset : this.localSolverPreset(),
  );

  protected readonly computePrefLabel = computed(() => {
    switch (this.computePref()) {
      case 'pyodide':
        return 'Compute: Pyodide';
      case 'heavy_external':
        return 'Compute: Colab';
      default:
        return 'Compute: Auto';
    }
  });

  protected readonly solverPresetLabel = computed(() => {
    const pref = this.solverPreset();
    if (pref === 'auto') {
      return `Solver: Auto (${this.workflow.activeSolverBudget().preset})`;
    }
    return pref === 'quick' ? 'Solver: Quick' : 'Solver: Deep';
  });

  protected readonly currentPhaseLabel = computed(() => {
    const phase = this.workflow.activeProject()?.currentPhase ?? 'idle';
    return LAB_PHASE_LABELS[phase];
  });

  protected readonly activeAgentLabel = computed(() => {
    const role = this.workflow.activeRole();
    if (!role) return 'Running research turn…';
    const profile = LAB_AGENT_PROFILES[role];
    return `${profile.name} (${profile.title}) is thinking…`;
  });

  protected readonly isAwaitingExternalCompute = computed(
    () => Boolean(this.workflow.activeProject() && this.workflow.state().awaitingExternalCompute && !this.workflow.isRunning()),
  );

  protected readonly isPausedAtCheckpoint = computed(() => {
    const proj = this.workflow.activeProject();
    return Boolean(
      proj &&
        proj.status === 'paused_checkpoint' &&
        !this.workflow.state().awaitingExternalCompute &&
        !this.workflow.isRunning(),
    );
  });

  protected readonly canRewind = computed(() => {
    const proj = this.workflow.activeProject();
    return Boolean(proj && !this.workflow.isRunning() && this.workflow.state().stepLogs.length > 0);
  });

  protected readonly nextPhaseLabel = computed(() => {
    const phase = this.workflow.activeProject()?.currentPhase ?? 'literature_review';
    return LAB_PHASE_LABELS[phase];
  });

  protected readonly promptPlaceholder = computed(() => {
    const proj = this.workflow.activeProject();
    if (!proj) {
      return 'Enter your research hypothesis (e.g., "Compare L1 vs L2 regularization on noisy regression")…';
    }
    if (this.workflow.isRunning()) {
      return 'Research is running…';
    }
    if (this.isAwaitingExternalCompute()) {
      return 'Import Colab results above or click "Simplify for Pyodide"…';
    }
    if (this.isPausedAtCheckpoint()) {
      return 'Optional steering note for the next phase…';
    }
    if (proj.status === 'completed') {
      return 'Research complete. Rewind a phase above to iterate…';
    }
    return 'Rewind a phase above to re-run with steering notes…';
  });

  protected readonly submitButtonLabel = computed(() => {
    if (!this.workflow.activeProject()) return 'Start Research';
    if (this.isPausedAtCheckpoint()) return 'Steer & Continue';
    return 'Submit';
  });

  protected readonly figureArtifacts = computed(() =>
    this.workflow.artifacts().filter((a) => a.kind === 'figure'),
  );

  protected readonly selectedProfile = computed(() => LAB_AGENT_PROFILES[this.selectedRole()]);

  protected readonly filteredMemories = computed(() => {
    const role = this.selectedRole();
    return this.workflow
      .state()
      .agentMemories.filter((m) => m.role === role)
      .slice()
      .reverse();
  });

  protected readonly renderedManuscriptHtml = computed<SafeHtml | null>(() => {
    const md = this.workflow.state().manuscriptMarkdown;
    if (!md.trim()) return null;
    const cleaned = unwrapOuterMarkdownFence(md);
    const rawHtml = paperMarked.parse(cleaned, { async: false }) as string;
    const withMath = renderKatexInHtml(rawHtml);
    return this.sanitizer.bypassSecurityTrustHtml(withMath);
  });

  protected mapStepStatus(step: LabStepLog): ChainOfThoughtStepStatus {
    if (step.status === 'active') return 'active';
    if (step.status === 'pending') return 'pending';
    return 'complete';
  }

  protected toggleRunMode(): void {
    const next: LabRunMode = this.runMode() === 'checkpoint' ? 'autonomous' : 'checkpoint';
    this.localRunMode.set(next);
    this.workflow.setRunMode(next);
  }

  protected cycleComputePreference(): void {
    const order: readonly LabComputePreference[] = ['auto', 'pyodide', 'heavy_external'];
    const next = order[(order.indexOf(this.computePref()) + 1) % order.length];
    this.localComputePref.set(next);
    this.workflow.setComputePreference(next);
  }

  protected cycleSolverPreset(): void {
    const order: readonly LabSolverPreset[] = ['auto', 'quick', 'deep'];
    const next = order[(order.indexOf(this.solverPreset()) + 1) % order.length];
    this.localSolverPreset.set(next);
    this.workflow.setSolverPreset(next);
  }

  protected toggleEdit(field: EditableField): void {
    if (this.editingField() === field) {
      const value = this.editDraft();
      this.editingField.set(null);
      void this.workflow.updateEditableArtifact(field, value);
      return;
    }
    this.editDraft.set(this.workflow.state()[field]);
    this.editingField.set(field);
  }

  protected onRewindPhase(): void {
    const note = this.promptText().trim();
    this.promptText.set('');
    void this.workflow.rewindAndRunFromPhase(this.rewindPhase(), note || undefined);
  }

  protected async onExternalResultFilesSelected(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement;
    const files = Array.from(inputEl.files ?? []);
    if (files.length === 0) return;

    const newFigures: { filename: string; dataUrl: string }[] = [...this.importedFigures()];

    for (const file of files) {
      if (file.name.endsWith('.json') || file.type === 'application/json') {
        try {
          const text = await file.text();
          const parsed = JSON.parse(text) as Partial<LabExternalResultsPayload>;
          if (parsed.metricsJson) {
            this.externalMetricsInput.set(parsed.metricsJson);
          }
          if (parsed.stdout) {
            this.externalStdoutInput.set(parsed.stdout);
            if (!parsed.metricsJson) {
              this.externalMetricsInput.set(parsed.stdout);
            }
          }
          if (Array.isArray(parsed.figures)) {
            for (const f of parsed.figures) {
              if (f?.dataUrl?.startsWith('data:image/')) {
                newFigures.push({
                  filename: f.filename || `colab_fig_${newFigures.length + 1}.png`,
                  dataUrl: f.dataUrl,
                });
              }
            }
          }
        } catch {
          // Ignore malformed JSON files
        }
      } else if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => resolve('');
          reader.readAsDataURL(file);
        });
        if (dataUrl.startsWith('data:image/')) {
          newFigures.push({ filename: file.name, dataUrl });
        }
      }
    }

    this.importedFigures.set(newFigures);
    inputEl.value = '';
  }

  protected onSubmitExternalResults(): void {
    const raw = this.externalMetricsInput().trim();
    const stdout = this.externalStdoutInput().trim();
    const figs = this.importedFigures();
    if (!raw && figs.length === 0) return;

    const isJson = raw.startsWith('{') || raw.startsWith('[');
    this.externalMetricsInput.set('');
    this.externalStdoutInput.set('');
    this.importedFigures.set([]);

    void this.workflow.submitExternalResults({
      metricsJson: isJson ? raw : undefined,
      stdout: stdout || (!isJson ? raw : undefined),
      figures: figs,
    });
  }

  protected onSubmitPrompt(event: Event): void {
    event.preventDefault();
    if (this.workflow.isRunning()) return;
    const text = this.promptText().trim();

    if (!this.workflow.activeProject()) {
      if (!text) return;
      this.promptText.set('');
      this.hypothesisSubmitted.emit({
        hypothesis: text,
        runMode: this.localRunMode(),
        computePreference: this.localComputePref(),
        solverPreset: this.localSolverPreset(),
      });
      return;
    }

    if (this.isPausedAtCheckpoint()) {
      this.promptText.set('');
      void this.workflow.continueFromCheckpoint(text || undefined);
    }
  }

  protected onContinueCheckpoint(): void {
    const note = this.promptText().trim();
    this.promptText.set('');
    void this.workflow.continueFromCheckpoint(note || undefined);
  }

  protected exportColabNotebook(): void {
    const proj = this.workflow.activeProject();
    const st = this.workflow.state();
    if (!proj) return;
    const notebookJson =
      st.colabNotebookJson ||
      buildColabNotebookJson({
        project: proj,
        experimentalPlan: st.experimentalPlan,
        dataPrepCode: st.dataPrepCode,
        experimentCode: st.experimentCode,
        computeAssessment: st.computeAssessment,
        datasets: st.datasets,
      });
    const slug = proj.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'experiment';
    triggerBlobDownload(
      new Blob([notebookJson], { type: 'application/x-ipynb+json;charset=utf-8' }),
      `${slug}-colab.ipynb`,
    );
  }

  protected exportMarkdown(): void {
    const proj = this.workflow.activeProject();
    const md = this.workflow.state().manuscriptMarkdown;
    if (!proj || !md) return;
    const slug = proj.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'paper';
    triggerBlobDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${slug}.md`);
  }

  protected exportOverleafZip(): void {
    const proj = this.workflow.activeProject();
    const st = this.workflow.state();
    if (!proj || !st.manuscriptMarkdown) return;
    const bytes = buildOverleafZipBytes({
      project: proj,
      manuscriptMarkdown: st.manuscriptMarkdown,
      sources: st.sources,
      figures: this.figureArtifacts(),
      experimentCode: st.experimentCode,
      dataPrepCode: st.dataPrepCode,
      colabNotebookJson: st.colabNotebookJson,
    });
    const slug = proj.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'overleaf';
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    triggerBlobDownload(new Blob([copy.buffer], { type: 'application/zip' }), `${slug}-overleaf.zip`);
  }

  protected printPdf(): void {
    const proj = this.workflow.activeProject();
    const md = this.workflow.state().manuscriptMarkdown;
    if (!proj || !md) return;
    const rawHtml = paperMarked.parse(unwrapOuterMarkdownFence(md), { async: false }) as string;
    openPrintToPdfWindow({
      title: proj.title,
      htmlBody: renderKatexInHtml(rawHtml),
      figures: this.figureArtifacts(),
    });
  }
}
