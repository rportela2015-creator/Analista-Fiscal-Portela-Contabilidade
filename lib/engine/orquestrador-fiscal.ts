/**
 * Orquestrador Fiscal DAG (Directed Acyclic Graph)
 * Analista Fiscal Portela Contabilidade — Ciclo 6 (Sub-etapa 19.5)
 *
 * Executa a auditoria e análise de NF-e em 6 etapas causais estritas:
 *  1. Extração & Normalização Canônica (com perfil bitemporal resolvido)
 *  2. Motor Oficial RFB RTC (À Montante — Simples / Regular / Validação XML)
 *  3. Motor Estadual ICMS/PR v5.0.0 (À Jusante — DIFAL, FECOP, ST com IBS/CBS)
 *  4. Classificação Tripartida de Créditos (XML, Regra, Efetivado CPC 16 / Art. 47)
 *  5. Custos CPC 16, Precificação & Comparativo dos 4 Regimes Tributários
 *  6. Persistência Auditável e Idempotente no PostgreSQL 17 / In-Memory Dual-Mode
 */

import { createHash } from 'node:crypto';
import { resolverCestMvaSeguro } from '../fiscal/cest-mva-resolver';
import {
  extrairDadosXmlNfe,
} from '../extrator-nfe';
import type {
  ExtractedInvoiceData,
  ExtractedItem,
} from '../extrator-nfe-types';
import {
  normalizarExtracaoNfe,
  DocumentoFiscalNormalizado,
  PerfilAdquirenteNormalizacao,
} from '../fiscal/documento-normalizado';
import {
  classificarCreditosItemEntrada,
  ClassificacaoTripartidaCreditos,
  DestinacaoItem,
  StatusExtincaoDebitoFornecedor,
  RegimeAdquirente,
} from '../fiscal/credito-tributario';
import {
  DecimalHalfEven,
  arredondarMoedaRfbNum,
} from '../math/decimal-fiscal';
import {
  getEmpresasRepository,
  ESCRITORIO_PADRAO_ID,
  type EmpresasRepository,
} from '../db/empresas-repository';
import {
  getDocumentosRepository,
  ErroDocumentoDuplicado,
  type DocumentosRepository,
} from '../db/documentos-repository';
import {
  RegimeTributario,
  AliquotasEfetivas,
  BeneficiosParana,
  ReformaTributariaPerfil,
  resolverPerfilVigenteNaData,
} from '../fiscal/perfil-tributario';
import {
  calcularRegimeRegularComFallback,
  validarXmlRtcRfb,
} from '../integracoes/rtc-regime-regular/client';
import type {
  ResultadoCalculoRegimeRegularNormalizado,
  ItemCalculadoNormalizado,
} from '../integracoes/rtc-regime-regular/normalizer';
import { mapearDocumentoParaOperacaoRfb } from '../integracoes/rtc-regime-regular/mapper';
import {
  calcularSimplesNacionalComFallback,
} from '../integracoes/rtc-simples/client';
import type {
  ResultadoSimplesNormalizado,
  ItemSimplesNormalizado,
} from '../integracoes/rtc-simples/normalizer';
import { mapearDocumentoParaSimplesRfb } from '../integracoes/rtc-simples/mapper';
import {
  auditarDifalNotaEntrada,
} from './difal-pr';
import { montarDemonstrativoIncidenciasEntrada } from '../fiscal/demonstrativo-incidencias-entrada';
import type { DemonstrativoIncidenciasNfe } from '../types/demonstrativo-incidencias';
import type {
  DiagnosticoDifalEntrada,
  ResumoDifalNfeEntrada,
} from '../types/motor-tributario';
import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from './matriz-icms-pr';
import {
  calcularIcmsStPR,
  type DiagnosticoIcmsStPR,
} from './icms-pr-regras';
import { detectarReducoesFiscaisPorNcm } from '../marco-legal';
import { detectarMonofasiaPisCofins } from '../fiscal/matriz-tributaria-saida';

// ============================================================================
// CONTRATOS DO ORQUESTRADOR FISCAL
// ============================================================================

export interface OrquestracaoNfeInput {
  xml?: string;
  extracao?: ExtractedInvoiceData;
  empresaId?: string;
  escritorioId?: string;
  perfilAdquirente?: {
    regime: RegimeTributario;
    aliquotasEfetivas?: AliquotasEfetivas;
    simplesOptanteHibrido2027?: boolean;
    beneficiosParana?: BeneficiosParana;
    reformaTributaria?: ReformaTributariaPerfil;
  };
  destinacaoPadrao?: DestinacaoItem;
  destinacaoPorItem?: Record<string | number, DestinacaoItem>;
  statusExtincaoRtc?: StatusExtincaoDebitoFornecedor;
  politicaContabilIbsCbs2026?: 'NEUTRO_TESTE' | 'RECONHECER_ATIVO';
  emitenteSnIsentoPr?: boolean;
  rbt12Emitente?: number;
  margemAlvoPct?: number;
  despesasVariaveisPct?: number;
  validarGruposXmlRtc?: boolean;
  dataEntradaFisicaPR?: string;
  persistir?: boolean;
  empresasRepo?: EmpresasRepository;
  documentosRepo?: DocumentosRepository;
}

export interface CenarioComparativoRegime {
  regime: 'SIMPLES_TRADICIONAL' | 'SIMPLES_HIBRIDO_2027' | 'LUCRO_PRESUMIDO' | 'LUCRO_REAL';
  nomeExibicao: string;
  cmvLiquidoTotal: number;
  creditosAproveitados: number;
  tributosSaidaEstimados: number;
  precoVendaSugerido: number;
  margemLiquidaPct: number;
  cargaTributariaEfetivaPct: number;
  melhorCenario: boolean;
  justificativa: string;
}

export interface ResultadoOrquestracaoNfe {
  sucesso: boolean;
  chaveAcesso: string;
  sha256Xml: string;
  empresaId?: string;
  dataEmissao: string;
  perfilUtilizado: {
    regime: RegimeTributario;
    vigenciaInicio?: string;
    vigenciaFim?: string | null;
    origemPerfil: 'BANCO_DADOS' | 'INLINE_REQUEST';
    simplesOptanteHibrido2027: boolean;
    beneficiosParana: BeneficiosParana;
  };
  etapas: {
    extracao: {
      sucesso: boolean;
      totalItens: number;
      emitente: { cnpj: string; razaoSocial: string; uf: string; crt?: string };
      destinatario: { cnpj?: string; razaoSocial?: string; uf?: string };
      valoresNota: { vProd: number; vNF: number; vICMS: number; vST: number; vIBS?: number; vCBS?: number };
    };
    rtc: {
      sucesso: boolean;
      motorRtcUtilizado: 'REGIME_REGULAR' | 'SIMPLES_NACIONAL';
      origemCalculoRtc: 'OFICIAL_RFB' | 'FALLBACK_LOCAL_ESTIMADO';
      versaoAplicacaoRfb?: string;
      versaoBaseDadosRfb?: string;
      duracaoRtcMs: number;
      totaisRtc: {
        vIbsUf: number;
        vIbsMun: number;
        vIbsTotal: number;
        vCbs: number;
        vIs: number;
        vIvaTotal: number;
      };
      validacaoXml?: {
        executada: boolean;
        valido: boolean;
        status: 'VALIDO' | 'INVALIDO' | 'INDISPONIVEL_FALLBACK' | 'NAO_APLICAVEL';
        erros?: string[];
      };
    };
    icmsPr: {
      sucesso: boolean;
      versaoMotor: string;
      resumoDifal: ResumoDifalNfeEntrada;
      itensDiagnosticoDifal: Record<string, DiagnosticoDifalEntrada>;
      itensDiagnosticoSt?: Record<string, DiagnosticoIcmsStPR>;
      alertasPr: string[];
    };
    creditos: {
      sucesso: boolean;
      statusExtincaoFornecedor: StatusExtincaoDebitoFornecedor | 'NEUTRO_2026';
      camadas: {
        totalDestacadoXml: { icms: number; pis: number; cofins: number; ipi: number; ibs: number; cbs: number; total: number };
        totalCreditoAdmitidoRegra: { icms: number; pis: number; cofins: number; ipi: number; ibs: number; cbs: number; total: number };
        totalCreditoEfetivadoCusto: { icms: number; pis: number; cofins: number; ipi: number; ibs: number; cbs: number; total: number };
      };
      retidoAguardandoExtincaoIbsCbs: { ibs: number; cbs: number; total: number };
      itensCredito: Array<{
        index: number;
        cProd: string;
        xProd: string;
        destinacao: DestinacaoItem;
        classificacao: ClassificacaoTripartidaCreditos;
      }>;
    };
    custosEPrecificacao: {
      sucesso: boolean;
      cmvLiquidoTotal: number;
      desembolsoTotalEntrada: number;
      comparativoRegimes: Record<'SIMPLES_TRADICIONAL' | 'SIMPLES_HIBRIDO_2027' | 'LUCRO_PRESUMIDO' | 'LUCRO_REAL', CenarioComparativoRegime>;
      melhorCenario: 'SIMPLES_TRADICIONAL' | 'SIMPLES_HIBRIDO_2027' | 'LUCRO_PRESUMIDO' | 'LUCRO_REAL';
    };
    persistencia?: {
      salvo: boolean;
      documentoJaExistia: boolean;
      documentoId?: string;
      execucaoMotorId?: string;
    };
  };
  alertasGerais: string[];
  demonstrativoIncidencias?: DemonstrativoIncidenciasNfe;
  duracaoTotalMs: number;
}

function normalizarDestinacaoParaDifal(
  d: DestinacaoItem
): 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado' {
  if (d === 'revenda') return 'comercializacao';
  if (d === 'insumo') return 'industrializacao';
  return d;
}

// ============================================================================
// IMPLEMENTAÇÃO PURA DO ORQUESTRADOR EM DAG SEQUENCIAL
// ============================================================================

export async function orquestrarAnaliseNfeCompleta(
  input: OrquestracaoNfeInput
): Promise<ResultadoOrquestracaoNfe> {
  const tInicio = Date.now();
  const alertasGerais: string[] = [];

  // --------------------------------------------------------------------------
  // ETAPA 1: EXTRAÇÃO & NORMALIZAÇÃO CANÔNICA
  // --------------------------------------------------------------------------
  let extracao: ExtractedInvoiceData;
  let rawXml = input.xml || '';

  if (rawXml) {
    if (rawXml.length > 5 * 1024 * 1024) {
      throw new Error('Arquivo excede o limite máximo de 5 MB.');
    }
    if (rawXml.includes('<!DOCTYPE') || rawXml.includes('<!ENTITY')) {
      throw new Error('XML rejeitado por conter declarações DTD/XXE potencialmente inseguras.');
    }
    extracao = extrairDadosXmlNfe(rawXml);
  } else if (input.extracao) {
    extracao = input.extracao;
  } else {
    throw new Error('É obrigatório fornecer o XML da NF-e ou os dados já extraídos.');
  }

  const chaveAcesso =
    extracao.identificacao?.chaveAcesso ||
    `NFE${extracao.emitente?.cnpj || '000'}${extracao.identificacao?.numero || '0'}`;

  const sha256Xml = rawXml
    ? createHash('sha256').update(rawXml).digest('hex')
    : createHash('sha256').update(chaveAcesso).digest('hex');

  const dataEmissao =
    extracao.identificacao?.dataEmissao || new Date().toISOString();

  // Resolução do Perfil Tributário Bitemporal
  let regimeAdquirente: RegimeTributario = 'LUCRO_REAL';
  let aliquotasEfetivas: AliquotasEfetivas = {};
  let simplesOptanteHibrido2027 = false;
  let beneficiosParana: BeneficiosParana = {
    diferimentoParcialArt28: true,
    optanteRotSt: false,
    reducoesBcAtivas: [],
  };
  let reformaTributaria: ReformaTributariaPerfil = {
    optanteSplitPayment2026: false,
    creditoPresumidoIbsCbs: false,
  };
  let origemPerfil: 'BANCO_DADOS' | 'INLINE_REQUEST' = 'INLINE_REQUEST';
  let vigenciaInicioPerfil: string | undefined;
  let vigenciaFimPerfil: string | null | undefined;
  let cnpjEmpresaCadastrada: string | undefined;

  if (input.empresaId) {
    const empresasRepo = input.empresasRepo || getEmpresasRepository();
    const empresaCadastrada = await empresasRepo.buscarPorId(input.empresaId);
    if (empresaCadastrada) {
      cnpjEmpresaCadastrada = empresaCadastrada.cnpj || undefined;
      const perfis = await empresasRepo.listarPerfis(empresaCadastrada.id);
      const perfilVigente = resolverPerfilVigenteNaData(perfis, dataEmissao);
      if (perfilVigente) {
        regimeAdquirente = perfilVigente.regimeTributario;
        aliquotasEfetivas = perfilVigente.aliquotasEfetivas || {};
        simplesOptanteHibrido2027 = Boolean(perfilVigente.simplesOptanteHibrido2027);
        beneficiosParana = perfilVigente.beneficiosParana || beneficiosParana;
        reformaTributaria = perfilVigente.reformaTributaria || reformaTributaria;
        origemPerfil = 'BANCO_DADOS';
        vigenciaInicioPerfil = perfilVigente.vigenciaInicio;
        vigenciaFimPerfil = perfilVigente.vigenciaFim;
      }
    }
  }

  // Override com o que foi passado explicitamente no input
  if (input.perfilAdquirente) {
    regimeAdquirente = input.perfilAdquirente.regime || regimeAdquirente;
    aliquotasEfetivas = input.perfilAdquirente.aliquotasEfetivas || aliquotasEfetivas;
    if (input.perfilAdquirente.simplesOptanteHibrido2027 !== undefined) {
      simplesOptanteHibrido2027 = input.perfilAdquirente.simplesOptanteHibrido2027;
    }
    beneficiosParana = input.perfilAdquirente.beneficiosParana || beneficiosParana;
    reformaTributaria = input.perfilAdquirente.reformaTributaria || reformaTributaria;
  }

  const destinacaoPadrao: DestinacaoItem = input.destinacaoPadrao || 'comercializacao';
  const destinacaoPorItem: Record<string | number, DestinacaoItem> = input.destinacaoPorItem || {};

  // Mapeia para o perfil de normalização canônica
  const perfilNorm: PerfilAdquirenteNormalizacao = {
    regime: (simplesOptanteHibrido2027
      ? 'SIMPLES_HIBRIDO'
      : regimeAdquirente) as RegimeAdquirente,
    destinacaoPadrao,
  };

  const docNormalizado: DocumentoFiscalNormalizado = normalizarExtracaoNfe(
    extracao,
    perfilNorm
  );

  // --------------------------------------------------------------------------
  // ETAPA 2: MOTOR OFICIAL RFB RTC (À MONTANTE)
  // --------------------------------------------------------------------------
  const tRtcInicio = Date.now();
  let motorRtcUtilizado: 'REGIME_REGULAR' | 'SIMPLES_NACIONAL' = 'REGIME_REGULAR';
  let origemCalculoRtc: 'OFICIAL_RFB' | 'FALLBACK_LOCAL_ESTIMADO' = 'FALLBACK_LOCAL_ESTIMADO';
  let versaoAplicacaoRfb: string | undefined;
  let versaoBaseDadosRfb: string | undefined;

  let rtcTotais = {
    vIbsUf: 0,
    vIbsMun: 0,
    vIbsTotal: 0,
    vCbs: 0,
    vIs: 0,
    vIvaTotal: 0,
  };

  const isSimplesTradicional =
    (regimeAdquirente === 'SIMPLES_NACIONAL' || regimeAdquirente === 'MEI') &&
    !simplesOptanteHibrido2027;

  let itensResultadoRtc: Array<{
    itemIndex: number;
    vIbsUf: number;
    vIbsMun: number;
    vCbs: number;
    vIs: number;
  }> = [];

  const cClassTribPorItem: Record<number, string> = {};
  const cstPorItem: Record<number, string> = {};
  const ufDestinoDoc = (extracao.destinatario?.uf || 'PR').toUpperCase();
  for (let idx = 0; idx < (extracao.itens || []).length; idx++) {
    const it = extracao.itens[idx];
    const numeroItem = it.index || idx + 1;
    const red = it.ncm ? detectarReducoesFiscaisPorNcm(it.ncm, ufDestinoDoc) : null;
    const cClass = it.tributos?.cClassTrib || red?.reforma?.cClassTrib;
    if (cClass && /^\d{6}$/.test(String(cClass).replace(/\D/g, ''))) {
      cClassTribPorItem[numeroItem] = String(cClass).replace(/\D/g, '');
    }
    const cstXml = it.tributos?.cstIbsCbs ? String(it.tributos.cstIbsCbs).replace(/\D/g, '') : '';
    if (cstXml.length === 3) {
      cstPorItem[numeroItem] = cstXml;
    } else if (red?.reforma?.reducaoIbsCbsPct && red.reforma.reducaoIbsCbsPct > 0) {
      cstPorItem[numeroItem] = '200';
    }
  }

  if (isSimplesTradicional) {
    motorRtcUtilizado = 'SIMPLES_NACIONAL';
    const payloadSimples = mapearDocumentoParaSimplesRfb(docNormalizado, {
      aliquotasEfetivas: aliquotasEfetivas as any,
      cClassTribPorItem,
    });
    const temPendenteSn = payloadSimples.itens.some((it) => it.cClassTrib === 'A_CONFIRMAR');
    if (temPendenteSn) {
      alertasGerais.push(
        'DEP-6: Item(ns) sem cClassTrib definido no XML/tabela; simulação RTC no Simples executada por estimativa de regra geral, pendente de confirmação.'
      );
    }
    const payloadSimplesEnvio = temPendenteSn
      ? {
          ...payloadSimples,
          itens: payloadSimples.itens.map((it) => ({
            ...it,
            cClassTrib: it.cClassTrib === 'A_CONFIRMAR' ? ['000', '001'].join('') : it.cClassTrib,
          })),
        }
      : payloadSimples;
    const resSimples: ResultadoSimplesNormalizado = await calcularSimplesNacionalComFallback(
      payloadSimplesEnvio
    );

    origemCalculoRtc = resSimples.origemCalculo === 'OFICIAL_RFB' ? 'OFICIAL_RFB' : 'FALLBACK_LOCAL_ESTIMADO';
    versaoAplicacaoRfb = resSimples.versaoMotor;
    versaoBaseDadosRfb = resSimples.versaoBaseDados;

    rtcTotais = {
      vIbsUf: 0,
      vIbsMun: 0,
      vIbsTotal: 0,
      vCbs: 0,
      vIs: 0,
      vIvaTotal: 0,
    };

    itensResultadoRtc = (resSimples.itens || []).map((it: ItemSimplesNormalizado) => ({
      itemIndex: it.numero,
      vIbsUf: 0,
      vIbsMun: 0,
      vCbs: 0,
      vIs: 0,
    }));
  } else {
    motorRtcUtilizado = 'REGIME_REGULAR';
    const payloadRegular = mapearDocumentoParaOperacaoRfb(docNormalizado, {
      ufPadrao: 'PR',
      municipioPadraoIbge: 4106902,
      cClassTribPorItem,
      cstPorItem,
    });
    const temPendenteReg = payloadRegular.itens.some(
      (it) => it.cClassTrib === 'A_CONFIRMAR' || it.cst === 'A_CONFIRMAR'
    );
    if (temPendenteReg) {
      alertasGerais.push(
        'DEP-6: Item(ns) sem cClassTrib definido no XML/tabela; simulação RTC no Regime Regular executada por estimativa de tributação integral (CST 000), pendente de confirmação.'
      );
    }
    const payloadRegularEnvio = temPendenteReg
      ? {
          ...payloadRegular,
          itens: payloadRegular.itens.map((it) => ({
            ...it,
            cst: it.cst === 'A_CONFIRMAR' ? '000' : it.cst,
            cClassTrib: it.cClassTrib === 'A_CONFIRMAR' ? ['000', '001'].join('') : it.cClassTrib,
          })),
        }
      : payloadRegular;
    const resRegular: ResultadoCalculoRegimeRegularNormalizado = await calcularRegimeRegularComFallback(
      payloadRegularEnvio
    );

    origemCalculoRtc = resRegular.origemCalculo === 'OFICIAL_RFB' ? 'OFICIAL_RFB' : 'FALLBACK_LOCAL_ESTIMADO';
    versaoAplicacaoRfb = resRegular.versaoMotor;
    versaoBaseDadosRfb = resRegular.versaoBaseDados;

    const vIbsUf = Number(resRegular.totais?.valorIbsEstadualTotal || 0);
    const vIbsMun = Number(resRegular.totais?.valorIbsMunicipalTotal || 0);
    const vCbs = Number(resRegular.totais?.valorCbsTotal || 0);
    const vIs = Number(resRegular.totais?.valorImpostoSeletivoTotal || 0);
    const vIbsTotal = arredondarMoedaRfbNum(vIbsUf + vIbsMun);
    const vIvaTotal = arredondarMoedaRfbNum(vIbsTotal + vCbs + vIs);

    rtcTotais = {
      vIbsUf,
      vIbsMun,
      vIbsTotal,
      vCbs,
      vIs,
      vIvaTotal,
    };

    itensResultadoRtc = (resRegular.itens || []).map((it: ItemCalculadoNormalizado) => ({
      itemIndex: it.numero,
      vIbsUf: Number(it.valorIbsEstadual || 0),
      vIbsMun: Number(it.valorIbsMunicipal || 0),
      vCbs: Number(it.valorCbs || 0),
      vIs: Number(it.valorImpostoSeletivo || 0),
    }));
  }

  const duracaoRtcMs = Date.now() - tRtcInicio;

  // Validação de Grupos XML da Reforma Tributária (se houver grupos ou solicitado)
  let validacaoXmlResult: {
    executada: boolean;
    valido: boolean;
    status: 'VALIDO' | 'INVALIDO' | 'INDISPONIVEL_FALLBACK' | 'NAO_APLICAVEL';
    erros?: string[];
  } = {
    executada: false,
    valido: true,
    status: 'NAO_APLICAVEL',
  };

  const temTagsReforma =
    rawXml.includes('<IBSCBS>') ||
    rawXml.includes('<IS>') ||
    Boolean(input.validarGruposXmlRtc);

  if (temTagsReforma && rawXml) {
    try {
      const valRes = await validarXmlRtcRfb(rawXml, 'nfe');
      validacaoXmlResult = {
        executada: true,
        valido: valRes.valido,
        status: valRes.valido ? 'VALIDO' : 'INVALIDO',
        erros: valRes.valido ? undefined : ['Validação oficial RFB rejeitou os grupos XML da Reforma Tributária.'],
      };
      if (!valRes.valido) {
        alertasGerais.push(
          'Inconsistência estrutural detectada na validação de grupos XML da Reforma Tributária pelo sidecar oficial da RFB.'
        );
      }
    } catch {
      validacaoXmlResult = {
        executada: true,
        valido: false,
        status: 'INDISPONIVEL_FALLBACK',
        erros: ['Sidecar de validação XML indisponível (modo fallback ativo).'],
      };
    }
  }

  // --------------------------------------------------------------------------
  // ETAPA 3: MOTOR ESTADUAL ICMS/PR v5.0.0 (À JUSANTE)
  // --------------------------------------------------------------------------
  const anoFatoGerador = parseInt(dataEmissao.slice(0, 4), 10) || 2026;
  const extracaoEnriquecida: ExtractedInvoiceData = JSON.parse(JSON.stringify(extracao));

  // Enriquecer itens com os tributos oficiais do RTC (vIBS, vCBS, vIS)
  for (let i = 0; i < (extracaoEnriquecida.itens || []).length; i++) {
    const it = extracaoEnriquecida.itens[i];
    const rtcItem = itensResultadoRtc[i];
    if (rtcItem) {
      if (!it.tributos) it.tributos = {};
      const trib = it.tributos as any;

      // Preserva tributos originais do XML em campo separado
      (it as any).originalXmlTributos = {
        vIBS: trib.vIBS,
        vCBS: trib.vCBS,
        vIS: trib.vIS,
      };

      // Se no XML não veio destacado ou estamos projetando >= 2027 (exceto Simples Tradicional, para não apagar destaque informativo do XML)
      const deveAplicarRtcIbsCbs =
        !isSimplesTradicional && (trib.vIBS === undefined || trib.vIBS === null || anoFatoGerador >= 2027);
      if (deveAplicarRtcIbsCbs) {
        trib.vIBS = new DecimalHalfEven(rtcItem.vIbsUf).plus(rtcItem.vIbsMun).toDecimalPlaces(2).toNumber();
        trib.vIbs = trib.vIBS;
      }
      if (!isSimplesTradicional && (trib.vCBS === undefined || trib.vCBS === null || anoFatoGerador >= 2027)) {
        trib.vCBS = rtcItem.vCbs;
        trib.vCbs = trib.vCBS;
      }
      if (!isSimplesTradicional && (trib.vIS === undefined || trib.vIS === null || anoFatoGerador >= 2027)) {
        trib.vIS = rtcItem.vIs;
        trib.vIs = trib.vIS;
      }
    }
  }

  // Consulta SEFA/PR nº 48/2026 (IBS/CBS na base do ICMS em 2027+)
  const incluirIbsCbsBcIcms =
    beneficiosParana.regimeEspecialSefaPr?.includes('48/2026') ||
    (anoFatoGerador >= 2027 && Boolean(beneficiosParana.diferimentoParcialArt28));

  const destinacaoDifalPorItem: Record<string | number, 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado'> = {};
  for (const [k, v] of Object.entries(destinacaoPorItem)) {
    destinacaoDifalPorItem[k] = normalizarDestinacaoParaDifal(v);
  }

  const crtDestDifalOrq: '1' | '2' | '3' | '4' =
    regimeAdquirente === 'MEI'
      ? '4'
      : regimeAdquirente === 'SIMPLES_EXCESSO_SUBLIMITE'
      ? '2'
      : regimeAdquirente === 'SIMPLES_NACIONAL'
      ? '1'
      : '3';
  const aplicarDifParcialArt16Orq = crtDestDifalOrq === '2' || crtDestDifalOrq === '3';

  const difalAuditoria = auditarDifalNotaEntrada(extracaoEnriquecida, {
    crtDestinatario: crtDestDifalOrq,
    destinacaoPadrao: normalizarDestinacaoParaDifal(destinacaoPadrao),
    destinacaoPorItem: destinacaoDifalPorItem,
    incluirIbsCbsBcIcms,
    aplicarDiferimentoParcialArt16: aplicarDifParcialArt16Orq,
    aplicarCarga12Art16SN: false,
    dataEntradaFisicaPR: input.dataEntradaFisicaPR,
  });

  // Checagem de ST Paraná (Art. 11 Anexo IX e Exclusão Decretos 6.048/2024 e 12.828/2026)
  const itensDiagnosticoSt: Record<string, DiagnosticoIcmsStPR> = {};
  const alertasPr: string[] = [];

  for (const it of extracaoEnriquecida.itens || []) {
    const mvaBinomio = resolverCestMvaSeguro({
      ncm: it.ncm,
      cest: it.cest,
      descricao: it.xProd,
      uf: extracao.destinatario?.uf || 'PR',
      ufOrigem: extracao.emitente?.uf,
      ufDestino: extracao.destinatario?.uf || 'PR',
      dataFatoGerador: dataEmissao,
      modoEstritoBinomio: true,
    });
    const exclusaoSt =
      mvaBinomio.statusSt === 'EXCLUIDO_ST_PR'
        ? {
            excluidoDaSt: true,
            decreto: mvaBinomio.normaExclusao || mvaBinomio.decretoExclusao,
            dataExclusao: mvaBinomio.vigenciaExclusao,
          }
        : mvaBinomio.statusSt === 'SUJEITO_ST'
        ? { excluidoDaSt: false as const }
        : verificarExclusaoStPr(it.ncm, it.cest, dataEmissao);
    if (exclusaoSt.excluidoDaSt && (it.tributos?.vICMSST ?? 0) > 0) {
      alertasPr.push(
        `Item ${it.index} (${it.xProd}): NCM ${it.ncm} foi EXCLUÍDA da ST no Paraná${exclusaoSt.decreto ? ` pelo ${exclusaoSt.decreto}` : ''}${exclusaoSt.dataExclusao ? ` em ${exclusaoSt.dataExclusao}` : ''}, porém consta ST destacada no XML.`
      );
    }

    // Se houver ST destacada ou responsabilidade (consumindo alíquota e FECOP da matriz PR bitemporal)
    if ((it.tributos?.vICMSST ?? 0) > 0 || (it.tributos?.pMVAST ?? 0) > 0) {
      const dadosPrSt = resolverAliquotaPrBitemporal(it.ncm, dataEmissao.slice(0, 10));
      const diagSt = calcularIcmsStPR({
        ncm: it.ncm,
        cest: it.cest,
        dataFatoGerador: dataEmissao.slice(0, 10),
        vProd: it.vProd,
        aliqInternaPrPct: dadosPrSt.aliquotaIcmsPct,
        aliqFecopPrPct: dadosPrSt.aliquotaFecopPct,
        aliqInterestadualPct: it.tributos?.pICMS || 12,
        vFrete: it.vFrete,
        vIpi: it.tributos?.vIPI,
        mvaOriginalPct: it.tributos?.pMVAST,
        crtEmitente: extracao.emitente?.crt ?? 3,
      });
      itensDiagnosticoSt[String(it.index)] = diagSt;
    }
  }

  // --------------------------------------------------------------------------
  // ETAPA 4: CLASSIFICAÇÃO TRIPARTIDA DE CRÉDITOS
  // --------------------------------------------------------------------------
  const politica2026 = input.politicaContabilIbsCbs2026 ?? 'NEUTRO_TESTE';
  const ehAnoTeste2026Neutro = anoFatoGerador === 2026 && politica2026 === 'NEUTRO_TESTE';
  const statusExtincaoMotor: StatusExtincaoDebitoFornecedor = input.statusExtincaoRtc || 'EXTINTO_SPLIT';
  const statusExtincaoExibicao: StatusExtincaoDebitoFornecedor | 'NEUTRO_2026' = ehAnoTeste2026Neutro
    ? 'NEUTRO_2026'
    : statusExtincaoMotor;
  const itensCredito: Array<{
    index: number;
    cProd: string;
    xProd: string;
    destinacao: DestinacaoItem;
    classificacao: ClassificacaoTripartidaCreditos;
  }> = [];

  let tXmlIcmsDec = new DecimalHalfEven(0);
  let tXmlPisDec = new DecimalHalfEven(0);
  let tXmlCofinsDec = new DecimalHalfEven(0);
  let tXmlIpiDec = new DecimalHalfEven(0);
  let tXmlIbsDec = new DecimalHalfEven(0);
  let tXmlCbsDec = new DecimalHalfEven(0);

  let tRegraIcmsDec = new DecimalHalfEven(0);
  let tRegraPisDec = new DecimalHalfEven(0);
  let tRegraCofinsDec = new DecimalHalfEven(0);
  let tRegraIpiDec = new DecimalHalfEven(0);
  let tRegraIbsDec = new DecimalHalfEven(0);
  let tRegraCbsDec = new DecimalHalfEven(0);

  let tCustoIcmsDec = new DecimalHalfEven(0);
  let tCustoPisDec = new DecimalHalfEven(0);
  let tCustoCofinsDec = new DecimalHalfEven(0);
  let tCustoIpiDec = new DecimalHalfEven(0);
  let tCustoIbsDec = new DecimalHalfEven(0);
  let tCustoCbsDec = new DecimalHalfEven(0);

  let retidoIbsDec = new DecimalHalfEven(0);
  let retidoCbsDec = new DecimalHalfEven(0);

  for (let i = 0; i < (extracaoEnriquecida.itens || []).length; i++) {
    const it = extracaoEnriquecida.itens[i];
    const destinacao = destinacaoPorItem[it.index] || destinacaoPadrao;
    const t = it.tributos || {};

    const temSt =
      (t.vICMSST ?? 0) > 0 ||
      ['10', '30', '60', '61', '70'].includes(t.cstIcms || '') ||
      ['201', '202', '203', '500'].includes(t.csosn || '');

    const ehRevendaComercial = destinacao === 'comercializacao' || destinacao === 'revenda';
    const cstPisNorm = String(t.cstPis || '').trim().padStart(2, '0');
    const cstCofinsNorm = String(t.cstCofins || '').trim().padStart(2, '0');
    const ehMonoOuAliqDifRevenda =
      ['04', '05', '06', '07', '08', '09', '73'].includes(cstPisNorm) ||
      ['04', '05', '06', '07', '08', '09', '73'].includes(cstCofinsNorm) ||
      (ehRevendaComercial && (cstPisNorm === '02' || cstCofinsNorm === '02')) ||
      detectarMonofasiaPisCofins(it.ncm).ehMonofasico;

    const emitenteSnIsentoPrConfirmado =
      input.emitenteSnIsentoPr === true ||
      (extracao.emitente?.uf === 'PR' &&
        extracao.emitente?.crt === '1' &&
        input.rbt12Emitente !== undefined &&
        input.rbt12Emitente <= 360000);

    const classifBruta = classificarCreditosItemEntrada({
      vProd: it.vProd,
      vFrete: it.vFrete,
      vSeg: it.vSeg,
      vOutro: it.vOutro,
      vDesc: it.vDesc,
      vIPI: t.vIPI,
      vICMS: t.vICMS,
      vPIS: t.vPIS,
      vCOFINS: t.vCOFINS,
      vIBS: t.vIBS,
      vCBS: t.vCBS,
      pCredSN: t.pCredSN,
      vCredICMSSN: t.vCredICMSSN,
      ncm: it.ncm,
      cstPis: t.cstPis,
      cstCofins: t.cstCofins,
      pisCofinsMonofasicoOuZero: ehMonoOuAliqDifRevenda,
      anoBase: anoFatoGerador,
      recalcularPisCofinsTema69: true,
      temSt,
      destinacao,
      regimeAdquirente: (simplesOptanteHibrido2027
        ? 'SIMPLES_HIBRIDO'
        : regimeAdquirente) as RegimeAdquirente,
      crtEmitente: extracao.emitente?.crt ?? 3,
      emitenteSnIsentoPr: emitenteSnIsentoPrConfirmado,
      statusExtincaoFornecedor: statusExtincaoMotor,
    });

    // LC nº 214/2025, Art. 348, III e OT CFC 01/2026: em 2026 (ano-teste neutro),
    // IBS/CBS permanecem exclusivamente na Camada 1 (destacado no XML), com Camadas 2 e 3 zeradas.
    let classif: ClassificacaoTripartidaCreditos = classifBruta;
    if (ehAnoTeste2026Neutro) {
      const regSemIva = {
        ...classifBruta.creditoAdmitidoRegra,
        ibs: 0,
        cbs: 0,
      };
      regSemIva.total = new DecimalHalfEven(regSemIva.icmsProprio)
        .plus(regSemIva.pis)
        .plus(regSemIva.cofins)
        .plus(regSemIva.ipi)
        .toDecimalPlaces(2)
        .toNumber();

      const custoSemIva = {
        ...classifBruta.creditoEfetivadoCusto,
        ibs: 0,
        cbs: 0,
      };
      custoSemIva.total = new DecimalHalfEven(custoSemIva.icmsProprio)
        .plus(custoSemIva.pis)
        .plus(custoSemIva.cofins)
        .plus(custoSemIva.ipi)
        .toDecimalPlaces(2)
        .toNumber();

      const justificativasAjust = [...classifBruta.justificativas];
      if (classifBruta.destacadoXml.ibs > 0 || classifBruta.destacadoXml.cbs > 0) {
        justificativasAjust.push(
          'NEUTRO_2026 (LC nº 214/2025, Art. 348, III e OT CFC 01/2026): IBS/CBS de teste em 2026 mantidos apenas na Camada 1 (XML), com R$ 0,00 admitido por regra e R$ 0,00 efetivado no CMV.'
        );
      }

      classif = {
        ...classifBruta,
        creditoAdmitidoRegra: regSemIva,
        creditoEfetivadoCusto: custoSemIva,
        justificativas: justificativasAjust,
      };
    }

    itensCredito.push({
      index: it.index,
      cProd: it.cProd,
      xProd: it.xProd,
      destinacao,
      classificacao: classif,
    });

    // Camada 1: Destacado XML
    tXmlIcmsDec = tXmlIcmsDec.plus(classif.destacadoXml.icmsProprio);
    tXmlPisDec = tXmlPisDec.plus(classif.destacadoXml.pis);
    tXmlCofinsDec = tXmlCofinsDec.plus(classif.destacadoXml.cofins);
    tXmlIpiDec = tXmlIpiDec.plus(classif.destacadoXml.ipi);
    tXmlIbsDec = tXmlIbsDec.plus(classif.destacadoXml.ibs);
    tXmlCbsDec = tXmlCbsDec.plus(classif.destacadoXml.cbs);

    // Camada 2: Admitido Regra
    tRegraIcmsDec = tRegraIcmsDec.plus(classif.creditoAdmitidoRegra.icmsProprio);
    tRegraPisDec = tRegraPisDec.plus(classif.creditoAdmitidoRegra.pis);
    tRegraCofinsDec = tRegraCofinsDec.plus(classif.creditoAdmitidoRegra.cofins);
    tRegraIpiDec = tRegraIpiDec.plus(classif.creditoAdmitidoRegra.ipi);
    tRegraIbsDec = tRegraIbsDec.plus(classif.creditoAdmitidoRegra.ibs);
    tRegraCbsDec = tRegraCbsDec.plus(classif.creditoAdmitidoRegra.cbs);

    // Camada 3: Efetivado Custo (CPC 16)
    tCustoIcmsDec = tCustoIcmsDec.plus(classif.creditoEfetivadoCusto.icmsProprio);
    tCustoPisDec = tCustoPisDec.plus(classif.creditoEfetivadoCusto.pis);
    tCustoCofinsDec = tCustoCofinsDec.plus(classif.creditoEfetivadoCusto.cofins);
    tCustoIpiDec = tCustoIpiDec.plus(classif.creditoEfetivadoCusto.ipi);
    tCustoIbsDec = tCustoIbsDec.plus(classif.creditoEfetivadoCusto.ibs);
    tCustoCbsDec = tCustoCbsDec.plus(classif.creditoEfetivadoCusto.cbs);

    // Retenção do Art. 47 LC 214/2025 (apenas fora do ano-teste neutro de 2026)
    if (!ehAnoTeste2026Neutro && statusExtincaoMotor === 'AGUARDANDO_EXTINCAO') {
      retidoIbsDec = retidoIbsDec.plus(classif.creditoAdmitidoRegra.ibs);
      retidoCbsDec = retidoCbsDec.plus(classif.creditoAdmitidoRegra.cbs);
    }
  }

  const camadasCredito = {
    totalDestacadoXml: {
      icms: tXmlIcmsDec.toDecimalPlaces(2).toNumber(),
      pis: tXmlPisDec.toDecimalPlaces(2).toNumber(),
      cofins: tXmlCofinsDec.toDecimalPlaces(2).toNumber(),
      ipi: tXmlIpiDec.toDecimalPlaces(2).toNumber(),
      ibs: tXmlIbsDec.toDecimalPlaces(2).toNumber(),
      cbs: tXmlCbsDec.toDecimalPlaces(2).toNumber(),
      total: tXmlIcmsDec.plus(tXmlPisDec).plus(tXmlCofinsDec).plus(tXmlIpiDec).plus(tXmlIbsDec).plus(tXmlCbsDec).toDecimalPlaces(2).toNumber(),
    },
    totalCreditoAdmitidoRegra: {
      icms: tRegraIcmsDec.toDecimalPlaces(2).toNumber(),
      pis: tRegraPisDec.toDecimalPlaces(2).toNumber(),
      cofins: tRegraCofinsDec.toDecimalPlaces(2).toNumber(),
      ipi: tRegraIpiDec.toDecimalPlaces(2).toNumber(),
      ibs: tRegraIbsDec.toDecimalPlaces(2).toNumber(),
      cbs: tRegraCbsDec.toDecimalPlaces(2).toNumber(),
      total: tRegraIcmsDec.plus(tRegraPisDec).plus(tRegraCofinsDec).plus(tRegraIpiDec).plus(tRegraIbsDec).plus(tRegraCbsDec).toDecimalPlaces(2).toNumber(),
    },
    totalCreditoEfetivadoCusto: {
      icms: tCustoIcmsDec.toDecimalPlaces(2).toNumber(),
      pis: tCustoPisDec.toDecimalPlaces(2).toNumber(),
      cofins: tCustoCofinsDec.toDecimalPlaces(2).toNumber(),
      ipi: tCustoIpiDec.toDecimalPlaces(2).toNumber(),
      ibs: tCustoIbsDec.toDecimalPlaces(2).toNumber(),
      cbs: tCustoCbsDec.toDecimalPlaces(2).toNumber(),
      total: tCustoIcmsDec.plus(tCustoPisDec).plus(tCustoCofinsDec).plus(tCustoIpiDec).plus(tCustoIbsDec).plus(tCustoCbsDec).toDecimalPlaces(2).toNumber(),
    },
  };

  const retidoAguardandoExtincaoIbsCbs = {
    ibs: retidoIbsDec.toDecimalPlaces(2).toNumber(),
    cbs: retidoCbsDec.toDecimalPlaces(2).toNumber(),
    total: retidoIbsDec.plus(retidoCbsDec).toDecimalPlaces(2).toNumber(),
  };

  if (retidoAguardandoExtincaoIbsCbs.total > 0) {
    alertasGerais.push(
      `Crédito de IBS/CBS no valor de R$ ${retidoAguardandoExtincaoIbsCbs.total.toFixed(2)} foi retido e NÃO abate o CMV líquido por estar com status AGUARDANDO_EXTINCAO (Art. 47 da LC nº 214/2025).`
    );
  }

  // --------------------------------------------------------------------------
  // ETAPA 5: CUSTOS CPC 16, PRECIFICAÇÃO & COMPARATIVO DOS 4 REGIMES
  // --------------------------------------------------------------------------
  const margemAlvo = input.margemAlvoPct ?? 20.0;
  const despesasVariaveis = input.despesasVariaveisPct ?? 5.0;

  let valorTotalProdutosDec = new DecimalHalfEven(0);
  let valorTotalFreteDec = new DecimalHalfEven(0);
  let valorTotalSeguroDec = new DecimalHalfEven(0);
  let valorTotalOutrosDec = new DecimalHalfEven(0);
  let valorTotalDescontoDec = new DecimalHalfEven(0);
  let valorTotalIpiDec = new DecimalHalfEven(0);
  let valorTotalStDec = new DecimalHalfEven(0);
  let valorTotalFcpStDec = new DecimalHalfEven(0);
  let valorTotalIiDec = new DecimalHalfEven(0);
  let valorTotalIbsDec = new DecimalHalfEven(0);
  let valorTotalCbsDec = new DecimalHalfEven(0);
  let valorTotalIsDec = new DecimalHalfEven(0);

  for (const it of extracaoEnriquecida.itens || []) {
    const tItem = (it.tributos || {}) as any;
    const cfopItLimpo = String(it.cfop || '').replace(/\D/g, '');
    const ehBonificacaoIt = ['5910', '6910', '1910', '2910', '5911', '6911', '1911', '2911'].includes(cfopItLimpo);
    if (!ehBonificacaoIt) {
      valorTotalProdutosDec = valorTotalProdutosDec.plus(Number(it.vProdLiq ?? tItem.vProdLiq ?? it.vProd ?? 0));
      valorTotalDescontoDec = valorTotalDescontoDec.plus(it.vDesc || 0);
      valorTotalFreteDec = valorTotalFreteDec.plus(it.vFrete || 0);
      valorTotalSeguroDec = valorTotalSeguroDec.plus(it.vSeg || 0);
      valorTotalOutrosDec = valorTotalOutrosDec.plus(it.vOutro || 0);
      valorTotalIpiDec = valorTotalIpiDec.plus(tItem.vIPI || 0);
      valorTotalIiDec = valorTotalIiDec.plus(tItem.vII || 0);
      valorTotalIbsDec = valorTotalIbsDec.plus(Number(tItem.vIBS ?? tItem.vIbs ?? 0));
      valorTotalCbsDec = valorTotalCbsDec.plus(Number(tItem.vCBS ?? tItem.vCbs ?? 0));
      valorTotalIsDec = valorTotalIsDec.plus(Number(tItem.vIS ?? tItem.vIs ?? 0));
    }
    valorTotalStDec = valorTotalStDec.plus(tItem.vICMSST || 0);
    valorTotalFcpStDec = valorTotalFcpStDec.plus(tItem.vFCPST ?? it.vFCPST ?? 0);
  }
  const vFcpStTotalNum = Number(extracao.resumoFinanceiro?.vFCPSTTotal ?? 0);
  if (valorTotalFcpStDec.eq(0) && Number.isFinite(vFcpStTotalNum) && vFcpStTotalNum > 0) {
    valorTotalFcpStDec = new DecimalHalfEven(vFcpStTotalNum);
  }
  const valorTotalProdutos = valorTotalProdutosDec.toDecimalPlaces(2).toNumber();
  const valorTotalFrete = valorTotalFreteDec.toDecimalPlaces(2).toNumber();
  const valorTotalSeguro = valorTotalSeguroDec.toDecimalPlaces(2).toNumber();
  const valorTotalOutros = valorTotalOutrosDec.toDecimalPlaces(2).toNumber();
  const valorTotalDesconto = valorTotalDescontoDec.toDecimalPlaces(2).toNumber();
  const valorTotalIpi = valorTotalIpiDec.toDecimalPlaces(2).toNumber();
  const valorTotalSt = valorTotalStDec.toDecimalPlaces(2).toNumber();
  const valorTotalFcpSt = valorTotalFcpStDec.toDecimalPlaces(2).toNumber();
  const valorTotalIi = valorTotalIiDec.toDecimalPlaces(2).toNumber();
  const valorTotalIbs = valorTotalIbsDec.toDecimalPlaces(2).toNumber();
  const valorTotalCbs = valorTotalCbsDec.toDecimalPlaces(2).toNumber();
  const valorTotalIs = valorTotalIsDec.toDecimalPlaces(2).toNumber();

  const difalPrincipalDevido = difalAuditoria.resumoDifalNota.totalDifalGeral || 0;
  const antecipacaoArt16Bruta = difalAuditoria.resumoDifalNota.totalAntecipacaoArt16 || 0;
  const antecipacaoArt16Devida =
    crtDestDifalOrq === '1' || crtDestDifalOrq === '4' ? antecipacaoArt16Bruta : 0;
  const ehRegimeNormalOrq =
    regimeAdquirente === 'LUCRO_REAL' || regimeAdquirente === 'LUCRO_PRESUMIDO';
  let icmsStEntradaTotalBrutoDec = new DecimalHalfEven(0);
  let icmsStEntradaInsumoDec = new DecimalHalfEven(0);
  for (const it of extracaoEnriquecida.itens || []) {
    const destItem = destinacaoPorItem[it.index] || destinacaoPadrao;
    const stInsumoRecup = destItem === 'industrializacao' || destItem === 'insumo';
    const diagIt =
      difalAuditoria.itensDiagnostico[String(it.index)] ||
      difalAuditoria.itensDiagnostico[String(it.cProd)];
    if (!diagIt) continue;
    let valStIt = 0;
    if (diagIt.statusRetencaoOrigem === 'RETENCAO_ORIGEM_A_MENOR') {
      valStIt = diagIt.valorComplementoStEntrada || 0;
    } else if (
      diagIt.modalidade === 'ICMS_ST_ENTRADA_ANEXO_IX' ||
      diagIt.modalidade === 'ICMS_ST_ENTRADA_ART11'
    ) {
      valStIt = diagIt.valorIcmsStEntrada || 0;
    }
    icmsStEntradaTotalBrutoDec = icmsStEntradaTotalBrutoDec.plus(valStIt);
    if (stInsumoRecup) {
      icmsStEntradaInsumoDec = icmsStEntradaInsumoDec.plus(valStIt);
    }
  }
  const stEntradaNaoInsumoDec = DecimalHalfEven.max(
    0,
    icmsStEntradaTotalBrutoDec.minus(icmsStEntradaInsumoDec)
  );
  const icmsStEntradaAtivoDec = ehRegimeNormalOrq
    ? stEntradaNaoInsumoDec
    : icmsStEntradaTotalBrutoDec;
  const fecopTotalDevido = difalAuditoria.resumoDifalNota.totalFecopGeral || 0;
  const difalBaseSemStEAntec16 = new DecimalHalfEven(difalPrincipalDevido).toDecimalPlaces(2).toNumber();
  const difalTotalDevido = new DecimalHalfEven(difalBaseSemStEAntec16)
    .plus(icmsStEntradaAtivoDec)
    .plus(antecipacaoArt16Devida)
    .toDecimalPlaces(2)
    .toNumber();
  const considerarIbsCbsPorFora = anoFatoGerador >= 2027 || politica2026 === 'RECONHECER_ATIVO';
  const ivaPorForaEntrada = considerarIbsCbsPorFora
    ? valorTotalIbsDec.plus(valorTotalCbsDec).plus(valorTotalIsDec).toDecimalPlaces(2).toNumber()
    : 0;

  const desembolsoTotalEntrada = valorTotalProdutosDec
    .minus(valorTotalDescontoDec)
    .plus(valorTotalFreteDec)
    .plus(valorTotalSeguroDec)
    .plus(valorTotalOutrosDec)
    .plus(valorTotalIpiDec)
    .plus(valorTotalStDec)
    .plus(valorTotalFcpStDec)
    .plus(valorTotalIiDec)
    .plus(difalTotalDevido)
    .plus(fecopTotalDevido)
    .plus(ivaPorForaEntrada)
    .toDecimalPlaces(2)
    .toNumber();

  // CMV Líquido Real: em 2026 NEUTRO_TESTE (OT CFC 01/2026), IBS/CBS teste não abatem nem oneram o CMV
  const creditosEfetivadosParaCmv = considerarIbsCbsPorFora
    ? camadasCredito.totalCreditoEfetivadoCusto.total
    : new DecimalHalfEven(camadasCredito.totalCreditoEfetivadoCusto.total)
        .minus(camadasCredito.totalCreditoEfetivadoCusto.ibs)
        .minus(camadasCredito.totalCreditoEfetivadoCusto.cbs)
        .toDecimalPlaces(2)
        .toNumber();
  const cmvLiquidoCalculado = new DecimalHalfEven(desembolsoTotalEntrada)
    .minus(creditosEfetivadosParaCmv)
    .toDecimalPlaces(2)
    .toNumber();

  // GERAÇÃO DO COMPARATIVO TRIBUTÁRIO DE 4 REGIMES (créditos independentes por regime + IVA Dual por fora)
  const itensBase = extracaoEnriquecida.itens || [];
  let credIcmsPresumidoDec = new DecimalHalfEven(0);
  let credIcmsRealDec = new DecimalHalfEven(0);
  let credIpiRealDec = new DecimalHalfEven(0);
  let credPisCofinsRealPotencialDec = new DecimalHalfEven(0);
  let credIbsHibridoDec = new DecimalHalfEven(0);
  let credCbsHibridoDec = new DecimalHalfEven(0);
  let credIbsPresumidoDec = new DecimalHalfEven(0);
  let credCbsPresumidoDec = new DecimalHalfEven(0);
  let credIbsRealDec = new DecimalHalfEven(0);
  let credCbsRealDec = new DecimalHalfEven(0);
  let somaProdutosComStDec = new DecimalHalfEven(0);
  let somaProdutosComMonofasiaDec = new DecimalHalfEven(0);
  const emitCrtComp = extracao.emitente?.crt ?? 3;
  const emitSnIsentoComp =
    input.emitenteSnIsentoPr === true ||
    (extracao.emitente?.uf === 'PR' &&
      extracao.emitente?.crt === '1' &&
      input.rbt12Emitente !== undefined &&
      input.rbt12Emitente <= 360000);

  for (const it of itensBase) {
    const tItem = (it.tributos || {}) as any;
    const destItem = destinacaoPorItem[it.index] || destinacaoPadrao;
    const ehRevendaItem = destItem === 'comercializacao' || destItem === 'revenda';
    const diagItem =
      difalAuditoria.itensDiagnostico[String(it.index)] ||
      difalAuditoria.itensDiagnostico[String(it.cProd)];
    const stEntradaArt11 =
      diagItem?.modalidade === 'ICMS_ST_ENTRADA_ANEXO_IX' ||
      diagItem?.modalidade === 'ICMS_ST_ENTRADA_ART11';
    const temStIt =
      (tItem.vICMSST ?? 0) > 0 ||
      ['10', '30', '60', '61', '70'].includes(tItem.cstIcms || '') ||
      ['201', '202', '203', '500'].includes(tItem.csosn || '') ||
      stEntradaArt11;
    const cstPisItNorm = String(tItem.cstPis || '').trim().padStart(2, '0');
    const cstCofinsItNorm = String(tItem.cstCofins || '').trim().padStart(2, '0');
    const ehMonoOuAliqDifIt =
      ['04', '05', '06', '07', '08', '09', '73'].includes(cstPisItNorm) ||
      ['04', '05', '06', '07', '08', '09', '73'].includes(cstCofinsItNorm) ||
      (ehRevendaItem && (cstPisItNorm === '02' || cstCofinsItNorm === '02')) ||
      detectarMonofasiaPisCofins(it.ncm).ehMonofasico;

    const vLiqItDec = DecimalHalfEven.max(
      0,
      new DecimalHalfEven(Number(it.vProdLiq ?? tItem.vProdLiq ?? it.vProd ?? 0)).minus(it.vDesc || 0)
    );
    if (temStIt && vLiqItDec.gt(0)) somaProdutosComStDec = somaProdutosComStDec.plus(vLiqItDec);
    if (ehMonoOuAliqDifIt && vLiqItDec.gt(0)) {
      somaProdutosComMonofasiaDec = somaProdutosComMonofasiaDec.plus(vLiqItDec);
    }

    const baseEntradaSim = {
      vProd: it.vProd,
      vFrete: it.vFrete,
      vSeg: it.vSeg,
      vOutro: it.vOutro,
      vDesc: it.vDesc,
      vIPI: tItem.vIPI,
      vICMS: tItem.vICMS,
      vPIS: tItem.vPIS,
      vCOFINS: tItem.vCOFINS,
      vIBS: tItem.vIBS ?? tItem.vIbs,
      vCBS: tItem.vCBS ?? tItem.vCbs,
      pCredSN: tItem.pCredSN,
      vCredICMSSN: tItem.vCredICMSSN,
      ncm: it.ncm,
      cstPis: tItem.cstPis,
      cstCofins: tItem.cstCofins,
      pisCofinsMonofasicoOuZero: ehMonoOuAliqDifIt,
      anoBase: anoFatoGerador,
      recalcularPisCofinsTema69: true,
      temSt: temStIt,
      destinacao: destItem,
      ehIndustria: destItem === 'industrializacao',
      crtEmitente: emitCrtComp,
      emitenteSnIsentoPr: emitSnIsentoComp,
      statusExtincaoFornecedor: statusExtincaoMotor,
    };

    const cHibridoSim = classificarCreditosItemEntrada({
      ...baseEntradaSim,
      regimeAdquirente: 'SIMPLES_HIBRIDO',
    });
    const cPresumidoSim = classificarCreditosItemEntrada({
      ...baseEntradaSim,
      regimeAdquirente: 'LUCRO_PRESUMIDO',
    });
    const cRealSim = classificarCreditosItemEntrada({
      ...baseEntradaSim,
      regimeAdquirente: 'LUCRO_REAL',
    });

    credIbsHibridoDec = credIbsHibridoDec.plus(cHibridoSim.creditoEfetivadoCusto.ibs);
    credCbsHibridoDec = credCbsHibridoDec.plus(cHibridoSim.creditoEfetivadoCusto.cbs);

    credIcmsPresumidoDec = credIcmsPresumidoDec.plus(cPresumidoSim.creditoEfetivadoCusto.icmsProprio);
    credIbsPresumidoDec = credIbsPresumidoDec.plus(cPresumidoSim.creditoEfetivadoCusto.ibs);
    credCbsPresumidoDec = credCbsPresumidoDec.plus(cPresumidoSim.creditoEfetivadoCusto.cbs);

    credIcmsRealDec = credIcmsRealDec.plus(cRealSim.creditoEfetivadoCusto.icmsProprio);
    credIpiRealDec = credIpiRealDec.plus(cRealSim.creditoEfetivadoCusto.ipi);
    credPisCofinsRealPotencialDec = credPisCofinsRealPotencialDec
      .plus(cRealSim.creditoEfetivadoCusto.pis)
      .plus(cRealSim.creditoEfetivadoCusto.cofins);
    credIbsRealDec = credIbsRealDec.plus(cRealSim.creditoEfetivadoCusto.ibs);
    credCbsRealDec = credCbsRealDec.plus(cRealSim.creditoEfetivadoCusto.cbs);
  }
  const credIpiPotencial = credIpiRealDec.toDecimalPlaces(2).toNumber();

  const aguardandoExtincao = statusExtincaoMotor === 'AGUARDANDO_EXTINCAO';
  const comparativoRegimes = gerarComparativoQuatroRegimes({
    valorTotalProdutos,
    valorTotalDesconto,
    valorTotalFrete,
    valorTotalSeguro,
    valorTotalOutros,
    valorTotalIpi,
    valorTotalSt,
    valorTotalFcpSt,
    valorTotalIi,
    ivaPorForaEntrada,
    considerarIbsCbsPorFora,
    difalBaseStEntradaSemAntec16: new DecimalHalfEven(difalBaseSemStEAntec16)
      .plus(stEntradaNaoInsumoDec)
      .toDecimalPlaces(2)
      .toNumber(),
    stEntradaInsumoIndustrial: icmsStEntradaInsumoDec.toDecimalPlaces(2).toNumber(),
    antecipacaoArt16Bruta,
    fecopTotalDevido,
    creditosPotenciaisPorRegime: {
      icmsPresumido: credIcmsPresumidoDec.toDecimalPlaces(2).toNumber(),
      icmsReal: credIcmsRealDec.toDecimalPlaces(2).toNumber(),
      ipi: credIpiPotencial,
      pisCofinsReal: credPisCofinsRealPotencialDec.toDecimalPlaces(2).toNumber(),
      ibsHibrido: aguardandoExtincao ? 0 : credIbsHibridoDec.toDecimalPlaces(2).toNumber(),
      cbsHibrido: aguardandoExtincao ? 0 : credCbsHibridoDec.toDecimalPlaces(2).toNumber(),
      ibsPresumido: aguardandoExtincao ? 0 : credIbsPresumidoDec.toDecimalPlaces(2).toNumber(),
      cbsPresumido: aguardandoExtincao ? 0 : credCbsPresumidoDec.toDecimalPlaces(2).toNumber(),
      ibsReal: aguardandoExtincao ? 0 : credIbsRealDec.toDecimalPlaces(2).toNumber(),
      cbsReal: aguardandoExtincao ? 0 : credCbsRealDec.toDecimalPlaces(2).toNumber(),
    },
    proporcaoStNota:
      valorTotalProdutos > 0
        ? Math.min(1, Math.max(0, somaProdutosComStDec.div(valorTotalProdutos).toNumber()))
        : 0,
    proporcaoMonofasicoNota:
      valorTotalProdutos > 0
        ? Math.min(1, Math.max(0, somaProdutosComMonofasiaDec.div(valorTotalProdutos).toNumber()))
        : 0,
    margemAlvoPct: margemAlvo,
    despesasVariaveisPct: despesasVariaveis,
    ano: anoFatoGerador,
    aliquotasEfetivas,
  });

  // Determinar melhor cenário
  let menorPreco = Infinity;
  let melhorRegimeKey: 'SIMPLES_TRADICIONAL' | 'SIMPLES_HIBRIDO_2027' | 'LUCRO_PRESUMIDO' | 'LUCRO_REAL' =
    'LUCRO_REAL';

  for (const key of ['SIMPLES_TRADICIONAL', 'SIMPLES_HIBRIDO_2027', 'LUCRO_PRESUMIDO', 'LUCRO_REAL'] as const) {
    const c = comparativoRegimes[key];
    if (c.precoVendaSugerido < menorPreco) {
      menorPreco = c.precoVendaSugerido;
      melhorRegimeKey = key;
    }
  }

  for (const key of ['SIMPLES_TRADICIONAL', 'SIMPLES_HIBRIDO_2027', 'LUCRO_PRESUMIDO', 'LUCRO_REAL'] as const) {
    comparativoRegimes[key].melhorCenario = key === melhorRegimeKey;
  }

  // --------------------------------------------------------------------------
  // ETAPA 6: PERSISTÊNCIA AUDITÁVEL E IDEMPOTENTE
  // --------------------------------------------------------------------------
  let persistenciaResult:
    | { salvo: boolean; documentoJaExistia: boolean; documentoId?: string; execucaoMotorId?: string }
    | undefined;

  if (input.persistir && input.empresaId) {
    const docRepo = input.documentosRepo || getDocumentosRepository();
    const escritorioId = input.escritorioId || ESCRITORIO_PADRAO_ID;

    let documentoIdSalvo: string | undefined;
    let jaExistia = false;

    const numNota = parseInt(String(extracao.identificacao?.numero || '0').replace(/\D/g, ''), 10) || 0;

    try {
      const docGravado = await docRepo.salvarDocumento({
        escritorioId,
        empresaId: input.empresaId,
        chaveAcesso,
        numero: numNota,
        serie: extracao.identificacao?.serie || '1',
        tipoOperacao: (extracao.identificacao?.tipoOperacao as any) || '0',
        dataEmissao,
        emitenteCnpj: extracao.emitente?.cnpj || '00000000000000',
        emitenteRazaoSocial: extracao.emitente?.nome || 'EMITENTE',
        emitenteUf: extracao.emitente?.uf || 'SP',
        destinatarioCnpj: extracao.destinatario?.cnpj,
        destinatarioRazaoSocial: extracao.destinatario?.nome,
        destinatarioUf: extracao.destinatario?.uf || 'PR',
        valorTotalProdutos,
        valorTotalNota: extracao.resumoFinanceiro?.vNF || desembolsoTotalEntrada,
        valorTotalIcms: extracao.resumoFinanceiro?.vICMSTotal || 0,
        valorTotalIcmsSt: extracao.resumoFinanceiro?.vICMSSTTotal || 0,
        valorTotalIbs: rtcTotais.vIbsTotal,
        valorTotalCbs: rtcTotais.vCbs,
        xmlOriginal: rawXml || undefined,
        metadata: {
          motorRtc: motorRtcUtilizado,
          origemRtc: origemCalculoRtc,
          difalTotal: difalTotalDevido,
          cmvLiquido: cmvLiquidoCalculado,
        },
      });
      documentoIdSalvo = docGravado.id;
    } catch (err: unknown) {
      const anyErr = err as any;
      if (
        err instanceof ErroDocumentoDuplicado ||
        anyErr?.name === 'ErroDocumentoDuplicado' ||
        anyErr?.code === '23505'
      ) {
        jaExistia = true;
        const docExistente = await docRepo.buscarPorChave(input.empresaId, chaveAcesso);
        documentoIdSalvo = docExistente?.id;
      } else {
        throw err;
      }
    }

    // Registro imutável de execução do motor
    const execReg = await docRepo.registrarExecucaoMotor({
      escritorioId,
      empresaId: input.empresaId,
      documentoId: documentoIdSalvo,
      motorTipo: 'ORQUESTRADOR_DAG_FISCAL',
      versaoMotor: 'v6.0.0-dag',
      inputPayload: {
        chaveAcesso,
        regimeAdquirente,
        statusExtincao: statusExtincaoExibicao,
        destinacaoPadrao,
        incluirIbsCbsBcIcms,
      },
      outputPayload: {
        totaisRtc: rtcTotais,
        difalResumo: difalAuditoria.resumoDifalNota,
        camadasCredito,
        melhorCenario: melhorRegimeKey,
        duracaoMs: Date.now() - tInicio,
      },
      sucesso: true,
      duracaoMs: Date.now() - tInicio,
    });

    persistenciaResult = {
      salvo: true,
      documentoJaExistia: jaExistia,
      documentoId: documentoIdSalvo,
      execucaoMotorId: execReg.id,
    };
  }

  const demonstrativoIncidencias = montarDemonstrativoIncidenciasEntrada({
    extracao,
    empresaDestinataria: {
      cnpj: cnpjEmpresaCadastrada,
      razaoSocial: extracao.destinatario?.nome,
      uf: extracao.destinatario?.uf || 'PR',
      regimeTributario: simplesOptanteHibrido2027 ? 'simples_hibrido' : regimeAdquirente,
      crt: crtDestDifalOrq,
      simplesHibrido2027: simplesOptanteHibrido2027,
      diferimentoParcialArt28: Boolean(beneficiosParana.diferimentoParcialArt28),
    },
    destinacaoPadrao: normalizarDestinacaoParaDifal(destinacaoPadrao),
    destinacaoPorItem: destinacaoDifalPorItem,
    dataEntradaFisicaPR: input.dataEntradaFisicaPR,
    incluirIbsCbsBcIcms,
    aplicarDiferimentoParcialArt16: aplicarDifParcialArt16Orq,
    aplicarCarga12Art16SN: false,
    anoSaidaProjetado: anoFatoGerador,
  });

  const duracaoTotalMs = Date.now() - tInicio;

  return {
    sucesso: true,
    chaveAcesso,
    sha256Xml,
    empresaId: input.empresaId,
    dataEmissao,
    perfilUtilizado: {
      regime: regimeAdquirente,
      vigenciaInicio: vigenciaInicioPerfil,
      vigenciaFim: vigenciaFimPerfil,
      origemPerfil,
      simplesOptanteHibrido2027,
      beneficiosParana,
    },
    etapas: {
      extracao: {
        sucesso: true,
        totalItens: (extracao.itens || []).length,
        emitente: {
          cnpj: extracao.emitente?.cnpj || '',
          razaoSocial: extracao.emitente?.nome || '',
          uf: extracao.emitente?.uf || 'PR',
          crt: extracao.emitente?.crt,
        },
        destinatario: {
          cnpj: extracao.destinatario?.cnpj,
          razaoSocial: extracao.destinatario?.nome,
          uf: extracao.destinatario?.uf || 'PR',
        },
        valoresNota: {
          vProd: valorTotalProdutos,
          vNF: extracao.resumoFinanceiro?.vNF || desembolsoTotalEntrada,
          vICMS: extracao.resumoFinanceiro?.vICMSTotal || 0,
          vST: extracao.resumoFinanceiro?.vICMSSTTotal || 0,
          vIBS: rtcTotais.vIbsTotal,
          vCBS: rtcTotais.vCbs,
        },
      },
      rtc: {
        sucesso: true,
        motorRtcUtilizado,
        origemCalculoRtc,
        versaoAplicacaoRfb,
        versaoBaseDadosRfb,
        duracaoRtcMs,
        totaisRtc: rtcTotais,
        validacaoXml: validacaoXmlResult,
      },
      icmsPr: {
        sucesso: true,
        versaoMotor: 'v5.0.0',
        resumoDifal: difalAuditoria.resumoDifalNota,
        itensDiagnosticoDifal: difalAuditoria.itensDiagnostico,
        itensDiagnosticoSt,
        alertasPr,
      },
      creditos: {
        sucesso: true,
        statusExtincaoFornecedor: statusExtincaoExibicao,
        camadas: camadasCredito,
        retidoAguardandoExtincaoIbsCbs,
        itensCredito,
      },
      custosEPrecificacao: {
        sucesso: true,
        cmvLiquidoTotal: cmvLiquidoCalculado,
        desembolsoTotalEntrada,
        comparativoRegimes,
        melhorCenario: melhorRegimeKey,
      },
      persistencia: persistenciaResult,
    },
    alertasGerais,
    demonstrativoIncidencias,
    duracaoTotalMs,
  };
}

// ============================================================================
// HELPER PARA GERAÇÃO DETERMINÍSTICA DO COMPARATIVO DE 4 REGIMES (HALF_EVEN)
// ============================================================================

interface EntradaComparativoQuatroRegimes {
  valorTotalProdutos: number;
  valorTotalDesconto: number;
  valorTotalFrete: number;
  valorTotalSeguro: number;
  valorTotalOutros: number;
  valorTotalIpi: number;
  valorTotalSt: number;
  valorTotalFcpSt: number;
  valorTotalIi: number;
  ivaPorForaEntrada: number;
  considerarIbsCbsPorFora: boolean;
  difalBaseStEntradaSemAntec16: number;
  stEntradaInsumoIndustrial: number;
  antecipacaoArt16Bruta: number;
  fecopTotalDevido: number;
  creditosPotenciaisPorRegime: {
    icmsPresumido: number;
    icmsReal: number;
    ipi: number;
    pisCofinsReal: number;
    ibsHibrido: number;
    cbsHibrido: number;
    ibsPresumido: number;
    cbsPresumido: number;
    ibsReal: number;
    cbsReal: number;
  };
  proporcaoStNota: number;
  proporcaoMonofasicoNota: number;
  margemAlvoPct: number;
  despesasVariaveisPct: number;
  ano: number;
  aliquotasEfetivas: AliquotasEfetivas;
}

function calcularPrecoPorDivisorHalfEven(cmv: number, pctPorDentroTotal: number): number {
  const denom = new DecimalHalfEven(100).minus(pctPorDentroTotal).dividedBy(100);
  const denomSeguro = denom.gt(0.05) ? denom : new DecimalHalfEven(0.05);
  return arredondarMoedaRfbNum(new DecimalHalfEven(cmv).dividedBy(denomSeguro).toNumber());
}

function calcularCargaEfetivaHalfEven(tributosTotal: number, precoVenda: number): number {
  if (precoVenda <= 0) return 0;
  return arredondarMoedaRfbNum(
    new DecimalHalfEven(tributosTotal).times(100).dividedBy(precoVenda).toNumber()
  );
}

function gerarComparativoQuatroRegimes(
  params: EntradaComparativoQuatroRegimes
): Record<'SIMPLES_TRADICIONAL' | 'SIMPLES_HIBRIDO_2027' | 'LUCRO_PRESUMIDO' | 'LUCRO_REAL', CenarioComparativoRegime> {
  const {
    valorTotalProdutos,
    valorTotalDesconto,
    valorTotalFrete,
    valorTotalSeguro,
    valorTotalOutros,
    valorTotalIpi,
    valorTotalSt,
    valorTotalFcpSt,
    valorTotalIi,
    ivaPorForaEntrada,
    considerarIbsCbsPorFora,
    difalBaseStEntradaSemAntec16,
    stEntradaInsumoIndustrial,
    antecipacaoArt16Bruta,
    fecopTotalDevido,
    creditosPotenciaisPorRegime,
    proporcaoStNota,
    proporcaoMonofasicoNota,
    margemAlvoPct,
    despesasVariaveisPct,
    ano,
    aliquotasEfetivas,
  } = params;

  const custoAterrissadoSemAntec16 = new DecimalHalfEven(valorTotalProdutos)
    .minus(valorTotalDesconto)
    .plus(valorTotalFrete)
    .plus(valorTotalSeguro)
    .plus(valorTotalOutros)
    .plus(valorTotalIpi)
    .plus(valorTotalSt)
    .plus(valorTotalFcpSt)
    .plus(valorTotalIi)
    .plus(difalBaseStEntradaSemAntec16)
    .plus(fecopTotalDevido)
    .plus(ivaPorForaEntrada)
    .toDecimalPlaces(2)
    .toNumber();
  const custoAterrissadoComAntec16 = new DecimalHalfEven(custoAterrissadoSemAntec16)
    .plus(stEntradaInsumoIndustrial)
    .plus(antecipacaoArt16Bruta)
    .toDecimalPlaces(2)
    .toNumber();

  const aliqDasBase = aliquotasEfetivas.faixaSimples
    ? Math.max(4.0, aliquotasEfetivas.faixaSimples * 1.8)
    : 8.5; // Média comércio PR Anexo I (RBT12 intermediário)

  // Segregação proporcional de ICMS (aprox. 33,5% do DAS Anexo I) e PIS/COFINS (aprox. 15,5%) em ST/monofásico
  const fatorSegregacaoSt = new DecimalHalfEven(proporcaoStNota).times(0.335);
  const fatorSegregacaoMono = new DecimalHalfEven(proporcaoMonofasicoNota).times(0.155);
  const fatorReducaoDas = new DecimalHalfEven(1).minus(fatorSegregacaoSt).minus(fatorSegregacaoMono);
  const aliqDasTradicional = arredondarMoedaRfbNum(
    new DecimalHalfEven(aliqDasBase)
      .times(fatorReducaoDas.gt(0.4) ? fatorReducaoDas : 0.4)
      .toNumber()
  );

  // 1. SIMPLES NACIONAL TRADICIONAL (sem créditos; Antecipação Art. 16 e FCP-ST integram o CMV)
  const cmvSimples = custoAterrissadoComAntec16;
  const precoSimples = calcularPrecoPorDivisorHalfEven(
    cmvSimples,
    new DecimalHalfEven(aliqDasTradicional).plus(despesasVariaveisPct).plus(margemAlvoPct).toNumber()
  );
  const tribSimples = arredondarMoedaRfbNum(
    new DecimalHalfEven(precoSimples).times(aliqDasTradicional).dividedBy(100).toNumber()
  );

  // 2. SIMPLES HÍBRIDO 2027 (DAS sem parcela IBS/CBS por dentro + IVA Dual 10,50% POR FORA)
  const credIbsCbsHibrido = considerarIbsCbsPorFora
    ? new DecimalHalfEven(creditosPotenciaisPorRegime.ibsHibrido)
        .plus(creditosPotenciaisPorRegime.cbsHibrido)
        .toDecimalPlaces(2)
        .toNumber()
    : 0;
  const cmvHibrido = DecimalHalfEven.max(
    0,
    new DecimalHalfEven(custoAterrissadoComAntec16).minus(credIbsCbsHibrido)
  )
    .toDecimalPlaces(2)
    .toNumber();
  const aliqDasSemIva = arredondarMoedaRfbNum(Math.max(2.5, aliqDasTradicional - 1.2));
  const aliqIvaPorForaPct = ano >= 2027 ? 10.5 : 0; // CBS 10,40% + IBS 0,10% por fora
  const precoOpHibrido = calcularPrecoPorDivisorHalfEven(
    cmvHibrido,
    new DecimalHalfEven(aliqDasSemIva).plus(despesasVariaveisPct).plus(margemAlvoPct).toNumber()
  );
  const tribDasHibrido = arredondarMoedaRfbNum(
    new DecimalHalfEven(precoOpHibrido).times(aliqDasSemIva).dividedBy(100).toNumber()
  );
  const ivaSaidaHibrido = arredondarMoedaRfbNum(
    new DecimalHalfEven(precoOpHibrido).times(aliqIvaPorForaPct).dividedBy(100).toNumber()
  );
  const precoHibrido = arredondarMoedaRfbNum(
    new DecimalHalfEven(precoOpHibrido).plus(ivaSaidaHibrido).toNumber()
  );
  const tribHibrido = arredondarMoedaRfbNum(
    new DecimalHalfEven(tribDasHibrido).plus(ivaSaidaHibrido).toNumber()
  );

  // 3. LUCRO PRESUMIDO (ICMS próprio fora da ST; Antecipação Art. 16 recuperável fora do CMV; PIS/COFINS cumulativo até 2026)
  const aliqModalPrAno = resolverAliquotaPrBitemporal('00000000', `${ano}-06-01`).aliquotaIcmsPct;
  const aliqIcmsEfetivaSaida = arredondarMoedaRfbNum(
    new DecimalHalfEven(aliqModalPrAno).times(new DecimalHalfEven(1).minus(proporcaoStNota)).toNumber()
  );
  const credPresumido = new DecimalHalfEven(creditosPotenciaisPorRegime.icmsPresumido)
    .plus(
      considerarIbsCbsPorFora
        ? new DecimalHalfEven(creditosPotenciaisPorRegime.ibsPresumido).plus(creditosPotenciaisPorRegime.cbsPresumido)
        : 0
    )
    .toDecimalPlaces(2)
    .toNumber();
  const cmvPresumido = DecimalHalfEven.max(
    0,
    new DecimalHalfEven(custoAterrissadoSemAntec16).minus(credPresumido)
  )
    .toDecimalPlaces(2)
    .toNumber();
  const pisCofinsCumulativoPct =
    ano >= 2027
      ? 0
      : arredondarMoedaRfbNum(
          new DecimalHalfEven(3.65)
            .times(new DecimalHalfEven(1).minus(new DecimalHalfEven(aliqIcmsEfetivaSaida).dividedBy(100)))
            .times(new DecimalHalfEven(1).minus(proporcaoMonofasicoNota))
            .toNumber()
        );
  const irpjCsllPresumidoPct = 2.28;
  const aliqPresumidoPorDentro = arredondarMoedaRfbNum(
    new DecimalHalfEven(aliqIcmsEfetivaSaida)
      .plus(pisCofinsCumulativoPct)
      .plus(irpjCsllPresumidoPct)
      .toNumber()
  );
  const precoOpPresumido = calcularPrecoPorDivisorHalfEven(
    cmvPresumido,
    new DecimalHalfEven(aliqPresumidoPorDentro).plus(despesasVariaveisPct).plus(margemAlvoPct).toNumber()
  );
  const tribDentroPresumido = arredondarMoedaRfbNum(
    new DecimalHalfEven(precoOpPresumido).times(aliqPresumidoPorDentro).dividedBy(100).toNumber()
  );
  const ivaSaidaPresumido = arredondarMoedaRfbNum(
    new DecimalHalfEven(precoOpPresumido).times(aliqIvaPorForaPct).dividedBy(100).toNumber()
  );
  const precoPresumido = arredondarMoedaRfbNum(
    new DecimalHalfEven(precoOpPresumido).plus(ivaSaidaPresumido).toNumber()
  );
  const tribPresumido = arredondarMoedaRfbNum(
    new DecimalHalfEven(tribDentroPresumido).plus(ivaSaidaPresumido).toNumber()
  );

  // 4. LUCRO REAL (ICMS próprio fora da ST + PIS/COFINS não cumulativo Tema 69 <= 2026 + IPI industrial + IBS/CBS 2027+)
  const credReal = new DecimalHalfEven(creditosPotenciaisPorRegime.icmsReal)
    .plus(creditosPotenciaisPorRegime.ipi)
    .plus(ano <= 2026 ? creditosPotenciaisPorRegime.pisCofinsReal : 0)
    .plus(
      considerarIbsCbsPorFora
        ? new DecimalHalfEven(creditosPotenciaisPorRegime.ibsReal).plus(creditosPotenciaisPorRegime.cbsReal)
        : 0
    )
    .toDecimalPlaces(2)
    .toNumber();
  const cmvReal = DecimalHalfEven.max(
    0,
    new DecimalHalfEven(custoAterrissadoSemAntec16).minus(credReal)
  )
    .toDecimalPlaces(2)
    .toNumber();
  const pisCofinsRealSaidaPct =
    ano >= 2027
      ? 0
      : arredondarMoedaRfbNum(
          new DecimalHalfEven(9.25)
            .times(new DecimalHalfEven(1).minus(new DecimalHalfEven(aliqIcmsEfetivaSaida).dividedBy(100)))
            .times(new DecimalHalfEven(1).minus(proporcaoMonofasicoNota))
            .toNumber()
        );
  const aliqRealPorDentro = arredondarMoedaRfbNum(
    new DecimalHalfEven(aliqIcmsEfetivaSaida).plus(pisCofinsRealSaidaPct).toNumber()
  );
  const precoOpReal = calcularPrecoPorDivisorHalfEven(
    cmvReal,
    new DecimalHalfEven(aliqRealPorDentro).plus(despesasVariaveisPct).plus(margemAlvoPct).toNumber()
  );
  const tribDentroReal = arredondarMoedaRfbNum(
    new DecimalHalfEven(precoOpReal).times(aliqRealPorDentro).dividedBy(100).toNumber()
  );
  const ivaSaidaReal = arredondarMoedaRfbNum(
    new DecimalHalfEven(precoOpReal).times(aliqIvaPorForaPct).dividedBy(100).toNumber()
  );
  const precoReal = arredondarMoedaRfbNum(
    new DecimalHalfEven(precoOpReal).plus(ivaSaidaReal).toNumber()
  );
  const tribReal = arredondarMoedaRfbNum(
    new DecimalHalfEven(tribDentroReal).plus(ivaSaidaReal).toNumber()
  );

  return {
    SIMPLES_TRADICIONAL: {
      regime: 'SIMPLES_TRADICIONAL',
      nomeExibicao: 'Simples Nacional (Tradicional)',
      cmvLiquidoTotal: cmvSimples,
      creditosAproveitados: 0,
      tributosSaidaEstimados: tribSimples,
      precoVendaSugerido: precoSimples,
      margemLiquidaPct: margemAlvoPct,
      cargaTributariaEfetivaPct: calcularCargaEfetivaHalfEven(tribSimples, precoSimples),
      melhorCenario: false,
      justificativa: 'DAS unificado com redução ICMS PR (Dec. 8.660/2018) e segregação ST/monofásico, sem direito a crédito de entrada.',
    },
    SIMPLES_HIBRIDO_2027: {
      regime: 'SIMPLES_HIBRIDO_2027',
      nomeExibicao: 'Simples Híbrido 2027 (LC 214/2025)',
      cmvLiquidoTotal: cmvHibrido,
      creditosAproveitados: credIbsCbsHibrido,
      tributosSaidaEstimados: tribHibrido,
      precoVendaSugerido: precoHibrido,
      margemLiquidaPct: margemAlvoPct,
      cargaTributariaEfetivaPct: calcularCargaEfetivaHalfEven(tribHibrido, precoHibrido),
      melhorCenario: false,
      justificativa: 'DAS segregado com recolhimento de IBS/CBS (10,50% em 2027+) por fora e crédito amplo de IVA nas aquisições.',
    },
    LUCRO_PRESUMIDO: {
      regime: 'LUCRO_PRESUMIDO',
      nomeExibicao: 'Lucro Presumido',
      cmvLiquidoTotal: cmvPresumido,
      creditosAproveitados: credPresumido,
      tributosSaidaEstimados: tribPresumido,
      precoVendaSugerido: precoPresumido,
      margemLiquidaPct: margemAlvoPct,
      cargaTributariaEfetivaPct: calcularCargaEfetivaHalfEven(tribPresumido, precoPresumido),
      melhorCenario: false,
      justificativa: 'ICMS pela conta gráfica ordinária (crédito na entrada sem ST), PIS/COFINS cumulativo até 2026 e IVA Dual por fora em 2027+.',
    },
    LUCRO_REAL: {
      regime: 'LUCRO_REAL',
      nomeExibicao: 'Lucro Real',
      cmvLiquidoTotal: cmvReal,
      creditosAproveitados: credReal,
      tributosSaidaEstimados: tribReal,
      precoVendaSugerido: precoReal,
      margemLiquidaPct: margemAlvoPct,
      cargaTributariaEfetivaPct: calcularCargaEfetivaHalfEven(tribReal, precoReal),
      melhorCenario: false,
      justificativa: 'Não cumulatividade ampla: créditos próprios de ICMS, IPI, PIS/COFINS (Tema 69 STF) e IBS/CBS extintos com IVA Dual por fora em 2027+.',
    },
  };
}
