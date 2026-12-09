import { describe, expect, it } from "vitest";

import {
    normalizarIdsGiroEstoque,
    queryKeys,
} from "@/constants/queryKeys";

const consultaEstoque = {
    busca: "",
    categoria: null,
    status: "todos" as const,
    ordemCodigo: "codigo-asc" as const,
    page: 1,
    pageSize: 50,
};

describe("queryKeys multiempresa", () => {
    it("separa vendas por empresa", () => {
        expect(
            queryKeys.vendas.empresa("empresa-a"),
        ).toEqual(["vendas", "empresa-a"]);

        expect(
            queryKeys.vendas.empresa("empresa-a"),
        ).not.toEqual(
            queryKeys.vendas.empresa("empresa-b"),
        );
    });

    it("separa produtos por empresa", () => {
        expect(
            queryKeys.produtos.listaEmpresa(
                "empresa-a",
            ),
        ).toEqual([
            "produtos",
            "empresa-a",
            "lista",
        ]);

        expect(
            queryKeys.produtos.listaEmpresa(
                "empresa-a",
            ),
        ).not.toEqual(
            queryKeys.produtos.listaEmpresa(
                "empresa-b",
            ),
        );
    });

    it("separa movimentações por empresa", () => {
        expect(
            queryKeys.movimentacoes.empresa(
                "empresa-a",
            ),
        ).not.toEqual(
            queryKeys.movimentacoes.empresa(
                "empresa-b",
            ),
        );
    });

    it("separa compras por empresa", () => {
        expect(
            queryKeys.compras.empresa("empresa-a"),
        ).not.toEqual(
            queryKeys.compras.empresa("empresa-b"),
        );
    });

    it("separa despesas por empresa", () => {
        expect(
            queryKeys.despesas.empresa("empresa-a"),
        ).not.toEqual(
            queryKeys.despesas.empresa("empresa-b"),
        );
    });

    it("separa categorias por empresa", () => {
        expect(
            queryKeys.categoriasDespesa.empresa(
                "empresa-a",
            ),
        ).not.toEqual(
            queryKeys.categoriasDespesa.empresa(
                "empresa-b",
            ),
        );
    });

    it("separa a lista de empresas por usuário", () => {
        expect(
            queryKeys.empresas.usuario("usuario-a"),
        ).toEqual([
            "empresas",
            "usuario",
            "usuario-a",
        ]);

        expect(
            queryKeys.empresas.usuario("usuario-a"),
        ).not.toEqual(
            queryKeys.empresas.usuario("usuario-b"),
        );
    });

    it("mantém as raízes de invalidação independentes", () => {
        expect(queryKeys.vendas.all).toEqual([
            "vendas",
        ]);

        expect(queryKeys.compras.all).toEqual([
            "compras",
        ]);

        expect(queryKeys.despesas.all).toEqual([
            "despesas",
        ]);

        expect(queryKeys.movimentacoes.all).toEqual([
            "movimentacoes",
        ]);

        expect(queryKeys.produtos.all).toEqual([
            "produtos",
        ]);
    });
});

describe("queryKeys de Estoque paginado", () => {
    it("cria as quatro estruturas aprovadas", () => {
        expect(
            queryKeys.produtos.estoque.lista(
                "empresa-a",
                consultaEstoque,
            ),
        ).toEqual([
            "produtos",
            "empresa-a",
            "estoque",
            "lista",
            {
                busca: "",
                categoria: null,
                status: "todos",
                ordemCodigo: "codigo-asc",
                page: 1,
                pageSize: 50,
            },
        ]);

        expect(
            queryKeys.produtos.estoque.resumo("empresa-a"),
        ).toEqual([
            "produtos",
            "empresa-a",
            "estoque",
            "resumo",
        ]);

        expect(
            queryKeys.produtos.estoque.categorias("empresa-a"),
        ).toEqual([
            "produtos",
            "empresa-a",
            "estoque",
            "categorias",
        ]);

        expect(
            queryKeys.vendas.giroProdutosEstoque(
                "empresa-a",
                ["produto-a", "produto-b"],
            ),
        ).toEqual([
            "vendas",
            "empresa-a",
            "giro-produtos-estoque",
            ["produto-a", "produto-b"],
        ]);
    });

    it("separa empresa, tipo de consulta e consultas legadas", () => {
        const lista = queryKeys.produtos.estoque.lista(
            "empresa-a",
            consultaEstoque,
        );

        expect(lista).not.toEqual(
            queryKeys.produtos.estoque.lista(
                "empresa-b",
                consultaEstoque,
            ),
        );
        expect(lista).not.toEqual(
            queryKeys.produtos.estoque.resumo("empresa-a"),
        );
        expect(lista).not.toEqual(
            queryKeys.produtos.estoque.categorias("empresa-a"),
        );
        expect(
            queryKeys.produtos.estoque.resumo("empresa-a"),
        ).not.toEqual(
            queryKeys.produtos.estoque.categorias("empresa-a"),
        );
        expect(
            queryKeys.vendas.giroProdutosEstoque(
                "empresa-a",
                ["produto-a"],
            ),
        ).not.toEqual(
            queryKeys.produtos.giroEmpresa("empresa-a"),
        );
        expect(lista).not.toEqual(
            queryKeys.produtos.listaEmpresa("empresa-a"),
        );
    });

    it("distingue todos os parâmetros que alteram a lista", () => {
        const chaveBase = queryKeys.produtos.estoque.lista(
            "empresa-a",
            consultaEstoque,
        );
        const variacoes = [
            { ...consultaEstoque, busca: "camisa" },
            { ...consultaEstoque, categoria: "camisas" },
            { ...consultaEstoque, status: "baixo" as const },
            { ...consultaEstoque, ordemCodigo: "codigo-desc" as const },
            { ...consultaEstoque, page: 2 },
            { ...consultaEstoque, pageSize: 100 },
        ];

        for (const variacao of variacoes) {
            expect(
                queryKeys.produtos.estoque.lista(
                    "empresa-a",
                    variacao,
                ),
            ).not.toEqual(chaveBase);
        }
    });

    it("usa a mesma chave para categoria ausente, vazia ou sentinela", () => {
        const semCategoria = queryKeys.produtos.estoque.lista(
            "empresa-a",
            { ...consultaEstoque, categoria: null },
        );

        expect(
            queryKeys.produtos.estoque.lista("empresa-a", {
                ...consultaEstoque,
                categoria: "",
            }),
        ).toEqual(semCategoria);
        expect(
            queryKeys.produtos.estoque.lista("empresa-a", {
                ...consultaEstoque,
                categoria: "__all",
            }),
        ).toEqual(semCategoria);
        expect(
            queryKeys.produtos.estoque.lista("empresa-a", {
                ...consultaEstoque,
                categoria: " camisas ",
            }),
        ).not.toEqual(semCategoria);
    });

    it("normaliza conjuntos de IDs do giro sem alterar o array recebido", () => {
        const entrada = [
            "produto-b",
            "produto-a",
            "produto-a",
        ];
        const copiaOriginal = [...entrada];

        expect(normalizarIdsGiroEstoque(entrada)).toEqual([
            "produto-a",
            "produto-b",
        ]);
        expect(entrada).toEqual(copiaOriginal);
        expect(
            queryKeys.vendas.giroProdutosEstoque(
                "empresa-a",
                entrada,
            ),
        ).toEqual(
            queryKeys.vendas.giroProdutosEstoque(
                "empresa-a",
                ["produto-a", "produto-b"],
            ),
        );
        expect(
            queryKeys.vendas.giroProdutosEstoque(
                "empresa-a",
                ["produto-a", "produto-b"],
            ),
        ).not.toEqual(
            queryKeys.vendas.giroProdutosEstoque(
                "empresa-b",
                ["produto-a", "produto-b"],
            ),
        );
        expect(
            queryKeys.vendas.giroProdutosEstoque(
                "empresa-a",
                ["produto-a", "produto-c"],
            ),
        ).not.toEqual(
            queryKeys.vendas.giroProdutosEstoque(
                "empresa-a",
                ["produto-a", "produto-b"],
            ),
        );
    });
});
