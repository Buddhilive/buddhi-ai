import { inject, Injectable } from '@angular/core';
import { ModelEngineCoordinatorService } from '../ai-engines/model-engine-coordinator.service';
import { ClassroomDbService } from './classroom-db.service';
import {
  buildHeuristicLesson,
  clampLessonText,
  formatChunksWithinBudget,
  parseLessonJson,
} from './classroom-synthesizer.utils';
import type { ClassroomLessonPlan, ClassroomSampledChunk } from './classroom.types';

export interface SynthesizeLessonOptions {
  readonly documentIds: readonly string[];
  readonly topic?: string;
  readonly maxChunks?: number;
  readonly signal?: AbortSignal;
}

export interface SynthesizeLessonResult {
  readonly title: string;
  readonly topic: string;
  readonly lessonPlan: ClassroomLessonPlan;
  readonly sampledChunks: readonly ClassroomSampledChunk[];
}

@Injectable({ providedIn: 'root' })
export class ClassroomSynthesizerService {
  private readonly db = inject(ClassroomDbService);
  private readonly coordinator = inject(ModelEngineCoordinatorService);

  async synthesizeLesson(options: SynthesizeLessonOptions): Promise<SynthesizeLessonResult> {
    const topic = (options.topic ?? '').trim();
    const chunks = await this.db.sampleChunks(options.documentIds, options.maxChunks ?? 12);
    if (chunks.length === 0) {
      throw new Error('No ready text chunks were found in the selected Knowledge Base documents.');
    }

    const docNames = [...new Set(chunks.map((c) => c.documentTitle))];
    const defaultTitle =
      topic || (docNames.length === 1 ? docNames[0] : `${docNames[0]} + ${docNames.length - 1} docs`);

    const engine = this.coordinator.activeEngine();
    const modelId = this.coordinator.activeModelId();

    let lessonPlan: ClassroomLessonPlan | null = null;
    if (engine && this.coordinator.engineStatus() === 'ready' && modelId) {
      try {
        const contextBlock = formatChunksWithinBudget(chunks);
        const systemPrompt = [
          'You are an instructional designer creating a concise 4 to 6 slide lesson plan strictly from the provided Knowledge Base chunks.',
          'Return ONLY valid JSON matching this schema (no markdown commentary):',
          '{"overview":"string","slides":[{"title":"string","summary":"string","keyPoints":["string"],"teacherIntro":"string","checkQuestion":"string","difficulty":0.4,"chunkIndices":[0,1],"misconception":{"statement":"string","correctionHint":"string","triggerKeywords":["word"]}}]}',
          'Rules: Use 4 to 6 sequential slides. Ground every claim strictly in the chunks. For each slide, include a plausible misconception a student classmate (Sam) might hold and a brief correctionHint grounded in the chunk. Keep each string concise.',
        ].join('\n');

        const userPrompt = [
          topic ? `Learner focus / topic: ${topic}` : 'Learner focus: Core concepts in order',
          '',
          'Knowledge Base Chunks:',
          contextBlock,
        ].join('\n');

        const res = await engine.chat.completion(
          {
            model: modelId,
            rawMode: true,
            temperature: 0.2,
            max_tokens: 1200,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          },
          { signal: options.signal },
        );

        const content = res.choices[0]?.message?.content ?? '';
        lessonPlan = parseLessonJson(content, chunks, defaultTitle, modelId);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
        console.warn('[ClassroomSynthesizer] SLM synthesis failed, using heuristic fallback:', err);
      }
    }

    if (!lessonPlan) {
      lessonPlan = buildHeuristicLesson(chunks, topic);
    }

    return {
      title: clampLessonText(defaultTitle, 90),
      topic: topic || defaultTitle,
      lessonPlan,
      sampledChunks: chunks,
    };
  }
}
