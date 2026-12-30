import { CLASSROOM_SYMBOLIC_PERSONAS } from '../ai-persona/classroom-personas';
import {
  assertDepthOneRetrieval,
  estimateTokens,
  truncateTextToTokens,
} from './classroom-wasm-bridge';
import type {
  ClassroomAvatarRole,
  ClassroomCrossSessionLink,
  ClassroomDialogEntry,
  ClassroomLearnerProfile,
  ClassroomPedagogicalStage,
  ClassroomSampledChunk,
  ClassroomSlideCard,
  SlideMisconceptionCard,
  ZpdBand,
} from './classroom.types';
import { formatAmemRecallHints } from './classroom-amem.utils';

export const DEFAULT_CLASSROOM_MAX_INPUT_TOKENS = 3500;
export const DEFAULT_CLASSROOM_FIFO_TURNS = 6;

export interface CoalaPromptInput {
  readonly role: ClassroomAvatarRole;
  readonly stage: ClassroomPedagogicalStage;
  readonly suggestedMoves: readonly string[];
  readonly slide: ClassroomSlideCard | null;
  readonly sessionTitle: string;
  readonly misconception: SlideMisconceptionCard | null;
  readonly misconceptionResolved: boolean;
  readonly recentTurns: readonly ClassroomDialogEntry[];
  readonly kbChunks: readonly ClassroomSampledChunk[];
  readonly learnerMessage: string;
  readonly turnReason: string;
  readonly maxInputTokens?: number;
  readonly maxFifoTurns?: number;
  readonly retryFeedback?: string | null;
  readonly zpdBand?: ZpdBand | null;
  readonly zpdDirective?: string | null;
  readonly effectiveMastery?: number | null;
  readonly learnerProfile?: ClassroomLearnerProfile | null;
  readonly crossSessionLinks?: readonly ClassroomCrossSessionLink[] | null;
}

export interface CoalaAssembledPrompt {
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly estimatedInputTokens: number;
  readonly tokenBudget: number;
  readonly fifoTurnsIncluded: number;
  readonly chunksIncluded: number;
  readonly depthGateAllowed: boolean;
}

/**
 * CoALA Context Assembler with Lost-in-the-Middle ordering:
 *   [START]  Symbolic Persona Card + Stage Rules + Active Misconception Constraint
 *   [MIDDLE] Compact 6-turn FIFO history window
 *   [END]    RRF-retrieved KB grounding excerpts + Current Learner Utterance
 */
export function assembleClassroomPrompt(input: CoalaPromptInput): CoalaAssembledPrompt {
  const persona = CLASSROOM_SYMBOLIC_PERSONAS[input.role];
  const tokenBudget = Math.max(
    800,
    Math.min(DEFAULT_CLASSROOM_MAX_INPUT_TOKENS, input.maxInputTokens ?? DEFAULT_CLASSROOM_MAX_INPUT_TOKENS),
  );
  const maxFifo = Math.max(1, input.maxFifoTurns ?? DEFAULT_CLASSROOM_FIFO_TURNS);

  // Depth=1 hard rule (RLM-overthink guardrail): single retrieval pass only.
  const depthGate = assertDepthOneRetrieval(1);

  // [START] System prompt: identity, symbolic constraints, active stage directive, misconception card.
  const startLines: string[] = [
    `[PERSONA] You are ${persona.displayName} (${persona.role}).`,
    `Goal: ${persona.coreGoal}`,
    `Stage: ${input.stage.toUpperCase()} — ${persona.stageDirectives[input.stage]}`,
  ];

  if (input.suggestedMoves.length > 0) {
    startLines.push(`Preferred moves: ${input.suggestedMoves.join(', ')}.`);
  }

  if (input.zpdDirective) {
    const pct =
      input.effectiveMastery != null ? ` (${Math.round(input.effectiveMastery * 100)}%)` : '';
    startLines.push(`[ADAPTIVE ZPD${pct}] ${input.zpdDirective}`);
  }

  startLines.push('Voice rules:');
  for (const rule of persona.voiceConstraints) {
    startLines.push(`- ${rule}`);
  }

  startLines.push('Hard guardrails:');
  for (const ban of persona.forbiddenBehaviors) {
    startLines.push(`- ${ban}`);
  }

  if (input.role === 'peer_misconception' && input.misconception) {
    if (input.misconceptionResolved) {
      startLines.push(
        `[SYMBOLIC STATE] Your previous misconception ("${input.misconception.statement}") has been RESOLVED by the learner. Acknowledge this naturally without repeating it.`,
      );
    } else {
      startLines.push(
        `[SYMBOLIC STATE — HOLD THIS MISCONCEPTION] Believe and gently defend: "${input.misconception.statement}". Do NOT reveal the correction ("${input.misconception.correctionHint}") yourself.`,
      );
    }
  } else if (input.role === 'teacher' && input.misconception && !input.misconceptionResolved) {
    startLines.push(
      `[PEDAGOGICAL CONTEXT] Sam currently holds this misconception: "${input.misconception.statement}". Guide the learner to spot and explain why it falls short using the KB excerpts.`,
    );
  }

  if (input.retryFeedback) {
    startLines.push(`[CORRECTION] Previous draft issue: ${input.retryFeedback}. Rewrite cleanly.`);
  }

  if (input.turnReason === 'inactivity_peer_nudge') {
    startLines.push('The room has been quiet. Offer one brief, friendly nudge to restart discussion.');
  } else if (input.turnReason === 'inactivity_teacher_checkin') {
    startLines.push('The learner has been quiet for a minute. Gently check in with a simple hint or option.');
  }

  const systemPrompt = truncateTextToTokens(
    startLines.join('\n'),
    Math.floor(tokenBudget * 0.36),
  );
  const systemTokens = estimateTokens(systemPrompt);
  const remainingBudget = Math.max(400, tokenBudget - systemTokens);

  // [MIDDLE] Compact FIFO conversation history (up to 6 recent turns).
  const fifoBudget = Math.floor(remainingBudget * 0.32);
  const fifoCandidates = input.recentTurns.slice(-maxFifo);
  const fifoLines: string[] = [];
  let fifoUsed = 0;
  for (let i = fifoCandidates.length - 1; i >= 0; i--) {
    const turn = fifoCandidates[i];
    const line = `${turn.speakerLabel}: ${truncateTextToTokens(turn.text, 75)}`;
    const cost = estimateTokens(line) + 1;
    if (fifoUsed + cost > fifoBudget && fifoLines.length > 0) break;
    fifoLines.unshift(line);
    fifoUsed += cost;
  }

  // [END] Active slide + RRF-retrieved KB grounding + current learner utterance.
  const endHeader = input.slide
    ? `Active Slide: ${input.slide.title} — ${truncateTextToTokens(input.slide.summary, 90)}`
    : `Session Topic: ${input.sessionTitle}`;

  const learnerPrompt = input.learnerMessage.trim()
    ? `Learner says: ${truncateTextToTokens(input.learnerMessage.trim(), 220)}`
    : 'Prompt: Speak next according to your persona and the current stage.';

  const reservedEnd = estimateTokens(endHeader) + estimateTokens(learnerPrompt) + 40;
  const kbBudget = Math.max(120, remainingBudget - fifoUsed - reservedEnd);

  const kbLines: string[] = [];
  let kbUsed = 0;
  const activeChunks = depthGate.allowed ? input.kbChunks.slice(0, 3) : [];
  for (let i = 0; i < activeChunks.length; i++) {
    const c = activeChunks[i];
    const prefix = `[${i + 1}] (${c.documentTitle}, p.${c.pageNumber}): `;
    const perChunkCap = Math.min(240, Math.floor((kbBudget - kbUsed) / Math.max(1, activeChunks.length - i)));
    if (perChunkCap < 40) break;
    const excerpt = truncateTextToTokens(c.content.replace(/\s+/g, ' ').trim(), perChunkCap);
    const block = `${prefix}${excerpt}`;
    const cost = estimateTokens(block) + 2;
    if (kbUsed + cost > kbBudget && kbLines.length > 0) break;
    kbLines.push(block);
    kbUsed += cost;
  }

  const userSections: string[] = [];
  if (input.learnerProfile) {
    const memLines: string[] = [];
    if (input.learnerProfile.strengths.length > 0) {
      memLines.push(`Strengths: ${input.learnerProfile.strengths.slice(0, 3).join('; ')}`);
    }
    if (input.learnerProfile.weaknesses.length > 0) {
      memLines.push(`Needs focus: ${input.learnerProfile.weaknesses.slice(0, 3).join('; ')}`);
    }
    if (memLines.length > 0) {
      userSections.push(`Learner Memory (D_s/D_w):\n${memLines.join('\n')}`);
    }
  }
  if (input.crossSessionLinks && input.crossSessionLinks.length > 0) {
    const amemText = formatAmemRecallHints(input.crossSessionLinks, 2);
    if (amemText) {
      userSections.push(`Cross-Session Recall (A-MEM):\n${amemText}`);
    }
  }
  if (fifoLines.length > 0) {
    userSections.push(`Recent Classroom Turns:\n${fifoLines.join('\n')}`);
  }
  userSections.push(endHeader);
  if (kbLines.length > 0) {
    userSections.push(`Knowledge Base Excerpts:\n${kbLines.join('\n\n')}`);
  }
  userSections.push(learnerPrompt);

  const userPrompt = userSections.join('\n\n');
  const estimatedInputTokens = systemTokens + estimateTokens(userPrompt);

  return {
    systemPrompt,
    userPrompt,
    estimatedInputTokens,
    tokenBudget,
    fifoTurnsIncluded: fifoLines.length,
    chunksIncluded: kbLines.length,
    depthGateAllowed: depthGate.allowed,
  };
}
