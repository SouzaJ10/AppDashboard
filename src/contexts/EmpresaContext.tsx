import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listarEmpresasDoUsuario, type EmpresaMembership, } from "@/service/empresa.service";
import { queryKeys } from "@/constants/queryKeys";
import { useAuthLifecycle } from "@/contexts/AuthLifecycleContext";

export type EmpresaProntidao = {
    estado: "identidade-pendente" | "vinculos-carregando" | "vinculos-erro" |
        "vinculos-desatualizados" | "sem-vinculos" | "sem-empresa" |
        "empresa-nao-autorizada" | "pronto";
    empresaId: string | null;
    ativacao: string | null;
    erro: unknown | null;
};

type VinculosConfirmados = {
    requisicao: number;
    userId: string;
    geracao: number;
    revisao: number;
    empresas: EmpresaMembership[] | null;
    erro: unknown | null;
};

let proximoProvider = 0;

type EmpresaContextValue = {
    empresas: EmpresaMembership[];
    empresaAtual: EmpresaMembership | null;
    empresaId: string | null;
    role: EmpresaMembership["role"] | null;
    isAdmin: boolean;
    isLoading: boolean;
    selecionarEmpresa: (empresaId: string) => void;
    prontidao: EmpresaProntidao;
    ativacaoVigente: (ativacao: string) => boolean;
};

const EmpresaContext =
    createContext<EmpresaContextValue | null>(null);

type EmpresaProviderProps = {
    userId: string;
    children: ReactNode;
};

export function EmpresaProvider({
    userId,
    children,
}: EmpresaProviderProps) {
    const auth = useAuthLifecycle();
    const queryClient = useQueryClient();
    const providerId = useState(() => ++proximoProvider)[0];
    const identidadeConfirmada = auth.phase === "confirmed" &&
        !auth.hardBlocked && auth.userId === userId;
    const storageKey = `empresa_atual:${userId}`;

    const [empresaIdSelecionada, setEmpresaIdSelecionada] =
        useState<string | null>(() => {
            if (typeof window === "undefined") {
                return null;
            }

            return localStorage.getItem(storageKey);
        });
    const empresaSelecionadaRef = useRef(empresaIdSelecionada);
    const [versaoSelecao, setVersaoSelecao] = useState(0);
    const proximaRequisicao = useRef(0);
    const requisicaoEmCurso = useRef<VinculosConfirmados | null>(null);
    const respostaConfirmada = useRef<VinculosConfirmados | null>(null);

    const atualizarSelecao = useCallback((empresaId: string | null) => {
        if (empresaSelecionadaRef.current === empresaId) return;
        empresaSelecionadaRef.current = empresaId;
        setEmpresaIdSelecionada(empresaId);
        setVersaoSelecao((versao) => versao + 1);
    }, []);

    const chaveVinculos = queryKeys.empresas.usuario(userId);
    const vinculosInvalidado = useSyncExternalStore(
        useCallback((notificar) => queryClient.getQueryCache().subscribe((evento) => {
            const chave = evento.query.queryKey;
            if (chave.length === 3 && chave[0] === "empresas" &&
                chave[1] === "usuario" && chave[2] === userId) notificar();
        }), [queryClient, userId]),
        useCallback(() => Boolean(queryClient.getQueryState(
            queryKeys.empresas.usuario(userId))?.isInvalidated), [queryClient, userId]),
        () => true,
    );
    const vinculos = useQuery({
        queryKey: chaveVinculos,
        queryFn: async ({ signal }) => {
            const identidade = auth.controller.getSnapshot();
            const origem: VinculosConfirmados = {
                requisicao: ++proximaRequisicao.current,
                userId,
                geracao: identidade.generation,
                revisao: identidade.revision,
                empresas: null,
                erro: null,
            };
            requisicaoEmCurso.current = origem;
            try {
                const empresasCarregadas = await listarEmpresasDoUsuario(userId);
                if (!signal.aborted && requisicaoEmCurso.current === origem) {
                    respostaConfirmada.current = { ...origem, empresas: empresasCarregadas };
                }
                return empresasCarregadas;
            } catch (erro) {
                if (!signal.aborted && requisicaoEmCurso.current === origem) {
                    respostaConfirmada.current = { ...origem, erro };
                }
                throw erro;
            }
        },
        enabled: identidadeConfirmada,
        retry: false,
    });
    const empresas = vinculos.data ?? [];

    useEffect(() => {
        if (!identidadeConfirmada) return;
        const mesmaOrigem = (resposta: VinculosConfirmados | null) =>
            resposta?.userId === userId && resposta.geracao === auth.generation &&
            resposta.revisao === auth.revision;
        const emCurso = requisicaoEmCurso.current;
        const concluida = respostaConfirmada.current;
        if ((vinculos.isFetching && mesmaOrigem(emCurso)) ||
            (!vinculos.isFetching &&
                !vinculosInvalidado && mesmaOrigem(concluida) &&
                ((vinculos.isSuccess && !concluida?.erro) ||
                    (vinculos.isError && concluida?.erro === vinculos.error)))) return;

        let vigente = true;
        void (async () => {
            if (queryClient.getQueryState(chaveVinculos)?.fetchStatus === "fetching") {
                await queryClient.cancelQueries({ queryKey: chaveVinculos, exact: true });
            }
            const atual = auth.controller.getSnapshot();
            if (!vigente || atual.phase !== "confirmed" || atual.hardBlocked ||
                atual.userId !== userId || atual.generation !== auth.generation ||
                atual.revision !== auth.revision) return;
            await vinculos.refetch();
        })();
        return () => { vigente = false; };
    }, [identidadeConfirmada, auth.generation, auth.revision, userId,
        auth.controller, queryClient, vinculos.refetch]);

    const resposta = respostaConfirmada.current;
    const vinculosDestaAtivacao = resposta?.userId === userId &&
        resposta.geracao === auth.generation && resposta.revisao === auth.revision ? resposta : null;
    const consultaVinculos = queryClient.getQueryState(chaveVinculos);
    const vinculosPendentes = vinculos.isFetching ||
        consultaVinculos?.fetchStatus === "fetching";
    const isLoading = identidadeConfirmada &&
        (!vinculosDestaAtivacao || vinculosPendentes);

    useEffect(() => {
        if (!identidadeConfirmada || isLoading || vinculos.isError ||
            !vinculosDestaAtivacao?.empresas ||
            vinculosInvalidado) {
            return;
        }
        const empresasConfirmadas = vinculosDestaAtivacao.empresas;

        // Com apenas uma empresa, podemos selecioná-la
        // automaticamente sem ambiguidade.
        if (empresasConfirmadas.length === 1) {
            const unicaEmpresa = empresasConfirmadas[0];

            atualizarSelecao(
                unicaEmpresa.empresaId
            );

            localStorage.setItem(
                storageKey,
                unicaEmpresa.empresaId
            );

            return;
        }

        // Se a empresa salva deixou de pertencer ao usuário,
        // removemos a seleção inválida.
        if (
            empresaIdSelecionada &&
            !empresasConfirmadas.some(
                (empresa) =>
                    empresa.empresaId === empresaIdSelecionada
            )
        ) {
            atualizarSelecao(null);
            localStorage.removeItem(storageKey);
        }
    }, [
        identidadeConfirmada,
        vinculosDestaAtivacao,
        vinculos.isError,
        vinculosInvalidado,
        empresaIdSelecionada,
        isLoading,
        storageKey,
        atualizarSelecao,
    ]);

    const empresaAtual = useMemo(
        () =>
            empresas.find(
                (empresa) =>
                    empresa.empresaId === empresaIdSelecionada
            ) ?? null,
        [empresas, empresaIdSelecionada]
    );

    const selecionarEmpresa = (
        empresaId: string
    ) => {
        const pertenceAoUsuario = identidadeConfirmada &&
            vinculosDestaAtivacao?.empresas?.some(
                (empresa) =>
                    empresa.empresaId === empresaId
            );

        if (!pertenceAoUsuario) {
            return;
        }

        atualizarSelecao(empresaId);

        localStorage.setItem(
            storageKey,
            empresaId
        );
    };

    let prontidao: EmpresaProntidao;
    if (!identidadeConfirmada) {
        prontidao = { estado: "identidade-pendente", empresaId: null, ativacao: null, erro: null };
    } else if (vinculosInvalidado && !vinculosPendentes && !vinculos.isError) {
        prontidao = { estado: "vinculos-desatualizados", empresaId: null,
            ativacao: null, erro: null };
    } else if (!vinculosDestaAtivacao || vinculosPendentes ||
        (vinculos.isSuccess && vinculosDestaAtivacao.erro) ||
        (vinculos.isError && vinculosDestaAtivacao.erro !== vinculos.error)) {
        prontidao = { estado: "vinculos-carregando", empresaId: null, ativacao: null, erro: null };
    } else if (vinculos.isError || vinculosDestaAtivacao.erro) {
        prontidao = { estado: "vinculos-erro", empresaId: null, ativacao: null,
            erro: vinculos.error ?? vinculosDestaAtivacao.erro };
    } else if (vinculosDestaAtivacao.empresas?.length === 0) {
        prontidao = { estado: "sem-vinculos", empresaId: null, ativacao: null, erro: null };
    } else if (!empresaIdSelecionada) {
        prontidao = { estado: "sem-empresa", empresaId: null, ativacao: null, erro: null };
    } else if (!vinculosDestaAtivacao.empresas?.some(
        (empresa) => empresa.empresaId === empresaIdSelecionada)) {
        prontidao = { estado: "empresa-nao-autorizada", empresaId: null, ativacao: null, erro: null };
    } else {
        prontidao = { estado: "pronto", empresaId: empresaIdSelecionada,
            ativacao: `${providerId}:${userId}:${auth.generation}:${auth.revision}:${vinculosDestaAtivacao.requisicao}:${versaoSelecao}:${empresaIdSelecionada}`,
            erro: null };
    }
    const prontidaoRef = useRef({ prontidao, geracao: auth.generation, revisao: auth.revision });
    prontidaoRef.current = { prontidao, geracao: auth.generation, revisao: auth.revision };
    const ativacaoVigente = useCallback((ativacao: string) => {
        const atual = auth.controller.getSnapshot();
        const esperado = prontidaoRef.current;
        const estadoVinculos = queryClient.getQueryState(queryKeys.empresas.usuario(userId));
        return esperado.prontidao.estado === "pronto" &&
            esperado.prontidao.ativacao === ativacao &&
            esperado.prontidao.empresaId === empresaSelecionadaRef.current &&
            atual.phase === "confirmed" && !atual.hardBlocked &&
            atual.userId === userId && atual.generation === esperado.geracao &&
            atual.revision === esperado.revisao &&
            !estadoVinculos?.isInvalidated && estadoVinculos?.fetchStatus === "idle" &&
            estadoVinculos?.status === "success" &&
            respostaConfirmada.current?.requisicao === vinculosDestaAtivacao?.requisicao;
    }, [auth.controller, queryClient, userId, vinculosDestaAtivacao?.requisicao]);

    const value: EmpresaContextValue = {
        empresas,
        empresaAtual,
        empresaId: empresaAtual?.empresaId ?? null,
        role: empresaAtual?.role ?? null,
        isAdmin: empresaAtual?.role === "admin",
        isLoading,
        selecionarEmpresa,
        prontidao,
        ativacaoVigente,
    };

    return (
        <EmpresaContext.Provider value={value}>
            {children}
        </EmpresaContext.Provider>
    );
}

export function useEmpresa() {
    const context = useContext(EmpresaContext);

    if (!context) {
        throw new Error(
            "useEmpresa deve ser usado dentro de EmpresaProvider."
        );
    }

    return context;
}
