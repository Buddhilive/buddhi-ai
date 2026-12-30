import { inject, Injectable } from '@angular/core';
import { MemoryService } from '../memory/memory.service';
import type { Mem0RelationOperation } from '../memory/memory.types';
import { ClassroomDbService } from './classroom-db.service';
import {
  computeAmemCrossLinks,
  extractAmemCandidatesFromBundles,
  type AmemCandidateTarget,
} from './classroom-amem.utils';
import type {
  ClassroomCrossSessionLink,
  ConceptGraphNodeRecord,
} from './classroom.types';

export type { AmemCandidateTarget } from './classroom-amem.utils';
export {
  computeAmemCrossLinks,
  computeLexicalOverlap,
  extractAmemCandidatesFromBundles,
  formatAmemRecallHints,
} from './classroom-amem.utils';

@Injectable({ providedIn: 'root' })
export class ClassroomAmemService {
  private readonly db = inject(ClassroomDbService);
  private readonly memory = inject(MemoryService);

  /**
   * Computes cross-session links for an active concept against prior classroom
   * sessions (L1/L2 Trace Forest + concepts) and global Mem0 facts.
   * Falls back cleanly to lexical overlap when embeddings are unavailable.
   */
  async findCrossSessionLinks(
    currentSessionId: string,
    activeConcept: Pick<ConceptGraphNodeRecord, 'id' | 'label' | 'summary'>,
    maxLinks = 3,
  ): Promise<ClassroomCrossSessionLink[]> {
    const candidates: AmemCandidateTarget[] = [];

    // 1. Pull prior classroom sessions (excluding current)
    try {
      const sessions = await this.db.listSessions(undefined, 20);
      const others = sessions.filter((s) => s.id !== currentSessionId).slice(0, 8);
      const bundles = await Promise.all(
        others.map((s) => this.db.getSession(s.id).catch(() => null)),
      );
      const valid = bundles.filter((b): b is NonNullable<typeof b> => b !== null);
      candidates.push(...extractAmemCandidatesFromBundles(valid));
    } catch (err) {
      console.warn('[ClassroomAmem] Failed to load prior sessions:', err);
    }

    // 2. Pull matching Mem0 / archival facts via existing MemoryService search
    try {
      const result = await this.memory.searchArchival({
        query: `${activeConcept.label} ${activeConcept.summary}`.slice(0, 200),
        limit: 4,
      });
      for (const hit of result.items) {
        if (hit.content.includes(currentSessionId)) continue;
        const isWeakness = /weakness|needs focus|struggle|misconception/i.test(hit.content);
        candidates.push({
          sessionId: hit.threadId ?? 'mem0',
          sessionTitle: 'Prior Memory',
          conceptId: null,
          label: hit.tags[0] ?? 'Remembered Fact',
          text: hit.content,
          isWeakness,
          vectorScore: result.mode === 'hybrid' ? 0.55 : null,
        });
      }
    } catch {
      // Optional: archival search can be empty or unavailable on first run
    }

    if (candidates.length === 0) return [];

    const links = computeAmemCrossLinks(activeConcept, candidates, {
      minScore: 0.14,
      maxLinks,
    });

    // 3. Mirror strong cross-links into global Mem0 relations (best-effort)
    if (links.length > 0) {
      try {
        const relationOps: Mem0RelationOperation[] = links.slice(0, 2).map((link) => ({
          op: 'ADD',
          source: activeConcept.label,
          sourceType: 'concept',
          relation: link.relation,
          target: link.targetLabel,
          targetType: 'concept',
          scope: 'user',
        }));
        await this.memory.applyMem0Batch({
          threadId: currentSessionId,
          factOps: [],
          relationOps,
        });
      } catch {
        // Non-blocking best-effort mirror
      }
    }

    return links;
  }
}
