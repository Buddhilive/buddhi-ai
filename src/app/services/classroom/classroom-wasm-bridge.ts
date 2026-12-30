import initFactoryCore, {
  cap_rlm_output,
  compute_effective_mastery,
  count_tokens,
  evaluate_classroom_stage,
  evaluate_mastery_transition,
  route_next_speaker,
  truncate_to_tokens,
  validate_rlm_query,
} from '../../../../public/assets/wasm/factory_core/factory_core.js';
import type {
  ClassroomAvatarRole,
  ClassroomPedagogicalStage,
  MasteryTransitionEvent,
  ZpdBand,
} from './classroom.types';

export interface ClassroomStageEvalRequest {
  readonly currentStage: ClassroomPedagogicalStage;
  readonly stageTurns: number;
  readonly learnerTurnsInStage: number;
  readonly hasActiveMisconception: boolean;
  readonly misconceptionResolved: boolean;
  readonly manualTargetStage?: ClassroomPedagogicalStage | null;
  readonly advanceHint?: boolean;
}

export interface ClassroomStageEvalResult {
  readonly nextStage: ClassroomPedagogicalStage;
  readonly changed: boolean;
  readonly reason: string;
  readonly allowedStages: readonly ClassroomPedagogicalStage[];
  readonly suggestedMoves: readonly string[];
}

export interface ClassroomSpeakerCounts {
  readonly teacher: number;
  readonly peerInquisitive: number;
  readonly peerMisconception: number;
  readonly learner: number;
}

export interface ClassroomNextSpeakerRequest {
  readonly stage: ClassroomPedagogicalStage;
  readonly learnerMessage: string;
  readonly speakerCounts: ClassroomSpeakerCounts;
  readonly lastSpeaker: string | null;
  readonly hasActiveMisconception: boolean;
  readonly misconceptionResolved: boolean;
  readonly silenceMs?: number | null;
  readonly inactivityNudgeSent?: boolean;
  readonly zpdBand?: ZpdBand | null;
}

export interface ClassroomNextSpeakerResult {
  readonly speaker: ClassroomAvatarRole;
  readonly speakerLabel: string;
  readonly reason: string;
  readonly shouldTrigger: boolean;
  readonly detectedMention: ClassroomAvatarRole | null;
  readonly cleanedMessage: string;
}

const VALID_STAGES: readonly ClassroomPedagogicalStage[] = [
  'introduce',
  'explore',
  'practice',
  'reflect',
];

const MENTION_ALIASES: readonly [string, ClassroomAvatarRole][] = [
  ['@teacher', 'teacher'],
  ['@prof', 'teacher'],
  ['@alex', 'peer_inquisitive'],
  ['@inquisitive', 'peer_inquisitive'],
  ['@peera', 'peer_inquisitive'],
  ['@sam', 'peer_misconception'],
  ['@skeptic', 'peer_misconception'],
  ['@misconception', 'peer_misconception'],
  ['@peerb', 'peer_misconception'],
];

let wasmReadyPromise: Promise<boolean> | null = null;
let wasmLoaded = false;

export function ensureClassroomWasmReady(): Promise<boolean> {
  if (wasmLoaded) return Promise.resolve(true);
  if (!wasmReadyPromise) {
    wasmReadyPromise = initFactoryCore()
      .then(() => {
        wasmLoaded = true;
        return true;
      })
      .catch(() => {
        wasmLoaded = false;
        return false;
      });
  }
  return wasmReadyPromise;
}

function labelForSpeaker(role: ClassroomAvatarRole): string {
  if (role === 'peer_inquisitive') return 'Alex';
  if (role === 'peer_misconception') return 'Sam';
  return 'Teacher';
}

function fallbackMovesForStage(stage: ClassroomPedagogicalStage): readonly string[] {
  switch (stage) {
    case 'introduce':
      return ['frame_key_concept', 'ask_prior_knowledge_check'];
    case 'explore':
      return ['ask_socratic_why', 'connect_to_kb_example', 'invite_peer_question'];
    case 'practice':
      return ['challenge_misconception', 'worked_example_hint', 'apply_concept'];
    case 'reflect':
      return ['summarize_takeaway', 'verify_misconception_resolved', 'preview_next_slide'];
  }
}

export function fallbackEvaluateClassroomStage(
  req: ClassroomStageEvalRequest,
): ClassroomStageEvalResult {
  if (req.manualTargetStage && VALID_STAGES.includes(req.manualTargetStage)) {
    const changed = req.manualTargetStage !== req.currentStage;
    return {
      nextStage: req.manualTargetStage,
      changed,
      reason: changed ? 'manual_override' : 'manual_same_stage',
      allowedStages: VALID_STAGES,
      suggestedMoves: fallbackMovesForStage(req.manualTargetStage),
    };
  }

  let next: ClassroomPedagogicalStage = req.currentStage;
  let reason = 'stay';

  switch (req.currentStage) {
    case 'introduce':
      if (req.learnerTurnsInStage >= 1 || req.advanceHint) {
        next = 'explore';
        reason = 'introduce_complete';
      } else {
        reason = 'awaiting_learner_intro';
      }
      break;
    case 'explore':
      if (req.learnerTurnsInStage >= 2 || (req.advanceHint && req.learnerTurnsInStage >= 1)) {
        next = 'practice';
        reason = 'explore_threshold_met';
      } else {
        reason = 'continuing_exploration';
      }
      break;
    case 'practice':
      if (
        (req.misconceptionResolved && req.learnerTurnsInStage >= 1) ||
        req.learnerTurnsInStage >= 2 ||
        (!req.hasActiveMisconception && req.advanceHint)
      ) {
        next = 'reflect';
        reason = 'practice_complete';
      } else {
        reason = 'continuing_practice';
      }
      break;
    case 'reflect':
      next = 'reflect';
      reason = 'terminal_stage';
      break;
  }

  return {
    nextStage: next,
    changed: next !== req.currentStage,
    reason,
    allowedStages: VALID_STAGES,
    suggestedMoves: fallbackMovesForStage(next),
  };
}

export function fallbackRouteNextSpeaker(
  req: ClassroomNextSpeakerRequest,
): ClassroomNextSpeakerResult {
  if (req.silenceMs != null) {
    if (req.inactivityNudgeSent) {
      return {
        speaker: 'teacher',
        speakerLabel: 'Teacher',
        reason: 'nudge_already_sent',
        shouldTrigger: false,
        detectedMention: null,
        cleanedMessage: '',
      };
    }
    if (req.silenceMs >= 60_000) {
      return {
        speaker: 'teacher',
        speakerLabel: 'Teacher',
        reason: 'inactivity_teacher_checkin',
        shouldTrigger: true,
        detectedMention: null,
        cleanedMessage: '',
      };
    }
    if (req.silenceMs >= 15_000) {
      const chosen: ClassroomAvatarRole =
        req.hasActiveMisconception && !req.misconceptionResolved
          ? 'peer_misconception'
          : 'peer_inquisitive';
      return {
        speaker: chosen,
        speakerLabel: labelForSpeaker(chosen),
        reason: 'inactivity_peer_nudge',
        shouldTrigger: true,
        detectedMention: null,
        cleanedMessage: '',
      };
    }
    return {
      speaker: 'teacher',
      speakerLabel: 'Teacher',
      reason: 'below_threshold',
      shouldTrigger: false,
      detectedMention: null,
      cleanedMessage: '',
    };
  }

  const trimmed = req.learnerMessage.trim();
  const lower = trimmed.toLowerCase();
  for (const [token, role] of MENTION_ALIASES) {
    const idx = lower.indexOf(token);
    if (idx >= 0) {
      const beforeOk = idx === 0 || !/[a-z0-9]/i.test(trimmed[idx - 1]);
      const afterIdx = idx + token.length;
      const afterOk = afterIdx >= trimmed.length || !/[a-z0-9]/i.test(trimmed[afterIdx]);
      if (beforeOk && afterOk) {
        const rest = `${trimmed.slice(0, idx)}${trimmed.slice(afterIdx)}`
          .trim()
          .replace(/^[,:\-—]\s*/, '')
          .trim();
        return {
          speaker: role,
          speakerLabel: labelForSpeaker(role),
          reason: 'mention',
          shouldTrigger: true,
          detectedMention: role,
          cleanedMessage: rest || trimmed,
        };
      }
    }
  }

  const last = req.lastSpeaker;
  const counts = req.speakerCounts;
  let chosen: ClassroomAvatarRole = 'teacher';
  let reason = 'stage_default';

  const pickLeastUsed = (pool: readonly [ClassroomAvatarRole, number][]): ClassroomAvatarRole => {
    const filtered = pool.filter(([r]) => r !== last);
    const active = filtered.length > 0 ? filtered : pool;
    return active.reduce((best, cur) => (cur[1] < best[1] ? cur : best))[0];
  };

  if (req.stage === 'introduce') {
    if (last === 'teacher' && counts.peerInquisitive === 0) {
      chosen = 'peer_inquisitive';
      reason = 'intro_peer_icebreaker';
    }
  } else if (req.stage === 'explore') {
    if (req.zpdBand === 'low' && counts.teacher <= 1) {
      chosen = 'teacher';
      reason = 'zpd_worked_example';
    } else if (req.hasActiveMisconception && !req.misconceptionResolved && counts.peerMisconception === 0) {
      chosen = 'peer_misconception';
      reason = 'misconception_intro';
    } else {
      chosen = pickLeastUsed([
        ['peer_inquisitive', counts.peerInquisitive],
        ['peer_misconception', counts.peerMisconception],
        ['teacher', counts.teacher],
      ]);
      reason = 'turn_balance';
    }
  } else if (req.stage === 'practice') {
    if (req.hasActiveMisconception && !req.misconceptionResolved && last !== 'peer_misconception') {
      chosen = 'peer_misconception';
      reason = 'misconception_challenge';
    } else if (last === 'peer_misconception') {
      chosen = 'teacher';
      reason = 'misconception_verify';
    } else {
      chosen = pickLeastUsed([
        ['teacher', counts.teacher],
        ['peer_inquisitive', counts.peerInquisitive],
      ]);
      reason = 'turn_balance';
    }
  } else if (req.stage === 'reflect') {
    if (last === 'teacher' && counts.peerInquisitive < counts.teacher) {
      chosen = 'peer_inquisitive';
      reason = 'reflect_peer_summary';
    }
  }

  return {
    speaker: chosen,
    speakerLabel: labelForSpeaker(chosen),
    reason,
    shouldTrigger: true,
    detectedMention: null,
    cleanedMessage: trimmed,
  };
}

export function evaluateStageDeterministic(
  req: ClassroomStageEvalRequest,
): ClassroomStageEvalResult {
  if (wasmLoaded) {
    try {
      return evaluate_classroom_stage({
        currentStage: req.currentStage,
        stageTurns: req.stageTurns,
        learnerTurnsInStage: req.learnerTurnsInStage,
        hasActiveMisconception: req.hasActiveMisconception,
        misconceptionResolved: req.misconceptionResolved,
        manualTargetStage: req.manualTargetStage ?? null,
        advanceHint: Boolean(req.advanceHint),
      }) as ClassroomStageEvalResult;
    } catch {
      // Fall through to identical TS fallback
    }
  }
  return fallbackEvaluateClassroomStage(req);
}

export function routeSpeakerDeterministic(
  req: ClassroomNextSpeakerRequest,
): ClassroomNextSpeakerResult {
  if (wasmLoaded) {
    try {
      return route_next_speaker({
        stage: req.stage,
        learnerMessage: req.learnerMessage,
        speakerCounts: req.speakerCounts,
        lastSpeaker: req.lastSpeaker,
        hasActiveMisconception: req.hasActiveMisconception,
        misconceptionResolved: req.misconceptionResolved,
        silenceMs: req.silenceMs ?? null,
        inactivityNudgeSent: Boolean(req.inactivityNudgeSent),
        zpdBand: req.zpdBand ?? null,
      }) as ClassroomNextSpeakerResult;
    } catch {
      // Fall through to identical TS fallback
    }
  }
  return fallbackRouteNextSpeaker(req);
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  if (wasmLoaded) {
    try {
      return count_tokens(text);
    } catch {
      // Fallback below
    }
  }
  return Math.ceil(text.length / 4);
}

export function truncateTextToTokens(text: string, maxTokens: number, marker = '…'): string {
  if (!text || maxTokens <= 0) return '';
  if (wasmLoaded) {
    try {
      return truncate_to_tokens(text, maxTokens, marker);
    } catch {
      // Fallback below
    }
  }
  const approxChars = Math.max(0, maxTokens * 4);
  if (text.length <= approxChars) return text;
  return text.slice(0, Math.max(0, approxChars - marker.length)).trimEnd() + marker;
}

export function assertDepthOneRetrieval(queryDepth: number): { allowed: boolean; reason: string } {
  if (wasmLoaded) {
    try {
      const res = validate_rlm_query({
        depth: queryDepth,
        maxDepth: 1,
      }) as { allowed?: boolean; reason?: string };
      return {
        allowed: res.allowed ?? queryDepth <= 1,
        reason: res.reason ?? (queryDepth <= 1 ? 'ok' : 'depth_cap_exceeded'),
      };
    } catch {
      // Fallback below
    }
  }
  return {
    allowed: queryDepth <= 1,
    reason: queryDepth <= 1 ? 'ok' : 'depth_cap_exceeded',
  };
}

export function capOutputTokens(text: string, maxTokens: number): string {
  if (wasmLoaded) {
    try {
      const res = cap_rlm_output(text, maxTokens) as { text?: string };
      if (typeof res?.text === 'string') return res.text;
    } catch {
      // Fallback below
    }
  }
  return truncateTextToTokens(text, maxTokens, '…');
}

// ---- Phase 3: Mastery & Ebbinghaus Decay Bridge ----

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;
const RETENTION_REVIEW_THRESHOLD = 0.7;

export interface EffectiveMasteryRequest {
  readonly rawMastery: number;
  readonly stabilityDays: number;
  readonly lastReviewedAt: number | null;
  readonly nowMs: number;
}

export interface EffectiveMasteryResult {
  readonly effectiveMastery: number;
  readonly retention: number;
  readonly daysElapsed: number;
  readonly isDue: boolean;
  readonly zpdBand: ZpdBand;
  readonly zpdDirective: string;
}

export interface MasteryTransitionRequest {
  readonly currentMastery: number;
  readonly currentConfidence: number;
  readonly currentStability: number;
  readonly currentAttempts: number;
  readonly difficulty: number;
  readonly event: MasteryTransitionEvent;
  readonly nowMs: number;
}

export interface MasteryTransitionResult {
  readonly mastery: number;
  readonly confidence: number;
  readonly stability: number;
  readonly attempts: number;
  readonly lastReviewedAt: number;
  readonly nextReviewAt: number;
  readonly delta: number;
  readonly zpdBand: ZpdBand;
  readonly zpdDirective: string;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function zpdBandFromMastery(mastery: number): ZpdBand {
  if (mastery < 0.35) return 'low';
  if (mastery < 0.7) return 'mid';
  return 'high';
}

export function zpdDirectiveForBand(band: ZpdBand): string {
  switch (band) {
    case 'low':
      return 'ZPD LOW (<0.35): Use a concise worked example grounded in the KB and keep prompts gentle and scaffolded.';
    case 'mid':
      return 'ZPD MID (0.35-0.70): Use Socratic hints and let Sam test the learner with a plausible misconception.';
    case 'high':
      return 'ZPD HIGH (>=0.70): Reduce scaffolding and ask an extension, comparison, or transfer question.';
  }
}

export function fallbackComputeEffectiveMastery(
  req: EffectiveMasteryRequest,
): EffectiveMasteryResult {
  const raw = clamp01(req.rawMastery);
  const stability = Number.isFinite(req.stabilityDays) ? Math.max(0.25, req.stabilityDays) : 1.0;

  let daysElapsed = 0;
  let retention = 1.0;
  if (req.lastReviewedAt != null && req.nowMs > req.lastReviewedAt) {
    daysElapsed = (req.nowMs - req.lastReviewedAt) / MS_PER_DAY;
    retention = clamp01(Math.exp(-daysElapsed / stability));
  }

  const effective = clamp01(raw * retention);
  const isDue =
    req.lastReviewedAt != null &&
    raw > 0 &&
    (retention < RETENTION_REVIEW_THRESHOLD || effective < 0.5);
  const zpdBand = zpdBandFromMastery(effective);

  return {
    effectiveMastery: round3(effective),
    retention: round3(retention),
    daysElapsed: round3(daysElapsed),
    isDue,
    zpdBand,
    zpdDirective: zpdDirectiveForBand(zpdBand),
  };
}

export function fallbackEvaluateMasteryTransition(
  req: MasteryTransitionRequest,
): MasteryTransitionResult {
  const curM = clamp01(req.currentMastery);
  const curC = clamp01(req.currentConfidence);
  const curS = Number.isFinite(req.currentStability) ? Math.max(0.5, req.currentStability) : 1.0;
  const difficulty = clamp01(req.difficulty);
  const diffScale = 1.2 - 0.4 * difficulty;

  let mDelta = 0.08 * diffScale;
  let cDelta = 0.06;
  let nextS = curS + 0.25;
  let countAttempt = true;

  switch (req.event) {
    case 'misconception_resolved':
      mDelta = 0.24 * diffScale;
      cDelta = 0.2;
      nextS = Math.max(curS * 1.6, curS + 0.9);
      break;
    case 'strong_explanation':
      mDelta = 0.18 * diffScale;
      cDelta = 0.15;
      nextS = Math.max(curS * 1.4, curS + 0.6);
      break;
    case 'struggled':
      mDelta = -0.06;
      cDelta = -0.08;
      nextS = Math.max(0.5, curS * 0.85);
      break;
    case 'reflection_boost':
      mDelta = 0.06 * diffScale;
      cDelta = 0.05;
      nextS = curS + 0.35;
      countAttempt = false;
      break;
  }

  const nextM = clamp01(curM + mDelta);
  const nextC = clamp01(curC + cDelta);
  const clampedS = Math.max(0.5, Math.min(60, nextS));
  const attempts = countAttempt ? req.currentAttempts + 1 : req.currentAttempts;

  const reviewDays = -clampedS * Math.log(RETENTION_REVIEW_THRESHOLD);
  const reviewMs = Math.round(Math.max(MS_PER_HOUR, reviewDays * MS_PER_DAY));
  const nextReviewAt = req.nowMs + reviewMs;
  const zpdBand = zpdBandFromMastery(nextM);

  return {
    mastery: round3(nextM),
    confidence: round3(nextC),
    stability: round3(clampedS),
    attempts,
    lastReviewedAt: req.nowMs,
    nextReviewAt,
    delta: round3(nextM - curM),
    zpdBand,
    zpdDirective: zpdDirectiveForBand(zpdBand),
  };
}

export function computeEffectiveMasteryDeterministic(
  req: EffectiveMasteryRequest,
): EffectiveMasteryResult {
  if (wasmLoaded) {
    try {
      return compute_effective_mastery({
        rawMastery: req.rawMastery,
        stabilityDays: req.stabilityDays,
        lastReviewedAt: req.lastReviewedAt,
        nowMs: req.nowMs,
      }) as EffectiveMasteryResult;
    } catch {
      // Fall through to identical TS fallback
    }
  }
  return fallbackComputeEffectiveMastery(req);
}

export function evaluateMasteryTransitionDeterministic(
  req: MasteryTransitionRequest,
): MasteryTransitionResult {
  if (wasmLoaded) {
    try {
      return evaluate_mastery_transition({
        currentMastery: req.currentMastery,
        currentConfidence: req.currentConfidence,
        currentStability: req.currentStability,
        currentAttempts: req.currentAttempts,
        difficulty: req.difficulty,
        event: req.event,
        nowMs: req.nowMs,
      }) as MasteryTransitionResult;
    } catch {
      // Fall through to identical TS fallback
    }
  }
  return fallbackEvaluateMasteryTransition(req);
}
