import { nanoid } from 'nanoid';
import type {
  ClassroomCitation,
  ClassroomLessonPlan,
  ClassroomSampledChunk,
  ClassroomSlideCard,
  SlideMisconceptionCard,
} from './classroom.types';

export const CLASSROOM_MAX_CONTEXT_CHARS = 9600; // ~2,400 tokens

interface RawMisconceptionJson {
  statement?: unknown;
  correctionHint?: unknown;
  triggerKeywords?: unknown;
}

interface RawSlideJson {
  title?: unknown;
  summary?: unknown;
  keyPoints?: unknown;
  teacherIntro?: unknown;
  checkQuestion?: unknown;
  difficulty?: unknown;
  chunkIndices?: unknown;
  misconception?: unknown;
}

interface RawLessonJson {
  title?: unknown;
  overview?: unknown;
  slides?: unknown;
}

export function clampLessonText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1).trimEnd() + '…';
}

function firstSentences(text: string, count: number): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const parts = normalized.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [normalized];
  return parts
    .map((s) => s.trim())
    .filter((s) => s.length >= 20)
    .slice(0, count);
}

function chunkToCitation(chunk: ClassroomSampledChunk, index: number): ClassroomCitation {
  return {
    index,
    documentId: chunk.documentId,
    documentTitle: chunk.documentTitle,
    chunkId: chunk.chunkId,
    headingPath: chunk.headingPath,
    pageNumber: chunk.pageNumber,
    excerpt: clampLessonText(chunk.content, 180),
  };
}

export function formatChunksWithinBudget(
  chunks: readonly ClassroomSampledChunk[],
  maxChars = CLASSROOM_MAX_CONTEXT_CHARS,
): string {
  const lines: string[] = [];
  let used = 0;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const header = `[Chunk ${i}] (${c.documentTitle} · ${c.headingPath} · p.${c.pageNumber})`;
    const remaining = maxChars - used - header.length - 8;
    if (remaining < 120) break;
    const body = clampLessonText(c.content, Math.min(900, remaining));
    const block = `${header}\n${body}`;
    lines.push(block);
    used += block.length + 2;
  }
  return lines.join('\n\n');
}

export function extractKeywords(text: string, maxCount = 5): string[] {
  const stop = new Set([
    'that', 'this', 'with', 'from', 'your', 'have', 'more', 'will', 'about', 'what', 'when',
    'where', 'which', 'their', 'there', 'into', 'than', 'then', 'only', 'also', 'very', 'just',
    'should', 'would', 'could', 'these', 'those', 'being', 'been', 'they', 'them', 'does',
    'because', 'while', 'over', 'such', 'like', 'some', 'most', 'many', 'much', 'used', 'using',
  ]);
  const counts = new Map<string, number>();
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/);
  for (const w of words) {
    if (w.length < 4 || stop.has(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxCount)
    .map(([w]) => w);
}

export function buildHeuristicMisconception(
  title: string,
  summary: string,
  keyPoints: readonly string[],
  sourceChunkId: string | null,
): SlideMisconceptionCard {
  const anchor = keyPoints[0] || summary || title;
  const cleanAnchor = clampLessonText(anchor, 120);
  const keywords = extractKeywords(`${title} ${summary} ${keyPoints.join(' ')}`, 5);
  return {
    id: `misc-${nanoid(8)}`,
    statement: `Wait — I thought "${title}" works in the opposite way, or that we can skip the key condition in "${cleanAnchor}". Is that right?`,
    correctionHint: clampLessonText(
      `Check the KB evidence for "${title}": ${cleanAnchor}`,
      180,
    ),
    triggerKeywords: keywords,
    sourceChunkId,
  };
}

function parseRawMisconception(
  raw: unknown,
  title: string,
  summary: string,
  keyPoints: readonly string[],
  sourceChunkId: string | null,
): SlideMisconceptionCard {
  if (raw && typeof raw === 'object') {
    const obj = raw as RawMisconceptionJson;
    const statement =
      typeof obj.statement === 'string' && obj.statement.trim()
        ? clampLessonText(obj.statement, 220)
        : '';
    const correctionHint =
      typeof obj.correctionHint === 'string' && obj.correctionHint.trim()
        ? clampLessonText(obj.correctionHint, 200)
        : '';
    const triggerKeywords = Array.isArray(obj.triggerKeywords)
      ? obj.triggerKeywords
          .filter((k): k is string => typeof k === 'string' && k.trim().length >= 3)
          .map((k) => k.trim().toLowerCase())
          .slice(0, 6)
      : extractKeywords(`${title} ${correctionHint || summary}`, 5);

    if (statement) {
      return {
        id: `misc-${nanoid(8)}`,
        statement,
        correctionHint: correctionHint || clampLessonText(summary || title, 180),
        triggerKeywords:
          triggerKeywords.length > 0 ? triggerKeywords : extractKeywords(`${title} ${summary}`, 5),
        sourceChunkId,
      };
    }
  }
  return buildHeuristicMisconception(title, summary, keyPoints, sourceChunkId);
}

/**
 * Lazy backfill for Phase 1 sessions whose slides lack a misconception card.
 */
export function ensureSlideMisconception(slide: ClassroomSlideCard): SlideMisconceptionCard {
  if (slide.misconception && slide.misconception.statement.trim()) {
    return slide.misconception;
  }
  return buildHeuristicMisconception(
    slide.title,
    slide.summary,
    slide.keyPoints,
    slide.sourceChunkIds[0] ?? null,
  );
}

export function extractJsonObject(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    const candidate = fenced[1].trim();
    if (candidate.startsWith('{') && candidate.endsWith('}')) {
      return candidate;
    }
  }

  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return trimmed.slice(start, end + 1);
  }
  return null;
}

export function parseLessonJson(
  raw: string,
  chunks: readonly ClassroomSampledChunk[],
  fallbackTopic: string,
  modelId: string | null,
): ClassroomLessonPlan | null {
  const jsonText = extractJsonObject(raw);
  if (!jsonText) return null;

  let parsed: RawLessonJson;
  try {
    parsed = JSON.parse(jsonText) as RawLessonJson;
  } catch {
    return null;
  }

  if (!Array.isArray(parsed.slides) || parsed.slides.length === 0) {
    return null;
  }

  const slides: ClassroomSlideCard[] = [];
  const rawSlides = parsed.slides.slice(0, 6) as RawSlideJson[];

  for (let i = 0; i < rawSlides.length; i++) {
    const rs = rawSlides[i];
    if (!rs || typeof rs !== 'object') continue;
    const title =
      typeof rs.title === 'string' && rs.title.trim()
        ? clampLessonText(rs.title, 80)
        : `Concept ${i + 1}`;
    const summary =
      typeof rs.summary === 'string' && rs.summary.trim() ? clampLessonText(rs.summary, 320) : '';
    const keyPoints = Array.isArray(rs.keyPoints)
      ? rs.keyPoints
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p) => clampLessonText(p, 140))
          .slice(0, 4)
      : [];

    const chunkIndices = Array.isArray(rs.chunkIndices)
      ? rs.chunkIndices
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 0 && n < chunks.length)
      : [];

    const linkedChunks =
      chunkIndices.length > 0
        ? chunkIndices.slice(0, 3).map((idx) => chunks[idx])
        : [chunks[Math.min(i, chunks.length - 1)]].filter(Boolean);

    const citations = linkedChunks.map((c, idx) => chunkToCitation(c, idx + 1));
    const sourceChunkIds = linkedChunks.map((c) => c.chunkId);
    const difficultyNum = Number(rs.difficulty);
    const difficulty = Number.isFinite(difficultyNum)
      ? Math.max(0.1, Math.min(1, difficultyNum))
      : Number((0.3 + i * 0.12).toFixed(2));

    const resolvedSummary =
      summary || (linkedChunks[0] ? clampLessonText(linkedChunks[0].content, 220) : '');
    const resolvedKeyPoints =
      keyPoints.length > 0 ? keyPoints : firstSentences(linkedChunks[0]?.content ?? '', 3);

    slides.push({
      conceptId: `concept-${nanoid(8)}`,
      orderIndex: i,
      title,
      summary: resolvedSummary,
      keyPoints: resolvedKeyPoints,
      teacherIntro:
        typeof rs.teacherIntro === 'string' && rs.teacherIntro.trim()
          ? clampLessonText(rs.teacherIntro, 360)
          : `Let's explore "${title}" based on your Knowledge Base.`,
      checkQuestion:
        typeof rs.checkQuestion === 'string' && rs.checkQuestion.trim()
          ? clampLessonText(rs.checkQuestion, 200)
          : `In your own words, what is the main takeaway of "${title}"?`,
      difficulty,
      sourceChunkIds,
      citations,
      misconception: parseRawMisconception(
        rs.misconception,
        title,
        resolvedSummary,
        resolvedKeyPoints,
        sourceChunkIds[0] ?? null,
      ),
    });
  }

  if (slides.length === 0) return null;

  return {
    generatedBy: 'slm',
    modelId,
    overview:
      typeof parsed.overview === 'string' && parsed.overview.trim()
        ? clampLessonText(parsed.overview, 360)
        : `A ${slides.length}-part guided lesson on ${fallbackTopic || slides[0].title}.`,
    slides,
    synthesizedAt: Date.now(),
  };
}

export function buildHeuristicLesson(
  chunks: readonly ClassroomSampledChunk[],
  topic: string,
): ClassroomLessonPlan {
  const safeChunks = chunks.length > 0 ? chunks : [];
  const targetSlideCount = Math.max(1, Math.min(6, Math.max(4, Math.ceil(safeChunks.length / 2))));
  const groupSize = Math.max(1, Math.ceil(safeChunks.length / targetSlideCount));
  const slides: ClassroomSlideCard[] = [];

  for (let start = 0; start < safeChunks.length && slides.length < 6; start += groupSize) {
    const group = safeChunks.slice(start, start + groupSize);
    const primary = group[0];
    const idx = slides.length;
    const rawHeading = primary.headingPath.split('>').pop()?.trim() || primary.headingPath.trim();
    const title =
      rawHeading && rawHeading.toLowerCase() !== 'section'
        ? clampLessonText(rawHeading, 72)
        : `${primary.documentTitle} · Part ${idx + 1}`;

    const sentences = group.flatMap((g) => firstSentences(g.content, 2));
    const summary = sentences[0]
      ? clampLessonText(sentences[0], 280)
      : clampLessonText(primary.content, 240);
    const keyPoints = sentences.slice(0, 3).map((s) => clampLessonText(s, 140));
    const citations = group.slice(0, 3).map((c, cIdx) => chunkToCitation(c, cIdx + 1));

    const resolvedKeyPoints = keyPoints.length > 0 ? keyPoints : [summary];
    const sourceChunkIds = group.map((g) => g.chunkId);
    slides.push({
      conceptId: `concept-${nanoid(8)}`,
      orderIndex: idx,
      title,
      summary,
      keyPoints: resolvedKeyPoints,
      teacherIntro: `Welcome to slide ${idx + 1}: "${title}". ${summary}`,
      checkQuestion: `How would you summarize "${title}" or apply it to a real example?`,
      difficulty: Number(Math.min(0.95, 0.25 + idx * 0.14).toFixed(2)),
      sourceChunkIds,
      citations,
      misconception: buildHeuristicMisconception(
        title,
        summary,
        resolvedKeyPoints,
        sourceChunkIds[0] ?? null,
      ),
    });
  }

  return {
    generatedBy: 'heuristic',
    modelId: null,
    overview: `Structured ${slides.length}-concept outline generated directly from your selected Knowledge Base documents${topic ? ` (focus: ${topic})` : ''}.`,
    slides,
    synthesizedAt: Date.now(),
  };
}
