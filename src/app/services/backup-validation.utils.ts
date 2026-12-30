import type { ChatMessage, ChatTrace } from '../features/chat/chat.models';
import { normalizeLoadedTraces } from '../features/chat/chat-trace.utils';
import {
  DEFAULT_AGENT_PERSONA,
  DEFAULT_ENGINE_OVERRIDES,
  DEFAULT_HUMANIZER_CONFIG,
  type AgentPersona,
  type BuiltInAiSamplingMode,
  type EngineOverridesConfig,
  type HumanizerConfig,
  type HumanizerLevel,
} from './ai-persona/persona.types';
import {
  BACKUP_SCHEMA_VERSION,
  KB_EMBEDDING_DIMENSIONS,
  MAX_BACKUP_FILE_BYTES,
  type BuddhiBackupV1,
  type ChatBackupRecord,
  type KbChunkBackupRecord,
  type KnowledgeBaseBackup,
  type ParsedBackupPreview,
  type SettingsBackup,
  type ThemeBackupPreferences,
} from './backup.types';
import type {
  KnowledgeDocument,
  KnowledgeDocumentStatus,
  ParentSectionInput,
} from './rag/knowledge-base.types';
import type { ColorMode } from './theme.service';
import type {
  UsageEventRecord,
  UsageEventStatus,
  UsageOperationKind,
} from './usage-analytics.types';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SECRET_SETTING_KEYS = new Set(['hf_token', 'hfToken', 'HF_TOKEN']);
const ALLOWED_TOP_LEVEL_KEYS = new Set([
  'version',
  'exportedAt',
  'chats',
  'knowledgeBase',
  'memory',
  'lab',
  'classroom',
  'settings',
  'usage',
]);

const HUMANIZER_LEVELS = new Set<HumanizerLevel>([
  'off',
  'natural',
  'conversational',
  'direct',
]);
const SAMPLING_MODES = new Set<BuiltInAiSamplingMode>(['default', 'most-predictable']);
const COLOR_MODES = new Set<ColorMode>(['light', 'dark', 'system']);
const KB_STATUSES = new Set<KnowledgeDocumentStatus>(['indexing', 'ready', 'failed']);
const USAGE_OPERATIONS = new Set<UsageOperationKind>(['turn', 'compaction']);
const USAGE_STATUSES = new Set<UsageEventStatus>(['success', 'error', 'aborted']);

export class BackupValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupValidationError';
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively clones parsed JSON values while stripping prototype-pollution keys.
 */
export function stripForbiddenKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeys(item));
  }
  if (typeof value === 'object' && value !== null) {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(key)) {
        continue;
      }
      clean[key] = stripForbiddenKeys(val);
    }
    return clean;
  }
  return value;
}

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  if (!trimmed || trimmed.startsWith('blob:')) {
    return false;
  }
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('#')
  ) {
    return true;
  }
  if (trimmed.startsWith('data:')) {
    return !trimmed.startsWith('data:text/html');
  }
  return !trimmed.includes(':');
}

function sanitizeChatMessage(raw: unknown, index: number): ChatMessage {
  if (!isPlainRecord(raw)) {
    throw new BackupValidationError(`Chat message at index ${index} must be an object.`);
  }
  if (typeof raw['id'] !== 'string' || raw['id'].length === 0) {
    throw new BackupValidationError(`Chat message at index ${index} has an invalid id.`);
  }
  if (raw['role'] !== 'user' && raw['role'] !== 'assistant') {
    throw new BackupValidationError(`Chat message at index ${index} has an invalid role.`);
  }

  const sanitized: Record<string, unknown> = { ...raw, isPending: false };

  if (Array.isArray(raw['attachments'])) {
    sanitized['attachments'] = raw['attachments']
      .filter((att): att is Record<string, unknown> => isPlainRecord(att))
      .map((att) => {
        const url = typeof att['url'] === 'string' && isSafeUrl(att['url']) ? att['url'] : '';
        return { ...att, url };
      });
  }

  if (Array.isArray(raw['branches'])) {
    sanitized['branches'] = raw['branches']
      .filter((branch): branch is Record<string, unknown> => isPlainRecord(branch))
      .map((branch) => {
        const nextBranch: Record<string, unknown> = {
          ...branch,
          isStreaming: false,
          isReasoningStreaming: false,
        };
        if (Array.isArray(branch['sources'])) {
          nextBranch['sources'] = branch['sources']
            .filter((src): src is Record<string, unknown> => isPlainRecord(src))
            .map((src) => ({
              ...src,
              href: typeof src['href'] === 'string' && isSafeUrl(src['href']) ? src['href'] : '',
            }));
        }
        return nextBranch;
      });
  }

  return sanitized as unknown as ChatMessage;
}

function validateChats(raw: unknown): readonly ChatBackupRecord[] {
  if (!Array.isArray(raw)) {
    throw new BackupValidationError('Backup "chats" section must be an array.');
  }

  return raw.map((item, idx) => {
    if (!isPlainRecord(item)) {
      throw new BackupValidationError(`Chat record at index ${idx} must be an object.`);
    }
    if (typeof item['id'] !== 'string' || item['id'].trim().length === 0) {
      throw new BackupValidationError(`Chat record at index ${idx} is missing a valid id.`);
    }
    if (typeof item['title'] !== 'string') {
      throw new BackupValidationError(`Chat record "${item['id']}" has an invalid title.`);
    }
    if (typeof item['modelId'] !== 'string') {
      throw new BackupValidationError(`Chat record "${item['id']}" has an invalid modelId.`);
    }
    if (
      typeof item['createdAt'] !== 'number' ||
      !Number.isFinite(item['createdAt']) ||
      item['createdAt'] < 0
    ) {
      throw new BackupValidationError(`Chat record "${item['id']}" has an invalid createdAt.`);
    }
    if (
      typeof item['updatedAt'] !== 'number' ||
      !Number.isFinite(item['updatedAt']) ||
      item['updatedAt'] < 0
    ) {
      throw new BackupValidationError(`Chat record "${item['id']}" has an invalid updatedAt.`);
    }
    if (!Array.isArray(item['messages'])) {
      throw new BackupValidationError(`Chat record "${item['id']}" messages must be an array.`);
    }

    const messages = item['messages'].map((m, mIdx) => sanitizeChatMessage(m, mIdx));
    const rawTraces = Array.isArray(item['traces'])
      ? (item['traces'].filter((t) => isPlainRecord(t)) as unknown as ChatTrace[])
      : [];
    const traces = normalizeLoadedTraces(rawTraces);

    return {
      id: item['id'],
      title: item['title'],
      modelId: item['modelId'],
      messages,
      traces,
      compactedSummary:
        typeof item['compactedSummary'] === 'string' ? item['compactedSummary'] : null,
      compactedUpToMessageId:
        typeof item['compactedUpToMessageId'] === 'string'
          ? item['compactedUpToMessageId']
          : null,
      createdAt: item['createdAt'],
      updatedAt: item['updatedAt'],
    };
  });
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function validateKnowledgeBase(raw: unknown): KnowledgeBaseBackup {
  if (!isPlainRecord(raw)) {
    throw new BackupValidationError('Backup "knowledgeBase" section must be an object.');
  }
  if (!Array.isArray(raw['documents']) || !Array.isArray(raw['parentSections']) || !Array.isArray(raw['chunks'])) {
    throw new BackupValidationError(
      'Backup "knowledgeBase" must include documents, parentSections, and chunks arrays.',
    );
  }

  const docIds = new Set<string>();
  const documents: KnowledgeDocument[] = raw['documents'].map((doc, idx) => {
    if (!isPlainRecord(doc) || typeof doc['id'] !== 'string' || !doc['id']) {
      throw new BackupValidationError(`Knowledge document at index ${idx} is missing a valid id.`);
    }
    if (
      typeof doc['title'] !== 'string' ||
      typeof doc['filename'] !== 'string' ||
      typeof doc['mimeType'] !== 'string' ||
      !isNonNegativeFinite(doc['sizeBytes']) ||
      !KB_STATUSES.has(doc['status'] as KnowledgeDocumentStatus) ||
      !isNonNegativeFinite(doc['parentCount']) ||
      !isNonNegativeFinite(doc['chunkCount']) ||
      !isNonNegativeFinite(doc['createdAt']) ||
      !isNonNegativeFinite(doc['updatedAt'])
    ) {
      throw new BackupValidationError(`Knowledge document "${doc['id']}" has invalid fields.`);
    }
    docIds.add(doc['id']);
    return {
      id: doc['id'],
      title: doc['title'],
      filename: doc['filename'],
      mimeType: doc['mimeType'],
      sizeBytes: doc['sizeBytes'],
      status: doc['status'] as KnowledgeDocumentStatus,
      errorMessage: typeof doc['errorMessage'] === 'string' ? doc['errorMessage'] : null,
      parentCount: doc['parentCount'],
      chunkCount: doc['chunkCount'],
      createdAt: doc['createdAt'],
      updatedAt: doc['updatedAt'],
    };
  });

  const parentIdsByDoc = new Map<string, string>();
  const parentSections: ParentSectionInput[] = raw['parentSections'].map((sec, idx) => {
    if (!isPlainRecord(sec) || typeof sec['id'] !== 'string' || !sec['id']) {
      throw new BackupValidationError(`Parent section at index ${idx} is missing a valid id.`);
    }
    if (typeof sec['documentId'] !== 'string' || !docIds.has(sec['documentId'])) {
      throw new BackupValidationError(
        `Parent section "${sec['id']}" references an unknown documentId.`,
      );
    }
    if (
      typeof sec['headingPath'] !== 'string' ||
      typeof sec['content'] !== 'string' ||
      !isNonNegativeFinite(sec['pageStart']) ||
      !isNonNegativeFinite(sec['pageEnd']) ||
      !isNonNegativeFinite(sec['tokenCount']) ||
      !isNonNegativeFinite(sec['sectionOrder'])
    ) {
      throw new BackupValidationError(`Parent section "${sec['id']}" has invalid fields.`);
    }
    parentIdsByDoc.set(sec['id'], sec['documentId']);
    return {
      id: sec['id'],
      documentId: sec['documentId'],
      headingPath: sec['headingPath'],
      pageStart: sec['pageStart'],
      pageEnd: sec['pageEnd'],
      content: sec['content'],
      tokenCount: sec['tokenCount'],
      sectionOrder: sec['sectionOrder'],
    };
  });

  const chunks: KbChunkBackupRecord[] = raw['chunks'].map((chunk, idx) => {
    if (!isPlainRecord(chunk) || typeof chunk['id'] !== 'string' || !chunk['id']) {
      throw new BackupValidationError(`Knowledge chunk at index ${idx} is missing a valid id.`);
    }
    if (typeof chunk['documentId'] !== 'string' || !docIds.has(chunk['documentId'])) {
      throw new BackupValidationError(
        `Knowledge chunk "${chunk['id']}" references an unknown documentId.`,
      );
    }
    if (
      typeof chunk['parentId'] !== 'string' ||
      parentIdsByDoc.get(chunk['parentId']) !== chunk['documentId']
    ) {
      throw new BackupValidationError(
        `Knowledge chunk "${chunk['id']}" references an unknown or mismatched parentId.`,
      );
    }
    if (
      typeof chunk['breadcrumb'] !== 'string' ||
      typeof chunk['content'] !== 'string' ||
      !isNonNegativeFinite(chunk['pageNumber'])
    ) {
      throw new BackupValidationError(`Knowledge chunk "${chunk['id']}" has invalid fields.`);
    }
    if (chunk['bbox'] !== null && chunk['bbox'] !== undefined && !isPlainRecord(chunk['bbox'])) {
      throw new BackupValidationError(`Knowledge chunk "${chunk['id']}" has an invalid bbox.`);
    }
    const embedding = chunk['embedding'];
    if (
      !Array.isArray(embedding) ||
      embedding.length !== KB_EMBEDDING_DIMENSIONS ||
      !embedding.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      throw new BackupValidationError(
        `Knowledge chunk "${chunk['id']}" must contain a valid ${KB_EMBEDDING_DIMENSIONS}-dimensional embedding vector.`,
      );
    }
    return {
      id: chunk['id'],
      documentId: chunk['documentId'],
      parentId: chunk['parentId'],
      breadcrumb: chunk['breadcrumb'],
      content: chunk['content'],
      pageNumber: chunk['pageNumber'],
      bbox: isPlainRecord(chunk['bbox']) ? chunk['bbox'] : null,
      embedding: embedding as number[],
    };
  });

  return { documents, parentSections, chunks };
}

function clampFinite(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function validateSettings(raw: unknown): SettingsBackup {
  if (!isPlainRecord(raw)) {
    throw new BackupValidationError('Backup "settings" section must be an object.');
  }

  const result: Record<string, unknown> = {};

  for (const key of Object.keys(raw)) {
    if (SECRET_SETTING_KEYS.has(key)) {
      continue;
    }
  }

  if (typeof raw['experimentalGemma4BuiltIn'] === 'boolean') {
    result['experimentalGemma4BuiltIn'] = raw['experimentalGemma4BuiltIn'];
  }

  if (typeof raw['experimentalSoftwareFactory'] === 'boolean') {
    result['experimentalSoftwareFactory'] = raw['experimentalSoftwareFactory'];
  }

  if (isPlainRecord(raw['persona'])) {
    const p = raw['persona'];
    const persona: AgentPersona = {
      name:
        typeof p['name'] === 'string' && p['name'].trim().length > 0
          ? p['name'].slice(0, 120)
          : DEFAULT_AGENT_PERSONA.name,
      role:
        typeof p['role'] === 'string' && p['role'].trim().length > 0
          ? p['role'].slice(0, 200)
          : DEFAULT_AGENT_PERSONA.role,
      identityStatement:
        typeof p['identityStatement'] === 'string' && p['identityStatement'].trim().length > 0
          ? p['identityStatement'].slice(0, 4000)
          : DEFAULT_AGENT_PERSONA.identityStatement,
    };
    result['persona'] = persona;
  }

  if (isPlainRecord(raw['humanizer'])) {
    const h = raw['humanizer'];
    const humanizer: HumanizerConfig = {
      enabled:
        typeof h['enabled'] === 'boolean' ? h['enabled'] : DEFAULT_HUMANIZER_CONFIG.enabled,
      level: HUMANIZER_LEVELS.has(h['level'] as HumanizerLevel)
        ? (h['level'] as HumanizerLevel)
        : DEFAULT_HUMANIZER_CONFIG.level,
      useContractions:
        typeof h['useContractions'] === 'boolean'
          ? h['useContractions']
          : DEFAULT_HUMANIZER_CONFIG.useContractions,
      varySentenceLength:
        typeof h['varySentenceLength'] === 'boolean'
          ? h['varySentenceLength']
          : DEFAULT_HUMANIZER_CONFIG.varySentenceLength,
      avoidBulletListsForProse:
        typeof h['avoidBulletListsForProse'] === 'boolean'
          ? h['avoidBulletListsForProse']
          : DEFAULT_HUMANIZER_CONFIG.avoidBulletListsForProse,
      bannedPhrases: Array.isArray(h['bannedPhrases'])
        ? h['bannedPhrases'].filter((x): x is string => typeof x === 'string')
        : DEFAULT_HUMANIZER_CONFIG.bannedPhrases,
      enableTwoPassPolish:
        typeof h['enableTwoPassPolish'] === 'boolean'
          ? h['enableTwoPassPolish']
          : DEFAULT_HUMANIZER_CONFIG.enableTwoPassPolish,
    };
    result['humanizer'] = humanizer;
  }

  if (isPlainRecord(raw['engineOverrides'])) {
    const e = raw['engineOverrides'];
    const builtIn = isPlainRecord(e['builtInAi']) ? e['builtInAi'] : {};
    const e2b = isPlainRecord(e['litertE2b']) ? e['litertE2b'] : {};
    const e4b = isPlainRecord(e['litertE4b']) ? e['litertE4b'] : {};

    const engineOverrides: EngineOverridesConfig = {
      builtInAi: {
        samplingMode: SAMPLING_MODES.has(builtIn['samplingMode'] as BuiltInAiSamplingMode)
          ? (builtIn['samplingMode'] as BuiltInAiSamplingMode)
          : DEFAULT_ENGINE_OVERRIDES.builtInAi.samplingMode,
      },
      litertE2b: {
        temperature: clampFinite(
          e2b['temperature'],
          DEFAULT_ENGINE_OVERRIDES.litertE2b.temperature,
          0,
          2,
        ),
        topK: Math.round(
          clampFinite(e2b['topK'], DEFAULT_ENGINE_OVERRIDES.litertE2b.topK, 1, 200),
        ),
        topP: clampFinite(e2b['topP'], DEFAULT_ENGINE_OVERRIDES.litertE2b.topP, 0, 1),
        thinkingEnabled:
          typeof e2b['thinkingEnabled'] === 'boolean'
            ? e2b['thinkingEnabled']
            : DEFAULT_ENGINE_OVERRIDES.litertE2b.thinkingEnabled,
      },
      litertE4b: {
        temperature: clampFinite(
          e4b['temperature'],
          DEFAULT_ENGINE_OVERRIDES.litertE4b.temperature,
          0,
          2,
        ),
        topK: Math.round(
          clampFinite(e4b['topK'], DEFAULT_ENGINE_OVERRIDES.litertE4b.topK, 1, 200),
        ),
        topP: clampFinite(e4b['topP'], DEFAULT_ENGINE_OVERRIDES.litertE4b.topP, 0, 1),
        thinkingEnabled:
          typeof e4b['thinkingEnabled'] === 'boolean'
            ? e4b['thinkingEnabled']
            : DEFAULT_ENGINE_OVERRIDES.litertE4b.thinkingEnabled,
      },
    };
    result['engineOverrides'] = engineOverrides;
  }

  if (isPlainRecord(raw['theme'])) {
    const t = raw['theme'];
    const theme: ThemeBackupPreferences = {
      ...(COLOR_MODES.has(t['mode'] as ColorMode) ? { mode: t['mode'] as ColorMode } : {}),
      ...(typeof t['theme'] === 'string' ? { theme: t['theme'] } : {}),
      ...(typeof t['style'] === 'string' ? { style: t['style'] } : {}),
      ...(typeof t['bodyFont'] === 'string' ? { bodyFont: t['bodyFont'] } : {}),
      ...(typeof t['headingFont'] === 'string' ? { headingFont: t['headingFont'] } : {}),
    };
    result['theme'] = theme;
  }

  return result as SettingsBackup;
}

function validateUsage(raw: unknown): readonly UsageEventRecord[] {
  if (!Array.isArray(raw)) {
    throw new BackupValidationError('Backup "usage" section must be an array.');
  }

  return raw.map((ev, idx) => {
    if (!isPlainRecord(ev) || typeof ev['id'] !== 'string' || !ev['id']) {
      throw new BackupValidationError(`Usage event at index ${idx} is missing a valid id.`);
    }
    if (
      typeof ev['timestamp'] !== 'string' ||
      !isNonNegativeFinite(ev['timestampMs']) ||
      typeof ev['modelId'] !== 'string' ||
      typeof ev['modelName'] !== 'string' ||
      !USAGE_OPERATIONS.has(ev['operation'] as UsageOperationKind) ||
      !USAGE_STATUSES.has(ev['status'] as UsageEventStatus) ||
      !isNonNegativeFinite(ev['inputTokens']) ||
      !isNonNegativeFinite(ev['outputTokens']) ||
      !isNonNegativeFinite(ev['totalTokens']) ||
      !isNonNegativeFinite(ev['durationMs'])
    ) {
      throw new BackupValidationError(`Usage event "${ev['id']}" has invalid fields.`);
    }

    return {
      id: ev['id'],
      timestamp: ev['timestamp'],
      timestampMs: ev['timestampMs'],
      modelId: ev['modelId'],
      modelName: ev['modelName'],
      engineKind:
        typeof ev['engineKind'] === 'string'
          ? (ev['engineKind'] as UsageEventRecord['engineKind'])
          : 'unknown',
      operation: ev['operation'] as UsageOperationKind,
      status: ev['status'] as UsageEventStatus,
      inputTokens: ev['inputTokens'],
      outputTokens: ev['outputTokens'],
      totalTokens: ev['totalTokens'],
      durationMs: ev['durationMs'],
      ...(typeof ev['errorMessage'] === 'string' ? { errorMessage: ev['errorMessage'] } : {}),
      ...(typeof ev['threadId'] === 'string' ? { threadId: ev['threadId'] } : {}),
      ...(typeof ev['traceId'] === 'string' ? { traceId: ev['traceId'] } : {}),
    };
  });
}

/**
 * Validates raw backup JSON text and returns a sanitized archive + UI preview.
 */
export function parseAndValidateBackupText(rawText: string): ParsedBackupPreview {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new BackupValidationError('The selected file is not valid JSON.');
  }

  const clean = stripForbiddenKeys(parsed);
  if (!isPlainRecord(clean)) {
    throw new BackupValidationError('Backup root must be a JSON object.');
  }

  for (const key of Object.keys(clean)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      throw new BackupValidationError(`Unsupported top-level backup field: "${key}".`);
    }
  }

  if (clean['version'] !== BACKUP_SCHEMA_VERSION) {
    throw new BackupValidationError(
      `Unsupported backup version "${String(clean['version'])}". Expected version ${BACKUP_SCHEMA_VERSION}.`,
    );
  }

  if (typeof clean['exportedAt'] !== 'string' || Number.isNaN(Date.parse(clean['exportedAt']))) {
    throw new BackupValidationError('Backup "exportedAt" must be a valid ISO-8601 timestamp.');
  }

  const chats = clean['chats'] !== undefined ? validateChats(clean['chats']) : undefined;
  const knowledgeBase =
    clean['knowledgeBase'] !== undefined ? validateKnowledgeBase(clean['knowledgeBase']) : undefined;
  const memory =
    clean['memory'] !== undefined &&
    typeof clean['memory'] === 'object' &&
    clean['memory'] !== null
      ? (clean['memory'] as BuddhiBackupV1['memory'])
      : undefined;
  const lab =
    clean['lab'] !== undefined &&
    typeof clean['lab'] === 'object' &&
    clean['lab'] !== null
      ? (clean['lab'] as BuddhiBackupV1['lab'])
      : undefined;
  const classroom =
    clean['classroom'] !== undefined &&
    typeof clean['classroom'] === 'object' &&
    clean['classroom'] !== null
      ? (clean['classroom'] as BuddhiBackupV1['classroom'])
      : undefined;
  const settings =
    clean['settings'] !== undefined ? validateSettings(clean['settings']) : undefined;
  const usage = clean['usage'] !== undefined ? validateUsage(clean['usage']) : undefined;

  const archive: BuddhiBackupV1 = {
    version: BACKUP_SCHEMA_VERSION,
    exportedAt: clean['exportedAt'],
    ...(chats !== undefined ? { chats } : {}),
    ...(knowledgeBase !== undefined ? { knowledgeBase } : {}),
    ...(memory !== undefined ? { memory } : {}),
    ...(lab !== undefined ? { lab } : {}),
    ...(classroom !== undefined ? { classroom } : {}),
    ...(settings !== undefined ? { settings } : {}),
    ...(usage !== undefined ? { usage } : {}),
  };

  const hasSettings =
    settings !== undefined && Object.keys(settings).length > 0;

  return {
    archive,
    version: BACKUP_SCHEMA_VERSION,
    exportedAt: clean['exportedAt'],
    availableCategories: {
      chats: chats !== undefined,
      knowledgeBase: knowledgeBase !== undefined,
      memory: memory !== undefined,
      lab: lab !== undefined,
      classroom: classroom !== undefined,
      settings: hasSettings,
      usage: usage !== undefined,
    },
    counts: {
      chats: chats?.length ?? 0,
      knowledgeDocuments: knowledgeBase?.documents.length ?? 0,
      knowledgeChunks: knowledgeBase?.chunks.length ?? 0,
      memoryCoreBlocks: memory?.coreBlocks?.length ?? 0,
      memoryArchivalEntries: memory?.archivalEntries?.length ?? 0,
      memoryRecallMessages: memory?.recallMessages?.length ?? 0,
      labProjects: lab?.projects?.length ?? 0,
      classroomSessions: classroom?.sessions?.length ?? 0,
      hasSettings,
      usageEvents: usage?.length ?? 0,
    },
  };
}

/**
 * Validates file metadata and reads/parses a backup File.
 */
export async function parseAndValidateBackupFile(file: File): Promise<ParsedBackupPreview> {
  const lowerName = file.name.toLowerCase();
  const isJsonMime =
    file.type === '' ||
    file.type === 'application/json' ||
    file.type === 'text/json';
  if (!lowerName.endsWith('.json') && !isJsonMime) {
    throw new BackupValidationError('Please select a valid .json backup file.');
  }
  if (file.size > MAX_BACKUP_FILE_BYTES) {
    throw new BackupValidationError(
      `Backup file exceeds the ${Math.round(MAX_BACKUP_FILE_BYTES / (1024 * 1024))} MB limit.`,
    );
  }
  const text = await file.text();
  return parseAndValidateBackupText(text);
}
