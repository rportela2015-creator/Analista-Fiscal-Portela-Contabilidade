/**
 * Contrato Canônico Único da Ponte Fiscal:
 * Empresa Ativa (bitemporal dhEmi) -> Auditoria de Entrada (NF-e + CT-e FOB) -> Parametrização ERP -> Precificação.
 *
 * Elimina perda silenciosa de contexto entre abas, segrega custos segundo o CPC 16 (R1) com aritmética
 * DecimalHalfEven (`lib/math/decimal-fiscal.ts`), aplica exclusão do ICMS da base de PIS/COFINS
 * (Lei nº 14.592/2023), suporta NT 2026.008 v1.01 sem dupla contagem de IBS/CBS e preserva flags
 * de confirmação de destinação / Anexo IX e bloqueios do Simples Nacional (LC 123/06 e faixa isenta PR <= R$ 360k).
 */

import type Decimal from 'decimal.js';
import { DecimalHalfEven, r2HalfEven, somarDecimaisRfb } from '../math/decimal-fiscal';
import {
  detectarMonofasiaPisCofins,
  resolverTributacaoSaida,
} from '../fiscal/matriz-tributaria-saida';
import { resolverCfopEntradaEscrituracao } from '../cfop-resolver';
import type { Dataset } from '../data';
import {
  avaliarAderenciaNcm,
  ORIENTACAO_OPERACIONAL_CCE_NCM,
} from '../fiscal/aderencia-ncm';
import type {
  ImpactoSaneamentoNcm,
  SaneamentoNcmAuditado,
} from '../fiscal/saneamento-ncm';
import {
  resolverPerfilVigenteNaData,
  sanitizarCnpj,
  type Empresa,
  type PerfilTributario,
  type RegimeTributario as RegimePerfilTributario,
} from '../fiscal/perfil-tributario';
import {
  classificarCreditosItemEntrada,
  type ClassificacaoTripartidaCreditos,
  type RegimeAdquirente,
  type StatusExtincaoDebitoFornecedor,
} from '../fiscal/credito-tributario';
import { apurarDifalEntradaPR } from '../engine/difal-pr';
import { inferirDestinacaoPorCfop } from '../fiscal/difal-pr';
import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from '../engine/matriz-icms-pr';
import { consultarMvaStPr } from '../engine/tabelas-pr';
import {
  calcularMvaAjustadaInterestadual,
  detectarColisaoSegmentoCest,
  resolverCestMvaSeguro,
} from '../fiscal/cest-mva-resolver';
import { validarCClassTribMedicoAnexoXii } from '../fiscal/refino-cclasstrib-beneficios';
import {
  calcularMvaAjustada,
  mapearCfopEntrada,
  detectarReducoesFiscaisPorNcm,
  obterFcpPorUf,
  type DestinacaoMercadoria,
  type MarcoLegal,
} from '../marco-legal';
import type {
  ExtractedCteData,
  ItemRateioCteResult,
  RateioCteSobreItensResult,
} from '../fiscal/extrator-cte';
import { ratearCteSobreItensNfe } from '../fiscal/extrator-cte';
import type { DiagnosticoDifalEntrada } from './motor-tributario';
import type {
  ExtractedInvoiceData,
  ExtractedItem,
  ParametrizacaoItemInput,
  PrecificacaoItemInput,
} from '../extrator-nfe-types';
import type {
  MapaCicloCreditoPorTributoV4,
  ResultadoConformidadeTecnicaXmlV4,
  ResultadoEnquadramentoTrivalenteV4,
} from './enquadramento-trivalente';

export type RegimeCanonicoEmpresa = 'SN' | 'SN_SUBLIMITE' | 'SN_HIBRIDO' | 'LP' | 'LR' | 'MEI';
export type RegimeMotorPrecificacao = 'simples' | 'simples_hibrido' | 'presumido' | 'real';
export type PerfilAtividadeEmpresa = 'comercio' | 'industria' | 'servico' | 'alimentacao_3_2' | 'rural';
export type DestinacaoExplicita = 'revenda' | 'insumo_industrial' | 'uso_consumo' | 'ativo_imobilizado';

export interface ContextoEmpresaAuditada {
  empresaAtivaInformada: boolean;
  alertaEmpresaNaoSelecionada?: string;
  empresaId?: string;
  cnpj?: string;
  razaoSocial?: string;
  uf: string;
  dataFatoGerador: string; // YYYY-MM-DD (extraída de dhEmi)
  perfilVigenciaId?: string;
  regimeTributario: RegimeCanonicoEmpresa;
  regimeMotor: RegimeMotorPrecificacao;
  regimeAdquirenteCredito: RegimeAdquirente;
  cnaePrincipal?: string;
  cnaesSecundarios: string[];
  perfilAtividade: PerfilAtividadeEmpresa;
  tipoEstabelecimento: 'comercio' | 'industria';
  rotSt: boolean;
  diferimentoParcialArt28: boolean;
  faixaIsentaIcmsPrSn: boolean;
  faturamentoAnualRbt12?: number;
  icmsEfetivoSimplesPct?: number;
  pisEfetivoPct?: number;
  cofinsEfetivoPct?: number;
  inscritoEstadualPR: boolean;
}

export interface CustoCpc16Segregado {
  quantidade: number;
  valorProdutoBruto: number;
  descontoIncondicional: number;
  valorProdutoLiquido: number;
  freteNfe: number;
  seguroNfe: number;
  outrasDespesasNfe: number;
  freteCteFob: number;
  freteCteFobUnitario: number;
  icmsCteFob: number;
  freteSeguroOutrosTotal: number;
  vPisEntrada: number;
  vCofinsEntrada: number;
  vIbsEntrada: number;
  vCbsEntrada: number;
  vIsEntrada: number;
  vFecopSt: number;
  vDifalCalculado: number;
  vFecopDifalCalculado: number;
  vAntecipacao4Pct: number;
  tributosNaoRecuperaveis: {
    ipi: number;
    icmsSt: number;
    icmsStRetidoNfe?: number;
    icmsStEntradaArt11?: number;
    icmsStComplementoOrigem?: number;
    fecopSt: number;
    ii: number;
    impostoSeletivo: number;
    difalOuAntecipacao: number;
    ibsCbsNaoRecuperavel: number;
    total: number;
  };
  creditosRecuperaveis: {
    icmsNfe: number;
    icmsCteFob: number;
    icmsTotal: number;
    pisCofinsNfe: number;
    pisCofinsCteFob: number;
    pisCofinsTotal: number;
    ipi: number;
    ibs: number;
    cbs: number;
    total: number;
  };
  tributosInclusosSemCreditoInformativo: number;
  custoAterrissadoBruto: number;
  cmvLiquidoTotal: number;
  cmvLiquidoUnitario: number;
  cmvLiquidoUnitarioPrecisao4?: number;
  creditoAApropriarArt47?: number;
  glosadoPorDestinacao: boolean;
  motivoGlosa?: string;
  memoriaCalculo: string[];
}

export interface TributacaoEstadualAuditada {
  cfopSaidaFornecedor: string;
  cfopEntradaSugerido: string;
  cfopSaidaSugerido: string;
  aliqIcmsPrBitemporalPct: number;
  fecopPrPct: number;
  sujeitoStPr: boolean;
  cestDivergenteTabelaPr?: boolean;
  excluidoStPr: boolean;
  normaExclusaoStPr?: string;
  mvaOriginalPrPct: number;
  mvaAplicadaPrPct: number;
  tipoMvaPr: 'original_conv_35_2011' | 'ajustada' | 'nao_aplicavel';
  diagnosticoDifal?: DiagnosticoDifalEntrada;
}

export interface TributacaoReformaAuditada {
  cClassTrib?: string;
  cstIbsCbs?: string;
  reducaoIbsCbsPct: number;
  enquadramentoPendente: boolean;
  requerConferenciaAnexoIX: boolean;
  observacaoNormativa?: string;
  /** NT 2026.006 v1.02 / NT 009 v1.02: vinculação da liquidação ao DF-e para Split Payment. */
  vinculacaoSplitPayment?: {
    vinculado: boolean;
    indicadorSplitPayment: boolean;
    valorTotalVinculado: number;
    transacoesCount: number;
    idTransacaoPrincipal?: string;
  };
  /** NT 2026.005 v1.01: apuração IBS/CBS declarada pelo emitente SN (híbrido vs tradicional). */
  regimeIbsCbsEmitenteSn?: 'SIMPLES_HIBRIDO' | 'SIMPLES_TRADICIONAL' | 'REGIME_NORMAL';
}

export interface ItemFiscalAuditado {
  chaveNfe?: string;
  numeroNf?: string;
  serieNf?: string;
  dhEmi: string;
  nItem: number;
  cProd: string;
  xProd: string;
  ncm: string;
  /** NCM original escriturado na NF-e de entrada (imutável para EFD C100/C170). */
  ncmEscrituradoEntrada: string;
  cest?: string;
  uCom: string;
  qCom: number;
  vUnCom: number;
  cfopEntrada: string;
  origTabelaA: number;
  emitCrt: '1' | '2' | '3' | '4';
  emitCnpj?: string;
  emitNome?: string;
  emitSnIsentoPr: boolean;
  ufOrigem: string;
  ufDestino: string;
  cstOuCsosnEntrada: string;
  destinacaoExplicita?: DestinacaoExplicita;
  destinacaoPendenteConfirmacao: boolean;
  alertaDestinacao?: string;
  contextoEmpresa: ContextoEmpresaAuditada;
  custoCpc16: CustoCpc16Segregado;
  tributacaoEstadual: TributacaoEstadualAuditada;
  tributacaoReforma: TributacaoReformaAuditada;
  auditoriaCreditos: ClassificacaoTripartidaCreditos;
  cteFobVinculado: boolean;
  chaveCteFob?: string;
  alertasFiscais: string[];
  saneamentoNcm?: SaneamentoNcmAuditado;
  rawItem?: ExtractedItem;
  /** Campos opcionais v4 (Etapa E3): acoplamento retrocompatível sem quebra da v8.6.0. */
  enquadramentoTrivalenteV4?: ResultadoEnquadramentoTrivalenteV4;
  conformidadeTecnicaXmlV4?: ResultadoConformidadeTecnicaXmlV4;
  cicloCreditoPorTributo?: MapaCicloCreditoPorTributoV4;
}

export interface NotaFiscalAuditadaSessao {
  chaveNfe?: string;
  numeroNf?: string;
  serieNf?: string;
  dhEmi: string;
  emitenteCnpj?: string;
  emitenteNome?: string;
  ufOrigem: string;
  ufDestino: string;
  contextoEmpresa: ContextoEmpresaAuditada;
  cteFob?: ExtractedCteData | null;
  rateioCte?: RateioCteSobreItensResult | null;
  itens: ItemFiscalAuditado[];
  totaisCpc16: {
    valorProdutosBruto: number;
    freteNfeTotal: number;
    freteCteFobTotal: number;
    tributosNaoRecuperaveisTotal: number;
    creditosRecuperaveisTotal: number;
    cmvLiquidoTotal: number;
  };
  alertasGlobais: string[];
}

function dec2(v: number | undefined | null): Decimal {
  const n = Number(v || 0);
  return new DecimalHalfEven(Number.isFinite(n) ? n : 0).toDecimalPlaces(2);
}

function somarDec(vals: Array<Decimal | number | string>): Decimal {
  const str = somarDecimaisRfb(vals.map((v) => (typeof v === 'object' ? v.toFixed(2) : v)));
  return new DecimalHalfEven(str).toDecimalPlaces(2);
}

function extrairCodigoCnae(val: unknown): string | undefined {
  if (!val) return undefined;
  if (typeof val === 'string') {
    const clean = val.trim();
    return clean || undefined;
  }
  if (typeof val === 'object' && val !== null && 'codigo' in val) {
    const c = (val as { codigo?: unknown }).codigo;
    return c ? String(c).trim() : undefined;
  }
  return undefined;
}

/**
 * Infere o perfil de atividade econômica do adquirente a partir do CNAE principal (e secundários).
 */
export function inferirPerfilAtividadePorCnae(
  cnaePrincipal?: string | null,
  cnaesSecundarios?: string[]
): PerfilAtividadeEmpresa {
  const todos = [cnaePrincipal, ...(cnaesSecundarios || [])]
    .map((c) => String(c || '').replace(/\D/g, ''))
    .filter((c) => c.length >= 2);

  if (todos.length === 0) return 'comercio';

  const principal = todos[0];
  const div = Number(principal.slice(0, 2));

  if (div === 56) return 'alimentacao_3_2';
  if (div >= 1 && div <= 3) return 'rural';
  if (div >= 5 && div <= 33) return 'industria';
  if (div >= 45 && div <= 47) return 'comercio';

  return 'servico';
}

function mapearRegimePerfilParaCanonico(
  regime: RegimePerfilTributario | string | undefined,
  hibrido2027?: boolean
): {
  canonico: RegimeCanonicoEmpresa;
  motor: RegimeMotorPrecificacao;
  credito: RegimeAdquirente;
} {
  const norm = String(regime || '').toUpperCase();
  if (norm === 'LUCRO_REAL' || norm === 'REAL' || norm === 'LR') {
    return { canonico: 'LR', motor: 'real', credito: 'LUCRO_REAL' };
  }
  if (norm === 'LUCRO_PRESUMIDO' || norm === 'PRESUMIDO' || norm === 'LP') {
    return { canonico: 'LP', motor: 'presumido', credito: 'LUCRO_PRESUMIDO' };
  }
  if (norm === 'SIMPLES_EXCESSO_SUBLIMITE' || norm === 'SN_SUBLIMITE') {
    return {
      canonico: 'SN_SUBLIMITE',
      motor: hibrido2027 ? 'simples_hibrido' : 'simples',
      credito: hibrido2027 ? 'SIMPLES_HIBRIDO' : 'LUCRO_PRESUMIDO',
    };
  }
  if (norm === 'MEI') {
    return { canonico: 'MEI', motor: 'simples', credito: 'MEI' };
  }
  if (
    norm === 'SIMPLES_HIBRIDO' ||
    norm === 'SN_HIBRIDO' ||
    ((norm === 'SIMPLES_NACIONAL' || norm === 'SIMPLES' || norm === 'SN') && Boolean(hibrido2027))
  ) {
    return { canonico: 'SN_HIBRIDO', motor: 'simples_hibrido', credito: 'SIMPLES_HIBRIDO' };
  }
  return { canonico: 'SN', motor: 'simples', credito: 'SIMPLES_NACIONAL' };
}

export interface ResolverContextoEmpresaInput {
  empresaAtiva?: Empresa | null;
  perfilFallback?: PerfilTributario | null;
  dataEmissao?: string | null;
  regimeFallback?: string | null;
  ufFallback?: string | null;
  tipoEstabelecimentoFallback?: 'comercio' | 'industria';
  cnaeFallback?: string;
  faturamentoAnualRbt12?: number;
  inscritoEstadualPR?: boolean;
}

/**
 * Resolve o contexto fiscal completo da empresa adquirente vigente EXATAMENTE na data `dhEmi`.
 */
export function resolverContextoEmpresaNaData(
  input: ResolverContextoEmpresaInput
): ContextoEmpresaAuditada {
  const dataIso =
    input.dataEmissao && input.dataEmissao.trim()
      ? input.dataEmissao.trim().slice(0, 10)
      : new Date().toISOString().slice(0, 10);

  const empresa = input.empresaAtiva ?? null;

  if (!empresa) {
    const regimes = mapearRegimePerfilParaCanonico(input.regimeFallback || 'presumido');
    const cnaePrinc = input.cnaeFallback;
    const atividade = cnaePrinc
      ? inferirPerfilAtividadePorCnae(cnaePrinc)
      : input.tipoEstabelecimentoFallback === 'industria'
      ? 'industria'
      : 'comercio';
    const tipoEstab =
      input.tipoEstabelecimentoFallback ||
      (atividade === 'industria' ? 'industria' : 'comercio');
    const uf = (input.ufFallback || 'PR').toUpperCase();
    const faixaIsenta =
      uf === 'PR' &&
      regimes.canonico === 'SN' &&
      input.faturamentoAnualRbt12 !== undefined &&
      input.faturamentoAnualRbt12 <= 360000;

    return {
      empresaAtivaInformada: false,
      alertaEmpresaNaoSelecionada:
        'Empresa ativa não selecionada: utilizando regime/CNAE fallback sem validação bitemporal de CNPJ no cadastro.',
      uf,
      dataFatoGerador: dataIso,
      regimeTributario: regimes.canonico,
      regimeMotor: regimes.motor,
      regimeAdquirenteCredito: regimes.credito,
      cnaePrincipal: cnaePrinc,
      cnaesSecundarios: [],
      perfilAtividade: atividade,
      tipoEstabelecimento: tipoEstab,
      rotSt: false,
      diferimentoParcialArt28: false,
      faixaIsentaIcmsPrSn: faixaIsenta,
      faturamentoAnualRbt12: input.faturamentoAnualRbt12,
      inscritoEstadualPR: input.inscritoEstadualPR ?? true,
    };
  }

  const perfilVigente =
    resolverPerfilVigenteNaData(empresa.perfis || [], dataIso) ||
    input.perfilFallback ||
    (empresa.perfis && empresa.perfis[0]) ||
    null;

  const regimes = mapearRegimePerfilParaCanonico(
    perfilVigente?.regimeTributario || input.regimeFallback || 'SIMPLES_NACIONAL',
    perfilVigente?.simplesOptanteHibrido2027
  );

  const meta = (empresa.metadata || {}) as Record<string, unknown>;
  const cnaePrincipal =
    extrairCodigoCnae(empresa.cnaePrincipal) ||
    extrairCodigoCnae(meta.cnaePrincipal) ||
    input.cnaeFallback;

  const rawSec = empresa.cnaesSecundarios ?? (Array.isArray(meta.cnaesSecundarios) ? meta.cnaesSecundarios : []);
  const cnaesSecundarios = (rawSec || [])
    .map(extrairCodigoCnae)
    .filter((c): c is string => Boolean(c));

  const atividade = inferirPerfilAtividadePorCnae(cnaePrincipal, cnaesSecundarios);
  const tipoEstab: 'comercio' | 'industria' =
    atividade === 'industria' ? 'industria' : 'comercio';
  const uf = (empresa.uf || input.ufFallback || 'PR').toUpperCase();
  const rbt12 = input.faturamentoAnualRbt12;
  const icmsEfetivo = perfilVigente?.aliquotasEfetivas?.icmsEfetivo;
  const faixaIsenta =
    uf === 'PR' &&
    regimes.canonico === 'SN' &&
    ((rbt12 !== undefined && rbt12 <= 360000) || icmsEfetivo === 0);

  return {
    empresaAtivaInformada: true,
    empresaId: empresa.id,
    cnpj: sanitizarCnpj(empresa.cnpj),
    razaoSocial: empresa.razaoSocial,
    uf,
    dataFatoGerador: dataIso,
    perfilVigenciaId: perfilVigente?.id,
    regimeTributario: regimes.canonico,
    regimeMotor: regimes.motor,
    regimeAdquirenteCredito: regimes.credito,
    cnaePrincipal,
    cnaesSecundarios,
    perfilAtividade: atividade,
    tipoEstabelecimento: tipoEstab,
    rotSt: Boolean(perfilVigente?.beneficiosParana?.optanteRotSt),
    diferimentoParcialArt28: Boolean(perfilVigente?.beneficiosParana?.diferimentoParcialArt28),
    faixaIsentaIcmsPrSn: faixaIsenta,
    faturamentoAnualRbt12: rbt12,
    icmsEfetivoSimplesPct: icmsEfetivo,
    pisEfetivoPct: perfilVigente?.aliquotasEfetivas?.pisEfetivo,
    cofinsEfetivoPct: perfilVigente?.aliquotasEfetivas?.cofinsEfetivo,
    inscritoEstadualPR:
      input.inscritoEstadualPR ?? Boolean(empresa.inscricaoEstadual && empresa.inscricaoEstadual !== 'ISENTO'),
  };
}

export interface NormalizacaoDestinacaoResult {
  destinacaoExplicita?: DestinacaoExplicita;
  destinacaoParaMotores: DestinacaoMercadoria;
  destinacaoPendenteConfirmacao: boolean;
  alertaDestinacao?: string;
}

/**
 * Normaliza a destinação do item; caso ausente ou ambígua, sinaliza pendência explícita
 * sem assumir isenção nem zerar DIFAL silenciosamente.
 */
export function normalizarDestinacaoExplicita(raw?: string | null): NormalizacaoDestinacaoResult {
  const val = String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s/\\-]+/g, '_')
    .replace(/_+/g, '_');

  if (
    val === 'revenda' ||
    val === 'comercializacao' ||
    val === 'comercio' ||
    val === 'revenda_comercializacao'
  ) {
    return {
      destinacaoExplicita: 'revenda',
      destinacaoParaMotores: 'comercializacao',
      destinacaoPendenteConfirmacao: false,
    };
  }
  if (
    val === 'insumo_industrial' ||
    val === 'insumo' ||
    val === 'industrializacao' ||
    val === 'producao'
  ) {
    return {
      destinacaoExplicita: 'insumo_industrial',
      destinacaoParaMotores: 'industrializacao',
      destinacaoPendenteConfirmacao: false,
    };
  }
  if (val === 'uso_consumo' || val === 'consumo' || val === 'uso_e_consumo' || val === 'uso') {
    return {
      destinacaoExplicita: 'uso_consumo',
      destinacaoParaMotores: 'uso_consumo',
      destinacaoPendenteConfirmacao: false,
    };
  }
  if (val === 'ativo_imobilizado' || val === 'ativo' || val === 'imobilizado') {
    return {
      destinacaoExplicita: 'ativo_imobilizado',
      destinacaoParaMotores: 'ativo_imobilizado',
      destinacaoPendenteConfirmacao: false,
    };
  }

  return {
    destinacaoExplicita: undefined,
    destinacaoParaMotores: 'uso_consumo',
    destinacaoPendenteConfirmacao: true,
    alertaDestinacao:
      'Destinação explícita não informada ou ambígua: confirme se o item é revenda, insumo_industrial, uso_consumo ou ativo_imobilizado (DIFAL preservada por cautela; crédito requer confirmação).',
  };
}

export interface ConstruirItemAuditadoInput {
  item: ExtractedItem;
  documento?: {
    chaveNfe?: string;
    numeroNf?: string;
    serieNf?: string;
    dhEmi?: string;
    naturezaOperacao?: string;
    ufOrigem?: string;
    ufDestino?: string;
    emitCrt?: '1' | '2' | '3' | '4' | string;
    emitCnpj?: string;
    emitNome?: string;
    emitSnIsentoPr?: boolean;
    infCpl?: string;
    regimeIbsCbsSimples?: 'SIMPLES_HIBRIDO' | 'SIMPLES_TRADICIONAL' | 'REGIME_NORMAL';
    vinculacaoPagamentoSplit?: {
      vinculado: boolean;
      indicadorSplitPayment: boolean;
      valorTotalVinculado: number;
      transacoesCount?: number;
      idTransacaoPrincipal?: string;
      transacoes?: Array<{ idTransacao?: string }>;
    };
  };
  contextoEmpresa: ContextoEmpresaAuditada;
  destinacao?: string | null;
  rateioCte?: ItemRateioCteResult | null;
  cteAplicado?: boolean;
  chaveCteFob?: string;
  opcoes?: {
    marco?: MarcoLegal | null;
    ds?: Dataset | null;
    statusExtincaoRtc?: StatusExtincaoDebitoFornecedor;
    recalcularPisCofinsTema69?: boolean;
    aplicarDiferimentoParcialArt16?: boolean;
    aplicarCarga12Art16SN?: boolean;
    incluirIbsCbsBcIcms?: boolean;
    crtDestinatarioOverride?: '1' | '2' | '3' | '4' | number;
    politicaContabilIbsCbs2026?: 'NEUTRO_TESTE' | 'RECONHECER_ATIVO';
    usoPessoal?: boolean;
    dataEntradaFisicaPR?: string;
  };
}

/**
 * Constrói o contrato canônico `ItemFiscalAuditado` integrando empresa ativa bitemporal,
 * item XML, rateio de CT-e FOB, apuração DIFAL PR, matriz ICMS/PR, Reforma LC 214/2025 e CPC 16 R1.
 */
export function construirItemFiscalAuditado(input: ConstruirItemAuditadoInput): ItemFiscalAuditado {
  const { item, documento = {}, contextoEmpresa, rateioCte, opcoes = {} } = input;
  const t = item.tributos || {};
  const alertasFiscais: string[] = [];

  if (!contextoEmpresa.empresaAtivaInformada && contextoEmpresa.alertaEmpresaNaoSelecionada) {
    alertasFiscais.push(contextoEmpresa.alertaEmpresaNaoSelecionada);
  }

  const normDest = normalizarDestinacaoExplicita(input.destinacao);
  if (normDest.destinacaoPendenteConfirmacao && normDest.alertaDestinacao) {
    alertasFiscais.push(normDest.alertaDestinacao);
  }

  const ufOrigem = (documento.ufOrigem || 'PR').toUpperCase();
  const ufDestino = (documento.ufDestino || contextoEmpresa.uf || 'PR').toUpperCase();
  const dhEmi = documento.dhEmi || contextoEmpresa.dataFatoGerador;
  const dataFatoGerador = dhEmi.slice(0, 10);
  const anoFatoGerador = parseInt(dataFatoGerador.slice(0, 4), 10) || 2026;

  const ehCifComFreteItem = item.modFrete === '0' && Number(item.vFrete || 0) > 0;
  const cteDuplicadoCif =
    ehCifComFreteItem && Boolean(input.cteAplicado !== false && rateioCte && rateioCte.vFreteCte > 0);
  if (cteDuplicadoCif) {
    alertasFiscais.push(
      'FRETE_CIF_CTE_DUPLICADO: Item com frete CIF (modFrete=0) e vFrete na NF-e; frete de CT-e bloqueado para evitar duplicação no CMV.'
    );
  }
  const cteVinculadoItem = !cteDuplicadoCif && Boolean(input.cteAplicado !== false && rateioCte && rateioCte.vFreteCte > 0);
  const freteCteParaDifal = cteVinculadoItem ? rateioCte!.vFreteCte : 0;

  const emitCrtRaw = String(item.crtEmitente || documento.emitCrt || '3');
  const emitCrt: '1' | '2' | '3' | '4' =
    emitCrtRaw === '1' || emitCrtRaw === '2' || emitCrtRaw === '4' ? emitCrtRaw : '3';
  const origTabelaA = Number(item.origemTabelaA ?? item.origemMercadoria ?? t.orig ?? 0);
  const cstOuCsosnEntrada = String(t.cstIcms || t.csosn || '');

  const fornecedorSimples =
    emitCrt === '1' || emitCrt === '2' || (!t.cstIcms && Boolean(t.csosn));
  const emitSnIsentoPr = Boolean(documento.emitSnIsentoPr);

  const cfopInfo = mapearCfopEntrada(item.cfop, normDest.destinacaoParaMotores, ufOrigem, ufDestino);
  const matrizPr = resolverAliquotaPrBitemporal(item.ncm, dataFatoGerador);
  const mvaSeguroItem = resolverCestMvaSeguro({
    ncm: item.ncm,
    cest: item.cest,
    descricao: item.xProd,
    uf: ufDestino,
    ufOrigem,
    ufDestino,
    dataFatoGerador,
    modoEstritoBinomio: true,
  });
  const exclusaoStPr = mvaSeguroItem.statusSt === 'EXCLUIDO_ST_PR'
    ? {
        excluidoDaSt: true,
        decreto: mvaSeguroItem.normaExclusao || mvaSeguroItem.decretoExclusao,
        dataExclusao: mvaSeguroItem.vigenciaExclusao,
        orientacao: mvaSeguroItem.motivo,
      }
    : mvaSeguroItem.statusSt === 'SUJEITO_ST'
    ? { excluidoDaSt: false as const }
    : verificarExclusaoStPr(item.ncm, item.cest, dataFatoGerador);
  const mvaPr = mvaSeguroItem.statusSt === 'SUJEITO_ST'
    ? {
        sujeitoSt: true,
        mvaOriginalPct: mvaSeguroItem.mvaOriginalPct,
        encontradoNaTabela: mvaSeguroItem.encontradoNaTabela,
        segmento: mvaSeguroItem.segmento,
        cestTabela: mvaSeguroItem.cestTabela,
      }
    : consultarMvaStPr({ ncm: item.ncm, cest: item.cest, dataFatoGerador });

  const temStAnterior =
    !exclusaoStPr.excluidoDaSt &&
    (cfopInfo.temSt ||
      (t.vICMSST || 0) > 0 ||
      ['10', '30', '60', '70'].includes(t.cstIcms || '') ||
      ['201', '202', '203', '500'].includes(t.csosn || ''));

  const cfopEntradaLimpo = String(item.cfop || '').replace(/\D/g, '');
  const ehNaoOnerosaSemSt = ['5910', '6910', '5911', '6911'].includes(cfopEntradaLimpo);
  const ehEntradaExplicitamenteSemSt =
    !temStAnterior &&
    (t.vICMSST || 0) === 0 &&
    (cstOuCsosnEntrada === '51' ||
      ehNaoOnerosaSemSt ||
      (['40', '41'].includes(cstOuCsosnEntrada) && ['5101', '5102', '6101', '6102'].includes(cfopEntradaLimpo)));

  const mvaOriginalPrPct =
    exclusaoStPr.excluidoDaSt || mvaSeguroItem.cestDivergente || mvaSeguroItem.foraDaStConstrucaoPr
      ? 0
      : mvaSeguroItem.statusSt === 'SUJEITO_ST'
      ? mvaSeguroItem.mvaOriginalPct
      : mvaPr.mvaOriginalPct;
  const cestXmlStr = String(item.cest ?? '').replace(/\D/g, '');
  const cestTabSeguroStr = String(mvaSeguroItem.cestTabela ?? mvaPr.cestTabela ?? '').replace(/\D/g, '');
  const cestDivergenteTabelaPr =
    Boolean(mvaSeguroItem.cestDivergente) ||
    (Boolean(mvaSeguroItem.encontradoPorPrefixo) &&
      cestXmlStr.length === 7 &&
      cestTabSeguroStr.length === 7 &&
      cestXmlStr !== cestTabSeguroStr);
  const sujeitoStTabelaPr =
    !exclusaoStPr.excluidoDaSt &&
    mvaSeguroItem.statusSt !== 'PENDENTE_CONFERENCIA_ANEXO_IX' &&
    mvaOriginalPrPct > 0 &&
    !cestDivergenteTabelaPr;
  const sujeitoStPrEfetivo = temStAnterior || (!ehEntradaExplicitamenteSemSt && sujeitoStTabelaPr);

  // Recalcula CFOP de entrada pela destinação + decisão ST do binômio (preserva 2910/1910 em bonificação)
  const cfopEntradaRecalculado =
    resolverCfopEntradaEscrituracao({
      cfopEmitente: item.cfop,
      destinacao: normDest.destinacaoExplicita ?? normDest.destinacaoParaMotores,
      ufOrigem,
      ufDestino,
      temSt: sujeitoStPrEfetivo && !ehNaoOnerosaSemSt,
      statusSt: mvaSeguroItem.statusSt,
      cestDivergente: mvaSeguroItem.cestDivergente,
      stRetidaIndevidamente: Boolean(
        exclusaoStPr.excluidoDaSt &&
          ((t.vICMSST || 0) > 0 ||
            ['10', '30', '60', '70'].includes(t.cstIcms || '') ||
            ['201', '202', '203', '500'].includes(t.csosn || ''))
      ),
    }) ||
    cfopInfo.cfopEntrada ||
    item.cfopEntradaMapeado ||
    '';

  // Diagnósticos de integridade CEST / ST na entrada
  const cestDeclarado = 'cestDeclaradoXml' in item ? item.cestDeclaradoXml : item.cest;
  if (temStAnterior && !cestDeclarado) {
    alertasFiscais.push(
      `CEST_OMITIDO_NA_ENTRADA_ST: Item com CST/CSOSN ${cstOuCsosnEntrada || '-'} e CFOP ${cfopEntradaLimpo || '-'} sujeito à ST sem tag <CEST> preenchida na NF-e de entrada (Convênio ICMS 142/2018).`
    );
  }
  if (cestDeclarado) {
    const colisaoCest = detectarColisaoSegmentoCest({
      cest: cestDeclarado,
      ncm: item.ncm,
      descricao: item.xProd,
    });
    if (colisaoCest.colisao && colisaoCest.motivo) {
      alertasFiscais.push(colisaoCest.motivo);
    }
  }
  const temRegimeEspecialPr =
    ufOrigem === 'PR' &&
    ufDestino === 'PR' &&
    /regime\s+especial/i.test(String(documento.infCpl || ''));
  if (temRegimeEspecialPr && (cstOuCsosnEntrada === '10' || temStAnterior)) {
    const vBcStVal = Number(t.vBCST || 0);
    const vBcVal = Number(t.vBC || 0);
    const vIcmsStVal = Number(t.vICMSST || 0);
    const vBcStMenor = vBcStVal > 0 && vBcVal > 0 && vBcStVal < vBcVal;
    const cst10SemSt = cstOuCsosnEntrada === '10' && vIcmsStVal === 0;
    if (vBcStMenor || cst10SemSt) {
      alertasFiscais.push(
        `REGIME_ESPECIAL_ST_PR: Operação interna no PR acobertada por Regime Especial do remetente com base de cálculo/destaque ST reduzido (${cst10SemSt ? 'CST 10 com vICMSST = 0,00' : `vBCST R$ ${vBcStVal.toFixed(2)} < vBC R$ ${vBcVal.toFixed(2)}`}); mantido sem provisão de ST complementar na entrada.`
      );
    }
  }
  if (ehEntradaExplicitamenteSemSt && Boolean(cestDeclarado) && !sujeitoStPrEfetivo) {
    if (exclusaoStPr.excluidoDaSt) {
      alertasFiscais.push(
        `CEST_ORIGEM_CONVENIO_142_EXCLUIDO_PR: Item excluído da ST no PR (${exclusaoStPr.decreto || 'Decreto PR'}), porém listado no Convênio ICMS nº 142/2018; o remetente na UF de origem (${ufOrigem}) é obrigado a informar <CEST> ${cestDeclarado}. Mantido fora da ST no PR.`
      );
    } else if (ehNaoOnerosaSemSt) {
      alertasFiscais.push(
        `CEST_INDEVIDO_SEM_ST_ENTRADA: Fornecedor emitiu com CST/CSOSN ${cstOuCsosnEntrada} e CFOP ${cfopEntradaLimpo} (bonificação / operação não onerosa sem ST), informando <CEST> ${cestDeclarado}. Mantido fora da ST.`
      );
    } else {
      alertasFiscais.push(
        `CEST_INDEVIDO_SEM_ST_ENTRADA: Fornecedor emitiu com CST/CSOSN ${cstOuCsosnEntrada} e CFOP ${cfopEntradaLimpo} (tributação normal sem ST), mas informou <CEST> ${cestDeclarado}. Mantido fora da ST.`
      );
    }
  }
  if (cstOuCsosnEntrada === '60' && (t.vBCSTRet ?? 0) === 0 && (t.vICMSSTRet ?? 0) === 0 && (t.vICMSST ?? 0) === 0) {
    alertasFiscais.push(
      'ST_RETIDA_SEM_VALORES_VBCSTRET_ZERADO: CST 60 na entrada sem preenchimento de vBCSTRet/vICMSSTRet no XML (ajuste RICMS/PR).'
    );
  }
  let mvaAplicadaPrPct = 0;
  let tipoMvaPr: 'original_conv_35_2011' | 'ajustada' | 'nao_aplicavel' = 'nao_aplicavel';

  if (mvaOriginalPrPct > 0 && !exclusaoStPr.excluidoDaSt && !matrizPr.ehCombustivelMonofasico) {
    if (fornecedorSimples || ufOrigem === ufDestino) {
      // Convênio ICMS 35/2011: optante do Simples Nacional como substituto aplica MVA Original
      mvaAplicadaPrPct = mvaOriginalPrPct;
      tipoMvaPr = 'original_conv_35_2011';
    } else {
      const aliqInter = [1, 2, 3, 8].includes(origTabelaA) ? 4 : 12;
      mvaAplicadaPrPct = calcularMvaAjustadaInterestadual({
        mvaOriginalPct: mvaOriginalPrPct,
        aliqInterPct: aliqInter,
        aliqIntraDestinoPct: matrizPr.aliquotaTotalPct,
        remetenteSimplesNacional: false,
      }).mvaAplicadaPct;
      tipoMvaPr = 'ajustada';
    }
  }

  if (exclusaoStPr.excluidoDaSt && ((t.vICMSST || 0) > 0 || ['10', '30', '60', '70'].includes(t.cstIcms || ''))) {
    alertasFiscais.push(
      `NCM ${item.ncm} excluído da ST no PR (${exclusaoStPr.decreto || 'Decreto PR'}): destaque de ST/CST na nota requer conferência de ressarcimento ou erro do emitente.`
    );
  }

  // DIFAL / Antecipação PR via motor canônico
  const crtOverrideNum = Number(opcoes.crtDestinatarioOverride);
  const crtDestDifal: '1' | '2' | '3' | '4' =
    [1, 2, 3, 4].includes(crtOverrideNum)
      ? (String(crtOverrideNum) as '1' | '2' | '3' | '4')
      : contextoEmpresa.regimeTributario === 'SN' ||
        contextoEmpresa.regimeTributario === 'SN_HIBRIDO' ||
        contextoEmpresa.regimeTributario === 'MEI'
      ? '1'
      : '3';

  const finalidadeDifal =
    normDest.destinacaoExplicita === 'revenda'
      ? 'revenda'
      : normDest.destinacaoExplicita === 'insumo_industrial'
      ? 'industrializacao'
      : normDest.destinacaoExplicita === 'ativo_imobilizado'
      ? 'ativo_imobilizado'
      : 'uso_consumo';

  const vFreteDifalItem = new DecimalHalfEven(item.vFrete || 0)
    .plus(freteCteParaDifal)
    .toDecimalPlaces(2)
    .toNumber();

  const diagnosticoDifal = apurarDifalEntradaPR({
    nItem: item.index,
    xProd: item.xProd,
    ncm: item.ncm,
    cest: item.cest,
    cfop: item.cfop,
    cstIcms: t.cstIcms,
    csosn: t.csosn,
    temStAnterior,
    origemMercadoria: origTabelaA,
    finalidadeEntrada: finalidadeDifal,
    crtEmitente: emitCrt,
    crtDestinatario: crtDestDifal,
    inscritoEstadualPR: contextoEmpresa.inscritoEstadualPR,
    ufEmitente: ufOrigem,
    ufDestinatario: ufDestino,
    dataFatoGerador,
    dataEntradaFisicaPR: opcoes.dataEntradaFisicaPR,
    vProd: item.vProd || 0,
    vFrete: vFreteDifalItem,
    vSeg: item.vSeg || 0,
    vDesc: item.vDesc || 0,
    vOutro: item.vOutro || 0,
    vIpi: t.vIPI || 0,
    pIcmsOrigemPct: t.pICMS,
    vIcmsOrigem: t.vICMS,
    vIcmsStDestacado: t.vICMSST,
    vFcpStDestacado: t.vFCPST,
    incluirIbsCbsBcIcms: opcoes.incluirIbsCbsBcIcms,
    vIbs: t.vIBS ?? t.vIbs ?? 0,
    vCbs: t.vCBS ?? t.vCbs ?? 0,
    vIs: t.vIS ?? t.vIs ?? 0,
    aplicarDiferimentoParcialArt16: opcoes.aplicarDiferimentoParcialArt16,
    aplicarCarga12Art16SN: opcoes.aplicarCarga12Art16SN,
  });

  if (cteVinculadoItem && freteCteParaDifal > 0 && sujeitoStPrEfetivo) {
    alertasFiscais.push(
      'Item sujeito a ST com CT-e FOB: verificar cálculo/recolhimento de ICMS-ST sobre frete FOB não incluído na BC-ST do remetente (RICMS/PR Anexo IX § 2º).'
    );
  }

  const ehIndustria =
    contextoEmpresa.perfilAtividade === 'industria' ||
    contextoEmpresa.tipoEstabelecimento === 'industria';

  if (ehIndustria && normDest.destinacaoExplicita === 'insumo_industrial' && (t.vICMSST || 0) > 0) {
    alertasFiscais.push(
      'Insumo adquirido por estabelecimento industrial com ICMS-ST destacado: conferir aproveitamento proporcional de crédito conforme art. 25, § 11 do RICMS/PR.'
    );
  }

  const ehAmostraGratis =
    ['5911', '6911', '1911', '2911'].includes(cfopEntradaLimpo) ||
    /amostra\s*gr[aá]tis/i.test(String(documento.naturezaOperacao || item.xProd || ''));
  const ehDoacaoOuBonificacaoGratuita =
    ehAmostraGratis ||
    ['5910', '6910', '1910', '2910'].includes(cfopEntradaLimpo) ||
    /doa[çc][ãa]o|bonifica[çc][ãa]o|brinde/i.test(String(documento.naturezaOperacao || ''));

  const ehComplementoStOrigem =
    Boolean(diagnosticoDifal.exigeRecolhimento) &&
    diagnosticoDifal.statusRetencaoOrigem === 'RETENCAO_ORIGEM_A_MENOR';
  const ehStEntradaArt11 =
    Boolean(diagnosticoDifal.exigeRecolhimento) &&
    !ehComplementoStOrigem &&
    (diagnosticoDifal.modalidade === 'ICMS_ST_ENTRADA_ANEXO_IX' ||
      diagnosticoDifal.modalidade === 'ICMS_ST_ENTRADA_ART11');

  const auditoriaCreditos = classificarCreditosItemEntrada({
    vProd: item.vProd || 0,
    vFrete: item.vFrete || 0,
    vSeg: item.vSeg || 0,
    vOutro: item.vOutro || 0,
    vDesc: item.vDesc || 0,
    vIPI: t.vIPI || 0,
    vICMS: t.vICMS || 0,
    vICMSST: t.vICMSST || 0,
    vPIS: t.vPIS || 0,
    vCOFINS: t.vCOFINS || 0,
    vIBS: t.vIBS ?? t.vIbs ?? 0,
    vCBS: t.vCBS ?? t.vCbs ?? 0,
    vCredICMSSN: t.vCredICMSSN || 0,
    pCredSN: t.pCredSN,
    crtEmitente: item.crtEmitente || emitCrt,
    emitenteSnIsentoPr: emitSnIsentoPr,
    cfop: item.cfop,
    ehDoacaoOuBonificacaoGratuita,
    ncm: item.ncm,
    cstPis: t.cstPis,
    anoBase: anoFatoGerador,
    temSt: temStAnterior || ehStEntradaArt11,
    vDifal: diagnosticoDifal.valorTotalDebito ?? diagnosticoDifal.valorTotalRecolher ?? 0,
    regimeAdquirente: contextoEmpresa.regimeAdquirenteCredito,
    destinacao:
      normDest.destinacaoExplicita === 'insumo_industrial'
        ? 'industrializacao'
        : normDest.destinacaoExplicita || 'uso_consumo',
    ehIndustria,
    usoPessoal: opcoes.usoPessoal,
    recalcularPisCofinsTema69: opcoes.recalcularPisCofinsTema69 !== false,
    statusExtincaoFornecedor: opcoes.statusExtincaoRtc,
  });

  // Segregação CPC 16 (R1) com DecimalHalfEven
  const q = item.qCom > 0 ? item.qCom : 1;
  // NT 2026.008 v1.01: quando vProdLiq existir, usa-o como valor líquido da mercadoria sem IBS/CBS/IS
  const vProd = dec2(item.vProdLiq ?? t.vProdLiq ?? item.vProd);
  const vDesc = dec2(item.vDesc);
  const vProdLiq = vProd.minus(vDesc).toDecimalPlaces(2);

  const vFreteNfe = dec2(item.vFrete);
  const vSegNfe = dec2(item.vSeg);
  const vOutroNfe = dec2(item.vOutro);

  const cteVinculado = cteVinculadoItem;
  const vFreteCteFob = cteVinculado ? dec2(rateioCte!.vFreteCte) : dec2(0);
  const vIcmsCteFob = cteVinculado ? dec2(rateioCte!.vIcmsCte) : dec2(0);
  const freteTotalDec = somarDec([vFreteNfe, vSegNfe, vOutroNfe, vFreteCteFob]);

  const vIpiXml = dec2(t.vIPI);
  const vIcmsXml = dec2(t.vICMS);
  const vIcmsStXml = dec2(t.vICMSST);
  const vFecopSt = dec2(t.vFCPST);
  const vIIXml = dec2(t.vII);
  const vIsXml = dec2(t.vIS ?? t.vIs);
  const vPisXml = dec2(t.vPIS);
  const vCofinsXml = dec2(t.vCOFINS);
  const vIbsXml = dec2(t.vIBS ?? t.vIbs);
  const vCbsXml = dec2(t.vCBS ?? t.vCbs);

  const glosadoPorDestinacao = normDest.destinacaoExplicita === 'uso_consumo';
  const isAtivo = normDest.destinacaoExplicita === 'ativo_imobilizado';
  const podeApropriarIcms =
    !glosadoPorDestinacao &&
    !isAtivo &&
    !normDest.destinacaoPendenteConfirmacao &&
    (contextoEmpresa.regimeTributario === 'LR' ||
      contextoEmpresa.regimeTributario === 'LP' ||
      contextoEmpresa.regimeTributario === 'SN_SUBLIMITE');

  const vIcmsStEntradaArt11 = ehStEntradaArt11
    ? dec2(diagnosticoDifal.valorIcmsStEntrada ?? 0)
    : dec2(0);
  const vComplementoStOrigem = ehComplementoStOrigem
    ? dec2(diagnosticoDifal.valorComplementoStEntrada ?? 0)
    : dec2(0);
  const vFecopStEntradaArt11 = ehStEntradaArt11
    ? dec2(diagnosticoDifal.valorDebitoFecop ?? 0)
    : dec2(0);
  const vIcmsStTotalCpc16 = vIcmsStXml
    .plus(vIcmsStEntradaArt11)
    .plus(vComplementoStOrigem)
    .toDecimalPlaces(2);
  const vFecopStTotalCpc16 = vFecopSt.plus(vFecopStEntradaArt11).toDecimalPlaces(2);

  // ICMS sobre NF-e
  let credIcmsNfe = dec2(0);
  if (podeApropriarIcms) {
    if (fornecedorSimples) {
      if (emitSnIsentoPr) {
        credIcmsNfe = dec2(0);
        alertasFiscais.push(
          'Emitente Simples Nacional na faixa isenta ICMS/PR (<= R$ 360 mil): transferência de crédito de ICMS bloqueada (RICMS/PR Art. 26 § 15 III).'
        );
      } else if (!temStAnterior && !vIcmsStEntradaArt11.gt(0)) {
        credIcmsNfe =
          (t.vCredICMSSN || 0) > 0
            ? dec2(t.vCredICMSSN)
            : (t.pCredSN || 0) > 0
            ? vProdLiq.mul(t.pCredSN || 0).div(100).toDecimalPlaces(2)
            : dec2(0);
      }
    } else if (!((temStAnterior || vIcmsStEntradaArt11.gt(0)) && normDest.destinacaoExplicita === 'revenda')) {
      credIcmsNfe = vIcmsXml;
    }
  }

  // ICMS sobre CT-e FOB (quando adquirente LR/LP/Sublimite é tomador efetivo do frete)
  const credIcmsCte =
    podeApropriarIcms && !((temStAnterior || vIcmsStEntradaArt11.gt(0)) && normDest.destinacaoExplicita === 'revenda')
      ? vIcmsCteFob
      : dec2(0);
  const credIcmsTotal = credIcmsNfe.plus(credIcmsCte).toDecimalPlaces(2);

  // IPI: recuperável SOMENTE para estabelecimento industrial no regime normal em insumo/industrialização (RIPI Art. 225)
  const podeApropriarIpi =
    ehIndustria &&
    !glosadoPorDestinacao &&
    !isAtivo &&
    !normDest.destinacaoPendenteConfirmacao &&
    !fornecedorSimples &&
    (contextoEmpresa.regimeTributario === 'LR' || contextoEmpresa.regimeTributario === 'LP') &&
    normDest.destinacaoExplicita === 'insumo_industrial';
  const credIpi = podeApropriarIpi ? vIpiXml : dec2(0);
  const ipiNaoRecuperavel = vIpiXml.minus(credIpi).toDecimalPlaces(2);

  // PIS / COFINS: exclusivamente Lucro Real até 2026 com exclusão do ICMS (Lei 14.592/2023),
  // IPI n/rec na revenda (IN RFB 2.121/2022) e admissibilidade ADI RFB 15/2007 para SN CRT 1/2 (bloqueado apenas MEI CRT 4)
  const recalcularTema69 = opcoes.recalcularPisCofinsTema69 !== false;
  let credPisCofinsNfe = dec2(0);
  if (
    anoFatoGerador <= 2026 &&
    contextoEmpresa.regimeTributario === 'LR' &&
    !glosadoPorDestinacao &&
    !isAtivo &&
    !normDest.destinacaoPendenteConfirmacao
  ) {
    credPisCofinsNfe = dec2(auditoriaCreditos.creditoEfetivadoCusto.pis + auditoriaCreditos.creditoEfetivadoCusto.cofins);
    if (!recalcularTema69 && !fornecedorSimples && credPisCofinsNfe.lte(0)) {
      const destacado = vPisXml.plus(vCofinsXml).toDecimalPlaces(2);
      if (destacado.gt(0)) credPisCofinsNfe = destacado;
    }
  }

  // Crédito PIS/COFINS 9,25% sobre frete CT-e FOB líquido de ICMS no Lucro Real até 2026 (Leis 10.637/02 e 10.833/03 Art. 3º IX)
  const podeCreditarPisCofinsCte =
    anoFatoGerador <= 2026 &&
    contextoEmpresa.regimeTributario === 'LR' &&
    !glosadoPorDestinacao &&
    !isAtivo &&
    !normDest.destinacaoPendenteConfirmacao &&
    vFreteCteFob.gt(0);
  const credPisCofinsCte = podeCreditarPisCofinsCte
    ? DecimalHalfEven.max(0, vFreteCteFob.minus(vIcmsCteFob)).mul(0.0925).toDecimalPlaces(2)
    : dec2(0);
  const credPisCofinsTotal = credPisCofinsNfe.plus(credPisCofinsCte).toDecimalPlaces(2);

  // IBS / CBS (LC 214/2025) — Transição 2026 Neutro (OT CFC 01/2026) vs 2027+ (NT 2026.008 v1.01)
  // Alinhado com auditoriaCreditos para Uso/Consumo operacional e Ativo Imobilizado (Art. 47 LC 214/25)
  // Tarefa 0 (A3): neutralidade 2026 uniforme para TODOS os regimes (inclusive Simples Híbrido,
  // cuja vigência legal inicia em 01/01/2027 — LC 214/2025, Res. CGSN 186/2026 e 194/2026).
  const politica2026 = opcoes.politicaContabilIbsCbs2026 ?? 'NEUTRO_TESTE';
  const is2026Neutro = anoFatoGerador === 2026 && politica2026 === 'NEUTRO_TESTE';
  const emitenteEhSimplesTradicional =
    String(item.crtEmitente || emitCrt) !== 'simples_hibrido' && (emitCrt === '1' || emitCrt === '4');
  const vIbsParaCusto = is2026Neutro ? dec2(0) : vIbsXml;
  const vCbsParaCusto = is2026Neutro ? dec2(0) : vCbsXml;

  const credIbs =
    !is2026Neutro && !normDest.destinacaoPendenteConfirmacao && !emitenteEhSimplesTradicional
      ? dec2(auditoriaCreditos.creditoEfetivadoCusto.ibs)
      : dec2(0);
  const credCbs =
    !is2026Neutro && !normDest.destinacaoPendenteConfirmacao && !emitenteEhSimplesTradicional
      ? dec2(auditoriaCreditos.creditoEfetivadoCusto.cbs)
      : dec2(0);
  const creditoAApropriarArt47 =
    !is2026Neutro &&
    !normDest.destinacaoPendenteConfirmacao &&
    !emitenteEhSimplesTradicional &&
    opcoes.statusExtincaoRtc === 'AGUARDANDO_EXTINCAO'
      ? r2HalfEven(auditoriaCreditos.creditoAdmitidoRegra.ibs + auditoriaCreditos.creditoAdmitidoRegra.cbs)
      : 0;
  const ibsCbsNaoRecup = DecimalHalfEven.max(
    0,
    vIbsParaCusto.plus(vCbsParaCusto).minus(credIbs).minus(credCbs)
  ).toDecimalPlaces(2);

  // DIFAL / FECOP / Antecipação PR (não zerado no Ativo Imobilizado: compõe custo conforme CPC 27/16 ou CIAP informativo)
  const vDifalCalc = dec2(diagnosticoDifal.valorDebitoDifal ?? diagnosticoDifal.valorDifal);
  const vFecopDifalCalc = dec2(diagnosticoDifal.valorDebitoFecop ?? diagnosticoDifal.valorFecop);
  const vAntecipacao4Pct =
    diagnosticoDifal.modalidade === 'ANTECIPACAO_4_PCT_ART16'
      ? dec2(diagnosticoDifal.valorTotalDebito ?? diagnosticoDifal.valorTotalRecolher)
      : dec2(0);
  const difalBruto = dec2(diagnosticoDifal.valorTotalDebito ?? diagnosticoDifal.valorTotalRecolher);
  const difalNaoRecup =
    diagnosticoDifal.exigeRecolhimento && !ehStEntradaArt11 && !ehComplementoStOrigem ? difalBruto : dec2(0);

  const ehFreteFobNaNfe = item.modFrete === '1' && vFreteNfe.gt(0);
  const freteFobBonificacao = ehAmostraGratis
    ? dec2(0)
    : vFreteCteFob.plus(ehFreteFobNaNfe ? vFreteNfe : dec2(0)).toDecimalPlaces(2);

  const tribNaoRecupTotal = ehDoacaoOuBonificacaoGratuita
    ? ehAmostraGratis
      ? dec2(0)
      : somarDec([vIcmsStTotalCpc16, vFecopStTotalCpc16])
    : somarDec([
        ipiNaoRecuperavel,
        vIcmsStTotalCpc16,
        vFecopStTotalCpc16,
        vIIXml,
        vIsXml,
        difalNaoRecup,
        ibsCbsNaoRecup,
      ]);

  const credTotal = ehDoacaoOuBonificacaoGratuita
    ? dec2(0)
    : somarDec([
        credIcmsTotal,
        credPisCofinsTotal,
        credIpi,
        credIbs,
        credCbs,
      ]);

  const tribInclusosSemCredito = ehDoacaoOuBonificacaoGratuita
    ? dec2(0)
    : DecimalHalfEven.max(
        0,
        somarDec([vIcmsXml, vPisXml, vCofinsXml])
          .minus(credIcmsNfe)
          .minus(credPisCofinsNfe)
      ).toDecimalPlaces(2);

  // NT 2026.008 v1.01 + CPC 16 R1: desembolso aterrissado bruto inclui IBS/CBS por fora apenas quando não neutro (2027+ ou RECONHECER_ATIVO);
  // operações não onerosas (bonificação/doação 5910/6910 e amostra grátis 5911/6911) zeram o preço do produto/créditos,
  // mantendo frete FOB e tributos não recuperáveis pagos pelo adquirente (paridade estrita com lib/custos.ts).
  const custoAterrissadoBruto = ehDoacaoOuBonificacaoGratuita
    ? freteFobBonificacao.plus(tribNaoRecupTotal).toDecimalPlaces(2)
    : somarDec([
        vProdLiq,
        freteTotalDec,
        vIpiXml,
        vIcmsStTotalCpc16,
        vFecopStTotalCpc16,
        vIIXml,
        vIsXml,
        difalNaoRecup,
        vIbsParaCusto,
        vCbsParaCusto,
      ]);

  const cmvLiquidoTotal = ehDoacaoOuBonificacaoGratuita
    ? custoAterrissadoBruto
    : custoAterrissadoBruto.minus(credTotal).toDecimalPlaces(2);
  const cmvLiquidoUnitario = cmvLiquidoTotal.div(q).toDecimalPlaces(2);
  const cmvLiquidoUnitarioPrecisao4 = cmvLiquidoTotal.div(q).toDecimalPlaces(4).toNumber();

  const memoriaCalculo: string[] = [
    `vProd Líquido: R$ ${vProdLiq.toFixed(2)} (Bruto R$ ${vProd.toFixed(2)} - Desc R$ ${vDesc.toFixed(2)})`,
    `Fretes/Despesas: NF-e R$ ${vFreteNfe.plus(vSegNfe).plus(vOutroNfe).toFixed(2)} + CT-e FOB R$ ${vFreteCteFob.toFixed(2)} = R$ ${freteTotalDec.toFixed(2)}`,
    `Tributos Não Recuperáveis: R$ ${tribNaoRecupTotal.toFixed(2)} (IPI R$ ${(ehDoacaoOuBonificacaoGratuita ? 0 : ipiNaoRecuperavel.toNumber()).toFixed(2)} + ICMS-ST Retido NF-e R$ ${(ehAmostraGratis ? 0 : vIcmsStXml.toNumber()).toFixed(2)} + ICMS-ST Entrada (Art. 11) R$ ${(ehAmostraGratis ? 0 : vIcmsStEntradaArt11.toNumber()).toFixed(2)}${!ehAmostraGratis && vComplementoStOrigem.gt(0) ? ` + ICMS-ST Complemento Origem R$ ${vComplementoStOrigem.toNumber().toFixed(2)}` : ''}, DIFAL/Antec. R$ ${(ehDoacaoOuBonificacaoGratuita ? 0 : difalNaoRecup.toNumber()).toFixed(2)}, IBS/CBS n/rec R$ ${(ehDoacaoOuBonificacaoGratuita ? 0 : ibsCbsNaoRecup.toNumber()).toFixed(2)})`,
    `Créditos Recuperáveis (${contextoEmpresa.regimeTributario}/${contextoEmpresa.perfilAtividade}): -R$ ${credTotal.toFixed(2)} (ICMS NF-e R$ ${(ehDoacaoOuBonificacaoGratuita ? 0 : credIcmsNfe.toNumber()).toFixed(2)} + ICMS CT-e R$ ${(ehDoacaoOuBonificacaoGratuita ? 0 : credIcmsCte.toNumber()).toFixed(2)}, PIS/COFINS Lei 14.592/23 R$ ${(ehDoacaoOuBonificacaoGratuita ? 0 : credPisCofinsTotal.toNumber()).toFixed(2)}, IPI R$ ${(ehDoacaoOuBonificacaoGratuita ? 0 : credIpi.toNumber()).toFixed(2)}, IBS/CBS R$ ${(ehDoacaoOuBonificacaoGratuita ? 0 : credIbs.plus(credCbs).toNumber()).toFixed(2)})`,
    `CMV Líquido Total: R$ ${cmvLiquidoTotal.toFixed(2)} | Unitário (${q} ${item.uCom || 'UN'}): R$ ${cmvLiquidoUnitario.toFixed(2)} (${cmvLiquidoUnitarioPrecisao4.toFixed(4)}/un)`,
  ];

  // Reforma Tributária (LC 214/2025) — CST oficial sempre 3 dígitos (jamais '01'/'02')
  const reducoes = detectarReducoesFiscaisPorNcm(item.ncm, ufDestino, opcoes.marco);
  const checkMed200004 = validarCClassTribMedicoAnexoXii({
    cClassTrib: t.cClassTrib,
    ncm: item.ncm,
    descricao: item.xProd,
  });
  if (checkMed200004.incompativel && checkMed200004.motivo) {
    alertasFiscais.push(checkMed200004.motivo);
  }
  const cClassTribNaoOneroso = ehAmostraGratis
    ? '410003'
    : ['5910', '6910', '1910', '2910'].includes(cfopEntradaLimpo)
    ? '410001'
    : undefined;
  const cstXmlDigitos = String(t.cstIbsCbs || '').replace(/\D/g, '');
  const cClassTribXmlValido = checkMed200004.incompativel ? undefined : t.cClassTrib;
  const cClassTrib =
    cClassTribXmlValido ||
    (cstXmlDigitos === '410' ? cClassTribNaoOneroso : undefined) ||
    cClassTribNaoOneroso ||
    reducoes?.reforma?.cClassTrib ||
    (checkMed200004.incompativel ? '000001' : undefined);
  const reducaoIbsCbsPct = cClassTribNaoOneroso
    ? 100
    : checkMed200004.incompativel
    ? (reducoes?.reforma?.reducaoIbsCbsPct ?? 0)
    : (reducoes?.reforma?.reducaoIbsCbsPct ?? 0);
  const cstIbsCbs =
    checkMed200004.incompativel
      ? ((reducoes?.reforma?.reducaoIbsCbsPct ?? 0) > 0 ? '200' : '000')
      : cstXmlDigitos.length === 3
      ? cstXmlDigitos
      : cClassTribNaoOneroso
      ? '410'
      : reducaoIbsCbsPct > 0
      ? '200'
      : cClassTrib
      ? '000'
      : 'A_CONFIRMAR';
  const enquadramentoPendente = Boolean(!cClassTribNaoOneroso && (reducoes?.reforma?.enquadramentoPendente || !cClassTrib));
  const requerConferenciaAnexoIX = Boolean(!cClassTribNaoOneroso && reducoes?.reforma?.requerConferenciaAnexoIX);

  if (requerConferenciaAnexoIX && reducoes?.reforma?.observacaoNormativa) {
    alertasFiscais.push(reducoes.reforma.observacaoNormativa);
  }

  // CFOP e CST de Saída via SSOT Único (revenda interna no destino -> operacao: 'interna'; 5405 substituído)
  const regimeSsot =
    contextoEmpresa.regimeTributario === 'LR'
      ? 'LUCRO_REAL'
      : contextoEmpresa.regimeTributario === 'LP'
      ? 'LUCRO_PRESUMIDO'
      : contextoEmpresa.regimeTributario === 'SN_SUBLIMITE'
      ? 'SN_SUBLIMITE'
      : contextoEmpresa.regimeTributario === 'MEI'
      ? 'MEI'
      : 'SIMPLES_NACIONAL';
  const matrizSaida = resolverTributacaoSaida({
    ncm: item.ncm,
    regime: regimeSsot,
    ufOrigem: ufDestino,
    ufDestino: ufDestino,
    operacao: 'interna',
    anoBase: anoFatoGerador,
    temSt: sujeitoStPrEfetivo,
    destinatarioContribuinte: true,
  });
  const cfopSaidaSugerido = ehAmostraGratis
    ? '5911'
    : ['5910', '6910', '1910', '2910'].includes(cfopEntradaLimpo)
    ? '5910'
    : matrizSaida.cfop;

  const aderenciaInicial = opcoes.ds
    ? avaliarAderenciaNcm(item.xProd, item.ncm, opcoes.ds, { infAdProd: item.infAdProd })
    : null;
  if (aderenciaInicial && aderenciaInicial.statusAderencia !== 'ADERENTE') {
    alertasFiscais.push(
      `Aderência xProd × NCM (${aderenciaInicial.statusAderencia}, score ${aderenciaInicial.scoreAderencia}): ${aderenciaInicial.motivos[0] || 'divergência detectada para conferência/saneamento.'}`
    );
  }

  const vincSplitBruto = (item as any).vinculacaoSplitPayment || documento.vinculacaoPagamentoSplit;
  const vincSplit = vincSplitBruto
    ? {
        vinculado: Boolean(vincSplitBruto.vinculado),
        indicadorSplitPayment: Boolean(vincSplitBruto.indicadorSplitPayment),
        valorTotalVinculado: Number(vincSplitBruto.valorTotalVinculado || 0),
        transacoesCount:
          vincSplitBruto.transacoesCount ??
          (Array.isArray(vincSplitBruto.transacoes) ? vincSplitBruto.transacoes.length : 0),
        idTransacaoPrincipal:
          vincSplitBruto.idTransacaoPrincipal ??
          vincSplitBruto.transacoes?.[0]?.idTransacao,
      }
    : undefined;
  const regimeIbsCbsEmitenteSn =
    (item as any).regimeIbsCbsEmitenteSn || documento.regimeIbsCbsSimples;

  return {
    chaveNfe: documento.chaveNfe,
    numeroNf: documento.numeroNf,
    serieNf: documento.serieNf,
    dhEmi,
    nItem: item.index,
    cProd: item.cProd,
    xProd: item.xProd,
    ncm: item.ncm,
    ncmEscrituradoEntrada: item.ncm,
    cest: item.cest,
    uCom: item.uCom || 'UN',
    qCom: q,
    vUnCom: item.vUnCom,
    cfopEntrada: cfopEntradaRecalculado,
    origTabelaA,
    emitCrt,
    emitCnpj: documento.emitCnpj,
    emitNome: documento.emitNome,
    emitSnIsentoPr,
    ufOrigem,
    ufDestino,
    cstOuCsosnEntrada,
    destinacaoExplicita: normDest.destinacaoExplicita,
    destinacaoPendenteConfirmacao: normDest.destinacaoPendenteConfirmacao,
    alertaDestinacao: normDest.alertaDestinacao,
    contextoEmpresa,
    custoCpc16: {
      quantidade: q,
      valorProdutoBruto: vProd.toNumber(),
      descontoIncondicional: vDesc.toNumber(),
      valorProdutoLiquido: vProdLiq.toNumber(),
      freteNfe: vFreteNfe.toNumber(),
      seguroNfe: vSegNfe.toNumber(),
      outrasDespesasNfe: vOutroNfe.toNumber(),
      freteCteFob: vFreteCteFob.toNumber(),
      freteCteFobUnitario: cteVinculado ? rateioCte!.freteCteUnitario : 0,
      icmsCteFob: vIcmsCteFob.toNumber(),
      freteSeguroOutrosTotal: freteTotalDec.toNumber(),
      vPisEntrada: vPisXml.toNumber(),
      vCofinsEntrada: vCofinsXml.toNumber(),
      vIbsEntrada: vIbsXml.toNumber(),
      vCbsEntrada: vCbsXml.toNumber(),
      vIsEntrada: vIsXml.toNumber(),
      vFecopSt: vFecopStTotalCpc16.toNumber(),
      vDifalCalculado: vDifalCalc.toNumber(),
      vFecopDifalCalculado: vFecopDifalCalc.toNumber(),
      vAntecipacao4Pct: vAntecipacao4Pct.toNumber(),
      tributosNaoRecuperaveis: {
        ipi: ehDoacaoOuBonificacaoGratuita ? 0 : ipiNaoRecuperavel.toNumber(),
        icmsSt: ehAmostraGratis ? 0 : vIcmsStTotalCpc16.toNumber(),
        icmsStRetidoNfe: ehAmostraGratis ? 0 : vIcmsStXml.toNumber(),
        icmsStEntradaArt11: ehAmostraGratis ? 0 : vIcmsStEntradaArt11.toNumber(),
        ...(vComplementoStOrigem.gt(0)
          ? { icmsStComplementoOrigem: ehAmostraGratis ? 0 : vComplementoStOrigem.toNumber() }
          : {}),
        fecopSt: ehAmostraGratis ? 0 : vFecopStTotalCpc16.toNumber(),
        ii: ehDoacaoOuBonificacaoGratuita ? 0 : vIIXml.toNumber(),
        impostoSeletivo: ehDoacaoOuBonificacaoGratuita ? 0 : vIsXml.toNumber(),
        difalOuAntecipacao: ehDoacaoOuBonificacaoGratuita ? 0 : difalNaoRecup.toNumber(),
        ibsCbsNaoRecuperavel: ehDoacaoOuBonificacaoGratuita ? 0 : ibsCbsNaoRecup.toNumber(),
        total: tribNaoRecupTotal.toNumber(),
      },
      creditosRecuperaveis: {
        icmsNfe: ehDoacaoOuBonificacaoGratuita ? 0 : credIcmsNfe.toNumber(),
        icmsCteFob: ehDoacaoOuBonificacaoGratuita ? 0 : credIcmsCte.toNumber(),
        icmsTotal: ehDoacaoOuBonificacaoGratuita ? 0 : credIcmsTotal.toNumber(),
        pisCofinsNfe: ehDoacaoOuBonificacaoGratuita ? 0 : credPisCofinsNfe.toNumber(),
        pisCofinsCteFob: ehDoacaoOuBonificacaoGratuita ? 0 : credPisCofinsCte.toNumber(),
        pisCofinsTotal: ehDoacaoOuBonificacaoGratuita ? 0 : credPisCofinsTotal.toNumber(),
        ipi: ehDoacaoOuBonificacaoGratuita ? 0 : credIpi.toNumber(),
        ibs: ehDoacaoOuBonificacaoGratuita ? 0 : credIbs.toNumber(),
        cbs: ehDoacaoOuBonificacaoGratuita ? 0 : credCbs.toNumber(),
        total: credTotal.toNumber(),
      },
      tributosInclusosSemCreditoInformativo: tribInclusosSemCredito.toNumber(),
      custoAterrissadoBruto: custoAterrissadoBruto.toNumber(),
      cmvLiquidoTotal: cmvLiquidoTotal.toNumber(),
      cmvLiquidoUnitario: cmvLiquidoUnitario.toNumber(),
      cmvLiquidoUnitarioPrecisao4,
      ...(creditoAApropriarArt47 > 0 ? { creditoAApropriarArt47 } : {}),
      glosadoPorDestinacao,
      motivoGlosa: glosadoPorDestinacao
        ? 'Uso e Consumo: créditos de ICMS/PIS/COFINS/IPI/IBS/CBS vedados pela legislação vigente.'
        : undefined,
      memoriaCalculo,
    },
    tributacaoEstadual: {
      cfopSaidaFornecedor: item.cfop,
      cfopEntradaSugerido: cfopEntradaRecalculado,
      cfopSaidaSugerido,
      aliqIcmsPrBitemporalPct: matrizPr.aliquotaIcmsPct,
      fecopPrPct: matrizPr.aliquotaFecopPct,
      sujeitoStPr: sujeitoStPrEfetivo,
      ...(cestDivergenteTabelaPr ? { cestDivergenteTabelaPr: true } : {}),
      excluidoStPr: exclusaoStPr.excluidoDaSt,
      normaExclusaoStPr: exclusaoStPr.decreto,
      mvaOriginalPrPct,
      mvaAplicadaPrPct,
      tipoMvaPr,
      diagnosticoDifal,
    },
    tributacaoReforma: {
      cClassTrib,
      cstIbsCbs,
      reducaoIbsCbsPct,
      enquadramentoPendente,
      requerConferenciaAnexoIX,
      observacaoNormativa: reducoes?.reforma?.observacaoNormativa,
      ...(vincSplit ? { vinculacaoSplitPayment: vincSplit } : {}),
      ...(regimeIbsCbsEmitenteSn ? { regimeIbsCbsEmitenteSn } : {}),
    },
    auditoriaCreditos,
    cteFobVinculado: cteVinculado,
    chaveCteFob: cteVinculado ? input.chaveCteFob : undefined,
    alertasFiscais: Array.from(new Set(alertasFiscais)),
    ...(aderenciaInicial
      ? {
          saneamentoNcm: {
            aderencia: aderenciaInicial,
            overrideAtivo: false,
            ncmSaneadoSaida: null,
            justificativaPericial: '',
            aplicadoEmIso: null,
            impactoAntesDepois: null,
            orientacaoOperacional: ORIENTACAO_OPERACIONAL_CCE_NCM,
          },
        }
      : {}),
    rawItem: item,
  };
}

/**
 * Constrói a sessão consolidada da NF-e + CT-e FOB (se presente) com todos os `ItemFiscalAuditado`.
 */
export function construirNotaFiscalAuditadaSessao(params: {
  invoice: ExtractedInvoiceData;
  contextoEmpresa: ContextoEmpresaAuditada;
  destinacaoPadrao?: string | null;
  destinacaoPorItem?: Record<string | number, string>;
  cteFob?: ExtractedCteData | null;
  criterioRateioCte?: 'valor' | 'peso' | 'auto';
  emitSnIsentoPr?: boolean;
  marco?: MarcoLegal | null;
  ds?: Dataset | null;
  statusExtincaoRtc?: StatusExtincaoDebitoFornecedor;
  recalcularPisCofinsTema69?: boolean;
  incluirIbsCbsBcIcms?: boolean;
  aplicarDiferimentoParcialArt16?: boolean;
  aplicarCarga12Art16SN?: boolean;
  crtDestinatarioOverride?: '1' | '2' | '3' | '4' | number;
  politicaContabilIbsCbs2026?: 'NEUTRO_TESTE' | 'RECONHECER_ATIVO';
}): NotaFiscalAuditadaSessao {
  const { invoice, contextoEmpresa, cteFob } = params;
  const dhEmi = invoice.identificacao?.dataEmissao || contextoEmpresa.dataFatoGerador;
  const ufOrigem = (invoice.emitente?.uf || invoice.identificacao?.ufEmitente || 'PR').toUpperCase();
  const ufDestino = (invoice.destinatario?.uf || contextoEmpresa.uf || 'PR').toUpperCase();
  const alertasGlobais: string[] = [];

  if (!contextoEmpresa.empresaAtivaInformada && contextoEmpresa.alertaEmpresaNaoSelecionada) {
    alertasGlobais.push(contextoEmpresa.alertaEmpresaNaoSelecionada);
  }

  const modFreteNfe = invoice.transporte?.modFrete;
  const temFreteCifDestacado =
    (modFreteNfe === '0' || invoice.itens.some((it) => it.modFrete === '0')) &&
    ((invoice.resumoFinanceiro?.vFreteTotal ?? 0) > 0 || invoice.itens.some((it) => (it.vFrete || 0) > 0));

  let rateioCte: RateioCteSobreItensResult | null = null;
  if (cteFob) {
    rateioCte = ratearCteSobreItensNfe(invoice.itens, cteFob, {
      cnpjEmpresaAtiva: contextoEmpresa.cnpj,
      chaveNfe: invoice.identificacao?.chaveAcesso,
      criterio: params.criterioRateioCte || 'auto',
    });
    if (temFreteCifDestacado && rateioCte.aplicado) {
      rateioCte = {
        ...rateioCte,
        aplicado: false,
        somaRateadaFrete: 0,
        somaRateadaIcms: 0,
        motivoBloqueio:
          'FRETE_CIF_CTE_DUPLICADO: NF-e com modalidade CIF (modFrete=0) e vFrete destacado na nota; rateio de CT-e bloqueado para evitar duplicação no CMV.',
      };
    }
    if (!rateioCte.aplicado && rateioCte.motivoBloqueio) {
      alertasGlobais.push(rateioCte.motivoBloqueio);
    } else if (rateioCte.alertaVinculo) {
      alertasGlobais.push(rateioCte.alertaVinculo);
    }
  }

  const rateioPorIdx = new Map<number, ItemRateioCteResult>();
  if (rateioCte?.aplicado) {
    for (const r of rateioCte.rateios) {
      rateioPorIdx.set(r.index, r);
    }
  }

  const itensAuditados = invoice.itens.map((item) => {
    const destOverrideExplicita =
      params.destinacaoPorItem?.[item.index] ??
      params.destinacaoPorItem?.[item.cProd];
    const destCfopInferida = inferirDestinacaoPorCfop(item.cfop, 'comercializacao');
    const destPorCfopEspecial =
      destCfopInferida === 'uso_consumo' || destCfopInferida === 'ativo_imobilizado'
        ? destCfopInferida
        : undefined;
    const destItem =
      destOverrideExplicita ??
      destPorCfopEspecial ??
      params.destinacaoPadrao ??
      'comercializacao';

    return construirItemFiscalAuditado({
      item,
      documento: {
        chaveNfe: invoice.identificacao?.chaveAcesso,
        numeroNf: invoice.identificacao?.numero,
        serieNf: invoice.identificacao?.serie,
        dhEmi,
        naturezaOperacao: invoice.identificacao?.naturezaOperacao,
        ufOrigem,
        ufDestino,
        emitCrt: item.crtEmitente || invoice.emitente?.crt,
        emitCnpj: invoice.emitente?.cnpj,
        emitNome: invoice.emitente?.nome,
        emitSnIsentoPr: params.emitSnIsentoPr,
        infCpl: invoice.infCpl,
        regimeIbsCbsSimples: (invoice.emitente as any)?.regimeIbsCbsSimples,
        vinculacaoPagamentoSplit: (invoice as any).vinculacaoPagamentoSplit,
      },
      contextoEmpresa,
      destinacao: destItem,
      rateioCte: rateioPorIdx.get(item.index) ?? null,
      cteAplicado: Boolean(rateioCte?.aplicado),
      chaveCteFob: cteFob?.chaveAcesso,
      opcoes: {
        marco: params.marco,
        ds: params.ds,
        statusExtincaoRtc: params.statusExtincaoRtc,
        recalcularPisCofinsTema69: params.recalcularPisCofinsTema69,
        incluirIbsCbsBcIcms: params.incluirIbsCbsBcIcms,
        aplicarDiferimentoParcialArt16: params.aplicarDiferimentoParcialArt16,
        aplicarCarga12Art16SN: params.aplicarCarga12Art16SN,
        crtDestinatarioOverride: params.crtDestinatarioOverride,
        politicaContabilIbsCbs2026: params.politicaContabilIbsCbs2026,
      },
    });
  });

  // Cruzamento intra-nota de monofasia PIS/COFINS por NCM (Lei 10.485/2002 / Lei 10.147/2000)
  const porNcmMonofasia = new Map<string, ItemFiscalAuditado[]>();
  for (const it of itensAuditados) {
    const ncm8 = String(it.ncm || '').replace(/\D/g, '');
    if (ncm8.length === 8) {
      const lista = porNcmMonofasia.get(ncm8);
      if (lista) lista.push(it);
      else porNcmMonofasia.set(ncm8, [it]);
    }
  }
  const ncmsInconsistenciaMonofasia: string[] = [];
  for (const [ncm8, grupo] of porNcmMonofasia.entries()) {
    if (grupo.length < 2) continue;
    const cstsPis = new Set(
      grupo
        .map((g) => String(g.rawItem?.tributos?.cstPis || '').trim())
        .filter(Boolean)
    );
    const temMonofasico04 = cstsPis.has('04');
    const temTributado01 = cstsPis.has('01') || cstsPis.has('02');
    if (temMonofasico04 && temTributado01) {
      ncmsInconsistenciaMonofasia.push(ncm8);
      const itensDiv = grupo
        .filter((g) => ['01', '02'].includes(String(g.rawItem?.tributos?.cstPis || '').trim()))
        .map((g) => `#${g.nItem}`);
      for (const g of grupo) {
        const cstItem = String(g.rawItem?.tributos?.cstPis || '').trim();
        const msg =
          `INCONSISTENCIA_MONOFASIA_PIS_COFINS_FORNECEDOR: NCM ${ncm8} possui itens com CST 04 (monofásico) e item(ns) ${itensDiv.join(', ')} com CST ${cstItem === '01' || cstItem === '02' ? cstItem : '01/02'} na mesma NF-e (conferir cadastro do fornecedor / Lei 10.485/2002).`;
        if (!g.alertasFiscais.includes(msg)) {
          g.alertasFiscais = [...g.alertasFiscais, msg];
        }
      }
    }
  }
  if (ncmsInconsistenciaMonofasia.length > 0) {
    alertasGlobais.push(
      `INCONSISTENCIA_MONOFASIA_PIS_COFINS_FORNECEDOR: Divergência intra-nota de CST PIS/COFINS (04 vs 01/02) detectada nos NCM(s) ${ncmsInconsistenciaMonofasia.join(', ')}.`
    );
  }
  const qtdRegimeEsp = itensAuditados.filter((i) =>
    i.alertasFiscais.some((a) => a.startsWith('REGIME_ESPECIAL_ST_PR'))
  ).length;
  if (qtdRegimeEsp > 0) {
    alertasGlobais.push(
      `REGIME_ESPECIAL_ST_PR: ${qtdRegimeEsp} item(ns) com destaque/base ST sob Regime Especial do remetente no PR (sem provisão complementar na entrada).`
    );
  }

  const totalBruto = somarDec(itensAuditados.map((i) => i.custoCpc16.valorProdutoBruto));
  const totalFreteNfe = somarDec(itensAuditados.map((i) => i.custoCpc16.freteNfe));
  const totalFreteCte = somarDec(itensAuditados.map((i) => i.custoCpc16.freteCteFob));
  const totalTribNaoRecup = somarDec(
    itensAuditados.map((i) => i.custoCpc16.tributosNaoRecuperaveis.total)
  );
  const totalCredRecup = somarDec(
    itensAuditados.map((i) => i.custoCpc16.creditosRecuperaveis.total)
  );
  const totalCmv = somarDec(itensAuditados.map((i) => i.custoCpc16.cmvLiquidoTotal));

  return {
    chaveNfe: invoice.identificacao?.chaveAcesso,
    numeroNf: invoice.identificacao?.numero,
    serieNf: invoice.identificacao?.serie,
    dhEmi,
    emitenteCnpj: invoice.emitente?.cnpj,
    emitenteNome: invoice.emitente?.nome,
    ufOrigem,
    ufDestino,
    contextoEmpresa,
    cteFob: cteFob ?? null,
    rateioCte,
    itens: itensAuditados,
    totaisCpc16: {
      valorProdutosBruto: totalBruto.toNumber(),
      freteNfeTotal: totalFreteNfe.toNumber(),
      freteCteFobTotal: totalFreteCte.toNumber(),
      tributosNaoRecuperaveisTotal: totalTribNaoRecup.toNumber(),
      creditosRecuperaveisTotal: totalCredRecup.toNumber(),
      cmvLiquidoTotal: totalCmv.toNumber(),
    },
    alertasGlobais,
  };
}

/**
 * Converte `ItemFiscalAuditado` para `PrecificacaoItemInput` preservando integralmente o contrato auditado.
 */
export function converterAuditadoParaPrecificacao(
  auditado: ItemFiscalAuditado
): PrecificacaoItemInput {
  const temSaneamento = Boolean(
    auditado.saneamentoNcm?.overrideAtivo &&
      auditado.saneamentoNcm.ncmSaneadoSaida &&
      auditado.saneamentoNcm.impactoAntesDepois?.itemRecalculado
  );
  const fonteSaida = temSaneamento
    ? auditado.saneamentoNcm!.impactoAntesDepois!.itemRecalculado
    : auditado;
  const ncmEfetivo = temSaneamento ? auditado.saneamentoNcm!.ncmSaneadoSaida! : auditado.ncm;

  const t = fonteSaida.rawItem?.tributos || auditado.rawItem?.tributos || {};
  const c = fonteSaida.custoCpc16;
  const est = fonteSaida.tributacaoEstadual;

  const destinacaoPrecif: DestinacaoMercadoria =
    fonteSaida.destinacaoExplicita === 'revenda'
      ? 'comercializacao'
      : fonteSaida.destinacaoExplicita === 'insumo_industrial'
      ? 'industrializacao'
      : fonteSaida.destinacaoExplicita || 'uso_consumo';

  const medCheckPrecif = validarCClassTribMedicoAnexoXii({
    ncm: ncmEfetivo,
    descricao: auditado.xProd,
    cClassTrib: fonteSaida.tributacaoReforma.cClassTrib || t.cClassTrib,
  });
  const cClassTribSafe = medCheckPrecif.incompativel
    ? ''
    : fonteSaida.tributacaoReforma.cClassTrib || t.cClassTrib;
  const pisCofinsMonofasico =
    t.cstPis === '04' ||
    t.cstCofins === '04' ||
    detectarMonofasiaPisCofins(ncmEfetivo).ehMonofasico;

  return {
    index: auditado.nItem,
    codigo: auditado.cProd || `ITEM-${auditado.nItem}`,
    descricao: auditado.xProd,
    ncm: ncmEfetivo,
    cest: fonteSaida.cest ?? auditado.cest,
    cfop: est.cfopSaidaFornecedor,
    cfopEntradaMapeado: fonteSaida.cfopEntrada,
    destinacao: destinacaoPrecif,
    tipoEstabelecimento: auditado.contextoEmpresa.tipoEstabelecimento,
    cClassTrib: cClassTribSafe,
    cstIbsCbs: medCheckPrecif.incompativel ? '' : fonteSaida.tributacaoReforma.cstIbsCbs || t.cstIbsCbs,
    cstIcms: t.cstIcms,
    csosn: t.csosn,
    origemMercadoria: String(auditado.origTabelaA),
    crtEmitente: auditado.emitCrt,
    modFrete: auditado.cteFobVinculado ? '1' : auditado.rawItem?.modFrete,
    pesoBruto: auditado.rawItem?.pesoBruto,
    pRedBC: auditado.rawItem?.pRedBC ?? t.pRedBC,
    pRedBCST: auditado.rawItem?.pRedBCST ?? t.pRedBCST,
    vICMSDeson: auditado.rawItem?.vICMSDeson ?? t.vICMSDeson,
    motDesICMS: auditado.rawItem?.motDesICMS ?? t.motDesICMS,
    pMVAST: auditado.rawItem?.pMVAST ?? t.pMVAST,
    infAdProd: auditado.rawItem?.infAdProd,
    aliquotaCreditoIcmsSimplesPct: auditado.rawItem?.aliquotaCreditoIcmsSimplesPct ?? t.pCredSN,
    temSt: est.sujeitoStPr,
    pisCofinsMonofasico,
    cstPisCofins: t.cstPis || t.cstCofins,
    ufOrigem: auditado.ufOrigem,
    ufDestino: auditado.ufDestino,
    dataFatoGerador: auditado.dhEmi ? auditado.dhEmi.slice(0, 10) : undefined,
    quantidade: auditado.qCom,
    valorBrutoEntrada: c.valorProdutoBruto,
    freteSeguroOutrasEntrada: c.freteSeguroOutrosTotal,
    descontoIncondicionalEntrada: c.descontoIncondicional,
    ipiEntrada: c.tributosNaoRecuperaveis.ipi,
    icmsStEntrada: c.tributosNaoRecuperaveis.icmsSt,
    fcpStEntrada: c.tributosNaoRecuperaveis.fecopSt,
    iiEntrada: c.tributosNaoRecuperaveis.ii,
    isEntrada: c.tributosNaoRecuperaveis.impostoSeletivo,
    credIcmsEntrada: c.creditosRecuperaveis.icmsTotal,
    credPisCofinsEntrada: c.creditosRecuperaveis.pisCofinsTotal,
    credCbsEntrada: c.creditosRecuperaveis.cbs,
    credIbsEntrada: c.creditosRecuperaveis.ibs,
    auditoriaCreditos: fonteSaida.auditoriaCreditos,
    freteCteFobRateado: c.freteCteFob,
    cmvLiquidoUnitarioAuditado: c.cmvLiquidoUnitario,
    itemAuditado: auditado,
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
      vIBS: t.vIBS ?? t.vIbs,
      pCBS: t.pCBS,
      vCBS: t.vCBS ?? t.vCbs,
      vBCIbsCbs: t.vBCIbsCbs,
      pIS: t.pIS,
      vIS: t.vIS ?? t.vIs,
    },
  };
}

/**
 * Converte `ItemFiscalAuditado` para `ParametrizacaoItemInput` preservando origem, NCM, Anexo IX e CPC 16 R1.
 */
export function converterAuditadoParaParametrizacao(
  auditado: ItemFiscalAuditado,
  marco?: MarcoLegal | null
): ParametrizacaoItemInput {
  const temSaneamento = Boolean(
    auditado.saneamentoNcm?.overrideAtivo &&
      auditado.saneamentoNcm.ncmSaneadoSaida &&
      auditado.saneamentoNcm.impactoAntesDepois?.itemRecalculado
  );
  const fonteSaida = temSaneamento
    ? auditado.saneamentoNcm!.impactoAntesDepois!.itemRecalculado
    : auditado;
  const ncmEfetivo = temSaneamento ? auditado.saneamentoNcm!.ncmSaneadoSaida! : auditado.ncm;

  const t = fonteSaida.rawItem?.tributos || auditado.rawItem?.tributos || {};
  const est = fonteSaida.tributacaoEstadual;
  const fcp = est.fecopPrPct || obterFcpPorUf(auditado.ufDestino, marco);
  const dataFato = auditado.dhEmi ? auditado.dhEmi.slice(0, 10) : undefined;
  let cestSaida = fonteSaida.cest ?? auditado.cest;
  if (!est.sujeitoStPr) {
    cestSaida = undefined;
  } else {
    const colisaoSaida = cestSaida
      ? detectarColisaoSegmentoCest({
          cest: cestSaida,
          ncm: ncmEfetivo,
          descricao: auditado.xProd,
        })
      : { colisao: false };
    if (!cestSaida || colisaoSaida.colisao) {
      const resCest = resolverCestMvaSeguro({
        ncm: ncmEfetivo,
        descricao: auditado.xProd,
        uf: auditado.ufDestino || 'PR',
        dataFatoGerador: dataFato,
      });
      if (resCest.sujeitoSt && resCest.cestTabela) {
        cestSaida = resCest.cestTabela;
      } else if (colisaoSaida.colisao) {
        cestSaida = undefined;
      }
    }
  }

  return {
    codigoProduto: auditado.cProd || `ITEM-${auditado.nItem}`,
    descricao: auditado.xProd,
    infAdProd: auditado.rawItem?.infAdProd,
    ncm: ncmEfetivo,
    cest: cestSaida,
    cfopOrigem: est.cfopSaidaFornecedor,
    cfopEntradaSugerido: est.cfopEntradaSugerido,
    cfopSaidaSugerido: est.cfopSaidaSugerido,
    cstIcmsOrigem: t.cstIcms,
    csosnOrigem: t.csosn,
    cClassTribSugerido: fonteSaida.tributacaoReforma.cClassTrib,
    cstIbsCbsSugerido: fonteSaida.tributacaoReforma.cstIbsCbs,
    reducaoIbsCbsPct: fonteSaida.tributacaoReforma.reducaoIbsCbsPct,
    beneficioIcmsPr:
      fonteSaida.tributacaoReforma.requerConferenciaAnexoIX ? 'CONV-ICMS-52-1991' : undefined,
    pRedBC: auditado.rawItem?.pRedBC ?? t.pRedBC,
    fcpPct: fcp,
    valorUnitario:
      auditado.vUnCom ||
      new DecimalHalfEven(fonteSaida.custoCpc16.valorProdutoBruto)
        .div(auditado.qCom > 0 ? auditado.qCom : 1)
        .toDecimalPlaces(4)
        .toNumber(),
    quantidade: auditado.qCom,
    itemAuditado: auditado,
    custoCpc16: fonteSaida.custoCpc16,
  };
}
