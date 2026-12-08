# Accessibility Decisions (`buddhi-ai`)

Compliance Profile: **Standard (WCAG 2.2 AA)**

## Decisions Log

### 1. Destructive Message Bubble Contrast (`LkBubble` `variant="destructive"`)
- **Pattern**: Error alert bubble (`buddhi-ai/src/app/components/ui/bubble/bubble.ts`, `chat-message-thread.component.ts`, `chat-prompt-input.component.ts`)
- **Decision**: Use `text-red-800` on `bg-destructive/10` in light mode (`6.14:1` contrast) and `dark:text-red-200` on `dark:bg-destructive/20` in dark mode (`8.82:1` contrast), paired with `AlertCircleIcon` (`aria-hidden="true"`) and `role="alert"`.
- **Rationale**: The default `--destructive` token (`#ef4444`) on `bg-destructive/10` (`2.78:1` light) and `bg-destructive/20` (`3.39:1` dark) failed WCAG 2.2 AA 4.5:1 normal-text contrast. Pairing high-contrast red text with an icon and `role="alert"` satisfies SC 1.4.3 and SC 1.4.1 (Use of Color).

### 2. Streaming Response Live Announcements
- **Pattern**: Streaming AI chat thread (`buddhi-ai/src/app/features/chat/components/chat-message-thread/chat-message-thread.component.ts`)
- **Decision**: Announce only state transitions (`"Generating response"`, `"Response ready"`) in a standing `sr-only` `role="status"` region and set `[attr.aria-busy]` on the active assistant message container, rather than placing `aria-live` on the streaming markdown body.
- **Rationale**: Streaming token-by-token inside an `aria-live` region causes screen readers to interrupt or queue hundreds of partial fragments. State-transition announcements keep assistive tech responsive.
