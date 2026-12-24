import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  createMemoryHistory, createRootRouteWithContext, createRoute, createRouter,
  Outlet, RouterProvider,
} from "@tanstack/react-router";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), onAuthStateChange: vi.fn(), unsubscribe: vi.fn(),
  empresas: vi.fn(), historico: vi.fn(), resumo: vi.fn(), rankings: vi.fn(), clientes: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: mocks } }));
vi.mock("@/service/empresa.service", () => ({ listarEmpresasDoUsuario: mocks.empresas }));
vi.mock("@/service/vendas-consultas.service", () => ({
  listarHistoricoVendas: mocks.historico,
  obterResumoComercialVendas: mocks.resumo,
  obterRankingsVendas: mocks.rankings,
  listarClientesVendas: mocks.clientes,
}));

import { RootAuthBoundary } from "./__root";
import { Route as AuthenticatedRoute } from "./_authenticated/route";
import { authLifecycleFor, useAuthLifecycle } from "@/contexts/AuthLifecycleContext";
import { useEmpresa } from "@/contexts/EmpresaContext";
import {
  useClientesVendas, useHistoricoVendas, useRankingsVendas, useResumoComercialVendas,
} from "@/hooks/useVendasConsultas";
import { consultaEfetivaHistoricoVendas, queryKeys } from "@/constants/queryKeys";

const empresaA = { empresaId: "empresa-a", nome: "Empresa A", role: "admin" as const };
const empresaB = { empresaId: "empresa-b", nome: "Empresa B", role: "user" as const };
const pagina = (id: string) => ({ items: [{ id }], total: 1, page: 1, pageSize: 50, totalPages: 1 });
const totais = { vendas: 0, faturamento: 0, lucro: 0, quantidade: 0 };
const respostaResumo = { atual: totais, temAnterior: false, anterior: null };
const respostaRankings = { maisVendidos: [], maisLucrativos: [], menosRentaveis: [] };
const respostaClientes = { items: [], total: 0 };
const clientes: QueryClient[] = [];
let listener: ((event: AuthChangeEvent, session: Session | null) => void) | undefined;
const sessao = (id: string) => ({ user: { id } }) as Session;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

function montar(identidadeInicial: string | null = "a",
  confirmacaoInicial?: Promise<{ data: { user: { id: string } }; error: null }>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clientes.push(client);
  let identidade = identidadeInicial;
  mocks.getUser.mockImplementation(() => confirmacaoInicial ?? Promise.resolve({
    data: { user: identidade ? { id: identidade } : null }, error: null,
  }));
  type Estado = {
    auth: ReturnType<typeof useAuthLifecycle>;
    empresa: ReturnType<typeof useEmpresa>;
    primeiro: ReturnType<typeof useHistoricoVendas>;
    segundo: ReturnType<typeof useHistoricoVendas>;
    resumo: ReturnType<typeof useResumoComercialVendas>;
    rankings: ReturnType<typeof useRankingsVendas>;
    clientes: ReturnType<typeof useClientesVendas>;
  };
  let atual: Estado | null = null;
  function Protegido() {
    const auth = useAuthLifecycle();
    const empresa = useEmpresa();
    const primeiro = useHistoricoVendas();
    const segundo = useHistoricoVendas();
    const resumo = useResumoComercialVendas();
    const rankings = useRankingsVendas();
    const clientes = useClientesVendas();
    atual = { auth, empresa, primeiro, segundo, resumo, rankings, clientes };
    return <div>
      <span data-testid="identidade">{auth.userId}</span>
      <span data-testid="empresa">{empresa.prontidao.empresaId ?? empresa.prontidao.estado}</span>
      <span data-testid="venda">{primeiro.data?.items[0]?.id ?? "sem dados"}</span>
    </div>;
  }
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    component: () => <RootAuthBoundary queryClient={client} invalidateRoute={() => router.invalidate()}>
      <Outlet />
    </RootAuthBoundary>,
  });
  const authenticated = AuthenticatedRoute.update({
    id: "/_authenticated", getParentRoute: () => root,
  } as never);
  const protectedRoute = createRoute({ getParentRoute: () => authenticated,
    path: "/painel-teste", component: Protegido });
  const publicRoute = createRoute({ getParentRoute: () => root,
    path: "/auth", component: () => <div>Login público</div> });
  const router = createRouter({
    routeTree: root.addChildren([authenticated.addChildren([protectedRoute]), publicRoute]),
    history: createMemoryHistory({ initialEntries: ["/painel-teste"] }),
    context: { queryClient: client },
  });
  const view = render(<RouterProvider router={router} />);
  return {
    client, router, view, estado: () => atual,
    identificar: (id: string | null) => { identidade = id; },
    emitir: (evento: AuthChangeEvent, id: string | null) => {
      act(() => { listener?.(evento, id ? sessao(id) : null); });
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem("empresa_atual:a", "empresa-a");
  localStorage.setItem("empresa_atual:b", "empresa-a");
  mocks.onAuthStateChange.mockImplementation((callback) => {
    listener = callback;
    return { data: { subscription: { unsubscribe: mocks.unsubscribe } } };
  });
  mocks.empresas.mockResolvedValue([empresaA, empresaB]);
  mocks.historico.mockResolvedValue(pagina("a"));
  mocks.resumo.mockResolvedValue(respostaResumo);
  mocks.rankings.mockResolvedValue(respostaRankings);
  mocks.clientes.mockResolvedValue(respostaClientes);
});
afterEach(() => {
  cleanup(); listener = undefined;
  clientes.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

describe("fronteira, empresa e consultas de Vendas com router em memória", () => {
  it("não consulta os quatro services antes da confirmação da identidade e dos vínculos", async () => {
    const pendente = deferred<{ data: { user: { id: string } }; error: null }>();
    const h = montar("a", pendente.promise);
    expect(screen.queryByTestId("venda")).toBeNull();
    expect(mocks.empresas).not.toHaveBeenCalled();
    expect(mocks.historico).not.toHaveBeenCalled();
    expect(mocks.resumo).not.toHaveBeenCalled();
    expect(mocks.rankings).not.toHaveBeenCalled();
    expect(mocks.clientes).not.toHaveBeenCalled();
    pendente.resolve({ data: { user: { id: "a" } }, error: null });
    await waitFor(() => expect(h.estado()?.primeiro.status).toBe("sucesso"));
    expect(h.estado()?.resumo.status).toBe("sucesso");
    expect(h.estado()?.rankings.status).toBe("sucesso");
    expect(h.estado()?.clientes.status).toBe("sucesso");
    h.view.unmount();
  });

  it("isola dois usuários da mesma empresa, respostas tardias e novo login da mesma identidade", async () => {
    const antiga = deferred<ReturnType<typeof pagina>>();
    mocks.historico.mockReturnValueOnce(antiga.promise).mockResolvedValue(pagina("b"));
    const h = montar();
    await waitFor(() => expect(mocks.historico).toHaveBeenCalledTimes(1));
    expect(h.estado()?.primeiro.data).toBeUndefined();
    expect(h.estado()?.resumo.status).toBe("sucesso");
    expect(h.estado()?.rankings.status).toBe("sucesso");
    expect(h.estado()?.clientes.status).toBe("sucesso");
    const sinalAntigo = mocks.historico.mock.lastCall?.[1] as AbortSignal;
    const chaveLegada = queryKeys.vendas.empresa("empresa-a");
    h.client.setQueryData(chaveLegada, "legado");

    h.identificar("b");
    h.emitir("SIGNED_IN", "b");
    expect(screen.queryByTestId("venda")).toBeNull();
    await waitFor(() => expect(screen.getByTestId("venda").textContent).toBe("b"));
    expect(screen.getByTestId("identidade").textContent).toBe("b");
    expect(sinalAntigo.aborted).toBe(true);
    expect(h.client.getQueryData(chaveLegada)).toBe("legado");
    expect(h.client.getQueryData(queryKeys.empresas.usuario("a"))).toBeUndefined();
    antiga.resolve(pagina("a-atrasada"));
    await act(async () => { await antiga.promise; });
    expect(screen.getByTestId("venda").textContent).toBe("b");

    const geracao = authLifecycleFor(h.client).getSnapshot().generation;
    const chamadas = mocks.historico.mock.calls.length;
    h.emitir("TOKEN_REFRESHED", "b");
    expect(authLifecycleFor(h.client).getSnapshot().generation).toBe(geracao);
    expect(mocks.historico).toHaveBeenCalledTimes(chamadas);
    h.emitir("SIGNED_IN", "b");
    await waitFor(() => expect(h.estado()?.primeiro.status).toBe("sucesso"));
    expect(authLifecycleFor(h.client).getSnapshot().generation).toBe(geracao);
    await waitFor(() => expect(h.client.getQueryState(chaveLegada)?.isInvalidated).toBe(true));

    h.identificar(null);
    h.emitir("SIGNED_OUT", null);
    await waitFor(() => expect(screen.getByText("Login público")).toBeTruthy());
    expect(h.client.getQueryData(queryKeys.vendas.consultas.historico(
      "empresa-a", "b", consultaEfetivaHistoricoVendas({})))).toBeUndefined();
    expect(h.client.getQueryData(chaveLegada)).toBe("legado");
    h.identificar("b");
    mocks.historico.mockResolvedValue(pagina("b-novo-login"));
    h.emitir("SIGNED_IN", "b");
    await act(async () => {
      h.router.history.push("/painel-teste");
      await h.router.load();
    });
    await waitFor(() => expect(screen.getByTestId("venda").textContent).toBe("b-novo-login"));
    expect(mocks.empresas).toHaveBeenCalledWith("b");
    expect(mocks.onAuthStateChange).toHaveBeenCalledTimes(1);
    h.view.unmount();
  });

  it("bloqueia respostas de outra empresa e vínculos falhos ou revogados", async () => {
    const antiga = deferred<ReturnType<typeof pagina>>();
    mocks.historico.mockReturnValueOnce(antiga.promise).mockResolvedValue(pagina("empresa-b"));
    const h = montar();
    await waitFor(() => expect(mocks.historico).toHaveBeenCalledTimes(1));
    act(() => { h.estado()?.empresa.selecionarEmpresa("empresa-b"); });
    await waitFor(() => expect(screen.getByTestId("venda").textContent).toBe("empresa-b"));
    antiga.resolve(pagina("empresa-a-atrasada"));
    await act(async () => { await antiga.promise; });
    expect(screen.getByTestId("venda").textContent).toBe("empresa-b");

    const falha = new Error("vínculos indisponíveis");
    mocks.empresas.mockRejectedValue(falha);
    h.emitir("INITIAL_SESSION", "a");
    await waitFor(() => expect(h.estado()?.empresa.prontidao.estado).toBe("vinculos-erro"));
    expect(h.estado()?.empresa.prontidao.erro).toBe(falha);
    expect(h.estado()?.primeiro.data).toBeUndefined();
    const chamadas = mocks.historico.mock.calls.length;
    await expect(h.estado()?.primeiro.refetch()).rejects.toThrow("Contexto de Vendas");
    expect(mocks.historico).toHaveBeenCalledTimes(chamadas);

    mocks.empresas.mockResolvedValue([empresaA]);
    h.emitir("INITIAL_SESSION", "a");
    await waitFor(() => expect(h.estado()?.empresa.prontidao.estado).toBe("pronto"));
    expect(h.estado()?.empresa.prontidao.empresaId).toBe("empresa-a");
    expect(screen.getByTestId("venda").textContent).not.toBe("empresa-b");
    h.view.unmount();
  });

  it("compartilha 42501 após sucesso e impede invalidação e refetch até reconfirmação", async () => {
    const h = montar();
    await waitFor(() => expect(h.estado()?.primeiro.status).toBe("sucesso"));
    const erro = { code: "42501", status: 403, message: "Acesso negado." };
    mocks.historico.mockRejectedValue(erro);
    await expect(h.estado()?.primeiro.refetch()).rejects.toBe(erro);
    await waitFor(() => expect(h.estado()?.segundo.error).toBe(erro));
    expect(h.estado()?.primeiro.data).toBeUndefined();
    expect(h.estado()?.segundo.data).toBeUndefined();
    const chamadas = mocks.historico.mock.calls.length;
    await h.client.invalidateQueries({ queryKey: queryKeys.vendas.empresa("empresa-a") });
    await expect(h.estado()?.segundo.refetch()).rejects.toBe(erro);
    expect(mocks.historico).toHaveBeenCalledTimes(chamadas);
    mocks.historico.mockResolvedValue(pagina("reconfirmada"));
    h.emitir("INITIAL_SESSION", "a");
    await waitFor(() => expect(screen.getByTestId("venda").textContent).toBe("reconfirmada"));
    h.view.unmount();
  });

  it("invalidação de vínculos sem refetch bloqueia callbacks e dados imediatamente", async () => {
    const h = montar();
    await waitFor(() => expect(h.estado()?.primeiro.status).toBe("sucesso"));
    const antigo = h.estado()!.primeiro.refetch;
    const chamadas = mocks.empresas.mock.calls.length;
    await h.client.invalidateQueries({
      queryKey: queryKeys.empresas.usuario("a"), refetchType: "none",
    });
    expect(mocks.empresas).toHaveBeenCalledTimes(chamadas);
    await expect(antigo()).rejects.toThrow("Contexto de Vendas");
    expect(h.estado()?.empresa.prontidao.estado).not.toBe("pronto");
    expect(h.estado()?.primeiro.data).toBeUndefined();
    await h.client.refetchQueries({ queryKey: queryKeys.empresas.usuario("a") });
    await waitFor(() => expect(h.estado()?.primeiro.status).toBe("sucesso"));
    h.view.unmount();
  });
});
