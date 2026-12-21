/**
 * Motor de custeio e precificação pós-Reforma Tributária (IBS/CBS/IS/ICMS) — funções puras.
 *
 * Contrato: nenhuma E/S aqui. O chamador injeta `Reforma` (tabelas oficiais) e `MarcoLegal` (rules/marco-legal.json).
 * Percentuais entram e saem em %, valores em R$ por unidade. Arredondamento half-up a cada campo fiscal,
 * como na NF-e. O oráculo numérico é o motor Python (Decimal) — ver tests/precificacao.test.mjs.
 *
 * Suporte completo a 4 regimes tributários:
 *  - simples (DAS unificado com ICMS e IBS/CBS integrados)
 *  - simples_hibrido (DAS reduzido + IBS/CBS apurados no regime regular por fora com crédito B2B)
 *  - presumido (PIS/COFINS cumulativo 3,65% sem crédito de entrada; IRPJ/CSLL presumidos 2,28%)
 *  - real (PIS/COFINS não cumulativo 9,25% com crédito integral de entrada; IRPJ/CSLL sobre LAIR)
 */
import type { ClassTrib, Reforma, Record8 } from './data';
import type { PrecificacaoItemInput } from './extrator-nfe-types';
import type { ItemFiscalAuditado } from './types/item-fiscal-auditado';
import {
  alertasDeStatus,
  aliquotasDoAno,
  citar,
  reducaoDoClassTrib,
  icmsInterestadual,
  icmsInternoUf,
  calcularDasEfetivo,
  irpjCsllPresumidoPct,
  calcularMvaAjustada,
  calcularEstornoProporcionalIcms,
  mapearCfopEntrada,
  detectarReducoesFiscaisPorNcm,
  calcularReducaoConvenioIcms,
  calcularDifalDetalhado,
  calcularDetalhamentoSimplesHibrido,
  obterFcpPorUf,
  type DestinacaoMercadoria,
  type AliquotasAno,
  type MarcoLegal,
  type RegimeTributario,
  type DetalhamentoSimplesHibrido,
} from './marco-legal';
import { determinarCfop, type ParametrosCfopResolver } from './cfop-resolver';
import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from './engine/matriz-icms-pr';
import { consultarMvaStPr } from './engine/tabelas-pr';
import { DecimalHalfEven, r2HalfEven, ratearProporcionalRfb } from './math/decimal-fiscal';
import type { StatusExtincaoDebitoFornecedor } from './fiscal/credito-tributario';
import {
  consultarImpostoSeletivoMp1399,
  type ConsultaImpostoSeletivoMp1399Input,
} from './engine/imposto-seletivo-mp1399';
import { gerarAlertaTravaSimplesHibridoArt41 } from './engine/precificacao-pr-2027';
import { detectarMonofasiaPisCofins } from './fiscal/matriz-tributaria-saida';
import {
  calcularMvaAjustadaInterestadual,
  resolverCestMvaSeguro,
} from './fiscal/cest-mva-resolver';

export type PerfilClienteSaida = 'B2B' | 'B2C';

export const r2 = (x: number): number => r2HalfEven(x);
const pc = (x: number) => x / 100;

export type RegimePisCofins2026 = 'cumulativo' | 'monofasico_st' | 'nao_cumulativo';
export type ModoCredito = 'integral' | 'vp' | 'nenhum';

export type CrtEmitente = 1 | 2 | 3 | 4 | '1' | '2' | '3' | '4' | 'simples_hibrido';

export type ItemPreco = {
  codigo: string;
  descricao: string;
  ncm?: string;
  cest?: string;
  cst?: string;
  cClassTrib?: string;
  cstIcms?: string;
  csosn?: string;
  origemMercadoria?: string;
  crtEmitente?: CrtEmitente;
  modFrete?: '0' | '1' | '2' | '3' | '4' | '9';
  pesoBruto?: number;
  vFreteCteFob?: number;
  vIcmsCteFob?: number;
  cteVinculado?: boolean;
  alertaStFreteFob?: string;
  fcpStEntrada?: number;
  emitenteSnIsentoPr?: boolean;
  percentualEstornoAnexoVI?: number;
  cfopEntradaMapeado?: string;
  dataFatoGerador?: string;
  pRedBC?: number;
  pRedBCST?: number;
  vICMSDeson?: number;
  motDesICMS?: string;
  pMVAST?: number;
  pisCofinsMonofasico?: boolean;
  cstPisCofins?: string;
  temSt?: boolean;
  infAdProd?: string;
  aliquotaCreditoIcmsSimplesPct?: number;
  dispensaEstornoEntrada?: boolean;
  baseReduzidaSaidaPct?: number;
  tipoEstabelecimento?: 'comercio' | 'industria';
  destinacao?: DestinacaoMercadoria;
  ufOrigem?: string;
  ufDestino?: string;
  quantidade: number;
  valorBrutoEntrada: number;
  freteSeguroOutrasEntrada?: number;
  descontoIncondicionalEntrada?: number;
  ipiEntrada?: number;
  isEntrada?: number;
  icmsStEntrada?: number;
  iiEntrada?: number;
  /** totais do LOTE destacados na NF-e de entrada */
  credCbsEntrada?: number;
  credIbsEntrada?: number;
  credIcmsEntrada?: number;
  credPisCofinsEntrada?: number;
  /** % de redução (use `reducaoDoClassTrib` para derivar da tabela oficial) */
  pRedCbs?: number;
  pRedIbs?: number;
  estoqueAbertura?: boolean;
  regimePisCofins2026?: RegimePisCofins2026;
  origem?: 'nacional' | 'importado';
  pisCofinsImportacaoPagoUnit?: number;
  itemAuditado?: ItemFiscalAuditado;
};

export interface AliquotasSugeridas {
  ipiPct: number;
  iiPct: number;
  icmsCompraPct: number;
  icmsVendaPct: number;
  pisCofinsCompraPct: number;
  pisCofinsVendaPct: number;
  cbsPct: number;
  ibsPct: number;
  reducaoIbsCbsPct: number;
  isPct: number;
  dasEfetivoPct: number;
  dasReduzidoHibridoPct: number;
  irpjCsllEfetivoPct: number;
}

export interface SugestaoResultado {
  aliquotasSugeridas: AliquotasSugeridas;
  aliquotasAplicadas: AliquotasSugeridas;
  camposEditados: (keyof AliquotasSugeridas)[];
}

export interface ComposicaoCusto {
  valorProdutoBruto: number;
  descontosIncondicionais: number;
  freteSeguroOutros: number;
  tributosNaoRecuperaveis: {
    ipi: number;
    icmsSt: number;
    icmsStRetidoNfe?: number;
    icmsStEntradaArt11?: number;
    ii: number;
    impostoSeletivo: number;
    tributosEntradaNaoAproveitados: number;
    total: number;
  };
  impostosARecuperar: {
    creditoIcms: number;
    creditoPisCofins: number;
    creditoCbs: number;
    creditoIbs: number;
    totalImpostosRecuperaveis: number;
  };
  custoAquisicaoReal: number;
  custoUnitarioReal: number;
  custoUnitarioPrecisao4?: number;
  tributosPorDentroSemCreditoInformativo?: number;
  creditoAApropriarArt47?: number;
  alertasFiscais?: string[];
  glosado: boolean;
  motivoGlosa?: string;
}

export interface AnaliseVrlEArbitramento {
  valorRealizavelLiquido: number;
  requerProvisaoImpairment: boolean;
  valorProvisaoUnitaria: number;
  custoArbitradoRir2018: number;
}

export interface PontoEquilibrioContabil {
  pecVolume: number;
  pecValor: number;
}

export interface RelatorioMargens {
  regime: RegimeTributario;
  quantidade?: number;
  custoAquisicaoReal: number;
  custoTotalReal?: number;
  custoUnitarioReal?: number;
  tributosNaoRecuperaveisUnit?: number;
  creditosRecuperaveisUnit?: number;
  dasEfetivoAplicadoPct?: number;
  custoEfetivoClienteB2B?: number;
  perfilSaida?: PerfilClienteSaida;
  memoriaCustoRegime?: string;
  precoVendaLiquido: number;
  tributosVendaPorDentro: number;
  ivaDualPorFora: number;
  impostoSeletivoValor?: number;
  outrosAcrescimosNota?: number;
  precoVendaFinalNota: number;
  splitPaymentRetido: number;
  retencaoSplitPadraoBruto?: number;
  retencaoSplitInteligenteLiquido?: number;
  entradaLiquidaContaBruto?: number;
  entradaLiquidaContaInteligente?: number;
  impactoCapitalGiroSplit?: number;
  creditoTransferidoClienteB2B: number;
  creditoB2bPercentualPct?: number;
  creditoB2bFundamentoLegal?: string;
  margemSugeridaPct: number;
  margemSugeridaValor: number;
  despesasVariaveisValor?: number;
  despesasVariaveisPct?: number;
  provisaoIrpjCsll: number;
  margemLiquidaValor: number;
  margemLiquidaPct: number;
  margemContribuicaoUnitaria?: number;
  pontoEquilibrioContabil?: PontoEquilibrioContabil;
  analiseVrlEArbitramento?: AnaliseVrlEArbitramento;
}

export type StatusCreditoClienteB2bSplit =
  | 'APROPRIAVEL_IMEDIATO_ART_27'
  | 'A_APROPRIAR_AGUARDANDO_EXTINCAO_ART_47'
  | 'NAO_APLICAVEL';

export interface EntradaComparativoSplitPayment {
  vNF: number;
  cbsValor: number;
  ibsValor: number;
  regime: RegimeTributario;
  anoApuracao: number;
  quantidade?: number;
}

export interface CenarioSplitPayment {
  splitRetidoBancarioUnit: number;
  valorLiquidoRecebidoNoAtoUnit: number;
  saldoIbsCbsGuiaVencimentoUnit: number;
  splitRetidoBancarioLote: number;
  valorLiquidoRecebidoNoAtoLote: number;
  saldoIbsCbsGuiaVencimentoLote: number;
  statusCreditoClienteB2B: StatusCreditoClienteB2bSplit;
  descricaoCreditoClienteB2B: string;
}

export interface ComparativoSplitPaymentResultado {
  aplicavel: boolean;
  regime: RegimeTributario;
  anoApuracao: number;
  quantidade: number;
  vNFUnit: number;
  vNFLote: number;
  cbsUnit: number;
  ibsUnit: number;
  motivoLegal: string;
  comSplitPayment: CenarioSplitPayment;
  semSplitPayment: CenarioSplitPayment;
  deltaCaixaImediatoUnit: number;
  deltaCaixaImediatoLote: number;
}

export interface ComparativoRegimesResultado {
  regimes: Record<RegimeTributario, RelatorioMargens>;
  melhorMargemLiquida: {
    regime: RegimeTributario;
    margemLiquidaValor: number;
    margemLiquidaPct: number;
  };
  melhorCompetitividadeB2B: {
    regime: RegimeTributario;
    creditoTransferido: number;
    custoEfetivoClienteB2B: number;
  };
  analiseSimplesHibrido?: DetalhamentoSimplesHibrido;
  alertaTravaSaidaSimplesHibrido?: string;
  vedacaoSaidaSimplesHibridoAtiva?: boolean;
}

export type ParamsPreco = {
  ano: number;
  uf?: string;
  regime?: RegimeTributario;
  documentoInidoneo?: boolean;
  destinoItem?: DestinacaoMercadoria | 'revenda';
  rbt12Simples?: number;
  /** substitui o cálculo por ano (testes/cenários) */
  aliquotasOverride?: { cbs: number; ibs: number; icmsFator?: number; nota?: string };
  ibsMunicipalRefPct?: number;
  margemLiquidaPct: number;
  despesasVariaveisPct: number;
  baseDespesas?: 'preco_final' | 'vprodliq';
  custoFixoUnit?: number;
  irpjCsllPct?: number;
  baseIrpjCsll?: 'receita_bruta' | 'vprodliq';
  icmsSaidaPct: number;
  isSaidaPct?: number;
  deducaoLegalBaseIva?: number;
  incluirIvaNaBaseIcms?: boolean;
  aproveitarCreditoIva?: boolean;
  aproveitarCreditoIcms?: boolean;
  vprodIncluiIbsCbs?: boolean;
  estimarIvaEntrada?: boolean;
  modoCreditoEstoque?: ModoCredito;
  mesApropriacao?: number;
  mesVenda?: number;
  taxaDescontoMensalPct?: number;
  overrides?: Partial<AliquotasSugeridas>;
  custosFixosTotaisPeriodo?: number;
  tipoEstabelecimento?: 'comercio' | 'industria';
  destinacao?: DestinacaoMercadoria;
  baseReduzidaSaidaPct?: number;
  pisCofinsMonofasico?: boolean;
  temSt?: boolean;
  operacaoInternaPRB2B?: boolean;
  destinatarioContribuinte?: boolean;
  perfilSaida?: PerfilClienteSaida;
  dispensaEstornoEntrada?: boolean;
  politicaContabilIbsCbs2026?: 'NEUTRO_TESTE' | 'RECONHECER_ATIVO';
  statusExtincaoFornecedor?: StatusExtincaoDebitoFornecedor;
  dataOperacao?: string;
  opcoesIsMp1399?: Omit<ConsultaImpostoSeletivoMp1399Input, 'ncm' | 'dataOperacao'>;
  recebeuRessarcimentoIbsCbsRecente?: boolean;
};

export type Ctx = { reforma: Reforma | null; marco: MarcoLegal };

export type CreditoEstoque = {
  elegivel: boolean;
  motivo: string;
  nominal: number;
  valorPresente: number;
  aplicadoNoCusto: number;
  modo: ModoCredito;
  cronograma: { mesRelJan2027: number; valorUnit: number }[];
};

export type ResultadoDetalhado = {
  item: { codigo: string; descricao: string; ncm?: string; cst?: string; cClassTrib?: string };
  ano: number;
  aliquotasPct: { cbs: number; ibs: number; icms: number; is: number };
  calendario: string;
  entrada: {
    desembolsoUnit: number;
    ivaEstimado: boolean;
    custoAntesCreditoEstoque: number;
    creditoEstoque: CreditoEstoque;
    creditoCbsUnit: number;
    creditoIbsUnit: number;
    creditoIcmsUnit: number;
    custoLiquido: number;
    custoBase: number;
  };
  preco: {
    vProdLiq: number;
    vIS: number;
    vBcIbsCbs: number;
    vCBS: number;
    vIBS: number;
    vBcIcms: number;
    vICMS: number;
    precoFinal: number;
    markupSobreCustoLiquido: number | null;
  };
  resultado: {
    despesasVariaveis: number;
    irpjCsll: number;
    lucroLiquido: number;
    margemRealizadaPct: number;
    margemContribuicaoUnit: number;
    indiceMcPct: number;
    precoPisoLucroZero: number;
    precoPisoContribuicao: number;
    cargaIndiretaPctPreco: number;
  };
  apuracaoCaixa: {
    cbsLiquidoCorrente: number;
    ibsLiquidoCorrente: number;
    icmsLiquido: number;
    cbsEconomicoAposCreditoEstoque: number;
    cbsCaixaNoMesDaVenda: number;
    creditoEstoqueDisponivelNoMes: number;
    retencaoSplitIva: number;
    retencaoSplitPadraoBruto: number;
    retencaoSplitInteligenteLiquido: number;
    entradaLiquidaConta: number;
    entradaLiquidaContaBruto: number;
    entradaLiquidaContaInteligente: number;
    impactoCapitalGiroSplit: number;
  };
  baseLegal: ReturnType<typeof citar>;
  alertas: string[];
  composicaoCusto?: ComposicaoCusto;
  relatorioMargens?: RelatorioMargens;
  comparativoSplitPayment?: ComparativoSplitPaymentResultado;
  cfopVendaDestinatario?: string;
};

export type ResultadoResumido = {
  item: string;
  ano: number;
  custoLiquido: number;
  vProdLiq: number;
  precoFinal: number;
  tributosSaida: { vCBS: number; vIBS: number; vICMS: number; vIS: number };
  lucroLiquido: number;
  margemRealizadaPct: number;
  precoPisoLucroZero: number;
  cbsCaixaMesVenda: number;
  alertas: string[];
};

// ---------------------------------------------------------------------------------------------
// crédito presumido de CBS sobre estoque de abertura (parâmetros em marco-legal.json)
// ---------------------------------------------------------------------------------------------
export function creditoEstoqueAbertura(
  it: ItemPreco,
  p: ParamsPreco,
  custoAquisicaoUnit: number,
  marco: MarcoLegal
): CreditoEstoque {
  const cfg = marco.parametros.credito_estoque;
  const modo = p.modoCreditoEstoque ?? 'integral';
  const vazio = (motivo: string): CreditoEstoque => ({
    elegivel: false,
    motivo,
    nominal: 0,
    valorPresente: 0,
    aplicadoNoCusto: 0,
    modo,
    cronograma: [],
  });
  if (!it.estoqueAbertura) return vazio('item não é estoque de abertura');
  const regime = it.regimePisCofins2026 ?? 'nao_cumulativo';
  if (!cfg.regimes_elegiveis.includes(regime))
    return vazio(cfg.regimes_inelegiveis[regime] || `regime ${regime} sem direito ao crédito presumido`);
  const mesAprop = p.mesApropriacao ?? 1;
  if (mesAprop < 1 || mesAprop > cfg.mes_limite_apropriacao)
    throw new Error(
      `mesApropriacao deve estar entre 1 e ${cfg.mes_limite_apropriacao} (apropriação até junho/${cfg.ano_base}).`
    );
  const importado = it.origem === 'importado';
  const nominal = importado ? it.pisCofinsImportacaoPagoUnit ?? 0 : r2(custoAquisicaoUnit * pc(cfg.aliquota_pct));
  const n = cfg.parcelas,
    parcela = r2(nominal / n),
    t = pc(p.taxaDescontoMensalPct ?? 0);
  const cronograma: CreditoEstoque['cronograma'] = [];
  let vp = 0;
  for (let k = 1; k <= n; k++) {
    const mes = mesAprop + k; // 1ª parcela: período seguinte à apropriação
    const val = k < n ? parcela : r2(nominal - parcela * (n - 1));
    cronograma.push({ mesRelJan2027: mes, valorUnit: val });
    vp += val / Math.pow(1 + t, mes);
  }
  const valorPresente = r2(vp);
  const aplicado = modo === 'integral' ? nominal : modo === 'vp' ? valorPresente : 0;
  return {
    elegivel: true,
    motivo: importado ? 'ok (importado: PIS/COFINS-Importação efetivamente pago)' : 'ok',
    nominal,
    valorPresente,
    aplicadoNoCusto: aplicado,
    modo,
    cronograma,
  };
}

// ---------------------------------------------------------------------------------------------
// núcleo algébrico
// ---------------------------------------------------------------------------------------------
function coef(a: number, s: number, ci: number, ded: number, dentro: boolean) {
  const k = dentro ? ((1 + s) * (1 + ci)) / (1 - a) : (1 + s) * (1 / (1 - a) + ci);
  const m = dentro ? (-ci * ded) / (1 - a) : -ci * ded;
  return { k, m, kr: k - ci * (1 + s), mr: m + ci * ded };
}

function resolveVL(
  custo: number,
  mg: number,
  dv: number,
  ir: number,
  baseDv: string,
  baseIr: string,
  c: ReturnType<typeof coef>
): number {
  const dP = baseDv === 'preco_final' ? dv : 0,
    dL = dv - dP;
  const irR = baseIr === 'receita_bruta' ? ir : 0,
    irL = ir - irR;
  const den = 1 - mg - dL - irL - dP * c.k - irR * c.kr;
  if (den <= 0)
    throw new Error('Margem + despesas + IRPJ/CSLL inviáveis: nenhum preço fecha a conta (denominador <= 0).');
  return (custo + dP * c.m + irR * c.mr) / den;
}

function validar(it: ItemPreco, p: ParamsPreco) {
  if (!(it.quantidade > 0)) throw new Error('quantidade deve ser > 0');
  if (!(p.icmsSaidaPct >= 0 && p.icmsSaidaPct < 100)) throw new Error('ICMS fora de [0,100)');
  if ((p.deducaoLegalBaseIva ?? 0) < 0) throw new Error('deducaoLegalBaseIva < 0');
}

/**
 * Sugere alíquotas oficiais conforme NCM, ClassTrib, ano e regime,
 * e aplica overrides manuais registrando os campos editados.
 */
export function sugerirAliquotasPrecificacao(params: {
  ncm: string;
  cClassTrib?: string;
  cstIcms?: string;
  csosn?: string;
  temSt?: boolean;
  operacaoInternaPRB2B?: boolean;
  destinatarioContribuinte?: boolean;
  perfilSaida?: PerfilClienteSaida;
  ano: number;
  regime: RegimeTributario;
  ufOrigem?: string;
  ufDestino?: string;
  faixaSimples?: number;
  rbt12?: number;
  dadosNcm?: any;
  dadosReforma?: any;
  marco?: MarcoLegal;
  dataFatoGerador?: string;
  overrides?: Partial<AliquotasSugeridas>;
}): SugestaoResultado {
  const { ncm, cClassTrib, ano, regime, dadosNcm, dadosReforma, marco, overrides } = params;
  const ufOrigem = (params.ufOrigem || 'PR').toUpperCase();
  const ufDestino = (params.ufDestino || 'PR').toUpperCase();
  const dataRef = params.dataFatoGerador || `${ano}-06-01`;
  const dadosPrOrig = ufOrigem === 'PR' ? resolverAliquotaPrBitemporal(ncm, dataRef) : null;
  const dadosPrDest = ufDestino === 'PR' ? resolverAliquotaPrBitemporal(ncm, dataRef) : null;
  const exclusaoStDest = ufDestino === 'PR' ? verificarExclusaoStPr(ncm, undefined, dataRef) : null;

  // Consulta O(1) às reduções fiscais e convênios correlatos
  const reducoesNcm = detectarReducoesFiscaisPorNcm(ncm, ufDestino, marco);

  // IPI e II do NCM
  const ipiPct = typeof dadosNcm?.ipi === 'number' ? dadosNcm.ipi : 0;
  const iiPct = typeof dadosNcm?.ii === 'number' ? dadosNcm.ii : 0;

  // ICMS compra (interestadual ou interno via matriz bitemporal PR)
  let icmsCompraPct = 18;
  if (ufOrigem !== ufDestino) {
    icmsCompraPct = marco ? icmsInterestadual(marco, ufOrigem, ufDestino, dadosNcm?.importado ?? false) : 12;
  } else if (dadosPrOrig) {
    icmsCompraPct = dadosPrOrig.ehCombustivelMonofasico ? 0 : dadosPrOrig.aliquotaIcmsPct;
  } else if (marco) {
    icmsCompraPct = icmsInternoUf(marco, ufOrigem);
  }

  // ICMS venda (Regra 2: se ST retida anteriormente ou substituída não excluída, ou monofásico, ICMS de saída é 0)
  const isStSubstituido =
    !dadosPrDest?.ehCombustivelMonofasico &&
    !exclusaoStDest?.excluidoDaSt &&
    (params.cstIcms === '60' || params.csosn === '500' || Boolean(params.temSt));
  let icmsVendaPct = isStSubstituido
    ? 0
    : dadosPrDest
    ? dadosPrDest.ehCombustivelMonofasico
      ? 0
      : dadosPrDest.aliquotaIcmsPct
    : marco
    ? icmsInternoUf(marco, ufDestino)
    : 18;

  // Se houver benefício/convênio no PR (ex: Máquinas Agrícolas 5,6% ou diferimento parcial)
  if (!dadosPrDest?.ehCombustivelMonofasico && reducoesNcm?.icms?.aliqEfetivaSugeridaPct !== undefined && !isStSubstituido) {
    icmsVendaPct = reducoesNcm.icms.aliqEfetivaSugeridaPct;
  }

  // Diferimento Parcial B2B no Paraná (Art. 28 Anexo VIII RICMS/PR -> 12% efetivo se alíquota > 12%)
  const isB2C = params.perfilSaida === 'B2C' || params.destinatarioContribuinte === false;
  const isOperacaoB2BPr =
    (params.operacaoInternaPRB2B === true ||
      (ufOrigem === 'PR' && ufDestino === 'PR' && !isB2C)) &&
    !isStSubstituido &&
    !dadosPrDest?.ehCombustivelMonofasico;
  if (isOperacaoB2BPr && reducoesNcm?.icms?.aliqEfetivaSugeridaPct === undefined && icmsVendaPct > 12) {
    icmsVendaPct = 12.0;
  }

  // CBS e IBS (padrão 2027 Senado Federal: 10,4% CBS + 0,1% IBS = 10,5%)
  let cbsPct = 10.4;
  let ibsPct = 0.1;
  let reducaoIbsCbsPct = 0;

  if (ano === 2026) {
    cbsPct = 0.9;
    ibsPct = 0.1;
  } else if (ano === 2027 || ano === 2028) {
    cbsPct = 10.4;
    ibsPct = 0.1;
  } else if (ano >= 2029 && ano <= 2032) {
    const fracao = ((ano - 2028) * 10) / 100;
    cbsPct = 10.4;
    ibsPct = r2(17.7 * fracao);
  } else if (ano >= 2033) {
    cbsPct = 10.4;
    ibsPct = 17.7;
  }

  if (reducoesNcm?.reforma?.reducaoIbsCbsPct) {
    reducaoIbsCbsPct = reducoesNcm.reforma.reducaoIbsCbsPct;
  }

  if (cClassTrib && dadosReforma?.classificacoes) {
    const ct = dadosReforma.classificacoes.find((x: any) => x.c === cClassTrib);
    if (ct) {
      const red = reducaoDoClassTrib(ct, marco);
      reducaoIbsCbsPct = Math.max(red.cbs, red.ibs);
    }
  }

  // IS (tabela oficial NCM ou Motor Temporal MP nº 1.399/2026 em 2027+)
  let isPct = 0;
  if (dadosNcm?.is === 1 && typeof dadosNcm.adv === 'number') {
    isPct = dadosNcm.adv;
  } else if (ano >= 2027 && ncm) {
    const dataIs = params.dataFatoGerador || `${ano}-06-15`;
    const consultaIs = consultarImpostoSeletivoMp1399({ ncm, dataOperacao: dataIs });
    if (consultaIs.incide) {
      isPct = consultaIs.aliquotaFinalPct;
    }
  }

  // PIS/COFINS
  let pisCofinsCompraPct = 0;
  let pisCofinsVendaPct = 0;
  if (ano <= 2026) {
    if (regime === 'real') {
      pisCofinsCompraPct = 9.25;
      pisCofinsVendaPct = 9.25;
    } else if (regime === 'presumido') {
      pisCofinsCompraPct = 0; // cumulativo não credita
      pisCofinsVendaPct = 3.65;
    }
  }

  // DAS
  let dasEfetivoPct = 0;
  let dasReduzidoHibridoPct = 0;
  if (marco && (regime === 'simples' || regime === 'simples_hibrido')) {
    const rbt = params.rbt12 || 180000;
    const das = calcularDasEfetivo(marco, rbt);
    dasEfetivoPct = das.dasEfetivoPct;
    dasReduzidoHibridoPct = das.dasReduzidoHibridoPct;
  }

  // IRPJ/CSLL efetivo
  let irpjCsllEfetivoPct = 0;
  if (regime === 'presumido') {
    irpjCsllEfetivoPct = marco ? irpjCsllPresumidoPct(marco, 'comercio') : 2.28;
  } else if (regime === 'real') {
    // Estimativa de provisão sobre a receita operacional
    irpjCsllEfetivoPct = 4.8;
  }

  const sugeridas: AliquotasSugeridas = {
    ipiPct,
    iiPct,
    icmsCompraPct,
    icmsVendaPct,
    pisCofinsCompraPct,
    pisCofinsVendaPct,
    cbsPct,
    ibsPct,
    reducaoIbsCbsPct,
    isPct,
    dasEfetivoPct,
    dasReduzidoHibridoPct,
    irpjCsllEfetivoPct,
  };

  const aplicadas: AliquotasSugeridas = { ...sugeridas };
  const camposEditados: (keyof AliquotasSugeridas)[] = [];

  if (overrides) {
    for (const key of Object.keys(overrides) as (keyof AliquotasSugeridas)[]) {
      const val = overrides[key];
      if (val !== undefined && val !== sugeridas[key]) {
        aplicadas[key] = val;
        camposEditados.push(key);
      }
    }
  }

  return {
    aliquotasSugeridas: sugeridas,
    aliquotasAplicadas: aplicadas,
    camposEditados,
  };
}

/**
 * Rateia frete FOB e despesas acessórias externas (ex.: CT-e) proporcionalmente entre os itens.
 * - Se modFrete === '0' (CIF), ignora freteCteTotal externo (evita duplicidade).
 * - Se modFrete === '1' (FOB), distribui por 'valor' (vProd) ou 'peso' (pesoBruto).
 * - Apropria créditos sobre o frete conforme o regime do adquirente (Art. 3º, II das Leis 10.637/10.833).
 */
export function ratearDespesasAcessoriaEFrete(
  itens: PrecificacaoItemInput[],
  opcoes: {
    freteCteTotal?: number;
    icmsFreteCteTotal?: number;
    criterioRateio?: 'valor' | 'peso';
    modFrete?: '0' | '1';
    regimeDestinatario?: RegimeTributario;
    mercadoriaSujeitaSt?: boolean;
    ano?: number;
  } = {}
): PrecificacaoItemInput[] {
  const {
    freteCteTotal = 0,
    icmsFreteCteTotal = 0,
    criterioRateio = 'valor',
    modFrete = '1',
    regimeDestinatario = 'real',
    mercadoriaSujeitaSt = false,
    ano = 2026,
  } = opcoes;

  // Se modFrete === '0' (CIF), ignora freteCteTotal externo (evita duplicidade de frete já embutido)
  if (modFrete === '0' || freteCteTotal <= 0 || !itens.length) {
    return itens;
  }

  // Só usa peso se 100% dos itens possuírem pesoBruto > 0 (evita denominador misto kg + R$)
  const usarPeso = criterioRateio === 'peso' && itens.every((it) => (it.pesoBruto ?? 0) > 0);
  const pesos = itens.map((it) =>
    usarPeso ? Math.max(0, it.pesoBruto ?? 0) : Math.max(0, it.valorBrutoEntrada || 0)
  );
  const pesosEfetivos = pesos.some((p) => p > 0) ? pesos : itens.map(() => 1);

  const fretesRateados = ratearProporcionalRfb(pesosEfetivos, freteCteTotal);
  const icmsRateados = ratearProporcionalRfb(pesosEfetivos, icmsFreteCteTotal);

  return itens.map((it, idx) => {
    const freteRateado = fretesRateados[idx] ?? 0;
    const icmsFreteRateado = icmsRateados[idx] ?? 0;
    const itemTemSt = Boolean(mercadoriaSujeitaSt || it.temSt);

    let credPisCofinsFrete = 0;
    let credIcmsFrete = 0;

    if (regimeDestinatario === 'real') {
      // Tema 69 + Art. 3º II Leis 10.637/02 e 10.833/03: exclui ICMS do CT-e da base PIS/COFINS; extinto em 2027+
      credPisCofinsFrete =
        ano <= 2026 ? r2(Math.max(0, freteRateado - icmsFreteRateado) * 0.0925) : 0;
      if (!itemTemSt) {
        credIcmsFrete = icmsFreteRateado;
      }
    } else if (regimeDestinatario === 'presumido') {
      credPisCofinsFrete = 0;
      if (!itemTemSt) {
        credIcmsFrete = icmsFreteRateado;
      }
    } else {
      credPisCofinsFrete = 0;
      credIcmsFrete = 0;
    }

    const pisFreteDet =
      regimeDestinatario === 'real' && ano <= 2026
        ? r2(Math.max(0, freteRateado - icmsFreteRateado) * 0.0165)
        : 0;
    const cofinsFreteDet =
      regimeDestinatario === 'real' && ano <= 2026
        ? r2(Math.max(0, freteRateado - icmsFreteRateado) * 0.076)
        : 0;

    return {
      ...it,
      freteSeguroOutrasEntrada: r2((it.freteSeguroOutrasEntrada || 0) + freteRateado),
      credPisCofinsEntrada: r2((it.credPisCofinsEntrada || 0) + credPisCofinsFrete),
      credIcmsEntrada: r2((it.credIcmsEntrada || 0) + credIcmsFrete),
      detalhesTributos: {
        ...it.detalhesTributos,
        ...(pisFreteDet > 0
          ? { vPIS: r2((it.detalhesTributos?.vPIS ?? 0) + pisFreteDet) }
          : {}),
        ...(cofinsFreteDet > 0
          ? { vCOFINS: r2((it.detalhesTributos?.vCOFINS ?? 0) + cofinsFreteDet) }
          : {}),
        vICMS: r2((it.detalhesTributos?.vICMS ?? 0) + credIcmsFrete),
      },
    };
  });
}

/**
 * Extrai o ano do fato gerador de uma entrada fiscal (YYYY-MM-DD...) quando informado.
 */
function extrairAnoEntrada(item: Partial<ItemPreco> & Record<string, any>): number | undefined {
  const raw = String(item.dataFatoGerador || item.itemAuditado?.dhEmi || '').trim();
  if (/^\d{4}/.test(raw)) {
    const y = Number(raw.slice(0, 4));
    if (Number.isFinite(y) && y > 0) return y;
  }
  return undefined;
}

/**
 * Resolve tributos destacados no documento fiscal de entrada preservando XML/destacadoXml
 * mesmo quando o item foi inicialmente convertido sob contexto de Simples Nacional.
 * Bloqueia definitivamente vIBS/vCBS de 2026 (ano <= 2026 — estritamente informativos).
 */
export function resolverTributosDestacadosEntrada(
  item: Partial<ItemPreco> & Record<string, any>
): {
  credIcmsEntrada: number;
  credPisCofinsEntrada: number;
  credCbsEntrada: number;
  credIbsEntrada: number;
} {
  const det = item.detalhesTributos || {};
  const aud = item.auditoriaCreditos || item.itemAuditado?.auditoriaCreditos;
  const destXml = aud?.destacadoXml || {};
  const rawTrib = item.itemAuditado?.rawItem?.tributos || {};
  const anoEntrada = extrairAnoEntrada(item);
  const bloqueiaIva2026 = anoEntrada !== undefined && anoEntrada <= 2026;

  const crtStr = String(item.crtEmitente ?? item.itemAuditado?.emitCrt ?? '3').trim();
  const cstIcms = String(item.cstIcms ?? rawTrib.cstIcms ?? '');
  const csosn = String(item.csosn ?? rawTrib.csosn ?? '');
  const isFornecedorSimplesOuMei =
    crtStr !== 'simples_hibrido' &&
    (crtStr === '1' ||
      crtStr === '2' ||
      crtStr === '4' ||
      (!crtStr && Boolean(csosn) && !cstIcms));

  const xmlIcms = Number(destXml.icmsProprio ?? det.vICMS ?? rawTrib.vICMS ?? 0);
  const xmlPis = Number(destXml.pis ?? det.vPIS ?? rawTrib.vPIS ?? 0);
  const xmlCofins = Number(destXml.cofins ?? det.vCOFINS ?? rawTrib.vCOFINS ?? 0);
  const xmlPisCofins = r2(xmlPis + xmlCofins);
  const xmlCbs =
    isFornecedorSimplesOuMei || bloqueiaIva2026
      ? 0
      : Number(destXml.cbs ?? det.vCBS ?? rawTrib.vCBS ?? 0);
  const xmlIbs =
    isFornecedorSimplesOuMei || bloqueiaIva2026
      ? 0
      : Number(destXml.ibs ?? det.vIBS ?? rawTrib.vIBS ?? 0);

  return {
    credIcmsEntrada: r2(Math.max(Number(item.credIcmsEntrada ?? 0), xmlIcms)),
    credPisCofinsEntrada: r2(Math.max(Number(item.credPisCofinsEntrada ?? 0), xmlPisCofins)),
    credCbsEntrada:
      isFornecedorSimplesOuMei || bloqueiaIva2026
        ? 0
        : r2(Math.max(Number(item.credCbsEntrada ?? 0), xmlCbs)),
    credIbsEntrada:
      isFornecedorSimplesOuMei || bloqueiaIva2026
        ? 0
        : r2(Math.max(Number(item.credIbsEntrada ?? 0), xmlIbs)),
  };
}

/**
 * Calcula a demonstração financeira e fiscal explícita "Com Split Payment × Sem Split Payment"
 * conforme LC nº 214/2025 (arts. 27 e 31–35) e Decreto nº 13.194/2026.
 */
export function calcularComparativoSplitPayment(
  entrada: EntradaComparativoSplitPayment
): ComparativoSplitPaymentResultado {
  const q = entrada.quantidade && entrada.quantidade > 0 ? entrada.quantidade : 1;
  const vNfUnitDec = new DecimalHalfEven(entrada.vNF || 0).toDecimalPlaces(2);
  const cbsUnitDec = new DecimalHalfEven(entrada.cbsValor || 0).toDecimalPlaces(2);
  const ibsUnitDec = new DecimalHalfEven(entrada.ibsValor || 0).toDecimalPlaces(2);

  const aplicavel = entrada.anoApuracao >= 2027 && entrada.regime !== 'simples';
  const ivaUnitDec = aplicavel ? cbsUnitDec.plus(ibsUnitDec).toDecimalPlaces(2) : new DecimalHalfEven(0);

  const vNfLoteDec = vNfUnitDec.mul(q).toDecimalPlaces(2);
  const ivaLoteDec = ivaUnitDec.mul(q).toDecimalPlaces(2);

  const liqComSplitUnitDec = vNfUnitDec.minus(ivaUnitDec).toDecimalPlaces(2);
  const liqComSplitLoteDec = vNfLoteDec.minus(ivaLoteDec).toDecimalPlaces(2);

  const deltaCaixaUnitDec = liqComSplitUnitDec.minus(vNfUnitDec).toDecimalPlaces(2);
  const deltaCaixaLoteDec = liqComSplitLoteDec.minus(vNfLoteDec).toDecimalPlaces(2);

  const motivoLegal =
    entrada.regime === 'simples'
      ? 'Simples Nacional Tradicional: dispensado de Split Payment por apuração unificada no DAS (LC nº 214/2025, art. 41).'
      : entrada.anoApuracao < 2027
      ? 'Ano-calendário 2026 (OT CFC 01/2026): fase de teste de 1% sem retenção bancária por Split Payment.'
      : 'Regime vigente em 2027+ (LC nº 214/2025, arts. 27 e 31–35): Split Payment retém CBS + IBS na liquidação financeira e extingue o débito no ato.';

  return {
    aplicavel,
    regime: entrada.regime,
    anoApuracao: entrada.anoApuracao,
    quantidade: q,
    vNFUnit: vNfUnitDec.toNumber(),
    vNFLote: vNfLoteDec.toNumber(),
    cbsUnit: cbsUnitDec.toNumber(),
    ibsUnit: ibsUnitDec.toNumber(),
    motivoLegal,
    comSplitPayment: {
      splitRetidoBancarioUnit: ivaUnitDec.toNumber(),
      valorLiquidoRecebidoNoAtoUnit: liqComSplitUnitDec.toNumber(),
      saldoIbsCbsGuiaVencimentoUnit: 0,
      splitRetidoBancarioLote: ivaLoteDec.toNumber(),
      valorLiquidoRecebidoNoAtoLote: liqComSplitLoteDec.toNumber(),
      saldoIbsCbsGuiaVencimentoLote: 0,
      statusCreditoClienteB2B: aplicavel ? 'APROPRIAVEL_IMEDIATO_ART_27' : 'NAO_APLICAVEL',
      descricaoCreditoClienteB2B: aplicavel
        ? 'Crédito apropriável imediato pelo adquirente (extinção no ato via Split — Art. 27 LC 214/2025).'
        : 'Não aplicável (operação sem retenção via Split Payment).',
    },
    semSplitPayment: {
      splitRetidoBancarioUnit: 0,
      valorLiquidoRecebidoNoAtoUnit: vNfUnitDec.toNumber(),
      saldoIbsCbsGuiaVencimentoUnit: ivaUnitDec.toNumber(),
      splitRetidoBancarioLote: 0,
      valorLiquidoRecebidoNoAtoLote: vNfLoteDec.toNumber(),
      saldoIbsCbsGuiaVencimentoLote: ivaLoteDec.toNumber(),
      statusCreditoClienteB2B: aplicavel ? 'A_APROPRIAR_AGUARDANDO_EXTINCAO_ART_47' : 'NAO_APLICAVEL',
      descricaoCreditoClienteB2B: aplicavel
        ? 'Crédito pendente "A Apropriar" no adquirente até a extinção do débito na guia (Art. 47 LC 214/2025).'
        : 'Não aplicável (operação sem destaque de IBS/CBS em guia regular).',
    },
    deltaCaixaImediatoUnit: deltaCaixaUnitDec.toNumber(),
    deltaCaixaImediatoLote: deltaCaixaLoteDec.toNumber(),
  };
}

/**
 * Calcula a composição contábil do Custo de Aquisição Real (NBC TG 16 / OT CFC 01/2026).
 */
export function calcularCustoAquisicaoReal(
  it: ItemPreco,
  regime: RegimeTributario = 'presumido',
  opts: {
    documentoInidoneo?: boolean;
    destinoItem?: string;
    tipoEstabelecimento?: 'comercio' | 'industria';
    ufOrigem?: string;
    ufDestino?: string;
    baseReduzidaSaidaPct?: number;
    dataFatoGerador?: string;
    marco?: MarcoLegal | null;
    ano?: number;
    politicaContabilIbsCbs2026?: 'NEUTRO_TESTE' | 'RECONHECER_ATIVO';
    statusExtincaoFornecedor?: StatusExtincaoDebitoFornecedor;
    vprodIncluiIbsCbs?: boolean;
    aproveitarCreditoIcms?: boolean;
    aproveitarCreditoIva?: boolean;
    emitenteSnIsentoPr?: boolean;
  } = {}
): ComposicaoCusto {
  const dataRef = opts.dataFatoGerador || it.dataFatoGerador || '2026-06-01';
  const anoEfetivo =
    opts.ano ??
    (opts.dataFatoGerador && /^\d{4}/.test(opts.dataFatoGerador)
      ? Number(opts.dataFatoGerador.slice(0, 4))
      : it.dataFatoGerador && /^\d{4}/.test(it.dataFatoGerador)
      ? Number(it.dataFatoGerador.slice(0, 4))
      : undefined);

  const q = it.quantidade > 0 ? it.quantidade : 1;
  const vProd = it.valorBrutoEntrada;
  const vDesc = it.descontoIncondicionalEntrada ?? 0;

  const alertasFiscais: string[] = [];
  const cteDuplicadoCif =
    it.modFrete === '0' &&
    (it.freteSeguroOutrasEntrada ?? 0) > 0 &&
    (Boolean(it.cteVinculado) || (it.vFreteCteFob ?? 0) > 0);
  let freteCteExtra = 0;
  let icmsCteExtra = 0;
  if (cteDuplicadoCif) {
    alertasFiscais.push(
      'FRETE_CIF_CTE_DUPLICADO: NF-e CIF (modFrete=0) já possui frete/despesas; frete de CT-e bloqueado para evitar duplicação no CMV.'
    );
  } else if ((it.vFreteCteFob ?? 0) > 0) {
    freteCteExtra = it.vFreteCteFob ?? 0;
    icmsCteExtra = it.vIcmsCteFob ?? 0;
  }
  const frete = r2((it.freteSeguroOutrasEntrada ?? 0) + freteCteExtra);

  const ipiTotal = it.ipiEntrada ?? 0;
  const isVal = it.isEntrada ?? 0;
  let icmsSt = it.icmsStEntrada ?? 0;
  const fcpSt = it.fcpStEntrada ?? 0;
  const ii = it.iiEntrada ?? 0;

  const glosado = opts.documentoInidoneo === true || opts.destinoItem === 'uso_consumo';
  const motivoGlosa = opts.documentoInidoneo
    ? 'Documento fiscal inidôneo: vedada a apropriação de quaisquer créditos fiscais (LC 214/2025).'
    : opts.destinoItem === 'uso_consumo'
    ? 'Destinação para uso e consumo: créditos de ICMS/PIS/COFINS/IPI glosados por vedação legal.'
    : undefined;

  let credIcms = 0;
  let credPisCofins = 0;
  let credIpi = 0;
  let credCbs = 0;
  let credIbs = 0;

  // DIFAL de Uso/Consumo ou Ativo Imobilizado (passando NCM e dataFatoGerador ao SSOT PR)
  const isUsoOuAtivo =
    opts.destinoItem === 'uso_consumo' ||
    opts.destinoItem === 'ativo_imobilizado' ||
    it.destinacao === 'uso_consumo' ||
    it.destinacao === 'ativo_imobilizado';
  const ufOrig = opts.ufOrigem || it.ufOrigem;
  const ufDest = opts.ufDestino || it.ufDestino || 'PR';

  let difalDevido = 0;
  if (isUsoOuAtivo && ufOrig && ufDest && ufOrig !== ufDest) {
    const aliqInterDifal = ['1', '2', '3', '8'].includes(it.origemMercadoria || '') ? 4 : 12;
    const aliqIntraDifal =
      ufDest === 'PR'
        ? resolverAliquotaPrBitemporal(it.ncm || '', dataRef).aliquotaIcmsPct
        : opts.marco
        ? icmsInternoUf(opts.marco, ufDest)
        : 18.0;
    const valorBaseOperacao = vProd - vDesc + frete + ipiTotal;

    const metodologiaDifal = regime === 'real' || regime === 'presumido' ? 'base_dupla' : 'base_unica';
    const difalCalc = calcularDifalDetalhado({
      ncm: it.ncm,
      valorOperacao: valorBaseOperacao,
      aliqInterestadualPct: aliqInterDifal,
      aliqInternaDestinoPct: aliqIntraDifal,
      ufDestino: ufDest,
      dataFatoGerador: dataRef,
      metodologia: metodologiaDifal,
      incluirFcp: true,
      marco: opts.marco,
    });

    difalDevido = difalCalc.valorTotalDevidoDestino;
  }

  const crtStr = String(it.crtEmitente ?? '3').trim();
  const isFornecedorMei = crtStr === '4';
  const isFornecedorSimplesHibrido = crtStr === 'simples_hibrido';
  const isFornecedorSimples =
    !isFornecedorSimplesHibrido &&
    !isFornecedorMei &&
    (crtStr === '1' || crtStr === '2' || (Boolean(it.csosn) && !it.cstIcms));

  const politica2026 = opts.politicaContabilIbsCbs2026 ?? 'NEUTRO_TESTE';
  const anoCompraEntrada = extrairAnoEntrada(it as Partial<ItemPreco> & Record<string, any>) ?? 0;
  const ehCompraPre2027 = anoCompraEntrada > 0 && anoCompraEntrada <= 2026;
  const is2026Neutro = ehCompraPre2027 || (anoEfetivo === 2026 && politica2026 === 'NEUTRO_TESTE');
  const ibsPorFora = is2026Neutro || opts.vprodIncluiIbsCbs ? 0 : (it.credIbsEntrada ?? 0);
  const cbsPorFora = is2026Neutro || opts.vprodIncluiIbsCbs ? 0 : (it.credCbsEntrada ?? 0);
  let creditoAApropriarArt47 = 0;

  const tipoEstab = opts.tipoEstabelecimento || it.tipoEstabelecimento || 'comercio';
  const destinacaoEfetiva = opts.destinoItem || it.destinacao || 'comercializacao';

  if (!glosado) {
    switch (regime) {
      case 'simples':
        break;

      case 'simples_hibrido':
        credCbs = is2026Neutro ? 0 : (it.credCbsEntrada ?? 0);
        credIbs = is2026Neutro ? 0 : (it.credIbsEntrada ?? 0);
        break;

      case 'presumido':
        credIcms = it.credIcmsEntrada ?? 0;
        credCbs = is2026Neutro ? 0 : (it.credCbsEntrada ?? 0);
        credIbs = is2026Neutro ? 0 : (it.credIbsEntrada ?? 0);
        break;

      case 'real':
        credIcms = it.credIcmsEntrada ?? 0;
        credPisCofins =
          anoEfetivo !== undefined && anoEfetivo >= 2027 ? 0 : (it.credPisCofinsEntrada ?? 0);
        credCbs = is2026Neutro ? 0 : (it.credCbsEntrada ?? 0);
        credIbs = is2026Neutro ? 0 : (it.credIbsEntrada ?? 0);
        break;
    }

    // MEI CRT 4 bloqueado
    if (isFornecedorMei) {
      credIcms = 0;
      credPisCofins = 0;
      credCbs = 0;
      credIbs = 0;
    }

    // Regra 1: Fornecedor Simples Nacional (ADI RFB 15/2007 para PIS/COFINS no LR até 2026;
    // IBS/CBS bloqueado em SN Tradicional conforme LC 214/25 art. 58; ICMS conforme pCredSN/LC 123 art. 23)
    if (isFornecedorSimples) {
      if (it.pisCofinsMonofasico || (anoEfetivo !== undefined && anoEfetivo >= 2027)) {
        credPisCofins = 0;
      } else if (regime === 'real' && credPisCofins === 0 && it.credPisCofinsEntrada === undefined) {
        const icmsSn = it.emitenteSnIsentoPr
          ? 0
          : it.aliquotaCreditoIcmsSimplesPct && (it.credIcmsEntrada ?? 0) === 0
          ? r2((vProd - vDesc) * (it.aliquotaCreditoIcmsSimplesPct / 100))
          : (it.credIcmsEntrada ?? 0);
        const ipiNaBase = destinacaoEfetiva === 'comercializacao' || destinacaoEfetiva === 'revenda' ? ipiTotal : 0;
        const baseAdi15 = Math.max(0, vProd - vDesc + frete + ipiNaBase - (crtStr === '2' ? icmsSn : 0));
        credPisCofins = r2(baseAdi15 * 0.0925);
      }

      // Simples Tradicional não recolhe IBS/CBS regular por fora
      credCbs = 0;
      credIbs = 0;

      const aliqSimples = it.aliquotaCreditoIcmsSimplesPct ?? 0;
      if (opts.emitenteSnIsentoPr ?? it.emitenteSnIsentoPr) {
        credIcms = 0;
      } else if (aliqSimples > 0 && (regime === 'real' || regime === 'presumido') && credIcms === 0) {
        credIcms = r2((vProd - vDesc) * (aliqSimples / 100));
      } else if (['102', '103', '300', '400', '500'].includes(it.csosn || '') && aliqSimples === 0) {
        credIcms = 0;
      }
    } else if (isFornecedorSimplesHibrido) {
      if (it.pisCofinsMonofasico || (anoEfetivo !== undefined && anoEfetivo >= 2027)) {
        credPisCofins = 0;
      }
      const aliqSimples = it.aliquotaCreditoIcmsSimplesPct ?? 0;
      if (aliqSimples > 0 && (regime === 'real' || regime === 'presumido') && credIcms === 0) {
        credIcms = r2((vProd - vDesc) * (aliqSimples / 100));
      } else if (['102', '103', '300', '400', '500'].includes(it.csosn || '') && aliqSimples === 0) {
        credIcms = 0;
      }
    }

    // Regra 2: Substituição Tributária Anterior (CST 10/30/60/70, CSOSN 201/202/203/500, CFOP ST ou vICMSST > 0)
    const cfopLimpo = String(it.cfopEntradaMapeado || '').replace(/\D/g, '');
    const cfopEhSt = [
      '1401', '1403', '1406', '1407',
      '2401', '2403', '2406', '2407',
      '5401', '5403', '5405',
      '6401', '6403', '6404',
    ].includes(cfopLimpo);
    const cestDivergentePr = Boolean(it.itemAuditado?.tributacaoEstadual?.cestDivergenteTabelaPr);
    const temStOperacao =
      ['10', '30', '60', '70'].includes(it.cstIcms || '') ||
      ['201', '202', '203', '500'].includes(it.csosn || '') ||
      cfopEhSt ||
      (it.icmsStEntrada ?? 0) > 0 ||
      (Boolean(it.temSt) && !cestDivergentePr);
    if (
      temStOperacao &&
      (destinacaoEfetiva === 'comercializacao' || destinacaoEfetiva === 'revenda')
    ) {
      credIcms = 0;
    }

    // Crédito de CT-e FOB extra (se informado separado e não bloqueado por CIF)
    if (freteCteExtra > 0 && (regime === 'real' || regime === 'presumido')) {
      if (!temStOperacao && icmsCteExtra > 0) {
        credIcms = r2(credIcms + icmsCteExtra);
      }
      if (regime === 'real' && (anoEfetivo === undefined || anoEfetivo <= 2026) && !it.pisCofinsMonofasico) {
        credPisCofins = r2(credPisCofins + Math.max(0, freteCteExtra - icmsCteExtra) * 0.0925);
      }
    }

    if (freteCteExtra > 0 && temStOperacao) {
      alertasFiscais.push(
        'Frete FOB em mercadoria sujeita a ST: verificar ICMS-ST sobre frete FOB (RICMS/PR Anexo IX § 2º).'
      );
    }

    // IPI recuperável exclusivamente para indústria em industrialização (RIPI Art. 225)
    if (
      tipoEstab === 'industria' &&
      (destinacaoEfetiva === 'industrializacao' || destinacaoEfetiva === 'insumo_industrial') &&
      (regime === 'real' || regime === 'presumido')
    ) {
      credIpi = ipiTotal;
    }

    // Regra 3: Provisionamento de Antecipação ST no PR (apenas quando ST NÃO veio retida anteriormente)
    const stJaRetidaAnteriormente =
      it.cstIcms === '60' ||
      it.csosn === '500' ||
      ['1403', '2403', '5405', '6404'].includes(cfopLimpo);
    const diagSeguroCest = resolverCestMvaSeguro({
      ncm: it.ncm || '',
      cest: it.cest,
      dataFatoGerador: dataRef,
      descricao: it.descricao,
      uf: ufDest,
    });
    const cestXmlLimpoPrecif = String(it.cest ?? '').replace(/\D/g, '');
    const cestTabLimpoPrecif = String(diagSeguroCest.cestTabela ?? '').replace(/\D/g, '');
    const cestDivergenteXml =
      cestDivergentePr ||
      (Boolean(diagSeguroCest.encontradoPorPrefixo) &&
        cestXmlLimpoPrecif.length === 7 &&
        cestTabLimpoPrecif.length === 7 &&
        cestXmlLimpoPrecif !== cestTabLimpoPrecif);
    if (
      tipoEstab === 'comercio' &&
      !stJaRetidaAnteriormente &&
      !cestDivergenteXml &&
      (it.temSt || Boolean(it.pMVAST) || ['10', '30', '70'].includes(it.cstIcms || '')) &&
      (it.icmsStEntrada ?? 0) === 0 &&
      ufOrig &&
      ufDest === 'PR' &&
      ufOrig !== 'PR'
    ) {
      const dadosPrSt = resolverAliquotaPrBitemporal(it.ncm || '', dataRef);
      const exclusaoSt = verificarExclusaoStPr(it.ncm || '', it.cest, dataRef);
      const mvaTab = consultarMvaStPr({ ncm: it.ncm || '', cest: it.cest, dataFatoGerador: dataRef });
      const mvaOrig = it.pMVAST ?? (diagSeguroCest.sujeitoSt ? diagSeguroCest.mvaOriginalPct : mvaTab.mvaOriginalPct);
      if (!dadosPrSt.ehCombustivelMonofasico && !exclusaoSt.excluidoDaSt && mvaOrig > 0) {
        const aliqInterST = ['1', '2', '3', '8'].includes(it.origemMercadoria || '') ? 4 : 12;
        const aliqIntraPR = dadosPrSt.aliquotaTotalPct;
        const resMva = calcularMvaAjustadaInterestadual({
          mvaOriginalPct: mvaOrig,
          aliqInterPct: aliqInterST,
          aliqIntraDestinoPct: aliqIntraPR,
          remetenteSimplesNacional: crtStr === '1' || crtStr === '4',
        });
        const mvaEfetiva = resMva.mvaAplicadaPct;
        const baseOperacaoStDec = new DecimalHalfEven(vProd)
          .minus(vDesc)
          .plus(frete)
          .plus(ipiTotal);
        const baseCalculoStExata = baseOperacaoStDec.times(
          new DecimalHalfEven(1).plus(new DecimalHalfEven(mvaEfetiva).div(100))
        );
        const icmsProprioOrigemDec = new DecimalHalfEven(vProd)
          .minus(vDesc)
          .plus(frete)
          .times(new DecimalHalfEven(aliqInterST).div(100))
          .toDecimalPlaces(2);
        const icmsStAntecipado = DecimalHalfEven.max(
          0,
          baseCalculoStExata
            .times(new DecimalHalfEven(aliqIntraPR).div(100))
            .minus(icmsProprioOrigemDec)
            .toDecimalPlaces(2)
        ).toNumber();
        icmsSt = r2(icmsSt + icmsStAntecipado);
      }
    }

    // Regra 4: Estorno arts. 45/46 RICMS/PR — apenas reduz crédito recuperável (NUNCA soma por cima do custo)
    const dispensaEstorno = Boolean(it.dispensaEstornoEntrada);
    const pctEstorno = dispensaEstorno
      ? 0
      : it.percentualEstornoAnexoVI !== undefined
      ? Math.max(0, Math.min(100, it.percentualEstornoAnexoVI))
      : opts.baseReduzidaSaidaPct !== undefined && opts.baseReduzidaSaidaPct < 100
      ? Math.max(0, Math.min(100, 100 - opts.baseReduzidaSaidaPct))
      : it.baseReduzidaSaidaPct !== undefined && it.baseReduzidaSaidaPct < 100
      ? Math.max(0, Math.min(100, 100 - it.baseReduzidaSaidaPct))
      : 0;
    if (pctEstorno > 0 && credIcms > 0) {
      const estorno = calcularEstornoProporcionalIcms(credIcms, pctEstorno);
      credIcms = estorno.creditoAproveitavel;
    }

    if (opts.aproveitarCreditoIcms === false) {
      credIcms = 0;
    }
    if (opts.aproveitarCreditoIva === false) {
      credCbs = 0;
      credIbs = 0;
    } else if (opts.statusExtincaoFornecedor === 'AGUARDANDO_EXTINCAO' && !is2026Neutro) {
      creditoAApropriarArt47 = r2(credCbs + credIbs);
      credCbs = 0;
      credIbs = 0;
    }
  }

  credIcms = r2(credIcms);
  credPisCofins = r2(credPisCofins);
  credIpi = r2(credIpi);
  credCbs = r2(credCbs);
  credIbs = r2(credIbs);

  const ipiNaoRecuperavel = r2(Math.max(0, ipiTotal - credIpi));
  const ibsCbsNaoRecup = r2(Math.max(0, ibsPorFora - credIbs) + Math.max(0, cbsPorFora - credCbs));
  const tributosPorDentroSemCreditoInformativo = r2(
    Math.max(0, (it.credIcmsEntrada ?? 0) - credIcms) +
      Math.max(0, (anoEfetivo !== undefined && anoEfetivo >= 2027 ? 0 : (it.credPisCofinsEntrada ?? 0)) - credPisCofins)
  );

  // Exclusivamente tributos POR FORA não recuperáveis (sem dupla contagem de ICMS/PIS/COFINS)
  const tribNaoAprov = r2(difalDevido + ibsCbsNaoRecup);
  const totalTribNaoRecup = r2(ipiNaoRecuperavel + isVal + icmsSt + fcpSt + ii + tribNaoAprov);
  const totalImpostosRecup = r2(credIcms + credPisCofins + credIpi + credCbs + credIbs);

  const desembolsoBrutoDec = new DecimalHalfEven(vProd)
    .minus(vDesc)
    .plus(frete)
    .plus(ipiTotal)
    .plus(isVal)
    .plus(icmsSt)
    .plus(fcpSt)
    .plus(ii)
    .plus(difalDevido)
    .plus(ibsPorFora)
    .plus(cbsPorFora)
    .toDecimalPlaces(2);
  const custoAquisicaoRealDec = desembolsoBrutoDec.minus(totalImpostosRecup).toDecimalPlaces(2);
  const custoAquisicaoReal = custoAquisicaoRealDec.toNumber();
  const custoUnitarioReal = custoAquisicaoRealDec.div(q).toDecimalPlaces(2).toNumber();
  const custoUnitarioPrecisao4 = custoAquisicaoRealDec.div(q).toDecimalPlaces(4).toNumber();

  return {
    valorProdutoBruto: vProd,
    descontosIncondicionais: vDesc,
    freteSeguroOutros: frete,
    tributosNaoRecuperaveis: {
      ipi: ipiNaoRecuperavel,
      icmsSt,
      ...(it.itemAuditado?.custoCpc16?.tributosNaoRecuperaveis?.icmsStEntradaArt11
        ? {
            icmsStRetidoNfe:
              it.itemAuditado?.custoCpc16?.tributosNaoRecuperaveis?.icmsStRetidoNfe ?? 0,
            icmsStEntradaArt11:
              it.itemAuditado.custoCpc16.tributosNaoRecuperaveis.icmsStEntradaArt11,
          }
        : {}),
      ii,
      impostoSeletivo: isVal,
      tributosEntradaNaoAproveitados: tribNaoAprov,
      total: totalTribNaoRecup,
    },
    impostosARecuperar: {
      creditoIcms: credIcms,
      creditoPisCofins: credPisCofins,
      creditoCbs: credCbs,
      creditoIbs: credIbs,
      totalImpostosRecuperaveis: totalImpostosRecup,
    },
    custoAquisicaoReal,
    custoUnitarioReal,
    custoUnitarioPrecisao4,
    tributosPorDentroSemCreditoInformativo,
    ...(creditoAApropriarArt47 > 0 ? { creditoAApropriarArt47 } : {}),
    ...(alertasFiscais.length > 0 ? { alertasFiscais } : {}),
    glosado,
    motivoGlosa,
  };
}

export function simular(it: ItemPreco, p: ParamsPreco, ctx: Ctx): ResultadoDetalhado {
  validar(it, p);
  const { marco } = ctx;
  const alertas: string[] = [];
  const normas = new Set<string>(['LC214-12-2', 'NT-2026-008']);

  const regime: RegimeTributario = p.regime || 'presumido';
  const politica2026 = p.politicaContabilIbsCbs2026 ?? 'NEUTRO_TESTE';
  const is2026Neutro = p.ano === 2026 && politica2026 === 'NEUTRO_TESTE';

  // --- alíquotas do ano (oficiais + marco legal, com suporte a 2026 OT CFC 01/2026) ---
  let al: AliquotasAno;
  if (p.aliquotasOverride) {
    const o = p.aliquotasOverride;
    al = {
      ano: p.ano,
      cbs: o.cbs,
      ibsUf: o.ibs,
      ibsMun: 0,
      ibs: o.ibs,
      icmsFator: o.icmsFator ?? 1,
      fonte: o.nota ?? 'override',
      notas: [],
    };
    alertas.push('Alíquotas informadas manualmente (override) — não derivadas da tabela oficial.');
  } else if (p.ano === 2026) {
    al = {
      ano: 2026,
      cbs: 0.9,
      ibsUf: 0.1,
      ibsMun: 0,
      ibs: 0.1,
      icmsFator: 1,
      fonte: 'OT CFC 01/2026 (Alíquota Teste 1%: PIS/COFINS vigentes)',
      notas: [
        'Ano-calendário 2026 (OT CFC 01/2026): PIS/COFINS seguem vigentes; CBS 0,9% e IBS 0,1% têm caráter estritamente informativo/teste e não impactam CMV.',
      ],
    };
    alertas.push(...al.notas);
    normas.add('ADCT127-LC214-344-347');
  } else {
    al = aliquotasDoAno(ctx.reforma, marco, p.ano, p.uf ?? 'PR', { ibsMunicipalRefPct: p.ibsMunicipalRefPct });
    alertas.push(...al.notas);
    if (p.ano <= 2028) normas.add('ADCT127-LC214-344-347');
    else normas.add('EC132-TRANSICAO-2029-2033');
  }

  // Se houver overrides específicos de CBS/IBS
  const cbsPctEfetivo = p.overrides?.cbsPct !== undefined ? p.overrides.cbsPct : al.cbs;
  const ibsPctEfetivo = p.overrides?.ibsPct !== undefined ? p.overrides.ibsPct : al.ibs;
  const redPctEfetivo =
    p.overrides?.reducaoIbsCbsPct !== undefined ? p.overrides.reducaoIbsCbsPct : (it.pRedCbs ?? 0);
  const redIbsPctEfetivo =
    p.overrides?.reducaoIbsCbsPct !== undefined ? p.overrides.reducaoIbsCbsPct : (it.pRedIbs ?? 0);

  // No Simples Nacional Tradicional ou em 2026 Neutro (OT CFC 01/2026), IBS/CBS por fora são zero na operação regular
  const cobraIvaPorFora = regime !== 'simples' && !is2026Neutro;
  const c = cobraIvaPorFora ? pc(cbsPctEfetivo) * (1 - pc(redPctEfetivo)) : 0;
  const i = cobraIvaPorFora ? pc(ibsPctEfetivo) * (1 - pc(redIbsPctEfetivo)) : 0;

  // Se ST com cadeia encerrada (CST 60, CSOSN 500 ou ST retida), alíquota de saída é 0
  const isStSubstituido =
    it.cstIcms === '60' ||
    it.csosn === '500' ||
    (it.icmsStEntrada ?? 0) > 0 ||
    Boolean(p.temSt ?? it.temSt);

  const icmsSaidaEfetivoPct =
    p.overrides?.icmsVendaPct !== undefined
      ? p.overrides.icmsVendaPct
      : isStSubstituido
      ? 0
      : p.icmsSaidaPct;

  // DAS efetivo no Simples / Simples Híbrido (segregação aditiva ST + Monofásico CST 04 em DecimalHalfEven)
  const rbtSimples = p.rbt12Simples || 180000;
  const dasInfo =
    regime === 'simples' || regime === 'simples_hibrido'
      ? calcularDasEfetivo(marco, rbtSimples)
      : null;
  const cstPisItem = String(
    it.cstPisCofins ||
      (it as any).detalhesTributos?.cstPis ||
      (it as any).itemAuditado?.rawItem?.tributos?.cstPis ||
      ''
  ).trim();
  const ehMonofasicoItem = Boolean(
    p.pisCofinsMonofasico ??
      (it.pisCofinsMonofasico ||
        cstPisItem === '04' ||
        (it.ncm ? detectarMonofasiaPisCofins(it.ncm).ehMonofasico : false))
  );
  let dasPctAplicado = 0;
  if (regime === 'simples' && dasInfo) {
    const hasOverrideDas =
      p.overrides?.dasEfetivoPct !== undefined && p.overrides.dasEfetivoPct > 0;
    const dasBasePctDec = new DecimalHalfEven(
      hasOverrideDas ? p.overrides!.dasEfetivoPct! : dasInfo.dasEfetivoPct
    );
    const partIcms = new DecimalHalfEven(dasInfo.faixa.partilha_pct.icms || 0);
    const partPisCofins = new DecimalHalfEven(dasInfo.faixa.partilha_pct.pis || 0).plus(
      dasInfo.faixa.partilha_pct.cofins || 0
    );
    let pctDeduzir = new DecimalHalfEven(0);
    if (isStSubstituido) {
      pctDeduzir = pctDeduzir.plus(partIcms);
      alertas.push('Simples Nacional: parcela do ICMS segregada do DAS por Substituição Tributária.');
    }
    if (ehMonofasicoItem) {
      pctDeduzir = pctDeduzir.plus(partPisCofins);
      alertas.push('Simples Nacional: parcelas de PIS e COFINS segregadas do DAS por regime monofásico (CST 04).');
    }
    const fatorRestante = DecimalHalfEven.max(0, new DecimalHalfEven(100).minus(pctDeduzir)).div(100);
    dasPctAplicado = dasBasePctDec.mul(fatorRestante).toDecimalPlaces(4).toNumber();
  } else if (regime === 'simples_hibrido' && dasInfo) {
    const hasOverrideHibCustom =
      p.overrides?.dasReduzidoHibridoPct !== undefined &&
      p.overrides.dasReduzidoHibridoPct > 0 &&
      p.overrides.dasReduzidoHibridoPct !== dasInfo.dasReduzidoHibridoPct &&
      p.overrides.dasReduzidoHibridoPct !== dasInfo.dasReduzidoHibrido2027Pct;
    const hasOverrideDas =
      p.overrides?.dasEfetivoPct !== undefined && p.overrides.dasEfetivoPct > 0;
    const partIcms = new DecimalHalfEven(dasInfo.faixa.partilha_pct.icms || 0);
    const partPisCofins = new DecimalHalfEven(dasInfo.faixa.partilha_pct.pis || 0).plus(
      dasInfo.faixa.partilha_pct.cofins || 0
    );
    if (hasOverrideHibCustom) {
      let pctDeduzir = new DecimalHalfEven(0);
      if (isStSubstituido) {
        pctDeduzir = pctDeduzir.plus(partIcms);
      }
      if (ehMonofasicoItem) {
        pctDeduzir = pctDeduzir.plus(partPisCofins);
        alertas.push('Simples Híbrido: parcelas de PIS e COFINS segregadas por regime monofásico (CST 04).');
      }
      const fatorRestante = DecimalHalfEven.max(0, new DecimalHalfEven(100).minus(pctDeduzir)).div(100);
      dasPctAplicado = new DecimalHalfEven(p.overrides!.dasReduzidoHibridoPct!)
        .mul(fatorRestante)
        .toDecimalPlaces(4)
        .toNumber();
    } else {
      const dasBasePctDec = new DecimalHalfEven(
        hasOverrideDas ? p.overrides!.dasEfetivoPct! : dasInfo.dasEfetivoPct
      );
      let pctIcmsDed = new DecimalHalfEven(0);
      if (isStSubstituido || p.ano >= 2033) {
        pctIcmsDed = partIcms;
        if (isStSubstituido) {
          alertas.push('Simples Híbrido: parcela do ICMS segregada do DAS por Substituição Tributária.');
        }
      } else if (p.ano >= 2029) {
        pctIcmsDed = partIcms.mul((p.ano - 2028) * 10).div(100);
      }
      const pctPisDed = ehMonofasicoItem || p.ano >= 2027 ? partPisCofins : new DecimalHalfEven(0);
      if (ehMonofasicoItem) {
        alertas.push('Simples Híbrido: parcelas de PIS e COFINS segregadas por regime monofásico (CST 04).');
      }
      const pctDeduzir = pctIcmsDed.plus(pctPisDed);
      const fatorRestante = DecimalHalfEven.max(0, new DecimalHalfEven(100).minus(pctDeduzir)).div(100);
      dasPctAplicado = dasBasePctDec.mul(fatorRestante).toDecimalPlaces(4).toNumber();
    }
  }

  // Em 2026 Neutro no Real/Presumido, PIS/COFINS vigentes com exclusão do ICMS (Tema 69 STF)
  const icmsNominalDec =
    regime === 'simples' || regime === 'simples_hibrido' ? 0 : pc(icmsSaidaEfetivoPct) * al.icmsFator;
  let pisCofinsVendaNominalDec = 0;
  if (is2026Neutro && (regime === 'real' || regime === 'presumido') && !ehMonofasicoItem) {
    const padraoPc = regime === 'real' ? 9.25 : 3.65;
    pisCofinsVendaNominalDec = pc(
      p.overrides?.pisCofinsVendaPct !== undefined ? p.overrides.pisCofinsVendaPct : padraoPc
    );
  }
  const pisCofinsEfetivoSobreVenda = pisCofinsVendaNominalDec * (1 - icmsNominalDec);

  const a =
    regime === 'simples' || regime === 'simples_hibrido'
      ? pc(dasPctAplicado)
      : icmsNominalDec + pisCofinsEfetivoSobreVenda;

  const dataOperacaoIs = p.dataOperacao || it.dataFatoGerador;
  const isConsultaMp1399 =
    p.overrides?.isPct === undefined &&
    p.isSaidaPct === undefined &&
    it.ncm &&
    dataOperacaoIs
      ? consultarImpostoSeletivoMp1399({
          ncm: it.ncm,
          dataOperacao: dataOperacaoIs,
          ...(p.opcoesIsMp1399 || {}),
        })
      : undefined;

  const isPctResolvido =
    p.overrides?.isPct !== undefined
      ? p.overrides.isPct
      : p.isSaidaPct !== undefined
      ? p.isSaidaPct
      : isConsultaMp1399?.incide
      ? isConsultaMp1399.aliquotaFinalPct
      : 0;

  const s = pc(isPctResolvido);
  const q = it.quantidade;
  const dentro =
    regime === 'simples'
      ? false
      : (p.incluirIvaNaBaseIcms ?? marco.parametros.icms.base_inclui_iva_padrao);
  if (dentro && icmsNominalDec > 0 && cobraIvaPorFora) normas.add('SEFA-PR-CONS-48-2026');
  if (isPctResolvido > 0) {
    normas.add('IS-LC214');
    if (isConsultaMp1399?.incide) {
      alertas.push(`Imposto Seletivo MP nº 1.399/2026 (${isPctResolvido}%): ${isConsultaMp1399.motivo}`);
    }
  }
  if (regime === 'simples_hibrido') {
    alertas.push(gerarAlertaTravaSimplesHibridoArt41(p.recebeuRessarcimentoIbsCbsRecente));
  }
  if (isStSubstituido) {
    alertas.push('Mercadoria sujeita a ICMS-ST / retida anteriormente (CST 60/CSOSN 500): ICMS na saída zerado (cadeia encerrada).');
  }

  // --- Estimativa opcional de IVA de entrada em 2027+ antes do CPC 16 (garantindo Bloco A === Bloco B) ---
  const crtEmitStrSim = String(it.crtEmitente ?? '3').trim();
  const isFornecedorSimplesOuMeiSim =
    crtEmitStrSim !== 'simples_hibrido' &&
    (crtEmitStrSim === '1' ||
      crtEmitStrSim === '2' ||
      crtEmitStrSim === '4' ||
      (Boolean(it.csosn) && !it.cstIcms));
  const base =
    it.valorBrutoEntrada + (it.freteSeguroOutrasEntrada ?? 0) - (it.descontoIncondicionalEntrada ?? 0);
  const anoCompraSim = extrairAnoEntrada(it as Partial<ItemPreco> & Record<string, any>) ?? 0;
  const ehCompraPre2027Sim = anoCompraSim > 0 && anoCompraSim <= 2026;
  const ehCompra2026Vendida2027 = ehCompraPre2027Sim && p.ano >= 2027;
  let credCbsEst =
    isFornecedorSimplesOuMeiSim || ehCompraPre2027Sim ? 0 : (it.credCbsEntrada ?? 0);
  let credIbsEst =
    isFornecedorSimplesOuMeiSim || ehCompraPre2027Sim ? 0 : (it.credIbsEntrada ?? 0);
  let ivaPorFora =
    !isFornecedorSimplesOuMeiSim &&
    !ehCompraPre2027Sim &&
    !(p.vprodIncluiIbsCbs ?? marco.parametros.nfe.vprod_inclui_ibs_cbs);
  let estimado = false;
  if (ehCompra2026Vendida2027) {
    alertas.push(
      'DESCASAMENTO_ESTOQUE_TRANSICAO_2026_2027: Mercadoria adquirida em 2026 (ano-teste 0,1% IBS / 0,9% CBS não creditável) revendida em 2027+ sem crédito de IVA Dual na entrada (LC 214/2025 art. 348 § 2º).'
    );
  }
  if (
    !isFornecedorSimplesOuMeiSim &&
    !is2026Neutro &&
    !ehCompraPre2027Sim &&
    !it.estoqueAbertura &&
    (p.estimarIvaEntrada ?? true) &&
    credCbsEst === 0 &&
    credIbsEst === 0
  ) {
    const baseIva = Math.max(0, base - (it.credIcmsEntrada ?? 0));
    credCbsEst = r2(baseIva * c);
    credIbsEst = r2(baseIva * i);
    if (credCbsEst > 0 || credIbsEst > 0) {
      ivaPorFora = true;
      estimado = true;
      alertas.push(
        'IBS/CBS de entrada ESTIMADOS pelas alíquotas do ano; use o valor destacado na NF-e quando houver.'
      );
    }
  }

  // --- Composição Contábil do Custo de Aquisição Real (Bloco A === Bloco B) ---
  const itemParaCusto: ItemPreco = ehCompraPre2027Sim
    ? { ...it, credCbsEntrada: 0, credIbsEntrada: 0 }
    : estimado
    ? { ...it, credCbsEntrada: credCbsEst, credIbsEntrada: credIbsEst }
    : it;
  const compCusto = calcularCustoAquisicaoReal(itemParaCusto, regime, {
    documentoInidoneo: p.documentoInidoneo,
    destinoItem: p.destinoItem || it.destinacao,
    tipoEstabelecimento: p.tipoEstabelecimento || it.tipoEstabelecimento,
    ufOrigem: it.ufOrigem,
    ufDestino: p.uf || it.ufDestino,
    baseReduzidaSaidaPct: p.baseReduzidaSaidaPct ?? it.baseReduzidaSaidaPct,
    dataFatoGerador: it.dataFatoGerador || `${p.ano}-06-15`,
    ano: p.ano,
    politicaContabilIbsCbs2026: politica2026,
    statusExtincaoFornecedor: p.statusExtincaoFornecedor,
    vprodIncluiIbsCbs: !ivaPorFora,
    aproveitarCreditoIcms: p.aproveitarCreditoIcms,
    aproveitarCreditoIva: p.aproveitarCreditoIva,
    marco,
  });
  if (compCusto.glosado && compCusto.motivoGlosa) {
    alertas.push(compCusto.motivoGlosa);
  }
  if (compCusto.alertasFiscais) {
    alertas.push(...compCusto.alertasFiscais);
  }

  // --- motor 1: custeio de entrada unificado ao CPC 16 ---
  const desembolso =
    base +
    (it.ipiEntrada ?? 0) +
    (it.isEntrada ?? 0) +
    (it.icmsStEntrada ?? 0) +
    (it.iiEntrada ?? 0) +
    (!is2026Neutro && ivaPorFora ? credCbsEst + credIbsEst : 0);
  const custoPre = compCusto.custoUnitarioReal;

  const cr = creditoEstoqueAbertura(it, p, custoPre, marco);
  if (it.estoqueAbertura) {
    normas.add('LC214-381');
    normas.add('CPC16-R3');
    if (cr.modo === 'vp') normas.add('CPC12-AVP');
  }
  if (it.estoqueAbertura && !cr.elegivel) alertas.push(`Sem crédito de estoque: ${cr.motivo}.`);
  if (cr.elegivel && cr.modo === 'integral')
    alertas.push(
      `Crédito de estoque abatido do custo pelo valor nominal; o caixa só libera 1/${
        marco.parametros.credito_estoque.parcelas
      } por mês a partir do mês ${(p.mesApropriacao ?? 1) + 1}. VP = ${cr.valorPresente}.`
    );
  if (cr.elegivel)
    alertas.push('Devolução de item do estoque de abertura estorna o crédito presumido proporcional (art. 381).');
  const custoLiq = r2(custoPre - cr.aplicadoNoCusto);
  const custoFixo = p.custoFixoUnit ?? 0;
  const custoBase = r2(custoLiq + custoFixo);

  // --- motor 2: vProdLiq (sistema linear) ---
  const mg = pc(p.margemLiquidaPct);
  const dv = pc(p.despesasVariaveisPct ?? 0);
  // No Simples e Simples Híbrido, IRPJ/CSLL integram o DAS (não incidem por fora)
  const irPctEfetivo =
    regime === 'simples' || regime === 'simples_hibrido'
      ? 0
      : p.overrides?.irpjCsllEfetivoPct !== undefined
      ? p.overrides.irpjCsllEfetivoPct
      : p.irpjCsllPct ?? 0;
  const ir = pc(irPctEfetivo);
  const baseDv = p.baseDespesas ?? 'preco_final';
  const baseIr = p.baseIrpjCsll ?? 'receita_bruta';
  const ded = p.deducaoLegalBaseIva ?? 0;
  const co = coef(a, s, c + i, ded, dentro);
  const vl = r2(resolveVL(custoBase, mg, dv, ir, baseDv, baseIr, co));
  if ((1 + s) * vl < ded) throw new Error('Dedução legal maior que a base de IBS/CBS: revise deducaoLegalBaseIva.');

  // --- motor 3: tributos de saída em DecimalHalfEven (cascata exata IS -> CBS/IBS -> ICMS) ---
  const vlDec = new DecimalHalfEven(vl);
  const dedDec = new DecimalHalfEven(ded);
  const vISDec = vlDec.mul(s).toDecimalPlaces(2);
  const bcIvaDec = vlDec.plus(vISDec).minus(dedDec).toDecimalPlaces(2);
  const vCBSDec = cobraIvaPorFora ? bcIvaDec.mul(c).toDecimalPlaces(2) : new DecimalHalfEven(0);
  const vIBSDec = cobraIvaPorFora ? bcIvaDec.mul(i).toDecimalPlaces(2) : new DecimalHalfEven(0);

  const vIS = vISDec.toNumber();
  const bcIva = bcIvaDec.toNumber();
  const vCBS = vCBSDec.toNumber();
  const vIBS = vIBSDec.toNumber();

  let bcIcms = 0;
  let vICMS = 0;
  let vPisCofinsSaida2026 = 0;
  let tributosPorDentro = 0;

  if (a > 0) {
    const umMenosA = new DecimalHalfEven(1).minus(a);
    if (dentro) {
      const bcIcmsDec = vlDec.plus(vISDec).plus(vCBSDec).plus(vIBSDec).div(umMenosA).toDecimalPlaces(2);
      bcIcms = bcIcmsDec.toNumber();
    } else {
      const bcIcmsDec = vlDec.plus(vISDec).div(umMenosA).toDecimalPlaces(2);
      bcIcms = bcIcmsDec.toNumber();
    }
    if (regime === 'simples' || regime === 'simples_hibrido') {
      vICMS = 0;
      tributosPorDentro = new DecimalHalfEven(bcIcms).mul(a).toDecimalPlaces(2).toNumber();
    } else if (is2026Neutro && pisCofinsVendaNominalDec > 0) {
      vICMS = new DecimalHalfEven(bcIcms).mul(icmsNominalDec).toDecimalPlaces(2).toNumber();
      vPisCofinsSaida2026 = new DecimalHalfEven(bcIcms)
        .minus(vICMS)
        .mul(pisCofinsVendaNominalDec)
        .toDecimalPlaces(2)
        .toNumber();
      tributosPorDentro = new DecimalHalfEven(vICMS).plus(vPisCofinsSaida2026).toDecimalPlaces(2).toNumber();
    } else {
      vICMS = new DecimalHalfEven(bcIcms).mul(a).toDecimalPlaces(2).toNumber();
      tributosPorDentro = vICMS;
    }
  }

  // Fechamento matemático exato (0 centavos): vNF = vProdLiq + tributosPorDentro + vCBS + vIBS + vIS
  const precoFinalVenda = vlDec
    .plus(tributosPorDentro)
    .plus(vCBSDec)
    .plus(vIBSDec)
    .plus(vISDec)
    .toDecimalPlaces(2)
    .toNumber();

  // --- resultado econômico realizado (DRE unitária fechada em DecimalHalfEven) ---
  const dvVal = new DecimalHalfEven(baseDv === 'preco_final' ? precoFinalVenda : vl)
    .mul(dv)
    .toDecimalPlaces(2)
    .toNumber();
  const receitaBruta = new DecimalHalfEven(precoFinalVenda)
    .minus(vCBSDec)
    .minus(vIBSDec)
    .toDecimalPlaces(2)
    .toNumber();
  const irVal = new DecimalHalfEven(baseIr === 'receita_bruta' ? receitaBruta : vl)
    .mul(ir)
    .toDecimalPlaces(2)
    .toNumber();
  const lucro = vlDec
    .minus(custoBase)
    .minus(dvVal)
    .minus(irVal)
    .toDecimalPlaces(2)
    .toNumber();
  // Margem de Contribuição unificada (mcRes === mcRel): abate todos tributos sobre a venda, custo líquido, DV e IRPJ/CSLL
  const mc = vlDec
    .minus(custoLiq)
    .minus(dvVal)
    .minus(irVal)
    .toDecimalPlaces(2)
    .toNumber();
  const pisoDe = (cst: number) => r2(co.k * resolveVL(cst, 0, dv, ir, baseDv, baseIr, co) + co.m);
  const margemReal = vl > 0 ? (lucro / vl) * 100 : 0;
  if (Math.abs(margemReal - p.margemLiquidaPct) > 0.1)
    alertas.push(`Margem realizada ${r2(margemReal)}% difere do alvo por arredondamento fiscal.`);
  if (irPctEfetivo > 0) alertas.push(...alertasDeStatus(marco, ['LC224-PRESUMIDO']));
  if (cobraIvaPorFora) {
    alertas.push(...alertasDeStatus(marco, ['SPLIT-PAYMENT']).slice(0, 1));
  }
  if (dentro && icmsNominalDec > 0 && cobraIvaPorFora)
    alertas.push("ICMS 'por dentro' com IBS/CBS/IS na base (SEFA-PR Consulta 48/2026); outras UFs/liminares podem divergir.");

  // --- apuração e Split Payment (LC 214/25 arts. 31–35) ---
  const cuCbs = new DecimalHalfEven(compCusto.impostosARecuperar.creditoCbs).div(q).toDecimalPlaces(2).toNumber();
  const cuIbs = new DecimalHalfEven(compCusto.impostosARecuperar.creditoIbs).div(q).toDecimalPlaces(2).toNumber();
  const cuIcms = new DecimalHalfEven(compCusto.impostosARecuperar.creditoIcms).div(q).toDecimalPlaces(2).toNumber();
  const cbsLiq = new DecimalHalfEven(vCBS).minus(cuCbs).toDecimalPlaces(2).toNumber();
  const ibsLiq = new DecimalHalfEven(vIBS).minus(cuIbs).toDecimalPlaces(2).toNumber();
  const icmsLiq = new DecimalHalfEven(vICMS).minus(cuIcms).toDecimalPlaces(2).toNumber();
  const parcelas = marco.parametros.credito_estoque.parcelas;
  const quotasDisp = cr.elegivel ? Math.max(0, Math.min(parcelas, (p.mesVenda ?? 1) - (p.mesApropriacao ?? 1))) : 0;
  const disp = r2((cr.nominal * quotasDisp) / parcelas);

  const retencaoSplitPadraoBruto = cobraIvaPorFora ? r2(vCBS + vIBS) : 0;
  const retencaoSplitInteligenteLiquido = cobraIvaPorFora
    ? r2(Math.max(0, cbsLiq) + Math.max(0, ibsLiq))
    : 0;
  const entradaLiquidaContaBruto = r2(precoFinalVenda - retencaoSplitPadraoBruto);
  const entradaLiquidaContaInteligente = r2(precoFinalVenda - retencaoSplitInteligenteLiquido);
  const impactoCapitalGiroSplit = r2(retencaoSplitPadraoBruto - retencaoSplitInteligenteLiquido);

  // --- Perfil de Saída B2B x B2C e Crédito B2B transferível com fundamento legal ---
  const perfilSaidaEfetivo: PerfilClienteSaida | undefined =
    p.perfilSaida ??
    (p.destinatarioContribuinte === false
      ? 'B2C'
      : p.destinatarioContribuinte === true
      ? 'B2B'
      : undefined);
  const isB2C = perfilSaidaEfetivo === 'B2C';

  let creditoB2B = new DecimalHalfEven(vCBSDec).plus(vIBSDec).plus(vICMS).toDecimalPlaces(2).toNumber();
  let creditoB2bPercentualPct = r2((c + i + icmsNominalDec) * 100);
  let creditoB2bFundamentoLegal = 'Regime Regular (ICMS + IBS/CBS destacados)';

  if (isB2C) {
    creditoB2B = 0;
    creditoB2bPercentualPct = 0;
    creditoB2bFundamentoLegal =
      regime === 'simples'
        ? 'B2C Consumidor Final (CSOSN 102 — indFinal=1; sem transferência de crédito B2B)'
        : 'Operação B2C (Consumidor Final — indFinal=1; adquirente não aproveita crédito B2B)';
  } else if (regime === 'simples' && dasInfo) {
    const csosnNorm = String(it.csosn || '').trim();
    const semPermissaoCredSn =
      isStSubstituido ||
      (perfilSaidaEfetivo !== 'B2B' && ['500', '102', '103', '300', '400'].includes(csosnNorm)) ||
      (perfilSaidaEfetivo === 'B2B' && ['500', '103', '300', '400'].includes(csosnNorm));
    if (semPermissaoCredSn) {
      creditoB2B = 0;
      creditoB2bPercentualPct = 0;
      creditoB2bFundamentoLegal =
        isStSubstituido || csosnNorm === '500'
          ? 'CSOSN 500 (ST retida — sem transferência de crédito B2B)'
          : `CSOSN ${csosnNorm} (sem permissão de crédito — art. 23 LC 123/2006)`;
    } else {
      const pctCredSn = r2((dasInfo.faixa.partilha_pct.icms / 100) * dasInfo.dasEfetivoPct);
      creditoB2B = new DecimalHalfEven(precoFinalVenda)
        .mul(pctCredSn)
        .div(100)
        .toDecimalPlaces(2)
        .toNumber();
      creditoB2bPercentualPct = pctCredSn;
      creditoB2bFundamentoLegal =
        p.ano >= 2027
          ? `CSOSN 101 · ${pctCredSn.toFixed(2)}% (art. 23 LC 123/2006; crédito proporcional IBS/CBS no DAS art. 41 § 4º LC 214/2025)`
          : `CSOSN 101 · ${pctCredSn.toFixed(2)}% (art. 23 LC 123/2006)`;
    }
  } else if (regime === 'simples_hibrido') {
    creditoB2B = new DecimalHalfEven(vCBSDec).plus(vIBSDec).toDecimalPlaces(2).toNumber();
    creditoB2bPercentualPct = r2((c + i) * 100);
    creditoB2bFundamentoLegal = 'IBS/CBS integral por fora (art. 41 LC 214/2025)';
  }

  const comparativoSplit = calcularComparativoSplitPayment({
    vNF: precoFinalVenda,
    cbsValor: vCBS,
    ibsValor: vIBS,
    regime,
    anoApuracao: p.ano,
    quantidade: q,
  });

  const tribNaoRecupUnit = new DecimalHalfEven(compCusto.tributosNaoRecuperaveis.total)
    .div(q)
    .toDecimalPlaces(2)
    .toNumber();
  const credRecupUnit = new DecimalHalfEven(compCusto.impostosARecuperar.totalImpostosRecuperaveis)
    .div(q)
    .toDecimalPlaces(2)
    .toNumber();
  const ivaDualSemIs = new DecimalHalfEven(vCBSDec).plus(vIBSDec).toDecimalPlaces(2).toNumber();
  const memoriaCustoRegime = `Desembolso bruto R$ ${r2((compCusto.valorProdutoBruto - compCusto.descontosIncondicionais + compCusto.freteSeguroOutros + compCusto.tributosNaoRecuperaveis.total) / q).toFixed(2)}/un - Créditos recuperáveis R$ ${credRecupUnit.toFixed(2)}/un = Custo Real R$ ${compCusto.custoUnitarioReal.toFixed(2)}/un`;

  // Indicadores gerenciais e contábeis (mcUnit === mc):
  const custoUnit = compCusto.custoUnitarioReal;
  const mcUnit = mc;
  const cfTotais = p.custosFixosTotaisPeriodo ?? 0;
  const pecVolume = mcUnit > 0 && cfTotais > 0 ? r2(cfTotais / mcUnit) : 0;
  const pecValor = r2(pecVolume * precoFinalVenda);

  const vrl = r2(precoFinalVenda - dvVal);
  const requerImpairment = vrl < custoUnit;
  const provisaoUnit = requerImpairment ? r2(custoUnit - vrl) : 0;
  const tipoEst = p.tipoEstabelecimento || it.tipoEstabelecimento || 'comercio';
  const arbitramentoRir = r2(precoFinalVenda * (tipoEst === 'industria' ? 0.8 : 0.7));

  if (requerImpairment) {
    alertas.push(
      `Alerta de Impairment (CPC 16 / Lei 6.404/76): Valor Realizável Líquido (R$ ${vrl}) inferior ao Custo Real (R$ ${custoUnit}). Provisão de R$ ${provisaoUnit}/un.`
    );
  }

  const relMargens: RelatorioMargens = {
    regime,
    quantidade: q,
    custoAquisicaoReal: compCusto.custoAquisicaoReal,
    custoTotalReal: compCusto.custoAquisicaoReal,
    custoUnitarioReal: compCusto.custoUnitarioReal,
    tributosNaoRecuperaveisUnit: tribNaoRecupUnit,
    creditosRecuperaveisUnit: credRecupUnit,
    ...(regime === 'simples' || regime === 'simples_hibrido'
      ? { dasEfetivoAplicadoPct: dasPctAplicado }
      : {}),
    custoEfetivoClienteB2B: new DecimalHalfEven(precoFinalVenda)
      .minus(creditoB2B)
      .toDecimalPlaces(2)
      .toNumber(),
    perfilSaida: perfilSaidaEfetivo ?? 'B2B',
    memoriaCustoRegime,
    precoVendaLiquido: vl,
    tributosVendaPorDentro: tributosPorDentro,
    ivaDualPorFora: ivaDualSemIs,
    impostoSeletivoValor: vIS,
    outrosAcrescimosNota: 0,
    precoVendaFinalNota: precoFinalVenda,
    splitPaymentRetido: retencaoSplitInteligenteLiquido,
    retencaoSplitPadraoBruto,
    retencaoSplitInteligenteLiquido,
    entradaLiquidaContaBruto,
    entradaLiquidaContaInteligente,
    impactoCapitalGiroSplit,
    creditoTransferidoClienteB2B: creditoB2B,
    creditoB2bPercentualPct,
    creditoB2bFundamentoLegal,
    margemSugeridaPct: p.margemLiquidaPct,
    margemSugeridaValor: r2(vl * (p.margemLiquidaPct / 100)),
    despesasVariaveisValor: dvVal,
    despesasVariaveisPct: p.despesasVariaveisPct ?? 0,
    provisaoIrpjCsll: irVal,
    margemLiquidaValor: lucro,
    margemLiquidaPct: r2(margemReal),
    margemContribuicaoUnitaria: mcUnit,
    pontoEquilibrioContabil: {
      pecVolume,
      pecValor,
    },
    analiseVrlEArbitramento: {
      valorRealizavelLiquido: vrl,
      requerProvisaoImpairment: requerImpairment,
      valorProvisaoUnitaria: provisaoUnit,
      custoArbitradoRir2018: arbitramentoRir,
    },
  };

  // CFOP da Operação de Venda pelo Destinatário (respeita Perfil B2B x B2C e ST encerrada)
  const isVendaInterestadual = (p.uf || it.ufDestino || 'PR').toUpperCase() !== (it.ufOrigem || 'PR').toUpperCase();
  const cfopVenda = determinarCfopVendaDestinatario(
    {
      cstIcms: isStSubstituido ? '60' : (it.cstIcms || '00'),
      csosn: isStSubstituido ? '500' : it.csosn,
      temSt: isStSubstituido,
      icmsStEntrada: it.icmsStEntrada,
      ufOrigem: it.ufOrigem,
      ufDestino: p.uf || it.ufDestino,
    },
    p.uf || it.ufDestino,
    perfilSaidaEfetivo ? { perfilSaida: perfilSaidaEfetivo } : undefined
  );

  return {
    item: { codigo: it.codigo, descricao: it.descricao, ncm: it.ncm, cst: it.cst, cClassTrib: it.cClassTrib },
    ano: p.ano,
    aliquotasPct: {
      cbs: cobraIvaPorFora ? r2(c * 100) : 0,
      ibs: cobraIvaPorFora ? Math.round(i * 1e6) / 1e4 : 0,
      icms: regime === 'simples' || regime === 'simples_hibrido' ? r2(dasPctAplicado) : r2(icmsNominalDec * 100),
      is: r2(s * 100),
    },
    calendario: al.fonte,
    entrada: {
      desembolsoUnit: new DecimalHalfEven(desembolso).div(q).toDecimalPlaces(2).toNumber(),
      ivaEstimado: estimado,
      custoAntesCreditoEstoque: custoPre,
      creditoEstoque: cr,
      creditoCbsUnit: cuCbs,
      creditoIbsUnit: cuIbs,
      creditoIcmsUnit: cuIcms,
      custoLiquido: r2(custoLiq),
      custoBase: r2(custoBase),
    },
    preco: {
      vProdLiq: vl,
      vIS,
      vBcIbsCbs: cobraIvaPorFora ? r2(bcIva) : 0,
      vCBS,
      vIBS,
      vBcIcms: bcIcms,
      vICMS,
      precoFinal: precoFinalVenda,
      markupSobreCustoLiquido: custoLiq > 0 ? Math.round((precoFinalVenda / custoLiq) * 1e4) / 1e4 : null,
    },
    resultado: {
      despesasVariaveis: dvVal,
      irpjCsll: irVal,
      lucroLiquido: lucro,
      margemRealizadaPct: r2(margemReal),
      margemContribuicaoUnit: mc,
      indiceMcPct: vl > 0 ? r2((mc / vl) * 100) : 0,
      precoPisoLucroZero: pisoDe(custoBase),
      precoPisoContribuicao: pisoDe(custoLiq),
      cargaIndiretaPctPreco: precoFinalVenda > 0 ? r2(((vCBS + vIBS + tributosPorDentro + vIS) / precoFinalVenda) * 100) : 0,
    },
    apuracaoCaixa: {
      cbsLiquidoCorrente: r2(cbsLiq),
      ibsLiquidoCorrente: r2(ibsLiq),
      icmsLiquido: r2(icmsLiq),
      cbsEconomicoAposCreditoEstoque: r2(cbsLiq - cr.nominal),
      cbsCaixaNoMesDaVenda: r2(Math.max(0, cbsLiq - disp)),
      creditoEstoqueDisponivelNoMes: disp,
      retencaoSplitIva: retencaoSplitInteligenteLiquido,
      retencaoSplitPadraoBruto,
      retencaoSplitInteligenteLiquido,
      entradaLiquidaConta: entradaLiquidaContaInteligente,
      entradaLiquidaContaBruto,
      entradaLiquidaContaInteligente,
      impactoCapitalGiroSplit,
    },
    baseLegal: citar(marco, [...normas]),
    alertas: [...new Set(alertas)],
    composicaoCusto: compCusto,
    relatorioMargens: relMargens,
    comparativoSplitPayment: comparativoSplit,
    cfopVendaDestinatario: cfopVenda,
  };
}

export function resumir(r: ResultadoDetalhado): ResultadoResumido {
  const top = r.alertas.slice(0, 3);
  return {
    item: `${r.item.codigo} — ${r.item.descricao}`,
    ano: r.ano,
    custoLiquido: r.entrada.custoLiquido,
    vProdLiq: r.preco.vProdLiq,
    precoFinal: r.preco.precoFinal,
    tributosSaida: { vCBS: r.preco.vCBS, vIBS: r.preco.vIBS, vICMS: r.preco.vICMS, vIS: r.preco.vIS },
    lucroLiquido: r.resultado.lucroLiquido,
    margemRealizadaPct: r.resultado.margemRealizadaPct,
    precoPisoLucroZero: r.resultado.precoPisoLucroZero,
    cbsCaixaMesVenda: r.apuracaoCaixa.cbsCaixaNoMesDaVenda,
    alertas: r.alertas.length > 3 ? [...top, `… (+${r.alertas.length - 3}; use modo detalhado)`] : top,
  };
}

/** API única: resumido (padrão) ou detalhado. */
export function precificar(
  it: ItemPreco,
  p: ParamsPreco,
  ctx: Ctx,
  modo: 'resumido' | 'detalhado' = 'resumido'
): ResultadoResumido | ResultadoDetalhado {
  const r = simular(it, p, ctx);
  return modo === 'detalhado' ? r : resumir(r);
}

/** Compara os 4 regimes tributários para o mesmo item e cenário de preço com parâmetros fiéis a cada regime. */
export function compararQuatroRegimes(it: ItemPreco, p: ParamsPreco, ctx: Ctx): ComparativoRegimesResultado {
  const regimes: RegimeTributario[] = ['simples', 'simples_hibrido', 'presumido', 'real'];
  const res: Partial<Record<RegimeTributario, RelatorioMargens>> = {};
  const regimeBase = p.regime || 'presumido';
  const tipoEstab = p.tipoEstabelecimento || it.tipoEstabelecimento || 'comercio';
  const irpjPresumidoPadrao = irpjCsllPresumidoPct(ctx.marco, tipoEstab);
  const tribDestacados = resolverTributosDestacadosEntrada(it as any);
  const itemNormalizado: ItemPreco = {
    ...it,
    credIcmsEntrada: tribDestacados.credIcmsEntrada,
    credPisCofinsEntrada: tribDestacados.credPisCofinsEntrada,
    credCbsEntrada: tribDestacados.credCbsEntrada,
    credIbsEntrada: tribDestacados.credIbsEntrada,
  };

  for (const reg of regimes) {
    const ovrReg: Partial<AliquotasSugeridas> | undefined = p.overrides
      ? {
          ...p.overrides,
          dasEfetivoPct: reg === regimeBase ? p.overrides.dasEfetivoPct : undefined,
          dasReduzidoHibridoPct: reg === regimeBase ? p.overrides.dasReduzidoHibridoPct : undefined,
          irpjCsllEfetivoPct:
            reg === regimeBase
              ? p.overrides.irpjCsllEfetivoPct
              : reg === 'presumido'
              ? irpjPresumidoPadrao
              : reg === 'real'
              ? 4.8
              : 0,
          pisCofinsCompraPct: reg === regimeBase ? p.overrides.pisCofinsCompraPct : undefined,
          pisCofinsVendaPct: reg === regimeBase ? p.overrides.pisCofinsVendaPct : undefined,
        }
      : undefined;

    const irpjReg =
      reg === 'simples' || reg === 'simples_hibrido'
        ? 0
        : reg === regimeBase && p.irpjCsllPct !== undefined
        ? p.irpjCsllPct
        : reg === 'presumido'
        ? irpjPresumidoPadrao
        : 4.8;

    const r = simular(
      itemNormalizado,
      {
        ...p,
        regime: reg,
        irpjCsllPct: irpjReg,
        overrides: ovrReg,
      },
      ctx
    );
    if (r.relatorioMargens) {
      res[reg] = r.relatorioMargens;
    }
  }

  const list = Object.values(res) as RelatorioMargens[];
  const bestMargem = [...list].sort((a, b) => b.margemLiquidaValor - a.margemLiquidaValor)[0];
  const bestB2B = [...list].sort((a, b) => b.creditoTransferidoClienteB2B - a.creditoTransferidoClienteB2B)[0];

  // Análise aprofundada do Simples Híbrido com Ponto de Inflexão (Break-even)
  const relSimples = res['simples'];
  const faturamentoEstimado = (relSimples?.precoVendaFinalNota ?? 100) * (it.quantidade > 0 ? it.quantidade : 1);
  const comprasEstimadas = it.valorBrutoEntrada;
  const dasCompPct =
    p.overrides?.dasEfetivoPct !== undefined && p.overrides.dasEfetivoPct > 0
      ? p.overrides.dasEfetivoPct
      : calcularDasEfetivo(ctx.marco, p.rbt12Simples || 180000).dasEfetivoPct;
  const analiseHibrido = calcularDetalhamentoSimplesHibrido({
    ano: p.ano,
    faturamentoMensal: faturamentoEstimado,
    aliquotaDasEfetivaPct: dasCompPct,
    comprasInsumosMercadorias: comprasEstimadas,
    aliquotaMediaCreditoEntradaPct: (p.overrides?.cbsPct ?? 10.4) + (p.overrides?.ibsPct ?? 0.1),
    aliquotaIbsCbsVendaPct: (p.overrides?.cbsPct ?? 10.4) + (p.overrides?.ibsPct ?? 0.1),
    marco: ctx.marco,
  });

  return {
    regimes: res as Record<RegimeTributario, RelatorioMargens>,
    melhorMargemLiquida: {
      regime: bestMargem.regime,
      margemLiquidaValor: bestMargem.margemLiquidaValor,
      margemLiquidaPct: bestMargem.margemLiquidaPct,
    },
    melhorCompetitividadeB2B: {
      regime: bestB2B.regime,
      creditoTransferido: bestB2B.creditoTransferidoClienteB2B,
      custoEfetivoClienteB2B: r2(bestB2B.precoVendaFinalNota - bestB2B.creditoTransferidoClienteB2B),
    },
    analiseSimplesHibrido: analiseHibrido,
    alertaTravaSaidaSimplesHibrido: gerarAlertaTravaSimplesHibridoArt41(
      p.recebeuRessarcimentoIbsCbsRecente
    ),
    vedacaoSaidaSimplesHibridoAtiva: Boolean(p.recebeuRessarcimentoIbsCbsRecente),
  };
}

/** Trajetória 2027-2033 de um item RECORRENTE (sem crédito de estoque): a regra que muda é o calendário. */
export function trajetoria(
  it: ItemPreco,
  p: ParamsPreco,
  ctx: Ctx,
  anos: number[] = [2027, 2028, 2029, 2030, 2031, 2032, 2033]
) {
  return anos.map((ano) => {
    const r = simular({ ...it, estoqueAbertura: false }, { ...p, ano }, ctx);
    return {
      ano,
      precoFinal: r.preco.precoFinal,
      vProdLiq: r.preco.vProdLiq,
      vCBS: r.preco.vCBS,
      vIBS: r.preco.vIBS,
      vICMS: r.preco.vICMS,
      cargaIndiretaPctPreco: r.resultado.cargaIndiretaPctPreco,
      alertas: r.alertas,
    };
  });
}

export function determinarCfopVendaDestinatario(
  item: { cstIcms?: string; csosn?: string; temSt?: boolean; icmsStEntrada?: number; ufOrigem?: string; ufDestino?: string },
  ufDestinoOperacao?: string,
  opts?: { perfilSaida?: PerfilClienteSaida; destinatarioContribuinte?: boolean }
): string {
  const isSt =
    item.cstIcms === '60' ||
    item.csosn === '500' ||
    (item.icmsStEntrada ?? 0) > 0 ||
    Boolean(item.temSt);

  const ufDest = (ufDestinoOperacao || item.ufDestino || 'PR').toUpperCase();
  const ufOrig = (item.ufOrigem || 'PR').toUpperCase();
  const isInterestadual = ufDest !== ufOrig;

  if (opts?.perfilSaida !== undefined || opts?.destinatarioContribuinte !== undefined) {
    const isB2C = opts.perfilSaida === 'B2C' || opts.destinatarioContribuinte === false;
    if (!isInterestadual) {
      return isSt ? '5405' : '5102';
    }
    if (isSt) {
      return '6404';
    }
    return isB2C ? '6108' : '6102';
  }

  return determinarCfop({
    operacao: isInterestadual ? 'interestadual' : 'interna',
    natureza: 'saida',
    finalidade: 'comercializacao',
    cst: isSt ? '60' : (item.cstIcms || '00'),
    temSt: isSt,
  });
}


/** Cronograma AGREGADO do crédito de estoque da empresa (soma de itens x quantidades) — nível em que a apuração acontece. */
export function cronogramaEstoqueAgregado(itens: { quantidade: number; resultado: ResultadoDetalhado }[]) {
  const porMes = new Map<number, number>();
  let nominal = 0,
    vp = 0;
  for (const { quantidade, resultado } of itens) {
    const ce = resultado.entrada.creditoEstoque;
    if (!ce.elegivel) continue;
    nominal += ce.nominal * quantidade;
    vp += ce.valorPresente * quantidade;
    for (const c of ce.cronograma)
      porMes.set(c.mesRelJan2027, (porMes.get(c.mesRelJan2027) ?? 0) + c.valorUnit * quantidade);
  }
  return {
    nominal: r2(nominal),
    valorPresente: r2(vp),
    parcelas: [...porMes.entries()]
      .sort((x, y) => x[0] - y[0])
      .map(([mes, valor]) => ({ mesRelJan2027: mes, valor: r2(valor) })),
  };
}

/** Ponte com o app: preenche IS (ad valorem) e reduções a partir do NCM (Record8) e do cClassTrib escolhido. */
export function paramsDoClassificador(
  rec: Pick<Record8, 'is' | 'adv' | 'are' | 'ncm'> | undefined,
  ct: ClassTrib | undefined,
  marco: MarcoLegal
) {
  const red = reducaoDoClassTrib(ct, marco);
  const alertas: string[] = [];
  if (rec?.is == null) alertas.push('NCM ainda não consultado na tabela oficial do IS — confirme na Calculadora da RFB.');
  if (rec?.is === 1 && rec.adv == null && rec.are == null)
    alertas.push(
      'NCM com IS, mas sem alíquota na tabela: os campos adv/are chegam no dataset frio (aguarde ds.pronto) — o motor está usando IS = 0%.'
    );
  if (rec?.are != null) alertas.push(`IS ad rem (${rec.are} por unidade) NÃO é modelado: o motor aplica só o ad valorem.`);
  if (red.origem === 'nenhuma' && ct && ct.red)
    alertas.push(
      `cClassTrib ${ct.c} tem redução na tabela oficial mas o percentual não pôde ser derivado — informe pRedCbs/pRedIbs.`
    );
  return { isSaidaPct: rec?.is === 1 ? rec.adv ?? 0 : 0, pRedCbs: red.cbs, pRedIbs: red.ibs, alertas };
}

// ------------------------------------------------------------------
// Sub-etapa 18.5: Re-exportações do Núcleo Dual-Stack PR 2026–2027
// ------------------------------------------------------------------
export * from './engine/precificacao-pr-2027';
