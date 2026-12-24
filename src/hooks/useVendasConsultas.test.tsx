import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import type { User } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  empresas: vi.fn(), historico: vi.fn(), resumo: vi.fn(), rankings: vi.fn(), clientes: vi.fn(),
}));
vi.mock("@/service/empresa.service", () => ({ listarEmpresasDoUsuario: mocks.empresas }));
vi.mock("@/service/vendas-consultas.service", () => ({
  listarHistoricoVendas: mocks.historico,
  obterResumoComercialVendas: mocks.resumo,
  obterRankingsVendas: mocks.rankings,
  listarClientesVendas: mocks.clientes,
}));

import { AuthLifecycleController, AuthLifecycleProvider } from "@/contexts/AuthLifecycleContext";
import { EmpresaProvider, useEmpresa } from "@/contexts/EmpresaContext";
import { consultaEfetivaHistoricoVendas, queryKeys } from "@/constants/queryKeys";
import {
  useClientesVendas, useHistoricoVendas, useRankingsVendas, useResumoComercialVendas,
} from "./useVendasConsultas";

const empresaA = { empresaId: "empresa-a", nome: "Empresa A", role: "admin" as const };
const empresaB = { empresaId: "empresa-b", nome: "Empresa B", role: "user" as const };
const pagina = (marcador = "a") => ({ items: [{ id: marcador }], total: 1,
  page: 1, pageSize: 50, totalPages: 1 });
const vazia = { items: [], total: 0, page: 1, pageSize: 50, totalPages: 1 };
const totais = { vendas: 0, faturamento: 0, lucro: 0, quantidade: 0 };
const clientes = { items: [], total: 0 };
const rankings = { maisVendidos: [], maisLucrativos: [], menosRentaveis: [] };
const clients: QueryClient[] = [];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function harness(initial = "a") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  let identity: string | null = initial;
  let providerUser = initial;
  const getUser = vi.fn(async () => ({
    data: { user: identity ? { id: identity } as User : null }, error: null,
  }));
  const auth = new AuthLifecycleController(client, getUser);
  function wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>
      <AuthLifecycleProvider controller={auth}>
        <EmpresaProvider key={providerUser} userId={providerUser}>{children}</EmpresaProvider>
      </AuthLifecycleProvider>
    </QueryClientProvider>;
  }
  return { client, auth, wrapper, setIdentity: (next: string | null) => { identity = next; },
    setProviderUser: (next: string) => { providerUser = next; } };
}

function Consumidor({ receber }: { receber: (consulta: ReturnType<typeof useHistoricoVendas>) => void }) {
  receber(useHistoricoVendas());
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem("empresa_atual:a", "empresa-a");
  localStorage.setItem("empresa_atual:b", "empresa-a");
  mocks.empresas.mockResolvedValue([empresaA, empresaB]);
  mocks.historico.mockResolvedValue(vazia);
  mocks.resumo.mockResolvedValue({ atual: totais, temAnterior: false, anterior: null });
  mocks.rankings.mockResolvedValue(rankings);
  mocks.clientes.mockResolvedValue(clientes);
});
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

describe("hooks de consultas de Vendas", () => {
  it("não consulta com autenticação não confirmada", async () => {
    const h = harness();
    const { result } = renderHook(() => useHistoricoVendas(), { wrapper: h.wrapper });
    expect(result.current.status).toBe("identidade-pendente");
    expect(result.current.data).toBeUndefined();
    await expect(result.current.refetch()).rejects.toThrow("Contexto de Vendas");
    expect(mocks.empresas).not.toHaveBeenCalled();
    expect(mocks.historico).not.toHaveBeenCalled();
  });

  it("aguarda vínculos novos mesmo com cache de Vendas e vínculos preenchido", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const pending = deferred<typeof empresaA[]>();
    mocks.empresas.mockReturnValue(pending.promise);
    h.client.setQueryData(queryKeys.empresas.usuario("a"), [empresaA]);
    h.client.setQueryData(queryKeys.vendas.consultas.historico(
      "empresa-a", "a", consultaEfetivaHistoricoVendas({})),
    { ativacao: "anterior", valor: pagina("antiga") });
    const { result } = renderHook(() => useHistoricoVendas(), { wrapper: h.wrapper });
    expect(result.current.status).toBe("vinculos-carregando");
    expect(result.current.data).toBeUndefined();
    expect(mocks.historico).not.toHaveBeenCalled();
    pending.resolve([empresaA]);
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
    expect(result.current.data).toEqual(vazia);
  });

  it("distingue falha de vínculos, ausência de vínculo e ausência de seleção", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const erro = new Error("vínculos indisponíveis");
    mocks.empresas.mockRejectedValue(erro);
    const { result, rerender } = renderHook(() => ({ empresa: useEmpresa(), vendas: useHistoricoVendas() }),
      { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.empresa.prontidao.estado).toBe("vinculos-erro"));
    expect(result.current.empresa.prontidao.erro).toBe(erro);
    expect(result.current.vendas.data).toBeUndefined();
    expect(mocks.historico).not.toHaveBeenCalled();
    mocks.empresas.mockResolvedValue([]);
    await act(async () => { h.auth.handleEvent("INITIAL_SESSION", "a"); await h.auth.confirmIdentity(); });
    await waitFor(() => expect(result.current.empresa.prontidao.estado).toBe("sem-vinculos"));
    mocks.empresas.mockResolvedValue([empresaA, empresaB]);
    localStorage.removeItem("empresa_atual:a");
    rerender();
    await act(async () => { h.auth.handleEvent("INITIAL_SESSION", "a"); await h.auth.confirmIdentity(); });
    await waitFor(() => expect(result.current.empresa.prontidao.estado).toBe("sem-empresa"));
  });

  it("executa os quatro services com empresa e defaults efetivos", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const { result } = renderHook(() => ({
      historico: useHistoricoVendas(), resumo: useResumoComercialVendas(),
      rankings: useRankingsVendas(), clientes: useClientesVendas(),
    }), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.clientes.status).toBe("sucesso"));
    await waitFor(() => expect(result.current.historico.status).toBe("sucesso"));
    expect(result.current.historico.data).toEqual(vazia);
    expect(result.current.resumo.data).toEqual({ atual: totais, temAnterior: false, anterior: null });
    expect(result.current.rankings.data).toEqual(rankings);
    expect(result.current.clientes.data).toEqual(clientes);
    const comuns = { empresaId: "empresa-a", busca: "", clienteModo: "todos", clienteChave: null,
      dataInicial: null, dataFinal: null };
    expect(mocks.historico).toHaveBeenCalledWith({ ...comuns, page: 1, pageSize: 50 }, expect.any(AbortSignal));
    expect(mocks.resumo).toHaveBeenCalledWith({ ...comuns, comparar: false,
      anteriorDataInicial: null, anteriorDataFinal: null }, expect.any(AbortSignal));
    expect(mocks.rankings).toHaveBeenCalledWith(comuns, expect.any(AbortSignal));
    expect(mocks.clientes).toHaveBeenCalledWith("empresa-a", expect.any(AbortSignal));
  });

  it("preserva filtros literais e a página devolvida pelo service", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const paginaAjustada = { ...pagina("venda"), page: 2, pageSize: 25, totalPages: 2 };
    mocks.historico.mockResolvedValue(paginaAjustada);
    const filtros = { busca: " %_ Cliente ", clienteModo: "nome" as const, clienteChave: " Cliente ",
      dataInicial: "2026-01-01", dataFinal: null, page: 9, pageSize: 25 };
    const { result } = renderHook(() => useHistoricoVendas(filtros), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
    expect(result.current.data?.page).toBe(2);
    expect(mocks.historico).toHaveBeenCalledWith({ empresaId: "empresa-a", ...filtros }, expect.any(AbortSignal));
  });

  it("não executa sem empresa ativa nem aceita seleção não autorizada", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    localStorage.removeItem("empresa_atual:a");
    const { result } = renderHook(() => ({ empresa: useEmpresa(), vendas: useHistoricoVendas() }),
      { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.empresa.prontidao.estado).toBe("sem-empresa"));
    act(() => { result.current.empresa.selecionarEmpresa("empresa-sem-vinculo"); });
    expect(result.current.empresa.prontidao.estado).toBe("sem-empresa");
    expect(mocks.historico).not.toHaveBeenCalled();
  });

  it("bloqueia refetch manual antes de confirmação e após logout", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const { result } = renderHook(() => useHistoricoVendas(), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
    const antigoRefetch = result.current.refetch;
    h.setIdentity(null);
    act(() => { h.auth.handleEvent("SIGNED_OUT", null); });
    await expect(antigoRefetch()).rejects.toThrow("Contexto de Vendas");
    const chamadas = mocks.historico.mock.calls.length;
    await act(async () => { await h.auth.confirmIdentity(); });
    expect(mocks.historico).toHaveBeenCalledTimes(chamadas);
    expect(result.current.data).toBeUndefined();
  });

  it("não apresenta cache A ao alternar A → B → A e aguarda nova resposta", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    mocks.historico.mockResolvedValue(pagina("a-antiga"));
    const { result } = renderHook(() => ({ empresa: useEmpresa(), vendas: useHistoricoVendas() }),
      { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.vendas.data?.items[0]?.id).toBe("a-antiga"));
    mocks.historico.mockImplementation(async ({ empresaId }) => pagina(empresaId === "empresa-b" ? "b" : "a-antiga"));
    act(() => { result.current.empresa.selecionarEmpresa("empresa-b"); });
    await waitFor(() => expect(result.current.vendas.data?.items[0]?.id).toBe("b"));
    const pending = deferred<ReturnType<typeof pagina>>();
    mocks.historico.mockImplementation(({ empresaId }) => empresaId === "empresa-a"
      ? pending.promise : Promise.resolve(pagina("b")));
    act(() => { result.current.empresa.selecionarEmpresa("empresa-a"); });
    expect(result.current.vendas.data).toBeUndefined();
    await waitFor(() => expect(mocks.historico.mock.calls.at(-1)?.[0].empresaId).toBe("empresa-a"));
    pending.resolve(pagina("a-nova"));
    await waitFor(() => expect(result.current.vendas.data?.items[0]?.id).toBe("a-nova"));
  });

  it("isola usuário B na mesma empresa e resposta tardia de A", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const pendingA = deferred<ReturnType<typeof pagina>>();
    mocks.historico.mockReturnValue(pendingA.promise);
    const { result, rerender } = renderHook(() => useHistoricoVendas(), { wrapper: h.wrapper });
    await waitFor(() => expect(mocks.historico).toHaveBeenCalled());
    const signalA = mocks.historico.mock.lastCall?.[1] as AbortSignal;
    h.setIdentity("b");
    act(() => { h.auth.handleEvent("SIGNED_IN", "b"); });
    await act(async () => { await h.auth.confirmIdentity(); });
    h.setProviderUser("b");
    mocks.historico.mockResolvedValue(pagina("b"));
    rerender();
    await waitFor(() => expect(result.current.data?.items[0]?.id).toBe("b"));
    expect(signalA.aborted).toBe(true);
    pendingA.resolve(pagina("a-atrasada"));
    await act(async () => { await pendingA.promise; });
    expect(result.current.data?.items[0]?.id).toBe("b");
  });

  it("bloqueia dados de login anterior da mesma identidade até reconfirmar vínculos", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const { result } = renderHook(() => useHistoricoVendas(), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
    h.setIdentity(null);
    act(() => { h.auth.handleEvent("SIGNED_OUT", null); });
    await act(async () => { await h.auth.confirmIdentity(); });
    const pending = deferred<typeof empresaA[]>();
    mocks.empresas.mockReturnValue(pending.promise);
    h.setIdentity("a");
    act(() => { h.auth.handleEvent("SIGNED_IN", "a"); });
    await act(async () => { await h.auth.confirmIdentity(); });
    expect(result.current.data).toBeUndefined();
    pending.resolve([empresaA]);
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
  });

  it("não usa vínculos antigos após falha ou perda de autorização na reconfirmação", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    mocks.historico.mockResolvedValue(pagina("a"));
    const { result } = renderHook(() => ({ empresa: useEmpresa(), vendas: useHistoricoVendas() }),
      { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.vendas.status).toBe("sucesso"));
    const erro = new Error("consulta de vínculos falhou");
    mocks.empresas.mockRejectedValue(erro);
    await act(async () => { h.auth.handleEvent("INITIAL_SESSION", "a"); await h.auth.confirmIdentity(); });
    await waitFor(() => expect(result.current.empresa.prontidao.estado).toBe("vinculos-erro"));
    expect(result.current.vendas.data).toBeUndefined();
    expect(result.current.empresa.prontidao.erro).toBe(erro);
    const pendingB = deferred<ReturnType<typeof pagina>>();
    mocks.historico.mockImplementation(({ empresaId }) => empresaId === "empresa-b"
      ? pendingB.promise : Promise.resolve(pagina("a")));
    mocks.empresas.mockResolvedValue([empresaB]);
    await act(async () => { h.auth.handleEvent("INITIAL_SESSION", "a"); await h.auth.confirmIdentity(); });
    await waitFor(() => expect(result.current.empresa.prontidao.empresaId).toBe("empresa-b"));
    expect(result.current.vendas.data).toBeUndefined();
    expect(result.current.empresa.empresaId).toBe("empresa-b");
    pendingB.resolve(pagina("b"));
    await waitFor(() => expect(result.current.vendas.data?.items[0]?.id).toBe("b"));
  });

  it("bloqueia dados após 42501 e não permite invalidação ou refetch contornar a recusa", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const { result } = renderHook(() => useHistoricoVendas(), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
    const erro = { code: "42501", status: 403, message: "Acesso negado." };
    mocks.historico.mockRejectedValue(erro);
    await expect(result.current.refetch()).rejects.toBe(erro);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
    const chamadas = mocks.historico.mock.calls.length;
    await h.client.invalidateQueries({ queryKey: queryKeys.vendas.all });
    await expect(result.current.refetch()).rejects.toBe(erro);
    expect(mocks.historico).toHaveBeenCalledTimes(chamadas);
    mocks.historico.mockResolvedValue(vazia);
    await act(async () => { h.auth.handleEvent("INITIAL_SESSION", "a"); await h.auth.confirmIdentity(); });
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
    expect(result.current.data).toEqual(vazia);
  });

  it("preserva erro transitório e permite nova tentativa controlada", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    mocks.historico.mockRejectedValueOnce(new Error("rede"));
    const { result } = renderHook(() => useHistoricoVendas(), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(Error);
    mocks.historico.mockResolvedValue(vazia);
    expect(await result.current.refetch()).toEqual(vazia);
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
  });

  it("compartilha 42501 entre consumidores, remontagem e invalidação até nova confirmação", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const Wrapper = h.wrapper;
    let primeiro!: ReturnType<typeof useHistoricoVendas>;
    let segundo!: ReturnType<typeof useHistoricoVendas>;
    let remontado!: ReturnType<typeof useHistoricoVendas>;
    const tela = render(<Wrapper>
      <Consumidor key="primeiro" receber={(consulta) => { primeiro = consulta; }} />
      <Consumidor key="segundo" receber={(consulta) => { segundo = consulta; }} />
    </Wrapper>);
    await waitFor(() => expect(segundo.status).toBe("sucesso"));
    expect(mocks.historico).toHaveBeenCalledTimes(1);
    const erro = { code: "42501", status: 403, message: "Acesso negado." };
    mocks.historico.mockRejectedValue(erro);
    await expect(primeiro.refetch()).rejects.toBe(erro);
    await waitFor(() => expect(segundo.error).toBe(erro));
    expect(primeiro.data).toBeUndefined();
    expect(segundo.data).toBeUndefined();
    expect(segundo.isError).toBe(true);

    tela.rerender(<Wrapper><Consumidor key="novo" receber={(consulta) => { remontado = consulta; }} /></Wrapper>);
    await waitFor(() => expect(remontado.error).toBe(erro));
    const chamadas = mocks.historico.mock.calls.length;
    await h.client.invalidateQueries({ queryKey: queryKeys.vendas.all });
    await expect(remontado.refetch()).rejects.toBe(erro);
    expect(mocks.historico).toHaveBeenCalledTimes(chamadas);

    mocks.historico.mockResolvedValue(pagina("recuperada"));
    await act(async () => { h.auth.handleEvent("INITIAL_SESSION", "a"); await h.auth.confirmIdentity(); });
    await waitFor(() => expect(remontado.data?.items[0]?.id).toBe("recuperada"));
  });

  it("compartilha erro transitório sem converter dados anteriores em carregamento", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const Wrapper = h.wrapper;
    let primeiro!: ReturnType<typeof useHistoricoVendas>;
    let segundo!: ReturnType<typeof useHistoricoVendas>;
    render(<Wrapper>
      <Consumidor receber={(consulta) => { primeiro = consulta; }} />
      <Consumidor receber={(consulta) => { segundo = consulta; }} />
    </Wrapper>);
    await waitFor(() => expect(segundo.status).toBe("sucesso"));
    const erro = new Error("rede");
    mocks.historico.mockRejectedValue(erro);
    await expect(primeiro.refetch()).rejects.toBe(erro);
    await waitFor(() => expect(segundo.error).toBe(erro));
    expect(segundo.isError).toBe(true);
    expect(segundo.isLoading).toBe(false);
    expect(segundo.data).toEqual(vazia);
  });

  it("desmontar um consumidor não cancela a consulta necessária ao outro", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const pendente = deferred<ReturnType<typeof pagina>>();
    mocks.historico.mockReturnValue(pendente.promise);
    const Wrapper = h.wrapper;
    let segundo!: ReturnType<typeof useHistoricoVendas>;
    const tela = render(<Wrapper>
      <Consumidor key="iniciador" receber={() => undefined} />
      <Consumidor key="remanescente" receber={(consulta) => { segundo = consulta; }} />
    </Wrapper>);
    await waitFor(() => expect(mocks.historico).toHaveBeenCalledTimes(1));
    const sinal = mocks.historico.mock.lastCall?.[1] as AbortSignal;
    tela.rerender(<Wrapper><Consumidor key="remanescente" receber={(consulta) => { segundo = consulta; }} /></Wrapper>);
    expect(sinal.aborted).toBe(false);
    pendente.resolve(pagina("compartilhada"));
    await waitFor(() => expect(segundo.data?.items[0]?.id).toBe("compartilhada"));
    expect(mocks.historico).toHaveBeenCalledTimes(1);
  });

  it("último consumidor desmontado não entrega resposta tardia ao login posterior", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const pendente = deferred<ReturnType<typeof pagina>>();
    mocks.historico.mockReturnValueOnce(pendente.promise);
    const Wrapper = h.wrapper;
    const tela = render(<Wrapper><Consumidor key="antigo" receber={() => undefined} /></Wrapper>);
    await waitFor(() => expect(mocks.historico).toHaveBeenCalledTimes(1));
    const sinal = mocks.historico.mock.lastCall?.[1] as AbortSignal;
    tela.rerender(<Wrapper>{null}</Wrapper>);
    await waitFor(() => expect(sinal.aborted).toBe(true));
    act(() => { h.auth.handleEvent("SIGNED_OUT", null); });
    h.setIdentity(null);
    await act(async () => { await h.auth.confirmIdentity(); });
    pendente.resolve(pagina("resposta-antiga"));
    await act(async () => { await pendente.promise; });
    h.setIdentity("a");
    mocks.historico.mockResolvedValue(pagina("nova-sessao"));
    act(() => { h.auth.handleEvent("SIGNED_IN", "a"); });
    await act(async () => { await h.auth.confirmIdentity(); });
    let novo!: ReturnType<typeof useHistoricoVendas>;
    tela.rerender(<Wrapper><Consumidor key="novo" receber={(consulta) => { novo = consulta; }} /></Wrapper>);
    await waitFor(() => expect(novo.data?.items[0]?.id).toBe("nova-sessao"));
  });

  it("rejeita callback antigo após troca dos filtros ou desmontagem", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const { result, rerender, unmount } = renderHook(
      ({ busca }: { busca: string }) => useHistoricoVendas({ busca }),
      { wrapper: h.wrapper, initialProps: { busca: "primeira" } },
    );
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
    const refetchAntigo = result.current.refetch;
    rerender({ busca: "segunda" });
    await waitFor(() => expect(result.current.status).toBe("sucesso"));
    const chamadas = mocks.historico.mock.calls.length;
    await expect(refetchAntigo()).rejects.toThrow("Contexto de Vendas");
    expect(mocks.historico).toHaveBeenCalledTimes(chamadas);
    const refetchAtual = result.current.refetch;
    unmount();
    await expect(refetchAtual()).rejects.toThrow("Contexto de Vendas");
    expect(mocks.historico).toHaveBeenCalledTimes(chamadas);
  });

  it("não confirma a revisão nova com uma requisição antiga de vínculos", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const antiga = deferred<typeof empresaA[]>();
    const nova = deferred<typeof empresaA[]>();
    mocks.empresas.mockReturnValueOnce(antiga.promise).mockReturnValueOnce(nova.promise);
    const { result } = renderHook(() => ({ empresa: useEmpresa(), vendas: useHistoricoVendas() }),
      { wrapper: h.wrapper });
    await waitFor(() => expect(mocks.empresas).toHaveBeenCalledTimes(1));
    await act(async () => { h.auth.handleEvent("INITIAL_SESSION", "a"); await h.auth.confirmIdentity(); });
    await waitFor(() => expect(mocks.empresas).toHaveBeenCalledTimes(2));
    antiga.resolve([empresaA]);
    await act(async () => { await antiga.promise; });
    expect(result.current.empresa.prontidao.estado).toBe("vinculos-carregando");
    expect(result.current.vendas.data).toBeUndefined();
    nova.resolve([empresaA]);
    await waitFor(() => expect(result.current.vendas.status).toBe("sucesso"));
  });

  it("invalidação e refetch de vínculos bloqueiam callbacks antes do novo render", async () => {
    const h = harness();
    await h.auth.confirmIdentity();
    const { result } = renderHook(() => ({ empresa: useEmpresa(), vendas: useHistoricoVendas() }),
      { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.vendas.status).toBe("sucesso"));
    const refetchAntigo = result.current.vendas.refetch;
    const primeira = deferred<typeof empresaA[]>();
    const segunda = deferred<typeof empresaA[]>();
    mocks.empresas.mockReturnValueOnce(primeira.promise).mockReturnValueOnce(segunda.promise);
    const invalidacao = h.client.invalidateQueries({ queryKey: queryKeys.empresas.usuario("a") });
    await expect(refetchAntigo()).rejects.toThrow("Contexto de Vendas");
    await waitFor(() => expect(mocks.empresas).toHaveBeenCalledTimes(2));
    const manual = h.client.refetchQueries({ queryKey: queryKeys.empresas.usuario("a") });
    await waitFor(() => expect(mocks.empresas).toHaveBeenCalledTimes(3));
    primeira.resolve([empresaA]);
    await act(async () => { await primeira.promise; });
    expect(result.current.vendas.data).toBeUndefined();
    segunda.resolve([empresaA]);
    await act(async () => { await segunda.promise; await manual; await invalidacao; });
    await waitFor(() => expect(result.current.vendas.status).toBe("sucesso"));
  });
});
