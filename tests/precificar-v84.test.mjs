import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import {
  GET as getCenarioFiscal,
  PUT as putCenarioFiscal,
} from '../app/api/cenario-fiscal/route.ts';
import {
  DELETE as deleteSaneamentoCatalogo,
  GET as getSaneamentoCatalogo,
  PUT as putSaneamentoCatalogo,
} from '../app/api/saneamento-catalogo/route.ts';
import { CHAVE_STORAGE_EMPRESA_ATIVA } from '../lib/hooks/useEmpresaAtiva.ts';
import { CHAVE_STORAGE_CENARIO_FISCAL } from '../lib/hooks/useCenarioFiscalPersistido.ts';
import {
  construirItemFiscalAuditado,
  converterAuditadoParaPrecificacao,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';
import { gerarChaveProdutoSaneamento } from '../lib/types/persistencia-fiscal.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import { loadDataset, loadReforma } from '../lib/data.ts';

const PUBLIC_CACHE = new Map();
async function lerPublicJsonTexto(rel) {
  if (!PUBLIC_CACHE.has(rel)) {
    PUBLIC_CACHE.set(rel, await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8'));
  }
  return PUBLIC_CACHE.get(rel);
}

const actWarningsM5 = [];

function montarAmbienteJsdom(tmpDir) {
  const dom = new JSDOM('<!doctype html><html><body><div id="m5-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const prevEnv = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    fetch: g.fetch,
    localStorage: g.localStorage,
    sessionStorage: g.sessionStorage,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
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
    'CustomEvent',
    'MouseEvent',
    'FocusEvent',
    'KeyboardEvent',
    'InputEvent',
    'Node',
    'Text',
  ]) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;

  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) {
      actWarningsM5.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  const mockFetch = async (urlRaw, init = {}) => {
    const u = new URL(String(urlRaw), 'http://localhost');
    const method = String(init.method || 'GET').toUpperCase();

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

    if (u.pathname === '/api/cenario-fiscal' && tmpDir) {
      const req = new Request(u.toString(), {
        method,
        headers: init.headers,
        body: init.body,
      });
      if (method === 'GET') return getCenarioFiscal(req);
      if (method === 'PUT') return putCenarioFiscal(req);
    }

    if (u.pathname === '/api/saneamento-catalogo' && tmpDir) {
      const req = new Request(u.toString(), {
        method,
        headers: init.headers,
        body: init.body,
      });
      if (method === 'GET') return getSaneamentoCatalogo(req);
      if (method === 'PUT') return putSaneamentoCatalogo(req);
      if (method === 'DELETE') return deleteSaneamentoCatalogo(req);
    }

    return {
      ok: false,
      status: 404,
      json: async () => ({ error: 'Not Found' }),
      text: async () => '',
    };
  };

  w.fetch = mockFetch;
  g.fetch = mockFetch;

  return {
    dom,
    w,
    restore() {
      g.window = prevEnv.window;
      g.document = prevEnv.document;
      if (prevEnv.navigator !== undefined) {
        Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
      }
      g.fetch = prevEnv.fetch;
      if (prevEnv.localStorage !== undefined) {
        Object.defineProperty(g, 'localStorage', { value: prevEnv.localStorage, writable: true, configurable: true });
      }
      if (prevEnv.sessionStorage !== undefined) {
        Object.defineProperty(g, 'sessionStorage', { value: prevEnv.sessionStorage, writable: true, configurable: true });
      }
      g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
      console.error = prevEnv.consoleError;
      dom.window.close();
    },
  };
}

function criarEmpresaFixture(id = 'emp-m5-01') {
  return {
    id,
    razaoSocial: 'Padaria e Mercado Modelo Ltda',
    cnpj: '12345678000195',
    uf: 'PR',
    cnaePrincipal: '4711-3/02',
    cnaesSecundarios: ['1091-1/02'],
    tipoAtividade: 'comercio',
    inscritoEstadualPR: true,
    perfis: [
      {
        id: 'perf-2026',
        vigenciaInicio: '2026-01-01',
        vigenciaFim: null,
        regimeTributario: 'LP',
        faturamentoAnualRbt12: 1800000,
        simplesOptanteHibrido2027: false,
        beneficiosParana: {
          rotSt: false,
          diferimentoParcialArt28: true,
          regimeEspecialSefaPr: 'SEFA/PR 48/2026',
        },
        observacoes: 'Fixture M5',
      },
    ],
  };
}

function construirFixtureAuditada(opts = {}) {
  const { marco, empresa, ncm = '02071210', codigo = 'FRG-01', descricao = 'Frango assado de padaria 1kg', cClassTrib = '', cstIbsCbs = '' } = opts;
  const ctx = resolverContextoEmpresaNaData({
    empresaAtiva: empresa,
    dataEmissao: '2026-06-15',
  });
  const aud = construirItemFiscalAuditado({
    item: {
      index: 1,
      cProd: codigo,
      xProd: descricao,
      ncm,
      cfop: '5102',
      unidade: 'UN',
      quantidade: 1,
      vProd: 35,
      valorUnitario: 35,
      valorTotal: 35,
      ncmValidoSiscomex: true,
      crtEmitente: '3',
      tributos: {
        orig: '0',
        cstIcms: '00',
        pICMS: 12,
        vICMS: 4.2,
        vPIS: 0.58,
        vCOFINS: 2.66,
        cClassTrib,
        cstIbsCbs,
      },
    },
    documento: {
      ufOrigem: 'SP',
      ufDestino: 'PR',
      dhEmi: '2026-06-15T10:00:00-03:00',
      emitCrt: '3',
    },
    contextoEmpresa: ctx,
    destinacao: 'revenda',
    opcoes: { marco },
  });
  const precif = converterAuditadoParaPrecificacao(aud);
  return { aud, precif };
}

async function montarPrecificar(w, React, createRoot, act, props = {}) {
  await Promise.all([loadDataset(), loadReforma(), loadMarcoLegal()]);
  const { default: Precificar } = await import('../components/Precificar.tsx');
  const rootEl = w.document.getElementById('m5-root');
  const root = createRoot(rootEl);
  await act(async () => {
    root.render(React.createElement(Precificar, props));
    await new Promise((r) => setTimeout(r, 80));
  });
  return { root, rootEl };
}

async function setControlValue(w, act, el, value) {
  await act(async () => {
    const proto =
      el instanceof w.HTMLSelectElement
        ? w.HTMLSelectElement.prototype
        : el instanceof w.HTMLInputElement
        ? w.HTMLInputElement.prototype
        : null;
    const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (desc?.set) {
      desc.set.call(el, String(value));
    } else {
      el.value = String(value);
    }
    el.dispatchEvent(new w.Event('input', { bubbles: true }));
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
  });
}

test('M5-1 (Ordem de layout e colapsáveis): Cenário fechado, Alíquotas horizontais, Grid A|B sem Contrato, Bloco C -> Mesa de Compras, Aviso Legal por último', async () => {
  const tmpDir = await fs.mkdtemp(path.join(tmpdir(), 'precificar-v84-m51-'));
  const prevCenario = process.env.CENARIOS_FISCAIS_STORE_PATH;
  const prevCatalogo = process.env.SANEAMENTO_CATALOGO_STORE_PATH;
  process.env.CENARIOS_FISCAIS_STORE_PATH = path.join(tmpDir, 'cenarios-fiscais-store.json');
  process.env.SANEAMENTO_CATALOGO_STORE_PATH = path.join(tmpDir, 'saneamento-catalogo-store.json');

  const env = montarAmbienteJsdom(tmpDir);
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = await import('react');
    const marco = await loadMarcoLegal();
    const empresa = criarEmpresaFixture('emp-m5-1');
    env.w.localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(empresa));
    const { aud, precif } = construirFixtureAuditada({ marco, empresa });

    const { root, rootEl } = await montarPrecificar(env.w, React, createRoot, act, {
      itensIniciais: [precif],
      itensAuditados: [aud],
    });

    const section = rootEl.querySelector('section.painel-precificacao');
    assert.ok(section, 'section.painel-precificacao deve existir');

    const cardCenario = section.querySelector('[data-testid="card-cenario-fiscal"]');
    const toggleCenario = section.querySelector('[data-testid="toggle-cenario-fiscal"]');
    assert.ok(cardCenario && toggleCenario, 'Card Cenário Fiscal e seu botão toggle devem existir');
    assert.equal(toggleCenario.getAttribute('aria-expanded'), 'false', '1. CENÁRIO FISCAL DA EMPRESA deve iniciar fechado');
    const cenarioBodyId = toggleCenario.getAttribute('aria-controls');
    assert.ok(cenarioBodyId, 'toggle-cenario-fiscal deve possuir aria-controls');
    const cenarioBody = env.w.document.getElementById(cenarioBodyId);
    assert.ok(cenarioBody?.hasAttribute('hidden'), 'Corpo de Cenário Fiscal deve estar hidden inicialmente');

    // Aviso legal NÃO pode aparecer antes do card Cenário Fiscal
    const avisoRodape = section.querySelector('[data-testid="aviso-legal-rodape"]');
    assert.ok(avisoRodape, 'aviso-legal-rodape deve existir');
    assert.ok(
      /Apoio à decisão técnica, não parecer fiscal vinculante/i.test(avisoRodape.textContent || ''),
      'Aviso legal deve conter texto canônico'
    );
    assert.equal(
      section.lastElementChild,
      avisoRodape,
      'aviso-legal-rodape deve ser o ÚLTIMO elemento filho da página'
    );

    // Expande Cenário Fiscal ao clicar
    await act(async () => {
      toggleCenario.click();
      await new Promise((r) => setTimeout(r, 30));
    });
    assert.equal(toggleCenario.getAttribute('aria-expanded'), 'true', 'Cenário Fiscal deve expandir ao clicar');
    assert.ok(!cenarioBody?.hasAttribute('hidden'), 'Corpo do Cenário Fiscal não deve ficar hidden quando aberto');

    // Alíquotas Aplicadas horizontal e recolhível
    const cardAliquotas = section.querySelector('[data-testid="card-aliquotas-aplicadas"]');
    const toggleAliquotas = section.querySelector('[data-testid="toggle-aliquotas-aplicadas"]');
    assert.ok(cardAliquotas && toggleAliquotas, 'ALÍQUOTAS APLICADAS & EDIÇÃO deve existir com toggle');
    for (const chip of ['CBS Saída', 'IBS Saída', 'ICMS Saída', 'Redução IVA']) {
      assert.ok((cardAliquotas.textContent || '').includes(chip), `Chip ${chip} deve aparecer no resumo horizontal`);
    }
    const expandedAntes = toggleAliquotas.getAttribute('aria-expanded');
    await act(async () => {
      toggleAliquotas.click();
      await new Promise((r) => setTimeout(r, 30));
    });
    assert.notEqual(
      toggleAliquotas.getAttribute('aria-expanded'),
      expandedAntes,
      'Toggle de Alíquotas Aplicadas deve alternar aria-expanded'
    );

    // Modo Gerencial (default): primeira dobra enxuta sem Bloco A inline
    const gridABGerencial = section.querySelector('[data-testid="grid-blocos-a-b"]');
    assert.ok(gridABGerencial, 'grid-blocos-a-b deve existir no modo Gerencial');
    assert.ok(
      !section.querySelector('[data-testid="bloco-a-custo"]'),
      'Modo Gerencial deve manter Bloco A recolhido/oculto na primeira dobra'
    );
    assert.ok(
      (gridABGerencial.textContent || '').includes('Bloco B — Formação de Preço'),
      'Bloco B deve estar visível no modo Gerencial'
    );

    // Alterna para Modo Sênior e valida sub-abas + Grade Bloco A | Bloco B + Mesa de Compras
    await act(async () => {
      env.w.localStorage.setItem('portela_nivel_operacional_v1', 'senior');
      env.w.dispatchEvent(new env.w.CustomEvent('nivel_operacional_changed', { detail: 'senior' }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const subtabsSenior = [...section.querySelectorAll('.st-senior-subtabs [role="tab"]')];
    assert.equal(subtabsSenior.length, 3, 'Modo Sênior deve exibir 3 sub-abas limpas');

    const gridAB = section.querySelector('[data-testid="grid-blocos-a-b"]');
    assert.ok(gridAB, 'grid-blocos-a-b deve existir no modo Sênior');
    assert.ok(gridAB.classList.contains('st-blocos-ab-grid'), 'grid-blocos-a-b deve usar classe st-blocos-ab-grid');
    const blocoA = gridAB.querySelector('[data-testid="bloco-a-custo"]');
    assert.ok(blocoA, 'Bloco A deve estar dentro de grid-blocos-a-b');
    assert.ok(
      !(blocoA.textContent || '').includes('Contrato Canônico CPC 16 R1'),
      'Bloco A NÃO deve conter Contrato Canônico CPC 16 R1'
    );
    assert.ok(
      !(blocoA.textContent || '').includes('Detecção Automática de Benefícios Fiscais'),
      'Bloco A NÃO deve conter Detecção Automática de Benefícios Fiscais'
    );
    assert.ok(
      (gridAB.textContent || '').includes('Bloco B — Formação de Preço'),
      'Bloco B deve estar lado a lado dentro de grid-blocos-a-b'
    );

    const tabRegimes = subtabsSenior.find((t) => /Regimes & Transição/i.test(t.textContent || ''));
    if (tabRegimes) {
      await act(async () => {
        tabRegimes.click();
      });
    }
    const blocoC = section.querySelector('[data-testid="bloco-c-comparativo"]');
    assert.ok(blocoC, 'Bloco C deve existir na sub-aba Regimes & Transição 2027');

    const tabMesa = subtabsSenior.find((t) => /Mesa de Compras/i.test(t.textContent || ''));
    if (tabMesa) {
      await act(async () => {
        tabMesa.click();
      });
    }
    const mesaCompras = section.querySelector('[data-testid="destaque-mesa-compras"]');
    assert.ok(mesaCompras, 'destaque-mesa-compras deve existir na sub-aba Mesa de Compras & Premissas');
    assert.ok(
      (mesaCompras.textContent || '').includes('Mesa de Compras PR'),
      'destaque-mesa-compras deve renderizar Mesa de Compras PR'
    );
    const controlesMesa = [...mesaCompras.querySelectorAll('input, select, button')];
    assert.ok(controlesMesa.length >= 6, 'Mesa de Compras deve possuir controles interativos');
    for (const ctrl of controlesMesa) {
      assert.equal(ctrl.style.minHeight, '44px', 'Controles da Mesa de Compras devem respeitar minHeight >= 44px');
      assert.ok(ctrl.classList.contains('st-touch-target'), 'Controles da Mesa de Compras devem ter .st-touch-target');
    }

    // Restaura sub-aba inicial para checar ordem vertical
    const tabCustos = subtabsSenior.find((t) => /Custos & Preço/i.test(t.textContent || ''));
    if (tabCustos) {
      await act(async () => {
        tabCustos.click();
      });
    }
    const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & env.w.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.ok(follows(cardCenario, cardAliquotas), 'Cenário Fiscal precede Alíquotas Aplicadas');
    assert.ok(follows(cardAliquotas, gridAB), 'Alíquotas Aplicadas precede Grade Bloco A | B');
    assert.ok(follows(gridAB, avisoRodape), 'Grade Bloco A | B precede Aviso Legal no rodapé');

    await act(async () => {
      root.unmount();
    });
  } finally {
    if (prevCenario === undefined) delete process.env.CENARIOS_FISCAIS_STORE_PATH;
    else process.env.CENARIOS_FISCAIS_STORE_PATH = prevCenario;
    if (prevCatalogo === undefined) delete process.env.SANEAMENTO_CATALOGO_STORE_PATH;
    else process.env.SANEAMENTO_CATALOGO_STORE_PATH = prevCatalogo;
    env.restore();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M5-2 (Gaveta direita recolhível + bug CST 3 dígitos): 3 módulos na gaveta, sem CST 01/02, fecha por botão e Escape', async () => {
  const tmpDir = await fs.mkdtemp(path.join(tmpdir(), 'precificar-v84-m52-'));
  const prevCenario = process.env.CENARIOS_FISCAIS_STORE_PATH;
  const prevCatalogo = process.env.SANEAMENTO_CATALOGO_STORE_PATH;
  process.env.CENARIOS_FISCAIS_STORE_PATH = path.join(tmpDir, 'cenarios-fiscais-store.json');
  process.env.SANEAMENTO_CATALOGO_STORE_PATH = path.join(tmpDir, 'saneamento-catalogo-store.json');

  const env = montarAmbienteJsdom(tmpDir);
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = await import('react');
    const marco = await loadMarcoLegal();
    const empresa = criarEmpresaFixture('emp-m5-2');
    env.w.localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(empresa));

    const f1 = construirFixtureAuditada({ marco, empresa, ncm: '84713012', cClassTrib: '', cstIbsCbs: '' });
    const f2 = construirFixtureAuditada({ marco, empresa, ncm: '19059090', codigo: 'PAO-01', descricao: 'Pão francês', cClassTrib: '200003', cstIbsCbs: '200' });

    const { root, rootEl } = await montarPrecificar(env.w, React, createRoot, act, {
      itensIniciais: [f1.precif, f2.precif],
      itensAuditados: [f1.aud, f2.aud],
    });

    const btnDrawer = rootEl.querySelector('[data-testid="btn-abrir-drawer-tecnico"]');
    assert.ok(btnDrawer, 'Botão gatilho da gaveta direita deve existir');
    assert.equal(btnDrawer.getAttribute('aria-expanded'), 'false', 'Gaveta direita inicia recolhida');
    assert.ok(btnDrawer.classList.contains('st-touch-target'), 'Botão da gaveta deve ter classe st-touch-target');
    assert.equal(rootEl.querySelector('[role="dialog"]'), null, 'Dialog da gaveta não deve estar aberto inicialmente');

    // Abre gaveta direita
    await act(async () => {
      btnDrawer.click();
      await new Promise((r) => setTimeout(r, 80));
    });

    assert.equal(btnDrawer.getAttribute('aria-expanded'), 'true');
    const drawerContainer = rootEl.querySelector('[data-testid="drawer-tecnico-precificar"]');
    const dialog = drawerContainer?.querySelector('[role="dialog"]');
    assert.ok(dialog, 'Dialog da gaveta direita deve renderizar ao abrir');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');

    const textoGaveta = dialog.textContent || '';
    assert.ok(textoGaveta.includes('Contrato Canônico CPC 16 R1'), 'Gaveta deve conter Contrato Canônico CPC 16 R1');
    assert.ok(textoGaveta.includes('Detecção Automática de Benefícios Fiscais'), 'Gaveta deve conter Detecção Automática de Benefícios Fiscais');
    assert.ok(textoGaveta.includes('Simulador Dual-Stack 2027'), 'Gaveta deve conter Simulador Dual-Stack 2027');

    // Sem bug "CST 01" / "CST 02" no item 1 (pendente -> A_CONFIRMAR)
    assert.ok(!/CST\s*0[12](?!\d)/i.test(textoGaveta), `Não pode exibir CST de 2 dígitos (01/02); obtido: ${textoGaveta.slice(0, 400)}`);
    assert.ok(/A_CONFIRMAR/.test(textoGaveta), 'Item sem cClassTrib definido deve exibir A_CONFIRMAR sob DEP-6');

    // Troca para o item 2 (Pão francês com cClassTrib 200003) e verifica CST 200
    const selectItem = rootEl.querySelector('#select-item-nfe');
    assert.ok(selectItem, 'Seletor de produto NF-e deve existir com 2 itens');
    await setControlValue(env.w, act, selectItem, '1');
    const textoItem2 = dialog.textContent || '';
    assert.ok(/CST\s+200(?!\d)/.test(textoItem2), 'Item com cClassTrib 200003 deve exibir CST 200 de 3 dígitos');
    assert.ok(!/CST\s*0[12](?!\d)/i.test(textoItem2), 'Item 2 também não pode exibir CST 01/02');

    // Fecha por botão fechar
    const btnClose = dialog.querySelector('button.st-drawer-close');
    assert.ok(btnClose, 'Botão fechar da gaveta deve existir');
    await act(async () => {
      btnClose.click();
      await new Promise((r) => setTimeout(r, 80));
    });
    assert.equal(rootEl.querySelector('[role="dialog"]'), null, 'Gaveta deve fechar pelo botão fechar');

    // Reabre e fecha com Escape
    await act(async () => {
      btnDrawer.click();
      await new Promise((r) => setTimeout(r, 80));
    });
    assert.ok(rootEl.querySelector('[role="dialog"]'), 'Gaveta deve reabrir');
    await act(async () => {
      env.w.document.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
    });
    assert.equal(rootEl.querySelector('[role="dialog"]'), null, 'Gaveta deve fechar com a tecla Escape');

    await act(async () => {
      root.unmount();
    });
  } finally {
    if (prevCenario === undefined) delete process.env.CENARIOS_FISCAIS_STORE_PATH;
    else process.env.CENARIOS_FISCAIS_STORE_PATH = prevCenario;
    if (prevCatalogo === undefined) delete process.env.SANEAMENTO_CATALOGO_STORE_PATH;
    else process.env.SANEAMENTO_CATALOGO_STORE_PATH = prevCatalogo;
    env.restore();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M5-3 (Persistência & Sincronização M3/M4): CenarioFiscalEmpresaPersistido, catálogo saneado/reversão, hookcheck e 0 act warnings', async () => {
  const tmpDir = await fs.mkdtemp(path.join(tmpdir(), 'precificar-v84-m53-'));
  const prevCenario = process.env.CENARIOS_FISCAIS_STORE_PATH;
  const prevCatalogo = process.env.SANEAMENTO_CATALOGO_STORE_PATH;
  const cenarioStorePath = path.join(tmpDir, 'cenarios-fiscais-store.json');
  const catalogoStorePath = path.join(tmpDir, 'saneamento-catalogo-store.json');
  process.env.CENARIOS_FISCAIS_STORE_PATH = cenarioStorePath;
  process.env.SANEAMENTO_CATALOGO_STORE_PATH = catalogoStorePath;

  const rootsAtivos = new Set();
  const env = montarAmbienteJsdom(tmpDir);
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = await import('react');
    const marco = await loadMarcoLegal();
    const empresa = criarEmpresaFixture('emp-m5-3');
    env.w.localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(empresa));
    const { aud, precif } = construirFixtureAuditada({
      marco,
      empresa,
      ncm: '02071210',
      codigo: 'FRG-ASSADO-1',
      descricao: 'Frango assado de padaria 1kg',
    });

    // 1. Primeira montagem: edita e persiste todos os 9 campos do cenário fiscal
    const { root: root1, rootEl: rootEl1 } = await montarPrecificar(env.w, React, createRoot, act, {
      itensIniciais: [precif],
      itensAuditados: [aud],
    });
    rootsAtivos.add(root1);

    const toggleCenario1 = rootEl1.querySelector('[data-testid="toggle-cenario-fiscal"]');
    await act(async () => {
      toggleCenario1.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    await setControlValue(env.w, act, rootEl1.querySelector('#cenario-regime'), 'real');
    await setControlValue(env.w, act, rootEl1.querySelector('#cenario-ano'), '2029');
    await setControlValue(env.w, act, rootEl1.querySelector('#cenario-uf-origem'), 'SC');
    await setControlValue(env.w, act, rootEl1.querySelector('#cenario-uf-destino'), 'RS');
    await setControlValue(env.w, act, rootEl1.querySelector('#cenario-margem'), '27.5');
    await setControlValue(env.w, act, rootEl1.querySelector('#cenario-despesas'), '7.5');
    await setControlValue(env.w, act, rootEl1.querySelector('#cenario-rbt12'), '720000');

    const chkInidoneo = rootEl1.querySelector('#cenario-inidoneo');
    const chkSefa48 = rootEl1.querySelector('#cenario-sefa-48-2026');
    assert.ok(chkInidoneo && chkSefa48, 'Checkboxes de inidoneidade e SEFA/PR 48/2026 devem existir');
    await act(async () => {
      chkInidoneo.click();
      chkSefa48.click();
      await new Promise((r) => setTimeout(r, 120));
    });

    const statusEl = rootEl1.querySelector('[data-testid="status-persistencia-cenario"]');
    assert.ok(statusEl, 'Indicador acessível de persistência do cenário deve existir');
    assert.equal(statusEl.getAttribute('role'), 'status');
    assert.equal(statusEl.getAttribute('aria-live'), 'polite');
    assert.ok(/salvo|persistido/i.test(statusEl.textContent || ''));

    const discoJson = JSON.parse(await fs.readFile(cenarioStorePath, 'utf8'));
    const salvoDisco = discoJson.cenarios['emp-m5-3'];
    assert.ok(salvoDisco, 'Cenário deve estar gravado no store em disco');
    assert.equal(salvoDisco.regimeTributario, 'real');
    assert.equal(salvoDisco.anoCalendario, 2029);
    assert.equal(salvoDisco.ufOrigem, 'SC');
    assert.equal(salvoDisco.ufDestino, 'RS');
    assert.equal(salvoDisco.margemLiquidaPretendidaPct, 27.5);
    assert.equal(salvoDisco.despesasComerciaisVariaveisPct, 7.5);
    assert.equal(salvoDisco.rbt12, 720000);
    assert.equal(salvoDisco.simularDocumentoInidoneo, true);
    assert.equal(salvoDisco.aplicarConsultaSefaPr48_2026, false);

    // 2. Desmonta, limpa cache localStorage do cenário e remonta: deve restaurar via /api/cenario-fiscal
    await act(async () => {
      root1.unmount();
      rootsAtivos.delete(root1);
    });
    env.w.localStorage.removeItem(`${CHAVE_STORAGE_CENARIO_FISCAL}:emp-m5-3`);

    const { root: root2, rootEl: rootEl2 } = await montarPrecificar(env.w, React, createRoot, act, {
      itensIniciais: [precif],
      itensAuditados: [aud],
    });
    rootsAtivos.add(root2);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const toggleCenario2 = rootEl2.querySelector('[data-testid="toggle-cenario-fiscal"]');
    await act(async () => {
      toggleCenario2.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    assert.equal(rootEl2.querySelector('#cenario-regime').value, 'real');
    assert.equal(rootEl2.querySelector('#cenario-ano').value, '2029');
    assert.equal(rootEl2.querySelector('#cenario-uf-origem').value, 'SC');
    assert.equal(rootEl2.querySelector('#cenario-uf-destino').value, 'RS');
    assert.equal(rootEl2.querySelector('#cenario-margem').value, '27.5');
    assert.equal(rootEl2.querySelector('#cenario-despesas').value, '7.5');
    assert.equal(rootEl2.querySelector('#cenario-rbt12').value, '720000');
    assert.equal(rootEl2.querySelector('#cenario-inidoneo').checked, true);
    assert.equal(rootEl2.querySelector('#cenario-sefa-48-2026').checked, false);

    // 3. Consumo reativo do catálogo saneado (M3/M4) e reversão limpa
    const chaveProd = gerarChaveProdutoSaneamento({
      codigoProduto: 'FRG-ASSADO-1',
      ncmOriginal: '02071210',
      descricao: 'Frango assado de padaria 1kg',
    });
    const payloadDecisao = {
      empresaId: 'emp-m5-3',
      chaveProduto: chaveProd,
      codigoProduto: 'FRG-ASSADO-1',
      descricao: 'Frango assado de padaria 1kg',
      sentidoOrigem: 'SAIDA_PROPRIA',
      ncmEscrituradoEntrada: '02071210',
      ncmSaneadoSaida: '16023220',
      cestSelecionado: '1708700',
      cfopSaidaSelecionado: '5102',
      cstCsosnSaidaSelecionado: '00',
      cBenefSelecionado: 'PR800001',
      cstIbsCbsSelecionado: '200',
      cClassTribSelecionado: '200003',
      origemDecisao: 'SUGESTAO_DETERMINISTICA',
      justificativaLegal: 'RGI 1 e Notas do Cap. 16 — preparação de carne cozida/assada.',
    };

    const putRes = await env.w.fetch('/api/saneamento-catalogo', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payloadDecisao),
    });
    assert.equal(putRes.status, 200);
    const { decisao } = await putRes.json();

    await act(async () => {
      env.w.dispatchEvent(
        new env.w.CustomEvent('parametrizacao-saneamento-atualizado', {
          detail: {
            decisao,
            precificacaoItens: [
              {
                ...precif,
                ncm: '16023220',
                cest: '1708700',
                cfop: '5102',
                cstIcms: '00',
                cBenef: 'PR800001',
                cClassTrib: '200003',
              },
            ],
            itensErp: [],
          },
        })
      );
      await new Promise((r) => setTimeout(r, 120));
    });

    const badgeSaneado = rootEl2.querySelector('[data-testid="badge-cadastro-saneado"]');
    assert.ok(badgeSaneado, 'Selo ✓ Cadastro Saneado Aplicado deve aparecer');
    assert.ok((badgeSaneado.textContent || '').includes('Cadastro Saneado Aplicado'));

    // Abre gaveta e verifica aplicação + imutabilidade do ncmEscrituradoEntrada no Contrato Canônico CPC 16 R1
    const btnDrawer2 = rootEl2.querySelector('[data-testid="btn-abrir-drawer-tecnico"]');
    await act(async () => {
      btnDrawer2.click();
      await new Promise((r) => setTimeout(r, 80));
    });
    const drawerTxt = rootEl2.querySelector('[data-testid="drawer-tecnico-precificar"]')?.textContent || '';
    assert.ok(drawerTxt.includes('0207.12.10'), 'ncmEscrituradoEntrada (0207.12.10) deve permanecer imutável no Contrato Canônico CPC 16 R1');
    assert.ok(drawerTxt.includes('1602.32.20') || drawerTxt.includes('16023220'), 'ncmSaneadoSaida (16023220) deve estar aplicado');
    assert.ok(drawerTxt.includes('200003') && drawerTxt.includes('CST 200'), 'cClassTrib 200003 e CST 200 devem estar aplicados');

    // Reversão limpa via DELETE + evento parametrizacao-saneamento-atualizado SEM detail.precificacaoItens
    const delRes = await env.w.fetch(
      `/api/saneamento-catalogo?empresaId=emp-m5-3&chaveProduto=${encodeURIComponent(chaveProd)}`,
      { method: 'DELETE' }
    );
    assert.equal(delRes.status, 200);
    await act(async () => {
      env.w.dispatchEvent(
        new env.w.CustomEvent('parametrizacao-saneamento-atualizado', {
          detail: {
            decisao: null,
            itensErp: [],
          },
        })
      );
      await new Promise((r) => setTimeout(r, 120));
    });

    assert.equal(
      rootEl2.querySelector('[data-testid="badge-cadastro-saneado"]'),
      null,
      'Selo ✓ Cadastro Saneado Aplicado deve desaparecer após reversão sem precificacaoItens'
    );
    const drawerTxtRevert = rootEl2.querySelector('[data-testid="drawer-tecnico-precificar"]')?.textContent || '';
    assert.ok(!drawerTxtRevert.includes('16023220') && !drawerTxtRevert.includes('1602.32.20'), 'NCM saneado 16023220 deve ser revertido para o NCM original 02071210');

    // Troca para empresa sem cenário persistido: NÃO pode vazar estado de emp-m5-3
    const empresaSemCenario = {
      ...criarEmpresaFixture('emp-m5-sem-cenario'),
      uf: 'MT',
      perfis: [
        {
          id: 'perf-sn-2026',
          vigenciaInicio: '2026-01-01',
          vigenciaFim: null,
          regimeTributario: 'SN',
          faturamentoAnualRbt12: 180000,
          simplesOptanteHibrido2027: false,
          observacoes: 'Empresa sem cenário salvo',
        },
      ],
    };
    env.w.localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(empresaSemCenario));
    await act(async () => {
      env.w.dispatchEvent(new env.w.CustomEvent('empresa_ativa_changed', { detail: empresaSemCenario }));
      await new Promise((r) => setTimeout(r, 120));
    });
    assert.equal(rootEl2.querySelector('#cenario-regime').value, 'simples');
    assert.equal(rootEl2.querySelector('#cenario-ano').value, '2027');
    assert.equal(rootEl2.querySelector('#cenario-uf-origem').value, 'MT');
    assert.equal(rootEl2.querySelector('#cenario-uf-destino').value, 'MT');
    assert.equal(rootEl2.querySelector('#cenario-margem').value, '20');
    assert.equal(rootEl2.querySelector('#cenario-despesas').value, '5');
    assert.equal(rootEl2.querySelector('#cenario-rbt12').value, '360000');
    assert.equal(rootEl2.querySelector('#cenario-inidoneo').checked, false);
    assert.equal(rootEl2.querySelector('#cenario-sefa-48-2026').checked, true);

    const closeBtn2 = rootEl2.querySelector('button.st-drawer-close');
    if (closeBtn2) {
      await act(async () => {
        closeBtn2.click();
        await new Promise((r) => setTimeout(r, 80));
      });
    }

    await act(async () => {
      root2.unmount();
      rootsAtivos.delete(root2);
      await new Promise((r) => setTimeout(r, 80));
    });

    const hookRes = spawnSync(process.execPath, ['scripts/hookcheck.mjs', 'components'], { encoding: 'utf8' });
    assert.equal(hookRes.status, 0, `hookcheck falhou: ${hookRes.stdout} ${hookRes.stderr}`);
    assert.equal(actWarningsM5.length, 0, `Warnings act(...) detectados: ${actWarningsM5.join(' | ')}`);
  } finally {
    const { act } = await import('react');
    for (const r of rootsAtivos) {
      await act(async () => {
        try {
          r.unmount();
        } catch {}
        await new Promise((res) => setTimeout(res, 60));
      });
    }
    if (prevCenario === undefined) delete process.env.CENARIOS_FISCAIS_STORE_PATH;
    else process.env.CENARIOS_FISCAIS_STORE_PATH = prevCenario;
    if (prevCatalogo === undefined) delete process.env.SANEAMENTO_CATALOGO_STORE_PATH;
    else process.env.SANEAMENTO_CATALOGO_STORE_PATH = prevCatalogo;
    env.restore();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
