import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import {
  calcularParcelasCreditoEstoquePr,
  criarAjusteE111Pr020081,
  criarAjusteE111Pr020211,
  formatarDecimalSped,
  gerarRegistrosEfdPr,
  sanitizarCampoSped,
  validarArquivoEfdPr,
} from '../lib/fiscal/exportador-efd-pr.ts';
import {
  criarCenarioDemonstrativoAdrcstPr,
  gerarArquivoAdrcstPr,
  normalizarMesAnoAdrcst,
  validarArquivoAdrcstPr,
} from '../lib/fiscal/exportador-adrcst-pr.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';
import { CHAVE_STORAGE_EMPRESA_ATIVA } from '../lib/hooks/useEmpresaAtiva.ts';

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="f3-root"></div></body></html>', {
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
    if (/not wrapped in act\(/i.test(msg)) {
      actWarnings.push(msg);
    }
    if (/Rendered more hooks|Rendered fewer hooks|Minified React error/i.test(msg)) {
      errosReact.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  return {
    w,
    actWarnings,
    errosReact,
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

test('F3-1 (EFD E111/E115 PR): PR020081 em 6 parcelas fechando R$ 10.000,00, PR020211, agregacao E115, sem BOM/CRLF e anti-SPED injection', () => {
  // 1) Parcelamento PR020081 de R$ 10.000,00 em 6 parcelas fechando em 0 centavos (5 x 1666,67 + 1 x 1666,65)
  const calcParcelas = calcularParcelasCreditoEstoquePr(10000);
  assert.equal(calcParcelas.parcelas.length, 6);
  assert.equal(calcParcelas.parcelas[0].valor, 1666.67);
  assert.equal(calcParcelas.parcelas[5].valor, 1666.65);
  assert.equal(calcParcelas.somaParcelas, 10000.0);

  // Sanitizacao anti-SPED injection (remove pipes, CRLF, controles e BOM)
  const textoMalicioso = '\uFEFFCredito | estoque\r\n|E111|FAKE|99999,00|\tTeste';
  const limpo = sanitizarCampoSped(textoMalicioso);
  assert.equal(limpo.includes('|'), false);
  assert.equal(limpo.includes('\n'), false);
  assert.equal(limpo.includes('\r'), false);
  assert.equal(limpo.includes('\uFEFF'), false);

  assert.equal(formatarDecimalSped('1234.565', 2), '1234,56'); // HALF_EVEN

  const aj081 = criarAjusteE111Pr020081({
    valorTotalEstoqueIcms: 10000,
    numeroParcela: 6,
    decretoReferencia: 'Decreto PR 12.924/2026 | Art. 1\nExtra',
  });
  assert.equal(aj081.codigoAjuste, 'PR020081');
  assert.equal(aj081.valor, 1666.65);
  assert.equal(aj081.descricaoComplementar.includes('|'), false);

  const aj211 = criarAjusteE111Pr020211({
    valorRessarcimento: 540.32,
    competenciaMMAAAA: '072026',
  });
  assert.equal(aj211.codigoAjuste, 'PR020211');

  const efd = gerarRegistrosEfdPr({
    competenciaYYYYMM: '2026-07',
    cnpj: '12.345.678/0001-95',
    ie: '90123456-78',
    ajustesE111: [aj081, aj211],
    valoresDeclaratoriosE115: [
      { codigoInformacao: 'PR830001', valor: 400.1, descricaoComplementar: 'Dif. Art. 28 NF 1' },
      { codigoInformacao: 'PR830001', valor: 599.9, descricaoComplementar: 'Dif. Art. 28 NF 2' },
      { codigoInformacao: 'PR810021', valor: 250.0, descricaoComplementar: 'Cesta basica|B2C' },
    ],
    agregarE115PorCodigo: true,
  });

  assert.equal(efd.validacao.valido, true, JSON.stringify(efd.validacao.erros));
  assert.equal(efd.totalE111, 2);
  assert.equal(efd.totalE115, 2); // PR830001 agregado
  assert.equal(efd.somaAjustesE111, 2206.97);
  assert.equal(efd.somaValoresE115, 1250);
  assert.equal(efd.conteudoTxt.startsWith('\uFEFF'), false);
  assert.equal(/(^|[^\r])\n/.test(efd.conteudoTxt), false, 'Somente CRLF permitido');
  assert.ok(efd.conteudoTxt.includes('|E111|PR020081|'));
  assert.ok(efd.conteudoTxt.includes('|E115|PR830001|1000,00|'));

  // Validacoes negativas estritas
  const valComBom = validarArquivoEfdPr(`\uFEFF${efd.conteudoTxt}`);
  assert.equal(valComBom.valido, false);
  assert.ok(valComBom.erros.some((e) => e.codigo === 'ERRO_BOM_PROIBIDO'));

  const valSemCrlf = validarArquivoEfdPr(efd.conteudoTxt.replace(/\r\n/g, '\n'));
  assert.equal(valSemCrlf.valido, false);
  assert.ok(valSemCrlf.erros.some((e) => e.codigo === 'ERRO_QUEBRA_LINHA_CRLF'));

  const valCodigoForaPr = validarArquivoEfdPr('|E115|SP000001|100,00|Beneficio SP|\r\n');
  assert.equal(valCodigoForaPr.valido, false);
  assert.ok(valCodigoForaPr.erros.some((e) => e.codigo === 'ERRO_CODIGO_PR_INVALIDO'));
});

test('F3-2 (ADRC-ST PR v1.3 — 0000..9999): media ponderada 1100, B2C restituicao e complementacao 1200, 1300/1500, FECOP separado, 9000/9999 e integracao E111', () => {
  assert.equal(normalizarMesAnoAdrcst('2026-07'), '072026');

  // Cenario misto com:
  // Item 1 (IND_FECOP='0', 19.5%): entradas multiplas 1110 (media ponderada 819 / 200 = 4,0950),
  // B2C com restituicao (18 * 19.5% = 3,51 < 4,0950), interestadual 6404 e perda 5927
  // Item 2 (IND_FECOP='1', 27% + 2% FECOP): B2C com complementacao (42 * 29% = 12,18 > 11,60 suportado!) + interestadual 6404 com FECOP
  const entrada = criarCenarioDemonstrativoAdrcstPr(
    { cnpj: '12345678000195', inscricaoEstadual: '9012345678', razaoSocial: 'PORTELA DIST LTDA' },
    '2026-07'
  );
  // Altera preco B2C do item 2 para 45,00 (45 * 29% = 13,05 > 11,60 suportado/un) -> gera COMPLEMENTAR (ST + FECOP) no 1200!
  entrada.itens[1].saidasB2c1210[0].vlUnitEfetivo = 45.0;

  const adrcst = gerarArquivoAdrcstPr(entrada);
  assert.equal(adrcst.validacao.valido, true, JSON.stringify(adrcst.validacao.erros));
  assert.equal(adrcst.conteudoTxt.startsWith('\uFEFF'), false);
  assert.equal(/(^|[^\r])\n/.test(adrcst.conteudoTxt), false);

  // Checagem de blocos obrigatorios e 9999 exato
  assert.ok(adrcst.linhas[0].startsWith('|0000|130|072026|12345678000195|'));
  assert.equal(adrcst.linhas[adrcst.linhas.length - 1], `|9999|${adrcst.totalLinhas}|`);
  assert.ok(adrcst.linhas.some((l) => l.startsWith('|1000|')));
  assert.ok(adrcst.linhas.some((l) => l.startsWith('|1100|')));
  assert.ok(adrcst.linhas.some((l) => l.startsWith('|1110|')));
  assert.ok(adrcst.linhas.some((l) => l.startsWith('|1200|')));
  assert.ok(adrcst.linhas.some((l) => l.startsWith('|1210|')));
  assert.ok(adrcst.linhas.some((l) => l.startsWith('|1300|')));
  assert.ok(adrcst.linhas.some((l) => l.startsWith('|1310|')));
  assert.ok(adrcst.linhas.some((l) => l.startsWith('|1500|')));
  assert.ok(adrcst.linhas.some((l) => l.startsWith('|1510|')));
  assert.ok(adrcst.linhas.some((l) => l.startsWith('|9000|')));

  // Item 1: media ponderada exata 819,00 / 200 = 4,0950
  assert.equal(adrcst.itensApurados[0].vlUnitMedIcmsSuportEntr, 4.095);
  assert.ok(adrcst.itensApurados[0].stRecuperar1200 > 0);
  assert.ok(adrcst.itensApurados[0].stRessarcir1300 > 0);
  assert.ok(adrcst.itensApurados[0].stRecuperar1500 > 0);

  // Item 2: IND_FECOP='1' -> complementacao B2C separada em ST + FECOP e ressarcimento 1300 separado em ST + FECOP
  assert.equal(adrcst.itensApurados[1].indFecop, '1');
  assert.ok(adrcst.itensApurados[1].stComplementar1200 > 0);
  assert.ok(adrcst.itensApurados[1].fecopComplementar1200 > 0);
  assert.ok(adrcst.itensApurados[1].stRessarcir1300 > 0);
  assert.ok(adrcst.itensApurados[1].fecopRessarcir1300 > 0);

  // Fechamento exato do bloco 9000 em DecimalHalfEven
  const esperadoSaldo = new DecimalHalfEven(adrcst.resumo9000.vlTotIcmsStRecuperar)
    .plus(adrcst.resumo9000.vlTotIcmsStRessarcir)
    .plus(adrcst.resumo9000.vlTotFecopRecuperar)
    .minus(adrcst.resumo9000.vlTotIcmsStComplementar)
    .minus(adrcst.resumo9000.vlTotFecopComplementar)
    .toDecimalPlaces(2)
    .toNumber();
  assert.equal(adrcst.resumo9000.saldoLiquidoStPr, esperadoSaldo);

  // Integracao direta sugestaoE111Pr020211 -> gerarRegistrosEfdPr()
  assert.ok(adrcst.sugestaoE111Pr020211);
  assert.equal(adrcst.sugestaoE111Pr020211.codigoAjuste, 'PR020211');
  const efdIntegrado = gerarRegistrosEfdPr({
    competenciaYYYYMM: adrcst.competenciaYYYYMM,
    cnpj: '12345678000195',
    ajustesE111: [adrcst.sugestaoE111Pr020211],
  });
  assert.equal(efdIntegrado.validacao.valido, true);
  assert.equal(
    efdIntegrado.somaAjustesE111,
    new DecimalHalfEven(adrcst.resumo9000.vlTotIcmsStRecuperar)
      .plus(adrcst.resumo9000.vlTotIcmsStRessarcir)
      .toDecimalPlaces(2)
      .toNumber()
  );

  // Rejeicao de divergencia aritmetica no 9999 e 9000
  const adulterado9999 = adrcst.conteudoTxt.replace(`|9999|${adrcst.totalLinhas}|`, '|9999|999|');
  const val9999Erro = validarArquivoAdrcstPr(adulterado9999);
  assert.equal(val9999Erro.valido, false);
  assert.ok(val9999Erro.erros.some((e) => e.codigo === 'ERRO_CONTAGEM_9999'));

  const adulteradoChave = adrcst.conteudoTxt.replace(
    '41260712345678000195550010000010011000010015',
    '41260712345'
  );
  const valChaveErro = validarArquivoAdrcstPr(adulteradoChave);
  assert.equal(valChaveErro.valido, false);
  assert.ok(valChaveErro.erros.some((e) => e.codigo === 'ERRO_CHAVE_NFE_INVALIDA'));
});

test('F3-3 (UI JSDOM, DEP-1, hookcheck & seguranca): ExportadoresFiscaisPrCard + ApuracaoAssistidaRfb com 0 act() warnings', async () => {
  // 1. Fronteira DEP-1 estrita nos novos modulos
  for (const arq of [
    'lib/fiscal/exportador-efd-pr.ts',
    'lib/fiscal/exportador-adrcst-pr.ts',
  ]) {
    const src = await fs.readFile(arq, 'utf8');
    assert.ok(
      !/from\s+['"]node:/.test(src) && !/require\s*\(\s*['"]node:/.test(src),
      `Violacao DEP-1 detectada em ${arq}`
    );
  }

  // 2. hookcheck 0 violacoes
  const hc = spawnSync(process.execPath, ['scripts/hookcheck.mjs', 'components'], {
    encoding: 'utf8',
  });
  assert.equal(hc.status, 0, hc.stderr || hc.stdout);

  // 3. Renderizacao JSDOM de ApuracaoAssistidaRfb + ExportadoresFiscaisPrCard
  const env = montarJsdom();
  try {
    const empresaPr = {
      id: 'emp-pr-f3',
      escritorioId: '00000000-0000-4000-8000-000000000001',
      cnpj: '12345678000195',
      inscricaoEstadual: '9012345678',
      razaoSocial: 'COMERCIAL PARANAENSE TESTE LTDA',
      uf: 'PR',
      municipioIbge: '4106902',
      ativo: true,
      criadoEm: '2026-01-01T00:00:00Z',
      atualizadoEm: '2026-01-01T00:00:00Z',
      perfis: [
        {
          id: 'p-lr',
          empresaId: 'emp-pr-f3',
          escritorioId: '00000000-0000-4000-8000-000000000001',
          regimeTributario: 'LUCRO_REAL',
          vigenciaInicio: '2026-01-01',
          vigenciaFim: null,
          aliquotasEfetivas: {},
          simplesOptanteHibrido2027: false,
          beneficiosParana: { diferimentoParcialArt28: false, optanteRotSt: false, reducoesBcAtivas: [] },
          reformaTributaria: { optanteSplitPayment2026: true, creditoPresumidoIbsCbs: false },
          criadoEm: '2026-01-01T00:00:00Z',
          atualizadoEm: '2026-01-01T00:00:00Z',
        },
      ],
    };
    env.w.localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(empresaPr));

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          modoOperacao: 'hybrid_fallback',
          servicos: {
            regimeRegular: { online: false, circuitBreaker: 'CLOSED' },
            simplesNacional: { online: false, circuitBreaker: 'CLOSED' },
            danfse: { online: false, circuitBreaker: 'CLOSED' },
          },
          rtcStatus: { mode: 'snapshot', stale: false, ageDays: 0 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const ApuracaoAssistidaRfb = (await import('../components/ApuracaoAssistidaRfb.tsx')).default;

    const host = env.w.document.getElementById('f3-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(ApuracaoAssistidaRfb));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    assert.ok(host.querySelector('[data-testid="card-exportadores-fiscais-pr"]'));
    const tabEfd = host.querySelector('[data-testid="tab-exportador-efd-pr"]');
    const tabAdrcst = host.querySelector('[data-testid="tab-exportador-adrcst-pr"]');
    assert.equal(tabEfd?.style.minHeight, '44px');
    assert.equal(tabAdrcst?.style.minHeight, '44px');

    const badgeEfd = host.querySelector('[data-testid="badge-validacao-efd-pr"]')?.textContent || '';
    assert.ok(badgeEfd.includes('Validação Estrutural OK'));

    // Alterna para sub-aba ADRC-ST PR v1.3
    await act(async () => {
      tabAdrcst.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const badgeAdrcst =
      host.querySelector('[data-testid="badge-validacao-adrcst-pr"]')?.textContent || '';
    assert.ok(badgeAdrcst.includes('Validação Estrutural OK'));
    const previewAdrcst = host.querySelector('[data-testid="preview-adrcst-pr"]')?.textContent || '';
    assert.ok(previewAdrcst.includes('|0000|130|'));
    assert.ok(previewAdrcst.includes('|9999|'));

    // Transfere PR020211 do ADRC-ST para EFD
    const btnEnviar = host.querySelector('[data-testid="btn-enviar-pr020211-efd"]');
    assert.ok(btnEnviar);
    assert.equal(btnEnviar.style.minHeight, '44px');
    await act(async () => {
      btnEnviar.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });

    const previewEfd = host.querySelector('[data-testid="preview-efd-pr"]')?.textContent || '';
    assert.ok(previewEfd.includes('|E111|PR020211|'));
    const feedback = host.querySelector('[data-testid="feedback-exportadores-pr"]')?.textContent || '';
    assert.ok(feedback.includes('PR020211'));

    await act(async () => {
      root.unmount();
    });

    assert.deepEqual(env.errosReact, []);
    assert.deepEqual(env.actWarnings, [], `Avisos act(...) detectados: ${env.actWarnings.join('; ')}`);
  } finally {
    env.restore();
  }
});
