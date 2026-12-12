import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { routes } from '../../app.routes';
import { ModelManagementService } from '../../services/model-management.service';
import { LkSidebarService } from '../../services/sidebar.service';
import {
  CHAT_RESPONSE_PROVIDER,
  type ChatResponseCallbacks,
  type ChatResponseProvider,
  type ChatResponseRequest,
} from './chat.models';
import { ChatStore } from './chat.store';
import { ChatWorkspaceComponent } from './chat-workspace.component';

class InstantProvider implements ChatResponseProvider {
  streamResponse(request: ChatResponseRequest, callbacks: ChatResponseCallbacks): () => void {
    callbacks.onPatchBranch((b) => ({
      ...b,
      content: `Reply to ${request.prompt}`,
      isReasoningStreaming: false,
      isStreaming: false,
    }));
    callbacks.onStatusChange('ready');
    callbacks.onComplete();
    return () => {};
  }
}

describe('ChatWorkspaceComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChatWorkspaceComponent],
      providers: [
        LkSidebarService,
        provideRouter(routes, withComponentInputBinding()),
        { provide: CHAT_RESPONSE_PROVIDER, useValue: new InstantProvider() },
      ],
    }).compileComponents();
  });

  it('activates the thread specified by /app/chat/:id', async () => {
    const store = TestBed.inject(ChatStore);
    store.threads.set([
      {
        id: 'chat-abc',
        title: 'Saved Thread',
        updatedAt: 'Just now',
        modelId: '',
        messages: [],
      },
    ]);
    store.isHistoryLoaded.set(true);
    vi.spyOn(store, 'selectThread').mockImplementation(async (id) => {
      store.activeThreadId.set(id);
      return true;
    });

    const router = TestBed.inject(Router);
    await router.navigateByUrl('/app/chat/chat-abc');

    const fixture = TestBed.createComponent(ChatWorkspaceComponent);
    fixture.componentRef.setInput('id', 'chat-abc');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(store.activeThreadId()).toBe('chat-abc');
    const compiled = fixture.nativeElement as HTMLElement;
    const header = compiled.querySelector('app-chat-header');
    expect(header).toBeTruthy();
    expect(header?.querySelector('app-mode-toggle')).toBeTruthy();
    const headerText = header?.textContent ?? '';
    expect(headerText).not.toContain('New chat');
    expect(headerText).not.toContain('Export');
    expect(headerText).not.toContain('Clear');
    expect(compiled.querySelector('app-chat-message-thread')).toBeTruthy();
    expect(compiled.querySelector('app-chat-prompt-input')).toBeTruthy();
  });

  it('disables chat input and model selector and shows an alert when no active models exist', async () => {
    delete (globalThis as Record<string, unknown>)['LanguageModel'];
    delete (globalThis as Record<string, unknown>)['Summarizer'];
    delete (globalThis as Record<string, unknown>)['Translator'];

    const modelService = TestBed.inject(ModelManagementService);
    const fixture = TestBed.createComponent(ChatWorkspaceComponent);
    fixture.detectChanges();
    await modelService.refreshStatus();
    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const alert = compiled.querySelector('[data-testid="no-active-models-alert"]');
    const setupLink = compiled.querySelector('[data-testid="setup-models-link"]');
    const trigger = compiled.querySelector('[lkModelSelectorTrigger]') as HTMLButtonElement | null;
    const textarea = compiled.querySelector('textarea[lkPromptInputTextarea]') as
      | HTMLTextAreaElement
      | null;
    const submitBtn = compiled.querySelector(
      'button[lkPromptInputSubmit]',
    ) as HTMLButtonElement | null;

    expect(alert).toBeTruthy();
    expect(setupLink?.getAttribute('href')).toBe('/app/models');
    expect(trigger?.disabled).toBe(true);
    expect(textarea?.disabled).toBe(true);
    expect(submitBtn?.disabled).toBe(true);
  });

  it('surfaces on-device AI readiness and Manage Models link in the model selector when an active model exists', async () => {
    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn(async () => 'available' as const),
      create: vi.fn(async () => ({})),
    };

    const modelService = TestBed.inject(ModelManagementService);
    const fixture = TestBed.createComponent(ChatWorkspaceComponent);
    fixture.detectChanges();
    await modelService.refreshStatus();
    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('[data-testid="no-active-models-alert"]')).toBeNull();

    const trigger = compiled.querySelector('[lkModelSelectorTrigger]') as HTMLButtonElement | null;
    expect(trigger).toBeTruthy();
    expect(trigger?.disabled).toBe(false);
    trigger?.click();
    fixture.detectChanges();
    await fixture.whenStable();

    const statusBadge = document.querySelector('[data-testid="chat-local-ai-status"]');
    const manageLink = document.querySelector('[data-testid="manage-models-link"]');
    expect(statusBadge).toBeTruthy();
    expect(manageLink?.getAttribute('href')).toBe('/app/models');

    delete (globalThis as Record<string, unknown>)['LanguageModel'];
  });

  it('hides prompt suggestions and defaults Reasoning toggle ON', () => {
    const fixture = TestBed.createComponent(ChatWorkspaceComponent);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('lk-suggestions')).toBeNull();
    const reasoningBtn = compiled.querySelector(
      '[data-testid="reasoning-toggle-button"]',
    ) as HTMLButtonElement | null;
    expect(reasoningBtn).toBeTruthy();
    expect(reasoningBtn?.getAttribute('aria-pressed')).toBe('true');
  });

  it('defaults to Chat tab and hides prompt input when switching to Trace tab', () => {
    const fixture = TestBed.createComponent(ChatWorkspaceComponent);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const tabList = compiled.querySelector('lk-tabs-list');
    const chatTab = compiled.querySelector('[data-testid="workspace-tab-chat"]') as HTMLButtonElement;
    const traceTab = compiled.querySelector(
      '[data-testid="workspace-tab-trace"]',
    ) as HTMLButtonElement;

    expect(tabList).toBeTruthy();
    expect(tabList?.getAttribute('role')).toBe('tablist');
    expect(chatTab.getAttribute('role')).toBe('tab');
    expect(chatTab.getAttribute('aria-selected')).toBe('true');
    expect(traceTab.getAttribute('aria-selected')).toBe('false');
    expect(compiled.querySelector('app-chat-message-thread')).toBeTruthy();
    expect(compiled.querySelector('app-chat-prompt-input')).toBeTruthy();

    traceTab.click();
    fixture.detectChanges();

    expect(chatTab.getAttribute('aria-selected')).toBe('false');
    expect(traceTab.getAttribute('aria-selected')).toBe('true');
    expect(compiled.querySelector('app-chat-prompt-input')).toBeNull();
    expect(compiled.querySelector('app-chat-trace-panel')).toBeTruthy();

    chatTab.click();
    fixture.detectChanges();

    expect(chatTab.getAttribute('aria-selected')).toBe('true');
    expect(compiled.querySelector('app-chat-prompt-input')).toBeTruthy();
  });
});
