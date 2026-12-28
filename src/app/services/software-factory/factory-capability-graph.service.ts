import { computed, inject, Injectable, signal } from '@angular/core';
import { FactoryHarnessService } from './factory-harness.service';
import type {
  FactoryCapabilityEdgeRecord,
  FactoryCapabilityGraphSnapshot,
  FactoryCapabilityHydrationResult,
  FactoryCapabilityKind,
  FactoryCapabilityNodeRecord,
  FactoryCapabilityNodeUpsertInput,
  FactoryCapabilityRelation,
  FactoryGateContext,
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

  readonly nodes = signal<readonly FactoryCapabilityNodeRecord[]>([]);
  readonly edges = signal<readonly FactoryCapabilityEdgeRecord[]>([]);
  readonly loading = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly simulationResult = signal<FactoryCapabilityHydrationResult | null>(null);

  readonly allTags = computed(() => {
    const set = new Set<string>();
    for (const node of this.nodes()) {
      for (const tag of node.tags) set.add(tag);
    }
    return [...set].sort();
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

  async saveNode(input: FactoryCapabilityNodeUpsertInput): Promise<FactoryCapabilityNodeRecord> {
    const saved = await this.harness.upsertCapabilityNode(input);
    await this.load();
    return saved;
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
