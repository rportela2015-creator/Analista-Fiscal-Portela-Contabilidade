/**
 * Suíte TDD — Correções P2 (v8.9.2):
 *  - P2.1: Anti-wipe para stores JSON truncados (0 bytes / espaços) e serialização de escrita de empresas
 *  - P2.2: Padronização HTTP 503 + StoreCorrompidoError em GET/PUT /api/cenario-fiscal
 *  - P2.3: Paridade getClientIp em GET /api/webhook/fiscal e repasse integral de contexto em POST /api/parametrizacao-relatorio
 *  - P2.4: Copy corrigido em Regras ("Dados desatualizados") e ocultação de barra KPI vazia em Classificar/Lote
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import {
  lerJsonStoreSeguro,
  lerStoreCenariosFiscais,
  StoreCorrompidoError as StoreCorrompidoCenarioError,
} from '../lib/persistencia/cenario-fiscal-server.ts';
import {
  readEmpresasStoreJson,
  writeEmpresasStoreJsonAtomic,
  StoreCorrompidoError as StoreCorrompidoEmpresasError,
} from '../lib/db/client.ts';
import {
  GET as getCenarioFiscal,
  PUT as putCenarioFiscal,
} from '../app/api/cenario-fiscal/route.ts';
import { GET as getWebhookFiscal } from '../app/api/webhook/fiscal/route.ts';
import { POST as postParametrizacaoRelatorio } from '../app/api/parametrizacao-relatorio/route.ts';

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="p2-root"></div></body></html>', {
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
    if (msg.includes('not wrapped in act')) actWarnings.push(msg);
  };

  return {
    w,
    actWarnings,
    restore() {
      console.error = prev.consoleError;
      g.fetch = prev.fetch;
      g.ResizeObserver = prev.ResizeObserver;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      g.window = prev.window;
      g.document = prev.document;
      if (prev.navigator !== undefined) {
        Object.defineProperty(g, 'navigator', { value: prev.navigator, writable: true, configurable: true });
      }
      if (prev.localStorage !== undefined) {
        Object.defineProperty(g, 'localStorage', { value: prev.localStorage, writable: true, configurable: true });
      }
      if (prev.sessionStorage !== undefined) {
        Object.defineProperty(g, 'sessionStorage', { value: prev.sessionStorage, writable: true, configurable: true });
      }
      dom.window.close();
    },
  };
}

test('P2.1: lerJsonStoreSeguro e readEmpresasStoreJson bloqueiam wipe em arquivo 0 bytes e preservam backup', async () => {
  const tmpDir = await fs.mkdtemp(join(os.tmpdir(), 'portela-p2-stores-'));
  try {
    // ENOENT deve continuar inicializando store vazio
    const inexistentePath = join(tmpDir, 'nao-existe.json');
    const vazioCenario = await lerJsonStoreSeguro(inexistentePath, () => ({ version: 1, ok: true }));
    assert.equal(vazioCenario.ok, true);
    const vazioEmpresas = await readEmpresasStoreJson(join(tmpDir, 'empresas-nao-existe.json'));
    assert.deepEqual(vazioEmpresas.empresas, []);

    // Arquivo 0 bytes em lerJsonStoreSeguro -> StoreCorrompidoError + backup .corrupt-*
    const zeroBytesCenario = join(tmpDir, 'cenario-zero.json');
    await fs.writeFile(zeroBytesCenario, '', 'utf8');
    await assert.rejects(
      () => lerStoreCenariosFiscais({ filePath: zeroBytesCenario }),
      (err) => {
        assert.ok(err instanceof StoreCorrompidoCenarioError);
        assert.equal(err.code, 'JSON_CORROMPIDO');
        assert.ok(err.backupPath && err.backupPath.includes('.corrupt-'));
        return true;
      }
    );

    // Arquivo apenas whitespace em readEmpresasStoreJson -> StoreCorrompidoError + backup .corrupt-*
    const zeroBytesEmpresas = join(tmpDir, 'empresas-zero.json');
    await fs.writeFile(zeroBytesEmpresas, '   \n', 'utf8');
    await assert.rejects(
      () => readEmpresasStoreJson(zeroBytesEmpresas),
      (err) => {
        assert.ok(err instanceof StoreCorrompidoEmpresasError);
        assert.equal(err.code, 'JSON_CORROMPIDO');
        assert.ok(err.backupPath && err.backupPath.includes('.corrupt-'));
        return true;
      }
    );
    const dirFiles = await fs.readdir(tmpDir);
    assert.ok(dirFiles.some((f) => f.startsWith('cenario-zero.json.corrupt-')));
    assert.ok(dirFiles.some((f) => f.startsWith('empresas-zero.json.corrupt-')));

    // Escrita concorrente serializada em writeEmpresasStoreJsonAtomic (10 escritas simultaneas)
    const empresasConcPath = join(tmpDir, 'empresas-concorrentes.json');
    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        writeEmpresasStoreJsonAtomic(
          {
            version: 1,
            updatedAt: new Date().toISOString(),
            empresas: [{ id: `EMP-${idx}`, razaoSocial: `Empresa Concorrente ${idx}` }],
            perfis: {},
          },
          empresasConcPath
        )
      )
    );
    const lidoConc = await readEmpresasStoreJson(empresasConcPath);
    assert.equal(lidoConc.empresas.length, 1);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('P2.2: GET e PUT /api/cenario-fiscal retornam HTTP 503 para store corrompido ou truncado (0 bytes)', async () => {
  const tmpDir = await fs.mkdtemp(join(os.tmpdir(), 'portela-p2-cenario503-'));
  const prevEnv = process.env.CENARIOS_FISCAIS_STORE_PATH;
  try {
    const storeCorrompido = join(tmpDir, 'cenarios-corrompido.json');
    await fs.writeFile(storeCorrompido, '', 'utf8');
    process.env.CENARIOS_FISCAIS_STORE_PATH = storeCorrompido;

    const getRes = await getCenarioFiscal(
      new Request('http://localhost/api/cenario-fiscal?empresaId=emp-p2', {
        headers: { 'x-forwarded-for': '10.92.1.1' },
      })
    );
    assert.equal(getRes.status, 503);
    const getBody = await getRes.json();
    assert.equal(getBody.sucesso, false);
    assert.equal(getBody.codigo, 'JSON_CORROMPIDO');

    const putRes = await putCenarioFiscal(
      new Request('http://localhost/api/cenario-fiscal', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '10.92.1.2',
        },
        body: JSON.stringify({
          empresaId: 'emp-p2',
          regimeTributario: 'simples',
          anoCalendario: 2026,
          ufOrigem: 'PR',
          ufDestino: 'PR',
          margemLiquidaPretendidaPct: 20,
          despesasComerciaisVariaveisPct: 5,
          rbt12: 180000,
        }),
      })
    );
    assert.equal(putRes.status, 503);
    const putBody = await putRes.json();
    assert.equal(putBody.sucesso, false);
    assert.equal(putBody.codigo, 'JSON_CORROMPIDO');
  } finally {
    if (prevEnv === undefined) {
      delete process.env.CENARIOS_FISCAIS_STORE_PATH;
    } else {
      process.env.CENARIOS_FISCAIS_STORE_PATH = prevEnv;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('P2.3: webhook GET usa getClientIp e POST /api/parametrizacao-relatorio repassa contexto integral de B2B/B2C e Simples Hibrido', async () => {
  const webhookSrc = await fs.readFile(join(process.cwd(), 'app/api/webhook/fiscal/route.ts'), 'utf8');
  const getMatch = webhookSrc.match(/export async function GET\([\s\S]*?const rate = checkRateLimit/);
  assert.ok(getMatch, 'Handler GET do webhook deve existir');
  assert.ok(getMatch[0].includes('getClientIp(req)'), 'GET do webhook deve usar getClientIp(req)');
  assert.ok(!getMatch[0].includes("req.headers.get('x-forwarded-for')"), 'GET do webhook nao deve duplicar parse manual de x-forwarded-for');

  const whRes = await getWebhookFiscal(
    new Request('http://localhost/api/webhook/fiscal', {
      headers: { 'x-forwarded-for': '10.92.2.1' },
    })
  );
  assert.equal(whRes.status, 200);
  const whJson = await whRes.json();
  assert.equal(whJson.status, 'online');

  const itemBase = [
    {
      codigoProduto: 'P2-1',
      descricao: 'PARAFUSO ACO INOX',
      ncm: '73181500',
      cfopOrigem: '5102',
      csosnOrigem: '102',
    },
  ];

  // Cenario A: Simples Tradicional 2026 + operacao interestadual B2C (operacaoB2B: false) -> CFOP 6108 e DEP-6 sem 000001
  const resTradB2c = await postParametrizacaoRelatorio(
    new Request('http://localhost/api/parametrizacao-relatorio', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '10.92.3.1',
      },
      body: JSON.stringify({
        format: 'de-para-txt',
        permitirSimulacaoHardcoded: true,
        payload: {
          contexto: {
            emitente: {
              nome: 'ALESSI TESTE',
              cnpj: '80815574000157',
              uf: 'PR',
              regime: 'simples',
              simplesOptanteHibrido: false,
            },
            destinatario: { uf: 'SP' },
            operacao: {
              anoReforma: 2026,
              operacaoB2B: false,
              finalidadeOperacao: 'revenda',
            },
          },
          itens: itemBase,
        },
      }),
    })
  );
  assert.equal(resTradB2c.status, 200);
  const txtTradB2c = await resTradB2c.text();
  assert.ok(txtTradB2c.includes('6108'), 'Interstate B2C (operacaoB2B=false) deve sugerir CFOP 6108 no fallback De-Para');
  assert.ok(!txtTradB2c.includes('cClassTrib 000001'), 'Simples Tradicional 2026 deve preservar DEP-6 sem 000001');

  // Cenario B: Simples Hibrido 2027 + operacao interestadual B2B (operacaoB2B: true) -> CFOP 6102 e 000001
  const resHibB2b = await postParametrizacaoRelatorio(
    new Request('http://localhost/api/parametrizacao-relatorio', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '10.92.3.2',
      },
      body: JSON.stringify({
        format: 'de-para-txt',
        permitirSimulacaoHardcoded: true,
        payload: {
          contexto: {
            emitente: {
              nome: 'ALESSI TESTE',
              cnpj: '80815574000157',
              uf: 'PR',
              regime: 'simples',
              simplesOptanteHibrido: true,
            },
            destinatario: { uf: 'SP' },
            operacao: {
              anoReforma: 2027,
              operacaoB2B: true,
              finalidadeOperacao: 'revenda',
            },
          },
          itens: itemBase,
        },
      }),
    })
  );
  assert.equal(resHibB2b.status, 200);
  const txtHibB2b = await resHibB2b.text();
  assert.ok(txtHibB2b.includes('6102'), 'Interstate B2B (operacaoB2B=true) deve sugerir CFOP 6102 no fallback De-Para');
  assert.ok(txtHibB2b.includes('000001'), 'Simples Hibrido 2027 deve enquadrar cClassTrib 000001');
});

test('P2.4: UI corrige typo em Regras e oculta barra fantasma "40% Conforme" no estado vazio de Classificar/Lote', async () => {
  const regrasSrc = await fs.readFile(join(process.cwd(), 'components/Regras.tsx'), 'utf8');
  assert.ok(!regrasSrc.includes('Dados nem frescos'), 'Typo "Dados nem frescos" deve ser removido');
  assert.ok(regrasSrc.includes('Dados desatualizados — fonte indisponível na última coleta'));

  const classificarSrc = await fs.readFile(join(process.cwd(), 'components/Classificar.tsx'), 'utf8');
  assert.ok(classificarSrc.includes('showConsolidatedTrafficLightBar={Boolean(res?.candidates?.length)}'));
  assert.ok(!classificarSrc.includes('? Math.round(res.candidates[0].coverage * 70) : 40'));

  const loteSrc = await fs.readFile(join(process.cwd(), 'components/Lote.tsx'), 'utf8');
  assert.ok(loteSrc.includes('showConsolidatedTrafficLightBar={Boolean(resumo && resumo.total > 0)}'));
  assert.ok(!loteSrc.includes(': 40,'));

  const apuracaoSrc = await fs.readFile(join(process.cwd(), 'components/ApuracaoAssistidaRfb.tsx'), 'utf8');
  assert.ok(apuracaoSrc.includes('formatarEstadoDisjuntor'));
  assert.ok(apuracaoSrc.includes('Disjuntor:'));
  assert.ok(!apuracaoSrc.includes("CB: {sv.dados?.circuitBreaker || 'CLOSED'}"));

  // Monta Classificar em estado vazio via JSDOM e confirma que .st-kpi-riskbar nao e renderizada com "40% Conforme"
  const env = montarJsdom();
  try {
    env.w.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.includes('/data/ncm.json')) {
        return new Response(
          JSON.stringify({
            meta: { gerado_em: '2026-01-01T00:00:00Z', ncm_vigente: '2026', ncm_ato: 'OK', fontes: {} },
            capitulos: [],
            posicoes: [],
            subposicoes: [],
            itens: [],
            syn: {},
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    globalThis.fetch = env.w.fetch;

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Classificar = (await import('../components/Classificar.tsx')).default;

    const host = env.w.document.getElementById('p2-root');
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Classificar, { nivel: 'gerencial' }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    assert.equal(
      host.querySelector('.st-kpi-riskbar'),
      null,
      'Estado vazio de Classificar nao deve exibir barra "40% Conforme"'
    );

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0);
  } finally {
    env.restore();
  }
});
