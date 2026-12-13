import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideHeart, LucideMoon, LucideSun } from '@lucide/angular';
import { LkButton } from '../../components/ui/button';
import { LkIcon } from '../../components/ui/icon/icon';
import { ThemeService } from '../../services/theme.service';
import { LogoParticlesComponent } from './logo-particles.component';

@Component({
  selector: 'app-home-page',
  imports: [RouterLink, LkButton, LkIcon, LucideHeart, LogoParticlesComponent],
  host: {
    class: 'block min-h-dvh w-full bg-background text-foreground selection:bg-primary/25 selection:text-foreground',
  },
  template: `
    <a
      href="#main-content"
      class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:ring-2 focus:ring-primary"
    >
      Skip to main content
    </a>

    <!-- Top Navigation -->
    <header
      class="fixed inset-x-0 top-0 z-40 border-b border-border/60 bg-background/85 backdrop-blur-md"
    >
      <div class="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <a
          routerLink="/"
          class="flex min-h-11 items-center gap-2.5 rounded-md px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <img
            src="/assets/logo/logo-small.png"
            alt="BuddhiAI mark"
            class="size-8 rounded-lg object-contain"
          />
          <span class="text-base font-semibold tracking-tight">BuddhiAI</span>
        </a>

        <div class="flex items-center gap-2">
          <a
            href="https://github.com/sponsors/Buddhilive"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Sponsor Buddhilive on GitHub"
            title="Sponsor Buddhilive"
            class="hidden min-h-11 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:inline-flex"
          >
            <svg lucideHeart class="size-4 text-[#c44a21] dark:text-[#f28749]" aria-hidden="true" />
            <span>Sponsor</span>
          </a>

          <a
            href="https://github.com/Buddhilive/buddhi-ai"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="BuddhiAI GitHub repository"
            title="GitHub"
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-card text-foreground transition-colors hover:border-primary/50 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              class="size-4"
            >
              <path
                d="M12 1.27a11 11 0 0 0-3.48 21.46c.55.09.73-.24.73-.53v-1.85c-3.03.66-3.67-1.45-3.67-1.45-.5-1.26-1.21-1.6-1.21-1.6-.99-.68.07-.67.07-.67 1.09.08 1.67 1.12 1.67 1.12.97 1.66 2.54 1.18 3.16.9.1-.7.38-1.18.69-1.45-2.42-.27-4.96-1.21-4.96-5.39 0-1.19.42-2.16 1.12-2.92-.11-.28-.49-1.39.11-2.89 0 0 .92-.29 3 1.12a10.4 10.4 0 0 1 5.46 0c2.08-1.41 3-1.12 3-1.12.6 1.5.22 2.61.11 2.89.7.76 1.12 1.73 1.12 2.92 0 4.19-2.54 5.12-4.97 5.38.39.34.74 1.01.74 2.03v3.01c0 .29.18.63.74.53A11 11 0 0 0 12 1.27Z"
              />
            </svg>
          </a>

          <button
            type="button"
            (click)="toggleColorMode()"
            [attr.aria-label]="isDark() ? 'Switch to light theme' : 'Switch to dark theme'"
            [attr.aria-pressed]="isDark()"
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-card text-foreground transition-colors hover:border-primary/50 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <lk-icon [icon]="isDark() ? SunIcon : MoonIcon" class="size-4" aria-hidden="true" />
          </button>

          <a
            routerLink="/app/chat"
            lkButton
            size="sm"
            class="hidden min-h-11 px-4 sm:inline-flex"
          >
            Open Workspace
          </a>

          <button
            type="button"
            (click)="toggleMobileMenu()"
            [attr.aria-expanded]="mobileMenuOpen()"
            aria-controls="mobile-nav-panel"
            class="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary md:hidden"
          >
            {{ mobileMenuOpen() ? 'Close' : 'Menu' }}
          </button>
        </div>
      </div>

      @if (mobileMenuOpen()) {
        <nav
          id="mobile-nav-panel"
          aria-label="Mobile navigation"
          class="border-t border-border bg-background px-4 py-3 md:hidden"
        >
          <ul class="flex flex-col gap-1">
            <li>
              <a
                href="https://github.com/sponsors/Buddhilive"
                target="_blank"
                rel="noopener noreferrer"
                (click)="closeMobileMenu()"
                class="flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                Sponsor Buddhilive
              </a>
            </li>
            <li>
              <a
                href="https://github.com/Buddhilive/buddhi-ai"
                target="_blank"
                rel="noopener noreferrer"
                (click)="closeMobileMenu()"
                class="flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                GitHub
              </a>
            </li>
            <li class="pt-1">
              <a
                routerLink="/app/chat"
                (click)="closeMobileMenu()"
                lkButton
                class="min-h-11 w-full justify-center"
              >
                Open Workspace
              </a>
            </li>
          </ul>
        </nav>
      }
    </header>

    <main id="main-content">
      <!-- Full-Viewport Hero with Left Logo Particle Mosaic & Right Blended CTA -->
      <section
        aria-label="BuddhiAI launch hero"
        class="relative flex min-h-dvh w-full items-center overflow-hidden px-4 pt-20 pb-12 sm:px-6"
      >
        <!-- Tonal Theme Color Gradient Aura -->
        <div
          aria-hidden="true"
          class="pointer-events-none absolute inset-0"
          [style.background]="heroGradient()"
        ></div>

        <div class="relative z-10 mx-auto grid w-full max-w-6xl items-center gap-8 lg:grid-cols-12 lg:gap-12">
          <!-- Left: Interactive Logo Particle Canvas -->
          <div
            (pointermove)="onHeroPointerMove($event)"
            (pointerleave)="onHeroPointerLeave()"
            class="relative h-[300px] w-full sm:h-[400px] lg:col-span-6 lg:h-[520px]"
          >
            <app-logo-particles
              [isDark]="isDark()"
              [pointerX]="pointerX()"
              [pointerY]="pointerY()"
            />
          </div>

          <!-- Right: Blended CTA Section (no card background) -->
          <div
            class="flex flex-col items-center text-center lg:col-span-6 lg:items-start lg:text-left"
          >
            <p class="font-mono text-xs font-medium uppercase tracking-widest text-[#a83b16] dark:text-[#f28749]">
              100% Browser-Local AI Platform
            </p>

            <h1
              class="mt-3 text-4xl font-bold tracking-tight text-foreground sm:text-5xl md:text-6xl"
            >
              BuddhiAI
            </h1>

            <p class="mt-4 max-w-lg text-base leading-relaxed text-foreground/90 sm:text-lg">
              Private language inference, in-browser RAG, source traceability, and prose
              humanization. Everything runs inside your browser tab with zero server round-trips.
            </p>

            <div class="mt-7 flex flex-wrap items-center justify-center gap-4 lg:justify-start">
              <a
                routerLink="/app/chat"
                lkButton
                size="lg"
                data-testid="open-chat-link"
                class="min-h-12 rounded-xl bg-gradient-to-r from-[#c44a21] via-[#b8431c] to-[#9e3514] px-7 text-base font-semibold text-white shadow-md transition-transform hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                Launch BuddhiAI
              </a>

              <a
                href="https://www.buddhilive.com/docs/"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex min-h-12 items-center rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                View Docs
              </a>
            </div>
          </div>
        </div>
      </section>

      <!-- Section 1: Asymmetric Split — Browser-Native Architecture -->
      <section
        id="architecture"
        class="mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-24"
      >
        <div class="grid items-start gap-10 lg:grid-cols-12 lg:gap-12">
          <div class="lg:col-span-5">
            <p class="font-mono text-xs font-medium uppercase tracking-widest text-[#a83b16] dark:text-[#f28749]">
              Zero-Backend Runtime
            </p>
            <h2 class="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
              Built for WebGPU and WebAssembly, not cloud queues.
            </h2>
            <p class="mt-4 text-base leading-relaxed text-muted-foreground">
              Your prompts, PDFs, and embeddings never leave your device. BuddhiAI compiles the
              inference engine, vector database, and document parser directly into your browser
              session.
            </p>
            <div class="mt-6">
              <a
                routerLink="/app/models"
                class="inline-flex min-h-11 items-center rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                Browse Local Models
              </a>
            </div>
          </div>

          <div class="flex flex-col gap-4 lg:col-span-7">
            <div
              class="rounded-xl border border-primary/25 bg-gradient-to-br from-primary/12 via-card to-card p-6"
            >
              <div class="flex flex-wrap items-baseline justify-between gap-2">
                <h3 class="text-lg font-semibold text-foreground">On-Device Inference</h3>
                <span class="font-mono text-xs text-[#a83b16] dark:text-[#f28749]">LiteRT-LM + WebGPU</span>
              </div>
              <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
                Quantized language models execute directly on your GPU and CPU inside the browser,
                eliminating API keys, rate limits, and network latency.
              </p>
            </div>

            <div class="rounded-xl border border-border bg-card p-6">
              <div class="flex flex-wrap items-baseline justify-between gap-2">
                <h3 class="text-lg font-semibold text-foreground">Client-Side Document Parsing</h3>
                <span class="font-mono text-xs text-muted-foreground">edgeparse-wasm</span>
              </div>
              <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
                Ingest research papers, markdown notes, and structured text inside a WebAssembly
                worker without uploading files to external storage.
              </p>
            </div>

            <div class="rounded-xl border border-border bg-card p-6">
              <div class="flex flex-wrap items-baseline justify-between gap-2">
                <h3 class="text-lg font-semibold text-foreground">Persistent Local Storage</h3>
                <span class="font-mono text-xs text-muted-foreground">IndexedDB / OPFS</span>
              </div>
              <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
                Conversations, cached model weights, and vector indexes stay inside your browser
                profile so you can resume offline at any time.
              </p>
            </div>
          </div>
        </div>
      </section>

      <!-- Section 2: Full-Width Tonal Band — In-Browser RAG -->
      <section
        id="rag"
        class="border-y border-border/70 bg-gradient-to-b from-primary/8 via-background to-background py-16 md:py-24"
      >
        <div class="mx-auto max-w-6xl px-4 sm:px-6">
          <div class="max-w-2xl">
            <p class="font-mono text-xs font-medium uppercase tracking-widest text-[#a83b16] dark:text-[#f28749]">
              In-Browser RAG
            </p>
            <h2 class="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
              Postgres and pgvector, running inside your browser tab.
            </h2>
            <p class="mt-4 text-base leading-relaxed text-muted-foreground">
              Instead of shipping your private library to a remote vector cloud, BuddhiAI runs
              PGlite with the pgvector extension locally. Documents are chunked, embedded, and
              indexed on your machine for instant semantic retrieval.
            </p>
          </div>

          <div class="mt-10 grid gap-6 md:grid-cols-2">
            <div class="rounded-xl border border-border bg-card p-6 sm:p-8">
              <h3 class="text-xl font-semibold text-foreground">Local Ingestion Pipeline</h3>
              <p class="mt-3 text-sm leading-relaxed text-muted-foreground">
                Drop PDFs or text files into your Knowledge Base. A dedicated Web Worker extracts
                clean text, splits sections into overlapping chunks, and computes vector
                embeddings without blocking the interface.
              </p>
              <div class="mt-6">
                <a
                  routerLink="/app/knowledge-base"
                  class="inline-flex min-h-11 items-center rounded-md border border-primary/40 bg-primary/10 px-4 text-sm font-medium text-foreground transition-colors hover:bg-primary/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  Open Knowledge Base
                </a>
              </div>
            </div>

            <div class="rounded-xl border border-border bg-card p-6 sm:p-8">
              <h3 class="text-xl font-semibold text-foreground">Hybrid Retrieval Before Generation</h3>
              <p class="mt-3 text-sm leading-relaxed text-muted-foreground">
                When you ask a question, PGlite queries your local vector index to surface the most
                relevant passages and feeds them straight into the local model context window.
              </p>
              <dl class="mt-6 grid grid-cols-2 gap-4 border-t border-border pt-4 text-xs">
                <div>
                  <dt class="font-mono text-muted-foreground">Vector Engine</dt>
                  <dd class="mt-1 font-medium text-foreground">PGlite + pgvector</dd>
                </div>
                <div>
                  <dt class="font-mono text-muted-foreground">Data Residency</dt>
                  <dd class="mt-1 font-medium text-foreground">100% On-Device</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </section>

      <!-- Section 3: Staggered Capabilities — Traceability & Humanizer -->
      <section
        id="capabilities"
        class="mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-24"
      >
        <div class="flex flex-col gap-12">
          <!-- Traceability -->
          <div class="grid items-center gap-8 lg:grid-cols-12">
            <div class="lg:col-span-6">
              <p class="font-mono text-xs font-medium uppercase tracking-widest text-[#a83b16] dark:text-[#f28749]">
                Source Traceability
              </p>
              <h2 class="mt-3 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                Verify every claim against its exact source chunk.
              </h2>
              <p class="mt-4 text-base leading-relaxed text-muted-foreground">
                Generated summaries and answers stay grounded in your ingested documents. Inspect
                the retrieved passages, document titles, and chunk references behind each response
                so nothing is a black box.
              </p>
            </div>

            <div
              class="rounded-xl border border-primary/25 bg-gradient-to-tr from-primary/10 via-card to-card p-6 lg:col-span-6"
            >
              <div class="flex items-center justify-between border-b border-border pb-3">
                <span class="font-mono text-xs font-medium text-foreground">
                  Grounded Citation Trace
                </span>
                <span class="font-mono text-xs text-[#a83b16] dark:text-[#f28749]">Local Chunk Match</span>
              </div>
              <p class="mt-4 text-sm leading-relaxed text-foreground">
                "Client-side vector search resolves retrieved passages before inference begins,
                preserving source boundaries."
              </p>
              <div class="mt-4 rounded-lg border border-border bg-background/80 p-3 text-xs">
                <p class="font-mono text-[#a83b16] dark:text-[#f28749]">Source: local-rag-architecture.pdf</p>
                <p class="mt-1 text-muted-foreground">
                  Section 3.2, Chunk #14: Embeddings are indexed inside PGlite pgvector within the
                  browser worker.
                </p>
              </div>
            </div>
          </div>

          <!-- Humanizer -->
          <div class="grid items-center gap-8 lg:grid-cols-12">
            <div
              class="order-2 rounded-xl border border-border bg-card p-6 lg:order-1 lg:col-span-6"
            >
              <div class="flex items-center justify-between border-b border-border pb-3">
                <span class="font-mono text-xs font-medium text-foreground">
                  Local Prose Humanizer
                </span>
                <span class="font-mono text-xs text-muted-foreground">On-Device Rewrite</span>
              </div>
              <div class="mt-4 grid gap-3 sm:grid-cols-2">
                <div class="rounded-lg border border-border bg-background p-3">
                  <p class="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                    Draft
                  </p>
                  <p class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    "This system facilitates the execution of retrieval tasks in an optimized
                    manner."
                  </p>
                </div>
                <div class="rounded-lg border border-primary/35 bg-primary/8 p-3">
                  <p class="font-mono text-[11px] uppercase tracking-wider text-[#a83b16] dark:text-[#f28749]">
                    Humanized
                  </p>
                  <p class="mt-1.5 text-xs leading-relaxed text-foreground">
                    "The workspace searches your local documents and cites the matching paragraphs."
                  </p>
                </div>
              </div>
            </div>

            <div class="order-1 lg:order-2 lg:col-span-6">
              <p class="font-mono text-xs font-medium uppercase tracking-widest text-[#a83b16] dark:text-[#f28749]">
                Humanizer
              </p>
              <h2 class="mt-3 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                Turn stiff machine drafts into clear, natural writing.
              </h2>
              <p class="mt-4 text-base leading-relaxed text-muted-foreground">
                Academic writing and research notes should read like you wrote them. Use the
                built-in humanizer to strip repetitive phrasing, tighten tone, and keep your
                personal voice, all processed locally in your browser.
              </p>
            </div>
          </div>
        </div>
      </section>

      <!-- Section 4: Local Tech Stack Strip -->
      <section
        id="tech-stack"
        aria-labelledby="tech-stack-heading"
        class="border-t border-border/70 bg-card/30 py-14 md:py-20"
      >
        <div class="mx-auto max-w-6xl px-4 sm:px-6">
          <div class="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div>
              <p class="font-mono text-xs font-medium uppercase tracking-widest text-[#a83b16] dark:text-[#f28749]">
                Tech Stack
              </p>
              <h2
                id="tech-stack-heading"
                class="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl"
              >
                Powered by open, browser-native runtimes.
              </h2>
            </div>
            <p class="max-w-md text-sm leading-relaxed text-muted-foreground">
              Five core technologies power local inference, vector storage, and client-side
              rendering without external APIs.
            </p>
          </div>

          <ul class="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            @for (item of techStack; track item.name) {
              <li
                class="flex items-center gap-3.5 rounded-xl border border-border bg-card p-4 lg:flex-col lg:items-start lg:gap-3 lg:p-5"
              >
                <img
                  [src]="item.logo"
                  [alt]="item.name + ' mark'"
                  width="40"
                  height="40"
                  loading="lazy"
                  class="size-10 shrink-0 rounded-lg object-contain"
                />
                <div class="min-w-0">
                  <h3 class="text-sm font-semibold text-foreground">{{ item.name }}</h3>
                  <p class="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    {{ item.role }}
                  </p>
                </div>
              </li>
            }
          </ul>
        </div>
      </section>

      <!-- Closing Launch Band -->
      <section class="mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-24">
        <div
          class="flex flex-col items-start justify-between gap-6 rounded-2xl border border-primary/30 bg-gradient-to-r from-primary/15 via-primary/8 to-card p-8 sm:flex-row sm:items-center sm:p-10"
        >
          <div class="max-w-xl">
            <h2 class="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Start working with your own private AI workspace.
            </h2>
            <p class="mt-2 text-sm leading-relaxed text-muted-foreground sm:text-base">
              No account creation, no cloud uploads. Open the workspace and load a local model
              directly in your browser.
            </p>
          </div>
          <a
            routerLink="/app/chat"
            lkButton
            size="lg"
            class="min-h-12 shrink-0 rounded-xl bg-gradient-to-r from-[#c44a21] to-[#9e3514] px-6 text-white shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            Launch BuddhiAI
          </a>
        </div>
      </section>

      <!-- Open Source Sponsorship -->
      <section
        id="sponsor"
        aria-labelledby="sponsor-heading"
        class="border-t border-border/70 bg-muted/20 py-14 md:py-20"
      >
        <div class="mx-auto max-w-6xl px-4 sm:px-6">
          <div
            class="flex flex-col items-start justify-between gap-6 rounded-2xl border border-border bg-card p-8 sm:flex-row sm:items-center sm:p-10"
          >
            <div class="max-w-xl">
              <p
                class="font-mono text-xs font-medium uppercase tracking-widest text-[#a83b16] dark:text-[#f28749]"
              >
                Support Open Source
              </p>
              <h2
                id="sponsor-heading"
                class="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl"
              >
                Help keep BuddhiAI free and browser-local.
              </h2>
              <p class="mt-2 text-sm leading-relaxed text-muted-foreground sm:text-base">
                BuddhiAI is built in the open with zero cloud lock-in or telemetry. If it helps your
                research or daily workflow, consider sponsoring ongoing development on GitHub.
              </p>
            </div>

            <a
              href="https://github.com/sponsors/Buddhilive"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-primary/40 bg-background px-6 text-sm font-medium text-foreground transition-colors hover:border-primary/70 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <svg lucideHeart class="size-4 text-[#c44a21] dark:text-[#f28749]" aria-hidden="true" />
              <span>Sponsor on GitHub</span>
            </a>
          </div>
        </div>
      </section>
    </main>

    <!-- Compact Footer -->
    <footer class="border-t border-border bg-background/95">
      <div
        class="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:px-6"
      >
        <div class="flex items-center gap-2.5">
          <img
            src="/assets/logo/logo-small.png"
            alt="BuddhiAI mark"
            class="size-6 rounded object-contain"
          />
          <span class="font-medium text-foreground">BuddhiAI</span>
          <span>Browser-Local AI &amp; RAG Platform</span>
        </div>

        <p class="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
          <span>&copy; {{ currentYear }} Powered by</span>
          <a
            href="https://www.buddhilive.com"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex min-h-11 items-center font-medium text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            BuddhiAI
          </a>
        </p>
      </div>
    </footer>
  `,
})
export class HomePageComponent {
  private readonly themeService = inject(ThemeService);

  protected readonly SunIcon = LucideSun;
  protected readonly MoonIcon = LucideMoon;

  readonly isDark = computed(() => this.themeService.resolvedMode() === 'dark');
  readonly currentYear = new Date().getFullYear();
  readonly mobileMenuOpen = signal(false);
  readonly pointerX = signal<number | null>(null);
  readonly pointerY = signal<number | null>(null);

  readonly techStack = [
    {
      name: 'Angular',
      logo: '/assets/vendors/angular.png',
      role: 'Client-side web framework',
    },
    {
      name: 'Chrome Built-in AI',
      logo: '/assets/vendors/chrome.png',
      role: 'On-device browser AI APIs',
    },
    {
      name: 'Gemma',
      logo: '/assets/vendors/gemma.png',
      role: 'Local open-weights language model',
    },
    {
      name: 'LiteRT LM',
      logo: '/assets/vendors/litert.png',
      role: 'WebGPU & WebAssembly runtime',
    },
    {
      name: 'PGlite',
      logo: '/assets/vendors/pglite.png',
      role: 'In-browser PostgreSQL & pgvector',
    },
  ] as const;

  readonly heroGradient = computed(() =>
    this.isDark()
      ? 'radial-gradient(circle at 50% 45%, rgba(217, 95, 54, 0.24) 0%, rgba(184, 67, 28, 0.10) 38%, transparent 72%)'
      : 'radial-gradient(circle at 50% 45%, rgba(217, 95, 54, 0.18) 0%, rgba(242, 135, 73, 0.08) 40%, transparent 72%)',
  );

  toggleColorMode(): void {
    this.themeService.setMode(this.isDark() ? 'light' : 'dark');
  }

  toggleMobileMenu(): void {
    this.mobileMenuOpen.update((open) => !open);
  }

  closeMobileMenu(): void {
    this.mobileMenuOpen.set(false);
  }

  onHeroPointerMove(event: PointerEvent): void {
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    this.pointerX.set(event.clientX - rect.left);
    this.pointerY.set(event.clientY - rect.top);
  }

  onHeroPointerLeave(): void {
    this.pointerX.set(null);
    this.pointerY.set(null);
  }
}
