import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProdutoFull } from "@/integrations/supabase/produtos-extra";

const estado = vi.hoisted(() => ({
  empresaId: "empresa-1",
  consultas: [] as Array<Record<string, unknown>>,
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/contexts/EmpresaContext", () => ({
  useEmpresa: () => ({ empresaId: estado.empresaId, empresas: [], isLoading: false }),
}));
vi.mock("@/hooks/useRealtime", () => ({ useRealtime: vi.fn() }));
vi.mock("@/hooks/useEstoque", () => ({
  useProdutosEstoque: (consulta: Record<string, any>) => {
    estado.consultas.push(consulta);
    const total = 75;
    return {
      data: {
        items: [
          {
            id: "produto-a",
            empresa_id: estado.empresaId,
            codigo: "0007",
            descricao: "Produto A",
            estoque_atual: 5,
            estoque_minimo: 2,
            created_at: "2026-09-01T10:00:00Z",
            updated_at: "2026-09-01T10:00:00Z",
            nome: null,
            categoria: "Categoria global",
            marca: null,
            unidade: "UN",
            custo_compra: 10,
            preco_venda: 20,
            fornecedor: null,
            observacoes: null,
            ativo: true,
          } satisfies ProdutoFull,
        ],
        total,
        page: consulta.page,
        pageSize: consulta.pageSize,
        totalPages: Math.max(1, Math.ceil(total / consulta.pageSize)),
      },
      isPending: false,
      isError: false,
      isFetching: false,
      isSuccess: true,
      refetch: vi.fn(),
    };
  },
  useResumoEstoque: () => ({
    data: { totalProdutos: 75, totalUnidades: 5, valorTotalEstoque: 50, skusZerados: 0, skusBaixos: 0 },
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  }),
  useCategoriasProdutos: () => ({
    data: ["Categoria global"],
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  }),
  useGiroProdutosEstoque: () => ({
    data: [{ produtoId: "produto-a", quantidadeVendida: 0 }],
    isPending: false,
    isError: false,
    isSuccess: true,
    isFetching: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/service/produto.service", () => ({ excluirProduto: vi.fn() }));
vi.mock("@/lib/exportacao-estoque", () => ({ prepararLinhasExportacaoEstoque: vi.fn() }));
vi.mock("@/lib/export-xlsx", () => ({ exportToXlsx: vi.fn() }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/format", async (original) => ({
  ...await original<typeof import("@/lib/format")>(),
  todayISO: () => "2026-12-11",
}));
vi.mock("@/components/layout/AppShell", () => ({
  AppShell: ({ children, actions }: { children: ReactNode; actions: ReactNode }) => <main>{actions}{children}</main>,
}));
vi.mock("@/components/dashboard/KpiCard", () => ({
  Section: ({ children, title, actions }: { children: ReactNode; title: string; actions: ReactNode }) => (
    <section><h2>{title}</h2>{actions}{children}</section>
  ),
  EmptyState: ({ title }: { title: string }) => <p>{title}</p>,
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: { children: ReactNode; value: string; onValueChange: (value: string) => void }) => (
    <select aria-label="Itens por página" value={value} onChange={(event) => onValueChange(event.target.value)}>{children}</select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>,
}));
vi.mock("@/components/ui/skeleton", () => ({ Skeleton: () => <div /> }));
vi.mock("@/components/produtos/ProdutoDialog", () => ({ ProdutoDialog: () => null }));
vi.mock("@/components/estoque/EstoqueFiltros", () => ({
  EstoqueFiltros: (props: any) => (
    <div>
      <input aria-label="Busca" value={props.busca} onChange={(event) => props.onBuscaChange(event.target.value)} />
      <select aria-label="Categoria" value={props.categoria} onChange={(event) => props.onCategoriaChange(event.target.value)}>
        <option value="__all">Todas categorias</option>
        {props.categorias.map((categoria: string) => <option key={categoria} value={categoria}>{categoria}</option>)}
      </select>
      <select aria-label="Status" value={props.status} onChange={(event) => props.onStatusChange(event.target.value)}>
        {["todos", "ok", "baixo", "zerado", "inativo"].map((status) => <option key={status} value={status}>{status}</option>)}
      </select>
      <button type="button" onClick={() => props.onOrdemCodigoChange("codigo-desc")}>Ordenar</button>
    </div>
  ),
}));
vi.mock("@/components/estoque/EstoqueResumo", () => ({
  EstoqueResumo: () => <div>Resumo global</div>,
}));
vi.mock("@/components/estoque/TabelaProdutos", () => ({
  TabelaProdutos: ({ produtos }: { produtos: ProdutoFull[] }) => (
    <div>{produtos.map((produto) => <p key={produto.id}>{produto.codigo}</p>)}</div>
  ),
}));
vi.mock("@/components/estoque/DetalhesProduto", () => ({ DetalhesProduto: () => null }));

import { Route as EstoqueRoute } from "./estoque";

let router: ReturnType<typeof createRouter> | undefined;

async function abrir(url: string) {
  const root = createRootRoute({ component: Outlet });
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: "_authenticated",
    component: Outlet,
  });
  const route = EstoqueRoute.update({
    id: "/estoque",
    path: "/estoque",
    getParentRoute: () => authenticated,
  } as never);
  const history = createMemoryHistory({ initialEntries: [url] });
  router = createRouter({
    routeTree: root.addChildren([authenticated.addChildren([route])]),
    history,
    defaultPendingMinMs: 0,
  });
  await router.load();
  render(<RouterProvider router={router} />);
  await screen.findByText("0007");
  return { history };
}

beforeEach(() => {
  estado.empresaId = "empresa-1";
  estado.consultas = [];
});

afterEach(() => {
  cleanup();
  router = undefined;
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

describe("Estoque com TanStack Router em memória", () => {
  it("carrega URL direta, reseta página ao filtrar e restaura com voltar/avançar", async () => {
    const busca = " 0007+[.*] café  ";
    const url = `/estoque?busca=${encodeURIComponent(busca)}&categoria=Categoria%20global&status=baixo&ordemCodigo=codigo-desc&page=3&pageSize=25&origem=link`;
    const { history } = await abrir(url);

    expect(router?.state.location.search).toMatchObject({
      busca,
      categoria: "Categoria global",
      status: "baixo",
      ordemCodigo: "codigo-desc",
      page: 3,
      pageSize: 25,
      origem: "link",
    });
    expect(estado.consultas.at(-1)).toMatchObject({
      busca,
      categoria: "Categoria global",
      status: "baixo",
      ordemCodigo: "codigo-desc",
      page: 3,
      pageSize: 25,
    });
    expect(screen.getByLabelText("Busca")).toHaveValue(busca);

    fireEvent.change(screen.getByLabelText("Categoria"), {
      target: { value: "__all" },
    });
    await waitFor(() => expect(router?.state.location.search.page).toBeUndefined());
    expect(router?.state.location.search).toMatchObject({
      busca,
      status: "baixo",
      ordemCodigo: "codigo-desc",
      pageSize: 25,
      origem: "link",
    });
    expect(router?.state.location.search.categoria).toBeUndefined();
    expect(router?.state.location.href).not.toContain("page=1");
    expect(router?.state.location.href).not.toContain("categoria=");
    expect(screen.getByLabelText("Categoria")).toHaveValue("__all");
    expect(estado.consultas.at(-1)).toMatchObject({ page: 1, categoria: null });

    await act(async () => history.back());
    await waitFor(() => expect(router?.state.location.search.page).toBe(3));
    expect(screen.getByLabelText("Categoria")).toHaveValue("Categoria global");

    await act(async () => history.forward());
    await waitFor(() => expect(router?.state.location.search.page).toBeUndefined());
    expect(screen.getByLabelText("Categoria")).toHaveValue("__all");
  });
});
