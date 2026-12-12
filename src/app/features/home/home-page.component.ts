import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LkButton } from '../../components/ui/button';

@Component({
  selector: 'app-home-page',
  imports: [RouterLink, LkButton],
  host: {
    class: 'flex min-h-svh w-full flex-col items-center justify-center bg-background px-6 text-foreground',
  },
  template: `
    <main class="flex max-w-md flex-col items-center gap-6 text-center">
      <img
        src="/assets/logo/logo-small.png"
        alt="BuddhiAI logo"
        class="size-16 rounded-2xl object-contain"
      />
      <div class="flex flex-col gap-2">
        <h1 class="text-3xl font-semibold tracking-tight">BuddhiAI</h1>
        <p class="text-sm text-muted-foreground">Web AI Platform</p>
      </div>
      <a routerLink="/app/chat" lkButton size="lg" data-testid="open-chat-link">
        Open Chat
      </a>
    </main>
  `,
})
export class HomePageComponent { }
