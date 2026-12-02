import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { simularAdrcStVsRotStPr } from '../lib/engine/adrc-st-pr.ts';

function approx(actual, expected, tol = 0.01, msg = '') {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${msg ? `${msg}: ` : ''}esperado ${expected} ± ${tol}, obtido ${actual}`
  );
}

function montarAmbienteJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="f4-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const actWarnings = [];
  const prevEnv = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    localStorage: g.localStorage,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  Object.defineProperty(g, 'localStorage', { value: w.localStorage, writable: true, configurable: true });
  for (const k of [
    'HTMLElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'HTMLButtonElement',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'Node',
    'Text',
  ]) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;

  console.error = (...args) => {
    const msg = args.map((a) => String(a ?? '')).join(' ');
    if (/not wrapped in act\(/i.test(msg)) {
      actWarnings.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  return {
    w,
    actWarnings,
    restore() {
      g.window = prevEnv.window;
      g.document = prevEnv.document;
      Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
      Object.defineProperty(g, 'localStorage', { value: prevEnv.localStorage, writable: true, configurable: true });
      g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
      console.error = prevEnv.consoleError;
      dom.window.close();
    },
  };
}

test('F4-1: Registro 1200 + Registro 9000 com FECOP (recuperacao B2C vs complemento + ROT-ST)', () => {
  // Caso A: preco efetivo B2C menor que base presumida (F05 > 0, desdobramento F07 ICMS-ST e F09 FECOP)
  const rec = simularAdrcStVsRotStPr({
    regimeEmpresa: 'LUCRO_PRESUMIDO',
    enquadradoLimiteRotSt: true,
    aliquotaIcmsItemPct: 21.5,
    aliquotaFecopPct: 2,
    bcIcmsStUnitMediaEntrada: 140,
    icmsStSuportadoUnitMedioEntrada: 30.1,
    qtdSaidaB2c: 100,
    precoVendaUnitarioB2c: 120,
    opcaoR1200: '0_CONTA_GRAFICA',
  });

  approx(rec.registro1200.vlTotIcmsEfetivoF03, 2580, 0.01, 'F03');
  approx(rec.registro1200.vlConfrontoEntradaF04, 3010, 0.01, 'F04');
  approx(rec.registro1200.resultRecuperarRessarcirF05, 430, 0.01, 'F05');
  approx(rec.registro1200.resultComplementarF06, 0, 0.01, 'F06');
  approx(rec.registro1200.apurIcmsStRecuperarRessarcirF07, 390, 0.01, 'F07');
  approx(rec.registro1200.apurFecopRessarcirF09, 40, 0.01, 'F09');
  approx(rec.registro9000.reg1200IcmsStRecuperarRessarcirX02, 390, 0.01, 'X02');
  approx(rec.registro9000.reg1200IcmsStComplementarX03, 0, 0.01, 'X03');
  approx(rec.registro9000.reg9000FecopRessarcirX07, 40, 0.01, 'X07');
  approx(rec.registro9000.reg9000FecopComplementarX08, 0, 0.01, 'X08');
  approx(rec.saldoLiquidoAdrcSt, 430, 0.01, 'Saldo ADRC-ST');
  assert.equal(rec.saldoLiquidoRotSt, 0);
  assert.equal(rec.recomendacao, 'APURAR_ADRC_ST_RECUPERAR');
  assert.ok(rec.codigosEfd.find((c) => c.codigo === 'PR020211')?.aplicavel);

  // Caso B: preco efetivo B2C supera base presumida -> complemento F08/F10 e recomenda ADERIR_ROT_ST
  const compRot = simularAdrcStVsRotStPr({
    regimeEmpresa: 'LUCRO_PRESUMIDO',
    enquadradoLimiteRotSt: true,
    aliquotaIcmsItemPct: 21.5,
    aliquotaFecopPct: 2,
    bcIcmsStUnitMediaEntrada: 140,
    icmsStSuportadoUnitMedioEntrada: 30.1,
    qtdSaidaB2c: 100,
    precoVendaUnitarioB2c: 160,
    opcaoR1200: '2_COMPLEMENTO',
  });

  approx(compRot.registro1200.vlTotIcmsEfetivoF03, 3440, 0.01, 'F03 comp');
  approx(compRot.registro1200.resultRecuperarRessarcirF05, 0, 0.01, 'F05 comp');
  approx(compRot.registro1200.resultComplementarF06, 430, 0.01, 'F06 comp');
  approx(compRot.registro1200.apurIcmsStComplementarF08, 390, 0.01, 'F08');
  approx(compRot.registro1200.apurFecopComplementarF10, 40, 0.01, 'F10');
  approx(compRot.registro9000.reg1200IcmsStComplementarX03, 390, 0.01, 'X03 comp');
  approx(compRot.registro9000.reg9000FecopComplementarX08, 40, 0.01, 'X08 comp');
  approx(compRot.saldoLiquidoAdrcSt, -430, 0.01, 'Saldo negativo comp');
  assert.equal(compRot.recomendacao, 'ADERIR_ROT_ST');

  // Caso C: mesmo cenario de complemento, porem fora do limite legal do ROT-ST
  const foraLimite = simularAdrcStVsRotStPr({
    regimeEmpresa: 'LUCRO_REAL',
    enquadradoLimiteRotSt: false,
    aliquotaIcmsItemPct: 21.5,
    aliquotaFecopPct: 2,
    bcIcmsStUnitMediaEntrada: 140,
    icmsStSuportadoUnitMedioEntrada: 30.1,
    qtdSaidaB2c: 100,
    precoVendaUnitarioB2c: 160,
    opcaoR1200: '2_COMPLEMENTO',
  });
  assert.equal(foraLimite.recomendacao, 'ADRC_ST_OBRIGATORIO_FORA_LIMITE');
  assert.ok(foraLimite.codigosEfd.find((c) => c.codigo === 'PR000092')?.aplicavel);
});

test('F4-2: Registros 1300 (opcoes 0 e 1), 1400 (Art. 119) e 1500 (Simples Nacional campo L03)', () => {
  const cg = simularAdrcStVsRotStPr({
    regimeEmpresa: 'LUCRO_REAL',
    enquadradoLimiteRotSt: true,
    aliquotaIcmsItemPct: 21.5,
    aliquotaFecopPct: 2,
    bcIcmsStUnitMediaEntrada: 140,
    icmsStSuportadoUnitMedioEntrada: 30.1,
    qtdSaidaInterestadual: 10,
    icmsEfetivoInterestadualTotal: 120,
    opcaoR1300: '0_CONTA_GRAFICA',
    qtdSaidaArt119: 10,
    icmsEfetivoArt119Total: 80,
    opcaoR1400: '0_CONTA_GRAFICA',
    qtdSaidaSimplesNacional: 10,
    mvaOriginalPct: 40,
    percentualReducaoBcPct: 20,
  });

  // Reg. 1300 Conta Grafica: H04=301, H05=301, H07=28, H06=273
  approx(cg.registro1300.vlConfrontoEntradaH04, 301, 0.01, 'H04');
  approx(cg.registro1300.resultRecuperarRessarcirH05, 301, 0.01, 'H05 op 0');
  approx(cg.registro1300.apurFecopRessarcirH07, 28, 0.01, 'H07');
  approx(cg.registro1300.apurIcmsStRecuperarRessarcirH06, 273, 0.01, 'H06 op 0');
  approx(cg.registro9000.reg1300IcmsStRecuperarRessarcirX04, 273, 0.01, 'X04');
  approx(cg.registro9000.reg9000FecopRessarcirX07, 28, 0.01, 'X07 inclui H07');

  // Reg. 1400 Conta Grafica: J04=301, J05=301 -> X05=301
  approx(cg.registro1400.vlConfrontoEntradaJ04, 301, 0.01, 'J04');
  approx(cg.registro1400.resultRecuperarRessarcirJ05, 301, 0.01, 'J05 op 0');
  approx(cg.registro9000.reg1400IcmsStRecuperarRessarcirX05, 301, 0.01, 'X05');

  // Reg. 1500 L03 = (140 / 1.40) * (0.40 * 0.80) * 0.215 * 10 = 100 * 0.32 * 0.215 * 10 = 68.80
  approx(cg.registro1500.apurIcmsStRecuperarL03, 68.8, 0.01, 'L03');
  approx(cg.registro9000.reg1500IcmsStRecuperarX06, 68.8, 0.01, 'X06');

  // Opcoes 1_RESSARCIMENTO (H05 = H04 - H03; J05 = J04 - J03)
  const ress = simularAdrcStVsRotStPr({
    regimeEmpresa: 'LUCRO_REAL',
    enquadradoLimiteRotSt: true,
    aliquotaIcmsItemPct: 21.5,
    aliquotaFecopPct: 2,
    bcIcmsStUnitMediaEntrada: 140,
    icmsStSuportadoUnitMedioEntrada: 30.1,
    qtdSaidaInterestadual: 10,
    icmsEfetivoInterestadualTotal: 120,
    opcaoR1300: '1_RESSARCIMENTO',
    qtdSaidaArt119: 10,
    icmsEfetivoArt119Total: 80,
    opcaoR1400: '1_RESSARCIMENTO',
  });
  approx(ress.registro1300.resultRecuperarRessarcirH05, 181, 0.01, 'H05 op 1');
  approx(ress.registro1300.apurIcmsStRecuperarRessarcirH06, 153, 0.01, 'H06 op 1');
  approx(ress.registro1400.resultRecuperarRessarcirJ05, 221, 0.01, 'J05 op 1');
});

test('F4-3: UI PrecificarDrawerTecnico com 4a aba ADRC-ST vs. ROT-ST, acessibilidade, Escape, 0 act warnings e DEP-1', async () => {
  const env = montarAmbienteJsdom();
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = await import('react');
    const PrecificarDrawerTecnico = (
      await import('../components/precificar/PrecificarDrawerTecnico.tsx')
    ).default;
    const PrecificarAdrcStCard = (
      await import('../components/precificar/PrecificarAdrcStCard.tsx')
    ).default;

    let activeTab = 'todos';
    let closedCount = 0;

    function WrapperTeste() {
      const [tab, setTab] = React.useState(activeTab);
      activeTab = tab;
      return React.createElement(PrecificarDrawerTecnico, {
        drawerId: 'drawer-teste-f4',
        isOpen: true,
        onClose: () => {
          closedCount += 1;
        },
        activeTab: tab,
        onTabChange: setTab,
        subtitle: 'PROD-001 · NCM 85078000',
        contratoCpc16Node: React.createElement('div', null, 'CPC 16 R1 stub'),
        beneficiosNode: React.createElement('div', null, 'Benefícios stub'),
        dualStackNode: React.createElement('div', null, 'Dual-Stack stub'),
        adrcStNode: React.createElement(PrecificarAdrcStCard, {
          ncmAtivo: '85078000',
          regimeEmpresa: 'LUCRO_PRESUMIDO',
          aliquotaIcmsInicialPct: 21.5,
          aliquotaFecopInicialPct: 2,
          bcIcmsStUnitInicial: 140,
          icmsStSuportadoUnitInicial: 30.1,
          precoVendaUnitarioB2cInicial: 120,
          mvaOriginalInicialPct: 40,
        }),
      });
    }

    const rootEl = env.w.document.getElementById('f4-root');
    const root = createRoot(rootEl);

    await act(async () => {
      root.render(React.createElement(WrapperTeste));
      await new Promise((r) => setTimeout(r, 60));
    });

    const tabs = [...rootEl.querySelectorAll('[role="tab"]')];
    assert.equal(tabs.length, 5, 'Drawer deve exibir Todos (4) + 4 abas tecnicas');
    const tabAdrc = tabs.find((t) => /ADRC-ST vs\. ROT-ST/i.test(t.textContent || ''));
    assert.ok(tabAdrc, '4a aba ADRC-ST vs. ROT-ST deve existir');

    await act(async () => {
      tabAdrc.click();
      await new Promise((r) => setTimeout(r, 30));
    });
    assert.equal(activeTab, 'adrcst');

    const card = rootEl.querySelector('[data-testid="card-adrc-st-rot-st"]');
    assert.ok(card, 'PrecificarAdrcStCard deve renderizar na aba adrcst');

    const cardTxt = card.textContent || '';
    assert.ok(cardTxt.includes('Registro 1200') && cardTxt.includes('Registro 9000'));
    assert.ok(!/CST\s*0[12](?!\d)/i.test(cardTxt), 'Nao deve emitir CST 01/02');

    // Todos os inputs e selects possuem label com htmlFor correspondente e touch target 44px
    const controles = [...card.querySelectorAll('input, select, button')];
    assert.ok(controles.length >= 12);
    for (const ctrl of controles) {
      assert.equal(ctrl.style.minHeight, '44px');
      assert.ok(ctrl.classList.contains('st-touch-target'));
      if (ctrl.tagName !== 'BUTTON') {
        assert.ok(ctrl.id && card.querySelector(`label[for="${ctrl.id}"]`), `Controle ${ctrl.id} precisa de <label htmlFor>`);
      }
    }

    // Alterna toggle ROT-ST e verifica recomendacao fora do limite
    const btnRot = controles.find((c) => c.tagName === 'BUTTON');
    assert.equal(btnRot.getAttribute('aria-pressed'), 'true');
    await act(async () => {
      btnRot.click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(btnRot.getAttribute('aria-pressed'), 'false');
    const banner = card.querySelector('[data-testid="banner-recomendacao-adrc-st"]');
    assert.ok((banner?.textContent || '').includes('ADRC_ST_OBRIGATORIO_FORA_LIMITE'));

    // Tecla Escape aciona onClose
    await act(async () => {
      env.w.document.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.ok(closedCount >= 1, 'Escape deve acionar fechamento da gaveta');
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(...) esperado: ${env.actWarnings.join('; ')}`);

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }

  // Checagem estatica DEP-1 e zero dangerouslySetInnerHTML
  const engineSrc = await fs.readFile(path.join(process.cwd(), 'lib', 'engine', 'adrc-st-pr.ts'), 'utf8');
  assert.ok(!/from\s+['"]node:|from\s+['"]@\/components|from\s+['"]@\/app/.test(engineSrc), 'DEP-1 violado em lib/engine/adrc-st-pr.ts');
  const cardSrc = await fs.readFile(path.join(process.cwd(), 'components', 'precificar', 'PrecificarAdrcStCard.tsx'), 'utf8');
  assert.ok(!cardSrc.includes('dangerouslySetInnerHTML'));
});
