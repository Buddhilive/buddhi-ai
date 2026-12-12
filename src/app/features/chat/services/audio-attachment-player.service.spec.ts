import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AudioAttachmentPlayerService } from './audio-attachment-player.service';

describe('AudioAttachmentPlayerService', () => {
  const originalAudio = globalThis.Audio;

  afterEach(() => {
    globalThis.Audio = originalAudio;
  });

  it('plays one audio attachment at a time and pauses the previous one', () => {
    const instances: { pause: ReturnType<typeof vi.fn>; play: ReturnType<typeof vi.fn>; src: string }[] = [];
    globalThis.Audio = vi.fn(function (this: Record<string, unknown>, src?: string) {
      const inst = {
        src: src ?? '',
        play: vi.fn().mockResolvedValue(undefined),
        pause: vi.fn(),
        addEventListener: vi.fn(),
      };
      instances.push(inst);
      return inst as unknown as HTMLAudioElement;
    }) as unknown as typeof Audio;

    const service = TestBed.inject(AudioAttachmentPlayerService);

    service.toggle('a1', 'data:audio/wav;base64,UklGRg==');
    expect(service.playingId()).toBe('a1');
    expect(instances).toHaveLength(1);
    expect(instances[0].play).toHaveBeenCalledTimes(1);

    service.toggle('a2', 'data:audio/wav;base64,UklGRg==');
    expect(instances[0].pause).toHaveBeenCalledTimes(1);
    expect(service.playingId()).toBe('a2');
    expect(instances[1].play).toHaveBeenCalledTimes(1);

    service.toggle('a2', 'data:audio/wav;base64,UklGRg==');
    expect(instances[1].pause).toHaveBeenCalledTimes(1);
    expect(service.playingId()).toBeNull();
  });

  it('ignores unsafe external URLs', () => {
    const service = TestBed.inject(AudioAttachmentPlayerService);
    service.toggle('a1', 'https://example.com/audio.mp3');
    expect(service.playingId()).toBeNull();
  });
});
