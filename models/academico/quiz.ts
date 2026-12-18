// models/academico/quiz.ts
// Banco de preguntas editable de un recurso tipo "quiz" de la biblioteca.
// Colección: `tenants/{tenantId}/quizzes/{recursoId}` -- un documento por recurso.

/** Legacy runtime contract preserved until callers migrate to native quiz types. */
export interface PreguntaQuiz {
  id: string;
  enunciado: string;
  opciones: string[];
  respuestaCorrecta: string;
}

/** Legacy persisted resource contract preserved for current quiz readers and writers. */
export interface QuizRecurso {
  recursoId: string;
  tenantId: string;
  preguntas: PreguntaQuiz[];
  actualizadoPorUid: string;
  actualizadoEn: string;
}

export const NATIVE_QUIZ_SCHEMA_VERSION = 1 as const;
export type QuizQuestionType = 'multiple-choice' | 'open-ended';

export interface PreguntaMultipleChoiceNativa {
  id: string;
  type: 'multiple-choice';
  enunciado: string;
  opciones: string[];
  respuestaCorrecta: string;
  points: number;
}

export interface PreguntaAbiertaNativa {
  id: string;
  type: 'open-ended';
  enunciado: string;
  opciones: [];
  points: number;
}

export type PreguntaQuizNativa = PreguntaMultipleChoiceNativa | PreguntaAbiertaNativa;
export type PreguntaQuizNativaEstudiante = Omit<PreguntaMultipleChoiceNativa, 'respuestaCorrecta'> | PreguntaAbiertaNativa;

export interface PreguntaQuizLegacyInput {
  id?: string;
  enunciado: string;
  opciones?: string[];
  respuestaCorrecta?: string;
  type?: QuizQuestionType;
  points?: number;
}

export interface QuizRecursoNativo {
  schemaVersion: typeof NATIVE_QUIZ_SCHEMA_VERSION;
  recursoId: string;
  tenantId: string;
  preguntas: PreguntaQuizNativa[];
  actualizadoPorUid: string;
  actualizadoEn: string;
}

export const esPreguntaMultipleChoiceNativa = (
  pregunta: PreguntaQuizNativa,
): pregunta is PreguntaMultipleChoiceNativa => pregunta.type === 'multiple-choice';

export function normalizarPreguntaQuizNativa(
  input: PreguntaQuizLegacyInput,
  index: number,
): PreguntaQuizNativa {
  const id = input.id || `question-${index + 1}`;
  const points = typeof input.points === 'number' && input.points > 0 ? input.points : 1;

  if (input.type === 'open-ended') {
    return { id, type: 'open-ended', enunciado: input.enunciado, opciones: [], points };
  }

  return {
    id,
    type: 'multiple-choice',
    enunciado: input.enunciado,
    opciones: input.opciones ?? [],
    respuestaCorrecta: input.respuestaCorrecta ?? '',
    points,
  };
}

export function sanitizarPreguntasNativasParaEstudiante(
  preguntas: readonly unknown[],
): PreguntaQuizNativaEstudiante[] {
  const preguntasSanitizadas: PreguntaQuizNativaEstudiante[] = [];

  for (const pregunta of preguntas) {
    if (!esRegistroPreguntaQuiz(pregunta)) {
      continue;
    }

    if (pregunta.type === 'multiple-choice'
      && esPreguntaMultipleChoicePersistidaValida(pregunta)) {
      preguntasSanitizadas.push({
        id: pregunta.id,
        type: 'multiple-choice',
        enunciado: pregunta.enunciado,
        opciones: pregunta.opciones,
        points: pregunta.points,
      });
      continue;
    }

    if (pregunta.type === 'open-ended' && esPreguntaAbiertaPersistidaValida(pregunta)) {
      preguntasSanitizadas.push({
        id: pregunta.id,
        type: 'open-ended',
        enunciado: pregunta.enunciado,
        opciones: [],
        points: pregunta.points,
      });
    }
  }

  return preguntasSanitizadas;
}

type RegistroPreguntaQuizPersistida = Record<string, unknown>;

function esRegistroPreguntaQuiz(value: unknown): value is RegistroPreguntaQuizPersistida {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tieneCamposBaseValidos(pregunta: RegistroPreguntaQuizPersistida): pregunta is RegistroPreguntaQuizPersistida & {
  id: string;
  enunciado: string;
  points: number;
} {
  return typeof pregunta.id === 'string'
    && typeof pregunta.enunciado === 'string'
    && typeof pregunta.points === 'number'
    && Number.isFinite(pregunta.points)
    && pregunta.points > 0;
}

function esPreguntaMultipleChoicePersistidaValida(
  pregunta: RegistroPreguntaQuizPersistida,
): pregunta is RegistroPreguntaQuizPersistida & PreguntaMultipleChoiceNativa {
  return tieneCamposBaseValidos(pregunta)
    && typeof pregunta.respuestaCorrecta === 'string'
    && Array.isArray(pregunta.opciones)
    && pregunta.opciones.every((opcion) => typeof opcion === 'string');
}

function esPreguntaAbiertaPersistidaValida(
  pregunta: RegistroPreguntaQuizPersistida,
): pregunta is RegistroPreguntaQuizPersistida & PreguntaAbiertaNativa {
  return tieneCamposBaseValidos(pregunta)
    && Array.isArray(pregunta.opciones)
    && pregunta.opciones.length === 0;
}

export function obtenerOrigenRecurso(
  recurso: { origen?: 'nativo' | 'drive'; externalFileId?: string; ficha?: { tipo?: string } | null },
): 'nativo' | 'drive' {
  return recurso.origen ?? (recurso.externalFileId ? 'drive' : recurso.ficha?.tipo === 'quiz' ? 'nativo' : 'drive');
}

export function nativeQuizAuthoringEnabled(env: Record<string, string | undefined> = {}): boolean {
  return env.VITE_NATIVE_QUIZ_AUTHORING === 'true';
}

export const QUIZ_PASS_THRESHOLD = 70;
export const porcentajeQuiz = (score: number, maxScore: number) =>
  maxScore > 0 ? Math.round(100 * score / maxScore) : 0;
