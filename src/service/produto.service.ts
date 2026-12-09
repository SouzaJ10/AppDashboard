import { supabase } from "@/integrations/supabase/client";

import type {
  ProdutoFull,
  ProdutoInsert,
  ProdutoUpdate,
} from "@/integrations/supabase/produtos-extra";
import type {
  ConsultaProdutosEstoque,
  PaginaProdutosEstoque,
  ResumoEstoque,
} from "@/types/produtos";

function exigirLinha<T>(data: T[] | null, rpc: string): T {
  const linha = data?.[0];
  if (!linha) {
    throw new Error(`Resposta vazia da RPC ${rpc}.`);
  }
  return linha;
}

function exigirNumero(value: number, campo: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Resposta inválida da RPC: ${campo}.`);
  }
  return value;
}

export async function listarProdutos(
  empresaId: string
) {
  const { data, error } = await supabase
    .from("produtos")
    .select("*")
    .eq("empresa_id", empresaId)
    .order("descricao");

  if (error) {
    throw error;
  }

  return (data ?? []) as ProdutoFull[];
}

export async function listarProdutosEstoque(
  consulta: ConsultaProdutosEstoque,
): Promise<PaginaProdutosEstoque> {
  const { empresaId, busca, categoria, status, ordemCodigo, page, pageSize } = consulta;
  const args = {
    p_empresa_id: empresaId,
    p_busca: busca,
    ...(categoria && categoria !== "__all" ? { p_categoria: categoria } : {}),
    p_status: status,
    p_ordem_codigo: ordemCodigo,
    p_page: page,
    p_page_size: pageSize,
  };

  const { data, error } = await supabase.rpc("listar_produtos_estoque", args);
  if (error) throw error;

  const linha = exigirLinha(data, "listar_produtos_estoque");
  if (!Array.isArray(linha.items)) {
    throw new Error("Resposta inválida da RPC listar_produtos_estoque: items.");
  }

  return {
    items: linha.items as ProdutoFull[],
    total: exigirNumero(linha.total, "total"),
    page: exigirNumero(linha.page, "page"),
    pageSize: exigirNumero(linha.page_size, "page_size"),
    totalPages: exigirNumero(linha.total_pages, "total_pages"),
  };
}

export async function obterResumoEstoque(
  empresaId: string,
): Promise<ResumoEstoque> {
  const { data, error } = await supabase.rpc("resumo_estoque", {
    p_empresa_id: empresaId,
  });
  if (error) throw error;

  const linha = exigirLinha(data, "resumo_estoque");
  return {
    totalProdutos: exigirNumero(linha.total_produtos, "total_produtos"),
    totalUnidades: exigirNumero(linha.total_unidades, "total_unidades"),
    valorTotalEstoque: exigirNumero(linha.valor_total_estoque, "valor_total_estoque"),
    skusZerados: exigirNumero(linha.skus_zerados, "skus_zerados"),
    skusBaixos: exigirNumero(linha.skus_baixos, "skus_baixos"),
  };
}

export async function listarCategoriasProdutos(
  empresaId: string,
): Promise<string[]> {
  const { data, error } = await supabase.rpc("listar_categorias_produtos", {
    p_empresa_id: empresaId,
  });
  if (error) throw error;
  if (!Array.isArray(data)) {
    throw new Error("Resposta inválida da RPC listar_categorias_produtos.");
  }

  return data.map((linha) => {
    if (typeof linha.categoria !== "string") {
      throw new Error("Resposta inválida da RPC listar_categorias_produtos: categoria.");
    }
    return linha.categoria;
  });
}

export async function excluirProduto(
  id: string,
  empresaId: string
) {
  const { error } = await supabase
    .from("produtos")
    .delete()
    .eq("id", id)
    .eq("empresa_id", empresaId);

  if (error) {
    throw error;
  }
}

export async function salvarProduto(
  payload: ProdutoInsert | ProdutoUpdate,
  empresaId: string,
  id?: string
) {
  if (id) {
    const { error } = await supabase
      .from("produtos")
      .update(payload)
      .eq("id", id)
      .eq("empresa_id", empresaId);

    if (error) {
      throw error;
    }

    return;
  }

  const { error } = await supabase
    .from("produtos")
    .insert({
      ...(payload as ProdutoInsert),
      empresa_id: empresaId,
    });

  if (error) {
    throw error;
  }
}
