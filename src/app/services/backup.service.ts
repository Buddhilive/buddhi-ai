import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID } from '@angular/core';
import { ChatStore } from '../features/chat/chat.store';
import {
  parseAndValidateBackupFile,
  parseAndValidateBackupText,
} from './backup-validation.utils';
import {
  BACKUP_SCHEMA_VERSION,
  type BackupCategory,
  type BackupCategoryCounts,
  type BuddhiBackupV1,
  type ParsedBackupPreview,
  type RestoreCategoryOutcome,
  type RestoreMode,
  type RestoreSummary,
} from './backup.types';
import { ChatDbService } from './chat-db.service';
import { ClassroomDbService } from './classroom/classroom-db.service';
import { LabPersistenceService } from './lab/lab-persistence.service';
import { MemoryService } from './memory/memory.service';
import { KnowledgeBaseService } from './rag/knowledge-base.service';
import { SettingsService } from './settings.service';
import { ThemeService } from './theme.service';
import { UsageAnalyticsService } from './usage-analytics.service';
import { UsageDbService } from './usage-db.service';

export interface LocalBackupSummary {
  readonly counts: BackupCategoryCounts;
  readonly hasExistingData: Record<BackupCategory, boolean>;
}

/**
 * Coordinates client-side backup export and safe restore across all local BuddhiAI stores.
 */
@Injectable({ providedIn: 'root' })
export class BackupService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly document = inject(DOCUMENT);
  private readonly chatDb = inject(ChatDbService);
  private readonly chatStore = inject(ChatStore);
  private readonly knowledgeBase = inject(KnowledgeBaseService);
  private readonly memory = inject(MemoryService);
  private readonly labPersistence = inject(LabPersistenceService);
  private readonly classroomDb = inject(ClassroomDbService);
  private readonly settings = inject(SettingsService);
  private readonly theme = inject(ThemeService);
  private readonly usageDb = inject(UsageDbService);
  private readonly usageAnalytics = inject(UsageAnalyticsService);

  async getLocalSummary(): Promise<LocalBackupSummary> {
    const [recentChats, readyDocs, usageEvents, memStats, labPage, classroomSessions] =
      await Promise.all([
        this.chatDb.getRecentChats(1),
        this.knowledgeBase.refreshReadyCount().catch(() => this.knowledgeBase.readyDocumentCount()),
        this.usageDb.listEvents().catch(() => this.usageAnalytics.events()),
        this.memory.refreshStats().catch(() => this.memory.stats()),
        this.labPersistence.listProjects({ page: 1, pageSize: 1 }).catch(() => ({
          items: [],
          totalCount: 0,
          page: 1,
          pageSize: 1,
        })),
        this.classroomDb.listSessions(undefined, 100).catch(() => []),
      ]);

    const chatCount = recentChats.totalCount;
    const docCount = readyDocs;
    const usageCount = usageEvents.length;
    const labCount = labPage.totalCount;
    const classroomCount = classroomSessions.length;
    const hasMemory =
      memStats.coreBlockCount > 0 ||
      memStats.archivalEntryCount > 0 ||
      memStats.recallMessageCount > 0;

    return {
      counts: {
        chats: chatCount,
        knowledgeDocuments: docCount,
        knowledgeChunks: 0,
        memoryCoreBlocks: memStats.coreBlockCount,
        memoryArchivalEntries: memStats.archivalEntryCount,
        memoryRecallMessages: memStats.recallMessageCount,
        labProjects: labCount,
        classroomSessions: classroomCount,
        hasSettings: true,
        usageEvents: usageCount,
      },
      hasExistingData: {
        chats: chatCount > 0,
        knowledgeBase: docCount > 0,
        memory: hasMemory,
        lab: labCount > 0,
        classroom: classroomCount > 0,
        settings: true,
        usage: usageCount > 0,
      },
    };
  }

  async buildBackupArchive(
    selected: Partial<Record<BackupCategory, boolean>>,
    onProgress?: (percent: number) => void,
  ): Promise<BuddhiBackupV1> {
    const enabledCategories = (Object.keys(selected) as BackupCategory[]).filter(
      (key) => selected[key],
    );
    if (enabledCategories.length === 0) {
      throw new Error('Select at least one category to export.');
    }

    let completed = 0;
    const bump = () => {
      completed += 1;
      onProgress?.(Math.round((completed / enabledCategories.length) * 100));
    };

    onProgress?.(5);

    let chats: BuddhiBackupV1['chats'];
    if (selected.chats) {
      chats = await this.chatDb.exportAllChats();
      bump();
    }

    let knowledgeBase: BuddhiBackupV1['knowledgeBase'];
    if (selected.knowledgeBase) {
      knowledgeBase = await this.knowledgeBase.exportKnowledgeBase();
      bump();
    }

    let memory: BuddhiBackupV1['memory'];
    if (selected.memory) {
      memory = await this.memory.exportAll();
      bump();
    }

    let lab: BuddhiBackupV1['lab'];
    if (selected.lab) {
      lab = await this.labPersistence.exportAllForBackup();
      bump();
    }

    let classroom: BuddhiBackupV1['classroom'];
    if (selected.classroom) {
      classroom = await this.classroomDb.exportAllForBackup();
      bump();
    }

    let settings: BuddhiBackupV1['settings'];
    if (selected.settings) {
      const nonSecretSettings = await this.settings.exportSettings();
      const themePrefs = this.theme.exportPreferences();
      settings = {
        ...nonSecretSettings,
        theme: themePrefs,
      };
      bump();
    }

    let usage: BuddhiBackupV1['usage'];
    if (selected.usage) {
      usage = await this.usageDb.exportAllEvents();
      bump();
    }

    return {
      version: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      ...(chats !== undefined ? { chats } : {}),
      ...(knowledgeBase !== undefined ? { knowledgeBase } : {}),
      ...(memory !== undefined ? { memory } : {}),
      ...(lab !== undefined ? { lab } : {}),
      ...(classroom !== undefined ? { classroom } : {}),
      ...(settings !== undefined ? { settings } : {}),
      ...(usage !== undefined ? { usage } : {}),
    };
  }

  async downloadBackup(
    selected: Partial<Record<BackupCategory, boolean>>,
    onProgress?: (percent: number) => void,
  ): Promise<BuddhiBackupV1> {
    const archive = await this.buildBackupArchive(selected, onProgress);
    if (!isPlatformBrowser(this.platformId)) {
      return archive;
    }

    const json = JSON.stringify(archive, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const anchor = this.document.createElement('a');
    anchor.href = url;
    anchor.download = `buddhi-ai-backup-${dateStamp}.json`;
    this.document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    return archive;
  }

  parseBackupFile(file: File): Promise<ParsedBackupPreview> {
    return parseAndValidateBackupFile(file);
  }

  parseBackupText(rawText: string): ParsedBackupPreview {
    return parseAndValidateBackupText(rawText);
  }

  async restoreBackup(
    archive: BuddhiBackupV1,
    selected: Partial<Record<BackupCategory, boolean>>,
    mode: RestoreMode,
  ): Promise<RestoreSummary> {
    if (selected.knowledgeBase && this.knowledgeBase.isActive()) {
      throw new Error('Cannot restore Knowledge Base while document ingestion is active.');
    }
    if (selected.settings && this.settings.isSaving()) {
      throw new Error('Cannot restore Settings while another settings save is in progress.');
    }

    const outcomes: RestoreCategoryOutcome[] = [];

    // Risk-first order: Knowledge Base -> Chats -> Usage -> Settings & Theme
    if (selected.knowledgeBase) {
      if (!archive.knowledgeBase) {
        outcomes.push({ category: 'knowledgeBase', restoredCount: 0, status: 'skipped' });
      } else {
        try {
          const count = await this.knowledgeBase.restoreKnowledgeBase(archive.knowledgeBase, mode);
          outcomes.push({
            category: 'knowledgeBase',
            restoredCount: count,
            status: 'restored',
          });
        } catch (err) {
          outcomes.push({
            category: 'knowledgeBase',
            restoredCount: 0,
            status: 'failed',
            error: err instanceof Error ? err.message : 'Failed to restore Knowledge Base.',
          });
        }
      }
    }

    if (selected.chats) {
      if (!archive.chats) {
        outcomes.push({ category: 'chats', restoredCount: 0, status: 'skipped' });
      } else {
        try {
          const count = await this.chatDb.restoreChats(archive.chats, mode);
          await this.chatStore.resetAfterRestore();
          outcomes.push({ category: 'chats', restoredCount: count, status: 'restored' });
        } catch (err) {
          outcomes.push({
            category: 'chats',
            restoredCount: 0,
            status: 'failed',
            error: err instanceof Error ? err.message : 'Failed to restore chats.',
          });
        }
      }
    }

    if (selected.memory) {
      if (!archive.memory) {
        outcomes.push({ category: 'memory', restoredCount: 0, status: 'skipped' });
      } else {
        try {
          const count = await this.memory.restoreAll(archive.memory, mode);
          outcomes.push({ category: 'memory', restoredCount: count, status: 'restored' });
        } catch (err) {
          outcomes.push({
            category: 'memory',
            restoredCount: 0,
            status: 'failed',
            error: err instanceof Error ? err.message : 'Failed to restore MemGPT memory.',
          });
        }
      }
    }

    if (selected.lab) {
      if (!archive.lab) {
        outcomes.push({ category: 'lab', restoredCount: 0, status: 'skipped' });
      } else {
        try {
          const count = await this.labPersistence.restoreFromBackup(archive.lab, mode);
          outcomes.push({ category: 'lab', restoredCount: count, status: 'restored' });
        } catch (err) {
          outcomes.push({
            category: 'lab',
            restoredCount: 0,
            status: 'failed',
            error: err instanceof Error ? err.message : 'Failed to restore Agent Laboratory data.',
          });
        }
      }
    }

    if (selected.classroom) {
      if (!archive.classroom) {
        outcomes.push({ category: 'classroom', restoredCount: 0, status: 'skipped' });
      } else {
        try {
          const count = await this.classroomDb.restoreFromBackup(archive.classroom, mode);
          outcomes.push({ category: 'classroom', restoredCount: count, status: 'restored' });
        } catch (err) {
          outcomes.push({
            category: 'classroom',
            restoredCount: 0,
            status: 'failed',
            error: err instanceof Error ? err.message : 'Failed to restore Classroom data.',
          });
        }
      }
    }

    if (selected.usage) {
      if (!archive.usage) {
        outcomes.push({ category: 'usage', restoredCount: 0, status: 'skipped' });
      } else {
        try {
          const count = await this.usageDb.restoreEvents(archive.usage, mode);
          await this.usageAnalytics.loadEvents();
          outcomes.push({ category: 'usage', restoredCount: count, status: 'restored' });
        } catch (err) {
          outcomes.push({
            category: 'usage',
            restoredCount: 0,
            status: 'failed',
            error: err instanceof Error ? err.message : 'Failed to restore usage analytics.',
          });
        }
      }
    }

    if (selected.settings) {
      if (!archive.settings) {
        outcomes.push({ category: 'settings', restoredCount: 0, status: 'skipped' });
      } else {
        try {
          const { theme: themePrefs, ...nonSecretSettings } = archive.settings;
          await this.settings.restoreSettings(nonSecretSettings, mode);
          this.theme.restorePreferences(themePrefs, mode);
          outcomes.push({ category: 'settings', restoredCount: 1, status: 'restored' });
        } catch (err) {
          outcomes.push({
            category: 'settings',
            restoredCount: 0,
            status: 'failed',
            error: err instanceof Error ? err.message : 'Failed to restore settings.',
          });
        }
      }
    }

    return {
      mode,
      outcomes,
      hasErrors: outcomes.some((o) => o.status === 'failed'),
    };
  }
}
