import { Component, effect, inject, signal } from '@angular/core';
import {
  LucideCheck,
  LucideChevronDown,
  LucideRotateCcw,
  LucideSlidersHorizontal,
  LucideSparkles,
  LucideUserRound,
} from '@lucide/angular';
import { LkBadge } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import {
  LkCard,
  LkCardContent,
  LkCardDescription,
  LkCardFooter,
  LkCardHeader,
  LkCardTitle,
} from '../../components/ui/card';
import {
  LkCollapsible,
  LkCollapsibleContent,
  LkCollapsibleTrigger,
} from '../../components/ui/collapsible';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkInput } from '../../components/ui/input';
import { LkLabel } from '../../components/ui/label';
import {
  DEFAULT_AGENT_PERSONA,
  DEFAULT_ENGINE_OVERRIDES,
  DEFAULT_HUMANIZER_CONFIG,
  type AgentPersona,
  type BuiltInAiSamplingMode,
  type EngineOverridesConfig,
  type HumanizerConfig,
  type HumanizerLevel,
} from '../../services/ai-persona';
import { SettingsService } from '../../services/settings.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

const HUMANIZER_LEVEL_OPTIONS: readonly {
  readonly value: HumanizerLevel;
  readonly label: string;
  readonly description: string;
}[] = [
  { value: 'off', label: 'Off', description: 'Identity only, no style rewriting rules.' },
  { value: 'natural', label: 'Natural', description: 'Balanced cadence with varied sentence length.' },
  { value: 'conversational', label: 'Conversational', description: 'Warm, relaxed expert tone.' },
  { value: 'direct', label: 'Direct', description: 'Crisp, zero-filler responses.' },
];

@Component({
  selector: 'app-customizations-page',
  imports: [
    ChatHeaderComponent,
    LkBadge,
    LkButton,
    LkCard,
    LkCardHeader,
    LkCardTitle,
    LkCardDescription,
    LkCardContent,
    LkCardFooter,
    LkCollapsible,
    LkCollapsibleTrigger,
    LkCollapsibleContent,
    LkIcon,
    LkInput,
    LkLabel,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Customizations" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex max-w-3xl flex-col gap-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <h1 class="text-2xl font-semibold tracking-tight">Customizations</h1>
            <p class="text-sm text-muted-foreground">
              Configure Buddhi’s persona, humanizer pipeline, and per-engine sampling defaults.
            </p>
          </div>
          <button
            lkButton
            type="button"
            variant="outline"
            size="sm"
            data-testid="reset-all-customizations-btn"
            [disabled]="settings.isSaving()"
            (click)="resetAll()"
          >
            <lk-icon [icon]="RotateCcwIcon" class="size-4" />
            <span>Reset All</span>
          </button>
        </div>

        <div class="sr-only" aria-live="polite">{{ statusAnnouncement() }}</div>

        @if (saveMessage(); as msg) {
          <p
            class="flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-sm text-primary"
            data-testid="customizations-saved-msg"
          >
            <lk-icon [icon]="CheckIcon" class="size-4 shrink-0" />
            <span>{{ msg }}</span>
          </p>
        }
        @if (settings.error(); as err) {
          <p role="alert" class="text-sm text-destructive">{{ err }}</p>
        }

        <form class="flex flex-col gap-6" (submit)="saveAll($event)">
          <!-- Agent Identity -->
          <section aria-labelledby="persona-heading">
            <div lkCard data-testid="persona-card">
              <div lkCardHeader>
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <lk-icon [icon]="UserIcon" class="size-4 text-primary" />
                    <h2 id="persona-heading" lkCardTitle class="text-base">Agent Identity</h2>
                  </div>
                  <span lkBadge variant="secondary">{{ personaDraft().name || 'Buddhi' }}</span>
                </div>
                <p lkCardDescription>
                  Sets how the assistant introduces itself and explains how it runs locally in your browser.
                </p>
              </div>
              <div lkCardContent class="space-y-4">
                <div class="grid gap-4 sm:grid-cols-2">
                  <div class="space-y-1.5">
                    <label lkLabel for="agent-name-input">Agent Name</label>
                    <input
                      id="agent-name-input"
                      lkInput
                      type="text"
                      data-testid="agent-name-input"
                      [value]="personaDraft().name"
                      (input)="updatePersonaField('name', $event)"
                    />
                  </div>
                  <div class="space-y-1.5">
                    <label lkLabel for="agent-role-input">Role</label>
                    <input
                      id="agent-role-input"
                      lkInput
                      type="text"
                      data-testid="agent-role-input"
                      [value]="personaDraft().role"
                      (input)="updatePersonaField('role', $event)"
                    />
                  </div>
                </div>
                <div class="space-y-1.5">
                  <label lkLabel for="agent-bio-input">Bio / Identity Statement</label>
                  <textarea
                    id="agent-bio-input"
                    rows="3"
                    data-testid="agent-bio-input"
                    class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    [value]="personaDraft().identityStatement"
                    (input)="updatePersonaField('identityStatement', $event)"
                  ></textarea>
                </div>
              </div>
            </div>
          </section>

          <!-- Humanizer Pipeline -->
          <section aria-labelledby="humanizer-heading">
            <div lkCard data-testid="humanizer-card">
              <div lkCardHeader>
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <lk-icon [icon]="SparklesIcon" class="size-4 text-primary" />
                    <h2 id="humanizer-heading" lkCardTitle class="text-base">Humanizer Pipeline</h2>
                  </div>
                  <label class="flex min-h-6 cursor-pointer items-center gap-2 text-sm font-medium">
                    <input
                      type="checkbox"
                      class="size-4 accent-primary"
                      data-testid="humanizer-enabled-toggle"
                      [checked]="humanizerDraft().enabled"
                      (change)="toggleHumanizerFlag('enabled', $event)"
                    />
                    <span>Enabled</span>
                  </label>
                </div>
                <p lkCardDescription>
                  Removes robotic RLHF openers, buzzwords, and uniform cadence across local models.
                </p>
              </div>
              <div lkCardContent class="space-y-4">
                <fieldset class="space-y-2">
                  <legend class="text-sm font-medium leading-none">Humanizer Level</legend>
                  <div class="grid gap-2 sm:grid-cols-2">
                    @for (opt of levelOptions; track opt.value) {
                      <label
                        class="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border border-border p-3 text-sm transition-colors hover:bg-accent/50"
                        [class.border-primary]="humanizerDraft().level === opt.value"
                      >
                        <input
                          type="radio"
                          name="humanizerLevel"
                          class="mt-0.5 size-4 accent-primary"
                          [attr.data-testid]="'humanizer-level-' + opt.value"
                          [value]="opt.value"
                          [checked]="humanizerDraft().level === opt.value"
                          (change)="setHumanizerLevel(opt.value)"
                        />
                        <span class="space-y-0.5">
                          <span class="block font-medium">{{ opt.label }}</span>
                          <span class="block text-xs text-muted-foreground">{{ opt.description }}</span>
                        </span>
                      </label>
                    }
                  </div>
                </fieldset>

                <div class="grid gap-3 pt-1 sm:grid-cols-2">
                  <label class="flex min-h-6 cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      class="size-4 accent-primary"
                      data-testid="humanizer-contractions-toggle"
                      [checked]="humanizerDraft().useContractions"
                      (change)="toggleHumanizerFlag('useContractions', $event)"
                    />
                    <span>Use natural contractions</span>
                  </label>
                  <label class="flex min-h-6 cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      class="size-4 accent-primary"
                      data-testid="humanizer-burstiness-toggle"
                      [checked]="humanizerDraft().varySentenceLength"
                      (change)="toggleHumanizerFlag('varySentenceLength', $event)"
                    />
                    <span>Vary sentence length</span>
                  </label>
                  <label class="flex min-h-6 cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      class="size-4 accent-primary"
                      data-testid="humanizer-prose-toggle"
                      [checked]="humanizerDraft().avoidBulletListsForProse"
                      (change)="toggleHumanizerFlag('avoidBulletListsForProse', $event)"
                    />
                    <span>Prefer prose over bullet lists</span>
                  </label>
                  <label class="flex min-h-6 cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      class="size-4 accent-primary"
                      data-testid="humanizer-twopass-toggle"
                      [checked]="humanizerDraft().enableTwoPassPolish"
                      (change)="toggleHumanizerFlag('enableTwoPassPolish', $event)"
                    />
                    <span>Two-Pass Polish (rewrite pass)</span>
                  </label>
                </div>
              </div>
            </div>
          </section>

          <!-- Engine-Specific Overrides (Collapsible) -->
          <section aria-labelledby="engine-overrides-heading">
            <div lkCard data-testid="engine-overrides-card">
              <lk-collapsible [(open)]="advancedOpen">
                <div lkCardHeader>
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      lkCollapsibleTrigger
                      data-testid="advanced-overrides-toggle"
                      class="flex min-h-8 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <lk-icon [icon]="SlidersIcon" class="size-4 text-primary" />
                      <h2 id="engine-overrides-heading" lkCardTitle class="text-base">
                        Engine-Specific Overrides
                      </h2>
                      <lk-icon
                        [icon]="ChevronDownIcon"
                        class="size-4 text-muted-foreground transition-transform"
                        [class.rotate-180]="advancedOpen()"
                      />
                    </button>
                    <button
                      lkButton
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="reset-engine-defaults-btn"
                      [disabled]="settings.isSaving()"
                      (click)="resetEngineDefaults()"
                    >
                      <lk-icon [icon]="RotateCcwIcon" class="size-3.5" />
                      <span>Reset to Engine Defaults</span>
                    </button>
                  </div>
                  <p lkCardDescription>
                    Inspect or override sampling parameters for Chrome Built-in AI and LiteRT-LM Gemma 4 variants.
                  </p>
                </div>

                <lk-collapsible-content>
                  <div lkCardContent class="space-y-6 pt-2">
                    <!-- Chrome Built-in AI -->
                    <div class="space-y-2 rounded-md border border-border p-4">
                      <h3 class="text-sm font-medium">Chrome Built-in AI (Prompt API)</h3>
                      <div class="space-y-1.5">
                        <label lkLabel for="builtin-sampling-select">Sampling Mode</label>
                        <select
                          id="builtin-sampling-select"
                          data-testid="builtin-sampling-select"
                          class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          [value]="overridesDraft().builtInAi.samplingMode"
                          (change)="updateBuiltInSampling($event)"
                        >
                          <option value="most-predictable">most-predictable</option>
                          <option value="default">default</option>
                        </select>
                      </div>
                    </div>

                    <!-- LiteRT-LM Gemma 4 E2B -->
                    <div class="space-y-3 rounded-md border border-border p-4">
                      <div class="flex items-center justify-between gap-2">
                        <h3 class="text-sm font-medium">LiteRT-LM WebGPU — Gemma 4 E2B</h3>
                        <label class="flex min-h-6 cursor-pointer items-center gap-2 text-xs font-medium">
                          <input
                            type="checkbox"
                            class="size-4 accent-primary"
                            data-testid="e2b-thinking-toggle"
                            [checked]="overridesDraft().litertE2b.thinkingEnabled"
                            (change)="updateLiteRtThinking('litertE2b', $event)"
                          />
                          <span>Thinking</span>
                        </label>
                      </div>
                      <div class="grid gap-3 sm:grid-cols-3">
                        <div class="space-y-1">
                          <label lkLabel for="e2b-temp">Temperature</label>
                          <input
                            id="e2b-temp"
                            lkInput
                            type="number"
                            step="0.01"
                            min="0"
                            max="2"
                            data-testid="e2b-temp-input"
                            [value]="overridesDraft().litertE2b.temperature"
                            (input)="updateLiteRtNumber('litertE2b', 'temperature', $event)"
                          />
                        </div>
                        <div class="space-y-1">
                          <label lkLabel for="e2b-topk">Top-K</label>
                          <input
                            id="e2b-topk"
                            lkInput
                            type="number"
                            step="1"
                            min="1"
                            max="200"
                            data-testid="e2b-topk-input"
                            [value]="overridesDraft().litertE2b.topK"
                            (input)="updateLiteRtNumber('litertE2b', 'topK', $event)"
                          />
                        </div>
                        <div class="space-y-1">
                          <label lkLabel for="e2b-topp">Top-P</label>
                          <input
                            id="e2b-topp"
                            lkInput
                            type="number"
                            step="0.01"
                            min="0"
                            max="1"
                            data-testid="e2b-topp-input"
                            [value]="overridesDraft().litertE2b.topP"
                            (input)="updateLiteRtNumber('litertE2b', 'topP', $event)"
                          />
                        </div>
                      </div>
                    </div>

                    <!-- LiteRT-LM Gemma 4 E4B -->
                    <div class="space-y-3 rounded-md border border-border p-4">
                      <div class="flex items-center justify-between gap-2">
                        <h3 class="text-sm font-medium">LiteRT-LM WebGPU — Gemma 4 E4B</h3>
                        <label class="flex min-h-6 cursor-pointer items-center gap-2 text-xs font-medium">
                          <input
                            type="checkbox"
                            class="size-4 accent-primary"
                            data-testid="e4b-thinking-toggle"
                            [checked]="overridesDraft().litertE4b.thinkingEnabled"
                            (change)="updateLiteRtThinking('litertE4b', $event)"
                          />
                          <span>Thinking</span>
                        </label>
                      </div>
                      <div class="grid gap-3 sm:grid-cols-3">
                        <div class="space-y-1">
                          <label lkLabel for="e4b-temp">Temperature</label>
                          <input
                            id="e4b-temp"
                            lkInput
                            type="number"
                            step="0.01"
                            min="0"
                            max="2"
                            data-testid="e4b-temp-input"
                            [value]="overridesDraft().litertE4b.temperature"
                            (input)="updateLiteRtNumber('litertE4b', 'temperature', $event)"
                          />
                        </div>
                        <div class="space-y-1">
                          <label lkLabel for="e4b-topk">Top-K</label>
                          <input
                            id="e4b-topk"
                            lkInput
                            type="number"
                            step="1"
                            min="1"
                            max="200"
                            data-testid="e4b-topk-input"
                            [value]="overridesDraft().litertE4b.topK"
                            (input)="updateLiteRtNumber('litertE4b', 'topK', $event)"
                          />
                        </div>
                        <div class="space-y-1">
                          <label lkLabel for="e4b-topp">Top-P</label>
                          <input
                            id="e4b-topp"
                            lkInput
                            type="number"
                            step="0.01"
                            min="0"
                            max="1"
                            data-testid="e4b-topp-input"
                            [value]="overridesDraft().litertE4b.topP"
                            (input)="updateLiteRtNumber('litertE4b', 'topP', $event)"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </lk-collapsible-content>
              </lk-collapsible>

              <div lkCardFooter class="flex items-center justify-end gap-2 pt-2">
                <button
                  lkButton
                  type="submit"
                  size="sm"
                  data-testid="save-customizations-btn"
                  [disabled]="settings.isSaving()"
                >
                  {{ settings.isSaving() ? 'Saving…' : 'Save Customizations' }}
                </button>
              </div>
            </div>
          </section>
        </form>
      </div>
    </div>
  `,
})
export class CustomizationsPageComponent {
  protected readonly settings = inject(SettingsService);

  protected readonly CheckIcon = LucideCheck;
  protected readonly ChevronDownIcon = LucideChevronDown;
  protected readonly RotateCcwIcon = LucideRotateCcw;
  protected readonly SlidersIcon = LucideSlidersHorizontal;
  protected readonly SparklesIcon = LucideSparkles;
  protected readonly UserIcon = LucideUserRound;

  protected readonly levelOptions = HUMANIZER_LEVEL_OPTIONS;
  protected readonly advancedOpen = signal<boolean>(false);
  protected readonly personaDraft = signal<AgentPersona>(DEFAULT_AGENT_PERSONA);
  protected readonly humanizerDraft = signal<HumanizerConfig>(DEFAULT_HUMANIZER_CONFIG);
  protected readonly overridesDraft = signal<EngineOverridesConfig>(DEFAULT_ENGINE_OVERRIDES);
  protected readonly saveMessage = signal<string | null>(null);
  protected readonly statusAnnouncement = signal<string>('');
  private hydratedFromSettings = false;

  constructor() {
    effect(() => {
      if (this.settings.isLoaded() && !this.hydratedFromSettings) {
        this.hydratedFromSettings = true;
        this.personaDraft.set(this.settings.persona());
        this.humanizerDraft.set(this.settings.humanizer());
        this.overridesDraft.set(this.settings.engineOverrides());
      }
    });
  }

  protected updatePersonaField(field: keyof AgentPersona, event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement).value;
    this.personaDraft.update((prev) => ({ ...prev, [field]: value }));
    this.saveMessage.set(null);
  }

  protected setHumanizerLevel(level: HumanizerLevel): void {
    this.humanizerDraft.update((prev) => ({ ...prev, level }));
    this.saveMessage.set(null);
  }

  protected toggleHumanizerFlag(
    field:
      | 'enabled'
      | 'useContractions'
      | 'varySentenceLength'
      | 'avoidBulletListsForProse'
      | 'enableTwoPassPolish',
    event: Event,
  ): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.humanizerDraft.update((prev) => ({ ...prev, [field]: checked }));
    this.saveMessage.set(null);
  }

  protected updateBuiltInSampling(event: Event): void {
    const samplingMode = (event.target as HTMLSelectElement).value as BuiltInAiSamplingMode;
    this.overridesDraft.update((prev) => ({
      ...prev,
      builtInAi: { ...prev.builtInAi, samplingMode },
    }));
    this.saveMessage.set(null);
  }

  protected updateLiteRtNumber(
    variant: 'litertE2b' | 'litertE4b',
    field: 'temperature' | 'topK' | 'topP',
    event: Event,
  ): void {
    const parsed = Number.parseFloat((event.target as HTMLInputElement).value);
    if (!Number.isFinite(parsed)) return;
    this.overridesDraft.update((prev) => ({
      ...prev,
      [variant]: { ...prev[variant], [field]: parsed },
    }));
    this.saveMessage.set(null);
  }

  protected updateLiteRtThinking(variant: 'litertE2b' | 'litertE4b', event: Event): void {
    const thinkingEnabled = (event.target as HTMLInputElement).checked;
    this.overridesDraft.update((prev) => ({
      ...prev,
      [variant]: { ...prev[variant], thinkingEnabled },
    }));
    this.saveMessage.set(null);
  }

  protected async saveAll(event: Event): Promise<void> {
    event.preventDefault();
    const persona = this.personaDraft();
    const humanizer = this.humanizerDraft();
    const overrides = this.overridesDraft();
    await this.settings.savePersona(persona);
    await this.settings.saveHumanizer(humanizer);
    await this.settings.saveEngineOverrides(overrides);
    this.announce('Customizations saved.');
  }

  protected async resetEngineDefaults(): Promise<void> {
    this.overridesDraft.set(DEFAULT_ENGINE_OVERRIDES);
    await this.settings.resetEngineOverrides();
    this.announce('Engine parameters reset to defaults.');
  }

  protected async resetAll(): Promise<void> {
    await this.settings.resetAllCustomizations();
    this.personaDraft.set(DEFAULT_AGENT_PERSONA);
    this.humanizerDraft.set(DEFAULT_HUMANIZER_CONFIG);
    this.overridesDraft.set(DEFAULT_ENGINE_OVERRIDES);
    this.announce('All customizations reset to defaults.');
  }

  private announce(message: string): void {
    this.saveMessage.set(message);
    this.statusAnnouncement.set(message);
  }
}
