export interface GalleryImageRecord {
  /** Unique ID (nanoid). */
  readonly id: string;
  readonly prompt: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly modelId: string;
  readonly mimeType: 'image/png';
  readonly sizeBytes: number;
  readonly durationMs: number;
  readonly createdAt: number; // epoch ms (IndexedDB index)
  readonly blob: Blob;
}

export interface GalleryImageView extends Omit<GalleryImageRecord, 'blob'> {
  /** Ephemeral object URL managed and revoked by GalleryDbService. */
  readonly objectUrl: string;
}

export type SaveGalleryImageInput = Omit<
  GalleryImageRecord,
  'id' | 'createdAt' | 'sizeBytes' | 'mimeType'
> & {
  readonly mimeType?: 'image/png';
};
