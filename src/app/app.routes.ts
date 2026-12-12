import { Routes } from '@angular/router';
import { ChatShellComponent } from './features/chat/chat-shell.component';
import { ChatWorkspaceComponent } from './features/chat/chat-workspace.component';

export const routes: Routes = [
  {
    path: '',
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
        component: ChatWorkspaceComponent,
      },
      {
        path: 'chat/:id',
        component: ChatWorkspaceComponent,
      },
      {
        path: 'history',
        loadComponent: () =>
          import('./features/history/history-page.component').then((m) => m.HistoryPageComponent),
      },
      {
        path: 'models',
        loadComponent: () =>
          import('./features/models/models-page.component').then((m) => m.ModelsPageComponent),
      },
      {
        path: 'knowledge-base',
        loadComponent: () =>
          import('./features/knowledge-base/knowledge-base-page.component').then(
            (m) => m.KnowledgeBasePageComponent,
          ),
      },
      {
        path: 'customizations',
        loadComponent: () =>
          import('./features/customizations/customizations-page.component').then(
            (m) => m.CustomizationsPageComponent,
          ),
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./features/settings/settings-page.component').then((m) => m.SettingsPageComponent),
      },
      {
        path: 'usage',
        loadComponent: () =>
          import('./features/usage/usage-page.component').then((m) => m.UsagePageComponent),
      },
      {
        path: 'system-info',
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
