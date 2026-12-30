import { Routes } from '@angular/router';
import { ChatShellComponent } from './features/chat/chat-shell.component';
import { ChatWorkspaceComponent } from './features/chat/chat-workspace.component';

export const routes: Routes = [
  {
    path: '',
    title: 'BuddhiAI | Local In-Browser AI & RAG Workspace',
    loadComponent: () =>
      import('./features/home/home-page.component').then((m) => m.HomePageComponent),
  },
  {
    path: 'app',
    component: ChatShellComponent,
    children: [
      {
        path: '',
        redirectTo: 'chat',
        pathMatch: 'full',
      },
      {
        path: 'chat',
        title: 'Chat | BuddhiAI',
        component: ChatWorkspaceComponent,
      },
      {
        path: 'chat/:id',
        title: 'Chat | BuddhiAI',
        component: ChatWorkspaceComponent,
      },
      {
        path: 'history',
        title: 'History | BuddhiAI',
        loadComponent: () =>
          import('./features/history/history-page.component').then((m) => m.HistoryPageComponent),
      },
      {
        path: 'models',
        title: 'Models | BuddhiAI',
        loadComponent: () =>
          import('./features/models/models-page.component').then((m) => m.ModelsPageComponent),
      },
      {
        path: 'knowledge-base',
        title: 'Knowledge Base | BuddhiAI',
        loadComponent: () =>
          import('./features/knowledge-base/knowledge-base-page.component').then(
            (m) => m.KnowledgeBasePageComponent,
          ),
      },
      {
        path: 'images',
        title: 'Images | BuddhiAI',
        loadComponent: () =>
          import('./features/images/images-page.component').then((m) => m.ImagesPageComponent),
      },
      {
        path: 'gallery',
        title: 'Gallery | BuddhiAI',
        loadComponent: () =>
          import('./features/gallery/gallery-page.component').then((m) => m.GalleryPageComponent),
      },
      {
        path: 'classroom',
        redirectTo: 'chat',
        pathMatch: 'full',
      },
      {
        path: 'classroom/new',
        redirectTo: 'chat',
        pathMatch: 'full',
      },
      {
        path: 'classroom/:id',
        redirectTo: 'chat',
      },
      {
        path: 'factory',
        redirectTo: 'chat',
        pathMatch: 'full',
      },
      {
        path: 'factory/new',
        redirectTo: 'chat',
        pathMatch: 'full',
      },
      {
        path: 'factory/project/:id',
        redirectTo: 'chat',
      },
      {
        path: 'factory/agents',
        redirectTo: 'chat',
        pathMatch: 'full',
      },
      {
        path: 'factory/capabilities',
        redirectTo: 'chat',
        pathMatch: 'full',
      },
      {
        path: 'lab',
        redirectTo: 'chat',
        pathMatch: 'full',
      },
      {
        path: 'lab/new',
        redirectTo: 'chat',
        pathMatch: 'full',
      },
      {
        path: 'lab/project/:id',
        redirectTo: 'chat',
      },
      {
        path: 'memory',
        title: 'Memory | BuddhiAI',
        loadComponent: () =>
          import('./features/memory/memory-page.component').then((m) => m.MemoryPageComponent),
      },
      {
        path: 'customizations',
        title: 'Customizations | BuddhiAI',
        loadComponent: () =>
          import('./features/customizations/customizations-page.component').then(
            (m) => m.CustomizationsPageComponent,
          ),
      },
      {
        path: 'settings',
        title: 'Settings | BuddhiAI',
        loadComponent: () =>
          import('./features/settings/settings-page.component').then((m) => m.SettingsPageComponent),
      },
      {
        path: 'backup',
        title: 'Backup & Restore | BuddhiAI',
        loadComponent: () =>
          import('./features/backup/backup-page.component').then((m) => m.BackupPageComponent),
      },
      {
        path: 'usage',
        title: 'Usage | BuddhiAI',
        loadComponent: () =>
          import('./features/usage/usage-page.component').then((m) => m.UsagePageComponent),
      },
      {
        path: 'system-info',
        title: 'System Info | BuddhiAI',
        loadComponent: () =>
          import('./features/system-info/system-info-page.component').then(
            (m) => m.SystemInfoPageComponent,
          ),
      },
    ],
  },
  {
    path: '**',
    redirectTo: '',
  },
];
