/**
 * Motor Determinístico do Simples Nacional (LC nº 123/2006 + LC nº 214/2025).
 * 100% isomórfico (DEP-1: zero `node:*`).
 * Todos os cálculos em `DecimalHalfEven` (ADR003 — tolerância 0 centavos).
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import {
  ALIQUOTA_CBS_2027_PADRAO_PCT,
  ALIQUOTA_IBS_2027_PADRAO_PCT,
} from '../marco-legal';

export interface PartilhaSimplesFaixa {
  irpj: number;
  csll: number;
  cofins: number;
  pis: number;
  cpp: number;
  icms?: number;
  iss?: number;
}

export interface FaixaTabelaSimples {
  faixa: number;
  limiteSuperior: number;
  aliquotaNominalPct: number;
  deducao: number;
  partilhaPct: PartilhaSimplesFaixa;
}

export const TABELA_ANEXO_I_COMERCIO: readonly FaixaTabelaSimples[] = [
  { faixa: 1, limiteSuperior: 180000, aliquotaNominalPct: 4.0, deducao: 0, partilhaPct: { irpj: 5.5, csll: 3.5, cofins: 12.74, pis: 2.76, cpp: 41.5, icms: 34.0 } },
  { faixa: 2, limiteSuperior: 360000, aliquotaNominalPct: 7.3, deducao: 5940, partilhaPct: { irpj: 5.5, csll: 3.5, cofins: 12.74, pis: 2.76, cpp: 41.5, icms: 34.0 } },
  { faixa: 3, limiteSuperior: 720000, aliquotaNominalPct: 9.5, deducao: 13860, partilhaPct: { irpj: 5.5, csll: 3.5, cofins: 12.74, pis: 2.76, cpp: 42.0, icms: 33.5 } },
  { faixa: 4, limiteSuperior: 1800000, aliquotaNominalPct: 10.7, deducao: 22500, partilhaPct: { irpj: 5.5, csll: 3.5, cofins: 12.74, pis: 2.76, cpp: 42.0, icms: 33.5 } },
  { faixa: 5, limiteSuperior: 3600000, aliquotaNominalPct: 14.3, deducao: 87300, partilhaPct: { irpj: 5.5, csll: 3.5, cofins: 12.74, pis: 2.76, cpp: 42.0, icms: 33.5 } },
  { faixa: 6, limiteSuperior: 4800000, aliquotaNominalPct: 19.0, deducao: 378000, partilhaPct: { irpj: 13.5, csll: 10.0, cofins: 28.27, pis: 6.13, cpp: 42.1, icms: 0.0 } },
];

export const TABELA_ANEXO_III_SERVICOS: readonly FaixaTabelaSimples[] = [
  { faixa: 1, limiteSuperior: 180000, aliquotaNominalPct: 6.0, deducao: 0, partilhaPct: { irpj: 4.0, csll: 3.5, cofins: 12.82, pis: 2.78, cpp: 43.4, iss: 33.5 } },
  { faixa: 2, limiteSuperior: 360000, aliquotaNominalPct: 11.2, deducao: 9360, partilhaPct: { irpj: 4.0, csll: 3.5, cofins: 14.05, pis: 3.05, cpp: 43.4, iss: 32.0 } },
  { faixa: 3, limiteSuperior: 720000, aliquotaNominalPct: 13.5, deducao: 17640, partilhaPct: { irpj: 4.0, csll: 3.5, cofins: 13.64, pis: 2.96, cpp: 43.4, iss: 32.5 } },
  { faixa: 4, limiteSuperior: 1800000, aliquotaNominalPct: 16.0, deducao: 35640, partilhaPct: { irpj: 4.0, csll: 3.5, cofins: 13.64, pis: 2.96, cpp: 43.4, iss: 32.5 } },
  { faixa: 5, limiteSuperior: 3600000, aliquotaNominalPct: 21.0, deducao: 125640, partilhaPct: { irpj: 4.0, csll: 3.5, cofins: 12.82, pis: 2.78, cpp: 43.4, iss: 33.5 } },
  { faixa: 6, limiteSuperior: 4800000, aliquotaNominalPct: 33.0, deducao: 648000, partilhaPct: { irpj: 35.0, csll: 15.0, cofins: 16.03, pis: 3.47, cpp: 30.5, iss: 0.0 } },
];

export interface EntradaApuracaoSimplesNacional {
  anexo?: 'I' | 'III';
  rbt12: number;
  valorReceita: number;
  modalidade?: 'TRADICIONAL' | 'HIBRIDO';
  ano?: number;
  segregarIcmsSt?: boolean;
  segregarPisCofinsMonofasico?: boolean;
  /** Cesta básica com alíquota zero de PIS/COFINS (Lei 10.925/04): NÃO segrega/zera no DAS (SC COSIT 102/2015). */
  aliquotaZeroCestaBasica?: boolean;
  faixaIsentaIcmsPr?: boolean;
  transferenciaMesmoTitular?: boolean;
  b2bPermiteCreditoSn?: boolean;
  reducaoIvaPct?: number;
  aliqCbsRefPct?: number;
  aliqIbsRefPct?: number;
  creditoIvaEntrada?: number;
  ivaEntradaNaoRecuperavel?: number;
}

export interface ResultadoApuracaoSimplesNacional {
  anexo: 'I' | 'III';
  faixa: number;
  aliquotaNominalPct: number;
  deducao: number;
  aliquotaEfetivaCheiaPct: number;
  aliquotaDasAplicadaPct: number;
  aliquotaIcmsOuIssPct: number;
  pCredSnPct: number;
  vCredIcmsSn: number;
  valorIcmsOuIssNoDas: number;
  valorDas: number;
  bcIbsCbs: number;
  vCbsDebito: number;
  vIbsDebito: number;
  vIvaDebitoTotal: number;
  vNfTotal: number;
  saldoIva: number;
  cargaTotalTributaria: number;
}

function localizarFaixa(tabela: readonly FaixaTabelaSimples[], rbt12: number): FaixaTabelaSimples {
  for (const f of tabela) {
    if (rbt12 <= f.limiteSuperior) return f;
  }
  return tabela[tabela.length - 1];
}

/**
 * Calcula a apuração completa do Simples Nacional (Tradicional ou Híbrido),
 * respeitando PGDAS-D (ST, Monofásico CST 04 vs. Alíquota Zero SC COSIT 102/2015),
 * isenção estadual Faixa 1 PR (CSOSN 103), transferência LC 204/2023 (CSOSN 400),
 * e base de cálculo do IBS/CBS por fora (LC 214/2025 art. 12 § 2º).
 */
export function calcularApuracaoSimplesNacional(
  params: EntradaApuracaoSimplesNacional
): ResultadoApuracaoSimplesNacional {
  const anexo = params.anexo === 'III' ? 'III' : 'I';
  const tabela = anexo === 'III' ? TABELA_ANEXO_III_SERVICOS : TABELA_ANEXO_I_COMERCIO;
  const rbtDec = new DecimalHalfEven(Math.max(1, params.rbt12 || 1));
  const f = localizarFaixa(tabela, rbtDec.toNumber());
  const receitaDec = new DecimalHalfEven(Math.max(0, params.valorReceita || 0)).toDecimalPlaces(2);
  const ano = typeof params.ano === 'number' && Number.isFinite(params.ano) ? Math.trunc(params.ano) : 2026;
  const ehHibrido = params.modalidade === 'HIBRIDO';

  // Alíquota efetiva cheia = ((RBT12 * Nominal) - Dedução) / RBT12
  const aliqEfetivaDec = DecimalHalfEven.max(
    0,
    rbtDec.mul(f.aliquotaNominalPct).div(100).minus(f.deducao).div(rbtDec).mul(100)
  );

  // Transferência entre estabelecimentos do mesmo titular (LC 204/2023): receita não tributada
  if (params.transferenciaMesmoTitular) {
    return {
      anexo,
      faixa: f.faixa,
      aliquotaNominalPct: f.aliquotaNominalPct,
      deducao: f.deducao,
      aliquotaEfetivaCheiaPct: aliqEfetivaDec.toDecimalPlaces(4).toNumber(),
      aliquotaDasAplicadaPct: 0,
      aliquotaIcmsOuIssPct: 0,
      pCredSnPct: 0,
      vCredIcmsSn: 0,
      valorIcmsOuIssNoDas: 0,
      valorDas: 0,
      bcIbsCbs: 0,
      vCbsDebito: 0,
      vIbsDebito: 0,
      vIvaDebitoTotal: 0,
      vNfTotal: receitaDec.toNumber(),
      saldoIva: 0,
      cargaTotalTributaria: 0,
    };
  }

  const pctIcmsOuIssPartilha = new DecimalHalfEven(anexo === 'III' ? (f.partilhaPct.iss ?? 0) : (f.partilhaPct.icms ?? 0));
  const pctPisCofinsPartilha = new DecimalHalfEven(f.partilhaPct.pis).plus(f.partilhaPct.cofins);

  // Atenção normativa (EC 132/2023 ADCT): em 2027-2028 ICMS e ISS permanecem integrais;
  // apenas PIS/COFINS são expurgados no DAS Híbrido (redução gradual de ICMS/ISS começa em 2029).
  const fatorIcmsOuIssRestante2027 =
    ano >= 2033 ? new DecimalHalfEven(0) :
    ano === 2032 ? new DecimalHalfEven('0.60') :
    ano === 2031 ? new DecimalHalfEven('0.70') :
    ano === 2030 ? new DecimalHalfEven('0.80') :
    ano === 2029 ? new DecimalHalfEven('0.90') :
    new DecimalHalfEven(1);

  const icmsOuIssZerado = Boolean(params.segregarIcmsSt) || Boolean(params.faixaIsentaIcmsPr && anexo === 'I');
  const pisCofinsZeradoPorMono = Boolean(params.segregarPisCofinsMonofasico);
  const pisCofinsExpurgadoHibrido = ehHibrido && ano >= 2027;

  let pctDeduzirPartilha = new DecimalHalfEven(0);
  if (icmsOuIssZerado) {
    pctDeduzirPartilha = pctDeduzirPartilha.plus(pctIcmsOuIssPartilha);
  } else if (ehHibrido && ano >= 2029) {
    pctDeduzirPartilha = pctDeduzirPartilha.plus(
      pctIcmsOuIssPartilha.mul(new DecimalHalfEven(1).minus(fatorIcmsOuIssRestante2027))
    );
  }

  // Monofásico (CST 04) segrega PIS/COFINS no DAS; alíquota zero da cesta básica (Lei 10.925/04) NÃO segrega.
  // No Híbrido 2027+, PIS/COFINS já são expurgados (evitar dupla dedução).
  if (pisCofinsZeradoPorMono || pisCofinsExpurgadoHibrido) {
    pctDeduzirPartilha = pctDeduzirPartilha.plus(pctPisCofinsPartilha);
  }

  const fatorDasDec = DecimalHalfEven.max(0, new DecimalHalfEven(100).minus(pctDeduzirPartilha)).div(100);
  const aliqDasAplicadaDec = aliqEfetivaDec.mul(fatorDasDec);
  const aliqDasArred4 = aliqDasAplicadaDec.toDecimalPlaces(4);
  const valorDas = receitaDec.mul(aliqDasArred4).div(100).toDecimalPlaces(2).toNumber();

  // Parcela ICMS/ISS efetivamente paga dentro do DAS
  const aliqIcmsOuIssEfetivaDec = icmsOuIssZerado
    ? new DecimalHalfEven(0)
    : aliqEfetivaDec.mul(pctIcmsOuIssPartilha).div(100).mul(fatorIcmsOuIssRestante2027);
  const valorIcmsOuIssNoDas = receitaDec.mul(aliqIcmsOuIssEfetivaDec).div(100).toDecimalPlaces(2).toNumber();

  const podeTransferirCredSn =
    anexo === 'I' &&
    !icmsOuIssZerado &&
    Boolean(params.b2bPermiteCreditoSn) &&
    aliqIcmsOuIssEfetivaDec.gt(0);

  const pCredSnPct = podeTransferirCredSn ? aliqIcmsOuIssEfetivaDec.toDecimalPlaces(2).toNumber() : 0;
  const vCredIcmsSn = podeTransferirCredSn ? valorIcmsOuIssNoDas : 0;

  // Base e débito IBS/CBS no SN Híbrido 2027+ (LC 214/2025 art. 12, § 2º: exclui ICMS/ISS no DAS)
  let bcIbsCbs = 0;
  let vCbsDebito = 0;
  let vIbsDebito = 0;
  let vIvaDebitoTotal = 0;

  if (ehHibrido && ano >= 2027) {
    const bcDec = DecimalHalfEven.max(0, receitaDec.minus(valorIcmsOuIssNoDas)).toDecimalPlaces(2);
    bcIbsCbs = bcDec.toNumber();
    const fatorRed = DecimalHalfEven.max(
      0,
      new DecimalHalfEven(1).minus(new DecimalHalfEven(params.reducaoIvaPct ?? 0).div(100))
    );
    const aliqCbsEf = new DecimalHalfEven(params.aliqCbsRefPct ?? ALIQUOTA_CBS_2027_PADRAO_PCT).mul(fatorRed).div(100);
    const aliqIbsEf = new DecimalHalfEven(params.aliqIbsRefPct ?? ALIQUOTA_IBS_2027_PADRAO_PCT).mul(fatorRed).div(100);

    vCbsDebito = bcDec.mul(aliqCbsEf).toDecimalPlaces(2).toNumber();
    vIbsDebito = bcDec.mul(aliqIbsEf).toDecimalPlaces(2).toNumber();
    vIvaDebitoTotal = new DecimalHalfEven(vCbsDebito).plus(vIbsDebito).toDecimalPlaces(2).toNumber();
  }

  const vNfTotal = receitaDec.plus(vIvaDebitoTotal).toDecimalPlaces(2).toNumber();
  const credEntrada = ehHibrido && ano >= 2027 ? Math.max(0, params.creditoIvaEntrada ?? 0) : 0;
  const saldoIva = ehHibrido && ano >= 2027
    ? new DecimalHalfEven(vIvaDebitoTotal).minus(credEntrada).toDecimalPlaces(2).toNumber()
    : 0;

  const ivaNaoRecup = !ehHibrido ? Math.max(0, params.ivaEntradaNaoRecuperavel ?? 0) : 0;
  const cargaTotalTributaria = ehHibrido && ano >= 2027
    ? new DecimalHalfEven(valorDas).plus(saldoIva).toDecimalPlaces(2).toNumber()
    : new DecimalHalfEven(valorDas).plus(ivaNaoRecup).toDecimalPlaces(2).toNumber();

  return {
    anexo,
    faixa: f.faixa,
    aliquotaNominalPct: f.aliquotaNominalPct,
    deducao: f.deducao,
    aliquotaEfetivaCheiaPct: aliqEfetivaDec.toDecimalPlaces(4).toNumber(),
    aliquotaDasAplicadaPct: aliqDasAplicadaDec.toDecimalPlaces(4).toNumber(),
    aliquotaIcmsOuIssPct: aliqIcmsOuIssEfetivaDec.toDecimalPlaces(4).toNumber(),
    pCredSnPct,
    vCredIcmsSn,
    valorIcmsOuIssNoDas,
    valorDas,
    bcIbsCbs,
    vCbsDebito,
    vIbsDebito,
    vIvaDebitoTotal,
    vNfTotal,
    saldoIva,
    cargaTotalTributaria,
  };
}
