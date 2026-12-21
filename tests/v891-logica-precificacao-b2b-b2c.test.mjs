/**
 * Suíte TDD — Release v8.9.1 (B2B/B2C, Bloqueio 2026, Segregação DAS, ICMS ST CST 60, Simples Híbrido & Paridade CSV/HTML)
 *
 * Valida integralmente os 8 requisitos sobre a NF-e 271.591 (Gagliauto, 193 itens, dhEmi=2026-12-10):
 *  2.1 Bloqueio definitivo de vIBS/vCBS teste de 2026 no custo e no crédito (2027/2028) — #8 (68760/1 = R$ 50,34/un) e lote 193 itens.
 *  2.2 Segregação aditiva PIS/COFINS Monofásico (CST 04) + ICMS-ST (CSOSN 500) no DAS do Simples Nacional (6,98% × 51,0% = 3,5598%).
 *  2.3 Seletor explícito de Perfil de Saída B2B (Contribuinte indFinal=0) × B2C (Consumidor Final indFinal=1).
 *  2.4 Card ICMS Paraná na saída com ST encerrada (CST 60 / CSOSN 500, alíquota 0%, FCP 0%, CFOP 5.405).
 *  2.5 Card Diagnóstico Estratégico do Simples Híbrido em outros regimes (nunca R$ 0,00 + badge Simulação Comparativa).
 *  2.6 Paridade da planilha CSV (#110=11,16; #184=4,36; #164="000001"; CFOP 5405; Split) e cabeçalho .rel-header__empresa no Laudo HTML.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { mods } from 'ncm:libs';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';
import { extrairDadosXmlNfe } from '../lib/extrator-nfe.ts';
import {
  construirNotaFiscalAuditadaSessao,
  converterAuditadoParaPrecificacao,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';
import {
  calcularCustoAquisicaoReal,
  compararQuatroRegimes,
  determinarCfopVendaDestinatario,
  resolverTributosDestacadosEntrada,
  simular,
  sugerirAliquotasPrecificacao,
} from '../lib/precificacao.ts';
import {
  calcularAnaliseSimplesHibridoCompleta,
  calcularBeneficiosFiscaisItem,
  gerarLinhasCsvPrecificacaoLote,
} from '../components/precificar/precificar-helpers.ts';
import { gerarHtmlLaudoPrecificacao } from '../components/precificar/precificar-laudo-html.ts';
import PrecificarCenarioCard from '../components/precificar/PrecificarCenarioCard.tsx';
import PrecificarDualStack2027Card from '../components/precificar/PrecificarDualStack2027Card.tsx';
import PrecificarSplitPaymentCard from '../components/precificar/PrecificarSplitPaymentCard.tsx';

const PUBLIC_CACHE = new Map();
async function lerPublicJson(rel) {
  if (!PUBLIC_CACHE.has(rel)) {
    PUBLIC_CACHE.set(rel, await fs.readFile(join(process.cwd(), 'public', rel), 'utf8'));
  }
  return PUBLIC_CACHE.get(rel);
}

globalThis.fetch = async (urlRaw) => {
  const cleanUrl = String(urlRaw).split('?')[0];
  const u = new URL(cleanUrl, 'http://localhost');
  if (u.pathname.startsWith('/data/')) {
    const rel = u.pathname.replace(/^\//, '');
    const t = await lerPublicJson(rel);
    return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t };
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' };
};

const ds = await mods.data.loadDataset();
await ds.pronto;
const marco = await loadMarcoLegal();
const reforma = await mods.data.loadReforma();
const ctxSim = { reforma, marco };

const XML_GAGLIAUTO_PATH = join(
  process.cwd(),
  'tests',
  'fixtures',
  'xml',
  'reais-2026',
  '41261204933756000144550010002715911870201187-NFe.xml'
);

const EMPRESA_ALESSI_REAL = {
  id: 'emp-alessi-v891',
  escritorioId: 'esc-portela',
  cnpj: '09421883000188',
  razaoSocial: 'A L ALESSI & C R ALESSI LTDA',
  uf: 'PR',
  inscricaoEstadual: '2140106073',
  ativo: true,
  cnaePrincipal: '4530703',
  criadoEm: '2026-01-01T00:00:00Z',
  atualizadoEm: '2026-01-01T00:00:00Z',
  perfis: [
    {
      id: 'perf-lr',
      empresaId: 'emp-alessi-v891',
      escritorioId: 'esc-portela',
      regimeTributario: 'LUCRO_REAL',
      vigenciaInicio: '2026-01-01',
      vigenciaFim: null,
      aliquotasEfetivas: { rbt12: 550000, anexoSimples: 'I' },
      simplesOptanteHibrido2027: false,
      beneficiosParana: { diferimentoParcialArt28: true, optanteRotSt: false, reducoesBcAtivas: [] },
      reformaTributaria: { optanteSplitPayment2026: false, creditoPresumidoIbsCbs: false },
      criadoEm: '2026-01-01T00:00:00Z',
      atualizadoEm: '2026-01-01T00:00:00Z',
    },
  ],
};

async function carregarGagliautoPrecificacao() {
  const xmlText = await fs.readFile(XML_GAGLIAUTO_PATH, 'utf8');
  const extracted = extrairDadosXmlNfe(xmlText);
  const contextoEmpresa = resolverContextoEmpresaNaData({
    empresaAtiva: EMPRESA_ALESSI_REAL,
    dataEmissao: extracted.identificacao?.dataEmissao || '2026-12-10',
    faturamentoAnualRbt12: 550000,
  });
  const nfAuditada = construirNotaFiscalAuditadaSessao({
    invoice: extracted,
    contextoEmpresa,
    destinacaoPadrao: 'revenda',
    ds,
    reforma,
    marco,
  });
  const itensAuditados = nfAuditada.itens;
  const itensPrecif = itensAuditados.map((aud) => converterAuditadoParaPrecificacao(aud));
  return { extracted, nfAuditada, itensAuditados, itensPrecif };
}

function parseCsvLinha(linha) {
  const cols = linha.split(';');
  return cols.map((c) => c.replace(/^"(.*)"$/, '$1'));
}

function brParaNum(str) {
  return Number(String(str).replace(',', '.'));
}

function r2(n) {
  return new DecimalHalfEven(n).toDecimalPlaces(2).toNumber();
}

// ════════════════════════════════════════════════════════════════════════════
// 2.1 BLOQUEIO DEFINITIVO DE vIBS/vCBS TESTE DE 2026 NO CUSTO E NO CRÉDITO
// ════════════════════════════════════════════════════════════════════════════

test('v891-2.1: NF-e 271.591 item #8 (68760/1) de 2026 vendido em 2027/2028 mantém R$ 50,34/un e zero crédito IBS/CBS nos 4 regimes', async () => {
  const { itensPrecif } = await carregarGagliautoPrecificacao();
  assert.equal(itensPrecif.length, 193);

  const item8 = itensPrecif.find((it) => it.codigo === '68760/1');
  assert.ok(item8, 'Item #8 (68760/1) deve existir na NF-e 271.591');
  assert.equal(item8.dataFatoGerador, '2026-12-10');

  // Mesmo se alguém passar credCbsEntrada/credIbsEntrada brutos com data 2026, o motor deve zerar!
  const item8ComResiduo2026 = {
    ...item8,
    credIbsEntrada: 0.08,
    credCbsEntrada: 0.71,
  };

  const tribResolvido = resolverTributosDestacadosEntrada(item8ComResiduo2026);
  assert.equal(tribResolvido.credIbsEntrada, 0, 'vIBS 2026 informativo deve ser bloqueado');
  assert.equal(tribResolvido.credCbsEntrada, 0, 'vCBS 2026 informativo deve ser bloqueado');

  for (const anoVenda of [2027, 2028]) {
    for (const reg of ['simples', 'simples_hibrido', 'presumido', 'real']) {
      const custo = calcularCustoAquisicaoReal(item8ComResiduo2026, reg, {
        destinoItem: 'comercializacao',
        ufOrigem: 'PR',
        ufDestino: 'PR',
        ano: anoVenda,
        dataFatoGerador: `${anoVenda}-06-15`,
        marco,
      });
      assert.equal(custo.custoAquisicaoReal, 100.68, `${anoVenda}/${reg}: 91,87 - 2,76 + 11,57 = 100,68`);
      assert.equal(custo.custoUnitarioReal, 50.34, `${anoVenda}/${reg}: custo unitário exato R$ 50,34`);
      assert.equal(custo.tributosNaoRecuperaveis.tributosEntradaNaoAproveitados, 0, `${anoVenda}/${reg}: vIBS/vCBS 2026 não pode inflar custo`);
      assert.equal(custo.impostosARecuperar.creditoIbs, 0, `${anoVenda}/${reg}: zero crédito IBS 2026`);
      assert.equal(custo.impostosARecuperar.creditoCbs, 0, `${anoVenda}/${reg}: zero crédito CBS 2026`);

      const sim = simular(
        item8ComResiduo2026,
        {
          ano: anoVenda,
          uf: 'PR',
          regime: reg,
          destinoItem: 'comercializacao',
          rbt12Simples: 550000,
          margemLiquidaPct: 20,
          despesasVariaveisPct: 5,
          icmsSaidaPct: 0,
          temSt: true,
        },
        ctxSim
      );
      assert.equal(sim.entrada.custoLiquido, 50.34, `${anoVenda}/${reg}: simular() deve manter custoLiquido = 50,34`);
      assert.equal(sim.entrada.creditoIbsUnit, 0, `${anoVenda}/${reg}: creditoIbsUnit = 0`);
      assert.equal(sim.entrada.creditoCbsUnit, 0, `${anoVenda}/${reg}: creditoCbsUnit = 0`);
      assert.equal(sim.apuracaoCaixa.retencaoSplitIva, r2(sim.preco.vCBS + sim.preco.vIBS), `${anoVenda}/${reg}: Split Payment sem abatimento fantasma de 2026`);
    }

    const comp4 = compararQuatroRegimes(
      item8ComResiduo2026,
      {
        ano: anoVenda,
        uf: 'PR',
        regime: 'simples_hibrido',
        destinoItem: 'comercializacao',
        rbt12Simples: 550000,
        margemLiquidaPct: 20,
        despesasVariaveisPct: 5,
        icmsSaidaPct: 0,
        temSt: true,
      },
      ctxSim
    );
    for (const reg of ['simples', 'simples_hibrido', 'presumido', 'real']) {
      assert.equal(comp4.regimes[reg].custoUnitarioReal, 50.34, `compararQuatroRegimes ${anoVenda}/${reg}: R$ 50,34`);
      assert.equal(
        comp4.regimes[reg].splitPaymentRetido,
        reg === 'simples' ? 0 : r2(comp4.regimes[reg].ivaDualPorFora),
        `compararQuatroRegimes ${anoVenda}/${reg}: splitPaymentRetido = IVA Dual integral da saída`
      );
    }
  }
});

// ════════════════════════════════════════════════════════════════════════════
// 2.2 SEGREGAÇÃO ADITIVA DE PIS/COFINS MONOFÁSICO (CST 04) NO DAS DO SN
// ════════════════════════════════════════════════════════════════════════════

test('v891-2.2: Segregação aditiva PIS/COFINS Monofásico (CST 04) + ICMS-ST (CSOSN 500) no DAS = 6,98% × 51,0% = 3,5598%', async () => {
  const { itensPrecif } = await carregarGagliautoPrecificacao();
  const item8 = itensPrecif.find((it) => it.codigo === '68760/1');
  assert.ok(item8, 'Item #8 (68760/1) presente');

  // RBT12 = 550.000 -> Faixa 3 Anexo I (9,5% nominal, 13.860 deducao -> 6,98% efetiva; ICMS=33,5%; PIS+COFINS=15,5%)
  const paramsSnTrad = {
    ano: 2027,
    uf: 'PR',
    regime: 'simples',
    destinoItem: 'comercializacao',
    rbt12Simples: 550000,
    margemLiquidaPct: 20,
    despesasVariaveisPct: 5,
    icmsSaidaPct: 0,
    temSt: true,
  };
  const simTrad = simular(item8, paramsSnTrad, ctxSim);
  assert.equal(simTrad.relatorioMargens.dasEfetivoAplicadoPct, 3.5598, 'Simples Tradicional deve aplicar 6,98% × 51,0% = 3,5598%');

  const simHib = simular(item8, { ...paramsSnTrad, regime: 'simples_hibrido' }, ctxSim);
  assert.equal(simHib.relatorioMargens.dasEfetivoAplicadoPct, 3.5598, 'Simples Híbrido 2027 com ST+Monofásico deve segregar exatamente 49% (3,5598%), sem dupla dedução');

  // Detecção automática mesmo quando flag booleana não é informada explicitamente (NCM 40103200 / 84821010)
  const simAutoNcm = simular(
    { codigo: 'CORREIA', descricao: 'Correia 4010', ncm: '40103200', temSt: true, csosn: '500', quantidade: 1, valorBrutoEntrada: 100 },
    { ...paramsSnTrad, pisCofinsMonofasico: undefined },
    ctxSim
  );
  assert.equal(simAutoNcm.relatorioMargens.dasEfetivoAplicadoPct, 3.5598, 'NCM monofásico 4010.32.00 deve segregar PIS/COFINS automaticamente no DAS');
});

// ════════════════════════════════════════════════════════════════════════════
// 2.3 PERFIL DE SAÍDA EXPLICITO (B2B CONTRIBUINTE × B2C CONSUMIDOR FINAL)
// ════════════════════════════════════════════════════════════════════════════

test('v891-2.3: Perfil Saída B2B × B2C alterna ICMS PR (12% CST 51 PR830001 vs 19,5% CST 00), CSOSN (101 vs 102), CFOP (6102 vs 6108) e DIFAL', () => {
  const sugB2B = sugerirAliquotasPrecificacao({
    ncm: '84713012',
    ano: 2027,
    regime: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    perfilSaida: 'B2B',
    marco,
    dadosReforma: reforma,
  });
  assert.equal(sugB2B.aliquotasAplicadas.icmsVendaPct, 12, 'B2B interno PR aplica diferimento parcial 12%');

  const sugB2C = sugerirAliquotasPrecificacao({
    ncm: '84713012',
    ano: 2027,
    regime: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    perfilSaida: 'B2C',
    marco,
    dadosReforma: reforma,
  });
  assert.equal(sugB2C.aliquotasAplicadas.icmsVendaPct, 19.5, 'B2C interno PR aplica alíquota interna cheia 19,5%');

  const benB2B = calcularBeneficiosFiscaisItem({
    ncm: '84713012',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    convenioIcmsSelecionado: 'auto',
    destinacao: 'comercializacao',
    regime: 'real',
    perfilSaida: 'B2B',
    valorProdutoBruto: 100,
    marco,
    ano: 2027,
  });
  assert.equal(benB2B.icms.cstIcmsSugerido, '51');
  assert.equal(benB2B.icms.cBenefSugerido, 'PR830001');
  assert.equal(benB2B.icms.aliqEfetivaPct, 12);

  const benB2C = calcularBeneficiosFiscaisItem({
    ncm: '84713012',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    convenioIcmsSelecionado: 'auto',
    destinacao: 'comercializacao',
    regime: 'real',
    perfilSaida: 'B2C',
    valorProdutoBruto: 100,
    marco,
    ano: 2027,
  });
  assert.equal(benB2C.icms.cstIcmsSugerido, '00');
  assert.equal(benB2C.icms.aliqEfetivaPct, 19.5);

  const itemSemSt = {
    codigo: 'NOTE-01',
    descricao: 'Notebook Corporativo',
    ncm: '84713012',
    cstIcms: '00',
    csosn: '102',
    temSt: false,
    quantidade: 1,
    valorBrutoEntrada: 100,
    ufOrigem: 'PR',
    ufDestino: 'PR',
  };

  // Simples Nacional: B2B -> CSOSN 101 com pCredSN; B2C -> CSOSN 102 sem crédito B2B
  const simSnB2B = simular(
    itemSemSt,
    { ano: 2027, uf: 'PR', regime: 'simples', perfilSaida: 'B2B', rbt12Simples: 550000, margemLiquidaPct: 20, despesasVariaveisPct: 5, icmsSaidaPct: 0 },
    ctxSim
  );
  assert.ok(simSnB2B.relatorioMargens.creditoTransferidoClienteB2B > 0, 'Simples B2B deve transferir crédito CSOSN 101');
  assert.equal(simSnB2B.relatorioMargens.custoEfetivoClienteB2B, r2(simSnB2B.preco.precoFinal - simSnB2B.relatorioMargens.creditoTransferidoClienteB2B));
  assert.match(simSnB2B.relatorioMargens.creditoB2bFundamentoLegal || '', /CSOSN 101/i);

  const simSnB2C = simular(
    itemSemSt,
    { ano: 2027, uf: 'PR', regime: 'simples', perfilSaida: 'B2C', rbt12Simples: 550000, margemLiquidaPct: 20, despesasVariaveisPct: 5, icmsSaidaPct: 0 },
    ctxSim
  );
  assert.equal(simSnB2C.relatorioMargens.creditoTransferidoClienteB2B, 0, 'Simples B2C (CSOSN 102) não transfere crédito B2B');
  assert.match(simSnB2C.relatorioMargens.creditoB2bFundamentoLegal || '', /CSOSN 102|B2C/i);

  // Interestadual PR -> SP: B2B usa CFOP 6102 sem DIFAL; B2C usa CFOP 6108 e apura DIFAL no Normal
  assert.equal(determinarCfopVendaDestinatario(itemSemSt, 'SP', { perfilSaida: 'B2B' }), '6102');
  assert.equal(determinarCfopVendaDestinatario(itemSemSt, 'SP', { perfilSaida: 'B2C' }), '6108');
  assert.equal(determinarCfopVendaDestinatario({ ...itemSemSt, temSt: true, cstIcms: '60' }, 'SP', { perfilSaida: 'B2B' }), '6404');

  const benInterB2B = calcularBeneficiosFiscaisItem({
    ncm: '84713012', ufOrigem: 'PR', ufDestino: 'SP', convenioIcmsSelecionado: 'auto',
    destinacao: 'comercializacao', regime: 'real', perfilSaida: 'B2B', valorProdutoBruto: 100, marco, ano: 2027,
  });
  assert.equal(benInterB2B.difal, null, 'B2B interestadual revenda não apura DIFAL consumidor final');

  const benInterB2C = calcularBeneficiosFiscaisItem({
    ncm: '84713012', ufOrigem: 'PR', ufDestino: 'SP', convenioIcmsSelecionado: 'auto',
    destinacao: 'comercializacao', regime: 'real', perfilSaida: 'B2C', valorProdutoBruto: 100, marco, ano: 2027,
  });
  assert.ok(benInterB2C.difal && benInterB2C.difal.valorTotalDevidoDestino > 0, 'B2C interestadual no Regime Normal exige DIFAL EC 87/2015');
});

test('v891-2.3 (UI): PrecificarCenarioCard renderiza seletor B2B x B2C acessível (>= 44px) com 0 avisos act(...)', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="v891-cenario-root"></div></body></html>', {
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
  try { Object.defineProperty(g, 'navigator', { value: w.navigator, configurable: true }); } catch { /* noop */ }
  g.HTMLElement = w.HTMLElement;
  g.Node = w.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const actWarnings = [];
  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) actWarnings.push(msg);
  };

  const analiseMock = calcularAnaliseSimplesHibridoCompleta({
    ano: 2027,
    rbt12: 550000,
    hibridoComprasCreditoPct: 50,
    hibridoMixB2bPct: 40,
    sugestao: null,
    marco,
    regimeAtivo: 'real',
  });
  const itemMock = {
    codigo: '68760/1',
    descricao: 'Rolamento Teste',
    ncm: '84821010',
    temSt: true,
    quantidade: 2,
    valorBrutoEntrada: 91.87,
    descontoIncondicionalEntrada: 2.76,
    icmsStEntrada: 11.57,
  };
  const compCustoMock = calcularCustoAquisicaoReal(itemMock, 'real', { marco, ano: 2027 });
  const simMock = simular(itemMock, { ano: 2027, uf: 'PR', regime: 'real', perfilSaida: 'B2B', margemLiquidaPct: 20, despesasVariaveisPct: 5, icmsSaidaPct: 0, temSt: true }, ctxSim);

  let perfilAtual = 'B2B';
  const root = createRoot(w.document.getElementById('v891-cenario-root'));
  try {
    const renderizar = async () => {
      await act(async () => {
        root.render(
          React.createElement(
            React.Fragment,
            null,
            React.createElement(PrecificarCenarioCard, {
              cenarioBodyId: 'v891-body',
              cenarioAberto: true,
              onToggleCenario: () => {},
              erroCenario: null,
              salvandoCenario: false,
              carregandoCenario: false,
              cenarioSalvoRecentemente: false,
              cenarioPersistido: null,
              regime: 'real',
              setRegime: () => {},
              ano: 2027,
              setAno: () => {},
              ufOrigem: 'PR',
              setUfOrigem: () => {},
              ufDestino: 'PR',
              setUfDestino: () => {},
              margemAlvo: 20,
              setMargemAlvo: () => {},
              despesasVar: 5,
              setDespesasVar: () => {},
              rbt12: 550000,
              setRbt12: () => {},
              documentoInidoneo: false,
              setDocumentoInidoneo: () => {},
              incluirIbsCbsBcIcms: true,
              setIncluirIbsCbsBcIcms: () => {},
              splitPaymentAtivo: true,
              setSplitPaymentAtivo: () => {},
              perfilSaida: perfilAtual,
              setPerfilSaida: (v) => { perfilAtual = v; },
            }),
            React.createElement(PrecificarSplitPaymentCard, {
              section: 'blocoB',
              regime: 'real',
              perfilSaida: perfilAtual,
              ano: 2027,
              quantidade: 2,
              despesasVarPct: 5,
              tipoEstabelecimento: 'comercio',
              resultado: simMock,
              erroCalculo: null,
              decompPreco: null,
              compCusto: compCustoMock,
              comparativo: null,
              custosFixosTotais: 5000,
              setCustosFixosTotais: () => {},
            }),
            React.createElement(PrecificarDualStack2027Card, {
              section: 'simplesHibrido',
              ano: 2027,
              regime: 'real',
              isSenior: false,
              hibridoComprasCreditoPct: 50,
              setHibridoComprasCreditoPct: () => {},
              hibridoMixB2bPct: 40,
              setHibridoMixB2bPct: () => {},
              analiseSimplesHibrido: analiseMock,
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
    };

    await renderizar();
    const sel = w.document.querySelector('#cenario-perfil-saida');
    const lbl = w.document.querySelector('label[for="cenario-perfil-saida"]');
    const btnToggle = w.document.querySelector('[data-testid="toggle-perfil-saida-cenario"]');
    const badgeComp = w.document.querySelector('[data-testid="badge-simulacao-comparativa-hibrido"]');
    assert.ok(sel, 'Select #cenario-perfil-saida deve existir');
    assert.ok(lbl, 'Label vinculada ao select deve existir');
    assert.ok(btnToggle, 'Botão rápido B2B x B2C deve existir');
    assert.ok(badgeComp && /Simulação Comparativa \(Empresa Ativa: Lucro Real\)/.test(badgeComp.textContent || ''), 'Badge Simulação Comparativa deve exibir empresa ativa');
    assert.ok((w.document.body.textContent || '').includes('Custo Efetivo Líquido para o Cliente B2B'), 'Bloco B UI deve exibir Custo Efetivo Líquido B2B');
    assert.equal(sel.style.minHeight, '44px');
    assert.equal(btnToggle.style.minHeight, '44px');
    assert.equal(sel.value, 'B2B');

    await act(async () => {
      btnToggle.click();
    });
    assert.equal(perfilAtual, 'B2C');
    await renderizar();
    assert.equal(w.document.querySelector('#cenario-perfil-saida').value, 'B2C');
    assert.equal(actWarnings.length, 0, `Zero avisos act(): ${actWarnings.join(' | ')}`);
  } finally {
    await act(async () => { root.unmount(); });
    console.error = prev.consoleError;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.window = prev.window;
    g.document = prev.document;
    try { Object.defineProperty(g, 'navigator', { value: prev.navigator, configurable: true }); } catch { /* noop */ }
  }
});

// ════════════════════════════════════════════════════════════════════════════
// 2.4 & 2.5 & 2.6: CARD ICMS ST (CST 60), DIAGNÓSTICO HÍBRIDO EM LR, LAUDO HTML & CSV
// ════════════════════════════════════════════════════════════════════════════

test('v891-2.4 & 2.5: Card ICMS Paraná em CST 60 (Regime Normal) + Diagnóstico Simples Híbrido não-zero em Lucro Real + Header Empresa XSS-safe', async () => {
  const { itensPrecif } = await carregarGagliautoPrecificacao();
  const item8 = itensPrecif.find((it) => it.codigo === '68760/1');
  assert.ok(item8);

  // Regime Lucro Real sobre mercadoria ST encerrada (entrada veio com CST 10, CFOP 5403)
  const benRealSt = calcularBeneficiosFiscaisItem({
    ncm: item8.ncm,
    descricao: item8.descricao,
    cClassTrib: item8.cClassTrib,
    cstIcms: '10',
    temSt: true,
    ufOrigem: 'PR',
    ufDestino: 'PR',
    convenioIcmsSelecionado: 'auto',
    destinacao: 'comercializacao',
    regime: 'real',
    perfilSaida: 'B2B',
    valorProdutoBruto: 91.87,
    marco,
    ano: 2027,
  });
  assert.equal(benRealSt.icms.cstIcmsSugerido, '60', 'Saída de ST encerrada no Lucro Real deve sugerir CST 60 (nunca CST 10)');
  assert.equal(benRealSt.icms.aliqEfetivaPct, 0, 'Alíquota própria de ICMS na saída ST deve ser 0%');
  assert.equal(benRealSt.icms.fcpDestinoPct, 0, 'FCP destino em ST encerrada deve ser 0% (nunca +2%)');
  assert.equal(benRealSt.icms.cfopSaidaSugerido, '5405', 'CFOP saída ST interna deve ser 5405 (nunca 5403)');

  const sugestaoReal = sugerirAliquotasPrecificacao({
    ncm: item8.ncm,
    cstIcms: item8.cstIcms,
    temSt: true,
    ano: 2027,
    regime: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    rbt12: 550000,
    dadosReforma: reforma,
    marco,
  });
  // Em Lucro Real, sugestaoReal.aliquotasAplicadas.dasEfetivoPct é 0; o card Simples Híbrido ainda assim deve calcular pelo RBT12!
  assert.equal(sugestaoReal.aliquotasAplicadas.dasEfetivoPct, 0);

  const analiseHibLr = calcularAnaliseSimplesHibridoCompleta({
    ano: 2027,
    rbt12: 550000,
    hibridoComprasCreditoPct: 50,
    hibridoMixB2bPct: 40,
    sugestao: sugestaoReal,
    marco,
    regimeAtivo: 'real',
  });
  assert.equal(analiseHibLr.aliquotaDasOriginalPct, 6.98, 'DAS Tradicional deve usar faixa efetiva RBT12 (6,98%) mesmo em Lucro Real');
  assert.ok(analiseHibLr.valorDasSemExpurgo > 0, 'Valor DAS sem expurgo nunca pode ser R$ 0,00');
  assert.ok(analiseHibLr.valorDasComExpurgo > 0, 'Valor DAS reduzido nunca pode ser R$ 0,00');
  assert.equal(analiseHibLr.simulacaoComparativa, true);

  const paramsReal = {
    ano: 2027,
    uf: 'PR',
    regime: 'real',
    perfilSaida: 'B2B',
    destinoItem: 'comercializacao',
    rbt12Simples: 550000,
    margemLiquidaPct: 20,
    despesasVariaveisPct: 5,
    icmsSaidaPct: 0,
    temSt: true,
  };
  const custoReal = calcularCustoAquisicaoReal(item8, 'real', { destinoItem: 'comercializacao', ufOrigem: 'PR', ufDestino: 'PR', ano: 2027, marco });
  const resReal = simular(item8, paramsReal, ctxSim);
  const compReal = compararQuatroRegimes(item8, paramsReal, ctxSim);

  const html = gerarHtmlLaudoPrecificacao({
    modo: 'detalhado',
    itemAtual: item8,
    cfopExibicao: 'Origem: 5403 -> Entrada: 1403 -> Venda (Dest.): 5405',
    destinacao: 'comercializacao',
    crtEmitente: '3',
    regime: 'real',
    perfilSaida: 'B2B',
    empresaAtiva: {
      razaoSocial: 'A L ALESSI & <script>alert(1)</script> LTDA',
      cnpj: '09421883000188',
      uf: 'PR',
    },
    ufOrigem: 'PR',
    ufDestino: 'PR',
    ano: 2027,
    quantidade: 2,
    despesasVarPct: 5,
    compCusto: custoReal,
    resultado: resReal,
    comparativo: compReal,
    custosFixosTotais: 5000,
    tipoEstabelecimento: 'comercio',
    beneficiosFiscais: benRealSt,
    analiseSimplesHibrido: analiseHibLr,
  });

  // 2.6 Header empresa populado e sanitizado via esc()
  assert.ok(html.includes('class="rel-header__empresa"'), 'Cabeçalho deve incluir .rel-header__empresa');
  assert.ok(html.includes('09.421.883/0001-88'), 'CNPJ formatado deve estar no cabeçalho');
  assert.ok(html.includes('PR'), 'UF deve estar no cabeçalho');
  assert.ok(!html.includes('<script>alert(1)</script>'), 'XSS em Razão Social deve ser escapado via esc()');

  // 2.4 Card ICMS Paraná em CST 60
  assert.ok(html.includes('CST 60'), 'Laudo deve exibir CST 60 para ST encerrada');
  assert.ok(html.includes('5.405'), 'Laudo deve exibir CFOP 5.405');
  assert.ok(!html.includes('CST ICMS Sugerido:</strong> CST 10'), 'Não pode exibir CST 10 na saída ST encerrada');
  assert.ok(!html.includes('FCP Destino: +2%'), 'Não pode exibir FCP +2% em ST encerrada');
  assert.ok(!html.includes('CFOP Saída:</strong> 5.403'), 'Não pode sugerir CFOP 5.403 na revenda ST');

  // 2.5 Badge Simulação Comparativa + valor DAS não zerado
  assert.ok(html.includes('Simulação Comparativa (Empresa Ativa: Lucro Real)'));
  assert.ok(!html.includes('R$ 0.00 (0.00%)'));
});

test('v891-2.6: Paridade integral da Planilha CSV sobre os 193 itens da NF-e 271.591 (#8=50,34, #110=11,16, #184=4,36, #164=000001, CFOP 5405, Split)', async () => {
  const { itensPrecif, itensAuditados } = await carregarGagliautoPrecificacao();
  const paramsBase = {
    ano: 2027,
    uf: 'PR',
    regime: 'simples_hibrido',
    perfilSaida: 'B2B',
    destinoItem: 'comercializacao',
    rbt12Simples: 550000,
    margemLiquidaPct: 20,
    despesasVariaveisPct: 5,
    icmsSaidaPct: 0,
    temSt: true,
  };

  const linhas = gerarLinhasCsvPrecificacaoLote({
    itensParaExportar: itensPrecif,
    loteAuditados: itensAuditados,
    destinacao: 'comercializacao',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    origemMercadoriaFallback: '0',
    crtEmitenteFallback: '3',
    modFreteFallback: '0',
    pisCofinsMonofasicoFallback: false,
    baseReduzidaSaidaPctFallback: 100,
    tipoEstabelecimento: 'comercio',
    regime: 'simples_hibrido',
    perfilSaida: 'B2B',
    documentoInidoneo: false,
    paramsPreco: paramsBase,
    custosFixosTotais: 5000,
    ano: 2027,
    rbt12: 550000,
    convenioIcmsSelecionado: 'auto',
    hibridoComprasCreditoPct: 50,
    hibridoMixB2bPct: 40,
    reforma,
    marco,
  });

  assert.equal(linhas.length, 194, 'Cabeçalho + 193 linhas de itens da NF-e 271.591');
  const headerCols = parseCsvLinha(linhas[0]);
  const colIdx = (nome) => {
    const idx = headerCols.indexOf(nome);
    assert.ok(idx >= 0, `Coluna "${nome}" deve existir no CSV`);
    return idx;
  };

  let linha8 = null;
  let linha110 = null;
  let linha184 = null;
  let linha164 = null;
  let somaImpostosRecuperar = 0;

  for (let i = 1; i < linhas.length; i++) {
    const cols = parseCsvLinha(linhas[i]);
    const itemNum = Number(cols[colIdx('Item')]);
    const cfopSaida = cols[colIdx('CFOP Saída')];
    assert.notEqual(cfopSaida, '5403', `Linha ${itemNum}: CFOP Saída nunca pode vazar 5403`);
    assert.equal(cfopSaida, '5405', `Linha ${itemNum}: mercadoria ST PR->PR deve sair no CFOP 5405`);
    somaImpostosRecuperar = r2(somaImpostosRecuperar + brParaNum(cols[colIdx('Impostos a Recuperar (R$)')]));
    if (itemNum === 8) linha8 = cols;
    if (itemNum === 110) linha110 = cols;
    if (itemNum === 184) linha184 = cols;
    if (itemNum === 164) linha164 = cols;
  }

  assert.equal(somaImpostosRecuperar, 0, 'Soma total de Impostos a Recuperar de entrada 2026 em 2027 deve ser R$ 0,00');

  assert.ok(linha8);
  assert.equal(linha8[colIdx('Código')], '68760/1');
  assert.equal(linha8[colIdx('Custo Unitário (R$)')], '50,34');
  assert.equal(linha8[colIdx('Impostos a Recuperar (R$)')], '0,00');
  assert.equal(linha8[colIdx('Tributos Não Recuperáveis (R$)')], '11,57');

  // Paridade 100% entre Split Payment CSV e Laudo HTML no item #8
  const item8 = itensPrecif[7];
  const sim8 = simular(item8, { ...paramsBase, dataFatoGerador: '2027-06-15' }, ctxSim);
  assert.equal(
    brParaNum(linha8[colIdx('Split Payment Retido (R$)')]),
    sim8.comparativoSplitPayment.comSplitPayment.splitRetidoBancarioUnit,
    'Split Payment retido no CSV deve bater 100% com o Laudo HTML'
  );

  assert.ok(linha110);
  assert.equal(linha110[colIdx('Custo Unitário (R$)')], '11,16', 'Empate xx,xx5 #110 deve arredondar half-even para 11,16');

  assert.ok(linha184);
  assert.equal(linha184[colIdx('Custo Unitário (R$)')], '4,36', 'Empate xx,xx5 #184 deve arredondar half-even para 4,36');

  assert.ok(linha164);
  assert.equal(linha164[colIdx('cClassTrib Sugerido')], '000001', '#164 (9025.90.90) deve bloquear 200004 e exportar "000001" com zeros à esquerda');
});
