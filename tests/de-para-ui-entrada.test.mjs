import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { mods } from 'ncm:libs';
import {
  consolidarRelatorioDePara,
  construirItemDePara,
  fromAuditoriaEntrada,
} from '../lib/fiscal/de-para/index.ts';
import {
  construirNotaFiscalAuditadaSessao,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';
import { aplicarSaneamentoNcmNoItem } from '../lib/fiscal/saneamento-ncm.ts';
import { POST as postAuditoriaRelatorio } from '../app/api/auditoria-relatorio/route.ts';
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

const actWarningsE4 = [];

test('E4-1 PainelDeParaFiscal renderiza em DOM real (JSDOM) com KPIs, paginação, expansão, FECOP, SEFA/PR 48/2026 e bloqueio HTTP 503', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="e4-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const prevEnv = {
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
      actWarningsE4.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const PainelDeParaFiscal = (await import('../components/relatorios/PainelDeParaFiscal.tsx')).default;

    const itemBloqueante = {
      ...construirItemDePara({
        id: 'ENTRADA_XML-1-P-BLOQ-01',
        trilha: 'ENTRADA_XML',
        codigoProduto: 'P-BLOQ-01',
        descricaoProduto: 'Bebida Isotônica Lata 350ml',
        ncmEscrituradoEntrada: '22021000',
        ncmAtual: '22021000',
        ncmRecomendado: '22029900',
        ncmValidoSiscomex: true,
        regimeTributario: 'real',
        ufOrigem: 'SP',
        ufDestino: 'PR',
        dataFatoGerador: '2026-06-01',
        anoCalendario: 2026,
        cfopAtual: '1102',
        cfopRecomendado: '1403',
        cstOuCsosnAtual: '00',
        cestAtual: '',
        marcoLegal: marco,
        reforma,
      }),
      severidade: 'BLOQUEANTE',
      ocorrencias: [
        {
          codigo: 'ST_PENDENTE_ENTRADA',
          severidade: 'BLOQUEANTE',
          titulo: 'ICMS-ST / FECOP PR não destacado na entrada',
          detalhe: 'Item sujeito a substituição tributária e adicional FECOP 2% no PR.',
          baseLegal: 'Art. 299 RICMS/PR + Lei PR 18.573/2015',
          impactoEstimado: 'R$ 42,00 de complemento FECOP/ST',
        },
      ],
      playbookConformidade: [
        { ordem: 1, responsavel: 'FISCAL', acao: 'Conferir guia complementar e escrituração', codigoAjusteEfd: 'PR020216' },
        { ordem: 2, responsavel: 'ERP', acao: 'Parametrizar marcação ##FECOP## no cadastro de produto' },
        { ordem: 3, responsavel: 'FORNECEDOR', acao: 'Solicitar carta de correção/ajuste em futuras remessas' },
        { ordem: 4, responsavel: 'CONTABIL', acao: 'Conciliar crédito/custo no inventário CPC 16' },
      ],
    };
    itemBloqueante.aliquotasVigentes.icmsInternoBasePrPct = 19.5;
    itemBloqueante.aliquotasVigentes.fecopPct = 2;
    itemBloqueante.aliquotasVigentes.icmsTotalPrPct = 21.5;
    itemBloqueante.aliquotasVigentes.marcacaoFecopErp = '##FECOP##';
    itemBloqueante.aliquotasVigentes.consultaSefaPr48_2026Aplicavel = true;

    const itensLista = [itemBloqueante];
    for (let i = 2; i <= 53; i++) {
      itensLista.push({
        ...construirItemDePara({
          id: `ENTRADA_XML-${i}-P-PEND-${i}`,
          trilha: 'ENTRADA_XML',
          codigoProduto: `P-PEND-${String(i).padStart(2, '0')}`,
          descricaoProduto: `Item Pendente ${i}`,
          ncmEscrituradoEntrada: '39269090',
          ncmAtual: '39269090',
          ncmRecomendado: '39269090',
          ncmValidoSiscomex: true,
          regimeTributario: 'real',
          ufOrigem: 'PR',
          ufDestino: 'PR',
          dataFatoGerador: '2026-06-01',
          anoCalendario: 2026,
          cfopAtual: '1102',
          cstOuCsosnAtual: '00',
          marcoLegal: marco,
          reforma,
        }),
        severidade: i % 2 === 0 ? 'ALERTA' : 'PENDENCIA_COBERTURA',
      });
    }
    for (let i = 54; i <= 55; i++) {
      itensLista.push({
        ...construirItemDePara({
          id: `ENTRADA_XML-${i}-P-CONF-${i}`,
          trilha: 'ENTRADA_XML',
          codigoProduto: `P-CONF-${i}`,
          descricaoProduto: `Item Conforme ${i}`,
          ncmEscrituradoEntrada: '39269090',
          ncmAtual: '39269090',
          ncmRecomendado: '39269090',
          ncmValidoSiscomex: true,
          regimeTributario: 'real',
          ufOrigem: 'PR',
          ufDestino: 'PR',
          dataFatoGerador: '2026-06-01',
          anoCalendario: 2026,
          cfopAtual: '1102',
          cstOuCsosnAtual: '00',
          marcoLegal: marco,
          reforma,
        }),
        severidade: 'CONFORME',
      });
    }

    const relatorio = consolidarRelatorioDePara(itensLista, {
      trilha: 'ENTRADA_XML',
      operacao: {
        empresaRazaoSocial: 'Portela Distribuidora PR Ltda',
        empresaCnpj: '12345678000195',
        regimeTributario: 'real',
        ufOrigem: 'SP',
        ufDestino: 'PR',
        anoCalendario: 2026,
        dataFatoGerador: '2026-06-01',
        chaveNfe: '41260612345678000195550010000001231000001234',
      },
      rastreabilidadeSnapshot: {
        mode: 'snapshot',
        rtcMode: 'snapshot',
        updatedAt: '2026-06-01T00:00:00Z',
        snapshotSha256: 'abc123def4567890',
        normasVigentes: ['LC 214/2025'],
      },
    });

    const host = w.document.getElementById('e4-root');
    const root = createRoot(host);
    const chamadasExportar = [];
    const onExportar = async (fmt, permitir) => {
      chamadasExportar.push({ fmt, permitir: Boolean(permitir) });
    };

    await act(async () => {
      root.render(
        React.createElement(PainelDeParaFiscal, {
          relatorio,
          itensPorPagina: 50,
          onExportar,
        })
      );
    });

    // Filtro inicial PENDENTES: 53 itens filtrados, página 1 exibe 50 cards
    let cards = host.querySelectorAll('[data-testid="de-para-item"]');
    assert.equal(cards.length, 50, 'Página 1 deve exibir 50 itens pendentes');
    assert.ok(!host.textContent.includes('P-CONF-54'), 'Itens conformes ficam ocultos no filtro inicial PENDENTES');

    // Avançar para página 2 -> exibe 3 itens restantes (53 - 50)
    const btnProxima = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Próxima')
    );
    assert.ok(btnProxima, 'Botão de paginação Próxima deve existir');
    await act(async () => {
      btnProxima.click();
    });
    cards = host.querySelectorAll('[data-testid="de-para-item"]');
    assert.equal(cards.length, 3, 'Página 2 deve exibir os 3 pendentes restantes');

    // Filtrar Conformes -> exibe 2 itens
    const btnConformes = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Conformes')
    );
    await act(async () => {
      btnConformes.click();
    });
    assert.equal(btnConformes.getAttribute('aria-pressed'), 'true');
    cards = host.querySelectorAll('[data-testid="de-para-item"]');
    assert.equal(cards.length, 2, 'Filtro Conformes deve exibir 2 itens');
    assert.ok(host.textContent.includes('P-CONF-54'));

    // Filtrar Bloqueantes e expandir item P-BLOQ-01
    const btnBloqueantes = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Bloqueantes')
    );
    await act(async () => {
      btnBloqueantes.click();
    });
    cards = host.querySelectorAll('[data-testid="de-para-item"]');
    assert.equal(cards.length, 1, 'Filtro Bloqueantes deve exibir 1 item');

    const btnExpandir = cards[0].querySelector('button[aria-expanded]');
    assert.equal(btnExpandir.getAttribute('aria-expanded'), 'false');
    await act(async () => {
      btnExpandir.click();
    });
    assert.equal(btnExpandir.getAttribute('aria-expanded'), 'true');
    const panelId = btnExpandir.getAttribute('aria-controls');
    const painelDetalhe = host.querySelector(`#${panelId}`);
    assert.ok(painelDetalhe, 'aria-controls deve apontar para painel expandido');
    const detalheTxt = painelDetalhe.textContent;
    assert.ok(detalheTxt.includes('NCM Escriturado Imutável (EFD)'), 'Deve exibir badge NCM Escriturado Imutável');
    assert.ok(detalheTxt.includes('ICMS Base PR'), 'Deve separar ICMS Base PR');
    assert.ok(detalheTxt.includes('FECOP PR') && detalheTxt.includes('##FECOP##'), 'Deve separar FECOP e marcação ERP');
    assert.ok(detalheTxt.includes('Consulta SEFA/PR nº 48/2026'), 'Deve exibir nota da Consulta SEFA/PR 48/2026');
    assert.ok(detalheTxt.includes('EFD PR020216'), 'Deve exibir código de ajuste EFD no playbook');
    assert.ok(
      detalheTxt.includes('FISCAL') &&
        detalheTxt.includes('ERP') &&
        detalheTxt.includes('FORNECEDOR') &&
        detalheTxt.includes('CONTÁBIL'),
      'Playbook deve exibir todos os responsáveis padronizados'
    );

    // Testar busca textual em Todos
    const btnTodos = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Todos')
    );
    await act(async () => {
      btnTodos.click();
    });
    const inputBusca = host.querySelector('input[type="search"]');
    const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      setter.call(inputBusca, 'P-CONF-55');
      inputBusca.dispatchEvent(new w.Event('input', { bubbles: true }));
    });
    cards = host.querySelectorAll('[data-testid="de-para-item"]');
    assert.equal(cards.length, 1, 'Busca textual deve filtrar para P-CONF-55');
    assert.ok(host.textContent.includes('P-CONF-55'));

    // Re-renderizar com erro HTTP 503 RTC_HARDCODED_BLOQUEADO e acionar botão Rascunho
    await act(async () => {
      root.render(
        React.createElement(PainelDeParaFiscal, {
          relatorio,
          onExportar,
          erroExportacao: {
            codigo: 'RTC_HARDCODED_BLOQUEADO',
            mensagem: 'Snapshot RFB em modo hardcoded. Execute npm run rfb:refresh.',
            bloqueioHardcoded: true,
            formatoBloqueado: 'de-para-html',
          },
        })
      );
    });

    const alert503 = host.querySelector('[role="alert"][aria-live="polite"]');
    assert.ok(alert503, 'Bloqueio HTTP 503 deve usar role="alert" e aria-live="polite"');
    assert.ok(alert503.textContent.includes('npm run rfb:refresh'));
    const btnRascunho = Array.from(alert503.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Gerar Rascunho Não Oficial (Hardcoded)')
    );
    assert.ok(btnRascunho, 'Botão explícito de rascunho hardcoded deve ser renderizado');
    await act(async () => {
      btnRascunho.click();
    });
    assert.deepEqual(chamadasExportar[0], { fmt: 'de-para-html', permitir: true });

    await act(async () => {
      root.unmount();
    });
  } finally {
    console.error = prevEnv.consoleError;
    g.window = prevEnv.window;
    g.document = prevEnv.document;
    g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
  }
});

test('E4-2 ENTRADA_XML preserva ncmEscrituradoEntrada antes/depois do saneamento e exporta os 4 formatos em /api/auditoria-relatorio', async () => {
  resetRateLimitStore();
  resetRtcModeCacheForTests();

  const ctxEmpresa = resolverContextoEmpresaNaData({
    dataEmissao: '2026-06-01',
    regimeFallback: 'Regime Regular',
    ufFallback: 'PR',
    inscritoEstadualPR: true,
  });

  const sessaoBase = construirNotaFiscalAuditadaSessao({
    invoice: {
      tipoDocumento: 'NFE_XML',
      identificacao: {
        numero: '456',
        serie: '1',
        dataEmissao: '2026-06-01T10:00:00-03:00',
        chaveAcesso: '41260612345678000195550010000004561000004567',
      },
      emitente: { nome: 'Fornecedor SP', cnpj: '12345678000195', uf: 'SP', crt: '3' },
      destinatario: { nome: 'Empresa PR', cnpj: '98765432000110', uf: 'PR' },
      resumoFinanceiro: { vProd: 500, vNF: 500 },
      itens: [
        {
          index: 1,
          cProd: 'ITEM-SAN-01',
          xProd: 'Caixa plástica organizadora industrial',
          ncm: '22021000',
          ncmOriginal: '22021000',
          ncmValidoSiscomex: true,
          cfop: '2102',
          uCom: 'UN',
          qCom: 10,
          vUnCom: 50,
          vProd: 500,
          origemTabelaA: 0,
          crtEmitente: '3',
          tributos: { cstIcms: '00', pICMS: 12, orig: 0 },
        },
      ],
    },
    contextoEmpresa: ctxEmpresa,
    destinacaoPadrao: 'comercializacao',
    destinacaoPorItem: {},
    marco,
    ds,
  });

  const relatorioAntes = fromAuditoriaEntrada(sessaoBase.itens, {
    regimeTributario: 'real',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    anoCalendario: 2026,
    dataFatoGerador: '2026-06-01',
    chaveNfe: '41260612345678000195550010000004561000004567',
    marcoLegal: marco,
    reforma,
    ds,
  });
  assert.equal(relatorioAntes.itens[0].ncmEscrituradoEntrada, '22021000');

  // Aplicar saneamento dual-track: DE continua 22021000 e PARA muda para 39269090
  const itensSaneados = sessaoBase.itens.map((aud) =>
    aplicarSaneamentoNcmNoItem(aud, {
      ncmSaneado: '39269090',
      justificativaPericial: 'Descrição técnica corresponde a artefato plástico (NCM 3926.90.90).',
      ds,
      marco,
      agoraIso: '2026-06-01T12:00:00Z',
    })
  );

  const relatorioDepois = fromAuditoriaEntrada(itensSaneados, {
    regimeTributario: 'real',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    anoCalendario: 2026,
    dataFatoGerador: '2026-06-01',
    chaveNfe: '41260612345678000195550010000004561000004567',
    marcoLegal: marco,
    reforma,
    ds,
  });

  assert.equal(
    relatorioDepois.itens[0].ncmEscrituradoEntrada,
    '22021000',
    'ncmEscrituradoEntrada deve permanecer imutável após saneamento'
  );
  assert.equal(relatorioDepois.itens[0].ncmAtual, '22021000');
  assert.equal(relatorioDepois.itens[0].ncmRecomendado, '39269090');

  try {
    for (const [idx, formato] of ['de-para-html', 'de-para-txt', 'de-para-csv', 'carga-erp-csv'].entries()) {
      const req = new Request(
        `http://localhost/api/auditoria-relatorio?format=${formato}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': `10.10.4.${idx + 1}`,
          },
          body: JSON.stringify({
            format: formato,
            asAttachment: true,
            relatorioDePara: relatorioDepois,
            itensAuditados: itensSaneados,
            ufOrigem: 'SP',
            ufDestino: 'PR',
            anoCalendario: 2026,
            dataFatoGerador: '2026-06-01',
            chaveNfe: '41260612345678000195550010000004561000004567',
            permitirSimulacaoHardcoded: true,
          }),
        }
      );

      const res = await postAuditoriaRelatorio(req);
      assert.equal(res.status, 200, `Formato ${formato} deve retornar HTTP 200`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

      const bytes = new Uint8Array(await res.arrayBuffer());
      const texto = new TextDecoder('utf-8').decode(bytes);
      assert.ok(texto.includes('39269090'), `Formato ${formato} deve conter NCM recomendado saneado 39269090`);

      if (formato === 'de-para-html') {
        assert.ok(res.headers.get('content-type')?.includes('text/html'));
        assert.ok(res.headers.get('content-security-policy')?.includes("default-src 'none'"));
        assert.ok(texto.includes('22021000'), 'de-para-html deve preservar NCM escriturado 22021000');
      } else if (formato === 'de-para-csv') {
        assert.ok(res.headers.get('content-type')?.includes('text/csv'));
        assert.deepEqual(Array.from(bytes.slice(0, 3)), [0xef, 0xbb, 0xbf], 'de-para-csv deve conter BOM UTF-8');
        assert.ok(texto.includes('22021000;39269090'), 'de-para-csv deve preservar NCM_DE=22021000 e NCM_PARA=39269090');
      } else if (formato === 'carga-erp-csv') {
        assert.ok(res.headers.get('content-type')?.includes('text/csv'));
        assert.deepEqual(Array.from(bytes.slice(0, 3)), [0xef, 0xbb, 0xbf], 'carga-erp-csv deve conter BOM UTF-8');
        assert.ok(texto.includes('NCM_PARA') && texto.includes('39269090'), 'carga-erp-csv deve conter coluna NCM_PARA com 39269090');
      } else if (formato === 'de-para-txt') {
        assert.ok(res.headers.get('content-type')?.includes('text/plain'));
        assert.ok(texto.includes('22021000'), 'de-para-txt deve preservar NCM escriturado 22021000');
      }
    }
  } finally {
    resetRateLimitStore();
    resetRtcModeCacheForTests();
  }
});

test('E4-3 hookcheck nos componentes de E4, isolamento DEP-1 e 0 warnings act(...)', async () => {
  for (const arquivo of [
    'components/relatorios/PainelDeParaFiscal.tsx',
    'components/auditoria/AuditoriaBarraExportacao.tsx',
    'components/AuditoriaEntrada.tsx',
  ]) {
    assert.ok(existsSync(arquivo), `${arquivo} deve existir`);
  }
  for (const pasta of ['components', 'components/relatorios', 'components/auditoria']) {
    const hc = spawnSync(process.execPath, ['scripts/hookcheck.mjs', pasta], {
      encoding: 'utf8',
    });
    assert.equal(hc.status, 0, `hookcheck falhou em ${pasta}: ${hc.stdout} ${hc.stderr}`);
  }

  const entradaSrc = readFileSync('components/AuditoriaEntrada.tsx', 'utf8');
  const barraSrc = readFileSync('components/auditoria/AuditoriaBarraExportacao.tsx', 'utf8');
  assert.ok(entradaSrc.includes('PainelDeParaFiscal'));
  assert.ok(entradaSrc.includes('fromAuditoriaEntrada'));
  assert.ok(entradaSrc.includes('RTC_HARDCODED_BLOQUEADO'));
  assert.ok(barraSrc.includes('de-para-html') && barraSrc.includes('de-para-csv'));

  // Verificar DEP-1 em lib/
  const verificarSemImportsComponents = (dir) => {
    for (const ent of readdirSync(dir)) {
      const full = join(dir, ent);
      if (statSync(full).isDirectory()) verificarSemImportsComponents(full);
      else if (/\.(ts|tsx)$/.test(ent)) {
        const src = readFileSync(full, 'utf8');
        assert.ok(
          !/['"](@\/|\.\.\/)+components\//.test(src),
          `DEP-1 violado em ${full}`
        );
      }
    }
  };
  verificarSemImportsComponents('lib');

  assert.equal(
    actWarningsE4.length,
    0,
    `Esperado 0 warnings act(...), recebidos: ${actWarningsE4.join(' | ')}`
  );
});
