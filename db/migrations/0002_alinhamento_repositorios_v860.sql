-- ==============================================================================
-- Migration 0002: Alinhamento Idempotente Schema SQL x Repositórios PG (v8.6.0)
-- Corrige divergências identificadas na Auditoria Forense A0-11 sem alterar 0001.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. empresas (metadata JSONB para cnaes/metadados complementares)
-- ------------------------------------------------------------------------------
ALTER TABLE empresas
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ------------------------------------------------------------------------------
-- 2. perfis_tributarios (suporte completo a beneficios_parana, reforma_tributaria,
--    regimes estendidos v8.6.0 e timestamp atualizado_em)
-- ------------------------------------------------------------------------------
ALTER TABLE perfis_tributarios
  ADD COLUMN IF NOT EXISTS beneficios_parana JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS reforma_tributaria JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE perfis_tributarios
  ALTER COLUMN crt SET DEFAULT 3;

DO $$
DECLARE
  cname TEXT;
BEGIN
  FOR cname IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'perfis_tributarios'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%regime_federal%'
  LOOP
    EXECUTE format('ALTER TABLE perfis_tributarios DROP CONSTRAINT %I', cname);
  END LOOP;
END $$;

ALTER TABLE perfis_tributarios
  ADD CONSTRAINT perfis_tributarios_regime_federal_check
  CHECK (regime_federal IN (
    'LUCRO_REAL',
    'LUCRO_PRESUMIDO',
    'SIMPLES_NACIONAL',
    'SIMPLES_HIBRIDO',
    'SIMPLES_EXCESSO_SUBLIMITE',
    'SN_SUBLIMITE',
    'MEI'
  ));

-- ------------------------------------------------------------------------------
-- 3. documentos_fiscais (colunas de cabeçalho DF-e e totalizadores fiscais)
-- ------------------------------------------------------------------------------
ALTER TABLE documentos_fiscais
  ADD COLUMN IF NOT EXISTS numero INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS serie VARCHAR(10) NOT NULL DEFAULT '1',
  ADD COLUMN IF NOT EXISTS emitente_razao_social VARCHAR(255),
  ADD COLUMN IF NOT EXISTS emitente_ie VARCHAR(30),
  ADD COLUMN IF NOT EXISTS destinatario_razao_social VARCHAR(255),
  ADD COLUMN IF NOT EXISTS destinatario_ie VARCHAR(30),
  ADD COLUMN IF NOT EXISTS valor_total_produtos NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS valor_total_icms NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS valor_total_icms_st NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS valor_total_ibs NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS valor_total_cbs NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now();

-- ------------------------------------------------------------------------------
-- 4. itens_documentos (colunas de tributação XML, créditos admissíveis e auditoria)
-- ------------------------------------------------------------------------------
ALTER TABLE itens_documentos
  ADD COLUMN IF NOT EXISTS escritorio_id UUID REFERENCES escritorios(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS empresa_id UUID REFERENCES empresas(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS valor_unitario_comercial NUMERIC(18,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN IF NOT EXISTS cst_icms VARCHAR(4),
  ADD COLUMN IF NOT EXISTS csosn_icms VARCHAR(4),
  ADD COLUMN IF NOT EXISTS base_calculo_icms NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS aliquota_icms NUMERIC(8,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN IF NOT EXISTS valor_icms NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS base_calculo_icms_st NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS aliquota_icms_st NUMERIC(8,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN IF NOT EXISTS valor_icms_st NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS mva_aplicada NUMERIC(8,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN IF NOT EXISTS cst_pis VARCHAR(4),
  ADD COLUMN IF NOT EXISTS valor_pis NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS cst_cofins VARCHAR(4),
  ADD COLUMN IF NOT EXISTS valor_cofins NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS cst_ibs VARCHAR(4),
  ADD COLUMN IF NOT EXISTS aliquota_ibs NUMERIC(8,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN IF NOT EXISTS valor_ibs NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS cst_cbs VARCHAR(4),
  ADD COLUMN IF NOT EXISTS aliquota_cbs NUMERIC(8,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN IF NOT EXISTS valor_cbs NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS credito_icms_admissivel NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS credito_pis_admissivel NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS credito_cofins_admissivel NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS credito_ibs_admissivel NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS credito_cbs_admissivel NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS diagnostico_auditoria JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ------------------------------------------------------------------------------
-- 5. execucoes_motores (alinhamento com trilha de execuções do DocumentosRepository)
-- ------------------------------------------------------------------------------
ALTER TABLE execucoes_motores
  ADD COLUMN IF NOT EXISTS item_documento_id UUID REFERENCES itens_documentos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS versao_motor VARCHAR(50),
  ADD COLUMN IF NOT EXISTS sucesso BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS mensagem_erro TEXT,
  ADD COLUMN IF NOT EXISTS iniciado_em TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE execucoes_motores
  ALTER COLUMN origem_calculo SET DEFAULT 'DETERMINISTICO';
