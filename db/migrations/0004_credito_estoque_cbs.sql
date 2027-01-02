-- ==============================================================================
-- Migration 0004: Crédito Presumido de CBS sobre Estoque de Abertura (31/12/2026)
-- Arquitetura v2.0 — 15 tabelas aditivas e idempotentes (preserva 0001..0003)
-- Precisão fixa: NUMERIC(28,10), NUMERIC(18,10), NUMERIC(28,16), NUMERIC(38,12), NUMERIC(20,2)
-- CNPJ alfanumérico 14 caracteres: VARCHAR(14)
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ------------------------------------------------------------------------------
-- 1. Cadastro Normativo Versionado de Estoque CBS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_regra_fiscal (
    regra_id VARCHAR(64) NOT NULL,
    versao VARCHAR(32) NOT NULL,
    categoria VARCHAR(20) NOT NULL,
    fundamento_legal TEXT NOT NULL,
    descricao TEXT NOT NULL,
    tipo_calculo VARCHAR(32) NOT NULL,
    percentual NUMERIC(18,10),
    vigencia_inicio DATE,
    vigencia_fim DATE,
    status_validacao VARCHAR(20) NOT NULL DEFAULT 'VALIDADA'
        CHECK (status_validacao IN ('VALIDADA', 'PENDENTE', 'REVOGADA')),
    fonte_oficial TEXT,
    hash_documento VARCHAR(64),
    responsavel_validacao VARCHAR(120),
    data_validacao TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (regra_id, versao)
);

-- ------------------------------------------------------------------------------
-- 2. Templates de Mapeamento de Colunas ERP por Empresa / Global
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_template_erp (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    empresa_id TEXT,
    nome_template VARCHAR(120) NOT NULL,
    erp_origem VARCHAR(60),
    headers_sha256 VARCHAR(64) NOT NULL,
    mapeamento_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_cbs_template_erp_empresa_hash
    ON estoque_cbs_template_erp (COALESCE(empresa_id, '__GLOBAL__'), headers_sha256);

-- ------------------------------------------------------------------------------
-- 3. Lote de Apuração do Estoque de Abertura (Data-base 2026-12-31)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_lote (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    empresa_id TEXT NOT NULL,
    cnpj_matriz VARCHAR(14) NOT NULL,
    pa_competencia VARCHAR(6) NOT NULL,
    tipo_escrit CHAR(1) NOT NULL DEFAULT '0'
        CHECK (tipo_escrit IN ('0', '1')),
    num_rec_anterior VARCHAR(41),
    regime_cbs_2027 VARCHAR(32) NOT NULL,
    regime_irpj_2026 VARCHAR(32) NOT NULL,
    cod_inc_trib_2026 SMALLINT NOT NULL
        CHECK (cod_inc_trib_2026 IN (1, 2, 3)),
    metodo_custeio VARCHAR(24) NOT NULL
        CHECK (metodo_custeio IN ('PEPS', 'CUSTO_MEDIO')),
    possui_custos_integrados BOOLEAN NOT NULL DEFAULT TRUE,
    dt_inventario DATE NOT NULL
        CHECK (dt_inventario = DATE '2026-12-31'),
    dt_transmissao_prevista DATE,
    dt_transmissao_efetiva TIMESTAMPTZ,
    ja_transmitiu_f150 BOOLEAN NOT NULL DEFAULT FALSE,
    status_lote VARCHAR(32) NOT NULL DEFAULT 'RASCUNHO',
    versao_normas VARCHAR(32),
    rfb_sqlite_sha256 VARCHAR(64),
    content_hash_sha256 VARCHAR(64),
    credito_legal_total NUMERIC(38,12),
    credito_escriturado_total NUMERIC(20,2),
    diferenca_arredondamento NUMERIC(20,2),
    credito_contingente_judicial NUMERIC(20,2),
    aprovado_por VARCHAR(120),
    aprovado_em TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_estoque_cbs_lote_empresa
    ON estoque_cbs_lote (empresa_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_estoque_cbs_lote_matriz_pa
    ON estoque_cbs_lote (cnpj_matriz, pa_competencia);

-- ------------------------------------------------------------------------------
-- 4. Estabelecimentos Integrantes do Lote
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_estabelecimento (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    cnpj_estabelecimento VARCHAR(14) NOT NULL,
    uf CHAR(2),
    inscricao_estadual VARCHAR(32),
    is_matriz BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (lote_id, cnpj_estabelecimento)
);

-- ------------------------------------------------------------------------------
-- 5. Itens de Inventário em 31/12/2026
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_inventario_item (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    estabelecimento_id UUID NOT NULL REFERENCES estoque_cbs_estabelecimento(id) ON DELETE CASCADE,
    cod_deposito VARCHAR(60) NOT NULL DEFAULT 'PRINCIPAL',
    id_item_sku VARCHAR(60) NOT NULL,
    descricao_item VARCHAR(255) NOT NULL,
    ncm VARCHAR(8),
    is_imovel BOOLEAN NOT NULL DEFAULT FALSE,
    tipo_item_sped VARCHAR(2) NOT NULL,
    ind_prop SMALLINT NOT NULL DEFAULT 0
        CHECK (ind_prop IN (0, 1, 2)),
    condicao_estado_bem VARCHAR(16) NOT NULL DEFAULT 'NOVO',
    unidade_medida VARCHAR(16) NOT NULL,
    quantidade NUMERIC(28,10) NOT NULL,
    custo_unitario_irpj NUMERIC(28,10) NOT NULL,
    custo_total_irpj NUMERIC(38,12) NOT NULL,
    ajuste_vrl_avp NUMERIC(38,12) NOT NULL DEFAULT 0,
    cod_cta VARCHAR(255),
    ativo_contrato_concessionaria BOOLEAN NOT NULL DEFAULT FALSE,
    origem_dado VARCHAR(32) NOT NULL DEFAULT 'PLANILHA_ERP',
    UNIQUE (lote_id, estabelecimento_id, cod_deposito, id_item_sku)
);

CREATE INDEX IF NOT EXISTS idx_estoque_cbs_inv_item_lote
    ON estoque_cbs_inventario_item (lote_id, estabelecimento_id);

-- ------------------------------------------------------------------------------
-- 6. Parcelas Homogêneas de Apuração Fiscal (1:N com Inventário Item)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_parcela (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    inventario_item_id UUID NOT NULL REFERENCES estoque_cbs_inventario_item(id) ON DELETE CASCADE,
    origem_aquisicao VARCHAR(16) NOT NULL
        CHECK (origem_aquisicao IN ('NACIONAL', 'IMPORTADO')),
    modalidade_aliquota VARCHAR(16) NOT NULL DEFAULT 'AD_VALOREM'
        CHECK (modalidade_aliquota IN ('AD_VALOREM', 'AD_REM')),
    tipo_fornecedor VARCHAR(32) NOT NULL,
    cnpj_cpf_fornecedor VARCHAR(14),
    tipo_doc_fiscal VARCHAR(16),
    chave_doc VARCHAR(44),
    dt_emissao DATE,
    dt_entrada DATE,
    status_sefaz VARCHAR(32),
    doc_fiscal_idoneo BOOLEAN NOT NULL DEFAULT FALSE,
    regime_comprador_aquisicao VARCHAR(32),
    regime_entrada_pis_cofins VARCHAR(32) NOT NULL,
    apropriou_cred_2024_2026 BOOLEAN NOT NULL DEFAULT FALSE,
    pct_elegivel_abertura NUMERIC(28,16) NOT NULL DEFAULT 1
        CHECK (pct_elegivel_abertura >= 0 AND pct_elegivel_abertura <= 1),
    qtd_parcela NUMERIC(28,10) NOT NULL,
    custo_irpj_parcela NUMERIC(38,12) NOT NULL,
    desc_est_codigo VARCHAR(10),
    cst_pis VARCHAR(2),
    cst_cofins VARCHAR(2),
    status_elegibilidade VARCHAR(24) NOT NULL DEFAULT 'PENDENTE_ANALISE'
        CHECK (status_elegibilidade IN ('ELEGIVEL', 'ELEGIVEL_PARCIAL', 'INELEGIVEL', 'PENDENTE_ANALISE')),
    motivo_classificacao VARCHAR(80),
    regra_id_aplicada VARCHAR(64),
    alerta_processo_sem_transito BOOLEAN NOT NULL DEFAULT FALSE,
    metadata_json JSONB
);

CREATE INDEX IF NOT EXISTS idx_estoque_cbs_parcela_lote_item
    ON estoque_cbs_parcela (lote_id, inventario_item_id, status_elegibilidade);

-- ------------------------------------------------------------------------------
-- 7. Detalhes de Importação (1:1 opcional com Parcela Importada)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_importacao_detalhe (
    parcela_id UUID PRIMARY KEY REFERENCES estoque_cbs_parcela(id) ON DELETE CASCADE,
    numero_di_duimp VARCHAR(32) NOT NULL,
    item_documento_importacao VARCHAR(32),
    data_importacao DATE NOT NULL,
    unidade_tributacao_imp VARCHAR(16),
    fator_conversao_unid NUMERIC(28,16) NOT NULL DEFAULT 1,
    quantidade_importada NUMERIC(28,10) NOT NULL,
    quantidade_saldo_elegivel NUMERIC(28,10) NOT NULL,
    valor_aduaneiro NUMERIC(38,12) NOT NULL,
    pis_imp_efetivamente_pago NUMERIC(38,12) NOT NULL,
    cofins_imp_paga_bruta NUMERIC(38,12) NOT NULL,
    adicional_cofins_art8_p21_pago NUMERIC(38,12) NOT NULL DEFAULT 0,
    aliq_pis_imp NUMERIC(18,10),
    aliq_cofins_imp_cheia NUMERIC(18,10),
    aliq_adicional_aplicada NUMERIC(18,10),
    comprovante_recolhimento VARCHAR(120)
);

-- ------------------------------------------------------------------------------
-- 8. Composição Industrial (BOM MP + Embalagem para Tipos SPED 03/04)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_composicao_industrial (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    inventario_item_id UUID NOT NULL REFERENCES estoque_cbs_inventario_item(id) ON DELETE CASCADE,
    componente_parcela_id UUID REFERENCES estoque_cbs_parcela(id) ON DELETE SET NULL,
    tipo_componente VARCHAR(24) NOT NULL
        CHECK (tipo_componente IN ('MP', 'EMBALAGEM', 'MO', 'ENERGIA', 'DEPRECIACAO', 'GGF', 'OUTROS')),
    descricao_componente VARCHAR(255) NOT NULL,
    quantidade_empregada NUMERIC(28,10) NOT NULL,
    custo_empregado NUMERIC(38,12) NOT NULL,
    elegivel_composicao BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_estoque_cbs_comp_ind_item
    ON estoque_cbs_composicao_industrial (lote_id, inventario_item_id);

-- ------------------------------------------------------------------------------
-- 9. Processos Referenciados (Registro F159)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_processo_referenciado (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    num_proc VARCHAR(20) NOT NULL,
    ind_proc CHAR(1) NOT NULL
        CHECK (ind_proc IN ('1', '3', '9')),
    transito_em_julgado BOOLEAN NOT NULL DEFAULT FALSE,
    dt_transito_em_julgado DATE,
    ind_nat_acao VARCHAR(8),
    desc_dec_jud TEXT,
    dt_sent_adm DATE,
    id_sec_jud VARCHAR(60),
    id_vara VARCHAR(16),
    escopo_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    aliq_pis_auth NUMERIC(18,10),
    aliq_cofins_auth NUMERIC(18,10),
    cst_auth VARCHAR(2),
    UNIQUE (lote_id, num_proc, ind_proc)
);

-- ------------------------------------------------------------------------------
-- 10. Eventos Subsequentes / Devoluções (Art. 611)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_evento (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    estabelecimento_id UUID REFERENCES estoque_cbs_estabelecimento(id) ON DELETE SET NULL,
    parcela_id UUID REFERENCES estoque_cbs_parcela(id) ON DELETE SET NULL,
    tipo_evento VARCHAR(24) NOT NULL
        CHECK (tipo_evento IN ('DEV_COMPRA', 'DEV_VENDA', 'PERDA_SINISTRO', 'BONIFICACAO', 'OUTRO')),
    chave_doc_origem VARCHAR(44),
    dt_emissao_origem DATE,
    chave_doc_evento VARCHAR(44),
    dt_hora_evento TIMESTAMPTZ NOT NULL,
    quantidade_evento NUMERIC(28,10) NOT NULL,
    valor_fiscal_evento NUMERIC(38,12) NOT NULL,
    momento_corte VARCHAR(32) NOT NULL DEFAULT 'PRE_TRANSMISSAO',
    credito_afetado NUMERIC(38,12) NOT NULL DEFAULT 0,
    status_processamento VARCHAR(24) NOT NULL DEFAULT 'PENDENTE'
);

CREATE INDEX IF NOT EXISTS idx_estoque_cbs_evento_lote
    ON estoque_cbs_evento (lote_id, dt_hora_evento);

-- ------------------------------------------------------------------------------
-- 11. Agrupamentos SPED EFD-Contribuições (Registro F150 — NAT_BC_CRED=18)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_agrupamento_f150 (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    estabelecimento_id UUID NOT NULL REFERENCES estoque_cbs_estabelecimento(id) ON DELETE CASCADE,
    chave_agrupamento VARCHAR(255) NOT NULL,
    nat_bc_cred CHAR(2) NOT NULL DEFAULT '18',
    desc_est VARCHAR(100) NOT NULL,
    modalidade_aliquota VARCHAR(16) NOT NULL,
    unidade_medida_grupo VARCHAR(16) NOT NULL,
    cod_cta VARCHAR(255),
    cst_pis VARCHAR(2) NOT NULL,
    aliq_pis NUMERIC(18,10) NOT NULL,
    cst_cofins VARCHAR(2) NOT NULL,
    aliq_cofins NUMERIC(18,10) NOT NULL,
    vl_tot_est NUMERIC(20,2) NOT NULL,
    est_imp NUMERIC(20,2) NOT NULL,
    vl_bc_est NUMERIC(20,2) NOT NULL,
    vl_bc_men_est NUMERIC(20,2) NOT NULL,
    vl_cred_pis NUMERIC(20,2) NOT NULL,
    vl_cred_cofins NUMERIC(20,2) NOT NULL,
    credito_legal_apurado NUMERIC(38,12) NOT NULL,
    credito_escriturado NUMERIC(20,2) NOT NULL,
    diferenca_arredondamento NUMERIC(20,2) NOT NULL,
    processos_f159_json JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_estoque_cbs_agrup_f150_lote
    ON estoque_cbs_agrupamento_f150 (lote_id, estabelecimento_id);

-- ------------------------------------------------------------------------------
-- 12. Memória de Cálculo Individualizada por Item/Parcela (Art. 606/610)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_memoria_calculo (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    parcela_id UUID NOT NULL REFERENCES estoque_cbs_parcela(id) ON DELETE CASCADE,
    agrupamento_f150_id UUID REFERENCES estoque_cbs_agrupamento_f150(id) ON DELETE SET NULL,
    unidade VARCHAR(16) NOT NULL,
    v_tot NUMERIC(38,12) NOT NULL,
    est_imp NUMERIC(38,12) NOT NULL,
    v_elegivel NUMERIC(38,12) NOT NULL,
    pis_mensal NUMERIC(38,12) NOT NULL,
    cofins_mensal NUMERIC(38,12) NOT NULL,
    cbs_total_legal NUMERIC(38,12) NOT NULL,
    cbs_contingente_judicial NUMERIC(38,12) NOT NULL DEFAULT 0,
    status_elegibilidade VARCHAR(24) NOT NULL,
    motivo_detalhado VARCHAR(80) NOT NULL,
    regra_id VARCHAR(64),
    content_hash_sha256 VARCHAR(64) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_estoque_cbs_memoria_lote
    ON estoque_cbs_memoria_calculo (lote_id, parcela_id);

-- ------------------------------------------------------------------------------
-- 13A. Cronograma de Aproveitamento em 12 Parcelas Mensais (Art. 607 § 4º)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_cronograma_12x (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    numero_parcela SMALLINT NOT NULL
        CHECK (numero_parcela BETWEEN 1 AND 12),
    competencia VARCHAR(6) NOT NULL,
    valor_parcela NUMERIC(20,2) NOT NULL,
    debito_cbs_projetado NUMERIC(20,2),
    valor_utilizado NUMERIC(20,2) NOT NULL DEFAULT 0,
    valor_estornado NUMERIC(20,2) NOT NULL DEFAULT 0,
    saldo_disponivel_acumulado NUMERIC(20,2) NOT NULL DEFAULT 0,
    status_parcela VARCHAR(24) NOT NULL DEFAULT 'NAO_APROPRIADO',
    UNIQUE (lote_id, numero_parcela)
);

-- ------------------------------------------------------------------------------
-- 13B. Movimentação e Estados do Ciclo de Crédito CBS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_movimentacao_credito (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    cronograma_id UUID REFERENCES estoque_cbs_cronograma_12x(id) ON DELETE SET NULL,
    evento_id UUID REFERENCES estoque_cbs_evento(id) ON DELETE SET NULL,
    estado_credito VARCHAR(32) NOT NULL
        CHECK (estado_credito IN (
            'APURADO',
            'DECLARADO',
            'NAO_APROPRIADO',
            'APROPRIADO',
            'UTILIZADO',
            'ESTORNADO',
            'DISPONIVEL',
            'SUJEITO_PRESCRICAO',
            'EM_DISCUSSAO_JUDICIAL'
        )),
    competencia VARCHAR(6) NOT NULL,
    valor NUMERIC(20,2) NOT NULL,
    observacao TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_estoque_cbs_mov_lote_comp
    ON estoque_cbs_movimentacao_credito (lote_id, competencia);

-- ------------------------------------------------------------------------------
-- 14. Trilha de Auditoria Imutável do Lote
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS estoque_cbs_auditoria_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lote_id UUID NOT NULL REFERENCES estoque_cbs_lote(id) ON DELETE CASCADE,
    acao VARCHAR(64) NOT NULL,
    usuario_responsavel VARCHAR(120),
    detalhes_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    content_hash_sha256 VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_estoque_cbs_auditoria_lote_data
    ON estoque_cbs_auditoria_log (lote_id, created_at DESC);
