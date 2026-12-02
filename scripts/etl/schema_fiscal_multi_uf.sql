-- =============================================================================
-- SCHEMA SQLITE MULTI-UF (PR, SP, SC, RS) — ETL DETERMINISTICO v8.5 (FASE F2)
-- Consolidado e evoluido a partir de data/raw/sefa-pr/atualizacao_fiscal_tabelas.sql
-- Compativel com SQLite 3.50+ (stdlib sqlite3 Python 3.13)
-- =============================================================================

PRAGMA foreign_keys = OFF;

DROP TABLE IF EXISTS tb_fiscal_execucoes_etl;
DROP TABLE IF EXISTS tb_fiscal_regras_nfe_uf;
DROP TABLE IF EXISTS tb_fiscal_cbenef_uf;
DROP TABLE IF EXISTS tb_fiscal_st_rs;
DROP TABLE IF EXISTS tb_fiscal_st_sc;
DROP TABLE IF EXISTS tb_fiscal_st_sp_cat68;
DROP TABLE IF EXISTS tb_fiscal_mva_st_pr;
DROP TABLE IF EXISTS tb_fiscal_cbenef_pr;
DROP TABLE IF EXISTS tb_fiscal_anexo_ix_secoes_pr;
DROP TABLE IF EXISTS tb_fiscal_ajustes_efd;
DROP TABLE IF EXISTS tb_fiscal_aliquota_uf;

PRAGMA foreign_keys = ON;

-- 1. Aliquotas Internas por UF
CREATE TABLE tb_fiscal_aliquota_uf (
    uf CHAR(2) NOT NULL PRIMARY KEY,
    nome_estado TEXT NOT NULL,
    aliquota_modal REAL NOT NULL,
    aliquota_fecop REAL NOT NULL DEFAULT 0.0,
    aliquota_total_interna REAL NOT NULL,
    base_legal TEXT NOT NULL,
    dt_inicio_vigencia TEXT NOT NULL,
    dt_fim_vigencia TEXT NULL,
    obs_operacional TEXT NULL
);

-- 2. Secoes do Anexo IX do RICMS/PR (Substituicao Tributaria)
CREATE TABLE tb_fiscal_anexo_ix_secoes_pr (
    secao_codigo TEXT NOT NULL PRIMARY KEY,
    segmento_mercadoria TEXT NOT NULL,
    artigos_ricms TEXT NOT NULL,
    status_vigencia TEXT NOT NULL,
    decreto_alteracao TEXT NOT NULL,
    dt_efeito_vigencia TEXT NOT NULL,
    regra_credito_estoque TEXT NULL
);

-- 3. Tabela 5.2 (cBenef) do Parana
CREATE TABLE tb_fiscal_cbenef_pr (
    codigo_cbenef TEXT NOT NULL PRIMARY KEY,
    tipo_tratamento TEXT NOT NULL,
    cst_autorizados TEXT NOT NULL,
    base_legal TEXT NOT NULL,
    dt_inicio_vigencia TEXT NOT NULL,
    dt_fim_vigencia TEXT NULL,
    descricao TEXT NOT NULL
);

-- 4. Tabela MVA-ST do Parana (Resolucao SEFA 571/2019 e cortes normativos)
CREATE TABLE tb_fiscal_mva_st_pr (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    secao_codigo TEXT NOT NULL,
    item_secao INTEGER NOT NULL DEFAULT 0,
    cest TEXT NOT NULL,
    ncm TEXT NOT NULL,
    descricao_mercadoria TEXT NOT NULL,
    mva_original_pct REAL NOT NULL,
    dispositivo_legal TEXT NOT NULL,
    flg_ativo INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (secao_codigo) REFERENCES tb_fiscal_anexo_ix_secoes_pr (secao_codigo)
);

-- 5. Ajustes da Apuracao EFD ICMS/IPI (Tabela 5.1.1 / PR)
CREATE TABLE tb_fiscal_ajustes_efd (
    codigo_ajuste TEXT NOT NULL PRIMARY KEY,
    uf CHAR(2) NOT NULL,
    tipo_lancamento TEXT NOT NULL,
    descricao_ajuste TEXT NOT NULL,
    base_legal TEXT NOT NULL,
    FOREIGN KEY (uf) REFERENCES tb_fiscal_aliquota_uf (uf)
);

-- 6. Substituicao Tributaria SP (Portaria CAT 68/2019 consolidada ate SRE-54/26)
CREATE TABLE tb_fiscal_st_sp_cat68 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    anexo_cat68 TEXT NOT NULL,
    segmento_sp TEXT NOT NULL,
    item_anexo TEXT NOT NULL,
    cest TEXT NOT NULL,
    ncm TEXT NOT NULL,
    descricao_mercadoria TEXT NOT NULL,
    mva_original_pct REAL NULL,
    mva_status TEXT NOT NULL DEFAULT 'PENDENTE_PORTARIA_SRE',
    vigencia_fim TEXT NULL,
    motivo_inatividade TEXT NULL,
    flg_ativo INTEGER NOT NULL DEFAULT 1
);

-- 7. Substituicao Tributaria SC (RICMS/SC-01 Anexo 3 e Anexo 1)
CREATE TABLE tb_fiscal_st_sc (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    secao_anexo3 TEXT NOT NULL,
    segmento TEXT NOT NULL,
    item_codigo TEXT NOT NULL,
    cest TEXT NULL,
    ncm TEXT NOT NULL,
    descricao_mercadoria TEXT NOT NULL,
    mva_original_pct REAL NULL,
    protocolo_com_pr_revogado INTEGER NOT NULL DEFAULT 0,
    ato_legal TEXT NOT NULL,
    motivo_inatividade TEXT NULL,
    flg_ativo INTEGER NOT NULL DEFAULT 1
);

-- 8. Substituicao Tributaria RS (RICMS/RS Decreto 37.699/1997 Apendice II)
CREATE TABLE tb_fiscal_st_rs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_apendice TEXT NOT NULL,
    segmento TEXT NOT NULL,
    numero_item TEXT NOT NULL,
    cest TEXT NOT NULL,
    ncm TEXT NOT NULL,
    descricao_mercadoria TEXT NOT NULL,
    mva_interna_pct REAL NULL,
    mva_interestadual_12_pct REAL NULL,
    mva_interestadual_4_pct REAL NULL,
    ato_legal TEXT NOT NULL,
    motivo_inatividade TEXT NULL,
    flg_ativo INTEGER NOT NULL DEFAULT 1
);

-- 9. Beneficios Fiscais (cBenef) Multi-UF (PR, SC, RS, etc.)
CREATE TABLE tb_fiscal_cbenef_uf (
    uf CHAR(2) NOT NULL,
    codigo_cbenef TEXT NOT NULL,
    tipo_tratamento TEXT NOT NULL,
    cst_autorizados TEXT NOT NULL,
    base_legal TEXT NOT NULL,
    dt_inicio_vigencia TEXT NULL,
    dt_fim_vigencia TEXT NULL,
    descricao TEXT NOT NULL,
    flg_ativo INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (uf, codigo_cbenef),
    FOREIGN KEY (uf) REFERENCES tb_fiscal_aliquota_uf (uf)
);

-- 10. Regras de Validacao NF-e por UF (SEF/SC N12-85..98, N14a-10..20, I05h-10, etc.)
CREATE TABLE tb_fiscal_regras_nfe_uf (
    uf CHAR(2) NOT NULL,
    codigo_regra TEXT NOT NULL,
    grupo_xml TEXT NOT NULL,
    severidade TEXT NOT NULL,
    csts_afetados TEXT NOT NULL,
    descricao TEXT NOT NULL,
    base_legal TEXT NOT NULL,
    flg_ativo INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (uf, codigo_regra),
    FOREIGN KEY (uf) REFERENCES tb_fiscal_aliquota_uf (uf)
);

-- 11. Auditoria de Execucoes do Compilador ETL
CREATE TABLE tb_fiscal_execucoes_etl (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    data_referencia TEXT NOT NULL,
    modo TEXT NOT NULL,
    total_sp_ativos INTEGER NOT NULL,
    total_sp_historico INTEGER NOT NULL,
    total_sc_ativos INTEGER NOT NULL,
    total_sc_historico INTEGER NOT NULL,
    total_rs_ativos INTEGER NOT NULL,
    total_rs_historico INTEGER NOT NULL,
    manifesto_sha256 TEXT NOT NULL,
    status TEXT NOT NULL
);

-- Indices de consulta por NCM, CEST e vigencia
CREATE INDEX idx_mva_pr_ncm ON tb_fiscal_mva_st_pr (ncm);
CREATE INDEX idx_mva_pr_cest ON tb_fiscal_mva_st_pr (cest);
CREATE INDEX idx_mva_pr_ativo ON tb_fiscal_mva_st_pr (flg_ativo);

CREATE INDEX idx_cat68_ncm ON tb_fiscal_st_sp_cat68 (ncm);
CREATE INDEX idx_cat68_cest ON tb_fiscal_st_sp_cat68 (cest);
CREATE INDEX idx_cat68_ativo ON tb_fiscal_st_sp_cat68 (flg_ativo);

CREATE INDEX idx_st_sc_ncm ON tb_fiscal_st_sc (ncm);
CREATE INDEX idx_st_sc_cest ON tb_fiscal_st_sc (cest);
CREATE INDEX idx_st_sc_ativo ON tb_fiscal_st_sc (flg_ativo);

CREATE INDEX idx_st_rs_ncm ON tb_fiscal_st_rs (ncm);
CREATE INDEX idx_st_rs_cest ON tb_fiscal_st_rs (cest);
CREATE INDEX idx_st_rs_ativo ON tb_fiscal_st_rs (flg_ativo);
