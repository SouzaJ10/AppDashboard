import { act, render, screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import type { User } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuthLifecycleController, AuthLifecycleProvider, useAuthLifecycle,
} from "./AuthLifecycleContext";

const user = (id: string) => ({ id }) as User;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const response = (id: string | null) => ({ data: { user: id ? user(id) : null }, error: null });
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const salesKey = (id: string) => ["vendas", "empresa-a", "consultas", id, "historico", {}];
const membershipKey = (id: string) => ["empresas", "usuario", id];

function Status() {
  const state = useAuthLifecycle();
  return <div data-testid="estado">{`${state.phase}:${state.userId ?? "-"}:${state.generation}`}</div>;
}

afterEach(() => { vi.restoreAllMocks(); });

describe("fronteira do ciclo de autenticação", () => {
  it("resolve identidade inicial antes do listener e publica estado coerente ao provider", async () => {
    const qc = client();
    const getUser = vi.fn().mockResolvedValue(response("a"));
    const boundary = new AuthLifecycleController(qc, getUser);
    const view = render(<AuthLifecycleProvider controller={boundary}><Status /></AuthLifecycleProvider>);
    expect(screen.getByTestId("estado").textContent).toBe("resolving:-:0");
    await act(async () => { expect((await boundary.confirmIdentity())?.id).toBe("a"); });
    expect(screen.getByTestId("estado").textContent).toBe("confirmed:a:1");
    view.unmount(); qc.clear();
  });

  it("bloqueia uma falha de confirmação sem liberar identidade provisória", async () => {
    const qc = client();
    const boundary = new AuthLifecycleController(qc, vi.fn().mockResolvedValue({ data: { user: null }, error: new Error("falha") }));
    boundary.handleEvent("SIGNED_IN", "a");
    await expect(boundary.confirmIdentity()).rejects.toThrow("falha");
    expect(boundary.getSnapshot()).toMatchObject({ phase: "error", userId: null, hardBlocked: true });
    qc.clear();
  });

  it("bloqueia logout, cancela consulta pendente e não mantém cache de Vendas ou vínculo", async () => {
    const qc = client();
    const getUser = vi.fn().mockResolvedValueOnce(response("a")).mockResolvedValueOnce(response(null));
    const boundary = new AuthLifecycleController(qc, getUser);
    await boundary.confirmIdentity();
    qc.setQueryData(salesKey("a"), "anterior");
    qc.setQueryData(membershipKey("a"), "vínculo");
    const aborted = vi.fn();
    void qc.fetchQuery({ queryKey: ["vendas", "empresa-a", "consultas", "a", "clientes"], queryFn: ({ signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => { aborted(); reject(new Error("cancelada")); }, { once: true });
    }) }).catch(() => {});
    boundary.handleEvent("SIGNED_OUT", null);
    expect(boundary.getSnapshot().hardBlocked).toBe(true);
    expect(boundary.getSnapshot().userId).toBeNull();
    expect(await boundary.confirmIdentity()).toBeNull();
    expect(aborted).toHaveBeenCalledOnce();
    expect(qc.getQueryData(salesKey("a"))).toBeUndefined();
    expect(qc.getQueryData(membershipKey("a"))).toBeUndefined();
    qc.clear();
  });

  it("novo login da mesma identidade e troca de usuário avançam a geração", async () => {
    const qc = client();
    const getUser = vi.fn().mockResolvedValueOnce(response("a")).mockResolvedValueOnce(response(null))
      .mockResolvedValueOnce(response("a")).mockResolvedValueOnce(response("b"));
    const boundary = new AuthLifecycleController(qc, getUser);
    await boundary.confirmIdentity();
    const first = boundary.getSnapshot().generation;
    boundary.handleEvent("SIGNED_OUT", null);
    await boundary.confirmIdentity();
    boundary.handleEvent("SIGNED_IN", "a");
    await boundary.confirmIdentity();
    expect(boundary.getSnapshot()).toMatchObject({ phase: "confirmed", userId: "a" });
    expect(boundary.getSnapshot().generation).toBeGreaterThan(first);
    boundary.handleEvent("SIGNED_IN", "b");
    expect(boundary.getSnapshot().hardBlocked).toBe(true);
    await boundary.confirmIdentity();
    expect(boundary.getSnapshot()).toMatchObject({ phase: "confirmed", userId: "b" });
    qc.clear();
  });

  it("revalidações simultâneas e resposta tardia não liberam a geração anterior", async () => {
    const qc = client();
    const old = deferred<ReturnType<typeof response>>();
    const fresh = deferred<ReturnType<typeof response>>();
    const getUser = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const boundary = new AuthLifecycleController(qc, getUser);
    boundary.handleEvent("SIGNED_IN", "a");
    const first = boundary.confirmIdentity();
    expect(boundary.confirmIdentity()).toBe(first);
    boundary.handleEvent("SIGNED_IN", "b");
    const second = boundary.confirmIdentity();
    old.resolve(response("a"));
    await Promise.resolve();
    expect(boundary.getSnapshot().userId).toBeNull();
    fresh.resolve(response("b"));
    expect((await second)?.id).toBe("b");
    expect((await first)?.id).toBe("b");
    expect(boundary.getSnapshot()).toMatchObject({ phase: "confirmed", userId: "b" });
    qc.clear();
  });

  it("espera a limpeza anterior antes de liberar nova sessão e preserva as queries legadas", async () => {
    const qc = client();
    const gate = deferred<void>();
    const original = qc.cancelQueries.bind(qc);
    const getUser = vi.fn().mockResolvedValueOnce(response("a")).mockResolvedValueOnce(response("b"));
    const boundary = new AuthLifecycleController(qc, getUser);
    await boundary.confirmIdentity();
    qc.setQueryData(salesKey("a"), "antigo");
    qc.setQueryData(membershipKey("a"), "antigo");
    qc.setQueryData(["vendas", "empresa-a", "lista"], "legado");
    qc.setQueryData(["produtos", "empresa-a"], "outro módulo");
    vi.spyOn(qc, "cancelQueries").mockImplementationOnce(async (filters) => { await gate.promise; return original(filters); });
    boundary.handleEvent("SIGNED_IN", "b");
    const next = boundary.confirmIdentity();
    await Promise.resolve();
    expect(boundary.getSnapshot().hardBlocked).toBe(true);
    gate.resolve();
    await next;
    expect(qc.getQueryData(salesKey("a"))).toBeUndefined();
    expect(qc.getQueryData(membershipKey("a"))).toBeUndefined();
    expect(qc.getQueryData(["vendas", "empresa-a", "lista"])).toBe("legado");
    expect(qc.getQueryData(["produtos", "empresa-a"])).toBe("outro módulo");
    expect(boundary.getSnapshot()).toMatchObject({ userId: "b", hardBlocked: false });
    qc.clear();
  });

  it("SIGNED_IN repetido e TOKEN_REFRESHED não criam sessão artificial", async () => {
    const qc = client();
    const getUser = vi.fn().mockResolvedValue(response("a"));
    const boundary = new AuthLifecycleController(qc, getUser);
    await boundary.confirmIdentity();
    const generation = boundary.getSnapshot().generation;
    boundary.handleEvent("SIGNED_IN", "a");
    expect(boundary.getSnapshot()).toMatchObject({ generation, hardBlocked: false, phase: "provisional" });
    await boundary.confirmIdentity();
    const snapshot = boundary.getSnapshot();
    boundary.handleEvent("TOKEN_REFRESHED", "a");
    expect(boundary.getSnapshot()).toBe(snapshot);
    expect(boundary.getSnapshot().generation).toBe(generation);
    qc.clear();
  });

  it("INITIAL_SESSION tardio e USER_UPDATED preservam a sessão até getUser confirmar", async () => {
    const qc = client();
    const getUser = vi.fn().mockResolvedValue(response("a"));
    const boundary = new AuthLifecycleController(qc, getUser);
    await boundary.confirmIdentity();
    const generation = boundary.getSnapshot().generation;
    boundary.handleEvent("INITIAL_SESSION", "a");
    expect(boundary.getSnapshot()).toMatchObject({ phase: "provisional", hardBlocked: false, generation });
    await boundary.confirmIdentity();
    boundary.handleEvent("USER_UPDATED", "a");
    await boundary.confirmIdentity();
    boundary.handleEvent("PASSWORD_RECOVERY", "a");
    await boundary.confirmIdentity();
    expect(boundary.getSnapshot()).toMatchObject({ phase: "confirmed", userId: "a", generation });
    qc.clear();
  });

  it("troca rápida A → B → A aguarda limpezas concorrentes antes de liberar A", async () => {
    const qc = client();
    const gate = deferred<void>();
    const original = qc.cancelQueries.bind(qc);
    const getUser = vi.fn().mockResolvedValueOnce(response("a")).mockResolvedValueOnce(response("b"))
      .mockResolvedValueOnce(response("a"));
    const boundary = new AuthLifecycleController(qc, getUser);
    await boundary.confirmIdentity();
    qc.setQueryData(salesKey("a"), "sessão antiga");
    vi.spyOn(qc, "cancelQueries").mockImplementationOnce(async (filters) => { await gate.promise; return original(filters); });
    boundary.handleEvent("SIGNED_IN", "b");
    const b = boundary.confirmIdentity();
    boundary.handleEvent("SIGNED_IN", "a");
    const a = boundary.confirmIdentity();
    await Promise.resolve();
    expect(boundary.getSnapshot().hardBlocked).toBe(true);
    gate.resolve();
    await Promise.all([a, b]);
    expect(boundary.getSnapshot()).toMatchObject({ phase: "confirmed", userId: "a" });
    expect(qc.getQueryData(salesKey("a"))).toBeUndefined();
    qc.setQueryData(salesKey("a"), "nova sessão");
    await Promise.resolve();
    expect(qc.getQueryData(salesKey("a"))).toBe("nova sessão");
    qc.clear();
  });

  it("bloqueia INITIAL_SESSION contraditório e sessão inicial nula após A confirmado", async () => {
    const qc = client();
    const getUser = vi.fn().mockResolvedValueOnce(response("a")).mockResolvedValueOnce(response("b"))
      .mockResolvedValueOnce(response(null));
    const boundary = new AuthLifecycleController(qc, getUser);
    await boundary.confirmIdentity();
    const generation = boundary.getSnapshot().generation;
    boundary.handleEvent("INITIAL_SESSION", "b");
    expect(boundary.getSnapshot()).toMatchObject({ userId: null, provisionalUserId: "b", hardBlocked: true });
    expect(boundary.getSnapshot().generation).toBeGreaterThan(generation);
    await boundary.confirmIdentity();
    expect(boundary.getSnapshot().userId).toBe("b");
    boundary.handleEvent("INITIAL_SESSION", null);
    expect(boundary.getSnapshot()).toMatchObject({ userId: null, provisionalUserId: null, hardBlocked: true });
    expect(await boundary.confirmIdentity()).toBeNull();
    expect(boundary.getSnapshot().phase).toBe("signedOut");
    qc.clear();
  });

  it("rejeição antiga de A não invalida a confirmação posterior de B", async () => {
    const qc = client();
    const old = deferred<ReturnType<typeof response>>();
    const getUser = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(response("b"));
    const boundary = new AuthLifecycleController(qc, getUser);
    boundary.handleEvent("SIGNED_IN", "a");
    const first = boundary.confirmIdentity();
    boundary.handleEvent("SIGNED_IN", "b");
    const second = boundary.confirmIdentity();
    expect((await second)?.id).toBe("b");
    old.reject(new Error("falha obsoleta"));
    expect((await first)?.id).toBe("b");
    expect(boundary.getSnapshot()).toMatchObject({ phase: "confirmed", userId: "b", hardBlocked: false });
    qc.clear();
  });

  it("resposta sem usuário aguardando limpeza não publica signedOut sobre a sessão B", async () => {
    const qc = client();
    const gate = deferred<void>();
    const original = qc.cancelQueries.bind(qc);
    const getUser = vi.fn().mockResolvedValueOnce(response("a")).mockResolvedValueOnce(response(null))
      .mockResolvedValueOnce(response("b"));
    const boundary = new AuthLifecycleController(qc, getUser);
    await boundary.confirmIdentity();
    vi.spyOn(qc, "cancelQueries").mockImplementationOnce(async (filters) => { await gate.promise; return original(filters); });
    boundary.handleEvent("SIGNED_OUT", null);
    const previous = boundary.confirmIdentity();
    await Promise.resolve();
    boundary.handleEvent("SIGNED_IN", "b");
    const current = boundary.confirmIdentity();
    gate.resolve();
    expect((await current)?.id).toBe("b");
    expect((await previous)?.id).toBe("b");
    expect(boundary.getSnapshot()).toMatchObject({ phase: "confirmed", userId: "b" });
    qc.clear();
  });

  it("TOKEN_REFRESHED de B provisório não avança a geração nem libera o bloqueio", async () => {
    const qc = client();
    const pending = deferred<ReturnType<typeof response>>();
    const getUser = vi.fn().mockResolvedValueOnce(response("a")).mockReturnValueOnce(pending.promise);
    const boundary = new AuthLifecycleController(qc, getUser);
    await boundary.confirmIdentity();
    boundary.handleEvent("SIGNED_IN", "b");
    const generation = boundary.getSnapshot().generation;
    const confirmation = boundary.confirmIdentity();
    boundary.handleEvent("TOKEN_REFRESHED", "b");
    expect(boundary.getSnapshot()).toMatchObject({ generation, hardBlocked: true, userId: null });
    pending.resolve(response("b"));
    expect((await confirmation)?.id).toBe("b");
    expect(boundary.getSnapshot().generation).toBe(generation);
    qc.clear();
  });

  it("getUser contraditório após SIGNED_OUT não reabre A, mas um novo SIGNED_IN permite A", async () => {
    const qc = client();
    const getUser = vi.fn().mockResolvedValueOnce(response("a")).mockResolvedValueOnce(response("a"))
      .mockResolvedValueOnce(response("a"));
    const boundary = new AuthLifecycleController(qc, getUser);
    await boundary.confirmIdentity();
    boundary.handleEvent("SIGNED_OUT", null);
    await expect(boundary.confirmIdentity()).rejects.toThrow("após logout");
    expect(boundary.getSnapshot()).toMatchObject({ phase: "error", userId: null, hardBlocked: true });
    boundary.handleEvent("SIGNED_IN", "a");
    expect((await boundary.confirmIdentity())?.id).toBe("a");
    expect(boundary.getSnapshot()).toMatchObject({ phase: "confirmed", userId: "a" });
    qc.clear();
  });
});
