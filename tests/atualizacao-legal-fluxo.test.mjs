import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { POST as postAtualizar, GET as getAtualizar } from '../app/api/atualizar/route.ts';
import {
  resetAtualizarLockForTests,
  setAtualizarRunnerForTests,
} from '../lib/atualizacao-legal-server.ts';
import {
  diagnosticarRespostaAtualizacao,
  extrairAvisosParciaisStdout,
} from '../lib/atualizacao-legal.ts';
import {
  invalidarCacheDados,
  loadDataset,
  loadRfbStatus,
  notificarDadosFiscaisAtualizados,
} from '../lib/data.ts';
import { invalidarCacheMarcoLegal, loadMarcoLegal } from '../lib/marco-legal.ts';

test('ATUALIZAR-1 POST /api/atualizar bloqueia 403 quando ENABLE_UPDATE_ROUTE !== true e exige Bearer quando ativo', async () => {
  const prevEnable = process.env.ENABLE_UPDATE_ROUTE;
  const prevToken = process.env.UPDATE_TOKEN;

  try {
    process.env.ENABLE_UPDATE_ROUTE = 'false';
    const r403Desativada = await postAtualizar(
      new Request('http://localhost:3000/api/atualizar?tipo=completo', { method: 'POST' })
    );
    assert.equal(r403Desativada.status, 403);
    const jDesativada = await r403Desativada.json();
    assert.equal(jDesativada.ok, false);
    assert.equal(jDesativada.codigo, 'ROTA_DESATIVADA');

    process.env.ENABLE_UPDATE_ROUTE = 'true';
    delete process.env.UPDATE_TOKEN;
    const r500SemToken = await postAtualizar(
      new Request('http://localhost:3000/api/atualizar?tipo=completo', { method: 'POST' })
    );
    assert.equal(r500SemToken.status, 500);
    assert.equal((await r500SemToken.json()).codigo, 'TOKEN_NAO_CONFIGURADO');

    process.env.UPDATE_TOKEN = 'segredo-portela-etapa4';
    const r401 = await postAtualizar(
      new Request('http://localhost:3000/api/atualizar?tipo=fontes', { method: 'POST' })
    );
    assert.equal(r401.status, 401);
    assert.equal((await r401.json()).codigo, 'NAO_AUTORIZADO');

    const r403Token = await postAtualizar(
      new Request('http://localhost:3000/api/atualizar?tipo=fontes', {
        method: 'POST',
        headers: { Authorization: 'Bearer token-errado' },
      })
    );
    assert.equal(r403Token.status, 403);
    assert.equal((await r403Token.json()).codigo, 'TOKEN_INVALIDO');
  } finally {
    if (prevEnable !== undefined) process.env.ENABLE_UPDATE_ROUTE = prevEnable;
    else delete process.env.ENABLE_UPDATE_ROUTE;
    if (prevToken !== undefined) process.env.UPDATE_TOKEN = prevToken;
    else delete process.env.UPDATE_TOKEN;
  }
});

test('ATUALIZAR-2 Delegação para scripts/rfb-refresh.mjs, extração de avisos parciais e lock 409', async () => {
  const prevEnable = process.env.ENABLE_UPDATE_ROUTE;
  const prevToken = process.env.UPDATE_TOKEN;
  process.env.ENABLE_UPDATE_ROUTE = 'true';
  process.env.UPDATE_TOKEN = 'segredo-portela-etapa4';
  resetAtualizarLockForTests();

  const chamadas = [];
  try {
    setAtualizarRunnerForTests(async (cmd, args) => {
      chamadas.push({ cmd, args });
      return {
        code: 0,
        stdout: [
          '[1/4] Executando download oficial (scope=reforma)...',
          '  ~ aliquotas_uf_2027.json não publicado pela API (HTTP 404) (cache local preservado)',
          '✓ Snapshot publicado com sucesso!',
        ].join('\n'),
        stderr: '',
      };
    });

    const rReforma = await postAtualizar(
      new Request('http://localhost:3000/api/atualizar?tipo=reforma', {
        method: 'POST',
        headers: { Authorization: 'Bearer segredo-portela-etapa4' },
      })
    );
    assert.equal(rReforma.status, 200);
    const jReforma = await rReforma.json();
    assert.equal(jReforma.ok, true);
    assert.equal(jReforma.codigo, 'ATUALIZADO_COM_AVISOS');
    assert.equal(jReforma.avisosParciais.length, 1);
    assert.match(jReforma.avisosParciais[0], /aliquotas_uf_2027\.json/i);
    assert.ok(jReforma.snapshot && jReforma.snapshot.snapshotSha256, 'Deve retornar resumo do snapshot RFB');
    assert.deepEqual(chamadas[0].args, ['scripts/rfb-refresh.mjs', '--scope=reforma', '--force']);

    const rCompleto = await postAtualizar(
      new Request('http://localhost:3000/api/atualizar?tipo=completo', {
        method: 'POST',
        headers: { Authorization: 'Bearer segredo-portela-etapa4' },
      })
    );
    assert.equal(rCompleto.status, 200);
    assert.deepEqual(chamadas[1].args, ['scripts/rfb-refresh.mjs', '--scope=completo', '--force']);

    const rFontes = await postAtualizar(
      new Request('http://localhost:3000/api/atualizar?tipo=fontes', {
        method: 'POST',
        headers: { Authorization: 'Bearer segredo-portela-etapa4' },
      })
    );
    assert.equal(rFontes.status, 200);
    assert.deepEqual(chamadas[2].args, ['scripts/rfb-refresh.mjs', '--scope=fontes', '--force']);

    // Concorrência simultânea -> 409 ATUALIZACAO_EM_ANDAMENTO
    let liberarRunner;
    const bloqueio = new Promise((resolve) => {
      liberarRunner = resolve;
    });
    setAtualizarRunnerForTests(async () => {
      await bloqueio;
      return { code: 0, stdout: '✓ Snapshot publicado com sucesso!', stderr: '' };
    });

    const p1 = postAtualizar(
      new Request('http://localhost:3000/api/atualizar?tipo=fontes', {
        method: 'POST',
        headers: { Authorization: 'Bearer segredo-portela-etapa4' },
      })
    );
    await new Promise((r) => setTimeout(r, 15));
    const r409 = await postAtualizar(
      new Request('http://localhost:3000/api/atualizar?tipo=fontes', {
        method: 'POST',
        headers: { Authorization: 'Bearer segredo-portela-etapa4' },
      })
    );
    assert.equal(r409.status, 409);
    assert.equal((await r409.json()).codigo, 'ATUALIZACAO_EM_ANDAMENTO');
    liberarRunner();
    const r1 = await p1;
    assert.equal(r1.status, 200);

    // Falha do runner -> HTTP 502 estruturado
    setAtualizarRunnerForTests(async () => ({
      code: 1,
      stdout: 'XX Download falhou (scripts/baixar_fontes.py); abortando sem alterar public/data/.',
      stderr: 'HTTPError 503',
    }));
    const r502 = await postAtualizar(
      new Request('http://localhost:3000/api/atualizar?tipo=completo', {
        method: 'POST',
        headers: { Authorization: 'Bearer segredo-portela-etapa4' },
      })
    );
    assert.equal(r502.status, 502);
    const j502 = await r502.json();
    assert.equal(j502.ok, false);
    assert.equal(j502.codigo, 'FALHA_PIPELINE_ATUALIZACAO');
    assert.match(j502.error, /public\/data\/ foi preservado/i);

    const infoGet = await (await getAtualizar()).json();
    assert.equal(infoGet.ativo, true);
    assert.equal(infoGet.tokenConfigurado, true);
    assert.equal(infoGet.emAndamento, false);
  } finally {
    setAtualizarRunnerForTests(null);
    resetAtualizarLockForTests();
    if (prevEnable !== undefined) process.env.ENABLE_UPDATE_ROUTE = prevEnable;
    else delete process.env.ENABLE_UPDATE_ROUTE;
    if (prevToken !== undefined) process.env.UPDATE_TOKEN = prevToken;
    else delete process.env.UPDATE_TOKEN;
  }
});

test('ATUALIZAR-3 Diagnóstico UI classifica 200 parcial, 401, 403, 409 e 502 com clareza', () => {
  const avisos = extrairAvisosParciaisStdout(
    '~ aliquotas_uf_2027.json não publicado pela API (HTTP 404)\n~ aliquotas_uf_2027.json não publicado pela API (HTTP 404)'
  );
  assert.equal(avisos.length, 1, 'Avisos duplicados devem ser consolidados');

  const dParcial = diagnosticarRespostaAtualizacao(200, {
    ok: true,
    avisosParciais: avisos,
    snapshot: { snapshotSha256: 'abcdef1234567890' },
  });
  assert.equal(dParcial.nivel, 'aviso');
  assert.match(dParcial.titulo, /avisos parciais/i);

  assert.equal(diagnosticarRespostaAtualizacao(401, { ok: false, codigo: 'NAO_AUTORIZADO' }).nivel, 'erro');
  assert.equal(diagnosticarRespostaAtualizacao(403, { ok: false, codigo: 'ROTA_DESATIVADA' }).codigo, 'ROTA_DESATIVADA');
  assert.equal(diagnosticarRespostaAtualizacao(409, { ok: false, codigo: 'ATUALIZACAO_EM_ANDAMENTO' }).nivel, 'aviso');
  assert.equal(diagnosticarRespostaAtualizacao(502, { ok: false, exitCode: 1 }).nivel, 'erro');
});

test('ATUALIZAR-4 Invalidação de cache pós-atualização recarrega meta.json, rfb-status.json e marco-legal sem F5', async () => {
  const prevFetch = globalThis.fetch;
  const prevWindow = globalThis.window;
  let versaoAtual = '20261125';
  let shaAtual = 'sha-antigo-1111';
  const fetches = [];

  globalThis.fetch = async (u, init) => {
    const url = String(u);
    fetches.push({ url, cache: init?.cache });
    const baseUrl = url.split('?')[0].replace(/^\//, '');
    if (baseUrl === 'data/meta.json') {
      const raw = JSON.parse(await fs.readFile(`${process.cwd()}/public/data/meta.json`, 'utf8'));
      raw.versao = versaoAtual;
      return { ok: true, status: 200, json: async () => raw };
    }
    if (baseUrl === 'data/rfb-status.json') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          updatedAt: '2026-11-30T15:00:00Z',
          snapshotSha256: shaAtual,
          files: [],
        }),
      };
    }
    const raw = await fs.readFile(`${process.cwd()}/public/${baseUrl}`, 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(raw) };
  };

  try {
    invalidarCacheDados();
    invalidarCacheMarcoLegal();

    const ds1 = await loadDataset();
    assert.equal(ds1.meta.versao, '20261125');
    const st1 = await loadRfbStatus();
    assert.equal(st1?.snapshotSha256, 'sha-antigo-1111');
    const ml1 = await loadMarcoLegal();
    assert.ok(ml1);

    // Simula publicação nova no servidor + invalidação pós-/api/atualizar
    versaoAtual = '20261130';
    shaAtual = 'sha-novo-9999';
    invalidarCacheDados();
    invalidarCacheMarcoLegal();

    const ds2 = await loadDataset();
    assert.equal(ds2.meta.versao, '20261130');
    const st2 = await loadRfbStatus({ force: true });
    assert.equal(st2?.snapshotSha256, 'sha-novo-9999');

    const metaFetches = fetches.filter((f) => f.url.startsWith('/data/meta.json'));
    assert.equal(metaFetches.length, 2);
    assert.equal(metaFetches[0].cache, 'no-cache');
    assert.ok(
      fetches.some((f) => f.url.includes('?v=20261130')),
      'Após invalidarCacheDados(), fetches devem adotar a nova versão ?v=20261130'
    );

    const eventos = [];
    globalThis.window = { dispatchEvent: (ev) => { eventos.push(ev); return true; } };
    globalThis.CustomEvent = class MockCustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    };
    notificarDadosFiscaisAtualizados({ snapshotSha256: 'sha-novo-9999' });
    assert.equal(eventos.length, 0);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(eventos.length, 1);
    assert.equal(eventos[0].type, 'dados_fiscais_atualizados');
  } finally {
    invalidarCacheDados();
    invalidarCacheMarcoLegal();
    globalThis.fetch = prevFetch;
    globalThis.window = prevWindow;
  }

  const regrasSrc = await fs.readFile('components/Regras.tsx', 'utf8');
  const pageSrc = await fs.readFile('app/page.tsx', 'utf8');
  assert.ok(
    regrasSrc.includes('Authorization') &&
      regrasSrc.includes('invalidarCacheDados()') &&
      regrasSrc.includes('invalidarCacheMarcoLegal()') &&
      regrasSrc.includes('notificarDadosFiscaisAtualizados') &&
      regrasSrc.includes('loadRfbStatus'),
    'Regras.tsx deve enviar Authorization Bearer e invalidar caches + notificar app após atualização'
  );
  assert.ok(
    pageSrc.includes('dados_fiscais_atualizados'),
    'app/page.tsx deve ouvir dados_fiscais_atualizados para atualizar status da topbar sem F5'
  );
});
