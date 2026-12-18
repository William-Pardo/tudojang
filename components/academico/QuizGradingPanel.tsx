import React from 'react';
import { quizEvaluationService, type PendingQuizAnswer, type QuizGradingScope } from '../../servicios/academico/quizEvaluationService';
import { listPendingQuizAnswerPage } from '../../servicios/academico/quizGradingService';

const writes = new Map<string, ReturnType<typeof quizEvaluationService.gradeAnswer>>();
const answerKey = ({ attemptId, answerId }: PendingQuizAnswer) => JSON.stringify([attemptId, answerId]);
const feedbackLimit = 2000;
type Draft = { points: string; feedback: string };
const emptyDraft: Draft = { points: '', feedback: '' };

export default function QuizGradingPanel({ scope }: { scope: QuizGradingScope }) {
  const scopeKey = JSON.stringify([scope.tenantId, scope.quizId, scope.assignmentId]);
  return <Queue key={scopeKey} scope={scope} scopeKey={scopeKey} />;
}

function Queue({ scope: { tenantId, quizId, assignmentId }, scopeKey }: { scope: QuizGradingScope; scopeKey: string }) {
  const [answers, setAnswers] = React.useState<PendingQuizAnswer[]>([]);
  const [drafts, setDrafts] = React.useState<Partial<Record<string, Draft>>>({});
  const [nextCursor, setNextCursor] = React.useState<string>();
  const [request, setRequest] = React.useState<{ cursor?: string } | null>({});
  const [error, setError] = React.useState('');
  const sectionRef = React.useRef<HTMLElement>(null);
  const [saved, setSaved] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [needsRefresh, setNeedsRefresh] = React.useState(false);

  React.useEffect(() => {
    if (!request) return;
    const { cursor } = request;
    let active = true;
    async function load() {
      try {
        // A reopened panel must not read the old queue while its grade is still in flight.
        const pendingWrite = writes.get(scopeKey);
        if (pendingWrite) await pendingWrite.catch(() => undefined);
        if (!active) return;
        const page = await listPendingQuizAnswerPage({ tenantId, quizId, assignmentId }, cursor);
        if (!active) return;
        setAnswers(previous => Array.from(new Map([...previous, ...page.answers].map(answer => [answerKey(answer), answer])).values()));
        setNextCursor(page.nextCursor);
      } catch {
        if (active) setError('No se pudieron cargar las respuestas pendientes.');
      } finally {
        if (active) setRequest(null);
      }
    }
    void load();
    return () => { active = false; };
  }, [request, tenantId, quizId, assignmentId, scopeKey]);

  const refresh = () => {
    setError('');
    setNeedsRefresh(false);
    setAnswers([]);
    setNextCursor(undefined);
    setRequest({});
  };

  const updateDraft = (key: string, field: keyof Draft, value: string) => {
    setDrafts(previous => ({
      ...previous,
      [key]: { ...(previous[key] ?? emptyDraft), [field]: value },
    }));
  };

  const save = async (event: React.FormEvent<HTMLFormElement>, answer: PendingQuizAnswer) => {
    event.preventDefault();
    if (request || needsRefresh || writes.has(scopeKey)) return;
    const data = new FormData(event.currentTarget);
    const raw = data.get('points');
    if (typeof raw !== 'string' || !raw.trim()) return;
    const points = Number(raw);
    if (!Number.isFinite(points) || points < 0 || points > answer.maxPoints) return;
    const feedback = String(data.get('feedback') ?? '').trim().slice(0, feedbackLimit);
    setSaved(false);
    setSaving(true);
    setError('');
    try {
      const write = quizEvaluationService.gradeAnswer({
        tenantId, quizId, assignmentId, attemptId: answer.attemptId, answerId: answer.answerId, points,
        ...(feedback && { feedback }),
      });
      writes.set(scopeKey, write);
      await write;
      setDrafts(previous => {
        const remaining = { ...previous };
        delete remaining[answerKey(answer)];
        return remaining;
      });
      const section = sectionRef.current;
      if (section && section.contains(document.activeElement?.closest('form') ?? null)) section.focus();
      setSaved(true);
      refresh();
    } catch {
      setError('No se pudo guardar la calificación. Actualiza la lista antes de volver a intentarlo.');
      setNeedsRefresh(true);
    } finally {
      writes.delete(scopeKey);
      setSaving(false);
    }
  };

  const busy = saving || request !== null;
  return (
    <section ref={sectionRef} tabIndex={-1} aria-label="Calificar quiz" className="space-y-3 border-t p-3">
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={() => {
        setSaved(false);
        refresh();
      }}>Actualizar respuestas</button>
      <p role="status" className={saved || request ? undefined : 'sr-only'}>
        {saved ? 'Calificación guardada.' : request ? 'Cargando respuestas…' : ''}
      </p>
      {!request && !error && !nextCursor && answers.length === 0 && <p>No hay respuestas pendientes.</p>}
      {answers.map(answer => {
        const key = answerKey(answer);
        const draft = drafts[key] ?? emptyDraft;
        return <form key={key} aria-label={`${answer.prompt} — Estudiante: ${answer.studentId}`} onSubmit={(event) => void save(event, answer)}
          className="space-y-2 rounded-xl border p-3">
          <p className="font-bold">{answer.prompt}</p>
          <p className="text-sm">Estudiante: {answer.studentId}</p>
          <p className="whitespace-pre-wrap break-words">{answer.value}</p>
          <label>
            Puntaje (máximo {answer.maxPoints})
            <input required name="points" type="number" min={0} max={answer.maxPoints} step="any" value={draft.points}
              onChange={event => updateDraft(key, 'points', event.currentTarget.value)} className="mx-2 w-20 rounded border p-1" />
          </label>
          <label className="block">
            Retroalimentación (opcional)
            <textarea name="feedback" maxLength={feedbackLimit} value={draft.feedback}
              onChange={event => updateDraft(key, 'feedback', event.currentTarget.value)} className="block w-full rounded border p-1" />
          </label>
          <button type="submit" disabled={busy || needsRefresh} className="rounded-lg bg-tkd-blue p-2 text-white">Guardar calificación</button>
        </form>;
      })}
      {nextCursor && <button type="button" disabled={busy || needsRefresh} onClick={() => {
        setSaved(false);
        setError('');
        setRequest({ cursor: nextCursor });
      }}>Cargar más respuestas</button>}
    </section>
  );
}
