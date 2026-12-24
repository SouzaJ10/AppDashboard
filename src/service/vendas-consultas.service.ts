import { supabase } from "@/integrations/supabase/client";
import type {
  ClienteVendas,
  ConsultaHistoricoVendas,
  ConsultaResumoComercialVendas,
  ConsultaVendasBase,
  GrupoRankingVendas,
  ListaClientesVendas,
  PaginaHistoricoVendas,
  RankingsVendas,
  ResumoComercialVendas,
  TotaisComerciaisVendas,
  VendaHistorico,
} from "@/types/vendas";

function empresaObrigatoria(empresaId: string): string {
  if (typeof empresaId !== "string" || empresaId.trim() === "") {
    throw new Error("Empresa não informada para a consulta de Vendas.");
  }
  return empresaId;
}

function argumentosComuns(consulta: ConsultaVendasBase) {
  return {
    p_empresa_id: empresaObrigatoria(consulta.empresaId),
    ...(consulta.busca !== undefined && { p_busca: consulta.busca }),
    ...(consulta.clienteModo !== undefined && { p_cliente_modo: consulta.clienteModo }),
    ...(consulta.clienteChave !== undefined && { p_cliente_chave: consulta.clienteChave }),
    ...(consulta.dataInicial !== undefined && { p_data_inicial: consulta.dataInicial }),
    ...(consulta.dataFinal !== undefined && { p_data_final: consulta.dataFinal }),
  };
}

function linhaUnica(data: unknown, rpc: string): Record<string, unknown> {
  if (!Array.isArray(data)) {
    throw new Error(`Resposta inválida da RPC ${rpc}: array externo ausente.`);
  }
  if (data.length !== 1) {
    throw new Error(`Resposta inválida da RPC ${rpc}: esperada exatamente uma linha.`);
  }
  return objeto(data[0], `${rpc}: linha`);
}

function objeto(value: unknown, campo: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Resposta inválida da RPC: ${campo}.`);
  }
  return value as Record<string, unknown>;
}

function texto(value: unknown, campo: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Resposta inválida da RPC: ${campo}.`);
  }
  return value;
}

function textoNulo(value: unknown, campo: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new Error(`Resposta inválida da RPC: ${campo}.`);
  }
  return value;
}

function numero(value: unknown, campo: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Resposta inválida da RPC: ${campo}.`);
  }
  return value;
}

function inteiro(value: unknown, campo: string, minimo: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimo) {
    throw new Error(`Resposta inválida da RPC: ${campo}.`);
  }
  return value;
}

function lista<T>(value: unknown, campo: string, validar: (item: unknown, indice: number) => T): T[] {
  if (!Array.isArray(value)) {
    throw new Error(`Resposta inválida da RPC: ${campo}.`);
  }
  return value.map(validar);
}

function vendaHistorica(value: unknown, indice: number): VendaHistorico {
  const item = objeto(value, `items[${indice}]`);
  return {
    id: texto(item.id, `items[${indice}].id`),
    data: texto(item.data, `items[${indice}].data`),
    created_at: texto(item.created_at, `items[${indice}].created_at`),
    codigo: textoNulo(item.codigo, `items[${indice}].codigo`),
    descricao: textoNulo(item.descricao, `items[${indice}].descricao`),
    cliente: textoNulo(item.cliente, `items[${indice}].cliente`),
    quantidade: numero(item.quantidade, `items[${indice}].quantidade`),
    valor_unitario: numero(item.valor_unitario, `items[${indice}].valor_unitario`),
    preco_venda: numero(item.preco_venda, `items[${indice}].preco_venda`),
    custo: numero(item.custo, `items[${indice}].custo`),
    despesas: numero(item.despesas, `items[${indice}].despesas`),
    lucro: numero(item.lucro, `items[${indice}].lucro`),
    margem: numero(item.margem, `items[${indice}].margem`),
    observacoes: textoNulo(item.observacoes, `items[${indice}].observacoes`),
  };
}

function totais(linha: Record<string, unknown>, sufixo: "atual" | "anterior"): TotaisComerciaisVendas {
  const resultado = {
    vendas: inteiro(linha[`vendas_${sufixo}`], `vendas_${sufixo}`, 0),
    faturamento: numero(linha[`faturamento_${sufixo}`], `faturamento_${sufixo}`),
    lucro: numero(linha[`lucro_${sufixo}`], `lucro_${sufixo}`),
    quantidade: numero(linha[`quantidade_${sufixo}`], `quantidade_${sufixo}`),
  };
  if (resultado.vendas === 0 &&
      (resultado.faturamento !== 0 || resultado.lucro !== 0 || resultado.quantidade !== 0)) {
    throw new Error(`Resposta inválida da RPC resumo_comercial_vendas: totais ${sufixo} sem vendas.`);
  }
  return resultado;
}

function grupoRanking(value: unknown, indice: number): GrupoRankingVendas {
  const item = objeto(value, `ranking[${indice}]`);
  return {
    chave: texto(item.chave, `ranking[${indice}].chave`),
    produto_id: textoNulo(item.produto_id, `ranking[${indice}].produto_id`),
    codigo: textoNulo(item.codigo, `ranking[${indice}].codigo`),
    descricao: textoNulo(item.descricao, `ranking[${indice}].descricao`),
    rotulo: texto(item.rotulo, `ranking[${indice}].rotulo`),
    qtd: numero(item.qtd, `ranking[${indice}].qtd`),
    faturamento: numero(item.faturamento, `ranking[${indice}].faturamento`),
    lucro: numero(item.lucro, `ranking[${indice}].lucro`),
  };
}

function rankingLimitado(value: unknown, campo: string, limite: number): GrupoRankingVendas[] {
  const grupos = lista(value, campo, grupoRanking);
  if (grupos.length > limite) {
    throw new Error(`Resposta inválida da RPC: ${campo} excede ${limite} grupos.`);
  }
  return grupos;
}

/** A página devolvida pode ser menor que a solicitada quando a RPC a ajusta. */
export async function listarHistoricoVendas(consulta: ConsultaHistoricoVendas, signal?: AbortSignal): Promise<PaginaHistoricoVendas> {
  const args = {
    ...argumentosComuns(consulta),
    ...(consulta.page !== undefined && { p_page: consulta.page }),
    ...(consulta.pageSize !== undefined && { p_page_size: consulta.pageSize }),
  };
  const requisicao = supabase.rpc("listar_vendas_historico", args);
  const { data, error } = await (signal ? requisicao.abortSignal(signal) : requisicao);
  if (error) throw error;

  const linha = linhaUnica(data, "listar_vendas_historico");
  const items = lista(linha.items, "items", vendaHistorica);
  const total = inteiro(linha.total, "total", 0);
  const page = inteiro(linha.page, "page", 1);
  const pageSize = inteiro(linha.page_size, "page_size", 1);
  const totalPages = inteiro(linha.total_pages, "total_pages", 1);

  if (pageSize > 500 || totalPages !== Math.max(1, Math.ceil(total / pageSize)) || page > totalPages) {
    throw new Error("Resposta inválida da RPC listar_vendas_historico: metadados de paginação.");
  }
  const pageSizeSolicitado = consulta.pageSize ?? 50;
  const pageSolicitada = consulta.page ?? 1;
  if (pageSize !== pageSizeSolicitado || page !== Math.min(pageSolicitada, totalPages)) {
    throw new Error("Resposta inválida da RPC listar_vendas_historico: página diferente da solicitação.");
  }
  const quantidadeEsperada = total === 0 ? 0 : Math.min(pageSize, total - (page - 1) * pageSize);
  if (items.length !== quantidadeEsperada) {
    throw new Error("Resposta inválida da RPC listar_vendas_historico: quantidade de items.");
  }

  return { items, total, page, pageSize, totalPages };
}

export async function obterResumoComercialVendas(consulta: ConsultaResumoComercialVendas, signal?: AbortSignal): Promise<ResumoComercialVendas> {
  const args = {
    ...argumentosComuns(consulta),
    ...(consulta.comparar !== undefined && { p_comparar: consulta.comparar }),
    ...(consulta.anteriorDataInicial !== undefined && { p_anterior_data_inicial: consulta.anteriorDataInicial }),
    ...(consulta.anteriorDataFinal !== undefined && { p_anterior_data_final: consulta.anteriorDataFinal }),
  };
  const requisicao = supabase.rpc("resumo_comercial_vendas", args);
  const { data, error } = await (signal ? requisicao.abortSignal(signal) : requisicao);
  if (error) throw error;

  const linha = linhaUnica(data, "resumo_comercial_vendas");
  const atual = totais(linha, "atual");
  if (typeof linha.tem_anterior !== "boolean") {
    throw new Error("Resposta inválida da RPC resumo_comercial_vendas: tem_anterior.");
  }
  if (linha.tem_anterior !== (consulta.comparar ?? false)) {
    throw new Error("Resposta inválida da RPC resumo_comercial_vendas: tem_anterior diferente da solicitação.");
  }
  if (!linha.tem_anterior) {
    if ([linha.vendas_anterior, linha.faturamento_anterior, linha.lucro_anterior, linha.quantidade_anterior].some((valor) => valor !== null)) {
      throw new Error("Resposta inválida da RPC resumo_comercial_vendas: anterior indisponível.");
    }
    return { atual, temAnterior: false, anterior: null };
  }
  return { atual, temAnterior: true, anterior: totais(linha, "anterior") };
}

export async function obterRankingsVendas(consulta: ConsultaVendasBase, signal?: AbortSignal): Promise<RankingsVendas> {
  const requisicao = supabase.rpc("rankings_vendas", argumentosComuns(consulta));
  const { data, error } = await (signal ? requisicao.abortSignal(signal) : requisicao);
  if (error) throw error;

  const linha = linhaUnica(data, "rankings_vendas");
  return {
    maisVendidos: rankingLimitado(linha.mais_vendidos, "mais_vendidos", 8),
    maisLucrativos: rankingLimitado(linha.mais_lucrativos, "mais_lucrativos", 8),
    menosRentaveis: rankingLimitado(linha.menos_rentaveis, "menos_rentaveis", 5),
  };
}

export async function listarClientesVendas(empresaId: string, signal?: AbortSignal): Promise<ListaClientesVendas> {
  const requisicao = supabase.rpc("listar_clientes_vendas", {
    p_empresa_id: empresaObrigatoria(empresaId),
  });
  const { data, error } = await (signal ? requisicao.abortSignal(signal) : requisicao);
  if (error) throw error;

  const linha = linhaUnica(data, "listar_clientes_vendas");
  const items = lista(linha.items, "items", (value, indice): ClienteVendas => {
    const item = objeto(value, `items[${indice}]`);
    return {
      chave: texto(item.chave, `items[${indice}].chave`),
      rotulo: texto(item.rotulo, `items[${indice}].rotulo`),
    };
  });
  const total = inteiro(linha.total, "total", 0);
  if (items.length !== total) {
    throw new Error("Resposta inválida da RPC listar_clientes_vendas: total.");
  }
  return { items, total };
}
