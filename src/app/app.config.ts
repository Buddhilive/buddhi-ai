import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { routes } from './app.routes';
import { ChatEngineProvider } from './features/chat/chat-engine.provider';
import { CHAT_RESPONSE_PROVIDER } from './features/chat/chat.models';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    { provide: CHAT_RESPONSE_PROVIDER, useExisting: ChatEngineProvider },
  ],
};
