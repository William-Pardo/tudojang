import React from 'react';
import type { AsignacionCentroEstudios } from '../../models/academico/asignacionService.types';
import type { PreguntaQuiz, PreguntaQuizNativaEstudiante } from '../../models/academico/quiz';
import { progresoRepository, type FirestoreProgressRepository, type ProgresoRepository } from '../../servicios/academico/progresoRepository';
import { isFirebaseConfigured } from '../../firebase/config';
import { quizEvaluationService, type QuizAttemptResult, type SubmitQuizAttemptInput } from '../../servicios/academico/quizEvaluationService';

import { QUIZ_PASS_THRESHOLD, porcentajeQuiz } from '../../models/academico/quiz';
const NO_QUESTIONS: PreguntaQuizNativaEstudiante[] = [];

// Re-exportado por compatibilidad -- la definición canónica vive en models/academico/quiz.ts
// (QuizEditorModal y quizService también la usan y no pueden depender de components/).
export type { PreguntaQuiz };

export interface ResultadoQuiz {
  puntaje: number;
  aprobado: boolean;
  respuestasCorrectas?: number;
  totalPreguntas: number;
  intentosUsados: number;
  estadoPostQuiz: 'aprobado' | 'requiere_refuerzo';
}

export const preguntasDemoQuiz: PreguntaQuiz[] = [
  {
    id: 'seguridad-1',
    enunciado: '¿Qué debe hacer un estudiante antes de iniciar una práctica técnica?',
    opciones: [
      'Entrar al área sin autorización',
      'Saludar, escuchar instrucciones y revisar el espacio',
      'Practicar técnicas sin supervisión',
    ],
    respuestaCorrecta: 'Saludar, escuchar instrucciones y revisar el espacio',
  },
];

export function evaluarQuiz(
  preguntas: Array<PreguntaQuiz | PreguntaQuizNativaEstudiante>,
  respuestas: Record<string, string>,
  umbral = QUIZ_PASS_THRESHOLD,
  intentosUsados = 1
): ResultadoQuiz & { respuestasCorrectas: number } {
  const respuestasCorrectas = preguntas.filter((pregunta) =>
    'respuestaCorrecta' in pregunta && respuestas[pregunta.id] === (pregunta as PreguntaQuiz).respuestaCorrecta
  ).length;
  const puntaje = preguntas.length === 0 ? 0 : Math.round((respuestasCorrectas / preguntas.length) * 100);
  const aprobado = puntaje >= umbral;

  return {
    puntaje,
    aprobado,
    respuestasCorrectas,
    totalPreguntas: preguntas.length,
    intentosUsados,
    estadoPostQuiz: aprobado ? 'aprobado' : 'requiere_refuerzo',
  };
}

interface QuizViewProps {
  asignacion: AsignacionCentroEstudios;
  preguntas?: Array<PreguntaQuiz | PreguntaQuizNativaEstudiante>;
  modoEstudiante?: boolean;
  modoSimulacion?: boolean;
  modoVistaPrevia?: boolean;
  maxIntentos?: number;
  onResultado?: (resultado: ResultadoQuiz) => void;
  repository?: ProgresoRepository | FirestoreProgressRepository;
  estudianteId?: string;
}

const QuizView: React.FC<QuizViewProps> = (props) => {
  const { tenantId, id, recursoId } = props.asignacion;
  const scope = JSON.stringify([tenantId, id, recursoId, props.estudianteId, props.modoEstudiante,
    props.modoVistaPrevia, props.modoSimulacion]);
  return <QuizSession key={scope} {...props} />;
};

const QuizSession: React.FC<QuizViewProps> = ({
  asignacion,
  modoEstudiante = false,
  modoVistaPrevia = false,
  modoSimulacion = false,
  preguntas = modoSimulacion && !modoEstudiante && !modoVistaPrevia ? preguntasDemoQuiz : NO_QUESTIONS,
  maxIntentos = 2,
  onResultado,
  repository = progresoRepository,
  estudianteId,
}) => {
  const { tenantId, id: assignmentId, recursoId: quizId } = asignacion;
  const totalPreguntas = preguntas.length;
  const servidor = modoEstudiante && !modoVistaPrevia;
  const simulacion = modoSimulacion && !modoEstudiante && !modoVistaPrevia && !estudianteId && !isFirebaseConfigured
    && preguntas.every((pregunta) => 'respuestaCorrecta' in pregunta);
  const alcanceValido = Boolean(tenantId?.trim() && assignmentId?.trim() && quizId?.trim() && estudianteId?.trim());
  const [carga, setCarga] = React.useState<'loading' | 'ready' | 'error'>(servidor ? 'loading' : 'ready');
  const [recarga, setRecarga] = React.useState(0);
  const [intento, setIntento] = React.useState<QuizAttemptResult | null>(null);
  const [enviando, setEnviando] = React.useState(false);
  const [errorEnvio, setErrorEnvio] = React.useState('');
  const solicitud = React.useRef<SubmitQuizAttemptInput | null>(null);
  const enCurso = React.useRef(false);
  const [guardado, setGuardado] = React.useState('');
  const revision = React.useRef(0);
  const [respuestas, setRespuestas] = React.useState<Record<string, string>>({});
  const [resultado, setResultado] = React.useState<ResultadoQuiz | null>(null);
  const [intentosUsados, setIntentosUsados] = React.useState(0);

  React.useEffect(() => {
    if (!servidor || !alcanceValido || !estudianteId || !quizId) return;
    let activo = true;
    setCarga('loading');
    quizEvaluationService.getAttemptState({ tenantId, assignmentId, quizId, studentId: estudianteId })
      .then(({ attemptsUsed, attempt, draft }) => {
        if (!activo) return;
        const restored = draft?.answers.filter(a => preguntas.some(q => q.id === a.questionId &&
          (('type' in q && q.type === 'open-ended') || q.opciones.includes(a.value)))) ?? [];
        if (draft || !recarga || attempt) setRespuestas(Object.fromEntries(restored.map(a => [a.questionId, a.value])));
        setGuardado(restored.length ? 'Borrador recuperado' : '');
        setIntentosUsados(attemptsUsed);
        setIntento(attempt);
        setCarga('ready');
      })
      .catch(() => { if (activo) setCarga('error'); });
    return () => { activo = false; revision.current++; };
  }, [servidor, alcanceValido, tenantId, assignmentId, quizId, estudianteId, recarga]);

  const pendiente = intento?.pendingGrading === true;
  const resultadoServidor = React.useMemo<ResultadoQuiz | null>(() => {
    if (!intento || pendiente) return null;
    const puntaje = porcentajeQuiz(intento.score, intento.maxScore);
    const aprobado = puntaje >= QUIZ_PASS_THRESHOLD;
    return { puntaje, aprobado, totalPreguntas, intentosUsados, estadoPostQuiz: aprobado ? 'aprobado' : 'requiere_refuerzo' };
  }, [intento, pendiente, totalPreguntas, intentosUsados]);

  React.useEffect(() => {
    if (resultadoServidor) onResultado?.(resultadoServidor);
  }, [resultadoServidor, onResultado]);

  React.useEffect(() => {
    if (!simulacion) return;
    let cancelado = false;

    async function cargarProgresoQuiz() {
      const progresoGuardado = await repository.leerQuiz(asignacion.tenantId, asignacion.id);
      if (cancelado || !progresoGuardado) return;

      const resultadoRestaurado: ResultadoQuiz = {
        puntaje: progresoGuardado.puntaje,
        aprobado: progresoGuardado.aprobado,
        respuestasCorrectas: 0,
        totalPreguntas: preguntas.length,
        intentosUsados: progresoGuardado.intentosUsados,
        estadoPostQuiz: progresoGuardado.estadoPostQuiz,
      };

      setIntentosUsados(progresoGuardado.intentosUsados);
      setResultado(resultadoRestaurado);
      onResultado?.(resultadoRestaurado);
    }

    cargarProgresoQuiz();

    return () => {
      cancelado = true;
    };
  }, [asignacion.id, asignacion.tenantId, onResultado, preguntas.length, repository, simulacion]);

  const puedeEnviar = totalPreguntas > 0 && preguntas.every(({ id }) => Boolean(respuestas[id]?.trim()));
  const intentosRestantes = Math.max(maxIntentos - intentosUsados, 0);
  const resultadoVisible = servidor ? resultadoServidor : resultado;
  const bloqueado = (!servidor && !simulacion && !modoVistaPrevia)
    || (servidor && (!alcanceValido || carga !== 'ready'))
    || enviando || pendiente || intentosRestantes <= 0 || resultadoVisible?.aprobado === true;

  const respondidas = preguntas.filter(q => respuestas[q.id]?.trim()).length;
  const avance = !respondidas && (intento || resultadoVisible) ? totalPreguntas : respondidas;
  const cambiarRespuesta = (id: string, value: string) => {
    const actual = { ...respuestas, [id]: value };
    setRespuestas(actual);
    if (!servidor || !estudianteId || !quizId || bloqueado) return;
    const version = ++revision.current;
    const answers = preguntas.filter(q => actual[q.id]?.trim())
      .map(q => ({ questionId: q.id, value: actual[q.id] }));
    setGuardado('Guardando…');
    quizEvaluationService.saveDraft({ tenantId, assignmentId, studentId: estudianteId, quizId,
      attemptsUsed: intentosUsados, answers }).then(() => {
      if (version === revision.current) setGuardado('Borrador guardado');
    }).catch(() => {
      if (version === revision.current) setGuardado('No se pudo guardar. Revisa tu conexión antes de salir.');
    });
  };

  const enviar = async () => {
    if (!puedeEnviar || bloqueado || modoVistaPrevia || enCurso.current) return;
    const siguienteIntento = intentosUsados + 1;
    if (servidor && quizId && estudianteId) {
      enCurso.current = true;
      setEnviando(true);
      setErrorEnvio('');
      try {
        const nuevoIntento = await quizEvaluationService.submitAttempt(solicitud.current ??= {
          tenantId, quizId, assignmentId, studentId: estudianteId,
          idempotencyKey: crypto.randomUUID(),
          answers: preguntas.map(({ id }) => ({ questionId: id, value: respuestas[id] })),
        });
        solicitud.current = null;
        revision.current++;
        setGuardado('');
        setIntento(nuevoIntento);
        setIntentosUsados(siguienteIntento);
        setRespuestas({});
      } catch (error) {
        const codigo = (error as { code?: string } | null)?.code;
        if (codigo === 'functions/resource-exhausted' || codigo === 'resource-exhausted') {
          solicitud.current = null;
          setCarga('loading');
          setRecarga((n) => n + 1);
          return;
        }
        const invalido = codigo === 'functions/invalid-argument';
        if (invalido) solicitud.current = null;
        setErrorEnvio(invalido ? 'Revisa tus respuestas e intenta de nuevo.' : 'No se pudieron enviar las respuestas. Intenta de nuevo.');
      } finally {
        enCurso.current = false;
        setEnviando(false);
      }
      return;
    }
    if (!simulacion) return;

    const nuevoResultado = evaluarQuiz(preguntas, respuestas, QUIZ_PASS_THRESHOLD, siguienteIntento);

    setIntentosUsados(siguienteIntento);
    setResultado(nuevoResultado);
    await repository.guardarQuiz({
      tenantId: asignacion.tenantId,
      asignacionId: asignacion.id,
      puntaje: nuevoResultado.puntaje,
      aprobado: nuevoResultado.aprobado,
      intentosUsados: nuevoResultado.intentosUsados,
      estadoPostQuiz: nuevoResultado.estadoPostQuiz,
      actualizadoEn: new Date().toISOString(),
    });

    onResultado?.(nuevoResultado);

    if (!nuevoResultado.aprobado && siguienteIntento < maxIntentos) {
      setRespuestas({});
    }
  };

  return (
    <section className="rounded-[1.5rem] bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/10 p-6">
      <div className="mb-5">
        <p className="text-[10px] font-black uppercase tracking-[0.3em] text-tkd-red">Quiz interactivo</p>
        <h3 className="mt-2 text-xl font-black uppercase text-tkd-dark dark:text-white">{asignacion.titulo}</h3>
        <p className="mt-2 text-sm text-gray-500 dark:text-gray-300">
          Responde las preguntas para validar comprensión del material asignado.
        </p>
        {!modoVistaPrevia && carga === 'ready' && <p className="mt-3 text-xs text-gray-500">Intentos disponibles: {intentosRestantes}</p>}
        {servidor && carga === 'ready' && totalPreguntas > 0 && (
          <div className="mt-3 text-sm">
            <p>Avance {avance}/{totalPreguntas} · {porcentajeQuiz(avance, totalPreguntas)}%</p>
            <progress aria-label="Avance del quiz" className="w-full accent-blue-700" max={totalPreguntas} value={avance} />
            {guardado && <p aria-live="polite">{guardado}</p>}
            {!intento && <p>Sin calificar hasta enviar</p>}
            {intento && respondidas > 0 && <p>Nuevo intento en curso. La nota corresponde al envío anterior.</p>}
          </div>
        )}
        {servidor && !alcanceValido && <p role="alert">No se pudo identificar la asignación del quiz.</p>}
        {servidor && alcanceValido && carga === 'loading' && <p role="status">Consultando el estado del quiz…</p>}
        {carga === 'error' && (
          <div>
            <p role="alert">No se pudo consultar el estado del quiz.</p>
            <button type="button" onClick={() => setRecarga((n) => n + 1)}>Reintentar</button>
          </div>
        )}
      </div>

      <div className="space-y-5">
        {preguntas.map((pregunta, indice) => (
          <fieldset
            key={pregunta.id}
            disabled={bloqueado || solicitud.current !== null}
            className="rounded-2xl bg-white dark:bg-gray-900 p-5 border border-gray-100 dark:border-white/10 disabled:opacity-70"
          >
            <legend className="text-sm font-black text-tkd-dark dark:text-white">
              {indice + 1}. {pregunta.enunciado}
            </legend>
            <div className="mt-4 space-y-3">
              {'type' in pregunta && pregunta.type === 'open-ended' ? (
                <textarea
                  aria-label={pregunta.enunciado}
                  value={respuestas[pregunta.id] ?? ''}
                  maxLength={2000}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    cambiarRespuesta(pregunta.id, value);
                  }}
                  className="w-full rounded-xl border border-gray-200 p-3 dark:bg-gray-900"
                />
              ) : pregunta.opciones.map((opcion) => (
                <label key={opcion} className="flex items-start gap-3 rounded-xl border border-gray-100 dark:border-white/10 p-3 cursor-pointer hover:border-tkd-blue transition-all">
                  <input
                    type="radio"
                    name={pregunta.id}
                    value={opcion}
                    checked={respuestas[pregunta.id] === opcion}
                    onChange={() => cambiarRespuesta(pregunta.id, opcion)}
                    className="mt-1"
                  />
                  <span className="text-sm text-gray-600 dark:text-gray-300">{opcion}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>

      <button
        type="button"
        onClick={enviar}
        disabled={!puedeEnviar || bloqueado || modoVistaPrevia}
        className="mt-6 w-full rounded-2xl bg-tkd-blue text-white py-4 text-[11px] font-black uppercase tracking-[0.22em] hover:bg-tkd-dark transition-all disabled:bg-gray-300 disabled:cursor-not-allowed"
      >
        Enviar respuestas
      </button>

      {errorEnvio && <p role="alert" className="mt-3 text-sm text-red-700">{errorEnvio}</p>}
      {pendiente && <p role="status" className="mt-3 text-sm">Pendiente de calificación</p>}

      {resultadoVisible && (
        <div className={`mt-5 rounded-2xl p-5 border ${resultadoVisible.aprobado ? 'bg-green-50 border-green-100 text-green-700' : 'bg-yellow-50 border-yellow-100 text-yellow-800'}`}>
          <p className="text-sm font-black uppercase tracking-widest">
            {resultadoVisible.aprobado ? 'Quiz aprobado' : 'Requiere refuerzo'}
          </p>
          <p className="mt-1 text-sm">
            Puntaje: {resultadoVisible.puntaje}%
            {resultadoVisible.respuestasCorrectas !== undefined && ` · ${resultadoVisible.respuestasCorrectas}/${resultadoVisible.totalPreguntas} correctas`}
            {' · '}Intento {resultadoVisible.intentosUsados}/{maxIntentos}
          </p>
        </div>
      )}
    </section>
  );
};

export default QuizView;
