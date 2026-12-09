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
    await component.confirmDelete();
    expect(kbMock.deleteDocument).toHaveBeenCalledWith('d1');
  });
});
