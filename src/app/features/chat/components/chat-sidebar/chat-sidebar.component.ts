import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { SettingsService } from '../../../../services/settings.service';
import {
  LucideArchive,
  LucideBarChart3,
  LucideBookOpen,
  LucideBrain,
  LucideChevronsUpDown,
  LucideCpu,
  LucideDatabase,
  LucideDownload,
  LucideFactory,
  LucideGraduationCap,
  LucideHistory,
  LucideMessageCircle,
  LucideMessageSquare,
  LucideMoreHorizontal,
  LucidePencil,
  LucidePlus,
  LucidePlusCircle,
  LucideSettings,
  LucideSlidersHorizontal,
  LucideTrash2,
} from '@lucide/angular';
import { LkAvatar, LkAvatarFallback } from '../../../../components/ui/avatar';
import {
  LkDropdownMenuContent,
  LkDropdownMenuItem,
  LkDropdownMenuLabel,
  LkDropdownMenuSeparator,
  // LkDropdownMenuShortcut,
  LkDropdownMenuTrigger,
} from '../../../../components/ui/dropdown-menu';
import { LkIcon } from '../../../../components/ui/icon/icon';
import {
  LkSidebar,
  LkSidebarContent,
  LkSidebarFooter,
  LkSidebarGroup,
  LkSidebarGroupAction,
  LkSidebarGroupLabel,
  LkSidebarHeader,
  LkSidebarMenu,
  LkSidebarMenuAction,
  LkSidebarMenuButton,
  LkSidebarMenuItem,
  LkSidebarRail,
} from '../../../../components/ui/sidebar';
import type { ChatThread } from '../../chat.models';

@Component({
  selector: 'app-chat-sidebar',
  imports: [
    RouterLink,
    RouterLinkActive,
    LkAvatar,
    LkAvatarFallback,
    LkDropdownMenuContent,
    LkDropdownMenuItem,
    LkDropdownMenuLabel,
    LkDropdownMenuSeparator,
    // LkDropdownMenuShortcut,
    LkDropdownMenuTrigger,
    LkIcon,
    LkSidebar,
    LkSidebarContent,
    LkSidebarFooter,
    LkSidebarGroup,
    LkSidebarGroupAction,
    LkSidebarGroupLabel,
    LkSidebarHeader,
    LkSidebarMenu,
    LkSidebarMenuAction,
    LkSidebarMenuButton,
    LkSidebarMenuItem,
    LkSidebarRail,
  ],
  template: `
    <lk-sidebar
      collapsible="icon"
      ariaLabel="BuddhiAI navigation and conversation history"
    >
      <lk-sidebar-header>
        <ul lkSidebarMenu>
          <li lkSidebarMenuItem>
            <!--
              Header dropdown trigger disabled for now; will be used later.
              [lkDropdownMenuTrigger]="workspaceMenu"
            -->
            <a
              routerLink="/"
              aria-label="BuddhiAI home"
              class="flex h-12 w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sidebar-ring group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-0!"
            >
              <img
                src="/assets/logo/logo-small.png"
                alt="BuddhiAI logo"
                class="size-8 shrink-0 rounded-lg object-contain"
              />
              <div class="grid flex-1 text-left text-sm leading-tight">
                <span class="truncate font-medium">BuddhiAI</span>
                <span class="truncate text-xs text-muted-foreground">Web AI Platform</span>
              </div>
              <!-- <lk-icon [icon]="ChevronsIcon" class="ml-auto size-4" /> -->
            </a>
            <!--
            <ng-template #workspaceMenu>
              <lk-dropdown-menu-content class="min-w-56 rounded-lg">
                <lk-dropdown-menu-label class="text-xs text-muted-foreground">
                  Workspace
                </lk-dropdown-menu-label>
                <a
                  lkDropdownMenuItem
                  routerLink="/app/chat"
                  class="gap-2 p-2"
                  (click)="navigateHome.emit()"
                >
                  <div class="flex size-6 items-center justify-center rounded-md border">
                    <lk-icon [icon]="MessageSquareIcon" class="size-3.5 shrink-0" />
                  </div>
                  <span>Chat Workspace</span>
                  <span lkDropdownMenuShortcut>⌘1</span>
                </a>
                <lk-dropdown-menu-separator />
                <button
                  type="button"
                  lkDropdownMenuItem
                  class="gap-2 p-2"
                  (click)="newChat.emit()"
                >
                  <div
                    class="flex size-6 items-center justify-center rounded-md border bg-transparent"
                  >
                    <lk-icon [icon]="PlusIcon" class="size-4" />
                  </div>
                  <span class="font-medium text-muted-foreground">New conversation</span>
                </button>
              </lk-dropdown-menu-content>
            </ng-template>
            -->
          </li>
        </ul>
      </lk-sidebar-header>

      <lk-sidebar-content>
        <lk-sidebar-group>
          <ul lkSidebarMenu>
            <li lkSidebarMenuItem>
              <button
                lkSidebarMenuButton
                type="button"
                tooltip="New"
                class="bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
                (click)="newChat.emit()"
              >
                <lk-icon [icon]="PlusCircleIcon" class="size-4" />
                <span>New</span>
              </button>
            </li>
            <li lkSidebarMenuItem>
              <a
                lkSidebarMenuButton
                routerLink="/app/models"
                routerLinkActive="bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                #modelsLink="routerLinkActive"
                [isActive]="modelsLink.isActive"
                [attr.aria-current]="modelsLink.isActive ? 'page' : null"
                tooltip="Models"
                (click)="navigateHome.emit()"
              >
                <lk-icon [icon]="CpuIcon" class="size-4" />
                <span>Models</span>
              </a>
            </li>
            <li lkSidebarMenuItem>
              <a
                lkSidebarMenuButton
                routerLink="/app/knowledge-base"
                routerLinkActive="bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                #kbLink="routerLinkActive"
                [isActive]="kbLink.isActive"
                [attr.aria-current]="kbLink.isActive ? 'page' : null"
                tooltip="Knowledge Base"
                (click)="navigateHome.emit()"
              >
                <lk-icon [icon]="DatabaseIcon" class="size-4" />
                <span>Knowledge Base</span>
              </a>
            </li>
            <li lkSidebarMenuItem data-testid="sidebar-classroom-item">
              <a
                lkSidebarMenuButton
                routerLink="/app/classroom"
                routerLinkActive="bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                #classroomLink="routerLinkActive"
                [isActive]="classroomLink.isActive"
                [attr.aria-current]="classroomLink.isActive ? 'page' : null"
                tooltip="Classroom"
                (click)="navigateHome.emit()"
              >
                <lk-icon [icon]="GraduationCapIcon" class="size-4" />
                <span>Classroom</span>
              </a>
            </li>
            @if (settings.experimentalSoftwareFactory()) {
              <li lkSidebarMenuItem data-testid="sidebar-factory-item">
                <a
                  lkSidebarMenuButton
                  routerLink="/app/factory"
                  routerLinkActive="bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                  #factoryLink="routerLinkActive"
                  [isActive]="factoryLink.isActive"
                  [attr.aria-current]="factoryLink.isActive ? 'page' : null"
                  tooltip="Software Factory"
                  (click)="navigateHome.emit()"
                >
                  <lk-icon [icon]="FactoryIcon" class="size-4" />
                  <span>Software Factory</span>
                </a>
              </li>
            }
            <li lkSidebarMenuItem>
              <a
                lkSidebarMenuButton
                routerLink="/app/customizations"
                routerLinkActive="bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                #customizationsLink="routerLinkActive"
                [isActive]="customizationsLink.isActive"
                [attr.aria-current]="customizationsLink.isActive ? 'page' : null"
                tooltip="Customizations"
                (click)="navigateHome.emit()"
              >
                <lk-icon [icon]="SlidersIcon" class="size-4" />
                <span>Customizations</span>
              </a>
            </li>
          </ul>
        </lk-sidebar-group>

        <lk-sidebar-group class="group-data-[collapsible=icon]:hidden">
          <lk-sidebar-group-label>Conversations</lk-sidebar-group-label>
          <button
            lkSidebarGroupAction
            type="button"
            aria-label="New conversation"
            title="New conversation"
            (click)="newChat.emit()"
          >
            <lk-icon [icon]="PlusIcon" class="size-4" />
            <span class="sr-only">New conversation</span>
          </button>
          <ul lkSidebarMenu>
            @for (thread of recentThreads(); track thread.id) {
              <li lkSidebarMenuItem>
                <button
                  lkSidebarMenuButton
                  type="button"
                  [isActive]="activeThreadId() === thread.id"
                  (click)="selectThread.emit(thread.id)"
                >
                  <lk-icon
                    [icon]="thread.mode === 'research' ? BookOpenIcon : MessageCircleIcon"
                    class="size-4 opacity-70"
                  />
                  <span class="truncate">{{ thread.title }}</span>
                </button>
                <button
                  lkSidebarMenuAction
                  [showOnHover]="true"
                  type="button"
                  [lkDropdownMenuTrigger]="threadMenu"
                  aria-label="Conversation options"
                >
                  <lk-icon [icon]="MoreIcon" class="size-4" />
                  <span class="sr-only">Conversation options</span>
                </button>
                <ng-template #threadMenu>
                  <lk-dropdown-menu-content class="w-44 rounded-lg">
                    <button
                      type="button"
                      lkDropdownMenuItem
                      (click)="selectThread.emit(thread.id)"
                    >
                      <lk-icon [icon]="MessageSquareIcon" class="size-4 text-muted-foreground" />
                      <span>Open Chat</span>
                    </button>
                    <button
                      type="button"
                      lkDropdownMenuItem
                      (click)="onRenameClick($event, thread)"
                    >
                      <lk-icon [icon]="PencilIcon" class="size-4 text-muted-foreground" />
                      <span>Rename</span>
                    </button>
                    <button
                      type="button"
                      lkDropdownMenuItem
                      (click)="exportThread.emit(thread.id)"
                    >
                      <lk-icon [icon]="DownloadIcon" class="size-4 text-muted-foreground" />
                      <span>Export Markdown</span>
                    </button>
                    <lk-dropdown-menu-separator />
                    <button
                      type="button"
                      lkDropdownMenuItem
                      variant="destructive"
                      (click)="onDeleteClick($event, thread)"
                    >
                      <lk-icon [icon]="Trash2Icon" class="size-4" />
                      <span>Delete</span>
                    </button>
                  </lk-dropdown-menu-content>
                </ng-template>
              </li>
            }
          </ul>
          @if (hasMoreThreads()) {
            <ul lkSidebarMenu class="mt-1">
              <li lkSidebarMenuItem>
                <a
                  lkSidebarMenuButton
                  routerLink="/app/history"
                  (click)="navigateHome.emit()"
                  class="text-muted-foreground hover:text-foreground"
                >
                  <lk-icon [icon]="HistoryIcon" class="size-4" />
                  <span>View more</span>
                </a>
              </li>
            </ul>
          }
        </lk-sidebar-group>
      </lk-sidebar-content>

      <lk-sidebar-footer>
        <ul lkSidebarMenu>
          <li lkSidebarMenuItem>
            <button
              lkSidebarMenuButton
              size="lg"
              type="button"
              [lkDropdownMenuTrigger]="footerMenu"
              class="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <lk-avatar class="size-8 rounded-lg">
                <lk-avatar-fallback class="rounded-lg">BA</lk-avatar-fallback>
              </lk-avatar>
              <div class="grid flex-1 text-left text-sm leading-tight">
                <span class="truncate font-medium">BuddhiAI</span>
                <span class="truncate text-xs text-muted-foreground">On-device mode</span>
              </div>
              <lk-icon [icon]="ChevronsIcon" class="ml-auto size-4" />
            </button>
            <ng-template #footerMenu>
              <lk-dropdown-menu-content class="min-w-56 rounded-lg">
                <lk-dropdown-menu-label class="p-0 font-normal">
                  <div class="flex items-center gap-2 px-2 py-1.5 text-left text-sm">
                    <lk-avatar class="size-8 rounded-lg">
                      <lk-avatar-fallback class="rounded-lg">BA</lk-avatar-fallback>
                    </lk-avatar>
                    <div class="grid flex-1 text-left text-sm leading-tight">
                      <span class="truncate font-medium">BuddhiAI</span>
                      <span class="truncate text-xs text-muted-foreground">On-device mode</span>
                    </div>
                  </div>
                </lk-dropdown-menu-label>
                <lk-dropdown-menu-separator />
                <a
                  lkDropdownMenuItem
                  routerLink="/app/system-info"
                  routerLinkActive="bg-accent text-accent-foreground font-medium"
                  #systemInfoLink="routerLinkActive"
                  [attr.aria-current]="systemInfoLink.isActive ? 'page' : null"
                  data-testid="sidebar-system-info-link"
                >
                  <lk-icon [icon]="CpuIcon" class="size-4 text-muted-foreground" />
                  <span>System Info</span>
                </a>
                <a
                  lkDropdownMenuItem
                  routerLink="/app/usage"
                  routerLinkActive="bg-accent text-accent-foreground font-medium"
                  #usageLink="routerLinkActive"
                  [attr.aria-current]="usageLink.isActive ? 'page' : null"
                  data-testid="sidebar-usage-link"
                >
                  <lk-icon [icon]="BarChart3Icon" class="size-4 text-muted-foreground" />
                  <span>Usage</span>
                </a>
                <a
                  lkDropdownMenuItem
                  routerLink="/app/memory"
                  routerLinkActive="bg-accent text-accent-foreground font-medium"
                  #memoryLink="routerLinkActive"
                  [attr.aria-current]="memoryLink.isActive ? 'page' : null"
                  data-testid="sidebar-memory-link"
                >
                  <lk-icon [icon]="BrainIcon" class="size-4 text-muted-foreground" />
                  <span>Memory</span>
                </a>
                <a
                  lkDropdownMenuItem
                  routerLink="/app/settings"
                  routerLinkActive="bg-accent text-accent-foreground font-medium"
                  #settingsLink="routerLinkActive"
                  [attr.aria-current]="settingsLink.isActive ? 'page' : null"
                  data-testid="sidebar-settings-link"
                >
                  <lk-icon [icon]="SettingsIcon" class="size-4 text-muted-foreground" />
                  <span>Settings</span>
                </a>
                <a
                  lkDropdownMenuItem
                  routerLink="/app/backup"
                  routerLinkActive="bg-accent text-accent-foreground font-medium"
                  #backupLink="routerLinkActive"
                  [attr.aria-current]="backupLink.isActive ? 'page' : null"
                  data-testid="sidebar-backup-link"
                >
                  <lk-icon [icon]="ArchiveIcon" class="size-4 text-muted-foreground" />
                  <span>Backup &amp; Restore</span>
                </a>
              </lk-dropdown-menu-content>
            </ng-template>
          </li>
        </ul>
      </lk-sidebar-footer>
      <button lkSidebarRail aria-label="Toggle sidebar"></button>
    </lk-sidebar>
  `,
})
export class ChatSidebarComponent {
  protected readonly settings = inject(SettingsService);

  readonly threads = input.required<readonly ChatThread[]>();
  readonly totalThreadCount = input<number>(0);
  readonly activeThreadId = input<string | null>(null);

  readonly recentThreads = computed(() => this.threads().slice(0, 12));
  readonly hasMoreThreads = computed(
    () => Math.max(this.totalThreadCount(), this.threads().length) > 12,
  );

  readonly newChat = output<void>();
  readonly selectThread = output<string>();
  readonly renameThread = output<ChatThread>();
  readonly deleteThread = output<ChatThread>();
  readonly exportThread = output<string>();
  readonly navigateHome = output<void>();

  protected readonly ArchiveIcon = LucideArchive;
  protected readonly BarChart3Icon = LucideBarChart3;
  protected readonly BookOpenIcon = LucideBookOpen;
  protected readonly BrainIcon = LucideBrain;
  protected readonly ChevronsIcon = LucideChevronsUpDown;
  protected readonly CpuIcon = LucideCpu;
  protected readonly DatabaseIcon = LucideDatabase;
  protected readonly FactoryIcon = LucideFactory;
  protected readonly GraduationCapIcon = LucideGraduationCap;
  protected readonly HistoryIcon = LucideHistory;
  protected readonly PencilIcon = LucidePencil;
  protected readonly PlusIcon = LucidePlus;
  protected readonly PlusCircleIcon = LucidePlusCircle;
  protected readonly SettingsIcon = LucideSettings;
  protected readonly SlidersIcon = LucideSlidersHorizontal;
  protected readonly MoreIcon = LucideMoreHorizontal;
  protected readonly MessageSquareIcon = LucideMessageSquare;
  protected readonly MessageCircleIcon = LucideMessageCircle;
  protected readonly Trash2Icon = LucideTrash2;
  protected readonly DownloadIcon = LucideDownload;

  protected onRenameClick(event: Event, thread: ChatThread): void {
    event.stopPropagation();
    this.renameThread.emit(thread);
  }

  protected onDeleteClick(event: Event, thread: ChatThread): void {
    event.stopPropagation();
    this.deleteThread.emit(thread);
  }
}
