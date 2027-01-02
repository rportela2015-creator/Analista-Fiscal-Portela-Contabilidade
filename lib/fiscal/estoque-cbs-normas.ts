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

export interface CatalogoNormasEstoqueCbs {
  versao: string;
  atualizado_em: string;
  escopo: string;
  regras_fiscais: RegraFiscalEstoqueCbs[];
  tabela_desc_est: ItemDescEst[];
  escalonamento_adicional_cofins_art8_p21: FaixaAdicionalCofinsArt8P21[];
  grupos_st_monofasico_art605_ii: GrupoStMonofasicoArt605II[];
  csts_credito_permitidos: string[];
  tipos_item_sped: TipoItemSpedEstoqueCbs[];
  notas_exclusoes_art605_ii?: NotaExclusaoArt605II[];
}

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
