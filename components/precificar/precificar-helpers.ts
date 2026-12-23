'use client';

import type { Reforma } from '@/lib/data';
import {
  type MarcoLegal,
  type RegimeTributario,
  type DestinacaoMercadoria,
  calcularDasEfetivo,
  mapearCfopEntrada,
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
  determinarCfopVendaDestinatario,
  resolverTributosDestacadosEntrada,
  type ItemPreco,
  type ParamsPreco,
  type AliquotasSugeridas,
  type CrtEmitente,
  type CotacaoFornecedorPR,
  type PerfilClienteSaida,
  type ResultadoDetalhado as ResultadoSimulacao,
  type ComparativoRegimesResultado as ComparativoRegimesResult,
  type ComposicaoCusto as CustoAquisicaoRealResult,
} from '@/lib/precificacao';
import type { PrecificacaoItemInput } from '@/lib/extrator-nfe-types';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import { buscarDecisaoPersistida } from '@/lib/fiscal/de-para/adaptadores';
import { normalizarCstIbsCbs } from '@/lib/fiscal/sugestor-classificacao';
import { validarCClassTribMedicoAnexoXii } from '@/lib/fiscal/refino-cclasstrib-beneficios';
import { detectarMonofasiaPisCofins } from '@/lib/fiscal/matriz-tributaria-saida';
import { DecimalHalfEven } from '@/lib/math/decimal-fiscal';
import type { DecisaoSaneamentoProduto } from '@/lib/types/persistencia-fiscal';
import { resolverAliquotaPrBitemporal } from '@/lib/engine/matriz-icms-pr';
import { resolverCfopEntradaEscrituracao } from '@/lib/cfop-resolver';
import { type RegimeEmpresaAdrcSt } from '@/lib/engine/adrc-st-pr';
import { gerarHtmlLaudoPrecificacao } from './precificar-laudo-html';

export const ITEM_PADRAO: PrecificacaoItemInput = {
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
  credCbsEntrada: 10.4,
  credIbsEntrada: 0.1,
  crtEmitente: '3',
  origemMercadoria: '0',
  tipoEstabelecimento: 'comercio',
  destinacao: 'comercializacao',
  modFrete: '0',
  pesoBruto: 1.5,
};

export const COTACOES_MESA_INICIAIS: CotacaoFornecedorPR[] = [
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
];

export function normalizarRegimeCenario(raw?: string | null): RegimeTributario {
  if (raw === 'simples' || raw === 'simples_hibrido' || raw === 'presumido' || raw === 'real') {
    return raw;
  }
  return 'presumido';
}

export function aplicarDecisaoNoItemPrecificacao(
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

export function calcularBeneficiosFiscaisItem(params: {
  ncm: string;
  descricao?: string;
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
  perfilSaida?: PerfilClienteSaida;
  destinatarioContribuinte?: boolean;
  valorProdutoBruto: number;
  marco: MarcoLegal | null;
  ano: number;
}) {
  const {
    ncm,
    descricao,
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
    perfilSaida,
    destinatarioContribuinte,
    valorProdutoBruto,
    marco,
    ano,
  } = params;
  const isB2C = perfilSaida === 'B2C' || destinatarioContribuinte === false;
  const perfilEfetivo: PerfilClienteSaida = isB2C ? 'B2C' : 'B2B';
  const reducaoAuto = detectarReducoesFiscaisPorNcm(ncm, ufDestino, marco);
  const dataRef = `${ano}-06-15`;
  const dadosPrOrig = ufOrigem.toUpperCase() === 'PR' ? resolverAliquotaPrBitemporal(ncm, dataRef) : null;
  const dadosPrDest = ufDestino.toUpperCase() === 'PR' ? resolverAliquotaPrBitemporal(ncm, dataRef) : null;
  const fcpDestino =
    ufDestino.toUpperCase() === 'PR'
      ? dadosPrDest?.ehCombustivelMonofasico
        ? 0
        : (dadosPrDest?.aliquotaFecopPct ?? 0)
      : obterFcpPorUf(ufDestino, marco);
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

  const isInterna = ufOrigem.toUpperCase() === ufDestino.toUpperCase();
  const aliqNominal = isInterna
    ? (dadosPrOrig ? (dadosPrOrig.ehCombustivelMonofasico ? 0 : dadosPrOrig.aliquotaIcmsPct) : 18.0)
    : (['PR', 'SP', 'RJ', 'MG', 'RS', 'SC'].includes(ufOrigem.toUpperCase()) ? 12.0 : 7.0);
  let aliqEfetiva = aliqNominal;
  let pRedBC = 0;
  let diferimentoPct = 0;
  let cstIcms = cstIcmsItem && ['00', '20', '40', '41', '50', '51', '60'].includes(cstIcmsItem) ? cstIcmsItem : '00';
  let cBenefSugerido: string | undefined;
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
  if (isStEncerrada) {
    convenioEfetivo = 'ST_RETIDA_ANTERIORMENTE';
    aliqEfetiva = 0;
    pRedBC = 0;
    diferimentoPct = 0;
    dispensaEstorno = true;
    fcpDestinoEfetivo = 0;
    normaId = 'RICMS-PR-ANEXO-IX-ST';
    if (regime === 'simples' || regime === 'simples_hibrido') {
      cstIcms = '500';
      csosnSugerido = '500';
      descricaoRegra =
        'CSOSN 500 (ST retida anteriormente — cadeia encerrada; alíquota própria na saída 0%).';
    } else {
      cstIcms = '60';
      csosnSugerido = undefined;
      cBenefSugerido = undefined;
      descricaoRegra =
        'CST 60 (ICMS cobrado anteriormente por Substituição Tributária — cadeia encerrada; alíquota própria na saída 0%).';
    }
  } else if (regime === 'simples' || regime === 'simples_hibrido') {
    csosnSugerido = isB2C ? '102' : '101';
    cstIcms = csosnSugerido;
  } else if (
    convenioIcmsSelecionado === 'auto' &&
    convenioEfetivo === 'nenhum' &&
    isInterna &&
    ufDestino.toUpperCase() === 'PR' &&
    !isB2C &&
    aliqNominal > 12
  ) {
    convenioEfetivo = 'diferimento_parcial_pr_12';
    aliqEfetiva = 12.0;
    diferimentoPct = 38.4615;
    cstIcms = '51';
    cBenefSugerido = 'PR830001';
    dispensaEstorno = true;
    descricaoRegra =
      'Art. 28 Anexo VIII RICMS/PR: Diferimento parcial B2B para contribuinte PR (carga efetiva 12%, cBenef PR830001).';
    normaId = 'RICMS-PR-ART28-ANEXO-VIII';
  } else if (convenioEfetivo === 'diferimento_parcial_pr_12') {
    cBenefSugerido = 'PR830001';
  }

  const cfopSaidaSugerido = determinarCfopVendaDestinatario(
    {
      cstIcms: isStEncerrada ? '60' : cstIcms,
      csosn: csosnSugerido,
      temSt: isStEncerrada,
      ufOrigem,
      ufDestino,
    },
    ufDestino,
    { perfilSaida: perfilEfetivo }
  );

  const cClassTribBruto = decisaoAtivaItem
    ? decisaoAtivaItem.cClassTribSelecionado
    : cClassTribItem || reducaoAuto?.reforma?.cClassTrib || '';
  const cClassDigits = String(cClassTribBruto || '').replace(/\D/g, '');
  let cClassTrib = cClassDigits ? cClassDigits.padStart(6, '0').slice(-6) : '';
  const medCheck = validarCClassTribMedicoAnexoXii({
    ncm,
    descricao: descricao || audItemAtivo?.xProd || '',
    cClassTrib,
  });
  let medBloqueado = false;
  if (medCheck.incompativel) {
    cClassTrib = '000001';
    medBloqueado = true;
  }
  const enquadramentoPendente = !cClassTrib;
  const reducaoIbsCbsPct = medBloqueado ? 0 : (reducaoAuto?.reforma?.reducaoIbsCbsPct ?? 0);
  const cstBruto = medBloqueado
    ? '000'
    : decisaoAtivaItem?.cstIbsCbsSelecionado ||
      audItemAtivo?.tributacaoReforma?.cstIbsCbs ||
      '';
  const cstNormalizado = normalizarCstIbsCbs(cstBruto, cClassTrib);
  const cstIbsCbs = enquadramentoPendente ? 'A_CONFIRMAR' : cstNormalizado || 'A_CONFIRMAR';
  const exigeTribRegular = reducaoIbsCbsPct > 0;
  const temaReforma = medBloqueado
    ? 'Tributação Integral (cClassTrib 200004 médico bloqueado para NCM não-médico)'
    : reducaoAuto?.reforma?.tema ||
      (enquadramentoPendente
        ? 'Enquadramento pendente de conferência na tabela oficial'
        : reducaoIbsCbsPct > 0
          ? 'Regime Diferenciado da Reforma'
          : 'Regime Regular Geral');

  let difalInfo: ResultadoDifalDetalhado | null = null;
  const exigeDifal =
    ((destinacao === 'uso_consumo' || destinacao === 'ativo_imobilizado') ||
      (!isInterna && isB2C && !isStEncerrada && (regime === 'presumido' || regime === 'real'))) &&
    ufOrigem.toUpperCase() !== ufDestino.toUpperCase();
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
      ...(cBenefSugerido ? { cBenefSugerido } : {}),
      cfopSaidaSugerido,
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
  perfilSaida?: PerfilClienteSaida;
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
    perfilSaida = 'B2B',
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
    const cstPisItem = String(
      it.cstPisCofins ||
        it.detalhesTributos?.cstPis ||
        audItem?.rawItem?.tributos?.cstPis ||
        ''
    ).trim();
    const monoItem =
      it.pisCofinsMonofasico !== undefined
        ? Boolean(it.pisCofinsMonofasico)
        : cstPisItem === '04' ||
          detectarMonofasiaPisCofins(it.ncm).ehMonofasico ||
          (i === itemEmFocoIndex ? pisCofinsMonofasicoFallback : false);
    const baseRedItem = it.baseReduzidaSaidaPct !== undefined ? it.baseReduzidaSaidaPct : (i === itemEmFocoIndex ? baseReduzidaSaidaPctFallback : 100);
    const dataFatoItem = it.dataFatoGerador || (audItem?.dhEmi ? audItem.dhEmi.slice(0, 10) : undefined);
    const temStItem = Boolean(dePara.temSt || it.temSt || it.cstIcms === '60' || it.csosn === '500' || (it.icmsStEntrada ?? 0) > 0);
    const medCheckCsv = validarCClassTribMedicoAnexoXii({
      ncm: it.ncm,
      descricao: it.descricao,
      cClassTrib: decisaoItem?.cClassTribSelecionado || it.cClassTrib,
    });
    const cClassTribSafeItem = medCheckCsv.incompativel
      ? '000001'
      : decisaoItem?.cClassTribSelecionado || it.cClassTrib || '';

    const sugestaoItem = sugerirAliquotasPrecificacao({
      ncm: it.ncm,
      cClassTrib: cClassTribSafeItem || undefined,
      cstIcms: it.cstIcms,
      csosn: it.csosn,
      temSt: temStItem,
      ano,
      regime,
      perfilSaida,
      destinatarioContribuinte: perfilSaida !== 'B2C',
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
      cClassTrib: cClassTribSafeItem || undefined,
      cstIcms: it.cstIcms,
      csosn: it.csosn,
      origemMercadoria: origemItem,
      crtEmitente: crtItem,
      modFrete: modFreteItem,
      pesoBruto: it.pesoBruto,
      cfopEntradaMapeado: cfopEntradaItem,
      dataFatoGerador: dataFatoItem,
      pRedBC: it.pRedBC,
      pRedBCST: it.pRedBCST,
      vICMSDeson: it.vICMSDeson,
      motDesICMS: it.motDesICMS,
      pMVAST: it.pMVAST,
      pisCofinsMonofasico: monoItem,
      cstPisCofins: cstPisItem || undefined,
      temSt: temStItem,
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
        dataFatoGerador: dataFatoItem || `${ano}-06-15`,
        marco,
      });
      const r = simular(
        itPreco,
        {
          ...paramsPreco,
          regime,
          perfilSaida,
          destinatarioContribuinte: perfilSaida !== 'B2C',
          temSt: temStItem,
          pisCofinsMonofasico: monoItem,
          custosFixosTotaisPeriodo: custosFixosTotais,
          overrides: sugestaoItem?.aliquotasAplicadas,
        },
        { reforma, marco }
      );

      const beneficiosItem = calcularBeneficiosFiscaisItem({
        ncm: it.ncm,
        descricao: it.descricao,
        cClassTrib: cClassTribSafeItem || undefined,
        cstIcms: it.cstIcms,
        csosn: it.csosn,
        temSt: temStItem,
        decisaoAtivaItem: decisaoItem ?? null,
        audItemAtivo: audItem ?? null,
        ufOrigem: ufOrigItem,
        ufDestino: ufDestItem,
        convenioIcmsSelecionado: i === itemEmFocoIndex ? convenioIcmsSelecionado : 'auto',
        destinacao,
        regime,
        perfilSaida,
        destinatarioContribuinte: perfilSaida !== 'B2C',
        valorProdutoBruto: c.valorProdutoBruto || it.valorBrutoEntrada || 100,
        marco,
        ano,
      });

      const fatMensal = Math.max(1, rbt12 / 12);
      const aliqIbsCbsItemAno =
        Math.round(
          ((sugestaoItem?.aliquotasAplicadas.cbsPct ?? 10.4) +
            (sugestaoItem?.aliquotasAplicadas.ibsPct ?? 0.1)) *
            100
        ) / 100;
      const dasSugeridoItem = sugestaoItem?.aliquotasAplicadas.dasEfetivoPct ?? 0;
      const dasEfetivoParaHibrido =
        dasSugeridoItem > 0
          ? dasSugeridoItem
          : calcularDasEfetivo(marco, Math.max(1, rbt12 || 180000)).dasEfetivoPct;
      const analiseSimplesItem = calcularDetalhamentoSimplesHibrido({
        ano,
        faturamentoMensal: fatMensal,
        aliquotaDasEfetivaPct: dasEfetivoParaHibrido,
        comprasInsumosMercadorias: fatMensal * (hibridoComprasCreditoPct / 100),
        aliquotaMediaCreditoEntradaPct: aliqIbsCbsItemAno,
        aliquotaIbsCbsVendaPct: aliqIbsCbsItemAno,
        marco,
      });

      const rel = r.relatorioMargens;
      const b2bCred = rel?.creditoTransferidoClienteB2B ?? 0;
      const custoEfetivoB2B = new DecimalHalfEven(r.preco.precoFinal)
        .minus(b2bCred)
        .toDecimalPlaces(2)
        .toNumber();
      const cfopSaidaItem =
        beneficiosItem.icms.cfopSaidaSugerido ||
        r.cfopVendaDestinatario ||
        determinarCfopVendaDestinatario(
          {
            cstIcms: temStItem ? '60' : it.cstIcms,
            csosn: it.csosn,
            temSt: temStItem,
            ufOrigem: ufOrigItem,
            ufDestino: ufDestItem,
          },
          ufDestItem,
          { perfilSaida }
        );
      const cClassTribDigitsCsv = String(beneficiosItem.reforma.cClassTrib || '').replace(/\D/g, '');
      const cClassTribCsv = cClassTribDigitsCsv
        ? cClassTribDigitsCsv.padStart(6, '0').slice(-6)
        : '';

      linhas.push([
        `"${i + 1}"`,
        `"${(it.codigo || '').replace(/"/g, '""')}"`,
        `"${(it.descricao || '').replace(/"/g, '""')}"`,
        `"${(it.ncm || '').replace(/"/g, '""')}"`,
        `"${cfopSaidaItem}"`,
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
        (r.comparativoSplitPayment?.comSplitPayment?.splitRetidoBancarioUnit ?? r.apuracaoCaixa.retencaoSplitIva).toFixed(2).replace('.', ','),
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
        `"${cClassTribCsv}"`,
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

export function hidratarItensPrecificacao(params: {
  itens: PrecificacaoItemInput[];
  loteAuditados: ItemFiscalAuditado[];
  ncmOriginaisPorIdx: Record<number, string>;
  acertosPorChave: Record<string, DecisaoSaneamentoProduto>;
}) {
  const { itens, loteAuditados, ncmOriginaisPorIdx, acertosPorChave } = params;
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
    if (dec) return aplicarDecisaoNoItemPrecificacao(it, dec, aud);
    const ncmOrig = ncmOriginaisPorIdx[idx] || aud?.ncmEscrituradoEntrada;
    return ncmOrig && ncmOrig !== it.ncm ? { ...it, ncm: ncmOrig } : it;
  });
  return { itensAtuais: hidratados, decisoesPorIndice: decisoes };
}

export function calcularDecomposicaoPreco(
  resultado: ResultadoSimulacao | null,
  compCusto: CustoAquisicaoRealResult
) {
  if (!resultado) return null;
  const pv = resultado.preco.precoFinal;
  if (!Number.isFinite(pv) || pv <= 0) return null;
  const safeNum = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : 0;

  const pvDec = new DecimalHalfEven(pv);
  const custo = safeNum(compCusto.custoUnitarioReal);
  const dv = safeNum(resultado.resultado.despesasVariaveis);
  const tribDentro = safeNum(
    resultado.relatorioMargens?.tributosVendaPorDentro ?? resultado.preco.vICMS
  );
  const irpj = safeNum(resultado.resultado.irpjCsll);
  const ivaDual = new DecimalHalfEven(safeNum(resultado.preco.vCBS))
    .plus(safeNum(resultado.preco.vIBS))
    .toNumber();
  const isVal = safeNum(resultado.preco.vIS);
  const lucroBruto = safeNum(resultado.resultado.lucroLiquido);
  const margemLiq = Math.max(0, lucroBruto);

  const calcPctDec = (v: number) => {
    if (!Number.isFinite(v) || v <= 0) return 0;
    const raw = new DecimalHalfEven(v).dividedBy(pvDec).times(100);
    return Math.max(0, Math.min(100, raw.toDecimalPlaces(1).toNumber()));
  };

  const fatias = {
    custo: { valor: custo, pct: calcPctDec(custo), cor: '#334155', label: 'Custo Real de Aquisição' },
    dv: { valor: dv, pct: calcPctDec(dv), cor: '#ea580c', label: 'Despesas Comerciais / Variáveis' },
    tribDentro: { valor: tribDentro, pct: calcPctDec(tribDentro), cor: '#7c3aed', label: 'Tributos Saída (ICMS / DAS)' },
    irpj: { valor: irpj, pct: calcPctDec(irpj), cor: '#dc2626', label: 'Provisão IRPJ / CSLL' },
    ivaDual: { valor: ivaDual, pct: calcPctDec(ivaDual), cor: '#0284c7', label: 'IVA Dual por Fora (CBS + IBS)' },
    is: { valor: isVal, pct: calcPctDec(isVal), cor: '#b45309', label: 'Imposto Seletivo (IS)' },
    margemLiq: { valor: margemLiq, pct: calcPctDec(margemLiq), cor: '#16a34a', label: 'Margem Líquida Realizada' },
  };

  // Fechamento aritmético exato em 100,0% do vNF (ADR003 DecimalHalfEven)
  // Apenas quando não há prejuízo e o desvio é estritamente resíduo de arredondamento (<= 0,5 p.p.)
  const chaves = Object.keys(fatias) as Array<keyof typeof fatias>;
  const somaDec = chaves.reduce(
    (acc, k) => acc.plus(new DecimalHalfEven(fatias[k].pct)),
    new DecimalHalfEven(0)
  );
  const diff = new DecimalHalfEven(100).minus(somaDec);
  if (lucroBruto >= 0 && !diff.isZero() && somaDec.greaterThan(0) && diff.abs().lessThanOrEqualTo(0.5)) {
    let maiorChave: keyof typeof fatias = 'custo';
    for (const k of chaves) {
      if (fatias[k].pct > fatias[maiorChave].pct) maiorChave = k;
    }
    const ajustado = new DecimalHalfEven(fatias[maiorChave].pct).plus(diff).toDecimalPlaces(1).toNumber();
    if (ajustado >= 0 && ajustado <= 100) {
      fatias[maiorChave].pct = ajustado;
    }
  }

  return fatias;
}

export function calcularAnaliseSimplesHibridoCompleta(params: {
  ano: number;
  rbt12: number;
  hibridoComprasCreditoPct: number;
  hibridoMixB2bPct: number;
  sugestao: { aliquotasAplicadas: AliquotasSugeridas } | null;
  marco: MarcoLegal | null;
  regimeAtivo?: RegimeTributario;
}) {
  const { ano, rbt12, hibridoComprasCreditoPct, hibridoMixB2bPct, sugestao, marco, regimeAtivo } = params;
  const faturamentoMensal = Math.max(1, rbt12 / 12);
  const comprasInsumos = faturamentoMensal * (hibridoComprasCreditoPct / 100);
  const dasSug = sugestao?.aliquotasAplicadas.dasEfetivoPct ?? 0;
  const aliqDasOriginal =
    dasSug > 0
      ? dasSug
      : marco
      ? calcularDasEfetivo(marco, Math.max(1, rbt12 || 180000)).dasEfetivoPct
      : 9.5;
  const aliqIbsCbsAno =
    Math.round(
      ((sugestao?.aliquotasAplicadas.cbsPct ?? 10.4) +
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
  const ganhoCompetitividadeB2bValor =
    Math.round(faturamentoMensal * (hibridoMixB2bPct / 100) * (ganhoCompetitividadeB2bPct / 100) * 100) / 100;

  return {
    ...calc,
    simulacaoComparativa: Boolean(regimeAtivo && regimeAtivo !== 'simples' && regimeAtivo !== 'simples_hibrido'),
    regimeEmpresaAtiva: regimeAtivo,
    faturamentoMensalReferencia: Math.round(faturamentoMensal * 100) / 100,
    aliquotaIbsCbsAnoSelecionadoPct: aliqIbsCbsAno,
    aliquotaIbsCbsPlena2033Pct: 26.5,
    cenarioPleno2033,
    creditoB2bTradicionalPct,
    creditoB2bHibridoPct,
    ganhoCompetitividadeB2bPct,
    ganhoCompetitividadeB2bValor,
  };
}

export function calcularPremissasAdrcStItem(params: {
  itemAtual: PrecificacaoItemInput;
  ano: number;
  compCusto: CustoAquisicaoRealResult;
  resultado: ResultadoSimulacao | null;
  regime: RegimeTributario;
}) {
  const { itemAtual, ano, compCusto, resultado, regime } = params;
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
}

export function executarExportacaoLaudoHtml(params: {
  modo: 'resumido' | 'detalhado';
  itemAtual: PrecificacaoItemInput;
  deParaCfop: { cfopEntrada?: string } | null;
  destinacao: DestinacaoMercadoria;
  crtEmitente: CrtEmitente;
  regime: RegimeTributario;
  perfilSaida?: PerfilClienteSaida;
  empresaAtiva?: { razaoSocial?: string; cnpj?: string; uf?: string } | null;
  ufOrigem: string;
  ufDestino: string;
  ano: number;
  compCusto: CustoAquisicaoRealResult;
  resultado: ResultadoSimulacao;
  comparativo: ComparativoRegimesResult;
  custosFixosTotais: number;
  tipoEstabelecimento: 'comercio' | 'industria';
  beneficiosFiscais: ReturnType<typeof calcularBeneficiosFiscaisItem>;
  analiseSimplesHibrido: ReturnType<typeof calcularAnaliseSimplesHibridoCompleta>;
  despesasVarPct: number;
}) {
  const perfilSaidaEfetivo = params.perfilSaida ?? 'B2B';
  const cfopVendaDest =
    params.resultado.cfopVendaDestinatario ||
    determinarCfopVendaDestinatario(params.itemAtual, params.ufDestino, { perfilSaida: perfilSaidaEfetivo });
  const cfopExibicao = `Origem: ${params.itemAtual.cfop || '5102'} ➔ Entrada: ${params.deParaCfop?.cfopEntrada || '1102'} ➔ Venda (Dest.): ${cfopVendaDest}`;
  const htmlContent = gerarHtmlLaudoPrecificacao({
    modo: params.modo,
    itemAtual: params.itemAtual,
    cfopExibicao,
    destinacao: params.destinacao,
    crtEmitente: params.crtEmitente,
    regime: params.regime,
    perfilSaida: perfilSaidaEfetivo,
    empresaAtiva: params.empresaAtiva,
    ufOrigem: params.ufOrigem,
    ufDestino: params.ufDestino,
    ano: params.ano,
    compCusto: params.compCusto,
    resultado: params.resultado,
    comparativo: params.comparativo,
    custosFixosTotais: params.custosFixosTotais,
    tipoEstabelecimento: params.tipoEstabelecimento,
    beneficiosFiscais: params.beneficiosFiscais,
    analiseSimplesHibrido: params.analiseSimplesHibrido,
    quantidade: params.itemAtual.quantidade,
    despesasVarPct: params.despesasVarPct,
  });

  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank', 'noopener,noreferrer');
  if (!win) {
    const a = document.createElement('a');
    a.href = url;
    a.download = `laudo_precificacao_${params.itemAtual.codigo || 'item'}_${params.modo}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function executarExportacaoCsvLote(linhas: string[]) {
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
}

export function montarItemPrecoEntrada(params: {
  itemAtual: PrecificacaoItemInput;
  origemMercadoria: string;
  crtEmitente: CrtEmitente;
  modFrete: '0' | '1';
  cfopEntrada?: string;
  pisCofinsMonofasico: boolean;
  temSt: boolean;
  baseReduzidaSaidaPct: number;
  tipoEstabelecimento: 'comercio' | 'industria';
  destinacao: DestinacaoMercadoria;
  ufOrigem: string;
  ufDestino: string;
  reducaoIbsCbsPct?: number;
}): ItemPreco {
  const { itemAtual } = params;
  const tribDest = resolverTributosDestacadosEntrada(itemAtual);
  const cstPisItem = String(
    itemAtual.cstPisCofins ||
      itemAtual.detalhesTributos?.cstPis ||
      itemAtual.itemAuditado?.rawItem?.tributos?.cstPis ||
      ''
  ).trim();
  const monoEfetivo = Boolean(
    params.pisCofinsMonofasico ||
      itemAtual.pisCofinsMonofasico ||
      cstPisItem === '04' ||
      detectarMonofasiaPisCofins(itemAtual.ncm).ehMonofasico
  );
  return {
    codigo: itemAtual.codigo,
    descricao: itemAtual.descricao,
    ncm: itemAtual.ncm,
    cClassTrib: itemAtual.cClassTrib,
    cstIcms: itemAtual.cstIcms,
    csosn: itemAtual.csosn,
    origemMercadoria: params.origemMercadoria,
    crtEmitente: params.crtEmitente,
    modFrete: params.modFrete,
    pesoBruto: itemAtual.pesoBruto,
    cfopEntradaMapeado: params.cfopEntrada,
    dataFatoGerador:
      itemAtual.dataFatoGerador ||
      (itemAtual.itemAuditado?.dhEmi ? itemAtual.itemAuditado.dhEmi.slice(0, 10) : undefined),
    pRedBC: itemAtual.pRedBC,
    pRedBCST: itemAtual.pRedBCST,
    vICMSDeson: itemAtual.vICMSDeson,
    motDesICMS: itemAtual.motDesICMS,
    pMVAST: itemAtual.pMVAST,
    pisCofinsMonofasico: monoEfetivo,
    cstPisCofins: cstPisItem || undefined,
    temSt: params.temSt,
    baseReduzidaSaidaPct: params.baseReduzidaSaidaPct,
    tipoEstabelecimento: params.tipoEstabelecimento,
    destinacao: params.destinacao,
    ufOrigem: params.ufOrigem,
    ufDestino: params.ufDestino,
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
    pRedCbs: params.reducaoIbsCbsPct,
    pRedIbs: params.reducaoIbsCbsPct,
  };
}

export function montarParamsPrecoSimulacao(params: {
  ano: number;
  ufDestino: string;
  regime: RegimeTributario;
  perfilSaida?: PerfilClienteSaida;
  documentoInidoneo: boolean;
  destinacao: DestinacaoMercadoria;
  rbt12: number;
  margemAlvo: number;
  despesasVar: number;
  custosFixosTotais: number;
  pisCofinsMonofasico: boolean;
  temSt: boolean;
  incluirIbsCbsBcIcms: boolean;
  baseReduzidaSaidaPct: number;
  tipoEstabelecimento: 'comercio' | 'industria';
  aliquotasAplicadas?: AliquotasSugeridas;
}): ParamsPreco {
  const perfilSaida = params.perfilSaida ?? 'B2B';
  return {
    ano: params.ano,
    uf: params.ufDestino,
    regime: params.regime,
    perfilSaida,
    destinatarioContribuinte: perfilSaida !== 'B2C',
    documentoInidoneo: params.documentoInidoneo,
    destinoItem: params.destinacao,
    rbt12Simples: params.rbt12,
    margemLiquidaPct: params.margemAlvo,
    despesasVariaveisPct: params.despesasVar,
    custoFixoUnit: 0,
    custosFixosTotaisPeriodo: params.custosFixosTotais,
    icmsSaidaPct: params.aliquotasAplicadas?.icmsVendaPct ?? 18,
    isSaidaPct: params.aliquotasAplicadas?.isPct ?? 0,
    irpjCsllPct: params.aliquotasAplicadas?.irpjCsllEfetivoPct ?? 2.28,
    pisCofinsMonofasico: params.pisCofinsMonofasico,
    temSt: params.temSt,
    incluirIvaNaBaseIcms: params.incluirIbsCbsBcIcms,
    baseReduzidaSaidaPct: params.baseReduzidaSaidaPct,
    tipoEstabelecimento: params.tipoEstabelecimento,
    overrides: params.aliquotasAplicadas,
  };
}

export function executarSimulacaoEComparativo(
  itemPreco: ItemPreco,
  paramsPreco: ParamsPreco,
  reforma: Reforma | null,
  marco: MarcoLegal | null
): { resultado: ResultadoSimulacao | null; comparativo: ComparativoRegimesResult | null; erroCalculo: string | null } {
  if (!reforma || !marco) return { resultado: null, comparativo: null, erroCalculo: null };
  try {
    return {
      resultado: simular(itemPreco, paramsPreco, { reforma, marco }),
      comparativo: compararQuatroRegimes(itemPreco, paramsPreco, { reforma, marco }),
      erroCalculo: null,
    };
  } catch (e: any) {
    return { resultado: null, comparativo: null, erroCalculo: e?.message || 'Erro ao calcular formação de preço' };
  }
}
