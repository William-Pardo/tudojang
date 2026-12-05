import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import BrandingProvider, { useTenant } from './BrandingProvider';
import { useAuth } from '../context/AuthContext';

jest.mock('../context/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../servicios/configuracionApi', () => ({
    buscarTenantPorSlug: jest.fn(),
    obtenerConfiguracionClub: jest.fn(),
}));
jest.mock('../vistas/PasarelaPagos', () => () => <div>Pantalla de Pago</div>);

const { buscarTenantPorSlug, obtenerConfiguracionClub } = jest.requireMock('../servicios/configuracionApi');
const useAuthMock = useAuth as jest.Mock;

const Sonda: React.FC = () => {
    const { tenant, estaCargado } = useTenant();
    if (!estaCargado) return <div>Cargando…</div>;
    return <div data-testid="sonda">{tenant?.nombreClub || 'SIN TENANT'} / {tenant?.tenantId}</div>;
};

const renderConRuta = (ruta: string) => render(
    <MemoryRouter initialEntries={[ruta]}>
        <BrandingProvider>
            <Sonda />
        </BrandingProvider>
    </MemoryRouter>
);

beforeEach(() => {
    jest.clearAllMocks();
    useAuthMock.mockReturnValue({ usuario: null });
});

test('sin ?club y sin sesion, usa el tenant generico por defecto (comportamiento previo intacto)', async () => {
    renderConRuta('/censo/mision-1');

    await waitFor(() => expect(screen.getByTestId('sonda')).toBeInTheDocument());
    expect(screen.getByTestId('sonda').textContent).toContain('Tudojang SaaS');
    expect(buscarTenantPorSlug).not.toHaveBeenCalled();
});

test('con ?club=slug resuelve el tenant real via buscarTenantPorSlug, no el generico', async () => {
    buscarTenantPorSlug.mockResolvedValue({
        tenantId: 'tnt-gajog', nombreClub: 'Gajog TKD', slug: 'gajog', estadoSuscripcion: 'demo',
    });

    renderConRuta('/censo/directo?club=gajog');

    await waitFor(() => expect(screen.getByTestId('sonda')).toBeInTheDocument());
    expect(screen.getByTestId('sonda').textContent).toContain('Gajog TKD');
    expect(screen.getByTestId('sonda').textContent).toContain('tnt-gajog');
    expect(buscarTenantPorSlug).toHaveBeenCalledWith('gajog');
});

test('con ?club=slug NO bloquea con la pantalla de suscripcion vencida, aunque el tenant este suspendido', async () => {
    buscarTenantPorSlug.mockResolvedValue({
        tenantId: 'tnt-vencido', nombreClub: 'Club Vencido', slug: 'vencido', estadoSuscripcion: 'suspendido',
        fechaVencimiento: '2020-01-01',
    });

    renderConRuta('/censo/directo?club=vencido');

    await waitFor(() => expect(screen.getByTestId('sonda')).toBeInTheDocument());
    expect(screen.queryByText('Pantalla de Pago')).not.toBeInTheDocument();
});

test('si el club del query param no existe, muestra error en vez de caer al tenant generico', async () => {
    buscarTenantPorSlug.mockResolvedValue(null);

    renderConRuta('/censo/directo?club=no-existe');

    await waitFor(() => expect(screen.getByText(/Escuela No Encontrada/i)).toBeInTheDocument());
    expect(screen.getByText(/no-existe.*no registrada/i)).toBeInTheDocument();
});

test('una sesion autenticada tiene prioridad sobre ?club= en la URL', async () => {
    useAuthMock.mockReturnValue({ usuario: { tenantId: 'tnt-sesion' } });
    obtenerConfiguracionClub.mockResolvedValue({
        tenantId: 'tnt-sesion', nombreClub: 'Mi Propio Club', estadoSuscripcion: 'activo', fechaVencimiento: '2099-01-01',
    });

    renderConRuta('/censo/directo?club=otro-club-distinto');

    await waitFor(() => expect(screen.getByTestId('sonda')).toBeInTheDocument());
    expect(screen.getByTestId('sonda').textContent).toContain('Mi Propio Club');
    expect(buscarTenantPorSlug).not.toHaveBeenCalled();
});

test('al restaurar sesion sobre tenant generico inicial, oculta PLATFORM_INIT_PENDING hasta resolver el club real', async () => {
    useAuthMock.mockReturnValue({ usuario: null });
    let resolverConfig!: (valor: any) => void;
    obtenerConfiguracionClub.mockImplementation(() => new Promise((resolve) => {
        resolverConfig = resolve;
    }));

    const { rerender } = renderConRuta('/estudiantes?tab=carnets');
    await waitFor(() => expect(screen.getByTestId('sonda').textContent).toContain('PLATFORM_INIT_PENDING'));

    // Al autenticarse en F5/reapertura, NO debe renderizar PLATFORM_INIT_PENDING ni un frame mientras consulta Firestore
    useAuthMock.mockReturnValue({ usuario: { tenantId: 'tnt-real' } });
    rerender(
        <MemoryRouter initialEntries={['/estudiantes?tab=carnets']}>
            <BrandingProvider>
                <Sonda />
            </BrandingProvider>
        </MemoryRouter>
    );

    expect(screen.queryByTestId('sonda')).not.toBeInTheDocument();

    resolverConfig({
        tenantId: 'tnt-real', nombreClub: 'Academia Real', estadoSuscripcion: 'activo', fechaVencimiento: '2099-01-01', onboardingStep: 5,
    });

    await waitFor(() => expect(screen.getByTestId('sonda')).toBeInTheDocument());
    expect(screen.getByTestId('sonda').textContent).toContain('Academia Real / tnt-real');
});

test('con fixture Cypress E2E y usuario autenticado no queda atrapado en Sincronizando', async () => {
    (window as any).Cypress = true;
    (window as any).__TUDOJANG_E2E_TENANT__ = {
        tenantId: 'tnt-e2e',
        nombreClub: 'Club E2E',
    };
    useAuthMock.mockReturnValue({ usuario: { tenantId: 'tnt-e2e' } });

    try {
        renderConRuta('/');
        await waitFor(() => expect(screen.getByTestId('sonda')).toBeInTheDocument());
        expect(screen.getByTestId('sonda').textContent).toContain('Club E2E / tnt-e2e');
        expect(obtenerConfiguracionClub).not.toHaveBeenCalled();
    } finally {
        delete (window as any).Cypress;
        delete (window as any).__TUDOJANG_E2E_TENANT__;
    }
});

test('ignora respuestas tardias de un tenantId anterior al cambiar de cuenta y resuelve fallback ante error', async () => {
    let resolverPrimero!: (valor: any) => void;
    let resolverSegundo!: (valor: any) => void;
    obtenerConfiguracionClub
        .mockImplementationOnce(() => new Promise((resolve) => { resolverPrimero = resolve; }))
        .mockImplementationOnce(() => new Promise((resolve) => { resolverSegundo = resolve; }))
        .mockRejectedValueOnce(new Error('network down'));

    useAuthMock.mockReturnValue({ usuario: { tenantId: 'tnt-uno' } });
    const { rerender } = renderConRuta('/');

    useAuthMock.mockReturnValue({ usuario: { tenantId: 'tnt-dos' } });
    rerender(
        <MemoryRouter initialEntries={['/']}>
            <BrandingProvider>
                <Sonda />
            </BrandingProvider>
        </MemoryRouter>
    );

    resolverSegundo({
        tenantId: 'tnt-dos', nombreClub: 'Club Dos', estadoSuscripcion: 'activo', fechaVencimiento: '2099-01-01',
    });
    await waitFor(() => expect(screen.getByTestId('sonda').textContent).toContain('Club Dos / tnt-dos'));

    // Una respuesta vieja que llega después no debe pisar al tenant actual ni bloquear la UI
    resolverPrimero({
        tenantId: 'tnt-uno', nombreClub: 'Club Uno Viejo', estadoSuscripcion: 'activo', fechaVencimiento: '2099-01-01',
    });
    expect(screen.getByTestId('sonda').textContent).toContain('Club Dos / tnt-dos');

    // Si falla obtenerConfiguracionClub, cae al fallback sin quedarse colgado en Sincronizando
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        useAuthMock.mockReturnValue({ usuario: { tenantId: 'tnt-fallo' } });
        rerender(
            <MemoryRouter initialEntries={['/']}>
                <BrandingProvider>
                    <Sonda />
                </BrandingProvider>
            </MemoryRouter>
        );
        await waitFor(() => expect(screen.getByTestId('sonda').textContent).toContain('PLATFORM_INIT_PENDING'));
    } finally {
        consoleErrorSpy.mockRestore();
    }
});
