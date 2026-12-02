/**
 * 3 Adaptadores Puros para o Relatório De-Para Unificado:
 *  - fromAuditoriaEntrada -> trilha ENTRADA_XML
 *  - fromParametrizacaoErp -> trilha SAIDA_ERP
 *  - fromLoteCsv -> trilha LOTE_CADASTRO
 *
 * 100% isomórfico; todos convergem para construirItemDePara + consolidarRelatorioDePara.
 */

import type { Dataset, Reforma } from '../../data';
import type { ExtractedItem, ParametrizacaoItemInput } from '../../extrator-nfe-types';
import type { ContextoSaidaLote, LinhaLoteErp } from '../../lote-erp';
import type { MarcoLegal } from '../../marco-legal';
import type { ParametrosErpItem } from '../../relatorio-erp';
import type { ItemFiscalAuditado } from '../../types/item-fiscal-auditado';
import type { ItemDeParaFiscal, RelatorioDeParaConsolidado } from '../../types/de-para-fiscal';
import {
  gerarChaveProdutoSaneamento,
  type DecisaoSaneamentoProduto,
} from '../../types/persistencia-fiscal';
import { validarClassTribOficial } from '../reforma-tabela-oficial';
import { detectarConflitoNaturezaPreparo } from '../sugestor-classificacao';
import {
  consolidarRelatorioDePara,
  construirItemDePara,
  type MetadadosConsolidacaoDePara,
} from './builder-de-para';
import { calcularResumoKpisDePara, determinarSeveridadeConsolidada } from './regras-desconformidade';

export interface ContextoComumAdaptadorDePara {
  empresaRazaoSocial?: string;
  empresaCnpj?: string;
  regimeTributario?: string;
  ufOrigem?: string;
  ufDestino?: string;
  anoCalendario?: number;
  dataFatoGerador?: string;
  chaveNfe?: string;
  marcoLegal?: MarcoLegal | null;
  reforma?: Reforma | null;
  ds?: Dataset | null;
  decisoesPersistidas?: Record<string, DecisaoSaneamentoProduto> | null;
  ncmOriginalPorId?: Record<number, string> | null;
  cnaePrincipal?: string;
  cnaesSecundarios?: string[];
  atividade?: string;
  modalidadeSimples?: string;
  rastreabilidadeSnapshot?: MetadadosConsolidacaoDePara['rastreabilidadeSnapshot'];
}

export type EntradaAuditoriaDePara =
  | ItemFiscalAuditado[]
  | {
    itensAuditados?: ItemFiscalAuditado[];
    itensExtraidos?: ExtractedItem[];
  };

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function extrairAno(ano?: number, data?: string): number {
  if (typeof ano === 'number' && Number.isFinite(ano) && ano >= 2020) return ano;
  if (data && /^\d{4}/.test(data)) return Number(data.slice(0, 4));
  return 2026;
}

function verificarNcmValidoNoDataset(ncmRaw: string, ds?: Dataset | null, fallback?: boolean): boolean {
  if (!ds?.byD8) return fallback ?? (limparDigitos(ncmRaw).length === 8 && !/^0{8}$/.test(limparDigitos(ncmRaw)));
  const d8 = limparDigitos(ncmRaw);
  return d8.length === 8 && ds.byD8.has(d8);
}

const CODIGOS_OCORRENCIA_RESOLVIDOS_POR_ACERTO = new Set([
  'NCM_INVALIDO_SISCOMEX',
  'ADERENCIA_SEMANTICA_NCM_BAIXA',
  'CONFLITO_NATUREZA_PREPARO_NCM',
  'NCM_ENTRADA_DIVERGENTE_NATUREZA',
]);

export function buscarDecisaoPersistida(
  decisoes: Record<string, DecisaoSaneamentoProduto> | null | undefined,
  params: { codigoProduto?: string | null; ncmOriginal?: string | null; descricao?: string | null }
): DecisaoSaneamentoProduto | undefined {
  if (!decisoes) return undefined;
  const chaveExata = gerarChaveProdutoSaneamento(params);
  if (Object.hasOwn(decisoes, chaveExata)) {
    return decisoes[chaveExata];
  }
  if (params.codigoProduto) {
    const chaveSemCod = gerarChaveProdutoSaneamento({
      codigoProduto: '',
      ncmOriginal: params.ncmOriginal,
      descricao: params.descricao,
    });
    if (Object.hasOwn(decisoes, chaveSemCod)) {
      return decisoes[chaveSemCod];
    }
  }
  return undefined;
}

export function reconciliarItemComDecisao(
  item: ItemDeParaFiscal,
  decisao?: DecisaoSaneamentoProduto | null
): ItemDeParaFiscal {
  if (!decisao) return item;

  const ncmSaneado = limparDigitos(decisao.ncmSaneadoSaida) || item.ncmRecomendado;
  const cestSel = limparDigitos(decisao.cestSelecionado);
  const cfopSel = limparDigitos(decisao.cfopSaidaSelecionado);
  const cstSel = limparDigitos(decisao.cstCsosnSaidaSelecionado);
  const cBenefSel = String(decisao.cBenefSelecionado || '').trim().toUpperCase();
  const cClassSel = limparDigitos(decisao.cClassTribSelecionado);
  const cstIbsSel = limparDigitos(decisao.cstIbsCbsSelecionado);

  const ocorrenciasFiltradas = item.ocorrencias.filter((o) => {
    if (CODIGOS_OCORRENCIA_RESOLVIDOS_POR_ACERTO.has(o.codigo)) return false;
    if (o.codigo === 'ENQUADRAMENTO_IBS_CBS_PENDENTE' && cClassSel.length === 6) return false;
    if (o.codigo === 'CEST_AUSENTE_EM_ST' && cestSel.length === 7) return false;
    return true;
  });

  const reformaAtual = item.aliquotasVigentes.reformaTributaria;
  const checkCt = cClassSel.length === 6 ? validarClassTribOficial(cClassSel) : null;
  const enquadramentoPendente = !(checkCt?.valido || cClassSel.length === 6);
  const reducaoIbsCbsPct =
    checkCt?.valido
      ? checkCt.reducaoOficialPct
      : enquadramentoPendente
        ? 0
        : reformaAtual.reducaoIbsCbsPct;
  const cClassExibicao =
    !enquadramentoPendente
      ? cClassSel
      : reformaAtual.requerConferenciaAnexoIX
        ? 'ANEXO_IX_PENDENTE'
        : 'A_CONFIRMAR';
  const cstIbsExibicao =
    cstIbsSel.length === 3
      ? cstIbsSel
      : !enquadramentoPendente && checkCt?.cstOficial
        ? checkCt.cstOficial
        : enquadramentoPendente
          ? 'A_CONFIRMAR'
          : reformaAtual.cstIbsCbs || '—';

  const stStatus = item.aliquotasVigentes.stStatus;
  const cestDeveLimpar =
    !cestSel && (stStatus === 'EXCLUIDO_ST_PR' || stStatus === 'NAO_APLICAVEL');

  const camposAtualizados = item.camposComparativos.map((c) => {
    if (c.campo === 'NCM') {
      const atualDig = limparDigitos(c.valorAtual);
      return {
        ...c,
        valorRecomendado: ncmSaneado,
        divergente: atualDig !== ncmSaneado,
        justificativa: decisao.justificativaLegal || 'NCM saneado por decisão persistida no catálogo.',
      };
    }
    if (c.campo === 'CEST') {
      if (cestSel.length === 7) {
        return { ...c, valorRecomendado: cestSel, divergente: limparDigitos(c.valorAtual) !== cestSel };
      }
      if (cestDeveLimpar) {
        return { ...c, valorRecomendado: '—', divergente: limparDigitos(c.valorAtual).length > 0 };
      }
    }
    if (c.campo === 'CFOP' && cfopSel.length === 4) {
      return { ...c, valorRecomendado: cfopSel, divergente: limparDigitos(c.valorAtual) !== cfopSel };
    }
    if (c.campo === 'CST/CSOSN' && (cstSel.length === 2 || cstSel.length === 3)) {
      return { ...c, valorRecomendado: cstSel, divergente: limparDigitos(c.valorAtual) !== cstSel };
    }
    if (c.campo === 'cBenef' && cBenefSel) {
      return { ...c, valorRecomendado: cBenefSel, divergente: c.valorAtual.toUpperCase() !== cBenefSel };
    }
    if (c.campo === 'CST IBS/CBS') {
      return {
        ...c,
        valorRecomendado: cstIbsExibicao,
        divergente: c.valorAtual !== '—' && cstIbsExibicao !== 'A_CONFIRMAR' && c.valorAtual !== cstIbsExibicao,
      };
    }
    if (c.campo === 'cClassTrib') {
      return {
        ...c,
        valorRecomendado: cClassExibicao,
        divergente: enquadramentoPendente || (c.valorAtual !== '—' && c.valorAtual !== cClassExibicao),
      };
    }
    return c;
  });

  return {
    ...item,
    ...(item.ncmEscrituradoEntrada !== undefined
      ? { ncmEscrituradoEntrada: item.ncmEscrituradoEntrada }
      : {}),
    ncmRecomendado: ncmSaneado,
    severidade: determinarSeveridadeConsolidada(ocorrenciasFiltradas),
    ocorrencias: ocorrenciasFiltradas,
    camposComparativos: camposAtualizados,
    aliquotasVigentes: {
      ...item.aliquotasVigentes,
      reformaTributaria: {
        ...reformaAtual,
        cstIbsCbs:
          cstIbsSel.length === 3
            ? cstIbsSel
            : !enquadramentoPendente && checkCt?.cstOficial
              ? checkCt.cstOficial
              : enquadramentoPendente
                ? ''
                : reformaAtual.cstIbsCbs,
        cClassTrib: !enquadramentoPendente ? cClassSel : '',
        reducaoIbsCbsPct,
        enquadramentoPendente,
      },
    },
  };
}

export function reconciliarRelatorioComAcertos(
  relatorio: RelatorioDeParaConsolidado,
  acertosPersistidos?: Record<string, DecisaoSaneamentoProduto> | null
): RelatorioDeParaConsolidado {
  if (!acertosPersistidos || Object.keys(acertosPersistidos).length === 0) {
    return relatorio;
  }

  let houveAlteracao = false;
  const itensAtualizados = relatorio.itens.map((item) => {
    const dec = buscarDecisaoPersistida(acertosPersistidos, {
      codigoProduto: item.codigoProduto,
      ncmOriginal: item.ncmEscrituradoEntrada || item.ncmAtual,
      descricao: item.descricaoProduto,
    });
    if (!dec) return item;
    houveAlteracao = true;
    return reconciliarItemComDecisao(item, dec);
  });

  if (!houveAlteracao) return relatorio;

  const baseKpis = calcularResumoKpisDePara(itensAtualizados);
  const total = baseKpis.totalItens;
  const percentualConformidade =
    total > 0 ? Math.round((baseKpis.conformes / total) * 10000) / 100 : 0;

  return {
    ...relatorio,
    itens: itensAtualizados,
    resumoKpis: {
      ...baseKpis,
      total,
      conforme: baseKpis.conformes,
      bloqueante: baseKpis.bloqueantes,
      alerta: baseKpis.alertas,
      pendenciaCobertura: baseKpis.pendenciasCobertura,
      percentualConformidade,
    },
  };
}

function camposExtrasDecisao(dec?: DecisaoSaneamentoProduto | null) {
  if (!dec) return null;
  const cClass = limparDigitos(dec.cClassTribSelecionado);
  const cstIbs = limparDigitos(dec.cstIbsCbsSelecionado);
  return {
    ncmRecomendado: limparDigitos(dec.ncmSaneadoSaida) || undefined,
    cestRecomendado: limparDigitos(dec.cestSelecionado) || undefined,
    cfopRecomendado: limparDigitos(dec.cfopSaidaSelecionado) || undefined,
    cstOuCsosnRecomendado: limparDigitos(dec.cstCsosnSaidaSelecionado) || undefined,
    cBenefRecomendado: String(dec.cBenefSelecionado || '').trim().toUpperCase() || undefined,
    cstIbsCbsRecomendado: cstIbs.length === 3 ? cstIbs : undefined,
    cClassTribRecomendado: cClass.length === 6 ? cClass : undefined,
    enquadramentoIbsCbsPendente: cClass.length !== 6,
  };
}

/**
 * Adaptador 1: Auditoria XML de Entrada -> trilha `ENTRADA_XML`.
 * Garante imutabilidade estrita de `ncmEscrituradoEntrada` (DE) vs. `ncmSaneadoSaida` (PARA).
 */
export function fromAuditoriaEntrada(
  entrada: EntradaAuditoriaDePara,
  contexto: ContextoComumAdaptadorDePara = {}
): RelatorioDeParaConsolidado {
  const itensAuditados: ItemFiscalAuditado[] = Array.isArray(entrada)
    ? entrada
    : entrada.itensAuditados || [];
  const itensExtraidos: ExtractedItem[] = Array.isArray(entrada)
    ? []
    : entrada.itensExtraidos || [];

  const firstAud = itensAuditados[0];
  const ufOrigem = (contexto.ufOrigem || firstAud?.ufOrigem || 'PR').toUpperCase();
  const ufDestino = (contexto.ufDestino || firstAud?.ufDestino || contexto.ufOrigem || 'PR').toUpperCase();
  const dataFatoGerador =
    contexto.dataFatoGerador ||
    firstAud?.contextoEmpresa?.dataFatoGerador ||
    firstAud?.dhEmi?.slice(0, 10) ||
    new Date().toISOString().slice(0, 10);
  const anoCalendario = extrairAno(contexto.anoCalendario, dataFatoGerador);
  const regime =
    contexto.regimeTributario || firstAud?.contextoEmpresa?.regimeMotor || 'real';

  const itens: ItemDeParaFiscal[] = [];

  if (itensAuditados.length > 0) {
    itensAuditados.forEach((aud, idx) => {
      const codigoProd = aud.cProd || `ITEM-${aud.nItem || idx + 1}`;
      const ncmEscriturado = aud.ncmEscrituradoEntrada || aud.ncm;
      const dec = buscarDecisaoPersistida(contexto.decisoesPersistidas, {
        codigoProduto: codigoProd,
        ncmOriginal: ncmEscriturado,
        descricao: aud.xProd,
      });
      const extrasDec = camposExtrasDecisao(dec);
      const ncmRecomendado =
        extrasDec?.ncmRecomendado || aud.saneamentoNcm?.ncmSaneadoSaida || ncmEscriturado;
      const trib = aud.rawItem?.tributos;
      const ader = aud.saneamentoNcm?.aderencia;
      const validSiscomex =
        aud.rawItem?.ncmValidoSiscomex !== undefined
          ? aud.rawItem.ncmValidoSiscomex
          : verificarNcmValidoNoDataset(ncmEscriturado, contexto.ds);

      const itemConstruido = construirItemDePara({
        id: `ENTRADA_XML-${aud.nItem || idx + 1}-${aud.cProd}`,
        trilha: 'ENTRADA_XML',
        codigoProduto: codigoProd,
        descricaoProduto: aud.xProd,
        ncmEscrituradoEntrada: ncmEscriturado,
        ncmAtual: ncmEscriturado,
        ncmRecomendado,
        ncmValidoSiscomex: validSiscomex,
        confiancaNcmPct: dec ? 98 : ader?.scoreAderencia,
        regimeTributario: aud.contextoEmpresa?.regimeMotor || regime,
        ufOrigem: aud.ufOrigem || ufOrigem,
        ufDestino: aud.ufDestino || ufDestino,
        dataFatoGerador: aud.dhEmi?.slice(0, 10) || dataFatoGerador,
        anoCalendario,
        origemMercadoria: aud.origTabelaA,
        crtEmitente: aud.emitCrt,
        crtDestinatario: aud.contextoEmpresa?.regimeMotor?.includes('simples') ? '1' : '3',
        cfopAtual: aud.cfopEntrada,
        cfopRecomendado: extrasDec?.cfopRecomendado || aud.tributacaoEstadual?.cfopEntradaSugerido,
        cstOuCsosnAtual: aud.cstOuCsosnEntrada,
        cstOuCsosnRecomendado: extrasDec?.cstOuCsosnRecomendado,
        cestAtual: aud.cest,
        cestRecomendado: extrasDec?.cestRecomendado,
        cBenefRecomendado: extrasDec?.cBenefRecomendado,
        aliqIcmsAplicadaPct: trib?.pICMS,
        stAplicada:
          Number(trib?.vICMSST || 0) > 0 ||
          Number(trib?.vICMSSTRet || 0) > 0 ||
          Number(trib?.pMVAST || 0) > 0 ||
          ['10', '30', '60', '70', '201', '202', '203', '500'].includes(
            limparDigitos(aud.cstOuCsosnEntrada)
          ),
        mvaAplicadaPct: trib?.pMVAST,
        valorIcmsSt: trib?.vICMSST ?? trib?.vICMSSTRet,
        cstIbsCbs: aud.tributacaoReforma?.cstIbsCbs,
        cstIbsCbsRecomendado: extrasDec?.cstIbsCbsRecomendado,
        cClassTrib: aud.tributacaoReforma?.cClassTrib,
        cClassTribRecomendado: extrasDec?.cClassTribRecomendado,
        enquadramentoIbsCbsPendente:
          extrasDec !== null
            ? extrasDec.enquadramentoIbsCbsPendente
            : aud.tributacaoReforma?.enquadramentoPendente,
        requerConferenciaAnexoIX: aud.tributacaoReforma?.requerConferenciaAnexoIX,
        diferimentoParcialArt28: aud.contextoEmpresa?.diferimentoParcialArt28,
        finalidadeOperacao: aud.destinacaoExplicita || 'revenda',
        difalAplicavel: Boolean(aud.tributacaoEstadual?.diagnosticoDifal?.sujeitoDifal),
        marcoLegal: contexto.marcoLegal,
        reforma: contexto.reforma,
        ds: contexto.ds,
        cnaePrincipal: contexto.cnaePrincipal,
        cnaesSecundarios: contexto.cnaesSecundarios,
        atividade: contexto.atividade,
        modalidadeSimples: contexto.modalidadeSimples,
      });

      itens.push(dec ? reconciliarItemComDecisao(itemConstruido, dec) : itemConstruido);
    });
  } else {
    itensExtraidos.forEach((ext, idx) => {
      const codigoProd = ext.cProd || `ITEM-${ext.index || idx + 1}`;
      const ncmEscriturado = ext.ncmOriginal || ext.ncm;
      const trib = ext.tributos;
      const dec = buscarDecisaoPersistida(contexto.decisoesPersistidas, {
        codigoProduto: codigoProd,
        ncmOriginal: ncmEscriturado,
        descricao: ext.xProd,
      });
      const extrasDec = camposExtrasDecisao(dec);

      const itemConstruido = construirItemDePara({
        id: `ENTRADA_XML-${ext.index || idx + 1}-${ext.cProd}`,
        trilha: 'ENTRADA_XML',
        codigoProduto: codigoProd,
        descricaoProduto: ext.xProd,
        ncmEscrituradoEntrada: ncmEscriturado,
        ncmAtual: ncmEscriturado,
        ncmRecomendado: extrasDec?.ncmRecomendado || ext.ncm,
        ncmValidoSiscomex: ext.ncmValidoSiscomex,
        confiancaNcmPct: dec ? 98 : undefined,
        regimeTributario: regime,
        ufOrigem,
        ufDestino,
        dataFatoGerador,
        anoCalendario,
        origemMercadoria: ext.origemTabelaA ?? ext.origemMercadoria ?? trib?.orig,
        crtEmitente: ext.crtEmitente,
        cfopAtual: ext.cfop,
        cfopRecomendado: extrasDec?.cfopRecomendado,
        cstOuCsosnAtual: trib?.cstIcms || trib?.csosn,
        cstOuCsosnRecomendado: extrasDec?.cstOuCsosnRecomendado,
        cestAtual: ext.cest,
        cestRecomendado: extrasDec?.cestRecomendado,
        cBenefRecomendado: extrasDec?.cBenefRecomendado,
        aliqIcmsAplicadaPct: trib?.pICMS,
        stAplicada: Number(trib?.vICMSST || 0) > 0 || Number(trib?.pMVAST || 0) > 0,
        mvaAplicadaPct: trib?.pMVAST,
        valorIcmsSt: trib?.vICMSST,
        cstIbsCbs: trib?.cstIbsCbs,
        cstIbsCbsRecomendado: extrasDec?.cstIbsCbsRecomendado,
        cClassTrib: trib?.cClassTrib,
        cClassTribRecomendado: extrasDec?.cClassTribRecomendado,
        enquadramentoIbsCbsPendente: extrasDec?.enquadramentoIbsCbsPendente,
        marcoLegal: contexto.marcoLegal,
        reforma: contexto.reforma,
        ds: contexto.ds,
        cnaePrincipal: contexto.cnaePrincipal,
        cnaesSecundarios: contexto.cnaesSecundarios,
        atividade: contexto.atividade,
        modalidadeSimples: contexto.modalidadeSimples,
      });

      itens.push(dec ? reconciliarItemComDecisao(itemConstruido, dec) : itemConstruido);
    });
  }

  return consolidarRelatorioDePara(itens, {
    trilha: 'ENTRADA_XML',
    operacao: {
      empresaRazaoSocial: contexto.empresaRazaoSocial || firstAud?.contextoEmpresa?.razaoSocial,
      empresaCnpj: contexto.empresaCnpj || firstAud?.contextoEmpresa?.cnpj,
      regimeTributario: regime,
      ufOrigem,
      ufDestino,
      anoCalendario,
      dataFatoGerador,
      chaveNfe: contexto.chaveNfe || firstAud?.chaveNfe,
    },
    rastreabilidadeSnapshot: contexto.rastreabilidadeSnapshot,
  });
}

function ehParametrizacaoInput(
  item: ParametrizacaoItemInput | ParametrosErpItem
): item is ParametrizacaoItemInput {
  return 'codigoProduto' in item && 'cfopSaidaSugerido' in item;
}

/**
 * Adaptador 2: Parametrização ERP -> trilha `SAIDA_ERP`.
 */
export function fromParametrizacaoErp(
  itensEntrada: (ParametrizacaoItemInput | ParametrosErpItem)[],
  contexto: ContextoComumAdaptadorDePara = {}
): RelatorioDeParaConsolidado {
  const ufOrigem = (contexto.ufOrigem || 'PR').toUpperCase();
  const ufDestino = (contexto.ufDestino || ufOrigem).toUpperCase();
  const dataFatoGerador = contexto.dataFatoGerador || new Date().toISOString().slice(0, 10);
  const anoCalendario = extrairAno(contexto.anoCalendario, dataFatoGerador);
  const regime = contexto.regimeTributario || 'presumido';

  const itens: ItemDeParaFiscal[] = itensEntrada.map((it, idx) => {
    if (ehParametrizacaoInput(it)) {
      const aud = it.itemAuditado;
      const ncmAtual = limparDigitos(it.ncm);
      const ncmRec = aud?.saneamentoNcm?.ncmSaneadoSaida || ncmAtual;
      const cstAtual = it.cstIcmsOrigem || it.csosnOrigem || '';
      const validSiscomex = verificarNcmValidoNoDataset(ncmAtual, contexto.ds);

      return construirItemDePara({
        id: `SAIDA_ERP-${idx + 1}-${it.codigoProduto}`,
        trilha: 'SAIDA_ERP',
        codigoProduto: it.codigoProduto || `PROD-${idx + 1}`,
        descricaoProduto: it.descricao,
        ncmAtual,
        ncmRecomendado: ncmRec,
        ncmValidoSiscomex: validSiscomex,
        confiancaNcmPct: aud?.saneamentoNcm?.aderencia?.scoreAderencia,
        regimeTributario: regime,
        ufOrigem,
        ufDestino,
        dataFatoGerador,
        anoCalendario,
        origemMercadoria: aud?.origTabelaA,
        crtEmitente: aud?.emitCrt,
        cfopAtual: it.cfopOrigem || it.cfopSaidaSugerido,
        cfopRecomendado: it.cfopSaidaSugerido,
        cstOuCsosnAtual: cstAtual,
        cestAtual: it.cest,
        cBenefAtual: it.beneficioIcmsPr,
        cstIbsCbs: it.cstIbsCbsSugerido,
        cClassTrib: it.cClassTribSugerido,
        enquadramentoIbsCbsPendente: !it.cClassTribSugerido || aud?.tributacaoReforma?.enquadramentoPendente,
        requerConferenciaAnexoIX: aud?.tributacaoReforma?.requerConferenciaAnexoIX,
        marcoLegal: contexto.marcoLegal,
        reforma: contexto.reforma,
      });
    }

    const ncmAtual = limparDigitos(it.ncm);
    const cstAtual = it.cstIcms || it.csosn || '';
    const ncmRec = it.saneamentoNcm?.ncmSaneadoSaida || ncmAtual;
    return construirItemDePara({
      id: `SAIDA_ERP-${idx + 1}-${it.cProd || ncmAtual}`,
      trilha: 'SAIDA_ERP',
      codigoProduto: it.cProd || `PROD-${idx + 1}`,
      descricaoProduto: it.xProd || it.descricaoNcm || 'Mercadoria ERP',
      ncmAtual,
      ncmRecomendado: ncmRec,
      ncmValidoSiscomex: verificarNcmValidoNoDataset(ncmAtual, contexto.ds),
      confiancaNcmPct: it.saneamentoNcm?.aderencia?.scoreAderencia,
      regimeTributario: regime,
      ufOrigem,
      ufDestino,
      dataFatoGerador,
      anoCalendario,
      cfopAtual: it.cfop,
      cstOuCsosnAtual: cstAtual,
      cestAtual: it.cest,
      cstIbsCbs: it.cstIbsCbs,
      cClassTrib: it.cClassTrib,
      enquadramentoIbsCbsPendente:
        !it.cClassTrib || it.cClassTrib === 'A_CONFIRMAR' || it.cClassTrib === 'A CONFIRMAR',
      marcoLegal: contexto.marcoLegal,
      reforma: contexto.reforma,
    });
  });

  return consolidarRelatorioDePara(itens, {
    trilha: 'SAIDA_ERP',
    operacao: {
      empresaRazaoSocial: contexto.empresaRazaoSocial,
      empresaCnpj: contexto.empresaCnpj,
      regimeTributario: regime,
      ufOrigem,
      ufDestino,
      anoCalendario,
      dataFatoGerador,
      chaveNfe: contexto.chaveNfe,
    },
    rastreabilidadeSnapshot: contexto.rastreabilidadeSnapshot,
  });
}

/**
 * Adaptador 3: Lote CSV -> trilha `LOTE_CADASTRO`.
 * Preserva DEP-6 (`cClassTrib === ''` quando pendente), sinaliza `confiancaNcm <= 85%` como ALERTA
 * e trava cobertura parcial PR com `PENDENCIA_COBERTURA`.
 */
export function fromLoteCsv(
  linhas: LinhaLoteErp[],
  contexto: Partial<ContextoSaidaLote> & ContextoComumAdaptadorDePara = {}
): RelatorioDeParaConsolidado {
  const firstLinha = linhas[0];
  const regime = contexto.regimeSaida || contexto.regimeTributario || firstLinha?.regimeSaida || 'presumido';
  const ufOrigem = (contexto.ufOrigem || firstLinha?.ufOrigem || 'PR').toUpperCase();
  const ufDestino = (contexto.ufDestino || firstLinha?.ufDestino || ufOrigem).toUpperCase();
  const dataFatoGerador =
    contexto.dataFatoGerador ||
    `${contexto.anoCalendario || 2026}-06-01`;
  const anoCalendario = extrairAno(contexto.anoCalendario, dataFatoGerador);

  const itens: ItemDeParaFiscal[] = linhas.map((l, idx) => {
    const codigoProd = l.codigo || `LOTE-${idx + 1}`;
    const ncmBase = limparDigitos(contexto.ncmOriginalPorId?.[l.id] || l.ncm);
    const validSiscomex = verificarNcmValidoNoDataset(ncmBase, contexto.ds);
    const dec = buscarDecisaoPersistida(contexto.decisoesPersistidas, {
      codigoProduto: codigoProd,
      ncmOriginal: ncmBase,
      descricao: l.descricao,
    });
    const extrasDec = camposExtrasDecisao(dec);
    const precisaSugestoes =
      Boolean(contexto.ds) &&
      (!validSiscomex ||
        (l.confiancaNcmPct ?? 100) <= 85 ||
        detectarConflitoNaturezaPreparo(l.descricao, ncmBase).conflito ||
        Boolean(dec));

    const itemConstruido = construirItemDePara({
      id: `LOTE_CADASTRO-${l.id || idx + 1}-${l.codigo}`,
      trilha: 'LOTE_CADASTRO',
      codigoProduto: codigoProd,
      descricaoProduto: l.descricao,
      ncmAtual: ncmBase,
      ncmRecomendado: extrasDec?.ncmRecomendado || limparDigitos(l.ncm) || ncmBase,
      ncmValidoSiscomex: validSiscomex,
      confiancaNcmPct: dec ? 98 : l.confiancaNcmPct,
      regimeTributario: l.regimeSaida || regime,
      ufOrigem: l.ufOrigem || ufOrigem,
      ufDestino: l.ufDestino || ufDestino,
      dataFatoGerador,
      anoCalendario,
      cfopAtual: l.cfopSaida,
      cfopRecomendado: extrasDec?.cfopRecomendado,
      cstOuCsosnAtual: l.cstOuCsosnIcms,
      cstOuCsosnRecomendado: extrasDec?.cstOuCsosnRecomendado,
      cBenefAtual: l.cBenefPr,
      cBenefRecomendado: extrasDec?.cBenefRecomendado,
      cestAtual: l.cest,
      cestRecomendado: extrasDec?.cestRecomendado,
      mvaAplicadaPct: l.mvaOriginalPct,
      cstIbsCbs: l.cstIbsCbs,
      cstIbsCbsRecomendado: extrasDec?.cstIbsCbsRecomendado,
      cClassTrib: l.cClassTrib,
      cClassTribRecomendado: extrasDec?.cClassTribRecomendado,
      enquadramentoIbsCbsPendente:
        extrasDec !== null
          ? extrasDec.enquadramentoIbsCbsPendente
          : Boolean(l.enquadramentoPendente || !l.cClassTrib),
      requerConferenciaAnexoIX: Boolean(l.requerConferenciaAnexoIX),
      finalidadeOperacao: l.finalidadeSaida || contexto.finalidadeSaida,
      marcoLegal: contexto.marcoLegal,
      reforma: contexto.reforma,
      ds: precisaSugestoes ? contexto.ds : undefined,
      cnaePrincipal: contexto.cnaePrincipal,
      cnaesSecundarios: contexto.cnaesSecundarios,
      atividade: contexto.atividade,
      modalidadeSimples: contexto.modalidadeSimples,
    });

    return dec ? reconciliarItemComDecisao(itemConstruido, dec) : itemConstruido;
  });

  return consolidarRelatorioDePara(itens, {
    trilha: 'LOTE_CADASTRO',
    operacao: {
      empresaRazaoSocial: contexto.empresaRazaoSocial,
      empresaCnpj: contexto.empresaCnpj,
      regimeTributario: regime,
      ufOrigem,
      ufDestino,
      anoCalendario,
      dataFatoGerador,
    },
    rastreabilidadeSnapshot: contexto.rastreabilidadeSnapshot,
  });
}
