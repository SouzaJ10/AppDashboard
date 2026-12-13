import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { queryKeys } from "@/constants/queryKeys";
import type { ResumoEstoque } from "@/types/produtos";

const estado = vi.hoisted(() => ({
  empresaId: "empresa-a" as string | null,
  listeners: new Set<() => void>(),
  vendas: [] as Array<Record<string, unknown>>,
  movimentacoes: [] as Array<Record<string, unknown>>,
  obterResumo: vi.fn(),
}));

vi.mock("@/contexts/EmpresaContext", () => ({
  useEmpresa: () => ({
    empresaId: useSyncExternalStore(
      (listener) => {
        estado.listeners.add(listener);
        return () => estado.listeners.delete(listener);
      },
      () => estado.empresaId,
    ),
    isLoading: false,
  }),
}));
vi.mock("@/hooks/useDashboard", () => ({
  useDashboard: () => ({
    vendas: estado.vendas,
    compras: [],
    movimentacoes: estado.movimentacoes,
    despesas: [],
    loading: false,
  }),
}));
vi.mock("@/service/produto.service", () => ({ obterResumoEstoque: estado.obterResumo }));
vi.mock("@/hooks/useRealtime", () => ({ useRealtime: vi.fn() }));
vi.mock("@/components/dashboard/DashboardCharts", () => ({ DashboardCharts: () => <div>Gráficos preservados</div> }));
vi.mock("@/components/layout/AppShell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

import { Route as DashboardRoute } from "./dashboard";

const resumoA: ResumoEstoque = {
  totalProdutos: 13,
  totalUnidades: 940,
  valorTotalEstoque: 2500,
  skusZerados: 0,
  skusBaixos: 2,
};
const resumoB: ResumoEstoque = {
  totalProdutos: 3,
  totalUnidades: 105,
  valorTotalEstoque: -50,
  skusZerados: 1,
  skusBaixos: 1,
};
const resumoVazio: ResumoEstoque = {
  totalProdutos: 0,
  totalUnidades: 0,
  valorTotalEstoque: 0,
  skusZerados: 0,
  skusBaixos: 0,
};

function pendente<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => { resolve = resolver; });
  return { promise, resolve };
}

function mudarEmpresa(empresaId: string | null) {
  estado.empresaId = empresaId;
  estado.listeners.forEach((listener) => listener());
}

let queryClient: QueryClient;
let router: ReturnType<typeof createRouter>;

async function abrir(url = "/dashboard") {
  const root = createRootRoute({ component: Outlet });
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: "_authenticated",
    component: Outlet,
  });
  const dashboard = DashboardRoute.update({
    id: "/dashboard",
    path: "/dashboard",
    getParentRoute: () => authenticated,
  } as never);
  const destinos = ["/estoque", "/compras", "/despesas", "/importar"].map((path) =>
    createRoute({ getParentRoute: () => authenticated, path, component: () => <p>Destino</p> }),
  );
  router = createRouter({
    routeTree: root.addChildren([authenticated.addChildren([dashboard, ...destinos])]),
    history: createMemoryHistory({ initialEntries: [url] }),
    defaultPendingMinMs: 0,
  });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await router.load();
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  await screen.findByText("Resumo executivo");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  estado.empresaId = "empresa-a";
  estado.vendas = [];
  estado.movimentacoes = [];
  estado.obterResumo.mockResolvedValue(resumoA);
});

afterEach(() => {
  cleanup();
  queryClient?.clear();
  estado.listeners.clear();
  vi.restoreAllMocks();
});

describe("indicadores de Estoque no Dashboard", () => {
  it("usa o resumo global e navega pelos dois alertas com URL limpa e foco por teclado", async () => {
    estado.vendas = [{ preco_venda: 150, lucro: 50, custo: 100, quantidade: 2, data: "2026-12-01" }];
    await abrir("/dashboard?busca=antiga&page=7&categoria=Outra");
    await screen.findByText("2 produto(s) precisam de atenção");
    expect(estado.obterResumo).toHaveBeenCalledWith("empresa-a");
    expect(screen.getByText("13")).toBeInTheDocument();
    expect(screen.getByText(/2\.500,00/)).toBeInTheDocument();
    expect(screen.getByText("Gráficos preservados")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver contas a pagar" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver despesas pendentes" })).toBeInTheDocument();

    const baixo = screen.getByRole("link", { name: "Ver produtos com estoque baixo" });
    const zerado = screen.getByRole("link", { name: "Ver produtos sem estoque" });
    expect(baixo).toHaveAttribute("href", "/estoque?status=baixo");
    expect(zerado).toHaveAttribute("href", "/estoque?status=zerado");
    expect(baixo.className).toContain("focus-visible:ring-2");
    baixo.focus();
    expect(baixo).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/estoque"));
    expect(router.state.location.search).toEqual({ status: "baixo" });
    expect(router.state.location.href).not.toMatch(/busca|categoria|page|ordemCodigo|pageSize/);
  });

  it("mantém links para zero confirmado e o estado vazio legítimo", async () => {
    estado.obterResumo.mockResolvedValue(resumoVazio);
    await abrir();
    await screen.findByText("Nenhum dado importado ainda");
    expect(screen.getByText("Nenhum produto com estoque baixo")).toBeInTheDocument();
    expect(screen.getByText("Nenhum produto sem estoque")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver produtos com estoque baixo" })).toBeInTheDocument();
    const linkZerados = screen.getByRole("link", { name: "Ver produtos sem estoque" });
    await userEvent.click(linkZerados);
    await waitFor(() => expect(router.state.location.pathname).toBe("/estoque"));
    expect(router.state.location.search).toEqual({ status: "zerado" });
  });

  it("não mostra zero ou estado vazio durante carregamento e erro; permite tentar novamente", async () => {
    const primeira = pendente<ResumoEstoque>();
    const novaTentativa = pendente<ResumoEstoque>();
    estado.obterResumo.mockReturnValueOnce(primeira.promise).mockRejectedValueOnce(new Error("falha")).mockReturnValueOnce(novaTentativa.promise);
    await abrir();
    expect(screen.getByText("Carregando indicadores de estoque...")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum dado importado ainda")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Ver produtos com estoque baixo" })).not.toBeInTheDocument();
    expect(screen.getByText("Produtos cadastrados").parentElement).toHaveTextContent("—");

    await act(async () => primeira.resolve(resumoA));
    await screen.findByText("2 produto(s) precisam de atenção");
    await act(async () => { await queryClient.invalidateQueries({ queryKey: queryKeys.produtos.all }); });
    await screen.findByText("Não foi possível atualizar os indicadores de estoque. Exibindo os últimos dados disponíveis.");
    expect(screen.getByRole("link", { name: "Ver produtos com estoque baixo" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await waitFor(() => expect(estado.obterResumo).toHaveBeenCalledTimes(3));
    expect(screen.getByText("Tentando atualizar os indicadores de estoque. Exibindo os últimos dados disponíveis.")).toBeInTheDocument();
    expect(screen.getByText("13")).toBeInTheDocument();
    await act(async () => novaTentativa.resolve(resumoB));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("mostra erro inicial sem dados como indisponível, mantendo os demais indicadores", async () => {
    estado.obterResumo.mockRejectedValue(new Error("falha"));
    estado.vendas = [{ preco_venda: 150, lucro: 50, custo: 100, quantidade: 2, data: "2026-12-01" }];
    await abrir();
    await screen.findByText("Não foi possível carregar os indicadores de estoque.");
    expect(screen.getByText("Produtos cadastrados").parentElement).toHaveTextContent("—");
    expect(screen.queryByText("Nenhum dado importado ainda")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Ver produtos sem estoque" })).not.toBeInTheDocument();
    expect(screen.getByText("Gráficos preservados")).toBeInTheDocument();
    expect(screen.getAllByText(/150,00/).length).toBeGreaterThan(0);
  });

  it("mantém o resumo da mesma empresa visível durante atualização em segundo plano", async () => {
    const atualizacao = pendente<ResumoEstoque>();
    estado.obterResumo.mockResolvedValueOnce(resumoA).mockReturnValueOnce(atualizacao.promise);
    await abrir();
    await screen.findByText("13");
    const atualizacaoFeita = queryClient.invalidateQueries({ queryKey: queryKeys.produtos.all });
    await screen.findByText("Atualizando indicadores de estoque...");
    expect(screen.getByText("13")).toBeInTheDocument();
    await act(async () => atualizacao.resolve(resumoB));
    await atualizacaoFeita;
    await screen.findByText("3");
    expect(screen.queryByText("Atualizando indicadores de estoque...")).not.toBeInTheDocument();
  });

  it("isola empresas mesmo quando a resposta antiga chega atrasada", async () => {
    const antiga = pendente<ResumoEstoque>();
    estado.obterResumo.mockImplementation((empresaId: string) =>
      empresaId === "empresa-a" ? antiga.promise : Promise.resolve(resumoB),
    );
    await abrir();
    await act(async () => mudarEmpresa("empresa-b"));
    await screen.findByText("3");
    expect(estado.obterResumo).toHaveBeenCalledWith("empresa-b");
    expect(screen.getByText("1 produto(s) precisam de atenção")).toBeInTheDocument();
    await act(async () => antiga.resolve(resumoA));
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.queryByText("13")).not.toBeInTheDocument();
  });

  it("não apresenta o resumo em cache da empresa anterior enquanto a nova carrega", async () => {
    const novaEmpresa = pendente<ResumoEstoque>();
    estado.obterResumo.mockImplementation((empresaId: string) =>
      empresaId === "empresa-a" ? Promise.resolve(resumoA) : novaEmpresa.promise,
    );
    await abrir();
    await screen.findByText("13");
    await act(async () => mudarEmpresa("empresa-b"));
    expect(screen.queryByText("13")).not.toBeInTheDocument();
    expect(screen.getByText("Produtos cadastrados").parentElement).toHaveTextContent("—");
    await act(async () => novaEmpresa.resolve(resumoB));
    await screen.findByText("3");
  });

  it("não consulta o resumo sem empresa ativa", async () => {
    estado.empresaId = null;
    const root = createRootRoute({ component: Outlet });
    const authenticated = createRoute({ getParentRoute: () => root, id: "_authenticated", component: Outlet });
    const dashboard = DashboardRoute.update({ id: "/dashboard", path: "/dashboard", getParentRoute: () => authenticated } as never);
    router = createRouter({ routeTree: root.addChildren([authenticated.addChildren([dashboard])]), history: createMemoryHistory({ initialEntries: ["/dashboard"] }) });
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await router.load();
    render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
    await screen.findByText("Nenhuma empresa ativa");
    expect(estado.obterResumo).not.toHaveBeenCalled();
  });
});
