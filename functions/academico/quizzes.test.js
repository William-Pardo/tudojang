const test = require('node:test');
const assert = require('node:assert/strict');

const QUESTIONS = [
  { id: 'mc-1', type: 'multiple-choice', enunciado: 'Question', opciones: ['A', 'B'], respuestaCorrecta: 'B', points: 2 },
  { id: 'open-1', type: 'open-ended', enunciado: 'Explain', opciones: [], points: 5 },
];

function firestoreFake() {
  const documents = new Map();
  const ref = (path, filters = [], cap = Infinity, after = null) => ({
    collection: (name) => ref(`${path}/${name}`),
    doc: (id) => ref(`${path}/${id}`),
    where: (field, operator, value) => {
      assert.equal(operator, '==');
      return ref(path, [...filters, [field, value]], cap);
    },
    orderBy: (field) => {
      assert.equal(field, '__name__');
      return ref(path, filters, cap, after);
    },
    startAfter: (id) => ref(path, filters, cap, id),
    limit: (size) => ref(path, filters, size, after),
    get: async () => ({
      exists: documents.has(path), data: () => documents.get(path),
      docs: [...documents.entries()].filter(([key, data]) => key.startsWith(path + '/')
        && !key.slice(path.length + 1).includes('/')
        && (after === null || key.slice(path.length + 1) > after)
        && filters.every(([field, value]) => data[field] === value))
        .slice(0, cap).map(([key, data]) => ({ data: () => data, id: key.split('/').at(-1), ref: ref(key) })),
    }),
    delete: () => documents.delete(path),
    set: async (data) => documents.set(path, data),
  });
  return {
    collection: (name) => ref(name),
    runTransaction: async (work) => work({ delete: target => target.delete(), get: (target) => target.get(), set: (target, data) => target.set(data) }),
    seed: (path, data) => data === null ? documents.delete(path) : documents.set(path, data),
    read: (path) => documents.get(path),
    paths: (fragment) => [...documents.keys()].filter((path) => path.includes(fragment)),
  };
}

const teacher = (tenantId = 'tenant-1', rol = 'Maestro') => ({
  auth: { uid: 'teacher-1', token: { tenantId, rol } },
});
const student = () => ({ auth: { uid: 'student-1', token: { tenantId: 'tenant-1', rol: 'Estudiante' } } });

function setPublishFlag(t, flag) {
  const name = 'NATIVE_QUIZ_PUBLISH_ENABLED';
  const previous = process.env[name];
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
  if (flag === undefined) delete process.env[name];
  else process.env[name] = flag;
}

test('publishQuiz writes one file-free approved resource and private mixed question bank', async (t) => {
  setPublishFlag(t, 'true');
  const firestore = firestoreFake();
  const { crearServicioPublishQuiz } = require('./quizzes');
  const publish = crearServicioPublishQuiz({ firestore, now: () => '2026-12-15T00:00:00.000Z' });

  const { recurso } = await publish({ tenantId: 'tenant-1', title: ' Quiz nuevo ', questions: QUESTIONS }, teacher());

  assert.equal(recurso.estado, 'aprobado');
  assert.equal(recurso.origen, 'nativo');
  assert.equal(recurso.nombre, 'Quiz nuevo');
  assert.deepEqual(recurso.ficha, { tipo: 'quiz', disciplina: 'Taekwondo', usos: ['evaluacion'] });
  assert.equal(recurso.creadoPorUid, 'teacher-1');
  assert.equal('externalFileId' in recurso || 'proveedor' in recurso || 'preguntas' in recurso, false);
  assert.deepEqual(firestore.read(`tenants/tenant-1/recursos/${recurso.id}`), recurso);
  assert.deepEqual(firestore.read(`tenants/tenant-1/quizzes/${recurso.id}`).preguntas, QUESTIONS);
});

test('publishQuiz rejects invalid content and unauthorized authors without writing', async (t) => {
  setPublishFlag(t, 'true');
  const firestore = firestoreFake();
  const publish = require('./quizzes').crearServicioPublishQuiz({ firestore });
  const valid = { tenantId: 'tenant-1', title: 'Quiz', questions: QUESTIONS };

  await assert.rejects(() => publish(valid, student()), { code: 'permission-denied' });
  await assert.rejects(() => publish(valid, teacher('tenant-1', 'Tutor')), { code: 'permission-denied' });
  await assert.rejects(() => publish(valid, teacher('tenant-2')), { code: 'permission-denied' });
  await assert.rejects(() => publish(valid, {}), { code: 'unauthenticated' });
  for (const input of [
    { ...valid, title: ' ' }, { ...valid, questions: [] },
    { ...valid, questions: [QUESTIONS[0], QUESTIONS[0]] },
    { ...valid, questions: [{ ...QUESTIONS[1], enunciado: '' }] },
    { ...valid, questions: [{ ...QUESTIONS[0], points: 0 }] },
    { ...valid, questions: [{ ...QUESTIONS[0], opciones: ['B', 'B'] }] },
  ]) await assert.rejects(() => publish(input, teacher()), { code: 'invalid-argument' });

  assert.deepEqual(firestore.paths('/recursos/'), []);
  assert.deepEqual(firestore.paths('/quizzes/'), []);
});

const activeProfile = { tenantId: 'tenant-1', authUid: 'student-1', grupo: 'Infantil', grado: 'Blanco', estadoMatricula: 'activo' };
const assignment = { tenantId: 'tenant-1', recursoId: 'quiz-1', estado: 'publicada', fechaApertura: '2026-12-01', destinatario: { tipo: 'estudiante', estudianteIds: ['student-1'] } };
const submitInput = (key = 'one') => ({
  tenantId: 'tenant-1', quizId: 'quiz-1', assignmentId: 'assignment-1', studentId: 'student-1', idempotencyKey: key,
  answers: [{ questionId: 'mc-1', value: 'B' }, { questionId: 'open-1', value: 'Written answer' }],
});

test('autosave restores only authorized answers, never consumes attempts or revives a submitted draft', async () => {
  const firestore = firestoreFake(); seedAttemptData(firestore);
  const api = require('./quizzes');
  const save = api.crearServicioSaveQuizDraft({ firestore });
  const read = api.crearServicioGetQuizAttemptState({ firestore });
  const input = { ...submitInput(), attemptsUsed: 0, answers: submitInput().answers.slice(0, 1) };
  await save(input, student());
  assert.deepEqual(await read(input, student()), { attempt: null, attemptsUsed: 0, draft: { answers: input.answers, total: 2 } });
  await assert.rejects(() => save(input, teacher()), { code: 'permission-denied' });
  await assert.rejects(() => save({ ...input, answers: [{ questionId: 'mc-1', value: 'X' }] }, student()), { code: 'invalid-argument' });
  await api.crearServicioSubmitQuizAttempt({ firestore })(submitInput(), student());
  assert.equal((await read(input, student())).draft, undefined);
  await assert.rejects(() => save(input, student()), { code: 'failed-precondition' });
});

function seedAttemptData(firestore) {
  firestore.seed('estudiantes/student-1', activeProfile);
  firestore.seed('tenants/tenant-1/quizzes/quiz-1', { preguntas: QUESTIONS });
  firestore.seed('tenants/tenant-1/asignaciones/assignment-1', { ...assignment, creadoPorUid: 'teacher-1' });
}

test('student read requires the authorized assignment and hides answer keys', async () => {
  const firestore = firestoreFake();
  firestore.seed('estudiantes/student-1', activeProfile);
  firestore.seed('tenants/tenant-1/asignaciones/assignment-1', assignment);
  firestore.seed('tenants/tenant-1/quizzes/quiz-1', { preguntas: [{ enunciado: 'Legacy', opciones: ['A', 'B'], respuestaCorrecta: 'B' }] });
  const read = require('./quizzes').crearServicioObtenerQuizEstudiante({ firestore, now: () => '2026-12-15T00:00:00.000Z' });
  const input = { tenantId: 'tenant-1', recursoId: 'quiz-1', assignmentId: 'assignment-1', studentId: 'student-1' };
  assert.deepEqual(await read(input, student()), {
    preguntas: [{ id: 'question-1', type: 'multiple-choice', enunciado: 'Legacy', opciones: ['A', 'B'], points: 1 }],
  });
  await assert.rejects(() => read({ ...input, assignmentId: 'missing' }, student()), { code: 'permission-denied' });
  firestore.seed('tenants/tenant-1/asignaciones/assignment-1', { ...assignment, recursoId: 'other-quiz' });
  await assert.rejects(() => read(input, student()), { code: 'permission-denied' });
});

test('student submission snapshots grading, retries safely, and limits attempts per assignment', async () => {
  const firestore = firestoreFake(); seedAttemptData(firestore);
  const submit = require('./quizzes').crearServicioSubmitQuizAttempt({ firestore, now: () => '2026-12-15T00:00:00.000Z' });
  const first = await submit(submitInput(), student());
  assert.deepEqual(first, { attemptId: 'attempt-student-1-one', assignmentId: 'assignment-1', score: 2, maxScore: 7, status: 'pending', pendingGrading: true });
  assert.deepEqual(firestore.read('tenants/tenant-1/quizzes/quiz-1/attempts/attempt-student-1-one/answers/open-1'), {
    questionId: 'open-1', value: 'Written answer', prompt: 'Explain', maxPoints: 5, awardedPoints: 0, status: 'pending',
  });
  assert.deepEqual(await submit({ ...submitInput(), answers: [] }, student()), first);
  await submit(submitInput('two'), student());
  await assert.rejects(() => submit(submitInput('three'), student()), { code: 'resource-exhausted' });
  assert.equal(firestore.read('tenants/tenant-1/quizMetrics/assignment-1').totalAttempts, 2);
});

test('student submission enforces linked-profile eligibility, tenant isolation, and strict complete answers', async () => {
  const submit = async (mutate, input = submitInput(), context = student()) => {
    const firestore = firestoreFake(); seedAttemptData(firestore); mutate(firestore);
    return assert.rejects(() => require('./quizzes').crearServicioSubmitQuizAttempt({ firestore })(input, context), { code: 'permission-denied' });
  };
  await submit((db) => db.seed('estudiantes/student-1', { ...activeProfile, authUid: 'other-user' }));
  await submit((db) => db.seed('tenants/tenant-1/asignaciones/assignment-1', { ...assignment, destinatario: { tipo: 'grupo', grupo: 'Other' } }));
  await submit(() => {}, { ...submitInput(), tenantId: 'tenant-2' });
  const firestore = firestoreFake(); seedAttemptData(firestore);
  const service = require('./quizzes').crearServicioSubmitQuizAttempt({ firestore });
  for (const answers of [[{ questionId: 'mc-1', value: 'B' }], [{ questionId: ['mc-1'], value: 'B' }, { questionId: 'open-1', value: 'A' }]]) {
    await assert.rejects(() => service({ ...submitInput(), answers }, student()), { code: 'invalid-argument' });
  }
});

test('attempt state returns only the linked student history for one assignment', async () => {
  const firestore = firestoreFake(); seedAttemptData(firestore);
  const submit = require('./quizzes').crearServicioSubmitQuizAttempt({ firestore });
  await submit(submitInput(), student());
  firestore.seed('tenants/tenant-1/quizzes/quiz-1/attempts/other', { id: 'other', assignmentId: 'assignment-1', studentId: 'student-1', submittedByUid: 'other-user', submittedAt: '2026-12-16', score: 7, maxScore: 7, status: 'auto_graded', pendingGrading: false });
  const state = require('./quizzes').crearServicioGetQuizAttemptState({ firestore });
  assert.deepEqual(await state({ tenantId: 'tenant-1', quizId: 'quiz-1', assignmentId: 'assignment-1', studentId: 'student-1' }, student()), {
    attemptsUsed: 2, attempt: { attemptId: 'attempt-student-1-one', assignmentId: 'assignment-1', score: 2, maxScore: 7, status: 'pending', pendingGrading: true },
  });
  await assert.rejects(() => state({ tenantId: 'tenant-1', quizId: 'quiz-1', assignmentId: 'assignment-1', studentId: 'student-1' }, teacher()), { code: 'permission-denied' });
});

test('attempt state restores history submitted by the student previous linked account', async () => {
  const firestore = firestoreFake(); seedAttemptData(firestore);
  firestore.seed('estudiantes/student-1', { ...activeProfile, authUid: 'new-user' });
  firestore.seed('tenants/tenant-1/quizzes/quiz-1/attempts/legacy', { id: 'legacy', assignmentId: 'assignment-1', studentId: 'student-1', submittedByUid: 'old-user', submittedAt: '2026-12-16', score: 7, maxScore: 7, status: 'auto_graded', pendingGrading: false });
  const state = require('./quizzes').crearServicioGetQuizAttemptState({ firestore });
  assert.deepEqual(await state({ tenantId: 'tenant-1', quizId: 'quiz-1', assignmentId: 'assignment-1', studentId: 'student-1' }, { auth: { uid: 'new-user', token: { tenantId: 'tenant-1', rol: 'Estudiante' } } }), {
    attemptsUsed: 1, attempt: { attemptId: 'legacy', assignmentId: 'assignment-1', score: 7, maxScore: 7, status: 'auto_graded', pendingGrading: false },
  });
});

test('quiz access rejects inactive, unavailable, and unlinked assignments before reads or attempts', async () => {
  const input = { tenantId: 'tenant-1', quizId: 'quiz-1', assignmentId: 'assignment-1', studentId: 'student-1' };
  for (const assignmentPatch of [
    { estado: 'borrador' }, { fechaApertura: '2099-01-01' }, { fechaCierre: '2026-01-01' }, { recursoId: 'other-quiz' },
  ]) {
    const firestore = firestoreFake(); seedAttemptData(firestore);
    firestore.seed('tenants/tenant-1/asignaciones/assignment-1', { ...assignment, ...assignmentPatch });
    const state = require('./quizzes').crearServicioGetQuizAttemptState({ firestore, now: () => '2026-12-15T00:00:00.000Z' });
    await assert.rejects(() => state(input, student()), { code: 'permission-denied' });
  }
});

test('a jornada-bound assignment requires its canonical active enrollment without changing direct targeting', async () => {
  const firestore = firestoreFake(); seedAttemptData(firestore);
  firestore.seed('tenants/tenant-1/asignaciones/assignment-1', { ...assignment, jornadaId: 'jornada-1' });
  const submit = require('./quizzes').crearServicioSubmitQuizAttempt({ firestore });
  await assert.rejects(() => submit(submitInput(), student()), { code: 'permission-denied' });
  firestore.seed('tenants/tenant-1/jornadas/jornada-1', { ejecucionProgramaId: 'execution-1' });
  firestore.seed('tenants/tenant-1/ejecucionesPrograma/execution-1/inscripciones/student-1', { estado: 'activa' });
  assert.equal((await submit(submitInput(), student())).assignmentId, 'assignment-1');
});

const grader = (uid = 'teacher-1', rol = 'Maestro') => ({
  auth: { uid, token: { tenantId: 'tenant-1', rol } },
});
const scope = { tenantId: 'tenant-1', quizId: 'quiz-1', assignmentId: 'assignment-1' };

async function pendingAttempt(firestore, key = 'grading') {
  seedAttemptData(firestore);
  firestore.seed('tenants/tenant-1/jornadas/class-1', { tenantId: 'tenant-1', instructorId: 'teacher-1', ejecucionProgramaId: 'execution-1' });
  firestore.seed('tenants/tenant-1/ejecucionesPrograma/execution-1/inscripciones/student-1', { estado: 'activa' });
  firestore.seed('tenants/tenant-1/asignaciones/assignment-1', { ...assignment, jornadaId: 'class-1' });
  return require('./quizzes').crearServicioSubmitQuizAttempt({ firestore })(submitInput(key), student());
}

test('manual grading lists and updates only an assigned instructor class and exact quiz assignment', async () => {
  const firestore = firestoreFake();
  const attempt = await pendingAttempt(firestore);
  const { crearServicioListPendingQuizAnswers, crearServicioGradeQuizAnswer } = require('./quizzes');
  const list = crearServicioListPendingQuizAnswers({ firestore });
  const grade = crearServicioGradeQuizAnswer({ firestore });
  const request = { ...scope, attemptId: attempt.attemptId, answerId: 'open-1', points: 3 };

  await assert.rejects(() => list(scope, grader('other')), { code: 'permission-denied' });
  await assert.rejects(() => grade({ ...request, assignmentId: 'other' }, grader()), { code: 'permission-denied' });
  assert.deepEqual(await list(scope, grader()), { answers: [{
    attemptId: attempt.attemptId, answerId: 'open-1', studentId: 'student-1',
    prompt: 'Explain', value: 'Written answer', maxPoints: 5,
  }] });
  assert.deepEqual(await grade(request, grader()), {
    ...attempt, score: 5, status: 'manual_graded', pendingGrading: false,
  });
});

test('manual grading uses submitted evidence after the bank changes and caps points', async () => {
  const firestore = firestoreFake();
  const attempt = await pendingAttempt(firestore);
  const { crearServicioListPendingQuizAnswers, crearServicioGradeQuizAnswer } = require('./quizzes');
  const list = crearServicioListPendingQuizAnswers({ firestore });
  const grade = crearServicioGradeQuizAnswer({ firestore });
  const request = { ...scope, attemptId: attempt.attemptId, answerId: 'open-1', points: 5 };
  firestore.seed('tenants/tenant-1/quizzes/quiz-1', { preguntas: [] });

  assert.equal((await list(scope, grader())).answers[0].prompt, 'Explain');
  await assert.rejects(() => grade({ ...request, points: 6 }, grader()), { code: 'invalid-argument' });
  assert.equal((await grade(request, grader())).score, 7);
});

test('manual grading finalizes pending metrics once and rejects replayed grading', async () => {
  const firestore = firestoreFake();
  const attempt = await pendingAttempt(firestore);
  const { crearServicioGradeQuizAnswer } = require('./quizzes');
  const grade = crearServicioGradeQuizAnswer({ firestore });
  const request = { ...scope, attemptId: attempt.attemptId, answerId: 'open-1', points: 4 };

  await grade(request, grader());
  const metrics = structuredClone(firestore.read('tenants/tenant-1/quizMetrics/assignment-1'));
  await assert.rejects(() => grade(request, grader()), { code: 'invalid-argument' });
  assert.deepEqual(firestore.read('tenants/tenant-1/quizMetrics/assignment-1'), metrics);
  assert.deepEqual(metrics, {
    assignmentId: 'assignment-1', latestScore: 6, totalAttempts: 1,
    completedAttempts: 1, pendingGrading: 0, completionState: 'completed', updatedAt: metrics.updatedAt,
  });
});


test('publishQuiz fails closed unless the server flag is exactly true', async (t) => {
  setPublishFlag(t, undefined);
  const firestore = firestoreFake();
  const transaction = t.mock.method(firestore, 'runTransaction');
  const publish = require('./quizzes').crearServicioPublishQuiz({ firestore });
  const request = { tenantId: 'tenant-1', title: 'Quiz', questions: QUESTIONS, NATIVE_QUIZ_PUBLISH_ENABLED: true };
  for (const flag of [undefined, 'false', '', 'TRUE', '1', 'true ']) {
    if (flag === undefined) delete process.env.NATIVE_QUIZ_PUBLISH_ENABLED;
    else process.env.NATIVE_QUIZ_PUBLISH_ENABLED = flag;
    await assert.rejects(() => publish(request, teacher()), { code: 'failed-precondition' });
  }
  assert.equal(transaction.mock.callCount(), 0);
  process.env.NATIVE_QUIZ_PUBLISH_ENABLED = 'true';
  const { recurso } = await publish(request, teacher());
  assert.deepEqual(firestore.read(`tenants/tenant-1/recursos/${recurso.id}`), recurso);
  assert.deepEqual(firestore.read(`tenants/tenant-1/quizzes/${recurso.id}`).preguntas, QUESTIONS);
});

const attemptsPath = 'tenants/tenant-1/quizzes/quiz-1/attempts';
const metricsPath = 'tenants/tenant-1/quizMetrics/assignment-1';

test('queue scopes before its cap and supports continuation without crossing grading scope', async () => {
  const firestore = firestoreFake(); seedAttemptData(firestore);
  for (const [prefix, authorAtSubmission, jornadaAtSubmission, count] of [
    ['a', 'other', null, 20], ['b', 'teacher-1', 'old-class', 1], ['c', 'teacher-1', null, 21],
  ]) {
    for (let i = 0; i < count; i++) {
      const id = `${prefix}-${String(i).padStart(2, '0')}`;
      firestore.seed(`${attemptsPath}/${id}`, { assignmentId: scope.assignmentId, pendingGrading: true, authorAtSubmission, jornadaAtSubmission, studentId: id });
      firestore.seed(`${attemptsPath}/${id}/answers/open-1`, { status: 'pending', value: id, maxPoints: 5 });
    }
  }
  const list = require('./quizzes').crearServicioListPendingQuizAnswers({ firestore });
  const first = await list(scope, grader());
  assert.deepEqual(first.answers.map((answer) => answer.attemptId), Array.from({ length: 20 }, (_, i) => `c-${String(i).padStart(2, '0')}`));
  assert.equal(first.nextCursor, 'c-19');
  // A cursor still works if the attempt was completed or removed between pages.
  firestore.seed(`${attemptsPath}/c-19`, null);
  const second = await list({ ...scope, cursor: first.nextCursor }, grader());
  assert.deepEqual(second.answers.map((answer) => answer.attemptId), ['c-20']);
  assert.equal(second.nextCursor, undefined);
  assert.equal((await list(scope, grader('admin', 'Admin'))).answers[0].attemptId, 'a-00');
});

test('manual grading tolerates fractional summation order, but rejects material score drift', async () => {
  const firestore = firestoreFake();
  const attempt = await pendingAttempt(firestore);
  const path = `${attemptsPath}/${attempt.attemptId}`;
  const original = { ...firestore.read(path), submittedAnswerCount: 4, maxScore: 5.6, score: 0.6 };
  firestore.seed(path, original);
  for (const [id, points] of [['mc-1', 0.1], ['mc-2', 0.2], ['mc-3', 0.3]]) {
    firestore.seed(`${path}/answers/${id}`, { status: 'auto_graded', maxPoints: points, awardedPoints: points });
  }
  const grade = require('./quizzes').crearServicioGradeQuizAnswer({ firestore });
  const request = { ...scope, attemptId: attempt.attemptId, answerId: 'open-1', points: 0.25 };
  firestore.seed(path, { ...original, score: 0.600001 });
  await assert.rejects(() => grade(request, grader()), { code: 'failed-precondition' });
  firestore.seed(path, original);
  const result = await grade(request, grader());
  assert.equal(result.pendingGrading, false);
  assert.ok(Math.abs(result.score - 0.85) < Number.EPSILON);
});

test('assignment metrics stay pending until the last pending attempt is graded', async () => {
  const firestore = firestoreFake();
  const first = await pendingAttempt(firestore, 'first');
  const second = await pendingAttempt(firestore, 'second');
  const grade = require('./quizzes').crearServicioGradeQuizAnswer({ firestore });
  const gradeAttempt = (attemptId) => grade({ ...scope, attemptId, answerId: 'open-1', points: 1 }, grader());
  await gradeAttempt(first.attemptId);
  assert.equal(firestore.read(metricsPath).pendingGrading, 1);
  assert.equal(firestore.read(metricsPath).completionState, 'pending');
  await gradeAttempt(second.attemptId);
  assert.equal(firestore.read(metricsPath).pendingGrading, 0);
  assert.equal(firestore.read(metricsPath).completionState, 'completed');
});

test('an automatically graded submission does not clear another attempt’s pending metric', async () => {
  const firestore = firestoreFake();
  await pendingAttempt(firestore, 'first');
  firestore.seed('tenants/tenant-1/quizzes/quiz-1', { preguntas: [QUESTIONS[0]] });
  const submit = require('./quizzes').crearServicioSubmitQuizAttempt({ firestore });
  const input = submitInput('automatic');
  const result = await submit({ ...input, answers: input.answers.slice(0, 1) }, student());
  assert.equal(result.pendingGrading, false);
  assert.equal(firestore.read(metricsPath).pendingGrading, 1);
  assert.equal(firestore.read(metricsPath).completionState, 'pending');
});
