import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { routes } from '../../app.routes';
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

  it('activates the thread specified by /chat/:id', async () => {
    const store = TestBed.inject(ChatStore);
    const created = store.createNewChat();
    const firstId = store.threads()[1].id;
    store.selectThread(firstId);

    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/chat/${created.id}`);

    const fixture = TestBed.createComponent(ChatWorkspaceComponent);
    fixture.componentRef.setInput('id', created.id);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(store.activeThreadId()).toBe(created.id);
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

  it('surfaces on-device AI readiness and Manage Models link in the model selector', async () => {
    const fixture = TestBed.createComponent(ChatWorkspaceComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const compiled = fixture.nativeElement as HTMLElement;
    const trigger = compiled.querySelector('[lkModelSelectorTrigger]') as HTMLButtonElement | null;
    expect(trigger).toBeTruthy();
    trigger?.click();
    fixture.detectChanges();
    await fixture.whenStable();

    const statusBadge = document.querySelector('[data-testid="chat-local-ai-status"]');
    const manageLink = document.querySelector('[data-testid="manage-models-link"]');
    expect(statusBadge).toBeTruthy();
    expect(manageLink?.getAttribute('href')).toBe('/models');
  });
});
