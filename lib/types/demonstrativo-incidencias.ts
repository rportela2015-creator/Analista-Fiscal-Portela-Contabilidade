/**
 * Contratos Canônicos do Demonstrativo Consolidado de Incidências na Entrada (4 Pilares):
 *   Pilar A — Impostos Destacados/Retidos no XML (Origem — Imutável)
 *   Pilar B — Débitos Devidos na Entrada Apurados pelo Motor (A Recolher / A Confirmar Pagamento)
 *   Pilar C — Destino Contábil CPC 16 (Recuperável × Custo para Precificação)
 *   Pilar D — Parametrização Completa de Saída para ERP (Projeção Futura)
 *
 * 100% isomórfico (DEP-1): zero imports de `node:*`, `components/*` ou `app/*`.
 */

import type { IncidenciaTributariaItemCpc16 } from '../custos';
import type { ExtractedInvoiceData } from '../extrator-nfe-types';
import type { DestinacaoMercadoria } from '../marco-legal';
import type { CriticaEntradaNfe } from '../fiscal/auditoria-criticas-entrada';
import type {
  FormaRecolhimentoPr,
  OrigemDataPrazoPr,
  StatusRetencaoStOrigem,
  StatusStBinomioPr,
  TributoArrecadacaoPr,
} from './motor-tributario';

export type { CriticaEntradaNfe };

export type StatusCalculoDebitoEntrada =
  | 'CALCULADO_COM_REGRA_CONFIRMADA'
  | 'NAO_DEVIDO_COM_FUNDAMENTO_CONFIRMADO'
  | 'RETENCAO_ORIGEM_CONFORME'
  | 'RETENCAO_ORIGEM_A_MENOR'
  | 'RETENCAO_ORIGEM_A_MAIOR'
  | 'RETENCAO_INDEVIDA_ITEM_EXCLUIDO'
  | 'BLOQUEADO_ENQUADRAMENTO_PENDENTE';

export type VereditoConsolidadoIncidencias =
  | 'SEM_RECOLHIMENTO_DEVIDO'
  | 'RECOLHIMENTO_DEVIDO_A_CONFIRMAR'
  | 'RECOLHIMENTO_COM_PENDENCIAS'
  | 'APURACAO_PENDENTE_BLOQUEADA';

export interface ImpostosXmlItemIncidencia {
  vIcmsProprio: number;
  pIcms: number;
  vIpi: number;
  vIcmsStRetido: number;
  vFcpSt: number;
  vPis: number;
  vCofins: number;
  vIbs: number;
  vCbs: number;
  vIs: number;
  totalDestacadoXml: number;
  statusRetencaoOrigem?: StatusRetencaoStOrigem;
  valorStEsperadoOrigem?: number;
  diferencaStOrigem?: number;
}

export interface DebitosEntradaItemIncidencia {
  valorIcmsStEntrada: number;
  valorComplementoStEntrada: number;
  valorAntecipacaoArt16: number;
  valorDifalBaseDupla: number;
  valorFecopEntrada: number;
  totalDevidoEntradaItem: number;
  valorRiscoPendenteItem: number;
  statusSt: StatusStBinomioPr;
  statusCalculo: StatusCalculoDebitoEntrada;
  formaRecolhimento: FormaRecolhimentoPr | null;
  competenciaApuracao?: string;
  vencimentoGuia?: string;
  vencimentoDestda?: string;
  origemDataPrazo?: OrigemDataPrazoPr;
  fundamentacaoLegal: string;
  memoriaCalculo: string[];
  alertas: string[];
}

export interface DestinoContabilCpc16ItemIncidencia {
  incidenciasDetalhadas: IncidenciaTributariaItemCpc16[];
  totalRecuperavel: number;
  totalCiap1_48: number;
  totalCustoTributarioPorFora: number;
  totalCustoTributarioEmbutidoVProd: number;
  cmvTotal: number;
  cmvUnitario: number;
  cmvUnitarioPrecisao4: number;
  ehBonificacaoOuAmostraGratuita: boolean;
  justificativaCpc16: string;
}

export interface ReformaSaidaErpItem {
  cstIbsCbsSaida: string;
  cClassTribSaida: string;
  aliqIbsSaidaPct: number;
  aliqCbsSaidaPct: number;
  reducaoIbsCbsPct: number;
  dispensadoSimples2026: boolean;
  pendenteConfirmacaoDep6: boolean;
  observacao: string;
}

export interface ParametrizacaoSaidaErpItem {
  ncmSaida: string;
  cestSaida: string | null;
  sujeitoStNaSaida: boolean;
  cfopSaidaInternaPr: string;
  cfopSaidaInterestadualB2B: string;
  cfopSaidaInterestadualB2C: string;
  alertaAdrcStInterestadual?: string;
  cstCsosnSaidaInternaB2C: string;
  cstCsosnSaidaInternaB2B: string;
  aliquotaIcmsSaidaPrPct: number;
  aliquotaIcmsSaidaInternaB2BPct: number;
  fecopSaidaPct: number;
  cBenefSaidaPr: string | null;
  cBenefSaidaB2B: string | null;
  cstPisCofinsSaida: string;
  cstIpiSaida: string;
  reformaSaida: ReformaSaidaErpItem;
  segregacaoPgdasD: string;
  cmvUnitarioCpc16: number;
  orientacaoImutabilidadeXml: string;
}

export interface ItemDemonstrativoIncidencia {
  // Pilar A — Identificação & XML (Origem — Imutável)
  nItem: number;
  cProd: string;
  cEAN?: string;
  xProd: string;
  ncmEntradaXml: string;
  cestXml?: string;
  cfopXml: string;
  cfopEntradaSugerido?: string;
  cstCsosnXml: string;
  orig: number;
  uCom: string;
  qCom: number;
  vProd: number;
  vDesc: number;
  vFrete: number;
  vSeg: number;
  vOutro: number;
  destinacao: DestinacaoMercadoria;
  impostosXml: ImpostosXmlItemIncidencia;
  // Pilar B — Débitos Devidos na Entrada
  debitosEntrada: DebitosEntradaItemIncidencia;
  // Pilar C — Destino Contábil CPC 16
  destinoContabilCpc16: DestinoContabilCpc16ItemIncidencia;
  // Pilar D — Parametrização Completa de Saída para ERP
  parametrizacaoSaidaErp: ParametrizacaoSaidaErpItem;
}

export interface GuiaRecolhimentoConsolidada {
  tributo: TributoArrecadacaoPr;
  rotuloTributo: string;
  cnpjObrigado: string;
  documento: string;
  codigoReceita: string | null;
  statusCodigoReceita: 'CONFERIR_PORTAL_SEFA_PR' | 'CONFIRMADO';
  orientacaoCodigoReceita: string;
  foraDoDas: boolean;
  declaracao: 'DeSTDA' | 'EFD-ICMS/IPI';
  competenciaApuracao: string;
  vencimentoGuia: string;
  vencimentoDestda?: string;
  origemDataPrazo: OrigemDataPrazoPr;
  itensAbrangidos: number[];
  qtdItens: number;
  baseCalculoTotal: number;
  valorPrincipalTotal: number;
  baseLegal: string;
  urlOficial: string;
  statusPagamento: 'A_CONFIRMAR_PAGAMENTO';
}

export interface ItemPendenteDemonstrativo {
  nItem: number;
  cProd: string;
  xProd: string;
  ncmEntradaXml: string;
  cestXml?: string;
  statusCalculo: 'BLOQUEADO_ENQUADRAMENTO_PENDENTE' | 'RETENCAO_INDEVIDA_ITEM_EXCLUIDO';
  valorRiscoEstimado: number;
  segmentosConflitantes?: string[];
  motivo: string;
  acaoRecomendada: string;
}

export interface DivergenciaEmpresaAtivaIncidencias {
  divergente: boolean;
  cnpjEmpresaAtiva?: string;
  bloqueioGuiaAutomatica: boolean;
  aviso?: string;
}

export interface ResumoFinanceiroDemonstrativoIncidencias {
  totalDestacadoXml: number;
  totalStRetidoXml: number;
  totalDevidoEntradaDefinitivo: number;
  /** Soma exclusivamente itens `BLOQUEADO_ENQUADRAMENTO_PENDENTE` (não inclui retenção indevida já destacada no XML do fornecedor). */
  totalRiscoPendente: number;
  totalRecuperavelCpc16: number;
  totalCiap1_48Cpc16: number;
  totalCustoTributarioPorForaCpc16: number;
  totalCustoTributarioEmbutidoVProdCpc16: number;
  cmvConsolidadoCpc16: number;
}

export interface DemonstrativoIncidenciasNfe {
  versaoContrato: '1.0.0';
  geradoEm: string;
  chaveAcesso?: string;
  numeroNota?: string;
  serieNota?: string;
  dataEmissao: string;
  dataEntradaFisicaPR?: string;
  origemDataPrazo: OrigemDataPrazoPr;
  competenciaApuracao: string;
  ufOrigem: string;
  ufDestino: string;
  regimeDestinatario: string;
  crtDestinatario: '1' | '2' | '3' | '4';
  anoSaidaProjetado: number;
  destinatarioXml: {
    cnpj: string;
    razaoSocial?: string;
    uf: string;
    ie?: string;
  };
  divergenciaEmpresaAtiva: DivergenciaEmpresaAtivaIncidencias;
  resumoFinanceiro: ResumoFinanceiroDemonstrativoIncidencias;
  guiasAPagar: GuiaRecolhimentoConsolidada[];
  itensPendentes: ItemPendenteDemonstrativo[];
  itens: ItemDemonstrativoIncidencia[];
  vereditoConsolidado: VereditoConsolidadoIncidencias;
  alertasConsolidados: string[];
  criticasEntrada: CriticaEntradaNfe[];
}

export interface ParametrosDemonstrativoIncidenciasEntrada {
  extracao: ExtractedInvoiceData | Record<string, any>;
  empresaDestinataria?: {
    cnpj?: string | null;
    razaoSocial?: string | null;
    uf?: string | null;
    regimeTributario: string;
    crt?: '1' | '2' | '3' | '4' | number | null;
    inscritoEstadualPR?: boolean;
    tipoEstabelecimento?: 'comercio' | 'industria';
    simplesHibrido2027?: boolean;
    faixaIsentaPrSimples?: boolean;
    diferimentoParcialArt28?: boolean;
  };
  destinacaoPadrao?: DestinacaoMercadoria;
  destinacaoPorItem?: Record<string | number, DestinacaoMercadoria>;
  dataEntradaFisicaPR?: string;
  dataReferenciaPrazo?: string;
  incluirIbsCbsBcIcms?: boolean;
  aplicarDiferimentoParcialArt16?: boolean;
  aplicarCarga12Art16SN?: boolean;
  anoSaidaProjetado?: number;
  ncmSaneadoPorItem?: Record<string | number, string>;
  cClassTribConfirmadoPorItem?: Record<string | number, { cstIbsCbs: string; cClassTrib: string; reducaoPct?: number }>;
  geradoEm?: string;
}
