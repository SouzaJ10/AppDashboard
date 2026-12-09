import { useQuery } from "@tanstack/react-query";

import {
  normalizarCategoriaEstoque,
  normalizarIdsGiroEstoque,
  queryKeys,
} from "@/constants/queryKeys";
import { useEmpresa } from "@/contexts/EmpresaContext";
import {
  listarCategoriasProdutos,
  listarProdutosEstoque,
  obterResumoEstoque,
} from "@/service/produto.service";
import { listarGiroProdutosEstoque } from "@/service/vendas.service";
import type { ConsultaProdutosEstoque } from "@/types/produtos";

type FiltrosConsultaEstoque = Omit<
  ConsultaProdutosEstoque,
  "empresaId"
>;

export function useProdutosEstoque(
  consulta: FiltrosConsultaEstoque,
) {
  const { empresaId } = useEmpresa();
  const consultaEfetiva = {
    ...consulta,
    categoria: normalizarCategoriaEstoque(consulta.categoria),
  };

  return useQuery({
    queryKey: queryKeys.produtos.estoque.lista(
      empresaId,
      consultaEfetiva,
    ),
    queryFn: () => {
      if (!empresaId) {
        throw new Error(
          "Não é possível listar produtos de Estoque sem uma empresa ativa.",
        );
      }

      return listarProdutosEstoque({
        ...consultaEfetiva,
        empresaId,
      });
    },
    enabled: Boolean(empresaId),
  });
}

export function useResumoEstoque() {
  const { empresaId } = useEmpresa();

  return useQuery({
    queryKey: queryKeys.produtos.estoque.resumo(empresaId),
    queryFn: () => {
      if (!empresaId) {
        throw new Error(
          "Não é possível consultar o resumo do Estoque sem uma empresa ativa.",
        );
      }

      return obterResumoEstoque(empresaId);
    },
    enabled: Boolean(empresaId),
  });
}

export function useCategoriasProdutos() {
  const { empresaId } = useEmpresa();

  return useQuery({
    queryKey: queryKeys.produtos.estoque.categorias(empresaId),
    queryFn: () => {
      if (!empresaId) {
        throw new Error(
          "Não é possível listar categorias sem uma empresa ativa.",
        );
      }

      return listarCategoriasProdutos(empresaId);
    },
    enabled: Boolean(empresaId),
  });
}

export function useGiroProdutosEstoque(
  produtoIds: readonly string[],
) {
  const { empresaId } = useEmpresa();
  const produtoIdsOrdenados = normalizarIdsGiroEstoque(produtoIds);

  return useQuery({
    queryKey: queryKeys.vendas.giroProdutosEstoque(
      empresaId,
      produtoIds,
    ),
    queryFn: () => {
      if (!empresaId) {
        throw new Error(
          "Não é possível consultar o giro do Estoque sem uma empresa ativa.",
        );
      }

      if (produtoIdsOrdenados.length === 0) {
        throw new Error(
          "Não é possível consultar o giro do Estoque sem produtos.",
        );
      }

      return listarGiroProdutosEstoque(
        empresaId,
        produtoIdsOrdenados,
      );
    },
    enabled: Boolean(empresaId) && produtoIdsOrdenados.length > 0,
  });
}
