import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { routes } from '../../../../app.routes';
import { LkSidebarService } from '../../../../services/sidebar.service';
import type { ChatThread } from '../../chat.models';
import { ChatSidebarComponent } from './chat-sidebar.component';

function makeThreads(count: number): ChatThread[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `chat-${idx + 1}`,
    title: `Conversation ${idx + 1}`,
    updatedAt: 'Just now',
    modelId: '',
    messages: [],
  }));
}

describe('ChatSidebarComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChatSidebarComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    }).compileComponents();
  });

  it('caps visible recent chats to 12 and hides View more when total <= 12', () => {
    const fixture = TestBed.createComponent(ChatSidebarComponent);
    fixture.componentRef.setInput('threads', makeThreads(12));
    fixture.componentRef.setInput('totalThreadCount', 12);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Conversation 12');
    expect(el.textContent).not.toContain('View more');
  });

  it('shows View more linking to /app/history when totalThreadCount exceeds 12', () => {
    const fixture = TestBed.createComponent(ChatSidebarComponent);
    fixture.componentRef.setInput('threads', makeThreads(14));
    fixture.componentRef.setInput('totalThreadCount', 14);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Conversation 12');
    expect(el.textContent).not.toContain('Conversation 13');
    const viewMoreLink = el.querySelector('a[href="/app/history"]');
    expect(viewMoreLink).toBeTruthy();
    expect(viewMoreLink?.textContent).toContain('View more');
  });
});
