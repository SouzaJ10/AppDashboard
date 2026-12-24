import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  type ErrorComponentProps,
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useCallback, useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { authLifecycleFor, AuthLifecycleProvider } from "@/contexts/AuthLifecycleContext";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold">Página não encontrada</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          A página que você procura não existe.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Voltar ao início
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold">Algo deu errado</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Tente novamente ou volte ao início.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => { router.invalidate(); reset(); }}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Tentar novamente
          </button>
          <a href="/" className="rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent">
            Início
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#2f5fd6" },
      { title: "Gestão de Vendas — Gestão Comercial" },
      { name: "description", content: "Sistema de gestão comercial: vendas, estoque, financeiro e indicadores em tempo real." },
      { property: "og:title", content: "Gestão de Vendas" },
      { property: "og:description", content: "Sistema de gestão comercial completo." },
      { property: "og:type", content: "website" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Gestão de Vendas" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", href: "/icon-512.png", type: "image/png" },
      { rel: "apple-touch-icon", href: "/icon-512.png" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <head><HeadContent /></head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  const invalidateRoute = useCallback(() => router.invalidate(), [router]);
  return (
    <RootAuthBoundary queryClient={queryClient} invalidateRoute={invalidateRoute}>
      <Outlet />
      <Toaster richColors position="top-right" />
    </RootAuthBoundary>
  );
}

/** Mantém o listener único na raiz, sem condicionar a renderização das rotas públicas. */
export function RootAuthBoundary({ queryClient, invalidateRoute, children }: {
  queryClient: QueryClient;
  invalidateRoute: () => void | Promise<unknown>;
  children: ReactNode;
}) {
  const controller = authLifecycleFor(queryClient);

  useEffect(() => {
    let disposed = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let needsRouteReconciliation = false;
    let legacyQueryUserId: string | null = null;
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      const before = controller.getSnapshot();
      const previousSequence = controller.getEventSequence();
      controller.handleEvent(event, session?.user.id ?? null);
      const sequence = controller.getEventSequence();
      if (sequence === previousSequence) return;
      const after = controller.getSnapshot();
      if (after.generation !== before.generation) {
        needsRouteReconciliation = true;
        if (legacyQueryUserId !== after.provisionalUserId) legacyQueryUserId = null;
      }
      if (event === "SIGNED_IN" || event === "USER_UPDATED") {
        needsRouteReconciliation = true;
        legacyQueryUserId = after.provisionalUserId;
      } else if (event === "SIGNED_OUT") {
        needsRouteReconciliation = true;
        legacyQueryUserId = null;
      }
      timers.forEach(clearTimeout);
      timers.clear();
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (disposed || sequence !== controller.getEventSequence()) return;
        // Fora do callback do Auth: getUser e loaders podem usar o mesmo lock do SDK.
        const reconcile = (confirmedUser: { id: string } | null, failed: boolean) => {
          if (disposed || sequence !== controller.getEventSequence()) return;
          const state = controller.getSnapshot();
          const refreshRoute = needsRouteReconciliation || state.generation !== after.generation ||
            (state.phase === "error" && after.userId !== null);
          const refreshQueries = !failed && state.phase === "confirmed" &&
            confirmedUser?.id === state.userId && legacyQueryUserId === state.userId;
          needsRouteReconciliation = false;
          legacyQueryUserId = null;
          if (refreshRoute) void invalidateRoute();
          if (refreshQueries) void queryClient.invalidateQueries();
        };
        void controller.confirmIdentity().then((confirmedUser) => {
          reconcile(confirmedUser, false);
        }).catch(() => {
          reconcile(null, true);
        });
      }, 0);
      timers.add(timer);
    });
    return () => { disposed = true; timers.forEach(clearTimeout); sub.subscription.unsubscribe(); };
  }, [invalidateRoute, queryClient, controller]);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthLifecycleProvider controller={controller}>
        {children}
      </AuthLifecycleProvider>
    </QueryClientProvider>
  );
}
