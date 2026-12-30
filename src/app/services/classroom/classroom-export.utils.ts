import type {
  ClassroomCrossSessionLink,
  ClassroomDialogEntry,
  ClassroomLearnerProfile,
  ClassroomLessonPlan,
  ClassroomQuizState,
  ClassroomSessionRecord,
  EffectiveMasterySnapshot,
} from './classroom.types';

export interface ClassroomMarkdownExportInput {
  readonly session: ClassroomSessionRecord;
  readonly lessonPlan: ClassroomLessonPlan;
  readonly snapshots: readonly EffectiveMasterySnapshot[];
  readonly learnerProfile: ClassroomLearnerProfile;
  readonly crossSessionLinks: readonly ClassroomCrossSessionLink[];
  readonly quiz: ClassroomQuizState | null;
  readonly dialogEntries: readonly ClassroomDialogEntry[];
}

export function buildClassroomMarkdownExport(input: ClassroomMarkdownExportInput): string {
  const { session, lessonPlan, snapshots, learnerProfile, crossSessionLinks, quiz, dialogEntries } =
    input;
  const lines: string[] = [];

  lines.push(`# ${session.title}`);
  lines.push('');
  lines.push(`- **Stage:** ${session.stage}`);
  lines.push(`- **Status:** ${session.status}`);
  lines.push(`- **Documents:** ${session.documentIds.length}`);
  lines.push(`- **Plan Source:** ${lessonPlan.generatedBy.toUpperCase()}`);
  lines.push(`- **Exported:** ${new Date().toISOString()}`);
  lines.push('');

  if (lessonPlan.overview) {
    lines.push('## Lesson Overview');
    lines.push('');
    lines.push(lessonPlan.overview);
    lines.push('');
  }

  if (lessonPlan.slides.length > 0) {
    lines.push('## Study Notes & Slides');
    lines.push('');
    for (const slide of lessonPlan.slides) {
      lines.push(`### ${slide.orderIndex + 1}. ${slide.title}`);
      lines.push('');
      lines.push(slide.summary);
      if (slide.keyPoints.length > 0) {
        lines.push('');
        for (const pt of slide.keyPoints) {
          lines.push(`- ${pt}`);
        }
      }
      if (slide.misconception) {
        lines.push('');
        lines.push(`> **Common Misconception:** ${slide.misconception.statement}`);
        lines.push(`> **Correction:** ${slide.misconception.correctionHint}`);
      }
      lines.push('');
    }
  }

  if (snapshots.length > 0) {
    lines.push('## Concept Mastery Summary');
    lines.push('');
    lines.push('| Concept | Mastery | Retention | ZPD Band | Attempts |');
    lines.push('| --- | ---: | ---: | --- | ---: |');
    for (const s of snapshots) {
      lines.push(
        `| ${s.conceptLabel} | ${Math.round(s.effectiveMastery * 100)}% | ${Math.round(s.retention * 100)}% | ${s.zpdBand.toUpperCase()} | ${s.attempts} |`,
      );
    }
    lines.push('');
  }

  if (
    learnerProfile.strengths.length > 0 ||
    learnerProfile.weaknesses.length > 0 ||
    learnerProfile.misconceptions.length > 0
  ) {
    lines.push('## Learner Profile (D_s / D_w)');
    lines.push('');
    if (learnerProfile.strengths.length > 0) {
      lines.push('**Strengths (D_s):**');
      for (const s of learnerProfile.strengths) lines.push(`- ${s}`);
      lines.push('');
    }
    if (learnerProfile.weaknesses.length > 0) {
      lines.push('**Needs Focus (D_w):**');
      for (const w of learnerProfile.weaknesses) lines.push(`- ${w}`);
      lines.push('');
    }
    if (learnerProfile.misconceptions.length > 0) {
      lines.push('**Tracked Misconceptions:**');
      for (const m of learnerProfile.misconceptions) lines.push(`- ${m}`);
      lines.push('');
    }
  }

  if (crossSessionLinks.length > 0) {
    lines.push('## Cross-Session Connections (A-MEM)');
    lines.push('');
    for (const link of crossSessionLinks) {
      lines.push(
        `- **${link.sourceConceptLabel}** → *${link.targetLabel}* (${link.targetSessionTitle}, \`${link.relation}\`, score ${Math.round(link.score * 100)}%)`,
      );
    }
    lines.push('');
  }

  if (quiz && quiz.questions.length > 0) {
    lines.push('## Post-Class Adaptive Quiz');
    lines.push('');
    const answerMap = new Map(quiz.answers.map((a) => [a.questionId, a]));
    const correctCount = quiz.answers.filter((a) => a.isCorrect).length;
    if (quiz.answers.length > 0) {
      lines.push(`**Score:** ${correctCount}/${quiz.questions.length}`);
      lines.push('');
    }
    quiz.questions.forEach((q, idx) => {
      const ans = answerMap.get(q.id);
      lines.push(`${idx + 1}. **${q.prompt}** (*${q.conceptLabel}*)`);
      if (q.options && q.options.length > 0) {
        q.options.forEach((opt, oi) => {
          const mark = oi === q.correctOptionIndex ? '✓' : ' ';
          lines.push(`   - [${mark}] ${opt}`);
        });
      } else {
        lines.push(`   - Expected: ${q.expectedAnswer}`);
      }
      if (ans) {
        lines.push(
          `   - Your answer: ${ans.userAnswer || '(blank)'} — **${ans.isCorrect ? 'Correct' : 'Review'}** (${ans.feedback})`,
        );
      }
      lines.push('');
    });
  }

  if (dialogEntries.length > 0) {
    lines.push('## Classroom Transcript');
    lines.push('');
    for (const entry of dialogEntries) {
      lines.push(`**${entry.speakerLabel}**${entry.stage ? ` *(${entry.stage})*` : ''}: ${entry.text}`);
      lines.push('');
    }
  }

  return lines.join('\n').trim() + '\n';
}

export function slugifyClassroomFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${slug || 'classroom-lesson'}-notes.md`;
}
