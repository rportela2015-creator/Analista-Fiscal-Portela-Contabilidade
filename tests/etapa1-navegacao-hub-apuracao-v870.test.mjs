import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="e1-root"></div></body></html>', {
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

function criarFetchMockPublico(handlersApi) {
  return async (u, init) => {
    let url = String(typeof u === 'string' ? u : u?.url || '');
    if (url.includes('?v=')) url = url.split('?v=')[0];
    const pathClean = url.replace(/^https?:\/\/[^/]+/, '');

    if (handlersApi[pathClean]) {
      return handlersApi[pathClean](url, init);
    }

    if (pathClean === '/api/empresas') {
      return new Response(JSON.stringify({ sucesso: true, empresas: [], total: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    const rel = pathClean.replace(/^\//, '');
    try {
      const buf = await fs.readFile(`${process.cwd()}/public/${rel}`, 'utf8');
      return new Response(buf, { status: 200, headers: { 'content-type': 'application/json' } });
    } catch {
      return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    }
  };
}

test('E1-1 Ordem e rotulos exatos das 9 abas (0..8) em app/page.tsx + WCAG AA', async () => {
  const env = montarJsdom();
  try {
    globalThis.fetch = criarFetchMockPublico({
      '/api/rtc/status': () =>
        new Response(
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
        ),
    });

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Home = (await import('../app/page.tsx')).default;

    const host = env.w.document.getElementById('e1-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(Home));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    const tablist = host.querySelector('nav[role="tablist"]');
    assert.ok(tablist, 'app/page.tsx deve renderizar nav[role="tablist"]');

    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    assert.equal(tabs.length, 9, 'Navegacao principal deve possuir exatamente 9 abas (0 a 8)');

    const esperadas = [
      { id: 'clientes', rotulo: '0 · Clientes & Perfis Tributários' },
      { id: 'auditoria', rotulo: '1 · Auditoria (Entrada)' },
      { id: 'lote', rotulo: '2 · Auditar em Lote (CSV)' },
      { id: 'precificar', rotulo: '3 · Precificação & Margens' },
      { id: 'parametrizar', rotulo: '4 · Parametrização de ERP' },
      { id: 'classificar-consultar', rotulo: '5 · Classificar Produto / Consultar Códigos' },
      { id: 'apuracao-rfb', rotulo: '6 · Apuração Assistida RFB' },
      { id: 'credito-estoque', rotulo: '7 · Estoque' },
      { id: 'legislacao-regras', rotulo: '8 · Legislação e Regras de Cálculo' },
    ];

    tabs.forEach((btn, idx) => {
      assert.equal(btn.getAttribute('aria-controls'), esperadas[idx].id, `Aba ${idx} aria-controls`);
      assert.ok(
        String(btn.textContent || '').includes(esperadas[idx].rotulo),
        `Aba ${idx} rotulo esperado "${esperadas[idx].rotulo}", obtido "${btn.textContent}"`
      );
      assert.equal(btn.style.minHeight, '44px', `Aba ${idx} deve ter alvo tátil minHeight: 44px`);
    });

    assert.equal(tabs[0].getAttribute('aria-selected'), 'true', 'Aba inicial padrao deve ser 0 · Clientes');
    assert.equal(host.querySelector('main')?.id, 'clientes', 'Main deve iniciar com id="clientes"');

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
    assert.equal(env.errosReact.length, 0, `Zero erros React: ${env.errosReact.join(' | ')}`);
  } finally {
    env.restore();
  }
});

test('E1-2 Migracao retroativa de localStorage legado e atalhos cross-tab (Auditoria -> Precificar/Parametrizar/RFB, Classificar -> Parametrizar)', async () => {
  const casosLegados = [
    { chave: 'portela_aba_ativa_v1', valor: 'empresas', expectedTab: 'clientes', expectedSubAba: '' },
    { chave: 'portela_aba_ativa_v1', valor: 'classificar', expectedTab: 'classificar-consultar', expectedSubAba: 'classificar' },
    { chave: 'portela_aba_ativa_v1', valor: 'consultar', expectedTab: 'classificar-consultar', expectedSubAba: 'consultar' },
    { chave: 'portela_aba_ativa', valor: 'auditoria-entrada', expectedTab: 'auditoria', expectedSubAba: '' },
    { chave: 'ncm-abas', valor: '5', expectedTab: 'auditoria', expectedSubAba: '' },
  ];

  const env = montarJsdom();
  try {
    globalThis.fetch = criarFetchMockPublico({
      '/api/rtc/status': () =>
        new Response(
          JSON.stringify({
            modoOperacao: 'hybrid_fallback',
            servicos: { regimeRegular: { online: false }, simplesNacional: { online: false }, danfse: { online: false } },
            rtcStatus: { mode: 'snapshot', stale: false, ageDays: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    });

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Home = (await import('../app/page.tsx')).default;

    for (const caso of casosLegados) {
      env.w.localStorage.clear();
      env.w.sessionStorage.clear();
      env.w.history.replaceState(null, '', '#');
      env.w.localStorage.setItem(caso.chave, caso.valor);

      const host = env.w.document.createElement('div');
      env.w.document.body.appendChild(host);
      const root = createRoot(host);

      await act(async () => {
        root.render(React.createElement(Home));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      assert.equal(
        host.querySelector('main')?.id,
        caso.expectedTab,
        `Migracao ${caso.chave}=${caso.valor} deve abrir "${caso.expectedTab}"`
      );
      assert.equal(
        env.w.localStorage.getItem('portela_aba_ativa_v4'),
        caso.expectedTab,
        'Deve persistir ID semantico migrado em portela_aba_ativa_v4'
      );
      if (caso.expectedSubAba) {
        const stub = host.querySelector('[data-dynamic-stub="1"]');
        assert.equal(
          stub?.getAttribute('data-subaba-inicial'),
          caso.expectedSubAba,
          `Hub deve receber subAbaInicial=${caso.expectedSubAba}`
        );
      }

      await act(async () => {
        root.unmount();
      });
      host.remove();
    }

    // Retrocompatibilidade de hashes #reforma, #regras, #legislacao-regras e #credito-estoque
    for (const casoHash of [
      { hash: '#reforma', expectedTab: 'legislacao-regras', expectedSub: 'reforma' },
      { hash: '#regras', expectedTab: 'legislacao-regras', expectedSub: 'regras' },
      { hash: '#legislacao-regras', expectedTab: 'legislacao-regras', expectedSub: '' },
      { hash: '#credito-estoque', expectedTab: 'credito-estoque', expectedSub: '' },
    ]) {
      env.w.localStorage.clear();
      env.w.sessionStorage.clear();
      env.w.history.replaceState(null, '', casoHash.hash);

      const hostHash = env.w.document.createElement('div');
      env.w.document.body.appendChild(hostHash);
      const rootHash = createRoot(hostHash);

      await act(async () => {
        rootHash.render(React.createElement(Home));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      assert.equal(
        hostHash.querySelector('main')?.id,
        casoHash.expectedTab,
        `Hash ${casoHash.hash} deve abrir "${casoHash.expectedTab}"`
      );
      if (casoHash.expectedSub) {
        const stub = hostHash.querySelector('[data-dynamic-stub="1"]');
        assert.equal(
          stub?.getAttribute('data-subaba-inicial'),
          casoHash.expectedSub,
          `Hash ${casoHash.hash} deve propagar subAbaInicial="${casoHash.expectedSub}"`
        );
      }

      await act(async () => {
        rootHash.unmount();
      });
      hostHash.remove();
    }

    // Teste dos atalhos cross-tab via navegar-aba e botao contextual Aba 6
    env.w.localStorage.clear();
    env.w.history.replaceState(null, '', '#');
    const hostNav = env.w.document.createElement('div');
    env.w.document.body.appendChild(hostNav);
    const rootNav = createRoot(hostNav);

    await act(async () => {
      rootNav.render(React.createElement(Home));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    // Auditoria -> Precificar [3]
    await act(async () => {
      env.w.dispatchEvent(new env.w.CustomEvent('navegar-aba', { detail: { tab: 'precificar' } }));
    });
    assert.equal(hostNav.querySelector('main')?.id, 'precificar');

    // Precificar -> Apuracao Assistida RFB [6] via atalho contextual
    const atalhoRfb = hostNav.querySelector('[data-testid="shortcut-apuracao-rfb"]');
    assert.ok(atalhoRfb, 'Atalho para Apuracao Assistida RFB deve aparecer em Precificar');
    await act(async () => {
      atalhoRfb.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(hostNav.querySelector('main')?.id, 'apuracao-rfb');

    // Auditoria -> Parametrizar [4]
    await act(async () => {
      env.w.dispatchEvent(new env.w.CustomEvent('navegar-aba', { detail: { tab: 'auditoria-entrada' } }));
    });
    assert.equal(hostNav.querySelector('main')?.id, 'auditoria');
    await act(async () => {
      env.w.dispatchEvent(new env.w.CustomEvent('navegar-aba', { detail: { tab: 'parametrizar' } }));
    });
    assert.equal(hostNav.querySelector('main')?.id, 'parametrizar');

    await act(async () => {
      rootNav.unmount();
    });
    hostNav.remove();
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
  } finally {
    env.restore();
  }
});

test('E1-3 Hub ClassificarConsultarHub alterna sub-abas de forma acessivel (clique + teclado + subAbaInicial)', async () => {
  const env = montarJsdom();
  try {
    globalThis.fetch = criarFetchMockPublico({});
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const ClassificarConsultarHub = (await import('../components/ClassificarConsultarHub.tsx')).default;

    const host = env.w.document.getElementById('e1-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(ClassificarConsultarHub, { subAbaInicial: 'consultar' }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });

    const btnClass = host.querySelector('[data-testid="hub-subtab-classificar"]');
    const btnCons = host.querySelector('[data-testid="hub-subtab-consultar"]');
    assert.ok(btnClass && btnCons, 'Botoes de sub-aba do Hub devem existir');
    assert.equal(btnCons.getAttribute('aria-selected'), 'true', 'subAbaInicial="consultar" deve iniciar ativa');
    assert.equal(btnClass.getAttribute('aria-selected'), 'false');
    assert.equal(btnCons.style.minHeight, '44px');
    assert.equal(btnClass.style.minHeight, '44px');
    assert.ok(/Consulta NCM/i.test(host.textContent || ''), 'Deve renderizar conteudo de Consultar');

    // Alterna via teclado (ArrowLeft) para Classificar
    await act(async () => {
      btnCons.focus();
      btnCons.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
    assert.equal(btnClass.getAttribute('aria-selected'), 'true', 'ArrowLeft deve ativar Classificar');
    assert.equal(host.querySelector('[role="tabpanel"]')?.id, 'panel-hub-classificar');
    assert.ok(/Descri[çc][ãa]o da mercadoria/i.test(host.textContent || ''), 'Deve renderizar formulario de Classificar');

    // Alterna via clique para Consultar
    await act(async () => {
      btnCons.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });
    assert.equal(btnCons.getAttribute('aria-selected'), 'true');
    assert.equal(host.querySelector('[role="tabpanel"]')?.id, 'panel-hub-consultar');

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
  } finally {
    env.restore();
  }
});

test('E1-4 ApuracaoAssistidaRfb: estados offline/online, validacao XML RTC, paridade e 3 estagios LC 214/2025', async () => {
  const env = montarJsdom();
  try {
    let modoOnline = false;
    globalThis.fetch = criarFetchMockPublico({
      '/api/rtc/status': () => {
        if (!modoOnline) {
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
        return new Response(
          JSON.stringify({
            modoOperacao: 'hybrid_fallback',
            servicos: {
              regimeRegular: { online: true, latenciaMs: 12, circuitBreaker: 'CLOSED' },
              simplesNacional: { online: true, latenciaMs: 15, circuitBreaker: 'CLOSED' },
              danfse: { online: true, latenciaMs: 9, circuitBreaker: 'CLOSED' },
            },
            rtcStatus: { mode: 'live', stale: false, ageDays: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      },
      '/api/rtc/validar-xml': () =>
        new Response(
          JSON.stringify({
            sucesso: true,
            valido: true,
            tipo: 'nfe',
            subtipo: 'grupo',
            duracaoMs: 14,
            rtcStatus: { mode: 'live' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
      '/api/rtc/calcular-regular': () =>
        new Response(
          JSON.stringify({
            origemCalculo: 'OFICIAL_RFB',
            versaoMotor: 'rtc-2.4.0',
            duracaoMs: 18,
            totais: {
              baseCalculoTotal: '1000.00',
              valorCbsTotal: '104.01',
              valorIbsTotal: '1.00',
              valorImpostoSeletivoTotal: '0.00',
              valorTributosTotal: '105.01',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    });

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const ApuracaoAssistidaRfb = (await import('../components/ApuracaoAssistidaRfb.tsx')).default;

    const host = env.w.document.getElementById('e1-root');
    const root = createRoot(host);

    // 1. Estado Offline (LOCAL_DETERMINISTICO)
    await act(async () => {
      root.render(React.createElement(ApuracaoAssistidaRfb));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    assert.equal(
      host.querySelector('[data-testid="badge-modo-operacional-rtc"]')?.textContent?.trim(),
      'LOCAL_DETERMINISTICO',
      'Sidecars offline devem exibir modo LOCAL_DETERMINISTICO'
    );
    assert.ok(host.querySelector('[data-testid="sidecar-card-rtc-regime-regular"]'));
    assert.ok(host.querySelector('[data-testid="sidecar-card-rtc-simples"]'));
    assert.ok(host.querySelector('[data-testid="sidecar-card-rtc-danfse"]'));

    // 2. Estado Online (OFICIAL_RFB) ao clicar Atualizar Status
    modoOnline = true;
    const btnAtualizar = host.querySelector('[data-testid="btn-atualizar-status-rtc"]');
    await act(async () => {
      btnAtualizar.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });
    assert.equal(
      host.querySelector('[data-testid="badge-modo-operacional-rtc"]')?.textContent?.trim(),
      'OFICIAL_RFB',
      'Com sidecars online, badge deve mudar para OFICIAL_RFB'
    );

    // 3. Validacao XML RTC
    const btnValidar = host.querySelector('[data-testid="btn-validar-xml-rtc"]');
    await act(async () => {
      btnValidar.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    const resValTxt = host.querySelector('[data-testid="resultado-validacao-xml-rtc"]')?.textContent || '';
    assert.ok(/conformidade com o schema oficial RTC/i.test(resValTxt));

    // 4. Simulador de Paridade com divergencia de 1 centavo (88.01 vs 88.00)
    const btnParidade = host.querySelector('[data-testid="btn-simular-paridade-rtc"]');
    await act(async () => {
      btnParidade.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    const badgeDiv = host.querySelector('[data-testid="badge-divergencia-paridade"]')?.textContent || '';
    assert.ok(/Divergência máxima: 1 centavo/i.test(badgeDiv), `Paridade deve destacar divergencia de 1 centavo, obtido: ${badgeDiv}`);

    // 5. Card 4 — 3 estagios de credito LC 214/2025
    const card4Txt = host.querySelector('[data-testid="card-creditos-ibs-cbs-rfb"]')?.textContent || '';
    assert.ok(card4Txt.includes('1. Crédito Destacado no DF-e (Potencial)'));
    assert.ok(card4Txt.includes('2. A Apropriar (Aguardando Extinção — Art. 47 LC 214/25)'));
    assert.ok(card4Txt.includes('3. Apropriável / Extinto (Split Payment / RAD — Art. 27)'));

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
  } finally {
    env.restore();
  }
});

test('E1-5 Governanca: DEP-1 (zero node:fs em componentes client) e hookcheck limpo', async () => {
  for (const arq of [
    'app/page.tsx',
    'components/ClassificarConsultarHub.tsx',
    'components/ApuracaoAssistidaRfb.tsx',
    'components/CreditoEstoqueCbs.tsx',
    'components/LegislacaoRegrasHub.tsx',
    'components/Classificar.tsx',
    'components/Consultar.tsx',
    'lib/fiscal/estoque-cbs-normas.ts',
  ]) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(/\bnode:(?:fs|path|crypto|child_process)\b/.test(src), false, `${arq} viola DEP-1 ao importar modulo Node`);
  }

  for (const dir of ['components', 'app']) {
    const r = spawnSync(process.execPath, ['scripts/hookcheck.mjs', dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, `hookcheck falhou em ${dir}:\n${r.stdout}\n${r.stderr}`);
  }
});
