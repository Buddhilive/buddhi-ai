import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatThread } from '../features/chat/chat.models';
import { ChatDbService, PGLITE_FACTORY } from './chat-db.service';

function makeThread(overrides: Partial<ChatThread> & { id: string; title: string }): ChatThread {
  return {
    modelId: 'gemini-nano',
    updatedAt: 'Just now',
    messages: [
      {
        id: 'm1',
        role: 'user',
        timestamp: '10:00 AM',
        content: `Question for ${overrides.title}`,
      },
      {
        id: 'm2',
        role: 'assistant',
        timestamp: '10:00 AM',
        modelId: 'gemini-nano',
        activeBranchIndex: 0,
        branches: [
          {
            id: 'b1',
            content: `Answer for ${overrides.title}`,
            sources: [],
            isStreaming: true,
            isReasoningStreaming: true,
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe('ChatDbService', () => {
  let service: ChatDbService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: PGLITE_FACTORY, useValue: () => Promise.resolve(new PGlite()) },
      ],
    });
    service = TestBed.inject(ChatDbService);
  });

  afterEach(async () => {
    await service.close();
  });

  it('creates a nanoid chat id', () => {
    const id1 = service.createChatId();
    const id2 = service.createChatId();
    expect(id1.length).toBeGreaterThan(10);
    expect(id1).not.toBe(id2);
  });

  it('upserts and loads a chat thread by id, clearing transient streaming flags', async () => {
    const thread = makeThread({ id: 'chat-1', title: 'First Chat' });
    await service.upsertChat(thread, 1_700_000_000_000);

    const loaded = await service.getChatById('chat-1');
    expect(loaded).not.toBeNull();
    expect(loaded?.title).toBe('First Chat');
    expect(loaded?.messages).toHaveLength(2);
    expect(loaded?.messages[1].branches?.[0].isStreaming).toBe(false);
    expect(loaded?.messages[1].branches?.[0].isReasoningStreaming).toBe(false);
  });

  it('returns null when loading a missing chat id', async () => {
    const loaded = await service.getChatById('does-not-exist');
    expect(loaded).toBeNull();
  });

  it('renames and deletes a chat', async () => {
    await service.upsertChat(makeThread({ id: 'chat-r', title: 'Original' }), 1_700_000_000_000);
    await service.renameChat('chat-r', 'Renamed Title', 1_700_000_005_000);

    const renamed = await service.getChatById('chat-r');
    expect(renamed?.title).toBe('Renamed Title');

    await service.deleteChat('chat-r');
    expect(await service.getChatById('chat-r')).toBeNull();
  });

  it('returns up to 12 recent chats ordered by updated_at DESC with hasMore flag', async () => {
    for (let i = 1; i <= 15; i += 1) {
      await service.upsertChat(
        makeThread({ id: `chat-${i}`, title: `Chat ${i}` }),
        1_700_000_000_000 + i * 1000,
      );
    }

    const recent = await service.getRecentChats(12);
    expect(recent.items).toHaveLength(12);
    expect(recent.totalCount).toBe(15);
    expect(recent.hasMore).toBe(true);
    expect(recent.items[0].id).toBe('chat-15');
    expect(recent.items[11].id).toBe('chat-4');
  });

  it('supports paginated search across title and message content', async () => {
    await service.upsertChat(
      makeThread({
        id: 'c1',
        title: 'Quantum Mechanics',
        messages: [{ id: 'm1', role: 'user', timestamp: '10:00', content: 'Explain wave functions' }],
      }),
      1000,
    );
    await service.upsertChat(
      makeThread({
        id: 'c2',
        title: 'Angular Signals',
        messages: [{ id: 'm2', role: 'user', timestamp: '10:01', content: 'Quantum state in UI' }],
      }),
      2000,
    );
    await service.upsertChat(
      makeThread({
        id: 'c3',
        title: 'Cooking Pasta',
        messages: [{ id: 'm3', role: 'user', timestamp: '10:02', content: 'Boil water' }],
      }),
      3000,
    );

    const page1 = await service.queryChatHistory({ search: 'quantum', limit: 1, offset: 0 });
    expect(page1.totalCount).toBe(2);
    expect(page1.items).toHaveLength(1);
    expect(page1.items[0].id).toBe('c2');

    const page2 = await service.queryChatHistory({ search: 'quantum', limit: 1, offset: 1 });
    expect(page2.totalCount).toBe(2);
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0].id).toBe('c1');
  });
});
