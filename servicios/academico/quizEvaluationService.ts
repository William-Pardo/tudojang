import { getFunctions, httpsCallable } from 'firebase/functions';
import type { PreguntaQuizNativa } from '../../models/academico/quiz';
import type { RecursoQuizNativo } from '../../models/academico/recurso';
export interface PublishQuizInput { tenantId: string; title: string; questions: PreguntaQuizNativa[]; }
export interface PublishQuizResponse { recurso: RecursoQuizNativo; }
export interface QuizAttemptAnswerInput { questionId: string; value: string; }
export interface QuizGradingScope { tenantId: string; quizId: string; assignmentId: string; }
export interface PendingQuizAnswer { attemptId: string; answerId: string; studentId: string; prompt: string; value: string; maxPoints: number; }
export interface QuizAttemptScope { tenantId: string; quizId: string; assignmentId: string; studentId: string; }
export interface SubmitQuizAttemptInput extends QuizAttemptScope { idempotencyKey: string; answers: QuizAttemptAnswerInput[]; }
export interface QuizAttemptResult { attemptId: string; assignmentId: string; score: number; maxScore: number; status: 'auto_graded' | 'pending' | 'manual_graded'; pendingGrading: boolean; }
interface QuizDraft { answers: QuizAttemptAnswerInput[]; total: number }
type DraftInput = QuizAttemptScope & { answers: QuizAttemptAnswerInput[]; attemptsUsed: number };
const writes = new Map<string, Promise<void>>();
const draftKey = (s: QuizAttemptScope) => JSON.stringify([s.tenantId, s.studentId, s.assignmentId, s.quizId]);

// Serialize writes per student and coalesce edits made during a pending request.
function saveDraft(input: DraftInput): Promise<void> {
  const key = draftKey(input);
  const previous = writes.get(key);
  const write: Promise<void> = Promise.resolve(previous).catch(() => undefined).then(async () => {
    if (writes.get(key) !== write) return;
    await httpsCallable<DraftInput, { saved: boolean }>(getFunctions(), 'saveQuizDraft')(input);
  }).finally(() => {
    if (writes.get(key) === write) writes.delete(key);
  });
  writes.set(key, write);
  return write;
}

export interface QuizAttemptState { draft?: QuizDraft; attemptsUsed: number; attempt: QuizAttemptResult | null; }
export const crearQuizEvaluationService = () => ({
  publishQuiz: async (input: PublishQuizInput) => (await httpsCallable<PublishQuizInput, PublishQuizResponse>(getFunctions(), 'publishQuiz')(input)).data,
  saveDraft,
  getAttemptState: async (input: QuizAttemptScope) => {
    await writes.get(draftKey(input))?.catch(() => undefined);
    return (await httpsCallable<QuizAttemptScope, QuizAttemptState>(getFunctions(), 'getQuizAttemptState')(input)).data;
  },
  submitAttempt: async (input: SubmitQuizAttemptInput) => (await httpsCallable<SubmitQuizAttemptInput, QuizAttemptResult>(getFunctions(), 'submitQuizAttempt')(input)).data,
  listPendingAnswers: async (input: QuizGradingScope) => (await httpsCallable<QuizGradingScope, { answers: PendingQuizAnswer[] }>(getFunctions(), 'listPendingQuizAnswers')(input)).data.answers,
  gradeAnswer: async (input: { tenantId: string; quizId: string; assignmentId?: string; attemptId: string; answerId: string; points: number; feedback?: string }) => (await httpsCallable<typeof input, QuizAttemptResult>(getFunctions(), 'gradeQuizAnswer')(input)).data,
});
export const quizEvaluationService = crearQuizEvaluationService();
