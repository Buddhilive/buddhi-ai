import { isPlatformBrowser } from '@angular/common';
import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  PLATFORM_ID,
  signal,
  viewChild,
} from '@angular/core';
import type {
  ClassroomPeerReaction,
  ClassroomSpeakerRole,
} from '../../../services/classroom/classroom.types';
import {
  CLASSROOM_NATIVE_H,
  CLASSROOM_NATIVE_W,
  type ClassroomSpriteSheets,
  loadClassroomSpriteSheets,
  renderClassroomFrame,
} from './classroom-pixel-art';

@Component({
  selector: 'app-classroom-simulation-canvas',
  host: {
    class: 'relative block w-full overflow-hidden bg-[#1e1b24]',
  },
  template: `
    <div class="relative flex aspect-[18/10] w-full items-center justify-center">
      <canvas
        #canvasEl
        [width]="nativeW"
        [height]="nativeH"
        class="h-full w-full object-contain"
        style="image-rendering: pixelated; image-rendering: crisp-edges;"
        role="img"
        aria-label="2D Virtual Classroom simulation showing Teacher, Peer A, Peer B, and chalkboard"
      ></canvas>
      @if (!ready()) {
        <div class="absolute inset-0 flex items-center justify-center bg-slate-950/70 text-xs text-slate-200">
          Loading classroom scene…
        </div>
      }
    </div>
  `,
})
export class ClassroomSimulationCanvasComponent {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvasEl');

  readonly activeSlideTitle = input<string>('');
  readonly activeSpeaker = input<ClassroomSpeakerRole>('teacher');
  readonly isGenerating = input<boolean>(false);
  readonly peerReactions = input<readonly ClassroomPeerReaction[]>([]);

  readonly nativeW = CLASSROOM_NATIVE_W;
  readonly nativeH = CLASSROOM_NATIVE_H;
  readonly ready = signal(false);

  private sheets: ClassroomSpriteSheets | null = null;
  private rafId: number | null = null;
  private startMs = 0;

  constructor() {
    if (this.isBrowser) {
      afterNextRender(() => {
        void this.boot();
      });
    }
    this.destroyRef.onDestroy(() => {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    });
  }

  private async boot(): Promise<void> {
    try {
      this.sheets = await loadClassroomSpriteSheets();
      this.ready.set(true);
      this.startMs = performance.now();
      this.tick(this.startMs);
    } catch (err) {
      console.error('[ClassroomSimulationCanvas] Failed to load sprites:', err);
    }
  }

  private tick = (nowMs: number): void => {
    const canvas = this.canvasRef()?.nativeElement;
    const ctx = canvas?.getContext('2d');
    if (ctx && this.sheets) {
      renderClassroomFrame(ctx, this.sheets, {
        activeSlideTitle: this.activeSlideTitle(),
        activeSpeaker: this.activeSpeaker(),
        isGenerating: this.isGenerating(),
        peerReactions: this.peerReactions(),
        elapsedSec: (nowMs - this.startMs) / 1000,
      });
    }
    this.rafId = requestAnimationFrame(this.tick);
  };
}
