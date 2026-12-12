import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';

interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultLike | undefined;
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
  readonly message?: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort?(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export interface VoiceInputStartOptions {
  readonly lang?: string;
  readonly onFinalTranscript?: (text: string) => void;
  readonly onError?: (userMessage: string) => void;
}

@Injectable({ providedIn: 'root' })
export class VoiceInputService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);

  readonly isSupported = signal<boolean>(this.detectSupport());
  readonly isListening = signal<boolean>(false);
  readonly interimTranscript = signal<string>('');
  readonly error = signal<string | null>(null);

  private recognition: SpeechRecognitionLike | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.stop();
    });
  }

  start(options?: VoiceInputStartOptions): boolean {
    const Ctor = this.getRecognitionConstructor();
    this.isSupported.set(Ctor !== null);

    if (!Ctor) {
      const msg = 'Voice input is not supported in this browser. Try Chrome or Edge.';
      console.warn('[VoiceInputService] SpeechRecognition API is unavailable.');
      this.error.set(msg);
      options?.onError?.(msg);
      return false;
    }

    if (this.isListening()) {
      this.stop();
      return false;
    }

    this.error.set(null);
    this.interimTranscript.set('');

    try {
      const recognition = new Ctor();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = options?.lang ?? 'en-US';

      recognition.onstart = () => {
        this.isListening.set(true);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        let interim = '';
        let finalChunk = '';

        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript ?? '';
          if (!text) continue;
          if (result?.isFinal) {
            finalChunk += text;
          } else {
            interim += text;
          }
        }

        this.interimTranscript.set(interim.trim());
        const normalizedFinal = finalChunk.trim();
        if (normalizedFinal) {
          this.interimTranscript.set('');
          options?.onFinalTranscript?.(normalizedFinal);
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        console.error('[VoiceInputService] Speech recognition error', {
          code: event.error,
          message: event.message,
        });
        const userMessage = this.mapSpeechError(event.error);
        this.error.set(userMessage);
        this.isListening.set(false);
        this.interimTranscript.set('');
        options?.onError?.(userMessage);
      };

      recognition.onend = () => {
        this.isListening.set(false);
        this.interimTranscript.set('');
        if (this.recognition === recognition) {
          this.recognition = null;
        }
      };

      this.recognition = recognition;
      recognition.start();
      return true;
    } catch (err) {
      console.error('[VoiceInputService] Failed to start speech recognition', err);
      const userMessage = 'Unable to start voice input. Check microphone permissions and try again.';
      this.error.set(userMessage);
      this.isListening.set(false);
      this.recognition = null;
      options?.onError?.(userMessage);
      return false;
    }
  }

  stop(): void {
    const active = this.recognition;
    this.recognition = null;
    this.isListening.set(false);
    this.interimTranscript.set('');
    if (!active) return;

    try {
      active.stop();
    } catch (err) {
      console.warn('[VoiceInputService] Error stopping speech recognition:', err);
    }
  }

  clearError(): void {
    this.error.set(null);
  }

  private detectSupport(): boolean {
    return this.getRecognitionConstructor() !== null;
  }

  private getRecognitionConstructor(): SpeechRecognitionCtor | null {
    if (!this.isBrowser || typeof globalThis === 'undefined') {
      return null;
    }
    const g = globalThis as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    return g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null;
  }

  private mapSpeechError(code: string): string {
    switch (code) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'Microphone access was denied. Allow microphone permissions in your browser settings.';
      case 'audio-capture':
        return 'No microphone was found. Connect a microphone and try again.';
      case 'no-speech':
        return 'No speech was detected. Try speaking closer to the microphone.';
      case 'network':
        return 'Voice recognition requires a network connection in this browser.';
      default:
        return 'Voice input encountered an error. Please try again.';
    }
  }
}
