/**
 * Motor Puro e Reativo de Disparo e Recálculo de Cenário Fiscal (DEP-1 / ADR003).
 * Sincroniza de forma determinística alterações de regime, UF de origem/destino,
 * finalidade, consumidor final (indFinal), ano e Split Payment em toda a cadeia:
 * CFOP de saída, CST/CSOSN, cBenef, cClassTrib, MVA-ST/Alíquotas, CPC 16, Preço e Split Payment.
 *
 * 100% isomórfico (zero imports `node:*`). Cálculos financeiros em `DecimalHalfEven`.
 */

import type { Dataset, Reforma } from '../data';
import type { MarcoLegal, DestinacaoMercadoria } from '../marco-legal';
import type { ParametrizacaoItemInput } from '../extrator-nfe-types';
import {
  calcularComparativoSplitPayment,
  calcularCustoAquisicaoReal,
  simular,
  sugerirAliquotasPrecificacao,
  type CrtEmitente,
  type ItemPreco,
  type ParamsPreco,
} from '../precificacao';
import { consultarImpostoSeletivoMp1399 } from '../engine/imposto-seletivo-mp1399';
import { DecimalHalfEven, r2HalfEven } from '../math/decimal-fiscal';
import type { ItemFiscalAuditado } from '../types/item-fiscal-auditado';
import type { RelatorioDeParaConsolidado, ResumoKpisDePara } from '../types/de-para-fiscal';
import type { DecisaoSaneamentoProduto } from '../types/persistencia-fiscal';
import { calcularMvaAjustadaInterestadual, resolverCestMvaSeguro } from './cest-mva-resolver';
import { reconciliarOperacaoEUfs, type TipoOperacaoFiscal } from './operacao-uf';
import { fromParametrizacaoErp } from './de-para/adaptadores';
import { calcularResumoKpisDePara } from './de-para/regras-desconformidade';

export type RegimeSimulacaoFiscal = 'simples' | 'simples_hibrido' | 'presumido' | 'real';

export type FinalidadeSimulacaoFiscal =
  | 'comercializacao'
  | 'industrializacao'
  | 'uso_consumo'
  | 'ativo_imobilizado';

export interface CenarioSimulacaoFiscal {
  regime: RegimeSimulacaoFiscal;
  ufOrigem: string;
  ufDestino: string;
  operacao: TipoOperacaoFiscal;
  finalidade: FinalidadeSimulacaoFiscal;
  indFinal: 0 | 1;
  destinatarioContribuinte: boolean;
  ano: number;
  splitPayment: boolean;
  stForcado?: boolean;
  beneficiado?: boolean;
  rbt12?: number;
  margemAlvoPct?: number;
  despesasVariaveisPct?: number;
  empresaRazaoSocial?: string;
  empresaCnpj?: string;
}

export type AlteracaoCenarioSimulacao = Partial<CenarioSimulacaoFiscal>;

export interface ResultadoAplicacaoCenario {
  cenario: CenarioSimulacaoFiscal;
  camposAlterados: string[];
  resumoAlteracao: string;
}

export interface ItemEntradaCenarioFiscal {
  codigoProduto: string;
  descricao: string;
  ncm: string;
  cest?: string;
  cfopOrigem?: string;
  cfopEntradaSugerido?: string;
  cfopSaidaSugerido?: string;
  cstIcmsOrigem?: string;
  csosnOrigem?: string;
  origemMercadoria?: string | number;
  crtEmitente?: CrtEmitente;
  cBenef?: string;
  cClassTrib?: string;
  cstIbsCbs?: string;
  quantidade: number;
  valorUnitario: number;
  valorBrutoEntrada?: number;
  freteSeguroOutrasEntrada?: number;
  descontoIncondicionalEntrada?: number;
  ipiEntrada?: number;
  icmsStEntrada?: number;
  credIcmsEntrada?: number;
  credPisCofinsEntrada?: number;
  credCbsEntrada?: number;
  credIbsEntrada?: number;
  temSt?: boolean;
  pisCofinsMonofasico?: boolean;
  itemAuditado?: ItemFiscalAuditado;
}

export interface ResultadoRecalculoItemCenario {
  codigoProduto: string;
  descricao: string;
  ncm: string;
  cest: string;
  cfopSaida: string;
  cstOuCsosn: string;
  cBenef: string;
  cstIpi: string;
  cstPisCofins: string;
  cstIbsCbs: string;
  cClassTrib: string;
  aliqIcmsPct: number;
  fecopPct: number;
  aliqInterestadualPct?: number;
  mvaOriginalPct: number;
  mvaAjustadaPct?: number;
  aliqPisPct: number;
  aliqCofinsPct: number;
  aliqCbsPct: number;
  aliqIbsPct: number;
  aliqIsPct: number;
  sujeitoSt: boolean;
  sujeitoIs: boolean;
  quantidade: number;
  custoUnitarioReal: number;
  custoTotalReal: number;
  precoFinalUnit: number;
  vProdLiqUnit: number;
  valorTotalItem: number;
  vIcmsUnit: number;
  vPisCofinsUnit: number;
  vCbsUnit: number;
  vIbsUnit: number;
  vIsUnit: number;
  splitPaymentAplicavel: boolean;
  splitPaymentAtivoNoCenario: boolean;
  splitRetidoUnit: number;
  valorLiquidoRecebidoNoAtoUnit: number;
  saldoGuiaVencimentoUnit: number;
  comSplit: {
    splitRetidoBancarioUnit: number;
    valorLiquidoRecebidoNoAtoUnit: number;
    saldoIbsCbsGuiaVencimentoUnit: number;
    splitRetidoBancarioLote: number;
    valorLiquidoRecebidoNoAtoLote: number;
    saldoIbsCbsGuiaVencimentoLote: number;
    statusCreditoClienteB2B: string;
  };
  semSplit: {
    splitRetidoBancarioUnit: number;
    valorLiquidoRecebidoNoAtoUnit: number;
    saldoIbsCbsGuiaVencimentoUnit: number;
    splitRetidoBancarioLote: number;
    valorLiquidoRecebidoNoAtoLote: number;
    saldoIbsCbsGuiaVencimentoLote: number;
    statusCreditoClienteB2B: string;
  };
  alertas: string[];
}

export interface ResultadoCenarioFiscalRecalculado {
  cenario: CenarioSimulacaoFiscal;
  resumoAlteracao: string;
  relatorioDePara: RelatorioDeParaConsolidado;
  itens: ResultadoRecalculoItemCenario[];
  kpis: ResumoKpisDePara;
  totais: {
    custoTotalReal: number;
    valorTotalItens: number;
    vCbsTotal: number;
    vIbsTotal: number;
    vIsTotal: number;
    splitRetidoTotal: number;
    valorLiquidoRecebidoNoAtoTotal: number;
    saldoGuiaVencimentoTotal: number;
  };
}

function normalizarUf(uf?: string | null, fallback = 'PR'): string {
  const clean = String(uf || '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
  return clean.length === 2 ? clean : fallback;
}

export function normalizarRegimeSimulacao(regime?: string | null): RegimeSimulacaoFiscal {
  const r = String(regime || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (r === 'simples_hibrido' || r === 'sn_hibrido') return 'simples_hibrido';
  if (r === 'simples' || r === 'sn' || r === 'simples_nacional' || r === 'mei') return 'simples';
  if (r === 'real' || r === 'lr' || r === 'lucro_real') return 'real';
  return 'presumido';
}

export function normalizarFinalidadeSimulacao(finalidade?: string | null): FinalidadeSimulacaoFiscal {
  const f = String(finalidade || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (f.includes('consumo') || f === 'uso') return 'uso_consumo';
  if (f.includes('ativo') || f.includes('imobilizado')) return 'ativo_imobilizado';
  if (f.includes('industr') || f.includes('produc')) return 'industrializacao';
  return 'comercializacao';
}

function finalidadeParaDestinacao(f: FinalidadeSimulacaoFiscal): DestinacaoMercadoria {
  if (f === 'uso_consumo') return 'uso_consumo';
  if (f === 'ativo_imobilizado') return 'ativo_imobilizado';
  if (f === 'industrializacao') return 'industrializacao';
  return 'comercializacao';
}

export function criarCenarioSimulacaoPadrao(
  parcial: AlteracaoCenarioSimulacao = {}
): CenarioSimulacaoFiscal {
  const ano =
    typeof parcial.ano === 'number' && Number.isFinite(parcial.ano)
      ? Math.trunc(parcial.ano)
      : 2026;
  const indFinal: 0 | 1 = parcial.indFinal === 1 ? 1 : 0;
  const ufOrigem = normalizarUf(parcial.ufOrigem, 'PR');
  const ufDestino = normalizarUf(parcial.ufDestino, ufOrigem);
  const op =
    parcial.operacao ||
    (ufDestino === 'EX' ? 'exportacao' : ufOrigem === ufDestino ? 'interna' : 'interestadual');

  const base: CenarioSimulacaoFiscal = {
    regime: normalizarRegimeSimulacao(parcial.regime || 'presumido'),
    ufOrigem,
    ufDestino,
    operacao: op,
    finalidade: normalizarFinalidadeSimulacao(parcial.finalidade),
    indFinal,
    destinatarioContribuinte:
      parcial.destinatarioContribuinte !== undefined
        ? Boolean(parcial.destinatarioContribuinte)
        : indFinal !== 1,
    ano,
    splitPayment: parcial.splitPayment !== undefined ? Boolean(parcial.splitPayment) : ano >= 2027,
    ...(parcial.stForcado !== undefined ? { stForcado: parcial.stForcado } : {}),
    ...(parcial.beneficiado !== undefined ? { beneficiado: parcial.beneficiado } : {}),
    rbt12: parcial.rbt12 ?? 360000,
    margemAlvoPct: parcial.margemAlvoPct ?? 20,
    despesasVariaveisPct: parcial.despesasVariaveisPct ?? 5,
    ...(parcial.empresaRazaoSocial ? { empresaRazaoSocial: parcial.empresaRazaoSocial } : {}),
    ...(parcial.empresaCnpj ? { empresaCnpj: parcial.empresaCnpj } : {}),
  };

  return aplicarCenarioSimulacao(base, {}).cenario;
}

/**
 * Disparador explícito e determinístico de alteração de cenário.
 * Reconcilia UF/Operação, indFinal/Contribuinte, finalidade e sinaliza todos os campos alterados.
 */
export function aplicarCenarioSimulacao(
  cenarioAtual: CenarioSimulacaoFiscal,
  alteracao: AlteracaoCenarioSimulacao
): ResultadoAplicacaoCenario {
  const camposAlterados: string[] = [];

  const regime =
    alteracao.regime !== undefined
      ? normalizarRegimeSimulacao(alteracao.regime)
      : cenarioAtual.regime;
  if (regime !== cenarioAtual.regime) camposAlterados.push('regime');

  let opUf = {
    operacao: cenarioAtual.operacao,
    ufOrigem: cenarioAtual.ufOrigem,
    ufDestino: cenarioAtual.ufDestino,
  };

  if (alteracao.ufOrigem !== undefined && normalizarUf(alteracao.ufOrigem) !== opUf.ufOrigem) {
    opUf = reconciliarOperacaoEUfs(opUf, {
      tipo: 'ufOrigem',
      ufOrigem: normalizarUf(alteracao.ufOrigem, opUf.ufOrigem),
    });
    camposAlterados.push('ufOrigem');
  }
  if (alteracao.ufDestino !== undefined && normalizarUf(alteracao.ufDestino) !== opUf.ufDestino) {
    opUf = reconciliarOperacaoEUfs(opUf, {
      tipo: 'ufDestino',
      ufDestino: normalizarUf(alteracao.ufDestino, opUf.ufDestino),
    });
    camposAlterados.push('ufDestino');
  }
  if (alteracao.operacao !== undefined && alteracao.operacao !== opUf.operacao) {
    opUf = reconciliarOperacaoEUfs(opUf, {
      tipo: 'operacao',
      operacao: alteracao.operacao,
    });
    camposAlterados.push('operacao');
  }

  const finalidade =
    alteracao.finalidade !== undefined
      ? normalizarFinalidadeSimulacao(alteracao.finalidade)
      : cenarioAtual.finalidade;
  if (finalidade !== cenarioAtual.finalidade) camposAlterados.push('finalidade');

  const indFinal: 0 | 1 =
    alteracao.indFinal !== undefined ? (alteracao.indFinal === 1 ? 1 : 0) : cenarioAtual.indFinal;
  if (indFinal !== cenarioAtual.indFinal) camposAlterados.push('indFinal');

  const destinatarioContribuinte =
    alteracao.destinatarioContribuinte !== undefined
      ? Boolean(alteracao.destinatarioContribuinte)
      : alteracao.indFinal !== undefined
        ? indFinal !== 1
        : cenarioAtual.destinatarioContribuinte;
  if (destinatarioContribuinte !== cenarioAtual.destinatarioContribuinte) {
    camposAlterados.push('destinatarioContribuinte');
  }

  const ano =
    alteracao.ano !== undefined && Number.isFinite(alteracao.ano)
      ? Math.trunc(alteracao.ano)
      : cenarioAtual.ano;
  if (ano !== cenarioAtual.ano) camposAlterados.push('ano');

  const splitPayment =
    alteracao.splitPayment !== undefined
      ? Boolean(alteracao.splitPayment)
      : alteracao.ano !== undefined && ano < 2027
        ? false
        : alteracao.ano !== undefined && ano >= 2027 && cenarioAtual.ano < 2027
          ? true
          : cenarioAtual.splitPayment;
  if (splitPayment !== cenarioAtual.splitPayment) camposAlterados.push('splitPayment');

  const stForcado =
    alteracao.stForcado !== undefined ? alteracao.stForcado : cenarioAtual.stForcado;
  const beneficiado =
    alteracao.beneficiado !== undefined ? alteracao.beneficiado : cenarioAtual.beneficiado;

  const next: CenarioSimulacaoFiscal = {
    ...cenarioAtual,
    ...alteracao,
    regime,
    ufOrigem: opUf.ufOrigem,
    ufDestino: opUf.ufDestino,
    operacao: opUf.operacao,
    finalidade,
    indFinal,
    destinatarioContribuinte,
    ano,
    splitPayment,
    ...(stForcado !== undefined ? { stForcado } : {}),
    ...(beneficiado !== undefined ? { beneficiado } : {}),
  };

  const rotuloRegime: Record<RegimeSimulacaoFiscal, string> = {
    simples: 'Simples Nacional (CRT 1)',
    simples_hibrido: 'Simples Híbrido (CRT 1 + IBS/CBS por fora)',
    presumido: 'Lucro Presumido (CRT 3)',
    real: 'Lucro Real (CRT 3)',
  };

  const resumoAlteracao =
    `Cenário fiscal recalculado: ${rotuloRegime[next.regime]} · ${next.ufOrigem} → ${next.ufDestino} (${next.operacao}) · ` +
    `${next.finalidade} · indFinal=${next.indFinal} · Ano ${next.ano} · ` +
    `${next.splitPayment ? 'Com Split Payment' : 'Sem Split Payment'}`;

  return { cenario: next, camposAlterados, resumoAlteracao };
}

function limparDigitos(v?: string | null): string {
  return String(v ?? '').replace(/\D/g, '');
}

/**
 * Recalcula deterministicamente toda a cadeia fiscal de saída (De-Para, CFOP, CST/CSOSN,
 * cBenef, cClassTrib, MVA/alíquotas, custo CPC 16, preço, IBS/CBS/IS e Split Payment)
 * usando `DecimalHalfEven` e respeitando `DEP-6`.
 */
export function recalcularCenarioFiscal(params: {
  cenario: CenarioSimulacaoFiscal;
  itens: ItemEntradaCenarioFiscal[];
  marco?: MarcoLegal | null;
  reforma?: Reforma | null;
  ds?: Dataset | null;
  decisoesPersistidas?: Record<string, DecisaoSaneamentoProduto> | null;
}): ResultadoCenarioFiscalRecalculado {
  const { cenario } = aplicarCenarioSimulacao(params.cenario, {});
  const dataFato = `${cenario.ano}-06-15`;
  const regimeParamAdapter =
    cenario.regime === 'simples_hibrido' ? 'simples' : cenario.regime;
  const modalidadeSimples =
    cenario.regime === 'simples_hibrido' ? 'hibrido' : undefined;

  const itensParaDePara: ParametrizacaoItemInput[] = params.itens.map((it) => {
    const qtd = it.quantidade > 0 ? it.quantidade : 1;
    const vUnit = it.valorUnitario >= 0 ? it.valorUnitario : 0;
    return {
      codigoProduto: it.codigoProduto,
      descricao: it.descricao,
      ncm: limparDigitos(it.ncm),
      cest: it.cest,
      cfopOrigem: it.cfopOrigem || it.cfopSaidaSugerido || '5102',
      cfopEntradaSugerido: it.cfopEntradaSugerido || '1102',
      cfopSaidaSugerido: it.cfopSaidaSugerido || '',
      cstIcmsOrigem: it.cstIcmsOrigem,
      csosnOrigem: it.csosnOrigem,
      cClassTribSugerido: it.cClassTrib,
      cstIbsCbsSugerido: it.cstIbsCbs,
      reducaoIbsCbsPct: 0,
      beneficioIcmsPr: it.cBenef,
      fcpPct: 0,
      valorUnitario: vUnit,
      quantidade: qtd,
      ...(it.itemAuditado ? { itemAuditado: it.itemAuditado } : {}),
    };
  });

  const relatorioDePara = fromParametrizacaoErp(itensParaDePara, {
    empresaRazaoSocial: cenario.empresaRazaoSocial,
    empresaCnpj: cenario.empresaCnpj,
    regimeTributario: cenario.regime,
    ufOrigem: cenario.ufOrigem,
    ufDestino: cenario.ufDestino,
    anoCalendario: cenario.ano,
    dataFatoGerador: dataFato,
    finalidadeOperacao: cenario.finalidade,
    indFinal: cenario.indFinal,
    destinatarioContribuinte: cenario.destinatarioContribuinte,
    stForcado: cenario.stForcado,
    modalidadeSimples,
    marcoLegal: params.marco,
    reforma: params.reforma,
    ds: params.ds,
    decisoesPersistidas: params.decisoesPersistidas,
  });

  let custoTotalDec = new DecimalHalfEven(0);
  let valorTotalDec = new DecimalHalfEven(0);
  let vCbsTotalDec = new DecimalHalfEven(0);
  let vIbsTotalDec = new DecimalHalfEven(0);
  let vIsTotalDec = new DecimalHalfEven(0);
  let splitRetidoTotalDec = new DecimalHalfEven(0);
  let liqNoAtoTotalDec = new DecimalHalfEven(0);
  let saldoGuiaTotalDec = new DecimalHalfEven(0);

  const itensRecalculados: ResultadoRecalculoItemCenario[] = params.itens.map((orig, idx) => {
    const dp = relatorioDePara.itens[idx];
    const getPara = (nome: string, fallback = '—') =>
      dp?.camposComparativos.find((c) => c.campo === nome)?.valorRecomendado || fallback;

    const ncm = dp?.ncmRecomendado || limparDigitos(orig.ncm);
    const cest = (() => {
      const c = getPara('CEST', '');
      return c === '—' ? '' : limparDigitos(c);
    })();
    const cfopSaida = getPara('CFOP', '5102');
    const cstOuCsosn = getPara('CST/CSOSN', cenario.regime.startsWith('simples') ? '102' : '00');
    const cBenef = getPara('cBenef', 'SEM_CBENEF');
    const cstIpi = getPara('CST IPI', '53');
    const cstPisCofins = dp?.aliquotasVigentes.pisCofinsOuSimples.cstPisCofins || '01';
    const refTrib = dp?.aliquotasVigentes.reformaTributaria;
    const simplesSemHibrido = cenario.regime === 'simples';
    const cstIbsCbs = simplesSemHibrido
      ? ''
      : refTrib?.enquadramentoPendente
        ? ''
        : refTrib?.cstIbsCbs || '';
    const cClassTrib = simplesSemHibrido
      ? ''
      : refTrib?.enquadramentoPendente
        ? ''
        : refTrib?.cClassTrib || '';

    const mvaRes = resolverCestMvaSeguro({
      ncm,
      cest: cest || orig.cest,
      descricao: orig.descricao,
      uf: cenario.ufDestino,
      ufOrigem: cenario.ufOrigem,
      ufDestino: cenario.ufDestino,
      dataFatoGerador: dataFato,
      destinatarioSimplesNacional: cenario.regime.startsWith('simples'),
    });

    const qtd = orig.quantidade > 0 ? orig.quantidade : 1;
    const valorBruto =
      orig.valorBrutoEntrada !== undefined
        ? orig.valorBrutoEntrada
        : r2HalfEven(new DecimalHalfEven(orig.valorUnitario || 0).mul(qtd).toNumber());
    const ehInter = cenario.ufOrigem !== cenario.ufDestino;
    const aliqIcmsPct = ehInter
      ? dp?.aliquotasVigentes.icmsInterestadualEsperadoPct ?? 12
      : dp?.aliquotasVigentes.icmsInternoBasePrPct ?? 19.5;
    const fecopPct = ehInter ? 0 : dp?.aliquotasVigentes.fecopPct ?? 0;
    const redPct = refTrib?.reducaoIbsCbsPct ?? 0;

    const isConsulta = consultarImpostoSeletivoMp1399({
      ncm,
      dataOperacao: dataFato,
    });
    const aliqIsPct = cenario.ano >= 2027 && isConsulta.incide ? isConsulta.aliquotaFinalPct : 0;

    const fatorRed = new DecimalHalfEven(1).minus(new DecimalHalfEven(redPct).dividedBy(100));
    const aliqCbsNominal = cenario.ano < 2026 ? 0 : cenario.ano >= 2027 ? 10.4 : 0.9;
    const aliqIbsNominal = cenario.ano < 2026 ? 0 : cenario.ano >= 2029 ? 17.7 : 0.1;
    const aliqCbsPct =
      simplesSemHibrido || cenario.ano < 2026
        ? 0
        : new DecimalHalfEven(aliqCbsNominal).mul(fatorRed).toDecimalPlaces(2).toNumber();
    const aliqIbsPct =
      simplesSemHibrido || cenario.ano < 2026
        ? 0
        : new DecimalHalfEven(aliqIbsNominal).mul(fatorRed).toDecimalPlaces(2).toNumber();

    const sujeitoSt =
      cenario.stForcado === false
        ? false
        : cenario.stForcado === true
          ? !mvaRes.excluidoDaSt
          : dp?.aliquotasVigentes.stStatus === 'SUJEITO_ST' || Boolean(mvaRes.sujeitoSt && !mvaRes.excluidoDaSt);

    const crtNorm: CrtEmitente | undefined =
      orig.crtEmitente ??
      (orig.itemAuditado?.emitCrt as CrtEmitente | undefined) ??
      (orig.csosnOrigem ? '1' : '3');

    const itemPreco: ItemPreco = {
      codigo: orig.codigoProduto,
      descricao: orig.descricao,
      ncm,
      cest: cest || orig.cest,
      cst: cstIbsCbs || undefined,
      cClassTrib: cClassTrib || undefined,
      cstIcms: orig.cstIcmsOrigem,
      csosn: orig.csosnOrigem,
      origemMercadoria:
        orig.origemMercadoria !== undefined ? String(orig.origemMercadoria) : '0',
      crtEmitente: crtNorm,
      cfopEntradaMapeado: orig.cfopEntradaSugerido || '1102',
      dataFatoGerador: dataFato,
      temSt: sujeitoSt,
      pisCofinsMonofasico: Boolean(orig.pisCofinsMonofasico),
      destinacao: finalidadeParaDestinacao(cenario.finalidade),
      ufOrigem: cenario.ufOrigem,
      ufDestino: cenario.ufDestino,
      quantidade: qtd,
      valorBrutoEntrada: valorBruto,
      freteSeguroOutrasEntrada: orig.freteSeguroOutrasEntrada ?? 0,
      descontoIncondicionalEntrada: orig.descontoIncondicionalEntrada ?? 0,
      ipiEntrada: orig.ipiEntrada ?? 0,
      icmsStEntrada: orig.icmsStEntrada ?? 0,
      credIcmsEntrada: orig.credIcmsEntrada ?? 0,
      credPisCofinsEntrada: orig.credPisCofinsEntrada ?? 0,
      credCbsEntrada: orig.credCbsEntrada ?? 0,
      credIbsEntrada: orig.credIbsEntrada ?? 0,
      pRedCbs: redPct,
      pRedIbs: redPct,
    };

    const compCusto = calcularCustoAquisicaoReal(itemPreco, cenario.regime, {
      destinoItem: finalidadeParaDestinacao(cenario.finalidade),
      ufOrigem: cenario.ufOrigem,
      ufDestino: cenario.ufDestino,
      ano: cenario.ano,
      dataFatoGerador: dataFato,
      marco: params.marco,
    });

    const destContribuinte = cenario.destinatarioContribuinte;
    const aliqSugeridaMarco = params.marco
      ? sugerirAliquotasPrecificacao({
          ncm,
          cClassTrib: cClassTrib || undefined,
          cstIcms: orig.cstIcmsOrigem,
          csosn: orig.csosnOrigem,
          temSt: sujeitoSt,
          ano: cenario.ano,
          regime: cenario.regime,
          ufOrigem: cenario.ufOrigem,
          ufDestino: cenario.ufDestino,
          rbt12: cenario.rbt12 ?? 360000,
          dadosReforma: params.reforma,
          marco: params.marco,
        }).aliquotasAplicadas
      : null;

    let precoFinalUnit = compCusto.custoUnitarioReal;
    let vProdLiqUnit = compCusto.custoUnitarioReal;
    let vIcmsUnit = 0;
    let vPisCofinsUnit = 0;
    let vCbsUnit = 0;
    let vIbsUnit = 0;
    let vIsUnit = 0;
    const alertasItem: string[] = [...(compCusto.alertasFiscais || [])];

    if (params.marco) {
      const pPreco: ParamsPreco = {
        ano: cenario.ano,
        uf: cenario.ufDestino,
        regime: cenario.regime,
        destinoItem: finalidadeParaDestinacao(cenario.finalidade),
        destinacao: finalidadeParaDestinacao(cenario.finalidade),
        rbt12Simples: cenario.rbt12 ?? 360000,
        margemLiquidaPct: cenario.margemAlvoPct ?? 20,
        despesasVariaveisPct: cenario.despesasVariaveisPct ?? 5,
        icmsSaidaPct:
          aliqSugeridaMarco?.icmsVendaPct ?? (sujeitoSt ? 0 : aliqIcmsPct),
        isSaidaPct: aliqIsPct,
        pisCofinsMonofasico: Boolean(orig.pisCofinsMonofasico),
        temSt: sujeitoSt,
        destinatarioContribuinte: destContribuinte,
        dataOperacao: dataFato,
        ...(aliqSugeridaMarco
          ? { overrides: aliqSugeridaMarco }
          : {
              aliquotasOverride: {
                cbs: aliqCbsNominal,
                ibs: aliqIbsNominal,
              },
            }),
      };

      const sim = simular(itemPreco, pPreco, {
        reforma: params.reforma ?? null,
        marco: params.marco,
      });
      precoFinalUnit = sim.preco.precoFinal;
      vProdLiqUnit = sim.preco.vProdLiq;
      vIcmsUnit = sim.preco.vICMS;
      const aliqPisCofinsTotPct =
        (dp?.aliquotasVigentes.pisCofinsOuSimples.aliqPisPct ?? 0) +
        (dp?.aliquotasVigentes.pisCofinsOuSimples.aliqCofinsPct ?? 0);
      vPisCofinsUnit =
        cenario.ano < 2027 && !cenario.regime.startsWith('simples') && !orig.pisCofinsMonofasico
          ? new DecimalHalfEven(sim.preco.vProdLiq).mul(aliqPisCofinsTotPct).dividedBy(100).toDecimalPlaces(2).toNumber()
          : 0;
      vCbsUnit = sim.preco.vCBS;
      vIbsUnit = sim.preco.vIBS;
      vIsUnit = sim.preco.vIS ?? 0;
      alertasItem.push(...sim.alertas);
    } else {
      // Fallback determinístico em DecimalHalfEven quando marco não foi passado
      const custoDec = new DecimalHalfEven(compCusto.custoUnitarioReal);
      const divisorDec = new DecimalHalfEven(1).minus(
        new DecimalHalfEven(cenario.margemAlvoPct ?? 20)
          .plus(cenario.despesasVariaveisPct ?? 5)
          .dividedBy(100)
      );
      const baseLiqDec = divisorDec.gt(0.05)
        ? custoDec.dividedBy(divisorDec).toDecimalPlaces(2)
        : custoDec;
      vProdLiqUnit = baseLiqDec.toNumber();
      vCbsUnit = baseLiqDec.mul(aliqCbsPct).dividedBy(100).toDecimalPlaces(2).toNumber();
      vIbsUnit = baseLiqDec.mul(aliqIbsPct).dividedBy(100).toDecimalPlaces(2).toNumber();
      vIsUnit = baseLiqDec.mul(aliqIsPct).dividedBy(100).toDecimalPlaces(2).toNumber();
      precoFinalUnit = baseLiqDec
        .plus(vCbsUnit)
        .plus(vIbsUnit)
        .plus(vIsUnit)
        .toDecimalPlaces(2)
        .toNumber();
    }

    const splitComp = calcularComparativoSplitPayment({
      vNF: precoFinalUnit,
      cbsValor: vCbsUnit,
      ibsValor: vIbsUnit,
      regime: cenario.regime,
      anoApuracao: cenario.ano,
      quantidade: qtd,
    });

    const usaSplitEfetivo = Boolean(cenario.splitPayment && splitComp.aplicavel);
    const blocoSplitAtivo = usaSplitEfetivo
      ? splitComp.comSplitPayment
      : splitComp.semSplitPayment;

    const custoTotalItem = new DecimalHalfEven(compCusto.custoAquisicaoReal).toDecimalPlaces(2).toNumber();
    const valorTotalItem = new DecimalHalfEven(precoFinalUnit).mul(qtd).toDecimalPlaces(2).toNumber();

    custoTotalDec = custoTotalDec.plus(custoTotalItem);
    valorTotalDec = valorTotalDec.plus(valorTotalItem);
    vCbsTotalDec = vCbsTotalDec.plus(new DecimalHalfEven(vCbsUnit).mul(qtd));
    vIbsTotalDec = vIbsTotalDec.plus(new DecimalHalfEven(vIbsUnit).mul(qtd));
    vIsTotalDec = vIsTotalDec.plus(new DecimalHalfEven(vIsUnit).mul(qtd));
    splitRetidoTotalDec = splitRetidoTotalDec.plus(blocoSplitAtivo.splitRetidoBancarioLote);
    liqNoAtoTotalDec = liqNoAtoTotalDec.plus(blocoSplitAtivo.valorLiquidoRecebidoNoAtoLote);
    saldoGuiaTotalDec = saldoGuiaTotalDec.plus(blocoSplitAtivo.saldoIbsCbsGuiaVencimentoLote);

    const mvaOrigCalc =
      cenario.ufDestino === 'SC' && typeof mvaRes.mvaEfetivaScPct === 'number'
        ? mvaRes.mvaEfetivaScPct
        : mvaRes.mvaOriginalPct ?? dp?.aliquotasVigentes.mvaOriginalPct ?? 0;
    const mvaAjCalc =
      dp?.aliquotasVigentes.mvaAjustadaPct ??
      (ehInter && sujeitoSt && mvaOrigCalc > 0
        ? calcularMvaAjustadaInterestadual({
            mvaOriginalPct: mvaOrigCalc,
            aliqInterPct: dp?.aliquotasVigentes.icmsInterestadualEsperadoPct ?? 12,
            aliqIntraDestinoPct:
              cenario.ufDestino === 'SC'
                ? 17
                : cenario.ufDestino === 'SP'
                  ? 18
                  : dp?.aliquotasVigentes.icmsTotalPrPct ?? 19.5,
            remetenteSimplesNacional: cenario.regime.startsWith('simples'),
          }).mvaAplicadaPct
        : undefined);

    return {
      codigoProduto: orig.codigoProduto,
      descricao: orig.descricao,
      ncm,
      cest,
      cfopSaida,
      cstOuCsosn,
      cBenef,
      cstIpi,
      cstPisCofins,
      cstIbsCbs,
      cClassTrib,
      aliqIcmsPct,
      fecopPct,
      ...(ehInter ? { aliqInterestadualPct: dp?.aliquotasVigentes.icmsInterestadualEsperadoPct ?? aliqIcmsPct } : {}),
      mvaOriginalPct: mvaOrigCalc,
      ...(mvaAjCalc !== undefined ? { mvaAjustadaPct: mvaAjCalc } : {}),
      aliqPisPct: dp?.aliquotasVigentes.pisCofinsOuSimples.aliqPisPct ?? 0,
      aliqCofinsPct: dp?.aliquotasVigentes.pisCofinsOuSimples.aliqCofinsPct ?? 0,
      aliqCbsPct,
      aliqIbsPct,
      aliqIsPct,
      sujeitoSt,
      sujeitoIs: aliqIsPct > 0,
      quantidade: qtd,
      custoUnitarioReal: compCusto.custoUnitarioReal,
      custoTotalReal: custoTotalItem,
      precoFinalUnit,
      vProdLiqUnit,
      valorTotalItem,
      vIcmsUnit,
      vPisCofinsUnit,
      vCbsUnit,
      vIbsUnit,
      vIsUnit,
      splitPaymentAplicavel: splitComp.aplicavel,
      splitPaymentAtivoNoCenario: usaSplitEfetivo,
      splitRetidoUnit: blocoSplitAtivo.splitRetidoBancarioUnit,
      valorLiquidoRecebidoNoAtoUnit: blocoSplitAtivo.valorLiquidoRecebidoNoAtoUnit,
      saldoGuiaVencimentoUnit: blocoSplitAtivo.saldoIbsCbsGuiaVencimentoUnit,
      comSplit: splitComp.comSplitPayment,
      semSplit: splitComp.semSplitPayment,
      alertas: alertasItem,
    };
  });

  const kpis = calcularResumoKpisDePara(relatorioDePara.itens);
  const { resumoAlteracao } = aplicarCenarioSimulacao(cenario, {});

  return {
    cenario: {
      ...cenario,
      regime: normalizarRegimeSimulacao(regimeParamAdapter === 'simples' && cenario.regime === 'simples_hibrido' ? 'simples_hibrido' : cenario.regime),
    },
    resumoAlteracao,
    relatorioDePara: {
      ...relatorioDePara,
      resumoKpis: {
        ...relatorioDePara.resumoKpis,
        ...kpis,
        total: kpis.totalItens,
        conforme: kpis.conformes,
        bloqueante: kpis.bloqueantes,
        alerta: kpis.alertas,
        pendenciaCobertura: kpis.pendenciasCobertura,
      },
    },
    itens: itensRecalculados,
    kpis,
    totais: {
      custoTotalReal: custoTotalDec.toDecimalPlaces(2).toNumber(),
      valorTotalItens: valorTotalDec.toDecimalPlaces(2).toNumber(),
      vCbsTotal: vCbsTotalDec.toDecimalPlaces(2).toNumber(),
      vIbsTotal: vIbsTotalDec.toDecimalPlaces(2).toNumber(),
      vIsTotal: vIsTotalDec.toDecimalPlaces(2).toNumber(),
      splitRetidoTotal: splitRetidoTotalDec.toDecimalPlaces(2).toNumber(),
      valorLiquidoRecebidoNoAtoTotal: liqNoAtoTotalDec.toDecimalPlaces(2).toNumber(),
      saldoGuiaVencimentoTotal: saldoGuiaTotalDec.toDecimalPlaces(2).toNumber(),
    },
  };
}
