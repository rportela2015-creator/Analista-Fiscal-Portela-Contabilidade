/**
 * Builder Unificado De-Para:
 * Orquestra `resolverAliquotasVigentesDePara` + `avaliarDesconformidadesDePara` + `gerarPlaybookConformidade`,
 * monta todos os `camposComparativos` e consolida KPIs + rastreabilidade do snapshot.
 * 100% isomórfico.
 */

import type { MarcoLegal } from '../../marco-legal';
import type { Dataset, Reforma } from '../../data';
import {
  consultarMetadadosCbenefPr,
  resolverCbenefPr,
} from '../../engine/tabelas-pr';
import { validarCbenefMultiUf } from '../../engine/tabelas-uf';
import {
  resolverCfopEntradaEscrituracao,
  normalizarDestinacaoParaCfopEntrada,
} from '../../cfop-resolver';
import { detectarColisaoSegmentoCest, resolverCestMvaSeguro } from '../cest-mva-resolver';
import {
  normalizarContextoTemporalRegime,
  resolverRegApIbsCbsSn,
  resolverVigenciaReforma,
  type ContextoTemporalRegimeFiscal,
  type RegApIbsCbsSn,
  type VigenciaReformaTributaria,
} from '../contexto-temporal-regime';
import {
  validarCoerenciaTotaisCpc16,
  validarCoerenciaTotaisCpc16Generico,
  type RelatorioCustoEntradaConsolidado,
  type TotaisCpc16GenericosInformados,
} from '../../custos';
import { DecimalHalfEven } from '../../math/decimal-fiscal';
import type { CustoCpc16Segregado } from '../../types/item-fiscal-auditado';
import { resolverTributacaoSaida } from '../matriz-tributaria-saida';
import { resolverRastreabilidadeSnapshot } from '../saneamento-ncm';
import {
  detectarConflitoNaturezaPreparo,
  gerarSugestoesClassificacaoDeterministica,
  normalizarCstIbsCbs,
} from '../sugestor-classificacao';
import { resolverAliquotasVigentesDePara } from './aliquotas-vigentes';
import {
  avaliarDesconformidadesDePara,
  calcularResumoKpisDePara,
  determinarSeveridadeConsolidada,
  montarCampoComparativoNcm,
  type EntradaAvaliacaoDesconformidade,
} from './regras-desconformidade';
import {
  obterBeneficioFiscalPorCodigo,
  refinarOpcoesCClassTrib,
  validarCompatibilidadeCBenef,
  type BeneficioFiscalAplicadoDePara,
  type EnquadramentoV4DeParaResumo,
} from '../refino-cclasstrib-beneficios';
import { validarClassTribOficial } from '../reforma-tabela-oficial';
import type { ValorAtributoFato } from '../../types/enquadramento-trivalente';
import { gerarPlaybookConformidade } from './playbooks-conformidade';
import type {
  FormaRecolhimentoPr,
  StatusRetencaoStOrigem,
} from '../../types/motor-tributario';
import type {
  CampoComparativoDePara,
  DivergenciaCnpjDestinatario,
  EspelhoProjecaoItemRelatorio,
  EspelhoProjecaoRelatorioConsolidado,
  ItemDeParaFiscal,
  RelatorioDeParaConsolidado,
  ResultadoGuardaCoerenciaRelatorio,
  SugestaoClassificacaoCandidato,
  TrilhaDePara,
  ViolacaoCoerenciaRelatorio,
} from '../../types/de-para-fiscal';

export class ErroBloqueioCoerenciaFiscal extends Error {
  public readonly codigo = 'BLOQUEIO_COERENCIA_FISCAL' as const;
  public readonly coerencia: ResultadoGuardaCoerenciaRelatorio;

  constructor(coerencia: ResultadoGuardaCoerenciaRelatorio, message?: string) {
    super(
      message ||
        `Exportação bloqueada por ${coerencia.violacoes.length} violação(ões) de coerência fiscal.`
    );
    this.name = 'ErroBloqueioCoerenciaFiscal';
    this.coerencia = coerencia;
  }
}

export interface EntradaConstrucaoItemDePara extends EntradaAvaliacaoDesconformidade {
  id?: string;
  empresaId?: string;
  regApIBSCBSSN?: RegApIbsCbsSn;
  crtEmitente?: '1' | '2' | '3' | '4' | number;
  crtDestinatario?: '1' | '2' | '3' | '4' | number;
  rbt12Simples?: number;
  coeficienteRedutorMvaPct?: number;
  fatorRedutorMva?: number;
  cfopRecomendado?: string;
  cstOuCsosnRecomendado?: string;
  cestRecomendado?: string;
  cBenefRecomendado?: string;
  cstIbsCbsRecomendado?: string;
  cClassTribRecomendado?: string;
  marcoLegal?: MarcoLegal | null;
  reforma?: Reforma | null;
  ds?: Dataset | null;
  cnaePrincipal?: string;
  cnaesSecundarios?: string[];
  atividade?: string;
  modalidadeSimples?: string;
  sugestoesDeterministicas?: SugestaoClassificacaoCandidato[];
  beneficioFiscalSelecionado?: string;
  sincronizarCstComBeneficio?: boolean;
  atributosV4?: Record<string, ValorAtributoFato | unknown>;
  operacaoB2B?: boolean;
  statusRetencaoOrigem?: StatusRetencaoStOrigem;
  valorComplementoStEntrada?: number;
  valorStEsperadoOrigem?: number;
  formaRecolhimento?: FormaRecolhimentoPr | null;
  custoCpc16?: CustoCpc16Segregado;
  cmvTotal?: number;
  cmvUnitario?: number;
  creditosRecuperaveisTotal?: number;
  tributosNaoRecuperaveisTotal?: number;
}

export interface MetadadosConsolidacaoDePara {
  trilha: TrilhaDePara;
  operacao: {
    empresaId?: string;
    empresaRazaoSocial?: string;
    empresaCnpj?: string;
    regimeTributario: string;
    regApIBSCBSSN?: RegApIbsCbsSn;
    ufOrigem: string;
    ufDestino: string;
    anoCalendario: number;
    dataFatoGerador: string;
    vigencia?: VigenciaReformaTributaria;
    chaveNfe?: string;
    divergenciaCnpjDestinatario?: DivergenciaCnpjDestinatario;
  };
  rastreabilidadeSnapshot?: {
    mode?: string | null;
    rtcMode?: string | null;
    metaVersao?: string | null;
    updatedAt?: string | null;
    snapshotSha256?: string | null;
    normasVigentes?: (string | null | undefined)[] | null;
    rascunhoNaoOficial?: boolean | null;
  } | null;
  custosCpc16?: RelatorioCustoEntradaConsolidado | null;
  totaisCpc16Informados?: TotaisCpc16GenericosInformados | null;
  geradoEm?: string;
}

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function ehRegimeSimplesBuilder(regime?: string | null): boolean {
  const r = String(regime || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  // CRT 2 (sn_sublimite) recolhe ICMS/ISS como regime normal (CST 2 dígitos, EFD-ICMS/IPI e cBenef obrigatórios).
  return ['simples', 'simples_hibrido', 'sn', 'sn_hibrido', 'simples_nacional', 'mei'].includes(r);
}

function sugerirCstOuCsosnRecomendado(
  regime: string,
  stStatus: ItemDeParaFiscal['aliquotasVigentes']['stStatus'],
  atual: string,
  crt?: string | number
): string {
  const temSt = stStatus === 'SUJEITO_ST';
  const ssot = resolverTributacaoSaida({ regime, crt, temSt });
  if (ssot.ehSimplesOuMei && !ssot.ehSnSublimite) {
    if (temSt) return ssot.cstOuCsosnIcms;
    if (!ssot.ehMei && atual.length === 3 && ['101', '102', '103', '300', '400', '900'].includes(atual)) {
      return atual;
    }
    return ssot.cstOuCsosnIcms;
  }
  if (temSt) return ssot.cstOuCsosnIcms;
  return atual.length === 2 && ['00', '20', '40', '41', '51'].includes(atual) ? atual : ssot.cstOuCsosnIcms;
}

function ehCfopSaidaValido(cfop?: string | null): boolean {
  return /^[567]\d{3}$/.test(limparDigitos(cfop));
}

function ehCstCompativelRegime(cst: string, regime: string): boolean {
  const d = limparDigitos(cst);
  const r = String(regime || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const ehSimples = ['simples', 'simples_hibrido', 'sn', 'sn_hibrido', 'simples_nacional', 'mei'].includes(r);
  return ehSimples ? d.length === 3 : d.length === 2;
}

export function construirItemDePara(entrada: EntradaConstrucaoItemDePara): ItemDeParaFiscal {
  const ncmAtualLimpo = limparDigitos(entrada.ncmAtual) || entrada.ncmAtual;
  const ncmEscriturado =
    entrada.trilha === 'ENTRADA_XML'
      ? entrada.ncmEscrituradoEntrada ?? entrada.ncmAtual
      : entrada.ncmEscrituradoEntrada;
  const ncmValidoNoDataset = entrada.ds
    ? ncmAtualLimpo.length === 8 && entrada.ds.byD8.has(ncmAtualLimpo)
    : entrada.ncmValidoSiscomex ?? true;

  const sugestoesDeterministicas =
    entrada.sugestoesDeterministicas ??
    (entrada.ds
      ? gerarSugestoesClassificacaoDeterministica(
          {
            descricao: entrada.descricaoProduto,
            ncmAtual: ncmAtualLimpo,
            cnaePrincipal: entrada.cnaePrincipal,
            cnaesSecundarios: entrada.cnaesSecundarios,
            atividade: entrada.atividade,
            regimeTributario: entrada.regimeTributario,
            modalidadeSimples: entrada.modalidadeSimples,
            ufOrigem: entrada.ufOrigem,
            ufDestino: entrada.ufDestino,
            finalidade: entrada.finalidadeOperacao || 'revenda',
            anoCalendario: entrada.anoCalendario,
            dataFatoGerador: entrada.dataFatoGerador,
            reforma: entrada.reforma,
          },
          entrada.ds
        ).candidatos
      : undefined);

  const ncmInformadoSemTrocaExplicita =
    !entrada.ncmRecomendado || limparDigitos(entrada.ncmRecomendado) === ncmAtualLimpo;
  const conflitoNaturezaAtual = detectarConflitoNaturezaPreparo(entrada.descricaoProduto, ncmAtualLimpo);
  const topSugestao = sugestoesDeterministicas?.[0]?.ncm;
  const topSugestaoValida =
    Boolean(topSugestao) &&
    topSugestao !== ncmAtualLimpo &&
    (!entrada.ds || entrada.ds.byD8.has(topSugestao!));

  const ncmRec =
    ncmInformadoSemTrocaExplicita &&
    (!ncmValidoNoDataset || entrada.ncmValidoSiscomex === false || conflitoNaturezaAtual.conflito) &&
    topSugestaoValida
      ? topSugestao!
      : limparDigitos(entrada.ncmRecomendado || ncmAtualLimpo) || ncmAtualLimpo;

  const aliquotasVigentes = resolverAliquotasVigentesDePara({
    ncm: ncmRec,
    cest: entrada.cestRecomendado ?? entrada.cestAtual,
    descricaoProduto: entrada.descricaoProduto,
    origemTabelaA: entrada.origemMercadoria,
    ufOrigem: entrada.ufOrigem,
    ufDestino: entrada.ufDestino,
    crtEmitente: entrada.crtEmitente,
    crtDestinatario: entrada.crtDestinatario,
    destinatarioContribuinte: entrada.destinatarioContribuinte,
    regimeTributario: entrada.regimeTributario,
    finalidade: entrada.finalidadeOperacao,
    cfop: entrada.cfopAtual,
    dataFatoGerador: entrada.dataFatoGerador,
    anoCalendario: entrada.anoCalendario,
    ehParteOuPeca: entrada.ehParteOuPeca,
    rbt12Simples: entrada.rbt12Simples,
    coeficienteRedutorMvaPct: entrada.coeficienteRedutorMvaPct,
    fatorRedutorMva: entrada.fatorRedutorMva,
    cClassTrib: entrada.cClassTribRecomendado ?? entrada.cClassTrib,
    cstIbsCbs: entrada.cstIbsCbsRecomendado ?? entrada.cstIbsCbs,
    cstPisEntrada: entrada.cstPisEntrada,
    enquadramentoIbsCbsPendente: entrada.enquadramentoIbsCbsPendente,
    requerConferenciaAnexoIX: entrada.requerConferenciaAnexoIX,
    marcoLegal: entrada.marcoLegal,
    reforma: entrada.reforma,
    consultaSefaPr48_2026Override: entrada.consultaSefaPr48_2026Override,
    modoEstritoBinomio: entrada.trilha === 'ENTRADA_XML',
  });

  const avaliacao = avaliarDesconformidadesDePara({
    ...entrada,
    ncmValidoSiscomex: entrada.ncmValidoSiscomex ?? ncmValidoNoDataset,
    ncmEscrituradoEntrada: ncmEscriturado,
    ncmRecomendado: ncmRec,
  });

  const cestEfetivoMva = entrada.cestRecomendado ?? entrada.cestAtual;
  const mvaInfo = resolverCestMvaSeguro({
    ncm: ncmRec,
    cest: cestEfetivoMva,
    descricao: entrada.descricaoProduto,
    uf: entrada.ufDestino,
    ufOrigem: entrada.ufOrigem,
    ufDestino: entrada.ufDestino,
    dataFatoGerador: entrada.dataFatoGerador,
    modoEstritoBinomio: entrada.trilha === 'ENTRADA_XML',
  });

  // Sincronização estrita de ST entre difal-pr / cest-mva-resolver / builder-de-para
  const stRetidaIndevidamenteBuilder = Boolean(
    avaliacao.aliquotasVigentes.stRetidaIndevidamente ||
      (mvaInfo.excluidoDaSt &&
        (Boolean(entrada.stAplicada) ||
          Number(entrada.valorIcmsSt || 0) > 0 ||
          ['10', '30', '60', '70', '201', '202', '203', '500'].includes(limparDigitos(entrada.cstOuCsosnAtual))))
  );
  if (mvaInfo.cestDivergente) {
    aliquotasVigentes.stStatus = 'NAO_APLICAVEL';
    aliquotasVigentes.cestDivergente = true;
    aliquotasVigentes.mvaOriginalPct = 0;
  } else if (mvaInfo.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX') {
    aliquotasVigentes.stStatus = 'PENDENTE_CONFERENCIA_ANEXO_IX';
    aliquotasVigentes.segmentosConflitantes = mvaInfo.segmentosConflitantes;
    aliquotasVigentes.mvaOriginalPct = 0;
  }
  if (stRetidaIndevidamenteBuilder) {
    aliquotasVigentes.stRetidaIndevidamente = true;
  }

  // Monta os 8 campos comparativos canônicos (DE x PARA)
  const cfopBaseComp = avaliacao.camposComparativos.find((c) => c.campo === 'CFOP');
  const cfopAtual = limparDigitos(entrada.cfopAtual) || '—';
  const ehInterestadualBuilder =
    String(entrada.ufOrigem || '').trim().toUpperCase() !==
    String(entrada.ufDestino || '').trim().toUpperCase();
  const cfopEntradaProp = limparDigitos(entrada.cfopRecomendado);
  const cfopBaseVal = limparDigitos(cfopBaseComp?.valorRecomendado);
  const statusStEntradaCfop =
    mvaInfo.statusSt ??
    (aliquotasVigentes.stStatus === 'SUJEITO_ST'
      ? 'SUJEITO_ST'
      : aliquotasVigentes.stStatus === 'EXCLUIDO_ST_PR'
      ? 'EXCLUIDO_ST_PR'
      : aliquotasVigentes.stStatus === 'PENDENTE_CONFERENCIA_ANEXO_IX'
      ? 'PENDENTE_CONFERENCIA_ANEXO_IX'
      : aliquotasVigentes.stStatus === 'MONOFASICO_AD_REM'
      ? 'MONOFASICO_AD_REM'
      : 'FORA_ANEXO_IX_PR');
  const ufOrigemNorm = String(entrada.ufOrigem || '').trim().toUpperCase() || 'PR';
  const ufDestinoNormRaw = String(entrada.ufDestino || '').trim().toUpperCase();
  const ufDestinoNorm = ufDestinoNormRaw || 'PR';
  const cstAtualLimpoCheck = limparDigitos(entrada.cstOuCsosnAtual);
  const cfopAtualLimpoCheck = cfopAtual === '—' ? '' : cfopAtual;
  const cestXml7Check = limparDigitos(entrada.cestAtual);
  const cestTab7Check = limparDigitos(mvaInfo.cestTabela);
  const cestDivergenteRealBuilder =
    Boolean(mvaInfo.cestDivergente) &&
    !(cestXml7Check.length === 7 && cestTab7Check.length === 7 && cestXml7Check.slice(0, 2) === cestTab7Check.slice(0, 2));
  const ehInternaEntradaXml =
    entrada.trilha === 'ENTRADA_XML' &&
    ufOrigemNorm === ufDestinoNorm &&
    !cfopAtualLimpoCheck.startsWith('6') &&
    !cfopAtualLimpoCheck.startsWith('2');
  const temStRetidaValidaEntradaInterna =
    ehInternaEntradaXml &&
    !stRetidaIndevidamenteBuilder &&
    !cestDivergenteRealBuilder &&
    aliquotasVigentes.stStatus !== 'EXCLUIDO_ST_PR' &&
    aliquotasVigentes.stStatus !== 'MONOFASICO_AD_REM' &&
    mvaInfo.statusSt !== 'PENDENTE_CONFERENCIA_ANEXO_IX' &&
    (['10', '60', '201', '202', '500'].includes(cstAtualLimpoCheck) ||
      Number(entrada.valorIcmsSt || 0) > 0 ||
      entrada.stAplicada === true);
  const cfopsEntradaSemSt = new Set(['1101', '1102', '1551', '1556']);
  let cfopRec =
    entrada.trilha !== 'ENTRADA_XML'
      ? ehCfopSaidaValido(cfopEntradaProp)
        ? cfopEntradaProp
        : ehCfopSaidaValido(cfopBaseVal)
          ? cfopBaseVal
          : resolverTributacaoSaida({
              regime: entrada.regimeTributario,
              operacao: ehInterestadualBuilder ? 'interestadual' : 'interna',
              finalidade: entrada.finalidadeOperacao,
              temSt:
                entrada.stForcado === false
                  ? false
                  : entrada.stForcado === true
                    ? aliquotasVigentes.stStatus !== 'EXCLUIDO_ST_PR' &&
                      aliquotasVigentes.stStatus !== 'MONOFASICO_AD_REM'
                    : aliquotasVigentes.stStatus === 'SUJEITO_ST',
              destinatarioContribuinte: entrada.destinatarioContribuinte,
            }).cfop
      : entrada.cfopRecomendado &&
        !(temStRetidaValidaEntradaInterna && cfopsEntradaSemSt.has(cfopEntradaProp))
        ? entrada.cfopRecomendado
        : resolverCfopEntradaEscrituracao({
            cfopEmitente: cfopAtual === '—' ? (ehInterestadualBuilder ? '6102' : '5102') : cfopAtual,
            destinacao: normalizarDestinacaoParaCfopEntrada(entrada.finalidadeOperacao) || 'revenda',
            ufOrigem: entrada.ufOrigem,
            ufDestino: entrada.ufDestino,
            temSt: temStRetidaValidaEntradaInterna || aliquotasVigentes.stStatus === 'SUJEITO_ST',
            cstIcms: cstAtualLimpoCheck.length === 2 ? cstAtualLimpoCheck : undefined,
            csosn: cstAtualLimpoCheck.length === 3 ? cstAtualLimpoCheck : undefined,
            vIcmsSt: entrada.valorIcmsSt,
            stValidaRetidaXml: temStRetidaValidaEntradaInterna,
            statusSt: temStRetidaValidaEntradaInterna ? 'SUJEITO_ST' : statusStEntradaCfop,
            cestDivergente: cestDivergenteRealBuilder,
            stRetidaIndevidamente: stRetidaIndevidamenteBuilder,
          }) ||
          cfopBaseComp?.valorRecomendado ||
          cfopAtual;
  if (entrada.trilha !== 'ENTRADA_XML' && !ehCfopSaidaValido(cfopRec)) {
    cfopRec = resolverTributacaoSaida({
      regime: entrada.regimeTributario,
      operacao: ehInterestadualBuilder ? 'interestadual' : 'interna',
      finalidade: entrada.finalidadeOperacao,
      temSt: aliquotasVigentes.stStatus === 'SUJEITO_ST',
      destinatarioContribuinte: entrada.destinatarioContribuinte,
    }).cfop;
  }

  const cestAtual = limparDigitos(entrada.cestAtual) || '—';
  const cestAtualXml7 = /^\d{7}$/.test(limparDigitos(entrada.cestAtual)) ? limparDigitos(entrada.cestAtual) : '';
  const cestTabelaNorm = limparDigitos(mvaInfo.cestTabela);
  const cestTabelaColide =
    cestTabelaNorm.length === 7 &&
    detectarColisaoSegmentoCest({
      cest: cestTabelaNorm,
      ncm: ncmRec,
      descricao: entrada.descricaoProduto,
    }).colisao;
  // V2 / v8.9.3: preserva o CEST válido de 7 dígitos declarado no XML (impede troca entre segmentos
  // e impede achatamento de subposição específica como 03.022.03, 03.021.03, 03.010.01).
  // Não auto-atribui CEST de tabela quando há colisão de segmento (ex.: 20.040.00 em 3926.90.90).
  const cestTabelaAdmissivel = cestAtualXml7
    ? cestAtualXml7
    : cestTabelaColide
      ? ''
      : mvaInfo.cestTabela;
  const cestRec =
    (entrada.trilha !== 'ENTRADA_XML' && entrada.stForcado === false) ||
    aliquotasVigentes.stStatus === 'EXCLUIDO_ST_PR' ||
    aliquotasVigentes.stStatus === 'MONOFASICO_AD_REM' ||
    mvaInfo.excluidoDaSt ||
    mvaInfo.cestAmbiguo
      ? '—'
      : limparDigitos(entrada.cestRecomendado || cestTabelaAdmissivel || (!mvaInfo.excluidoDaSt && mvaInfo.sujeitoSt ? entrada.cestAtual : '')) || '—';

  const cstAtual = limparDigitos(entrada.cstOuCsosnAtual) || '—';
  const cstRecProp = limparDigitos(entrada.cstOuCsosnRecomendado);
  const cBenefAtualBruto = String(entrada.cBenefAtual || '').trim().toUpperCase();
  const cBenefAtual = !cBenefAtualBruto || cBenefAtualBruto === 'SEM CBENEF' ? 'SEM_CBENEF' : cBenefAtualBruto;
  const dataRefBenefBuilder =
    entrada.dataFatoGerador ||
    (typeof entrada.anoCalendario === 'number' &&
    Number.isFinite(entrada.anoCalendario) &&
    entrada.anoCalendario >= 2000
      ? `${Math.trunc(entrada.anoCalendario)}-06-01`
      : undefined);
  const stStatusParaIcms =
    entrada.trilha !== 'ENTRADA_XML' && entrada.stForcado === false
      ? 'NAO_APLICAVEL'
      : temStRetidaValidaEntradaInterna
        ? 'SUJEITO_ST'
        : stRetidaIndevidamenteBuilder || mvaInfo.cestDivergente || mvaInfo.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX'
          ? 'NAO_APLICAVEL'
          : aliquotasVigentes.stStatus;
  const ehDestSimplesBuilder = ehRegimeSimplesBuilder(entrada.regimeTributario);
  const cstIncentivadoValidoNaOrigem =
    entrada.trilha !== 'ENTRADA_XML' &&
    !cstRecProp &&
    ['20', '30', '40', '41', '50', '51', '70'].includes(cstAtual) &&
    stStatusParaIcms !== 'SUJEITO_ST' &&
    stStatusParaIcms !== 'MONOFASICO_AD_REM' &&
    ehCstCompativelRegime(cstAtual, entrada.regimeTributario) &&
    (cBenefAtual === 'SEM_CBENEF'
      ? cstAtual === '41' || (ufOrigemNorm === 'PR' && cstAtual === '51')
      : validarCompatibilidadeCBenef({
          uf: ufOrigemNorm,
          regime: entrada.regimeTributario,
          cstOuCsosn: cstAtual,
          cBenef: cBenefAtual,
          ncm: ncmRec,
          dataFatoGerador: dataRefBenefBuilder,
        }).valido);

  let cstRec =
    cfopRec === '5911' && ehDestSimplesBuilder
      ? '400'
      : cstRecProp && ehCstCompativelRegime(cstRecProp, entrada.regimeTributario)
        ? cstRecProp
        : cstIncentivadoValidoNaOrigem
          ? cstAtual
          : sugerirCstOuCsosnRecomendado(
              entrada.regimeTributario,
              stStatusParaIcms,
              cstAtual === '—' ? '' : cstAtual,
              entrada.crtDestinatario
            );
  // Trava final de segurança: ST retida indevidamente em item excluído PR nunca recomenda CSOSN 500 ou CST 60;
  // em entrada interna com ST retida válida, nunca ecoar CST 10 do emitente CRT 3.
  if (stRetidaIndevidamenteBuilder && (cstRec === '500' || cstRec === '60')) {
    cstRec = ehDestSimplesBuilder ? '102' : '00';
  } else if (temStRetidaValidaEntradaInterna && (!cstRecProp || cstRec === '10')) {
    cstRec = ehDestSimplesBuilder ? '500' : '60';
  }

  let cBenefRec = entrada.cBenefRecomendado || cBenefAtual;
  const ufDestinoNormCbenef = String(entrada.ufDestino || '').trim().toUpperCase() || 'PR';
  const ufCBenefActualMatch = /^([A-Z]{2})[0-9A-Z]+$/.exec(cBenefAtual);
  const ehCbenefAtualOutraUf = Boolean(ufCBenefActualMatch && ufCBenefActualMatch[1] !== ufDestinoNormCbenef);
  const ufCBenefRecMatch = /^([A-Z]{2})[0-9A-Z]+$/.exec(String(cBenefRec || '').trim().toUpperCase());
  const ehCbenefOutraUf = Boolean(ufCBenefRecMatch && ufCBenefRecMatch[1] !== ufOrigemNorm);
  if (cstRec.length === 3 || ehDestSimplesBuilder || ehCbenefOutraUf) {
    cBenefRec = 'SEM_CBENEF';
  }
  if (!entrada.cBenefRecomendado && cBenefRec !== 'SEM_CBENEF') {
    const scCredPresCst00 =
      ufOrigemNorm === 'SC' && cstRec === '00' && /^SC85\d{4}$/.test(cBenefAtual);
    if (['00', '10', '60', '61', '102', '500'].includes(cstRec) && !scCredPresCst00) {
      cBenefRec = 'SEM_CBENEF';
    } else if (ufOrigemNorm === 'SC' && cBenefAtual !== 'SEM_CBENEF') {
      if (scCredPresCst00) {
        const cbScCred = validarCompatibilidadeCBenef({
          uf: 'SC',
          regime: entrada.regimeTributario,
          cstOuCsosn: cstRec,
          cBenef: cBenefAtual,
          ncm: ncmRec,
          dataFatoGerador: entrada.dataFatoGerador,
        });
        cBenefRec = cbScCred.valido ? cbScCred.cBenef : 'SEM_CBENEF';
      } else {
        const cbSc = validarCbenefMultiUf({
          ufEmitente: 'SC',
          cstIcms: cstRec,
          cBenef: cBenefAtual,
          ncm: ncmRec,
          dataFatoGerador: entrada.dataFatoGerador,
        });
        cBenefRec = cbSc.valido ? cbSc.cBenef : 'SEM_CBENEF';
      }
    } else if (ufOrigemNorm === 'SP' && cBenefAtual !== 'SEM_CBENEF') {
      const cbSp = validarCompatibilidadeCBenef({
        uf: 'SP',
        regime: entrada.regimeTributario,
        cstOuCsosn: cstRec,
        cBenef: cBenefAtual,
        ncm: ncmRec,
        dataFatoGerador: entrada.dataFatoGerador,
      });
      cBenefRec = cbSp.valido ? cbSp.cBenef : 'SEM_CBENEF';
    } else if (['20', '40', '41', '51'].includes(cstRec)) {
      const cb = resolverCbenefPr({
        codigo: cBenefAtual !== 'SEM_CBENEF' ? cBenefAtual : undefined,
        cst: cstRec,
        ncm: ncmRec,
        dataFatoGerador: entrada.dataFatoGerador,
      });
      cBenefRec = cb.valido ? cb.cBenef : 'SEM_CBENEF';
    }
  }

  let ocorrenciasFinais = [...avaliacao.ocorrencias];
  if (
    entrada.statusRetencaoOrigem === 'RETENCAO_ORIGEM_A_MENOR' &&
    Number(entrada.valorComplementoStEntrada ?? 0) > 0
  ) {
    const compVal = Number(entrada.valorComplementoStEntrada).toFixed(2).replace('.', ',');
    const espNum = Number(entrada.valorStEsperadoOrigem);
    const espTxt =
      entrada.valorStEsperadoOrigem !== undefined && Number.isFinite(espNum)
        ? ` (esperado R$ ${espNum.toFixed(2).replace('.', ',')})`
        : '';
    const formaTxt = entrada.formaRecolhimento
      ? ` Recolher via ${entrada.formaRecolhimento.guia} (${entrada.formaRecolhimento.declaracao}, status código de receita: ${entrada.formaRecolhimento.statusCodigoReceita}).`
      : '';
    ocorrenciasFinais.push({
      codigo: 'COMPLEMENTO_ICMS_ST_RETIDO_A_MENOR',
      severidade: 'ALERTA',
      titulo: 'Complemento de ICMS-ST devido (retenção a menor na origem)',
      detalhe: `Retenção na origem inferior à devida ao PR${espTxt}. Complemento apurado: R$ ${compVal}.${formaTxt}`,
      baseLegal:
        'RICMS/PR (Dec. nº 7.871/2017) Anexo IX, Art. 11 c/c Lei PR nº 11.580/1996, Art. 21 e Convênio ICMS nº 35/2011.',
      impactoEstimado: `R$ ${compVal}`,
    });
  }
  const dataRefBenef =
    entrada.dataFatoGerador ||
    (typeof entrada.anoCalendario === 'number' &&
    Number.isFinite(entrada.anoCalendario) &&
    entrada.anoCalendario >= 2000
      ? `${Math.trunc(entrada.anoCalendario)}-06-01`
      : undefined);

  let beneficioAplicado: BeneficioFiscalAplicadoDePara | undefined;
  const codBenefSolicitado = String(entrada.beneficioFiscalSelecionado || '').trim().toUpperCase();
  if (codBenefSolicitado && codBenefSolicitado !== 'SEM_CBENEF') {
    const ben = obterBeneficioFiscalPorCodigo(ufOrigemNorm, codBenefSolicitado, dataRefBenef);
    if (ben) {
      const sincronizar = entrada.sincronizarCstComBeneficio !== false;
      if (sincronizar && ben.cstSugerido) {
        cstRec = ben.cstSugerido;
      }
      const checkBen = validarCompatibilidadeCBenef({
        uf: ufOrigemNorm,
        regime: entrada.regimeTributario,
        cstOuCsosn: cstRec,
        cBenef: ben.codigo,
        ncm: ncmRec,
        dataFatoGerador: dataRefBenef,
      });
      if (checkBen.valido) {
        cBenefRec = ben.codigo;
        beneficioAplicado = ben;
        if (sincronizar) {
          ocorrenciasFinais = ocorrenciasFinais.filter(
            (o) =>
              o.codigo !== 'CONFLITO_CBENEF_REJEICAO_928' &&
              o.codigo !== 'COBERTURA_PARCIAL_TABELAS_PR'
          );
        }
      }
    }
  } else if (cBenefRec !== 'SEM_CBENEF') {
    const benAtual = obterBeneficioFiscalPorCodigo(ufOrigemNorm, cBenefRec, dataRefBenef);
    if (benAtual) {
      beneficioAplicado = benAtual;
    }
  }

  const metaCbenefEfd =
    !ehDestSimplesBuilder && cBenefRec !== 'SEM_CBENEF' && ufOrigemNorm !== 'SC' && ufOrigemNorm !== 'SP'
      ? consultarMetadadosCbenefPr(cBenefRec, entrada.dataFatoGerador)
      : null;
  const cBenefEfdPr = metaCbenefEfd?.ajusteEfd?.instrucao
    ? {
        codigo: metaCbenefEfd.codigo,
        registro: metaCbenefEfd.ajusteEfd.registro || 'E115',
        instrucao: metaCbenefEfd.ajusteEfd.instrucao,
      }
    : undefined;

  const ehInterestadual =
    String(entrada.ufOrigem || '').trim().toUpperCase() !== String(entrada.ufDestino || '').trim().toUpperCase();
  if (beneficioAplicado && !ehInterestadual && typeof beneficioAplicado.aliquotaEfetivaPct === 'number') {
    aliquotasVigentes.icmsInternoBasePrPct = beneficioAplicado.aliquotaEfetivaPct;
    aliquotasVigentes.fecopPct = 0;
    aliquotasVigentes.icmsTotalPrPct = beneficioAplicado.aliquotaEfetivaPct;
    delete aliquotasVigentes.marcacaoFecopErp;
  }

  const aliqAtualLabel =
    entrada.aliqIcmsAplicadaPct !== undefined ? `${Number(entrada.aliqIcmsAplicadaPct)}%` : '—';
  const aliqEsperadaVal = ehInterestadual
    ? aliquotasVigentes.icmsInterestadualEsperadoPct ?? 12
    : aliquotasVigentes.icmsTotalPrPct;
  const aliqRecLabel = ehInterestadual
    ? `${aliqEsperadaVal}%`
    : aliquotasVigentes.fecopPct > 0
    ? `${aliquotasVigentes.icmsInternoBasePrPct}% + ${aliquotasVigentes.fecopPct}% FECOP`
    : `${aliquotasVigentes.icmsInternoBasePrPct}%`;

  const ehPeriodoAnteriorReforma = aliquotasVigentes.anoCalendario < 2026;
  const dataRef = dataRefBenef;
  const envolvePrBuilder = ufOrigemNorm === 'PR' || ufDestinoNormRaw === 'PR';

  const refOut = aliquotasVigentes.reformaTributaria;
  let enquadramentoV4: EnquadramentoV4DeParaResumo | undefined;
  if (!ehPeriodoAnteriorReforma) {
    const refinoV4 = refinarOpcoesCClassTrib({
      ncm: ncmRec,
      descricao: entrada.descricaoProduto,
      regime: entrada.regimeTributario,
      anoApuracao: aliquotasVigentes.anoCalendario,
      dataFatoGerador: dataRef,
      contextoOperacao: {
        modalidadeSimples: entrada.modalidadeSimples,
        operacaoB2B: entrada.operacaoB2B,
        registroMapaConfirmado: entrada.registroMapaConfirmado,
        usoAgropecuarioConfirmado: entrada.usoAgropecuarioConfirmado,
        atributos: entrada.atributosV4,
      },
      reforma: undefined,
    } as Parameters<typeof refinarOpcoesCClassTrib>[0]);

    const resV4 = refinoV4.enquadramentoV4;
    enquadramentoV4 = {
      status: resV4.status,
      cstRecomendado: resV4.cst,
      cClassTribRecomendado: resV4.cClassTrib,
      reducaoPct: resV4.reducaoPct,
      nivelCobertura: resV4.nivelCobertura,
      dispensadoSimples2026: refinoV4.dispensadoSimples2026,
      ...(refinoV4.motivoDispensa ? { motivoDispensa: refinoV4.motivoDispensa } : {}),
      motivoFinal: resV4.motivoFinal,
      candidatosElegiveis: resV4.candidatosElegiveis,
      candidatosPossiveis: resV4.candidatosPossiveis,
      predicadosPendentes: resV4.predicadosPendentes,
      sugestoesPrincipais: refinoV4.sugestoesPrincipais,
    };

    const med200004Bloqueado = ocorrenciasFinais.some(
      (o) => o.codigo === 'CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA'
    );
    const jaConfirmadoManual = Boolean(
      !med200004Bloqueado &&
        ((entrada.cClassTribRecomendado &&
          validarClassTribOficial(entrada.cClassTribRecomendado).valido) ||
          (entrada.cstIbsCbs === '410' && ['410001', '410003'].includes(String(entrada.cClassTrib || '').trim())))
    );
    const podeAutoAplicarV4 =
      !jaConfirmadoManual &&
      !refinoV4.dispensadoSimples2026 &&
      resV4.status === 'AUTO' &&
      Boolean(resV4.cClassTrib) &&
      validarClassTribOficial(resV4.cClassTrib!).valido &&
      !(entrada.enquadramentoIbsCbsPendente && entrada.requerConferenciaAnexoIX) &&
      (resV4.cClassTrib !== '000001' || !entrada.enquadramentoIbsCbsPendente);

    if (med200004Bloqueado) {
      if (refinoV4.dispensadoSimples2026) {
        refOut.cstIbsCbs = '';
        refOut.cClassTrib = '';
        refOut.reducaoIbsCbsPct = 0;
        refOut.enquadramentoPendente = true;
      } else if (resV4.cClassTrib && resV4.cst) {
        const arred = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
        const aliqNominalCbs =
          aliquotasVigentes.anoCalendario >= 2027
            ? Math.max(refOut.aliqCbsPct, 10.4)
            : refOut.aliqCbsPct || 0.9;
        const aliqNominalIbs =
          aliquotasVigentes.anoCalendario >= 2027
            ? aliquotasVigentes.anoCalendario <= 2028
              ? refOut.aliqIbsPct || 0.1
              : Math.max(refOut.aliqIbsPct, 17.7)
            : refOut.aliqIbsPct || 0.1;
        const fatorRed = 1 - resV4.reducaoPct / 100;

        refOut.cstIbsCbs = resV4.cst;
        refOut.cClassTrib = resV4.cClassTrib;
        refOut.reducaoIbsCbsPct = resV4.reducaoPct;
        refOut.enquadramentoPendente = false;
        refOut.requerConferenciaAnexoIX = false;
        refOut.aliqCbsPct = arred(aliqNominalCbs * fatorRed);
        refOut.aliqIbsPct = arred(aliqNominalIbs * fatorRed);
      }
    } else if (podeAutoAplicarV4 && resV4.cClassTrib && resV4.cst) {
      const arred = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
      const aliqNominalCbs =
        aliquotasVigentes.anoCalendario >= 2027
          ? Math.max(refOut.aliqCbsPct, 10.4)
          : refOut.aliqCbsPct || 0.9;
      const aliqNominalIbs =
        aliquotasVigentes.anoCalendario >= 2027
          ? aliquotasVigentes.anoCalendario <= 2028
            ? refOut.aliqIbsPct || 0.1
            : Math.max(refOut.aliqIbsPct, 17.7)
          : refOut.aliqIbsPct || 0.1;
      const fatorRed = 1 - resV4.reducaoPct / 100;

      refOut.cstIbsCbs = resV4.cst;
      refOut.cClassTrib = resV4.cClassTrib;
      refOut.reducaoIbsCbsPct = resV4.reducaoPct;
      refOut.enquadramentoPendente = false;
      refOut.requerConferenciaAnexoIX = false;
      refOut.aliqCbsPct = arred(aliqNominalCbs * fatorRed);
      refOut.aliqIbsPct = arred(aliqNominalIbs * fatorRed);
      ocorrenciasFinais = ocorrenciasFinais.filter(
        (o) => o.codigo !== 'ENQUADRAMENTO_IBS_CBS_PENDENTE'
      );
    }
  }

  const cstIbsAtual = String(entrada.cstIbsCbs ?? '').trim() || '—';
  const cstIbsRecNorm = ehPeriodoAnteriorReforma
    ? 'NAO_APLICAVEL_PERIODO'
    : normalizarCstIbsCbs(refOut.cstIbsCbs, refOut.cClassTrib);
  refOut.cstIbsCbs = cstIbsRecNorm;
  const cstIbsRec = ehPeriodoAnteriorReforma
    ? 'NAO_APLICAVEL_PERIODO'
    : cstIbsRecNorm || (refOut.enquadramentoPendente ? 'A_CONFIRMAR' : '—');
  const cClassAtual = String(entrada.cClassTrib ?? '').trim() || '—';
  const cClassRec = ehPeriodoAnteriorReforma
    ? 'NAO_APLICAVEL_PERIODO'
    : refOut.cClassTrib ||
      (refOut.requerConferenciaAnexoIX ? 'ANEXO_IX_PENDENTE' : 'A_CONFIRMAR');

  const justificativaCClassV4 = ehPeriodoAnteriorReforma
    ? 'Reforma Tributária (LC 214/2025) não vigente na data do fato gerador anterior a 2026.'
    : refOut.enquadramentoPendente
      ? enquadramentoV4 && enquadramentoV4.candidatosPossiveis.length > 0
        ? `DEP-6 (CONDICIONADA v4): ${enquadramentoV4.candidatosPossiveis.map((c) => c.cClassTrib).join(', ')} — aguardando comprovação de ${enquadramentoV4.predicadosPendentes.length} requisito(s).`
        : enquadramentoV4?.dispensadoSimples2026
          ? enquadramentoV4.motivoDispensa || 'Dispensa legal de destaque próprio no Simples Nacional 2026 (LC 123/2006).'
          : 'DEP-6: enquadramento IBS/CBS pendente de conferência oficial (sem atribuição silenciosa de 000001).'
      : enquadramentoV4?.status === 'AUTO' && enquadramentoV4.cClassTribRecomendado === refOut.cClassTrib
        ? `Motor Trivalente v4 (AUTO · ${enquadramentoV4.candidatosElegiveis[0]?.dispositivo || 'LC 214/2025'}).`
        : 'Código cClassTrib validado em reforma.json.';

  const camposComparativos: CampoComparativoDePara[] = [
    montarCampoComparativoNcm({
      valorAtual: ncmAtualLimpo || '—',
      valorRecomendado: ncmRec || '—',
      ocorrencias: ocorrenciasFinais,
    }),
    {
      campo: 'CEST',
      valorAtual: cestAtual,
      valorRecomendado: cestRec,
      divergente:
        (aliquotasVigentes.stStatus === 'EXCLUIDO_ST_PR' && cestAtual !== '—') ||
        (cestRec !== '—' && cestAtual !== cestRec),
      justificativa:
        aliquotasVigentes.stStatus === 'EXCLUIDO_ST_PR'
          ? `NCM excluído da ST (${aliquotasVigentes.decretoExclusaoSt || 'Dec. PR 6.048/2024 e 12.828/2026 / Portaria SRE SP'}).${stRetidaIndevidamenteBuilder ? ' Risco de bitributação: orientar recusa/devolução ou restituição.' : ''} Transição de estoque: Arts. 19 e 21 do Anexo IX do RICMS/PR.`
          : mvaInfo.cestDivergente
          ? `CEST_XML_DIVERGENTE_ANEXO_IX_PR: ${mvaInfo.motivo || 'CEST do XML diverge do Anexo IX/PR; mantido fora da ST.'}`
          : aliquotasVigentes.stStatus === 'PENDENTE_CONFERENCIA_ANEXO_IX'
          ? `PENDENTE_CONFERENCIA_ANEXO_IX: ${mvaInfo.motivo || 'Conferir binômio NCM × Segmento/CEST.'}`
          : mvaInfo.cestAmbiguo
          ? `CEST_AMBIGUO_REQUER_CONFERENCIA: ${mvaInfo.motivo || 'NCM compartilhado sem descrição inequívoca.'}`
          : aliquotasVigentes.stStatus === 'SUJEITO_ST'
          ? 'CEST vinculado ao Anexo IX RICMS/PR.'
          : 'Sem exigência de CEST identificada.',
    },
    {
      campo: 'CFOP',
      valorAtual: cfopAtual,
      valorRecomendado: cfopRec,
      divergente:
        (cfopAtual !== '—' && cfopAtual !== cfopRec) ||
        ocorrenciasFinais.some((o) => o.codigo === 'INCOMPATIBILIDADE_CFOP_OPERACAO_UF'),
      justificativa:
        cfopAtual !== cfopRec
          ? `CFOP ajustado ao sentido/UF da operação e regime de ST (${cfopRec}).`
          : 'CFOP compatível com a operação.',
    },
    {
      campo: 'CST/CSOSN',
      valorAtual: cstAtual,
      valorRecomendado: cstRec,
      divergente:
        (cstAtual !== '—' && cstAtual !== cstRec) ||
        ocorrenciasFinais.some((o) => o.codigo === 'INCOMPATIBILIDADE_CST_CSOSN_REGIME'),
      justificativa: beneficioAplicado
        ? `Sincronizado ao benefício fiscal ${beneficioAplicado.codigo} (${beneficioAplicado.fundamentoLegal}).`
        : 'Alinhamento ao CRT/regime tributário e sujeição à ST.',
    },
    {
      campo: 'cBenef',
      valorAtual: cBenefAtual,
      valorRecomendado: cBenefRec,
      divergente:
        entrada.trilha === 'ENTRADA_XML' && (ehDestSimplesBuilder || ehCbenefAtualOutraUf)
          ? false
          : cBenefAtual !== cBenefRec ||
            ocorrenciasFinais.some((o) => o.codigo === 'CONFLITO_CBENEF_REJEICAO_928'),
      justificativa: ehDestSimplesBuilder
        ? cBenefAtual !== 'SEM_CBENEF' && ehCbenefAtualOutraUf
          ? `Código ${cBenefAtual} emitido na UF de origem; adquirente Simples Nacional (CRT 1) dispensado de Tabela 5.2 SEFA/PR (Ajuste SINIEF nº 02/2009 / Res. CGSN nº 140/2018).`
          : 'Adquirente optante pelo Simples Nacional (CRT 1) dispensado de cBenef na Tabela 5.2 SEFA/PR e de EFD-ICMS/IPI (Ajuste SINIEF nº 02/2009).'
        : ufOrigemNorm === 'SC' && cBenefRec !== 'SEM_CBENEF'
          ? 'Validado conforme regras SEF/SC (N12-85, N12-86, N12-94, N12-98, N14a-10/20, I05h-10).'
          : ehCbenefAtualOutraUf && entrada.trilha === 'ENTRADA_XML'
            ? `Código ${cBenefAtual} pertence à UF de origem (${ufCBenefActualMatch?.[1]}); não se aplica à Tabela 5.2 da UF de destino (${ufDestinoNormCbenef}).`
            : beneficioAplicado
              ? `${beneficioAplicado.fundamentoLegal}${cBenefEfdPr ? ` Registro ${cBenefEfdPr.registro} EFD (COD_INF_ADIC=${cBenefEfdPr.codigo}).` : ''}`
              : cBenefEfdPr
                ? `Tabela 5.2 SEFA/PR e trava preventiva Rejeição 928. Escriturar Registro ${cBenefEfdPr.registro} na EFD ICMS/IPI (COD_INF_ADIC=${cBenefEfdPr.codigo}, VL_INF_ADIC, DESCR_COMPL_AJ).`
                : 'Tabela 5.2 SEFA/PR e trava preventiva Rejeição 928.',
    },
    {
      campo: 'Alíquota ICMS/Interestadual',
      valorAtual: aliqAtualLabel,
      valorRecomendado: aliqRecLabel,
      divergente:
        entrada.aliqIcmsAplicadaPct !== undefined &&
        Math.abs(Number(entrada.aliqIcmsAplicadaPct) - aliqEsperadaVal) > 0.01,
      justificativa: beneficioAplicado && !ehInterestadual && typeof beneficioAplicado.aliquotaEfetivaPct === 'number'
        ? `Carga efetiva ${beneficioAplicado.aliquotaEfetivaPct}% pelo benefício ${beneficioAplicado.codigo} (${beneficioAplicado.fundamentoLegal}).`
        : ehInterestadual
          ? 'Resolução Senado 13/2012 (4% importados) e alíquotas interestaduais.'
          : envolvePrBuilder &&
              dataRef &&
              dataRef < '2024-03-18' &&
              (aliquotasVigentes.icmsInternoBasePrPct === 18 ||
                aliquotasVigentes.icmsInternoBasePrPct === 19)
            ? `Lei PR nº 11.580/1996 — alíquota modal histórica de entrada (${aliquotasVigentes.icmsInternoBasePrPct.toFixed(2).replace('.', ',')}% até 17/03/2024); para cadastro de saída vigente (>= 18/03/2024, Lei PR nº 21.850/2023), aplicar alíquota modal de 19,50%.`
            : 'Lei PR nº 11.580/1996 c/c Lei PR nº 21.850/2023 (vigente desde 18/03/2024: alíquota modal PR 19,50% + FECOP Anexo XII separado).',
    },
    {
      campo: 'CST IBS/CBS',
      valorAtual: cstIbsAtual,
      valorRecomendado: cstIbsRec,
      divergente: ehPeriodoAnteriorReforma
        ? false
        : cstIbsAtual !== '—' && cstIbsRec !== 'A_CONFIRMAR' && cstIbsAtual !== cstIbsRec,
      justificativa: ehPeriodoAnteriorReforma
        ? 'Reforma Tributária (LC 214/2025) não vigente na data do fato gerador anterior a 2026.'
        : 'Tabela oficial CST-IBS/CBS (LC 214/2025).',
    },
    {
      campo: 'cClassTrib',
      valorAtual: cClassAtual,
      valorRecomendado: cClassRec,
      divergente: ehPeriodoAnteriorReforma
        ? false
        : (cClassAtual !== '—' &&
            cClassRec !== 'A_CONFIRMAR' &&
            cClassRec !== 'ANEXO_IX_PENDENTE' &&
            cClassAtual !== cClassRec) ||
          refOut.enquadramentoPendente,
      justificativa: justificativaCClassV4,
    },
  ];

  const playbookConformidade = gerarPlaybookConformidade({
    trilha: entrada.trilha,
    ncmEscrituradoEntrada: ncmEscriturado,
    ncmAtual: ncmAtualLimpo || entrada.ncmAtual,
    ncmRecomendado: ncmRec,
    ocorrencias: ocorrenciasFinais,
    aliquotasVigentes,
    camposComparativos,
    operacaoInterestadual: ehInterestadual,
    cBenefEfdPr,
  });

  const itemMontado: ItemDeParaFiscal = {
    id: entrada.id || `${entrada.trilha}-${entrada.codigoProduto || ncmRec}`,
    trilha: entrada.trilha,
    codigoProduto: entrada.codigoProduto || 'S/COD',
    descricaoProduto: entrada.descricaoProduto,
    ...(ncmEscriturado !== undefined ? { ncmEscrituradoEntrada: ncmEscriturado } : {}),
    ncmAtual: ncmAtualLimpo || entrada.ncmAtual,
    ncmRecomendado: ncmRec,
    severidade: determinarSeveridadeConsolidada(ocorrenciasFinais),
    camposComparativos,
    aliquotasVigentes,
    ocorrencias: ocorrenciasFinais,
    playbookConformidade,
    coberturaTabelasPr: avaliacao.coberturaTabelasPr,
    ...(sugestoesDeterministicas ? { sugestoesDeterministicas } : {}),
    ...(enquadramentoV4 ? { enquadramentoV4 } : {}),
    ...(beneficioAplicado ? { beneficioFiscalAplicado: beneficioAplicado } : {}),
  };

  const regApResolvido = resolverRegApIbsCbsSn({
    regimeTributario: entrada.regimeTributario,
    regApIBSCBSSN: entrada.regApIBSCBSSN,
    modalidadeSimples: entrada.modalidadeSimples,
  });
  const vigenciaItem =
    aliquotasVigentes.reformaTributaria.vigenciaReforma ||
    resolverVigenciaReforma(dataRefBenef, aliquotasVigentes.anoCalendario);

  const violacoesItem = avaliarGuardasCoerenciaItem(itemMontado, {
    ufOrigem: ufOrigemNorm,
    ufDestino: ufDestinoNorm,
    crtEmitente: entrada.crtEmitente,
  });

  if (violacoesItem.length > 0 && itemMontado.severidade === 'CONFORME') {
    itemMontado.severidade = 'BLOQUEANTE';
    itemMontado.ocorrencias = [
      ...itemMontado.ocorrencias,
      {
        codigo: violacoesItem[0].codigo,
        severidade: 'BLOQUEANTE',
        titulo: `Guarda de coerência fiscal (${violacoesItem[0].codigo})`,
        detalhe: violacoesItem[0].detalhe,
        baseLegal: violacoesItem[0].baseLegal,
        impactoEstimado: 'Bloqueio preventivo de marcação CONFORME e de exportação homologada.',
      },
    ];
  }

  itemMontado.espelhoRelatorio = projetarEspelhoItemRelatorio(itemMontado, {
    ufOrigem: ufOrigemNorm,
    ufDestino: ufDestinoNorm,
    crtEmitente: entrada.crtEmitente,
    regApIBSCBSSN: regApResolvido,
    vigenciaReforma: vigenciaItem,
    custoCpc16: entrada.custoCpc16,
    cmvTotal: entrada.cmvTotal,
    cmvUnitario: entrada.cmvUnitario,
    creditosRecuperaveisTotal: entrada.creditosRecuperaveisTotal,
    tributosNaoRecuperaveisTotal: entrada.tributosNaoRecuperaveisTotal,
    violacoesPreCalculadas: violacoesItem,
  });

  return itemMontado;
}

const CODIGOS_OCORRENCIA_XPROD_NCM = new Set([
  'CONFLITO_NATUREZA_PREPARO_NCM',
  'NCM_ENTRADA_DIVERGENTE_NATUREZA',
  'NCM_INVALIDO_SISCOMEX',
  'NCM_INEXISTENTE_TABELA_OFICIAL',
]);

function dec2Num(val: number | undefined): number | undefined {
  if (val === undefined || !Number.isFinite(val)) return undefined;
  return new DecimalHalfEven(val).toDecimalPlaces(2).toNumber();
}

function obterCampoComp(item: ItemDeParaFiscal, nome: string): CampoComparativoDePara | undefined {
  return item.camposComparativos?.find((c) => c.campo === nome);
}

/**
 * Guardas determinísticas de coerência fiscal por item:
 * 1) COLISAO_NCM_CEST
 * 2) CRT_INCOMPATIVEL_CST_CSOSN (respeitando A0-07 na ENTRADA_XML)
 * 3) CFOP_INCOMPATIVEL_SENTIDO_UF
 * 4) XPROD_NCM_DIVERGENTE
 */
export function avaliarGuardasCoerenciaItem(
  item: ItemDeParaFiscal,
  contexto?: {
    ufOrigem?: string;
    ufDestino?: string;
    crtEmitente?: string | number;
  }
): ViolacaoCoerenciaRelatorio[] {
  const violacoes: ViolacaoCoerenciaRelatorio[] = [];
  const cods = new Set((item.ocorrencias || []).map((o) => o.codigo));
  const itemCod = item.codigoProduto || item.id;
  const ncmRef = limparDigitos(item.ncmRecomendado || item.ncmAtual);
  const cestComp = obterCampoComp(item, 'CEST');
  const cestAtual7 = limparDigitos(cestComp?.valorAtual);
  const cestRec7 = limparDigitos(cestComp?.valorRecomendado);
  const cestEfetivo7 = cestRec7.length === 7 ? cestRec7 : cestAtual7.length === 7 ? cestAtual7 : '';

  // 1) COLISAO_NCM_CEST
  const colisaoSegmento =
    cestEfetivo7.length === 7 && ncmRef.length >= 4
      ? detectarColisaoSegmentoCest({
          cest: cestEfetivo7,
          ncm: ncmRef,
          descricao: item.descricaoProduto,
        })
      : { colisao: false as const, motivo: undefined };

  if (
    item.aliquotasVigentes?.cestDivergente === true ||
    cods.has('CEST_SEGMENTO_INCOMPATIVEL_NCM') ||
    cods.has('CEST_XML_DIVERGENTE_ANEXO_IX_PR') ||
    colisaoSegmento.colisao
  ) {
    violacoes.push({
      codigo: 'COLISAO_NCM_CEST',
      severidade: 'BLOQUEANTE',
      itemCodigo: itemCod,
      campo: 'CEST',
      detalhe:
        colisaoSegmento.motivo ||
        `Colisão entre NCM ${ncmRef || '—'} e CEST ${cestEfetivo7 || '—'} (segmento incompatível no Anexo IX/PR).`,
      baseLegal: 'Convênio ICMS nº 142/2018 e Anexo IX do RICMS/PR (Decreto nº 7.871/2017).',
    });
  }

  // 2) CRT_INCOMPATIVEL_CST_CSOSN (respeita A0-07 na ENTRADA_XML)
  const cstComp = obterCampoComp(item, 'CST/CSOSN');
  const cstAtualLimpo = limparDigitos(cstComp?.valorAtual);
  const cstRecLimpo = limparDigitos(cstComp?.valorRecomendado);
  const regimeItem = item.aliquotasVigentes?.regimeTributario || '';
  const ehSimplesItem = ehRegimeSimplesBuilder(regimeItem);
  let crtIncompativel = cods.has('INCOMPATIBILIDADE_CST_CSOSN_REGIME');

  if (!crtIncompativel) {
    if (item.trilha === 'ENTRADA_XML') {
      const crtEmit = contexto?.crtEmitente !== undefined ? String(contexto.crtEmitente).trim() : '';
      if ((crtEmit === '1' || crtEmit === '4') && cstAtualLimpo.length === 2) crtIncompativel = true;
      if ((crtEmit === '2' || crtEmit === '3') && cstAtualLimpo.length === 3) crtIncompativel = true;
      if (cstRecLimpo && ehSimplesItem && cstRecLimpo.length === 2) crtIncompativel = true;
      if (cstRecLimpo && !ehSimplesItem && cstRecLimpo.length === 3) crtIncompativel = true;
    } else {
      const cstCheck = cstRecLimpo || cstAtualLimpo;
      if (cstCheck) {
        if (ehSimplesItem && cstCheck.length === 2) crtIncompativel = true;
        if (!ehSimplesItem && cstCheck.length === 3) crtIncompativel = true;
      }
    }
  }

  if (crtIncompativel) {
    violacoes.push({
      codigo: 'CRT_INCOMPATIVEL_CST_CSOSN',
      severidade: 'BLOQUEANTE',
      itemCodigo: itemCod,
      campo: 'CST/CSOSN',
      detalhe: `Incompatibilidade entre CRT/Regime (${regimeItem || '—'}) e CST/CSOSN (atual: "${cstAtualLimpo || '—'}", recomendado: "${cstRecLimpo || '—'}").`,
      baseLegal: 'LC nº 123/2006 e Ajuste SINIEF nº 07/2005 (Tabela B).',
    });
  }

  // 3) CFOP_INCOMPATIVEL_SENTIDO_UF
  const cfopComp = obterCampoComp(item, 'CFOP');
  const cfopCheck = limparDigitos(cfopComp?.valorRecomendado || cfopComp?.valorAtual);
  let cfopIncompativel = cods.has('INCOMPATIBILIDADE_CFOP_OPERACAO_UF');
  if (!cfopIncompativel && cfopCheck.length === 4) {
    const pref = cfopCheck[0];
    const direcaoRuim =
      item.trilha === 'ENTRADA_XML' ? !['1', '2', '3'].includes(pref) : !['5', '6', '7'].includes(pref);
    const ufO = String(contexto?.ufOrigem || '').trim().toUpperCase();
    const ufD = String(contexto?.ufDestino || '').trim().toUpperCase();
    const ufRuim =
      Boolean(ufO && ufD) &&
      ((ufO === ufD && (pref === '2' || pref === '6')) ||
        (ufO !== ufD && (pref === '1' || pref === '5')));
    if (direcaoRuim || ufRuim) cfopIncompativel = true;
  }

  if (cfopIncompativel) {
    violacoes.push({
      codigo: 'CFOP_INCOMPATIVEL_SENTIDO_UF',
      severidade: 'BLOQUEANTE',
      itemCodigo: itemCod,
      campo: 'CFOP',
      detalhe: `CFOP "${cfopCheck || '—'}" incompatível com sentido (${item.trilha}) ou UFs (${contexto?.ufOrigem || '—'} -> ${contexto?.ufDestino || '—'}).`,
      baseLegal: 'Convênio s/nº de 15/12/1970 (Tabela de CFOP) e Art. 235 do RICMS/PR.',
    });
  }

  // 4) XPROD_NCM_DIVERGENTE
  const temOcorrenciaXprodNcm = (item.ocorrencias || []).some((o) =>
    CODIGOS_OCORRENCIA_XPROD_NCM.has(o.codigo)
  );
  if (temOcorrenciaXprodNcm || ncmRef.length !== 8 || /^0{8}$/.test(ncmRef)) {
    violacoes.push({
      codigo: 'XPROD_NCM_DIVERGENTE',
      severidade: 'BLOQUEANTE',
      itemCodigo: itemCod,
      campo: 'NCM',
      detalhe: `Descrição "${item.descricaoProduto}" diverge da natureza/validade do NCM "${item.ncmAtual || ncmRef || '—'}" (recomendado: "${ncmRef || '—'}").`,
      baseLegal: 'RGI 1 e RGI 6 (IN RFB nº 2.169/2023 — NESH) e Resolução Gecex nº 926/2026.',
    });
  }

  return violacoes;
}

/**
 * Projeta a fonte única (espelho canônico) de um item consumida por CSV, HTML, TXT, JSON, ERP e De-Para.
 */
export function projetarEspelhoItemRelatorio(
  item: ItemDeParaFiscal,
  opcoes?: {
    ufOrigem?: string;
    ufDestino?: string;
    crtEmitente?: string | number;
    regApIBSCBSSN?: RegApIbsCbsSn;
    vigenciaReforma?: VigenciaReformaTributaria;
    custoCpc16?: CustoCpc16Segregado;
    cmvTotal?: number;
    cmvUnitario?: number;
    creditosRecuperaveisTotal?: number;
    tributosNaoRecuperaveisTotal?: number;
    violacoesPreCalculadas?: ViolacaoCoerenciaRelatorio[];
  }
): EspelhoProjecaoItemRelatorio {
  const a = item.aliquotasVigentes;
  const r = a.reformaTributaria;
  const cestComp = obterCampoComp(item, 'CEST');
  const cfopComp = obterCampoComp(item, 'CFOP');
  const cstComp = obterCampoComp(item, 'CST/CSOSN');
  const cbComp = obterCampoComp(item, 'cBenef');
  const ipiComp = obterCampoComp(item, 'CST IPI');
  const pisComp = obterCampoComp(item, 'CST PIS/COFINS');

  const ncmFinal = limparDigitos(item.ncmRecomendado || item.ncmAtual) || item.ncmAtual;
  const cestFinalRaw = limparDigitos(cestComp?.valorRecomendado);
  const cestFinal = cestFinalRaw.length === 7 ? cestFinalRaw : '';
  const cfopFinal =
    cfopComp?.valorRecomendado && cfopComp.valorRecomendado !== '—'
      ? limparDigitos(cfopComp.valorRecomendado) || cfopComp.valorRecomendado
      : '';
  const cstOuCsosnFinal =
    cstComp?.valorRecomendado && cstComp.valorRecomendado !== '—'
      ? limparDigitos(cstComp.valorRecomendado) || cstComp.valorRecomendado
      : '';
  const csosnFinal = cstOuCsosnFinal.length === 3 ? cstOuCsosnFinal : '';
  const cstIcmsFinal = cstOuCsosnFinal.length === 2 ? cstOuCsosnFinal : '';
  const cBenefFinal =
    cbComp?.valorRecomendado && cbComp.valorRecomendado !== '—'
      ? cbComp.valorRecomendado
      : 'SEM_CBENEF';
  const cstIpiFinal =
    ipiComp?.valorRecomendado && ipiComp.valorRecomendado !== '—'
      ? limparDigitos(ipiComp.valorRecomendado)
      : '';
  const cstPisFinal =
    pisComp?.valorRecomendado && pisComp.valorRecomendado !== '—'
      ? limparDigitos(pisComp.valorRecomendado)
      : a.pisCofinsOuSimples.cstPisCofins || '';
  const cstIbsCbsFinal = r.cstIbsCbs || (r.enquadramentoPendente ? 'A_CONFIRMAR' : '');
  const cClassTribFinal = r.cClassTrib
    ? r.cClassTrib
    : r.requerConferenciaAnexoIX
      ? 'ANEXO_IX_PENDENTE'
      : 'A_CONFIRMAR';

  const violacoes =
    opcoes?.violacoesPreCalculadas ??
    avaliarGuardasCoerenciaItem(item, {
      ufOrigem: opcoes?.ufOrigem,
      ufDestino: opcoes?.ufDestino,
      crtEmitente: opcoes?.crtEmitente,
    });

  const custo = opcoes?.custoCpc16;
  const cmvTotal =
    opcoes?.cmvTotal !== undefined
      ? dec2Num(opcoes.cmvTotal)
      : custo
        ? dec2Num(custo.cmvLiquidoTotal)
        : item.espelhoRelatorio?.cmvTotal;
  const cmvUnitario =
    opcoes?.cmvUnitario !== undefined
      ? dec2Num(opcoes.cmvUnitario)
      : custo
        ? dec2Num(custo.cmvLiquidoUnitario)
        : item.espelhoRelatorio?.cmvUnitario;
  const tributosNaoRecup =
    opcoes?.tributosNaoRecuperaveisTotal !== undefined
      ? dec2Num(opcoes.tributosNaoRecuperaveisTotal)
      : custo
        ? dec2Num(custo.tributosNaoRecuperaveis.total)
        : item.espelhoRelatorio?.tributosNaoRecuperaveisTotal;
  const creditosRecup =
    opcoes?.creditosRecuperaveisTotal !== undefined
      ? dec2Num(opcoes.creditosRecuperaveisTotal)
      : custo
        ? dec2Num(custo.creditosRecuperaveis.total)
        : item.espelhoRelatorio?.creditosRecuperaveisTotal;
  const creditosDetalhe = custo
    ? {
        icms: dec2Num(custo.creditosRecuperaveis.icmsTotal) ?? 0,
        pisCofins: dec2Num(custo.creditosRecuperaveis.pisCofinsTotal) ?? 0,
        ipi: dec2Num(custo.creditosRecuperaveis.ipi) ?? 0,
        ibs: dec2Num(custo.creditosRecuperaveis.ibs) ?? 0,
        cbs: dec2Num(custo.creditosRecuperaveis.cbs) ?? 0,
        total: dec2Num(custo.creditosRecuperaveis.total) ?? 0,
      }
    : item.espelhoRelatorio?.creditosRecuperaveisDetalhe;

  const regApFinal =
    opcoes?.regApIBSCBSSN ??
    item.espelhoRelatorio?.regApIBSCBSSN ??
    resolverRegApIbsCbsSn({ regimeTributario: a.regimeTributario });
  const vigenciaFinal =
    opcoes?.vigenciaReforma ??
    r.vigenciaReforma ??
    item.espelhoRelatorio?.vigenciaReforma ??
    resolverVigenciaReforma(undefined, a.anoCalendario);

  const ufOrigemEsp = opcoes?.ufOrigem || item.espelhoRelatorio?.ufOrigem;
  const ufDestinoEsp = opcoes?.ufDestino || item.espelhoRelatorio?.ufDestino;

  return {
    id: item.id,
    codigoProduto: item.codigoProduto,
    xProd: item.descricaoProduto,
    trilha: item.trilha,
    severidade: violacoes.length > 0 && item.severidade === 'CONFORME' ? 'BLOQUEANTE' : item.severidade,
    ...(ufOrigemEsp ? { ufOrigem: ufOrigemEsp } : {}),
    ...(ufDestinoEsp ? { ufDestino: ufDestinoEsp } : {}),
    ...(item.ncmEscrituradoEntrada !== undefined ? { ncmEntrada: item.ncmEscrituradoEntrada } : {}),
    ncm: ncmFinal,
    cest: cestFinal,
    cfop: cfopFinal,
    cstOuCsosn: cstOuCsosnFinal,
    csosn: csosnFinal,
    cstIcms: cstIcmsFinal,
    cBenef: cBenefFinal,
    cstIpi: cstIpiFinal,
    cstPisCofins: cstPisFinal,
    cstIbsCbs: cstIbsCbsFinal,
    cClassTrib: cClassTribFinal,
    aliqIcmsBasePrPct: a.icmsInternoBasePrPct,
    fecopPrPct: a.fecopPct,
    aliqIcmsTotalPrPct: a.icmsTotalPrPct,
    ...(a.marcacaoFecopErp ? { marcacaoFecopErp: a.marcacaoFecopErp } : {}),
    aliqCbsPct: r.aliqCbsPct,
    aliqIbsPct: r.aliqIbsPct,
    aliqIsPct: r.aliqIsPct,
    sujeitoIs: r.sujeitoIs,
    vigenciaReforma: vigenciaFinal,
    regApIBSCBSSN: regApFinal,
    ...(cmvTotal !== undefined ? { cmvTotal } : {}),
    ...(cmvUnitario !== undefined ? { cmvUnitario } : {}),
    ...(tributosNaoRecup !== undefined ? { tributosNaoRecuperaveisTotal: tributosNaoRecup } : {}),
    ...(creditosRecup !== undefined ? { creditosRecuperaveisTotal: creditosRecup } : {}),
    ...(creditosDetalhe ? { creditosRecuperaveisDetalhe: creditosDetalhe } : {}),
    coerente: violacoes.length === 0,
    violacoesCoerencia: violacoes,
  };
}

/**
 * Avalia guardas de coerência em todo o relatório (inclui anti-spoofing de CONFORME e reconciliação CPC 16).
 */
export function avaliarGuardasCoerenciaRelatorio(
  relatorio: Pick<RelatorioDeParaConsolidado, 'itens' | 'operacao'>,
  opcoes?: {
    custosCpc16?: RelatorioCustoEntradaConsolidado | null;
    totaisCpc16Informados?: TotaisCpc16GenericosInformados | null;
  }
): ResultadoGuardaCoerenciaRelatorio {
  const violacoes: ViolacaoCoerenciaRelatorio[] = [];
  const ufO = relatorio.operacao?.ufOrigem;
  const ufD = relatorio.operacao?.ufDestino;

  for (const it of relatorio.itens || []) {
    const vItem = avaliarGuardasCoerenciaItem(it, {
      ufOrigem: it.espelhoRelatorio?.ufOrigem || ufO,
      ufDestino: it.espelhoRelatorio?.ufDestino || ufD,
    });
    for (const v of vItem) violacoes.push(v);

    if (it.severidade === 'CONFORME' && vItem.length > 0) {
      violacoes.push({
        codigo: 'MARCACAO_CONFORME_INVALIDA',
        severidade: 'BLOQUEANTE',
        itemCodigo: it.codigoProduto || it.id,
        campo: 'severidade',
        detalhe: `Item "${it.codigoProduto}" marcado como CONFORME apesar de ${vItem.length} violação(ões) ativa(s) (${vItem.map((x) => x.codigo).join(', ')}).`,
        baseLegal: 'Governança determinística de relatórios — vedação de falso CONFORME.',
      });
    }
  }

  if (opcoes?.custosCpc16) {
    const valCpc = validarCoerenciaTotaisCpc16(opcoes.custosCpc16);
    for (const div of valCpc.divergencias) {
      violacoes.push({
        codigo: 'DIVERGENCIA_TOTAIS_CPC16',
        severidade: 'BLOQUEANTE',
        campo: div.campo,
        detalhe: div.detalhe,
        baseLegal: 'CPC 16 (R1), Item 11 — reconciliação exata em centavos (DecimalHalfEven).',
      });
    }
  } else if (opcoes?.totaisCpc16Informados) {
    const itensEsp = (relatorio.itens || []).map((it) => ({
      cmvTotal: it.espelhoRelatorio?.cmvTotal ?? 0,
      creditosRecuperaveisTotal: it.espelhoRelatorio?.creditosRecuperaveisTotal ?? 0,
      tributosNaoRecuperaveisTotal: it.espelhoRelatorio?.tributosNaoRecuperaveisTotal ?? 0,
    }));
    const valGen = validarCoerenciaTotaisCpc16Generico({
      itens: itensEsp,
      totaisInformados: opcoes.totaisCpc16Informados,
    });
    for (const div of valGen.divergencias) {
      violacoes.push({
        codigo: 'DIVERGENCIA_TOTAIS_CPC16',
        severidade: 'BLOQUEANTE',
        campo: div.campo,
        detalhe: div.detalhe,
        baseLegal: 'CPC 16 (R1), Item 11 — reconciliação exata em centavos (DecimalHalfEven).',
      });
    }
  }

  return {
    coerente: violacoes.length === 0,
    bloqueiaConforme: violacoes.length > 0,
    bloqueiaExportacao: violacoes.length > 0,
    violacoes,
  };
}

/**
 * Projeta o espelho consolidado completo consumido por CSV, HTML, TXT, JSON, ERP e De-Para.
 */
export function projetarEspelhoRelatorioConsolidado(
  relatorio: RelatorioDeParaConsolidado,
  opcoes?: {
    custosCpc16?: RelatorioCustoEntradaConsolidado | null;
    totaisCpc16Informados?: TotaisCpc16GenericosInformados | null;
  }
): EspelhoProjecaoRelatorioConsolidado {
  const contextoTemporal = normalizarContextoTemporalRegime({
    empresaId: relatorio.contextoTemporal?.empresaId ?? relatorio.operacao?.empresaId,
    regimeTributario:
      relatorio.contextoTemporal?.regimeTributario ?? relatorio.operacao?.regimeTributario,
    regApIBSCBSSN:
      relatorio.contextoTemporal?.regApIBSCBSSN ?? relatorio.operacao?.regApIBSCBSSN,
    dataFatoGerador:
      relatorio.contextoTemporal?.dataFatoGerador ?? relatorio.operacao?.dataFatoGerador,
    vigencia: relatorio.contextoTemporal?.vigencia ?? relatorio.operacao?.vigencia,
    anoCalendario: relatorio.operacao?.anoCalendario,
    snapshotSha256:
      relatorio.contextoTemporal?.snapshotSha256 ??
      relatorio.rastreabilidadeSnapshot?.snapshotSha256,
  });

  const coerencia = avaliarGuardasCoerenciaRelatorio(relatorio, opcoes);

  const itens = (relatorio.itens || []).map((it) =>
    projetarEspelhoItemRelatorio(it, {
      ufOrigem: it.espelhoRelatorio?.ufOrigem || relatorio.operacao?.ufOrigem,
      ufDestino: it.espelhoRelatorio?.ufDestino || relatorio.operacao?.ufDestino,
      regApIBSCBSSN: contextoTemporal.regApIBSCBSSN,
      vigenciaReforma: contextoTemporal.vigencia,
    })
  );

  const temCustosItens = itens.some(
    (it) =>
      it.cmvTotal !== undefined ||
      it.creditosRecuperaveisTotal !== undefined ||
      it.tributosNaoRecuperaveisTotal !== undefined
  );
  const temDivCpc = coerencia.violacoes.some((v) => v.codigo === 'DIVERGENCIA_TOTAIS_CPC16');
  const totaisCpc16 = opcoes?.custosCpc16
    ? {
        cmvTotal: opcoes.custosCpc16.custoTotalRealConsolidado,
        creditosRecuperaveisTotal: opcoes.custosCpc16.impostosRecuperaveisTotais,
        tributosNaoRecuperaveisTotal: opcoes.custosCpc16.tributosNaoRecuperaveisTotais,
        coerente: !temDivCpc,
      }
    : temCustosItens
      ? {
          cmvTotal: itens
            .reduce((acc, it) => acc.plus(it.cmvTotal ?? 0), new DecimalHalfEven(0))
            .toDecimalPlaces(2)
            .toNumber(),
          creditosRecuperaveisTotal: itens
            .reduce((acc, it) => acc.plus(it.creditosRecuperaveisTotal ?? 0), new DecimalHalfEven(0))
            .toDecimalPlaces(2)
            .toNumber(),
          tributosNaoRecuperaveisTotal: itens
            .reduce((acc, it) => acc.plus(it.tributosNaoRecuperaveisTotal ?? 0), new DecimalHalfEven(0))
            .toDecimalPlaces(2)
            .toNumber(),
          coerente: !temDivCpc,
        }
      : undefined;

  return {
    versaoProjecao: '2.0.0',
    contextoTemporal,
    ...(totaisCpc16 ? { totaisCpc16 } : {}),
    coerencia,
    itens,
  };
}

export function consolidarRelatorioDePara(
  itens: ItemDeParaFiscal[],
  metadados: MetadadosConsolidacaoDePara
): RelatorioDeParaConsolidado {
  const ufOrigemNorm = String(metadados.operacao.ufOrigem || 'PR').toUpperCase();
  const ufDestinoNorm = String(metadados.operacao.ufDestino || 'PR').toUpperCase();

  const traceBase = resolverRastreabilidadeSnapshot(metadados.rastreabilidadeSnapshot);
  const rastreabilidadeSnapshot: RelatorioDeParaConsolidado['rastreabilidadeSnapshot'] = {
    ...traceBase,
    ...(metadados.rastreabilidadeSnapshot?.metaVersao !== undefined
      ? { metaVersao: metadados.rastreabilidadeSnapshot.metaVersao }
      : {}),
    ...(metadados.rastreabilidadeSnapshot?.rtcMode
      ? { rtcMode: metadados.rastreabilidadeSnapshot.rtcMode }
      : { rtcMode: traceBase.mode }),
  };

  const contextoTemporal = normalizarContextoTemporalRegime({
    empresaId: metadados.operacao.empresaId,
    regimeTributario: metadados.operacao.regimeTributario,
    regApIBSCBSSN: metadados.operacao.regApIBSCBSSN,
    dataFatoGerador: metadados.operacao.dataFatoGerador,
    vigencia: metadados.operacao.vigencia,
    anoCalendario: metadados.operacao.anoCalendario,
    snapshotSha256: rastreabilidadeSnapshot.snapshotSha256,
  });

  // Garantia final: nenhum item com violação de coerência sai como CONFORME
  const itensSaneados = itens.map((it) => {
    const ufOItem = it.espelhoRelatorio?.ufOrigem || ufOrigemNorm;
    const ufDItem = it.espelhoRelatorio?.ufDestino || ufDestinoNorm;
    const vItem = avaliarGuardasCoerenciaItem(it, {
      ufOrigem: ufOItem,
      ufDestino: ufDItem,
    });
    const severidadeFinal =
      vItem.length > 0 && it.severidade === 'CONFORME' ? 'BLOQUEANTE' : it.severidade;
    const esp = projetarEspelhoItemRelatorio(
      { ...it, severidade: severidadeFinal },
      {
        ufOrigem: ufOItem,
        ufDestino: ufDItem,
        regApIBSCBSSN: contextoTemporal.regApIBSCBSSN,
        vigenciaReforma: contextoTemporal.vigencia,
        violacoesPreCalculadas: vItem,
      }
    );
    return {
      ...it,
      severidade: severidadeFinal,
      espelhoRelatorio: esp,
    };
  });

  const baseKpis = calcularResumoKpisDePara(itensSaneados);
  const total = baseKpis.totalItens;
  const percentualConformidade =
    total > 0 ? Math.round((baseKpis.conformes / total) * 10000) / 100 : 0;

  const relBase: RelatorioDeParaConsolidado = {
    versaoContrato: '1.0.0',
    geradoEm: metadados.geradoEm || new Date().toISOString(),
    trilha: metadados.trilha,
    operacao: {
      ...metadados.operacao,
      ...(contextoTemporal.empresaId ? { empresaId: contextoTemporal.empresaId } : {}),
      regApIBSCBSSN: contextoTemporal.regApIBSCBSSN,
      vigencia: contextoTemporal.vigencia,
      ufOrigem: ufOrigemNorm,
      ufDestino: ufDestinoNorm,
    },
    rastreabilidadeSnapshot,
    contextoTemporal,
    resumoKpis: {
      ...baseKpis,
      total,
      conforme: baseKpis.conformes,
      bloqueante: baseKpis.bloqueantes,
      alerta: baseKpis.alertas,
      pendenciaCobertura: baseKpis.pendenciasCobertura,
      percentualConformidade,
    },
    itens: itensSaneados,
  };

  const espelhoRelatorio = projetarEspelhoRelatorioConsolidado(relBase, {
    custosCpc16: metadados.custosCpc16,
    totaisCpc16Informados: metadados.totaisCpc16Informados,
  });

  return {
    ...relBase,
    coerencia: espelhoRelatorio.coerencia,
    espelhoRelatorio,
  };
}
