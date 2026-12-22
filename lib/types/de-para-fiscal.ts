/**
 * Contrato Canônico De-Para Unificado (Auditoria XML de Entrada, Parametrização ERP de Saída e Lote).
 * 100% isomórfico (zero imports de node:* ou camadas de UI/rotas).
 */

import type { RastreabilidadeSnapshotFiscal } from '../fiscal/saneamento-ncm';

export type TrilhaDePara = 'ENTRADA_XML' | 'SAIDA_ERP' | 'LOTE_CADASTRO';

export type SeveridadeDePara = 'BLOQUEANTE' | 'ALERTA' | 'PENDENCIA_COBERTURA' | 'CONFORME';

export type ResponsavelPassoConformidade = 'FISCAL' | 'ERP' | 'FORNECEDOR' | 'CONTABIL';

export interface CampoComparativoDePara {
  campo: string;
  valorAtual: string;
  valorRecomendado: string;
  divergente: boolean;
  justificativa: string;
}

export interface OcorrenciaDePara {
  codigo: string;
  severidade: SeveridadeDePara;
  titulo: string;
  detalhe: string;
  baseLegal: string;
  impactoEstimado: string;
}

export interface PassoConformidade {
  ordem: number;
  acao: string;
  responsavel: ResponsavelPassoConformidade;
  codigoAjusteEfd?: string;
  observacao?: string;
}

export interface AliquotasVigentesDePara {
  anoCalendario: number;
  icmsInternoBasePrPct: number;
  fecopPct: number;
  icmsTotalPrPct: number;
  marcacaoFecopErp?: string;
  icmsInterestadualEsperadoPct?: number;
  stStatus:
    | 'SUJEITO_ST'
    | 'EXCLUIDO_ST_PR'
    | 'PENDENTE_CONFERENCIA_ANEXO_IX'
    | 'MONOFASICO_AD_REM'
    | 'NAO_LISTADO_TABELA_PARCIAL'
    | 'NAO_APLICAVEL';
  cestDivergente?: boolean;
  stRetidaIndevidamente?: boolean;
  segmentosConflitantes?: string[];
  valorRiscoStEstimado?: number;
  protocoloRevogado?: string;
  mvaEstimadaPendenteConfirmacao?: boolean;
  mvaOriginalPct: number;
  coeficienteRedutorMvaPct?: number;
  mvaBaseAntesAjustePct?: number;
  mvaAjustadaPct?: number;
  tipoMvaAplicada?: 'original_conv_35_2011' | 'ajustada' | 'original_interna' | 'nao_aplicavel';
  decretoExclusaoSt?: string;
  coberturaParcialMvaSt?: boolean;
  difalAplicavel: boolean;
  difalAliquotaPct?: number;
  difalBaseCalculoTipo?: 'base_dupla' | 'base_unica' | 'nao_aplicavel';
  regimeTributario: string;
  pisCofinsOuSimples: {
    modalidade:
      | 'PIS_COFINS_CUMULATIVO'
      | 'PIS_COFINS_NAO_CUMULATIVO'
      | 'SIMPLES_NACIONAL_DAS'
      | 'SIMPLES_HIBRIDO'
      | 'EXTINTO_CBS_2027';
    cstPisCofins: string;
    aliqPisPct: number;
    aliqCofinsPct: number;
    observacao?: string;
  };
  reformaTributaria: {
    cstIbsCbs: string;
    cClassTrib: string;
    reducaoIbsCbsPct: number;
    aliqCbsPct: number;
    aliqIbsPct: number;
    sujeitoIs: boolean;
    aliqIsPct: number;
    enquadramentoPendente: boolean;
    requerConferenciaAnexoIX?: boolean;
  };
  consultaSefaPr48_2026Aplicavel: boolean;
  observacaoConsultaSefaPr48_2026?: string;
}

export interface OpcaoIbsCbsSugerida {
  cstIbsCbs: string;
  cClassTrib: string;
  descricao: string;
  reducaoPct: number;
  requerConfirmacaoManual: boolean;
  observacaoRegime?: string;
}

export interface SugestaoClassificacaoCandidato {
  rank: number;
  ncm: string;
  ncmFormatado: string;
  descricaoOficialNcm: string;
  hierarquiaNcm: string[];
  scoreAderencia: number;
  evidenciaLegal: string[];
  alertaConflitoNatureza?: string;
  ponderacaoAtividadeAplicada?: string;
  cestSugerido: string | null;
  statusStPr: AliquotasVigentesDePara['stStatus'];
  decretoExclusaoSt?: string;
  cfopSaidaSugerido: string;
  cstCsosnSaidaSugerido: string;
  cBenefSugerido: string;
  aliquotaIcmsPrBase: number;
  fecopPct: number;
  mvaOriginalPct: number;
  opcoesIbsCbs: OpcaoIbsCbsSugerida[];
  requerConfirmacaoManual: boolean;
}

export interface ItemDeParaFiscal {
  id: string;
  trilha: TrilhaDePara;
  codigoProduto: string;
  descricaoProduto: string;
  ncmEscrituradoEntrada?: string;
  ncmAtual: string;
  ncmRecomendado: string;
  severidade: SeveridadeDePara;
  camposComparativos: CampoComparativoDePara[];
  aliquotasVigentes: AliquotasVigentesDePara;
  ocorrencias: OcorrenciaDePara[];
  playbookConformidade: PassoConformidade[];
  coberturaTabelasPr: {
    cbenefCoberto: boolean;
    mvaStCoberto: boolean;
    observacao?: string;
  };
  sugestoesDeterministicas?: SugestaoClassificacaoCandidato[];
}

export interface ResumoKpisDePara {
  totalItens: number;
  bloqueantes: number;
  alertas: number;
  pendenciasCobertura: number;
  conformes: number;
  totalOcorrencias: number;
  total?: number;
  conforme?: number;
  bloqueante?: number;
  alerta?: number;
  pendenciaCobertura?: number;
  percentualConformidade?: number;
}

export interface DivergenciaCnpjDestinatario {
  cnpjDestinatarioXml: string;
  razaoSocialDestinatarioXml?: string;
  cnpjEmpresaAtiva: string;
  razaoSocialEmpresaAtiva?: string;
  regimeSimulado?: string;
  mensagem: string;
}

export interface RelatorioDeParaConsolidado {
  versaoContrato: '1.0.0';
  geradoEm: string;
  trilha: TrilhaDePara;
  operacao: {
    empresaRazaoSocial?: string;
    empresaCnpj?: string;
    regimeTributario: string;
    ufOrigem: string;
    ufDestino: string;
    anoCalendario: number;
    dataFatoGerador: string;
    chaveNfe?: string;
    divergenciaCnpjDestinatario?: DivergenciaCnpjDestinatario;
  };
  rastreabilidadeSnapshot: RastreabilidadeSnapshotFiscal & {
    metaVersao?: string | null;
    rtcMode?: string;
  };
  resumoKpis: ResumoKpisDePara;
  itens: ItemDeParaFiscal[];
}
