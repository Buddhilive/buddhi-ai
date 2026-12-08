import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { VoiceInputService, type SpeechRecognitionLike } from './voice-input.service';

class MockSpeechRecognition implements SpeechRecognitionLike {
  static latestInstance: MockSpeechRecognition | null = null;
  continuous = false;
  interimResults = false;
  lang = 'en-US';
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onresult: SpeechRecognitionLike['onresult'] = null;
  onerror: SpeechRecognitionLike['onerror'] = null;
  startSpy = vi.fn();
  stopSpy = vi.fn();

  constructor() {
    MockSpeechRecognition.latestInstance = this;
  }

  start(): void {
    this.startSpy();
    this.onstart?.();
  }

  stop(): void {
    this.stopSpy();
    this.onend?.();
  }
}

describe('VoiceInputService', () => {
  const originalSpeech = (globalThis as Record<string, unknown>)['SpeechRecognition'];
  const originalWebkitSpeech = (globalThis as Record<string, unknown>)['webkitSpeechRecognition'];

  afterEach(() => {
    MockSpeechRecognition.latestInstance = null;
    if (originalSpeech === undefined) {
      delete (globalThis as Record<string, unknown>)['SpeechRecognition'];
    } else {
      (globalThis as Record<string, unknown>)['SpeechRecognition'] = originalSpeech;
    }
    if (originalWebkitSpeech === undefined) {
      delete (globalThis as Record<string, unknown>)['webkitSpeechRecognition'];
    } else {
      (globalThis as Record<string, unknown>)['webkitSpeechRecognition'] = originalWebkitSpeech;
    }
    vi.restoreAllMocks();
  });

  it('reports unsupported on SSR platform and emits friendly error on start', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    TestBed.configureTestingModule({
      providers: [VoiceInputService, { provide: PLATFORM_ID, useValue: 'server' }],
    });
    const service = TestBed.inject(VoiceInputService);

    expect(service.isSupported()).toBe(false);
    const onError = vi.fn();
    expect(service.start({ onError })).toBe(false);
    expect(service.error()).toContain('not supported');
    expect(onError).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('starts recognition, emits interim and final transcripts, and stops cleanly', () => {
    (globalThis as Record<string, unknown>)['SpeechRecognition'] = MockSpeechRecognition;
    TestBed.configureTestingModule({
      providers: [VoiceInputService, { provide: PLATFORM_ID, useValue: 'browser' }],
    });
    const service = TestBed.inject(VoiceInputService);

    expect(service.isSupported()).toBe(true);
    const finals: string[] = [];
    expect(service.start({ onFinalTranscript: (t) => finals.push(t) })).toBe(true);
    expect(service.isListening()).toBe(true);

    const rec = MockSpeechRecognition.latestInstance!;
    rec.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: false, length: 1, 0: { transcript: 'hello' } },
      },
    });
    expect(service.interimTranscript()).toBe('hello');

    rec.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, length: 1, 0: { transcript: 'hello world' } },
      },
    });
    expect(service.interimTranscript()).toBe('');
    expect(finals).toEqual(['hello world']);

    service.stop();
    expect(rec.stopSpy).toHaveBeenCalledTimes(1);
    expect(service.isListening()).toBe(false);
  });

  it('logs console error and sets user-friendly message when microphone permission is denied', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    (globalThis as Record<string, unknown>)['webkitSpeechRecognition'] = MockSpeechRecognition;
    TestBed.configureTestingModule({
      providers: [VoiceInputService, { provide: PLATFORM_ID, useValue: 'browser' }],
    });
    const service = TestBed.inject(VoiceInputService);

    const errors: string[] = [];
    service.start({ onError: (msg) => errors.push(msg) });
    MockSpeechRecognition.latestInstance!.onerror?.({ error: 'not-allowed' });

    expect(service.isListening()).toBe(false);
    expect(service.error()).toContain('Microphone access was denied');
    expect(errors.length).toBe(1);
    expect(consoleSpy).toHaveBeenCalled();
  });
});
