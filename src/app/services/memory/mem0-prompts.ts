import type {
  ArchivalMemoryEntry,
  Mem0FactOperation,
  Mem0GraphTripletHit,
  Mem0LifecycleEvent,
  Mem0RelationOperation,
  MemoryScope,
} from './memory.types';

export interface Mem0ExtractedFact {
  readonly text: string;
  readonly scope: MemoryScope;
  readonly tags: readonly string[];
}

export interface Mem0ExtractedTriplet {
  readonly source: string;
  readonly sourceType: string;
  readonly relation: string;
  readonly target: string;
  readonly targetType: string;
  readonly scope: MemoryScope;
}

export interface Mem0ExtractionOutput {
  readonly facts: readonly Mem0ExtractedFact[];
  readonly triplets: readonly Mem0ExtractedTriplet[];
}

export interface Mem0ReconcileOutput {
  readonly factOps: readonly Mem0FactOperation[];
  readonly relationOps: readonly Mem0RelationOperation[];
}

export const MEM0_PASS1_TOOL_NAME = 'submit_mem0_extraction';
export const MEM0_PASS2_TOOL_NAME = 'submit_mem0_reconciliation';

export const MEM0_PASS1_RESPONSE_SCHEMA: Readonly<Record<string, unknown>> = {
  type: 'object',
  properties: {
    facts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          scope: { type: 'string', enum: ['user', 'persona', 'thread'] },
          tags: { type: 'array', items: { type: 'string' } },
        },
        required: ['text', 'scope'],
      },
    },
    triplets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          source: { type: 'string' },
          sourceType: { type: 'string' },
          relation: { type: 'string' },
          target: { type: 'string' },
          targetType: { type: 'string' },
          scope: { type: 'string', enum: ['user', 'persona', 'thread'] },
        },
        required: ['source', 'relation', 'target', 'scope'],
      },
    },
  },
  required: ['facts', 'triplets'],
};

export const MEM0_PASS2_RESPONSE_SCHEMA: Readonly<Record<string, unknown>> = {
  type: 'object',
  properties: {
    factOps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['ADD', 'UPDATE', 'DELETE', 'NOOP'] },
          targetId: { type: ['string', 'null'] },
          text: { type: 'string' },
          scope: { type: 'string', enum: ['user', 'persona', 'thread'] },
          tags: { type: 'array', items: { type: 'string' } },
          reason: { type: 'string' },
        },
        required: ['op', 'text', 'scope'],
      },
    },
    relationOps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['ADD', 'UPDATE', 'DELETE', 'NOOP'] },
          targetRelationId: { type: ['string', 'null'] },
          source: { type: 'string' },
          sourceType: { type: 'string' },
          relation: { type: 'string' },
          target: { type: 'string' },
          targetType: { type: 'string' },
          scope: { type: 'string', enum: ['user', 'persona', 'thread'] },
          reason: { type: 'string' },
        },
        required: ['op', 'source', 'relation', 'target', 'scope'],
      },
    },
  },
  required: ['factOps', 'relationOps'],
};

export function buildMem0Pass1SystemPrompt(useNativeTools = false): string {
  const outputInstruction = useNativeTools
    ? `Call the "${MEM0_PASS1_TOOL_NAME}" tool with the extracted facts and triplets (pass empty arrays if nothing durable is found). If tool calling is unavailable, respond ONLY with valid JSON matching {"facts":[...],"triplets":[...]}.`
    : 'Respond ONLY with valid JSON matching {"facts":[{"text":"...","scope":"user|persona|thread","tags":["..."]}],"triplets":[{"source":"...","sourceType":"person|place|project|tool|preference|concept","relation":"VERB","target":"...","targetType":"...","scope":"user|persona|thread"}]}.\nIf nothing durable is found, return {"facts":[],"triplets":[]}.';
  return [
    'You are a precise long-term memory extractor.',
    'From the conversation snippet, extract ONLY durable, atomic facts and entity-relation triplets.',
    'Ignore greetings, small talk, filler, and temporary phrasing.',
    'Assign scope:',
    '- "user": facts about the user (preferences, location, job, skills, projects, goals).',
    '- "persona": instructions or traits specifically for the assistant.',
    '- "thread": facts relevant only to the current task or session.',
    'Use concise canonical relation verbs in UPPER_SNAKE_CASE (e.g., LIVES_IN, WORKS_AT, PREFERS, USES, OWNS, BUILDING).',
    outputInstruction,
  ].join('\n');
}

export function buildMem0Pass1UserPrompt(
  messages: readonly { readonly role: string; readonly content: string }[],
  rollingSummary?: string,
): string {
  const lines = messages.map((m) => `${m.role.toUpperCase()}: ${m.content.trim()}`);
  const parts: string[] = [];
  if (rollingSummary?.trim()) {
    parts.push(`Context summary:\n${rollingSummary.trim().slice(0, 800)}`);
  }
  parts.push(`Conversation:\n${lines.join('\n')}`);
  return parts.join('\n\n');
}

export function buildMem0Pass2SystemPrompt(useNativeTools = false): string {
  const outputInstruction = useNativeTools
    ? `Call the "${MEM0_PASS2_TOOL_NAME}" tool with the reconciled factOps and relationOps. If tool calling is unavailable, respond ONLY with valid JSON matching {"factOps":[...],"relationOps":[...]}.`
    : 'Respond ONLY with valid JSON matching {"factOps":[{"op":"ADD|UPDATE|DELETE|NOOP","targetId":null|"id","text":"...","scope":"user|persona|thread","tags":[],"reason":"..."}],"relationOps":[{"op":"ADD|UPDATE|DELETE|NOOP","targetRelationId":null|"id","source":"...","sourceType":"...","relation":"VERB","target":"...","targetType":"...","scope":"user|persona|thread","reason":"..."}]}.';
  return [
    'You are a memory reconciliation engine.',
    'Compare NEW extracted facts and triplets against EXISTING active facts and relations.',
    'For each item, choose one operation:',
    '- ADD: genuinely new information not already stored.',
    '- UPDATE: contradicts or refines an existing entry (set targetId or targetRelationId to the old ID).',
    '- DELETE: explicitly invalidated or retracted by the user (set targetId or targetRelationId).',
    '- NOOP: already captured identically or redundantly.',
    outputInstruction,
  ].join('\n');
}

export function buildMem0Pass2UserPrompt(params: {
  readonly extracted: Mem0ExtractionOutput;
  readonly existingFacts: readonly ArchivalMemoryEntry[];
  readonly existingRelations: readonly Mem0GraphTripletHit[];
}): string {
  const factsText =
    params.existingFacts.length > 0
      ? params.existingFacts
          .map((f) => `- [${f.id}] (${f.scope ?? 'user'}) ${f.content}`)
          .join('\n')
      : '(none)';
  const relsText =
    params.existingRelations.length > 0
      ? params.existingRelations
          .map(
            (r) =>
              `- [${r.relationId}] (${r.scope}) ${r.sourceName} -[${r.relation}]-> ${r.targetName}`,
          )
          .join('\n')
      : '(none)';
  return [
    `EXISTING ACTIVE FACTS:\n${factsText}`,
    `EXISTING ACTIVE RELATIONS:\n${relsText}`,
    `NEW CANDIDATE EXTRACTION:\n${JSON.stringify(params.extracted)}`,
  ].join('\n\n');
}

/**
 * Resiliently extracts and parses a JSON object from small on-device LLM outputs.
 * Handles markdown fences, leading/trailing chatter, and trailing commas.
 */
export function safeParseJsonObject(raw: string): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'string') return null;

  let text = raw.trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;

  const candidate = text.slice(firstBrace, lastBrace + 1);
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    // Repair common small-LLM syntax glitches: trailing commas before } or ]
    const repaired = candidate.replace(/,\s*([}\]])/g, '$1');
    try {
      const parsed = JSON.parse(repaired);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
}

function normalizeScope(value: unknown): MemoryScope {
  if (value === 'persona' || value === 'thread' || value === 'user') return value;
  return 'user';
}

function normalizeLifecycleOp(value: unknown): Mem0LifecycleEvent {
  if (typeof value !== 'string') return 'NOOP';
  const upper = value.trim().toUpperCase();
  if (upper === 'ADD' || upper === 'UPDATE' || upper === 'DELETE' || upper === 'NOOP') {
    return upper;
  }
  return 'NOOP';
}

export function normalizeMem0Pass1Object(
  obj: Readonly<Record<string, unknown>> | null,
): Mem0ExtractionOutput {
  if (!obj) return { facts: [], triplets: [] };

  const facts: Mem0ExtractedFact[] = [];
  if (Array.isArray(obj['facts'])) {
    for (const item of obj['facts']) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const text = typeof rec['text'] === 'string' ? rec['text'].trim() : '';
      if (!text) continue;
      const tags = Array.isArray(rec['tags'])
        ? rec['tags'].filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        : [];
      facts.push({
        text: text.slice(0, 500),
        scope: normalizeScope(rec['scope']),
        tags: tags.slice(0, 6),
      });
    }
  }

  const triplets: Mem0ExtractedTriplet[] = [];
  if (Array.isArray(obj['triplets'])) {
    for (const item of obj['triplets']) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const source = typeof rec['source'] === 'string' ? rec['source'].trim() : '';
      const relation = typeof rec['relation'] === 'string' ? rec['relation'].trim() : '';
      const target = typeof rec['target'] === 'string' ? rec['target'].trim() : '';
      if (!source || !relation || !target) continue;
      triplets.push({
        source: source.slice(0, 120),
        sourceType:
          typeof rec['sourceType'] === 'string' && rec['sourceType'].trim()
            ? rec['sourceType'].trim().toLowerCase()
            : 'concept',
        relation: relation.toUpperCase().replace(/\s+/g, '_').slice(0, 64),
        target: target.slice(0, 120),
        targetType:
          typeof rec['targetType'] === 'string' && rec['targetType'].trim()
            ? rec['targetType'].trim().toLowerCase()
            : 'concept',
        scope: normalizeScope(rec['scope']),
      });
    }
  }

  return { facts, triplets };
}

export function parseMem0Pass1Output(raw: string): Mem0ExtractionOutput {
  return normalizeMem0Pass1Object(safeParseJsonObject(raw));
}

export function normalizeMem0Pass2Object(
  obj: Readonly<Record<string, unknown>> | null,
  fallbackExtracted?: Mem0ExtractionOutput,
): Mem0ReconcileOutput {
  if (!obj) {
    // Fail safely to NOOP on unparseable Pass 2 output so we never corrupt existing memory.
    if (fallbackExtracted && fallbackExtracted.facts.length > 0) {
      return { factOps: [], relationOps: [] };
    }
    return { factOps: [], relationOps: [] };
  }

  const factOps: Mem0FactOperation[] = [];
  if (Array.isArray(obj['factOps'])) {
    for (const item of obj['factOps']) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const op = normalizeLifecycleOp(rec['op']);
      if (op === 'NOOP') continue;
      const text = typeof rec['text'] === 'string' ? rec['text'].trim() : '';
      const targetId = typeof rec['targetId'] === 'string' && rec['targetId'].trim()
        ? rec['targetId'].trim()
        : null;
      if ((op === 'UPDATE' || op === 'DELETE') && !targetId) continue;
      if ((op === 'ADD' || op === 'UPDATE') && !text) continue;
      factOps.push({
        op,
        targetId,
        text: text.slice(0, 500),
        scope: normalizeScope(rec['scope']),
        tags: Array.isArray(rec['tags'])
          ? rec['tags'].filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 6)
          : [],
        reason: typeof rec['reason'] === 'string' ? rec['reason'].trim().slice(0, 200) : undefined,
      });
    }
  }

  const relationOps: Mem0RelationOperation[] = [];
  if (Array.isArray(obj['relationOps'])) {
    for (const item of obj['relationOps']) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const op = normalizeLifecycleOp(rec['op']);
      if (op === 'NOOP') continue;
      const source = typeof rec['source'] === 'string' ? rec['source'].trim() : '';
      const relation = typeof rec['relation'] === 'string' ? rec['relation'].trim() : '';
      const target = typeof rec['target'] === 'string' ? rec['target'].trim() : '';
      const targetRelationId =
        typeof rec['targetRelationId'] === 'string' && rec['targetRelationId'].trim()
          ? rec['targetRelationId'].trim()
          : null;
      if ((op === 'UPDATE' || op === 'DELETE') && !targetRelationId) continue;
      if ((op === 'ADD' || op === 'UPDATE') && (!source || !relation || !target)) continue;
      relationOps.push({
        op,
        targetRelationId,
        source: source.slice(0, 120),
        sourceType: typeof rec['sourceType'] === 'string' ? rec['sourceType'].trim().toLowerCase() : 'concept',
        relation: relation.toUpperCase().replace(/\s+/g, '_').slice(0, 64),
        target: target.slice(0, 120),
        targetType: typeof rec['targetType'] === 'string' ? rec['targetType'].trim().toLowerCase() : 'concept',
        scope: normalizeScope(rec['scope']),
        reason: typeof rec['reason'] === 'string' ? rec['reason'].trim().slice(0, 200) : undefined,
      });
    }
  }

  return { factOps, relationOps };
}

export function parseMem0Pass2Output(
  raw: string,
  fallbackExtracted?: Mem0ExtractionOutput,
): Mem0ReconcileOutput {
  return normalizeMem0Pass2Object(safeParseJsonObject(raw), fallbackExtracted);
}
