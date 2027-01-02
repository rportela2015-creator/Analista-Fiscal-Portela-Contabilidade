/**
 * Mapeador Determinístico de Colunas ERP em 4 Camadas (100% DEP-1 — zero node:*)
 * Camada 1: Normalização + Presets (Domínio, TOTVS/Protheus, Bling, Omie, Tiny, Alterdata, Senior, SAP, Bloco H)
 * Camada 2: Fuzzy Matching Determinístico (Dice + Jaccard + Levenshtein normalizada)
 * Camada 3: Content Sniffing em amostra (até 50 linhas) com Mod-11 NF-e, CPF, CNPJ alfanumérico, NCM, SPED
 * Camada 4: Assinatura canônica de cabeçalhos
 */

export type CampoDestinoEstoqueErp =
  | 'cnpj_estabelecimento'
  | 'cod_deposito'
  | 'id_item_sku'
  | 'descricao_item'
  | 'ncm'
  | 'is_imovel'
  | 'tipo_item_sped'
  | 'ind_prop'
  | 'condicao_estado_bem'
  | 'unidade_medida'
  | 'quantidade'
  | 'custo_unitario_irpj'
  | 'custo_total_irpj'
  | 'ajuste_vrl_avp'
  | 'cod_cta'
  | 'ativo_contrato_concessionaria'
  | 'origem_aquisicao'
  | 'modalidade_aliquota'
  | 'tipo_fornecedor'
  | 'cnpj_cpf_fornecedor'
  | 'tipo_doc_fiscal'
  | 'chave_doc'
  | 'dt_emissao'
  | 'dt_entrada'
  | 'status_sefaz'
  | 'doc_fiscal_idoneo'
  | 'regime_comprador_aquisicao'
  | 'regime_entrada_pis_cofins'
  | 'apropriou_cred_2024_2026'
  | 'pct_elegivel_abertura'
  | 'qtd_parcela'
  | 'custo_irpj_parcela'
  | 'desc_est_codigo'
  | 'cst_pis'
  | 'cst_cofins'
  | 'cst_pis_entrada'
  | 'cst_cofins_entrada'
  | 'dt_aquisicao'
  | 'em_transito'
  | 'custo_mo_ggf_expurgo'
  | 'valor_devolucao_pre_envio'
  | 'numero_di_duimp'
  | 'item_documento_importacao'
  | 'data_importacao'
  | 'unidade_tributacao_imp'
  | 'fator_conversao_unid'
  | 'quantidade_importada'
  | 'quantidade_saldo_elegivel'
  | 'valor_aduaneiro'
  | 'pis_imp_efetivamente_pago'
  | 'cofins_imp_paga_bruta'
  | 'adicional_cofins_art8_p21_pago'
  | 'aliq_pis_imp'
  | 'aliq_cofins_imp_cheia'
  | 'comprovante_recolhimento'
  | 'tipo_componente'
  | 'descricao_componente'
  | 'quantidade_empregada'
  | 'custo_empregado';

export type PresetErpOrigem =
  | 'DOMINIO'
  | 'TOTVS_PROTHEUS'
  | 'BLING'
  | 'OMIE'
  | 'TINY'
  | 'ALTERDATA'
  | 'SENIOR'
  | 'SAP'
  | 'BLOCO_H_EFD'
  | 'MODELO_PORTELA'
  | 'GENERICO';

export interface SugestaoMapeamentoColuna {
  colunaOriginal: string;
  colunaNormalizada: string;
  campoSugerido: CampoDestinoEstoqueErp | null;
  confianca: number;
  requerConfirmacao: boolean;
  camadaDeteccao: 'PRESET_EXATO' | 'FUZZY' | 'CONTENT_SNIFFING' | 'NAO_MAPEADO';
  presetOrigem?: PresetErpOrigem;
  tipoFornecedorInferido?: 'PF' | 'PJ_REGIME_NORMAL';
  observacao?: string;
}

export interface ResultadoDeteccaoMapeamento {
  assinaturaCanonica: string;
  presetDetectado: PresetErpOrigem;
  sugestoes: SugestaoMapeamentoColuna[];
  mapeamentoSugerido: Record<string, CampoDestinoEstoqueErp>;
  confiancaMedia: number;
}

const REGEX_DOMINIO_TIPO_ITEM = /^(0[0-9]|10|99)$/;
const REGEX_DOMINIO_IND_PROP = /^[012]$/;
const REGEX_CONTA_CONTABIL = /^\d+(?:\.\d+){2,}$/;
const REGEX_DATA_ISO = /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/;
const REGEX_DATA_BR = /^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/;
const REGEX_CNPJ_ALFA = /^[0-9A-Z]{12}\d{2}$/;

const COLUNAS_AUXILIARES_EXATAS = new Set<string>([
  'uf_origem_ref',
  'situacao_icms_st_ref',
  'caso_de_teste',
  'caso_teste',
  'caso',
  'familia',
  'categoria',
  'segmento',
  'vprod',
  'v_prod',
  'icms_rec',
  'icms_recuperavel',
  'ipi',
  'v_ipi',
  'icms_st',
  'v_icms_st',
  'valor_icms',
  'valor_ipi',
  'valor_icms_st',
  'uf_origem',
  'uf_destino',
  'observacao',
  'observacoes',
  'obs',
  'notas',
  'gabarito',
  'credito_esperado',
  'status_esperado',
  'regra_esperada',
  'cclasstrib',
  'c_class_trib',
  'cst_ibs_cbs',
  'cst_cbs',
  'cst_ibs',
  'aliq_cbs',
  'aliq_ibs',
  'p_red_aliq_cbs',
  'p_red_aliq_ibs',
]);

const REGEX_COLUNAS_AUXILIARES: RegExp[] = [
  /_ref$/,
  /^caso_de?_teste/,
  /^icms(?:_|$)/,
  /^v_?icms/,
  /^v_?ipi$/,
  /^v_?prod$/,
  /^aliq_icms/,
];

function ehColunaAuxiliarInformativa(cabNorm: string): boolean {
  if (!cabNorm) return false;
  if (COLUNAS_AUXILIARES_EXATAS.has(cabNorm)) return true;
  return REGEX_COLUNAS_AUXILIARES.some((rx) => rx.test(cabNorm));
}

/**
 * Valida chave de acesso de NF-e (44 dígitos + Dígito Verificador Módulo 11, pesos 2..9).
 */
export function validarChaveNfeModulo11(chave: string): boolean {
  const digitos = String(chave ?? '').replace(/\D/g, '');
  if (!/^\d{44}$/.test(digitos)) return false;
  if (/^(\d)\1{43}$/.test(digitos)) return false;

  let soma = 0;
  let peso = 2;
  for (let i = 42; i >= 0; i--) {
    soma += Number(digitos[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dvEsperado = resto < 2 ? 0 : 11 - resto;
  return Number(digitos[43]) === dvEsperado;
}

/**
 * Valida CPF (11 dígitos + DVs Módulo 11).
 */
export function validarCpfModulo11(cpf: string): boolean {
  const d = String(cpf ?? '').replace(/\D/g, '');
  if (!/^\d{11}$/.test(d)) return false;
  if (/^(\d)\1{10}$/.test(d)) return false;

  let s1 = 0;
  for (let i = 0; i < 9; i++) s1 += Number(d[i]) * (10 - i);
  const r1 = (s1 * 10) % 11;
  const dv1 = r1 === 10 ? 0 : r1;
  if (Number(d[9]) !== dv1) return false;

  let s2 = 0;
  for (let i = 0; i < 10; i++) s2 += Number(d[i]) * (11 - i);
  const r2 = (s2 * 10) % 11;
  const dv2 = r2 === 10 ? 0 : r2;
  return Number(d[10]) === dv2;
}

export function ehCnpjAlfanumericoValidoFormato(raw: string): boolean {
  const limpo = String(raw ?? '')
    .trim()
    .replace(/[.\-/\s]/g, '')
    .toUpperCase();
  if (!REGEX_CNPJ_ALFA.test(limpo) || /^0{14}$/.test(limpo)) return false;
  return true;
}

export function normalizarCabecalho(raw: string): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function gerarAssinaturaCabecalhosNormalizada(headers: string[]): string {
  return headers
    .map((h) => normalizarCabecalho(h))
    .filter((h) => h.length > 0)
    .sort((a, b) => a.localeCompare(b))
    .join('|');
}

interface DefinicaoCampoPreset {
  campo: CampoDestinoEstoqueErp;
  presets: Partial<Record<PresetErpOrigem, string[]>>;
  aliases: string[];
}

const DICIONARIO_CAMPOS: DefinicaoCampoPreset[] = [
  {
    campo: 'cnpj_estabelecimento',
    presets: {
      DOMINIO: ['cnpj_filial', 'cnpj_empresa', 'cnpj_estab'],
      TOTVS_PROTHEUS: ['m0_cgc', 'filial_cnpj'],
      ALTERDATA: ['cgc_empresa', 'cnpj_estabelecimento'],
      SENIOR: ['numcgc', 'codfil_cnpj'],
      BLOCO_H_EFD: ['cnpj_estabelecimento', 'cnpj'],
      MODELO_PORTELA: ['cnpj_estabelecimento', 'cnpj_matriz'],
    },
    aliases: ['cnpj_estabelecimento', 'cnpj_filial', 'cnpj_empresa', 'estabelecimento_cnpj', 'filial_cnpj'],
  },
  {
    campo: 'cod_deposito',
    presets: {
      TOTVS_PROTHEUS: ['b2_local', 'armazem', 'cod_armazem'],
      SAP: ['lgort', 'deposito'],
      SENIOR: ['coddep'],
      BLING: ['deposito'],
      OMIE: ['codigo_local_estoque'],
      MODELO_PORTELA: ['cod_deposito'],
    },
    aliases: ['cod_deposito', 'deposito', 'armazem', 'almoxarifado', 'local_estoque'],
  },
  {
    campo: 'id_item_sku',
    presets: {
      DOMINIO: ['codigo_produto', 'cod_prod', 'codi_psv'],
      TOTVS_PROTHEUS: ['b1_cod', 'b2_cod', 'cod_produto'],
      BLING: ['codigo', 'sku', 'codigo_sku'],
      OMIE: ['codigo_produto', 'cprod'],
      TINY: ['codigo', 'sku', 'id_produto'],
      ALTERDATA: ['cdchamada', 'cod_item'],
      SENIOR: ['codpro'],
      SAP: ['matnr', 'material'],
      BLOCO_H_EFD: ['cod_item'],
      MODELO_PORTELA: ['id_item_sku', 'sku'],
    },
    aliases: ['id_item_sku', 'sku', 'cod_item', 'codigo_produto', 'codigo_item', 'cod_prod', 'cprod', 'b1_cod', 'matnr'],
  },
  {
    campo: 'descricao_item',
    presets: {
      DOMINIO: ['nome_produto', 'descricao_produto', 'desc_psv'],
      TOTVS_PROTHEUS: ['b1_desc'],
      BLING: ['descricao', 'nome_produto'],
      OMIE: ['descricao', 'xprod'],
      TINY: ['descricao', 'nome'],
      ALTERDATA: ['nmproduto', 'descricao_item'],
      SENIOR: ['despro'],
      SAP: ['maktx', 'texto_breve_material'],
      BLOCO_H_EFD: ['descr_item'],
      MODELO_PORTELA: ['descricao_item'],
    },
    aliases: ['descricao_item', 'descricao_produto', 'descricao', 'nome_produto', 'descr_item', 'xprod', 'b1_desc', 'maktx'],
  },
  {
    campo: 'ncm',
    presets: {
      DOMINIO: ['ncm', 'classificacao_fiscal', 'nbm'],
      TOTVS_PROTHEUS: ['b1_posipi', 'ncm'],
      BLING: ['ncm', 'classificacao_fiscal'],
      OMIE: ['ncm', 'codigo_ncm'],
      TINY: ['ncm'],
      ALTERDATA: ['cdclassificacaofiscal', 'ncm'],
      SENIOR: ['clafis', 'ncm'],
      SAP: ['steuc', 'ncm'],
      BLOCO_H_EFD: ['cod_ncm', 'ncm'],
      MODELO_PORTELA: ['ncm'],
    },
    aliases: ['ncm', 'codigo_ncm', 'cod_ncm', 'b1_posipi', 'steuc', 'classificacao_fiscal'],
  },
  {
    campo: 'tipo_item_sped',
    presets: {
      DOMINIO: ['tipo_item', 'tipo_sped'],
      TOTVS_PROTHEUS: ['b1_tipo', 'tipo_item'],
      BLOCO_H_EFD: ['tipo_item'],
      MODELO_PORTELA: ['tipo_item_sped'],
    },
    aliases: ['tipo_item_sped', 'tipo_item', 'tipo_sped', 'b1_tipo', 'tipo_mercadoria'],
  },
  {
    campo: 'ind_prop',
    presets: {
      BLOCO_H_EFD: ['ind_prop'],
      DOMINIO: ['indicador_propriedade', 'ind_prop'],
      MODELO_PORTELA: ['ind_prop', 'propriedade_terceiros'],
    },
    aliases: ['ind_prop', 'indicador_propriedade', 'posse_estoque', 'propriedade_terceiros'],
  },
  {
    campo: 'condicao_estado_bem',
    presets: { MODELO_PORTELA: ['condicao_estado_bem'] },
    aliases: ['condicao_estado_bem', 'estado_bem', 'condicao_bem', 'novo_usado'],
  },
  {
    campo: 'is_imovel',
    presets: { MODELO_PORTELA: ['is_imovel'] },
    aliases: ['is_imovel', 'bem_imovel', 'imovel'],
  },
  {
    campo: 'ativo_contrato_concessionaria',
    presets: { MODELO_PORTELA: ['ativo_contrato_concessionaria'] },
    aliases: ['ativo_contrato_concessionaria', 'contrato_concessionaria', 'ifrs_15'],
  },
  {
    campo: 'unidade_medida',
    presets: {
      DOMINIO: ['unidade', 'unid'],
      TOTVS_PROTHEUS: ['b1_um', 'um'],
      BLING: ['unidade', 'un'],
      OMIE: ['unidade', 'ucom'],
      TINY: ['unidade'],
      SENIOR: ['unimed'],
      SAP: ['meins', 'um'],
      BLOCO_H_EFD: ['unid'],
      MODELO_PORTELA: ['unidade_medida'],
    },
    aliases: ['unidade_medida', 'unid', 'unidade', 'um', 'b1_um', 'meins', 'ucom'],
  },
  {
    campo: 'quantidade',
    presets: {
      DOMINIO: ['quantidade', 'qtd_estoque', 'saldo_fisico'],
      TOTVS_PROTHEUS: ['b2_qatu', 'h010_qtd'],
      BLING: ['estoque', 'quantidade', 'saldo'],
      OMIE: ['quantidade', 'saldo_estoque'],
      TINY: ['saldo', 'quantidade'],
      ALTERDATA: ['qtestoque', 'qtd'],
      SENIOR: ['qtdest'],
      SAP: ['menge', 'labst'],
      BLOCO_H_EFD: ['qtd'],
      MODELO_PORTELA: ['quantidade'],
    },
    aliases: ['quantidade', 'qtd', 'qtd_estoque', 'saldo_fisico', 'estoque_atual', 'b2_qatu', 'menge'],
  },
  {
    campo: 'qtd_parcela',
    presets: { MODELO_PORTELA: ['qtd_parcela'] },
    aliases: ['qtd_parcela', 'quantidade_parcela', 'saldo_parcela'],
  },
  {
    campo: 'custo_unitario_irpj',
    presets: {
      DOMINIO: ['valor_unitario', 'custo_unitario'],
      TOTVS_PROTHEUS: ['b2_cm1', 'custo_medio_unit'],
      SAP: ['verpr', 'preco_medio'],
      BLOCO_H_EFD: ['vl_unit'],
      MODELO_PORTELA: ['custo_unitario_irpj'],
    },
    aliases: ['custo_unitario_irpj', 'vl_unit', 'custo_unitario', 'valor_unitario', 'preco_custo', 'b2_cm1', 'verpr'],
  },
  {
    campo: 'custo_total_irpj',
    presets: {
      DOMINIO: ['valor_total', 'custo_total_irpj'],
      TOTVS_PROTHEUS: ['b2_vatu1', 'custo_total'],
      BLING: ['valor_total', 'saldo_valor'],
      SAP: ['salk3', 'valor_total_estoque'],
      BLOCO_H_EFD: ['vl_item', 'vl_item_ir'],
      MODELO_PORTELA: ['custo_total_irpj'],
    },
    aliases: ['custo_total_irpj', 'vl_item', 'vl_item_ir', 'custo_total', 'valor_total_estoque', 'b2_vatu1', 'salk3'],
  },
  {
    campo: 'custo_irpj_parcela',
    presets: { MODELO_PORTELA: ['custo_irpj_parcela'] },
    aliases: ['custo_irpj_parcela', 'valor_parcela_irpj', 'custo_parcela'],
  },
  {
    campo: 'cod_cta',
    presets: {
      TOTVS_PROTHEUS: ['b1_conta', 'cod_cta'],
      SAP: ['saknr', 'hkont'],
      BLOCO_H_EFD: ['cod_cta'],
      MODELO_PORTELA: ['cod_cta', 'cod_cta_contabil'],
    },
    aliases: ['cod_cta', 'cod_cta_contabil', 'conta_contabil', 'b1_conta', 'saknr', 'plano_contas'],
  },
  {
    campo: 'origem_aquisicao',
    presets: { MODELO_PORTELA: ['origem_aquisicao'] },
    aliases: ['origem_aquisicao', 'origem', 'nacional_importado'],
  },
  {
    campo: 'modalidade_aliquota',
    presets: { MODELO_PORTELA: ['modalidade_aliquota'] },
    aliases: ['modalidade_aliquota', 'forma_tributacao', 'ad_valorem_ad_rem'],
  },
  {
    campo: 'tipo_fornecedor',
    presets: { MODELO_PORTELA: ['tipo_fornecedor'] },
    aliases: ['tipo_fornecedor', 'natureza_fornecedor'],
  },
  {
    campo: 'cnpj_cpf_fornecedor',
    presets: {
      DOMINIO: ['cnpj_fornecedor', 'cpf_cnpj_fornecedor'],
      TOTVS_PROTHEUS: ['a2_cgc'],
      MODELO_PORTELA: ['cnpj_cpf_fornecedor'],
    },
    aliases: ['cnpj_cpf_fornecedor', 'cnpj_fornecedor', 'cpf_fornecedor', 'fornecedor_cnpj', 'a2_cgc'],
  },
  {
    campo: 'chave_doc',
    presets: {
      DOMINIO: ['chave_nfe', 'chave_acesso', 'chave_dfe', 'chnfe'],
      TOTVS_PROTHEUS: ['f1_chvnfe', 'chave_nfe'],
      MODELO_PORTELA: [
        'chave_doc',
        'chave_dfe',
        'chavedfe',
        'chave_df_e',
        'chave_nfe',
        'chave_nf_e',
        'chnfe',
        'chaveacesso',
        'chave_acesso',
        'chave_nfe_ou_di',
        'chave_doc_fiscal',
      ],
    },
    aliases: [
      'chave_doc',
      'chave_dfe',
      'chavedfe',
      'chave_df_e',
      'chave_nfe_ou_di',
      'chave_nfe',
      'chave_nf_e',
      'chave_acesso',
      'chaveacesso',
      'chave_acesso_nfe',
      'chave_doc_fiscal',
      'chnfe',
      'chvnfe',
      'f1_chvnfe',
    ],
  },
  {
    campo: 'dt_emissao',
    presets: { MODELO_PORTELA: ['dt_emissao', 'data_emissao'] },
    aliases: ['dt_emissao', 'data_emissao', 'emissao_nf'],
  },
  {
    campo: 'dt_entrada',
    presets: { MODELO_PORTELA: ['dt_entrada', 'data_entrada'] },
    aliases: ['dt_entrada', 'data_entrada', 'entrada_nf'],
  },
  {
    campo: 'status_sefaz',
    presets: { MODELO_PORTELA: ['status_sefaz'] },
    aliases: ['status_sefaz', 'situacao_nfe', 'cstat'],
  },
  {
    campo: 'doc_fiscal_idoneo',
    presets: { MODELO_PORTELA: ['doc_fiscal_idoneo'] },
    aliases: ['doc_fiscal_idoneo', 'documento_idoneo'],
  },
  {
    campo: 'regime_entrada_pis_cofins',
    presets: { MODELO_PORTELA: ['regime_entrada_pis_cofins'] },
    aliases: ['regime_entrada_pis_cofins', 'regime_entrada', 'tributacao_entrada'],
  },
  {
    campo: 'apropriou_cred_2024_2026',
    presets: { MODELO_PORTELA: ['apropriou_cred_2024_2026'] },
    aliases: ['apropriou_cred_2024_2026', 'ja_apropriou_credito'],
  },
  {
    campo: 'pct_elegivel_abertura',
    presets: { MODELO_PORTELA: ['pct_elegivel_abertura', 'percentual_vedacao_parcial'] },
    aliases: ['pct_elegivel_abertura', 'percentual_vedacao_parcial', 'percentual_rateio', 'fator_elegivel'],
  },
  {
    campo: 'desc_est_codigo',
    presets: { MODELO_PORTELA: ['desc_est_codigo'] },
    aliases: ['desc_est_codigo', 'desc_est'],
  },
  {
    campo: 'cst_pis',
    presets: { MODELO_PORTELA: ['cst_pis', 'cst_pis_aplicavel'] },
    aliases: ['cst_pis', 'cst_pis_aplicavel'],
  },
  {
    campo: 'cst_cofins',
    presets: { MODELO_PORTELA: ['cst_cofins', 'cst_cofins_aplicavel'] },
    aliases: ['cst_cofins', 'cst_cofins_aplicavel'],
  },
  {
    campo: 'cst_pis_entrada',
    presets: { MODELO_PORTELA: ['cst_pis_entrada', 'cstpisentrada'] },
    aliases: ['cst_pis_entrada', 'cstpisentrada'],
  },
  {
    campo: 'cst_cofins_entrada',
    presets: { MODELO_PORTELA: ['cst_cofins_entrada', 'cstcofinsentrada'] },
    aliases: ['cst_cofins_entrada', 'cstcofinsentrada'],
  },
  {
    campo: 'dt_aquisicao',
    presets: { MODELO_PORTELA: ['dt_aquisicao', 'data_aquisicao', 'dtaquisicao'] },
    aliases: ['dt_aquisicao', 'data_aquisicao', 'dtaquisicao'],
  },
  {
    campo: 'em_transito',
    presets: { MODELO_PORTELA: ['em_transito', 'emtransito', 'mercadoria_em_transito'] },
    aliases: ['em_transito', 'emtransito', 'mercadoria_em_transito'],
  },
  {
    campo: 'custo_mo_ggf_expurgo',
    presets: { MODELO_PORTELA: ['custo_mo_ggf_expurgo', 'customoggfexpurgo', 'expurgo_mod_ggf'] },
    aliases: ['custo_mo_ggf_expurgo', 'customoggfexpurgo', 'expurgo_mod_ggf', 'custo_mod_ggf'],
  },
  {
    campo: 'valor_devolucao_pre_envio',
    presets: { MODELO_PORTELA: ['valor_devolucao_pre_envio', 'valordevolucaopreenvio', 'devolucao_pre_envio'] },
    aliases: ['valor_devolucao_pre_envio', 'valordevolucaopreenvio', 'devolucao_pre_envio'],
  },
  {
    campo: 'numero_di_duimp',
    presets: { MODELO_PORTELA: ['numero_di_duimp', 'numero_di', 'duimp'] },
    aliases: ['numero_di_duimp', 'numero_di', 'num_di', 'duimp', 'nr_di_duimp'],
  },
  {
    campo: 'item_documento_importacao',
    presets: { MODELO_PORTELA: ['item_documento_importacao', 'adicao_di'] },
    aliases: ['item_documento_importacao', 'adicao_di', 'item_di'],
  },
  {
    campo: 'data_importacao',
    presets: { MODELO_PORTELA: ['data_importacao', 'dt_importacao', 'dt_registro_di'] },
    aliases: ['data_importacao', 'dt_importacao', 'dt_registro_di', 'data_registro_di'],
  },
  {
    campo: 'unidade_tributacao_imp',
    presets: { MODELO_PORTELA: ['unidade_tributacao_imp', 'unid_trib_imp'] },
    aliases: ['unidade_tributacao_imp', 'unid_trib_imp', 'unidade_tributacao_importacao'],
  },
  {
    campo: 'fator_conversao_unid',
    presets: { MODELO_PORTELA: ['fator_conversao_unid', 'fator_conversao'] },
    aliases: ['fator_conversao_unid', 'fator_conversao', 'fator_conv_unid'],
  },
  {
    campo: 'quantidade_importada',
    presets: { MODELO_PORTELA: ['quantidade_importada', 'qtd_importada'] },
    aliases: ['quantidade_importada', 'qtd_importada', 'qtd_di'],
  },
  {
    campo: 'quantidade_saldo_elegivel',
    presets: { MODELO_PORTELA: ['quantidade_saldo_elegivel', 'saldo_elegivel_di'] },
    aliases: ['quantidade_saldo_elegivel', 'qtd_saldo_elegivel', 'saldo_elegivel_di'],
  },
  {
    campo: 'valor_aduaneiro',
    presets: { MODELO_PORTELA: ['valor_aduaneiro', 'vml_aduaneiro'] },
    aliases: ['valor_aduaneiro', 'vml_aduaneiro', 'vl_aduaneiro'],
  },
  {
    campo: 'pis_imp_efetivamente_pago',
    presets: { MODELO_PORTELA: ['pis_imp_efetivamente_pago', 'pis_importacao_pago'] },
    aliases: ['pis_imp_efetivamente_pago', 'pis_importacao_pago', 'pis_imp_pago'],
  },
  {
    campo: 'cofins_imp_paga_bruta',
    presets: { MODELO_PORTELA: ['cofins_imp_paga_bruta', 'cofins_importacao_pago'] },
    aliases: ['cofins_imp_paga_bruta', 'cofins_importacao_pago', 'cofins_imp_pago'],
  },
  {
    campo: 'adicional_cofins_art8_p21_pago',
    presets: { MODELO_PORTELA: ['adicional_cofins_art8_p21_pago', 'adicional_cofins_1pct'] },
    aliases: ['adicional_cofins_art8_p21_pago', 'adicional_cofins_1pct', 'adicional_cofins_p21'],
  },
  {
    campo: 'aliq_pis_imp',
    presets: { MODELO_PORTELA: ['aliq_pis_imp', 'aliquota_pis_imp'] },
    aliases: ['aliq_pis_imp', 'aliquota_pis_imp'],
  },
  {
    campo: 'aliq_cofins_imp_cheia',
    presets: { MODELO_PORTELA: ['aliq_cofins_imp_cheia', 'aliquota_cofins_imp'] },
    aliases: ['aliq_cofins_imp_cheia', 'aliquota_cofins_imp'],
  },
  {
    campo: 'comprovante_recolhimento',
    presets: { MODELO_PORTELA: ['comprovante_recolhimento', 'comprovante_darf_di'] },
    aliases: ['comprovante_recolhimento', 'comprovante_darf_di', 'recibo_recolhimento'],
  },
  {
    campo: 'tipo_componente',
    presets: { MODELO_PORTELA: ['tipo_componente'] },
    aliases: ['tipo_componente', 'natureza_insumo_bom'],
  },
  {
    campo: 'descricao_componente',
    presets: { MODELO_PORTELA: ['descricao_componente'] },
    aliases: ['descricao_componente', 'insumo_bom'],
  },
  {
    campo: 'quantidade_empregada',
    presets: { MODELO_PORTELA: ['quantidade_empregada'] },
    aliases: ['quantidade_empregada', 'qtd_bom'],
  },
  {
    campo: 'custo_empregado',
    presets: { MODELO_PORTELA: ['custo_empregado'] },
    aliases: ['custo_empregado', 'custo_insumo_bom'],
  },
];

function calcularDiceTokens(a: string, b: string): number {
  const ta = a.split('_').filter(Boolean);
  const tb = b.split('_').filter(Boolean);
  if (ta.length === 0 || tb.length === 0) return 0;
  const setB = new Set(tb);
  let inter = 0;
  for (const t of ta) {
    if (setB.has(t)) inter++;
  }
  return (2 * inter) / (ta.length + tb.length);
}

function calcularJaccardTokens(a: string, b: string): number {
  const setA = new Set(a.split('_').filter(Boolean));
  const setB = new Set(b.split('_').filter(Boolean));
  if (setA.size === 0 && setB.size === 0) return 1;
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

function calcularLevenshteinNormalizada(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0 && n === 0) return 1;
  if (m === 0 || n === 0) return 0;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + custo);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  const dist = prev[n];
  return 1 - dist / Math.max(m, n);
}

function scoreSimilaridade(cabNorm: string, alias: string): number {
  if (cabNorm === alias) return 1;
  const dice = calcularDiceTokens(cabNorm, alias);
  const jac = calcularJaccardTokens(cabNorm, alias);
  const lev = calcularLevenshteinNormalizada(cabNorm, alias);
  return Number((0.45 * dice + 0.30 * jac + 0.25 * lev).toFixed(4));
}

function ehNumeroBrOuEn(raw: string): boolean {
  const limpo = raw
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/[\s\u00a0\u202f]+/g, '')
    .replace(/^(?:R\$|BRL|\$)/i, '')
    .replace(/%$/, '');
  if (!limpo) return false;
  return /^-?\d{1,3}(?:\.\d{3})*(?:,\d+)?$/.test(limpo) || /^-?\d+(?:[.,]\d+)?$/.test(limpo);
}

interface SniffResultado {
  campo: CampoDestinoEstoqueErp | null;
  confianca: number;
  tipoFornecedorInferido?: 'PF' | 'PJ_REGIME_NORMAL';
  observacao?: string;
}

function fazerContentSniffingColuna(
  valores: string[],
  cabNorm: string,
  ncmsOficiaisSet: Set<string> | undefined,
  jaTemCnpjEstab: boolean
): SniffResultado {
  const amostra = valores.map((v) => String(v ?? '').trim()).filter((v) => v.length > 0);
  if (amostra.length === 0) {
    return { campo: null, confianca: 0 };
  }
  const total = amostra.length;

  let nChaveValida = 0;
  let nChave44Invalida = 0;
  let nNcmOficial = 0;
  let nCnpjAlfa = 0;
  let nCpfValido = 0;
  let nTipoSped = 0;
  let nIndProp = 0;
  let nCodCta = 0;
  let nData = 0;
  let nNumerico = 0;

  for (const val of amostra) {
    const dig = val.replace(/\D/g, '');
    if (dig.length === 44) {
      if (validarChaveNfeModulo11(dig)) nChaveValida++;
      else nChave44Invalida++;
    }
    if (ncmsOficiaisSet && dig.length === 8 && ncmsOficiaisSet.has(dig)) {
      nNcmOficial++;
    }
    if (ehCnpjAlfanumericoValidoFormato(val)) {
      nCnpjAlfa++;
    }
    if (dig.length === 11 && validarCpfModulo11(dig)) {
      nCpfValido++;
    }
    if (REGEX_DOMINIO_TIPO_ITEM.test(val)) {
      nTipoSped++;
    }
    if (REGEX_DOMINIO_IND_PROP.test(val)) {
      nIndProp++;
    }
    if (REGEX_CONTA_CONTABIL.test(val)) {
      nCodCta++;
    }
    if (REGEX_DATA_ISO.test(val) || REGEX_DATA_BR.test(val)) {
      nData++;
    }
    if (ehNumeroBrOuEn(val)) {
      nNumerico++;
    }
  }

  if (nChaveValida >= 1 && (nChaveValida / total >= 0.35 || nChaveValida >= 3)) {
    return { campo: 'chave_doc', confianca: 0.96, observacao: 'Chave NF-e 44 dígitos (Mod-11 válido)' };
  }
  if ((nChaveValida + nChave44Invalida) / total >= 0.35 && nChave44Invalida > 0) {
    return {
      campo: 'chave_doc',
      confianca: 0.72,
      observacao: 'Possível chave NF-e 44 dígitos com falha no DV Módulo 11',
    };
  }
  if (ncmsOficiaisSet && nNcmOficial / total >= 0.6) {
    return { campo: 'ncm', confianca: 0.94, observacao: 'NCM 8 dígitos validado na tabela oficial' };
  }
  if (nCpfValido / total >= 0.6) {
    return {
      campo: 'cnpj_cpf_fornecedor',
      confianca: 0.93,
      tipoFornecedorInferido: 'PF',
      observacao: 'CPF válido detectado (fornecedor PF)',
    };
  }
  if (nCnpjAlfa / total >= 0.6) {
    const hintsFornecedor = /forn|emit|terc/.test(cabNorm);
    const campoCnpj: CampoDestinoEstoqueErp =
      hintsFornecedor || jaTemCnpjEstab ? 'cnpj_cpf_fornecedor' : 'cnpj_estabelecimento';
    return {
      campo: campoCnpj,
      confianca: 0.91,
      tipoFornecedorInferido: campoCnpj === 'cnpj_cpf_fornecedor' ? 'PJ_REGIME_NORMAL' : undefined,
      observacao: 'CNPJ numérico/alfanumérico de 14 caracteres detectado',
    };
  }
  if (nCodCta / total >= 0.6) {
    return { campo: 'cod_cta', confianca: 0.90, observacao: 'Máscara contábil hierárquica detectada' };
  }
  if (nTipoSped / total >= 0.7 && amostra.some((v) => v.length === 2)) {
    return { campo: 'tipo_item_sped', confianca: 0.88, observacao: 'Domínio SPED 00..10/99 detectado' };
  }
  if (nIndProp / total >= 0.8 && !/qtd|quant|valor/.test(cabNorm)) {
    return { campo: 'ind_prop', confianca: 0.84, observacao: 'Domínio IND_PROP {0,1,2} detectado' };
  }
  if (nData / total >= 0.7) {
    const campoData: CampoDestinoEstoqueErp = /import|di\b/.test(cabNorm) ? 'data_importacao' : 'dt_emissao';
    return { campo: campoData, confianca: 0.82, observacao: 'Data ISO/BR detectada na amostra' };
  }
  if (nNumerico / total >= 0.8) {
    const temDecimal = amostra.some((v) => /[.,]\d{2}$/.test(v));
    if (temDecimal) {
      const campoNum: CampoDestinoEstoqueErp = /unit/.test(cabNorm) ? 'custo_unitario_irpj' : 'custo_total_irpj';
      return { campo: campoNum, confianca: 0.62, observacao: 'Coluna monetária inferida por amostra' };
    }
    return { campo: 'quantidade', confianca: 0.60, observacao: 'Coluna quantitativa inferida por amostra' };
  }

  return { campo: null, confianca: 0 };
}

export function detectarMapeamentoColunasErp(params: {
  headers: string[];
  amostraLinhas?: Array<Record<string, unknown> | unknown[]>;
  ncmsOficiaisSet?: Set<string>;
}): ResultadoDeteccaoMapeamento {
  const headers = params.headers ?? [];
  const amostra = (params.amostraLinhas ?? []).slice(0, 50);
  const assinaturaCanonica = gerarAssinaturaCabecalhosNormalizada(headers);

  const presetHits = new Map<PresetErpOrigem, number>();
  const preliminares: SugestaoMapeamentoColuna[] = [];

  for (let idx = 0; idx < headers.length; idx++) {
    const colOrig = String(headers[idx] ?? '');
    const cabNorm = normalizarCabecalho(colOrig);

    // Guarda explícita: colunas auxiliares/informativas nunca são mapeadas automaticamente
    if (ehColunaAuxiliarInformativa(cabNorm)) {
      preliminares.push({
        colunaOriginal: colOrig,
        colunaNormalizada: cabNorm,
        campoSugerido: null,
        confianca: 0,
        requerConfirmacao: false,
        camadaDeteccao: 'NAO_MAPEADO',
        observacao: 'Coluna auxiliar informativa ignorada automaticamente',
      });
      continue;
    }

    // Camada 1: Match exato nos presets
    let matchPreset: { campo: CampoDestinoEstoqueErp; preset: PresetErpOrigem } | null = null;
    for (const def of DICIONARIO_CAMPOS) {
      for (const [presetKey, nomesPreset] of Object.entries(def.presets) as Array<
        [PresetErpOrigem, string[]]
      >) {
        if (nomesPreset.includes(cabNorm)) {
          matchPreset = { campo: def.campo, preset: presetKey };
          presetHits.set(presetKey, (presetHits.get(presetKey) ?? 0) + 1);
          break;
        }
      }
      if (matchPreset) break;
    }

    if (matchPreset) {
      preliminares.push({
        colunaOriginal: colOrig,
        colunaNormalizada: cabNorm,
        campoSugerido: matchPreset.campo,
        confianca: 0.98,
        requerConfirmacao: false,
        camadaDeteccao: 'PRESET_EXATO',
        presetOrigem: matchPreset.preset,
      });
      continue;
    }

    // Camada 2: Fuzzy Matching determinístico
    let melhorFuzzy: { campo: CampoDestinoEstoqueErp; score: number } | null = null;
    for (const def of DICIONARIO_CAMPOS) {
      for (const alias of def.aliases) {
        const s = scoreSimilaridade(cabNorm, alias);
        if (!melhorFuzzy || s > melhorFuzzy.score) {
          melhorFuzzy = { campo: def.campo, score: s };
        }
      }
    }

    if (melhorFuzzy && melhorFuzzy.score >= 0.80) {
      preliminares.push({
        colunaOriginal: colOrig,
        colunaNormalizada: cabNorm,
        campoSugerido: melhorFuzzy.campo,
        confianca: melhorFuzzy.score,
        requerConfirmacao: false,
        camadaDeteccao: 'FUZZY',
      });
    } else {
      preliminares.push({
        colunaOriginal: colOrig,
        colunaNormalizada: cabNorm,
        campoSugerido: melhorFuzzy && melhorFuzzy.score >= 0.58 ? melhorFuzzy.campo : null,
        confianca: melhorFuzzy ? melhorFuzzy.score : 0,
        requerConfirmacao: true,
        camadaDeteccao: melhorFuzzy && melhorFuzzy.score >= 0.58 ? 'FUZZY' : 'NAO_MAPEADO',
      });
    }
  }

  // Camada 3: Content Sniffing para colunas sem match forte (<= 0.80) ou genéricas
  const camposComMatchForte = new Set<CampoDestinoEstoqueErp>();
  for (const s of preliminares) {
    if (s.campoSugerido && s.confianca >= 0.80) {
      camposComMatchForte.add(s.campoSugerido);
    }
  }
  let jaTemCnpjEstab = preliminares.some((s) => s.campoSugerido === 'cnpj_estabelecimento');
  const sugestoesComSniff: SugestaoMapeamentoColuna[] = preliminares.map((sug, idx) => {
    if (ehColunaAuxiliarInformativa(sug.colunaNormalizada)) {
      return sug;
    }
    if (sug.confianca >= 0.80 && sug.campoSugerido) {
      return sug;
    }
    const valoresColuna: string[] = amostra.map((linha) => {
      if (Array.isArray(linha)) return String(linha[idx] ?? '');
      return String((linha as Record<string, unknown>)[sug.colunaOriginal] ?? '');
    });

    const sniff = fazerContentSniffingColuna(
      valoresColuna,
      sug.colunaNormalizada,
      params.ncmsOficiaisSet,
      jaTemCnpjEstab
    );
    if (
      sniff.campo &&
      sniff.confianca > sug.confianca &&
      !camposComMatchForte.has(sniff.campo)
    ) {
      if (sniff.campo === 'cnpj_estabelecimento') jaTemCnpjEstab = true;
      return {
        ...sug,
        campoSugerido: sniff.campo,
        confianca: sniff.confianca,
        requerConfirmacao: sniff.confianca < 0.80,
        camadaDeteccao: 'CONTENT_SNIFFING',
        tipoFornecedorInferido: sniff.tipoFornecedorInferido,
        observacao: sniff.observacao,
      };
    }
    return sug;
  });

  // Preset dominante detectado
  let presetDetectado: PresetErpOrigem = 'GENERICO';
  let maxHits = 0;
  for (const [p, hits] of presetHits.entries()) {
    if (hits > maxHits) {
      maxHits = hits;
      presetDetectado = p;
    }
  }

  // Resolução determinística de conflitos: prioridade de camada -> confiança DESC -> índice ASC
  const pesoCamada = (camada: SugestaoMapeamentoColuna['camadaDeteccao']): number => {
    if (camada === 'PRESET_EXATO') return 3;
    if (camada === 'FUZZY') return 2;
    if (camada === 'CONTENT_SNIFFING') return 1;
    return 0;
  };

  const indicesOrdenados = sugestoesComSniff
    .map((s, idx) => ({ s, idx }))
    .filter((item) => item.s.campoSugerido !== null)
    .sort((a, b) => {
      const dp = pesoCamada(b.s.camadaDeteccao) - pesoCamada(a.s.camadaDeteccao);
      if (dp !== 0) return dp;
      if (b.s.confianca !== a.s.confianca) return b.s.confianca - a.s.confianca;
      return a.idx - b.idx;
    });

  const mapeamentoSugerido: Record<string, CampoDestinoEstoqueErp> = {};
  const camposUsados = new Set<CampoDestinoEstoqueErp>();
  const vencedorasPorIdx = new Set<number>();

  for (const { s, idx } of indicesOrdenados) {
    if (s.campoSugerido && !camposUsados.has(s.campoSugerido)) {
      mapeamentoSugerido[s.colunaOriginal] = s.campoSugerido;
      camposUsados.add(s.campoSugerido);
      vencedorasPorIdx.add(idx);
    }
  }

  const sugestoesFinais: SugestaoMapeamentoColuna[] = sugestoesComSniff.map((s, idx) => {
    if (s.campoSugerido && !vencedorasPorIdx.has(idx)) {
      return {
        ...s,
        campoSugerido: null,
        requerConfirmacao: true,
        observacao: `Campo "${s.campoSugerido}" já atribuído a coluna com maior prioridade/confiança`,
      };
    }
    return s;
  });

  const somaConfianca = sugestoesFinais.reduce((acc, s) => acc + s.confianca, 0);
  const confiancaMedia =
    sugestoesFinais.length > 0 ? Number((somaConfianca / sugestoesFinais.length).toFixed(4)) : 0;

  return {
    assinaturaCanonica,
    presetDetectado,
    sugestoes: sugestoesFinais,
    mapeamentoSugerido,
    confiancaMedia,
  };
}
