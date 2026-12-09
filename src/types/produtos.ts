import type { ProdutoFull } from "@/integrations/supabase/produtos-extra";

export type EstoqueStatus =
  | "todos"
  | "ok"
  | "baixo"
  | "zerado"
  | "inativo";

export type StatusFiltroEstoque = EstoqueStatus;

export type OrdemCodigo = "codigo-asc" | "codigo-desc";

export type FiltrosEstoque = {
  busca: string;
  categoria: string | null;
  status: EstoqueStatus;
  ordemCodigo: OrdemCodigo;
};

export type ConsultaProdutosEstoque = FiltrosEstoque & {
  empresaId: string;
  page: number;
  pageSize: number;
};

export type PaginaProdutosEstoque = {
  items: ProdutoFull[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export type ResumoEstoque = {
  totalProdutos: number;
  totalUnidades: number;
  valorTotalEstoque: number;
  skusZerados: number;
  skusBaixos: number;
};

export type GiroProdutoEstoque = {
  produtoId: string;
  quantidadeVendida: number;
};
