import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { loadReforma } from '../lib/data.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import { calcularCustoItemCPC16 } from '../lib/custos.ts';
import {
  calcularComparativoSplitPayment,
  calcularCustoAquisicaoReal,
  compararQuatroRegimes,
  resolverTributosDestacadosEntrada,
  simular,
  sugerirAliquotasPrecificacao,
} from '../lib/precificacao.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';
import { gerarHtmlLaudoPrecificacao } from '../components/precificar/precificar-laudo-html.ts';
import { calcularBeneficiosFiscaisItem } from '../components/Precificar.tsx';
import PrecificarSplitPaymentCard from '../components/precificar/PrecificarSplitPaymentCard.tsx';
import PrecificarDualStack2027Card from '../components/precificar/PrecificarDualStack2027Card.tsx';

globalThis.fetch = async (u) => {
  const rel = String(u).split('?v=')[0].replace(/^\//, '');
  try {
    const t = await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};

const reforma = await loadReforma();
const marco = await loadMarcoLegal();
const ctx = { reforma, marco };

function diffZeroCentavos(a, b) {
  return new DecimalHalfEven(a).minus(b).toDecimalPlaces(2).toNumber();
}

// ════════════════════════════════════════════════════════════════════════════
// E3-1: FECHAMENTO MATEMÁTICO BLOCO B (0 CENTAVOS) & ESCALA DOS 4 REGIMES
// ════════════════════════════════════════════════════════════════════════════

test('E3-1: Fechamento exato (0 centavos) no Bloco B (com IS e DRE) e zero inflação em CRT 1 ST (itens 285, 267, 1) + créditos em CRT 3 (17453)', () => {
  // 1) Item 285: Cerveja (2203.00.00) em 2027, fornecedor CRT 1 com ST (CSOSN 500), vProd = 28,00, IS 4,2% MP 1.399/26
  const cerveja285 = {
    codigo: '285',
    descricao: 'Cerveja Pilsen 600ml',
    ncm: '22030000',
    crtEmitente: '1',
    csosn: '500',
    cfopEntradaMapeado: '1403',
    temSt: true,
    quantidade: 1,
    valorBrutoEntrada: 28.0,
    credIcmsEntrada: 0,
  };

  const simCerveja = simular(
    cerveja285,
    {
      ano: 2027,
      regime: 'real',
      uf: 'PR',
      dataOperacao: '2027-06-15',
      margemLiquidaPct: 20,
      despesasVariaveisPct: 5.2,
      irpjCsllPct: 4.8,
      icmsSaidaPct: 0,
      temSt: true,
      incluirIvaNaBaseIcms: true,
    },
    ctx
  );

  assert.equal(simCerveja.aliquotasPct.is, 4.2, 'IS MP 1.399/2026 deve incidir em 4,2% para 22030000 em 2027-06-15');
  assert.ok(simCerveja.preco.vIS > 0, 'vIS deve ser explícito e > 0');
  assert.equal(
    simCerveja.relatorioMargens.ivaDualPorFora,
    new DecimalHalfEven(simCerveja.preco.vCBS).plus(simCerveja.preco.vIBS).toDecimalPlaces(2).toNumber(),
    'ivaDualPorFora deve conter apenas CBS + IBS, separando vIS'
  );
  assert.equal(simCerveja.relatorioMargens.impostoSeletivoValor, simCerveja.preco.vIS);

  const somaNotaCerveja = new DecimalHalfEven(simCerveja.preco.vProdLiq)
    .plus(simCerveja.relatorioMargens.tributosVendaPorDentro)
    .plus(simCerveja.preco.vCBS)
    .plus(simCerveja.preco.vIBS)
    .plus(simCerveja.preco.vIS)
    .toDecimalPlaces(2)
    .toNumber();
  assert.equal(
    diffZeroCentavos(somaNotaCerveja, simCerveja.preco.precoFinal),
    0,
    'Identidade vNF deve fechar com 0 centavos de diferença incluindo IS'
  );

  const fechamentoDreCerveja = new DecimalHalfEven(simCerveja.preco.vProdLiq)
    .minus(simCerveja.relatorioMargens.custoUnitarioReal)
    .minus(simCerveja.resultado.despesasVariaveis)
    .minus(simCerveja.resultado.irpjCsll)
    .toDecimalPlaces(2)
    .toNumber();
  assert.equal(
    diffZeroCentavos(fechamentoDreCerveja, simCerveja.resultado.lucroLiquido),
    0,
    'DRE unitária deve fechar exatamente com Despesas Variáveis explícitas (0 centavos)'
  );

  const compCerveja = compararQuatroRegimes(
    cerveja285,
    {
      ano: 2027,
      regime: 'simples',
      uf: 'PR',
      dataOperacao: '2027-06-15',
      margemLiquidaPct: 20,
      despesasVariaveisPct: 5,
      icmsSaidaPct: 0,
      temSt: true,
    },
    ctx
  );
  for (const reg of ['simples', 'simples_hibrido', 'presumido', 'real']) {
    assert.equal(
      compCerveja.regimes[reg].custoUnitarioReal,
      28.0,
      `Cerveja CRT 1 ST não pode inflacionar custo no regime ${reg}`
    );
  }

  // 2) Item 267: Apresuntado (2027), CRT 1 com ST (CSOSN 500), vProd = 64,74
  const apresuntado267 = {
    codigo: '267',
    descricao: 'Apresuntado Fatiado',
    ncm: '16024900',
    crtEmitente: '1',
    csosn: '500',
    temSt: true,
    quantidade: 1,
    valorBrutoEntrada: 64.74,
  };
  const compApres = compararQuatroRegimes(
    apresuntado267,
    { ano: 2027, regime: 'simples', uf: 'PR', margemLiquidaPct: 20, despesasVariaveisPct: 5, icmsSaidaPct: 0, temSt: true },
    ctx
  );
  for (const reg of ['simples', 'simples_hibrido', 'presumido', 'real']) {
    assert.equal(
      compApres.regimes[reg].custoUnitarioReal,
      64.74,
      `Apresuntado CRT 1 ST deve manter 64,74 em ${reg}`
    );
  }

  // 3) Item 1: Pão Francês (1905.90.90), 2029, Qtd 18, CRT 1 com ST / CFOP 1403, vProd = 197,10 (Unit 10,95)
  const pao1 = {
    codigo: '1',
    descricao: 'Pão Francês',
    ncm: '19059090',
    crtEmitente: '1',
    csosn: '500',
    cfopEntradaMapeado: '1403',
    temSt: true,
    quantidade: 18,
    valorBrutoEntrada: 197.1,
  };
  const compPao = compararQuatroRegimes(
    pao1,
    { ano: 2029, regime: 'simples', uf: 'PR', margemLiquidaPct: 25, despesasVariaveisPct: 5, icmsSaidaPct: 0, temSt: true },
    ctx
  );
  for (const reg of ['simples', 'simples_hibrido', 'presumido', 'real']) {
    assert.equal(compPao.regimes[reg].custoTotalReal, 197.1, `Custo total lote do Pão deve ser 197,10 em ${reg}`);
    assert.equal(compPao.regimes[reg].custoUnitarioReal, 10.95, `Custo unitário do Pão deve ser 10,95 em ${reg}`);
    assert.equal(compPao.regimes[reg].quantidade, 18);
  }

  // Verificar também calcularCustoItemCPC16 para CRT 1 ST com suposto vCBS/vIBS residual
  const cpcSnSt = calcularCustoItemCPC16(
    {
      index: 1,
      cProd: '1',
      xProd: 'Pão Francês',
      ncm: '19059090',
      cfop: '5405',
      uCom: 'KG',
      qCom: 18,
      vUnCom: 10.95,
      vProd: 197.1,
      vDesc: 0,
      vFrete: 0,
      vSeg: 0,
      vOutro: 0,
      crtEmitente: '1',
      tributos: { csosn: '500', vICMS: 0, vPIS: 0, vCOFINS: 0, vCBS: 10, vIBS: 1 },
      ncmValidoSiscomex: true,
      sensivelParaAuditoria: false,
    },
    { regime: 'real', destinacao: 'comercializacao', anoBase: 2029 }
  );
  assert.equal(cpcSnSt.custoTotalReal, 197.1);
  assert.equal(cpcSnSt.custoUnitarioReal, 10.95);

  // 4) Item 17453: Cloro Pastilha (3808.94.19), CRT 3 fora da ST, vProd = 105,61, vICMS = 20,59 destacado em detalhesTributos mesmo com credIcmsEntrada = 0
  const cloro17453 = {
    codigo: '17453',
    descricao: 'Cloro Pastilha 200g Piscina',
    ncm: '38089419',
    crtEmitente: '3',
    cstIcms: '00',
    temSt: false,
    quantidade: 1,
    valorBrutoEntrada: 105.61,
    credIcmsEntrada: 0,
    credPisCofinsEntrada: 0,
    detalhesTributos: {
      vICMS: 20.59,
      vPIS: 1.4,
      vCOFINS: 6.46,
    },
  };
  const tribResolvidos = resolverTributosDestacadosEntrada(cloro17453);
  assert.equal(tribResolvidos.credIcmsEntrada, 20.59);
  assert.equal(tribResolvidos.credPisCofinsEntrada, 7.86);

  const compCloro2029 = compararQuatroRegimes(
    cloro17453,
    { ano: 2029, regime: 'simples', uf: 'PR', margemLiquidaPct: 20, despesasVariaveisPct: 5, icmsSaidaPct: 19.5, temSt: false },
    ctx
  );
  assert.equal(compCloro2029.regimes.simples.custoUnitarioReal, 105.61);
  assert.equal(compCloro2029.regimes.simples_hibrido.custoUnitarioReal, 105.61);
  assert.equal(compCloro2029.regimes.presumido.custoUnitarioReal, 85.02);
  assert.equal(compCloro2029.regimes.real.custoUnitarioReal, 85.02);
  assert.ok(compCloro2029.regimes.real.custoUnitarioReal < compCloro2029.regimes.simples.custoUnitarioReal);

  const compCloro2026 = compararQuatroRegimes(
    cloro17453,
    { ano: 2026, regime: 'simples', uf: 'PR', margemLiquidaPct: 20, despesasVariaveisPct: 5, icmsSaidaPct: 19.5, temSt: false },
    ctx
  );
  assert.equal(compCloro2026.regimes.simples.custoUnitarioReal, 105.61);
  assert.equal(compCloro2026.regimes.presumido.custoUnitarioReal, 85.02);
  assert.equal(compCloro2026.regimes.real.custoUnitarioReal, 77.16);
  assert.ok(compCloro2026.regimes.real.custoUnitarioReal < compCloro2026.regimes.presumido.custoUnitarioReal);

  // Sugestão automática de alíquotas também aciona MP 1.399 para NCM 22030000 em 2027 sem dadosNcm.adv
  const sugCerveja = sugerirAliquotasPrecificacao({
    ncm: '22030000',
    ano: 2027,
    regime: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    marco,
    dadosReforma: reforma,
    dataFatoGerador: '2027-06-15',
  });
  assert.equal(sugCerveja.aliquotasSugeridas.isPct, 4.2);
});

// ════════════════════════════════════════════════════════════════════════════
// E3-2: DEMONSTRAÇÃO EXPLÍCITA "COM SPLIT PAYMENT × SEM SPLIT PAYMENT"
// ════════════════════════════════════════════════════════════════════════════

test('E3-2: calcularComparativoSplitPayment em 2026, 2027 (10,5%), 2029 e Simples Tradicional', () => {
  // 1) Ano 2026 -> não aplicável
  const sp2026 = calcularComparativoSplitPayment({
    vNF: 100.0,
    cbsValor: 0.9,
    ibsValor: 0.1,
    regime: 'real',
    anoApuracao: 2026,
    quantidade: 10,
  });
  assert.equal(sp2026.aplicavel, false);
  assert.equal(sp2026.comSplitPayment.splitRetidoBancarioUnit, 0);
  assert.equal(sp2026.comSplitPayment.valorLiquidoRecebidoNoAtoUnit, 100);
  assert.equal(sp2026.comSplitPayment.statusCreditoClienteB2B, 'NAO_APLICAVEL');

  // 2) Ano 2027 Regime Regular (CBS 10,4% + IBS 0,1% -> ex.: vCBS = 10,40 + vIBS = 0,10 = 10,50 em vProdLiq = 100)
  const sp2027 = calcularComparativoSplitPayment({
    vNF: 135.34,
    cbsValor: 10.4,
    ibsValor: 0.1,
    regime: 'presumido',
    anoApuracao: 2027,
    quantidade: 5,
  });
  assert.equal(sp2027.aplicavel, true);
  assert.equal(sp2027.comSplitPayment.splitRetidoBancarioUnit, 10.5);
  assert.equal(sp2027.comSplitPayment.valorLiquidoRecebidoNoAtoUnit, 124.84);
  assert.equal(sp2027.comSplitPayment.saldoIbsCbsGuiaVencimentoUnit, 0);
  assert.equal(sp2027.comSplitPayment.statusCreditoClienteB2B, 'APROPRIAVEL_IMEDIATO_ART_27');

  assert.equal(sp2027.semSplitPayment.splitRetidoBancarioUnit, 0);
  assert.equal(sp2027.semSplitPayment.valorLiquidoRecebidoNoAtoUnit, 135.34);
  assert.equal(sp2027.semSplitPayment.saldoIbsCbsGuiaVencimentoUnit, 10.5);
  assert.equal(sp2027.semSplitPayment.statusCreditoClienteB2B, 'A_APROPRIAR_AGUARDANDO_EXTINCAO_ART_47');

  assert.equal(sp2027.deltaCaixaImediatoUnit, -10.5);
  assert.equal(sp2027.comSplitPayment.splitRetidoBancarioLote, 52.5);
  assert.equal(sp2027.deltaCaixaImediatoLote, -52.5);

  // 3) Ano 2027 Simples Híbrido -> aplicável
  const spHib = calcularComparativoSplitPayment({
    vNF: 120.0,
    cbsValor: 10.4,
    ibsValor: 0.1,
    regime: 'simples_hibrido',
    anoApuracao: 2027,
    quantidade: 2,
  });
  assert.equal(spHib.aplicavel, true);
  assert.equal(spHib.comSplitPayment.splitRetidoBancarioUnit, 10.5);

  // 4) Ano 2029 Regime Regular
  const sp2029 = calcularComparativoSplitPayment({
    vNF: 150.0,
    cbsValor: 8.8,
    ibsValor: 1.77,
    regime: 'real',
    anoApuracao: 2029,
    quantidade: 3,
  });
  assert.equal(sp2029.aplicavel, true);
  assert.equal(sp2029.comSplitPayment.splitRetidoBancarioUnit, 10.57);
  assert.equal(sp2029.comSplitPayment.valorLiquidoRecebidoNoAtoUnit, 139.43);

  // 5) Simples Tradicional em 2027 -> não aplicável (DAS)
  const spSimples = calcularComparativoSplitPayment({
    vNF: 100.0,
    cbsValor: 8.8,
    ibsValor: 0.1,
    regime: 'simples',
    anoApuracao: 2027,
    quantidade: 4,
  });
  assert.equal(spSimples.aplicavel, false);
  assert.match(spSimples.motivoLegal, /Simples Nacional Tradicional/i);
  assert.equal(spSimples.comSplitPayment.splitRetidoBancarioUnit, 0);
  assert.equal(spSimples.semSplitPayment.saldoIbsCbsGuiaVencimentoUnit, 0);
});

// ════════════════════════════════════════════════════════════════════════════
// E3-3: LAUDO HTML (XSS, CSOSN 500, SPLIT), UI JSDOM (0 act) E DEP-1
// ════════════════════════════════════════════════════════════════════════════

test('E3-3: Laudo HTML seguro (esc), Com Split x Sem Split, CSOSN 500, crédito B2B e card Simples Híbrido dinâmico', () => {
  const itemSnSt = {
    codigo: '285',
    descricao: 'Cerveja Especial <script>alert("xss")</script>',
    ncm: '22030000',
    crtEmitente: '1',
    csosn: '500',
    cfop: '5405',
    temSt: true,
    quantidade: 12,
    valorBrutoEntrada: 336.0,
  };
  const paramsSn = {
    ano: 2027,
    regime: 'simples',
    uf: 'PR',
    dataOperacao: '2027-06-15',
    margemLiquidaPct: 20,
    despesasVariaveisPct: 5,
    icmsSaidaPct: 0,
    rbt12Simples: 360000,
    temSt: true,
  };
  const resSn = simular(itemSnSt, paramsSn, ctx);
  const compSn = compararQuatroRegimes(itemSnSt, paramsSn, ctx);
  const compCustoSn = calcularCustoAquisicaoReal(itemSnSt, 'simples', { marco, ano: 2027 });
  const benSn = calcularBeneficiosFiscaisItem({
    ncm: '22030000',
    csosn: '500',
    temSt: true,
    ufOrigem: 'PR',
    ufDestino: 'PR',
    convenioIcmsSelecionado: 'auto',
    destinacao: 'comercializacao',
    regime: 'simples',
    valorProdutoBruto: 336.0,
    marco,
    ano: 2027,
  });

  // Crédito B2B em Simples CSOSN 500 deve ser R$ 0,00 com fundamento legal
  assert.equal(resSn.relatorioMargens.creditoTransferidoClienteB2B, 0);
  assert.match(resSn.relatorioMargens.creditoB2bFundamentoLegal || '', /CSOSN 500/i);

  // Benefício ICMS no Simples ST deve marcar CSOSN 500 e FCP 0%
  assert.equal(benSn.icms.cstIcmsSugerido, '500');
  assert.equal(benSn.icms.fcpDestinoPct, 0);

  // Simples CSOSN 101 exibe percentual e fundamento legal
  const resSn101 = simular(
    { ...itemSnSt, csosn: '101', temSt: false },
    { ...paramsSn, temSt: false },
    ctx
  );
  assert.ok(resSn101.relatorioMargens.creditoTransferidoClienteB2B > 0);
  assert.match(resSn101.relatorioMargens.creditoB2bFundamentoLegal || '', /CSOSN 101.*art\.\s*23/i);

  const analiseHib = {
    ano: 2027,
    fatorExpurgoDasPct: 18,
    aliquotaDasOriginalPct: 5.65,
    aliquotaDasAjustadaPct: 4.63,
    valorDasSemExpurgo: 1695,
    valorDasComExpurgo: 1389,
    economiaDas: 306,
    creditoEntradaAproveitado: 1335,
    debitoIbsCbsVenda: 2670,
    saldoIbsCbsAPagar: 1335,
    cargaTributariaTotal: 2724,
    faturamentoMensalReferencia: 30000,
    aliquotaIbsCbsAnoSelecionadoPct: 10.5,
    aliquotaIbsCbsPlena2033Pct: 26.5,
    creditoB2bTradicionalPct: 1.98,
    creditoB2bHibridoPct: 10.5,
    ganhoCompetitividadeB2bPct: 8.52,
    ganhoCompetitividadeB2bValor: 830.4,
    pontoInflexao: {
      creditoMinimoEntradaParaEmpatePct: 88.5,
      regimeVencedor: 'simples',
      justificativa: 'Teste dinâmico <img src=x onerror=alert(1)>',
    },
  };

  for (const modo of ['resumido', 'detalhado']) {
    const html = gerarHtmlLaudoPrecificacao({
      modo,
      itemAtual: itemSnSt,
      cfopExibicao: '5405 -> 1403 -> 5405',
      destinacao: 'comercializacao',
      crtEmitente: '1',
      regime: 'simples',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      ano: 2027,
      quantidade: 12,
      despesasVarPct: 5,
      compCusto: compCustoSn,
      resultado: resSn,
      comparativo: compSn,
      custosFixosTotais: 5000,
      tipoEstabelecimento: 'comercio',
      beneficiosFiscais: benSn,
      analiseSimplesHibrido: analiseHib,
    });

    assert.ok(!html.includes('<script>alert("xss")</script>'), 'XSS em descrição deve ser escapado via esc()');
    assert.ok(html.includes('&lt;script&gt;'), 'Payload XSS deve estar escapado');
    assert.ok(html.includes('Com Split Payment × Sem Split Payment'));
    assert.ok(html.includes('Imposto Seletivo (IS — MP nº 1.399/2026)'));
    assert.ok(html.includes('Despesas Variáveis / Operacionais / Comissão'));
    assert.ok(html.includes('Custo Real (Unit.)'));
    assert.ok(html.includes('Custo Total Lote (Qtd)'));

    if (modo === 'detalhado') {
      assert.ok(html.includes('CSOSN 500 (ST retida anteriormente — cadeia encerrada)'));
      assert.ok(!html.includes('CST ICMS Sugerido:</strong> CST 00 | FCP Destino: +2%'));
      assert.ok(html.includes('Simulação Mensal de Referência: R$ 30000.00/mês'));
      assert.ok(html.includes('10.50%'));
      assert.ok(!html.includes('(Integral 26,5%)'));
      assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
    }
  }
});

test('E3-3: UI PrecificarSplitPaymentCard e PrecificarDualStack2027Card renderizam com escala Unitário/Lote e 0 avisos act(...)', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="e3-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };
  g.window = w;
  g.document = w.document;
  try {
    Object.defineProperty(g, 'navigator', { value: w.navigator, configurable: true });
  } catch {
    // noop
  }
  g.HTMLElement = w.HTMLElement;
  g.Node = w.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const actWarnings = [];
  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) {
      actWarnings.push(msg);
    }
  };

  const itemPao = {
    codigo: '1',
    descricao: 'Pão Francês',
    ncm: '19059090',
    crtEmitente: '1',
    csosn: '500',
    temSt: true,
    quantidade: 18,
    valorBrutoEntrada: 197.1,
  };
  const paramsReal = {
    ano: 2029,
    regime: 'real',
    uf: 'PR',
    margemLiquidaPct: 20,
    despesasVariaveisPct: 5,
    icmsSaidaPct: 0,
    temSt: true,
  };
  const resReal = simular(itemPao, paramsReal, ctx);
  const compReal = compararQuatroRegimes(itemPao, paramsReal, ctx);
  const compCustoReal = calcularCustoAquisicaoReal(itemPao, 'real', { marco, ano: 2029 });

  const analiseHib = {
    ano: 2029,
    fatorExpurgoDasPct: 22,
    aliquotaDasOriginalPct: 5.65,
    aliquotaDasAjustadaPct: 4.41,
    valorDasSemExpurgo: 1695,
    valorDasComExpurgo: 1323,
    economiaDas: 372,
    creditoEntradaAproveitado: 1585.5,
    debitoIbsCbsVenda: 3171,
    saldoIbsCbsAPagar: 1585.5,
    cargaTributariaTotal: 2908.5,
    faturamentoMensalReferencia: 30000,
    aliquotaIbsCbsAnoSelecionadoPct: 10.57,
    aliquotaIbsCbsPlena2033Pct: 26.5,
    creditoB2bTradicionalPct: 1.98,
    creditoB2bHibridoPct: 10.57,
    ganhoCompetitividadeB2bPct: 8.59,
    ganhoCompetitividadeB2bValor: 1030.8,
    pontoInflexao: {
      creditoMinimoEntradaParaEmpatePct: 88.2,
      regimeVencedor: 'simples',
      justificativa: 'Cenário 2029 dinâmico',
    },
  };

  const root = createRoot(w.document.getElementById('e3-root'));
  try {
    await act(async () => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(PrecificarSplitPaymentCard, {
            section: 'blocoB',
            regime: 'real',
            ano: 2029,
            quantidade: 18,
            despesasVarPct: 5,
            tipoEstabelecimento: 'comercio',
            resultado: resReal,
            erroCalculo: null,
            decompPreco: null,
            compCusto: compCustoReal,
            comparativo: compReal,
            custosFixosTotais: 5000,
            setCustosFixosTotais: () => {},
          }),
          React.createElement(PrecificarSplitPaymentCard, {
            section: 'blocoC_e_Regimes',
            regime: 'real',
            ano: 2029,
            quantidade: 18,
            despesasVarPct: 5,
            tipoEstabelecimento: 'comercio',
            resultado: resReal,
            erroCalculo: null,
            decompPreco: null,
            compCusto: compCustoReal,
            comparativo: compReal,
            custosFixosTotais: 5000,
            setCustosFixosTotais: () => {},
          }),
          React.createElement(PrecificarDualStack2027Card, {
            section: 'simplesHibrido',
            ano: 2029,
            regime: 'real',
            isSenior: true,
            hibridoComprasCreditoPct: 50,
            setHibridoComprasCreditoPct: () => {},
            hibridoMixB2bPct: 40,
            setHibridoMixB2bPct: () => {},
            analiseSimplesHibrido: analiseHib,
            incluirIbsCbsBcIcms: true,
            setIncluirIbsCbsBcIcms: () => {},
            simulacaoDualStack: {},
            expandirMesaCompras: false,
            setExpandirMesaCompras: () => {},
            taxaCapGiroMesa: 1.5,
            setTaxaCapGiroMesa: () => {},
            prazoEstoqueMesa: 45,
            setPrazoEstoqueMesa: () => {},
          })
        )
      );
    });

    const container = w.document.getElementById('e3-root');
    const txt = container.textContent || '';
    assert.ok(txt.includes('Com Split Payment × Sem Split Payment'));
    assert.ok(txt.includes('Custo Real (Unit.)'));
    assert.ok(txt.includes('Custo Total Lote (Qtd)'));
    assert.ok(txt.includes('10.95'));
    assert.ok(txt.includes('197.10'));
    assert.ok(txt.includes('Simulação Mensal de Referência: R$ 30000.00/mês'));
    assert.ok(txt.includes('10.57%'));

    // Alterna escala para Lote (18 un)
    const btnLote = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes('Lote (18 un)')
    );
    assert.ok(btnLote, 'Botão de escala Lote (18 un) deve existir');
    await act(async () => {
      btnLote.click();
    });
    const txtLote = container.textContent || '';
    assert.ok(txtLote.includes('Indicador (Lote 18 un)'));

    assert.equal(actWarnings.length, 0, `Zero avisos act(...) esperados, veio: ${actWarnings.join('; ')}`);
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    console.error = prev.consoleError;
    dom.window.close();
  }
});

test('E3-3: Fronteira DEP-1 (zero imports node:* em lib/custos.ts e lib/precificacao.ts)', async () => {
  for (const rel of ['lib/custos.ts', 'lib/precificacao.ts']) {
    const src = await fs.readFile(path.join(process.cwd(), rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src), `${rel} não pode importar módulos node:*`);
  }
});
