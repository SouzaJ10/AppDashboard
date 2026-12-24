import {
  createFileRoute,
  Outlet,
  redirect,
} from "@tanstack/react-router";

import { EmpresaProvider } from "@/contexts/EmpresaContext";
import { authLifecycleFor, useAuthLifecycle } from "@/contexts/AuthLifecycleContext";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,

  beforeLoad: async ({ context }) => {
    const lifecycle = authLifecycleFor(context.queryClient);
    while (true) {
      if (lifecycle.getSnapshot().phase === "error") {
        throw redirect({ to: "/auth" });
      }
      try {
        await lifecycle.confirmIdentity();
      } catch {
        // Uma confirmação antiga pode falhar quando uma sessão nova já começou.
      }
      const state = lifecycle.getSnapshot();
      const user = lifecycle.getConfirmedUser();
      if (state.phase === "confirmed" && user?.id === state.userId) {
        return { user };
      }
      if (state.phase !== "signedOut" && state.phase !== "error") continue;
      throw redirect({
        to: "/auth",
      });
    }
  },

  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { user } = Route.useRouteContext();
  const lifecycle = useAuthLifecycle();

  if (lifecycle.hardBlocked || lifecycle.userId !== user.id) {
    return <div role="status" className="p-6">Confirmando acesso...</div>;
  }

  return (
    <EmpresaProvider key={`${user.id}:${lifecycle.generation}`} userId={user.id}>
      <Outlet />
    </EmpresaProvider>
  );
}
