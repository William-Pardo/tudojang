import { getFunctions, httpsCallable } from 'firebase/functions';
import type { PendingQuizAnswer, QuizGradingScope } from './quizEvaluationService';

export interface PendingQuizAnswerPage {
  answers: PendingQuizAnswer[];
  nextCursor?: string;
}

export async function listPendingQuizAnswerPage(scope: QuizGradingScope, cursor?: string) {
  const list = httpsCallable<QuizGradingScope & { cursor?: string }, PendingQuizAnswerPage>(
    getFunctions(), 'listPendingQuizAnswers',
  );
  return (await list(cursor === undefined ? scope : { ...scope, cursor })).data;
}
