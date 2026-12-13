import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideHeart, LucideRefreshCw, LucideTriangleExclamationPoint, LucideX } from '@lucide/angular';
import { ModeToggleComponent } from '../../../../components/mode-toggle/mode-toggle.component';
import { LkBadge, type BadgeVariant } from '../../../../components/ui/badge';
import {
  LkBreadcrumb,
  LkBreadcrumbItem,
  LkBreadcrumbLink,
  LkBreadcrumbList,
  LkBreadcrumbPage,
  LkBreadcrumbSeparator,
} from '../../../../components/ui/breadcrumb';
import { LkSeparator } from '../../../../components/ui/separator';
import { LkSidebarTrigger } from '../../../../components/ui/sidebar';
import { LkSpinner } from '../../../../components/ui/spinner';
import { PwaUpdateService } from '../../../../services/pwa-update.service';

@Component({
  selector: 'app-chat-header',
  imports: [
    RouterLink,
    LucideHeart,
    LucideRefreshCw,
    LucideTriangleExclamationPoint,
    LucideX,
    ModeToggleComponent,
    LkBadge,
    LkBreadcrumb,
    LkBreadcrumbItem,
    LkBreadcrumbLink,
    LkBreadcrumbList,
    LkBreadcrumbPage,
    LkBreadcrumbSeparator,
    LkSeparator,
    LkSidebarTrigger,
    LkSpinner,
  ],
  template: `
    <header
      class="flex h-16 shrink-0 items-center gap-2 border-b border-border px-4 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12"
    >
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <lk-sidebar-trigger class="-ml-1" />
        <lk-separator orientation="vertical" class="mr-2 data-[orientation=vertical]:h-4" />
        <lk-breadcrumb class="min-w-0">
          <ol lkBreadcrumbList class="flex-nowrap">
            <li lkBreadcrumbItem class="hidden sm:inline-flex">
              <a lkBreadcrumbLink routerLink="/app/chat">BuddhiAI</a>
            </li>
            <li lkBreadcrumbSeparator class="hidden sm:inline-flex"></li>
            <li lkBreadcrumbItem class="min-w-0">
              <span lkBreadcrumbPage class="block max-w-44 truncate font-medium sm:max-w-xs">
                {{ threadTitle() }}
              </span>
            </li>
          </ol>
        </lk-breadcrumb>
      </div>
      <div class="ml-auto flex shrink-0 items-center gap-1.5">
        @if (pwaUpdate.showChangelog()) {
          <div
            lkBadge
            variant="default"
            data-slot="changelog-chip"
            class="h-7 gap-1 pl-2.5 pr-1 text-xs"
          >
            <a
              href="https://www.buddhilive.com/changelog/"
              target="_blank"
              rel="noopener noreferrer"
              class="rounded-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              (click)="pwaUpdate.dismissChangelog()"
            >
              View Changelog
            </a>
            <button
              type="button"
              aria-label="Dismiss changelog"
              class="inline-flex size-5 cursor-pointer items-center justify-center rounded-full hover:bg-primary-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              (click)="pwaUpdate.dismissChangelog()"
            >
              <svg lucideX class="size-3" aria-hidden="true" />
            </button>
          </div>
        }
        <button
          type="button"
          lkBadge
          [variant]="versionChipVariant()"
          class="h-7 cursor-pointer gap-1.5 px-2.5 text-xs hover:bg-accent hover:text-accent-foreground"
          [attr.aria-label]="versionChipAriaLabel()"
          [attr.title]="versionChipAriaLabel()"
          (click)="onVersionChipClick()"
        >
          @switch (pwaUpdate.status()) {
            @case ('checking') {
              <lk-spinner class="size-3" ariaLabel="Checking for updates" />
              <span>Checking update</span>
            }
            @case ('updating') {
              <lk-spinner class="size-3" ariaLabel="Updating application" />
              <span>Updating</span>
            }
            @case ('ready') {
              <svg lucideRefreshCw class="size-3 motion-safe:animate-pulse" aria-hidden="true" />
              <span>Update ready</span>
            }
            @case ('error') {
              <svg lucideTriangleExclamationPoint class="size-3 text-destructive" aria-hidden="true" />
              <span>Update failed</span>
            }
            @default {
              <span>v{{ pwaUpdate.version() }}</span>
            }
          }
        </button>
        <span class="sr-only" aria-live="polite">
          @if (pwaUpdate.status() !== 'idle') {
            {{ versionChipAriaLabel() }}
          }
        </span>
        <a
          href="https://github.com/sponsors/Buddhilive"
          target="_blank"
          rel="noopener noreferrer"
          lkBadge
          variant="outline"
          aria-label="Sponsor Buddhilive on GitHub"
          title="Sponsor Buddhilive"
          class="h-7 shrink-0 gap-1.5 px-2.5 text-xs transition-colors hover:border-primary/50 hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <svg lucideHeart class="size-3.5 text-[#c44a21] dark:text-[#f28749]" aria-hidden="true" />
          <span>Sponsor</span>
        </a>
        <app-mode-toggle />
      </div>
    </header>
  `,
})
export class ChatHeaderComponent {
  protected readonly pwaUpdate = inject(PwaUpdateService);
  readonly threadTitle = input.required<string>();

  protected readonly versionChipVariant = computed<BadgeVariant>(() =>
    this.pwaUpdate.status() === 'ready' ? 'default' : 'outline',
  );

  protected readonly versionChipAriaLabel = computed(() => {
    switch (this.pwaUpdate.status()) {
      case 'checking':
        return 'Checking for application updates';
      case 'updating':
        return 'Updating application';
      case 'ready':
        return 'Update ready. Activate to reload BuddhiAI';
      case 'error':
        return 'Update check failed. Activate to retry';
      case 'idle':
        return this.pwaUpdate.isEnabled
          ? `Application version ${this.pwaUpdate.version()}. Activate to check for updates`
          : `Application version ${this.pwaUpdate.version()}`;
    }
  });

  protected onVersionChipClick(): void {
    if (this.pwaUpdate.status() === 'ready') {
      this.pwaUpdate.reload();
      return;
    }
    void this.pwaUpdate.checkForUpdate();
  }
}
