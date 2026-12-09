'use client';

import React, { useId, useState, useRef, useEffect, useMemo, useCallback } from 'react';
import type { Dataset, Reforma } from '@/lib/data';
import { loadDataset, loadReforma } from '@/lib/data';
import {
  loadMarcoLegal,
  type MarcoLegal,
  type RegimeTributario,
  type DestinacaoMercadoria,
  mapearCfopEntrada,
  listarFontesOficiaisMarcoLegal,
  detectarReducoesFiscaisPorNcm,
  calcularReducaoConvenioIcms,
  calcularDifalDetalhado,
  calcularDetalhamentoSimplesHibrido,
  obterFcpPorUf,
  type ResultadoDifalDetalhado,
} from '@/lib/marco-legal';
import {
  simular,
  sugerirAliquotasPrecificacao,
  calcularCustoAquisicaoReal,
  compararQuatroRegimes,
  ratearDespesasAcessoriaEFrete,
  determinarCfopVendaDestinatario,
  resolverTributosDestacadosEntrada,
  type ItemPreco,
  type ParamsPreco,
  type AliquotasSugeridas,
  type CrtEmitente,
  simularPrecificacaoDualStack2027PR,
  type CotacaoFornecedorPR,
} from '@/lib/precificacao';
import type { PrecificacaoItemInput } from '@/lib/extrator-nfe-types';
import {
  converterAuditadoParaPrecificacao,
  resolverContextoEmpresaNaData,
  type ItemFiscalAuditado,
} from '@/lib/types/item-fiscal-auditado';
import PrecificarEntradaCpc16Card from '@/components/precificar/PrecificarEntradaCpc16Card';
import PrecificarParametrosForm from '@/components/precificar/PrecificarParametrosForm';
import PrecificarSplitPaymentCard from '@/components/precificar/PrecificarSplitPaymentCard';
import PrecificarDualStack2027Card from '@/components/precificar/PrecificarDualStack2027Card';
import PrecificarAdrcStCard from '@/components/precificar/PrecificarAdrcStCard';
import PrecificarDrawerTecnico, {
  type DrawerTecnicoTabId,
} from '@/components/precificar/PrecificarDrawerTecnico';
import { type RegimeEmpresaAdrcSt } from '@/lib/engine/adrc-st-pr';
import { gerarHtmlLaudoPrecificacao } from '@/components/precificar/precificar-laudo-html';
import { useEmpresaAtiva } from '@/lib/hooks/useEmpresaAtiva';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import { useParametrosPrecificacao } from '@/lib/hooks/useParametrosPrecificacao';
import { useCenarioFiscalPersistido } from '@/lib/hooks/useCenarioFiscalPersistido';
import { useCatalogoSaneamento } from '@/lib/hooks/useCatalogoSaneamento';
import { buscarDecisaoPersistida } from '@/lib/fiscal/de-para/adaptadores';
import { normalizarCstIbsCbs } from '@/lib/fiscal/sugestor-classificacao';
import type { DecisaoSaneamentoProduto } from '@/lib/types/persistencia-fiscal';
import { obterFontesNormativasPorAba } from '@/lib/fiscal/fontes-normativas';
import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from '@/lib/engine/matriz-icms-pr';
import { compararCotacoesMesaMultiUf } from '@/lib/engine/tabelas-uf';
import {
  KpiStrip,
  StickyActionBar,
  ProgressiveSection,
  LegalCitationBlock,
  type KpiItemData,
  type NormativeCitation,
} from '@/components/ui';
import { formatarCnpj } from '@/lib/fiscal/perfil-tributario';
import { resolverCfopEntradaEscrituracao } from '@/lib/cfop-resolver';

export interface PrecificarProps {
  itensIniciais?: PrecificacaoItemInput[];
  itensAuditados?: ItemFiscalAuditado[];
}

export function calcularBeneficiosFiscaisItem(params: {
  ncm: string;
  cClassTrib?: string;
  cstIcms?: string;
  csosn?: string;
  temSt?: boolean;
  decisaoAtivaItem?: DecisaoSaneamentoProduto | null;
  audItemAtivo?: ItemFiscalAuditado | null;
  ufOrigem: string;
  ufDestino: string;
  convenioIcmsSelecionado: string;
  destinacao: DestinacaoMercadoria;
  regime: RegimeTributario;
  valorProdutoBruto: number;
  marco: MarcoLegal | null;
  ano: number;
}) {
  const {
    ncm,
    cClassTrib: cClassTribItem,
    cstIcms: cstIcmsItem,
    csosn,
    temSt,
    decisaoAtivaItem,
    audItemAtivo,
    ufOrigem,
    ufDestino,
    convenioIcmsSelecionado,
    destinacao,
    regime,
    valorProdutoBruto,
    marco,
    ano,
  } = params;
  const reducaoAuto = detectarReducoesFiscaisPorNcm(ncm, ufDestino, marco);
  const fcpDestino = obterFcpPorUf(ufDestino, marco);
  let fcpDestinoEfetivo = fcpDestino;

  let convenioEfetivo: string = convenioIcmsSelecionado;
  if (convenioEfetivo === 'auto') {
    if (reducaoAuto?.icms?.convenioCorrelato === 'CONV-ICMS-52-1991') {
      convenioEfetivo = 'conv_52_91_agricola';
    } else if (reducaoAuto?.icms?.convenioCorrelato === 'CONV-ICMS-100-1997') {
      convenioEfetivo = 'conv_100_97_60';
    } else {
      convenioEfetivo = 'nenhum';
    }
  }

  const dataRef = `${ano}-06-15`;
  const dadosPrOrig = ufOrigem.toUpperCase() === 'PR' ? resolverAliquotaPrBitemporal(ncm, dataRef) : null;
  const dadosPrDest = ufDestino.toUpperCase() === 'PR' ? resolverAliquotaPrBitemporal(ncm, dataRef) : null;
  const isInterna = ufOrigem.toUpperCase() === ufDestino.toUpperCase();
  const aliqNominal = isInterna
    ? (dadosPrOrig ? (dadosPrOrig.ehCombustivelMonofasico ? 0 : dadosPrOrig.aliquotaIcmsPct) : 18.0)
    : (['PR', 'SP', 'RJ', 'MG', 'RS', 'SC'].includes(ufOrigem.toUpperCase()) ? 12.0 : 7.0);
  let aliqEfetiva = aliqNominal;
  let pRedBC = 0;
  let diferimentoPct = 0;
  let cstIcms = cstIcmsItem || '00';
  let dispensaEstorno = true;
  let descricaoRegra = 'Tributação Integral de ICMS conforme alíquota padrão da UF.';
  let normaId = 'RICMS-PR-REGRA-GERAL';

  if (convenioEfetivo === 'conv_52_91_agricola') {
    const c = calcularReducaoConvenioIcms({
      tipoConvenio: 'CONV_52_91_MAQ_AGRICOLA',
      ufOrigem,
      ufDestino,
      aliqNominalIcmsPct: aliqNominal,
      marco,
    });
    aliqEfetiva = c.aliqEfetivaPct;
    pRedBC = c.pRedBC;
    cstIcms = c.cstSugerido;
    dispensaEstorno = c.dispensaEstornoEntrada;
    descricaoRegra = c.descricaoRegra;
    normaId = c.normaId;
  } else if (convenioEfetivo === 'conv_52_91_industrial') {
    const c = calcularReducaoConvenioIcms({
      tipoConvenio: 'CONV_52_91_MAQ_INDUSTRIAL',
      ufOrigem,
      ufDestino,
      aliqNominalIcmsPct: aliqNominal,
      marco,
    });
    aliqEfetiva = c.aliqEfetivaPct;
    pRedBC = c.pRedBC;
    cstIcms = c.cstSugerido;
    dispensaEstorno = c.dispensaEstornoEntrada;
    descricaoRegra = c.descricaoRegra;
    normaId = c.normaId;
  } else if (convenioEfetivo === 'conv_100_97_60') {
    const c = calcularReducaoConvenioIcms({
      tipoConvenio: 'CONV_100_97_INSUMO_AGRO',
      ufOrigem,
      ufDestino,
      aliqNominalIcmsPct: aliqNominal,
      marco,
    });
    aliqEfetiva = c.aliqEfetivaPct;
    pRedBC = c.pRedBC;
    cstIcms = c.cstSugerido;
    dispensaEstorno = c.dispensaEstornoEntrada;
    descricaoRegra = c.descricaoRegra;
    normaId = c.normaId;
  } else if (convenioEfetivo === 'conv_100_97_30') {
    pRedBC = 30.0;
    aliqEfetiva = Math.round(aliqNominal * 0.7 * 100) / 100;
    cstIcms = '20';
    dispensaEstorno = true;
    descricaoRegra = 'Convênio ICMS 100/1997: Redução de 30% na base de cálculo de insumos agropecuários com manutenção de créditos na entrada.';
    normaId = 'CONV-ICMS-100-1997';
  } else if (convenioEfetivo === 'diferimento_parcial_pr_12') {
    aliqEfetiva = 12.0;
    diferimentoPct = 38.4615;
    cstIcms = '51';
    dispensaEstorno = true;
    descricaoRegra = 'Art. 28 Anexo VIII RICMS/PR: Diferimento parcial de ICMS na saída interna B2B (carga tributária efetiva de 12%).';
    normaId = 'RICMS-PR-ART28-ANEXO-VIII';
  } else if (convenioEfetivo === 'diferimento_total_pr') {
    aliqEfetiva = 0.0;
    diferimentoPct = 100.0;
    cstIcms = '51';
    dispensaEstorno = true;
    descricaoRegra = 'Art. 31 Anexo VIII RICMS/PR: Diferimento total de 100% de ICMS para etapa subsequente (CST 51).';
    normaId = 'RICMS-PR-ART31-ANEXO-VIII';
  } else if (convenioEfetivo === 'cesta_basica_pr') {
    aliqEfetiva = 7.0;
    pRedBC = Math.round((1 - 7.0 / aliqNominal) * 10000) / 100;
    cstIcms = '20';
    dispensaEstorno = false;
    descricaoRegra = 'Item 6 Anexo II RICMS/PR: Redução de base de cálculo da cesta básica para carga de 7%. Exige estorno proporcional de créditos na entrada.';
    normaId = 'RICMS-PR-ANEXO-II-ISENCAO';
  }

  let csosnSugerido: string | undefined;
  const isStEncerrada = Boolean(
    temSt ||
      cstIcmsItem === '60' ||
      csosn === '500' ||
      audItemAtivo?.tributacaoEstadual?.sujeitoStPr
  );
  if ((regime === 'simples' || regime === 'simples_hibrido') && isStEncerrada) {
    convenioEfetivo = 'ST_RETIDA_ANTERIORMENTE';
    aliqEfetiva = 0;
    pRedBC = 0;
    diferimentoPct = 0;
    cstIcms = '500';
    csosnSugerido = '500';
    dispensaEstorno = true;
    fcpDestinoEfetivo = 0;
    descricaoRegra =
      'CSOSN 500 (ST retida anteriormente — cadeia encerrada; alíquota própria na saída 0%).';
    normaId = 'RICMS-PR-ANEXO-IX-ST';
  }

  const cClassTrib = decisaoAtivaItem
    ? decisaoAtivaItem.cClassTribSelecionado
    : cClassTribItem || reducaoAuto?.reforma?.cClassTrib || '';
  const enquadramentoPendente = !cClassTrib;
  const reducaoIbsCbsPct = reducaoAuto?.reforma?.reducaoIbsCbsPct ?? 0;
  const cstBruto =
    decisaoAtivaItem?.cstIbsCbsSelecionado ||
    audItemAtivo?.tributacaoReforma?.cstIbsCbs ||
    '';
  const cstNormalizado = normalizarCstIbsCbs(cstBruto, cClassTrib);
  const cstIbsCbs = enquadramentoPendente ? 'A_CONFIRMAR' : cstNormalizado || 'A_CONFIRMAR';
  const exigeTribRegular = reducaoIbsCbsPct > 0;
  const temaReforma =
    reducaoAuto?.reforma?.tema ||
    (enquadramentoPendente
      ? 'Enquadramento pendente de conferência na tabela oficial'
      : reducaoIbsCbsPct > 0
      ? 'Regime Diferenciado da Reforma'
      : 'Regime Regular Geral');

  let difalInfo: ResultadoDifalDetalhado | null = null;
  const exigeDifal = (destinacao === 'uso_consumo' || destinacao === 'ativo_imobilizado') && ufOrigem !== ufDestino;
  if (exigeDifal) {
    const metodologia = regime === 'simples' ? 'base_unica' : 'base_dupla';
    const aliqDestinoDifal = dadosPrDest ? dadosPrDest.aliquotaIcmsPct : 18.0;
    difalInfo = calcularDifalDetalhado({
      ncm,
      valorOperacao: valorProdutoBruto || 100,
      aliqInterestadualPct: aliqNominal,
      aliqInternaDestinoPct: aliqDestinoDifal,
      ufDestino,
      dataFatoGerador: dataRef,
      metodologia,
      incluirFcp: true,
      marco,
    });
  }

  return {
    reforma: {
      cClassTrib,
      cstIbsCbs,
      reducaoIbsCbsPct,
      exigeTribRegular,
      enquadramentoPendente,
      tema: temaReforma,
      normaId: reducaoAuto?.reforma?.normaId || 'LC214-ANEXOS-REDUCOES',
    },
    icms: {
      convenioSelecionado: convenioEfetivo,
      aliqNominalPct: aliqNominal,
      aliqEfetivaPct: aliqEfetiva,
      pRedBC,
      diferimentoPct,
      cstIcmsSugerido: cstIcms,
      ...(csosnSugerido ? { csosnSugerido } : {}),
      dispensaEstornoEntrada: dispensaEstorno,
      fcpDestinoPct: fcpDestinoEfetivo,
      descricaoRegra,
      normaId,
    },
    difal: difalInfo,
  };
}

/**
 * Etapa A3 (Descoberta 3): Gera as linhas do CSV em lote usando estritamente os atributos,
 * alíquotas e benefícios fiscais de CADA item do loop (sem vazar os campos do item em foco).
 */
export function gerarLinhasCsvPrecificacaoLote(params: {
  itensParaExportar: PrecificacaoItemInput[];
  loteAuditados?: ItemFiscalAuditado[];
  acertosPorChave?: Record<string, DecisaoSaneamentoProduto>;
  itemEmFocoIndex?: number;
  destinacao: DestinacaoMercadoria;
  ufOrigem: string;
  ufDestino: string;
  origemMercadoriaFallback: string;
  crtEmitenteFallback: CrtEmitente;
  modFreteFallback: '0' | '1' | '2' | '3' | '4' | '9';
  pisCofinsMonofasicoFallback: boolean;
  baseReduzidaSaidaPctFallback: number;
  tipoEstabelecimento: 'comercio' | 'industria';
  regime: RegimeTributario;
  documentoInidoneo: boolean;
  paramsPreco: ParamsPreco;
  custosFixosTotais: number;
  ano: number;
  rbt12: number;
  convenioIcmsSelecionado: string;
  hibridoComprasCreditoPct: number;
  hibridoMixB2bPct: number;
  reforma: Reforma;
  marco: MarcoLegal;
  dadosNcmPorItem?: Record<string, any>;
  overrides?: Partial<AliquotasSugeridas>;
}): string[] {
  const {
    itensParaExportar,
    loteAuditados,
    acertosPorChave,
    itemEmFocoIndex,
    destinacao,
    ufOrigem,
    ufDestino,
    origemMercadoriaFallback,
    crtEmitenteFallback,
    modFreteFallback,
    pisCofinsMonofasicoFallback,
    baseReduzidaSaidaPctFallback,
    tipoEstabelecimento,
    regime,
    documentoInidoneo,
    paramsPreco,
    custosFixosTotais,
    ano,
    rbt12,
    convenioIcmsSelecionado,
    hibridoComprasCreditoPct,
    reforma,
    marco,
    dadosNcmPorItem,
    overrides,
  } = params;

  const linhas: string[] = [];
  linhas.push([
    'Item',
    'Código',
    'Descrição',
    'NCM',
    'CFOP Saída',
    'CFOP Entrada Mapeado',
    'Destinação',
    'Regime Adquirente',
    'Ano',
    'Quantidade',
    'Valor Produtos (R$)',
    'Frete/Seguro/Outros (R$)',
    'Descontos (R$)',
    'Tributos Não Recuperáveis (R$)',
    'Impostos a Recuperar (R$)',
    'Custo Aquisição Real (R$)',
    'Custo Unitário (R$)',
    'Preço Venda Líquido (R$)',
    'Tributos Saída ICMS/DAS (R$)',
    'CBS Saída (R$)',
    'IBS Saída (R$)',
    'Preço Final Venda vNF (R$)',
    'Split Payment Retido (R$)',
    'Crédito B2B Transferido (R$)',
    'Custo Efetivo Cliente B2B (R$)',
    'Margem Contribuição Unitária (R$)',
    'PEC Volume (un)',
    'PEC Valor (R$)',
    'VRL Unitário (R$)',
    'Impairment Exigido',
    'Custo Arbitrado RIR/2018 (R$)',
    'Margem Líquida (R$)',
    'Margem Líquida (%)',
    'cClassTrib Sugerido',
    'Redução IBS/CBS (%)',
    'Regime/Convênio ICMS',
    'Alíquota ICMS Efetiva (%)',
    'Dispensa Estorno Entrada',
    'DIFAL Total Devido (R$)',
    'Simples Híbrido Vencedor',
    'Ponto Inflexão Compras (%)',
  ].join(';'));

  for (let i = 0; i < itensParaExportar.length; i++) {
    const it = itensParaExportar[i];
    const audItem = (it as any).itemAuditado || loteAuditados?.[i];
    const chaveDec = `${(it.codigo || '').trim().toUpperCase()}::${String(audItem?.ncmEscrituradoEntrada || it.ncm || '').replace(/\D/g, '')}`;
    const decisaoItem = acertosPorChave?.[chaveDec];
    const ufOrigItem = (it.ufOrigem || audItem?.ufOrigem || ufOrigem).toUpperCase();
    const ufDestItem = (it.ufDestino || audItem?.ufDestino || ufDestino).toUpperCase();

    const dePara = mapearCfopEntrada(it.cfop || '5102', destinacao, ufOrigItem, ufDestItem, marco);
    const cfopEntradaItem =
      resolverCfopEntradaEscrituracao({
        cfopEmitente: it.cfop || '5102',
        destinacao,
        ufOrigem: ufOrigItem,
        ufDestino: ufDestItem,
        temSt: Boolean(dePara.temSt || it.temSt),
      }) ||
      it.cfopEntradaMapeado ||
      dePara.cfopEntrada;

    const origemItem = it.origemMercadoria ?? (audItem ? String(audItem.origTabelaA) : undefined) ?? (i === itemEmFocoIndex ? origemMercadoriaFallback : '0');
    const crtItem = (it.crtEmitente ?? audItem?.emitCrt ?? (i === itemEmFocoIndex ? crtEmitenteFallback : '3')) as CrtEmitente;
    const modFreteItem = (it.modFrete ?? (audItem?.rawItem?.modFrete) ?? (i === itemEmFocoIndex ? modFreteFallback : '9')) as '0' | '1' | '2' | '3' | '4' | '9';
    const monoItem = it.pisCofinsMonofasico !== undefined ? Boolean(it.pisCofinsMonofasico) : (i === itemEmFocoIndex ? pisCofinsMonofasicoFallback : false);
    const baseRedItem = it.baseReduzidaSaidaPct !== undefined ? it.baseReduzidaSaidaPct : (i === itemEmFocoIndex ? baseReduzidaSaidaPctFallback : 100);

    const sugestaoItem = sugerirAliquotasPrecificacao({
      ncm: it.ncm,
      cClassTrib: it.cClassTrib,
      cstIcms: it.cstIcms,
      csosn: it.csosn,
      temSt: Boolean(dePara.temSt || it.temSt),
      ano,
      regime,
      ufOrigem: ufOrigItem,
      ufDestino: ufDestItem,
      rbt12,
      dadosNcm: dadosNcmPorItem?.[it.ncm] ?? null,
      dadosReforma: reforma,
      marco,
      overrides: i === itemEmFocoIndex ? overrides : undefined,
    });

      const tribDestItem = resolverTributosDestacadosEntrada(it);
      const itPreco: ItemPreco = {
      codigo: it.codigo,
      descricao: it.descricao,
      ncm: it.ncm,
      cClassTrib: it.cClassTrib,
      cstIcms: it.cstIcms,
      csosn: it.csosn,
      origemMercadoria: origemItem,
      crtEmitente: crtItem,
      modFrete: modFreteItem,
      pesoBruto: it.pesoBruto,
      cfopEntradaMapeado: cfopEntradaItem,
      pRedBC: it.pRedBC,
      pRedBCST: it.pRedBCST,
      vICMSDeson: it.vICMSDeson,
      motDesICMS: it.motDesICMS,
      pMVAST: it.pMVAST,
      pisCofinsMonofasico: monoItem,
      temSt: Boolean(dePara.temSt || it.temSt),
      baseReduzidaSaidaPct: baseRedItem,
      tipoEstabelecimento,
      destinacao,
      ufOrigem: ufOrigItem,
      ufDestino: ufDestItem,
      quantidade: it.quantidade,
      valorBrutoEntrada: it.valorBrutoEntrada,
      freteSeguroOutrasEntrada: it.freteSeguroOutrasEntrada,
      descontoIncondicionalEntrada: it.descontoIncondicionalEntrada,
      ipiEntrada: it.ipiEntrada,
      icmsStEntrada: it.icmsStEntrada,
      iiEntrada: it.iiEntrada,
      isEntrada: it.isEntrada,
      credIcmsEntrada: tribDestItem.credIcmsEntrada,
      credPisCofinsEntrada: tribDestItem.credPisCofinsEntrada,
      credCbsEntrada: tribDestItem.credCbsEntrada,
      credIbsEntrada: tribDestItem.credIbsEntrada,
      pRedCbs: sugestaoItem?.aliquotasAplicadas.reducaoIbsCbsPct,
      pRedIbs: sugestaoItem?.aliquotasAplicadas.reducaoIbsCbsPct,
    };

    try {
      const c = calcularCustoAquisicaoReal(itPreco, regime, {
        documentoInidoneo,
        destinoItem: destinacao,
        tipoEstabelecimento,
        ufOrigem: ufOrigItem,
        ufDestino: ufDestItem,
        baseReduzidaSaidaPct: baseRedItem,
        ano,
        dataFatoGerador: `${ano}-06-15`,
        marco,
      });
      const r = simular(
        itPreco,
        {
          ...paramsPreco,
          temSt: Boolean(dePara.temSt || it.temSt),
          custosFixosTotaisPeriodo: custosFixosTotais,
          overrides: sugestaoItem?.aliquotasAplicadas,
        },
        { reforma, marco }
      );

      const beneficiosItem = calcularBeneficiosFiscaisItem({
        ncm: it.ncm,
        cClassTrib: it.cClassTrib,
        cstIcms: it.cstIcms,
        csosn: it.csosn,
        temSt: Boolean(dePara.temSt || it.temSt),
        decisaoAtivaItem: decisaoItem ?? null,
        audItemAtivo: audItem ?? null,
        ufOrigem: ufOrigItem,
        ufDestino: ufDestItem,
        convenioIcmsSelecionado: i === itemEmFocoIndex ? convenioIcmsSelecionado : 'auto',
        destinacao,
        regime,
        valorProdutoBruto: c.valorProdutoBruto || it.valorBrutoEntrada || 100,
        marco,
        ano,
      });

      const fatMensal = Math.max(1, rbt12 / 12);
      const aliqIbsCbsItemAno =
        Math.round(
          ((sugestaoItem?.aliquotasAplicadas.cbsPct ?? 8.8) +
            (sugestaoItem?.aliquotasAplicadas.ibsPct ?? 0.1)) *
            100
        ) / 100;
      const analiseSimplesItem = calcularDetalhamentoSimplesHibrido({
        ano,
        faturamentoMensal: fatMensal,
        aliquotaDasEfetivaPct: sugestaoItem?.aliquotasAplicadas.dasEfetivoPct ?? 9.5,
        comprasInsumosMercadorias: fatMensal * (hibridoComprasCreditoPct / 100),
        aliquotaMediaCreditoEntradaPct: aliqIbsCbsItemAno,
        aliquotaIbsCbsVendaPct: aliqIbsCbsItemAno,
        marco,
      });

      const rel = r.relatorioMargens;
      const b2bCred = rel?.creditoTransferidoClienteB2B ?? 0;
      const custoEfetivoB2B = r.preco.precoFinal - b2bCred;

      linhas.push([
        `"${i + 1}"`,
        `"${(it.codigo || '').replace(/"/g, '""')}"`,
        `"${(it.descricao || '').replace(/"/g, '""')}"`,
        `"${(it.ncm || '').replace(/"/g, '""')}"`,
        `"${(it.cfop || '').replace(/"/g, '""')}"`,
        `"${cfopEntradaItem}"`,
        `"${destinacao}"`,
        `"${regime}"`,
        `"${ano}"`,
        it.quantidade.toString().replace('.', ','),
        c.valorProdutoBruto.toFixed(2).replace('.', ','),
        c.freteSeguroOutros.toFixed(2).replace('.', ','),
        c.descontosIncondicionais.toFixed(2).replace('.', ','),
        c.tributosNaoRecuperaveis.total.toFixed(2).replace('.', ','),
        c.impostosARecuperar.totalImpostosRecuperaveis.toFixed(2).replace('.', ','),
        c.custoAquisicaoReal.toFixed(2).replace('.', ','),
        c.custoUnitarioReal.toFixed(2).replace('.', ','),
        r.preco.vProdLiq.toFixed(2).replace('.', ','),
        (rel?.tributosVendaPorDentro ?? r.preco.vICMS).toFixed(2).replace('.', ','),
        r.preco.vCBS.toFixed(2).replace('.', ','),
        r.preco.vIBS.toFixed(2).replace('.', ','),
        r.preco.precoFinal.toFixed(2).replace('.', ','),
        r.apuracaoCaixa.retencaoSplitIva.toFixed(2).replace('.', ','),
        b2bCred.toFixed(2).replace('.', ','),
        custoEfetivoB2B.toFixed(2).replace('.', ','),
        (rel?.margemContribuicaoUnitaria ?? 0).toFixed(2).replace('.', ','),
        (rel?.pontoEquilibrioContabil?.pecVolume ?? 0).toFixed(0),
        (rel?.pontoEquilibrioContabil?.pecValor ?? 0).toFixed(2).replace('.', ','),
        (rel?.analiseVrlEArbitramento?.valorRealizavelLiquido ?? 0).toFixed(2).replace('.', ','),
        rel?.analiseVrlEArbitramento?.requerProvisaoImpairment ? 'SIM' : 'NAO',
        (rel?.analiseVrlEArbitramento?.custoArbitradoRir2018 ?? 0).toFixed(2).replace('.', ','),
        r.resultado.lucroLiquido.toFixed(2).replace('.', ','),
        r.resultado.margemRealizadaPct.toFixed(2).replace('.', ','),
        `"${beneficiosItem.reforma.cClassTrib}"`,
        beneficiosItem.reforma.reducaoIbsCbsPct.toFixed(1).replace('.', ','),
        `"${beneficiosItem.icms.convenioSelecionado}"`,
        beneficiosItem.icms.aliqEfetivaPct.toFixed(2).replace('.', ','),
        beneficiosItem.icms.dispensaEstornoEntrada ? 'SIM' : 'NAO',
        (beneficiosItem.difal?.valorTotalDevidoDestino ?? 0).toFixed(2).replace('.', ','),
        `"${analiseSimplesItem.pontoInflexao.regimeVencedor}"`,
        analiseSimplesItem.pontoInflexao.creditoMinimoEntradaParaEmpatePct.toFixed(2).replace('.', ','),
      ].join(';'));
    } catch {
      /* continua para o próximo item se houver falha de simulação */
    }
  }

  return linhas;
}

const ITEM_PADRAO: PrecificacaoItemInput = {
  codigo: 'PROD-001',
  descricao: 'Produto Exemplo (Revenda / Comercialização)',
  ncm: '84713012',
  cfop: '5102',
  quantidade: 1,
  valorBrutoEntrada: 100,
  freteSeguroOutrasEntrada: 5,
  descontoIncondicionalEntrada: 0,
  ipiEntrada: 10,
  icmsStEntrada: 0,
  iiEntrada: 0,
  isEntrada: 0,
  credIcmsEntrada: 12,
  credPisCofinsEntrada: 9.25,
  credCbsEntrada: 8.8,
  credIbsEntrada: 0.1,
  crtEmitente: '3',
  origemMercadoria: '0',
  tipoEstabelecimento: 'comercio',
  destinacao: 'comercializacao',
  modFrete: '0',
  pesoBruto: 1.5,
};

function normalizarRegimeCenario(raw?: string | null): RegimeTributario {
  if (raw === 'simples' || raw === 'simples_hibrido' || raw === 'presumido' || raw === 'real') {
    return raw;
  }
  return 'presumido';
}

function aplicarDecisaoNoItemPrecificacao(
  item: PrecificacaoItemInput,
  decisao: DecisaoSaneamentoProduto | null | undefined,
  audOriginal?: ItemFiscalAuditado
): PrecificacaoItemInput {
  if (!decisao) return item;
  const digNcm = String(decisao.ncmSaneadoSaida || '').replace(/\D/g, '');
  const digCest = String(decisao.cestSelecionado || '').replace(/\D/g, '');
  const digCfop = String(decisao.cfopSaidaSelecionado || '').replace(/\D/g, '');
  const digCst = String(decisao.cstCsosnSaidaSelecionado || '').replace(/\D/g, '');
  const digClassTrib = String(decisao.cClassTribSelecionado || '').replace(/\D/g, '');
  const cBenefNorm = String(decisao.cBenefSelecionado || '').trim().toUpperCase();
  const ncmEntradaImutavel =
    audOriginal?.ncmEscrituradoEntrada ||
    item.itemAuditado?.ncmEscrituradoEntrada ||
    decisao.ncmEscrituradoEntrada ||
    item.ncm;

  const baseAud = item.itemAuditado || audOriginal;
  const itemAuditadoHidratado = baseAud
    ? {
        ...baseAud,
        // Imutabilidade absoluta do NCM escriturado na entrada
        ncmEscrituradoEntrada: ncmEntradaImutavel,
        saneamentoNcm: baseAud.saneamentoNcm
          ? {
              ...baseAud.saneamentoNcm,
              ncmEscrituradoEntrada: ncmEntradaImutavel,
              ncmSaneadoSaida: digNcm || baseAud.saneamentoNcm.ncmSaneadoSaida,
              overrideAtivo: true,
              orientacaoOperacional: decisao.justificativaLegal || baseAud.saneamentoNcm.orientacaoOperacional,
            }
          : undefined,
      }
    : undefined;

  return {
    ...item,
    ...(digNcm.length === 8 ? { ncm: digNcm } : {}),
    ...(digCest.length === 7 ? { cest: digCest } : {}),
    ...(digCfop.length === 4 ? { cfop: digCfop } : {}),
    ...(digCst.length === 2 ? { cstIcms: digCst } : {}),
    ...(digCst.length === 3 ? { csosn: digCst } : {}),
    ...(cBenefNorm && cBenefNorm !== 'SEM_CBENEF' ? { cBenef: cBenefNorm } : {}),
    cClassTrib: digClassTrib.length === 6 ? digClassTrib : '',
    ...(itemAuditadoHidratado ? { itemAuditado: itemAuditadoHidratado } : {}),
  };
}

export default function Precificar({ itensIniciais, itensAuditados }: PrecificarProps) {
  // ---------------------------------------------------------------------------
  // 1. HOOKS DE ESTADO (ORDEM ESTRITA NO TOPO ABSOLUTO - scripts/hookcheck.mjs)
  // ---------------------------------------------------------------------------
  const cenarioBodyId = useId();
  const aliquotasBodyId = useId();
  const drawerTecnicoId = useId();
  const catalogoNormasId = useId();
  const handleFecharDrawerTecnico = useCallback(() => {
    setDrawerTecnicoAberto(false);
  }, []);

  const { empresaAtiva, perfilAtivo } = useEmpresaAtiva();
  const { nivel, isGerencial, isSenior } = useNivelOperacional();
  const {
    overrides,
    setAliquota,
    restaurarPadrao,
    temCustomizacao,
    camposCustomizados,
  } = useParametrosPrecificacao(empresaAtiva?.id);
  const {
    cenario: cenarioPersistido,
    carregando: carregandoCenario,
    salvando: salvandoCenario,
    erro: erroCenario,
    salvarCenario,
  } = useCenarioFiscalPersistido(empresaAtiva?.id);
  const {
    acertosPorChave,
    recarregar: recarregarCatalogo,
  } = useCatalogoSaneamento(empresaAtiva?.id);

  const [ds, setDs] = useState<Dataset | null>(null);
  const [reforma, setReforma] = useState<Reforma | null>(null);
  const [marco, setMarco] = useState<MarcoLegal | null>(null);
  const [carregando, setCarregando] = useState(true);

  // Itens carregados da NF-e ou manuais (mantém lista e NCMs de entrada imutáveis para reversão limpa)
  const [itens, setItens] = useState<PrecificacaoItemInput[]>([]);
  const [ncmOriginaisPorIdx, setNcmOriginaisPorIdx] = useState<Record<number, string>>({});
  const [loteAuditados, setLoteAuditados] = useState<ItemFiscalAuditado[]>(itensAuditados || []);
  const [itemIndex, setItemIndex] = useState<number>(0);

  // Cenário de Simulação Geral (persistido por empresa em CenarioFiscalEmpresaPersistido)
  const [ano, setAno] = useState<number>(2027);
  const [regime, setRegime] = useState<RegimeTributario>('presumido');
  const [ufOrigem, setUfOrigem] = useState<string>('PR');
  const [ufDestino, setUfDestino] = useState<string>('PR');
  const [margemAlvo, setMargemAlvo] = useState<number>(20);
  const [despesasVar, setDespesasVar] = useState<number>(5);
  const [rbt12, setRbt12] = useState<number>(360000);
  const [documentoInidoneo, setDocumentoInidoneo] = useState<boolean>(false);

  // Controles de layout M5: Cenário fechado por padrão, Alíquotas recolhíveis e Gaveta Direita
  const [cenarioAberto, setCenarioAberto] = useState<boolean>(false);
  const [aliquotasAbertas, setAliquotasAbertas] = useState<boolean>(false);
  const [drawerTecnicoAberto, setDrawerTecnicoAberto] = useState<boolean>(false);
  const [drawerTabAtiva, setDrawerTabAtiva] = useState<DrawerTecnicoTabId>('todos');
  const [cenarioSalvoRecentemente, setCenarioSalvoRecentemente] = useState<boolean>(false);

  // Parâmetros Fiscais Avançados (Etapas 5 e 6)
  const [destinacao, setDestinacao] = useState<DestinacaoMercadoria>('comercializacao');
  const [crtEmitente, setCrtEmitente] = useState<CrtEmitente>('3');
  const [origemMercadoria, setOrigemMercadoria] = useState<string>('0');
  const [pisCofinsMonofasico, setPisCofinsMonofasico] = useState<boolean>(false);
  const [baseReduzidaSaidaPct, setBaseReduzidaSaidaPct] = useState<number>(100);
  const [tipoEstabelecimento, setTipoEstabelecimento] = useState<'comercio' | 'industria'>('comercio');

  // Módulo de Frete CIF vs. FOB (CT-e)
  const [modFrete, setModFrete] = useState<'0' | '1'>('0');
  const [freteCteTotal, setFreteCteTotal] = useState<number>(0);
  const [icmsFreteCteTotal, setIcmsFreteCteTotal] = useState<number>(0);
  const [criterioRateio, setCriterioRateio] = useState<'valor' | 'peso'>('valor');

  // Governança Contábil: Custos Fixos Totais e Ponto de Equilíbrio (PEC)
  const [custosFixosTotais, setCustosFixosTotais] = useState<number>(5000);

  // Gaveta do Marco Legal & Fontes Oficiais
  const [expandirMarcoLegal, setExpandirMarcoLegal] = useState<boolean>(false);

  // Overrides Manuais de Alíquotas Persistidos por Empresa (Marco 3)
  const [modoEdicao, setModoEdicao] = useState<boolean>(false);

  // Parâmetros Específicos da Etapa 12: Convênios ICMS/PR e Simples Híbrido
  const [convenioIcmsSelecionado, setConvenioIcmsSelecionado] = useState<string>('auto');
  const [hibridoComprasCreditoPct, setHibridoComprasCreditoPct] = useState<number>(50);
  const [hibridoMixB2bPct, setHibridoMixB2bPct] = useState<number>(40);

  // Sub-etapa 18.5: Dual-Stack 2027 & Mesa de Compras PR (destaque ativo abaixo do Bloco C)
  const [incluirIbsCbsBcIcms, setIncluirIbsCbsBcIcms] = useState<boolean>(true);
  const [expandirMesaCompras, setExpandirMesaCompras] = useState<boolean>(true);
  const [taxaCapGiroMesa, setTaxaCapGiroMesa] = useState<number>(1.5);
  const [prazoEstoqueMesa, setPrazoEstoqueMesa] = useState<number>(45);
  const [cotacoesMesa, setCotacoesMesa] = useState<CotacaoFornecedorPR[]>([
    {
      id: 'pr-normal',
      nome: 'Fornecedor PR (Regime Normal)',
      ufEmitente: 'PR',
      crtEmitente: 3,
      precoUnitario: 1000,
      freteUnitario: 30,
      vIpiUnitario: 0,
    },
    {
      id: 'sc-normal',
      nome: 'Fornecedor SC (Regime Normal - Sem Protocolo)',
      ufEmitente: 'SC',
      crtEmitente: 3,
      precoUnitario: 1000,
      freteUnitario: 50,
      vIpiUnitario: 100,
    },
    {
      id: 'sc-simples',
      nome: 'Fornecedor SC (Simples Nacional - Conv. 35/11)',
      ufEmitente: 'SC',
      crtEmitente: 1,
      precoUnitario: 1000,
      freteUnitario: 50,
      vIpiUnitario: 100,
    },
    {
      id: 'sp-normal',
      nome: 'Fornecedor SP (Regime Normal - Com Protocolo)',
      ufEmitente: 'SP',
      crtEmitente: 3,
      precoUnitario: 1000,
      freteUnitario: 50,
      vIpiUnitario: 100,
    },
    {
      id: 'rs-normal',
      nome: 'Fornecedor RS (Regime Normal)',
      ufEmitente: 'RS',
      crtEmitente: 3,
      precoUnitario: 1000,
      freteUnitario: 55,
      vIpiUnitario: 100,
    },
  ]);

  // Refs de controle para evitar corrida entre hidratação persistida e edições manuais
  const montadoRef = useRef<boolean>(true);
  const empresaSincRef = useRef<string | null>(null);
  const cenarioPersistidoRef = useRef(cenarioPersistido);
  cenarioPersistidoRef.current = cenarioPersistido;
  const ultimaHidratacaoRef = useRef<string>('');
  const usuarioEditouCenarioRef = useRef<boolean>(false);
  const putSeqRef = useRef<number>(0);
  const ultimoPutSeqAckRef = useRef<number>(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cenarioSnapshotRef = useRef({
    regime,
    ano,
    ufOrigem,
    ufDestino,
    margemAlvo,
    despesasVar,
    rbt12,
    documentoInidoneo,
    incluirIbsCbsBcIcms,
  });
  cenarioSnapshotRef.current = {
    regime,
    ano,
    ufOrigem,
    ufDestino,
    margemAlvo,
    despesasVar,
    rbt12,
    documentoInidoneo,
    incluirIbsCbsBcIcms,
  };

  const handleAtualizarCotacaoMesa = useCallback((id: string, patch: Partial<CotacaoFornecedorPR>) => {
    setCotacoesMesa((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  // Persistência unificada do cenário fiscal com controle de sequência e debounce opcional (Etapa M5)
  const enviarPutCenario = useCallback(
    (empIdTarget: string, snapshot: typeof cenarioSnapshotRef.current) => {
      if (!empIdTarget) return;
      const uo = String(snapshot.ufOrigem || '').trim().toUpperCase();
      const ud = String(snapshot.ufDestino || '').trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(uo) || !/^[A-Z]{2}$/.test(ud)) return;

      const margemOk = Number.isFinite(snapshot.margemAlvo) ? Math.min(95, Math.max(0, Number(snapshot.margemAlvo))) : 20;
      const despOk = Number.isFinite(snapshot.despesasVar) ? Math.min(95, Math.max(0, Number(snapshot.despesasVar))) : 5;
      const rbt12Ok = Number.isFinite(snapshot.rbt12) ? Math.max(0, Number(snapshot.rbt12)) : 360000;
      const anoOk = Number.isFinite(snapshot.ano) ? Math.min(2040, Math.max(2020, Math.trunc(Number(snapshot.ano)))) : 2027;
      const seq = ++putSeqRef.current;

      void salvarCenario({
        empresaId: empIdTarget,
        regimeTributario: snapshot.regime,
        anoCalendario: anoOk,
        ufOrigem: uo,
        ufDestino: ud,
        margemLiquidaPretendidaPct: margemOk,
        despesasComerciaisVariaveisPct: despOk,
        rbt12: rbt12Ok,
        simularDocumentoInidoneo: Boolean(snapshot.documentoInidoneo),
        aplicarConsultaSefaPr48_2026: Boolean(snapshot.incluirIbsCbsBcIcms),
      }).then((salvo) => {
        if (
          montadoRef.current &&
          salvo &&
          seq >= ultimoPutSeqAckRef.current &&
          empresaSincRef.current === empIdTarget
        ) {
          ultimoPutSeqAckRef.current = seq;
          setCenarioSalvoRecentemente(true);
        }
      });
    },
    [salvarCenario]
  );

  const persistirCenarioComPatch = useCallback(
    (patch: Partial<typeof cenarioSnapshotRef.current>, debounceMs = 0) => {
      const merged = {
        ...cenarioSnapshotRef.current,
        ...patch,
      };
      cenarioSnapshotRef.current = merged;
      usuarioEditouCenarioRef.current = true;

      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      if (!empresaAtiva?.id) return;
      const empIdTarget = empresaAtiva.id;

      if (debounceMs > 0) {
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null;
          enviarPutCenario(empIdTarget, cenarioSnapshotRef.current);
        }, debounceMs);
      } else {
        enviarPutCenario(empIdTarget, merged);
      }
    },
    [empresaAtiva?.id, enviarPutCenario]
  );

  const handleSetRegime = useCallback(
    (val: RegimeTributario) => {
      setRegime(val);
      persistirCenarioComPatch({ regime: val }, 0);
    },
    [persistirCenarioComPatch]
  );

  const handleSetAno = useCallback(
    (val: number) => {
      setAno(val);
      persistirCenarioComPatch({ ano: val }, 0);
    },
    [persistirCenarioComPatch]
  );

  const handleSetUfOrigem = useCallback(
    (val: string) => {
      const up = val.toUpperCase();
      setUfOrigem(up);
      persistirCenarioComPatch({ ufOrigem: up }, 30);
    },
    [persistirCenarioComPatch]
  );

  const handleSetUfDestino = useCallback(
    (val: string) => {
      const up = val.toUpperCase();
      setUfDestino(up);
      persistirCenarioComPatch({ ufDestino: up }, 30);
    },
    [persistirCenarioComPatch]
  );

  const handleSetMargemAlvo = useCallback(
    (val: number) => {
      setMargemAlvo(val);
      persistirCenarioComPatch({ margemAlvo: val }, 30);
    },
    [persistirCenarioComPatch]
  );

  const handleSetDespesasVar = useCallback(
    (val: number) => {
      setDespesasVar(val);
      persistirCenarioComPatch({ despesasVar: val }, 30);
    },
    [persistirCenarioComPatch]
  );

  const handleSetRbt12 = useCallback(
    (val: number) => {
      setRbt12(val);
      persistirCenarioComPatch({ rbt12: val }, 30);
    },
    [persistirCenarioComPatch]
  );

  const handleSetDocumentoInidoneo = useCallback(
    (val: boolean) => {
      setDocumentoInidoneo(val);
      persistirCenarioComPatch({ documentoInidoneo: val }, 0);
    },
    [persistirCenarioComPatch]
  );

  const handleSetIncluirIbsCbsBcIcms = useCallback(
    (val: boolean) => {
      setIncluirIbsCbsBcIcms(val);
      persistirCenarioComPatch({ incluirIbsCbsBcIcms: val }, 0);
    },
    [persistirCenarioComPatch]
  );

  // ---------------------------------------------------------------------------
  // 2. EFEITOS DE CARGA E SINCRONIZAÇÃO
  // ---------------------------------------------------------------------------
  // Sincronização automática do Regime da Empresa Ativa e Cenário Fiscal Persistido (M5)
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  const empresaIdAtiva = empresaAtiva?.id || '';
  useEffect(() => {
    const primeiraMontagem = empresaSincRef.current === null;
    if (empresaSincRef.current !== empresaIdAtiva) {
      empresaSincRef.current = empresaIdAtiva;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      ultimaHidratacaoRef.current = '';
      usuarioEditouCenarioRef.current = false;
      setCenarioSalvoRecentemente(false);

      if (!primeiraMontagem) {
        const ctxNova = empresaAtiva
          ? resolverContextoEmpresaNaData({
              empresaAtiva,
              perfilFallback: perfilAtivo,
              dataEmissao: undefined,
            })
          : null;
        const regDef = ctxNova?.regimeMotor ?? 'presumido';
        const uoDef = (empresaAtiva?.uf || 'PR').toUpperCase();
        const udDef = (empresaAtiva?.uf || 'PR').toUpperCase();
        const rbtDef = ctxNova?.faturamentoAnualRbt12 ?? 360000;
        const sefaDef = true;
        setRegime(regDef);
        setAno(2027);
        setUfOrigem(uoDef);
        setUfDestino(udDef);
        setMargemAlvo(20);
        setDespesasVar(5);
        setRbt12(rbtDef);
        setDocumentoInidoneo(false);
        setIncluirIbsCbsBcIcms(sefaDef);
        cenarioSnapshotRef.current = {
          regime: regDef,
          ano: 2027,
          ufOrigem: uoDef,
          ufDestino: udDef,
          margemAlvo: 20,
          despesasVar: 5,
          rbt12: rbtDef,
          documentoInidoneo: false,
          incluirIbsCbsBcIcms: sefaDef,
        };
      }
    }
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [empresaIdAtiva, empresaAtiva, perfilAtivo]);

  useEffect(() => {
    if (!cenarioPersistido || !empresaIdAtiva || cenarioPersistido.empresaId !== empresaIdAtiva) {
      return;
    }
    // Se usuário já editou localmente nesta sessão da empresa, não permitir que eco de GET/PUT sobrescreva
    if (usuarioEditouCenarioRef.current) {
      return;
    }
    const sig = `${cenarioPersistido.empresaId}:${cenarioPersistido.atualizadoEm}`;
    if (ultimaHidratacaoRef.current === sig) return;
    ultimaHidratacaoRef.current = sig;

    const regNorm = normalizarRegimeCenario(cenarioPersistido.regimeTributario);
    const anoNorm = Number(cenarioPersistido.anoCalendario) || 2027;
    const uoNorm = String(cenarioPersistido.ufOrigem || 'PR').toUpperCase();
    const udNorm = String(cenarioPersistido.ufDestino || 'PR').toUpperCase();
    const margemNorm = Number(cenarioPersistido.margemLiquidaPretendidaPct ?? 20);
    const despNorm = Number(cenarioPersistido.despesasComerciaisVariaveisPct ?? 5);
    const rbt12Norm = Number(cenarioPersistido.rbt12 ?? 360000);
    const inidoneoNorm = Boolean(cenarioPersistido.simularDocumentoInidoneo);
    const sefaNorm = Boolean(cenarioPersistido.aplicarConsultaSefaPr48_2026 ?? true);

    setRegime(regNorm);
    setAno(anoNorm);
    setUfOrigem(uoNorm);
    setUfDestino(udNorm);
    setMargemAlvo(margemNorm);
    setDespesasVar(despNorm);
    setRbt12(rbt12Norm);
    setDocumentoInidoneo(inidoneoNorm);
    setIncluirIbsCbsBcIcms(sefaNorm);
    cenarioSnapshotRef.current = {
      regime: regNorm,
      ano: anoNorm,
      ufOrigem: uoNorm,
      ufDestino: udNorm,
      margemAlvo: margemNorm,
      despesasVar: despNorm,
      rbt12: rbt12Norm,
      documentoInidoneo: inidoneoNorm,
      incluirIbsCbsBcIcms: sefaNorm,
    };
  }, [cenarioPersistido, empresaIdAtiva]);

  const itemAtivoSel = itens[itemIndex] || itens[0];
  const dhEmiAtiva =
    itemAtivoSel?.itemAuditado?.dhEmi ||
    loteAuditados?.[itemIndex]?.dhEmi ||
    loteAuditados?.[0]?.dhEmi;
  const perfilRegimeTributario = perfilAtivo?.regimeTributario;
  const perfilSimplesHibrido2027 = perfilAtivo?.simplesOptanteHibrido2027;
  const perfilRegimeEspecialSefaPr = perfilAtivo?.beneficiosParana?.regimeEspecialSefaPr;
  const perfilDiferimentoArt28 = perfilAtivo?.beneficiosParana?.diferimentoParcialArt28;

  useEffect(() => {
    const podeAplicarPadraoEmpresa = !cenarioPersistido && !usuarioEditouCenarioRef.current;
    if (empresaAtiva) {
      const ctxEmpresa = resolverContextoEmpresaNaData({
        empresaAtiva,
        perfilFallback: perfilAtivo,
        dataEmissao: dhEmiAtiva,
      });
      if (podeAplicarPadraoEmpresa) {
        setRegime((prev) => (prev === ctxEmpresa.regimeMotor ? prev : ctxEmpresa.regimeMotor));
        if (perfilRegimeEspecialSefaPr?.includes('48/2026') || perfilDiferimentoArt28) {
          setIncluirIbsCbsBcIcms((prev) => (prev ? prev : true));
        }
      }
      setTipoEstabelecimento((prev) =>
        prev === ctxEmpresa.tipoEstabelecimento ? prev : ctxEmpresa.tipoEstabelecimento
      );
    } else if (itemAtivoSel?.itemAuditado?.contextoEmpresa) {
      const ctxAud = itemAtivoSel.itemAuditado.contextoEmpresa;
      if (podeAplicarPadraoEmpresa) {
        setRegime((prev) => (prev === ctxAud.regimeMotor ? prev : ctxAud.regimeMotor));
      }
      setTipoEstabelecimento((prev) =>
        prev === ctxAud.tipoEstabelecimento ? prev : ctxAud.tipoEstabelecimento
      );
    }
  }, [
    empresaAtiva,
    perfilAtivo,
    dhEmiAtiva,
    perfilRegimeTributario,
    perfilSimplesHibrido2027,
    perfilRegimeEspecialSefaPr,
    perfilDiferimentoArt28,
    itemAtivoSel,
    cenarioPersistido,
  ]);

  useEffect(() => {
    let ativo = true;
    Promise.all([loadDataset(), loadReforma(), loadMarcoLegal()]).then(([d, ref, m]) => {
      if (ativo) {
        setDs(d);
        setReforma(ref);
        setMarco(m);
        setCarregando(false);
      }
    });
    return () => {
      ativo = false;
    };
  }, []);

  useEffect(() => {
    let auditadosResolvidos: ItemFiscalAuditado[] =
      itensAuditados && itensAuditados.length > 0 ? itensAuditados : [];

    if (auditadosResolvidos.length === 0) {
      try {
        const salvoAud = sessionStorage.getItem('ncm-itens-auditados');
        if (salvoAud) {
          const parsedAud = JSON.parse(salvoAud);
          if (Array.isArray(parsedAud) && parsedAud.length > 0) {
            auditadosResolvidos = parsedAud;
          }
        }
      } catch {
        /* storage indisponível */
      }
    }

    setLoteAuditados(auditadosResolvidos);

    if (itensIniciais && itensIniciais.length > 0) {
      const iniciaisMesclados = itensIniciais.map((it, idx) =>
        it.itemAuditado || !auditadosResolvidos[idx]
          ? it
          : { ...it, itemAuditado: auditadosResolvidos[idx] }
      );
      setItens(iniciaisMesclados);
      setNcmOriginaisPorIdx(
        Object.fromEntries(
          iniciaisMesclados.map((it, idx) => [idx, it.itemAuditado?.ncmEscrituradoEntrada || it.ncm])
        )
      );
      setItemIndex(0);
      return;
    }

    try {
      const salvo = sessionStorage.getItem('ncm-precificar-itens');
      if (salvo) {
        const parsed = JSON.parse(salvo);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const salvosMesclados = parsed.map((it: PrecificacaoItemInput, idx: number) =>
            it.itemAuditado || !auditadosResolvidos[idx]
              ? it
              : { ...it, itemAuditado: auditadosResolvidos[idx] }
          );
          setItens(salvosMesclados);
          setNcmOriginaisPorIdx(
            Object.fromEntries(
              salvosMesclados.map((it: PrecificacaoItemInput, idx: number) => [
                idx,
                it.itemAuditado?.ncmEscrituradoEntrada || it.ncm,
              ])
            )
          );
          setItemIndex(0);
          return;
        }
      }
    } catch {
      /* storage indisponível */
    }

    if (auditadosResolvidos.length > 0) {
      const conv = auditadosResolvidos.map((aud) => converterAuditadoParaPrecificacao(aud));
      setItens(conv);
      setNcmOriginaisPorIdx(
        Object.fromEntries(
          conv.map((it, idx) => [idx, it.itemAuditado?.ncmEscrituradoEntrada || it.ncm])
        )
      );
      setItemIndex(0);
    }
  }, [itensIniciais, itensAuditados]);

  // Escuta eventos M4 (parametrizacao-saneamento-atualizado) e storage entre abas
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onParametrizacaoAtualizada = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        decisao?: DecisaoSaneamentoProduto | null;
        precificacaoItens?: PrecificacaoItemInput[];
      }>)?.detail;

      if (Array.isArray(detail?.precificacaoItens) && detail.precificacaoItens.length > 0) {
        setNcmOriginaisPorIdx((prevOrig) => {
          const nextOrig = { ...prevOrig };
          detail.precificacaoItens!.forEach((novoItem, idx) => {
            const candidatoOrig =
              (detail.decisao?.codigoProduto === novoItem.codigo && detail.decisao?.ncmEscrituradoEntrada) ||
              novoItem.itemAuditado?.ncmEscrituradoEntrada ||
              prevOrig[idx] ||
              loteAuditados?.[idx]?.ncmEscrituradoEntrada ||
              novoItem.ncm;
            if (candidatoOrig && !prevOrig[idx]) {
              nextOrig[idx] = candidatoOrig;
            }
          });
          return nextOrig;
        });

        setItens((prev) =>
          detail.precificacaoItens!.map((novoItem, idx) => {
            const audBase = novoItem.itemAuditado || prev[idx]?.itemAuditado || loteAuditados?.[idx];
            const ncmXmlOriginal =
              (detail.decisao?.codigoProduto === novoItem.codigo && detail.decisao?.ncmEscrituradoEntrada) ||
              audBase?.ncmEscrituradoEntrada ||
              prev[idx]?.ncm ||
              novoItem.ncm;
            return audBase
              ? {
                  ...novoItem,
                  itemAuditado: {
                    ...audBase,
                    ncmEscrituradoEntrada: ncmXmlOriginal,
                  },
                }
              : novoItem;
          })
        );
      }

      if (empresaAtiva?.id) {
        void recarregarCatalogo();
      }
    };

    const onStorageSync = (e: StorageEvent) => {
      if (e.key === 'ncm-precificar-itens' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setItens((prev) =>
              (parsed as PrecificacaoItemInput[]).map((novoItem, idx) => {
                const audBase = novoItem.itemAuditado || prev[idx]?.itemAuditado || loteAuditados?.[idx];
                const ncmXmlOriginal =
                  audBase?.ncmEscrituradoEntrada || prev[idx]?.ncm || novoItem.ncm;
                return audBase
                  ? {
                      ...novoItem,
                      itemAuditado: { ...audBase, ncmEscrituradoEntrada: ncmXmlOriginal },
                    }
                  : novoItem;
              })
            );
          }
        } catch {
          /* JSON inválido ignorado */
        }
      } else if (e.key === 'ncm-itens-auditados' && e.newValue) {
        try {
          const parsedAud = JSON.parse(e.newValue);
          if (Array.isArray(parsedAud) && parsedAud.length > 0) {
            setLoteAuditados(parsedAud);
          }
        } catch {
          /* JSON inválido ignorado */
        }
      }
    };

    window.addEventListener('parametrizacao-saneamento-atualizado', onParametrizacaoAtualizada);
    window.addEventListener('storage', onStorageSync);
    return () => {
      window.removeEventListener('parametrizacao-saneamento-atualizado', onParametrizacaoAtualizada);
      window.removeEventListener('storage', onStorageSync);
    };
  }, [empresaAtiva?.id, loteAuditados, recarregarCatalogo]);

  useEffect(() => {
    const itemSel = itens[itemIndex];
    if (itemSel) {
      if (itemSel.destinacao) {
        const d = itemSel.destinacao;
        setDestinacao((prev) => (prev === d ? prev : d));
      }
      if (itemSel.crtEmitente) {
        const c = itemSel.crtEmitente;
        setCrtEmitente((prev) => (prev === c ? prev : c));
      }
      if (itemSel.origemMercadoria) {
        const o = itemSel.origemMercadoria;
        setOrigemMercadoria((prev) => (prev === o ? prev : o));
      }
      if (itemSel.pisCofinsMonofasico !== undefined) {
        const p = itemSel.pisCofinsMonofasico;
        setPisCofinsMonofasico((prev) => (prev === p ? prev : p));
      }
      if (itemSel.baseReduzidaSaidaPct !== undefined) {
        const b = itemSel.baseReduzidaSaidaPct;
        setBaseReduzidaSaidaPct((prev) => (prev === b ? prev : b));
      }
      if (itemSel.tipoEstabelecimento) {
        const t = itemSel.tipoEstabelecimento;
        setTipoEstabelecimento((prev) => (prev === t ? prev : t));
      }
      const itemAny = itemSel as any;
      const aud = itemSel.itemAuditado || loteAuditados?.[itemIndex];
      if (!cenarioPersistidoRef.current && !usuarioEditouCenarioRef.current && empresaSincRef.current === empresaIdAtiva) {
        if (!empresaAtiva) {
          if (aud?.ufOrigem || itemAny.ufOrigem) {
            const uo = aud?.ufOrigem || itemAny.ufOrigem;
            setUfOrigem((prev) => (prev === uo ? prev : uo));
          }
          if (aud?.ufDestino || itemAny.ufDestino) {
            const ud = aud?.ufDestino || itemAny.ufDestino;
            setUfDestino((prev) => (prev === ud ? prev : ud));
          }
        }
      }
      if (itemSel.modFrete === '0' || itemSel.modFrete === '1') {
        const m = itemSel.modFrete;
        setModFrete((prev) => (prev === m ? prev : m));
      }
    }
  }, [itens, itemIndex, loteAuditados, empresaAtiva, empresaIdAtiva]);

  // ---------------------------------------------------------------------------
  // 3. MEMOS DE CÁLCULO E PROCESSAMENTO FISCAL
  // ---------------------------------------------------------------------------
  const { itensAtuais, decisoesPorIndice } = useMemo(() => {
    const base = itens.length > 0 ? itens : [ITEM_PADRAO];
    const decisoes = base.map((it, idx) => {
      const aud = it.itemAuditado || loteAuditados?.[idx];
      const ncmOrig = ncmOriginaisPorIdx[idx] || aud?.ncmEscrituradoEntrada || it.ncm;
      return (
        buscarDecisaoPersistida(acertosPorChave, {
          codigoProduto: it.codigo,
          ncmOriginal: ncmOrig,
          descricao: it.descricao,
        }) || null
      );
    });
    const hidratados = base.map((it, idx) => {
      const aud = it.itemAuditado || loteAuditados?.[idx];
      const dec = decisoes[idx];
      if (dec) {
        return aplicarDecisaoNoItemPrecificacao(it, dec, aud);
      }
      const ncmOrig = ncmOriginaisPorIdx[idx] || aud?.ncmEscrituradoEntrada;
      return ncmOrig && ncmOrig !== it.ncm ? { ...it, ncm: ncmOrig } : it;
    });
    return { itensAtuais: hidratados, decisoesPorIndice: decisoes };
  }, [itens, loteAuditados, ncmOriginaisPorIdx, acertosPorChave]);

  // Rateio de frete CT-e FOB (temSt isolado por item, sem propagar item selecionado para o lote inteiro)
  const itensRateados = useMemo(() => {
    return ratearDespesasAcessoriaEFrete(itensAtuais, {
      freteCteTotal,
      icmsFreteCteTotal,
      criterioRateio,
      modFrete,
      regimeDestinatario: regime,
      ano,
    });
  }, [itensAtuais, freteCteTotal, icmsFreteCteTotal, criterioRateio, modFrete, regime, ano]);

  const itemAtual = itensRateados[itemIndex] || itensRateados[0];
  const decisaoAtivaItem = decisoesPorIndice[itemIndex] || decisoesPorIndice[0] || null;
  const audItemAtivo = itemAtual.itemAuditado || loteAuditados?.[itemIndex];
  const ncmEscrituradoEntradaItem =
    audItemAtivo?.ncmEscrituradoEntrada ||
    decisaoAtivaItem?.ncmEscrituradoEntrada ||
    itemAtual.ncm;

  // De-Para de CFOP
  const deParaCfop = useMemo(() => {
    if (!marco) return null;
    return mapearCfopEntrada(itemAtual.cfop || '5102', destinacao, ufOrigem, ufDestino, marco);
  }, [itemAtual.cfop, destinacao, ufOrigem, ufDestino, marco]);

  // Dados do NCM
  const dadosNcm = useMemo(() => {
    return ds?.byD8?.get(itemAtual.ncm.replace(/\D/g, ''));
  }, [ds, itemAtual.ncm]);

  // Sugestão de alíquotas com overrides
  const sugestao = useMemo(() => {
    if (!marco) return null;
    return sugerirAliquotasPrecificacao({
      ncm: itemAtual.ncm,
      cClassTrib: itemAtual.cClassTrib,
      cstIcms: itemAtual.cstIcms,
      csosn: itemAtual.csosn,
      temSt: Boolean(deParaCfop?.temSt || itemAtual.temSt),
      ano,
      regime,
      ufOrigem,
      ufDestino,
      rbt12,
      dadosNcm,
      dadosReforma: reforma,
      marco,
      overrides,
    });
  }, [
    itemAtual.ncm,
    itemAtual.cClassTrib,
    itemAtual.cstIcms,
    itemAtual.csosn,
    itemAtual.temSt,
    deParaCfop,
    ano,
    regime,
    ufOrigem,
    ufDestino,
    rbt12,
    dadosNcm,
    reforma,
    marco,
    overrides,
  ]);

  // Montagem do ItemPreco com todas as variáveis da NF-e e rateio
  const itemPreco: ItemPreco = useMemo(() => {
    const tribDest = resolverTributosDestacadosEntrada(itemAtual);
    return {
      codigo: itemAtual.codigo,
      descricao: itemAtual.descricao,
      ncm: itemAtual.ncm,
      cClassTrib: itemAtual.cClassTrib,
      cstIcms: itemAtual.cstIcms,
      csosn: itemAtual.csosn,
      origemMercadoria,
      crtEmitente,
      modFrete,
      pesoBruto: itemAtual.pesoBruto,
      cfopEntradaMapeado: deParaCfop?.cfopEntrada,
      pRedBC: itemAtual.pRedBC,
      pRedBCST: itemAtual.pRedBCST,
      vICMSDeson: itemAtual.vICMSDeson,
      motDesICMS: itemAtual.motDesICMS,
      pMVAST: itemAtual.pMVAST,
      pisCofinsMonofasico,
      temSt: Boolean(deParaCfop?.temSt || itemAtual.temSt),
      baseReduzidaSaidaPct,
      tipoEstabelecimento,
      destinacao,
      ufOrigem,
      ufDestino,
      quantidade: itemAtual.quantidade,
      valorBrutoEntrada: itemAtual.valorBrutoEntrada,
      freteSeguroOutrasEntrada: itemAtual.freteSeguroOutrasEntrada,
      descontoIncondicionalEntrada: itemAtual.descontoIncondicionalEntrada,
      ipiEntrada: itemAtual.ipiEntrada,
      icmsStEntrada: itemAtual.icmsStEntrada,
      iiEntrada: itemAtual.iiEntrada,
      isEntrada: itemAtual.isEntrada,
      credIcmsEntrada: tribDest.credIcmsEntrada,
      credPisCofinsEntrada: tribDest.credPisCofinsEntrada,
      credCbsEntrada: tribDest.credCbsEntrada,
      credIbsEntrada: tribDest.credIbsEntrada,
      pRedCbs: sugestao?.aliquotasAplicadas.reducaoIbsCbsPct,
      pRedIbs: sugestao?.aliquotasAplicadas.reducaoIbsCbsPct,
    };
  }, [
    itemAtual,
    origemMercadoria,
    crtEmitente,
    modFrete,
    deParaCfop,
    pisCofinsMonofasico,
    baseReduzidaSaidaPct,
    tipoEstabelecimento,
    destinacao,
    ufOrigem,
    ufDestino,
    sugestao,
  ]);

  // Parâmetros de precificação
  const paramsPreco: ParamsPreco = useMemo(() => {
    return {
      ano,
      uf: ufDestino,
      regime,
      documentoInidoneo,
      destinoItem: destinacao,
      rbt12Simples: rbt12,
      margemLiquidaPct: margemAlvo,
      despesasVariaveisPct: despesasVar,
      custoFixoUnit: 0,
      custosFixosTotaisPeriodo: custosFixosTotais,
      icmsSaidaPct: sugestao?.aliquotasAplicadas.icmsVendaPct ?? 18,
      isSaidaPct: sugestao?.aliquotasAplicadas.isPct ?? 0,
      irpjCsllPct: sugestao?.aliquotasAplicadas.irpjCsllEfetivoPct ?? 2.28,
      pisCofinsMonofasico,
      temSt: Boolean(deParaCfop?.temSt || itemAtual.temSt),
      incluirIvaNaBaseIcms: incluirIbsCbsBcIcms,
      baseReduzidaSaidaPct,
      tipoEstabelecimento,
      overrides: sugestao?.aliquotasAplicadas,
    };
  }, [
    ano,
    ufDestino,
    regime,
    documentoInidoneo,
    destinacao,
    rbt12,
    margemAlvo,
    despesasVar,
    custosFixosTotais,
    sugestao,
    pisCofinsMonofasico,
    deParaCfop,
    itemAtual.temSt,
    incluirIbsCbsBcIcms,
    baseReduzidaSaidaPct,
    tipoEstabelecimento,
  ]);

  // Custo de Aquisição Real (NBC TG 16)
  const compCusto = useMemo(() => {
    return calcularCustoAquisicaoReal(itemPreco, regime, {
      documentoInidoneo,
      destinoItem: destinacao,
      tipoEstabelecimento,
      ufOrigem,
      ufDestino,
      baseReduzidaSaidaPct,
      ano,
      dataFatoGerador: `${ano}-06-15`,
      marco,
    });
  }, [itemPreco, regime, documentoInidoneo, destinacao, tipoEstabelecimento, ufOrigem, ufDestino, baseReduzidaSaidaPct, ano, marco]);

  // Simulação e Comparativo dos 4 Regimes
  const { resultado, comparativo, erroCalculo } = useMemo(() => {
    if (!reforma || !marco) {
      return { resultado: null, comparativo: null, erroCalculo: null };
    }
    try {
      const res = simular(itemPreco, paramsPreco, { reforma, marco });
      const comp = compararQuatroRegimes(itemPreco, paramsPreco, { reforma, marco });
      return { resultado: res, comparativo: comp, erroCalculo: null };
    } catch (e: any) {
      return { resultado: null, comparativo: null, erroCalculo: e.message || 'Erro ao calcular formação de preço' };
    }
  }, [itemPreco, paramsPreco, reforma, marco]);

  // Barra Horizontal Segmentada de Decomposição do Preço (100% Stacked Bar)
  const decompPreco = useMemo(() => {
    if (!resultado) return null;
    const pv = resultado.preco.precoFinal;
    if (pv <= 0) return null;

    const custo = compCusto.custoUnitarioReal;
    const dv = resultado.resultado.despesasVariaveis;
    const tribDentro = resultado.relatorioMargens?.tributosVendaPorDentro ?? resultado.preco.vICMS;
    const irpj = resultado.resultado.irpjCsll;
    const ivaDual = resultado.preco.vCBS + resultado.preco.vIBS;
    const isVal = resultado.preco.vIS;
    const margemLiq = Math.max(0, resultado.resultado.lucroLiquido);

    const calcPct = (v: number) => Math.max(0, Math.min(100, Math.round((v / pv) * 1000) / 10));

    return {
      custo: { valor: custo, pct: calcPct(custo), cor: '#334155', label: 'Custo Real de Aquisição' },
      dv: { valor: dv, pct: calcPct(dv), cor: '#ea580c', label: 'Despesas Comerciais / Variáveis' },
      tribDentro: { valor: tribDentro, pct: calcPct(tribDentro), cor: '#7c3aed', label: 'Tributos Saída (ICMS / DAS)' },
      irpj: { valor: irpj, pct: calcPct(irpj), cor: '#dc2626', label: 'Provisão IRPJ / CSLL' },
      ivaDual: { valor: ivaDual, pct: calcPct(ivaDual), cor: '#0284c7', label: 'IVA Dual por Fora (CBS + IBS)' },
      is: { valor: isVal, pct: calcPct(isVal), cor: '#b45309', label: 'Imposto Seletivo (IS)' },
      margemLiq: { valor: margemLiq, pct: calcPct(margemLiq), cor: '#16a34a', label: 'Margem Líquida Realizada' },
    };
  }, [resultado, compCusto]);

  // Catálogo de Normas Oficiais
  const fontesOficiais = useMemo(() => {
    return listarFontesOficiaisMarcoLegal(marco);
  }, [marco]);

  // ---------------------------------------------------------------------------
  // 3.1 DETECÇÃO AUTOMÁTICA DE BENEFÍCIOS FISCAIS (REFORMA + RICMS/PR E CONVÊNIOS)
  // ---------------------------------------------------------------------------
  const beneficiosFiscais = useMemo(() => {
    return calcularBeneficiosFiscaisItem({
      ncm: itemAtual.ncm,
      cClassTrib: itemAtual.cClassTrib,
      cstIcms: itemAtual.cstIcms,
      csosn: itemAtual.csosn,
      temSt: Boolean(deParaCfop?.temSt || itemAtual.temSt),
      decisaoAtivaItem,
      audItemAtivo,
      ufOrigem,
      ufDestino,
      convenioIcmsSelecionado,
      destinacao,
      regime,
      valorProdutoBruto: compCusto.valorProdutoBruto || 100,
      marco,
      ano,
    });
  }, [
    itemAtual.ncm,
    itemAtual.cClassTrib,
    itemAtual.cstIcms,
    itemAtual.csosn,
    itemAtual.temSt,
    deParaCfop?.temSt,
    decisaoAtivaItem,
    audItemAtivo,
    ufOrigem,
    ufDestino,
    convenioIcmsSelecionado,
    destinacao,
    regime,
    compCusto.valorProdutoBruto,
    marco,
    ano,
  ]);

  // ---------------------------------------------------------------------------
  // 3.2 ANÁLISE DO SIMPLES HÍBRIDO E PONTO DE INFLEXÃO (BREAK-EVEN LC 214/25)
  // ---------------------------------------------------------------------------
  const analiseSimplesHibrido = useMemo(() => {
    const faturamentoMensal = Math.max(1, rbt12 / 12);
    const comprasInsumos = faturamentoMensal * (hibridoComprasCreditoPct / 100);
    const aliqDasOriginal = sugestao?.aliquotasAplicadas.dasEfetivoPct ?? 9.5;
    const aliqIbsCbsAno =
      Math.round(
        ((sugestao?.aliquotasAplicadas.cbsPct ?? 8.8) +
          (sugestao?.aliquotasAplicadas.ibsPct ?? 0.1)) *
          100
      ) / 100;

    const calc = calcularDetalhamentoSimplesHibrido({
      ano,
      faturamentoMensal,
      aliquotaDasEfetivaPct: aliqDasOriginal,
      comprasInsumosMercadorias: comprasInsumos,
      aliquotaMediaCreditoEntradaPct: aliqIbsCbsAno,
      aliquotaIbsCbsVendaPct: aliqIbsCbsAno,
      marco,
    });

    const cenarioPleno2033 = calcularDetalhamentoSimplesHibrido({
      ano: 2033,
      faturamentoMensal,
      aliquotaDasEfetivaPct: aliqDasOriginal,
      comprasInsumosMercadorias: comprasInsumos,
      aliquotaMediaCreditoEntradaPct: 26.5,
      aliquotaIbsCbsVendaPct: 26.5,
      marco,
    });

    const creditoB2bTradicionalPct = Math.round(aliqDasOriginal * 0.35 * 100) / 100;
    const creditoB2bHibridoPct = aliqIbsCbsAno;
    const ganhoCompetitividadeB2bPct = Math.round((creditoB2bHibridoPct - creditoB2bTradicionalPct) * 100) / 100;
    const ganhoCompetitividadeB2bValor = Math.round(faturamentoMensal * (hibridoMixB2bPct / 100) * (ganhoCompetitividadeB2bPct / 100) * 100) / 100;

    return {
      ...calc,
      faturamentoMensalReferencia: Math.round(faturamentoMensal * 100) / 100,
      aliquotaIbsCbsAnoSelecionadoPct: aliqIbsCbsAno,
      aliquotaIbsCbsPlena2033Pct: 26.5,
      cenarioPleno2033,
      creditoB2bTradicionalPct,
      creditoB2bHibridoPct,
      ganhoCompetitividadeB2bPct,
      ganhoCompetitividadeB2bValor,
    };
  }, [ano, rbt12, hibridoComprasCreditoPct, hibridoMixB2bPct, sugestao, marco]);

  // ---------------------------------------------------------------------------
  // 3.3 SUB-ETAPA 18.5: SIMULADOR DUAL-STACK 2027, MESA DE COMPRAS & COMBUSTÍVEIS
  // ---------------------------------------------------------------------------
  const simulacaoDualStack = useMemo(() => {
    const pLiq =
      resultado?.preco.vProdLiq && resultado.preco.vProdLiq > 0
        ? resultado.preco.vProdLiq
        : compCusto.custoUnitarioReal > 0
        ? compCusto.custoUnitarioReal
        : 100;
    const dadosPrSim = resolverAliquotaPrBitemporal(itemAtual.ncm || '', `${ano}-06-15`);
    const aliqIcms =
      sugestao?.aliquotasAplicadas.icmsVendaPct ??
      (ufDestino.toUpperCase() === 'PR' ? dadosPrSim.aliquotaIcmsPct : 12.0);
    const aliqCbs = sugestao?.aliquotasAplicadas.cbsPct ?? 8.8;
    const aliqIbs = sugestao?.aliquotasAplicadas.ibsPct ?? 0.1;
    const aliqIs = sugestao?.aliquotasAplicadas.isPct ?? 0;
    return simularPrecificacaoDualStack2027PR({
      precoLiquidoSemTributos: pLiq,
      aliquotaIcmsPrPct: aliqIcms,
      aliquotaFecopPrPct: ufDestino.toUpperCase() === 'PR' ? dadosPrSim.aliquotaFecopPct : 0,
      aliquotaCbsPct: aliqCbs,
      aliquotaIbsPct: aliqIbs,
      aliquotaIsPct: aliqIs,
      incluirIbsCbsBcIcms,
    });
  }, [resultado?.preco.vProdLiq, compCusto.custoUnitarioReal, sugestao, ufDestino, incluirIbsCbsBcIcms, itemAtual.ncm, ano]);

  const premissasAdrcSt = useMemo(() => {
    const dadosPrAdrc = resolverAliquotaPrBitemporal(itemAtual.ncm || '', `${ano}-06-15`);
    const aliqTotal = dadosPrAdrc.ehCombustivelMonofasico ? 0 : dadosPrAdrc.aliquotaTotalPct;
    const aliqFecop = dadosPrAdrc.ehCombustivelMonofasico ? 0 : dadosPrAdrc.aliquotaFecopPct;
    const mvaBase =
      typeof itemAtual.pMVAST === 'number' && Number.isFinite(itemAtual.pMVAST) && itemAtual.pMVAST > 0
        ? itemAtual.pMVAST
        : 40;
    const baseUnitEntrada =
      compCusto.custoUnitarioReal > 0
        ? compCusto.custoUnitarioReal
        : Math.max(0, Number(itemAtual.valorBrutoEntrada) || 100);
    const bcStUnit = Math.round(baseUnitEntrada * (1 + mvaBase / 100) * 100) / 100;
    const icmsSupUnit = Math.round(bcStUnit * (aliqTotal / 100) * 100) / 100;
    const pvB2cInicial =
      resultado?.preco.precoFinal && resultado.preco.precoFinal > 0
        ? Math.round(resultado.preco.precoFinal * 100) / 100
        : Math.round(bcStUnit * 0.95 * 100) / 100;
    const regimeEmpresa: RegimeEmpresaAdrcSt =
      regime === 'simples' || regime === 'simples_hibrido'
        ? 'SIMPLES_NACIONAL'
        : regime === 'real'
        ? 'LUCRO_REAL'
        : 'LUCRO_PRESUMIDO';
    return {
      regimeEmpresa,
      aliquotaIcmsInicialPct: aliqTotal,
      aliquotaFecopInicialPct: aliqFecop,
      bcIcmsStUnitInicial: bcStUnit,
      icmsStSuportadoUnitInicial: icmsSupUnit,
      precoVendaUnitarioB2cInicial: pvB2cInicial,
      mvaOriginalInicialPct: mvaBase,
    };
  }, [itemAtual.ncm, itemAtual.pMVAST, itemAtual.valorBrutoEntrada, ano, compCusto.custoUnitarioReal, resultado, regime]);

  const resultadoMesaCompras = useMemo(() => {
    const dataRef = `${ano}-06-15`;
    const ncmMesa = itemAtual.ncm || '87082999';
    const exclusaoMesa = verificarExclusaoStPr(ncmMesa, itemAtual.cest, dataRef);
    const overrideMva =
      !exclusaoMesa.excluidoDaSt &&
      typeof itemAtual.pMVAST === 'number' &&
      Number.isFinite(itemAtual.pMVAST) &&
      itemAtual.pMVAST > 0
        ? itemAtual.pMVAST
        : undefined;
    return compararCotacoesMesaMultiUf({
      regimeComprador: regime,
      ncm: ncmMesa,
      cest: itemAtual.cest,
      origemMercadoria,
      finalidade: destinacao === 'uso_consumo' || destinacao === 'ativo_imobilizado' ? 'USO_CONSUMO_ATIVO' : 'REVENDA',
      dataFatoGerador: dataRef,
      taxaCapitalGiroMensalPct: taxaCapGiroMesa,
      prazoMedioEstoqueDias: prazoEstoqueMesa,
      mvaOriginalOverridePct: overrideMva,
      cotacoes: cotacoesMesa,
    });
  }, [regime, itemAtual.ncm, itemAtual.cest, itemAtual.pMVAST, origemMercadoria, destinacao, ano, taxaCapGiroMesa, prazoEstoqueMesa, cotacoesMesa]);


  // Citações Normativas para o Design System (LegalCitationBlock - Marco 1)
  const citacoesNormativas = useMemo<NormativeCitation[]>(() => {
    return obterFontesNormativasPorAba('precificacao');
  }, []);

  // 4 Macro-KPIs formatados para o KpiStrip (WCAG AA + Tabular Nums)
  const kpiItems = useMemo<KpiItemData[]>(() => {
    const pv = resultado?.preco.precoFinal ?? 0;
    const margemRealizada = resultado?.resultado.margemRealizadaPct ?? 0;
    const lucroLiq = resultado?.resultado.lucroLiquido ?? 0;

    const totalTributosSaida = resultado
      ? (resultado.relatorioMargens?.tributosVendaPorDentro ?? resultado.preco.vICMS) +
        resultado.preco.vCBS +
        resultado.preco.vIBS +
        resultado.resultado.irpjCsll
      : 0;
    const cargaTribPct = pv > 0 ? (totalTributosSaida / pv) * 100 : 0;

    const melhorRegimeObj = comparativo?.melhorMargemLiquida;
    const melhorRegimeNome = melhorRegimeObj
      ? melhorRegimeObj.regime === 'simples'
        ? 'Simples Nacional'
        : melhorRegimeObj.regime === 'simples_hibrido'
        ? 'Simples Híbrido'
        : melhorRegimeObj.regime === 'presumido'
        ? 'Lucro Presumido'
        : 'Lucro Real'
      : 'Calculando...';

    return [
      {
        id: 'kpi-pv',
        label: 'Preço de Venda Sugerido (vNF)',
        value: resultado ? `R$ ${pv.toFixed(2)}` : 'R$ 0,00',
        subValue: `vProd Líquido (R$ ${(resultado?.preco.vProdLiq ?? 0).toFixed(2)}) + Tributos`,
        trafficLight: 'info',
        statusLabel: 'Preço Final',
        tooltipText: 'Preço sugerido na nota fiscal com markup e tributos apurados (NBC TG 16)',
      },
      {
        id: 'kpi-margem',
        label: 'Margem Líquida Realizada',
        value: resultado ? `${margemRealizada.toFixed(1)}%` : '0.0%',
        subValue: `R$ ${lucroLiq.toFixed(2)} por unidade`,
        trafficLight: margemRealizada >= margemAlvo ? 'success' : margemRealizada > 0 ? 'warning' : 'danger',
        statusLabel: margemRealizada >= margemAlvo ? 'Meta Atingida' : 'Abaixo da Meta',
        trend: margemRealizada >= margemAlvo ? 'up' : 'down',
        trendValue: `Alvo: ${margemAlvo}%`,
      },
      {
        id: 'kpi-carga',
        label: 'Carga Tributária Efetiva',
        value: resultado ? `${cargaTribPct.toFixed(1)}%` : '0.0%',
        subValue: `ICMS/DAS + IVA Dual + IRPJ (R$ ${totalTributosSaida.toFixed(2)})`,
        trafficLight: 'info',
        statusLabel: 'Carga Total',
        tooltipText: 'Percentual total de tributos incidentes sobre o preço bruto final na nota',
      },
      {
        id: 'kpi-cenario',
        label: 'Regime Mais Vantajoso',
        value: melhorRegimeNome,
        subValue: melhorRegimeObj ? `Maior Margem: ${melhorRegimeObj.margemLiquidaPct.toFixed(1)}%` : '',
        trafficLight: 'success',
        statusLabel: 'Recomendado',
        trend: 'up',
        tooltipText: 'Regime fiscal mais rentável apurado na simulação comparativa quádrupla',
      },
    ];
  }, [resultado, margemAlvo, comparativo]);


  // Callbacks de manipulação persistente de alíquotas
  const aplicarCampoOverride = useCallback(
    (campo: keyof AliquotasSugeridas, valor: number) => {
      setAliquota(campo, valor);
    },
    [setAliquota]
  );

  const limparOverrides = useCallback(() => {
    restaurarPadrao();
  }, [restaurarPadrao]);

  // ---------------------------------------------------------------------------
  // 4. EXPORTAÇÃO SEGURA: LAUDO HTML IMPRIMÍVEL (Sanitização via esc())
  // ---------------------------------------------------------------------------
  const exportarLaudoHtml = useCallback((modo: 'resumido' | 'detalhado' = 'detalhado') => {
    if (!resultado || !comparativo) return;

    const cfopVendaDest = resultado.cfopVendaDestinatario || determinarCfopVendaDestinatario(itemAtual, ufDestino);
    const cfopExibicao = `Origem: ${itemAtual.cfop || '5102'} ➔ Entrada: ${deParaCfop?.cfopEntrada || '1102'} ➔ Venda (Dest.): ${cfopVendaDest}`;
    const htmlContent = gerarHtmlLaudoPrecificacao({
      modo,
      itemAtual,
      cfopExibicao,
      destinacao,
      crtEmitente,
      regime,
      ufOrigem,
      ufDestino,
      ano,
      compCusto,
      resultado,
      comparativo,
      custosFixosTotais,
      tipoEstabelecimento,
      beneficiosFiscais,
      analiseSimplesHibrido,
      quantidade: itemAtual.quantidade,
      despesasVarPct: despesasVar,
    });

    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    if (!win) {
      const a = document.createElement('a');
      a.href = url;
      a.download = `laudo_precificacao_${itemAtual.codigo || 'item'}_${modo}.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }, [
    resultado,
    comparativo,
    deParaCfop,
    itemAtual,
    destinacao,
    crtEmitente,
    regime,
    ufOrigem,
    ufDestino,
    compCusto,
    ano,
    custosFixosTotais,
    tipoEstabelecimento,
    beneficiosFiscais,
    analiseSimplesHibrido,
    despesasVar,
  ]);

  // ---------------------------------------------------------------------------
  // 5. EXPORTAÇÃO SEGURA: CSV / PLANILHA EXCEL
  // ---------------------------------------------------------------------------
  const exportarCsv = useCallback(() => {
    if (!reforma || !marco) return;

    const itensParaExportar = itensRateados.length > 0 ? itensRateados : [itemAtual];
    const linhas = gerarLinhasCsvPrecificacaoLote({
      itensParaExportar,
      loteAuditados,
      acertosPorChave,
      itemEmFocoIndex: itemIndex,
      destinacao,
      ufOrigem,
      ufDestino,
      origemMercadoriaFallback: origemMercadoria,
      crtEmitenteFallback: crtEmitente,
      modFreteFallback: modFrete,
      pisCofinsMonofasicoFallback: pisCofinsMonofasico,
      baseReduzidaSaidaPctFallback: baseReduzidaSaidaPct,
      tipoEstabelecimento,
      regime,
      documentoInidoneo,
      paramsPreco,
      custosFixosTotais,
      ano,
      rbt12,
      convenioIcmsSelecionado,
      hibridoComprasCreditoPct,
      hibridoMixB2bPct,
      reforma,
      marco,
      overrides: sugestao?.aliquotasAplicadas,
    });

    const csvContent = '\uFEFF' + linhas.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `planilha_precificacao_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [
    itensRateados,
    itemAtual,
    itemIndex,
    loteAuditados,
    acertosPorChave,
    destinacao,
    ufOrigem,
    ufDestino,
    origemMercadoria,
    crtEmitente,
    modFrete,
    pisCofinsMonofasico,
    baseReduzidaSaidaPct,
    tipoEstabelecimento,
    regime,
    documentoInidoneo,
    paramsPreco,
    custosFixosTotais,
    ano,
    rbt12,
    convenioIcmsSelecionado,
    hibridoComprasCreditoPct,
    hibridoMixB2bPct,
    reforma,
    marco,
    sugestao,
  ]);

  // ---------------------------------------------------------------------------
  // 6. RENDERIZAÇÃO PRINCIPAL DO COMPONENTE
  // ---------------------------------------------------------------------------
  return (
    <section className="painel-precificacao" aria-label="Painel de Precificação e Margens">
      <div className="st-page-header">
        <div>
          <div className="st-page-title-row">
            <h2 className="st-page-title">Precificação &amp; Margens</h2>
            <span className="st-badge-norma">CPC 16 (R1)</span>
            <span className="st-badge-norma">LC 214/2025</span>
            <span className="st-badge-norma">SEFA/PR 48/2026</span>
          </div>
          <p className="hint" style={{ margin: '4px 0 0' }}>
            Formação de preço nos 4 regimes com custo real de aquisição, Split Payment e comparativo estratégico B2B.
          </p>
        </div>
      </div>

      {empresaAtiva ? (
        <div
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--accent-blue)',
            borderRadius: 6,
            padding: '10px 14px',
            marginBottom: 16,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: 13,
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div>
            🏢 <b>Empresa Ativa:</b> {empresaAtiva.razaoSocial} &middot; CNPJ:{' '}
            <span className="mono">{formatarCnpj(empresaAtiva.cnpj)}</span> &middot; UF: <b>{empresaAtiva.uf}</b> &middot; Regime Sincronizado:{' '}
            <b>{perfilAtivo?.regimeTributario || 'Não configurado'}</b>
            {itemAtual.itemAuditado?.contextoEmpresa?.cnaePrincipal && (
              <> &middot; Atividade: <b>{itemAtual.itemAuditado.contextoEmpresa.perfilAtividade}</b></>
            )}
          </div>
          <span className="badge blue" style={{ fontSize: 11, fontWeight: 600 }}>
            Regime Ativo Conectado ({itemAtual.itemAuditado?.contextoEmpresa?.dataFatoGerador || 'vigente'})
          </span>
        </div>
      ) : (
        <div
          role="status"
          aria-live="polite"
          style={{
            background: 'var(--accent-amber-subtle)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: 'var(--warn)',
            borderRadius: 6,
            padding: '8px 14px',
            marginBottom: 16,
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          ⚠️ Nenhuma empresa ativa selecionada: simulação utilizando parâmetros manuais (alíquotas customizadas em useParametrosPrecificacao preservadas).
        </div>
      )}
      {/* CABEÇALHO EXECUTIVO */}
      <div className="card" style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 style={{ margin: 0 }}>💰 Motor de Precificação & Composição de Custo Real</h2>
            <p className="hint" style={{ margin: '4px 0 0' }}>
              NBC TG 16 / OT CFC 01/2026 · Formação de preço nos 4 regimes com apuração de IBS/CBS e créditos B2B
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-secundario st-touch-target"
              style={{ fontSize: '13px', padding: '6px 12px', minHeight: '44px' }}
              onClick={() => exportarLaudoHtml('resumido')}
              disabled={!resultado}
              title="Gerar laudo executivo resumido de alta legibilidade para diretoria"
            >
              📄 Exportar Resumido
            </button>
            <button
              type="button"
              className="btn st-touch-target"
              style={{ fontSize: '13px', padding: '8px 16px', minHeight: '44px' }}
              onClick={() => exportarLaudoHtml('detalhado')}
              disabled={!resultado}
              title="Gerar laudo pericial fiscal completo com todas as seções e fundamentações"
            >
              📑 Exportar Detalhado
            </button>
            <button
              type="button"
              className="btn-secundario st-touch-target"
              style={{ fontSize: '13px', padding: '6px 14px', minHeight: '44px' }}
              onClick={exportarCsv}
              disabled={carregando}
              title="Exportar planilha formatada em CSV para análise em Excel"
            >
              📊 Exportar CSV
            </button>
            {itens.length > 0 && (
              <span className="badge green" style={{ fontSize: '12px', padding: '4px 8px' }}>
                📦 {itens.length} {itens.length === 1 ? 'item da NF-e' : 'itens da NF-e'}
              </span>
            )}
            {(decisaoAtivaItem || (audItemAtivo?.saneamentoNcm?.overrideAtivo && audItemAtivo.saneamentoNcm.ncmSaneadoSaida)) && (
              <span
                data-testid="badge-cadastro-saneado"
                className="badge alta tabular-nums"
                style={{ fontSize: '12px', padding: '4px 8px' }}
                title={decisaoAtivaItem?.justificativaLegal || audItemAtivo?.saneamentoNcm?.orientacaoOperacional}
              >
                ✓ Cadastro Saneado Aplicado (XML: {ncmEscrituradoEntradaItem.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3')})
              </span>
            )}
          </div>
        </div>

        {/* Seletor de itens quando há múltiplos produtos */}
        {itens.length > 1 && (
          <div style={{ marginTop: 14, padding: 10, background: 'var(--bg-subtle)', borderRadius: 6 }}>
            <label htmlFor="select-item-nfe" style={{ fontWeight: 600, marginRight: 10 }}>
              Selecione o produto da nota para precificar:
            </label>
            <select
              id="select-item-nfe"
              value={itemIndex}
              onChange={(e) => {
                setItemIndex(Number(e.target.value));
              }}
              style={{ maxWidth: 480, minHeight: '44px' }}
            >
              {itensAtuais.map((it, idx) => (
                <option key={idx} value={idx}>
                  #{it.index || idx + 1} - {it.codigo} | {it.descricao.slice(0, 45)}... (NCM: {it.ncm})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* KPI STRIP DE FORMAÇÃO DE PREÇO (4 MACRO-INDICADORES FORMATADOS COM TABULAR-NUMS) */}
      <div style={{ marginBottom: 20 }}>
        <KpiStrip
          items={kpiItems}
          level={nivel}
          showConsolidatedTrafficLightBar
          proportions={{
            regularPct: (resultado?.resultado.margemRealizadaPct ?? 0) >= margemAlvo ? 70 : 40,
            warningPct: 20,
            riskPct: (resultado?.resultado.margemRealizadaPct ?? 0) < margemAlvo ? 40 : 10,
          }}
        />
      </div>

      {carregando ? (
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          <p>Carregando tabelas oficiais da Reforma Tributária e Marco Legal...</p>
        </div>
      ) : (
        <>
          {/* =============================================================== */}
          {/* 1. CENÁRIO FISCAL DA EMPRESA (HORIZONTAIS, FECHADO POR PADRÃO)  */}
          {/* =============================================================== */}
          <div className="card" data-testid="card-cenario-fiscal" style={{ width: '100%', marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0 }}>1. CENÁRIO FISCAL DA EMPRESA</h3>
                <span
                  role="status"
                  aria-live="polite"
                  data-testid="status-persistencia-cenario"
                  className={`badge ${erroCenario ? 'red' : salvandoCenario ? 'yellow' : 'green'} tabular-nums`}
                  style={{ fontSize: '11px' }}
                >
                  {erroCenario
                    ? `⚠️ Erro: ${erroCenario}`
                    : salvandoCenario
                    ? '⏳ Salvando cenário...'
                    : carregandoCenario
                    ? '⏳ Carregando...'
                    : cenarioSalvoRecentemente || cenarioPersistido
                    ? '✓ Cenário salvo (Persistido)'
                    : '✓ Persistido'}
                </span>
              </div>

              <div className="tabular-nums" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge grey mono" style={{ fontSize: '11px' }}>
                  {regime.toUpperCase()} · {ano} · {ufOrigem} → {ufDestino}
                </span>
                <span className="badge grey mono" style={{ fontSize: '11px' }}>
                  Margem {margemAlvo}% · Desp {despesasVar}% · RBT12 R$ {rbt12.toLocaleString('pt-BR')}
                </span>
                <button
                  type="button"
                  data-testid="toggle-cenario-fiscal"
                  className="btn-secundario st-touch-target"
                  aria-expanded={cenarioAberto}
                  aria-controls={cenarioBodyId}
                  onClick={() => setCenarioAberto((prev) => !prev)}
                  style={{ fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
                >
                  {cenarioAberto ? '▲ Fechar Cenário Fiscal' : '▼ Configurar Cenário Fiscal'}
                </button>
              </div>
            </div>

            <div id={cenarioBodyId} hidden={!cenarioAberto} style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border-muted)' }}>
              <PrecificarParametrosForm
                mode="cenario"
                compactContainer
                regime={regime}
                setRegime={handleSetRegime}
                ano={ano}
                setAno={handleSetAno}
                ufOrigem={ufOrigem}
                setUfOrigem={handleSetUfOrigem}
                ufDestino={ufDestino}
                setUfDestino={handleSetUfDestino}
                margemAlvo={margemAlvo}
                setMargemAlvo={handleSetMargemAlvo}
                despesasVar={despesasVar}
                setDespesasVar={handleSetDespesasVar}
                rbt12={rbt12}
                setRbt12={handleSetRbt12}
                documentoInidoneo={documentoInidoneo}
                setDocumentoInidoneo={handleSetDocumentoInidoneo}
                incluirIbsCbsBcIcms={incluirIbsCbsBcIcms}
                setIncluirIbsCbsBcIcms={handleSetIncluirIbsCbsBcIcms}
              />
            </div>
          </div>

          {/* =============================================================== */}
          {/* 2. ALÍQUOTAS APLICADAS & EDIÇÃO (HORIZONTAIS RECOLHÍVEL)        */}
          {/* =============================================================== */}
          <PrecificarParametrosForm
            mode="aliquotas"
            temCustomizacao={temCustomizacao}
            camposCustomizados={camposCustomizados}
            limparOverrides={limparOverrides}
            resetLabel="Restaurar Alíquotas Padrão"
            modoEdicao={modoEdicao}
            setModoEdicao={setModoEdicao}
            sugestao={sugestao}
            overrides={overrides}
            aplicarCampoOverride={aplicarCampoOverride}
            empresaNome={empresaAtiva?.razaoSocial}
            aliquotasAbertas={aliquotasAbertas}
            setAliquotasAbertas={setAliquotasAbertas}
            aliquotasBodyId={aliquotasBodyId}
          />

          {/* =============================================================== */}
          {/* 3. GRADE LADO A LADO: BLOCO A | BLOCO B                        */}
          {/* =============================================================== */}
          <div className="st-blocos-ab-grid" data-testid="grid-blocos-a-b">
            <div style={{ minWidth: 0 }}>
              <PrecificarEntradaCpc16Card
                section="blocoA"
                premissasSectionId="sec-premissas-rastreabilidade"
                nivel={nivel}
                isGerencial={isGerencial}
                isSenior={isSenior}
                itemAtual={itemAtual}
                audItem={audItemAtivo}
                decisaoAtiva={decisaoAtivaItem}
                ncmEscrituradoEntrada={ncmEscrituradoEntradaItem}
                deParaCfop={deParaCfop}
                resultado={resultado}
                ufDestino={ufDestino}
                destinacao={destinacao}
                setDestinacao={setDestinacao}
                crtEmitente={crtEmitente}
                setCrtEmitente={setCrtEmitente}
                origemMercadoria={origemMercadoria}
                setOrigemMercadoria={setOrigemMercadoria}
                tipoEstabelecimento={tipoEstabelecimento}
                setTipoEstabelecimento={setTipoEstabelecimento}
                baseReduzidaSaidaPct={baseReduzidaSaidaPct}
                setBaseReduzidaSaidaPct={setBaseReduzidaSaidaPct}
                pisCofinsMonofasico={pisCofinsMonofasico}
                setPisCofinsMonofasico={setPisCofinsMonofasico}
                modFrete={modFrete}
                setModFrete={setModFrete}
                freteCteTotal={freteCteTotal}
                setFreteCteTotal={setFreteCteTotal}
                icmsFreteCteTotal={icmsFreteCteTotal}
                setIcmsFreteCteTotal={setIcmsFreteCteTotal}
                criterioRateio={criterioRateio}
                setCriterioRateio={setCriterioRateio}
                beneficiosFiscais={beneficiosFiscais}
                convenioIcmsSelecionado={convenioIcmsSelecionado}
                setConvenioIcmsSelecionado={setConvenioIcmsSelecionado}
                compCusto={compCusto}
              />
            </div>

            <div style={{ minWidth: 0 }}>
              <PrecificarSplitPaymentCard
                section="blocoB"
                regime={regime}
                ano={ano}
                quantidade={itemAtual.quantidade}
                despesasVarPct={despesasVar}
                tipoEstabelecimento={tipoEstabelecimento}
                resultado={resultado}
                erroCalculo={erroCalculo}
                decompPreco={decompPreco}
                compCusto={compCusto}
                comparativo={comparativo}
                custosFixosTotais={custosFixosTotais}
                setCustosFixosTotais={setCustosFixosTotais}
              />
            </div>
          </div>

          {/* =============================================================== */}
          {/* 4. BLOCO C (COMPARATIVO 4 REGIMES + PONTO DE INFLEXÃO HÍBRIDO) */}
          {/* =============================================================== */}
          <div data-testid="bloco-c-comparativo">
            <PrecificarSplitPaymentCard
              section="blocoC_e_Regimes"
              regime={regime}
              ano={ano}
              quantidade={itemAtual.quantidade}
              despesasVarPct={despesasVar}
              tipoEstabelecimento={tipoEstabelecimento}
              resultado={resultado}
              erroCalculo={erroCalculo}
              decompPreco={decompPreco}
              compCusto={compCusto}
              comparativo={comparativo}
              custosFixosTotais={custosFixosTotais}
              setCustosFixosTotais={setCustosFixosTotais}
            />

            <PrecificarDualStack2027Card
              section="simplesHibrido"
              ano={ano}
              regime={regime}
              isSenior={isSenior}
              hibridoComprasCreditoPct={hibridoComprasCreditoPct}
              setHibridoComprasCreditoPct={setHibridoComprasCreditoPct}
              hibridoMixB2bPct={hibridoMixB2bPct}
              setHibridoMixB2bPct={setHibridoMixB2bPct}
              analiseSimplesHibrido={analiseSimplesHibrido}
              incluirIbsCbsBcIcms={incluirIbsCbsBcIcms}
              setIncluirIbsCbsBcIcms={handleSetIncluirIbsCbsBcIcms}
              simulacaoDualStack={simulacaoDualStack}
              expandirMesaCompras={expandirMesaCompras}
              setExpandirMesaCompras={setExpandirMesaCompras}
              taxaCapGiroMesa={taxaCapGiroMesa}
              setTaxaCapGiroMesa={setTaxaCapGiroMesa}
              prazoEstoqueMesa={prazoEstoqueMesa}
              setPrazoEstoqueMesa={setPrazoEstoqueMesa}
              cotacoesMesa={cotacoesMesa}
              onAtualizarCotacao={handleAtualizarCotacaoMesa}
              resultadoMesaCompras={resultadoMesaCompras}
              ncmAtivo={itemAtual.ncm}
              cestAtivo={itemAtual.cest}
              origemMercadoriaAtiva={origemMercadoria}
              finalidadeAtiva={destinacao === 'uso_consumo' || destinacao === 'ativo_imobilizado' ? 'USO_CONSUMO_ATIVO' : 'REVENDA'}
              mvaOriginalOverridePct={itemAtual.pMVAST}
            />
          </div>

          {/* =============================================================== */}
          {/* 5. MESA DE COMPRAS PR (IMEDIATAMENTE ABAIXO DO BLOCO C)        */}
          {/* =============================================================== */}
          <div data-testid="destaque-mesa-compras">
            <PrecificarDualStack2027Card
              section="mesaCompras"
              ano={ano}
              regime={regime}
              isSenior={isSenior}
              hibridoComprasCreditoPct={hibridoComprasCreditoPct}
              setHibridoComprasCreditoPct={setHibridoComprasCreditoPct}
              hibridoMixB2bPct={hibridoMixB2bPct}
              setHibridoMixB2bPct={setHibridoMixB2bPct}
              analiseSimplesHibrido={analiseSimplesHibrido}
              incluirIbsCbsBcIcms={incluirIbsCbsBcIcms}
              setIncluirIbsCbsBcIcms={handleSetIncluirIbsCbsBcIcms}
              simulacaoDualStack={simulacaoDualStack}
              expandirMesaCompras={expandirMesaCompras}
              setExpandirMesaCompras={setExpandirMesaCompras}
              taxaCapGiroMesa={taxaCapGiroMesa}
              setTaxaCapGiroMesa={setTaxaCapGiroMesa}
              prazoEstoqueMesa={prazoEstoqueMesa}
              setPrazoEstoqueMesa={setPrazoEstoqueMesa}
              cotacoesMesa={cotacoesMesa}
              onAtualizarCotacao={handleAtualizarCotacaoMesa}
              resultadoMesaCompras={resultadoMesaCompras}
              ncmAtivo={itemAtual.ncm}
              cestAtivo={itemAtual.cest}
              origemMercadoriaAtiva={origemMercadoria}
              finalidadeAtiva={destinacao === 'uso_consumo' || destinacao === 'ativo_imobilizado' ? 'USO_CONSUMO_ATIVO' : 'REVENDA'}
              mvaOriginalOverridePct={itemAtual.pMVAST}
            />
          </div>

          {/* =============================================================== */}
          {/* 6. RASTREABILIDADE CFOP/FRETE, RADAR AD REM & FUNDAMENTAÇÃO    */}
          {/* =============================================================== */}
          <div style={{ marginTop: 20 }}>
            <PrecificarEntradaCpc16Card
              section="rastreabilidade"
              premissasSectionId="sec-premissas-rastreabilidade"
              nivel={nivel}
              isGerencial={isGerencial}
              isSenior={isSenior}
              itemAtual={itemAtual}
              audItem={audItemAtivo}
              decisaoAtiva={decisaoAtivaItem}
              ncmEscrituradoEntrada={ncmEscrituradoEntradaItem}
              deParaCfop={deParaCfop}
              resultado={resultado}
              ufDestino={ufDestino}
              destinacao={destinacao}
              setDestinacao={setDestinacao}
              crtEmitente={crtEmitente}
              setCrtEmitente={setCrtEmitente}
              origemMercadoria={origemMercadoria}
              setOrigemMercadoria={setOrigemMercadoria}
              tipoEstabelecimento={tipoEstabelecimento}
              setTipoEstabelecimento={setTipoEstabelecimento}
              baseReduzidaSaidaPct={baseReduzidaSaidaPct}
              setBaseReduzidaSaidaPct={setBaseReduzidaSaidaPct}
              pisCofinsMonofasico={pisCofinsMonofasico}
              setPisCofinsMonofasico={setPisCofinsMonofasico}
              modFrete={modFrete}
              setModFrete={setModFrete}
              freteCteTotal={freteCteTotal}
              setFreteCteTotal={setFreteCteTotal}
              icmsFreteCteTotal={icmsFreteCteTotal}
              setIcmsFreteCteTotal={setIcmsFreteCteTotal}
              criterioRateio={criterioRateio}
              setCriterioRateio={setCriterioRateio}
              beneficiosFiscais={beneficiosFiscais}
              convenioIcmsSelecionado={convenioIcmsSelecionado}
              setConvenioIcmsSelecionado={setConvenioIcmsSelecionado}
              compCusto={compCusto}
            />
          </div>

          <div style={{ marginTop: 16 }}>
            <ProgressiveSection
              id="sec-dual-stack-mesa-compras"
              title="Radar Logístico 2027 & Combustíveis Ad Rem (Convênios ICMS 127/26 e 128/26)"
              subtitle="Monofasia Ad Rem sobre diesel, gasolina e GLP; módulos CPC 16 R1, Benefícios e Dual-Stack na gaveta lateral direita"
              minLevel="senior"
              currentLevel={nivel}
              defaultExpanded={isSenior}
              onDemandTriggerLabel="Expandir Radar Combustíveis Ad Rem 2027"
              badge={<span className="badge amber" style={{ fontSize: '11px' }}>Nível Sênior</span>}
            >
              <PrecificarDualStack2027Card
                section="radarLogistico"
                ano={ano}
                regime={regime}
                isSenior={isSenior}
                hibridoComprasCreditoPct={hibridoComprasCreditoPct}
                setHibridoComprasCreditoPct={setHibridoComprasCreditoPct}
                hibridoMixB2bPct={hibridoMixB2bPct}
                setHibridoMixB2bPct={setHibridoMixB2bPct}
                analiseSimplesHibrido={analiseSimplesHibrido}
                incluirIbsCbsBcIcms={incluirIbsCbsBcIcms}
                setIncluirIbsCbsBcIcms={handleSetIncluirIbsCbsBcIcms}
                simulacaoDualStack={simulacaoDualStack}
                expandirMesaCompras={expandirMesaCompras}
                setExpandirMesaCompras={setExpandirMesaCompras}
                taxaCapGiroMesa={taxaCapGiroMesa}
                setTaxaCapGiroMesa={setTaxaCapGiroMesa}
                prazoEstoqueMesa={prazoEstoqueMesa}
                setPrazoEstoqueMesa={setPrazoEstoqueMesa}
                cotacoesMesa={cotacoesMesa}
                onAtualizarCotacao={handleAtualizarCotacaoMesa}
                resultadoMesaCompras={resultadoMesaCompras}
              />
            </ProgressiveSection>
          </div>

          {/* =============================================================== */}
          {/* SEÇÃO 5: FUNDAMENTAÇÃO LEGAL & FONTES OFICIAIS (LEGAL CITATION BLOCK) */}
          {/* =============================================================== */}
          <div style={{ marginTop: 24, marginBottom: 24 }}>
            <LegalCitationBlock
              citations={citacoesNormativas}
              currentLevel={nivel}
              title="Fundamentação Normativa & Memória Pericial (CPC 16 (R1) / LC 214/2025 / LC 227/2026 / RICMS-PR)"
              defaultCollapsed={!isSenior}
              calculationMemory={`Preço Venda Líquido = Custo Unitário Real (R$ ${compCusto.custoUnitarioReal.toFixed(2)}) / [1 - Despesas Variáveis (${despesasVar}%) - Margem Líquida Pretendida (${margemAlvo}%) - Tributos por Dentro (${(resultado?.relatorioMargens?.tributosVendaPorDentro ?? resultado?.preco.vICMS ?? 0).toFixed(2)})]\nPreço Final vNF = vProd Líquido + IBS (${sugestao?.aliquotasAplicadas.ibsPct ?? 0.1}%) + CBS (${sugestao?.aliquotasAplicadas.cbsPct ?? 8.8}%) + Imposto Seletivo (${sugestao?.aliquotasAplicadas.isPct ?? 0}%)`}
            />

            {/* Gaveta opcional com as 28 normas oficiais */}
            <div style={{ marginTop: 12, textAlign: 'right' }}>
              <button
                type="button"
                className="btn-secundario st-touch-target"
                aria-expanded={expandirMarcoLegal}
                aria-controls={catalogoNormasId}
                style={{ fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
                onClick={() => setExpandirMarcoLegal(!expandirMarcoLegal)}
              >
                {expandirMarcoLegal ? '▲ Ocultar Catálogo Completo' : '▼ Ver Catálogo de 28 Normas Oficiais'}
              </button>
            </div>

            {expandirMarcoLegal && (
              <div id={catalogoNormasId} className="card" style={{ marginTop: 10 }}>
                <div style={{ maxHeight: 320, overflowY: 'auto', border: '1px solid var(--border-muted)', borderRadius: 6 }}>
                  <table style={{ width: '100%', fontSize: '11.5px', borderCollapse: 'collapse' }}>
                    <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-card-subtle)', zIndex: 1 }}>
                      <tr>
                        <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-medium)' }}>ID</th>
                        <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-medium)' }}>Norma</th>
                        <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-medium)' }}>Tema</th>
                        <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-medium)' }}>Vigência</th>
                        <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-medium)' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fontesOficiais.map((f) => (
                        <tr key={f.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '6px 8px', fontFamily: 'monospace', fontWeight: 600 }}>{f.id}</td>
                          <td style={{ padding: '6px 8px' }}>{f.norma}</td>
                          <td style={{ padding: '6px 8px' }}>{f.tema}</td>
                          <td style={{ padding: '6px 8px' }}>{f.vigencia}</td>
                          <td style={{ padding: '6px 8px' }}>
                            <span className={`badge ${f.status === 'confirmado' ? 'green' : 'grey'}`}>
                              {f.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* =============================================================== */}
          {/* GATILHO LATERAL DIREITO & GAVETA RECOLHÍVEL COM 4 MÓDULOS      */}
          {/* =============================================================== */}
          <button
            type="button"
            data-testid="btn-abrir-drawer-tecnico"
            className="st-drawer-edge-trigger st-touch-target"
            aria-expanded={drawerTecnicoAberto}
            aria-controls={drawerTecnicoId}
            onClick={() => setDrawerTecnicoAberto((prev) => !prev)}
            style={{ minHeight: '44px' }}
          >
            <span aria-hidden="true">{drawerTecnicoAberto ? '✕' : '◀'}</span>
            <span>CPC 16 · Benefícios · Dual-Stack · ADRC-ST</span>
          </button>

          <PrecificarDrawerTecnico
            drawerId={drawerTecnicoId}
            isOpen={drawerTecnicoAberto}
            onClose={handleFecharDrawerTecnico}
            activeTab={drawerTabAtiva}
            onTabChange={setDrawerTabAtiva}
            subtitle={`${itemAtual.codigo} · NCM ${itemAtual.ncm} · ${ufOrigem} → ${ufDestino}`}
            contratoCpc16Node={
              <PrecificarEntradaCpc16Card
                section="contratoCpc16"
                premissasSectionId="sec-premissas-rastreabilidade-drawer"
                nivel={nivel}
                isGerencial={isGerencial}
                isSenior={isSenior}
                itemAtual={itemAtual}
                audItem={audItemAtivo}
                decisaoAtiva={decisaoAtivaItem}
                ncmEscrituradoEntrada={ncmEscrituradoEntradaItem}
                deParaCfop={deParaCfop}
                resultado={resultado}
                ufDestino={ufDestino}
                destinacao={destinacao}
                setDestinacao={setDestinacao}
                crtEmitente={crtEmitente}
                setCrtEmitente={setCrtEmitente}
                origemMercadoria={origemMercadoria}
                setOrigemMercadoria={setOrigemMercadoria}
                tipoEstabelecimento={tipoEstabelecimento}
                setTipoEstabelecimento={setTipoEstabelecimento}
                baseReduzidaSaidaPct={baseReduzidaSaidaPct}
                setBaseReduzidaSaidaPct={setBaseReduzidaSaidaPct}
                pisCofinsMonofasico={pisCofinsMonofasico}
                setPisCofinsMonofasico={setPisCofinsMonofasico}
                modFrete={modFrete}
                setModFrete={setModFrete}
                freteCteTotal={freteCteTotal}
                setFreteCteTotal={setFreteCteTotal}
                icmsFreteCteTotal={icmsFreteCteTotal}
                setIcmsFreteCteTotal={setIcmsFreteCteTotal}
                criterioRateio={criterioRateio}
                setCriterioRateio={setCriterioRateio}
                beneficiosFiscais={beneficiosFiscais}
                convenioIcmsSelecionado={convenioIcmsSelecionado}
                setConvenioIcmsSelecionado={setConvenioIcmsSelecionado}
                compCusto={compCusto}
              />
            }
            beneficiosNode={
              <PrecificarEntradaCpc16Card
                section="beneficios"
                premissasSectionId="sec-premissas-rastreabilidade-drawer-ben"
                nivel={nivel}
                isGerencial={isGerencial}
                isSenior={isSenior}
                itemAtual={itemAtual}
                audItem={audItemAtivo}
                decisaoAtiva={decisaoAtivaItem}
                ncmEscrituradoEntrada={ncmEscrituradoEntradaItem}
                deParaCfop={deParaCfop}
                resultado={resultado}
                ufDestino={ufDestino}
                destinacao={destinacao}
                setDestinacao={setDestinacao}
                crtEmitente={crtEmitente}
                setCrtEmitente={setCrtEmitente}
                origemMercadoria={origemMercadoria}
                setOrigemMercadoria={setOrigemMercadoria}
                tipoEstabelecimento={tipoEstabelecimento}
                setTipoEstabelecimento={setTipoEstabelecimento}
                baseReduzidaSaidaPct={baseReduzidaSaidaPct}
                setBaseReduzidaSaidaPct={setBaseReduzidaSaidaPct}
                pisCofinsMonofasico={pisCofinsMonofasico}
                setPisCofinsMonofasico={setPisCofinsMonofasico}
                modFrete={modFrete}
                setModFrete={setModFrete}
                freteCteTotal={freteCteTotal}
                setFreteCteTotal={setFreteCteTotal}
                icmsFreteCteTotal={icmsFreteCteTotal}
                setIcmsFreteCteTotal={setIcmsFreteCteTotal}
                criterioRateio={criterioRateio}
                setCriterioRateio={setCriterioRateio}
                beneficiosFiscais={beneficiosFiscais}
                convenioIcmsSelecionado={convenioIcmsSelecionado}
                setConvenioIcmsSelecionado={setConvenioIcmsSelecionado}
                compCusto={compCusto}
              />
            }
            dualStackNode={
              <PrecificarDualStack2027Card
                section="dualStack"
                ano={ano}
                regime={regime}
                isSenior={isSenior}
                hibridoComprasCreditoPct={hibridoComprasCreditoPct}
                setHibridoComprasCreditoPct={setHibridoComprasCreditoPct}
                hibridoMixB2bPct={hibridoMixB2bPct}
                setHibridoMixB2bPct={setHibridoMixB2bPct}
                analiseSimplesHibrido={analiseSimplesHibrido}
                incluirIbsCbsBcIcms={incluirIbsCbsBcIcms}
                setIncluirIbsCbsBcIcms={handleSetIncluirIbsCbsBcIcms}
                simulacaoDualStack={simulacaoDualStack}
                expandirMesaCompras={expandirMesaCompras}
                setExpandirMesaCompras={setExpandirMesaCompras}
                taxaCapGiroMesa={taxaCapGiroMesa}
                setTaxaCapGiroMesa={setTaxaCapGiroMesa}
                prazoEstoqueMesa={prazoEstoqueMesa}
                setPrazoEstoqueMesa={setPrazoEstoqueMesa}
                cotacoesMesa={cotacoesMesa}
                onAtualizarCotacao={handleAtualizarCotacaoMesa}
                resultadoMesaCompras={resultadoMesaCompras}
              />
            }
            adrcStNode={
              <PrecificarAdrcStCard
                ncmAtivo={itemAtual.ncm}
                regimeEmpresa={premissasAdrcSt.regimeEmpresa}
                aliquotaIcmsInicialPct={premissasAdrcSt.aliquotaIcmsInicialPct}
                aliquotaFecopInicialPct={premissasAdrcSt.aliquotaFecopInicialPct}
                bcIcmsStUnitInicial={premissasAdrcSt.bcIcmsStUnitInicial}
                icmsStSuportadoUnitInicial={premissasAdrcSt.icmsStSuportadoUnitInicial}
                precoVendaUnitarioB2cInicial={premissasAdrcSt.precoVendaUnitarioB2cInicial}
                mvaOriginalInicialPct={premissasAdrcSt.mvaOriginalInicialPct}
              />
            }
          />
        </>
      )}

      {/* BARRA DE AÇÃO PERSISTENTE (STICKY ACTION BAR COM 1 CTA PRIMÁRIO SÓLIDO) */}
      <StickyActionBar
        screenState={resultado ? 'audited' : 'default'}
        summary={{
          itemCount: itensRateados.length,
          totalValueBrl: resultado?.preco.precoFinal,
          selectedCount: 1,
          customMessage: `Item #${itemIndex + 1}: ${itemAtual.codigo} | PV: R$ ${(resultado?.preco.precoFinal ?? 0).toFixed(2)} | Margem: ${(resultado?.resultado.margemRealizadaPct ?? 0).toFixed(1)}%`,
        }}
        primaryAction={{
          label: resultado ? 'Exportar / Aplicar Tabela' : 'Calcular Preço e Margens',
          onClick: () => exportarLaudoHtml('detalhado'),
          disabled: !resultado,
          title: 'Exportar laudo pericial completo de formação de preço em HTML/PDF',
        }}
        secondaryActions={[
          {
            id: 'export-resumido',
            label: 'Laudo Resumido',
            onClick: () => exportarLaudoHtml('resumido'),
            disabled: !resultado,
            title: 'Gerar resumo executivo gerencial',
          },
          {
            id: 'export-csv',
            label: 'Exportar Planilha CSV',
            onClick: exportarCsv,
            disabled: carregando,
            title: 'Baixar formação de preço em planilha Excel/CSV',
          },
        ]}
        contextBadge={
          <span className="badge blue" style={{ fontSize: '11px', fontWeight: 600 }}>
            Regime: {regime.toUpperCase()} · Nível: {nivel.toUpperCase()}
          </span>
        }
        statusMessage={resultado ? `Formação de preço calculada com sucesso para ${itemAtual.descricao.slice(0, 30)}...` : 'Aguardando simulação'}
      />

      {/* ÚLTIMO BLOCO ABSOLUTO DA PÁGINA: AVISO LEGAL */}
      <div
        className="disclaimer"
        data-testid="aviso-legal-rodape"
        role="note"
        style={{ margin: '16px 0 84px' }}
      >
        <span style={{ fontSize: 16 }} aria-hidden="true">⚖️</span>
        <div className="small">
          <b>Apoio à decisão técnica, não parecer fiscal vinculante.</b> Classificação e apuração exigem
          conferência com as Notas da NESH, Resoluções Gecex, RICMS/PR (Dec. 7.871/17) e legislação da Reforma (LC 214/2025).
        </div>
      </div>
    </section>
  );
}
