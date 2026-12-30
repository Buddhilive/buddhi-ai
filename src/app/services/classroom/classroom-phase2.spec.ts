import { describe, expect, it } from 'vitest';
import {
  checkClassroomPersonaGuardrails,
  CLASSROOM_SYMBOLIC_PERSONAS,
  computeMaxRepetitionScore,
  parseClassroomAgentOutput,
} from '../ai-persona/classroom-personas';
import {
  assembleClassroomPrompt,
  DEFAULT_CLASSROOM_MAX_INPUT_TOKENS,
} from './classroom-prompt-assembler';
import {
  buildHeuristicMisconception,
  ensureSlideMisconception,
  parseLessonJson,
} from './classroom-synthesizer.utils';
import {
  fallbackEvaluateClassroomStage,
  fallbackRouteNextSpeaker,
} from './classroom-wasm-bridge';
import type { ClassroomSampledChunk, ClassroomSlideCard } from './classroom.types';

const SAMPLE_CHUNKS: ClassroomSampledChunk[] = [
  {
    chunkId: 'c1',
    parentId: 'p1',
    documentId: 'doc1',
    documentTitle: 'Attention Notes',
    headingPath: 'Transformers > Self-Attention',
    pageNumber: 3,
    content:
      'Self-attention computes dot products between query and key vectors, scales them by sqrt(dk), applies softmax, and weights the value vectors.',
    orderIndex: 0,
  },
];

describe('Classroom Phase 2: Symbolic Personas & Guardrails', () => {
  it('defines symbolic persona cards for Teacher, Alex, and Sam', () => {
    expect(CLASSROOM_SYMBOLIC_PERSONAS.teacher.displayName).toBe('Teacher');
    expect(CLASSROOM_SYMBOLIC_PERSONAS.peer_inquisitive.displayName).toBe('Alex');
    expect(CLASSROOM_SYMBOLIC_PERSONAS.peer_misconception.displayName).toBe('Sam');
  });

  it('parses plain text, inline tags, and optional JSON outputs safely', () => {
    const tagged = parseClassroomAgentOutput(
      'Sam: Nice explanation! [misconception_resolved] [stage_advance]',
    );
    expect(tagged.utterance).toBe('Nice explanation!');
    expect(tagged.misconceptionResolvedHint).toBe(true);
    expect(tagged.stageAdvanceHint).toBe(true);

    const jsonOut = parseClassroomAgentOutput(
      '{"utterance":"Tell me why scaling helps.","misconceptionResolved":false,"nextStageHint":true}',
    );
    expect(jsonOut.utterance).toBe('Tell me why scaling helps.');
    expect(jsonOut.stageAdvanceHint).toBe(true);

    const brokenJson = parseClassroomAgentOutput('{not valid json');
    expect(brokenJson.utterance).toBe('{not valid json');
  });

  it('detects TeachTune repetition and Sam premature misconception abandonment', () => {
    const score = computeMaxRepetitionScore(
      'I thought softmax skips the scaling factor completely.',
      ['I thought softmax skips the scaling factor completely!'],
    );
    expect(score).toBeGreaterThanOrEqual(0.72);

    const repCheck = checkClassroomPersonaGuardrails({
      role: 'peer_misconception',
      candidate: 'I thought softmax skips the scaling factor completely.',
      recentSameSpeakerUtterances: ['I thought softmax skips the scaling factor completely!'],
      hasUnresolvedMisconception: true,
    });
    expect(repCheck.ok).toBe(false);
    expect(repCheck.isRepetitive).toBe(true);

    const driftCheck = checkClassroomPersonaGuardrails({
      role: 'peer_misconception',
      candidate: "You're totally right, I was completely wrong about scaling!",
      recentSameSpeakerUtterances: [],
      hasUnresolvedMisconception: true,
    });
    expect(driftCheck.ok).toBe(false);
    expect(driftCheck.isPersonaDrift).toBe(true);
  });
});

describe('Classroom Phase 2: CoALA Prompt Assembler', () => {
  it('orders persona at start, FIFO turns in middle, and KB/learner at end within 3,500 tokens', () => {
    const misc = buildHeuristicMisconception(
      'Self-Attention',
      'Query-key dot products are scaled before softmax.',
      ['Scaling prevents vanishing gradients in softmax.'],
      'c1',
    );
    const slide: ClassroomSlideCard = {
      conceptId: 'concept-1',
      orderIndex: 0,
      title: 'Self-Attention',
      summary: 'Query-key dot products are scaled before softmax.',
      keyPoints: ['Scaling prevents vanishing gradients in softmax.'],
      teacherIntro: 'Let us explore self-attention.',
      checkQuestion: 'Why do we divide by sqrt(dk)?',
      difficulty: 0.5,
      sourceChunkIds: ['c1'],
      citations: [],
      misconception: misc,
    };

    const assembled = assembleClassroomPrompt({
      role: 'peer_misconception',
      stage: 'explore',
      suggestedMoves: ['challenge_misconception'],
      slide,
      sessionTitle: 'Transformers',
      misconception: misc,
      misconceptionResolved: false,
      recentTurns: Array.from({ length: 10 }, (_, idx) => ({
        id: `t-${idx}`,
        speaker: idx % 2 === 0 ? 'teacher' : 'learner',
        speakerLabel: idx % 2 === 0 ? 'Teacher' : 'You',
        text: `Turn message number ${idx} about attention scaling.`,
        conceptId: 'concept-1',
        citations: [],
        timestamp: idx,
      })),
      kbChunks: SAMPLE_CHUNKS,
      learnerMessage: 'We divide by sqrt(dk) so softmax does not saturate.',
      turnReason: 'misconception_intro',
    });

    expect(assembled.estimatedInputTokens).toBeLessThanOrEqual(DEFAULT_CLASSROOM_MAX_INPUT_TOKENS);
    expect(assembled.fifoTurnsIncluded).toBeLessThanOrEqual(6);
    expect(assembled.depthGateAllowed).toBe(true);
    expect(assembled.systemPrompt).toContain('HOLD THIS MISCONCEPTION');
    expect(
      assembled.userPrompt.indexOf('Recent Classroom Turns:') <
        assembled.userPrompt.indexOf('Knowledge Base Excerpts:'),
    ).toBe(true);
    expect(
      assembled.userPrompt.indexOf('Knowledge Base Excerpts:') <
        assembled.userPrompt.indexOf('Learner says:'),
    ).toBe(true);
  });
});

describe('Classroom Phase 2: FSM, Router & Misconception Backfill', () => {
  it('handles hybrid 4-stage FSM transitions and manual override', () => {
    const manual = fallbackEvaluateClassroomStage({
      currentStage: 'introduce',
      stageTurns: 0,
      learnerTurnsInStage: 0,
      hasActiveMisconception: true,
      misconceptionResolved: false,
      manualTargetStage: 'practice',
    });
    expect(manual.nextStage).toBe('practice');
    expect(manual.changed).toBe(true);
    expect(manual.reason).toBe('manual_override');

    const autoPractice = fallbackEvaluateClassroomStage({
      currentStage: 'practice',
      stageTurns: 2,
      learnerTurnsInStage: 1,
      hasActiveMisconception: true,
      misconceptionResolved: true,
    });
    expect(autoPractice.nextStage).toBe('reflect');
    expect(autoPractice.changed).toBe(true);
  });

  it('routes @mentions, unresolved misconceptions, and 15s/60s inactivity timers', () => {
    const mention = fallbackRouteNextSpeaker({
      stage: 'introduce',
      learnerMessage: '@Alex what do you notice here?',
      speakerCounts: { teacher: 1, peerInquisitive: 0, peerMisconception: 0, learner: 1 },
      lastSpeaker: 'teacher',
      hasActiveMisconception: false,
      misconceptionResolved: false,
    });
    expect(mention.speaker).toBe('peer_inquisitive');
    expect(mention.speakerLabel).toBe('Alex');
    expect(mention.cleanedMessage).toBe('what do you notice here?');

    const peerNudge = fallbackRouteNextSpeaker({
      stage: 'explore',
      learnerMessage: '',
      speakerCounts: { teacher: 1, peerInquisitive: 0, peerMisconception: 0, learner: 1 },
      lastSpeaker: 'teacher',
      hasActiveMisconception: true,
      misconceptionResolved: false,
      silenceMs: 15_000,
    });
    expect(peerNudge.shouldTrigger).toBe(true);
    expect(peerNudge.speaker).toBe('peer_misconception');

    const teacherCheckin = fallbackRouteNextSpeaker({
      stage: 'explore',
      learnerMessage: '',
      speakerCounts: { teacher: 1, peerInquisitive: 0, peerMisconception: 0, learner: 1 },
      lastSpeaker: 'teacher',
      hasActiveMisconception: true,
      misconceptionResolved: false,
      silenceMs: 60_000,
    });
    expect(teacherCheckin.shouldTrigger).toBe(true);
    expect(teacherCheckin.speaker).toBe('teacher');
  });

  it('parses per-slide misconceptions from SLM JSON and lazily backfills Phase 1 slides', () => {
    const parsed = parseLessonJson(
      JSON.stringify({
        overview: 'Intro to self-attention',
        slides: [
          {
            title: 'Scaled Dot Product',
            summary: 'Scales QK^T by sqrt(dk).',
            keyPoints: ['Prevents vanishing gradients'],
            teacherIntro: 'Welcome',
            checkQuestion: 'Why scale?',
            difficulty: 0.4,
            chunkIndices: [0],
            misconception: {
              statement: 'We only divide by sqrt(dk) to make numbers integers.',
              correctionHint: 'Dividing keeps softmax variance stable.',
              triggerKeywords: ['softmax', 'variance', 'gradient'],
            },
          },
        ],
      }),
      SAMPLE_CHUNKS,
      'Attention',
      'test-model',
    );
    expect(parsed?.slides[0].misconception?.statement).toContain('integers');

    const legacySlide: ClassroomSlideCard = {
      conceptId: 'legacy-1',
      orderIndex: 0,
      title: 'Legacy Slide',
      summary: 'Old Phase 1 slide without misconception.',
      keyPoints: ['Key point one'],
      teacherIntro: 'Hi',
      checkQuestion: 'Why?',
      difficulty: 0.3,
      sourceChunkIds: ['c1'],
      citations: [],
    };
    const backfilled = ensureSlideMisconception(legacySlide);
    expect(backfilled.statement).toContain('Legacy Slide');
    expect(backfilled.triggerKeywords.length).toBeGreaterThan(0);
  });
});
