import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { VoiceInputService } from '../../../../services/voice-input.service';
import type { ChatModelOption } from '../../chat.models';
import { ChatPromptInputComponent } from './chat-prompt-input.component';

const MODELS: readonly ChatModelOption[] = [
  {
    id: 'gemini-nano-prompt',
    name: 'Gemini Nano',
    provider: 'gemini',
    group: 'Built-in AI',
    summary: 'On-device',
    engineKind: 'built-in-ai',
  },
];

describe('ChatPromptInputComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChatPromptInputComponent],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  it('hides suggestions, renders Reasoning toggle (ON by default), and places Mic next to Send', () => {
    const fixture = TestBed.createComponent(ChatPromptInputComponent);
    fixture.componentRef.setInput('models', MODELS);
    fixture.componentRef.setInput('selectedModel', MODELS[0]);
    fixture.componentRef.setInput('reasoningEnabled', true);
    fixture.componentRef.setInput('status', 'ready');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('lk-suggestions')).toBeNull();

    const reasoningBtn = el.querySelector('[data-testid="reasoning-toggle-button"]') as HTMLButtonElement;
    expect(reasoningBtn).toBeTruthy();
    expect(reasoningBtn.textContent).toContain('Reasoning');
    expect(reasoningBtn.getAttribute('aria-pressed')).toBe('true');

    const submitActions = el.querySelector('[data-testid="prompt-submit-actions"]');
    expect(submitActions).toBeTruthy();
    const children = Array.from(submitActions!.children).map((c) => c.getAttribute('data-slot'));
    expect(children).toEqual(['prompt-input-speech-button', 'prompt-input-submit']);
  });

  it('emits toggleReasoning when Reasoning button is clicked', () => {
    const fixture = TestBed.createComponent(ChatPromptInputComponent);
    fixture.componentRef.setInput('models', MODELS);
    fixture.componentRef.setInput('selectedModel', MODELS[0]);
    fixture.componentRef.setInput('reasoningEnabled', true);
    fixture.componentRef.setInput('status', 'ready');
    fixture.detectChanges();

    const spy = vi.fn();
    fixture.componentInstance.toggleReasoning.subscribe(spy);

    const reasoningBtn = fixture.nativeElement.querySelector(
      '[data-testid="reasoning-toggle-button"]',
    ) as HTMLButtonElement;
    reasoningBtn.click();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('surfaces voice input errors cleanly when VoiceInputService reports an error', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const voiceService = TestBed.inject(VoiceInputService);
    vi.spyOn(voiceService, 'start').mockImplementation((opts) => {
      opts?.onError?.('Voice input is not supported in this browser.');
      return false;
    });

    const fixture = TestBed.createComponent(ChatPromptInputComponent);
    fixture.componentRef.setInput('models', MODELS);
    fixture.componentRef.setInput('selectedModel', MODELS[0]);
    fixture.componentRef.setInput('reasoningEnabled', true);
    fixture.componentRef.setInput('status', 'ready');
    fixture.detectChanges();

    const micBtn = fixture.nativeElement.querySelector(
      'button[lkPromptInputSpeechButton]',
    ) as HTMLButtonElement;
    micBtn.click();
    fixture.detectChanges();

    const errorAlert = fixture.nativeElement.querySelector('[data-testid="prompt-input-error"]');
    expect(errorAlert).toBeTruthy();
    expect(errorAlert.getAttribute('role')).toBe('alert');
    expect(errorAlert.textContent).toContain('not supported');
    warnSpy.mockRestore();
  });

  it('renders initialization message with lk-spinner above chat input when switching', () => {
    const fixture = TestBed.createComponent(ChatPromptInputComponent);
    fixture.componentRef.setInput('models', MODELS);
    fixture.componentRef.setInput('selectedModel', MODELS[0]);
    fixture.componentRef.setInput('reasoningEnabled', true);
    fixture.componentRef.setInput('status', 'submitted');
    fixture.componentRef.setInput('isSwitching', true);
    fixture.componentRef.setInput('switchingMessage', 'Initializing Gemini Nano…');
    fixture.detectChanges();

    const statusBanner = fixture.nativeElement.querySelector(
      '[data-testid="engine-switching-status"]',
    ) as HTMLElement;
    expect(statusBanner).toBeTruthy();
    expect(statusBanner.textContent).toContain('Initializing Gemini Nano…');
    expect(statusBanner.querySelector('lk-spinner')).toBeTruthy();
  });
});
