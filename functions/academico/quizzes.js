'use strict';

const { randomUUID } = require('node:crypto');
const { aplicaAlEstudiante } = require('./destinatarioAsignacion');

const GRADERS = new Set(['Admin', 'SuperAdmin', 'Editor', 'Asistente', 'Maestro']);
const error = (code, message) => Object.assign(new Error(message), { code });

function authOf(context) {
  if (!context?.auth?.uid) throw error('unauthenticated', 'Usuario no autenticado');
  return context.auth;
}

function idOf(value, name, max = 120) {
  if (typeof value !== 'string') throw error('invalid-argument', `${name} es obligatorio`);
  const id = value.trim();
  if (!id || id.length > max || !/^[A-Za-z0-9_-]+$/.test(id)) {
    throw error('invalid-argument', `${name} es obligatorio`);
  }
  return id;
}

function clean(value) {
  return String(value ?? '').replace(/<[^>]*>/g, '').trim().slice(0, 2000);
}

const MAX_ATTEMPTS = 2;
const GRADING_PAGE_SIZE = 20;

// Reordering nonnegative terms can change the sum by a few ULPs.
function totalsAgree(a, b, count) {
  return Number.isFinite(a) && Number.isFinite(b)
    && Math.abs(a - b) <= Number.EPSILON * Math.max(Math.abs(a), Math.abs(b)) * Math.max(1, count);
}
const tenantOf = (tenantId, auth) => {
  if (auth.token?.tenantId !== tenantId) throw error('permission-denied', 'Tenant no autorizado');
};
const assignmentDenied = () => error('permission-denied', 'Asignacion no autorizada');
const resultOf = (attempt) => ({
  attemptId: attempt.id, assignmentId: attempt.assignmentId, score: attempt.score,
  maxScore: attempt.maxScore, status: attempt.status, pendingGrading: attempt.pendingGrading,
});
const emailOf = (email) => typeof email === 'string' ? email.trim().toLowerCase() : '';
const nonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const timeOf = (value) => {
  const date = value?.toDate?.() ?? value;
  return date instanceof Date ? date.getTime() : typeof date === 'string' ? Date.parse(date) : NaN;
};

function normalizeQuestions(quiz) {
  return (quiz?.preguntas || []).map((question, index) => {
    const type = question.type === 'open-ended' ? 'open-ended' : 'multiple-choice';
    return { id: question.id || `question-${index + 1}`, type, enunciado: question.enunciado,
      opciones: type === 'multiple-choice' ? (question.opciones ?? []) : [],
      points: Number.isFinite(question.points) && question.points > 0 ? question.points : 1,
      respuestaCorrecta: question.respuestaCorrecta };
  });
}

function isOwnActiveProfile(profile, auth, tenantId) {
  if (profile?.tenantId !== tenantId || profile.estadoMatricula !== 'activo') return false;
  if (profile.authUid != null && profile.authUid !== '') return profile.authUid === auth.uid;
  const email = emailOf(auth.token?.email);
  return auth.token?.email_verified === true && Boolean(email) && emailOf(profile.correo) === email;
}

function isEligibleAssignment(assignment, student, tenantId, quizId, submittedAt) {
  const target = assignment?.destinatario;
  const validTarget = target?.tipo === 'estudiante'
    ? Array.isArray(target.estudianteIds) && target.estudianteIds.every(nonEmptyString)
    : target?.tipo === 'grupo' ? nonEmptyString(target.grupo)
      : target?.tipo === 'grado' && ((target.grupo == null || nonEmptyString(target.grupo))
        && (target.grados == null || (Array.isArray(target.grados) && target.grados.every(nonEmptyString)))
        && (nonEmptyString(target.grupo) || (Array.isArray(target.grados) && target.grados.length)));
  return assignment?.tenantId === tenantId && assignment.recursoId === quizId
    && assignment.estado === 'publicada' && validTarget
    && timeOf(assignment.fechaApertura) <= timeOf(submittedAt)
    && (assignment.fechaCierre == null || timeOf(submittedAt) <= timeOf(assignment.fechaCierre))
    && aplicaAlEstudiante(assignment, student);
}

function refsOf(firestore, tenantId, quizId) {
  const tenant = firestore.collection('tenants').doc(tenantId);
  return { quiz: tenant.collection('quizzes').doc(quizId), assignments: tenant.collection('asignaciones'), metrics: tenant.collection('quizMetrics') };
}

const groupSlug = (group) => String(group).toLowerCase().replace(/[^a-z0-9]+/g, '-');

async function belongsToAssignmentJornada({ tenant, assignment, student, studentId, read }) {
  if (assignment.jornadaId == null) return true;
  if (!nonEmptyString(assignment.jornadaId)) return false;
  const jornadaSnap = await read(tenant.collection('jornadas').doc(assignment.jornadaId));
  if (!jornadaSnap.exists) return false;
  const jornada = jornadaSnap.data();
  if (!nonEmptyString(jornada.ejecucionProgramaId)) return false;
  const execution = tenant.collection('ejecucionesPrograma').doc(jornada.ejecucionProgramaId);
  const enrollment = await read(execution.collection('inscripciones').doc(studentId));
  if (enrollment.exists) return enrollment.data().estado === 'activa';
  if (student.estadoPago === 'Vencido' || jornada.gradosExcluidos?.includes(student.grado)) return false;
  const executionSnap = await read(execution);
  return executionSnap.exists && groupSlug(student.grupo) === executionSnap.data().grupoId
    && student.sedeId === executionSnap.data().sedeId;
}

async function authorizeStudentQuiz({ firestore, tenantId, quizId, assignmentId, studentId, auth, submittedAt, read = (ref) => ref.get() }) {
  if (auth.token?.rol !== 'Estudiante') throw assignmentDenied();
  const { assignments } = refsOf(firestore, tenantId, quizId);
  const [profileSnap, assignmentSnap] = await Promise.all([
    read(firestore.collection('estudiantes').doc(studentId)), read(assignments.doc(assignmentId)),
  ]);
  const profile = profileSnap.data(); const assignment = assignmentSnap.data();
  if (!profileSnap.exists || !assignmentSnap.exists || !isOwnActiveProfile(profile, auth, tenantId)
    || !isEligibleAssignment(assignment, { ...profile, id: studentId }, tenantId, quizId, submittedAt)
    || !await belongsToAssignmentJornada({ tenant: firestore.collection('tenants').doc(tenantId), assignment, student: profile, studentId, read })) throw assignmentDenied();
  return { profile, assignment };
}

function crearServicioObtenerQuizEstudiante({ firestore, now = () => new Date() }) {
  return async (data, context) => {
    const auth = authOf(context); const tenantId = idOf(data?.tenantId, 'tenantId');
    const recursoId = idOf(data?.recursoId, 'recursoId'); const assignmentId = idOf(data?.assignmentId, 'assignmentId', 500);
    const studentId = idOf(data?.studentId, 'studentId'); tenantOf(tenantId, auth);
    await authorizeStudentQuiz({ firestore, tenantId, quizId: recursoId, assignmentId, studentId, auth, submittedAt: now() });
    const snap = await refsOf(firestore, tenantId, recursoId).quiz.get();
    return { preguntas: snap.exists ? normalizeQuestions(snap.data()).map(({ respuestaCorrecta, ...question }) => question) : null };
  };
}

function draftRef(quiz, assignmentId, studentId) {
  return quiz.collection('drafts').doc(assignmentId).collection('students').doc(studentId);
}

function crearServicioSaveQuizDraft({ firestore }) {
  return async (data, context) => {
    const auth = authOf(context);
    const tenantId = idOf(data?.tenantId, 'tenantId');
    tenantOf(tenantId, auth);
    const quizId = idOf(data?.quizId, 'quizId');
    const assignmentId = idOf(data?.assignmentId, 'assignmentId', 500);
    const studentId = idOf(data?.studentId, 'studentId');
    const { quiz } = refsOf(firestore, tenantId, quizId);
    return firestore.runTransaction(async tx => {
      await authorizeStudentQuiz({ firestore, tenantId, quizId, assignmentId, studentId, auth,
        submittedAt: new Date(), read: ref => tx.get(ref) });
      const prior = await tx.get(quiz.collection('attempts').where('assignmentId', '==', assignmentId)
        .where('studentId', '==', studentId).limit(MAX_ATTEMPTS));
      if (prior.docs.length !== data.attemptsUsed || prior.docs.length >= MAX_ATTEMPTS
        || prior.docs.some(doc => doc.data().pendingGrading)) throw error('failed-precondition', 'Actualiza el intento');
      const snapshot = await tx.get(quiz);
      if (!snapshot.exists) throw assignmentDenied();
      const questions = normalizeQuestions(snapshot.data());
      const invalid = () => error('invalid-argument', 'Borrador inválido');
      if (!Array.isArray(data.answers) || data.answers.length > questions.length) throw invalid();
      const seen = new Set();
      const answers = data.answers.map(({ questionId, value } = {}) => {
        const q = questions.find(item => item.id === questionId);
        if (!q || seen.has(questionId) || typeof value !== 'string' || !value.trim() || value.length > 2000
          || (q.type === 'multiple-choice' && !q.opciones.includes(value))) throw invalid();
        seen.add(questionId);
        return { questionId, value };
      });
      tx.set(draftRef(quiz, assignmentId, studentId), { answers, total: questions.length,
        attemptsUsed: data.attemptsUsed, uid: auth.uid, updatedAt: new Date().toISOString() });
      return { saved: true };
    });
  };
}

function crearServicioGetQuizAttemptState({ firestore, now = () => new Date() }) {
  return async (data, context) => {
    const auth = authOf(context); const tenantId = idOf(data?.tenantId, 'tenantId');
    const quizId = idOf(data?.quizId, 'quizId'); const assignmentId = idOf(data?.assignmentId, 'assignmentId', 500);
    const studentId = idOf(data?.studentId, 'studentId'); tenantOf(tenantId, auth);
    await authorizeStudentQuiz({ firestore, tenantId, quizId, assignmentId, studentId, auth, submittedAt: now() });
    const snapshot = await refsOf(firestore, tenantId, quizId).quiz.collection('attempts')
      .where('assignmentId', '==', assignmentId).where('studentId', '==', studentId)
      .get();
    const attempts = snapshot.docs.map((doc) => doc.data()).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || b.id.localeCompare(a.id));
    const attempt = attempts.find((item) => item.pendingGrading) ?? attempts[0];
    const draft = (await draftRef(refsOf(firestore, tenantId, quizId).quiz, assignmentId, studentId).get()).data();
    const current = draft?.uid === auth.uid && draft.attemptsUsed === attempts.length && draft.answers.length > 0;
    return { attemptsUsed: attempts.length, attempt: attempt ? resultOf(attempt) : null,
      ...(current && { draft: { answers: draft.answers, total: draft.total } }) };
  };
}

function crearServicioSubmitQuizAttempt({ firestore, now = () => new Date().toISOString() }) {
  return async (data, context) => {
    const auth = authOf(context); const tenantId = idOf(data?.tenantId, 'tenantId'); const quizId = idOf(data?.quizId, 'quizId');
    const assignmentId = idOf(data?.assignmentId, 'assignmentId', 500); const studentId = idOf(data?.studentId, 'studentId');
    const key = idOf(data?.idempotencyKey, 'idempotencyKey'); tenantOf(tenantId, auth);
    if (auth.token?.rol !== 'Estudiante') throw assignmentDenied();
    if (!Array.isArray(data?.answers)) throw error('invalid-argument', 'answers es obligatorio');
    const { quiz, metrics } = refsOf(firestore, tenantId, quizId); const attemptId = `attempt-${studentId}-${key}`;
    return firestore.runTransaction(async (transaction) => {
      const submittedAt = now(); const attemptRef = quiz.collection('attempts').doc(attemptId);
      const { assignment } = await authorizeStudentQuiz({
        firestore, tenantId, quizId, assignmentId, studentId, auth, submittedAt, read: (ref) => transaction.get(ref),
      });
      const existing = await transaction.get(attemptRef);
      if (existing.exists) {
        const attempt = existing.data();
        if (attempt.studentId !== studentId || attempt.assignmentId !== assignmentId || attempt.submittedByUid !== auth.uid) throw assignmentDenied();
        return resultOf(attempt);
      }
      const quizSnap = await transaction.get(quiz); if (!quizSnap.exists) throw assignmentDenied();
      const questions = normalizeQuestions(quizSnap.data());
      if (!questions.length || data.answers.length !== questions.length) throw error('invalid-argument', 'Responde todas las preguntas');
      const byId = new Map(questions.map((question) => [question.id, question])); const used = new Set();
      const answers = data.answers.map((answer) => {
        const questionId = idOf(answer?.questionId, 'questionId'); const question = byId.get(questionId);
        const value = typeof answer?.value === 'string' ? clean(answer.value) : '';
        const automatic = question?.type === 'multiple-choice';
        if (!question || used.has(questionId) || !value || (automatic && (!Array.isArray(question.opciones) || !question.opciones.includes(answer.value)))) throw error('invalid-argument', 'Respuesta invalida');
        used.add(questionId);
        return { questionId, value, maxPoints: question.points, awardedPoints: automatic && value === question.respuestaCorrecta ? question.points : 0,
          status: automatic ? 'auto_graded' : 'pending', ...(!automatic && { prompt: question.enunciado ?? null }) };
      });
      const pendingGrading = answers.some((answer) => answer.status === 'pending'); const score = answers.reduce((total, answer) => total + answer.awardedPoints, 0);
      const attempt = { id: attemptId, assignmentId, quizId, studentId, submittedByUid: auth.uid, idempotencyKey: key,
        submittedAnswerCount: answers.length, jornadaAtSubmission: assignment.jornadaId ?? null, authorAtSubmission: assignment.creadoPorUid ?? assignment.publicadoPorUid ?? null,
        score, maxScore: questions.reduce((total, question) => total + question.points, 0), pendingGrading, status: pendingGrading ? 'pending' : 'auto_graded', submittedAt };
      const metricRef = metrics.doc(assignmentId); const [metricSnap, prior] = await Promise.all([transaction.get(metricRef), transaction.get(quiz.collection('attempts').where('assignmentId', '==', assignmentId).where('studentId', '==', studentId).limit(MAX_ATTEMPTS))]);
      if (prior.docs.length >= MAX_ATTEMPTS) throw error('resource-exhausted', 'Limite de intentos alcanzado');
      const metric = metricSnap.exists ? metricSnap.data() : {}; transaction.set(attemptRef, attempt);
      transaction.delete(draftRef(quiz, assignmentId, studentId));
      answers.forEach((answer) => transaction.set(attemptRef.collection('answers').doc(answer.questionId), answer));
      const pendingCount = (metric.pendingGrading || 0) + (pendingGrading ? 1 : 0);
      transaction.set(metricRef, { assignmentId, latestScore: score, updatedAt: submittedAt, totalAttempts: (metric.totalAttempts || 0) + 1,
        completedAttempts: (metric.completedAttempts || 0) + (pendingGrading ? 0 : 1), pendingGrading: pendingCount, completionState: pendingCount ? 'pending' : 'completed' });
      return resultOf(attempt);
    });
  };
}

const isGradingAdmin = (auth) => ['Admin', 'SuperAdmin'].includes(auth.token.rol);
function matchesSubmissionScope(attempt, assignment, auth) {
  if (isGradingAdmin(auth)) return true;
  return assignment.jornadaId
    ? attempt.jornadaAtSubmission === assignment.jornadaId
    : attempt.jornadaAtSubmission === null && attempt.authorAtSubmission === auth.uid;
}

async function checkedGradingAssignment(firestore, read, auth, tenantId, quizId, assignmentId) {
  const tenant = firestore.collection('tenants').doc(tenantId);
  const assignment = (await read(tenant.collection('asignaciones').doc(assignmentId))).data();
  if (assignment?.tenantId !== tenantId || assignment.recursoId !== quizId) throw assignmentDenied();
  if (isGradingAdmin(auth)) return assignment;
  if (!assignment.jornadaId) {
    if (assignment.creadoPorUid !== auth.uid && assignment.publicadoPorUid !== auth.uid) throw assignmentDenied();
    return assignment;
  }
  const jornadaId = idOf(assignment.jornadaId, 'jornadaId', 500);
  const jornada = (await read(tenant.collection('jornadas').doc(jornadaId))).data();
  if (jornada?.tenantId !== tenantId || jornada.instructorId !== auth.uid) throw assignmentDenied();
  return assignment;
}

function crearServicioListPendingQuizAnswers({ firestore }) {
  return async (data, context) => {
    const auth = authOf(context); const tenantId = idOf(data?.tenantId, 'tenantId');
    const quizId = idOf(data?.quizId, 'quizId'); const assignmentId = idOf(data?.assignmentId, 'assignmentId', 500);
    tenantOf(tenantId, auth); if (!GRADERS.has(auth.token?.rol)) throw assignmentDenied();
    const assignment = await checkedGradingAssignment(firestore, (ref) => ref.get(), auth, tenantId, quizId, assignmentId);
    let query = refsOf(firestore, tenantId, quizId).quiz.collection('attempts')
      .where('assignmentId', '==', assignmentId).where('pendingGrading', '==', true);
    if (!isGradingAdmin(auth)) {
      query = query.where('jornadaAtSubmission', '==', assignment.jornadaId || null);
      if (!assignment.jornadaId) query = query.where('authorAtSubmission', '==', auth.uid);
    }
    query = query.orderBy('__name__');
    if (data.cursor != null) query = query.startAfter(idOf(data.cursor, 'cursor', 256));
    const pending = await query.limit(GRADING_PAGE_SIZE + 1).get();
    const page = pending.docs.slice(0, GRADING_PAGE_SIZE);
    const perAttempt = await Promise.all(page.filter((attempt) => matchesSubmissionScope(attempt.data(), assignment, auth)).map(async (attempt) => {
      const answers = await attempt.ref.collection('answers').where('status', '==', 'pending').get();
      return answers.docs.map((doc) => {
        const { value, maxPoints, prompt } = doc.data();
        return { attemptId: attempt.id, answerId: doc.id, studentId: attempt.data().studentId, prompt: prompt ?? doc.id, value, maxPoints };
      });
    }));
    return {
      answers: perAttempt.flat(),
      ...(pending.docs.length > GRADING_PAGE_SIZE && { nextCursor: page.at(-1).id }),
    };
  };
}

function crearServicioGradeQuizAnswer({ firestore, now = () => new Date().toISOString() }) {
  return async (data, context) => {
    const auth = authOf(context); const tenantId = idOf(data?.tenantId, 'tenantId'); const quizId = idOf(data?.quizId, 'quizId');
    const attemptId = idOf(data?.attemptId, 'attemptId', 256); const answerId = idOf(data?.answerId, 'answerId');
    tenantOf(tenantId, auth); if (!GRADERS.has(auth.token?.rol)) throw error('permission-denied', 'No autorizado para calificar');
    if (!Number.isFinite(data?.points) || data.points < 0) throw error('invalid-argument', 'Puntaje invalido');
    const { quiz, metrics } = refsOf(firestore, tenantId, quizId); const attemptRef = quiz.collection('attempts').doc(attemptId);
    const answerRef = attemptRef.collection('answers').doc(answerId);
    return firestore.runTransaction(async (transaction) => {
      const attemptSnap = await transaction.get(attemptRef); if (!attemptSnap.exists) throw error('not-found', 'Intento no encontrado');
      const oldAttempt = attemptSnap.data(); const assignmentId = idOf(oldAttempt.assignmentId, 'assignmentId', 500);
      if (data.assignmentId != null && data.assignmentId !== assignmentId) throw assignmentDenied();
      const assignment = await checkedGradingAssignment(firestore, (ref) => transaction.get(ref), auth, tenantId, quizId, assignmentId);
      if (!matchesSubmissionScope(oldAttempt, assignment, auth)) throw assignmentDenied();
      const stored = (await transaction.get(attemptRef.collection('answers'))).docs;
      const answer = stored.find((doc) => doc.id === answerId)?.data();
      if (!answer) throw error('not-found', 'Respuesta no encontrada');
      if (!oldAttempt.pendingGrading || answer.status !== 'pending') throw error('invalid-argument', 'Calificacion invalida');
      const answers = stored.map((doc) => doc.data()); const sum = (field) => answers.reduce((total, item) => total + item[field], 0);
      const originalScore = sum('awardedPoints'); const maxScore = sum('maxPoints');
      if ((oldAttempt.submittedAnswerCount !== undefined && oldAttempt.submittedAnswerCount !== answers.length)
        || answers.some((item) => !['pending', 'auto_graded', 'manual_graded'].includes(item.status) || !Number.isFinite(item.maxPoints)
          || item.maxPoints <= 0 || !Number.isFinite(item.awardedPoints) || item.awardedPoints < 0 || item.awardedPoints > item.maxPoints
          || (item.status === 'pending' && item.awardedPoints !== 0)) || !Number.isFinite(oldAttempt.maxScore) || !Number.isFinite(maxScore)
        || (maxScore > oldAttempt.maxScore && !totalsAgree(maxScore, oldAttempt.maxScore, answers.length))
        || !totalsAgree(originalScore, oldAttempt.score, answers.length)) throw error('failed-precondition', 'No se puede verificar el puntaje original del intento.');
      if (data.points > answer.maxPoints) throw error('invalid-argument', 'Calificacion invalida');
      const gradedAt = now(); const updatedAnswer = { ...answer, awardedPoints: data.points, status: 'manual_graded', feedback: clean(data.feedback), gradedByUid: auth.uid, gradedAt };
      const pendingGrading = stored.some((doc) => doc.id !== answerId && doc.data().status === 'pending');
      const updatedAttempt = { ...oldAttempt, score: originalScore + data.points, pendingGrading, status: pendingGrading ? 'pending' : 'manual_graded', gradedAt };
      const metricRef = metrics.doc(assignmentId); const metricSnap = await transaction.get(metricRef); const metric = metricSnap.exists ? metricSnap.data() : { totalAttempts: 1, completedAttempts: 0, pendingGrading: 1 };
      const completed = pendingGrading ? 0 : 1;
      const pendingCount = Math.max(pendingGrading ? 1 : 0, (metric.pendingGrading || 0) - completed);
      transaction.set(answerRef, updatedAnswer);
      transaction.set(attemptRef, updatedAttempt);
      transaction.set(metricRef, {
        ...metric, assignmentId, pendingGrading: pendingCount,
        completedAttempts: (metric.completedAttempts || 0) + completed, latestScore: updatedAttempt.score,
        completionState: pendingCount ? 'pending' : 'completed', updatedAt: gradedAt,
      });
      return resultOf(updatedAttempt);
    });
  };
}

function validatePublishedQuestions(input) {
  const invalid = () => error('invalid-argument', 'Revisa las preguntas, las opciones y los puntos del quiz.');
  if (!Array.isArray(input) || input.length === 0 || input.length > 50) throw invalid();

  const ids = new Set();
  return input.map((question) => {
    let id;
    try {
      id = idOf(question?.id, 'questionId');
    } catch {
      throw invalid();
    }
    const enunciado = typeof question.enunciado === 'string' ? clean(question.enunciado) : '';
    const { type, points } = question;
    if (ids.has(id) || !enunciado || !Number.isSafeInteger(points) || points < 1 || points > 1000) throw invalid();
    ids.add(id);

    const base = { id, type, enunciado, points };
    if (type === 'open-ended') return { ...base, opciones: [] };
    if (type !== 'multiple-choice' || !Array.isArray(question.opciones)
      || question.opciones.length < 2 || question.opciones.length > 10
      || !question.opciones.every((option) => typeof option === 'string' && option.trim())) throw invalid();

    const opciones = question.opciones.map(clean);
    const respuestaCorrecta = clean(question.respuestaCorrecta);
    if (opciones.some((option) => !option) || new Set(opciones).size !== opciones.length
      || !opciones.includes(respuestaCorrecta)) throw invalid();
    return { ...base, opciones, respuestaCorrecta };
  });
}

function crearServicioPublishQuiz({ firestore, now = () => new Date().toISOString() }) {
  return async (data, context) => {
    const auth = authOf(context);
    const tenantId = idOf(data?.tenantId, 'tenantId');
    if (auth.token?.tenantId !== tenantId) throw error('permission-denied', 'Tenant no autorizado');
    if (!GRADERS.has(auth.token?.rol)) throw error('permission-denied', 'No tienes permiso para publicar quizzes.');

    // Keep disabled until the staff-only question bank rules are deployed and verified.
    if (process.env.NATIVE_QUIZ_PUBLISH_ENABLED !== 'true') {
      throw error('failed-precondition', 'La publicación de quizzes no está habilitada.');
    }

    const title = typeof data?.title === 'string' ? clean(data.title) : '';
    if (!title || title.length > 120) throw error('invalid-argument', 'El título del quiz debe tener entre 1 y 120 caracteres.');
    const preguntas = validatePublishedQuestions(data.questions);
    const id = randomUUID();
    const timestamp = now();
    const recurso = {
      id, tenantId, origen: 'nativo', nombre: title, tituloVisible: title,
      ficha: { tipo: 'quiz', disciplina: 'Taekwondo', usos: ['evaluacion'] },
      estado: 'aprobado', creadoPorUid: auth.uid, aprobadoPorUid: auth.uid,
      creadoEn: timestamp, aprobadoEn: timestamp, actualizadoEn: timestamp,
    };
    const tenant = firestore.collection('tenants').doc(tenantId);
    await firestore.runTransaction(async (transaction) => {
      transaction.set(tenant.collection('recursos').doc(id), recurso);
      transaction.set(tenant.collection('quizzes').doc(id), {
        recursoId: id, tenantId, schemaVersion: 1, preguntas,
        actualizadoPorUid: auth.uid, actualizadoEn: timestamp,
      });
    });
    return { recurso };
  };
}

module.exports = {
  crearServicioSaveQuizDraft,
  crearServicioGradeQuizAnswer,
  crearServicioGetQuizAttemptState,
  crearServicioListPendingQuizAnswers,
  crearServicioObtenerQuizEstudiante,
  crearServicioPublishQuiz,
  crearServicioSubmitQuizAttempt,
  validatePublishedQuestions,
};
