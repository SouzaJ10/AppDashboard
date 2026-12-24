import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import {
  consultaEfetivaHistoricoVendas,
  consultaEfetivaResumoComercialVendas,
  consultaEfetivaVendas,
  queryKeys,
} from "@/constants/queryKeys";

const empresaA = "empresa-a";
const empresaB = "empresa-b";
const usuarioA = "usuario-a";
const usuarioB = "usuario-b";

function chaves(empresaId = empresaA, userId = usuarioA) {
  return {
    historico: queryKeys.vendas.consultas.historico(
      empresaId, userId, consultaEfetivaHistoricoVendas({}),
    ),
    resumo: queryKeys.vendas.consultas.resumo(
      empresaId, userId, consultaEfetivaResumoComercialVendas({}),
    ),
    rankings: queryKeys.vendas.consultas.rankings(
      empresaId, userId, consultaEfetivaVendas({}),
    ),
    clientes: queryKeys.vendas.consultas.clientes(empresaId, userId),
  };
}

describe("query keys das consultas de Vendas", () => {
  it("separa as quatro famílias e conserva as chaves legadas", () => {
    const { historico, resumo, rankings, clientes } = chaves();
    expect(historico.slice(0, 5)).toEqual(["vendas", empresaA, "consultas", usuarioA, "historico"]);
    expect(resumo.slice(0, 5)).toEqual(["vendas", empresaA, "consultas", usuarioA, "resumo"]);
    expect(rankings.slice(0, 5)).toEqual(["vendas", empresaA, "consultas", usuarioA, "rankings"]);
    expect(clientes).toEqual(["vendas", empresaA, "consultas", usuarioA, "clientes"]);
    expect(new Set([historico[4], resumo[4], rankings[4], clientes[4]]).size).toBe(4);

    expect(queryKeys.vendas.all).toEqual(["vendas"]);
    expect(queryKeys.vendas.empresa(empresaA)).toEqual(["vendas", empresaA]);
    expect(queryKeys.vendas.giroProdutosEstoque(empresaA, ["p2", "p1"]))
      .toEqual(["vendas", empresaA, "giro-produtos-estoque", ["p1", "p2"]]);
    expect(queryKeys.produtos.giroEmpresa(empresaA))
      .toEqual(["vendas", empresaA, "giro-produtos"]);
  });

  it("isola empresas e usuários da mesma empresa em todas as consultas", () => {
    const base = chaves();
    const outraEmpresa = chaves(empresaB, usuarioA);
    const outroUsuario = chaves(empresaA, usuarioB);
    for (const familia of ["historico", "resumo", "rankings", "clientes"] as const) {
      expect(base[familia]).not.toEqual(outraEmpresa[familia]);
      expect(base[familia]).not.toEqual(outroUsuario[familia]);
    }
  });

  it("materializa defaults SQL e iguala omissão aos defaults explícitos", () => {
    const base = {
      busca: "",
      clienteModo: "todos" as const,
      clienteChave: null,
      dataInicial: null,
      dataFinal: null,
    };
    const historico = consultaEfetivaHistoricoVendas({});
    const resumo = consultaEfetivaResumoComercialVendas({});
    const rankings = consultaEfetivaVendas({});
    expect(historico).toEqual({ ...base, page: 1, pageSize: 50 });
    expect(resumo).toEqual({
      ...base, comparar: false, anteriorDataInicial: null, anteriorDataFinal: null,
    });
    expect(rankings).toEqual(base);
    expect(consultaEfetivaHistoricoVendas({ ...base, page: 1, pageSize: 50 })).toEqual(historico);
    expect(consultaEfetivaResumoComercialVendas({
      ...base, comparar: false, anteriorDataInicial: null, anteriorDataFinal: null,
    })).toEqual(resumo);
    expect(consultaEfetivaVendas(base)).toEqual(rankings);
    expect(queryKeys.vendas.consultas.historico(empresaA, usuarioA, historico))
      .toEqual(queryKeys.vendas.consultas.historico(
        empresaA, usuarioA, consultaEfetivaHistoricoVendas({ ...base, page: 1, pageSize: 50 }),
      ));
    expect({ empresaId: empresaA, ...historico }).toEqual({
      empresaId: empresaA, ...base, page: 1, pageSize: 50,
    });
  });

  it("preserva literalmente filtros e distingue todos os parâmetros comuns", () => {
    const consulta = consultaEfetivaVendas({
      busca: "  %_ Árvore/2026  ",
      clienteModo: "nome",
      clienteChave: "  Cliente Especial  ",
      dataInicial: "2026-01-01",
      dataFinal: "2026-12-31",
    });
    expect(consulta).toEqual({
      busca: "  %_ Árvore/2026  ",
      clienteModo: "nome",
      clienteChave: "  Cliente Especial  ",
      dataInicial: "2026-01-01",
      dataFinal: "2026-12-31",
    });
    const key = queryKeys.vendas.consultas.rankings(empresaA, usuarioA, consulta);
    const variacoes = [
      { ...consulta, busca: "%_ Árvore/2026" },
      { ...consulta, clienteModo: "sem" as const },
      { ...consulta, clienteChave: "Cliente Especial" },
      { ...consulta, dataInicial: null },
      { ...consulta, dataFinal: null },
    ];
    for (const variacao of variacoes) {
      expect(queryKeys.vendas.consultas.rankings(empresaA, usuarioA, variacao))
        .not.toEqual(key);
    }
    expect(consultaEfetivaVendas({ busca: null }).busca).toBeNull();
    expect(consultaEfetivaVendas({ clienteChave: "" }).clienteChave).toBe("");
  });

  it("usa paginação somente no histórico e preserva parâmetros inválidos", () => {
    const base = consultaEfetivaHistoricoVendas({ page: 2, pageSize: 25 });
    const key = queryKeys.vendas.consultas.historico(empresaA, usuarioA, base);
    expect(key[5]).toEqual({ ...consultaEfetivaVendas({}), page: 2, pageSize: 25 });
    for (const variacao of [{ ...base, page: 3 }, { ...base, pageSize: 100 }]) {
      expect(queryKeys.vendas.consultas.historico(empresaA, usuarioA, variacao)).not.toEqual(key);
    }
    expect(consultaEfetivaHistoricoVendas({ page: 0, pageSize: 501 }))
      .toEqual({ ...consultaEfetivaVendas({}), page: 0, pageSize: 501 });
    expect(queryKeys.vendas.consultas.rankings(empresaA, usuarioA, consultaEfetivaVendas({}))[5])
      .not.toHaveProperty("page");
  });

  it("usa comparação somente no resumo sem corrigir combinações inválidas", () => {
    const base = consultaEfetivaResumoComercialVendas({
      comparar: true,
      anteriorDataInicial: "2025-01-01",
      anteriorDataFinal: "2025-12-31",
    });
    const key = queryKeys.vendas.consultas.resumo(empresaA, usuarioA, base);
    for (const variacao of [
      { ...base, comparar: false },
      { ...base, anteriorDataInicial: "2025-02-01" },
      { ...base, anteriorDataFinal: "2025-11-30" },
    ]) {
      expect(queryKeys.vendas.consultas.resumo(empresaA, usuarioA, variacao)).not.toEqual(key);
    }
    expect(consultaEfetivaResumoComercialVendas({
      comparar: false, anteriorDataInicial: "2025-01-01",
    })).toMatchObject({ comparar: false, anteriorDataInicial: "2025-01-01" });
    expect(queryKeys.vendas.consultas.historico(
      empresaA, usuarioA, consultaEfetivaHistoricoVendas({}),
    )[5]).not.toHaveProperty("comparar");
  });

  it("mantém clientes independente dos filtros comerciais", () => {
    const clientes = queryKeys.vendas.consultas.clientes(empresaA, usuarioA);
    const filtrosA = consultaEfetivaVendas({});
    const filtrosB = consultaEfetivaVendas({
      busca: "Busca", clienteModo: "nome", clienteChave: "cliente",
      dataInicial: "2026-01-01", dataFinal: "2026-12-31",
    });
    expect(filtrosA).not.toEqual(filtrosB);
    expect(queryKeys.vendas.consultas.clientes(empresaA, usuarioA)).toEqual(clientes);
    expect(clientes).toHaveLength(5);
  });

  it("invalida por empresa e família sem atingir outra empresa", async () => {
    const queryClient = new QueryClient();
    try {
      const empresaAKeys = Object.values(chaves(empresaA, usuarioA));
      const usuarioBKeys = Object.values(chaves(empresaA, usuarioB));
      const empresaBKeys = Object.values(chaves(empresaB, usuarioA));
      const legado = queryKeys.vendas.empresa(empresaA);
      const giro = queryKeys.vendas.giroProdutosEstoque(empresaA, ["produto-a"]);
      const foraDaFamilia = queryKeys.produtos.listaEmpresa(empresaA);
      const todas = [
        ...empresaAKeys, ...usuarioBKeys, ...empresaBKeys,
        legado, giro, foraDaFamilia,
      ];
      for (const key of todas) queryClient.setQueryData(key, { presente: true });

      await queryClient.invalidateQueries({
        queryKey: queryKeys.vendas.empresa(empresaA), refetchType: "none",
      });
      for (const key of [...empresaAKeys, ...usuarioBKeys, legado, giro]) {
        expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
      }
      for (const key of [...empresaBKeys, foraDaFamilia]) {
        expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
      }

      await queryClient.invalidateQueries({
        queryKey: queryKeys.vendas.all, refetchType: "none",
      });
      for (const key of empresaBKeys) {
        expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
      }
      expect(queryClient.getQueryState(foraDaFamilia)?.isInvalidated).toBe(false);
    } finally {
      queryClient.clear();
    }
  });
});
