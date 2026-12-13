import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Children, type ReactNode } from "react";

import type { ProdutoFull } from "@/integrations/supabase/produtos-extra";
import { TabelaProdutos } from "@/components/estoque/TabelaProdutos";

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
}));

vi.mock("@/components/ui/badge", () => ({
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({ children }: { children: ReactNode }) => <>{children}</>,
  AlertDialogTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  AlertDialogContent: () => null,
  AlertDialogAction: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  AlertDialogCancel: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  AlertDialogDescription: ({ children }: { children: ReactNode }) => <p>{children}</p>,
  AlertDialogFooter: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AlertDialogHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AlertDialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

vi.mock("@/components/produtos/ProdutoDialog", () => ({
  ProdutoDialog: () => null,
}));

vi.mock("@/components/ui/table", () => ({
  Table: ({ children }: { children: ReactNode }) => <table>{children}</table>,
  TableHeader: ({ children }: { children: ReactNode }) => <thead>{children}</thead>,
  TableBody: ({ children }: { children: ReactNode }) => {
    const quantidade = Children.count(children);
    return (
      <tbody>
        {quantidade > 10 ? (
          <tr><td data-testid="produtos-renderizados">{quantidade}</td></tr>
        ) : children}
      </tbody>
    );
  },
  TableRow: ({ children }: { children: ReactNode }) => <tr>{children}</tr>,
  TableHead: ({ children }: { children: ReactNode }) => <th>{children}</th>,
  TableCell: ({ children, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) => (
    <td {...props}>{children}</td>
  ),
}));

function criarProduto(
  id: string,
  overrides: Partial<ProdutoFull> = {},
): ProdutoFull {
  return {
    id,
    empresa_id: "empresa-1",
    codigo: id,
    descricao: `Produto ${id}`,
    estoque_atual: 5,
    estoque_minimo: 2,
    created_at: "2026-09-01T10:00:00Z",
    updated_at: "2026-09-01T10:00:00Z",
    nome: null,
    categoria: null,
    marca: null,
    unidade: "UN",
    custo_compra: 10,
    preco_venda: 20,
    fornecedor: null,
    observacoes: null,
    ativo: true,
    ...overrides,
  };
}

afterEach(cleanup);

describe("TabelaProdutos", () => {
  it("renderiza todos os produtos recebidos sem corte local", () => {
    const produtos = Array.from({ length: 301 }, (_, indice) =>
      criarProduto(`produto-${indice}`),
    );

    render(
      <TabelaProdutos
        produtos={produtos}
        giroMap={new Map()}
        giroStatus="success"
        onDetalhes={vi.fn()}
        onExcluir={vi.fn()}
      />,
    );

    expect(screen.getByTestId("produtos-renderizados")).toHaveTextContent("301");
    expect(screen.queryByText(/Mostrando 300/)).not.toBeInTheDocument();
  });

  it.each([
    ["loading", "Carregando giro"],
    ["error", "Giro indisponível"],
  ] as const)("não representa giro %s como zero", (giroStatus, label) => {
    render(
      <TabelaProdutos
        produtos={[criarProduto("produto-a")]}
        giroMap={new Map()}
        giroStatus={giroStatus}
        onDetalhes={vi.fn()}
        onExcluir={vi.fn()}
      />,
    );

    expect(screen.getByLabelText(label)).toHaveTextContent("—");
  });

  it("exibe zero para ID ausente somente após sucesso e mantém inatividade separada da classificação", () => {
    const inativo = criarProduto("produto-inativo", {
      estoque_atual: 0,
      ativo: false,
    });

    render(
      <TabelaProdutos
        produtos={[inativo]}
        giroMap={new Map()}
        giroStatus="success"
        onDetalhes={vi.fn()}
        onExcluir={vi.fn()}
      />,
    );

    const linha = screen.getAllByRole("row")[1];
    expect(linha.querySelectorAll("td")[6]).toHaveTextContent("0");
    expect(screen.getByText("Zerado")).toBeInTheDocument();
    expect(screen.getByText("Inativo")).toBeInTheDocument();
  });
});
