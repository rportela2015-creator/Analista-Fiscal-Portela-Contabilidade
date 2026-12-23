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
import arrecadacaoPrData from '../../rules/arrecadacao-pr.json';
import type {
  DiagnosticoDifalEntrada,
  FormaRecolhimentoPr,
  OrigemDataPrazoPr,
  RegimeGrupoArrecadacaoPr,
  ResumoDifalNfeEntrada,
  StatusRetencaoStOrigem,
  StatusStBinomioPr,
  TributoArrecadacaoPr,
} from '../types/motor-tributario';

export type DiagnosticoDifalEntradaPR = DiagnosticoDifalEntrada & {
  parcelaMensalCiap?: number;
};

const r2 = (v: number): number => arredondarMoedaRfbNum(v);

function decSafe(v: number | string | undefined | null): InstanceType<typeof DecimalHalfEven> {
  const n = Number(v ?? 0);
  return new DecimalHalfEven(Number.isFinite(n) ? n : 0);
}

function decSafe2(v: number | string | undefined | null): InstanceType<typeof DecimalHalfEven> {
  return decSafe(v).toDecimalPlaces(2);
}

const REGRAS_ARRECADACAO_PR = ((arrecadacaoPrData as unknown as { regras?: FormaRecolhimentoPr[] }).regras || []) as FormaRecolhimentoPr[];

/**
 * Consulta a forma oficial de recolhimento estadual no Paraná a partir de `rules/arrecadacao-pr.json`.
 * Nunca devolve código de receita chumbado — todos permanecem `null` / `CONFERIR_PORTAL_SEFA_PR`.
 */
export function consultarFormaRecolhimentoPr(
  tributo: TributoArrecadacaoPr,
  crtDestinatario: '1' | '2' | '3' | '4' | number
): FormaRecolhimentoPr {
  const crtNum = Number(crtDestinatario);
  const regimeGrupo: RegimeGrupoArrecadacaoPr =
    crtNum === 1 || crtNum === 4 ? 'CRT_1_SIMPLES' : 'CRT_2_3_NORMAL_ESTADUAL';
  const regra = REGRAS_ARRECADACAO_PR.find(
    (r) => r.tributo === tributo && r.regimeGrupo === regimeGrupo
  );
  if (!regra) {
    throw new Error(`Regra de arrecadação PR não encontrada para ${tributo} / ${regimeGrupo}.`);
  }
  return { ...regra };
}

export function normalizarDataIsoEstrita(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const s = String(raw).trim();
  if (!s) return undefined;
  const mBr = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (mBr) {
    const iso = `${mBr[3]}-${mBr[2]}-${mBr[1]}`;
    const d = new Date(`${iso}T00:00:00Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) return iso;
    return undefined;
  }
  const mIso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (mIso) {
    const iso = `${mIso[1]}-${mIso[2]}-${mIso[3]}`;
    const d = new Date(`${iso}T00:00:00Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) return iso;
    return undefined;
  }
  return undefined;
}

function adicionarMesesDiaFixoUtc(dataIso: string, meses: number, diaFixo: number): { iso: string; br: string } {
  const [anoStr, mesStr] = dataIso.split('-');
  const anoBase = parseInt(anoStr, 10);
  const mesBaseIdx = parseInt(mesStr, 10) - 1;
  const totalMeses = anoBase * 12 + mesBaseIdx + meses;
  const anoAlvo = Math.floor(totalMeses / 12);
  const mesAlvoIdx = totalMeses % 12;
  const ultimoDia = new Date(Date.UTC(anoAlvo, mesAlvoIdx + 1, 0)).getUTCDate();
  const diaAlvo = Math.min(diaFixo, ultimoDia);
  const mm = String(mesAlvoIdx + 1).padStart(2, '0');
  const dd = String(diaAlvo).padStart(2, '0');
  return { iso: `${anoAlvo}-${mm}-${dd}`, br: `${dd}/${mm}/${anoAlvo}` };
}

/**
 * Prorroga sábado/domingo para a próxima segunda-feira (sem depender de timezone local).
 */
export function prorrogarProximoDiaUtil(dataIso: string): { iso: string; br: string; prorrogado: boolean } {
  const validIso = normalizarDataIsoEstrita(dataIso);
  if (!validIso) {
    return { iso: dataIso, br: dataIso, prorrogado: false };
  }
  const [ano, mes, dia] = validIso.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(ano, mes - 1, dia));
  const dow = dt.getUTCDay(); // 0 = dom, 6 = sáb
  let delta = 0;
  if (dow === 6) delta = 2;
  else if (dow === 0) delta = 1;
  if (delta > 0) dt.setUTCDate(dt.getUTCDate() + delta);
  const iso = dt.toISOString().slice(0, 10);
  const [y, m, d] = iso.split('-');
  return { iso, br: `${d}/${m}/${y}`, prorrogado: delta > 0 };
}

function resolverMetadadosPrazoItem(params: {
  dhEmiIso: string;
  dataEntradaFisicaPR?: string | null;
  crtDestinatario: number;
}): {
  origemDataPrazo: OrigemDataPrazoPr;
  dataBasePrazo: string;
  competenciaApuracao: string;
  vencimentoDestda?: string;
  alertaFimDeMes?: string;
} {
  const entradaNorm = normalizarDataIsoEstrita(params.dataEntradaFisicaPR);
  const origemDataPrazo: OrigemDataPrazoPr = entradaNorm
    ? 'DATA_ENTRADA_FISICA_INFORMADA'
    : 'ESTIMADA_POR_DHEMI_CONFIRMAR_ENTRADA';
  const dataBasePrazo = entradaNorm ?? params.dhEmiIso;
  const [ano, mes, diaStr] = dataBasePrazo.split('-');
  const dia = parseInt(diaStr, 10);
  const competenciaApuracao = `${mes}/${ano}`;
  const isSn = params.crtDestinatario === 1 || params.crtDestinatario === 4;
  const vencDestdaRaw = isSn ? adicionarMesesDiaFixoUtc(dataBasePrazo, 1, 28) : undefined;
  const vencDestda = vencDestdaRaw ? prorrogarProximoDiaUtil(vencDestdaRaw.iso).br : undefined;

  let alertaFimDeMes: string | undefined;
  if (!entradaNorm && dia >= 25) {
    alertaFimDeMes = `[DATA_ENTRADA_NAO_INFORMADA_VIRADA_MES] Data de entrada física no PR não informada; prazo estimado pela emissão (${diaStr}/${mes}/${ano}). Em notas emitidas a partir do dia 25, o recebimento físico pode ocorrer no mês seguinte, alterando competência, DeSTDA e vencimento (Art. 74, § 16, II RICMS/PR).`;
  }

  return {
    origemDataPrazo,
    dataBasePrazo,
    competenciaApuracao,
    ...(vencDestda ? { vencimentoDestda: vencDestda } : {}),
    ...(alertaFimDeMes ? { alertaFimDeMes } : {}),
  };
}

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
  dataEntradaFisicaPR?: string; // YYYY-MM-DD (fato gerador real para competência/prazos PR)
  vProd: number;
  vFrete?: number;
  vSeg?: number;
  vDesc?: number;
  vOutro?: number;
  vIpi?: number;
  pIcmsOrigemPct?: number;
  vIcmsOrigem?: number;
  vIcmsStDestacado?: number;
  vFcpStDestacado?: number;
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
  nFci?: string;
  infAdFisco?: string;
  mvaOriginalOverridePct?: number;
  mvaEstimadaPendenteConfirmacaoOverride?: boolean;
  dataReferenciaPrazo?: string;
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

  // 1b. Normalização imediata da data do fato gerador (suporta ISO YYYY-MM-DD e BR DD/MM/YYYY)
  const dataStr = String(input.dataFatoGerador || '').trim();
  const matchAnoBr = dataStr.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  const dataFatoNormalizada = matchAnoBr
    ? `${matchAnoBr[3]}-${matchAnoBr[2]}-${matchAnoBr[1]}`
    : /^\d{4}-\d{2}-\d{2}/.test(dataStr)
    ? dataStr.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const metaPrazo = resolverMetadadosPrazoItem({
    dhEmiIso: dataFatoNormalizada,
    dataEntradaFisicaPR: input.dataEntradaFisicaPR,
    crtDestinatario: crtD,
  });
  const camposPrazoItem = {
    origemDataPrazo: metaPrazo.origemDataPrazo,
    dataBasePrazo: metaPrazo.dataBasePrazo,
    competenciaApuracao: metaPrazo.competenciaApuracao,
    ...(metaPrazo.vencimentoDestda ? { vencimentoDestda: metaPrazo.vencimentoDestda } : {}),
  };

  // 2. Resolução da alíquota interna do PR e FECOP bitemporal
  const dadosPr = resolverAliquotaPrBitemporal(input.ncm, dataFatoNormalizada);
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

  // 3. Resolução da alíquota interestadual de origem e auditoria (RSF 13/2012, RSF 22/1989 e Conv. ICMS 38/2013)
  const ncmLimpoDifal = String(input.ncm || '').replace(/\D/g, '');
  const ehGasNatural2711 = ncmLimpoDifal.startsWith('2711');
  const origNum = Number(input.origemMercadoria ?? 0);
  const aliqInterTeorica = [1, 2, 3, 8].includes(origNum) && !ehGasNatural2711 ? 4.0 : 12.0;

  const ehBonificacao = ['6910', '5910', '2910', '1910'].includes(cfopLimpo);
  const ehRetornoOuDevolucao = [
    '6201', '6202', '6411', '6902', '6903', '6913', '6916', '6920', '6921', '5201', '5202', '5411',
  ].includes(cfopLimpo);
  const ehCstSemDestaque = ['40', '41', '50', '51'].includes(cstLimpo);
  const semDestaqueIcms =
    ehCstSemDestaque &&
    (input.vIcmsOrigem === undefined || Number(input.vIcmsOrigem) === 0) &&
    (input.pIcmsOrigemPct === undefined || Number(input.pIcmsOrigemPct) === 0);

  // `pIcmsOrigemPct` exibe 0% para operações não tributadas/bonificação CST 40/41/50/51 fora da ST;
  // `aliqInterMva` mantém a alíquota interestadual aplicável para cálculo de MVA Ajustada (Conv. 35/2011).
  const pIcmsOrigemPct =
    input.pIcmsOrigemPct !== undefined
      ? input.pIcmsOrigemPct
      : semDestaqueIcms
      ? 0
      : aliqInterTeorica;
  const aliqInterMva =
    input.pIcmsOrigemPct !== undefined && input.pIcmsOrigemPct > 0
      ? input.pIcmsOrigemPct
      : aliqInterTeorica;

  const crtE = Number(input.crtEmitente);
  // CAMADA 5 — Auditoria Cruzada orig (Tabela A) × pICMS × nFCI
  if (crtE !== 1 && crtE !== 4 && input.pIcmsOrigemPct !== undefined && !semDestaqueIcms && !ehCstSemDestaque) {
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
  const nFciLimpo = String(input.nFci ?? '').trim();
  if ([3, 5, 8].includes(origNum) && !nFciLimpo && !ehCstSemDestaque && !ehBonificacao) {
    alertasAuditoria.push(
      `[AUSENCIA_NFCI_CONV_38_2013] Mercadoria com Origem ${origNum} (Tabela A) sem número de FCI (<nFCI>) declarado na NF-e — obrigatório conforme Convênio ICMS nº 38/2013.`
    );
  }

  // 4. Resolução Trivalente Kleene (NCM × segmentoXml) no Anexo IX do RICMS/PR
  const cestXmlLimpo = String(input.cest ?? '').replace(/\D/g, '');
  const mvaPrResolvida: ReturnType<typeof resolverCestMvaSeguro> | null =
    ncmLimpoDifal.length >= 4
      ? resolverCestMvaSeguro({
          ncm: ncmLimpoDifal,
          cest: input.cest,
          descricao: input.xProd,
          uf: 'PR',
          ufOrigem: ufE,
          ufDestino: ufD,
          dataFatoGerador: dataFatoNormalizada,
          modoEstritoBinomio: true,
        })
      : null;

  const statusStBinomio: StatusStBinomioPr =
    mvaPrResolvida?.statusSt ??
    (dadosPr.ehCombustivelMonofasico
      ? 'MONOFASICO_AD_REM'
      : mvaPrResolvida?.excluidoDaSt
      ? 'EXCLUIDO_ST_PR'
      : mvaPrResolvida?.sujeitoSt
      ? 'SUJEITO_ST'
      : 'FORA_ANEXO_IX_PR');

  const excluidoPorBinomio = statusStBinomio === 'EXCLUIDO_ST_PR';
  const exclusaoStLegada =
    mvaPrResolvida === null ? verificarExclusaoStPr(input.ncm, input.cest, dataFatoNormalizada) : null;
  const exclusaoEfetiva = excluidoPorBinomio
    ? {
        excluidoDaSt: true,
        decreto: mvaPrResolvida?.normaExclusao || mvaPrResolvida?.decretoExclusao,
        dataExclusao: mvaPrResolvida?.vigenciaExclusao,
        orientacao: mvaPrResolvida?.motivo,
      }
    : exclusaoStLegada?.excluidoDaSt
    ? exclusaoStLegada
    : { excluidoDaSt: false as const };

  const possuiStRetida =
    ['10', '30', '60', '70'].includes(cstLimpo) ||
    ['201', '202', '203', '500'].includes(csosnLimpo) ||
    ['6401', '6403', '6404', '2401', '2403', '2404', '5401', '5403', '5405', '1401', '1403'].includes(cfopLimpo) ||
    (input.vIcmsStDestacado ?? 0) > 0 ||
    Boolean(input.temStAnterior);

  const stRetidaIndevidamente = Boolean(exclusaoEfetiva.excluidoDaSt && possuiStRetida);
  if (stRetidaIndevidamente) {
    const detalheRet =
      (input.vIcmsStDestacado ?? 0) > 0
        ? `destacou R$ ${input.vIcmsStDestacado?.toFixed(2)} de ICMS-ST indevidamente`
        : `indicou ST anterior indevidamente (CST=${cstLimpo || '-'}, CSOSN=${csosnLimpo || '-'}, CFOP=${cfopLimpo || '-'})`;
    alertasAuditoria.push(
      `[ST_RETIDA_INDEVIDAMENTE_ITEM_EXCLUIDO_PR] [ALERTA CRÍTICO ST INDEVIDA] A mercadoria NCM ${input.ncm}${cestXmlLimpo ? ` (CEST ${formatarCestCodigo(cestXmlLimpo) || cestXmlLimpo})` : ''} foi expressamente excluída do regime de Substituição Tributária no Paraná a partir de ${exclusaoEfetiva.dataExclusao} pelo ${exclusaoEfetiva.decreto}. O remetente ${detalheRet} (risco de bitributação). O destinatário paranaense NÃO deve creditar este valor nem emitir saídas com CST 60/CSOSN 500. Orientar recusa/devolução ou pedido de restituição perante a UF de origem.`
    );
  }

  // CAMADA 1 — Combustíveis Monofásicos (CST 61, ad rem, LC nº 192/2022)
  if (cstLimpo === '61' || dadosPr.ehCombustivelMonofasico || mvaPrResolvida?.ehMonofasico) {
    const motivoMono = `Combustível sujeito à tributação monofásica ad rem (${dadosPr.dispositivoLegal || 'LC nº 192/2022'}) — isolado fora do fluxo ad valorem de MVA/Antecipação Art. 16.`;
    return {
      sujeitoDifal: false,
      tipoDifal: 'nao_aplicavel',
      modalidadeBase: 'isento',
      exigeRecolhimento: false,
      modalidade: 'DISPENSADO',
      statusSt: 'MONOFASICO_AD_REM',
      statusRotulo: 'Dispensado (Monofásico Ad Rem — CST 61 / LC 192/2022)',
      motivoDispensa: motivoMono,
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
      alertasAuditoria,
      memoriaCalculo: [motivoMono],
      fundamentacaoLegal: 'LC nº 192/2022 — Tributação monofásica ad rem de combustíveis (CST 61); inaplicável MVA/ST ad valorem e Antecipação Art. 16.',
    };
  }

  // 5. Parcela RTC (IBS/CBS/IS) na Transição 2026/2027+ (Consulta SEFA/PR nº 48/2026)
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

    if (possuiStRetida && !exclusaoEfetiva.excluidoDaSt) {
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
    const somaAliqDestinoDec = new DecimalHalfEven(aliqInternaEfetiva).plus(aliqFecopPrPct);
    const somaAliqDestino = somaAliqDestinoDec.toNumber();
    const divisorDec = new DecimalHalfEven(1).minus(somaAliqDestinoDec.div(100));
    const divisor = divisorDec.toNumber();

    if (divisorDec.lte(0) || somaAliqDestino <= pIcmsOrigemPct) {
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
      .div(divisorDec)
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

    if (metaPrazo.alertaFimDeMes) {
      alertasAuditoria.push(metaPrazo.alertaFimDeMes);
    }
    const formaDifal = naoInscritoPr ? undefined : consultarFormaRecolhimentoPr('DIFAL_BASE_DUPLA_USO_ATIVO', crtD);

    return {
      sujeitoDifal: true,
      tipoDifal,
      modalidadeBase: 'base_dupla',
      exigeRecolhimento: valorTotalDebito > 0,
      modalidade,
      statusSt: statusStBinomio,
      ...(formaDifal ? { formaRecolhimento: formaDifal } : {}),
      ...camposPrazoItem,
      ...(exclusaoEfetiva.excluidoDaSt && exclusaoEfetiva.decreto ? { decretoExclusaoSt: exclusaoEfetiva.decreto } : {}),
      ...(stRetidaIndevidamente ? { stRetidaIndevidamente: true } : {}),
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
  // CAMADA 2 (COMERCIALIZAÇÃO/INDÚSTRIA): ICMS-ST JÁ RETIDO NA NF-E (Art. 16, § 1º, II)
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
    const vIcmsStXmlDec = DecimalHalfEven.max(0, decSafe2(input.vIcmsStDestacado));
    const vFcpStXmlDec = DecimalHalfEven.max(0, decSafe2(input.vFcpStDestacado));
    const valorStRetidoXml = vIcmsStXmlDec.plus(vFcpStXmlDec).toDecimalPlaces(2).toNumber();
    const mvaOrigAudPct = DecimalHalfEven.max(
      0,
      decSafe(input.mvaOriginalOverridePct ?? mvaPrResolvida?.mvaOriginalPct ?? 0)
    ).toNumber();
    const podeAuditarStQuantitativa =
      !exclusaoEfetiva.excluidoDaSt &&
      valorStRetidoXml > 0 &&
      (mvaPrResolvida?.statusSt === 'SUJEITO_ST' || input.sujeitoStInternaPr === true) &&
      mvaOrigAudPct > 0;

    // Ramo 1: item excluído da ST no PR com ST retida indevidamente
    if (exclusaoEfetiva.excluidoDaSt) {
      const motivoStIndevida = `ICMS-ST já retido na NF-e sobre NCM excluído da ST no PR (${exclusaoEfetiva.decreto}) — alerta de bitributação [ST_RETIDA_INDEVIDAMENTE_ITEM_EXCLUIDO_PR]: vedado CSOSN 500/CST 60; orientar recusa/devolução ou restituição. Após regularização/recusa da ST indevida, aplicam-se as regras gerais NÃO-ST (incluindo Antecipação Art. 16 se alíquota 4%).`;
      memoriaCalculo.push(
        `${motivoStIndevida} (CST=${cstLimpo || '-'}, CSOSN=${csosnLimpo || '-'}, CFOP=${cfopLimpo || '-'}, vICMSST=R$ ${valorStRetidoXml.toFixed(2)}).`
      );
      return {
        sujeitoDifal: false,
        tipoDifal: 'nao_aplicavel',
        modalidadeBase: 'isento',
        exigeRecolhimento: false,
        modalidade: 'DISPENSADO',
        statusSt: statusStBinomio,
        statusRetencaoOrigem: 'RETENCAO_INDEVIDA_ITEM_EXCLUIDO' as StatusRetencaoStOrigem,
        valorStRetidoXml,
        valorComplementoStEntrada: 0,
        ...(exclusaoEfetiva.decreto ? { decretoExclusaoSt: exclusaoEfetiva.decreto } : {}),
        ...(stRetidaIndevidamente ? { stRetidaIndevidamente: true } : {}),
        ...(mvaPrResolvida?.mvaOriginalPct ? { mvaOriginalPct: mvaPrResolvida.mvaOriginalPct } : {}),
        ...(mvaPrResolvida?.cestOficial ? { cestAplicadoAnexoIX: mvaPrResolvida.cestOficial } : {}),
        statusRotulo: 'Alerta: ST Retida Indevidamente (Excluído PR)',
        motivoDispensa: motivoStIndevida,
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
        fundamentacaoLegal: 'RICMS/PR (Decreto nº 7.871/2017) Art. 16, § 1º, II e Anexo IX — retenção de ST em mercadoria excluída da ST no PR.',
      };
    }

    // Ramo 2: ST retida anteriormente (CST 60 / CSOSN 500 sem vICMSST > 0)
    if ((cstLimpo === '60' || csosnLimpo === '500') && valorStRetidoXml <= 0) {
      const motivoCst60 = 'Operação com ICMS-ST retido em etapa anterior (CST 60 / CSOSN 500) — sem base/MVA destacada nesta etapa (Art. 16, § 1º, II do RICMS/PR).';
      memoriaCalculo.push(
        `${motivoCst60} (CST=${cstLimpo || '-'}, CSOSN=${csosnLimpo || '-'}, CFOP=${cfopLimpo || '-'}, vICMSST=R$ 0,00).`
      );
      return {
        sujeitoDifal: false,
        tipoDifal: 'nao_aplicavel',
        modalidadeBase: 'isento',
        exigeRecolhimento: false,
        modalidade: 'DISPENSADO',
        statusSt: statusStBinomio,
        statusRetencaoOrigem: 'ST_ANTERIOR_CST60' as StatusRetencaoStOrigem,
        valorStRetidoXml: 0,
        valorComplementoStEntrada: 0,
        ...(mvaPrResolvida?.mvaOriginalPct ? { mvaOriginalPct: mvaPrResolvida.mvaOriginalPct } : {}),
        ...(mvaPrResolvida?.cestOficial ? { cestAplicadoAnexoIX: mvaPrResolvida.cestOficial } : {}),
        statusRotulo: 'Dispensado (ST Anterior — CST 60/CSOSN 500)',
        motivoDispensa: motivoCst60,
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
        fundamentacaoLegal: 'RICMS/PR (Decreto nº 7.871/2017) Art. 16, § 1º, II e Anexo IX — substituição tributária anterior (CST 60/CSOSN 500).',
      };
    }

    // Ramo 4: Auditoria quantitativa da retenção na origem (SUJEITO_ST + MVA > 0 + vICMSST > 0)
    if (podeAuditarStQuantitativa) {
      const baseOpAudDec = DecimalHalfEven.max(
        0,
        new DecimalHalfEven(vProd)
          .minus(vDesc)
          .plus(vFrete)
          .plus(vSeg)
          .plus(vOutro)
          .plus(vIpi)
          .plus(parcelaIva2027)
      ).toDecimalPlaces(2);
      const baseOperacaoSt = baseOpAudDec.toNumber();
      const aliqIntraTotalAud = new DecimalHalfEven(aliqInternaEfetiva).plus(aliqFecopPrPct).toNumber();
      const remetenteSnAud = crtE === 1 || crtE === 4;
      const calcMvaAud = calcularMvaAjustadaInterestadual({
        mvaOriginalPct: mvaOrigAudPct,
        aliqInterPct: aliqInterMva,
        aliqIntraDestinoPct: aliqIntraTotalAud,
        remetenteSimplesNacional: remetenteSnAud,
      });
      const mvaAplicadaTipo: 'ORIGINAL' | 'AJUSTADA' =
        remetenteSnAud || calcMvaAud.tipoMva !== 'AJUSTADA' ? 'ORIGINAL' : 'AJUSTADA';
      const mvaEfetivaPct = calcMvaAud.mvaAplicadaPct;
      const bcStExataAudDec = baseOpAudDec.mul(
        new DecimalHalfEven(1).plus(new DecimalHalfEven(mvaEfetivaPct).div(100))
      );
      const baseCalculoSt = bcStExataAudDec.toDecimalPlaces(2).toNumber();
      const vIcmsOrigemAudDec =
        input.vIcmsOrigem !== undefined
          ? new DecimalHalfEven(r2(input.vIcmsOrigem))
          : remetenteSnAud || semDestaqueIcms
          ? new DecimalHalfEven(0)
          : DecimalHalfEven.max(
              0,
              new DecimalHalfEven(vProd).minus(vDesc).plus(vFrete).plus(vSeg).plus(vOutro)
            )
              .mul(aliqInterMva)
              .div(100)
              .toDecimalPlaces(2);
      const valorStEsperadoOrigem = DecimalHalfEven.max(
        0,
        bcStExataAudDec.mul(aliqIntraTotalAud).div(100).minus(vIcmsOrigemAudDec)
      )
        .toDecimalPlaces(2)
        .toNumber();
      const diferencaStOrigem = new DecimalHalfEven(valorStEsperadoOrigem)
        .minus(valorStRetidoXml)
        .toDecimalPlaces(2)
        .toNumber();
      const cestAplicadoAnexoIX =
        mvaPrResolvida?.cestOficial ||
        mvaPrResolvida?.cestFormatado ||
        formatarCestCodigo(mvaPrResolvida?.cestTabela) ||
        (cestXmlLimpo.length === 7 ? formatarCestCodigo(cestXmlLimpo) : undefined);

      memoriaCalculo.push(
        `Auditoria quantitativa ICMS-ST na origem: Base Op. (com IPI R$ ${vIpi.toFixed(2)}${parcelaIva2027 > 0 ? ` + Consulta 48/2026 R$ ${parcelaIva2027.toFixed(2)}` : ''}) = R$ ${baseOperacaoSt.toFixed(2)}; MVA ${mvaAplicadaTipo === 'AJUSTADA' ? `Ajustada ${mvaEfetivaPct.toFixed(2)}% (Orig. ${mvaOrigAudPct.toFixed(2)}%)` : `Original ${mvaEfetivaPct.toFixed(2)}%`} (Conv. 35/2011); BC-ST = R$ ${baseCalculoSt.toFixed(2)}; Alíq. intra+FECOP = ${aliqIntraTotalAud.toFixed(2)}%; ICMS próprio = R$ ${vIcmsOrigemAudDec.toFixed(2)}; ST esperada = R$ ${valorStEsperadoOrigem.toFixed(2)}; ST retida XML = R$ ${valorStRetidoXml.toFixed(2)}; diferença = R$ ${diferencaStOrigem.toFixed(2)}.`
      );

      if (Math.abs(diferencaStOrigem) <= 0.02) {
        const motivoConforme = `ICMS-ST retida na origem CONFORME (esperado R$ ${valorStEsperadoOrigem.toFixed(2)} × retido XML R$ ${valorStRetidoXml.toFixed(2)}, dif. R$ ${diferencaStOrigem.toFixed(2)} dentro da tolerância de R$ 0,02) — Art. 16, § 1º, II do RICMS/PR.`;
        memoriaCalculo.push(motivoConforme);
        return {
          sujeitoDifal: false,
          tipoDifal: 'nao_aplicavel',
          modalidadeBase: 'isento',
          exigeRecolhimento: false,
          modalidade: 'DISPENSADO',
          statusSt: statusStBinomio,
          statusRetencaoOrigem: 'RETENCAO_ORIGEM_CONFORME' as StatusRetencaoStOrigem,
          valorStEsperadoOrigem,
          valorStRetidoXml,
          diferencaStOrigem,
          valorComplementoStEntrada: 0,
          mvaOriginalPct: mvaOrigAudPct,
          mvaAjustadaPct: mvaEfetivaPct,
          mvaAplicadaTipo,
          baseOperacaoSt,
          baseCalculoSt,
          ...(cestAplicadoAnexoIX ? { cestAplicadoAnexoIX } : {}),
          statusRotulo: 'Dispensado (ST Retida Conforme — Origem)',
          motivoDispensa: motivoConforme,
          cstIcms: cstLimpo || undefined,
          csosn: csosnLimpo || undefined,
          cfop: cfopLimpo || undefined,
          parcelaIbsCbsBcIcms: parcelaIva2027,
          aliquotaOrigem: pIcmsOrigemPct,
          valorIcmsOrigem: vIcmsOrigemAudDec.toNumber(),
          aliquotaDestino: aliqInternaBase,
          aliquotaFecop: aliqFecopPrPct,
          aliquotaInternaEfetiva: aliqInternaEfetiva,
          baseCalculoOrigem: baseOperacaoSt,
          baseCalculoDestino: baseCalculoSt,
          baseCalculoOperacao: baseOperacaoSt,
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
          fundamentacaoLegal: 'RICMS/PR (Decreto nº 7.871/2017) Art. 16, § 1º, II e Anexo IX c/c Convênio ICMS nº 35/2011 — ST retida corretamente pelo remetente.',
        };
      }

      if (diferencaStOrigem > 0.02) {
        const valorComplementoStEntrada = diferencaStOrigem;
        const formaComp = naoInscritoPr ? undefined : consultarFormaRecolhimentoPr('ICMS_ST_COMPLEMENTO_ORIGEM', crtD);
        if (metaPrazo.alertaFimDeMes) {
          alertasAuditoria.push(metaPrazo.alertaFimDeMes);
        }
        const alertaMenor = `[ICMS_ST_RETIDA_A_MENOR_COMPLEMENTO] Retenção na origem inferior à devida ao PR: esperado R$ ${valorStEsperadoOrigem.toFixed(2)} vs. retido XML R$ ${valorStRetidoXml.toFixed(2)}. Complemento devido pelo adquirente paranaense: R$ ${valorComplementoStEntrada.toFixed(2)} (Art. 11 do Anexo IX RICMS/PR c/c Art. 21 da Lei PR nº 11.580/1996 e Convênio ICMS nº 35/2011).`;
        alertasAuditoria.push(alertaMenor);
        memoriaCalculo.push(alertaMenor);
        const guiaComp = naoInscritoPr ? 'GNRE' : crtD === 1 || crtD === 4 ? 'DeSTDA / GR-PR' : 'GR-PR';
        const vencimentoComp = naoInscritoPr
          ? 'Antes da saída da mercadoria (Art. 542 RICMS/PR)'
          : crtD === 1 || crtD === 4
          ? 'Dia 3 do 2º mês subsequente à entrada (Art. 74, § 16, II RICMS/PR, Dec. PR nº 11.314/2025)'
          : 'Dia 12 do mês subsequente à entrada (Art. 74 RICMS/PR)';
        const obrigacaoComp = naoInscritoPr
          ? 'GNRE antecipada por operação (complemento ST)'
          : crtD === 1 || crtD === 4
          ? 'DeSTDA / GR-PR até o dia 3 do 2º mês subsequente (complemento ST — fora do DAS)'
          : 'EFD-ICMS/IPI (E210/E250) e GR-PR (complemento ST)';

        return {
          sujeitoDifal: false,
          tipoDifal: 'nao_aplicavel',
          modalidadeBase: 'base_simples',
          exigeRecolhimento: true,
          modalidade: 'ICMS_ST_ENTRADA_ART11',
          statusSt: 'SUJEITO_ST',
          statusRetencaoOrigem: 'RETENCAO_ORIGEM_A_MENOR' as StatusRetencaoStOrigem,
          valorStEsperadoOrigem,
          valorStRetidoXml,
          diferencaStOrigem,
          valorComplementoStEntrada,
          ...(formaComp ? { formaRecolhimento: formaComp } : {}),
          ...camposPrazoItem,
          mvaOriginalPct: mvaOrigAudPct,
          mvaAjustadaPct: mvaEfetivaPct,
          mvaAplicadaTipo,
          baseOperacaoSt,
          baseCalculoSt,
          valorIcmsStEntrada: 0, // Evita dupla contagem: complemento apurado em valorComplementoStEntrada
          ...(cestAplicadoAnexoIX ? { cestAplicadoAnexoIX } : {}),
          regraMvaFundamento: `RICMS/PR Anexo IX, Art. 11 c/c Lei PR nº 11.580/1996, Art. 21 e ${calcMvaAud.fundamentoLegal}`,
          statusRotulo: 'Complemento ICMS-ST (Retenção a Menor na Origem)',
          cstIcms: cstLimpo || undefined,
          csosn: csosnLimpo || undefined,
          cfop: cfopLimpo || undefined,
          parcelaIbsCbsBcIcms: parcelaIva2027,
          aliquotaOrigem: pIcmsOrigemPct,
          valorIcmsOrigem: vIcmsOrigemAudDec.toNumber(),
          aliquotaDestino: aliqInternaBase,
          aliquotaFecop: aliqFecopPrPct,
          aliquotaInternaEfetiva: aliqInternaEfetiva,
          baseCalculoOrigem: baseOperacaoSt,
          baseCalculoDestino: baseCalculoSt,
          baseCalculoOperacao: baseOperacaoSt,
          baseCalculoDifal: 0,
          valorDifal: 0,
          valorFecop: 0,
          valorTotalRecolher: valorComplementoStEntrada,
          valorDebitoDifal: 0,
          valorDebitoFecop: 0,
          valorTotalDebito: valorComplementoStEntrada,
          valorDifalConsumoAtivo: 0,
          valorAntecipacaoArt16: 0,
          efeitoCaixaLiquido: valorComplementoStEntrada,
          guiaRecolhimento: guiaComp,
          vencimento: vencimentoComp,
          obrigacaoAcessoria: obrigacaoComp,
          alertasAuditoria,
          memoriaCalculo,
          fundamentacaoLegal: 'RICMS/PR Anexo IX, Art. 11 c/c Lei PR nº 11.580/1996, Art. 21 e Convênio ICMS nº 35/2011 — responsabilidade do adquirente paranaense pelo complemento de ICMS-ST retido a menor na origem.',
        };
      }

      // Retenção a maior (diferencaStOrigem < -0.02)
      const excesso = new DecimalHalfEven(diferencaStOrigem).abs().toDecimalPlaces(2).toNumber();
      const alertaMaior = `[ICMS_ST_RETIDA_A_MAIOR_ORIGEM] Retenção na origem superior à devida ao PR em R$ ${excesso.toFixed(2)} (esperado R$ ${valorStEsperadoOrigem.toFixed(2)} vs. retido XML R$ ${valorStRetidoXml.toFixed(2)}). Nenhum complemento devido; avaliar pedido de restituição/ressarcimento ou conferência junto ao remetente.`;
      alertasAuditoria.push(alertaMaior);
      memoriaCalculo.push(alertaMaior);
      return {
        sujeitoDifal: false,
        tipoDifal: 'nao_aplicavel',
        modalidadeBase: 'isento',
        exigeRecolhimento: false,
        modalidade: 'DISPENSADO',
        statusSt: statusStBinomio,
        statusRetencaoOrigem: 'RETENCAO_ORIGEM_A_MAIOR' as StatusRetencaoStOrigem,
        valorStEsperadoOrigem,
        valorStRetidoXml,
        diferencaStOrigem,
        valorComplementoStEntrada: 0,
        mvaOriginalPct: mvaOrigAudPct,
        mvaAjustadaPct: mvaEfetivaPct,
        mvaAplicadaTipo,
        baseOperacaoSt,
        baseCalculoSt,
        ...(cestAplicadoAnexoIX ? { cestAplicadoAnexoIX } : {}),
        statusRotulo: 'Dispensado (ST Retida a Maior — Conferir Restituição)',
        motivoDispensa: alertaMaior,
        cstIcms: cstLimpo || undefined,
        csosn: csosnLimpo || undefined,
        cfop: cfopLimpo || undefined,
        parcelaIbsCbsBcIcms: parcelaIva2027,
        aliquotaOrigem: pIcmsOrigemPct,
        valorIcmsOrigem: vIcmsOrigemAudDec.toNumber(),
        aliquotaDestino: aliqInternaBase,
        aliquotaFecop: aliqFecopPrPct,
        aliquotaInternaEfetiva: aliqInternaEfetiva,
        baseCalculoOrigem: baseOperacaoSt,
        baseCalculoDestino: baseCalculoSt,
        baseCalculoOperacao: baseOperacaoSt,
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
        fundamentacaoLegal: 'RICMS/PR (Decreto nº 7.871/2017) Art. 16, § 1º, II e Anexo IX c/c Convênio ICMS nº 35/2011 — ST retida a maior na origem; sem complemento a recolher.',
      };
    }

    // Ramo 3: vICMSST > 0 sem MVA/enquadramento auditável no Anexo IX local
    const motivoNaoAuditavel = `Operação com ICMS-ST retido na NF-e (R$ ${valorStRetidoXml.toFixed(2)}), porém sem MVA aplicável localizada na tabela local do Anexo IX PR para conferência quantitativa — Art. 16, § 1º, II do RICMS/PR.`;
    alertasAuditoria.push(`[ICMS_ST_NAO_AUDITAVEL_SEM_MVA] ${motivoNaoAuditavel}`);
    memoriaCalculo.push(
      `${motivoNaoAuditavel} (CST=${cstLimpo || '-'}, CSOSN=${csosnLimpo || '-'}, CFOP=${cfopLimpo || '-'}).`
    );
    return {
      sujeitoDifal: false,
      tipoDifal: 'nao_aplicavel',
      modalidadeBase: 'isento',
      exigeRecolhimento: false,
      modalidade: 'DISPENSADO',
      statusSt: statusStBinomio,
      statusRetencaoOrigem: 'NAO_AUDITAVEL_SEM_MVA' as StatusRetencaoStOrigem,
      valorStRetidoXml,
      valorComplementoStEntrada: 0,
      ...(mvaPrResolvida?.mvaOriginalPct ? { mvaOriginalPct: mvaPrResolvida.mvaOriginalPct } : {}),
      ...(mvaPrResolvida?.cestOficial ? { cestAplicadoAnexoIX: mvaPrResolvida.cestOficial } : {}),
      statusRotulo: 'Dispensado (ST Retida — Não Auditável sem MVA)',
      motivoDispensa: motivoNaoAuditavel,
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
  // CAMADA 3: ST INTERNA VIGENTE SEM RETENÇÃO (ANEXO IX) + RAMO U (PENDENTE CONFERÊNCIA)
  // ---------------------------------------------------------------------------
  let sujeitoStAnexoIxPr = false;
  let detalheStAnexoIx = '';
  let cestDivergenteAnexoIx = false;
  let cestTabelaDivergente = '';
  let segmentoTabelaDivergente = '';

  if (
    input.sujeitoStInternaPr === undefined &&
    finalidade === 'comercializacao' &&
    mvaPrResolvida?.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX'
  ) {
    const baseOpRiscoDec = DecimalHalfEven.max(
      0,
      new DecimalHalfEven(vProd)
        .minus(vDesc)
        .plus(vFrete)
        .plus(vSeg)
        .plus(vOutro)
        .plus(vIpi)
        .plus(parcelaIva2027)
    ).toDecimalPlaces(2);
    const mvaRiscoOrig = Number(input.mvaOriginalOverridePct ?? mvaPrResolvida.mvaRiscoEstimada ?? 0);
    const aliqIntraTotalRisco = new DecimalHalfEven(aliqInternaEfetiva).plus(aliqFecopPrPct).toNumber();
    const remetenteSnRisco = crtE === 1 || crtE === 4;
    const calcMvaRisco = calcularMvaAjustadaInterestadual({
      mvaOriginalPct: mvaRiscoOrig,
      aliqInterPct: aliqInterMva,
      aliqIntraDestinoPct: aliqIntraTotalRisco,
      remetenteSimplesNacional: remetenteSnRisco,
    });
    const bcStRiscoDec = baseOpRiscoDec.mul(
      new DecimalHalfEven(1).plus(new DecimalHalfEven(calcMvaRisco.mvaAplicadaPct).div(100))
    );
    const vIcmsOrigRiscoDec =
      input.vIcmsOrigem !== undefined
        ? new DecimalHalfEven(r2(input.vIcmsOrigem))
        : semDestaqueIcms
        ? new DecimalHalfEven(0)
        : DecimalHalfEven.max(0, new DecimalHalfEven(vProd).minus(vDesc).plus(vFrete).plus(vSeg).plus(vOutro))
            .mul(aliqInterMva)
            .div(100)
            .toDecimalPlaces(2);
    const valorRiscoStEstimado = DecimalHalfEven.max(
      0,
      bcStRiscoDec.mul(aliqIntraTotalRisco).div(100).minus(vIcmsOrigRiscoDec)
    )
      .toDecimalPlaces(2)
      .toNumber();

    const alertaPend = `[PENDENTE_CONFERENCIA_ANEXO_IX] ${mvaPrResolvida.motivo || 'Colisão de segmentos no Anexo IX PR.'} Risco máximo estimado de ICMS-ST Entrada: R$ ${valorRiscoStEstimado.toFixed(2)} (MVA ${mvaRiscoOrig.toFixed(2)}% -> ${calcMvaRisco.mvaAplicadaPct.toFixed(2)}%). Valor NÃO somado automaticamente ao total a recolher até confirmação.`;
    alertasAuditoria.push(alertaPend);
    memoriaCalculo.push(alertaPend);

    return {
      sujeitoDifal: false,
      tipoDifal: 'nao_aplicavel',
      modalidadeBase: 'isento',
      exigeRecolhimento: false,
      modalidade: 'PENDENTE_CONFERENCIA_ANEXO_IX',
      statusSt: 'PENDENTE_CONFERENCIA_ANEXO_IX',
      statusRotulo: 'Pendente Conferência Anexo IX (Risco ST)',
      motivoDispensa: alertaPend,
      segmentosConflitantes: mvaPrResolvida.segmentosConflitantes,
      valorRiscoStEstimado,
      mvaOriginalPct: mvaRiscoOrig,
      mvaAjustadaPct: calcMvaRisco.mvaAplicadaPct,
      cstIcms: cstLimpo || undefined,
      csosn: csosnLimpo || undefined,
      cfop: cfopLimpo || undefined,
      parcelaIbsCbsBcIcms: parcelaIva2027,
      aliquotaOrigem: pIcmsOrigemPct,
      aliquotaDestino: aliqInternaBase,
      aliquotaFecop: aliqFecopPrPct,
      aliquotaInternaEfetiva: aliqInternaEfetiva,
      baseCalculoOrigem: baseOpRiscoDec.toNumber(),
      baseCalculoDestino: bcStRiscoDec.toDecimalPlaces(2).toNumber(),
      baseCalculoOperacao: baseOpRiscoDec.toNumber(),
      baseCalculoDifal: 0,
      valorDifal: 0,
      valorFecop: 0,
      valorTotalRecolher: 0,
      valorDebitoDifal: 0,
      valorDebitoFecop: 0,
      valorTotalDebito: 0,
      valorDifalConsumoAtivo: 0,
      valorAntecipacaoArt16: 0,
      valorIcmsStEntrada: 0,
      efeitoCaixaLiquido: 0,
      guiaRecolhimento: 'DISPENSADO',
      alertasAuditoria,
      memoriaCalculo,
      fundamentacaoLegal: 'RICMS/PR Anexo IX — NCM sem <CEST> colide entre segmento vigente e segmento excluído (Dec. PR nº 12.828/2026); requer confirmação do binômio NCM × Descrição × Segmento.',
    };
  }

  if (input.sujeitoStInternaPr !== undefined) {
    sujeitoStAnexoIxPr = Boolean(input.sujeitoStInternaPr) && !exclusaoEfetiva.excluidoDaSt;
    if (sujeitoStAnexoIxPr) {
      detalheStAnexoIx = 'Mercadoria sujeita ao regime de Substituição Tributária interna no Paraná sem retenção pelo remetente de outra UF.';
    }
  } else if (finalidade === 'comercializacao' && mvaPrResolvida?.cestDivergente) {
    sujeitoStAnexoIxPr = false;
    cestDivergenteAnexoIx = true;
    cestTabelaDivergente = mvaPrResolvida.cestTabelaDivergente || mvaPrResolvida.cestFormatado || '';
    segmentoTabelaDivergente = mvaPrResolvida.segmentoTabelaDivergente || mvaPrResolvida.segmento || 'ST PR';
    const alertaCestDiv = `[CEST_XML_DIVERGENTE_ANEXO_IX_PR] ${mvaPrResolvida.motivo}`;
    alertasAuditoria.push(alertaCestDiv);
    memoriaCalculo.push(alertaCestDiv);
  } else if (
    finalidade === 'comercializacao' &&
    mvaPrResolvida &&
    mvaPrResolvida.sujeitoSt &&
    !mvaPrResolvida.excluidoDaSt &&
    !mvaPrResolvida.ehMonofasico
  ) {
    sujeitoStAnexoIxPr = true;
    detalheStAnexoIx = `Mercadoria constante do Anexo IX do RICMS/PR (${mvaPrResolvida.segmento || 'ST PR'}${mvaPrResolvida.cestFormatado ? `, CEST ${mvaPrResolvida.cestFormatado}` : ''}, MVA original ${input.mvaOriginalOverridePct ?? mvaPrResolvida.mvaOriginalPct}%) sem ICMS-ST retido na NF-e de origem.`;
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

    const mvaOrigPct = Number(input.mvaOriginalOverridePct ?? mvaPrResolvida?.mvaOriginalPct ?? 0);
    const mvaEstimadaPendenteConfirmacao = Boolean(
      input.mvaEstimadaPendenteConfirmacaoOverride ??
        mvaPrResolvida?.mvaEstimadaPendenteConfirmacao ??
        false
    );
    const aliqIntraTotalSt = new DecimalHalfEven(aliqInternaEfetiva).plus(aliqFecopPrPct).toNumber();
    const remetenteSn = crtE === 1 || crtE === 4;
    const calcMva = calcularMvaAjustadaInterestadual({
      mvaOriginalPct: mvaOrigPct,
      aliqInterPct: aliqInterMva,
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

    // Consulta SEFA/PR nº 43/2019: em bonificação / CST 41 sem destaque de ICMS (vICMS === 0)
    // ou remetente SN sem vICMS informado, NÃO se abate crédito presumido de origem.
    const ehBonificacaoSt = ehBonificacao || semDestaqueIcms;
    const vIcmsOrigemStDec =
      input.vIcmsOrigem !== undefined
        ? new DecimalHalfEven(r2(input.vIcmsOrigem))
        : ehBonificacaoSt || remetenteSn
        ? new DecimalHalfEven(0)
        : DecimalHalfEven.max(
            0,
            new DecimalHalfEven(vProd).minus(vDesc).plus(vFrete).plus(vSeg).plus(vOutro)
          )
            .mul(aliqInterMva)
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
      mvaPrResolvida?.cestOficial ||
      mvaPrResolvida?.cestFormatado ||
      formatarCestCodigo(mvaPrResolvida?.cestTabela) ||
      (cestXmlLimpo.length === 7 ? formatarCestCodigo(cestXmlLimpo) : undefined);

    const protocoloRevogadoItem = mvaPrResolvida?.protocoloRevogado;
    const ehProtocolo111FerramentasSp =
      ufE === 'SP' &&
      dataFatoNormalizada >= '2026-10-01' &&
      (/ferramentas/i.test(segmentoSt) || String(mvaPrResolvida?.cestTabela || '').startsWith('08'));
    const ehProtocolo95EletricosSp =
      ufE === 'SP' &&
      dataFatoNormalizada >= '2026-10-01' &&
      (String(mvaPrResolvida?.cestTabela || '').startsWith('12') || Boolean(protocoloRevogadoItem?.includes('95/2026')));

    const regraMvaFundamento = ehProtocolo95EletricosSp
      ? `Protocolo ICMS nº 95/2026 (Despacho CONFAZ nº 43/2026 — revogou Protocolo 26/2013 a partir de 01/10/2026) c/c Art. 11 e Art. 1º, § 7º do Anexo IX RICMS/PR e ${calcMva.fundamentoLegal}`
      : ehProtocolo111FerramentasSp
      ? `Protocolo ICMS nº 111/2026 (revogou Protocolo 29/2013 a partir de 01/10/2026) c/c Art. 11 e Art. 1º, § 7º do Anexo IX RICMS/PR e ${calcMva.fundamentoLegal}`
      : `Art. 11 e Art. 1º, § 7º do Anexo IX do RICMS/PR c/c ${calcMva.fundamentoLegal}`;

    memoriaCalculo.push(detalheStAnexoIx);
    if (ehProtocolo95EletricosSp) {
      memoriaCalculo.push(
        'Protocolo ICMS nº 95/2026 (Despacho CONFAZ nº 43/2026, DOU 15/09/2026 — revogou Protocolo ICMS nº 26/2013 em 01/10/2026): operação SP → PR sem retenção na origem transfere ao adquirente paranaense a responsabilidade pelo ICMS-ST na entrada (Art. 11 do Anexo IX, Seção XVII).'
      );
    } else if (ehProtocolo111FerramentasSp) {
      memoriaCalculo.push(
        'Protocolo ICMS nº 111/2026 (revogou o Protocolo ICMS nº 29/2013 em 01/10/2026): operação SP → PR sem retenção na origem transfere ao adquirente paranaense a responsabilidade pelo ICMS-ST na entrada (Art. 11 do Anexo IX do RICMS/PR).'
      );
    }
    if (mvaEstimadaPendenteConfirmacao) {
      const alertaMvaEst =
        `[MVA_ESTIMADA_PENDENTE_CONFIRMACAO] MVA original de ${mvaOrigPct.toFixed(2)}% parametrizada como estimativa — confirmar o percentual oficial vigente no Art. 17 da Resolução SEFA nº 571/2019 antes da emissão da GR-PR.`;
      alertasAuditoria.push(alertaMvaEst);
      memoriaCalculo.push(alertaMvaEst);
    }
    memoriaCalculo.push(
      `Base da Operação ST (com IPI R$ ${vIpi.toFixed(2)}${parcelaIva2027 > 0 ? ` + Consulta 48/2026 R$ ${parcelaIva2027.toFixed(2)}` : ''}): ${vProd.toFixed(2)} - ${vDesc.toFixed(2)} + ${vFrete.toFixed(2)} + ${vSeg.toFixed(2)} + ${vOutro.toFixed(2)} + ${vIpi.toFixed(2)}${parcelaIva2027 > 0 ? ` + ${parcelaIva2027.toFixed(2)}` : ''} = R$ ${baseOperacaoSt.toFixed(2)}`
    );
    if (mvaAplicadaTipo === 'AJUSTADA') {
      memoriaCalculo.push(
        `MVA Ajustada (Conv. ICMS 35/2011 · remetente CRT ${crtE}): (((1 + ${(mvaOrigPct / 100).toFixed(4)}) × (1 - ${(aliqInterMva / 100).toFixed(2)})) / (1 - ${(aliqIntraTotalSt / 100).toFixed(4)})) - 1 = ${mvaEfetivaPct.toFixed(2)}% (MVA Original ${mvaOrigPct.toFixed(2)}%).`
      );
    } else {
      memoriaCalculo.push(
        `MVA Original aplicada (Conv. ICMS 35/2011 · remetente CRT ${crtE}): ${mvaEfetivaPct.toFixed(2)}%.`
      );
    }
    memoriaCalculo.push(
      `Base de Cálculo ST (BC-ST): R$ ${baseOperacaoSt.toFixed(2)} × (1 + ${mvaEfetivaPct.toFixed(2)}%) = R$ ${baseCalculoSt.toFixed(2)}`
    );
    if (ehBonificacaoSt) {
      memoriaCalculo.push(
        vIcmsOrigemSt > 0
          ? `Bonificação em NF-e separada (CFOP ${cfopLimpo || '-'} / CST ${cstLimpo || '-'}): incide ICMS-ST Entrada conforme Consulta SEFA/PR nº 43/2019 c/c Art. 21, IV, "a" da Lei PR nº 11.580/1996, abatido o ICMS próprio destacado na origem (R$ ${vIcmsOrigemSt.toFixed(2)}).`
          : `Bonificação em NF-e separada / operação sem destaque de ICMS (CFOP ${cfopLimpo || '-'} / CST ${cstLimpo || '-'}): incide ICMS-ST Entrada integralmente conforme Consulta SEFA/PR nº 43/2019 c/c Art. 21, IV, "a" da Lei PR nº 11.580/1996. Sem dedução de crédito presumido de origem (vICMS Origem = R$ ${vIcmsOrigemSt.toFixed(2)}). Eventual decisão judicial do fornecedor em outra UF${input.infAdFisco ? ` (infAdFisco: "${input.infAdFisco.slice(0, 120)}")` : ''} não vincula a SEFA/PR.`
      );
    } else if (remetenteSn && input.vIcmsOrigem === undefined) {
      memoriaCalculo.push(
        'Remetente Simples Nacional (CRT 1/4) sem destaque de ICMS próprio informado: sem dedução presumida de crédito de origem (vICMS Origem = R$ 0,00).'
      );
    }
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
      ? 'Dia 3 do 2º mês subsequente à entrada (Art. 74, § 16, II c/c Art. 16, §§ 4º e 5º e Art. 13 do Anexo XI RICMS/PR, Dec. PR nº 11.314/2025; LC nº 123/2006 Art. 13, § 1º, XIII, "a", "g" e "h" e Art. 18, § 4º-A, I)'
      : 'Conforme calendário do Art. 74 do RICMS/PR (ICMS-ST Entrada Art. 11 Anexo IX)';
    const codigoAjusteEfdSt =
      naoInscritoPr || crtD === 1 || crtD === 4
        ? undefined
        : 'EFD Reg. E210 / E250 (ICMS-ST)';
    const obrigacaoSt = naoInscritoPr
      ? 'Recolhimento antecipado por operação via GNRE (destinatário sem IE ativa no CAD/ICMS-PR)'
      : crtD === 1 || crtD === 4
      ? 'DeSTDA / GR-PR até o dia 3 do 2º mês subsequente à entrada (Art. 74, § 16, II c/c Art. 16, §§ 4º e 5º e Art. 13 do Anexo XI RICMS/PR, Dec. PR nº 11.314/2025)'
      : 'Escrituração EFD-ICMS/IPI (Reg. E210/E250 — ICMS-ST) e recolhimento em GR-PR';

    const fundamentoSt = ehBonificacaoSt
      ? `Consulta SEFA/PR nº 43/2019 c/c Art. 21, IV, "a" da Lei PR nº 11.580/1996, ${ehProtocolo95EletricosSp ? 'Protocolo ICMS nº 95/2026, ' : ehProtocolo111FerramentasSp ? 'Protocolo ICMS nº 111/2026, ' : ''}Art. 11 e Art. 1º, § 7º do Anexo IX c/c Art. 16, § 1º, II do RICMS/PR.`
      : ehProtocolo95EletricosSp
      ? 'Art. 11 e Art. 1º, § 7º do Anexo IX c/c Art. 16, § 1º, II do RICMS/PR e Protocolo ICMS nº 95/2026 (Substituição Tributária na Entrada — Seção XVII).'
      : ehProtocolo111FerramentasSp
      ? 'Art. 11 e Art. 1º, § 7º do Anexo IX c/c Art. 16, § 1º, II do RICMS/PR e Protocolo ICMS nº 111/2026 (Substituição Tributária na Entrada).'
      : 'Art. 11 e Art. 1º, § 7º do Anexo IX c/c Art. 16, § 1º, II do RICMS/PR (Substituição Tributária na Entrada).';

    if (metaPrazo.alertaFimDeMes) {
      alertasAuditoria.push(metaPrazo.alertaFimDeMes);
    }
    const formaStEntrada = naoInscritoPr ? undefined : consultarFormaRecolhimentoPr('ICMS_ST_ENTRADA_ART11', crtD);

    return {
      sujeitoDifal: false,
      tipoDifal: 'nao_aplicavel',
      modalidadeBase: 'base_simples',
      exigeRecolhimento: valorTotalStItem > 0,
      modalidade: 'ICMS_ST_ENTRADA_ANEXO_IX',
      statusSt: 'SUJEITO_ST',
      ...(formaStEntrada ? { formaRecolhimento: formaStEntrada } : {}),
      ...camposPrazoItem,
      mvaEstimadaPendenteConfirmacao,
      ...(protocoloRevogadoItem ? { protocoloRevogado: protocoloRevogadoItem } : {}),
      statusRotulo: ehBonificacaoSt
        ? 'ICMS-ST Entrada (Bonificação — Consulta 43/2019)'
        : 'ICMS-ST Entrada (Anexo IX)',
      cstIcms: cstLimpo || undefined,
      csosn: csosnLimpo || undefined,
      cfop: cfopLimpo || undefined,
      parcelaIbsCbsBcIcms: parcelaIva2027,
      aliquotaOrigem: ehBonificacaoSt && (input.vIcmsOrigem === undefined || Number(input.vIcmsOrigem) === 0) ? 0 : aliqInterMva,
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
      fundamentacaoLegal: fundamentoSt,
    };
  }

  // ---------------------------------------------------------------------------
  // CAMADA 4A — OPERAÇÃO GRATUITA / NÃO TRIBUTADA / RETORNO FORA DA ST (CST 40/41/51, CFOP 6910)
  // ---------------------------------------------------------------------------
  if (
    (finalidade === 'comercializacao' || finalidade === 'industrializacao') &&
    (semDestaqueIcms || ((ehBonificacao || ehRetornoOuDevolucao) && (input.vIcmsOrigem === undefined || Number(input.vIcmsOrigem) === 0)))
  ) {
    const rotuloGrat = ehBonificacao
      ? `Dispensado (Bonificação / Não Incidência CST ${cstLimpo || '41'})`
      : ehRetornoOuDevolucao
      ? 'Dispensado (Retorno / Devolução fora da ST)'
      : `Dispensado (Não Incidência / Isenção CST ${cstLimpo || '41'})`;
    const motivoGrat = `${rotuloGrat} — fora do Anexo IX/PR; sem destaque de ICMS na origem (Art. 16, § 1º, I, III e IV do RICMS/PR).`;
    memoriaCalculo.push(motivoGrat);
    return {
      sujeitoDifal: false,
      tipoDifal: 'nao_aplicavel',
      modalidadeBase: 'isento',
      exigeRecolhimento: false,
      modalidade: 'DISPENSADO',
      statusSt: statusStBinomio,
      ...(cestDivergenteAnexoIx ? { cestDivergente: true } : {}),
      ...(exclusaoEfetiva.excluidoDaSt && exclusaoEfetiva.decreto ? { decretoExclusaoSt: exclusaoEfetiva.decreto } : {}),
      statusRotulo: rotuloGrat,
      motivoDispensa: motivoGrat,
      cstIcms: cstLimpo || undefined,
      csosn: csosnLimpo || undefined,
      cfop: cfopLimpo || undefined,
      parcelaIbsCbsBcIcms: parcelaIva2027,
      aliquotaOrigem: 0,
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
      fundamentacaoLegal: 'RICMS/PR (Decreto nº 7.871/2017) Art. 16, § 1º, I, III e IV — operação fora da ST sem tributação interestadual na origem.',
    };
  }

  // ---------------------------------------------------------------------------
  // CAMADA 4B: ANTECIPAÇÃO TRIBUTÁRIA ART. 16 (Alíquota 4% ou NCM 27.11 — fall-through obrigatório!)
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
        statusSt: statusStBinomio,
        ...(exclusaoEfetiva.excluidoDaSt && exclusaoEfetiva.decreto ? { decretoExclusaoSt: exclusaoEfetiva.decreto } : {}),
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

    if (exclusaoEfetiva.excluidoDaSt) {
      memoriaCalculo.push(
        `Item excluído da ST no PR (${exclusaoEfetiva.decreto}, efeitos ${exclusaoEfetiva.dataExclusao}) → fall-through obrigatório para regra geral NÃO-ST (Antecipação Art. 16).`
      );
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
      if (metaPrazo.alertaFimDeMes) {
        alertasAuditoria.push(metaPrazo.alertaFimDeMes);
      }
      const formaArt16Normal = consultarFormaRecolhimentoPr('ANTECIPACAO_ART16_4PCT', crtD);
      memoriaCalculo.push(
        'Regime Normal: débito de antecipação acompanhado de crédito fiscal simultâneo na EFD ICMS/IPI (Art. 16, §§ 2º e 3º) -> Efeito caixa líquido R$ 0,00.'
      );
      return {
        sujeitoDifal: false,
        tipoDifal: 'nao_aplicavel',
        modalidadeBase: 'base_simples',
        exigeRecolhimento: valorAntecipacao > 0,
        modalidade: 'ANTECIPACAO_4_PCT_ART16',
        statusSt: statusStBinomio,
        formaRecolhimento: formaArt16Normal,
        ...camposPrazoItem,
        ...(exclusaoEfetiva.excluidoDaSt && exclusaoEfetiva.decreto ? { decretoExclusaoSt: exclusaoEfetiva.decreto } : {}),
        ...(cestDivergenteAnexoIx ? { cestDivergente: true } : {}),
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
      : 'Dia 3 do 2º mês subsequente (Art. 16, §§ 4º e 5º c/c Art. 74, § 16, II e Art. 13 do Anexo XI RICMS/PR, Dec. PR nº 11.314/2025; LC nº 123/2006 Art. 13, § 1º, XIII, "a", "g" e "h" e Art. 18, § 4º-A, I)';
    const obrigacaoSn = naoInscritoPr
      ? 'GNRE antecipada por operação (contribuinte não inscrito no CAD/ICMS-PR)'
      : 'DeSTDA (SEDIF-SN) até o dia 28 do mês subsequente + GR-PR até o dia 3 do 2º mês subsequente';

    if (metaPrazo.alertaFimDeMes) {
      alertasAuditoria.push(metaPrazo.alertaFimDeMes);
    }
    const formaArt16Sn = naoInscritoPr ? undefined : consultarFormaRecolhimentoPr('ANTECIPACAO_ART16_4PCT', crtD);

    memoriaCalculo.push(
      `Simples Nacional / MEI: recolhimento definitivo sem direito a crédito fiscal (${naoInscritoPr ? 'GNRE' : 'DeSTDA/GR-PR'} — ${vencimentoSn}).`
    );

    return {
      sujeitoDifal: false,
      tipoDifal: 'nao_aplicavel',
      modalidadeBase: 'base_simples',
      exigeRecolhimento: valorAntecipacao > 0,
      modalidade: 'ANTECIPACAO_4_PCT_ART16',
      statusSt: statusStBinomio,
      ...(formaArt16Sn ? { formaRecolhimento: formaArt16Sn } : {}),
      ...camposPrazoItem,
      ...(exclusaoEfetiva.excluidoDaSt && exclusaoEfetiva.decreto ? { decretoExclusaoSt: exclusaoEfetiva.decreto } : {}),
      ...(cestDivergenteAnexoIx ? { cestDivergente: true } : {}),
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
      fundamentacaoLegal: 'RICMS/PR Art. 7º, § 7º, Art. 16 (caput e §§ 1º, 4º e 5º) c/c Art. 28 do Anexo VIII, Art. 74, § 16, II, Art. 13 Anexo XI, Dec. PR nº 11.314/2025 e LC nº 123/2006 Art. 13, § 1º, XIII, "a", "g" e "h" e Art. 18, § 4º-A, I.',
    };
  }

  // ---------------------------------------------------------------------------
  // CAMADA 4C: COMERCIALIZAÇÃO / INDUSTRIALIZAÇÃO NACIONAL (12% ou outra != 4%) FORA DA ST
  // ---------------------------------------------------------------------------
  const motivoDispensa12 = cestDivergenteAnexoIx
    ? `CEST XML (${formatarCestCodigo(cestXmlLimpo) || cestXmlLimpo}) diverge do CEST ${cestTabelaDivergente} (${segmentoTabelaDivergente}) encontrado apenas por prefixo NCM no Anexo IX/PR — dispensado de ICMS-ST na entrada até conferência do binômio NCM × Descrição.`
    : exclusaoEfetiva.excluidoDaSt
    ? `Item excluído da ST no PR (${exclusaoEfetiva.decreto}, efeitos ${exclusaoEfetiva.dataExclusao}) → fall-through NÃO-ST: operação de ${finalidade} a ${pIcmsOrigemPct}% dispensada conforme Art. 16, caput do RICMS/PR (antecipação restrita à alíquota interestadual de 4% / NCM 27.11).`
    : `Operação de ${finalidade} com alíquota interestadual de ${pIcmsOrigemPct}% (não enquadrada em 4%/NCM 27.11 do Art. 16) e fora da ST — sem DIFAL nem Antecipação no PR.`;
  memoriaCalculo.push(motivoDispensa12);

  return {
    sujeitoDifal: false,
    tipoDifal: 'nao_aplicavel',
    modalidadeBase: 'isento',
    exigeRecolhimento: false,
    modalidade: 'DISPENSADO',
    statusSt: statusStBinomio,
    ...(cestDivergenteAnexoIx ? { cestDivergente: true } : {}),
    ...(exclusaoEfetiva.excluidoDaSt && exclusaoEfetiva.decreto ? { decretoExclusaoSt: exclusaoEfetiva.decreto } : {}),
    statusRotulo: cestDivergenteAnexoIx
      ? 'Dispensado (CEST fora do Anexo IX PR)'
      : exclusaoEfetiva.excluidoDaSt
      ? `Dispensado (${pIcmsOrigemPct}% Revenda — Excluído ST PR)`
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
  itensDiagnostico: Array<{ nItem?: number; xProd?: string; ncm?: string; diagnostico: DiagnosticoDifalEntrada }>,
  opcoesMeta?: { crtDestinatario?: '1' | '2' | '3' | '4' | number }
): ResumoDifalNfeEntrada {
  let totalBaseDifalDec = new DecimalHalfEven(0);
  let totalBaseAntecipacaoDec = new DecimalHalfEven(0);
  let totalBaseStEntradaDec = new DecimalHalfEven(0);
  let totalDebitoDifalDec = new DecimalHalfEven(0);
  let totalDebitoFecopDec = new DecimalHalfEven(0);
  let totalAntecipacaoArt16Dec = new DecimalHalfEven(0);
  let totalIcmsStEntradaDec = new DecimalHalfEven(0);
  let totalComplementoStEntradaDec = new DecimalHalfEven(0);
  let totalStRetidoXmlDec = new DecimalHalfEven(0);
  let totalStRetidoConformeDec = new DecimalHalfEven(0);
  let totalValorRiscoStEstimadoDec = new DecimalHalfEven(0);
  let totalEfeitoCaixaLiquidoDec = new DecimalHalfEven(0);

  let qtdItensComDebito = 0;
  let qtdItensDifalConsumoAtivo = 0;
  let qtdItensUsoConsumo = 0;
  let qtdItensAtivoImobilizado = 0;
  let qtdItensAntecipacaoArt16 = 0;
  let qtdItensStEntradaArt11 = 0;
  let qtdItensComplementoStOrigem = 0;
  let qtdItensPendenteConferenciaSt = 0;

  const guiasSet = new Set<string>();
  const obrigacoesSet = new Set<string>();
  const prazosSet = new Set<string>();
  const alertasConsolidados: string[] = [];
  const formasMap = new Map<TributoArrecadacaoPr, FormaRecolhimentoPr>();
  let origemDataPrazoResumo: OrigemDataPrazoPr | undefined;
  let dataBasePrazoResumo: string | undefined;
  let competenciaApuracaoResumo: string | undefined;
  let vencimentoDestdaResumo: string | undefined;

  const itensFormatados = itensDiagnostico.map((item, idx) => {
    const diag = item.diagnostico;
    const nItem = item.nItem ?? (idx + 1);
    const xProd = item.xProd ?? `Item ${nItem}`;
    const ncm = item.ncm ?? '';

    const ehDifalConsumoAtivo =
      diag.modalidade === 'DIFAL_USO_CONSUMO' || diag.modalidade === 'DIFAL_ATIVO_IMOBILIZADO';
    const ehAntec16 = diag.modalidade === 'ANTECIPACAO_4_PCT_ART16';
    const ehComplementoSt = diag.statusRetencaoOrigem === 'RETENCAO_ORIGEM_A_MENOR';
    const ehStEntrada =
      !ehComplementoSt &&
      (diag.modalidade === 'ICMS_ST_ENTRADA_ART11' || diag.modalidade === 'ICMS_ST_ENTRADA_ANEXO_IX');

    const valStRetXml = DecimalHalfEven.max(0, decSafe2(diag.valorStRetidoXml)).toNumber();
    if (valStRetXml > 0) {
      totalStRetidoXmlDec = totalStRetidoXmlDec.plus(valStRetXml);
      if (diag.statusRetencaoOrigem === 'RETENCAO_ORIGEM_CONFORME') {
        totalStRetidoConformeDec = totalStRetidoConformeDec.plus(valStRetXml);
      }
    }

    const valDifalConsumo = ehDifalConsumoAtivo
      ? decSafe2(diag.valorDifalConsumoAtivo ?? diag.valorDebitoDifal ?? 0).toNumber()
      : 0;
    const valAntec16 = ehAntec16
      ? decSafe2(diag.valorAntecipacaoArt16 ?? diag.valorDebitoDifal ?? 0).toNumber()
      : 0;
    const valIcmsStEntrada = ehStEntrada ? decSafe2(diag.valorIcmsStEntrada ?? 0).toNumber() : 0;
    const valComplementoSt = ehComplementoSt ? decSafe2(diag.valorComplementoStEntrada ?? 0).toNumber() : 0;
    const valFecop = decSafe2(diag.valorDebitoFecop ?? 0).toNumber();
    const valTotalItem = decSafe(valDifalConsumo)
      .plus(valAntec16)
      .plus(valIcmsStEntrada)
      .plus(valComplementoSt)
      .plus(valFecop)
      .toDecimalPlaces(2)
      .toNumber();

    if (valTotalItem > 0) {
      qtdItensComDebito += 1;
    }

    if (diag.formaRecolhimento && (diag.exigeRecolhimento || valTotalItem > 0)) {
      formasMap.set(diag.formaRecolhimento.tributo, diag.formaRecolhimento);
    }
    if (!origemDataPrazoResumo && diag.origemDataPrazo) {
      origemDataPrazoResumo = diag.origemDataPrazo;
      dataBasePrazoResumo = diag.dataBasePrazo;
      competenciaApuracaoResumo = diag.competenciaApuracao;
      vencimentoDestdaResumo = diag.vencimentoDestda;
    }

    if (diag.exigeRecolhimento || valTotalItem > 0) {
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
      if (ehComplementoSt && valComplementoSt > 0) {
        qtdItensComplementoStOrigem += 1;
        totalBaseStEntradaDec = totalBaseStEntradaDec.plus(diag.baseCalculoSt || 0);
        totalComplementoStEntradaDec = totalComplementoStEntradaDec.plus(valComplementoSt);
      }
    }
    if (diag.modalidade === 'PENDENTE_CONFERENCIA_ANEXO_IX') {
      qtdItensPendenteConferenciaSt += 1;
      totalValorRiscoStEstimadoDec = totalValorRiscoStEstimadoDec.plus(diag.valorRiscoStEstimado || 0);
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
      if (ehComplementoSt && valComplementoSt > 0) {
        if (diag.guiaRecolhimento === 'GNRE') {
          guiasSet.add('GNRE Complemento ICMS-ST (Art. 542)');
        } else if (String(diag.guiaRecolhimento).includes('DeSTDA')) {
          guiasSet.add('DeSTDA / GR-PR Complemento ICMS-ST (Art. 11 Anexo IX c/c Art. 21 Lei 11.580)');
        } else {
          guiasSet.add('GR-PR Complemento ICMS-ST (Art. 11 Anexo IX c/c Art. 21 Lei 11.580)');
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
  const totalComplementoStEntrada = totalComplementoStEntradaDec.toDecimalPlaces(2).toNumber();
  const totalStRetidoXml = totalStRetidoXmlDec.toDecimalPlaces(2).toNumber();
  const totalStRetidoConforme = totalStRetidoConformeDec.toDecimalPlaces(2).toNumber();
  const totalValorRiscoStEstimado = totalValorRiscoStEstimadoDec.toDecimalPlaces(2).toNumber();
  const totalEfeitoCaixaLiquido = totalEfeitoCaixaLiquidoDec.toDecimalPlaces(2).toNumber();
  const totalGeralRecolher = totalDebitoDifalDec
    .plus(totalDebitoFecopDec)
    .plus(totalAntecipacaoArt16Dec)
    .plus(totalIcmsStEntradaDec)
    .plus(totalComplementoStEntradaDec)
    .toDecimalPlaces(2)
    .toNumber();
  if (totalDebitoFecop > 0) {
    const crtFecop = opcoesMeta?.crtDestinatario ?? (
      Array.from(formasMap.values())[0]?.regimeGrupo === 'CRT_1_SIMPLES' ? 1 : 3
    );
    formasMap.set('FECOP_2PCT_ANEXO_XII', consultarFormaRecolhimentoPr('FECOP_2PCT_ANEXO_XII', crtFecop));
  }
  const exigeRecolhimentoNaNota =
    totalGeralRecolher > 0 || qtdItensStEntradaArt11 > 0 || qtdItensComplementoStOrigem > 0;

  return {
    totalItensAnalisados: itensDiagnostico.length,
    totalItensComDifal: qtdItensComDebito,
    totalDifalGeral: totalDebitoDifal,
    totalFecopGeral: totalDebitoFecop,
    totalGeralRecolher,
    totalDebitoEstadual: totalGeralRecolher,
    exigeRecolhimentoNaNota,
    qtdItensComDebito,
    qtdItensDifalConsumoAtivo,
    qtdItensUsoConsumo,
    qtdItensAtivoImobilizado,
    qtdItensAntecipacaoArt16,
    qtdItensStEntradaArt11,
    qtdItensComplementoStOrigem,
    qtdItensPendenteConferenciaSt,
    totalBaseDifal,
    totalBaseAntecipacaoArt16,
    totalBaseStEntrada,
    totalBaseCalculo,
    totalDebitoDifal,
    totalDebitoFecop,
    totalAntecipacaoArt16,
    totalIcmsStEntrada,
    totalComplementoStEntrada,
    totalStRetidoXml,
    totalStRetidoConforme,
    formasRecolhimentoResumo: Array.from(formasMap.values()),
    ...(origemDataPrazoResumo ? { origemDataPrazo: origemDataPrazoResumo } : {}),
    ...(dataBasePrazoResumo ? { dataBasePrazo: dataBasePrazoResumo } : {}),
    ...(competenciaApuracaoResumo ? { competenciaApuracao: competenciaApuracaoResumo } : {}),
    ...(vencimentoDestdaResumo ? { vencimentoDestda: vencimentoDestdaResumo } : {}),
    totalValorRiscoStEstimado,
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
  dataEntradaFisicaPR?: string;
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
      dataEntradaFisicaPR: opcoes?.dataEntradaFisicaPR,
      vProd: Number(item.vProd || 0),
      vFrete: item.vFrete,
      vSeg: item.vSeg,
      vDesc: item.vDesc,
      vOutro: item.vOutro,
      vIpi: trib.vIPI ?? trib.vIpi ?? item.vIPI,
      pIcmsOrigemPct: trib.pICMS ?? trib.pIcms,
      vIcmsOrigem: trib.vICMS ?? trib.vIcms,
      vIcmsStDestacado: trib.vICMSST ?? trib.vIcmsSt,
      vFcpStDestacado: trib.vFCPST ?? trib.vFcpSt,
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
      nFci: item.nFCI ?? item.nFci,
      infAdFisco: item.infAdFisco ?? identificacao.infAdFisco ?? extracao?.infAdFisco,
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

  const resumoDifalNota = consolidarDifalNfeEntrada(itensParaConsolidar, { crtDestinatario });

  return {
    itensDiagnostico,
    resumoDifalNota,
  };
}

