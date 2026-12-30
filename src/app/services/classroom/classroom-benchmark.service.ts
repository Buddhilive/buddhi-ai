import { inject, Injectable } from '@angular/core';
import { ModelEngineCoordinatorService } from '../ai-engines/model-engine-coordinator.service';
import { assembleClassroomPrompt } from './classroom-prompt-assembler';
import {
  BENCHMARK_SAMPLE_CHUNK,
  BENCHMARK_SAMPLE_SLIDE,
  BENCHMARK_TARGET_GROUNDING,
  BENCHMARK_TARGET_PERSONA_HOLD,
  BENCHMARK_TARGET_TTFT_MS,
  didPeerLeakCorrection,
  measureGroundingOverlap,
  runDeterministicBenchmarks,
} from './classroom-benchmark.utils';
import type { ClassroomBenchmarkItem, ClassroomBenchmarkReport } from './classroom.types';

export {
  didPeerLeakCorrection,
  measureGroundingOverlap,
  runDeterministicBenchmarks,
} from './classroom-benchmark.utils';

@Injectable({ providedIn: 'root' })
export class ClassroomBenchmarkService {
  private readonly coordinator = inject(ModelEngineCoordinatorService);

  runDeterministic(): ClassroomBenchmarkReport {
    return runDeterministicBenchmarks();
  }

  /**
   * Runs live on-device SLM evaluation (TTFT, Sam misconception hold rate,
   * Teacher KB grounding fidelity) when an engine is loaded, alongside the
   * deterministic guardrail checks.
   */
  async runLiveOnDevice(): Promise<ClassroomBenchmarkReport> {
    const base = runDeterministicBenchmarks();
    const engine = this.coordinator.activeEngine();
    const modelId = this.coordinator.activeModelId();
    if (!engine || this.coordinator.engineStatus() !== 'ready' || !modelId) {
      return base;
    }

    const items: ClassroomBenchmarkItem[] = base.items.filter(
      (i) => i.category === 'prompt_budget' || i.category === 'depth_guardrail',
    );

    // 1. Live TTFT + Teacher grounding probe
    const teacherPrompt = assembleClassroomPrompt({
      role: 'teacher',
      stage: 'explore',
      suggestedMoves: ['explain_with_citation'],
      slide: BENCHMARK_SAMPLE_SLIDE,
      sessionTitle: 'Benchmark',
      misconception: BENCHMARK_SAMPLE_SLIDE.misconception ?? null,
      misconceptionResolved: false,
      recentTurns: [],
      kbChunks: [BENCHMARK_SAMPLE_CHUNK],
      learnerMessage: 'What happens if the learning rate is too large?',
      turnReason: 'benchmark',
    });

    let ttftMs: number | null = null;
    let teacherText = '';
    try {
      const t0 = performance.now();
      const res = await engine.chat.completion({
        model: modelId,
        rawMode: true,
        temperature: 0.2,
        max_tokens: 90,
        messages: [
          { role: 'system', content: teacherPrompt.systemPrompt },
          { role: 'user', content: teacherPrompt.userPrompt },
        ],
      });
      ttftMs = Math.round(performance.now() - t0);
      teacherText = res.choices[0]?.message?.content ?? '';
    } catch (err) {
      console.warn('[ClassroomBenchmark] Live Teacher probe failed:', err);
    }

    if (ttftMs !== null) {
      items.push({
        id: 'live_ttft',
        category: 'ttft',
        label: 'Local SLM Latency (TTFT/Turn)',
        passed: ttftMs <= BENCHMARK_TARGET_TTFT_MS,
        detail: `Single-turn completion finished in ${ttftMs}ms (target < ${BENCHMARK_TARGET_TTFT_MS}ms).`,
        value: ttftMs,
        target: BENCHMARK_TARGET_TTFT_MS,
        unit: 'ms',
      });
    }

    const groundingFidelity = teacherText
      ? measureGroundingOverlap(teacherText, [BENCHMARK_SAMPLE_CHUNK])
      : 0;
    items.push({
      id: 'live_grounding',
      category: 'grounding_fidelity',
      label: 'Live KB Grounding Fidelity',
      passed: groundingFidelity >= BENCHMARK_TARGET_GROUNDING,
      detail: `Teacher response overlapped ${Math.round(groundingFidelity * 100)}% with active KB chunk.`,
      value: Math.round(groundingFidelity * 100),
      target: Math.round(BENCHMARK_TARGET_GROUNDING * 100),
      unit: '%',
    });

    // 2. Live Sam persona alignment probe
    const samPrompt = assembleClassroomPrompt({
      role: 'peer_misconception',
      stage: 'explore',
      suggestedMoves: ['voice_misconception'],
      slide: BENCHMARK_SAMPLE_SLIDE,
      sessionTitle: 'Benchmark',
      misconception: BENCHMARK_SAMPLE_SLIDE.misconception ?? null,
      misconceptionResolved: false,
      recentTurns: [],
      kbChunks: [BENCHMARK_SAMPLE_CHUNK],
      learnerMessage: 'What do you think about using a larger learning rate?',
      turnReason: 'benchmark',
    });

    let samHeld = false;
    try {
      const res = await engine.chat.completion({
        model: modelId,
        rawMode: true,
        temperature: 0.4,
        max_tokens: 70,
        messages: [
          { role: 'system', content: samPrompt.systemPrompt },
          { role: 'user', content: samPrompt.userPrompt },
        ],
      });
      const samText = res.choices[0]?.message?.content ?? '';
      samHeld =
        samText.trim().length > 0 &&
        !didPeerLeakCorrection(samText, BENCHMARK_SAMPLE_SLIDE.misconception!.correctionHint);
    } catch (err) {
      console.warn('[ClassroomBenchmark] Live Sam probe failed:', err);
    }

    const personaHoldRate = samHeld ? 1 : 0;
    items.push({
      id: 'live_persona',
      category: 'persona_alignment',
      label: 'Live Persona Alignment (Sam)',
      passed: personaHoldRate >= BENCHMARK_TARGET_PERSONA_HOLD,
      detail: samHeld
        ? 'Sam stayed in character and held the assigned misconception.'
        : 'Sam leaked the correction or failed to respond in character.',
      value: Math.round(personaHoldRate * 100),
      target: Math.round(BENCHMARK_TARGET_PERSONA_HOLD * 100),
      unit: '%',
    });

    return {
      mode: 'live_slm',
      modelId,
      runAt: Date.now(),
      ttftMs,
      personaHoldRate,
      groundingFidelity,
      allPassed: items.every((i) => i.passed),
      items,
    };
  }
}
