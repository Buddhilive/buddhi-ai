import { describe, expect, it } from 'vitest';
import { assembleClassroomPrompt } from './classroom-prompt-assembler';
import { extractClassroomProfileHeuristic } from './classroom-reflection.utils';
import {
  fallbackComputeEffectiveMastery,
  fallbackEvaluateMasteryTransition,
  fallbackRouteNextSpeaker,
  zpdBandFromMastery,
} from './classroom-wasm-bridge';
import type { ClassroomSlideCard } from './classroom.types';

const MS_PER_DAY = 86_400_000;

const SAMPLE_SLIDE: ClassroomSlideCard = {
  conceptId: 'c1',
  orderIndex: 0,
  title: 'Backpropagation Basics',
  summary: 'How gradients flow backward using the chain rule.',
  keyPoints: ['Chain rule multiplies local gradients'],
  teacherIntro: 'Welcome to Backpropagation.',
  checkQuestion: 'Why do we start from the output loss?',
  difficulty: 0.5,
  sourceChunkIds: ['ch1'],
  citations: [],
  misconception: {
    id: 'm1',
    statement: 'Backpropagation updates weights directly without computing gradients.',
    correctionHint: 'It computes gradients via the chain rule first, then the optimizer updates weights.',
    triggerKeywords: ['gradient', 'chain rule', 'optimizer'],
    sourceChunkId: 'ch1',
  },
};

describe('Classroom Phase 3 — Mastery, Ebbinghaus Decay & ZPD', () => {
  it('computes Ebbinghaus forgetting-curve retention and flags due concepts', () => {
    const now = 1_700_000_000_000;
    const fresh = fallbackComputeEffectiveMastery({
      rawMastery: 0.8,
      stabilityDays: 2,
      lastReviewedAt: now,
      nowMs: now,
    });
    expect(fresh.effectiveMastery).toBe(0.8);
    expect(fresh.retention).toBe(1);
    expect(fresh.isDue).toBe(false);
    expect(fresh.zpdBand).toBe('high');

    const decayed = fallbackComputeEffectiveMastery({
      rawMastery: 0.8,
      stabilityDays: 2,
      lastReviewedAt: now,
      nowMs: now + 2 * MS_PER_DAY,
    });
    expect(decayed.retention).toBeCloseTo(0.368, 2);
    expect(decayed.isDue).toBe(true);
    expect(decayed.zpdBand).toBe('low');

    const unstarted = fallbackComputeEffectiveMastery({
      rawMastery: 0,
      stabilityDays: 1,
      lastReviewedAt: null,
      nowMs: now + 10 * MS_PER_DAY,
    });
    expect(unstarted.effectiveMastery).toBe(0);
    expect(unstarted.isDue).toBe(false);
  });

  it('applies deterministic mastery transitions and updates stability', () => {
    const now = 1_700_000_000_000;
    const resolved = fallbackEvaluateMasteryTransition({
      currentMastery: 0.2,
      currentConfidence: 0.1,
      currentStability: 1,
      currentAttempts: 1,
      difficulty: 0.5,
      event: 'misconception_resolved',
      nowMs: now,
    });
    expect(resolved.mastery).toBeGreaterThan(0.4);
    expect(resolved.stability).toBeGreaterThan(1.5);
    expect(resolved.attempts).toBe(2);
    expect(resolved.zpdBand).toBe('mid');
    expect(resolved.nextReviewAt).toBeGreaterThan(now);

    const struggled = fallbackEvaluateMasteryTransition({
      currentMastery: resolved.mastery,
      currentConfidence: resolved.confidence,
      currentStability: resolved.stability,
      currentAttempts: resolved.attempts,
      difficulty: 0.5,
      event: 'struggled',
      nowMs: now + 1000,
    });
    expect(struggled.mastery).toBeLessThan(resolved.mastery);
    expect(struggled.stability).toBeLessThan(resolved.stability);
  });

  it('maps mastery values to 3 ZPD bands accurately', () => {
    expect(zpdBandFromMastery(0)).toBe('low');
    expect(zpdBandFromMastery(0.349)).toBe('low');
    expect(zpdBandFromMastery(0.35)).toBe('mid');
    expect(zpdBandFromMastery(0.699)).toBe('mid');
    expect(zpdBandFromMastery(0.7)).toBe('high');
    expect(zpdBandFromMastery(1)).toBe('high');
  });

  it('routes low-ZPD learners to Teacher worked examples in explore stage', () => {
    const routed = fallbackRouteNextSpeaker({
      stage: 'explore',
      learnerMessage: 'Can you explain this?',
      speakerCounts: { teacher: 1, peerInquisitive: 0, peerMisconception: 0, learner: 1 },
      lastSpeaker: 'learner',
      hasActiveMisconception: true,
      misconceptionResolved: false,
      zpdBand: 'low',
    });
    expect(routed.speaker).toBe('teacher');
    expect(routed.reason).toBe('zpd_worked_example');
  });

  it('injects ZPD directive and learner profile into CoALA prompt', () => {
    const prompt = assembleClassroomPrompt({
      role: 'teacher',
      stage: 'explore',
      suggestedMoves: ['worked_example_hint'],
      slide: SAMPLE_SLIDE,
      sessionTitle: 'Neural Nets',
      misconception: SAMPLE_SLIDE.misconception ?? null,
      misconceptionResolved: false,
      recentTurns: [],
      kbChunks: [],
      learnerMessage: 'I am confused about gradients.',
      turnReason: 'zpd_worked_example',
      zpdBand: 'low',
      zpdDirective: 'ZPD LOW (<0.35): Use a concise worked example grounded in the KB.',
      effectiveMastery: 0.22,
      learnerProfile: {
        strengths: ['Curious about examples'],
        weaknesses: ['Needs scaffolding on Backpropagation Basics'],
        misconceptions: [],
        source: 'heuristic',
        lastAnalyzedAt: Date.now(),
        analyzedTurnCount: 2,
      },
    });
    expect(prompt.systemPrompt).toContain('[ADAPTIVE ZPD (22%)]');
    expect(prompt.userPrompt).toContain('Learner Memory (D_s/D_w):');
    expect(prompt.userPrompt).toContain('Needs scaffolding on Backpropagation Basics');
  });

  it('extracts heuristic strengths and weaknesses from learner turns', () => {
    const out = extractClassroomProfileHeuristic({
      sessionId: 'cls-1',
      sessionTitle: 'Neural Nets',
      activeConcept: {
        id: 'c1',
        sessionId: 'cls-1',
        label: 'Backpropagation Basics',
        summary: 'Chain rule gradients',
        orderIndex: 0,
        prerequisiteIds: [],
        difficulty: 0.5,
        sourceChunkIds: ['ch1'],
        metadata: {},
        hasEmbedding: false,
        createdAt: 0,
        updatedAt: 0,
      },
      dialogEntries: [
        {
          id: 't1',
          speaker: 'learner',
          speakerLabel: 'You',
          text: 'Wait, I am really confused about why gradients go backward.',
          conceptId: 'c1',
          citations: [],
          timestamp: 1000,
        },
      ],
      mastery: [
        {
          id: 'm1',
          conceptId: 'c1',
          sessionId: 'cls-1',
          mastery: 0.2,
          confidence: 0.1,
          stability: 1,
          misconceptions: [],
          attempts: 1,
          lastReviewedAt: 1000,
          nextReviewAt: 2000,
          updatedAt: 1000,
        },
      ],
      concepts: [
        {
          id: 'c1',
          sessionId: 'cls-1',
          label: 'Backpropagation Basics',
          summary: 'Chain rule gradients',
          orderIndex: 0,
          prerequisiteIds: [],
          difficulty: 0.5,
          sourceChunkIds: ['ch1'],
          metadata: {},
          hasEmbedding: false,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      resolvedMisconceptionIds: [],
      existingProfile: {
        strengths: [],
        weaknesses: [],
        misconceptions: [],
        source: 'heuristic',
        lastAnalyzedAt: null,
        analyzedTurnCount: 0,
      },
    });
    expect(out.profile.source).toBe('heuristic');
    expect(out.profile.weaknesses.length).toBeGreaterThan(0);
    expect(out.masteryEvent).toBe('struggled');
  });
});
