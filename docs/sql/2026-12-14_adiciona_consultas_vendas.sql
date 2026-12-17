-- Fase 6.5, Vendas: contratos de leitura para histórico, análise e clientes.
-- Aplicado e homologado no ambiente Supabase conferido nas HML.10 e HML.11.B.
-- A HML.11.B confirmou a correspondência local/remota das quatro funções.
-- Não reaplicar nesse ambiente: as quatro funções já existem.
-- A homologação limita-se aos cenários e condições efetivamente verificados.
-- As funções preservam vendas históricas, seus valores armazenados e a RLS.
-- Os 25 caracteres abaixo reproduzem o conjunto removido por String.trim()
-- no JavaScript. A equivalência de lower() para todo Unicode não é garantida.
-- Consulta histórica de conferência de nomes/overloads, anterior à aplicação:
-- SELECT p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid)
-- FROM pg_catalog.pg_proc AS p
-- JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
-- WHERE n.nspname = 'public' AND p.proname IN
--   ('listar_vendas_historico', 'resumo_comercial_vendas',
--    'rankings_vendas', 'listar_clientes_vendas');

BEGIN;

-- CREATE FUNCTION falha para assinatura existente. Este bloqueio também evita
-- criar overloads com defaults que tornariam chamadas PostgREST ambíguas.
DO $preflight$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'listar_vendas_historico',
        'resumo_comercial_vendas',
        'rankings_vendas',
        'listar_clientes_vendas'
      )
  ) THEN
    RAISE EXCEPTION 'Já existe uma função de leitura de Vendas com um dos nomes propostos.'
      USING ERRCODE = '42723';
  END IF;
END;
$preflight$;

-- Busca e cliente usam a mesma expressão nas três consultas filtradas.
-- A repetição local evita criar uma função auxiliar com ACL própria.
-- p_cliente_modo: todos | sem | nome. Em nome, a chave já deve estar
-- normalizada pelo mesmo contrato usado no frontend.

-- ------------------------------------------------------------
-- Histórico paginado; a mesma consulta poderá alimentar a exportação.
-- A única instrução SELECT calcula count e items no mesmo snapshot.
-- page_size 500 permite lotes de exportação; a UI poderá oferecer 25/50/100.
-- ------------------------------------------------------------
CREATE FUNCTION public.listar_vendas_historico(
  p_empresa_id uuid,
  p_busca text DEFAULT '',
  p_cliente_modo text DEFAULT 'todos',
  p_cliente_chave text DEFAULT NULL,
  p_data_inicial date DEFAULT NULL,
  p_data_final date DEFAULT NULL,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 50
)
RETURNS TABLE (
  items jsonb,
  total bigint,
  page integer,
  page_size integer,
  total_pages bigint
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_trim_chars CONSTANT text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_busca text;
  v_cliente_chave_normalizada text;
BEGIN
  IF p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Empresa não informada.' USING ERRCODE = '22023';
  END IF;
  IF public.is_empresa_member(p_empresa_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_cliente_modo IS NULL
     OR p_cliente_modo NOT IN ('todos', 'sem', 'nome') THEN
    RAISE EXCEPTION 'Modo de cliente inválido.' USING ERRCODE = '22023';
  END IF;
  v_cliente_chave_normalizada := lower(
    btrim(COALESCE(p_cliente_chave, ''), v_trim_chars)
      COLLATE pg_catalog."default"
  );
  IF p_cliente_modo = 'nome' THEN
    IF p_cliente_chave IS NULL
       OR v_cliente_chave_normalizada = ''
       OR (p_cliente_chave COLLATE pg_catalog."C") <>
          (v_cliente_chave_normalizada COLLATE pg_catalog."C") THEN
      RAISE EXCEPTION 'Chave de cliente inválida.' USING ERRCODE = '22023';
    END IF;
  ELSIF p_cliente_chave IS NOT NULL THEN
    RAISE EXCEPTION 'Chave de cliente incompatível com o modo.'
      USING ERRCODE = '22023';
  END IF;
  IF p_page IS NULL OR p_page < 1 THEN
    RAISE EXCEPTION 'A página deve ser maior ou igual a 1.'
      USING ERRCODE = '22023';
  END IF;
  IF p_page_size IS NULL OR p_page_size < 1 OR p_page_size > 500 THEN
    RAISE EXCEPTION 'O tamanho da página deve estar entre 1 e 500.'
      USING ERRCODE = '22023';
  END IF;

  v_busca := lower(
    btrim(COALESCE(p_busca, ''), v_trim_chars)
      COLLATE pg_catalog."default"
  );

  RETURN QUERY
  WITH filtradas AS NOT MATERIALIZED (
    SELECT v.id, v.data, v.created_at
    FROM public.vendas AS v
    CROSS JOIN LATERAL (
      SELECT
        lower(btrim(COALESCE(v.descricao, ''), v_trim_chars)
          COLLATE pg_catalog."default") COLLATE pg_catalog."C" AS descricao,
        lower(btrim(COALESCE(v.codigo, ''), v_trim_chars)
          COLLATE pg_catalog."default") COLLATE pg_catalog."C" AS codigo,
        lower(btrim(COALESCE(v.cliente, ''), v_trim_chars)
          COLLATE pg_catalog."default") COLLATE pg_catalog."C" AS cliente
    ) AS texto
    WHERE v.empresa_id = p_empresa_id
      AND (p_data_inicial IS NULL OR v.data >= p_data_inicial)
      AND (p_data_final IS NULL OR v.data <= p_data_final)
      AND (
        p_cliente_modo = 'todos'
        OR (p_cliente_modo = 'sem' AND texto.cliente = '')
        OR (
          p_cliente_modo = 'nome'
          AND texto.cliente = v_cliente_chave_normalizada COLLATE pg_catalog."C"
        )
      )
      AND (
        v_busca = ''
        OR strpos(texto.descricao, v_busca COLLATE pg_catalog."C") > 0
        OR strpos(texto.codigo, v_busca COLLATE pg_catalog."C") > 0
        OR strpos(texto.cliente, v_busca COLLATE pg_catalog."C") > 0
      )
  ),
  contagem AS (
    SELECT count(*)::bigint AS total FROM filtradas
  ),
  meta AS (
    SELECT
      c.total,
      GREATEST(
        1::bigint,
        CEIL(c.total::numeric / p_page_size::numeric)::bigint
      ) AS total_pages
    FROM contagem AS c
  )
  SELECT
    COALESCE(
      jsonb_agg(
        to_jsonb(item)
        ORDER BY item.data DESC NULLS LAST,
                 item.created_at DESC NULLS LAST, item.id DESC
      ) FILTER (WHERE item.id IS NOT NULL),
      '[]'::jsonb
    ),
    m.total,
    LEAST(p_page::bigint, m.total_pages)::integer,
    p_page_size,
    m.total_pages
  FROM meta AS m
  LEFT JOIN LATERAL (
    SELECT
      v.id, v.data, v.created_at, v.codigo, v.descricao, v.cliente,
      v.quantidade, v.valor_unitario, v.preco_venda, v.custo,
      v.despesas, v.lucro, v.margem, v.observacoes
    FROM filtradas AS f
    JOIN public.vendas AS v
      ON v.id = f.id AND v.empresa_id = p_empresa_id
    ORDER BY f.data DESC NULLS LAST,
             f.created_at DESC NULLS LAST, f.id DESC
    LIMIT p_page_size
    OFFSET (
      (LEAST(p_page::bigint, m.total_pages) - 1::bigint)
      * p_page_size::bigint
    )
  ) AS item ON TRUE
  GROUP BY m.total, m.total_pages;
END;
$function$;

-- ------------------------------------------------------------
-- Totais fundamentais atuais e anteriores, sem derivar margem ou ticket.
-- p_comparar distingue comparação ausente de período anterior vazio.
-- Se houver comparação, os dois limites anteriores são obrigatórios.
-- ------------------------------------------------------------
CREATE FUNCTION public.resumo_comercial_vendas(
  p_empresa_id uuid,
  p_busca text DEFAULT '',
  p_cliente_modo text DEFAULT 'todos',
  p_cliente_chave text DEFAULT NULL,
  p_data_inicial date DEFAULT NULL,
  p_data_final date DEFAULT NULL,
  p_comparar boolean DEFAULT false,
  p_anterior_data_inicial date DEFAULT NULL,
  p_anterior_data_final date DEFAULT NULL
)
RETURNS TABLE (
  vendas_atual bigint,
  faturamento_atual numeric,
  lucro_atual numeric,
  quantidade_atual numeric,
  tem_anterior boolean,
  vendas_anterior bigint,
  faturamento_anterior numeric,
  lucro_anterior numeric,
  quantidade_anterior numeric
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_trim_chars CONSTANT text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_busca text;
  v_cliente_chave_normalizada text;
BEGIN
  IF p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Empresa não informada.' USING ERRCODE = '22023';
  END IF;
  IF public.is_empresa_member(p_empresa_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_cliente_modo IS NULL
     OR p_cliente_modo NOT IN ('todos', 'sem', 'nome') THEN
    RAISE EXCEPTION 'Modo de cliente inválido.' USING ERRCODE = '22023';
  END IF;
  v_cliente_chave_normalizada := lower(
    btrim(COALESCE(p_cliente_chave, ''), v_trim_chars)
      COLLATE pg_catalog."default"
  );
  IF p_cliente_modo = 'nome' THEN
    IF p_cliente_chave IS NULL
       OR v_cliente_chave_normalizada = ''
       OR (p_cliente_chave COLLATE pg_catalog."C") <>
          (v_cliente_chave_normalizada COLLATE pg_catalog."C") THEN
      RAISE EXCEPTION 'Chave de cliente inválida.' USING ERRCODE = '22023';
    END IF;
  ELSIF p_cliente_chave IS NOT NULL THEN
    RAISE EXCEPTION 'Chave de cliente incompatível com o modo.'
      USING ERRCODE = '22023';
  END IF;
  IF p_comparar IS NULL THEN
    RAISE EXCEPTION 'Indicador de comparação inválido.' USING ERRCODE = '22023';
  END IF;
  IF p_comparar THEN
    IF p_anterior_data_inicial IS NULL
       OR p_anterior_data_final IS NULL
       OR p_anterior_data_inicial > p_anterior_data_final THEN
      RAISE EXCEPTION 'Período anterior inválido.' USING ERRCODE = '22023';
    END IF;
  ELSIF p_anterior_data_inicial IS NOT NULL
     OR p_anterior_data_final IS NOT NULL THEN
    RAISE EXCEPTION 'Período anterior sem comparação habilitada.'
      USING ERRCODE = '22023';
  END IF;

  v_busca := lower(
    btrim(COALESCE(p_busca, ''), v_trim_chars)
      COLLATE pg_catalog."default"
  );

  RETURN QUERY
  WITH vendas_filtradas AS NOT MATERIALIZED (
    SELECT v.data, v.quantidade, v.preco_venda, v.lucro
    FROM public.vendas AS v
    CROSS JOIN LATERAL (
      SELECT
        lower(btrim(COALESCE(v.descricao, ''), v_trim_chars)
          COLLATE pg_catalog."default") COLLATE pg_catalog."C" AS descricao,
        lower(btrim(COALESCE(v.codigo, ''), v_trim_chars)
          COLLATE pg_catalog."default") COLLATE pg_catalog."C" AS codigo,
        lower(btrim(COALESCE(v.cliente, ''), v_trim_chars)
          COLLATE pg_catalog."default") COLLATE pg_catalog."C" AS cliente
    ) AS texto
    WHERE v.empresa_id = p_empresa_id
      AND (
        p_cliente_modo = 'todos'
        OR (p_cliente_modo = 'sem' AND texto.cliente = '')
        OR (
          p_cliente_modo = 'nome'
          AND texto.cliente = v_cliente_chave_normalizada COLLATE pg_catalog."C"
        )
      )
      AND (
        v_busca = ''
        OR strpos(texto.descricao, v_busca COLLATE pg_catalog."C") > 0
        OR strpos(texto.codigo, v_busca COLLATE pg_catalog."C") > 0
        OR strpos(texto.cliente, v_busca COLLATE pg_catalog."C") > 0
      )
  ),
  atuais AS (
    SELECT
      count(*)::bigint AS vendas,
      COALESCE(sum(v.preco_venda), 0::numeric) AS faturamento,
      COALESCE(sum(v.lucro), 0::numeric) AS lucro,
      COALESCE(sum(v.quantidade), 0::numeric) AS quantidade
    FROM vendas_filtradas AS v
    WHERE (p_data_inicial IS NULL OR v.data >= p_data_inicial)
      AND (p_data_final IS NULL OR v.data <= p_data_final)
  ),
  anteriores AS (
    SELECT
      count(*)::bigint AS vendas,
      COALESCE(sum(v.preco_venda), 0::numeric) AS faturamento,
      COALESCE(sum(v.lucro), 0::numeric) AS lucro,
      COALESCE(sum(v.quantidade), 0::numeric) AS quantidade
    FROM vendas_filtradas AS v
    WHERE p_comparar
      AND v.data >= p_anterior_data_inicial
      AND v.data <= p_anterior_data_final
  )
  SELECT
    a.vendas, a.faturamento, a.lucro, a.quantidade,
    p_comparar,
    CASE WHEN p_comparar THEN b.vendas ELSE NULL::bigint END,
    CASE WHEN p_comparar THEN b.faturamento ELSE NULL::numeric END,
    CASE WHEN p_comparar THEN b.lucro ELSE NULL::numeric END,
    CASE WHEN p_comparar THEN b.quantidade ELSE NULL::numeric END
  FROM atuais AS a
  CROSS JOIN anteriores AS b;
END;
$function$;

-- ------------------------------------------------------------
-- Três rankings limitados. Filtragem textual ocorre por venda antes
-- da agregação; o snapshot é escolhido dentro do conjunto filtrado.
-- Empates passam a usar a chave de identidade crescente (mudança
-- deliberada em relação à ordem de entrada do frontend atual).
-- ------------------------------------------------------------
CREATE FUNCTION public.rankings_vendas(
  p_empresa_id uuid,
  p_busca text DEFAULT '',
  p_cliente_modo text DEFAULT 'todos',
  p_cliente_chave text DEFAULT NULL,
  p_data_inicial date DEFAULT NULL,
  p_data_final date DEFAULT NULL
)
RETURNS TABLE (
  mais_vendidos jsonb,
  mais_lucrativos jsonb,
  menos_rentaveis jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_trim_chars CONSTANT text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_busca text;
  v_cliente_chave_normalizada text;
BEGIN
  IF p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Empresa não informada.' USING ERRCODE = '22023';
  END IF;
  IF public.is_empresa_member(p_empresa_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_cliente_modo IS NULL
     OR p_cliente_modo NOT IN ('todos', 'sem', 'nome') THEN
    RAISE EXCEPTION 'Modo de cliente inválido.' USING ERRCODE = '22023';
  END IF;
  v_cliente_chave_normalizada := lower(
    btrim(COALESCE(p_cliente_chave, ''), v_trim_chars)
      COLLATE pg_catalog."default"
  );
  IF p_cliente_modo = 'nome' THEN
    IF p_cliente_chave IS NULL
       OR v_cliente_chave_normalizada = ''
       OR (p_cliente_chave COLLATE pg_catalog."C") <>
          (v_cliente_chave_normalizada COLLATE pg_catalog."C") THEN
      RAISE EXCEPTION 'Chave de cliente inválida.' USING ERRCODE = '22023';
    END IF;
  ELSIF p_cliente_chave IS NOT NULL THEN
    RAISE EXCEPTION 'Chave de cliente incompatível com o modo.'
      USING ERRCODE = '22023';
  END IF;

  v_busca := lower(
    btrim(COALESCE(p_busca, ''), v_trim_chars)
      COLLATE pg_catalog."default"
  );

  RETURN QUERY
  WITH filtradas AS (
    SELECT
      (CASE
        WHEN v.produto_id IS NOT NULL THEN 'produto:' || v.produto_id::text
        ELSE 'historico:venda:' || v.id::text
      END) COLLATE pg_catalog."C" AS chave,
      v.id, v.produto_id, v.codigo, v.descricao, v.data, v.created_at,
      v.quantidade, v.preco_venda, v.lucro
    FROM public.vendas AS v
    CROSS JOIN LATERAL (
      SELECT
        lower(btrim(COALESCE(v.descricao, ''), v_trim_chars)
          COLLATE pg_catalog."default") COLLATE pg_catalog."C" AS descricao,
        lower(btrim(COALESCE(v.codigo, ''), v_trim_chars)
          COLLATE pg_catalog."default") COLLATE pg_catalog."C" AS codigo,
        lower(btrim(COALESCE(v.cliente, ''), v_trim_chars)
          COLLATE pg_catalog."default") COLLATE pg_catalog."C" AS cliente
    ) AS texto
    WHERE v.empresa_id = p_empresa_id
      AND (p_data_inicial IS NULL OR v.data >= p_data_inicial)
      AND (p_data_final IS NULL OR v.data <= p_data_final)
      AND (
        p_cliente_modo = 'todos'
        OR (p_cliente_modo = 'sem' AND texto.cliente = '')
        OR (
          p_cliente_modo = 'nome'
          AND texto.cliente = v_cliente_chave_normalizada COLLATE pg_catalog."C"
        )
      )
      AND (
        v_busca = ''
        OR strpos(texto.descricao, v_busca COLLATE pg_catalog."C") > 0
        OR strpos(texto.codigo, v_busca COLLATE pg_catalog."C") > 0
        OR strpos(texto.cliente, v_busca COLLATE pg_catalog."C") > 0
      )
  ),
  totais AS (
    SELECT
      f.chave,
      COALESCE(sum(f.quantidade), 0::numeric) AS qtd,
      COALESCE(sum(f.preco_venda), 0::numeric) AS faturamento,
      COALESCE(sum(f.lucro), 0::numeric) AS lucro
    FROM filtradas AS f
    GROUP BY f.chave
  ),
  snapshots AS (
    SELECT DISTINCT ON (f.chave)
      f.chave, f.produto_id, f.codigo, f.descricao
    FROM filtradas AS f
    ORDER BY f.chave, f.data DESC NULLS LAST,
             f.created_at DESC NULLS LAST, f.id DESC
  ),
  grupos AS (
    SELECT
      t.chave, s.produto_id, s.codigo, s.descricao,
      COALESCE(
        NULLIF(btrim(s.descricao, v_trim_chars), ''),
        NULLIF(btrim(s.codigo, v_trim_chars), ''),
        'Produto não identificado'
      ) AS rotulo,
      t.qtd, t.faturamento, t.lucro
    FROM totais AS t
    JOIN snapshots AS s ON s.chave = t.chave
  )
  SELECT
    COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.qtd DESC, x.chave ASC)
      FROM (
        SELECT g.* FROM grupos AS g
        ORDER BY g.qtd DESC, g.chave ASC LIMIT 8
      ) AS x
    ), '[]'::jsonb),
    COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.lucro DESC, x.chave ASC)
      FROM (
        SELECT g.* FROM grupos AS g
        ORDER BY g.lucro DESC, g.chave ASC LIMIT 8
      ) AS x
    ), '[]'::jsonb),
    COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.lucro ASC, x.chave ASC)
      FROM (
        SELECT g.* FROM grupos AS g
        ORDER BY g.lucro ASC, g.chave ASC LIMIT 5
      ) AS x
    ), '[]'::jsonb);
END;
$function$;

-- ------------------------------------------------------------
-- Clientes de toda a empresa, sem filtros de busca/período/página.
-- Uma única linha evita truncamento silencioso por limite de linhas da API.
-- O payload ainda pode ser grande; cardinalidade e UX exigem monitoramento.
-- A UI mantém os itens especiais Todos e Sem cliente e ordena os rótulos
-- com localeCompare pt-BR; a ordem deste array é determinística por chave.
-- ------------------------------------------------------------
CREATE FUNCTION public.listar_clientes_vendas(
  p_empresa_id uuid
)
RETURNS TABLE (
  items jsonb,
  total bigint
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_trim_chars CONSTANT text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
BEGIN
  IF p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Empresa não informada.' USING ERRCODE = '22023';
  END IF;
  IF public.is_empresa_member(p_empresa_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH validos AS (
    SELECT
      lower(btrim(v.cliente, v_trim_chars)
        COLLATE pg_catalog."default") COLLATE pg_catalog."C" AS chave,
      btrim(v.cliente, v_trim_chars) AS rotulo,
      v.id, v.data, v.created_at
    FROM public.vendas AS v
    WHERE v.empresa_id = p_empresa_id
      AND v.cliente IS NOT NULL
      AND btrim(v.cliente, v_trim_chars) <> ''
  ),
  representantes AS (
    SELECT DISTINCT ON (v.chave)
      v.chave, v.rotulo
    FROM validos AS v
    ORDER BY v.chave, v.data DESC NULLS LAST,
             v.created_at DESC NULLS LAST, v.id DESC
  )
  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object('chave', r.chave, 'rotulo', r.rotulo)
        ORDER BY r.chave
      ),
      '[]'::jsonb
    ),
    count(*)::bigint
  FROM representantes AS r;
END;
$function$;

-- ACL explícita: privilégios padrão podem incluir service_role.
-- O proprietário da função conserva as prerrogativas inerentes ao papel;
-- ACLs efetivas e isolamento por RLS foram conferidos nos cenários homologados,
-- sem comprovar segurança universal ou dispensar verificações em outros ambientes.
REVOKE EXECUTE ON FUNCTION public.listar_vendas_historico(
  uuid, text, text, text, date, date, integer, integer
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.listar_vendas_historico(
  uuid, text, text, text, date, date, integer, integer
) FROM anon;
REVOKE EXECUTE ON FUNCTION public.listar_vendas_historico(
  uuid, text, text, text, date, date, integer, integer
) FROM service_role;
GRANT EXECUTE ON FUNCTION public.listar_vendas_historico(
  uuid, text, text, text, date, date, integer, integer
) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.resumo_comercial_vendas(
  uuid, text, text, text, date, date, boolean, date, date
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.resumo_comercial_vendas(
  uuid, text, text, text, date, date, boolean, date, date
) FROM anon;
REVOKE EXECUTE ON FUNCTION public.resumo_comercial_vendas(
  uuid, text, text, text, date, date, boolean, date, date
) FROM service_role;
GRANT EXECUTE ON FUNCTION public.resumo_comercial_vendas(
  uuid, text, text, text, date, date, boolean, date, date
) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.rankings_vendas(
  uuid, text, text, text, date, date
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rankings_vendas(
  uuid, text, text, text, date, date
) FROM anon;
REVOKE EXECUTE ON FUNCTION public.rankings_vendas(
  uuid, text, text, text, date, date
) FROM service_role;
GRANT EXECUTE ON FUNCTION public.rankings_vendas(
  uuid, text, text, text, date, date
) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.listar_clientes_vendas(uuid)
FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.listar_clientes_vendas(uuid)
FROM anon;
REVOKE EXECUTE ON FUNCTION public.listar_clientes_vendas(uuid)
FROM service_role;
GRANT EXECUTE ON FUNCTION public.listar_clientes_vendas(uuid)
TO authenticated;

COMMIT;
