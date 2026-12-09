import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromMock, rpcMock } = vi.hoisted(() => ({
    fromMock: vi.fn(),
    rpcMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
    supabase: {
        from: fromMock,
        rpc: rpcMock,
    },
}));

import {
    excluirProduto,
  listarCategoriasProdutos,
    listarProdutos,
  listarProdutosEstoque,
  obterResumoEstoque,
    salvarProduto,
} from "@/service/produto.service";

describe("produto.service", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe("listarProdutosEstoque", () => {
        const consulta = {
            empresaId: "empresa-1",
            busca: "  Café_%  ",
            categoria: "Bebidas",
            status: "baixo" as const,
            ordemCodigo: "codigo-desc" as const,
            page: 9,
            pageSize: 500,
        };

        it("envia os filtros sem normalizar e mapeia a página retornada", async () => {
            const produto = { id: "produto-1", descricao: "Café" };
            rpcMock.mockResolvedValue({
                data: [{ items: [produto], total: 501, page: 2, page_size: 500, total_pages: 2 }],
                error: null,
            });

            const resultado = await listarProdutosEstoque(consulta);

            expect(rpcMock).toHaveBeenCalledWith("listar_produtos_estoque", {
                p_empresa_id: "empresa-1",
                p_busca: "  Café_%  ",
                p_categoria: "Bebidas",
                p_status: "baixo",
                p_ordem_codigo: "codigo-desc",
                p_page: 9,
                p_page_size: 500,
            });
            expect(resultado).toEqual({
                items: [produto], total: 501, page: 2, pageSize: 500, totalPages: 2,
            });
        });

        it("omite categoria ausente ou sentinela da interface", async () => {
            rpcMock.mockResolvedValue({
                data: [{ items: [], total: 0, page: 1, page_size: 50, total_pages: 1 }],
                error: null,
            });

            await listarProdutosEstoque({ ...consulta, categoria: "__all" });

            expect(rpcMock.mock.calls[0][1]).not.toHaveProperty("p_categoria");
            expect(rpcMock.mock.calls[0][1].p_busca).toBe(consulta.busca);
        });

        it("omite p_categoria quando categoria é null", async () => {
            rpcMock.mockResolvedValue({
                data: [{ items: [], total: 0, page: 1, page_size: 50, total_pages: 1 }],
                error: null,
            });

            await listarProdutosEstoque({ ...consulta, categoria: null });

            expect(rpcMock.mock.calls[0][1]).not.toHaveProperty("p_categoria");
        });

        it("aceita página vazia válida e rejeita resposta ausente ou items inválido", async () => {
            rpcMock.mockResolvedValueOnce({
                data: [{ items: [], total: 0, page: 1, page_size: 50, total_pages: 1 }],
                error: null,
            });
            await expect(listarProdutosEstoque(consulta)).resolves.toMatchObject({ items: [], total: 0 });

            rpcMock.mockResolvedValueOnce({ data: [], error: null });
            await expect(listarProdutosEstoque(consulta)).rejects.toThrow("Resposta vazia");

            rpcMock.mockResolvedValueOnce({
                data: [{ items: null, total: 0, page: 1, page_size: 50, total_pages: 1 }],
                error: null,
            });
            await expect(listarProdutosEstoque(consulta)).rejects.toThrow("items");
        });

        it("propaga erro e rejeita metadados numericamente inválidos", async () => {
            const erro = new Error("Falha na RPC");
            rpcMock.mockResolvedValueOnce({ data: null, error: erro });
            await expect(listarProdutosEstoque(consulta)).rejects.toBe(erro);

            rpcMock.mockResolvedValueOnce({
                data: [{ items: [], total: "0", page: 1, page_size: 50, total_pages: 1 }],
                error: null,
            });
            await expect(listarProdutosEstoque(consulta)).rejects.toThrow("total");
        });
    });

    describe("obterResumoEstoque", () => {
        it("mapeia os cinco indicadores sem perder zero ou valores negativos", async () => {
            rpcMock.mockResolvedValue({
                data: [{ total_produtos: 0, total_unidades: -2, valor_total_estoque: -50, skus_zerados: 0, skus_baixos: 3 }],
                error: null,
            });

            await expect(obterResumoEstoque("empresa-2")).resolves.toEqual({
                totalProdutos: 0,
                totalUnidades: -2,
                valorTotalEstoque: -50,
                skusZerados: 0,
                skusBaixos: 3,
            });
            expect(rpcMock).toHaveBeenCalledWith("resumo_estoque", { p_empresa_id: "empresa-2" });
        });

        it("rejeita ausência de linha e propaga erro", async () => {
            rpcMock.mockResolvedValueOnce({ data: [], error: null });
            await expect(obterResumoEstoque("empresa-1")).rejects.toThrow("Resposta vazia");
            const erro = new Error("Falha resumo");
            rpcMock.mockResolvedValueOnce({ data: null, error: erro });
            await expect(obterResumoEstoque("empresa-1")).rejects.toBe(erro);
        });
    });

    describe("listarCategoriasProdutos", () => {
        it("retorna categorias na ordem da RPC e aceita lista vazia", async () => {
            rpcMock.mockResolvedValueOnce({ data: [{ categoria: "A" }, { categoria: "B" }], error: null });
            await expect(listarCategoriasProdutos("empresa-1")).resolves.toEqual(["A", "B"]);
            expect(rpcMock).toHaveBeenLastCalledWith("listar_categorias_produtos", { p_empresa_id: "empresa-1" });
            rpcMock.mockResolvedValueOnce({ data: [], error: null });
            await expect(listarCategoriasProdutos("empresa-1")).resolves.toEqual([]);
        });

        it("propaga erro", async () => {
            const erro = new Error("Falha categorias");
            rpcMock.mockResolvedValue({ data: null, error: erro });
            await expect(listarCategoriasProdutos("empresa-1")).rejects.toBe(erro);
        });
    });

    describe("listarProdutos", () => {
        it("lista somente os produtos da empresa informada", async () => {
            const produtos = [
                {
                    id: "produto-1",
                    empresa_id: "empresa-1",
                    descricao: "Produto A",
                },
            ];

            const orderMock = vi.fn().mockResolvedValue({
                data: produtos,
                error: null,
            });

            const eqMock = vi.fn().mockReturnValue({
                order: orderMock,
            });

            const selectMock = vi.fn().mockReturnValue({
                eq: eqMock,
            });

            fromMock.mockReturnValue({
                select: selectMock,
            });

            const resultado = await listarProdutos("empresa-1");

            expect(fromMock).toHaveBeenCalledWith("produtos");
            expect(selectMock).toHaveBeenCalledWith("*");
            expect(eqMock).toHaveBeenCalledWith(
                "empresa_id",
                "empresa-1",
            );
            expect(orderMock).toHaveBeenCalledWith("descricao");

            expect(resultado).toEqual(produtos);
        });

        it("retorna lista vazia quando o Supabase retorna data nulo", async () => {
            const orderMock = vi.fn().mockResolvedValue({
                data: null,
                error: null,
            });

            const eqMock = vi.fn().mockReturnValue({
                order: orderMock,
            });

            const selectMock = vi.fn().mockReturnValue({
                eq: eqMock,
            });

            fromMock.mockReturnValue({
                select: selectMock,
            });

            const resultado = await listarProdutos("empresa-1");

            expect(resultado).toEqual([]);
        });

        it("propaga erro ao falhar ao listar produtos", async () => {
            const erro = new Error("Erro ao listar produtos");

            const orderMock = vi.fn().mockResolvedValue({
                data: null,
                error: erro,
            });

            const eqMock = vi.fn().mockReturnValue({
                order: orderMock,
            });

            const selectMock = vi.fn().mockReturnValue({
                eq: eqMock,
            });

            fromMock.mockReturnValue({
                select: selectMock,
            });

            await expect(
                listarProdutos("empresa-1"),
            ).rejects.toBe(erro);
        });
    });

    describe("excluirProduto", () => {
        it("exclui o produto somente dentro da empresa informada", async () => {
            const eqEmpresaMock = vi.fn().mockResolvedValue({
                error: null,
            });

            const eqIdMock = vi.fn().mockReturnValue({
                eq: eqEmpresaMock,
            });

            const deleteMock = vi.fn().mockReturnValue({
                eq: eqIdMock,
            });

            fromMock.mockReturnValue({
                delete: deleteMock,
            });

            await excluirProduto(
                "produto-1",
                "empresa-1",
            );

            expect(fromMock).toHaveBeenCalledWith("produtos");
            expect(deleteMock).toHaveBeenCalledTimes(1);
            expect(eqIdMock).toHaveBeenCalledWith(
                "id",
                "produto-1",
            );
            expect(eqEmpresaMock).toHaveBeenCalledWith(
                "empresa_id",
                "empresa-1",
            );
        });

        it("propaga erro ao excluir produto", async () => {
            const erro = new Error("Erro ao excluir produto");

            const eqEmpresaMock = vi.fn().mockResolvedValue({
                error: erro,
            });

            const eqIdMock = vi.fn().mockReturnValue({
                eq: eqEmpresaMock,
            });

            const deleteMock = vi.fn().mockReturnValue({
                eq: eqIdMock,
            });

            fromMock.mockReturnValue({
                delete: deleteMock,
            });

            await expect(
                excluirProduto(
                    "produto-1",
                    "empresa-1",
                ),
            ).rejects.toBe(erro);
        });
    });

    describe("salvarProduto", () => {
        it("atualiza o produto pelo id e pela empresa", async () => {
            const payload = {
                descricao: "Produto atualizado",
                preco_venda: 100,
            } as Parameters<typeof salvarProduto>[0];

            const eqEmpresaMock = vi.fn().mockResolvedValue({
                error: null,
            });

            const eqIdMock = vi.fn().mockReturnValue({
                eq: eqEmpresaMock,
            });

            const updateMock = vi.fn().mockReturnValue({
                eq: eqIdMock,
            });

            fromMock.mockReturnValue({
                update: updateMock,
            });

            await salvarProduto(
                payload,
                "empresa-1",
                "produto-1",
            );

            expect(fromMock).toHaveBeenCalledWith("produtos");
            expect(updateMock).toHaveBeenCalledWith(payload);
            expect(eqIdMock).toHaveBeenCalledWith(
                "id",
                "produto-1",
            );
            expect(eqEmpresaMock).toHaveBeenCalledWith(
                "empresa_id",
                "empresa-1",
            );
        });

        it("propaga erro ao atualizar produto", async () => {
            const erro = new Error("Erro ao atualizar produto");

            const payload = {
                descricao: "Produto atualizado",
            } as Parameters<typeof salvarProduto>[0];

            const eqEmpresaMock = vi.fn().mockResolvedValue({
                error: erro,
            });

            const eqIdMock = vi.fn().mockReturnValue({
                eq: eqEmpresaMock,
            });

            const updateMock = vi.fn().mockReturnValue({
                eq: eqIdMock,
            });

            fromMock.mockReturnValue({
                update: updateMock,
            });

            await expect(
                salvarProduto(
                    payload,
                    "empresa-1",
                    "produto-1",
                ),
            ).rejects.toBe(erro);
        });

        it("cria produto vinculado à empresa informada", async () => {
            const payload = {
                codigo: "PROD-001",
                descricao: "Produto novo",
            } as Parameters<typeof salvarProduto>[0];

            const insertMock = vi.fn().mockResolvedValue({
                error: null,
            });

            fromMock.mockReturnValue({
                insert: insertMock,
            });

            await salvarProduto(
                payload,
                "empresa-1",
            );

            expect(fromMock).toHaveBeenCalledWith("produtos");
            expect(insertMock).toHaveBeenCalledWith({
                ...payload,
                empresa_id: "empresa-1",
            });
        });

        it("usa a empresa recebida mesmo que o payload contenha outro empresa_id", async () => {
            const payload = {
                codigo: "PROD-001",
                descricao: "Produto novo",
                empresa_id: "empresa-incorreta",
            } as Parameters<typeof salvarProduto>[0];

            const insertMock = vi.fn().mockResolvedValue({
                error: null,
            });

            fromMock.mockReturnValue({
                insert: insertMock,
            });

            await salvarProduto(
                payload,
                "empresa-correta",
            );

            expect(insertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    empresa_id: "empresa-correta",
                }),
            );
        });

        it("propaga erro ao criar produto", async () => {
            const erro = new Error("Erro ao criar produto");

            const payload = {
                codigo: "PROD-001",
                descricao: "Produto novo",
            } as Parameters<typeof salvarProduto>[0];

            const insertMock = vi.fn().mockResolvedValue({
                error: erro,
            });

            fromMock.mockReturnValue({
                insert: insertMock,
            });

            await expect(
                salvarProduto(
                    payload,
                    "empresa-1",
                ),
            ).rejects.toBe(erro);
        });
    });
});
