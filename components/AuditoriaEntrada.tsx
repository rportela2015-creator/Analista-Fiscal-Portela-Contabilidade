'use client';

import React, { useState } from 'react';
import { ehSimplesNacionalRegime, sanitizarCfopEntradaContraDevolucaoIndevida } from '@/lib/cfop-resolver';
import type {
  ExtractedInvoiceData,
  ExtractedItem,
  MotorAuditoria,
  ContextoAdquirente,
  DocumentoContexto,
  AuditRequestPayload,
} from '@/lib/extrator-nfe-types';
import {
  montarAuditRequestPayload,
  converterItemExtracaoParaPrecificacao,
  converterItemExtracaoParaParametrizacao,
} from '@/lib/extrator-nfe-types';
import TabelaItensExtracao from './TabelaItensExtracao';
import AuditoriaUploadPanel from './auditoria/AuditoriaUploadPanel';
import AuditoriaDifalResumoCard from './auditoria/AuditoriaDifalResumoCard';
import DemonstrativoIncidenciasCard from './auditoria/DemonstrativoIncidenciasCard';
import GuiaRecolhimentoPrDrawer from './auditoria/GuiaRecolhimentoPrDrawer';
import AuditoriaBarraExportacao from './auditoria/AuditoriaBarraExportacao';
import PainelEnquadramentoV4Card, {
  PORTELA_DECISAO_V4_PARAMETRIZAR_KEY,
  type ContextoDecisaoV4Parametrizacao,
} from './auditoria/PainelEnquadramentoV4Card';
import {
  calcularCustoItemCPC16,
  consolidarCustosEntradaCPC16,
  RelatorioCustoEntradaConsolidado,
} from '@/lib/custos';
import { RegimeTributario, DestinacaoMercadoria, loadMarcoLegal, type MarcoLegal } from '@/lib/marco-legal';
import { loadDataset, type Dataset } from '@/lib/data';
import {
  DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
  aplicarSaneamentoNcmNoItem,
  resolverRastreabilidadeSnapshot,
} from '@/lib/fiscal/saneamento-ncm';
import {
  auditarDifalCompletoEntradaPR,
  consolidarMultiplasNotasDifalPR,
  type ItemDemonstrativoDifalPR,
  type DemonstrativoConsolidadoDifalPR,
} from '@/lib/fiscal/difal-pr';
import { montarDemonstrativoIncidenciasEntrada } from '@/lib/fiscal/demonstrativo-incidencias-entrada';
import type {
  DemonstrativoIncidenciasNfe,
  GuiaRecolhimentoConsolidada,
} from '@/lib/types/demonstrativo-incidencias';
import { obterFontesNormativasPorAba } from '@/lib/fiscal/fontes-normativas';
import { detectarAlertasOperacionaisInfCpl } from '@/lib/fiscal/operacao-casada-custos';
import { DecimalHalfEven } from '@/lib/math/decimal-fiscal';
import type { DivergenciaCnpjDestinatario } from '@/lib/types/de-para-fiscal';
import type { ResumoDifalNfeEntrada } from '@/lib/types/motor-tributario';
import { useEmpresaAtiva } from '@/lib/hooks/useEmpresaAtiva';
import type { ResultadoOrquestracaoNfe } from '@/lib/engine/orquestrador-fiscal';
import type { StatusExtincaoDebitoFornecedor } from '@/lib/fiscal/credito-tributario';
import { detectarTipoXmlFiscal } from '@/lib/extrator-nfse';
import type { ResultadoAuditoriaNfse } from '@/lib/extrator-nfse-types';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import {
  extrairDadosXmlCte,
  type ExtractedCteData,
} from '@/lib/fiscal/extrator-cte';
import {
  resolverContextoEmpresaNaData,
  construirNotaFiscalAuditadaSessao,
  converterAuditadoParaPrecificacao,
  converterAuditadoParaParametrizacao,
  type ItemFiscalAuditado,
  type NotaFiscalAuditadaSessao,
} from '@/lib/types/item-fiscal-auditado';
import {
  fromAuditoriaEntrada,
  type ItemDeParaFiscal,
  type OpcaoIbsCbsSugerida,
  type RelatorioDeParaConsolidado,
  type SugestaoClassificacaoCandidato,
} from '@/lib/fiscal/de-para';
import { buscarDecisaoPersistida } from '@/lib/fiscal/de-para/adaptadores';
import { normalizarDestinacaoParaCfopEntrada } from '@/lib/cfop-resolver';
import { resolverSentidoDocumento } from '@/lib/fiscal/sentido-documento';
import { useCatalogoSaneamento } from '@/lib/hooks/useCatalogoSaneamento';
import { gerarChaveProdutoSaneamento, type DecisaoSaneamentoProduto } from '@/lib/types/persistencia-fiscal';
import PainelDeParaFiscal, {
  type ErroExportacaoDePara,
  type FormatoExportacaoDePara,
  type ParametrosGranularesConfirmados,
} from './relatorios/PainelDeParaFiscal';
import {
  KpiStrip,
  StickyActionBar,
  ProgressiveSection,
  LegalCitationBlock,
  ExportMenuDropdown,
  FiscalTooltip,
  type KpiItemData,
} from '@/components/ui';

/* =========================================================================
 * CONTRATOS DE TIPOS PARA A ETAPA 2 (M2 ↔ M3)
 * ========================================================================= */

export type {
  MotorAuditoria,
  ContextoAdquirente,
  DocumentoContexto,
  AuditRequestPayload,
};

export { montarAuditRequestPayload };

function formatarBrl(val?: number): string {
  if (val === undefined || val === null || isNaN(val)) return 'R$ 0,00';
  return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function aplicarAcertosESaneamentoNaSessao(
  sessaoBase: NotaFiscalAuditadaSessao,
  params: {
    overrides?: Record<number, { ncmSaneado: string; justificativaPericial: string; aplicadoEmIso: string }>;
    acertos?: Record<string, DecisaoSaneamentoProduto>;
    ds: Dataset | null;
    marco: MarcoLegal | null;
  }
): NotaFiscalAuditadaSessao {
  const temOverrides = params.overrides && Object.keys(params.overrides).length > 0;
  const temPersistidos = params.acertos && Object.keys(params.acertos).length > 0;
  if (!temOverrides && !temPersistidos) return sessaoBase;

  return {
    ...sessaoBase,
    itens: sessaoBase.itens.map((aud) => {
      const ov = params.overrides?.[aud.nItem];
      if (ov) {
        return aplicarSaneamentoNcmNoItem(aud, {
          ncmSaneado: ov.ncmSaneado,
          justificativaPericial: ov.justificativaPericial,
          ds: params.ds,
          marco: params.marco,
          agoraIso: ov.aplicadoEmIso,
        });
      }
      const persistido = buscarDecisaoPersistida(params.acertos, {
        codigoProduto: aud.cProd || `ITEM-${aud.nItem}`,
        ncmOriginal: aud.ncmEscrituradoEntrada || aud.ncm,
        descricao: aud.xProd,
      });
      if (!persistido) return aud;
      return aplicarSaneamentoNcmNoItem(aud, {
        ncmSaneado: persistido.ncmSaneadoSaida,
        justificativaPericial:
          persistido.justificativaLegal ||
          'Saneamento carregado do Catálogo Persistente de Saneamento.',
        ds: params.ds,
        marco: params.marco,
        agoraIso: persistido.confirmadoEm,
      });
    }),
  };
}

/**
 * Adaptador puro para compatibilidade entre a resposta pericial e o componente ParametrizacaoERP
 */
function limparDigitosCnpj(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function ehSimplesCrt1SemHibrido(regime?: string | null): boolean {
  const r = String(regime ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (r.includes('hibrid') || r.includes('sublimite')) return false;
  return ehSimplesNacionalRegime(regime || '');
}

function resolverAliqIbsCbsEntrada(regime?: string | null, anoRef = 2026): { ibs: string; cbs: string } {
  if (anoRef === 2026 && ehSimplesCrt1SemHibrido(regime)) {
    return { ibs: '0%', cbs: '0%' };
  }
  if (anoRef >= 2027) {
    return { ibs: '0,1%', cbs: '10,4%' };
  }
  return { ibs: '0,1%', cbs: '0,9%' };
}

export function detectarDivergenciaCnpjDestinatario(params: {
  empresaAtiva?: { cnpj?: string | null; razaoSocial?: string | null; nomeFantasia?: string | null } | null;
  destinatarioXml?: { cnpj?: string | null; cpf?: string | null; nome?: string | null } | null;
  regime?: string | null;
}): DivergenciaCnpjDestinatario | undefined {
  const cnpjAtiva = limparDigitosCnpj(params.empresaAtiva?.cnpj);
  const cnpjXml = limparDigitosCnpj(params.destinatarioXml?.cnpj || params.destinatarioXml?.cpf);
  if (cnpjAtiva.length < 11 || cnpjXml.length < 11 || cnpjAtiva === cnpjXml) {
    return undefined;
  }
  const razaoXml = params.destinatarioXml?.nome || undefined;
  const razaoAtiva = params.empresaAtiva?.razaoSocial || params.empresaAtiva?.nomeFantasia || undefined;
  return {
    cnpjDestinatarioXml: cnpjXml,
    ...(razaoXml ? { razaoSocialDestinatarioXml: razaoXml } : {}),
    cnpjEmpresaAtiva: cnpjAtiva,
    ...(razaoAtiva ? { razaoSocialEmpresaAtiva: razaoAtiva } : {}),
    ...(params.regime ? { regimeSimulado: params.regime } : {}),
    mensagem:
      'O destinatário real do XML foi preservado no cabeçalho do documento. O regime tributário simulado provém da empresa ativa selecionada no topo.',
  };
}

export function adaptAuditResultForERP(
  result: any,
  invoice: ExtractedInvoiceData,
  motor: string,
  regime: string,
  finalidade: string,
  anoCalendarioFallback = 2026
) {
  return {
    statusGlobal: result.statusGlobal || 'Regular',
    motor: result.motorUtilizado || (motor === 'ollama' ? 'Ollama Local (RX 580)' : 'Gemini Cloud (Google AI)'),
    parecerTecnicoXml: result.parecerTecnicoGeral || result.parecerTecnicoXml || 'Parecer técnico disponível.',
    parecerConformidade: result.parecerConformidadeCreditos || result.parecerConformidade || 'Parecer de conformidade disponível.',
    regime,
    finalidade,
    nfe: {
      emitente: {
        xNome: invoice.emitente?.nome,
        CNPJ: invoice.emitente?.cnpj,
        IE: invoice.emitente?.ie || 'ISENTO',
        enderEmit: { UF: invoice.emitente?.uf },
      },
      destinatario: {
        xNome: invoice.destinatario?.nome,
        CNPJ: invoice.destinatario?.cnpj,
        CPF: invoice.destinatario?.cpf,
        enderDest: { UF: invoice.destinatario?.uf },
      },
    },
    itens: (result.itens || []).map((it: any) => {
      const orig: any = (invoice.itens || []).find(
        (x: any) => x.index === it.index || (it.cProd && x.cProd === it.cProd)
      );
      const cestResolvido =
        it.cest ||
        (typeof it.ncm === 'object' ? it.ncm.cest : undefined) ||
        orig?.cestDeclaradoXml ||
        orig?.cest;
      const cestDeclaradoXml = it.cestDeclaradoXml || orig?.cestDeclaradoXml;
      const cfopCand = it.cfop?.entradaSugerido || it.cfopEntrada || '1102';
      const cfopSaidaOrig = orig?.cfop || (typeof it.cfop === 'object' ? it.cfop?.saidaFornecedor : undefined);
      const finNFeOrig = (invoice as any)?.identificacao?.finNFe ?? (invoice as any)?.finNFe ?? (invoice as any)?.ide?.finNFe;
      const natOpOrig = (invoice as any)?.identificacao?.naturezaOperacao ?? (invoice as any)?.naturezaOperacao;
      const cfopEntradaSan =
        sanitizarCfopEntradaContraDevolucaoIndevida({
          cfopEntradaCandidato: cfopCand,
          cfopEmitente: cfopSaidaOrig || (String(cfopCand).startsWith('2') ? '6102' : '5102'),
          destinacao: finalidade,
          finNFe: finNFeOrig,
          naturezaOperacao: natOpOrig,
        }) ?? cfopCand;
      const ehSn = ehSimplesCrt1SemHibrido(regime);
      const cstPisFinal = ehSn
        ? '49'
        : (it.pisCofins?.cstPisCofinsEntradaSugerido || it.cstPisCofinsEntrada || '50');
      return {
        ...it,
        cProd: it.cProd,
        xProd: it.xProd,
        ncm: typeof it.ncm === 'object' ? (it.ncm.auditado || it.ncm.declarado) : it.ncm,
        cest: cestResolvido,
        ...(cestDeclaradoXml ? { cestDeclaradoXml } : {}),
        ...(typeof it.cfop === 'object' && it.cfop
          ? { cfop: { ...it.cfop, entradaSugerido: cfopEntradaSan } }
          : {}),
        ...(typeof it.pisCofins === 'object' && it.pisCofins
          ? {
              pisCofins: {
                ...it.pisCofins,
                cstPisCofinsEntradaSugerido: cstPisFinal,
                ...(ehSn ? { permiteCredito: false } : {}),
              },
            }
          : {}),
        cfopEntrada: cfopEntradaSan,
        cstIcmsEntrada: it.icms?.cstIcmsEntradaSugerido || it.cstIcmsEntrada || '00',
        aliqIcms: it.icms?.aliqIcmsCredito || it.aliqIcms || '18%',
        permiteCredito: it.icms?.permiteCredito ?? it.permiteCredito ?? true,
        cstPisCofinsEntrada: cstPisFinal,
        aliqPis: it.aliqPis || (ehSn ? '0%' : '1.65%'),
        aliqCofins: it.aliqCofins || (ehSn ? '0%' : '7.6%'),
        cClassTrib: it.reforma?.cClassTrib || it.cClassTrib || '',
        aliqIbsTransitorio:
          it.reforma?.aliqIbsTeste2026 ||
          it.aliqIbsTransitorio ||
          resolverAliqIbsCbsEntrada(
            regime,
            Number(String(invoice.identificacao?.dataEmissao || '').slice(0, 4)) || anoCalendarioFallback
          ).ibs,
        aliqCbsTransitorio:
          it.reforma?.aliqCbsTeste2026 ||
          it.aliqCbsTransitorio ||
          resolverAliqIbsCbsEntrada(
            regime,
            Number(String(invoice.identificacao?.dataEmissao || '').slice(0, 4)) || anoCalendarioFallback
          ).cbs,
        regimeEspecial: it.reforma?.regimeEspecial || it.regimeEspecial || 'Regime Regular (Padrão)',
        instrucaoCadastro: it.instrucaoCadastroERP || it.instrucaoCadastro || 'Instrução de parametrização fiscal',
      };
    }),
  };
}

/**
 * Monta o payload de exportação do Laudo Pericial (HTML/TXT) suportando tanto
 * auditoria IA quanto Orquestração DAG determinística (mesmo quando `auditResult` é null).
 */
export function montarPayloadRelatorioAuditoria(params: {
  auditResult: any | null;
  resultadoOrquestracao: any | null;
  extractedInvoice: ExtractedInvoiceData | null;
  notaAuditadaSessao: NotaFiscalAuditadaSessao | null;
  apuracaoDifalNota: { itensDiagnostico?: Record<string, any>; resumoDifalNota?: ResumoDifalNfeEntrada | any } | null;
  demonstrativoDifalPR?: DemonstrativoConsolidadoDifalPR | null;
  demonstrativoIncidencias?: DemonstrativoIncidenciasNfe | null;
  dataEntradaFisicaPR?: string;
  parametrosEntradaPr?: Record<string, unknown>;
  destinacaoPorItem: Record<string | number, any>;
  destinacaoPadrao: string;
  regime: string;
  finalidade: string;
  datasetSaneamento: any | null;
  format: 'html' | 'txt' | 'csv';
  permitirSimulacaoHardcoded?: boolean;
  anoCalendarioFallback?: number;
  empresaAtiva?: {
    id?: string | null;
    cnpj?: string | null;
    razaoSocial?: string | null;
    nomeFantasia?: string | null;
    uf?: string | null;
    regime?: string | null;
    regimeTributario?: string | null;
  } | null;
  divergenciaCnpjDestinatario?: DivergenciaCnpjDestinatario;
}) {
  const {
    auditResult,
    resultadoOrquestracao,
    extractedInvoice,
    notaAuditadaSessao,
    apuracaoDifalNota,
    demonstrativoDifalPR,
    demonstrativoIncidencias,
    dataEntradaFisicaPR,
    parametrosEntradaPr,
    destinacaoPorItem,
    destinacaoPadrao,
    regime,
    finalidade,
    datasetSaneamento,
    format,
    permitirSimulacaoHardcoded,
    anoCalendarioFallback = 2026,
    empresaAtiva,
    divergenciaCnpjDestinatario: divCnpjProp,
  } = params;

  if (!auditResult && !resultadoOrquestracao && !extractedInvoice) {
    return null;
  }

  const anoNotaRef =
    Number(
      String(
        extractedInvoice?.identificacao?.dataEmissao ||
          demonstrativoDifalPR?.dataEmissao ||
          ''
      ).slice(0, 4)
    ) || anoCalendarioFallback;
  const aliqIbsCbsPadrao = resolverAliqIbsCbsEntrada(regime, anoNotaRef);
  const divergenciaCnpjFinal =
    divCnpjProp ||
    detectarDivergenciaCnpjDestinatario({
      empresaAtiva,
      destinatarioXml: extractedInvoice?.destinatario,
      regime,
    });
  const alertasOperacionaisXmlPayload = detectarAlertasOperacionaisInfCpl(
    extractedInvoice?.infCpl,
    extractedInvoice?.infAdFisco,
    {
      ufEmitente: extractedInvoice?.emitente?.uf,
      ufDestino: extractedInvoice?.destinatario?.uf,
      temStEntradaPr:
        Number(
          demonstrativoDifalPR?.somatorio?.totalIcmsStEntrada ??
            apuracaoDifalNota?.resumoDifalNota?.totalIcmsStEntrada ??
            0
        ) > 0,
    }
  );

  const baseAudit = auditResult
    ? auditResult
    : {
        statusGlobal: resultadoOrquestracao?.parecerConsolidado?.statusGlobal || 'Regular',
        motor: 'Orquestrador Determinístico DAG',
        parecerTecnicoXml:
          resultadoOrquestracao?.parecerConsolidado?.resumoExecutivo ||
          'Auditoria executada pelo Orquestrador Determinístico DAG (EFD/CPC 16/SEFA-PR).',
        parecerConformidade:
          (resultadoOrquestracao?.etapas?.dePara?.alertas || []).join(' | ') ||
          'Conformidade tributária e segregação de créditos verificadas deterministicamente.',
        regime,
        finalidade,
        nfe: {
          emitente: {
            xNome: extractedInvoice?.emitente?.nome || notaAuditadaSessao?.emitenteNome,
            CNPJ: extractedInvoice?.emitente?.cnpj || notaAuditadaSessao?.emitenteCnpj,
            IE: extractedInvoice?.emitente?.ie || 'ISENTO',
            enderEmit: { UF: extractedInvoice?.emitente?.uf || notaAuditadaSessao?.ufOrigem },
          },
          destinatario: {
            xNome: extractedInvoice?.destinatario?.nome,
            CNPJ: extractedInvoice?.destinatario?.cnpj,
            CPF: extractedInvoice?.destinatario?.cpf,
            enderDest: { UF: extractedInvoice?.destinatario?.uf || notaAuditadaSessao?.ufDestino },
          },
        },
        itens:
          notaAuditadaSessao && notaAuditadaSessao.itens.length > 0
            ? notaAuditadaSessao.itens.map((aud) => ({
                index: aud.nItem,
                cProd: aud.cProd,
                xProd: aud.xProd,
                infAdProd: aud.rawItem?.infAdProd,
                ncm: aud.ncmEscrituradoEntrada,
                cest: aud.cest,
                cfopEntrada: aud.cfopEntrada,
                cstIcmsEntrada: aud.cstOuCsosnEntrada,
                aliqIcms: `${aud.tributacaoEstadual.aliqIcmsPrBitemporalPct}%`,
                permiteCredito: aud.custoCpc16.creditosRecuperaveis.total > 0,
                cstPisCofinsEntrada: ehSimplesCrt1SemHibrido(regime) ? '49' : (aud.rawItem?.tributos?.cstPis || '50'),
                cClassTrib: aud.tributacaoReforma.cClassTrib || '',
                aliqIbsTransitorio: aliqIbsCbsPadrao.ibs,
                aliqCbsTransitorio: aliqIbsCbsPadrao.cbs,
                regimeEspecial: aud.tributacaoEstadual.sujeitoStPr ? 'Substituição Tributária PR' : 'Regime Regular',
                instrucaoCadastro:
                  aud.alertasFiscais[0] || 'Parametrização validada pelo fluxo canônico DAG.',
              }))
            : (extractedInvoice?.itens || []).map((it) => ({
                index: it.index,
                cProd: it.cProd,
                xProd: it.xProd,
                infAdProd: it.infAdProd,
                ncm: it.ncm,
                cest: it.cest,
                cBenef: it.cBenef,
                cEAN: it.cEAN,
                cfopEntrada: it.cfopEntradaMapeado || '1102',
                cstIcmsEntrada: it.tributos?.cstIcms || it.tributos?.csosn || '00',
                cstPisCofinsEntrada: ehSimplesCrt1SemHibrido(regime) ? '49' : '50',
                permiteCredito: Number(it.tributos?.vICMS || 0) > 0,
                cClassTrib: it.tributos?.cClassTrib || '',
                aliqIbsTransitorio: aliqIbsCbsPadrao.ibs,
                aliqCbsTransitorio: aliqIbsCbsPadrao.cbs,
                instrucaoCadastro: 'Item extraído via parser determinístico.',
              })),
      };

  const itensEnriquecidos = (baseAudit.itens || []).map((it: any, idx: number) => {
    const diag =
      apuracaoDifalNota?.itensDiagnostico?.[String(it.index ?? idx + 1)] ||
      apuracaoDifalNota?.itensDiagnostico?.[String(it.cProd)];
    const dest =
      destinacaoPorItem[it.index] ||
      destinacaoPorItem[it.cProd] ||
      destinacaoPadrao;
    const origemXml: any =
      (extractedInvoice?.itens || []).find((x: any) => x.index === it.index || (it.cProd && x.cProd === it.cProd)) ||
      (notaAuditadaSessao?.itens || []).find((x: any) => x.nItem === it.index || (it.cProd && x.cProd === it.cProd));
    const cestXml = origemXml?.cestDeclaradoXml || origemXml?.cest;
    const cfopSaida = String(origemXml?.cfop || origemXml?.cfopOrigem || it.cfop?.saidaFornecedor || '');
    const cfopEntradaSan = it.cfopEntrada
      ? sanitizarCfopEntradaContraDevolucaoIndevida({
          cfopEntradaCandidato: it.cfopEntrada,
          cfopEmitente: cfopSaida || (String(it.cfopEntrada).startsWith('2') ? '6102' : '5102'),
          destinacao: typeof dest === 'string' ? dest : undefined,
          finNFe: (extractedInvoice as any)?.identificacao?.finNFe ?? (extractedInvoice as any)?.finNFe ?? (extractedInvoice as any)?.ide?.finNFe,
          naturezaOperacao: (extractedInvoice as any)?.identificacao?.naturezaOperacao ?? (extractedInvoice as any)?.naturezaOperacao,
        }) ?? it.cfopEntrada
      : it.cfopEntrada;
    const ehSn2026Item = anoNotaRef === 2026 && ehSimplesCrt1SemHibrido(regime);
    const cBenefItem =
      it.cBenef ||
      origemXml?.cBenef ||
      origemXml?.rawItem?.cBenef ||
      undefined;
    const cEanItem =
      it.cEAN ||
      origemXml?.cEAN ||
      origemXml?.rawItem?.cEAN ||
      undefined;
    return {
      ...it,
      ...(it.cest ? {} : cestXml ? { cest: cestXml } : {}),
      ...(origemXml?.cestDeclaradoXml ? { cestDeclaradoXml: origemXml.cestDeclaradoXml } : {}),
      ...(cBenefItem ? { cBenef: cBenefItem } : {}),
      ...(cEanItem ? { cEAN: cEanItem } : {}),
      ...(cfopSaida ? { cfopSaida } : {}),
      cfopEntrada: cfopEntradaSan,
      ...(ehSimplesCrt1SemHibrido(regime) ? { cstPisCofinsEntrada: '49' } : {}),
      ...(ehSn2026Item ? { aliqIbsTransitorio: '0%', aliqCbsTransitorio: '0%' } : {}),
      destinacao: dest,
      diagnosticoDifal: diag,
      ...(diag?.protocoloRevogado ? { protocoloRevogado: diag.protocoloRevogado } : {}),
      ...(diag?.statusPrazo ? { statusPrazo: diag.statusPrazo } : {}),
      ...(diag?.statusSt ? { statusSt: diag.statusSt } : {}),
      ...(diag?.valorRiscoStEstimado !== undefined ? { valorRiscoStEstimado: diag.valorRiscoStEstimado } : {}),
      ...(diag?.segmentosConflitantes?.length ? { segmentosConflitantes: diag.segmentosConflitantes } : {}),
      ...(diag?.stRetidaIndevidamente ? { stRetidaIndevidamente: true } : {}),
    };
  });

  const itensDifalAntecipacao =
    demonstrativoDifalPR?.itens && demonstrativoDifalPR.itens.length > 0
      ? demonstrativoDifalPR.itens
      : (apuracaoDifalNota?.resumoDifalNota?.itens || []).map((x: any, idx: number) => ({
          nItem: x.nItem ?? idx + 1,
          cProd: x.cProd || String(x.nItem ?? idx + 1),
          xProd: x.xProd || `Item ${idx + 1}`,
          NCM: x.ncm || '',
          CFOP: x.diagnostico?.cfop || '',
          cstIcms: x.diagnostico?.cstIcms,
          csosn: x.diagnostico?.csosn,
          destinacao: destinacaoPorItem[x.nItem] || destinacaoPadrao,
          modalidade: x.diagnostico?.modalidade,
          statusRotulo: x.diagnostico?.statusRotulo,
          vOperacao: x.diagnostico?.baseCalculoOperacao ?? 0,
          aliqInter: x.diagnostico?.aliquotaOrigem ?? 0,
          aliqIntraPR: x.diagnostico?.aliquotaDestino ?? 0,
          aliqInternaEfetiva: x.diagnostico?.aliquotaInternaEfetiva ?? x.diagnostico?.aliquotaDestino ?? 0,
          fecop: x.diagnostico?.aliquotaFecop ?? 0,
          baseDupla: x.diagnostico?.baseCalculoDifal ?? 0,
          baseCalculoTributo: x.diagnostico?.baseCalculoDifal || x.diagnostico?.baseCalculoOperacao || 0,
          valorDifalPrincipal: x.diagnostico?.valorDifalConsumoAtivo ?? (
            x.diagnostico?.modalidade === 'DIFAL_USO_CONSUMO' || x.diagnostico?.modalidade === 'DIFAL_ATIVO_IMOBILIZADO'
              ? x.diagnostico?.valorDebitoDifal ?? 0
              : 0
          ),
          valorAntecipacaoArt16: x.diagnostico?.valorAntecipacaoArt16 ?? (
            x.diagnostico?.modalidade === 'ANTECIPACAO_4_PCT_ART16'
              ? x.diagnostico?.valorDebitoDifal ?? 0
              : 0
          ),
          mvaOriginalPct: x.diagnostico?.mvaOriginalPct,
          mvaAjustadaPct: x.diagnostico?.mvaAjustadaPct,
          mvaAplicadaTipo: x.diagnostico?.mvaAplicadaTipo,
          baseOperacaoSt: x.diagnostico?.baseOperacaoSt ?? x.diagnostico?.baseCalculoOperacao,
          baseCalculoSt: x.diagnostico?.baseCalculoSt ?? 0,
          valorIcmsStEntrada: x.diagnostico?.valorIcmsStEntrada ?? 0,
          cestAplicadoAnexoIX: x.diagnostico?.cestAplicadoAnexoIX,
          regraMvaFundamento: x.diagnostico?.regraMvaFundamento,
          protocoloRevogado: x.diagnostico?.protocoloRevogado,
          statusPrazo: x.diagnostico?.statusPrazo,
          statusSt: x.diagnostico?.statusSt,
          valorRiscoStEstimado: x.diagnostico?.valorRiscoStEstimado,
          segmentosConflitantes: x.diagnostico?.segmentosConflitantes,
          stRetidaIndevidamente: x.diagnostico?.stRetidaIndevidamente,
          cestDivergente: x.diagnostico?.cestDivergente,
          valorFecop: x.diagnostico?.valorDebitoFecop ?? 0,
          valorDifalTotal: x.diagnostico?.valorTotalDebito ?? 0,
          valorTotalEstadual: x.diagnostico?.valorTotalDebito ?? 0,
          exigeRecolhimento: Boolean(x.diagnostico?.exigeRecolhimento),
          fundamento: x.diagnostico?.fundamentacaoLegal || '',
          motivoDispensa: x.diagnostico?.motivoDispensa,
          codigosEfd: [],
          memoriaCalculo: x.diagnostico?.memoriaCalculo || [],
          alertas: x.diagnostico?.alertasAuditoria || [],
        }));

  const parametrosFinaisPr =
    parametrosEntradaPr ||
    demonstrativoDifalPR?.parametrosAplicados ||
    apuracaoDifalNota?.resumoDifalNota?.parametrosAplicados ||
    undefined;

  const shaReport =
    (extractedInvoice as any)?.sha256 ||
    resultadoOrquestracao?.sha256Xml ||
    datasetSaneamento?.meta?.versao ||
    undefined;

  return {
    ...baseAudit,
    ...(empresaAtiva ? { empresaAtiva } : {}),
    ...(divergenciaCnpjFinal ? { divergenciaCnpjDestinatario: divergenciaCnpjFinal } : {}),
    ...(extractedInvoice?.infCpl ? { infCpl: extractedInvoice.infCpl } : {}),
    ...(extractedInvoice?.infAdFisco ? { infAdFisco: extractedInvoice.infAdFisco } : {}),
    ...(extractedInvoice?.retirada ? { retirada: extractedInvoice.retirada } : {}),
    ...(alertasOperacionaisXmlPayload.length > 0
      ? { alertasOperacionaisXml: alertasOperacionaisXmlPayload }
      : {}),
    anoCalendario: anoNotaRef,
    ...(extractedInvoice?.identificacao?.dataEmissao
      ? { dataFatoGerador: extractedInvoice.identificacao.dataEmissao.slice(0, 10) }
      : {}),
    itens: itensEnriquecidos,
    itensAuditados: notaAuditadaSessao?.itens || undefined,
    totaisCpc16: notaAuditadaSessao?.totaisCpc16 || undefined,
    cteFobResumo: notaAuditadaSessao?.cteFob
      ? {
          chaveAcesso: notaAuditadaSessao.cteFob.chaveAcesso,
          numero: notaAuditadaSessao.cteFob.numero,
          vTPrest: notaAuditadaSessao.cteFob.valores.vTPrest,
          vICMS: notaAuditadaSessao.cteFob.icms.vICMS,
          aplicado: Boolean(notaAuditadaSessao.rateioCte?.aplicado),
          motivoBloqueio: notaAuditadaSessao.rateioCte?.motivoBloqueio,
        }
      : undefined,
    resumoDifalEntrada: apuracaoDifalNota?.resumoDifalNota,
    demonstrativoDifalPR: demonstrativoDifalPR || undefined,
    ...(demonstrativoIncidencias ? { demonstrativoIncidencias } : {}),
    ...(dataEntradaFisicaPR ? { dataEntradaFisicaPR } : {}),
    itensDifalAntecipacao,
    parametrosEntradaPr: parametrosFinaisPr,
    orquestracaoDag: resultadoOrquestracao || undefined,
    sha256: shaReport,
    rastreabilidadeSnapshot: resolverRastreabilidadeSnapshot({
      mode: resultadoOrquestracao ? 'orquestrador-local-dag' : 'deterministico-local',
      snapshotSha256: shaReport || datasetSaneamento?.meta?.versao || 'N/A',
      normasVigentes: [
        ...DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
        ...(datasetSaneamento?.meta?.ncm_ato &&
        !DEFAULT_NORMAS_VIGENTES_SANEAMENTO.some((n) => n.includes(datasetSaneamento.meta.ncm_ato))
          ? [datasetSaneamento.meta.ncm_ato]
          : []),
      ],
    }),
    format,
    permitirSimulacaoHardcoded: Boolean(permitirSimulacaoHardcoded),
  };
}

/* =========================================================================
 * COMPONENTE AUDITORIA DE ENTRADA (FLUXO EM DUAS ETAPAS)
 * ========================================================================= */

const QUICK_SEARCH_AUDITORIA_KEY = 'portela_quick_search_auditoria';

export default function AuditoriaEntrada() {
  // ---- Hooks chamados estritamente no topo para cumprir scripts/hookcheck.mjs ----

  // 0. Nível Operacional e Empresa Ativa
  const { nivel, isGerencial, isOperacional, isSenior } = useNivelOperacional();
  const { empresaAtiva, perfilAtivo, contextoTemporal } = useEmpresaAtiva();

  // 1. Configuração e Arquivo de Entrada
  const [file, setFile] = useState<File | null>(null);
  const [regime, setRegime] = useState('Simples Nacional');
  const [finalidade, setFinalidade] = useState('Revenda/Comercialização');
  const [autoSync, setAutoSync] = useState(true);
  const [parametrosConfirmados, setParametrosConfirmados] = useState<boolean>(false);
  const [anoCalendarioGlobal, setAnoCalendarioGlobal] = useState<number>(2027);

  // 1.0 Estado da NFS-e / DPS Padrão Nacional (Sub-Etapa 19.6)
  const [resultadoNfse, setResultadoNfse] = useState<ResultadoAuditoriaNfse | null>(null);

  // 1.1 Estados da Orquestração Fiscal Unificada (DAG - Sub-etapa 19.5)
  const [statusExtincaoRtc, setStatusExtincaoRtc] = useState<StatusExtincaoDebitoFornecedor>('EXTINTO_SPLIT');
  const [isOrquestrando, setIsOrquestrando] = useState(false);
  const [resultadoOrquestracao, setResultadoOrquestracao] = useState<ResultadoOrquestracaoNfe | null>(null);
  const [orquestracaoErro, setOrquestracaoErro] = useState<string | null>(null);

  // 2. Estados da Etapa 1 (Extração Determinística Imediata)
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [extractedInvoice, setExtractedInvoice] = useState<ExtractedInvoiceData | null>(null);

  // 3. Estados da Etapa 2 (Seleção de Itens e Motor Duplo de IA)
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [motor, setMotor] = useState<MotorAuditoria>('ollama');
  const [modeloOllama, setModeloOllama] = useState<string>('qwen2.5:7b');
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditElapsedTime, setAuditElapsedTime] = useState(0);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditResult, setAuditResult] = useState<any | null>(null);

  // 4. Estados de Exportação de Relatórios
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [relatorioBloqueadoHardcoded, setRelatorioBloqueadoHardcoded] = useState<{ mensagem: string; format: 'html' | 'txt' | 'csv' } | null>(null);
  const [exportandoDeParaFormato, setExportandoDeParaFormato] = useState<FormatoExportacaoDePara | null>(null);
  const [erroExportacaoDePara, setErroExportacaoDePara] = useState<ErroExportacaoDePara | null>(null);

  // 5. Estados do Modal de Custo Individualizado por Produto (CPC 16)
  const [modalCusto, setModalCusto] = useState<{
    aberto: boolean;
    modo: 'resumido' | 'detalhado';
  }>({ aberto: false, modo: 'resumido' });

  // 6. Estados de Apuração Bitemporal de DIFAL, FECOP & Antecipação PR (Sub-Etapa 18.3 + Marco 2)
  const [crtDestinatario, setCrtDestinatario] = useState<'1' | '2' | '3' | '4'>('3');
  const [destinacaoPadrao, setDestinacaoPadrao] = useState<'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado'>('comercializacao');
  const [incluirIbsCbsBcIcms, setIncluirIbsCbsBcIcms] = useState<boolean>(false);
  const [aplicarDiferimentoParcialArt16, setAplicarDiferimentoParcialArt16] = useState<boolean>(true);
  const [dataEntradaFisicaPR, setDataEntradaFisicaPR] = useState<string>('');
  const [destinacaoPorItem, setDestinacaoPorItem] = useState<Record<string | number, 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado'>>({});
  const [contribuinteInscritoPR, setContribuinteInscritoPR] = useState<boolean>(true);
  const [expandirDemonstrativoDifal, setExpandirDemonstrativoDifal] = useState<boolean>(false);
  const [abaCamada2, setAbaCamada2] = useState<'resumo' | 'itens' | 'erp' | 'comparativo'>('resumo');
  const [perfilOperacao, setPerfilOperacao] = useState<'B2B' | 'B2C'>('B2B');
  const [itemDifalSelecionado, setItemDifalSelecionado] = useState<ItemDemonstrativoDifalPR | null>(null);
  const [guiaGrPrChaveAtiva, setGuiaGrPrChaveAtiva] = useState<string | null>(null);
  const handleFecharGuiaGrPr = React.useCallback(() => setGuiaGrPrChaveAtiva(null), []);
  const handlePrepararGuiaGrPr = React.useCallback(
    (guia: GuiaRecolhimentoConsolidada) =>
      setGuiaGrPrChaveAtiva(
        `${guia.tributo}|${guia.documento}|${guia.itensAbrangidos.join(',')}`
      ),
    []
  );
  const [notasDifalSessao, setNotasDifalSessao] = useState<DemonstrativoConsolidadoDifalPR[]>([]);

  // 7. Estado de CT-e FOB (Modelo 57 XML) para rateio CPC 16 por item
  const [cteFobData, setCteFobData] = useState<ExtractedCteData | null>(null);
  const [cteFobError, setCteFobError] = useState<string | null>(null);
  const [cteFobNomeArquivo, setCteFobNomeArquivo] = useState<string>('');

  // 8. Saneamento Assistido xProd x NCM (Dual-Track Entrada XML vs. Saída/ERP/Precificação)
  const [datasetSaneamento, setDatasetSaneamento] = useState<Dataset | null>(null);
  const [marcoSaneamento, setMarcoSaneamento] = useState<MarcoLegal | null>(null);
  const [saneamentoOverrides, setSaneamentoOverrides] = useState<
    Record<number, { ncmSaneado: string; justificativaPericial: string; aplicadoEmIso: string }>
  >({});
  const [buscaRapidaAuditoria, setBuscaRapidaAuditoria] = useState<string>('');
  const [acertosSessaoLocal, setAcertosSessaoLocal] = useState<
    Record<string, DecisaoSaneamentoProduto>
  >({});
  const {
    acertosPorChave,
    salvandoChave,
    salvarAcerto,
    reverterAcerto,
  } = useCatalogoSaneamento(empresaAtiva?.id);

  const acertosEfetivosPorChave = React.useMemo(
    () => (empresaAtiva?.id ? acertosPorChave : acertosSessaoLocal),
    [empresaAtiva?.id, acertosPorChave, acertosSessaoLocal]
  );

  // Isolamento por empresa: limpar overrides transitórios e arquivos selecionados ao trocar de empresa ativa
  React.useEffect(() => {
    setSaneamentoOverrides({});
    setParametrosConfirmados(false);
    setFile(null);
    setCteFobData(null);
    setCteFobNomeArquivo('');
    setCteFobError(null);
    setGuiaGrPrChaveAtiva(null);
  }, [empresaAtiva?.id]);

  React.useEffect(() => {
    setGuiaGrPrChaveAtiva(null);
  }, [extractedInvoice?.identificacao?.chaveAcesso, extractedInvoice?.identificacao?.numero, abaCamada2]);

  React.useEffect(() => {
    const aplicarBuscaRapida = (termo: string) => {
      const limpo = termo.trim();
      if (!limpo) return;
      setBuscaRapidaAuditoria(limpo);
    };

    try {
      const salvo = sessionStorage.getItem(QUICK_SEARCH_AUDITORIA_KEY);
      if (salvo) {
        aplicarBuscaRapida(salvo);
        sessionStorage.removeItem(QUICK_SEARCH_AUDITORIA_KEY);
      }
    } catch { /* sem storage */ }

    const handleNavegarAba = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: string; query?: string }>).detail;
      if (detail?.tab === 'auditoria-entrada' && detail?.query) {
        aplicarBuscaRapida(detail.query);
        try {
          sessionStorage.removeItem(QUICK_SEARCH_AUDITORIA_KEY);
        } catch { /* sem storage */ }
      }
    };

    window.addEventListener('navegar-aba', handleNavegarAba);
    return () => window.removeEventListener('navegar-aba', handleNavegarAba);
  }, []);

  React.useEffect(() => {
    let ativo = true;
    loadDataset()
      .then(async (ds) => {
        await ds.pronto.catch(() => null);
        if (ativo) setDatasetSaneamento(ds);
      })
      .catch(() => null);
    loadMarcoLegal()
      .then((m) => {
        if (ativo) setMarcoSaneamento(m);
      })
      .catch(() => null);
    return () => {
      ativo = false;
    };
  }, []);

  React.useEffect(() => {
    const novoCrt = regime.toLowerCase().includes('simples') ? '1' : regime.toLowerCase().includes('mei') ? '4' : '3';
    setCrtDestinatario((prev) => (prev === novoCrt ? prev : novoCrt));
  }, [regime]);

  React.useEffect(() => {
    const isNormal = crtDestinatario === '2' || crtDestinatario === '3';
    setAplicarDiferimentoParcialArt16(isNormal);
  }, [crtDestinatario]);

  React.useEffect(() => {
    const norm = normalizarDestinacaoParaCfopEntrada(finalidade);
    let novaDest: 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado' = 'comercializacao';
    if (norm === 'industrializacao') novaDest = 'industrializacao';
    else if (norm === 'ativo_imobilizado') novaDest = 'ativo_imobilizado';
    else if (norm === 'uso_consumo') novaDest = 'uso_consumo';
    else if (finalidade.toLowerCase().includes('ind')) novaDest = 'industrializacao';
    else if (finalidade.toLowerCase().includes('ativo')) novaDest = 'ativo_imobilizado';
    else if (finalidade.toLowerCase().includes('consumo') || finalidade.toLowerCase().includes('uso')) novaDest = 'uso_consumo';
    setDestinacaoPadrao((prev) => (prev === novaDest ? prev : novaDest));
  }, [finalidade]);

  // Sincronização com Ano-Calendário global da topbar
  React.useEffect(() => {
    try {
      const salvo = Number(localStorage.getItem('portela_ano_calendario_v1'));
      if ([2026, 2027, 2029, 2033].includes(salvo)) {
        setAnoCalendarioGlobal(salvo);
      }
    } catch { /* sem storage */ }
    try {
      const perfilSalvo = sessionStorage.getItem('portela_perfil_operacao_saida_v1');
      if (perfilSalvo === 'B2B' || perfilSalvo === 'B2C') {
        setPerfilOperacao(perfilSalvo);
      }
    } catch { /* sem storage */ }
    const onAnoChanged = (ev: Event) => {
      const ano = Number((ev as CustomEvent<{ ano?: number }>).detail?.ano);
      if ([2026, 2027, 2029, 2033].includes(ano)) {
        setAnoCalendarioGlobal(ano);
      }
    };
    window.addEventListener('ano_calendario_global_changed', onAnoChanged);
    return () => window.removeEventListener('ano_calendario_global_changed', onAnoChanged);
  }, []);

  // Sincronização automática do Regime com a Empresa Ativa (incluindo Simples Híbrido somente quando regime base é Simples)
  const perfilRegimeTributario = String(perfilAtivo?.regimeTributario || '').trim();
  const baseEhSimples =
    perfilRegimeTributario === 'SIMPLES_NACIONAL' ||
    perfilRegimeTributario === 'SIMPLES_EXCESSO_SUBLIMITE' ||
    perfilRegimeTributario === 'SIMPLES_HIBRIDO' ||
    perfilRegimeTributario === 'SIMPLES_HIBRIDO_REGULAR' ||
    /simples/i.test(perfilRegimeTributario);
  const perfilSimplesHibrido =
    baseEhSimples &&
    (Boolean(perfilAtivo?.simplesOptanteHibrido2027) ||
      perfilRegimeTributario === 'SIMPLES_HIBRIDO' ||
      perfilRegimeTributario === 'SIMPLES_HIBRIDO_REGULAR' ||
      contextoTemporal?.regimeTributario === 'simples_hibrido');

  React.useEffect(() => {
    if (perfilRegimeTributario || perfilSimplesHibrido) {
      let novoRegime = '';
      if (perfilSimplesHibrido) {
        novoRegime = 'Simples Híbrido';
      } else if (perfilRegimeTributario === 'SIMPLES_NACIONAL' || perfilRegimeTributario === 'MEI') {
        novoRegime = 'Simples Nacional';
      } else if (perfilRegimeTributario === 'LUCRO_PRESUMIDO') {
        novoRegime = 'Lucro Presumido';
      } else if (perfilRegimeTributario === 'LUCRO_REAL') {
        novoRegime = 'Lucro Real';
      }
      if (novoRegime) {
        setRegime((prev) => (prev === novoRegime ? prev : novoRegime));
        setParametrosConfirmados(false);
      }
    }
  }, [perfilRegimeTributario, perfilSimplesHibrido]);

  // ─── Handlers da Etapa 1 (Extração Determinística) ──────────────────────────
  const handleFileUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parametrosConfirmados) {
      setExtractionError('Confirme os parâmetros da operação antes de iniciar a auditoria.');
      return;
    }
    if (!file) {
      setExtractionError('Selecione um arquivo XML ou PDF da NF-e / NFS-e.');
      return;
    }

    setIsExtracting(true);
    setExtractionError(null);
    setExtractedInvoice(null);
    setAuditResult(null);
    setResultadoNfse(null);
    setErroExportacaoDePara(null);

    // Auto-detecção de tipo de documento para arquivos XML (NF-e vs NFS-e / DPS Nacional)
    if (file.name.toLowerCase().endsWith('.xml')) {
      try {
        const textContent = await file.text();
        const tipoXml = detectarTipoXmlFiscal(textContent);

        if (tipoXml === 'NFSE_NACIONAL' || tipoXml === 'DPS_NACIONAL') {
          const respNfse = await fetch('/api/fiscal/auditar-nfse', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              xml: textContent,
              empresaId: empresaAtiva?.id,
              statusExtincaoRtc,
              persistir: true,
            }),
          });

          if (!respNfse.ok) {
            const errNfseJson = await respNfse.json().catch(() => ({}));
            throw new Error(errNfseJson.mensagem || `Erro HTTP ${respNfse.status} ao processar NFS-e.`);
          }

          const resultadoNfseAudit: ResultadoAuditoriaNfse = await respNfse.json();
          setResultadoNfse(resultadoNfseAudit);
          setIsExtracting(false);
          return;
        }
      } catch (errNfse: any) {
        setExtractionError(errNfse.message || 'Falha ao processar NFS-e Padrão Nacional.');
        setIsExtracting(false);
        return;
      }
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('regime', regime);
    formData.append('finalidade', finalidade);
    formData.append('crtDestinatario', crtDestinatario);
    formData.append('inscritoEstadualPR', String(contribuinteInscritoPR));
    formData.append('aplicarDiferimentoParcialArt16', String(aplicarDiferimentoParcialArt16));

    try {
      const res = await fetch('/api/auditoria-entrada/extrair', {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Erro HTTP ${res.status} ao extrair dados.`);
      }

      const result: ExtractedInvoiceData = await res.json();
      const anoXmlExtraido = Number(String(result.identificacao?.dataEmissao || '').slice(0, 4)) || 2026;
      const incluirDefaultXml = anoXmlExtraido >= 2027;
      setIncluirIbsCbsBcIcms(incluirDefaultXml);
      setDataEntradaFisicaPR('');
      setExtractedInvoice(result);

      // Pré-seleciona todos os itens da nota para permitir fluxo com 1 clique
      const todosIndices = new Set(result.itens.map((it) => it.index));
      setSelectedIndices(todosIndices);

      // Sincronização automática silenciosa pós-extração (se habilitada) via contrato canônico ItemFiscalAuditado
      if (autoSync && result.itens && result.itens.length > 0) {
        const contextoEmpresa = resolverContextoEmpresaNaData({
          empresaAtiva,
          perfilFallback: perfilAtivo,
          dataEmissao: result.identificacao?.dataEmissao,
          regimeFallback: regime,
          ufFallback: result.destinatario?.uf || 'PR',
          inscritoEstadualPR: contribuinteInscritoPR,
        });
        const sessaoSyncBase = construirNotaFiscalAuditadaSessao({
          invoice: result,
          contextoEmpresa,
          destinacaoPadrao,
          destinacaoPorItem,
          cteFob: cteFobData,
          marco: marcoSaneamento,
          ds: datasetSaneamento,
          statusExtincaoRtc,
          incluirIbsCbsBcIcms: incluirDefaultXml,
          aplicarDiferimentoParcialArt16,
          crtDestinatarioOverride: crtDestinatario,
        });
        const sessaoSync = aplicarAcertosESaneamentoNaSessao(sessaoSyncBase, {
          overrides: saneamentoOverrides,
          acertos: acertosEfetivosPorChave,
          ds: datasetSaneamento,
          marco: marcoSaneamento,
        });
        const itensPrec = sessaoSync.itens.map((aud) => converterAuditadoParaPrecificacao(aud));
        const itensErp = sessaoSync.itens.map((aud) => converterAuditadoParaParametrizacao(aud));

        try {
          sessionStorage.setItem('ncm-precificar-itens', JSON.stringify(itensPrec));
          sessionStorage.setItem('ncm-parametrizar-itens', JSON.stringify(itensErp));
          sessionStorage.setItem('ncm-itens-auditados', JSON.stringify(sessaoSync.itens));
        } catch {
          /* fallback */
        }

        window.dispatchEvent(
          new CustomEvent('navegar-aba', {
            detail: {
              tab: 'parametrizar',
              itens: itensPrec,
              itensErp,
              itensAuditados: sessaoSync.itens,
              manterNaAbaAtual: true,
            },
          })
        );
      }
    } catch (err: any) {
      setExtractionError(err.message || 'Falha ao processar a extração determinística.');
    } finally {
      setIsExtracting(false);
    }
  };

  // ─── Handlers de Seleção de Itens (Etapa 2) ─────────────────────────────────
  const handleToggleSelect = (index: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (!extractedInvoice) return;
    setSelectedIndices(new Set(extractedInvoice.itens.map((it) => it.index)));
  };

  const handleDeselectAll = () => {
    setSelectedIndices(new Set());
  };

  const handleSelectOnlySensitive = () => {
    if (!extractedInvoice) return;
    const sensiveis = extractedInvoice.itens
      .filter((it) => it.sensivelParaAuditoria)
      .map((it) => it.index);
    setSelectedIndices(new Set(sensiveis));
  };

  const handleResetToUpload = () => {
    setExtractedInvoice(null);
    setAuditResult(null);
    setResultadoOrquestracao(null);
    setSelectedIndices(new Set());
    setExtractionError(null);
    setAuditError(null);
    setOrquestracaoErro(null);
    setFile(null);
    setCteFobData(null);
    setCteFobError(null);
    setCteFobNomeArquivo('');
    setSaneamentoOverrides({});
    setErroExportacaoDePara(null);
    setExportandoDeParaFormato(null);
    setParametrosConfirmados(false);
    setAbaCamada2('resumo');
  };

  const handleAplicarSaneamentoNcm = (nItem: number, ncmSaneado: string, justificativa: string) => {
    setSaneamentoOverrides((prev) => ({
      ...prev,
      [nItem]: {
        ncmSaneado,
        justificativaPericial: justificativa,
        aplicadoEmIso: new Date().toISOString(),
      },
    }));
  };

  const handleReverterSaneamentoNcm = (nItem: number) => {
    setSaneamentoOverrides((prev) => {
      const next = { ...prev };
      delete next[nItem];
      return next;
    });
    const aud = notaAuditadaSessao?.itens?.find((it) => it.nItem === nItem);
    if (aud) {
      const ncmOrig = (aud.ncmEscrituradoEntrada || aud.ncm || '').replace(/\D/g, '');
      const dec = buscarDecisaoPersistida(acertosEfetivosPorChave, {
        codigoProduto: aud.cProd || `ITEM-${aud.nItem}`,
        ncmOriginal: ncmOrig,
        descricao: aud.xProd,
      });
      if (dec) {
        if (empresaAtiva?.id) {
          void reverterAcerto(dec.chaveProduto);
        } else {
          setAcertosSessaoLocal((prev) => {
            const next = { ...prev };
            delete next[dec.chaveProduto];
            return next;
          });
        }
      }
    }
  };

  const handleUploadCteFob = async (cteFile: File | null) => {
    if (!cteFile) {
      setCteFobData(null);
      setCteFobError(null);
      setCteFobNomeArquivo('');
      return;
    }
    try {
      setCteFobError(null);
      const xmlText = await cteFile.text();
      const extraido = extrairDadosXmlCte(xmlText);
      setCteFobData(extraido);
      setCteFobNomeArquivo(cteFile.name);
    } catch (err: unknown) {
      setCteFobData(null);
      setCteFobNomeArquivo(cteFile.name);
      setCteFobError(err instanceof Error ? err.message : 'Falha ao ler XML do CT-e FOB.');
    }
  };

  const handleExecutarOrquestracaoCompleta = async () => {
    if (!file) {
      setExtractionError('Selecione um arquivo XML da NF-e para a orquestração completa.');
      return;
    }

    setIsOrquestrando(true);
    setOrquestracaoErro(null);

    try {
      const formData = new FormData();
      formData.append('file', file);
      if (empresaAtiva?.id) formData.append('empresaId', empresaAtiva.id);
      formData.append('statusExtincaoRtc', statusExtincaoRtc);
      formData.append('destinacaoPadrao', destinacaoPadrao);
      formData.append('persistir', 'true');
      formData.append('validarGruposXmlRtc', 'true');

      const res = await fetch('/api/fiscal/orquestrar-nfe', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (!res.ok || !data.sucesso) {
        throw new Error(data.mensagem || 'Falha ao orquestrar auditoria da NF-e.');
      }

      setResultadoOrquestracao(data.resultado);

      // Se a extração já estiver pronta, sincroniza o extrato
      if (!extractedInvoice) {
        await handleFileUpload({ preventDefault: () => {} } as any);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setOrquestracaoErro(msg);
    } finally {
      setIsOrquestrando(false);
    }
  };

  const handleEnviarCustoEfetivoParaPrecificacao = () => {
    if (!resultadoOrquestracao || !extractedInvoice || !extractedInvoice.itens) return;
    const itensParaEnviar = extractedInvoice.itens.map((it, idx) => {
      const aud = auditadosPorMap[it.index];
      const precItem = aud
        ? converterAuditadoParaPrecificacao(aud)
        : converterItemExtracaoParaPrecificacao(it);
      const itemCredito = resultadoOrquestracao.etapas.creditos.itensCredito[idx];
      if (itemCredito && !aud) {
        // Etapa A3 (Descoberta 4): não subtrair crédito do valorBrutoEntrada quando cred*Entrada também está preenchido
        // (evita dupla dedução no cálculo CPC 16 do módulo Precificar); sincronizar apenas os campos de crédito efetivado.
        const efetivado = itemCredito.classificacao.creditoEfetivadoCusto;
        precItem.credIcmsEntrada = efetivado.icmsProprio;
        precItem.credPisCofinsEntrada = Number((efetivado.pis + efetivado.cofins).toFixed(2));
        precItem.credCbsEntrada = efetivado.cbs;
        precItem.credIbsEntrada = efetivado.ibs;
      }
      return precItem;
    });

    const evt = new CustomEvent('navegar-aba', {
      detail: {
        tab: 'precificar',
        itens: itensParaEnviar,
        itensAuditados: notaAuditadaSessao?.itens || [],
      },
    });
    window.dispatchEvent(evt);
  };

  const handleReturnToSelection = () => {
    setAuditResult(null);
    setAuditError(null);
  };

  // ─── Handler de Submissão de Auditoria Seletiva (Etapa 2) ───────────────────
  const handleAuditSubmit = async () => {
    if (!extractedInvoice) return;
    if (selectedIndices.size === 0) {
      setAuditError('Selecione pelo menos um item para submeter à auditoria pericial.');
      return;
    }

    setIsAuditing(true);
    setAuditElapsedTime(0);
    setAuditError(null);
    setAuditResult(null);

    const timer = setInterval(() => {
      setAuditElapsedTime((prev) => prev + 1);
    }, 1000);

    let payload: AuditRequestPayload;
    try {
      payload = montarAuditRequestPayload({
        motor,
        modelo: modeloOllama,
        regime,
        finalidade,
        ufDestino: extractedInvoice.destinatario?.uf || 'SP',
        extracao: extractedInvoice,
        selectedIndices,
      });
    } catch (err: any) {
      clearInterval(timer);
      setAuditError(err.message || 'Falha ao montar payload de auditoria.');
      setIsAuditing(false);
      return;
    }

    try {
      // Dispara para o endpoint de auditoria M2 ↔ M3
      let res = await fetch('/api/auditoria-entrada/auditar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      // Suporte a fallback de rota se /auditar ainda for roteado via query param action=auditar
      if (res.status === 404) {
        res = await fetch('/api/auditoria-entrada?action=auditar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || errData.detalhe || `Erro HTTP ${res.status} na auditoria pericial.`);
      }

      const rawResult = await res.json();
      const adapted = adaptAuditResultForERP(rawResult, extractedInvoice, motor, regime, finalidade, anoCalendarioGlobal);
      setAuditResult(adapted);
    } catch (err: any) {
      setAuditError(err.message || 'Falha ao executar auditoria pericial dos itens.');
    } finally {
      clearInterval(timer);
      setIsAuditing(false);
    }
  };

  // ─── Handler de Download de Relatório ──────────────────────────────────────
  const handleDownloadReport = async (
    format: 'html' | 'txt' | 'csv' = 'html',
    opts?: { permitirSimulacaoHardcoded?: boolean }
  ) => {
    const payloadRelatorio = montarPayloadRelatorioAuditoria({
      auditResult,
      resultadoOrquestracao,
      extractedInvoice,
      notaAuditadaSessao,
      apuracaoDifalNota,
      demonstrativoDifalPR,
      demonstrativoIncidencias,
      dataEntradaFisicaPR: dataEntradaFisicaPR || undefined,
      anoCalendarioFallback: anoCalendarioGlobal,
      parametrosEntradaPr: demonstrativoDifalPR?.parametrosAplicados,
      destinacaoPorItem,
      destinacaoPadrao,
      regime,
      finalidade,
      datasetSaneamento,
      format,
      permitirSimulacaoHardcoded: opts?.permitirSimulacaoHardcoded,
      empresaAtiva,
      divergenciaCnpjDestinatario,
    });
    if (!payloadRelatorio) return;
    setPdfLoading(true);
    setPdfError(null);
    setRelatorioBloqueadoHardcoded(null);
    try {
      const res = await fetch('/api/auditoria-relatorio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payloadRelatorio),
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        if (res.status === 503 && errBody?.codigo === 'RTC_HARDCODED_BLOQUEADO') {
          setRelatorioBloqueadoHardcoded({
            mensagem:
              errBody.error ||
              'Snapshot oficial RFB/Reforma indisponível (modo hardcoded). Execute npm run rfb:refresh antes de gerar laudos oficiais.',
            format,
          });
        }
        throw new Error(errBody?.error || `Erro HTTP ${res.status} ao gerar relatório.`);
      }

      const blob = await res.blob();
      if (typeof window !== 'undefined' && window.URL && typeof window.URL.createObjectURL === 'function') {
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = format === 'csv' ? 'memoria_difal_antecipacao_pr.csv' : `relatorio_executivo.${format}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
      }
    } catch (err: any) {
      setPdfError(err.message || 'Falha ao baixar o relatório.');
    } finally {
      setPdfLoading(false);
    }
  };

  // ─── Consolidação CPC 16 (R1) / NBC TG 16 de Custos por Item ────────────
  const consolidadoCPC16 = React.useMemo(() => {
    if (!extractedInvoice || !extractedInvoice.itens || extractedInvoice.itens.length === 0) return null;
    const regimeDest: RegimeTributario = regime.toLowerCase().includes('simples')
      ? 'simples'
      : regime.toLowerCase().includes('real')
      ? 'real'
      : 'presumido';
    const norm = normalizarDestinacaoParaCfopEntrada(finalidade);
    const dest: DestinacaoMercadoria =
      norm === 'revenda'
        ? 'comercializacao'
        : norm
        ? (norm as DestinacaoMercadoria)
        : finalidade.toLowerCase().includes('ind')
        ? 'industrializacao'
        : finalidade.toLowerCase().includes('ativo')
        ? 'ativo_imobilizado'
        : finalidade.toLowerCase().includes('consumo') || finalidade.toLowerCase().includes('uso')
        ? 'uso_consumo'
        : 'comercializacao';

    return consolidarCustosEntradaCPC16(extractedInvoice.itens, {
      regime: regimeDest,
      destinacao: dest,
      ufOrigem: extractedInvoice.emitente?.uf,
      ufDestino: extractedInvoice.destinatario?.uf || 'PR',
    });
  }, [extractedInvoice, regime, finalidade]);

  // ─── Apuração Unificada (SSOT Único) de DIFAL, FECOP & Antecipação PR ────
  const auditoriaDifalCompletaPR = React.useMemo(() => {
    if (!extractedInvoice || !extractedInvoice.itens || extractedInvoice.itens.length === 0) return null;
    return auditarDifalCompletoEntradaPR(extractedInvoice, {
      crtDestinatario: Number(crtDestinatario) as any,
      inscritoEstadualPR: contribuinteInscritoPR,
      destinacaoPadrao,
      destinacaoPorItem,
      incluirIbsCbsBcIcms,
      aplicarDiferimentoParcialArt16,
      dataEntradaFisicaPR: dataEntradaFisicaPR || undefined,
    });
  }, [
    extractedInvoice,
    crtDestinatario,
    contribuinteInscritoPR,
    destinacaoPadrao,
    destinacaoPorItem,
    incluirIbsCbsBcIcms,
    aplicarDiferimentoParcialArt16,
    dataEntradaFisicaPR,
  ]);

  const demonstrativoIncidencias = React.useMemo<DemonstrativoIncidenciasNfe | null>(() => {
    if (!extractedInvoice || !extractedInvoice.itens || extractedInvoice.itens.length === 0) return null;
    const ncmSaneadoPorItem: Record<number, string> = {};
    for (const [k, v] of Object.entries(saneamentoOverrides)) {
      if (v?.ncmSaneado) ncmSaneadoPorItem[Number(k)] = v.ncmSaneado;
    }
    return montarDemonstrativoIncidenciasEntrada({
      extracao: extractedInvoice,
      empresaDestinataria: {
        cnpj: empresaAtiva?.cnpj,
        razaoSocial: empresaAtiva?.razaoSocial,
        uf: empresaAtiva?.uf || 'PR',
        regimeTributario: regime,
        crt: crtDestinatario,
        inscritoEstadualPR: contribuinteInscritoPR,
      },
      destinacaoPadrao,
      destinacaoPorItem,
      dataEntradaFisicaPR: dataEntradaFisicaPR || undefined,
      incluirIbsCbsBcIcms,
      aplicarDiferimentoParcialArt16,
      ncmSaneadoPorItem,
    });
  }, [
    extractedInvoice,
    empresaAtiva?.cnpj,
    empresaAtiva?.razaoSocial,
    empresaAtiva?.uf,
    regime,
    crtDestinatario,
    contribuinteInscritoPR,
    destinacaoPadrao,
    destinacaoPorItem,
    dataEntradaFisicaPR,
    incluirIbsCbsBcIcms,
    aplicarDiferimentoParcialArt16,
    saneamentoOverrides,
  ]);

  const apuracaoDifalNota = React.useMemo(() => {
    if (!auditoriaDifalCompletaPR) return null;
    return {
      itensDiagnostico: auditoriaDifalCompletaPR.itensDiagnostico,
      resumoDifalNota: auditoriaDifalCompletaPR.resumoDifalNota,
    };
  }, [auditoriaDifalCompletaPR]);

  const demonstrativoDifalPR = auditoriaDifalCompletaPR?.demonstrativoDifalPR ?? null;

  React.useEffect(() => {
    if (!demonstrativoDifalPR) return;
    const chave =
      demonstrativoDifalPR.chaveNota ||
      `${demonstrativoDifalPR.numeroNota || 'SN'}-${demonstrativoDifalPR.dataEmissao}-${demonstrativoDifalPR.somatorio.qtdItensAnalisados}`;
    setNotasDifalSessao((prev) => {
      const idx = prev.findIndex((n) => {
        const k = n.chaveNota || `${n.numeroNota || 'SN'}-${n.dataEmissao}-${n.somatorio.qtdItensAnalisados}`;
        return k === chave;
      });
      if (idx >= 0) {
        const atual = prev[idx];
        if (
          atual.somatorio.totalDifalGeral === demonstrativoDifalPR.somatorio.totalDifalGeral &&
          atual.somatorio.totalAntecipacaoArt16 === demonstrativoDifalPR.somatorio.totalAntecipacaoArt16 &&
          atual.somatorio.totalIcmsStEntrada === demonstrativoDifalPR.somatorio.totalIcmsStEntrada &&
          atual.somatorio.totalBaseCalculo === demonstrativoDifalPR.somatorio.totalBaseCalculo &&
          atual.parametrosAplicados?.destinacaoPredominante ===
            demonstrativoDifalPR.parametrosAplicados?.destinacaoPredominante &&
          atual.perfilContribuinte === demonstrativoDifalPR.perfilContribuinte &&
          atual.prazoRecolhimento.dataVencimento === demonstrativoDifalPR.prazoRecolhimento.dataVencimento
        ) {
          return prev;
        }
        const copia = [...prev];
        copia[idx] = demonstrativoDifalPR;
        return copia;
      }
      return [...prev, demonstrativoDifalPR];
    });
  }, [demonstrativoDifalPR]);

  const somatorioConsolidadoNotas = React.useMemo(() => {
    return consolidarMultiplasNotasDifalPR(notasDifalSessao);
  }, [notasDifalSessao]);

  // ─── Sessão Canônica Unificada (Empresa Bitemporal dhEmi + CT-e FOB + CPC 16 R1 + Saneamento Dual-Track) ───
  const notaAuditadaSessao = React.useMemo<NotaFiscalAuditadaSessao | null>(() => {
    if (!extractedInvoice || !extractedInvoice.itens || extractedInvoice.itens.length === 0) return null;
    const ctxEmpresa = resolverContextoEmpresaNaData({
      empresaAtiva,
      perfilFallback: perfilAtivo,
      dataEmissao: extractedInvoice.identificacao?.dataEmissao,
      regimeFallback: regime,
      ufFallback: extractedInvoice.destinatario?.uf || 'PR',
      inscritoEstadualPR: contribuinteInscritoPR,
    });
    const sessaoBase = construirNotaFiscalAuditadaSessao({
      invoice: extractedInvoice,
      contextoEmpresa: ctxEmpresa,
      destinacaoPadrao,
      destinacaoPorItem,
      cteFob: cteFobData,
      marco: marcoSaneamento,
      ds: datasetSaneamento,
      statusExtincaoRtc,
      incluirIbsCbsBcIcms,
      aplicarDiferimentoParcialArt16,
      crtDestinatarioOverride: crtDestinatario,
    });

    return aplicarAcertosESaneamentoNaSessao(sessaoBase, {
      overrides: saneamentoOverrides,
      acertos: acertosEfetivosPorChave,
      ds: datasetSaneamento,
      marco: marcoSaneamento,
    });
  }, [
    extractedInvoice,
    empresaAtiva,
    perfilAtivo,
    regime,
    crtDestinatario,
    contribuinteInscritoPR,
    destinacaoPadrao,
    destinacaoPorItem,
    cteFobData,
    marcoSaneamento,
    datasetSaneamento,
    saneamentoOverrides,
    acertosEfetivosPorChave,
    statusExtincaoRtc,
    incluirIbsCbsBcIcms,
    aplicarDiferimentoParcialArt16,
  ]);

  const empresaCnaeInfo = React.useMemo(() => {
    const extCod = (c?: string | { codigo?: string; descricao?: string } | null): string =>
      typeof c === 'string' ? c : c?.codigo || '';
    const extDesc = (c?: string | { codigo?: string; descricao?: string } | null): string =>
      typeof c === 'string' ? c : c?.descricao || '';
    const cnaePrincipal = extCod(empresaAtiva?.cnaePrincipal);
    const cnaesSecundarios = Array.isArray(empresaAtiva?.cnaesSecundarios)
      ? empresaAtiva.cnaesSecundarios.map(extCod).filter(Boolean)
      : undefined;
    const atividade = extDesc(empresaAtiva?.cnaePrincipal) || undefined;
    return { cnaePrincipal: cnaePrincipal || undefined, cnaesSecundarios, atividade };
  }, [empresaAtiva]);

  const sentidoDocumentoEntrada = React.useMemo(() => {
    if (!extractedInvoice) return null;
    return resolverSentidoDocumento({
      cnpjEmitente: extractedInvoice.emitente?.cnpj,
      cnpjDestinatario: extractedInvoice.destinatario?.cnpj,
      cnpjEmpresaAtiva: empresaAtiva?.cnpj,
      tpNF: extractedInvoice.identificacao?.tipoOperacao,
    });
  }, [extractedInvoice, empresaAtiva?.cnpj]);

  const divergenciaCnpjDestinatario = React.useMemo(() => {
    if (!extractedInvoice) return undefined;
    return detectarDivergenciaCnpjDestinatario({
      empresaAtiva,
      destinatarioXml: extractedInvoice.destinatario,
      regime,
    });
  }, [extractedInvoice, empresaAtiva, regime]);

  const alertasOperacionaisXml = React.useMemo(() => {
    if (!extractedInvoice) return [];
    return detectarAlertasOperacionaisInfCpl(
      extractedInvoice.infCpl,
      extractedInvoice.infAdFisco,
      {
        ufEmitente: extractedInvoice.emitente?.uf,
        ufDestino: extractedInvoice.destinatario?.uf,
        temStEntradaPr:
          Number(
            demonstrativoDifalPR?.somatorio?.totalIcmsStEntrada ??
              apuracaoDifalNota?.resumoDifalNota?.totalIcmsStEntrada ??
              0
          ) > 0,
      }
    );
  }, [extractedInvoice, demonstrativoDifalPR, apuracaoDifalNota]);

  const diagnosticosEtapa1Resumo = React.useMemo(() => {
    const mapaDiag = apuracaoDifalNota?.itensDiagnostico || {};
    const protocolos = new Set<string>();
    const segmentosPendentes = new Set<string>();
    let qtdPendenteAnexoIX = 0;
    let valorRiscoTotalDec = new DecimalHalfEven(0);
    let qtdStIndevida = 0;
    let statusPrazo: string | undefined;
    for (const d of Object.values(mapaDiag) as Array<any>) {
      if (d?.protocoloRevogado) protocolos.add(String(d.protocoloRevogado));
      if (d?.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX') {
        qtdPendenteAnexoIX += 1;
        valorRiscoTotalDec = valorRiscoTotalDec.plus(Number(d?.valorRiscoStEstimado || 0));
        for (const s of d?.segmentosConflitantes || []) segmentosPendentes.add(String(s));
      }
      if (d?.stRetidaIndevidamente) qtdStIndevida += 1;
      if (!statusPrazo && d?.statusPrazo) statusPrazo = String(d.statusPrazo);
    }
    const cBenefsXml = Array.from(
      new Set(
        (extractedInvoice?.itens || [])
          .map((it) => String(it.cBenef || '').trim())
          .filter(Boolean)
      )
    );
    return {
      protocolos: Array.from(protocolos),
      qtdPendenteAnexoIX,
      valorRiscoTotal: valorRiscoTotalDec.toDecimalPlaces(2).toNumber(),
      segmentosPendentes: Array.from(segmentosPendentes),
      qtdStIndevida,
      statusPrazo: statusPrazo || (demonstrativoDifalPR?.prazoRecolhimento as any)?.statusPrazo,
      cBenefsXml,
    };
  }, [apuracaoDifalNota, extractedInvoice, demonstrativoDifalPR]);

  const auditadosPorMap = React.useMemo<Record<number, ItemFiscalAuditado>>(() => {
    const mapa: Record<number, ItemFiscalAuditado> = {};
    for (const aud of notaAuditadaSessao?.itens || []) {
      mapa[aud.nItem] = aud;
    }
    return mapa;
  }, [notaAuditadaSessao]);

  const relatorioDeParaEntrada = React.useMemo<RelatorioDeParaConsolidado | null>(() => {
    if (!extractedInvoice || !extractedInvoice.itens || extractedInvoice.itens.length === 0) {
      return null;
    }
    const shaSnapshot =
      (extractedInvoice as any)?.sha256 ||
      resultadoOrquestracao?.sha256Xml ||
      datasetSaneamento?.meta?.versao ||
      'N/A';
    const regimeContexto =
      notaAuditadaSessao?.contextoEmpresa?.regimeMotor ||
      (regime.toLowerCase().includes('simples')
        ? 'simples'
        : regime.toLowerCase().includes('real')
        ? 'real'
        : 'presumido');

    return fromAuditoriaEntrada(
      {
        itensAuditados: notaAuditadaSessao?.itens,
        itensExtraidos: extractedInvoice.itens,
      },
      {
        empresaRazaoSocial: extractedInvoice.destinatario?.nome || empresaAtiva?.razaoSocial,
        empresaCnpj: extractedInvoice.destinatario?.cnpj || empresaAtiva?.cnpj,
        regimeTributario: regimeContexto,
        ufOrigem: extractedInvoice.emitente?.uf || 'PR',
        ufDestino: extractedInvoice.destinatario?.uf || empresaAtiva?.uf || 'PR',
        dataFatoGerador:
          extractedInvoice.identificacao?.dataEmissao?.slice(0, 10) ||
          new Date().toISOString().slice(0, 10),
        chaveNfe: extractedInvoice.identificacao?.chaveAcesso,
        consultaSefaPr48_2026Override: incluirIbsCbsBcIcms,
        ...(divergenciaCnpjDestinatario ? { divergenciaCnpjDestinatario } : {}),
        marcoLegal: marcoSaneamento,
        ds: datasetSaneamento,
        decisoesPersistidas: acertosEfetivosPorChave,
        cnaePrincipal: empresaCnaeInfo.cnaePrincipal,
        cnaesSecundarios: empresaCnaeInfo.cnaesSecundarios,
        atividade: empresaCnaeInfo.atividade,
        rastreabilidadeSnapshot: resolverRastreabilidadeSnapshot({
          mode: resultadoOrquestracao ? 'orquestrador-local-dag' : 'deterministico-local',
          snapshotSha256: shaSnapshot,
          normasVigentes: [
            ...DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
            ...(datasetSaneamento?.meta?.ncm_ato &&
            !DEFAULT_NORMAS_VIGENTES_SANEAMENTO.some((n) =>
              n.includes(datasetSaneamento.meta.ncm_ato)
            )
              ? [datasetSaneamento.meta.ncm_ato]
              : []),
          ],
        }),
      }
    );
  }, [
    extractedInvoice,
    notaAuditadaSessao,
    resultadoOrquestracao,
    datasetSaneamento,
    marcoSaneamento,
    empresaAtiva,
    empresaCnaeInfo,
    acertosEfetivosPorChave,
    regime,
    incluirIbsCbsBcIcms,
    divergenciaCnpjDestinatario,
  ]);

  const citacoesNormativasAuditoria = React.useMemo(() => {
    return obterFontesNormativasPorAba('auditoria');
  }, []);

  // ─── SSOT + 4 KPIs Executivos e Operacionais para KpiStrip (Design System) ───
  const ssotAuditoria = React.useMemo(() => {
    const totalItens = extractedInvoice?.itens?.length || 0;
    const itensSens = extractedInvoice?.itens?.filter((i) => i.sensivelParaAuditoria)?.length || 0;
    const divergenciasDePara = relatorioDeParaEntrada
      ? relatorioDeParaEntrada.itens.filter(
          (it) => it.severidade === 'BLOQUEANTE' || it.severidade === 'ALERTA'
        ).length
      : null;
    const criticasLista = demonstrativoIncidencias?.criticasEntrada || [];
    const criticasBloqueantes = criticasLista.filter((c) => c.severidade === 'BLOQUEANTE').length;
    const totalGlosasSsot = divergenciasDePara !== null ? divergenciasDePara : itensSens;
    const totalAlertasBloqueantesSsot = Math.max(totalGlosasSsot, criticasBloqueantes);

    const regularCount = Math.max(0, totalItens - totalAlertasBloqueantesSsot);
    let regularPct = totalItens > 0 ? Math.round((regularCount / totalItens) * 100) : 100;
    let riskPct =
      totalItens > 0 && criticasBloqueantes > 0
        ? Math.max(1, Math.min(100, Math.round((criticasBloqueantes / totalItens) * 100)))
        : 0;
    if (criticasBloqueantes > 0) {
      regularPct = Math.min(regularPct, 99);
      if (regularPct + riskPct > 100) {
        regularPct = Math.max(0, 100 - riskPct);
      }
    }
    const warningPct = Math.max(0, 100 - regularPct - riskPct);

    const aRecolherSsot =
      demonstrativoIncidencias?.resumoFinanceiro?.totalDevidoEntradaDefinitivo ??
      demonstrativoDifalPR?.somatorio?.totalDifalGeral ??
      apuracaoDifalNota?.resumoDifalNota?.totalGeralRecolher ??
      0;

    const stRetidaXmlSsot =
      demonstrativoIncidencias?.resumoFinanceiro?.totalStRetidoXml ??
      (extractedInvoice?.itens || []).reduce((acc, it) => acc + (it.tributos?.vICMSST || 0), 0);

    const cmvTotalSsot =
      notaAuditadaSessao?.totaisCpc16?.cmvLiquidoTotal ??
      demonstrativoIncidencias?.resumoFinanceiro?.cmvConsolidadoCpc16 ??
      consolidadoCPC16?.custoTotalRealConsolidado ??
      0;

    const custosUnitarios = (
      notaAuditadaSessao?.itens?.map((i) => i.custoCpc16.cmvLiquidoUnitario) ||
      consolidadoCPC16?.itens?.map((i) => i.custoUnitarioReal) ||
      []
    ).filter((v) => Number.isFinite(v) && v > 0);
    const cmvUnitMin = custosUnitarios.length > 0 ? Math.min(...custosUnitarios) : 0;
    const cmvUnitMax = custosUnitarios.length > 0 ? Math.max(...custosUnitarios) : 0;

    const dagCreditoTotal = resultadoOrquestracao?.etapas?.creditos?.camadas?.totalCreditoEfetivadoCusto?.total;
    const retencaoArt47Total =
      resultadoOrquestracao?.etapas?.creditos?.retidoAguardandoExtincaoIbsCbs?.total ?? 0;
    const ehSimplesTradicionalSemCredito = ehSimplesCrt1SemHibrido(regime);
    const fallbackCreditosPositivos = [
      notaAuditadaSessao?.totaisCpc16?.creditosRecuperaveisTotal,
      demonstrativoIncidencias?.resumoFinanceiro?.totalRecuperavelCpc16,
      consolidadoCPC16?.impostosRecuperaveisTotais,
    ].find((v) => typeof v === 'number' && Number.isFinite(v) && v > 0) ?? 0;

    let creditosRecuperaveisSsot = 0;
    let creditosSubValue = 'CPC 16 / Split Payment';
    if (typeof dagCreditoTotal === 'number') {
      if (dagCreditoTotal > 0) {
        creditosRecuperaveisSsot = dagCreditoTotal;
      } else if (retencaoArt47Total > 0) {
        creditosRecuperaveisSsot = 0;
        creditosSubValue = `Retido Art. 47: ${formatarBrl(retencaoArt47Total)}`;
      } else if (ehSimplesTradicionalSemCredito) {
        creditosRecuperaveisSsot = 0;
        creditosSubValue = 'Simples Nacional · sem crédito regular';
      } else {
        creditosRecuperaveisSsot = fallbackCreditosPositivos;
      }
    } else {
      creditosRecuperaveisSsot = fallbackCreditosPositivos;
      if (creditosRecuperaveisSsot === 0 && ehSimplesTradicionalSemCredito) {
        creditosSubValue = 'Simples Nacional · sem crédito regular';
      }
    }

    return {
      totalItens,
      regularCount,
      criticasBloqueantes,
      totalGlosasSsot: totalAlertasBloqueantesSsot,
      regularPct,
      warningPct,
      riskPct,
      aRecolherSsot,
      stRetidaXmlSsot,
      cmvTotalSsot,
      cmvUnitMin,
      cmvUnitMax,
      creditosRecuperaveisSsot,
      creditosSubValue,
    };
  }, [
    extractedInvoice,
    relatorioDeParaEntrada,
    demonstrativoIncidencias,
    demonstrativoDifalPR,
    apuracaoDifalNota,
    notaAuditadaSessao,
    consolidadoCPC16,
    resultadoOrquestracao,
    regime,
  ]);

  const kpiItems = React.useMemo<KpiItemData[]>(() => {
    const confPct =
      ssotAuditoria.totalItens > 0
        ? ((ssotAuditoria.regularCount / ssotAuditoria.totalItens) * 100).toFixed(1)
        : '100.0';
    const faixaUnitaria =
      ssotAuditoria.cmvUnitMin > 0
        ? Math.abs(ssotAuditoria.cmvUnitMax - ssotAuditoria.cmvUnitMin) < 0.01
          ? `Unitário: ${formatarBrl(ssotAuditoria.cmvUnitMin)} / un`
          : `Unitário: ${formatarBrl(ssotAuditoria.cmvUnitMin)} – ${formatarBrl(ssotAuditoria.cmvUnitMax)} / un`
        : 'CPC 16 (R1) · Aguardando itens';

    return [
      {
        id: 'kpi-a-recolher',
        label: 'A Recolher na Entrada',
        value: formatarBrl(ssotAuditoria.aRecolherSsot),
        subValue:
          ssotAuditoria.stRetidaXmlSsot > 0
            ? `ST retida na origem: ${formatarBrl(ssotAuditoria.stRetidaXmlSsot)}`
            : 'Guia / DIFAL / Antec. Art. 16 PR',
        tooltipText: 'Débito DIFAL + FECOP PR, Antecipação Art. 16 e ST na entrada (Dec. 7.871/17)',
        trafficLight: ssotAuditoria.aRecolherSsot > 0 ? 'warning' : 'success',
        statusLabel: ssotAuditoria.aRecolherSsot > 0 ? 'Recolhimento' : 'Guia dispensada',
      },
      {
        id: 'kpi-criticas',
        label: 'Críticas / Risco Bloqueante',
        value: ssotAuditoria.totalGlosasSsot,
        subValue:
          ssotAuditoria.criticasBloqueantes > 0
            ? `${ssotAuditoria.criticasBloqueantes} bloqueante(s) · ${confPct}% conforme`
            : `${ssotAuditoria.regularCount} de ${ssotAuditoria.totalItens} itens regulares`,
        tooltipText: `Conformidade Geral: ${confPct}% (${ssotAuditoria.regularCount}/${ssotAuditoria.totalItens})`,
        trafficLight:
          ssotAuditoria.criticasBloqueantes > 0
            ? 'danger'
            : ssotAuditoria.totalGlosasSsot > 0
            ? 'warning'
            : 'success',
        statusLabel:
          ssotAuditoria.criticasBloqueantes > 0
            ? 'Bloqueante'
            : ssotAuditoria.totalGlosasSsot > 0
            ? 'Atenção'
            : 'Regular',
      },
      {
        id: 'kpi-cmv-cpc16',
        label: 'Custo Real (CMV CPC 16)',
        value: formatarBrl(ssotAuditoria.cmvTotalSsot),
        subValue: faixaUnitaria,
        tooltipText: 'Custo Real Líquido consolidado CPC 16 (R1) com faixa unitária acima da dobra',
        trafficLight: 'info',
        statusLabel: 'Base PV',
      },
      {
        id: 'kpi-credito',
        label: 'Créditos Recuperáveis',
        value: formatarBrl(ssotAuditoria.creditosRecuperaveisSsot),
        subValue: ssotAuditoria.creditosSubValue,
        tooltipText: 'Crédito Efetivado CMV (fonte SSOT Orquestrador DAG / CPC 16)',
        trafficLight: ssotAuditoria.creditosRecuperaveisSsot > 0 ? 'success' : 'info',
        statusLabel: ssotAuditoria.creditosRecuperaveisSsot > 0 ? 'Aproveitável' : 'Sem crédito',
      },
    ];
  }, [ssotAuditoria]);

  const handleAlterarDestinacaoItem = (
    index: number,
    novaDestinacao: 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado'
  ) => {
    setDestinacaoPorItem((prev) => ({
      ...prev,
      [index]: novaDestinacao,
    }));
  };

  // ─── Transferência Direta para a Aba de Precificação (Etapa 3) ────────────
  const handleEnviarParaPrecificacao = (itensParaEnviar: ExtractedItem[]) => {
    if (!itensParaEnviar || itensParaEnviar.length === 0) return;
    const auditadosSelecionados = itensParaEnviar
      .map((it) => auditadosPorMap[it.index])
      .filter((x): x is ItemFiscalAuditado => Boolean(x));

    const convertidos = itensParaEnviar.map((it) => {
      const aud = auditadosPorMap[it.index];
      if (aud) return converterAuditadoParaPrecificacao(aud);
      const destItem =
        destinacaoPorItem[it.index] || destinacaoPorItem[it.cProd] || destinacaoPadrao;
      return converterItemExtracaoParaPrecificacao(it, {
        destinacao: destItem,
        ufOrigem: extractedInvoice?.emitente?.uf,
        ufDestino: extractedInvoice?.destinatario?.uf || empresaAtiva?.uf || 'PR',
        crtEmitente: it.crtEmitente || extractedInvoice?.emitente?.crt,
      });
    });
    try {
      sessionStorage.setItem('ncm-precificar-itens', JSON.stringify(convertidos));
      if (auditadosSelecionados.length > 0) {
        sessionStorage.setItem('ncm-itens-auditados', JSON.stringify(auditadosSelecionados));
      }
    } catch {
      /* fallback */
    }

    window.dispatchEvent(
      new CustomEvent('navegar-aba', {
        detail: {
          tab: 'precificar',
          itens: convertidos,
          itensAuditados: auditadosSelecionados,
        },
      })
    );
  };

  // ─── Transferência Direta para a Aba de Parametrização ERP ────────────────
  const handleEnviarParaErp = (
    itensParaEnviar: ExtractedItem[],
    manterNaAbaAtual = false,
    decisaoV4?: ContextoDecisaoV4Parametrizacao
  ) => {
    if (!itensParaEnviar || itensParaEnviar.length === 0) return;
    const regimeDestinatario = regime.toLowerCase().includes('simples')
      ? 'simples'
      : regime.toLowerCase().includes('real')
      ? 'real'
      : 'presumido';
    const norm = normalizarDestinacaoParaCfopEntrada(finalidade);
    const destinacao =
      norm === 'revenda'
        ? 'comercializacao'
        : norm
        ? norm
        : finalidade.toLowerCase().includes('ind')
        ? 'industrializacao'
        : finalidade.toLowerCase().includes('ativo')
        ? 'ativo_imobilizado'
        : finalidade.toLowerCase().includes('consumo') || finalidade.toLowerCase().includes('uso')
        ? 'uso_consumo'
        : 'comercializacao';

    const auditadosSelecionados = itensParaEnviar
      .map((it) => auditadosPorMap[it.index])
      .filter((x): x is ItemFiscalAuditado => Boolean(x));

    const convertidos = itensParaEnviar.map((it) => {
      const aud = auditadosPorMap[it.index];
      if (aud) return converterAuditadoParaParametrizacao(aud);
      return converterItemExtracaoParaParametrizacao(it, {
        ufOrigem: extractedInvoice?.emitente?.uf,
        ufDestino: extractedInvoice?.destinatario?.uf || empresaAtiva?.uf || 'PR',
        regimeDestinatario,
        destinacao: destinacaoPorItem[it.index] || destinacaoPorItem[it.cProd] || destinacao,
      });
    });

    try {
      sessionStorage.setItem('ncm-parametrizar-itens', JSON.stringify(convertidos));
      if (auditadosSelecionados.length > 0) {
        sessionStorage.setItem('ncm-itens-auditados', JSON.stringify(auditadosSelecionados));
      }
      if (decisaoV4) {
        sessionStorage.setItem(PORTELA_DECISAO_V4_PARAMETRIZAR_KEY, JSON.stringify(decisaoV4));
      }
    } catch {
      /* fallback */
    }

    window.dispatchEvent(
      new CustomEvent('navegar-aba', {
        detail: {
          tab: 'parametrizar',
          itensErp: convertidos,
          itensAuditados: auditadosSelecionados,
          ...(decisaoV4 ? { decisaoV4 } : {}),
          manterNaAbaAtual,
        },
      })
    );
  };

  // ─── Exportação Governada & Ação Rápida do Painel De-Para Unificado ───────
  const handleExportarDePara = async (
    formato: FormatoExportacaoDePara,
    permitirSimulacaoHardcoded = false
  ) => {
    if (!relatorioDeParaEntrada) return;
    setExportandoDeParaFormato(formato);
    setErroExportacaoDePara(null);

    const nomePadraoPorFormato: Record<FormatoExportacaoDePara, string> = {
      'de-para-html': 'relatorio_de_para_entrada.html',
      'de-para-txt': 'relatorio_de_para_entrada.txt',
      'de-para-csv': 'relatorio_de_para_entrada.csv',
      'carga-erp-csv': 'carga_erp_entrada.csv',
    };

    try {
      const res = await fetch(
        `/api/auditoria-relatorio?format=${encodeURIComponent(formato)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            format: formato,
            asAttachment: true,
            relatorioDePara: relatorioDeParaEntrada,
            ...(demonstrativoIncidencias ? { demonstrativoIncidencias } : {}),
            ...(dataEntradaFisicaPR ? { dataEntradaFisicaPR } : {}),
            itensAuditados: notaAuditadaSessao?.itens || undefined,
            itens: extractedInvoice?.itens || undefined,
            empresaAtiva: empresaAtiva || undefined,
            ufOrigem: relatorioDeParaEntrada.operacao.ufOrigem,
            ufDestino: relatorioDeParaEntrada.operacao.ufDestino,
            anoCalendario: relatorioDeParaEntrada.operacao.anoCalendario,
            dataFatoGerador: relatorioDeParaEntrada.operacao.dataFatoGerador,
            chaveNfe: relatorioDeParaEntrada.operacao.chaveNfe,
            rastreabilidadeSnapshot: relatorioDeParaEntrada.rastreabilidadeSnapshot,
            permitirSimulacaoHardcoded: Boolean(permitirSimulacaoHardcoded),
          }),
        }
      );

      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        if (res.status === 503 && errBody?.codigo === 'RTC_HARDCODED_BLOQUEADO') {
          setErroExportacaoDePara({
            codigo: 'RTC_HARDCODED_BLOQUEADO',
            mensagem:
              errBody.error ||
              'Snapshot oficial RFB/Reforma indisponível (modo hardcoded). Execute npm run rfb:refresh antes de exportar laudos oficiais.',
            bloqueioHardcoded: true,
            formatoBloqueado: formato,
          });
          return;
        }
        setErroExportacaoDePara({
          codigo: errBody?.codigo,
          mensagem:
            errBody?.error || `Erro HTTP ${res.status} ao exportar De-Para (${formato}).`,
        });
        return;
      }

      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const matchNome = cd.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
      const nomeArquivo = matchNome?.[1]?.trim() || nomePadraoPorFormato[formato];

      if (
        typeof window !== 'undefined' &&
        window.URL &&
        typeof window.URL.createObjectURL === 'function'
      ) {
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nomeArquivo;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
      }
    } catch (err: any) {
      setErroExportacaoDePara({
        mensagem: err?.message || 'Falha ao exportar relatório De-Para.',
      });
    } finally {
      setExportandoDeParaFormato(null);
    }
  };

  const handleAcaoItemDePara = (itemDePara: ItemDeParaFiscal) => {
    if (!extractedInvoice || !extractedInvoice.itens || extractedInvoice.itens.length === 0) {
      return;
    }
    const alvo =
      extractedInvoice.itens.find((it) => it.cProd === itemDePara.codigoProduto) ||
      extractedInvoice.itens.find(
        (it) => itemDePara.id.startsWith(`ENTRADA_XML-${it.index}-`)
      ) ||
      extractedInvoice.itens[0];
    if (alvo) {
      handleEnviarParaErp([alvo], false);
    }
  };

  const localizarItemExtraido = (itemDePara: ItemDeParaFiscal): ExtractedItem | undefined => {
    if (!extractedInvoice?.itens?.length) return undefined;
    return (
      extractedInvoice.itens.find((it) => itemDePara.id.startsWith(`ENTRADA_XML-${it.index}-`)) ||
      extractedInvoice.itens.find((it) => it.cProd === itemDePara.codigoProduto)
    );
  };

  const handleEscolherSugestaoEntrada = async (
    itemDePara: ItemDeParaFiscal,
    sugestao: SugestaoClassificacaoCandidato,
    opcaoIbsCbs?: OpcaoIbsCbsSugerida
  ) => {
    const ncmEscriturado = (itemDePara.ncmEscrituradoEntrada || itemDePara.ncmAtual || '').replace(
      /\D/g,
      ''
    );
    const chaveProduto = gerarChaveProdutoSaneamento({
      codigoProduto: itemDePara.codigoProduto,
      ncmOriginal: ncmEscriturado,
      descricao: itemDePara.descricaoProduto,
    });
    const justificativa =
      sugestao.evidenciaLegal.join(' | ') ||
      `Classificação determinística NCM ${sugestao.ncmFormatado || sugestao.ncm}`;

    if (empresaAtiva?.id) {
      const salvo = await salvarAcerto({
        chaveProduto,
        codigoProduto: itemDePara.codigoProduto,
        descricao: itemDePara.descricaoProduto,
        sentidoOrigem: sentidoDocumentoEntrada?.sentido || 'ENTRADA_TERCEIRO',
        ncmEscrituradoEntrada: ncmEscriturado,
        ncmSaneadoSaida: sugestao.ncm,
        cestSelecionado: sugestao.cestSugerido || '',
        cfopSaidaSelecionado: sugestao.cfopSaidaSugerido || '',
        cstCsosnSaidaSelecionado: sugestao.cstCsosnSaidaSugerido || '',
        cBenefSelecionado: sugestao.cBenefSugerido || 'SEM_CBENEF',
        // DEP-6: manter '' quando usuário não selecionou enquadramento explícito
        cstIbsCbsSelecionado: opcaoIbsCbs?.cstIbsCbs || '',
        cClassTribSelecionado: opcaoIbsCbs?.cClassTrib || '',
        origemDecisao: 'SUGESTAO_DETERMINISTICA',
        justificativaLegal: justificativa,
      });
      if (!salvo) {
        throw new Error('Não foi possível persistir o acerto no catálogo da empresa.');
      }
    } else {
      const agora = new Date().toISOString();
      setAcertosSessaoLocal((prev) => ({
        ...prev,
        [chaveProduto]: {
          id: `sessao-${chaveProduto}`,
          empresaId: 'sessao-local',
          chaveProduto,
          codigoProduto: itemDePara.codigoProduto,
          descricao: itemDePara.descricaoProduto,
          sentidoOrigem: sentidoDocumentoEntrada?.sentido || 'ENTRADA_TERCEIRO',
          ncmEscrituradoEntrada: ncmEscriturado,
          ncmSaneadoSaida: sugestao.ncm,
          cestSelecionado: sugestao.cestSugerido || '',
          cfopSaidaSelecionado: sugestao.cfopSaidaSugerido || '',
          cstCsosnSaidaSelecionado: sugestao.cstCsosnSaidaSugerido || '',
          cBenefSelecionado: sugestao.cBenefSugerido || 'SEM_CBENEF',
          cstIbsCbsSelecionado: opcaoIbsCbs?.cstIbsCbs || '',
          cClassTribSelecionado: opcaoIbsCbs?.cClassTrib || '',
          origemDecisao: 'SUGESTAO_DETERMINISTICA',
          justificativaLegal: justificativa,
          confirmadoEm: agora,
        },
      }));
    }

    const alvo = localizarItemExtraido(itemDePara);
    if (alvo) {
      handleAplicarSaneamentoNcm(alvo.index, sugestao.ncm, justificativa);
    }
  };

  const handleConfirmarCamposGranularesEntrada = async (
    itemDePara: ItemDeParaFiscal,
    valores: ParametrosGranularesConfirmados
  ) => {
    const ncmEscriturado = (itemDePara.ncmEscrituradoEntrada || itemDePara.ncmAtual || '').replace(
      /\D/g,
      ''
    );
    const ncmSaidaFinal =
      valores.ncmSaida.replace(/\D/g, '') ||
      itemDePara.ncmRecomendado.replace(/\D/g, '') ||
      ncmEscriturado;
    const chaveProduto = gerarChaveProdutoSaneamento({
      codigoProduto: itemDePara.codigoProduto,
      ncmOriginal: ncmEscriturado,
      descricao: itemDePara.descricaoProduto,
    });

    if (empresaAtiva?.id) {
      const salvo = await salvarAcerto({
        chaveProduto,
        codigoProduto: itemDePara.codigoProduto,
        descricao: itemDePara.descricaoProduto,
        sentidoOrigem: sentidoDocumentoEntrada?.sentido || 'ENTRADA_TERCEIRO',
        ncmEscrituradoEntrada: ncmEscriturado,
        ncmSaneadoSaida: ncmSaidaFinal,
        cestSelecionado: valores.cestSelecionado,
        cfopSaidaSelecionado: valores.cfopSaidaSelecionado,
        cstCsosnSaidaSelecionado: valores.cstCsosnSaidaSelecionado,
        cBenefSelecionado: valores.cBenefSelecionado,
        cstIpiSelecionado: valores.cstIpiSelecionado,
        cstPisCofinsSelecionado: valores.cstPisCofinsSelecionado,
        // DEP-6: manter '' quando usuário não selecionou cClassTrib oficial
        cstIbsCbsSelecionado: valores.cClassTribSelecionado ? valores.cstIbsCbsSelecionado : '',
        cClassTribSelecionado: valores.cClassTribSelecionado,
        origemDecisao: 'MANUAL_CONTADOR',
        justificativaLegal: valores.justificativaLegal,
      });
      if (!salvo) {
        throw new Error('Não foi possível persistir confirmação granular no catálogo da empresa.');
      }
    } else {
      const agora = new Date().toISOString();
      setAcertosSessaoLocal((prev) => ({
        ...prev,
        [chaveProduto]: {
          id: `sessao-${chaveProduto}`,
          empresaId: 'sessao-local',
          chaveProduto,
          codigoProduto: itemDePara.codigoProduto,
          descricao: itemDePara.descricaoProduto,
          sentidoOrigem: sentidoDocumentoEntrada?.sentido || 'ENTRADA_TERCEIRO',
          ncmEscrituradoEntrada: ncmEscriturado,
          ncmSaneadoSaida: ncmSaidaFinal,
          cestSelecionado: valores.cestSelecionado,
          cfopSaidaSelecionado: valores.cfopSaidaSelecionado,
          cstCsosnSaidaSelecionado: valores.cstCsosnSaidaSelecionado,
          cBenefSelecionado: valores.cBenefSelecionado,
          cstIpiSelecionado: valores.cstIpiSelecionado,
          cstPisCofinsSelecionado: valores.cstPisCofinsSelecionado,
          cstIbsCbsSelecionado: valores.cClassTribSelecionado ? valores.cstIbsCbsSelecionado : '',
          cClassTribSelecionado: valores.cClassTribSelecionado,
          origemDecisao: 'MANUAL_CONTADOR',
          justificativaLegal: valores.justificativaLegal,
          confirmadoEm: agora,
        },
      }));
    }

    const alvo = localizarItemExtraido(itemDePara);
    if (alvo && ncmSaidaFinal.length === 8 && ncmSaidaFinal !== ncmEscriturado) {
      handleAplicarSaneamentoNcm(alvo.index, ncmSaidaFinal, valores.justificativaLegal);
    }
  };

  const handleReverterAcertoEntrada = async (itemDePara: ItemDeParaFiscal) => {
    const ncmEscriturado = (itemDePara.ncmEscrituradoEntrada || itemDePara.ncmAtual || '').replace(
      /\D/g,
      ''
    );
    const chaveProduto = gerarChaveProdutoSaneamento({
      codigoProduto: itemDePara.codigoProduto,
      ncmOriginal: ncmEscriturado,
      descricao: itemDePara.descricaoProduto,
    });
    const existente = buscarDecisaoPersistida(acertosEfetivosPorChave, {
      codigoProduto: itemDePara.codigoProduto,
      ncmOriginal: ncmEscriturado,
      descricao: itemDePara.descricaoProduto,
    });
    if (existente) {
      if (empresaAtiva?.id) {
        const ok = await reverterAcerto(existente.chaveProduto);
        if (!ok) {
          throw new Error('Não foi possível reverter o acerto no catálogo da empresa.');
        }
      } else {
        setAcertosSessaoLocal((prev) => {
          const next = { ...prev };
          delete next[existente.chaveProduto];
          return next;
        });
      }
    }
    const alvo = localizarItemExtraido(itemDePara);
    if (alvo) {
      setSaneamentoOverrides((prev) => {
        const next = { ...prev };
        delete next[alvo.index];
        return next;
      });
    }
  };

  return (
    <div>
      <div className="st-page-header">
        <div>
          <div className="st-page-title-row">
            <h2 className="st-page-title">Auditoria de Entrada</h2>
            <span className="st-badge-norma">CPC 16</span>
            <span className="st-badge-norma">DIFAL PR</span>
            <span className="st-badge-norma">IA Local · RX 580</span>
          </div>
          <p className="hint" style={{ margin: '4px 0 0' }}>
            Upload de NF-e/DANFE ou NFS-e com extração determinística, apuração DIFAL produto a produto e análise pericial.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {extractedInvoice && (
            <>
              <button
                type="button"
                onClick={handleResetToUpload}
                className="st-btn-secondary st-touch-target"
                style={{ minHeight: '44px' }}
                title="Carregar outro arquivo de nota fiscal"
              >
                Trocar XML
              </button>
              <ExportMenuDropdown
                label={pdfLoading ? 'Gerando...' : 'Exportar'}
                dataTestId="aba01-export-menu"
                disabled={Boolean(pdfLoading || exportandoDeParaFormato)}
                items={[
                  {
                    id: 'exp-html',
                    label: 'Exportar Laudo Pericial (HTML)',
                    onSelect: () => handleDownloadReport('html'),
                  },
                  {
                    id: 'exp-txt',
                    label: 'Exportar Laudo TXT',
                    onSelect: () => handleDownloadReport('txt'),
                  },
                  {
                    id: 'exp-csv',
                    label: 'Exportar CSV Consolidado (45 col.)',
                    onSelect: () => handleDownloadReport('csv'),
                  },
                  ...(relatorioDeParaEntrada
                    ? [
                        {
                          id: 'exp-depara-html',
                          label: 'Relatório De-Para (HTML/PDF)',
                          onSelect: () => void handleExportarDePara('de-para-html', false),
                        },
                        {
                          id: 'exp-depara-csv',
                          label: 'CSV De-Para',
                          onSelect: () => void handleExportarDePara('de-para-csv', false),
                        },
                      ]
                    : []),
                ]}
              />
            </>
          )}
          <span className="badge green mono">Soberania Local-First</span>
        </div>
      </div>

      <div className="card">
        {(extractedInvoice || resultadoNfse) && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h3 style={{ margin: 0, textTransform: 'none', fontSize: 16, color: 'var(--ink)' }}>Documento Fiscal de Entrada</h3>
            </div>
            <p className="hint">
              Faça o upload da nota fiscal (.xml da NF-e ou .pdf do DANFE) para auditar documento fiscal com extração determinística imediata e análise pericial por IA.
            </p>
          </>
        )}

        {buscaRapidaAuditoria && (
          <div
            role="status"
            aria-live="polite"
            style={{
              marginTop: 10,
              marginBottom: 12,
              padding: '10px 14px',
              borderRadius: 8,
              background: 'var(--accent-blue-subtle)',
              border: '1px solid rgba(59, 130, 246, 0.35)',
              color: 'var(--ink)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
              fontSize: 12.5,
            }}
          >
            <div>
              <strong>🔎 Filtro da busca rápida ativo:</strong>{' '}
              <code className="mono">{buscaRapidaAuditoria}</code>{' '}
              {!extractedInvoice
                ? '— Importe o XML/PDF da NF-e abaixo para filtrar os itens correspondentes automaticamente.'
                : '— Aplicado automaticamente na tabela de itens extraídos.'}
            </div>
            <button
              type="button"
              className="mini st-touch-target"
              onClick={() => setBuscaRapidaAuditoria('')}
              style={{ minHeight: '44px' }}
            >
              Limpar filtro
            </button>
          </div>
        )}

      {/* =========================================================================
       * ETAPA 1: Formulário de Upload e Extração Determinística Imediata
       * ========================================================================= */}
      <AuditoriaUploadPanel
        section="upload"
        empresaAtiva={empresaAtiva}
        perfilAtivo={perfilAtivo}
        notaAuditadaSessao={notaAuditadaSessao}
        resultadoNfse={resultadoNfse}
        setResultadoNfse={setResultadoNfse}
        extractedInvoice={extractedInvoice}
        file={file}
        setFile={setFile}
        cteFobData={cteFobData}
        cteFobError={cteFobError}
        cteFobNomeArquivo={cteFobNomeArquivo}
        handleUploadCteFob={handleUploadCteFob}
        regime={regime}
        setRegime={(v) => {
          setRegime(v);
          setParametrosConfirmados(false);
        }}
        finalidade={finalidade}
        setFinalidade={(v) => {
          setFinalidade(v);
          setParametrosConfirmados(false);
        }}
        statusExtincaoRtc={statusExtincaoRtc}
        setStatusExtincaoRtc={(v) => {
          setStatusExtincaoRtc(v);
          setParametrosConfirmados(false);
        }}
        autoSync={autoSync}
        setAutoSync={setAutoSync}
        parametrosConfirmados={parametrosConfirmados}
        onConfirmarParametros={() => setParametrosConfirmados(true)}
        onTrocarEmpresa={() => {
          window.dispatchEvent(new CustomEvent('navegar-aba', { detail: { tab: 'clientes' } }));
        }}
        isExtracting={isExtracting}
        isOrquestrando={isOrquestrando}
        orquestracaoErro={orquestracaoErro}
        extractionError={extractionError}
        handleFileUpload={handleFileUpload}
        handleExecutarOrquestracaoCompleta={handleExecutarOrquestracaoCompleta}
      />
      {/* =========================================================================
       * ETAPA 2: Apresentação Tabular, Seleção e Disparo da Auditoria
       * ========================================================================= */}
      {extractedInvoice && !auditResult && (
        <div style={{ marginTop: 20 }}>
          {/* Cabeçalho Resumo da NF-e */}
          <div className="card" style={{ background: 'var(--bg-surface-subtle)', padding: 14, borderRadius: 8, border: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong>NF-e: {extractedInvoice.identificacao?.numero || 'S/N'} (Série {extractedInvoice.identificacao?.serie || '1'})</strong>
                <span className="badge blue mono" style={{ marginLeft: 8 }}>{extractedInvoice.tipoDocumento}</span>
                {extractedInvoice.tempoExtracaoMs !== undefined && (
                  <span className="badge success mono" style={{ marginLeft: 6 }}>{extractedInvoice.tempoExtracaoMs}ms</span>
                )}
              </div>
              <button type="button" onClick={handleResetToUpload} className="mini" title="Carregar outro arquivo de nota fiscal">
                ↺ Carregar Outro Arquivo
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginTop: 10, fontSize: '13px' }}>
              <div><strong>Emitente:</strong> {extractedInvoice.emitente?.nome || 'N/A'} (CNPJ: {extractedInvoice.emitente?.cnpj || 'N/A'}) - {extractedInvoice.emitente?.uf}</div>
              <div><strong>Regime Emitente:</strong> {extractedInvoice.emitente?.regimeDescricao || 'N/A'}</div>
              <div><strong>Destinatário (XML):</strong> {extractedInvoice.destinatario?.nome || 'N/A'} {extractedInvoice.destinatario?.cnpj ? `(CNPJ: ${extractedInvoice.destinatario.cnpj})` : ''} ({extractedInvoice.destinatario?.uf})</div>
              <div><strong>Valor Total NF:</strong> {extractedInvoice.resumoFinanceiro?.vNF?.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</div>
            </div>
          </div>

          {divergenciaCnpjDestinatario && (
            <div
              role="alert"
              data-testid="banner-divergencia-cnpj"
              style={{
                marginTop: 12,
                padding: '12px 14px',
                borderRadius: 8,
                background: 'var(--crimson-tint-bg)',
                border: '1px solid var(--crimson-fg)',
                borderLeft: '4px solid var(--crimson-fg)',
                color: 'var(--crimson-tint-fg)',
                fontSize: 13,
              }}
            >
              <strong>⚠️ Divergência de CNPJ detectada:</strong>{' '}
              Destinatário real do XML:{' '}
              <code className="mono">{divergenciaCnpjDestinatario.cnpjDestinatarioXml}</code>
              {divergenciaCnpjDestinatario.razaoSocialDestinatarioXml
                ? ` (${divergenciaCnpjDestinatario.razaoSocialDestinatarioXml})`
                : ''}{' '}
              ≠ Empresa ativa no seletor:{' '}
              <code className="mono">{divergenciaCnpjDestinatario.cnpjEmpresaAtiva}</code>
              {divergenciaCnpjDestinatario.razaoSocialEmpresaAtiva
                ? ` (${divergenciaCnpjDestinatario.razaoSocialEmpresaAtiva})`
                : ''}
              . {divergenciaCnpjDestinatario.mensagem}
              {divergenciaCnpjDestinatario.regimeSimulado
                ? ` (Regime simulado: ${divergenciaCnpjDestinatario.regimeSimulado}).`
                : ''}
            </div>
          )}

          {(extractedInvoice.retirada?.divergenteEmitenteUf ||
            alertasOperacionaisXml.length > 0 ||
            diagnosticosEtapa1Resumo.protocolos.length > 0 ||
            diagnosticosEtapa1Resumo.qtdPendenteAnexoIX > 0 ||
            diagnosticosEtapa1Resumo.qtdStIndevida > 0 ||
            diagnosticosEtapa1Resumo.cBenefsXml.length > 0) && (
            <div
              role="status"
              aria-live="polite"
              data-testid="faixa-diagnosticos-xml-etapa1"
              style={{
                marginTop: 10,
                padding: '10px 14px',
                borderRadius: 8,
                background: 'var(--amber-tint-bg)',
                border: '1px solid var(--amber-fg)',
                borderLeft: '4px solid var(--amber-fg)',
                color: 'var(--amber-tint-fg)',
                fontSize: 12.5,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {extractedInvoice.retirada?.divergenteEmitenteUf && (
                <div>
                  <strong>📍 Local de retirada divergente:</strong>{' '}
                  {extractedInvoice.retirada.alertaUfDivergente}
                </div>
              )}
              {alertasOperacionaisXml.map((al) => (
                <div key={al.codigo}>
                  <strong>{al.origem === 'infAdFisco' ? '⚖️' : '📌'} {al.titulo}:</strong>{' '}
                  {al.detalhe}
                </div>
              ))}
              {diagnosticosEtapa1Resumo.protocolos.length > 0 && (
                <div>
                  <strong>📜 Protocolos revogados aplicáveis:</strong>{' '}
                  {diagnosticosEtapa1Resumo.protocolos.join(' · ')}
                  {diagnosticosEtapa1Resumo.statusPrazo
                    ? ` · Prazo: ${diagnosticosEtapa1Resumo.statusPrazo}`
                    : ''}
                </div>
              )}
              {diagnosticosEtapa1Resumo.qtdPendenteAnexoIX > 0 && (
                <div>
                  <strong>🔍 PENDENTE_CONFERENCIA_ANEXO_IX:</strong>{' '}
                  {diagnosticosEtapa1Resumo.qtdPendenteAnexoIX} item(ns) · Risco ST estimado:{' '}
                  {diagnosticosEtapa1Resumo.valorRiscoTotal.toLocaleString('pt-BR', {
                    style: 'currency',
                    currency: 'BRL',
                  })}
                  {diagnosticosEtapa1Resumo.segmentosPendentes.length > 0
                    ? ` · Segmentos: ${diagnosticosEtapa1Resumo.segmentosPendentes.join(', ')}`
                    : ''}
                </div>
              )}
              {diagnosticosEtapa1Resumo.qtdStIndevida > 0 && (
                <div>
                  <strong>⛔ ST retida indevidamente:</strong>{' '}
                  {diagnosticosEtapa1Resumo.qtdStIndevida} item(ns) com risco de bitributação em NCM excluído no PR.
                </div>
              )}
              {diagnosticosEtapa1Resumo.cBenefsXml.length > 0 && (
                <div>
                  <strong>🏷️ cBenef declarado no XML:</strong>{' '}
                  <span className="mono">{diagnosticosEtapa1Resumo.cBenefsXml.join(', ')}</span>
                </div>
              )}
            </div>
          )}

          {/* Barra de Contexto da Entrada no Estado do Paraná (RICMS/PR) */}
          <AuditoriaUploadPanel
            section="contexto_pr"
            extractedInvoice={extractedInvoice}
            regime={regime}
            setRegime={(v) => {
              setRegime(v);
              setParametrosConfirmados(false);
            }}
            crtDestinatario={crtDestinatario}
            setCrtDestinatario={setCrtDestinatario}
            destinacaoPadrao={destinacaoPadrao}
            setDestinacaoPadrao={setDestinacaoPadrao}
            incluirIbsCbsBcIcms={incluirIbsCbsBcIcms}
            setIncluirIbsCbsBcIcms={setIncluirIbsCbsBcIcms}
            contribuinteInscritoPR={contribuinteInscritoPR}
            setContribuinteInscritoPR={setContribuinteInscritoPR}
            aplicarDiferimentoParcialArt16={aplicarDiferimentoParcialArt16}
            setAplicarDiferimentoParcialArt16={setAplicarDiferimentoParcialArt16}
            dataEntradaFisicaPR={dataEntradaFisicaPR}
            setDataEntradaFisicaPR={setDataEntradaFisicaPR}
            perfilOperacao={perfilOperacao}
            setPerfilOperacao={(v) => {
              setPerfilOperacao(v);
              try {
                sessionStorage.setItem('portela_perfil_operacao_saida_v1', v);
              } catch { /* sem storage */ }
            }}
            exibirAvisoDataEntradaEstimada={Boolean(
              demonstrativoIncidencias &&
                demonstrativoIncidencias.resumoFinanceiro.totalDevidoEntradaDefinitivo > 0
            )}
          />

          {/* Faixa de KPIs Executivos e Operacionais — SSOT (Camada 1) */}
          <div style={{ marginTop: 12 }}>
            <KpiStrip
              items={kpiItems}
              level={nivel}
              density={isGerencial ? 'spacious' : 'compact'}
              showConsolidatedTrafficLightBar
              proportions={{
                regularPct: ssotAuditoria.regularPct,
                warningPct: ssotAuditoria.warningPct,
                riskPct: ssotAuditoria.riskPct,
              }}
            />
          </div>

          <div className="st-aba01-glossary-bar" aria-label="Glossário técnico da Aba 01">
            <span>Siglas técnicas:</span>
            <FiscalTooltip
              term="DEP-6"
              align="left"
              explanation="Nunca presume cClassTrib 000001 silenciosamente em Simples Nacional (CRT 1) sem confirmação explícita."
            />
            <FiscalTooltip
              term="DAG"
              explanation="Orquestrador em grafo acíclico: extração XML → RFB RTC → ICMS/PR → créditos 3 camadas → 4 regimes."
            />
            <FiscalTooltip
              term="ADRC-ST"
              explanation="Ressarcimento, recuperação ou complemento do ICMS-ST no Paraná (NPF 052/2018)."
            />
            <FiscalTooltip
              term="cClassTrib"
              explanation="Código de classificação tributária de 6 dígitos da LC 214/2025 para IBS/CBS."
            />
          </div>

          {/* ─── CAMADA 2: 4 ABAS INTERNAS ACESSÍVEIS ─── */}
          <div
            role="tablist"
            aria-label="Seções analíticas da Auditoria de Entrada"
            className="st-aba01-tabs"
            onKeyDown={(e) => {
              const ordem: Array<'resumo' | 'itens' | 'erp' | 'comparativo'> = [
                'resumo',
                'itens',
                'erp',
                'comparativo',
              ];
              const idx = ordem.indexOf(abaCamada2);
              let prox: number | null = null;
              if (e.key === 'ArrowRight') prox = (idx + 1) % ordem.length;
              else if (e.key === 'ArrowLeft') prox = (idx - 1 + ordem.length) % ordem.length;
              else if (e.key === 'Home') prox = 0;
              else if (e.key === 'End') prox = ordem.length - 1;
              if (prox !== null) {
                e.preventDefault();
                const proxId = ordem[prox];
                setAbaCamada2(proxId);
                (e.currentTarget as HTMLDivElement)
                  .querySelector<HTMLButtonElement>(`[data-camada2-tab="${proxId}"]`)
                  ?.focus();
              }
            }}
          >
            {(
              [
                { id: 'resumo', label: 'Resumo & Guias' },
                { id: 'itens', label: `Itens da NF-e (${extractedInvoice.itens.length})` },
                { id: 'erp', label: `Saída ERP (DE→PARA) (${relatorioDeParaEntrada?.itens.length ?? 0})` },
                { id: 'comparativo', label: 'Comparativo 4 Regimes' },
              ] as const
            ).map((t) => {
              const ativo = abaCamada2 === t.id;
              return (
                <button
                  key={t.id}
                  id={`aba01-tab-${t.id}`}
                  data-camada2-tab={t.id}
                  type="button"
                  role="tab"
                  aria-selected={ativo}
                  aria-controls={ativo ? `aba01-panel-${t.id}` : undefined}
                  tabIndex={ativo ? 0 : -1}
                  onClick={() => setAbaCamada2(t.id)}
                  className={`st-aba01-tab ${ativo ? 'is-active' : ''}`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          {abaCamada2 === 'resumo' && (
            <div id="aba01-panel-resumo" role="tabpanel" aria-labelledby="aba01-tab-resumo">
              <DemonstrativoIncidenciasCard
                key={`${empresaAtiva?.id || 'sem-empresa'}-${extractedInvoice?.identificacao?.chaveAcesso || extractedInvoice?.identificacao?.numero || 'nfe'}`}
                demonstrativo={demonstrativoIncidencias}
                onExportarExecutivo={handleDownloadReport}
                onExportarCsvErp={() => handleDownloadReport('csv')}
                exportLoading={pdfLoading}
                ocultarAlertaCnpj={Boolean(divergenciaCnpjDestinatario)}
                perfilSaidaProjetada={perfilOperacao}
                onPrepararGuiaGrPr={handlePrepararGuiaGrPr}
              />

              <GuiaRecolhimentoPrDrawer
                aberto={Boolean(guiaGrPrChaveAtiva && demonstrativoIncidencias)}
                onFechar={handleFecharGuiaGrPr}
                guia={
                  demonstrativoIncidencias?.guiasAPagar.find(
                    (g) =>
                      `${g.tributo}|${g.documento}|${g.itensAbrangidos.join(',')}` ===
                      guiaGrPrChaveAtiva
                  ) ?? null
                }
                demonstrativo={demonstrativoIncidencias}
                dataEntradaFisicaPR={dataEntradaFisicaPR}
                onAlterarDataEntradaFisicaPR={setDataEntradaFisicaPR}
                empresaId={empresaAtiva?.id}
                empresaCnpj={empresaAtiva?.cnpj}
                empresaInscricaoEstadual={empresaAtiva?.inscricaoEstadual || undefined}
                feriadosMunicipaisDdMm={
                  empresaAtiva?.feriadosMunicipais ??
                  ((empresaAtiva?.metadata as { feriadosMunicipais?: string[] } | null)?.feriadosMunicipais) ??
                  undefined
                }
                empresaCodigoMunicipioIbge={
                  empresaAtiva?.codigoMunicipioIbge || empresaAtiva?.municipioIbge || undefined
                }
                empresaMunicipio={
                  ((empresaAtiva?.metadata as { endereco?: { municipio?: string } } | null)?.endereco?.municipio) ||
                  undefined
                }
                empresaUf={empresaAtiva?.uf || 'PR'}
                destinatarioXmlCMun={extractedInvoice?.destinatario?.cMun}
                destinatarioXmlXMun={extractedInvoice?.destinatario?.xMun || extractedInvoice?.destinatario?.municipio}
              />

              <AuditoriaDifalResumoCard
                apuracaoDifalNota={apuracaoDifalNota}
                demonstrativoDifalPR={demonstrativoDifalPR}
                expandirDemonstrativoDifal={expandirDemonstrativoDifal}
                setExpandirDemonstrativoDifal={setExpandirDemonstrativoDifal}
                notasDifalSessao={notasDifalSessao}
                somatorioConsolidadoNotas={somatorioConsolidadoNotas}
                itemDifalSelecionado={itemDifalSelecionado}
                setItemDifalSelecionado={setItemDifalSelecionado}
                onExportarRelatorio={handleDownloadReport}
                pdfLoading={pdfLoading}
              />

              <AuditoriaBarraExportacao
                section="cpc16_card"
                extractedInvoice={extractedInvoice}
                consolidadoCPC16={consolidadoCPC16}
                regime={regime}
                setModalCusto={setModalCusto}
                handleEnviarParaPrecificacao={handleEnviarParaPrecificacao}
                handleEnviarParaErp={handleEnviarParaErp}
                selectedIndices={selectedIndices}
                notaAuditadaSessao={notaAuditadaSessao}
                cteFobData={cteFobData}
                handleUploadCteFob={handleUploadCteFob}
              />
            </div>
          )}

          {abaCamada2 === 'itens' && (
            <div id="aba01-panel-itens" role="tabpanel" aria-labelledby="aba01-tab-itens">
              <TabelaItensExtracao
                itens={extractedInvoice.itens}
                selectedIndices={selectedIndices}
                onToggleSelect={handleToggleSelect}
                onSelectAll={handleSelectAll}
                onDeselectAll={handleDeselectAll}
                onSelectSensitivesOnly={handleSelectOnlySensitive}
                onSelectOnlySensitive={handleSelectOnlySensitive}
                disabled={isAuditing}
                onPrecificarItem={(item) => handleEnviarParaPrecificacao([item])}
                onParametrizarItem={(item) => handleEnviarParaErp([item], false)}
                onParametrizarSelecionados={(itens) => handleEnviarParaErp(itens, false)}
                destinacaoPorItem={destinacaoPorItem}
                onAlterarDestinacaoItem={handleAlterarDestinacaoItem}
                destinacaoPadrao={destinacaoPadrao}
                diagnosticosDifal={apuracaoDifalNota?.itensDiagnostico}
                itensAuditadosMap={auditadosPorMap}
                dataset={datasetSaneamento}
                marco={marcoSaneamento}
                onAplicarSaneamentoNcm={handleAplicarSaneamentoNcm}
                onReverterSaneamentoNcm={handleReverterSaneamentoNcm}
                buscaInicial={buscaRapidaAuditoria}
              />
            </div>
          )}

          {abaCamada2 === 'erp' && (
            <div id="aba01-panel-erp" role="tabpanel" aria-labelledby="aba01-tab-erp" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <PainelEnquadramentoV4Card
                invoice={extractedInvoice}
                itensAuditados={notaAuditadaSessao?.itens}
                selectedIndices={selectedIndices}
                regimeAdquirente={regime}
                crtDestinatario={crtDestinatario}
                destinacaoPadrao={destinacaoPadrao}
                destinacaoPorItem={destinacaoPorItem}
                statusExtincaoRtc={statusExtincaoRtc}
                onEnviarCaminho1Cpc16={(itensCaminho1) => handleEnviarParaPrecificacao(itensCaminho1)}
                onEnviarCaminho2Erp={(itensCaminho2, ctxV4) =>
                  handleEnviarParaErp(itensCaminho2, false, ctxV4)
                }
              />
              {relatorioDeParaEntrada && relatorioDeParaEntrada.itens.length > 0 && (
                <PainelDeParaFiscal
                  relatorio={relatorioDeParaEntrada}
                  titulo="Painel De-Para de Conformidade — Auditoria de Entrada (XML)"
                  onExportar={handleExportarDePara}
                  exportandoFormato={exportandoDeParaFormato}
                  erroExportacao={erroExportacaoDePara}
                  onAcaoItem={handleAcaoItemDePara}
                  labelAcaoItem="Parametrizar no ERP"
                  sentidoDocumento={sentidoDocumentoEntrada}
                  acertosPersistidos={acertosEfetivosPorChave}
                  salvandoItemChave={salvandoChave}
                  onEscolherSugestao={handleEscolherSugestaoEntrada}
                  onConfirmarCamposGranulares={handleConfirmarCamposGranularesEntrada}
                  onReverterAcerto={handleReverterAcertoEntrada}
                />
              )}
            </div>
          )}

          {abaCamada2 === 'comparativo' && (
            <div id="aba01-panel-comparativo" role="tabpanel" aria-labelledby="aba01-tab-comparativo" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {resultadoOrquestracao ? (
                <ProgressiveSection
                  id="sec-orquestracao-dag"
                  title="Orquestrador Fiscal DAG & Paridade RFB RTC"
                  subtitle="Validação de schema XML, motor oficial RFB RTC, créditos em 3 camadas e comparativo 4 regimes"
                  currentLevel={nivel}
                  minLevel="operacional"
                >
                  <AuditoriaBarraExportacao
                    section="dag_body"
                    resultadoOrquestracao={resultadoOrquestracao}
                    handleEnviarCustoEfetivoParaPrecificacao={handleEnviarCustoEfetivoParaPrecificacao}
                  />
                </ProgressiveSection>
              ) : (
                <div
                  className="card"
                  style={{
                    padding: 16,
                    background: 'var(--bg-surface-subtle)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 8,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 12,
                  }}
                >
                  <div>
                    <strong style={{ fontSize: 13.5, color: 'var(--ink)' }}>
                      Comparativo 4 Regimes &amp; Orquestrador DAG
                    </strong>
                    <p className="hint" style={{ margin: '4px 0 0', fontSize: 12 }}>
                      Execute a orquestração DAG para comparar Simples Tradicional, Simples Híbrido, Lucro Presumido e Lucro Real com RFB RTC.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleExecutarOrquestracaoCompleta}
                    disabled={isOrquestrando || !file}
                    className="st-btn-secondary st-touch-target"
                    style={{ minHeight: '44px' }}
                  >
                    {isOrquestrando ? 'Orquestrando DAG...' : 'Executar Orquestração Completa'}
                  </button>
                </div>
              )}

              <AuditoriaBarraExportacao
                section="motor_ia"
                extractedInvoice={extractedInvoice}
                selectedIndices={selectedIndices}
                motor={motor}
                setMotor={setMotor}
                modeloOllama={modeloOllama}
                setModeloOllama={setModeloOllama}
                isAuditing={isAuditing}
                auditElapsedTime={auditElapsedTime}
                auditError={auditError}
                setAuditError={setAuditError}
                handleAuditSubmit={handleAuditSubmit}
              />
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
       * ETAPA FINAL: Apresentação dos Resultados Auditados e ERP
       * ========================================================================= */}
      <AuditoriaBarraExportacao
        section="resultado_e_modal"
        auditResult={auditResult}
        extractedInvoice={extractedInvoice}
        notaAuditadaSessao={notaAuditadaSessao}
        handleReturnToSelection={handleReturnToSelection}
        handleResetToUpload={handleResetToUpload}
        handleDownloadReport={handleDownloadReport}
        onExportarDePara={handleExportarDePara}
        exportandoDeParaFormato={exportandoDeParaFormato}
        pdfLoading={pdfLoading}
        pdfError={pdfError}
        relatorioBloqueadoHardcoded={relatorioBloqueadoHardcoded}
        modalCusto={modalCusto}
        setModalCusto={setModalCusto}
        consolidadoCPC16={consolidadoCPC16}
        regime={regime}
        finalidade={finalidade}
      />

      {extractedInvoice && auditResult && relatorioDeParaEntrada && relatorioDeParaEntrada.itens.length > 0 && (
        <div id="auditoria-depara-pos-audit" tabIndex={-1}>
          <PainelDeParaFiscal
            relatorio={relatorioDeParaEntrada}
            titulo="Painel De-Para de Conformidade — Auditoria de Entrada (XML)"
            onExportar={handleExportarDePara}
            exportandoFormato={exportandoDeParaFormato}
            erroExportacao={erroExportacaoDePara}
            onAcaoItem={handleAcaoItemDePara}
            labelAcaoItem="Parametrizar no ERP"
            sentidoDocumento={sentidoDocumentoEntrada}
            acertosPersistidos={acertosEfetivosPorChave}
            salvandoItemChave={salvandoChave}
            onEscolherSugestao={handleEscolherSugestaoEntrada}
            onConfirmarCamposGranulares={handleConfirmarCamposGranularesEntrada}
            onReverterAcerto={handleReverterAcertoEntrada}
          />
        </div>
      )}

      {/* Fundamentação Normativa Consolidada da Auditoria de Entrada (Marco 1) */}
      <div style={{ marginTop: 20 }}>
        <LegalCitationBlock
          citations={citacoesNormativasAuditoria}
          currentLevel={nivel}
          title="Fundamentação Normativa — Auditoria de Entrada (RICMS/PR, NPF 052/2018, SEFA/PR 48/2026 & LC 214/2025)"
          defaultCollapsed={true}
        />
      </div>

      {/* ---------------- STICKY ACTION BAR PERSISTENTE (WCAG AA — EXATAMENTE 1 CTA PRIMÁRIO) ---------------- */}
      {extractedInvoice && (
        <StickyActionBar
          visible={Boolean(extractedInvoice)}
          screenState={resultadoOrquestracao || auditResult ? 'audited' : 'staged'}
          summary={{
            itemCount: ssotAuditoria.totalItens,
            selectedCount: selectedIndices.size,
            totalValueBrl: extractedInvoice.resumoFinanceiro?.vNF || (extractedInvoice as any).totais?.vNF || 0,
            riskCount: ssotAuditoria.totalGlosasSsot,
          }}
          primaryAction={{
            label: 'Avançar para Precificação →',
            onClick: () => {
              if (resultadoOrquestracao) {
                handleEnviarCustoEfetivoParaPrecificacao();
              } else {
                handleEnviarParaPrecificacao(extractedInvoice.itens);
              }
            },
            disabled: extractedInvoice.itens.length === 0,
          }}
          secondaryActions={
            resultadoOrquestracao || auditResult
              ? [
                  {
                    id: 'revisar-criticas',
                    label: `Revisar Críticas (${ssotAuditoria.totalGlosasSsot})`,
                    onClick: () => {
                      if (auditResult) {
                        const alvo = document.getElementById('auditoria-depara-pos-audit');
                        alvo?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
                        alvo?.focus();
                      } else {
                        setAbaCamada2('resumo');
                      }
                    },
                    variant: 'outline',
                  },
                  {
                    id: 'novo-arquivo',
                    label: 'Novo Arquivo',
                    onClick: handleResetToUpload,
                    variant: 'ghost',
                  },
                ]
              : [
                  {
                    id: 'executar-orquestracao-sec',
                    label: isOrquestrando ? 'Orquestrando DAG...' : 'Executar Orquestração Completa',
                    onClick: handleExecutarOrquestracaoCompleta,
                    disabled: isOrquestrando || !file,
                    variant: 'outline',
                  },
                  {
                    id: 'auditar-ia-selecionados',
                    label: 'Auditar Selecionados (IA)',
                    onClick: handleAuditSubmit,
                    disabled: isAuditing || selectedIndices.size === 0,
                    variant: 'outline',
                  },
                ]
          }
          statusMessage={
            isOrquestrando
              ? 'Executando Orquestrador DAG RFB...'
              : isAuditing
              ? 'Executando auditoria pericial por IA...'
              : undefined
          }
        />
      )}
      </div>
    </div>
  );
}
