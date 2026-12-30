import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { LkSidebarService } from '../../services/sidebar.service';
import { BackupService } from '../../services/backup.service';
import type { ParsedBackupPreview } from '../../services/backup.types';
import { LkToastService } from '../../services/toast.service';
import { ChatSidebarComponent } from '../chat/components/chat-sidebar/chat-sidebar.component';
import { BackupPageComponent } from './backup-page.component';

function makePreview(): ParsedBackupPreview {
  return {
    version: 1,
    exportedAt: '2026-01-01T12:00:00.000Z',
    availableCategories: {
      chats: true,
      knowledgeBase: true,
      memory: false,
      lab: false,
      classroom: false,
      settings: true,
      usage: false,
    },
    counts: {
      chats: 3,
      knowledgeDocuments: 2,
      knowledgeChunks: 14,
      hasSettings: true,
      usageEvents: 0,
    },
    archive: {
      version: 1,
      exportedAt: '2026-01-01T12:00:00.000Z',
      chats: [],
      knowledgeBase: { documents: [], parentSections: [], chunks: [] },
      settings: { experimentalGemma4BuiltIn: true },
    },
  };
}

describe('BackupPageComponent & navigation', () => {
  function setupPage(overrides?: { parseError?: string }) {
    const backupServiceMock = {
      getLocalSummary: vi.fn().mockResolvedValue({
        counts: {
          chats: 4,
          knowledgeDocuments: 1,
          knowledgeChunks: 0,
          hasSettings: true,
          usageEvents: 7,
        },
        hasExistingData: {
          chats: true,
          knowledgeBase: true,
          settings: true,
          usage: true,
        },
      }),
      downloadBackup: vi.fn().mockResolvedValue({
        version: 1,
        exportedAt: new Date().toISOString(),
      }),
      parseBackupFile: overrides?.parseError
        ? vi.fn().mockRejectedValue(new Error(overrides.parseError))
        : vi.fn().mockResolvedValue(makePreview()),
      restoreBackup: vi.fn().mockResolvedValue({
        mode: 'merge',
        outcomes: [{ category: 'chats', restoredCount: 3, status: 'restored' }],
        hasErrors: false,
      }),
    };

    const toastMock = {
      success: vi.fn(),
      error: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [BackupPageComponent],
      providers: [
        LkSidebarService,
        provideRouter(routes),
        { provide: BackupService, useValue: backupServiceMock },
        { provide: LkToastService, useValue: toastMock },
      ],
    });

    const fixture = TestBed.createComponent(BackupPageComponent);
    fixture.detectChanges();
    return { fixture, backupServiceMock, toastMock };
  }

  it('toggles export categories and disables Download Backup when none are selected', async () => {
    const { fixture, backupServiceMock } = setupPage();
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const downloadBtn = el.querySelector('[data-testid="download-backup-btn"]') as HTMLButtonElement;
    const toggleAllBtn = el.querySelector(
      '[data-testid="toggle-all-export-btn"]',
    ) as HTMLButtonElement;

    expect(downloadBtn.disabled).toBe(false);

    toggleAllBtn.click();
    fixture.detectChanges();
    expect(downloadBtn.disabled).toBe(true);

    const chatsCheckbox = el.querySelector('[data-testid="export-cat-chats"]') as HTMLInputElement;
    chatsCheckbox.click();
    fixture.detectChanges();
    expect(downloadBtn.disabled).toBe(false);

    downloadBtn.click();
    await fixture.whenStable();
    expect(backupServiceMock.downloadBackup).toHaveBeenCalledTimes(1);
  });

  it('shows preview on valid backup file, defaults to Merge, and requires confirmation for Replace', async () => {
    const { fixture, backupServiceMock } = setupPage();
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const restoreTab = el.querySelector('[data-testid="tab-restore"]') as HTMLButtonElement;
    restoreTab.click();
    fixture.detectChanges();

    const fileInput = el.querySelector('[data-testid="backup-file-input"]') as HTMLInputElement;
    const file = new File(['{}'], 'backup.json', { type: 'application/json' });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="backup-preview-card"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="existing-data-badge"]')).toBeTruthy();

    const mergeRadio = el.querySelector('[data-testid="restore-mode-merge"]') as HTMLInputElement;
    expect(mergeRadio.checked).toBe(true);

    const restoreBtn = el.querySelector('[data-testid="restore-backup-btn"]') as HTMLButtonElement;
    restoreBtn.click();
    await fixture.whenStable();
    expect(backupServiceMock.restoreBackup).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ chats: true, knowledgeBase: true, settings: true, usage: false }),
      'merge',
    );

    const replaceRadio = el.querySelector(
      '[data-testid="restore-mode-replace"]',
    ) as HTMLInputElement;
    replaceRadio.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="replace-warning-alert"]')).toBeTruthy();

    restoreBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const confirmBtn = document.querySelector(
      '[data-testid="confirm-replace-backup-btn"]',
    ) as HTMLButtonElement;
    expect(confirmBtn).toBeTruthy();
    confirmBtn.click();
    await fixture.whenStable();

    expect(backupServiceMock.restoreBackup).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'replace',
    );
  });

  it('displays an error alert when an invalid backup file is selected', async () => {
    const { fixture } = setupPage({ parseError: 'Unsupported backup version "99".' });
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('[data-testid="tab-restore"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const fileInput = el.querySelector('[data-testid="backup-file-input"]') as HTMLInputElement;
    const file = new File(['bad'], 'bad.json', { type: 'application/json' });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();

    const errAlert = el.querySelector('[data-testid="restore-parse-error"]');
    expect(errAlert?.textContent).toContain('Unsupported backup version "99".');
  });

  it('includes a Backup & Restore link in the sidebar footer user popup', async () => {
    TestBed.configureTestingModule({
      imports: [ChatSidebarComponent],
      providers: [LkSidebarService, provideRouter(routes)],
    });

    const fixture = TestBed.createComponent(ChatSidebarComponent);
    fixture.componentRef.setInput('threads', []);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const footerTrigger = el.querySelector('lk-sidebar-footer button') as HTMLButtonElement;
    footerTrigger.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const backupLink = document.querySelector(
      '[data-testid="sidebar-backup-link"]',
    ) as HTMLAnchorElement;
    expect(backupLink).toBeTruthy();
    expect(backupLink.textContent).toContain('Backup & Restore');
    expect(backupLink.getAttribute('href')).toBe('/app/backup');

    const router = TestBed.inject(Router);
    expect(
      router.config.some((r) => r.path === 'app' && r.children?.some((c) => c.path === 'backup')),
    ).toBe(true);
  });
});
