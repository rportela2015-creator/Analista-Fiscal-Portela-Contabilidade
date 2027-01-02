import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import {
  DELETE as deleteSaneamentoCatalogo,
  GET as getSaneamentoCatalogo,
  PUT as putSaneamentoCatalogo,
} from '../app/api/saneamento-catalogo/route.ts';
import { CHAVE_STORAGE_EMPRESA_ATIVA } from '../lib/hooks/useEmpresaAtiva.ts';
import { construirItemFiscalAuditado, resolverContextoEmpresaNaData } from '../lib/types/item-fiscal-auditado.ts';
import { gerarChaveProdutoSaneamento } from '../lib/types/persistencia-fiscal.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';

const PUBLIC_CACHE = new Map();
async function lerPublicJsonTexto(rel) {
  if (!PUBLIC_CACHE.has(rel)) {
    PUBLIC_CACHE.set(rel, await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8'));
  }
  return PUBLIC_CACHE.get(rel);
}

const actWarningsM4 = [];

function montarAmbienteJsdom(tmpDir) {
  const dom = new JSDOM('<!doctype html><html><body><div id="m4-root"></div></body></html>', {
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

  const iaCalls = [];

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
      actWarningsM4.push(msg);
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

    if (u.pathname === '/api/classificar-ia' || u.pathname === '/api/codificar-erp-ia') {
      iaCalls.push(u.pathname);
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
    iaCalls,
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

function setFieldValue(w, el, val) {
  const proto =
    el.tagName === 'TEXTAREA'
      ? w.HTMLTextAreaElement
      : el.tagName === 'SELECT'
      ? w.HTMLSelectElement
      : w.HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, val);
  el.dispatchEvent(new w.Event('input', { bubbles: true }));
  el.dispatchEvent(new w.Event('change', { bubbles: true }));
}

function porRotulo(host, re) {
  const label = [...host.querySelectorAll('label.field')].find((l) =>
    re.test(l.querySelector('span')?.textContent || '')
  );
  return label ? label.querySelector('input,textarea,select') : null;
}

async function esperarAsync(ms = 60) {
  await new Promise((r) => setTimeout(r, ms));
}

test('M4-1 CENÁRIO DA OPERAÇÃO inicia fechado (aria-expanded="false") com resumo compacto, expande sob demanda e normaliza UF Emitente × Operação × UF Destino', async () => {
  const tmpDir = await fs.mkdtemp(path.join(tmpdir(), 'm4-cenario-'));
  const prevStore = process.env.SANEAMENTO_CATALOGO_STORE_PATH;
  process.env.SANEAMENTO_CATALOGO_STORE_PATH = path.join(tmpDir, 'catalogo.json');
  const env = montarAmbienteJsdom(tmpDir);

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Parametrizar = (await import('../components/Parametrizar.tsx')).default;

    const host = env.w.document.getElementById('m4-root');
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Parametrizar));
    });
    await act(async () => {
      await esperarAsync(80);
    });

    const toggleBtn = host.querySelector('[data-testid="btn-toggle-cenario-operacao"]');
    assert.ok(toggleBtn, 'Deve existir botão para abrir/recolher Cenário da Operação');
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false', 'Cenário da Operação deve iniciar fechado');
    assert.ok(toggleBtn.classList.contains('st-touch-target'), 'Toggle deve ter alvo tátil .st-touch-target');

    const panelId = toggleBtn.getAttribute('aria-controls');
    assert.ok(panelId, 'Botão toggle deve declarar aria-controls');
    const panel = env.w.document.getElementById(panelId);
    assert.ok(panel, 'Painel colapsável deve existir referenciado por aria-controls');
    assert.equal(panel.hidden, true, 'Painel de cenário deve iniciar semanticamente oculto (hidden=true)');

    const selUfEmiInicial = porRotulo(host, /UF do emitente/i);
    const selOpInicial = porRotulo(host, /^Operação$/i);
    const selUfDestInicial = porRotulo(host, /UF do destinatário/i);
    assert.ok(selUfEmiInicial && selOpInicial && selUfDestInicial);
    assert.equal(selUfEmiInicial.value, 'PR');
    assert.equal(selOpInicial.value, 'interna');
    assert.equal(
      selUfDestInicial.value,
      'PR',
      'Estado inicial não pode combinar UF Emitente PR + Operação interna + UF Destinatário SP'
    );

    const textoBarra = (toggleBtn.closest('[data-testid="card-cenario-operacao"]') || host).textContent || '';
    assert.match(textoBarra, /PR\s*→\s*PR/);

    // Expandir sob demanda
    await act(async () => {
      toggleBtn.click();
    });
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(panel.hidden, false);

    // Trocar operação para interestadual -> reconcilia UF destino != PR; voltar para interna -> PR
    await act(async () => {
      setFieldValue(env.w, selOpInicial, 'interestadual');
    });
    assert.notEqual(selUfDestInicial.value, 'PR', 'Operação interestadual deve reconciliar UF destino diferente da origem');

    await act(async () => {
      setFieldValue(env.w, selOpInicial, 'interna');
    });
    assert.equal(selUfDestInicial.value, 'PR', 'Voltar para interna deve restaurar UF destino igual à origem');

    await act(async () => {
      root.unmount();
    });
  } finally {
    if (prevStore === undefined) delete process.env.SANEAMENTO_CATALOGO_STORE_PATH;
    else process.env.SANEAMENTO_CATALOGO_STORE_PATH = prevStore;
    env.restore();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M4-2 ITEM com PAO FRANCES / 19059010 exibe sugestões determinísticas baseadas em evidência legal (1905.90.90) sem acionar IA e sem forçar 000001 no Simples Nacional', async () => {
  const tmpDir = await fs.mkdtemp(path.join(tmpdir(), 'm4-sugestao-'));
  const prevStore = process.env.SANEAMENTO_CATALOGO_STORE_PATH;
  process.env.SANEAMENTO_CATALOGO_STORE_PATH = path.join(tmpDir, 'catalogo.json');
  const env = montarAmbienteJsdom(tmpDir);

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Parametrizar = (await import('../components/Parametrizar.tsx')).default;

    const host = env.w.document.getElementById('m4-root');
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Parametrizar));
    });
    await act(async () => {
      await esperarAsync(80);
    });

    const selRegime = porRotulo(host, /Regime tributário/i);
    const inputDesc = porRotulo(host, /Descrição do produto/i);
    const inputNcm = porRotulo(host, /NCM \(8 dígitos/i);
    const inputCClass = porRotulo(host, /^cClassTrib/i);
    assert.ok(selRegime && inputDesc && inputNcm && inputCClass);

    await act(async () => {
      setFieldValue(env.w, selRegime, 'simples');
      setFieldValue(env.w, inputDesc, 'PAO FRANCES DE SAL PADARIA KG');
      setFieldValue(env.w, inputNcm, '19059010');
    });
    await act(async () => {
      await esperarAsync(30);
    });

    assert.equal(env.iaCalls.length, 0, 'Sugestor de Parametrizar deve ser 100% determinístico (zero IA)');
    assert.equal(inputCClass.value, '', 'DEP-6: Simples Nacional não pode preencher cClassTrib com 000001');
    assert.notEqual(inputCClass.getAttribute('placeholder'), '000001', 'Placeholder não deve sugerir 000001 padrão em Simples');

    const boxSugestoes = host.querySelector('[data-testid="sugestoes-item-parametrizar"]');
    assert.ok(boxSugestoes, 'Quadro de sugestões determinísticas deve aparecer logo abaixo do bloco ITEM');
    const textoSug = boxSugestoes.textContent || '';
    assert.match(textoSug, /1905\.90\.90|19059090/, 'PAO FRANCES / 19059010 deve priorizar 1905.90.90');
    assert.match(textoSug, /RGI|NESH|Anexo|LC 214/i, 'Sugestão deve exibir evidência legal');

    // Nenhum <select> de opções IBS/CBS deve duplicar <option value="">
    for (const sel of boxSugestoes.querySelectorAll('select')) {
      const empties = Array.from(sel.querySelectorAll('option')).filter((o) => o.value === '');
      assert.ok(empties.length <= 1, 'Select DEP-6 não pode conter options com value="" duplicadas');
    }

    // Maqueta XML inicia recolhida por padrão (Padrão Unificado) e em Simples Nacional tradicional não emite <cClassTrib>000001</cClassTrib>
    const btnXml = Array.from(host.querySelectorAll('button')).find((b) =>
      /Maqueta Técnica XML/i.test(b.textContent || '')
    );
    assert.ok(btnXml && btnXml.getAttribute('aria-expanded') === 'false', 'Maqueta XML deve iniciar recolhida');
    await act(async () => {
      btnXml.click();
    });
    const xmlPre = host.querySelector('pre.xmlpre');
    assert.ok(xmlPre, 'Maqueta XML deve estar renderizada após expandir');
    assert.ok(
      !/<cClassTrib>000001<\/cClassTrib>/.test(xmlPre.textContent || ''),
      'DEP-6: maqueta XML no Simples Nacional sem híbrido não pode preencher <cClassTrib>000001</cClassTrib>'
    );

    const botoesAplicar = Array.from(boxSugestoes.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Aplicar e Persistir Escolha')
    );
    assert.ok(botoesAplicar.length >= 1, 'Deve existir botão Aplicar e Persistir Escolha');

    await act(async () => {
      root.unmount();
    });
  } finally {
    if (prevStore === undefined) delete process.env.SANEAMENTO_CATALOGO_STORE_PATH;
    else process.env.SANEAMENTO_CATALOGO_STORE_PATH = prevStore;
    env.restore();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M4-3 Aplicar e Persistir Escolha grava via useCatalogoSaneamento, preserva ncmEscrituradoEntrada, atualiza relatorioDeParaErp, propaga cross-tab e passa hookcheck com 0 warnings act()', async () => {
  const tmpDir = await fs.mkdtemp(path.join(tmpdir(), 'm4-persist-'));
  const prevStore = process.env.SANEAMENTO_CATALOGO_STORE_PATH;
  process.env.SANEAMENTO_CATALOGO_STORE_PATH = path.join(tmpDir, 'catalogo.json');
  const env = montarAmbienteJsdom(tmpDir);

  try {
    const marco = await loadMarcoLegal();
    const empresaFixture = {
      id: 'emp-m4-01',
      escritorioId: 'esc-1',
      cnpj: '12345678000195',
      razaoSocial: 'Mercado & Rotisseria Portela Ltda',
      uf: 'PR',
      municipioIbge: '4106902',
      ativo: true,
      cnaePrincipal: { codigo: '4729699', descricao: 'Comércio varejista de alimentos preparados e rotisseria' },
      criadoEm: '2026-01-01T00:00:00.000Z',
      atualizadoEm: '2026-01-01T00:00:00.000Z',
      perfis: [
        {
          id: 'perf-m4-1',
          empresaId: 'emp-m4-01',
          escritorioId: 'esc-1',
          regimeTributario: 'LUCRO_PRESUMIDO',
          vigenciaInicio: '2026-01-01',
          vigenciaFim: null,
          aliquotasEfetivas: { pisPct: 0.65, cofinsPct: 3.0 },
          simplesOptanteHibrido2027: false,
          beneficiosParana: { diferimentoArt28: false, rotSt: false },
          reformaTributaria: {},
          criadoEm: '2026-01-01T00:00:00.000Z',
          atualizadoEm: '2026-01-01T00:00:00.000Z',
        },
      ],
    };
    env.w.localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(empresaFixture));

    const ctxEmp = resolverContextoEmpresaNaData({
      empresaAtiva: empresaFixture,
      dataEmissao: '2026-06-01',
    });

    const itemAuditado = construirItemFiscalAuditado({
      item: {
        index: 1,
        cProd: 'FRANGO-ROT-01',
        xProd: 'FRANGO ASSADO TEMPERADO ROTISSERIA KG',
        ncm: '02071400',
        ncmOriginal: '02071400',
        ncmValidoSiscomex: true,
        cfop: '1102',
        uCom: 'KG',
        qCom: 10,
        vUnCom: 25,
        vProd: 250,
        origemTabelaA: 0,
        crtEmitente: '3',
        tributos: { cstIcms: '00', orig: 0, vBC: 250, pICMS: 12, vICMS: 30 },
      },
      documento: {
        chaveNfe: '41260676535764000143550010000001111000001110',
        dhEmi: '2026-06-01T10:00:00-03:00',
        ufOrigem: 'PR',
        ufDestino: 'PR',
      },
      contextoEmpresa: ctxEmp,
      opcoes: { marco },
    });

    const itensImportados = [
      {
        codigoProduto: 'FRANGO-ROT-01',
        descricao: 'FRANGO ASSADO TEMPERADO ROTISSERIA KG',
        ncm: '02071400',
        cfopOrigem: '1102',
        cfopEntradaSugerido: '1102',
        cfopSaidaSugerido: '5102',
        cstIcmsOrigem: '00',
        cstIbsCbsSugerido: '',
        cClassTribSugerido: '',
        reducaoIbsCbsPct: 0,
        itemAuditado,
      },
    ];

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Parametrizar = (await import('../components/Parametrizar.tsx')).default;

    const eventosCrossTab = [];
    const onCrossTab = (e) => eventosCrossTab.push(e.detail);
    env.w.addEventListener('parametrizacao-saneamento-atualizado', onCrossTab);

    const host = env.w.document.getElementById('m4-root');
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Parametrizar, { itensImportados, itensAuditados: [itemAuditado] }));
    });
    await act(async () => {
      await esperarAsync(80);
    });

    // Selecionar o item do lote para exibição no bloco ITEM
    const btnCarregar = Array.from(host.querySelectorAll('button')).find((b) =>
      /Carregar|Selecionado/i.test(b.textContent || '')
    );
    assert.ok(btnCarregar, 'Botão Carregar item do lote deve existir');
    await act(async () => {
      btnCarregar.click();
    });

    const boxSugestoes = host.querySelector('[data-testid="sugestoes-item-parametrizar"]');
    assert.ok(boxSugestoes, 'Quadro de sugestões determinísticas deve renderizar para FRANGO ASSADO');
    const btnAplicar = Array.from(boxSugestoes.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Aplicar e Persistir Escolha')
    );
    assert.ok(btnAplicar, 'Botão Aplicar e Persistir Escolha deve existir');
    assert.ok(btnAplicar.classList.contains('st-touch-target'));

    await act(async () => {
      btnAplicar.click();
    });
    await act(async () => {
      await esperarAsync(50);
    });

    // Verificar persistência real no store JSON em os.tmpdir()
    const chaveEsperada = gerarChaveProdutoSaneamento({
      codigoProduto: 'FRANGO-ROT-01',
      ncmOriginal: '02071400',
      descricao: 'FRANGO ASSADO TEMPERADO ROTISSERIA KG',
    });
    const storeRaw = JSON.parse(await fs.readFile(process.env.SANEAMENTO_CATALOGO_STORE_PATH, 'utf8'));
    const gravada = storeRaw.decisoes.find((d) => d.chaveProduto === chaveEsperada);
    assert.ok(gravada, 'Decisão deve estar gravada no store JSON via API');
    assert.equal(gravada.ncmEscrituradoEntrada, '02071400', 'ncmEscrituradoEntrada permanece imutável');
    assert.ok(gravada.ncmSaneadoSaida.startsWith('1602'), `FRANGO ASSADO deve sanear para Cap. 16, obtido ${gravada.ncmSaneadoSaida}`);
    assert.equal(gravada.cClassTribSelecionado, '', 'DEP-6: cClassTribSelecionado não pode forçar 000001');

    // UI + aria-live + PainelDeParaFiscal atualizados
    assert.match(host.textContent || '', /Acerto Persistido/i);
    assert.match(host.textContent || '', /0207\.14\.00|02071400/);
    const liveStatus = host.querySelector('[data-testid="feedback-escolha-parametrizar"][role="status"][aria-live="polite"]');
    assert.ok(liveStatus, 'Feedback acessível role=status aria-live=polite deve estar presente');
    assert.match(liveStatus.textContent || '', new RegExp(gravada.ncmSaneadoSaida));

    // Propagação cross-tab (Precificar & Parametrizar em sessionStorage + evento)
    assert.ok(eventosCrossTab.length >= 1, 'Deve disparar atualização cross-tab para Precificar');
    const precItens = JSON.parse(env.w.sessionStorage.getItem('ncm-precificar-itens') || '[]');
    assert.equal(precItens.length, 1);
    assert.equal(precItens[0].ncm, gravada.ncmSaneadoSaida);
    assert.equal(precItens[0].itemAuditado?.ncmEscrituradoEntrada, '02071400');

    // Desmontar e remontar: deve hidratar decisão persistida automaticamente no PainelDeParaFiscal
    await act(async () => {
      root.unmount();
    });
    const root2 = createRoot(host);
    await act(async () => {
      root2.render(React.createElement(Parametrizar, { itensImportados, itensAuditados: [itemAuditado] }));
    });
    await act(async () => {
      await esperarAsync(80);
    });
    assert.match(host.textContent || '', new RegExp(gravada.ncmSaneadoSaida), 'Remount deve refletir NCM saneado persistido');

    const painelItemDp = host.querySelector('[data-testid="de-para-item"]');
    assert.ok(painelItemDp, 'PainelDeParaFiscal deve renderizar item ERP');
    assert.match(painelItemDp.textContent || '', /Acerto Persistido/i, 'PainelDeParaFiscal deve exibir selo Acerto Persistido');
    assert.match(painelItemDp.textContent || '', /02071400/, 'PainelDeParaFiscal deve preservar NCM original DE 02071400');

    // Reverter acerto e verificar restauração completa no catálogo, lot table e ncm-precificar-itens
    const btnReverterCard = Array.from(
      host.querySelectorAll('[data-testid="card-item-parametrizar"] button')
    ).find((b) => b.textContent?.includes('Reverter acerto'));
    assert.ok(btnReverterCard, 'Botão Reverter acerto deve estar visível no Card 2');
    await act(async () => {
      btnReverterCard.click();
    });
    await act(async () => {
      await esperarAsync(50);
    });

    const storeAposReversao = JSON.parse(await fs.readFile(process.env.SANEAMENTO_CATALOGO_STORE_PATH, 'utf8'));
    assert.equal(
      storeAposReversao.decisoes.filter((d) => d.chaveProduto === chaveEsperada).length,
      0,
      'Reverter acerto deve remover decisão do store em os.tmpdir()'
    );
    const precAposReversao = JSON.parse(env.w.sessionStorage.getItem('ncm-precificar-itens') || '[]');
    assert.equal(precAposReversao.length, 1);
    assert.equal(precAposReversao[0].ncm, '02071400', 'Reversão deve restaurar ncm original em ncm-precificar-itens');

    await act(async () => {
      root2.unmount();
    });
    env.w.removeEventListener('parametrizacao-saneamento-atualizado', onCrossTab);

    // hookcheck + 0 warnings act()
    const hc = spawnSync(process.execPath, ['scripts/hookcheck.mjs', 'components'], { encoding: 'utf8' });
    assert.equal(hc.status, 0, `hookcheck falhou: ${hc.stdout} ${hc.stderr}`);
    assert.equal(actWarningsM4.length, 0, `Esperado 0 warnings act(...), obtidos: ${actWarningsM4.join(' | ')}`);
  } finally {
    if (prevStore === undefined) delete process.env.SANEAMENTO_CATALOGO_STORE_PATH;
    else process.env.SANEAMENTO_CATALOGO_STORE_PATH = prevStore;
    env.restore();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
