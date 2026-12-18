const test = require('node:test');
const assert = require('node:assert/strict');

const projectId = 'demo-tudojang-quiz-callables';
const loopback = /^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '');
const demo = loopback && process.env.GCLOUD_PROJECT === projectId;

test('quiz callables use isolated demo Firestore and enforce publication and grading boundaries', {
  skip: !demo && 'Requires loopback Firestore emulator and GCLOUD_PROJECT=demo-tudojang-quiz-callables',
}, async (t) => {
  const admin = require('firebase-admin');
  const handlers = require('../index');
  const db = admin.firestore();
  t.after(() => admin.app().delete());

  const tenantId = `quiz-${require('node:crypto').randomUUID()}`;
  const tenant = db.collection('tenants').doc(tenantId);
  const studentId = `${tenantId}-student`;
  const assignmentId = 'assignment-1';
  const staff = { auth: { uid: 'teacher-1', token: { rol: 'Maestro', tenantId } } };
  const student = { auth: { uid: studentId, token: { rol: 'Estudiante', tenantId } } };
  const request = { tenantId, title: 'Demo quiz', questions: [
    { id: 'mc', type: 'multiple-choice', enunciado: 'Pick B', opciones: ['A', 'B'], respuestaCorrecta: 'B', points: 1 },
    { id: 'open', type: 'open-ended', enunciado: 'Explain', points: 2 },
  ] };

  const previousFlag = process.env.NATIVE_QUIZ_PUBLISH_ENABLED;
  t.after(() => {
    if (previousFlag === undefined) delete process.env.NATIVE_QUIZ_PUBLISH_ENABLED;
    else process.env.NATIVE_QUIZ_PUBLISH_ENABLED = previousFlag;
  });
  process.env.NATIVE_QUIZ_PUBLISH_ENABLED = 'false';
  await assert.rejects(() => handlers.publishQuiz.run(request, staff), { code: 'failed-precondition' });
  assert.equal((await tenant.collection('recursos').get()).size, 0);
  assert.equal((await tenant.collection('quizzes').get()).size, 0);

  process.env.NATIVE_QUIZ_PUBLISH_ENABLED = 'true';
  const { recurso } = await handlers.publishQuiz.run(request, staff);
  process.env.NATIVE_QUIZ_PUBLISH_ENABLED = 'false';
  const quizId = recurso.id;
  const scope = { tenantId, quizId, assignmentId };
  await db.collection('estudiantes').doc(studentId).set({ tenantId, authUid: studentId, estadoMatricula: 'activo' });
  await tenant.collection('asignaciones').doc(assignmentId).set({
    tenantId, recursoId: quizId, creadoPorUid: staff.auth.uid, estado: 'publicada',
    fechaApertura: '2026-01-01', destinatario: { tipo: 'estudiante', estudianteIds: [studentId] },
  });
  const quiz = await handlers.obtenerQuizEstudiante.run({ tenantId, recursoId: quizId, assignmentId, studentId }, student);
  assert.deepEqual(quiz.preguntas.map(({ id }) => id), ['mc', 'open']);
  assert.ok(quiz.preguntas.every((q) => !Object.hasOwn(q, 'respuestaCorrecta')));

  const submission = { ...scope, studentId, answers: [{ questionId: 'mc', value: 'B' }, { questionId: 'open', value: 'Explanation' }] };
  const draft = { ...submission, attemptsUsed: 0, answers: submission.answers.slice(0, 1) };
  await handlers.saveQuizDraft.run(draft, student);
  const restored = await handlers.getQuizAttemptState.run({ ...scope, studentId }, student);
  assert.deepEqual(restored, { attemptsUsed: 0, attempt: null, draft: { total: 2, answers: draft.answers } });
  await assert.rejects(() => handlers.saveQuizDraft.run(draft, staff), { code: 'permission-denied' });
  const first = await handlers.submitQuizAttempt.run({ ...submission, idempotencyKey: 'first' }, student);
  assert.equal((await handlers.getQuizAttemptState.run({ ...scope, studentId }, student)).draft, undefined);
  await assert.rejects(() => handlers.saveQuizDraft.run(draft, student), { code: 'failed-precondition' });
  const second = await handlers.submitQuizAttempt.run({ ...submission, idempotencyKey: 'second' }, student);
  assert.equal((await handlers.getQuizAttemptState.run({ ...scope, studentId }, student)).attemptsUsed, 2);

  const attempts = tenant.collection('quizzes').doc(quizId).collection('attempts');
  const batch = db.batch();
  const cleanup = db.batch();
  for (let i = 0; i < 20; i++) {
    const outsider = attempts.doc(`a-other-${i}`);
    batch.set(outsider, { assignmentId, pendingGrading: true, jornadaAtSubmission: null, authorAtSubmission: 'other' });
    const answer = outsider.collection('answers').doc('open');
    batch.set(answer, { status: 'pending', value: 'Out of scope', maxPoints: 2 });
    cleanup.delete(answer).delete(outsider);
  }
  await batch.commit();

  const queue = await handlers.listPendingQuizAnswers.run(scope, staff);
  assert.deepEqual(queue.answers.map(({ attemptId }) => attemptId), [first.attemptId, second.attemptId]);
  const tail = await handlers.listPendingQuizAnswers.run({ ...scope, cursor: first.attemptId }, staff);
  assert.deepEqual(tail.answers.map(({ attemptId }) => attemptId), [second.attemptId]);

  // Remove synthetic queue-only attempts before checking transactional metrics.
  await cleanup.commit();
  const metric = tenant.collection('quizMetrics').doc(assignmentId);
  for (const [attempt, remaining] of [[first, 1], [second, 0]]) {
    const result = await handlers.gradeQuizAnswer.run({ ...scope, attemptId: attempt.attemptId, answerId: 'open', points: 0.25 }, staff);
    assert.equal(result.score, 1.25);
    const stored = (await metric.get()).data();
    assert.equal(stored.pendingGrading, remaining);
    assert.equal(stored.completionState, remaining ? 'pending' : 'completed');
  }
});
