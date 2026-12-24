import { useEffect } from "react";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  createMemoryHistory, createRootRouteWithContext, createRoute, createRouter,
  Outlet, RouterProvider,
} from "@tanstack/react-router";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), onAuthStateChange: vi.fn(), unsubscribe: vi.fn(),
  listarEmpresas: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: mocks } }));
vi.mock("@/service/empresa.service", () => ({ listarEmpresasDoUsuario: mocks.listarEmpresas }));

import { RootAuthBoundary } from "./__root";
import { Route as AuthenticatedRoute } from "./_authenticated/route";
import { authLifecycleFor, useAuthLifecycle } from "@/contexts/AuthLifecycleContext";
import { useEmpresa } from "@/contexts/EmpresaContext";

let listener: ((event: AuthChangeEvent, session: Session | null) => void) | undefined;
const session = (id: string) => ({ user: { id } }) as Session;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

beforeEach(() => {
  mocks.onAuthStateChange.mockImplementation((callback) => {
    listener = callback;
    return { data: { subscription: { unsubscribe: mocks.unsubscribe } } };
  });
  mocks.listarEmpresas.mockResolvedValue([{ empresaId: "empresa-a", nome: "Empresa A", role: "admin" }]);
});
afterEach(() => {
  cleanup(); listener = undefined; vi.restoreAllMocks();
  mocks.getUser.mockReset(); mocks.onAuthStateChange.mockReset();
  mocks.unsubscribe.mockReset(); mocks.listarEmpresas.mockReset();
});

describe("rota autenticada com router e providers em memória", () => {
  it("bloqueia A na troca para B, preserva montagem na reconfirmação e remonta EmpresaProvider para B", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let active = "a";
    const pendingB = deferred<{ data: { user: { id: string } }; error: null }>();
    mocks.getUser.mockImplementation(() => active === "b"
      ? pendingB.promise : Promise.resolve({ data: { user: { id: active } }, error: null }));
    let mounts = 0;
    let unmounts = 0;
    function Protected() {
      const { userId } = useAuthLifecycle();
      const { empresaId } = useEmpresa();
      useEffect(() => { mounts += 1; return () => { unmounts += 1; }; }, []);
      return <div>Protegido {userId} {empresaId ?? "sem empresa"}</div>;
    }
    const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
      component: () => <RootAuthBoundary queryClient={client} invalidateRoute={() => router.invalidate()}>
        <Outlet />
      </RootAuthBoundary>,
    });
    const authenticated = AuthenticatedRoute.update({
      id: "/_authenticated", getParentRoute: () => root,
    } as never);
    const protectedRoute = createRoute({ getParentRoute: () => authenticated,
      path: "/painel-teste", component: Protected });
    const publicRoute = createRoute({ getParentRoute: () => root,
      path: "/auth", component: () => <div>Login público</div> });
    const router = createRouter({
      routeTree: root.addChildren([authenticated.addChildren([protectedRoute]), publicRoute]),
      history: createMemoryHistory({ initialEntries: ["/painel-teste"] }),
      context: { queryClient: client },
    });
    const view = render(<RouterProvider router={router} />);
    await waitFor(() => expect(screen.getByText(/Protegido a/)).toBeTruthy());
    expect(mounts).toBe(1);
    act(() => { listener?.("SIGNED_IN", session("a")); });
    await waitFor(() => expect(authLifecycleFor(client).getSnapshot().phase).toBe("confirmed"));
    await waitFor(() => expect(mocks.getUser.mock.calls.length).toBeGreaterThan(2));
    expect(screen.getByText(/Protegido a/)).toBeTruthy();
    expect(mounts).toBe(1);
    active = "b";
    act(() => { listener?.("SIGNED_IN", session("b")); });
    expect(screen.queryByText(/Protegido a/)).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Confirmando acesso");
    pendingB.resolve({ data: { user: { id: "b" } }, error: null });
    await waitFor(() => expect(screen.getByText(/Protegido b/)).toBeTruthy());
    expect(mounts).toBe(2);
    expect(unmounts).toBe(1);
    view.unmount(); client.clear();
  });

  it.each([
    ["INITIAL_SESSION", false],
    ["TOKEN_REFRESHED", false],
    ["PASSWORD_RECOVERY", false],
    ["SIGNED_IN", true],
  ] as const)("reconcilia o contexto da rota após %s de B", async (event, followedByInitial) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let active = "a";
    mocks.getUser.mockImplementation(async () => ({ data: { user: { id: active } }, error: null }));
    function Protected() {
      const { userId } = useAuthLifecycle();
      return <div>Rota protegida {userId}</div>;
    }
    const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
      component: () => <RootAuthBoundary queryClient={client} invalidateRoute={() => router.invalidate()}>
        <Outlet />
      </RootAuthBoundary>,
    });
    const authenticated = AuthenticatedRoute.update({
      id: "/_authenticated", getParentRoute: () => root,
    } as never);
    const protectedRoute = createRoute({ getParentRoute: () => authenticated,
      path: "/painel-teste", component: Protected });
    const publicRoute = createRoute({ getParentRoute: () => root,
      path: "/auth", component: () => <div>Login público e recuperação</div> });
    const router = createRouter({
      routeTree: root.addChildren([authenticated.addChildren([protectedRoute]), publicRoute]),
      history: createMemoryHistory({ initialEntries: ["/painel-teste"] }),
      context: { queryClient: client },
    });
    const view = render(<RouterProvider router={router} />);
    await waitFor(() => expect(screen.getByText("Rota protegida a")).toBeTruthy());
    active = "b";
    act(() => {
      listener?.(event, session("b"));
      if (followedByInitial) listener?.("INITIAL_SESSION", session("b"));
    });
    expect(screen.queryByText("Rota protegida a")).toBeNull();
    await waitFor(() => expect(screen.getByText("Rota protegida b")).toBeTruthy());
    expect(router.state.location.pathname).toBe("/painel-teste");
    view.unmount(); client.clear();
  });

  it("INITIAL_SESSION nulo após A confirmado redireciona para a rota pública", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let active: string | null = "a";
    mocks.getUser.mockImplementation(async () => ({
      data: { user: active ? { id: active } : null }, error: null,
    }));
    const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
      component: () => <RootAuthBoundary queryClient={client} invalidateRoute={() => router.invalidate()}>
        <Outlet />
      </RootAuthBoundary>,
    });
    const authenticated = AuthenticatedRoute.update({
      id: "/_authenticated", getParentRoute: () => root,
    } as never);
    const protectedRoute = createRoute({ getParentRoute: () => authenticated,
      path: "/painel-teste", component: () => <div>Conteúdo privado</div> });
    const publicRoute = createRoute({ getParentRoute: () => root,
      path: "/auth", component: () => <div>Login público e recuperação</div> });
    const router = createRouter({
      routeTree: root.addChildren([authenticated.addChildren([protectedRoute]), publicRoute]),
      history: createMemoryHistory({ initialEntries: ["/painel-teste"] }),
      context: { queryClient: client },
    });
    const view = render(<RouterProvider router={router} />);
    await waitFor(() => expect(screen.getByText("Conteúdo privado")).toBeTruthy());
    active = null;
    act(() => { listener?.("INITIAL_SESSION", null); });
    expect(screen.queryByText("Conteúdo privado")).toBeNull();
    await waitFor(() => expect(screen.getByText("Login público e recuperação")).toBeTruthy());
    expect(router.state.location.pathname).toBe("/auth");
    view.unmount(); client.clear();
  });

  it("PASSWORD_RECOVERY mantém a rota pública disponível durante a confirmação", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const pending = deferred<{ data: { user: { id: string } }; error: null }>();
    mocks.getUser.mockReturnValue(pending.promise);
    const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
      component: () => <RootAuthBoundary queryClient={client} invalidateRoute={() => router.invalidate()}>
        <Outlet />
      </RootAuthBoundary>,
    });
    const publicRoute = createRoute({ getParentRoute: () => root,
      path: "/auth", component: () => <div>Login público e recuperação</div> });
    const router = createRouter({
      routeTree: root.addChildren([publicRoute]),
      history: createMemoryHistory({ initialEntries: ["/auth"] }),
      context: { queryClient: client },
    });
    const view = render(<RouterProvider router={router} />);
    await waitFor(() => expect(screen.getByText("Login público e recuperação")).toBeTruthy());
    act(() => { listener?.("PASSWORD_RECOVERY", session("b")); });
    expect(screen.getByText("Login público e recuperação")).toBeTruthy();
    pending.resolve({ data: { user: { id: "b" } }, error: null });
    await waitFor(() => expect(authLifecycleFor(client).getSnapshot().userId).toBe("b"));
    expect(screen.getByText("Login público e recuperação")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/auth");
    view.unmount(); client.clear();
  });

  it.each(["INITIAL_SESSION", "PASSWORD_RECOVERY"] as const)(
    "falha de getUser em %s coerente redireciona sem ciclo de revalidação",
    async (event) => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      mocks.getUser.mockResolvedValueOnce({ data: { user: { id: "a" } }, error: null })
        .mockRejectedValue(new Error("autenticação indisponível"));
      const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
        component: () => <RootAuthBoundary queryClient={client} invalidateRoute={() => router.invalidate()}>
          <Outlet />
        </RootAuthBoundary>,
      });
      const authenticated = AuthenticatedRoute.update({
        id: "/_authenticated", getParentRoute: () => root,
      } as never);
      const protectedRoute = createRoute({ getParentRoute: () => authenticated,
        path: "/painel-teste", component: () => <div>Privado A</div> });
      const publicRoute = createRoute({ getParentRoute: () => root,
        path: "/auth", component: () => <div>Login e recuperação públicos</div> });
      const router = createRouter({
        routeTree: root.addChildren([authenticated.addChildren([protectedRoute]), publicRoute]),
        history: createMemoryHistory({ initialEntries: ["/painel-teste"] }),
        context: { queryClient: client },
      });
      const view = render(<RouterProvider router={router} />);
      await waitFor(() => expect(screen.getByText("Privado A")).toBeTruthy());
      act(() => { listener?.(event, session("a")); });
      await waitFor(() => expect(screen.getByText("Login e recuperação públicos")).toBeTruthy());
      expect(authLifecycleFor(client).getSnapshot()).toMatchObject({ phase: "error", hardBlocked: true });
      expect(mocks.getUser).toHaveBeenCalledTimes(2);
      view.unmount(); client.clear();
    },
  );
});
