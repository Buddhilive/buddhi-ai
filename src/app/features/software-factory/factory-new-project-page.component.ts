import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideAlertTriangle, LucideArrowLeft, LucideFactory, LucidePlay } from '@lucide/angular';
import { nanoid } from 'nanoid';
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
import { LkInput } from '../../components/ui/input';
import { LkLabel } from '../../components/ui/label';
import { FactoryPersistenceService } from '../../services/software-factory/factory-persistence.service';
import {
  FACTORY_DEFAULT_MODEL_ID,
  type FactoryComputeMode,
  type FactoryPreset,
  type FactoryProject,
} from '../../services/software-factory/factory.types';
import { LkToastService } from '../../services/toast.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

const FACTORY_E2B_MODEL_ID = 'litert-gemma-4-e2b-it';

@Component({
  selector: 'app-factory-new-project-page',
  imports: [
    RouterLink,
    ChatHeaderComponent,
    LkButton,
    LkCard,
    LkCardHeader,
    LkCardTitle,
    LkCardDescription,
    LkCardContent,
    LkCardFooter,
    LkIcon,
    LkInput,
    LkLabel,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="New Factory Project" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <div class="flex items-center gap-3">
          <a lkButton routerLink="/app/factory" variant="ghost" size="sm" class="gap-1.5">
            <lk-icon [icon]="ArrowLeftIcon" class="size-4" />
            <span>Back to Factory</span>
          </a>
        </div>

        <form lkCard (submit)="onSubmit($event, true)">
          <div lkCardHeader>
            <div class="flex items-center gap-2">
              <lk-icon [icon]="FactoryIcon" class="size-5 text-primary" />
              <h1 lkCardTitle class="text-xl">Create Software Factory Project</h1>
            </div>
            <p lkCardDescription>
              Saved in an isolated PGlite database (<code>idb://buddhi-factory</code>). Runs with a
              strict 8K WebGPU context ceiling (<code>≤ 5,600</code> active input tokens).
            </p>
          </div>

          <div lkCardContent class="space-y-4">
            <div class="space-y-1.5">
              <label lkLabel for="factory-title-input">Project Title</label>
              <input
                id="factory-title-input"
                lkInput
                type="text"
                placeholder="e.g., Kanban Task Board"
                [value]="title()"
                (input)="title.set($any($event.target).value)"
                required
              />
            </div>

            <div class="space-y-1.5">
              <label lkLabel for="factory-brief-input">Project Brief</label>
              <textarea
                id="factory-brief-input"
                rows="5"
                placeholder="Describe what the Software Factory should design, build, and verify…"
                class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                [value]="brief()"
                (input)="brief.set($any($event.target).value)"
                required
              ></textarea>
            </div>

            <div class="space-y-1.5">
              <label lkLabel for="factory-model-select">Target Local Model (LiteRT-LM WebGPU)</label>
              <select
                id="factory-model-select"
                class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                [value]="modelId()"
                (change)="modelId.set($any($event.target).value)"
              >
                <option
                  value="litert-gemma-4-e4b-it"
                  [selected]="modelId() === defaultModelId"
                >
                  Gemma 4 E4B Instruct (Recommended — Quick &amp; Standard)
                </option>
                <option
                  value="litert-gemma-4-e2b-it"
                  [selected]="modelId() === e2bModelId"
                >
                  Gemma 4 E2B Instruct (Lighter 2B — Quick / helper tasks)
                </option>
              </select>

              @if (isE2bSelected()) {
                <div
                  role="note"
                  class="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300"
                >
                  <lk-icon [icon]="AlertIcon" size="xs" class="mt-0.5 shrink-0" />
                  <span>
                    Gemma 4 E2B is recommended only for <strong>Quick (3–6 file)</strong> builds or
                    low-VRAM devices. Use <strong>Gemma 4 E4B</strong> for multi-file Standard DAGs
                    and Depth-1 RLM inspection.
                  </span>
                </div>
              }
            </div>

            <div class="grid gap-4 sm:grid-cols-2">
              <div class="space-y-1.5">
                <label lkLabel for="factory-preset-select">Scope Preset</label>
                <select
                  id="factory-preset-select"
                  class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  [value]="preset()"
                  (change)="preset.set($any($event.target).value)"
                >
                  <option value="quick">Quick (3–6 files)</option>
                  <option value="standard">Standard (8–15 files)</option>
                </select>
              </div>

              <div class="space-y-1.5">
                <label lkLabel for="factory-compute-select">Compute Mode</label>
                <select
                  id="factory-compute-select"
                  class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  [value]="computeMode()"
                  (change)="computeMode.set($any($event.target).value)"
                >
                  <option value="auto">Auto (Sandbox if reachable, else Offline)</option>
                  <option value="offline">Offline Browser Only</option>
                  <option value="sandbox">Local Sandbox (buddhi-ai-sandbox)</option>
                </select>
              </div>
            </div>

            @if (error(); as err) {
              <p role="alert" class="text-sm text-destructive">{{ err }}</p>
            }
          </div>

          <div lkCardFooter class="flex flex-wrap items-center justify-end gap-2">
            <a lkButton routerLink="/app/factory" variant="ghost">Cancel</a>
            <button
              lkButton
              type="button"
              variant="outline"
              [disabled]="isSaving()"
              (click)="onSubmit($event, false)"
            >
              Create Only
            </button>
            <button lkButton type="submit" class="gap-1.5" [disabled]="isSaving()">
              <lk-icon [icon]="PlayIcon" size="xs" />
              <span>{{ isSaving() ? 'Creating…' : 'Create & Start Build' }}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  `,
})
export class FactoryNewProjectPageComponent {
  private readonly persistence = inject(FactoryPersistenceService);
  private readonly router = inject(Router);
  private readonly toast = inject(LkToastService);

  protected readonly AlertIcon = LucideAlertTriangle;
  protected readonly FactoryIcon = LucideFactory;
  protected readonly ArrowLeftIcon = LucideArrowLeft;
  protected readonly PlayIcon = LucidePlay;
  protected readonly defaultModelId = FACTORY_DEFAULT_MODEL_ID;
  protected readonly e2bModelId = FACTORY_E2B_MODEL_ID;

  protected readonly title = signal('');
  protected readonly brief = signal('');
  protected readonly modelId = signal<string>(FACTORY_DEFAULT_MODEL_ID);
  protected readonly preset = signal<FactoryPreset>('quick');
  protected readonly computeMode = signal<FactoryComputeMode>('auto');
  protected readonly isSaving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly isE2bSelected = computed(() => this.modelId() === FACTORY_E2B_MODEL_ID);

  protected async onSubmit(event: Event, autoStart: boolean): Promise<void> {
    event.preventDefault();
    const cleanTitle = this.title().trim();
    const cleanBrief = this.brief().trim();
    if (!cleanTitle || !cleanBrief) {
      this.error.set('Please enter both a project title and brief.');
      return;
    }

    this.isSaving.set(true);
    this.error.set(null);

    const now = Date.now();
    const project: FactoryProject = {
      id: nanoid(12),
      title: cleanTitle,
      brief: cleanBrief,
      preset: this.preset(),
      modelId: this.modelId(),
      computeMode: this.computeMode(),
      status: 'idle',
      currentPhase: 'idle',
      createdAt: now,
      updatedAt: now,
    };

    try {
      await this.persistence.upsertProject(project);
      this.toast.success(`Created "${project.title}".`);
      await this.router.navigate(['/app/factory/project', project.id], {
        queryParams: autoStart ? { autostart: '1' } : undefined,
      });
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Failed to create project.');
    } finally {
      this.isSaving.set(false);
    }
  }
}
