/**
 * Motor Pericial de DIFAL, FECOP e Antecipação Tributária do Paraná (RICMS/PR)
 * Decreto Estadual nº 7.871/2017, Lei nº 11.580/1996 (Art. 14-A FECOP), Anexo XII do RICMS/PR, Lei nº 22.190/2024,
 * Decretos nº 6.048/2024, nº 11.314/2025 e nº 12.828/2026, Consulta SEFA/PR nº 48/2026.
 */

import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from './matriz-icms-pr';
import {
  calcularMvaAjustadaInterestadual,
  formatarCestCodigo,
  resolverCestMvaSeguro,
} from '../fiscal/cest-mva-resolver';
import { DecimalHalfEven, arredondarMoedaRfbNum } from '../math/decimal-fiscal';
import type { DiagnosticoDifalEntrada, ResumoDifalNfeEntrada } from '../types/motor-tributario';

export type DiagnosticoDifalEntradaPR = DiagnosticoDifalEntrada & {
  parcelaMensalCiap?: number;
};

const r2 = (v: number): number => arredondarMoedaRfbNum(v);

export interface EntradaApuracaoDifalPR {
  nItem?: number;
  cProd?: string;
  xProd?: string;
  ncm: string;
  cest?: string;
  cfop?: string;
  cstIcms?: string;
  csosn?: string;
  temStAnterior?: boolean;
  origemMercadoria?: '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | number;
  finalidadeEntrada: 'uso_consumo' | 'revenda' | 'comercializacao' | 'industrializacao' | 'ativo_imobilizado' | string;
  crtEmitente: '1' | '2' | '3' | '4' | number;
  crtDestinatario: '1' | '2' | '3' | '4' | number;
  inscritoEstadualPR?: boolean;
  ufEmitente: string;
  ufDestinatario: string;
  dataFatoGerador: string; // YYYY-MM-DD
  vProd: number;
  vFrete?: number;
  vSeg?: number;
  vDesc?: number;
  vOutro?: number;
  vIpi?: number;
  pIcmsOrigemPct?: number;
  vIcmsOrigem?: number;
  vIcmsStDestacado?: number;
  sujeitoStInternaPr?: boolean;
  pRedBcInternaPrPct?: number;
  aliqInternaPrOverridePct?: number;
  aliqFecopPrOverridePct?: number;
  incluirIbsCbsBcIcms?: boolean;
  vIbs?: number;
  vCbs?: number;
  vIs?: number;
  aplicarDiferimentoParcialArt16?: boolean;
  aplicarCarga12Art16SN?: boolean;
}

export type DestinacaoDifalCanonica =
  | 'uso_consumo'
  | 'ativo_imobilizado'
  | 'comercializacao'
  | 'industrializacao';

const UFS_BRASIL_INTERESTADUAIS_PR = new Set([
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT',
  'PA', 'PB', 'PE', 'PI', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
]);

export function normalizarDestinacaoDifalPR(
  raw?: string | null,
  cfopRaw?: string | null,
  fallback: DestinacaoDifalCanonica = 'comercializacao'
): { destinacao: DestinacaoDifalCanonica; alerta?: string } {
  const textoBruto = String(raw ?? '').trim().toLowerCase();
  const texto = textoBruto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s/\\-]+/g, '_')
    .replace(/_+/g, '_');

  if (!texto) {
    const cfop = String(cfopRaw || '').replace(/\D/g, '');
    if (cfop.endsWith('556') || cfop.endsWith('407')) return { destinacao: 'uso_consumo' };
    if (cfop.endsWith('551') || cfop.endsWith('406')) return { destinacao: 'ativo_imobilizado' };
    if (cfop.endsWith('101') || cfop.endsWith('401')) return { destinacao: 'industrializacao' };
    if (cfop.endsWith('102') || cfop.endsWith('403')) return { destinacao: 'comercializacao' };
    return { destinacao: fallback };
  }

  if (
    texto === 'uso_consumo' ||
    texto === 'ativo_imobilizado' ||
    texto === 'comercializacao' ||
    texto === 'industrializacao'
  ) {
    return { destinacao: texto };
  }

  if (texto === 'revenda' || texto === 'revenda_comercializacao') {
    return { destinacao: 'comercializacao' };
  }

  if (texto === 'insumo' || texto === 'insumo_industrial' || texto === 'producao') {
    return { destinacao: 'industrializacao' };
  }

  if (
    texto === 'uso_e_consumo' ||
    texto === 'uso' ||
    texto === 'consumo' ||
    texto === 'consumo_proprio'
  ) {
    const exatamenteRotuloUi = textoBruto === 'uso/consumo' || textoBruto === 'uso e consumo';
    return {
      destinacao: 'uso_consumo',
      ...(exatamenteRotuloUi
        ? {}
        : {
            alerta: `[ALERTA DESTINAÇÃO AMBÍGUA] Destinação "${raw}" normalizada automaticamente para "uso_consumo" — exige conferência de incidência de DIFAL na entrada.`,
          }),
    };
  }

  if (texto === 'ativo' || texto === 'imobilizado' || texto === 'ativo_fixo') {
    return {
      destinacao: 'ativo_imobilizado',
      alerta: `[ALERTA DESTINAÇÃO AMBÍGUA] Destinação "${raw}" normalizada automaticamente para "ativo_imobilizado" — exige conferência de DIFAL e crédito CIAP (Bloco G).`,
    };
  }

  return {
    destinacao: fallback,
    alerta: `[ALERTA DESTINAÇÃO NÃO RECONHECIDA] Destinação "${raw}" não reconhecida para DIFAL PR (aplicado fallback "${fallback}"); revise para evitar omissão indevida de recolhimento.`,
  };
}

export interface EntradaDifalNaoContribuintePR {
  ncm: string;
  dataFatoGerador: string;
  crtEmitente: '1' | '2' | '3' | '4' | number;
  ufEmitente: string;
  ufDestino?: string;
  vOper: number;
  pIcmsOrigemPct?: number;
  aliqInternaPrOverridePct?: number;
  aliqFecopPrOverridePct?: number;
  pRedBcInternaPrPct?: number;
}

export interface DiagnosticoDifalNaoContribuinte {
  exigeRecolhimento: boolean;
  baseCalculoUnica: number;
  aliquotaOrigem: number;
  aliquotaDestino: number;
  aliquotaFecop: number;
  valorDebitoDifal: number;
  valorDebitoFecop: number;
  valorTotalDebito: number;
  fundamentacaoLegal: string;
  memoriaCalculo: string[];
}

/**
 * Apura determinística e bitemporalmente o DIFAL e a Antecipação Tributária
 * nas operações interestaduais de entrada destinadas a contribuintes no Paraná.
 */
export function apurarDifalEntradaPR(input: EntradaApuracaoDifalPR): DiagnosticoDifalEntradaPR {
  const ufE = String(input.ufEmitente || '').trim().toUpperCase();
  const ufD = String(input.ufDestinatario || 'PR').trim().toUpperCase();
  const alertasAuditoria: string[] = [];
  const memoriaCalculo: string[] = [];

  const destNormalizada = normalizarDestinacaoDifalPR(input.finalidadeEntrada, input.cfop, 'comercializacao');
  const finalidade = destNormalizada.destinacao;
  if (destNormalizada.alerta) {
    alertasAuditoria.push(destNormalizada.alerta);
    memoriaCalculo.push(destNormalizada.alerta);
  }

  const cstBruto = String(input.cstIcms ?? '').trim();
  const cstLimpo = cstBruto ? cstBruto.padStart(2, '0') : '';
  const csosnBruto = String(input.csosn ?? '').trim();
  const csosnLimpo = csosnBruto ? csosnBruto.padStart(3, '0') : '';
  const cfopLimpo = String(input.cfop ?? '').replace(/\D/g, '');
  const crtD = Number(input.crtDestinatario);
  const naoInscritoPr = input.inscritoEstadualPR === false;

  // 1. Verificação preliminar de jurisdição
  if (!ufE || ufE === 'PR' || ufD !== 'PR') {
    const motivo = 'Operação interna no Paraná ou destino em outra UF — DIFAL e Antecipação de entrada interestadual dispensados.';
    return {
      sujeitoDifal: false,
      tipoDifal: 'nao_aplicavel',
      modalidadeBase: 'isento',
      exigeRecolhimento: false,
      modalidade: 'DISPENSADO',
      statusRotulo: 'Dispensado (Interna/Outra UF)',
      motivoDispensa: motivo,
      cstIcms: cstLimpo || undefined,
      csosn: csosnLimpo || undefined,
      cfop: cfopLimpo || undefined,
      aliquotaOrigem: 0,
      aliquotaDestino: 0,
      aliquotaFecop: 0,
      aliquotaInternaEfetiva: 0,
      baseCalculoOrigem: 0,
      baseCalculoDestino: 0,
      baseCalculoOperacao: 0,
      baseCalculoDifal: 0,
      valorDifal: 0,
      valorFecop: 0,
      valorTotalRecolher: 0,
      valorDebitoDifal: 0,
      valorDebitoFecop: 0,
      valorTotalDebito: 0,
      valorDifalConsumoAtivo: 0,
      valorAntecipacaoArt16: 0,
      efeitoCaixaLiquido: 0,
      guiaRecolhimento: 'DISPENSADO',
      memoriaCalculo: [motivo],
      fundamentacaoLegal: 'RICMS/PR Art. 3º — Operação não sujeita ao DIFAL interestadual de entrada no Paraná.',
      alertasAuditoria,
    };
  }

  // 2. Resolução da alíquota interna do PR e FECOP bitemporal
  const dadosPr = resolverAliquotaPrBitemporal(input.ncm, input.dataFatoGerador);
  const aliqInternaBase = input.aliqInternaPrOverridePct ?? dadosPr.aliquotaIcmsPct;
  const aliqFecopPrPct = input.aliqFecopPrOverridePct ?? dadosPr.aliquotaFecopPct;
  const aliqInternaEfetiva = input.pRedBcInternaPrPct
    ? new DecimalHalfEven(aliqInternaBase)
        .mul(new DecimalHalfEven(1).minus(new DecimalHalfEven(input.pRedBcInternaPrPct).div(100)))
        .toDecimalPlaces(2)
        .toNumber()
    : aliqInternaBase;

  if (dadosPr.requerConferenciaNormativa && dadosPr.motivoConferenciaNormativa) {
    alertasAuditoria.push(dadosPr.motivoConferenciaNormativa);
  }

  // 3. Resolução da alíquota interestadual de origem e auditoria (RSF 13/2012 e RSF 22/1989)
  const ncmLimpoDifal = String(input.ncm || '').replace(/\D/g, '');
  const ehGasNatural2711 = ncmLimpoDifal.startsWith('2711');
  const origNum = Number(input.origemMercadoria ?? 0);
  const pIcmsOrigemPct = input.pIcmsOrigemPct !== undefined
    ? input.pIcmsOrigemPct
    : ([1, 2, 3, 8].includes(origNum) && !ehGasNatural2711 ? 4.0 : 12.0);

  const crtE = Number(input.crtEmitente);
  if (crtE !== 1 && crtE !== 4 && input.pIcmsOrigemPct !== undefined) {
    if ([1, 2, 3, 8].includes(origNum) && !ehGasNatural2711 && Math.abs(input.pIcmsOrigemPct - 4.0) > 0.01) {
      alertasAuditoria.push(
        `Alíquota interestadual destacada (${input.pIcmsOrigemPct}%) diverge dos 4% aplicáveis para mercadorias com Conteúdo de Importação (Origem ${origNum} — Resolução Senado Federal nº 13/2012; conferir eventuais exceções CAMEX/PPB).`
      );
    } else if (
      [0, 4, 5, 6, 7].includes(origNum) &&
      UFS_BRASIL_INTERESTADUAIS_PR.has(ufE) &&
      Math.abs(input.pIcmsOrigemPct - 12.0) > 0.01
    ) {
      alertasAuditoria.push(
        `Alíquota interestadual destacada (${input.pIcmsOrigemPct}%) diverge dos 12% aplicáveis pela RSF nº 22/1989 nas operações interestaduais originadas em ${ufE} com destino ao Paraná.`
      );
    }
  }

  // 4. Auditoria Preventiva de Substituição Tributária Indevida (Decretos PR 6.048/2024 e 12.828/2026)
  const exclusaoSt = verificarExclusaoStPr(input.ncm, input.cest, input.dataFatoGerador);
  if (exclusaoSt.excluidoDaSt && (input.vIcmsStDestacado ?? 0) > 0) {
    alertasAuditoria.push(
      `[ALERTA CRÍTICO ST INDEVIDA] A mercadoria NCM ${input.ncm} foi expressamente excluída do regime de Substituição Tributária no Paraná a partir de ${exclusaoSt.dataExclusao} pelo ${exclusaoSt.decreto}. O remetente destacou R$ ${input.vIcmsStDestacado?.toFixed(2)} de ICMS-ST indevidamente. O destinatário paranaense NÃO deve creditar este valor nem emitir saídas com CST 60/CSOSN 500. Notificar o fornecedor para cancelamento/reemissão ou pleitear restituição de indébito perante a UF de origem.`
    );
  }

  // 5. Parcela RTC (IBS/CBS/IS) na Transição 2026/2027+ (Consulta SEFA/PR nº 48/2026)
  const dataStr = String(input.dataFatoGerador || '').trim();
  const matchAnoBr = dataStr.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  const dataFatoNormalizada = matchAnoBr
    ? `${matchAnoBr[3]}-${matchAnoBr[2]}-${matchAnoBr[1]}`
    : /^\d{4}-\d{2}-\d{2}/.test(dataStr)
    ? dataStr.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const anoFatoGerador = matchAnoBr
    ? parseInt(matchAnoBr[3], 10)
    : parseInt(dataStr.slice(0, 4), 10) || 2026;
  const incluirIbsCbs = input.incluirIbsCbsBcIcms ?? (anoFatoGerador >= 2027);
  const vIbsNum = Number(input.vIbs ?? 0) || 0;
  const vCbsNum = Number(input.vCbs ?? 0) || 0;
  const vIsNum = Number(input.vIs ?? 0) || 0;
  const valorIvaBruto = DecimalHalfEven.max(
    0,
    new DecimalHalfEven(vIbsNum).plus(vCbsNum).plus(vIsNum)
  )
    .toDecimalPlaces(2)
    .toNumber();
  let parcelaIva2027 = 0;
  if (valorIvaBruto > 0) {
    if (incluirIbsCbs) {
      parcelaIva2027 = valorIvaBruto;
      memoriaCalculo.push(
        `Consulta SEFA/PR nº 48/2026 ATIVA: acréscimo de IBS (R$ ${vIbsNum.toFixed(2)}) + CBS (R$ ${vCbsNum.toFixed(2)}) + IS (R$ ${vIsNum.toFixed(2)}) = R$ ${parcelaIva2027.toFixed(2)} na base de cálculo do ICMS/DIFAL/Antecipação.`
      );
    } else {
      memoriaCalculo.push(
        `Consulta SEFA/PR nº 48/2026 DESATIVADA: parcela de IBS/CBS/IS (R$ ${valorIvaBruto.toFixed(2)}) excluída da base de cálculo do ICMS.`
      );
    }
  }

  const vProd = Number(input.vProd || 0);
  const vFrete = Number(input.vFrete || 0);
  const vSeg = Number(input.vSeg || 0);
  const vDesc = Number(input.vDesc || 0);
  const vOutro = Number(input.vOutro || 0);
  const vIpi = Number(input.vIpi || 0);

  const possuiStRetida =
    ['10', '30', '60', '70'].includes(cstLimpo) ||
    ['201', '202', '203', '500'].includes(csosnLimpo) ||
    ['6401', '6403', '6404', '2401', '2403', '2404', '5401', '5403', '5405', '1401', '1403'].includes(cfopLimpo) ||
    (input.vIcmsStDestacado ?? 0) > 0 ||
    Boolean(input.temStAnterior);

  // ---------------------------------------------------------------------------
  // MODALIDADE 1: USO/CONSUMO OU ATIVO IMOBILIZADO (Base Dupla Art. 8º, § 12 RICMS/PR)
  // ---------------------------------------------------------------------------
  if (finalidade === 'uso_consumo' || finalidade === 'ativo_imobilizado') {
    const ehAtivo = finalidade === 'ativo_imobilizado';
    const tipoDifal = ehAtivo ? 'ativo_imobilizado' : 'uso_consumo';
    const modalidade = ehAtivo ? 'DIFAL_ATIVO_IMOBILIZADO' : 'DIFAL_USO_CONSUMO';
    const baseOpDec = DecimalHalfEven.max(
      0,
      new DecimalHalfEven(vProd)
        .minus(vDesc)
        .plus(vFrete)
        .plus(vSeg)
        .plus(vOutro)
        .plus(vIpi)
        .plus(parcelaIva2027)
    ).toDecimalPlaces(2);
    const baseCalculoOperacao = baseOpDec.toNumber();

    if (possuiStRetida && !exclusaoSt.excluidoDaSt) {
      const motivoSt = 'Mercadoria com ICMS-ST retido/recolhido anteriormente (CST 10/30/60/70, CSOSN 201-203/500, CFOP ST ou vICMSST destacado), encerrando a cadeia tributária.';
      return {
        sujeitoDifal: false,
        tipoDifal: 'nao_aplicavel',
        modalidadeBase: 'isento',
        exigeRecolhimento: false,
        modalidade: 'DISPENSADO',
        statusRotulo: 'Dispensado (ST Retida)',
        motivoDispensa: motivoSt,
        cstIcms: cstLimpo || undefined,
        csosn: csosnLimpo || undefined,
        cfop: cfopLimpo || undefined,
        parcelaIbsCbsBcIcms: parcelaIva2027,
        aliquotaOrigem: pIcmsOrigemPct,
        aliquotaDestino: aliqInternaBase,
        aliquotaFecop: aliqFecopPrPct,
        aliquotaInternaEfetiva: aliqInternaEfetiva,
        baseCalculoOrigem: baseCalculoOperacao,
        baseCalculoDestino: 0,
        baseCalculoOperacao,
        baseCalculoDifal: 0,
        valorDifal: 0,
        valorFecop: 0,
        valorTotalRecolher: 0,
        valorDebitoDifal: 0,
        valorDebitoFecop: 0,
        valorTotalDebito: 0,
        valorDifalConsumoAtivo: 0,
        valorAntecipacaoArt16: 0,
        efeitoCaixaLiquido: 0,
        guiaRecolhimento: 'DISPENSADO',
        alertasAuditoria,
        memoriaCalculo: [motivoSt],
        fundamentacaoLegal: 'RICMS/PR Anexo IX — substituição tributária anterior com encerramento da tributação.',
      };
    }

    const vIcmsOrigem = input.vIcmsOrigem !== undefined
      ? r2(input.vIcmsOrigem)
      : DecimalHalfEven.max(0, new DecimalHalfEven(vProd).minus(vDesc).plus(vFrete).plus(vSeg).plus(vOutro))
          .mul(pIcmsOrigemPct)
          .div(100)
          .toDecimalPlaces(2)
          .toNumber();

    const vSemIcmsOrigem = DecimalHalfEven.max(
      0,
      new DecimalHalfEven(baseCalculoOperacao).minus(vIcmsOrigem)
    )
      .toDecimalPlaces(2)
      .toNumber();
    const somaAliqDestino = new DecimalHalfEven(aliqInternaEfetiva).plus(aliqFecopPrPct).toNumber();
    const divisor = new DecimalHalfEven(1).minus(new DecimalHalfEven(somaAliqDestino).div(100)).toNumber();

    if (divisor <= 0 || somaAliqDestino <= pIcmsOrigemPct) {
      const motivoNula = `Alíquota interna efetiva (${somaAliqDestino}%) não excede a alíquota interestadual (${pIcmsOrigemPct}%) — sem diferencial a recolher.`;
      return {
        sujeitoDifal: false,
        tipoDifal,
        modalidadeBase: 'isento',
        exigeRecolhimento: false,
        modalidade: 'DISPENSADO',
        statusRotulo: 'Dispensado (Sem Dif. Alíq.)',
        motivoDispensa: motivoNula,
        cstIcms: cstLimpo || undefined,
        csosn: csosnLimpo || undefined,
        cfop: cfopLimpo || undefined,
        parcelaIbsCbsBcIcms: parcelaIva2027,
        aliquotaOrigem: pIcmsOrigemPct,
        aliquotaDestino: aliqInternaBase,
        aliquotaFecop: aliqFecopPrPct,
        aliquotaInternaEfetiva: aliqInternaEfetiva,
        baseCalculoOrigem: baseCalculoOperacao,
        baseCalculoDestino: 0,
        baseCalculoOperacao,
        baseCalculoDifal: 0,
        valorDifal: 0,
        valorFecop: 0,
        valorTotalRecolher: 0,
        valorDebitoDifal: 0,
        valorDebitoFecop: 0,
        valorTotalDebito: 0,
        valorDifalConsumoAtivo: 0,
        valorAntecipacaoArt16: 0,
        efeitoCaixaLiquido: 0,
        guiaRecolhimento: 'DISPENSADO',
        alertasAuditoria,
        memoriaCalculo: [motivoNula],
        fundamentacaoLegal: 'RICMS/PR Art. 8º, § 12 — diferença de alíquota nula ou negativa.',
      };
    }

    const baseCalculoDifal = new DecimalHalfEven(vSemIcmsOrigem)
      .div(divisor)
      .toDecimalPlaces(2)
      .toNumber();

    const valorDebitoDifal = DecimalHalfEven.max(
      0,
      new DecimalHalfEven(baseCalculoDifal).mul(aliqInternaEfetiva).div(100).minus(vIcmsOrigem)
    )
      .toDecimalPlaces(2)
      .toNumber();
    const valorDebitoFecop = new DecimalHalfEven(baseCalculoDifal)
      .mul(aliqFecopPrPct)
      .div(100)
      .toDecimalPlaces(2)
      .toNumber();
    const valorTotalDebito = new DecimalHalfEven(valorDebitoDifal)
      .plus(valorDebitoFecop)
      .toDecimalPlaces(2)
      .toNumber();

    memoriaCalculo.push(
      `Composição Base da Operação (com IPI R$ ${vIpi.toFixed(2)}${parcelaIva2027 > 0 ? ` + Consulta 48/2026 R$ ${parcelaIva2027.toFixed(2)}` : ''}): ${vProd.toFixed(2)} - ${vDesc.toFixed(2)} + ${vFrete.toFixed(2)} + ${vSeg.toFixed(2)} + ${vOutro.toFixed(2)} + ${vIpi.toFixed(2)}${parcelaIva2027 > 0 ? ` + ${parcelaIva2027.toFixed(2)}` : ''} = R$ ${baseCalculoOperacao.toFixed(2)}`
    );
    memoriaCalculo.push(`ICMS Destacado na Origem (${pIcmsOrigemPct}%): R$ ${vIcmsOrigem.toFixed(2)}`);
    memoriaCalculo.push(`Valor Excluído ICMS Origem: ${baseCalculoOperacao.toFixed(2)} - ${vIcmsOrigem.toFixed(2)} = R$ ${vSemIcmsOrigem.toFixed(2)}`);
    memoriaCalculo.push(`Divisor Base Dupla: 1 - (${aliqInternaEfetiva}% + ${aliqFecopPrPct}%) / 100 = ${divisor.toFixed(4)}`);
    memoriaCalculo.push(`Base de Cálculo Reconstituída (Base Dupla — Art. 8º, § 12): ${vSemIcmsOrigem.toFixed(2)} / ${divisor.toFixed(4)} = R$ ${baseCalculoDifal.toFixed(2)}`);
    memoriaCalculo.push(`Débito DIFAL: (${baseCalculoDifal.toFixed(2)} * ${aliqInternaEfetiva}%) - R$ ${vIcmsOrigem.toFixed(2)} = R$ ${valorDebitoDifal.toFixed(2)}`);
    if (aliqFecopPrPct > 0) {
      memoriaCalculo.push(`Adicional FECOP (${aliqFecopPrPct}%): ${baseCalculoDifal.toFixed(2)} * ${aliqFecopPrPct}% = R$ ${valorDebitoFecop.toFixed(2)} (Guia Apartada — Art. 14-A da Lei nº 11.580/1996 e Anexo XII do RICMS/PR)`);
    }

    let guiaRecolhimento: string;
    let vencimento: string;
    let codigoAjusteEfd: string | undefined;
    let obrigacaoAcessoria: string;
    let ciapBlocoG = false;
    let parcelaMensalCiap: number | undefined;

    if (naoInscritoPr) {
      guiaRecolhimento = 'GNRE';
      vencimento = 'Antes da saída da mercadoria (Art. 542 RICMS/PR)';
      obrigacaoAcessoria = 'Recolhimento antecipado por operação via GNRE (destinatário sem IE ativa no CAD/ICMS-PR)';
    } else if (crtD === 3 || crtD === 2) {
      guiaRecolhimento = 'GR-PR (validar código de receita vigente SEFA/PR)';
      vencimento = 'Dia 12 do mês subsequente (Art. 74, XIX RICMS/PR)';
      if (ehAtivo) {
        ciapBlocoG = true;
        codigoAjusteEfd = 'PR020021';
        parcelaMensalCiap = new DecimalHalfEven(vIcmsOrigem)
          .plus(valorDebitoDifal)
          .div(48)
          .toDecimalPlaces(2)
          .toNumber();
        obrigacaoAcessoria = `Crédito CIAP de 1/48 avos (R$ ${parcelaMensalCiap.toFixed(2)}/mês) via Bloco G da EFD (código PR020021, Malha Fiscal AJCP01)`;
        memoriaCalculo.push(
          `Ativo Imobilizado gera direito a apropriação de crédito em 48 parcelas no Bloco G (código PR020021): parcela mensal informativa R$ ${parcelaMensalCiap.toFixed(2)}.`
        );
      } else {
        codigoAjusteEfd = 'Outros Débitos — Reg. E111 (conferir código vigente na Tabela 5.1.1 SEFA/PR)';
        obrigacaoAcessoria = 'Lançamento na EFD ICMS/IPI (Reg. E111) e recolhimento em GR-PR (validar código de receita vigente SEFA/PR)';
      }
    } else if (crtD === 4) {
      guiaRecolhimento = 'GR-PR (validar código de receita vigente SEFA/PR)';
      vencimento = 'Dia 3 do 2º mês subsequente (Art. 74, § 16, II RICMS/PR c/c Decreto PR nº 11.314/2025)';
      obrigacaoAcessoria = 'Guia GR-PR com vencimento no dia 3 do 2º mês subsequente (Decreto PR nº 11.314/2025)';
    } else {
      guiaRecolhimento = 'GR-PR (validar código de receita vigente SEFA/PR)';
      vencimento = 'Dia 3 do 2º mês subsequente (Art. 74, § 16, II RICMS/PR c/c Decreto PR nº 11.314/2025)';
      obrigacaoAcessoria = 'DeSTDA (SEDIF-SN) até o dia 28 do mês subsequente';
    }

    return {
      sujeitoDifal: true,
      tipoDifal,
      modalidadeBase: 'base_dupla',
      exigeRecolhimento: valorTotalDebito > 0,
      modalidade,
      statusRotulo: 'DIFAL Base Dupla',
      cstIcms: cstLimpo || undefined,
      csosn: csosnLimpo || undefined,
      cfop: cfopLimpo || undefined,
      parcelaIbsCbsBcIcms: parcelaIva2027,
      aliquotaOrigem: pIcmsOrigemPct,
      valorIcmsOrigem: vIcmsOrigem,
      aliquotaDestino: aliqInternaBase,
      aliquotaFecop: aliqFecopPrPct,
      aliquotaInternaEfetiva: aliqInternaEfetiva,
      baseCalculoOrigem: baseCalculoOperacao,
      baseCalculoDestino: baseCalculoDifal,
      baseCalculoOperacao,
      baseCalculoDifal,
      valorDifal: valorDebitoDifal,
      valorFecop: valorDebitoFecop,
      valorTotalRecolher: valorTotalDebito,
      valorDebitoDifal,
      valorDebitoFecop,
      valorTotalDebito,
      valorDifalConsumoAtivo: valorDebitoDifal,
      valorAntecipacaoArt16: 0,
      efeitoCaixaLiquido: valorTotalDebito,
      guiaRecolhimento,
      vencimento,
      codigoAjusteEfd,
      obrigacaoAcessoria,
      ciapBlocoG,
      ...(parcelaMensalCiap !== undefined ? { parcelaMensalCiap } : {}),
      alertasAuditoria,
      memoriaCalculo,
      fundamentacaoLegal: `RICMS/PR (Decreto nº 7.871/2017) Art. 3º, Art. 7º, XIII e Art. 8º, § 12 c/c Lei nº 11.580/1996 e Art. 74 (${dadosPr.dispositivoLegal}); NPF nº 052/2018 (E310/E316, PR239999/PR259999).`,
    };
  }

  // ---------------------------------------------------------------------------
  // MODALIDADE 2A: COMERCIALIZAÇÃO/INDÚSTRIA COM ICMS-ST JÁ RETIDO NA NF-E (Art. 16, § 1º, II)
  // ---------------------------------------------------------------------------
  const baseOpComercialDec = DecimalHalfEven.max(
    0,
    new DecimalHalfEven(vProd)
      .minus(vDesc)
      .plus(vFrete)
      .plus(vSeg)
      .plus(vOutro)
      .plus(parcelaIva2027)
  ).toDecimalPlaces(2);
  const baseCalculoSemIpi = baseOpComercialDec.toNumber();

  if (possuiStRetida) {
    const motivoStRetida = exclusaoSt.excluidoDaSt
      ? 'ICMS-ST já retido na NF-e sobre NCM excluído da ST no PR — Art. 16, § 1º, II do RICMS/PR dispensa nova antecipação (solicitar ressarcimento/reemissão do destaque indevido)'
      : 'Operação com ICMS-ST já retido na NF-e — Art. 16, § 1º, II do RICMS/PR';
    memoriaCalculo.push(
      `${motivoStRetida} (CST=${cstLimpo || '-'}, CSOSN=${csosnLimpo || '-'}, CFOP=${cfopLimpo || '-'}, vICMSST=R$ ${(input.vIcmsStDestacado ?? 0).toFixed(2)}).`
    );
    return {
      sujeitoDifal: false,
      tipoDifal: 'nao_aplicavel',
      modalidadeBase: 'isento',
      exigeRecolhimento: false,
      modalidade: 'DISPENSADO',
      statusRotulo: 'Dispensado (ST Retida)',
      motivoDispensa: motivoStRetida,
      cstIcms: cstLimpo || undefined,
      csosn: csosnLimpo || undefined,
      cfop: cfopLimpo || undefined,
      parcelaIbsCbsBcIcms: parcelaIva2027,
      aliquotaOrigem: pIcmsOrigemPct,
      aliquotaDestino: aliqInternaBase,
      aliquotaFecop: 0,
      aliquotaInternaEfetiva: aliqInternaEfetiva,
      baseCalculoOrigem: baseCalculoSemIpi,
      baseCalculoDestino: 0,
      baseCalculoOperacao: baseCalculoSemIpi,
      baseCalculoDifal: 0,
      valorDifal: 0,
      valorFecop: 0,
      valorTotalRecolher: 0,
      valorDebitoDifal: 0,
      valorDebitoFecop: 0,
      valorTotalDebito: 0,
      valorDifalConsumoAtivo: 0,
      valorAntecipacaoArt16: 0,
      efeitoCaixaLiquido: 0,
      guiaRecolhimento: 'DISPENSADO',
      alertasAuditoria,
      memoriaCalculo,
      fundamentacaoLegal: 'RICMS/PR (Decreto nº 7.871/2017) Art. 16, § 1º, II e Anexo IX — operação submetida à Substituição Tributária com imposto já retido pelo remetente.',
    };
  }

  // ---------------------------------------------------------------------------
  // MODALIDADE 2B: REVENDA COM ST INTERNA PR (ANEXO IX) SEM RETENÇÃO NA ORIGEM
  // ---------------------------------------------------------------------------
  const cestXmlLimpo = String(input.cest ?? '').replace(/\D/g, '');
  let sujeitoStAnexoIxPr = false;
  let detalheStAnexoIx = '';
  let cestDivergenteAnexoIx = false;
  let cestTabelaDivergente = '';
  let segmentoTabelaDivergente = '';
  let mvaPrResolvida: ReturnType<typeof resolverCestMvaSeguro> | null = null;

  if (ncmLimpoDifal.length >= 4 && !exclusaoSt.excluidoDaSt) {
    mvaPrResolvida = resolverCestMvaSeguro({
      ncm: ncmLimpoDifal,
      cest: input.cest,
      descricao: input.xProd,
      uf: 'PR',
      dataFatoGerador: dataFatoNormalizada,
    });
  }

  if (input.sujeitoStInternaPr !== undefined) {
    sujeitoStAnexoIxPr = Boolean(input.sujeitoStInternaPr) && !exclusaoSt.excluidoDaSt;
    if (sujeitoStAnexoIxPr) {
      detalheStAnexoIx = 'Mercadoria sujeita ao regime de Substituição Tributária interna no Paraná sem retenção pelo remetente de outra UF.';
    }
  } else if (
    finalidade === 'comercializacao' &&
    mvaPrResolvida &&
    mvaPrResolvida.sujeitoSt &&
    !mvaPrResolvida.excluidoDaSt &&
    !mvaPrResolvida.ehMonofasico
  ) {
    const cestTabLimpo = String(mvaPrResolvida.cestTabela ?? '').replace(/\D/g, '');
    if (
      Boolean(mvaPrResolvida.encontradoPorPrefixo) &&
      cestXmlLimpo.length === 7 &&
      cestTabLimpo.length === 7 &&
      cestXmlLimpo !== cestTabLimpo
    ) {
      sujeitoStAnexoIxPr = false;
      cestDivergenteAnexoIx = true;
      cestTabelaDivergente = mvaPrResolvida.cestFormatado || cestTabLimpo;
      segmentoTabelaDivergente = mvaPrResolvida.segmento || 'ST PR';
      const cestXmlFmt = formatarCestCodigo(cestXmlLimpo) || cestXmlLimpo;
      const alertaCestDiv = `[CEST_XML_DIVERGENTE_ANEXO_IX_PR] Item NCM ${input.ncm} com CEST XML ${cestXmlFmt} diverge do registro por prefixo no Anexo IX/PR (${cestTabelaDivergente} — ${segmentoTabelaDivergente}). Não enquadrado automaticamente em ICMS-ST na entrada; conferir binômio NCM × Descrição no Anexo IX do RICMS/PR.`;
      alertasAuditoria.push(alertaCestDiv);
      memoriaCalculo.push(alertaCestDiv);
    } else {
      sujeitoStAnexoIxPr = true;
      detalheStAnexoIx = `Mercadoria constante do Anexo IX do RICMS/PR (${mvaPrResolvida.segmento || 'ST PR'}${mvaPrResolvida.cestFormatado ? `, CEST ${mvaPrResolvida.cestFormatado}` : ''}, MVA original ${mvaPrResolvida.mvaOriginalPct}%) sem ICMS-ST retido na NF-e de origem.`;
    }
  }

  if (
    (finalidade === 'comercializacao' || (finalidade === 'industrializacao' && input.sujeitoStInternaPr === true)) &&
    sujeitoStAnexoIxPr
  ) {
    const baseOpStDec = DecimalHalfEven.max(
      0,
      new DecimalHalfEven(vProd)
        .minus(vDesc)
        .plus(vFrete)
        .plus(vSeg)
        .plus(vOutro)
        .plus(vIpi)
        .plus(parcelaIva2027)
    ).toDecimalPlaces(2);
    const baseOperacaoSt = baseOpStDec.toNumber();

    const mvaOrigPct = Number(mvaPrResolvida?.mvaOriginalPct ?? 0);
    const aliqIntraTotalSt = new DecimalHalfEven(aliqInternaEfetiva).plus(aliqFecopPrPct).toNumber();
    const remetenteSn = crtE === 1 || crtE === 4;
    const calcMva = calcularMvaAjustadaInterestadual({
      mvaOriginalPct: mvaOrigPct,
      aliqInterPct: pIcmsOrigemPct,
      aliqIntraDestinoPct: aliqIntraTotalSt,
      remetenteSimplesNacional: remetenteSn,
    });
    const mvaAplicadaTipo: 'ORIGINAL' | 'AJUSTADA' =
      remetenteSn || calcMva.tipoMva !== 'AJUSTADA' ? 'ORIGINAL' : 'AJUSTADA';
    const mvaEfetivaPct = calcMva.mvaAplicadaPct;

    const bcStExataDec = baseOpStDec.mul(
      new DecimalHalfEven(1).plus(new DecimalHalfEven(mvaEfetivaPct).div(100))
    );
    const baseCalculoSt = bcStExataDec.toDecimalPlaces(2).toNumber();

    const vIcmsOrigemStDec =
      input.vIcmsOrigem !== undefined
        ? new DecimalHalfEven(r2(input.vIcmsOrigem))
        : DecimalHalfEven.max(
            0,
            new DecimalHalfEven(vProd).minus(vDesc).plus(vFrete).plus(vSeg).plus(vOutro)
          )
            .mul(pIcmsOrigemPct)
            .div(100)
            .toDecimalPlaces(2);
    const vIcmsOrigemSt = vIcmsOrigemStDec.toNumber();

    const valorIcmsStEntrada = DecimalHalfEven.max(
      0,
      bcStExataDec.mul(aliqInternaEfetiva).div(100).minus(vIcmsOrigemStDec)
    )
      .toDecimalPlaces(2)
      .toNumber();
    const valorFecopSt =
      aliqFecopPrPct > 0
        ? bcStExataDec.mul(aliqFecopPrPct).div(100).toDecimalPlaces(2).toNumber()
        : 0;
    const valorTotalStItem = new DecimalHalfEven(valorIcmsStEntrada)
      .plus(valorFecopSt)
      .toDecimalPlaces(2)
      .toNumber();

    const segmentoSt = mvaPrResolvida?.segmento || '';
    const cestAplicadoAnexoIX =
      mvaPrResolvida?.cestFormatado ||
      formatarCestCodigo(mvaPrResolvida?.cestTabela) ||
      (cestXmlLimpo.length === 7 ? formatarCestCodigo(cestXmlLimpo) : undefined);

    const ehProtocolo111FerramentasSp =
      ufE === 'SP' &&
      dataFatoNormalizada >= '2026-10-01' &&
      (/ferramentas/i.test(segmentoSt) || String(mvaPrResolvida?.cestTabela || '').startsWith('08'));

    const regraMvaFundamento = ehProtocolo111FerramentasSp
      ? `Protocolo ICMS nº 111/2026 (revogou Protocolo 29/2013 a partir de 01/10/2026) c/c Art. 11 e Art. 1º, § 7º do Anexo IX RICMS/PR e ${calcMva.fundamentoLegal}`
      : `Art. 11 e Art. 1º, § 7º do Anexo IX do RICMS/PR c/c ${calcMva.fundamentoLegal}`;

    memoriaCalculo.push(detalheStAnexoIx);
    if (ehProtocolo111FerramentasSp) {
      memoriaCalculo.push(
        'Protocolo ICMS nº 111/2026 (revogou o Protocolo ICMS nº 29/2013 em 01/10/2026): operação SP → PR sem retenção na origem transfere ao adquirente paranaense a responsabilidade pelo ICMS-ST na entrada (Art. 11 do Anexo IX do RICMS/PR).'
      );
    }
    memoriaCalculo.push(
      `Base da Operação ST (com IPI R$ ${vIpi.toFixed(2)}${parcelaIva2027 > 0 ? ` + Consulta 48/2026 R$ ${parcelaIva2027.toFixed(2)}` : ''}): ${vProd.toFixed(2)} - ${vDesc.toFixed(2)} + ${vFrete.toFixed(2)} + ${vSeg.toFixed(2)} + ${vOutro.toFixed(2)} + ${vIpi.toFixed(2)}${parcelaIva2027 > 0 ? ` + ${parcelaIva2027.toFixed(2)}` : ''} = R$ ${baseOperacaoSt.toFixed(2)}`
    );
    if (mvaAplicadaTipo === 'AJUSTADA') {
      memoriaCalculo.push(
        `MVA Ajustada (Conv. ICMS 35/2011 · remetente CRT ${crtE}): (((1 + ${(mvaOrigPct / 100).toFixed(4)}) × (1 - ${(pIcmsOrigemPct / 100).toFixed(2)})) / (1 - ${(aliqIntraTotalSt / 100).toFixed(4)})) - 1 = ${mvaEfetivaPct.toFixed(2)}% (MVA Original ${mvaOrigPct.toFixed(2)}%).`
      );
    } else {
      memoriaCalculo.push(
        `MVA Original aplicada (Conv. ICMS 35/2011 · remetente CRT ${crtE}): ${mvaEfetivaPct.toFixed(2)}%.`
      );
    }
    memoriaCalculo.push(
      `Base de Cálculo ST (BC-ST): R$ ${baseOperacaoSt.toFixed(2)} × (1 + ${mvaEfetivaPct.toFixed(2)}%) = R$ ${baseCalculoSt.toFixed(2)}`
    );
    memoriaCalculo.push(
      `ICMS-ST Entrada (Art. 11 Anexo IX): (R$ ${baseCalculoSt.toFixed(2)} × ${aliqInternaEfetiva.toFixed(2)}%) - ICMS Origem R$ ${vIcmsOrigemSt.toFixed(2)} = R$ ${valorIcmsStEntrada.toFixed(2)}`
    );
    if (valorFecopSt > 0) {
      memoriaCalculo.push(
        `FECOP-ST Apartado (${aliqFecopPrPct.toFixed(2)}%): R$ ${baseCalculoSt.toFixed(2)} × ${aliqFecopPrPct.toFixed(2)}% = R$ ${valorFecopSt.toFixed(2)}`
      );
    }
    memoriaCalculo.push(
      'Responsabilidade atribuída ao adquirente paranaense pelo ICMS-ST na entrada (Art. 11 do Anexo IX do RICMS/PR), afastando a cumulação com Antecipação Art. 16 (Art. 16, § 1º, II) e DIFAL.'
    );

    const guiaSt = naoInscritoPr
      ? 'GNRE'
      : crtD === 1 || crtD === 4
      ? 'DeSTDA / GR-PR'
      : 'GR-PR';
    const vencimentoSt = naoInscritoPr
      ? 'Antes da saída da mercadoria (Art. 542 RICMS/PR)'
      : crtD === 1 || crtD === 4
      ? 'Dia 3 do 2º mês subsequente à entrada (Art. 74, § 16, II c/c Art. 13 do Anexo XI RICMS/PR e Dec. 11.314/2025)'
      : 'Conforme calendário do Art. 74 do RICMS/PR (ICMS-ST Entrada Art. 11 Anexo IX)';
    const codigoAjusteEfdSt =
      naoInscritoPr || crtD === 1 || crtD === 4
        ? undefined
        : 'EFD Reg. E210 / E250 (ICMS-ST)';
    const obrigacaoSt = naoInscritoPr
      ? 'Recolhimento antecipado por operação via GNRE (destinatário sem IE ativa no CAD/ICMS-PR)'
      : crtD === 1 || crtD === 4
      ? 'DeSTDA / GR-PR até o dia 3 do 2º mês subsequente à entrada (Art. 74, § 16, II c/c Art. 13 do Anexo XI RICMS/PR)'
      : 'Escrituração EFD-ICMS/IPI (Reg. E210/E250 — ICMS-ST) e recolhimento em GR-PR';

    return {
      sujeitoDifal: false,
      tipoDifal: 'nao_aplicavel',
      modalidadeBase: 'base_simples',
      exigeRecolhimento: valorTotalStItem > 0,
      modalidade: 'ICMS_ST_ENTRADA_ANEXO_IX',
      statusRotulo: 'ICMS-ST Entrada (Anexo IX)',
      cstIcms: cstLimpo || undefined,
      csosn: csosnLimpo || undefined,
      cfop: cfopLimpo || undefined,
      parcelaIbsCbsBcIcms: parcelaIva2027,
      aliquotaOrigem: pIcmsOrigemPct,
      valorIcmsOrigem: vIcmsOrigemSt,
      aliquotaDestino: aliqInternaBase,
      aliquotaFecop: aliqFecopPrPct,
      aliquotaInternaEfetiva: aliqInternaEfetiva,
      baseCalculoOrigem: baseOperacaoSt,
      baseCalculoDestino: baseCalculoSt,
      baseCalculoOperacao: baseOperacaoSt,
      baseCalculoDifal: 0,
      mvaOriginalPct: mvaOrigPct,
      mvaAjustadaPct: mvaEfetivaPct,
      mvaAplicadaTipo,
      baseOperacaoSt,
      baseCalculoSt,
      valorIcmsStEntrada,
      cestAplicadoAnexoIX,
      regraMvaFundamento,
      valorDifal: 0,
      valorFecop: valorFecopSt,
      valorTotalRecolher: valorTotalStItem,
      valorDebitoDifal: 0,
      valorDebitoFecop: valorFecopSt,
      valorTotalDebito: valorTotalStItem,
      valorDifalConsumoAtivo: 0,
      valorAntecipacaoArt16: 0,
      efeitoCaixaLiquido: valorTotalStItem,
      guiaRecolhimento: guiaSt,
      vencimento: vencimentoSt,
      ...(codigoAjusteEfdSt ? { codigoAjusteEfd: codigoAjusteEfdSt } : {}),
      obrigacaoAcessoria: obrigacaoSt,
      alertasAuditoria,
      memoriaCalculo,
      fundamentacaoLegal: ehProtocolo111FerramentasSp
        ? 'Art. 11 e Art. 1º, § 7º do Anexo IX c/c Art. 16, § 1º, II do RICMS/PR e Protocolo ICMS nº 111/2026 (Substituição Tributária na Entrada).'
        : 'Art. 11 e Art. 1º, § 7º do Anexo IX c/c Art. 16, § 1º, II do RICMS/PR (Substituição Tributária na Entrada).',
    };
  }

  // ---------------------------------------------------------------------------
  // MODALIDADE 3: ANTECIPAÇÃO TRIBUTÁRIA ART. 16 (Alíquota 4% ou NCM 27.11)
  // ---------------------------------------------------------------------------
  const ehAliquota4 = Math.abs(pIcmsOrigemPct - 4.0) <= 0.01;
  const ehGasNatural = ehGasNatural2711;

  if (
    (finalidade === 'comercializacao' || finalidade === 'industrializacao') &&
    (ehAliquota4 || ehGasNatural)
  ) {
    // Exclusão Art. 16, § 1º, I: remetente optante pelo Simples Nacional
    if (crtE === 1 || crtE === 4) {
      const motivoSnEmit = 'Remetente optante pelo Simples Nacional (CRT 1/4) — dispensado de Antecipação Tributária Art. 16 conforme Art. 16, § 1º, I do RICMS/PR.';
      memoriaCalculo.push(motivoSnEmit);
      return {
        sujeitoDifal: false,
        tipoDifal: 'nao_aplicavel',
        modalidadeBase: 'isento',
        exigeRecolhimento: false,
        modalidade: 'DISPENSADO',
        statusRotulo: 'Dispensado (Emitente SN)',
        motivoDispensa: motivoSnEmit,
        cstIcms: cstLimpo || undefined,
        csosn: csosnLimpo || undefined,
        cfop: cfopLimpo || undefined,
        parcelaIbsCbsBcIcms: parcelaIva2027,
        aliquotaOrigem: pIcmsOrigemPct,
        aliquotaDestino: aliqInternaBase,
        aliquotaFecop: 0,
        aliquotaInternaEfetiva: aliqInternaEfetiva,
        baseCalculoOrigem: baseCalculoSemIpi,
        baseCalculoDestino: 0,
        baseCalculoOperacao: baseCalculoSemIpi,
        baseCalculoDifal: 0,
        valorDifal: 0,
        valorFecop: 0,
        valorTotalRecolher: 0,
        valorDebitoDifal: 0,
        valorDebitoFecop: 0,
        valorTotalDebito: 0,
        valorDifalConsumoAtivo: 0,
        valorAntecipacaoArt16: 0,
        efeitoCaixaLiquido: 0,
        guiaRecolhimento: 'DISPENSADO',
        alertasAuditoria,
        memoriaCalculo,
        fundamentacaoLegal: 'RICMS/PR Art. 16, § 1º, I — inaplicável às entradas remetidas por optante pelo Simples Nacional.',
      };
    }

    const baseCalculoOperacao = baseCalculoSemIpi; // Art. 16 sem IPI na comercialização/industrialização
    const isRegimeNormalDest = crtD === 3 || crtD === 2;
    const usarDiferimentoParcial =
      input.aplicarDiferimentoParcialArt16 ??
      input.aplicarCarga12Art16SN ??
      isRegimeNormalDest;

    const aliqInternaAplicada = usarDiferimentoParcial
      ? Math.min(12.0, aliqInternaEfetiva)
      : aliqInternaEfetiva;

    const difAliquota = DecimalHalfEven.max(
      0,
      new DecimalHalfEven(aliqInternaAplicada).minus(pIcmsOrigemPct)
    ).toNumber();

    const valorAntecipacao =
      difAliquota > 0
        ? baseOpComercialDec.mul(difAliquota).div(100).toDecimalPlaces(2).toNumber()
        : 0;

    memoriaCalculo.push(
      `Base de Cálculo Art. 16 (sem IPI na ${finalidade}${parcelaIva2027 > 0 ? `, incluindo Consulta SEFA/PR 48/2026 R$ ${parcelaIva2027.toFixed(2)}` : ''}): ${vProd.toFixed(2)} - ${vDesc.toFixed(2)} + ${vFrete.toFixed(2)} + ${vSeg.toFixed(2)} + ${vOutro.toFixed(2)}${parcelaIva2027 > 0 ? ` + ${parcelaIva2027.toFixed(2)}` : ''} = R$ ${baseCalculoOperacao.toFixed(2)}`
    );
    memoriaCalculo.push(`Alíquota Interestadual de Origem (RSF nº 13/2012): ${pIcmsOrigemPct.toFixed(2)}%`);
    if (usarDiferimentoParcial) {
      memoriaCalculo.push(
        `Alíquota Interna Efetiva PR: ${aliqInternaAplicada.toFixed(2)}% (Diferimento Parcial Art. 28 do Anexo VIII c/c Art. 16, § 1º, III e Consulta SEFA/PR nº 124/2016; alíquota nominal do produto: ${aliqInternaEfetiva.toFixed(2)}%).`
      );
    } else {
      memoriaCalculo.push(
        `Alíquota Interna Efetiva PR: ${aliqInternaAplicada.toFixed(2)}% (sem aplicação do diferimento parcial do Art. 28 do Anexo VIII${isRegimeNormalDest ? ' por parametrização do cenário' : ' — destinatário Simples Nacional / MEI'}).`
      );
    }
    memoriaCalculo.push(
      `Cálculo da Antecipação Art. 16: R$ ${baseCalculoOperacao.toFixed(2)} × (${aliqInternaAplicada.toFixed(2)}% - ${pIcmsOrigemPct.toFixed(2)}% = ${difAliquota.toFixed(2)}%) = R$ ${valorAntecipacao.toFixed(2)}`
    );

    if (isRegimeNormalDest) {
      memoriaCalculo.push(
        'Regime Normal: débito de antecipação acompanhado de crédito fiscal simultâneo na EFD ICMS/IPI (Art. 16, §§ 2º e 3º) -> Efeito caixa líquido R$ 0,00.'
      );
      return {
        sujeitoDifal: false,
        tipoDifal: 'nao_aplicavel',
        modalidadeBase: 'base_simples',
        exigeRecolhimento: valorAntecipacao > 0,
        modalidade: 'ANTECIPACAO_4_PCT_ART16',
        statusRotulo: 'Antecipação Art. 16',
        cstIcms: cstLimpo || undefined,
        csosn: csosnLimpo || undefined,
        cfop: cfopLimpo || undefined,
        diferimentoParcialAplicado: usarDiferimentoParcial,
        parcelaIbsCbsBcIcms: parcelaIva2027,
        aliquotaOrigem: pIcmsOrigemPct,
        aliquotaDestino: aliqInternaAplicada,
        aliquotaFecop: 0,
        aliquotaInternaEfetiva: aliqInternaAplicada,
        baseCalculoOrigem: baseCalculoOperacao,
        baseCalculoDestino: baseCalculoOperacao,
        baseCalculoOperacao,
        baseCalculoDifal: 0,
        valorDifal: valorAntecipacao,
        valorFecop: 0,
        valorTotalRecolher: valorAntecipacao,
        valorDebitoDifal: valorAntecipacao,
        valorDebitoFecop: 0,
        valorTotalDebito: valorAntecipacao,
        valorDifalConsumoAtivo: 0,
        valorAntecipacaoArt16: valorAntecipacao,
        efeitoCaixaLiquido: 0,
        guiaRecolhimento: 'CONTA_GRAFICA_EFD',
        vencimento: 'Apuração mensal EFD ICMS/IPI (Art. 16, §§ 2º e 3º RICMS/PR)',
        codigoAjusteEfd: 'Outros Débitos — Reg. E111 (conferir código vigente na Tabela 5.1.1 SEFA/PR)',
        obrigacaoAcessoria: 'Lançamento a débito (Reg. E111) com crédito concomitante na EFD ICMS/IPI',
        alertasAuditoria,
        memoriaCalculo,
        fundamentacaoLegal: 'RICMS/PR Art. 7º, § 7º e Art. 16, § 1º, III c/c Art. 28 do Anexo VIII, Consulta SEFA/PR nº 124/2016 e Lei Estadual nº 18.879/2016.',
      };
    }

    const guiaSn = naoInscritoPr ? 'GNRE' : 'GR-PR';
    const vencimentoSn = naoInscritoPr
      ? 'Antes da saída da mercadoria (Art. 542 RICMS/PR)'
      : 'Dia 3 do 2º mês subsequente (Art. 16, § 4º c/c Art. 74, § 16, II RICMS/PR e Dec. 11.314/2025)';
    const obrigacaoSn = naoInscritoPr
      ? 'GNRE antecipada por operação (contribuinte não inscrito no CAD/ICMS-PR)'
      : 'DeSTDA (SEDIF-SN) até o dia 28 do mês subsequente + GR-PR até o dia 3 do 2º mês subsequente';

    memoriaCalculo.push(
      `Simples Nacional / MEI: recolhimento definitivo sem direito a crédito fiscal (${naoInscritoPr ? 'GNRE' : 'DeSTDA/GR-PR'} — ${vencimentoSn}).`
    );

    return {
      sujeitoDifal: false,
      tipoDifal: 'nao_aplicavel',
      modalidadeBase: 'base_simples',
      exigeRecolhimento: valorAntecipacao > 0,
      modalidade: 'ANTECIPACAO_4_PCT_ART16',
      statusRotulo: 'Antecipação Art. 16',
      cstIcms: cstLimpo || undefined,
      csosn: csosnLimpo || undefined,
      cfop: cfopLimpo || undefined,
      diferimentoParcialAplicado: usarDiferimentoParcial,
      parcelaIbsCbsBcIcms: parcelaIva2027,
      aliquotaOrigem: pIcmsOrigemPct,
      aliquotaDestino: aliqInternaAplicada,
      aliquotaFecop: 0,
      aliquotaInternaEfetiva: aliqInternaAplicada,
      baseCalculoOrigem: baseCalculoOperacao,
      baseCalculoDestino: baseCalculoOperacao,
      baseCalculoOperacao,
      baseCalculoDifal: 0,
      valorDifal: valorAntecipacao,
      valorFecop: 0,
      valorTotalRecolher: valorAntecipacao,
      valorDebitoDifal: valorAntecipacao,
      valorDebitoFecop: 0,
      valorTotalDebito: valorAntecipacao,
      valorDifalConsumoAtivo: 0,
      valorAntecipacaoArt16: valorAntecipacao,
      efeitoCaixaLiquido: valorAntecipacao,
      guiaRecolhimento: guiaSn,
      vencimento: vencimentoSn,
      obrigacaoAcessoria: obrigacaoSn,
      alertasAuditoria,
      memoriaCalculo,
      fundamentacaoLegal: 'RICMS/PR Art. 7º, § 7º, Art. 16 (caput e §§ 1º e 4º) c/c Art. 28 do Anexo VIII, Consulta SEFA/PR nº 124/2016, Lei nº 18.879/2016 e Dec. PR nº 11.314/2025.',
    };
  }

  // ---------------------------------------------------------------------------
  // MODALIDADE 4: COMERCIALIZAÇÃO / INDUSTRIALIZAÇÃO NACIONAL (12% ou outra != 4%) FORA DA ST
  // ---------------------------------------------------------------------------
  const motivoDispensa12 = cestDivergenteAnexoIx
    ? `CEST XML (${formatarCestCodigo(cestXmlLimpo) || cestXmlLimpo}) diverge do CEST ${cestTabelaDivergente} (${segmentoTabelaDivergente}) encontrado apenas por prefixo NCM no Anexo IX/PR — dispensado de ICMS-ST na entrada até conferência do binômio NCM × Descrição.`
    : `Operação de ${finalidade} com alíquota interestadual de ${pIcmsOrigemPct}% (não enquadrada em 4%/NCM 27.11 do Art. 16) e fora da ST — sem DIFAL nem Antecipação no PR.`;
  memoriaCalculo.push(motivoDispensa12);

  return {
    sujeitoDifal: false,
    tipoDifal: 'nao_aplicavel',
    modalidadeBase: 'isento',
    exigeRecolhimento: false,
    modalidade: 'DISPENSADO',
    statusRotulo: cestDivergenteAnexoIx
      ? 'Dispensado (CEST fora do Anexo IX PR)'
      : `Dispensado (${pIcmsOrigemPct}% Revenda)`,
    motivoDispensa: motivoDispensa12,
    cstIcms: cstLimpo || undefined,
    csosn: csosnLimpo || undefined,
    cfop: cfopLimpo || undefined,
    parcelaIbsCbsBcIcms: parcelaIva2027,
    aliquotaOrigem: pIcmsOrigemPct,
    aliquotaDestino: aliqInternaBase,
    aliquotaFecop: 0,
    aliquotaInternaEfetiva: aliqInternaEfetiva,
    baseCalculoOrigem: baseCalculoSemIpi,
    baseCalculoDestino: 0,
    baseCalculoOperacao: baseCalculoSemIpi,
    baseCalculoDifal: 0,
    valorDifal: 0,
    valorFecop: 0,
    valorTotalRecolher: 0,
    valorDebitoDifal: 0,
    valorDebitoFecop: 0,
    valorTotalDebito: 0,
    valorDifalConsumoAtivo: 0,
    valorAntecipacaoArt16: 0,
    efeitoCaixaLiquido: 0,
    guiaRecolhimento: 'DISPENSADO',
    alertasAuditoria,
    memoriaCalculo,
    fundamentacaoLegal: 'RICMS/PR (Decreto nº 7.871/2017) Art. 3º, Art. 8º, § 12 e Art. 16 — não prevê DIFAL nem antecipação para revenda/industrialização fora da alíquota de 4% e fora da ST.',
  };
}

/**
 * Calcula o DIFAL em operações interestaduais destinadas a Consumidor Final
 * Não Contribuinte no Paraná (B2C - Art. 541 RICMS/PR c/c EC 87/2015 e LC 190/2021).
 */
export function calcularDifalNaoContribuintePR(
  input: EntradaDifalNaoContribuintePR
): DiagnosticoDifalNaoContribuinte {
  const memoriaCalculo: string[] = [];
  const crtE = Number(input.crtEmitente);

  // Dispensa constitucional e pacificada do Simples Nacional (ADIs 5464 e 5469 do STF)
  if (crtE === 1 || crtE === 4) {
    memoriaCalculo.push(
      'Remetente optante pelo Simples Nacional ou MEI está dispensado do recolhimento de DIFAL nas vendas interestaduais a consumidor final não contribuinte, conforme decisão vinculante do STF nas ADIs 5464 e 5469 acatada pela SEFA/PR.'
    );

    return {
      exigeRecolhimento: false,
      baseCalculoUnica: 0,
      aliquotaOrigem: 0,
      aliquotaDestino: 0,
      aliquotaFecop: 0,
      valorDebitoDifal: 0,
      valorDebitoFecop: 0,
      valorTotalDebito: 0,
      fundamentacaoLegal: 'ADIs 5464 e 5469 do STF (Cláusula nona do Convênio ICMS 93/2015 declarada inconstitucional).',
      memoriaCalculo,
    };
  }

  const dadosPr = resolverAliquotaPrBitemporal(input.ncm, input.dataFatoGerador);
  const aliqInternaBase = input.aliqInternaPrOverridePct ?? dadosPr.aliquotaIcmsPct;
  const aliqFecopPrPct = input.aliqFecopPrOverridePct ?? dadosPr.aliquotaFecopPct;
  const aliqInternaEfetiva = input.pRedBcInternaPrPct
    ? new DecimalHalfEven(aliqInternaBase)
        .mul(new DecimalHalfEven(1).minus(new DecimalHalfEven(input.pRedBcInternaPrPct).div(100)))
        .toDecimalPlaces(2)
        .toNumber()
    : aliqInternaBase;

  const pIcmsOrigemPct = input.pIcmsOrigemPct ?? 12.0;

  // Base Única "por dentro" — Art. 541 RICMS/PR c/c LC 190/2021
  const aliqEfetDec = new DecimalHalfEven(aliqInternaEfetiva);
  const aliqFecopDec = new DecimalHalfEven(aliqFecopPrPct);
  const divisorDec = new DecimalHalfEven(1).minus(aliqEfetDec.plus(aliqFecopDec).div(100));
  const difAliquotaDec = DecimalHalfEven.max(0, aliqEfetDec.minus(pIcmsOrigemPct));

  if (divisorDec.lte(0) || (difAliquotaDec.lte(0) && aliqFecopDec.lte(0))) {
    memoriaCalculo.push('Divisor de Base Única inválido ou diferença de alíquota nula — sem DIFAL devido.');
    return {
      exigeRecolhimento: false,
      baseCalculoUnica: 0,
      aliquotaOrigem: pIcmsOrigemPct,
      aliquotaDestino: aliqInternaEfetiva,
      aliquotaFecop: aliqFecopPrPct,
      valorDebitoDifal: 0,
      valorDebitoFecop: 0,
      valorTotalDebito: 0,
      fundamentacaoLegal: `Art. 541 do RICMS/PR c/c Lei Complementar Federal nº 190/2021 e Convênio ICMS 235/2021 (${dadosPr.dispositivoLegal}).`,
      memoriaCalculo,
    };
  }

  const baseCalculoUnica = new DecimalHalfEven(input.vOper || 0)
    .div(divisorDec)
    .toDecimalPlaces(2)
    .toNumber();

  const valorDebitoDifal = new DecimalHalfEven(baseCalculoUnica)
    .mul(difAliquotaDec.div(100))
    .toDecimalPlaces(2)
    .toNumber();
  const valorDebitoFecop = new DecimalHalfEven(baseCalculoUnica)
    .mul(aliqFecopDec.div(100))
    .toDecimalPlaces(2)
    .toNumber();
  const valorTotalDebito = new DecimalHalfEven(valorDebitoDifal)
    .plus(valorDebitoFecop)
    .toDecimalPlaces(2)
    .toNumber();
  const divisor = divisorDec.toNumber();

  memoriaCalculo.push(`Valor da Operação de Partida: R$ ${input.vOper.toFixed(2)}`);
  memoriaCalculo.push(`Divisor Base Única: 1 - (${aliqInternaEfetiva}% + ${aliqFecopPrPct}%) / 100 = ${divisor.toFixed(4)}`);
  memoriaCalculo.push(`Base de Cálculo Única ("por dentro"): R$ ${baseCalculoUnica.toFixed(2)}`);
  memoriaCalculo.push(`DIFAL Destino PR: ${baseCalculoUnica.toFixed(2)} * (${aliqInternaEfetiva}% - ${pIcmsOrigemPct}%) = R$ ${valorDebitoDifal.toFixed(2)}`);
  if (aliqFecopPrPct > 0) {
    memoriaCalculo.push(`FECOP PR (${aliqFecopPrPct}%): ${baseCalculoUnica.toFixed(2)} * ${aliqFecopPrPct}% = R$ ${valorDebitoFecop.toFixed(2)} (Art. 14-A da Lei nº 11.580/1996 e Anexo XII do RICMS/PR)`);
  }

  return {
    exigeRecolhimento: valorTotalDebito > 0,
    baseCalculoUnica,
    aliquotaOrigem: pIcmsOrigemPct,
    aliquotaDestino: aliqInternaEfetiva,
    aliquotaFecop: aliqFecopPrPct,
    valorDebitoDifal,
    valorDebitoFecop,
    valorTotalDebito,
    fundamentacaoLegal: `Art. 541 do RICMS/PR c/c Lei Complementar Federal nº 190/2021 e Convênio ICMS 235/2021 (${dadosPr.dispositivoLegal}).`,
    memoriaCalculo,
  };
}

/**
 * Consolida pericialmente os diagnósticos de DIFAL de todos os itens de uma NF-e de entrada.
 */
export function consolidarDifalNfeEntrada(
  itensDiagnostico: Array<{ nItem?: number; xProd?: string; ncm?: string; diagnostico: DiagnosticoDifalEntrada }>
): ResumoDifalNfeEntrada {
  let totalBaseDifalDec = new DecimalHalfEven(0);
  let totalBaseAntecipacaoDec = new DecimalHalfEven(0);
  let totalBaseStEntradaDec = new DecimalHalfEven(0);
  let totalDebitoDifalDec = new DecimalHalfEven(0);
  let totalDebitoFecopDec = new DecimalHalfEven(0);
  let totalAntecipacaoArt16Dec = new DecimalHalfEven(0);
  let totalIcmsStEntradaDec = new DecimalHalfEven(0);
  let totalEfeitoCaixaLiquidoDec = new DecimalHalfEven(0);

  let qtdItensComDebito = 0;
  let qtdItensDifalConsumoAtivo = 0;
  let qtdItensUsoConsumo = 0;
  let qtdItensAtivoImobilizado = 0;
  let qtdItensAntecipacaoArt16 = 0;
  let qtdItensStEntradaArt11 = 0;

  const guiasSet = new Set<string>();
  const obrigacoesSet = new Set<string>();
  const prazosSet = new Set<string>();
  const alertasConsolidados: string[] = [];

  const itensFormatados = itensDiagnostico.map((item, idx) => {
    const diag = item.diagnostico;
    const nItem = item.nItem ?? (idx + 1);
    const xProd = item.xProd ?? `Item ${nItem}`;
    const ncm = item.ncm ?? '';

    const ehDifalConsumoAtivo =
      diag.modalidade === 'DIFAL_USO_CONSUMO' || diag.modalidade === 'DIFAL_ATIVO_IMOBILIZADO';
    const ehAntec16 = diag.modalidade === 'ANTECIPACAO_4_PCT_ART16';
    const ehStEntrada =
      diag.modalidade === 'ICMS_ST_ENTRADA_ART11' || diag.modalidade === 'ICMS_ST_ENTRADA_ANEXO_IX';

    const valDifalConsumo = ehDifalConsumoAtivo
      ? Number(diag.valorDifalConsumoAtivo ?? diag.valorDebitoDifal ?? 0)
      : 0;
    const valAntec16 = ehAntec16
      ? Number(diag.valorAntecipacaoArt16 ?? diag.valorDebitoDifal ?? 0)
      : 0;
    const valIcmsStEntrada = ehStEntrada ? Number(diag.valorIcmsStEntrada ?? 0) : 0;
    const valFecop = Number(diag.valorDebitoFecop ?? 0);
    const valTotalItem = new DecimalHalfEven(valDifalConsumo)
      .plus(valAntec16)
      .plus(valIcmsStEntrada)
      .plus(valFecop)
      .toDecimalPlaces(2)
      .toNumber();

    if (valTotalItem > 0) {
      qtdItensComDebito += 1;
    }

    if (diag.modalidade === 'DIFAL_USO_CONSUMO') qtdItensUsoConsumo += 1;
    if (diag.modalidade === 'DIFAL_ATIVO_IMOBILIZADO') qtdItensAtivoImobilizado += 1;
    if (ehDifalConsumoAtivo) {
      qtdItensDifalConsumoAtivo += 1;
      totalBaseDifalDec = totalBaseDifalDec.plus(diag.baseCalculoDifal || 0);
      totalDebitoDifalDec = totalDebitoDifalDec.plus(valDifalConsumo);
    }
    if (ehAntec16) {
      qtdItensAntecipacaoArt16 += 1;
      totalBaseAntecipacaoDec = totalBaseAntecipacaoDec.plus(diag.baseCalculoOperacao || 0);
      totalAntecipacaoArt16Dec = totalAntecipacaoArt16Dec.plus(valAntec16);
    }
    if (ehStEntrada) {
      qtdItensStEntradaArt11 += 1;
      totalBaseStEntradaDec = totalBaseStEntradaDec.plus(diag.baseCalculoSt || 0);
      totalIcmsStEntradaDec = totalIcmsStEntradaDec.plus(valIcmsStEntrada);
    }

    totalDebitoFecopDec = totalDebitoFecopDec.plus(valFecop);
    totalEfeitoCaixaLiquidoDec = totalEfeitoCaixaLiquidoDec.plus(diag.efeitoCaixaLiquido || 0);

    if (diag.guiaRecolhimento && diag.guiaRecolhimento !== 'DISPENSADO') {
      if (ehDifalConsumoAtivo) {
        if (diag.guiaRecolhimento === 'GNRE') {
          guiasSet.add('GNRE DIFAL (Art. 542 RICMS/PR)');
        } else if (valDifalConsumo > 0) {
          guiasSet.add('GR-PR DIFAL (validar código de receita vigente SEFA/PR)');
        }
      }
      if (valFecop > 0) {
        guiasSet.add('GR-PR FECOP (Guia Apartada - validar código SEFA/PR)');
      }
      if (ehAntec16 && valAntec16 > 0) {
        if (diag.guiaRecolhimento === 'CONTA_GRAFICA_EFD') {
          guiasSet.add('CONTA_GRAFICA_EFD');
        } else if (diag.guiaRecolhimento === 'GNRE') {
          guiasSet.add('GNRE Antecipação Art. 16 (Art. 542)');
        } else {
          guiasSet.add('DeSTDA / GR-PR Antecipação Art. 16');
        }
      }
      if (ehStEntrada) {
        if (diag.guiaRecolhimento === 'GNRE') {
          guiasSet.add('GNRE ICMS-ST Anexo IX (Art. 542)');
        } else if (String(diag.guiaRecolhimento).includes('DeSTDA')) {
          guiasSet.add('DeSTDA / GR-PR ICMS-ST Entrada (Art. 11 Anexo IX)');
        } else {
          guiasSet.add('GR-PR ICMS-ST Anexo IX');
        }
      }
    }

    if (diag.vencimento && (diag.exigeRecolhimento || valTotalItem > 0)) {
      prazosSet.add(diag.vencimento);
    }
    if (diag.obrigacaoAcessoria && (diag.exigeRecolhimento || valTotalItem > 0)) {
      obrigacoesSet.add(diag.obrigacaoAcessoria);
    }

    if (diag.alertasAuditoria && diag.alertasAuditoria.length > 0) {
      for (const a of diag.alertasAuditoria) {
        if (!alertasConsolidados.includes(a)) alertasConsolidados.push(a);
      }
    }

    return {
      nItem,
      xProd,
      ncm,
      diagnostico: diag,
    };
  });

  const totalBaseDifal = totalBaseDifalDec.toDecimalPlaces(2).toNumber();
  const totalBaseAntecipacaoArt16 = totalBaseAntecipacaoDec.toDecimalPlaces(2).toNumber();
  const totalBaseStEntrada = totalBaseStEntradaDec.toDecimalPlaces(2).toNumber();
  const totalBaseCalculo = totalBaseDifalDec
    .plus(totalBaseAntecipacaoDec)
    .plus(totalBaseStEntradaDec)
    .toDecimalPlaces(2)
    .toNumber();
  const totalDebitoDifal = totalDebitoDifalDec.toDecimalPlaces(2).toNumber();
  const totalDebitoFecop = totalDebitoFecopDec.toDecimalPlaces(2).toNumber();
  const totalAntecipacaoArt16 = totalAntecipacaoArt16Dec.toDecimalPlaces(2).toNumber();
  const totalIcmsStEntrada = totalIcmsStEntradaDec.toDecimalPlaces(2).toNumber();
  const totalEfeitoCaixaLiquido = totalEfeitoCaixaLiquidoDec.toDecimalPlaces(2).toNumber();
  const totalGeralRecolher = totalDebitoDifalDec
    .plus(totalDebitoFecopDec)
    .plus(totalAntecipacaoArt16Dec)
    .plus(totalIcmsStEntradaDec)
    .toDecimalPlaces(2)
    .toNumber();
  const exigeRecolhimentoNaNota = totalGeralRecolher > 0 || qtdItensStEntradaArt11 > 0;

  return {
    totalItensAnalisados: itensDiagnostico.length,
    totalItensComDifal: qtdItensComDebito,
    totalDifalGeral: totalDebitoDifal,
    totalFecopGeral: totalDebitoFecop,
    totalGeralRecolher,
    exigeRecolhimentoNaNota,
    qtdItensComDebito,
    qtdItensDifalConsumoAtivo,
    qtdItensUsoConsumo,
    qtdItensAtivoImobilizado,
    qtdItensAntecipacaoArt16,
    qtdItensStEntradaArt11,
    totalBaseDifal,
    totalBaseAntecipacaoArt16,
    totalBaseStEntrada,
    totalBaseCalculo,
    totalDebitoDifal,
    totalDebitoFecop,
    totalAntecipacaoArt16,
    totalIcmsStEntrada,
    totalEfeitoCaixaLiquido,
    guiasNecessarias: Array.from(guiasSet),
    prazoPrincipal: Array.from(prazosSet).join('; ') || 'Sem recolhimento devido',
    obrigacoesAcessorias: Array.from(obrigacoesSet),
    alertasConsolidados,
    itens: itensFormatados,
  };
}

export interface OpcoesAuditoriaDifalEntrada {
  crtDestinatario?: '1' | '2' | '3' | '4' | number;
  inscritoEstadualPR?: boolean;
  destinacaoPadrao?: 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado';
  destinacaoPorItem?: Record<string | number, 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado'>;
  incluirIbsCbsBcIcms?: boolean;
  aplicarDiferimentoParcialArt16?: boolean;
  aplicarCarga12Art16SN?: boolean;
}

/**
 * Executa a auditoria completa e determinística de DIFAL, FECOP e Antecipação
 * para todos os itens de uma NF-e de entrada destinada a contribuinte paranaense.
 */
export function auditarDifalNotaEntrada(
  extracao: any,
  opcoes?: OpcoesAuditoriaDifalEntrada
): {
  itensDiagnostico: Record<string, DiagnosticoDifalEntrada>;
  resumoDifalNota: ResumoDifalNfeEntrada;
} {
  const crtDestinatario = opcoes?.crtDestinatario ?? 3;
  const inscritoEstadualPR = opcoes?.inscritoEstadualPR ?? true;
  const destinacaoPadrao = opcoes?.destinacaoPadrao ?? 'comercializacao';
  const destinacaoPorItem = opcoes?.destinacaoPorItem || {};
  const incluirIbsCbsBcIcms = opcoes?.incluirIbsCbsBcIcms;
  const aplicarDiferimentoParcialArt16 = opcoes?.aplicarDiferimentoParcialArt16;
  const aplicarCarga12Art16SN = opcoes?.aplicarCarga12Art16SN;

  const emitente = extracao?.emitente || {};
  const destinatario = extracao?.destinatario || {};
  const identificacao = extracao?.identificacao || {};
  const itens = Array.isArray(extracao?.itens) ? extracao.itens : [];

  const ufEmitente = emitente.uf || identificacao.ufEmitente || 'SP';
  const ufDestinatario = destinatario.uf || 'PR';
  const crtEmitente = emitente.crt ?? 3;
  const dataFatoGerador = identificacao.dataEmissao || new Date().toISOString().slice(0, 10);

  const itensDiagnostico: Record<string, DiagnosticoDifalEntrada> = {};
  const itensParaConsolidar: Array<{ nItem: number; xProd: string; ncm: string; diagnostico: DiagnosticoDifalEntrada }> = [];

  for (let idx = 0; idx < itens.length; idx++) {
    const item = itens[idx];
    const nItem = item.index ?? (idx + 1);
    const chaveItem = String(item.cProd || nItem);

    // 1. Determinação da destinação (override explícito com precedência nItem -> cProd -> inferência por CFOP)
    let destinacao: 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado';
    const overrideDest =
      destinacaoPorItem[nItem] ??
      destinacaoPorItem[String(nItem)] ??
      destinacaoPorItem[chaveItem];
    if (overrideDest) {
      destinacao = overrideDest;
    } else {
      const cfop = String(item.cfop || item.cfopEntradaMapeado || '');
      if (cfop.endsWith('556') || cfop.endsWith('407')) {
        destinacao = 'uso_consumo';
      } else if (cfop.endsWith('551') || cfop.endsWith('406')) {
        destinacao = 'ativo_imobilizado';
      } else {
        destinacao = destinacaoPadrao;
      }
    }

    const trib = item.tributos || {};
    const orig = item.origemTabelaA !== undefined
      ? item.origemTabelaA
      : (item.origemMercadoria !== undefined ? parseInt(String(item.origemMercadoria), 10) : trib.orig);

    const inputItem: EntradaApuracaoDifalPR = {
      nItem,
      cProd: item.cProd,
      xProd: item.xProd || `Item ${nItem}`,
      ncm: item.ncm || '',
      cest: item.cest,
      cfop: item.cfop || item.cfopEntradaMapeado || '',
      cstIcms: trib.cstIcms,
      csosn: trib.csosn,
      origemMercadoria: orig,
      finalidadeEntrada: destinacao,
      crtEmitente: crtEmitente as any,
      crtDestinatario: crtDestinatario as any,
      inscritoEstadualPR,
      ufEmitente,
      ufDestinatario,
      dataFatoGerador,
      vProd: Number(item.vProd || 0),
      vFrete: item.vFrete,
      vSeg: item.vSeg,
      vDesc: item.vDesc,
      vOutro: item.vOutro,
      vIpi: trib.vIPI ?? trib.vIpi ?? item.vIPI,
      pIcmsOrigemPct: trib.pICMS ?? trib.pIcms,
      vIcmsOrigem: trib.vICMS ?? trib.vIcms,
      vIcmsStDestacado: trib.vICMSST ?? trib.vIcmsSt,
      temStAnterior: Boolean(
        ['10', '30', '60', '70'].includes(String(trib.cstIcms || '').padStart(2, '0')) ||
        ['201', '202', '203', '500'].includes(String(trib.csosn || '').padStart(3, '0')) ||
        (trib.vICMSST ?? trib.vIcmsSt ?? 0) > 0 ||
        (trib.vICMSSTRet ?? item.vICMSSTRet ?? 0) > 0
      ),
      incluirIbsCbsBcIcms,
      vIbs: trib.vIBS ?? trib.vIbs,
      vCbs: trib.vCBS ?? trib.vCbs,
      vIs: trib.vIS ?? trib.vIs,
      aplicarDiferimentoParcialArt16,
      aplicarCarga12Art16SN,
    };

    const diagnostico = apurarDifalEntradaPR(inputItem);
    itensDiagnostico[String(nItem)] = diagnostico;
    itensDiagnostico[chaveItem] = diagnostico;

    itensParaConsolidar.push({
      nItem,
      xProd: item.xProd || `Item ${nItem}`,
      ncm: item.ncm || '',
      diagnostico,
    });
  }

  const resumoDifalNota = consolidarDifalNfeEntrada(itensParaConsolidar);

  return {
    itensDiagnostico,
    resumoDifalNota,
  };
}

