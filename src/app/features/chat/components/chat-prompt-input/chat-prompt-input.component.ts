import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  CheckIcon,
  ChevronDownIcon,
  GlobeIcon,
  LucideAngularModule,
} from 'lucide-angular';
import { LkBadge } from '../../../../components/ui/badge';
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
    LkBadge,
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

        <lk-suggestions>
          @for (item of suggestions(); track item.label) {
            <button
              lkSuggestion
              [suggestion]="item.prompt"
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
                micListening()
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
                [variant]="webSearchEnabled() ? 'default' : 'ghost'"
                [attr.aria-pressed]="webSearchEnabled()"
                (click)="toggleWebSearch.emit()"
              >
                <lucide-icon [img]="GlobeIcon" class="size-3.5" aria-hidden="true" />
                <span>Search</span>
              </button>

              <button lkPromptInputSpeechButton [(listening)]="micListening"></button>

              <lk-model-selector [(open)]="modelSelectorOpen">
                <button
                  lkModelSelectorTrigger
                  variant="ghost"
                  size="sm"
                  class="h-7 gap-1.5 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <lk-model-selector-logo
                    [provider]="selectedModel().provider"
                    class="size-4 text-[9px]"
                  />
                  <span class="max-w-32 truncate">{{ selectedModel().name }}</span>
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
                            @if (selectedModel().id === m.id) {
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
                      routerLink="/models"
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
export class ChatPromptInputComponent {
  private readonly modelManagement = inject(ModelManagementService);
  readonly models = input.required<readonly ChatModelOption[]>();
  readonly selectedModel = input.required<ChatModelOption>();
  readonly webSearchEnabled = input.required<boolean>();
  readonly status = input.required<ChatSubmitStatus>();
  readonly suggestions = input.required<readonly ChatSuggestionItem[]>();

  readonly submitPrompt = output<PromptSubmitMessage>();
  readonly stopStreaming = output<void>();
  readonly selectSuggestion = output<string>();
  readonly selectModel = output<string>();
  readonly toggleWebSearch = output<void>();

  protected readonly CheckIcon = CheckIcon;
  protected readonly ChevronDownIcon = ChevronDownIcon;
  protected readonly GlobeIcon = GlobeIcon;

  protected readonly modelSelectorOpen = signal(false);
  protected readonly micListening = signal(false);
  protected readonly promptError = signal<string | null>(null);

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
    this.promptError.set(null);
    this.submitPrompt.emit(message);
  }

  protected onSuggestionClick(prompt: string): void {
    this.promptError.set(null);
    this.selectSuggestion.emit(prompt);
  }

  protected onPromptError(err: PromptInputError): void {
    this.promptError.set(err.message);
  }
}
