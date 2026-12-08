import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  GlobeIcon,
  LucideAngularModule,
} from 'lucide-angular';
import { LkAlert, LkAlertDescription, LkAlertTitle } from '../../../../components/ui/alert';
import { LkBadge } from '../../../../components/ui/badge';
import { LkButton } from '../../../../components/ui/button';
import { ModelManagementService } from '../../../../services/model-management.service';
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
import { LkSuggestion, LkSuggestions } from '../../../../components/ui/suggestion';
import type { ChatModelOption, ChatSuggestionItem } from '../../chat.models';

@Component({
  selector: 'app-chat-prompt-input',
  imports: [
    RouterLink,
    LucideAngularModule,
    LkAlert,
    LkAlertTitle,
    LkAlertDescription,
    LkBadge,
    LkButton,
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
    LkSuggestion,
    LkSuggestions,
  ],
  template: `
    <footer class="shrink-0 border-t border-border/60 bg-background/90 px-4 pt-2.5 pb-4 backdrop-blur-xs">
      <div class="mx-auto flex w-full max-w-3xl flex-col gap-2.5">
        @if (promptError()) {
          <p role="alert" class="text-xs text-destructive">{{ promptError() }}</p>
        }

        @if (!hasActiveModels()) {
          <lk-alert variant="default" role="alert" data-testid="no-active-models-alert">
            <lucide-icon [img]="AlertTriangleIcon" class="size-4" aria-hidden="true" />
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
            aria-live="polite"
            data-testid="engine-switching-status"
            class="flex items-center gap-2 rounded-lg border border-border bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground"
          >
            <span class="size-2 animate-pulse rounded-full bg-primary" aria-hidden="true"></span>
            <span>{{ switchingMessage() ?? 'Switching model engine…' }}</span>
          </div>
        }

        <lk-suggestions>
          @for (item of suggestions(); track item.label) {
            <button
              lkSuggestion
              [suggestion]="item.prompt"
              [disabled]="isInputLocked()"
              class="h-7 px-3 text-xs whitespace-nowrap"
              (suggestionClick)="onSuggestionClick($event)"
            >
              {{ item.label }}
            </button>
          }
        </lk-suggestions>

        <lk-prompt-input
          [maxFiles]="5"
          [maxFileSize]="10 * 1024 * 1024"
          [status]="status()"
          [disabled]="isInputLocked()"
          [attr.aria-busy]="isSwitching()"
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
                isSwitching()
                  ? (switchingMessage() ?? 'Switching model engine…')
                  : !hasActiveModels()
                    ? 'Set up at least one model in Models to enable chat...'
                    : micListening()
                      ? 'Listening for voice input... (click microphone to stop)'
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

              <button
                lkPromptInputButton
                size="sm"
                [disabled]="isInputLocked()"
                [variant]="webSearchEnabled() ? 'default' : 'ghost'"
                [attr.aria-pressed]="webSearchEnabled()"
                (click)="toggleWebSearch.emit()"
              >
                <lucide-icon [img]="GlobeIcon" class="size-3.5" aria-hidden="true" />
                <span>Search</span>
              </button>

              <button
                lkPromptInputSpeechButton
                [disabled]="isInputLocked()"
                [(listening)]="micListening"
              ></button>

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
                  <lucide-icon
                    [img]="ChevronDownIcon"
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
                              <lucide-icon
                                [img]="CheckIcon"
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

            <button lkPromptInputSubmit></button>
          </lk-prompt-input-footer>
        </lk-prompt-input>
      </div>
    </footer>
  `,
})
export class ChatPromptInputComponent implements OnInit {
  private readonly modelManagement = inject(ModelManagementService);
  readonly models = input.required<readonly ChatModelOption[]>();
  readonly selectedModel = input.required<ChatModelOption | null>();
  readonly webSearchEnabled = input.required<boolean>();
  readonly status = input.required<ChatSubmitStatus>();
  readonly isSwitching = input<boolean>(false);
  readonly switchingMessage = input<string | null>(null);
  readonly suggestions = input.required<readonly ChatSuggestionItem[]>();

  readonly submitPrompt = output<PromptSubmitMessage>();
  readonly stopStreaming = output<void>();
  readonly selectSuggestion = output<string>();
  readonly selectModel = output<string>();
  readonly toggleWebSearch = output<void>();

  protected readonly AlertTriangleIcon = AlertTriangleIcon;
  protected readonly CheckIcon = CheckIcon;
  protected readonly ChevronDownIcon = ChevronDownIcon;
  protected readonly GlobeIcon = GlobeIcon;

  protected readonly modelSelectorOpen = signal(false);
  protected readonly micListening = signal(false);
  protected readonly promptError = signal<string | null>(null);

  protected readonly hasActiveModels = computed(() => this.models().length > 0);
  protected readonly isInputLocked = computed(() => !this.hasActiveModels() || this.isSwitching());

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
