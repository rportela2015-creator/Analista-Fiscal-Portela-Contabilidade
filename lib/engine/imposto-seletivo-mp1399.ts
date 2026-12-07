/**
 * Motor Temporal Determinístico de Imposto Seletivo — MP nº 1.399/2026 (2027)
 * 100% isomórfico (DEP-1: zero imports de node:fs; aritmética com DecimalHalfEven).
 */

import mp1399Data from '../../rules/imposto-seletivo-mp1399.json';
import { DecimalHalfEven } from '../math/decimal-fiscal';

export interface ConsultaImpostoSeletivoMp1399Input {
  ncm: string;
  dataOperacao: string;
  exTipi?: string;
  veiculoCaminhaoPbtMaiorIgual3500kg?: boolean;
  veiculoSustentavelMdic?: boolean;
  veiculoPcdTeaTaxi?: boolean;
  embarcacaoOuAeronaveEletrica?: boolean;
  volumeAlcoolAnualLitros?: number;
  ajusteSustentabilidadeVeiculoPp?: number;
}

export type CategoriaIsMp1399 =
  | 'NAO_VIGENTE'
  | 'NAO_INCIDENCIA'
  | 'CERVEJAS'
  | 'BEBIDAS_ACUCARADAS'
  | 'BEBIDAS_ALCOOLICAS'
  | 'CIGARROS'
  | 'FUMIGENOS'
  | 'VEICULOS'
  | 'PICAPES'
  | 'AERONAVES'
  | 'EMBARCACOES'
  | 'BENS_MINERAIS_EXTRAIDOS'
  | 'NAO_SUJEITO';

export interface ResultadoImpostoSeletivoMp1399 {
  ncm: string;
  dataOperacao: string;
  vigenciaInicio: string;
  vigente: boolean;
  incide: boolean;
  aliquotaZero: boolean;
  categoria: CategoriaIsMp1399;
  aliquotaInicialPct: number;
  fatorConversao: number;
  aliquotaFinalPct: number;
  aliquotaEspecificaReais: number;
  valorReferenciaVarejoPct?: number;
  reducaoAnexoVIPct?: number;
  motivo: string;
  baseLegal: string;
}

function normalizarNcmDigits(ncm: string): string {
  return String(ncm ?? '').replace(/\D/g, '');
}

function normalizarDataIso(dataOperacao?: string): string {
  const raw = String(dataOperacao ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  return '2026-06-15';
}

function matchPrefixo(ncm: string, prefixos: readonly string[]): boolean {
  return prefixos.some((p) => ncm.startsWith(p));
}

function resolverReducaoAnexoVI(volumeLitros?: number): {
  reducaoPct: number;
  baseLegal?: string;
} {
  if (volumeLitros === undefined || volumeLitros === null || Number.isNaN(volumeLitros) || volumeLitros < 0) {
    return { reducaoPct: 0 };
  }
  const faixas = [...mp1399Data.anexoVI_pequenos_produtores_alcool].sort(
    (a, b) => a.limiteLitrosAno - b.limiteLitrosAno
  );
  for (const f of faixas) {
    if (volumeLitros <= f.limiteLitrosAno) {
      return { reducaoPct: f.reducaoPct, baseLegal: f.baseLegal };
    }
  }
  return { reducaoPct: 0 };
}

/**
 * Consulta determinística e bitemporal do Imposto Seletivo sob a MP nº 1.399/2026.
 * Noventena constitucional: vigência inicia em 02/02/2027 (art. 19).
 */
export function consultarImpostoSeletivoMp1399(
  input: ConsultaImpostoSeletivoMp1399Input
): ResultadoImpostoSeletivoMp1399 {
  const ncm = normalizarNcmDigits(input.ncm);
  const dataIso = normalizarDataIso(input.dataOperacao);
  const vigenciaInicio = mp1399Data.vigenciaInicio;

  if (dataIso < vigenciaInicio) {
    return {
      ncm,
      dataOperacao: dataIso,
      vigenciaInicio,
      vigente: false,
      incide: false,
      aliquotaZero: false,
      categoria: 'NAO_VIGENTE',
      aliquotaInicialPct: 0,
      fatorConversao: 1,
      aliquotaFinalPct: 0,
      aliquotaEspecificaReais: 0,
      motivo: 'Vigência da MP nº 1.399/2026 inicia em 02/02/2027 (noventena constitucional)',
      baseLegal: 'MP nº 1.399/2026, art. 19 c/c art. 150, III, "c" da CF/88',
    };
  }

  const cats = mp1399Data.categorias;

  // 1. Bens minerais extraídos (art. 6º, III, "a" — alíquota zero até 31/12/2027)
  if (matchPrefixo(ncm, cats.bens_minerais_extraidos.prefixosNcm)) {
    return {
      ncm,
      dataOperacao: dataIso,
      vigenciaInicio,
      vigente: true,
      incide: true,
      aliquotaZero: true,
      categoria: 'BENS_MINERAIS_EXTRAIDOS',
      aliquotaInicialPct: 0,
      fatorConversao: 1,
      aliquotaFinalPct: 0,
      aliquotaEspecificaReais: 0,
      motivo: "Alíquota reduzida a zero até 31/12/2027 (MP nº 1.399/2026, art. 6º, III, 'a')",
      baseLegal: cats.bens_minerais_extraidos.baseLegal,
    };
  }

  // 2. Cervejas de malte (2203) — fator 1,07 e Anexo VI pequenos produtores
  if (matchPrefixo(ncm, cats.cervejas.prefixosNcm)) {
    const red = resolverReducaoAnexoVI(input.volumeAlcoolAnualLitros);
    const aliqFinal = new DecimalHalfEven(cats.cervejas.aliquotaFinalPct)
      .mul(new DecimalHalfEven(100).minus(red.reducaoPct).div(100))
      .toDecimalPlaces(2)
      .toNumber();
    return {
      ncm,
      dataOperacao: dataIso,
      vigenciaInicio,
      vigente: true,
      incide: true,
      aliquotaZero: aliqFinal === 0,
      categoria: 'CERVEJAS',
      aliquotaInicialPct: cats.cervejas.aliquotaInicialPct,
      fatorConversao: cats.cervejas.fatorConversao,
      aliquotaFinalPct: aliqFinal,
      aliquotaEspecificaReais: 0,
      ...(red.reducaoPct > 0 ? { reducaoAnexoVIPct: red.reducaoPct } : {}),
      motivo:
        red.reducaoPct > 0
          ? `Cerveja (2203): 4,2% com redução de ${red.reducaoPct}% do Anexo VI (${input.volumeAlcoolAnualLitros} L/ano); alíquota específica zerada em 2027.`
          : 'Cerveja de malte (2203): alíquota ad valorem 3,9% × 1,07 = 4,2% e específica R$ 0,00 em 2027.',
      baseLegal: red.baseLegal || cats.cervejas.baseLegal,
    };
  }

  // 3. Bebidas açucaradas (2202.10.00)
  if (matchPrefixo(ncm, cats.bebidas_acucaradas.prefixosNcm)) {
    return {
      ncm,
      dataOperacao: dataIso,
      vigenciaInicio,
      vigente: true,
      incide: true,
      aliquotaZero: false,
      categoria: 'BEBIDAS_ACUCARADAS',
      aliquotaInicialPct: cats.bebidas_acucaradas.aliquotaInicialPct,
      fatorConversao: cats.bebidas_acucaradas.fatorConversao,
      aliquotaFinalPct: cats.bebidas_acucaradas.aliquotaFinalPct,
      aliquotaEspecificaReais: 0,
      motivo: 'Bebida açucarada (2202.10.00): alíquota de 2,6% × 1,00 = 2,6% em 2027.',
      baseLegal: cats.bebidas_acucaradas.baseLegal,
    };
  }

  // 4. Demais bebidas alcoólicas (2204, 2205, 2206, 2208)
  const catAlcool = matchPrefixo(ncm, cats.demais_alcoolicas_fermentadas.prefixosNcm)
    ? cats.demais_alcoolicas_fermentadas
    : matchPrefixo(ncm, cats.demais_alcoolicas_destiladas.prefixosNcm)
    ? cats.demais_alcoolicas_destiladas
    : null;
  if (catAlcool) {
    const red = resolverReducaoAnexoVI(input.volumeAlcoolAnualLitros);
    const aliqFinal = new DecimalHalfEven(catAlcool.aliquotaFinalPct)
      .mul(new DecimalHalfEven(100).minus(red.reducaoPct).div(100))
      .toDecimalPlaces(2)
      .toNumber();
    return {
      ncm,
      dataOperacao: dataIso,
      vigenciaInicio,
      vigente: true,
      incide: true,
      aliquotaZero: aliqFinal === 0,
      categoria: 'BEBIDAS_ALCOOLICAS',
      aliquotaInicialPct: catAlcool.aliquotaInicialPct,
      fatorConversao: catAlcool.fatorConversao,
      aliquotaFinalPct: aliqFinal,
      aliquotaEspecificaReais: 0,
      ...(red.reducaoPct > 0 ? { reducaoAnexoVIPct: red.reducaoPct } : {}),
      motivo:
        red.reducaoPct > 0
          ? `Bebida alcoólica (${ncm.slice(0, 4)}): ${catAlcool.aliquotaFinalPct}% com redução de ${red.reducaoPct}% (Anexo VI) e específica R$ 0,00 em 2027.`
          : `Bebida alcoólica (${ncm.slice(0, 4)}): ${catAlcool.aliquotaInicialPct}% × ${catAlcool.fatorConversao} = ${catAlcool.aliquotaFinalPct}% e específica R$ 0,00 em 2027.`,
      baseLegal: red.baseLegal || catAlcool.baseLegal,
    };
  }

  // 5. Fumígenos (24.01..24.04) — cigarros 2402.20.00 (exceto Ex 01) vs demais
  const exTipiNorm = String(input.exTipi ?? '').trim().padStart(2, '0');
  if (
    matchPrefixo(ncm, cats.cigarros.prefixosNcm) &&
    exTipiNorm !== cats.cigarros.excecaoExTipi
  ) {
    return {
      ncm,
      dataOperacao: dataIso,
      vigenciaInicio,
      vigente: true,
      incide: true,
      aliquotaZero: false,
      categoria: 'CIGARROS',
      aliquotaInicialPct: cats.cigarros.aliquotaInicialPct,
      fatorConversao: cats.cigarros.fatorConversao,
      aliquotaFinalPct: cats.cigarros.aliquotaFinalPct,
      aliquotaEspecificaReais: cats.cigarros.aliquotaEspecificaReais,
      valorReferenciaVarejoPct: cats.cigarros.valorReferenciaVarejoPct,
      motivo:
        'Cigarros (2402.20.00 exceto Ex 01): alíquota mista 66,7% × 1,00 = 66,7% + específica R$ 3,50 (valor referência varejo 15%).',
      baseLegal: cats.cigarros.baseLegal,
    };
  }
  if (matchPrefixo(ncm, cats.demais_fumigenos.prefixosNcm)) {
    return {
      ncm,
      dataOperacao: dataIso,
      vigenciaInicio,
      vigente: true,
      incide: true,
      aliquotaZero: false,
      categoria: 'FUMIGENOS',
      aliquotaInicialPct: cats.demais_fumigenos.aliquotaInicialPct,
      fatorConversao: cats.demais_fumigenos.fatorConversao,
      aliquotaFinalPct: cats.demais_fumigenos.aliquotaFinalPct,
      aliquotaEspecificaReais: 0,
      motivo: 'Demais produtos fumígenos (24.01–24.04): 30,0% × 1,25 = 37,5% em 2027.',
      baseLegal: cats.demais_fumigenos.baseLegal,
    };
  }

  // 6. Picapes (8704.21/31/41/51/60/90) vs Caminhões PBT >= 3.500 kg vs Automóveis (8703)
  const ehPicape = matchPrefixo(ncm, cats.picapes.prefixosNcm);
  const ehAutomovel8703 = matchPrefixo(ncm, cats.veiculos_automoveis.prefixosNcm);
  const ehOutro8704 = ncm.startsWith('8704') && !ehPicape;

  if (
    ehOutro8704 ||
    (!ehPicape && !ehAutomovel8703 && input.veiculoCaminhaoPbtMaiorIgual3500kg === true)
  ) {
    if (input.veiculoCaminhaoPbtMaiorIgual3500kg === true || ehOutro8704) {
      return {
        ncm,
        dataOperacao: dataIso,
        vigenciaInicio,
        vigente: true,
        incide: false,
        aliquotaZero: false,
        categoria: 'NAO_INCIDENCIA',
        aliquotaInicialPct: 0,
        fatorConversao: 1,
        aliquotaFinalPct: 0,
        aliquotaEspecificaReais: 0,
        motivo: 'Não incidência de IS sobre caminhões com PBT >= 3.500 kg (MP nº 1.399/2026, art. 5º, I).',
        baseLegal: 'MP nº 1.399/2026, art. 5º, I',
      };
    }
  }

  if (ehPicape || ehAutomovel8703) {
    const catVeic = ehPicape ? cats.picapes : cats.veiculos_automoveis;
    if (input.veiculoPcdTeaTaxi || input.veiculoSustentavelMdic) {
      const razao = input.veiculoSustentavelMdic
        ? 'veículo sustentável credenciado no MDIC (Programa MOVER)'
        : 'aquisição por PcD, TEA ou taxista';
      return {
        ncm,
        dataOperacao: dataIso,
        vigenciaInicio,
        vigente: true,
        incide: true,
        aliquotaZero: true,
        categoria: ehPicape ? 'PICAPES' : 'VEICULOS',
        aliquotaInicialPct: catVeic.aliquotaInicialPct,
        fatorConversao: catVeic.fatorConversao,
        aliquotaFinalPct: 0,
        aliquotaEspecificaReais: 0,
        motivo: `Alíquota zero de Imposto Seletivo: ${razao} (MP nº 1.399/2026, art. 4º, I e II).`,
        baseLegal: 'MP nº 1.399/2026, art. 4º, I e II',
      };
    }

    const ajustePp = Number(input.ajusteSustentabilidadeVeiculoPp || 0);
    const aliqInicialAjustada = DecimalHalfEven.max(
      0,
      new DecimalHalfEven(catVeic.aliquotaInicialPct).plus(ajustePp)
    );
    const aliqFinal = aliqInicialAjustada
      .mul(catVeic.fatorConversao)
      .toDecimalPlaces(2)
      .toNumber();

    return {
      ncm,
      dataOperacao: dataIso,
      vigenciaInicio,
      vigente: true,
      incide: true,
      aliquotaZero: aliqFinal === 0,
      categoria: ehPicape ? 'PICAPES' : 'VEICULOS',
      aliquotaInicialPct: aliqInicialAjustada.toDecimalPlaces(2).toNumber(),
      fatorConversao: catVeic.fatorConversao,
      aliquotaFinalPct: aliqFinal,
      aliquotaEspecificaReais: 0,
      motivo: ehPicape
        ? `Picape (${ncm.slice(0, 6)} — não enquadrada como caminhão, art. 5º § 1º II): (${aliqInicialAjustada.toFixed(2)}% × ${catVeic.fatorConversao}) = ${aliqFinal}%.`
        : `Veículo automotor (8703): (${aliqInicialAjustada.toFixed(2)}% × ${catVeic.fatorConversao}) = ${aliqFinal}%.`,
      baseLegal: catVeic.baseLegal,
    };
  }

  // 7. Aeronaves (8802, exceto 8802.60.00)
  if (
    matchPrefixo(ncm, cats.aeronaves.prefixosNcm) &&
    !(cats.aeronaves.exclusoesNcm || []).some((ex) => ncm.startsWith(ex))
  ) {
    if (input.embarcacaoOuAeronaveEletrica) {
      return {
        ncm,
        dataOperacao: dataIso,
        vigenciaInicio,
        vigente: true,
        incide: true,
        aliquotaZero: true,
        categoria: 'AERONAVES',
        aliquotaInicialPct: cats.aeronaves.aliquotaInicialPct,
        fatorConversao: cats.aeronaves.fatorConversao,
        aliquotaFinalPct: 0,
        aliquotaEspecificaReais: 0,
        motivo: 'Aeronave exclusivamente elétrica (zero emissão CO₂): alíquota zero de IS (MP nº 1.399/2026, art. 4º, IV).',
        baseLegal: 'MP nº 1.399/2026, art. 4º, IV',
      };
    }
    return {
      ncm,
      dataOperacao: dataIso,
      vigenciaInicio,
      vigente: true,
      incide: true,
      aliquotaZero: false,
      categoria: 'AERONAVES',
      aliquotaInicialPct: cats.aeronaves.aliquotaInicialPct,
      fatorConversao: cats.aeronaves.fatorConversao,
      aliquotaFinalPct: cats.aeronaves.aliquotaFinalPct,
      aliquotaEspecificaReais: 0,
      motivo: 'Aeronaves (8802 exceto 8802.60.00): 6,5% × 1,04 = 6,8% em 2027.',
      baseLegal: cats.aeronaves.baseLegal,
    };
  }

  // 8. Embarcações (8903.3 vs demais 8903)
  if (matchPrefixo(ncm, cats.embarcacoes_demais.prefixosNcm)) {
    const eh89033 = matchPrefixo(ncm, cats.embarcacoes_esporte_lazer_alta.prefixosNcm);
    const catEmb = eh89033 ? cats.embarcacoes_esporte_lazer_alta : cats.embarcacoes_demais;
    if (input.embarcacaoOuAeronaveEletrica) {
      return {
        ncm,
        dataOperacao: dataIso,
        vigenciaInicio,
        vigente: true,
        incide: true,
        aliquotaZero: true,
        categoria: 'EMBARCACOES',
        aliquotaInicialPct: catEmb.aliquotaInicialPct,
        fatorConversao: catEmb.fatorConversao,
        aliquotaFinalPct: 0,
        aliquotaEspecificaReais: 0,
        motivo: 'Embarcação exclusivamente elétrica (zero emissão CO₂): alíquota zero de IS (MP nº 1.399/2026, art. 4º, III).',
        baseLegal: 'MP nº 1.399/2026, art. 4º, III',
      };
    }
    return {
      ncm,
      dataOperacao: dataIso,
      vigenciaInicio,
      vigente: true,
      incide: true,
      aliquotaZero: false,
      categoria: 'EMBARCACOES',
      aliquotaInicialPct: catEmb.aliquotaInicialPct,
      fatorConversao: catEmb.fatorConversao,
      aliquotaFinalPct: catEmb.aliquotaFinalPct,
      aliquotaEspecificaReais: 0,
      motivo: `Embarcação (${ncm.slice(0, 5)}): ${catEmb.aliquotaInicialPct}% × ${catEmb.fatorConversao} = ${catEmb.aliquotaFinalPct}% em 2027.`,
      baseLegal: catEmb.baseLegal,
    };
  }

  return {
    ncm,
    dataOperacao: dataIso,
    vigenciaInicio,
    vigente: true,
    incide: false,
    aliquotaZero: false,
    categoria: 'NAO_SUJEITO',
    aliquotaInicialPct: 0,
    fatorConversao: 1,
    aliquotaFinalPct: 0,
    aliquotaEspecificaReais: 0,
    motivo: 'Mercadoria não sujeita ao Imposto Seletivo na MP nº 1.399/2026.',
    baseLegal: 'MP nº 1.399/2026 (Anexos I a VI)',
  };
}
