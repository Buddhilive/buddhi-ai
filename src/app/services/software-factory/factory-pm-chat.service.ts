import { inject, Injectable, signal } from '@angular/core';
import { LiteRtLmEngineService } from '../ai-engines/litert-lm-engine.service';
import { FactoryHarnessService } from './factory-harness.service';
import { FACTORY_LLM_ADAPTER, FactoryOrchestratorService } from './factory-orchestrator.service';
import { FactoryPersistenceService } from './factory-persistence.service';
import {
  buildPmChatPackItems,
  FACTORY_MAX_ACTIVE_INPUT_TOKENS,
  FACTORY_MAX_CONTEXT_WINDOW,
  formatCapabilitiesForPrompt,
  formatEpisodicNotesForPrompt,
  parsePmChatResponse,
} from './factory-protocol';
import type {
  FactoryBlueprintDag,
  FactoryMessageRecord,
  FactoryPrdArtifact,
  FactoryProject,
  FactoryTaskRecord,
} from './factory.types';

function makeMsgId(prefix: string): string {
  return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

export interface PmChatSendResult {
  readonly customerMessage: FactoryMessageRecord;
  readonly pmMessage: FactoryMessageRecord;
  readonly createdTasks: readonly FactoryTaskRecord[];
  readonly reopenedTasks: readonly FactoryTaskRecord[];
  readonly queuedForBuild?: boolean;
}

/**
 * Manages the Customer <-> Project Manager chat channel under the strict 8K WebGPU
 * context ceiling (<= 5,600 active input tokens via Rust WASM U-curve packing).
 * Translates customer instructions into Kanban tasks and inline episodic notes.
 */
@Injectable({ providedIn: 'root' })
export class FactoryPmChatService {
  private readonly persistence = inject(FactoryPersistenceService);
  private readonly harness = inject(FactoryHarnessService);
  private readonly orchestrator = inject(FactoryOrchestratorService);
  private readonly liteRt = inject(LiteRtLmEngineService);
  private readonly customLlm = inject(FACTORY_LLM_ADAPTER, { optional: true });

  readonly isResponding = signal<boolean>(false);
  readonly lastError = signal<string | null>(null);

  async loadMessages(project: FactoryProject): Promise<readonly FactoryMessageRecord[]> {
    const existing = await this.persistence.listMessages(project.id);
    if (existing.length > 0) {
      return existing;
    }
    // Seed the project brief as the opening customer message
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

  async sendCustomerMessage(params: {
    readonly project: FactoryProject;
    readonly text: string;
    readonly prd: FactoryPrdArtifact | null;
    readonly blueprint: FactoryBlueprintDag | null;
  }): Promise<PmChatSendResult> {
    const trimmed = params.text.trim();
    if (!trimmed) {
      throw new Error('Message cannot be empty.');
    }

    this.lastError.set(null);
    const now = Date.now();
    const customerMessage: FactoryMessageRecord = {
      id: makeMsgId('msg-cust'),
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
        id: makeMsgId('msg-pm'),
        projectId: params.project.id,
        sender: 'product_manager',
        intent: 'status',
        content:
          'Received your instruction! A WebGPU build turn is currently active — pause or wait for the current phase to finish, then click "Run Pending" or resend if you want me to break it into new Kanban tasks immediately.',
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

    this.isResponding.set(true);
    try {
      const [tasks, recentMessages, episodicHits, capRes] = await Promise.all([
        this.persistence.listTasks(params.project.id),
        this.persistence.listMessages(params.project.id, 12),
        this.harness
          .searchEpisodicNotes({
            projectId: params.project.id,
            query: trimmed,
            limit: 3,
          })
          .catch(() => []),
        this.harness
          .hydrateCapabilities({
            query: `pm chat task breakdown ${trimmed}`,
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

      const packItems = buildPmChatPackItems({
        project: params.project,
        prd: params.prd,
        blueprint: params.blueprint,
        tasks,
        recentMessages: recentMessages.filter((m) => m.id !== customerMessage.id),
        customerMessage: trimmed,
        episodicText: formatEpisodicNotesForPrompt(episodicHits.map((h) => h.note)),
        capabilitiesText: capRes ? formatCapabilitiesForPrompt(capRes.nodes) : '',
      });

      const packResult = await this.harness.packContext({
        max_tokens: FACTORY_MAX_ACTIVE_INPUT_TOKENS,
        items: packItems,
      });

      const rawReply = await this.completePmTurn(params.project.modelId, packResult.prompt);
      const parsed = parsePmChatResponse(rawReply);

      // Persist confirmed customer instruction inline into episodic memory (zero auxiliary LLM)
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

      // Compute next display key (T-XX)
      let nextTaskNum = tasks.reduce((max, t) => {
        const m = /^T-(\d+)$/.exec(t.displayKey);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0);

      const createdTasks: FactoryTaskRecord[] = [];
      for (const spec of parsed.newTasks) {
        const displayKey = `T-${String(++nextTaskNum).padStart(2, '0')}`;
        const created: FactoryTaskRecord = {
          id: makeMsgId(`task-${params.project.id}`),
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
            lastAgentNote: `Reopened by PM: ${trimmed.slice(0, 100)}`,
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
        id: makeMsgId('msg-pm'),
        projectId: params.project.id,
        sender: 'product_manager',
        intent: parsed.intent,
        content: parsed.reply,
        linkedTaskIds,
        createdAt: Date.now(),
      };
      await this.persistence.appendMessage(pmMessage);

      return {
        customerMessage,
        pmMessage,
        createdTasks,
        reopenedTasks,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError.set(msg);
      throw err;
    } finally {
      this.isResponding.set(false);
    }
  }

  private async completePmTurn(modelId: string, prompt: string): Promise<string> {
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
