const test = require('node:test');
const assert = require('node:assert/strict');

const QUESTIONS = [
  { id: 'mc-1', type: 'multiple-choice', enunciado: 'Question', opciones: ['A', 'B'], respuestaCorrecta: 'B', points: 2 },
  { id: 'open-1', type: 'open-ended', enunciado: 'Explain', opciones: [], points: 5 },
];

function firestoreFake() {
  const documents = new Map();
  const ref = (path) => ({
    collection: (name) => ref(`${path}/${name}`),
    doc: (id) => ref(`${path}/${id}`),
    get: async () => ({ exists: documents.has(path), data: () => documents.get(path) }),
    set: async (data) => documents.set(path, data),
  });
  return {
    collection: (name) => ref(name),
    runTransaction: async (work) => work({ set: (target, data) => target.set(data) }),
    read: (path) => documents.get(path),
    paths: (fragment) => [...documents.keys()].filter((path) => path.includes(fragment)),
  };
}

const teacher = (tenantId = 'tenant-1', rol = 'Maestro') => ({
  auth: { uid: 'teacher-1', token: { tenantId, rol } },
});
const student = () => ({ auth: { uid: 'student-1', token: { tenantId: 'tenant-1', rol: 'Estudiante' } } });

test('publishQuiz writes one file-free approved resource and private mixed question bank', async () => {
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

test('publishQuiz rejects invalid content and unauthorized authors without writing', async () => {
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
