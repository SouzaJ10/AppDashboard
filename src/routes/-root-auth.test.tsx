import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  getUser: vi.fn(),
  onAuthStateChange: vi.fn(),
  unsubscribe: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth } }));

import { RootAuthBoundary } from "./__root";
import { authLifecycleFor } from "@/contexts/AuthLifecycleContext";
import { Route as AuthenticatedRoute } from "./_authenticated/route";

const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
let listener: ((event: AuthChangeEvent, session: Session | null) => void) | undefined;
const session = (id: string) => ({ user: { id } }) as Session;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

afterEach(() => { listener = undefined; vi.restoreAllMocks(); auth.getUser.mockReset();
  auth.onAuthStateChange.mockReset(); auth.unsubscribe.mockReset(); });

describe("listener da raiz", () => {
  it("beforeLoad confirma a identidade antes de qualquer provider montado", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: "a" } }, error: null });
    const client = qc();
    const beforeLoad = AuthenticatedRoute.options.beforeLoad;
    expect(beforeLoad).toBeDefined();
    const result = await beforeLoad!({ context: { queryClient: client } } as never);
    expect(result).toMatchObject({ user: { id: "a" } });
    expect(authLifecycleFor(client).getSnapshot()).toMatchObject({ phase: "confirmed", userId: "a" });
    client.clear();
  });

  it("mantém rotas públicas e recuperação visíveis e registra um único listener com cleanup", async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    auth.onAuthStateChange.mockImplementation((callback) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
    });
    const client = qc();
    const invalidate = vi.fn();
    const view = render(<RootAuthBoundary queryClient={client} invalidateRoute={invalidate}>
      <div>Login e recuperação disponíveis</div>
    </RootAuthBoundary>);
    expect(auth.onAuthStateChange).toHaveBeenCalledOnce();
    expect(screen.getByText("Login e recuperação disponíveis")).toBeTruthy();
    view.rerender(<RootAuthBoundary queryClient={client} invalidateRoute={invalidate}>
      <div>Login e recuperação disponíveis</div>
    </RootAuthBoundary>);
    expect(auth.onAuthStateChange).toHaveBeenCalledOnce();
    act(() => { listener?.("SIGNED_OUT", null); });
    expect(screen.getByText("Login e recuperação disponíveis")).toBeTruthy();
    expect(auth.getUser).not.toHaveBeenCalled();
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    view.unmount();
    expect(auth.unsubscribe).toHaveBeenCalledOnce();
    client.clear();
  });

  it("revalida fora do callback sem remontar filho legado em SIGNED_IN repetido ou TOKEN_REFRESHED", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: "a" } }, error: null });
    auth.onAuthStateChange.mockImplementation((callback) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
    });
    const client = qc();
    const controller = authLifecycleFor(client);
    await controller.confirmIdentity();
    const generation = controller.getSnapshot().generation;
    const invalidate = vi.fn();
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const mounted = vi.fn();
    function Legacy() { mounted(); return <div>Formulário existente</div>; }
    const view = render(<RootAuthBoundary queryClient={client} invalidateRoute={invalidate}><Legacy /></RootAuthBoundary>);
    act(() => { listener?.("SIGNED_IN", session("a")); });
    expect(auth.getUser).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: "provisional", hardBlocked: false, generation });
    await waitFor(() => expect(controller.getSnapshot().phase).toBe("confirmed"));
    expect(invalidate).toHaveBeenCalledOnce();
    expect(invalidateQueries).toHaveBeenCalledOnce();
    const beforeRefresh = auth.getUser.mock.calls.length;
    act(() => { listener?.("TOKEN_REFRESHED", session("a")); });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(auth.getUser).toHaveBeenCalledTimes(beforeRefresh);
    expect(controller.getSnapshot().generation).toBe(generation);
    expect(invalidate).toHaveBeenCalledOnce();
    expect(invalidateQueries).toHaveBeenCalledOnce();
    expect(screen.getByText("Formulário existente")).toBeTruthy();
    expect(mounted).toHaveBeenCalledOnce();
    view.unmount(); client.clear();
  });

  it("beforeLoad concorrente não descarta a invalidação do SIGNED_IN", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: "a" } }, error: null });
    auth.onAuthStateChange.mockImplementation((callback) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
    });
    const client = qc();
    const invalidate = vi.fn();
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const view = render(<RootAuthBoundary queryClient={client} invalidateRoute={invalidate}>
      <div>Rota pública</div>
    </RootAuthBoundary>);
    act(() => { listener?.("SIGNED_IN", session("a")); });
    const beforeLoad = AuthenticatedRoute.options.beforeLoad!;
    expect(await beforeLoad({ context: { queryClient: client } } as never)).toMatchObject({ user: { id: "a" } });
    await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
    expect(invalidateQueries).toHaveBeenCalledOnce();
    view.unmount(); client.clear();
  });

  it("resposta obsoleta rejeitada não invalida a sessão B nem redireciona beforeLoad", async () => {
    const old = deferred<{ data: { user: null }; error: null }>();
    auth.getUser.mockReturnValueOnce(old.promise)
      .mockResolvedValue({ data: { user: { id: "b" } }, error: null });
    auth.onAuthStateChange.mockImplementation((callback) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
    });
    const client = qc();
    const invalidate = vi.fn();
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const view = render(<RootAuthBoundary queryClient={client} invalidateRoute={invalidate}>
      <div>Rota pública</div>
    </RootAuthBoundary>);
    act(() => { listener?.("SIGNED_IN", session("a")); });
    await waitFor(() => expect(auth.getUser).toHaveBeenCalledTimes(1));
    const beforeLoad = AuthenticatedRoute.options.beforeLoad!;
    const oldRoute = beforeLoad({ context: { queryClient: client } } as never);
    act(() => { listener?.("SIGNED_IN", session("b")); });
    await waitFor(() => expect(authLifecycleFor(client).getSnapshot().userId).toBe("b"));
    old.reject(new Error("erro obsoleto"));
    expect(await oldRoute).toMatchObject({ user: { id: "b" } });
    await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
    expect(invalidateQueries).toHaveBeenCalledOnce();
    view.unmount(); client.clear();
  });

  it.each(["INITIAL_SESSION", "TOKEN_REFRESHED", "PASSWORD_RECOVERY"] as const)(
    "%s contraditório reconcilia a rota sem invalidar todas as queries",
    async (event) => {
      let active = "a";
      auth.getUser.mockImplementation(async () => ({ data: { user: { id: active } }, error: null }));
      auth.onAuthStateChange.mockImplementation((callback) => {
        listener = callback;
        return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
      });
      const client = qc();
      const controller = authLifecycleFor(client);
      await controller.confirmIdentity();
      const invalidate = vi.fn();
      const invalidateQueries = vi.spyOn(client, "invalidateQueries");
      const view = render(<RootAuthBoundary queryClient={client} invalidateRoute={invalidate}>
        <div>Rota pública e recuperação</div>
      </RootAuthBoundary>);
      active = "b";
      act(() => { listener?.(event, session("b")); });
      expect(controller.getSnapshot()).toMatchObject({ hardBlocked: true, userId: null });
      await waitFor(() => expect(controller.getSnapshot().userId).toBe("b"));
      await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
      expect(invalidateQueries).not.toHaveBeenCalled();
      expect(screen.getByText("Rota pública e recuperação")).toBeTruthy();
      view.unmount(); client.clear();
    },
  );

  it("INITIAL_SESSION nulo após A confirmado reconcilia a rota para saída", async () => {
    auth.getUser.mockResolvedValueOnce({ data: { user: { id: "a" } }, error: null })
      .mockResolvedValue({ data: { user: null }, error: null });
    auth.onAuthStateChange.mockImplementation((callback) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
    });
    const client = qc();
    const controller = authLifecycleFor(client);
    await controller.confirmIdentity();
    const invalidate = vi.fn();
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const view = render(<RootAuthBoundary queryClient={client} invalidateRoute={invalidate}>
      <div>Login público</div>
    </RootAuthBoundary>);
    act(() => { listener?.("INITIAL_SESSION", null); });
    await waitFor(() => expect(controller.getSnapshot().phase).toBe("signedOut"));
    await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
    expect(invalidateQueries).not.toHaveBeenCalled();
    expect(screen.getByText("Login público")).toBeTruthy();
    view.unmount(); client.clear();
  });

  it("SIGNED_IN seguido de INITIAL_SESSION preserva a invalidação da sessão confirmada", async () => {
    auth.getUser.mockResolvedValueOnce({ data: { user: { id: "a" } }, error: null })
      .mockResolvedValue({ data: { user: { id: "b" } }, error: null });
    auth.onAuthStateChange.mockImplementation((callback) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
    });
    const client = qc();
    const controller = authLifecycleFor(client);
    await controller.confirmIdentity();
    const invalidate = vi.fn();
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const view = render(<RootAuthBoundary queryClient={client} invalidateRoute={invalidate}>
      <div>Rota pública</div>
    </RootAuthBoundary>);
    act(() => {
      listener?.("SIGNED_IN", session("b"));
      listener?.("INITIAL_SESSION", session("b"));
    });
    await waitFor(() => expect(controller.getSnapshot().userId).toBe("b"));
    await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
    expect(invalidateQueries).toHaveBeenCalledOnce();
    view.unmount(); client.clear();
  });

  it("USER_UPDATED mantém a invalidação legada após confirmação da mesma identidade", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: "a" } }, error: null });
    auth.onAuthStateChange.mockImplementation((callback) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
    });
    const client = qc();
    const controller = authLifecycleFor(client);
    await controller.confirmIdentity();
    const generation = controller.getSnapshot().generation;
    const invalidate = vi.fn();
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const view = render(<RootAuthBoundary queryClient={client} invalidateRoute={invalidate}>
      <div>Conteúdo existente</div>
    </RootAuthBoundary>);
    act(() => { listener?.("USER_UPDATED", session("a")); });
    await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
    expect(invalidateQueries).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().generation).toBe(generation);
    expect(screen.getByText("Conteúdo existente")).toBeTruthy();
    view.unmount(); client.clear();
  });
});
