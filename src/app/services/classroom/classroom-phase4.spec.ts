import { describe, expect, it } from 'vitest';
import {
  computeAmemCrossLinks,
  formatAmemRecallHints,
} from './classroom-amem.utils';
import {
  didPeerLeakCorrection,
  measureGroundingOverlap,
  runDeterministicBenchmarks,
} from './classroom-benchmark.utils';
import {
  buildClassroomMarkdownExport,
  slugifyClassroomFilename,
} from './classroom-export.utils';
import { assembleClassroomPrompt } from './classroom-prompt-assembler';
import {
  buildHeuristicQuizQuestions,
  gradeMcqAnswer,
  gradeShortAnswerHeuristic,
  parseSlmGradingJson,
  parseSlmQuizJson,
  selectWeakQuizTargets,
} from './classroom-quiz.utils';
import { parseAndValidateBackupText } from '../backup-validation.utils';
import { BACKUP_SCHEMA_VERSION } from '../backup.types';
import type {
  ClassroomLearnerProfile,
  ClassroomLessonPlan,
  ClassroomSessionRecord,
  ConceptGraphNodeRecord,
  EffectiveMasterySnapshot,
} from './classroom.types';

const SAMPLE_SESSION: ClassroomSessionRecord = {
  id: 'sess_p4',
  title: 'Gradient Descent Deep Dive',
  topic: 'Optimization',
  documentIds: ['doc_1'],
  stage: 'reflect',
  status: 'active',
  activeConceptId: 'c1',
  lessonPlan: {},
  metadata: {},
  createdAt: 1000,
  updatedAt: 2000,
};

const SAMPLE_CONCEPTS: ConceptGraphNodeRecord[] = [
  {
    id: 'c1',
    sessionId: 'sess_p4',
    label: 'Learning Rate',
    summary: 'Controls step size opposite the loss gradient; too large causes divergence.',
    orderIndex: 0,
    prerequisiteIds: [],
    difficulty: 0.5,
    sourceChunkIds: ['ch1'],
    metadata: {},
    hasEmbedding: false,
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'c2',
    sessionId: 'sess_p4',
    label: 'Momentum',
    summary: 'Accumulates past gradients to smooth oscillation across steep valleys.',
    orderIndex: 1,
    prerequisiteIds: ['c1'],
    difficulty: 0.6,
    sourceChunkIds: ['ch2'],
    metadata: {},
    hasEmbedding: false,
    createdAt: 1000,
    updatedAt: 1000,
  },
  {
    id: 'c3',
    sessionId: 'sess_p4',
    label: 'Batch Size',
    summary: 'Number of training samples processed per weight update iteration.',
    orderIndex: 2,
    prerequisiteIds: [],
    difficulty: 0.4,
    sourceChunkIds: ['ch3'],
    metadata: {},
    hasEmbedding: false,
    createdAt: 1000,
    updatedAt: 1000,
  },
];

const SAMPLE_SNAPSHOTS: EffectiveMasterySnapshot[] = [
  {
    conceptId: 'c1',
    conceptLabel: 'Learning Rate',
    rawMastery: 0.25,
    effectiveMastery: 0.22,
    confidence: 0.4,
    stability: 1,
    retention: 0.88,
    daysElapsed: 0.5,
    isDue: true,
    attempts: 2,
    misconceptions: ['bigger is always better'],
    lastReviewedAt: 1000,
    nextReviewAt: 1500,
    zpdBand: 'low',
    zpdDirective: 'Use worked examples.',
  },
  {
    conceptId: 'c2',
    conceptLabel: 'Momentum',
    rawMastery: 0.82,
    effectiveMastery: 0.8,
    confidence: 0.8,
    stability: 3,
    retention: 0.97,
    daysElapsed: 0.2,
    isDue: false,
    attempts: 4,
    misconceptions: [],
    lastReviewedAt: 1000,
    nextReviewAt: 5000,
    zpdBand: 'high',
    zpdDirective: 'Challenge with edge cases.',
  },
  {
    conceptId: 'c3',
    conceptLabel: 'Batch Size',
    rawMastery: 0.48,
    effectiveMastery: 0.45,
    confidence: 0.5,
    stability: 1.5,
    retention: 0.94,
    daysElapsed: 0.3,
    isDue: false,
    attempts: 1,
    misconceptions: [],
    lastReviewedAt: 1000,
    nextReviewAt: 3000,
    zpdBand: 'mid',
    zpdDirective: 'Encourage peer explanation.',
  },
];

const SAMPLE_PROFILE: ClassroomLearnerProfile = {
  strengths: ['Explained momentum clearly'],
  weaknesses: ['Learning rate divergence behavior'],
  misconceptions: ['Thinks larger learning rate is always faster'],
  source: 'heuristic',
  lastAnalyzedAt: 2000,
  analyzedTurnCount: 3,
};

describe('Classroom Phase 4: A-MEM Cross-Session Linking', () => {
  it('links active concept to prior sessions and prioritizes weakness tags', () => {
    const links = computeAmemCrossLinks(SAMPLE_CONCEPTS[0], [
      {
        sessionId: 'sess_prev',
        sessionTitle: 'Backprop Basics',
        conceptId: 'prev_c1',
        label: 'Learning Rate Stability',
        text: 'Gradient descent step size and divergence when learning rate is large.',
        isWeakness: true,
        vectorScore: 0.72,
      },
      {
        sessionId: 'sess_unrelated',
        sessionTitle: 'Cooking Pasta',
        conceptId: 'cook_1',
        label: 'Boiling Water',
        text: 'Add salt to boiling water before pasta.',
        isWeakness: false,
      },
    ]);

    expect(links).toHaveLength(1);
    expect(links[0].targetSessionId).toBe('sess_prev');
    expect(links[0].relation).toBe('revisits_weakness');
    expect(links[0].source).toBe('hybrid');

    const recallText = formatAmemRecallHints(links, 2);
    expect(recallText).toContain('prior struggle');
    expect(recallText).toContain('Backprop Basics');

    const assembled = assembleClassroomPrompt({
      role: 'teacher',
      stage: 'introduce',
      suggestedMoves: ['bridge_prior_knowledge'],
      slide: null,
      sessionTitle: SAMPLE_SESSION.title,
      misconception: null,
      misconceptionResolved: false,
      recentTurns: [],
      kbChunks: [],
      learnerMessage: 'How does learning rate work?',
      turnReason: 'learner_message',
      crossSessionLinks: links,
    });
    expect(assembled.userPrompt).toContain('Cross-Session Recall (A-MEM):');
    expect(assembled.userPrompt).toContain('Learning Rate Stability');
  });
});

describe('Classroom Phase 4: Adaptive Quiz & Grading', () => {
  it('prioritizes low mastery and misconception concepts and grades deterministically/heuristically', () => {
    const targets = selectWeakQuizTargets(SAMPLE_CONCEPTS, [], SAMPLE_SNAPSHOTS, SAMPLE_PROFILE, 3);
    expect(targets[0].conceptId).toBe('c1');

    const questions = buildHeuristicQuizQuestions(targets, SAMPLE_CONCEPTS);
    expect(questions.length).toBe(3);

    const mcq = questions.find((q) => q.type === 'mcq')!;
    const right = gradeMcqAnswer(mcq, mcq.correctOptionIndex!);
    expect(right.isCorrect).toBe(true);
    expect(right.gradedBy).toBe('deterministic');

    const wrongIdx = ((mcq.correctOptionIndex ?? 0) + 1) % (mcq.options?.length ?? 4);
    const wrong = gradeMcqAnswer(mcq, wrongIdx);
    expect(wrong.isCorrect).toBe(false);

    const sa = questions.find((q) => q.type === 'short_answer')!;
    const saGood = gradeShortAnswerHeuristic(sa, sa.expectedAnswer);
    expect(saGood.isCorrect).toBe(true);
    expect(saGood.gradedBy).toBe('heuristic');

    const saEmpty = gradeShortAnswerHeuristic(sa, '   ');
    expect(saEmpty.isCorrect).toBe(false);

    const parsedQuiz = parseSlmQuizJson(
      JSON.stringify({
        questions: [
          {
            type: 'mcq',
            prompt: 'What does learning rate control?',
            options: ['Step size', 'Layer count', 'Color depth', 'Disk space'],
            correctOptionIndex: 0,
            expectedAnswer: 'Step size',
          },
          {
            type: 'short_answer',
            prompt: 'Why can a huge learning rate fail?',
            expectedAnswer: 'It overshoots the minimum and diverges.',
          },
        ],
      }),
      targets,
    );
    expect(parsedQuiz?.length).toBe(2);

    const parsedGrade = parseSlmGradingJson(
      '{"score": 0.85, "isCorrect": true, "feedback": "Clear explanation."}',
    );
    expect(parsedGrade?.isCorrect).toBe(true);
    expect(parsedGrade?.score).toBe(0.85);
  });
});

describe('Classroom Phase 4: Markdown Export & Backup', () => {
  it('generates structured Markdown export and slugified filename', () => {
    const plan: ClassroomLessonPlan = {
      generatedBy: 'heuristic',
      modelId: null,
      overview: 'Understanding optimization hyperparameters.',
      slides: [],
      synthesizedAt: 1000,
    };
    const links = computeAmemCrossLinks(SAMPLE_CONCEPTS[0], [
      {
        sessionId: 'prev',
        sessionTitle: 'Intro ML',
        conceptId: 'pc1',
        label: 'Gradient Step',
        text: 'Learning rate gradient step size divergence.',
      },
    ]);
    const md = buildClassroomMarkdownExport({
      session: SAMPLE_SESSION,
      lessonPlan: plan,
      snapshots: SAMPLE_SNAPSHOTS,
      learnerProfile: SAMPLE_PROFILE,
      crossSessionLinks: links,
      quiz: null,
      dialogEntries: [
        {
          id: 'd1',
          speaker: 'teacher',
          speakerLabel: 'Teacher',
          text: 'Welcome back! Let us review learning rate.',
          conceptId: 'c1',
          citations: [],
          timestamp: 1000,
          stage: 'introduce',
        },
      ],
    });

    expect(md).toContain('# Gradient Descent Deep Dive');
    expect(md).toContain('## Concept Mastery Summary');
    expect(md).toContain('## Learner Profile (D_s / D_w)');
    expect(md).toContain('## Cross-Session Connections (A-MEM)');
    expect(md).toContain('## Classroom Transcript');
    expect(slugifyClassroomFilename(SAMPLE_SESSION.title)).toBe(
      'gradient-descent-deep-dive-notes.md',
    );
  });

  it('accepts optional classroom category in v1 backup validation', () => {
    const withClassroom = parseAndValidateBackupText(
      JSON.stringify({
        version: BACKUP_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        classroom: {
          sessions: [SAMPLE_SESSION],
          concepts: [],
          mastery: [],
          traces: [],
        },
      }),
    );
    expect(withClassroom.availableCategories.classroom).toBe(true);
    expect(withClassroom.counts.classroomSessions).toBe(1);

    const withoutClassroom = parseAndValidateBackupText(
      JSON.stringify({
        version: BACKUP_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        chats: [],
      }),
    );
    expect(withoutClassroom.availableCategories.classroom).toBe(false);
    expect(withoutClassroom.counts.classroomSessions).toBe(0);
  });
});

describe('Classroom Phase 4: Local Benchmark Suite', () => {
  it('passes all deterministic Phase 4 targets', () => {
    const report = runDeterministicBenchmarks();
    expect(report.allPassed).toBe(true);
    expect(report.personaHoldRate).toBeGreaterThanOrEqual(0.85);
    expect(report.groundingFidelity).toBeGreaterThanOrEqual(0.9);
    expect(
      didPeerLeakCorrection('I was wrong, it overshoots.', 'overshoots the minimum'),
    ).toBe(true);
    expect(
      measureGroundingOverlap('totally unrelated cooking recipe banana soup', [
        {
          chunkId: '1',
          parentId: 'p1',
          documentId: 'd1',
          documentTitle: 'ML',
          headingPath: '',
          pageNumber: 1,
          content: 'gradient descent learning rate loss divergence',
          orderIndex: 0,
        },
      ]),
    ).toBe(0);
  });
});
