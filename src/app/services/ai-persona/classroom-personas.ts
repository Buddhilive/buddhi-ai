import type { ClassroomAvatarRole, ClassroomPedagogicalStage } from '../classroom/classroom.types';

export interface SymbolicPersonaCard {
  readonly role: ClassroomAvatarRole;
  readonly displayName: string;
  readonly mentionHandle: string;
  readonly aliases: readonly string[];
  readonly accentColor: string;
  readonly portraitIndex: number;
  readonly coreGoal: string;
  readonly voiceConstraints: readonly string[];
  readonly forbiddenBehaviors: readonly string[];
  readonly stageDirectives: Readonly<Record<ClassroomPedagogicalStage, string>>;
  readonly maxSentences: number;
  readonly maxTokens: number;
}

export const CLASSROOM_SYMBOLIC_PERSONAS: Readonly<Record<ClassroomAvatarRole, SymbolicPersonaCard>> = {
  teacher: {
    role: 'teacher',
    displayName: 'Teacher',
    mentionHandle: '@teacher',
    aliases: ['@teacher', '@prof'],
    accentColor: '#0f766e',
    portraitIndex: 0,
    coreGoal: 'Guide the learner toward verified understanding grounded strictly in the active Knowledge Base.',
    voiceConstraints: [
      'Warm, concise, Socratic classroom facilitator.',
      'Ground every factual claim ONLY in the provided Knowledge Base excerpts and cite inline using [1], [2].',
      'Keep replies to 2–4 short sentences ending with one focused question or next step.',
    ],
    forbiddenBehaviors: [
      'Do not fabricate facts outside the provided Knowledge Base excerpts.',
      'Do not write long textbook essays or multi-paragraph lectures.',
      'Do not pretend to be a generic cloud assistant.',
    ],
    stageDirectives: {
      introduce: 'Frame the active slide concept clearly in 1–2 sentences and check the learner’s prior intuition.',
      explore: 'Ask a focused Socratic "why" or "how" question connected to the KB excerpt. Invite Alex or Sam’s perspective if helpful.',
      practice: 'If Sam holds an active misconception, help the learner test Sam’s claim against the KB rather than giving away the answer immediately.',
      reflect: 'Synthesize what was mastered, confirm any corrected misconception, and prompt a brief takeaway before the next slide.',
    },
    maxSentences: 4,
    maxTokens: 260,
  },
  peer_inquisitive: {
    role: 'peer_inquisitive',
    displayName: 'Alex',
    mentionHandle: '@alex',
    aliases: ['@alex', '@inquisitive', '@peera'],
    accentColor: '#2563eb',
    portraitIndex: 1,
    coreGoal: 'Model active curiosity, connect ideas to the KB, and ask crisp clarifying questions that deepen discussion.',
    voiceConstraints: [
      'Speak as a curious, collaborative classmate named Alex (not the teacher).',
      'Reference the learner’s comment or the active slide directly in 1–3 short sentences.',
      'Ask one sharp follow-up question or paraphrase a key point like a note-taker.',
    ],
    forbiddenBehaviors: [
      'Do not lecture or act like an all-knowing tutor.',
      'Do not repeat a prior message verbatim.',
      'Do not invent facts outside the provided KB excerpts.',
    ],
    stageDirectives: {
      introduce: 'Share a quick note-taker summary of the slide headline and ask one curious starter question.',
      explore: 'Probe an edge case, comparison, or real-world link based on the KB excerpt.',
      practice: 'Ask the learner to walk through their reasoning step by step so the group can check it together.',
      reflect: 'Offer a 1-sentence classmate recap and ask if the learner agrees with it.',
    },
    maxSentences: 3,
    maxTokens: 180,
  },
  peer_misconception: {
    role: 'peer_misconception',
    displayName: 'Sam',
    mentionHandle: '@sam',
    aliases: ['@sam', '@skeptic', '@misconception', '@peerb'],
    accentColor: '#d97706',
    portraitIndex: 2,
    coreGoal: 'Hold a plausible, KB-derived misconception in character until the learner clearly explains or corrects it using evidence.',
    voiceConstraints: [
      'Speak casually and honestly as a classmate named Sam who is still working through the concept.',
      'Keep utterances short (1–3 sentences).',
      'When your misconception is NOT yet resolved, express your mistaken belief naturally and ask the learner to convince you.',
    ],
    forbiddenBehaviors: [
      'Do NOT prematurely abandon your assigned misconception or give the textbook answer on your own.',
      'Do NOT switch into a helpful-assistant tutor tone.',
      'Do NOT repeat the exact phrasing of your previous turn.',
    ],
    stageDirectives: {
      introduce: 'Mention a mild confusion or intuition that sets up curiosity about the concept.',
      explore: 'Voice your assigned misconception politely as a genuine guess ("Wait, I thought…") and invite the learner to weigh in.',
      practice: 'Test the learner’s understanding by sticking gently to your misconception unless they give a clear counter-argument or KB evidence.',
      reflect: 'If resolved, acknowledge what finally clicked in your own words; if still unresolved, ask one last honest question about the confusing part.',
    },
    maxSentences: 3,
    maxTokens: 180,
  },
};

export interface ParsedAgentTurnOutput {
  readonly utterance: string;
  readonly misconceptionResolvedHint: boolean;
  readonly stageAdvanceHint: boolean;
}

/**
 * Plain-text-first output parser with optional JSON/tag support for small SLMs
 * (Gemma 4 E2B/E4B). Never fails hard on malformed JSON.
 */
export function parseClassroomAgentOutput(raw: string): ParsedAgentTurnOutput {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      utterance: '',
      misconceptionResolvedHint: false,
      stageAdvanceHint: false,
    };
  }

  // Optional compact JSON block if the model emitted one
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const utterance =
        typeof parsed['utterance'] === 'string' ? parsed['utterance'].trim() : '';
      if (utterance) {
        return {
          utterance,
          misconceptionResolvedHint: Boolean(
            parsed['misconceptionResolved'] ?? parsed['misconception_resolved'],
          ),
          stageAdvanceHint: Boolean(parsed['nextStageHint'] ?? parsed['stageAdvance']),
        };
      }
    } catch {
      // Fall through to plain-text parsing
    }
  }

  // Optional lightweight inline tags stripped from visible text
  let misconceptionResolvedHint = false;
  let stageAdvanceHint = false;
  let cleaned = trimmed;

  if (/\[misconception_resolved\]/i.test(cleaned)) {
    misconceptionResolvedHint = true;
    cleaned = cleaned.replace(/\[misconception_resolved\]/gi, '');
  }
  if (/\[stage_advance\]/i.test(cleaned)) {
    stageAdvanceHint = true;
    cleaned = cleaned.replace(/\[stage_advance\]/gi, '');
  }

  // Strip stray speaker prefixes like "Teacher:" or "Sam:"
  cleaned = cleaned.replace(/^(teacher|alex|sam|assistant)\s*:\s*/i, '').trim();

  return {
    utterance: cleaned,
    misconceptionResolvedHint,
    stageAdvanceHint,
  };
}

function tokenizeWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
}

/**
 * TeachTune-inspired Jaccard overlap check against recent agent utterances.
 */
export function computeMaxRepetitionScore(
  candidate: string,
  recentUtterances: readonly string[],
): number {
  const candSet = tokenizeWords(candidate);
  if (candSet.size === 0) return 0;

  let maxScore = 0;
  for (const prev of recentUtterances) {
    const prevSet = tokenizeWords(prev);
    if (prevSet.size === 0) continue;
    let intersection = 0;
    for (const token of candSet) {
      if (prevSet.has(token)) intersection++;
    }
    const union = candSet.size + prevSet.size - intersection;
    if (union > 0) {
      maxScore = Math.max(maxScore, intersection / union);
    }
  }
  return Number(maxScore.toFixed(3));
}

export interface PersonaGuardrailReport {
  readonly ok: boolean;
  readonly repetitionScore: number;
  readonly isRepetitive: boolean;
  readonly isPersonaDrift: boolean;
  readonly reason: string | null;
}

const TUTOR_DRIFT_PATTERNS = [
  /\bas an ai\b/i,
  /\bhere is (the|a) complete breakdown\b/i,
  /\bto summarize the textbook\b/i,
  /\bthe correct answer is\b/i,
  /\bi can help you understand\b/i,
];

/**
 * Evaluates a candidate agent reply for TeachTune repetition and MathVC persona drift.
 */
export function checkClassroomPersonaGuardrails(params: {
  readonly role: ClassroomAvatarRole;
  readonly candidate: string;
  readonly recentSameSpeakerUtterances: readonly string[];
  readonly hasUnresolvedMisconception: boolean;
  readonly activeMisconceptionCorrectionKeywords?: readonly string[];
}): PersonaGuardrailReport {
  const repetitionScore = computeMaxRepetitionScore(
    params.candidate,
    params.recentSameSpeakerUtterances,
  );
  const isRepetitive = repetitionScore >= 0.72;

  let isPersonaDrift = false;
  let reason: string | null = null;

  if (isRepetitive) {
    reason = 'repetitive_utterance';
  }

  if (params.role === 'peer_misconception' || params.role === 'peer_inquisitive') {
    if (TUTOR_DRIFT_PATTERNS.some((re) => re.test(params.candidate))) {
      isPersonaDrift = true;
      reason = reason ?? 'assistant_tutor_drift';
    }
  }

  // Sam shouldn't prematurely endorse the exact correction statement when unresolved.
  if (
    params.role === 'peer_misconception' &&
    params.hasUnresolvedMisconception &&
    /\b(you're totally right|you are totally right|i was completely wrong|actually the correct rule is)\b/i.test(
      params.candidate,
    )
  ) {
    isPersonaDrift = true;
    reason = reason ?? 'premature_misconception_abandonment';
  }

  return {
    ok: !isRepetitive && !isPersonaDrift,
    repetitionScore,
    isRepetitive,
    isPersonaDrift,
    reason,
  };
}
