/**
 * Loader tipado e determinístico (100% isomórfico DEP-1 — zero node:*)
 * para o cadastro normativo versionado de Crédito Presumido de CBS sobre
 * Estoque de Abertura em 31/12/2026 (LC 214/2025, Dec. 12.955/2026,
 * Dec. 13.194/2026 e NT EFD-Contribuições 013/2026).
 */

import normasRaw from '../../rules/estoque-cbs-regras.json';

export type CategoriaRegraEstoqueCbs = 'LEGAL' | 'REGULAMENTAR' | 'ESCRITURACAO';

export type TipoCalculoEstoqueCbs =
  | 'PERCENTUAL'
  | 'VALOR_EFETIVO_PAGO'
  | 'TRAVA'
  | 'COMPOSICAO'
  | 'PARCELAMENTO'
  | 'ESCRITURACAO';

export type StatusValidacaoNorma = 'VALIDADA' | 'PENDENTE' | 'REVOGADA';

export type OrigemDescEst = 'NACIONAL' | 'IMPORTADO';
export type FormaTributacaoDescEst = 'AD_VALOREM' | 'AD_REM';
export type RegimeAnteriorDescEst = 'CUMULATIVO' | 'MISTO_RATEIO' | 'ST_MONOFASICO';

export type TratamentoTipoItemSped =
  | 'ELEGIVEL_COM_TRAVAS'
  | 'COMPOSICAO_BOM_MP_EMB'
  | 'PENDENTE_ANALISE'
  | 'INELEGIVEL';

export interface RegraFiscalEstoqueCbs {
  regra_id: string;
  categoria: CategoriaRegraEstoqueCbs;
  fundamento_legal: string;
  descricao: string;
  tipo_calculo: TipoCalculoEstoqueCbs;
  percentual: number | null;
  vigencia_inicio: string;
  vigencia_fim: string | null;
  versao: string;
  status_validacao: StatusValidacaoNorma;
  fonte_oficial: string;
}

export interface ItemDescEst {
  codigo: string;
  descricao: string;
  fundamento_legal: string;
  origem: OrigemDescEst;
  forma_tributacao: FormaTributacaoDescEst;
  regime_anterior: RegimeAnteriorDescEst;
}

export interface FaixaAdicionalCofinsArt8P21 {
  vigencia_inicio: string | null;
  vigencia_fim: string | null;
  aliquota_pct: number;
  fundamento_legal: string;
}

export interface GrupoStMonofasicoArt605II {
  grupo_id: string;
  descricao: string;
  fundamento_legal: string;
  desc_est_associado: string | null;
  prefixos_ncm?: string[];
}

export interface TipoItemSpedEstoqueCbs {
  codigo: string;
  descricao: string;
  tratamento: TratamentoTipoItemSped;
  observacao: string;
}

export interface NotaExclusaoArt605II {
  nota_id: string;
  titulo: string;
  prefixos_ncm: string[];
  fundamento_legal: string;
  tratamento_vigente: string;
  excecao_admitida: string;
  observacao: string;
}

export interface MarcoTemporalStf2027 {
  fundamento_legal: string;
  data_base_padrao: '2027-02-28';
  data_base_opcional_irpj_ecf: '2026-12-31';
  vigencia_cbs_inicio: string;
  janela_f150_inicio: string;
  janela_f150_fim: string;
  pa_competencia_min_2027_02_28: string;
  pa_competencia_max_2027_02_28: string;
  pa_competencia_min_2026_12_31: string;
  pa_competencia_max_2026_12_31: string;
  simples_hibrido_suspensao: string;
}

export interface NotaPrRfb2026 {
  questao: string;
  titulo: string;
  fundamento_legal: string;
  resumo: string;
}

export interface CatalogoNormasEstoqueCbs {
  versao: string;
  atualizado_em: string;
  escopo: string;
  escopo_pos_stf?: string;
  marco_temporal_stf_2027?: MarcoTemporalStf2027;
  notas_pr_rfb_2026_q1_q5?: NotaPrRfb2026[];
  regras_fiscais: RegraFiscalEstoqueCbs[];
  tabela_desc_est: ItemDescEst[];
  escalonamento_adicional_cofins_art8_p21: FaixaAdicionalCofinsArt8P21[];
  grupos_st_monofasico_art605_ii: GrupoStMonofasicoArt605II[];
  csts_credito_permitidos: string[];
  tipos_item_sped: TipoItemSpedEstoqueCbs[];
  notas_exclusoes_art605_ii?: NotaExclusaoArt605II[];
}

export const DATA_BASE_INVENTARIO_PADRAO = '2027-02-28' as const;
export const DATA_BASE_INVENTARIO_OPCIONAL_IRPJ = '2026-12-31' as const;

export interface ResumoConformidadeNormativaEstoqueCbs {
  versao: string;
  atualizadoEm: string;
  escopo: string;
  total: number;
  validadas: number;
  pendentes: number;
  revogadas: number;
  prontidaoBasePct: number;
}

const catalogoNormas = normasRaw as unknown as CatalogoNormasEstoqueCbs;

export function getNormasEstoqueCbs(): CatalogoNormasEstoqueCbs {
  return catalogoNormas;
}

export function getMarcoTemporalEstoqueCbs(): MarcoTemporalStf2027 | null {
  return catalogoNormas.marco_temporal_stf_2027 ?? null;
}

export function obterJanelaPaCompetencia(dataBase?: string | null): {
  min: string;
  max: string;
  dtIniIso: string;
  dtFinIso: string;
  data0500: string;
} {
  if (String(dataBase ?? '').trim().slice(0, 10) === DATA_BASE_INVENTARIO_OPCIONAL_IRPJ) {
    return {
      min: catalogoNormas.marco_temporal_stf_2027?.pa_competencia_min_2026_12_31 ?? '012027',
      max: catalogoNormas.marco_temporal_stf_2027?.pa_competencia_max_2026_12_31 ?? '062027',
      dtIniIso: '2027-01-01',
      dtFinIso: '2027-06-30',
      data0500: '31122026',
    };
  }
  return {
    min: catalogoNormas.marco_temporal_stf_2027?.pa_competencia_min_2027_02_28 ?? '032027',
    max: catalogoNormas.marco_temporal_stf_2027?.pa_competencia_max_2027_02_28 ?? '082027',
    dtIniIso: '2027-03-01',
    dtFinIso: '2027-08-31',
    data0500: '28022027',
  };
}

export function getRegraFiscalPorId(id: string): RegraFiscalEstoqueCbs | null {
  const alvo = String(id ?? '').trim().toUpperCase();
  if (!alvo) return null;
  return (
    catalogoNormas.regras_fiscais.find(
      (regra) => regra.regra_id.toUpperCase() === alvo
    ) ?? null
  );
}

export function getDescEstPorCodigo(codigo: string | number): ItemDescEst | null {
  const codigoNorm = String(codigo ?? '').trim();
  if (!codigoNorm) return null;
  return (
    catalogoNormas.tabela_desc_est.find(
      (item) => item.codigo === codigoNorm
    ) ?? null
  );
}

export function isDescEstAdRem(codigo: string | number): boolean {
  const item = getDescEstPorCodigo(codigo);
  return item?.forma_tributacao === 'AD_REM';
}

export function getAliquotaAdicionalCofinsArt8P21(dataRegistroDiIso: string): number {
  const dataLimpa = String(dataRegistroDiIso ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataLimpa)) return 0;

  for (const faixa of catalogoNormas.escalonamento_adicional_cofins_art8_p21) {
    const aposInicio = !faixa.vigencia_inicio || dataLimpa >= faixa.vigencia_inicio;
    const antesFim = !faixa.vigencia_fim || dataLimpa <= faixa.vigencia_fim;
    if (aposInicio && antesFim) {
      return faixa.aliquota_pct;
    }
  }
  return 0;
}

export function getResumoConformidadeNormativa(): ResumoConformidadeNormativaEstoqueCbs {
  const regras = catalogoNormas.regras_fiscais;
  const total = regras.length;
  let validadas = 0;
  let pendentes = 0;
  let revogadas = 0;

  for (const regra of regras) {
    if (regra.status_validacao === 'VALIDADA') validadas++;
    else if (regra.status_validacao === 'PENDENTE') pendentes++;
    else if (regra.status_validacao === 'REVOGADA') revogadas++;
  }

  const prontidaoBasePct = total > 0 ? Math.round((validadas / total) * 100) : 0;

  return {
    versao: catalogoNormas.versao,
    atualizadoEm: catalogoNormas.atualizado_em,
    escopo: catalogoNormas.escopo,
    total,
    validadas,
    pendentes,
    revogadas,
    prontidaoBasePct,
  };
}
