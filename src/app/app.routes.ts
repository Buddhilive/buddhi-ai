import { Routes } from '@angular/router';
import { ChatShellComponent } from './features/chat/chat-shell.component';
import { ChatWorkspaceComponent } from './features/chat/chat-workspace.component';

export const routes: Routes = [
  {
    path: '',
    component: ChatShellComponent,
    children: [
      {
        path: '',
        component: ChatWorkspaceComponent,
      },
      {
        path: 'chat/:id',
        component: ChatWorkspaceComponent,
      },
    ],
  },
  {
    path: '**',
    redirectTo: '',
  },
];
