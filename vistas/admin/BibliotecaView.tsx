import React from 'react';
import type { FichaAcademica, RecursoAcademico, RecursoBiblioteca, RecursoQuizNativo } from '../../models/academico/recurso';
import type { TipoRecurso } from '../../models/academico';
import type { AsignacionCentroEstudios } from '../../models/academico/asignacionService.types';
import { bibliotecaService as defaultBibliotecaService } from '../../servicios/academico/bibliotecaService';
import { driveService as defaultDriveService, type DriveFile } from '../../services/storage/driveService';
import { useNotificacion } from '../../context/NotificacionContext';
import { parsearYoutubeVideoId } from '../../utils/academico/youtubeUrl';
import { nativeQuizAuthoringEnabled, type PreguntaQuizNativa } from '../../models/academico/quiz';
import QuizEditorModal from '../../components/academico/QuizEditorModal';
import MaterialPreviewModal from '../../components/academico/MaterialPreviewModal';
import ReporteVisualizacionVideo from '../../components/academico/ReporteVisualizacionVideo';
import {
  IconoAprobar,
  IconoContrato,
  IconoEditar,
  IconoEliminar,
  IconoFirma,
  IconoImagen,
  IconoQuiz,
  IconoOjoAbierto,
  IconoAnalisis,
  IconoVideoMas,
} from '../../components/Iconos';
import ModalClasificarVideo, { type DatosVideoDirecto } from '../../components/academico/ModalClasificarVideo';
import { mapearErrorAcademico } from '../../utils/academico/erroresAcademicos';

// Vista previa administrativa (pedido explícito del usuario, 2026-07-16): permite a
// Admin/Editor/Asistente/Maestro reproducir/ver el contenido real de un recurso desde la
// Biblioteca, para confirmar que el archivo correcto antes/después de asignarlo -- SIN
// depender de que exista una asignación publicada. Se arma en memoria, nunca se persiste;
// el visor la trata como cualquier asignación gracias a `modoVistaPrevia` en
// MaterialPreviewModal, que resuelve la URL de Drive contra el RECURSO en vez de una
// asignación real (ver getTemporaryFileUrlRecurso).
function construirAsignacionPreview(recurso: RecursoAcademico): AsignacionCentroEstudios {
  const ahora = new Date().toISOString();
  return {
    id: `preview-${recurso.id}`,
    tenantId: recurso.tenantId,
    recursoId: recurso.id,
    externalFileId: recurso.externalFileId,
    youtubeVideoId: recurso.youtubeVideoId ?? null,
    mimeType: recurso.mimeType,
    tipoRecurso: (recurso.ficha?.tipo as any) ?? (recurso.youtubeVideoId ? 'video' : undefined),
    titulo: recurso.tituloVisible || recurso.nombre,
    destinatario: { tipo: 'grupo', grupo: 'Todos' },
    uso: recurso.ficha?.tipo === 'quiz' ? 'evaluacion' : 'estudio',
    momento: 'preparacion',
    obligatoria: false,
    fechaApertura: ahora,
    estado: 'publicada',
    creadoPorUid: 'preview',
    creadoEn: ahora,
    actualizadoEn: ahora,
    estadoProgreso: 'disponible',
    porcentajeProgreso: 0,
    urgencia: 'sin_fecha',
  };
}

function VistaPreviaQuizNativo({ recurso, leer, onCerrar }: {
  recurso: RecursoQuizNativo;
  leer: typeof defaultBibliotecaService.obtenerPreguntasPreviewQuizNativo;
  onCerrar: () => void;
}) {
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const previousFocus = React.useRef<HTMLElement | null>(null);
  const [preguntas, setPreguntas] = React.useState<PreguntaQuizNativa[] | null>(null);
  const [error, setError] = React.useState(false);
  React.useEffect(() => {
    let activo = true;
    leer(recurso.tenantId, recurso.id)
      .then((resultado) => { if (activo) setPreguntas(resultado); })
      .catch(() => { if (activo) setError(true); });
    return () => { activo = false; };
  }, [leer, recurso.id, recurso.tenantId]);

  React.useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const focusable = () => dialog?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
    focusable()?.[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onCerrar(); return; }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items?.length) { event.preventDefault(); dialog?.focus(); return; }
      const first = items[0]; const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); previousFocus.current?.focus(); };
  }, [onCerrar]);


  return (
    <div ref={dialogRef} role="dialog" tabIndex={-1} aria-modal="true" aria-label={recurso.tituloVisible}
      className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-black/40 p-8">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-6 dark:bg-gray-900">
        <h3>{recurso.tituloVisible}</h3>
        {error ? <p role="alert">No se pudo cargar el quiz.</p>
          : preguntas === null ? <p role="status">Cargando preguntas…</p>
          : preguntas.length === 0 ? <p>No hay preguntas publicadas.</p>
          : <ol className="list-decimal space-y-3 p-5">{preguntas.map((pregunta) => (
            <li key={pregunta.id}>
              <p>{pregunta.enunciado}</p>
              {pregunta.type === 'open-ended' ? <p>Respuesta abierta</p>
                : <ul className="list-disc pl-5">{pregunta.opciones.map((opcion) => <li key={opcion}>{opcion}</li>)}</ul>}
            </li>
          ))}</ol>}
        <button type="button" onClick={onCerrar}>Cerrar</button>
      </div>
    </div>
  );
}

const TIPOS_RECURSO: TipoRecurso[] = ['pdf', 'video', 'imagen', 'presentacion', 'enlace', 'quiz', 'actividad_practica'];


const TAGS_ACADEMICOS_ESTANDAR = [
  {
    grupo: 'Etapa',
    tags: ['infantil', 'precadetes', 'cadetes', 'adultos', 'todos'],
  },
  {
    grupo: 'Nivel',
    tags: ['iniciacion', 'fundamentos', 'intermedio', 'avanzado', 'competencia', 'alto rendimiento'],
  },
  {
    grupo: 'Tecnica',
    tags: ['patada frontal', 'patada lateral', 'patada circular', 'bloqueos', 'defensa', 'combate', 'poomsae', 'kyorugi', 'rompimiento'],
  },
  {
    grupo: 'Capacidad',
    tags: ['coordinacion', 'equilibrio', 'flexibilidad', 'fuerza', 'velocidad', 'resistencia', 'control postural'],
  },
  {
    grupo: 'Uso',
    tags: ['estudio', 'practica', 'repaso', 'refuerzo', 'evaluacion', 'quiz', 'tarea', 'planeacion', 'demostracion'],
  },
  {
    grupo: 'Formato',
    tags: ['pdf', 'imagen', 'video', 'documento', 'presentacion', 'hoja de calculo'],
  },
  {
    grupo: 'Momento',
    tags: ['antes de clase', 'durante clase', 'despues de clase'],
  },
  {
    grupo: 'Operacion',
    tags: ['asistencia', 'trazabilidad', 'programa', 'ciclo', 'sede', 'instructor'],
  },
] as const;

const alternarTagEnTexto = (textoActual: string, tag: string): string => {
  const tagsActuales = textoActual
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .filter((t, index, todos) => todos.findIndex((actual) => actual.toLowerCase() === t.toLowerCase()) === index);
  const yaExiste = tagsActuales.some((actual) => actual.toLowerCase() === tag.toLowerCase());
  const nuevosTags = yaExiste
    ? tagsActuales.filter((actual) => actual.toLowerCase() !== tag.toLowerCase())
    : [...tagsActuales, tag];
  return nuevosTags.join(', ');
};

interface ArchivoExploradorDrive {
  id: string;
  nombre: string;
  mimeType: string;
  ruta: string;
}

type EstadoFuenteDriveUI = 'verificada' | 'no_verificada' | 'fuera_carpeta_activa';

const MIME_CARPETA_DRIVE = 'application/vnd.google-apps.folder';

interface BibliotecaViewProps {
  driveService?: Pick<
    typeof defaultDriveService,
    'iniciarConexionOAuth'
    | 'procesarCallbackOAuth'
    | 'listarCarpetaDrive'
    | 'desconectarDrive'
    | 'obtenerConexionDrive'
    | 'guardarCarpetaActiva'
  >;
  bibliotecaService?: Pick<
    typeof defaultBibliotecaService,
    | 'importFromDrive'
    | 'findRecursoIndexado'
    | 'updateFicha'
    | 'approveRecurso'
    | 'archiveRecurso'
    | 'listarRecursosAprobados'
    | 'obtenerPreguntasPreviewQuizNativo'
    | 'crearRecursoVideoDirecto'
    | 'eliminarRecurso'
  >;
  navegarOAuth?: (url: string) => void;
  tenantId?: string;
  usuarioId?: string;
  onRecursoAprobado?: () => void;
  onFlujoEstadoChange?: (estado: {
    driveConectado: boolean;
    carpetaSeleccionada: boolean;
    archivosDetectados: number;
    recursosAprobados: number;
  }) => void;
  embedded?: boolean;
}

const mapearArchivoDrive = (archivo: DriveFile): ArchivoExploradorDrive => ({
  id: archivo.id,
  nombre: archivo.name,
  mimeType: archivo.mimeType,
  ruta: 'Google Drive',
});

const esCarpetaDrive = (archivo: ArchivoExploradorDrive): boolean => archivo.mimeType === MIME_CARPETA_DRIVE;

const describirTipoArchivo = (mimeType: string): string => {
  if (mimeType === MIME_CARPETA_DRIVE) return 'Carpeta';
  if (mimeType.includes('pdf')) return 'PDF';
  if (mimeType.startsWith('video/')) return 'Video';
  if (mimeType.startsWith('image/')) return 'Imagen';
  if (mimeType.startsWith('text/') || mimeType.includes('document')) return 'Documento / texto';
  return 'Archivo';
};

const inferirTipoRecursoDesdeMime = (mimeType: string): TipoRecurso => {
  if (mimeType.startsWith('video/')) return 'video';
  return 'pdf';
};

const IconoRecursoBiblioteca: React.FC<{ mimeType: string; className?: string }> = ({ mimeType, className = 'h-5 w-5' }) => {
  if (mimeType.startsWith('image/')) return <IconoImagen className={className} />;
  if (mimeType.startsWith('video/') || mimeType.includes('presentation')) return <IconoFirma className={className} />;
  return <IconoContrato className={className} />;
};

const claseIconoDocumentoCentroEstudios = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-tkd-red';
const claseBotonIconoDocumentoCentroEstudios = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-tkd-red transition hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-100';
const claseBotonIconoDocumentoExito = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600 transition hover:bg-green-100 focus:outline-none focus:ring-2 focus:ring-green-100';

const normalizarNombreBiblioteca = (nombre: string): string => (
  nombre
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
);

const parsearTagsBiblioteca = (entrada: string): string[] => (
  entrada
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
    .filter((tag, index, todos) => todos.findIndex((actual) => actual.toLowerCase() === tag.toLowerCase()) === index)
);

const describirEstadoFuenteDrive = (estado: EstadoFuenteDriveUI): { label: string; detalle: string; className: string } => {
  if (estado === 'verificada') {
    return {
      label: 'Fuente verificada',
      detalle: 'El archivo esta visible en la carpeta Drive activa.',
      className: 'border-green-100 bg-green-50 text-green-700',
    };
  }

  if (estado === 'fuera_carpeta_activa') {
    return {
      label: 'Indexado fuera de carpeta activa',
      detalle: 'El recurso se conserva en biblioteca, pero no esta visible en la carpeta actual.',
      className: 'border-amber-100 bg-amber-50 text-amber-700',
    };
  }

  return {
    label: 'Fuente no verificada',
    detalle: 'Drive esta desconectado. Biblioteca, tags y asignaciones se conservan.',
    className: 'border-gray-200 bg-gray-50 text-gray-600',
  };
};

const obtenerMensajeErrorDrive = (err: unknown): string => {
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const message = err instanceof Error ? err.message : '';
  const normalizado = `${code} ${message}`.toLowerCase();

  if (normalizado.includes('unauthenticated') || normalizado.includes('invalid_grant') || normalizado.includes('revoked')) {
    return 'Conexion de Drive expirada. Vuelve a conectar Google Drive para restablecer el acceso.';
  }

  if (normalizado.includes('permission-denied') || normalizado.includes('forbidden') || normalizado.includes('403')) {
    if (normalizado.includes('insufficientauthenticationscopes')) {
      return 'La conexión de Drive no tiene el alcance de lectura requerido. Desconecta y vuelve a conectar Google Drive para autorizar el permiso actualizado.';
    }

    if (normalizado.includes('insufficientfilepermissions') || normalizado.includes('sufficient permissions')) {
      return 'La cuenta Drive conectada no tiene permiso para leer esa carpeta. Selecciona una carpeta propia de esa cuenta o compártela explícitamente con la cuenta conectada.';
    }

    return 'Permisos insuficientes en Drive para listar esta carpeta. Si acabas de cambiar permisos, desconecta y vuelve a conectar Google Drive para autorizar el nuevo alcance de lectura.';
  }

  if (normalizado.includes('not-found') || normalizado.includes('404')) {
    return 'Carpeta inaccesible. Verifica que la cuenta conectada tenga acceso o selecciona otra carpeta visible desde Drive.';
  }

  return message || 'No se pudo listar la carpeta de Google Drive.';
};

const BibliotecaView: React.FC<BibliotecaViewProps> = ({
  driveService = defaultDriveService,
  bibliotecaService = defaultBibliotecaService,
  navegarOAuth = (url: string) => window.location.assign(url),
  tenantId = 'tenant-demo',
  usuarioId = 'admin-demo',
  onRecursoAprobado,
  onFlujoEstadoChange,
  embedded = false,
}) => {
  const { mostrarNotificacion } = useNotificacion();
  const [recursos, setRecursos] = React.useState<RecursoBiblioteca[]>([]);
  const [creandoQuiz, setCreandoQuiz] = React.useState(false);
  const creacionQuizNativaHabilitada = nativeQuizAuthoringEnabled({
    VITE_NATIVE_QUIZ_AUTHORING: process.env.VITE_NATIVE_QUIZ_AUTHORING,
  });

  const [recursoSeleccionadoId, setRecursoSeleccionadoId] = React.useState('');
  const [disciplina, setDisciplina] = React.useState('Taekwondo');
  const [tipo, setTipo] = React.useState<TipoRecurso>('pdf');
  const [error, setError] = React.useState('');
  const [conectandoDrive, setConectandoDrive] = React.useState(false);
  const [estadoDrive, setEstadoDrive] = React.useState<'desconectado' | 'conectando' | 'conectado' | 'error'>('desconectado');
  const [connectionId, setConnectionId] = React.useState('');
  const [folderId, setFolderId] = React.useState('');
  const [folderName, setFolderName] = React.useState('');
  const [rutaCarpetasDrive, setRutaCarpetasDrive] = React.useState<Array<{ id: string; nombre: string }>>([]);
  const [googleAccountEmail, setGoogleAccountEmail] = React.useState('');
  const [archivosDrive, setArchivosDrive] = React.useState<ArchivoExploradorDrive[]>([]);
  const [validandoCarpeta, setValidandoCarpeta] = React.useState(false);
  const [desconectandoDrive, setDesconectandoDrive] = React.useState(false);
  const [selectorCarpetasAbierto, setSelectorCarpetasAbierto] = React.useState(false);
  const [selectorFolderId, setSelectorFolderId] = React.useState('root');
  const [selectorFolderName, setSelectorFolderName] = React.useState('Mi unidad');
  const [selectorCarpetas, setSelectorCarpetas] = React.useState<ArchivoExploradorDrive[]>([]);
  const [selectorCargando, setSelectorCargando] = React.useState(false);
  const [tagsTexto, setTagsTexto] = React.useState('');
  const [tituloVisible, setTituloVisible] = React.useState('');
  // Paso 3 (reemplazo Drive -> YouTube SOLO para video, decisión de producto 2026-07): URL
  // que pega el staff y su ID de 11 caracteres ya parseado -- ver utils/academico/youtubeUrl.ts.
  const [youtubeUrlTexto, setYoutubeUrlTexto] = React.useState('');
  const [errorYoutubeUrl, setErrorYoutubeUrl] = React.useState('');
  const [modalClasificacionAbierto, setModalClasificacionAbierto] = React.useState(false);
  const [recursoQuizEnEdicion, setRecursoQuizEnEdicion] = React.useState<RecursoAcademico | null>(null);
  const [recursoEnVistaPrevia, setRecursoEnVistaPrevia] = React.useState<RecursoBiblioteca | null>(null);
  // Paso 7: reporte de visualización de video para staff -- solo aplica a recursos de
  // video con youtubeVideoId (los que usan el proxy de Drive no tienen tracking real).
  const [recursoReporteVisualizacion, setRecursoReporteVisualizacion] = React.useState<RecursoAcademico | null>(null);
  const [modalVideoDirectoAbierto, setModalVideoDirectoAbierto] = React.useState(false);
  const carpetaListadaRef = React.useRef('');
  const selectorAutoAbiertoRef = React.useRef('');

  const recursosDrive = recursos.filter((recurso) => recurso.origen !== 'nativo');
  const recursoSeleccionado = recursosDrive.find((recurso) => recurso.id === recursoSeleccionadoId) ?? recursosDrive[0];
  const driveConectado = estadoDrive === 'conectado';
  const carpetaSeleccionada = Boolean(folderId);
  const archivosVisibles = driveConectado ? archivosDrive : [];
  const carpetaPendiente = driveConectado && !folderId;
  const recursosIndexadosCount = recursos.length;
  const recursosAprobadosLista = React.useMemo(
    () => recursos.filter((recurso) => recurso.estado === 'aprobado'),
    [recursos],
  );
  const recursosAprobadosCount = recursosAprobadosLista.length;
  const archivosDriveIds = React.useMemo(() => new Set(archivosDrive.map((archivo) => archivo.id)), [archivosDrive]);
  const recursosDirectos = React.useMemo(
    () => recursos.filter((r) => r.estado === 'aprobado' && (r.origen === 'nativo' ? creacionQuizNativaHabilitada : r.externalFileId?.startsWith('video-'))),
    [recursos, creacionQuizNativaHabilitada]
  );
  const redirectUri = React.useMemo(
    () => `${window.location.origin}${window.location.pathname}`,
    [],
  );

  React.useEffect(() => {
    onFlujoEstadoChange?.({
      driveConectado,
      carpetaSeleccionada,
      archivosDetectados: archivosDrive.length,
      recursosAprobados: recursosAprobadosCount,
    });
  }, [archivosDrive.length, carpetaSeleccionada, driveConectado, onFlujoEstadoChange, recursosAprobadosCount]);

  const fusionarRecursosLocales = React.useCallback((nuevosRecursos: RecursoBiblioteca[]) => {
    if (nuevosRecursos.length === 0) return;
    setRecursos((actuales) => {
      const fusionados = [...actuales];
      nuevosRecursos.forEach((nuevo) => {
        const indiceExistente = fusionados.findIndex((actual) => (
          actual.id === nuevo.id
          || (actual.origen !== 'nativo' && nuevo.origen !== 'nativo' && (
            (nuevo.externalFileId && actual.externalFileId === nuevo.externalFileId)
            || normalizarNombreBiblioteca(actual.nombre) === normalizarNombreBiblioteca(nuevo.nombre)
          ))
        ));
        if (indiceExistente >= 0) {
          const anterior = fusionados[indiceExistente];
          fusionados[indiceExistente] = anterior.origen !== 'nativo' && nuevo.origen !== 'nativo'
            ? { ...anterior, ...nuevo } : nuevo;
        } else {
          fusionados.push(nuevo);
        }
      });
      return fusionados;
    });
  }, []);

  React.useEffect(() => {
    let activo = true;
    if (!bibliotecaService?.listarRecursosAprobados) return undefined;

    const aprobados = creacionQuizNativaHabilitada
      ? bibliotecaService.listarRecursosAprobados(tenantId, true)
      : bibliotecaService.listarRecursosAprobados(tenantId);
    aprobados
      .then((recursosAprobadosTenant) => {
        if (!activo) return;
        fusionarRecursosLocales(recursosAprobadosTenant.filter((recurso) => creacionQuizNativaHabilitada || recurso.origen !== 'nativo'));
      })
      .catch(() => {
        // La biblioteca aprobada se sincroniza de forma progresiva; no bloquea Drive.
      });

    return () => {
      activo = false;
    };
  }, [bibliotecaService, creacionQuizNativaHabilitada, fusionarRecursosLocales, tenantId]);

  React.useEffect(() => {
    if (!recursoSeleccionado) {
      setTagsTexto('');
      setTituloVisible('');
      setYoutubeUrlTexto('');
      setErrorYoutubeUrl('');
      return;
    }

    setDisciplina(recursoSeleccionado.ficha?.disciplina ?? 'Taekwondo');
    setTipo(recursoSeleccionado.ficha?.tipo ?? inferirTipoRecursoDesdeMime(recursoSeleccionado.mimeType));
    setTagsTexto(recursoSeleccionado.ficha?.tags?.join(', ') ?? '');
    setTituloVisible(recursoSeleccionado.tituloVisible ?? '');
    setYoutubeUrlTexto(recursoSeleccionado.youtubeVideoId ?? '');
    setErrorYoutubeUrl('');
  }, [recursoSeleccionado?.id]);

  React.useEffect(() => {
    const storedConnectionId = window.localStorage.getItem(`tudojang:driveConnection:${tenantId}`);
    const storedError = window.localStorage.getItem(`tudojang:driveConnectionError:${tenantId}`);
    const storedFolderId = window.localStorage.getItem(`tudojang:driveFolder:${tenantId}`);
    const storedFolderName = window.localStorage.getItem(`tudojang:driveFolderName:${tenantId}`);

    if (storedConnectionId) {
      setConnectionId(storedConnectionId);
      setEstadoDrive('conectado');
      if (storedFolderId) {
        setFolderId(storedFolderId);
        setRutaCarpetasDrive([{ id: storedFolderId, nombre: storedFolderName || 'Carpeta activa' }]);
      }
      if (storedFolderName) {
        setFolderName(storedFolderName);
      }
      setError('');
      return;
    }

    setFolderId('');
    setFolderName('');
    setRutaCarpetasDrive([]);
    setArchivosDrive([]);
    if (storedError) {
      setEstadoDrive('error');
      setError(storedError);
      window.localStorage.removeItem(`tudojang:driveConnectionError:${tenantId}`);
    }
  }, [tenantId]);

  React.useEffect(() => {
    let activo = true;

    if (!driveService.obtenerConexionDrive) return undefined;

    driveService.obtenerConexionDrive(tenantId)
      .then((conexion) => {
        if (!activo) return;

        if (!conexion.connected || !conexion.connectionId) {
          return;
        }

        setConnectionId(conexion.connectionId);
        setEstadoDrive('conectado');
        window.localStorage.setItem(`tudojang:driveConnection:${tenantId}`, conexion.connectionId);

        if (conexion.googleAccountEmail) {
          setGoogleAccountEmail(conexion.googleAccountEmail);
        }

        if (conexion.activeFolderId) {
          setFolderId(conexion.activeFolderId);
          window.localStorage.setItem(`tudojang:driveFolder:${tenantId}`, conexion.activeFolderId);
          setRutaCarpetasDrive([{ id: conexion.activeFolderId, nombre: conexion.activeFolderName || 'Carpeta activa' }]);
        }
        if (conexion.activeFolderName) {
          setFolderName(conexion.activeFolderName);
          window.localStorage.setItem(`tudojang:driveFolderName:${tenantId}`, conexion.activeFolderName);
        }
      })
      .catch(() => {
        // La consulta remota es sincronizacion progresiva. No debe bloquear el modo local/cache.
      });

    return () => {
      activo = false;
    };
  }, [driveService, tenantId]);

  const persistirCarpetaActiva = async (id: string, name = '') => {
    if (driveService.guardarCarpetaActiva) {
      await driveService.guardarCarpetaActiva(tenantId, id, name);
    }
    window.localStorage.setItem(`tudojang:driveFolder:${tenantId}`, id);
    if (name) window.localStorage.setItem(`tudojang:driveFolderName:${tenantId}`, name);
  };

  React.useEffect(() => {
    if (!driveConectado || !folderId) return;
    if (carpetaListadaRef.current === folderId) return;

    let activo = true;
    setValidandoCarpeta(true);
    driveService.listarCarpetaDrive(tenantId, folderId)
      .then((archivos) => {
        if (activo) {
          const archivosMapeados = archivos.map(mapearArchivoDrive);
          carpetaListadaRef.current = folderId;
          setArchivosDrive(archivosMapeados);
          sincronizarEstadosFuenteConArchivos(archivosMapeados);
        }
      })
      .catch((err) => {
        if (activo) setError(obtenerMensajeErrorDrive(err));
      })
      .finally(() => {
        if (activo) setValidandoCarpeta(false);
      });

    return () => {
      activo = false;
    };
  }, [driveConectado, driveService, folderId, tenantId]);

  const cargarCarpetasDrive = async (id = 'root', name = 'Mi unidad') => {
    if (!driveConectado) {
      setError('Primero conecta Google Drive para seleccionar una carpeta.');
      return;
    }

    setError('');
    setSelectorCarpetasAbierto(true);
    setSelectorCargando(true);
    try {
      const archivos = await driveService.listarCarpetaDrive(tenantId, id);
      setSelectorFolderId(id);
      setSelectorFolderName(name || id);
      setSelectorCarpetas(
        archivos
          .map(mapearArchivoDrive)
          .filter((archivo) => esCarpetaDrive(archivo)),
      );
    } catch (err) {
      setError(obtenerMensajeErrorDrive(err));
    } finally {
      setSelectorCargando(false);
    }
  };

  const abrirSelectorCarpetasDrive = () => {
    void cargarCarpetasDrive('root', 'Mi unidad');
  };

  const abrirSubcarpetaSelector = (id: string, name: string) => {
    void cargarCarpetasDrive(id, name);
  };

  const usarCarpetaActualDelSelector = async () => {
    await validarCarpetaDrivePorId(selectorFolderId, selectorFolderName);
    setSelectorCarpetasAbierto(false);
  };

  React.useEffect(() => {
    if (!driveConectado || folderId || selectorCarpetasAbierto || selectorCargando) return;

    const autoKey = `${tenantId}:${connectionId || 'local'}`;
    if (selectorAutoAbiertoRef.current === autoKey) return;
    selectorAutoAbiertoRef.current = autoKey;

    void cargarCarpetasDrive('root', 'Mi unidad');
  }, [connectionId, driveConectado, folderId, selectorCarpetasAbierto, selectorCargando, tenantId]);

  const obtenerRecursoLocalPorArchivo = (archivo: ArchivoExploradorDrive): RecursoAcademico | undefined => (
    recursosDrive.find((recurso) => (
      recurso.externalFileId === archivo.id
      || normalizarNombreBiblioteca(recurso.nombre) === normalizarNombreBiblioteca(archivo.nombre)
    ))
  );

  const upsertRecursoLocal = (recurso: RecursoAcademico) => {
    fusionarRecursosLocales([recurso]);
  };

  const prepararRecursoDesdeArchivo = (
    recurso: RecursoAcademico,
    archivo: ArchivoExploradorDrive,
  ): RecursoAcademico => ({
    ...recurso,
    fuenteDriveEstado: 'verificada' as const,
    carpetaOrigenDriveId: folderId || recurso.carpetaOrigenDriveId,
    ultimaVerificacionDrive: new Date().toISOString(),
    mimeType: recurso.mimeType || archivo.mimeType,
  });

  /**
   * Prepara la clasificación manual de un archivo detectado en Drive:
   * lo indexa como `borrador` si es nuevo y abre el modal de clasificación.
   * NUNCA genera ficha sintética ni aprueba automáticamente.
   */
  const abrirClasificacion = async (archivo: ArchivoExploradorDrive) => {
    setError('');
    try {
      const existente = obtenerRecursoLocalPorArchivo(archivo)
        || await bibliotecaService.findRecursoIndexado?.(
          tenantId,
          archivo.id,
          archivo.nombre,
        );

      const recurso = existente ?? await bibliotecaService.importFromDrive(
        tenantId,
        archivo.id,
        archivo.nombre,
        archivo.mimeType,
        usuarioId,
      );

      const recursoPreparado = prepararRecursoDesdeArchivo(recurso, archivo);
      upsertRecursoLocal(recursoPreparado);
      setRecursoSeleccionadoId(recursoPreparado.id);
      setModalClasificacionAbierto(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo preparar el archivo de Drive para clasificar.');
    }
  };

  const retirarRecursoAprobado = async (archivo: ArchivoExploradorDrive) => {
    setError('');
    try {
      const recurso = obtenerRecursoLocalPorArchivo(archivo) || await bibliotecaService.findRecursoIndexado?.(
        tenantId,
        archivo.id,
        archivo.nombre,
      );
      if (!recurso) return;
      await bibliotecaService.archiveRecurso?.(tenantId, recurso.id);
      setRecursos((actuales) => actuales.filter((item) => item.id !== recurso.id));
      if (recursoSeleccionadoId === recurso.id) setRecursoSeleccionadoId('');
      mostrarNotificacion('Recurso retirado de aprobados.', 'success');
      if (onRecursoAprobado) onRecursoAprobado();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo retirar el recurso aprobado.');
    }
  };

  const eliminarRecursoDirecto = async (recurso: RecursoAcademico) => {
    const nombre = recurso.tituloVisible || recurso.nombre;
    const confirmado = window.confirm(
      `¿Estás seguro de que deseas eliminar "${nombre}" de la biblioteca? Esta acción no se puede deshacer.`
    );
    if (!confirmado) return;

    setError('');
    try {
      if (bibliotecaService?.eliminarRecurso) {
        await bibliotecaService.eliminarRecurso(tenantId, recurso.id);
      }
      setRecursos((actuales) => actuales.filter((item) => item.id !== recurso.id));
      if (recursoSeleccionadoId === recurso.id) setRecursoSeleccionadoId('');
      mostrarNotificacion('Video eliminado de la biblioteca.', 'success');
      if (onRecursoAprobado) onRecursoAprobado();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el recurso.');
    }
  };

  const obtenerEstadoFuenteDrive = (recurso: RecursoAcademico): EstadoFuenteDriveUI => {
    if (!driveConectado) return 'no_verificada';
    if (!folderId || archivosDriveIds.has(recurso.externalFileId)) return 'verificada';
    return 'fuera_carpeta_activa';
  };

  const confirmarCambioCarpetaDrive = (nuevoFolderId: string): boolean => {
    if (!folderId || folderId === nuevoFolderId || recursosIndexadosCount === 0) return true;

    return window.confirm(
      `Vas a cambiar la carpeta activa de Drive. Se conservaran ${recursosIndexadosCount} recursos indexados, sus tags y sus asignaciones. Solo cambiara el explorador de archivos visibles. Deseas continuar?`,
    );
  };

  const sincronizarEstadosFuenteConArchivos = (archivos: ArchivoExploradorDrive[]) => {
    const idsVisibles = new Set(archivos.map((archivo) => archivo.id));
    setRecursos((actuales) => actuales.map((recurso) => recurso.origen === 'nativo' ? recurso : ({
      ...recurso,
      fuenteDriveEstado: idsVisibles.has(recurso.externalFileId) ? 'verificada' : 'fuera_carpeta_activa',
      ultimaVerificacionDrive: idsVisibles.has(recurso.externalFileId)
        ? new Date().toISOString()
        : recurso.ultimaVerificacionDrive,
    })));
  };

  const conectarDrive = async () => {
    setError('');
    setConectandoDrive(true);
    setEstadoDrive('conectando');
    try {
      const url = await driveService.iniciarConexionOAuth(tenantId, redirectUri);
      window.localStorage.setItem('tudojang:driveOAuthReturnPath', '/centro-estudios');
      navegarOAuth(url);
    } catch (err) {
      setEstadoDrive('desconectado');
      setError(err instanceof Error ? err.message : 'No se pudo iniciar la conexion con Google Drive.');
    } finally {
      setConectandoDrive(false);
    }
  };

  const ejecutarAccionPrincipalDrive = () => {
    if (driveConectado) {
      void desconectarDrive();
      return;
    }

    void conectarDrive();
  };

  const abrirCarpetaDrive = async (id: string, name = '') => {
    if (!driveConectado) {
      setError('Primero conecta Google Drive para abrir carpetas reales.');
      return;
    }

    setError('');
    setValidandoCarpeta(true);
    try {
      const archivos = await driveService.listarCarpetaDrive(tenantId, id);
      const archivosMapeados = archivos.map(mapearArchivoDrive);
      await persistirCarpetaActiva(id, name);
      carpetaListadaRef.current = id;
      setFolderId(id);
      if (name) setFolderName(name);
      setRutaCarpetasDrive((prev) => {
        const existe = prev.some((p) => p.id === id);
        if (existe) return prev;
        return [...prev, { id, nombre: name || 'Subcarpeta' }];
      });
      setArchivosDrive(archivosMapeados);
      sincronizarEstadosFuenteConArchivos(archivosMapeados);
    } catch (err) {
      setError(obtenerMensajeErrorDrive(err));
    } finally {
      setValidandoCarpeta(false);
    }
  };

  const navegarARutaDrive = async (indice: number) => {
    if (indice < 0 || indice >= rutaCarpetasDrive.length) return;
    const destino = rutaCarpetasDrive[indice];
    if (!destino) return;

    setError('');
    setValidandoCarpeta(true);
    try {
      const archivos = await driveService.listarCarpetaDrive(tenantId, destino.id);
      const archivosMapeados = archivos.map(mapearArchivoDrive);
      await persistirCarpetaActiva(destino.id, destino.nombre);
      carpetaListadaRef.current = destino.id;
      setFolderId(destino.id);
      setFolderName(destino.nombre);
      setRutaCarpetasDrive((prev) => prev.slice(0, indice + 1));
      setArchivosDrive(archivosMapeados);
      sincronizarEstadosFuenteConArchivos(archivosMapeados);
    } catch (err) {
      setError(obtenerMensajeErrorDrive(err));
    } finally {
      setValidandoCarpeta(false);
    }
  };

  const validarCarpetaDrivePorId = async (id: string, name = '') => {
    if (!id) return;
    if (!driveConectado) {
      setError('Primero conecta Google Drive para seleccionar una carpeta real.');
      return;
    }

    setError('');
    setValidandoCarpeta(true);
    try {
      const archivos = await driveService.listarCarpetaDrive(tenantId, id);
      const archivosMapeados = archivos.map(mapearArchivoDrive);
      await persistirCarpetaActiva(id, name);
      carpetaListadaRef.current = id;
      setFolderId(id);
      if (name) setFolderName(name);
      setRutaCarpetasDrive([{ id, nombre: name || 'Carpeta activa' }]);
      setArchivosDrive(archivosMapeados);
      sincronizarEstadosFuenteConArchivos(archivosMapeados);
    } catch (err) {
      setError(obtenerMensajeErrorDrive(err));
    } finally {
      setValidandoCarpeta(false);
    }
  };

  const desconectarDrive = async () => {
    if (!driveConectado) return;

    const confirmado = window.confirm(
      `Vas a desconectar Google Drive. No se eliminaran recursos, tags, historial ni asignaciones (${recursosIndexadosCount} recursos indexados se conservaran). Solo se pausara la importacion y verificacion de archivos hasta reconectar. Deseas continuar?`,
    );
    if (!confirmado) return;

    setError('');
    setDesconectandoDrive(true);
    try {
      await driveService.desconectarDrive(tenantId);
      window.localStorage.removeItem(`tudojang:driveConnection:${tenantId}`);
      window.localStorage.removeItem(`tudojang:driveConnectionError:${tenantId}`);
      window.localStorage.removeItem(`tudojang:driveFolder:${tenantId}`);
      window.localStorage.removeItem(`tudojang:driveFolderName:${tenantId}`);
      carpetaListadaRef.current = '';
      setConnectionId('');
      setGoogleAccountEmail('');
      setFolderId('');
      setFolderName('');
      setRutaCarpetasDrive([]);
      setSelectorCarpetasAbierto(false);
      setSelectorCarpetas([]);
      setArchivosDrive([]);
      setEstadoDrive('desconectado');
      setRecursos((actuales) => actuales.map((recurso) => ({
        ...recurso,
        fuenteDriveEstado: 'no_verificada',
      })));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo desconectar Google Drive.');
    } finally {
      setDesconectandoDrive(false);
    }
  };

  const guardarClasificacion = async () => {
    if (!recursoSeleccionado) return;
    setError('');
    setErrorYoutubeUrl('');

    // Paso 3 (reemplazo Drive -> YouTube SOLO para video): parsear+validar la URL pegada.
    // Campo opcional -- vacío = seguir usando Drive (compatibilidad con videos ya cargados).
    const youtubeUrlLimpia = youtubeUrlTexto.trim();
    let youtubeVideoId: string | null | undefined;
    if (tipo === 'video' && youtubeUrlLimpia) {
      const idParseado = parsearYoutubeVideoId(youtubeUrlLimpia);
      if (!idParseado) {
        setErrorYoutubeUrl('La URL de YouTube no es válida. Pegá el link completo (youtube.com/watch?v=... o youtu.be/...) o el ID de 11 caracteres.');
        return;
      }
      youtubeVideoId = idParseado;
    } else if (tipo === 'video' && !youtubeUrlLimpia && recursoSeleccionado.youtubeVideoId) {
      // El staff borró el texto: interpretamos que quiere volver a usar Drive.
      youtubeVideoId = null;
    }

    const ficha: FichaAcademica = {
      disciplina,
      tipo,
      usos: ['estudio'],
      tags: parsearTagsBiblioteca(tagsTexto),
    };
    const tituloVisibleLimpio = tituloVisible.trim();

    try {
      // Solo se pasa el 5to argumento cuando realmente hay algo que tocar -- si no,
      // se preserva la firma de 4 argumentos para no persistir un `youtubeVideoId: undefined`
      // innecesario en recursos que nunca fueron video (PDF, imagen, etc.).
      if (youtubeVideoId !== undefined) {
        await bibliotecaService.updateFicha(
          tenantId,
          recursoSeleccionado.id,
          ficha,
          tituloVisibleLimpio || undefined,
          youtubeVideoId,
        );
      } else {
        await bibliotecaService.updateFicha(
          tenantId,
          recursoSeleccionado.id,
          ficha,
          tituloVisibleLimpio || undefined,
        );
      }
      await bibliotecaService.approveRecurso(tenantId, recursoSeleccionado.id, usuarioId);
      setRecursos((actuales) => actuales.map((recurso) => (
        recurso.origen !== 'nativo' && recurso.id === recursoSeleccionado.id
          ? {
            ...recurso,
            ficha,
            ...(tituloVisibleLimpio ? { tituloVisible: tituloVisibleLimpio } : {}),
            ...(youtubeVideoId !== undefined ? { youtubeVideoId } : {}),
            estado: 'aprobado' as const,
            aprobadoPorUid: usuarioId,
            aprobadoEn: new Date().toISOString(),
            actualizadoEn: new Date().toISOString(),
          }
          : recurso
      )));
      setModalClasificacionAbierto(false);
      mostrarNotificacion('¡Recurso clasificado y aprobado!', 'success');
      if (onRecursoAprobado) onRecursoAprobado();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la clasificación del recurso.');
    }
  };

  const guardarVideoDirecto = async (datos: DatosVideoDirecto) => {
    if (!bibliotecaService?.crearRecursoVideoDirecto) return;
    try {
      const nuevoRecurso = await bibliotecaService.crearRecursoVideoDirecto(tenantId, {
        titulo: datos.titulo,
        videoUrl: datos.videoUrl,
        disciplina: datos.disciplina,
        tags: datos.tags,
        creadoPorUid: usuarioId,
      });
      fusionarRecursosLocales([nuevoRecurso]);
      mostrarNotificacion('¡Video agregado y aprobado en la biblioteca!', 'success');
      if (onRecursoAprobado) onRecursoAprobado();
    } catch (err) {
      const mensaje = mapearErrorAcademico(err);
      setError(mensaje);
      throw new Error(mensaje);
    }
  };

  const aprobar = async (recursoObjetivo: RecursoAcademico) => {
    setError('');

    try {
      await bibliotecaService.approveRecurso(tenantId, recursoObjetivo.id, usuarioId);
      setRecursos((actuales) => actuales.map((recurso) => (
        recurso.id === recursoObjetivo.id
          ? {
            ...recurso,
            estado: 'aprobado' as const,
            aprobadoPorUid: usuarioId,
            aprobadoEn: new Date().toISOString(),
            actualizadoEn: new Date().toISOString(),
          }
          : recurso
      )));
      mostrarNotificacion('¡Recurso aprobado y listo para asignar!', 'success');
      if (onRecursoAprobado) {
        onRecursoAprobado();
      }
    } catch (err) {
      const mensaje = err instanceof Error ? err.message : '';
      if (
        mensaje.includes('ya se encuentra aprobado')
        || mensaje.includes('estado aprobado')
        || mensaje.includes('aprobado en estado aprobado')
        || mensaje.includes('no se puede aprobar un recurso en estado aprobado')
      ) {
        setRecursos((actuales) => actuales.map((recurso) => (
          recurso.id === recursoObjetivo.id
            ? {
              ...recurso,
              estado: 'aprobado' as const,
              aprobadoPorUid: usuarioId,
              aprobadoEn: recurso.aprobadoEn || new Date().toISOString(),
              actualizadoEn: new Date().toISOString(),
            }
            : recurso
        )));
        mostrarNotificacion('¡Recurso ya estaba aprobado y listo para asignar!', 'success');
        if (onRecursoAprobado) {
          onRecursoAprobado();
        }
      } else {
        setError(err instanceof Error ? err.message : 'No se pudo aprobar el recurso.');
      }
    }
  };



  return (
    <section className={embedded ? 'grid min-w-0 gap-5 xl:contents' : 'min-w-0 px-3.5 py-4 sm:p-10 space-y-6 sm:space-y-8'}>
      {!embedded && (
      <header className="min-w-0">
        <p className="text-[10px] font-black uppercase tracking-[0.3em] text-tkd-red">
          Paso 1
        </p>
        <h1 className="text-2xl sm:text-3xl font-black uppercase text-tkd-dark dark:text-white break-words">
          Conectar Drive
        </h1>
        <p className="mt-2 text-sm font-bold text-gray-400">
          Autoriza la cuenta, elige la carpeta y deja visible el origen del material.
        </p>
      </header>
      )}

      <article className="min-w-0 overflow-hidden rounded-[2rem] border border-gray-100 dark:border-white/10 bg-white dark:bg-gray-900 p-4 sm:p-5">
        <div className={embedded ? 'grid min-w-0 gap-4 sm:gap-5' : 'grid min-w-0 gap-5 xl:grid-cols-[0.9fr_1.1fr_auto] xl:items-center'}>
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-widest text-tkd-red">
              1. Conectar Drive
            </p>
            <h2 className="mt-2 text-xl sm:text-2xl font-black uppercase text-tkd-dark dark:text-white break-words">
              Drive institucional
            </h2>
            <p className="mt-3 text-sm font-bold text-gray-500">
              Cuenta Drive: <span className="text-tkd-blue">{driveConectado ? 'Conectada' : estadoDrive === 'conectando' ? 'Conectando' : 'Desconectada'}</span>
            </p>
            <p className="mt-1 text-sm font-bold text-gray-500">
              Correo: <span className="text-tkd-dark dark:text-white break-all">{googleAccountEmail || 'Sin cuenta conectada'}</span>
            </p>
            <p className="mt-1 text-sm font-bold text-gray-500">
              Carpeta: <span className={carpetaSeleccionada ? 'text-tkd-blue' : 'text-amber-600'}>
                {carpetaSeleccionada ? 'Seleccionada' : driveConectado ? 'Pendiente de seleccionar' : 'Sin seleccionar'}
              </span>
            </p>
          </div>

          <div className="min-w-0 rounded-[1.5rem] border border-dashed border-blue-100 bg-blue-50/60 p-4 sm:p-5 dark:border-blue-400/20 dark:bg-blue-400/10">
            <p className="text-[10px] font-black uppercase tracking-widest text-tkd-blue">
              Carpeta activa
            </p>
            <p className="mt-2 text-base font-black text-tkd-dark dark:text-white break-all">
              {folderName || (folderId ? folderId : driveConectado ? 'Falta seleccionar carpeta' : 'Selecciona una carpeta')}
            </p>
            <p className="mt-2 text-xs font-bold text-gray-500">
              {folderId ? `${archivosDrive.length} archivos visibles para clasificar.` : driveConectado ? 'La cuenta ya esta conectada. Selecciona la carpeta que contiene los materiales.' : 'Aqui se mostrara la carpeta institucional conectada.'}
            </p>
          </div>

          <div className="flex min-w-0 flex-col gap-2.5 sm:gap-3 sm:flex-row xl:flex-col">
            <button
              type="button"
              onClick={ejecutarAccionPrincipalDrive}
              disabled={conectandoDrive || desconectandoDrive}
              className={`w-full sm:w-auto rounded-2xl px-4 sm:px-5 py-3 text-center text-[10px] font-black uppercase tracking-widest disabled:opacity-50 ${
                driveConectado
                  ? 'border border-tkd-red text-tkd-red bg-white dark:bg-transparent'
                  : 'bg-tkd-blue text-white'
              }`}
            >
              {conectandoDrive && 'Conectando Google Drive...'}
              {desconectandoDrive && 'Desconectando Google Drive...'}
              {!conectandoDrive && !desconectandoDrive && (driveConectado ? 'Desconectar Google Drive' : 'Conectar Google Drive')}
            </button>
            {driveConectado && (
              <button
                type="button"
                onClick={abrirSelectorCarpetasDrive}
                disabled={selectorCargando}
                aria-label={folderId ? 'Cambiar carpeta de Drive' : 'Seleccionar carpeta de Drive'}
                title={folderId ? 'Cambiar carpeta de Drive' : 'Seleccionar carpeta de Drive'}
                className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-2xl border border-blue-100 bg-blue-50 px-4 sm:px-5 py-3 text-[10px] font-black uppercase tracking-widest text-tkd-blue disabled:opacity-50"
              >
                <span className={claseIconoDocumentoCentroEstudios}>
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                  </svg>
                </span>
                {folderId ? 'Cambiar carpeta' : 'Elegir carpeta'}
              </button>
            )}
          </div>
        </div>
        {driveConectado && selectorCarpetasAbierto && (
          <div className="mt-4 sm:mt-5 min-w-0 rounded-[1.5rem] border border-blue-100 bg-white p-3.5 sm:p-4 shadow-sm dark:border-blue-400/20 dark:bg-gray-950/40">
            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-widest text-tkd-blue">Seleccionar carpeta Drive</p>
                <h3 className="mt-1 text-base font-black text-tkd-dark dark:text-white break-words">{selectorFolderName}</h3>
                <p className="mt-1 text-xs font-normal text-gray-500">
                  Elige la carpeta institucional que contiene los materiales. La biblioteca ya indexada se conserva.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {selectorFolderId !== 'root' && (
                  <button
                    type="button"
                    onClick={() => abrirSubcarpetaSelector('root', 'Mi unidad')}
                    className="rounded-xl border border-gray-200 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-gray-500"
                  >
                    Mi unidad
                  </button>
                )}
                <button
                  type="button"
                  onClick={usarCarpetaActualDelSelector}
                  disabled={validandoCarpeta || selectorCargando}
                  className="rounded-xl bg-tkd-blue px-3 py-2 text-[10px] font-black uppercase tracking-widest text-white disabled:opacity-50"
                >
                  {validandoCarpeta ? 'Guardando...' : 'Usar esta carpeta'}
                </button>
                {folderId && (
                  <button
                    type="button"
                    onClick={() => setSelectorCarpetasAbierto(false)}
                    className="rounded-xl border border-gray-200 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-gray-500"
                  >
                    Cerrar
                  </button>
                )}
              </div>
            </div>

            <div className="mt-4 grid min-w-0 gap-2">
              {selectorCargando && (
                <div className="rounded-2xl border border-dashed border-blue-100 bg-blue-50 p-4 text-sm font-bold text-tkd-blue">
                  Cargando carpetas de Drive...
                </div>
              )}
              {!selectorCargando && selectorCarpetas.length === 0 && (
                <div className="rounded-2xl border border-dashed border-gray-200 p-4 text-sm font-bold text-gray-400">
                  No hay subcarpetas visibles aquí. Puedes usar esta carpeta como carpeta institucional.
                </div>
              )}
              {!selectorCargando && selectorCarpetas.map((carpeta) => (
                <button
                  key={carpeta.id}
                  type="button"
                  onClick={() => abrirSubcarpetaSelector(carpeta.id, carpeta.nombre)}
                  className="flex w-full min-w-0 items-center justify-between gap-2.5 sm:gap-3 rounded-2xl border border-gray-100 bg-gray-50 p-3 text-left hover:border-blue-100 hover:bg-blue-50 dark:border-white/10 dark:bg-white/5"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
                    <span className={claseIconoDocumentoCentroEstudios}>
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                      </svg>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-tkd-dark dark:text-white">{carpeta.nombre}</span>
                      <span className="block text-[11px] font-normal text-gray-400">Carpeta Drive</span>
                    </span>
                  </span>
                  <span className="shrink-0 text-[10px] font-black uppercase tracking-widest text-tkd-blue">Abrir</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </article>

      <div className="flex min-w-0 flex-col gap-5">
        <article className="min-w-0 overflow-hidden rounded-[2rem] border border-gray-100 dark:border-white/10 bg-white dark:bg-gray-900 p-4 sm:p-5 space-y-4 sm:space-y-5">
          {error && (
            <div className="rounded-2xl bg-red-50 text-red-700 p-4 text-sm font-bold">
              {error}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-widest text-tkd-red">
              2. Archivos detectados
            </p>
          <h2 className="mt-2 text-xl sm:text-2xl font-black uppercase text-tkd-dark dark:text-white break-words">
              Recursos detectados
            </h2>
            {driveConectado && (
              <span className="mt-3 inline-flex max-w-full rounded-full bg-blue-50 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-tkd-blue">
                {folderId ? `${archivosDrive.length} recursos detectados` : 'Cuenta conectada · falta carpeta'}
              </span>
            )}
          </div>

          <div className="min-w-0 rounded-2xl border border-gray-100 dark:border-white/10 bg-gray-50 dark:bg-white/5 p-3.5 sm:p-4 space-y-3">
            {!driveConectado && (
              <p className="text-xs font-bold text-gray-400">
                Conecta Google Drive para elegir la carpeta academica y cargar recursos.
              </p>
            )}
            {driveConectado && embedded && (
              <p className="text-xs font-bold text-gray-400">
                La cuenta Drive esta conectada. La carpeta se selecciona en el bloque 1.
              </p>
            )}
            {driveConectado && !embedded && (
              <p className="text-xs font-bold text-gray-400">
                La cuenta Drive esta conectada. La carpeta institucional se elige o cambia desde el bloque 1.
              </p>
            )}
            <div className="flex min-w-0 items-center justify-between gap-3">
              {folderId ? (
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-xs font-black uppercase tracking-widest text-tkd-blue">
                  {rutaCarpetasDrive.length > 1 ? (
                    <>
                      <span>Carpeta activa:</span>
                      {rutaCarpetasDrive.map((paso, idx) => {
                        const esUltimo = idx === rutaCarpetasDrive.length - 1;
                        return (
                          <React.Fragment key={paso.id}>
                            {idx > 0 && <span className="text-gray-400">/</span>}
                            {esUltimo ? (
                              <span className="text-tkd-dark dark:text-white break-all">{paso.nombre}</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void navegarARutaDrive(idx)}
                                aria-label={`Ir a ${paso.nombre}`}
                                title={`Ir a ${paso.nombre}`}
                                className="hover:underline text-tkd-blue break-all focus:outline-none text-left"
                              >
                                {paso.nombre}
                              </button>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </>
                  ) : (
                    <p className="min-w-0 break-all">
                      Carpeta activa: {folderName || folderId}
                    </p>
                  )}
                </div>
              ) : (
                <p className="min-w-0 flex-1 text-xs font-bold text-gray-400">
                  {driveConectado ? 'Sin carpeta seleccionada' : 'Drive no conectado'}
                </p>
              )}
              {creacionQuizNativaHabilitada && (
                <button type="button" onClick={() => setCreandoQuiz(true)} aria-label="Crear quiz" title="Crear quiz"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-tkd-blue text-white">
                  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M8 4h8l3 3v13H5V4h3zm1 7 2 2 4-4M9 17h6" />
                  </svg>
                </button>
              )}
              <div className="relative group shrink-0">
                <button
                  type="button"
                  onClick={() => setModalVideoDirectoAbierto(true)}
                  aria-label="Agregar video"
                  title="Agregar video"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-tkd-blue text-white shadow-sm transition hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <IconoVideoMas className="h-5 w-5" />
                </button>
                <div className="pointer-events-none absolute bottom-full right-0 mb-2 hidden group-hover:block z-20 whitespace-nowrap rounded-lg bg-gray-900 px-2.5 py-1 text-[10px] font-bold text-white shadow-lg dark:bg-gray-700">
                  Agregar video
                </div>
              </div>
            </div>
          </div>

          <div className="min-w-0 overflow-hidden rounded-[1.5rem] border border-gray-200 bg-white divide-y divide-gray-200 sm:divide-y-2 sm:divide-black/20 dark:border-white/10 dark:bg-gray-950/30 dark:divide-white/10">
            {carpetaPendiente && (
              <div className="p-4 sm:p-6 text-sm font-bold text-tkd-blue">
                Cuenta Drive conectada. Falta seleccionar la carpeta institucional para poder listar e importar archivos.
              </div>
            )}
            {driveConectado && folderId && archivosDrive.length === 0 && recursosDirectos.length === 0 && !validandoCarpeta && (
              <div className="p-4 sm:p-6 text-sm font-bold text-gray-400">
                La carpeta activa no tiene archivos visibles para Tudojang o la cuenta conectada no tiene permisos de lectura.
              </div>
            )}
            {archivosVisibles.map((archivo) => {
              const recursoLocal = esCarpetaDrive(archivo) ? undefined : obtenerRecursoLocalPorArchivo(archivo);
              const tieneFicha = Boolean(recursoLocal?.ficha);

              return (
                <div
                  key={archivo.id}
                  className={`flex min-w-0 flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-4 ${
                    recursoLocal?.estado === 'aprobado'
                      ? 'bg-green-50/50 dark:bg-green-400/5'
                      : recursoSeleccionado?.externalFileId === archivo.id
                        ? 'bg-blue-50 dark:bg-blue-400/10'
                        : ''
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start sm:items-center gap-3">
                    <span className={claseIconoDocumentoCentroEstudios}>
                      {esCarpetaDrive(archivo) ? (
                        <span className="text-[10px] font-black uppercase">DIR</span>
                      ) : (
                        <IconoRecursoBiblioteca mimeType={archivo.mimeType} className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-tkd-dark dark:text-white">
                        {recursoLocal?.tituloVisible || archivo.nombre}
                      </p>
                      <p className="truncate text-[11px] font-normal text-gray-400">
                        {describirTipoArchivo(archivo.mimeType)} · {archivo.ruta}
                        {recursoLocal?.estado === 'aprobado' && ' · ✓ aprobado'}
                      </p>
                      {recursoLocal?.ficha?.tags && recursoLocal.ficha.tags.length > 0 && (
                        <span className="mt-1 flex flex-wrap gap-1">
                          {recursoLocal.ficha.tags.map((tag) => (
                            <span
                              key={tag}
                              className="inline-block rounded-full border border-blue-100 bg-blue-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-tkd-blue dark:border-blue-400/20 dark:bg-blue-400/10"
                            >
                              {tag}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:gap-1.5 pl-12 sm:pl-0">
                    {esCarpetaDrive(archivo) ? (
                      <button
                        type="button"
                        onClick={() => void abrirCarpetaDrive(archivo.id, archivo.nombre)}
                        aria-label={`Abrir carpeta ${archivo.nombre}`}
                        title="Abrir carpeta"
                        className={claseBotonIconoDocumentoCentroEstudios}
                      >
                        <span className="text-[9px] font-black uppercase">DIR</span>
                      </button>
                    ) : tieneFicha ? (
                      <>
                        {recursoLocal && (
                          <button
                            type="button"
                            onClick={() => setRecursoEnVistaPrevia(recursoLocal)}
                            aria-label={`Vista previa de ${archivo.nombre}`}
                            title="Vista previa del contenido real"
                            className={claseBotonIconoDocumentoCentroEstudios}
                          >
                            <IconoOjoAbierto className="h-4 w-4" />
                          </button>
                        )}
                        {recursoLocal?.ficha?.tipo === 'quiz' && (
                          <button
                            type="button"
                            onClick={() => setRecursoQuizEnEdicion(recursoLocal)}
                            aria-label={`Editar preguntas de ${archivo.nombre}`}
                            title="Editar preguntas del quiz"
                            className={claseBotonIconoDocumentoCentroEstudios}
                          >
                            <IconoQuiz className="h-4 w-4" />
                          </button>
                        )}
                        {recursoLocal?.ficha?.tipo === 'video' && recursoLocal?.youtubeVideoId && (
                          <button
                            type="button"
                            onClick={() => setRecursoReporteVisualizacion(recursoLocal)}
                            aria-label={`Ver reporte de visualización de ${archivo.nombre}`}
                            title="Ver reporte de visualización"
                            className={claseBotonIconoDocumentoCentroEstudios}
                          >
                            <IconoAnalisis className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void abrirClasificacion(archivo)}
                          aria-label={`Editar ${archivo.nombre}`}
                          title="Editar atributos"
                          className={claseBotonIconoDocumentoCentroEstudios}
                        >
                          <IconoEditar className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void retirarRecursoAprobado(archivo)}
                          aria-label={`Retirar ${archivo.nombre}`}
                          title="Retirar de la biblioteca"
                          className={claseBotonIconoDocumentoCentroEstudios}
                        >
                          <IconoEliminar className="h-4 w-4" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void abrirClasificacion(archivo)}
                        aria-label={`Clasificar ${archivo.nombre}`}
                        title="Asignar atributos"
                        className={claseBotonIconoDocumentoExito}
                      >
                        <IconoAprobar className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {recursosDirectos.map((recurso) => (
              <div
                key={recurso.id}
                className="flex min-w-0 flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-4 bg-green-50/50 dark:bg-green-400/5"
              >
                <div className="flex min-w-0 flex-1 items-start sm:items-center gap-3">
                  <span className={claseIconoDocumentoCentroEstudios}>
                    {recurso.origen === 'nativo' ? <IconoQuiz className="h-4 w-4" />
                      : <IconoRecursoBiblioteca mimeType={recurso.mimeType} className="h-4 w-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-tkd-dark dark:text-white">
                      {recurso.tituloVisible || recurso.nombre}
                    </p>
                    <p className="truncate text-[11px] font-normal text-gray-400">
                      {recurso.origen === 'nativo' ? 'Quiz · Sin archivo · ✓ aprobado' : 'Video · Enlace directo · ✓ aprobado'}
                    </p>
                    {recurso.ficha?.tags && recurso.ficha.tags.length > 0 && (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {recurso.ficha.tags.map((tag) => (
                          <span
                            key={tag}
                            className="inline-block rounded-full border border-blue-100 bg-blue-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-tkd-blue dark:border-blue-400/20 dark:bg-blue-400/10"
                          >
                            {tag}
                          </span>
                        ))}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:gap-1.5 pl-12 sm:pl-0">
                  <button
                    type="button"
                    onClick={() => setRecursoEnVistaPrevia(recurso)}
                    aria-label={`Vista previa de ${recurso.nombre}`}
                    title="Vista previa del contenido real"
                    className={claseBotonIconoDocumentoCentroEstudios}
                  >
                    <IconoOjoAbierto className="h-4 w-4" />
                  </button>
                  {recurso.origen !== 'nativo' && recurso.youtubeVideoId && (
                    <button
                      type="button"
                      onClick={() => setRecursoReporteVisualizacion(recurso)}
                      aria-label={`Ver reporte de visualización de ${recurso.nombre}`}
                      title="Ver reporte de visualización"
                      className={claseBotonIconoDocumentoCentroEstudios}
                    >
                      <IconoAnalisis className="h-4 w-4" />
                    </button>
                  )}
                  {recurso.origen !== 'nativo' && <button
                    type="button"
                    onClick={() => void eliminarRecursoDirecto(recurso)}
                    aria-label={`Eliminar ${recurso.nombre}`}
                    title="Eliminar de la biblioteca"
                    className={claseBotonIconoDocumentoCentroEstudios}
                  >
                    <IconoEliminar className="h-4 w-4" />
                  </button>}
                </div>
              </div>
            ))}
          </div>
        </article>

      </div>

      {modalClasificacionAbierto && recursoSeleccionado && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 py-12 sm:py-16"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-clasificar-recurso"
        >
          <div className="max-h-[calc(100dvh-8rem)] w-full max-w-xl overflow-y-auto rounded-[2rem] bg-white p-6 shadow-2xl dark:bg-gray-900">
            <p className="text-[10px] font-black uppercase tracking-[0.3em] text-tkd-red">Recurso detectado</p>
            <h3 id="modal-clasificar-recurso" className="mt-2 text-2xl font-black uppercase text-tkd-dark dark:text-white">
              Clasificar recurso
            </h3>
            <p className="mt-1 text-xs font-normal text-gray-400">
              Completa la ficha académica. Al guardar, el recurso quedará aprobado y listo para asignar.
            </p>

            <div className="mt-5 space-y-4">
              <div className="rounded-2xl bg-gray-50 p-4 dark:bg-white/5">
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-400">Nombre original</p>
                <p className="mt-1 text-sm font-black text-tkd-dark dark:text-white break-all">{recursoSeleccionado.nombre}</p>
              </div>

              <div>
                <label htmlFor="clasificacion-titulo-visible" className="block text-[10px] font-black uppercase tracking-widest text-gray-400">
                  Título visible
                </label>
                <input
                  id="clasificacion-titulo-visible"
                  value={tituloVisible}
                  onChange={(event) => setTituloVisible(event.target.value)}
                  placeholder="Opcional: nombre claro para estudiantes"
                  className="mt-2 w-full rounded-2xl border border-gray-200 px-4 py-3 text-sm font-normal dark:border-white/10 dark:bg-gray-950/40 dark:text-white"
                />
              </div>

              <div>
                <label htmlFor="clasificacion-disciplina" className="block text-[10px] font-black uppercase tracking-widest text-gray-400">
                  Disciplina
                </label>
                <input
                  id="clasificacion-disciplina"
                  value={disciplina}
                  onChange={(event) => setDisciplina(event.target.value)}
                  className="mt-2 w-full rounded-2xl border border-gray-200 px-4 py-3 text-sm font-normal dark:border-white/10 dark:bg-gray-950/40 dark:text-white"
                />
              </div>

              <div>
                <label htmlFor="clasificacion-tipo" className="block text-[10px] font-black uppercase tracking-widest text-gray-400">
                  Tipo de recurso
                </label>
                <select
                  id="clasificacion-tipo"
                  value={tipo}
                  onChange={(event) => setTipo(event.target.value as TipoRecurso)}
                  className="mt-2 w-full rounded-2xl border border-gray-200 px-4 py-3 text-sm font-normal dark:border-white/10 dark:bg-gray-950/40 dark:text-white"
                >
                  {TIPOS_RECURSO.map((tipoRecurso) => (
                    <option key={tipoRecurso} value={tipoRecurso}>{tipoRecurso}</option>
                  ))}
                </select>
              </div>

              {tipo === 'video' && (
                <div>
                  <label htmlFor="clasificacion-youtube-url" className="block text-[10px] font-black uppercase tracking-widest text-gray-400">
                    Video de YouTube (opcional)
                  </label>
                  <input
                    id="clasificacion-youtube-url"
                    value={youtubeUrlTexto}
                    onChange={(event) => {
                      setYoutubeUrlTexto(event.target.value);
                      if (errorYoutubeUrl) setErrorYoutubeUrl('');
                    }}
                    placeholder="Pegá la URL del video de YouTube (youtube.com/watch?v=... o youtu.be/...)"
                    aria-invalid={errorYoutubeUrl ? 'true' : undefined}
                    aria-describedby={errorYoutubeUrl ? 'clasificacion-youtube-url-error' : undefined}
                    className="mt-2 w-full rounded-2xl border border-gray-200 px-4 py-3 text-sm font-normal dark:border-white/10 dark:bg-gray-950/40 dark:text-white"
                  />
                  <p className="mt-2 text-xs font-normal text-gray-400">
                    Si pegás un video de YouTube, los alumnos lo ven directo (sin costo de Drive) y
                    queda registrado si realmente lo miraron. Dejá vacío para seguir sirviendo el
                    archivo desde Google Drive.
                  </p>
                  {errorYoutubeUrl && (
                    <p id="clasificacion-youtube-url-error" role="alert" className="mt-2 text-xs font-bold text-red-600">
                      {errorYoutubeUrl}
                    </p>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="clasificacion-tags" className="block text-[10px] font-black uppercase tracking-widest text-gray-400">
                  Tags (separados por coma)
                </label>
                <input
                  id="clasificacion-tags"
                  value={tagsTexto}
                  onChange={(event) => setTagsTexto(event.target.value)}
                  placeholder="poomsae, fundamentos, nivel 1"
                  className="mt-2 w-full rounded-2xl border border-gray-200 px-4 py-3 text-sm font-normal dark:border-white/10 dark:bg-gray-950/40 dark:text-white"
                />
                <div className="mt-3 max-h-40 overflow-y-auto rounded-2xl border border-gray-100 bg-gray-50/50 p-3 dark:border-white/10 dark:bg-white/5">
                  <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-gray-400">Tags sugeridos</p>
                  <div className="space-y-3">
                    {TAGS_ACADEMICOS_ESTANDAR.map((grupo) => (
                      <div key={grupo.grupo}>
                        <p className="mb-1 text-[9px] font-black uppercase tracking-widest text-tkd-blue">{grupo.grupo}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {grupo.tags.map((tag) => {
                            const seleccionado = parsearTagsBiblioteca(tagsTexto).some((actual) => actual.toLowerCase() === tag.toLowerCase());
                            return (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => setTagsTexto(alternarTagEnTexto(tagsTexto, tag))}
                                className={`rounded-full border px-2.5 py-1 text-[9px] font-bold transition ${
                                  seleccionado
                                    ? 'border-tkd-blue bg-blue-50 text-tkd-blue'
                                    : 'border-gray-200 bg-white text-gray-500 hover:border-tkd-blue hover:text-tkd-blue'
                                }`}
                              >
                                {tag}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setModalClasificacionAbierto(false)}
                className="rounded-2xl border border-gray-200 px-5 py-3 text-[10px] font-black uppercase tracking-widest text-gray-500"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void guardarClasificacion()}
                className="rounded-2xl bg-tkd-blue px-5 py-3 text-[10px] font-black uppercase tracking-widest text-white"
              >
                Guardar clasificación
              </button>
            </div>
          </div>
        </div>
      )}

      {recursoQuizEnEdicion && (
        <QuizEditorModal
          tenantId={tenantId}
          recursoId={recursoQuizEnEdicion.id}
          tituloRecurso={recursoQuizEnEdicion.tituloVisible || recursoQuizEnEdicion.nombre}
          usuarioId={usuarioId}
          onCerrar={() => setRecursoQuizEnEdicion(null)}
        />
      )}

      {creacionQuizNativaHabilitada && creandoQuiz && (
        <QuizEditorModal
          tenantId={tenantId}
          tituloRecurso="Crear quiz"
          usuarioId={usuarioId}
          onCerrar={() => setCreandoQuiz(false)}
          onPublicado={(recurso) => {
            fusionarRecursosLocales([recurso]);
            onRecursoAprobado?.();
          }}
        />
      )}

      {recursoEnVistaPrevia?.origen === 'nativo' && creacionQuizNativaHabilitada && (
        <VistaPreviaQuizNativo key={recursoEnVistaPrevia.id} recurso={recursoEnVistaPrevia}
          leer={bibliotecaService.obtenerPreguntasPreviewQuizNativo} onCerrar={() => setRecursoEnVistaPrevia(null)} />
      )}
      {recursoEnVistaPrevia && recursoEnVistaPrevia.origen !== 'nativo' && (
        <MaterialPreviewModal
          asignacion={construirAsignacionPreview(recursoEnVistaPrevia)}
          onCerrar={() => setRecursoEnVistaPrevia(null)}
          modoVistaPrevia
        />
      )}

      {recursoReporteVisualizacion && (
        <ReporteVisualizacionVideo
          tenantId={tenantId}
          recursoId={recursoReporteVisualizacion.id}
          tituloRecurso={recursoReporteVisualizacion.tituloVisible || recursoReporteVisualizacion.nombre}
          onCerrar={() => setRecursoReporteVisualizacion(null)}
        />
      )}

      <ModalClasificarVideo
        abierto={modalVideoDirectoAbierto}
        onCerrar={() => setModalVideoDirectoAbierto(false)}
        onGuardar={guardarVideoDirecto}
      />
    </section>
  );
};

export default BibliotecaView;
