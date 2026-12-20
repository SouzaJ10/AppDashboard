/** Filtros já resolvidos pela interface. O service não normaliza busca ou cliente. */
export type ConsultaVendasBase = {
  empresaId: string;
  busca?: string | null;
  clienteModo?: "todos" | "sem" | "nome";
  clienteChave?: string | null;
  dataInicial?: string | null;
  dataFinal?: string | null;
};

export type ConsultaHistoricoVendas = ConsultaVendasBase & {
  page?: number;
  pageSize?: number;
};

export type ConsultaResumoComercialVendas = ConsultaVendasBase & {
  comparar?: boolean;
  anteriorDataInicial?: string | null;
  anteriorDataFinal?: string | null;
};

/** Snapshot histórico recebido da RPC, sem recomputar valores financeiros. */
export type VendaHistorico = {
  id: string;
  data: string;
  created_at: string;
  codigo: string | null;
  descricao: string | null;
  cliente: string | null;
  quantidade: number;
  valor_unitario: number;
  preco_venda: number;
  custo: number;
  despesas: number;
  lucro: number;
  margem: number;
  observacoes: string | null;
};

export type PaginaHistoricoVendas = {
  items: VendaHistorico[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export type TotaisComerciaisVendas = {
  vendas: number;
  faturamento: number;
  lucro: number;
  quantidade: number;
};

export type ResumoComercialVendas =
  | { atual: TotaisComerciaisVendas; temAnterior: false; anterior: null }
  | { atual: TotaisComerciaisVendas; temAnterior: true; anterior: TotaisComerciaisVendas };

export type GrupoRankingVendas = {
  chave: string;
  produto_id: string | null;
  codigo: string | null;
  descricao: string | null;
  rotulo: string;
  qtd: number;
  faturamento: number;
  lucro: number;
};

export type RankingsVendas = {
  maisVendidos: GrupoRankingVendas[];
  maisLucrativos: GrupoRankingVendas[];
  menosRentaveis: GrupoRankingVendas[];
};

export type ClienteVendas = { chave: string; rotulo: string };

export type ListaClientesVendas = {
  items: ClienteVendas[];
  total: number;
};
