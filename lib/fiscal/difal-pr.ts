/**
 * Motor Consolidado de Apuração de DIFAL de Entrada Interestadual no Paraná (RICMS/PR)
 * Demonstrativo Produto a Produto, Somatório, Base Dupla, FECOP e Prazo Legal de Recolhimento.
 *
 * Fundamentação:
 * - RICMS/PR (Decreto Estadual nº 7.871/2017): Art. 3º, Art. 8º § 12, Art. 74 XIX e § 16 II, Art. 542 e Art. 545
 * - NPF nº 052/2018 (CRE/SEFA-PR): Registros E310, E316 e códigos PR239999 / PR259999
 * - Lei Estadual nº 11.580/1996 (Art. 14-A FECOP) e Decretos PR nº 6.048/2024 e nº 12.828/2026
 * - Consulta de Contribuinte SEFA/PR nº 48/2026 (Transição IBS/CBS/IS na BC do ICMS)
 */

import { resolverAliquotaPrBitemporal } from '../engine/matriz-icms-pr';
import {
  apurarDifalEntradaPR,
  consolidarDifalNfeEntrada,
  consultarFormaRecolhimentoPr,
  normalizarDataIsoEstrita,
  normalizarDestinacaoDifalPR,
  prorrogarProximoDiaUtil,
} from '../engine/difal-pr';
import { DecimalHalfEven } from '../math/decimal-fiscal';
import { resolverCfopEntradaEscrituracao } from '../cfop-resolver';
import type {
  DiagnosticoDifalEntrada,
  FormaRecolhimentoPr,
  OrigemDataPrazoPr,
  ResumoDifalNfeEntrada,
  StatusRetencaoStOrigem,
  StatusStBinomioPr,
  TributoArrecadacaoPr,
} from '../types/motor-tributario';

export { consultarFormaRecolhimentoPr, prorrogarProximoDiaUtil };

export type PerfilContribuinteDifalPR = 'inscrito_normal' | 'simples_nacional' | 'nao_inscrito';

export type DestinacaoItemDifalPR =
  | 'uso_consumo'
  | 'ativo_imobilizado'
  | 'comercializacao'
  | 'industrializacao';

export interface EntradaItemDifalPR {
  nItem?: number;
  cProd?: string;
  xProd?: string;
  ncm: string;
  cest?: string;
  cfop?: string;
  cstIcms?: string;
  csosn?: string;
  origemMercadoria?: string | number;
  destinacao?: DestinacaoItemDifalPR;
  crtEmitente?: '1' | '2' | '3' | '4' | number;
  crtDestinatario?: '1' | '2' | '3' | '4' | number;
  inscritoEstadualPR?: boolean;
  ufEmitente: string;
  ufDestinatario?: string;
  dataFatoGerador: string; // YYYY-MM-DD ou ISO
  dataEntradaFisicaPR?: string; // YYYY-MM-DD ou DD/MM/YYYY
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
  temStAnterior?: boolean;
  sujeitoStInternaPr?: boolean;
  incluirIbsCbsBcIcms?: boolean;
  aplicarDiferimentoParcialArt16?: boolean;
  aplicarCarga12Art16SN?: boolean;
  vIbs?: number;
  vCbs?: number;
  vIs?: number;
  aliqIntraPrOverridePct?: number;
  fecopOverridePct?: number;
  nFci?: string;
  infAdFisco?: string;
  mvaOriginalOverridePct?: number;
  mvaEstimadaPendenteConfirmacaoOverride?: boolean;
  dataReferenciaPrazo?: string;
}

export interface ItemDemonstrativoDifalPR {
  nItem: number;
  cProd: string;
  xProd: string;
  NCM: string;
  cest?: string;
  CFOP: string;
  /** CFOP de escrituração de entrada derivado (ex.: 6101 → 2102, 6403 → 2403). */
  cfopEntrada?: string;
  cstIcms?: string;
  csosn?: string;
  destinacao: DestinacaoItemDifalPR;
  modalidade?: DiagnosticoDifalEntrada['modalidade'];
  statusSt?: StatusStBinomioPr;
  statusRetencaoOrigem?: StatusRetencaoStOrigem;
  valorStEsperadoOrigem?: number;
  valorStRetidoXml?: number;
  diferencaStOrigem?: number;
  valorComplementoStEntrada?: number;
  formaRecolhimento?: FormaRecolhimentoPr;
  origemDataPrazo?: OrigemDataPrazoPr;
  dataBasePrazo?: string;
  competenciaApuracao?: string;
  vencimentoDestda?: string;
  cestDivergente?: boolean;
  mvaEstimadaPendenteConfirmacao?: boolean;
  valorRiscoStEstimado?: number;
  protocoloRevogado?: string;
  segmentosConflitantes?: string[];
  stRetidaIndevidamente?: boolean;
  statusRotulo?: string;
  vOperacao: number;
  aliqInter: number;
  aliqIntraPR: number;
  aliqInternaEfetiva?: number;
  diferimentoParcialAplicado?: boolean;
  parcelaIbsCbsBcIcms?: number;
  fecop: number;
  baseDupla: number;
  baseCalculoTributo?: number;
  mvaOriginalPct?: number;
  mvaAjustadaPct?: number;
  mvaAplicadaTipo?: 'ORIGINAL' | 'AJUSTADA' | null;
  baseOperacaoSt?: number;
  baseCalculoSt?: number;
  valorIcmsStEntrada?: number;
  cestAplicadoAnexoIX?: string;
  regraMvaFundamento?: string;
  valorDifalPrincipal: number;
  valorAntecipacaoArt16?: number;
  valorFecop: number;
  valorDifalTotal: number;
  valorTotalEstadual?: number;
  efeitoCaixaLiquido?: number;
  guiaRecolhimento?: string;
  vencimento?: string;
  exigeRecolhimento: boolean;
  fundamento: string;
  motivoDispensa?: string;
  codigosEfd: string[];
  parcelaMensalCiap?: number;
  memoriaCalculo: string[];
  alertas: string[];
}

export interface PrazoRecolhimentoDifalPR {
  dataFatoGerador: string;
  dataVencimento: string; // YYYY-MM-DD ou 'ANTES_DA_SAIDA' ou ''
  dataVencimentoFormatada: string;
  origemDataPrazo?: OrigemDataPrazoPr;
  dataBasePrazo?: string;
  competenciaApuracao?: string;
  vencimentoDestda?: string;
  prorrogadoDiaUtil?: boolean;
  alertaDataEntrada?: string;
  formaRecolhimento?: FormaRecolhimentoPr;
  statusPrazo?: 'EM_ABERTO' | 'EM_ATRASO' | 'NAO_APLICAVEL';
  baseLegalAtraso?: string;
  regraPrazo: string;
  guia: 'GR-PR' | 'DeSTDA/GR-PR' | 'GNRE' | 'CONTA_GRAFICA_EFD' | 'DISPENSADO';
  codigoReceita: string;
  codigosEfd: string[];
  fundamentoLegal: string;
}

export interface SomatorioDifalPR {
  totalBaseDifal: number;
  totalBaseAntecipacaoArt16?: number;
  totalBaseStEntrada?: number;
  totalBaseCalculo?: number;
  totalDifalPrincipal: number;
  totalAntecipacaoArt16?: number;
  totalIcmsStEntrada?: number;
  totalComplementoStEntrada?: number;
  totalStRetidoXml?: number;
  totalStRetidoConforme?: number;
  totalDebitoEstadual?: number;
  formasRecolhimentoResumo?: FormaRecolhimentoPr[];
  totalValorRiscoStEstimado?: number;
  totalFecop: number;
  totalDifalGeral: number;
  totalEfeitoCaixaLiquido?: number;
  qtdItensTributados: number;
  qtdItensDifalConsumoAtivo?: number;
  qtdItensAntecipacaoArt16?: number;
  qtdItensStEntradaArt11?: number;
  qtdItensComplementoStOrigem?: number;
  qtdItensPendenteConferenciaSt?: number;
  qtdItensDispensados?: number;
  qtdItensAnalisados: number;
}

export interface DemonstrativoConsolidadoDifalPR {
  chaveNota?: string;
  numeroNota?: string;
  dataEmissao: string;
  ufEmitente: string;
  ufDestinatario: string;
  operacaoInterestadual: boolean;
  perfilContribuinte: PerfilContribuinteDifalPR;
  exigeRecolhimento: boolean;
  itens: ItemDemonstrativoDifalPR[];
  somatorio: SomatorioDifalPR;
  prazoRecolhimento: PrazoRecolhimentoDifalPR;
  alertas: string[];
  parametrosAplicados?: Record<string, unknown>;
}

export interface SomatorioMultiplasNotasDifalPR extends SomatorioDifalPR {
  qtdNotas: number;
  qtdNotasComDifal: number;
}

export interface OpcoesDemonstrativoDifalPR {
  perfilContribuinte?: PerfilContribuinteDifalPR;
  crtDestinatario?: '1' | '2' | '3' | '4' | number;
  inscritoEstadualPR?: boolean;
  destinacaoPadrao?: DestinacaoItemDifalPR;
  destinacaoPorItem?: Record<string | number, DestinacaoItemDifalPR>;
  incluirIbsCbsBcIcms?: boolean;
  aplicarDiferimentoParcialArt16?: boolean;
  aplicarCarga12Art16SN?: boolean;
  dataReferenciaPrazo?: string;
  dataEntradaFisicaPR?: string;
}

function normalizarDataIso(dataRaw?: string): string {
  if (!dataRaw) return new Date().toISOString().slice(0, 10);
  const str = String(dataRaw).trim();
  const matchBr = str.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (matchBr) return `${matchBr[3]}-${matchBr[2]}-${matchBr[1]}`;
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  const dt = new Date(str);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function adicionarMesesDiaFixo(dataIso: string, meses: number, diaFixo: number): { iso: string; br: string } {
  const clean = normalizarDataIso(dataIso);
  const [anoStr, mesStr] = clean.split('-');
  const anoBase = parseInt(anoStr, 10);
  const mesBaseIndex = parseInt(mesStr, 10) - 1; // 0..11

  const totalMeses = anoBase * 12 + mesBaseIndex + meses;
  const anoAlvo = Math.floor(totalMeses / 12);
  const mesAlvoIndex = totalMeses % 12; // 0..11
  const ultimoDiaMes = new Date(Date.UTC(anoAlvo, mesAlvoIndex + 1, 0)).getUTCDate();
  const diaAlvo = Math.min(diaFixo, ultimoDiaMes);

  const mm = String(mesAlvoIndex + 1).padStart(2, '0');
  const dd = String(diaAlvo).padStart(2, '0');
  return {
    iso: `${anoAlvo}-${mm}-${dd}`,
    br: `${dd}/${mm}/${anoAlvo}`,
  };
}

export function inferirDestinacaoPorCfop(
  cfopRaw?: string,
  fallback: DestinacaoItemDifalPR = 'comercializacao'
): DestinacaoItemDifalPR {
  const cfop = String(cfopRaw || '').replace(/\D/g, '');
  if (cfop.endsWith('556') || cfop.endsWith('407')) return 'uso_consumo';
  if (cfop.endsWith('551') || cfop.endsWith('406')) return 'ativo_imobilizado';
  return fallback;
}

export function resolverPerfilContribuinteDifalPR(opcoes?: OpcoesDemonstrativoDifalPR): PerfilContribuinteDifalPR {
  if (opcoes?.perfilContribuinte) return opcoes.perfilContribuinte;
  if (opcoes?.inscritoEstadualPR === false) return 'nao_inscrito';
  const crt = Number(opcoes?.crtDestinatario ?? 3);
  // CRT 2 (Simples Nacional com excesso de sublimite) recolhe ICMS no Regime Normal (Art. 20 LC 123/06)
  if (crt === 1 || crt === 4) return 'simples_nacional';
  return 'inscrito_normal';
}

/**
 * Determina o prazo legal de recolhimento e a guia/código de receita aplicável no Paraná.
 */
export function calcularPrazoRecolhimentoDifalPR(
  dataNfeISO: string,
  perfil: PerfilContribuinteDifalPR,
  exigeRecolhimento = true,
  contextoObrigacao?: {
    temDifalConsumoAtivo?: boolean;
    temAntecipacaoArt16?: boolean;
    temStAnexoIx?: boolean;
    temComplementoStOrigem?: boolean;
    dataReferenciaPrazo?: string;
    dataEntradaFisicaPR?: string;
  }
): PrazoRecolhimentoDifalPR {
  const entradaFisicaValida = normalizarDataIsoEstrita(contextoObrigacao?.dataEntradaFisicaPR);
  const temEntradaFisica = Boolean(entradaFisicaValida);
  const dataBase = entradaFisicaValida ?? normalizarDataIso(dataNfeISO);
  const origemDataPrazo: OrigemDataPrazoPr = temEntradaFisica
    ? 'DATA_ENTRADA_FISICA_INFORMADA'
    : 'ESTIMADA_POR_DHEMI_CONFIRMAR_ENTRADA';
  const [anoRef, mesRef, diaRef] = dataBase.split('-');
  const competenciaApuracao = `${mesRef}/${anoRef}`;
  const alertaDataEntrada =
    !temEntradaFisica && parseInt(diaRef, 10) >= 25
      ? `[DATA_ENTRADA_NAO_INFORMADA_VIRADA_MES] Data de entrada física no PR não informada; prazo estimado pela emissão (${diaRef}/${mesRef}/${anoRef}). Em notas emitidas a partir do dia 25, confirme a entrada física para evitar erro de competência, DeSTDA e vencimento (Art. 74, § 16, II RICMS/PR).`
      : undefined;
  const crtForma = perfil === 'simples_nacional' ? 1 : 3;
  const tributoPrincipal: TributoArrecadacaoPr = contextoObrigacao?.temStAnexoIx
    ? 'ICMS_ST_ENTRADA_ART11'
    : contextoObrigacao?.temComplementoStOrigem
    ? 'ICMS_ST_COMPLEMENTO_ORIGEM'
    : contextoObrigacao?.temAntecipacaoArt16 && !contextoObrigacao?.temDifalConsumoAtivo
    ? 'ANTECIPACAO_ART16_4PCT'
    : 'DIFAL_BASE_DUPLA_USO_ATIVO';
  const formaRecolhimento =
    perfil === 'nao_inscrito' ? undefined : consultarFormaRecolhimentoPr(tributoPrincipal, crtForma);

  const dataRefComparacao = normalizarDataIso(contextoObrigacao?.dataReferenciaPrazo);
  const calcularStatusPrazo = (vencIso: string): 'EM_ABERTO' | 'EM_ATRASO' | 'NAO_APLICAVEL' => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vencIso)) return 'NAO_APLICAVEL';
    return dataRefComparacao > vencIso ? 'EM_ATRASO' : 'EM_ABERTO';
  };
  const baseLegalAtraso =
    'Lei Estadual PR nº 11.580/1996, Arts. 55 (multa moratória/de ofício) e 77 (juros e atualização monetária).';

  if (!exigeRecolhimento) {
    return {
      dataFatoGerador: dataBase,
      dataVencimento: '',
      dataVencimentoFormatada: 'Sem recolhimento devido',
      origemDataPrazo,
      dataBasePrazo: dataBase,
      competenciaApuracao,
      statusPrazo: 'NAO_APLICAVEL',
      regraPrazo: 'Operação dispensada de DIFAL e Antecipação na entrada',
      guia: 'DISPENSADO',
      codigoReceita: 'N/A',
      codigosEfd: [],
      fundamentoLegal: 'RICMS/PR (Decreto nº 7.871/2017) — hipótese não sujeita ao diferencial de alíquotas ou antecipação Art. 16.',
    };
  }

  if (perfil === 'nao_inscrito') {
    return {
      dataFatoGerador: dataBase,
      dataVencimento: 'ANTES_DA_SAIDA',
      dataVencimentoFormatada: 'Antes da saída da mercadoria',
      origemDataPrazo,
      dataBasePrazo: dataBase,
      competenciaApuracao,
      statusPrazo: 'NAO_APLICAVEL',
      baseLegalAtraso,
      regraPrazo: 'Recolhimento antecipado por operação (acompanha o trânsito fiscal)',
      guia: 'GNRE',
      codigoReceita: 'GNRE 10010-2',
      codigosEfd: ['GNRE'],
      fundamentoLegal: 'RICMS/PR Art. 542 — contribuinte/destinatário sem inscrição estadual ativa no CAD/ICMS-PR.',
    };
  }

  if (perfil === 'simples_nacional') {
    const vencBruto = adicionarMesesDiaFixo(dataBase, 2, 3);
    const vencAjustado = temEntradaFisica ? prorrogarProximoDiaUtil(vencBruto.iso) : { ...vencBruto, prorrogado: false };
    const destdaBruto = adicionarMesesDiaFixo(dataBase, 1, 28);
    const vencDestda = prorrogarProximoDiaUtil(destdaBruto.iso).br;
    const dataBaseBr = `${diaRef}/${mesRef}/${anoRef}`;
    const incluiArt16 = Boolean(contextoObrigacao?.temAntecipacaoArt16);
    const incluiSt = Boolean(contextoObrigacao?.temStAnexoIx || contextoObrigacao?.temComplementoStOrigem);
    const semDifal = contextoObrigacao?.temDifalConsumoAtivo === false;
    return {
      dataFatoGerador: dataBase,
      dataVencimento: vencAjustado.iso,
      dataVencimentoFormatada: vencAjustado.br,
      origemDataPrazo,
      dataBasePrazo: dataBase,
      competenciaApuracao,
      vencimentoDestda: vencDestda,
      prorrogadoDiaUtil: vencAjustado.prorrogado,
      ...(alertaDataEntrada ? { alertaDataEntrada } : {}),
      ...(formaRecolhimento ? { formaRecolhimento } : {}),
      statusPrazo: calcularStatusPrazo(vencAjustado.iso),
      baseLegalAtraso,
      regraPrazo: incluiSt && semDifal && !incluiArt16
        ? `DeSTDA / GR-PR até o dia 3 do 2º mês subsequente à entrada (ref. ${dataBaseBr} — Art. 74, § 16, II c/c Art. 16, §§ 4º e 5º e Art. 13 do Anexo XI RICMS/PR, Dec. 11.314/2025)`
        : (incluiArt16 || incluiSt) && semDifal
        ? `DeSTDA / GR-PR até o dia 3 do 2º mês subsequente à entrada (ref. ${dataBaseBr} — Art. 16, §§ 4º e 5º c/c Art. 74, § 16, II e Art. 13 Anexo XI RICMS/PR, Dec. 11.314/2025)`
        : `Até o dia 3 do 2º mês subsequente à entrada (ref. ${dataBaseBr} — Art. 74, § 16, II RICMS/PR c/c Dec. 11.314/2025)`,
      guia: 'DeSTDA/GR-PR',
      codigoReceita: 'DeSTDA / GR-PR',
      codigosEfd: ['DeSTDA', 'GR-PR'],
      fundamentoLegal: incluiArt16 || incluiSt
        ? 'RICMS/PR Art. 16, §§ 4º e 5º c/c Art. 74, § 16, II, Art. 13 do Anexo XI, Decreto PR nº 11.314/2025; LC nº 123/2006 Art. 13, § 1º, XIII, "a", "g" e "h" e Art. 18, § 4º-A, I — apuração para optantes pelo Simples Nacional.'
        : 'RICMS/PR Art. 74, § 16, II c/c Decreto PR nº 11.314/2025 e Art. 545; LC nº 123/2006 Art. 13, § 1º, XIII, "a", "g" e "h" e Art. 18, § 4º-A, I — apuração para optantes pelo Simples Nacional.',
    };
  }

  if (
    contextoObrigacao?.temAntecipacaoArt16 &&
    !contextoObrigacao?.temDifalConsumoAtivo &&
    !contextoObrigacao?.temStAnexoIx &&
    !contextoObrigacao?.temComplementoStOrigem
  ) {
    const vencBruto = adicionarMesesDiaFixo(dataBase, 1, 12);
    const venc = temEntradaFisica ? prorrogarProximoDiaUtil(vencBruto.iso) : { ...vencBruto, prorrogado: false };
    return {
      dataFatoGerador: dataBase,
      dataVencimento: venc.iso,
      dataVencimentoFormatada: venc.br,
      origemDataPrazo,
      dataBasePrazo: dataBase,
      competenciaApuracao,
      prorrogadoDiaUtil: venc.prorrogado,
      ...(alertaDataEntrada ? { alertaDataEntrada } : {}),
      ...(formaRecolhimento ? { formaRecolhimento } : {}),
      statusPrazo: calcularStatusPrazo(venc.iso),
      baseLegalAtraso,
      regraPrazo: 'Conta gráfica na EFD ICMS/IPI (Art. 16, §§ 2º e 3º RICMS/PR — débito e crédito simultâneos)',
      guia: 'CONTA_GRAFICA_EFD',
      codigoReceita: 'E111 / Conta Gráfica EFD',
      codigosEfd: ['E111'],
      fundamentoLegal: 'RICMS/PR Art. 16, §§ 2º e 3º — lançamento a débito e crédito concomitante na EFD ICMS/IPI.',
    };
  }

  if (
    (contextoObrigacao?.temStAnexoIx || contextoObrigacao?.temComplementoStOrigem) &&
    !contextoObrigacao?.temDifalConsumoAtivo &&
    !contextoObrigacao?.temAntecipacaoArt16
  ) {
    const vencBruto = adicionarMesesDiaFixo(dataBase, 1, 12);
    const venc = temEntradaFisica ? prorrogarProximoDiaUtil(vencBruto.iso) : { ...vencBruto, prorrogado: false };
    return {
      dataFatoGerador: dataBase,
      dataVencimento: venc.iso,
      dataVencimentoFormatada: venc.br,
      origemDataPrazo,
      dataBasePrazo: dataBase,
      competenciaApuracao,
      prorrogadoDiaUtil: venc.prorrogado,
      ...(alertaDataEntrada ? { alertaDataEntrada } : {}),
      ...(formaRecolhimento ? { formaRecolhimento } : {}),
      statusPrazo: calcularStatusPrazo(venc.iso),
      baseLegalAtraso,
      regraPrazo: 'Recolhimento de ICMS-ST na entrada via GR-PR (Art. 11 do Anexo IX c/c Art. 74 RICMS/PR)',
      guia: 'GR-PR',
      codigoReceita: formaRecolhimento?.statusCodigoReceita ?? 'CONFERIR_PORTAL_SEFA_PR',
      codigosEfd: ['E210', 'E250'],
      fundamentoLegal: 'RICMS/PR Art. 11 do Anexo IX c/c Art. 74 — ICMS-ST na entrada para contribuinte do Regime Normal.',
    };
  }

  // Contribuinte inscrito no Regime Normal (inclusive CRT 2 Sublimite)
  const vencBruto = adicionarMesesDiaFixo(dataBase, 1, 12);
  const venc = temEntradaFisica ? prorrogarProximoDiaUtil(vencBruto.iso) : { ...vencBruto, prorrogado: false };
  return {
    dataFatoGerador: dataBase,
    dataVencimento: venc.iso,
    dataVencimentoFormatada: venc.br,
    origemDataPrazo,
    dataBasePrazo: dataBase,
    competenciaApuracao,
    prorrogadoDiaUtil: venc.prorrogado,
    ...(alertaDataEntrada ? { alertaDataEntrada } : {}),
    ...(formaRecolhimento ? { formaRecolhimento } : {}),
    statusPrazo: calcularStatusPrazo(venc.iso),
    baseLegalAtraso,
    regraPrazo: 'Até o dia 12 do mês subsequente ao fato gerador',
    guia: 'GR-PR',
    codigoReceita: formaRecolhimento?.statusCodigoReceita ?? 'CONFERIR_PORTAL_SEFA_PR',
    codigosEfd: ['E111', 'Bloco G', 'PR020021'],
    fundamentoLegal: 'RICMS/PR Art. 74, XIX (EFD ICMS/IPI Reg. E111 / Bloco G PR020021 para ativo imobilizado).',
  };
}

function converterDiagnosticoParaItemDemonstrativo(params: {
  nItem: number;
  cProd: string;
  xProd: string;
  ncm: string;
  cest?: string;
  cfop: string;
  cstIcms?: string;
  csosn?: string;
  destinacao: DestinacaoItemDifalPR;
  aliqInter: number;
  aliqIntraPR: number;
  fecop: number;
  vOperacaoFallback: number;
  crtDestinatario: number;
  finNFe?: string | number;
  naturezaOperacao?: string;
  diag: DiagnosticoDifalEntrada;
}): ItemDemonstrativoDifalPR {
  const {
    nItem,
    cProd,
    xProd,
    ncm,
    cest,
    cfop,
    cstIcms,
    csosn,
    destinacao,
    aliqInter,
    aliqIntraPR,
    fecop,
    vOperacaoFallback,
    crtDestinatario,
    finNFe,
    naturezaOperacao,
    diag,
  } = params;

  const ehDifalConsumoAtivo =
    diag.modalidade === 'DIFAL_USO_CONSUMO' || diag.modalidade === 'DIFAL_ATIVO_IMOBILIZADO';
  const ehAntec16 = diag.modalidade === 'ANTECIPACAO_4_PCT_ART16';
  const ehComplementoSt = diag.statusRetencaoOrigem === 'RETENCAO_ORIGEM_A_MENOR';
  const ehStAnexoIx =
    !ehComplementoSt &&
    (diag.modalidade === 'ICMS_ST_ENTRADA_ANEXO_IX' || diag.modalidade === 'ICMS_ST_ENTRADA_ART11');

  const valorDifalPrincipal = ehDifalConsumoAtivo
    ? Number(diag.valorDifalConsumoAtivo ?? diag.valorDebitoDifal ?? 0)
    : 0;
  const valorAntecipacaoArt16 = ehAntec16
    ? Number(diag.valorAntecipacaoArt16 ?? diag.valorDebitoDifal ?? 0)
    : 0;
  const valorIcmsStEntrada = ehStAnexoIx
    ? Number(diag.valorIcmsStEntrada ?? 0)
    : 0;
  const valorComplementoStEntrada = ehComplementoSt
    ? Number(diag.valorComplementoStEntrada ?? 0)
    : 0;
  const valorFecop = Number(diag.valorDebitoFecop ?? 0);
  const valorTotalEstadual = new DecimalHalfEven(valorDifalPrincipal)
    .plus(valorAntecipacaoArt16)
    .plus(valorIcmsStEntrada)
    .plus(valorComplementoStEntrada)
    .plus(valorFecop)
    .toDecimalPlaces(2)
    .toNumber();

  const exigeRecolhimento = Boolean(diag.exigeRecolhimento);
  const baseDupla = ehDifalConsumoAtivo && exigeRecolhimento ? (diag.baseCalculoDifal ?? 0) : 0;
  const vOperacao = diag.baseCalculoOperacao ?? vOperacaoFallback;
  const baseCalculoTributo = ehDifalConsumoAtivo
    ? baseDupla
    : ehStAnexoIx || ehComplementoSt
    ? (diag.baseCalculoSt ?? vOperacao)
    : ehAntec16
    ? vOperacao
    : 0;

  const statusRotulo =
    diag.statusRotulo ||
    (exigeRecolhimento
      ? ehAntec16
        ? 'Antecipação Art. 16'
        : ehStAnexoIx
        ? 'ICMS-ST Entrada (Anexo IX)'
        : 'DIFAL Base Dupla'
      : 'Dispensado');

  const motivoDispensa = exigeRecolhimento
    ? undefined
    : diag.motivoDispensa || diag.memoriaCalculo?.[0] || diag.fundamentacaoLegal;

  const codigosEfdItem = !exigeRecolhimento
    ? []
    : diag.guiaRecolhimento === 'GNRE'
    ? ['GNRE']
    : crtDestinatario === 1 || crtDestinatario === 4
    ? ['DeSTDA', 'GR-PR']
    : destinacao === 'ativo_imobilizado' && diag.ciapBlocoG
    ? ['Bloco G', 'PR020021']
    : ehStAnexoIx || ehComplementoSt
    ? ['E210', 'E250']
    : ['E111'];

  const memoriaCalculo =
    diag.memoriaCalculo && diag.memoriaCalculo.length > 0
      ? diag.memoriaCalculo
      : [motivoDispensa || diag.fundamentacaoLegal];

  return {
    nItem,
    cProd,
    xProd,
    NCM: ncm,
    ...(cest ? { cest } : {}),
    CFOP: cfop,
    ...(() => {
      const csosnNorm = csosn ? String(csosn).padStart(3, '0') : '';
      const ehStDoc =
        ehStAnexoIx ||
        ['10', '30', '60', '70'].includes(String(cstIcms ?? '').slice(-2)) ||
        ['201', '202', '203', '500'].includes(csosnNorm);
      const cfopEnt = /^[56]\d{3}$/.test(cfop)
        ? resolverCfopEntradaEscrituracao({
            cfopEmitente: cfop,
            destinacao,
            finNFe: finNFe ?? (/devolu[cç][aã]o/i.test(String(naturezaOperacao ?? '')) ? '4' : '1'),
            temSt: ehStDoc,
          })
        : undefined;
      return cfopEnt ? { cfopEntrada: cfopEnt } : {};
    })(),
    cstIcms: diag.cstIcms ?? (cstIcms ? String(cstIcms).padStart(2, '0') : undefined),
    csosn: diag.csosn ?? (csosn ? String(csosn).padStart(3, '0') : undefined),
    destinacao,
    modalidade: diag.modalidade,
    ...(diag.statusSt ? { statusSt: diag.statusSt } : {}),
    ...(diag.statusRetencaoOrigem ? { statusRetencaoOrigem: diag.statusRetencaoOrigem } : {}),
    ...(diag.valorStEsperadoOrigem !== undefined ? { valorStEsperadoOrigem: diag.valorStEsperadoOrigem } : {}),
    ...(diag.valorStRetidoXml !== undefined ? { valorStRetidoXml: diag.valorStRetidoXml } : {}),
    ...(diag.diferencaStOrigem !== undefined ? { diferencaStOrigem: diag.diferencaStOrigem } : {}),
    ...(diag.valorComplementoStEntrada !== undefined ? { valorComplementoStEntrada: diag.valorComplementoStEntrada } : {}),
    ...(diag.formaRecolhimento ? { formaRecolhimento: diag.formaRecolhimento } : {}),
    ...(diag.origemDataPrazo ? { origemDataPrazo: diag.origemDataPrazo } : {}),
    ...(diag.dataBasePrazo ? { dataBasePrazo: diag.dataBasePrazo } : {}),
    ...(diag.competenciaApuracao ? { competenciaApuracao: diag.competenciaApuracao } : {}),
    ...(diag.vencimentoDestda ? { vencimentoDestda: diag.vencimentoDestda } : {}),
    ...(diag.cestDivergente !== undefined ? { cestDivergente: diag.cestDivergente } : {}),
    ...(diag.mvaEstimadaPendenteConfirmacao !== undefined
      ? { mvaEstimadaPendenteConfirmacao: diag.mvaEstimadaPendenteConfirmacao }
      : {}),
    ...(diag.valorRiscoStEstimado !== undefined
      ? { valorRiscoStEstimado: diag.valorRiscoStEstimado }
      : {}),
    ...(diag.protocoloRevogado ? { protocoloRevogado: diag.protocoloRevogado } : {}),
    ...(diag.segmentosConflitantes ? { segmentosConflitantes: diag.segmentosConflitantes } : {}),
    ...(diag.stRetidaIndevidamente !== undefined
      ? { stRetidaIndevidamente: diag.stRetidaIndevidamente }
      : {}),
    statusRotulo,
    vOperacao,
    aliqInter: diag.aliquotaOrigem ?? aliqInter,
    aliqIntraPR,
    aliqInternaEfetiva: diag.aliquotaInternaEfetiva ?? aliqIntraPR,
    diferimentoParcialAplicado: diag.diferimentoParcialAplicado,
    parcelaIbsCbsBcIcms: diag.parcelaIbsCbsBcIcms ?? 0,
    fecop: diag.aliquotaFecop ?? fecop,
    baseDupla,
    baseCalculoTributo,
    ...(diag.mvaOriginalPct !== undefined ? { mvaOriginalPct: diag.mvaOriginalPct } : {}),
    ...(diag.mvaAjustadaPct !== undefined ? { mvaAjustadaPct: diag.mvaAjustadaPct } : {}),
    ...(diag.mvaAplicadaTipo !== undefined ? { mvaAplicadaTipo: diag.mvaAplicadaTipo } : {}),
    ...(diag.baseOperacaoSt !== undefined ? { baseOperacaoSt: diag.baseOperacaoSt } : {}),
    ...(diag.baseCalculoSt !== undefined ? { baseCalculoSt: diag.baseCalculoSt } : {}),
    valorIcmsStEntrada,
    ...(diag.cestAplicadoAnexoIX ? { cestAplicadoAnexoIX: diag.cestAplicadoAnexoIX } : {}),
    ...(diag.regraMvaFundamento ? { regraMvaFundamento: diag.regraMvaFundamento } : {}),
    valorDifalPrincipal,
    valorAntecipacaoArt16,
    valorFecop,
    valorDifalTotal: valorTotalEstadual,
    valorTotalEstadual,
    efeitoCaixaLiquido: diag.efeitoCaixaLiquido ?? 0,
    guiaRecolhimento: diag.guiaRecolhimento,
    vencimento: diag.vencimento,
    exigeRecolhimento,
    fundamento: diag.fundamentacaoLegal,
    ...(motivoDispensa ? { motivoDispensa } : {}),
    codigosEfd: codigosEfdItem,
    ...(diag.parcelaMensalCiap !== undefined ? { parcelaMensalCiap: diag.parcelaMensalCiap } : {}),
    memoriaCalculo,
    alertas: diag.alertasAuditoria || [],
  };
}

/**
 * Calcula o demonstrativo unitário do DIFAL/Antecipação PR para um item,
 * delegando 100% da engrenagem tributária ao núcleo canônico `apurarDifalEntradaPR`.
 */
export function calcularDifalItemEntradaPR(input: EntradaItemDifalPR): ItemDemonstrativoDifalPR {
  const nItem = input.nItem ?? 1;
  const cProd = input.cProd || String(nItem);
  const xProd = input.xProd || `Item ${nItem}`;
  const ncm = String(input.ncm || '').replace(/\D/g, '');
  const cfop = String(input.cfop || '').replace(/\D/g, '');
  const ufE = String(input.ufEmitente || '').trim().toUpperCase();
  const ufD = String(input.ufDestinatario || 'PR').trim().toUpperCase();
  const data = normalizarDataIso(input.dataFatoGerador);

  const destNormRes = normalizarDestinacaoDifalPR(
    input.destinacao,
    cfop,
    'comercializacao'
  );
  const destinacao: DestinacaoItemDifalPR = destNormRes.destinacao;

  const dadosPr = resolverAliquotaPrBitemporal(ncm, data);
  const aliqIntraPR = input.aliqIntraPrOverridePct ?? dadosPr.aliquotaIcmsPct;
  const fecop = input.fecopOverridePct ?? dadosPr.aliquotaFecopPct;
  const numFinito = (v: unknown): number => {
    const n = Number(v ?? 0);
    return Number.isFinite(n) ? n : 0;
  };
  const origNum = numFinito(input.origemMercadoria);
  const ehGasNatural = ncm.startsWith('2711');
  const aliqInterRawIn =
    input.pIcmsOrigemPct !== undefined ? Number(input.pIcmsOrigemPct) : undefined;
  const aliqInterPassada =
    aliqInterRawIn !== undefined && Number.isFinite(aliqInterRawIn)
      ? aliqInterRawIn
      : undefined;
  const aliqInter =
    aliqInterPassada !== undefined
      ? aliqInterPassada
      : [1, 2, 3, 8].includes(origNum) && !ehGasNatural
      ? 4.0
      : 12.0;

  const vProd = numFinito(input.vProd);
  const vFrete = numFinito(input.vFrete);
  const vSeg = numFinito(input.vSeg);
  const vDesc = numFinito(input.vDesc);
  const vOutro = numFinito(input.vOutro);
  const vIpi = numFinito(input.vIpi);
  const ano = parseInt(data.slice(0, 4), 10) || 2026;
  const incluirIva = input.incluirIbsCbsBcIcms ?? (ano >= 2027);
  const parcelaIva = incluirIva
    ? DecimalHalfEven.max(
        0,
        new DecimalHalfEven(numFinito(input.vIbs))
          .plus(numFinito(input.vCbs))
          .plus(numFinito(input.vIs))
      )
        .toDecimalPlaces(2)
        .toNumber()
    : 0;
  const ipiOperacao =
    destinacao === 'uso_consumo' || destinacao === 'ativo_imobilizado' ? vIpi : 0;
  const vOperacaoFallback = DecimalHalfEven.max(
    0,
    new DecimalHalfEven(vProd)
      .minus(vDesc)
      .plus(vFrete)
      .plus(vSeg)
      .plus(vOutro)
      .plus(ipiOperacao)
      .plus(parcelaIva)
  )
    .toDecimalPlaces(2)
    .toNumber();

  const crtEmitenteItem = input.crtEmitente ?? 3;
  const crtDestinatarioItem = input.crtDestinatario ?? 3;

  const diag = apurarDifalEntradaPR({
    nItem,
    cProd,
    xProd,
    ncm,
    cest: input.cest,
    cfop,
    cstIcms: input.cstIcms,
    csosn: input.csosn,
    temStAnterior: input.temStAnterior,
    origemMercadoria: origNum as any,
    finalidadeEntrada: input.destinacao ? String(input.destinacao) : destinacao,
    crtEmitente: crtEmitenteItem,
    crtDestinatario: crtDestinatarioItem,
    inscritoEstadualPR: input.inscritoEstadualPR,
    ufEmitente: ufE,
    ufDestinatario: ufD,
    dataFatoGerador: data,
    dataEntradaFisicaPR: input.dataEntradaFisicaPR,
    vProd,
    vFrete,
    vSeg,
    vDesc,
    vOutro,
    vIpi,
    pIcmsOrigemPct: aliqInterPassada,
    vIcmsOrigem: input.vIcmsOrigem,
    vIcmsStDestacado: input.vIcmsStDestacado,
    vFcpStDestacado: input.vFcpStDestacado,
    sujeitoStInternaPr: input.sujeitoStInternaPr,
    incluirIbsCbsBcIcms: input.incluirIbsCbsBcIcms,
    aplicarDiferimentoParcialArt16: input.aplicarDiferimentoParcialArt16,
    aplicarCarga12Art16SN: input.aplicarCarga12Art16SN,
    vIbs: input.vIbs,
    vCbs: input.vCbs,
    vIs: input.vIs,
    nFci: input.nFci,
    infAdFisco: input.infAdFisco,
    mvaOriginalOverridePct: input.mvaOriginalOverridePct,
    mvaEstimadaPendenteConfirmacaoOverride: input.mvaEstimadaPendenteConfirmacaoOverride,
    dataReferenciaPrazo: input.dataReferenciaPrazo,
    aliqInternaPrOverridePct: input.aliqIntraPrOverridePct,
    aliqFecopPrOverridePct: input.fecopOverridePct,
  });

  return converterDiagnosticoParaItemDemonstrativo({
    nItem,
    cProd,
    xProd,
    ncm,
    cest: input.cest,
    cfop,
    cstIcms: input.cstIcms,
    csosn: input.csosn,
    destinacao,
    aliqInter,
    aliqIntraPR,
    fecop,
    vOperacaoFallback,
    crtDestinatario: Number(crtDestinatarioItem),
    diag,
  });
}

export interface ResultadoAuditoriaDifalCompletaPR {
  demonstrativoDifalPR: DemonstrativoConsolidadoDifalPR;
  resumoDifalNota: ResumoDifalNfeEntrada;
  itensDiagnostico: Record<string, DiagnosticoDifalEntrada>;
  parametrosAplicados: {
    crtDestinatario: string;
    perfilContribuinte: PerfilContribuinteDifalPR;
    inscritoCadIcmsPr: boolean;
    destinacaoPredominante: DestinacaoItemDifalPR;
    incluirIbsCbsBcIcms: boolean;
    aplicarDiferimentoParcialArt16: boolean;
    possuiOverridesDestinacao: boolean;
  };
}

/**
 * Fonte Única da Verdade (SSOT) da Auditoria DIFAL, FECOP e Antecipação Tributária Art. 16 (RICMS/PR).
 */
export function auditarDifalCompletoEntradaPR(
  extracao: any,
  opcoes?: OpcoesDemonstrativoDifalPR
): ResultadoAuditoriaDifalCompletaPR {
  const emitente = extracao?.emitente || {};
  const destinatario = extracao?.destinatario || {};
  const identificacao = extracao?.identificacao || {};
  const itensRaw: any[] = Array.isArray(extracao?.itens) ? extracao.itens : [];

  const ufEmitente = String(emitente.uf || identificacao.ufEmitente || 'SP').trim().toUpperCase();
  const ufDestinatario = String(destinatario.uf || 'PR').trim().toUpperCase();
  const dataEmissao = normalizarDataIso(identificacao.dataEmissao);
  const perfilContribuinte = resolverPerfilContribuinteDifalPR(opcoes);
  const crtDestNum = Number(
    opcoes?.crtDestinatario ??
      (perfilContribuinte === 'simples_nacional' ? 1 : 3)
  );
  const inscritoCadIcmsPr =
    opcoes?.inscritoEstadualPR !== undefined
      ? Boolean(opcoes.inscritoEstadualPR)
      : perfilContribuinte !== 'nao_inscrito';
  const destinacaoPadrao = opcoes?.destinacaoPadrao ?? 'comercializacao';
  const destinacaoPorItem = opcoes?.destinacaoPorItem || {};
  const anoEmissao = parseInt(dataEmissao.slice(0, 4), 10) || 2026;
  const incluirIbsCbsBcIcms = opcoes?.incluirIbsCbsBcIcms ?? (anoEmissao >= 2027);
  const isRegimeNormalDest = crtDestNum === 3 || crtDestNum === 2;
  const aplicarDiferimentoParcialArt16 =
    opcoes?.aplicarDiferimentoParcialArt16 ??
    opcoes?.aplicarCarga12Art16SN ??
    isRegimeNormalDest;

  const itens: ItemDemonstrativoDifalPR[] = [];
  const itensDiagnostico: Record<string, DiagnosticoDifalEntrada> = {};
  const itensParaConsolidar: Array<{
    nItem: number;
    xProd: string;
    ncm: string;
    diagnostico: DiagnosticoDifalEntrada;
  }> = [];
  const alertasSet = new Set<string>();

  let totalBaseDifalDec = new DecimalHalfEven(0);
  let totalBaseAntecipacaoDec = new DecimalHalfEven(0);
  let totalBaseStEntradaDec = new DecimalHalfEven(0);
  let totalDifalPrincipalDec = new DecimalHalfEven(0);
  let totalAntecipacaoArt16Dec = new DecimalHalfEven(0);
  let totalIcmsStEntradaDec = new DecimalHalfEven(0);
  let totalComplementoStEntradaDec = new DecimalHalfEven(0);
  let totalStRetidoXmlDec = new DecimalHalfEven(0);
  let totalStRetidoConformeDec = new DecimalHalfEven(0);
  let totalValorRiscoStEstimadoDec = new DecimalHalfEven(0);
  let totalFecopDec = new DecimalHalfEven(0);
  let totalEfeitoCaixaDec = new DecimalHalfEven(0);

  let qtdItensTributados = 0;
  let qtdItensDifalConsumoAtivo = 0;
  let qtdItensAntecipacaoArt16 = 0;
  let qtdItensStEntradaArt11 = 0;
  let qtdItensComplementoStOrigem = 0;
  let qtdItensPendenteConferenciaSt = 0;
  let qtdItensDispensados = 0;

  for (let idx = 0; idx < itensRaw.length; idx++) {
    const it = itensRaw[idx];
    const nItem = it.index ?? idx + 1;
    const cProd = String(it.cProd || nItem);
    const xProd = it.xProd || `Item ${nItem}`;
    const ncm = String(it.ncm || '').replace(/\D/g, '');
    const cfop = String(it.cfop || it.cfopEntradaMapeado || '').replace(/\D/g, '');
    const trib = it.tributos || {};

    const destOverride =
      destinacaoPorItem[nItem] ??
      destinacaoPorItem[cProd] ??
      destinacaoPorItem[String(nItem)];

    const destinacao =
      destOverride ?? inferirDestinacaoPorCfop(cfop, destinacaoPadrao);

    const orig =
      it.origemTabelaA !== undefined
        ? it.origemTabelaA
        : it.origemMercadoria !== undefined
        ? parseInt(String(it.origemMercadoria), 10)
        : trib.orig;

    const dadosPr = resolverAliquotaPrBitemporal(ncm, dataEmissao);
    const aliqIntraPR = dadosPr.aliquotaIcmsPct;
    const fecop = dadosPr.aliquotaFecopPct;
    const numFinito = (v: unknown): number => {
      const n = Number(v ?? 0);
      return Number.isFinite(n) ? n : 0;
    };
    const origNum = numFinito(orig);
    const ehGasNatural = ncm.startsWith('2711');
    const aliqInterRaw = trib.pICMS ?? trib.pIcms;
    const aliqInterNum = aliqInterRaw !== undefined ? Number(aliqInterRaw) : undefined;
    const aliqInterPassada =
      aliqInterNum !== undefined && Number.isFinite(aliqInterNum)
        ? aliqInterNum
        : undefined;
    const aliqInter =
      aliqInterPassada !== undefined
        ? aliqInterPassada
        : [1, 2, 3, 8].includes(origNum) && !ehGasNatural
        ? 4.0
        : 12.0;

    const cstIcms = trib.cstIcms;
    const csosn = trib.csosn;
    const vProd = numFinito(it.vProd);
    const vFrete = numFinito(it.vFrete);
    const vSeg = numFinito(it.vSeg);
    const vDesc = numFinito(it.vDesc);
    const vOutro = numFinito(it.vOutro);
    const vIpi = numFinito(trib.vIPI ?? trib.vIpi ?? it.vIPI);
    const vIbs = numFinito(trib.vIBS ?? trib.vIbs);
    const vCbs = numFinito(trib.vCBS ?? trib.vCbs);
    const vIs = numFinito(trib.vIS ?? trib.vIs);
    const parcelaIva = incluirIbsCbsBcIcms
      ? DecimalHalfEven.max(0, new DecimalHalfEven(vIbs).plus(vCbs).plus(vIs))
          .toDecimalPlaces(2)
          .toNumber()
      : 0;
    const ipiOp =
      destinacao === 'uso_consumo' || destinacao === 'ativo_imobilizado' ? vIpi : 0;
    const vOperacaoFallback = DecimalHalfEven.max(
      0,
      new DecimalHalfEven(vProd)
        .minus(vDesc)
        .plus(vFrete)
        .plus(vSeg)
        .plus(vOutro)
        .plus(ipiOp)
        .plus(parcelaIva)
    )
      .toDecimalPlaces(2)
      .toNumber();

    const diag = apurarDifalEntradaPR({
      nItem,
      cProd,
      xProd,
      ncm,
      cest: it.cest,
      cfop,
      cstIcms,
      csosn,
      temStAnterior: Boolean(
        ['10', '30', '60', '70'].includes(String(cstIcms || '').padStart(2, '0')) ||
          ['201', '202', '203', '500'].includes(String(csosn || '').padStart(3, '0')) ||
          (trib.vICMSST ?? trib.vIcmsSt ?? 0) > 0 ||
          (trib.vICMSSTRet ?? it.vICMSSTRet ?? 0) > 0
      ),
      origemMercadoria: origNum as any,
      finalidadeEntrada: destinacao,
      crtEmitente: emitente.crt ?? 3,
      crtDestinatario: crtDestNum as any,
      inscritoEstadualPR: inscritoCadIcmsPr,
      ufEmitente,
      ufDestinatario,
      dataFatoGerador: dataEmissao,
      dataEntradaFisicaPR: opcoes?.dataEntradaFisicaPR,
      vProd,
      vFrete,
      vSeg,
      vDesc,
      vOutro,
      vIpi,
      pIcmsOrigemPct: aliqInterPassada,
      vIcmsOrigem: trib.vICMS ?? trib.vIcms,
      vIcmsStDestacado: trib.vICMSST ?? trib.vIcmsSt ?? 0,
      vFcpStDestacado: trib.vFCPST ?? trib.vFcpSt ?? 0,
      incluirIbsCbsBcIcms,
      aplicarDiferimentoParcialArt16,
      aplicarCarga12Art16SN: aplicarDiferimentoParcialArt16,
      vIbs,
      vCbs,
      vIs,
      nFci: it.nFCI ?? it.nFci,
      infAdFisco: it.infAdFisco ?? identificacao.infAdFisco ?? extracao?.infAdFisco,
      mvaOriginalOverridePct: it.mvaOriginalOverridePct,
      mvaEstimadaPendenteConfirmacaoOverride: it.mvaEstimadaPendenteConfirmacaoOverride,
      dataReferenciaPrazo: opcoes?.dataReferenciaPrazo,
    });

    itensDiagnostico[String(nItem)] = diag;
    itensDiagnostico[cProd] = diag;
    itensParaConsolidar.push({
      nItem,
      xProd,
      ncm,
      diagnostico: diag,
    });

    const itemDemo = converterDiagnosticoParaItemDemonstrativo({
      nItem,
      cProd,
      xProd,
      ncm,
      cest: it.cest,
      cfop,
      cstIcms,
      csosn,
      destinacao,
      aliqInter,
      aliqIntraPR,
      fecop,
      vOperacaoFallback,
      crtDestinatario: crtDestNum,
      finNFe: identificacao.finNFe,
      naturezaOperacao: identificacao.naturezaOperacao,
      diag,
    });

    itens.push(itemDemo);

    const ehDifalConsumoAtivo =
      diag.modalidade === 'DIFAL_USO_CONSUMO' || diag.modalidade === 'DIFAL_ATIVO_IMOBILIZADO';
    const ehAntec16 = diag.modalidade === 'ANTECIPACAO_4_PCT_ART16';
    const ehComplementoSt = diag.statusRetencaoOrigem === 'RETENCAO_ORIGEM_A_MENOR';
    const ehStAnexoIx =
      !ehComplementoSt &&
      (diag.modalidade === 'ICMS_ST_ENTRADA_ANEXO_IX' || diag.modalidade === 'ICMS_ST_ENTRADA_ART11');

    const stRetXml = Number(diag.valorStRetidoXml ?? 0);
    if (stRetXml > 0) {
      totalStRetidoXmlDec = totalStRetidoXmlDec.plus(stRetXml);
      if (diag.statusRetencaoOrigem === 'RETENCAO_ORIGEM_CONFORME') {
        totalStRetidoConformeDec = totalStRetidoConformeDec.plus(stRetXml);
      }
    }

    if (itemDemo.exigeRecolhimento) {
      qtdItensTributados += 1;
      if (ehDifalConsumoAtivo) {
        qtdItensDifalConsumoAtivo += 1;
        totalBaseDifalDec = totalBaseDifalDec.plus(itemDemo.baseDupla);
        totalDifalPrincipalDec = totalDifalPrincipalDec.plus(itemDemo.valorDifalPrincipal);
      }
      if (ehAntec16) {
        qtdItensAntecipacaoArt16 += 1;
        totalBaseAntecipacaoDec = totalBaseAntecipacaoDec.plus(itemDemo.vOperacao);
        totalAntecipacaoArt16Dec = totalAntecipacaoArt16Dec.plus(itemDemo.valorAntecipacaoArt16 ?? 0);
      }
      if (ehStAnexoIx) {
        qtdItensStEntradaArt11 += 1;
        totalBaseStEntradaDec = totalBaseStEntradaDec.plus(itemDemo.baseCalculoSt ?? 0);
        totalIcmsStEntradaDec = totalIcmsStEntradaDec.plus(itemDemo.valorIcmsStEntrada ?? 0);
      }
      if (ehComplementoSt && (itemDemo.valorComplementoStEntrada ?? 0) > 0) {
        qtdItensComplementoStOrigem += 1;
        totalBaseStEntradaDec = totalBaseStEntradaDec.plus(itemDemo.baseCalculoSt ?? 0);
        totalComplementoStEntradaDec = totalComplementoStEntradaDec.plus(itemDemo.valorComplementoStEntrada ?? 0);
      }
      totalFecopDec = totalFecopDec.plus(itemDemo.valorFecop);
      totalEfeitoCaixaDec = totalEfeitoCaixaDec.plus(itemDemo.efeitoCaixaLiquido ?? 0);
    } else {
      qtdItensDispensados += 1;
    }
    if (diag.modalidade === 'PENDENTE_CONFERENCIA_ANEXO_IX') {
      qtdItensPendenteConferenciaSt += 1;
      totalValorRiscoStEstimadoDec = totalValorRiscoStEstimadoDec.plus(diag.valorRiscoStEstimado || 0);
    }

    for (const a of itemDemo.alertas) {
      alertasSet.add(a);
    }
  }

  const totalBaseDifal = totalBaseDifalDec.toDecimalPlaces(2).toNumber();
  const totalBaseAntecipacaoArt16 = totalBaseAntecipacaoDec.toDecimalPlaces(2).toNumber();
  const totalBaseStEntrada = totalBaseStEntradaDec.toDecimalPlaces(2).toNumber();
  const totalBaseCalculo = totalBaseDifalDec
    .plus(totalBaseAntecipacaoDec)
    .plus(totalBaseStEntradaDec)
    .toDecimalPlaces(2)
    .toNumber();
  const totalDifalPrincipal = totalDifalPrincipalDec.toDecimalPlaces(2).toNumber();
  const totalAntecipacaoArt16 = totalAntecipacaoArt16Dec.toDecimalPlaces(2).toNumber();
  const totalIcmsStEntrada = totalIcmsStEntradaDec.toDecimalPlaces(2).toNumber();
  const totalComplementoStEntrada = totalComplementoStEntradaDec.toDecimalPlaces(2).toNumber();
  const totalStRetidoXml = totalStRetidoXmlDec.toDecimalPlaces(2).toNumber();
  const totalStRetidoConforme = totalStRetidoConformeDec.toDecimalPlaces(2).toNumber();
  const totalValorRiscoStEstimado = totalValorRiscoStEstimadoDec.toDecimalPlaces(2).toNumber();
  const totalFecop = totalFecopDec.toDecimalPlaces(2).toNumber();
  const totalDifalGeral = totalDifalPrincipalDec
    .plus(totalFecopDec)
    .plus(totalAntecipacaoArt16Dec)
    .plus(totalIcmsStEntradaDec)
    .plus(totalComplementoStEntradaDec)
    .toDecimalPlaces(2)
    .toNumber();
  const totalEfeitoCaixaLiquido = totalEfeitoCaixaDec.toDecimalPlaces(2).toNumber();

  const exigeRecolhimento =
    qtdItensTributados > 0 &&
    (totalDifalGeral > 0 || qtdItensStEntradaArt11 > 0 || qtdItensComplementoStOrigem > 0);
  const prazoRecolhimento = calcularPrazoRecolhimentoDifalPR(
    dataEmissao,
    perfilContribuinte,
    exigeRecolhimento,
    {
      temDifalConsumoAtivo: qtdItensDifalConsumoAtivo > 0,
      temAntecipacaoArt16: qtdItensAntecipacaoArt16 > 0,
      temStAnexoIx: qtdItensStEntradaArt11 > 0,
      temComplementoStOrigem: qtdItensComplementoStOrigem > 0,
      dataReferenciaPrazo: opcoes?.dataReferenciaPrazo,
      dataEntradaFisicaPR: opcoes?.dataEntradaFisicaPR,
    }
  );
  if (prazoRecolhimento.alertaDataEntrada) {
    alertasSet.add(prazoRecolhimento.alertaDataEntrada);
  }

  const resumoDifalNota = consolidarDifalNfeEntrada(itensParaConsolidar, {
    crtDestinatario: crtDestNum,
  });

  const parametrosAplicados = {
    crtDestinatario: String(crtDestNum),
    perfilContribuinte,
    inscritoCadIcmsPr,
    destinacaoPredominante: destinacaoPadrao,
    incluirIbsCbsBcIcms,
    aplicarDiferimentoParcialArt16,
    possuiOverridesDestinacao: Object.keys(destinacaoPorItem).length > 0,
    ...(opcoes?.dataEntradaFisicaPR ? { dataEntradaFisicaPR: opcoes.dataEntradaFisicaPR } : {}),
  };

  const demonstrativoDifalPR: DemonstrativoConsolidadoDifalPR = {
    chaveNota: identificacao.chaveAcesso,
    numeroNota: identificacao.numero,
    dataEmissao,
    ufEmitente,
    ufDestinatario,
    operacaoInterestadual: ufEmitente !== 'PR' && ufDestinatario === 'PR',
    perfilContribuinte,
    exigeRecolhimento,
    itens,
    somatorio: {
      totalBaseDifal,
      totalBaseAntecipacaoArt16,
      totalBaseStEntrada,
      totalBaseCalculo,
      totalDifalPrincipal,
      totalAntecipacaoArt16,
      totalIcmsStEntrada,
      totalComplementoStEntrada,
      totalStRetidoXml,
      totalStRetidoConforme,
      totalDebitoEstadual: totalDifalGeral,
      formasRecolhimentoResumo: resumoDifalNota.formasRecolhimentoResumo,
      totalValorRiscoStEstimado,
      totalFecop,
      totalDifalGeral,
      totalEfeitoCaixaLiquido,
      qtdItensTributados,
      qtdItensDifalConsumoAtivo,
      qtdItensAntecipacaoArt16,
      qtdItensStEntradaArt11,
      qtdItensComplementoStOrigem,
      qtdItensPendenteConferenciaSt,
      qtdItensDispensados,
      qtdItensAnalisados: itens.length,
    },
    prazoRecolhimento,
    alertas: Array.from(alertasSet),
    parametrosAplicados,
  };

  resumoDifalNota.parametrosAplicados = parametrosAplicados;
  resumoDifalNota.origemDataPrazo = prazoRecolhimento.origemDataPrazo;
  resumoDifalNota.dataBasePrazo = prazoRecolhimento.dataBasePrazo;
  resumoDifalNota.competenciaApuracao = prazoRecolhimento.competenciaApuracao;
  if (prazoRecolhimento.vencimentoDestda) {
    resumoDifalNota.vencimentoDestda = prazoRecolhimento.vencimentoDestda;
  }
  if (exigeRecolhimento && prazoRecolhimento.regraPrazo) {
    resumoDifalNota.prazoPrincipal = `${prazoRecolhimento.dataVencimentoFormatada} (${prazoRecolhimento.regraPrazo})`;
  }

  return {
    demonstrativoDifalPR,
    resumoDifalNota,
    itensDiagnostico,
    parametrosAplicados,
  };
}

/**
 * Executa a apuração consolidada item a item do DIFAL/Antecipação de entrada para uma NF-e extraída.
 */
export function apurarDemonstrativoDifalEntradaPR(
  extracao: any,
  opcoes?: OpcoesDemonstrativoDifalPR
): DemonstrativoConsolidadoDifalPR {
  return auditarDifalCompletoEntradaPR(extracao, opcoes).demonstrativoDifalPR;
}

/**
 * Soma os demonstrativos de múltiplas notas fiscais auditadas na sessão ou em lote.
 */
export function consolidarMultiplasNotasDifalPR(
  demonstrativos: DemonstrativoConsolidadoDifalPR[]
): SomatorioMultiplasNotasDifalPR {
  let totalBaseDifalDec = new DecimalHalfEven(0);
  let totalBaseAntecipacaoDec = new DecimalHalfEven(0);
  let totalBaseStEntradaDec = new DecimalHalfEven(0);
  let totalBaseCalculoDec = new DecimalHalfEven(0);
  let totalDifalPrincipalDec = new DecimalHalfEven(0);
  let totalAntecipacaoArt16Dec = new DecimalHalfEven(0);
  let totalIcmsStEntradaDec = new DecimalHalfEven(0);
  let totalComplementoStEntradaDec = new DecimalHalfEven(0);
  let totalStRetidoXmlDec = new DecimalHalfEven(0);
  let totalStRetidoConformeDec = new DecimalHalfEven(0);
  let totalValorRiscoStEstimadoDec = new DecimalHalfEven(0);
  let totalFecopDec = new DecimalHalfEven(0);
  let totalDifalGeralDec = new DecimalHalfEven(0);
  let totalEfeitoCaixaDec = new DecimalHalfEven(0);
  let qtdItensTributados = 0;
  let qtdItensDifalConsumoAtivo = 0;
  let qtdItensAntecipacaoArt16 = 0;
  let qtdItensStEntradaArt11 = 0;
  let qtdItensComplementoStOrigem = 0;
  let qtdItensPendenteConferenciaSt = 0;
  let qtdItensDispensados = 0;
  let qtdItensAnalisados = 0;
  let qtdNotasComDifal = 0;
  const formasConsolidadas = new Map<string, FormaRecolhimentoPr>();

  for (const d of demonstrativos) {
    const s = d.somatorio;
    totalBaseDifalDec = totalBaseDifalDec.plus(s?.totalBaseDifal || 0);
    totalBaseAntecipacaoDec = totalBaseAntecipacaoDec.plus(s?.totalBaseAntecipacaoArt16 || 0);
    totalBaseStEntradaDec = totalBaseStEntradaDec.plus(s?.totalBaseStEntrada || 0);
    totalBaseCalculoDec = totalBaseCalculoDec.plus(s?.totalBaseCalculo ?? s?.totalBaseDifal ?? 0);
    totalDifalPrincipalDec = totalDifalPrincipalDec.plus(s?.totalDifalPrincipal || 0);
    totalAntecipacaoArt16Dec = totalAntecipacaoArt16Dec.plus(s?.totalAntecipacaoArt16 || 0);
    totalIcmsStEntradaDec = totalIcmsStEntradaDec.plus(s?.totalIcmsStEntrada || 0);
    totalComplementoStEntradaDec = totalComplementoStEntradaDec.plus(s?.totalComplementoStEntrada || 0);
    totalStRetidoXmlDec = totalStRetidoXmlDec.plus(s?.totalStRetidoXml || 0);
    totalStRetidoConformeDec = totalStRetidoConformeDec.plus(s?.totalStRetidoConforme || 0);
    totalValorRiscoStEstimadoDec = totalValorRiscoStEstimadoDec.plus(s?.totalValorRiscoStEstimado || 0);
    totalFecopDec = totalFecopDec.plus(s?.totalFecop || 0);
    totalDifalGeralDec = totalDifalGeralDec.plus(s?.totalDifalGeral || 0);
    totalEfeitoCaixaDec = totalEfeitoCaixaDec.plus(s?.totalEfeitoCaixaLiquido || 0);
    qtdItensTributados += s?.qtdItensTributados || 0;
    qtdItensDifalConsumoAtivo += s?.qtdItensDifalConsumoAtivo || 0;
    qtdItensAntecipacaoArt16 += s?.qtdItensAntecipacaoArt16 || 0;
    qtdItensStEntradaArt11 += s?.qtdItensStEntradaArt11 || 0;
    qtdItensComplementoStOrigem += s?.qtdItensComplementoStOrigem || 0;
    qtdItensPendenteConferenciaSt += s?.qtdItensPendenteConferenciaSt || 0;
    qtdItensDispensados += s?.qtdItensDispensados || 0;
    qtdItensAnalisados += s?.qtdItensAnalisados || 0;
    if (d.exigeRecolhimento) qtdNotasComDifal += 1;
    for (const f of s?.formasRecolhimentoResumo || []) {
      formasConsolidadas.set(`${f.tributo}:${f.regimeGrupo}`, f);
    }
  }

  return {
    qtdNotas: demonstrativos.length,
    qtdNotasComDifal,
    totalBaseDifal: totalBaseDifalDec.toDecimalPlaces(2).toNumber(),
    totalBaseAntecipacaoArt16: totalBaseAntecipacaoDec.toDecimalPlaces(2).toNumber(),
    totalBaseStEntrada: totalBaseStEntradaDec.toDecimalPlaces(2).toNumber(),
    totalBaseCalculo: totalBaseCalculoDec.toDecimalPlaces(2).toNumber(),
    totalDifalPrincipal: totalDifalPrincipalDec.toDecimalPlaces(2).toNumber(),
    totalAntecipacaoArt16: totalAntecipacaoArt16Dec.toDecimalPlaces(2).toNumber(),
    totalIcmsStEntrada: totalIcmsStEntradaDec.toDecimalPlaces(2).toNumber(),
    totalComplementoStEntrada: totalComplementoStEntradaDec.toDecimalPlaces(2).toNumber(),
    totalStRetidoXml: totalStRetidoXmlDec.toDecimalPlaces(2).toNumber(),
    totalStRetidoConforme: totalStRetidoConformeDec.toDecimalPlaces(2).toNumber(),
    totalDebitoEstadual: totalDifalGeralDec.toDecimalPlaces(2).toNumber(),
    formasRecolhimentoResumo: Array.from(formasConsolidadas.values()),
    totalValorRiscoStEstimado: totalValorRiscoStEstimadoDec.toDecimalPlaces(2).toNumber(),
    totalFecop: totalFecopDec.toDecimalPlaces(2).toNumber(),
    totalDifalGeral: totalDifalGeralDec.toDecimalPlaces(2).toNumber(),
    totalEfeitoCaixaLiquido: totalEfeitoCaixaDec.toDecimalPlaces(2).toNumber(),
    qtdItensTributados,
    qtdItensDifalConsumoAtivo,
    qtdItensAntecipacaoArt16,
    qtdItensStEntradaArt11,
    qtdItensComplementoStOrigem,
    qtdItensPendenteConferenciaSt,
    qtdItensDispensados,
    qtdItensAnalisados,
  };
}
