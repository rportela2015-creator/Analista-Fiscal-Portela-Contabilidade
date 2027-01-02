/**
 * Tipos e Utilitários Compartilhados de Extração de NF-e (Client e Server-Safe)
 * Sem dependências de módulos do Node (como node:fs ou bibliotecas nativas).
 */
import {
  mapearCfopEntrada,
  detectarReducoesFiscaisPorNcm,
  obterFcpPorUf,
  type DestinacaoMercadoria,
  type RegimeTributario,
} from './marco-legal';
import {
  normalizarDestinacaoParaCfopEntrada,
  resolverCfopEntradaEscrituracao,
} from './cfop-resolver';
import type { DiagnosticoDifalEntrada, ResumoDifalNfeEntrada } from './types/motor-tributario';
import {
  classificarCreditosItemEntrada,
  type ClassificacaoTripartidaCreditos,
  type RegimeAdquirente,
  type StatusExtincaoDebitoFornecedor,
} from './fiscal/credito-tributario';
import { detectarMonofasiaPisCofins } from './fiscal/matriz-tributaria-saida';
import type { CustoCpc16Segregado, ItemFiscalAuditado } from './types/item-fiscal-auditado';

export class FiscalExtractionError extends Error {
  codigo: string;
  statusCode: number;

  constructor(message: string, codigo: string = 'ERRO_EXTRACAO', statusCode: number = 400) {
    super(message);
    this.name = 'FiscalExtractionError';
    this.codigo = codigo;
    this.statusCode = statusCode;
  }
}

export type StatusIntegridadeDocumental =
  | 'AUTORIZADA'
  | 'AUTORIZADA_FORA_PRAZO'
  | 'CANCELADA'
  | 'DENEGADA'
  | 'SEM_PROTOCOLO'
  | 'OUTRO';

export interface IntegridadeDocumentalXml {
  status: StatusIntegridadeDocumental;
  cStat?: string;
  xMotivo?: string;
  nProt?: string;
  dhRecbto?: string;
  autorizada: boolean;
  alertaGerencial?: string;
}

export interface ExtractedTributosResumo {
  cstIcms?: string;
  csosn?: string;
  orig?: number;
  origemTabelaA?: number;
  vBC?: number;
  pICMS?: number;
  vICMS?: number;
  vBCFCP?: number;
  pFCP?: number;
  vFCP?: number;
  vBCST?: number;
  pICMSST?: number;
  vICMSST?: number;
  vBCFCPST?: number;
  pFCPST?: number;
  vFCPST?: number;
  vBCSTRet?: number;
  pST?: number;
  vICMSSubstituto?: number;
  vICMSSTRet?: number;
  vBCFCPSTRet?: number;
  pFCPSTRet?: number;
  vFCPSTRet?: number;
  pMVAST?: number;
  pRedBC?: number;
  pRedBCST?: number;
  vICMSDeson?: number;
  motDesICMS?: string;
  pCredSN?: number;
  vCredICMSSN?: number;

  // IPI Fornecedor
  cstIpi?: string;
  cEnq?: string;
  vBCIpi?: number;
  pIPI?: number;
  vIPI?: number;

  // II (Imposto de Importação)
  vII?: number;
  pII?: number;
  vBCII?: number;

  // PIS Fornecedor
  cstPis?: string;
  vBCPis?: number;
  pPIS?: number;
  vPIS?: number;

  // COFINS Fornecedor
  cstCofins?: string;
  vBCCofins?: number;
  pCOFINS?: number;
  vCOFINS?: number;

  // RTC (Reforma Tributária do Consumo - IBS/CBS/IS - se presentes na nota)
  cClassTrib?: string;
  cstIbsCbs?: string;
  vBCIbsCbs?: number;
  pIBSUF?: number;
  vIBSUF?: number;
  pIBSMun?: number;
  vIBSMun?: number;
  pIBS?: number;
  vIBS?: number;
  vIbs?: number;
  pCBS?: number;
  vCBS?: number;
  vCbs?: number;
  cstIs?: string;
  cClassTribIs?: string;
  vBCIs?: number;
  pIS?: number;
  vIS?: number;
  vIs?: number;

  // NT 2026.008 v1.02 / 2026.005 v1.01
  vProdLiq?: number;
  vUnComLiq?: number;
  vICMSPrevistoPagAnt?: number;
  nFCI?: string;
  leiauteNt2026008?: boolean;
  cAtivSN?: string;
  vIBSSN?: number;
  vCBSSN?: number;
}

export interface VinculacaoPagamentoDfe {
  nPag?: string;
  tpMeioPgto?: string;
  idTransacao?: string;
  valorVinculado?: number;
  cnpjRecebedor?: string;
  cnpjBasePsp?: string;
  indicadorSplitPayment: boolean;
}

export interface ResumoVinculacaoPagamentoSplit {
  vinculado: boolean;
  indicadorSplitPayment: boolean;
  valorTotalVinculado: number;
  transacoes: VinculacaoPagamentoDfe[];
}

export type RegimeIbsCbsSimplesXml =
  | 'SIMPLES_HIBRIDO'
  | 'SIMPLES_TRADICIONAL'
  | 'REGIME_NORMAL';

export interface ExtractedItem {
  index: number;
  cProd: string;
  cEAN?: string;
  xProd: string;
  ncm: string;
  ncmOriginal?: string;
  ncmValidoSiscomex: boolean;
  descricaoSiscomex?: string;
  descricaoOficialSiscomex?: string;
  cest?: string;
  /** CEST literal declarado no XML (<prod><CEST>), preservado mesmo se o motor sanear ou preencher ausente. */
  cestDeclaradoXml?: string;
  /** Código de Benefício Fiscal declarado na NF-e (<prod><cBenef>). */
  cBenef?: string;
  cfop: string;
  uCom: string;
  qCom: number;
  vUnCom: number;
  vProd: number;
  vFrete?: number;
  vSeg?: number;
  vDesc?: number;
  vOutro?: number;
  vFCP?: number;
  vFCPST?: number;
  vFCPSTRet?: number;
  despesasRateadasDoTotal?: boolean;
  modFrete?: '0' | '1' | '2' | '3' | '4' | '9';
  pesoBruto?: number;
  origemMercadoria?: '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8';
  origemTabelaA?: number;
  crtEmitente?: '1' | '2' | '3' | '4';
  pRedBC?: number;
  vICMSDeson?: number;
  motDesICMS?: string;
  pMVAST?: number;
  pRedBCST?: number;
  vBCSTRet?: number;
  pST?: number;
  vICMSSubstituto?: number;
  vICMSSTRet?: number;
  pCredSN?: number;
  vCredICMSSN?: number;
  vProdLiq?: number;
  vUnComLiq?: number;
  vICMSPrevistoPagAnt?: number;
  nFCI?: string;
  leiauteNt2026008?: boolean;
  cAtivSN?: string;
  regimeIbsCbsEmitenteSn?: RegimeIbsCbsSimplesXml;
  vinculacaoSplitPayment?: ResumoVinculacaoPagamentoSplit;
  cfopEntradaMapeado?: string;
  infAdProd?: string;
  aliquotaCreditoIcmsSimplesPct?: number;
  tributos: ExtractedTributosResumo;
  sensivelParaAuditoria: boolean;
  motivosSensibilidade?: string[];
  diagnosticoDifal?: DiagnosticoDifalEntrada;
}

export interface LocalRetiradaXml {
  cnpj?: string;
  cpf?: string;
  xNome?: string;
  uf?: string;
  municipio?: string;
  divergenteEmitenteUf?: boolean;
  alertaUfDivergente?: string;
}

export interface ExtractedInvoiceData {
  tipoDocumento: 'XML' | 'PDF';
  versaoSchema?: string;
  tempoExtracaoMs?: number;
  infCpl?: string;
  infAdFisco?: string;
  retirada?: LocalRetiradaXml;
  integridadeDocumental?: IntegridadeDocumentalXml;
  despesasRateadasDoTotal?: boolean;
  identificacao: {
    chaveAcesso?: string;
    numero?: string;
    serie?: string;
    dataEmissao?: string;
    naturezaOperacao?: string;
    modelo?: string;
    tipoOperacao?: '0' | '1';
    finNFe?: '1' | '2' | '3' | '4' | '5' | '6' | string;
    tpNFDebito?: string;
    tpNFCredito?: string;
    cUF?: string;
    ufEmitente?: string;
    tpEmis?: string;
    xJust?: string;
  };
  emitente: {
    cnpj?: string;
    cpf?: string;
    nome?: string;
    nomeFantasia?: string;
    uf?: string;
    municipio?: string;
    crt?: '1' | '2' | '3' | '4';
    regimeDescricao?: string;
    ie?: string;
    /** NT 2026.005 v1.01: indicador de apuração IBS/CBS pelo SN (regApIBSCBSSN / tpRegimeIBSCBS). */
    regApIBSCBSSN?: string;
    regimeIbsCbsSimples?: RegimeIbsCbsSimplesXml;
  };
  destinatario: {
    cnpj?: string;
    cpf?: string;
    nome?: string;
    uf?: string;
    municipio?: string;
    xMun?: string;
    cMun?: string;
    ie?: string;
  };
  transporte?: {
    modFrete?: '0' | '1' | '2' | '3' | '4' | '9';
    pesoBruto?: number;
    pesoLiquido?: number;
  };
  resumoFinanceiro: {
    vProdTotal: number;
    vNF: number;
    vICMSTotal?: number;
    vICMSSTTotal?: number;
    /** Total de ICMS desonerado (ICMSTot/vICMSDeson). */
    vICMSDesonTotal?: number;
    vFCPTotal?: number;
    vFCPSTTotal?: number;
    vFCPSTRetTotal?: number;
    vIPITotal?: number;
    vPISTotal?: number;
    vCOFINSTotal?: number;
    vFreteTotal?: number;
    vSegTotal?: number;
    vDescTotal?: number;
    vOutroTotal?: number;
    vBCIBSCBSTotal?: number;
    vIBSUFTotal?: number;
    vIBSMunTotal?: number;
    vIBSTotal?: number;
    vCBSTotal?: number;
    vISTotal?: number;
    /** NT 2026.008 v1.02 (W01a): soma dos valores líquidos de produtos sem tributos. */
    vProdLiqTot?: number;
    /** NT 2026.008 v1.02 (Grupo NB01): total de ICMS previsto em pagamento antecipado. */
    vICMSPrevistoPagAntTotal?: number;
  };
  /** NT 2026.006 v1.02 (Grupo YC / gPgtoVinc): vinculação transação de pagamento ↔ DF-e / Split Payment. */
  vinculacaoPagamentoSplit?: ResumoVinculacaoPagamentoSplit;
  pagamento?: {
    tPag?: string;
    vPag?: number;
    detPag?: Array<{ tPag?: string; vPag?: number }>;
  };
  cobranca?: {
    vFat?: number;
    vLiq?: number;
    duplicatas?: Array<{ nDup?: string; dVenc?: string; vDup?: number }>;
  };
  totalItens: number;
  totalItensSensiveis?: number;
  itens: ExtractedItem[];
  resumoDifalEntrada?: ResumoDifalNfeEntrada;
}

export interface ExtractionOptions {
  regime?: string;
  finalidade?: string;
}

export interface MotivoSensibilidadeInfo {
  rotulo: string;
  descricao: string;
  severidade: 'critico' | 'atencao' | 'info';
}

export const MOTIVOS_SENSIBILIDADE_MAP: Record<string, MotivoSensibilidadeInfo> = {
  NCM_INVALIDO_SISCOMEX: {
    rotulo: 'NCM Inválido',
    descricao: 'Código NCM não consta nos 10.515 registros oficiais da tabela Siscomex vigente ou formatação inconsistente.',
    severidade: 'critico',
  },
  SUBSTITUICAO_TRIBUTARIA: {
    rotulo: 'Substituição Tributária (ST)',
    descricao: 'CST de ST (10/30/60/70/90), CSOSN (201/202/203/500/900), MVA destacada ou presença de código CEST.',
    severidade: 'atencao',
  },
  CFOP_INTERESTADUAL: {
    rotulo: 'CFOP Interestadual',
    descricao: 'Operação interestadual (iniciada em 6.xxx ou 2.xxx) sujeita a alíquotas interestaduais, cálculo de DIFAL e conversão para entrada.',
    severidade: 'atencao',
  },
  CREDITO_VEDADO_SIMPLES_NACIONAL: {
    rotulo: 'Crédito Vedado (Simples)',
    descricao: 'Fornecedor optante pelo Simples Nacional com CSOSN de vedação de crédito (102, 103, 300, 400, 500).',
    severidade: 'critico',
  },
  INCONSISTENCIA_SIMPLES_COM_CST_NORMAL: {
    rotulo: 'Simples com CST Normal',
    descricao: 'Fornecedor cadastrado no Simples Nacional destacando indevidamente CST de Regime Normal (00, 10, 20...).',
    severidade: 'critico',
  },
  REDUCAO_BASE_CALCULO: {
    rotulo: 'Redução de Base de Cálculo',
    descricao: 'Operação com benefício fiscal de redução de base de cálculo de ICMS (CST 20/70 ou pRedBC > 0).',
    severidade: 'atencao',
  },
  ISENCAO_OU_NAO_TRIBUTADO: {
    rotulo: 'Isenção / Não Tributado',
    descricao: 'Operação isenta ou não tributada (CST 40/41/50) — requer atenção quanto ao estorno de créditos.',
    severidade: 'info',
  },
  IPI_DESTACADO: {
    rotulo: 'IPI Destacado',
    descricao: 'IPI destacado no documento — verificar direito a crédito para revenda/industrialização ou vedação para consumo/Simples.',
    severidade: 'atencao',
  },
  PIS_COFINS_MONOFASICO_OU_ZERO: {
    rotulo: 'PIS/COFINS Monofásico / Alíquota Zero',
    descricao: 'CST de PIS/COFINS 04 a 09 — incidência monofásica, alíquota zero ou não incidência na revenda.',
    severidade: 'info',
  },
  DESCRICAO_INSUFICIENTE: {
    rotulo: 'Descrição Genérica',
    descricao: 'Descrição do produto excessivamente curta ou genérica (< 3 caracteres), impossibilitando correlação pericial com NCM.',
    severidade: 'critico',
  },
  ORIGEM_PDF_DANFE: {
    rotulo: 'Origem PDF DANFE',
    descricao: 'Dados extraídos de camada de texto de PDF DANFE. Recomenda-se conferência pericial contra o XML oficial.',
    severidade: 'info',
  },
  ORIGEM_PDF_DANFE_LAYOUT_REDUZIDO: {
    rotulo: 'PDF Layout Reduzido',
    descricao: 'Linha de item reconstituída a partir de layout reduzido no PDF.',
    severidade: 'atencao',
  },
};

export type MotorAuditoria = 'ollama' | 'gemini';

export interface ContextoAdquirente {
  regime: string;
  finalidade: string;
  ufDestino: string;
}

export interface DocumentoContexto {
  emitenteCnpj?: string;
  emitenteNome?: string;
  emitenteUf?: string;
  emitenteCrt?: string;
  chaveAcesso?: string;
  numeroNf?: string;
  serieNf?: string;
  dataEmissao?: string;
  naturezaOperacao?: string;
  tipoDocumento?: 'XML' | 'PDF';
}

export interface AuditRequestPayload {
  motor: MotorAuditoria;
  modelo?: string;
  contextoAdquirente: ContextoAdquirente;
  documentoContexto: DocumentoContexto;
  itensSelecionados: ExtractedItem[];
}

export function montarAuditRequestPayload(params: {
  motor: MotorAuditoria;
  modelo?: string;
  regime: string;
  finalidade?: string;
  ufDestino?: string;
  extracao: ExtractedInvoiceData;
  selectedIndices: Set<number> | number[];
}): AuditRequestPayload {
  const { motor, modelo, regime, finalidade, ufDestino, extracao, selectedIndices } = params;

  if (motor !== 'ollama' && motor !== 'gemini') {
    throw new Error(`Motor de auditoria inválido: '${motor}'. Motores suportados: 'ollama' ou 'gemini'.`);
  }

  if (!regime || !regime.trim()) {
    throw new Error('O regime tributário do adquirente é obrigatório para a auditoria de créditos.');
  }

  const selectedSet = selectedIndices instanceof Set ? selectedIndices : new Set(selectedIndices || []);
  const itensSelecionados = (extracao.itens || []).filter((item) => selectedSet.has(item.index));

  if (itensSelecionados.length === 0) {
    throw new Error('A lista de itens selecionados para auditoria não pode estar vazia (itensSelecionados.length === 0).');
  }

  const ufFinal = ufDestino || extracao.destinatario?.uf || 'SP';

  return {
    motor,
    modelo: motor === 'ollama' ? (modelo || 'qwen2.5:7b') : 'gemini-3.8-flash',
    contextoAdquirente: {
      regime: regime.trim(),
      finalidade: (finalidade || 'Revenda/Comercialização').trim(),
      ufDestino: ufFinal.trim().toUpperCase(),
    },
    documentoContexto: {
      emitenteCnpj: extracao.emitente?.cnpj,
      emitenteNome: extracao.emitente?.nome,
      emitenteUf: extracao.emitente?.uf,
      emitenteCrt: extracao.emitente?.crt,
      chaveAcesso: extracao.identificacao?.chaveAcesso,
      numeroNf: extracao.identificacao?.numero,
      serieNf: extracao.identificacao?.serie,
      dataEmissao: extracao.identificacao?.dataEmissao,
      naturezaOperacao: extracao.identificacao?.naturezaOperacao,
      tipoDocumento: extracao.tipoDocumento,
    },
    itensSelecionados,
  };
}

/* =========================================================================
 * CONVERSÃO PARA O MOTOR DE PRECIFICAÇÃO (ETAPA 3)
 * ========================================================================= */

export interface PrecificacaoItemInput {
  index?: number;
  codigo: string;
  descricao: string;
  ncm: string;
  cest?: string;
  /** CEST literal declarado no XML (<prod><CEST>), preservado mesmo se o motor sanear ou preencher ausente. */
  cestDeclaradoXml?: string;
  /** Código de Benefício Fiscal declarado na NF-e (<prod><cBenef>). */
  cBenef?: string;
  cfop: string;
  cfopEntradaMapeado?: string;
  destinacao?: DestinacaoMercadoria;
  tipoEstabelecimento?: 'comercio' | 'industria';
  cClassTrib?: string;
  cstIbsCbs?: string;
  cstIcms?: string;
  csosn?: string;
  origemMercadoria?: string;
  crtEmitente?: '1' | '2' | '3' | '4';
  modFrete?: '0' | '1' | '2' | '3' | '4' | '9';
  pesoBruto?: number;
  pRedBC?: number;
  pRedBCST?: number;
  vICMSDeson?: number;
  motDesICMS?: string;
  pMVAST?: number;
  infAdProd?: string;
  aliquotaCreditoIcmsSimplesPct?: number;
  temSt?: boolean;
  pisCofinsMonofasico?: boolean;
  cstPisCofins?: string;
  baseReduzidaSaidaPct?: number;
  ufOrigem?: string;
  ufDestino?: string;
  /** Data do fato gerador da entrada (YYYY-MM-DD), para blindar transição 2026 -> 2027. */
  dataFatoGerador?: string;
  quantidade: number;
  valorBrutoEntrada: number;
  freteSeguroOutrasEntrada: number;
  descontoIncondicionalEntrada: number;
  ipiEntrada: number;
  icmsStEntrada: number;
  fcpStEntrada?: number;
  iiEntrada: number;
  isEntrada: number;
  credIcmsEntrada: number;
  credPisCofinsEntrada: number;
  credCbsEntrada: number;
  credIbsEntrada: number;
  auditoriaCreditos?: ClassificacaoTripartidaCreditos;
  detalhesTributos?: {
    pICMS?: number;
    vICMS?: number;
    pICMSST?: number;
    vICMSST?: number;
    pIPI?: number;
    vIPI?: number;
    vII?: number;
    cstPis?: string;
    pPIS?: number;
    vPIS?: number;
    cstCofins?: string;
    pCOFINS?: number;
    vCOFINS?: number;
    pIBSUF?: number;
    pIBSMun?: number;
    pIBS?: number;
    vIBS?: number;
    pCBS?: number;
    vCBS?: number;
    vBCIbsCbs?: number;
    pIS?: number;
    vIS?: number;
  };
  freteCteFobRateado?: number;
  cmvLiquidoUnitarioAuditado?: number;
  itemAuditado?: ItemFiscalAuditado;
}

/**
 * Converte um item extraído da NF-e para a estrutura canônica de precificação.
 * Garante retenção de 100% dos dados sensíveis sem truncamento.
 */
export function converterItemExtracaoParaPrecificacao(
  item: ExtractedItem,
  opts?: {
    credIcmsEstimado?: number;
    destinacao?: DestinacaoMercadoria;
    ufOrigem?: string;
    ufDestino?: string;
    modFrete?: '0' | '1' | '2' | '3' | '4' | '9';
    crtEmitente?: '1' | '2' | '3' | '4';
    tipoEstabelecimento?: 'comercio' | 'industria';
    regimeAdquirente?: RegimeAdquirente;
    ehIndustria?: boolean;
    statusExtincaoRtc?: StatusExtincaoDebitoFornecedor;
    emitenteSnIsentoPr?: boolean;
    percentualEstornoAnexoVI?: number;
    usoPessoal?: boolean;
    dataFatoGerador?: string;
  }
): PrecificacaoItemInput {
  const t = item.tributos || {};
  const vFrete = item.vFrete ?? 0;
  const vSeg = item.vSeg ?? 0;
  const vOutro = item.vOutro ?? 0;
  const freteOutros = Number((vFrete + vSeg + vOutro).toFixed(2));
  const vDesc = item.vDesc ?? 0;

  const ipi = t.vIPI ?? 0;
  const icmsSt = t.vICMSST ?? 0;
  const ii = t.vII ?? 0;
  const isVal = t.vIS ?? 0;

  const destinacaoNorm = normalizarDestinacaoParaCfopEntrada(opts?.destinacao);
  const destinacao =
    destinacaoNorm === 'revenda'
      ? 'comercializacao'
      : destinacaoNorm || opts?.destinacao || 'comercializacao';
  const ufOrigem = opts?.ufOrigem || 'PR';
  const ufDestino = opts?.ufDestino || 'PR';
  const cfopEntradaInfo = mapearCfopEntrada(item.cfop, destinacao as any, ufOrigem, ufDestino);
  const cfopEntradaEfetivo =
    resolverCfopEntradaEscrituracao({
      cfopEmitente: item.cfop,
      destinacao: destinacaoNorm || destinacao,
      ufOrigem,
      ufDestino,
      cstIcms: t.cstIcms,
      csosn: t.csosn,
      vIcmsSt: t.vICMSST,
    }) ||
    item.cfopEntradaMapeado ||
    cfopEntradaInfo.cfopEntrada;

  const temSt =
    cfopEntradaInfo.temSt ||
    icmsSt > 0 ||
    ['10', '30', '60', '70'].includes(t.cstIcms || '') ||
    ['201', '202', '203', '500'].includes(t.csosn || '');

  // Classificação Tripartida de Créditos (ADR003 / CPC 16 / LC 214/2025)
  const regimeAdquirente: RegimeAdquirente = opts?.regimeAdquirente || 'LUCRO_REAL';
  const auditoriaCreditos = classificarCreditosItemEntrada({
    vProd: item.vProd || 0,
    vFrete,
    vSeg,
    vOutro,
    vDesc,
    vIPI: ipi,
    vICMS: t.vICMS ?? opts?.credIcmsEstimado ?? 0,
    vICMSST: icmsSt,
    vPIS: t.vPIS ?? 0,
    vCOFINS: t.vCOFINS ?? 0,
    vIBS: t.vIBS ?? 0,
    vCBS: t.vCBS ?? 0,
    vCredICMSSN: t.vCredICMSSN ?? 0,
    pCredSN: t.pCredSN,
    crtEmitente: item.crtEmitente ?? opts?.crtEmitente,
    emitenteSnIsentoPr: opts?.emitenteSnIsentoPr,
    temSt,
    percentualEstornoAnexoVI: opts?.percentualEstornoAnexoVI,
    regimeAdquirente,
    destinacao: destinacao as any,
    ehIndustria: opts?.ehIndustria ?? (opts?.tipoEstabelecimento === 'industria'),
    usoPessoal: opts?.usoPessoal,
    statusExtincaoFornecedor: opts?.statusExtincaoRtc,
  });

  const credIcms = auditoriaCreditos.creditoEfetivadoCusto.icmsProprio;
  const credPisCofins = Number((auditoriaCreditos.creditoEfetivadoCusto.pis + auditoriaCreditos.creditoEfetivadoCusto.cofins).toFixed(2));
  const credCbs = auditoriaCreditos.creditoEfetivadoCusto.cbs;
  const credIbs = auditoriaCreditos.creditoEfetivadoCusto.ibs;
  const pisCofinsMonofasico =
    t.cstPis === '04' ||
    t.cstCofins === '04' ||
    detectarMonofasiaPisCofins(item.ncm).ehMonofasico;

  return {
    index: item.index,
    codigo: item.cProd || `ITEM-${item.index}`,
    descricao: item.xProd,
    ncm: item.ncm,
    cest: item.cest,
    cfop: item.cfop,
    cfopEntradaMapeado: cfopEntradaEfetivo,
    destinacao,
    tipoEstabelecimento: opts?.tipoEstabelecimento || 'comercio',
    cClassTrib: t.cClassTrib,
    cstIbsCbs: t.cstIbsCbs,
    cstIcms: t.cstIcms,
    csosn: t.csosn,
    origemMercadoria: item.origemMercadoria ?? (t.orig !== undefined ? String(t.orig) : undefined),
    crtEmitente: item.crtEmitente ?? opts?.crtEmitente,
    modFrete: item.modFrete ?? opts?.modFrete,
    pesoBruto: item.pesoBruto,
    pRedBC: item.pRedBC ?? t.pRedBC,
    pRedBCST: item.pRedBCST ?? t.pRedBCST,
    vICMSDeson: item.vICMSDeson ?? t.vICMSDeson,
    motDesICMS: item.motDesICMS ?? t.motDesICMS,
    pMVAST: item.pMVAST ?? t.pMVAST,
    infAdProd: item.infAdProd,
    aliquotaCreditoIcmsSimplesPct: item.aliquotaCreditoIcmsSimplesPct,
    temSt,
    pisCofinsMonofasico,
    cstPisCofins: t.cstPis || t.cstCofins,
    ...(opts?.dataFatoGerador ? { dataFatoGerador: opts.dataFatoGerador } : {}),
    quantidade: item.qCom > 0 ? item.qCom : 1,
    valorBrutoEntrada: item.vProd,
    freteSeguroOutrasEntrada: freteOutros,
    descontoIncondicionalEntrada: vDesc,
    ipiEntrada: ipi,
    icmsStEntrada: icmsSt,
    iiEntrada: ii,
    isEntrada: isVal,
    credIcmsEntrada: credIcms,
    credPisCofinsEntrada: credPisCofins,
    credCbsEntrada: credCbs,
    credIbsEntrada: credIbs,
    auditoriaCreditos,
    detalhesTributos: {
      pICMS: t.pICMS,
      vICMS: t.vICMS,
      pICMSST: t.pICMSST,
      vICMSST: t.vICMSST,
      pIPI: t.pIPI,
      vIPI: t.vIPI,
      vII: t.vII,
      cstPis: t.cstPis,
      pPIS: t.pPIS,
      vPIS: t.vPIS,
      cstCofins: t.cstCofins,
      pCOFINS: t.pCOFINS,
      vCOFINS: t.vCOFINS,
      pIBSUF: t.pIBSUF,
      pIBSMun: t.pIBSMun,
      pIBS: t.pIBS,
      vIBS: t.vIBS,
      pCBS: t.pCBS,
      vCBS: t.vCBS,
      vBCIbsCbs: t.vBCIbsCbs,
      pIS: t.pIS,
      vIS: t.vIS,
    },
  };
}

export function resolverDescricaoComercialItem(
  xProd?: string | null,
  infAdProd?: string | null
): { titulo: string; subtituloAnTT?: string } {
  const xProdTrim = String(xProd ?? '').trim();
  const infTrim = String(infAdProd ?? '').trim();
  if (/^ONU\s+\d+/i.test(xProdTrim) && infTrim.length > 0) {
    return { titulo: infTrim, subtituloAnTT: xProdTrim };
  }
  return { titulo: xProdTrim || infTrim || '' };
}

export interface ParametrizacaoItemInput {
  codigoProduto: string;
  descricao: string;
  /** Informações adicionais do produto (<det><infAdProd>) para nomes comerciais reais. */
  infAdProd?: string;
  ncm: string;
  cest?: string;
  cfopOrigem: string;
  cfopEntradaSugerido: string;
  cfopSaidaSugerido: string;
  cstIcmsOrigem?: string;
  csosnOrigem?: string;
  cClassTribSugerido?: string;
  cstIbsCbsSugerido?: string;
  reducaoIbsCbsPct: number;
  beneficioIcmsPr?: string;
  pRedBC?: number;
  percentualDiferimento?: number;
  fcpPct: number;
  valorUnitario: number;
  quantidade: number;
  itemAuditado?: ItemFiscalAuditado;
  custoCpc16?: CustoCpc16Segregado;
}

/**
 * Converte um item auditado da NF-e para a estrutura consumida pela aba Parametrizar ERP.
 * Client e Server safe (sem módulos Node).
 */
export function converterItemExtracaoParaParametrizacao(
  item: ExtractedItem,
  opts?: {
    ufOrigem?: string;
    ufDestino?: string;
    crtEmitente?: string;
    regimeDestinatario?: any;
    destinacao?: any;
    marco?: any;
  }
): ParametrizacaoItemInput {
  const ufOrigem = (opts?.ufOrigem || 'PR').toUpperCase();
  const ufDestino = (opts?.ufDestino || 'PR').toUpperCase();
  const destinacaoNorm = normalizarDestinacaoParaCfopEntrada(opts?.destinacao);
  const destinacao =
    destinacaoNorm === 'revenda'
      ? 'comercializacao'
      : destinacaoNorm || opts?.destinacao || 'comercializacao';
  const t = item.tributos || {};

  // Mapeamento CFOP entrada e saída sugeridos (A0-07: destinação recalculada prevalece)
  const cfopInfo = mapearCfopEntrada(item.cfop, destinacao, ufOrigem, ufDestino);
  const cfopEntradaSugerido =
    resolverCfopEntradaEscrituracao({
      cfopEmitente: item.cfop,
      destinacao: destinacaoNorm || destinacao,
      ufOrigem,
      ufDestino,
      cstIcms: t.cstIcms,
      csosn: t.csosn,
      vIcmsSt: t.vICMSST,
    }) ||
    cfopInfo.cfopEntrada ||
    item.cfopEntradaMapeado ||
    '1102';

  // Derivação simples de CFOP de saída correspondente
  let cfopSaidaSugerido = '5102';
  if (ufOrigem !== ufDestino) {
    cfopSaidaSugerido = cfopInfo.temSt ? '6403' : '6102';
  } else {
    cfopSaidaSugerido = cfopInfo.temSt ? '5403' : '5102';
  }

  // Detecção O(1) de benefícios fiscais
  const reducoes = detectarReducoesFiscaisPorNcm(item.ncm, ufDestino, opts?.marco);
  const fcp = obterFcpPorUf(ufDestino, opts?.marco);

  const cClassTribSugerido = t.cClassTrib || reducoes?.reforma?.cClassTrib;
  const reducaoIbsCbsPct = reducoes?.reforma?.reducaoIbsCbsPct ?? 0;
  const cstIbsCbsSugerido = t.cstIbsCbs || (reducaoIbsCbsPct === 100 ? '02' : reducaoIbsCbsPct > 0 ? '01' : '01');

  let beneficioIcmsPr: string | undefined;
  let pRedBC = item.pRedBC ?? t.pRedBC;
  let percentualDiferimento: number | undefined;

  if (reducoes?.icms) {
    beneficioIcmsPr = reducoes.icms.convenioCorrelato;
    if (reducoes.icms.diferimentoPct) {
      percentualDiferimento = reducoes.icms.diferimentoPct;
    }
  }

  return {
    codigoProduto: item.cProd || `ITEM-${item.index}`,
    descricao: item.xProd,
    infAdProd: item.infAdProd,
    ncm: item.ncm,
    cest: item.cest,
    cfopOrigem: item.cfop,
    cfopEntradaSugerido,
    cfopSaidaSugerido,
    cstIcmsOrigem: t.cstIcms,
    csosnOrigem: t.csosn,
    cClassTribSugerido,
    cstIbsCbsSugerido,
    reducaoIbsCbsPct,
    beneficioIcmsPr,
    pRedBC,
    percentualDiferimento,
    fcpPct: fcp,
    valorUnitario: item.vUnCom,
    quantidade: item.qCom > 0 ? item.qCom : 1,
  };
}

