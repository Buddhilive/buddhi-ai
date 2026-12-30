import { Routes } from '@angular/router';
import { ChatShellComponent } from './features/chat/chat-shell.component';
import { ChatWorkspaceComponent } from './features/chat/chat-workspace.component';
import { factoryActiveRunGuard } from './features/software-factory/factory-active-run.guard';
import { softwareFactoryEnabledGuard } from './features/software-factory/software-factory-enabled.guard';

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
        path: 'classroom',
        title: 'Classroom | BuddhiAI',
        loadComponent: () =>
          import('./features/classroom/classroom-sessions-page.component').then(
            (m) => m.ClassroomSessionsPageComponent,
          ),
      },
      {
        path: 'classroom/new',
        title: 'New Classroom Lesson | BuddhiAI',
        loadComponent: () =>
          import('./features/classroom/classroom-new-session-page.component').then(
            (m) => m.ClassroomNewSessionPageComponent,
          ),
      },
      {
        path: 'classroom/:id',
        title: 'Classroom Workspace | BuddhiAI',
        loadComponent: () =>
          import('./features/classroom/classroom-workspace-page.component').then(
            (m) => m.ClassroomWorkspacePageComponent,
          ),
      },
      {
        path: 'factory',
        canMatch: [softwareFactoryEnabledGuard],
        title: 'Software Factory | BuddhiAI',
        loadComponent: () =>
          import('./features/software-factory/factory-projects-page.component').then(
            (m) => m.FactoryProjectsPageComponent,
          ),
      },
      {
        path: 'factory/new',
        canMatch: [softwareFactoryEnabledGuard],
        title: 'New Factory Project | BuddhiAI',
        loadComponent: () =>
          import('./features/software-factory/factory-new-project-page.component').then(
            (m) => m.FactoryNewProjectPageComponent,
          ),
      },
      {
        path: 'factory/project/:id',
        canMatch: [softwareFactoryEnabledGuard],
        title: 'Software Factory Workspace | BuddhiAI',
        canDeactivate: [factoryActiveRunGuard],
        loadComponent: () =>
          import('./features/software-factory/factory-workspace-page.component').then(
            (m) => m.FactoryWorkspacePageComponent,
          ),
      },
      {
        path: 'factory/agents',
        canMatch: [softwareFactoryEnabledGuard],
        title: 'Factory Agents | BuddhiAI',
        loadComponent: () =>
          import('./features/software-factory/agents/factory-agents-page.component').then(
            (m) => m.FactoryAgentsPageComponent,
          ),
      },
      {
        path: 'factory/capabilities',
        canMatch: [softwareFactoryEnabledGuard],
        redirectTo: 'factory/agents',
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
