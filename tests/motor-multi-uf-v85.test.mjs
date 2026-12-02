import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import {
  consultarAliquotaUf,
  consultarStUf,
  avaliarCompraInterestadualParaPr,
  compararCotacoesMesaMultiUf,
  validarCbenefMultiUf,
} from '../lib/engine/tabelas-uf.ts';
import { construirItemDePara } from '../lib/fiscal/de-para/builder-de-para.ts';
import { avaliarDesconformidadeDePara } from '../lib/fiscal/de-para/regras-desconformidade.ts';

function montarAmbienteJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="f3-root"></div></body></html>', {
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
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  Object.defineProperty(g, 'localStorage', { value: w.localStorage, writable: true, configurable: true });
  for (const k of [
    'HTMLElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'HTMLButtonElement',
    'Event',
    'MouseEvent',
    'Node',
    'Text',
  ]) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;

  console.error = (...args) => {
    const msg = args.map((a) => String(a ?? '')).join(' ');
    if (/not wrapped in act\(/i.test(msg)) {
      actWarnings.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  return {
    w,
    actWarnings,
    restore() {
      g.window = prevEnv.window;
      g.document = prevEnv.document;
      Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
      Object.defineProperty(g, 'localStorage', { value: prevEnv.localStorage, writable: true, configurable: true });
      g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
      console.error = prevEnv.consoleError;
      dom.window.close();
    },
  };
}

test('F3-1: consultarAliquotaUf e consultarStUf (PR, SP, SC, RS com transparencia de nulos)', () => {
  const aliqPr = consultarAliquotaUf('PR');
  const aliqSp = consultarAliquotaUf('SP');
  const aliqSc = consultarAliquotaUf('SC');
  const aliqRs = consultarAliquotaUf('RS');
  const aliqRsAmpara = consultarAliquotaUf('RS', '22030000');

  assert.equal(aliqPr.aliquotaModalPct, 19.5);
  assert.equal(aliqSp.aliquotaModalPct, 18);
  assert.equal(aliqSc.aliquotaModalPct, 17);
  assert.equal(aliqRs.aliquotaModalPct, 17);
  assert.equal(aliqRsAmpara.fecopPct, 2);
  assert.equal(aliqRsAmpara.aliquotaTotalPct, 19);
  assert.ok(aliqSp.manifestoSha256.length >= 16);

  // SP cimento ativo sem MVA na Portaria CAT 68 -> null + PENDENTE_PORTARIA_SRE
  const stSpCimento = consultarStUf('SP', '25230000');
  assert.equal(stSpCimento.sujeitoSt, true);
  assert.equal(stSpCimento.mvaOriginalPct, null);
  assert.equal(stSpCimento.mvaStatus, 'PENDENTE_PORTARIA_SRE');

  // SP NCM 85078000 (autopeças revogado em CAT 68) -> nao listado / nao aplicavel
  const stSpAuto = consultarStUf('SP', '85078000');
  assert.equal(stSpAuto.sujeitoSt, false);
  assert.equal(stSpAuto.mvaStatus, 'NAO_APLICAVEL');

  // SC item listado (cimento 25230000) vs item fora dos 28 extraidos (85078000)
  const stScCimento = consultarStUf('SC', '25230000');
  assert.equal(stScCimento.sujeitoSt, true);
  assert.ok(typeof stScCimento.mvaOriginalPct === 'number' && stScCimento.mvaOriginalPct > 0);
  assert.equal(stScCimento.mvaStatus, 'OFICIAL_TABELA');

  const stScAuto = consultarStUf('SC', '85078000');
  assert.equal(stScAuto.sujeitoSt, null);
  assert.equal(stScAuto.stOrigemStatus, 'NAO_LISTADO_PARCIAL_SC');
  assert.equal(stScAuto.protocoloComPrRevogado, true);

  // RS lampada LED 85395000
  const stRsLed = consultarStUf('RS', '85395000');
  assert.equal(stRsLed.sujeitoSt, true);
  assert.equal(stRsLed.mvaInternaPct, 63.67);
  assert.equal(stRsLed.mvaInterestadualPct, 75.65);
  assert.equal(stRsLed.mvaInterestadual4Pct, 91.61);

  // PR bitemporal Decreto 12.828/2026 (84715010 excluido da ST em 2026-12-02)
  const stPrExcl = consultarStUf('PR', '84715010', undefined, '2026-12-02');
  assert.equal(stPrExcl.sujeitoSt, false);
  assert.equal(stPrExcl.stOrigemStatus, 'EXCLUIDO_ST_PR');
  assert.ok(/12\.828\/2026/.test(stPrExcl.decretoExclusao || ''));
});

test('F3-2: avaliarCompraInterestadualParaPr cobre ST PR/SC/SP/RS, Conv. 35/11, importado 4% e DIFAL base dupla', () => {
  const scNormal = avaliarCompraInterestadualParaPr({
    ufFornecedor: 'SC',
    regimeFornecedor: '3',
    ncm: '85078000',
    precoUnitario: 1000,
    freteUnitario: 50,
    ipiUnitario: 100,
    regimeAdquirentePr: 'presumido',
    finalidade: 'REVENDA',
    dataFatoGerador: '2027-06-15',
  });
  const scSimples = avaliarCompraInterestadualParaPr({
    ufFornecedor: 'SC',
    regimeFornecedor: '1',
    ncm: '85078000',
    precoUnitario: 1000,
    freteUnitario: 50,
    ipiUnitario: 100,
    regimeAdquirentePr: 'presumido',
    finalidade: 'REVENDA',
    dataFatoGerador: '2027-06-15',
  });
  const prNormal = avaliarCompraInterestadualParaPr({
    ufFornecedor: 'PR',
    regimeFornecedor: '3',
    ncm: '85078000',
    precoUnitario: 1000,
    freteUnitario: 30,
    ipiUnitario: 0,
    regimeAdquirentePr: 'presumido',
    finalidade: 'REVENDA',
    dataFatoGerador: '2027-06-15',
  });
  const spCimento = avaliarCompraInterestadualParaPr({
    ufFornecedor: 'SP',
    regimeFornecedor: '3',
    ncm: '25230000',
    precoUnitario: 1000,
    freteUnitario: 50,
    ipiUnitario: 0,
    regimeAdquirentePr: 'presumido',
    finalidade: 'REVENDA',
    dataFatoGerador: '2027-06-15',
  });

  assert.equal(scNormal.sujeitoStPr, true);
  assert.equal(scNormal.aliquotaInterestadualEfetivaPct, 12);
  assert.equal(scNormal.tipoMvaAplicada, 'AJUSTADA');
  assert.ok(scNormal.mvaAplicadaPct > 52, `MVA Ajustada esperada > 52, obtida ${scNormal.mvaAplicadaPct}`);
  assert.ok(scNormal.icmsStValor > 0);
  assert.equal(scNormal.protocoloComPrRevogado, true);

  assert.equal(scSimples.tipoMvaAplicada, 'ORIGINAL_CONV_35_2011');
  assert.equal(scSimples.mvaAplicadaPct, 40);
  assert.ok(scSimples.icmsStValor > 0 && scSimples.icmsStValor < scNormal.icmsStValor);

  assert.equal(prNormal.aliquotaInterestadualEfetivaPct, 19.5);
  assert.equal(prNormal.tipoMvaAplicada, 'ORIGINAL_INTERNA');
  assert.equal(prNormal.mvaAplicadaPct, 40);

  assert.equal(spCimento.stOrigem.mvaStatus, 'PENDENTE_PORTARIA_SRE');
  assert.ok(spCimento.selosFiscais.some((s) => s.includes('PENDENTE_PORTARIA_SRE') || s.includes('Pend. Portaria SRE')));

  // Importado 4% fora da ST -> Antecipação Art. 16 (19.5% - 4% = 15.5%)
  const imp4 = avaliarCompraInterestadualParaPr({
    ufFornecedor: 'SP',
    regimeFornecedor: '3',
    ncm: '84715010',
    origemMercadoria: '1',
    precoUnitario: 1000,
    freteUnitario: 0,
    ipiUnitario: 0,
    regimeAdquirentePr: 'presumido',
    finalidade: 'REVENDA',
    dataFatoGerador: '2027-06-15',
  });
  assert.equal(imp4.aliquotaInterestadualEfetivaPct, 4);
  assert.equal(imp4.sujeitoStPr, false);
  assert.equal(imp4.antecipacaoArt16Valor, 155);

  // Uso/Consumo ou Ativo interestadual -> DIFAL Base Dupla
  const difalAtivo = avaliarCompraInterestadualParaPr({
    ufFornecedor: 'RS',
    regimeFornecedor: '3',
    ncm: '84715010',
    origemMercadoria: '0',
    precoUnitario: 1000,
    freteUnitario: 0,
    ipiUnitario: 0,
    regimeAdquirentePr: 'presumido',
    finalidade: 'USO_CONSUMO_ATIVO',
    dataFatoGerador: '2027-06-15',
  });
  assert.ok(difalAtivo.difalBaseDuplaValor > 90);
  assert.ok(difalAtivo.selosFiscais.includes('DIFAL Base Dupla LC 190/22'));
});

test('F3-3: validarCbenefMultiUf e builder/regras de-para aceitam SC800001 valido e bloqueiam N12-85', () => {
  const prE115 = validarCbenefMultiUf({
    ufEmitente: 'PR',
    cstIcms: '40',
    cBenef: 'PR810000',
    dataFatoGerador: '2026-12-02',
  });
  assert.equal(prE115.valido, true);
  assert.ok(prE115.instrucaoEfdE115 && prE115.instrucaoEfdE115.includes('E115'));

  const scOk = validarCbenefMultiUf({
    ufEmitente: 'SC',
    cstIcms: '40',
    cBenef: 'SC800001',
  });
  assert.equal(scOk.valido, true);
  assert.equal(scOk.bloqueado, false);

  const scViol = validarCbenefMultiUf({
    ufEmitente: 'SC',
    cstIcms: '00',
    cBenef: 'SC800001',
  });
  assert.equal(scViol.valido, false);
  assert.equal(scViol.bloqueado, true);
  assert.equal(scViol.codigoRegraViolada, 'N12-85');

  const itemScOk = construirItemDePara({
    trilha: 'ENTRADA_XML',
    id: 'sc-ok-1',
    ncmAtual: '84715010',
    descricaoProduto: 'Servidor industrial',
    cfopAtual: '6102',
    cstOuCsosnAtual: '40',
    cBenefAtual: 'SC800001',
    regimeTributario: 'presumido',
    ufOrigem: 'SC',
    ufDestino: 'PR',
    dataFatoGerador: '2026-12-02',
  });
  const cmpCbenef = itemScOk.camposComparativos.find((c) => c.campo === 'cBenef');
  assert.ok(cmpCbenef, 'Deve gerar campo comparativo de cBenef');
  assert.equal(cmpCbenef.valorRecomendado, 'SC800001');
  assert.ok(cmpCbenef.justificativa.includes('SEF/SC'));
  assert.ok(!/Rejeição 928/i.test(cmpCbenef.justificativa));
  assert.ok(
    !itemScOk.ocorrencias.some((o) => o.codigo === 'CONFLITO_CBENEF_REJEICAO_928'),
    'Builder SC800001 com CST 40 nao deve gerar CONFLITO_CBENEF_REJEICAO_928'
  );

  const confScOk = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    ncmAtual: '84715010',
    descricaoProduto: 'Servidor industrial',
    cfopAtual: '6102',
    cstOuCsosnAtual: '40',
    cBenefAtual: 'SC800001',
    regimeTributario: 'presumido',
    ufOrigem: 'SC',
    ufDestino: 'PR',
    dataFatoGerador: '2026-12-02',
  });
  assert.ok(
    !confScOk.ocorrencias.some((d) => d.codigo === 'CONFLITO_CBENEF_REJEICAO_928'),
    'SC800001 com CST 40 nao deve disparar Rejeicao 928 PR'
  );

  const confScBloq = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    ncmAtual: '84715010',
    descricaoProduto: 'Servidor industrial',
    cfopAtual: '6102',
    cstOuCsosnAtual: '00',
    cBenefAtual: 'SC800001',
    regimeTributario: 'presumido',
    ufOrigem: 'SC',
    ufDestino: 'PR',
    dataFatoGerador: '2026-12-02',
  });
  assert.ok(
    confScBloq.ocorrencias.some(
      (d) =>
        d.codigo === 'CONFLITO_CBENEF_REJEICAO_928' &&
        d.severidade === 'BLOQUEANTE' &&
        d.titulo.includes('N12-85')
    ),
    'SC800001 com CST 00 deve disparar bloqueio N12-85'
  );
});

test('F3-4: PrecificarDualStack2027Card exibe 5 fornecedores Multi-UF, ST real, touch targets 44px e 0 act warnings (DEP-1/DEP-6)', async () => {
  const env = montarAmbienteJsdom();
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = await import('react');
    const PrecificarDualStack2027Card = (
      await import('../components/precificar/PrecificarDualStack2027Card.tsx')
    ).default;

    const cotacoes = [
      { id: 'pr', nome: 'Fornecedor PR', ufEmitente: 'PR', crtEmitente: 3, precoUnitario: 1000, freteUnitario: 30, vIpiUnitario: 0 },
      { id: 'sc-n', nome: 'Fornecedor SC Normal', ufEmitente: 'SC', crtEmitente: 3, precoUnitario: 1000, freteUnitario: 50, vIpiUnitario: 100 },
      { id: 'sc-s', nome: 'Fornecedor SC Simples', ufEmitente: 'SC', crtEmitente: 1, precoUnitario: 1000, freteUnitario: 50, vIpiUnitario: 100 },
      { id: 'sp-n', nome: 'Fornecedor SP Normal', ufEmitente: 'SP', crtEmitente: 3, precoUnitario: 1000, freteUnitario: 50, vIpiUnitario: 100 },
      { id: 'rs-n', nome: 'Fornecedor RS Normal', ufEmitente: 'RS', crtEmitente: 3, precoUnitario: 1000, freteUnitario: 55, vIpiUnitario: 100 },
    ];

    const rootEl = env.w.document.getElementById('f3-root');
    const root = createRoot(rootEl);

    await act(async () => {
      root.render(
        React.createElement(PrecificarDualStack2027Card, {
          section: 'mesaCompras',
          ano: 2027,
          regime: 'presumido',
          isSenior: true,
          hibridoComprasCreditoPct: 50,
          setHibridoComprasCreditoPct: () => {},
          hibridoMixB2bPct: 40,
          setHibridoMixB2bPct: () => {},
          analiseSimplesHibrido: null,
          incluirIbsCbsBcIcms: true,
          setIncluirIbsCbsBcIcms: () => {},
          simulacaoDualStack: null,
          expandirMesaCompras: true,
          setExpandirMesaCompras: () => {},
          taxaCapGiroMesa: 1.5,
          setTaxaCapGiroMesa: () => {},
          prazoEstoqueMesa: 45,
          setPrazoEstoqueMesa: () => {},
          cotacoesMesa: cotacoes,
          onAtualizarCotacao: () => {},
          ncmAtivo: '85078000',
          origemMercadoriaAtiva: '0',
          finalidadeAtiva: 'REVENDA',
        })
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    const texto = rootEl.textContent || '';
    assert.ok(texto.includes('Mesa de Compras PR'), 'Titulo deve manter Mesa de Compras PR');
    const rows = rootEl.querySelectorAll('tbody tr');
    assert.equal(rows.length, 5, 'Deve renderizar todas as 5 cotacoes Multi-UF (PR, SC Normal, SC Simples, SP, RS)');
    assert.ok(texto.includes('Conv. 35/11'), 'Deve exibir selo Conv. 35/11 para SC Simples');
    assert.ok(texto.includes('Protocolo SC denunciado'), 'Deve exibir selo Art. 11 Protocolo SC denunciado');

    const comp = compararCotacoesMesaMultiUf({
      regimeComprador: 'presumido',
      ncm: '85078000',
      cotacoes,
    });
    assert.ok(comp.cotacoesRanqueadas.some((c) => c.icmsStEntrada > 0));
    assert.ok(!texto.includes('R$ 0.00\n'), 'Custo ST real positivo deve constar na tabela');

    const controles = [...rootEl.querySelectorAll('input, select, button')];
    assert.ok(controles.length >= 6);
    for (const ctrl of controles) {
      assert.equal(ctrl.style.minHeight, '44px');
      assert.ok(ctrl.classList.contains('st-touch-target'));
    }

    assert.equal(env.actWarnings.length, 0, `Zero avisos act(...) esperado: ${env.actWarnings.join('; ')}`);

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }

  // Verificação estática DEP-1 e DEP-6 em lib/engine/tabelas-uf.ts
  const tabelasUfSrc = await fs.readFile(path.join(process.cwd(), 'lib', 'engine', 'tabelas-uf.ts'), 'utf8');
  assert.ok(!/from\s+['"]node:|from\s+['"]@\/components|from\s+['"]@\/app/.test(tabelasUfSrc), 'DEP-1 violado em lib/engine/tabelas-uf.ts');
  assert.ok(!/'000001'|'SEM_CLASSIFICACAO'/.test(tabelasUfSrc), 'DEP-6: nenhum fallback silencioso 000001 permitido em lib/engine/tabelas-uf.ts');
});
