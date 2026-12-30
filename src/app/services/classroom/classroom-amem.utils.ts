import type {
  ClassroomCrossSessionLink,
  ClassroomSessionRecord,
  ConceptGraphNodeRecord,
  TraceForestNodeRecord,
} from './classroom.types';

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'about',
  'what', 'when', 'where', 'which', 'how', 'why', 'are', 'was', 'were', 'have',
  'has', 'had', 'not', 'but', 'can', 'will', 'would', 'could', 'should', 'also',
  'more', 'most', 'some', 'such', 'than', 'then', 'them', 'they', 'their', 'there',
  'been', 'being', 'does', 'doing', 'done', 'using', 'used', 'based', 'over', 'under',
  'between', 'after', 'before', 'each', 'other', 'only', 'very', 'just', 'like',
]);

export interface AmemCandidateTarget {
  readonly sessionId: string;
  readonly sessionTitle: string;
  readonly conceptId: string | null;
  readonly label: string;
  readonly text: string;
  readonly isWeakness?: boolean;
  readonly vectorScore?: number | null;
}

export function tokenizeForAmem(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  return new Set(tokens);
}

export function computeLexicalOverlap(a: string, b: string): number {
  const setA = tokenizeForAmem(a);
  const setB = tokenizeForAmem(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let overlap = 0;
  for (const tok of setA) {
    if (setB.has(tok)) overlap += 1;
  }
  const union = setA.size + setB.size - overlap;
  if (union === 0) return 0;
  return Math.min(1, overlap / union);
}

export function computeAmemCrossLinks(
  activeConcept: Pick<ConceptGraphNodeRecord, 'id' | 'label' | 'summary'>,
  candidates: readonly AmemCandidateTarget[],
  options?: { readonly minScore?: number; readonly maxLinks?: number; readonly now?: number },
): ClassroomCrossSessionLink[] {
  const minScore = options?.minScore ?? 0.14;
  const maxLinks = options?.maxLinks ?? 3;
  const now = options?.now ?? Date.now();
  const sourceText = `${activeConcept.label} ${activeConcept.summary}`;

  const scored: ClassroomCrossSessionLink[] = [];
  const seenKey = new Set<string>();

  for (const cand of candidates) {
    const lexical = computeLexicalOverlap(sourceText, `${cand.label} ${cand.text}`);
    const hasVec = typeof cand.vectorScore === 'number' && Number.isFinite(cand.vectorScore);
    const vec = hasVec ? Math.max(0, Math.min(1, cand.vectorScore!)) : 0;

    const score = hasVec ? 0.65 * vec + 0.35 * lexical : lexical;
    if (score < minScore) continue;

    const key = `${cand.sessionId}::${cand.conceptId ?? cand.label.toLowerCase()}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);

    const relation: ClassroomCrossSessionLink['relation'] = cand.isWeakness
      ? 'revisits_weakness'
      : score >= 0.45
        ? 'builds_on'
        : 'related_to';

    const snippet = cand.text.replace(/\s+/g, ' ').trim().slice(0, 140);

    scored.push({
      id: `amem_${activeConcept.id}_${cand.sessionId}_${cand.conceptId ?? 'sum'}`,
      sourceConceptId: activeConcept.id,
      sourceConceptLabel: activeConcept.label,
      targetSessionId: cand.sessionId,
      targetSessionTitle: cand.sessionTitle,
      targetConceptId: cand.conceptId,
      targetLabel: cand.label,
      snippet,
      relation,
      score: Math.round(score * 1000) / 1000,
      source: hasVec ? (lexical > 0 ? 'hybrid' : 'vector') : 'lexical',
      createdAt: now,
    });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxLinks);
}

export function extractAmemCandidatesFromBundles(
  otherSessions: readonly {
    readonly session: ClassroomSessionRecord;
    readonly concepts: readonly ConceptGraphNodeRecord[];
    readonly traces: readonly TraceForestNodeRecord[];
  }[],
): AmemCandidateTarget[] {
  const candidates: AmemCandidateTarget[] = [];

  for (const bundle of otherSessions) {
    const profileRaw = bundle.session.metadata['learnerProfile'] as
      | { readonly weaknesses?: readonly string[] }
      | undefined;
    const weaknesses = Array.isArray(profileRaw?.weaknesses)
      ? profileRaw.weaknesses.filter((x): x is string => typeof x === 'string')
      : [];
    const weaknessText = weaknesses.join(' ').toLowerCase();

    for (const c of bundle.concepts) {
      const isWeakness =
        weaknessText.length > 0 &&
        computeLexicalOverlap(c.label, weaknessText) >= 0.15;
      candidates.push({
        sessionId: bundle.session.id,
        sessionTitle: bundle.session.title,
        conceptId: c.id,
        label: c.label,
        text: c.summary || c.label,
        isWeakness,
      });
    }

    // L1/L2 Trace Forest summaries as additional cross-session anchors
    for (const t of bundle.traces) {
      if (t.level !== 1 && t.level !== 2) continue;
      if (!t.content.trim()) continue;
      candidates.push({
        sessionId: bundle.session.id,
        sessionTitle: bundle.session.title,
        conceptId: t.conceptId,
        label: t.level === 1 ? `Session Summary: ${bundle.session.title}` : `Stage Note`,
        text: t.content,
        isWeakness: false,
      });
    }
  }

  return candidates;
}

export function formatAmemRecallHints(
  links: readonly ClassroomCrossSessionLink[],
  limit = 2,
): string {
  const top = links.slice(0, limit);
  if (top.length === 0) return '';
  return top
    .map((l) => {
      const tag =
        l.relation === 'revisits_weakness'
          ? 'prior struggle'
          : l.relation === 'builds_on'
            ? 'builds on'
            : 'related to';
      return `- (${tag}) "${l.targetLabel}" from session "${l.targetSessionTitle}": ${l.snippet}`;
    })
    .join('\n');
}
