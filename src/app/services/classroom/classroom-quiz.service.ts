import { inject, Injectable } from '@angular/core';
import { nanoid } from 'nanoid';
import { ModelEngineCoordinatorService } from '../ai-engines/model-engine-coordinator.service';
import {
  buildHeuristicQuizQuestions,
  gradeMcqAnswer,
  gradeShortAnswerHeuristic,
  parseSlmGradingJson,
  parseSlmQuizJson,
  selectWeakQuizTargets,
} from './classroom-quiz.utils';
import type {
  ClassroomLearnerProfile,
  ClassroomQuizAnswerRecord,
  ClassroomQuizQuestion,
  ClassroomQuizState,
  ClassroomSlideCard,
  ConceptGraphNodeRecord,
  EffectiveMasterySnapshot,
} from './classroom.types';

export {
  buildHeuristicQuizQuestions,
  gradeMcqAnswer,
  gradeShortAnswerHeuristic,
  selectWeakQuizTargets,
} from './classroom-quiz.utils';

@Injectable({ providedIn: 'root' })
export class ClassroomQuizService {
  private readonly coordinator = inject(ModelEngineCoordinatorService);

  async generateQuiz(params: {
    readonly sessionTitle: string;
    readonly concepts: readonly ConceptGraphNodeRecord[];
    readonly slides: readonly ClassroomSlideCard[];
    readonly snapshots: readonly EffectiveMasterySnapshot[];
    readonly learnerProfile: ClassroomLearnerProfile;
    readonly maxQuestions?: number;
  }): Promise<ClassroomQuizState> {
    const targets = selectWeakQuizTargets(
      params.concepts,
      params.slides,
      params.snapshots,
      params.learnerProfile,
      params.maxQuestions ?? 4,
    );

    const heuristicQuestions = buildHeuristicQuizQuestions(targets, params.concepts);
    const engine = this.coordinator.activeEngine();
    const modelId = this.coordinator.activeModelId();
    const canUseSlm = Boolean(engine && this.coordinator.engineStatus() === 'ready' && modelId);

    let questions: ClassroomQuizQuestion[] = heuristicQuestions;
    let generatedBy: 'slm' | 'heuristic' = 'heuristic';

    if (canUseSlm && engine && modelId && targets.length > 0) {
      try {
        const targetSummary = targets
          .map(
            (t, i) =>
              `${i + 1}. "${t.label}" (${t.targetReason}): ${t.summary.slice(0, 160)}`,
          )
          .join('\n');

        const res = await engine.chat.completion({
          model: modelId,
          rawMode: true,
          temperature: 0.35,
          max_tokens: 550,
          messages: [
            {
              role: 'system',
              content:
                'Generate a formative quiz targeting learner weaknesses. Respond with ONLY valid JSON: {"questions":[{"type":"mcq"|"short_answer","prompt":string,"options"?:string[4],"correctOptionIndex"?:number,"expectedAnswer":string}]}. Mix mcq and short_answer.',
            },
            {
              role: 'user',
              content: `Lesson: ${params.sessionTitle}\nTarget concepts:\n${targetSummary}\nGenerate ${targets.length} concise questions.`,
            },
          ],
        });
        const raw = res.choices[0]?.message?.content ?? '';
        const parsed = parseSlmQuizJson(raw, targets);
        if (parsed) {
          questions = parsed;
          generatedBy = 'slm';
        }
      } catch (err) {
        console.warn('[ClassroomQuiz] SLM quiz generation failed, using heuristic:', err);
      }
    }

    return {
      id: `quiz_${nanoid(10)}`,
      generatedBy,
      generatedAt: Date.now(),
      questions,
      answers: [],
      completedAt: null,
    };
  }

  async gradeAnswer(
    question: ClassroomQuizQuestion,
    input: { readonly userAnswer: string; readonly selectedOptionIndex: number | null },
  ): Promise<ClassroomQuizAnswerRecord> {
    if (question.type === 'mcq' && input.selectedOptionIndex !== null) {
      return gradeMcqAnswer(question, input.selectedOptionIndex);
    }

    const heuristic = gradeShortAnswerHeuristic(question, input.userAnswer);
    const engine = this.coordinator.activeEngine();
    const modelId = this.coordinator.activeModelId();
    const canUseSlm = Boolean(engine && this.coordinator.engineStatus() === 'ready' && modelId);

    if (!canUseSlm || !engine || !modelId || !input.userAnswer.trim()) {
      return heuristic;
    }

    try {
      const res = await engine.chat.completion({
        model: modelId,
        rawMode: true,
        temperature: 0.1,
        max_tokens: 140,
        messages: [
          {
            role: 'system',
            content:
              'Grade a learner short answer fairly against the expected concept. Respond with ONLY valid JSON: {"score":0.0-1.0,"isCorrect":boolean,"feedback":string}. Keep feedback to 1 concise sentence.',
          },
          {
            role: 'user',
            content: `Question: ${question.prompt}\nExpected: ${question.expectedAnswer}\nLearner Answer: ${input.userAnswer.trim()}`,
          },
        ],
      });
      const raw = res.choices[0]?.message?.content ?? '';
      const parsed = parseSlmGradingJson(raw);
      if (parsed) {
        return {
          questionId: question.id,
          conceptId: question.conceptId,
          userAnswer: input.userAnswer.trim(),
          selectedOptionIndex: null,
          isCorrect: parsed.isCorrect,
          score: parsed.score,
          feedback: parsed.feedback,
          gradedBy: 'slm',
          answeredAt: Date.now(),
        };
      }
    } catch (err) {
      console.warn('[ClassroomQuiz] SLM grading failed, using heuristic:', err);
    }

    return heuristic;
  }
}
