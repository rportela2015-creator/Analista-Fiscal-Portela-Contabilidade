/**
 * Contratos TypeScript + Schemas Zod (100% isomórfico DEP-1 — zero imports node:*)
 * Módulo de Crédito Presumido de CBS sobre Estoque de Abertura (31/12/2026) — Arquitetura v2.0.
 */

import { z } from 'zod';

// ============================================================================
// ENUMS E TIPOS DE DOMÍNIO
// ============================================================================

export const StatusElegibilidadeParcelaEnum = z.enum([
  'ELEGIVEL',
  'ELEGIVEL_PARCIAL',
  'INELEGIVEL',
  'PENDENTE_ANALISE',
]);
export type StatusElegibilidadeParcela = z.infer<typeof StatusElegibilidadeParcelaEnum>;

export const MetodoCusteioEstoqueEnum = z.enum(['PEPS', 'CUSTO_MEDIO']);
export type MetodoCusteioEstoque = z.infer<typeof MetodoCusteioEstoqueEnum>;

export const EstadoCreditoEstoqueEnum = z.enum([
  'APURADO',
  'DECLARADO',
  'NAO_APROPRIADO',
  'APROPRIADO',
  'UTILIZADO',
  'ESTORNADO',
  'DISPONIVEL',
  'SUJEITO_PRESCRICAO',
  'EM_DISCUSSAO_JUDICIAL',
]);
export type EstadoCreditoEstoque = z.infer<typeof EstadoCreditoEstoqueEnum>;

export const TipoFornecedorEstoqueEnum = z.enum([
  'PJ_REGIME_NORMAL',
  'PJ_SIMPLES_NACIONAL',
  'PESSOA_FISICA',
  'EXTERIOR',
  'COOPERATIVA',
  'PRODUTOR_RURAL',
  'OUTRO',
]);
export type TipoFornecedorEstoque = z.infer<typeof TipoFornecedorEstoqueEnum>;

export const TipoEventoEstoqueEnum = z.enum([
  'DEV_COMPRA',
  'DEV_VENDA',
  'PERDA_SINISTRO',
  'BONIFICACAO',
  'OUTRO',
]);
export type TipoEventoEstoque = z.infer<typeof TipoEventoEstoqueEnum>;

export const RegimeCbs2027Enum = z.enum([
  'REGULAR',
  'SIMPLES_HIBRIDO_REGULAR',
  'SIMPLES_DAS',
  'IMUNE',
]);
export type RegimeCbs2027 = z.infer<typeof RegimeCbs2027Enum>;

export const RegimeCbs2027InputSchema = z.preprocess((raw) => {
  const norm = String(raw ?? '').trim().toUpperCase();
  if (norm === 'LUCRO_REAL' || norm === 'LUCRO_PRESUMIDO' || norm === 'SIMPLES_EXCESSO_SUBLIMITE') {
    return 'REGULAR';
  }
  if (norm === 'SIMPLES_TRADICIONAL') return 'SIMPLES_DAS';
  return norm;
}, RegimeCbs2027Enum);

export const RegimeEntradaPisCofinsEnum = z.enum([
  'CUMULATIVO',
  'NAO_CUMULATIVO',
  'TRIBUTADO_INTEGRAL_NC',
  'MISTO_RATEIO',
  'ST_MONOFASICO',
  'ALIQUOTA_ZERO',
  'ISENTO',
  'SUSPENSO',
  'IMUNE',
  'SEM_INCIDENCIA',
  'SIMPLES_NACIONAL_2026',
]);
export type RegimeEntradaPisCofins = z.infer<typeof RegimeEntradaPisCofinsEnum>;

export const DataBaseInventarioEnum = z.enum(['2027-02-28', '2026-12-31']);
export type DataBaseInventario = z.infer<typeof DataBaseInventarioEnum>;

export const OrigemAquisicaoEstoqueEnum = z.enum(['NACIONAL', 'IMPORTADO']);
export type OrigemAquisicaoEstoque = z.infer<typeof OrigemAquisicaoEstoqueEnum>;

export const ModalidadeAliquotaEstoqueEnum = z.enum(['AD_VALOREM', 'AD_REM']);
export type ModalidadeAliquotaEstoque = z.infer<typeof ModalidadeAliquotaEstoqueEnum>;

export const TipoComponenteIndustrialEnum = z.enum([
  'MP',
  'EMBALAGEM',
  'MO',
  'ENERGIA',
  'DEPRECIACAO',
  'GGF',
  'OUTROS',
]);
export type TipoComponenteIndustrial = z.infer<typeof TipoComponenteIndustrialEnum>;

export const CondicaoEstadoBemEnum = z.enum(['NOVO', 'USADO']);
export type CondicaoEstadoBem = z.infer<typeof CondicaoEstadoBemEnum>;

export const IndProcEstoqueEnum = z.enum(['1', '3', '9']);
export type IndProcEstoque = z.infer<typeof IndProcEstoqueEnum>;

export const TipoEscritEstoqueEnum = z.enum(['0', '1']);
export type TipoEscritEstoque = z.infer<typeof TipoEscritEstoqueEnum>;

export const StatusLoteEstoqueEnum = z.enum([
  'RASCUNHO',
  'VALIDADO',
  'APURADO',
  'APROVADO',
  'TRANSMITIDO',
  'ARQUIVADO',
]);
export type StatusLoteEstoque = z.infer<typeof StatusLoteEstoqueEnum>;

export type CodIncTrib2026 = 1 | 2 | 3;

// ============================================================================
// HELPERS DETERMINÍSTICOS DE VALIDAÇÃO E NORMALIZAÇÃO
// ============================================================================

/**
 * Limpa separadores (., /, -, espaços), converte para maiúsculas e valida
 * exatamente 14 caracteres alfanuméricos `[0-9A-Z]` (suporta CNPJ numérico e
 * CNPJ alfanumérico vigente a partir de jul/2026).
 */
export function normalizarCnpjAlfanumerico(raw: string): string {
  const limpo = String(raw ?? '')
    .trim()
    .replace(/[.\-/\s]/g, '')
    .toUpperCase();
  if (!/^[0-9A-Z]{14}$/.test(limpo) || /^0{14}$/.test(limpo)) {
    throw new Error(
      `CNPJ inválido (${String(raw ?? '')}): deve conter exatamente 14 caracteres alfanuméricos [0-9A-Z].`
    );
  }
  return limpo;
}

/**
 * Remove pontuação da máscara CNJ (e outros separadores) e valida que o
 * identificador resultante tenha entre 1 e 20 caracteres alfanuméricos (campo NUM_PROC do F159).
 * Ex.: "5001234-56.2025.4.04.7000" -> "50012345620254047000".
 */
export function normalizarNumeroProcessoCnj(raw: string): string {
  const limpo = String(raw ?? '')
    .trim()
    .replace(/[.\-/\s]/g, '')
    .toUpperCase();
  if (!/^[0-9A-Z]{1,20}$/.test(limpo)) {
    throw new Error(
      `Número de processo inválido (${String(raw ?? '')}): após remoção da máscara, deve ter entre 1 e 20 caracteres.`
    );
  }
  return limpo;
}

function normalizarDecimalParaString(val: string | number): string | null {
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return null;
    const str = String(val);
    return /^-?\d+(?:\.\d+)?$/.test(str) ? str : null;
  }
  const limpo = String(val ?? '').trim();
  if (!limpo || !/^-?\d+(?:\.\d+)?$/.test(limpo)) {
    return null;
  }
  return limpo;
}

/**
 * Valida representações decimais de ponto fixo (string ou number finito)
 * preservando string decimal exata para transporte sem perda IEEE 754.
 */
export const DecimalStringSchema = z
  .union([z.string(), z.number()])
  .transform((val, ctx) => {
    const norm = normalizarDecimalParaString(val);
    if (norm === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Valor decimal de ponto fixo inválido (esperada string numérica finita sem notação científica).',
      });
      return z.NEVER;
    }
    return norm;
  });

export const ProporcaoUnitariaSchema = DecimalStringSchema.refine((str) => {
  if (str.startsWith('-')) return false;
  const num = Number(str);
  return Number.isFinite(num) && num >= 0 && num <= 1;
}, 'Proporção (pct_elegivel_abertura) deve estar entre 0 e 1.');

const CnpjAlfanumericoZodSchema = z.string().transform((val, ctx) => {
  try {
    return normalizarCnpjAlfanumerico(val);
  } catch (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : 'CNPJ inválido',
    });
    return z.NEVER;
  }
});

const CnpjOuCpfOpcionalSchema = z
  .string()
  .nullable()
  .optional()
  .transform((val, ctx) => {
    if (val === null || val === undefined || String(val).trim() === '') return null;
    const limpo = String(val)
      .trim()
      .replace(/[.\-/\s]/g, '')
      .toUpperCase();
    if (/^[0-9A-Z]{14}$/.test(limpo) && !/^0{14}$/.test(limpo)) return limpo;
    if (/^\d{11}$/.test(limpo) && !/^0{11}$/.test(limpo)) return limpo;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `CPF/CNPJ do fornecedor inválido (${val}).`,
    });
    return z.NEVER;
  });

const NumeroProcessoCnjSchema = z.string().transform((val, ctx) => {
  try {
    return normalizarNumeroProcessoCnj(val);
  } catch (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : 'Número de processo inválido',
    });
    return z.NEVER;
  }
});

// ============================================================================
// SCHEMAS ZOD DE ENTRADA
// ============================================================================

export const CriarLoteEstoqueSchema = z.preprocess((raw) => {
  if (!raw || typeof raw !== 'object') return raw;
  const obj = { ...(raw as Record<string, unknown>) };
  if (obj.dt_inventario === undefined && obj.dataBaseInventario !== undefined) {
    obj.dt_inventario = obj.dataBaseInventario;
  }
  return obj;
}, z
  .object({
    id: z.string().uuid().optional(),
    empresa_id: z.string().min(1, 'empresa_id é obrigatório'),
    cnpj_matriz: CnpjAlfanumericoZodSchema,
    pa_competencia: z
      .string()
      .regex(
        /^(0[1-8])2027$/,
        'pa_competencia deve estar entre 032027 e 082027 (data-base 2027-02-28) ou 012027 e 062027 (opção 2026-12-31)'
      ),
    tipo_escrit: TipoEscritEstoqueEnum.default('0'),
    num_rec_anterior: z.string().max(41).nullable().optional(),
    regime_cbs_2027: RegimeCbs2027InputSchema,
    regime_irpj_2026: z.string().min(2).max(32),
    cod_inc_trib_2026: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    metodo_custeio: MetodoCusteioEstoqueEnum,
    possui_custos_integrados: z.boolean().default(true),
    dt_inventario: DataBaseInventarioEnum.default('2027-02-28'),
    dt_transmissao_prevista: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    ja_transmitiu_f150: z.boolean().default(false),
    status_lote: StatusLoteEstoqueEnum.default('RASCUNHO'),
    versao_normas: z.string().max(32).nullable().optional(),
    rfb_sqlite_sha256: z.string().max(64).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    const mes = Number(data.pa_competencia.slice(0, 2));
    if (data.dt_inventario === '2027-02-28' && (mes < 3 || mes > 8)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pa_competencia'],
        message:
          'Para data-base pós-STF 2027-02-28 (vigência CBS 01/03/2027), pa_competencia deve estar entre 032027 e 082027 (janela F150 até 31/08/2027).',
      });
    } else if (data.dt_inventario === '2026-12-31' && (mes < 1 || mes > 6)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pa_competencia'],
        message:
          'Para data-base opcional 2026-12-31 (IRPJ/ECF/Bloco H), pa_competencia deve estar entre 012027 e 062027.',
      });
    }
  }));
export type CriarLoteEstoqueInput = z.input<typeof CriarLoteEstoqueSchema>;
export type CriarLoteEstoqueParsed = z.infer<typeof CriarLoteEstoqueSchema>;

export const EstabelecimentoEstoqueInputSchema = z.object({
  id: z.string().uuid().optional(),
  cnpj_estabelecimento: CnpjAlfanumericoZodSchema,
  uf: z.string().length(2).toUpperCase().nullable().optional(),
  inscricao_estadual: z.string().max(32).nullable().optional(),
  is_matriz: z.boolean().default(false),
});
export type EstabelecimentoEstoqueInput = z.input<typeof EstabelecimentoEstoqueInputSchema>;

export const InventarioItemInputSchema = z.object({
  id: z.string().uuid().optional(),
  estabelecimento_id: z.string().uuid(),
  cod_deposito: z.string().min(1).max(60).default('PRINCIPAL'),
  id_item_sku: z.string().min(1).max(60),
  descricao_item: z.string().min(1).max(255),
  ncm: z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v === '' || /^\d{8}$/.test(v), 'NCM deve conter 8 dígitos')
    .nullable()
    .optional(),
  is_imovel: z.boolean().default(false),
  tipo_item_sped: z.string().regex(/^(0\d|10|99)$/, 'tipo_item_sped inválido'),
  ind_prop: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(0),
  condicao_estado_bem: CondicaoEstadoBemEnum.default('NOVO'),
  unidade_medida: z.string().min(1).max(16),
  quantidade: DecimalStringSchema,
  custo_unitario_irpj: DecimalStringSchema,
  custo_total_irpj: DecimalStringSchema,
  ajuste_vrl_avp: DecimalStringSchema.default('0'),
  cod_cta: z.string().max(255).nullable().optional(),
  ativo_contrato_concessionaria: z.boolean().default(false),
  origem_dado: z.string().max(32).default('PLANILHA_ERP'),
});
export type InventarioItemInput = z.input<typeof InventarioItemInputSchema>;

export const ParcelaEstoqueInputSchema = z.object({
  id: z.string().uuid().optional(),
  inventario_item_id: z.string().uuid(),
  origem_aquisicao: OrigemAquisicaoEstoqueEnum,
  modalidade_aliquota: ModalidadeAliquotaEstoqueEnum.default('AD_VALOREM'),
  tipo_fornecedor: TipoFornecedorEstoqueEnum,
  cnpj_cpf_fornecedor: CnpjOuCpfOpcionalSchema,
  tipo_doc_fiscal: z.string().max(16).nullable().optional(),
  chave_doc: z.string().max(44).nullable().optional(),
  dt_emissao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  dt_entrada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  status_sefaz: z.string().max(32).nullable().optional(),
  doc_fiscal_idoneo: z.boolean().default(false),
  regime_comprador_aquisicao: z.string().max(32).nullable().optional(),
  regime_entrada_pis_cofins: RegimeEntradaPisCofinsEnum,
  apropriou_cred_2024_2026: z.boolean().default(false),
  pct_elegivel_abertura: ProporcaoUnitariaSchema.default('1'),
  qtd_parcela: DecimalStringSchema,
  custo_irpj_parcela: DecimalStringSchema,
  desc_est_codigo: z.string().max(10).nullable().optional(),
  cst_pis: z.string().max(2).nullable().optional(),
  cst_cofins: z.string().max(2).nullable().optional(),
  cst_pis_entrada: z.string().max(2).nullable().optional(),
  cst_cofins_entrada: z.string().max(2).nullable().optional(),
  dt_aquisicao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  em_transito: z.boolean().optional(),
  custo_mo_ggf_expurgo: DecimalStringSchema.nullable().optional(),
  valor_devolucao_pre_envio: DecimalStringSchema.nullable().optional(),
  status_elegibilidade: StatusElegibilidadeParcelaEnum.default('PENDENTE_ANALISE'),
  motivo_classificacao: z.string().max(80).nullable().optional(),
  regra_id_aplicada: z.string().max(64).nullable().optional(),
  alerta_processo_sem_transito: z.boolean().default(false),
  metadata_json: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type ParcelaEstoqueInput = z.input<typeof ParcelaEstoqueInputSchema>;

export const ImportacaoDetalheInputSchema = z.object({
  parcela_id: z.string().uuid(),
  numero_di_duimp: z.string().min(1).max(32),
  item_documento_importacao: z.string().max(32).nullable().optional(),
  data_importacao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  unidade_tributacao_imp: z.string().max(16).nullable().optional(),
  fator_conversao_unid: DecimalStringSchema.default('1'),
  quantidade_importada: DecimalStringSchema,
  quantidade_saldo_elegivel: DecimalStringSchema,
  valor_aduaneiro: DecimalStringSchema,
  pis_imp_efetivamente_pago: DecimalStringSchema,
  cofins_imp_paga_bruta: DecimalStringSchema,
  adicional_cofins_art8_p21_pago: DecimalStringSchema.default('0'),
  aliq_pis_imp: DecimalStringSchema.nullable().optional(),
  aliq_cofins_imp_cheia: DecimalStringSchema.nullable().optional(),
  aliq_adicional_aplicada: DecimalStringSchema.nullable().optional(),
  comprovante_recolhimento: z.string().max(120).nullable().optional(),
});
export type ImportacaoDetalheInput = z.input<typeof ImportacaoDetalheInputSchema>;

export const ComposicaoIndustrialInputSchema = z.object({
  id: z.string().uuid().optional(),
  inventario_item_id: z.string().uuid(),
  componente_parcela_id: z.string().uuid().nullable().optional(),
  tipo_componente: TipoComponenteIndustrialEnum,
  descricao_componente: z.string().min(1).max(255),
  quantidade_empregada: DecimalStringSchema,
  custo_empregado: DecimalStringSchema,
  elegivel_composicao: z.boolean().default(false),
});
export type ComposicaoIndustrialInput = z.input<typeof ComposicaoIndustrialInputSchema>;

export const ProcessoReferenciadoInputSchema = z.object({
  id: z.string().uuid().optional(),
  num_proc: NumeroProcessoCnjSchema,
  ind_proc: IndProcEstoqueEnum,
  transito_em_julgado: z.boolean().default(false),
  dt_transito_em_julgado: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  ind_nat_acao: z.string().max(8).nullable().optional(),
  desc_dec_jud: z.string().nullable().optional(),
  dt_sent_adm: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  id_sec_jud: z.string().max(60).nullable().optional(),
  id_vara: z.string().max(16).nullable().optional(),
  escopo_json: z.record(z.string(), z.unknown()).default({}),
  aliq_pis_auth: DecimalStringSchema.nullable().optional(),
  aliq_cofins_auth: DecimalStringSchema.nullable().optional(),
  cst_auth: z.string().max(2).nullable().optional(),
});
export type ProcessoReferenciadoInput = z.input<typeof ProcessoReferenciadoInputSchema>;

export const EventoEstoqueInputSchema = z.object({
  id: z.string().uuid().optional(),
  estabelecimento_id: z.string().uuid().nullable().optional(),
  parcela_id: z.string().uuid().nullable().optional(),
  tipo_evento: TipoEventoEstoqueEnum,
  chave_doc_origem: z.string().max(44).nullable().optional(),
  dt_emissao_origem: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  chave_doc_evento: z.string().max(44).nullable().optional(),
  dt_hora_evento: z.string().min(10),
  quantidade_evento: DecimalStringSchema,
  valor_fiscal_evento: DecimalStringSchema,
  momento_corte: z.string().max(32).default('PRE_TRANSMISSAO'),
  credito_afetado: DecimalStringSchema.default('0'),
  status_processamento: z.string().max(24).default('PENDENTE'),
});
export type EventoEstoqueInput = z.input<typeof EventoEstoqueInputSchema>;

export const TemplateErpInputSchema = z.object({
  id: z.string().uuid().optional(),
  empresa_id: z.string().min(1).nullable().optional(),
  nome_template: z.string().min(1).max(120),
  erp_origem: z.string().max(60).nullable().optional(),
  headers_sha256: z.string().regex(/^[0-9a-f]{64}$/i, 'headers_sha256 deve ser hash SHA-256 hex de 64 caracteres'),
  mapeamento_json: z.record(z.string(), z.unknown()),
});
export type TemplateErpInput = z.input<typeof TemplateErpInputSchema>;

// ============================================================================
// CONTRATOS DE RESULTADO DE APURAÇÃO E LEITURA COMPLETA
// ============================================================================

export interface ResumoApuracaoLoteInput {
  status_lote?: StatusLoteEstoque;
  versao_normas?: string | null;
  rfb_sqlite_sha256?: string | null;
  credito_legal_total: string;
  credito_escriturado_total: string;
  diferenca_arredondamento: string;
  credito_contingente_judicial: string;
  aprovado_por?: string | null;
  aprovado_em?: string | null;
}

export interface AgrupamentoF150Input {
  id?: string;
  estabelecimento_id: string;
  chave_agrupamento: string;
  nat_bc_cred?: string;
  desc_est: string;
  modalidade_aliquota: ModalidadeAliquotaEstoque;
  unidade_medida_grupo: string;
  cod_cta?: string | null;
  cst_pis: string;
  aliq_pis: string;
  cst_cofins: string;
  aliq_cofins: string;
  vl_tot_est: string;
  est_imp: string;
  vl_bc_est: string;
  vl_bc_men_est: string;
  vl_cred_pis: string;
  vl_cred_cofins: string;
  credito_legal_apurado: string;
  credito_escriturado: string;
  diferenca_arredondamento: string;
  processos_f159_json?: unknown[];
}

export interface MemoriaCalculoInput {
  id?: string;
  parcela_id: string;
  agrupamento_f150_id?: string | null;
  unidade: string;
  v_tot: string;
  est_imp: string;
  v_elegivel: string;
  pis_mensal: string;
  cofins_mensal: string;
  cbs_total_legal: string;
  cbs_contingente_judicial?: string;
  status_elegibilidade: StatusElegibilidadeParcela;
  motivo_detalhado: string;
  regra_id?: string | null;
  content_hash_sha256: string;
}

export interface Cronograma12xInput {
  id?: string;
  numero_parcela: number;
  competencia: string;
  valor_parcela: string;
  debito_cbs_projetado?: string | null;
  valor_utilizado?: string;
  valor_estornado?: string;
  saldo_disponivel_acumulado?: string;
  status_parcela?: string;
}

export interface MovimentacaoCreditoInput {
  id?: string;
  cronograma_id?: string | null;
  evento_id?: string | null;
  estado_credito: EstadoCreditoEstoque;
  competencia: string;
  valor: string;
  observacao?: string | null;
}

export interface LoteEstoqueCbsRecord {
  id: string;
  empresa_id: string;
  cnpj_matriz: string;
  pa_competencia: string;
  tipo_escrit: TipoEscritEstoque;
  num_rec_anterior: string | null;
  regime_cbs_2027: string;
  regime_irpj_2026: string;
  cod_inc_trib_2026: number;
  metodo_custeio: MetodoCusteioEstoque;
  possui_custos_integrados: boolean;
  dt_inventario: string;
  data_base_inventario?: DataBaseInventario;
  dt_transmissao_prevista: string | null;
  dt_transmissao_efetiva: string | null;
  ja_transmitiu_f150: boolean;
  status_lote: string;
  versao_normas: string | null;
  rfb_sqlite_sha256: string | null;
  content_hash_sha256: string | null;
  credito_legal_total: string | null;
  credito_escriturado_total: string | null;
  diferenca_arredondamento: string | null;
  credito_contingente_judicial: string | null;
  aprovado_por: string | null;
  aprovado_em: string | null;
  created_at: string;
  updated_at: string;
}

export interface TemplateErpRecord {
  id: string;
  empresa_id: string | null;
  nome_template: string;
  erp_origem: string | null;
  headers_sha256: string;
  mapeamento_json: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface LoteEstoqueCbsCompleto {
  lote: LoteEstoqueCbsRecord;
  estabelecimentos: Record<string, unknown>[];
  itens: Record<string, unknown>[];
  parcelas: Record<string, unknown>[];
  detalhesImportacao: Record<string, unknown>[];
  composicoes: Record<string, unknown>[];
  processos: Record<string, unknown>[];
  eventos: Record<string, unknown>[];
  agrupamentosF150: Record<string, unknown>[];
  memorias: Record<string, unknown>[];
  cronograma12x: Record<string, unknown>[];
  movimentacoes: Record<string, unknown>[];
  auditoriaLog: Record<string, unknown>[];
  ultimaConciliacaoSped?: ResultadoConciliacaoSpedLote | null;
}

// ============================================================================
// SCHEMAS ZOD DE SANEAMENTO FINO E ATUALIZAÇÃO DE CABEÇALHO (ETAPA E7A)
// ============================================================================

export const AtualizarCabecalhoLoteSchema = z
  .object({
    cod_inc_trib_2026: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    regime_cbs_2027: RegimeCbs2027InputSchema.optional(),
    regime_irpj_2026: z.string().trim().min(2).max(32).optional(),
    metodo_custeio: MetodoCusteioEstoqueEnum.optional(),
    dt_inventario: DataBaseInventarioEnum.optional(),
    dataBaseInventario: DataBaseInventarioEnum.optional(),
    pa_competencia: z
      .string()
      .regex(
        /^(0[1-8])2027$/,
        'pa_competencia deve estar entre 032027 e 082027 (2027-02-28) ou 012027 e 062027 (2026-12-31)'
      )
      .optional(),
    dt_transmissao_prevista: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    possui_custos_integrados: z.boolean().optional(),
    tipo_escrit: TipoEscritEstoqueEnum.optional(),
    num_rec_anterior: z.string().trim().max(41).nullable().optional(),
    justificativa: z.string().trim().max(500).optional(),
    responsavel: z.string().trim().min(2).max(120).optional(),
    reapurarAposSalvar: z.boolean().default(false),
  })
  .superRefine((val, ctx) => {
    const dt = val.dataBaseInventario ?? val.dt_inventario;
    if (!dt || !val.pa_competencia) return;
    const mes = Number(val.pa_competencia.slice(0, 2));
    if (dt === '2027-02-28' && (mes < 3 || mes > 8)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pa_competencia'],
        message: 'Para data-base 2027-02-28 (pós-STF), pa_competencia deve estar entre 032027 e 082027.',
      });
    } else if (dt === '2026-12-31' && (mes < 1 || mes > 6)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pa_competencia'],
        message: 'Para data-base opcional 2026-12-31 (IRPJ/ECF), pa_competencia deve estar entre 012027 e 062027.',
      });
    }
  });
export type AtualizarCabecalhoLoteInput = z.input<typeof AtualizarCabecalhoLoteSchema>;

export const DecisaoTipoItem0506Enum = z.enum(['PENDENTE', 'ELEGIVEL', 'INELEGIVEL']);
export type DecisaoTipoItem0506 = z.infer<typeof DecisaoTipoItem0506Enum>;

export const DetalheImportacaoSaneamentoSchema = z.object({
  numero_di_duimp: z.string().trim().min(1).max(32),
  item_documento_importacao: z.string().trim().max(32).nullable().optional(),
  data_importacao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  unidade_tributacao_imp: z.string().trim().max(16).nullable().optional(),
  fator_conversao_unid: DecimalStringSchema.default('1'),
  quantidade_importada: DecimalStringSchema,
  quantidade_saldo_elegivel: DecimalStringSchema,
  valor_aduaneiro: DecimalStringSchema,
  pis_imp_efetivamente_pago: DecimalStringSchema,
  cofins_imp_paga_bruta: DecimalStringSchema,
  adicional_cofins_art8_p21_pago: DecimalStringSchema.default('0'),
  aliq_pis_imp: DecimalStringSchema.nullable().optional(),
  aliq_cofins_imp_cheia: DecimalStringSchema.nullable().optional(),
  comprovante_recolhimento: z.string().trim().max(120).nullable().optional(),
});

export const ComposicaoIndustrialSaneamentoItemSchema = z.object({
  id: z.string().uuid().optional(),
  tipo_componente: TipoComponenteIndustrialEnum,
  descricao_componente: z.string().trim().min(1).max(255),
  quantidade_empregada: DecimalStringSchema,
  custo_empregado: DecimalStringSchema,
  elegivel_composicao: z.boolean().optional(),
});

export const SaneamentoFinoParcelaSchema = z.object({
  tipo_item_sped: z.string().regex(/^(0\d|10|99)$/, 'tipo_item_sped inválido').optional(),
  ind_prop: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  condicao_estado_bem: CondicaoEstadoBemEnum.optional(),
  origem_aquisicao: OrigemAquisicaoEstoqueEnum.optional(),
  tipo_fornecedor: TipoFornecedorEstoqueEnum.optional(),
  regime_entrada_pis_cofins: RegimeEntradaPisCofinsEnum.optional(),
  pct_elegivel_abertura: ProporcaoUnitariaSchema.optional(),
  chave_doc: z.string().trim().max(44).nullable().optional(),
  doc_fiscal_idoneo: z.boolean().optional(),
  desc_est_codigo: z.string().trim().max(10).nullable().optional(),
  cod_cta: z.string().trim().max(255).nullable().optional(),
  cst_pis: z.string().trim().regex(/^\d{2}$/, 'cst_pis deve ter 2 dígitos').nullable().optional(),
  cst_cofins: z.string().trim().regex(/^\d{2}$/, 'cst_cofins deve ter 2 dígitos').nullable().optional(),
  decisao_tipo_item_05_06: DecisaoTipoItem0506Enum.optional(),
  confirmar_chave_alternativa: z.boolean().optional(),
  detalhe_importacao: DetalheImportacaoSaneamentoSchema.optional(),
  composicao_industrial: z.array(ComposicaoIndustrialSaneamentoItemSchema).max(200).optional(),
  justificativa: z
    .string()
    .trim()
    .min(10, 'Justificativa fiscal obrigatória com mínimo de 10 caracteres (Art. 606 §§ 3º–4º).')
    .max(500),
  responsavel: z.string().trim().min(2, 'Responsável obrigatório (mínimo 2 caracteres).').max(120),
  reapurarAposSalvar: z.boolean().default(false),
});
export type SaneamentoFinoParcelaInput = z.input<typeof SaneamentoFinoParcelaSchema>;

export const AlteracoesSaneamentoLoteSchema = z
  .object({
    regime_entrada_pis_cofins: RegimeEntradaPisCofinsEnum.optional(),
    desc_est_codigo: z.string().trim().max(10).nullable().optional(),
    cod_cta: z.string().trim().max(255).nullable().optional(),
    cst_pis: z.string().trim().regex(/^\d{2}$/).nullable().optional(),
    cst_cofins: z.string().trim().regex(/^\d{2}$/).nullable().optional(),
    pct_elegivel_abertura: ProporcaoUnitariaSchema.optional(),
    doc_fiscal_idoneo: z.boolean().optional(),
    confirmar_chave_alternativa: z.boolean().optional(),
    decisao_tipo_item_05_06: DecisaoTipoItem0506Enum.optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'Informe ao menos um campo em alteracoes para aplicar em lote.',
  });

export const SaneamentoLoteParcelasSchema = z.object({
  parcelaIds: z
    .array(z.string().uuid('parcelaIds deve conter apenas UUIDs válidos.'))
    .min(1, 'Selecione ao menos uma parcela.')
    .max(500, 'Máximo de 500 parcelas por operação em lote.'),
  alteracoes: AlteracoesSaneamentoLoteSchema,
  justificativa: z
    .string()
    .trim()
    .min(10, 'Justificativa fiscal obrigatória com mínimo de 10 caracteres.')
    .max(500),
  responsavel: z.string().trim().min(2, 'Responsável obrigatório.').max(120),
  reapurarAposSalvar: z.boolean().default(false),
});
export type SaneamentoLoteParcelasInput = z.input<typeof SaneamentoLoteParcelasSchema>;

// ──────────────────────────────────────────────────────────────────────────────
// Etapa E7B — Contratos SPED/ECD, Conciliação Cruzada e Radar Preventivo PUC
// ──────────────────────────────────────────────────────────────────────────────

export type TipoArquivoSpedDetectado =
  | 'EFD_ICMS_IPI'
  | 'ECD'
  | 'EFD_CONTRIBUICOES'
  | 'DESCONHECIDO';

export const ConciliarSpedOpcoesSchema = z.object({
  aplicarBloqueioAntiDuploCredito: z.boolean().default(false),
  aplicarEnriquecimentoBlocoHErp: z.boolean().default(false),
  aplicarSugestoesBlocoK: z.boolean().default(false),
  reapurarAposConciliar: z.boolean().default(false),
  responsavel: z.string().trim().min(2).max(120).optional(),
});
export type ConciliarSpedOpcoes = z.input<typeof ConciliarSpedOpcoesSchema>;
export type ConciliarSpedOpcoesResolved = z.output<typeof ConciliarSpedOpcoesSchema>;

export interface SpedIdentificacaoArquivo {
  tipo: TipoArquivoSpedDetectado;
  nomeArquivo?: string;
  cnpj: string;
  ie?: string | null;
  nomeEmpresa?: string | null;
  dtIni?: string | null;
  dtFin?: string | null;
  versaoLeiaute?: string | null;
  qtdLinhas: number;
}

export interface Item0200Sped {
  codItem: string;
  descrItem: string;
  codBarra?: string | null;
  unidInv?: string | null;
  tipoItem?: string | null;
  codNcm?: string | null;
  cest?: string | null;
}

export interface ItemBlocoHParseado {
  codItem: string;
  descrItem?: string | null;
  tipoItem?: string | null;
  codNcm?: string | null;
  unid: string;
  qtd: string;
  vlUnit: string;
  vlItem: string;
  indProp: '0' | '1' | '2';
  codPart?: string | null;
  txtCompl?: string | null;
  codCta?: string | null;
  vlItemIr?: string | null;
  dtInv?: string | null;
  motInv?: string | null;
}

export interface ResultadoBlocoH {
  identificacao: SpedIdentificacaoArquivo;
  dtInv?: string | null;
  motInv?: string | null;
  vlInvTotal?: string | null;
  itens0200: Record<string, Item0200Sped>;
  itensH010: ItemBlocoHParseado[];
  alertas: string[];
}

export interface InsumoBomBlocoK {
  codItemAcabado: string;
  codItemComp: string;
  qtdCompPorUnidade: string;
  perdaPct?: string | null;
  tipoItemComp?: string | null;
  descrComp?: string | null;
  codNcmComp?: string | null;
}

export interface RegistroK200 {
  dtEst: string;
  codItem: string;
  qtd: string;
  indEst: '0' | '1' | '2';
  codPart?: string | null;
}

export interface OrdemProducaoK230 {
  codDocOp?: string | null;
  codItem: string;
  qtdEnc: string;
}

export interface ConsumoK235 {
  codItem: string;
  qtd: string;
  codInsSubst?: string | null;
  codItemAcabado?: string | null;
  codDocOp?: string | null;
  qtdAcabadaOp?: string | null;
}

export interface ResultadoBlocoK {
  identificacao: SpedIdentificacaoArquivo;
  dtIni?: string | null;
  dtFin?: string | null;
  itens0200: Record<string, Item0200Sped>;
  insumos0210: InsumoBomBlocoK[];
  estoquesK200: RegistroK200[];
  ordensK230: OrdemProducaoK230[];
  consumosK235: ConsumoK235[];
  alertas: string[];
}

export interface ContaPlanoEcd {
  codCta: string;
  codNat?: string | null;
  indCta?: string | null;
  nivel?: number | null;
  codCtaSup?: string | null;
  ctaNome: string;
}

export interface SaldoContaEcdI155 {
  codCta: string;
  codCcus?: string | null;
  dtIni?: string | null;
  dtFin?: string | null;
  vlSldIni: string;
  indDcIni?: 'D' | 'C' | null;
  vlDeb: string;
  vlCred: string;
  vlSldFin: string;
  indDcFin: 'D' | 'C';
  vlSldFinAssinado: string;
  ctaNome?: string | null;
}

export interface ResultadoEcd {
  identificacao: SpedIdentificacaoArquivo;
  dtIni?: string | null;
  dtFin?: string | null;
  contasI050: Record<string, ContaPlanoEcd>;
  saldosI155: SaldoContaEcdI155[];
  alertas: string[];
}

export interface DocumentoC100Contrib {
  indOper: '0' | '1';
  chvNfe?: string | null;
  numDoc?: string | null;
  dtDoc?: string | null;
  codSit?: string | null;
}

export interface ItemC170Contrib {
  codItem: string;
  descrCompl?: string | null;
  cstPis?: string | null;
  vlBcPis?: string | null;
  vlPis?: string | null;
  cstCofins?: string | null;
  vlBcCofins?: string | null;
  vlCofins?: string | null;
  cfop?: string | null;
  codCta?: string | null;
  chvNfe?: string | null;
  numDoc?: string | null;
  dtDoc?: string | null;
}

export interface SaldoCreditoPeriodoContrib {
  registroOrigem: '1100' | '1500';
  tributo: 'PIS' | 'COFINS';
  perApuCred: string;
  origCred: string;
  cnpjSuc?: string | null;
  codCred: string;
  vlCredApu: string;
  vlCredExtApu?: string | null;
  vlTotCredApu: string;
  vlCredDescPaAnt: string;
  vlCredPerPaAnt: string;
  vlCredDcompPaAnt: string;
  sdCredDispEfd: string;
  vlCredDescEfd: string;
  vlCredPerEfd: string;
  vlCredDcompEfd: string;
  vlCredTrans: string;
  vlCredOut: string;
  sldCredFim: string;
}

export interface ResultadoEfdContribuicoes {
  identificacao: SpedIdentificacaoArquivo;
  periodoApuracao?: string | null;
  codIncTrib?: string | null;
  indRegCum?: string | null;
  estabelecimentos0140: Array<{ codEst?: string | null; cnpj: string; nome?: string | null }>;
  itensC170: ItemC170Contrib[];
  saldos1100: SaldoCreditoPeriodoContrib[];
  saldos1500: SaldoCreditoPeriodoContrib[];
  alertas: string[];
}

export type StatusDivergenciaBlocoH =
  | 'CONCILIADO'
  | 'DIVERGENCIA_QUANTIDADE'
  | 'DIVERGENCIA_VALOR'
  | 'DIVERGENCIA_IND_PROP'
  | 'DIVERGENCIA_NCM'
  | 'SO_NO_BLOCO_H'
  | 'SO_NO_ERP';

export interface DivergenciaBlocoHErp {
  codItem: string;
  descricao?: string | null;
  status: StatusDivergenciaBlocoH;
  qtdErp: string;
  qtdBlocoH: string;
  diferencaQtd: string;
  vlErp: string;
  vlBlocoH: string;
  diferencaValor: string;
  indPropErp?: string | null;
  indPropBlocoH?: string | null;
  codCtaBlocoH?: string | null;
  ncmErp?: string | null;
  ncmBlocoH?: string | null;
  acaoRecomendada: string;
}

export interface ResultadoConciliacaoBlocoH {
  disponivel: boolean;
  dtInvArquivo?: string | null;
  motInvArquivo?: string | null;
  alertaDataInventario?: string | null;
  totalErp: string;
  totalBlocoH: string;
  diferencaTotal: string;
  qtdItensConciliados: number;
  qtdDivergencias: number;
  qtdSoNoBlocoH: number;
  qtdSoNoErp: number;
  itens: DivergenciaBlocoHErp[];
}

export interface DivergenciaEcdConta {
  codCta: string;
  ctaNome?: string | null;
  saldoEcdI155: string;
  indDcFin?: 'D' | 'C' | null;
  saldoLoteErp: string;
  diferencaValor: string;
  diferencaPercentual: string;
  status: 'CONCILIADO' | 'DIVERGENCIA_CONTA' | 'SEM_VINCULO_COD_CTA' | 'SO_NA_ECD';
  qtdItensSemCodCta: number;
  acaoRecomendada: string;
}

export interface ResultadoConciliacaoEcd {
  disponivel: boolean;
  totalEcdEstoque: string;
  totalLoteComCodCta: string;
  totalLoteSemCodCta: string;
  diferencaTotal: string;
  qtdContasAnalisadas: number;
  qtdContasDivergentes: number;
  itensSemCodCtaPercentual: string;
  contas: DivergenciaEcdConta[];
}

export interface AlertaAntiDuploCreditoItem {
  parcelaId?: string | null;
  codItem: string;
  descricao?: string | null;
  chaveDocNfe?: string | null;
  cstPisEncontrado?: string | null;
  cstCofinsEncontrado?: string | null;
  vlPisCreditadoAnterior: string;
  vlCofinsCreditadoAnterior: string;
  vlSaldoCbsLote: string;
  tipoRisco: 'DUPLO_CREDITO_DIRECTO' | 'SUSPEITA_ITEM_NAO_CUMULATIVO' | 'ALERTA_SIMPLES_HIBRIDO_INFORMATIVO';
  bloqueioRecomendado: boolean;
  justificativa: string;
}

export interface ResultadoAntiDuploCredito {
  disponivel: boolean;
  regimeLote?: string | null;
  simplesHibridoAdi10Aplicavel: boolean;
  qtdParcelasAvaliadas: number;
  qtdAlertasBloqueio: number;
  valorTotalExpostoCbs: string;
  itens: AlertaAntiDuploCreditoItem[];
}

export interface SugestaoComposicaoBlocoKItem {
  codItemAcabado: string;
  descrAcabado?: string | null;
  codItemMp: string;
  descrMp?: string | null;
  codNcmMp?: string | null;
  tipoItemMp?: string | null;
  qtdConsumoPorUnidade: string;
  fatorSugeridoPct: string;
  custoUnitarioMpEstimado?: string | null;
  custoTotalIrpjAcabado?: string | null;
  excedeLimiteIrpj: boolean;
  origemRegistro: '0210' | 'K230/K235';
  aplicavelDiretamente: boolean;
  motivoDescarte?: string | null;
}

export interface ResultadoSugestoesBlocoK {
  disponivel: boolean;
  qtdSugestoesValidas: number;
  qtdDescartadasNaoMpEmbalagem: number;
  sugestoes: SugestaoComposicaoBlocoKItem[];
}

export interface PreviaRegistro1950 {
  registro: '1950';
  indOri: '01' | '02' | '03';
  tributo: 'PIS' | 'COFINS';
  perApuCred: string;
  codCred: string;
  vlCredOrig: string;
  vlCredDisp: string;
  grupoNatureza: 'GRUPO_100_TRIBUTADO_NAO_DESONERADO' | 'GRUPO_200_300_DESONERADO_EXP';
  alertaNormativo?: string | null;
}

export interface PreviaRegistro1959 {
  registro: '1959';
  codCred: string;
  tributo: 'PIS' | 'COFINS';
  tipoUso: 'COMPENSACAO_NAO_DESONERADA' | 'COMPENSACAO_CBS_2027' | 'RESSARCIMENTO';
  vlUtil: string;
  observacao: string;
}

export interface ResultadoRadarPuc1950_1959 {
  disponivel: boolean;
  fundamentoLegal: string;
  saldoPisRemanescente1100: string;
  saldoCofinsRemanescente1500: string;
  saldoTotalGrupo100: string;
  saldoTotalGrupo200_300: string;
  previas1950: PreviaRegistro1950[];
  previas1959: PreviaRegistro1959[];
  avisosPreventivos: string[];
}

export interface AplicacaoConciliacaoResumo {
  bloqueiosAntiDuploCreditoAplicados: number;
  parcelasEnriquecidasBlocoH: number;
  composicoesBlocoKAplicadas: number;
  reapuracaoExecutada: boolean;
}

export interface ResultadoConciliacaoSpedLote {
  conciliacaoId: string;
  loteId: string;
  executadoEm: string;
  responsavel: string;
  cnpjLote: string;
  arquivosProcessados: SpedIdentificacaoArquivo[];
  avisosGlobais: string[];
  blocoH: ResultadoConciliacaoBlocoH;
  ecd: ResultadoConciliacaoEcd;
  antiDuploCredito: ResultadoAntiDuploCredito;
  blocoK: ResultadoSugestoesBlocoK;
  radarPuc: ResultadoRadarPuc1950_1959;
  aplicacoes: AplicacaoConciliacaoResumo;
}
