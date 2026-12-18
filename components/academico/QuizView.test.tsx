import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import QuizView, { evaluarQuiz, type PreguntaQuiz } from './QuizView';
import type { AsignacionCentroEstudios } from '../../models/academico/asignacionService.types';

import { quizEvaluationService, type QuizAttemptState } from '../../servicios/academico/quizEvaluationService';

jest.mock('../../servicios/academico/quizEvaluationService', () => ({
  quizEvaluationService: { saveDraft: jest.fn(), getAttemptState: jest.fn(), submitAttempt: jest.fn() },
}));

const preguntas: PreguntaQuiz[] = [
  {
    id: 'p1',
    enunciado: 'Pregunta de prueba',
    opciones: ['Incorrecta', 'Correcta'],
    respuestaCorrecta: 'Correcta',
  },
];

const asignacion: AsignacionCentroEstudios = {
  id: 'quiz-1',
  tenantId: 'tenant-1',
  recursoId: 'r1',
  titulo: 'Quiz demo',
  descripcion: 'Evaluación',
  destinatario: { tipo: 'grupo', grupo: 'Todos' },
  uso: 'evaluacion',
  momento: 'durante',
  obligatoria: true,
  fechaApertura: '2026-06-26T00:00:00.000Z',
  estado: 'publicada',
  creadoPorUid: 'admin',
  creadoEn: '2026-06-26T00:00:00.000Z',
  actualizadoEn: '2026-06-26T00:00:00.000Z',
  estadoProgreso: 'disponible',
  porcentajeProgreso: 0,
  urgencia: 'alta',
};

describe('QuizView', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('evalúa quiz aprobado con umbral por defecto y estado post-quiz', () => {
    expect(evaluarQuiz(preguntas, { p1: 'Correcta' })).toEqual({
      puntaje: 100,
      aprobado: true,
      respuestasCorrectas: 1,
      totalPreguntas: 1,
      intentosUsados: 1,
      estadoPostQuiz: 'aprobado',
    });
  });

  it('bloquea envío hasta responder y luego muestra resultado aprobado', async () => {
    const user = userEvent.setup();
    const onResultado = jest.fn();
    render(<QuizView modoSimulacion asignacion={asignacion} preguntas={preguntas} onResultado={onResultado} />);

    expect(screen.getByRole('button', { name: /enviar respuestas/i })).toBeDisabled();

    await user.click(screen.getByLabelText('Correcta'));
    await user.click(screen.getByRole('button', { name: /enviar respuestas/i }));

    expect(await screen.findByText(/quiz aprobado/i)).toBeInTheDocument();
    expect(screen.getByText(/puntaje: 100%/i)).toBeInTheDocument();
    expect(onResultado).toHaveBeenCalledWith(expect.objectContaining({
      aprobado: true,
      estadoPostQuiz: 'aprobado',
    }));
  });

  it('agota intentos y deja el quiz en requiere refuerzo', async () => {
    const user = userEvent.setup();
    const onResultado = jest.fn();
    render(<QuizView modoSimulacion asignacion={asignacion} preguntas={preguntas} maxIntentos={1} onResultado={onResultado} />);

    await user.click(screen.getByLabelText('Incorrecta'));
    await user.click(screen.getByRole('button', { name: /enviar respuestas/i }));

    expect(screen.getByText(/requiere refuerzo/i)).toBeInTheDocument();
    expect(screen.getByText(/intento 1\/1/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /enviar respuestas/i })).toBeDisabled();
    expect(onResultado).toHaveBeenCalledWith(expect.objectContaining({
      aprobado: false,
      estadoPostQuiz: 'requiere_refuerzo',
      intentosUsados: 1,
    }));
  });

  it('guarda y reanuda resultado aprobado desde localStorage', async () => {
    const user = userEvent.setup();
    const onResultadoInicial = jest.fn();
    const { unmount } = render(
      <QuizView modoSimulacion asignacion={asignacion} preguntas={preguntas} onResultado={onResultadoInicial} />
    );

    await user.click(screen.getByLabelText('Correcta'));
    await user.click(screen.getByRole('button', { name: /enviar respuestas/i }));
    expect(await screen.findByText(/quiz aprobado/i)).toBeInTheDocument();

    unmount();

    const onResultadoRestaurado = jest.fn();
    render(<QuizView modoSimulacion asignacion={asignacion} preguntas={preguntas} onResultado={onResultadoRestaurado} />);

    expect(await screen.findByText(/quiz aprobado/i)).toBeInTheDocument();
    expect(screen.getByText(/puntaje: 100%/i)).toBeInTheDocument();
    expect(onResultadoRestaurado).toHaveBeenCalledWith(expect.objectContaining({
      aprobado: true,
      estadoPostQuiz: 'aprobado',
    }));
  });
});


describe('server-graded QuizView', () => {
  const scope = { tenantId: 'tenant-1', assignmentId: 'quiz-1', quizId: 'r1', studentId: 'student-1' };
  const choice = { id: 'choice', type: 'multiple-choice', enunciado: 'Choose', opciones: ['Yes', 'No'], points: 5 } as const;
  const open = { id: 'open', type: 'open-ended' as const, enunciado: 'Explain', opciones: [] as [], points: 2 };
  const options = { ...choice, opciones: [...choice.opciones] };
  const read = jest.mocked(quizEvaluationService.getAttemptState);
  const submit = jest.mocked(quizEvaluationService.submitAttempt);
  const graded = { attemptId: 'attempt-1', assignmentId: scope.assignmentId, status: 'auto_graded' as const, pendingGrading: false, score: 4, maxScore: 5 };
  const pending = { ...graded, status: 'pending' as const, pendingGrading: true };
  const send = () => screen.getByRole('button', { name: /enviar respuestas/i });
  const view = (studentId = scope.studentId) => (
    <QuizView asignacion={asignacion} estudianteId={studentId} modoEstudiante preguntas={[options, open]} />
  );

  beforeEach(() => {
    jest.resetAllMocks();
    Object.defineProperty(crypto, 'randomUUID', {
      configurable: true, value: () => '123e4567-e89b-42d3-a456-426614174000',
    });
    read.mockResolvedValue({ attemptsUsed: 0, attempt: null });
    jest.mocked(quizEvaluationService.saveDraft).mockResolvedValue(undefined);
    submit.mockResolvedValue(graded);
  });

  it('restores a half-complete quiz without charging an attempt and separates the final score', async () => {
    const user = userEvent.setup();
    const first = render(view());
    await screen.findByText(/Intentos disponibles: 2/);
    await user.click(screen.getByLabelText('Yes'));
    await screen.findByText('Borrador guardado');
    expect(screen.getByText('Avance 1/2 · 50%')).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
    first.unmount();
    read.mockResolvedValueOnce({ attemptsUsed: 0, attempt: null, draft: { total: 2,
      answers: [{ questionId: 'choice', value: 'Yes' }] } });
    render(view());
    await screen.findByText('Borrador recuperado');
    expect(screen.getByLabelText('Yes')).toBeChecked();
    await user.type(screen.getByLabelText('Explain'), 'test');
    await user.click(send());
    await screen.findByText(/Puntaje: 80%/);
    expect(screen.getByText('Avance 2/2 · 100%')).toBeInTheDocument();
  });

  it('submits both answer types and retries the same request without consuming twice', async () => {
    submit.mockRejectedValueOnce(new Error('Connection lost'));
    const user = userEvent.setup();
    render(view());
    await user.click(await screen.findByRole('radio', { name: 'Yes' }));
    await user.type(screen.getByRole('textbox', { name: 'Explain' }), 'My answer');
    await user.click(send());
    expect(await screen.findByRole('alert')).toHaveTextContent(/no se pudieron enviar/i);
    expect(screen.getByRole('textbox', { name: 'Explain' })).toBeDisabled();
    expect(screen.getByText(/intentos disponibles: 2/i)).toBeInTheDocument();
    await user.click(send());
    expect(await screen.findByText(/puntaje: 80%/i)).toBeInTheDocument();
    expect(read).toHaveBeenCalledWith(scope);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenNthCalledWith(1, {
      ...scope, idempotencyKey: expect.any(String),
      answers: [{ questionId: 'choice', value: 'Yes' }, { questionId: 'open', value: 'My answer' }],
    });
    expect(submit.mock.calls[1][0]).toEqual(submit.mock.calls[0][0]);
  });

  it.each([
    ['pending grading', pending, /pendiente de calificación/i],
    ['graded result', graded, /puntaje: 80%/i],
  ])('refreshes the exhausted limit and displays the latest %s', async (_label, attempt, expected) => {
    read.mockResolvedValueOnce({ attemptsUsed: 1, attempt: null })
      .mockResolvedValueOnce({ attemptsUsed: 2, attempt });
    submit.mockRejectedValueOnce({ code: 'functions/resource-exhausted' });
    const user = userEvent.setup();
    render(view());
    await user.click(await screen.findByRole('radio', { name: 'Yes' }));
    await user.type(screen.getByRole('textbox', { name: 'Explain' }), 'My answer');
    await user.click(send());

    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(screen.getByText('Intentos disponibles: 0')).toBeInTheDocument();
    expect(read).toHaveBeenNthCalledWith(2, scope);
    expect(send()).toBeDisabled();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('ignores an exhausted-limit refresh from the previous student scope', async () => {
    let finish!: (state: QuizAttemptState) => void;
    read.mockResolvedValueOnce({ attemptsUsed: 1, attempt: null })
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    submit.mockRejectedValueOnce({ code: 'functions/resource-exhausted' });
    const user = userEvent.setup();
    const { rerender } = render(view());
    await user.click(await screen.findByRole('radio', { name: 'Yes' }));
    await user.type(screen.getByRole('textbox', { name: 'Explain' }), 'My answer');
    await user.click(send());
    expect(await screen.findByText(/consultando el estado/i)).toBeInTheDocument();
    rerender(view('student-2'));

    expect(await screen.findByText('Intentos disponibles: 2')).toBeInTheDocument();
    await act(async () => finish({ attemptsUsed: 2, attempt: pending }));
    expect(read).toHaveBeenLastCalledWith({ ...scope, studentId: 'student-2' });
    expect(screen.getByText('Intentos disponibles: 2')).toBeInTheDocument();
    expect(screen.queryByText(/pendiente de calificación/i)).not.toBeInTheDocument();
  });

  it('unlocks answers and uses a new key if the exhausted-limit refresh allows submission', async () => {
    const uuid = jest.fn()
      .mockReturnValueOnce('123e4567-e89b-42d3-a456-426614174000')
      .mockReturnValueOnce('123e4567-e89b-42d3-a456-426614174001');
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: uuid });
    read.mockResolvedValueOnce({ attemptsUsed: 1, attempt: null })
      .mockRejectedValueOnce(new Error('Connection lost'));
    submit.mockRejectedValueOnce({ code: 'functions/resource-exhausted' });
    const user = userEvent.setup();
    render(view());
    await user.click(await screen.findByRole('radio', { name: 'Yes' }));
    await user.type(screen.getByRole('textbox', { name: 'Explain' }), 'My answer');
    await user.click(send());

    expect(await screen.findByRole('alert')).toHaveTextContent(/estado del quiz/i);
    expect(send()).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /reintentar/i }));
    expect(await screen.findByText('Intentos disponibles: 2')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'No' }));
    await user.click(send());
    expect(await screen.findByText(/puntaje: 80%/i)).toBeInTheDocument();
    expect(submit.mock.calls[1][0].idempotencyKey).not.toBe(submit.mock.calls[0][0].idempotencyKey);
    expect(submit.mock.calls[1][0].answers[0]).toEqual({ questionId: 'choice', value: 'No' });
  });
  it('restores pending grading and does not report a final grade or submit again', async () => {
    read.mockResolvedValue({ attemptsUsed: 1, attempt: pending });
    const { unmount } = render(view());
    expect(await screen.findByText(/pendiente de calificación/i)).toBeInTheDocument();
    expect(send()).toBeDisabled();
    expect(screen.queryByText(/puntaje:/i)).not.toBeInTheDocument();
    unmount();

    read.mockResolvedValue({ attemptsUsed: 1, attempt: { ...graded, status: 'manual_graded' } });
    render(view());
    expect(await screen.findByText(/puntaje: 80%/i)).toBeInTheDocument();
    expect(screen.queryByText(/pendiente de calificación/i)).not.toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });

  it('ignores a late attempt response from the previous student scope', async () => {
    let finish!: (state: QuizAttemptState) => void;
    read.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const { rerender } = render(view());
    rerender(view('student-2'));
    expect(await screen.findByText(/intentos disponibles: 2/i)).toBeInTheDocument();
    await act(async () => finish({ attemptsUsed: 1, attempt: pending }));
    expect(read).toHaveBeenLastCalledWith({ ...scope, studentId: 'student-2' });
    expect(screen.queryByText(/pendiente de calificación/i)).not.toBeInTheDocument();
  });

  it('blocks on failed restoration and loads state again on retry', async () => {
    read.mockRejectedValueOnce(new Error('Connection lost'));
    render(view());
    expect(await screen.findByRole('alert')).toHaveTextContent(/estado del quiz/i);
    expect(send()).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /reintentar/i }));
    expect(await screen.findByText(/intentos disponibles: 2/i)).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
