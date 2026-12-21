import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';

import {
  detectarConflitoRegimeCumulativo,
  detectarAlertaComplianceSimplesHibrido,
} from '../lib/fiscal/estoque-cbs-consolidacao.ts';
import { resolverExecutavelPythonEstoque } from '../lib/integracoes/estoque-cbs-python-runner.ts';
import { checkDatabaseHealth, closeDbPoolForTests } from '../lib/db/client.ts';
import { excluirLoteEstoqueCbs } from '../lib/db/estoque-cbs-repository.ts';

import { POST as postCriarLote } from '../app/api/estoque-cbs/lotes/route.ts';
import { POST as postIngerirLote } from '../app/api/estoque-cbs/lotes/[id]/ingerir/route.ts';
import { POST as postApurarLote } from '../app/api/estoque-cbs/lotes/[id]/apurar/route.ts';
import { GET as getSpedLote } from '../app/api/estoque-cbs/lotes/[id]/sped/route.ts';
import { GET as getRelatorioLote } from '../app/api/estoque-cbs/lotes/[id]/relatorio/route.ts';
import { POST as postGerarDossie, GET as getBaixarDossie } from '../app/api/estoque-cbs/lotes/[id]/dossie/route.ts';

function gerarChaveNfeMod11(base43) {
  let soma = 0;
  let peso = 2;
  for (let i = 42; i >= 0; i--) {
    soma += Number(base43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  const dv = r < 2 ? 0 : 11 - r;
  return `${base43}${dv}`;
}

test('ADI-RFB-10-2026-1 Fluxo E2E PostgreSQL Simples Hibrido Regular (CBS_EST_010, SPED CBS_EST_PEND_05, HTML, Dossie ZIP e Virada RTC)', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local obrigatório: ${health.erro || ''}`);

  let loteId = null;
  const cnpjTeste = '80815574000157';

  try {
    // 1. Cria lote em SIMPLES_HIBRIDO_REGULAR + SIMPLES_NACIONAL (2026)
    const resCriar = await postCriarLote(
      new Request('http://localhost/api/estoque-cbs/lotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresa_id: `emp-adi10-${randomUUID().slice(0, 8)}`,
          cnpj_matriz: cnpjTeste,
          pa_competencia: '022027',
          tipo_escrit: '0',
          regime_cbs_2027: 'SIMPLES_HIBRIDO_REGULAR',
          regime_irpj_2026: 'SIMPLES_NACIONAL',
          cod_inc_trib_2026: 1,
          metodo_custeio: 'PEPS',
          possui_custos_integrados: true,
          dt_inventario: '2026-12-31',
          dt_transmissao_prevista: '2027-03-15',
        }),
      })
    );
    assert.equal(resCriar.status, 201);
    const dataCriar = await resCriar.json();
    loteId = dataCriar.lote.id;
    assert.equal(dataCriar.lote.regime_cbs_2027, 'SIMPLES_HIBRIDO_REGULAR');

    // 2. Ingestão CSV com SIMPLES_NACIONAL_2026 e alias SN_2026
    const chave1 = gerarChaveNfeMod11('4126100084260200027755004000403300104784635');
    const chave2 = gerarChaveNfeMod11('4126100084260200027755004000403300104784636');
    const csvTexto = [
      'id_item_sku;descricao_item;ncm;tipo_item_sped;unidade_medida;quantidade;custo_unitario_irpj;custo_total_irpj;origem_aquisicao;tipo_fornecedor;regime_entrada_pis_cofins;chave_doc;doc_fiscal_idoneo;desc_est_codigo',
      `SN-001;Parafuso Nacional Simples Hibrido;84821010;00;UN;100;10.00;1000.00;NACIONAL;PJ_REGIME_NORMAL;SIMPLES_NACIONAL_2026;${chave1};true;1`,
      `SN-002;Porca Nacional Alias SN_2026;84821010;00;UN;100;20.00;2000.00;NACIONAL;PJ_REGIME_NORMAL;SN_2026;${chave2};true;1`,
    ].join('\r\n');

    const resIng = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/ingerir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csvText: csvTexto }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resIng.status, 200);
    const dataIng = await resIng.json();
    assert.equal(dataIng.carga.itensSalvos, 2);
    assert.equal(dataIng.carga.parcelasSalvas, 2);
    assert.equal(
      dataIng.conflitoRegimeCumulativo.detectado,
      false,
      'Não deve disparar conflito cumulativo falso-positivo para Simples Híbrido'
    );
    assert.equal(dataIng.conflitoRegimeCumulativo.alertaComplianceSimplesHibrido.ativo, true);

    // Verifica helper puro diretamente
    const conflitoDireto = detectarConflitoRegimeCumulativo(
      { cod_inc_trib_2026: 1, regime_cbs_2027: 'SIMPLES_HIBRIDO_REGULAR', regime_irpj_2026: 'SIMPLES_NACIONAL' },
      [{ regime_entrada_pis_cofins: 'CUMULATIVO', custo_irpj_parcela: '1000.00' }]
    );
    assert.equal(conflitoDireto.detectado, false);
    assert.equal(conflitoDireto.alertaComplianceSimplesHibrido.ativo, true);
    assert.equal(detectarAlertaComplianceSimplesHibrido({ regime_cbs_2027: 'REGULAR' }).ativo, false);

    // 3. Apuração determinística via Python Decimal com faturamento estimado para acionar Comparativo Virada RTC
    const resApur = await postApurarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/apurar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          faturamentoMensalEstimado2027: '50000.00',
          aliqCbsEstimadaPct: '10.4',
          usuarioResponsavel: 'Contador ADI 10',
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resApur.status, 200);
    const dataApur = await resApur.json();
    assert.equal(dataApur.ok, true);
    assert.equal(dataApur.resumo.credito_escriturado_total, '277.56'); // 3000 * 9.25% = 277.50 legal; 1/12 = 4.13 + 19.00 = 23.13/mês * 12 = 277.56
    assert.ok(
      dataApur.memorias.every((m) => m.regra_id === 'CBS_EST_010'),
      'Todas parcelas elegíveis do Simples Híbrido devem apontar CBS_EST_010'
    );
    assert.ok(
      dataApur.alertas.some((a) => a.codigo === 'ALERTA_ADI_RFB_10_2026_COMPLIANCE'),
      'Motor Python deve emitir alerta estruturado ALERTA_ADI_RFB_10_2026_COMPLIANCE'
    );
    assert.ok(dataApur.projecao12x.comparativoViradaSimples);
    assert.match(
      dataApur.projecao12x.comparativoViradaSimples.fundamentoCreditoEstoque,
      /ADI RFB nº 10/
    );
    assert.match(
      dataApur.projecao12x.comparativoViradaSimples.notaJanelaCancelamentoOpcao,
      /20\/12\/2026/
    );

    // 4. SPED Modo A: permitido em SIMPLES_HIBRIDO_REGULAR + aviso não bloqueante CBS_EST_PEND_05 + zero |1980|
    const resSped = await getSpedLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/sped?format=json`),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resSped.status, 200);
    const dataSped = await resSped.json();
    assert.equal(dataSped.sucesso, true);
    assert.equal(dataSped.txtConteudo.includes('|1980|'), false);
    assert.ok(
      dataSped.alertas.some((a) => a.referencia === 'CBS_EST_PEND_05'),
      'SPED Modo A deve incluir alerta não bloqueante referente a CBS_EST_PEND_05'
    );

    // 5. Relatório HTML cita ADI RFB nº 10, de 15/12/2026 e DOU 16/12/2026
    const resHtml = await getRelatorioLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/relatorio`),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resHtml.status, 200);
    const html = await resHtml.text();
    assert.ok(html.includes('Ato Declaratório Interpretativo RFB nº 10, de 15/12/2026'));
    assert.ok(html.includes('DOU 16/12/2026'));
    assert.ok(html.includes('CBS_EST_PEND_05'));
    assert.equal(/\bhomologado\b/i.test(html), false, 'HTML nunca deve usar "homologado" isolado');

    // 6. Dossiê ZIP WORM grava adi_rfb_10_2026_aplicavel: true no manifesto.json
    const resDossiePost = await postGerarDossie(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/dossie`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ responsavelTecnico: 'Contador Portela', crcResponsavel: 'PR-000001/O' }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resDossiePost.status, 201);
    const resDossieGet = await getBaixarDossie(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/dossie`),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resDossieGet.status, 200);
    const zipBytes = Buffer.from(await resDossieGet.arrayBuffer());
    const tmpZip = join(process.cwd(), `.tmp-adi10-${randomUUID().slice(0, 8)}.zip`);
    try {
      await fs.writeFile(tmpZip, zipBytes);
      const pyExe = resolverExecutavelPythonEstoque();
      const checkPy = [
        'import json, sys, zipfile',
        'with zipfile.ZipFile(sys.argv[1], "r") as zf:',
        '    man = json.loads(zf.read("00_MANIFESTO/manifesto.json").decode("utf-8"))',
        '    assert man.get("adi_rfb_10_2026_aplicavel") is True, man',
        '    assert man.get("regime_cbs_2027") == "SIMPLES_HIBRIDO_REGULAR"',
      ].join('\n');
      execFileSync(pyExe, ['-c', checkPy, tmpZip]);
    } finally {
      await fs.rm(tmpZip, { force: true });
    }
  } finally {
    if (loteId) {
      await excluirLoteEstoqueCbs(loteId, {
        permitirExclusaoBloqueadoParaLimpezaTeste: true,
      }).catch(() => {});
      const dirDossie = join(process.cwd(), 'data', 'dossies-estoque', cnpjTeste, loteId);
      if (existsSync(dirDossie)) {
        const files = await fs.readdir(dirDossie).catch(() => []);
        for (const f of files) {
          await fs.chmod(join(dirDossie, f), 0o666).catch(() => {});
        }
        await fs.rm(dirDossie, { recursive: true, force: true });
      }
    }
    await closeDbPoolForTests();
  }
});

test('ADI-RFB-10-2026-2 UI JSDOM (Abas 7 e 8) e Governanca DEP-1 / Zero LLM', async () => {
  const arquivosGov = [
    'lib/types/credito-estoque.ts',
    'lib/fiscal/estoque-cbs-normas.ts',
    'lib/fiscal/ingestao-estoque-erp.ts',
    'lib/fiscal/estoque-cbs-consolidacao.ts',
    'lib/fiscal/exportador-efd-f150.ts',
    'lib/fiscal/relatorio-estoque-html.ts',
    'components/CreditoEstoqueCbs.tsx',
    'components/LegislacaoRegrasHub.tsx',
    'components/estoque-cbs/EstoqueConfiguracaoPanel.tsx',
    'components/estoque-cbs/EstoqueSaneamentoDrawer.tsx',
    'components/estoque-cbs/EstoqueSaneamentoPanel.tsx',
    'components/estoque-cbs/EstoqueApuracaoPanel.tsx',
    'components/estoque-cbs/useCreditoEstoqueEstado.ts',
  ];
  const regexLlm = new RegExp('oll' + 'ama|@google/genai|GoogleGenAI|\\bgenerativelanguage\\b', 'i');
  for (const arq of arquivosGov) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(/(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src), false, `${arq} viola DEP-1`);
    assert.equal(regexLlm.test(src), false, `${arq} não pode referenciar LLM`);
  }
  const orqSrc = await fs.readFile('components/CreditoEstoqueCbs.tsx', 'utf8');
  assert.ok(orqSrc.split('\n').length < 250, 'CreditoEstoqueCbs.tsx deve manter < 250 linhas');

  const dom = new JSDOM('<!doctype html><html><body><div id="adi10-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const actWarnings = [];

  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLSelectElement: g.HTMLSelectElement,
    HTMLButtonElement: g.HTMLButtonElement,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
    fetch: g.fetch,
  };

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  Object.defineProperty(g, 'localStorage', { value: w.localStorage, writable: true, configurable: true });
  for (const k of ['HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'KeyboardEvent']) {
    if (w[k]) g[k] = w[k];
  }
  w.localStorage.setItem(
    'portela_empresa_ativa_v1',
    JSON.stringify({
      id: 'emp-sn-hibrido-ui',
      cnpj: '80815574000157',
      razaoSocial: 'EMPRESA SIMPLES HIBRIDO UI LTDA',
      uf: 'PR',
      perfis: [
        {
          vigenciaInicio: '2026-01-01',
          vigenciaFim: null,
          regimeTributario: 'SIMPLES_NACIONAL',
          simplesOptanteHibrido2027: true,
        },
      ],
    })
  );
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map((a) => String(a ?? '')).join(' ');
    if (/not wrapped in act\(/i.test(msg)) actWarnings.push(msg);
    prev.consoleError(...args);
  };
  g.fetch = async (u) => {
    const url = String(typeof u === 'string' ? u : u?.url || '');
    if (url.includes('/api/estoque-cbs/lotes?')) {
      return new Response(JSON.stringify({ sucesso: true, lotes: [], total: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const CreditoEstoqueCbs = (await import('../components/CreditoEstoqueCbs.tsx')).default;
    const LegislacaoRegrasHub = (await import('../components/LegislacaoRegrasHub.tsx')).default;

    const host = envOrHost(w);
    const root = createRoot(host);

    // 1. Aba 7: pré-seleciona SIMPLES_HIBRIDO_REGULAR, exibe banner compliance e aviso ao trocar para SIMPLES_DAS
    await act(async () => {
      root.render(React.createElement(CreditoEstoqueCbs));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const selRegime = host.querySelector('[data-testid="select-regime-cbs-2027"]');
    assert.ok(selRegime, 'Seletor Regime CBS 2027 deve existir');
    assert.equal(selRegime.value, 'SIMPLES_HIBRIDO_REGULAR');
    assert.ok(host.querySelector('[data-testid="banner-compliance-simples-hibrido"]'));

    // Troca para SIMPLES_DAS e valida aviso explícito
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value').set;
      setter.call(selRegime, 'SIMPLES_DAS');
      selRegime.dispatchEvent(new w.Event('change', { bubbles: true }));
    });
    const avisoDas = host.querySelector('[data-testid="aviso-simples-das-vedado"]');
    assert.ok(avisoDas);
    assert.ok((avisoDas.textContent || '').includes('ADI RFB nº 10/2026'));

    const controles = [...host.querySelectorAll('input, select')];
    for (const ctrl of controles) {
      const id = ctrl.getAttribute('id');
      const hasLabel = id && host.querySelector(`label[for="${id}"]`);
      const hasAria = ctrl.getAttribute('aria-label') || ctrl.getAttribute('aria-labelledby');
      assert.ok(hasLabel || hasAria, `Controle sem label acessível: ${ctrl.outerHTML.slice(0, 100)}`);
    }

    // 2. Aba 8: destaque ADI RFB nº 10/2026 + CBS_EST_010 + CBS_EST_PEND_05
    await act(async () => {
      root.render(React.createElement(LegislacaoRegrasHub, { subAbaInicial: 'estoque-cbs' }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.ok(host.querySelector('[data-testid="destaque-adi-rfb-10-2026"]'));
    assert.ok((host.textContent || '').includes('CBS_EST_010'));
    assert.ok((host.textContent || '').includes('CBS_EST_PEND_05'));

    await act(async () => {
      root.unmount();
    });
    assert.equal(actWarnings.length, 0, `Zero avisos act(): ${actWarnings.join(' | ')}`);
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    Object.defineProperty(g, 'navigator', { value: prev.navigator, writable: true, configurable: true });
    Object.defineProperty(g, 'localStorage', { value: prev.localStorage, writable: true, configurable: true });
    for (const k of ['HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'KeyboardEvent']) {
      g[k] = prev[k];
    }
    g.ResizeObserver = prev.ResizeObserver;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    console.error = prev.consoleError;
    g.fetch = prev.fetch;
    w.close();
  }
});

function envOrHost(w) {
  return w.document.getElementById('adi10-root');
}
