import { Component, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideCheck,
  LucideEye,
  LucideEyeOff,
  LucideFlaskConical,
  LucideKeyRound,
  LucideSearch,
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
import {
  DEFAULT_KB_SIMILARITY_THRESHOLD,
  DEFAULT_SANDBOX_BRIDGE_URL,
  SettingsService,
} from '../../services/settings.service';
import { OpenAlexSearchService } from '../../services/search/openalex-search.service';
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

        <section aria-labelledby="openalex-key-heading">
          <div lkCard data-testid="openalex-key-card">
            <div lkCardHeader>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="SearchIcon" class="size-4 text-primary" />
                  <h2 id="openalex-key-heading" lkCardTitle class="text-base">
                    OpenAlex Research Search
                  </h2>
                </div>
                <span
                  lkBadge
                  [variant]="settings.hasOpenAlexApiKey() ? 'default' : 'secondary'"
                  data-testid="openalex-key-status-badge"
                >
                  {{ settings.hasOpenAlexApiKey() ? 'Key configured' : 'Using free no-key access' }}
                </span>
              </div>
              <p lkCardDescription>
                Chat search works without an API key by default. Optionally add a free OpenAlex API
                key for higher daily rate limits, stored locally in browser IndexedDB and excluded
                from backups.
              </p>
            </div>

            <div lkCardContent class="space-y-4">
              <lk-alert variant="default" data-testid="openalex-key-instructions">
                <lk-icon [icon]="SearchIcon" class="size-4" />
                <div lkAlertTitle>Optional API key</div>
                <div lkAlertDescription class="mt-1.5 text-sm">
                  Create a free account at
                  <a
                    href="https://openalex.org/settings/api"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="font-medium text-primary underline underline-offset-4"
                  >
                    openalex.org/settings/api
                  </a>
                  to get an API key if you hit rate limits (HTTP 429).
                </div>
              </lk-alert>

              <form class="space-y-3" (submit)="onOpenAlexSubmit($event)">
                <div class="space-y-1.5">
                  <label lkLabel for="openalex-key-input">OpenAlex API Key</label>
                  <div class="flex items-center gap-2">
                    <input
                      id="openalex-key-input"
                      lkInput
                      data-testid="openalex-key-input"
                      [type]="showOpenAlexKey() ? 'text' : 'password'"
                      [value]="openAlexKeyDraft()"
                      placeholder="Optional API key"
                      autocomplete="off"
                      spellcheck="false"
                      (input)="onOpenAlexKeyInput($event)"
                    />
                    <button
                      lkButton
                      type="button"
                      variant="outline"
                      size="sm"
                      class="shrink-0"
                      [attr.aria-label]="
                        showOpenAlexKey() ? 'Hide OpenAlex API key' : 'Show OpenAlex API key'
                      "
                      (click)="showOpenAlexKey.set(!showOpenAlexKey())"
                    >
                      <lk-icon [icon]="showOpenAlexKey() ? EyeOffIcon : EyeIcon" class="size-4" />
                      <span>{{ showOpenAlexKey() ? 'Hide' : 'Show' }}</span>
                    </button>
                  </div>
                </div>

                @if (openAlexSaveMessage(); as msg) {
                  <p
                    class="flex items-center gap-1.5 text-sm text-primary"
                    data-testid="openalex-key-saved-msg"
                  >
                    <lk-icon [icon]="CheckIcon" class="size-4" />
                    <span>{{ msg }}</span>
                  </p>
                }
                @if (openAlexTestResult(); as testMsg) {
                  <p
                    role="status"
                    class="text-sm"
                    [class.text-primary]="openAlexTestOk()"
                    [class.text-destructive]="!openAlexTestOk()"
                    data-testid="openalex-key-test-msg"
                  >
                    {{ testMsg }}
                  </p>
                }
                @if (openAlexError(); as err) {
                  <p role="alert" class="text-sm text-destructive">{{ err }}</p>
                }

                <div lkCardFooter class="flex flex-wrap items-center gap-2 px-0 pt-2">
                  <button
                    lkButton
                    type="submit"
                    size="sm"
                    data-testid="save-openalex-key-btn"
                    [disabled]="settings.isSaving()"
                  >
                    {{ settings.isSaving() ? 'Saving…' : 'Save API Key' }}
                  </button>
                  <button
                    lkButton
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="test-openalex-key-btn"
                    [disabled]="openAlexTesting() || !openAlexKeyDraft().trim()"
                    (click)="testOpenAlexKey()"
                  >
                    {{ openAlexTesting() ? 'Testing…' : 'Test key' }}
                  </button>
                  @if (settings.hasOpenAlexApiKey()) {
                    <button
                      lkButton
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="clear-openalex-key-btn"
                      [disabled]="settings.isSaving()"
                      (click)="clearOpenAlexKey()"
                    >
                      <lk-icon [icon]="TrashIcon" class="size-4" />
                      <span>Clear Key</span>
                    </button>
                  }
                </div>
              </form>

              <form
                class="space-y-3 border-t border-border/60 pt-4"
                (submit)="onKbThresholdSubmit($event)"
              >
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <label lkLabel for="kb-threshold-input">
                      Knowledge Base similarity threshold
                    </label>
                    <span class="font-mono text-xs text-muted-foreground">
                      {{ kbThresholdDraft().toFixed(2) }}
                    </span>
                  </div>
                  <input
                    id="kb-threshold-input"
                    data-testid="kb-threshold-input"
                    type="range"
                    min="0.05"
                    max="0.95"
                    step="0.05"
                    class="w-full accent-primary"
                    [value]="kbThresholdDraft()"
                    (input)="onKbThresholdInput($event)"
                  />
                  <p class="text-xs text-muted-foreground">
                    When Knowledge Base matches score below this cosine similarity (default
                    {{ defaultKbThreshold.toFixed(2) }}), OpenAlex search is forced automatically
                    if Search is enabled.
                  </p>
                </div>

                @if (kbThresholdMessage(); as msg) {
                  <p
                    class="flex items-center gap-1.5 text-sm text-primary"
                    data-testid="kb-threshold-saved-msg"
                  >
                    <lk-icon [icon]="CheckIcon" class="size-4" />
                    <span>{{ msg }}</span>
                  </p>
                }

                <div class="flex flex-wrap items-center gap-2">
                  <button
                    lkButton
                    type="submit"
                    variant="outline"
                    size="sm"
                    data-testid="save-kb-threshold-btn"
                    [disabled]="settings.isSaving()"
                  >
                    Save Threshold
                  </button>
                  <button
                    lkButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    [disabled]="settings.isSaving()"
                    (click)="resetKbThreshold()"
                  >
                    Reset ({{ defaultKbThreshold.toFixed(2) }})
                  </button>
                </div>
              </form>
            </div>
          </div>
        </section>

        <section aria-labelledby="sandbox-bridge-heading">
          <div lkCard data-testid="sandbox-bridge-card">
            <div lkCardHeader>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="ServerIcon" class="size-4 text-primary" />
                  <h2 id="sandbox-bridge-heading" lkCardTitle class="text-base">
                    Local Sandbox Bridge (buddhi-ai-sandbox)
                  </h2>
                </div>
                <span
                  lkBadge
                  [variant]="settings.localComputeBridgeUrl() ? 'default' : 'secondary'"
                  data-testid="sandbox-bridge-status-badge"
                >
                  {{ settings.localComputeBridgeUrl() ? 'Configured' : 'Offline Fallback' }}
                </span>
              </div>
              <p lkCardDescription>
                Optional local daemon URL and API key for Software Factory container builds and
                test verification (OpenSandbox, Crawl4AI, SearXNG). Credentials are saved in
                IndexedDB and excluded from backups.
              </p>
            </div>

            <div lkCardContent class="space-y-4">
              <form
                class="space-y-3"
                data-testid="sandbox-bridge-url-form"
                (submit)="onLocalBridgeSubmit($event)"
              >
                <div class="space-y-1.5">
                  <label lkLabel for="sandbox-bridge-url-input">Sandbox Bridge URL</label>
                  <input
                    id="sandbox-bridge-url-input"
                    lkInput
                    data-testid="sandbox-bridge-url-input"
                    type="url"
                    [value]="localBridgeDraft()"
                    [placeholder]="defaultSandboxBridgeUrl"
                    autocomplete="off"
                    spellcheck="false"
                    (input)="onLocalBridgeInput($event)"
                  />
                  <p class="text-xs text-muted-foreground">
                    Loopback only (<code>http://localhost</code> or <code>http://127.0.0.1</code>).
                    Leave blank to run Software Factory in offline browser mode.
                  </p>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                  <button
                    lkButton
                    type="submit"
                    size="sm"
                    data-testid="save-sandbox-bridge-url-btn"
                    [disabled]="settings.isSaving()"
                  >
                    {{ settings.isSaving() ? 'Saving…' : 'Save Bridge URL' }}
                  </button>
                  @if (settings.localComputeBridgeUrl()) {
                    <button
                      lkButton
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="clear-sandbox-bridge-url-btn"
                      [disabled]="settings.isSaving()"
                      (click)="clearLocalBridgeUrl()"
                    >
                      <lk-icon [icon]="TrashIcon" class="size-4" />
                      <span>Clear URL</span>
                    </button>
                  }
                </div>
              </form>

              <form
                class="space-y-3 border-t border-border/60 pt-4"
                data-testid="sandbox-api-key-form"
                (submit)="onSandboxApiKeySubmit($event)"
              >
                <div class="space-y-1.5">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <label lkLabel for="sandbox-api-key-input">Sandbox API Key (Optional)</label>
                    <span
                      lkBadge
                      [variant]="settings.hasSandboxApiKey() ? 'default' : 'secondary'"
                      data-testid="sandbox-api-key-status-badge"
                    >
                      {{ settings.hasSandboxApiKey() ? 'Configured' : 'Not set' }}
                    </span>
                  </div>
                  <div class="flex items-center gap-2">
                    <input
                      id="sandbox-api-key-input"
                      lkInput
                      data-testid="sandbox-api-key-input"
                      [type]="showSandboxApiKey() ? 'text' : 'password'"
                      [value]="sandboxApiKeyDraft()"
                      placeholder="Optional Bearer API key"
                      autocomplete="off"
                      spellcheck="false"
                      (input)="onSandboxApiKeyInput($event)"
                    />
                    <button
                      lkButton
                      type="button"
                      variant="outline"
                      size="sm"
                      class="shrink-0"
                      [attr.aria-label]="
                        showSandboxApiKey() ? 'Hide Sandbox API key' : 'Show Sandbox API key'
                      "
                      (click)="showSandboxApiKey.set(!showSandboxApiKey())"
                    >
                      <lk-icon [icon]="showSandboxApiKey() ? EyeOffIcon : EyeIcon" class="size-4" />
                      <span>{{ showSandboxApiKey() ? 'Hide' : 'Show' }}</span>
                    </button>
                  </div>
                </div>

                @if (labSettingsMessage(); as msg) {
                  <p
                    class="flex items-center gap-1.5 text-sm text-primary"
                    data-testid="sandbox-settings-saved-msg"
                  >
                    <lk-icon [icon]="CheckIcon" class="size-4" />
                    <span>{{ msg }}</span>
                  </p>
                }
                @if (labSettingsError(); as err) {
                  <p
                    role="alert"
                    class="text-sm text-destructive"
                    data-testid="sandbox-settings-error-msg"
                  >
                    {{ err }}
                  </p>
                }

                <div lkCardFooter class="flex flex-wrap items-center gap-2 px-0 pt-2">
                  <button
                    lkButton
                    type="submit"
                    size="sm"
                    data-testid="save-sandbox-api-key-btn"
                    [disabled]="settings.isSaving()"
                  >
                    {{ settings.isSaving() ? 'Saving…' : 'Save API Key' }}
                  </button>
                  @if (settings.hasSandboxApiKey()) {
                    <button
                      lkButton
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="clear-sandbox-api-key-btn"
                      [disabled]="settings.isSaving()"
                      (click)="clearSandboxApiKey()"
                    >
                      <lk-icon [icon]="TrashIcon" class="size-4" />
                      <span>Clear Key</span>
                    </button>
                  }
                </div>
              </form>
            </div>
          </div>
        </section>

        <section aria-labelledby="legacy-experimental-heading">
          <div lkCard data-testid="legacy-experimental-card">
            <div lkCardHeader>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <lk-icon [icon]="FlaskIcon" class="size-4 text-primary" />
                  <h2 id="legacy-experimental-heading" lkCardTitle class="text-base">
                    Legacy &amp; Experimental
                  </h2>
                </div>
                <span
                  lkBadge
                  [variant]="settings.experimentalSoftwareFactory() ? 'default' : 'secondary'"
                  data-testid="software-factory-flag-badge"
                >
                  {{ settings.experimentalSoftwareFactory() ? 'Enabled' : 'Disabled' }}
                </span>
              </div>
              <p lkCardDescription>
                Toggle deprioritized or experimental workspaces. Changes apply immediately and are
                saved locally in IndexedDB.
              </p>
            </div>

            <div lkCardContent>
              <div class="flex flex-wrap items-center justify-between gap-4">
                <div class="space-y-1">
                  <p class="text-sm font-medium">Software Factory (Legacy)</p>
                  <p class="text-xs text-muted-foreground">
                    Show the Software Factory link in the sidebar and allow access to
                    <code>/app/factory</code> routes.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  data-testid="toggle-software-factory-btn"
                  [attr.aria-checked]="settings.experimentalSoftwareFactory()"
                  aria-label="Enable legacy Software Factory"
                  [disabled]="settings.isSaving()"
                  class="inline-flex h-7 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-colors"
                  [class.bg-primary]="settings.experimentalSoftwareFactory()"
                  [class.text-primary-foreground]="settings.experimentalSoftwareFactory()"
                  [class.border-primary]="settings.experimentalSoftwareFactory()"
                  [class.bg-muted]="!settings.experimentalSoftwareFactory()"
                  [class.text-foreground]="!settings.experimentalSoftwareFactory()"
                  (click)="toggleSoftwareFactory()"
                >
                  <span
                    class="size-2 rounded-full transition-colors"
                    [class.bg-primary-foreground]="settings.experimentalSoftwareFactory()"
                    [class.bg-foreground]="!settings.experimentalSoftwareFactory()"
                  ></span>
                  <span>{{ settings.experimentalSoftwareFactory() ? 'On' : 'Off' }}</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `,
})
export class SettingsPageComponent {
  protected readonly settings = inject(SettingsService);
  private readonly openAlexSearch = inject(OpenAlexSearchService);

  protected readonly KeyIcon = LucideKeyRound;
  protected readonly SearchIcon = LucideSearch;
  protected readonly ServerIcon = LucideServer;
  protected readonly EyeIcon = LucideEye;
  protected readonly EyeOffIcon = LucideEyeOff;
  protected readonly CheckIcon = LucideCheck;
  protected readonly FlaskIcon = LucideFlaskConical;
  protected readonly TrashIcon = LucideTrash2;
  protected readonly defaultKbThreshold = DEFAULT_KB_SIMILARITY_THRESHOLD;
  protected readonly defaultSandboxBridgeUrl = DEFAULT_SANDBOX_BRIDGE_URL;

  protected readonly tokenDraft = signal<string>('');
  protected readonly showToken = signal<boolean>(false);
  protected readonly saveMessage = signal<string | null>(null);
  protected readonly tokenError = signal<string | null>(null);
  protected readonly mirrorDraft = signal<string>('');
  protected readonly mirrorSaveMessage = signal<string | null>(null);
  protected readonly mirrorError = signal<string | null>(null);
  protected readonly openAlexKeyDraft = signal<string>('');
  protected readonly showOpenAlexKey = signal<boolean>(false);
  protected readonly openAlexSaveMessage = signal<string | null>(null);
  protected readonly openAlexError = signal<string | null>(null);
  protected readonly openAlexTesting = signal<boolean>(false);
  protected readonly openAlexTestResult = signal<string | null>(null);
  protected readonly openAlexTestOk = signal<boolean>(false);
  protected readonly kbThresholdDraft = signal<number>(DEFAULT_KB_SIMILARITY_THRESHOLD);
  protected readonly kbThresholdMessage = signal<string | null>(null);
  protected readonly pyodideMirrorDraft = signal<string>('');
  protected readonly localBridgeDraft = signal<string>('');
  protected readonly sandboxApiKeyDraft = signal<string>('');
  protected readonly showSandboxApiKey = signal<boolean>(false);
  protected readonly labSettingsMessage = signal<string | null>(null);
  protected readonly labSettingsError = signal<string | null>(null);
  protected readonly statusAnnouncement = signal<string>('');

  constructor() {
    effect(() => {
      if (this.settings.isLoaded()) {
        this.tokenDraft.set(this.settings.hfToken());
        this.mirrorDraft.set(this.settings.hfMirrorUrl());
        this.openAlexKeyDraft.set(this.settings.openAlexApiKey());
        this.kbThresholdDraft.set(this.settings.kbSimilarityThreshold());
        this.pyodideMirrorDraft.set(this.settings.pyodideMirrorUrl());
        this.localBridgeDraft.set(this.settings.localComputeBridgeUrl());
        this.sandboxApiKeyDraft.set(this.settings.sandboxApiKey());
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

  protected onOpenAlexKeyInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.openAlexKeyDraft.set(target.value);
    this.openAlexSaveMessage.set(null);
    this.openAlexError.set(null);
    this.openAlexTestResult.set(null);
  }

  protected async onOpenAlexSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.openAlexError.set(null);
    this.openAlexSaveMessage.set(null);
    try {
      await this.settings.saveOpenAlexApiKey(this.openAlexKeyDraft());
      const msg = this.settings.hasOpenAlexApiKey()
        ? 'OpenAlex API key saved to IndexedDB.'
        : 'OpenAlex API key cleared from IndexedDB.';
      this.openAlexSaveMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      this.openAlexError.set(
        err instanceof Error ? err.message : 'Failed to save OpenAlex API key.',
      );
    }
  }

  protected async clearOpenAlexKey(): Promise<void> {
    this.openAlexKeyDraft.set('');
    this.openAlexError.set(null);
    this.openAlexTestResult.set(null);
    try {
      await this.settings.clearOpenAlexApiKey();
      const msg = 'OpenAlex API key cleared from IndexedDB.';
      this.openAlexSaveMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      this.openAlexError.set(
        err instanceof Error ? err.message : 'Failed to clear OpenAlex API key.',
      );
    }
  }

  protected async testOpenAlexKey(): Promise<void> {
    const key = this.openAlexKeyDraft().trim();
    if (!key) return;
    this.openAlexTesting.set(true);
    this.openAlexTestResult.set(null);
    try {
      const result = await this.openAlexSearch.testApiKey(key);
      this.openAlexTestOk.set(result.ok);
      this.openAlexTestResult.set(result.message);
      this.statusAnnouncement.set(result.message);
    } finally {
      this.openAlexTesting.set(false);
    }
  }

  protected onKbThresholdInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.kbThresholdDraft.set(Number.parseFloat(target.value));
    this.kbThresholdMessage.set(null);
  }

  protected async onKbThresholdSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await this.settings.saveKbSimilarityThreshold(this.kbThresholdDraft());
    this.kbThresholdDraft.set(this.settings.kbSimilarityThreshold());
    const msg = `Knowledge Base similarity threshold saved (${this.settings.kbSimilarityThreshold().toFixed(2)}).`;
    this.kbThresholdMessage.set(msg);
    this.statusAnnouncement.set(msg);
  }

  protected async resetKbThreshold(): Promise<void> {
    this.kbThresholdDraft.set(DEFAULT_KB_SIMILARITY_THRESHOLD);
    await this.settings.saveKbSimilarityThreshold(DEFAULT_KB_SIMILARITY_THRESHOLD);
    const msg = `Knowledge Base similarity threshold reset to ${DEFAULT_KB_SIMILARITY_THRESHOLD.toFixed(2)}.`;
    this.kbThresholdMessage.set(msg);
    this.statusAnnouncement.set(msg);
  }

  protected async onPyodideMirrorSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.labSettingsError.set(null);
    this.labSettingsMessage.set(null);
    try {
      await this.settings.savePyodideMirrorUrl(this.pyodideMirrorDraft());
      const msg = this.settings.pyodideMirrorUrl()
        ? 'Pyodide mirror URL saved to IndexedDB.'
        : 'Pyodide URL reset to default jsDelivr CDN.';
      this.labSettingsMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      this.labSettingsError.set(err instanceof Error ? err.message : 'Invalid Pyodide URL.');
    }
  }

  protected onLocalBridgeInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.localBridgeDraft.set(target.value);
    this.labSettingsMessage.set(null);
    this.labSettingsError.set(null);
  }

  protected async onLocalBridgeSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.labSettingsError.set(null);
    this.labSettingsMessage.set(null);
    try {
      await this.settings.saveLocalComputeBridgeUrl(this.localBridgeDraft());
      const msg = this.settings.localComputeBridgeUrl()
        ? 'Local Sandbox Bridge URL saved to IndexedDB.'
        : 'Local Sandbox Bridge URL cleared.';
      this.labSettingsMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      this.labSettingsError.set(
        err instanceof Error ? err.message : 'Invalid Local Sandbox Bridge URL.',
      );
    }
  }

  protected async clearLocalBridgeUrl(): Promise<void> {
    this.localBridgeDraft.set('');
    this.labSettingsError.set(null);
    this.labSettingsMessage.set(null);
    try {
      await this.settings.saveLocalComputeBridgeUrl('');
      const msg = 'Local Sandbox Bridge URL cleared.';
      this.labSettingsMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      this.labSettingsError.set(
        err instanceof Error ? err.message : 'Failed to clear Local Sandbox Bridge URL.',
      );
    }
  }

  protected onSandboxApiKeyInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.sandboxApiKeyDraft.set(target.value);
    this.labSettingsMessage.set(null);
    this.labSettingsError.set(null);
  }

  protected async onSandboxApiKeySubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.labSettingsError.set(null);
    this.labSettingsMessage.set(null);
    try {
      await this.settings.saveSandboxApiKey(this.sandboxApiKeyDraft());
      const msg = this.settings.hasSandboxApiKey()
        ? 'Sandbox API key saved to IndexedDB.'
        : 'Sandbox API key cleared from IndexedDB.';
      this.labSettingsMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      this.labSettingsError.set(
        err instanceof Error ? err.message : 'Failed to save Sandbox API key.',
      );
    }
  }

  protected async clearSandboxApiKey(): Promise<void> {
    this.sandboxApiKeyDraft.set('');
    this.labSettingsError.set(null);
    this.labSettingsMessage.set(null);
    try {
      await this.settings.clearSandboxApiKey();
      const msg = 'Sandbox API key cleared from IndexedDB.';
      this.labSettingsMessage.set(msg);
      this.statusAnnouncement.set(msg);
    } catch (err) {
      this.labSettingsError.set(
        err instanceof Error ? err.message : 'Failed to clear Sandbox API key.',
      );
    }
  }

  protected async toggleSoftwareFactory(): Promise<void> {
    const next = !this.settings.experimentalSoftwareFactory();
    await this.settings.setExperimentalSoftwareFactory(next);
    this.statusAnnouncement.set(
      next ? 'Legacy Software Factory enabled.' : 'Legacy Software Factory disabled.',
    );
  }
}
