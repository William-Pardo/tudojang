import { crearQuizEvaluationService } from './quizEvaluationService';

const httpsCallable = jest.fn();
jest.mock('firebase/functions', () => ({
  getFunctions: jest.fn(() => 'functions'),
  httpsCallable: (...args: unknown[]) => httpsCallable(...args),
}));

describe('quizEvaluationService', () => {
  it('submits assignment-bound answers through the callable boundary', async () => {
    const invoke = jest.fn().mockResolvedValue({ data: { attemptId: 'attempt-1', score: 2 } });
    httpsCallable.mockReturnValue(invoke);
    const service = crearQuizEvaluationService();

    await expect(service.submitAttempt({ tenantId: 'tenant-1', quizId: 'quiz-1', assignmentId: 'assignment-1', studentId: 'student-1', idempotencyKey: 'key-1', answers: [{ questionId: 'q1', value: 'A' }] })).resolves.toEqual({ attemptId: 'attempt-1', score: 2 });
    expect(httpsCallable).toHaveBeenCalledWith('functions', 'submitQuizAttempt');
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ assignmentId: 'assignment-1', idempotencyKey: 'key-1' }));
  });
});