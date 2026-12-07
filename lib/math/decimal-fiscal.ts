/**
 * Camada de Precisão Numérica Fiscal — Alinhada ao ADR003 da Receita Federal do Brasil (RTC)
 *
 * Utiliza o algoritmo Banker's Rounding (ROUND_HALF_EVEN) com 28 dígitos de precisão,
 * evitando discrepâncias de ponto flutuante IEEE 754 e garantindo conformidade
 * com a Calculadora RTC e interoperabilidade com backends em Java/Go.
 */

import Decimal from 'decimal.js';

// Instâncias isoladas para não contaminar a configuração global do Decimal
export const DecimalHalfEven = Decimal.clone({
  rounding: Decimal.ROUND_HALF_EVEN,
  precision: 28,
});

export const DecimalHalfUp = Decimal.clone({
  rounding: Decimal.ROUND_HALF_UP,
  precision: 28,
});

/**
 * Arredonda valor monetário conforme ADR003 da RFB (HALF_EVEN para 2 casas decimais).
 * Retorna string formatada fixa (ex.: "93.17"), ideal para tráfego JSON e mensageria fiscal.
 */
export function arredondarMoedaRfb(valor: string | number): string {
  if (valor === undefined || valor === null || valor === '') return '0.00';
  const d = new DecimalHalfEven(valor);
  if (!d.isFinite()) return '0.00';
  return d.toFixed(2);
}

/**
 * Retorna o valor monetário arredondado como número JS (para computações numéricas locais).
 */
export function arredondarMoedaRfbNum(valor: string | number): number {
  return Number(arredondarMoedaRfb(valor));
}

/**
 * Formata alíquota percentual preservando a precisão necessária sem truncamento prematuro.
 */
export function arredondarAliquotaRfb(valor: string | number, casas: number = 4): string {
  const zeroFmt = new DecimalHalfEven(0).toFixed(casas);
  if (valor === undefined || valor === null || valor === '') return zeroFmt;
  const d = new DecimalHalfEven(valor);
  if (!d.isFinite()) return zeroFmt;
  return d.toFixed(casas);
}

/**
 * Soma item a item já arredondados individualmente em 2 casas (HALF_EVEN),
 * conforme a regra estrita de fechamento de totais da NF-e e do ADR003 da RFB.
 */
export function somarDecimaisRfb(valores: Array<string | number>): string {
  let total = new DecimalHalfEven(0);
  for (const v of valores) {
    const itemArredondado = arredondarMoedaRfb(v);
    total = total.plus(new DecimalHalfEven(itemArredondado));
  }
  return total.toFixed(2);
}

/**
 * Multiplica base e alíquota percentual (ex: valor * (aliq / 100)) com precisão de 28 dígitos
 * e arredonda o resultado em HALF_EVEN para 2 casas.
 */
export function calcularTributoRfb(base: string | number, aliqPct: string | number): string {
  const b = new DecimalHalfEven(base || 0);
  const a = new DecimalHalfEven(aliqPct || 0).dividedBy(100);
  if (!b.isFinite() || !a.isFinite()) return '0.00';
  return b.times(a).toFixed(2);
}

/**
 * Alias numérico determinístico em ROUND_HALF_EVEN (ADR003 RFB).
 */
export function r2HalfEven(valor: string | number): number {
  return arredondarMoedaRfbNum(valor);
}

/**
 * Rateia um valorTotal positivo proporcionalmente aos pesos usando o Método dos Maiores Restos
 * (Hamilton) em centavos inteiros com DecimalHalfEven.
 * Garante fechamento exato ao centavo (soma === valorTotal), zero valores negativos e 0 para pesos <= 0.
 */
export function ratearProporcionalRfb(pesos: number[], valorTotal: number): number[] {
  if (!Array.isArray(pesos) || pesos.length === 0) return [];
  if (typeof valorTotal !== 'number' || !Number.isFinite(valorTotal) || valorTotal <= 0) {
    return pesos.map(() => 0);
  }

  const totalCents = new DecimalHalfEven(valorTotal).mul(100).toDecimalPlaces(0).toNumber();
  if (!Number.isFinite(totalCents) || totalCents <= 0) {
    return pesos.map(() => 0);
  }

  const pesosNorm = pesos.map((p) => (typeof p === 'number' && Number.isFinite(p) && p > 0 ? p : 0));
  const somaPesos = pesosNorm.reduce((acc, p) => acc.plus(new DecimalHalfEven(p)), new DecimalHalfEven(0));
  if (somaPesos.lte(0)) {
    return pesos.map(() => 0);
  }

  const resultadosCents = new Array<number>(pesos.length).fill(0);
  const ativos: Array<{ idx: number; peso: number; resto: InstanceType<typeof DecimalHalfEven> }> = [];
  let somaFloor = 0;

  for (let i = 0; i < pesosNorm.length; i++) {
    const p = pesosNorm[i];
    if (p <= 0) continue;
    const cota = new DecimalHalfEven(totalCents).mul(p).div(somaPesos);
    const floor = cota.floor().toNumber();
    const resto = cota.minus(floor);
    resultadosCents[i] = floor;
    somaFloor += floor;
    ativos.push({ idx: i, peso: p, resto });
  }

  const sobraCents = Math.max(0, totalCents - somaFloor);
  ativos.sort((a, b) => {
    const cmpResto = b.resto.cmp(a.resto);
    if (cmpResto !== 0) return cmpResto;
    if (b.peso !== a.peso) return b.peso - a.peso;
    return b.idx - a.idx;
  });

  for (let k = 0; k < sobraCents && k < ativos.length; k++) {
    resultadosCents[ativos[k].idx] += 1;
  }

  return resultadosCents.map((c) => new DecimalHalfEven(c).div(100).toNumber());
}
