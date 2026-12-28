import { describe, expect, it, vi } from 'vitest';
import {
  decodeBase64ToBlob,
  detectModalities,
  extractTextFromContent,
  isSafeAttachmentUrl,
  resolveUrlToBlob,
  toLiteRtContentParts,
  toLiteRtPrefaceContentParts,
  validateAttachmentMagicBytes,
} from './multimodal.utils';

describe('multimodal.utils', () => {
  it('extracts text from string or OpenAiContentPart arrays', () => {
    expect(extractTextFromContent('Hello')).toBe('Hello');
    expect(
      extractTextFromContent([
        { type: 'text', text: 'Line 1' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
        { type: 'text', text: 'Line 2' },
      ]),
    ).toBe('Line 1\nLine 2');
  });

  it('detects image and audio modalities across messages', () => {
    expect(detectModalities([{ role: 'user', content: 'text only' }])).toEqual({
      hasImage: false,
      hasAudio: false,
    });
    expect(
      detectModalities([
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Look and listen' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
            { type: 'input_audio', input_audio: { data: 'UklGRg==', format: 'wav' } },
          ],
        },
      ]),
    ).toEqual({
      hasImage: true,
      hasAudio: true,
    });
  });

  it('validates magic bytes for PNG/JPEG/WAV and rejects 0-byte, SVG, and spoofed files', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const pngRes = await validateAttachmentMagicBytes(
      new Blob([pngBytes], { type: 'image/png' }),
      'image/png',
    );
    expect(pngRes.valid).toBe(true);
    expect(pngRes.detectedMime).toBe('image/png');

    const emptyRes = await validateAttachmentMagicBytes(new Blob([], { type: 'image/png' }), 'image/png');
    expect(emptyRes.valid).toBe(false);

    const svgRes = await validateAttachmentMagicBytes(
      new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], { type: 'image/svg+xml' }),
      'image/svg+xml',
    );
    expect(svgRes.valid).toBe(false);

    const spoofedSvg = await validateAttachmentMagicBytes(
      new Blob(['<svg><script>alert(1)</script></svg>'], { type: 'image/png' }),
      'image/png',
    );
    expect(spoofedSvg.valid).toBe(false);
  });

  it('decodes valid base64 payloads and rejects empty/malformed base64', () => {
    const blob = decodeBase64ToBlob('aGVsbG8=', 'text/plain');
    expect(blob.size).toBe(5);
    expect(blob.type).toBe('text/plain');

    expect(() => decodeBase64ToBlob('', 'image/png')).toThrow();
    expect(() => decodeBase64ToBlob('!!!not-base64!!!', 'image/png')).toThrow();
  });

  it('resolves data: and blob: URLs locally and rejects external http/https URLs', async () => {
    const dataBlob = await resolveUrlToBlob('data:image/png;base64,iVBORw0KGgo=');
    expect(dataBlob.type).toBe('image/png');

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const localBlob = await resolveUrlToBlob('blob:http://localhost/test-id');
    expect(localBlob.size).toBe(3);
    fetchSpy.mockRestore();

    await expect(resolveUrlToBlob('https://example.com/image.png')).rejects.toThrow(
      /not permitted/i,
    );
  });

  it('validates safe attachment URLs for DOM rendering', () => {
    expect(isSafeAttachmentUrl('blob:http://localhost/123')).toBe(true);
    expect(isSafeAttachmentUrl('data:image/png;base64,abc')).toBe(true);
    expect(isSafeAttachmentUrl('data:audio/wav;base64,abc')).toBe(true);
    expect(isSafeAttachmentUrl('data:image/svg+xml;base64,abc')).toBe(false);
    expect(isSafeAttachmentUrl('https://example.com/evil.png')).toBe(false);
  });

  it('converts OpenAiContentPart image_url and input_audio into LiteRT ContentPart[]', async () => {
    const parts = await toLiteRtContentParts([
      { type: 'text', text: 'Describe this' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
      { type: 'input_audio', input_audio: { data: 'UklGRg==', format: 'mp3' } },
    ]);

    expect(parts).toHaveLength(3);
    expect(parts[0]).toEqual({ type: 'text', text: 'Describe this' });
    expect(parts[1].type).toBe('image');
    expect((parts[1] as { data: Blob }).data.type).toBe('image/png');
    expect(parts[2].type).toBe('audio');
    expect((parts[2] as { data: Blob }).data.type).toBe('audio/mpeg');
  });

  it('converts multimodal history parts into JSON-serializable LiteRT preface parts with base64 blob fields', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200 }));

    try {
      const parts = await toLiteRtPrefaceContentParts([
        { type: 'text', text: 'Follow up on these' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
        { type: 'image_url', image_url: { url: 'blob:http://localhost/image-1' } },
        { type: 'input_audio', input_audio: { data: 'UklGRg==', format: 'wav' } },
      ]);

      const serialized = JSON.parse(JSON.stringify(parts));
      expect(serialized).toEqual([
        { type: 'text', text: 'Follow up on these' },
        { type: 'image', blob: 'iVBORw0KGgo=' },
        { type: 'image', blob: 'iVBORw==' },
        { type: 'audio', blob: 'UklGRg==' },
      ]);
    } finally {
      fetchSpy.mockRestore();
    }

    await expect(
      toLiteRtPrefaceContentParts([
        { type: 'image_url', image_url: { url: 'data:image/svg+xml;base64,PHN2Zz4=' } },
      ]),
    ).rejects.toThrow(/disallowed/i);

    await expect(
      toLiteRtPrefaceContentParts([
        { type: 'image_url', image_url: { url: 'https://example.com/pic.png' } },
      ]),
    ).rejects.toThrow(/not permitted/i);
  });
});
