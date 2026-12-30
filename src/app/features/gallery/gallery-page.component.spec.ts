import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { GalleryDbService } from '../../services/gallery/gallery-db.service';
import type { GalleryImageView } from '../../services/gallery/gallery.types';
import { NANO_DIFFUSER_MODEL_ID } from '../../services/onnx/onnx-model-catalog';
import { LkSidebarService } from '../../services/sidebar.service';
import { GalleryPageComponent } from './gallery-page.component';

function makeGalleryItem(id: string, prompt: string, seed: number, sizeBytes = 1024): GalleryImageView {
  return {
    id,
    prompt,
    seed,
    width: 512,
    height: 512,
    modelId: NANO_DIFFUSER_MODEL_ID,
    mimeType: 'image/png',
    sizeBytes,
    durationMs: 900,
    createdAt: Date.now(),
    objectUrl: `blob:mock/${id}`,
  };
}

describe('GalleryPageComponent', () => {
  function setup(initialImages: readonly GalleryImageView[] = []) {
    const images = signal<readonly GalleryImageView[]>(initialImages);
    const mockGalleryDb = {
      images: images.asReadonly(),
      totalCount: computed(() => images().length),
      totalBytes: computed(() => images().reduce((sum, img) => sum + img.sizeBytes, 0)),
      isLoading: signal(false),
      error: signal<string | null>(null),
      init: vi.fn(async () => undefined),
      deleteImage: vi.fn(async (id: string) => {
        images.update((list) => list.filter((i) => i.id !== id));
      }),
      clearAll: vi.fn(async () => {
        images.set([]);
      }),
      downloadImage: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [GalleryPageComponent],
      providers: [
        LkSidebarService,
        provideRouter(routes),
        { provide: GalleryDbService, useValue: mockGalleryDb },
      ],
    });

    const fixture = TestBed.createComponent(GalleryPageComponent);
    fixture.detectChanges();

    return {
      fixture,
      el: fixture.nativeElement as HTMLElement,
      images,
      mockGalleryDb,
    };
  }

  it('renders empty state linking to /app/images when gallery has no images', () => {
    const { el } = setup([]);

    expect(el.querySelector('[data-testid="gallery-empty-state"]')).toBeTruthy();
    const goToImages = el.querySelector('[data-testid="go-to-images-btn"]') as HTMLAnchorElement;
    expect(goToImages.getAttribute('href')).toBe('/app/images');
    expect(el.querySelector('[data-testid="gallery-storage-badge"]')?.textContent).toContain('0 images');
  });

  it('filters gallery grid by prompt substring search', () => {
    const { fixture, el } = setup([
      makeGalleryItem('a', 'sunset over ocean waves', 1),
      makeGalleryItem('b', 'snowy forest cabin', 2),
    ]);

    expect(el.querySelectorAll('[data-testid^="gallery-card-"]').length).toBe(2);

    const searchInput = el.querySelector('[data-testid="gallery-search-input"]') as HTMLInputElement;
    searchInput.value = 'cabin';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(el.querySelectorAll('[data-testid^="gallery-card-"]').length).toBe(1);
    expect(el.querySelector('[data-testid="gallery-card-b"]')).toBeTruthy();
  });

  it('opens lightbox with Reuse in Images link and deletes image immediately', async () => {
    const { fixture, el, mockGalleryDb } = setup([
      makeGalleryItem('img-42', 'golden lotus flower', 99),
    ]);

    const card = el.querySelector('[data-testid="gallery-card-img-42"]') as HTMLButtonElement;
    card.click();
    fixture.detectChanges();

    const reuseLink = el.querySelector('[data-testid="lightbox-reuse-btn"]') as HTMLAnchorElement;
    expect(reuseLink).toBeTruthy();
    expect(reuseLink.getAttribute('href')).toContain('/app/images');
    expect(reuseLink.getAttribute('href')).toContain('seed=99');

    const deleteBtn = el.querySelector('[data-testid="lightbox-delete-btn"]') as HTMLButtonElement;
    deleteBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(mockGalleryDb.deleteImage).toHaveBeenCalledWith('img-42');
    expect(el.querySelector('[data-testid="gallery-empty-state"]')).toBeTruthy();
  });

  it('confirms Clear Gallery via alert dialog before calling clearAll()', async () => {
    const { fixture, el, mockGalleryDb } = setup([
      makeGalleryItem('1', 'prompt one', 1),
      makeGalleryItem('2', 'prompt two', 2),
    ]);

    const clearBtn = el.querySelector('[data-testid="clear-gallery-btn"]') as HTMLButtonElement;
    clearBtn.click();
    fixture.detectChanges();

    expect(mockGalleryDb.clearAll).not.toHaveBeenCalled();

    const confirmBtn = el.querySelector('[data-testid="confirm-clear-gallery-btn"]') as HTMLButtonElement;
    expect(confirmBtn).toBeTruthy();
    confirmBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(mockGalleryDb.clearAll).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[data-testid="gallery-empty-state"]')).toBeTruthy();
  });
});
