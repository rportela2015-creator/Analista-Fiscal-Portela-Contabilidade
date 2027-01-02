import { ExtractedItem } from './extrator-nfe-types';
import { RegimeTributario, DestinacaoMercadoria } from './marco-legal';
import { esc } from './html';
import { DecimalHalfEven, r2HalfEven, ratearProporcionalRfb, somarDecimaisRfb } from './math/decimal-fiscal';
import {
  classificarCreditosItemEntrada,
  type RegimeAdquirente,
  type StatusExtincaoDebitoFornecedor,
} from './fiscal/credito-tributario';
import {
  PORTELA_FOOTER_CSS,
  PORTELA_HEADER_CSS,
  PORTELA_VERSION,
  renderFooterPortela,
  renderHeaderPortela,
} from './relatorio-header';
import type { ContextoTemporalRegimeFiscal } from './fiscal/contexto-temporal-regime';

export type PoliticaContabilIbsCbs2026 = 'NEUTRO_TESTE' | 'RECONHECER_ATIVO';

export type CodigoTributoIncidenciaCpc16 =
  | 'ICMS_PROPRIO_XML'
  | 'PIS_XML'
  | 'COFINS_XML'
  | 'IPI_XML'
  | 'ICMS_ST_RETIDO_XML'
  | 'FCP_ST_XML'
  | 'II_XML'
  | 'IS_XML'
  | 'IBS_XML'
  | 'CBS_XML'
  | 'ICMS_ST_ENTRADA_ART11'
  | 'ICMS_ST_COMPLEMENTO_ORIGEM'
  | 'ANTECIPACAO_ART16'
  | 'DIFAL_BASE_DUPLA'
  | 'FECOP_ENTRADA';

export type ClassificacaoIncidenciaCpc16 =
  | 'RECUPERAVEL'
  | 'CUSTO_CMV'
  | 'CIAP_1_48'
  | 'NEUTRO_2026';

export interface IncidenciaTributariaItemCpc16 {
  codigoTributo: CodigoTributoIncidenciaCpc16;
  rotulo: string;
  valor: number;
  embutidoNoVProd: boolean;
  classificacao: ClassificacaoIncidenciaCpc16;
  impactoNoCmv: number;
  fundamentoLegal: string;
}

export interface ResumoIncidenciasCpc16 {
  totalRecuperavel: number;
  totalCustoCmv: number;
  totalCiap1_48: number;
  totalNeutro2026: number;
  totalImpactoLiquidoCmv: number;
  totalEmbutidoNoVProd: number;
  totalPorFora: number;
  porTributo: Record<
    string,
    {
      valor: number;
      impactoNoCmv: number;
      recuperavel: number;
      custoCmv: number;
      ciap: number;
      neutro: number;
    }
  >;
}

export interface ParametrosCalculoCustoItem {
  regime: RegimeTributario;
  destinacao?: DestinacaoMercadoria;
  tipoEstabelecimento?: 'comercio' | 'industria';
  ufOrigem?: string;
  ufDestino?: string;
  anoBase?: number;
  dataFatoGerador?: string;
  politicaContabilIbsCbs2026?: PoliticaContabilIbsCbs2026;
  statusExtincaoFornecedor?: StatusExtincaoDebitoFornecedor;
  vprodIncluiIbsCbs?: boolean;
  baseReduzidaSaidaPct?: number;
  percentualEstornoAnexoVI?: number;
  dispensaEstornoEntrada?: boolean;
  emitenteSnIsentoPr?: boolean;
  vFreteCteFob?: number;
  vIcmsCteFob?: number;
  cteVinculado?: boolean;
  modFreteNfe?: '0' | '1' | '2' | '3' | '4' | '9';
  vDifalNaoRecuperavel?: number;
  vIcmsStEntradaArt11?: number;
  vComplementoStEntrada?: number;
  vFecopEntrada?: number;
  vAntecipacaoArt16?: number;
  tPag?: string;
  recalcularPisCofinsTema69?: boolean;
}

export interface ComposicaoCustoItemIndividual {
  index: number;
  cProd: string;
  xProd: string;
  ncm: string;
  cest?: string;
  quantidade: number;
  unidade: string;
  valorBruto: number;
  descontoIncondicional: number;
  freteSeguroOutros: number;
  tributosNaoRecuperaveis: {
    ipi: number;
    icmsSt: number;
    icmsStRetidoNfe?: number;
    icmsStEntradaArt11?: number;
    icmsStComplementoOrigem?: number;
    antecipacaoArt16?: number;
    fcpSt?: number;
    fecopEntrada?: number;
    ii: number;
    impostoSeletivo: number;
    difal?: number;
    ibsCbsPorForaNaoRecuperavel?: number;
    tributosNaoAproveitados: number;
    total: number;
  };
  impostosRecuperaveis: {
    creditoIcms: number;
    creditoPisCofins: number;
    creditoIpi?: number;
    creditoAntecipacaoArt16?: number;
    creditoDifalCiap?: number;
    creditoIcmsStInsumo?: number;
    creditoCbs: number;
    creditoIbs: number;
    total: number;
  };
  incidenciasTributarias?: IncidenciaTributariaItemCpc16[];
  ciapInformativo?: {
    codigoAjusteEfd: 'PR020021';
    totalParcelas: 48;
    creditoTotalBaseCiap: number;
    parcelaMensalCiap: number;
    notaCoeficiente: string;
  };
  custoTotalReal: number;
  custoUnitarioReal: number;
  custoUnitarioPrecisao4?: number;
  /** Rastreabilidade informativa de ST retida em operação anterior (ICMS60 / CST 60) — NÃO altera o CMV. */
  vBcStRet?: number;
  vIcmsSubstituto?: number;
  vIcmsStRet?: number;
  pStRet?: number;
  tributosPorDentroSemCreditoInformativo?: number;
  creditoAApropriarArt47?: number;
  alertasFiscais?: string[];
  glosado: boolean;
  motivoGlosa?: string;
  fundamentacaoLegal: {
    norma: string;
    artigo: string;
    explicacao: string;
  }[];
}

export interface MetadadosDocumentoCustosHtml {
  destinatarioNome?: string;
  destinatarioCnpj?: string;
  emitenteNome?: string;
  emitenteCnpj?: string;
  numeroNf?: string;
  serieNf?: string;
  chaveNfe?: string;
  alertasGlobais?: string[];
}

export interface RelatorioCustoEntradaConsolidado {
  parametros: ParametrosCalculoCustoItem;
  totalItens: number;
  valorTotalBruto: number;
  descontosTotais: number;
  freteSeguroTotais: number;
  tributosNaoRecuperaveisTotais: number;
  impostosRecuperaveisTotais: number;
  custoTotalRealConsolidado: number;
  /** Totalizadores informativos de ST anterior (ICMS60 / CST 60) — NÃO alteram o CMV. */
  totalBcStRetXml?: number;
  totalIcmsSubstitutoXml?: number;
  totalIcmsStRetXml?: number;
  resumoIncidencias?: ResumoIncidenciasCpc16;
  metadadosDocumento?: MetadadosDocumentoCustosHtml;
  itens: ComposicaoCustoItemIndividual[];
}

function r2(val: number): number {
  return r2HalfEven(val);
}

function dec2(val: number | string | undefined | null): InstanceType<typeof DecimalHalfEven> {
  const n = Number(val ?? 0);
  return new DecimalHalfEven(Number.isFinite(n) ? n : 0).toDecimalPlaces(2);
}

function somarNum(valores: Array<number | string>): number {
  return Number(somarDecimaisRfb(valores));
}

function mapearRegimeAdquirenteCustos(regime: RegimeTributario): RegimeAdquirente {
  if (regime === 'real') return 'LUCRO_REAL';
  if (regime === 'presumido') return 'LUCRO_PRESUMIDO';
  if (regime === 'simples_hibrido') return 'SIMPLES_HIBRIDO';
  return 'SIMPLES_NACIONAL';
}

/**
 * Calcula a composição do custo de aquisição do item segundo o Item 11 do CPC 16 (R1):
 * Custo = (Preço Líq + Frete/Seguro/Outras + Frete CT-e FOB válido + Tributos POR FORA) - Créditos efetivamente recuperáveis.
 * Tributos "por dentro" (ICMS, PIS, COFINS) não são somados em cima de vProd nem duplicados em estorno.
 */
export function calcularCustoItemCPC16(
  item: ExtractedItem,
  params: ParametrosCalculoCustoItem
): ComposicaoCustoItemIndividual {
  const q = item.qCom > 0 ? item.qCom : 1;
  const t = (item.tributos || {}) as any;
  const vProdDec = dec2(item.vProdLiq ?? t.vProdLiq ?? item.vProd ?? 0);
  const vDescDec = dec2(item.vDesc || 0);
  const vProd = vProdDec.toNumber();
  const vDesc = vDescDec.toNumber();
  const freteNfeBaseDec = dec2(item.vFrete || 0)
    .plus(dec2(item.vSeg || 0))
    .plus(dec2(item.vOutro || 0));

  const alertasFiscais: string[] = [];
  const modFreteNfe = params.modFreteNfe ?? item.modFrete;
  const vFreteCteSolicitado = Number(params.vFreteCteFob || 0);
  const vIcmsCteSolicitado = Number(params.vIcmsCteFob || 0);
  const ehCifComFreteDestacado = modFreteNfe === '0' && Number(item.vFrete || 0) > 0;
  const cteDuplicadoEmCif = ehCifComFreteDestacado && (Boolean(params.cteVinculado) || vFreteCteSolicitado > 0);

  let freteCteAplicado = 0;
  let icmsCteAplicado = 0;
  if (cteDuplicadoEmCif) {
    alertasFiscais.push(
      'FRETE_CIF_CTE_DUPLICADO: NF-e com frete CIF (modFrete=0) e vFrete destacado na nota; frete externo do CT-e bloqueado para evitar duplicação no CMV.'
    );
  } else if (vFreteCteSolicitado > 0) {
    freteCteAplicado = vFreteCteSolicitado;
    icmsCteAplicado = vIcmsCteSolicitado;
  }

  const freteDec = freteNfeBaseDec.plus(dec2(freteCteAplicado)).toDecimalPlaces(2);
  const frete = freteDec.toNumber();

  const ipiTotalDec = dec2(t.vIPI || 0);
  const icmsStRetidoNfeDec = dec2(t.vICMSST || 0); // Nunca incluir vICMSSTRet retido anteriormente
  const icmsStEntradaArt11Dec = dec2(params.vIcmsStEntradaArt11 || 0);
  const complementoStEntradaDec = dec2(params.vComplementoStEntrada || 0);
  const fecopEntradaDec = dec2(params.vFecopEntrada || 0);
  const icmsStDec = icmsStRetidoNfeDec
    .plus(icmsStEntradaArt11Dec)
    .plus(complementoStEntradaDec)
    .toDecimalPlaces(2);
  const fcpStDec = dec2(t.vFCPST ?? item.vFCPST ?? 0);
  const iiDec = dec2(t.vII || 0);
  const isValDec = dec2(t.vIS ?? t.vIs ?? 0);
  const difalNaoRecupDec = dec2(params.vDifalNaoRecuperavel || 0);
  const antecipacaoArt16Dec = dec2(params.vAntecipacaoArt16 || 0);

  const ipiTotal = ipiTotalDec.toNumber();
  const icmsSt = icmsStDec.toNumber();
  const fcpSt = fcpStDec.toNumber();
  const ii = iiDec.toNumber();
  const isVal = isValDec.toNumber();
  const difalNaoRecup = difalNaoRecupDec.toNumber();
  const antecipacaoArt16 = antecipacaoArt16Dec.toNumber();

  const cstIcms = String(t.cstIcms || '');
  const csosn = String(t.csosn || '');
  const cfopLimpo = String(item.cfop || '').replace(/\D/g, '');
  const cfopTemSt = [
    '1401', '1403', '1406', '1407',
    '2401', '2403', '2406', '2407',
    '5401', '5403', '5405',
    '6401', '6403', '6404',
  ].includes(cfopLimpo);
  const temSt =
    icmsSt > 0 ||
    cfopTemSt ||
    ['10', '30', '60', '61', '70'].includes(cstIcms) ||
    ['201', '202', '203', '500'].includes(csosn);

  if (freteCteAplicado > 0 && temSt) {
    alertasFiscais.push(
      'Item sujeito a Substituição Tributária com CT-e FOB: verificar cálculo/complemento de ICMS-ST sobre o frete FOB não incluído na BC-ST do remetente (RICMS/PR Anexo IX § 2º).'
    );
  }

  const anoRef =
    params.anoBase ??
    (params.dataFatoGerador && /^\d{4}/.test(params.dataFatoGerador)
      ? Number(params.dataFatoGerador.slice(0, 4))
      : 2026);
  const politica2026: PoliticaContabilIbsCbs2026 = params.politicaContabilIbsCbs2026 ?? 'NEUTRO_TESTE';
  const statusExtincao: StatusExtincaoDebitoFornecedor = params.statusExtincaoFornecedor ?? 'EXTINTO_SPLIT';
  const glosado = params.destinacao === 'uso_consumo';
  const motivoGlosa = glosado
    ? 'Destinação para Uso e Consumo: apropriação de créditos de ICMS/PIS/COFINS/IPI vedada (CPC 16 item 11 c/c Leis 10.637/02, 10.833/03 e LC 87/96).'
    : undefined;

  const dispensaEstorno = Boolean(params.dispensaEstornoEntrada);
  const pctEstorno = dispensaEstorno
    ? 0
    : params.percentualEstornoAnexoVI !== undefined
    ? Math.max(0, Math.min(100, params.percentualEstornoAnexoVI))
    : params.baseReduzidaSaidaPct !== undefined && params.baseReduzidaSaidaPct < 100
    ? Math.max(0, Math.min(100, 100 - params.baseReduzidaSaidaPct))
    : 0;

  const ehIndustria = params.tipoEstabelecimento === 'industria';
  const ehRevendaComercialCpc =
    (params.destinacao || 'comercializacao') === 'comercializacao' ||
    String(params.destinacao || '') === 'revenda';
  const cstPisNormCpc = String(t.cstPis || '').trim().padStart(2, '0');
  const cstCofinsNormCpc = String(t.cstCofins || '').trim().padStart(2, '0');
  const pisCofinsMonoOuZeroCpc =
    ['04', '05', '06', '07', '08', '09', '73'].includes(cstPisNormCpc) ||
    ['04', '05', '06', '07', '08', '09', '73'].includes(cstCofinsNormCpc) ||
    (ehRevendaComercialCpc && (cstPisNormCpc === '02' || cstCofinsNormCpc === '02'));
  const classif = classificarCreditosItemEntrada({
    vProd,
    vFrete: Number(item.vFrete || 0),
    vSeg: Number(item.vSeg || 0),
    vOutro: Number(item.vOutro || 0),
    vDesc,
    vIPI: ipiTotal,
    vICMS: Number(t.vICMS || 0),
    vICMSST: icmsSt,
    vPIS: Number(t.vPIS || 0),
    vCOFINS: Number(t.vCOFINS || 0),
    vIBS: Number(t.vIBS ?? t.vIbs ?? 0),
    vCBS: Number(t.vCBS ?? t.vCbs ?? 0),
    vDifal: difalNaoRecup,
    vCredICMSSN: Number(t.vCredICMSSN || 0),
    pCredSN: t.pCredSN,
    crtEmitente: item.crtEmitente,
    emitenteSnIsentoPr: params.emitenteSnIsentoPr,
    ncm: item.ncm,
    cstPis: t.cstPis,
    cstCofins: t.cstCofins,
    pisCofinsMonofasicoOuZero: pisCofinsMonoOuZeroCpc,
    anoBase: anoRef,
    temSt,
    percentualEstornoAnexoVI: pctEstorno,
    regimeAdquirente: mapearRegimeAdquirenteCustos(params.regime),
    destinacao: params.destinacao || 'comercializacao',
    ehIndustria,
    usoPessoal: glosado,
    recalcularPisCofinsTema69: params.recalcularPisCofinsTema69 !== false,
    statusExtincaoFornecedor: statusExtincao,
  });

  // Crédito de IPI apenas para estabelecimento industrial em industrialização (RIPI Art. 225)
  const podeCreditarIpi =
    !glosado &&
    ehIndustria &&
    params.destinacao === 'industrializacao' &&
    (params.regime === 'real' || params.regime === 'presumido');
  const credIpiDec = podeCreditarIpi ? dec2(classif.creditoEfetivadoCusto.ipi) : dec2(0);
  const ipiNaoRecuperavelDec = DecimalHalfEven.max(0, ipiTotalDec.minus(credIpiDec)).toDecimalPlaces(2);
  const credIpi = credIpiDec.toNumber();
  const ipiNaoRecuperavel = ipiNaoRecuperavelDec.toNumber();

  const credIcmsCteDec =
    !glosado &&
    params.destinacao !== 'ativo_imobilizado' &&
    freteCteAplicado > 0 &&
    !temSt &&
    (params.regime === 'real' || params.regime === 'presumido')
      ? dec2(icmsCteAplicado)
      : dec2(0);
  const credPisCofinsCteDec =
    !glosado &&
    params.destinacao !== 'ativo_imobilizado' &&
    freteCteAplicado > 0 &&
    anoRef <= 2026 &&
    params.regime === 'real'
      ? DecimalHalfEven.max(0, dec2(freteCteAplicado).minus(dec2(icmsCteAplicado)))
          .mul(0.0925)
          .toDecimalPlaces(2)
      : dec2(0);

  const credIcmsDec = dec2(classif.creditoEfetivadoCusto.icmsProprio).plus(credIcmsCteDec).toDecimalPlaces(2);
  const credPisCofinsDec =
    anoRef >= 2027
      ? dec2(0)
      : dec2(classif.creditoEfetivadoCusto.pis)
          .plus(dec2(classif.creditoEfetivadoCusto.cofins))
          .plus(credPisCofinsCteDec)
          .toDecimalPlaces(2);
  const credIcms = credIcmsDec.toNumber();
  const credPisCofins = credPisCofinsDec.toNumber();

  // Transição 2026 (OT CFC 01/2026) vs 2027+ (NT 2026.008 / LC 214/25)
  const crtEmitStr = String(item.crtEmitente ?? '3').trim();
  const isEmitenteSnOuMei =
    crtEmitStr !== 'simples_hibrido' &&
    (crtEmitStr === '1' || crtEmitStr === '4' || (Boolean(csosn) && !cstIcms));
  const ibsXml = isEmitenteSnOuMei ? 0 : Number(t.vIBS ?? t.vIbs ?? 0);
  const cbsXml = isEmitenteSnOuMei ? 0 : Number(t.vCBS ?? t.vCbs ?? 0);
  const is2026Neutro = anoRef === 2026 && politica2026 === 'NEUTRO_TESTE';
  const ibsPorForaDec = isEmitenteSnOuMei || is2026Neutro || params.vprodIncluiIbsCbs ? dec2(0) : dec2(ibsXml);
  const cbsPorForaDec = isEmitenteSnOuMei || is2026Neutro || params.vprodIncluiIbsCbs ? dec2(0) : dec2(cbsXml);

  const credIbsDec = isEmitenteSnOuMei || is2026Neutro ? dec2(0) : dec2(classif.creditoEfetivadoCusto.ibs);
  const credCbsDec = isEmitenteSnOuMei || is2026Neutro ? dec2(0) : dec2(classif.creditoEfetivadoCusto.cbs);
  const credIbs = credIbsDec.toNumber();
  const credCbs = credCbsDec.toNumber();
  const creditoAApropriarArt47 =
    !is2026Neutro && statusExtincao === 'AGUARDANDO_EXTINCAO'
      ? dec2(classif.creditoAdmitidoRegra.ibs).plus(dec2(classif.creditoAdmitidoRegra.cbs)).toDecimalPlaces(2).toNumber()
      : 0;

  const ibsCbsPorForaNaoRecupDec = DecimalHalfEven.max(0, ibsPorForaDec.minus(credIbsDec))
    .plus(DecimalHalfEven.max(0, cbsPorForaDec.minus(credCbsDec)))
    .toDecimalPlaces(2);
  const ibsCbsPorForaNaoRecup = ibsCbsPorForaNaoRecupDec.toNumber();

  // Informativo de tributos por dentro sem crédito (NÃO somados ao desembolso bruto)
  const pisCofinsCreditoBaseDec =
    anoRef >= 2027
      ? dec2(0)
      : dec2(classif.creditoEfetivadoCusto.pis).plus(dec2(classif.creditoEfetivadoCusto.cofins));
  const tributosPorDentroSemCreditoInformativo = DecimalHalfEven.max(
    0,
    dec2(t.vICMS || 0).minus(dec2(classif.creditoEfetivadoCusto.icmsProprio))
  )
    .plus(
      DecimalHalfEven.max(
        0,
        dec2(t.vPIS || 0).plus(dec2(t.vCOFINS || 0)).minus(pisCofinsCreditoBaseDec)
      )
    )
    .toDecimalPlaces(2)
    .toNumber();

  // Exclusivamente tributos POR FORA não recuperáveis (com segregação de recuperabilidade CRT 1 vs CRT 3)
  const ehRegimeNormal = params.regime === 'real' || params.regime === 'presumido';
  const ehAtivoImobilizado = params.destinacao === 'ativo_imobilizado';
  const ehIndustrializacao = params.destinacao === 'industrializacao';
  const ehNaoOnerosaCpc16 =
    ['5910', '6910', '1910', '2910', '5911', '6911', '1911', '2911'].includes(cfopLimpo) ||
    String(params.tPag ?? '').trim() === '90' ||
    /amostra\s*gr[aá]tis/i.test(String(item.xProd || ''));

  // Antecipação Tributária Art. 16 (4%): CRT 1 = custo não recuperável; CRT 3 (não uso/consumo, operação onerosa) = crédito ICMS próprio fora do CMV
  const antecipacaoRecuperavel = !ehNaoOnerosaCpc16 && ehRegimeNormal && !glosado && antecipacaoArt16Dec.gt(0);
  const antecipacaoNaoRecupDec = antecipacaoRecuperavel ? dec2(0) : antecipacaoArt16Dec;
  const credAntecipacaoArt16Dec = antecipacaoRecuperavel ? antecipacaoArt16Dec : dec2(0);

  // DIFAL Ativo Imobilizado (2551): CRT 3 = recuperável 1/48 avos no CIAP (Bloco G / PR020021), fora do custo definitivo
  const difalCiapRecuperavel = !ehNaoOnerosaCpc16 && ehRegimeNormal && ehAtivoImobilizado && difalNaoRecupDec.gt(0);
  const difalEfetivoNaoRecupDec = difalCiapRecuperavel ? dec2(0) : difalNaoRecupDec;
  const credDifalCiapDec = difalCiapRecuperavel ? difalNaoRecupDec : dec2(0);

  // ICMS-ST sobre insumo industrial (CRT 3 + destinação industrialização): recuperável (Art. 25, § 11 RICMS/PR)
  const icmsStInsumoRecuperavel = !ehNaoOnerosaCpc16 && ehRegimeNormal && ehIndustrializacao && icmsStDec.gt(0);
  const icmsStEfetivoNaoRecupDec = icmsStInsumoRecuperavel ? dec2(0) : icmsStDec;
  const credIcmsStInsumoDec = icmsStInsumoRecuperavel ? icmsStDec : dec2(0);

  const tribNaoAprovDec = difalEfetivoNaoRecupDec
    .plus(antecipacaoNaoRecupDec)
    .plus(ibsCbsPorForaNaoRecupDec)
    .toDecimalPlaces(2);
  const tribNaoAprov = tribNaoAprovDec.toNumber();
  const ehFreteFobNaNfe = modFreteNfe === '1' && Number(item.vFrete || 0) > 0;
  const freteFobBonificacaoDec = dec2(freteCteAplicado)
    .plus(ehFreteFobNaNfe ? dec2(item.vFrete || 0) : dec2(0))
    .toDecimalPlaces(2);

  const totalTribNaoRecupDec = ehNaoOnerosaCpc16
    ? icmsStEfetivoNaoRecupDec
        .plus(fcpStDec)
        .plus(fecopEntradaDec)
        .plus(difalEfetivoNaoRecupDec)
        .plus(antecipacaoNaoRecupDec)
        .toDecimalPlaces(2)
    : ipiNaoRecuperavelDec
        .plus(icmsStEfetivoNaoRecupDec)
        .plus(fcpStDec)
        .plus(fecopEntradaDec)
        .plus(iiDec)
        .plus(isValDec)
        .plus(tribNaoAprovDec)
        .toDecimalPlaces(2);
  // Créditos deduzidos do desembolso bruto (tributos "por dentro"/já inclusos em desembolsoBrutoDec).
  // Os 3 créditos "por fora" (Art. 16, DIFAL CIAP e ST Insumo) já não entram no desembolsoBrutoDec,
  // portanto NÃO são subtraídos novamente do CMV para evitar dupla dedução.
  const totalCreditosDeduzirCustoDec = ehNaoOnerosaCpc16
    ? dec2(0)
    : credIcmsDec
        .plus(credPisCofinsDec)
        .plus(credIpiDec)
        .plus(credCbsDec)
        .plus(credIbsDec)
        .toDecimalPlaces(2);
  const totalImpostosRecupDec = totalCreditosDeduzirCustoDec
    .plus(credAntecipacaoArt16Dec)
    .plus(credDifalCiapDec)
    .plus(credIcmsStInsumoDec)
    .toDecimalPlaces(2);
  const totalTribNaoRecup = totalTribNaoRecupDec.toNumber();
  const totalImpostosRecup = totalImpostosRecupDec.toNumber();

  // Na bonificação gratuita (CPC 16 Item 11), zera apenas a parcela de desembolso do produto,
  // somando obrigatoriamente frete FOB e tributos não recuperáveis pagos pelo adquirente.
  const desembolsoBrutoDec = ehNaoOnerosaCpc16
    ? freteFobBonificacaoDec.plus(totalTribNaoRecupDec).toDecimalPlaces(2)
    : vProdDec
        .minus(vDescDec)
        .plus(freteDec)
        .plus(ipiTotalDec)
        .plus(icmsStEfetivoNaoRecupDec)
        .plus(fcpStDec)
        .plus(fecopEntradaDec)
        .plus(iiDec)
        .plus(isValDec)
        .plus(difalEfetivoNaoRecupDec)
        .plus(antecipacaoNaoRecupDec)
        .plus(ibsPorForaDec)
        .plus(cbsPorForaDec)
        .toDecimalPlaces(2);
  const custoTotalRealDec = ehNaoOnerosaCpc16
    ? desembolsoBrutoDec
    : desembolsoBrutoDec.minus(totalCreditosDeduzirCustoDec).toDecimalPlaces(2);
  const custoTotalReal = custoTotalRealDec.toNumber();
  const custoUnitarioDec = custoTotalRealDec.div(q);
  const custoUnitarioReal = custoUnitarioDec.toDecimalPlaces(2).toNumber();
  const custoUnitarioPrecisao4 = custoUnitarioDec.toDecimalPlaces(4).toNumber();

  const emitirCiapInformativo =
    difalCiapRecuperavel || (ehRegimeNormal && ehAtivoImobilizado && Boolean(classif.ciapInformativo));
  const baseCiapTotalDec = classif.ciapInformativo
    ? dec2(classif.ciapInformativo.creditoTotalBaseCiap)
    : credIcmsDec.plus(credDifalCiapDec);
  const ciapInformativoCusto = emitirCiapInformativo
    ? {
        codigoAjusteEfd: 'PR020021' as const,
        totalParcelas: 48 as const,
        creditoTotalBaseCiap: baseCiapTotalDec.toDecimalPlaces(2).toNumber(),
        parcelaMensalCiap: baseCiapTotalDec.div(48).toDecimalPlaces(2).toNumber(),
        notaCoeficiente:
          'Apropriação em 1/48 avos/mês condicionada ao coeficiente mensal de saídas tributadas/equiparadas (Art. 20, § 5º LC nº 87/1996 e Art. 26 RICMS/PR).',
      }
    : undefined;

  const fundLegal: { norma: string; artigo: string; explicacao: string }[] = [
    {
      norma: 'CPC 16 (R1) / NBC TG 16 (R2)',
      artigo: 'Item 11',
      explicacao:
        'Custo de aquisição = Preço líquido + Frete/Seguro/Outras + Tributos POR FORA não recuperáveis - Créditos efetivamente recuperáveis (sem dupla contagem de tributos embutidos).',
    },
  ];
  if (ehNaoOnerosaCpc16) {
    fundLegal.push({
      norma: 'CPC 16 (R1) — Bonificação Gratuita',
      artigo: 'Item 11',
      explicacao: custoTotalRealDec.gt(0)
        ? `O valor fiscal dos produtos (R$ ${vProdDec.toFixed(2)}) não compõe o custo por ser entrada gratuita em bonificação (CFOP ${cfopLimpo || '6910'}${String(params.tPag ?? '').trim() === '90' ? ' / tPag 90' : ''}), integrando-se ao estoque exclusivamente os tributos não recuperáveis pagos${freteFobBonificacaoDec.gt(0) ? ' e o frete FOB' : ''} (R$ ${custoTotalRealDec.toFixed(2)}) conforme Item 11 do CPC 16 (R1).`
        : `Entrada gratuita em bonificação/amostra (CFOP ${cfopLimpo || '6910'}${String(params.tPag ?? '').trim() === '90' ? ' / tPag 90' : ''}) fora da ST e sem frete FOB: o valor fiscal dos produtos (R$ ${vProdDec.toFixed(2)}) não integra o CMV (R$ 0,00) por inexistência de desembolso, conforme Item 11 do CPC 16 (R1).`,
    });
  }
  for (const r of classif.justificativas) {
    fundLegal.push({
      norma: 'Regras Fiscais de Crédito',
      artigo: 'Entrada',
      explicacao: r,
    });
  }
  if (icmsStEntradaArt11Dec.gt(0)) {
    fundLegal.push({
      norma: 'RICMS/PR (Dec. 7.871/2017) + CPC 16',
      artigo: icmsStInsumoRecuperavel ? 'Art. 25, § 11' : 'Art. 11, Anexo IX',
      explicacao: icmsStInsumoRecuperavel
        ? `ICMS-ST sobre insumo industrial (R$ ${icmsStEntradaArt11Dec.toFixed(2)}): recuperável no Regime Normal conforme Art. 25, § 11 do RICMS/PR (mantido fora do CMV líquido).`
        : `ICMS-ST devido na entrada (substituição tributária interna/protocolo sem retenção pelo remetente): R$ ${icmsStEntradaArt11Dec.toFixed(2)} integra o custo real de aquisição não recuperável e veda o crédito do ICMS próprio na revenda.`,
    });
  } else if (icmsStInsumoRecuperavel) {
    fundLegal.push({
      norma: 'RICMS/PR (Dec. 7.871/2017)',
      artigo: 'Art. 25, § 11',
      explicacao: `ICMS-ST sobre insumo industrial (R$ ${icmsStDec.toFixed(2)}): recuperável no Regime Normal (fora do CMV líquido).`,
    });
  }
  if (antecipacaoArt16Dec.gt(0)) {
    fundLegal.push({
      norma: 'RICMS/PR (Dec. 7.871/2017)',
      artigo: 'Art. 16',
      explicacao: antecipacaoRecuperavel
        ? `Antecipação Tributária Art. 16 (R$ ${antecipacaoArt16Dec.toFixed(2)}): crédito recuperável de ICMS próprio na conta gráfica do Regime Normal (fora do CMV).`
        : `Antecipação Tributária Art. 16 (R$ ${antecipacaoArt16Dec.toFixed(2)}): custo não recuperável (integra o CMV).`,
    });
  }
  if (difalCiapRecuperavel && ciapInformativoCusto) {
    fundLegal.push({
      norma: 'LC nº 87/1996 + RICMS/PR',
      artigo: 'Art. 20, § 5º / Bloco G PR020021',
      explicacao: `DIFAL de Ativo Imobilizado (R$ ${credDifalCiapDec.toFixed(2)}): crédito recuperável em 1/48 avos no CIAP (Bloco G / PR020021), fora do custo definitivo quando vinculado a saídas tributadas (base CIAP total: R$ ${ciapInformativoCusto.creditoTotalBaseCiap.toFixed(2)}; parcela mensal: R$ ${ciapInformativoCusto.parcelaMensalCiap.toFixed(2)} — sujeita ao coeficiente mensal de saídas).`,
    });
  }

  if (complementoStEntradaDec.gt(0)) {
    fundLegal.push({
      norma: 'RICMS/PR Anexo IX + Lei PR nº 11.580/1996',
      artigo: icmsStInsumoRecuperavel ? 'Art. 25, § 11' : 'Art. 11 c/c Art. 21',
      explicacao: icmsStInsumoRecuperavel
        ? `Complemento de ICMS-ST (retenção a menor na origem) sobre insumo industrial (R$ ${complementoStEntradaDec.toFixed(2)}): recuperável no Regime Normal (fora do CMV líquido).`
        : `Complemento de ICMS-ST por retenção a menor na origem (R$ ${complementoStEntradaDec.toFixed(2)}): integra o custo real de aquisição não recuperável conforme Item 11 do CPC 16 (R1).`,
    });
  }

  // Matriz explícita de recuperabilidade × custo por tributo (invariante algébrica em DecimalHalfEven)
  const incidenciasTributarias: IncidenciaTributariaItemCpc16[] = [];
  const pushInc = (inc: IncidenciaTributariaItemCpc16) => {
    if (inc.valor > 0 || inc.impactoNoCmv !== 0) {
      incidenciasTributarias.push(inc);
    }
  };

  // --- Tributos POR DENTRO do vProd ---
  const vIcmsXmlDec = dec2(t.vICMS || 0);
  const vPisXmlDec = dec2(t.vPIS || 0);
  const vCofinsXmlDec = dec2(t.vCOFINS || 0);
  const credIcmsPorDentroDec = ehNaoOnerosaCpc16 ? dec2(0) : credIcmsDec;
  const credPisPorDentroDec = ehNaoOnerosaCpc16 || anoRef >= 2027 ? dec2(0) : dec2(classif.creditoEfetivadoCusto.pis);
  const credCofinsPorDentroDec = ehNaoOnerosaCpc16 || anoRef >= 2027 ? dec2(0) : dec2(classif.creditoEfetivadoCusto.cofins).plus(credPisCofinsCteDec).toDecimalPlaces(2);

  pushInc({
    codigoTributo: 'ICMS_PROPRIO_XML',
    rotulo: 'ICMS Próprio (NF-e / CT-e)',
    valor: vIcmsXmlDec.toNumber(),
    embutidoNoVProd: true,
    classificacao: credIcmsPorDentroDec.gt(0) ? 'RECUPERAVEL' : 'CUSTO_CMV',
    impactoNoCmv: credIcmsPorDentroDec.gt(0) ? credIcmsPorDentroDec.negated().toNumber() : 0,
    fundamentoLegal: credIcmsPorDentroDec.gt(0)
      ? 'LC nº 87/1996, Art. 20 / CPC 16 (R1), Item 11 — crédito recuperável abatido do vProd.'
      : 'LC nº 123/2006, Art. 23 / CPC 16 (R1), Item 11 — tributo embutido no vProd sem direito a crédito (não somado em duplicidade).',
  });
  pushInc({
    codigoTributo: 'PIS_XML',
    rotulo: 'PIS (NF-e)',
    valor: vPisXmlDec.toNumber(),
    embutidoNoVProd: true,
    classificacao: credPisPorDentroDec.gt(0) ? 'RECUPERAVEL' : 'CUSTO_CMV',
    impactoNoCmv: credPisPorDentroDec.gt(0) ? credPisPorDentroDec.negated().toNumber() : 0,
    fundamentoLegal: credPisPorDentroDec.gt(0)
      ? 'Lei nº 10.637/2002 c/c Lei nº 14.592/2023 (Tema 69 STF) — crédito não cumulativo abatido do vProd.'
      : 'CPC 16 (R1), Item 11 — tributo embutido no vProd sem crédito recuperável.',
  });
  pushInc({
    codigoTributo: 'COFINS_XML',
    rotulo: 'COFINS (NF-e / CT-e)',
    valor: vCofinsXmlDec.toNumber(),
    embutidoNoVProd: true,
    classificacao: credCofinsPorDentroDec.gt(0) ? 'RECUPERAVEL' : 'CUSTO_CMV',
    impactoNoCmv: credCofinsPorDentroDec.gt(0) ? credCofinsPorDentroDec.negated().toNumber() : 0,
    fundamentoLegal: credCofinsPorDentroDec.gt(0)
      ? 'Lei nº 10.833/2003 c/c Lei nº 14.592/2023 (Tema 69 STF) — crédito não cumulativo abatido do vProd.'
      : 'CPC 16 (R1), Item 11 — tributo embutido no vProd sem crédito recuperável.',
  });

  // --- Tributos POR FORA do vProd ---
  if (!ehNaoOnerosaCpc16 && ipiTotalDec.gt(0)) {
    pushInc({
      codigoTributo: 'IPI_XML',
      rotulo: 'IPI (NF-e)',
      valor: ipiTotalDec.toNumber(),
      embutidoNoVProd: false,
      classificacao: ipiNaoRecuperavelDec.eq(0) ? 'RECUPERAVEL' : 'CUSTO_CMV',
      impactoNoCmv: ipiNaoRecuperavelDec.toNumber(),
      fundamentoLegal: ipiNaoRecuperavelDec.eq(0)
        ? 'RIPI/2010, Art. 225 — crédito recuperável (industrialização no Regime Normal).'
        : 'CPC 16 (R1), Item 11 — IPI não recuperável somado ao custo de aquisição.',
    });
  }
  if (icmsStRetidoNfeDec.gt(0)) {
    pushInc({
      codigoTributo: 'ICMS_ST_RETIDO_XML',
      rotulo: 'ICMS-ST Retido na NF-e',
      valor: icmsStRetidoNfeDec.toNumber(),
      embutidoNoVProd: false,
      classificacao: icmsStInsumoRecuperavel ? 'RECUPERAVEL' : 'CUSTO_CMV',
      impactoNoCmv: icmsStInsumoRecuperavel ? 0 : icmsStRetidoNfeDec.toNumber(),
      fundamentoLegal: icmsStInsumoRecuperavel
        ? 'RICMS/PR, Art. 25, § 11 — ICMS-ST sobre insumo industrial recuperável no Regime Normal.'
        : 'CPC 16 (R1), Item 11 — ICMS-ST retido na origem não recuperável.',
    });
  }
  if (fcpStDec.gt(0)) {
    pushInc({
      codigoTributo: 'FCP_ST_XML',
      rotulo: 'FCP-ST (NF-e)',
      valor: fcpStDec.toNumber(),
      embutidoNoVProd: false,
      classificacao: 'CUSTO_CMV',
      impactoNoCmv: fcpStDec.toNumber(),
      fundamentoLegal: 'CPC 16 (R1), Item 11 — FCP-ST não recuperável.',
    });
  }
  if (!ehNaoOnerosaCpc16 && iiDec.gt(0)) {
    pushInc({
      codigoTributo: 'II_XML',
      rotulo: 'Imposto de Importação (NF-e)',
      valor: iiDec.toNumber(),
      embutidoNoVProd: false,
      classificacao: 'CUSTO_CMV',
      impactoNoCmv: iiDec.toNumber(),
      fundamentoLegal: 'CPC 16 (R1), Item 11 — Imposto de Importação não recuperável.',
    });
  }
  if (!ehNaoOnerosaCpc16 && isValDec.gt(0)) {
    pushInc({
      codigoTributo: 'IS_XML',
      rotulo: 'Imposto Seletivo (NF-e)',
      valor: isValDec.toNumber(),
      embutidoNoVProd: false,
      classificacao: 'CUSTO_CMV',
      impactoNoCmv: isValDec.toNumber(),
      fundamentoLegal: 'LC nº 214/2025 / CPC 16 (R1), Item 11 — Imposto Seletivo não recuperável.',
    });
  }
  if (icmsStEntradaArt11Dec.gt(0)) {
    pushInc({
      codigoTributo: 'ICMS_ST_ENTRADA_ART11',
      rotulo: 'ICMS-ST na Entrada (Art. 11 Anexo IX)',
      valor: icmsStEntradaArt11Dec.toNumber(),
      embutidoNoVProd: false,
      classificacao: icmsStInsumoRecuperavel ? 'RECUPERAVEL' : 'CUSTO_CMV',
      impactoNoCmv: icmsStInsumoRecuperavel ? 0 : icmsStEntradaArt11Dec.toNumber(),
      fundamentoLegal: icmsStInsumoRecuperavel
        ? 'RICMS/PR, Art. 25, § 11 — ICMS-ST sobre insumo industrial recuperável no Regime Normal.'
        : 'RICMS/PR Anexo IX, Art. 11 / CPC 16 (R1), Item 11 — ICMS-ST devido na entrada, não recuperável.',
    });
  }
  if (complementoStEntradaDec.gt(0)) {
    pushInc({
      codigoTributo: 'ICMS_ST_COMPLEMENTO_ORIGEM',
      rotulo: 'Complemento ICMS-ST (Retenção a Menor na Origem)',
      valor: complementoStEntradaDec.toNumber(),
      embutidoNoVProd: false,
      classificacao: icmsStInsumoRecuperavel ? 'RECUPERAVEL' : 'CUSTO_CMV',
      impactoNoCmv: icmsStInsumoRecuperavel ? 0 : complementoStEntradaDec.toNumber(),
      fundamentoLegal: icmsStInsumoRecuperavel
        ? 'RICMS/PR, Art. 25, § 11 — complemento de ICMS-ST sobre insumo industrial recuperável.'
        : 'RICMS/PR Anexo IX, Art. 11 c/c Lei PR nº 11.580/1996, Art. 21 e CPC 16 (R1), Item 11.',
    });
  }
  if (antecipacaoArt16Dec.gt(0)) {
    pushInc({
      codigoTributo: 'ANTECIPACAO_ART16',
      rotulo: 'Antecipação Tributária 4% (Art. 16)',
      valor: antecipacaoArt16Dec.toNumber(),
      embutidoNoVProd: false,
      classificacao: antecipacaoRecuperavel ? 'RECUPERAVEL' : 'CUSTO_CMV',
      impactoNoCmv: antecipacaoRecuperavel ? 0 : antecipacaoArt16Dec.toNumber(),
      fundamentoLegal: antecipacaoRecuperavel
        ? 'RICMS/PR, Art. 16, §§ 2º e 3º — débito e crédito simultâneos na EFD (fora do CMV).'
        : 'RICMS/PR, Art. 16, §§ 4º e 5º / CPC 16 (R1), Item 11 — custo definitivo no Simples Nacional.',
    });
  }
  if (difalNaoRecupDec.gt(0)) {
    pushInc({
      codigoTributo: 'DIFAL_BASE_DUPLA',
      rotulo: 'DIFAL Base Dupla (Uso/Consumo ou Ativo)',
      valor: difalNaoRecupDec.toNumber(),
      embutidoNoVProd: false,
      classificacao: difalCiapRecuperavel ? 'CIAP_1_48' : 'CUSTO_CMV',
      impactoNoCmv: difalCiapRecuperavel ? 0 : difalNaoRecupDec.toNumber(),
      fundamentoLegal: difalCiapRecuperavel
        ? 'LC nº 87/1996, Art. 20, § 5º / Bloco G PR020021 — crédito CIAP em 1/48 avos.'
        : 'RICMS/PR, Art. 8º, § 12 / CPC 16 (R1), Item 11 — DIFAL não recuperável.',
    });
  }
  if (fecopEntradaDec.gt(0)) {
    pushInc({
      codigoTributo: 'FECOP_ENTRADA',
      rotulo: 'FECOP 2% na Entrada (Anexo XII)',
      valor: fecopEntradaDec.toNumber(),
      embutidoNoVProd: false,
      classificacao: 'CUSTO_CMV',
      impactoNoCmv: fecopEntradaDec.toNumber(),
      fundamentoLegal: 'Lei PR nº 11.580/1996, Art. 14-A e Anexo XII / CPC 16 (R1), Item 11.',
    });
  }

  // --- IBS / CBS (LC 214/2025 & OT CFC 01/2026) ---
  const vIbsBrutoDec = dec2(t.vIBS ?? t.vIbs ?? 0);
  const vCbsBrutoDec = dec2(t.vCBS ?? t.vCbs ?? 0);
  if (!ehNaoOnerosaCpc16 && vIbsBrutoDec.gt(0)) {
    const neutro = is2026Neutro || isEmitenteSnOuMei;
    const embutido = Boolean(params.vprodIncluiIbsCbs);
    const impIbs = neutro
      ? 0
      : embutido
      ? credIbsDec.negated().toNumber()
      : ibsPorForaDec.minus(credIbsDec).toDecimalPlaces(2).toNumber();
    pushInc({
      codigoTributo: 'IBS_XML',
      rotulo: 'IBS (NF-e)',
      valor: vIbsBrutoDec.toNumber(),
      embutidoNoVProd: embutido,
      classificacao: neutro ? 'NEUTRO_2026' : impIbs <= 0 && credIbsDec.gt(0) ? 'RECUPERAVEL' : 'CUSTO_CMV',
      impactoNoCmv: impIbs,
      fundamentoLegal: neutro
        ? 'OT CFC 01/2026 / LC nº 214/2025 — valor informativo de teste em 2026, neutro no CMV.'
        : 'LC nº 214/2025, Art. 47 / NT 2026.008 — impacto líquido de IBS no CMV.',
    });
  }
  if (!ehNaoOnerosaCpc16 && vCbsBrutoDec.gt(0)) {
    const neutro = is2026Neutro || isEmitenteSnOuMei;
    const embutido = Boolean(params.vprodIncluiIbsCbs);
    const impCbs = neutro
      ? 0
      : embutido
      ? credCbsDec.negated().toNumber()
      : cbsPorForaDec.minus(credCbsDec).toDecimalPlaces(2).toNumber();
    pushInc({
      codigoTributo: 'CBS_XML',
      rotulo: 'CBS (NF-e)',
      valor: vCbsBrutoDec.toNumber(),
      embutidoNoVProd: embutido,
      classificacao: neutro ? 'NEUTRO_2026' : impCbs <= 0 && credCbsDec.gt(0) ? 'RECUPERAVEL' : 'CUSTO_CMV',
      impactoNoCmv: impCbs,
      fundamentoLegal: neutro
        ? 'OT CFC 01/2026 / LC nº 214/2025 — valor informativo de teste em 2026, neutro no CMV.'
        : 'LC nº 214/2025, Art. 47 / NT 2026.008 — impacto líquido de CBS no CMV.',
    });
  }

  const vBcStRetRaw = Number(t.vBCSTRet ?? item.vBCSTRet ?? 0);
  const vIcmsSubstitutoRaw = Number(t.vICMSSubstituto ?? item.vICMSSubstituto ?? 0);
  const vIcmsStRetRaw = Number(t.vICMSSTRet ?? item.vICMSSTRet ?? 0);
  const pStRetRaw = Number(t.pST ?? item.pST ?? 0);
  const vBcStRetInfo = Number.isFinite(vBcStRetRaw) && vBcStRetRaw > 0 ? dec2(vBcStRetRaw).toNumber() : undefined;
  const vIcmsSubstitutoInfo =
    Number.isFinite(vIcmsSubstitutoRaw) && vIcmsSubstitutoRaw > 0 ? dec2(vIcmsSubstitutoRaw).toNumber() : undefined;
  const vIcmsStRetInfo =
    Number.isFinite(vIcmsStRetRaw) && vIcmsStRetRaw > 0 ? dec2(vIcmsStRetRaw).toNumber() : undefined;
  const pStRetInfo =
    Number.isFinite(pStRetRaw) && pStRetRaw > 0
      ? new DecimalHalfEven(pStRetRaw).toDecimalPlaces(2).toNumber()
      : undefined;

  return {
    index: item.index,
    cProd: item.cProd,
    xProd: item.xProd,
    ncm: item.ncm,
    cest: item.cest,
    quantidade: q,
    unidade: item.uCom || 'UN',
    valorBruto: vProd,
    descontoIncondicional: vDesc,
    freteSeguroOutros: ehNaoOnerosaCpc16 ? freteFobBonificacaoDec.toNumber() : frete,
    tributosNaoRecuperaveis: {
      ipi: ehNaoOnerosaCpc16 ? 0 : ipiNaoRecuperavel,
      icmsSt: icmsStEfetivoNaoRecupDec.toNumber(),
      ...(icmsStEntradaArt11Dec.gt(0) || complementoStEntradaDec.gt(0)
        ? {
            icmsStRetidoNfe: icmsStRetidoNfeDec.toNumber(),
            ...(icmsStEntradaArt11Dec.gt(0) ? { icmsStEntradaArt11: icmsStEntradaArt11Dec.toNumber() } : {}),
            ...(complementoStEntradaDec.gt(0) ? { icmsStComplementoOrigem: complementoStEntradaDec.toNumber() } : {}),
          }
        : {}),
      ...(antecipacaoNaoRecupDec.gt(0) ? { antecipacaoArt16: antecipacaoNaoRecupDec.toNumber() } : {}),
      fcpSt,
      ...(fecopEntradaDec.gt(0) ? { fecopEntrada: fecopEntradaDec.toNumber() } : {}),
      ii: ehNaoOnerosaCpc16 ? 0 : ii,
      impostoSeletivo: ehNaoOnerosaCpc16 ? 0 : isVal,
      difal: difalEfetivoNaoRecupDec.toNumber(),
      ibsCbsPorForaNaoRecuperavel: ehNaoOnerosaCpc16 ? 0 : ibsCbsPorForaNaoRecup,
      tributosNaoAproveitados: tribNaoAprov,
      total: totalTribNaoRecup,
    },
    impostosRecuperaveis: {
      creditoIcms: ehNaoOnerosaCpc16 ? 0 : credIcms,
      creditoPisCofins: ehNaoOnerosaCpc16 ? 0 : credPisCofins,
      creditoIpi: ehNaoOnerosaCpc16 ? 0 : credIpi,
      ...(credAntecipacaoArt16Dec.gt(0) ? { creditoAntecipacaoArt16: credAntecipacaoArt16Dec.toNumber() } : {}),
      ...(credDifalCiapDec.gt(0) ? { creditoDifalCiap: credDifalCiapDec.toNumber() } : {}),
      ...(credIcmsStInsumoDec.gt(0) ? { creditoIcmsStInsumo: credIcmsStInsumoDec.toNumber() } : {}),
      creditoCbs: ehNaoOnerosaCpc16 ? 0 : credCbs,
      creditoIbs: ehNaoOnerosaCpc16 ? 0 : credIbs,
      total: totalImpostosRecup,
    },
    incidenciasTributarias,
    ...(ciapInformativoCusto ? { ciapInformativo: ciapInformativoCusto } : {}),
    custoTotalReal,
    custoUnitarioReal,
    custoUnitarioPrecisao4,
    ...(vBcStRetInfo !== undefined ? { vBcStRet: vBcStRetInfo } : {}),
    ...(vIcmsSubstitutoInfo !== undefined ? { vIcmsSubstituto: vIcmsSubstitutoInfo } : {}),
    ...(vIcmsStRetInfo !== undefined ? { vIcmsStRet: vIcmsStRetInfo } : {}),
    ...(pStRetInfo !== undefined ? { pStRet: pStRetInfo } : {}),
    tributosPorDentroSemCreditoInformativo,
    ...(creditoAApropriarArt47 > 0 ? { creditoAApropriarArt47 } : {}),
    ...(alertasFiscais.length > 0 ? { alertasFiscais } : {}),
    glosado,
    motivoGlosa,
    fundamentacaoLegal: fundLegal,
  };
}

/**
 * Consolida o cálculo do CPC 16 para todos os itens fornecidos
 */
export function consolidarCustosEntradaCPC16(
  itens: ExtractedItem[],
  params: ParametrosCalculoCustoItem
): RelatorioCustoEntradaConsolidado {
  const itensCalculados = itens.map((it) => calcularCustoItemCPC16(it, params));

  const valorTotalBruto = somarNum(itensCalculados.map((it) => it.valorBruto));
  const descontosTotais = somarNum(itensCalculados.map((it) => it.descontoIncondicional));
  const freteSeguroTotais = somarNum(itensCalculados.map((it) => it.freteSeguroOutros));
  const tributosNaoRecuperaveisTotais = somarNum(
    itensCalculados.map((it) => it.tributosNaoRecuperaveis.total)
  );
  const impostosRecuperaveisTotais = somarNum(
    itensCalculados.map((it) => it.impostosRecuperaveis.total)
  );
  const custoTotalRealConsolidado = somarNum(
    itensCalculados.map((it) => it.custoTotalReal)
  );
  const totalBcStRetXml = somarNum(itensCalculados.map((it) => it.vBcStRet ?? 0));
  const totalIcmsSubstitutoXml = somarNum(itensCalculados.map((it) => it.vIcmsSubstituto ?? 0));
  const totalIcmsStRetXml = somarNum(itensCalculados.map((it) => it.vIcmsStRet ?? 0));

  // Consolidação da matriz de incidências por classificação e por tributo
  let totalRecupDec = dec2(0);
  let totalCustoCmvDec = dec2(0);
  let totalCiapDec = dec2(0);
  let totalNeutroDec = dec2(0);
  let totalImpactoDec = dec2(0);
  let totalEmbutidoDec = dec2(0);
  let totalPorForaDec = dec2(0);
  const porTributoAcc = new Map<
    string,
    {
      valor: InstanceType<typeof DecimalHalfEven>;
      impactoNoCmv: InstanceType<typeof DecimalHalfEven>;
      recuperavel: InstanceType<typeof DecimalHalfEven>;
      custoCmv: InstanceType<typeof DecimalHalfEven>;
      ciap: InstanceType<typeof DecimalHalfEven>;
      neutro: InstanceType<typeof DecimalHalfEven>;
    }
  >();

  for (const it of itensCalculados) {
    for (const inc of it.incidenciasTributarias || []) {
      const valDec = dec2(inc.valor);
      const impDec = dec2(inc.impactoNoCmv);
      totalImpactoDec = totalImpactoDec.plus(impDec);
      if (inc.embutidoNoVProd) totalEmbutidoDec = totalEmbutidoDec.plus(valDec);
      else totalPorForaDec = totalPorForaDec.plus(valDec);

      let entry = porTributoAcc.get(inc.codigoTributo);
      if (!entry) {
        entry = {
          valor: dec2(0),
          impactoNoCmv: dec2(0),
          recuperavel: dec2(0),
          custoCmv: dec2(0),
          ciap: dec2(0),
          neutro: dec2(0),
        };
        porTributoAcc.set(inc.codigoTributo, entry);
      }
      entry.valor = entry.valor.plus(valDec);
      entry.impactoNoCmv = entry.impactoNoCmv.plus(impDec);

      if (inc.classificacao === 'RECUPERAVEL') {
        totalRecupDec = totalRecupDec.plus(valDec);
        entry.recuperavel = entry.recuperavel.plus(valDec);
      } else if (inc.classificacao === 'CIAP_1_48') {
        totalCiapDec = totalCiapDec.plus(valDec);
        entry.ciap = entry.ciap.plus(valDec);
      } else if (inc.classificacao === 'NEUTRO_2026') {
        totalNeutroDec = totalNeutroDec.plus(valDec);
        entry.neutro = entry.neutro.plus(valDec);
      } else {
        totalCustoCmvDec = totalCustoCmvDec.plus(valDec);
        entry.custoCmv = entry.custoCmv.plus(valDec);
      }
    }
  }

  const porTributo: ResumoIncidenciasCpc16['porTributo'] = {};
  for (const [k, v] of porTributoAcc.entries()) {
    porTributo[k] = {
      valor: v.valor.toDecimalPlaces(2).toNumber(),
      impactoNoCmv: v.impactoNoCmv.toDecimalPlaces(2).toNumber(),
      recuperavel: v.recuperavel.toDecimalPlaces(2).toNumber(),
      custoCmv: v.custoCmv.toDecimalPlaces(2).toNumber(),
      ciap: v.ciap.toDecimalPlaces(2).toNumber(),
      neutro: v.neutro.toDecimalPlaces(2).toNumber(),
    };
  }

  const resumoIncidencias: ResumoIncidenciasCpc16 = {
    totalRecuperavel: totalRecupDec.toDecimalPlaces(2).toNumber(),
    totalCustoCmv: totalCustoCmvDec.toDecimalPlaces(2).toNumber(),
    totalCiap1_48: totalCiapDec.toDecimalPlaces(2).toNumber(),
    totalNeutro2026: totalNeutroDec.toDecimalPlaces(2).toNumber(),
    totalImpactoLiquidoCmv: totalImpactoDec.toDecimalPlaces(2).toNumber(),
    totalEmbutidoNoVProd: totalEmbutidoDec.toDecimalPlaces(2).toNumber(),
    totalPorFora: totalPorForaDec.toDecimalPlaces(2).toNumber(),
    porTributo,
  };

  return {
    parametros: params,
    totalItens: itens.length,
    valorTotalBruto,
    descontosTotais,
    freteSeguroTotais,
    tributosNaoRecuperaveisTotais,
    impostosRecuperaveisTotais,
    custoTotalRealConsolidado,
    totalBcStRetXml,
    totalIcmsSubstitutoXml,
    totalIcmsStRetXml,
    resumoIncidencias,
    itens: itensCalculados,
  };
}

export interface OpcoesRelatorioCustosHtml {
  standalone?: boolean;
  empresaNome?: string;
  empresaCnpj?: string;
  empresaRegime?: string;
  emitenteNome?: string;
  emitenteCnpj?: string;
  numeroNf?: string;
  serieNf?: string;
  chaveNfe?: string;
  alertasGlobais?: string[];
  contextoTemporal?: Partial<ContextoTemporalRegimeFiscal>;
}

export interface EspelhoCustoItemCpc16 {
  index: number;
  cProd: string;
  xProd: string;
  ncm: string;
  cest?: string;
  quantidade: number;
  unidade: string;
  valorBruto: number;
  descontoIncondicional: number;
  freteSeguroOutros: number;
  tributosNaoRecuperaveisTotal: number;
  fecopEntrada: number;
  fcpSt: number;
  creditosRecuperaveis: {
    icms: number;
    pisCofins: number;
    ipi: number;
    ibs: number;
    cbs: number;
    antecipacaoArt16: number;
    difalCiap: number;
    icmsStInsumo: number;
    total: number;
  };
  cmvTotal: number;
  cmvUnitario: number;
  cmvUnitarioPrecisao4: number;
}

export interface DivergenciaTotalCpc16 {
  campo: string;
  esperado: number;
  informado: number;
  diferenca: number;
  detalhe: string;
}

export interface ResultadoValidacaoTotaisCpc16 {
  coerente: boolean;
  divergencias: DivergenciaTotalCpc16[];
  totaisRecalculados: {
    valorTotalBruto: number;
    descontosTotais: number;
    freteSeguroTotais: number;
    tributosNaoRecuperaveisTotais: number;
    impostosRecuperaveisTotais: number;
    custoTotalRealConsolidado: number;
  };
}

export interface EspelhoCustoConsolidadoCpc16 {
  contextoTemporal?: Partial<ContextoTemporalRegimeFiscal>;
  totais: {
    valorTotalBruto: number;
    descontosTotais: number;
    freteSeguroTotais: number;
    tributosNaoRecuperaveisTotais: number;
    creditosRecuperaveisTotal: number;
    cmvTotal: number;
  };
  validacao: ResultadoValidacaoTotaisCpc16;
  itens: EspelhoCustoItemCpc16[];
}

export function projetarEspelhoCustoItemCpc16(
  item: ComposicaoCustoItemIndividual
): EspelhoCustoItemCpc16 {
  const tr = item.tributosNaoRecuperaveis;
  const cr = item.impostosRecuperaveis;
  const cmvTotal = dec2(item.custoTotalReal).toNumber();
  const qtd = item.quantidade > 0 ? item.quantidade : 1;
  const cmvUnitario = dec2(item.custoUnitarioReal).toNumber();
  const cmvUnitarioPrecisao4 =
    item.custoUnitarioPrecisao4 !== undefined
      ? new DecimalHalfEven(item.custoUnitarioPrecisao4).toDecimalPlaces(4).toNumber()
      : new DecimalHalfEven(cmvTotal).div(qtd).toDecimalPlaces(4).toNumber();

  return {
    index: item.index,
    cProd: item.cProd,
    xProd: item.xProd,
    ncm: item.ncm,
    ...(item.cest ? { cest: item.cest } : {}),
    quantidade: item.quantidade,
    unidade: item.unidade || 'UN',
    valorBruto: dec2(item.valorBruto).toNumber(),
    descontoIncondicional: dec2(item.descontoIncondicional).toNumber(),
    freteSeguroOutros: dec2(item.freteSeguroOutros).toNumber(),
    tributosNaoRecuperaveisTotal: dec2(tr.total).toNumber(),
    fecopEntrada: dec2(tr.fecopEntrada ?? 0).toNumber(),
    fcpSt: dec2(tr.fcpSt ?? 0).toNumber(),
    creditosRecuperaveis: {
      icms: dec2(cr.creditoIcms).toNumber(),
      pisCofins: dec2(cr.creditoPisCofins).toNumber(),
      ipi: dec2(cr.creditoIpi ?? 0).toNumber(),
      ibs: dec2(cr.creditoIbs).toNumber(),
      cbs: dec2(cr.creditoCbs).toNumber(),
      antecipacaoArt16: dec2(cr.creditoAntecipacaoArt16 ?? 0).toNumber(),
      difalCiap: dec2(cr.creditoDifalCiap ?? 0).toNumber(),
      icmsStInsumo: dec2(cr.creditoIcmsStInsumo ?? 0).toNumber(),
      total: dec2(cr.total).toNumber(),
    },
    cmvTotal,
    cmvUnitario,
    cmvUnitarioPrecisao4,
  };
}

export function validarCoerenciaTotaisCpc16(
  rel: Pick<RelatorioCustoEntradaConsolidado, 'itens'> &
    Partial<
      Pick<
        RelatorioCustoEntradaConsolidado,
        | 'valorTotalBruto'
        | 'descontosTotais'
        | 'freteSeguroTotais'
        | 'tributosNaoRecuperaveisTotais'
        | 'impostosRecuperaveisTotais'
        | 'custoTotalRealConsolidado'
      >
    >,
  opcoes?: { toleranciaCentavos?: number }
): ResultadoValidacaoTotaisCpc16 {
  const tolerancia = new DecimalHalfEven(
    Math.max(0, opcoes?.toleranciaCentavos ?? 0)
  ).div(100);
  const itens = Array.isArray(rel.itens) ? rel.itens : [];

  const recalc = {
    valorTotalBruto: somarNum(itens.map((it) => it.valorBruto ?? 0)),
    descontosTotais: somarNum(itens.map((it) => it.descontoIncondicional ?? 0)),
    freteSeguroTotais: somarNum(itens.map((it) => it.freteSeguroOutros ?? 0)),
    tributosNaoRecuperaveisTotais: somarNum(
      itens.map((it) => it.tributosNaoRecuperaveis?.total ?? 0)
    ),
    impostosRecuperaveisTotais: somarNum(
      itens.map((it) => it.impostosRecuperaveis?.total ?? 0)
    ),
    custoTotalRealConsolidado: somarNum(itens.map((it) => it.custoTotalReal ?? 0)),
  };

  const divergencias: DivergenciaTotalCpc16[] = [];
  const checar = (campo: keyof typeof recalc, informadoRaw: number | undefined) => {
    if (informadoRaw === undefined || !Number.isFinite(informadoRaw)) return;
    const espDec = dec2(recalc[campo]);
    const infDec = dec2(informadoRaw);
    const diffDec = infDec.minus(espDec);
    if (diffDec.abs().gt(tolerancia)) {
      divergencias.push({
        campo,
        esperado: espDec.toNumber(),
        informado: infDec.toNumber(),
        diferenca: diffDec.toDecimalPlaces(2).toNumber(),
        detalhe: `Divergência em ${campo}: informado R$ ${infDec.toFixed(2)} ≠ recalculado R$ ${espDec.toFixed(2)} (Δ R$ ${diffDec.toFixed(2)}).`,
      });
    }
  };

  checar('valorTotalBruto', rel.valorTotalBruto);
  checar('descontosTotais', rel.descontosTotais);
  checar('freteSeguroTotais', rel.freteSeguroTotais);
  checar('tributosNaoRecuperaveisTotais', rel.tributosNaoRecuperaveisTotais);
  checar('impostosRecuperaveisTotais', rel.impostosRecuperaveisTotais);
  checar('custoTotalRealConsolidado', rel.custoTotalRealConsolidado);

  return {
    coerente: divergencias.length === 0,
    divergencias,
    totaisRecalculados: recalc,
  };
}

export interface ItemCpc16GenericoValidacao {
  cmvTotal?: number | null;
  custoTotalReal?: number | null;
  cmvLiquidoTotal?: number | null;
  creditosRecuperaveisTotal?: number | null;
  impostosRecuperaveisTotal?: number | null;
  tributosNaoRecuperaveisTotal?: number | null;
}

export interface TotaisCpc16GenericosInformados {
  cmvLiquidoTotal?: number | null;
  custoTotalRealConsolidado?: number | null;
  creditosRecuperaveisTotal?: number | null;
  impostosRecuperaveisTotais?: number | null;
  tributosNaoRecuperaveisTotais?: number | null;
}

/**
 * Validação agnóstica de totais CPC 16 para payloads JSON externos (ex.: /api/auditoria-relatorio).
 */
export function validarCoerenciaTotaisCpc16Generico(params: {
  itens: ItemCpc16GenericoValidacao[];
  totaisInformados?: TotaisCpc16GenericosInformados | null;
  toleranciaCentavos?: number;
}): ResultadoValidacaoTotaisCpc16 {
  const tolerancia = new DecimalHalfEven(
    Math.max(0, params.toleranciaCentavos ?? 0)
  ).div(100);
  const itens = Array.isArray(params.itens) ? params.itens : [];
  const totais = params.totaisInformados || {};

  const cmvRecalc = somarNum(
    itens.map((it) => it.cmvTotal ?? it.custoTotalReal ?? it.cmvLiquidoTotal ?? 0)
  );
  const credRecalc = somarNum(
    itens.map((it) => it.creditosRecuperaveisTotal ?? it.impostosRecuperaveisTotal ?? 0)
  );
  const tribNaoRecupRecalc = somarNum(
    itens.map((it) => it.tributosNaoRecuperaveisTotal ?? 0)
  );

  const divergencias: DivergenciaTotalCpc16[] = [];
  const checar = (campo: string, esperado: number, informadoRaw: number | null | undefined) => {
    if (informadoRaw === undefined || informadoRaw === null) return;
    const infNum = Number(informadoRaw);
    if (!Number.isFinite(infNum)) return;
    const espDec = dec2(esperado);
    const infDec = dec2(infNum);
    const diffDec = infDec.minus(espDec);
    if (diffDec.abs().gt(tolerancia)) {
      divergencias.push({
        campo,
        esperado: espDec.toNumber(),
        informado: infDec.toNumber(),
        diferenca: diffDec.toDecimalPlaces(2).toNumber(),
        detalhe: `Divergência CPC 16 em ${campo}: informado R$ ${infDec.toFixed(2)} ≠ soma dos itens R$ ${espDec.toFixed(2)} (Δ R$ ${diffDec.toFixed(2)}).`,
      });
    }
  };

  checar('cmvLiquidoTotal', cmvRecalc, totais.cmvLiquidoTotal);
  checar('custoTotalRealConsolidado', cmvRecalc, totais.custoTotalRealConsolidado);
  checar('creditosRecuperaveisTotal', credRecalc, totais.creditosRecuperaveisTotal);
  checar('impostosRecuperaveisTotais', credRecalc, totais.impostosRecuperaveisTotais);
  checar('tributosNaoRecuperaveisTotais', tribNaoRecupRecalc, totais.tributosNaoRecuperaveisTotais);

  return {
    coerente: divergencias.length === 0,
    divergencias,
    totaisRecalculados: {
      valorTotalBruto: 0,
      descontosTotais: 0,
      freteSeguroTotais: 0,
      tributosNaoRecuperaveisTotais: tribNaoRecupRecalc,
      impostosRecuperaveisTotais: credRecalc,
      custoTotalRealConsolidado: cmvRecalc,
    },
  };
}

export function projetarEspelhoCustoConsolidadoCpc16(
  rel: RelatorioCustoEntradaConsolidado,
  contextoTemporal?: Partial<ContextoTemporalRegimeFiscal>
): EspelhoCustoConsolidadoCpc16 {
  const validacao = validarCoerenciaTotaisCpc16(rel);
  const itens = rel.itens.map(projetarEspelhoCustoItemCpc16);
  return {
    ...(contextoTemporal ? { contextoTemporal } : {}),
    totais: {
      valorTotalBruto: validacao.totaisRecalculados.valorTotalBruto,
      descontosTotais: validacao.totaisRecalculados.descontosTotais,
      freteSeguroTotais: validacao.totaisRecalculados.freteSeguroTotais,
      tributosNaoRecuperaveisTotais:
        validacao.totaisRecalculados.tributosNaoRecuperaveisTotais,
      creditosRecuperaveisTotal:
        validacao.totaisRecalculados.impostosRecuperaveisTotais,
      cmvTotal: validacao.totaisRecalculados.custoTotalRealConsolidado,
    },
    validacao,
    itens,
  };
}

function resumirAlertasEntradaCustosHtml(
  rel: RelatorioCustoEntradaConsolidado,
  alertasGlobaisExtras?: string[]
): string[] {
  const globais = Array.from(
    new Set([
      ...(rel.metadadosDocumento?.alertasGlobais || []),
      ...(alertasGlobaisExtras || []),
    ].map((a) => String(a || '').trim()).filter(Boolean))
  );

  const grupos = new Map<string, { exemplo: string; indices: number[] }>();
  for (const it of rel.itens) {
    for (const raw of it.alertasFiscais || []) {
      const txt = String(raw || '').trim();
      if (!txt) continue;
      const m = txt.match(/^([A-Z0-9_]+)\s*:/);
      const chave = m ? m[1] : txt;
      const atual = grupos.get(chave);
      if (atual) {
        if (!atual.indices.includes(it.index)) atual.indices.push(it.index);
      } else {
        grupos.set(chave, { exemplo: txt, indices: [it.index] });
      }
    }
  }

  const linhas: string[] = [...globais];
  for (const [, info] of grupos.entries()) {
    if (info.indices.length > 1) {
      const amostra = info.indices.slice(0, 8).map((n) => `#${n}`).join(', ');
      const suf = info.indices.length > 8 ? ` (+${info.indices.length - 8})` : '';
      linhas.push(`[${info.indices.length} item(ns): ${amostra}${suf}] ${info.exemplo}`);
    } else {
      linhas.push(`[Item #${info.indices[0]}] ${info.exemplo}`);
    }
  }
  return linhas;
}

/**
 * Gera relatório HTML de composição de custos segundo o CPC 16 (Modo Resumido ou Detalhado).
 * Por padrão retorna um fragmento encapsulado (.rel-custos-root) seguro para dangerouslySetInnerHTML;
 * quando opcoes.standalone === true (ou via gerarRelatorioCustosDocumentoHtml), retorna documento completo com CSP.
 */
export function gerarRelatorioCustosHtml(
  rel: RelatorioCustoEntradaConsolidado,
  modo: 'resumido' | 'detalhado' = 'resumido',
  opcoes?: OpcoesRelatorioCustosHtml
): string {
  const agora = new Date().toLocaleString('pt-BR');
  const fmtBrl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const modoLabel = modo === 'detalhado' ? 'Visão Detalhada com Citação Legal' : 'Visão Resumida (Tabela de Custos)';
  const meta = rel.metadadosDocumento;
  const destNome = opcoes?.empresaNome || meta?.destinatarioNome;
  const destCnpj = opcoes?.empresaCnpj || meta?.destinatarioCnpj;
  const emitNome = opcoes?.emitenteNome || meta?.emitenteNome;
  const emitCnpj = opcoes?.emitenteCnpj || meta?.emitenteCnpj;
  const numeroNf = opcoes?.numeroNf || meta?.numeroNf;
  const serieNf = opcoes?.serieNf || meta?.serieNf;
  const chaveNfe = opcoes?.chaveNfe || meta?.chaveNfe;
  const docRef = numeroNf
    ? `NF-e ${numeroNf}${serieNf ? `/Série ${serieNf}` : ''} · ${rel.totalItens} item(ns)`
    : `${rel.totalItens} item(ns)`;

  const headerBruto = renderHeaderPortela({
    titulo: 'Relatório de Custo Real de Entrada — Item 11 do CPC 16 (R1)',
    subtitulo: modoLabel,
    dataHora: agora,
    documentoRef: docRef,
    empresaNome: destNome,
    empresaCnpj: destCnpj,
    empresaRegime: opcoes?.empresaRegime || rel.parametros.regime.toUpperCase(),
    contextoTemporal: opcoes?.contextoTemporal,
  });

  const extrasHeader: string[] = [];
  if (emitNome) extrasHeader.push(`<strong>Emitente:</strong> ${esc(emitNome)}`);
  if (emitCnpj) extrasHeader.push(`<strong>CNPJ Emitente:</strong> ${esc(emitCnpj)}`);
  if (numeroNf) {
    extrasHeader.push(
      `<strong>NF-e:</strong> ${esc(numeroNf)}${serieNf ? ` (Série ${esc(serieNf)})` : ''}`
    );
  }
  if (chaveNfe) extrasHeader.push(`<strong>Chave:</strong> <span class="mono">${esc(chaveNfe)}</span>`);

  let headerHtml = headerBruto;
  if (extrasHeader.length > 0) {
    if (headerBruto.includes('<div class="rel-header__empresa">')) {
      const idxEndHeader = headerBruto.lastIndexOf('</header>');
      const idxEmpresaClose = headerBruto.lastIndexOf('</div>', idxEndHeader);
      if (idxEmpresaClose > 0) {
        headerHtml =
          headerBruto.slice(0, idxEmpresaClose) +
          ` &nbsp;|&nbsp; ${extrasHeader.join(' &nbsp;|&nbsp; ')}` +
          headerBruto.slice(idxEmpresaClose);
      }
    } else {
      const idxEndHeader = headerBruto.lastIndexOf('</header>');
      if (idxEndHeader > 0) {
        headerHtml =
          headerBruto.slice(0, idxEndHeader) +
          `<div class="rel-header__empresa">${extrasHeader.join(' &nbsp;|&nbsp; ')}</div>\n` +
          headerBruto.slice(idxEndHeader);
      }
    }
  }

  const footerHtml = renderFooterPortela({
    versao: PORTELA_VERSION,
    notaLegal: 'Apuração de custo real de aquisição elaborada conforme Item 11 do CPC 16 (R1) / NBC TG 16 (R2) e legislação tributária vigente.',
  });

  const alertasConsolidados = resumirAlertasEntradaCustosHtml(rel, opcoes?.alertasGlobais);
  const alertasHtml =
    alertasConsolidados.length > 0
      ? `
    <section class="rel-custos-alertas" aria-label="Alertas fiscais de entrada" style="background: #fffbeb; border: 1px solid #fcd34d; border-left: 4px solid #d97706; border-radius: 6px; padding: 10px 14px; margin-bottom: 18px;">
      <div style="font-size: 12px; font-weight: 700; color: #92400e; margin-bottom: 6px;">
        ⚠️ Alertas Fiscais de Entrada (${alertasConsolidados.length})
      </div>
      <ul style="margin: 0; padding-left: 18px; font-size: 11px; color: #78350f; line-height: 1.45;">
        ${alertasConsolidados.map((al) => `<li>${esc(al)}</li>`).join('')}
      </ul>
    </section>`
      : '';

  const linhasTabela = rel.itens
    .map((it) => {
      const unidadeExib = String(it.unidade || '').trim() || 'un';
      const fundHtml =
        modo === 'detalhado'
          ? `
          <tr style="background-color: #f8fafc;">
            <td colspan="9" style="padding: 10px 16px; font-size: 11px; border-bottom: 1.5px solid #cbd5e1;">
              <strong style="color: #3A4A1E; display: block; margin-bottom: 4px;">⚖️ Fundamentação Legal CPC 16 (R1) / Legislação Tributária:</strong>
              ${it.fundamentacaoLegal
                .map(
                  (f) =>
                    `<div style="margin-bottom: 3px;">• <b>${esc(f.norma)} (${esc(f.artigo)}):</b> ${esc(f.explicacao)}</div>`
                )
                .join('')}
              ${it.motivoGlosa ? `<div style="color: #b91c1c; margin-top: 4px;">⚠️ <b>Glosa:</b> ${esc(it.motivoGlosa)}</div>` : ''}
            </td>
          </tr>`
          : '';

      return `
        <tr style="border-bottom: 1px solid #e2e8f0; font-size: 12px;">
          <td style="padding: 8px 10px; font-weight: 600;">${esc(String(it.index))}</td>
          <td style="padding: 8px 10px;">
            <div style="font-weight: 600; color: #0f172a;">${esc(it.xProd)}</div>
            <div style="font-size: 10.5px; color: #64748b; font-family: monospace;">Cód: ${esc(it.cProd)} | NCM: ${esc(it.ncm)}</div>
          </td>
          <td style="padding: 8px 10px; text-align: right; font-variant-numeric: tabular-nums;">${it.quantidade} ${esc(unidadeExib)}</td>
          <td style="padding: 8px 10px; text-align: right; font-variant-numeric: tabular-nums;">${fmtBrl(it.valorBruto)}</td>
          <td style="padding: 8px 10px; text-align: right; color: #047857; font-variant-numeric: tabular-nums;">- ${fmtBrl(it.descontoIncondicional)}</td>
          <td style="padding: 8px 10px; text-align: right; font-variant-numeric: tabular-nums;">+ ${fmtBrl(it.freteSeguroOutros)}</td>
          <td style="padding: 8px 10px; text-align: right; color: #b91c1c; font-variant-numeric: tabular-nums;">
            <div>+ ${fmtBrl(it.tributosNaoRecuperaveis.total)}</div>
            ${
              (it.tributosNaoRecuperaveis.icmsStEntradaArt11 ?? 0) > 0
                ? `<div style="font-size: 10px; color: #9a3412;">(ST Ent.: +${fmtBrl(it.tributosNaoRecuperaveis.icmsStEntradaArt11!)})</div>`
                : ''
            }
          </td>
          <td style="padding: 8px 10px; text-align: right; color: #1d4ed8; font-variant-numeric: tabular-nums;">- ${fmtBrl(it.impostosRecuperaveis.total)}</td>
          <td style="padding: 8px 10px; text-align: right; font-weight: 700; background: #f0fdf4; color: #166534; font-variant-numeric: tabular-nums;">
            <div>${fmtBrl(it.custoTotalReal)}</div>
            <div style="font-size: 10px; color: #15803d;">(${fmtBrl(it.custoUnitarioReal)}/${esc(unidadeExib)})</div>
          </td>
        </tr>
        ${fundHtml}
      `;
    })
    .join('');

  const itensStAnterior = rel.itens.filter(
    (it) => (it.vBcStRet ?? 0) > 0 || (it.vIcmsSubstituto ?? 0) > 0 || (it.vIcmsStRet ?? 0) > 0
  );
  const stAnteriorHtml =
    itensStAnterior.length > 0
      ? (() => {
          const fmtPct2 = (v?: number) =>
            v !== undefined && Number.isFinite(v) && v > 0
              ? `${v.toFixed(2).replace('.', ',')}%`
              : '—';
          const totBcStRet =
            (rel.totalBcStRetXml ?? 0) > 0
              ? rel.totalBcStRetXml!
              : somarNum(itensStAnterior.map((it) => it.vBcStRet ?? 0));
          const totIcmsSubst =
            (rel.totalIcmsSubstitutoXml ?? 0) > 0
              ? rel.totalIcmsSubstitutoXml!
              : somarNum(itensStAnterior.map((it) => it.vIcmsSubstituto ?? 0));
          const totIcmsStRet =
            (rel.totalIcmsStRetXml ?? 0) > 0
              ? rel.totalIcmsStRetXml!
              : somarNum(itensStAnterior.map((it) => it.vIcmsStRet ?? 0));
          const linhasSt = itensStAnterior
            .map(
              (it) => `
          <tr style="border-bottom: 1px solid #cbd5e1; font-size: 11.5px;">
            <td style="padding: 7px 10px; font-weight: 600;">${esc(String(it.index))}</td>
            <td style="padding: 7px 10px;">
              <div style="font-weight: 600; color: #0f172a;">${esc(it.xProd)}</div>
              <div style="font-size: 10.5px; color: #475569; font-family: monospace;">Cód: ${esc(it.cProd)} / NCM: ${esc(it.ncm)}</div>
            </td>
            <td style="padding: 7px 10px; text-align: right; font-variant-numeric: tabular-nums;">${fmtBrl(it.vBcStRet ?? 0)}</td>
            <td style="padding: 7px 10px; text-align: right; font-variant-numeric: tabular-nums;">${fmtBrl(it.vIcmsSubstituto ?? 0)}</td>
            <td style="padding: 7px 10px; text-align: right; font-variant-numeric: tabular-nums;">${fmtPct2(it.pStRet)}</td>
            <td style="padding: 7px 10px; text-align: right; font-variant-numeric: tabular-nums;">${fmtBrl(it.vIcmsStRet ?? 0)}</td>
          </tr>`
            )
            .join('');
          return `
    <section class="rel-custos-st-anterior" aria-label="Rastreabilidade Informativa de ST Anterior (XML — CST 60 / ICMS60)" style="margin-top: 20px; border: 1px solid #93c5fd; border-radius: 6px; padding: 14px; background: #f8fafc;">
      <h2 style="margin: 0 0 8px; font-size: 13.5px; color: #1e3a8a;">Rastreabilidade Informativa de ST Anterior (XML — CST 60 / ICMS60)</h2>
      <div role="note" style="background: #eff6ff; border: 1px solid #93c5fd; border-left: 4px solid #1d4ed8; color: #1e3a8a; border-radius: 4px; padding: 8px 12px; margin-bottom: 10px; font-size: 11.5px; font-weight: 600;">
        Informativo para conferência e escrituração/ADRC-ST — NÃO altera o CMV nem integra o Custo Real Consolidado (CPC 16, Item 11).
      </div>
      <table style="width: 100%; border-collapse: collapse; text-align: left; background: #ffffff;">
        <thead>
          <tr style="background: #dbeafe; font-size: 11px; color: #1e3a8a; text-transform: uppercase;">
            <th scope="col" style="padding: 7px 10px;">Item</th>
            <th scope="col" style="padding: 7px 10px;">Produto (cProd / NCM)</th>
            <th scope="col" style="padding: 7px 10px; text-align: right;">vBCSTRet</th>
            <th scope="col" style="padding: 7px 10px; text-align: right;">vICMSSubstituto</th>
            <th scope="col" style="padding: 7px 10px; text-align: right;">pST (%)</th>
            <th scope="col" style="padding: 7px 10px; text-align: right;">vICMSSTRet</th>
          </tr>
        </thead>
        <tbody>
          ${linhasSt}
        </tbody>
        <tfoot>
          <tr style="background: #eff6ff; border-top: 2px solid #93c5fd; font-size: 11.5px; font-weight: 700; color: #1e3a8a;">
            <td colspan="2" style="padding: 8px 10px;">TOTAL INFORMATIVO ST ANTERIOR (${itensStAnterior.length} item(ns))</td>
            <td style="padding: 8px 10px; text-align: right; font-variant-numeric: tabular-nums;">${fmtBrl(totBcStRet)}</td>
            <td style="padding: 8px 10px; text-align: right; font-variant-numeric: tabular-nums;">${fmtBrl(totIcmsSubst)}</td>
            <td style="padding: 8px 10px; text-align: right;">—</td>
            <td style="padding: 8px 10px; text-align: right; font-variant-numeric: tabular-nums;">${fmtBrl(totIcmsStRet)}</td>
          </tr>
        </tfoot>
      </table>
    </section>`;
        })()
      : '';

  const printCss = `@media print {
    body { background: #fff !important; margin: 0 !important; }
    .rel-custos-root { max-width: none !important; padding: 8px !important; border-radius: 0 !important; }
    .rel-custos-alertas, .rel-custos-st-anterior, .rel-custos-root tr { break-inside: avoid; page-break-inside: avoid; }
    .rel-custos-root table { border-collapse: collapse; }
    .rel-custos-root th, .rel-custos-root td { border-color: #94a3b8 !important; }
  }`;
  const scopedStyles = opcoes?.standalone ? '' : `<style>${PORTELA_HEADER_CSS}\n${PORTELA_FOOTER_CSS}\n${printCss}</style>`;

  const fragmentHtml = `
  <div class="rel-custos-root" style="max-width: 1100px; margin: 0 auto; background: #fff; padding: 24px; border-radius: 8px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1e293b;">
    ${scopedStyles}
    ${headerHtml}

    <!-- Cards de Totais -->
    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin-bottom: 18px;">
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #64748b; display: block;">Valor Bruto:</span>
        <strong style="font-size: 13px; color: #1e293b; font-variant-numeric: tabular-nums;">${fmtBrl(rel.valorTotalBruto)}</strong>
      </div>
      <div style="background: #ecfdf5; border: 1px solid #a7f3d0; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #065f46; display: block;">Descontos Incondicionais (-):</span>
        <strong style="font-size: 13px; color: #047857; font-variant-numeric: tabular-nums;">- ${fmtBrl(rel.descontosTotais)}</strong>
      </div>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #64748b; display: block;">Frete / Seguro / Outros:</span>
        <strong style="font-size: 13px; color: #1e293b; font-variant-numeric: tabular-nums;">+ ${fmtBrl(rel.freteSeguroTotais)}</strong>
      </div>
      <div style="background: #fef2f2; border: 1px solid #fecaca; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #991b1b; display: block;">Tributos Não Recuperáveis:</span>
        <strong style="font-size: 13px; color: #b91c1c; font-variant-numeric: tabular-nums;">+ ${fmtBrl(rel.tributosNaoRecuperaveisTotais)}</strong>
      </div>
      <div style="background: #eff6ff; border: 1px solid #bfdbfe; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #1e40af; display: block;">Créditos Fiscais Recuperáveis:</span>
        <strong style="font-size: 13px; color: #1d4ed8; font-variant-numeric: tabular-nums;">- ${fmtBrl(rel.impostosRecuperaveisTotais)}</strong>
      </div>
      <div style="background: #dcfce7; border: 1px solid #86efac; padding: 10px; border-radius: 6px;">
        <span style="font-size: 11px; color: #14532d; display: block; font-weight: 600;">Custo Real Consolidado:</span>
        <strong style="font-size: 14px; color: #166534; font-variant-numeric: tabular-nums;">${fmtBrl(rel.custoTotalRealConsolidado)}</strong>
      </div>
    </div>

    ${alertasHtml}

    <!-- Tabela por Item -->
    <table style="width: 100%; border-collapse: collapse; text-align: left;">
      <thead>
        <tr style="background: #f1f5f9; font-size: 11px; color: #475569; text-transform: uppercase;">
          <th scope="col" style="padding: 8px 10px;">Item</th>
          <th scope="col" style="padding: 8px 10px;">Descrição da Mercadoria</th>
          <th scope="col" style="padding: 8px 10px; text-align: right;">Qtd</th>
          <th scope="col" style="padding: 8px 10px; text-align: right;">vProd</th>
          <th scope="col" style="padding: 8px 10px; text-align: right;">Desc (-)</th>
          <th scope="col" style="padding: 8px 10px; text-align: right;">Frete (+)</th>
          <th scope="col" style="padding: 8px 10px; text-align: right;">Trib Ñ Rec (+)</th>
          <th scope="col" style="padding: 8px 10px; text-align: right;">Créditos (-)</th>
          <th scope="col" style="padding: 8px 10px; text-align: right;">Custo Real</th>
        </tr>
      </thead>
      <tbody>
        ${linhasTabela}
      </tbody>
    </table>

    ${stAnteriorHtml}

    ${footerHtml}
  </div>
  `.trim();

  if (opcoes?.standalone) {
    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
  <title>Relatório de Custo Real de Entrada — Item 11 do CPC 16 (R1)</title>
  <style>
    ${PORTELA_HEADER_CSS}
    ${PORTELA_FOOTER_CSS}
    ${printCss}
    body { margin: 24px; background: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1e293b; }
  </style>
</head>
<body>
  ${fragmentHtml}
</body>
</html>`;
  }

  return fragmentHtml;
}

/**
 * Gera documento HTML completo e autônomo (com CSP) do relatório de custos CPC 16 (R1) para download/exportação.
 */
export function gerarRelatorioCustosDocumentoHtml(
  rel: RelatorioCustoEntradaConsolidado,
  modo: 'resumido' | 'detalhado' = 'resumido',
  opcoes?: Omit<OpcoesRelatorioCustosHtml, 'standalone'>
): string {
  return gerarRelatorioCustosHtml(rel, modo, { ...opcoes, standalone: true });
}

/**
 * Rateia o frete global da NF-e proporcionalmente aos itens pelo critério Hamilton em centavos (DecimalHalfEven).
 * Só utiliza peso bruto se 100% dos itens possuírem pesoBruto > 0 (evita denominador misto kg + R$).
 */
export function ratearFreteItensCPC16<T extends { vProd: number; pesoBruto?: number; vFrete?: number }>(
  itens: T[],
  freteTotal: number,
  criterio: 'valor' | 'peso' = 'valor'
): T[] {
  if (!itens || itens.length === 0 || freteTotal <= 0) {
    return itens;
  }

  const usarPeso = criterio === 'peso' && itens.every((it) => (it.pesoBruto ?? 0) > 0);
  const pesos = itens.map((it) => (usarPeso ? Math.max(0, it.pesoBruto ?? 0) : Math.max(0, it.vProd || 0)));
  const pesosEfetivos = pesos.some((p) => p > 0) ? pesos : itens.map(() => 1);
  const parcelas = ratearProporcionalRfb(pesosEfetivos, freteTotal);

  return itens.map((it, idx) => ({
    ...it,
    vFrete: parcelas[idx] ?? 0,
  }));
}

// Re-exportação de conveniência do motor de CMV Líquido e Custo Aterrissado PR 2026-2027
export {
  calcularCmvLiquidoPR,
  compararFornecedoresCustoAterrissadoPR,
  type EntradaCmvLiquidoPR,
  type ResultadoCmvLiquidoPR,
  type CotacaoFornecedorPR,
  type EntradaComparativoFornecedoresPR,
  type ResultadoComparativoFornecedoresPR,
} from './engine/precificacao-pr-2027';
