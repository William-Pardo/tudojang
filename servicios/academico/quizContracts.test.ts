import { normalizarPreguntaQuizNativa, sanitizarPreguntasNativasParaEstudiante, obtenerOrigenRecurso, NATIVE_QUIZ_SCHEMA_VERSION, nativeQuizAuthoringEnabled } from '../../models/academico/quiz';

describe('quiz native contracts and compatibility', () => {
  it('normalizes legacy questions with stable ids and versioned mixed-question fields', () => {
    expect(normalizarPreguntaQuizNativa({ enunciado: 'Legacy', opciones: ['A'], respuestaCorrecta: 'A' }, 0)).toEqual({
      id: 'question-1', type: 'multiple-choice', enunciado: 'Legacy', opciones: ['A'], respuestaCorrecta: 'A', points: 1,
    });
  });

  it('whitelists student-safe fields and ignores malformed persisted question records', () => {
    expect(sanitizarPreguntasNativasParaEstudiante([
      {
        id: 'q1', type: 'multiple-choice', enunciado: 'Q', opciones: ['A'], respuestaCorrecta: 'A', points: 2,
        internalNotes: 'must not be exposed',
      },
      {
        id: 'q2', type: 'open-ended', enunciado: 'Explain', opciones: [], points: 5,
        gradingPrompt: 'must not be exposed',
      },
      {
        id: 'legacy-record', type: 'legacy', enunciado: 'Old persisted data', opciones: ['A'], points: 1,
      },
    ])).toEqual([
      { id: 'q1', type: 'multiple-choice', enunciado: 'Q', opciones: ['A'], points: 2 },
      { id: 'q2', type: 'open-ended', enunciado: 'Explain', opciones: [], points: 5 },
    ]);
  });

  it('defaults legacy resources to Drive and supports native resources without Drive', () => {
    expect(obtenerOrigenRecurso({ externalFileId: 'drive-1' })).toBe('drive');
    expect(obtenerOrigenRecurso({ origen: 'nativo', ficha: { tipo: 'quiz' } })).toBe('nativo');
    expect(NATIVE_QUIZ_SCHEMA_VERSION).toBe(1);
    expect(typeof nativeQuizAuthoringEnabled()).toBe('boolean');
  });
});
