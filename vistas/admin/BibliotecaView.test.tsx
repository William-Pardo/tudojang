/// <reference types="@testing-library/jest-dom" />
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BibliotecaView from './BibliotecaView';
import { clearMockRecursos, getMockRecursos, bibliotecaService as defaultBibliotecaService } from '../../servicios/academico/bibliotecaService';

import '@testing-library/jest-dom';
jest.setTimeout(15000);

declare global {
  namespace jest {
    interface Matchers<R, T = {}> {
      toBeInTheDocument(): R;
      toBeGreaterThan(expected: number): R;
    }
  }
}

jest.mock('../../context/NotificacionContext', () => ({
  useNotificacion: () => ({
    mostrarNotificacion: jest.fn(),
  }),
}));

describe('BibliotecaView', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.location.hash = '';
    clearMockRecursos();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.VITE_NATIVE_QUIZ_AUTHORING;
  });

  it('muestra el pipeline de Drive desconectado sin datos demo', () => {
    render(<BibliotecaView />);

    expect(screen.getByText(/paso 1/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /conectar drive/i })).toBeInTheDocument();
    expect(screen.getByText(/cuenta drive:/i)).toBeInTheDocument();
    expect(screen.getByText(/sin cuenta conectada/i)).toBeInTheDocument();
    expect(screen.getByText(/selecciona una carpeta/i)).toBeInTheDocument();
    expect(screen.queryByText(/modo demo/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/sin consumo de ia/i)).not.toBeInTheDocument();
  });

  it('oculta la creación nativa por defecto y la habilita solo con el flag exacto', () => {
    delete process.env.VITE_NATIVE_QUIZ_AUTHORING;
    const { rerender } = render(<BibliotecaView />);
    expect(screen.queryByRole('button', { name: 'Crear quiz' })).not.toBeInTheDocument();

    process.env.VITE_NATIVE_QUIZ_AUTHORING = 'TRUE';
    rerender(<BibliotecaView />);
    expect(screen.queryByRole('button', { name: 'Crear quiz' })).not.toBeInTheDocument();

    process.env.VITE_NATIVE_QUIZ_AUTHORING = 'true';
    rerender(<BibliotecaView />);
    expect(screen.getByRole('button', { name: 'Crear quiz' })).toBeInTheDocument();
  });

  it.each([undefined, 'true'])('respects native quiz rollout (%s) and previews mixed questions read-only', async (flag) => {
    if (flag) process.env.VITE_NATIVE_QUIZ_AUTHORING = flag;
    const native = {
      id: 'native-1', tenantId: 'tenant-real', origen: 'nativo', nombre: 'Guardia',
      estado: 'aprobado', ficha: { tipo: 'quiz', disciplina: 'Taekwondo', usos: ['evaluacion'] },
    };
    const listar = jest.fn().mockResolvedValue([native]);
    const leer = jest.fn().mockResolvedValue([
      { id: 'open', type: 'open-ended', enunciado: 'Explica la guardia.', points: 3, opciones: [] },
      { id: 'choice', type: 'multiple-choice', enunciado: 'Elige una posición.', points: 1, opciones: ['Alta', 'Baja'] },
    ]);
    render(<BibliotecaView tenantId="tenant-real" bibliotecaService={{
      ...defaultBibliotecaService, listarRecursosAprobados: listar, obtenerPreguntasPreviewQuizNativo: leer,
    }} />);
    await waitFor(() => expect(listar).toHaveBeenCalledWith(...(flag ? ['tenant-real', true] : ['tenant-real'])));
    if (!flag) {
      await waitFor(() => expect(screen.queryByText('Guardia')).not.toBeInTheDocument());
      expect(leer).not.toHaveBeenCalled();
      return;
    }

    const invoker = await screen.findByRole('button', { name: 'Vista previa de Guardia' });
    await userEvent.click(invoker);
    await screen.findByRole('dialog');
    const close = screen.getByRole('button', { name: 'Cerrar' });
    expect(close).toHaveFocus();
    expect(await screen.findByText('Explica la guardia.')).toBeInTheDocument();
    expect(screen.getByText('Respuesta abierta')).toBeInTheDocument();
    expect(screen.getByText('Alta')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /editar preguntas|eliminar guardia|enviar/i })).not.toBeInTheDocument();
    await userEvent.tab();
    expect(invoker).not.toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(close).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(invoker).toHaveFocus();
    expect(leer).toHaveBeenCalledWith('tenant-real', 'native-1');
  });

  it('renderiza explorador de Drive y permite importar, clasificar y aprobar un recurso en un paso', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    window.localStorage.setItem('tudojang:driveFolder:tenant-real', 'folder-root');
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        {
          id: 'file-demo-1',
          name: 'Fundamentos tecnicos.pdf',
          mimeType: 'application/pdf',
        },
      ]),
    };

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-real" />);

    expect(screen.getByRole('heading', { name: /conectar drive/i })).toBeInTheDocument();
    expect(screen.getByText(/2\. archivos detectados/i)).toBeInTheDocument();
    expect((await screen.findAllByText(/Fundamentos tecnicos.pdf/i)).length).toBeGreaterThan(0);

    // Click sobre el borrador abre el modal de clasificacion
    await user.click(screen.getByRole('button', { name: /clasificar fundamentos tecnicos.pdf/i }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /clasificar recurso/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retirar fundamentos tecnicos.pdf/i })).not.toBeInTheDocument();

    // Guardar la clasificacion con titulo visible lo aprueba directamente
    await user.type(screen.getByLabelText(/t[íi]tulo visible/i), 'Fundamentos nivel 1');
    await user.click(screen.getByRole('button', { name: /guardar clasificaci/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(await screen.findByRole('button', { name: /retirar fundamentos tecnicos.pdf/i })).toBeInTheDocument();
    expect(getMockRecursos()[0]?.estado).toBe('aprobado');
    expect(getMockRecursos()[0]?.tituloVisible).toBe('Fundamentos nivel 1');
  });

  it('muestra "Editar preguntas" solo para recursos clasificados como quiz y abre el editor', async () => {
    const user = userEvent.setup();
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        { id: 'file-quiz-1', name: 'Evaluacion cinturon amarillo.pdf', mimeType: 'application/pdf' },
      ]),
    };
    window.localStorage.setItem('tudojang:driveConnection:tenant-quiz', 'conn-1');
    window.localStorage.setItem('tudojang:driveFolder:tenant-quiz', 'folder-root');

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-quiz" usuarioId="admin-quiz" />);

    await user.click(await screen.findByRole('button', { name: /clasificar evaluacion cinturon amarillo.pdf/i }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    // Sin clasificar como quiz todavia -> no debe verse el boton de editar preguntas
    expect(screen.queryByRole('button', { name: /editar preguntas/i })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/tipo de recurso/i), 'quiz');
    await user.click(screen.getByRole('button', { name: /guardar clasificaci/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const botonEditarPreguntas = await screen.findByRole('button', { name: /editar preguntas de evaluacion cinturon amarillo.pdf/i });
    await user.click(botonEditarPreguntas);

    const dialogoQuiz = await screen.findByRole('dialog');
    expect(dialogoQuiz).toHaveTextContent(/banco de preguntas/i);
  });

  it('el boton "Vista previa" abre MaterialPreviewModal en modoVistaPrevia para un recurso aprobado', async () => {
    const user = userEvent.setup();
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        { id: 'file-preview-1', name: 'Manual tecnico.pdf', mimeType: 'application/pdf' },
      ]),
    };
    window.localStorage.setItem('tudojang:driveConnection:tenant-preview', 'conn-1');
    window.localStorage.setItem('tudojang:driveFolder:tenant-preview', 'folder-root');

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-preview" usuarioId="admin-preview" />);

    await user.click(await screen.findByRole('button', { name: /clasificar manual tecnico.pdf/i }));
    await user.click(screen.getByRole('button', { name: /guardar clasificaci/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const botonVistaPrevia = await screen.findByRole('button', { name: /vista previa de manual tecnico.pdf/i });
    await user.click(botonVistaPrevia);

    const dialogoPreview = await screen.findByRole('dialog');
    expect(dialogoPreview).toHaveTextContent(/vista previa del recurso/i);
    expect(dialogoPreview).toHaveTextContent(/manual tecnico.pdf/i);
  });

  it('inicia la conexion OAuth de Google Drive desde Biblioteca academica', async () => {
    const user = userEvent.setup();
    const navegarOAuth = jest.fn();
    const driveService = {
      iniciarConexionOAuth: jest.fn().mockResolvedValue('https://accounts.google.com/oauth-drive'),
    };

    render(<BibliotecaView driveService={driveService as any} navegarOAuth={navegarOAuth} tenantId="tenant-real" />);

    await user.click(screen.getByRole('button', { name: /conectar google drive/i }));

    expect(driveService.iniciarConexionOAuth).toHaveBeenCalledWith('tenant-real', expect.any(String));
    expect(window.localStorage.getItem('tudojang:driveOAuthReturnPath')).toBe('/centro-estudios');
    expect(navegarOAuth).toHaveBeenCalledWith('https://accounts.google.com/oauth-drive');
  });

  it('no procesa el callback OAuth localmente para evitar reutilizar el code', async () => {
    window.location.hash = '#/centro-estudios?code=oauth-code-123';
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn().mockResolvedValue({ ok: true, connectionId: 'conn-123' }),
    };

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-real" />);

    expect(screen.getByText(/^Desconectada$/i)).toBeInTheDocument();
    expect(driveService.procesarCallbackOAuth).not.toHaveBeenCalled();

    window.location.hash = '';
  });

  it('muestra conectado cuando el callback OAuth fue procesado por el manejador global', async () => {
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn(),
    };

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-real" />);

    await screen.findByText(/^Conectada$/i);
    expect(screen.getByText(/falta seleccionar carpeta/i)).toBeInTheDocument();
    expect(screen.queryByText(/Fundamentos tecnicos.pdf/i)).not.toBeInTheDocument();
    expect(screen.getByText(/cuenta conectada .* falta carpeta/i)).toBeInTheDocument();
    expect(driveService.procesarCallbackOAuth).not.toHaveBeenCalled();
  });

  it('simplifica la UX Drive con accion principal unica y selector visual de carpeta', async () => {
    const { unmount } = render(<BibliotecaView tenantId="tenant-real" />);

    expect(screen.getByRole('button', { name: /conectar google drive/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /desconectar google drive/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/link o id de carpeta drive/i)).not.toBeInTheDocument();
    expect(screen.getByText(/conecta google drive para elegir la carpeta academica/i)).toBeInTheDocument();

    unmount();
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        {
          id: 'folder-real-123',
          name: 'Materiales institucionales',
          mimeType: 'application/vnd.google-apps.folder',
        },
      ]),
    };
    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-real" />);

    expect(await screen.findByRole('button', { name: /desconectar google drive/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /seleccionar carpeta de drive/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reconectar google drive/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/link o id de carpeta drive/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /usar link o id de carpeta/i })).not.toBeInTheDocument();
    expect(await screen.findByText(/seleccionar carpeta drive/i)).toBeInTheDocument();
    expect(await screen.findByText(/materiales institucionales/i)).toBeInTheDocument();
  });

  it('desconecta Google Drive con confirmacion y limpia estado local', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    window.localStorage.setItem('tudojang:driveFolder:tenant-real', 'folder-real');
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([]),
      desconectarDrive: jest.fn().mockResolvedValue({ ok: true, disconnectedCount: 1 }),
    };

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-real" />);

    await user.click(await screen.findByRole('button', { name: /desconectar google drive/i }));

    expect(window.confirm).toHaveBeenCalled();
    expect(driveService.desconectarDrive).toHaveBeenCalledWith('tenant-real');
    expect(window.localStorage.getItem('tudojang:driveConnection:tenant-real')).toBeNull();
    expect(window.localStorage.getItem('tudojang:driveFolder:tenant-real')).toBeNull();
    expect(await screen.findByText(/^Desconectada$/i)).toBeInTheDocument();
    expect(screen.queryByText(/demo sin drive real/i)).not.toBeInTheDocument();
  });

  it('lista automaticamente la carpeta institucional persistida cuando Drive ya esta conectado', async () => {
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    window.localStorage.setItem('tudojang:driveFolder:tenant-real', 'folder-persistida');
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        {
          id: 'file-persistido-1',
          name: 'Plan real persistido.pdf',
          mimeType: 'application/pdf',
        },
      ]),
    };

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-real" />);

    expect((await screen.findAllByText(/plan real persistido.pdf/i)).length).toBeGreaterThan(0);
    expect(driveService.listarCarpetaDrive).toHaveBeenCalledWith('tenant-real', 'folder-persistida');
    expect(screen.getByText(/carpeta activa: folder-persistida/i)).toBeInTheDocument();
    expect(screen.queryByText(/demo sin drive real/i)).not.toBeInTheDocument();
  });

  it('sincroniza la carpeta activa desde Firestore cuando no existe cache local', async () => {
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      obtenerConexionDrive: jest.fn().mockResolvedValue({
        connected: true,
        connectionId: 'conn-firestore-123',
        activeFolderId: 'folder-firestore-123',
        activeFolderName: 'Carpeta Firestore',
        googleAccountEmail: 'drive-admin@example.com',
        status: 'active',
      }),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        {
          id: 'file-firestore-1',
          name: 'Material desde Firestore.pdf',
          mimeType: 'application/pdf',
        },
      ]),
      desconectarDrive: jest.fn(),
      guardarCarpetaActiva: jest.fn(),
    };

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-real" />);

    await screen.findByText(/^Conectada$/i);
    expect(screen.queryByText(/conexion: conn-firestore-123/i)).not.toBeInTheDocument();
    expect(screen.getByText(/drive-admin@example.com/i)).toBeInTheDocument();
    expect(screen.getByText(/carpeta activa: carpeta firestore/i)).toBeInTheDocument();
    expect((await screen.findAllByText(/material desde firestore.pdf/i)).length).toBeGreaterThan(0);
    expect(window.localStorage.getItem('tudojang:driveConnection:tenant-real')).toBe('conn-firestore-123');
    expect(window.localStorage.getItem('tudojang:driveFolder:tenant-real')).toBe('folder-firestore-123');
  });

  it('selecciona carpeta desde Drive y lista archivos reales de la carpeta', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn()
        .mockResolvedValueOnce([
          {
            id: 'folder-real-123',
            name: 'Materiales institucionales',
            mimeType: 'application/vnd.google-apps.folder',
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'file-real-1',
            name: 'Guia real de poomsae.pdf',
            mimeType: 'application/pdf',
            webViewLink: 'https://drive.google.com/file/d/file-real-1/view',
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'file-real-1',
            name: 'Guia real de poomsae.pdf',
            mimeType: 'application/pdf',
            webViewLink: 'https://drive.google.com/file/d/file-real-1/view',
          },
        ]),
      guardarCarpetaActiva: jest.fn().mockResolvedValue({
        ok: true,
        connectionId: 'conn-global-123',
        activeFolderId: 'folder-real-123',
      }),
    };

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-real" />);

    await user.click(await screen.findByRole('button', { name: /materiales institucionales/i }));
    await user.click(await screen.findByRole('button', { name: /usar esta carpeta/i }));

    expect(driveService.listarCarpetaDrive).toHaveBeenCalledWith('tenant-real', 'root');
    expect(driveService.listarCarpetaDrive).toHaveBeenCalledWith('tenant-real', 'folder-real-123');
    expect(driveService.guardarCarpetaActiva).toHaveBeenCalledWith('tenant-real', 'folder-real-123', 'Materiales institucionales');
    expect(window.localStorage.getItem('tudojang:driveFolder:tenant-real')).toBe('folder-real-123');
    expect((await screen.findAllByText(/guia real de poomsae.pdf/i)).length).toBeGreaterThan(0);
  });

  it('cambia de carpeta sin mostrar ventana de confirmacion aunque existan recursos indexados', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    window.localStorage.setItem('tudojang:driveFolder:tenant-real', 'folder-inicial');
    const spyConfirm = jest.spyOn(window, 'confirm');

    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn()
        .mockResolvedValueOnce([
          {
            id: 'folder-nueva',
            name: 'Carpeta Nueva',
            mimeType: 'application/vnd.google-apps.folder',
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'file-nueva-1',
            name: 'Doc en Carpeta Nueva.pdf',
            mimeType: 'application/pdf',
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'file-nueva-1',
            name: 'Doc en Carpeta Nueva.pdf',
            mimeType: 'application/pdf',
          },
        ]),
      guardarCarpetaActiva: jest.fn().mockResolvedValue({ ok: true }),
    };

    render(
      <BibliotecaView
        driveService={driveService as any}
        tenantId="tenant-real"
      />
    );

    // Abrir selector de carpetas
    await user.click(await screen.findByRole('button', { name: /cambiar carpeta/i }));
    await user.click(await screen.findByRole('button', { name: /carpeta nueva/i }));
    await user.click(await screen.findByRole('button', { name: /usar esta carpeta/i }));

    expect(spyConfirm).not.toHaveBeenCalled();
    expect(await screen.findByText(/doc en carpeta nueva.pdf/i)).toBeInTheDocument();
    spyConfirm.mockRestore();
  });

  it('importa un archivo real listado usando tenantId real', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn()
        .mockResolvedValueOnce([
          {
            id: 'file-real-1',
            name: 'Guia real de poomsae.pdf',
            mimeType: 'application/pdf',
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'file-real-1',
            name: 'Guia real de poomsae.pdf',
            mimeType: 'application/pdf',
          },
        ]),
      guardarCarpetaActiva: jest.fn().mockResolvedValue({
        ok: true,
        connectionId: 'conn-global-123',
        activeFolderId: 'root',
      }),
    };
    const bibliotecaService = {
      importFromDrive: jest.fn().mockResolvedValue({
        id: 'rec-real-1',
        tenantId: 'tenant-real',
        proveedor: 'google_drive',
        externalFileId: 'file-real-1',
        nombre: 'Guia real de poomsae.pdf',
        mimeType: 'application/pdf',
        ficha: null,
        estado: 'borrador',
        creadoPorUid: 'admin-real',
        creadoEn: new Date().toISOString(),
        actualizadoEn: new Date().toISOString(),
      }),
      updateFicha: jest.fn(),
      approveRecurso: jest.fn(),
    };

    render(
      <BibliotecaView
        driveService={driveService as any}
        bibliotecaService={bibliotecaService as any}
        tenantId="tenant-real"
        usuarioId="admin-real"
      />,
    );

    await user.click(await screen.findByRole('button', { name: /usar esta carpeta/i }));
    await user.click(await screen.findByRole('button', { name: /clasificar guia real de poomsae.pdf/i }));

    expect(bibliotecaService.importFromDrive).toHaveBeenCalledWith(
      'tenant-real',
      'file-real-1',
      'Guia real de poomsae.pdf',
      'application/pdf',
      'admin-real',
    );

    // El click solo abre el modal: nada de ficha sintetica ni aprobacion automatica
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(bibliotecaService.updateFicha).not.toHaveBeenCalled();
    expect(bibliotecaService.approveRecurso).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/t[íi]tulo visible/i), 'Guia Poomsae Nivel 1');
    await user.click(screen.getByRole('button', { name: /guardar clasificaci/i }));

    await waitFor(() => {
      expect(bibliotecaService.updateFicha).toHaveBeenCalledWith(
        'tenant-real',
        'rec-real-1',
        expect.objectContaining({
          disciplina: 'Taekwondo',
          tipo: 'pdf',
          usos: ['estudio'],
        }),
        'Guia Poomsae Nivel 1',
      );
      expect(bibliotecaService.approveRecurso).toHaveBeenCalledWith('tenant-real', 'rec-real-1', 'admin-real');
    });

    expect(await screen.findByRole('button', { name: /retirar guia real de poomsae.pdf/i })).toBeInTheDocument();
  });

  it('un borrador sin ficha no puede aprobarse directamente: exige clasificarlo primero', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    window.localStorage.setItem('tudojang:driveFolder:tenant-real', 'folder-root');
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        {
          id: 'file-borrador-1',
          name: 'Plan borrador.pdf',
          mimeType: 'application/pdf',
        },
      ]),
    };
    const bibliotecaService = {
      importFromDrive: jest.fn().mockResolvedValue({
        id: 'rec-borrador-1',
        tenantId: 'tenant-real',
        proveedor: 'google_drive',
        externalFileId: 'file-borrador-1',
        nombre: 'Plan borrador.pdf',
        mimeType: 'application/pdf',
        ficha: null,
        estado: 'borrador',
        creadoPorUid: 'admin-real',
        creadoEn: new Date().toISOString(),
        actualizadoEn: new Date().toISOString(),
      }),
      findRecursoIndexado: jest.fn().mockResolvedValue(null),
      updateFicha: jest.fn(),
      approveRecurso: jest.fn(),
      archiveRecurso: jest.fn(),
      listarRecursosAprobados: jest.fn().mockResolvedValue([]),
    };

    render(
      <BibliotecaView
        driveService={driveService as any}
        bibliotecaService={bibliotecaService as any}
        tenantId="tenant-real"
        usuarioId="admin-real"
      />,
    );

    // Cerrar el modal sin guardar deja el recurso en borrador sin ficha
    await user.click(await screen.findByRole('button', { name: /clasificar plan borrador.pdf/i }));
    await user.click(await screen.findByRole('button', { name: /cancelar/i }));

    // Sin clasificar no existe accion de aprobar: solo se ofrece clasificar
    expect(screen.getByRole('button', { name: /clasificar plan borrador.pdf/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /aprobar plan borrador.pdf/i })).not.toBeInTheDocument();
    expect(bibliotecaService.updateFicha).not.toHaveBeenCalled();
    expect(bibliotecaService.approveRecurso).not.toHaveBeenCalled();
  });

  it('lee recursos ya aprobados al cargar y muestra accion de retirar', async () => {
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    window.localStorage.setItem('tudojang:driveFolder:tenant-real', 'folder-root');
    const recursoAprobado = {
      id: 'rec-aprobado-1',
      tenantId: 'tenant-real',
      proveedor: 'google_drive' as const,
      externalFileId: 'file-aprobado-1',
      nombre: 'Material aprobado.pdf',
      mimeType: 'application/pdf',
      ficha: { disciplina: 'Taekwondo', tipo: 'pdf' as const, usos: ['estudio' as const] },
      estado: 'aprobado' as const,
      creadoPorUid: 'admin-real',
      creadoEn: new Date().toISOString(),
      actualizadoEn: new Date().toISOString(),
    };
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        {
          id: 'file-aprobado-1',
          name: 'Material aprobado.pdf',
          mimeType: 'application/pdf',
        },
      ]),
    };
    const bibliotecaService = {
      importFromDrive: jest.fn(),
      findRecursoIndexado: jest.fn(),
      updateFicha: jest.fn(),
      approveRecurso: jest.fn(),
      archiveRecurso: jest.fn(),
      listarRecursosAprobados: jest.fn().mockResolvedValue([recursoAprobado]),
    };

    render(
      <BibliotecaView
        driveService={driveService as any}
        bibliotecaService={bibliotecaService as any}
        tenantId="tenant-real"
        usuarioId="admin-real"
      />,
    );

    expect(await screen.findByRole('button', { name: /retirar material aprobado.pdf/i })).toBeInTheDocument();
    expect(bibliotecaService.listarRecursosAprobados).toHaveBeenCalledWith('tenant-real');
    expect(bibliotecaService.importFromDrive).not.toHaveBeenCalled();
  });

  it('abre clasificacion de un recurso pendiente sin reimportar y lo aprueba directamente al guardar', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    window.localStorage.setItem('tudojang:driveFolder:tenant-real', 'folder-root');
    const recursoPendiente = {
      id: 'rec-pendiente-1',
      tenantId: 'tenant-real',
      proveedor: 'google_drive' as const,
      externalFileId: 'file-pendiente-1',
      nombre: 'Material pendiente.pdf',
      mimeType: 'application/pdf',
      ficha: null,
      estado: 'borrador' as const,
      creadoPorUid: 'admin-real',
      creadoEn: new Date().toISOString(),
      actualizadoEn: new Date().toISOString(),
    };
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        {
          id: 'file-pendiente-1',
          name: 'Material pendiente.pdf',
          mimeType: 'application/pdf',
        },
      ]),
    };
    const bibliotecaService = {
      importFromDrive: jest.fn(),
      findRecursoIndexado: jest.fn().mockResolvedValue(recursoPendiente),
      updateFicha: jest.fn(),
      approveRecurso: jest.fn(),
      archiveRecurso: jest.fn(),
      listarRecursosAprobados: jest.fn().mockResolvedValue([]),
    };

    render(
      <BibliotecaView
        driveService={driveService as any}
        bibliotecaService={bibliotecaService as any}
        tenantId="tenant-real"
        usuarioId="admin-real"
      />,
    );

    // El archivo aun no esta indexado localmente: el click resuelve el recurso remoto sin reimportar
    await user.click(await screen.findByRole('button', { name: /clasificar material pendiente.pdf/i }));

    expect(bibliotecaService.importFromDrive).not.toHaveBeenCalled();
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    // Guardar la clasificación debe disparar updateFicha y approveRecurso
    await user.click(screen.getByRole('button', { name: /guardar clasificaci/i }));

    await waitFor(() => {
      expect(bibliotecaService.updateFicha).toHaveBeenCalled();
      expect(bibliotecaService.approveRecurso).toHaveBeenCalledWith('tenant-real', 'rec-pendiente-1', 'admin-real');
    });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /editar material pendiente.pdf/i })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /retirar material pendiente.pdf/i })).toBeInTheDocument();
  });

  it('permite abrir una subcarpeta real desde el explorador Drive y retroceder usando las migas de pan', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    window.localStorage.setItem('tudojang:driveFolder:tenant-real', 'folder-root');
    window.localStorage.setItem('tudojang:driveFolderName:tenant-real', 'Carpeta Principal');
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      guardarCarpetaActiva: jest.fn().mockResolvedValue({ ok: true }),
      listarCarpetaDrive: jest.fn()
        .mockResolvedValueOnce([
          {
            id: 'folder-teoria',
            name: 'Teoria',
            mimeType: 'application/vnd.google-apps.folder',
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'file-teoria-1',
            name: 'Reglamento basico.pdf',
            mimeType: 'application/pdf',
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'folder-teoria',
            name: 'Teoria',
            mimeType: 'application/vnd.google-apps.folder',
          },
        ]),
    };

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-real" />);

    // Abrir subcarpeta "Teoria"
    await user.click(await screen.findByRole('button', { name: /abrir carpeta teoria/i }));

    expect(driveService.listarCarpetaDrive).toHaveBeenNthCalledWith(1, 'tenant-real', 'folder-root');
    expect(driveService.listarCarpetaDrive).toHaveBeenNthCalledWith(2, 'tenant-real', 'folder-teoria');
    expect((await screen.findAllByText(/reglamento basico.pdf/i)).length).toBeGreaterThan(0);

    // Debe mostrar la miga de pan para "Carpeta Principal" y permitir retroceder
    const botonMigaPrincipal = await screen.findByRole('button', { name: /ir a carpeta principal/i });
    expect(botonMigaPrincipal).toBeInTheDocument();

    await user.click(botonMigaPrincipal);

    expect(driveService.listarCarpetaDrive).toHaveBeenNthCalledWith(3, 'tenant-real', 'folder-root');
    expect((await screen.findAllByText(/teoria/i)).length).toBeGreaterThan(0);
  });

  it('muestra error operativo claro cuando el token de Drive fue revocado', async () => {
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockRejectedValue(
        Object.assign(new Error('invalid_grant'), { code: 'unauthenticated' }),
      ),
    };

    render(<BibliotecaView driveService={driveService as any} tenantId="tenant-real" />);

    expect(await screen.findByText(/conexion de drive expirada/i)).toBeInTheDocument();
  });

  it('muestra botones de editar y retirar para recursos aprobados y llama a archivar al retirar', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('tudojang:driveConnection:tenant-real', 'conn-global-123');
    window.localStorage.setItem('tudojang:driveFolder:tenant-real', 'folder-root');
    const recursoAprobado = {
      id: 'rec-aprobado-uno',
      tenantId: 'tenant-real',
      proveedor: 'google_drive' as const,
      externalFileId: 'file-aprobado-uno',
      nombre: 'Material aprobado uno.pdf',
      mimeType: 'application/pdf',
      ficha: { disciplina: 'Taekwondo', tipo: 'pdf' as const, usos: ['estudio' as const] },
      estado: 'aprobado' as const,
      creadoPorUid: 'admin-real',
      creadoEn: new Date().toISOString(),
      actualizadoEn: new Date().toISOString(),
    };
    const driveService = {
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        {
          id: 'file-aprobado-uno',
          name: 'Material aprobado uno.pdf',
          mimeType: 'application/pdf',
        },
      ]),
    };
    const bibliotecaService = {
      importFromDrive: jest.fn(),
      findRecursoIndexado: jest.fn().mockResolvedValue(recursoAprobado),
      updateFicha: jest.fn(),
      approveRecurso: jest.fn(),
      archiveRecurso: jest.fn(),
      listarRecursosAprobados: jest.fn().mockResolvedValue([recursoAprobado]),
    };

    render(
      <BibliotecaView
        driveService={driveService as any}
        bibliotecaService={bibliotecaService as any}
        tenantId="tenant-real"
        usuarioId="admin-real"
      />,
    );

    // Debe mostrar los botones correspondientes
    expect(await screen.findByRole('button', { name: /editar material aprobado uno.pdf/i })).toBeInTheDocument();
    const botonRetirar = await screen.findByRole('button', { name: /retirar material aprobado uno.pdf/i });
    expect(botonRetirar).toBeInTheDocument();

    // Al retirar llama a archiveRecurso
    await user.click(botonRetirar);
    expect(bibliotecaService.archiveRecurso).toHaveBeenCalledWith('tenant-real', 'rec-aprobado-uno');
  });

  describe('clasificacion de video -- reemplazo de Drive por YouTube (solo video)', () => {
    const driveServiceConVideo = () => ({
      iniciarConexionOAuth: jest.fn(),
      procesarCallbackOAuth: jest.fn(),
      listarCarpetaDrive: jest.fn().mockResolvedValue([
        { id: 'file-video-1', name: 'Clase 1 patadas.mp4', mimeType: 'video/mp4' },
      ]),
    });

    it('no muestra el campo de URL de YouTube para un recurso PDF', async () => {
      const user = userEvent.setup();
      const driveService = {
        iniciarConexionOAuth: jest.fn(),
        procesarCallbackOAuth: jest.fn(),
        listarCarpetaDrive: jest.fn().mockResolvedValue([
          { id: 'file-pdf-1', name: 'Manual.pdf', mimeType: 'application/pdf' },
        ]),
      };
      window.localStorage.setItem('tudojang:driveConnection:tenant-video', 'conn-1');
      window.localStorage.setItem('tudojang:driveFolder:tenant-video', 'folder-root');

      render(<BibliotecaView driveService={driveService as any} tenantId="tenant-video" usuarioId="admin-video" />);

      await user.click(await screen.findByRole('button', { name: /clasificar manual.pdf/i }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();

      expect(screen.queryByLabelText(/video de youtube/i)).not.toBeInTheDocument();
    });

    it('muestra el campo de URL de YouTube cuando el tipo de recurso es video', async () => {
      const user = userEvent.setup();
      window.localStorage.setItem('tudojang:driveConnection:tenant-video', 'conn-1');
      window.localStorage.setItem('tudojang:driveFolder:tenant-video', 'folder-root');

      render(<BibliotecaView driveService={driveServiceConVideo() as any} tenantId="tenant-video" usuarioId="admin-video" />);

      await user.click(await screen.findByRole('button', { name: /clasificar clase 1 patadas.mp4/i }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();

      // El tipo se infiere automaticamente como 'video' por el mimeType -- el campo ya
      // deberia estar visible sin tener que tocar el select "Tipo de recurso".
      expect(screen.getByLabelText(/video de youtube/i)).toBeInTheDocument();
    });

    it('muestra un error inline y no guarda si la URL de YouTube pegada es invalida', async () => {
      const user = userEvent.setup();
      window.localStorage.setItem('tudojang:driveConnection:tenant-video', 'conn-1');
      window.localStorage.setItem('tudojang:driveFolder:tenant-video', 'folder-root');

      render(<BibliotecaView driveService={driveServiceConVideo() as any} tenantId="tenant-video" usuarioId="admin-video" />);

      await user.click(await screen.findByRole('button', { name: /clasificar clase 1 patadas.mp4/i }));
      await screen.findByRole('dialog');
      await user.type(await screen.findByLabelText(/video de youtube/i), 'https://vimeo.com/123456789');
      await user.click(screen.getByRole('button', { name: /guardar clasificaci/i }));

      expect(await screen.findByRole('alert')).toHaveTextContent(/url de youtube no es v.lida/i);
      // El modal sigue abierto: el guardado se abortó.
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(getMockRecursos().find((r) => r.nombre === 'Clase 1 patadas.mp4')?.estado).not.toBe('aprobado');
    });

    it('parsea y guarda el ID de YouTube (no la URL cruda) al guardar la clasificacion', async () => {
      const user = userEvent.setup();
      window.localStorage.setItem('tudojang:driveConnection:tenant-video', 'conn-1');
      window.localStorage.setItem('tudojang:driveFolder:tenant-video', 'folder-root');

      render(<BibliotecaView driveService={driveServiceConVideo() as any} tenantId="tenant-video" usuarioId="admin-video" />);

      await user.click(await screen.findByRole('button', { name: /clasificar clase 1 patadas.mp4/i }));
      await screen.findByRole('dialog');
      await user.type(
        await screen.findByLabelText(/video de youtube/i),
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s',
      );
      await user.click(screen.getByRole('button', { name: /guardar clasificaci/i }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });

      const guardado = getMockRecursos().find((r) => r.nombre === 'Clase 1 patadas.mp4');
      expect(guardado?.youtubeVideoId).toBe('dQw4w9WgXcQ');
      expect(guardado?.estado).toBe('aprobado');
    });

    it('acepta dejar el campo de YouTube vacio (sigue usando Drive, compatibilidad hacia atras)', async () => {
      const user = userEvent.setup();
      window.localStorage.setItem('tudojang:driveConnection:tenant-video', 'conn-1');
      window.localStorage.setItem('tudojang:driveFolder:tenant-video', 'folder-root');

      render(<BibliotecaView driveService={driveServiceConVideo() as any} tenantId="tenant-video" usuarioId="admin-video" />);

      await user.click(await screen.findByRole('button', { name: /clasificar clase 1 patadas.mp4/i }));
      await user.click(screen.getByRole('button', { name: /guardar clasificaci/i }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });

      const guardado = getMockRecursos().find((r) => r.nombre === 'Clase 1 patadas.mp4');
      expect(guardado?.youtubeVideoId).toBeFalsy();
      expect(guardado?.estado).toBe('aprobado');
    });

    it('el boton de reporte de visualizacion solo aparece para video con youtubeVideoId, y abre ReporteVisualizacionVideo', async () => {
      const user = userEvent.setup();
      window.localStorage.setItem('tudojang:driveConnection:tenant-video', 'conn-1');
      window.localStorage.setItem('tudojang:driveFolder:tenant-video', 'folder-root');

      render(<BibliotecaView driveService={driveServiceConVideo() as any} tenantId="tenant-video" usuarioId="admin-video" />);

      await user.click(await screen.findByRole('button', { name: /clasificar clase 1 patadas.mp4/i }));
      await screen.findByRole('dialog');

      // Sin youtubeVideoId todavia -> no debe verse el boton de reporte
      expect(screen.queryByRole('button', { name: /ver reporte de visualizaci.n/i })).not.toBeInTheDocument();

      await user.type(
        await screen.findByLabelText(/video de youtube/i),
        'https://youtu.be/dQw4w9WgXcQ',
      );
      await user.click(screen.getByRole('button', { name: /guardar clasificaci/i }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });

      const botonReporte = await screen.findByRole('button', { name: /ver reporte de visualizaci.n de clase 1 patadas.mp4/i });
      await user.click(botonReporte);

      const dialogoReporte = await screen.findByRole('dialog');
      expect(dialogoReporte).toHaveTextContent(/reporte de visualizaci.n/i);
      expect(dialogoReporte).toHaveTextContent(/clase 1 patadas.mp4/i);
    });
  });

  describe('creación directa de video por URL (sin depender de Google Drive)', () => {
    it('no muestra archivos de Drive como recursos directos cuando se listan carpetas', async () => {
      window.localStorage.setItem('tudojang:driveConnection:tenant-demo', 'conn-1');
      window.localStorage.setItem('tudojang:driveFolder:tenant-demo', 'folder-1');

      const recursoDriveAprobado = {
        id: 'rec-drive-otra-carpeta',
        tenantId: 'tenant-demo',
        nombre: 'PDF Antiguo Otra Carpeta.pdf',
        tituloVisible: 'PDF Antiguo Otra Carpeta',
        mimeType: 'application/pdf',
        externalFileId: 'drive-file-abc',
        estado: 'aprobado' as const,
        ficha: {
          disciplina: 'Taekwondo',
          tipo: 'pdf' as const,
          tags: ['teoria'],
          dificultad: 'principiante' as const,
          duracionMinutos: 10,
        },
      };

      const driveService = {
        iniciarConexionOAuth: jest.fn(),
        procesarCallbackOAuth: jest.fn(),
        listarCarpetaDrive: jest.fn().mockResolvedValue([]), // Carpeta actual vacía
      };

      render(
        <BibliotecaView
          tenantId="tenant-demo"
          driveService={driveService as any}
          bibliotecaService={{
            ...defaultBibliotecaService,
            listarRecursosAprobados: jest.fn().mockResolvedValue([recursoDriveAprobado]),
          }}
        />
      );

      // El archivo de Drive aprobado de otra carpeta no debe aparecer en la sección 2 como "Video · Enlace directo"
      expect(await screen.findByText(/la carpeta activa no tiene archivos visibles/i)).toBeInTheDocument();
      expect(screen.queryByText(/video · enlace directo · ✓ aprobado/i)).not.toBeInTheDocument();
    });

    it('renderiza el botón de agregar video, abre el modal y guarda el video en la lista', async () => {
      const user = userEvent.setup();
      const mockCrearVideoDirecto = jest.fn().mockResolvedValue({
        id: 'rec-video-directo-1',
        externalFileId: 'video-dQw4w9WgXcQ',
        tenantId: 'tenant-demo',
        nombre: 'Técnica Naeryo Chagi Directa',
        tituloVisible: 'Técnica Naeryo Chagi Directa',
        mimeType: 'video/mp4',
        estado: 'aprobado',
        youtubeVideoId: 'dQw4w9WgXcQ',
        ficha: {
          disciplina: 'Taekwondo',
          tipo: 'video',
          usos: ['estudio'],
          tags: ['patadas'],
        },
      });

      render(
        <BibliotecaView
          bibliotecaService={{
            ...defaultBibliotecaService,
            crearRecursoVideoDirecto: mockCrearVideoDirecto,
          }}
        />
      );

      const botonAgregarVideo = screen.getByRole('button', { name: /^agregar video$/i });
      expect(botonAgregarVideo).toBeInTheDocument();

      await user.click(botonAgregarVideo);
      expect(screen.getByRole('heading', { name: /clasificar recurso/i })).toBeInTheDocument();

      await user.type(screen.getByLabelText(/título visible/i), 'Técnica Naeryo Chagi Directa');
      await user.type(screen.getByLabelText(/url del video/i), 'https://youtu.be/dQw4w9WgXcQ');

      await user.click(screen.getByRole('button', { name: /guardar y aprobar/i }));

      await waitFor(() => {
        expect(mockCrearVideoDirecto).toHaveBeenCalledWith(
          'tenant-demo',
          expect.objectContaining({
            titulo: 'Técnica Naeryo Chagi Directa',
            videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
          })
        );
      });

      expect(await screen.findByText('Técnica Naeryo Chagi Directa')).toBeInTheDocument();
      expect(screen.getByText(/video · enlace directo · ✓ aprobado/i)).toBeInTheDocument();
    });

    it('permite eliminar un video directo de la biblioteca con confirmación', async () => {
      const user = userEvent.setup();
      const mockEliminarRecurso = jest.fn().mockResolvedValue(undefined);
      window.confirm = jest.fn().mockReturnValue(true);

      const recursoDirectoInicial = {
        id: 'rec-dir-1',
        tenantId: 'tenant-demo',
        nombre: 'Video a Borrar',
        tituloVisible: 'Video a Borrar',
        mimeType: 'video/mp4',
        proveedor: 'google_drive' as const,
        fuenteDriveEstado: 'verificada' as const,
        creadoPorUid: 'admin-1',
        creadoEn: '2026-07-23T00:00:00.000Z',
        actualizadoEn: '2026-07-23T00:00:00.000Z',
        estado: 'aprobado' as const,
        youtubeVideoId: 'dQw4w9WgXcQ',
        externalFileId: 'video-dQw4w9WgXcQ',
      };

      render(
        <BibliotecaView
          bibliotecaService={{
            ...defaultBibliotecaService,
            listarRecursosAprobados: jest.fn().mockResolvedValue([recursoDirectoInicial]),
            eliminarRecurso: mockEliminarRecurso,
          }}
        />
      );

      expect(await screen.findByText('Video a Borrar')).toBeInTheDocument();

      const botonEliminar = screen.getByRole('button', { name: /retirar video a borrar|eliminar video a borrar/i });
      expect(botonEliminar).toBeInTheDocument();

      await user.click(botonEliminar);

      expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/seguro.*eliminar.*video a borrar/i));
      await waitFor(() => {
        expect(mockEliminarRecurso).toHaveBeenCalledWith('tenant-demo', 'rec-dir-1');
      });

      expect(screen.queryByText('Video a Borrar')).not.toBeInTheDocument();
    });
  });

  describe('Adaptabilidad mobile sin desbordamiento', () => {
    it('aplica min-w-0, apilado responsivo y botones táctiles bien contenidos en mobile', async () => {
      const mockListarAprobados = jest.fn().mockResolvedValue([
        {
          id: 'rec-mob-1',
          tenantId: 'tenant-demo',
          nombre: 'Documento_extremadamente_largo_para_validar_truncamiento_mobile.pdf',
          tituloVisible: 'Documento_extremadamente_largo_para_validar_truncamiento_mobile.pdf',
          mimeType: 'application/pdf',
          proveedor: 'google_drive' as const,
          fuenteDriveEstado: 'verificada' as const,
          creadoPorUid: 'admin-1',
          creadoEn: '2026-07-23T00:00:00.000Z',
          actualizadoEn: '2026-07-23T00:00:00.000Z',
          estado: 'aprobado' as const,
          youtubeVideoId: 'dQw4w9WgXcQ',
          externalFileId: 'video-mob-1',
        },
      ]);

      const { container } = render(
        <BibliotecaView
          embedded
          bibliotecaService={{
            ...defaultBibliotecaService,
            listarRecursosAprobados: mockListarAprobados,
          }}
        />
      );

      const tituloRecurso = await screen.findByText('Documento_extremadamente_largo_para_validar_truncamiento_mobile.pdf');
      expect(tituloRecurso).toHaveClass('truncate');

      const seccionRaiz = container.querySelector('section');
      expect(seccionRaiz).toHaveClass('min-w-0');

      const filaRecurso = tituloRecurso.closest('.flex.min-w-0.flex-col');
      expect(filaRecurso).not.toBeNull();
      expect(filaRecurso).toHaveClass('sm:flex-row');

      const botonesDrive = screen.getByRole('button', { name: /conectar google drive/i });
      expect(botonesDrive).toHaveClass('w-full', 'sm:w-auto');
    });
  });
});
