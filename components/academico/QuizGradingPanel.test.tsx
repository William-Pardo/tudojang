import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import QuizGradingPanel from './QuizGradingPanel';
import { quizEvaluationService } from '../../servicios/academico/quizEvaluationService';
import type { PendingQuizAnswer } from '../../servicios/academico/quizEvaluationService';
import { listPendingQuizAnswerPage } from '../../servicios/academico/quizGradingService';

jest.mock('../../servicios/academico/quizGradingService');

const list = jest.mocked(listPendingQuizAnswerPage);
const scope = { tenantId: 'tenant', quizId: 'quiz', assignmentId: 'assignment' };
const answer = { attemptId: 'attempt', answerId: 'open', studentId: 'student', prompt: 'Explica', value: 'Mi explicación', maxPoints: 5 };
const result = { attemptId: 'attempt', assignmentId: 'assignment', score: 3, maxScore: 5, pendingGrading: false, status: 'manual_graded' } as const;
const saveButton = () => screen.getByRole('button', { name: 'Guardar calificación' });

beforeEach(() => list.mockReset());
afterEach(() => jest.restoreAllMocks());

it('reaches later attempts through a cursor even when the first page has no answers', async () => {
  list.mockResolvedValueOnce({ answers: [], nextCursor: 'after-20' }).mockResolvedValueOnce({ answers: [answer] });
  const user = userEvent.setup();
  render(<QuizGradingPanel scope={scope} />);
  await user.click(await screen.findByRole('button', { name: 'Cargar más respuestas' }));
  expect(await screen.findByText(answer.value)).toBeInTheDocument();
  expect(list).toHaveBeenNthCalledWith(2, scope, 'after-20');
  expect(screen.queryByRole('button', { name: 'Cargar más respuestas' })).not.toBeInTheDocument();
});

it('enforces the answer cap, submits optional feedback once, and reloads the queue', async () => {
  list.mockResolvedValueOnce({ answers: [answer] }).mockResolvedValueOnce({ answers: [] });
  let resolve!: (value: typeof result) => void;
  const grade = jest.spyOn(quizEvaluationService, 'gradeAnswer').mockReturnValue(new Promise(r => { resolve = r; }));
  const user = userEvent.setup();
  render(<QuizGradingPanel scope={scope} />);
  expect(await screen.findByText(answer.value)).toBeInTheDocument();
  const points = screen.getByLabelText('Puntaje (máximo 5)');
  const form = saveButton().closest('form')!;
  fireEvent.change(points, { target: { value: '6' } });
  fireEvent.submit(form);
  expect(grade).not.toHaveBeenCalled();
  fireEvent.change(points, { target: { value: '3' } });
  await user.type(screen.getByLabelText('Retroalimentación (opcional)'), 'Buen trabajo');
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  expect(grade).toHaveBeenCalledTimes(1);
  expect(grade).toHaveBeenCalledWith({ ...scope, attemptId: 'attempt', answerId: 'open', points: 3, feedback: 'Buen trabajo' });
  resolve(result);
  expect(await screen.findByText('No hay respuestas pendientes.')).toBeInTheDocument();
  expect(list).toHaveBeenCalledTimes(2);
});

it('keeps only the other answer draft, including edits made during the save', async () => {
  const other = { ...answer, attemptId: 'another-attempt', studentId: 'another-student', value: 'Otra respuesta' };
  list.mockResolvedValueOnce({ answers: [answer, other], nextCursor: 'old-page' })
    .mockResolvedValueOnce({ answers: [other, answer] })
    .mockResolvedValueOnce({ answers: [other] });
  let resolve!: (value: typeof result) => void;
  jest.spyOn(quizEvaluationService, 'gradeAnswer').mockReturnValue(new Promise(r => { resolve = r; }));
  const { rerender } = render(<QuizGradingPanel scope={scope} />);
  await screen.findByText(other.value);
  expect(screen.getByRole('form', { name: 'Explica — Estudiante: another-student' })).toBeInTheDocument();
  const form = (row: PendingQuizAnswer) => screen.getByText(row.value).closest('form')!;
  const points = (row: PendingQuizAnswer) => form(row).querySelector('input')!;
  const feedback = (row: PendingQuizAnswer) => form(row).querySelector('textarea')!;
  fireEvent.change(points(answer), { target: { value: '3' } });
  fireEvent.change(feedback(answer), { target: { value: 'Saved feedback' } });
  fireEvent.change(points(other), { target: { value: '2' } });
  fireEvent.change(feedback(other), { target: { value: 'Draft feedback' } });
  fireEvent.submit(form(answer));
  fireEvent.change(points(other), { target: { value: '4' } });
  fireEvent.change(feedback(other), { target: { value: 'Latest feedback' } });

  feedback(other).focus();
  await act(async () => resolve(result));
  expect(screen.getByRole('region', { name: 'Calificar quiz' })).toHaveFocus();
  expect(screen.getByRole('status')).toHaveTextContent('Calificación guardada.');
  expect(list).toHaveBeenNthCalledWith(2, scope, undefined);
  expect(screen.queryByRole('button', { name: 'Cargar más respuestas' })).not.toBeInTheDocument();
  expect(points(other)).toHaveValue(4);
  expect(feedback(other)).toHaveValue('Latest feedback');
  expect(points(answer)).toHaveValue(null);
  expect(feedback(answer)).toHaveValue('');

  rerender(<QuizGradingPanel scope={{ ...scope, assignmentId: 'otra' }} />);
  await screen.findByText(other.value);
  expect(points(other)).toHaveValue(null);
  expect(feedback(other)).toHaveValue('');
});

it('ignores an old assignment response that arrives after the new queue', async () => {
  let resolve!: (page: { answers: PendingQuizAnswer[] }) => void;
  list.mockReturnValueOnce(new Promise(r => { resolve = r; }))
    .mockResolvedValueOnce({ answers: [{ ...answer, value: 'Respuesta actual' }] });
  const { rerender } = render(<QuizGradingPanel scope={scope} />);
  rerender(<QuizGradingPanel scope={{ ...scope, assignmentId: 'otra' }} />);
  expect(await screen.findByText('Respuesta actual')).toBeInTheDocument();
  await act(async () => resolve({ answers: [answer] }));
  expect(screen.queryByText(answer.value)).not.toBeInTheDocument();
  expect(screen.getByText('Respuesta actual')).toBeInTheDocument();
});

it('requires a fresh read before retrying an uncertain save', async () => {
  list.mockResolvedValueOnce({ answers: [answer] }).mockResolvedValueOnce({ answers: [] });
  const grade = jest.spyOn(quizEvaluationService, 'gradeAnswer').mockRejectedValue(new Error());
  const user = userEvent.setup();
  render(<QuizGradingPanel scope={scope} />);
  await user.type(await screen.findByLabelText('Puntaje (máximo 5)'), '0');
  await user.click(saveButton());
  expect(await screen.findByRole('alert')).toHaveTextContent('Actualiza la lista');
  expect(saveButton()).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Actualizar respuestas' }));
  expect(await screen.findByText('No hay respuestas pendientes.')).toBeInTheDocument();
  expect(grade).toHaveBeenCalledTimes(1);
});

it('waits for an in-flight grade before refetching when returning to the assignment', async () => {
  list.mockResolvedValueOnce({ answers: [answer] })
    .mockResolvedValueOnce({ answers: [{ ...answer, value: 'Otra asignación' }] })
    .mockResolvedValueOnce({ answers: [] });
  let resolve!: (value: typeof result) => void;
  const grade = jest.spyOn(quizEvaluationService, 'gradeAnswer').mockReturnValue(new Promise(r => { resolve = r; }));
  const user = userEvent.setup();
  const { rerender } = render(<QuizGradingPanel scope={scope} />);
  await user.type(await screen.findByLabelText('Puntaje (máximo 5)'), '2');
  await user.click(saveButton());
  rerender(<QuizGradingPanel scope={{ ...scope, assignmentId: 'otra' }} />);
  expect(await screen.findByText('Otra asignación')).toBeInTheDocument();
  rerender(<QuizGradingPanel scope={scope} />);
  expect(screen.queryByRole('button', { name: 'Guardar calificación' })).not.toBeInTheDocument();
  expect(list).toHaveBeenCalledTimes(2);
  resolve(result);
  expect(await screen.findByText('No hay respuestas pendientes.')).toBeInTheDocument();
  expect(grade).toHaveBeenCalledTimes(1);
});
