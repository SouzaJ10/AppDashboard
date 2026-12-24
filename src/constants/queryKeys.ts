import type { ConsultaProdutosEstoque } from "@/types/produtos";
import type {
  ConsultaHistoricoVendas,
  ConsultaResumoComercialVendas,
  ConsultaVendasBase,
} from "@/types/vendas";

type FiltrosConsultaEstoque = Omit<
  ConsultaProdutosEstoque,
  "empresaId"
>;

type FiltrosVendas = Omit<ConsultaVendasBase, "empresaId">;
type FiltrosHistoricoVendas = Omit<ConsultaHistoricoVendas, "empresaId">;
type FiltrosResumoComercialVendas = Omit<ConsultaResumoComercialVendas, "empresaId">;

export type ConsultaEfetivaVendas = Required<FiltrosVendas>;
export type ConsultaEfetivaHistoricoVendas = Required<FiltrosHistoricoVendas>;
export type ConsultaEfetivaResumoComercialVendas = Required<FiltrosResumoComercialVendas>;

/** Os mesmos parâmetros efetivos devem compor a chave e a chamada ao service. */
export function consultaEfetivaVendas(consulta: FiltrosVendas): ConsultaEfetivaVendas {
  return {
    busca: consulta.busca === undefined ? "" : consulta.busca,
    clienteModo: consulta.clienteModo === undefined ? "todos" : consulta.clienteModo,
    clienteChave: consulta.clienteChave === undefined ? null : consulta.clienteChave,
    dataInicial: consulta.dataInicial === undefined ? null : consulta.dataInicial,
    dataFinal: consulta.dataFinal === undefined ? null : consulta.dataFinal,
  };
}

export function consultaEfetivaHistoricoVendas(
  consulta: FiltrosHistoricoVendas,
): ConsultaEfetivaHistoricoVendas {
  return {
    ...consultaEfetivaVendas(consulta),
    page: consulta.page === undefined ? 1 : consulta.page,
    pageSize: consulta.pageSize === undefined ? 50 : consulta.pageSize,
  };
}

export function consultaEfetivaResumoComercialVendas(
  consulta: FiltrosResumoComercialVendas,
): ConsultaEfetivaResumoComercialVendas {
  return {
    ...consultaEfetivaVendas(consulta),
    comparar: consulta.comparar === undefined ? false : consulta.comparar,
    anteriorDataInicial: consulta.anteriorDataInicial === undefined ? null : consulta.anteriorDataInicial,
    anteriorDataFinal: consulta.anteriorDataFinal === undefined ? null : consulta.anteriorDataFinal,
  };
}

export function normalizarCategoriaEstoque(
  categoria: string | null,
): string | null {
  return !categoria || categoria === "__all"
    ? null
    : categoria;
}

export function normalizarIdsGiroEstoque(
  produtoIds: readonly string[],
): string[] {
  return [...new Set(produtoIds)].sort();
}

export const queryKeys = {
  vendas: {
    // Raiz da família. Continua útil para invalidar
    // caches de vendas de todas as empresas.
    all: ["vendas"] as const,

    empresa: (empresaId: string | null) =>
      ["vendas", empresaId] as const,

    giroProdutosEstoque: (
      empresaId: string | null,
      produtoIds: readonly string[],
    ) =>
      [
        "vendas",
        empresaId,
        "giro-produtos-estoque",
        normalizarIdsGiroEstoque(produtoIds),
      ] as const,

    consultas: {
      historico: (
        empresaId: string | null,
        userId: string | null,
        consulta: ConsultaEfetivaHistoricoVendas,
      ) => ["vendas", empresaId, "consultas", userId, "historico", consulta] as const,

      resumo: (
        empresaId: string | null,
        userId: string | null,
        consulta: ConsultaEfetivaResumoComercialVendas,
      ) => ["vendas", empresaId, "consultas", userId, "resumo", consulta] as const,

      rankings: (
        empresaId: string | null,
        userId: string | null,
        consulta: ConsultaEfetivaVendas,
      ) => ["vendas", empresaId, "consultas", userId, "rankings", consulta] as const,

      clientes: (empresaId: string | null, userId: string | null) =>
        ["vendas", empresaId, "consultas", userId, "clientes"] as const,
    },
  },

  produtos: {
    // Raiz da família.
    all: ["produtos"] as const,

    // Chave antiga mantida temporariamente durante a migração.
    lista: ["produtos", "lista"] as const,

    // Prefixo dos dados de produtos de uma empresa.
    empresa: (empresaId: string | null) =>
      ["produtos", empresaId] as const,

    listaEmpresa: (empresaId: string | null) =>
      ["produtos", empresaId, "lista"] as const,

    estoque: {
      lista: (
        empresaId: string | null,
        consulta: FiltrosConsultaEstoque,
      ) =>
        [
          "produtos",
          empresaId,
          "estoque",
          "lista",
          {
            busca: consulta.busca,
            categoria: normalizarCategoriaEstoque(
              consulta.categoria,
            ),
            status: consulta.status,
            ordemCodigo: consulta.ordemCodigo,
            page: consulta.page,
            pageSize: consulta.pageSize,
          },
        ] as const,

      resumo: (empresaId: string | null) =>
        ["produtos", empresaId, "estoque", "resumo"] as const,

      categorias: (empresaId: string | null) =>
        ["produtos", empresaId, "estoque", "categorias"] as const,
    },

    // Giro é derivado de vendas, portanto pertence
    // à família de cache de vendas.
    giro: ["vendas", "giro-produtos"] as const,

    giroEmpresa: (empresaId: string | null) =>
      ["vendas", empresaId, "giro-produtos"] as const,
  },

  movimentacoes: {
    all: ["movimentacoes"] as const,

    empresa: (empresaId: string | null) =>
      ["movimentacoes", empresaId] as const,
  },

  compras: {
    all: ["compras"] as const,

    empresa: (empresaId: string | null) =>
      ["compras", empresaId] as const,
  },

  despesas: {
    all: ["despesas"] as const,

    empresa: (empresaId: string | null) =>
      ["despesas", empresaId] as const,
  },

  categoriasDespesa: {
    all: ["categorias_despesa"] as const,

    empresa: (empresaId: string | null) =>
      ["categorias_despesa", empresaId] as const,
  },

  empresas: {
    all: ["empresas"] as const,

    usuario: (userId: string) =>
      ["empresas", "usuario", userId] as const,
  },
};
