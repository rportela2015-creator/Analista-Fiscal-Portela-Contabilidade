-- ==============================================================================
-- Migration 0003: Motor Trivalente v4, Bitemporalidade, Evidências & Diff de Fontes
-- Release v8.7.0 — Idempotente (preserva 0001 e 0002 intactas)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Layouts de Importação ERP Persistentes por Empresa
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS layout_erp (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome_layout VARCHAR(150) NOT NULL,
    sistema_origem VARCHAR(80) NOT NULL,
    versao_layout VARCHAR(40) NOT NULL DEFAULT '1.0',
    mapeamento_colunas_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    cabecalho_hash VARCHAR(64) NOT NULL,
    ativo BOOLEAN NOT NULL DEFAULT true,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_layout_erp_empresa_ativo
    ON layout_erp (empresa_id, ativo);

-- ------------------------------------------------------------------------------
-- 2. Política de Risco v4 por Empresa
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS politica_risco (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    empresa_id UUID NOT NULL UNIQUE REFERENCES empresas(id) ON DELETE CASCADE,
    permite_provisoria_regular BOOLEAN NOT NULL DEFAULT false,
    exige_aprovacao_beneficio BOOLEAN NOT NULL DEFAULT true,
    maker_checker_estrito BOOLEAN NOT NULL DEFAULT false,
    responsavel_tecnico_padrao VARCHAR(255),
    crc_padrao VARCHAR(64),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 3. Evidências Documentais e Citações Literais Auditáveis
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS evidencia (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    tipo VARCHAR(60) NOT NULL,
    fonte_documento VARCHAR(255) NOT NULL,
    trecho_literal TEXT NOT NULL,
    localizacao VARCHAR(150),
    hash_sha256 VARCHAR(64) NOT NULL,
    emitida_em DATE,
    valida_ate DATE,
    estado VARCHAR(20) NOT NULL DEFAULT 'VALIDA'
        CHECK (estado IN ('VALIDA', 'EXPIRADA', 'CONTESTADA', 'REVOGADA', 'SUBSTITUIDA')),
    extraida_por VARCHAR(120) NOT NULL,
    aprovada_por VARCHAR(120),
    registrada_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_evidencia_empresa_estado
    ON evidencia (empresa_id, estado);

-- ------------------------------------------------------------------------------
-- 4. Valores de Atributos Bitemporais com Proveniência e Vínculo de Evidência
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atributo_valor (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    entidade_tipo VARCHAR(60) NOT NULL,
    entidade_chave VARCHAR(160) NOT NULL,
    atributo VARCHAR(120) NOT NULL,
    valor_json JSONB NOT NULL,
    estado VARCHAR(20) NOT NULL
        CHECK (estado IN ('COMPROVADO', 'DECLARADO', 'REFUTADO', 'DESCONHECIDO')),
    origem VARCHAR(120) NOT NULL,
    evidencia_id UUID REFERENCES evidencia(id) ON DELETE SET NULL,
    valid_from DATE NOT NULL,
    valid_to DATE NULL,
    system_from TIMESTAMPTZ NOT NULL DEFAULT now(),
    system_to TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_atributo_valor_bitemporal
    ON atributo_valor (empresa_id, entidade_tipo, entidade_chave, atributo, system_to);

-- ------------------------------------------------------------------------------
-- 5. Decisões de Classificação v4 Bitemporais (Enquadramento Trivalente)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS decisao_classificacao (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    produto_chave VARCHAR(160) NOT NULL,
    contexto_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    contexto_hash VARCHAR(64) NOT NULL,
    data_fato DATE NOT NULL,
    status VARCHAR(30) NOT NULL
        CHECK (status IN ('AUTO', 'CONDICIONADA', 'REVISAO', 'PROVISORIA_REGULAR')),
    status_tecnico_xml VARCHAR(40),
    cst VARCHAR(4),
    cclasstrib VARCHAR(6),
    versoes_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    reprocessamento_pendente BOOLEAN NOT NULL DEFAULT false,
    motivo_reprocessamento TEXT,
    proposto_por VARCHAR(120),
    aprovado_por VARCHAR(120),
    crc_aprovador VARCHAR(64),
    aprovado_em TIMESTAMPTZ,
    valid_from DATE NOT NULL,
    valid_to DATE NULL,
    system_from TIMESTAMPTZ NOT NULL DEFAULT now(),
    system_to TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_decisao_classificacao_contexto_sys
    ON decisao_classificacao (empresa_id, contexto_hash, system_to);

CREATE INDEX IF NOT EXISTS idx_decisao_classificacao_produto_sys
    ON decisao_classificacao (empresa_id, produto_chave, system_to);

CREATE INDEX IF NOT EXISTS idx_decisao_classificacao_replay
    ON decisao_classificacao (empresa_id, reprocessamento_pendente);

-- ------------------------------------------------------------------------------
-- 6. Candidatos Avaliados por Decisão (ELEGIVEL / POSSIVEL / ELIMINADA)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS decisao_candidato (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    decisao_id UUID NOT NULL REFERENCES decisao_classificacao(id) ON DELETE CASCADE,
    regra_id VARCHAR(120) NOT NULL,
    cclasstrib VARCHAR(6) NOT NULL,
    cst VARCHAR(4) NOT NULL,
    estado VARCHAR(20) NOT NULL
        CHECK (estado IN ('ELEGIVEL', 'POSSIVEL', 'ELIMINADA')),
    motivo TEXT NOT NULL,
    predicados_pendentes_json JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_decisao_candidato_decisao
    ON decisao_candidato (decisao_id);

-- ------------------------------------------------------------------------------
-- 7. Histórico Append-Only de Decisões (Trilha de Auditoria Imutável)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS decisao_historico (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    decisao_id UUID NOT NULL REFERENCES decisao_classificacao(id) ON DELETE CASCADE,
    acao VARCHAR(60) NOT NULL,
    snapshot_anterior_json JSONB,
    snapshot_novo_json JSONB NOT NULL,
    ator VARCHAR(120) NOT NULL,
    crc_ator VARCHAR(64),
    justificativa TEXT,
    registrado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_decisao_historico_decisao_data
    ON decisao_historico (decisao_id, registrado_em DESC);

-- ------------------------------------------------------------------------------
-- 8. Log Estruturado de Diff de Fontes Oficiais & Reprocessamento
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fonte_diff_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tipo_fonte VARCHAR(40) NOT NULL,
    versao_anterior VARCHAR(80),
    versao_nova VARCHAR(80),
    hash_anterior VARCHAR(64) NOT NULL,
    hash_novo VARCHAR(64) NOT NULL,
    incluidos_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    alterados_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    encerrados_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    decisoes_impactadas_count INT NOT NULL DEFAULT 0,
    registrado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fonte_diff_log_tipo_data
    ON fonte_diff_log (tipo_fonte, registrado_em DESC);
