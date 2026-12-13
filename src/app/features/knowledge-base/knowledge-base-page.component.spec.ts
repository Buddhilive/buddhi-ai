import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LkSidebarService } from '../../services/sidebar.service';
import { KnowledgeBaseService } from '../../services/rag/knowledge-base.service';
import type {
  IngestionJobState,
  KnowledgeDocument,
} from '../../services/rag/knowledge-base.types';
import { KnowledgeBasePageComponent } from './knowledge-base-page.component';

function makeDoc(id: string, title: string): KnowledgeDocument {
  return {
    id,
    title,
    filename: `${title}.pdf`,
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    status: 'ready',
    errorMessage: null,
    parentCount: 2,
    chunkCount: 6,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

describe('KnowledgeBasePageComponent', () => {
  let fixture: ComponentFixture<KnowledgeBasePageComponent>;
  let component: KnowledgeBasePageComponent;
  let jobStateSig: ReturnType<typeof signal<IngestionJobState | null>>;
  let readyCountSig: ReturnType<typeof signal<number>>;
  let isActiveSig: ReturnType<typeof signal<boolean>>;
  let kbMock: {
    jobState: ReturnType<typeof signal<IngestionJobState | null>>;
    readyDocumentCount: ReturnType<typeof signal<number>>;
    isActive: ReturnType<typeof signal<boolean>>;
    validateBatch: ReturnType<typeof vi.fn>;
    ingestFiles: ReturnType<typeof vi.fn>;
    listDocuments: ReturnType<typeof vi.fn>;
    getDocumentContent: ReturnType<typeof vi.fn>;
    deleteDocument: ReturnType<typeof vi.fn>;
    clearCompletedJob: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    jobStateSig = signal<IngestionJobState | null>(null);
    readyCountSig = signal<number>(2);
    isActiveSig = signal<boolean>(false);

    kbMock = {
      jobState: jobStateSig,
      readyDocumentCount: readyCountSig,
      isActive: isActiveSig,
      validateBatch: vi.fn(() => null),
      ingestFiles: vi.fn(async () => undefined),
      listDocuments: vi.fn(async (_q: string, page: number) => ({
        documents:
          page === 1
            ? [makeDoc('d1', 'Physics 101'), makeDoc('d2', 'Chemistry 101')]
            : [makeDoc('d3', 'Biology 101')],
        totalCount: 12,
        page,
        pageSize: 10,
      })),
      getDocumentContent: vi.fn(async (docId: string) => {
        if (docId !== 'd1') return null;
        return {
          document: makeDoc('d1', 'Physics 101'),
          sections: [
            {
              id: 's1',
              documentId: 'd1',
              headingPath: 'Chapter 1 > Mechanics',
              pageStart: 1,
              pageEnd: 5,
              content: 'Newtonian mechanics overview.',
              tokenCount: 12,
              sectionOrder: 0,
            },
            {
              id: 's2',
              documentId: 'd1',
              headingPath: 'Chapter 3 > Thermodynamics',
              pageStart: 10,
              pageEnd: 14,
              content: '## Laws\n\n**Entropy** in a closed system.\n\n- Second law',
              tokenCount: 15,
              sectionOrder: 1,
            },
          ],
        };
      }),
      deleteDocument: vi.fn(async () => true),
      clearCompletedJob: vi.fn(() => jobStateSig.set(null)),
    };

    await TestBed.configureTestingModule({
      imports: [KnowledgeBasePageComponent],
      providers: [provideRouter([]), LkSidebarService, { provide: KnowledgeBaseService, useValue: kbMock }],
    }).compileComponents();

    fixture = TestBed.createComponent(KnowledgeBasePageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('displays validation error alert when batch validation fails', async () => {
    kbMock.validateBatch.mockReturnValue('You can upload at most 5 files at a time.');
    await component.handleFiles([new File(['a'], 'a.md')]);
    fixture.detectChanges();

    const alertEl = fixture.nativeElement.querySelector('[role="alert"]');
    expect(alertEl?.textContent).toContain('at most 5 files');
  });

  it('renders active ingestion pipeline stages from KnowledgeBaseService', async () => {
    isActiveSig.set(true);
    jobStateSig.set({
      jobId: 'job-1',
      isActive: true,
      overallProgress: 45,
      files: [
        {
          fileId: 'f1',
          filename: 'physics.pdf',
          sizeBytes: 1024,
          stage: 'embedding',
          progressPercent: 45,
          chunkCount: 10,
          embeddedChunks: 4,
        },
      ],
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Indexing Pipeline Active');
    expect(text).toContain('physics.pdf');
    expect(text).toContain('Embedding');
    expect(text).toContain('4 / 10 chunks');
  });

  it('switches to Tab 2, paginates, searches, and confirms delete', async () => {
    component.onTabChange('documents');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Physics 101');
    expect(component.totalPages()).toBe(2);

    component.goToPage(2);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(kbMock.listDocuments).toHaveBeenCalledWith('', 2, 10);
    expect(fixture.nativeElement.textContent).toContain('Biology 101');

    component.requestDelete(makeDoc('d1', 'Physics 101'));
    fixture.detectChanges();
    const confirmBtn = fixture.nativeElement.querySelector(
      'button[lkAlertDialogAction]',
    ) as HTMLButtonElement | null;
    expect(confirmBtn).toBeTruthy();
    confirmBtn!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(kbMock.deleteDocument).toHaveBeenCalledWith('d1');
    expect(component.pendingDeleteDoc()).toBeNull();
  });

  it('opens document viewer from list, highlights cited section on queryParams, and handles missing documents', async () => {
    const { Router } = await import('@angular/router');
    const router = TestBed.inject(Router);
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    component.onTabChange('documents');
    await fixture.whenStable();
    fixture.detectChanges();

    const openBtn = fixture.nativeElement.querySelector(
      'button[aria-label="Open Physics 101"]',
    ) as HTMLButtonElement | null;
    expect(openBtn).toBeTruthy();

    await router.navigate([], {
      queryParams: {
        doc: 'd1',
        page: '12',
        section: 'Chapter 3 > Thermodynamics',
      },
    });
    await fixture.whenStable();
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(kbMock.getDocumentContent).toHaveBeenCalledWith('d1', { silent: true });
    expect(component.activeTab()).toBe('documents');
    expect(fixture.nativeElement.textContent).toContain('Entropy in a closed system.');
    const highlighted = fixture.nativeElement.querySelector('[aria-current="location"]') as HTMLElement | null;
    expect(highlighted?.id).toBe('kb-section-s2');
    expect(highlighted?.querySelector('h2')?.textContent).toContain('Laws');
    expect(highlighted?.querySelector('strong')?.textContent).toBe('Entropy');
    expect(highlighted?.querySelector('li')?.textContent).toContain('Second law');
    expect(highlighted?.textContent).not.toContain('**Entropy**');
    expect(scrollSpy).toHaveBeenCalled();

    await router.navigate([], { queryParams: { doc: 'missing-id' } });
    await fixture.whenStable();
    fixture.detectChanges();
    const alertEl = fixture.nativeElement.querySelector('[role="alert"]');
    expect(alertEl?.textContent).toContain('Document not found');

    component.closeDocumentViewer();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(component.activeDocId()).toBeNull();
  });
});
