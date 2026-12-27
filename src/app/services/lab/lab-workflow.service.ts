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
  formatDatasetsContextBlock,
  HfDatasetSearchService,
} from '../search/hf-dataset-search.service';
import {
  formatOpenAlexAuthorsSummary,
  formatOpenAlexContextBlock,
  OpenAlexSearchService,
} from '../search/openalex-search.service';
import { assessComputeRequirements, resolveSolverBudget } from './lab-compute-router';
import { buildColabNotebookJson } from './lab-export.utils';
import { LabPersistenceService } from './lab-persistence.service';
import { LocalBridgeComputeBackend } from './local-bridge-compute.backend';
import { PyodideComputeBackend } from './pyodide-compute.backend';
import {
  createInitialCheckpointState,
  LAB_AGENT_PROFILES,
  LAB_PHASE_LABELS,
  LAB_PHASE_ORDER,
  normalizeCheckpointState,
  type ComputeExecutionBackend,
  type ComputeExecutionResult,
  type LabAgentRole,
  type LabArtifact,
  type LabCheckpointState,
  type LabComputePreference,
  type LabEvent,
  type LabExternalResultsPayload,
  type LabMemoryEntry,
  type LabMleCandidate,
  type LabPeerReview,
  type LabPhase,
  type LabProject,
  type LabReviewSectionCritique,
  type LabRunMode,
  type LabSolverPreset,
  type LabSourceItem,
  type LabStepLog,
} from './lab.types';

const NEXT_PHASE_MAP: Partial<Record<LabPhase, LabPhase>> = {
  idle: 'literature_review',
  literature_review: 'planning',
  planning: 'data_preparation',
  data_preparation: 'experimentation',
  experimentation: 'analysis',
  analysis: 'writing',
  writing: 'peer_review',
  peer_review: 'report_refinement',
  report_refinement: 'completed',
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

function deriveSearchQueries(hypothesis: string, maxQueries: number): readonly string[] {
  const cleaned = hypothesis.replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const queries = [cleaned.slice(0, 140)];
  const words = cleaned
    .split(' ')
    .filter((w) => w.length > 3 && !/^(with|from|that|this|into|over|under|using|between|compare|comparing|evaluate|evaluating|study|impact|effect|analysis)$/i.test(w));
  if (words.length >= 4 && maxQueries >= 2) {
    queries.push(words.slice(0, 6).join(' '));
  }
  if (words.length >= 6 && maxQueries >= 3) {
    queries.push(words.slice(-5).join(' '));
  }
  return Array.from(new Set(queries)).slice(0, maxQueries);
}

function scoreMleCandidate(res: ComputeExecutionResult): { readonly score: number; readonly reflection: string } {
  if (!res.ok) {
    return {
      score: 1.5,
      reflection: `Execution failed: ${(res.error ?? res.stderr ?? 'runtime error').slice(0, 180)}`,
    };
  }
  let score = 5.5;
  const notes: string[] = ['Executed cleanly'];
  if (res.metricsJson) {
    try {
      const parsed = JSON.parse(res.metricsJson) as Record<string, unknown>;
      const keyCount = Object.keys(parsed).length;
      score += keyCount >= 3 ? 2.5 : 1.5;
      notes.push(`logged ${keyCount} structured metric(s)`);
    } catch {
      score += 0.5;
      notes.push('METRICS_JSON line present but non-standard JSON');
    }
  } else {
    notes.push('missing METRICS_JSON output');
  }
  if (res.figures.length > 0) {
    score += Math.min(1.5, res.figures.length * 0.8);
    notes.push(`generated ${res.figures.length} figure(s)`);
  } else {
    notes.push('no Matplotlib figures captured');
  }
  if (res.stderr.trim().length === 0) {
    score += 0.5;
  }
  return {
    score: Math.min(10, Math.round(score * 10) / 10),
    reflection: notes.join('; '),
  };
}

function parsePeerReviewJson(raw: string, revisionRound = 0): LabPeerReview {
  const fallback: LabPeerReview = {
    overallScore: 7,
    noveltyScore: 7,
    soundnessScore: 7,
    clarityScore: 7,
    decision: 'revise',
    strengths: ['Clear research framing and grounded experimental methodology.'],
    weaknesses: ['Could strengthen baseline comparison and ablation discussion.'],
    sectionCritiques: [
      {
        section: 'Experiments & Results',
        issue: 'Limited discussion of variance and edge cases.',
        suggestion: 'Expand quantitative interpretation and explicitly discuss limitations.',
      },
    ],
    summary: raw.slice(0, 600),
    revisionRound,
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
      section_critiques: { section?: string; issue?: string; suggestion?: string }[];
      summary: string;
    }>;
    const clamp = (n: unknown, def: number): number => {
      const v = Number(n);
      return Number.isFinite(v) ? Math.max(1, Math.min(10, Math.round(v * 10) / 10)) : def;
    };
    const decisionRaw = String(parsed.decision ?? 'revise').toLowerCase();
    const decision: LabPeerReview['decision'] =
      decisionRaw === 'reject' ? 'reject' : decisionRaw === 'accept' ? 'accept' : 'revise';
    const sectionCritiques: LabReviewSectionCritique[] = Array.isArray(parsed.section_critiques)
      ? parsed.section_critiques
          .filter((c) => c && (c.section || c.issue))
          .slice(0, 5)
          .map((c) => ({
            section: String(c.section ?? 'General').trim(),
            issue: String(c.issue ?? '').trim(),
            suggestion: String(c.suggestion ?? '').trim(),
          }))
      : [];

    return {
      overallScore: clamp(parsed.overall_score, 7),
      noveltyScore: clamp(parsed.novelty_score, 7),
      soundnessScore: clamp(parsed.soundness_score, 7),
      clarityScore: clamp(parsed.clarity_score, 7),
      decision,
      strengths:
        Array.isArray(parsed.strengths) && parsed.strengths.length > 0
          ? parsed.strengths.map(String).slice(0, 5)
          : fallback.strengths,
      weaknesses:
        Array.isArray(parsed.weaknesses) && parsed.weaknesses.length > 0
          ? parsed.weaknesses.map(String).slice(0, 5)
          : fallback.weaknesses,
      sectionCritiques: sectionCritiques.length > 0 ? sectionCritiques : fallback.sectionCritiques,
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : fallback.summary,
      revisionRound,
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
  private readonly hfDatasets = inject(HfDatasetSearchService);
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
    const total = LAB_PHASE_ORDER.length - 1; // 8 active phases
    return Math.min(100, Math.round((this.completedPhaseCount() / total) * 100));
  });

  readonly activeSolverBudget = computed(() => {
    const modelId = this.activeProject()?.modelId ?? this.resolveChatModelId();
    return resolveSolverBudget(this.state().solverPreset, modelId);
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
    this.state.set(normalizeCheckpointState(checkpoint?.state));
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

  setComputePreference(preference: LabComputePreference): void {
    const proj = this.activeProject();
    this.state.update((st) => {
      const updatedAssessment = proj
        ? assessComputeRequirements({
            hypothesis: proj.hypothesis,
            plan: st.experimentalPlan,
            dataPrepCode: st.dataPrepCode,
            experimentCode: st.experimentCode,
            datasets: st.datasets,
            preference,
          })
        : st.computeAssessment;
      return {
        ...st,
        computePreference: preference,
        computeAssessment: updatedAssessment,
      };
    });
    if (proj) {
      void this.saveCheckpoint(this.state().phase, this.state());
    }
  }

  setSolverPreset(preset: LabSolverPreset): void {
    this.state.update((st) => ({ ...st, solverPreset: preset }));
    const proj = this.activeProject();
    if (proj) {
      void this.saveCheckpoint(this.state().phase, this.state());
    }
  }

  /**
   * Inline co-pilot editing of plan, data-prep code, experiment code, or manuscript at checkpoints.
   */
  async updateEditableArtifact(
    field: 'experimentalPlan' | 'dataPrepCode' | 'experimentCode' | 'manuscriptMarkdown',
    content: string,
  ): Promise<void> {
    const proj = this.activeProject();
    if (!proj || this.isRunning()) return;

    this.state.update((st) => {
      const next = { ...st, [field]: content };
      if (field === 'experimentalPlan' || field === 'dataPrepCode' || field === 'experimentCode') {
        const assessment = assessComputeRequirements({
          hypothesis: proj.hypothesis,
          plan: next.experimentalPlan,
          dataPrepCode: next.dataPrepCode,
          experimentCode: next.experimentCode,
          datasets: next.datasets,
          preference: next.computePreference,
        });
        return { ...next, computeAssessment: assessment };
      }
      return next;
    });

    const artifactMeta: Record<
      typeof field,
      { phase: LabPhase; kind: LabArtifact['kind']; title: string; mimeType: string }
    > = {
      experimentalPlan: {
        phase: 'planning',
        kind: 'plan',
        title: 'Experimental Plan (Edited)',
        mimeType: 'text/markdown',
      },
      dataPrepCode: {
        phase: 'data_preparation',
        kind: 'dataset',
        title: 'data_prep.py (Edited)',
        mimeType: 'text/x-python',
      },
      experimentCode: {
        phase: 'experimentation',
        kind: 'code',
        title: 'experiment.py (Edited)',
        mimeType: 'text/x-python',
      },
      manuscriptMarkdown: {
        phase: 'writing',
        kind: 'manuscript',
        title: 'Research Manuscript (Edited)',
        mimeType: 'text/markdown',
      },
    };

    const meta = artifactMeta[field];
    await this.recordArtifact(proj.id, meta.phase, meta.kind, meta.title, content, meta.mimeType);
    await this.saveCheckpoint(this.state().phase, this.state());
  }

  /**
   * Rewinds the pipeline to any target phase and re-runs from there (Co-pilot rewind).
   */
  async rewindAndRunFromPhase(targetPhase: LabPhase, steeringNote?: string): Promise<void> {
    const proj = this.activeProject();
    if (!proj || this.isRunning() || targetPhase === 'idle' || targetPhase === 'completed') return;

    const trimmedNote = steeringNote?.trim();
    this.state.update((st) => ({
      ...st,
      awaitingExternalCompute: false,
      humanSteeringNotes: trimmedNote
        ? [...st.humanSteeringNotes, { phase: targetPhase, note: trimmedNote, createdAt: Date.now() }]
        : st.humanSteeringNotes,
    }));

    await this.saveCheckpoint(this.state().phase, this.state());
    await this.runFromPhase(targetPhase);
  }

  /**
   * Imports results executed externally (e.g., Google Colab buddhi_lab_results.json or pasted metrics/figures)
   * and resumes into Results Analysis → Writing → Peer Review → Refinement.
   */
  async submitExternalResults(payload: LabExternalResultsPayload): Promise<void> {
    const proj = this.activeProject();
    if (!proj || this.isRunning()) return;

    const metricsJson = (payload.metricsJson ?? '').trim();
    const stdoutText = [
      payload.stdout?.trim() ? `COLAB STDOUT:\n${payload.stdout.trim()}` : '',
      payload.notes?.trim() ? `RESEARCHER NOTES:\n${payload.notes.trim()}` : '',
      metricsJson ? `METRICS_JSON: ${metricsJson}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    await this.recordArtifact(
      proj.id,
      'experimentation',
      'stdout',
      'Imported External Compute Results (Colab)',
      stdoutText || '(imported metrics)',
      'text/plain',
    );

    const figureIds: string[] = [];
    for (const fig of payload.figures ?? []) {
      if (fig.dataUrl.startsWith('data:image/')) {
        const art = await this.recordArtifact(
          proj.id,
          'experimentation',
          'figure',
          fig.filename || `colab_figure_${figureIds.length + 1}.png`,
          fig.dataUrl,
          'image/png',
        );
        figureIds.push(art.id);
      }
    }

    const rigorScore = Math.min(
      10,
      7.0 + (metricsJson ? 1.5 : 0) + (figureIds.length > 0 ? 1.5 : 0),
    );

    const stepId = this.startStep(
      'experimentation',
      'engineer',
      'Imported External Colab Experiment Results',
    );
    this.finishStep(
      stepId,
      'complete',
      `Imported external experiment output (${figureIds.length} figure(s)${metricsJson ? ', structured metrics attached' : ''}). Ready for analysis.`,
    );

    await this.recordMemory(
      'engineer',
      `Imported external Colab compute results (${figureIds.length} figures, metrics: ${metricsJson || 'stdout'}).`,
      'observation',
      9,
    );

    const updatedState: LabCheckpointState = {
      ...this.state(),
      phase: 'experimentation',
      awaitingExternalCompute: false,
      experimentStdout: stdoutText,
      experimentMetricsJson: metricsJson,
      figureArtifactIds: figureIds,
      rewards: { ...this.state().rewards, rigor: Math.round(rigorScore * 10) / 10 },
    };
    this.state.set(updatedState);
    await this.saveCheckpoint('experimentation', updatedState);
    this.emitEvent({ type: 'phase_complete', phase: 'experimentation', projectId: proj.id });

    await this.runFromPhase('analysis');
  }

  /**
   * Pivots a heavy-compute task back to a lightweight in-browser Pyodide proxy experiment.
   */
  async simplifyAndRunInPyodide(): Promise<void> {
    const proj = this.activeProject();
    if (!proj || this.isRunning()) return;

    this.setComputePreference('pyodide');
    await this.rewindAndRunFromPhase(
      'experimentation',
      'Simplify the experiment into a fast, deterministic, self-contained Pyodide-compatible proxy using only numpy, scipy, scikit-learn, and matplotlib (no torch/transformers/external downloads).',
    );
  }

  /**
   * Starts a brand-new research project from a user hypothesis.
   */
  async startNewResearch(
    hypothesis: string,
    runMode: LabRunMode = 'checkpoint',
    options?: {
      readonly computePreference?: LabComputePreference;
      readonly solverPreset?: LabSolverPreset;
    },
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
      createdAt: now,
      updatedAt: now,
    };

    const initialState: LabCheckpointState = {
      ...createInitialCheckpointState(),
      computePreference: options?.computePreference ?? 'auto',
      solverPreset: options?.solverPreset ?? 'auto',
      computeAssessment: assessComputeRequirements({
        hypothesis: trimmed,
        preference: options?.computePreference ?? 'auto',
      }),
    };

    this.activeProject.set(project);
    this.state.set(initialState);
    this.artifacts.set([]);
    this.errorMessage.set(null);

    await this.persistence.upsertProject(project);
    await this.saveCheckpoint('idle', initialState);

    void this.runFromPhase('literature_review');
    return project;
  }

  /**
   * Resumes from the current checkpoint (optionally injecting human steering notes).
   */
  async continueFromCheckpoint(steeringNote?: string): Promise<void> {
    const proj = this.activeProject();
    if (!proj || this.isRunning()) return;
    if (this.state().awaitingExternalCompute) return;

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
          case 'data_preparation':
            await this.runDataPreparationPhase(controller.signal);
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
          case 'report_refinement':
            await this.runReportRefinementPhase(controller.signal);
            break;
          default:
            phase = 'completed';
            continue;
        }

        // If experimentation detected heavy compute and handed off to Google Colab, stop cleanly and wait for user import
        if (phase === 'experimentation' && this.state().awaitingExternalCompute) {
          const pausedState: LabCheckpointState = { ...this.state(), phase: 'experimentation' };
          this.state.set(pausedState);
          await this.saveCheckpoint('experimentation', pausedState);
          await this.updateProjectStatus('awaiting_external_compute', 'experimentation');
          this.emitEvent({
            type: 'external_compute_required',
            projectId: proj.id,
            reasons: pausedState.computeAssessment?.reasons ?? [],
          });
          break;
        }

        // Persist checkpoint immediately after each completed phase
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
    const budget = this.activeSolverBudget();
    const stepId = this.startStep(
      'literature_review',
      role,
      'Literature Review (OpenAlex + arXiv Preprints + KB)',
    );

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'library',
      label: 'Running multi-query OpenAlex & arXiv literature search…',
    });

    const queries = deriveSearchQueries(proj.hypothesis, budget.literatureQueries);
    const [openAlexRes, kbHits] = await Promise.all([
      this.openAlex
        .searchMultiQuery(queries, {
          perQuery: 4,
          maxTotal: 8,
          includeArxivPass: true,
          signal,
        })
        .catch(() => ({
          query: proj.hypothesis,
          works: [],
          rateLimited: false,
        })),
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
        isArxiv: w.isArxiv,
        citedByCount: w.citedByCount,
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

    const openAlexBlock = formatOpenAlexContextBlock(openAlexRes.works, 1400).text;
    const kbBlock = kbHits
      .map((k) => `[Local KB] ${k.documentTitle}: ${k.matchedExcerpt}`)
      .join('\n\n');

    const prompt = [
      `Research Hypothesis:\n${proj.hypothesis}`,
      this.formatSteeringContext(),
      openAlexBlock
        ? `OpenAlex & arXiv Literature (ranked by relevance & citations):\n${openAlexBlock}`
        : 'No OpenAlex results returned.',
      kbBlock ? `Local Knowledge Base Excerpts:\n${kbBlock}` : '',
      `Task: Produce a concise, structured Literature Review (300-450 words) summarizing related work with exact inline citations from the sources above, identifying the novelty gap, and stating 1-2 testable sub-hypotheses.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { content, reasoning } = await this.runAgentTurn(role, 'literature_review', prompt, signal);

    await this.recordArtifact(
      proj.id,
      'literature_review',
      'literature',
      'Literature Review',
      content,
      'text/markdown',
    );
    await this.recordMemory(
      role,
      `Completed multi-query literature review for "${proj.title}" with ${sources.length} grounded sources (${sources.filter((s) => s.isArxiv).length} arXiv preprints).`,
      'observation',
      7,
    );

    const noveltyEstimate =
      sources.length > 0 ? Math.min(9.5, 6.5 + Math.min(3, sources.length * 0.35)) : 6.0;
    this.state.update((st) => ({
      ...st,
      literatureSummary: content,
      sources,
      openAlexWorks: openAlexRes.works,
      rewards: {
        ...st.rewards,
        novelty: Math.round(noveltyEstimate * 10) / 10,
        citationImpact: sources.length,
      },
    }));

    this.finishStep(stepId, 'complete', content, reasoning, sources);
  }

  private async runPlanningPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'postdoc';
    const budget = this.activeSolverBudget();
    const stepId = this.startStep('planning', role, 'Plan Formulation & Compute Feasibility');

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'whiteboard',
      label: 'Formulating experimental plan & compute tier at Whiteboard…',
    });

    const st = this.state();
    const prefHint =
      st.computePreference === 'pyodide'
        ? 'Constraint: User forced browser-local Pyodide mode (numpy, scipy, scikit-learn, matplotlib only; no GPU or internet downloads).'
        : st.computePreference === 'heavy_external'
          ? 'Note: User selected external Google Colab GPU/CPU handoff mode; you may design PyTorch/Transformers/HuggingFace experiments.'
          : 'Compute Policy: If the hypothesis can be rigorously tested with lightweight numerical/ML Python (numpy, scipy, scikit-learn, matplotlib), design it for browser-local Pyodide ($0). If it genuinely requires GPU, PyTorch/Transformers, or large datasets, explicitly state that heavy compute (Google Colab) is required.';

    const prompt = [
      `Research Hypothesis:\n${proj.hypothesis}`,
      `Literature Summary:\n${st.literatureSummary.slice(0, budget.maxContextChars)}`,
      prefHint,
      this.formatSteeringContext(),
      `Task: Design a rigorous, reproducible experimental plan specifying:`,
      `1. Exact quantitative hypothesis, baseline(s), and proposed method.`,
      `2. Dataset requirements (synthetic/sklearn or specific Hugging Face dataset).`,
      `3. Evaluation metrics to log as METRICS_JSON.`,
      `4. 1-2 clear Matplotlib figures to generate.`,
      `5. Compute Tier assessment (Lightweight Pyodide vs. Heavy Compute / Google Colab GPU).`,
    ].join('\n\n');

    const { content, reasoning } = await this.runAgentTurn(role, 'planning', prompt, signal);
    const assessment = assessComputeRequirements({
      hypothesis: proj.hypothesis,
      plan: content,
      datasets: st.datasets,
      preference: st.computePreference,
    });

    await this.recordArtifact(proj.id, 'planning', 'plan', 'Experimental Plan', content, 'text/markdown');
    await this.recordMemory(
      role,
      `Formulated experimental plan for "${proj.title}" (compute tier: ${assessment.tier}, hardware: ${assessment.recommendedHardware}).`,
      'plan',
      8,
    );

    this.state.update((prev) => ({
      ...prev,
      experimentalPlan: content,
      computeAssessment: assessment,
    }));
    this.finishStep(stepId, 'complete', content, reasoning);
  }

  private async runDataPreparationPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'engineer';
    const budget = this.activeSolverBudget();
    const stepId = this.startStep(
      'data_preparation',
      role,
      'Data Preparation & Hugging Face Dataset Discovery',
    );

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'workbench',
      label: 'Discovering Hugging Face datasets & preparing data loader…',
    });

    const st = this.state();
    const datasetQuery = deriveSearchQueries(proj.hypothesis, 1)[0] ?? proj.title;
    const hfRes = await this.hfDatasets
      .searchDatasets(datasetQuery, { limit: 5, signal })
      .catch(() => ({ query: datasetQuery, datasets: [] }));

    const datasetsBlock = formatDatasetsContextBlock(hfRes.datasets);
    const tier = st.computeAssessment?.tier ?? 'pyodide';

    const prompt = [
      `Hypothesis: ${proj.hypothesis}`,
      `Experimental Plan:\n${st.experimentalPlan.slice(0, budget.maxContextChars)}`,
      datasetsBlock
        ? `Discovered Hugging Face Datasets:\n${datasetsBlock}`
        : 'No matching Hugging Face datasets found (use synthetic or scikit-learn built-in datasets).',
      `Detected Compute Tier: ${tier === 'heavy_external' ? 'Heavy Compute (Google Colab)' : 'Lightweight Browser Pyodide'}`,
      this.formatSteeringContext(),
      tier === 'heavy_external'
        ? `Task: Write a clean, self-contained Python data preparation module (\`data_prep.py\`) for Google Colab that loads/preprocesses the chosen dataset (e.g., via Hugging Face \`datasets\` or synthetic fallback) and prints dataset statistics. Return ONLY a single \`\`\`python code block.`
        : `Task: Write a fast, deterministic Python data preparation module (\`data_prep.py\`) runnable in browser Pyodide (numpy, scipy, scikit-learn, pandas only — NO external internet downloads) that defines a \`prepare_data(seed=42)\` function and prints dataset shapes. Return ONLY a single \`\`\`python code block.`,
    ].join('\n\n');

    const { content, reasoning } = await this.runAgentTurn(role, 'data_preparation', prompt, signal);
    const dataPrepCode = extractPythonCodeBlock(content);

    const updatedAssessment = assessComputeRequirements({
      hypothesis: proj.hypothesis,
      plan: st.experimentalPlan,
      dataPrepCode,
      datasets: hfRes.datasets,
      preference: st.computePreference,
    });

    await this.recordArtifact(
      proj.id,
      'data_preparation',
      'dataset',
      'data_prep.py',
      dataPrepCode,
      'text/x-python',
    );
    await this.recordMemory(
      role,
      `Prepared dataset pipeline (${hfRes.datasets.length} HF candidates inspected, compute tier: ${updatedAssessment.tier}).`,
      'observation',
      7,
    );

    this.state.update((prev) => ({
      ...prev,
      datasets: hfRes.datasets,
      dataPrepCode,
      computeAssessment: updatedAssessment,
    }));

    const summary = [
      `Inspected **${hfRes.datasets.length}** Hugging Face dataset candidate(s) and generated \`data_prep.py\`.`,
      `Compute Routing: **${updatedAssessment.tier === 'heavy_external' ? 'Heavy Compute (Google Colab Handoff)' : 'In-Browser Pyodide ($0)'}**`,
      ...updatedAssessment.reasons.slice(0, 2).map((r) => `- ${r}`),
    ].join('\n');

    this.finishStep(stepId, 'complete', summary, reasoning);
  }

  private async runExperimentationPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const st = this.state();
    const assessment = assessComputeRequirements({
      hypothesis: proj.hypothesis,
      plan: st.experimentalPlan,
      dataPrepCode: st.dataPrepCode,
      datasets: st.datasets,
      preference: st.computePreference,
    });

    this.state.update((prev) => ({ ...prev, computeAssessment: assessment }));

    if (assessment.tier === 'heavy_external') {
      await this.runHeavyComputeHandoff(signal, assessment);
      return;
    }

    await this.runPyodideMleSolver(signal);
  }

  private async runHeavyComputeHandoff(
    signal: AbortSignal,
    assessment: NonNullable<LabCheckpointState['computeAssessment']>,
  ): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'engineer';
    const budget = this.activeSolverBudget();
    const st = this.state();

    const stepId = this.startStep(
      'experimentation',
      role,
      'Heavy Compute Detected — Generating Google Colab Notebook (.ipynb)',
    );

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'workbench',
      label: 'Generating Google Colab notebook for heavy-compute handoff…',
    });

    const prompt = [
      `Hypothesis: ${proj.hypothesis}`,
      `Experimental Plan:\n${st.experimentalPlan.slice(0, budget.maxContextChars)}`,
      st.dataPrepCode ? `Data Preparation Code:\n\`\`\`python\n${st.dataPrepCode.slice(0, 1200)}\n\`\`\`` : '',
      this.formatSteeringContext(),
      `Task: This experiment requires heavy compute (${assessment.reasons.join('; ')}).`,
      `Write a clean, self-contained Python 3 script meant to run on Google Colab (${assessment.recommendedHardware}).`,
      `Requirements:`,
      `- Deterministic seed (42).`,
      `- Generate 1-2 clean Matplotlib figures with titles, labels, and legends (do NOT call plt.show()).`,
      `- Print a final summary line starting strictly with: METRICS_JSON: {"baseline": ..., "proposed": ..., "improvement": ...}`,
      `- Return ONLY a single \`\`\`python code block.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { content, reasoning } = await this.runAgentTurn(role, 'experimentation', prompt, signal);
    const colabCode = extractPythonCodeBlock(content);

    const notebookJson = buildColabNotebookJson({
      project: proj,
      experimentalPlan: st.experimentalPlan,
      dataPrepCode: st.dataPrepCode,
      experimentCode: colabCode,
      computeAssessment: assessment,
      datasets: st.datasets,
    });

    await this.recordArtifact(proj.id, 'experimentation', 'code', 'experiment.py', colabCode, 'text/x-python');
    await this.recordArtifact(
      proj.id,
      'experimentation',
      'notebook',
      'experiment_colab.ipynb',
      notebookJson,
      'application/x-ipynb+json',
    );
    await this.recordMemory(
      role,
      `Flagged heavy compute (${assessment.recommendedHardware}) and exported Google Colab notebook for user execution.`,
      'plan',
      8,
    );

    this.state.update((prev) => ({
      ...prev,
      experimentCode: colabCode,
      colabNotebookJson: notebookJson,
      awaitingExternalCompute: true,
    }));

    const handoffSummary = [
      `**Heavy compute required** — browser Pyodide cannot run this workload directly:`,
      ...assessment.reasons.map((r) => `- ${r}`),
      ``,
      `Generated \`experiment_colab.ipynb\` (${assessment.recommendedHardware}). Download and run it in Google Colab, then upload \`buddhi_lab_results.json\` below (or click **Simplify for Pyodide** to run a lightweight proxy locally).`,
    ].join('\n');

    this.finishStep(stepId, 'complete', handoffSummary, reasoning);
  }

  private async runPyodideMleSolver(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'engineer';
    const budget = this.activeSolverBudget();
    const st = this.state();

    const stepId = this.startStep(
      'experimentation',
      role,
      `Iterative mle-solver (${budget.preset.toUpperCase()} • up to ${budget.mleMaxIterations} rounds)`,
    );

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'workbench',
      label: 'Running mle-solver iterations in Pyodide…',
    });

    const backend = await this.resolveComputeBackend();

    let codePrompt = [
      `Hypothesis: ${proj.hypothesis}`,
      `Experimental Plan:\n${st.experimentalPlan.slice(0, budget.maxContextChars)}`,
      st.dataPrepCode
        ? `Data Prep Reference:\n\`\`\`python\n${st.dataPrepCode.slice(0, 1000)}\n\`\`\``
        : '',
      this.formatSteeringContext(),
      `Write a SINGLE self-contained Python 3 script runnable in Pyodide (only standard library, numpy, scipy, matplotlib, scikit-learn, pandas).`,
      `Requirements:`,
      `- Deterministic seed (np.random.seed(42)).`,
      `- Fast execution (<15 seconds).`,
      `- Compare a clear baseline vs. proposed method.`,
      `- Create 1-2 clean Matplotlib figures with titles, axis labels, and legends (do NOT call plt.show()).`,
      `- Print a final summary line starting strictly with: METRICS_JSON: {"baseline": ..., "proposed": ..., "improvement": ...}`,
      `- Return ONLY a single \`\`\`python code block.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const candidates: LabMleCandidate[] = [];
    let bestResult: ComputeExecutionResult | null = null;
    let bestCandidate: LabMleCandidate | null = null;
    let combinedReasoning = '';

    for (let attempt = 1; attempt <= budget.mleMaxIterations; attempt++) {
      const { content, reasoning } = await this.runAgentTurn(role, 'experimentation', codePrompt, signal);
      if (reasoning) combinedReasoning += (combinedReasoning ? '\n' : '') + reasoning;
      const candidateCode = extractPythonCodeBlock(content);

      this.emitEvent({
        type: 'code_run',
        role,
        status: 'running',
        summary: `mle-solver round ${attempt}/${budget.mleMaxIterations} executing in Pyodide…`,
      });

      const res = await backend.execute({
        code: candidateCode,
        packages: ['numpy', 'matplotlib'],
        timeoutMs: 60_000,
        signal,
      });

      const { score, reflection } = scoreMleCandidate(res);
      const candidate: LabMleCandidate = {
        attempt,
        code: candidateCode,
        ok: res.ok,
        score,
        metricsJson: res.metricsJson,
        stdout: res.stdout,
        stderr: res.stderr,
        error: res.error,
        figureCount: res.figures.length,
        durationMs: res.durationMs,
        reflection,
      };
      candidates.push(candidate);

      if (!bestCandidate || candidate.score > bestCandidate.score) {
        bestCandidate = candidate;
        bestResult = res;
      }

      this.emitEvent({
        type: 'code_run',
        role,
        status: res.ok ? 'success' : 'error',
        summary: res.ok
          ? `Round ${attempt} succeeded (score ${score}/10, ${res.figures.length} fig) in ${(res.durationMs / 1000).toFixed(1)}s.`
          : `Round ${attempt} failed: ${(res.error ?? 'Runtime error').slice(0, 120)}`,
      });

      // Early exit if we already have an excellent candidate with metrics + figures
      if (res.ok && score >= 9.0 && attempt >= Math.min(2, budget.mleMaxIterations)) {
        break;
      }

      if (attempt < budget.mleMaxIterations) {
        if (!res.ok) {
          codePrompt = [
            `mle-solver Round ${attempt} FAILED with error:\n${res.error ?? ''}\n${res.stderr.slice(0, 800)}`,
            `Previous code:\n\`\`\`python\n${candidateCode}\n\`\`\``,
            `Fix the bug surgically and return ONLY the corrected \`\`\`python code block. Keep it fast, deterministic, and ensure it prints METRICS_JSON: {...} and creates 1-2 Matplotlib figures.`,
          ].join('\n\n');
        } else {
          codePrompt = [
            `mle-solver Round ${attempt} succeeded with score ${score}/10 (${reflection}).`,
            `Observed METRICS_JSON: ${res.metricsJson ?? '(missing)'}`,
            `Best code so far:\n\`\`\`python\n${bestCandidate.code}\n\`\`\``,
            `Self-reflection improvement task: Improve experimental rigor (e.g., add cross-validation/error bars, an ablation or stronger baseline, ensure METRICS_JSON includes numeric baseline/proposed/improvement, and make plots publication-clear). Return ONLY the improved \`\`\`python code block.`,
          ].join('\n\n');
        }
      }
    }

    const topK = [...candidates].sort((a, b) => b.score - a.score).slice(0, budget.mleTopK);
    const chosen = bestCandidate ?? candidates[candidates.length - 1];
    const chosenCode = chosen?.code ?? '';

    const notebookJson = buildColabNotebookJson({
      project: proj,
      experimentalPlan: st.experimentalPlan,
      dataPrepCode: st.dataPrepCode,
      experimentCode: chosenCode,
      computeAssessment: st.computeAssessment,
      datasets: st.datasets,
    });

    await this.recordArtifact(proj.id, 'experimentation', 'code', 'experiment.py', chosenCode, 'text/x-python');
    await this.recordArtifact(
      proj.id,
      'experimentation',
      'notebook',
      'experiment_colab.ipynb',
      notebookJson,
      'application/x-ipynb+json',
    );

    const stdoutText = [
      bestResult?.stdout ? `STDOUT:\n${bestResult.stdout}` : '',
      bestResult?.stderr ? `STDERR:\n${bestResult.stderr}` : '',
      bestResult?.error ? `ERROR:\n${bestResult.error}` : '',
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
    for (const fig of bestResult?.figures ?? []) {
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

    const rigorScore = chosen?.ok ? chosen.score : 3.0;

    await this.recordMemory(
      role,
      chosen?.ok
        ? `mle-solver selected best candidate (round ${chosen.attempt}/${candidates.length}, score ${chosen.score}/10, ${figureIds.length} figures, metrics: ${chosen.metricsJson ?? 'stdout'}).`
        : `mle-solver encountered errors after ${candidates.length} rounds: ${chosen?.error ?? 'unknown'}.`,
      'observation',
      8,
    );

    this.state.update((prev) => ({
      ...prev,
      awaitingExternalCompute: false,
      experimentCode: chosenCode,
      colabNotebookJson: notebookJson,
      mleCandidates: topK,
      experimentStdout: stdoutText,
      experimentMetricsJson: bestResult?.metricsJson ?? '',
      figureArtifactIds: figureIds,
      rewards: { ...prev.rewards, rigor: Math.round(rigorScore * 10) / 10 },
    }));

    const summary = chosen?.ok
      ? `**mle-solver** evaluated ${candidates.length} round(s), selecting Round ${chosen.attempt} (**${chosen.score}/10**) in ${(chosen.durationMs / 1000).toFixed(1)}s with ${figureIds.length} figure(s).\n\n${chosen.metricsJson ? `Metrics: \`${chosen.metricsJson}\`` : ''}`
      : `mle-solver finished with errors after ${candidates.length} round(s): ${chosen?.error ?? 'Unknown error'}`;
    this.finishStep(stepId, chosen?.ok ? 'complete' : 'error', summary, combinedReasoning);
  }

  private async runAnalysisPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'postdoc';
    const budget = this.activeSolverBudget();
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
      `Experiment Output:\n${st.experimentStdout.slice(0, budget.maxContextChars)}`,
      this.formatSteeringContext(),
      `Task: Analyze the observed quantitative results${figureArtifacts.length > 0 ? ' and attached experimental figures' : ''}. Include a compact Markdown summary table of observed metrics, state clearly whether the hypothesis is supported/partially supported/refuted, cite ONLY observed numbers, and note methodological limitations.`,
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

  /**
   * Section-by-section paper-solver adapted for 2B-4B local models:
   * splits manuscript drafting into 3 focused turns to prevent context drift and truncation.
   */
  private async runWritingPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'professor';
    const budget = this.activeSolverBudget();
    const stepId = this.startStep('writing', role, 'Section-by-Section Manuscript Drafting (paper-solver)');

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'critique_desk',
      label: 'Drafting research manuscript section by section…',
    });

    const st = this.state();
    const citationList = st.sources
      .map((s) => `- (${s.citationKey}) ${s.title} — ${s.authors} (${s.year ?? 'n.d.'})`)
      .join('\n');

    const part1Prompt = [
      `Title: ${proj.title}`,
      `Hypothesis: ${proj.hypothesis}`,
      `Literature Review:\n${st.literatureSummary.slice(0, budget.maxContextChars)}`,
      citationList ? `Verified References (use ONLY these):\n${citationList}` : '',
      this.formatSteeringContext(),
      `Task (Part 1 of 3): Write ONLY these Markdown sections: # Abstract, # 1. Introduction, and # 2. Related Work. Use LaTeX math ($...$) where helpful and cite ONLY verified references above.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const part1 = await this.runAgentTurn(role, 'writing', part1Prompt, signal);

    const part2Prompt = [
      `Title: ${proj.title}`,
      `Experimental Plan:\n${st.experimentalPlan.slice(0, budget.maxContextChars)}`,
      `Observed Metrics:\n${st.experimentMetricsJson || st.experimentStdout.slice(0, 1000)}`,
      `Results Analysis:\n${st.analysisSummary.slice(0, budget.maxContextChars)}`,
      this.formatSteeringContext(),
      `Task (Part 2 of 3): Write ONLY these Markdown sections: # 3. Methodology and # 4. Experiments & Results (include a clean Markdown results table and reference the generated figures). Ground EVERY number strictly in the observed metrics above.`,
    ].join('\n\n');

    const part2 = await this.runAgentTurn(role, 'writing', part2Prompt, signal);

    const part3Prompt = [
      `Title: ${proj.title}`,
      `Results Analysis:\n${st.analysisSummary.slice(0, budget.maxContextChars)}`,
      citationList ? `Verified References:\n${citationList}` : '',
      this.formatSteeringContext(),
      `Task (Part 3 of 3): Write ONLY these Markdown sections: # 5. Discussion & Limitations, # 6. Conclusion, and # References (listing ONLY the verified references used).`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const part3 = await this.runAgentTurn(role, 'writing', part3Prompt, signal);

    const manuscript = [part1.content, part2.content, part3.content].filter(Boolean).join('\n\n');
    const combinedReasoning = [part1.reasoning, part2.reasoning, part3.reasoning]
      .filter(Boolean)
      .join('\n\n');

    await this.recordArtifact(proj.id, 'writing', 'manuscript', 'Research Manuscript', manuscript, 'text/markdown');
    await this.recordMemory(role, `Drafted complete 3-part research manuscript for "${proj.title}".`, 'observation', 9);

    this.state.update((prev) => ({ ...prev, manuscriptMarkdown: manuscript }));
    this.finishStep(stepId, 'complete', manuscript, combinedReasoning);
  }

  private async runPeerReviewPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const role: LabAgentRole = 'reviewer';
    const stepId = this.startStep('peer_review', role, 'Automated Peer Review (NeurIPS/ICLR Rubric)');

    this.emitEvent({
      type: 'agent_moved',
      role,
      station: 'critique_desk',
      label: 'Conducting NeurIPS/ICLR-style peer review…',
    });

    const st = this.state();
    const { review, reasoning } = await this.executePeerReviewTurn(st.manuscriptMarkdown, 0, signal);

    await this.recordArtifact(
      proj.id,
      'peer_review',
      'review',
      `Peer Review R0 (${review.overallScore}/10 — ${review.decision.toUpperCase()})`,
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
      peerReviewHistory: [...prev.peerReviewHistory, review],
      rewards: updatedRewards,
    }));

    await this.persistRewards(updatedRewards);

    const reviewMd = `**Decision:** ${review.decision.toUpperCase()} (${review.overallScore}/10)\n\n${review.summary}\n\n- **Novelty:** ${review.noveltyScore}/10\n- **Soundness:** ${review.soundnessScore}/10\n- **Clarity:** ${review.clarityScore}/10`;
    this.finishStep(stepId, 'complete', reviewMd, reasoning);
  }

  /**
   * Report Refinement phase (paper-solver refinement loop):
   * addresses peer reviewer weaknesses & section critiques across 1-2 bounded rounds.
   */
  private async runReportRefinementPhase(signal: AbortSignal): Promise<void> {
    const proj = this.activeProject()!;
    const budget = this.activeSolverBudget();
    const st = this.state();
    const initialReview = st.peerReview;

    if (initialReview && initialReview.decision === 'accept' && initialReview.overallScore >= 8.5) {
      const stepId = this.startStep(
        'report_refinement',
        'professor',
        'Report Refinement (Accepted — No Major Revisions Needed)',
      );
      this.finishStep(
        stepId,
        'complete',
        `Manuscript already achieved **${initialReview.overallScore}/10 (ACCEPT)**. Finalizing camera-ready version.`,
      );
      return;
    }

    const stepId = this.startStep(
      'report_refinement',
      'professor',
      `Report Refinement (up to ${budget.refinementMaxRounds} revision cycle${budget.refinementMaxRounds > 1 ? 's' : ''})`,
    );

    let currentManuscript = st.manuscriptMarkdown;
    let currentReview = initialReview;
    let roundsDone = st.refinementRoundsCompleted;
    let combinedReasoning = '';

    for (let round = 1; round <= budget.refinementMaxRounds; round++) {
      this.emitEvent({
        type: 'agent_moved',
        role: 'professor',
        station: 'critique_desk',
        label: `Revising manuscript (refinement round ${round}/${budget.refinementMaxRounds})…`,
      });

      const critiquesBlock = currentReview
        ? [
            `Decision: ${currentReview.decision.toUpperCase()} (${currentReview.overallScore}/10)`,
            `Weaknesses:\n${currentReview.weaknesses.map((w) => `- ${w}`).join('\n')}`,
            currentReview.sectionCritiques?.length
              ? `Section Critiques:\n${currentReview.sectionCritiques
                  .map((c) => `- [${c.section}] ${c.issue} → ${c.suggestion}`)
                  .join('\n')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n\n')
        : 'Polish clarity, structure, and explicit discussion of limitations.';

      const revisionPrompt = [
        `Revise the research manuscript below to address EVERY reviewer critique while preserving all observed metrics and verified citations verbatim.`,
        `Observed Metrics:\n${st.experimentMetricsJson || st.experimentStdout.slice(0, 600)}`,
        `Peer Review Feedback:\n${critiquesBlock}`,
        this.formatSteeringContext(),
        `Current Manuscript:\n${currentManuscript.slice(0, 4800)}`,
        `Return the complete, improved Markdown manuscript.`,
      ].join('\n\n');

      const revised = await this.runAgentTurn('professor', 'report_refinement', revisionPrompt, signal);
      if (revised.reasoning) combinedReasoning += (combinedReasoning ? '\n' : '') + revised.reasoning;
      if (revised.content.length > 200) {
        currentManuscript = revised.content;
      }

      // Re-review the revised manuscript
      this.emitEvent({
        type: 'agent_moved',
        role: 'reviewer',
        station: 'critique_desk',
        label: `Re-evaluating revised manuscript (round ${round})…`,
      });
      const reReview = await this.executePeerReviewTurn(currentManuscript, round, signal);
      currentReview = reReview.review;
      roundsDone = round;

      await this.recordArtifact(
        proj.id,
        'report_refinement',
        'manuscript',
        `Revised Manuscript (Round ${round})`,
        currentManuscript,
        'text/markdown',
      );
      await this.recordArtifact(
        proj.id,
        'report_refinement',
        'review',
        `Peer Review R${round} (${currentReview.overallScore}/10 — ${currentReview.decision.toUpperCase()})`,
        JSON.stringify(currentReview, null, 2),
        'application/json',
      );

      this.state.update((prev) => ({
        ...prev,
        manuscriptMarkdown: currentManuscript,
        peerReview: currentReview,
        peerReviewHistory: currentReview ? [...prev.peerReviewHistory, currentReview] : prev.peerReviewHistory,
        refinementRoundsCompleted: roundsDone,
      }));

      if (currentReview.decision === 'accept' && currentReview.overallScore >= 8.0) {
        break;
      }
    }

    if (currentReview) {
      const updatedRewards = {
        ...this.state().rewards,
        novelty: currentReview.noveltyScore,
        peerReview: currentReview.overallScore,
      };
      this.state.update((prev) => ({ ...prev, rewards: updatedRewards }));
      await this.persistRewards(updatedRewards);
    }

    await this.recordMemory(
      'professor',
      `Completed ${roundsDone} report refinement round(s). Updated review score: ${currentReview?.overallScore ?? 'n/a'}/10 (${currentReview?.decision ?? 'revised'}).`,
      'reflection',
      9,
    );

    const summary = currentReview
      ? `Completed **${roundsDone}** refinement round(s). Updated Peer Review: **${currentReview.overallScore}/10 (${currentReview.decision.toUpperCase()})**.\n\n${currentReview.summary}`
      : `Completed **${roundsDone}** refinement round(s).`;

    this.finishStep(stepId, 'complete', summary, combinedReasoning);
  }

  private async executePeerReviewTurn(
    manuscriptMarkdown: string,
    revisionRound: number,
    signal: AbortSignal,
  ): Promise<{ readonly review: LabPeerReview; readonly reasoning: string }> {
    const st = this.state();
    const prompt = [
      `Review the following manuscript strictly against the observed experiment output.`,
      `Observed Metrics:\n${st.experimentMetricsJson || st.experimentStdout.slice(0, 600)}`,
      `Manuscript:\n${manuscriptMarkdown.slice(0, 3600)}`,
      `Return ONLY a valid JSON object with keys:`,
      `{"overall_score": 1-10, "novelty_score": 1-10, "soundness_score": 1-10, "clarity_score": 1-10, "decision": "accept"|"revise"|"reject", "strengths": ["..."], "weaknesses": ["..."], "section_critiques": [{"section": "...", "issue": "...", "suggestion": "..."}], "summary": "..."}`,
    ].join('\n\n');

    const { content, reasoning } = await this.runAgentTurn('reviewer', 'peer_review', prompt, signal);
    return {
      review: parsePeerReviewJson(content, revisionRound),
      reasoning,
    };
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
      temperature:
        phase === 'peer_review' || phase === 'experimentation' || phase === 'data_preparation'
          ? 0.3
          : 0.6,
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

  private async persistRewards(rewards: LabProject['rewards']): Promise<void> {
    const currentProj = this.activeProject();
    if (!currentProj) return;
    const projWithRewards: LabProject = {
      ...currentProj,
      rewards,
      updatedAt: Date.now(),
    };
    this.activeProject.set(projWithRewards);
    await this.persistence.upsertProject(projWithRewards);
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

  private emitEvent(event: LabEvent): void {
    this.eventSubject.next(event);
  }
}
