import type {
  ClassroomDialogEntry,
  ClassroomLearnerProfile,
  ConceptGraphNodeRecord,
  LearnerMasteryRecord,
} from './classroom.types';

export interface ClassroomReflectionInput {
  readonly sessionId: string;
  readonly sessionTitle: string;
  readonly activeConcept: ConceptGraphNodeRecord | null;
  readonly dialogEntries: readonly ClassroomDialogEntry[];
  readonly mastery: readonly LearnerMasteryRecord[];
  readonly concepts: readonly ConceptGraphNodeRecord[];
  readonly resolvedMisconceptionIds: readonly string[];
  readonly existingProfile: ClassroomLearnerProfile;
}

export interface ClassroomReflectionOutput {
  readonly profile: ClassroomLearnerProfile;
  readonly conceptMisconceptions: readonly string[];
  readonly masteryEvent: 'strong_explanation' | 'struggled' | 'reflection_boost' | null;
  readonly mirroredToGlobalMem0: boolean;
}

const CONFUSION_REGEX =
  /\b(confused|don't get|dont get|not sure|unsure|wait what|don't understand|dont understand|lost|stuck|hard|why would|idk)\b/i;
const STRONG_REGEX =
  /\b(because|therefore|means that|in other words|for example|so basically|whereas|differs from|causes|results in|actually)\b/i;

export function dedupeReflectionStrings(items: readonly string[], limit = 6): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = raw.trim().replace(/\s+/g, ' ');
    if (!cleaned || cleaned.length < 3) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned.slice(0, 140));
    if (out.length >= limit) break;
  }
  return out;
}

export function extractClassroomProfileHeuristic(
  input: ClassroomReflectionInput,
): Omit<ClassroomReflectionOutput, 'mirroredToGlobalMem0'> {
  const learnerTurns = input.dialogEntries.filter((e) => e.speaker === 'learner');
  const recentLearner = learnerTurns.slice(-6);
  const strengths: string[] = [...input.existingProfile.strengths];
  const weaknesses: string[] = [...input.existingProfile.weaknesses];
  const misconceptions: string[] = [...input.existingProfile.misconceptions];

  const conceptLabelById = new Map(input.concepts.map((c) => [c.id, c.label]));
  let strongSignals = 0;
  let struggleSignals = 0;

  for (const turn of recentLearner) {
    const label = (turn.conceptId ? conceptLabelById.get(turn.conceptId) : null) ?? input.sessionTitle;
    if (CONFUSION_REGEX.test(turn.text)) {
      struggleSignals++;
      weaknesses.unshift(`Needs scaffolding on ${label}`);
    } else if (STRONG_REGEX.test(turn.text) && turn.text.split(/\s+/).length >= 6) {
      strongSignals++;
      strengths.unshift(`Explained reasoning for ${label}`);
    }
  }

  for (const m of input.mastery) {
    const label = conceptLabelById.get(m.conceptId) ?? 'Concept';
    if (m.mastery >= 0.65) {
      strengths.unshift(`Solid grasp of ${label}`);
    } else if (m.attempts >= 1 && m.mastery < 0.35) {
      weaknesses.unshift(`Review fundamentals of ${label}`);
    }
    for (const misc of m.misconceptions) {
      misconceptions.unshift(misc);
    }
  }

  const conceptMisconceptions = input.activeConcept
    ? input.mastery.find((m) => m.conceptId === input.activeConcept?.id)?.misconceptions ?? []
    : [];

  let masteryEvent: ClassroomReflectionOutput['masteryEvent'] = null;
  if (struggleSignals > strongSignals && struggleSignals > 0) {
    masteryEvent = 'struggled';
  } else if (strongSignals > 0) {
    masteryEvent = 'strong_explanation';
  } else if (learnerTurns.length > 0) {
    masteryEvent = 'reflection_boost';
  }

  return {
    profile: {
      strengths: dedupeReflectionStrings(strengths, 5),
      weaknesses: dedupeReflectionStrings(weaknesses, 5),
      misconceptions: dedupeReflectionStrings(misconceptions, 5),
      source: 'heuristic',
      lastAnalyzedAt: Date.now(),
      analyzedTurnCount: learnerTurns.length,
    },
    conceptMisconceptions: dedupeReflectionStrings(conceptMisconceptions, 4),
    masteryEvent,
  };
}

export function parseSlmReflectionJson(raw: string): {
  strengths: string[];
  weaknesses: string[];
  misconceptions: string[];
  event: ClassroomReflectionOutput['masteryEvent'];
} | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
    const toList = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    const ev = parsed['event'];
    const event: ClassroomReflectionOutput['masteryEvent'] =
      ev === 'strong_explanation' || ev === 'struggled' || ev === 'reflection_boost'
        ? ev
        : null;
    return {
      strengths: toList(parsed['strengths']),
      weaknesses: toList(parsed['weaknesses']),
      misconceptions: toList(parsed['misconceptions']),
      event,
    };
  } catch {
    return null;
  }
}
