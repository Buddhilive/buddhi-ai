import { PLATFORM_ID, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ChatStore } from '../features/chat/chat.store';
import {
  DEFAULT_AGENT_PERSONA,
  DEFAULT_ENGINE_OVERRIDES,
  DEFAULT_HUMANIZER_CONFIG,
} from './ai-persona/persona.types';
import {
  BackupValidationError,
  parseAndValidateBackupText,
} from './backup-validation.utils';
import { BackupService } from './backup.service';
import type { BuddhiBackupV1 } from './backup.types';
import { ChatDbService } from './chat-db.service';
import { KnowledgeBaseService } from './rag/knowledge-base.service';
import { SettingsService } from './settings.service';
import { ThemeService } from './theme.service';
import { UsageAnalyticsService } from './usage-analytics.service';
import { UsageDbService } from './usage-db.service';

describe('BackupService & validation', () => {
  function setup(overrides?: { kbActive?: boolean; settingsSaving?: boolean }) {
    const chatDbMock = {
      getRecentChats: vi.fn().mockResolvedValue({ items: [], totalCount: 2 }),
      exportAllChats: vi.fn().mockResolvedValue([
        {
          id: 'c1',
          title: 'Chat 1',
          modelId: 'gemini-nano',
          messages: [],
          traces: [],
          compactedSummary: null,
          compactedUpToMessageId: null,
          createdAt: 1000,
          updatedAt: 2000,
        },
      ]),
      restoreChats: vi.fn().mockResolvedValue(1),
    };

    const chatStoreMock = {
      resetAfterRestore: vi.fn().mockResolvedValue(undefined),
    };

    const kbMock = {
      isActive: signal(overrides?.kbActive ?? false),
      readyDocumentCount: signal(1),
      refreshReadyCount: vi.fn().mockResolvedValue(1),
      exportKnowledgeBase: vi.fn().mockResolvedValue({
        documents: [],
        parentSections: [],
        chunks: [],
      }),
      restoreKnowledgeBase: vi.fn().mockResolvedValue(0),
    };

    const settingsMock = {
      hfToken: signal('hf_secret_do_not_export'),
      isSaving: signal(overrides?.settingsSaving ?? false),
      exportSettings: vi.fn().mockResolvedValue({
        experimentalGemma4BuiltIn: true,
        persona: DEFAULT_AGENT_PERSONA,
        humanizer: DEFAULT_HUMANIZER_CONFIG,
        engineOverrides: DEFAULT_ENGINE_OVERRIDES,
      }),
      restoreSettings: vi.fn().mockResolvedValue(undefined),
    };

    const themeMock = {
      exportPreferences: vi.fn().mockReturnValue({
        mode: 'dark',
        theme: 'neutral',
        style: 'vega',
        bodyFont: 'inter',
        headingFont: 'inter',
      }),
      restorePreferences: vi.fn(),
    };

    const usageDbMock = {
      listEvents: vi.fn().mockResolvedValue([]),
      exportAllEvents: vi.fn().mockResolvedValue([]),
      restoreEvents: vi.fn().mockResolvedValue(0),
    };

    const usageAnalyticsMock = {
      events: signal([]),
      loadEvents: vi.fn().mockResolvedValue(undefined),
    };

    TestBed.configureTestingModule({
      providers: [
        BackupService,
        { provide: PLATFORM_ID, useValue: 'server' },
        { provide: ChatDbService, useValue: chatDbMock },
        { provide: ChatStore, useValue: chatStoreMock },
        { provide: KnowledgeBaseService, useValue: kbMock },
        { provide: SettingsService, useValue: settingsMock },
        { provide: ThemeService, useValue: themeMock },
        { provide: UsageDbService, useValue: usageDbMock },
        { provide: UsageAnalyticsService, useValue: usageAnalyticsMock },
      ],
    });

    return {
      service: TestBed.inject(BackupService),
      chatDbMock,
      chatStoreMock,
      kbMock,
      settingsMock,
      themeMock,
      usageDbMock,
      usageAnalyticsMock,
    };
  }

  it('builds a selective archive and never includes HF_TOKEN', async () => {
    const { service, chatDbMock, kbMock, usageDbMock } = setup();

    const archive = await service.buildBackupArchive({
      chats: true,
      knowledgeBase: false,
      settings: true,
      usage: false,
    });

    expect(archive.version).toBe(1);
    expect(archive.chats).toHaveLength(1);
    expect(archive.knowledgeBase).toBeUndefined();
    expect(archive.usage).toBeUndefined();
    expect(archive.settings).toBeDefined();
    expect(JSON.stringify(archive)).not.toContain('hf_secret_do_not_export');
    expect(JSON.stringify(archive)).not.toContain('hfToken');
    expect(JSON.stringify(archive)).not.toContain('hf_token');
    expect(chatDbMock.exportAllChats).toHaveBeenCalledTimes(1);
    expect(kbMock.exportKnowledgeBase).not.toHaveBeenCalled();
    expect(usageDbMock.exportAllEvents).not.toHaveBeenCalled();
  });

  it('rejects invalid JSON, unsupported versions, and invalid KB vector lengths', () => {
    expect(() => parseAndValidateBackupText('{bad json')).toThrow(BackupValidationError);
    expect(() =>
      parseAndValidateBackupText(
        JSON.stringify({ version: 99, exportedAt: new Date().toISOString() }),
      ),
    ).toThrow(BackupValidationError);

    expect(() =>
      parseAndValidateBackupText(
        JSON.stringify({
          version: 1,
          exportedAt: new Date().toISOString(),
          knowledgeBase: {
            documents: [
              {
                id: 'd1',
                title: 'Doc',
                filename: 'doc.pdf',
                mimeType: 'application/pdf',
                sizeBytes: 100,
                status: 'ready',
                errorMessage: null,
                parentCount: 1,
                chunkCount: 1,
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            parentSections: [
              {
                id: 'p1',
                documentId: 'd1',
                headingPath: 'Intro',
                pageStart: 1,
                pageEnd: 1,
                content: 'text',
                tokenCount: 5,
                sectionOrder: 0,
              },
            ],
            chunks: [
              {
                id: 'ch1',
                documentId: 'd1',
                parentId: 'p1',
                breadcrumb: 'Intro',
                content: 'text',
                pageNumber: 1,
                bbox: null,
                embedding: [0.1, 0.2],
              },
            ],
          },
        }),
      ),
    ).toThrow(BackupValidationError);
  });

  it('accepts legacy Lab and Classroom backup keys but drops them', () => {
    const preview = parseAndValidateBackupText(
      JSON.stringify({
        version: 1,
        exportedAt: '2026-01-01T00:00:00.000Z',
        lab: { projects: [{ id: 'legacy-lab' }] },
        classroom: { sessions: [{ id: 'legacy-classroom' }] },
        chats: [],
      }),
    );

    expect(preview.archive).not.toHaveProperty('lab');
    expect(preview.archive).not.toHaveProperty('classroom');
    expect(preview.availableCategories).not.toHaveProperty('lab');
    expect(preview.availableCategories).not.toHaveProperty('classroom');
    expect(preview.counts).not.toHaveProperty('labProjects');
    expect(preview.counts).not.toHaveProperty('classroomSessions');
  });

  it('strips prototype pollution keys and unsafe URLs during parsing', () => {
    const raw = `{"version":1,"exportedAt":"2026-01-01T00:00:00.000Z","chats":[{"id":"c1","title":"T","modelId":"m","createdAt":1,"updatedAt":2,"messages":[{"id":"m1","role":"user","attachments":[{"id":"a1","name":"f","mimeType":"text/plain","size":1,"url":"javascript:alert(1)"}],"branches":[{"id":"b1","content":"hi","isStreaming":true,"sources":[{"title":"s","href":"blob:http://localhost/123"}]}]}]}],"settings":{"hf_token":"injected","experimentalGemma4BuiltIn":true}}`;
    const preview = parseAndValidateBackupText(raw);

    expect(preview.archive.chats?.[0].messages[0].attachments?.[0].url).toBe('');
    expect(preview.archive.chats?.[0].messages[0].branches?.[0].isStreaming).toBe(false);
    expect(preview.archive.chats?.[0].messages[0].branches?.[0].sources?.[0].href).toBe('');
    expect((preview.archive.settings as Record<string, unknown>)['hf_token']).toBeUndefined();
  });

  it('restores selected categories in merge or replace mode and refreshes stores', async () => {
    const { service, chatDbMock, chatStoreMock, settingsMock, themeMock, kbMock } = setup();

    const archive: BuddhiBackupV1 = {
      version: 1,
      exportedAt: new Date().toISOString(),
      chats: [
        {
          id: 'c1',
          title: 'Restored',
          modelId: 'gemini-nano',
          messages: [],
          traces: [],
          compactedSummary: null,
          compactedUpToMessageId: null,
          createdAt: 100,
          updatedAt: 200,
        },
      ],
      settings: {
        experimentalGemma4BuiltIn: false,
        theme: { mode: 'light' },
      },
    };

    const summary = await service.restoreBackup(
      archive,
      { chats: true, knowledgeBase: false, settings: true, usage: false },
      'replace',
    );

    expect(summary.hasErrors).toBe(false);
    expect(chatDbMock.restoreChats).toHaveBeenCalledWith(archive.chats, 'replace');
    expect(chatStoreMock.resetAfterRestore).toHaveBeenCalledTimes(1);
    expect(settingsMock.restoreSettings).toHaveBeenCalledWith(
      { experimentalGemma4BuiltIn: false },
      'replace',
    );
    expect(themeMock.restorePreferences).toHaveBeenCalledWith({ mode: 'light' }, 'replace');
    expect(kbMock.restoreKnowledgeBase).not.toHaveBeenCalled();
  });

  it('blocks Knowledge Base restore when ingestion is active', async () => {
    const { service } = setup({ kbActive: true });

    await expect(
      service.restoreBackup(
        {
          version: 1,
          exportedAt: new Date().toISOString(),
          knowledgeBase: { documents: [], parentSections: [], chunks: [] },
        },
        { chats: false, knowledgeBase: true, settings: false, usage: false },
        'merge',
      ),
    ).rejects.toThrow(/ingestion is active/i);
  });
});
