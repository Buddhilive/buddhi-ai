import { Component, effect, input, output, signal } from '@angular/core';
import {
  LucideAlertTriangle,
  LucideArrowDown,
  LucideArrowUp,
  LucideCheck,
  LucideFileCode2,
  LucidePlus,
  LucideRefreshCw,
  LucideTerminal,
  LucideTrash2,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import { LkInput } from '../../../components/ui/input';
import type {
  FactoryBlueprintDag,
  FactoryBlueprintFileNode,
  FactoryQaReportArtifact,
} from '../../../services/software-factory/factory.types';

interface EditableFileRow {
  path: string;
  language: string;
  purpose: string;
  dependencies: readonly string[];
  exports?: readonly string[];
}

export interface FactoryPlanRevisionRequest {
  readonly feedback: string;
  readonly rerunPrd: boolean;
}

@Component({
  selector: 'app-factory-plan-gate',
  imports: [LkBadge, LkButton, LkIcon, LkInput],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background',
  },
  template: `
    <div class="flex h-full min-h-0 flex-col overflow-hidden">
      <!-- Header -->
      <div
        class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5"
        [class]="
          mode() === 'overview' ? 'bg-muted/20' : 'bg-amber-500/10'
        "
      >
        <div class="flex items-center gap-2">
          <lk-icon
            [icon]="mode() === 'qa_stall' ? AlertIcon : FileCodeIcon"
            size="sm"
            [class]="
              mode() === 'overview'
                ? 'text-primary'
                : 'text-amber-600 dark:text-amber-400'
            "
          />
          <div>
            <h2 class="text-sm font-semibold">
              @switch (mode()) {
                @case ('plan_gate') {
                  Phase 2.5 Plan Gate — Review Blueprint DAG
                }
                @case ('qa_stall') {
                  @if (pausedStage() === 'dev_self_check') {
                    Dev Self-Check Paused — Review Required
                  } @else {
                    QA Verification Paused — Review Required
                  }
                }
                @default {
                  Project Plan &amp; Blueprint DAG
                }
              }
            </h2>
            <p class="text-xs text-muted-foreground">
              @switch (mode()) {
                @case ('plan_gate') {
                  Reorder, add, or remove planned files and confirm the verification command before coding starts.
                }
                @case ('qa_stall') {
                  {{ pauseReason() || 'Verification found errors that need Developer fixes before delivery.' }}
                }
                @default {
                  Approved architecture plan and verification command for this Next.js project.
                }
              }
            </p>
          </div>
        </div>
        <span lkBadge [variant]="mode() === 'overview' ? 'outline' : 'secondary'" class="text-[11px]">
          @switch (mode()) {
            @case ('plan_gate') {
              {{ editableFiles().length }} planned files
            }
            @case ('qa_stall') {
              Action Required
            }
            @default {
              {{ editableFiles().length > 0 ? editableFiles().length + ' planned files' : 'Pending Plan' }}
            }
          }
        </span>
      </div>

      <!-- Body -->
      <div class="flex-1 space-y-4 overflow-y-auto px-4 py-3">
        @if (mode() === 'plan_gate') {
          <!-- Editable File DAG List -->
          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-medium text-muted-foreground">
                Topological File Build Order
              </span>
              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="h-7 gap-1 px-2 text-xs"
                (click)="addFileRow()"
              >
                <lk-icon [icon]="PlusIcon" size="xs" />
                <span>Add File</span>
              </button>
            </div>

            @if (editableFiles().length === 0) {
              <p class="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
                No files in the Blueprint DAG. Add at least one file to proceed.
              </p>
            } @else {
              <ul class="space-y-1.5">
                @for (file of editableFiles(); track $index; let idx = $index) {
                  <li
                    class="grid grid-cols-1 gap-1.5 rounded-md border border-border bg-muted/20 p-2 sm:grid-cols-[1.2fr_0.6fr_1.6fr_auto] sm:items-center"
                  >
                    <input
                      lkInput
                      type="text"
                      class="h-8 font-mono text-xs"
                      placeholder="src/index.ts"
                      [attr.aria-label]="'File path ' + (idx + 1)"
                      [value]="file.path"
                      (input)="updateRow(idx, 'path', $any($event.target).value)"
                    />
                    <input
                      lkInput
                      type="text"
                      class="h-8 font-mono text-xs"
                      placeholder="typescript"
                      [attr.aria-label]="'File language ' + (idx + 1)"
                      [value]="file.language"
                      (input)="updateRow(idx, 'language', $any($event.target).value)"
                    />
                    <input
                      lkInput
                      type="text"
                      class="h-8 text-xs"
                      placeholder="Responsibility / purpose"
                      [attr.aria-label]="'File purpose ' + (idx + 1)"
                      [value]="file.purpose"
                      (input)="updateRow(idx, 'purpose', $any($event.target).value)"
                    />
                    <div class="flex items-center justify-end gap-0.5">
                      <button
                        lkButton
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        [disabled]="idx === 0"
                        aria-label="Move file up"
                        (click)="moveRow(idx, -1)"
                      >
                        <lk-icon [icon]="UpIcon" size="xs" />
                      </button>
                      <button
                        lkButton
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        [disabled]="idx === editableFiles().length - 1"
                        aria-label="Move file down"
                        (click)="moveRow(idx, 1)"
                      >
                        <lk-icon [icon]="DownIcon" size="xs" />
                      </button>
                      <button
                        lkButton
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        class="text-muted-foreground hover:text-destructive"
                        aria-label="Remove file"
                        (click)="removeRow(idx)"
                      >
                        <lk-icon [icon]="TrashIcon" size="xs" />
                      </button>
                    </div>
                  </li>
                }
              </ul>
            }
          </div>

          <!-- Verification Command -->
          <div class="space-y-1">
            <label
              for="plan-gate-verify-cmd"
              class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
            >
              <lk-icon [icon]="TerminalIcon" size="xs" />
              <span>Verification Command (Browser WebContainer)</span>
            </label>
            <input
              id="plan-gate-verify-cmd"
              lkInput
              type="text"
              class="h-8 font-mono text-xs"
              placeholder="e.g., npx tsc --noEmit && npx vitest run"
              [value]="verificationCommand()"
              (input)="verificationCommand.set($any($event.target).value)"
            />
          </div>

          <!-- Optional Revision Feedback -->
          <div class="space-y-1">
            <label for="plan-gate-feedback" class="text-xs font-medium text-muted-foreground">
              Revision Feedback (optional — used if you click Revise)
            </label>
            <textarea
              id="plan-gate-feedback"
              rows="2"
              placeholder="e.g., Split state management into src/store.ts and add unit tests…"
              class="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              [value]="revisionFeedback()"
              (input)="revisionFeedback.set($any($event.target).value)"
            ></textarea>
          </div>

          @if (validationError(); as err) {
            <p role="alert" class="text-xs text-destructive">{{ err }}</p>
          }
        } @else if (mode() === 'qa_stall') {
          <!-- Unified Task Stall Summary (Dev Self-Check or QA Verification) -->
          @if (failingTaskLabel() || pausedStage()) {
            <div class="flex flex-wrap items-center gap-2 text-xs">
              @if (pausedStage(); as stage) {
                <span lkBadge variant="secondary">
                  {{ stage === 'dev_self_check' ? 'Dev Self-Check' : 'QA Verification' }}
                </span>
              }
              @if (failingTaskLabel(); as label) {
                <span lkBadge variant="outline" class="font-mono">{{ label }}</span>
              }
            </div>
          }
          @if (qaReport(); as report) {
            <div class="space-y-2 rounded-md border border-border bg-muted/30 p-3 text-xs">
              <div class="flex flex-wrap items-center gap-2">
                <span lkBadge variant="destructive">Exit {{ report.exitCode ?? 'N/A' }}</span>
                <span lkBadge variant="outline">{{ report.tier }}</span>
                <span class="text-muted-foreground">Attempts: {{ report.attempts }}</span>
              </div>
              @if (report.digest?.digest || report.stderr) {
                <pre
                  class="max-h-32 overflow-auto rounded bg-background/80 p-2 font-mono text-[11px] text-destructive"
                >{{ report.digest?.digest || report.stderr }}</pre>
              }
            </div>
          }

          <div class="space-y-1.5">
            <label for="qa-dev-note" class="text-xs font-medium text-muted-foreground">
              Optional Fix Guidance for Developer
            </label>
            <input
              id="qa-dev-note"
              type="text"
              class="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
              placeholder="e.g. Fix missing component imports and add 'use client' to error.tsx"
              [value]="developerFixNote()"
              (input)="developerFixNote.set($any($event.target).value)"
            />
          </div>
        } @else {
          <!-- Overview Mode (read-only approved plan summary) -->
          @if (blueprint(); as bp) {
            <div class="space-y-3 text-xs">
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium text-muted-foreground">Verification Command</span>
                <code class="rounded bg-muted px-2 py-0.5 font-mono text-[11px]">
                  {{ bp.verificationCommand }}
                </code>
              </div>

              <div class="space-y-1.5">
                <span class="font-medium text-muted-foreground">Approved File DAG</span>
                <ul class="divide-y divide-border rounded-md border border-border">
                  @for (node of bp.files; track node.path) {
                    <li class="px-2.5 py-2">
                      <div class="flex items-center justify-between gap-2">
                        <span class="font-mono font-medium">{{ node.path }}</span>
                        <span lkBadge variant="outline" class="text-[10px]">{{ node.language }}</span>
                      </div>
                      <p class="mt-0.5 text-[11px] text-muted-foreground">{{ node.purpose }}</p>
                    </li>
                  }
                </ul>
              </div>

              @if (bp.decisions.length > 0) {
                <div class="space-y-1">
                  <span class="font-medium text-muted-foreground">Architecture Decisions</span>
                  <ul class="list-disc space-y-0.5 pl-4 text-muted-foreground">
                    @for (d of bp.decisions; track $index) {
                      <li>{{ d }}</li>
                    }
                  </ul>
                </div>
              }
            </div>
          } @else {
            <div class="flex flex-col items-center justify-center rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              <p class="font-medium text-foreground">No Blueprint Plan Yet</p>
              <p class="mt-1">
                Start the build or chat with the Project Manager to generate a PRD and Next.js Architecture Blueprint for your approval here.
              </p>
            </div>
          }
        }
      </div>

      <!-- Footer Actions -->
      @if (mode() !== 'overview') {
        <div
          class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-2.5"
        >
          @if (mode() === 'plan_gate') {
            <div class="flex flex-wrap items-center gap-2">
              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="h-8 gap-1.5 text-xs"
                [disabled]="isBusy()"
                (click)="onRevise(false)"
              >
                <lk-icon [icon]="RefreshIcon" size="xs" />
                <span>Revise Blueprint</span>
              </button>
              <button
                lkButton
                type="button"
                variant="ghost"
                size="sm"
                class="h-8 text-xs"
                [disabled]="isBusy()"
                (click)="onRevise(true)"
              >
                Revise PRD + Blueprint
              </button>
            </div>

            <button
              lkButton
              type="button"
              size="sm"
              class="h-8 gap-1.5 text-xs"
              [disabled]="isBusy() || editableFiles().length === 0"
              (click)="onApprove()"
            >
              <lk-icon [icon]="CheckIcon" size="xs" />
              <span>Approve &amp; Build</span>
            </button>
          } @else {
            <span class="text-[11px] text-muted-foreground">
              Clicking below resets retry limits and runs a Developer fix + self-check before QA re-runs.
            </span>

            <button
              lkButton
              type="button"
              size="sm"
              class="h-8 gap-1.5 text-xs"
              [disabled]="isBusy()"
              (click)="onSendToDeveloper()"
            >
              <lk-icon [icon]="RefreshIcon" size="xs" />
              <span>Send to Developer to Fix</span>
            </button>
          }
        </div>
      }
    </div>
  `,
})
export class FactoryPlanGateComponent {
  readonly mode = input<'plan_gate' | 'qa_stall' | 'overview'>('plan_gate');
  readonly blueprint = input<FactoryBlueprintDag | null>(null);
  readonly qaReport = input<FactoryQaReportArtifact | null>(null);
  readonly pauseReason = input<string | null>(null);
  readonly pausedStage = input<'dev_self_check' | 'qa_verification' | null>(null);
  readonly failingTaskLabel = input<string | null>(null);
  readonly isBusy = input<boolean>(false);

  readonly approvePlan = output<FactoryBlueprintDag>();
  readonly revisePlan = output<FactoryPlanRevisionRequest>();
  readonly resumeRequested = output<void>();
  readonly sendToDeveloperRequested = output<string>();
  readonly continueToDocsRequested = output<void>();

  protected readonly AlertIcon = LucideAlertTriangle;
  protected readonly CheckIcon = LucideCheck;
  protected readonly DownIcon = LucideArrowDown;
  protected readonly FileCodeIcon = LucideFileCode2;
  protected readonly PlusIcon = LucidePlus;
  protected readonly RefreshIcon = LucideRefreshCw;
  protected readonly TerminalIcon = LucideTerminal;
  protected readonly TrashIcon = LucideTrash2;
  protected readonly UpIcon = LucideArrowUp;

  protected readonly editableFiles = signal<EditableFileRow[]>([]);
  protected readonly verificationCommand = signal<string>('');
  protected readonly revisionFeedback = signal<string>('');
  protected readonly developerFixNote = signal<string>('');
  protected readonly validationError = signal<string | null>(null);

  constructor() {
    effect(() => {
      const dag = this.blueprint();
      if (!dag) {
        this.editableFiles.set([]);
        this.verificationCommand.set('');
        return;
      }
      this.editableFiles.set(
        dag.files.map((f) => ({
          path: f.path,
          language: f.language,
          purpose: f.purpose,
          dependencies: [...f.dependencies],
          exports: f.exports ? [...f.exports] : undefined,
        })),
      );
      this.verificationCommand.set(dag.verificationCommand);
      this.validationError.set(null);
    });
  }

  protected onSendToDeveloper(): void {
    const note = this.developerFixNote().trim();
    this.sendToDeveloperRequested.emit(note);
    this.developerFixNote.set('');
  }

  protected addFileRow(): void {
    this.editableFiles.update((rows) => [
      ...rows,
      {
        path: `src/module-${rows.length + 1}.ts`,
        language: 'typescript',
        purpose: 'New planned module',
        dependencies: [],
      },
    ]);
  }

  protected removeRow(index: number): void {
    this.editableFiles.update((rows) => rows.filter((_, i) => i !== index));
  }

  protected moveRow(index: number, delta: -1 | 1): void {
    this.editableFiles.update((rows) => {
      const target = index + delta;
      if (target < 0 || target >= rows.length) return rows;
      const next = [...rows];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  }

  protected updateRow(index: number, field: 'path' | 'language' | 'purpose', value: string): void {
    this.editableFiles.update((rows) =>
      rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)),
    );
  }

  protected onApprove(): void {
    const base = this.blueprint();
    const cleanedRows: FactoryBlueprintFileNode[] = [];
    const validPaths = new Set<string>();

    for (const row of this.editableFiles()) {
      const path = row.path.trim().replaceAll('\\', '/').replace(/^\/+/, '');
      if (!path) {
        this.validationError.set('Every planned file must have a non-empty path.');
        return;
      }
      if (validPaths.has(path)) {
        this.validationError.set(`Duplicate file path "${path}" in Blueprint DAG.`);
        return;
      }
      validPaths.add(path);
      cleanedRows.push({
        path,
        language: row.language.trim() || 'typescript',
        purpose: row.purpose.trim() || 'Implementation file',
        dependencies: row.dependencies,
        exports: row.exports,
      });
    }

    if (cleanedRows.length === 0) {
      this.validationError.set('Add at least one file before approving.');
      return;
    }

    // Prune dependency references to removed files so DAG stays valid
    const sanitizedFiles: FactoryBlueprintFileNode[] = cleanedRows.map((f) => ({
      ...f,
      dependencies: f.dependencies.filter((dep) => validPaths.has(dep) && dep !== f.path),
    }));

    this.validationError.set(null);
    this.approvePlan.emit({
      files: sanitizedFiles,
      interfaces: base?.interfaces ?? [],
      verificationCommand:
        this.verificationCommand().trim() || base?.verificationCommand || 'npx tsc --noEmit',
      decisions: base?.decisions ?? [],
    });
  }

  protected onRevise(rerunPrd: boolean): void {
    const feedback =
      this.revisionFeedback().trim() || 'Please refine the architecture and file plan.';
    this.revisePlan.emit({ feedback, rerunPrd });
  }
}
