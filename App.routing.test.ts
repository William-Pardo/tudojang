import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  obtenerRutaInicioUsuario,
  extraerCallbackDrive,
  mensajeErrorCallbackDrive,
  RutaInicial,
  reiniciarRestauracionInicialParaTests,
} from './App';
import {
  VENTANA_REANUDACION_MS,
  debePersistirRuta,
  esRutaPermitidaParaUsuario,
  guardarUltimaRutaUsuario,
  leerRegistroUltimaRuta,
  obtenerClaveUltimaRutaUsuario,
  resolverRutaInicial,
} from './utils/navegacion/rutaInicialUsuario';
import { RolUsuario, type Usuario } from './tipos';
import { HIJOS_POR_ID_ENLACE, obtenerHijosDeEnlace } from './components/navegacion/menuMobileHijos';
import { resolverTabInicial, sincronizarTabEnUrl } from './utils/navegacion/resolverTabInicial';

jest.mock('./vistas/Administracion', () => () => React.createElement('div', null, 'Stub Administracion'));

describe('rutas academicas por rol', () => {
  it('envia Estudiante y Tutor al Centro de Estudios como inicio operativo', () => {
    expect(obtenerRutaInicioUsuario({ rol: RolUsuario.Estudiante })).toBe('/centro-estudios');
    expect(obtenerRutaInicioUsuario({ rol: RolUsuario.Tutor })).toBe('/centro-estudios');
  });

  it('envia Maestro a su Agenda como inicio operativo', () => {
    expect(obtenerRutaInicioUsuario({ rol: RolUsuario.Maestro })).toBe('/agenda');
  });

  it('mantiene Admin, Editor, Asistente y SuperAdmin en el inicio administrativo', () => {
    expect(obtenerRutaInicioUsuario({ rol: RolUsuario.Admin })).toBe('/');
    expect(obtenerRutaInicioUsuario({ rol: RolUsuario.Editor })).toBe('/');
    expect(obtenerRutaInicioUsuario({ rol: RolUsuario.Asistente })).toBe('/');
    expect(obtenerRutaInicioUsuario({ rol: RolUsuario.SuperAdmin })).toBe('/');
  });
});

describe('persistencia hibrida (ventana 24h + hogar por rol)', () => {
  const AHORA = 1_800_000_000_000;

  it('reanuda la ultima pantalla incluyendo query ?tab= para todos los roles dentro de 24h', () => {
    const haceDosHoras = AHORA - 2 * 60 * 60 * 1000;

    expect(
      resolverRutaInicial(
        { id: 'admin-1', rol: RolUsuario.Admin },
        { ruta: '/centro-estudios?tab=metricas', timestamp: haceDosHoras },
        AHORA,
      ),
    ).toBe('/centro-estudios?tab=metricas');

    expect(
      resolverRutaInicial(
        { id: 'admin-1', rol: RolUsuario.Admin },
        { ruta: '/?tab=validar', timestamp: haceDosHoras },
        AHORA,
      ),
    ).toBe('/?tab=validar');

    expect(
      resolverRutaInicial(
        { id: 'tutor-1', rol: RolUsuario.Tutor },
        { ruta: '/agenda', timestamp: haceDosHoras },
        AHORA,
      ),
    ).toBe('/agenda');

    expect(
      resolverRutaInicial(
        { id: 'est-1', rol: RolUsuario.Estudiante },
        { ruta: '/buzon', timestamp: haceDosHoras },
        AHORA,
      ),
    ).toBe('/buzon');

    expect(
      resolverRutaInicial(
        { id: 'maestro-1', rol: RolUsuario.Maestro },
        { ruta: '/mi-perfil', timestamp: haceDosHoras },
        AHORA,
      ),
    ).toBe('/mi-perfil');
  });

  it('cae al hogar operativo del rol cuando expira la ventana de 24h', () => {
    const expirado = AHORA - VENTANA_REANUDACION_MS - 1;

    expect(
      resolverRutaInicial(
        { id: 'admin-1', rol: RolUsuario.Admin },
        { ruta: '/estudiantes?tab=directorio', timestamp: expirado },
        AHORA,
      ),
    ).toBe('/');

    expect(
      resolverRutaInicial(
        { id: 'tutor-1', rol: RolUsuario.Tutor },
        { ruta: '/tienda', timestamp: expirado },
        AHORA,
      ),
    ).toBe('/centro-estudios');

    expect(
      resolverRutaInicial(
        { id: 'maestro-1', rol: RolUsuario.Maestro },
        { ruta: '/mi-perfil', timestamp: expirado },
        AHORA,
      ),
    ).toBe('/agenda');
  });

  it('bloquea rutas no permitidas para el rol o rutas transitorias aunque esten en ventana', () => {
    const reciente = AHORA - 10_000;

    expect(
      resolverRutaInicial(
        { id: 'est-1', rol: RolUsuario.Estudiante },
        { ruta: '/configuracion?tab=licencia', timestamp: reciente },
        AHORA,
      ),
    ).toBe('/centro-estudios');

    expect(
      resolverRutaInicial(
        { id: 'maestro-1', rol: RolUsuario.Maestro },
        { ruta: '/?tab=tesoreria', timestamp: reciente },
        AHORA,
      ),
    ).toBe('/agenda');

    expect(
      resolverRutaInicial(
        { id: 'tutor-1', rol: RolUsuario.Tutor },
        { ruta: '/estudiantes?tab=directorio', timestamp: reciente },
        AHORA,
      ),
    ).toBe('/centro-estudios');
    expect(esRutaPermitidaParaUsuario('/estudiantes', { id: 'tutor-1', rol: RolUsuario.Tutor })).toBe(false);

    expect(
      resolverRutaInicial(
        { id: 'admin-1', rol: RolUsuario.Admin, email: 'admin@club.com' },
        { ruta: '/aliant-control', timestamp: reciente },
        AHORA,
      ),
    ).toBe('/');

    expect(debePersistirRuta('/clase-en-vivo/jor-1')).toBe(false);
    expect(debePersistirRuta('/login')).toBe(false);
    expect(debePersistirRuta('/renovar-licencia')).toBe(false);
    expect(debePersistirRuta('//evil.example.com/phish')).toBe(false);
    expect(debePersistirRuta('/estudiantes?tab=asistencia')).toBe(true);
  });

  it('tolera un getter de window.localStorage que lanza SecurityError', () => {
    const descriptorOriginal = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
    try {
      expect(() => guardarUltimaRutaUsuario({ id: 'admin-1', rol: RolUsuario.Admin }, '/agenda', AHORA)).not.toThrow();
      expect(leerRegistroUltimaRuta('admin-1')).toBeNull();
    } finally {
      if (descriptorOriginal) {
        Object.defineProperty(window, 'localStorage', descriptorOriginal);
      }
    }
  });

  it('aisla la ruta persistida por usuario.id sin pisar otras cuentas', () => {
    localStorage.clear();
    const admin = { id: 'usr-admin', rol: RolUsuario.Admin };
    const tutor = { id: 'usr-tutor', rol: RolUsuario.Tutor };

    guardarUltimaRutaUsuario(admin, '/estudiantes?tab=carnets', AHORA);
    guardarUltimaRutaUsuario(tutor, '/agenda', AHORA);

    expect(obtenerClaveUltimaRutaUsuario(admin.id)).not.toBe(obtenerClaveUltimaRutaUsuario(tutor.id));
    expect(leerRegistroUltimaRuta(admin.id)?.ruta).toBe('/estudiantes?tab=carnets');
    expect(leerRegistroUltimaRuta(tutor.id)?.ruta).toBe('/agenda');
  });

  it('sincroniza ?tab= de forma segura y tolera mocks sin setSearchParams', () => {
    const setter = jest.fn();
    sincronizarTabEnUrl(setter, 'metricas', new URLSearchParams('filtro=activo'));
    expect(setter).toHaveBeenCalledTimes(1);
    const [paramsArg, optsArg] = setter.mock.calls[0];
    expect(paramsArg.get('tab')).toBe('metricas');
    expect(paramsArg.get('filtro')).toBe('activo');
    expect(optsArg).toEqual({ replace: true });

    expect(() => sincronizarTabEnUrl(undefined, 'resumen')).not.toThrow();
  });

  const crearUsuarioPrueba = (id: string, rol: RolUsuario): Usuario => ({
    id,
    rol,
    nombreUsuario: id,
    email: `${id}@club.com`,
    tenantId: 't1',
    numeroIdentificacion: '1000',
    whatsapp: '3000000000',
  });

  it('RutaInicial bloquea /?tab=tesoreria para roles no staff y redirige a su hogar', () => {
    for (const { rol, hogar } of [
      { rol: RolUsuario.Tutor, hogar: '/centro-estudios' },
      { rol: RolUsuario.Estudiante, hogar: '/centro-estudios' },
      { rol: RolUsuario.Maestro, hogar: '/agenda' },
    ]) {
      localStorage.clear();
      reiniciarRestauracionInicialParaTests();
      const usuarioMock = crearUsuarioPrueba(`usr-${rol}`, rol);
      const vista = render(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/?tab=tesoreria'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/', element: React.createElement(RutaInicial, { usuario: usuarioMock }) }),
              React.createElement(Route, { path: '/centro-estudios', element: React.createElement('div', null, 'Hogar Centro Estudios') }),
              React.createElement(Route, { path: '/agenda', element: React.createElement('div', null, 'Hogar Agenda') }),
            ),
          ),
        ),
      );
      expect(screen.queryByText('Stub Administracion')).toBeNull();
      expect(screen.getByText(hogar === '/agenda' ? 'Hogar Agenda' : 'Hogar Centro Estudios')).toBeTruthy();
      vista.unmount();
    }
  });

  it('RutaInicial restaura ruta reciente en StrictMode para staff y luego abre / normalmente', () => {
    localStorage.clear();
    reiniciarRestauracionInicialParaTests();
    const adminMock = crearUsuarioPrueba('admin-strict', RolUsuario.Admin);
    guardarUltimaRutaUsuario(adminMock, '/estudiantes?tab=carnets', Date.now());

    const primeraRender = render(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/', element: React.createElement(RutaInicial, { usuario: adminMock }) }),
            React.createElement(Route, { path: '/estudiantes', element: React.createElement('div', null, 'Vista Estudiantes Restored') }),
          ),
        ),
      ),
    );
    expect(screen.getByText('Vista Estudiantes Restored')).toBeTruthy();
    primeraRender.unmount();

    // Segunda entrada a '/' dentro de la misma sesión ya no rebota a /estudiantes
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/'] },
        React.createElement(
          Routes,
          null,
          React.createElement(Route, { path: '/', element: React.createElement(RutaInicial, { usuario: adminMock }) }),
          React.createElement(Route, { path: '/estudiantes', element: React.createElement('div', null, 'Vista Estudiantes Restored') }),
        ),
      ),
    );
    expect(screen.getByText('Stub Administracion')).toBeTruthy();
  });
});

// Regresión 2026-07-21: el manejo del callback OAuth de Drive se había perdido sin commitear
// entre sesiones concurrentes (ver docs/DEBUG_DRIVE_OAUTH_CENTRO_ESTUDIOS.md). Estos tests
// blindan la extracción de parámetros que es el corazón del fix — antes NADIE procesaba la
// vuelta de Google y la conexión de Drive quedaba en silencio.
describe('extraerCallbackDrive', () => {
  it('lee code y state del query string real (redirect a la raíz de la app)', () => {
    const resultado = extraerCallbackDrive(
      '?state=escuela-gajog-001&code=4/abc123&scope=drive.readonly',
      '',
    );
    expect(resultado).toEqual({ code: '4/abc123', error: null, state: 'escuela-gajog-001' });
  });

  it('lee code y state de un query embebido en el hash', () => {
    const resultado = extraerCallbackDrive(
      '',
      '#/centro-estudios?state=tenant-xyz&code=4/hashcode',
    );
    expect(resultado).toEqual({ code: '4/hashcode', error: null, state: 'tenant-xyz' });
  });

  it('captura el rechazo de consentimiento (error=access_denied) conservando el state', () => {
    const resultado = extraerCallbackDrive('?state=tenant-1&error=access_denied', '');
    expect(resultado).toEqual({ code: null, error: 'access_denied', state: 'tenant-1' });
  });

  it('devuelve null cuando no hay callback de Drive (navegación normal)', () => {
    expect(extraerCallbackDrive('', '#/centro-estudios')).toBeNull();
    expect(extraerCallbackDrive('?foo=bar', '')).toBeNull();
  });

  it('devuelve null si viene code pero falta el state (no sabríamos el tenant)', () => {
    expect(extraerCallbackDrive('?code=4/sinstate', '')).toBeNull();
  });
});

describe('mensajeErrorCallbackDrive', () => {
  it('da un mensaje accionable cuando el usuario niega el permiso', () => {
    expect(mensajeErrorCallbackDrive('access_denied')).toMatch(/No autorizaste/i);
  });

  it('da un mensaje genérico para cualquier otro error de Google', () => {
    expect(mensajeErrorCallbackDrive('server_error')).toMatch(/no completó la autorización/i);
    expect(mensajeErrorCallbackDrive(null)).toMatch(/no completó la autorización/i);
  });
});

// Menú mobile acordeon unificado (plan aprobado): estos tests blindan la lógica pura y
// testeable que introdujo esa feature -- resolverTabInicial (valida `?tab=` de deep-link
// contra ids conocidos) y HIJOS_POR_ID_ENLACE (arma qué ids de navegación tienen hijos según
// rol/condiciones, espejando las 4 vistas con tabs internas). Ninguna renderiza JSX, así que
// no hace falta montar BarraLateral ni las vistas reales para cubrirla.
describe('resolverTabInicial', () => {
  const idsValidos = ['resumen', 'tesoreria', 'analisis'] as const;

  it('usa el valor del query param cuando es uno de los ids conocidos', () => {
    expect(resolverTabInicial(idsValidos, 'tesoreria', 'resumen')).toBe('tesoreria');
  });

  it('cae al fallback cuando el query param es un id desconocido', () => {
    expect(resolverTabInicial(idsValidos, 'inexistente', 'resumen')).toBe('resumen');
  });

  it('cae al fallback cuando el query param está ausente (null)', () => {
    expect(resolverTabInicial(idsValidos, null, 'resumen')).toBe('resumen');
  });

  it('cae al fallback cuando el query param es un string vacío', () => {
    expect(resolverTabInicial(idsValidos, '', 'resumen')).toBe('resumen');
  });
});

describe('HIJOS_POR_ID_ENLACE (menú mobile acordeon)', () => {
  it('Administracion expone las 7 pestañas reales sin condición de rol/config', () => {
    const hijos = HIJOS_POR_ID_ENLACE.administracion({ usuario: { rol: RolUsuario.Asistente } });
    expect(hijos.map((h) => h.id)).toEqual(['resumen', 'tesoreria', 'validar', 'historial', 'horarios', 'analisis', 'indicadores']);
  });

  it('Estudiantes: Admin ve las 5 pestañas (sin demo comercial)', () => {
    const hijos = HIJOS_POR_ID_ENLACE.estudiantes({ usuario: { rol: RolUsuario.Admin }, configClub: { esDemoComercial: false } });
    expect(hijos.map((h) => h.id)).toEqual(['kicho', 'directorio', 'asistencia', 'certificados', 'carnets']);
  });

  it('Estudiantes: Asistente no ve Misión KICHO ni Carnetización', () => {
    const hijos = HIJOS_POR_ID_ENLACE.estudiantes({ usuario: { rol: RolUsuario.Asistente } });
    expect(hijos.map((h) => h.id)).toEqual(['directorio', 'asistencia', 'certificados']);
  });

  it('Estudiantes: Tutor solo ve Control de Asistencia (esTutor oculta el resto)', () => {
    const hijos = HIJOS_POR_ID_ENLACE.estudiantes({ usuario: { rol: RolUsuario.Tutor } });
    expect(hijos.map((h) => h.id)).toEqual(['asistencia']);
  });

  it('Estudiantes: esDemoComercial oculta Carnetización aunque el rol sea Admin', () => {
    const hijos = HIJOS_POR_ID_ENLACE.estudiantes({ usuario: { rol: RolUsuario.Admin }, configClub: { esDemoComercial: true } });
    expect(hijos.map((h) => h.id)).not.toContain('carnets');
  });

  it('CentroEstudios: Admin/Editor/SuperAdmin ven Flujo Académico + Progreso Estudiantes', () => {
    for (const rol of [RolUsuario.Admin, RolUsuario.Editor, RolUsuario.SuperAdmin]) {
      const hijos = HIJOS_POR_ID_ENLACE.centroEstudios({ usuario: { rol } });
      expect(hijos.map((h) => h.id)).toEqual(['flujo', 'metricas']);
    }
  });

  it('CentroEstudios: Tutor/Estudiante no tienen hijos -- el parent debe renderizarse como leaf', () => {
    expect(HIJOS_POR_ID_ENLACE.centroEstudios({ usuario: { rol: RolUsuario.Tutor } })).toEqual([]);
    expect(HIJOS_POR_ID_ENLACE.centroEstudios({ usuario: { rol: RolUsuario.Estudiante } })).toEqual([]);
  });

  it('Configuracion: expone las 8 pestañas reales cuando no es demo comercial', () => {
    const hijos = HIJOS_POR_ID_ENLACE.configuracion({ usuario: { rol: RolUsuario.Admin }, configClub: { esDemoComercial: false } });
    expect(hijos.map((h) => h.id)).toEqual(['branding', 'equipo', 'accesos', 'sedes', 'programas', 'grupos', 'alertas', 'licencia']);
  });

  it('Configuracion: esDemoComercial oculta Programas Extra', () => {
    const hijos = HIJOS_POR_ID_ENLACE.configuracion({ usuario: { rol: RolUsuario.Admin }, configClub: { esDemoComercial: true } });
    expect(hijos.map((h) => h.id)).not.toContain('programas');
  });

  it('obtenerHijosDeEnlace devuelve [] para un idEnlace sin tabs internas (leaf plano)', () => {
    expect(obtenerHijosDeEnlace('agenda', { usuario: { rol: RolUsuario.Maestro } })).toEqual([]);
    expect(obtenerHijosDeEnlace('id-inexistente', { usuario: { rol: RolUsuario.Admin } })).toEqual([]);
  });
});
