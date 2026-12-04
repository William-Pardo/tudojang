
// vistas/Estudiantes.tsx
import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useGestionEstudiantes } from '../hooks/useGestionEstudiantes';
import { useAuth } from '../context/AuthContext';
import { useConfiguracion } from '../context/DataContext';
import { useNotificacion } from '../context/NotificacionContext';
import { RolUsuario, MisionKicho } from '../tipos';
import { obtenerMisionActivaTenant } from '../servicios/censoApi';

// Componentes
import { IconoAgregar, IconoEstudiantes, IconoExportar, IconoCertificados, IconoInformacion, IconoCampana, IconoCarnets, IconoControlAsistencia } from '../components/Iconos';
import ModalConfirmacion from '../components/ModalConfirmacion';
import FormularioEstudiante from '../components/FormularioEstudiante';
import ModalVerFirma from '../components/ModalVerFirma';
import FiltrosEstudiantes from '../components/FiltrosEstudiantes';
import TablaEstudiantes from '../components/TablaEstudiantes';
import { TablaEstudiantesSkeleton } from '../components/skeletons/TablaEstudiantesSkeleton';
import ErrorState from '../components/ErrorState';
import EmptyState from '../components/EmptyState';
import ModalImportacionMasiva from '../components/ModalImportacionMasiva';
import AccionesMasivasEstudiantes from '../components/AccionesMasivasEstudiantes';
import { resolverTabInicial, sincronizarTabEnUrl } from '../utils/navegacion/resolverTabInicial';

// Sub-vistas integradas
import VistaGestionClase from './GestionClase';
import VistaCarnetizacion from './Carnetizacion';
import VistaCertificaciones from './Certificaciones';
import VistaMisionKicho from './MisionKicho';

type TabId = 'directorio' | 'asistencia' | 'carnets' | 'certificados' | 'kicho';

// Ids validos para el deep-link `?tab=` del acordeon mobile (ver
// components/navegacion/menuMobileHijos.tsx::hijosEstudiantes).
const ESTUDIANTES_TAB_IDS: readonly TabId[] = ['directorio', 'asistencia', 'carnets', 'certificados', 'kicho'];

export const VistaEstudiantes: React.FC = () => {
    const { usuario } = useAuth();
    const [searchParams, setSearchParams] = useSearchParams();
    const { configClub } = useConfiguracion();
    const { mostrarNotificacion } = useNotificacion();
    const {
        estudiantes,
        estudiantesFiltrados,
        estudiantesPaginados,
        cargando,
        error,
        cargarEstudiantes,
        filtroNombre,
        setFiltroNombre,
        filtroGrupo,
        setFiltroGrupo,
        filtroEstado,
        setFiltroEstado,
        filtroGrado,
        setFiltroGrado,
        filtroSede,
        setFiltroSede,
        filtroGrupoEntrenamiento,
        setFiltroGrupoEntrenamiento,
        gruposEntrenamiento,
        aplicarCambioMasivoEstudiantes,
        sedesVisibles,
        modalFormularioAbierto,
        estudianteEnEdicion,
        abrirFormulario,
        cerrarFormulario,
        guardarEstudiante,
        cargandoAccion,
        modalConfirmacionAbierto,
        estudianteAEliminar,
        abrirConfirmacionEliminar,
        cerrarConfirmacion,
        confirmarEliminacion,
        retirarEstudiante,
        reactivarEstudiante,
        modalFirmaAbierto,
        firmaParaVer,
        abrirModalFirma,
        cerrarModalFirma,
        handleShareLink,
        currentPage,
        totalPages,
        startIndex,
        endIndex,
        goToNextPage,
        goToPreviousPage,
        exportarCSV,
        limpiarFiltros,
        filtrosActivos,
    } = useGestionEstudiantes();

    const [modalImportMasivaAbierto, setModalImportMasivaAbierto] = useState(false);
    const [misionActiva, setMisionActiva] = useState<MisionKicho | null>(null);
    const [countdown, setCountdown] = useState('');
    const [generandoData, setGenerandoData] = useState(false);

    // Selección para asignación masiva. Las acciones operan SOLO sobre los seleccionados que
    // siguen visibles con los filtros actuales -- si el usuario cambia un filtro, un alumno
    // que quedó oculto no se modifica "a ciegas".
    const [seleccion, setSeleccion] = useState<Set<string>>(() => new Set());
    const seleccionadosVisibles = useMemo(
        () => estudiantesFiltrados.filter(e => seleccion.has(e.id)),
        [estudiantesFiltrados, seleccion]
    );
    const idsSeleccionadosVisibles = useMemo(() => new Set(seleccionadosVisibles.map(e => e.id)), [seleccionadosVisibles]);
    const todosFiltradosSeleccionados = estudiantesFiltrados.length > 0 && seleccionadosVisibles.length === estudiantesFiltrados.length;

    const toggleSeleccion = (idEstudiante: string) => {
        setSeleccion(prev => {
            const nueva = new Set(prev);
            if (nueva.has(idEstudiante)) nueva.delete(idEstudiante); else nueva.add(idEstudiante);
            return nueva;
        });
    };

    const toggleSeleccionarFiltrados = () => {
        setSeleccion(todosFiltradosSeleccionados ? new Set() : new Set(estudiantesFiltrados.map(e => e.id)));
    };

    const limpiarSeleccion = () => setSeleccion(new Set());

    const esTutor = usuario?.rol === RolUsuario.Tutor;
    const tabPorDefecto: TabId = esTutor ? 'asistencia' : 'directorio';
    // Preserva el fallback actual por rol (esTutor ? 'asistencia' : 'directorio') cuando el
    // query param `?tab=` esta ausente o trae un id invalido -- nunca confia ciegamente en
    // el query string (regla dura del plan "menu mobile acordeon unificado").
    const [activeTab, setActiveTab] = useState<TabId>(() =>
        resolverTabInicial(ESTUDIANTES_TAB_IDS, searchParams.get('tab'), tabPorDefecto)
    );
    const seleccionarTab = (tab: TabId) => {
        setActiveTab(tab);
        sincronizarTabEnUrl(setSearchParams, tab, searchParams);
    };
    // Bug reportado en vivo: el useState de arriba solo lee `?tab=` al MONTAR -- si esta vista
    // ya estaba montada, tocar otro subitem del acordeon mobile (mismo "/estudiantes", distinto
    // ?tab=) no la remonta, y `activeTab` nunca se actualizaba.
    useEffect(() => {
        const tab = resolverTabInicial(ESTUDIANTES_TAB_IDS, searchParams.get('tab'), tabPorDefecto);
        if (tab !== activeTab) {
            setActiveTab(tab);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchParams, tabPorDefecto]);

    // Cargar misión activa para el banner global
    useEffect(() => {
        if (usuario) {
            obtenerMisionActivaTenant(usuario.tenantId)
                .then(setMisionActiva)
                .catch(() => setMisionActiva(null));
        }
    }, [usuario, activeTab]);

    // Timer para el banner global
    useEffect(() => {
        if (!misionActiva) return;
        const interval = setInterval(() => {
            const diff = new Date(misionActiva.fechaExpiracion).getTime() - new Date().getTime();
            if (diff <= 0) { setCountdown('EXPIRADA'); clearInterval(interval); return; }
            const h = Math.floor(diff / (1000 * 60 * 60));
            const m = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
            setCountdown(`${h}h ${m}m restantes`);
        }, 60000);
        return () => clearInterval(interval);
    }, [misionActiva]);

    const renderDirectorio = () => {
        if (cargando) return <TablaEstudiantesSkeleton />;
        if (error) return <ErrorState mensaje={error} onReintentar={cargarEstudiantes} />;

        const tieneEstudiantes = estudiantes.length > 0;
        const filtrosSinResultados = tieneEstudiantes && estudiantesFiltrados.length === 0;

        if (tieneEstudiantes) {
            return (
                <div className="animate-fade-in space-y-4">
                    <FiltrosEstudiantes
                        filtroNombre={filtroNombre}
                        setFiltroNombre={setFiltroNombre}
                        filtroGrupo={filtroGrupo}
                        setFiltroGrupo={setFiltroGrupo}
                        filtroEstado={filtroEstado}
                        setFiltroEstado={setFiltroEstado}
                        filtroGrado={filtroGrado}
                        setFiltroGrado={setFiltroGrado}
                        filtroSede={filtroSede}
                        setFiltroSede={setFiltroSede}
                        sedes={sedesVisibles}
                        onLimpiar={limpiarFiltros}
                        filtrosActivos={filtrosActivos}
                        gruposEntrenamiento={gruposEntrenamiento}
                        filtroGrupoEntrenamiento={filtroGrupoEntrenamiento}
                        setFiltroGrupoEntrenamiento={setFiltroGrupoEntrenamiento}
                    />

                    <AccionesMasivasEstudiantes
                        seleccionados={seleccionadosVisibles}
                        gruposEntrenamiento={gruposEntrenamiento}
                        onAplicar={aplicarCambioMasivoEstudiantes}
                        onLimpiarSeleccion={limpiarSeleccion}
                        onNotificar={mostrarNotificacion}
                    />

                    {filtrosSinResultados ? (
                        <EmptyState Icono={IconoEstudiantes} titulo="Sin resultados" mensaje="Ningún estudiante coincide con los filtros actuales. Prueba a cambiarlos o limpiarlos.">
                            <button
                                onClick={limpiarFiltros}
                                className="bg-tkd-blue text-white px-6 py-2.5 rounded-xl font-black uppercase text-xs tracking-widest shadow-lg hover:bg-blue-800 transition-all active:scale-95 flex items-center justify-center gap-2 mx-auto"
                            >
                                Limpiar Filtros
                            </button>
                        </EmptyState>
                    ) : (
                        <>
                            <div className="mb-4 text-[10px] font-black text-tkd-blue flex justify-between items-center uppercase tracking-widest px-1 gap-4">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={todosFiltradosSeleccionados}
                                        onChange={toggleSeleccionarFiltrados}
                                        aria-label="Seleccionar todos los filtrados"
                                        className="w-4 h-4 accent-tkd-blue"
                                    />
                                    <span>Seleccionar los {estudiantesFiltrados.length} filtrados</span>
                                </label>
                                <div>
                                    <>Mostrando <span className="text-tkd-blue">{startIndex + 1}-{Math.min(endIndex, estudiantesFiltrados.length)}</span> de <span className="text-tkd-blue">{estudiantesFiltrados.length}</span></>
                                </div>
                            </div>
                            <TablaEstudiantes estudiantes={estudiantesPaginados} onEditar={abrirFormulario} onEliminar={abrirConfirmacionEliminar} onVerFirma={abrirModalFirma} onCompartirLink={handleShareLink} onRetirar={retirarEstudiante} onReactivar={reactivarEstudiante} gruposEntrenamiento={gruposEntrenamiento} seleccionados={idsSeleccionadosVisibles} onToggleSeleccion={toggleSeleccion} />
                            {renderPaginacion()}
                        </>
                    )}
                </div>
            );
        }
        return (
            <EmptyState Icono={IconoEstudiantes} titulo="Aún no hay estudiantes" mensaje="Empieza a gestionar tu escuela agregando tu primer estudiante.">
                <div className="flex flex-col gap-4 max-w-xs mx-auto">
                    <button onClick={() => abrirFormulario()} className="bg-tkd-blue text-white px-6 py-3 rounded-xl font-black uppercase text-xs tracking-widest shadow-lg hover:bg-blue-800 transition-all active:scale-95 flex items-center justify-center gap-2">
                        <IconoAgregar className="w-5 h-5" /><span>Agregar Uno a Uno</span>
                    </button>
                    <button onClick={() => setModalImportMasivaAbierto(true)} className="bg-gray-100 text-gray-600 px-6 py-3 rounded-xl font-black uppercase text-xs tracking-widest hover:bg-gray-200 transition-all flex items-center justify-center gap-2">
                        <IconoInformacion className="w-5 h-5" /><span>Carga Masiva (CSV)</span>
                    </button>
                </div>
            </EmptyState>
        );
    }

    const renderPaginacion = () => {
        if (totalPages <= 1) return null;
        return (
            <div className="flex items-center justify-between mt-6 bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
                <button onClick={goToPreviousPage} disabled={currentPage === 1} className="px-5 py-2 bg-gray-50 text-gray-500 font-black uppercase text-[10px] tracking-widest rounded-xl disabled:opacity-30 hover:bg-gray-100 dark:bg-gray-700">Anterior</button>
                <span className="text-xs font-black text-gray-400 uppercase tracking-widest">Pág {currentPage} de {totalPages}</span>
                <button onClick={goToNextPage} disabled={currentPage >= totalPages} className="px-5 py-2 bg-gray-50 text-gray-500 font-black uppercase text-[10px] tracking-widest rounded-xl disabled:opacity-30 hover:bg-gray-100 dark:bg-gray-700">Siguiente</button>
            </div>
        );
    };

    const tabs = [
        { id: 'kicho', label: 'Misión KICHO', icono: IconoCampana, visible: usuario?.rol === RolUsuario.Admin || usuario?.rol === RolUsuario.Editor },
        { id: 'directorio', label: 'Directorio', icono: IconoEstudiantes, visible: !esTutor, iconScale: 'scale-[1.28]' },
        { id: 'asistencia', label: 'Control de Asistencia', icono: IconoControlAsistencia, visible: true, iconScale: 'scale-[1.48]' },
        { id: 'certificados', label: 'Certificaciones', icono: IconoCertificados, visible: !esTutor, iconScale: 'scale-[1.62]' },
        // Modo demo comercial (marketing, ver tipos.ts ConfiguracionClub.esDemoComercial):
        // Carnetización se reserva como valor agregado -- no se muestra en la demo.
        { id: 'carnets', label: 'Carnetización', icono: IconoCarnets, visible: !esTutor && usuario?.rol !== RolUsuario.Asistente && !configClub?.esDemoComercial, iconScale: 'scale-[1.60]' },
    ].filter(t => t.visible);

    return (
        <div className="p-4 sm:p-8 space-y-8">
            {/* BANNER GLOBAL DE MISIÓN KICHO ACTIVA */}
            <AnimatePresence>
                {misionActiva && activeTab !== 'kicho' && (
                    <motion.div
                        initial={{ y: -50, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -50, opacity: 0 }}
                        className="bg-tkd-blue/10 border border-tkd-blue/20 p-4 rounded-[1.5rem] flex flex-col sm:flex-row justify-between items-center gap-4 shadow-sm"
                    >
                        <div className="flex items-center gap-4">
                            <div className="w-10 h-10 bg-tkd-blue text-white rounded-xl flex items-center justify-center shadow-lg"><IconoCampana className="w-5 h-5 animate-bounce" /></div>
                            <div>
                                <p className="text-[10px] font-black uppercase text-tkd-blue tracking-widest">Protocolo de Onboarding Activo</p>
                                <p className="text-xs font-bold text-gray-600 dark:text-gray-300">Tus alumnos están enviando sus datos. Revisa la pestaña Misión KICHO.</p>
                            </div>
                        </div>
                        <div className="flex items-center gap-3">
                            <div className="bg-tkd-red/10 text-tkd-red px-4 py-1.5 rounded-full text-[10px] font-black uppercase border border-tkd-red/20">{countdown}</div>
                            <button onClick={() => seleccionarTab('kicho')} className="text-xs font-black uppercase text-tkd-blue hover:underline">Gestionar Registro →</button>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            <header className="flex flex-col md:flex-row gap-6 justify-between items-start md:items-center">
                <div>
                    <h1 className="text-3xl font-black text-gray-900 dark:text-white uppercase tracking-tight leading-none flex items-center gap-3">
                        Hub de Estudiantes
                        <span className="text-[10px] bg-tkd-blue/10 text-tkd-blue px-2 py-0.5 rounded-lg border border-tkd-blue/20">v2.1</span>
                    </h1>
                    <div className="flex items-center gap-4 mt-2">
                        <p className="text-[10px] font-black text-gray-500 dark:text-gray-400 uppercase tracking-[0.2em]">Gestión centralizada de la base técnica</p>
                        <div className="h-4 w-px bg-gray-200 dark:bg-gray-700 hidden sm:block"></div>
                        {/* SDD pricing-cupo-real (Bloque 4, capacidad-tenant: "Sin tope duro de
                            matrícula"): ya no hay un límite de plan contra el cual mostrar una
                            barra de capacidad -- solo el conteo real, que es exactamente lo que
                            factura calcularFacturacionMensual. */}
                        <div className="flex flex-col">
                            <span className="text-xs font-black text-tkd-dark dark:text-white leading-none">
                                {estudiantes.length}
                            </span>
                            <span className="text-[9px] font-bold text-gray-400 uppercase tracking-tighter">Estudiantes Activos</span>
                        </div>
                    </div>
                </div>

                {activeTab === 'directorio' && (
                    <div className="flex items-center gap-2 w-full md:w-auto">
                        <button onClick={exportarCSV} disabled={estudiantesFiltrados.length === 0} className="bg-green-600 text-white p-3 rounded-xl hover:bg-green-700 transition-all shadow-lg" title="Exportar CSV"><IconoExportar className="w-5 h-5" /></button>
                        <button onClick={() => setModalImportMasivaAbierto(true)} className="bg-white text-tkd-blue border-2 border-tkd-blue/20 px-4 py-3 rounded-xl font-black uppercase text-[10px] tracking-widest hover:bg-blue-50 transition-all flex items-center justify-center gap-2"><IconoInformacion className="w-4 h-4" /><span>Importar CSV</span></button>
                        {(usuario?.email === 'aliantlab@gmail.com' || usuario?.rol === 'SuperAdmin') && (
                            <button
                                disabled={generandoData}
                                onClick={async () => {
                                    if (window.confirm("¿Generar 10 estudiantes de prueba?")) {
                                        setGenerandoData(true);
                                        try {
                                            const { generarEstudiantesFicticios } = await import('../utils/userSeeder');
                                            await generarEstudiantesFicticios(10, usuario.sedeId || '1', usuario.tenantId);
                                            mostrarNotificacion("10 Estudiantes ficticios inyectados con éxito.", "success");
                                            cargarEstudiantes();
                                        } catch (err: any) {
                                            mostrarNotificacion(err.message || "Error al generar data de prueba", "error");
                                        } finally {
                                            setGenerandoData(false);
                                        }
                                    }
                                }}
                                className={`${generandoData ? 'opacity-50 cursor-not-allowed' : ''} bg-purple-600 text-white px-4 py-3 rounded-xl font-black uppercase text-[10px] tracking-widest hover:bg-purple-700 transition-all flex items-center justify-center gap-2`}
                            >
                                {generandoData ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : <span>Generar Data Test</span>}
                            </button>
                        )}
                        <button onClick={() => abrirFormulario()} className="flex-1 md:flex-none bg-tkd-blue text-white px-8 py-3 rounded-xl font-black uppercase text-xs tracking-widest shadow-xl hover:bg-blue-800 transition-all flex items-center justify-center gap-3"><IconoAgregar className="w-5 h-5" /><span>Nuevo Alumno</span></button>
                    </div>
                )
                }
            </header >

            {/* BARRA DE NAVEGACIÓN: oculta en mobile (<768px) -- el acordeón del drawer ya
                cubre esta navegación con texto completo, sin duplicar switcher ni depender de
                scroll horizontal con solo íconos. Sigue igual en desktop. */}
            < div className="hidden md:block bg-white dark:bg-gray-800 p-1.5 rounded-[2rem] shadow-sm border border-gray-100 dark:border-gray-700 w-full md:w-fit overflow-hidden" >
                <div className="flex flex-row overflow-x-auto no-scrollbar gap-1">
                    {tabs.map(tab => (
                        <button
                            key={tab.id}
                            onClick={() => seleccionarTab(tab.id as TabId)}
                            className={`flex-shrink-0 flex items-center justify-center gap-3 px-6 py-4 md:py-3 rounded-[1.5rem] text-[10px] font-black uppercase tracking-widest transition-all ${activeTab === tab.id ? 'bg-tkd-dark text-white shadow-xl scale-[1.01] md:scale-[1.02]' : 'text-gray-400 hover:text-tkd-blue hover:bg-gray-50 dark:hover:bg-white/5'}`}
                            title={tab.label}
                        >
                            <tab.icono className={`w-[30px] h-[30px] md:w-6 md:h-6 ${tab.iconScale || ''} ${activeTab === tab.id ? 'text-tkd-red' : ''}`} />
                            <span className="hidden md:inline">{tab.label}</span>
                            {tab.id === 'kicho' && <div className="w-2 h-2 bg-tkd-red rounded-full animate-pulse flex-shrink-0"></div>}
                        </button>
                    ))}
                </div>
            </div >

            <div className="min-h-[400px]">
                {activeTab === 'kicho' && <div className="animate-fade-in"><VistaMisionKicho guardarEstudiante={guardarEstudiante} cargandoAccion={cargandoAccion} /></div>}
                {activeTab === 'directorio' && renderDirectorio()}
                {activeTab === 'asistencia' && <div className="animate-fade-in"><VistaGestionClase /></div>}
                {activeTab === 'carnets' && !configClub?.esDemoComercial && <div className="animate-fade-in"><VistaCarnetizacion /></div>}
                {activeTab === 'certificados' && <div className="animate-fade-in"><VistaCertificaciones /></div>}
            </div>

            {modalFormularioAbierto && <FormularioEstudiante abierto={modalFormularioAbierto} onCerrar={cerrarFormulario} onGuardar={guardarEstudiante} estudianteActual={estudianteEnEdicion} cargando={cargandoAccion} />}
            {modalConfirmacionAbierto && estudianteAEliminar && <ModalConfirmacion abierto={modalConfirmacionAbierto} titulo="Baja de Estudiante" mensaje={`¿Confirmas dar de baja definitiva a ${estudianteAEliminar.nombres} ${estudianteAEliminar.apellidos}?`} onCerrar={cerrarConfirmacion} onConfirmar={confirmarEliminacion} cargando={cargandoAccion} />}
            {modalFirmaAbierto && firmaParaVer && <ModalVerFirma abierto={modalFirmaAbierto} onCerrar={cerrarModalFirma} firmaDigital={firmaParaVer.firma} nombreTutor={firmaParaVer.tutor} />}
            {modalImportMasivaAbierto && <ModalImportacionMasiva abierto={modalImportMasivaAbierto} onCerrar={() => setModalImportMasivaAbierto(false)} onExito={() => { setModalImportMasivaAbierto(false); cargarEstudiantes(); }} />}
        </div >
    );
};
