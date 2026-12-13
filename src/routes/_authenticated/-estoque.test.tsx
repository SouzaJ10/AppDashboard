import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProdutoFull } from "@/integrations/supabase/produtos-extra";

const routerState = vi.hoisted(() => ({
  rawSearch: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
  navigationCalls: [] as Array<{ replace?: boolean; search: Record<string, unknown> }>,
  validate: undefined as ((value: Record<string, unknown>) => Record<string, unknown>) | undefined,
}));

const stockState = vi.hoisted(() => ({
  empresaId: "empresa-1" as string | null,
  empresas: [{ empresaId: "empresa-1" }],
  empresaCarregando: false,
  lista: {} as any,
  pageFactory: null as ((consulta: Record<string, any>) => any) | null,
  resumo: {} as any,
  categorias: {} as any,
  giro: {} as any,
  produtosChamadas: [] as Array<Record<string, any>>,
  produtosEmpresasChamadas: [] as Array<string | null>,
  giroChamadas: [] as string[][],
  resumoProps: [] as any[],
  tabelaProps: [] as any[],
  realtimeChamadas: [] as string[][],
  legacyProdutos: vi.fn(),
  legacyGiro: vi.fn(),
  prepararExportacao: vi.fn(),
  exportToXlsx: vi.fn(),
}));

vi.mock("@tanstack/react-router", async () => {
  const React = await import("react");

  return {
    stripSearchParams: vi.fn((defaults: Record<string, unknown>) => ({ defaults })),
    createFileRoute: () => (options: any) => {
      const validar = (raw: Record<string, unknown>) => {
        const schema = options.validateSearch;
        if (schema && typeof schema.parse === "function") return schema.parse(raw);
        return schema ? schema(raw) : raw;
      };
      routerState.validate = validar;

      return {
        ...options,
        useSearch: () => {
          const raw = React.useSyncExternalStore(
            (listener) => {
              routerState.listeners.add(listener);
              return () => routerState.listeners.delete(listener);
            },
            () => routerState.rawSearch,
            () => routerState.rawSearch,
          );
          return validar(raw);
        },
        useNavigate: () => (options: any) => {
          const anterior = validar(routerState.rawSearch);
          const proximo =
            typeof options.search === "function"
              ? options.search(anterior)
              : options.search;
          routerState.navigationCalls.push({
            replace: options.replace,
            search: proximo,
          });
          routerState.rawSearch = proximo;
          routerState.listeners.forEach((listener) => listener());
          return Promise.resolve();
        },
      };
    },
  };
});

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("@/contexts/EmpresaContext", () => ({
  useEmpresa: () => ({
    empresaId: stockState.empresaId,
    empresas: stockState.empresas,
    isLoading: stockState.empresaCarregando,
  }),
}));

vi.mock("@/hooks/useEstoque", () => ({
  useProdutosEstoque: (consulta: Record<string, any>) => {
    stockState.produtosChamadas.push(consulta);
    stockState.produtosEmpresasChamadas.push(stockState.empresaId);
    const data = stockState.pageFactory
      ? stockState.pageFactory(consulta)
      : stockState.lista.data
        ? {
            ...stockState.lista.data,
            page: consulta.page,
            pageSize: consulta.pageSize,
            totalPages: Math.max(
              1,
              Math.ceil(stockState.lista.data.total / consulta.pageSize),
            ),
          }
        : undefined;
    return { ...stockState.lista, data };
  },
  useResumoEstoque: () => stockState.resumo,
  useCategoriasProdutos: () => stockState.categorias,
  useGiroProdutosEstoque: (produtoIds: string[]) => {
    stockState.giroChamadas.push(produtoIds);
    return stockState.giro;
  },
}));

vi.mock("@/hooks/useProdutos", () => ({ useProdutos: stockState.legacyProdutos }));
vi.mock("@/hooks/useGiroProdutos", () => ({ useGiroProdutos: stockState.legacyGiro }));

vi.mock("@/hooks/useRealtime", () => ({
  useRealtime: (tabelas: string[]) => stockState.realtimeChamadas.push(tabelas),
}));

vi.mock("@/service/produto.service", () => ({ excluirProduto: vi.fn() }));
vi.mock("@/lib/exportacao-estoque", () => ({
  prepararLinhasExportacaoEstoque: stockState.prepararExportacao,
}));
vi.mock("@/lib/export-xlsx", () => ({ exportToXlsx: stockState.exportToXlsx }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }));

vi.mock("@/components/layout/AppShell", () => ({
  AppShell: ({ children, actions }: { children: React.ReactNode; actions: React.ReactNode }) => (
    <main>{actions}{children}</main>
  ),
}));

vi.mock("@/components/dashboard/KpiCard", () => ({
  Section: ({
    children,
    title,
    description,
    actions,
  }: {
    children: React.ReactNode;
    title: string;
    description?: React.ReactNode;
    actions?: React.ReactNode;
  }) => (
    <section>
      <h2>{title}</h2>
      <div>{description}</div>
      {actions}
      {children}
    </section>
  ),
  EmptyState: ({
    title,
    description,
    action,
  }: {
    title: string;
    description: string;
    action?: React.ReactNode;
  }) => <div><h3>{title}</h3><p>{description}</p>{action}</div>,
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({
    children,
    value,
    onValueChange,
  }: {
    children: React.ReactNode;
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <select aria-label="Itens por página" value={value} onChange={(event) => onValueChange(event.target.value)}>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

vi.mock("@/components/produtos/ProdutoDialog", () => ({
  ProdutoDialog: () => <button type="button">Novo Produto</button>,
}));

vi.mock("@/components/estoque/EstoqueFiltros", () => ({
  EstoqueFiltros: (props: any) => (
    <div>
      <input
        aria-label="Busca"
        value={props.busca}
        onChange={(event) => props.onBuscaChange(event.target.value)}
      />
      <select
        aria-label="Categoria"
        data-testid="filtro-categoria"
        value={props.categoria}
        onChange={(event) => props.onCategoriaChange(event.target.value)}
      >
        <option value="__all">Todas categorias</option>
        {props.categorias.map((categoria: string) => (
          <option value={categoria} key={categoria}>{categoria}</option>
        ))}
      </select>
      <select
        aria-label="Status"
        value={props.status}
        onChange={(event) => props.onStatusChange(event.target.value)}
      >
        {["todos", "ok", "baixo", "zerado", "inativo"].map((status) => (
          <option value={status} key={status}>{status}</option>
        ))}
      </select>
      <button type="button" onClick={() => props.onOrdemCodigoChange("codigo-desc")}>
        Ordem decrescente
      </button>
    </div>
  ),
}));

vi.mock("@/components/estoque/EstoqueResumo", () => ({
  EstoqueResumo: (props: any) => {
    stockState.resumoProps.push(props);
    return (
      <div data-testid="resumo">
        <output>{props.totalProdutos}:{props.total}:{props.valorEstoque}:{props.zerados}:{props.baixo}</output>
        <button type="button" onClick={() => props.onStatusChange("zerado")}>Filtrar zerados</button>
        <button type="button" onClick={() => props.onStatusChange("baixo")}>Filtrar estoque baixo</button>
      </div>
    );
  },
}));

vi.mock("@/components/estoque/TabelaProdutos", () => ({
  TabelaProdutos: (props: any) => {
    stockState.tabelaProps.push(props);
    return (
      <div data-testid="tabela" data-giro-status={props.giroStatus}>
        {props.produtos.map((produto: ProdutoFull) => (
          <div data-testid="produto-linha" key={produto.id}>
            <span>{produto.codigo}</span>
            <button type="button" onClick={() => props.onDetalhes(produto)}>
              Detalhes {produto.codigo}
            </button>
          </div>
        ))}
      </div>
    );
  },
}));

vi.mock("@/components/estoque/DetalhesProduto", () => ({
  DetalhesProduto: ({ produto, open }: { produto: ProdutoFull | null; open: boolean }) => (
    <div data-testid="detalhes" data-open={String(open)}>{produto?.id ?? ""}</div>
  ),
}));

import { defaultParseSearch, defaultStringifySearch } from "@tanstack/router-core";
import { EstoquePage } from "@/routes/_authenticated/estoque";
import { exportToXlsx } from "@/lib/export-xlsx";
import { prepararLinhasExportacaoEstoque } from "@/lib/exportacao-estoque";
import { toast } from "sonner";

function criarProduto(
  id: string,
  sobrescritas: Partial<ProdutoFull> = {},
): ProdutoFull {
  return {
    id,
    empresa_id: "empresa-1",
    codigo: id,
    descricao: `Descrição ${id}`,
    estoque_atual: 8,
    estoque_minimo: 3,
    created_at: "2026-09-01T10:00:00Z",
    updated_at: "2026-09-01T10:00:00Z",
    nome: null,
    categoria: "Categoria da página",
    marca: null,
    unidade: "UN",
    custo_compra: 10,
    preco_venda: 20,
    fornecedor: null,
    observacoes: null,
    ativo: true,
    ...sobrescritas,
  };
}

const produtosBase = [criarProduto("produto-a"), criarProduto("produto-b")];

function definirBuscaExterna(search: Record<string, unknown>) {
  routerState.rawSearch = search;
  routerState.listeners.forEach((listener) => listener());
}

function ultimoFiltro() {
  return stockState.produtosChamadas.at(-1)!;
}

function ultimaTabela() {
  return stockState.tabelaProps.at(-1)!;
}

function criarPromiseControlada<T>() {
  let resolver!: (valor: T | PromiseLike<T>) => void;
  let rejeitar!: (motivo?: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });

  return { promise, resolver, rejeitar };
}

beforeEach(() => {
  vi.clearAllMocks();
  routerState.rawSearch = {};
  routerState.navigationCalls = [];
  routerState.listeners.clear();

  stockState.empresaId = "empresa-1";
  stockState.empresas = [{ empresaId: "empresa-1" }];
  stockState.empresaCarregando = false;
  stockState.lista = {
    data: {
      items: produtosBase,
      total: produtosBase.length,
      page: 1,
      pageSize: 50,
      totalPages: 1,
    },
    isPending: false,
    isError: false,
    isFetching: false,
    isSuccess: true,
    error: null,
    refetch: vi.fn(),
  };
  stockState.pageFactory = null;
  stockState.resumo = {
    data: {
      totalProdutos: 12,
      totalUnidades: -4,
      valorTotalEstoque: 123.45,
      skusZerados: 2,
      skusBaixos: 3,
    },
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  };
  stockState.categorias = {
    data: ["Categoria global", "Outra categoria"],
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  };
  stockState.giro = {
    data: [
      { produtoId: "produto-a", quantidadeVendida: 0 },
      { produtoId: "produto-b", quantidadeVendida: 7 },
    ],
    isPending: false,
    isError: false,
    isSuccess: true,
    isFetching: false,
    refetch: vi.fn(),
  };
  stockState.produtosChamadas = [];
  stockState.produtosEmpresasChamadas = [];
  stockState.giroChamadas = [];
  stockState.resumoProps = [];
  stockState.tabelaProps = [];
  stockState.realtimeChamadas = [];
  stockState.prepararExportacao.mockReset();
  stockState.prepararExportacao.mockResolvedValue([]);
  stockState.exportToXlsx.mockReset();
  stockState.legacyProdutos.mockClear();
  stockState.legacyGiro.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Estoque paginado", () => {
  it("usa defaults seguros, os quatro hooks e indicadores/categorias globais", () => {
    render(<EstoquePage />);

    expect(ultimoFiltro()).toEqual({
      busca: "",
      categoria: null,
      status: "todos",
      ordemCodigo: "codigo-asc",
      page: 1,
      pageSize: 50,
    });
    expect(stockState.resumoProps.at(-1)).toMatchObject({
      totalProdutos: 12,
      total: -4,
      valorEstoque: 123.45,
      zerados: 2,
      baixo: 3,
      status: "todos",
    });
    expect(stockState.giroChamadas.at(-1)).toEqual(["produto-a", "produto-b"]);
    expect(ultimaTabela().giroMap.get("produto-a")).toBe(0);
    expect(ultimaTabela().giroMap.get("produto-b")).toBe(7);
    expect(ultimaTabela().produtos).toBe(produtosBase);
    expect(stockState.legacyProdutos).not.toHaveBeenCalled();
    expect(stockState.legacyGiro).not.toHaveBeenCalled();
    expect(stockState.realtimeChamadas).toEqual([["produtos", "vendas"]]);
  });

  it("usa defaults para parâmetros inválidos e preserva um link direto válido", () => {
    definirBuscaExterna({
      busca: 123,
      categoria: "",
      status: "desconhecido",
      ordemCodigo: "aleatoria",
      page: 0,
      pageSize: 500,
    });
    const invalidos = render(<EstoquePage />);
    expect(ultimoFiltro()).toEqual({
      busca: "",
      categoria: null,
      status: "todos",
      ordemCodigo: "codigo-asc",
      page: 1,
      pageSize: 50,
    });
    expect(routerState.navigationCalls).toHaveLength(0);
    invalidos.unmount();

    stockState.produtosChamadas = [];
    routerState.navigationCalls = [];
    stockState.lista.data.total = 70;
    stockState.lista.data.totalPages = 3;
    definirBuscaExterna({
      busca: " 123 +[.*] ",
      categoria: "Categoria inexistente",
      status: "baixo",
      ordemCodigo: "codigo-desc",
      page: 3,
      pageSize: 25,
      origem: "link",
    });
    render(<EstoquePage />);

    expect(ultimoFiltro()).toEqual({
      busca: " 123 +[.*] ",
      categoria: "Categoria inexistente",
      status: "baixo",
      ordemCodigo: "codigo-desc",
      page: 3,
      pageSize: 25,
    });
    expect(routerState.navigationCalls).toHaveLength(0);
    expect(screen.getByLabelText("Categoria")).toHaveValue("Categoria inexistente");
    expect(routerState.rawSearch.origem).toBe("link");
  });

  it("preserva busca literal inclusive texto numérico no round-trip da URL", () => {
    const busca = " 123 +[.*] café  ";
    const query = defaultStringifySearch({ busca });
    const decodificada = defaultParseSearch(query);

    expect(routerState.validate?.(decodificada)).toMatchObject({ busca });
  });

  it.each([
    ["página 1", "1", 1],
    ["página positiva", "27", 27],
    ["página zero", "0", 1],
    ["página negativa", "-1", 1],
    ["página fracionária", "1.5", 1],
    ["valor não numérico", "texto", 1],
    ["limite PostgreSQL válido", "2147483647", 2147483647],
    ["acima do limite PostgreSQL", "2147483648", 1],
    ["acima do inteiro seguro JavaScript", "9007199254740992", 1],
  ] as const)("valida %s antes de encaminhar page ao hook", (_caso, valor, esperado) => {
    definirBuscaExterna({ page: valor });
    stockState.lista.isSuccess = false;

    render(<EstoquePage />);

    expect(ultimoFiltro().page).toBe(esperado);
    expect(ultimoFiltro().page).toBeGreaterThanOrEqual(1);
    expect(ultimoFiltro().page).toBeLessThanOrEqual(2147483647);
  });

  it("debounce 300 ms confirma a busca sem normalizar e substitui a URL", async () => {
    vi.useFakeTimers();
    render(<EstoquePage />);

    fireEvent.change(screen.getByLabelText("Busca"), {
      target: { value: "  0007 +[x]  " },
    });
    const chamadasAntesDoDebounce = stockState.produtosChamadas.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(299);
    });
    expect(stockState.produtosChamadas).toHaveLength(chamadasAntesDoDebounce);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(ultimoFiltro()).toMatchObject({ busca: "  0007 +[x]  ", page: 1 });
    expect(routerState.navigationCalls.at(-1)).toMatchObject({ replace: true });
    expect(routerState.navigationCalls.at(-1)?.search).not.toHaveProperty("busca", "");
  });

  it("sincroniza voltar/avançar externos e cancela o debounce antigo", async () => {
    vi.useFakeTimers();
    render(<EstoquePage />);
    fireEvent.change(screen.getByLabelText("Busca"), { target: { value: "rascunho" } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
      definirBuscaExterna({ busca: "voltar no histórico", page: 2 });
    });
    expect(screen.getByLabelText("Busca")).toHaveValue("voltar no histórico");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(ultimoFiltro()).toMatchObject({ busca: "voltar no histórico", page: 2 });
    expect(routerState.navigationCalls).toHaveLength(0);
  });

  it("descarta busca pendente ao trocar de empresa e preserva filtros confirmados", async () => {
    vi.useFakeTimers();
    definirBuscaExterna({
      busca: "busca confirmada",
      categoria: "Categoria global",
      status: "baixo",
      ordemCodigo: "codigo-desc",
      page: 4,
      pageSize: 25,
      origem: "link",
    });
    stockState.lista.isSuccess = false;
    const view = render(<EstoquePage />);

    fireEvent.change(screen.getByLabelText("Busca"), {
      target: { value: "rascunho da empresa A" },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const inicioChamadas = stockState.produtosChamadas.length;
    stockState.empresaId = "empresa-2";
    stockState.empresas = [
      { empresaId: "empresa-1" },
      { empresaId: "empresa-2" },
    ];
    stockState.lista = {
      ...stockState.lista,
      data: undefined,
      isPending: true,
      isSuccess: false,
    };
    await act(async () => {
      view.rerender(<EstoquePage />);
    });

    expect(screen.getByLabelText("Busca")).toHaveValue("busca confirmada");
    expect(routerState.rawSearch).toMatchObject({
      busca: "busca confirmada",
      categoria: "Categoria global",
      status: "baixo",
      ordemCodigo: "codigo-desc",
      pageSize: 25,
      origem: "link",
    });
    expect(routerState.rawSearch).not.toHaveProperty("page");

    const chamadasEmpresaB = stockState.produtosChamadas.slice(inicioChamadas);
    const empresasDasChamadas = stockState.produtosEmpresasChamadas.slice(inicioChamadas);
    expect(chamadasEmpresaB.length).toBeGreaterThan(0);
    expect(empresasDasChamadas.every((id) => id === "empresa-2")).toBe(true);
    expect(chamadasEmpresaB.every((consulta) => consulta.busca === "busca confirmada")).toBe(true);
    expect(chamadasEmpresaB.every((consulta) => consulta.page === 1)).toBe(true);

    const navegacoesAposTroca = routerState.navigationCalls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(routerState.rawSearch.busca).toBe("busca confirmada");
    expect(routerState.navigationCalls).toHaveLength(navegacoesAposTroca);
    expect(stockState.produtosChamadas.slice(inicioChamadas).every(
      (consulta) => consulta.busca !== "rascunho da empresa A",
    )).toBe(true);

    view.unmount();
  });

  it("combina filtros, preserva parâmetros externos válidos e reseta a página na mesma URL", () => {
    definirBuscaExterna({ busca: "  termo  ", page: 4, pageSize: 25, origem: "painel" });
    render(<EstoquePage />);

    fireEvent.change(screen.getByLabelText("Categoria"), {
      target: { value: "Categoria global" },
    });

    expect(routerState.rawSearch).toEqual({
      busca: "  termo  ",
      categoria: "Categoria global",
      pageSize: 25,
      origem: "painel",
    });
    expect(ultimoFiltro()).toMatchObject({
      busca: "  termo  ",
      categoria: "Categoria global",
      page: 1,
      pageSize: 25,
    });

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "baixo" } });
    expect(ultimoFiltro()).toMatchObject({ categoria: "Categoria global", status: "baixo", page: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Ordem decrescente" }));
    expect(ultimoFiltro()).toMatchObject({ status: "baixo", ordemCodigo: "codigo-desc", page: 1 });
  });

  it("navega entre páginas e troca 25/50/100 retornando à primeira página", () => {
    definirBuscaExterna({ page: 2, pageSize: 25, status: "inativo" });
    stockState.lista.data.total = 100;
    stockState.lista.data.totalPages = 4;
    render(<EstoquePage />);

    expect(screen.getByText("Página 2 de 4")).toBeInTheDocument();
    const anterior = screen.getByRole("link", { name: "Ir para a página anterior" });
    const proxima = screen.getByRole("link", { name: "Ir para a próxima página" });
    expect(anterior).toHaveTextContent("Anterior");
    expect(proxima).toHaveTextContent("Próxima");
    expect(anterior).toHaveAttribute("aria-disabled", "false");
    expect(proxima).toHaveAttribute("aria-disabled", "false");

    fireEvent.click(proxima);
    expect(ultimoFiltro()).toMatchObject({ page: 3, pageSize: 25, status: "inativo" });
    fireEvent.click(anterior);
    expect(ultimoFiltro()).toMatchObject({ page: 2, pageSize: 25, status: "inativo" });

    fireEvent.change(screen.getByLabelText("Itens por página"), { target: { value: "100" } });
    expect(ultimoFiltro()).toMatchObject({ page: 1, pageSize: 100, status: "inativo" });
    expect(routerState.rawSearch).not.toHaveProperty("page");
    expect(routerState.rawSearch.pageSize).toBe(100);
    expect(anterior).toHaveAttribute("aria-disabled", "true");
    expect(proxima).toHaveAttribute("aria-disabled", "true");
  });

  it("reflete a página ajustada pelo servidor uma única vez com replace", async () => {
    definirBuscaExterna({ page: 10, pageSize: 25, busca: "ajuste" });
    stockState.lista.data.total = 200;
    stockState.lista.data.totalPages = 8;
    stockState.pageFactory = (consulta) => ({
      ...stockState.lista.data,
      page: consulta.page > 8 ? 8 : consulta.page,
      pageSize: consulta.pageSize,
      totalPages: 8,
    });
    render(<EstoquePage />);

    await waitFor(() => expect(routerState.rawSearch.page).toBe(8));
    expect(routerState.navigationCalls).toHaveLength(1);
    expect(routerState.navigationCalls[0]).toMatchObject({ replace: true });
    expect(ultimoFiltro()).toMatchObject({ page: 8, pageSize: 25, busca: "ajuste" });
  });

  it("mantém indicadores globais e categorias vindos de consultas próprias", () => {
    definirBuscaExterna({ busca: "nada", status: "zerado", page: 5 });
    stockState.lista.data = { ...stockState.lista.data, items: [], total: 0, page: 1, totalPages: 1 };
    render(<EstoquePage />);

    expect(screen.getByTestId("resumo")).toHaveTextContent("12:-4:123.45:2:3");
    expect(stockState.resumoProps.at(-1)).toMatchObject({ totalProdutos: 12, total: -4, zerados: 2, baixo: 3 });
    expect(screen.getByText("Nenhum produto encontrado")).toBeInTheDocument();
    expect(stockState.categorias.data).toEqual(["Categoria global", "Outra categoria"]);
  });

  it("atualiza status pela ação local e mantém os demais filtros", () => {
    definirBuscaExterna({ busca: "camisa", categoria: "Categoria global", page: 4, pageSize: 25 });
    render(<EstoquePage />);
    fireEvent.click(screen.getByRole("button", { name: "Filtrar zerados" }));

    expect(routerState.rawSearch).toMatchObject({
      busca: "camisa",
      categoria: "Categoria global",
      status: "zerado",
      pageSize: 25,
    });
    expect(routerState.rawSearch).not.toHaveProperty("page");
    expect(stockState.resumoProps.at(-1).status).toBe("zerado");
  });

  it("não mostra dados antigos após trocar de empresa e redefine página", async () => {
    definirBuscaExterna({ page: 3, busca: "produto" });
    stockState.lista.data.total = 100;
    stockState.lista.data.totalPages = 4;
    const view = render(<EstoquePage />);
    stockState.lista = {
      ...stockState.lista,
      data: undefined,
      isPending: true,
      isSuccess: false,
    };
    stockState.empresaId = "empresa-2";
    stockState.empresas = [{ empresaId: "empresa-1" }, { empresaId: "empresa-2" }];
    stockState.produtosChamadas = [];

    await act(async () => {
      view.rerender(<EstoquePage />);
    });

    expect(ultimoFiltro()).toMatchObject({ page: 1, busca: "produto" });
    expect(routerState.rawSearch).not.toHaveProperty("page");
    expect(screen.queryByText("produto-a")).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Carregando produtos" })).toBeInTheDocument();
  });

  it("distingue erros de lista, resumo e categorias e oferece retry", () => {
    stockState.lista = { data: undefined, isPending: false, isError: true, isFetching: false, isSuccess: false, refetch: vi.fn() };
    stockState.resumo = { data: undefined, isPending: false, isError: true, isFetching: false, refetch: vi.fn() };
    stockState.categorias = { data: undefined, isPending: false, isError: true, isFetching: false, refetch: vi.fn() };
    render(<EstoquePage />);

    const retries = screen.getAllByRole("button", { name: "Tentar novamente" });
    expect(retries).toHaveLength(3);
    expect(screen.getByText("Não foi possível carregar os indicadores do estoque.")).toBeInTheDocument();
    expect(screen.getByText("Não foi possível carregar as categorias. O filtro selecionado foi mantido.")).toBeInTheDocument();
    expect(screen.getByText("Não foi possível carregar os produtos do estoque.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum produto cadastrado")).not.toBeInTheDocument();
  });

  it("mantém os dados da mesma chave em erro de refetch e sinaliza falha", () => {
    stockState.lista.isError = true;
    stockState.lista.isFetching = false;
    stockState.resumo.isError = true;
    stockState.categorias.isError = true;
    render(<EstoquePage />);

    expect(screen.getAllByTestId("produto-linha")).toHaveLength(2);
    expect(screen.getByText("Falha ao atualizar a lista. Os dados desta consulta foram mantidos.")).toBeInTheDocument();
    expect(stockState.resumoProps.at(-1)).toMatchObject({ totalProdutos: 12, total: -4 });
  });

  it("desativa consultas visuais e exportação sem empresa ativa", () => {
    stockState.empresaId = null;
    render(<EstoquePage />);

    expect(screen.getByText("Nenhuma empresa ativa")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Exportar" })).toBeDisabled();
    expect(screen.queryByTestId("produto-linha")).not.toBeInTheDocument();
  });

  it("exporta todos os registros filtrados sem página e preserva nome e planilha", async () => {
    definirBuscaExterna({ busca: "  blusa +[A]  ", categoria: "Roupas", status: "baixo", ordemCodigo: "codigo-desc", page: 9, pageSize: 25 });
    const linhas = [{ Código: "1" }, { Código: "2" }];
    stockState.prepararExportacao.mockResolvedValue(linhas);
    render(<EstoquePage />);
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }));

    await waitFor(() => expect(exportToXlsx).toHaveBeenCalledTimes(1));
    expect(prepararLinhasExportacaoEstoque).toHaveBeenCalledWith(
      {
        empresaId: "empresa-1",
        busca: "  blusa +[A]  ",
        categoria: "Roupas",
        status: "baixo",
        ordemCodigo: "codigo-desc",
      },
      expect.any(AbortSignal),
    );
    expect(exportToXlsx).toHaveBeenCalledWith(expect.stringMatching(/^estoque_/), { Estoque: linhas });
  });

  it("não gera arquivo vazio e informa falha na preparação", async () => {
    stockState.prepararExportacao.mockResolvedValueOnce([]);
    render(<EstoquePage />);
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("Não existem registros para exportar."));
    expect(exportToXlsx).not.toHaveBeenCalled();

    stockState.prepararExportacao.mockRejectedValueOnce(new Error("Falha no giro"));
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Falha no giro"));
    expect(exportToXlsx).not.toHaveBeenCalled();
  });

  it("impede cliques repetidos e exportações simultâneas", async () => {
    let resolveExportacao!: (linhas: Array<Record<string, unknown>>) => void;
    stockState.prepararExportacao.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveExportacao = resolve;
      }),
    );
    render(<EstoquePage />);

    const botao = screen.getByRole("button", { name: "Exportar" });
    fireEvent.click(botao);
    expect(botao).toBeDisabled();
    fireEvent.click(botao);
    expect(prepararLinhasExportacaoEstoque).toHaveBeenCalledTimes(1);

    await act(async () => resolveExportacao([{ Código: "A" }]));
    await waitFor(() => expect(exportToXlsx).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Exportar" })).toBeEnabled();
  });

  it("cancela exportação por busca pendente e não inicia enquanto diverge da URL", () => {
    render(<EstoquePage />);
    fireEvent.change(screen.getByLabelText("Busca"), { target: { value: "ainda digitando" } });

    const botao = screen.getByRole("button", { name: "Exportar" });
    expect(botao).toBeDisabled();
    fireEvent.click(botao);
    expect(prepararLinhasExportacaoEstoque).not.toHaveBeenCalled();
  });

  it("cancela por filtros confirmados, sem gerar arquivo atrasado", async () => {
    let resolver!: (linhas: Array<Record<string, unknown>>) => void;
    stockState.prepararExportacao.mockReturnValueOnce(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );
    const view = render(<EstoquePage />);
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
    const sinal = vi.mocked(prepararLinhasExportacaoEstoque).mock.calls[0][1]!;

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "inativo" } });
    expect(sinal.aborted).toBe(true);
    expect(exportToXlsx).not.toHaveBeenCalled();

    let resolverSegunda!: (linhas: Array<Record<string, unknown>>) => void;
    stockState.prepararExportacao.mockReturnValueOnce(
      new Promise((resolve) => {
        resolverSegunda = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
    expect(prepararLinhasExportacaoEstoque).toHaveBeenCalledTimes(2);

    await act(async () => resolver([{ Código: "obsoleto" }]));
    expect(screen.getByRole("button", { name: "Exportando..." })).toBeDisabled();
    expect(exportToXlsx).not.toHaveBeenCalled();

    await act(async () => resolverSegunda([{ Código: "atual" }]));
    await waitFor(() => expect(exportToXlsx).toHaveBeenCalledWith(expect.any(String), { Estoque: [{ Código: "atual" }] }));

    view.unmount();
  });

  it.each(["resolve", "reject"] as const)(
    "não deixa a conclusão %s de uma exportação antiga afetar a nova empresa",
    async (conclusaoAntiga) => {
      const exportacaoEmpresaA = criarPromiseControlada<Array<Record<string, unknown>>>();
      const exportacaoEmpresaB = criarPromiseControlada<Array<Record<string, unknown>>>();
      stockState.prepararExportacao
        .mockReturnValueOnce(exportacaoEmpresaA.promise)
        .mockReturnValueOnce(exportacaoEmpresaB.promise);
      definirBuscaExterna({ page: 4, pageSize: 25, busca: "filtro confirmado" });
      stockState.lista.isSuccess = false;

      const view = render(<EstoquePage />);
      fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
      const sinalEmpresaA = vi.mocked(prepararLinhasExportacaoEstoque).mock.calls[0][1]!;
      expect(vi.mocked(prepararLinhasExportacaoEstoque).mock.calls[0][0].empresaId).toBe("empresa-1");

      stockState.empresaId = "empresa-2";
      stockState.empresas = [
        { empresaId: "empresa-1" },
        { empresaId: "empresa-2" },
      ];
      stockState.lista = {
        ...stockState.lista,
        data: undefined,
        isPending: true,
        isSuccess: false,
      };
      await act(async () => {
        view.rerender(<EstoquePage />);
      });

      expect(sinalEmpresaA.aborted).toBe(true);
      expect(routerState.rawSearch).not.toHaveProperty("page");
      fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
      expect(prepararLinhasExportacaoEstoque).toHaveBeenCalledTimes(2);
      const sinalEmpresaB = vi.mocked(prepararLinhasExportacaoEstoque).mock.calls[1][1]!;
      expect(vi.mocked(prepararLinhasExportacaoEstoque).mock.calls.map(([consulta]) => consulta.empresaId)).toEqual([
        "empresa-1",
        "empresa-2",
      ]);
      expect(sinalEmpresaB.aborted).toBe(false);

      await act(async () => {
        if (conclusaoAntiga === "resolve") {
          exportacaoEmpresaA.resolver([{ Código: "empresa-a-obsoleta" }]);
          await exportacaoEmpresaA.promise;
        } else {
          exportacaoEmpresaA.rejeitar(new Error("Falha antiga"));
          await exportacaoEmpresaA.promise.catch(() => undefined);
        }
        await Promise.resolve();
      });

      expect(exportToXlsx).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Exportando..." })).toBeDisabled();
      expect(sinalEmpresaB.aborted).toBe(false);

      await act(async () => {
        exportacaoEmpresaB.resolver([{ Código: "empresa-b-atual" }]);
        await exportacaoEmpresaB.promise;
      });

      await waitFor(() =>
        expect(exportToXlsx).toHaveBeenCalledExactlyOnceWith(
          expect.any(String),
          { Estoque: [{ Código: "empresa-b-atual" }] },
        ),
      );
      expect(toast.error).not.toHaveBeenCalled();
      view.unmount();
    },
  );

  it("não cancela exportação por mudança apenas de página ou tamanho", async () => {
    definirBuscaExterna({ page: 2, pageSize: 25 });
    stockState.lista.data.total = 100;
    stockState.lista.data.totalPages = 4;
    let resolver!: (linhas: Array<Record<string, unknown>>) => void;
    stockState.prepararExportacao.mockReturnValueOnce(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );
    render(<EstoquePage />);
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
    const sinal = vi.mocked(prepararLinhasExportacaoEstoque).mock.calls[0][1]!;

    fireEvent.click(screen.getByRole("link", { name: "Ir para a próxima página" }));
    expect(sinal.aborted).toBe(false);
    fireEvent.change(screen.getByLabelText("Itens por página"), { target: { value: "100" } });
    expect(sinal.aborted).toBe(false);

    await act(async () => resolver([{ Código: "completo" }]));
    await waitFor(() => expect(exportToXlsx).toHaveBeenCalledTimes(1));
  });

  it("encerra a preparação cooperativamente ao desmontar sem gerar arquivo", async () => {
    const exportacao = criarPromiseControlada<Array<Record<string, unknown>>>();
    stockState.prepararExportacao.mockReturnValue(exportacao.promise);
    const view = render(<EstoquePage />);
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
    const sinal = vi.mocked(prepararLinhasExportacaoEstoque).mock.calls[0][1]!;

    view.unmount();

    expect(sinal.aborted).toBe(true);
    await act(async () => {
      exportacao.resolver([{ Código: "resultado-atrasado" }]);
      await exportacao.promise;
      await Promise.resolve();
    });
    expect(exportToXlsx).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
