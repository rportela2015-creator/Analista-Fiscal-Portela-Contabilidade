import { readFileSync as __readFileSync } from 'node:fs';
const __pkgVersion = JSON.parse(__readFileSync('package.json', 'utf8')).version;
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import {
  PORTELA_VERSION,
  renderFooterPortela,
  renderHeaderPortela,
} from '../lib/relatorio-header.ts';
import { enquadrarOperacaoTrivalente } from '../lib/fiscal/enquadramento-trivalente.ts';
import { resolverCestMvaSeguro } from '../lib/fiscal/cest-mva-resolver.ts';
import { gerarRegistrosEfdPr, validarArquivoEfdPr } from '../lib/fiscal/exportador-efd-pr.ts';
import {
  criarCenarioDemonstrativoAdrcstPr,
  gerarArquivoAdrcstPr,
  validarArquivoAdrcstPr,
} from '../lib/fiscal/exportador-adrcst-pr.ts';

const PUBLIC_CACHE = new Map();
async function lerPublicJsonTexto(rel) {
  if (!PUBLIC_CACHE.has(rel)) {
    PUBLIC_CACHE.set(rel, await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8'));
  }
  return PUBLIC_CACHE.get(rel);
}

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="f4-root"></div></body></html>', {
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

  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;

  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) {
      actWarnings.push(msg);
    } else if (/React|Hook|Warning:|Error:/i.test(msg)) {
      errosReact.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  g.fetch = async (urlRaw) => {
    const u = new URL(String(urlRaw), 'http://localhost');
    if (u.pathname.startsWith('/data/')) {
      const rel = u.pathname.replace(/^\//, '');
      const texto = await lerPublicJsonTexto(rel);
      return {
        ok: true,
        status: 200,
        json: async () => JSON.parse(texto),
        text: async () => texto,
      };
    }
    if (u.pathname.startsWith('/api/empresas')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ empresas: [] }),
      };
    }
    if (u.pathname.startsWith('/api/cenario-fiscal')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ cenario: null }),
      };
    }
    if (u.pathname.startsWith('/api/saneamento-catalogo')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ acertos: {} }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '{}',
    };
  };

  return {
    w,
    actWarnings,
    errosReact,
    restore() {
      console.error = prevEnv.consoleError;
      g.fetch = prevEnv.fetch;
      g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
      g.ResizeObserver = prevEnv.ResizeObserver;
      g.window = prevEnv.window;
      g.document = prevEnv.document;
      if (prevEnv.navigator !== undefined) {
        Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
      }
      if (prevEnv.localStorage !== undefined) {
        Object.defineProperty(g, 'localStorage', { value: prevEnv.localStorage, writable: true, configurable: true });
      }
      if (prevEnv.sessionStorage !== undefined) {
        Object.defineProperty(g, 'sessionStorage', { value: prevEnv.sessionStorage, writable: true, configurable: true });
      }
      dom.window.close();
    },
  };
}

test('F4-1: Fatiamento estrutural <= 450 linhas, modulos criados, re-exports preservados e DEP-1', async () => {
  const modulosEsperados = [
    'components/Parametrizar.tsx',
    'components/parametrizar/parametrizar-helpers.ts',
    'components/parametrizar/useParametrizarEstado.ts',
    'components/parametrizar/ParametrizarLoteCard.tsx',
    'components/parametrizar/ParametrizarCenarioFormCard.tsx',
    'components/parametrizar/ParametrizarItemSugestoesCard.tsx',
    'components/parametrizar/ParametrizarResultadoErpCard.tsx',
    'components/parametrizar/ParametrizarModalRelatorio.tsx',
    'components/Precificar.tsx',
    'components/precificar/precificar-helpers.ts',
    'components/precificar/usePrecificarEstado.ts',
    'components/precificar/PrecificarExportacaoBar.tsx',
    'components/precificar/PrecificarCenarioCard.tsx',
    'components/precificar/PrecificarGovernancaBeneficiosCard.tsx',
  ];

  for (const rel of modulosEsperados) {
    assert.ok(existsSync(rel), `Modulo obrigatorio ausente: ${rel}`);
    const src = await fs.readFile(rel, 'utf8');
    assert.equal(
      /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src),
      false,
      `${rel} viola DEP-1 ao importar modulo node:*`
    );
    assert.equal(
      src.includes('dangerouslySetInnerHTML'),
      false,
      `${rel} nao deve conter dangerouslySetInnerHTML`
    );
  }

  const paramLines = (await fs.readFile('components/Parametrizar.tsx', 'utf8')).split(/\r?\n/).length;
  const precLines = (await fs.readFile('components/Precificar.tsx', 'utf8')).split(/\r?\n/).length;
  assert.ok(paramLines <= 450, `Parametrizar.tsx deve ter <= 450 linhas (atual: ${paramLines})`);
  assert.ok(precLines <= 450, `Precificar.tsx deve ter <= 450 linhas (atual: ${precLines})`);

  const paramMod = await import('../components/Parametrizar.tsx');
  assert.equal(typeof paramMod.default, 'function');
  assert.equal(typeof paramMod.normalizarDescricaoCpc16, 'function');
  assert.equal(typeof paramMod.gerarChaveCanonicaCustoCpc16, 'function');
  assert.equal(typeof paramMod.resolverVinculoItemLoteAtivo, 'function');
  assert.equal(typeof paramMod.aplicarParametrizacaoDeParaNoItem, 'function');
  assert.equal(
    paramMod.normalizarDescricaoCpc16('  Pão  Francês  '),
    'pao frances',
    'normalizarDescricaoCpc16 preserva comportamento exato'
  );
  assert.equal(
    paramMod.gerarChaveCanonicaCustoCpc16({ codigo: 'p1', ncm: '1905.90.90', descricao: 'Pão Francês' }),
    'P1|19059090|pao frances'
  );

  const precMod = await import('../components/Precificar.tsx');
  assert.equal(typeof precMod.default, 'function');
  assert.equal(typeof precMod.calcularBeneficiosFiscaisItem, 'function');
  assert.equal(typeof precMod.gerarLinhasCsvPrecificacaoLote, 'function');
});

test('F4-2: Paridade funcional e DOM em JSDOM de Parametrizar e Precificar com 0 avisos act(...)', async () => {
  const env = montarJsdom();
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Parametrizar = (await import('../components/Parametrizar.tsx')).default;
    const Precificar = (await import('../components/Precificar.tsx')).default;

    // 1. Parametrizar em JSDOM
    const hostParam = env.w.document.getElementById('f4-root');
    const rootParam = createRoot(hostParam);

    await act(async () => {
      rootParam.render(React.createElement(Parametrizar));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });

    assert.match(hostParam.textContent || '', /Parametrização de ERP/);
    const btnCenarioParam = hostParam.querySelector('[data-testid="btn-toggle-cenario-operacao"]');
    assert.ok(btnCenarioParam, 'Botao toggle de cenario deve existir');
    assert.equal(btnCenarioParam.getAttribute('aria-expanded'), 'false');

    await act(async () => {
      btnCenarioParam.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(btnCenarioParam.getAttribute('aria-expanded'), 'true');
    const btnXmlF4 = [...hostParam.querySelectorAll('button')].find((b) =>
      /Maqueta Técnica XML/i.test(b.textContent || '')
    );
    assert.ok(btnXmlF4 && btnXmlF4.getAttribute('aria-expanded') === 'false', 'Maqueta XML deve iniciar recolhida');
    await act(async () => {
      btnXmlF4.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.ok(hostParam.querySelector('pre.xmlpre'), 'Maqueta XML deve renderizar após expandir');
    assert.ok(hostParam.querySelector('[data-testid="feedback-escolha-parametrizar"][role="status"][aria-live="polite"]'));
    assert.ok(hostParam.querySelector('[data-testid="sugestoes-item-parametrizar"]'));

    await act(async () => {
      rootParam.unmount();
    });

    // 2. Precificar em JSDOM
    const hostPrec = env.w.document.createElement('div');
    env.w.document.body.appendChild(hostPrec);
    const rootPrec = createRoot(hostPrec);

    await act(async () => {
      rootPrec.render(React.createElement(Precificar));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const sec = hostPrec.querySelector('section.painel-precificacao');
    assert.ok(sec, 'Section principal de Precificar deve existir');
    const btnCenarioPrec = hostPrec.querySelector('[data-testid="toggle-cenario-fiscal"]');
    assert.ok(btnCenarioPrec && btnCenarioPrec.getAttribute('aria-expanded') === 'false');
    assert.ok(hostPrec.querySelector('[data-testid="grid-blocos-a-b"]'));

    assert.ok(hostPrec.querySelector('[data-testid="bloco-c-comparativo"]'), 'Bloco C deve existir no modo Gerencial');
    assert.ok(!hostPrec.querySelector('[data-testid="destaque-mesa-compras"]'), 'Mesa de compras deve ficar sob demanda no modo Sênior');

    await act(async () => {
      env.w.localStorage.setItem('portela_nivel_operacional_v1', 'senior');
      env.w.dispatchEvent(new env.w.CustomEvent('nivel_operacional_changed', { detail: 'senior' }));
    });
    const subtabsF4 = [...hostPrec.querySelectorAll('.st-senior-subtabs [role="tab"]')];
    assert.equal(subtabsF4.length, 3, 'Modo Sênior deve exibir 3 sub-abas');
    const tabMesaF4 = subtabsF4.find((el) => /Mesa de Compras/i.test(el.textContent || ''));
    assert.ok(tabMesaF4, 'Sub-aba Mesa de Compras deve existir no modo Sênior');
    await act(async () => {
      tabMesaF4.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.ok(hostPrec.querySelector('[data-testid="destaque-mesa-compras"]'), 'Mesa de compras deve renderizar na sub-aba Mesa de Compras');

    const btnDrawer = hostPrec.querySelector('[data-testid="btn-abrir-drawer-tecnico"]');
    assert.ok(btnDrawer && btnDrawer.style.minHeight === '44px', 'Botao drawer deve ter minHeight 44px');
    await act(async () => {
      btnDrawer.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const drawer = hostPrec.querySelector('[data-testid="drawer-tecnico-precificar"]');
    assert.ok(drawer, 'Drawer tecnico deve renderizar ao abrir');

    const rodape = hostPrec.querySelector('[data-testid="aviso-legal-rodape"]');
    assert.ok(rodape && sec.lastElementChild === rodape, 'Aviso legal deve ser o ultimo filho absoluto');

    await act(async () => {
      rootPrec.unmount();
    });
    hostPrec.remove();

    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
    assert.equal(env.errosReact.length, 0, `Zero erros React: ${env.errosReact.join(' | ')}`);
  } finally {
    env.restore();
  }
});

test('F4-3: Homologacao integrada v8.8.0 (F1 200 casos + F2 Multi-UF + F3 EFD/ADRC-ST + F4 hookcheck)', async () => {
  assert.strictEqual(PORTELA_VERSION, `v${__pkgVersion}`);
  assert.match(PORTELA_VERSION, /^v\d+\.\d+\.\d+$/);
  const hdr = renderHeaderPortela({ titulo: `Laudo Homologação ${PORTELA_VERSION}` });
  const ftr = renderFooterPortela({ sha256: 'hash-v880' });
  assert.ok(hdr.includes(PORTELA_VERSION));
  assert.ok(ftr.includes(PORTELA_VERSION));

  // F1: gabarito >= 200 casos + NBS servico
  const gabRaw = JSON.parse(await fs.readFile('tests/fixtures/gabarito-cclasstrib-v4.json', 'utf8'));
  const casos = Array.isArray(gabRaw) ? gabRaw : gabRaw.casos;
  assert.ok(Array.isArray(casos) && casos.length >= 200, `Gabarito v4 deve ter >= 200 casos (atual: ${casos?.length})`);
  const resNbs = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO',
    nbs: '123012300',
    modeloDfe: 'NFSE',
    naturezaOperacao: 'PRESTACAO_SERVICO',
    dataFatoGerador: '2027-03-01',
    jurisdicao: 'PR',
    regimeDestinatario: 'LUCRO_REAL',
    atributos: {},
  });
  assert.ok(resNbs && typeof resNbs.status === 'string');

  // F2: SP/SC/PR multi-UF
  const spAutopeca = resolverCestMvaSeguro({
    ncm: '87082999',
    cest: '0101200',
    descricao: 'Para-choque dianteiro automotivo',
    uf: 'SP',
    dataFatoGerador: '2026-10-01',
  });
  assert.equal(spAutopeca.sujeitoSt, false, 'F2 SP revogacao onda 2026-10-01 preservada');
  const prCerveja = resolverCestMvaSeguro({
    ncm: '22030000',
    cest: '0302200',
    descricao: 'Cerveja pilsen',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(prCerveja.sujeitoSt, true);
  assert.equal(prCerveja.mvaOriginalPct, 140);

  // F3: EFD PR & ADRC-ST PR sem BOM e com CRLF
  const efd = gerarRegistrosEfdPr({
    competenciaYYYYMM: '2026-12',
    cnpj: '80815574000157',
    ie: '1012345678',
    ajustesE111: [{ codigoAjuste: 'PR020081', descricaoComplementar: 'Credito estoque ST', valor: 100.5 }],
    valoresDeclaratoriosE115: [],
  });
  assert.equal(efd.conteudoTxt.startsWith('\uFEFF'), false);
  assert.ok(efd.conteudoTxt.includes('\r\n'));
  const valEfd = validarArquivoEfdPr(efd.conteudoTxt);
  assert.equal(valEfd.valido, true);

  const cenAdrc = criarCenarioDemonstrativoAdrcstPr(
    { cnpj: '12345678000195', inscricaoEstadual: '9012345678', razaoSocial: 'PORTELA DIST LTDA' },
    '2026-07'
  );
  const adrc = gerarArquivoAdrcstPr(cenAdrc);
  assert.equal(adrc.conteudoTxt.startsWith('\uFEFF'), false);
  const valAdrc = validarArquivoAdrcstPr(adrc.conteudoTxt);
  assert.equal(valAdrc.valido, true);

  // F4: hookcheck 0 violacoes em components, app e lib/hooks
  for (const dir of ['components', 'app', 'lib/hooks']) {
    const r = spawnSync(process.execPath, ['scripts/hookcheck.mjs', dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, `hookcheck falhou em ${dir}:\n${r.stdout}\n${r.stderr}`);
  }
});
