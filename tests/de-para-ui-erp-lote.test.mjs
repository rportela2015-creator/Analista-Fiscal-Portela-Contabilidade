import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { mods } from 'ncm:libs';
import {
  fromLoteCsv,
  fromParametrizacaoErp,
} from '../lib/fiscal/de-para/index.ts';
import { POST as postParametrizacaoRelatorio } from '../app/api/parametrizacao-relatorio/route.ts';
import { resetRateLimitStore } from '../lib/rate-limit.ts';
import { resetRtcModeCacheForTests } from '../lib/integracoes/rfb-health.ts';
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
const { gerarParametrizacaoErpResumida, exportarLoteErpCSV, construirPayloadRelatorioErpLote } =
  mods['lote-erp'];

const actWarningsE5 = [];

function montarAmbienteJsdom(html = '<!doctype html><html><body><div id="e5-root"></div></body></html>') {
  const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true });
  const w = dom.window;
  const g = globalThis;
  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  for (const k of [
    'HTMLElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'Event',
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
      actWarningsE5.push(msg);
    }
    prev.consoleError(...args);
  };

  return {
    w,
    restaurar: () => {
      console.error = prev.consoleError;
      g.window = prev.window;
      g.document = prev.document;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    },
  };
}

test('E5-1 Parametrizar (SAIDA_ERP): fromParametrizacaoErp, 503 + 4 formatos e Aplicar Parametrização Corrigida sem mutar entrada XML nem violar DEP-6', async () => {
  const env = montarAmbienteJsdom();
  const prevDir = process.env.RFB_DATA_DIR;
  const prevProbe = process.env.RTC_LIVE_PROBE;
  delete process.env.RTC_LIVE_PROBE;
  resetRateLimitStore();
  resetRtcModeCacheForTests();
  const dirVazio = await mkdtemp(join(tmpdir(), 'e5-erp-'));

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const PainelDeParaFiscal = (await import('../components/relatorios/PainelDeParaFiscal.tsx')).default;
    const { aplicarParametrizacaoDeParaNoItem } = await import('../components/Parametrizar.tsx');

    let itensEstado = [
      {
        codigoProduto: 'ERP-XML-01',
        descricao: 'Caixa plástica industrial saneada',
        ncm: '22021000',
        cfopOrigem: '5102',
        cfopEntradaSugerido: '1102',
        cfopSaidaSugerido: '5102',
        cstIcmsOrigem: '00',
        cest: '',
        cstIbsCbsSugerido: '000',
        cClassTribSugerido: '000001',
        reducaoIbsCbsPct: 0,
        origem: 'NF-e XML',
        itemAuditado: {
          nItem: 1,
          cProd: 'ERP-XML-01',
          xProd: 'Caixa plástica industrial saneada',
          ncm: '39269090',
          ncmEscrituradoEntrada: '22021000',
          origTabelaA: 0,
          emitCrt: '3',
          ufOrigem: 'SP',
          ufDestino: 'PR',
          dhEmi: '2026-06-01T10:00:00-03:00',
          cfopEntrada: '2102',
          cstOuCsosnEntrada: '00',
          saneamentoNcm: {
            ncmSaneadoSaida: '39269090',
            overrideAtivo: true,
            justificativaPericial: 'Correção de NCM de saída preservando entrada EFD.',
            orientacaoOperacional: 'Manter 22021000 na entrada.',
          },
          tributacaoReforma: {
            cstIbsCbs: '000',
            cClassTrib: '000001',
            enquadramentoPendente: false,
            requerConferenciaAnexoIX: false,
          },
        },
      },
      {
        codigoProduto: 'ERP-DEP6-02',
        descricao: 'Trator agrícola pesado — Anexo IX pendente',
        ncm: '87019490',
        cfopOrigem: '5102',
        cfopEntradaSugerido: '1102',
        cfopSaidaSugerido: '5102',
        cstIcmsOrigem: '00',
        cest: '',
        cstIbsCbsSugerido: '',
        cClassTribSugerido: '',
        reducaoIbsCbsPct: 0,
        origem: 'NF-e XML',
        itemAuditado: {
          nItem: 2,
          cProd: 'ERP-DEP6-02',
          xProd: 'Trator agrícola pesado — Anexo IX pendente',
          ncm: '87019490',
          ncmEscrituradoEntrada: '87019490',
          origTabelaA: 0,
          emitCrt: '3',
          ufOrigem: 'PR',
          ufDestino: 'PR',
          dhEmi: '2026-06-01T10:00:00-03:00',
          cfopEntrada: '1102',
          cstOuCsosnEntrada: '00',
          tributacaoReforma: {
            cstIbsCbs: '',
            cClassTrib: '',
            enquadramentoPendente: true,
            requerConferenciaAnexoIX: true,
          },
        },
      },
    ];

    const relatorioErp = fromParametrizacaoErp(itensEstado, {
      empresaRazaoSocial: 'Portela Indústria PR Ltda',
      empresaCnpj: '12345678000195',
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
      marcoLegal: marco,
      reforma,
      ds,
    });

    assert.equal(relatorioErp.trilha, 'SAIDA_ERP');
    assert.equal(relatorioErp.itens[0].ncmRecomendado, '39269090');
    assert.equal(
      relatorioErp.itens[1].aliquotasVigentes.reformaTributaria.cClassTrib,
      '',
      'DEP-6: cClassTrib pendente deve permanecer vazio'
    );
    assert.equal(
      relatorioErp.itens[1].aliquotasVigentes.reformaTributaria.enquadramentoPendente,
      true
    );

    // Testar HTTP 503 e exportação dos 4 formatos na rota /api/parametrizacao-relatorio
    process.env.RFB_DATA_DIR = dirVazio;
    resetRtcModeCacheForTests();

    const payloadBase = {
      contexto: {
        emitente: { nome: 'Portela Indústria PR Ltda', cnpj: '12345678000195', uf: 'PR', regime: 'presumido', crt: '3' },
        destinatario: { uf: 'PR' },
        operacao: { tipo: 'interna', finalidade: 'comercializacao', modelo: '55', anoReforma: 2026 },
      },
      itens: itensEstado.map((it) => ({
        cProd: it.codigoProduto,
        xProd: it.descricao,
        ncm: it.ncm,
        cfop: it.cfopSaidaSugerido,
        cstIcms: it.cstIcmsOrigem,
        cstIbsCbs: it.cstIbsCbsSugerido,
        cClassTrib: it.cClassTribSugerido,
      })),
    };

    const r503 = await postParametrizacaoRelatorio(
      new Request('http://localhost/api/parametrizacao-relatorio?format=de-para-html', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.10.5.1' },
        body: JSON.stringify({
          payload: payloadBase,
          mode: 'detalhado',
          format: 'de-para-html',
          trilha: 'SAIDA_ERP',
          relatorioDePara: relatorioErp,
          permitirSimulacaoHardcoded: false,
        }),
      })
    );
    assert.equal(r503.status, 503);
    assert.equal((await r503.json()).codigo, 'RTC_HARDCODED_BLOQUEADO');

    for (const [idx, fmt] of ['de-para-html', 'de-para-txt', 'de-para-csv', 'carga-erp-csv'].entries()) {
      const res = await postParametrizacaoRelatorio(
        new Request(`http://localhost/api/parametrizacao-relatorio?format=${fmt}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.10.5.${idx + 2}` },
          body: JSON.stringify({
            payload: payloadBase,
            mode: 'detalhado',
            format: fmt,
            trilha: 'SAIDA_ERP',
            relatorioDePara: relatorioErp,
            asAttachment: true,
            permitirSimulacaoHardcoded: true,
          }),
        })
      );
      assert.equal(res.status, 200, `Formato ${fmt} deve retornar HTTP 200 em rascunho explícito`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      const bytes = new Uint8Array(await res.arrayBuffer());
      const texto = new TextDecoder('utf-8').decode(bytes);
      assert.ok(texto.includes('39269090'));
      if (fmt === 'de-para-csv' || fmt === 'carga-erp-csv') {
        assert.deepEqual(Array.from(bytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
        assert.ok(
          texto.includes('ANEXO_IX_PENDENTE') || texto.includes('A_CONFIRMAR'),
          `DEP-6 deve aparecer como pendente em ${fmt}`
        );
      } else if (fmt === 'de-para-html') {
        assert.ok(res.headers.get('content-security-policy')?.includes("default-src 'none'"));
        assert.ok(texto.includes('RASCUNHO NÃO OFICIAL'));
      }
    }

    // Renderizar PainelDeParaFiscal com ação "Aplicar Parametrização Corrigida"
    const host = env.w.document.getElementById('e5-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(PainelDeParaFiscal, {
          relatorio: relatorioErp,
          titulo: 'Painel De-Para de Conformidade — Parametrização ERP (Saída)',
          labelAcaoItem: 'Aplicar Parametrização Corrigida',
          onAcaoItem: (itemDp) => {
            const idx = itensEstado.findIndex((i) => i.codigoProduto === itemDp.codigoProduto);
            if (idx >= 0) {
              itensEstado[idx] = aplicarParametrizacaoDeParaNoItem(itensEstado[idx], itemDp);
            }
          },
        })
      );
    });

    // Filtro padrão PENDENTES exibe ERP-DEP6-02; ERP-XML-01 (39269090) agora consta no Anexo IX oficial (CONFORME)
    const botoesPendentes = Array.from(host.querySelectorAll('button')).filter((b) =>
      b.textContent.includes('Aplicar Parametrização Corrigida')
    );
    assert.equal(botoesPendentes.length, 1, 'Sob filtro PENDENTES apenas ERP-DEP6-02 pendente deve aparecer inicialmente');

    const botaoTodos = Array.from(host.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes('Todos')
    );
    assert.ok(botaoTodos, 'Deve existir aba de filtro Todos no PainelDeParaFiscal');
    await act(async () => {
      botaoTodos.click();
    });

    const botoesAplicar = Array.from(host.querySelectorAll('button')).filter((b) =>
      b.textContent.includes('Aplicar Parametrização Corrigida')
    );
    assert.equal(botoesAplicar.length, 2, 'Na aba Todos deve renderizar botão Aplicar Parametrização Corrigida para ambos os itens');

    await act(async () => {
      botoesAplicar[0].click();
      botoesAplicar[1].click();
    });

    // Item 1 atualizou NCM de saída (PARA) sem alterar ncmEscrituradoEntrada!
    assert.equal(itensEstado[0].ncm, '39269090', 'NCM de saída deve ser atualizado para 39269090');
    assert.equal(
      itensEstado[0].itemAuditado.ncmEscrituradoEntrada,
      '22021000',
      'ncmEscrituradoEntrada NÃO pode ser sobrescrito ao aplicar parametrização'
    );
    // Item 2 (DEP-6) mantém cClassTribSugerido vazio
    assert.equal(
      itensEstado[1].cClassTribSugerido,
      '',
      'DEP-6: Aplicar Parametrização Corrigida não pode preencher 000001 silenciosamente'
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    if (prevDir !== undefined) process.env.RFB_DATA_DIR = prevDir;
    else delete process.env.RFB_DATA_DIR;
    if (prevProbe !== undefined) process.env.RTC_LIVE_PROBE = prevProbe;
    else delete process.env.RTC_LIVE_PROBE;
    resetRateLimitStore();
    resetRtcModeCacheForTests();
    await rm(dirVazio, { recursive: true, force: true });
    env.restaurar();
  }
});

test('E5-2 Lote (LOTE_CADASTRO, 650 itens): paginação 50/pág, PENDENTES inicial, CSV De-Para vs Carga ERP, DEP-6 e zero regressão em Lote', async () => {
  const env = montarAmbienteJsdom();
  resetRateLimitStore();
  resetRtcModeCacheForTests();

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const PainelDeParaFiscal = (await import('../components/relatorios/PainelDeParaFiscal.tsx')).default;

    const contextoLote = {
      regimeSaida: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      finalidadeSaida: 'revenda',
      anoCalendario: 2026,
    };

    const linhas650 = [];
    for (let i = 1; i <= 650; i++) {
      // Mistura realista: baixa aderência NCM (ALERTA), Anexo IX/DEP-6 (pendente), fora das tabelas PR (PENDENCIA_COBERTURA) e CONFORME
      const ehDep6 = i % 10 === 0;
      const ehBaixaConf = i % 5 === 0 && !ehDep6;
      const ehConforme = i > 600;
      const ncm = ehDep6
        ? '87019490'
        : ehConforme
        ? '22030000'
        : ehBaixaConf
        ? '84713012'
        : '39269090';
      const linha = gerarParametrizacaoErpResumida(
        {
          codigo: `SKU-${String(i).padStart(4, '0')}`,
          descricao: ehDep6
            ? `Trator agrícola modelo ${i}`
            : ehConforme
            ? `Cerveja pilsen lata ${i}`
            : `Produto lote industrial ${i}`,
          ncm,
          confiancaNcmPct: ehBaixaConf ? 72 : 95,
          origemNcm: 'MOTOR',
        },
        contextoLote,
        ds,
        reforma
      );
      linha.id = i;
      if (ehDep6) {
        linha.cClassTrib = '';
        linha.enquadramentoPendente = true;
        linha.requerConferenciaAnexoIX = true;
      }
      linhas650.push(linha);
    }

    const relatorioLote = fromLoteCsv(linhas650, {
      ...contextoLote,
      empresaRazaoSocial: 'Comércio Lote PR Ltda',
      empresaCnpj: '12345678000195',
      ds,
      reforma,
    });

    assert.equal(relatorioLote.trilha, 'LOTE_CADASTRO');
    assert.equal(relatorioLote.resumoKpis.totalItens, 650);
    const dep6Item = relatorioLote.itens.find((it) => it.codigoProduto === 'SKU-0010');
    assert.ok(dep6Item, 'SKU-0010 deve estar presente');
    assert.equal(dep6Item.aliquotasVigentes.reformaTributaria.enquadramentoPendente, true);
    assert.equal(dep6Item.aliquotasVigentes.reformaTributaria.cClassTrib, '');

    // Montar PainelDeParaFiscal com 650 itens em JSDOM (paginação 50 + filtroInicial PENDENTES)
    const host = env.w.document.getElementById('e5-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(PainelDeParaFiscal, {
          relatorio: relatorioLote,
          titulo: 'Painel De-Para de Conformidade — Auditoria em Lote (CSV)',
          itensPorPagina: 50,
          filtroInicial: 'PENDENTES',
          labelAcaoItem: 'Revisar / Aplicar Item',
          onExportar: async () => {},
          onAcaoItem: () => {},
        })
      );
    });

    let cards = host.querySelectorAll('[data-testid="de-para-item"]');
    assert.equal(cards.length, 50, 'Lote com 650 itens deve renderizar 50 cards na página 1 sem travar DOM');

    // Confirmar distinção inequívoca de rótulos dos botões de exportação
    const txtPainel = host.textContent;
    assert.ok(txtPainel.includes('Relatório De-Para (HTML/PDF)'));
    assert.ok(txtPainel.includes('CSV De-Para (Auditoria)'));
    assert.ok(txtPainel.includes('CSV Carga ERP'));

    // Avançar para página 2 -> mais 50 itens
    const btnProxima = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Próxima')
    );
    assert.ok(btnProxima);
    await act(async () => {
      btnProxima.click();
    });
    cards = host.querySelectorAll('[data-testid="de-para-item"]');
    assert.equal(cards.length, 50, 'Página 2 do lote também deve paginar em 50 itens');
    assert.ok(host.textContent.includes('Página 2 de'));

    await act(async () => {
      root.unmount();
    });

    // Exportar via POST /api/parametrizacao-relatorio (trilha LOTE_CADASTRO)
    const payloadLote = construirPayloadRelatorioErpLote(linhas650, contextoLote, null);
    const resAud = await postParametrizacaoRelatorio(
      new Request('http://localhost/api/parametrizacao-relatorio?format=de-para-csv', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.10.5.10' },
        body: JSON.stringify({
          payload: payloadLote,
          mode: 'resumido',
          format: 'de-para-csv',
          trilha: 'LOTE_CADASTRO',
          linhasLote: linhas650,
          relatorioDePara: relatorioLote,
          asAttachment: true,
          permitirSimulacaoHardcoded: true,
        }),
      })
    );
    assert.equal(resAud.status, 200);
    const csvAudBytes = new Uint8Array(await resAud.arrayBuffer());
    assert.deepEqual(Array.from(csvAudBytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
    const csvAud = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvAudBytes);
    assert.ok(csvAud.includes('NCM_DE;NCM_PARA') && csvAud.includes('PLANO_CONFORMIDADE'));
    assert.ok(csvAud.includes('ANEXO_IX_PENDENTE'));

    const resCarga = await postParametrizacaoRelatorio(
      new Request('http://localhost/api/parametrizacao-relatorio?format=carga-erp-csv', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.10.5.11' },
        body: JSON.stringify({
          payload: payloadLote,
          mode: 'resumido',
          format: 'carga-erp-csv',
          trilha: 'LOTE_CADASTRO',
          linhasLote: linhas650,
          relatorioDePara: relatorioLote,
          asAttachment: true,
          permitirSimulacaoHardcoded: true,
        }),
      })
    );
    assert.equal(resCarga.status, 200);
    const csvCargaBytes = new Uint8Array(await resCarga.arrayBuffer());
    assert.deepEqual(Array.from(csvCargaBytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
    const csvCarga = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvCargaBytes);
    assert.ok(csvCarga.startsWith('\uFEFFCODIGO;DESCRICAO;NCM_PARA;'));
    assert.ok(!csvCarga.includes('PLANO_CONFORMIDADE'), 'CSV Carga ERP mantém layout operacional limpo');

    // Retrocompatibilidade do CSV legado de lote (lib/lote-erp.ts)
    const csvLegado = exportarLoteErpCSV(linhas650);
    assert.ok(csvLegado.startsWith('\uFEFF'));
    assert.equal(csvLegado.trim().split('\n').length, 651, 'CSV legado deve manter cabeçalho + 650 linhas');
  } finally {
    resetRateLimitStore();
    resetRtcModeCacheForTests();
    env.restaurar();
  }
});

test('E5-3 hookcheck, wiring de Parametrizar e Lote, marcador parseCsv, DEP-1 e 0 warnings act(...)', () => {
  for (const arquivo of [
    'components/Parametrizar.tsx',
    'components/Lote.tsx',
    'components/relatorios/PainelDeParaFiscal.tsx',
  ]) {
    assert.ok(existsSync(arquivo), `${arquivo} deve existir`);
  }

  const hc = spawnSync(process.execPath, ['scripts/hookcheck.mjs', 'components'], {
    encoding: 'utf8',
  });
  assert.equal(hc.status, 0, `hookcheck components falhou: ${hc.stdout} ${hc.stderr}`);

  const paramSrc = readFileSync('components/Parametrizar.tsx', 'utf8');
  assert.ok(paramSrc.includes('fromParametrizacaoErp'));
  assert.ok(paramSrc.includes('PainelDeParaFiscal'));
  assert.ok(paramSrc.includes('Aplicar Parametrização Corrigida'));
  assert.ok(paramSrc.includes('RTC_HARDCODED_BLOQUEADO'));

  const loteSrc = readFileSync('components/Lote.tsx', 'utf8');
  assert.ok(loteSrc.includes('fromLoteCsv'));
  assert.ok(loteSrc.includes('PainelDeParaFiscal'));
  assert.ok(loteSrc.includes('itensPorPagina={50}'));
  assert.ok(loteSrc.includes('filtroInicial="PENDENTES"'));
  assert.ok(loteSrc.includes('Baixar CSV Resumido para ERP'));
  const idxParse = loteSrc.indexOf('function parseCsv');
  const idxEsc = loteSrc.indexOf('const esc =');
  assert.ok(idxParse > 0 && idxEsc > idxParse, 'Marcadores de parseCsv para scripts/test.mjs preservados');

  const verificarDep1 = (dir) => {
    for (const ent of readdirSync(dir)) {
      const full = join(dir, ent);
      if (statSync(full).isDirectory()) verificarDep1(full);
      else if (/\.(ts|tsx)$/.test(ent)) {
        const src = readFileSync(full, 'utf8');
        assert.ok(!/['"](@\/|\.\.\/)+components\//.test(src), `DEP-1 violado em ${full}`);
      }
    }
  };
  verificarDep1('lib');

  assert.equal(
    actWarningsE5.length,
    0,
    `Esperado 0 warnings act(...), recebidos: ${actWarningsE5.join(' | ')}`
  );
});
