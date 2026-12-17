'use strict';

const { randomUUID } = require('node:crypto');

const GRADERS = new Set(['Admin', 'SuperAdmin', 'Editor', 'Asistente', 'Maestro']);
const error = (code, message) => Object.assign(new Error(message), { code });

function authOf(context) {
  if (!context?.auth?.uid) throw error('unauthenticated', 'Usuario no autenticado');
  return context.auth;
}

function idOf(value, name) {
  if (typeof value !== 'string') throw error('invalid-argument', `${name} es obligatorio`);
  const id = value.trim();
  if (!id || id.length > 120 || !/^[A-Za-z0-9_-]+$/.test(id)) {
    throw error('invalid-argument', `${name} es obligatorio`);
  }
  return id;
}

function clean(value) {
  return String(value ?? '').replace(/<[^>]*>/g, '').trim().slice(0, 2000);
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

module.exports = { crearServicioPublishQuiz, validatePublishedQuestions };
