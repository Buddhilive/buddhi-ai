import { inject, Injectable, signal } from '@angular/core';
import { LiteRtLmEngineService } from '../ai-engines/litert-lm-engine.service';
import { KnowledgeBaseService } from '../rag/knowledge-base.service';
import {
  formatOpenAlexContextBlock,
  OpenAlexSearchService,
} from '../search/openalex-search.service';
import {
  buildBuddhiDocPath,
  computeNextRequirementFolder,
  formatPrdMarkdown,
} from './factory-buddhi-docs';
import { FactoryHarnessService } from './factory-harness.service';
import { FACTORY_LLM_ADAPTER, FactoryOrchestratorService } from './factory-orchestrator.service';
import { FactoryPersistenceService } from './factory-persistence.service';
import {
  assertStrictContextBudget,
  buildBaChatPackItems,
  buildChatCompactionPackItems,
  buildDeterministicChatSummary,
  buildPmChatPackItems,
  FACTORY_CHAT_COMPACT_MAX_TOKENS,
  FACTORY_CHAT_COMPACT_THRESHOLD,
  FACTORY_CHAT_RECENT_WINDOW,
  FACTORY_MAX_ACTIVE_INPUT_TOKENS,
  FACTORY_MAX_CONTEXT_WINDOW,
  formatCapabilitiesForPrompt,
  formatEpisodicNotesForPrompt,
  parseBaChatResponse,
  parsePmChatResponse,
} from './factory-protocol';
import { FactoryTraceStoreService } from './factory-trace-store.service';
import {
  makeFactoryTraceId,
  toIsoTimestamp,
  toPackBudgetView,
} from './factory-trace.utils';
import type {
  FactoryArtifactKind,
  FactoryBlueprintDag,
  FactoryChatChannel,
  FactoryChatCompactionArtifact,
  FactoryMessageRecord,
  FactoryMessageTaskSummary,
  FactoryMessageToolCall,
  FactoryPrdArtifact,
  FactoryProject,
  FactoryTaskRecord,
} from './factory.types';

export function resolveFactoryMessageChannel(msg: FactoryMessageRecord): FactoryChatChannel {
  if (
    msg.sender === 'qa_engineer' ||
    msg.sender === 'engineer' ||
    msg.sender === 'architect' ||
    msg.sender === 'system' ||
    msg.intent === 'task_breakdown'
  ) {
    return 'pipeline';
  }
  if (
    msg.channel === 'product_manager' ||
    msg.channel === 'business_analyst' ||
    msg.channel === 'pipeline'
  ) {
    return msg.channel;
  }
  if (msg.sender === 'product_manager') {
    return 'product_manager';
  }
  return 'business_analyst';
}

export function makeFactoryMsgId(prefix: string): string {
  return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

export interface PmChatSendResult {
  readonly customerMessage: FactoryMessageRecord;
  readonly pmMessage: FactoryMessageRecord;
  readonly createdTasks: readonly FactoryTaskRecord[];
  readonly reopenedTasks: readonly FactoryTaskRecord[];
  readonly prdDraft?: FactoryPrdArtifact;
  readonly requirementFolder?: string;
  readonly queuedForBuild?: boolean;
}

/**
 * Manages the Customer <-> Business Analyst (BA) chat channel under the strict 8K WebGPU
 * context ceiling (<= 5,600 active input tokens via Rust WASM U-curve packing).
 *
 * Capabilities:
 * - Access to local Knowledge Base (`KnowledgeBaseService`) and academic literature (`OpenAlexSearchService`).
 * - Drafts structured PRDs saved to `.buddhi/<NNN>-<slug>/prd.md` with inline user approval.
 * - Queues small bug fixes or UI tweaks directly onto the Kanban board.
 */
@Injectable({ providedIn: 'root' })
export class FactoryPmChatService {
  private readonly persistence = inject(FactoryPersistenceService);
  private readonly harness = inject(FactoryHarnessService);
  private readonly orchestrator = inject(FactoryOrchestratorService);
  private readonly traceStore = inject(FactoryTraceStoreService);
  private readonly liteRt = inject(LiteRtLmEngineService);
  private readonly customLlm = inject(FACTORY_LLM_ADAPTER, { optional: true });
  private readonly knowledgeBase = inject(KnowledgeBaseService, { optional: true });
  private readonly openAlex = inject(OpenAlexSearchService, { optional: true });

  readonly isResponding = signal<boolean>(false);
  readonly respondingRole = signal<'business_analyst' | 'product_manager' | null>(null);
  readonly activeToolStatus = signal<string | null>(null);
  readonly lastError = signal<string | null>(null);
  readonly kbEnabled = signal<boolean>(true);
  readonly openAlexEnabled = signal<boolean>(true);

  async loadMessages(project: FactoryProject): Promise<readonly FactoryMessageRecord[]> {
    return this.persistence.listMessages(project.id);
  }

  /**
   * Triggers the BA agent to analyze the initial project brief and draft the first PRD
   * without duplicating the seed brief message.
   */
  async kickoffInitialPrd(params: {
    readonly project: FactoryProject;
    readonly prd: FactoryPrdArtifact | null;
    readonly blueprint: FactoryBlueprintDag | null;
  }): Promise<PmChatSendResult | null> {
    if (this.orchestrator.isRunning() || this.isResponding() || !params.project.brief.trim()) {
      return null;
    }
    const existing = await this.loadMessages(params.project);
    const alreadyReplied = existing.some(
      (m) => m.sender === 'business_analyst' || m.sender === 'product_manager',
    );
    if (alreadyReplied) {
      return null;
    }

    const briefMsg: FactoryMessageRecord = existing[0] ?? {
      id: `msg:${params.project.id}:brief`,
      projectId: params.project.id,
      channel: 'business_analyst',
      sender: 'customer',
      intent: 'brief',
      content: params.project.brief,
      linkedTaskIds: [],
      createdAt: params.project.createdAt,
    };
    if (existing.length === 0) {
      await this.persistence.appendMessage(briefMsg);
    }
    return this.runBaResponseTurn({
      project: params.project,
      customerMessage: briefMsg,
      promptText: `Initial project brief: ${params.project.brief}\nPlease analyze this requirement, use Knowledge Base or OpenAlex if helpful, and draft a clear PRD for my approval.`,
      prd: params.prd,
      blueprint: params.blueprint,
    });
  }

  async sendCustomerMessage(params: {
    readonly project: FactoryProject;
    readonly text: string;
    readonly prd: FactoryPrdArtifact | null;
    readonly blueprint: FactoryBlueprintDag | null;
    readonly targetAgent?: 'business_analyst' | 'product_manager';
    readonly customerMessageId?: string;
    readonly createdAt?: number;
  }): Promise<PmChatSendResult> {
    const trimmed = params.text.trim();
    if (!trimmed) {
      throw new Error('Message cannot be empty.');
    }

    const agent = params.targetAgent ?? 'business_analyst';
    this.lastError.set(null);
    const now = params.createdAt ?? Date.now();

    // Auto-capture the user's first chat message as project.brief when initialized without one
    let activeProject = params.project;
    if (!activeProject.brief.trim()) {
      activeProject = {
        ...activeProject,
        brief: trimmed,
        updatedAt: now,
      };
      await this.persistence.upsertProject(activeProject);
    }

    const customerMessage: FactoryMessageRecord = {
      id: params.customerMessageId ?? makeFactoryMsgId('msg-cust'),
      projectId: activeProject.id,
      channel: agent,
      sender: 'customer',
      intent: !params.project.brief.trim()
        ? 'brief'
        : agent === 'product_manager'
          ? 'status'
          : 'change_request',
      content: trimmed,
      linkedTaskIds: [],
      createdAt: now,
    };
    await this.persistence.appendMessage(customerMessage);

    // WebGPU contention guard: if a build turn is actively running, defer LLM inference
    if (this.orchestrator.isRunning()) {
      const deferredMsg: FactoryMessageRecord = {
        id: makeFactoryMsgId(agent === 'product_manager' ? 'msg-pm' : 'msg-ba'),
        projectId: activeProject.id,
        channel: agent,
        sender: agent,
        intent: 'status',
        content:
          agent === 'product_manager'
            ? 'Received your question! A WebGPU build turn is currently active — you can check live task progress on the Kanban board, or resend once the current phase finishes.'
            : 'Received your message! A WebGPU build turn is currently active — pause or wait for the current phase to finish, then resend or click "Run Pending" so I can update the PRD or board.',
        linkedTaskIds: [],
        createdAt: Date.now(),
      };
      await this.persistence.appendMessage(deferredMsg);
      return {
        customerMessage,
        pmMessage: deferredMsg,
        createdTasks: [],
        reopenedTasks: [],
        queuedForBuild: true,
      };
    }

    if (agent === 'product_manager') {
      return this.runPmResponseTurn({
        project: activeProject,
        customerMessage,
        promptText: trimmed,
        prd: params.prd,
        blueprint: params.blueprint,
      });
    }

    return this.runBaResponseTurn({
      project: activeProject,
      customerMessage,
      promptText: trimmed,
      prd: params.prd,
      blueprint: params.blueprint,
    });
  }

  async updatePrdMessageStatus(
    message: FactoryMessageRecord,
    status: 'approved' | 'revision_requested',
  ): Promise<FactoryMessageRecord> {
    const updated: FactoryMessageRecord = {
      ...message,
      intent: status === 'approved' ? 'prd_approved' : 'prd_revision',
      meta: {
        ...message.meta,
        prdStatus: status,
      },
    };
    await this.persistence.appendMessage(updated);
    return updated;
  }

  private async runPmResponseTurn(params: {
    readonly project: FactoryProject;
    readonly customerMessage: FactoryMessageRecord;
    readonly promptText: string;
    readonly prd: FactoryPrdArtifact | null;
    readonly blueprint: FactoryBlueprintDag | null;
  }): Promise<PmChatSendResult> {
    this.isResponding.set(true);
    this.respondingRole.set('product_manager');
    this.activeToolStatus.set(null);
    try {
      const [tasks, recentMessages, episodicHits, capRes] = await Promise.all([
        this.persistence.listTasks(params.project.id),
        this.persistence.listMessages(params.project.id, 40, 'product_manager'),
        this.harness
          .searchEpisodicNotes({
            projectId: params.project.id,
            query: params.promptText,
            limit: 3,
          })
          .catch(() => []),
        this.harness
          .hydrateCapabilities({
            query: `pm chat task status kanban ${params.promptText}`,
            context: {
              phase: 'requirements',
              role: 'product_manager',
              compute_mode: params.project.computeMode,
              flags: ['pm_chat'],
            },
            tokenBudget: 700,
          })
          .catch(() => null),
      ]);

      const channelHistory = recentMessages.filter(
        (m) =>
          m.id !== params.customerMessage.id &&
          resolveFactoryMessageChannel(m) === 'product_manager',
      );
      const conversationSummary = await this.maybeCompactChannelHistory({
        project: params.project,
        channel: 'product_manager',
        historyMessages: channelHistory,
      });

      const packResult = await this.harness.packContext({
        max_tokens: FACTORY_MAX_ACTIVE_INPUT_TOKENS,
        items: buildPmChatPackItems({
          project: params.project,
          prd: params.prd,
          blueprint: params.blueprint,
          tasks,
          recentMessages: channelHistory,
          conversationSummary,
          customerMessage: params.promptText,
          episodicText: formatEpisodicNotesForPrompt(episodicHits.map((h) => h.note)),
          capabilitiesText: capRes ? formatCapabilitiesForPrompt(capRes.nodes) : '',
        }),
      });
      assertStrictContextBudget(packResult, 'pm_chat/product_manager');

      const rawReply = await this.completeBaTurn(params.project.modelId, packResult.prompt);
      const parsed = parsePmChatResponse(rawReply);

      if (parsed.customerInstruction) {
        await this.harness
          .upsertEpisodicNote({
            projectId: params.project.id,
            kind: 'customer_instruction',
            summary: parsed.customerInstruction,
            importance: 9.0,
          })
          .catch(() => undefined);
      }

      let nextTaskNum = tasks.reduce((max, t) => {
        const m = /^T-(\d+)$/.exec(t.displayKey);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0);

      const createdTasks: FactoryTaskRecord[] = [];
      for (const spec of parsed.newTasks) {
        const displayKey = `T-${String(++nextTaskNum).padStart(2, '0')}`;
        const created: FactoryTaskRecord = {
          id: makeFactoryMsgId(`task-${params.project.id}`),
          projectId: params.project.id,
          displayKey,
          title: spec.title,
          description: spec.description,
          status: 'todo',
          priority: spec.priority,
          assigneeRole: 'engineer',
          phase: 'coding',
          linkedFilePaths: [spec.filePath],
          dependsOnTaskIds: [],
          acceptanceCriteria:
            spec.acceptanceCriteria.length > 0
              ? spec.acceptanceCriteria
              : [`Implement ${spec.title} in ${spec.filePath}`],
          qaAttempts: 0,
          lastAgentNote: 'Created by PM from customer chat',
          position: tasks.length + createdTasks.length,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        await this.persistence.upsertTask(created);
        createdTasks.push(created);
      }

      const reopenedTasks: FactoryTaskRecord[] = [];
      for (const key of parsed.reopenTaskKeys) {
        const match = tasks.find(
          (t) => t.displayKey.toLowerCase() === key.trim().toLowerCase(),
        );
        if (match) {
          const updated = await this.persistence.updateTaskStatus({
            id: match.id,
            status: 'todo',
            assigneeRole: 'engineer',
            lastAgentNote: `Reopened by PM: ${params.promptText.slice(0, 100)}`,
          });
          if (updated) reopenedTasks.push(updated);
        }
      }

      if (createdTasks.length > 0 || reopenedTasks.length > 0) {
        const refreshed = await this.persistence.listTasks(params.project.id);
        this.orchestrator.tasks.set(refreshed);
      }

      const linkedTaskIds = [
        ...createdTasks.map((t) => t.displayKey),
        ...reopenedTasks.map((t) => t.displayKey),
      ];

      const pmMessage: FactoryMessageRecord = {
        id: makeFactoryMsgId('msg-pm'),
        projectId: params.project.id,
        channel: 'product_manager',
        sender: 'product_manager',
        intent: parsed.intent,
        content: parsed.reply,
        linkedTaskIds,
        createdAt: Date.now(),
      };
      await this.persistence.appendMessage(pmMessage);

      return {
        customerMessage: params.customerMessage,
        pmMessage,
        createdTasks,
        reopenedTasks,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError.set(msg);
      throw err;
    } finally {
      this.activeToolStatus.set(null);
      this.isResponding.set(false);
      this.respondingRole.set(null);
    }
  }

  private async runBaResponseTurn(params: {
    readonly project: FactoryProject;
    readonly customerMessage: FactoryMessageRecord;
    readonly promptText: string;
    readonly prd: FactoryPrdArtifact | null;
    readonly blueprint: FactoryBlueprintDag | null;
  }): Promise<PmChatSendResult> {
    this.isResponding.set(true);
    this.respondingRole.set('business_analyst');
    this.activeToolStatus.set(null);
    const turnStartedMs = Date.now();
    const trace = this.traceStore.startTrace({
      projectId: params.project.id,
      name: `BA Chat: ${params.promptText.slice(0, 48)}${params.promptText.length > 48 ? '…' : ''}`,
      phase: 'requirements',
      role: 'business_analyst',
      modelId: params.project.modelId,
      input: { prompt: params.promptText, kbEnabled: this.kbEnabled(), openAlexEnabled: this.openAlexEnabled() },
    });
    const toolCalls: FactoryMessageToolCall[] = [];
    try {
      const capStartMs = Date.now();
      const [tasks, recentMessages, episodicHits, capRes] = await Promise.all([
        this.persistence.listTasks(params.project.id),
        this.persistence.listMessages(params.project.id, 40, 'business_analyst'),
        this.harness
          .searchEpisodicNotes({
            projectId: params.project.id,
            query: params.promptText,
            limit: 3,
          })
          .catch(() => []),
        this.harness
          .hydrateCapabilities({
            query: `business analyst prd requirements knowledge base openalex ${params.promptText}`,
            context: {
              phase: 'requirements',
              role: 'business_analyst',
              compute_mode: params.project.computeMode,
              flags: ['pm_chat'],
            },
            tokenBudget: 700,
          })
          .catch(() => null),
      ]);

      if (capRes) {
        this.traceStore.appendSpan(params.project.id, trace.id, {
          id: makeFactoryTraceId('span-cap'),
          kind: 'capability_hydration',
          name: `Hydrate BA Capabilities (${capRes.nodes.length} nodes)`,
          role: 'business_analyst',
          phase: 'requirements',
          status: 'success',
          startedAt: toIsoTimestamp(capStartMs),
          endedAt: toIsoTimestamp(),
          durationMs: Date.now() - capStartMs,
          output: {
            selectedNodes: (capRes.nodes ?? []).map((n) => n.name),
            totalTokens: capRes.totalTokens ?? 0,
            tokenBudget: capRes.tokenBudget ?? 0,
          },
          metadata: {
            prunedByPrecondition: capRes.prunedByPrecondition?.length ?? 0,
            prunedByConflict: capRes.prunedByConflict?.length ?? 0,
            prunedByBudget: capRes.prunedByBudget?.length ?? 0,
          },
        });
      }

      const kbOn = this.kbEnabled();
      const openAlexOn = this.openAlexEnabled();
      const episodicText = formatEpisodicNotesForPrompt(episodicHits.map((h) => h.note));
      const capabilitiesText = capRes ? formatCapabilitiesForPrompt(capRes.nodes) : '';
      const historyMessages = recentMessages.filter(
        (m) =>
          m.id !== params.customerMessage.id &&
          resolveFactoryMessageChannel(m) === 'business_analyst',
      );
      const conversationSummary = await this.maybeCompactChannelHistory({
        project: params.project,
        channel: 'business_analyst',
        historyMessages,
      });

      const packStartMs = Date.now();
      const firstPack = await this.harness.packContext({
        max_tokens: FACTORY_MAX_ACTIVE_INPUT_TOKENS,
        items: buildBaChatPackItems({
          project: params.project,
          prd: params.prd,
          blueprint: params.blueprint,
          tasks,
          recentMessages: historyMessages,
          conversationSummary,
          customerMessage: params.promptText,
          episodicText,
          capabilitiesText,
          kbEnabled: kbOn,
          openAlexEnabled: openAlexOn,
          allowResearchTools: kbOn || openAlexOn,
        }),
      });
      assertStrictContextBudget(firstPack, 'ba_chat/business_analyst');
      this.traceStore.appendSpan(params.project.id, trace.id, {
        id: makeFactoryTraceId('span-pack'),
        kind: 'context_pack',
        name: `U-Curve Context Pack (${firstPack.total_tokens} / ${firstPack.max_tokens} tok)`,
        role: 'business_analyst',
        phase: 'requirements',
        status: 'success',
        startedAt: toIsoTimestamp(packStartMs),
        endedAt: toIsoTimestamp(),
        durationMs: Date.now() - packStartMs,
        metadata: { packBudget: toPackBudgetView(firstPack) },
      });

      const llm1StartMs = Date.now();
      const llm1SpanId = makeFactoryTraceId('span-llm');
      this.traceStore.appendSpan(params.project.id, trace.id, {
        id: llm1SpanId,
        kind: 'llm_turn',
        name: 'Business Analyst LLM Turn',
        role: 'business_analyst',
        phase: 'requirements',
        status: 'running',
        startedAt: toIsoTimestamp(llm1StartMs),
        input: { inputTokens: firstPack.total_tokens, modelId: params.project.modelId },
      });
      const firstRaw = await this.completeBaTurn(params.project.modelId, firstPack.prompt);
      this.traceStore.finishSpan(params.project.id, trace.id, llm1SpanId, {
        status: 'success',
        durationMs: Date.now() - llm1StartMs,
        output: firstRaw.slice(0, 1200),
      });

      let parsed = parseBaChatResponse(firstRaw);
      const researchSources: string[] = [];

      // Bounded 1-hop research tool execution (Knowledge Base or OpenAlex)
      if (parsed.toolCall) {
        const toolStartMs = Date.now();
        const toolSpanId = makeFactoryTraceId('span-tool');
        const toolLabel =
          parsed.toolCall.tool === 'search_knowledge_base'
            ? 'Knowledge Base Search'
            : 'OpenAlex Literature Search';
        this.traceStore.appendSpan(params.project.id, trace.id, {
          id: toolSpanId,
          kind: 'research_tool',
          name: `${toolLabel}: "${parsed.toolCall.query}"`,
          role: 'business_analyst',
          phase: 'requirements',
          status: 'running',
          startedAt: toIsoTimestamp(toolStartMs),
          input: parsed.toolCall,
        });

        const toolResult = await this.executeResearchTool(parsed.toolCall);
        const toolDur = Date.now() - toolStartMs;
        researchSources.push(...toolResult.sources);
        toolCalls.push({
          id: toolSpanId,
          tool: parsed.toolCall.tool,
          label: toolLabel,
          state: 'output-available',
          input: { query: parsed.toolCall.query },
          output: { sources: toolResult.sources, excerpt: toolResult.contextBlock.slice(0, 600) },
          durationMs: toolDur,
        });
        this.traceStore.finishSpan(params.project.id, trace.id, toolSpanId, {
          status: 'success',
          durationMs: toolDur,
          output: { sources: toolResult.sources },
        });

        const secondPack = await this.harness.packContext({
          max_tokens: FACTORY_MAX_ACTIVE_INPUT_TOKENS,
          items: buildBaChatPackItems({
            project: params.project,
            prd: params.prd,
            blueprint: params.blueprint,
            tasks,
            recentMessages: historyMessages,
            conversationSummary,
            customerMessage: params.promptText,
            episodicText,
            capabilitiesText,
            kbEnabled: kbOn,
            openAlexEnabled: openAlexOn,
            researchContext: toolResult.contextBlock,
            allowResearchTools: false,
          }),
        });
        assertStrictContextBudget(secondPack, 'ba_chat_synthesis/business_analyst');
        const llm2StartMs = Date.now();
        const llm2SpanId = makeFactoryTraceId('span-llm2');
        this.traceStore.appendSpan(params.project.id, trace.id, {
          id: llm2SpanId,
          kind: 'llm_turn',
          name: 'Business Analyst Synthesis Turn',
          role: 'business_analyst',
          phase: 'requirements',
          status: 'running',
          startedAt: toIsoTimestamp(llm2StartMs),
          input: { inputTokens: secondPack.total_tokens, modelId: params.project.modelId },
        });
        const secondRaw = await this.completeBaTurn(params.project.modelId, secondPack.prompt);
        this.traceStore.finishSpan(params.project.id, trace.id, llm2SpanId, {
          status: 'success',
          durationMs: Date.now() - llm2StartMs,
          output: secondRaw.slice(0, 1200),
        });
        parsed = parseBaChatResponse(secondRaw);
      }

      if (parsed.customerInstruction) {
        await this.harness
          .upsertEpisodicNote({
            projectId: params.project.id,
            kind: 'customer_instruction',
            summary: parsed.customerInstruction,
            importance: 9.0,
          })
          .catch(() => undefined);
      }

      // If BA drafted a PRD, persist artifact + `.buddhi/<NNN>-<slug>/prd.md`
      let requirementFolder: string | undefined;
      if (parsed.prdDraft) {
        const existingFiles = await this.persistence.listFiles(params.project.id);
        requirementFolder = computeNextRequirementFolder(
          existingFiles,
          parsed.requirementName || params.project.title,
        );
        const prdMdPath = buildBuddhiDocPath(requirementFolder, 'prd.md');
        const prdMdContent = formatPrdMarkdown({
          requirementFolder,
          projectTitle: params.project.title,
          prd: parsed.prdDraft,
          researchSources,
        });
        await this.persistence.upsertFile({
          id: `file:${params.project.id}:${prdMdPath}`,
          projectId: params.project.id,
          path: prdMdPath,
          language: 'markdown',
          content: prdMdContent,
          astStatus: 'valid',
          verified: true,
          updatedAt: Date.now(),
        });

        const existingArtifacts = await this.persistence.listArtifacts(params.project.id);
        const nextVersion =
          existingArtifacts
            .filter((a) => a.kind === 'prd')
            .reduce((m, a) => Math.max(m, a.version), 0) + 1;
        await this.persistence.upsertArtifact({
          id: makeFactoryMsgId('art'),
          projectId: params.project.id,
          kind: 'prd',
          version: nextVersion,
          content: parsed.prdDraft as unknown as Record<string, unknown>,
          createdAt: Date.now(),
        });
      }

      // Small bug fix / tweak tasks queued directly
      let nextTaskNum = tasks.reduce((max, t) => {
        const m = /^T-(\d+)$/.exec(t.displayKey);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0);

      const createdTasks: FactoryTaskRecord[] = [];
      for (const spec of parsed.newTasks) {
        const displayKey = `T-${String(++nextTaskNum).padStart(2, '0')}`;
        const created: FactoryTaskRecord = {
          id: makeFactoryMsgId(`task-${params.project.id}`),
          projectId: params.project.id,
          displayKey,
          title: spec.title,
          description: spec.description,
          status: 'todo',
          priority: spec.priority,
          assigneeRole: 'engineer',
          phase: 'coding',
          linkedFilePaths: [spec.filePath],
          dependsOnTaskIds: [],
          acceptanceCriteria:
            spec.acceptanceCriteria.length > 0
              ? spec.acceptanceCriteria
              : [`Implement ${spec.title} in ${spec.filePath}`],
          qaAttempts: 0,
          lastAgentNote: 'Queued by BA from customer chat',
          position: tasks.length + createdTasks.length,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        await this.persistence.upsertTask(created);
        createdTasks.push(created);
      }

      const reopenedTasks: FactoryTaskRecord[] = [];
      for (const key of parsed.reopenTaskKeys) {
        const match = tasks.find(
          (t) => t.displayKey.toLowerCase() === key.trim().toLowerCase(),
        );
        if (match) {
          const updated = await this.persistence.updateTaskStatus({
            id: match.id,
            status: 'todo',
            assigneeRole: 'engineer',
            lastAgentNote: `Reopened by BA: ${params.promptText.slice(0, 100)}`,
          });
          if (updated) reopenedTasks.push(updated);
        }
      }

      if (createdTasks.length > 0 || reopenedTasks.length > 0) {
        const refreshed = await this.persistence.listTasks(params.project.id);
        this.orchestrator.tasks.set(refreshed);
      }

      const linkedTaskIds = [
        ...createdTasks.map((t) => t.displayKey),
        ...reopenedTasks.map((t) => t.displayKey),
      ];
      const taskItems: FactoryMessageTaskSummary[] = [...createdTasks, ...reopenedTasks].map(
        (t) => ({
          displayKey: t.displayKey,
          title: t.title,
          status: t.status,
          priority: t.priority,
          filePaths: t.linkedFilePaths,
        }),
      );
      const totalDurationMs = Date.now() - turnStartedMs;

      const baMessage: FactoryMessageRecord = {
        id: makeFactoryMsgId('msg-ba'),
        projectId: params.project.id,
        channel: 'business_analyst',
        sender: 'business_analyst',
        intent: parsed.prdDraft ? 'prd_draft' : parsed.intent,
        content: parsed.reply,
        linkedTaskIds,
        meta: {
          ...(parsed.prdDraft ? { prdDraft: parsed.prdDraft, prdStatus: 'draft' as const } : {}),
          ...(requirementFolder ? { requirementFolder } : {}),
          ...(researchSources.length > 0 ? { researchSources } : {}),
          ...(toolCalls.length > 0 ? { toolCalls } : {}),
          ...(taskItems.length > 0 ? { taskItems } : {}),
          traceId: trace.id,
          durationMs: totalDurationMs,
          modelId: params.project.modelId,
        },
        createdAt: Date.now(),
      };
      await this.persistence.appendMessage(baMessage);

      this.traceStore.finishTrace(params.project.id, trace.id, {
        status: 'success',
        durationMs: totalDurationMs,
        inputTokens: firstPack.total_tokens,
        output: {
          intent: baMessage.intent,
          hasPrdDraft: Boolean(parsed.prdDraft),
          createdTasks: createdTasks.length,
          reopenedTasks: reopenedTasks.length,
        },
      });

      return {
        customerMessage: params.customerMessage,
        pmMessage: baMessage,
        createdTasks,
        reopenedTasks,
        prdDraft: parsed.prdDraft,
        requirementFolder,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError.set(msg);
      this.traceStore.finishTrace(params.project.id, trace.id, {
        status: 'error',
        durationMs: Date.now() - turnStartedMs,
        error: msg,
      });
      throw err;
    } finally {
      this.activeToolStatus.set(null);
      this.isResponding.set(false);
      this.respondingRole.set(null);
    }
  }

  private async maybeCompactChannelHistory(params: {
    readonly project: FactoryProject;
    readonly channel: FactoryChatChannel;
    readonly historyMessages: readonly FactoryMessageRecord[];
  }): Promise<string | undefined> {
    const artifactKind: FactoryArtifactKind =
      params.channel === 'product_manager' ? 'chat_compaction_pm' : 'chat_compaction_ba';
    const artifactId = `chat-compaction:${params.project.id}:${params.channel}`;

    let existing: FactoryChatCompactionArtifact | null = null;
    if (typeof this.persistence.listArtifacts === 'function') {
      try {
        const artifacts = await this.persistence.listArtifacts(params.project.id);
        const match = artifacts
          .filter((a) => a.kind === artifactKind)
          .sort((a, b) => b.version - a.version || b.createdAt - a.createdAt)[0];
        if (match?.content && typeof match.content['summary'] === 'string') {
          existing = match.content as unknown as FactoryChatCompactionArtifact;
        }
      } catch {
        existing = null;
      }
    }

    if (params.historyMessages.length < FACTORY_CHAT_COMPACT_THRESHOLD) {
      return existing?.summary;
    }

    const olderMessages = params.historyMessages.slice(0, -FACTORY_CHAT_RECENT_WINDOW);
    if (olderMessages.length === 0) {
      return existing?.summary;
    }

    let newlyAgedOut = olderMessages;
    if (existing?.compactedUpToMessageId) {
      const idx = olderMessages.findIndex((m) => m.id === existing.compactedUpToMessageId);
      if (idx >= 0) {
        newlyAgedOut = olderMessages.slice(idx + 1);
      }
    }

    if (newlyAgedOut.length < 2 && existing?.summary) {
      return existing.summary;
    }

    this.activeToolStatus.set('Compacting older chat history…');
    let nextSummary = '';
    try {
      const compactPack = await this.harness.packContext({
        max_tokens: FACTORY_CHAT_COMPACT_MAX_TOKENS,
        items: buildChatCompactionPackItems({
          channel: params.channel,
          previousSummary: existing?.summary,
          messagesToCompact: newlyAgedOut,
        }),
      });
      const rawSummary = await this.completeBaTurn(params.project.modelId, compactPack.prompt);
      nextSummary = rawSummary.trim().slice(0, 1400);
    } catch {
      nextSummary = '';
    } finally {
      this.activeToolStatus.set(null);
    }

    if (!nextSummary) {
      nextSummary = buildDeterministicChatSummary({
        previousSummary: existing?.summary,
        messagesToCompact: newlyAgedOut,
      });
    }

    const lastCompacted = olderMessages[olderMessages.length - 1];
    const nextArtifact: FactoryChatCompactionArtifact = {
      channel: params.channel,
      summary: nextSummary,
      compactedUpToMessageId: lastCompacted.id,
      compactedCount: (existing?.compactedCount ?? 0) + newlyAgedOut.length,
      updatedAt: Date.now(),
    };

    if (typeof this.persistence.upsertArtifact === 'function') {
      await this.persistence
        .upsertArtifact({
          id: artifactId,
          projectId: params.project.id,
          kind: artifactKind,
          version: (existing?.compactedCount ?? 0) + 1,
          content: nextArtifact as unknown as Record<string, unknown>,
          createdAt: nextArtifact.updatedAt,
        })
        .catch(() => undefined);
    }

    return nextSummary;
  }

  private async executeResearchTool(call: {
    readonly tool: 'search_knowledge_base' | 'search_openalex';
    readonly query: string;
  }): Promise<{ readonly contextBlock: string; readonly sources: readonly string[] }> {
    if (call.tool === 'search_knowledge_base') {
      this.activeToolStatus.set(`Searching Knowledge Base for "${call.query}"…`);
      if (!this.knowledgeBase) {
        return { contextBlock: 'Knowledge Base service is unavailable.', sources: [] };
      }
      try {
        const hits = await this.knowledgeBase.hybridSearch(call.query, 4, { silent: true });
        if (hits.length === 0) {
          return {
            contextBlock: `Knowledge Base returned no matching documents for "${call.query}".`,
            sources: [],
          };
        }
        const sources = Array.from(new Set(hits.map((h) => `KB: ${h.documentTitle}`)));
        const contextBlock = hits
          .map(
            (h, idx) =>
              `[KB ${idx + 1}] ${h.documentTitle}${h.headingPath ? ` — ${h.headingPath}` : ''}\n${(h.matchedExcerpt || h.parentContent).slice(0, 600)}`,
          )
          .join('\n\n');
        return { contextBlock, sources };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { contextBlock: `Knowledge Base search failed: ${msg}`, sources: [] };
      }
    }

    this.activeToolStatus.set(`Searching OpenAlex for "${call.query}"…`);
    if (!this.openAlex) {
      return { contextBlock: 'OpenAlex search service is unavailable.', sources: [] };
    }
    try {
      const res = await this.openAlex.search(call.query, { perPage: 3 });
      if (res.works.length === 0) {
        return {
          contextBlock: `OpenAlex returned no works for "${call.query}"${res.error ? ` (${res.error})` : ''}.`,
          sources: [],
        };
      }
      const sources = res.works.map(
        (w) => `OpenAlex: ${w.title} (${w.citationKey})`,
      );
      const formatted = formatOpenAlexContextBlock(res.works, 900);
      return { contextBlock: formatted.text, sources };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { contextBlock: `OpenAlex search failed: ${msg}`, sources: [] };
    }
  }

  private async completeBaTurn(modelId: string, prompt: string): Promise<string> {
    if (this.customLlm) {
      await this.customLlm.ensureModelReady(modelId);
      const res = await this.customLlm.complete({
        model: modelId,
        messages: [{ role: 'user', content: prompt }],
      });
      await this.customLlm.flushConversation();
      return res.choices[0]?.message?.content ?? '';
    }

    if (this.liteRt.activeModelId() !== modelId || this.liteRt.status() !== 'ready') {
      await this.liteRt.initialize(modelId, undefined, {
        maxNumTokens: FACTORY_MAX_CONTEXT_WINDOW,
        textOnly: true,
      });
    }
    const res = await this.liteRt.chat.completion({
      model: modelId,
      messages: [{ role: 'user', content: prompt }],
    });
    await this.liteRt.flushConversation();
    return res.choices[0]?.message?.content ?? '';
  }
}
