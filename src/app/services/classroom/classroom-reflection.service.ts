import { inject, Injectable } from '@angular/core';
import { ModelEngineCoordinatorService } from '../ai-engines/model-engine-coordinator.service';
import { MemoryService } from '../memory/memory.service';
import type { Mem0FactOperation, Mem0RelationOperation } from '../memory/memory.types';
import {
  dedupeReflectionStrings,
  extractClassroomProfileHeuristic,
  parseSlmReflectionJson,
  type ClassroomReflectionInput,
  type ClassroomReflectionOutput,
} from './classroom-reflection.utils';

export type { ClassroomReflectionInput, ClassroomReflectionOutput } from './classroom-reflection.utils';
export { extractClassroomProfileHeuristic, parseSlmReflectionJson } from './classroom-reflection.utils';

@Injectable({ providedIn: 'root' })
export class ClassroomReflectionService {
  private readonly coordinator = inject(ModelEngineCoordinatorService);
  private readonly memory = inject(MemoryService);

  async extractLearnerProfile(
    input: ClassroomReflectionInput,
  ): Promise<ClassroomReflectionOutput> {
    const engine = this.coordinator.activeEngine();
    const modelId = this.coordinator.activeModelId();
    const canUseSlm = Boolean(engine && this.coordinator.engineStatus() === 'ready' && modelId);

    const heuristic = extractClassroomProfileHeuristic(input);
    if (!canUseSlm || !engine || !modelId || input.dialogEntries.length === 0) {
      return { ...heuristic, mirroredToGlobalMem0: false };
    }

    const transcript = input.dialogEntries
      .slice(-8)
      .map((t) => `${t.speakerLabel}: ${t.text.slice(0, 220)}`)
      .join('\n');

    const conceptTitle = input.activeConcept?.label ?? input.sessionTitle;
    let output: Omit<ClassroomReflectionOutput, 'mirroredToGlobalMem0'> = heuristic;

    try {
      const res = await engine.chat.completion({
        model: modelId,
        rawMode: true,
        temperature: 0.2,
        max_tokens: 220,
        messages: [
          {
            role: 'system',
            content:
              'You extract compact learner strengths (D_s), weaknesses (D_w), and misconceptions from a classroom snippet. Respond with ONLY valid JSON: {"strengths": string[], "weaknesses": string[], "misconceptions": string[], "event": "strong_explanation" | "struggled" | "reflection_boost"}. Max 3 short items per array.',
          },
          {
            role: 'user',
            content: `Topic: ${conceptTitle}\n\nRecent turns:\n${transcript}`,
          },
        ],
      });
      const raw = res.choices[0]?.message?.content ?? '';
      const parsed = parseSlmReflectionJson(raw);
      if (parsed) {
        const learnerTurnsCount = input.dialogEntries.filter((e) => e.speaker === 'learner').length;
        output = {
          profile: {
            strengths: dedupeReflectionStrings(
              [...parsed.strengths, ...input.existingProfile.strengths],
              5,
            ),
            weaknesses: dedupeReflectionStrings(
              [...parsed.weaknesses, ...input.existingProfile.weaknesses],
              5,
            ),
            misconceptions: dedupeReflectionStrings(
              [...parsed.misconceptions, ...input.existingProfile.misconceptions],
              5,
            ),
            source: 'slm',
            lastAnalyzedAt: Date.now(),
            analyzedTurnCount: learnerTurnsCount,
          },
          conceptMisconceptions: dedupeReflectionStrings(
            [...parsed.misconceptions, ...heuristic.conceptMisconceptions],
            4,
          ),
          masteryEvent: parsed.event ?? heuristic.masteryEvent,
        };
      }
    } catch (err) {
      console.warn('[ClassroomReflection] SLM extraction failed, using heuristic:', err);
    }

    // Mirror extracted learner facts into global Mem0 tables when SLM is ready.
    let mirrored = false;
    try {
      const factOps: Mem0FactOperation[] = [];
      const relationOps: Mem0RelationOperation[] = [];

      for (const s of output.profile.strengths.slice(0, 2)) {
        factOps.push({
          op: 'ADD',
          text: `[Classroom] Strength (${conceptTitle}): ${s}`,
          scope: 'user',
          tags: ['classroom', 'strength', input.sessionId],
        });
        relationOps.push({
          op: 'ADD',
          source: 'Learner',
          sourceType: 'person',
          relation: 'demonstrated_strength_in',
          target: conceptTitle,
          targetType: 'concept',
          scope: 'user',
        });
      }
      for (const w of output.profile.weaknesses.slice(0, 2)) {
        factOps.push({
          op: 'ADD',
          text: `[Classroom] Weakness (${conceptTitle}): ${w}`,
          scope: 'user',
          tags: ['classroom', 'weakness', input.sessionId],
        });
        relationOps.push({
          op: 'ADD',
          source: 'Learner',
          sourceType: 'person',
          relation: 'needs_review_in',
          target: conceptTitle,
          targetType: 'concept',
          scope: 'user',
        });
      }

      if (factOps.length > 0 || relationOps.length > 0) {
        await this.memory.applyMem0Batch({
          threadId: input.sessionId,
          factOps,
          relationOps,
        });
        mirrored = true;
      }
    } catch (err) {
      console.warn('[ClassroomReflection] Global Mem0 mirror skipped:', err);
    }

    return { ...output, mirroredToGlobalMem0: mirrored };
  }
}
