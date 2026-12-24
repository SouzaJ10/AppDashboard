import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import {
  consultaEfetivaHistoricoVendas,
  consultaEfetivaResumoComercialVendas,
  consultaEfetivaVendas,
  queryKeys,
} from "@/constants/queryKeys";
import { useAuthLifecycle } from "@/contexts/AuthLifecycleContext";
import { useEmpresa } from "@/contexts/EmpresaContext";
import {
  listarClientesVendas,
  listarHistoricoVendas,
  obterRankingsVendas,
  obterResumoComercialVendas,
} from "@/service/vendas-consultas.service";
import type {
  ConsultaHistoricoVendas,
  ConsultaResumoComercialVendas,
  ConsultaVendasBase,
} from "@/types/vendas";

type FiltrosHistorico = Omit<ConsultaHistoricoVendas, "empresaId">;
type FiltrosResumo = Omit<ConsultaResumoComercialVendas, "empresaId">;
type FiltrosBase = Omit<ConsultaVendasBase, "empresaId">;
type RespostaDaAtivacao<T> = { ativacao: string; valor: T };
type FalhaDaAtivacao = { ativacao: string; erro: unknown; acessoNegado: boolean };
type ConsultaEmCurso = { ativacao: string; id: symbol };

type EstadoCompartilhado = {
  falhas: Map<string, FalhaDaAtivacao>;
  emCurso: Map<string, ConsultaEmCurso>;
  listeners: Set<() => void>;
};
const estados = new WeakMap<QueryClient, EstadoCompartilhado>();

function estadoCompartilhado(client: QueryClient) {
  let estado = estados.get(client);
  if (!estado) {
    estado = { falhas: new Map(), emCurso: new Map(), listeners: new Set() };
    estados.set(client, estado);
  }
  return estado;
}

function registrarFalha(estado: EstadoCompartilhado, chave: string, falha: FalhaDaAtivacao | null) {
  if (falha) estado.falhas.set(chave, falha);
  else estado.falhas.delete(chave);
  estado.listeners.forEach((listener) => listener());
}

function acessoNegado(erro: unknown) {
  if (!erro || typeof erro !== "object") return false;
  const { code, status } = erro as { code?: unknown; status?: unknown };
  return code === "42501" || status === 401 || status === 403;
}

/** Guarda também chamadas manuais e respostas tardias; o resultado bruto do Query não é exposto. */
function useConsultaProtegida<T>(
  queryKey: QueryKey,
  consultar: (empresaId: string, signal: AbortSignal) => Promise<T>,
) {
  const queryClient = useQueryClient();
  const compartilhado = estadoCompartilhado(queryClient);
  const empresa = useEmpresa();
  const auth = useAuthLifecycle();
  const prontidao = empresa.prontidao;
  const ativacao = prontidao.estado === "pronto" ? prontidao.ativacao : null;
  const empresaId = prontidao.estado === "pronto" ? prontidao.empresaId : null;
  const chaveEstavel = JSON.stringify(queryKey);
  const falha = useSyncExternalStore(
    useCallback((listener) => {
      compartilhado.listeners.add(listener);
      return () => { compartilhado.listeners.delete(listener); };
    }, [compartilhado]),
    useCallback(() => compartilhado.falhas.get(chaveEstavel) ?? null,
      [compartilhado, chaveEstavel]),
  );
  const negado = falha?.ativacao === ativacao && falha.acessoNegado;
  const disponivel = Boolean(ativacao && empresaId && auth.phase === "confirmed" &&
    empresa.ativacaoVigente(ativacao));
  const identidadeDaConsulta = ativacao ? JSON.stringify([ativacao, chaveEstavel]) : null;
  const [consultaPreparada, setConsultaPreparada] = useState<string | null>(null);
  const consumidor = useRef({ identidadeDaConsulta, montado: true });
  consumidor.current.identidadeDaConsulta = identidadeDaConsulta;
  useEffect(() => {
    consumidor.current.montado = true;
    return () => { consumidor.current.montado = false; };
  }, []);

  const contextoValido = () => Boolean(ativacao && empresaId && empresa.ativacaoVigente(ativacao));
  const valido = () => Boolean(contextoValido() &&
    consumidor.current.montado && consumidor.current.identidadeDaConsulta === identidadeDaConsulta);
  const query = useQuery<RespostaDaAtivacao<T>>({
    queryKey,
    enabled: disponivel && consultaPreparada === identidadeDaConsulta && !negado,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!contextoValido() || !empresaId || !ativacao || consultaPreparada !== identidadeDaConsulta) {
        throw new Error("Contexto de Vendas não confirmado para esta consulta.");
      }
      const anterior = compartilhado.falhas.get(chaveEstavel);
      if (anterior?.ativacao === ativacao && anterior.acessoNegado) {
        throw anterior.erro;
      }
      if (anterior?.ativacao === ativacao) registrarFalha(compartilhado, chaveEstavel, null);
      const requisicao = { ativacao, id: Symbol() };
      compartilhado.emCurso.set(chaveEstavel, requisicao);
      try {
        const valor = await consultar(empresaId, signal);
        if (signal.aborted || !contextoValido()) {
          throw new Error("Consulta de Vendas encerrada após mudança de contexto.");
        }
        return { ativacao, valor };
      } catch (erro) {
        if (!signal.aborted && contextoValido()) {
          const novaFalha = { ativacao, erro, acessoNegado: acessoNegado(erro) };
          registrarFalha(compartilhado, chaveEstavel, novaFalha);
        }
        throw erro;
      } finally {
        if (compartilhado.emCurso.get(chaveEstavel) === requisicao) {
          compartilhado.emCurso.delete(chaveEstavel);
        }
      }
    },
  });

  useEffect(() => {
    if (!ativacao || !disponivel || negado || !identidadeDaConsulta) return;
    let vigente = true;
    // Só uma requisição de outra ativação precisa ser cancelada para reutilizar a chave.
    void (async () => {
      const emCurso = compartilhado.emCurso.get(chaveEstavel);
      if ((emCurso && emCurso.ativacao !== ativacao) ||
        (!emCurso && queryClient.getQueryState(queryKey)?.fetchStatus === "fetching")) {
        await queryClient.cancelQueries({ queryKey, exact: true });
      }
      if (vigente && valido() && !(
        compartilhado.falhas.get(chaveEstavel)?.ativacao === ativacao &&
        compartilhado.falhas.get(chaveEstavel)?.acessoNegado)) {
        setConsultaPreparada(identidadeDaConsulta);
      }
    })();
    return () => { vigente = false; };
  }, [ativacao, chaveEstavel, identidadeDaConsulta, disponivel, negado, queryClient,
    compartilhado]);

  const erroAtual = falha?.ativacao === ativacao ? falha.erro : null;
  const dadosAtuais = disponivel && !negado && query.data?.ativacao === ativacao
    ? query.data.valor : undefined;
  const refetch = useCallback(async (): Promise<T> => {
    if (!valido() || !ativacao) {
      throw new Error("Contexto de Vendas não confirmado para nova tentativa.");
    }
    const bloqueio = compartilhado.falhas.get(chaveEstavel);
    if (bloqueio?.ativacao === ativacao && bloqueio.acessoNegado) {
      throw bloqueio.erro;
    }
    if (consultaPreparada !== identidadeDaConsulta) {
      throw new Error("Contexto de Vendas não confirmado para nova tentativa.");
    }
    const resposta = await query.refetch({ throwOnError: true });
    if (!valido() || resposta.data?.ativacao !== ativacao) {
      throw new Error("Consulta de Vendas encerrada após mudança de contexto.");
    }
    return resposta.data.valor;
  }, [ativacao, chaveEstavel, compartilhado, consultaPreparada, identidadeDaConsulta,
    empresa.ativacaoVigente, query.refetch]);

  return {
    data: dadosAtuais,
    error: erroAtual,
    status: !disponivel ? prontidao.estado : negado || erroAtual ? "erro" :
      dadosAtuais !== undefined ? "sucesso" : "carregando",
    isLoading: disponivel && dadosAtuais === undefined && !erroAtual,
    isFetching: disponivel && query.isFetching,
    isError: disponivel && Boolean(erroAtual),
    refetch,
  };
}

export function useHistoricoVendas(filtros: FiltrosHistorico = {}) {
  const empresa = useEmpresa();
  const auth = useAuthLifecycle();
  const efetiva = consultaEfetivaHistoricoVendas(filtros);
  return useConsultaProtegida(
    queryKeys.vendas.consultas.historico(empresa.prontidao.empresaId, auth.userId, efetiva),
    (empresaId, signal) => listarHistoricoVendas({ empresaId, ...efetiva }, signal),
  );
}

export function useResumoComercialVendas(filtros: FiltrosResumo = {}) {
  const empresa = useEmpresa();
  const auth = useAuthLifecycle();
  const efetiva = consultaEfetivaResumoComercialVendas(filtros);
  return useConsultaProtegida(
    queryKeys.vendas.consultas.resumo(empresa.prontidao.empresaId, auth.userId, efetiva),
    (empresaId, signal) => obterResumoComercialVendas({ empresaId, ...efetiva }, signal),
  );
}

export function useRankingsVendas(filtros: FiltrosBase = {}) {
  const empresa = useEmpresa();
  const auth = useAuthLifecycle();
  const efetiva = consultaEfetivaVendas(filtros);
  return useConsultaProtegida(
    queryKeys.vendas.consultas.rankings(empresa.prontidao.empresaId, auth.userId, efetiva),
    (empresaId, signal) => obterRankingsVendas({ empresaId, ...efetiva }, signal),
  );
}

export function useClientesVendas() {
  const empresa = useEmpresa();
  const auth = useAuthLifecycle();
  return useConsultaProtegida(
    queryKeys.vendas.consultas.clientes(empresa.prontidao.empresaId, auth.userId),
    (empresaId, signal) => listarClientesVendas(empresaId, signal),
  );
}
