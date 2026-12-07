import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  DownloadIcon,
  LucideAngularModule,
  MessageSquarePlusIcon,
  RotateCcwIcon,
} from 'lucide-angular';
import {
  LkBreadcrumb,
  LkBreadcrumbItem,
  LkBreadcrumbLink,
  LkBreadcrumbList,
  LkBreadcrumbPage,
  LkBreadcrumbSeparator,
} from '../../../../components/ui/breadcrumb';
import { LkButton } from '../../../../components/ui/button';
import { LkSeparator } from '../../../../components/ui/separator';
import { LkSidebarTrigger } from '../../../../components/ui/sidebar';

@Component({
  selector: 'app-chat-header',
  imports: [
    RouterLink,
    LucideAngularModule,
    LkBreadcrumb,
    LkBreadcrumbItem,
    LkBreadcrumbLink,
    LkBreadcrumbList,
    LkBreadcrumbPage,
    LkBreadcrumbSeparator,
    LkButton,
    LkSeparator,
    LkSidebarTrigger,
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
              <a lkBreadcrumbLink routerLink="/">buddhi-ai</a>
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
        <button
          lkButton
          variant="ghost"
          size="sm"
          type="button"
          class="gap-1.5 whitespace-nowrap"
          (click)="newChat.emit()"
        >
          <lucide-icon [img]="MessageSquarePlusIcon" class="size-3.5" aria-hidden="true" />
          <span class="hidden sm:inline">New chat</span>
        </button>
        <button
          lkButton
          variant="ghost"
          size="sm"
          type="button"
          class="gap-1.5 whitespace-nowrap"
          [disabled]="!hasMessages()"
          (click)="exportChat.emit()"
        >
          <lucide-icon [img]="DownloadIcon" class="size-3.5" aria-hidden="true" />
          <span class="hidden md:inline">Export</span>
        </button>
        <button
          lkButton
          variant="ghost"
          size="sm"
          type="button"
          class="gap-1.5 whitespace-nowrap text-muted-foreground hover:text-foreground"
          [disabled]="!hasMessages()"
          (click)="clearChat.emit()"
        >
          <lucide-icon [img]="RotateCcwIcon" class="size-3.5" aria-hidden="true" />
          <span class="hidden md:inline">Clear</span>
        </button>
      </div>
    </header>
  `,
})
export class ChatHeaderComponent {
  readonly threadTitle = input.required<string>();
  readonly hasMessages = input.required<boolean>();

  readonly newChat = output<void>();
  readonly exportChat = output<void>();
  readonly clearChat = output<void>();

  protected readonly MessageSquarePlusIcon = MessageSquarePlusIcon;
  protected readonly DownloadIcon = DownloadIcon;
  protected readonly RotateCcwIcon = RotateCcwIcon;
}
