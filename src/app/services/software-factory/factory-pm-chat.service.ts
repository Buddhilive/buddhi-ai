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
  buildBaChatPackItems,
  FACTORY_MAX_ACTIVE_INPUT_TOKENS,
  FACTORY_MAX_CONTEXT_WINDOW,
  formatCapabilitiesForPrompt,
  formatEpisodicNotesForPrompt,
  parseBaChatResponse,
} from './factory-protocol';
import type {
  FactoryBlueprintDag,
  FactoryMessageRecord,
  FactoryPrdArtifact,
  FactoryProject,
  FactoryTaskRecord,
} from './factory.types';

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
  private readonly liteRt = inject(LiteRtLmEngineService);
  private readonly customLlm = inject(FACTORY_LLM_ADAPTER, { optional: true });
  private readonly knowledgeBase = inject(KnowledgeBaseService, { optional: true });
  private readonly openAlex = inject(OpenAlexSearchService, { optional: true });

  readonly isResponding = signal<boolean>(false);
  readonly activeToolStatus = signal<string | null>(null);
  readonly lastError = signal<string | null>(null);
  readonly kbEnabled = signal<boolean>(true);
  readonly openAlexEnabled = signal<boolean>(true);

  async loadMessages(project: FactoryProject): Promise<readonly FactoryMessageRecord[]> {
    const existing = await this.persistence.listMessages(project.id);
    if (existing.length > 0) {
      return existing;
    }
    const seedMsg: FactoryMessageRecord = {
      id: `msg:${project.id}:brief`,
      projectId: project.id,
      sender: 'customer',
      intent: 'brief',
      content: project.brief,
      linkedTaskIds: [],
      createdAt: project.createdAt,
    };
    await this.persistence.appendMessage(seedMsg);
    return [seedMsg];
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
    if (this.orchestrator.isRunning() || this.isResponding()) {
      return null;
    }
    const existing = await this.loadMessages(params.project);
    const alreadyReplied = existing.some(
      (m) => m.sender === 'business_analyst' || m.sender === 'product_manager',
    );
    if (alreadyReplied) {
      return null;
    }

    const briefMsg = existing[0];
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
    readonly customerMessageId?: string;
    readonly createdAt?: number;
  }): Promise<PmChatSendResult> {
    const trimmed = params.text.trim();
    if (!trimmed) {
      throw new Error('Message cannot be empty.');
    }

    this.lastError.set(null);
    const now = params.createdAt ?? Date.now();
    const customerMessage: FactoryMessageRecord = {
      id: params.customerMessageId ?? makeFactoryMsgId('msg-cust'),
      projectId: params.project.id,
      sender: 'customer',
      intent: 'change_request',
      content: trimmed,
      linkedTaskIds: [],
      createdAt: now,
    };
    await this.persistence.appendMessage(customerMessage);

    // WebGPU contention guard: if a build turn is actively running, defer LLM inference
    if (this.orchestrator.isRunning()) {
      const deferredMsg: FactoryMessageRecord = {
        id: makeFactoryMsgId('msg-ba'),
        projectId: params.project.id,
        sender: 'business_analyst',
        intent: 'status',
        content:
          'Received your message! A WebGPU build turn is currently active — pause or wait for the current phase to finish, then resend or click "Run Pending" so I can update the PRD or board.',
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

    return this.runBaResponseTurn({
      project: params.project,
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

  private async runBaResponseTurn(params: {
    readonly project: FactoryProject;
    readonly customerMessage: FactoryMessageRecord;
    readonly promptText: string;
    readonly prd: FactoryPrdArtifact | null;
    readonly blueprint: FactoryBlueprintDag | null;
  }): Promise<PmChatSendResult> {
    this.isResponding.set(true);
    this.activeToolStatus.set(null);
    try {
      const [tasks, recentMessages, episodicHits, capRes] = await Promise.all([
        this.persistence.listTasks(params.project.id),
        this.persistence.listMessages(params.project.id, 12),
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

      const kbOn = this.kbEnabled();
      const openAlexOn = this.openAlexEnabled();
      const episodicText = formatEpisodicNotesForPrompt(episodicHits.map((h) => h.note));
      const capabilitiesText = capRes ? formatCapabilitiesForPrompt(capRes.nodes) : '';
      const historyMessages = recentMessages.filter((m) => m.id !== params.customerMessage.id);

      const firstPack = await this.harness.packContext({
        max_tokens: FACTORY_MAX_ACTIVE_INPUT_TOKENS,
        items: buildBaChatPackItems({
          project: params.project,
          prd: params.prd,
          blueprint: params.blueprint,
          tasks,
          recentMessages: historyMessages,
          customerMessage: params.promptText,
          episodicText,
          capabilitiesText,
          kbEnabled: kbOn,
          openAlexEnabled: openAlexOn,
          allowResearchTools: kbOn || openAlexOn,
        }),
      });

      const firstRaw = await this.completeBaTurn(params.project.modelId, firstPack.prompt);
      let parsed = parseBaChatResponse(firstRaw);
      const researchSources: string[] = [];

      // Bounded 1-hop research tool execution (Knowledge Base or OpenAlex)
      if (parsed.toolCall) {
        const toolResult = await this.executeResearchTool(parsed.toolCall);
        researchSources.push(...toolResult.sources);

        const secondPack = await this.harness.packContext({
          max_tokens: FACTORY_MAX_ACTIVE_INPUT_TOKENS,
          items: buildBaChatPackItems({
            project: params.project,
            prd: params.prd,
            blueprint: params.blueprint,
            tasks,
            recentMessages: historyMessages,
            customerMessage: params.promptText,
            episodicText,
            capabilitiesText,
            kbEnabled: kbOn,
            openAlexEnabled: openAlexOn,
            researchContext: toolResult.contextBlock,
            allowResearchTools: false,
          }),
        });
        const secondRaw = await this.completeBaTurn(params.project.modelId, secondPack.prompt);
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

      const baMessage: FactoryMessageRecord = {
        id: makeFactoryMsgId('msg-ba'),
        projectId: params.project.id,
        sender: 'business_analyst',
        intent: parsed.prdDraft ? 'prd_draft' : parsed.intent,
        content: parsed.reply,
        linkedTaskIds,
        ...(parsed.prdDraft || researchSources.length > 0
          ? {
              meta: {
                ...(parsed.prdDraft ? { prdDraft: parsed.prdDraft, prdStatus: 'draft' as const } : {}),
                ...(requirementFolder ? { requirementFolder } : {}),
                ...(researchSources.length > 0 ? { researchSources } : {}),
              },
            }
          : {}),
        createdAt: Date.now(),
      };
      await this.persistence.appendMessage(baMessage);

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
      throw err;
    } finally {
      this.activeToolStatus.set(null);
      this.isResponding.set(false);
    }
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
