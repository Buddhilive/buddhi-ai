import { isPlatformBrowser } from '@angular/common';
import {
  afterNextRender,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  PLATFORM_ID,
  viewChild,
} from '@angular/core';

interface Particle {
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseRadius: number;
  radius: number;
  colorIndex: number;
  phase: number;
  speed: number;
}

const DARK_PALETTE = [
  '#b8431c',
  '#d95f36',
  '#e86e3b',
  '#f28749',
  '#f6a564',
  '#ffd0a1',
] as const;

const LIGHT_PALETTE = [
  '#8f2f12',
  '#b8431c',
  '#d95f36',
  '#e06837',
  '#ea844b',
  '#c45127',
] as const;

@Component({
  selector: 'app-logo-particles',
  template: `
    <canvas
      #canvas
      aria-hidden="true"
      class="pointer-events-none absolute inset-0 block h-full w-full"
    ></canvas>
  `,
  host: {
    class: 'pointer-events-none absolute inset-0 block overflow-hidden',
  },
})
export class LogoParticlesComponent {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  readonly isDark = input<boolean>(true);
  readonly pointerX = input<number | null>(null);
  readonly pointerY = input<number | null>(null);

  private particles: Particle[] = [];
  private logoImage: HTMLImageElement | null = null;
  private imageLoaded = false;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private reducedMotion = false;
  private time = 0;

  constructor() {
    effect(() => {
      // Re-render once when theme changes under reduced motion
      this.isDark();
      if (this.reducedMotion && this.imageLoaded) {
        this.drawFrame(0);
      }
    });

    afterNextRender(() => {
      if (!isPlatformBrowser(this.platformId)) return;

      this.reducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      this.loadLogoImage();
      this.setupResizeObserver();

      if (!this.reducedMotion) {
        this.startLoop();
      }
    });

    this.destroyRef.onDestroy(() => {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.resizeObserver?.disconnect();
      this.resizeObserver = null;
    });
  }

  private loadLogoImage(): void {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.logoImage = img;
      this.imageLoaded = true;
      this.buildParticles();
      if (this.reducedMotion) {
        this.drawFrame(0);
      }
    };
    img.src = '/assets/logo/logo.png';
  }

  private setupResizeObserver(): void {
    const canvas = this.canvasRef().nativeElement;
    const parent = canvas.parentElement;
    if (!parent || typeof ResizeObserver === 'undefined') return;

    this.updateCanvasSize(parent.clientWidth, parent.clientHeight);

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          this.updateCanvasSize(width, height);
          if (this.imageLoaded) {
            this.buildParticles();
            if (this.reducedMotion) {
              this.drawFrame(0);
            }
          }
        }
      }
    });
    this.resizeObserver.observe(parent);
  }

  private updateCanvasSize(w: number, h: number): void {
    const canvas = this.canvasRef().nativeElement;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = w;
    this.height = h;
    canvas.width = Math.floor(w * this.dpr);
    canvas.height = Math.floor(h * this.dpr);
  }

  private buildParticles(): void {
    if (!this.logoImage || this.width <= 0 || this.height <= 0) return;

    const minDim = Math.min(this.width, this.height);
    const targetSize = Math.max(220, Math.min(minDim * 0.88, 540));

    const offscreen = document.createElement('canvas');
    const sampleSize = 150;
    offscreen.width = sampleSize;
    offscreen.height = sampleSize;
    const offCtx = offscreen.getContext('2d', { willReadFrequently: true });
    if (!offCtx) return;

    offCtx.clearRect(0, 0, sampleSize, sampleSize);
    offCtx.drawImage(this.logoImage, 0, 0, sampleSize, sampleSize);
    const imgData = offCtx.getImageData(0, 0, sampleSize, sampleSize).data;

    const step = this.width < 640 ? 3 : 2;
    const scale = targetSize / sampleSize;
    const offsetX = (this.width - targetSize) * 0.5;
    const offsetY = (this.height - targetSize) * 0.5;

    const nextParticles: Particle[] = [];

    for (let py = 0; py < sampleSize; py += step) {
      for (let px = 0; px < sampleSize; px += step) {
        const idx = (py * sampleSize + px) * 4;
        const alpha = imgData[idx + 3];
        if (alpha < 90) continue;

        // Slight organic jitter so the dot mosaic feels crafted, not a rigid spreadsheet grid
        const jitterX = (Math.sin(px * 12.9898 + py * 78.233) * 0.5) * step * scale * 0.45;
        const jitterY = (Math.cos(px * 39.346 + py * 11.135) * 0.5) * step * scale * 0.45;

        const homeX = offsetX + px * scale + jitterX;
        const homeY = offsetY + py * scale + jitterY;

        // Start slightly dispersed from center for a smooth assemble-in effect
        const angle = Math.atan2(homeY - this.height * 0.5, homeX - this.width * 0.5);
        const burst = this.reducedMotion ? 0 : 28 + ((px * 7 + py * 13) % 60);

        const hash = Math.abs(Math.sin(px * 4.13 + py * 9.71));
        const baseRadius = (this.width < 640 ? 1.3 : 1.5) + hash * (this.width < 640 ? 1.8 : 2.3);
        const colorIndex = Math.floor(hash * DARK_PALETTE.length) % DARK_PALETTE.length;

        nextParticles.push({
          homeX,
          homeY,
          x: homeX + Math.cos(angle) * burst,
          y: homeY + Math.sin(angle) * burst,
          vx: 0,
          vy: 0,
          baseRadius,
          radius: baseRadius,
          colorIndex,
          phase: hash * Math.PI * 2,
          speed: 0.6 + hash * 0.9,
        });
      }
    }

    this.particles = nextParticles;
  }

  private startLoop(): void {
    const tick = () => {
      this.time += 0.016;
      this.drawFrame(this.time);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private drawFrame(t: number): void {
    const canvas = this.canvasRef().nativeElement;
    const ctx = canvas.getContext('2d');
    if (!ctx || this.width <= 0 || this.height <= 0) return;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    const palette = this.isDark() ? DARK_PALETTE : LIGHT_PALETTE;
    const mx = this.pointerX();
    const my = this.pointerY();
    const hasPointer = mx !== null && my !== null;
    const hoverRadius = this.width < 640 ? 95 : 135;
    const hoverRadiusSq = hoverRadius * hoverRadius;

    const baseAlpha = this.isDark() ? 0.88 : 0.78;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];

      if (!this.reducedMotion) {
        const driftX = Math.sin(t * p.speed + p.phase) * 1.4;
        const driftY = Math.cos(t * p.speed * 0.85 + p.phase) * 1.4;
        const targetX = p.homeX + driftX;
        const targetY = p.homeY + driftY;

        let targetRadius = p.baseRadius;

        if (hasPointer) {
          const dx = p.x - (mx as number);
          const dy = p.y - (my as number);
          const distSq = dx * dx + dy * dy;

          if (distSq < hoverRadiusSq && distSq > 0.001) {
            const dist = Math.sqrt(distSq);
            const force = (1 - dist / hoverRadius);
            const push = force * force * 6.5;
            // Radial push + subtle tangential swirl
            const nx = dx / dist;
            const ny = dy / dist;
            p.vx += (nx - ny * 0.35) * push;
            p.vy += (ny + nx * 0.35) * push;
            targetRadius = p.baseRadius * (1 + force * 0.85);
          }
        }

        // Spring back to home position
        p.vx += (targetX - p.x) * 0.065;
        p.vy += (targetY - p.y) * 0.065;
        p.vx *= 0.84;
        p.vy *= 0.84;
        p.x += p.vx;
        p.y += p.vy;
        p.radius += (targetRadius - p.radius) * 0.15;
      }

      ctx.globalAlpha = baseAlpha;
      ctx.fillStyle = palette[p.colorIndex];
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
