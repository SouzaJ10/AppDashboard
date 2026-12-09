import type { ReactNode } from "react";
import {
  QueryClient,
  QueryClientProvider,
  type UseQueryResult,
} from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  useEmpresaMock,
  listarProdutosEstoqueMock,
  obterResumoEstoqueMock,
  listarCategoriasProdutosMock,
  listarGiroProdutosEstoqueMock,
} = vi.hoisted(() => ({
  useEmpresaMock: vi.fn(),
  listarProdutosEstoqueMock: vi.fn(),
  obterResumoEstoqueMock: vi.fn(),
  listarCategoriasProdutosMock: vi.fn(),
  listarGiroProdutosEstoqueMock: vi.fn(),
}));

vi.mock("@/contexts/EmpresaContext", () => ({
  useEmpresa: useEmpresaMock,
}));

vi.mock("@/service/produto.service", () => ({
  listarProdutosEstoque: listarProdutosEstoqueMock,
  obterResumoEstoque: obterResumoEstoqueMock,
  listarCategoriasProdutos: listarCategoriasProdutosMock,
}));

vi.mock("@/service/vendas.service", () => ({
  listarGiroProdutosEstoque: listarGiroProdutosEstoqueMock,
}));

import {
  queryKeys,
} from "@/constants/queryKeys";
import {
  useCategoriasProdutos,
  useGiroProdutosEstoque,
  useProdutosEstoque,
  useResumoEstoque,
} from "@/hooks/useEstoque";
import type {
  ConsultaProdutosEstoque,
  GiroProdutoEstoque,
  PaginaProdutosEstoque,
  ResumoEstoque,
} from "@/types/produtos";

const consultaPadrao: Omit<ConsultaProdutosEstoque, "empresaId"> = {
  busca: "",
  categoria: null,
  status: "todos",
  ordemCodigo: "codigo-asc",
  page: 1,
  pageSize: 50,
};

let empresaIdAtual: string | null = "empresa-a";

function criarWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    );
  };
}

function criarQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

function pagina(total: number, page = 1): PaginaProdutosEstoque {
  return {
    items: [],
    total,
    page,
    pageSize: 50,
    totalPages: Math.ceil(total / 50),
  };
}

function resumo(totalProdutos: number): ResumoEstoque {
  return {
    totalProdutos,
    totalUnidades: 0,
    valorTotalEstoque: 0,
    skusZerados: 0,
    skusBaixos: 0,
  };
}

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => {
    resolve = resolver;
  });
  return { promise, resolve };
}

async function verificarIsolamentoEntreEmpresas<T>(args: {
  render: () => UseQueryResult<T, Error>;
  keyEmpresaA: readonly unknown[];
  keyEmpresaB: readonly unknown[];
  respostaA: T;
  respostaB: T;
  configurarRespostas: (a: Promise<T>, b: Promise<T>) => void;
  chamadas: () => number;
}) {
  empresaIdAtual = "empresa-a";
  const respostaA = deferred<T>();
  const respostaB = deferred<T>();
  args.configurarRespostas(respostaA.promise, respostaB.promise);

  const queryClient = criarQueryClient();
  const { result, rerender } = renderHook(args.render, {
    wrapper: criarWrapper(queryClient),
  });

  await waitFor(() => expect(args.chamadas()).toBe(1));
  expect(result.current.data).toBeUndefined();

  act(() => {
    empresaIdAtual = "empresa-b";
    rerender();
  });

  expect(result.current.data).toBeUndefined();
  await waitFor(() => expect(args.chamadas()).toBe(2));

  await act(async () => {
    respostaB.resolve(args.respostaB);
    await respostaB.promise;
  });
  await waitFor(() =>
    expect(result.current.data).toEqual(args.respostaB),
  );

  await act(async () => {
    respostaA.resolve(args.respostaA);
    await respostaA.promise;
  });
  await waitFor(() =>
    expect(queryClient.getQueryData(args.keyEmpresaA)).toEqual(
      args.respostaA,
    ),
  );
  expect(
    queryClient.getQueryData(args.keyEmpresaB),
  ).toEqual(args.respostaB);
  expect(result.current.data).toEqual(args.respostaB);
  queryClient.clear();
}

describe("hooks paginados de Estoque", () => {
  beforeEach(() => {
    empresaIdAtual = "empresa-a";
    useEmpresaMock.mockReset();
    useEmpresaMock.mockImplementation(() => ({
      empresaId: empresaIdAtual,
    }));
    listarProdutosEstoqueMock.mockReset();
    obterResumoEstoqueMock.mockReset();
    listarCategoriasProdutosMock.mockReset();
    listarGiroProdutosEstoqueMock.mockReset();
  });

  it("usa a empresa e os parâmetros efetivos na consulta da lista", async () => {
    const consulta = {
      ...consultaPadrao,
      busca: "  camisa Azul  ",
      categoria: "__all",
      status: "baixo" as const,
      ordemCodigo: "codigo-desc" as const,
      page: 3,
      pageSize: 100,
    };
    listarProdutosEstoqueMock.mockResolvedValue(pagina(126, 2));

    const queryClient = criarQueryClient();
    const { result } = renderHook(
      () => useProdutosEstoque(consulta),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(listarProdutosEstoqueMock).toHaveBeenCalledWith({
      ...consulta,
      categoria: null,
      empresaId: "empresa-a",
    });
    expect(result.current.data).toEqual(pagina(126, 2));
    expect(result.current.data?.page).toBe(2);
    queryClient.clear();
  });

  it("mantém busca literal e categorias equivalentes compartilham a chave", async () => {
    listarProdutosEstoqueMock.mockResolvedValue(pagina(0));
    const queryClient = criarQueryClient();
    let consulta = {
      ...consultaPadrao,
      busca: "  CAMISA  ",
      categoria: "",
    };
    const { result, rerender } = renderHook(
      () => useProdutosEstoque(consulta),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(listarProdutosEstoqueMock).toHaveBeenCalledWith({
      ...consulta,
      categoria: null,
      empresaId: "empresa-a",
    });

    consulta = { ...consulta, categoria: "__all" };
    rerender();
    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(1);
    expect(result.current.data).toEqual(pagina(0));
    queryClient.clear();
  });

  it("consulta resumo e categorias independentemente da lista", async () => {
    const valorResumo = resumo(42);
    obterResumoEstoqueMock.mockResolvedValue(valorResumo);
    listarCategoriasProdutosMock.mockResolvedValue(["Camisas", "Calças"]);

    const queryClient = criarQueryClient();
    const { result } = renderHook(
      () => ({ resumo: useResumoEstoque(), categorias: useCategoriasProdutos() }),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => {
      expect(result.current.resumo.isSuccess).toBe(true);
      expect(result.current.categorias.isSuccess).toBe(true);
    });
    expect(obterResumoEstoqueMock).toHaveBeenCalledWith("empresa-a");
    expect(listarCategoriasProdutosMock).toHaveBeenCalledWith("empresa-a");
    expect(result.current.resumo.data).toEqual(valorResumo);
    expect(result.current.categorias.data).toEqual(["Camisas", "Calças"]);
    queryClient.clear();
  });

  it("não refaz resumo nem categorias ao alterar filtros da lista", async () => {
    listarProdutosEstoqueMock.mockResolvedValue(pagina(10));
    obterResumoEstoqueMock.mockResolvedValue(resumo(10));
    listarCategoriasProdutosMock.mockResolvedValue(["Camisas"]);
    const queryClient = criarQueryClient();
    let consulta: Omit<ConsultaProdutosEstoque, "empresaId"> = {
      ...consultaPadrao,
    };
    const { result, rerender } = renderHook(
      () => ({
        lista: useProdutosEstoque(consulta),
        resumo: useResumoEstoque(),
        categorias: useCategoriasProdutos(),
      }),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => {
      expect(result.current.lista.isSuccess).toBe(true);
      expect(result.current.resumo.isSuccess).toBe(true);
      expect(result.current.categorias.isSuccess).toBe(true);
    });

    consulta = {
      ...consultaPadrao,
      busca: "camisa",
      categoria: "Camisas",
      status: "baixo",
      ordemCodigo: "codigo-desc",
      page: 2,
      pageSize: 100,
    };
    rerender();

    await waitFor(() =>
      expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(2),
    );
    expect(obterResumoEstoqueMock).toHaveBeenCalledTimes(1);
    expect(listarCategoriasProdutosMock).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });

  it("ordena e deduplica os IDs do giro sem mutar a entrada", async () => {
    const ids = ["produto-b", "produto-a", "produto-a"];
    const idsOriginais = [...ids];
    const giro: GiroProdutoEstoque[] = [
      { produtoId: "produto-a", quantidadeVendida: 5 },
      { produtoId: "produto-b", quantidadeVendida: 2 },
    ];
    listarGiroProdutosEstoqueMock.mockResolvedValue(giro);

    const queryClient = criarQueryClient();
    const { result, rerender } = renderHook(
      ({ produtoIds }: { produtoIds: readonly string[] }) =>
        useGiroProdutosEstoque(produtoIds),
      {
        initialProps: { produtoIds: ids },
        wrapper: criarWrapper(queryClient),
      },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledWith(
      "empresa-a",
      ["produto-a", "produto-b"],
    );
    expect(ids).toEqual(idsOriginais);

    rerender({ produtoIds: ["produto-a", "produto-b"] });
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(1);
    expect(result.current.data).toEqual(giro);
    queryClient.clear();
  });

  it("mantém a busca e retorna a página efetivamente informada pelo service", async () => {
    const resposta = pagina(101, 4);
    listarProdutosEstoqueMock.mockResolvedValue(resposta);
    const queryClient = criarQueryClient();
    const { result } = renderHook(
      () =>
        useProdutosEstoque({
          ...consultaPadrao,
          busca: "  CAMISA  ",
          page: 2,
        }),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(listarProdutosEstoqueMock).toHaveBeenCalledWith({
      ...consultaPadrao,
      busca: "  CAMISA  ",
      page: 2,
      empresaId: "empresa-a",
    });
    expect(result.current.data).toBe(resposta);
    expect(result.current.data?.page).toBe(4);
    queryClient.clear();
  });

  it("não expõe dados antigos enquanto filtros ou IDs mudam", async () => {
    const primeiraPagina = pagina(10, 1);
    const segundaPagina = pagina(3, 2);
    const idsPrimeiros = ["produto-a"];
    const idsSeguintes = ["produto-b"];
    const segundoGiro: GiroProdutoEstoque[] = [
      { produtoId: "produto-b", quantidadeVendida: 8 },
    ];
    const paginaPendente = deferred<PaginaProdutosEstoque>();
    const giroPendente = deferred<GiroProdutoEstoque[]>();
    listarProdutosEstoqueMock
      .mockResolvedValueOnce(primeiraPagina)
      .mockImplementationOnce(() => paginaPendente.promise);
    listarGiroProdutosEstoqueMock
      .mockResolvedValueOnce([])
      .mockImplementationOnce(() => giroPendente.promise);

    const queryClient = criarQueryClient();
    let consulta = { ...consultaPadrao };
    let produtoIds = idsPrimeiros;
    const { result, rerender } = renderHook(
      () => ({
        lista: useProdutosEstoque(consulta),
        giro: useGiroProdutosEstoque(produtoIds),
      }),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => {
      expect(result.current.lista.data).toEqual(primeiraPagina);
      expect(result.current.giro.data).toEqual([]);
    });

    act(() => {
      consulta = { ...consultaPadrao, page: 2, busca: "camisa" };
      produtoIds = idsSeguintes;
      rerender();
    });

    expect(result.current.lista.data).toBeUndefined();
    expect(result.current.giro.data).toBeUndefined();
    await waitFor(() => {
      expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(2);
      expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(2);
    });

    await act(async () => {
      paginaPendente.resolve(segundaPagina);
      giroPendente.resolve(segundoGiro);
      await Promise.all([paginaPendente.promise, giroPendente.promise]);
    });
    await waitFor(() => {
      expect(result.current.lista.data).toEqual(segundaPagina);
      expect(result.current.giro.data).toEqual(segundoGiro);
    });
    queryClient.clear();
  });

  it("desabilita os quatro hooks sem empresa e protege refetch manual", async () => {
    empresaIdAtual = null;
    const queryClient = criarQueryClient();
    const { result } = renderHook(
      () => ({
        lista: useProdutosEstoque(consultaPadrao),
        resumo: useResumoEstoque(),
        categorias: useCategoriasProdutos(),
        giro: useGiroProdutosEstoque(["produto-a"]),
      }),
      { wrapper: criarWrapper(queryClient) },
    );

    expect(result.current.lista.isPending).toBe(true);
    expect(result.current.lista.isFetching).toBe(false);
    expect(result.current.lista.data).toBeUndefined();
    expect(result.current.resumo.data).toBeUndefined();
    expect(result.current.categorias.data).toBeUndefined();
    expect(result.current.giro.data).toBeUndefined();
    expect(listarProdutosEstoqueMock).not.toHaveBeenCalled();
    expect(obterResumoEstoqueMock).not.toHaveBeenCalled();
    expect(listarCategoriasProdutosMock).not.toHaveBeenCalled();
    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();

    await act(async () => {
      await Promise.all([
        result.current.lista.refetch(),
        result.current.resumo.refetch(),
        result.current.categorias.refetch(),
        result.current.giro.refetch(),
      ]);
    });

    await waitFor(() => {
      expect(result.current.lista.isError).toBe(true);
      expect(result.current.resumo.isError).toBe(true);
      expect(result.current.categorias.isError).toBe(true);
      expect(result.current.giro.isError).toBe(true);
    });

    expect(listarProdutosEstoqueMock).not.toHaveBeenCalled();
    expect(obterResumoEstoqueMock).not.toHaveBeenCalled();
    expect(listarCategoriasProdutosMock).not.toHaveBeenCalled();
    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();
    expect(result.current.lista.data).toBeUndefined();
    expect(result.current.resumo.data).toBeUndefined();
    expect(result.current.categorias.data).toBeUndefined();
    expect(result.current.giro.data).toBeUndefined();
    expect(result.current.lista.error?.message).toContain("empresa ativa");
    expect(result.current.resumo.error?.message).toContain("empresa ativa");
    expect(result.current.categorias.error?.message).toContain("empresa ativa");
    expect(result.current.giro.error?.message).toContain("empresa ativa");
    queryClient.clear();
  });

  it("desabilita e protege o giro sem IDs, inclusive após refetch", async () => {
    const queryClient = criarQueryClient();
    const { result } = renderHook(
      () => useGiroProdutosEstoque([]),
      { wrapper: criarWrapper(queryClient) },
    );

    expect(result.current.isPending).toBe(true);
    expect(result.current.isFetching).toBe(false);
    expect(result.current.data).toBeUndefined();
    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.refetch();
    });

    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
    expect(result.current.error?.message).toContain("sem produtos");
    queryClient.clear();
  });

  it("remove os dados observados ao trocar de empresa válida para nenhuma", async () => {
    const dadosLista = pagina(5);
    listarProdutosEstoqueMock.mockResolvedValue(dadosLista);
    obterResumoEstoqueMock.mockResolvedValue(resumo(5));
    listarCategoriasProdutosMock.mockResolvedValue(["Camisas"]);
    listarGiroProdutosEstoqueMock.mockResolvedValue([
      { produtoId: "produto-a", quantidadeVendida: 4 },
    ]);
    const queryClient = criarQueryClient();
    const { result, rerender } = renderHook(
      () => ({
        lista: useProdutosEstoque(consultaPadrao),
        resumo: useResumoEstoque(),
        categorias: useCategoriasProdutos(),
        giro: useGiroProdutosEstoque(["produto-a"]),
      }),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => {
      expect(result.current.lista.isSuccess).toBe(true);
      expect(result.current.resumo.isSuccess).toBe(true);
      expect(result.current.categorias.isSuccess).toBe(true);
      expect(result.current.giro.isSuccess).toBe(true);
    });

    act(() => {
      empresaIdAtual = null;
      rerender();
    });

    expect(result.current.lista.data).toBeUndefined();
    expect(result.current.resumo.data).toBeUndefined();
    expect(result.current.categorias.data).toBeUndefined();
    expect(result.current.giro.data).toBeUndefined();
    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(1);
    expect(obterResumoEstoqueMock).toHaveBeenCalledTimes(1);
    expect(listarCategoriasProdutosMock).toHaveBeenCalledTimes(1);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });

  it("remove o giro anterior quando os IDs passam a ser vazios", async () => {
    const idsAntigos = ["produto-a"];
    let produtoIds: readonly string[] = idsAntigos;
    listarGiroProdutosEstoqueMock.mockResolvedValue([
      { produtoId: "produto-a", quantidadeVendida: 4 },
    ]);
    const queryClient = criarQueryClient();
    const { result, rerender } = renderHook(
      () => useGiroProdutosEstoque(produtoIds),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    act(() => {
      produtoIds = [];
      rerender();
    });

    expect(result.current.data).toBeUndefined();
    expect(result.current.isPending).toBe(true);
    expect(result.current.isFetching).toBe(false);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });

  it("isola lista e resumo durante troca de empresa e resposta atrasada", async () => {
    await verificarIsolamentoEntreEmpresas({
      render: () => useProdutosEstoque(consultaPadrao),
      keyEmpresaA: queryKeys.produtos.estoque.lista(
        "empresa-a",
        consultaPadrao,
      ),
      keyEmpresaB: queryKeys.produtos.estoque.lista(
        "empresa-b",
        consultaPadrao,
      ),
      respostaA: pagina(1),
      respostaB: pagina(2),
      configurarRespostas: (a, b) => {
        listarProdutosEstoqueMock
          .mockImplementationOnce(() => a)
          .mockImplementationOnce(() => b);
      },
      chamadas: () => listarProdutosEstoqueMock.mock.calls.length,
    });

    await verificarIsolamentoEntreEmpresas({
      render: () => useResumoEstoque(),
      keyEmpresaA: queryKeys.produtos.estoque.resumo("empresa-a"),
      keyEmpresaB: queryKeys.produtos.estoque.resumo("empresa-b"),
      respostaA: resumo(1),
      respostaB: resumo(2),
      configurarRespostas: (a, b) => {
        obterResumoEstoqueMock
          .mockImplementationOnce(() => a)
          .mockImplementationOnce(() => b);
      },
      chamadas: () => obterResumoEstoqueMock.mock.calls.length,
    });
  });

  it("isola categorias e giro durante troca de empresa e resposta atrasada", async () => {
    await verificarIsolamentoEntreEmpresas({
      render: () => useCategoriasProdutos(),
      keyEmpresaA: queryKeys.produtos.estoque.categorias("empresa-a"),
      keyEmpresaB: queryKeys.produtos.estoque.categorias("empresa-b"),
      respostaA: ["Categoria A"],
      respostaB: ["Categoria B"],
      configurarRespostas: (a, b) => {
        listarCategoriasProdutosMock
          .mockImplementationOnce(() => a)
          .mockImplementationOnce(() => b);
      },
      chamadas: () => listarCategoriasProdutosMock.mock.calls.length,
    });

    const ids = ["produto-a", "produto-b"];
    await verificarIsolamentoEntreEmpresas({
      render: () => useGiroProdutosEstoque(ids),
      keyEmpresaA: queryKeys.vendas.giroProdutosEstoque("empresa-a", ids),
      keyEmpresaB: queryKeys.vendas.giroProdutosEstoque("empresa-b", ids),
      respostaA: [
        { produtoId: "produto-a", quantidadeVendida: 1 },
      ],
      respostaB: [
        { produtoId: "produto-a", quantidadeVendida: 2 },
      ],
      configurarRespostas: (a, b) => {
        listarGiroProdutosEstoqueMock
          .mockImplementationOnce(() => a)
          .mockImplementationOnce(() => b);
      },
      chamadas: () => listarGiroProdutosEstoqueMock.mock.calls.length,
    });
  });

  it("preserva respostas vazias e resumo legitimamente zerado", async () => {
    listarProdutosEstoqueMock.mockResolvedValue(pagina(0));
    obterResumoEstoqueMock.mockResolvedValue(resumo(0));
    listarCategoriasProdutosMock.mockResolvedValue([]);
    listarGiroProdutosEstoqueMock.mockResolvedValue([]);
    const queryClient = criarQueryClient();
    const { result } = renderHook(
      () => ({
        lista: useProdutosEstoque(consultaPadrao),
        resumo: useResumoEstoque(),
        categorias: useCategoriasProdutos(),
        giro: useGiroProdutosEstoque(["produto-a"]),
      }),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => {
      expect(result.current.lista.isSuccess).toBe(true);
      expect(result.current.resumo.isSuccess).toBe(true);
      expect(result.current.categorias.isSuccess).toBe(true);
      expect(result.current.giro.isSuccess).toBe(true);
    });
    expect(result.current.lista.data).toEqual(pagina(0));
    expect(result.current.resumo.data).toEqual(resumo(0));
    expect(result.current.categorias.data).toEqual([]);
    expect(result.current.giro.data).toEqual([]);
    queryClient.clear();
  });

  it("propaga erros iniciais sem fabricar respostas vazias", async () => {
    const erro = new Error("Falha do service");
    listarProdutosEstoqueMock.mockRejectedValue(erro);
    obterResumoEstoqueMock.mockRejectedValue(erro);
    listarCategoriasProdutosMock.mockRejectedValue(erro);
    listarGiroProdutosEstoqueMock.mockRejectedValue(erro);
    const queryClient = criarQueryClient();
    const { result } = renderHook(
      () => ({
        lista: useProdutosEstoque(consultaPadrao),
        resumo: useResumoEstoque(),
        categorias: useCategoriasProdutos(),
        giro: useGiroProdutosEstoque(["produto-a"]),
      }),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => {
      expect(result.current.lista.isError).toBe(true);
      expect(result.current.resumo.isError).toBe(true);
      expect(result.current.categorias.isError).toBe(true);
      expect(result.current.giro.isError).toBe(true);
    });
    expect(result.current.lista.data).toBeUndefined();
    expect(result.current.resumo.data).toBeUndefined();
    expect(result.current.categorias.data).toBeUndefined();
    expect(result.current.giro.data).toBeUndefined();
    expect(result.current.lista.error).toBe(erro);
    expect(result.current.resumo.error).toBe(erro);
    expect(result.current.categorias.error).toBe(erro);
    expect(result.current.giro.error).toBe(erro);
    queryClient.clear();
  });

  it("mantém dados da mesma chave quando o refetch falha", async () => {
    const erro = new Error("Falha ao atualizar");
    const dadosLista = pagina(7);
    const dadosResumo = resumo(7);
    const dadosCategorias = ["Camisas"];
    const dadosGiro = [
      { produtoId: "produto-a", quantidadeVendida: 7 },
    ];
    listarProdutosEstoqueMock
      .mockResolvedValueOnce(dadosLista)
      .mockRejectedValueOnce(erro);
    obterResumoEstoqueMock
      .mockResolvedValueOnce(dadosResumo)
      .mockRejectedValueOnce(erro);
    listarCategoriasProdutosMock
      .mockResolvedValueOnce(dadosCategorias)
      .mockRejectedValueOnce(erro);
    listarGiroProdutosEstoqueMock
      .mockResolvedValueOnce(dadosGiro)
      .mockRejectedValueOnce(erro);
    const queryClient = criarQueryClient();
    const { result } = renderHook(
      () => ({
        lista: useProdutosEstoque(consultaPadrao),
        resumo: useResumoEstoque(),
        categorias: useCategoriasProdutos(),
        giro: useGiroProdutosEstoque(["produto-a"]),
      }),
      { wrapper: criarWrapper(queryClient) },
    );

    await waitFor(() => {
      expect(result.current.lista.data).toEqual(dadosLista);
      expect(result.current.resumo.data).toEqual(dadosResumo);
      expect(result.current.categorias.data).toEqual(dadosCategorias);
      expect(result.current.giro.data).toEqual(dadosGiro);
    });

    let listaRefetch:
      | Awaited<ReturnType<typeof result.current.lista.refetch>>
      | undefined;
    let resumoRefetch:
      | Awaited<ReturnType<typeof result.current.resumo.refetch>>
      | undefined;
    let categoriasRefetch:
      | Awaited<ReturnType<typeof result.current.categorias.refetch>>
      | undefined;
    let giroRefetch:
      | Awaited<ReturnType<typeof result.current.giro.refetch>>
      | undefined;

    await act(async () => {
      listaRefetch = await result.current.lista.refetch();
      resumoRefetch = await result.current.resumo.refetch();
      categoriasRefetch = await result.current.categorias.refetch();
      giroRefetch = await result.current.giro.refetch();
    });

    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(2);
    expect(obterResumoEstoqueMock).toHaveBeenCalledTimes(2);
    expect(listarCategoriasProdutosMock).toHaveBeenCalledTimes(2);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(2);
    expect(result.current.lista.data).toEqual(dadosLista);
    expect(result.current.resumo.data).toEqual(dadosResumo);
    expect(result.current.categorias.data).toEqual(dadosCategorias);
    expect(result.current.giro.data).toEqual(dadosGiro);
    expect(listaRefetch?.data).toEqual(dadosLista);
    expect(resumoRefetch?.data).toEqual(dadosResumo);
    expect(categoriasRefetch?.data).toEqual(dadosCategorias);
    expect(giroRefetch?.data).toEqual(dadosGiro);
    expect(listaRefetch?.isRefetchError).toBe(true);
    expect(resumoRefetch?.isRefetchError).toBe(true);
    expect(categoriasRefetch?.isRefetchError).toBe(true);
    expect(giroRefetch?.isRefetchError).toBe(true);
    expect(listaRefetch?.error).toBe(erro);
    expect(resumoRefetch?.error).toBe(erro);
    expect(categoriasRefetch?.error).toBe(erro);
    expect(giroRefetch?.error).toBe(erro);
    queryClient.clear();
  });

  it("invalida as novas consultas pelas raízes existentes de produto e venda", async () => {
    const queryClient = criarQueryClient();
    const lista = queryKeys.produtos.estoque.lista(
      "empresa-a",
      consultaPadrao,
    );
    const resumoKey = queryKeys.produtos.estoque.resumo("empresa-a");
    const categorias = queryKeys.produtos.estoque.categorias("empresa-a");
    const giro = queryKeys.vendas.giroProdutosEstoque(
      "empresa-a",
      ["produto-a"],
    );
    const legadoProdutos = queryKeys.produtos.listaEmpresa("empresa-a");
    const legadoGiro = queryKeys.produtos.giroEmpresa("empresa-a");

    for (const key of [lista, resumoKey, categorias, giro, legadoProdutos, legadoGiro]) {
      queryClient.setQueryData(key, { carregado: true });
    }

    await queryClient.invalidateQueries({
      queryKey: queryKeys.produtos.all,
      refetchType: "none",
    });

    for (const key of [lista, resumoKey, categorias, legadoProdutos]) {
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    }
    expect(queryClient.getQueryState(giro)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(legadoGiro)?.isInvalidated).toBe(false);

    await queryClient.invalidateQueries({
      queryKey: queryKeys.vendas.all,
      refetchType: "none",
    });
    expect(queryClient.getQueryState(giro)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(legadoGiro)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(lista)?.isInvalidated).toBe(true);
    queryClient.clear();
  });
});
