import { createFileRoute, stripSearchParams } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { toast } from "sonner";

import { queryKeys } from "@/constants/queryKeys";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { AppShell } from "@/components/layout/AppShell";
import { EmptyState, Section } from "@/components/dashboard/KpiCard";
import { Button } from "@/components/ui/button";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
} from "@/components/ui/pagination";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ProdutoDialog } from "@/components/produtos/ProdutoDialog";
import { EstoqueFiltros } from "@/components/estoque/EstoqueFiltros";
import { EstoqueResumo } from "@/components/estoque/EstoqueResumo";
import { TabelaProdutos } from "@/components/estoque/TabelaProdutos";
import { DetalhesProduto } from "@/components/estoque/DetalhesProduto";
import { useRealtime } from "@/hooks/useRealtime";
import {
  useCategoriasProdutos,
  useGiroProdutosEstoque,
  useProdutosEstoque,
  useResumoEstoque,
} from "@/hooks/useEstoque";
import { exportToXlsx } from "@/lib/export-xlsx";
import { prepararLinhasExportacaoEstoque } from "@/lib/exportacao-estoque";
import { todayISO } from "@/lib/format";
import type { ProdutoFull } from "@/integrations/supabase/produtos-extra";
import { excluirProduto } from "@/service/produto.service";
import type { EstoqueStatus, OrdemCodigo } from "@/types/produtos";

const inteiroPositivoSchema = z.preprocess(
  (valor) =>
    typeof valor === "string" && /^\d+$/.test(valor)
      ? Number(valor)
      : valor,
  z.number().int().min(1).max(2_147_483_647).catch(1),
);

const tamanhoPaginaSchema = z.preprocess(
  (valor) =>
    typeof valor === "string" && ["25", "50", "100"].includes(valor)
      ? Number(valor)
      : valor,
  z.union([z.literal(25), z.literal(50), z.literal(100)]).catch(50),
);

const searchSchema = z
  .object({
    busca: z.string().catch("").default(""),
    categoria: z.string().min(1).catch("__all").default("__all"),
    status: z
      .enum(["todos", "ok", "baixo", "zerado", "inativo"])
      .catch("todos")
      .default("todos"),
    ordemCodigo: z
      .enum(["codigo-asc", "codigo-desc"])
      .catch("codigo-asc")
      .default("codigo-asc"),
    page: inteiroPositivoSchema.default(1),
    pageSize: tamanhoPaginaSchema.default(50),
  })
  .passthrough();

type EstoqueSearch = z.infer<typeof searchSchema>;
type AtualizacaoEstoqueSearch = Partial<
  Pick<EstoqueSearch, "busca" | "categoria" | "status" | "ordemCodigo" | "page" | "pageSize">
>;
type TamanhoPagina = 25 | 50 | 100;

type ExportacaoAtiva = {
  controller: AbortController;
  contexto: string;
};

export const Route = createFileRoute("/_authenticated/estoque")({
  validateSearch: searchSchema,
  search: {
    middlewares: [
      stripSearchParams({
        busca: "",
        categoria: "__all",
        status: "todos",
        ordemCodigo: "codigo-asc",
        page: 1,
        pageSize: 50,
      }),
    ],
  },
  component: EstoquePage,
});

function contextoExportacao(empresaId: string | null, search: EstoqueSearch) {
  return JSON.stringify([
    empresaId,
    search.busca,
    search.categoria,
    search.status,
    search.ordemCodigo,
  ]);
}

function AvisoConsulta({
  mensagem,
  onRetry,
}: {
  mensagem: string;
  onRetry: () => unknown;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm"
    >
      <span>{mensagem}</span>
      <Button type="button" size="sm" variant="outline" onClick={() => void onRetry()}>
        Tentar novamente
      </Button>
    </div>
  );
}

export function EstoquePage() {
  useRealtime(["produtos", "vendas"]);

  const queryClient = useQueryClient();
  const { empresaId, empresas, isLoading: empresaCarregando } = useEmpresa();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();

  const [buscaDigitada, setBuscaDigitada] = useState(search.busca);
  const buscaDigitadaRef = useRef(buscaDigitada);
  buscaDigitadaRef.current = buscaDigitada;

  const [exportando, setExportando] = useState(false);
  const exportacaoAtivaRef = useRef<ExportacaoAtiva | null>(null);

  const exportContexto = contextoExportacao(empresaId, search);
  const exportContextoRef = useRef(exportContexto);
  exportContextoRef.current = exportContexto;

  const cancelarExportacao = useCallback((atualizarEstado = true) => {
    const operacao = exportacaoAtivaRef.current;
    if (!operacao) return;

    operacao.controller.abort();
    exportacaoAtivaRef.current = null;
    if (atualizarEstado) setExportando(false);
  }, []);

  const atualizarSearch = useCallback(
    (
      alteracoes: AtualizacaoEstoqueSearch,
      opcoes: { replace?: boolean; resetarPagina?: boolean; cancelarExportacao?: boolean } = {},
    ) => {
      if (opcoes.cancelarExportacao) cancelarExportacao();

      void navigate({
        replace: opcoes.replace,
        search: (anterior) => {
          const proximo = {
            ...(anterior as Record<string, unknown>),
            ...alteracoes,
          };
          if (opcoes.resetarPagina) proximo.page = 1;

          if (proximo.busca === "") delete proximo.busca;
          if (proximo.categoria === "__all") delete proximo.categoria;
          if (proximo.status === "todos") delete proximo.status;
          if (proximo.ordemCodigo === "codigo-asc") delete proximo.ordemCodigo;
          if (proximo.page === 1) delete proximo.page;
          if (proximo.pageSize === 50) delete proximo.pageSize;

          return proximo as never;
        },
      });
    },
    [cancelarExportacao, navigate],
  );

  const contextoBusca = JSON.stringify([
    empresaId,
    search.busca,
    search.categoria,
    search.status,
    search.ordemCodigo,
    search.page,
    search.pageSize,
  ]);
  const contextoBuscaRef = useRef(contextoBusca);
  contextoBuscaRef.current = contextoBusca;
  const contextoBuscaAnteriorRef = useRef(contextoBusca);

  useEffect(() => {
    if (contextoBuscaAnteriorRef.current !== contextoBusca) {
      contextoBuscaAnteriorRef.current = contextoBusca;
      setBuscaDigitada(search.busca);
      return;
    }

    if (buscaDigitada === search.busca) return;

    const contextoAgendado = contextoBusca;
    const buscaAgendada = buscaDigitada;
    const timer = setTimeout(() => {
      if (
        contextoBuscaRef.current !== contextoAgendado ||
        buscaDigitadaRef.current !== buscaAgendada
      ) {
        return;
      }

      atualizarSearch(
        { busca: buscaAgendada },
        { replace: true, resetarPagina: true, cancelarExportacao: true },
      );
    }, 300);

    return () => clearTimeout(timer);
  }, [atualizarSearch, buscaDigitada, contextoBusca, search.busca]);

  const empresaEstadoRef = useRef({ inicializada: false, id: empresaId });
  const mudouEmpresa =
    !empresaCarregando &&
    empresaEstadoRef.current.inicializada &&
    empresaEstadoRef.current.id !== empresaId &&
    !(empresaEstadoRef.current.id === null && empresaId && empresas.length === 1);

  useEffect(() => {
    if (empresaCarregando) return;

    const anterior = empresaEstadoRef.current;
    if (!anterior.inicializada) {
      empresaEstadoRef.current = { inicializada: true, id: empresaId };
      return;
    }

    if (anterior.id === empresaId) return;

    const selecaoInicialUnica = anterior.id === null && empresaId && empresas.length === 1;
    empresaEstadoRef.current = { inicializada: true, id: empresaId };

    if (selecaoInicialUnica) return;

    cancelarExportacao();
    if (search.page !== 1) {
      atualizarSearch({ page: 1 }, { replace: true });
    }
  }, [
    atualizarSearch,
    cancelarExportacao,
    empresaCarregando,
    empresaId,
    empresas.length,
    search.page,
  ]);

  useEffect(() => {
    const operacao = exportacaoAtivaRef.current;
    if (operacao && operacao.contexto !== exportContexto) cancelarExportacao();
  }, [cancelarExportacao, exportContexto]);

  useEffect(
    () => () => {
      cancelarExportacao(false);
    },
    [cancelarExportacao],
  );

  const paginaConsulta = mudouEmpresa ? 1 : search.page;
  const consulta = {
    busca: search.busca,
    categoria: search.categoria === "__all" ? null : search.categoria,
    status: search.status,
    ordemCodigo: search.ordemCodigo,
    page: paginaConsulta,
    pageSize: search.pageSize,
  };

  const lista = useProdutosEstoque(consulta);
  const resumo = useResumoEstoque();
  const categoriasQuery = useCategoriasProdutos();

  const pagina = empresaId ? lista.data : undefined;
  const produtos = pagina?.items ?? [];
  const produtoIds = useMemo(() => produtos.map((produto) => produto.id), [produtos]);
  const giroQuery = useGiroProdutosEstoque(produtoIds);
  const giroMap = useMemo(
    () => new Map((giroQuery.data ?? []).map((giro) => [giro.produtoId, giro.quantidadeVendida])),
    [giroQuery.data],
  );
  const giroStatus = giroQuery.isError
    ? "error"
    : giroQuery.isSuccess
      ? "success"
      : "loading";

  const categorias = categoriasQuery.data ?? [];
  const categoriasParaFiltro = useMemo(() => {
    if (search.categoria !== "__all" && !categorias.includes(search.categoria)) {
      return [search.categoria, ...categorias];
    }
    return categorias;
  }, [categorias, search.categoria]);

  const detalhes = useState<ProdutoFull | null>(null);
  const [produtoDetalhado, setProdutoDetalhado] = detalhes;
  const detalheDaEmpresa = produtoDetalhado?.empresa_id === empresaId ? produtoDetalhado : null;

  const onDelete = async (produto: ProdutoFull) => {
    if (!empresaId) {
      toast.error("Nenhuma empresa selecionada.");
      return;
    }

    try {
      await excluirProduto(produto.id, empresaId);
      toast.success("Produto excluído");
      await queryClient.invalidateQueries({ queryKey: queryKeys.produtos.all });
    } catch (erro) {
      toast.error(erro instanceof Error ? erro.message : "Erro ao excluir produto");
    }
  };

  const onExport = async () => {
    if (
      !empresaId ||
      buscaDigitada !== search.busca ||
      exportacaoAtivaRef.current
    ) {
      return;
    }

    const contexto = exportContexto;
    const controller = new AbortController();
    const operacao = { controller, contexto };
    exportacaoAtivaRef.current = operacao;
    setExportando(true);

    try {
      const linhas = await prepararLinhasExportacaoEstoque(
        {
          empresaId,
          busca: search.busca,
          categoria: search.categoria === "__all" ? null : search.categoria,
          status: search.status,
          ordemCodigo: search.ordemCodigo,
        },
        controller.signal,
      );

      const operacaoValida =
        exportacaoAtivaRef.current === operacao &&
        !controller.signal.aborted &&
        exportContextoRef.current === contexto &&
        buscaDigitadaRef.current === search.busca;
      if (!operacaoValida) return;

      if (linhas.length === 0) {
        toast.info("Não existem registros para exportar.");
        return;
      }

      exportToXlsx(`estoque_${todayISO()}`, { Estoque: linhas });
    } catch (erro) {
      const operacaoAtual = exportacaoAtivaRef.current === operacao;
      const cancelamentoEsperado =
        controller.signal.aborted ||
        (erro instanceof Error && erro.name === "AbortError");
      if (!operacaoAtual || cancelamentoEsperado) return;

      toast.error(
        erro instanceof Error ? erro.message : "Erro ao exportar estoque.",
      );
    } finally {
      if (exportacaoAtivaRef.current === operacao) {
        exportacaoAtivaRef.current = null;
        setExportando(false);
      }
    }
  };

  const pageAtual = pagina?.page ?? paginaConsulta;
  const totalPaginas = pagina?.totalPages ?? 1;
  const totalRegistros = pagina?.total ?? 0;
  const primeiroRegistro = totalRegistros === 0 ? 0 : (pageAtual - 1) * (pagina?.pageSize ?? search.pageSize) + 1;
  const ultimoRegistro = Math.min(pageAtual * (pagina?.pageSize ?? search.pageSize), totalRegistros);

  useEffect(() => {
    if (
      !empresaId ||
      mudouEmpresa ||
      !lista.isSuccess ||
      !pagina ||
      pagina.page === search.page
    ) {
      return;
    }

    atualizarSearch({ page: pagina.page }, { replace: true });
  }, [atualizarSearch, empresaId, lista.isSuccess, mudouEmpresa, pagina, search.page]);

  const alterarBusca = (value: string) => {
    setBuscaDigitada(value);
    if (value !== search.busca) cancelarExportacao();
  };

  const alterarCategoria = (value: string) => {
    atualizarSearch(
      { categoria: value },
      { resetarPagina: true, cancelarExportacao: true },
    );
  };

  const alterarStatus = (value: EstoqueStatus) => {
    atualizarSearch(
      { status: value },
      { resetarPagina: true, cancelarExportacao: true },
    );
  };

  const alterarOrdem = (value: OrdemCodigo) => {
    atualizarSearch(
      { ordemCodigo: value },
      { resetarPagina: true, cancelarExportacao: true },
    );
  };

  const alterarTamanhoPagina = (value: string) => {
    const tamanho = Number(value);
    if (tamanho === 25 || tamanho === 50 || tamanho === 100) {
      atualizarSearch(
        { pageSize: tamanho as TamanhoPagina },
        { resetarPagina: true },
      );
    }
  };

  const filtrosPadrao =
    search.busca === "" &&
    search.categoria === "__all" &&
    search.status === "todos";

  const exportacaoDesabilitada =
    !empresaId || buscaDigitada !== search.busca || exportando;

  return (
    <AppShell
      title="Produtos & Estoque"
      subtitle="Cadastro, controle e alertas"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void onExport()}
            disabled={exportacaoDesabilitada}
            aria-busy={exportando}
          >
            <Download className="mr-1 h-4 w-4" />
            {exportando ? "Exportando..." : "Exportar"}
          </Button>
          <ProdutoDialog />
        </div>
      }
    >
      {empresaCarregando ? (
        <div role="status" className="py-8 text-sm text-muted-foreground">
          Carregando empresa...
        </div>
      ) : !empresaId ? (
        <EmptyState
          title="Nenhuma empresa ativa"
          description="Selecione uma empresa para consultar o estoque."
        />
      ) : (
        <>
          {resumo.isError && (
            <AvisoConsulta
              mensagem="Não foi possível carregar os indicadores do estoque."
              onRetry={resumo.refetch}
            />
          )}

          {resumo.data ? (
            <>
              <EstoqueResumo
                totalProdutos={resumo.data.totalProdutos}
                total={resumo.data.totalUnidades}
                zerados={resumo.data.skusZerados}
                baixo={resumo.data.skusBaixos}
                valorEstoque={resumo.data.valorTotalEstoque}
                status={search.status}
                onStatusChange={alterarStatus}
              />
              {resumo.isFetching && !resumo.isError && (
                <p role="status" className="mt-1 text-xs text-muted-foreground">
                  Atualizando indicadores...
                </p>
              )}
            </>
          ) : resumo.isPending ? (
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Carregando indicadores">
              {Array.from({ length: 4 }, (_, indice) => (
                <Skeleton key={indice} className="h-28 rounded-xl" />
              ))}
            </div>
          ) : null}

          <Section
            className="mt-6"
            title="Produtos"
            description={
              pagina
                ? `${totalRegistros} produto${totalRegistros === 1 ? "" : "s"} encontrado${totalRegistros === 1 ? "" : "s"}`
                : "Consulta de produtos por página"
            }
            actions={
              <EstoqueFiltros
                busca={buscaDigitada}
                categoria={search.categoria}
                status={search.status}
                categorias={categoriasParaFiltro}
                ordemCodigo={search.ordemCodigo}
                onBuscaChange={alterarBusca}
                onCategoriaChange={alterarCategoria}
                onStatusChange={alterarStatus}
                onOrdemCodigoChange={alterarOrdem}
              />
            }
          >
            {categoriasQuery.isError && (
              <AvisoConsulta
                mensagem="Não foi possível carregar as categorias. O filtro selecionado foi mantido."
                onRetry={categoriasQuery.refetch}
              />
            )}
            {categoriasQuery.isPending && !categoriasQuery.data && (
              <p role="status" className="mb-3 text-xs text-muted-foreground">
                Carregando categorias...
              </p>
            )}

            {lista.isError && (
              <AvisoConsulta
                mensagem={
                  pagina
                    ? "Falha ao atualizar a lista. Os dados desta consulta foram mantidos."
                    : "Não foi possível carregar os produtos do estoque."
                }
                onRetry={lista.refetch}
              />
            )}

            {lista.isPending && !pagina ? (
              <div role="status" aria-label="Carregando produtos" className="space-y-2 py-4">
                {Array.from({ length: 5 }, (_, indice) => (
                  <Skeleton key={indice} className="h-12 w-full" />
                ))}
              </div>
            ) : pagina ? (
              <>
                {lista.isFetching && !lista.isError && (
                  <p role="status" className="mb-2 text-xs text-muted-foreground">
                    Atualizando produtos...
                  </p>
                )}

                {giroQuery.isError && produtos.length > 0 && (
                  <AvisoConsulta
                    mensagem="Não foi possível carregar o giro. A lista de produtos continua disponível."
                    onRetry={giroQuery.refetch}
                  />
                )}
                {giroQuery.isPending && produtos.length > 0 && (
                  <p role="status" className="mb-2 text-xs text-muted-foreground">
                    Carregando giro dos produtos...
                  </p>
                )}
                {giroQuery.isFetching && giroQuery.isSuccess && produtos.length > 0 && (
                  <p role="status" className="mb-2 text-xs text-muted-foreground">
                    Atualizando giro...
                  </p>
                )}

                {totalRegistros === 0 ? (
                  <EmptyState
                    title={filtrosPadrao ? "Nenhum produto cadastrado" : "Nenhum produto encontrado"}
                    description={
                      filtrosPadrao
                        ? "Clique em ‘Novo Produto’ para cadastrar o primeiro item."
                        : "Nenhum produto corresponde aos filtros selecionados."
                    }
                    action={filtrosPadrao ? <ProdutoDialog /> : undefined}
                  />
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <TabelaProdutos
                        produtos={produtos}
                        giroMap={giroMap}
                        giroStatus={giroStatus}
                        onDetalhes={setProdutoDetalhado}
                        onExcluir={onDelete}
                      />
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm text-muted-foreground" aria-live="polite">
                        Mostrando {primeiroRegistro}–{ultimoRegistro} de {totalRegistros}
                      </p>

                      <div className="flex flex-wrap items-center gap-3">
                        <Select
                          value={String(search.pageSize)}
                          onValueChange={alterarTamanhoPagina}
                        >
                          <SelectTrigger className="w-40 shrink-0" aria-label="Itens por página">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="25">25 por página</SelectItem>
                            <SelectItem value="50">50 por página</SelectItem>
                            <SelectItem value="100">100 por página</SelectItem>
                          </SelectContent>
                        </Select>

                        <Pagination aria-label="Paginação dos produtos" className="mx-0 w-full min-w-0 sm:w-auto">
                          <PaginationContent className="flex-wrap justify-center">
                            <PaginationItem>
                              <PaginationLink
                                href="#"
                                size="default"
                                className="gap-1 pl-2.5"
                                aria-label="Ir para a página anterior"
                                aria-disabled={!pagina || pageAtual <= 1 || lista.isFetching}
                                onClick={(event) => {
                                  event.preventDefault();
                                  if (pagina && pageAtual > 1 && !lista.isFetching) {
                                    atualizarSearch({ page: pageAtual - 1 });
                                  }
                                }}
                              >
                                <ChevronLeft className="h-4 w-4" />
                                <span>Anterior</span>
                              </PaginationLink>
                            </PaginationItem>
                            <PaginationItem>
                              <span className="px-2 text-sm" aria-current="page">
                                Página {pageAtual} de {totalPaginas}
                              </span>
                            </PaginationItem>
                            <PaginationItem>
                              <PaginationLink
                                href="#"
                                size="default"
                                className="gap-1 pr-2.5"
                                aria-label="Ir para a próxima página"
                                aria-disabled={!pagina || pageAtual >= totalPaginas || lista.isFetching}
                                onClick={(event) => {
                                  event.preventDefault();
                                  if (pagina && pageAtual < totalPaginas && !lista.isFetching) {
                                    atualizarSearch({ page: pageAtual + 1 });
                                  }
                                }}
                              >
                                <span>Próxima</span>
                                <ChevronRight className="h-4 w-4" />
                              </PaginationLink>
                            </PaginationItem>
                          </PaginationContent>
                        </Pagination>
                      </div>
                    </div>
                  </>
                )}
              </>
            ) : lista.isError ? null : (
              <div role="status" className="py-8 text-sm text-muted-foreground">
                Aguardando a lista de produtos...
              </div>
            )}
          </Section>

          <DetalhesProduto
            produto={detalheDaEmpresa}
            open={!!detalheDaEmpresa}
            onOpenChange={(open) => {
              if (!open) setProdutoDetalhado(null);
            }}
          />
        </>
      )}
    </AppShell>
  );
}
