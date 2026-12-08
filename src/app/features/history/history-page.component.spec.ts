import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { ChatDbService } from '../../services/chat-db.service';
import type { ChatThreadSummary } from '../../services/chat-db.types';
import { LkSidebarService } from '../../services/sidebar.service';
import { ChatStore } from '../chat/chat.store';
import { HistoryPageComponent } from './history-page.component';

function makeSummary(id: string, title: string): ChatThreadSummary {
  return {
    id,
    title,
    modelId: 'gemini-nano-prompt',
    updatedAtMs: 1_700_000_000_000,
    updatedAt: 'Just now',
    messageCount: 2,
  };
}

describe('HistoryPageComponent', () => {
  let queryChatHistorySpy: ReturnType<typeof vi.fn>;
  let renameThreadSpy: ReturnType<typeof vi.fn>;
  let deleteThreadSpy: ReturnType<typeof vi.fn>;
  let selectThreadSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    queryChatHistorySpy = vi.fn().mockResolvedValue({
      items: [makeSummary('c1', 'First Saved Chat'), makeSummary('c2', 'Second Saved Chat')],
      totalCount: 25,
    });
    renameThreadSpy = vi.fn().mockResolvedValue(undefined);
    deleteThreadSpy = vi.fn().mockResolvedValue(false);
    selectThreadSpy = vi.fn().mockResolvedValue(true);

    await TestBed.configureTestingModule({
      imports: [HistoryPageComponent],
      providers: [
        LkSidebarService,
        provideRouter(routes),
        {
          provide: ChatDbService,
          useValue: {
            queryChatHistory: queryChatHistorySpy,
          },
        },
        {
          provide: ChatStore,
          useValue: {
            renameThread: renameThreadSpy,
            deleteThread: deleteThreadSpy,
            selectThread: selectThreadSpy,
          },
        },
      ],
    }).compileComponents();
  });

  it('loads paginated history and renders pagination controls when totalCount > pageSize', async () => {
    const fixture = TestBed.createComponent(HistoryPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('First Saved Chat');
    expect(el.textContent).toContain('Second Saved Chat');
    expect(el.querySelector('lk-pagination')).toBeTruthy();
  });

  it('navigates to /app/chat/:id when a history item is clicked', async () => {
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(HistoryPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const firstButton = fixture.nativeElement.querySelector('ul button') as HTMLButtonElement;
    firstButton.click();

    expect(selectThreadSpy).toHaveBeenCalledWith('c1');
    expect(navSpy).toHaveBeenCalledWith(['/app/chat', 'c1']);
  });
});
