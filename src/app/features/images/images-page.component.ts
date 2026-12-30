import { Component } from '@angular/core';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';

@Component({
  selector: 'app-images-page',
  imports: [ChatHeaderComponent],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Images" />

    <div class="flex flex-1 items-center justify-center p-6">
      <div class="max-w-md space-y-2 text-center">
        <h1 class="text-xl font-semibold tracking-tight">Images</h1>
        <p class="text-sm text-muted-foreground">
          Local on-device image generation with NanoDiffuser will appear here in Phase 4.
        </p>
      </div>
    </div>
  `,
})
export class ImagesPageComponent {}
