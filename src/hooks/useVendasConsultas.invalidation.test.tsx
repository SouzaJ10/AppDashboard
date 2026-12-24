import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { User } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  empresas: vi.fn(), historico: vi.fn(), resumo: vi.fn(), rankings: vi.fn(),
  clientes: vi.fn(), legado: vi.fn(), channel: vi.fn(), removeChannel: vi.fn(),
}));
vi.mock("@/service/empresa.service", () => ({ listarEmpresasDoUsuario: mocks.empresas }));
vi.mock("@/service/vendas-consultas.service", () => ({
  listarHistoricoVendas: mocks.historico,
  obterResumoComercialVendas: mocks.resumo,
  obterRankingsVendas: mocks.rankings,
  listarClientesVendas: mocks.clientes,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { channel: mocks.channel, removeChannel: mocks.removeChannel },
}));

import { consultaEfetivaHistoricoVendas, consultaEfetivaVendas, queryKeys } from "@/constants/queryKeys";
import { AuthLifecycleController, AuthLifecycleProvider } from "@/contexts/AuthLifecycleContext";
import { EmpresaProvider, useEmpresa } from "@/contexts/EmpresaContext";
import { useRealtime } from "@/hooks/useRealtime";
import {
  useClientesVendas, useHistoricoVendas, useRankingsVendas, useResumoComercialVendas,
} from "@/hooks/useVendasConsultas";

const empresaA = { empresaId: "empresa-a", nome: "Empresa A", role: "admin" as const };
const empresaB = { empresaId: "empresa-b", nome: "Empresa B", role: "user" as const };
const pagina = (id: string) => ({ items: [{ id }], total: 1, page: 1, pageSize: 25, totalPages: 1 });
const resumo = { atual: { vendas: 1, faturamento: 10, lucro: 4, quantidade: 1 },
  temAnterior: false, anterior: null };
const rankings = { maisVendidos: [], maisLucrativos: [], menosRentaveis: [] };
const clientes = { items: [], total: 0 };
const clients: QueryClient[] = [];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

function harness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const auth = new AuthLifecycleController(client, async () => ({
    data: { user: { id: "usuario-a" } as User }, error: null,
  }));
  function wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>
      <AuthLifecycleProvider controller={auth}>
        <EmpresaProvider userId="usuario-a">{children}</EmpresaProvider>
      </AuthLifecycleProvider>
    </QueryClientProvider>;
  }
  return { client, auth, wrapper };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem("empresa_atual:usuario-a", "empresa-a");
  mocks.empresas.mockResolvedValue([empresaA, empresaB]);
  mocks.historico.mockResolvedValue(pagina("a"));
  mocks.resumo.mockResolvedValue(resumo);
  mocks.rankings.mockResolvedValue(rankings);
  mocks.clientes.mockResolvedValue(clientes);
  mocks.legado.mockResolvedValue(["legado"]);
  const channel = { on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() };
  mocks.channel.mockReturnValue(channel);
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

describe("invalidações das consultas de Vendas", () => {
  it("a raiz atualiza as quatro famílias ativas e o legado com filtros efetivos preservados", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const filtros = { busca: " %_ literal ", page: 3, pageSize: 25 };
    const { result } = renderHook(() => ({
      historico: useHistoricoVendas(filtros),
      resumo: useResumoComercialVendas({ busca: filtros.busca }),
      rankings: useRankingsVendas({ busca: filtros.busca }),
      clientes: useClientesVendas(),
      legado: useQuery({ queryKey: queryKeys.vendas.empresa("empresa-a"), queryFn: mocks.legado }),
    }), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.historico.status).toBe("sucesso"));
    await waitFor(() => expect(result.current.resumo.status).toBe("sucesso"));
    await waitFor(() => expect(result.current.rankings.status).toBe("sucesso"));
    await waitFor(() => expect(result.current.clientes.status).toBe("sucesso"));
    await waitFor(() => expect(result.current.legado.isSuccess).toBe(true));

    const chaveB = queryKeys.vendas.consultas.historico(
      "empresa-b", "usuario-a", consultaEfetivaHistoricoVendas(filtros));
    const foraDaFamilia = queryKeys.produtos.all;
    h.client.setQueryData(chaveB, { inativa: true });
    h.client.setQueryData(foraDaFamilia, { presente: true });
    await act(async () => {
      await h.client.invalidateQueries({ queryKey: queryKeys.vendas.all });
    });
    for (const mock of [mocks.historico, mocks.resumo, mocks.rankings, mocks.clientes, mocks.legado]) {
      await waitFor(() => expect(mock).toHaveBeenCalledTimes(2));
    }
    expect(mocks.historico.mock.calls.map(([consulta]) => consulta)).toEqual([
      { empresaId: "empresa-a", ...consultaEfetivaHistoricoVendas(filtros) },
      { empresaId: "empresa-a", ...consultaEfetivaHistoricoVendas(filtros) },
    ]);
    expect(mocks.resumo.mock.calls[1][0].busca).toBe(filtros.busca);
    expect(mocks.rankings.mock.calls[1][0]).toEqual({
      empresaId: "empresa-a", ...consultaEfetivaVendas({ busca: filtros.busca }),
    });
    expect(mocks.clientes.mock.calls[1][0]).toBe("empresa-a");
    expect(h.client.getQueryState(chaveB)?.isInvalidated).toBe(true);
    expect(h.client.getQueryState(foraDaFamilia)?.isInvalidated).toBe(false);
  });

  it("o prefixo empresarial atualiza A e preserva caches inativos da empresa B", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const { result } = renderHook(() => ({
      historico: useHistoricoVendas(), resumo: useResumoComercialVendas(),
      rankings: useRankingsVendas(), clientes: useClientesVendas(),
    }), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.clientes.status).toBe("sucesso"));
    await waitFor(() => expect(result.current.historico.status).toBe("sucesso"));
    const chaveB = queryKeys.vendas.consultas.clientes("empresa-b", "usuario-a");
    h.client.setQueryData(chaveB, { inativa: true });
    await act(async () => {
      await h.client.invalidateQueries({ queryKey: queryKeys.vendas.empresa("empresa-a") });
    });
    for (const mock of [mocks.historico, mocks.resumo, mocks.rankings, mocks.clientes]) {
      await waitFor(() => expect(mock).toHaveBeenCalledTimes(2));
    }
    expect(h.client.getQueryState(chaveB)?.isInvalidated).toBe(false);
    expect(h.client.getQueryData(chaveB)).toEqual({ inativa: true });
  });

  it("não consulta durante vínculo pendente e a invalidação não libera uma recusa compartilhada", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const vinculos = deferred<typeof empresaA[]>();
    mocks.empresas.mockReturnValue(vinculos.promise);
    const { result } = renderHook(() => ({
      primeiro: useHistoricoVendas(), segundo: useHistoricoVendas(),
    }), { wrapper: h.wrapper });
    await act(async () => { await h.client.invalidateQueries({ queryKey: queryKeys.vendas.all }); });
    expect(mocks.historico).not.toHaveBeenCalled();
    vinculos.resolve([empresaA]);
    await waitFor(() => expect(result.current.primeiro.status).toBe("sucesso"));
    const erro = { code: "42501", status: 403, message: "Acesso negado." };
    mocks.historico.mockRejectedValue(erro);
    await expect(result.current.primeiro.refetch()).rejects.toBe(erro);
    await waitFor(() => expect(result.current.segundo.error).toBe(erro));
    const chamadas = mocks.historico.mock.calls.length;
    await act(async () => { await h.client.invalidateQueries({ queryKey: queryKeys.vendas.all }); });
    await expect(result.current.segundo.refetch()).rejects.toBe(erro);
    expect(mocks.historico).toHaveBeenCalledTimes(chamadas);
    expect(result.current.primeiro.data).toBeUndefined();
    expect(result.current.segundo.data).toBeUndefined();
  });

  it("ignora resposta tardia quando a invalidação coincide com troca de empresa", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const antiga = deferred<ReturnType<typeof pagina>>();
    mocks.historico.mockImplementation(({ empresaId }) => empresaId === "empresa-a"
      ? antiga.promise : Promise.resolve(pagina("b")));
    const { result } = renderHook(() => ({ empresa: useEmpresa(), vendas: useHistoricoVendas() }),
      { wrapper: h.wrapper });
    await waitFor(() => expect(mocks.historico).toHaveBeenCalledTimes(1));
    let invalidacao!: Promise<void>;
    act(() => {
      invalidacao = h.client.invalidateQueries({ queryKey: queryKeys.vendas.all });
      result.current.empresa.selecionarEmpresa("empresa-b");
    });
    await waitFor(() => expect(result.current.vendas.data?.items[0]?.id).toBe("b"));
    antiga.resolve(pagina("a-atrasada"));
    await act(async () => { await antiga.promise; await invalidacao; });
    expect(result.current.vendas.data?.items[0]?.id).toBe("b");
    expect(mocks.historico.mock.calls.at(-1)?.[0].empresaId).toBe("empresa-b");
  });

  it("o evento Realtime de vendas usa a mesma raiz e atualiza a consulta ativa", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const { result, unmount } = renderHook(() => {
      useRealtime(["vendas"]);
      return useHistoricoVendas();
    }, { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
    const channel = mocks.channel.mock.results[0].value as { on: ReturnType<typeof vi.fn> };
    const registration = channel.on.mock.calls.find(([, filter]) => filter.table === "vendas");
    expect(registration?.[0]).toBe("postgres_changes");
    act(() => { registration?.[2](); });
    await waitFor(() => expect(mocks.historico).toHaveBeenCalledTimes(2));
    unmount();
    expect(mocks.removeChannel).toHaveBeenCalledWith(channel);
  });
});
