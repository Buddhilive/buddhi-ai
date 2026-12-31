import { Component, computed, effect, input, output, signal } from '@angular/core';
import {
  LucideAlertTriangle,
  LucideDownload,
  LucideLock,
  LucidePlus,
  LucideRotateCcw,
  LucideSave,
  LucideTrash2,
  LucideUnlink,
  LucideX,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import { LkInput } from '../../../components/ui/input';
import { LkLabel } from '../../../components/ui/label';
import { exportCapabilityToSkillMarkdown } from '../../../services/software-factory/factory-capability-graph.service';
import {
  FACTORY_ROLE_LABELS,
  type FactoryAgentCapabilityNodeRecord,
  type FactoryCapabilityEdgeRecord,
  type FactoryCapabilityKind,
  type FactoryCapabilityNodeRecord,
  type FactoryCapabilityNodeUpsertInput,
  type FactoryCapabilityPredicate,
  type FactoryCapabilityRelation,
  type FactoryRole,
} from '../../../services/software-factory/factory.types';

@Component({
  selector: 'app-capability-inspector-drawer',
  imports: [LkBadge, LkButton, LkIcon, LkInput, LkLabel],
  host: {
    class: 'flex h-full w-full flex-col border-l border-border bg-card text-card-foreground',
  },
  template: `
    <div class="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div class="min-w-0 space-y-0.5">
        <div class="flex items-center gap-1.5">
          <h2 class="truncate text-sm font-semibold">
            {{ isNew() ? 'New Custom Skill / Rule' : name() || 'Capability Inspector' }}
          </h2>
          @if (isBuiltinReadOnly()) {
            <span lkBadge variant="secondary" class="gap-1 text-[10px]">
              <lk-icon [icon]="LockIcon" size="xs" />
              <span>Seeded</span>
            </span>
          }
        </div>
        <p class="truncate font-mono text-[11px] text-muted-foreground">{{ id() }}</p>
      </div>
      <button lkButton type="button" variant="ghost" size="icon" (click)="closed.emit()">
        <lk-icon [icon]="CloseIcon" size="sm" />
      </button>
    </div>

    <div class="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
      <!-- Shared Usage Banner -->
      @if (!isNew() && attachedRoles().length > 0) {
        <div class="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-muted/20 px-3 py-2 text-[11px]">
          <span class="font-medium text-muted-foreground">
            Used by {{ attachedRoles().length }} {{ attachedRoles().length === 1 ? 'agent' : 'agents' }}:
          </span>
          @for (r of attachedRoles(); track r) {
            <span lkBadge variant="outline" class="text-[10px]">{{ roleLabel(r) }}</span>
          }
          @if (!isBuiltinReadOnly() && attachedRoles().length > 1) {
            <span class="w-full text-[10px] text-muted-foreground">
              Editing this shared custom capability updates it for all attached agents.
            </span>
          }
        </div>
      }

      <!-- Enabled Toggle -->
      <div class="space-y-2 rounded-md border border-border bg-muted/30 px-3 py-2">
        <div class="flex items-center justify-between">
          <div>
            <div class="font-medium">
              {{ agentRole() ? 'Enabled for ' + roleLabel(agentRole()!) : 'Enabled in Software Factory' }}
            </div>
            <div class="text-[11px] text-muted-foreground">
              Disabled nodes are excluded from this agent's runtime context.
            </div>
          </div>
          <input
            type="checkbox"
            class="size-4 accent-primary"
            [checked]="enabled()"
            (change)="onToggleEnabled($any($event.target).checked)"
          />
        </div>

        @if (!enabled() && dependentChildNames().length > 0) {
          <div class="flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-600 dark:text-amber-400">
            <lk-icon [icon]="WarnIcon" size="xs" class="mt-0.5 shrink-0" />
            <span>
              Cascade warning: disabling this node will also disable
              <strong>{{ dependentChildNames().length }}</strong> dependent
              {{ dependentChildNames().length === 1 ? 'node' : 'nodes' }} at runtime
              ({{ dependentChildNames().join(', ') }}).
            </span>
          </div>
        }

        @if (cascadedDisabledParents().length > 0) {
          <div class="flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-600 dark:text-amber-400">
            <lk-icon [icon]="WarnIcon" size="xs" class="mt-0.5 shrink-0" />
            <span>
              Effectively disabled at runtime because prerequisite(s) are disabled:
              <strong>{{ cascadedDisabledParents().join(', ') }}</strong>.
            </span>
          </div>
        }
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1">
          <label lkLabel for="cap-kind">Kind</label>
          <select
            id="cap-kind"
            class="h-8 w-full rounded-md border border-input bg-background px-2 text-xs disabled:opacity-60"
            [disabled]="isBuiltinReadOnly()"
            [value]="kind()"
            (change)="kind.set($any($event.target).value)"
          >
            <option value="skill">skill</option>
            <option value="rule">rule</option>
            @if (!agentRole() || !isNew()) {
              <option value="tool">tool</option>
            }
          </select>
        </div>

        <div class="space-y-1">
          <label lkLabel for="cap-token-cost">Token Cost</label>
          <input
            lkInput
            id="cap-token-cost"
            type="number"
            min="1"
            class="h-8 text-xs"
            [disabled]="isBuiltinReadOnly()"
            [value]="tokenCost()"
            (input)="tokenCost.set(+$any($event.target).value || 100)"
          />
        </div>
      </div>

      <div class="space-y-1">
        <label lkLabel for="cap-id">Node ID</label>
        <input
          lkInput
          id="cap-id"
          class="h-8 font-mono text-xs"
          [disabled]="!isNew()"
          [value]="id()"
          (input)="id.set($any($event.target).value)"
        />
      </div>

      <div class="space-y-1">
        <label lkLabel for="cap-name">Name</label>
        <input
          lkInput
          id="cap-name"
          class="h-8 text-xs"
          [disabled]="isBuiltinReadOnly()"
          [value]="name()"
          (input)="name.set($any($event.target).value)"
        />
      </div>

      <div class="space-y-1">
        <label lkLabel for="cap-desc">Description</label>
        <textarea
          id="cap-desc"
          rows="2"
          class="w-full rounded-md border border-input bg-background p-2 text-xs outline-none focus-visible:border-ring disabled:opacity-60"
          [disabled]="isBuiltinReadOnly()"
          [value]="description()"
          (input)="description.set($any($event.target).value)"
        ></textarea>
      </div>

      <div class="space-y-1">
        <label lkLabel for="cap-tags">Tags (comma separated)</label>
        <input
          lkInput
          id="cap-tags"
          class="h-8 text-xs"
          [disabled]="isBuiltinReadOnly()"
          [value]="tagsText()"
          (input)="tagsText.set($any($event.target).value)"
        />
      </div>

      <div class="space-y-1">
        <label lkLabel for="cap-playbook">Playbook / Rule Instructions</label>
        <textarea
          id="cap-playbook"
          rows="4"
          class="w-full rounded-md border border-input bg-background p-2 font-mono text-[11px] outline-none focus-visible:border-ring disabled:opacity-60"
          [disabled]="isBuiltinReadOnly()"
          [value]="playbookText()"
          (input)="playbookText.set($any($event.target).value)"
        ></textarea>
      </div>

      <div class="space-y-1">
        <label lkLabel for="cap-starter">Starter Snippet (Injected on load_skill)</label>
        <textarea
          id="cap-starter"
          rows="4"
          class="w-full rounded-md border border-input bg-background p-2 font-mono text-[11px] outline-none focus-visible:border-ring disabled:opacity-60"
          [disabled]="isBuiltinReadOnly()"
          [value]="starterSnippet()"
          (input)="starterSnippet.set($any($event.target).value)"
        ></textarea>
      </div>

      <div class="space-y-1">
        <label lkLabel for="cap-verify">Verify Check Command (Auto-run in WebContainer)</label>
        <input
          lkInput
          id="cap-verify"
          class="h-8 font-mono text-xs"
          placeholder="e.g. npx tsc --noEmit && npx vitest run"
          [disabled]="isBuiltinReadOnly()"
          [value]="verifyCheck()"
          (input)="verifyCheck.set($any($event.target).value)"
        />
      </div>

      <div class="space-y-1">
        <label lkLabel for="cap-preconds">Preconditions (JSON array)</label>
        <textarea
          id="cap-preconds"
          rows="3"
          class="w-full rounded-md border border-input bg-background p-2 font-mono text-[11px] outline-none focus-visible:border-ring disabled:opacity-60"
          [disabled]="isBuiltinReadOnly()"
          [value]="preconditionsJson()"
          (input)="preconditionsJson.set($any($event.target).value)"
        ></textarea>
      </div>

      @if (!isNew()) {
        <div class="space-y-2 border-t border-border pt-3">
          <div class="font-semibold">Agent Graph Edges</div>
          <div class="space-y-1.5">
            @for (edge of connectedEdges(); track edge.sourceId + edge.targetId + edge.relation) {
              <div class="flex items-center justify-between gap-2 rounded border border-border/70 px-2 py-1">
                <div class="min-w-0 truncate font-mono text-[11px]">
                  <span>{{ edge.sourceId }}</span>
                  <span lkBadge variant="secondary" class="mx-1 text-[10px]">{{ edge.relation }}</span>
                  <span>{{ edge.targetId }}</span>
                </div>
                <button
                  lkButton
                  type="button"
                  variant="ghost"
                  size="icon"
                  class="size-6 shrink-0 text-destructive"
                  (click)="edgeDeleted.emit(edge)"
                >
                  <lk-icon [icon]="TrashIcon" size="xs" />
                </button>
              </div>
            } @empty {
              <p class="text-[11px] text-muted-foreground">No edges connected to this node in this agent's graph.</p>
            }
          </div>

          <div class="flex items-center gap-1.5 pt-1">
            <select
              class="h-7 rounded border border-input bg-background px-1.5 text-[11px]"
              [value]="newEdgeRelation()"
              (change)="newEdgeRelation.set($any($event.target).value)"
            >
              <option value="DEPENDS_ON">DEPENDS_ON</option>
              <option value="REQUIRES">REQUIRES</option>
              <option value="APPLIES_TO">APPLIES_TO</option>
              <option value="CONFLICTS_WITH">CONFLICTS_WITH</option>
            </select>
            <select
              class="h-7 min-w-0 flex-1 rounded border border-input bg-background px-1.5 text-[11px]"
              [value]="newEdgeTargetId()"
              (change)="newEdgeTargetId.set($any($event.target).value)"
            >
              <option value="">Target node…</option>
              @for (other of otherNodes(); track other.id) {
                <option [value]="other.id">{{ other.name }} ({{ other.kind }})</option>
              }
            </select>
            <button
              lkButton
              type="button"
              size="sm"
              variant="outline"
              class="h-7 px-2"
              [disabled]="!newEdgeTargetId()"
              (click)="onAddEdge()"
            >
              <lk-icon [icon]="PlusIcon" size="xs" />
            </button>
          </div>
        </div>
      }

      @if (validationError(); as err) {
        <p class="text-xs text-destructive">{{ err }}</p>
      }
    </div>

    <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border p-3">
      <div class="flex flex-wrap items-center gap-1.5">
        @if (!isNew() && node(); as current) {
          <button
            lkButton
            type="button"
            variant="outline"
            size="sm"
            class="gap-1"
            (click)="onExportSkillMd(current)"
          >
            <lk-icon [icon]="DownloadIcon" size="xs" />
            <span>SKILL.md</span>
          </button>

          @if (current.source === 'builtin') {
            @if (!agentRole()) {
              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="gap-1"
                (click)="resetRequested.emit(current.id)"
              >
                <lk-icon [icon]="ResetIcon" size="xs" />
                <span>Reset</span>
              </button>
            }
          } @else {
            @if (agentRole()) {
              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="gap-1"
                title="Remove from this agent's graph only (stays in shared catalog)"
                (click)="detached.emit(current.id)"
              >
                <lk-icon [icon]="UnlinkIcon" size="xs" />
                <span>Detach</span>
              </button>
              <button
                lkButton
                type="button"
                variant="destructive"
                size="sm"
                class="gap-1"
                [title]="
                  attachedRoles().length > 1
                    ? 'Delete from shared catalog (removes from all ' + attachedRoles().length + ' agents)'
                    : 'Delete from shared catalog'
                "
                (click)="deleted.emit(current.id)"
              >
                <lk-icon [icon]="TrashIcon" size="xs" />
                <span>Delete{{ attachedRoles().length > 1 ? ' (' + attachedRoles().length + ')' : '' }}</span>
              </button>
            } @else {
              <button
                lkButton
                type="button"
                variant="destructive"
                size="sm"
                class="gap-1"
                (click)="deleted.emit(current.id)"
              >
                <lk-icon [icon]="TrashIcon" size="xs" />
                <span>Delete</span>
              </button>
            }
          }
        }
      </div>

      @if (!isBuiltinReadOnly()) {
        <button lkButton type="button" size="sm" class="gap-1.5" (click)="onSave()">
          <lk-icon [icon]="SaveIcon" size="xs" />
          <span>Save</span>
        </button>
      }
    </div>
  `,
})
export class CapabilityInspectorDrawerComponent {
  readonly node = input<FactoryCapabilityNodeRecord | null>(null);
  readonly agentNode = input<FactoryAgentCapabilityNodeRecord | null>(null);
  readonly agentRole = input<FactoryRole | null>(null);
  readonly isNew = input<boolean>(false);
  readonly allNodes = input.required<readonly FactoryCapabilityNodeRecord[]>();
  readonly allEdges = input.required<readonly FactoryCapabilityEdgeRecord[]>();

  readonly saved = output<FactoryCapabilityNodeUpsertInput>();
  readonly toggled = output<{ readonly id: string; readonly enabled: boolean }>();
  readonly detached = output<string>();
  readonly deleted = output<string>();
  readonly resetRequested = output<string>();
  readonly edgeAdded = output<FactoryCapabilityEdgeRecord>();
  readonly edgeDeleted = output<FactoryCapabilityEdgeRecord>();
  readonly closed = output<void>();

  protected readonly CloseIcon = LucideX;
  protected readonly SaveIcon = LucideSave;
  protected readonly TrashIcon = LucideTrash2;
  protected readonly UnlinkIcon = LucideUnlink;
  protected readonly ResetIcon = LucideRotateCcw;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly PlusIcon = LucidePlus;
  protected readonly LockIcon = LucideLock;
  protected readonly WarnIcon = LucideAlertTriangle;

  protected readonly id = signal('');
  protected readonly kind = signal<FactoryCapabilityKind>('skill');
  protected readonly name = signal('');
  protected readonly description = signal('');
  protected readonly tagsText = signal('');
  protected readonly enabled = signal(true);
  protected readonly tokenCost = signal(120);
  protected readonly playbookText = signal('');
  protected readonly starterSnippet = signal('');
  protected readonly verifyCheck = signal('');
  protected readonly preconditionsJson = signal('[]');
  protected readonly validationError = signal<string | null>(null);

  protected readonly newEdgeRelation = signal<FactoryCapabilityRelation>('DEPENDS_ON');
  protected readonly newEdgeTargetId = signal('');

  protected readonly isBuiltinReadOnly = computed(() => {
    if (this.isNew()) return false;
    return this.agentRole() !== null && this.node()?.source === 'builtin';
  });

  protected readonly attachedRoles = computed<readonly FactoryRole[]>(() => {
    return this.agentNode()?.attachedRoles ?? [];
  });

  protected readonly cascadedDisabledParents = computed<readonly string[]>(() => {
    const parentIds = this.agentNode()?.disabledByParentIds ?? [];
    if (parentIds.length === 0) return [];
    const byId = new Map(this.allNodes().map((n) => [n.id, n.name]));
    return parentIds.map((id) => byId.get(id) ?? id);
  });

  protected readonly dependentChildNames = computed<readonly string[]>(() => {
    const curId = this.node()?.id;
    if (!curId) return [];
    const byId = new Map(this.allNodes().map((n) => [n.id, n.name]));
    const childIds = new Set<string>();
    for (const edge of this.allEdges()) {
      if (
        edge.targetId === curId &&
        (edge.relation === 'DEPENDS_ON' || edge.relation === 'REQUIRES')
      ) {
        childIds.add(edge.sourceId);
      }
    }
    return [...childIds].map((id) => byId.get(id) ?? id);
  });

  protected readonly connectedEdges = computed(() => {
    const curId = this.node()?.id;
    if (!curId) return [];
    return this.allEdges().filter((e) => e.sourceId === curId || e.targetId === curId);
  });

  protected readonly otherNodes = computed(() => {
    const curId = this.node()?.id;
    return this.allNodes().filter((n) => n.id !== curId);
  });

  constructor() {
    effect(() => {
      const current = this.node();
      const creating = this.isNew();
      this.validationError.set(null);
      if (creating || !current) {
        this.id.set(`skill:custom-${Math.random().toString(36).slice(2, 7)}`);
        this.kind.set('skill');
        this.name.set('');
        this.description.set('');
        this.tagsText.set('custom');
        this.enabled.set(true);
        this.tokenCost.set(120);
        this.playbookText.set('');
        this.starterSnippet.set('');
        this.verifyCheck.set('');
        this.preconditionsJson.set(
          JSON.stringify([{ key: 'phase', op: 'in', value: ['coding', 'verification'] }], null, 2),
        );
        return;
      }

      this.id.set(current.id);
      this.kind.set(current.kind);
      this.name.set(current.name);
      this.description.set(current.description);
      this.tagsText.set(current.tags.join(', '));
      this.enabled.set(current.enabled);
      this.tokenCost.set(current.tokenCost);
      const pb =
        typeof current.payload['playbook'] === 'string'
          ? current.payload['playbook']
          : typeof current.payload['rule'] === 'string'
            ? current.payload['rule']
            : '';
      this.playbookText.set(pb);
      this.starterSnippet.set(
        typeof current.payload['starter_snippet'] === 'string'
          ? current.payload['starter_snippet']
          : '',
      );
      this.verifyCheck.set(
        typeof current.payload['verify_check'] === 'string' ? current.payload['verify_check'] : '',
      );
      this.preconditionsJson.set(JSON.stringify(current.preconditions, null, 2));
    });
  }

  protected roleLabel(role: FactoryRole): string {
    return FACTORY_ROLE_LABELS[role] ?? role;
  }

  protected onToggleEnabled(next: boolean): void {
    this.enabled.set(next);
    const current = this.node();
    if (!this.isNew() && current && this.agentRole() !== null) {
      this.toggled.emit({ id: current.id, enabled: next });
    }
  }

  protected onSave(): void {
    if (this.isBuiltinReadOnly()) return;
    const cleanId = this.id().trim();
    const cleanName = this.name().trim();
    if (!cleanId || !cleanName) {
      this.validationError.set('ID and Name are required.');
      return;
    }

    let preconditions: FactoryCapabilityPredicate[] = [];
    try {
      const parsed = JSON.parse(this.preconditionsJson() || '[]');
      if (!Array.isArray(parsed)) throw new Error('Must be a JSON array');
      preconditions = parsed as FactoryCapabilityPredicate[];
    } catch (err) {
      this.validationError.set(
        `Invalid preconditions JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }

    const basePayload: Record<string, unknown> = { ...(this.node()?.payload ?? {}) };
    if (this.kind() === 'rule') {
      basePayload['rule'] = this.playbookText().trim();
      delete basePayload['playbook'];
    } else if (this.playbookText().trim()) {
      basePayload['playbook'] = this.playbookText().trim();
    }
    if (this.starterSnippet().trim()) {
      basePayload['starter_snippet'] = this.starterSnippet().trim();
    } else {
      delete basePayload['starter_snippet'];
    }
    if (this.verifyCheck().trim()) {
      basePayload['verify_check'] = this.verifyCheck().trim();
    } else {
      delete basePayload['verify_check'];
    }

    const tags = this.tagsText()
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    this.saved.emit({
      id: cleanId,
      kind: this.kind(),
      name: cleanName,
      description: this.description().trim(),
      payload: basePayload,
      preconditions,
      tokenCost: this.tokenCost(),
      enabled: this.enabled(),
      tags,
      source: this.isNew() ? 'user' : this.node()?.source ?? 'user',
      isCustomized: this.isNew() ? false : this.node()?.source === 'builtin',
    });
  }

  protected onAddEdge(): void {
    const curId = this.node()?.id;
    const target = this.newEdgeTargetId();
    if (!curId || !target) return;
    this.edgeAdded.emit({
      sourceId: curId,
      targetId: target,
      relation: this.newEdgeRelation(),
      weight: 1.0,
    });
    this.newEdgeTargetId.set('');
  }

  protected onExportSkillMd(current: FactoryCapabilityNodeRecord): void {
    const md = exportCapabilityToSkillMarkdown(current);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${current.name}.SKILL.md`;
    a.click();
    URL.revokeObjectURL(url);
  }
}
