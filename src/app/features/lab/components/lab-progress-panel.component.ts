import { Component, computed, inject, input, output, signal } from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import {
  LucideArchive,
  LucideBrain,
  LucideCheckCircle2,
  LucideDownload,
  LucideFileCode,
  LucideFileText,
  LucideFlaskConical,
  LucidePlay,
  LucidePrinter,
  LucideSend,
  LucideSparkles,
  LucideSquare,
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
  buildOverleafZipBytes,
  openPrintToPdfWindow,
  renderKatexInHtml,
  triggerBlobDownload,
} from '../../../services/lab/lab-export.utils';
import {
  LAB_AGENT_PROFILES,
  LAB_PHASE_LABELS,
  type LabAgentRole,
  type LabRunMode,
  type LabStepLog,
} from '../../../services/lab/lab.types';
import { LabWorkflowService } from '../../../services/lab/lab-workflow.service';

const paperMarked = new Marked({ gfm: true, breaks: false });

@Component({
  selector: 'app-lab-progress-panel',
  imports: [
    RouterLink,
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
    class: 'flex h-full min-h-0 flex-col border-l border-border bg-background',
  },
  template: `
    <!-- Panel Header -->
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <lk-icon [icon]="FlaskIcon" class="size-4 text-primary" />
          <h2 class="truncate text-sm font-semibold">Research Console</h2>
        </div>
        <p class="truncate text-xs text-muted-foreground">
          {{ currentPhaseLabel() }}
        </p>
      </div>

      <div class="flex items-center gap-1.5">
        <button
          lkButton
          type="button"
          size="sm"
          [variant]="runMode() === 'checkpoint' ? 'secondary' : 'default'"
          class="h-7 px-2 text-xs"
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

    <!-- Overall Progress Bar -->
    <div class="shrink-0 space-y-1.5 border-b border-border px-4 py-2.5">
      <div class="flex items-center justify-between text-xs text-muted-foreground">
        <span>Pipeline Progress</span>
        <span class="font-medium text-foreground">{{ workflow.progressPercent() }}%</span>
      </div>
      <lk-progress [value]="workflow.progressPercent()" class="h-1.5" />
    </div>

    <!-- Tabbed Content -->
    <lk-tabs [(value)]="activeTab" class="flex min-h-0 flex-1 flex-col">
      <div class="shrink-0 border-b border-border px-4 py-2">
        <lk-tabs-list class="grid w-full grid-cols-3">
          <button lkTabsTrigger value="progress" class="text-xs">Live Progress</button>
          <button lkTabsTrigger value="artifacts" class="text-xs">
            Artifacts ({{ workflow.artifacts().length }})
          </button>
          <button lkTabsTrigger value="memory" class="text-xs">Agent Memory</button>
        </lk-tabs-list>
      </div>

      <!-- TAB 1: LIVE PROGRESS -->
      <lk-tabs-content value="progress" class="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div class="flex-1 space-y-4 overflow-y-auto p-4">
          @if (workflow.errorMessage(); as errMsg) {
            <lk-alert variant="destructive">
              <div lkAlertTitle>Research Turn Error</div>
              <div lkAlertDescription>{{ errMsg }}</div>
            </lk-alert>
          }

          @if (!workflow.activeProject()) {
            <div class="rounded-lg border border-dashed border-border bg-muted/30 p-4 text-center">
              <lk-icon [icon]="SparklesIcon" class="mx-auto mb-2 size-6 text-primary" />
              <p class="text-sm font-medium">Scientists are idle in the lab</p>
              <p class="mt-1 text-xs text-muted-foreground">
                Enter a research hypothesis below to start the turn-based autonomous research
                pipeline.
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
                            {{ src.citationKey }}
                          </span>
                        }
                      </lk-chain-of-thought-search-results>
                    }
                    @if (step.output && step.status !== 'active') {
                      <div
                        class="mt-1.5 max-h-40 overflow-y-auto rounded-md border border-border/60 bg-muted/30 p-2 text-xs"
                      >
                        <lk-message-response [content]="step.output.slice(0, 900)" />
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
                  size="sm"
                  class="h-6 gap-1 px-2 text-xs text-destructive hover:text-destructive"
                  (click)="workflow.abortActiveTurn()"
                >
                  <lk-icon [icon]="StopIcon" class="size-3" />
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
                  <lk-source [href]="src.url" [title]="src.citationKey + ' — ' + src.title" />
                }
              </lk-sources-content>
            </lk-sources>
          }

          <!-- Checkpoint Action Banner -->
          @if (isPausedAtCheckpoint()) {
            <div class="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
              <div class="flex items-center gap-2 text-xs font-medium text-foreground">
                <lk-icon [icon]="CheckIcon" class="size-4 text-primary" />
                <span>Checkpoint saved. Ready for next phase.</span>
              </div>
              <p class="text-xs text-muted-foreground">
                Review artifacts or type an optional steering note below, then continue.
              </p>
              <button
                lkButton
                type="button"
                size="sm"
                class="w-full gap-1.5"
                (click)="onContinueCheckpoint()"
              >
                <lk-icon [icon]="PlayIcon" class="size-3.5" />
                <span>Continue to {{ nextPhaseLabel() }}</span>
              </button>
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
              <span class="text-[11px] text-muted-foreground">
                Ctrl+Enter to submit
              </span>
              <button
                lkButton
                type="submit"
                size="sm"
                class="h-7 gap-1.5 px-3 text-xs"
                [disabled]="workflow.isRunning() || (!promptText().trim() && !isPausedAtCheckpoint())"
              >
                <lk-icon [icon]="SendIcon" class="size-3.5" />
                <span>{{ submitButtonLabel() }}</span>
              </button>
            </div>
          </form>
        </div>
      </lk-tabs-content>

      <!-- TAB 2: ARTIFACTS -->
      <lk-tabs-content value="artifacts" class="flex-1 space-y-4 overflow-y-auto p-4">
        @if (workflow.artifacts().length === 0) {
          <p class="py-8 text-center text-xs text-muted-foreground">
            No artifacts generated yet. Start a research run to see literature notes, Python
            experiments, Matplotlib figures, and the final manuscript here.
          </p>
        } @else {
          <!-- Export Actions -->
          @if (workflow.state().manuscriptMarkdown) {
            <div class="flex flex-wrap items-center gap-1.5">
              <button lkButton type="button" variant="outline" size="sm" class="h-7 gap-1 text-xs" (click)="exportMarkdown()">
                <lk-icon [icon]="FileTextIcon" class="size-3.5" />
                <span>.md</span>
              </button>
              <button lkButton type="button" variant="outline" size="sm" class="h-7 gap-1 text-xs" (click)="exportOverleafZip()">
                <lk-icon [icon]="ArchiveIcon" class="size-3.5" />
                <span>Overleaf .zip</span>
              </button>
              <button lkButton type="button" variant="outline" size="sm" class="h-7 gap-1 text-xs" (click)="printPdf()">
                <lk-icon [icon]="PrinterIcon" class="size-3.5" />
                <span>Print PDF</span>
              </button>
              @if (!workflow.activeProject()?.publishedToAgentRxiv) {
                <button
                  lkButton
                  type="button"
                  size="sm"
                  class="h-7 gap-1 text-xs"
                  (click)="workflow.publishActiveProjectToAgentRxiv()"
                >
                  <lk-icon [icon]="DownloadIcon" class="size-3.5" />
                  <span>Publish to AgentRxiv</span>
                </button>
              } @else {
                <a
                  lkBadge
                  variant="secondary"
                  routerLink="/app/lab/agentrxiv"
                  class="text-[11px] hover:underline"
                >
                  View in AgentRxiv →
                </a>
              }
            </div>
          }

          <!-- Peer Review Summary -->
          @if (workflow.state().peerReview; as review) {
            <div class="rounded-lg border border-border bg-card p-3 space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-xs font-semibold">Automated Peer Review</span>
                <span lkBadge [variant]="review.decision === 'accept' ? 'default' : 'secondary'">
                  {{ review.overallScore }}/10 • {{ review.decision.toUpperCase() }}
                </span>
              </div>
              <p class="text-xs text-muted-foreground">{{ review.summary }}</p>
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

          <!-- Generated Matplotlib Figures -->
          @if (figureArtifacts().length > 0) {
            <div class="space-y-2">
              <h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Experimental Figures
              </h3>
              @for (fig of figureArtifacts(); track fig.id) {
                <figure class="overflow-hidden rounded-lg border border-border bg-card p-2">
                  <img
                    [src]="fig.content"
                    [alt]="fig.title"
                    class="w-full rounded object-contain bg-white"
                  />
                  <figcaption class="mt-1.5 text-center text-[11px] text-muted-foreground">
                    {{ fig.title }}
                  </figcaption>
                </figure>
              }
            </div>
          }

          <!-- Rendered Manuscript (Markdown + KaTeX) -->
          @if (renderedManuscriptHtml(); as paperHtml) {
            <div class="space-y-1.5">
              <h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Research Manuscript
              </h3>
              <div
                class="prose prose-sm dark:prose-invert max-w-none rounded-lg border border-border bg-card p-3 text-xs"
                [innerHTML]="paperHtml"
              ></div>
            </div>
          }

          <!-- Experiment Code & Stdout -->
          @if (workflow.state().experimentCode) {
            <div class="space-y-1.5">
              <div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <lk-icon [icon]="CodeIcon" class="size-3.5" />
                <span>Pyodide Experiment (experiment.py)</span>
              </div>
              <pre
                class="max-h-56 overflow-auto rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-[11px]"
              ><code>{{ workflow.state().experimentCode }}</code></pre>
            </div>
          }
        }
      </lk-tabs-content>

      <!-- TAB 3: AGENT MEMORY & REWARDS -->
      <lk-tabs-content value="memory" class="flex-1 space-y-4 overflow-y-auto p-4">
        <!-- Selected Agent Profile -->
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

        <!-- Agentopia Research Reward Vector -->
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
              <div class="text-[11px] text-muted-foreground">AgentRxiv Citations</div>
              <div class="font-semibold">{{ workflow.state().rewards.citationImpact }}</div>
            </div>
          </div>
        </div>

        <!-- Generative Agents Memory Stream -->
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
  readonly hypothesisSubmitted = output<{ readonly hypothesis: string; readonly runMode: LabRunMode }>();

  protected readonly activeTab = signal<string>('progress');
  protected readonly promptText = signal<string>('');
  protected readonly localRunMode = signal<LabRunMode>('checkpoint');

  protected readonly agentProfiles = LAB_AGENT_PROFILES;
  protected readonly FlaskIcon = LucideFlaskConical;
  protected readonly SparklesIcon = LucideSparkles;
  protected readonly StopIcon = LucideSquare;
  protected readonly PlayIcon = LucidePlay;
  protected readonly SendIcon = LucideSend;
  protected readonly CheckIcon = LucideCheckCircle2;
  protected readonly FileTextIcon = LucideFileText;
  protected readonly ArchiveIcon = LucideArchive;
  protected readonly PrinterIcon = LucidePrinter;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly CodeIcon = LucideFileCode;
  protected readonly BrainIcon = LucideBrain;

  protected readonly runMode = computed<LabRunMode>(
    () => this.workflow.activeProject()?.runMode ?? this.localRunMode(),
  );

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

  protected readonly isPausedAtCheckpoint = computed(() => {
    const proj = this.workflow.activeProject();
    return Boolean(proj && proj.status === 'paused_checkpoint' && !this.workflow.isRunning());
  });

  protected readonly nextPhaseLabel = computed(() => {
    const phase = this.workflow.activeProject()?.currentPhase ?? 'literature_review';
    return LAB_PHASE_LABELS[phase];
  });

  protected readonly promptPlaceholder = computed(() => {
    if (!this.workflow.activeProject()) {
      return 'Enter your research hypothesis (e.g., "Compare L1 vs L2 regularization on noisy synthetic regression datasets")…';
    }
    if (this.isPausedAtCheckpoint()) {
      return 'Optional steering note for the next phase…';
    }
    return 'Research is running…';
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
    const rawHtml = paperMarked.parse(md, { async: false }) as string;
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

  protected onSubmitPrompt(event: Event): void {
    event.preventDefault();
    if (this.workflow.isRunning()) return;
    const text = this.promptText().trim();

    if (!this.workflow.activeProject()) {
      if (!text) return;
      this.promptText.set('');
      this.hypothesisSubmitted.emit({ hypothesis: text, runMode: this.localRunMode() });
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
    const rawHtml = paperMarked.parse(md, { async: false }) as string;
    openPrintToPdfWindow({
      title: proj.title,
      htmlBody: renderKatexInHtml(rawHtml),
      figures: this.figureArtifacts(),
    });
  }
}
