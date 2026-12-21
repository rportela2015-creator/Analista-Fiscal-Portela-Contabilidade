/**
 * Suíte TDD — Correções P0 & P1 (v8.9.2):
 *  - P0.1: Bloqueio de vazamento vIBS/vCBS teste 2026 da Aba 1 -> Aba 6 + hidratação sessionStorage
 *  - P0.2: Unificação do Comparativo 4 Regimes no Orquestrador DAG (créditos independentes + IVA Dual por fora)
 *  - P1.1: Paridade RTC honesta, ciente de CST/cClassTrib/IS e DecimalHalfEven
 *  - P1.2: Hash numérico #0..#8 v8.7.0, limpeza de ncm-abas, cabeçalho contextual sem duplicação e botão inline na Aba 3
 *  - P1.3: Deduplicação HTTP e cache em lib/client-fetch-cache.ts + carga inicial de app/page.tsx
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { extrairDadosXmlNfe } from '../lib/extrator-nfe.ts';
import {
  construirNotaFiscalAuditadaSessao,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';
import { orquestrarAnaliseNfeCompleta } from '../lib/engine/orquestrador-fiscal.ts';
import {
  calcularParidadeLocalRegimeRegular,
  calcularParidadeLocalSimples,
  resolverReducaoCClassTribRtc,
} from '../lib/fiscal/aliquota-paridade-rtc.ts';
import {
  calcularRegimeRegularLocal,
} from '../lib/integracoes/rtc-regime-regular/client.ts';
import {
  calcularSimplesNacionalComFallback,
} from '../lib/integracoes/rtc-simples/client.ts';
import {
  fetchJsonDeduplicado,
  invalidarClientFetchCache,
} from '../lib/client-fetch-cache.ts';
import { CHAVE_STORAGE_EMPRESA_ATIVA } from '../lib/hooks/useEmpresaAtiva.ts';

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="p0p1-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const actWarnings = [];
  const errosReact = [];

  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    localStorage: g.localStorage,
    sessionStorage: g.sessionStorage,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
    fetch: g.fetch,
    ResizeObserver: g.ResizeObserver,
  };

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  Object.defineProperty(g, 'localStorage', { value: w.localStorage, writable: true, configurable: true });
  Object.defineProperty(g, 'sessionStorage', { value: w.sessionStorage, writable: true, configurable: true });

  for (const k of [
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLButtonElement',
    'Event',
    'InputEvent',
    'MouseEvent',
    'FocusEvent',
    'KeyboardEvent',
    'CustomEvent',
    'Node',
    'Text',
  ]) {
    if (w[k]) g[k] = w[k];
  }

  w.scrollTo = () => {};
  w.matchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;

  console.error = (...args) => {
    const msg = args.map((a) => String(a ?? '')).join(' ');
    if (/not wrapped in act\(/i.test(msg)) actWarnings.push(msg);
    if (/Rendered more hooks|Rendered fewer hooks|Minified React error/i.test(msg)) errosReact.push(msg);
    prev.consoleError(...args);
  };

  return {
    w,
    actWarnings,
    errosReact,
    restore() {
      g.window = prev.window;
      g.document = prev.document;
      Object.defineProperty(g, 'navigator', { value: prev.navigator, writable: true, configurable: true });
      Object.defineProperty(g, 'localStorage', { value: prev.localStorage, writable: true, configurable: true });
      Object.defineProperty(g, 'sessionStorage', { value: prev.sessionStorage, writable: true, configurable: true });
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      console.error = prev.consoleError;
      g.fetch = prev.fetch;
      g.ResizeObserver = prev.ResizeObserver;
      dom.window.close();
    },
  };
}

// ============================================================================
// P0.1: Bloqueio de vIBS/vCBS teste 2026 da Aba 1 para a Aba 6
// ============================================================================
test('P0.1: Aba 6 nao vaza vIbsEntrada/vCbsEntrada de NF-e 2026 (R$ 102,80) para creditos recuperaveis em Lucro Real / Hibrido', async () => {
  const xml271591 = await fs.readFile(
    join(process.cwd(), 'tests/fixtures/xml/reais-2026/41261204933756000144550010002715911870201187-NFe.xml'),
    'utf8'
  );
  const ext = extrairDadosXmlNfe(xml271591);
  const ctx = resolverContextoEmpresaNaData({
    dataEmissao: ext.identificacao?.dataEmissao || '2026-12-10',
    regimeFallback: 'real',
    ufFallback: 'PR',
  });
  const sessao = construirNotaFiscalAuditadaSessao({
    invoice: ext,
    contextoEmpresa: ctx,
    destinacaoPadrao: 'comercializacao',
  });

  // Confirma que a nota real de 2026 possui vIbsEntrada/vCbsEntrada informativos > 0, mas creditosRecuperaveis = 0
  const somaInformativaIbsCbs = sessao.itens.reduce(
    (acc, it) => acc + (it.custoCpc16.vIbsEntrada || 0) + (it.custoCpc16.vCbsEntrada || 0),
    0
  );
  assert.ok(somaInformativaIbsCbs > 100, 'Fixture 271.591 deve possuir vIBS/vCBS teste > R$ 100');

  const env = montarJsdom();
  try {
    env.w.localStorage.setItem(
      CHAVE_STORAGE_EMPRESA_ATIVA,
      JSON.stringify({
        id: 'emp-lr-p01',
        cnpj: '00000000000191',
        razaoSocial: 'LUCRO REAL TESTE',
        uf: 'PR',
        municipioIbge: '4106902',
        perfis: [
          {
            id: 'p-lr',
            empresaId: 'emp-lr-p01',
            regimeTributario: 'LUCRO_REAL',
            vigenciaInicio: '2026-01-01',
            vigenciaFim: null,
          },
        ],
      })
    );

    globalThis.fetch = async (u) => {
      const url = String(u);
      if (url.includes('/api/rtc/status')) {
        return new Response(
          JSON.stringify({
            modoOperacao: 'hybrid_fallback',
            servicos: {
              regimeRegular: { online: false },
              simplesNacional: { online: false },
              danfse: { online: false },
            },
            rtcStatus: { mode: 'snapshot', stale: false, ageDays: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const ApuracaoAssistidaRfb = (await import('../components/ApuracaoAssistidaRfb.tsx')).default;

    const host = env.w.document.getElementById('p0p1-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(ApuracaoAssistidaRfb, { itensAuditados: sessao.itens }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    const card4Txt = host.querySelector('[data-testid="card-creditos-ibs-cbs-rfb"]')?.textContent || '';
    assert.ok(!card4Txt.includes('102,80'), 'NAO pode vazar R$ 102,80 informativos de 2026 para Card 4');
    assert.ok(!card4Txt.includes('890,00'), 'Com NF-e 2026 carregada, nao pode cair no simulado padrao R$ 890,00');
    assert.ok(card4Txt.includes('0,00'), 'Creditos IBS/CBS em nota de 2026 devem ser R$ 0,00');

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero act(): ${env.actWarnings.join(' | ')}`);
  } finally {
    env.restore();
  }
});

// ============================================================================
// P0.2: Orquestrador DAG — creditos independentes + IVA Dual por fora em 2027+
// ============================================================================
test('P0.2: Orquestrador DAG calcula creditos proprios por regime e aplica 10,50% por fora em 2027+', async () => {
  const xml271591 = await fs.readFile(
    join(process.cwd(), 'tests/fixtures/xml/reais-2026/41261204933756000144550010002715911870201187-NFe.xml'),
    'utf8'
  );
  const xml2027 = xml271591
    .replace(/2026-12-10/g, '2027-03-10')
    .replace(/<vIBS>0\.00<\/vIBS>/g, '<vIBS>1.00</vIBS>')
    .replace(/<vCBS>0\.00<\/vCBS>/g, '<vCBS>104.00</vCBS>');

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ valido: true }), { status: 503 });
  try {
    const res2026Sn = await orquestrarAnaliseNfeCompleta({
      xml: xml271591,
      perfilAdquirente: { regime: 'SIMPLES_NACIONAL', simplesOptanteHibrido2027: false },
      margemAlvoPct: 30,
      despesasVariaveisPct: 0,
    });
    const comp2026 = res2026Sn.etapas.custosEPrecificacao.comparativoRegimes;
    assert.equal(comp2026.SIMPLES_TRADICIONAL.creditosAproveitados, 0);
    assert.ok(
      comp2026.LUCRO_REAL.creditosAproveitados > 0,
      `Lucro Real nao pode herdar R$ 0,00 do Simples Nacional (obtido ${comp2026.LUCRO_REAL.creditosAproveitados})`
    );
    assert.ok(
      comp2026.LUCRO_PRESUMIDO.creditosAproveitados >= 0 &&
        comp2026.LUCRO_REAL.creditosAproveitados > comp2026.LUCRO_PRESUMIDO.creditosAproveitados,
      'Lucro Real deve aproveitar PIS/COFINS alem do ICMS do Lucro Presumido'
    );

    // Em 2027: Simples Hibrido, Presumido e Real aplicam IVA Dual 10,50% por fora
    const xmlMin2027 = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe><infNFe Id="NFe41270312345678000195550010000010011000010015" versao="4.00">
    <ide><cUF>41</cUF><mod>55</mod><serie>1</serie><nNF>1001</nNF><dhEmi>2027-03-10T10:00:00-03:00</dhEmi><tpNF>1</tpNF></ide>
    <emit><CNPJ>12345678000195</CNPJ><xNome>EMITENTE PR</xNome><enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT></emit>
    <dest><CNPJ>98765432000188</CNPJ><xNome>DEST PR</xNome><enderDest><UF>PR</UF></enderDest></dest>
    <det nItem="1">
      <prod><cProd>P1</cProd><xProd>PRODUTO INTEGRAL</xProd><NCM>84713012</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>1.00</qCom><vUnCom>100.00</vUnCom><vProd>100.00</vProd></prod>
      <imposto>
        <ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>100.00</vBC><pICMS>19.50</pICMS><vICMS>19.50</vICMS></ICMS00></ICMS>
        <PIS><PISAliq><CST>01</CST><vBC>0.00</vBC><pPIS>0.00</pPIS><vPIS>0.00</vPIS></PISAliq></PIS>
        <COFINS><COFINSAliq><CST>01</CST><vBC>0.00</vBC><pCOFINS>0.00</pCOFINS><vCOFINS>0.00</vCOFINS></COFINSAliq></COFINS>
        <IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>100.00</vBC><gIBSUF><pIBSUF>0.05</pIBSUF><vIBSUF>0.05</vIBSUF></gIBSUF><gIBSMun><pIBSMun>0.05</pIBSMun><vIBSMun>0.05</vIBSMun></gIBSMun><vIBS>0.10</vIBS><gCBS><pCBS>10.40</pCBS><vCBS>10.40</vCBS></gCBS></gIBSCBS></IBSCBS>
      </imposto>
    </det>
    <total><ICMSTot><vProd>100.00</vProd><vICMS>19.50</vICMS><vNF>110.50</vNF></ICMSTot></total>
  </infNFe></NFe>
</nfeProc>`;
    const res2027 = await orquestrarAnaliseNfeCompleta({
      xml: xmlMin2027,
      perfilAdquirente: { regime: 'SIMPLES_NACIONAL', simplesOptanteHibrido2027: false },
      margemAlvoPct: 30,
      despesasVariaveisPct: 0,
    });
    const comp2027 = res2027.etapas.custosEPrecificacao.comparativoRegimes;
    // No Simples Tradicional, CMV = 110.50; nos regimes com credito de IVA (10.50), Hibrido CMV = 100.00; Presumido/Real descontam tambem ICMS 19.50 -> CMV = 80.50
    assert.equal(comp2027.SIMPLES_HIBRIDO_2027.cmvLiquidoTotal, 100.0);
    assert.equal(comp2027.LUCRO_PRESUMIDO.cmvLiquidoTotal, 80.5);
    assert.equal(comp2027.LUCRO_REAL.cmvLiquidoTotal, 80.5);
    // Verifica IVA 10,50% por fora no Lucro Real: precoOp = 80.50 / (1 - (19.5 + 30)/100) = 80.50 / 0.505 = 159.41; vNF = 159.41 * 1.105 = 176.15
    assert.equal(comp2027.LUCRO_REAL.precoVendaSugerido, 176.15);
    void xml2027;
  } finally {
    globalThis.fetch = prevFetch;
  }
});

// ============================================================================
// P1.1: Paridade RTC honesta, cClassTrib + IS + DecimalHalfEven
// ============================================================================
test('P1.1: Paridade RTC aplica reducao real de CST/cClassTrib, respeita IS e nao exibe Paridade Exata offline', async () => {
  const redCesta = resolverReducaoCClassTribRtc('200', '200003');
  assert.equal(redCesta.reducaoIbsPct, 100);
  assert.equal(redCesta.reducaoCbsPct, 100);

  const red60 = resolverReducaoCClassTribRtc('200', '200034');
  assert.equal(red60.reducaoIbsPct, 60);
  assert.equal(red60.reducaoCbsPct, 60);

  const calcCesta = calcularParidadeLocalRegimeRegular({
    baseCalculo: 1000,
    ano: 2027,
    cst: '200',
    cClassTrib: '200003',
  });
  assert.equal(calcCesta.valorCbs, '0.00');
  assert.equal(calcCesta.valorIbsTotal, '0.00');

  const calcRed60 = calcularRegimeRegularLocal({
    id: 't-red60',
    versao: '1.0.0',
    dhFatoGerador: '2027-03-01T12:00:00-03:00',
    municipio: 4106902,
    uf: 'PR',
    tpDoc: 55,
    itens: [{ numero: 1, ncm: '20091200', cst: '200', cClassTrib: '200034', baseCalculo: 1000 }],
  });
  assert.equal(calcRed60.totais.valorCbsTotal, '41.60');
  assert.equal(calcRed60.totais.valorIbsTotal, '0.40');

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  try {
    const snZero = await calcularSimplesNacionalComFallback({
      id: 't-sn-zero',
      versao: '3.0.0',
      data: '2027-03-01',
      tpDoc: '55',
      CRT: '1',
      itens: [{ numero: 1, cAtivSN: '01', cClassTrib: '200003', ncm: '19059090', baseCalculo: '1000.00' }],
    });
    assert.equal(snZero.totais.valorCbsSnTotal, '0.00');
    assert.equal(snZero.totais.valorIbsSnTotal, '0.00');
  } finally {
    globalThis.fetch = prevFetch;
  }

  const calcComIs = calcularParidadeLocalSimples({
    baseCalculo: 1000,
    ano: 2027,
    cst: '000',
    cClassTrib: '000001',
    valorIs: 25.5,
  });
  assert.equal(calcComIs.valorImpostoSeletivo, '25.50');

  // UI JSDOM: quando fallback offline retornar origemCalculo FALLBACK_LOCAL_ESTIMADO, NAO pode exibir "Paridade Exata"
  const env = montarJsdom();
  try {
    globalThis.fetch = async (u) => {
      const url = String(u);
      if (url.includes('/api/rtc/status')) {
        return new Response(
          JSON.stringify({
            modoOperacao: 'hybrid_fallback',
            servicos: { regimeRegular: { online: false }, simplesNacional: { online: false }, danfse: { online: false } },
            rtcStatus: { mode: 'snapshot', stale: false, ageDays: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/api/rtc/calcular-regular')) {
        return new Response(
          JSON.stringify({
            origemCalculo: 'FALLBACK_LOCAL_ESTIMADO',
            versaoMotor: 'motor-local-estimado-v2',
            totais: {
              baseCalculoTotal: '1000.00',
              valorCbsTotal: '104.00',
              valorIbsTotal: '1.00',
              valorImpostoSeletivoTotal: '0.00',
              valorTributosTotal: '105.00',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const ApuracaoAssistidaRfb = (await import('../components/ApuracaoAssistidaRfb.tsx')).default;

    const host = env.w.document.getElementById('p0p1-root');
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(ApuracaoAssistidaRfb));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const btnPar = host.querySelector('[data-testid="btn-simular-paridade-rtc"]');
    await act(async () => {
      btnPar.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const badgeTxt = host.querySelector('[data-testid="badge-divergencia-paridade"]')?.textContent || '';
    assert.ok(!/Paridade Exata/i.test(badgeTxt), 'Modo offline jamais pode exibir "Paridade Exata"');
    assert.ok(/Sidecar RFB Offline/i.test(badgeTxt), `Deve alertar sidecar offline; obtido: ${badgeTxt}`);

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0);
  } finally {
    env.restore();
  }
});

// ============================================================================
// P1.2 & P1.3: Hash #1/#6, hidratacao, ncm-abas limpo, sem oclusao e deduplicacao HTTP
// ============================================================================
test('P1.2 & P1.3: Hash #1/#6 correto, cabecalho sem duplicacao, hidratacao e deduplicacao HTTP', async () => {
  invalidarClientFetchCache();

  // 1. Teste unitario da deduplicacao de Promise em voo + TTL + invalidacao
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 15));
    return new Response(JSON.stringify({ ok: true, seq: calls }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const paralelo = await Promise.all([
    fetchJsonDeduplicado('/api/empresas', '/api/empresas'),
    fetchJsonDeduplicado('/api/empresas', '/api/empresas'),
    fetchJsonDeduplicado('/api/empresas', '/api/empresas'),
    fetchJsonDeduplicado('/api/empresas', '/api/empresas'),
    fetchJsonDeduplicado('/api/empresas', '/api/empresas'),
  ]);
  assert.equal(calls, 1, '5 chamadas simultaneas devem resultar em exatamente 1 fetch');
  assert.ok(paralelo.every((r) => r.ok && r.data.seq === 1));
  invalidarClientFetchCache('/api/empresas');
  await fetchJsonDeduplicado('/api/empresas', '/api/empresas');
  assert.equal(calls, 2, 'Apos invalidar cache, nova chamada deve disparar novo fetch');

  // 2. Hash #1, #6, ncm-abas limpo, context pill sem duplicacao e <= 1 fetch inicial em Home
  const env = montarJsdom();
  try {
    invalidarClientFetchCache();
    let empGets = 0;
    let rtcGets = 0;
    globalThis.fetch = async (u) => {
      const url = String(u);
      if (url.includes('/api/empresas')) {
        empGets++;
        return new Response(JSON.stringify({ sucesso: true, total: 1, empresas: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/rtc/status')) {
        rtcGets++;
        return new Response(
          JSON.stringify({
            modoOperacao: 'hybrid_fallback',
            servicos: { regimeRegular: { online: false }, simplesNacional: { online: false }, danfse: { online: false } },
            rtcStatus: { mode: 'snapshot', stale: false, ageDays: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Home = (await import('../app/page.tsx')).default;

    // 2a. Hash #6 deve abrir apuracao-rfb e context pill exibe "06 Apuração Assistida RFB" (sem "6 ·")
    env.w.history.replaceState(null, '', '#6');
    env.w.sessionStorage.setItem('ncm-itens-auditados', JSON.stringify([{ cProd: 'X-TEST', xProd: 'ITEM' }]));
    const host = env.w.document.getElementById('p0p1-root');
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Home));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    assert.equal(host.querySelector('main')?.id, 'apuracao-rfb', 'Hash #6 deve abrir aba 6 (apuracao-rfb)');
    const pillTxt = host.querySelector('.st-context-pill')?.textContent || '';
    assert.ok(pillTxt.includes('06') && pillTxt.includes('Apuração Assistida RFB'));
    assert.ok(!pillTxt.includes('6 ·'), `Context pill nao deve repetir numero: "${pillTxt}"`);
    assert.equal(empGets, 1, 'Carga inicial deve disparar apenas 1 GET /api/empresas');
    assert.equal(rtcGets, 1, 'Carga inicial deve disparar apenas 1 GET /api/rtc/status');

    // 2b. Mudar hash para #1 deve abrir auditoria e limpar ncm-abas orfao
    env.w.sessionStorage.setItem('ncm-abas', 'parametrizar');
    await act(async () => {
      env.w.location.hash = '#1';
      env.w.dispatchEvent(new env.w.HashChangeEvent('hashchange'));
    });
    assert.equal(host.querySelector('main')?.id, 'auditoria', 'Hash #1 deve abrir aba 1 (auditoria)');
    assert.equal(env.w.sessionStorage.getItem('ncm-abas'), null, 'ncm-abas orfao deve ser limpo ao trocar de aba');

    // 2c. Verificar que Precificar.tsx usa botao inline (nao flutuante oclusivo st-drawer-edge-trigger)
    const precSrc = await fs.readFile(join(process.cwd(), 'components/Precificar.tsx'), 'utf8');
    assert.ok(precSrc.includes('st-drawer-inline-trigger'), 'Precificar deve usar botao inline no fluxo da pagina');
    assert.ok(!precSrc.includes('st-drawer-edge-trigger'), 'Precificar nao deve manter botao fixo oclusivo no centro da tela');

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0);
  } finally {
    env.restore();
    invalidarClientFetchCache();
  }
});
