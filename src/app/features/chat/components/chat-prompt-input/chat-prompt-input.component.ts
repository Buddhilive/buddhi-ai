import { Component, computed, effect, inject, input, OnInit, output, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideAlertTriangle,
  LucideBookOpen,
  LucideBrain,
  LucideCheck,
  LucideChevronDown,
  LucideSearch,
} from '@lucide/angular';
import { LkAlert, LkAlertDescription, LkAlertTitle } from '../../../../components/ui/alert';
import { LkBadge } from '../../../../components/ui/badge';
import { LkButton } from '../../../../components/ui/button';
import {
  LkContext,
  LkContextCacheUsage,
  LkContextContent,
  LkContextContentBody,
  LkContextContentHeader,
  LkContextInputUsage,
  LkContextOutputUsage,
  LkContextTrigger,
  type LanguageModelUsage,
} from '../../../../components/ui/context';
import { ModelManagementService } from '../../../../services/model-management.service';
import { VoiceInputService } from '../../../../services/voice-input.service';
import { LkSpinner } from '../../../../components/ui/spinner';
import {
  LkTooltip,
  LkTooltipContent,
  LkTooltipTrigger,
} from '../../../../components/ui/tooltip';
import {
  LkModelSelector,
  LkModelSelectorContent,
  LkModelSelectorEmpty,
  LkModelSelectorGroup,
  LkModelSelectorInput,
  LkModelSelectorItem,
  LkModelSelectorList,
  LkModelSelectorLogo,
  LkModelSelectorName,
  LkModelSelectorShortcut,
  LkModelSelectorTrigger,
} from '../../../../components/ui/model-selector';
import {
  LkPromptInput,
  LkPromptInputActionAddAttachments,
  LkPromptInputActionMenu,
  LkPromptInputActionMenuContent,
  LkPromptInputActionMenuTrigger,
  LkPromptInputAttachments,
  LkPromptInputBody,
  LkPromptInputButton,
  LkPromptInputFooter,
  LkPromptInputHeader,
  LkPromptInputSpeechButton,
  LkPromptInputSubmit,
  LkPromptInputTextarea,
  LkPromptInputTools,
  type ChatSubmitStatus,
  type PromptInputError,
  type PromptSubmitMessage,
} from '../../../../components/ui/prompt-input';
import type { ChatModelOption, ChatSuggestionItem } from '../../chat.models';

@Component({
  selector: 'app-chat-prompt-input',
  imports: [
    RouterLink,
    LucideAlertTriangle,
    LucideBookOpen,
    LucideBrain,
    LucideCheck,
    LucideChevronDown,
    LucideSearch,
    LkAlert,
    LkAlertTitle,
    LkAlertDescription,
    LkBadge,
    LkButton,
    LkContext,
    LkContextCacheUsage,
    LkContextContent,
    LkContextContentBody,
    LkContextContentHeader,
    LkContextInputUsage,
    LkContextOutputUsage,
    LkContextTrigger,
    LkModelSelector,
    LkModelSelectorContent,
    LkModelSelectorEmpty,
    LkModelSelectorGroup,
    LkModelSelectorInput,
    LkModelSelectorItem,
    LkModelSelectorList,
    LkModelSelectorLogo,
    LkModelSelectorName,
    LkModelSelectorShortcut,
    LkModelSelectorTrigger,
    LkPromptInput,
    LkPromptInputActionAddAttachments,
    LkPromptInputActionMenu,
    LkPromptInputActionMenuContent,
    LkPromptInputActionMenuTrigger,
    LkPromptInputAttachments,
    LkPromptInputBody,
    LkPromptInputButton,
    LkPromptInputFooter,
    LkPromptInputHeader,
    LkPromptInputSpeechButton,
    LkPromptInputSubmit,
    LkPromptInputTextarea,
    LkPromptInputTools,
    LkSpinner,
    LkTooltip,
    LkTooltipContent,
    LkTooltipTrigger,
  ],
  template: `
    <footer class="shrink-0 border-t border-border/60 bg-background/90 px-4 pt-2.5 pb-4 backdrop-blur-xs">
      <div class="mx-auto flex w-full max-w-3xl flex-col gap-2.5">
        @if (!hasActiveModels()) {
          <lk-alert variant="default" role="alert" data-testid="no-active-models-alert">
            <svg lucideAlertTriangle class="size-4" aria-hidden="true" />
            <div lkAlertTitle>No active AI models</div>
            <div lkAlertDescription class="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                Set up at least one Built-In or Web LLM model before starting a conversation.
              </span>
              <a
                routerLink="/app/models"
                lkButton
                variant="outline"
                size="sm"
                class="h-7 text-xs"
                data-testid="setup-models-link"
              >
                Set up models
              </a>
            </div>
          </lk-alert>
        }

        @if (isSwitching()) {
          <div
            role="status"
            data-testid="engine-switching-status"
            class="flex items-center gap-2 rounded-lg border border-border bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground"
          >
            <lk-spinner class="size-3.5 text-primary" aria-hidden="true" />
            <span>{{ switchingMessage() ?? 'Switching model engine…' }}</span>
          </div>
        }

        @if (isCompacting()) {
          <div
            role="status"
            data-testid="chat-compacting-status"
            class="flex items-center gap-2 rounded-lg border border-border bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground"
          >
            <lk-spinner class="size-3.5 text-primary" aria-hidden="true" />
            <span>{{ compactionMessage() ?? 'Compacting conversation history…' }}</span>
          </div>
        }

        @if (promptError(); as errMessage) {
          <div
            role="alert"
            data-testid="prompt-input-error"
            class="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-red-800 dark:border-destructive/40 dark:bg-destructive/20 dark:text-red-200"
          >
            <svg lucideAlertTriangle class="size-3.5 shrink-0" aria-hidden="true" />
            <span class="min-w-0 flex-1">{{ errMessage }}</span>
          </div>
        }

        <lk-prompt-input
          #promptInputRef
          [accept]="acceptedFileTypes()"
          [maxFiles]="5"
          [maxFileSize]="10 * 1024 * 1024"
          [status]="status()"
          [disabled]="isInputLocked()"
          [attr.aria-busy]="isSwitching() || isCompacting()"
          [class]="isInputLocked() ? 'opacity-60' : ''"
          (promptSubmit)="onPromptSubmit($event)"
          (promptStop)="stopStreaming.emit()"
          (promptError)="onPromptError($event)"
        >
          <lk-prompt-input-header>
            <lk-prompt-input-attachments />
          </lk-prompt-input-header>

          <lk-prompt-input-body>
            <textarea
              lkPromptInputTextarea
              [placeholder]="
                isCompacting()
                  ? (compactionMessage() ?? 'Compacting conversation history…')
                  : isSwitching()
                    ? (switchingMessage() ?? 'Switching model engine…')
                    : !hasActiveModels()
                      ? 'Set up at least one model in Models to enable chat...'
                      : micListening()
                        ? voiceInput.interimTranscript()
                          ? 'Listening: ' + voiceInput.interimTranscript()
                          : 'Listening for voice input... (click microphone to stop)'
                        : isResearchMode()
                          ? 'Paste a research abstract, question, or topic for literature review...'
                          : 'Ask anything, drop files, or press Enter to send...'
              "
            ></textarea>
          </lk-prompt-input-body>

          <lk-prompt-input-footer>
            <lk-prompt-input-tools>
              <lk-prompt-input-action-menu>
                <button
                  [lkPromptInputActionMenuTrigger]="plusMenuTpl"
                  [disabled]="isInputLocked()"
                  aria-label="Attach photos or files"
                ></button>
                <ng-template #plusMenuTpl>
                  <lk-prompt-input-action-menu-content>
                    <button lkPromptInputActionAddAttachments label="Add photos or files"></button>
                  </lk-prompt-input-action-menu-content>
                </ng-template>
              </lk-prompt-input-action-menu>

              <lk-tooltip>
                <span
                  lkTooltipTrigger
                  class="inline-flex"
                  [attr.tabindex]="isResearchMode() ? 0 : null"
                >
                  <button
                    lkPromptInputButton
                    size="icon-sm"
                    data-testid="reasoning-toggle-button"
                    [disabled]="isInputLocked() || isResearchMode()"
                    [pressed]="isResearchMode() ? modelSupportsReasoning() : reasoningEnabled()"
                    [attr.aria-label]="reasoningTooltipText()"
                    (click)="toggleReasoning.emit()"
                  >
                    <svg lucideBrain class="size-3.5" aria-hidden="true" />
                  </button>
                </span>
                <lk-tooltip-content>
                  {{ reasoningTooltipText() }}
                </lk-tooltip-content>
              </lk-tooltip>

              <lk-tooltip>
                <span
                  lkTooltipTrigger
                  class="inline-flex"
                  [attr.tabindex]="isResearchMode() || !hasActiveEmbeddingModel() || !hasKnowledgeDocs() ? 0 : null"
                >
                  <button
                    lkPromptInputButton
                    size="icon-sm"
                    data-testid="rag-toggle-button"
                    [disabled]="isInputLocked() || isResearchMode() || !hasActiveEmbeddingModel() || !hasKnowledgeDocs()"
                    [pressed]="
                      (isResearchMode() || ragEnabled()) && hasActiveEmbeddingModel() && hasKnowledgeDocs()
                    "
                    [attr.aria-label]="ragTooltipText()"
                    (click)="toggleRag.emit()"
                  >
                    <svg lucideBookOpen class="size-3.5" aria-hidden="true" />
                  </button>
                </span>
                <lk-tooltip-content>
                  {{ ragTooltipText() }}
                </lk-tooltip-content>
              </lk-tooltip>

              <lk-tooltip>
                <span
                  lkTooltipTrigger
                  class="inline-flex"
                  [attr.tabindex]="isResearchMode() ? 0 : null"
                >
                  <button
                    lkPromptInputButton
                    size="icon-sm"
                    data-testid="search-toggle-button"
                    [disabled]="isInputLocked() || isResearchMode()"
                    [pressed]="isResearchMode() || searchEnabled()"
                    [attr.aria-label]="searchTooltipText()"
                    (click)="toggleSearch.emit()"
                  >
                    <svg lucideSearch class="size-3.5" aria-hidden="true" />
                  </button>
                </span>
                <lk-tooltip-content>
                  {{ searchTooltipText() }}
                </lk-tooltip-content>
              </lk-tooltip>

              <lk-model-selector [(open)]="modelSelectorOpen">
                <button
                  lkModelSelectorTrigger
                  variant="ghost"
                  size="sm"
                  [disabled]="isInputLocked()"
                  class="h-7 gap-1.5 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <lk-model-selector-logo
                    [provider]="selectedModel()?.provider ?? 'google'"
                    class="size-4 text-[9px]"
                  />
                  <span class="max-w-32 truncate">
                    {{ selectedModel()?.name ?? 'No active model' }}
                  </span>
                  <svg
                    lucideChevronDown
                    class="size-3 opacity-60"
                    aria-hidden="true"
                  />
                </button>

                <lk-model-selector-content title="Select AI Model">
                  <lk-model-selector-input placeholder="Search models..." />
                  <lk-model-selector-list>
                    <lk-model-selector-empty />
                    @for (group of groupedModels(); track group.name) {
                      <lk-model-selector-group [heading]="group.name">
                        @for (m of group.items; track m.id) {
                          <lk-model-selector-item
                            [value]="m.id"
                            [keywords]="[m.name, m.provider, m.summary]"
                            (select)="selectModel.emit($event)"
                          >
                            <lk-model-selector-logo [provider]="m.provider" />
                            <div class="flex min-w-0 flex-1 flex-col">
                              <lk-model-selector-name>{{ m.name }}</lk-model-selector-name>
                              <span class="truncate text-xs text-muted-foreground">
                                {{ m.summary }}
                              </span>
                            </div>
                            @if (m.shortcut) {
                              <lk-model-selector-shortcut>{{ m.shortcut }}</lk-model-selector-shortcut>
                            }
                            @if (selectedModel()?.id === m.id) {
                              <svg
                                lucideCheck
                                class="size-3.5 text-primary"
                                aria-hidden="true"
                              />
                            }
                          </lk-model-selector-item>
                        }
                      </lk-model-selector-group>
                    }
                  </lk-model-selector-list>
                  <div class="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs">
                    <div class="flex items-center gap-1.5">
                      <span class="text-muted-foreground">On-device AI:</span>
                      <span
                        lkBadge
                        [variant]="localPromptStatus() === 'available' ? 'default' : 'secondary'"
                        data-testid="chat-local-ai-status"
                      >
                        {{ localPromptStatusLabel() }}
                      </span>
                    </div>
                    <a
                      routerLink="/app/models"
                      class="font-medium text-primary hover:underline"
                      data-testid="manage-models-link"
                      (click)="modelSelectorOpen.set(false)"
                    >
                      Manage Models
                    </a>
                  </div>
                </lk-model-selector-content>
              </lk-model-selector>
            </lk-prompt-input-tools>

            <div class="flex items-center gap-1.5" data-testid="prompt-submit-actions">
              <lk-context
                data-testid="chat-context-usage"
                [usedTokens]="contextUsedTokens()"
                [maxTokens]="contextMaxTokens()"
                [usage]="contextUsage()"
                [modelId]="selectedModel()?.name"
              >
                <button lkContextTrigger></button>
                <lk-context-content>
                  <lk-context-content-header />
                  <lk-context-content-body>
                    <lk-context-input-usage />
                    <lk-context-output-usage />
                    <lk-context-cache-usage />
                  </lk-context-content-body>
                </lk-context-content>
              </lk-context>
              <button
                lkPromptInputSpeechButton
                [disabled]="isInputLocked()"
                [(listening)]="micListening"
              ></button>
              <button lkPromptInputSubmit></button>
            </div>
          </lk-prompt-input-footer>
        </lk-prompt-input>
      </div>
    </footer>
  `,
})
export class ChatPromptInputComponent implements OnInit {
  private readonly modelManagement = inject(ModelManagementService);
  protected readonly voiceInput = inject(VoiceInputService);
  private readonly promptInputRef = viewChild<LkPromptInput>('promptInputRef');

  readonly models = input.required<readonly ChatModelOption[]>();
  readonly selectedModel = input.required<ChatModelOption | null>();
  readonly activeThreadKey = input<string | null>(null);
  readonly isResearchMode = input<boolean>(false);
  readonly modelSupportsReasoning = input<boolean>(true);
  readonly reasoningEnabled = input<boolean>(true);
  readonly ragEnabled = input<boolean>(true);
  readonly searchEnabled = input<boolean>(true);
  readonly hasKnowledgeDocs = input<boolean>(false);
  readonly status = input.required<ChatSubmitStatus>();
  readonly isSwitching = input<boolean>(false);
  readonly switchingMessage = input<string | null>(null);
  readonly isCompacting = input<boolean>(false);
  readonly compactionMessage = input<string | null>(null);
  readonly contextUsedTokens = input<number>(0);
  readonly contextMaxTokens = input<number>(8000);
  readonly contextUsage = input<LanguageModelUsage | undefined>(undefined);
  readonly suggestions = input<readonly ChatSuggestionItem[]>([]);

  readonly submitPrompt = output<PromptSubmitMessage>();
  readonly stopStreaming = output<void>();
  readonly selectSuggestion = output<string>();
  readonly selectModel = output<string>();
  readonly toggleReasoning = output<void>();
  readonly toggleRag = output<void>();
  readonly toggleSearch = output<void>();


  protected readonly modelSelectorOpen = signal(false);
  protected readonly micListening = signal(false);
  protected readonly promptError = signal<string | null>(null);

  protected readonly hasActiveModels = computed(() => this.models().length > 0);
  protected readonly acceptedFileTypes = computed(() => {
    const caps = this.selectedModel()?.modalityCapabilities;
    if (!caps) {
      return 'image/png,image/jpeg,image/webp,image/gif,audio/wav,audio/mpeg,audio/mp3,audio/ogg,audio/webm';
    }
    const mimes = [
      ...(caps.modalities.includes('image') ? caps.acceptedImageMimeTypes : []),
      ...(caps.modalities.includes('audio') ? caps.acceptedAudioMimeTypes : []),
    ];
    return mimes.join(',');
  });

  private lastThreadKey: string | null | undefined = undefined;

  constructor() {
    effect(() => {
      const model = this.selectedModel();
      const accept = this.acceptedFileTypes();
      const promptInput = this.promptInputRef();
      if (!promptInput) return;
      const label = model?.name ?? 'Selected model';
      promptInput.controller.revalidateAgainstAccept(
        accept,
        `Not supported by ${label}`,
      );
    });

    effect(() => {
      const key = this.activeThreadKey();
      const promptInput = this.promptInputRef();
      if (this.lastThreadKey !== undefined && key !== this.lastThreadKey) {
        promptInput?.controller.clearFiles();
        this.promptError.set(null);
      }
      this.lastThreadKey = key;
    });
  }
  protected readonly hasActiveEmbeddingModel = computed(() =>
    this.modelManagement
      .models()
      .some((m) => m.capabilities.includes('Embeddings') && m.status === 'available'),
  );
  protected readonly reasoningTooltipText = computed(() => {
    if (this.isResearchMode()) {
      return this.modelSupportsReasoning()
        ? 'Reasoning: Locked On in Research mode'
        : 'Reasoning: Unavailable on this model';
    }
    return this.reasoningEnabled() ? 'Reasoning: On' : 'Reasoning: Off';
  });
  protected readonly searchTooltipText = computed(() => {
    if (this.isResearchMode()) {
      return 'Research Search (OpenAlex): Locked On in Research mode';
    }
    return this.searchEnabled()
      ? 'Research Search (OpenAlex): On'
      : 'Research Search (OpenAlex): Off';
  });
  protected readonly ragTooltipText = computed(() => {
    if (!this.hasActiveEmbeddingModel()) {
      return 'Download EmbeddingGemma 2 in Models to enable Knowledge Base';
    }
    if (!this.hasKnowledgeDocs()) {
      return 'Upload documents in Knowledge Base first';
    }
    if (this.isResearchMode()) {
      return 'Knowledge Base: Locked On in Research mode';
    }
    return this.ragEnabled() ? 'Knowledge Base: On' : 'Knowledge Base: Off';
  });
  protected readonly isInputLocked = computed(
    () => !this.hasActiveModels() || this.isSwitching() || this.isCompacting(),
  );

  ngOnInit(): void {
    if (!this.modelManagement.systemProfile().isBrowser) {
      void this.modelManagement.refreshStatus();
    }
  }

  protected readonly localPromptStatus = computed(
    () =>
      this.modelManagement.models().find((m) => m.id === 'gemini-nano-prompt')?.status ??
      'unavailable',
  );

  protected readonly localPromptStatusLabel = computed(() => {
    switch (this.localPromptStatus()) {
      case 'available':
        return 'Ready';
      case 'downloadable':
        return 'Downloadable';
      case 'downloading':
        return 'Downloading';
      default:
        return 'Setup required';
    }
  });

  protected readonly groupedModels = computed(() => {
    const groups = new Map<string, ChatModelOption[]>();
    for (const model of this.models()) {
      const list = groups.get(model.group) ?? [];
      list.push(model);
      groups.set(model.group, list);
    }
    return Array.from(groups.entries()).map(([name, items]) => ({ name, items }));
  });

  protected onPromptSubmit(message: PromptSubmitMessage): void {
    if (this.isInputLocked()) return;
    if (this.voiceInput.isListening()) {
      this.voiceInput.stop();
    }
    this.promptError.set(null);
    this.submitPrompt.emit(message);
  }

  protected onSuggestionClick(prompt: string): void {
    if (this.isInputLocked()) return;
    this.promptError.set(null);
    this.selectSuggestion.emit(prompt);
  }

  protected onPromptError(err: PromptInputError): void {
    this.promptError.set(err.message);
  }
}
