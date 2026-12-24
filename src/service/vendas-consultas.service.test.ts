import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: rpcMock } }));

import {
  listarClientesVendas,
  listarHistoricoVendas,
  obterRankingsVendas,
  obterResumoComercialVendas,
} from "@/service/vendas-consultas.service";

const empresaId = "empresa-a";
const filtros = {
  empresaId,
  busca: "  Café_%  ",
  clienteModo: "nome" as const,
  clienteChave: "joão",
  dataInicial: "2026-01-01",
  dataFinal: "2026-12-31",
};
const venda = {
  id: "venda-a",
  data: "2026-12-14",
  created_at: "2026-12-14T10:00:00.123456+00:00",
  codigo: "",
  descricao: null,
  cliente: "João",
  quantidade: 1.5,
  valor_unitario: 9.25,
  preco_venda: 13.875,
  custo: 0,
  despesas: 2,
  lucro: 11.875,
  margem: -0.25,
  observacoes: null,
};
const pagina = {
  items: [venda], total: 1, page: 1, page_size: 50, total_pages: 1,
};
const totaisAtuais = {
  vendas_atual: 1,
  faturamento_atual: 13.875,
  lucro_atual: -1.25,
  quantidade_atual: 1.5,
};
const totaisAtuaisVazios = {
  vendas_atual: 0,
  faturamento_atual: 0,
  lucro_atual: 0,
  quantidade_atual: 0,
};
const semComparacao = {
  ...totaisAtuais,
  tem_anterior: false,
  vendas_anterior: null,
  faturamento_anterior: null,
  lucro_anterior: null,
  quantidade_anterior: null,
};
const grupo = {
  chave: "produto:produto-a",
  produto_id: "produto-a",
  codigo: "",
  descricao: "Mesmo nome",
  rotulo: "Mesmo nome",
  qtd: 1.5,
  faturamento: 13.875,
  lucro: -1.25,
};

const chamadasComSinal = [
  {
    nome: "histórico",
    rpc: "listar_vendas_historico",
    chamar: (signal?: AbortSignal) => listarHistoricoVendas({ empresaId }, signal),
    data: [pagina],
    esperado: { items: [venda], total: 1, page: 1, pageSize: 50, totalPages: 1 },
  },
  {
    nome: "resumo",
    rpc: "resumo_comercial_vendas",
    chamar: (signal?: AbortSignal) => obterResumoComercialVendas({ empresaId }, signal),
    data: [semComparacao],
    esperado: {
      atual: { vendas: 1, faturamento: 13.875, lucro: -1.25, quantidade: 1.5 },
      temAnterior: false, anterior: null,
    },
  },
  {
    nome: "rankings",
    rpc: "rankings_vendas",
    chamar: (signal?: AbortSignal) => obterRankingsVendas({ empresaId }, signal),
    data: [{ mais_vendidos: [grupo], mais_lucrativos: [], menos_rentaveis: [] }],
    esperado: { maisVendidos: [grupo], maisLucrativos: [], menosRentaveis: [] },
  },
  {
    nome: "clientes",
    rpc: "listar_clientes_vendas",
    chamar: (signal?: AbortSignal) => listarClientesVendas(empresaId, signal),
    data: [{ items: [], total: 0 }],
    esperado: { items: [], total: 0 },
  },
];

function resposta(data: unknown, error: unknown = null) {
  rpcMock.mockResolvedValueOnce({ data, error });
}

beforeEach(() => vi.resetAllMocks());

describe("vendas-consultas.service", () => {
  it.each(chamadasComSinal)("mantém a chamada de $nome sem sinal", async ({ rpc, chamar, data, esperado }) => {
    resposta(data);
    await expect(chamar()).resolves.toEqual(esperado);
    expect(rpcMock).toHaveBeenCalledWith(rpc, expect.objectContaining({ p_empresa_id: empresaId }));
  });

  it.each(chamadasComSinal)("encaminha o sinal de $nome ao builder", async ({ rpc, chamar, data, esperado }) => {
    const controller = new AbortController();
    const abortSignal = vi.fn().mockResolvedValue({ data, error: null });
    rpcMock.mockReturnValueOnce({ abortSignal });

    await expect(chamar(controller.signal)).resolves.toEqual(esperado);
    expect(rpcMock).toHaveBeenCalledWith(rpc, expect.objectContaining({ p_empresa_id: empresaId }));
    expect(abortSignal).toHaveBeenCalledExactlyOnceWith(controller.signal);
  });

  it.each(chamadasComSinal)("propaga cancelamento de $nome sem fabricar dados", async ({ chamar }) => {
    const controller = new AbortController();
    const erro = { name: "AbortError", message: "Requisição cancelada" };
    const abortSignal = vi.fn((signal: AbortSignal) => new Promise((resolve) => {
      signal.addEventListener("abort", () => resolve({ data: null, error: erro }), { once: true });
    }));
    rpcMock.mockReturnValueOnce({ abortSignal });

    const pendente = chamar(controller.signal);
    controller.abort();
    await expect(pendente).rejects.toBe(erro);
    expect(abortSignal).toHaveBeenCalledExactlyOnceWith(controller.signal);
  });

  it.each(chamadasComSinal)("preserva erro original de $nome com sinal", async ({ chamar }) => {
    const controller = new AbortController();
    const erro = { code: "42501", message: "Acesso negado." };
    const abortSignal = vi.fn().mockResolvedValue({ data: null, error: erro });
    rpcMock.mockReturnValueOnce({ abortSignal });

    await expect(chamar(controller.signal)).rejects.toBe(erro);
    expect(abortSignal).toHaveBeenCalledExactlyOnceWith(controller.signal);
  });

  it("envia empresa e filtros literais às três RPCs filtradas", async () => {
    resposta([pagina]);
    resposta([semComparacao]);
    resposta([{ mais_vendidos: [], mais_lucrativos: [], menos_rentaveis: [] }]);

    await listarHistoricoVendas({ ...filtros, page: 2, pageSize: 50 });
    await obterResumoComercialVendas(filtros);
    await obterRankingsVendas(filtros);

    const comuns = {
      p_empresa_id: empresaId,
      p_busca: "  Café_%  ",
      p_cliente_modo: "nome",
      p_cliente_chave: "joão",
      p_data_inicial: "2026-01-01",
      p_data_final: "2026-12-31",
    };
    expect(rpcMock.mock.calls).toEqual([
      ["listar_vendas_historico", { ...comuns, p_page: 2, p_page_size: 50 }],
      ["resumo_comercial_vendas", comuns],
      ["rankings_vendas", comuns],
    ]);
  });

  it("usa os defaults SQL por omissão, mas preserva null explícito", async () => {
    resposta([{ items: [], total: 0, page: 1, page_size: 50, total_pages: 1 }]);
    resposta([semComparacao]);
    resposta([{ mais_vendidos: [], mais_lucrativos: [], menos_rentaveis: [] }]);

    await expect(listarHistoricoVendas({ empresaId })).resolves.toMatchObject({
      items: [], total: 0, page: 1, pageSize: 50, totalPages: 1,
    });
    await obterResumoComercialVendas({ empresaId, busca: null, dataInicial: null, comparar: false });
    await obterRankingsVendas({ empresaId });

    expect(rpcMock.mock.calls).toEqual([
      ["listar_vendas_historico", { p_empresa_id: empresaId }],
      ["resumo_comercial_vendas", { p_empresa_id: empresaId, p_busca: null, p_data_inicial: null, p_comparar: false }],
      ["rankings_vendas", { p_empresa_id: empresaId }],
    ]);
  });

  it("envia ao resumo os períodos anterior e atual sem resolver presets ou inverter datas", async () => {
    resposta([{ ...totaisAtuaisVazios, tem_anterior: true, vendas_anterior: 0, faturamento_anterior: 0, lucro_anterior: 0, quantidade_anterior: 0 }]);
    await expect(obterResumoComercialVendas({
      empresaId, dataInicial: "2026-12-31", dataFinal: "2026-01-01", comparar: true,
      anteriorDataInicial: "2025-01-01", anteriorDataFinal: "2025-12-31",
    })).resolves.toEqual({
      atual: { vendas: 0, faturamento: 0, lucro: 0, quantidade: 0 },
      temAnterior: true,
      anterior: { vendas: 0, faturamento: 0, lucro: 0, quantidade: 0 },
    });
    expect(rpcMock.mock.calls[0][1]).toMatchObject({
      p_empresa_id: empresaId, p_data_inicial: "2026-12-31", p_data_final: "2026-01-01",
      p_comparar: true, p_anterior_data_inicial: "2025-01-01", p_anterior_data_final: "2025-12-31",
    });
  });

  it("preserva itens históricos, valores fracionários, zero, negativos e a página ajustada", async () => {
    resposta([{ items: [venda], total: 51, page: 2, page_size: 50, total_pages: 2 }]);
    await expect(listarHistoricoVendas({ empresaId, page: 10, pageSize: 50 })).resolves.toEqual({
      items: [venda], total: 51, page: 2, pageSize: 50, totalPages: 2,
    });
    expect(rpcMock.mock.calls[0][1]).toMatchObject({ p_empresa_id: empresaId, p_page: 10, p_page_size: 50 });
  });

  it("rejeita page_size diferente da solicitação, inclusive do default SQL", async () => {
    resposta([pagina]);
    await expect(listarHistoricoVendas({ empresaId, pageSize: 25 })).rejects.toThrow("página diferente da solicitação");
    resposta([{ ...pagina, page_size: 25 }]);
    await expect(listarHistoricoVendas({ empresaId })).rejects.toThrow("página diferente da solicitação");
  });

  it("aceita somente a página solicitada ou a última página após ajuste da RPC", async () => {
    resposta([{ ...pagina, total: 51, page: 1, total_pages: 2 }]);
    await expect(listarHistoricoVendas({ empresaId, page: 10 })).rejects.toThrow("página diferente da solicitação");
    resposta([{ ...pagina, total: 51, page: 2, total_pages: 2 }]);
    await expect(listarHistoricoVendas({ empresaId, page: 10 })).resolves.toMatchObject({ page: 2, totalPages: 2 });
    resposta([{ ...pagina, total: 51, page: 2, total_pages: 2 }]);
    await expect(listarHistoricoVendas({ empresaId })).rejects.toThrow("página diferente da solicitação");
  });

  it("aceita histórico validamente vazio e uma página integral", async () => {
    resposta([{ items: [], total: 0, page: 1, page_size: 500, total_pages: 1 }]);
    resposta([{ items: [venda, { ...venda, id: "venda-b" }], total: 2, page: 1, page_size: 2, total_pages: 1 }]);
    await expect(listarHistoricoVendas({ empresaId, pageSize: 500 })).resolves.toMatchObject({ items: [], total: 0, page: 1, totalPages: 1 });
    await expect(listarHistoricoVendas({ empresaId, pageSize: 2 })).resolves.toMatchObject({ total: 2, items: [venda, { ...venda, id: "venda-b" }] });
  });

  it.each([
    { caso: "null", data: null },
    { caso: "zero linhas", data: [] },
    { caso: "múltiplas linhas", data: [{}, {}] },
    { caso: "linha nula", data: [null] },
  ])("rejeita cardinalidade externa inválida em todas as RPCs: $caso", async ({ data }) => {
    for (const chamar of [
      () => listarHistoricoVendas({ empresaId }),
      () => obterResumoComercialVendas({ empresaId }),
      () => obterRankingsVendas({ empresaId }),
      () => listarClientesVendas(empresaId),
    ]) {
      resposta(data);
      await expect(chamar()).rejects.toThrow("Resposta inválida");
    }
  });

  it.each([
    [{ ...pagina, items: null }, "items"],
    [{ ...pagina, items: [{}] }, "id"],
    [{ ...pagina, items: [{ ...venda, lucro: "11.875" }] }, "lucro"],
    [{ ...pagina, items: [{ ...venda, cliente: undefined }] }, "cliente"],
    [{ ...pagina, items: [{ ...venda, quantidade: Infinity }] }, "quantidade"],
    [{ ...pagina, total: Number.MAX_SAFE_INTEGER + 1 }, "total"],
    [{ ...pagina, total: -1 }, "total"],
    [{ ...pagina, page: 1.5 }, "page"],
    [{ ...pagina, page_size: 501 }, "paginação"],
    [{ ...pagina, total_pages: 2 }, "paginação"],
    [{ ...pagina, items: [] }, "quantidade"],
  ] as const)("rejeita histórico inválido em %j", async (linha, campo) => {
    resposta([linha]);
    await expect(listarHistoricoVendas({ empresaId })).rejects.toThrow(campo);
  });

  it("distingue comparação indisponível de comparação habilitada sem vendas", async () => {
    resposta([semComparacao]);
    resposta([{ ...semComparacao, tem_anterior: true, vendas_anterior: 0, faturamento_anterior: 0, lucro_anterior: 0, quantidade_anterior: 0 }]);
    await expect(obterResumoComercialVendas({ empresaId })).resolves.toEqual({
      atual: { vendas: 1, faturamento: 13.875, lucro: -1.25, quantidade: 1.5 },
      temAnterior: false, anterior: null,
    });
    await expect(obterResumoComercialVendas({ empresaId, comparar: true, anteriorDataInicial: "2025-01-01", anteriorDataFinal: "2025-12-31" })).resolves.toMatchObject({
      temAnterior: true, anterior: { vendas: 0, faturamento: 0, lucro: 0, quantidade: 0 },
    });
  });

  it("aceita resumo atual e anterior vazios sem fabricar comparação ausente", async () => {
    resposta([{ ...semComparacao, ...totaisAtuaisVazios }]);
    resposta([{ ...semComparacao, ...totaisAtuaisVazios, tem_anterior: true, vendas_anterior: 0, faturamento_anterior: 0, lucro_anterior: 0, quantidade_anterior: 0 }]);
    await expect(obterResumoComercialVendas({ empresaId })).resolves.toEqual({
      atual: { vendas: 0, faturamento: 0, lucro: 0, quantidade: 0 }, temAnterior: false, anterior: null,
    });
    await expect(obterResumoComercialVendas({ empresaId, comparar: true, anteriorDataInicial: "2025-01-01", anteriorDataFinal: "2025-12-31" })).resolves.toEqual({
      atual: { vendas: 0, faturamento: 0, lucro: 0, quantidade: 0 },
      temAnterior: true, anterior: { vendas: 0, faturamento: 0, lucro: 0, quantidade: 0 },
    });
  });

  it("rejeita tem_anterior divergente do parâmetro comparar ou de seu default", async () => {
    resposta([{ ...semComparacao, tem_anterior: true, vendas_anterior: 0, faturamento_anterior: 0, lucro_anterior: 0, quantidade_anterior: 0 }]);
    await expect(obterResumoComercialVendas({ empresaId })).rejects.toThrow("diferente da solicitação");
    resposta([semComparacao]);
    await expect(obterResumoComercialVendas({ empresaId, comparar: true, anteriorDataInicial: "2025-01-01", anteriorDataFinal: "2025-12-31" })).rejects.toThrow("diferente da solicitação");
  });

  it.each([
    ["atual", { ...semComparacao, ...totaisAtuaisVazios, faturamento_atual: 0.01 }, { empresaId }],
    ["anterior", { ...semComparacao, tem_anterior: true, vendas_anterior: 0, faturamento_anterior: 0, lucro_anterior: -1, quantidade_anterior: 0 }, { empresaId, comparar: true, anteriorDataInicial: "2025-01-01", anteriorDataFinal: "2025-12-31" }],
  ] as const)("rejeita %s com zero vendas e agregado diferente de zero", async (periodo, linha, consulta) => {
    resposta([linha]);
    await expect(obterResumoComercialVendas(consulta)).rejects.toThrow(`totais ${periodo} sem vendas`);
  });

  it.each([
    [{ ...semComparacao, tem_anterior: "false" }, "tem_anterior"],
    [{ ...semComparacao, vendas_atual: Number.MAX_SAFE_INTEGER + 1 }, "vendas_atual"],
    [{ ...semComparacao, faturamento_atual: NaN }, "faturamento_atual"],
    [{ ...semComparacao, lucro_anterior: 0 }, "anterior indisponível"],
    [{ ...semComparacao, tem_anterior: true }, "diferente da solicitação"],
  ] as const)("rejeita resumo inconsistente em %j", async (linha, campo) => {
    resposta([linha]);
    await expect(obterResumoComercialVendas({ empresaId })).rejects.toThrow(campo);
  });

  it("rejeita campos anteriores ausentes quando a comparação foi solicitada", async () => {
    resposta([{ ...semComparacao, tem_anterior: true }]);
    await expect(obterResumoComercialVendas({ empresaId, comparar: true })).rejects.toThrow("vendas_anterior");
  });

  it("preserva ordem, identidade por produto e venda histórica e lucro negativo nos rankings", async () => {
    const outro = { ...grupo, chave: "historico:venda:venda-b", produto_id: null, rotulo: "Mesmo nome", qtd: 0, lucro: 0 };
    resposta([{ mais_vendidos: [grupo, outro], mais_lucrativos: [outro, grupo], menos_rentaveis: [grupo] }]);
    await expect(obterRankingsVendas({ empresaId })).resolves.toEqual({
      maisVendidos: [grupo, outro], maisLucrativos: [outro, grupo], menosRentaveis: [grupo],
    });
  });

  it.each([
    [{ mais_vendidos: null, mais_lucrativos: [], menos_rentaveis: [] }, "mais_vendidos"],
    [{ mais_vendidos: [{ ...grupo, qtd: "1" }], mais_lucrativos: [], menos_rentaveis: [] }, "qtd"],
    [{ mais_vendidos: Array(9).fill(grupo), mais_lucrativos: [], menos_rentaveis: [] }, "excede 8"],
  ] as const)("rejeita rankings malformados em %j", async (linha, campo) => {
    resposta([linha]);
    await expect(obterRankingsVendas({ empresaId })).rejects.toThrow(campo);
  });

  it("lista clientes por empresa, preservando a ordem e o resultado vazio", async () => {
    const items = [{ chave: "ana", rotulo: "Ana" }, { chave: "joão", rotulo: "João" }];
    resposta([{ items, total: 2 }]);
    resposta([{ items: [], total: 0 }]);
    await expect(listarClientesVendas(empresaId)).resolves.toEqual({ items, total: 2 });
    await expect(listarClientesVendas("empresa-b")).resolves.toEqual({ items: [], total: 0 });
    expect(rpcMock.mock.calls).toEqual([
      ["listar_clientes_vendas", { p_empresa_id: "empresa-a" }],
      ["listar_clientes_vendas", { p_empresa_id: "empresa-b" }],
    ]);
  });

  it("isola o empresaId nas quatro RPCs ao alternar entre duas empresas", async () => {
    for (const empresa of ["empresa-a", "empresa-b"]) {
      resposta([{ items: [], total: 0, page: 1, page_size: 50, total_pages: 1 }]);
      resposta([{ ...semComparacao, ...totaisAtuaisVazios }]);
      resposta([{ mais_vendidos: [], mais_lucrativos: [], menos_rentaveis: [] }]);
      resposta([{ items: [], total: 0 }]);
      await listarHistoricoVendas({ empresaId: empresa });
      await obterResumoComercialVendas({ empresaId: empresa });
      await obterRankingsVendas({ empresaId: empresa });
      await listarClientesVendas(empresa);
    }
    expect(rpcMock.mock.calls.map(([nome, args]) => [nome, args.p_empresa_id])).toEqual([
      ["listar_vendas_historico", "empresa-a"],
      ["resumo_comercial_vendas", "empresa-a"],
      ["rankings_vendas", "empresa-a"],
      ["listar_clientes_vendas", "empresa-a"],
      ["listar_vendas_historico", "empresa-b"],
      ["resumo_comercial_vendas", "empresa-b"],
      ["rankings_vendas", "empresa-b"],
      ["listar_clientes_vendas", "empresa-b"],
    ]);
  });

  it.each([
    [{ items: null, total: 0 }, "items"],
    [{ items: [{}], total: 1 }, "chave"],
    [{ items: [{ chave: "a", rotulo: "A" }], total: 0 }, "total"],
    [{ items: [], total: Number.MAX_SAFE_INTEGER + 1 }, "total"],
  ] as const)("rejeita clientes inválidos em %j", async (linha, campo) => {
    resposta([linha]);
    await expect(listarClientesVendas(empresaId)).rejects.toThrow(campo);
  });

  it("propaga sem substituição erros 42501, 22023 e de transporte", async () => {
    const chamadas = [
      () => listarHistoricoVendas({ empresaId }),
      () => obterResumoComercialVendas({ empresaId }),
      () => obterRankingsVendas({ empresaId }),
      () => listarClientesVendas(empresaId),
    ];
    for (const [indice, chamar] of chamadas.entries()) {
      const erro = { code: indice === 0 ? "42501" : indice === 1 ? "22023" : "PGRST000", message: "Falha" };
      resposta(null, erro);
      await expect(chamar()).rejects.toBe(erro);
    }
  });

  it("não consulta qualquer RPC sem empresa explícita válida", async () => {
    await expect(listarHistoricoVendas({ empresaId: "" })).rejects.toThrow("Empresa não informada");
    await expect(obterResumoComercialVendas({ empresaId: " " })).rejects.toThrow("Empresa não informada");
    await expect(obterRankingsVendas({ empresaId: "" })).rejects.toThrow("Empresa não informada");
    await expect(listarClientesVendas("")).rejects.toThrow("Empresa não informada");
    expect(rpcMock).not.toHaveBeenCalled();
  });
});
