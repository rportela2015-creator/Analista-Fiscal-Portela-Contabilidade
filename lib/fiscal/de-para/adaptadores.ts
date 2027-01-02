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
import type {
  DivergenciaCnpjDestinatario,
  ItemDeParaFiscal,
  RelatorioDeParaConsolidado,
} from '../../types/de-para-fiscal';
import {
  gerarChaveProdutoSaneamento,
  type DecisaoSaneamentoProduto,
} from '../../types/persistencia-fiscal';
import { validarClassTribOficial } from '../reforma-tabela-oficial';
import { detectarConflitoNaturezaPreparo } from '../sugestor-classificacao';
import { consultarMetadadosCbenefPr } from '../../engine/tabelas-pr';
import {
  normalizarDestinacaoParaCfopEntrada,
  resolverCfopEntradaEscrituracao,
} from '../../cfop-resolver';
import {
  consolidarRelatorioDePara,
  construirItemDePara,
  projetarEspelhoItemRelatorio,
  type MetadadosConsolidacaoDePara,
} from './builder-de-para';
import type { RegApIbsCbsSn, VigenciaReformaTributaria } from '../contexto-temporal-regime';
import { calcularResumoKpisDePara, determinarSeveridadeConsolidada } from './regras-desconformidade';

export interface ContextoComumAdaptadorDePara {
  empresaId?: string;
  empresaRazaoSocial?: string;
  empresaCnpj?: string;
  regimeTributario?: string;
  regApIBSCBSSN?: RegApIbsCbsSn;
  ufOrigem?: string;
  ufDestino?: string;
  anoCalendario?: number;
  dataFatoGerador?: string;
  vigencia?: VigenciaReformaTributaria;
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
  finalidadeOperacao?: string;
  indFinal?: 0 | 1;
  destinatarioContribuinte?: boolean;
  stForcado?: boolean;
  consultaSefaPr48_2026Override?: boolean;
  divergenciaCnpjDestinatario?: DivergenciaCnpjDestinatario;
  rastreabilidadeSnapshot?: MetadadosConsolidacaoDePara['rastreabilidadeSnapshot'];
}

function ehCfopSaidaValido(cfop?: string | null): boolean {
  return /^[567]\d{3}$/.test(limparDigitos(cfop));
}

function cfopSaidaCompativelComOperacao(
  cfop: string,
  interna: boolean,
  exportacao = false
): boolean {
  const d = limparDigitos(cfop);
  if (!/^[567]\d{3}$/.test(d)) return false;
  if (exportacao) return d.startsWith('7');
  return interna ? d.startsWith('5') : d.startsWith('6');
}

function derivarCrtPorRegimeSaida(regime?: string | null): '1' | '2' | '3' | '4' {
  const r = String(regime || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (r === 'mei') return '4';
  if (r === 'sn_sublimite' || r === 'simples_sublimite' || r === 'simples_excesso_sublimite') return '2';
  if (['simples', 'simples_hibrido', 'sn', 'sn_hibrido', 'simples_nacional'].includes(r)) return '1';
  return '3';
}

function cstCompativelComRegimeSaida(cst: string, regime?: string | null): boolean {
  const d = limparDigitos(cst);
  if (!d) return false;
  const r = String(regime || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const ehSimplesIcms = ['simples', 'simples_hibrido', 'sn', 'sn_hibrido', 'simples_nacional', 'mei'].includes(r);
  return ehSimplesIcms ? d.length === 3 : d.length === 2;
}

function ehSimplesSemOpcaoHibrida(regime?: string | null, modalidadeSimples?: string | null): boolean {
  const r = String(regime || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const mod = String(modalidadeSimples || '').trim().toLowerCase();
  if (r === 'simples_hibrido' || r === 'sn_hibrido' || mod === 'hibrido') return false;
  return ['simples', 'sn', 'simples_nacional', 'mei'].includes(r);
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
  const cfopSelBruto = limparDigitos(decisao.cfopSaidaSelecionado);
  const ehSaidaOuLote = item.trilha !== 'ENTRADA_XML';
  const cfopAtualItem = item.camposComparativos.find((c) => c.campo === 'CFOP')?.valorRecomendado || '';
  const cfopSel = ehSaidaOuLote
    ? ehCfopSaidaValido(cfopSelBruto) &&
      (!ehCfopSaidaValido(cfopAtualItem) || cfopSelBruto[0] === cfopAtualItem[0])
      ? cfopSelBruto
      : ''
    : cfopSelBruto;
  const cstSelBruto = limparDigitos(decisao.cstCsosnSaidaSelecionado);
  const cstSel = ehSaidaOuLote
    ? cstCompativelComRegimeSaida(cstSelBruto, item.aliquotasVigentes.regimeTributario)
      ? cstSelBruto
      : ''
    : cstSelBruto;
  const cBenefSel = String(decisao.cBenefSelecionado || '').trim().toUpperCase();
  const cstIpiSel = limparDigitos(decisao.cstIpiSelecionado);
  const cstPisSel = limparDigitos(decisao.cstPisCofinsSelecionado);
  const cClassSel = limparDigitos(decisao.cClassTribSelecionado);
  const cstIbsSel = limparDigitos(decisao.cstIbsCbsSelecionado);

  const checkCt = cClassSel.length === 6 ? validarClassTribOficial(cClassSel) : null;
  const enquadramentoPendente = !(checkCt?.valido || cClassSel.length === 6);
  const stStatus = item.aliquotasVigentes.stStatus;
  const cestDeveLimpar =
    !cestSel && (stStatus === 'EXCLUIDO_ST_PR' || stStatus === 'NAO_APLICAVEL');

  const confirmouTributosPrincipais =
    cfopSel.length === 4 && (cstSel.length === 2 || cstSel.length === 3) && !enquadramentoPendente;

  const ocorrenciasFiltradas = item.ocorrencias.filter((o) => {
    if (CODIGOS_OCORRENCIA_RESOLVIDOS_POR_ACERTO.has(o.codigo)) return false;
    if (o.codigo === 'ENQUADRAMENTO_IBS_CBS_PENDENTE' && !enquadramentoPendente) return false;
    if (o.codigo === 'CEST_AUSENTE_EM_ST' && (cestSel.length === 7 || cestDeveLimpar)) return false;
    if (o.codigo === 'INCOMPATIBILIDADE_CFOP_OPERACAO_UF' && cfopSel.length === 4) return false;
    if (
      o.codigo === 'INCOMPATIBILIDADE_CST_CSOSN_REGIME' &&
      (cstSel.length === 2 || cstSel.length === 3)
    ) {
      return false;
    }
    if (o.codigo === 'CONFLITO_CBENEF_REJEICAO_928' && cBenefSel) return false;
    if (o.codigo === 'COBERTURA_PARCIAL_TABELAS_PR' && confirmouTributosPrincipais) return false;
    return true;
  });

  const reformaAtual = item.aliquotasVigentes.reformaTributaria;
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

  const metaCbenef =
    cBenefSel && cBenefSel !== 'SEM_CBENEF'
      ? consultarMetadadosCbenefPr(cBenefSel)
      : null;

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
        return {
          ...c,
          valorRecomendado: cestSel,
          divergente: false,
          justificativa: 'CEST confirmado no catálogo de saneamento.',
        };
      }
      if (cestDeveLimpar) {
        return { ...c, valorRecomendado: '—', divergente: limparDigitos(c.valorAtual).length > 0 };
      }
    }
    if (c.campo === 'CFOP' && cfopSel.length === 4) {
      return {
        ...c,
        valorRecomendado: cfopSel,
        divergente: false,
        justificativa: 'CFOP de saída confirmado no catálogo de saneamento.',
      };
    }
    if (c.campo === 'CST/CSOSN' && (cstSel.length === 2 || cstSel.length === 3)) {
      return {
        ...c,
        valorRecomendado: cstSel,
        divergente: false,
        justificativa: 'CST/CSOSN ICMS confirmado no catálogo de saneamento.',
      };
    }
    if (c.campo === 'cBenef' && cBenefSel) {
      const textoEfd = metaCbenef?.ajusteEfd?.instrucao
        ? ` Registro ${metaCbenef.ajusteEfd.registro} EFD (COD_INF_ADIC=${metaCbenef.codigo}): ${metaCbenef.ajusteEfd.instrucao}`
        : '';
      return {
        ...c,
        valorRecomendado: cBenefSel,
        divergente: false,
        justificativa: `cBenef confirmado (${cBenefSel}).${textoEfd}`.trim(),
      };
    }
    if (c.campo === 'CST IBS/CBS') {
      return {
        ...c,
        valorRecomendado: cstIbsExibicao,
        divergente:
          enquadramentoPendente ||
          (c.valorAtual !== '—' &&
            cstIbsExibicao !== 'A_CONFIRMAR' &&
            cstIbsSel.length !== 3 &&
            c.valorAtual !== cstIbsExibicao),
      };
    }
    if (c.campo === 'cClassTrib') {
      return {
        ...c,
        valorRecomendado: cClassExibicao,
        divergente: enquadramentoPendente,
        justificativa: enquadramentoPendente
          ? 'DEP-6: enquadramento IBS/CBS pendente de confirmação oficial.'
          : 'Código cClassTrib oficial confirmado pelo contador (LC 214/2025).',
      };
    }
    return c;
  });

  if (/^(0[0-5]|49|5[0-5]|99)$/.test(cstIpiSel)) {
    const idxIpi = camposAtualizados.findIndex((c) => c.campo === 'CST IPI');
    const campoIpi = {
      campo: 'CST IPI',
      valorAtual: '—',
      valorRecomendado: cstIpiSel,
      divergente: false,
      justificativa: 'CST IPI oficial (2 dígitos, Decreto nº 7.212/2010) confirmado no catálogo.',
    };
    if (idxIpi >= 0) camposAtualizados[idxIpi] = { ...camposAtualizados[idxIpi], ...campoIpi };
    else camposAtualizados.push(campoIpi);
  }

  if (/^(0[1-9]|49|99)$/.test(cstPisSel)) {
    const idxPis = camposAtualizados.findIndex((c) => c.campo === 'CST PIS/COFINS');
    const campoPis = {
      campo: 'CST PIS/COFINS',
      valorAtual: item.aliquotasVigentes.pisCofinsOuSimples.cstPisCofins || '—',
      valorRecomendado: cstPisSel,
      divergente: false,
      justificativa: 'CST PIS/COFINS confirmado no catálogo de saneamento.',
    };
    if (idxPis >= 0) camposAtualizados[idxPis] = { ...camposAtualizados[idxPis], ...campoPis };
    else camposAtualizados.push(campoPis);
  }

  const playbookAtualizado = [...item.playbookConformidade];
  if (
    metaCbenef?.ajusteEfd?.instrucao &&
    !playbookAtualizado.some((p) => p.codigoAjusteEfd === metaCbenef.ajusteEfd?.registro && p.acao.includes(metaCbenef.codigo))
  ) {
    playbookAtualizado.push({
      ordem: playbookAtualizado.length + 1,
      responsavel: 'CONTABIL',
      codigoAjusteEfd: metaCbenef.ajusteEfd.registro || 'E115',
      acao: `Escriturar Registro ${metaCbenef.ajusteEfd.registro || 'E115'} na EFD ICMS/IPI com COD_INF_ADIC=${metaCbenef.codigo}.`,
      observacao: metaCbenef.ajusteEfd.instrucao,
    });
  }

  const itemReconciliado: ItemDeParaFiscal = {
    ...item,
    ...(item.ncmEscrituradoEntrada !== undefined
      ? { ncmEscrituradoEntrada: item.ncmEscrituradoEntrada }
      : {}),
    ncmRecomendado: ncmSaneado,
    severidade: determinarSeveridadeConsolidada(ocorrenciasFiltradas),
    ocorrencias: ocorrenciasFiltradas,
    camposComparativos: camposAtualizados,
    playbookConformidade: playbookAtualizado,
    aliquotasVigentes: {
      ...item.aliquotasVigentes,
      pisCofinsOuSimples: /^(0[1-9]|49|99)$/.test(cstPisSel)
        ? {
            ...item.aliquotasVigentes.pisCofinsOuSimples,
            cstPisCofins: cstPisSel,
          }
        : item.aliquotasVigentes.pisCofinsOuSimples,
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
  itemReconciliado.espelhoRelatorio = projetarEspelhoItemRelatorio(itemReconciliado);
  return itemReconciliado;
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
        empresaId: contexto.empresaId,
        regApIBSCBSSN: contexto.regApIBSCBSSN,
        custoCpc16: aud.custoCpc16,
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
        nFCI: aud.rawItem?.nFCI ?? trib?.nFCI,
        sentidoDocumento: 'ENTRADA_TERCEIRO',
        crtEmitente: aud.emitCrt,
        cnpjEmitente: aud.emitCnpj,
        crtDestinatario: aud.contextoEmpresa?.regimeMotor?.includes('simples') ? '1' : '3',
        cfopAtual: aud.cfopEntrada,
        cfopRecomendado:
          extrasDec?.cfopRecomendado ||
          aud.tributacaoEstadual?.cfopEntradaSugerido ||
          resolverCfopEntradaEscrituracao({
            cfopEmitente: aud.tributacaoEstadual?.cfopSaidaFornecedor || aud.cfopEntrada,
            destinacao: aud.destinacaoExplicita || 'revenda',
            ufOrigem: aud.ufOrigem || ufOrigem,
            ufDestino: aud.ufDestino || ufDestino,
            statusSt: aud.tributacaoEstadual?.diagnosticoDifal?.statusSt,
            cestDivergente: aud.tributacaoEstadual?.diagnosticoDifal?.cestDivergente,
            stRetidaIndevidamente: aud.tributacaoEstadual?.diagnosticoDifal?.stRetidaIndevidamente,
          }),
        cstOuCsosnAtual: aud.cstOuCsosnEntrada,
        cstOuCsosnRecomendado: extrasDec?.cstOuCsosnRecomendado,
        cestAtual: aud.cest,
        cestRecomendado: extrasDec?.cestRecomendado,
        cBenefAtual: aud.rawItem?.cBenef ?? (trib as { cBenef?: string } | undefined)?.cBenef,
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
        cstPisEntrada: trib?.cstPis,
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
        finalidadeOperacao:
          normalizarDestinacaoParaCfopEntrada(aud.destinacaoExplicita) || 'revenda',
        difalAplicavel: Boolean(aud.tributacaoEstadual?.diagnosticoDifal?.sujeitoDifal),
        marcoLegal: contexto.marcoLegal,
        reforma: contexto.reforma,
        consultaSefaPr48_2026Override: contexto.consultaSefaPr48_2026Override,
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
        nFCI: ext.nFCI ?? trib?.nFCI,
        sentidoDocumento: 'ENTRADA_TERCEIRO',
        crtEmitente: ext.crtEmitente,
        cfopAtual:
          resolverCfopEntradaEscrituracao({
            cfopEmitente: ext.cfop,
            destinacao: 'revenda',
            ufOrigem,
            ufDestino,
          }) || ext.cfop,
        cfopRecomendado:
          extrasDec?.cfopRecomendado ||
          resolverCfopEntradaEscrituracao({
            cfopEmitente: ext.cfop,
            destinacao: 'revenda',
            ufOrigem,
            ufDestino,
          }),
        cstOuCsosnAtual: trib?.cstIcms || trib?.csosn,
        cstOuCsosnRecomendado: extrasDec?.cstOuCsosnRecomendado,
        cestAtual: ext.cest,
        cestRecomendado: extrasDec?.cestRecomendado,
        cBenefAtual: ext.cBenef ?? (trib as { cBenef?: string } | undefined)?.cBenef,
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
        consultaSefaPr48_2026Override: contexto.consultaSefaPr48_2026Override,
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
      ...(contexto.empresaId ? { empresaId: contexto.empresaId } : {}),
      empresaRazaoSocial: contexto.empresaRazaoSocial || firstAud?.contextoEmpresa?.razaoSocial,
      empresaCnpj: contexto.empresaCnpj || firstAud?.contextoEmpresa?.cnpj,
      regimeTributario: regime,
      ...(contexto.regApIBSCBSSN !== undefined ? { regApIBSCBSSN: contexto.regApIBSCBSSN } : {}),
      ufOrigem,
      ufDestino,
      anoCalendario,
      dataFatoGerador,
      ...(contexto.vigencia ? { vigencia: contexto.vigencia } : {}),
      chaveNfe: contexto.chaveNfe || firstAud?.chaveNfe,
      ...(contexto.divergenciaCnpjDestinatario
        ? { divergenciaCnpjDestinatario: contexto.divergenciaCnpjDestinatario }
        : {}),
    },
    rastreabilidadeSnapshot: contexto.rastreabilidadeSnapshot,
  });
}

function ehParametrizacaoInput(
  item: ParametrizacaoItemInput | ParametrosErpItem
): item is ParametrizacaoItemInput {
  return (
    'codigoProduto' in item &&
    ('cfopSaidaSugerido' in item ||
      'cfopOrigem' in item ||
      'cstIcmsOrigem' in item ||
      'csosnOrigem' in item ||
      'beneficioIcmsPr' in item)
  );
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
  const interna = ufOrigem === ufDestino;
  const exportacao = ufDestino === 'EX';
  const crtSaidaPropria = derivarCrtPorRegimeSaida(regime);
  const destContribuinte =
    contexto.destinatarioContribuinte !== undefined
      ? contexto.destinatarioContribuinte
      : contexto.indFinal !== undefined
        ? contexto.indFinal !== 1
        : undefined;
  const simplesTradicionalDep6 = ehSimplesSemOpcaoHibrida(regime, contexto.modalidadeSimples);

  const resolverCfopSugeridoSaida = (
    cfopDecisao?: string | null,
    cfopItem?: string | null
  ): string | undefined => {
    const decDig = limparDigitos(cfopDecisao);
    if (
      decDig &&
      ehCfopSaidaValido(decDig) &&
      cfopSaidaCompativelComOperacao(decDig, interna, exportacao) &&
      contexto.stForcado === undefined &&
      destContribuinte !== false
    ) {
      return decDig;
    }
    const itemDig = limparDigitos(cfopItem);
    if (
      itemDig &&
      ehCfopSaidaValido(itemDig) &&
      cfopSaidaCompativelComOperacao(itemDig, interna, exportacao) &&
      contexto.stForcado === undefined &&
      destContribuinte !== false
    ) {
      return itemDig;
    }
    return undefined;
  };

  const itens: ItemDeParaFiscal[] = itensEntrada.map((it, idx) => {
    if (ehParametrizacaoInput(it)) {
      const aud = it.itemAuditado;
      const ncmAtual = limparDigitos(it.ncm);
      const ncmEscriturado = aud?.ncmEscrituradoEntrada ? limparDigitos(aud.ncmEscrituradoEntrada) : '';
      const codigoProd = it.codigoProduto || `PROD-${idx + 1}`;
      const dec = buscarDecisaoPersistida(contexto.decisoesPersistidas, {
        codigoProduto: codigoProd,
        ncmOriginal: ncmEscriturado || ncmAtual,
        descricao: it.descricao,
      });
      const extrasDec = camposExtrasDecisao(dec);
      const ncmRec = extrasDec?.ncmRecomendado || aud?.saneamentoNcm?.ncmSaneadoSaida || ncmAtual;
      const cstAtual = it.cstIcmsOrigem || it.csosnOrigem || '';
      const validSiscomex = verificarNcmValidoNoDataset(ncmAtual, contexto.ds);
      const cfopAtualBruto = limparDigitos(it.cfopOrigem || it.cfopSaidaSugerido);
      const cfopAtualPara = ehCfopSaidaValido(cfopAtualBruto)
        ? cfopAtualBruto
        : limparDigitos(it.cfopSaidaSugerido) || cfopAtualBruto;
      const cstDecValido =
        extrasDec?.cstOuCsosnRecomendado &&
        cstCompativelComRegimeSaida(extrasDec.cstOuCsosnRecomendado, regime)
          ? extrasDec.cstOuCsosnRecomendado
          : undefined;
      const temStItem =
        contexto.stForcado !== undefined
          ? contexto.stForcado
          : aud?.tributacaoEstadual?.sujeitoStPr === false
            ? false
            : Boolean(
                aud?.tributacaoEstadual?.sujeitoStPr ||
                  (Number(it.cest?.replace(/\D/g, '').length || 0) === 7 &&
                    !['5101', '5102', '6101', '6102', '5910', '6910', '5911', '6911'].includes(
                      limparDigitos(it.cfopOrigem || it.cfopSaidaSugerido)
                    ) &&
                    !['00', '20', '40', '41', '51', '101', '102', '400'].includes(limparDigitos(cstAtual))) ||
                  ['5401', '5403', '5405', '6401', '6403', '6404', '6405'].includes(
                    limparDigitos(it.cfopSaidaSugerido)
                  ) ||
                  ['10', '30', '60', '70', '201', '202', '203', '500'].includes(limparDigitos(cstAtual))
              );
      const cClassSugBruto = limparDigitos(it.cClassTribSugerido);
      const cClassPermitido =
        simplesTradicionalDep6 && (!cClassSugBruto || cClassSugBruto === '000001')
          ? ''
          : it.cClassTribSugerido;
      const cClassDecPermitido =
        simplesTradicionalDep6 &&
        extrasDec?.cClassTribRecomendado &&
        extrasDec.cClassTribRecomendado === '000001'
          ? undefined
          : extrasDec?.cClassTribRecomendado;

      const cfopSaidaEspecial = ['5152', '6152', '5551', '6551', '5910', '6910', '5911', '6911'].includes(cfopAtualPara)
        ? cfopAtualPara
        : undefined;
      const itemConstruido = construirItemDePara({
        id: `SAIDA_ERP-${idx + 1}-${codigoProd}`,
        trilha: 'SAIDA_ERP',
        empresaId: contexto.empresaId,
        regApIBSCBSSN: contexto.regApIBSCBSSN,
        custoCpc16: aud?.custoCpc16,
        codigoProduto: codigoProd,
        descricaoProduto: it.descricao,
        ...(ncmEscriturado ? { ncmEscrituradoEntrada: ncmEscriturado } : {}),
        ncmAtual,
        ncmRecomendado: ncmRec,
        ncmValidoSiscomex: validSiscomex,
        confiancaNcmPct: dec ? 98 : aud?.saneamentoNcm?.aderencia?.scoreAderencia,
        regimeTributario: regime,
        ufOrigem,
        ufDestino,
        dataFatoGerador,
        anoCalendario,
        origemMercadoria: aud?.origTabelaA,
        sentidoDocumento: 'SAIDA_PROPRIA',
        crtEmitente: crtSaidaPropria,
        finalidadeOperacao: contexto.finalidadeOperacao || aud?.destinacaoExplicita || 'comercializacao',
        destinatarioContribuinte: destContribuinte,
        stAplicada: temStItem,
        stForcado:
          contexto.stForcado !== undefined
            ? contexto.stForcado
            : aud?.tributacaoEstadual?.sujeitoStPr === false
              ? false
              : undefined,
        cfopAtual: cfopAtualPara,
        cfopRecomendado: resolverCfopSugeridoSaida(
          extrasDec?.cfopRecomendado,
          it.cfopSaidaSugerido || cfopSaidaEspecial
        ),
        cstOuCsosnAtual: cstAtual,
        cstOuCsosnRecomendado: cstDecValido,
        cestAtual: it.cest,
        cestRecomendado: extrasDec?.cestRecomendado,
        cBenefAtual: it.beneficioIcmsPr || (it as { cBenef?: string }).cBenef,
        cBenefRecomendado: extrasDec?.cBenefRecomendado,
        cstPisEntrada: aud?.rawItem?.tributos?.cstPis,
        cstIbsCbs: simplesTradicionalDep6 && !cClassPermitido ? '' : it.cstIbsCbsSugerido,
        cstIbsCbsRecomendado: cClassDecPermitido ? extrasDec?.cstIbsCbsRecomendado : undefined,
        cClassTrib: cClassPermitido,
        cClassTribRecomendado: cClassDecPermitido,
        enquadramentoIbsCbsPendente:
          simplesTradicionalDep6
            ? !cClassPermitido && !cClassDecPermitido
            : extrasDec !== null
              ? extrasDec.enquadramentoIbsCbsPendente
              : !cClassPermitido || aud?.tributacaoReforma?.enquadramentoPendente,
        requerConferenciaAnexoIX: aud?.tributacaoReforma?.requerConferenciaAnexoIX,
        marcoLegal: contexto.marcoLegal,
        reforma: contexto.reforma,
        consultaSefaPr48_2026Override: contexto.consultaSefaPr48_2026Override,
        ds: contexto.ds,
        cnaePrincipal: contexto.cnaePrincipal,
        cnaesSecundarios: contexto.cnaesSecundarios,
        atividade: contexto.atividade,
        modalidadeSimples: contexto.modalidadeSimples,
      });

      return dec ? reconciliarItemComDecisao(itemConstruido, dec) : itemConstruido;
    }

    const ncmAtual = limparDigitos(it.ncm);
    const cstAtual = it.cstIcms || it.csosn || '';
    const codigoProd = it.cProd || `PROD-${idx + 1}`;
    const descProd = it.xProd || it.descricaoNcm || 'Mercadoria ERP';
    const dec = buscarDecisaoPersistida(contexto.decisoesPersistidas, {
      codigoProduto: codigoProd,
      ncmOriginal: ncmAtual,
      descricao: descProd,
    });
    const extrasDec = camposExtrasDecisao(dec);
    const ncmRec = extrasDec?.ncmRecomendado || it.saneamentoNcm?.ncmSaneadoSaida || ncmAtual;
    const cstDecValido =
      extrasDec?.cstOuCsosnRecomendado &&
      cstCompativelComRegimeSaida(extrasDec.cstOuCsosnRecomendado, regime)
        ? extrasDec.cstOuCsosnRecomendado
        : undefined;
    const cClassSugBruto = limparDigitos(it.cClassTrib);
    const cClassPermitido =
      simplesTradicionalDep6 && (!cClassSugBruto || cClassSugBruto === '000001')
        ? ''
        : it.cClassTrib;

    const itemConstruido = construirItemDePara({
      id: `SAIDA_ERP-${idx + 1}-${it.cProd || ncmAtual}`,
      trilha: 'SAIDA_ERP',
      empresaId: contexto.empresaId,
      regApIBSCBSSN: contexto.regApIBSCBSSN,
      custoCpc16: it.custoCpc16,
      codigoProduto: codigoProd,
      descricaoProduto: descProd,
      ncmAtual,
      ncmRecomendado: ncmRec,
      ncmValidoSiscomex: verificarNcmValidoNoDataset(ncmAtual, contexto.ds),
      confiancaNcmPct: dec ? 98 : it.saneamentoNcm?.aderencia?.scoreAderencia,
      regimeTributario: regime,
      ufOrigem,
      ufDestino,
      dataFatoGerador,
      anoCalendario,
      sentidoDocumento: 'SAIDA_PROPRIA',
      crtEmitente: crtSaidaPropria,
      finalidadeOperacao: contexto.finalidadeOperacao || 'comercializacao',
      destinatarioContribuinte: destContribuinte,
      ...(contexto.stForcado !== undefined
        ? { stAplicada: contexto.stForcado, stForcado: contexto.stForcado }
        : {}),
      cfopAtual: it.cfop,
      cfopRecomendado: resolverCfopSugeridoSaida(extrasDec?.cfopRecomendado, undefined),
      cstOuCsosnAtual: cstAtual,
      cstOuCsosnRecomendado: cstDecValido,
      cestAtual: it.cest,
      cestRecomendado: extrasDec?.cestRecomendado,
      cBenefAtual: it.cBenef,
      cBenefRecomendado: extrasDec?.cBenefRecomendado,
      cstIbsCbs: simplesTradicionalDep6 && !cClassPermitido ? '' : it.cstIbsCbs,
      cstIbsCbsRecomendado:
        simplesTradicionalDep6 && extrasDec?.cClassTribRecomendado === '000001'
          ? undefined
          : extrasDec?.cstIbsCbsRecomendado,
      cClassTrib: cClassPermitido,
      cClassTribRecomendado:
        simplesTradicionalDep6 && extrasDec?.cClassTribRecomendado === '000001'
          ? undefined
          : extrasDec?.cClassTribRecomendado,
      enquadramentoIbsCbsPendente:
        simplesTradicionalDep6
          ? !cClassPermitido
          : extrasDec !== null
            ? extrasDec.enquadramentoIbsCbsPendente
            : !cClassPermitido || cClassPermitido === 'A_CONFIRMAR' || cClassPermitido === 'A CONFIRMAR',
      marcoLegal: contexto.marcoLegal,
      reforma: contexto.reforma,
      consultaSefaPr48_2026Override: contexto.consultaSefaPr48_2026Override,
      ds: contexto.ds,
      cnaePrincipal: contexto.cnaePrincipal,
      cnaesSecundarios: contexto.cnaesSecundarios,
      atividade: contexto.atividade,
      modalidadeSimples: contexto.modalidadeSimples,
    });

    return dec ? reconciliarItemComDecisao(itemConstruido, dec) : itemConstruido;
  });

  return consolidarRelatorioDePara(itens, {
    trilha: 'SAIDA_ERP',
    operacao: {
      ...(contexto.empresaId ? { empresaId: contexto.empresaId } : {}),
      empresaRazaoSocial: contexto.empresaRazaoSocial,
      empresaCnpj: contexto.empresaCnpj,
      regimeTributario: regime,
      ...(contexto.regApIBSCBSSN !== undefined ? { regApIBSCBSSN: contexto.regApIBSCBSSN } : {}),
      ufOrigem,
      ufDestino,
      anoCalendario,
      dataFatoGerador,
      ...(contexto.vigencia ? { vigencia: contexto.vigencia } : {}),
      chaveNfe: contexto.chaveNfe,
      ...(contexto.divergenciaCnpjDestinatario
        ? { divergenciaCnpjDestinatario: contexto.divergenciaCnpjDestinatario }
        : {}),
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
        (l.confiancaNcmPct ?? 100) < 85 ||
        detectarConflitoNaturezaPreparo(l.descricao, ncmBase).conflito ||
        Boolean(dec));

    const itemConstruido = construirItemDePara({
      id: `LOTE_CADASTRO-${l.id || idx + 1}-${l.codigo}`,
      trilha: 'LOTE_CADASTRO',
      empresaId: contexto.empresaId,
      regApIBSCBSSN: contexto.regApIBSCBSSN,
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
      consultaSefaPr48_2026Override: contexto.consultaSefaPr48_2026Override,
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
      ...(contexto.empresaId ? { empresaId: contexto.empresaId } : {}),
      empresaRazaoSocial: contexto.empresaRazaoSocial,
      empresaCnpj: contexto.empresaCnpj,
      regimeTributario: regime,
      ...(contexto.regApIBSCBSSN !== undefined ? { regApIBSCBSSN: contexto.regApIBSCBSSN } : {}),
      ufOrigem,
      ufDestino,
      anoCalendario,
      dataFatoGerador,
      ...(contexto.vigencia ? { vigencia: contexto.vigencia } : {}),
      ...(contexto.divergenciaCnpjDestinatario
        ? { divergenciaCnpjDestinatario: contexto.divergenciaCnpjDestinatario }
        : {}),
    },
    rastreabilidadeSnapshot: contexto.rastreabilidadeSnapshot,
  });
}
