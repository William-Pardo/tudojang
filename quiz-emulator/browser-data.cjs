
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const projectId = 'demo-tudojang-quiz';
const studentId = 'demo-student-profile';
const tenantId = 'quiz-browser';
assert.equal(process.env.GCLOUD_PROJECT, projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:19099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:18080');
const app = admin.initializeApp({ projectId });
const db = app.firestore();
const tenant = db.collection('tenants').doc(tenantId);
async function seed() {
  await tenant.set({
    tenantId, slug: tenantId, nombreClub: 'Quiz Demo', onboardingStep: 5,
    estadoSuscripcion: 'activo', fechaVencimiento: '2099-12-31',
  });
  for (const [uid, rol] of [['quiz-teacher', 'Editor'], ['quiz-student', 'Estudiante']]) {
    await app.auth().createUser({ uid, email: uid + '@example.test', password: 'local-demo-quiz-only', emailVerified: true });
    await app.auth().setCustomUserClaims(uid, { rol, tenantId });
    await db.collection('usuarios').doc(uid).set({
      rol, tenantId, email: uid + '@example.test', nombreUsuario: uid, estado: 'activo', activo: true,
    });
  }
  const now = new Date().toISOString();
  const ejecucionProgramaId = 'demo-execution';
  const programaId = 'demo-program';
  const sedeId = 'demo-site';
  const grupoId = 'infantil';
  const audit = { creadoEn: now, actualizadoEn: now };
  await tenant.collection('programasAcademicos').doc(programaId).set({
    id: programaId, tenantId, nombre: 'Demo program', descripcion: '', unidades: [], tags: [],
    estado: 'publicado', version: 1, ...audit,
  });
  const execution = tenant.collection('ejecucionesPrograma').doc(ejecucionProgramaId);
  await execution.set({
    id: ejecucionProgramaId, tenantId, programaId, sedeId, grupoId, estado: 'activo',
    fechaInicio: now.slice(0, 10), unidadActualId: null, objetivoActualId: null,
    objetivosCompletados: [], ...audit,
  });
  await execution.collection('inscripciones').doc(studentId).set({
    tenantId, ejecucionProgramaId, estudianteId: studentId, estado: 'activa',
    fechaInscripcion: now, inscritoPorUid: 'quiz-teacher',
  });
  await tenant.collection('jornadas').doc('demo-class').set({
    id: 'demo-class', tenantId, programaId, ejecucionProgramaId, instructorId: 'quiz-teacher',
    fecha: new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota' }).format(new Date()),
    horaInicio: '10:00', horaFin: '11:00', sedeId, grupoId, espacioId: 'demo-space', estado: 'confirmada',
    objetivosPlaneados: [], objetivosImpartidos: [], asistenciaRegistrada: false, ...audit,
  });
  await db.collection('estudiantes').doc(studentId).set({
    tenantId, authUid: 'quiz-student', correo: 'quiz-student@example.test', nombres: 'Demo', apellidos: 'Student',
    grupo: 'Infantil', sedeId, grado: 'Blanco', estadoMatricula: 'activo',
  });
}
async function verify() {
  const assignmentDocs = (await tenant.collection('asignaciones').get()).docs;
  assert.equal(assignmentDocs.length, 1);
  const a = assignmentDocs[0].data();
  assert.equal(a.jornadaId, 'demo-class');
  assert.equal(a.tipoRecurso, 'quiz');
  const resource = (await tenant.collection('recursos').doc(a.recursoId).get()).data();
  assert.equal(resource.nombre, 'Quiz sin archivo');
  assert.equal(resource.origen, 'nativo');
  assert.equal(resource.externalFileId, undefined);
  assert.equal(resource.proveedor, undefined);
  const attempts = (await tenant.collection('quizzes').doc(a.recursoId).collection('attempts').get()).docs;
  assert.equal(attempts.length, 1);
  const attempt = attempts[0].data();
  assert.equal(attempt.assignmentId, a.id);
  assert.equal(attempt.score, 5);
  assert.equal(attempt.maxScore, 7);
  assert.equal(attempt.status, 'manual_graded');
  const answers = (await attempts[0].ref.collection('answers').get()).docs.map((doc) => doc.data());
  assert.equal(answers.length, 2);
  assert.equal(answers.find((v) => v.status === 'auto_graded').awardedPoints, 2);
  const graded = answers.find((v) => v.status === 'manual_graded');
  assert.equal(graded.awardedPoints, 3);
  assert.equal(graded.gradedByUid, 'quiz-teacher');
  const metrics = (await tenant.collection('quizMetrics').doc(a.id).get()).data();
  const { totalAttempts, latestScore, completedAttempts, pendingGrading } = metrics;
  assert.deepEqual([totalAttempts, latestScore, completedAttempts, pendingGrading], [1, 5, 1, 0]);
  console.log(JSON.stringify({ quizId: a.recursoId, assignmentId: a.id, attemptId: attempt.id, score: attempt.score, maxScore: attempt.maxScore, totalAttempts, completedAttempts, pendingGrading }));
}
async function gate() {
  const flag = process.env.NATIVE_QUIZ_PUBLISH_ENABLED;
  assert.ok(['true', 'false'].includes(flag));
  const session = await fetch('http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key', {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'quiz-teacher@example.test', password: 'local-demo-quiz-only', returnSecureToken: true }),
  });
  assert.equal(session.status, 200, 'Synthetic teacher sign-in failed');
  const { idToken } = await session.json();
  assert.ok(idToken);
  const result = await fetch('http://127.0.0.1:15001/demo-tudojang-quiz/us-central1/publishQuiz', {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
    body: JSON.stringify({ data: { tenantId } }), // Missing title cannot publish.
  });
  const body = await result.json();
  const expected = flag === 'true' ? 'INVALID_ARGUMENT' : 'FAILED_PRECONDITION';
  assert.equal(body.error?.status, expected);
  for (const name of ['recursos', 'quizzes', 'asignaciones', 'quizMetrics']) {
    assert.ok((await tenant.collection(name).limit(1).get()).empty, name + ' unexpectedly preseeded');
  }
  console.log('Functions gate: ' + expected + '; no quiz, resource, assignment or metrics written.');
}

const action = new Map([['seed', seed], ['gate', gate], ['verify', verify]]).get(process.argv[2]);
assert.equal(typeof action, 'function', 'Expected seed, gate or verify');
action().finally(() => app.delete()).catch((err) => { console.error(err); process.exitCode = 1; });
