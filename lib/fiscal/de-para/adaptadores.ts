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
  consolidarRelatorioDePara,
  construirItemDePara,
  type MetadadosConsolidacaoDePara,
} from './builder-de-para';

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
      const ncmEscriturado = aud.ncmEscrituradoEntrada || aud.ncm;
      const ncmRecomendado = aud.saneamentoNcm?.ncmSaneadoSaida || ncmEscriturado;
      const trib = aud.rawItem?.tributos;
      const ader = aud.saneamentoNcm?.aderencia;
      const validSiscomex =
        aud.rawItem?.ncmValidoSiscomex !== undefined
          ? aud.rawItem.ncmValidoSiscomex
          : verificarNcmValidoNoDataset(ncmEscriturado, contexto.ds);

      itens.push(
        construirItemDePara({
          id: `ENTRADA_XML-${aud.nItem || idx + 1}-${aud.cProd}`,
          trilha: 'ENTRADA_XML',
          codigoProduto: aud.cProd || `ITEM-${idx + 1}`,
          descricaoProduto: aud.xProd,
          ncmEscrituradoEntrada: ncmEscriturado,
          ncmAtual: ncmEscriturado,
          ncmRecomendado,
          ncmValidoSiscomex: validSiscomex,
          confiancaNcmPct: ader?.scoreAderencia,
          regimeTributario: aud.contextoEmpresa?.regimeMotor || regime,
          ufOrigem: aud.ufOrigem || ufOrigem,
          ufDestino: aud.ufDestino || ufDestino,
          dataFatoGerador: aud.dhEmi?.slice(0, 10) || dataFatoGerador,
          anoCalendario,
          origemMercadoria: aud.origTabelaA,
          crtEmitente: aud.emitCrt,
          crtDestinatario: aud.contextoEmpresa?.regimeMotor?.includes('simples') ? '1' : '3',
          cfopAtual: aud.cfopEntrada,
          cfopRecomendado: aud.tributacaoEstadual?.cfopEntradaSugerido,
          cstOuCsosnAtual: aud.cstOuCsosnEntrada,
          cestAtual: aud.cest,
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
          cClassTrib: aud.tributacaoReforma?.cClassTrib,
          enquadramentoIbsCbsPendente: aud.tributacaoReforma?.enquadramentoPendente,
          requerConferenciaAnexoIX: aud.tributacaoReforma?.requerConferenciaAnexoIX,
          diferimentoParcialArt28: aud.contextoEmpresa?.diferimentoParcialArt28,
          finalidadeOperacao: aud.destinacaoExplicita || 'revenda',
          difalAplicavel: Boolean(aud.tributacaoEstadual?.diagnosticoDifal?.sujeitoDifal),
          marcoLegal: contexto.marcoLegal,
          reforma: contexto.reforma,
        })
      );
    });
  } else {
    itensExtraidos.forEach((ext, idx) => {
      const ncmEscriturado = ext.ncmOriginal || ext.ncm;
      const trib = ext.tributos;
      itens.push(
        construirItemDePara({
          id: `ENTRADA_XML-${ext.index || idx + 1}-${ext.cProd}`,
          trilha: 'ENTRADA_XML',
          codigoProduto: ext.cProd || `ITEM-${idx + 1}`,
          descricaoProduto: ext.xProd,
          ncmEscrituradoEntrada: ncmEscriturado,
          ncmAtual: ncmEscriturado,
          ncmRecomendado: ext.ncm,
          ncmValidoSiscomex: ext.ncmValidoSiscomex,
          regimeTributario: regime,
          ufOrigem,
          ufDestino,
          dataFatoGerador,
          anoCalendario,
          origemMercadoria: ext.origemTabelaA ?? ext.origemMercadoria ?? trib?.orig,
          crtEmitente: ext.crtEmitente,
          cfopAtual: ext.cfop,
          cstOuCsosnAtual: trib?.cstIcms || trib?.csosn,
          cestAtual: ext.cest,
          aliqIcmsAplicadaPct: trib?.pICMS,
          stAplicada: Number(trib?.vICMSST || 0) > 0 || Number(trib?.pMVAST || 0) > 0,
          mvaAplicadaPct: trib?.pMVAST,
          valorIcmsSt: trib?.vICMSST,
          cstIbsCbs: trib?.cstIbsCbs,
          cClassTrib: trib?.cClassTrib,
          marcoLegal: contexto.marcoLegal,
          reforma: contexto.reforma,
        })
      );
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
    const ncmLimpo = limparDigitos(l.ncm);
    const validSiscomex = verificarNcmValidoNoDataset(ncmLimpo, contexto.ds);

    return construirItemDePara({
      id: `LOTE_CADASTRO-${l.id || idx + 1}-${l.codigo}`,
      trilha: 'LOTE_CADASTRO',
      codigoProduto: l.codigo || `LOTE-${idx + 1}`,
      descricaoProduto: l.descricao,
      ncmAtual: ncmLimpo,
      ncmRecomendado: ncmLimpo,
      ncmValidoSiscomex: validSiscomex,
      confiancaNcmPct: l.confiancaNcmPct,
      regimeTributario: l.regimeSaida || regime,
      ufOrigem: l.ufOrigem || ufOrigem,
      ufDestino: l.ufDestino || ufDestino,
      dataFatoGerador,
      anoCalendario,
      cfopAtual: l.cfopSaida,
      cstOuCsosnAtual: l.cstOuCsosnIcms,
      cBenefAtual: l.cBenefPr,
      cestAtual: l.cest,
      mvaAplicadaPct: l.mvaOriginalPct,
      cstIbsCbs: l.cstIbsCbs,
      cClassTrib: l.cClassTrib,
      enquadramentoIbsCbsPendente: Boolean(l.enquadramentoPendente || !l.cClassTrib),
      requerConferenciaAnexoIX: Boolean(l.requerConferenciaAnexoIX),
      finalidadeOperacao: l.finalidadeSaida || contexto.finalidadeSaida,
      marcoLegal: contexto.marcoLegal,
      reforma: contexto.reforma,
    });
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
