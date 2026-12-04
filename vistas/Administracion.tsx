
// vistas/Administracion.tsx
import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import VistaDashboard from './Dashboard';
import VistaFinanzas from './Finanzas';
import VistaAgenda from './admin/AgendaView';
import { IconoResumenAdministracion, IconoTesoreria, IconoAnalisis, IconoAgenda, IconoLogoOficial, IconoValidarPagos, IconoHistorial, IconoAlertas } from '../components/Iconos';
import { useNotificacion } from '../context/NotificacionContext';
import { useEstudiantes, useConfiguracion } from '../context/DataContext';
import { EstadoPago } from '../tipos';
import PanelValidacionPagos from '../components/Pagos/PanelValidacionPagos';
import HistorialValidaciones from '../components/Pagos/HistorialValidaciones';
import { resolverTabInicial, sincronizarTabEnUrl } from '../utils/navegacion/resolverTabInicial';
import PanelIndicadoresEstudiante from '../components/academico/PanelIndicadoresEstudiante';

type AdminTab = 'resumen' | 'tesoreria' | 'horarios' | 'validar' | 'historial' | 'analisis' | 'indicadores';

// Ids validos para el deep-link `?tab=` del acordeon mobile (ver
// components/navegacion/menuMobileHijos.tsx::hijosAdministracion) -- MISMO orden y valores
// que el array `tabs` de mas abajo.
const ADMIN_TAB_IDS: readonly AdminTab[] = ['resumen', 'tesoreria', 'validar', 'historial', 'horarios', 'analisis', 'indicadores'];

const VistaAdministracion: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const [activeTab, setActiveTab] = useState<AdminTab>(() =>
        resolverTabInicial(ADMIN_TAB_IDS, searchParams.get('tab'), 'resumen')
    );
    const seleccionarTab = (tab: AdminTab) => {
        setActiveTab(tab);
        sincronizarTabEnUrl(setSearchParams, tab, searchParams);
    };
    // Bug reportado en vivo: el useState de arriba solo lee `?tab=` al MONTAR. Como esta
    // vista suele ya estar montada (ruta "/", entrada por defecto de varios roles), tocar un
    // subitem del acordeon mobile que apunta aca (ej. "/?tab=validar") no remonta el
    // componente -- sin este efecto, `activeTab` nunca se actualizaba y el deep-link no hacia
    // nada (siempre quedaba en la pestaña con la que se monto la primera vez).
    useEffect(() => {
        const tab = resolverTabInicial(ADMIN_TAB_IDS, searchParams.get('tab'), 'resumen');
        if (tab !== activeTab) {
            setActiveTab(tab);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchParams]);
    const { estudiantes, actualizarEstudiante } = useEstudiantes();
    const { configClub } = useConfiguracion();
    const { mostrarNotificacion } = useNotificacion();
    const [procesandoMora, setProcesandoMora] = useState(false);

    const tabs = [
        { id: 'resumen', label: 'Resumen', icono: IconoResumenAdministracion, iconScale: 'scale-[1.34]' },
        { id: 'tesoreria', label: 'Tesorería', icono: IconoTesoreria, iconScale: 'scale-[1.45]' },
        { id: 'validar', label: 'Validar Pagos', icono: IconoValidarPagos, iconScale: 'scale-[1.61]' },
        { id: 'historial', label: 'Historial de Validaciones', icono: IconoHistorial },
        { id: 'horarios', label: 'Agenda', icono: IconoAgenda, iconScale: 'scale-[1.62]' },
        { id: 'analisis', label: 'Análisis', icono: IconoAnalisis },
        { id: 'indicadores', label: 'Radar de Alumnos', icono: IconoAlertas },
    ];

    const aplicarRecargosMora = async () => {
        const vencidos = estudiantes.filter(e => e.estadoPago === EstadoPago.Vencido && e.saldoDeudor > 0);
        if (vencidos.length === 0) {
            mostrarNotificacion("No hay estudiantes con cartera vencida hoy.", "info");
            return;
        }

        setProcesandoMora(true);
        try {
            const porcentaje = configClub?.moraPorcentaje || 5; // Fallback 5%
            for (const est of vencidos) {
                const recargo = Math.round(est.saldoDeudor * (porcentaje / 100));
                await actualizarEstudiante({
                    ...est,
                    saldoDeudor: est.saldoDeudor + recargo,
                    // Se podría inyectar una nota en el historial aquí
                });
            }
            mostrarNotificacion(`Recargos del ${porcentaje}% aplicados a ${vencidos.length} alumnos.`, "success");
        } catch (e) {
            mostrarNotificacion("Fallo al procesar sobrecargos masivos.", "error");
        } finally {
            setProcesandoMora(false);
        }
    };

    return (
        <div className="min-w-0 px-3.5 py-4 sm:p-10 space-y-8 sm:space-y-10 animate-fade-in">
            <header className="flex flex-col md:flex-row gap-6 md:gap-8 justify-between items-start md:items-center">
                <div className="min-w-0">
                    <h1 className="text-2xl sm:text-4xl font-black text-gray-900 dark:text-white uppercase tracking-tighter leading-tight sm:leading-none break-words">Administración</h1>
                    <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.25em] sm:tracking-[0.4em] mt-2">Monitoreo de Salud Institucional</p>
                </div>

                {/* ACCIÓN DE MORA ESTRATÉGICA */}
                <button
                    onClick={aplicarRecargosMora}
                    disabled={procesandoMora}
                    className="bg-white dark:bg-gray-800 border-2 border-tkd-red/20 hover:border-tkd-red px-8 py-4 rounded-2xl font-black uppercase text-[10px] text-tkd-red tracking-widest shadow-soft transition-all active:scale-95 disabled:opacity-50 flex items-center gap-3"
                >
                    {procesandoMora ? <div className="w-4 h-4 border-2 border-tkd-red border-t-transparent rounded-full animate-spin"></div> : <IconoLogoOficial className="w-4 h-4" />}
                    Ejecutar Sobrecargos Mora ({configClub?.moraPorcentaje || 5}%)
                </button>
            </header>

            {/* SUBMENÚ PREMIUM: Estilo Hardware Segmented Control -- oculto en mobile (<768px):
                el acordeón del drawer ya cubre esta navegación con texto completo y sin scroll
                horizontal escondido (este switcher ni siquiera mostraba el label en mobile,
                solo íconos). Mantener las DOS navegaciones visibles era redundante y confuso;
                queda solo en desktop, sin cambios ahí. */}
            <div className="hidden md:block bg-white dark:bg-gray-800/50 p-1.5 rounded-[2rem] shadow-soft border border-gray-100 dark:border-white/5 w-full md:w-fit">
                <div className="flex flex-row overflow-x-auto no-scrollbar gap-1">
                    {tabs.map(tab => (
                        <button
                            key={tab.id}
                            onClick={() => seleccionarTab(tab.id as AdminTab)}
                            className={`flex-shrink-0 flex items-center justify-center gap-3 px-6 py-4 md:px-8 md:py-3 rounded-[1.5rem] text-[10px] font-black uppercase tracking-widest transition-all ${activeTab === tab.id
                                ? 'bg-tkd-dark text-white shadow-xl scale-[1.01] md:scale-[1.03] z-10'
                                : 'text-gray-400 hover:text-tkd-blue hover:bg-gray-50 dark:hover:bg-white/5'
                                }`}
                        >
                            <tab.icono className={`w-[30px] h-[30px] md:w-6 md:h-6 ${tab.iconScale || ''} ${activeTab === tab.id ? 'text-tkd-red' : ''}`} />
                            <span className="hidden md:inline">{tab.label}</span>
                        </button>
                    ))}
                </div>
            </div>

            {/* CONTENIDO DINÁMICO */}
            <div className="min-h-[500px] relative z-40">
                {activeTab === 'resumen' && <VistaDashboard isSubView={true} />}
                {activeTab === 'tesoreria' && <VistaFinanzas isSubView={true} initialView="diario" />}
                {activeTab === 'validar' && <PanelValidacionPagos />}
                {activeTab === 'historial' && <HistorialValidaciones />}
                {activeTab === 'horarios' && <VistaAgenda />}
                {activeTab === 'analisis' && <VistaFinanzas isSubView={true} initialView="analitica" />}
                {activeTab === 'indicadores' && <PanelIndicadoresEstudiante />}
            </div>
        </div>
    );
};

export default VistaAdministracion;
