'use client';

import React, { useId, useMemo, useCallback, useState } from 'react';
import { mapearCfopEntrada, listarFontesOficiaisMarcoLegal } from '@/lib/marco-legal';
import {
  sugerirAliquotasPrecificacao,
  calcularCustoAquisicaoReal,
  ratearDespesasAcessoriaEFrete,
  type ItemPreco,
  type ParamsPreco,
  type AliquotasSugeridas,
  simularPrecificacaoDualStack2027PR,
} from '@/lib/precificacao';
import type { PrecificacaoItemInput } from '@/lib/extrator-nfe-types';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import PrecificarEntradaCpc16Card from '@/components/precificar/PrecificarEntradaCpc16Card';
import PrecificarParametrosForm from '@/components/precificar/PrecificarParametrosForm';
import PrecificarSplitPaymentCard from '@/components/precificar/PrecificarSplitPaymentCard';
import PrecificarDualStack2027Card from '@/components/precificar/PrecificarDualStack2027Card';
import PrecificarExportacaoBar from '@/components/precificar/PrecificarExportacaoBar';
import PrecificarCenarioCard from '@/components/precificar/PrecificarCenarioCard';
import PrecificarGovernancaBeneficiosCard from '@/components/precificar/PrecificarGovernancaBeneficiosCard';
import PrecificarSeniorTabs, { type PrecificarSeniorTabId } from '@/components/precificar/PrecificarSeniorTabs';
import {
  calcularAnaliseSimplesHibridoCompleta, calcularBeneficiosFiscaisItem, calcularDecomposicaoPreco,
  calcularPremissasAdrcStItem, executarExportacaoCsvLote, executarExportacaoLaudoHtml,
  executarSimulacaoEComparativo, gerarLinhasCsvPrecificacaoLote, montarItemPrecoEntrada, montarParamsPrecoSimulacao,
} from '@/components/precificar/precificar-helpers';
import { usePrecificarEstado } from '@/components/precificar/usePrecificarEstado';
import { useEmpresaAtiva } from '@/lib/hooks/useEmpresaAtiva';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import { useParametrosPrecificacao } from '@/lib/hooks/useParametrosPrecificacao';
import { useCenarioFiscalPersistido } from '@/lib/hooks/useCenarioFiscalPersistido';
import { useCatalogoSaneamento } from '@/lib/hooks/useCatalogoSaneamento';
import { obterFontesNormativasPorAba } from '@/lib/fiscal/fontes-normativas';
import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from '@/lib/engine/matriz-icms-pr';
import { compararCotacoesMesaMultiUf } from '@/lib/engine/tabelas-uf';
import { KpiStrip, StickyActionBar, ProgressiveSection, LegalCitationBlock, type KpiItemData, type NormativeCitation } from '@/components/ui';
export { calcularBeneficiosFiscaisItem, gerarLinhasCsvPrecificacaoLote } from '@/components/precificar/precificar-helpers';

export interface PrecificarProps {
  itensIniciais?: PrecificacaoItemInput[];
  itensAuditados?: ItemFiscalAuditado[];
}
export default function Precificar({ itensIniciais, itensAuditados }: PrecificarProps) {
  const cenarioBodyId = useId();
  const aliquotasBodyId = useId();
  const drawerTecnicoId = useId();
  const catalogoNormasId = useId();
  const [seniorTab, setSeniorTab] = useState<PrecificarSeniorTabId>('custos');

  const { empresaAtiva, perfilAtivo } = useEmpresaAtiva();
  const { nivel, isGerencial, isSenior } = useNivelOperacional();
  const { overrides, setAliquota, restaurarPadrao, temCustomizacao, camposCustomizados } = useParametrosPrecificacao(empresaAtiva?.id);
  const { cenario: cenarioPersistido, carregando: carregandoCenario, salvando: salvandoCenario, erro: erroCenario, salvarCenario } = useCenarioFiscalPersistido(empresaAtiva?.id);
  const { acertosPorChave, recarregar: recarregarCatalogo } = useCatalogoSaneamento(empresaAtiva?.id);
  const st = usePrecificarEstado({
    itensIniciais, itensAuditados, empresaAtiva, perfilAtivo,
    cenarioPersistido, salvarCenario, acertosPorChave, recarregarCatalogo,
  });
  const itensRateados = useMemo(
    () => ratearDespesasAcessoriaEFrete(st.itensAtuais, {
      freteCteTotal: st.freteCteTotal, icmsFreteCteTotal: st.icmsFreteCteTotal,
      criterioRateio: st.criterioRateio, modFrete: st.modFrete, regimeDestinatario: st.regime, ano: st.ano,
    }),
    [st.itensAtuais, st.freteCteTotal, st.icmsFreteCteTotal, st.criterioRateio, st.modFrete, st.regime, st.ano]
  );

  const itemAtual = itensRateados[st.itemIndex] || itensRateados[0];
  const decisaoAtivaItem = st.decisoesPorIndice[st.itemIndex] || st.decisoesPorIndice[0] || null;
  const audItemAtivo = itemAtual.itemAuditado || st.loteAuditados?.[st.itemIndex];
  const ncmEscrituradoEntradaItem =
    audItemAtivo?.ncmEscrituradoEntrada || decisaoAtivaItem?.ncmEscrituradoEntrada || itemAtual.ncm;

  const deParaCfop = useMemo(
    () => (st.marco ? mapearCfopEntrada(itemAtual.cfop || '5102', st.destinacao, st.ufOrigem, st.ufDestino, st.marco) : null),
    [itemAtual.cfop, st.destinacao, st.ufOrigem, st.ufDestino, st.marco]
  );
  const dadosNcm = useMemo(() => st.ds?.byD8?.get(itemAtual.ncm.replace(/\D/g, '')), [st.ds, itemAtual.ncm]);
  const sugestao = useMemo(
    () =>
      st.marco
        ? sugerirAliquotasPrecificacao({
            ncm: itemAtual.ncm, cClassTrib: itemAtual.cClassTrib, cstIcms: itemAtual.cstIcms, csosn: itemAtual.csosn,
            temSt: Boolean(deParaCfop?.temSt || itemAtual.temSt), ano: st.ano, regime: st.regime,
            perfilSaida: st.perfilSaida, destinatarioContribuinte: st.perfilSaida === 'B2B',
            ufOrigem: st.ufOrigem, ufDestino: st.ufDestino, rbt12: st.rbt12,
            dadosNcm, dadosReforma: st.reforma, marco: st.marco, overrides,
          })
        : null,
    [itemAtual.ncm, itemAtual.cClassTrib, itemAtual.cstIcms, itemAtual.csosn, itemAtual.temSt, deParaCfop, st.ano, st.regime, st.perfilSaida, st.ufOrigem, st.ufDestino, st.rbt12, dadosNcm, st.reforma, st.marco, overrides]
  );

  const itemPreco: ItemPreco = useMemo(
    () =>
      montarItemPrecoEntrada({
        itemAtual, origemMercadoria: st.origemMercadoria, crtEmitente: st.crtEmitente, modFrete: st.modFrete,
        cfopEntrada: deParaCfop?.cfopEntrada, pisCofinsMonofasico: st.pisCofinsMonofasico,
        temSt: Boolean(deParaCfop?.temSt || itemAtual.temSt), baseReduzidaSaidaPct: st.baseReduzidaSaidaPct,
        tipoEstabelecimento: st.tipoEstabelecimento, destinacao: st.destinacao, ufOrigem: st.ufOrigem,
        ufDestino: st.ufDestino, reducaoIbsCbsPct: sugestao?.aliquotasAplicadas.reducaoIbsCbsPct,
      }),
    [itemAtual, st.origemMercadoria, st.crtEmitente, st.modFrete, deParaCfop, st.pisCofinsMonofasico, st.baseReduzidaSaidaPct, st.tipoEstabelecimento, st.destinacao, st.ufOrigem, st.ufDestino, sugestao]
  );

  const paramsPreco: ParamsPreco = useMemo(
    () =>
      montarParamsPrecoSimulacao({
        ano: st.ano, ufDestino: st.ufDestino, regime: st.regime, perfilSaida: st.perfilSaida, documentoInidoneo: st.documentoInidoneo,
        destinacao: st.destinacao, rbt12: st.rbt12, margemAlvo: st.margemAlvo, despesasVar: st.despesasVar,
        custosFixosTotais: st.custosFixosTotais, pisCofinsMonofasico: st.pisCofinsMonofasico,
        temSt: Boolean(deParaCfop?.temSt || itemAtual.temSt), incluirIbsCbsBcIcms: st.incluirIbsCbsBcIcms,
        baseReduzidaSaidaPct: st.baseReduzidaSaidaPct, tipoEstabelecimento: st.tipoEstabelecimento,
        aliquotasAplicadas: sugestao?.aliquotasAplicadas,
      }),
    [st.ano, st.ufDestino, st.regime, st.perfilSaida, st.documentoInidoneo, st.destinacao, st.rbt12, st.margemAlvo, st.despesasVar, st.custosFixosTotais, sugestao, st.pisCofinsMonofasico, deParaCfop, itemAtual.temSt, st.incluirIbsCbsBcIcms, st.baseReduzidaSaidaPct, st.tipoEstabelecimento]
  );

  const compCusto = useMemo(
    () =>
      calcularCustoAquisicaoReal(itemPreco, st.regime, {
        documentoInidoneo: st.documentoInidoneo, destinoItem: st.destinacao, tipoEstabelecimento: st.tipoEstabelecimento,
        ufOrigem: st.ufOrigem, ufDestino: st.ufDestino, baseReduzidaSaidaPct: st.baseReduzidaSaidaPct,
        ano: st.ano, dataFatoGerador: itemPreco.dataFatoGerador || `${st.ano}-06-15`, marco: st.marco,
      }),
    [itemPreco, st.regime, st.documentoInidoneo, st.destinacao, st.tipoEstabelecimento, st.ufOrigem, st.ufDestino, st.baseReduzidaSaidaPct, st.ano, st.marco]
  );

  const { resultado, comparativo, erroCalculo } = useMemo(
    () => executarSimulacaoEComparativo(itemPreco, paramsPreco, st.reforma, st.marco),
    [itemPreco, paramsPreco, st.reforma, st.marco]
  );
  const decompPreco = useMemo(() => calcularDecomposicaoPreco(resultado, compCusto), [resultado, compCusto]);
  const fontesOficiais = useMemo(() => listarFontesOficiaisMarcoLegal(st.marco), [st.marco]);

  const beneficiosFiscais = useMemo(
    () =>
      calcularBeneficiosFiscaisItem({
        ncm: itemAtual.ncm, descricao: itemAtual.descricao, cClassTrib: itemAtual.cClassTrib, cstIcms: itemAtual.cstIcms, csosn: itemAtual.csosn,
        temSt: Boolean(deParaCfop?.temSt || itemAtual.temSt), decisaoAtivaItem, audItemAtivo,
        ufOrigem: st.ufOrigem, ufDestino: st.ufDestino, convenioIcmsSelecionado: st.convenioIcmsSelecionado,
        destinacao: st.destinacao, regime: st.regime, perfilSaida: st.perfilSaida, destinatarioContribuinte: st.perfilSaida === 'B2B',
        valorProdutoBruto: compCusto.valorProdutoBruto || 100,
        marco: st.marco, ano: st.ano,
      }),
    [itemAtual.ncm, itemAtual.descricao, itemAtual.cClassTrib, itemAtual.cstIcms, itemAtual.csosn, itemAtual.temSt, deParaCfop?.temSt, decisaoAtivaItem, audItemAtivo, st.ufOrigem, st.ufDestino, st.convenioIcmsSelecionado, st.destinacao, st.regime, st.perfilSaida, compCusto.valorProdutoBruto, st.marco, st.ano]
  );

  const analiseSimplesHibrido = useMemo(
    () =>
      calcularAnaliseSimplesHibridoCompleta({
        ano: st.ano, rbt12: st.rbt12, hibridoComprasCreditoPct: st.hibridoComprasCreditoPct,
        hibridoMixB2bPct: st.hibridoMixB2bPct, sugestao, marco: st.marco, regimeAtivo: st.regime,
      }),
    [st.ano, st.rbt12, st.hibridoComprasCreditoPct, st.hibridoMixB2bPct, sugestao, st.marco, st.regime]
  );

  const simulacaoDualStack = useMemo(() => {
    const pLiq = resultado?.preco.vProdLiq && resultado.preco.vProdLiq > 0 ? resultado.preco.vProdLiq : compCusto.custoUnitarioReal > 0 ? compCusto.custoUnitarioReal : 100;
    const dadosPrSim = resolverAliquotaPrBitemporal(itemAtual.ncm || '', `${st.ano}-06-15`);
    return simularPrecificacaoDualStack2027PR({
      precoLiquidoSemTributos: pLiq,
      aliquotaIcmsPrPct: sugestao?.aliquotasAplicadas.icmsVendaPct ?? (st.ufDestino.toUpperCase() === 'PR' ? dadosPrSim.aliquotaIcmsPct : 12.0),
      aliquotaFecopPrPct: st.ufDestino.toUpperCase() === 'PR' ? dadosPrSim.aliquotaFecopPct : 0,
      aliquotaCbsPct: sugestao?.aliquotasAplicadas.cbsPct ?? 10.4,
      aliquotaIbsPct: sugestao?.aliquotasAplicadas.ibsPct ?? 0.1,
      aliquotaIsPct: sugestao?.aliquotasAplicadas.isPct ?? 0,
      incluirIbsCbsBcIcms: st.incluirIbsCbsBcIcms,
    });
  }, [resultado?.preco.vProdLiq, compCusto.custoUnitarioReal, sugestao, st.ufDestino, st.incluirIbsCbsBcIcms, itemAtual.ncm, st.ano]);

  const premissasAdrcSt = useMemo(
    () => calcularPremissasAdrcStItem({ itemAtual, ano: st.ano, compCusto, resultado, regime: st.regime }),
    [itemAtual, st.ano, compCusto, resultado, st.regime]
  );

  const resultadoMesaCompras = useMemo(() => {
    const dataRef = `${st.ano}-06-15`;
    const ncmMesa = itemAtual.ncm || '87082999';
    const exclusaoMesa = verificarExclusaoStPr(ncmMesa, itemAtual.cest, dataRef);
    const overrideMva = !exclusaoMesa.excluidoDaSt && typeof itemAtual.pMVAST === 'number' && Number.isFinite(itemAtual.pMVAST) && itemAtual.pMVAST > 0 ? itemAtual.pMVAST : undefined;
    return compararCotacoesMesaMultiUf({
      regimeComprador: st.regime, ncm: ncmMesa, cest: itemAtual.cest, origemMercadoria: st.origemMercadoria,
      finalidade: st.destinacao === 'uso_consumo' || st.destinacao === 'ativo_imobilizado' ? 'USO_CONSUMO_ATIVO' : 'REVENDA',
      dataFatoGerador: dataRef, taxaCapitalGiroMensalPct: st.taxaCapGiroMesa, prazoMedioEstoqueDias: st.prazoEstoqueMesa,
      mvaOriginalOverridePct: overrideMva, cotacoes: st.cotacoesMesa,
    });
  }, [st.regime, itemAtual.ncm, itemAtual.cest, itemAtual.pMVAST, st.origemMercadoria, st.destinacao, st.ano, st.taxaCapGiroMesa, st.prazoEstoqueMesa, st.cotacoesMesa]);

  const citacoesNormativas = useMemo<NormativeCitation[]>(() => obterFontesNormativasPorAba('precificacao'), []);

  const kpiItems = useMemo<KpiItemData[]>(() => {
    const pv = resultado?.preco.precoFinal ?? 0;
    const margemRealizada = resultado?.resultado.margemRealizadaPct ?? 0;
    const lucroLiq = resultado?.resultado.lucroLiquido ?? 0;
    const totalTributosSaida = resultado
      ? (resultado.relatorioMargens?.tributosVendaPorDentro ?? resultado.preco.vICMS) + resultado.preco.vCBS + resultado.preco.vIBS + resultado.resultado.irpjCsll
      : 0;
    const cargaTribPct = pv > 0 ? (totalTributosSaida / pv) * 100 : 0;
    const melhorRegimeObj = comparativo?.melhorMargemLiquida;
    const melhorRegimeNome = melhorRegimeObj
      ? melhorRegimeObj.regime === 'simples' ? 'Simples Nacional' : melhorRegimeObj.regime === 'simples_hibrido' ? 'Simples Híbrido' : melhorRegimeObj.regime === 'presumido' ? 'Lucro Presumido' : 'Lucro Real'
      : 'Calculando...';
    return [
      { id: 'kpi-pv', label: 'Preço de Venda Sugerido (vNF)', value: resultado ? `R$ ${pv.toFixed(2)}` : 'R$ 0,00', subValue: `vProd Líquido (R$ ${(resultado?.preco.vProdLiq ?? 0).toFixed(2)}) + Tributos`, trafficLight: 'info', statusLabel: 'Preço Final', tooltipText: 'Preço sugerido na nota fiscal com markup e tributos apurados (NBC TG 16)' },
      { id: 'kpi-margem', label: 'Margem Líquida Realizada', value: resultado ? `${margemRealizada.toFixed(1)}%` : '0.0%', subValue: `R$ ${lucroLiq.toFixed(2)} por unidade`, trafficLight: margemRealizada >= st.margemAlvo ? 'success' : margemRealizada > 0 ? 'warning' : 'danger', statusLabel: margemRealizada >= st.margemAlvo ? 'Meta Atingida' : 'Abaixo da Meta', trend: margemRealizada >= st.margemAlvo ? 'up' : 'down', trendValue: `Alvo: ${st.margemAlvo}%` },
      { id: 'kpi-carga', label: 'Carga Tributária Efetiva', value: resultado ? `${cargaTribPct.toFixed(1)}%` : '0.0%', subValue: `ICMS/DAS + IVA Dual + IRPJ (R$ ${totalTributosSaida.toFixed(2)})`, trafficLight: 'info', statusLabel: 'Carga Total', tooltipText: 'Percentual total de tributos incidentes sobre o preço bruto final na nota' },
      { id: 'kpi-cenario', label: 'Regime Mais Vantajoso', value: melhorRegimeNome, subValue: melhorRegimeObj ? `Maior Margem: ${melhorRegimeObj.margemLiquidaPct.toFixed(1)}%` : '', trafficLight: 'success', statusLabel: 'Recomendado', trend: 'up', tooltipText: 'Regime fiscal mais rentável apurado na simulação comparativa quádrupla' },
    ];
  }, [resultado, st.margemAlvo, comparativo]);

  const aplicarCampoOverride = useCallback((campo: keyof AliquotasSugeridas, valor: number) => setAliquota(campo, valor), [setAliquota]);
  const limparOverrides = useCallback(() => restaurarPadrao(), [restaurarPadrao]);

  const exportarLaudoHtml = useCallback((modo: 'resumido' | 'detalhado' = 'detalhado') => {
    if (!resultado || !comparativo) return;
    executarExportacaoLaudoHtml({
      modo, itemAtual, deParaCfop, destinacao: st.destinacao, crtEmitente: st.crtEmitente,
      regime: st.regime, perfilSaida: st.perfilSaida, empresaAtiva, ufOrigem: st.ufOrigem, ufDestino: st.ufDestino, ano: st.ano,
      compCusto, resultado, comparativo, custosFixosTotais: st.custosFixosTotais,
      tipoEstabelecimento: st.tipoEstabelecimento, beneficiosFiscais, analiseSimplesHibrido, despesasVarPct: st.despesasVar,
    });
  }, [resultado, comparativo, deParaCfop, itemAtual, st.destinacao, st.crtEmitente, st.regime, st.perfilSaida, empresaAtiva, st.ufOrigem, st.ufDestino, compCusto, st.ano, st.custosFixosTotais, st.tipoEstabelecimento, beneficiosFiscais, analiseSimplesHibrido, st.despesasVar]);

  const exportarCsv = useCallback(() => {
    if (!st.reforma || !st.marco) return;
    executarExportacaoCsvLote(gerarLinhasCsvPrecificacaoLote({
      itensParaExportar: itensRateados.length > 0 ? itensRateados : [itemAtual],
      loteAuditados: st.loteAuditados, acertosPorChave, itemEmFocoIndex: st.itemIndex,
      destinacao: st.destinacao, ufOrigem: st.ufOrigem, ufDestino: st.ufDestino,
      origemMercadoriaFallback: st.origemMercadoria, crtEmitenteFallback: st.crtEmitente, modFreteFallback: st.modFrete,
      pisCofinsMonofasicoFallback: st.pisCofinsMonofasico, baseReduzidaSaidaPctFallback: st.baseReduzidaSaidaPct,
      tipoEstabelecimento: st.tipoEstabelecimento, regime: st.regime, perfilSaida: st.perfilSaida, documentoInidoneo: st.documentoInidoneo,
      paramsPreco, custosFixosTotais: st.custosFixosTotais, ano: st.ano, rbt12: st.rbt12,
      convenioIcmsSelecionado: st.convenioIcmsSelecionado, hibridoComprasCreditoPct: st.hibridoComprasCreditoPct,
      hibridoMixB2bPct: st.hibridoMixB2bPct, reforma: st.reforma, marco: st.marco, overrides: sugestao?.aliquotasAplicadas,
    }));
  }, [itensRateados, itemAtual, st.itemIndex, st.loteAuditados, acertosPorChave, st.destinacao, st.ufOrigem, st.ufDestino, st.origemMercadoria, st.crtEmitente, st.modFrete, st.pisCofinsMonofasico, st.baseReduzidaSaidaPct, st.tipoEstabelecimento, st.regime, st.perfilSaida, st.documentoInidoneo, paramsPreco, st.custosFixosTotais, st.ano, st.rbt12, st.convenioIcmsSelecionado, st.hibridoComprasCreditoPct, st.hibridoMixB2bPct, st.reforma, st.marco, sugestao]);

  const entradaBaseProps: Omit<React.ComponentProps<typeof PrecificarEntradaCpc16Card>, 'section' | 'premissasSectionId'> = {
    nivel, isGerencial, isSenior, itemAtual, audItem: audItemAtivo, decisaoAtiva: decisaoAtivaItem,
    ncmEscrituradoEntrada: ncmEscrituradoEntradaItem, deParaCfop, resultado, ufDestino: st.ufDestino,
    destinacao: st.destinacao, setDestinacao: st.setDestinacao, crtEmitente: st.crtEmitente, setCrtEmitente: st.setCrtEmitente,
    origemMercadoria: st.origemMercadoria, setOrigemMercadoria: st.setOrigemMercadoria,
    tipoEstabelecimento: st.tipoEstabelecimento, setTipoEstabelecimento: st.setTipoEstabelecimento,
    baseReduzidaSaidaPct: st.baseReduzidaSaidaPct, setBaseReduzidaSaidaPct: st.setBaseReduzidaSaidaPct,
    pisCofinsMonofasico: st.pisCofinsMonofasico, setPisCofinsMonofasico: st.setPisCofinsMonofasico,
    modFrete: st.modFrete, setModFrete: st.setModFrete, freteCteTotal: st.freteCteTotal, setFreteCteTotal: st.setFreteCteTotal,
    icmsFreteCteTotal: st.icmsFreteCteTotal, setIcmsFreteCteTotal: st.setIcmsFreteCteTotal,
    criterioRateio: st.criterioRateio, setCriterioRateio: st.setCriterioRateio,
    beneficiosFiscais, convenioIcmsSelecionado: st.convenioIcmsSelecionado, setConvenioIcmsSelecionado: st.setConvenioIcmsSelecionado,
    compCusto,
  };

  const splitBaseProps: Omit<React.ComponentProps<typeof PrecificarSplitPaymentCard>, 'section'> = {
    regime: st.regime, perfilSaida: st.perfilSaida, ano: st.ano, quantidade: itemAtual.quantidade, despesasVarPct: st.despesasVar,
    tipoEstabelecimento: st.tipoEstabelecimento, resultado, erroCalculo, decompPreco, compCusto,
    comparativo, custosFixosTotais: st.custosFixosTotais, setCustosFixosTotais: st.setCustosFixosTotais,
  };

  const dualStackBaseProps: Omit<React.ComponentProps<typeof PrecificarDualStack2027Card>, 'section'> = {
    ano: st.ano, regime: st.regime, isSenior, hibridoComprasCreditoPct: st.hibridoComprasCreditoPct,
    setHibridoComprasCreditoPct: st.setHibridoComprasCreditoPct, hibridoMixB2bPct: st.hibridoMixB2bPct,
    setHibridoMixB2bPct: st.setHibridoMixB2bPct, analiseSimplesHibrido, incluirIbsCbsBcIcms: st.incluirIbsCbsBcIcms,
    setIncluirIbsCbsBcIcms: st.handleSetIncluirIbsCbsBcIcms, simulacaoDualStack, expandirMesaCompras: st.expandirMesaCompras,
    setExpandirMesaCompras: st.setExpandirMesaCompras, taxaCapGiroMesa: st.taxaCapGiroMesa,
    setTaxaCapGiroMesa: st.setTaxaCapGiroMesa, prazoEstoqueMesa: st.prazoEstoqueMesa,
    setPrazoEstoqueMesa: st.setPrazoEstoqueMesa, cotacoesMesa: st.cotacoesMesa,
    onAtualizarCotacao: st.handleAtualizarCotacaoMesa, resultadoMesaCompras, ncmAtivo: itemAtual.ncm,
    cestAtivo: itemAtual.cest, origemMercadoriaAtiva: st.origemMercadoria, mvaOriginalOverridePct: itemAtual.pMVAST,
    finalidadeAtiva: st.destinacao === 'uso_consumo' || st.destinacao === 'ativo_imobilizado' ? 'USO_CONSUMO_ATIVO' : 'REVENDA',
  };

  return (
    <section className="painel-precificacao" aria-label="Painel de Precificação e Margens">
      <PrecificarExportacaoBar
        empresaAtiva={empresaAtiva} perfilAtivo={perfilAtivo} itemAtual={itemAtual}
        itens={st.itens} itensAtuais={st.itensAtuais} itemIndex={st.itemIndex} onChangeItemIndex={st.setItemIndex}
        resultado={resultado} carregando={st.carregando} decisaoAtivaItem={decisaoAtivaItem}
        audItemAtivo={audItemAtivo} ncmEscrituradoEntradaItem={ncmEscrituradoEntradaItem}
        onExportarHtml={exportarLaudoHtml} onExportarCsv={exportarCsv}
      />

      {st.itens.length === 0 && (
        <div role="status" aria-live="polite" data-testid="banner-modo-exemplo-precificar" style={{ background: 'var(--bg-surface-subtle)', border: '1px solid var(--border-medium)', color: 'var(--ink-2)', borderRadius: 6, padding: '10px 14px', marginBottom: 14, fontSize: 12.5 }}>
          <strong style={{ color: 'var(--ink)' }}>Modo exemplo</strong> — importe uma NF-e na Aba 01 ou edite os valores abaixo para simular um item real.
        </div>
      )}

      <div className="st-precificar-toolbar-row">
        <button
          type="button" data-testid="btn-abrir-drawer-tecnico" className="st-drawer-inline-trigger st-touch-target"
          aria-expanded={st.drawerTecnicoAberto} aria-controls={drawerTecnicoId}
          onClick={() => st.setDrawerTecnicoAberto((prev) => !prev)} style={{ minHeight: '44px' }}
        >
          <span aria-hidden="true">{st.drawerTecnicoAberto ? '✕' : '◀'}</span>
          <span>CPC 16 · Benefícios · Dual-Stack · ADRC-ST</span>
        </button>
      </div>

      <div style={{ marginBottom: 20 }}>
        <KpiStrip items={kpiItems} level={nivel} />
      </div>

      {st.carregando ? (
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          <p>Carregando tabelas oficiais da Reforma Tributária e Marco Legal...</p>
        </div>
      ) : (
        <>
          {isSenior && <PrecificarSeniorTabs activeTab={seniorTab} onChange={setSeniorTab} />}

          {(!isSenior || seniorTab === 'custos') && (
            <>
              <PrecificarCenarioCard
                cenarioBodyId={cenarioBodyId} cenarioAberto={st.cenarioAberto}
                onToggleCenario={() => st.setCenarioAberto((prev) => !prev)}
                erroCenario={erroCenario} salvandoCenario={salvandoCenario} carregandoCenario={carregandoCenario}
                cenarioSalvoRecentemente={st.cenarioSalvoRecentemente} cenarioPersistido={cenarioPersistido}
                regime={st.regime} setRegime={st.handleSetRegime} ano={st.ano} setAno={st.handleSetAno}
                ufOrigem={st.ufOrigem} setUfOrigem={st.handleSetUfOrigem} ufDestino={st.ufDestino} setUfDestino={st.handleSetUfDestino}
                margemAlvo={st.margemAlvo} setMargemAlvo={st.handleSetMargemAlvo} despesasVar={st.despesasVar} setDespesasVar={st.handleSetDespesasVar}
                rbt12={st.rbt12} setRbt12={st.handleSetRbt12} documentoInidoneo={st.documentoInidoneo} setDocumentoInidoneo={st.handleSetDocumentoInidoneo}
                incluirIbsCbsBcIcms={st.incluirIbsCbsBcIcms} setIncluirIbsCbsBcIcms={st.handleSetIncluirIbsCbsBcIcms}
                splitPaymentAtivo={st.splitPaymentAtivo} setSplitPaymentAtivo={st.handleSetSplitPaymentAtivo}
                perfilSaida={st.perfilSaida} setPerfilSaida={st.handleSetPerfilSaida} feedbackCenario={st.feedbackCenario}
                destinacao={st.destinacao} setDestinacao={st.setDestinacao}
                crtEmitente={st.crtEmitente} setCrtEmitente={st.setCrtEmitente}
                origemMercadoria={st.origemMercadoria} setOrigemMercadoria={st.setOrigemMercadoria}
                modFrete={st.modFrete} setModFrete={st.setModFrete}
              />

              <PrecificarParametrosForm
                mode="aliquotas" temCustomizacao={temCustomizacao} camposCustomizados={camposCustomizados}
                limparOverrides={limparOverrides} resetLabel="Restaurar Alíquotas Padrão"
                modoEdicao={st.modoEdicao} setModoEdicao={st.setModoEdicao} sugestao={sugestao} overrides={overrides}
                aplicarCampoOverride={aplicarCampoOverride} empresaNome={empresaAtiva?.razaoSocial}
                aliquotasAbertas={st.aliquotasAbertas} setAliquotasAbertas={st.setAliquotasAbertas} aliquotasBodyId={aliquotasBodyId}
              />

              <div className={isSenior ? 'st-blocos-ab-grid' : undefined} data-testid="grid-blocos-a-b">
                {isSenior && <div style={{ minWidth: 0 }}><PrecificarEntradaCpc16Card section="blocoA" premissasSectionId="sec-premissas-rastreabilidade" {...entradaBaseProps} /></div>}
                <div style={{ minWidth: 0 }}><PrecificarSplitPaymentCard section="blocoB" {...splitBaseProps} /></div>
              </div>
            </>
          )}

          {(!isSenior || seniorTab === 'regimes') && (
            <div data-testid="bloco-c-comparativo">
              <PrecificarSplitPaymentCard section="blocoC_e_Regimes" {...splitBaseProps} />
              <PrecificarDualStack2027Card section="simplesHibrido" {...dualStackBaseProps} />
            </div>
          )}

          {isSenior && seniorTab === 'mesa' && (
            <div data-testid="destaque-mesa-compras">
              <PrecificarDualStack2027Card section="mesaCompras" {...dualStackBaseProps} />
            </div>
          )}

          {isSenior && seniorTab === 'mesa' && (
            <div style={{ marginTop: 20 }}>
              <PrecificarEntradaCpc16Card section="rastreabilidade" premissasSectionId="sec-premissas-rastreabilidade" {...entradaBaseProps} />
            </div>
          )}

          {(!isSenior || seniorTab === 'regimes') && (
            <div style={{ marginTop: 16 }}>
              <ProgressiveSection
                id="sec-dual-stack-mesa-compras"
                title="Radar Logístico 2027 & Combustíveis Ad Rem (Convênios ICMS 127/26 e 128/26)"
                subtitle="Monofasia Ad Rem sobre diesel, gasolina e GLP; módulos CPC 16 R1, Benefícios e Dual-Stack na gaveta lateral direita"
                minLevel="senior" currentLevel={nivel} defaultExpanded={false}
                onDemandTriggerLabel="Expandir Radar Combustíveis Ad Rem 2027"
                badge={<span className="badge amber" style={{ fontSize: '11px' }}>Nível Sênior</span>}
              >
                <PrecificarDualStack2027Card section="radarLogistico" {...dualStackBaseProps} />
              </ProgressiveSection>
            </div>
          )}

          {(!isSenior || seniorTab === 'mesa') && (
            <div style={{ marginTop: 24, marginBottom: 24 }}>
              <LegalCitationBlock
                citations={citacoesNormativas} currentLevel={nivel}
                title="Fundamentação Normativa & Memória Pericial (CPC 16 (R1) / LC 214/2025 / LC 227/2026 / RICMS-PR)"
                defaultCollapsed={true}
                calculationMemory={`Preço Venda Líquido = Custo Unitário Real (R$ ${compCusto.custoUnitarioReal.toFixed(2)}) / [1 - Despesas Variáveis (${st.despesasVar}%) - Margem Líquida Pretendida (${st.margemAlvo}%) - Tributos por Dentro (${(resultado?.relatorioMargens?.tributosVendaPorDentro ?? resultado?.preco.vICMS ?? 0).toFixed(2)})]\nPreço Final vNF = vProd Líquido + IBS (${sugestao?.aliquotasAplicadas.ibsPct ?? 0.1}%) + CBS (${sugestao?.aliquotasAplicadas.cbsPct ?? 10.4}%) + Imposto Seletivo (${sugestao?.aliquotasAplicadas.isPct ?? 0}%)`}
              />
              <PrecificarGovernancaBeneficiosCard section="catalogo" catalogoNormasId={catalogoNormasId} fontesOficiais={fontesOficiais} />
            </div>
          )}

          <PrecificarGovernancaBeneficiosCard
            section="drawer" drawerTecnicoId={drawerTecnicoId} drawerTecnicoAberto={st.drawerTecnicoAberto}
            onFecharDrawerTecnico={st.handleFecharDrawerTecnico} drawerTabAtiva={st.drawerTabAtiva}
            onTabChange={st.setDrawerTabAtiva} subtitleDrawer={`${itemAtual.codigo} · NCM ${itemAtual.ncm} · ${st.ufOrigem} → ${st.ufDestino}`}
            entradaBaseProps={entradaBaseProps} dualStackBaseProps={dualStackBaseProps}
            ncmAtivo={itemAtual.ncm} premissasAdrcSt={premissasAdrcSt}
          />
        </>
      )}

      <StickyActionBar
        screenState={resultado ? 'audited' : 'default'}
        summary={{ itemCount: itensRateados.length, totalValueBrl: resultado?.preco.precoFinal, selectedCount: 1, customMessage: `Item #${st.itemIndex + 1}: ${itemAtual.codigo} | PV: R$ ${(resultado?.preco.precoFinal ?? 0).toFixed(2)} | Margem: ${(resultado?.resultado.margemRealizadaPct ?? 0).toFixed(1)}%` }}
        primaryAction={{
          label: 'Ir para Parametrização ERP →',
          onClick: () => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('navegar-aba', { detail: { tab: 'parametrizar' } }));
              window.location.hash = 'parametrizar';
            }
          },
          disabled: false,
          title: 'Avançar para a parametrização de ERP (Aba 04)',
        }}
        secondaryActions={[
          { id: 'export-resumido', label: 'Laudo Resumido', onClick: () => exportarLaudoHtml('resumido'), disabled: !resultado, title: 'Gerar resumo executivo gerencial' },
        ]}
        contextBadge={
          <span className="badge blue tabular-nums" style={{ fontSize: '11px', fontWeight: 600 }}>
            Regime:{' '}
            {st.regime === 'simples_hibrido'
              ? 'Simples Híbrido'
              : st.regime === 'simples'
                ? 'Simples Nacional'
                : st.regime === 'presumido'
                  ? 'Lucro Presumido'
                  : 'Lucro Real'}{' '}
            · Nível: {nivel.toUpperCase()}
          </span>
        }
        statusMessage={resultado ? `Formação de preço calculada com sucesso para ${itemAtual.descricao.slice(0, 30)}...` : 'Aguardando simulação'}
      />

      <div className="disclaimer" data-testid="aviso-legal-rodape" role="note" style={{ margin: '16px 0 84px' }}>
        <span style={{ fontSize: 16 }} aria-hidden="true">⚖️</span>
        <div className="small">
          <b>Apoio à decisão técnica, não parecer fiscal vinculante.</b> Classificação e apuração exigem
          conferência com as Notas da NESH, Resoluções Gecex, RICMS/PR (Dec. 7.871/17) e legislação da Reforma (LC 214/2025).
        </div>
      </div>
    </section>
  );
}
