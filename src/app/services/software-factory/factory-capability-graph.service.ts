import { computed, inject, Injectable, signal } from '@angular/core';
import { estimateAgentCapabilityFootprint } from './factory-agent-profiles';
import { FactoryHarnessService } from './factory-harness.service';
import type {
  FactoryAgentCapabilityGraphSnapshot,
  FactoryAgentCapabilityNodeRecord,
  FactoryCapabilityEdgeRecord,
  FactoryCapabilityGraphSnapshot,
  FactoryCapabilityHydrationResult,
  FactoryCapabilityKind,
  FactoryCapabilityNodeRecord,
  FactoryCapabilityNodeUpsertInput,
  FactoryCapabilityRelation,
  FactoryGateContext,
  FactoryRole,
} from './factory.types';

/**
 * Serializes a single capability node to a `SKILL.md` file with YAML frontmatter.
 */
export function exportCapabilityToSkillMarkdown(node: FactoryCapabilityNodeRecord): string {
  const playbook = typeof node.payload['playbook'] === 'string' ? node.payload['playbook'] : '';
  const rule = typeof node.payload['rule'] === 'string' ? node.payload['rule'] : '';
  const starter =
    typeof node.payload['starter_snippet'] === 'string' ? node.payload['starter_snippet'] : '';
  const verify =
    typeof node.payload['verify_check'] === 'string' ? node.payload['verify_check'] : '';

  const lines: string[] = [
    '---',
    `id: ${node.id}`,
    `kind: ${node.kind}`,
    `name: ${node.name}`,
    `description: ${JSON.stringify(node.description)}`,
    `enabled: ${node.enabled}`,
    `tags: ${JSON.stringify(node.tags)}`,
    `verify_check: ${JSON.stringify(verify)}`,
    '---',
    '',
    `# ${node.name}`,
    '',
    node.description,
    '',
  ];

  if (playbook) {
    lines.push('## Playbook', '', playbook, '');
  }
  if (rule) {
    lines.push('## Rule', '', rule, '');
  }
  if (starter) {
    lines.push('## Starter Snippet', '', '```tsx', starter, '```', '');
  }
  return lines.join('\n');
}

/**
 * Parses a `SKILL.md` document (YAML frontmatter + markdown sections) into a capability upsert input.
 */
export function importCapabilityFromSkillMarkdown(raw: string): FactoryCapabilityNodeUpsertInput {
  const trimmed = raw.trim();
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(trimmed);
  const meta: Record<string, string> = {};
  let body = trimmed;

  if (fmMatch) {
    body = fmMatch[2].trim();
    for (const line of fmMatch[1].split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx <= 0) continue;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      meta[key] = val;
    }
  }

  const unquote = (s: string | undefined, fallback = ''): string => {
    if (!s) return fallback;
    try {
      const parsed = JSON.parse(s);
      return typeof parsed === 'string' ? parsed : fallback;
    } catch {
      return s.replace(/^['"]|['"]$/g, '');
    }
  };

  const kindRaw = unquote(meta['kind'], 'skill');
  const kind: FactoryCapabilityKind =
    kindRaw === 'tool' || kindRaw === 'rule' || kindRaw === 'skill' ? kindRaw : 'skill';
  const name = unquote(meta['name'], 'custom-skill');
  const id = unquote(meta['id'], `${kind}:${name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`);
  const description = unquote(meta['description'], `Imported ${kind} capability ${name}`);
  const enabled = meta['enabled'] !== 'false';
  const verifyCheck = unquote(meta['verify_check'], '');

  let tags: string[] = [];
  if (meta['tags']) {
    try {
      const parsed = JSON.parse(meta['tags']);
      if (Array.isArray(parsed)) {
        tags = parsed.filter((t): t is string => typeof t === 'string');
      }
    } catch {
      tags = meta['tags']
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
    }
  }

  const starterMatch = /## Starter Snippet[\s\S]*?```[^\n]*\r?\n([\s\S]*?)\r?\n```/.exec(body);
  const playbookMatch = /## Playbook\s*\r?\n([\s\S]*?)(?=\r?\n## |\s*$)/.exec(body);
  const ruleMatch = /## Rule\s*\r?\n([\s\S]*?)(?=\r?\n## |\s*$)/.exec(body);

  const payload: Record<string, unknown> = {};
  if (playbookMatch?.[1]?.trim()) {
    payload['playbook'] = playbookMatch[1].trim();
  } else if (kind === 'skill' && body) {
    payload['playbook'] = body;
  }
  if (ruleMatch?.[1]?.trim()) {
    payload['rule'] = ruleMatch[1].trim();
  }
  if (starterMatch?.[1]?.trim()) {
    payload['starter_snippet'] = starterMatch[1].trim();
  }
  if (verifyCheck) {
    payload['verify_check'] = verifyCheck;
  }

  return {
    id,
    kind,
    name,
    description,
    payload,
    preconditions: [{ key: 'phase', op: 'in', value: ['coding', 'verification'] }],
    enabled,
    tags,
    source: 'user',
    isCustomized: false,
  };
}

/**
 * Signal-backed store for `/app/factory/capabilities`:
 * manages CRUD, toggles, JSON/SKILL.md import-export, Reset to Defaults, and Gate Simulator.
 */
@Injectable({ providedIn: 'root' })
export class FactoryCapabilityGraphService {
  private readonly harness = inject(FactoryHarnessService);

  readonly selectedRole = signal<FactoryRole>('engineer');
  readonly nodes = signal<readonly FactoryCapabilityNodeRecord[]>([]);
  readonly edges = signal<readonly FactoryCapabilityEdgeRecord[]>([]);
  readonly agentNodes = signal<readonly FactoryAgentCapabilityNodeRecord[]>([]);
  readonly agentEdges = signal<readonly FactoryCapabilityEdgeRecord[]>([]);
  readonly catalogNodes = signal<readonly FactoryCapabilityNodeRecord[]>([]);
  readonly roleUsageMap = signal<Readonly<Record<string, readonly FactoryRole[]>>>({});
  readonly loading = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly simulationResult = signal<FactoryCapabilityHydrationResult | null>(null);

  readonly allTags = computed(() => {
    const set = new Set<string>();
    for (const node of this.agentNodes().length > 0 ? this.agentNodes() : this.nodes()) {
      for (const tag of node.tags) set.add(tag);
    }
    return [...set].sort();
  });

  readonly agentTools = computed(() =>
    this.agentNodes().filter((n) => n.kind === 'tool'),
  );

  readonly agentFootprint = computed(() =>
    estimateAgentCapabilityFootprint(this.agentNodes()),
  );

  readonly unattachedCatalogNodes = computed(() => {
    const attached = new Set(this.agentNodes().map((n) => n.id));
    return this.catalogNodes().filter((n) => n.kind !== 'tool' && !attached.has(n.id));
  });

  async load(): Promise<FactoryCapabilityGraphSnapshot> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const snap = await this.harness.listCapabilities();
      this.nodes.set(snap.nodes);
      this.edges.set(snap.edges);
      return snap;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      this.loading.set(false);
    }
  }

  async loadForRole(role: FactoryRole): Promise<FactoryAgentCapabilityGraphSnapshot> {
    this.selectedRole.set(role);
    this.loading.set(true);
    this.error.set(null);
    try {
      const snap = await this.harness.listAgentCapabilities(role);
      this.agentNodes.set(snap.nodes);
      this.agentEdges.set(snap.edges);
      this.catalogNodes.set(snap.catalogNodes);
      this.roleUsageMap.set(snap.roleUsageMap);
      this.nodes.set(snap.nodes);
      this.edges.set(snap.edges);
      return snap;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      this.loading.set(false);
    }
  }

  async saveNode(input: FactoryCapabilityNodeUpsertInput): Promise<FactoryCapabilityNodeRecord> {
    const saved = await this.harness.upsertCapabilityNode(input);
    await this.load();
    return saved;
  }

  async saveCustomNodeForRole(
    role: FactoryRole,
    input: FactoryCapabilityNodeUpsertInput,
  ): Promise<FactoryCapabilityNodeRecord> {
    const saved = await this.harness.upsertCapabilityNode({
      ...input,
      source: input.source ?? 'user',
    });
    await this.harness.attachCapabilityToAgent({
      role,
      nodeId: saved.id,
      enabled: input.enabled ?? true,
      source: saved.source,
    });
    await this.loadForRole(role);
    return saved;
  }

  async attachFromCatalog(role: FactoryRole, nodeId: string): Promise<void> {
    await this.harness.attachCapabilityToAgent({
      role,
      nodeId,
      enabled: true,
      source: 'user',
    });
    await this.loadForRole(role);
  }

  async detachFromRole(role: FactoryRole, nodeId: string): Promise<void> {
    await this.harness.detachCapabilityFromAgent(role, nodeId);
    await this.loadForRole(role);
  }

  async deleteFromCatalogForRole(role: FactoryRole, nodeId: string): Promise<void> {
    await this.harness.deleteCapabilityNode(nodeId);
    await this.loadForRole(role);
  }

  async toggleForRole(role: FactoryRole, nodeId: string, enabled: boolean): Promise<void> {
    await this.harness.toggleAgentCapability(role, nodeId, enabled);
    await this.loadForRole(role);
  }

  async saveEdgeForRole(role: FactoryRole, edge: FactoryCapabilityEdgeRecord): Promise<void> {
    await this.harness.upsertAgentCapabilityEdge(role, edge);
    await this.loadForRole(role);
  }

  async deleteEdgeForRole(
    role: FactoryRole,
    sourceId: string,
    targetId: string,
    relation: FactoryCapabilityRelation,
  ): Promise<void> {
    await this.harness.deleteAgentCapabilityEdge(role, sourceId, targetId, relation);
    await this.loadForRole(role);
  }

  async resetAgentDefaults(role: FactoryRole): Promise<void> {
    await this.harness.resetAgentCapabilities(role);
    await this.loadForRole(role);
  }

  exportAgentGraphJson(role: FactoryRole): string {
    return JSON.stringify(
      {
        version: 2,
        role,
        exportedAt: new Date().toISOString(),
        nodes: this.agentNodes(),
        edges: this.agentEdges(),
      },
      null,
      2,
    );
  }

  async importGraphJsonForRole(
    role: FactoryRole,
    rawJson: string,
  ): Promise<{ nodes: number; edges: number }> {
    const parsed = JSON.parse(rawJson) as {
      nodes?: FactoryCapabilityNodeUpsertInput[];
      edges?: FactoryCapabilityEdgeRecord[];
    };
    let nodeCount = 0;
    let edgeCount = 0;
    for (const node of parsed.nodes ?? []) {
      const saved = await this.harness.upsertCapabilityNode({
        ...node,
        source: node.source ?? 'user',
      });
      await this.harness.attachCapabilityToAgent({
        role,
        nodeId: saved.id,
        enabled: node.enabled ?? true,
        source: saved.source,
      });
      nodeCount++;
    }
    for (const edge of parsed.edges ?? []) {
      await this.harness.upsertAgentCapabilityEdge(role, edge);
      edgeCount++;
    }
    await this.loadForRole(role);
    return { nodes: nodeCount, edges: edgeCount };
  }

  async importSkillMarkdownForRole(
    role: FactoryRole,
    rawMd: string,
  ): Promise<FactoryCapabilityNodeRecord> {
    const input = importCapabilityFromSkillMarkdown(rawMd);
    return this.saveCustomNodeForRole(role, input);
  }

  async deleteNode(id: string): Promise<void> {
    await this.harness.deleteCapabilityNode(id);
    await this.load();
  }

  async toggleNode(id: string, enabled: boolean): Promise<void> {
    await this.harness.toggleCapabilityNode(id, enabled);
    await this.load();
  }

  async saveEdge(edge: FactoryCapabilityEdgeRecord): Promise<void> {
    await this.harness.upsertCapabilityEdge(edge);
    await this.load();
  }

  async deleteEdge(
    sourceId: string,
    targetId: string,
    relation: FactoryCapabilityRelation,
  ): Promise<void> {
    await this.harness.deleteCapabilityEdge(sourceId, targetId, relation);
    await this.load();
  }

  async resetDefaults(nodeId?: string): Promise<void> {
    await this.harness.resetBuiltinCapabilities(nodeId);
    await this.load();
  }

  exportGraphJson(): string {
    return JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        nodes: this.nodes(),
        edges: this.edges(),
      },
      null,
      2,
    );
  }

  async importGraphJson(rawJson: string): Promise<{ nodes: number; edges: number }> {
    const parsed = JSON.parse(rawJson) as {
      nodes?: FactoryCapabilityNodeUpsertInput[];
      edges?: FactoryCapabilityEdgeRecord[];
    };
    let nodeCount = 0;
    let edgeCount = 0;
    for (const node of parsed.nodes ?? []) {
      await this.harness.upsertCapabilityNode({
        ...node,
        source: node.source ?? 'user',
      });
      nodeCount++;
    }
    for (const edge of parsed.edges ?? []) {
      await this.harness.upsertCapabilityEdge(edge);
      edgeCount++;
    }
    await this.load();
    return { nodes: nodeCount, edges: edgeCount };
  }

  async importSkillMarkdown(rawMd: string): Promise<FactoryCapabilityNodeRecord> {
    const input = importCapabilityFromSkillMarkdown(rawMd);
    return this.saveNode(input);
  }

  async runGateSimulation(params: {
    readonly query: string;
    readonly context: FactoryGateContext;
    readonly tokenBudget: number;
  }): Promise<FactoryCapabilityHydrationResult> {
    const res = await this.harness.hydrateCapabilities({
      query: params.query,
      context: params.context,
      tokenBudget: params.tokenBudget,
    });
    this.simulationResult.set(res);
    return res;
  }

  clearSimulation(): void {
    this.simulationResult.set(null);
  }
}
