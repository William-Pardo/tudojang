import { listPendingQuizAnswerPage } from './quizGradingService';

const mockInvoke = jest.fn();
const mockCallable = jest.fn((..._args: unknown[]) => mockInvoke);
jest.mock('firebase/functions', () => ({
  getFunctions: () => 'functions',
  httpsCallable: (...args: unknown[]) => mockCallable(...args),
}));

it('sends the assignment scope and forwards the callable cursor unchanged', async () => {
  const scope = { tenantId: 'tenant', quizId: 'quiz', assignmentId: 'assignment' };
  const first = { answers: [], nextCursor: 'attempt-20' };
  const last = { answers: [{ attemptId: 'attempt-21' }] };
  mockInvoke.mockResolvedValueOnce({ data: first }).mockResolvedValueOnce({ data: last });

  await expect(listPendingQuizAnswerPage(scope)).resolves.toEqual(first);
  await expect(listPendingQuizAnswerPage(scope, first.nextCursor)).resolves.toEqual(last);
  expect(mockCallable).toHaveBeenCalledWith('functions', 'listPendingQuizAnswers');
  expect(mockInvoke).toHaveBeenNthCalledWith(1, scope);
  expect(mockInvoke).toHaveBeenNthCalledWith(2, { ...scope, cursor: 'attempt-20' });
});
