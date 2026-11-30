import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mods } from 'ncm:libs';
import {
  fromAuditoriaEntrada,
  fromLoteCsv,
  fromParametrizacaoErp,
} from '../lib/fiscal/de-para/index.ts';
import { gerarHtmlRelatorioDePara } from '../lib/relatorio-de-para-html.ts';
import { gerarTxtRelatorioDePara } from '../lib/relatorio-de-para-txt.ts';
import {
  gerarCsvCargaErpDePara,
  gerarCsvDeParaAuditoria,
  sanitizarCelulaCsv,
} from '../lib/relatorio-de-para-csv.ts';
import { POST as postAuditoriaRelatorio } from '../app/api/auditoria-relatorio/route.ts';
import { POST as postParametrizacaoRelatorio } from '../app/api/parametrizacao-relatorio/route.ts';
import { resetRtcModeCacheForTests } from '../lib/integracoes/rfb-health.ts';
import { resetRateLimitStore } from '../lib/rate-limit.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';

globalThis.fetch = async (u) => {
  let url = String(u);
  if (url.includes('?v=')) url = url.split('?v=')[0];
  const rel = url.replace(/^\//, '');
  const t = await fs.readFile(`${process.cwd()}/public/${rel}`, 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(t) };
};

const ds = await mods.data.loadDataset();
await ds.pronto;
const marco = await loadMarcoLegal();
const reforma = await mods.data.loadReforma();
const { gerarParametrizacaoErpResumida } = mods['lote-erp'];

test('E3-1 gerarHtmlRelatorioDePara renderiza KPIs, DE->PARA, alíquotas, playbook, @media print, rascunho e escapa XSS', () => {
  const relatorioEntrada = fromAuditoriaEntrada(
    {
      itensExtraidos: [
        {
          index: 0,
          cProd: 'XSS-"01"',
          xProd: '=CMD|<script>alert("xss")</script>\'Teste\'',
          ncm: '39269090',
          ncmOriginal: '39269090',
          ncmValidoSiscomex: true,
          cfop: '2556',
          uCom: 'UN',
          qCom: 1,
          vUnCom: 1000,
          vProd: 1000,
          origemTabelaA: 1,
          crtEmitente: '3',
          tributos: { cstIcms: '60', pICMS: 12, vICMSST: 100, orig: 1 },
        },
      ],
    },
    {
      empresaRazaoSocial: 'Cliente <script>alert("emp")</script> Ltda',
      empresaCnpj: '12345678000195',
      regimeTributario: 'real',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
      marcoLegal: marco,
      reforma,
      ds,
      rastreabilidadeSnapshot: {
        mode: 'hardcoded',
        rtcMode: 'hardcoded',
        metaVersao: '20261130',
        snapshotSha256: 'sha-xss-check',
      },
    }
  );

  const html = gerarHtmlRelatorioDePara(relatorioEntrada, {
    rascunhoHardcoded: true,
  });

  assert.ok(html.includes('<!DOCTYPE html>'));
  assert.ok(html.includes('@media print') && html.includes('A4 landscape'));
  assert.ok(html.includes('RASCUNHO NÃO OFICIAL (MODO HARDCODED)'));
  assert.ok(html.includes('Consulta SEFA/PR nº 48/2026'));
  assert.ok(html.includes('Art. 299 RICMS/PR'));
  assert.ok(html.includes('39269090'));
  assert.ok(html.includes('sha-xss-check'));
  assert.equal(html.includes('<script>alert("xss")</script>'), false);
  assert.equal(html.includes('<script>alert("emp")</script>'), false);
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.ok(html.includes('&#39;Teste&#39;'));
});

test('E3-2 TXT + CSV Auditoria + CSV Carga ERP com UTF-8 BOM, ;, anti-Formula Injection e DEP-6', () => {
  const linhaPendente = gerarParametrizacaoErpResumida(
    {
      codigo: 'CAM-1',
      descricao: '=CMD|" /C calc"!A0 Camiseta',
      ncm: '61091000',
      confiancaNcmPct: 92,
      origemNcm: 'MOTOR',
    },
    { regimeSaida: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', finalidadeSaida: 'revenda', anoCalendario: 2026 },
    ds
  );

  const relLote = fromLoteCsv([linhaPendente], {
    empresaRazaoSocial: 'Portela Comércio',
    regimeSaida: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
    ds,
    rastreabilidadeSnapshot: { mode: 'snapshot', rtcMode: 'snapshot', snapshotSha256: 'sha-csv-e3' },
  });

  const txt = gerarTxtRelatorioDePara(relLote, { rascunhoHardcoded: true });
  assert.ok(txt.includes('RASCUNHO NÃO OFICIAL'));
  assert.ok(txt.includes('[RESUMO DE KPIS]'));
  assert.ok(txt.includes('[ALÍQUOTAS VIGENTES]'));
  assert.ok(txt.includes('[PLAYBOOK: COMO CHEGAR À CONFORMIDADE FISCAL]'));

  assert.equal(sanitizarCelulaCsv('=1+1'), "'=1+1");
  assert.equal(sanitizarCelulaCsv('+SUM(A1:A2)'), "'+SUM(A1:A2)");

  const csvAud = gerarCsvDeParaAuditoria(relLote);
  assert.ok(csvAud.startsWith('\uFEFF'), 'CSV Auditoria deve ter UTF-8 BOM');
  assert.ok(csvAud.includes('CODIGO;DESCRICAO;TRILHA;SEVERIDADE;NCM_DE;NCM_PARA'));
  assert.ok(csvAud.includes("'=CMD"));
  assert.ok(csvAud.includes(';A_CONFIRMAR;'), 'DEP-6 preservado em CCLASSTRIB_PARA');
  assert.ok(csvAud.includes('PLANO_CONFORMIDADE'));

  const csvCarga = gerarCsvCargaErpDePara(relLote);
  assert.ok(csvCarga.startsWith('\uFEFF'), 'CSV Carga ERP deve ter UTF-8 BOM');
  assert.ok(csvCarga.includes('CODIGO;DESCRICAO;NCM_PARA;CEST_PARA'));
  assert.ok(csvCarga.includes(';A_CONFIRMAR;'));
  assert.ok(csvCarga.includes("'=CMD"));
  assert.equal(csvCarga.includes('PLANO_CONFORMIDADE'), false, 'CSV Carga ERP não deve trazer prosa/playbook');
});

test('E3-3 POST /api/auditoria-relatorio De-Para (400, 503 hardcoded, 200 rascunho em HTML/TXT/CSV + CSP/nosniff)', async () => {
  const prevDir = process.env.RFB_DATA_DIR;
  const prevProbe = process.env.RTC_LIVE_PROBE;
  delete process.env.RTC_LIVE_PROBE;
  resetRateLimitStore();
  resetRtcModeCacheForTests();

  const dirVazio = await mkdtemp(join(tmpdir(), 'e3-aud-'));

  try {
    // 1) Payload inválido sem itens em formato De-Para -> 400
    const r400 = await postAuditoriaRelatorio(
      new Request('http://localhost:3000/api/auditoria-relatorio?format=de-para-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itens: [] }),
      })
    );
    assert.equal(r400.status, 400);

    // 2) Modo hardcoded -> 503 RTC_HARDCODED_BLOQUEADO
    process.env.RFB_DATA_DIR = dirVazio;
    resetRtcModeCacheForTests();

    const bodyBase = {
      itens: [
        {
          cProd: 'PROD-1',
          xProd: 'Refrigerante <script>alert(1)</script>',
          ncm: '22021000',
          cfopEntrada: '1403',
          cstIcmsEntrada: '60',
        },
      ],
      empresaAtiva: { razaoSocial: 'Portela Entrada SA', cnpj: '12345678000195', uf: 'PR', regime: 'real' },
    };

    const r503 = await postAuditoriaRelatorio(
      new Request('http://localhost:3000/api/auditoria-relatorio?format=de-para-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyBase),
      })
    );
    assert.equal(r503.status, 503);
    assert.equal((await r503.json()).codigo, 'RTC_HARDCODED_BLOQUEADO');

    // 3) Geração com permitirSimulacaoHardcoded: true em de-para-html, de-para-txt e de-para-csv
    const rHtml = await postAuditoriaRelatorio(
      new Request('http://localhost:3000/api/auditoria-relatorio?format=de-para-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...bodyBase, permitirSimulacaoHardcoded: true }),
      })
    );
    assert.equal(rHtml.status, 200);
    assert.ok(rHtml.headers.get('Content-Security-Policy')?.includes("default-src 'none'"));
    assert.equal(rHtml.headers.get('X-Content-Type-Options'), 'nosniff');
    const html = await rHtml.text();
    assert.ok(html.includes('RASCUNHO NÃO OFICIAL'));
    assert.equal(html.includes('<script>alert(1)</script>'), false);

    const rTxt = await postAuditoriaRelatorio(
      new Request('http://localhost:3000/api/auditoria-relatorio?format=de-para-txt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...bodyBase, permitirSimulacaoHardcoded: true }),
      })
    );
    assert.equal(rTxt.status, 200);
    assert.equal(rTxt.headers.get('X-Content-Type-Options'), 'nosniff');
    const txt = await rTxt.text();
    assert.ok(txt.includes('RASCUNHO NÃO OFICIAL') && txt.includes('PROD-1'));

    const rCsv = await postAuditoriaRelatorio(
      new Request('http://localhost:3000/api/auditoria-relatorio?format=de-para-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...bodyBase, permitirSimulacaoHardcoded: true }),
      })
    );
    assert.equal(rCsv.status, 200);
    assert.ok(rCsv.headers.get('Content-Type')?.includes('text/csv'));
    assert.equal(rCsv.headers.get('X-Content-Type-Options'), 'nosniff');
    const csvBytes = new Uint8Array(await rCsv.arrayBuffer());
    assert.deepEqual(Array.from(csvBytes.slice(0, 3)), [0xef, 0xbb, 0xbf], 'Response CSV deve enviar BOM UTF-8 na camada binária');
    const csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvBytes);
    assert.ok(csv.startsWith('\uFEFF') && csv.includes('PROD-1'));
  } finally {
    if (prevDir !== undefined) process.env.RFB_DATA_DIR = prevDir;
    else delete process.env.RFB_DATA_DIR;
    if (prevProbe !== undefined) process.env.RTC_LIVE_PROBE = prevProbe;
    else delete process.env.RTC_LIVE_PROBE;
    resetRtcModeCacheForTests();
    resetRateLimitStore();
    await rm(dirVazio, { recursive: true, force: true });
  }
});

test('E3-4 POST /api/parametrizacao-relatorio De-Para (400, 503, SAIDA_ERP, LOTE_CADASTRO e legado)', async () => {
  const prevDir = process.env.RFB_DATA_DIR;
  const prevProbe = process.env.RTC_LIVE_PROBE;
  delete process.env.RTC_LIVE_PROBE;
  resetRateLimitStore();
  resetRtcModeCacheForTests();

  const dirVazio = await mkdtemp(join(tmpdir(), 'e3-param-'));

  try {
    const r400 = await postParametrizacaoRelatorio(
      new Request('http://localhost:3000/api/parametrizacao-relatorio?format=de-para-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: { contexto: {}, itens: [] } }),
      })
    );
    assert.equal(r400.status, 400);

    process.env.RFB_DATA_DIR = dirVazio;
    resetRtcModeCacheForTests();

    const payloadSaida = {
      contexto: {
        emitente: { nome: 'Portela Saída', uf: 'PR', regime: 'presumido', crt: '3' },
        destinatario: { uf: 'PR' },
        operacao: { anoReforma: 2026 },
      },
      itens: [
        {
          cProd: 'CERV-1',
          xProd: 'Cerveja lata 350ml',
          ncm: '22030000',
          cest: '0302100',
          cfop: '5405',
          cstIcms: '60',
          cClassTrib: '000001',
          cstIbsCbs: '000',
        },
      ],
    };

    const r503 = await postParametrizacaoRelatorio(
      new Request('http://localhost:3000/api/parametrizacao-relatorio?format=de-para-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: payloadSaida, format: 'de-para-html' }),
      })
    );
    assert.equal(r503.status, 503);
    assert.equal((await r503.json()).codigo, 'RTC_HARDCODED_BLOQUEADO');

    // SAIDA_ERP em de-para-html, de-para-txt, de-para-csv e carga-erp-csv
    for (const fmt of ['de-para-html', 'de-para-txt', 'de-para-csv', 'carga-erp-csv']) {
      const rOk = await postParametrizacaoRelatorio(
        new Request('http://localhost:3000/api/parametrizacao-relatorio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            payload: payloadSaida,
            format: fmt,
            trilha: 'SAIDA_ERP',
            asAttachment: true,
            permitirSimulacaoHardcoded: true,
          }),
        })
      );
      assert.equal(rOk.status, 200, `Formato ${fmt} deve retornar 200`);
      assert.equal(rOk.headers.get('X-Content-Type-Options'), 'nosniff');
      const bodyTxt = await rOk.text();
      assert.ok(bodyTxt.includes('CERV-1'));
      if (fmt === 'de-para-html') {
        assert.ok(rOk.headers.get('Content-Security-Policy')?.includes("default-src 'none'"));
        assert.ok(bodyTxt.includes('##FECOP2.00##'));
      }
    }

    // LOTE_CADASTRO via payload/linhasLote
    const linhaLote = gerarParametrizacaoErpResumida(
      { codigo: 'CAM-99', descricao: 'Camiseta básica', ncm: '61091000', confiancaNcmPct: 90, origemNcm: 'MOTOR' },
      { regimeSaida: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', finalidadeSaida: 'revenda', anoCalendario: 2026 },
      ds
    );
    const rLote = await postParametrizacaoRelatorio(
      new Request('http://localhost:3000/api/parametrizacao-relatorio?format=carga-erp-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload: { contexto: payloadSaida.contexto, itens: [{ cProd: 'CAM-99', xProd: 'Camiseta básica', ncm: '61091000' }] },
          trilha: 'LOTE_CADASTRO',
          linhasLote: [linhaLote],
          asAttachment: true,
          permitirSimulacaoHardcoded: true,
        }),
      })
    );
    assert.equal(rLote.status, 200);
    const csvLote = await rLote.text();
    assert.ok(csvLote.includes('CAM-99') && csvLote.includes(';A_CONFIRMAR;'));

    // Retrocompatibilidade formato legado html/txt
    const rLegado = await postParametrizacaoRelatorio(
      new Request('http://localhost:3000/api/parametrizacao-relatorio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload: payloadSaida,
          mode: 'resumido',
          format: 'txt',
          asAttachment: false,
          permitirSimulacaoHardcoded: true,
        }),
      })
    );
    assert.equal(rLegado.status, 200);
    const jLegado = await rLegado.json();
    assert.equal(jLegado.success, true);
    assert.equal(jLegado.format, 'txt');
  } finally {
    if (prevDir !== undefined) process.env.RFB_DATA_DIR = prevDir;
    else delete process.env.RFB_DATA_DIR;
    if (prevProbe !== undefined) process.env.RTC_LIVE_PROBE = prevProbe;
    else delete process.env.RTC_LIVE_PROBE;
    resetRtcModeCacheForTests();
    resetRateLimitStore();
    await rm(dirVazio, { recursive: true, force: true });
  }
});

test('E3-5 Fronteira e Isomorfismo estrito nos 3 geradores De-Para (DEP-1)', async () => {
  const geradores = [
    'lib/relatorio-de-para-html.ts',
    'lib/relatorio-de-para-txt.ts',
    'lib/relatorio-de-para-csv.ts',
  ];
  for (const g of geradores) {
    const src = await fs.readFile(g, 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src), `${g} não pode importar módulos node:*`);
    assert.ok(!/from\s+['"](?:@\/)?(?:components|app)\//.test(src), `${g} viola DEP-1`);
  }
});
