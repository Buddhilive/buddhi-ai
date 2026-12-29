import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID, signal } from '@angular/core';

/**
 * Lightweight WebAudio retro GBA-style sound synthesizer for the Software Factory.
 * Muted by default; user toggles sound on via the dialog box audio button.
 */
@Injectable({ providedIn: 'root' })
export class FactorySfxService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private audioCtx: AudioContext | null = null;
  private lastBlipTs = 0;

  readonly enabled = signal<boolean>(false);

  toggle(): void {
    const next = !this.enabled();
    this.enabled.set(next);
    if (next) {
      this.playConfirm();
    }
  }

  /** Soft GBA typewriter text blip (throttled so it sounds crisp, not harsh). */
  playTextBlip(): void {
    if (!this.enabled() || !this.isBrowser) return;
    const now = performance.now();
    if (now - this.lastBlipTs < 55) return;
    this.lastBlipTs = now;
    this.tone(520 + Math.random() * 70, 0.028, 'square', 0.022);
  }

  /** Classic Pokemon A-button confirm chime. */
  playConfirm(): void {
    if (!this.enabled() || !this.isBrowser) return;
    this.tone(660, 0.045, 'square', 0.035, 0);
    this.tone(880, 0.06, 'square', 0.035, 0.045);
  }

  /** Two-note upbeat handoff / meeting chime. */
  playHandoff(): void {
    if (!this.enabled() || !this.isBrowser) return;
    this.tone(523.25, 0.06, 'triangle', 0.05, 0);
    this.tone(659.25, 0.06, 'triangle', 0.05, 0.065);
    this.tone(783.99, 0.09, 'triangle', 0.05, 0.13);
  }

  /** Gentle cozy coffee pour / break arpeggio. */
  playCoffee(): void {
    if (!this.enabled() || !this.isBrowser) return;
    this.tone(392, 0.05, 'sine', 0.04, 0);
    this.tone(493.88, 0.07, 'sine', 0.04, 0.055);
  }

  private ensureContext(): AudioContext | null {
    if (!this.isBrowser || typeof AudioContext === 'undefined') return null;
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  private tone(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    delaySec = 0,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const start = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + durationSec + 0.01);
  }
}
