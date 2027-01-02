import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { JSDOM } from 'jsdom';

import {
  getNormasEstoqueCbs,
  getRegraFiscalPorId,
  getDescEstPorCodigo,
  isDescEstAdRem,
  getAliquotaAdicionalCofinsArt8P21,
  getResumoConformidadeNormativa,
} from '../lib/fiscal/estoque-cbs-normas.ts';

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="e1-cbs-root"></div></body></html>', {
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
    prevEnv.consoleError(...args);
  };

  g.fetch = async (u) => {
    let url = String(typeof u === 'string' ? u : u?.url || '');
    if (url.includes('?v=')) url = url.split('?v=')[0];
    const pathClean = url.replace(/^https?:\/\/[^/]+/, '');
    if (pathClean === '/api/empresas') {
      return new Response(JSON.stringify({ sucesso: true, empresas: [], total: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (pathClean === '/api/rtc/status') {
      return new Response(
        JSON.stringify({
          modoOperacao: 'hybrid_fallback',
          servicos: { regimeRegular: { online: false }, simplesNacional: { online: false }, danfse: { online: false } },
          rtcStatus: { mode: 'snapshot', stale: false, ageDays: 0 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    const rel = pathClean.replace(/^\//, '');
    try {
      const buf = await fs.readFile(`${process.cwd()}/public/${rel}`, 'utf8');
      return new Response(buf, { status: 200, headers: { 'content-type': 'application/json' } });
    } catch {
      return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    }
  };

  return {
    w,
    actWarnings,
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

test('EST-CBS-1 Integridade do cadastro normativo versionado e metadados', () => {
  const normas = getNormasEstoqueCbs();
  assert.equal(normas.versao, '2.0.0-normativo');
  assert.equal(normas.escopo, 'credito_presumido_cbs_estoque_abertura_2026_12_31');
  assert.match(normas.atualizado_em, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Array.isArray(normas.regras_fiscais) && normas.regras_fiscais.length >= 15);

  for (const r of normas.regras_fiscais) {
    assert.ok(r.regra_id && r.fundamento_legal && r.descricao && r.fonte_oficial);
    assert.ok(['LEGAL', 'REGULAMENTAR', 'ESCRITURACAO'].includes(r.categoria));
    assert.ok(['PERCENTUAL', 'VALOR_EFETIVO_PAGO', 'TRAVA', 'COMPOSICAO', 'PARCELAMENTO', 'ESCRITURACAO'].includes(r.tipo_calculo));
    assert.ok(['VALIDADA', 'PENDENTE', 'REVOGADA'].includes(r.status_validacao));
    if (r.regra_id === 'CBS_EST_010' || r.regra_id === 'CBS_EST_PEND_05') {
      assert.equal(r.versao, '1.0.0');
    } else {
      assert.equal(r.versao, '2.0.0-normativo');
    }
  }
});

test('EST-CBS-2 Tabela oficial DESC_EST (10 codigos Anexo V) e deteccao AD_REM', () => {
  const normas = getNormasEstoqueCbs();
  const codigosEsperados = ['1', '2', '21', '3', '4', '41', '5', '6', '7', '8'];
  assert.deepEqual(
    normas.tabela_desc_est.map((i) => i.codigo),
    codigosEsperados,
    'Deve conter exatamente os 10 códigos DESC_EST do Anexo V da NT 013/2026'
  );

  assert.equal(isDescEstAdRem('21'), true);
  assert.equal(isDescEstAdRem('41'), true);
  assert.equal(isDescEstAdRem('2'), false);
  assert.equal(isDescEstAdRem('1'), false);
  assert.equal(isDescEstAdRem('8'), false);

  const d21 = getDescEstPorCodigo('21');
  assert.equal(d21?.origem, 'IMPORTADO');
  assert.equal(d21?.forma_tributacao, 'AD_REM');
  assert.equal(getDescEstPorCodigo('999'), null);
});

test('EST-CBS-3 Escalonamento do adicional Cofins-Importacao Art. 8 paragrafo 21-A', () => {
  assert.equal(getAliquotaAdicionalCofinsArt8P21('2024-06-15'), 1.0);
  assert.equal(getAliquotaAdicionalCofinsArt8P21('2024-12-31'), 1.0);
  assert.equal(getAliquotaAdicionalCofinsArt8P21('2025-01-01'), 0.8);
  assert.equal(getAliquotaAdicionalCofinsArt8P21('2025-06-15'), 0.8);
  assert.equal(getAliquotaAdicionalCofinsArt8P21('2026-06-15'), 0.6);
  assert.equal(getAliquotaAdicionalCofinsArt8P21('2027-06-15'), 0.4);
  assert.equal(getAliquotaAdicionalCofinsArt8P21('data-invalida'), 0);
});

test('EST-CBS-4 Separacao de regras VALIDADA vs PENDENTE, CSTs 50..56 e tipos SPED 00..10,99', () => {
  const resumo = getResumoConformidadeNormativa();
  assert.equal(resumo.validadas, 10);
  assert.equal(resumo.pendentes, 5);
  assert.equal(resumo.revogadas, 0);
  assert.equal(resumo.total, 15);

  const r1 = getRegraFiscalPorId('CBS_EST_001');
  assert.equal(r1?.status_validacao, 'VALIDADA');
  assert.equal(r1?.percentual, 9.25);

  const r10 = getRegraFiscalPorId('CBS_EST_010');
  assert.equal(r10?.status_validacao, 'VALIDADA');
  assert.equal(r10?.categoria, 'REGULAMENTAR');
  assert.equal(r10?.tipo_calculo, 'TRAVA');
  assert.equal(r10?.percentual, 9.25);
  assert.ok(r10?.fundamento_legal.includes('Ato Declaratório Interpretativo RFB nº 10'));

  const rPend5 = getRegraFiscalPorId('CBS_EST_PEND_05');
  assert.equal(rPend5?.status_validacao, 'PENDENTE');
  assert.equal(rPend5?.categoria, 'ESCRITURACAO');
  assert.equal(rPend5?.tipo_calculo, 'ESCRITURACAO');

  for (const idPend of [
    'CBS_EST_PEND_01',
    'CBS_EST_PEND_02',
    'CBS_EST_PEND_03',
    'CBS_EST_PEND_04',
    'CBS_EST_PEND_05',
  ]) {
    const rp = getRegraFiscalPorId(idPend);
    assert.equal(rp?.status_validacao, 'PENDENTE', `${idPend} deve iniciar como PENDENTE`);
  }

  const normas = getNormasEstoqueCbs();
  assert.deepEqual(normas.csts_credito_permitidos, ['50', '51', '52', '53', '54', '55', '56']);
  assert.equal(normas.grupos_st_monofasico_art605_ii.length, 5);

  const codigosSpedEsperados = ['00', '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '99'];
  assert.deepEqual(
    normas.tipos_item_sped.map((t) => t.codigo),
    codigosSpedEsperados
  );
  const t05 = normas.tipos_item_sped.find((t) => t.codigo === '05');
  const t06 = normas.tipos_item_sped.find((t) => t.codigo === '06');
  const t03 = normas.tipos_item_sped.find((t) => t.codigo === '03');
  const t04 = normas.tipos_item_sped.find((t) => t.codigo === '04');
  assert.equal(t05?.tratamento, 'PENDENTE_ANALISE');
  assert.equal(t06?.tratamento, 'PENDENTE_ANALISE');
  assert.equal(t03?.tratamento, 'COMPOSICAO_BOM_MP_EMB');
  assert.equal(t04?.tratamento, 'COMPOSICAO_BOM_MP_EMB');
});

test('EST-CBS-5 Governanca DEP-1, tamanho de CreditoEstoqueCbs (<250 linhas) e render JSDOM', async () => {
  const loaderSrc = await fs.readFile('lib/fiscal/estoque-cbs-normas.ts', 'utf8');
  const estoqueCompSrc = await fs.readFile('components/CreditoEstoqueCbs.tsx', 'utf8');
  const hubSrc = await fs.readFile('components/LegislacaoRegrasHub.tsx', 'utf8');

  for (const [nome, src] of [
    ['lib/fiscal/estoque-cbs-normas.ts', loaderSrc],
    ['components/CreditoEstoqueCbs.tsx', estoqueCompSrc],
    ['components/LegislacaoRegrasHub.tsx', hubSrc],
  ]) {
    assert.equal(/\bnode:(?:fs|path|crypto|child_process)\b/.test(src), false, `${nome} viola DEP-1`);
  }

  const totalLinhasEstoque = estoqueCompSrc.split('\n').length;
  assert.ok(totalLinhasEstoque < 250, `CreditoEstoqueCbs.tsx deve ter < 250 linhas, atual: ${totalLinhasEstoque}`);

  const env = montarJsdom();
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const CreditoEstoqueCbs = (await import('../components/CreditoEstoqueCbs.tsx')).default;
    const LegislacaoRegrasHub = (await import('../components/LegislacaoRegrasHub.tsx')).default;

    const host = env.w.document.getElementById('e1-cbs-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(CreditoEstoqueCbs));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.ok(host.querySelector('[data-testid="modulo-credito-estoque-cbs"]'));
    assert.ok((host.textContent || '').includes('10 Validadas'));
    assert.ok((host.textContent || '').includes('5 Pendentes Operacionais'));

    await act(async () => {
      root.render(React.createElement(LegislacaoRegrasHub, { subAbaInicial: 'estoque-cbs' }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.ok((host.textContent || '').includes('CBS_EST_001'));
    assert.ok((host.textContent || '').includes('IN RFB nº 2.355/2026'));

    const btnPendentes = host.querySelector('[data-testid="filtro-norma-estoque-pendente"]');
    await act(async () => {
      btnPendentes.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.ok((host.textContent || '').includes('CBS_EST_PEND_01'));
    assert.equal((host.textContent || '').includes('CBS_EST_001'), false, 'Filtro pendente deve ocultar regras validadas');

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
  } finally {
    env.restore();
  }
});
