import { computed, inject, Injectable, signal } from '@angular/core';
import { nanoid } from 'nanoid';
import { ModelEngineCoordinatorService } from '../ai-engines/model-engine-coordinator.service';
import {
  checkClassroomPersonaGuardrails,
  CLASSROOM_SYMBOLIC_PERSONAS,
  parseClassroomAgentOutput,
} from '../ai-persona/classroom-personas';
import { ClassroomAmemService } from './classroom-amem.service';
import { ClassroomDbService } from './classroom-db.service';
import {
  buildClassroomMarkdownExport,
  slugifyClassroomFilename,
} from './classroom-export.utils';
import { assembleClassroomPrompt } from './classroom-prompt-assembler';
import { ClassroomQuizService } from './classroom-quiz.service';
import { ClassroomReflectionService } from './classroom-reflection.service';
import { ClassroomSynthesizerService } from './classroom-synthesizer.service';
import { ensureSlideMisconception } from './classroom-synthesizer.utils';
import {
  capOutputTokens,
  computeEffectiveMasteryDeterministic,
  ensureClassroomWasmReady,
  evaluateMasteryTransitionDeterministic,
  evaluateStageDeterministic,
  routeSpeakerDeterministic,
  type ClassroomSpeakerCounts,
} from './classroom-wasm-bridge';
import type {
  ClassroomAvatarRole,
  ClassroomCitation,
  ClassroomCrossSessionLink,
  ClassroomDialogEntry,
  ClassroomLearnerProfile,
  ClassroomLessonPlan,
  ClassroomPedagogicalStage,
  ClassroomPeerReaction,
  ClassroomQuizState,
  ClassroomSampledChunk,
  ClassroomSessionBundle,
  ClassroomSessionRecord,
  ClassroomSlideCard,
  ClassroomSpeakerRole,
  ConceptGraphNodeRecord,
  EffectiveMasterySnapshot,
  LearnerMasteryRecord,
  MasteryTransitionEvent,
  SlideMisconceptionCard,
  TraceForestNodeRecord,
  ZpdBand,
} from './classroom.types';

const DEFAULT_LEARNER_PROFILE: ClassroomLearnerProfile = {
  strengths: [],
  weaknesses: [],
  misconceptions: [],
  source: 'heuristic',
  lastAnalyzedAt: null,
  analyzedTurnCount: 0,
};

const DEFAULT_SPEAKER_COUNTS: ClassroomSpeakerCounts = {
  teacher: 0,
  peerInquisitive: 0,
  peerMisconception: 0,
  learner: 0,
};

function readLessonPlan(raw: Record<string, unknown>): ClassroomLessonPlan {
  const slidesRaw = Array.isArray(raw['slides']) ? (raw['slides'] as ClassroomSlideCard[]) : [];
  const slides: ClassroomSlideCard[] = slidesRaw.map((s) => ({
    ...s,
    misconception: ensureSlideMisconception(s),
  }));
  return {
    generatedBy: raw['generatedBy'] === 'slm' ? 'slm' : 'heuristic',
    modelId: typeof raw['modelId'] === 'string' ? raw['modelId'] : null,
    overview: typeof raw['overview'] === 'string' ? raw['overview'] : '',
    slides,
    synthesizedAt: Number(raw['synthesizedAt'] ?? 0),
  };
}

function chunksToCitations(chunks: readonly ClassroomSampledChunk[]): ClassroomCitation[] {
  return chunks.map((c, idx) => ({
    index: idx + 1,
    documentId: c.documentId,
    documentTitle: c.documentTitle,
    chunkId: c.chunkId,
    headingPath: c.headingPath,
    pageNumber: c.pageNumber,
    excerpt: c.content.replace(/\s+/g, ' ').trim().slice(0, 180),
  }));
}

function speakerDisplayLabel(role: ClassroomSpeakerRole): string {
  switch (role) {
    case 'teacher':
      return 'Teacher';
    case 'peer_inquisitive':
      return 'Alex';
    case 'peer_misconception':
      return 'Sam';
    case 'learner':
      return 'You';
    default:
      return 'System';
  }
}

function readMetadataPhase2(metadata: Record<string, unknown>): {
  resolvedMisconceptionIds: string[];
  speakerCounts: ClassroomSpeakerCounts;
  stageLearnerTurns: number;
  autoNudgeEnabled: boolean;
} {
  const rawResolved = metadata['resolvedMisconceptionIds'];
  const resolvedMisconceptionIds = Array.isArray(rawResolved)
    ? rawResolved.filter((id): id is string => typeof id === 'string')
    : [];

  const rawCounts = metadata['speakerCounts'] as Partial<ClassroomSpeakerCounts> | undefined;
  const speakerCounts: ClassroomSpeakerCounts = {
    teacher: Number(rawCounts?.teacher ?? 0),
    peerInquisitive: Number(rawCounts?.peerInquisitive ?? 0),
    peerMisconception: Number(rawCounts?.peerMisconception ?? 0),
    learner: Number(rawCounts?.learner ?? 0),
  };

  const stageLearnerTurns = Number(metadata['stageLearnerTurns'] ?? 0);
  const autoNudgeEnabled =
    typeof metadata['autoNudgeEnabled'] === 'boolean' ? metadata['autoNudgeEnabled'] : true;

  return {
    resolvedMisconceptionIds,
    speakerCounts,
    stageLearnerTurns,
    autoNudgeEnabled,
  };
}

function learnerAddressedMisconception(
  learnerText: string,
  misconception: SlideMisconceptionCard | null,
): boolean {
  if (!misconception || !learnerText.trim()) return false;
  const lower = learnerText.toLowerCase();
  const hasCorrectionCue =
    /\b(actually|instead|not true|wrong|incorrect|because|depends|opposite|actually it|no,|nope|rather)\b/.test(
      lower,
    );
  const matchedKeywords = misconception.triggerKeywords.filter((kw) =>
    lower.includes(kw.toLowerCase()),
  ).length;
  return (hasCorrectionCue && matchedKeywords >= 1) || matchedKeywords >= 2;
}

function readLearnerProfile(metadata: Record<string, unknown>): ClassroomLearnerProfile {
  const raw = metadata['learnerProfile'] as Partial<ClassroomLearnerProfile> | undefined;
  if (!raw || typeof raw !== 'object') return DEFAULT_LEARNER_PROFILE;
  const toStrings = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return {
    strengths: toStrings(raw.strengths),
    weaknesses: toStrings(raw.weaknesses),
    misconceptions: toStrings(raw.misconceptions),
    source: raw.source === 'slm' ? 'slm' : 'heuristic',
    lastAnalyzedAt: typeof raw.lastAnalyzedAt === 'number' ? raw.lastAnalyzedAt : null,
    analyzedTurnCount: Number(raw.analyzedTurnCount ?? 0),
  };
}

@Injectable({ providedIn: 'root' })
export class ClassroomSessionService {
  private readonly db = inject(ClassroomDbService);
  private readonly synthesizer = inject(ClassroomSynthesizerService);
  private readonly reflection = inject(ClassroomReflectionService);
  private readonly amem = inject(ClassroomAmemService);
  private readonly quizService = inject(ClassroomQuizService);
  private readonly coordinator = inject(ModelEngineCoordinatorService);

  readonly session = signal<ClassroomSessionRecord | null>(null);
  readonly concepts = signal<readonly ConceptGraphNodeRecord[]>([]);
  readonly mastery = signal<readonly LearnerMasteryRecord[]>([]);
  readonly traces = signal<readonly TraceForestNodeRecord[]>([]);
  readonly lessonPlan = signal<ClassroomLessonPlan | null>(null);
  readonly activeSlideIndex = signal<number>(0);
  readonly dialogEntries = signal<readonly ClassroomDialogEntry[]>([]);
  readonly isLoading = signal<boolean>(false);
  readonly isGenerating = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly activeSpeaker = signal<'teacher' | 'learner' | 'peer_inquisitive' | 'peer_misconception'>('teacher');
  readonly peerReactions = signal<readonly ClassroomPeerReaction[]>([
    { role: 'peer_inquisitive', emote: 'thinking' },
    { role: 'peer_misconception', emote: 'chat' },
  ]);

  // Phase 2 multi-agent orchestration state
  readonly resolvedMisconceptionIds = signal<readonly string[]>([]);
  readonly speakerCounts = signal<ClassroomSpeakerCounts>(DEFAULT_SPEAKER_COUNTS);
  readonly stageLearnerTurns = signal<number>(0);
  readonly autoNudgeEnabled = signal<boolean>(true);
  readonly lastTurnReason = signal<string | null>(null);
  readonly lastPromptTokens = signal<number>(0);
  readonly inactivityNudgeSent = signal<boolean>(false);

  // Phase 3: Closed-Loop Memory, Mastery & Adaptive ZPD state
  readonly learnerProfile = signal<ClassroomLearnerProfile>(DEFAULT_LEARNER_PROFILE);
  readonly isReflecting = signal<boolean>(false);
  readonly lastReflectionNotice = signal<string | null>(null);
  readonly masteryClockMs = signal<number>(Date.now());
  private turnsSinceReflection = 0;

  // Phase 4: A-MEM cross-session links & Post-Class Adaptive Quiz
  readonly crossSessionLinks = signal<readonly ClassroomCrossSessionLink[]>([]);
  readonly isLinkingAmem = signal(false);
  readonly quizState = signal<ClassroomQuizState | null>(null);
  readonly isGeneratingQuiz = signal(false);
  readonly isGradingQuiz = signal(false);

  readonly effectiveMasterySnapshots = computed<readonly EffectiveMasterySnapshot[]>(() => {
    const now = this.masteryClockMs();
    const conceptList = this.concepts();
    const masteryByConcept = new Map(this.mastery().map((m) => [m.conceptId, m]));
    return conceptList.map((c) => {
      const m = masteryByConcept.get(c.id);
      const rawMastery = m?.mastery ?? 0;
      const stability = m?.stability ?? 1;
      const lastReviewedAt = m?.lastReviewedAt ?? null;
      const calc = computeEffectiveMasteryDeterministic({
        rawMastery,
        stabilityDays: stability,
        lastReviewedAt,
        nowMs: now,
      });
      return {
        conceptId: c.id,
        conceptLabel: c.label,
        rawMastery,
        effectiveMastery: calc.effectiveMastery,
        confidence: m?.confidence ?? 0,
        stability,
        retention: calc.retention,
        daysElapsed: calc.daysElapsed,
        isDue: calc.isDue,
        attempts: m?.attempts ?? 0,
        misconceptions: m?.misconceptions ?? [],
        lastReviewedAt,
        nextReviewAt: m?.nextReviewAt ?? null,
        zpdBand: calc.zpdBand,
        zpdDirective: calc.zpdDirective,
      };
    });
  });

  readonly activeMasterySnapshot = computed<EffectiveMasterySnapshot | null>(() => {
    const activeId = this.activeSlide()?.conceptId;
    if (!activeId) return null;
    return this.effectiveMasterySnapshots().find((s) => s.conceptId === activeId) ?? null;
  });

  readonly activeZpdBand = computed<ZpdBand>(() => this.activeMasterySnapshot()?.zpdBand ?? 'low');

  readonly dueConceptCount = computed<number>(
    () => this.effectiveMasterySnapshots().filter((s) => s.isDue).length,
  );

  readonly slides = computed<readonly ClassroomSlideCard[]>(() => this.lessonPlan()?.slides ?? []);
  readonly activeSlide = computed<ClassroomSlideCard | null>(() => {
    const list = this.slides();
    if (list.length === 0) return null;
    const idx = Math.max(0, Math.min(list.length - 1, this.activeSlideIndex()));
    return list[idx];
  });
  readonly activeMisconception = computed<SlideMisconceptionCard | null>(() => {
    const slide = this.activeSlide();
    if (!slide) return null;
    return ensureSlideMisconception(slide);
  });
  readonly isActiveMisconceptionResolved = computed<boolean>(() => {
    const misc = this.activeMisconception();
    if (!misc) return false;
    return this.resolvedMisconceptionIds().includes(misc.id);
  });

  private l1TraceId: string | null = null;
  private l2TraceByConcept = new Map<string, string>();
  private lastSilenceResetAt = Date.now();
  private nudgeTimerId: ReturnType<typeof setTimeout> | null = null;
  private checkinTimerId: ReturnType<typeof setTimeout> | null = null;

  async createSessionFromKb(options: {
    readonly documentIds: readonly string[];
    readonly topic?: string;
    readonly signal?: AbortSignal;
  }): Promise<ClassroomSessionRecord> {
    this.isGenerating.set(true);
    this.error.set(null);
    try {
      void ensureClassroomWasmReady();
      const synthesized = await this.synthesizer.synthesizeLesson({
        documentIds: options.documentIds,
        topic: options.topic,
        signal: options.signal,
      });

      const now = Date.now();
      const sessionId = `cls-${nanoid(10)}`;
      const slides = synthesized.lessonPlan.slides;
      const firstConceptId = slides[0]?.conceptId ?? null;

      const session: ClassroomSessionRecord = {
        id: sessionId,
        title: synthesized.title,
        topic: synthesized.topic,
        documentIds: [...options.documentIds],
        stage: 'introduce',
        status: 'active',
        activeConceptId: firstConceptId,
        lessonPlan: synthesized.lessonPlan as unknown as Record<string, unknown>,
        metadata: {
          generatedBy: synthesized.lessonPlan.generatedBy,
          modelId: synthesized.lessonPlan.modelId,
          slideCount: slides.length,
          resolvedMisconceptionIds: [],
          speakerCounts: { ...DEFAULT_SPEAKER_COUNTS, teacher: slides[0] ? 1 : 0 },
          stageLearnerTurns: 0,
          autoNudgeEnabled: true,
        },
        createdAt: now,
        updatedAt: now,
      };

      const concepts: Omit<ConceptGraphNodeRecord, 'hasEmbedding'>[] = slides.map((slide, idx) => ({
        id: slide.conceptId,
        sessionId,
        label: slide.title,
        summary: slide.summary,
        orderIndex: idx,
        prerequisiteIds: idx > 0 ? [slides[idx - 1].conceptId] : [],
        difficulty: slide.difficulty,
        sourceChunkIds: [...slide.sourceChunkIds],
        metadata: {
          keyPoints: slide.keyPoints,
          checkQuestion: slide.checkQuestion,
          misconception: slide.misconception ?? null,
        },
        createdAt: now,
        updatedAt: now,
      }));

      const mastery: LearnerMasteryRecord[] = slides.map((slide) => ({
        id: `mst-${nanoid(10)}`,
        conceptId: slide.conceptId,
        sessionId,
        mastery: 0,
        confidence: 0,
        stability: 1,
        misconceptions: [],
        attempts: 0,
        lastReviewedAt: null,
        nextReviewAt: null,
        updatedAt: now,
      }));

      const l1Id = `tr1-${nanoid(10)}`;
      const traces: Omit<TraceForestNodeRecord, 'hasEmbedding'>[] = [
        {
          id: l1Id,
          sessionId,
          parentId: null,
          level: 1,
          role: 'system',
          speakerId: 'system',
          conceptId: null,
          content: synthesized.lessonPlan.overview,
          metadata: { title: synthesized.title, generatedBy: synthesized.lessonPlan.generatedBy },
          createdAt: now,
        },
      ];

      if (slides[0]) {
        const l2Id = `tr2-${nanoid(10)}`;
        traces.push({
          id: l2Id,
          sessionId,
          parentId: l1Id,
          level: 2,
          role: 'system',
          speakerId: 'system',
          conceptId: slides[0].conceptId,
          content: `Slide 1: ${slides[0].title}`,
          metadata: { stage: 'introduce', orderIndex: 0 },
          createdAt: now + 1,
        });
        traces.push({
          id: `tr3-${nanoid(10)}`,
          sessionId,
          parentId: l2Id,
          level: 3,
          role: 'teacher',
          speakerId: 'teacher',
          conceptId: slides[0].conceptId,
          content: `${slides[0].teacherIntro}\n\n${slides[0].checkQuestion}`,
          metadata: { citations: slides[0].citations, stage: 'introduce' },
          createdAt: now + 2,
        });
      }

      const bundle = await this.db.createSession({ session, concepts, mastery, traces });
      this.applyBundle(bundle);
      this.scheduleInactivityTimers();
      return bundle.session;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create classroom session.';
      this.error.set(msg);
      throw err;
    } finally {
      this.isGenerating.set(false);
    }
  }

  async loadSession(id: string): Promise<boolean> {
    this.isLoading.set(true);
    this.error.set(null);
    this.clearInactivityTimers();
    try {
      void ensureClassroomWasmReady();
      const bundle = await this.db.getSession(id);
      if (!bundle) {
        this.session.set(null);
        this.error.set('Classroom session not found.');
        return false;
      }
      this.applyBundle(bundle);
      this.scheduleInactivityTimers();
      void this.refreshCrossSessionLinks();
      return true;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Failed to load classroom session.');
      return false;
    } finally {
      this.isLoading.set(false);
    }
  }

  clearInactivityTimers(): void {
    if (this.nudgeTimerId !== null) {
      clearTimeout(this.nudgeTimerId);
      this.nudgeTimerId = null;
    }
    if (this.checkinTimerId !== null) {
      clearTimeout(this.checkinTimerId);
      this.checkinTimerId = null;
    }
  }

  onLearnerTyping(): void {
    this.lastSilenceResetAt = Date.now();
    this.scheduleInactivityTimers();
  }

  async toggleAutoNudge(): Promise<void> {
    const next = !this.autoNudgeEnabled();
    this.autoNudgeEnabled.set(next);
    if (next) {
      this.scheduleInactivityTimers();
    } else {
      this.clearInactivityTimers();
    }
    await this.persistMetadata();
  }

  async setStage(targetStage: ClassroomPedagogicalStage): Promise<void> {
    const session = this.session();
    if (!session) return;

    const evalRes = evaluateStageDeterministic({
      currentStage: session.stage,
      stageTurns: this.dialogEntries().length,
      learnerTurnsInStage: this.stageLearnerTurns(),
      hasActiveMisconception: Boolean(this.activeMisconception()),
      misconceptionResolved: this.isActiveMisconceptionResolved(),
      manualTargetStage: targetStage,
    });

    if (!evalRes.changed) return;

    this.stageLearnerTurns.set(0);
    const updated = await this.db.updateSession({
      id: session.id,
      stage: evalRes.nextStage,
      metadata: this.buildMetadataPatch(session.metadata, { stageLearnerTurns: 0 }),
      updatedAt: Date.now(),
    });
    if (updated) {
      this.session.set(updated);
    }
    void this.runLearnerReflection('stage_change');
    if (evalRes.nextStage === 'reflect' && !this.quizState()) {
      void this.generateAdaptiveQuiz();
    }
    this.scheduleInactivityTimers();
  }

  async selectSlide(index: number): Promise<void> {
    const list = this.slides();
    const session = this.session();
    if (!session || list.length === 0) return;

    const bounded = Math.max(0, Math.min(list.length - 1, index));
    if (bounded === this.activeSlideIndex()) return;

    const slide = list[bounded];
    this.activeSlideIndex.set(bounded);
    this.activeSpeaker.set('teacher');
    this.stageLearnerTurns.set(0);
    this.inactivityNudgeSent.set(false);
    this.peerReactions.set([
      { role: 'peer_inquisitive', emote: 'spark' },
      { role: 'peer_misconception', emote: 'thinking' },
    ]);

    const updated = await this.db.updateSession({
      id: session.id,
      activeConceptId: slide.conceptId,
      stage: 'introduce',
      metadata: this.buildMetadataPatch(session.metadata, { stageLearnerTurns: 0 }),
      updatedAt: Date.now(),
    });
    if (updated) {
      this.session.set(updated);
    }

    void this.refreshCrossSessionLinks();

    if (!this.l2TraceByConcept.has(slide.conceptId) && this.l1TraceId) {
      const l2 = await this.db.appendTrace({
        id: `tr2-${nanoid(10)}`,
        sessionId: session.id,
        parentId: this.l1TraceId,
        level: 2,
        role: 'system',
        speakerId: 'system',
        conceptId: slide.conceptId,
        content: `Slide ${bounded + 1}: ${slide.title}`,
        metadata: { stage: 'introduce', orderIndex: bounded },
        createdAt: Date.now(),
      });
      this.l2TraceByConcept.set(slide.conceptId, l2.id);
      this.traces.update((prev) => [...prev, l2]);
    }
    this.scheduleInactivityTimers();
  }

  async triggerInactivityNudge(silenceMs = 15_000): Promise<void> {
    const session = this.session();
    if (!session || this.isGenerating() || !this.autoNudgeEnabled() || this.inactivityNudgeSent()) {
      return;
    }

    const lastSpeaker = this.dialogEntries().at(-1)?.speaker ?? null;
    const route = routeSpeakerDeterministic({
      stage: session.stage,
      learnerMessage: '',
      speakerCounts: this.speakerCounts(),
      lastSpeaker,
      hasActiveMisconception: Boolean(this.activeMisconception()),
      misconceptionResolved: this.isActiveMisconceptionResolved(),
      silenceMs,
      inactivityNudgeSent: this.inactivityNudgeSent(),
    });

    if (!route.shouldTrigger) return;

    this.inactivityNudgeSent.set(true);
    this.clearInactivityTimers();
    await this.generateAgentTurn({
      speaker: route.speaker,
      turnReason: route.reason,
      learnerMessage: '',
    });
  }

  async sendLearnerMessage(rawText: string): Promise<void> {
    const text = rawText.trim();
    const session = this.session();
    const slide = this.activeSlide();
    if (!text || !session || this.isGenerating()) return;

    this.clearInactivityTimers();
    this.inactivityNudgeSent.set(false);
    this.isGenerating.set(true);
    this.error.set(null);

    const conceptId = slide?.conceptId ?? null;
    const parentL2Id = (conceptId ? this.l2TraceByConcept.get(conceptId) : null) ?? this.l1TraceId;
    const now = Date.now();

    try {
      const lastSpeaker = this.dialogEntries().at(-1)?.speaker ?? null;
      const activeMisc = this.activeMisconception();
      let miscResolved = this.isActiveMisconceptionResolved();

      // Update speaker counts for learner turn
      const nextLearnerCount = this.speakerCounts().learner + 1;
      const updatedCounts: ClassroomSpeakerCounts = {
        ...this.speakerCounts(),
        learner: nextLearnerCount,
      };
      this.speakerCounts.set(updatedCounts);
      this.stageLearnerTurns.update((n) => n + 1);

      this.activeSpeaker.set('learner');
      const learnerTrace = await this.db.appendTrace({
        id: `tr3-${nanoid(10)}`,
        sessionId: session.id,
        parentId: parentL2Id,
        level: 3,
        role: 'learner',
        speakerId: 'learner',
        conceptId,
        content: text,
        metadata: { stage: session.stage },
        createdAt: now,
      });
      this.traces.update((prev) => [...prev, learnerTrace]);
      this.dialogEntries.update((prev) => [
        ...prev,
        {
          id: learnerTrace.id,
          speaker: 'learner',
          speakerLabel: 'You',
          text,
          conceptId,
          citations: [],
          timestamp: now,
          stage: session.stage,
        },
      ]);

      // Check deterministic heuristic resolution of Sam's misconception
      let misconceptionJustResolved = false;
      if (activeMisc && !miscResolved && learnerAddressedMisconception(text, activeMisc)) {
        miscResolved = true;
        misconceptionJustResolved = true;
        this.markMisconceptionResolved(activeMisc.id);
      }

      // Immediate deterministic mastery transition on learner turn (hybrid update)
      if (conceptId) {
        await this.applyMasteryEvent(
          conceptId,
          misconceptionJustResolved ? 'misconception_resolved' : 'learner_turn',
        );
      }

      // Route next speaker deterministically (handles @mentions, stage rules, ZPD band, turn balance)
      const route = routeSpeakerDeterministic({
        stage: session.stage,
        learnerMessage: text,
        speakerCounts: updatedCounts,
        lastSpeaker,
        hasActiveMisconception: Boolean(activeMisc),
        misconceptionResolved: miscResolved,
        zpdBand: this.activeZpdBand(),
      });

      const outcome = await this.generateAgentTurnInternal({
        speaker: route.speaker,
        turnReason: route.reason,
        learnerMessage: route.cleanedMessage || text,
        misconceptionResolved: miscResolved,
      });

      if (outcome.misconceptionResolvedHint && activeMisc && !miscResolved) {
        miscResolved = true;
        this.markMisconceptionResolved(activeMisc.id);
        if (conceptId) {
          await this.applyMasteryEvent(conceptId, 'misconception_resolved');
        }
      }

      // Evaluate hybrid 4-stage FSM progression after the turn completes
      const stageEval = evaluateStageDeterministic({
        currentStage: session.stage,
        stageTurns: this.dialogEntries().length,
        learnerTurnsInStage: this.stageLearnerTurns(),
        hasActiveMisconception: Boolean(activeMisc),
        misconceptionResolved: miscResolved,
        advanceHint: outcome.stageAdvanceHint,
      });

      const nextStageTurns = stageEval.changed ? 0 : this.stageLearnerTurns();
      this.stageLearnerTurns.set(nextStageTurns);
      this.turnsSinceReflection++;

      const updatedSession = await this.db.updateSession({
        id: session.id,
        stage: stageEval.nextStage,
        metadata: this.buildMetadataPatch(session.metadata, {
          stageLearnerTurns: nextStageTurns,
        }),
        updatedAt: Date.now(),
      });
      if (updatedSession) {
        this.session.set(updatedSession);
      }

      // Phase 3: auto-run batched Mem0 reflection on stage transition OR every 4 learner turns
      if (stageEval.changed) {
        void this.runLearnerReflection('stage_change');
      } else if (this.turnsSinceReflection >= 4) {
        void this.runLearnerReflection('turn_batch');
      }
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      this.isGenerating.set(false);
      this.scheduleInactivityTimers();
    }
  }

  private async generateAgentTurn(params: {
    readonly speaker: ClassroomAvatarRole;
    readonly turnReason: string;
    readonly learnerMessage: string;
  }): Promise<void> {
    if (this.isGenerating()) return;
    this.isGenerating.set(true);
    try {
      await this.generateAgentTurnInternal({
        ...params,
        misconceptionResolved: this.isActiveMisconceptionResolved(),
      });
      await this.persistMetadata();
    } finally {
      this.isGenerating.set(false);
    }
  }

  private async generateAgentTurnInternal(params: {
    readonly speaker: ClassroomAvatarRole;
    readonly turnReason: string;
    readonly learnerMessage: string;
    readonly misconceptionResolved: boolean;
  }): Promise<{ misconceptionResolvedHint: boolean; stageAdvanceHint: boolean }> {
    const session = this.session();
    const slide = this.activeSlide();
    if (!session) {
      return { misconceptionResolvedHint: false, stageAdvanceHint: false };
    }

    const conceptId = slide?.conceptId ?? null;
    const parentL2Id = (conceptId ? this.l2TraceByConcept.get(conceptId) : null) ?? this.l1TraceId;
    const persona = CLASSROOM_SYMBOLIC_PERSONAS[params.speaker];
    const activeMisc = this.activeMisconception();

    const query = slide
      ? `${slide.title} ${params.learnerMessage}`.trim()
      : params.learnerMessage || session.title;
    const chunks = await this.db.searchChunksForDocs(session.documentIds, query, 3);
    const citations = chunksToCitations(chunks);

    const stageEval = evaluateStageDeterministic({
      currentStage: session.stage,
      stageTurns: this.dialogEntries().length,
      learnerTurnsInStage: this.stageLearnerTurns(),
      hasActiveMisconception: Boolean(activeMisc),
      misconceptionResolved: params.misconceptionResolved,
    });

    const recentTurns = this.dialogEntries();
    const recentSameSpeaker = recentTurns
      .filter((t) => t.speaker === params.speaker)
      .slice(-4)
      .map((t) => t.text);

    const engine = this.coordinator.activeEngine();
    const modelId = this.coordinator.activeModelId();
    const canUseSlm = Boolean(engine && this.coordinator.engineStatus() === 'ready' && modelId);

    let replyText = '';
    let misconceptionResolvedHint = false;
    let stageAdvanceHint = false;

    if (canUseSlm && engine && modelId) {
      let retryFeedback: string | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const activeSnapshot = this.activeMasterySnapshot();
          const assembled = assembleClassroomPrompt({
            role: params.speaker,
            stage: session.stage,
            suggestedMoves: stageEval.suggestedMoves,
            slide,
            sessionTitle: session.title,
            misconception: activeMisc,
            misconceptionResolved: params.misconceptionResolved,
            recentTurns,
            kbChunks: chunks,
            learnerMessage: params.learnerMessage,
            turnReason: params.turnReason,
            retryFeedback,
            zpdBand: activeSnapshot?.zpdBand ?? null,
            zpdDirective: activeSnapshot?.zpdDirective ?? null,
            effectiveMastery: activeSnapshot?.effectiveMastery ?? null,
            learnerProfile: this.learnerProfile(),
            crossSessionLinks: this.crossSessionLinks(),
          });
          this.lastPromptTokens.set(assembled.estimatedInputTokens);

          const res = await engine.chat.completion({
            model: modelId,
            rawMode: true,
            temperature: params.speaker === 'teacher' ? 0.35 : 0.55,
            max_tokens: persona.maxTokens,
            messages: [
              { role: 'system', content: assembled.systemPrompt },
              { role: 'user', content: assembled.userPrompt },
            ],
          });

          const rawOut = res.choices[0]?.message?.content ?? '';
          const parsed = parseClassroomAgentOutput(rawOut);
          const candidate = capOutputTokens(parsed.utterance, persona.maxTokens);

          const guardrail = checkClassroomPersonaGuardrails({
            role: params.speaker,
            candidate,
            recentSameSpeakerUtterances: recentSameSpeaker,
            hasUnresolvedMisconception:
              Boolean(activeMisc) && !params.misconceptionResolved,
          });

          replyText = candidate;
          misconceptionResolvedHint = parsed.misconceptionResolvedHint;
          stageAdvanceHint = parsed.stageAdvanceHint;

          if (guardrail.ok || !candidate) {
            break;
          }
          retryFeedback =
            guardrail.reason === 'repetitive_utterance'
              ? 'Avoid repeating wording from your previous turn; phrase a fresh angle'
              : 'Stay strictly in character as a classmate without lecturing or abandoning your misconception prematurely';
        } catch (err) {
          console.warn(`[ClassroomSession] ${persona.displayName} SLM call failed:`, err);
          break;
        }
      }
    }

    if (!replyText) {
      replyText = this.buildFallbackUtterance({
        speaker: params.speaker,
        slide,
        chunks,
        sessionTitle: session.title,
        misconception: activeMisc,
        misconceptionResolved: params.misconceptionResolved,
        turnReason: params.turnReason,
      });
    }

    const replyTime = Date.now();
    const trace = await this.db.appendTrace({
      id: `tr3-${nanoid(10)}`,
      sessionId: session.id,
      parentId: parentL2Id,
      level: 3,
      role: params.speaker,
      speakerId: params.speaker,
      conceptId,
      content: replyText,
      metadata: {
        citations,
        stage: session.stage,
        turnReason: params.turnReason,
      },
      createdAt: replyTime,
    });

    this.incrementSpeakerCount(params.speaker);
    this.activeSpeaker.set(params.speaker);
    this.lastTurnReason.set(params.turnReason);
    this.updatePeerReactionsForSpeaker(params.speaker, params.misconceptionResolved);

    this.traces.update((prev) => [...prev, trace]);
    this.dialogEntries.update((prev) => [
      ...prev,
      {
        id: trace.id,
        speaker: params.speaker,
        speakerLabel: persona.displayName,
        text: replyText,
        conceptId,
        citations,
        timestamp: replyTime,
        turnReason: params.turnReason,
        stage: session.stage,
      },
    ]);

    return { misconceptionResolvedHint, stageAdvanceHint };
  }

  private buildFallbackUtterance(params: {
    readonly speaker: ClassroomAvatarRole;
    readonly slide: ClassroomSlideCard | null;
    readonly chunks: readonly ClassroomSampledChunk[];
    readonly sessionTitle: string;
    readonly misconception: SlideMisconceptionCard | null;
    readonly misconceptionResolved: boolean;
    readonly turnReason: string;
  }): string {
    const title = params.slide?.title ?? params.sessionTitle;
    if (params.speaker === 'peer_misconception') {
      if (params.misconception && !params.misconceptionResolved) {
        return params.misconception.statement;
      }
      return `Okay, that actually makes more sense now about "${title}". Thanks for clearing that up!`;
    }
    if (params.speaker === 'peer_inquisitive') {
      if (params.turnReason === 'inactivity_peer_nudge') {
        return `Hey — while we're on "${title}", what part do you think matters most to remember?`;
      }
      return `Good point on "${title}". How would you connect that to an example from the notes?`;
    }
    if (params.turnReason === 'inactivity_teacher_checkin') {
      return `No rush! Want to test Sam's idea on "${title}", or move to the next slide?`;
    }
    if (params.chunks.length > 0) {
      const top = params.chunks[0];
      const snippet = top.content.replace(/\s+/g, ' ').trim().slice(0, 220);
      return `From your notes [1] (${top.documentTitle}, p.${top.pageNumber}): "${snippet}…" How does that connect to what you asked?`;
    }
    return `Let's stay focused on "${title}". Load a local model in Models for richer Teacher, Alex, and Sam replies, or step to the next slide.`;
  }

  private incrementSpeakerCount(role: ClassroomAvatarRole): void {
    this.speakerCounts.update((prev) => ({
      ...prev,
      teacher: role === 'teacher' ? prev.teacher + 1 : prev.teacher,
      peerInquisitive:
        role === 'peer_inquisitive' ? prev.peerInquisitive + 1 : prev.peerInquisitive,
      peerMisconception:
        role === 'peer_misconception' ? prev.peerMisconception + 1 : prev.peerMisconception,
    }));
  }

  private markMisconceptionResolved(misconceptionId: string): void {
    this.resolvedMisconceptionIds.update((prev) =>
      prev.includes(misconceptionId) ? prev : [...prev, misconceptionId],
    );
  }

  private updatePeerReactionsForSpeaker(
    speaker: ClassroomAvatarRole,
    misconceptionResolved: boolean,
  ): void {
    if (speaker === 'peer_misconception') {
      this.peerReactions.set([
        { role: 'peer_inquisitive', emote: 'thinking' },
        { role: 'peer_misconception', emote: misconceptionResolved ? 'check' : 'alert' },
      ]);
    } else if (speaker === 'peer_inquisitive') {
      this.peerReactions.set([
        { role: 'peer_inquisitive', emote: 'spark' },
        { role: 'peer_misconception', emote: misconceptionResolved ? 'check' : 'thinking' },
      ]);
    } else {
      this.peerReactions.set([
        { role: 'peer_inquisitive', emote: 'check' },
        { role: 'peer_misconception', emote: misconceptionResolved ? 'check' : 'thinking' },
      ]);
    }
  }

  private scheduleInactivityTimers(): void {
    this.clearInactivityTimers();
    if (!this.session() || !this.autoNudgeEnabled() || this.inactivityNudgeSent()) {
      return;
    }

    const elapsed = Date.now() - this.lastSilenceResetAt;
    const peerDelay = Math.max(1000, 15_000 - elapsed);
    const teacherDelay = Math.max(2000, 60_000 - elapsed);

    this.nudgeTimerId = setTimeout(() => {
      void this.triggerInactivityNudge(15_000);
    }, peerDelay);

    this.checkinTimerId = setTimeout(() => {
      void this.triggerInactivityNudge(60_000);
    }, teacherDelay);
  }

  private buildMetadataPatch(
    base: Record<string, unknown>,
    overrides: Partial<{ stageLearnerTurns: number }>,
  ): Record<string, unknown> {
    return {
      ...base,
      resolvedMisconceptionIds: [...this.resolvedMisconceptionIds()],
      speakerCounts: { ...this.speakerCounts() },
      stageLearnerTurns: overrides.stageLearnerTurns ?? this.stageLearnerTurns(),
      autoNudgeEnabled: this.autoNudgeEnabled(),
      learnerProfile: this.learnerProfile(),
      crossSessionLinks: this.crossSessionLinks(),
      quizState: this.quizState(),
    };
  }

  async analyzeLearnerProfileNow(): Promise<void> {
    await this.runLearnerReflection('manual');
  }

  private async applyMasteryEvent(
    conceptId: string,
    event: MasteryTransitionEvent,
    extraMisconceptions?: readonly string[],
  ): Promise<void> {
    const session = this.session();
    if (!session) return;
    const concept = this.concepts().find((c) => c.id === conceptId);
    const existing = this.mastery().find((m) => m.conceptId === conceptId);
    const now = Date.now();
    const transition = evaluateMasteryTransitionDeterministic({
      currentMastery: existing?.mastery ?? 0,
      currentConfidence: existing?.confidence ?? 0,
      currentStability: existing?.stability ?? 1,
      currentAttempts: existing?.attempts ?? 0,
      difficulty: concept?.difficulty ?? 0.5,
      event,
      nowMs: now,
    });

    const mergedMisc = extraMisconceptions
      ? Array.from(new Set([...(existing?.misconceptions ?? []), ...extraMisconceptions])).slice(0, 5)
      : existing?.misconceptions ?? [];

    const nextRow: LearnerMasteryRecord = {
      id: existing?.id ?? `mst-${nanoid(10)}`,
      conceptId,
      sessionId: session.id,
      mastery: transition.mastery,
      confidence: transition.confidence,
      stability: transition.stability,
      misconceptions: mergedMisc,
      attempts: transition.attempts,
      lastReviewedAt: transition.lastReviewedAt,
      nextReviewAt: transition.nextReviewAt,
      updatedAt: now,
    };

    const saved = await this.db.upsertMastery([nextRow]);
    const persisted = saved[0] ?? nextRow;
    this.mastery.update((prev) => {
      const idx = prev.findIndex((m) => m.conceptId === conceptId);
      if (idx < 0) return [...prev, persisted];
      const copy = [...prev];
      copy[idx] = persisted;
      return copy;
    });
    this.masteryClockMs.set(now);
  }

  private async runLearnerReflection(
    trigger: 'stage_change' | 'turn_batch' | 'manual',
  ): Promise<void> {
    const session = this.session();
    if (!session || this.isReflecting()) return;
    if (this.dialogEntries().length === 0) return;

    this.isReflecting.set(true);
    this.turnsSinceReflection = 0;
    try {
      const activeConcept =
        this.concepts().find((c) => c.id === this.activeSlide()?.conceptId) ?? null;
      const out = await this.reflection.extractLearnerProfile({
        sessionId: session.id,
        sessionTitle: session.title,
        activeConcept,
        dialogEntries: this.dialogEntries(),
        mastery: this.mastery(),
        concepts: this.concepts(),
        resolvedMisconceptionIds: this.resolvedMisconceptionIds(),
        existingProfile: this.learnerProfile(),
      });

      this.learnerProfile.set(out.profile);
      if (activeConcept && (out.masteryEvent || out.conceptMisconceptions.length > 0)) {
        await this.applyMasteryEvent(
          activeConcept.id,
          out.masteryEvent ?? 'reflection_boost',
          out.conceptMisconceptions,
        );
      }

      await this.persistMetadata();
      const label =
        trigger === 'stage_change'
          ? 'Stage reflection updated'
          : trigger === 'turn_batch'
            ? 'Turn-batch profile updated'
            : 'Profile analyzed';
      this.lastReflectionNotice.set(
        `${label} (${out.profile.source}${out.mirroredToGlobalMem0 ? ' + Mem0' : ''})`,
      );
    } catch (err) {
      console.warn('[ClassroomSession] Reflection error:', err);
    } finally {
      this.isReflecting.set(false);
    }
  }

  private async persistMetadata(): Promise<void> {
    const session = this.session();
    if (!session) return;
    const updated = await this.db.updateSession({
      id: session.id,
      metadata: this.buildMetadataPatch(session.metadata, {}),
      updatedAt: Date.now(),
    });
    if (updated) {
      this.session.set(updated);
    }
  }

  private applyBundle(bundle: ClassroomSessionBundle): void {
    this.session.set(bundle.session);
    this.concepts.set(bundle.concepts);
    this.mastery.set(bundle.mastery);
    this.traces.set(bundle.traces);

    const plan = readLessonPlan(bundle.session.lessonPlan);
    this.lessonPlan.set(plan);

    const p2 = readMetadataPhase2(bundle.session.metadata);
    this.resolvedMisconceptionIds.set(p2.resolvedMisconceptionIds);
    this.speakerCounts.set(p2.speakerCounts);
    this.stageLearnerTurns.set(p2.stageLearnerTurns);
    this.autoNudgeEnabled.set(p2.autoNudgeEnabled);
    this.learnerProfile.set(readLearnerProfile(bundle.session.metadata));
    const rawLinks = bundle.session.metadata['crossSessionLinks'];
    this.crossSessionLinks.set(
      Array.isArray(rawLinks) ? (rawLinks as ClassroomCrossSessionLink[]) : [],
    );
    const rawQuiz = bundle.session.metadata['quizState'];
    this.quizState.set(
      rawQuiz && typeof rawQuiz === 'object' ? (rawQuiz as ClassroomQuizState) : null,
    );
    this.turnsSinceReflection = 0;
    this.lastReflectionNotice.set(null);
    this.masteryClockMs.set(Date.now());
    this.inactivityNudgeSent.set(false);
    this.lastSilenceResetAt = Date.now();

    const activeIdx = bundle.session.activeConceptId
      ? plan.slides.findIndex((s) => s.conceptId === bundle.session.activeConceptId)
      : 0;
    this.activeSlideIndex.set(activeIdx >= 0 ? activeIdx : 0);

    this.l1TraceId = bundle.traces.find((t) => t.level === 1)?.id ?? null;
    this.l2TraceByConcept = new Map();
    for (const t of bundle.traces) {
      if (t.level === 2 && t.conceptId) {
        this.l2TraceByConcept.set(t.conceptId, t.id);
      }
    }

    const dialogRoles = new Set<ClassroomSpeakerRole>([
      'teacher',
      'learner',
      'peer_inquisitive',
      'peer_misconception',
    ]);
    const entries: ClassroomDialogEntry[] = bundle.traces
      .filter((t) => t.level === 3 && dialogRoles.has(t.role))
      .map((t) => ({
        id: t.id,
        speaker: t.role,
        speakerLabel: speakerDisplayLabel(t.role),
        text: t.content,
        conceptId: t.conceptId,
        citations: Array.isArray(t.metadata['citations'])
          ? (t.metadata['citations'] as ClassroomCitation[])
          : [],
        timestamp: t.createdAt,
        turnReason:
          typeof t.metadata['turnReason'] === 'string' ? t.metadata['turnReason'] : null,
        stage:
          typeof t.metadata['stage'] === 'string'
            ? (t.metadata['stage'] as ClassroomPedagogicalStage)
            : null,
      }));
    this.dialogEntries.set(entries);

    const lastSpeaker = entries.at(-1)?.speaker ?? 'teacher';
    this.activeSpeaker.set(lastSpeaker === 'system' ? 'teacher' : lastSpeaker);
  }

  // ---- Phase 4: A-MEM, Adaptive Quiz, Markdown Export ----

  async refreshCrossSessionLinks(): Promise<void> {
    const session = this.session();
    const activeSlide = this.activeSlide();
    if (!session || !activeSlide || this.isLinkingAmem()) return;

    const concept = this.concepts().find((c) => c.id === activeSlide.conceptId);
    if (!concept) return;

    this.isLinkingAmem.set(true);
    try {
      const links = await this.amem.findCrossSessionLinks(session.id, concept, 3);
      this.crossSessionLinks.set(links);
      await this.persistMetadata();
    } catch (err) {
      console.warn('[ClassroomSession] A-MEM link refresh failed:', err);
    } finally {
      this.isLinkingAmem.set(false);
    }
  }

  async generateAdaptiveQuiz(): Promise<ClassroomQuizState | null> {
    const session = this.session();
    if (!session || this.isGeneratingQuiz()) return null;

    this.isGeneratingQuiz.set(true);
    try {
      const state = await this.quizService.generateQuiz({
        sessionTitle: session.title,
        concepts: this.concepts(),
        slides: this.slides(),
        snapshots: this.effectiveMasterySnapshots(),
        learnerProfile: this.learnerProfile(),
        maxQuestions: 4,
      });
      this.quizState.set(state);
      await this.persistMetadata();
      return state;
    } catch (err) {
      console.warn('[ClassroomSession] Quiz generation failed:', err);
      return null;
    } finally {
      this.isGeneratingQuiz.set(false);
    }
  }

  async submitQuizAnswer(params: {
    readonly questionId: string;
    readonly userAnswer: string;
    readonly selectedOptionIndex: number | null;
  }): Promise<void> {
    const current = this.quizState();
    if (!current || this.isGradingQuiz()) return;
    if (current.answers.some((a) => a.questionId === params.questionId)) return;

    const question = current.questions.find((q) => q.id === params.questionId);
    if (!question) return;

    this.isGradingQuiz.set(true);
    try {
      const graded = await this.quizService.gradeAnswer(question, {
        userAnswer: params.userAnswer,
        selectedOptionIndex: params.selectedOptionIndex,
      });
      const nextAnswers = [...current.answers, graded];
      const completedAt =
        nextAnswers.length >= current.questions.length ? Date.now() : current.completedAt;
      this.quizState.set({ ...current, answers: nextAnswers, completedAt });

      // Update concept mastery immediately from quiz evidence
      await this.applyMasteryEvent(
        question.conceptId,
        graded.isCorrect ? 'strong_explanation' : 'struggled',
      );
      await this.persistMetadata();
    } catch (err) {
      console.warn('[ClassroomSession] Quiz grading failed:', err);
    } finally {
      this.isGradingQuiz.set(false);
    }
  }

  buildMarkdownExport(): { readonly filename: string; readonly markdown: string } | null {
    const session = this.session();
    const plan = this.lessonPlan();
    if (!session || !plan) return null;

    const markdown = buildClassroomMarkdownExport({
      session,
      lessonPlan: plan,
      snapshots: this.effectiveMasterySnapshots(),
      learnerProfile: this.learnerProfile(),
      crossSessionLinks: this.crossSessionLinks(),
      quiz: this.quizState(),
      dialogEntries: this.dialogEntries(),
    });
    return { filename: slugifyClassroomFilename(session.title), markdown };
  }

  exportSessionMarkdown(): void {
    const payload = this.buildMarkdownExport();
    if (!payload || typeof document === 'undefined') return;

    const blob = new Blob([payload.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = payload.filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
