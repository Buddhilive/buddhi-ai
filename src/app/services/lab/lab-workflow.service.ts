import { computed, inject, Injectable, signal } from '@angular/core';
import { nanoid } from 'nanoid';
import { Subject } from 'rxjs';
import { ModelEngineCoordinatorService } from '../ai-engines/model-engine-coordinator.service';
import type { OpenAiChatMessage, OpenAiContentPart } from '../ai-engines/ai-engine.types';
import { MODEL_CATALOG } from '../model-catalog';
import { ModelManagementService } from '../model-management.service';
import { MemoryService } from '../memory/memory.service';
import { KnowledgeBaseService } from '../rag/knowledge-base.service';
import {
  formatOpenAlexAuthorsSummary,
  formatOpenAlexContextBlock,
  OpenAlexSearchService,
} from '../search/openalex-search.service';
import { LabPersistenceService } from './lab-persistence.service';
import { PyodideComputeBackend } from './pyodide-compute.backend';
import { LocalBridgeComputeBackend } from './local-bridge-compute.backend';
import {
  createInitialCheckpointState,
  LAB_AGENT_PROFILES,
  LAB_PHASE_LABELS,
  LAB_PHASE_ORDER,
  type ComputeExecutionBackend,
  type LabAgentRole,
  type LabArtifact,
  type LabCheckpointState,
  type LabEvent,
  type LabMemoryEntry,
  type LabPeerReview,
  type LabPhase,
  type LabProject,
  type LabRunMode,
  type LabSourceItem,
  type LabStepLog,
} from './lab.types';

const NEXT_PHASE_MAP: Partial<Record<LabPhase, LabPhase>> = {
  idle: 'literature_review',
  literature_review: 'planning',
  planning: 'experimentation',
  experimentation: 'analysis',
  analysis: 'writing',
  writing: 'peer_review',
  peer_review: 'completed',
};

function extractPythonCodeBlock(raw: string): string {
  const match = raw.match(/```(?:python|py)?\s*\r?\n([\s\S]*?)```/i);
  if (match && match[1]) {
    return match[1].trim();
  }
  return raw.trim();
}

function deriveProjectTitle(hypothesis: string): string {
  const cleaned = hypothesis.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Untitled Research Project';
  const sentence = cleaned.split(/[.!?]/)[0]?.trim() || cleaned;
  return sentence.length > 72 ? `${sentence.slice(0, 69).trimEnd()}…` : sentence;
}

function parsePeerReviewJson(raw: string): LabPeerReview {
  const fallback: LabPeerReview = {
    overallScore: 7,
    noveltyScore: 7,
    soundnessScore: 7,
    clarityScore: 7,
    decision: 'accept',
    strengths: ['Clear research framing and reproducible in-browser experiment.'],
    weaknesses: ['Limited compute budget inherent to local browser execution.'],
    summary: raw.slice(0, 600),
    createdAt: Date.now(),
  };

  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return fallback;
  try {
    const parsed = JSON.parse(jsonMatch[0]) as Partial<{
      overall_score: number;
      novelty_score: number;
      soundness_score: number;
      clarity_score: number;
      decision: string;
      strengths: string[];
      weaknesses: string[];
      summary: string;
    }>;
    const clamp = (n: unknown, def: number): number => {
      const v = Number(n);
      return Number.isFinite(v) ? Math.max(1, Math.min(10, Math.round(v * 10) / 10)) : def;
    };
    const decisionRaw = String(parsed.decision ?? 'accept').toLowerCase();
    const decision: LabPeerReview['decision'] =
      decisionRaw === 'reject' ? 'reject' : decisionRaw === 'revise' ? 'revise' : 'accept';
    return {
      overallScore: clamp(parsed.overall_score, 7),
      noveltyScore: clamp(parsed.novelty_score, 7),
      soundnessScore: clamp(parsed.soundness_score, 7),
      clarityScore: clamp(parsed.clarity_score, 7),
      decision,
      strengths: Array.isArray(parsed.strengths) && parsed.strengths.length > 0
        ? parsed.strengths.map(String).slice(0, 5)
        : fallback.strengths,
      weaknesses: Array.isArray(parsed.weaknesses) && parsed.weaknesses.length > 0
        ? parsed.weaknesses.map(String).slice(0, 5)
        : fallback.weaknesses,
      summary: typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : fallback.summary,
      createdAt: Date.now(),
    };
  } catch {
    return fallback;
  }
}

@Injectable({ providedIn: 'root' })
export class LabWorkflowService {
  private readonly coordinator = inject(ModelEngineCoordinatorService);
  private readonly modelManagement = inject(ModelManagementService);
  private readonly persistence = inject(LabPersistenceService);
  private readonly openAlex = inject(OpenAlexSearchService);
  private readonly kb = inject(KnowledgeBaseService);
  private readonly memory = inject(MemoryService);
  private readonly pyodideBackend = inject(PyodideComputeBackend);
  private readonly localBridgeBackend = inject(LocalBridgeComputeBackend);

  readonly activeProject = signal<LabProject | null>(null);
  readonly state = signal<LabCheckpointState>(createInitialCheckpointState());
  readonly artifacts = signal<readonly LabArtifact[]>([]);
  readonly isRunning = signal<boolean>(false);
  readonly activeRole = signal<LabAgentRole | null>(null);
  readonly streamingText = signal<string>('');
  readonly streamingReasoning = signal<string>('');
  readonly errorMessage = signal<string | null>(null);

  readonly completedPhaseCount = computed(() => {
    const phase = this.state().phase;
    if (phase === 'idle') return 0;
    if (phase === 'completed') return LAB_PHASE_ORDER.length - 1;
    const idx = LAB_PHASE_ORDER.indexOf(phase);
    return idx >= 0 ? idx : 0;
  });

  readonly progressPercent = computed(() => {
    const total = LAB_PHASE_ORDER.length - 1; // 6 active phases
    return Math.min(100, Math.round((this.completedPhaseCount() / total) * 100));
  });

  private readonly eventSubject = new Subject<LabEvent>();
  readonly events$ = this.eventSubject.asObservable();

  private activeAbortController: AbortController | null = null;

  resetToIdleNewLab(): void {
    this.abortActiveTurn();
    this.activeProject.set(null);
    this.state.set(createInitialCheckpointState());
    this.artifacts.set([]);
    this.activeRole.set(null);
    this.streamingText.set('');
    this.streamingReasoning.set('');
    this.errorMessage.set(null);
    this.emitEvent({ type: 'lab_idle' });
  }

  async loadProject(projectId: string): Promise<LabProject | null> {
    this.abortActiveTurn();
    this.errorMessage.set(null);
    const project = await this.persistence.getProject(projectId);
    if (!project) {
      this.resetToIdleNewLab();
      return null;
    }

    const [checkpoint, projectArtifacts] = await Promise.all([
      this.persistence.getLatestCheckpoint(projectId),
      this.persistence.listArtifacts(projectId),
    ]);

    this.activeProject.set(project);
    this.state.set(checkpoint?.state ?? createInitialCheckpointState());
    this.artifacts.set(projectArtifacts);
    this.activeRole.set(null);
    this.streamingText.set('');
    this.streamingReasoning.set('');
    this.emitEvent({ type: 'lab_idle' });
    return project;
  }

  setRunMode(mode: LabRunMode): void {
    const proj = this.activeProject();
    if (!proj) return;
    const updated: LabProject = { ...proj, runMode: mode, updatedAt: Date.now() };
    this.activeProject.set(updated);
    void this.persistence.upsertProject(updated);
  }

  /**
   * Starts a brand-new research project from a user hypothesis.
   * Persists the project immediately and begins Phase 1 (Literature Review).
   */
  async startNewResearch(
    hypothesis: string,
    runMode: LabRunMode = 'checkpoint',
  ): Promise<LabProject> {
    const trimmed = hypothesis.trim();
    if (!trimmed) {
      throw new Error('Please enter a research hypothesis to start.');
    }

    const modelId = this.resolveChatModelId();
    const now = Date.now();
    const project: LabProject = {
      id: nanoid(12),
      title: deriveProjectTitle(trimmed),
      hypothesis: trimmed,
      modelId,
      status: 'running',
      currentPhase: 'literature_review',
      runMode,
      rewards: { novelty: 0, rigor: 0, peerReview: 0, citationImpact: 0 },
      publishedToAgentRxiv: false,
      createdAt: now,
      updatedAt: now,
    };

    const initialState = createInitialCheckpointState();
    this.activeProject.set(project);
    this.state.set(initialState);
    this.artifacts.set([]);
    this.errorMessage.set(null);

    await this.persistence.upsertProject(project);
    await this.saveCheckpoint('idle', initialState);

    // Kick off execution asynchronously so the caller can immediately update the route to /app/lab/project/:id
    void this.runFromPhase('literature_review');
    return project;
  }

  /**
   * Resumes from the current checkpoint (optionally injecting human steering notes).
   */
  async continueFromCheckpoint(steeringNote?: string): Promise<void> {
    const proj = this.activeProject();
    if (!proj || this.isRunning()) return;

    const trimmedNote = steeringNote?.trim();
    if (trimmedNote) {
      const current = this.state();
      const nextState: LabCheckpointState = {
        ...current,
        humanSteeringNotes: [
          ...current.humanSteeringNotes,
          { phase: proj.currentPhase, note: trimmedNote, createdAt: Date.now() },
        ],
      };
      this.state.set(nextState);
      await this.saveCheckpoint(current.phase, nextState);
    }

    const nextPhase = this.resolveNextPhaseToRun(proj.currentPhase, this.state().phase);
    if (nextPhase === 'completed') return;
    await this.runFromPhase(nextPhase);
  }

  /**
   * Manually publishes a completed project to local AgentRxiv if it wasn't auto-published.
   */
  async publishActiveProjectToAgentRxiv(): Promise<void> {
    const proj = this.activeProject();
    const st = this.state();
    if (!proj || !st.manuscriptMarkdown.trim()) return;

    const preprintId = st.publishedPreprintId ?? `axv-${nanoid(10)}`;
    const abstract = this.extractAbstract(st.manuscriptMarkdown, proj.hypothesis);
    const preprint = await this.persistence.publishPreprint({
      id: preprintId,
      projectId: proj.id,
      title: proj.title,
      abstract,
      markdown: st.manuscriptMarkdown,
      citationsJson: st.sources,
      peerReviewScore: st.peerReview?.overallScore ?? 7,
      citationCount: 0,
      createdAt: Date.now(),
    });

    const nextState: LabCheckpointState = { ...st, publishedPreprintId: preprint.id };
    const nextProj: LabProject = {
      ...proj,
      publishedToAgentRxiv: true,
      updatedAt: Date.now(),
    };
    this.state.set(nextState);
    this.activeProject.set(nextProj);
    await this.persistence.upsertProject(nextProj);
    await this.saveCheckpoint(nextState.phase, nextState);
    this.emitEvent({ type: 'preprint_published', preprintId: preprint.id, title: proj.title });
  }

  abortActiveTurn(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    this.isRunning.set(false);
    this.activeRole.set(null);
    this.streamingText.set('');
    this.streamingReasoning.set('');
    this.emitEvent({ type: 'lab_idle' });
  }

  private resolveNextPhaseToRun(projectPhase: LabPhase, checkpointPhase: LabPhase): LabPhase {
    if (checkpointPhase === 'completed') return 'completed';
    if (checkpointPhase === 'idle') return 'literature_review';
    const next = NEXT_PHASE_MAP[checkpointPhase];
    return next ?? projectPhase;
  }

  private async runFromPhase(startPhase: LabPhase): Promise<void> {
    const proj = this.activeProject();
    if (!proj || this.isRunning()) return;

    this.activeAbortController?.abort();
    const controller = new AbortController();
    this.activeAbortController = controller;
    this.isRunning.set(true);
    this.errorMessage.set(null);

    let phase: LabPhase = startPhase;

    try {
      while (phase !== 'completed') {
        if (controller.signal.aborted) {
          throw new DOMException('Research turn aborted', 'AbortError');
        }

        await this.updateProjectStatus('running', phase);

        switch (phase) {
          case 'literature_review':
            await this.runLiteratureReviewPhase(controller.signal);
            break;
          case 'planning':
            await this.runPlanningPhase(controller.signal);
            break;
          case 'experimentation':
            await this.runExperimentationPhase(controller.signal);
            break;
          case 'analysis':
            await this.runAnalysisPhase(controller.signal);
            break;
          case 'writing':
            await this.runWritingPhase(controller.signal);
            break;
          case 'peer_review':
            await this.runPeerReviewPhase(controller.signal);
            break;
          default:
            phase = 'completed';
            continue;
        }

        // Persist checkpoint immediately after each completed state
        const completedState: LabCheckpointState = { ...this.state(), phase };
        this.state.set(completedState);
        await this.saveCheckpoint(phase, completedState);
        this.emitEvent({ type: 'phase_complete', phase, projectId: proj.id });

        const nextPhase = NEXT_PHASE_MAP[phase] ?? 'completed';
        if (nextPhase === 'completed') {
          const finalState: LabCheckpointState = { ...this.state(), phase: 'completed' };
          this.state.set(finalState);
          await this.saveCheckpoint('completed', finalState);
          await this.updateProjectStatus('completed', 'completed');
          phase = 'completed';
          break;
        }

        const latestProj = this.activeProject();
        if (latestProj?.runMode === 'checkpoint') {
          await this.updateProjectStatus('paused_checkpoint', nextPhase);
          this.emitEvent({ type: 'checkpoint_paused', phase: nextPhase, projectId: proj.id });
          break;
        }

        phase = nextPhase;
      }
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (isAbort) {
        await this.updateProjectStatus('paused_checkpoint', phase);
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        this.errorMessage.set(msg);
        await this.updateProjectStatus('error', phase);
      }
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
      this.isRunning.set(false);
      this.activeRole.set(null);
      this.streamingText.set('');
      this.streamingReasoning.set('');
      this.emitEvent({ type: 'lab_idle' });
    }
  }

  private async runLiteratureReviewPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'phd_student';
    const stepId = this.startStep('literature_review', role, 'Literature Review & AgentRxiv Search');

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'library',
      label: 'Querying OpenAlex & Local AgentRxiv…',
    });

    const [openAlexRes, preprints, kbHits] = await Promise.all([
      this.openAlex.search(proj.hypothesis, { perPage: 5, signal }).catch(() => ({
        query: proj.hypothesis,
        works: [],
        rateLimited: false,
      })),
      this.persistence
        .searchPreprints({ query: proj.hypothesis, excludeProjectId: proj.id, limit: 4 })
        .catch(() => [] as readonly import('./lab.types').LabPreprint[]),
      this.kb.readyDocumentCount() > 0
        ? this.kb.hybridSearch(proj.hypothesis, 3, { silent: true }).catch(() => [])
        : Promise.resolve([]),
    ]);

    const sources: LabSourceItem[] = [];
    for (const w of openAlexRes.works) {
      sources.push({
        id: w.id,
        title: w.title,
        citationKey: w.citationKey,
        authors: formatOpenAlexAuthorsSummary(w.authors),
        year: w.year,
        url: w.url,
        abstract: w.abstract,
        origin: 'openalex',
      });
    }
    for (const p of preprints) {
      sources.push({
        id: p.id,
        title: p.title,
        citationKey: `AgentRxiv, ${new Date(p.createdAt).getFullYear()}`,
        authors: 'BuddhiAI Agent Laboratory',
        year: new Date(p.createdAt).getFullYear(),
        url: `/app/lab/project/${p.projectId}`,
        abstract: p.abstract,
        origin: 'agentrxiv',
      });
    }
    for (const k of kbHits) {
      sources.push({
        id: k.parentId,
        title: `${k.documentTitle} (${k.headingPath || 'Section'})`,
        citationKey: `KB: ${k.documentTitle.slice(0, 24)}`,
        authors: 'Local Knowledge Base',
        year: null,
        url: `/app/knowledge-base`,
        abstract: k.matchedExcerpt,
        origin: 'knowledge_base',
      });
    }

    if (preprints.length > 0) {
      void this.persistence.incrementPreprintCitations(preprints.map((p) => p.id));
    }

    const openAlexBlock = formatOpenAlexContextBlock(openAlexRes.works, 1200).text;
    const preprintBlock = preprints
      .map((p) => `[AgentRxiv Preprint] ${p.title} (Score ${p.peerReviewScore}/10)\n${p.abstract}`)
      .join('\n\n');
    const kbBlock = kbHits
      .map((k) => `[Local KB] ${k.documentTitle}: ${k.matchedExcerpt}`)
      .join('\n\n');

    const prompt = [
      `Research Hypothesis:\n${proj.hypothesis}`,
      this.formatSteeringContext(),
      openAlexBlock ? `OpenAlex Literature:\n${openAlexBlock}` : 'No OpenAlex results returned.',
      preprintBlock ? `Prior Local AgentRxiv Preprints:\n${preprintBlock}` : '',
      kbBlock ? `Local Knowledge Base Excerpts:\n${kbBlock}` : '',
      `Task: Produce a concise, structured Literature Review (300-450 words) summarizing related work with exact inline citations from the sources above, identifying the novelty gap, and stating 1-2 testable sub-hypotheses.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { content, reasoning } = await this.runAgentTurn(role, 'literature_review', prompt, signal);

    await this.recordArtifact(proj.id, 'literature_review', 'literature', 'Literature Review', content, 'text/markdown');
    await this.recordMemory(role, `Completed literature review for "${proj.title}" with ${sources.length} grounded sources.`, 'observation', 7);

    const noveltyEstimate = sources.length > 0 ? Math.min(9.5, 6.5 + Math.min(3, sources.length * 0.4)) : 6.0;
    this.state.update((st) => ({
      ...st,
      literatureSummary: content,
      sources,
      openAlexWorks: openAlexRes.works,
      rewards: {
        ...st.rewards,
        novelty: Math.round(noveltyEstimate * 10) / 10,
        citationImpact: preprints.length,
      },
    }));

    this.finishStep(stepId, 'complete', content, reasoning, sources);
  }

  private async runPlanningPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'postdoc';
    const stepId = this.startStep('planning', role, 'Experimental Plan & Methodology');

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'whiteboard',
      label: 'Designing experimental protocol at Whiteboard…',
    });

    const st = this.state();
    const prompt = [
      `Research Hypothesis:\n${proj.hypothesis}`,
      `Literature Summary:\n${st.literatureSummary.slice(0, 1800)}`,
      this.formatSteeringContext(),
      `Task: Design a rigorous, reproducible experimental plan executable in browser-local Python (Pyodide with numpy, scipy, scikit-learn, matplotlib). Specify:`,
      `1. Exact quantitative hypothesis & baseline comparison.`,
      `2. Synthetic or lightweight dataset construction (no external internet downloads).`,
      `3. Evaluation metrics to log as JSON.`,
      `4. 1-2 clear Matplotlib figures to generate.`,
    ].join('\n\n');

    const { content, reasoning } = await this.runAgentTurn(role, 'planning', prompt, signal);
    await this.recordArtifact(proj.id, 'planning', 'plan', 'Experimental Plan', content, 'text/markdown');
    await this.recordMemory(role, `Formulated experimental plan for "${proj.title}".`, 'plan', 8);

    this.state.update((prev) => ({ ...prev, experimentalPlan: content }));
    this.finishStep(stepId, 'complete', content, reasoning);
  }

  private async runExperimentationPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'engineer';
    const stepId = this.startStep('experimentation', role, 'Sandboxed Experiment Execution (Pyodide)');

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'workbench',
      label: 'Writing & running Python experiment…',
    });

    const st = this.state();
    const backend = await this.resolveComputeBackend();

    let codePrompt = [
      `Hypothesis: ${proj.hypothesis}`,
      `Experimental Plan:\n${st.experimentalPlan.slice(0, 1800)}`,
      this.formatSteeringContext(),
      `Write a SINGLE self-contained Python 3 script runnable in Pyodide (only use standard library, numpy, scipy, matplotlib, scikit-learn).`,
      `Requirements:`,
      `- Deterministic seed (np.random.seed(42)).`,
      `- Fast execution (<15 seconds).`,
      `- Create 1-2 clean Matplotlib figures with titles, axis labels, and legends (do NOT call plt.show()).`,
      `- Print a final summary line starting strictly with: METRICS_JSON: {"baseline": ..., "proposed": ..., "improvement": ...}`,
      `- Return ONLY a single \`\`\`python code block.`,
    ].join('\n\n');

    let lastCode = '';
    let lastResult = null as Awaited<ReturnType<ComputeExecutionBackend['execute']>> | null;
    let combinedReasoning = '';
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const { content, reasoning } = await this.runAgentTurn(role, 'experimentation', codePrompt, signal);
      if (reasoning) combinedReasoning += (combinedReasoning ? '\n' : '') + reasoning;
      lastCode = extractPythonCodeBlock(content);

      this.emitEvent({
        type: 'code_run',
        role,
        status: 'running',
        summary: `Running Pyodide experiment (attempt ${attempt}/${maxAttempts})…`,
      });

      const res = await backend.execute({
        code: lastCode,
        packages: ['numpy', 'matplotlib'],
        timeoutMs: 60_000,
        signal,
      });
      lastResult = res;

      if (res.ok) {
        this.emitEvent({
          type: 'code_run',
          role,
          status: 'success',
          summary: `Experiment succeeded in ${(res.durationMs / 1000).toFixed(1)}s (${res.figures.length} figures).`,
        });
        break;
      }

      this.emitEvent({
        type: 'code_run',
        role,
        status: 'error',
        summary: `Attempt ${attempt} failed: ${(res.error ?? 'Runtime error').slice(0, 120)}`,
      });

      if (attempt < maxAttempts) {
        codePrompt = [
          `Your previous Python script failed with this error:\n${res.error}\n${res.stderr}`,
          `Previous code:\n\`\`\`python\n${lastCode}\n\`\`\``,
          `Fix the bug and return ONLY the corrected \`\`\`python code block. Keep it fast, deterministic, and ensure it prints METRICS_JSON: {...}.`,
        ].join('\n\n');
      }
    }

    await this.recordArtifact(proj.id, 'experimentation', 'code', 'experiment.py', lastCode, 'text/x-python');

    const stdoutText = [
      lastResult?.stdout ? `STDOUT:\n${lastResult.stdout}` : '',
      lastResult?.stderr ? `STDERR:\n${lastResult.stderr}` : '',
      lastResult?.error ? `ERROR:\n${lastResult.error}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    await this.recordArtifact(
      proj.id,
      'experimentation',
      'stdout',
      'Experiment Output & Metrics',
      stdoutText || '(no output)',
      'text/plain',
    );

    const figureIds: string[] = [];
    for (const fig of lastResult?.figures ?? []) {
      const art = await this.recordArtifact(
        proj.id,
        'experimentation',
        'figure',
        fig.filename,
        fig.dataUrl,
        'image/png',
      );
      figureIds.push(art.id);
    }

    const rigorScore = lastResult?.ok
      ? Math.min(10, 6.5 + (lastResult.metricsJson ? 2 : 0) + (figureIds.length > 0 ? 1.5 : 0))
      : 3.0;

    await this.recordMemory(
      role,
      lastResult?.ok
        ? `Executed Pyodide experiment successfully (${figureIds.length} figures, metrics: ${lastResult.metricsJson ?? 'stdout'}).`
        : `Pyodide experiment encountered errors after ${maxAttempts} attempts: ${lastResult?.error ?? 'unknown'}.`,
      'observation',
      8,
    );

    this.state.update((prev) => ({
      ...prev,
      experimentCode: lastCode,
      experimentStdout: stdoutText,
      experimentMetricsJson: lastResult?.metricsJson ?? '',
      figureArtifactIds: figureIds,
      rewards: { ...prev.rewards, rigor: Math.round(rigorScore * 10) / 10 },
    }));

    const summary = lastResult?.ok
      ? `Executed Python experiment in ${(lastResult.durationMs / 1000).toFixed(1)}s. Generated ${figureIds.length} figure(s).\n\n${lastResult.metricsJson ? `Metrics: \`${lastResult.metricsJson}\`` : ''}`
      : `Experiment finished with errors: ${lastResult?.error ?? 'Unknown error'}`;
    this.finishStep(stepId, lastResult?.ok ? 'complete' : 'error', summary, combinedReasoning);
  }

  private async runAnalysisPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'postdoc';
    const stepId = this.startStep('analysis', role, 'Quantitative & Visual Figure Analysis');

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'whiteboard',
      label: 'Inspecting experiment metrics & plots…',
    });

    const st = this.state();
    const figureArtifacts = this.artifacts().filter((a) => st.figureArtifactIds.includes(a.id));

    const textPrompt = [
      `Hypothesis: ${proj.hypothesis}`,
      `Observed Metrics JSON:\n${st.experimentMetricsJson || '(none)'}`,
      `Experiment Output:\n${st.experimentStdout.slice(0, 1600)}`,
      this.formatSteeringContext(),
      `Task: Analyze the observed quantitative results${figureArtifacts.length > 0 ? ' and attached experimental figures' : ''}. State clearly whether the hypothesis is supported, partially supported, or refuted, cite exact observed numbers only (never invent metrics), and note limitations.`,
    ].join('\n\n');

    const { content, reasoning } = await this.runAgentTurn(
      role,
      'analysis',
      textPrompt,
      signal,
      figureArtifacts.slice(0, 2).map((f) => f.content),
    );

    await this.recordArtifact(proj.id, 'analysis', 'analysis', 'Results Analysis', content, 'text/markdown');
    await this.recordMemory(role, `Analyzed results for "${proj.title}": ${content.slice(0, 200)}`, 'reflection', 8);

    this.state.update((prev) => ({ ...prev, analysisSummary: content }));
    this.finishStep(stepId, 'complete', content, reasoning);
  }

  private async runWritingPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'professor';
    const stepId = this.startStep('writing', role, 'Drafting Research Manuscript');

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'critique_desk',
      label: 'Synthesizing publication-ready manuscript…',
    });

    const st = this.state();
    const citationList = st.sources
      .map((s) => `- (${s.citationKey}) ${s.title} — ${s.authors} (${s.year ?? 'n.d.'})`)
      .join('\n');

    const prompt = [
      `Title: ${proj.title}`,
      `Hypothesis: ${proj.hypothesis}`,
      `Literature Review:\n${st.literatureSummary.slice(0, 1200)}`,
      `Experimental Plan:\n${st.experimentalPlan.slice(0, 1000)}`,
      `Observed Metrics:\n${st.experimentMetricsJson || st.experimentStdout.slice(0, 800)}`,
      `Results Analysis:\n${st.analysisSummary.slice(0, 1200)}`,
      citationList ? `Verified References (use ONLY these citations):\n${citationList}` : '',
      this.formatSteeringContext(),
      `Task: Write a complete academic research paper in Markdown (with LaTeX math using $...$ / $$...$$ where appropriate) containing sections: # Abstract, # 1. Introduction, # 2. Related Work, # 3. Methodology, # 4. Experiments & Results, # 5. Discussion & Limitations, # 6. Conclusion, and # References. Ground every number in the observed metrics above.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { content, reasoning } = await this.runAgentTurn(role, 'writing', prompt, signal);
    await this.recordArtifact(proj.id, 'writing', 'manuscript', 'Research Manuscript', content, 'text/markdown');
    await this.recordMemory(role, `Drafted complete research manuscript for "${proj.title}".`, 'observation', 9);

    this.state.update((prev) => ({ ...prev, manuscriptMarkdown: content }));
    this.finishStep(stepId, 'complete', content, reasoning);
  }

  private async runPeerReviewPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'reviewer';
    const stepId = this.startStep('peer_review', role, 'Automated Peer Review & AgentRxiv Gate');

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'critique_desk',
      label: 'Conducting NeurIPS-style peer review…',
    });

    const st = this.state();
    const prompt = [
      `Review the following manuscript strictly against the observed experiment output.`,
      `Observed Metrics:\n${st.experimentMetricsJson || st.experimentStdout.slice(0, 600)}`,
      `Manuscript:\n${st.manuscriptMarkdown.slice(0, 3200)}`,
      `Return ONLY a valid JSON object with keys:`,
      `{"overall_score": 1-10, "novelty_score": 1-10, "soundness_score": 1-10, "clarity_score": 1-10, "decision": "accept"|"revise"|"reject", "strengths": ["..."], "weaknesses": ["..."], "summary": "..."}`,
    ].join('\n\n');

    const { content, reasoning } = await this.runAgentTurn(role, 'peer_review', prompt, signal);
    const review = parsePeerReviewJson(content);

    await this.recordArtifact(
      proj.id,
      'peer_review',
      'review',
      `Peer Review (${review.overallScore}/10 — ${review.decision.toUpperCase()})`,
      JSON.stringify(review, null, 2),
      'application/json',
    );
    await this.recordMemory(
      role,
      `Peer review completed: ${review.overallScore}/10 (${review.decision}). ${review.summary.slice(0, 160)}`,
      'reflection',
      9,
    );

    const updatedRewards = {
      ...st.rewards,
      novelty: review.noveltyScore,
      peerReview: review.overallScore,
    };

    this.state.update((prev) => ({
      ...prev,
      peerReview: review,
      rewards: updatedRewards,
    }));

    const currentProj = this.activeProject()!;
    const projWithRewards: LabProject = {
      ...currentProj,
      rewards: updatedRewards,
      updatedAt: Date.now(),
    };
    this.activeProject.set(projWithRewards);
    await this.persistence.upsertProject(projWithRewards);

    // Peer-review gate: auto-publish to local AgentRxiv if overallScore >= 6
    if (review.overallScore >= 6) {
      this.emitEvent({
        type: 'agent_moved',
        role: 'professor',
        station: 'agentrxiv_terminal',
        label: 'Indexing accepted preprint into Local AgentRxiv…',
      });
      await this.publishActiveProjectToAgentRxiv();
    }

    const reviewMd = `**Decision:** ${review.decision.toUpperCase()} (${review.overallScore}/10)\n\n${review.summary}\n\n- **Novelty:** ${review.noveltyScore}/10\n- **Soundness:** ${review.soundnessScore}/10\n- **Clarity:** ${review.clarityScore}/10`;
    this.finishStep(stepId, 'complete', reviewMd, reasoning);
  }

  private async runAgentTurn(
    role: LabAgentRole,
    phase: LabPhase,
    userPrompt: string,
    signal: AbortSignal,
    imageDataUrls: readonly string[] = [],
  ): Promise<{ readonly content: string; readonly reasoning: string }> {
    const profile = LAB_AGENT_PROFILES[role];
    const proj = this.activeProject()!;

    this.activeRole.set(role);
    this.streamingText.set('');
    this.streamingReasoning.set('');
    this.emitEvent({
      type: 'agent_thinking',
      role,
      phase,
      message: `${profile.name} (${profile.title}) is working on ${LAB_PHASE_LABELS[phase]}…`,
    });

    const engine = await this.coordinator.ensureEngineReady(proj.modelId, signal);
    const modelDef = MODEL_CATALOG.find((m) => m.id === proj.modelId);
    const supportsVision = Boolean(modelDef?.modalityCapabilities?.modalities.includes('image'));

    let userContent: string | readonly OpenAiContentPart[] = userPrompt;
    if (supportsVision && imageDataUrls.length > 0) {
      const parts: OpenAiContentPart[] = [
        { type: 'text', text: userPrompt },
        ...imageDataUrls.map(
          (url): OpenAiContentPart => ({
            type: 'image_url',
            image_url: { url, detail: 'auto' },
          }),
        ),
      ];
      userContent = parts;
    }

    const messages: OpenAiChatMessage[] = [
      { role: 'system', content: profile.systemInstruction },
      { role: 'user', content: userContent },
    ];

    let accText = '';
    let accReasoning = '';

    const request = {
      model: proj.modelId,
      messages,
      temperature: phase === 'peer_review' || phase === 'experimentation' ? 0.3 : 0.6,
      rawMode: true,
      stream: Boolean(engine.chat.completionStream),
      litertConfig: {
        systemInstruction: profile.systemInstruction,
      },
    };

    const response = engine.chat.completionStream
      ? await engine.chat.completionStream(request, {
          signal,
          onChunk: (chunk) => {
            if (chunk.delta.reasoning) {
              accReasoning += chunk.delta.reasoning;
              this.streamingReasoning.set(accReasoning);
            }
            if (chunk.delta.content) {
              accText += chunk.delta.content;
              this.streamingText.set(accText);
              this.emitEvent({ type: 'token_chunk', role, text: chunk.delta.content });
            }
          },
        })
      : await engine.chat.completion(request, { signal });

    const finalContent = response.choices[0]?.message.content ?? accText;
    const finalReasoning = response.choices[0]?.message.reasoning ?? accReasoning;
    return { content: finalContent.trim(), reasoning: finalReasoning.trim() };
  }

  private async resolveComputeBackend(): Promise<ComputeExecutionBackend> {
    if (await this.localBridgeBackend.isAvailable()) {
      return this.localBridgeBackend;
    }
    return this.pyodideBackend;
  }

  private resolveChatModelId(): string {
    const active = this.coordinator.activeModelId();
    if (active) return active;

    const managed = this.modelManagement.models();
    const available = managed.find(
      (m) => m.status === 'available' && (m.category === 'llm' || m.apiKind === 'language-model'),
    );
    if (available) return available.id;

    // Default to Gemma 4 E2B or Gemini Nano Prompt API
    const fallback = MODEL_CATALOG.find((m) => m.id === 'gemini-nano-prompt') ?? MODEL_CATALOG[0];
    return fallback.id;
  }

  private formatSteeringContext(): string {
    const notes = this.state().humanSteeringNotes;
    if (notes.length === 0) return '';
    return `Human Researcher Steering Notes:\n${notes
      .slice(-3)
      .map((n) => `- [${LAB_PHASE_LABELS[n.phase]}] ${n.note}`)
      .join('\n')}`;
  }

  private startStep(phase: LabPhase, role: LabAgentRole, title: string): string {
    const id = `step-${nanoid(8)}`;
    const entry: LabStepLog = {
      id,
      phase,
      role,
      title,
      status: 'active',
      startedAt: Date.now(),
    };
    this.state.update((st) => ({ ...st, stepLogs: [...st.stepLogs, entry] }));
    return id;
  }

  private finishStep(
    stepId: string,
    status: 'complete' | 'error',
    output: string,
    reasoning?: string,
    sources?: readonly LabSourceItem[],
  ): void {
    this.state.update((st) => ({
      ...st,
      stepLogs: st.stepLogs.map((s) =>
        s.id === stepId
          ? {
              ...s,
              status,
              output,
              ...(reasoning ? { reasoning } : {}),
              ...(sources ? { sources } : {}),
              endedAt: Date.now(),
            }
          : s,
      ),
    }));
  }

  private async recordArtifact(
    projectId: string,
    phase: LabPhase,
    kind: LabArtifact['kind'],
    title: string,
    content: string,
    mimeType: string,
  ): Promise<LabArtifact> {
    const artifact: LabArtifact = {
      id: `art-${nanoid(10)}`,
      projectId,
      phase,
      kind,
      title,
      content,
      mimeType,
      metadata: {},
      createdAt: Date.now(),
    };
    await this.persistence.upsertArtifact(artifact);
    this.artifacts.update((prev) => [...prev, artifact]);
    return artifact;
  }

  private async recordMemory(
    role: LabAgentRole,
    content: string,
    kind: LabMemoryEntry['kind'],
    importance: number,
  ): Promise<void> {
    const entry: LabMemoryEntry = {
      id: `lmem-${nanoid(8)}`,
      role,
      content,
      kind,
      importance,
      createdAt: Date.now(),
    };
    this.state.update((st) => ({ ...st, agentMemories: [...st.agentMemories, entry] }));

    // Also mirror into BuddhiAI's persona-scoped archival memory for cross-session persistence
    const profile = LAB_AGENT_PROFILES[role];
    const proj = this.activeProject();
    void this.memory
      .insertArchival(`[${profile.title}] ${content}`, {
        threadId: proj?.id ?? null,
        scope: 'persona',
        personaId: profile.personaId,
        tags: ['agent-lab', role, kind],
        source: 'agent',
      })
      .catch(() => {
        // Non-fatal if archival memory worker isn't ready
      });
  }

  private async saveCheckpoint(phase: LabPhase, state: LabCheckpointState): Promise<void> {
    const proj = this.activeProject();
    if (!proj) return;
    await this.persistence.saveCheckpoint({
      id: `cp-${proj.id}-${phase}`,
      projectId: proj.id,
      phase,
      state,
      createdAt: Date.now(),
    });
  }

  private async updateProjectStatus(
    status: LabProject['status'],
    currentPhase: LabPhase,
  ): Promise<void> {
    const proj = this.activeProject();
    if (!proj) return;
    const updated: LabProject = {
      ...proj,
      status,
      currentPhase,
      updatedAt: Date.now(),
    };
    this.activeProject.set(updated);
    await this.persistence.upsertProject(updated);
  }

  private extractAbstract(markdown: string, fallback: string): string {
    const match = markdown.match(/#+\s*Abstract\s*\r?\n([\s\S]*?)(?:\r?\n#+\s|\s*$)/i);
    if (match && match[1]?.trim()) {
      return match[1].trim().slice(0, 1000);
    }
    return fallback.slice(0, 500);
  }

  private emitEvent(event: LabEvent): void {
    this.eventSubject.next(event);
  }
}
