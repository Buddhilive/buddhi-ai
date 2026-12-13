import { Component, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideCheck,
  LucideEye,
  LucideEyeOff,
  LucideKeyRound,
  LucideServer,
  LucideTrash2,
} from '@lucide/angular';
import { LkAlert, LkAlertDescription, LkAlertTitle } from '../../components/ui/alert';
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
import { LkIcon } from '../../components/ui/icon/icon';
import { LkInput } from '../../components/ui/input';
import { LkLabel } from '../../components/ui/label';
import { SettingsService } from '../../services/settings.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

@Component({
  selector: 'app-settings-page',
  imports: [
    RouterLink,
    ChatHeaderComponent,
    LkAlert,
    LkAlertTitle,
    LkAlertDescription,
    LkBadge,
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
    <app-chat-header threadTitle="Settings" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex max-w-3xl flex-col gap-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <h1 class="text-2xl font-semibold tracking-tight">Settings</h1>
            <p class="text-sm text-muted-foreground">
              Manage local credentials and browser-only preferences stored in IndexedDB.
            </p>
          </div>
          <a routerLink="/app/models" lkButton variant="outline" size="sm">
            Back to Models
          </a>
        </div>

        <div class="sr-only" aria-live="polite">{{ statusAnnouncement() }}</div>

        <section aria-labelledby="hf-token-heading">
          <div lkCard data-testid="hf-token-card">
            <div lkCardHeader>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="KeyIcon" class="size-4 text-primary" />
                  <h2 id="hf-token-heading" lkCardTitle class="text-base">
                    Hugging Face Access Token (HF_TOKEN)
                  </h2>
                </div>
                <span
                  lkBadge
                  [variant]="settings.hasHfToken() ? 'default' : 'secondary'"
                  data-testid="hf-token-status-badge"
                >
                  {{ settings.hasHfToken() ? 'Configured' : 'Not configured' }}
                </span>
              </div>
              <p lkCardDescription>
                Required for downloading gated or rate-limited Web LLM models from Hugging Face.
                Saved locally in browser IndexedDB.
              </p>
            </div>

            <div lkCardContent class="space-y-4">
              <lk-alert variant="default" data-testid="hf-token-instructions">
                <lk-icon [icon]="KeyIcon" class="size-4" />
                <div lkAlertTitle>How to get a Hugging Face token</div>
                <div lkAlertDescription class="mt-2 space-y-1.5 text-sm">
                  <ol class="list-decimal space-y-1 pl-5">
                    <li>
                      Sign in to
                      <a
                        href="https://huggingface.co/settings/tokens"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-medium text-primary underline underline-offset-4"
                      >
                        huggingface.co/settings/tokens
                      </a>.
                    </li>
                    <li>
                      Select <strong>Create new token</strong>, choose the <strong>Read</strong> token
                      type, and name it (for example, <code>BuddhiAI</code>).
                    </li>
                    <li>
                      If a <code>litert-community</code> model requires license acceptance, accept it on
                      its Hugging Face model card first.
                    </li>
                    <li>
                      Copy the generated token (starts with <code>hf_</code>) and paste it below.
                    </li>
                  </ol>
                </div>
              </lk-alert>

              <form class="space-y-3" (submit)="onSubmit($event)">
                <div class="space-y-1.5">
                  <label lkLabel for="hf-token-input">HF_TOKEN</label>
                  <div class="flex items-center gap-2">
                    <input
                      id="hf-token-input"
                      lkInput
                      data-testid="hf-token-input"
                      [type]="showToken() ? 'text' : 'password'"
                      [value]="tokenDraft()"
                      placeholder="hf_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                      autocomplete="off"
                      spellcheck="false"
                      (input)="onTokenInput($event)"
                    />
                    <button
                      lkButton
                      type="button"
                      variant="outline"
                      size="sm"
                      class="shrink-0"
                      [attr.aria-label]="showToken() ? 'Hide HF_TOKEN' : 'Show HF_TOKEN'"
                      (click)="showToken.set(!showToken())"
                    >
                      <lk-icon [icon]="showToken() ? EyeOffIcon : EyeIcon" class="size-4" />
                      <span>{{ showToken() ? 'Hide' : 'Show' }}</span>
                    </button>
                  </div>
                </div>

                @if (saveMessage(); as msg) {
                  <p class="flex items-center gap-1.5 text-sm text-primary" data-testid="hf-token-saved-msg">
                    <lk-icon [icon]="CheckIcon" class="size-4" />
                    <span>{{ msg }}</span>
                  </p>
                }
                @if (tokenError(); as err) {
                  <p role="alert" class="text-sm text-destructive">{{ err }}</p>
                }

                <div lkCardFooter class="flex flex-wrap items-center gap-2 px-0 pt-2">
                  <button
                    lkButton
                    type="submit"
                    size="sm"
                    data-testid="save-hf-token-btn"
                    [disabled]="settings.isSaving()"
                  >
                    {{ settings.isSaving() ? 'Saving…' : 'Save Token' }}
                  </button>
                  @if (settings.hasHfToken()) {
                    <button
                      lkButton
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="clear-hf-token-btn"
                      [disabled]="settings.isSaving()"
                      (click)="clearToken()"
                    >
                      <lk-icon [icon]="TrashIcon" class="size-4" />
                      <span>Clear Token</span>
                    </button>
                  }
                </div>
              </form>
            </div>
          </div>
        </section>

        <section aria-labelledby="hf-mirror-heading">
          <div lkCard data-testid="hf-mirror-card">
            <div lkCardHeader>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="ServerIcon" class="size-4 text-primary" />
                  <h2 id="hf-mirror-heading" lkCardTitle class="text-base">
                    Hugging Face Mirror URL
                  </h2>
                </div>
                <span
                  lkBadge
                  [variant]="settings.hasHfMirrorUrl() ? 'default' : 'secondary'"
                  data-testid="hf-mirror-status-badge"
                >
                  {{ settings.hasHfMirrorUrl() ? 'Configured' : 'Default (huggingface.co)' }}
                </span>
              </div>
              <p lkCardDescription>
                Optional base URL for downloading Web LLM models from a local mirror (such as
                Hangar in Docker) instead of huggingface.co.
              </p>
            </div>

            <div lkCardContent class="space-y-4">
              <lk-alert variant="default" data-testid="hf-mirror-instructions">
                <lk-icon [icon]="ServerIcon" class="size-4" />
                <div lkAlertTitle>Using a local mirror (e.g. Hangar)</div>
                <div lkAlertDescription class="mt-2 space-y-1 text-sm">
                  <p>
                    Point to an <code>https://</code> mirror or a local loopback server such as
                    <code>http://127.0.0.1:8080</code> or <code>http://localhost:8080</code>.
                  </p>
                  <p>
                    The mirror must serve standard Hugging Face
                    <code>/&lt;repo&gt;/resolve/main/&lt;file&gt;</code> paths and allow browser
                    CORS requests (<code>Access-Control-Allow-Origin</code>).
                  </p>
                </div>
              </lk-alert>

              <form class="space-y-3" data-testid="hf-mirror-form" (submit)="onMirrorSubmit($event)">
                <div class="space-y-1.5">
                  <label lkLabel for="hf-mirror-input">Mirror Base URL</label>
                  <input
                    id="hf-mirror-input"
                    lkInput
                    data-testid="hf-mirror-input"
                    type="url"
                    [value]="mirrorDraft()"
                    placeholder="http://127.0.0.1:8080"
                    autocomplete="off"
                    spellcheck="false"
                    aria-describedby="hf-mirror-help"
                    [attr.aria-invalid]="mirrorError() ? 'true' : null"
                    [attr.aria-errormessage]="mirrorError() ? 'hf-mirror-error' : null"
                    (input)="onMirrorInput($event)"
                  />
                  <p id="hf-mirror-help" class="text-xs text-muted-foreground">
                    Leave blank to download directly from https://huggingface.co.
                  </p>
                </div>

                @if (mirrorSaveMessage(); as msg) {
                  <p class="flex items-center gap-1.5 text-sm text-primary" data-testid="hf-mirror-saved-msg">
                    <lk-icon [icon]="CheckIcon" class="size-4" />
                    <span>{{ msg }}</span>
                  </p>
                }
                @if (mirrorError(); as err) {
                  <p id="hf-mirror-error" role="alert" class="text-sm text-destructive" data-testid="hf-mirror-error-msg">
                    {{ err }}
                  </p>
                }

                <div lkCardFooter class="flex flex-wrap items-center gap-2 px-0 pt-2">
                  <button
                    lkButton
                    type="submit"
                    size="sm"
                    data-testid="save-hf-mirror-btn"
                    [disabled]="settings.isSaving()"
                  >
                    {{ settings.isSaving() ? 'Saving…' : 'Save Mirror URL' }}
                  </button>
                  @if (settings.hasHfMirrorUrl()) {
                    <button
                      lkButton
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="clear-hf-mirror-btn"
                      [disabled]="settings.isSaving()"
                      (click)="clearMirrorUrl()"
                    >
                      <lk-icon [icon]="TrashIcon" class="size-4" />
                      <span>Reset to Default</span>
                    </button>
                  }
                </div>
              </form>
            </div>
          </div>
        </section>
      </div>
    </div>
  `,
})
export class SettingsPageComponent {
  protected readonly settings = inject(SettingsService);

  protected readonly KeyIcon = LucideKeyRound;
  protected readonly ServerIcon = LucideServer;
  protected readonly EyeIcon = LucideEye;
  protected readonly EyeOffIcon = LucideEyeOff;
  protected readonly CheckIcon = LucideCheck;
  protected readonly TrashIcon = LucideTrash2;

  protected readonly tokenDraft = signal<string>('');
  protected readonly showToken = signal<boolean>(false);
  protected readonly saveMessage = signal<string | null>(null);
  protected readonly tokenError = signal<string | null>(null);
  protected readonly mirrorDraft = signal<string>('');
  protected readonly mirrorSaveMessage = signal<string | null>(null);
  protected readonly mirrorError = signal<string | null>(null);
  protected readonly statusAnnouncement = signal<string>('');

  constructor() {
    effect(() => {
      if (this.settings.isLoaded()) {
        this.tokenDraft.set(this.settings.hfToken());
        this.mirrorDraft.set(this.settings.hfMirrorUrl());
      }
    });
  }

  protected onTokenInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.tokenDraft.set(target.value);
    this.saveMessage.set(null);
    this.tokenError.set(null);
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.tokenError.set(null);
    try {
      await this.settings.saveHfToken(this.tokenDraft());
      const msg = this.settings.hasHfToken()
        ? 'HF_TOKEN saved to IndexedDB.'
        : 'HF_TOKEN cleared from IndexedDB.';
      this.saveMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      this.tokenError.set(err instanceof Error ? err.message : 'Failed to save HF_TOKEN.');
    }
  }

  protected async clearToken(): Promise<void> {
    this.tokenDraft.set('');
    this.tokenError.set(null);
    try {
      await this.settings.clearHfToken();
      const msg = 'HF_TOKEN cleared from IndexedDB.';
      this.saveMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      this.tokenError.set(err instanceof Error ? err.message : 'Failed to clear HF_TOKEN.');
    }
  }

  protected onMirrorInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.mirrorDraft.set(target.value);
    this.mirrorSaveMessage.set(null);
    this.mirrorError.set(null);
  }

  protected async onMirrorSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.mirrorError.set(null);
    this.mirrorSaveMessage.set(null);
    try {
      await this.settings.saveHfMirrorUrl(this.mirrorDraft());
      this.mirrorDraft.set(this.settings.hfMirrorUrl());
      const msg = this.settings.hasHfMirrorUrl()
        ? 'Hugging Face mirror URL saved to IndexedDB.'
        : 'Hugging Face mirror URL reset to default (huggingface.co).';
      this.mirrorSaveMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to save Hugging Face mirror URL.';
      this.mirrorError.set(msg);
      this.statusAnnouncement.set(msg);
    }
  }

  protected async clearMirrorUrl(): Promise<void> {
    this.mirrorDraft.set('');
    this.mirrorError.set(null);
    this.mirrorSaveMessage.set(null);
    try {
      await this.settings.clearHfMirrorUrl();
      const msg = 'Hugging Face mirror URL reset to default (huggingface.co).';
      this.mirrorSaveMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to reset Hugging Face mirror URL.';
      this.mirrorError.set(msg);
      this.statusAnnouncement.set(msg);
    }
  }
}
