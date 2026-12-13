import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ProdutoFull } from "@/integrations/supabase/produtos-extra";

const { listarProdutosEstoqueMock, listarGiroProdutosEstoqueMock } = vi.hoisted(
  () => ({
    listarProdutosEstoqueMock: vi.fn(),
    listarGiroProdutosEstoqueMock: vi.fn(),
  }),
);

vi.mock("@/service/produto.service", () => ({
  listarProdutosEstoque: listarProdutosEstoqueMock,
}));

vi.mock("@/service/vendas.service", () => ({
  listarGiroProdutosEstoque: listarGiroProdutosEstoqueMock,
}));

import {
  prepararLinhasExportacaoEstoque,
  type ConsultaExportacaoEstoque,
} from "@/lib/exportacao-estoque";
import type {
  ConsultaProdutosEstoque,
  GiroProdutoEstoque,
  PaginaProdutosEstoque,
} from "@/types/produtos";

const consultaBase: ConsultaExportacaoEstoque = {
  empresaId: "empresa-a",
  busca: "",
  categoria: null,
  status: "todos",
  ordemCodigo: "codigo-asc",
};

function criarProduto(
  indice: number,
  sobrescritas: Partial<ProdutoFull> = {},
): ProdutoFull {
  return {
    id: `produto-${indice}`,
    empresa_id: "empresa-a",
    codigo: String(indice).padStart(4, "0"),
    descricao: `Produto ${indice}`,
    estoque_atual: 8,
    estoque_minimo: 3,
    created_at: "2026-09-01T10:00:00Z",
    updated_at: "2026-09-01T10:00:00Z",
    nome: null,
    categoria: null,
    marca: null,
    unidade: "UN",
    custo_compra: 12.5,
    preco_venda: 20,
    fornecedor: null,
    observacoes: null,
    ativo: true,
    ...sobrescritas,
  };
}

function criarPagina(
  items: ProdutoFull[],
  page: number,
  total: number,
  pageSize = 500,
  totalPages = Math.max(1, Math.ceil(total / pageSize)),
): PaginaProdutosEstoque {
  return { items, total, page, pageSize, totalPages };
}

function configurarProdutos(produtos: ProdutoFull[], total = produtos.length) {
  listarProdutosEstoqueMock.mockImplementation(
    async (consulta: ConsultaProdutosEstoque) => {
      const inicio = (consulta.page - 1) * consulta.pageSize;
      return criarPagina(
        produtos.slice(inicio, inicio + consulta.pageSize),
        consulta.page,
        total,
        consulta.pageSize,
      );
    },
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  listarProdutosEstoqueMock.mockReset();
  listarGiroProdutosEstoqueMock.mockReset();
  listarGiroProdutosEstoqueMock.mockResolvedValue([] satisfies GiroProdutoEstoque[]);
});

describe("prepararLinhasExportacaoEstoque", () => {
  it("preserva empresa, filtros literais e ordenação e força página 1 em lote de 500", async () => {
    const produtos = [criarProduto(1), criarProduto(2)];
    configurarProdutos(produtos);
    listarGiroProdutosEstoqueMock.mockResolvedValue([
      { produtoId: "produto-1", quantidadeVendida: 0 },
    ]);

    const linhas = await prepararLinhasExportacaoEstoque({
      ...consultaBase,
      busca: "  A+[.*?] ",
      categoria: "Roupas e acessórios",
      status: "baixo",
      ordemCodigo: "codigo-desc",
    });

    expect(listarProdutosEstoqueMock).toHaveBeenCalledExactlyOnceWith({
      empresaId: "empresa-a",
      busca: "  A+[.*?] ",
      categoria: "Roupas e acessórios",
      status: "baixo",
      ordemCodigo: "codigo-desc",
      page: 1,
      pageSize: 500,
    });
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledExactlyOnceWith(
      "empresa-a",
      ["produto-1", "produto-2"],
    );
    expect(linhas.map((linha) => linha.Código)).toEqual(
      produtos.map((produto) => produto.codigo),
    );
    expect(linhas.map((linha) => linha.Giro)).toEqual([0, 0]);
  });

  it("carrega mais de 1.000 produtos em sequência, preserva ordem e consulta giro por lote", async () => {
    const produtos = Array.from({ length: 1201 }, (_, indice) =>
      criarProduto(indice),
    );
    const eventos: string[] = [];
    listarProdutosEstoqueMock.mockImplementation(
      async (consulta: ConsultaProdutosEstoque) => {
        eventos.push(`produtos:${consulta.page}`);
        const inicio = (consulta.page - 1) * consulta.pageSize;
        return criarPagina(
          produtos.slice(inicio, inicio + consulta.pageSize),
          consulta.page,
          produtos.length,
          consulta.pageSize,
        );
      },
    );
    listarGiroProdutosEstoqueMock.mockImplementation(
      async (_empresaId: string, produtoIds: string[]) => {
        eventos.push(`giro:${produtoIds.length}`);
        return produtoIds.map((produtoId) => ({
          produtoId,
          quantidadeVendida: 1,
        }));
      },
    );

    const filtros = {
      ...consultaBase,
      busca: "  camisa + azul  ",
      categoria: "Roupas",
      status: "baixo" as const,
      ordemCodigo: "codigo-desc" as const,
    };
    const linhas = await prepararLinhasExportacaoEstoque(filtros);

    expect(linhas).toHaveLength(1201);
    expect(linhas[0].Código).toBe("0000");
    expect(linhas[500].Código).toBe("0500");
    expect(linhas[1200].Código).toBe("1200");
    expect(linhas.every((linha) => linha.Giro === 1)).toBe(true);
    expect(eventos).toEqual([
      "produtos:1",
      "giro:500",
      "produtos:2",
      "giro:500",
      "produtos:3",
      "giro:201",
    ]);
    expect(listarProdutosEstoqueMock.mock.calls.map(([arg]) => arg)).toEqual(
      [1, 2, 3].map((page) => ({
        ...filtros,
        page,
        pageSize: 500,
      })),
    );
    expect(
      listarGiroProdutosEstoqueMock.mock.calls.map(([empresaId]) => empresaId),
    ).toEqual(["empresa-a", "empresa-a", "empresa-a"]);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenNthCalledWith(
      1,
      "empresa-a",
      produtos.slice(0, 500).map((produto) => produto.id),
    );
    expect(listarGiroProdutosEstoqueMock).toHaveBeenNthCalledWith(
      2,
      "empresa-a",
      produtos.slice(500, 1000).map((produto) => produto.id),
    );
    expect(listarGiroProdutosEstoqueMock).toHaveBeenNthCalledWith(
      3,
      "empresa-a",
      produtos.slice(1000).map((produto) => produto.id),
    );
  });

  it("não solicita uma página extra quando o total é múltiplo exato do lote", async () => {
    const produtos = Array.from({ length: 1000 }, (_, indice) =>
      criarProduto(indice),
    );
    configurarProdutos(produtos);

    const linhas = await prepararLinhasExportacaoEstoque(consultaBase);

    expect(linhas).toHaveLength(1000);
    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(2);
    expect(listarProdutosEstoqueMock.mock.calls.map(([arg]) => arg.page)).toEqual([
      1,
      2,
    ]);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(2);
  });

  it("não depende da página ou do tamanho selecionado na interface", async () => {
    configurarProdutos([criarProduto(1)]);

    await prepararLinhasExportacaoEstoque(consultaBase);

    expect(listarProdutosEstoqueMock).toHaveBeenCalledWith({
      ...consultaBase,
      page: 1,
      pageSize: 500,
    });
  });

  it("usa categoria ausente como todas as categorias sem alterar os demais filtros", async () => {
    configurarProdutos([criarProduto(1)]);

    await prepararLinhasExportacaoEstoque({
      ...consultaBase,
      categoria: null,
      busca: "  camisa + azul  ",
      ordemCodigo: "codigo-desc",
    });

    expect(listarProdutosEstoqueMock).toHaveBeenCalledWith({
      ...consultaBase,
      categoria: null,
      busca: "  camisa + azul  ",
      ordemCodigo: "codigo-desc",
      page: 1,
      pageSize: 500,
    });
  });

  it("retorna conjunto vazio sem consultar giro quando o service confirma total zero", async () => {
    listarProdutosEstoqueMock.mockResolvedValue(criarPagina([], 1, 0));

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).resolves.toEqual([]);

    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(1);
    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();
  });

  it("associa giro exclusivamente por ID, preserva zero e usa zero para ID ausente após sucesso", async () => {
    const produtos = [
      criarProduto(1, { descricao: "Terno Slim" }),
      criarProduto(2, { descricao: "Terno Slim" }),
      criarProduto(3, { descricao: "Terno Slim" }),
    ];
    configurarProdutos(produtos);
    listarGiroProdutosEstoqueMock.mockResolvedValue([
      { produtoId: "produto-2", quantidadeVendida: 7 },
      { produtoId: "produto-1", quantidadeVendida: 0 },
    ]);

    const linhas = await prepararLinhasExportacaoEstoque(consultaBase);

    expect(linhas.map((linha) => linha.Giro)).toEqual([0, 7, 0]);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledWith(
      "empresa-a",
      ["produto-1", "produto-2", "produto-3"],
    );
  });

  it("preserva o esquema, a ordem das colunas e os valores do XLSX sem descrição", async () => {
    const produto = criarProduto(1, {
      codigo: "A-01",
      nome: null,
      descricao: "Produto 1",
      categoria: null,
      marca: null,
      estoque_atual: -2,
      estoque_minimo: 3,
      custo_compra: 12.5,
      preco_venda: 20,
      ativo: false,
    });
    configurarProdutos([produto]);
    listarGiroProdutosEstoqueMock.mockResolvedValue([
      { produtoId: produto.id, quantidadeVendida: 0 },
    ]);

    const [linha] = await prepararLinhasExportacaoEstoque(consultaBase);

    expect(Object.keys(linha)).toEqual([
      "Código",
      "Produto",
      "Categoria",
      "Marca",
      "Unidade",
      "Estoque atual",
      "Estoque mínimo",
      "Situação do estoque",
      "Giro",
      "Custo de compra unitário",
      "Preço de venda unitário",
      "Valor em estoque",
      "Status do produto",
    ]);
    expect(linha).toEqual({
      Código: "A-01",
      Produto: "Produto 1",
      Categoria: "",
      Marca: "",
      Unidade: "UN",
      "Estoque atual": -2,
      "Estoque mínimo": 3,
      "Situação do estoque": "Zerado",
      Giro: 0,
      "Custo de compra unitário": 12.5,
      "Preço de venda unitário": 20,
      "Valor em estoque": -25,
      "Status do produto": "Inativo",
    });
    expect(typeof linha["Estoque atual"]).toBe("number");
    expect(typeof linha["Custo de compra unitário"]).toBe("number");
    expect(typeof linha["Preço de venda unitário"]).toBe("number");
    expect(typeof linha["Valor em estoque"]).toBe("number");
    expect(typeof linha.Giro).toBe("number");
  });

  it("inclui Descrição em todas as linhas se ela for necessária só em lote posterior", async () => {
    const produtos = Array.from({ length: 501 }, (_, indice) =>
      criarProduto(indice),
    );
    produtos[500] = criarProduto(500, {
      nome: "Nome comercial 500",
      descricao: "Descrição histórica 500",
    });
    configurarProdutos(produtos);

    const linhas = await prepararLinhasExportacaoEstoque(consultaBase);

    expect(linhas).toHaveLength(501);
    expect(Object.keys(linhas[0])).toContain("Descrição");
    expect(linhas[0].Descrição).toBe("Produto 0");
    expect(linhas[500].Produto).toBe("Nome comercial 500");
    expect(linhas[500].Descrição).toBe("Descrição histórica 500");
    expect(linhas.every((linha) => Object.hasOwn(linha, "Descrição"))).toBe(
      true,
    );
  });

  it.each([
    [-2, "Zerado"],
    [0, "Zerado"],
    [3, "Crítico"],
    [4, "OK"],
  ])("preserva a classificação de estoque %s", async (estoque, situacao) => {
    configurarProdutos([
      criarProduto(1, { estoque_atual: estoque, estoque_minimo: 3 }),
    ]);

    const [linha] = await prepararLinhasExportacaoEstoque(consultaBase);

    expect(linha["Situação do estoque"]).toBe(situacao);
  });

  it("propaga uma falha da primeira consulta de produtos sem consultar giro", async () => {
    const erro = new Error("Falha ao listar produtos");
    listarProdutosEstoqueMock.mockRejectedValue(erro);

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).rejects.toBe(erro);
    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();
  });

  it("propaga falha em página posterior e não retorna linhas parciais", async () => {
    const erro = new Error("Falha na página 2");
    const produtos = Array.from({ length: 501 }, (_, indice) =>
      criarProduto(indice),
    );
    listarProdutosEstoqueMock.mockImplementation(
      async (consulta: ConsultaProdutosEstoque) => {
        if (consulta.page === 2) throw erro;
        return criarPagina(produtos.slice(0, 500), 1, 501);
      },
    );

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).rejects.toBe(erro);
    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(2);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(1);
  });

  it("propaga falha de giro e não consulta lotes seguintes", async () => {
    const erro = new Error("Falha ao consultar giro");
    const produtos = Array.from({ length: 501 }, (_, indice) =>
      criarProduto(indice),
    );
    configurarProdutos(produtos);
    listarGiroProdutosEstoqueMock
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(erro);

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).rejects.toBe(erro);
    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(2);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(2);
  });

  it("detecta alteração do total entre lotes", async () => {
    const produtos = Array.from({ length: 501 }, (_, indice) =>
      criarProduto(indice),
    );
    listarProdutosEstoqueMock
      .mockResolvedValueOnce(criarPagina(produtos.slice(0, 500), 1, 501))
      .mockResolvedValueOnce(criarPagina(produtos.slice(500), 2, 502));

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).rejects.toThrow(/metadados mudaram entre os lotes/);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "tamanho do lote",
      criarPagina([criarProduto(1)], 1, 1, 250, 1),
      /tamanho do lote retornado/,
    ],
    [
      "total de páginas",
      criarPagina([], 1, 501, 500, 1),
      /o total de páginas/,
    ],
  ])("detecta metadados incoerentes de %s", async (_descricao, pagina, erro) => {
    listarProdutosEstoqueMock.mockResolvedValue(pagina);

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).rejects.toThrow(erro);
    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();
  });

  it("detecta resposta com página diferente da solicitada", async () => {
    const produtos = Array.from({ length: 501 }, (_, indice) =>
      criarProduto(indice),
    );
    listarProdutosEstoqueMock
      .mockResolvedValueOnce(criarPagina(produtos.slice(0, 500), 1, 501))
      .mockResolvedValueOnce(criarPagina([], 1, 501));

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).rejects.toThrow(/foi respondida como página 1/);
    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(2);
  });

  it("detecta lote com quantidade de produtos incompatível com os metadados", async () => {
    listarProdutosEstoqueMock.mockResolvedValue(
      criarPagina([criarProduto(1)], 1, 501),
    );

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).rejects.toThrow(/eram esperados 500/);
    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();
  });

  it("interrompe na última página incompleta sem retornar resultado parcial", async () => {
    const produtos = Array.from({ length: 500 }, (_, indice) =>
      criarProduto(indice),
    );
    listarProdutosEstoqueMock
      .mockResolvedValueOnce(criarPagina(produtos, 1, 501))
      .mockResolvedValueOnce(criarPagina([], 2, 501));

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).rejects.toThrow(/contém 0 produtos; eram esperados 1/);
    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(2);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(1);
  });

  it("detecta produto duplicado dentro de um mesmo lote", async () => {
    const produto = criarProduto(1);
    listarProdutosEstoqueMock.mockResolvedValue(
      criarPagina([produto, produto], 1, 2),
    );

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).rejects.toThrow(/apareceu mais de uma vez/);
    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();
  });

  it("detecta produto duplicado entre lotes sem deduplicar", async () => {
    const produtosPrimeiroLote = Array.from({ length: 500 }, (_, indice) =>
      criarProduto(indice),
    );
    const produtosSegundoLote = [
      produtosPrimeiroLote[499],
      ...Array.from({ length: 499 }, (_, indice) => criarProduto(indice + 500)),
    ];
    listarProdutosEstoqueMock
      .mockResolvedValueOnce(criarPagina(produtosPrimeiroLote, 1, 1000))
      .mockResolvedValueOnce(criarPagina(produtosSegundoLote, 2, 1000));

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase),
    ).rejects.toThrow(/apareceu mais de uma vez/);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(1);
  });

  it("cancela antes da primeira consulta", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      prepararLinhasExportacaoEstoque(consultaBase, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(listarProdutosEstoqueMock).not.toHaveBeenCalled();
    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();
  });

  it("cancela cooperativamente após a consulta de produtos em andamento", async () => {
    const pendente = deferred<PaginaProdutosEstoque>();
    listarProdutosEstoqueMock.mockReturnValue(pendente.promise);
    const controller = new AbortController();

    const resultado = prepararLinhasExportacaoEstoque(
      consultaBase,
      controller.signal,
    );
    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(1);
    controller.abort();
    pendente.resolve(criarPagina([criarProduto(1)], 1, 1));

    await expect(resultado).rejects.toMatchObject({ name: "AbortError" });
    expect(listarGiroProdutosEstoqueMock).not.toHaveBeenCalled();
  });

  it("cancela cooperativamente após a consulta de giro em andamento", async () => {
    const pendente = deferred<GiroProdutoEstoque[]>();
    const produtos = Array.from({ length: 501 }, (_, indice) =>
      criarProduto(indice),
    );
    configurarProdutos(produtos);
    listarGiroProdutosEstoqueMock.mockReturnValue(pendente.promise);
    const controller = new AbortController();

    const resultado = prepararLinhasExportacaoEstoque(
      consultaBase,
      controller.signal,
    );
    await vi.waitFor(() =>
      expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(1),
    );
    controller.abort();
    pendente.resolve([]);

    await expect(resultado).rejects.toMatchObject({ name: "AbortError" });
    expect(listarProdutosEstoqueMock).toHaveBeenCalledTimes(1);
    expect(listarGiroProdutosEstoqueMock).toHaveBeenCalledTimes(1);
  });
});
