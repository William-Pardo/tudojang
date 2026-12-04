import { RolUsuario, type Usuario } from '../../tipos';

export const ULTIMA_RUTA_VISITADA_STORAGE_KEY = 'tudojang:ultimaRutaVisitada';
export const VENTANA_REANUDACION_MS = 24 * 60 * 60 * 1000;
const TOLERANCIA_RELOJ_MS = 60 * 1000;

export interface RegistroUltimaRuta {
    ruta: string;
    timestamp: number;
}

export type UsuarioParaRuteo = Pick<Usuario, 'rol'> & {
    id?: string | null;
    email?: string | null;
};

const RUTAS_NO_PERSISTIBLES_EXACTAS = new Set([
    '/login',
    '/logout',
    '/registro-escuela',
    '/inscripcion',
    '/salida',
    '/ayuda',
    '/activar-cuenta',
    '/restablecer-clave',
    '/master-access',
    '/reportar-pago',
    '/renovar-licencia',
]);

const PREFIJOS_NO_PERSISTIBLES = [
    '/censo/',
    '/evento/',
    '/contrato/',
    '/contrato-colaborador/',
    '/firma/',
    '/firma-imagen/',
    '/imagen/',
    '/clase-en-vivo',
];

const ROLES_STAFF = new Set<RolUsuario>([
    RolUsuario.Admin,
    RolUsuario.Editor,
    RolUsuario.Asistente,
    RolUsuario.SuperAdmin,
]);

const ROLES_CENTROS_ACADEMICOS = new Set<RolUsuario>([
    ...ROLES_STAFF,
    RolUsuario.Tutor,
    RolUsuario.Estudiante,
]);

const ROLES_AGENDA = new Set<RolUsuario>([
    ...ROLES_STAFF,
    RolUsuario.Maestro,
    RolUsuario.Estudiante,
    RolUsuario.Tutor,
]);

const ROLES_TIENDA_EVENTOS = new Set<RolUsuario>([
    RolUsuario.Admin,
    RolUsuario.Editor,
    RolUsuario.Asistente,
    RolUsuario.SuperAdmin,
    RolUsuario.Tutor,
    RolUsuario.Estudiante,
]);

const ROLES_BUZON = new Set<RolUsuario>([
    RolUsuario.Tutor,
    RolUsuario.Estudiante,
]);

export function extraerPathname(ruta: string): string {
    const indiceQuery = ruta.indexOf('?');
    const indiceHash = ruta.indexOf('#');
    let corte = ruta.length;
    if (indiceQuery >= 0 && indiceQuery < corte) corte = indiceQuery;
    if (indiceHash >= 0 && indiceHash < corte) corte = indiceHash;
    return ruta.slice(0, corte);
}

export function obtenerClaveUltimaRutaUsuario(usuarioId?: string | null): string {
    const idLimpio = typeof usuarioId === 'string' ? usuarioId.trim() : '';
    return idLimpio
        ? `${ULTIMA_RUTA_VISITADA_STORAGE_KEY}:${idLimpio}`
        : ULTIMA_RUTA_VISITADA_STORAGE_KEY;
}

export function obtenerRutaInicioUsuario(usuario: { rol?: RolUsuario } | null | undefined): string {
    if (usuario?.rol === RolUsuario.Tutor || usuario?.rol === RolUsuario.Estudiante) {
        return '/centro-estudios';
    }
    if (usuario?.rol === RolUsuario.Maestro) {
        return '/agenda';
    }
    return '/';
}

export function debePersistirRuta(ruta: string): boolean {
    if (typeof ruta !== 'string' || !ruta.startsWith('/') || ruta.startsWith('//')) return false;
    const pathname = extraerPathname(ruta);
    if (!pathname) return false;
    if (RUTAS_NO_PERSISTIBLES_EXACTAS.has(pathname)) return false;
    return !PREFIJOS_NO_PERSISTIBLES.some((prefijo) => pathname.startsWith(prefijo));
}

export function esRutaPermitidaParaUsuario(
    ruta: string,
    usuario: UsuarioParaRuteo | null | undefined,
): boolean {
    if (!usuario?.rol || typeof ruta !== 'string') return false;
    const pathname = extraerPathname(ruta);
    const rol = usuario.rol;

    if (pathname === '/') return ROLES_STAFF.has(rol);
    if (pathname === '/estudiantes') return ROLES_STAFF.has(rol);
    if (pathname === '/centro-estudios') return ROLES_CENTROS_ACADEMICOS.has(rol);
    if (pathname === '/jornadas') return rol === RolUsuario.Admin || rol === RolUsuario.Editor;
    if (pathname === '/agenda') return ROLES_AGENDA.has(rol);
    if (pathname === '/tienda') return ROLES_TIENDA_EVENTOS.has(rol) && rol !== RolUsuario.Estudiante;
    if (pathname === '/eventos') return ROLES_TIENDA_EVENTOS.has(rol);
    if (pathname === '/notificaciones') return ROLES_STAFF.has(rol);
    if (pathname === '/buzon') return ROLES_BUZON.has(rol);
    if (pathname === '/mi-perfil') return true;
    if (pathname === '/configuracion') return rol === RolUsuario.Admin;
    if (pathname === '/aliant-control') {
        return typeof usuario.email === 'string' && usuario.email.toLowerCase() === 'aliantlab@gmail.com';
    }

    return false;
}

function normalizarRegistroUltimaRuta(valor: unknown): RegistroUltimaRuta | null {
    if (!valor || typeof valor !== 'object') return null;
    const candidato = valor as Partial<RegistroUltimaRuta>;
    if (
        typeof candidato.ruta === 'string'
        && typeof candidato.timestamp === 'number'
        && Number.isFinite(candidato.timestamp)
    ) {
        return { ruta: candidato.ruta, timestamp: candidato.timestamp };
    }
    return null;
}

export function parsearRegistroUltimaRuta(valor: unknown): RegistroUltimaRuta | null {
    if (!valor) return null;

    if (typeof valor === 'object') {
        return normalizarRegistroUltimaRuta(valor);
    }

    if (typeof valor === 'string') {
        const recortado = valor.trim();
        if (!recortado.startsWith('{')) return null;
        try {
            return normalizarRegistroUltimaRuta(JSON.parse(recortado));
        } catch {
            return null;
        }
    }

    return null;
}

export function estaDentroDeVentanaReanudacion(
    timestamp: number,
    ahoraMs: number = Date.now(),
    ventanaMs: number = VENTANA_REANUDACION_MS,
): boolean {
    if (!Number.isFinite(timestamp) || !Number.isFinite(ahoraMs) || !Number.isFinite(ventanaMs)) {
        return false;
    }
    if (timestamp > ahoraMs + TOLERANCIA_RELOJ_MS) return false;
    return (ahoraMs - timestamp) <= ventanaMs;
}

export function resolverRutaInicial(
    usuario: UsuarioParaRuteo | null | undefined,
    registroEntrada: RegistroUltimaRuta | string | null | undefined,
    ahoraMs: number = Date.now(),
    ventanaMs: number = VENTANA_REANUDACION_MS,
): string {
    const rutaHogar = obtenerRutaInicioUsuario(usuario);
    const registro = parsearRegistroUltimaRuta(registroEntrada);
    if (!registro) return rutaHogar;
    if (!estaDentroDeVentanaReanudacion(registro.timestamp, ahoraMs, ventanaMs)) return rutaHogar;
    if (!debePersistirRuta(registro.ruta)) return rutaHogar;
    if (!esRutaPermitidaParaUsuario(registro.ruta, usuario)) return rutaHogar;
    return registro.ruta;
}

function obtenerLocalStorageSeguro(): Storage | null {
    try {
        if (typeof window === 'undefined') return null;
        return window.localStorage ?? null;
    } catch {
        return null;
    }
}

export function leerRegistroUltimaRuta(
    usuarioId?: string | null,
    storage?: Pick<Storage, 'getItem'> | null,
): RegistroUltimaRuta | null {
    const destinoStorage = storage === undefined ? obtenerLocalStorageSeguro() : storage;
    if (!destinoStorage) return null;
    try {
        const raw = destinoStorage.getItem(obtenerClaveUltimaRutaUsuario(usuarioId));
        return parsearRegistroUltimaRuta(raw);
    } catch {
        return null;
    }
}

export function guardarUltimaRutaUsuario(
    usuario: UsuarioParaRuteo | null | undefined,
    ruta: string,
    ahoraMs: number = Date.now(),
    storage?: Pick<Storage, 'setItem'> | null,
): void {
    const destinoStorage = storage === undefined ? obtenerLocalStorageSeguro() : storage;
    if (!destinoStorage || !usuario?.rol) return;
    if (!debePersistirRuta(ruta) || !esRutaPermitidaParaUsuario(ruta, usuario)) return;
    try {
        const payload: RegistroUltimaRuta = { ruta, timestamp: ahoraMs };
        destinoStorage.setItem(obtenerClaveUltimaRutaUsuario(usuario.id), JSON.stringify(payload));
    } catch {
        // Ignorar fallos de almacenamiento privado/cuota llena sin romper navegación
    }
}
