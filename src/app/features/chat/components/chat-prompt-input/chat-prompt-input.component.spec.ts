import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { ModelManagementService } from '../../../../services/model-management.service';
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
    expect(reasoningBtn.textContent?.trim()).toBe('');
    expect(reasoningBtn.getAttribute('aria-pressed')).toBe('true');

    const ragBtn = el.querySelector('[data-testid="rag-toggle-button"]') as HTMLButtonElement;
    expect(ragBtn).toBeTruthy();
    expect(ragBtn.textContent?.trim()).toBe('');

    const submitActions = el.querySelector('[data-testid="prompt-submit-actions"]');
    expect(submitActions).toBeTruthy();
    const children = Array.from(submitActions!.children).map((c) => c.getAttribute('data-slot'));
    expect(children).toEqual(['context', 'prompt-input-speech-button', 'prompt-input-submit']);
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

  it('disables Knowledge Base toggle and explains how to enable it when no embedding model is active', () => {
    const modelManagement = TestBed.inject(ModelManagementService) as unknown as {
      models: ReturnType<typeof signal>;
    };
    const spy = vi.spyOn(modelManagement, 'models').mockReturnValue([
      {
        id: 'litert-embeddinggemma-2-740m',
        name: 'EmbeddingGemma 2 740M',
        provider: 'Hugging Face',
        description: '',
        sourceType: 'cache-api',
        estimatedSizeBytes: 750_000_000,
        minMemoryGb: 2,
        capabilities: ['Embeddings'],
        status: 'downloadable',
        isSupported: true,
        downloadAbility: { canDownload: true },
        downloadState: {
          modelId: 'litert-embeddinggemma-2-740m',
          status: 'idle',
          loadedBytes: 0,
          totalBytes: 0,
          percentage: 0,
          indeterminate: false,
        },
        isRecommended: false,
      },
    ]);

    const fixture = TestBed.createComponent(ChatPromptInputComponent);
    fixture.componentRef.setInput('models', MODELS);
    fixture.componentRef.setInput('selectedModel', MODELS[0]);
    fixture.componentRef.setInput('hasKnowledgeDocs', true);
    fixture.componentRef.setInput('ragEnabled', true);
    fixture.componentRef.setInput('status', 'ready');
    fixture.detectChanges();

    const ragBtn = fixture.nativeElement.querySelector(
      '[data-testid="rag-toggle-button"]',
    ) as HTMLButtonElement;
    expect(ragBtn.disabled).toBe(true);
    expect(ragBtn.getAttribute('aria-label')).toContain('Download EmbeddingGemma 2 in Models');

    const trigger = ragBtn.parentElement as HTMLElement;
    trigger.dispatchEvent(new Event('mouseenter'));
    fixture.detectChanges();

    const tooltip = document.querySelector('[data-slot="tooltip-content"]');
    expect(tooltip?.textContent).toContain('Download EmbeddingGemma 2 in Models');
    spy.mockRestore();
  });

  it('renders context usage gauge left of voice input and locks input when compacting', () => {
    const fixture = TestBed.createComponent(ChatPromptInputComponent);
    fixture.componentRef.setInput('models', [
      {
        id: 'litert-gemma-4-e2b-it',
        name: 'Gemma 4',
        provider: 'google',
        group: 'Web LLM',
        summary: 'Local',
      },
    ]);
    fixture.componentRef.setInput('selectedModel', {
      id: 'litert-gemma-4-e2b-it',
      name: 'Gemma 4',
      provider: 'google',
      group: 'Web LLM',
      summary: 'Local',
    });
    fixture.componentRef.setInput('status', 'ready');
    fixture.componentRef.setInput('contextUsedTokens', 4000);
    fixture.componentRef.setInput('contextMaxTokens', 8000);
    fixture.componentRef.setInput('isCompacting', true);
    fixture.componentRef.setInput('compactionMessage', 'Compacting chat history…');
    fixture.detectChanges();

    const actions = fixture.nativeElement.querySelector('[data-testid="prompt-submit-actions"]') as HTMLElement;
    const children = Array.from(actions.children);
    const contextIdx = children.findIndex(
      (el) => el.getAttribute('data-testid') === 'chat-context-usage',
    );
    const speechIdx = children.findIndex((el) => el.hasAttribute('lkPromptInputSpeechButton'));
    expect(contextIdx).toBeGreaterThanOrEqual(0);
    expect(speechIdx).toBeGreaterThan(contextIdx);

    const statusBanner = fixture.nativeElement.querySelector(
      '[data-testid="chat-compacting-status"]',
    ) as HTMLElement;
    expect(statusBanner?.textContent).toContain('Compacting chat history…');

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.disabled).toBe(true);
  });
});
