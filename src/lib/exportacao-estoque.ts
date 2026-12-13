import { classificarEstoque } from "@/lib/classificar-estoque";
import { listarProdutosEstoque } from "@/service/produto.service";
import { listarGiroProdutosEstoque } from "@/service/vendas.service";
import type {
  ConsultaProdutosEstoque,
  PaginaProdutosEstoque,
} from "@/types/produtos";

const TAMANHO_LOTE = 500;

export type ConsultaExportacaoEstoque = Omit<
  ConsultaProdutosEstoque,
  "page" | "pageSize"
>;

type CamposLinhaExportacaoEstoque = {
  Código: string;
  Produto: string;
  Descrição: string;
  Categoria: string;
  Marca: string;
  Unidade: string;
  "Estoque atual": number;
  "Estoque mínimo": number;
  "Situação do estoque": string;
  Giro: number;
  "Custo de compra unitário": number;
  "Preço de venda unitário": number;
  "Valor em estoque": number;
  "Status do produto": string;
};

export type LinhaExportacaoEstoque = Omit<
  CamposLinhaExportacaoEstoque,
  "Descrição"
> & Partial<Pick<CamposLinhaExportacaoEstoque, "Descrição">>;

type MetadadosPagina = Pick<
  PaginaProdutosEstoque,
  "total" | "pageSize" | "totalPages"
>;

function lancarSeCancelada(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const erro = new Error("A preparação da exportação do Estoque foi cancelada.");
    erro.name = "AbortError";
    throw erro;
  }
}

function erroInconsistencia(detalhe: string): Error {
  return new Error(`Inconsistência na exportação do Estoque: ${detalhe}`);
}

function validarPagina(
  resultado: PaginaProdutosEstoque,
  paginaSolicitada: number,
  referencia?: MetadadosPagina,
): void {
  const { total, page, pageSize, totalPages, items } = resultado;

  if (
    !Number.isSafeInteger(total) ||
    total < 0 ||
    !Number.isSafeInteger(page) ||
    !Number.isSafeInteger(pageSize) ||
    !Number.isSafeInteger(totalPages) ||
    totalPages < 1 ||
    !Array.isArray(items)
  ) {
    throw erroInconsistencia("metadados ou itens inválidos.");
  }

  if (page !== paginaSolicitada) {
    throw erroInconsistencia(
      `a página ${paginaSolicitada} foi respondida como página ${page}.`,
    );
  }

  if (pageSize !== TAMANHO_LOTE) {
    throw erroInconsistencia(
      `o tamanho do lote retornado foi ${pageSize}, esperado ${TAMANHO_LOTE}.`,
    );
  }

  const totalPagesCalculado = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages !== totalPagesCalculado) {
    throw erroInconsistencia(
      `o total de páginas (${totalPages}) não corresponde ao total e tamanho do lote (${totalPagesCalculado}).`,
    );
  }

  if (
    referencia &&
    (total !== referencia.total ||
      pageSize !== referencia.pageSize ||
      totalPages !== referencia.totalPages)
  ) {
    throw erroInconsistencia("os metadados mudaram entre os lotes.");
  }

  const itensEsperados = Math.max(
    0,
    Math.min(
      pageSize,
      total - (paginaSolicitada - 1) * pageSize,
    ),
  );
  if (items.length !== itensEsperados) {
    throw erroInconsistencia(
      `a página ${paginaSolicitada} contém ${items.length} produtos; eram esperados ${itensEsperados}.`,
    );
  }
}

function validarERegistrarIds(
  produtos: PaginaProdutosEstoque["items"],
  idsEncontrados: Set<string>,
): void {
  for (const produto of produtos) {
    if (typeof produto.id !== "string" || produto.id.length === 0) {
      throw erroInconsistencia("foi encontrado um produto sem ID válido.");
    }

    if (idsEncontrados.has(produto.id)) {
      throw erroInconsistencia(
        `o produto ${produto.id} apareceu mais de uma vez entre os lotes.`,
      );
    }

    idsEncontrados.add(produto.id);
  }
}

function registrarGiroDoLote(
  produtoIds: string[],
  giroDoLote: Awaited<ReturnType<typeof listarGiroProdutosEstoque>>,
  giroPorProdutoId: Map<string, number>,
): void {
  const idsDoLote = new Set(produtoIds);
  const idsDeGiroRecebidos = new Set<string>();

  for (const giro of giroDoLote) {
    if (!idsDoLote.has(giro.produtoId)) {
      throw erroInconsistencia(
        `o giro retornou o produto ${giro.produtoId}, que não pertence ao lote consultado.`,
      );
    }

    if (idsDeGiroRecebidos.has(giro.produtoId)) {
      throw erroInconsistencia(
        `o giro retornou mais de uma linha para o produto ${giro.produtoId}.`,
      );
    }

    idsDeGiroRecebidos.add(giro.produtoId);
    giroPorProdutoId.set(giro.produtoId, giro.quantidadeVendida);
  }
}

function prepararLinhas(
  produtos: PaginaProdutosEstoque["items"],
  giroPorProdutoId: Map<string, number>,
): LinhaExportacaoEstoque[] {
  const incluirDescricao = produtos.some(
    (produto) =>
      produto.descricao &&
      produto.descricao !== (produto.nome ?? produto.descricao),
  );

  return produtos.map((produto) => {
    const estoque = Number(produto.estoque_atual ?? 0);
    const minimo = Number(produto.estoque_minimo ?? 0);
    const custo = Number(produto.custo_compra ?? 0);

    return {
      Código: produto.codigo,
      Produto: produto.nome ?? produto.descricao,
      ...(incluirDescricao ? { Descrição: produto.descricao } : {}),
      Categoria: produto.categoria ?? "",
      Marca: produto.marca ?? "",
      Unidade: produto.unidade,
      "Estoque atual": estoque,
      "Estoque mínimo": minimo,
      "Situação do estoque": classificarEstoque(estoque, minimo).label,
      Giro: giroPorProdutoId.get(produto.id) ?? 0,
      "Custo de compra unitário": custo,
      "Preço de venda unitário": Number(produto.preco_venda ?? 0),
      "Valor em estoque": estoque * custo,
      "Status do produto": produto.ativo === false ? "Inativo" : "Ativo",
    };
  });
}

/**
 * Prepara todas as linhas filtradas, em ordem de servidor, em lotes sequenciais.
 * As leituras não formam um snapshot transacional: mudanças concorrentes que
 * preservem os metadados e não gerem IDs duplicados podem não ser detectadas.
 */
export async function prepararLinhasExportacaoEstoque(
  consulta: ConsultaExportacaoEstoque,
  signal?: AbortSignal,
): Promise<LinhaExportacaoEstoque[]> {
  const consultaFixa: Omit<ConsultaProdutosEstoque, "page" | "pageSize"> = {
    empresaId: consulta.empresaId,
    busca: consulta.busca,
    categoria: consulta.categoria,
    status: consulta.status,
    ordemCodigo: consulta.ordemCodigo,
  };

  const produtos: PaginaProdutosEstoque["items"] = [];
  const idsEncontrados = new Set<string>();
  const giroPorProdutoId = new Map<string, number>();
  let metadadosReferencia: MetadadosPagina | undefined;
  let totalEsperado = 0;
  let totalPaginasEsperado = 1;

  for (let paginaSolicitada = 1; paginaSolicitada <= totalPaginasEsperado; paginaSolicitada += 1) {
    lancarSeCancelada(signal);

    const resposta = await listarProdutosEstoque({
      ...consultaFixa,
      page: paginaSolicitada,
      pageSize: TAMANHO_LOTE,
    });
    lancarSeCancelada(signal);

    validarPagina(resposta, paginaSolicitada, metadadosReferencia);

    if (!metadadosReferencia) {
      metadadosReferencia = {
        total: resposta.total,
        pageSize: resposta.pageSize,
        totalPages: resposta.totalPages,
      };
      totalEsperado = resposta.total;
      totalPaginasEsperado = resposta.totalPages;

      if (totalEsperado === 0) {
        lancarSeCancelada(signal);
        return [];
      }
    }

    validarERegistrarIds(resposta.items, idsEncontrados);
    produtos.push(...resposta.items);

    const produtoIdsDoLote = resposta.items.map((produto) => produto.id);
    if (produtoIdsDoLote.length > 0) {
      lancarSeCancelada(signal);
      const giroDoLote = await listarGiroProdutosEstoque(
        consultaFixa.empresaId,
        produtoIdsDoLote,
      );
      lancarSeCancelada(signal);
      registrarGiroDoLote(
        produtoIdsDoLote,
        giroDoLote,
        giroPorProdutoId,
      );
    }
  }

  if (produtos.length !== totalEsperado) {
    throw erroInconsistencia(
      `foram carregados ${produtos.length} produtos; eram esperados ${totalEsperado}.`,
    );
  }

  lancarSeCancelada(signal);
  const linhas = prepararLinhas(produtos, giroPorProdutoId);
  lancarSeCancelada(signal);
  return linhas;
}
