/**
 * Motor Puro Determinístico de Paridade & Reduções RTC (DEP-1 / ADR003)
 *
 * Resolve percentuais reais de redução de IBS e CBS por CST e cClassTrib a partir
 * de public/data/reforma.json e executa todos os cálculos locais de paridade
 * (Regime Regular e Simples Nacional) exclusivamente via DecimalHalfEven.
 *
 * Fronteira DEP-1: zero imports de node:*.
 */

import reformaRaw from '../../public/data/reforma.json';
import type Decimal from 'decimal.js';
import {
  DecimalHalfEven,
  arredondarMoedaRfb,
  arredondarMoedaRfbNum,
} from '../math/decimal-fiscal';

export interface ReducaoCClassTribRtc {
  cst: string;
  cClassTrib: string;
  reducaoIbsPct: number;
  reducaoCbsPct: number;
  origemRegra: 'CST_DESONERADO' | 'REFORMA_JSON' | 'PADRAO_INTEGRAL';
  descricaoTipo?: string;
}

export interface EntradaCalculoParidadeRegular {
  baseCalculo: number | string;
  ano: number;
  cst?: string | null;
  cClassTrib?: string | null;
  valorIs?: number | string | null;
}

export interface ResultadoParidadeLocalRegular {
  baseCalculo: string;
  aliquotaIbsEstadual: string;
  aliquotaIbsMunicipal: string;
  aliquotaCbs: string;
  valorIbsEstadual: string;
  valorIbsMunicipal: string;
  valorIbsTotal: string;
  valorCbs: string;
  valorImpostoSeletivo: string;
  valorTotal: string;
  reducaoIbsPct: number;
  reducaoCbsPct: number;
}

export interface EntradaCalculoParidadeSimples {
  baseCalculo: number | string;
  ano?: number;
  cst?: string | null;
  cClassTrib?: string | null;
  valorIs?: number | string | null;
}

export interface ResultadoParidadeLocalSimples {
  baseCalculo: string;
  aliquotaCbsSn: string;
  aliquotaIbsSn: string;
  valorCbsSn: string;
  valorIbsSn: string;
  valorImpostoSeletivo: string;
  valorTotal: string;
  reducaoIbsPct: number;
  reducaoCbsPct: number;
}

interface ClassificacaoReformaSimples {
  c?: string;
  cst?: string;
  tt?: string;
}

const CST_DESONERADO_100 = new Set(['400', '410', '510', '550']);
const MAPA_REDUCAO_CCLASSTRIB = new Map<
  string,
  { ibs: number; cbs: number; cst: string; tt?: string }
>();

const listaClassificacoes = Array.isArray(
  (reformaRaw as unknown as { classificacoes?: ClassificacaoReformaSimples[] })?.classificacoes
)
  ? (reformaRaw as unknown as { classificacoes: ClassificacaoReformaSimples[] }).classificacoes
  : [];

function parseReducaoFromTipoTexto(tt?: string, cst?: string): { ibs: number; cbs: number } {
  const cNorm = String(cst ?? '').replace(/\D/g, '').padStart(3, '0').slice(0, 3);
  if (CST_DESONERADO_100.has(cNorm)) {
    return { ibs: 100, cbs: 100 };
  }
  const txt = String(tt ?? '').trim();
  if (!txt) return { ibs: 0, cbs: 0 };
  if (/Al[ií]quota zero apenas CBS e reduzida em 60% para IBS/i.test(txt)) {
    return { ibs: 60, cbs: 100 };
  }
  if (/Al[ií]quota zero/i.test(txt)) {
    return { ibs: 100, cbs: 100 };
  }
  const m = txt.match(/reduzid[ao]s?\s+em\s+(\d{1,3})\s*%/i);
  if (m) {
    const pct = Math.min(100, Math.max(0, Number(m[1])));
    return { ibs: pct, cbs: pct };
  }
  return { ibs: 0, cbs: 0 };
}

for (const item of listaClassificacoes) {
  const cod = String(item?.c ?? '').replace(/\D/g, '').padStart(6, '0').slice(0, 6);
  if (!cod || cod === '000000') continue;
  const red = parseReducaoFromTipoTexto(item.tt, item.cst);
  MAPA_REDUCAO_CCLASSTRIB.set(cod, {
    ibs: red.ibs,
    cbs: red.cbs,
    cst: String(item.cst ?? '000'),
    tt: item.tt,
  });
}

export function resolverReducaoCClassTribRtc(
  cst?: string | null,
  cClassTrib?: string | null
): ReducaoCClassTribRtc {
  const cstClean = String(cst ?? '').replace(/\D/g, '').padStart(3, '0').slice(0, 3);
  const cClassClean = String(cClassTrib ?? '').replace(/\D/g, '').padStart(6, '0').slice(0, 6);

  if (cstClean && CST_DESONERADO_100.has(cstClean)) {
    return {
      cst: cstClean,
      cClassTrib: cClassClean || '000000',
      reducaoIbsPct: 100,
      reducaoCbsPct: 100,
      origemRegra: 'CST_DESONERADO',
    };
  }

  const entry = MAPA_REDUCAO_CCLASSTRIB.get(cClassClean);
  if (entry) {
    return {
      cst: cstClean || entry.cst,
      cClassTrib: cClassClean,
      reducaoIbsPct: entry.ibs,
      reducaoCbsPct: entry.cbs,
      origemRegra: 'REFORMA_JSON',
      descricaoTipo: entry.tt,
    };
  }

  return {
    cst: cstClean || '000',
    cClassTrib: cClassClean || '000001',
    reducaoIbsPct: 0,
    reducaoCbsPct: 0,
    origemRegra: 'PADRAO_INTEGRAL',
  };
}

function aliquotaEfetivaHalfEven(aliquotaBasePct: number, reducaoPct: number): Decimal {
  const fator = new DecimalHalfEven(100).minus(reducaoPct).dividedBy(100);
  return new DecimalHalfEven(aliquotaBasePct).times(fator);
}

export function calcularParidadeLocalRegimeRegular(
  entrada: EntradaCalculoParidadeRegular
): ResultadoParidadeLocalRegular {
  const bcDec = new DecimalHalfEven(arredondarMoedaRfbNum(entrada.baseCalculo));
  const reducao = resolverReducaoCClassTribRtc(entrada.cst, entrada.cClassTrib);

  const pCbsBase = entrada.ano >= 2027 ? 10.4 : 0.9;
  const pIbsEstBase = entrada.ano >= 2027 ? 0.05 : 0.1;
  const pIbsMunBase = entrada.ano >= 2027 ? 0.05 : 0.0;

  const pCbsEf = aliquotaEfetivaHalfEven(pCbsBase, reducao.reducaoCbsPct);
  const pIbsEstEf = aliquotaEfetivaHalfEven(pIbsEstBase, reducao.reducaoIbsPct);
  const pIbsMunEf = aliquotaEfetivaHalfEven(pIbsMunBase, reducao.reducaoIbsPct);

  const vCbsDec = bcDec.times(pCbsEf).dividedBy(100).toDecimalPlaces(2);
  const vIbsEstDec = bcDec.times(pIbsEstEf).dividedBy(100).toDecimalPlaces(2);
  const vIbsMunDec = bcDec.times(pIbsMunEf).dividedBy(100).toDecimalPlaces(2);
  const vIbsTotDec = vIbsEstDec.plus(vIbsMunDec).toDecimalPlaces(2);
  const vIsDec = new DecimalHalfEven(Math.max(0, arredondarMoedaRfbNum(entrada.valorIs ?? 0))).toDecimalPlaces(2);
  const vTotDec = vCbsDec.plus(vIbsTotDec).plus(vIsDec).toDecimalPlaces(2);

  return {
    baseCalculo: arredondarMoedaRfb(bcDec.toNumber()),
    aliquotaIbsEstadual: pIbsEstEf.toDecimalPlaces(4).toFixed(2),
    aliquotaIbsMunicipal: pIbsMunEf.toDecimalPlaces(4).toFixed(2),
    aliquotaCbs: pCbsEf.toDecimalPlaces(4).toFixed(2),
    valorIbsEstadual: arredondarMoedaRfb(vIbsEstDec.toNumber()),
    valorIbsMunicipal: arredondarMoedaRfb(vIbsMunDec.toNumber()),
    valorIbsTotal: arredondarMoedaRfb(vIbsTotDec.toNumber()),
    valorCbs: arredondarMoedaRfb(vCbsDec.toNumber()),
    valorImpostoSeletivo: arredondarMoedaRfb(vIsDec.toNumber()),
    valorTotal: arredondarMoedaRfb(vTotDec.toNumber()),
    reducaoIbsPct: reducao.reducaoIbsPct,
    reducaoCbsPct: reducao.reducaoCbsPct,
  };
}

export function calcularParidadeLocalSimples(
  entrada: EntradaCalculoParidadeSimples
): ResultadoParidadeLocalSimples {
  const bcDec = new DecimalHalfEven(arredondarMoedaRfbNum(entrada.baseCalculo));
  const reducao = resolverReducaoCClassTribRtc(entrada.cst, entrada.cClassTrib);

  const pCbsBase = 1.1612;
  const pIbsBase = 0.0129;

  const pCbsEf = aliquotaEfetivaHalfEven(pCbsBase, reducao.reducaoCbsPct);
  const pIbsEf = aliquotaEfetivaHalfEven(pIbsBase, reducao.reducaoIbsPct);

  const vCbsDec = bcDec.times(pCbsEf).dividedBy(100).toDecimalPlaces(2);
  const vIbsDec = bcDec.times(pIbsEf).dividedBy(100).toDecimalPlaces(2);
  const vIsDec = new DecimalHalfEven(Math.max(0, arredondarMoedaRfbNum(entrada.valorIs ?? 0))).toDecimalPlaces(2);
  const vTotDec = vCbsDec.plus(vIbsDec).toDecimalPlaces(2);

  return {
    baseCalculo: arredondarMoedaRfb(bcDec.toNumber()),
    aliquotaCbsSn: pCbsEf.toDecimalPlaces(4).toFixed(4),
    aliquotaIbsSn: pIbsEf.toDecimalPlaces(4).toFixed(4),
    valorCbsSn: arredondarMoedaRfb(vCbsDec.toNumber()),
    valorIbsSn: arredondarMoedaRfb(vIbsDec.toNumber()),
    valorImpostoSeletivo: arredondarMoedaRfb(vIsDec.toNumber()),
    valorTotal: arredondarMoedaRfb(vTotDec.toNumber()),
    reducaoIbsPct: reducao.reducaoIbsPct,
    reducaoCbsPct: reducao.reducaoCbsPct,
  };
}
