# A11y Verification Report (`buddhi-ai`)

## Validation Context
- **Feature/Epic:** Real AI Engine Chat, Reasoning Mode, Voice Input, and Error Handling (`003-buddhi-ai-implement`)
- **Test Date:** 2026-12-08
- **Covers interface as of:** Branch `003-buddhi-ai-implement`
- **Standard version:** 2.5.0
- **Compliance Status:** CONDITIONAL (automated unit/component checks & static contrast verified; live browser/screen-reader checkpoints pending human QA)
- **Verification Independence:** fresh-context — *unprimed verification subagent over `buddhi-ai/src/app/features/chat`, `buddhi-ai/src/app/components/ui/bubble/bubble.ts`, `buddhi-ai/src/app/components/ui/reasoning/reasoning.ts`, and `buddhi-ai/src/app/components/ui/prompt-input/prompt-input.ts`*
- **Static gate (`verify-a11y.py`):** PASS (0 errors) — run on: 2026-12-08

## 1. Technical Verification (Automated & Semantics)
- [ ] **Axe-Core / Lighthouse:** Requires live browser session; not run in headless environment.
- [x] **HTML Semantics:** Native `<button>` controls used for Reasoning toggle, Microphone, Send/Stop, Copy, and Regenerate; `<time>` used for message timestamps; `role="alert"` used on error bubbles.
- [x] **Heading Hierarchy (H1-H6):** Preserved across chat shell and empty state.

## 2. Tab Order and Focus Management
- [x] **Focus Indicator:** `LkReasoningTrigger` uses `focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2` (survives forced-colors); all prompt/thread action buttons preserve focus rings.
- [x] **Logical Navigation:** Verified DOM order in `ChatPromptInputComponent` places Reasoning toggle in tools and Microphone immediately before Send/Stop.
- [ ] **Captured Focus (Modals/Overlays):** Requires live keyboard walkthrough in browser.

## 3. Behavior and Task Return
- [ ] **Screen Reader Test:** Requires live NVDA/VoiceOver + browser session (headless environment).
- [x] **Voice Control:** Verified by code inspection that visible "Reasoning" button label matches its text/accessible name and icon-only controls (`Microphone`, `Send`/`Stop`, `Copy`, `Regenerate`) expose clear `aria-label` attributes.
- [x] **Interactive states inventoried:**
  - Reasoning toggle: `aria-pressed="true"|"false"` — verified in `chat-prompt-input.component.spec.ts`
  - `LkReasoning` disclosure: `aria-expanded` + `aria-controls` — code-read in `reasoning.ts`
  - Error bubble: `role="alert"` + `data-variant="destructive"` — verified in `chat-message-thread.component.spec.ts`
  - Streaming status: `sr-only` `role="status"` + `aria-busy` — code-read in `chat-message-thread.component.ts`
- [x] **Status Change (`aria-live`):** State transitions announced via `role="status"` without noisy token-level `aria-live`.
- [x] **Form Filling:** Chat textarea and model selector controls have accessible names and single non-duplicate error alerts (`role="alert"` in `ChatPromptInputComponent`).

## 4. Visual Perception and Comprehension
- [x] **Text & UI Contrast:** Verified via `check_contrast` (standard AA profile):
  | Pair | Foreground | Background | Ratio | Floor | Result |
  | :--- | :--- | :--- | ---: | ---: | :--- |
  | Destructive bubble text (light) | #991b1b | #e9dadc | 6.14:1 | 4.5:1 | PASS |
  | Destructive bubble text (dark) | #fecaca | #462a36 | 8.82:1 | 4.5:1 | PASS |
- [x] **Redundancy:** Error bubbles pair destructive color with `AlertCircleIcon` (`aria-hidden="true"`) and explicit error text.
- [ ] **Scale / Zoom:** 200% / 320px reflow requires live browser verification.

## 5. Time-Based Media and Motion
N/A — no time-based media.

## 6. Cognitive Load and Flow
N/A — single-screen chat workspace without multi-step auth or time limits.
