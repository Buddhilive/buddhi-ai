import {
  ApplicationConfig,
  EnvironmentInjector,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { routes } from './app.routes';
import { ChatEngineProvider } from './features/chat/chat-engine.provider';
import { CHAT_RESPONSE_PROVIDER } from './features/chat/chat.models';
import { PwaUpdateService } from './services/pwa-update.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    { provide: CHAT_RESPONSE_PROVIDER, useExisting: ChatEngineProvider },
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    provideAppInitializer(() => {
      inject(PwaUpdateService).init();
    }),
    provideAppInitializer(() => {
      if (!isDevMode()) return;
      const injector = inject(EnvironmentInjector);
      return import('./services/software-factory/factory-eval-bridge.service').then(
        ({ FactoryEvalBridgeService }) => {
          injector.get(FactoryEvalBridgeService).initialize();
        },
      );
    }),
  ],
};
