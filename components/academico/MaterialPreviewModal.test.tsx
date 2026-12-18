import React from 'react';
import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MaterialPreviewModal from './MaterialPreviewModal';
import { quizEvaluationService } from '../../servicios/academico/quizEvaluationService';

jest.mock('../../servicios/academico/quizEvaluationService', () => ({
  quizEvaluationService: {
    saveDraft: jest.fn().mockResolvedValue(undefined),
    getAttemptState: jest.fn().mockResolvedValue({ attemptsUsed: 0, attempt: null }),
    submitAttempt: jest.fn().mockResolvedValue({ score: 1, maxScore: 1, pendingGrading: false }),
  },
}));
import type { AsignacionCentroEstudios } from '../../models/academico/asignacionService.types';
import { progresoRepository } from '../../servicios/academico/progresoRepository';

const asignacion: AsignacionCentroEstudios = {
  id: 'a1',
  tenantId: 'tenant-1',
  recursoId: 'r1',
  titulo: 'Quiz: seguridad y conducta',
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
  estadoProgreso: 'en_progreso',
  porcentajeProgreso: 45,
  urgencia: 'alta',
};

describe('MaterialPreviewModal', () => {
  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
    Object.defineProperty(crypto, 'randomUUID', {
      configurable: true, value: () => '123e4567-e89b-42d3-a456-426614174000',
    });
    // jsdom no implementa URL.createObjectURL/revokeObjectURL -- el flujo de blob
    // autenticado del proxy los necesita para armar la URL local del <video>/<img>.
    URL.createObjectURL = jest.fn().mockReturnValue('blob:mock-url');
    URL.revokeObjectURL = jest.fn();
  });

  const crearRepositoryMock = () => ({
    leerQuiz: jest.fn().mockResolvedValue(null),
    guardarQuiz: jest.fn().mockResolvedValue(undefined),
    leerSync: jest.fn().mockResolvedValue(null),
    guardarSync: jest.fn().mockResolvedValue(undefined),
    aplicarAAsignaciones: jest.fn((asignaciones) => asignaciones),
  });

  const preguntasQuizMock = [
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

  const crearQuizServiceMock = () => ({
    obtenerQuiz: jest.fn().mockResolvedValue(preguntasQuizMock),
  });

  it('el estudiante usa la lectura sanitizada con tenant, quiz, asignación y estudiante, sin fallback raw', async () => {
    const obtenerQuiz = jest.fn().mockResolvedValue(preguntasQuizMock);
    const obtenerQuizParaEstudiante = jest.fn().mockResolvedValue([
      { id: 'seguridad-1', type: 'multiple-choice', enunciado: preguntasQuizMock[0].enunciado, opciones: preguntasQuizMock[0].opciones, points: 1 },
    ]);

    render(<MaterialPreviewModal
      asignacion={asignacion}
      onCerrar={jest.fn()}
      estudianteId="est-1"
      quizService={{ obtenerQuiz, obtenerQuizParaEstudiante }}
    />);

    expect(await screen.findByText(/quiz interactivo/i)).toBeInTheDocument();
    expect(obtenerQuizParaEstudiante).toHaveBeenCalledWith({
      tenantId: 'tenant-1', quizId: 'r1', assignmentId: 'a1', studentId: 'est-1',
    });
    expect(obtenerQuiz).not.toHaveBeenCalled();
    const opcion = await screen.findByRole('radio', { name: /saludar, escuchar instrucciones/i });
    await userEvent.click(opcion);
    await userEvent.click(screen.getByRole('button', { name: /enviar respuestas/i }));
    expect(await screen.findByText(/quiz aprobado/i)).toBeInTheDocument();
  });

  it.each([
    ['no student', asignacion, undefined],
    ['no assignment', { ...asignacion, id: '' }, 'est-1'],
    ['no quiz', { ...asignacion, recursoId: undefined }, 'est-1'],
    ['no tenant', { ...asignacion, tenantId: '' }, 'est-1'],
  ] as const)('fails closed with %s', async (_, assignment, studentId) => {
    const quizService = { ...crearQuizServiceMock(), obtenerQuizParaEstudiante: jest.fn().mockResolvedValue(null) };
    render(<MaterialPreviewModal asignacion={assignment} onCerrar={jest.fn()} estudianteId={studentId} quizService={quizService} />);
    expect(await screen.findByText(/no se pudo cargar el material/i)).toBeInTheDocument();
    expect(quizService.obtenerQuiz).not.toHaveBeenCalled();
    expect(quizService.obtenerQuizParaEstudiante).not.toHaveBeenCalled();
  });

  it('does not fall back to raw when the student reader is unavailable', async () => {
    const quizService = crearQuizServiceMock();
    render(<MaterialPreviewModal asignacion={asignacion} onCerrar={jest.fn()} estudianteId="est-1" quizService={quizService} />);
    expect(await screen.findByText(/no se pudo cargar el material/i)).toBeInTheDocument();
    expect(quizService.obtenerQuiz).not.toHaveBeenCalled();
  });

  it('renderiza quiz cuando el recurso es evaluación', async () => {
    render(<MaterialPreviewModal asignacion={asignacion} onCerrar={jest.fn()} quizService={crearQuizServiceMock()} modoVistaPrevia />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByText(/quiz interactivo/i)).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: /quiz: seguridad y conducta/i })).toHaveLength(2);
    expect(screen.getByText('45%')).toBeInTheDocument();
  });

  it('vista previa de admin (modoVistaPrevia): quiz vacío avisa que faltan preguntas por configurar', async () => {
    const quizService = { obtenerQuiz: jest.fn().mockResolvedValue(null), obtenerQuizParaEstudiante: jest.fn() };
    render(<MaterialPreviewModal asignacion={asignacion} onCerrar={jest.fn()} quizService={quizService} modoVistaPrevia />);

    expect(await screen.findByText(/todavía no tiene preguntas configuradas/i)).toBeInTheDocument();
    expect(screen.queryByText(/quiz interactivo/i)).not.toBeInTheDocument();
  });

  it('estudiante: quiz vacío (carga OK, sin preguntas) muestra "material ya no está disponible", NO el aviso de staff', async () => {
    const quizService = { obtenerQuiz: jest.fn(), obtenerQuizParaEstudiante: jest.fn().mockResolvedValue(null) };
    render(<MaterialPreviewModal asignacion={asignacion} onCerrar={jest.fn()} quizService={quizService} estudianteId="est-1" />);

    expect(await screen.findByText(/material ya no está disponible/i)).toBeInTheDocument();
    // El estudiante NO ve el mensaje orientado al staff.
    expect(screen.queryByText(/cargarlas desde la Biblioteca/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/quiz interactivo/i)).not.toBeInTheDocument();
  });

  it('fallo de carga (red): NO dice "sin preguntas" -- muestra error con boton Reintentar que recarga', async () => {
    // El bug que arregla: antes el catch dejaba preguntas=null, indistinguible de "sin
    // preguntas", y el alumno veia "no hay preguntas" cuando en realidad fallo la red.
    const obtenerQuizParaEstudiante = jest.fn()
      .mockRejectedValueOnce(new Error('network'))   // primer intento: falla
      .mockResolvedValueOnce(preguntasQuizMock);     // reintento: ahora si carga
    render(<MaterialPreviewModal asignacion={asignacion} onCerrar={jest.fn()} quizService={{ obtenerQuiz: jest.fn(), obtenerQuizParaEstudiante }} estudianteId="est-1" />);

    expect(await screen.findByText(/no se pudo cargar el material/i)).toBeInTheDocument();
    // No debe mentir con el mensaje de "sin preguntas".
    expect(screen.queryByText(/no está disponible/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/no tiene preguntas configuradas/i)).not.toBeInTheDocument();

    // Reintentar recarga de verdad y aparece el quiz.
    await userEvent.click(screen.getByRole('button', { name: /reintentar/i }));
    expect(await screen.findByText(/quiz interactivo/i)).toBeInTheDocument();
    expect(obtenerQuizParaEstudiante).toHaveBeenCalledTimes(2);
  });

  it('renderiza visor PDF para material no evaluativo', () => {
    render(<MaterialPreviewModal asignacion={{ ...asignacion, uso: 'estudio', titulo: 'Material base' }} onCerrar={jest.fn()} />);

    expect(screen.getByText(/visor pdf/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /marcar pagina actual como vista/i })).toBeInTheDocument();
  });

  it('carga progreso guardado al abrir material no evaluativo', async () => {
    const leerSync = jest.spyOn(progresoRepository, 'leerSync').mockReturnValue({
      paginasVistas: [1, 2],
      segundosUnicos: [],
    });

    render(<MaterialPreviewModal asignacion={{ ...asignacion, uso: 'estudio', titulo: 'Material base' }} onCerrar={jest.fn()} />);

    expect(await screen.findByText(/paginas registradas: 2\/3/i)).toBeInTheDocument();
    expect(leerSync).toHaveBeenCalledWith('tenant-1', 'a1');

    leerSync.mockRestore();
  });

  it('solo cierra con el botón de cerrar', async () => {
    const user = userEvent.setup();
    const onCerrar = jest.fn();
    render(<MaterialPreviewModal asignacion={asignacion} onCerrar={onCerrar} />);

    await user.click(screen.getByLabelText(/cerrar material/i));

    expect(onCerrar).toHaveBeenCalledTimes(1);
  });

  it('lets staff preview an open response without reading or writing attempts', async () => {
    const repository = crearRepositoryMock();
    const quizService = {
      obtenerQuiz: jest.fn().mockResolvedValue([
        { id: 'open', type: 'open-ended', enunciado: 'Describe la práctica', opciones: [], points: 2 },
      ]),
      obtenerQuizParaEstudiante: jest.fn(),
    };
    render(<MaterialPreviewModal asignacion={asignacion} onCerrar={jest.fn()} repository={repository}
      quizService={quizService} estudianteId="est-1" modoVistaPrevia />);
    const response = await screen.findByRole('textbox', { name: 'Describe la práctica' });
    await userEvent.type(response, 'Una respuesta de prueba');
    expect(response).toHaveValue('Una respuesta de prueba');
    expect(screen.getByRole('button', { name: /enviar respuestas/i })).toBeDisabled();
    expect(quizService.obtenerQuiz).toHaveBeenCalledWith('tenant-1', 'r1');
    expect(quizService.obtenerQuizParaEstudiante).not.toHaveBeenCalled();
    expect(repository.leerQuiz).not.toHaveBeenCalled();
    expect(repository.guardarQuiz).not.toHaveBeenCalled();
    expect(quizEvaluationService.getAttemptState).not.toHaveBeenCalled();
    expect(quizEvaluationService.submitAttempt).not.toHaveBeenCalled();
  });

  it('guarda avance PDF en el repositorio inyectado al sincronizar', async () => {
    const user = userEvent.setup();
    const repository = crearRepositoryMock();
    render(
      <MaterialPreviewModal
        asignacion={{ ...asignacion, uso: 'estudio', titulo: 'Material base' }}
        onCerrar={jest.fn()}
        repository={repository}
      />
    );

    await user.click(screen.getByRole('button', { name: /marcar pagina actual como vista/i }));
    await user.click(screen.getByRole('button', { name: /sincronizar avance/i }));

    expect(repository.guardarSync).toHaveBeenCalledWith('tenant-1', 'a1', expect.objectContaining({
      paginasVistas: [1],
      segundosUnicos: [],
    }));
  });

  it('solicita URL temporal segura para material Drive no evaluativo', async () => {
    const driveService = {
      obtenerUrlTemporal: jest.fn().mockResolvedValue({
        ok: true,
        url: 'https://drive-temporal.test/file',
        fileName: 'Material base.pdf',
        mimeType: 'application/pdf',
        expiresAt: '2026-06-28T12:15:00.000Z',
      }),
      obtenerBlobProtegido: jest.fn().mockResolvedValue(new Blob(['contenido'], { type: 'application/pdf' })),
    };

    render(
      <MaterialPreviewModal
        asignacion={{
          ...asignacion,
          uso: 'estudio',
          titulo: 'Material base',
          externalFileId: 'drive-file-real',
        }}
        onCerrar={jest.fn()}
        driveService={driveService as any}
      />
    );

    expect(await screen.findByText(/acceso seguro listo/i)).toBeInTheDocument();
    expect(driveService.obtenerUrlTemporal).toHaveBeenCalledWith('tenant-1', 'a1', 'drive-file-real');
    expect(driveService.obtenerBlobProtegido).toHaveBeenCalledWith('https://drive-temporal.test/file');
  });

  it('en modoVistaPrevia usa obtenerUrlTemporalRecurso (recursoId) en vez de obtenerUrlTemporal (asignacion real)', async () => {
    const driveService = {
      obtenerUrlTemporal: jest.fn(),
      obtenerUrlTemporalRecurso: jest.fn().mockResolvedValue({
        ok: true,
        url: 'https://drive-temporal.test/preview-file',
        fileName: 'Material base.pdf',
        mimeType: 'application/pdf',
        expiresAt: '2026-06-28T12:15:00.000Z',
      }),
      obtenerBlobProtegido: jest.fn().mockResolvedValue(new Blob(['contenido'], { type: 'application/pdf' })),
    };

    render(
      <MaterialPreviewModal
        asignacion={{
          ...asignacion,
          uso: 'estudio',
          titulo: 'Material base',
          recursoId: 'recurso-preview-1',
          externalFileId: 'drive-file-real',
        }}
        onCerrar={jest.fn()}
        driveService={driveService as any}
        modoVistaPrevia
      />
    );

    expect(await screen.findByText(/acceso seguro listo/i)).toBeInTheDocument();
    expect(driveService.obtenerUrlTemporalRecurso).toHaveBeenCalledWith('tenant-1', 'recurso-preview-1');
    expect(driveService.obtenerUrlTemporal).not.toHaveBeenCalled();
  });

  it('reproduce una imagen usando el blob autenticado del proxy, no la URL cruda (bloqueada por CORS)', async () => {
    const blobImagen = new Blob(['fake-image-bytes'], { type: 'image/png' });
    const driveService = {
      obtenerUrlTemporal: jest.fn().mockResolvedValue({
        ok: true,
        url: 'https://us-central1-tudojang.cloudfunctions.net/proxyDriveMedia?tenantId=tenant-1&fileId=f1&asignacionId=a1',
        fileName: 'foto.png',
        mimeType: 'image/png',
        expiresAt: '2026-06-28T12:15:00.000Z',
      }),
      obtenerBlobProtegido: jest.fn().mockResolvedValue(blobImagen),
    };

    render(
      <MaterialPreviewModal
        asignacion={{
          ...asignacion,
          uso: 'estudio',
          titulo: 'foto.png',
          externalFileId: 'drive-file-real',
        }}
        onCerrar={jest.fn()}
        driveService={driveService as any}
      />
    );

    const img = await screen.findByAltText('foto.png');
    expect(img).toHaveAttribute('src', 'blob:mock-url');
    expect(driveService.obtenerBlobProtegido).toHaveBeenCalledWith(
      'https://us-central1-tudojang.cloudfunctions.net/proxyDriveMedia?tenantId=tenant-1&fileId=f1&asignacionId=a1'
    );
  });

  it('reproduce video usando el blob autenticado del proxy, no la URL cruda (bloqueada por CORS)', async () => {
    const blobVideo = new Blob(['fake-video-bytes'], { type: 'video/mp4' });
    const driveService = {
      obtenerUrlTemporal: jest.fn().mockResolvedValue({
        ok: true,
        url: 'https://us-central1-tudojang.cloudfunctions.net/proxyDriveMedia?tenantId=tenant-1&fileId=f1&asignacionId=a1',
        fileName: 'clase.mp4',
        mimeType: 'video/mp4',
        expiresAt: '2026-06-28T12:15:00.000Z',
      }),
      obtenerBlobProtegido: jest.fn().mockResolvedValue(blobVideo),
    };

    render(
      <MaterialPreviewModal
        asignacion={{
          ...asignacion,
          uso: 'estudio',
          titulo: 'clase.mp4',
          externalFileId: 'drive-file-real',
        }}
        onCerrar={jest.fn()}
        driveService={driveService as any}
      />
    );

    const video = await screen.findByLabelText(/video clase\.mp4/i);
    expect(video).toHaveAttribute('src', 'blob:mock-url');
  });

  describe('material de video con youtubeVideoId (reemplazo de Drive por YouTube)', () => {
    class FakeYoutubePlayer {
      static instancias: FakeYoutubePlayer[] = [];
      currentTime = 0;
      duration = 90;
      events: any;

      constructor(_elementId: string, config: any) {
        this.events = config.events;
        FakeYoutubePlayer.instancias.push(this);
        Promise.resolve().then(() => this.events?.onReady?.());
      }

      getCurrentTime() { return this.currentTime; }
      getDuration() { return this.duration; }
      destroy() {}

      dispararEstado(estado: number) {
        this.events?.onStateChange?.({ data: estado });
      }
    }

    const YT_PLAYER_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2 };

    beforeEach(() => {
      FakeYoutubePlayer.instancias = [];
      (window as any).YT = { Player: FakeYoutubePlayer, PlayerState: YT_PLAYER_STATE };
    });

    afterEach(() => {
      delete (window as any).YT;
    });

    it('usa el reproductor de YouTube y NO pide acceso temporal de Drive (elimina el costo de proxyDriveMedia)', async () => {
      const driveService = {
        obtenerUrlTemporal: jest.fn(),
        obtenerBlobProtegido: jest.fn(),
      };

      render(
        <MaterialPreviewModal
          asignacion={{
            ...asignacion,
            uso: 'estudio',
            titulo: 'clase-fundamentos.mp4',
            externalFileId: 'drive-file-real',
            youtubeVideoId: 'dQw4w9WgXcQ',
          }}
          onCerrar={jest.fn()}
          driveService={driveService as any}
        />
      );

      expect(await screen.findByLabelText(/reproductor de youtube/i)).toBeInTheDocument();
      expect(driveService.obtenerUrlTemporal).not.toHaveBeenCalled();
      expect(driveService.obtenerBlobProtegido).not.toHaveBeenCalled();
      expect(screen.queryByLabelText(/^video clase/i)).not.toBeInTheDocument();
    });

    it('resuelve y reproduce video de YouTube aunque el título NO tenga extensión .mp4 (ej. "VIDEO TUTOR")', async () => {
      const driveService = {
        obtenerUrlTemporal: jest.fn(),
        obtenerBlobProtegido: jest.fn(),
      };

      render(
        <MaterialPreviewModal
          asignacion={{
            ...asignacion,
            uso: 'estudio',
            titulo: 'VIDEO TUTOR',
            youtubeVideoId: 'c5fIxtJH2Q',
          }}
          onCerrar={jest.fn()}
          driveService={driveService as any}
        />
      );

      // Debe montar YoutubePlayer y NO el Visor PDF
      expect(await screen.findByLabelText(/reproductor de youtube/i)).toBeInTheDocument();
      expect(screen.queryByText(/visor pdf/i)).not.toBeInTheDocument();
      expect(screen.getByText(/video de estudio/i)).toBeInTheDocument();
    });

    it('registra la visualizacion en visualizacionRepository (tenant, recurso, alumno) al pausar', async () => {
      const registrarSync = jest.fn().mockResolvedValue(undefined);
      const visualizacionRepository = { registrarSync } as any;

      render(
        <MaterialPreviewModal
          asignacion={{
            ...asignacion,
            uso: 'estudio',
            titulo: 'clase-fundamentos.mp4',
            recursoId: 'recurso-yt-1',
            youtubeVideoId: 'dQw4w9WgXcQ',
          }}
          onCerrar={jest.fn()}
          visualizacionRepository={visualizacionRepository}
          estudianteId="est-1"
          estudianteNombre="Juan Perez"
        />
      );

      await screen.findByLabelText(/reproductor de youtube/i);
      await act(async () => {
        await Promise.resolve();
      });

      const player = FakeYoutubePlayer.instancias[0];
      player.currentTime = 45;
      player.duration = 90;

      act(() => { player.dispararEstado(YT_PLAYER_STATE.PLAYING); });
      act(() => { player.dispararEstado(YT_PLAYER_STATE.PAUSED); });

      await waitFor(() => {
        expect(registrarSync).toHaveBeenCalledWith(
          'tenant-1',
          'recurso-yt-1',
          'est-1',
          expect.objectContaining({
            estudianteNombre: 'Juan Perez',
            posicionSegundos: 45,
            duracionSegundos: 90,
            nuevoInicio: true,
          }),
        );
      });
    });

    it('sigue usando VideoPlayer + Drive para material de video SIN youtubeVideoId (compatibilidad hacia atras)', async () => {
      const blobVideo = new Blob(['fake-video-bytes'], { type: 'video/mp4' });
      const driveService = {
        obtenerUrlTemporal: jest.fn().mockResolvedValue({
          ok: true,
          url: 'https://us-central1-tudojang.cloudfunctions.net/proxyDriveMedia?tenantId=tenant-1&fileId=f1&asignacionId=a1',
          fileName: 'clase-vieja.mp4',
          mimeType: 'video/mp4',
          expiresAt: '2026-06-28T12:15:00.000Z',
        }),
        obtenerBlobProtegido: jest.fn().mockResolvedValue(blobVideo),
      };

      render(
        <MaterialPreviewModal
          asignacion={{
            ...asignacion,
            uso: 'estudio',
            titulo: 'clase-vieja.mp4',
            externalFileId: 'drive-file-real',
          }}
          onCerrar={jest.fn()}
          driveService={driveService as any}
        />
      );

      expect(await screen.findByLabelText(/video clase-vieja\.mp4/i)).toBeInTheDocument();
      expect(driveService.obtenerUrlTemporal).toHaveBeenCalled();
      expect(screen.queryByLabelText(/reproductor de youtube/i)).not.toBeInTheDocument();
    });

    it('renderiza visor embebido interactivo para presentaciones sin usar blobUrl descargable', async () => {
      const driveService = {
        obtenerUrlTemporal: jest.fn().mockResolvedValue({
          url: 'https://proxy.example/file.pptx',
          fileName: 'Presentacion.pptx',
          mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          expiresAt: '2026-06-28T12:15:00.000Z',
        }),
        obtenerBlobProtegido: jest.fn(),
      };

      render(
        <MaterialPreviewModal
          asignacion={{
            ...asignacion,
            uso: 'estudio',
            titulo: 'Presentacion.pptx',
            externalFileId: 'drive-slides-123',
          }}
          onCerrar={jest.fn()}
          driveService={driveService as any}
        />
      );

      // Debe renderizar el iframe con la URL embebida de Google Drive / Docs viewer, NO con blob:
      const iframe = await screen.findByTitle('Presentacion.pptx');
      expect(iframe).toBeInTheDocument();
      expect(iframe.getAttribute('src')).toMatch(/drive\.google\.com\/file\/d\/drive-slides-123\/preview|docs\.google\.com\/viewer/);
      expect(iframe.getAttribute('src')).not.toContain('blob:');
      // No debió llamar a obtenerBlobProtegido que forzaba la descarga binaria
      expect(driveService.obtenerBlobProtegido).not.toHaveBeenCalled();
    });
  });

  it('muestra error controlado si el archivo Drive fue eliminado', async () => {
    const driveService = {
      obtenerUrlTemporal: jest.fn().mockRejectedValue(
        Object.assign(new Error('El archivo ya no existe en Google Drive'), { code: 'not-found' }),
      ),
    };

    render(
      <MaterialPreviewModal
        asignacion={{
          ...asignacion,
          uso: 'estudio',
          titulo: 'Material base',
          externalFileId: 'drive-file-eliminado',
        }}
        onCerrar={jest.fn()}
        driveService={driveService as any}
      />
    );

    expect(await screen.findByText(/archivo de drive no disponible/i)).toBeInTheDocument();
  });

  it('permite alternar pantalla completa para maximizar el área de estudio', async () => {
    const user = userEvent.setup();
    render(<MaterialPreviewModal asignacion={asignacion} onCerrar={jest.fn()} />);

    const botonFullscreen = screen.getByRole('button', { name: /pantalla completa/i });
    expect(botonFullscreen).toBeInTheDocument();

    await user.click(botonFullscreen);
    expect(screen.getByRole('button', { name: /salir de pantalla completa/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /salir de pantalla completa/i }));
    expect(screen.getByRole('button', { name: /pantalla completa/i })).toBeInTheDocument();
  });

  it('incluye escudo protector sobre el visor de presentaciones para bloquear apertura/compartir externa', async () => {
    const driveService = {
      obtenerUrlTemporal: jest.fn().mockResolvedValue({
        url: 'https://proxy.example/file.pptx',
        fileName: 'Presentacion.pptx',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        expiresAt: '2026-06-28T12:15:00.000Z',
      }),
      obtenerBlobProtegido: jest.fn(),
    };

    render(
      <MaterialPreviewModal
        asignacion={{
          ...asignacion,
          uso: 'estudio',
          titulo: 'Presentacion.pptx',
          externalFileId: 'drive-slides-123',
        }}
        onCerrar={jest.fn()}
        driveService={driveService as any}
      />
    );

    expect(await screen.findByTitle('Vista académica protegida')).toBeInTheDocument();
  });

  it('aplica clases de proporción amplia 16:9 en desktop para presentaciones', async () => {
    const driveService = {
      obtenerUrlTemporal: jest.fn().mockResolvedValue({
        url: 'https://proxy.example/file.pptx',
        fileName: 'Presentacion.pptx',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        expiresAt: '2026-06-28T12:15:00.000Z',
      }),
      obtenerBlobProtegido: jest.fn(),
    };

    render(
      <MaterialPreviewModal
        asignacion={{
          ...asignacion,
          uso: 'estudio',
          titulo: 'Presentacion.pptx',
          externalFileId: 'drive-slides-123',
        }}
        onCerrar={jest.fn()}
        driveService={driveService as any}
      />
    );

    const dialog = screen.getByRole('dialog');
    const modalBox = dialog.firstElementChild;
    expect(modalBox).toHaveClass('sm:h-[88vh]');
    expect(modalBox).toHaveClass('sm:max-w-5xl');
  });
});
