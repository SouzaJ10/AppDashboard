import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import type { QueryClient, Query } from "@tanstack/react-query";
import type { AuthChangeEvent, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export type AuthLifecycleState = {
  phase: "resolving" | "provisional" | "transition" | "confirmed" | "signedOut" | "error";
  userId: string | null;
  provisionalUserId: string | null;
  generation: number;
  revision: number;
  hardBlocked: boolean;
  error: unknown | null;
};

const initialState: AuthLifecycleState = {
  phase: "resolving", userId: null, provisionalUserId: null,
  generation: 0, revision: 0, hardBlocked: true, error: null,
};

function isAffectedQuery(query: Query, userIds: ReadonlySet<string>) {
  const key = query.queryKey;
  return (
    (key.length >= 5 && key[0] === "vendas" && key[2] === "consultas" &&
      typeof key[3] === "string" && userIds.has(key[3]) &&
      (key[4] === "historico" || key[4] === "resumo" ||
        key[4] === "rankings" || key[4] === "clientes")) ||
    (key.length === 3 && key[0] === "empresas" && key[1] === "usuario" &&
      typeof key[2] === "string" && userIds.has(key[2]))
  );
}

/** Única fronteira por QueryClient. Não armazena sessão nem credenciais. */
export class AuthLifecycleController {
  private state: AuthLifecycleState = initialState;
  private listeners = new Set<() => void>();
  private currentUser: User | null = null;
  private cleanupTail: Promise<void> = Promise.resolve();
  private usersToClean = new Set<string>();
  private confirmation: { revision: number; promise: Promise<User | null> } | null = null;
  private eventSequence = 0;
  private logoutPending = false;

  constructor(
    private readonly queryClient: QueryClient,
    private readonly getUser: () => Promise<{ data: { user: User | null }; error: unknown }> =
      () => supabase.auth.getUser(),
  ) {}

  getSnapshot = () => this.state;
  getEventSequence = () => this.eventSequence;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(next: AuthLifecycleState) {
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }

  private queueCleanup() {
    this.cleanupTail = this.cleanupTail.catch(() => {}).then(async () => {
      const ids = new Set(this.usersToClean);
      if (ids.size === 0) return;
      const predicate = (query: Query) => isAffectedQuery(query, ids);
      await this.queryClient.cancelQueries({ predicate });
      this.queryClient.removeQueries({ predicate });
      ids.forEach((id) => this.usersToClean.delete(id));
    });
  }

  private transition(provisionalUserId: string | null) {
    if (this.state.userId) this.usersToClean.add(this.state.userId);
    if (this.state.provisionalUserId) this.usersToClean.add(this.state.provisionalUserId);
    if (provisionalUserId) this.usersToClean.add(provisionalUserId);
    this.currentUser = null;
    this.publish({
      phase: "transition", userId: null, provisionalUserId,
      generation: this.state.generation + 1,
      revision: this.state.revision + 1,
      hardBlocked: true, error: null,
    });
    this.queueCleanup();
  }

  /** Chamado sincronicamente pelo listener; não consulta o Supabase. */
  handleEvent(event: AuthChangeEvent, provisionalUserId: string | null) {
    if (event === "TOKEN_REFRESHED" &&
        (provisionalUserId === this.state.userId ||
          provisionalUserId === this.state.provisionalUserId)) return;
    if (event === "TOKEN_REFRESHED") {
      this.eventSequence += 1;
      this.transition(provisionalUserId);
      return;
    }
    if (event === "SIGNED_OUT") {
      this.eventSequence += 1;
      this.logoutPending = true;
      if (this.state.phase !== "signedOut" &&
          (this.state.phase !== "transition" || this.state.provisionalUserId !== null)) {
        this.transition(null);
      }
      return;
    }
    if (!(["INITIAL_SESSION", "SIGNED_IN", "USER_UPDATED", "PASSWORD_RECOVERY"] as string[]).includes(event)) return;
    this.eventSequence += 1;
    if (event === "SIGNED_IN" || event === "PASSWORD_RECOVERY") this.logoutPending = false;
    if (event === "INITIAL_SESSION" && provisionalUserId !== this.state.provisionalUserId) {
      // Um evento inicial tardio contraditório não pode manter o contexto liberado.
      this.transition(provisionalUserId);
      return;
    }
    if (!provisionalUserId) {
      if (this.state.userId || this.state.provisionalUserId) this.transition(null);
      else this.publish({ ...this.state, phase: "signedOut", hardBlocked: true, revision: this.state.revision + 1 });
      return;
    }
    if (this.state.userId && provisionalUserId === this.state.userId && !this.state.hardBlocked) {
      this.publish({ ...this.state, phase: "provisional", provisionalUserId,
        revision: this.state.revision + 1, error: null });
      return;
    }
    if (this.state.phase === "transition" && this.state.provisionalUserId === provisionalUserId) {
      this.publish({ ...this.state, revision: this.state.revision + 1 });
      return;
    }
    this.transition(provisionalUserId);
  }

  /** A rota também pode iniciar a confirmação antes da montagem do listener. */
  confirmIdentity(): Promise<User | null> {
    if (this.confirmation?.revision === this.state.revision) return this.confirmation.promise;
    const promise = this.runConfirmation();
    this.confirmation = { revision: this.state.revision, promise };
    void promise.finally(() => {
      if (this.confirmation?.promise === promise) this.confirmation = null;
    }).catch(() => {});
    return promise;
  }

  private latestIdentity(): Promise<User | null> {
    if (this.state.phase === "confirmed") return Promise.resolve(this.currentUser);
    if (this.state.phase === "signedOut") return Promise.resolve(null);
    if (this.state.phase === "error") return Promise.reject(this.state.error);
    return this.confirmIdentity();
  }

  private failConfirmation(error: unknown, revision: number, generation: number) {
    if (revision !== this.state.revision || generation !== this.state.generation) return;
    this.currentUser = null;
    this.publish({ ...this.state, phase: "error", hardBlocked: true, error });
  }

  private async runConfirmation(): Promise<User | null> {
    const revision = this.state.revision + 1;
    const generation = this.state.generation;
    if (this.state.phase === "resolving" || this.state.phase === "confirmed") {
      this.publish({ ...this.state, phase: "provisional", revision });
    } else {
      this.publish({ ...this.state, revision });
    }
    let result: Awaited<ReturnType<typeof this.getUser>>;
    try {
      result = await this.getUser();
    } catch (error) {
      if (revision !== this.state.revision || generation !== this.state.generation) {
        return this.latestIdentity();
      }
      this.failConfirmation(error, revision, generation);
      throw error;
    }
    if (revision !== this.state.revision || generation !== this.state.generation) {
      return this.latestIdentity();
    }
    if (result.error) {
      this.failConfirmation(result.error, revision, generation);
      throw result.error;
    }

    const user = result.data.user;
    if (user && this.logoutPending) {
      const error = new Error("Sessão presente após logout sem novo evento de entrada.");
      this.failConfirmation(error, revision, generation);
      throw error;
    }
    if (!user && (this.state.userId || this.state.provisionalUserId)) {
      this.transition(null);
    } else if (user &&
        (this.state.provisionalUserId !== user.id ||
          (this.state.userId && this.state.userId !== user.id))) {
      this.transition(user.id);
    }
    const settledGeneration = this.state.generation;
    const settledRevision = this.state.revision;
    try {
      await this.cleanupTail;
    } catch (error) {
      if (settledRevision !== this.state.revision || settledGeneration !== this.state.generation) {
        return this.latestIdentity();
      }
      this.failConfirmation(error, settledRevision, settledGeneration);
      throw error;
    }
    if (settledRevision !== this.state.revision || settledGeneration !== this.state.generation) {
      return this.latestIdentity();
    }
    if (!user) {
      this.currentUser = null;
      this.publish({ ...this.state, phase: "signedOut", userId: null,
        provisionalUserId: null, hardBlocked: true, error: null });
      return null;
    }
    this.currentUser = user;
    this.publish({ ...this.state, phase: "confirmed", userId: user.id,
      provisionalUserId: user.id, hardBlocked: false, error: null });
    return user;
  }

  getConfirmedUser() { return this.state.phase === "confirmed" ? this.currentUser : null; }
}

const controllers = new WeakMap<QueryClient, AuthLifecycleController>();
export function authLifecycleFor(queryClient: QueryClient) {
  let controller = controllers.get(queryClient);
  if (!controller) {
    controller = new AuthLifecycleController(queryClient);
    controllers.set(queryClient, controller);
  }
  return controller;
}

const AuthLifecycleContext = createContext<AuthLifecycleController | null>(null);
export function AuthLifecycleProvider({ controller, children }: {
  controller: AuthLifecycleController; children: ReactNode;
}) {
  return <AuthLifecycleContext.Provider value={controller}>{children}</AuthLifecycleContext.Provider>;
}
export function useAuthLifecycle() {
  const controller = useContext(AuthLifecycleContext);
  if (!controller) throw new Error("AuthLifecycleProvider ausente.");
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  return { ...state, controller };
}
