import { computed, inject, Injectable, signal } from '@angular/core';
import { nanoid } from 'nanoid';
import { ModelEngineCoordinatorService } from '../ai-engines/model-engine-coordinator.service';
import { ClassroomDbService } from './classroom-db.service';
import { ClassroomSynthesizerService } from './classroom-synthesizer.service';
import type {
  ClassroomCitation,
  ClassroomDialogEntry,
  ClassroomLessonPlan,
  ClassroomPeerReaction,
  ClassroomSampledChunk,
  ClassroomSessionBundle,
  ClassroomSessionRecord,
  ClassroomSlideCard,
  ConceptGraphNodeRecord,
  LearnerMasteryRecord,
  TraceForestNodeRecord,
} from './classroom.types';

function readLessonPlan(raw: Record<string, unknown>): ClassroomLessonPlan {
  const slidesRaw = Array.isArray(raw['slides']) ? (raw['slides'] as ClassroomSlideCard[]) : [];
  return {
    generatedBy: raw['generatedBy'] === 'slm' ? 'slm' : 'heuristic',
    modelId: typeof raw['modelId'] === 'string' ? raw['modelId'] : null,
    overview: typeof raw['overview'] === 'string' ? raw['overview'] : '',
    slides: slidesRaw,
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

@Injectable({ providedIn: 'root' })
export class ClassroomSessionService {
  private readonly db = inject(ClassroomDbService);
  private readonly synthesizer = inject(ClassroomSynthesizerService);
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

  readonly slides = computed<readonly ClassroomSlideCard[]>(() => this.lessonPlan()?.slides ?? []);
  readonly activeSlide = computed<ClassroomSlideCard | null>(() => {
    const list = this.slides();
    if (list.length === 0) return null;
    const idx = Math.max(0, Math.min(list.length - 1, this.activeSlideIndex()));
    return list[idx];
  });

  private l1TraceId: string | null = null;
  private l2TraceByConcept = new Map<string, string>();

  async createSessionFromKb(options: {
    readonly documentIds: readonly string[];
    readonly topic?: string;
    readonly signal?: AbortSignal;
  }): Promise<ClassroomSessionRecord> {
    this.isGenerating.set(true);
    this.error.set(null);
    try {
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
          metadata: { citations: slides[0].citations },
          createdAt: now + 2,
        });
      }

      const bundle = await this.db.createSession({ session, concepts, mastery, traces });
      this.applyBundle(bundle);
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
    try {
      const bundle = await this.db.getSession(id);
      if (!bundle) {
        this.session.set(null);
        this.error.set('Classroom session not found.');
        return false;
      }
      this.applyBundle(bundle);
      return true;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Failed to load classroom session.');
      return false;
    } finally {
      this.isLoading.set(false);
    }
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
    this.peerReactions.set([
      { role: 'peer_inquisitive', emote: 'spark' },
      { role: 'peer_misconception', emote: 'thinking' },
    ]);

    const updated = await this.db.updateSession({
      id: session.id,
      activeConceptId: slide.conceptId,
      updatedAt: Date.now(),
    });
    if (updated) {
      this.session.set(updated);
    }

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
        metadata: { stage: session.stage, orderIndex: bounded },
        createdAt: Date.now(),
      });
      this.l2TraceByConcept.set(slide.conceptId, l2.id);
      this.traces.update((prev) => [...prev, l2]);
    }
  }

  async sendLearnerMessage(rawText: string): Promise<void> {
    const text = rawText.trim();
    const session = this.session();
    const slide = this.activeSlide();
    if (!text || !session || this.isGenerating()) return;

    this.isGenerating.set(true);
    this.error.set(null);
    const conceptId = slide?.conceptId ?? null;
    const parentL2Id = (conceptId ? this.l2TraceByConcept.get(conceptId) : null) ?? this.l1TraceId;
    const now = Date.now();

    try {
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
        metadata: {},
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
        },
      ]);

      // Retrieve grounded chunks strictly from this session's KB documents
      const query = slide ? `${slide.title} ${text}` : text;
      const chunks = await this.db.searchChunksForDocs(session.documentIds, query, 3);
      const citations = chunksToCitations(chunks);

      const engine = this.coordinator.activeEngine();
      const modelId = this.coordinator.activeModelId();
      let replyText = '';

      if (engine && this.coordinator.engineStatus() === 'ready' && modelId) {
        try {
          const kbContext = chunks
            .map((c, idx) => `[${idx + 1}] (${c.documentTitle}, p.${c.pageNumber}): ${c.content.slice(0, 600)}`)
            .join('\n\n');

          const systemPrompt = [
            'You are a warm, concise classroom Teacher leading a 2D virtual lesson.',
            'Ground every factual claim ONLY in the provided Knowledge Base excerpts. Cite sources inline using [1], [2], etc.',
            'Keep your response under 4 short sentences. End with one brief follow-up question or nudge for the learner.',
          ].join('\n');

          const userPrompt = [
            slide ? `Active slide: ${slide.title} — ${slide.summary}` : '',
            kbContext ? `\nKnowledge Base excerpts:\n${kbContext}` : '',
            `\nLearner says: ${text}`,
          ].join('\n');

          const res = await engine.chat.completion({
            model: modelId,
            rawMode: true,
            temperature: 0.35,
            max_tokens: 280,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          });
          replyText = (res.choices[0]?.message?.content ?? '').trim();
        } catch (err) {
          console.warn('[ClassroomSession] Teacher SLM call failed, using grounded fallback:', err);
        }
      }

      if (!replyText) {
        if (chunks.length > 0) {
          const top = chunks[0];
          const snippet = top.content.replace(/\s+/g, ' ').trim().slice(0, 220);
          replyText = `From your notes [1] (${top.documentTitle}, p.${top.pageNumber}): "${snippet}…" How does that connect to what you asked?`;
        } else {
          replyText = `Let's stay focused on "${slide?.title ?? session.title}". No local model is loaded right now—load a model in Models for richer Teacher replies, or step to the next slide to continue.`;
        }
      }

      const replyTime = Date.now();
      const teacherTrace = await this.db.appendTrace({
        id: `tr3-${nanoid(10)}`,
        sessionId: session.id,
        parentId: parentL2Id,
        level: 3,
        role: 'teacher',
        speakerId: 'teacher',
        conceptId,
        content: replyText,
        metadata: { citations },
        createdAt: replyTime,
      });

      this.activeSpeaker.set('teacher');
      this.peerReactions.set([
        { role: 'peer_inquisitive', emote: 'check' },
        { role: 'peer_misconception', emote: 'thinking' },
      ]);

      this.traces.update((prev) => [...prev, teacherTrace]);
      this.dialogEntries.update((prev) => [
        ...prev,
        {
          id: teacherTrace.id,
          speaker: 'teacher',
          speakerLabel: 'Teacher',
          text: replyText,
          conceptId,
          citations,
          timestamp: replyTime,
        },
      ]);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      this.isGenerating.set(false);
    }
  }

  private applyBundle(bundle: ClassroomSessionBundle): void {
    this.session.set(bundle.session);
    this.concepts.set(bundle.concepts);
    this.mastery.set(bundle.mastery);
    this.traces.set(bundle.traces);

    const plan = readLessonPlan(bundle.session.lessonPlan);
    this.lessonPlan.set(plan);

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

    const entries: ClassroomDialogEntry[] = bundle.traces
      .filter((t) => t.level === 3 && (t.role === 'teacher' || t.role === 'learner'))
      .map((t) => ({
        id: t.id,
        speaker: t.role,
        speakerLabel: t.role === 'teacher' ? 'Teacher' : 'You',
        text: t.content,
        conceptId: t.conceptId,
        citations: Array.isArray(t.metadata['citations'])
          ? (t.metadata['citations'] as ClassroomCitation[])
          : [],
        timestamp: t.createdAt,
      }));
    this.dialogEntries.set(entries);
    this.activeSpeaker.set('teacher');
  }
}
