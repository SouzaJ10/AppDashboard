import { createFileRoute, Link } from "@tanstack/react-router";

import { AppShell } from "@/components/layout/AppShell";
import { EmptyState } from "@/components/dashboard/KpiCard";
import { DashboardKPIs } from "@/components/dashboard/DashboardKPIs";
import { DashboardCharts } from "@/components/dashboard/DashboardCharts";
import { Button } from "@/components/ui/button";

import { useDashboard } from "@/hooks/useDashboard";
import { useDashboardMetrics } from "@/hooks/useDashboardMetrics";
import { useResumoEstoque } from "@/hooks/useEstoque";
import { useRealtime } from "@/hooks/useRealtime";
import { useEmpresa } from "@/contexts/EmpresaContext";

export const Route = createFileRoute("/_authenticated/dashboard")({
  component: DashboardPage,
});

function DashboardPage() {
  useRealtime([
    "vendas",
    "compras",
    "movimentacoes",
    "produtos",
    "despesas",
  ]);
  const { empresaId, isLoading: empresaCarregando } = useEmpresa();
  const resumoEstoque = useResumoEstoque();

  const {
    vendas,
    compras,
    movimentacoes: mov,
    despesas,
    loading,
  } = useDashboard();

  const {
    k,
    monthly,
    fluxo,
  } = useDashboardMetrics({
    vendas,
    compras,
    despesas,
    movimentacoes: mov,
  });

  const empty =
    !loading &&
    resumoEstoque.isSuccess &&
    vendas.length === 0 &&
    mov.length === 0 &&
    resumoEstoque.data?.totalProdutos === 0;

  return (
    <AppShell
      title="Dashboard Executivo"
      subtitle="Visão financeira, operacional e de estoque em tempo real"
    >
      {empresaCarregando ? (
        <p role="status" className="text-sm text-muted-foreground">Carregando empresa...</p>
      ) : !empresaId ? (
        <EmptyState title="Nenhuma empresa ativa" description="Selecione uma empresa para consultar o Dashboard." />
      ) : (
        <>
          {empty && (
            <div className="mb-6">
              <EmptyState
                title="Nenhum dado importado ainda"
                description="Importe sua planilha Excel para popular o sistema com produtos, vendas, compras e movimentações."
                action={
                  <Button asChild>
                    <Link to="/importar">Importar planilha</Link>
                  </Button>
                }
              />
            </div>
          )}
          {resumoEstoque.isPending && !resumoEstoque.isError && (
            <p role="status" className="mb-2 text-xs text-muted-foreground">Carregando indicadores de estoque...</p>
          )}
          {resumoEstoque.isError && (
            <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
              <span>
                {resumoEstoque.data
                  ? resumoEstoque.isFetching
                    ? "Tentando atualizar os indicadores de estoque. Exibindo os últimos dados disponíveis."
                    : "Não foi possível atualizar os indicadores de estoque. Exibindo os últimos dados disponíveis."
                  : "Não foi possível carregar os indicadores de estoque."}
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => void resumoEstoque.refetch()}>
                Tentar novamente
              </Button>
            </div>
          )}
          {resumoEstoque.isFetching && resumoEstoque.data && !resumoEstoque.isError && (
            <p role="status" className="mb-2 text-xs text-muted-foreground">Atualizando indicadores de estoque...</p>
          )}
          <DashboardKPIs
            k={k}
            totalVendas={vendas.length}
            estoque={resumoEstoque.data}
            estoqueCarregando={resumoEstoque.isPending && !resumoEstoque.isError}
          />

          {!empty && (
            <div className="mt-10">
              <DashboardCharts monthly={monthly} fluxo={fluxo} />
            </div>
          )}
        </>
      )}
    </AppShell>
  );
}
