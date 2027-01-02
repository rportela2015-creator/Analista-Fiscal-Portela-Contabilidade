import { readFileSync as __readFileSync } from 'node:fs';
const __pkgVersion = JSON.parse(__readFileSync('package.json', 'utf8')).version;
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import {
  resolverRegimeEmpresaAtiva,
  detectarMetadadosXmlDfe,
  executarValidacaoXmlFallbackLocal,
  calcularPainelCreditosPorRegime,
  sanitizarCelulaCsv,
  gerarRelatorioApuracaoRfbHtml,
  gerarMemoriaApuracaoRfbCsv,
} from '../lib/fiscal/relatorio-apuracao-rfb.ts';
import { avaliarCicloCreditoPorTributo } from '../lib/fiscal/ciclo-credito.ts';
import { PORTELA_VERSION } from '../lib/relatorio-header.ts';
import { CHAVE_STORAGE_EMPRESA_ATIVA } from '../lib/hooks/useEmpresaAtiva.ts';

function gerarChave44Mod11(base43) {
  let soma = 0;
  let peso = 2;
  for (let i = base43.length - 1; i >= 0; i--) {
    soma += Number(base43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dv = resto === 0 || resto === 1 ? 0 : 11 - resto;
  return `${base43}${dv}`;
}

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="e5-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const actWarnings = [];
  const errosReact = [];

  const prevEnv = {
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
    if (/not wrapped in act\(/i.test(msg)) {
      actWarnings.push(msg);
    }
    if (/Rendered more hooks|Rendered fewer hooks|Minified React error/i.test(msg)) {
      errosReact.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  return {
    w,
    actWarnings,
    errosReact,
    restore() {
      g.window = prevEnv.window;
      g.document = prevEnv.document;
      Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
      Object.defineProperty(g, 'localStorage', { value: prevEnv.localStorage, writable: true, configurable: true });
      Object.defineProperty(g, 'sessionStorage', { value: prevEnv.sessionStorage, writable: true, configurable: true });
      g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
      console.error = prevEnv.consoleError;
      g.fetch = prevEnv.fetch;
      g.ResizeObserver = prevEnv.ResizeObserver;
      dom.window.close();
    },
  };
}

test('E5-1: Regime real da empresa ativa (zero fallback cego LUCRO_REAL) e comparativo Com Split x Sem Split (DecimalHalfEven)', () => {
  // 1. Empresa A.L.ALESSI & C.R.ALESSI LTDA do Simples Nacional (mesmo com perfil futuro / sem perfil vigente hoje)
  const empresaAlessi = {
    id: 'alessi-001',
    escritorioId: '00000000-0000-4000-8000-000000000001',
    cnpj: '80815574000157',
    razaoSocial: 'A.L.ALESSI & C.R.ALESSI LTDA',
    uf: 'PR',
    municipioIbge: '4120606',
    ativo: true,
    criadoEm: '2026-01-01T00:00:00Z',
    atualizadoEm: '2026-01-01T00:00:00Z',
    metadata: {
      simplesNacional: { optanteSimples: true, optanteMei: false },
      regimeTributarioSugerido: 'SIMPLES_NACIONAL',
    },
    perfis: [
      {
        id: 'p-1',
        empresaId: 'alessi-001',
        escritorioId: '00000000-0000-4000-8000-000000000001',
        regimeTributario: 'SIMPLES_NACIONAL',
        vigenciaInicio: '2027-01-01',
        vigenciaFim: null,
        aliquotasEfetivas: {},
        simplesOptanteHibrido2027: false,
        beneficiosParana: { diferimentoParcialArt28: false, optanteRotSt: false, reducoesBcAtivas: [] },
        reformaTributaria: { optanteSplitPayment2026: false, creditoPresumidoIbsCbs: false },
        criadoEm: '2026-01-01T00:00:00Z',
        atualizadoEm: '2026-01-01T00:00:00Z',
      },
    ],
  };

  // Mesma empresa quando perfilAtivo vem null porque vigenciaInicio > hoje: jamais deve virar LUCRO_REAL
  const resolvidoSn = resolverRegimeEmpresaAtiva(empresaAlessi, null);
  assert.equal(resolvidoSn.regime, 'SIMPLES_NACIONAL');
  assert.equal(resolvidoSn.ehSimplesTradicional, true);
  assert.equal(resolvidoSn.origemRegime, 'PERFIL_EMPRESA');

  // Empresa ativa sem perfil algum cadastrado tambem nao cai em LUCRO_REAL
  const empresaSemPerfil = { ...empresaAlessi, perfis: [], metadata: null };
  const resolvidoConservador = resolverRegimeEmpresaAtiva(empresaSemPerfil, null);
  assert.equal(resolvidoConservador.regime, 'SIMPLES_NACIONAL');
  assert.equal(resolvidoConservador.origemRegime, 'NAO_CONFIGURADO');

  // Painel Simples Nacional: ICMS R$ 0,00 + vedacao LC 123/2006 art. 23 & LC 214/2025 art. 41
  const painelSn = calcularPainelCreditosPorRegime({
    regimeEmpresa: resolvidoSn.regime,
    simplesOptanteHibrido: resolvidoSn.simplesOptanteHibrido,
    creditoDestacadoSimulado: 890.0,
    estagioExtincao: 'SPLIT_PAYMENT',
    anoApuracao: 2027,
  });
  assert.equal(painelSn.elegivelCreditoIcms, false);
  assert.match(painelSn.avisoIcms, /LC 123\/2006,\s*art\. 23/i);
  assert.equal(painelSn.vedacaoSimplesTradicional, true);
  assert.equal(painelSn.destacado, 0);
  assert.equal(painelSn.apropriavel, 0);
  assert.equal(painelSn.aApropriar, 0);
  assert.equal(painelSn.comparativoSplitApuracao.aplicavel, false);
  assert.equal(painelSn.comparativoSplitApuracao.deltaCapitalDeGiro, 0);
  assert.match(painelSn.orientacaoRegime, /LC 214\/2025,\s*art\. 41/i);

  // Lucro Real (2027): Split Payment vs Art. 47 (tolerancia 0 centavos)
  const painelLr = calcularPainelCreditosPorRegime({
    regimeEmpresa: 'LUCRO_REAL',
    creditoDestacadoSimulado: 890.0,
    estagioExtincao: 'AGUARDANDO_FORNECEDOR',
    anoApuracao: 2027,
  });
  assert.equal(painelLr.elegivelCreditoIcms, true);
  assert.equal(painelLr.destacado, 890);
  assert.equal(painelLr.apropriavel, 0);
  assert.equal(painelLr.aApropriar, 890);
  assert.equal(painelLr.comparativoSplitApuracao.aplicavel, true);
  assert.equal(painelLr.comparativoSplitApuracao.comSplitPayment.apropriavelImediato, 890);
  assert.equal(painelLr.comparativoSplitApuracao.comSplitPayment.aApropriar, 0);
  assert.equal(painelLr.comparativoSplitApuracao.comSplitPayment.status, 'ELEGIVEL_APROPRIACAO');
  assert.equal(painelLr.comparativoSplitApuracao.semSplitPayment.apropriavelImediato, 0);
  assert.equal(painelLr.comparativoSplitApuracao.semSplitPayment.aApropriar, 890);
  assert.equal(painelLr.comparativoSplitApuracao.semSplitPayment.status, 'BLOQUEADO_AGUARDANDO_EXTINCAO');
  assert.equal(painelLr.comparativoSplitApuracao.deltaCapitalDeGiro, 890);

  // Simples Hibrido com extincao parcial 33.33% fecha exatamente com DecimalHalfEven
  const painelHib = calcularPainelCreditosPorRegime({
    regimeEmpresa: 'simples',
    simplesOptanteHibrido: true,
    creditoDestacadoSimulado: 1234.56,
    estagioExtincao: 'EXTINCAO_PARCIAL',
    percentualExtincaoParcial: 33.33,
    anoApuracao: 2027,
  });
  assert.equal(painelHib.regime, 'SIMPLES_HIBRIDO');
  assert.equal(painelHib.vedacaoSimplesTradicional, false);
  assert.equal(Math.round((painelHib.apropriavel + painelHib.aApropriar) * 100), 123456);
  assert.equal(painelHib.comparativoSplitApuracao.deltaCapitalDeGiro, 1234.56);
});

test('E5-2: Autodetecao <mod>65</mod> NFC-e 2022 e Fallback Local Offline sem "fetch failed" bruto', () => {
  const chaveNfce2022 = gerarChave44Mod11('4122018081557400015765001000001234100001234');
  const xmlNfce2022 = `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
    <NFe>
      <infNFe Id="NFe${chaveNfce2022}" versao="4.00">
        <ide>
          <cUF>41</cUF>
          <mod>65</mod>
          <serie>1</serie>
          <nNF>1234</nNF>
          <dhEmi>2022-01-15T14:22:00-03:00</dhEmi>
        </ide>
        <emit><CRT>1</CRT></emit>
      </infNFe>
    </NFe>
    <protNFe><infProt><cStat>100</cStat></infProt></protNFe>
  </nfeProc>`;

  const meta = detectarMetadadosXmlDfe(xmlNfce2022);
  assert.equal(meta.modelo, '65');
  assert.equal(meta.tipoUiSugerido, 'nfce');
  assert.equal(meta.subtipoUiSugerido, 'documento');
  assert.equal(meta.chaveAcesso, chaveNfce2022);
  assert.equal(meta.anoEmissao, 2022);
  assert.equal(meta.crtEmitente, '1');
  assert.equal(meta.possuiGrupoIbsCbs, false);

  // Quando o seletor ja foi autodetectado para nfce e sidecar caiu com "fetch failed"
  const fbOk = executarValidacaoXmlFallbackLocal({
    xml: xmlNfce2022,
    tipoSelecionado: 'nfce',
    subtipoSelecionado: 'documento',
    erroRedeSidecar: 'fetch failed',
  });
  assert.equal(fbOk.sucesso, true);
  assert.equal(fbOk.validoEstruturalmente, true);
  assert.equal(fbOk.modoOperacional, 'FALLBACK_LOCAL_DETERMINISTICO');
  assert.equal(fbOk.xsdOficialRfbPendente, true);
  assert.equal(fbOk.alertaPeriodoAnterior2026, true);
  assert.equal(fbOk.divergenciaModelo, false);
  assert.ok(!/fetch failed/i.test(fbOk.resumoDiagnostico), 'Nunca exibir mensagem crua "fetch failed"');
  assert.ok(fbOk.achados.some((a) => a.codigo === 'XML-PERIODO-PRE-2026'));
  assert.ok(fbOk.achados.some((a) => a.codigo === 'XSD-OFICIAL-RFB-PENDENTE'));

  // Divergencia de modelo (XML mod 65 com seletor em nfe) + DV invalido + bloqueio XXE
  const fbDivergente = executarValidacaoXmlFallbackLocal({
    xml: xmlNfce2022.replace(chaveNfce2022, `${chaveNfce2022.slice(0, 43)}${(Number(chaveNfce2022[43]) + 1) % 10}`),
    tipoSelecionado: 'nfe',
    subtipoSelecionado: 'documento',
    erroRedeSidecar: 'Circuit Breaker OPEN',
  });
  assert.equal(fbDivergente.validoEstruturalmente, false);
  assert.equal(fbDivergente.divergenciaModelo, true);
  assert.ok(fbDivergente.achados.some((a) => a.codigo === 'XML-CHAVE-44D-INVALIDA'));
  assert.ok(fbDivergente.achados.some((a) => a.codigo === 'XML-MODELO-DIVERGENTE-SELETOR'));

  const fbXxe = executarValidacaoXmlFallbackLocal({
    xml: '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><NFe/>',
    tipoSelecionado: 'nfe',
    subtipoSelecionado: 'documento',
  });
  assert.equal(fbXxe.sucesso, false);
  assert.equal(fbXxe.validoEstruturalmente, false);
  assert.ok(fbXxe.achados.some((a) => a.codigo === 'XML-XXE-BLOQUEADO'));
});

test('E5-3: Exportacao HTML/CSV segura (v8.8.0 + XSS + Formula Injection), UI JSDOM sem act() e DEP-1', async () => {
  assert.strictEqual(PORTELA_VERSION, `v${__pkgVersion}`);
  assert.match(PORTELA_VERSION, /^v\d+\.\d+\.\d+$/);

  // 1. Exportacao HTML com payload XSS e CSV com payload Formula Injection
  const mapaCredito = avaliarCicloCreditoPorTributo({
    regimeAdquirente: 'LUCRO_REAL',
    crtAdquirente: '3',
    destinacao: 'revenda',
    anoFatoGerador: 2027,
    documentoValidadoTecnicamente: true,
    debitoFornecedorExtintoSplitOuRad: true,
    valoresFornecedorXml: {
      icms: { cstOuCsosn: '00', valor: 195.0 },
      ibs: { cst: '000', cClassTrib: '000001', valor: 10.0 },
      cbs: { cst: '000', cClassTrib: '000001', valor: 880.0 },
    },
    timestampIso: '2027-03-01T12:00:00Z',
  });

  const painelLr = calcularPainelCreditosPorRegime({
    regimeEmpresa: 'LUCRO_REAL',
    creditoDestacadoSimulado: 890.0,
    estagioExtincao: 'SPLIT_PAYMENT',
    anoApuracao: 2027,
  });

  const payloadExport = {
    dataHora: '09/12/2026 11:55:00',
    empresa: {
      razaoSocial: '=cmd|"/C calc"!A0 <script>alert("xss")</script>',
      cnpj: '80815574000157',
      uf: 'PR',
    },
    regimeResolvido: {
      regime: 'LUCRO_REAL',
      rotulo: 'Lucro Real (CRT 3)',
      origemRegime: 'PERFIL_VIGENTE',
      simplesOptanteHibrido: false,
      ehSimplesTradicional: false,
    },
    modoOperacionalSaude: 'LOCAL_DETERMINISTICO',
    servicos: [
      {
        nome: 'rtc-regime-regular',
        titulo: 'Calculadora RTC — Regime Regular',
        porta: '8080',
        online: false,
        circuitBreaker: 'OPEN',
        erro: '+EVIL()',
      },
    ],
    validacaoXml: {
      modoOperacional: 'FALLBACK_LOCAL_DETERMINISTICO',
      valido: true,
      tipo: 'nfce',
      subtipo: 'documento',
      mensagem: 'Validação local concluída',
      achados: [{ codigo: 'XSD-OFICIAL-RFB-PENDENTE', severidade: 'INFO', mensagem: 'Pendente offline' }],
    },
    paridade: {
      origemCalculo: 'FALLBACK_LOCAL_ESTIMADO',
      divergenciaMaximaCentavos: 0,
      linhas: [{ campo: 'CBS', localValor: '88.00', rfbValor: '88.00', diferencaCentavos: 0 }],
    },
    painelPorRegime: painelLr,
    painelCreditos: { destacado: 890, aApropriar: 0, apropriavel: 890, pctExtinto: 100 },
    mapaCicloCredito: mapaCredito,
    trilhaEventos: mapaCredito.CBS.visao3EstadoCredito.trilhaTransicoes.map((t) => ({
      tributo: 'CBS',
      ...t,
    })),
  };

  const html = gerarRelatorioApuracaoRfbHtml(payloadExport);
  assert.ok(html.includes(PORTELA_VERSION));
  assert.ok(html.includes('Com Split Payment'));
  assert.ok(html.includes('Sem Split Payment'));
  assert.ok(html.includes('PIS_COFINS') && html.includes('ICMS') && html.includes('CBS'));
  assert.ok(!html.includes('<script>alert("xss")</script>'), 'Script bruto proibido no HTML');
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));

  const csv = gerarMemoriaApuracaoRfbCsv(payloadExport);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV deve iniciar com UTF-8 BOM');
  assert.ok(csv.includes(';'), 'CSV deve usar delimitador ";"');
  assert.ok(csv.includes('COM_SPLIT_PAYMENT_ART_27'));
  assert.ok(csv.includes('SEM_SPLIT_PAYMENT_ART_47'));
  assert.ok(csv.includes("'=cmd|"), 'CSV Formula Injection deve ser neutralizado com aspa simples');
  assert.ok(csv.includes("'+EVIL()"), 'Prefixo "+" deve ser neutralizado com aspa simples');
  assert.equal(sanitizarCelulaCsv('-1+1'), "'-1+1");
  assert.equal(sanitizarCelulaCsv('@SUM(A1)'), "'@SUM(A1)");

  // 2. Renderizacao JSDOM de ApuracaoAssistidaRfb com empresa Simples + XML mod 65 offline
  const env = montarJsdom();
  try {
    const empresaAlessi = {
      id: 'alessi-jsdom',
      escritorioId: '00000000-0000-4000-8000-000000000001',
      cnpj: '80815574000157',
      razaoSocial: 'A.L.ALESSI & C.R.ALESSI LTDA',
      uf: 'PR',
      municipioIbge: '4120606',
      ativo: true,
      criadoEm: '2026-01-01T00:00:00Z',
      atualizadoEm: '2026-01-01T00:00:00Z',
      perfis: [
        {
          id: 'p-sn',
          empresaId: 'alessi-jsdom',
          escritorioId: '00000000-0000-4000-8000-000000000001',
          regimeTributario: 'SIMPLES_NACIONAL',
          vigenciaInicio: '2026-01-01',
          vigenciaFim: null,
          aliquotasEfetivas: { icmsEfetivo: 3.5 },
          simplesOptanteHibrido2027: false,
          beneficiosParana: { diferimentoParcialArt28: false, optanteRotSt: false, reducoesBcAtivas: [] },
          reformaTributaria: { optanteSplitPayment2026: false, creditoPresumidoIbsCbs: false },
          criadoEm: '2026-01-01T00:00:00Z',
          atualizadoEm: '2026-01-01T00:00:00Z',
        },
      ],
    };
    env.w.localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(empresaAlessi));

    globalThis.fetch = async (u) => {
      const url = String(typeof u === 'string' ? u : u?.url || '');
      if (url.includes('/api/rtc/status')) {
        return new Response(
          JSON.stringify({
            modoOperacao: 'hybrid_fallback',
            servicos: {
              regimeRegular: { online: false, circuitBreaker: 'OPEN' },
              simplesNacional: { online: false, circuitBreaker: 'CLOSED' },
              danfse: { online: false, circuitBreaker: 'CLOSED' },
            },
            rtcStatus: { mode: 'snapshot', stale: false, ageDays: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/api/rtc/validar-xml')) {
        throw new Error('fetch failed');
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const ApuracaoAssistidaRfb = (await import('../components/ApuracaoAssistidaRfb.tsx')).default;

    const host = env.w.document.getElementById('e5-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(ApuracaoAssistidaRfb));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    // Regime real do Simples exibido (nunca LUCRO_REAL)
    const badgeRegime = host.querySelector('[data-testid="badge-regime-empresa-aba6"]')?.textContent?.trim();
    assert.equal(badgeRegime, 'SIMPLES_NACIONAL');
    const avisoSimples = host.querySelector('[data-testid="aviso-vedacao-simples-aba6"]')?.textContent || '';
    assert.match(avisoSimples, /LC 123\/2006,\s*art\. 23/i);
    assert.ok(host.querySelector('[data-testid="comparativo-split-apuracao-rfb"]'));

    // Autodetecao NFC-e (mod 65) + fallback local offline ao clicar validar XML
    const chaveNfce = gerarChave44Mod11('4122018081557400015765001000001234100001234');
    const xmlNfce = `<nfeProc><NFe><infNFe Id="NFe${chaveNfce}"><ide><mod>65</mod><dhEmi>2022-01-15T10:00:00-03:00</dhEmi></ide></infNFe></NFe></nfeProc>`;
    const textarea = host.querySelector('#rtc-xml-textarea');
    const setter = Object.getOwnPropertyDescriptor(env.w.HTMLTextAreaElement.prototype, 'value').set;
    await act(async () => {
      setter.call(textarea, xmlNfce);
      textarea.dispatchEvent(new env.w.Event('input', { bubbles: true }));
    });

    const selectTipo = host.querySelector('#rtc-xml-tipo');
    assert.equal(selectTipo.value, 'nfce', 'XML <mod>65</mod> deve autoselecionar NFC-e (Mod. 65)');

    const btnValidar = host.querySelector('[data-testid="btn-validar-xml-rtc"]');
    await act(async () => {
      btnValidar.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const resVal = host.querySelector('[data-testid="resultado-validacao-xml-rtc"]')?.textContent || '';
    assert.ok(resVal.includes('FALLBACK_LOCAL_DETERMINISTICO'));
    assert.ok(resVal.includes('XML-PERIODO-PRE-2026'));
    assert.ok(!/fetch failed/i.test(resVal), 'UI jamais deve exibir erro cru "fetch failed"');

    // Exportacoes unificadas no ExportMenuDropdown (>= 44px)
    const btnExportMenu = host.querySelector('[data-testid="btn-exportar-menu-aba6"]');
    assert.equal(btnExportMenu?.style.minHeight, '44px');

    await act(async () => {
      btnExportMenu.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const menuItemsHtml = Array.from(host.querySelectorAll('[role="menuitem"]'));
    const itemHtml = menuItemsHtml.find((el) => /Laudo HTML/i.test(el.textContent || ''));
    assert.ok(itemHtml, 'Menu deve conter item Exportar Laudo HTML');
    assert.equal(itemHtml.style.minHeight, '44px');
    await act(async () => {
      itemHtml.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.match(
      host.querySelector('[data-testid="feedback-exportacao-aba6"]')?.textContent || '',
      /relatorio_apuracao_rfb_\d{4}-\d{2}-\d{2}\.html/
    );

    await act(async () => {
      btnExportMenu.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const menuItemsCsv = Array.from(host.querySelectorAll('[role="menuitem"]'));
    const itemCsv = menuItemsCsv.find((el) => /Memória CSV/i.test(el.textContent || ''));
    assert.ok(itemCsv, 'Menu deve conter item Exportar Memória CSV');
    assert.equal(itemCsv.style.minHeight, '44px');
    await act(async () => {
      itemCsv.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.match(
      host.querySelector('[data-testid="feedback-exportacao-aba6"]')?.textContent || '',
      /memoria_apuracao_rfb_\d{4}-\d{2}-\d{2}\.csv/
    );

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
    assert.equal(env.errosReact.length, 0, `Zero erros React: ${env.errosReact.join(' | ')}`);
  } finally {
    env.restore();
  }

  // 3. Fronteira DEP-1 (zero imports node:*)
  for (const rel of ['lib/fiscal/relatorio-apuracao-rfb.ts', 'components/ApuracaoAssistidaRfb.tsx']) {
    const src = await fs.readFile(path.join(process.cwd(), rel), 'utf8');
    assert.ok(!/['"]node:/.test(src), `${rel} nao pode importar modulos node:* (DEP-1)`);
  }
});
