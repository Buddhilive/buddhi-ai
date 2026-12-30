import { tokenizeForAmem } from './classroom-amem.utils';
import type {
  ClassroomLearnerProfile,
  ClassroomQuizAnswerRecord,
  ClassroomQuizQuestion,
  ClassroomSlideCard,
  ConceptGraphNodeRecord,
  EffectiveMasterySnapshot,
} from './classroom.types';

export interface TargetQuizConcept {
  readonly conceptId: string;
  readonly label: string;
  readonly summary: string;
  readonly slide: ClassroomSlideCard | null;
  readonly mastery: number;
  readonly targetReason: string;
}

export function selectWeakQuizTargets(
  concepts: readonly ConceptGraphNodeRecord[],
  slides: readonly ClassroomSlideCard[],
  snapshots: readonly EffectiveMasterySnapshot[],
  profile: ClassroomLearnerProfile,
  maxQuestions = 4,
): TargetQuizConcept[] {
  const slideMap = new Map(slides.map((s) => [s.conceptId, s]));
  const snapMap = new Map(snapshots.map((s) => [s.conceptId, s]));
  const weaknessBlob = [...profile.weaknesses, ...profile.misconceptions].join(' ').toLowerCase();

  const ranked = concepts.map((c) => {
    const snap = snapMap.get(c.id);
    const mastery = snap?.effectiveMastery ?? 0;
    const hasMisconception = (snap?.misconceptions.length ?? 0) > 0;
    const matchesWeakness =
      weaknessBlob.length > 0 &&
      [...tokenizeForAmem(c.label)].some((tok) => weaknessBlob.includes(tok));

    // Lower mastery + active misconceptions + D_w match => higher priority
    const priority = (1 - mastery) + (hasMisconception ? 0.45 : 0) + (matchesWeakness ? 0.35 : 0);

    const targetReason = hasMisconception
      ? 'Active misconception detected'
      : matchesWeakness
        ? 'Flagged in D_w weaknesses'
        : mastery < 0.45
          ? `Low mastery (${Math.round(mastery * 100)}%)`
          : `Mastery check (${Math.round(mastery * 100)}%)`;

    return {
      conceptId: c.id,
      label: c.label,
      summary: c.summary || slideMap.get(c.id)?.summary || c.label,
      slide: slideMap.get(c.id) ?? null,
      mastery,
      targetReason,
      priority,
    };
  });

  const sorted = ranked.sort((a, b) => b.priority - a.priority);
  const count = Math.max(3, Math.min(5, Math.min(maxQuestions, sorted.length)));
  return sorted.slice(0, count).map(({ priority: _p, ...rest }) => rest);
}

export function buildHeuristicQuizQuestions(
  targets: readonly TargetQuizConcept[],
  concepts: readonly ConceptGraphNodeRecord[],
): ClassroomQuizQuestion[] {
  const allLabels = concepts.map((c) => c.label);

  return targets.map((t, idx) => {
    const isMcq = idx % 2 === 0;
    const keyTerms = [...tokenizeForAmem(`${t.label} ${t.summary}`)].slice(0, 5);
    const expectedAnswer = t.slide?.misconception?.correctionHint
      ? t.slide.misconception.correctionHint
      : t.summary;

    if (isMcq) {
      const correctText = truncateOneLine(t.summary || `Core principle of ${t.label}`, 120);
      const distractors: string[] = [];

      if (t.slide?.misconception?.statement) {
        distractors.push(truncateOneLine(t.slide.misconception.statement, 120));
      }

      const otherLabels = allLabels.filter((l) => l !== t.label);
      if (otherLabels[0]) {
        distractors.push(`It only applies to ${otherLabels[0]} and has no role in ${t.label}.`);
      }
      if (otherLabels[1]) {
        distractors.push(`It replaces ${otherLabels[1]} by removing all underlying constraints.`);
      }
      while (distractors.length < 3) {
        distractors.push(
          distractors.length === 1
            ? `It is strictly optional and produces no change in outcomes.`
            : `It operates entirely independently without relying on evidence or context.`,
        );
      }

      const options = [correctText, ...distractors.slice(0, 3)];
      // Deterministic rotation so the correct answer isn't always index 0
      const rotate = idx % 4;
      const rotated = [...options.slice(rotate), ...options.slice(0, rotate)];
      const correctOptionIndex = rotated.indexOf(correctText);

      return {
        id: `q_${t.conceptId}_${idx + 1}`,
        conceptId: t.conceptId,
        conceptLabel: t.label,
        type: 'mcq',
        prompt: `Which statement best describes "${t.label}"?`,
        options: rotated,
        correctOptionIndex,
        expectedAnswer: correctText,
        keyTerms,
        targetReason: t.targetReason,
      };
    }

    return {
      id: `q_${t.conceptId}_${idx + 1}`,
      conceptId: t.conceptId,
      conceptLabel: t.label,
      type: 'short_answer',
      prompt:
        t.slide?.checkQuestion ||
        `In your own words, explain the core idea of "${t.label}" and why it matters.`,
      expectedAnswer,
      keyTerms,
      targetReason: t.targetReason,
    };
  });
}

export function gradeMcqAnswer(
  question: ClassroomQuizQuestion,
  selectedOptionIndex: number,
  now = Date.now(),
): ClassroomQuizAnswerRecord {
  const isCorrect = selectedOptionIndex === question.correctOptionIndex;
  const selectedText = question.options?.[selectedOptionIndex] ?? '';
  return {
    questionId: question.id,
    conceptId: question.conceptId,
    userAnswer: selectedText,
    selectedOptionIndex,
    isCorrect,
    score: isCorrect ? 1 : 0,
    feedback: isCorrect
      ? `Correct! You nailed the core idea of ${question.conceptLabel}.`
      : `Not quite. Review: ${question.expectedAnswer}`,
    gradedBy: 'deterministic',
    answeredAt: now,
  };
}

export function gradeShortAnswerHeuristic(
  question: ClassroomQuizQuestion,
  userAnswer: string,
  now = Date.now(),
): ClassroomQuizAnswerRecord {
  const cleaned = userAnswer.trim();
  if (!cleaned) {
    return {
      questionId: question.id,
      conceptId: question.conceptId,
      userAnswer: '',
      selectedOptionIndex: null,
      isCorrect: false,
      score: 0,
      feedback: `No answer entered. Key idea: ${question.expectedAnswer}`,
      gradedBy: 'heuristic',
      answeredAt: now,
    };
  }

  const lower = cleaned.toLowerCase();
  const terms =
    question.keyTerms.length > 0
      ? question.keyTerms
      : [...tokenizeForAmem(question.expectedAnswer)].slice(0, 5);
  const matched = terms.filter((t) => lower.includes(t.toLowerCase()));
  const ratio = terms.length > 0 ? matched.length / terms.length : cleaned.length >= 20 ? 0.7 : 0.3;
  const score = Math.round(Math.min(1, ratio * 1.25) * 100) / 100;
  const isCorrect = score >= 0.55;

  return {
    questionId: question.id,
    conceptId: question.conceptId,
    userAnswer: cleaned,
    selectedOptionIndex: null,
    isCorrect,
    score,
    feedback: isCorrect
      ? `Good explanation (${matched.length}/${terms.length} key concepts covered). Reference: ${question.expectedAnswer}`
      : `Partially there (${matched.length}/${terms.length} key concepts). Key idea: ${question.expectedAnswer}`,
    gradedBy: 'heuristic',
    answeredAt: now,
  };
}

export function parseSlmQuizJson(
  raw: string,
  targets: readonly TargetQuizConcept[],
): ClassroomQuizQuestion[] | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as { questions?: unknown[] };
    if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) return null;

    const results: ClassroomQuizQuestion[] = [];
    for (let i = 0; i < parsed.questions.length && results.length < 5; i++) {
      const q = parsed.questions[i] as Record<string, unknown>;
      const target = targets[i % targets.length];
      if (!target || typeof q['prompt'] !== 'string' || !q['prompt'].trim()) continue;

      const type = q['type'] === 'mcq' ? 'mcq' : 'short_answer';
      if (type === 'mcq' && Array.isArray(q['options']) && q['options'].length >= 3) {
        const options = q['options'].slice(0, 4).map((o) => String(o).trim()).filter(Boolean);
        const correctIdx =
          typeof q['correctOptionIndex'] === 'number' &&
          q['correctOptionIndex'] >= 0 &&
          q['correctOptionIndex'] < options.length
            ? q['correctOptionIndex']
            : 0;
        results.push({
          id: `q_slm_${target.conceptId}_${i + 1}`,
          conceptId: target.conceptId,
          conceptLabel: target.label,
          type: 'mcq',
          prompt: q['prompt'].trim(),
          options,
          correctOptionIndex: correctIdx,
          expectedAnswer: options[correctIdx] ?? target.summary,
          keyTerms: [...tokenizeForAmem(target.summary)].slice(0, 5),
          targetReason: target.targetReason,
        });
      } else {
        const expected =
          typeof q['expectedAnswer'] === 'string' && q['expectedAnswer'].trim()
            ? q['expectedAnswer'].trim()
            : target.summary;
        results.push({
          id: `q_slm_${target.conceptId}_${i + 1}`,
          conceptId: target.conceptId,
          conceptLabel: target.label,
          type: 'short_answer',
          prompt: q['prompt'].trim(),
          expectedAnswer: expected,
          keyTerms: [...tokenizeForAmem(expected)].slice(0, 5),
          targetReason: target.targetReason,
        });
      }
    }

    return results.length >= 2 ? results : null;
  } catch {
    return null;
  }
}

export function parseSlmGradingJson(
  raw: string,
): { readonly score: number; readonly isCorrect: boolean; readonly feedback: string } | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as Record<string, unknown>;
    const score = typeof parsed['score'] === 'number' ? Math.max(0, Math.min(1, parsed['score'])) : null;
    if (score === null) return null;
    const isCorrect =
      typeof parsed['isCorrect'] === 'boolean' ? parsed['isCorrect'] : score >= 0.6;
    const feedback =
      typeof parsed['feedback'] === 'string' && parsed['feedback'].trim()
        ? parsed['feedback'].trim()
        : isCorrect
          ? 'Solid answer!'
          : 'Needs a bit more precision.';
    return { score, isCorrect, feedback };
  } catch {
    return null;
  }
}

function truncateOneLine(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}
