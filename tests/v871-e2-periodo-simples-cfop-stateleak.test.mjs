import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import { loadDataset, loadReforma } from '../lib/data.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import {
  avaliarDesconformidadeDePara,
  consolidarRelatorioDePara,
  construirItemDePara,
  resolverAliquotasVigentesDePara,
} from '../lib/fiscal/de-para/index.ts';
import {
  gerarRelatorioErpDetalhadoHtml,
  gerarRelatorioErpDetalhadoTxt,
  gerarRelatorioErpResumidoHtml,
  gerarRelatorioErpResumidoTxt,
  mapearCamposLegais,
} from '../lib/relatorio-erp.ts';
import { gerarCsvCargaErpDePara } from '../lib/relatorio-de-para-csv.ts';
import {
  gerarChaveCanonicaCustoCpc16,
  normalizarDescricaoCpc16,
  resolverVinculoItemLoteAtivo,
} from '../components/Parametrizar.tsx';

globalThis.fetch = async (u) => {
  let url = String(u);
  if (url.includes('?v=')) url = url.split('?v=')[0];
  const rel = url.replace(/^\//, '');
  const t = await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(t) };
};

const ds = await loadDataset();
await ds.pronto;
const marco = await loadMarcoLegal();
const reforma = await loadReforma();

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="e2-root"></div></body></html>', {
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
    } else if (/React|hook|render/i.test(msg)) {
      errosReact.push(msg);
    }
  };

  const limpar = () => {
    console.error = prevEnv.consoleError;
    g.window = prevEnv.window;
    g.document = prevEnv.document;
    Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
    Object.defineProperty(g, 'localStorage', { value: prevEnv.localStorage, writable: true, configurable: true });
    Object.defineProperty(g, 'sessionStorage', { value: prevEnv.sessionStorage, writable: true, configurable: true });
    g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
    g.fetch = prevEnv.fetch;
    g.ResizeObserver = prevEnv.ResizeObserver;
    dom.window.close();
  };

  return { dom, actWarnings, errosReact, limpar };
}

test('E2-1: Período < 2026 retorna NAO_APLICAVEL_PERIODO sem ENQUADRAMENTO_IBS_CBS_PENDENTE; 22.02 sem CONFIRMACAO_CESTA_BASICA_PR; Modal PR bitemporal', () => {
  // 1) XML histórico de 2021 e 2022: IBS/CBS = NAO_APLICAVEL_PERIODO, ALINHADO, sem derrubar % Conformidade
  for (const { ano, data } of [
    { ano: 2021, data: '2021-08-15' },
    { ano: 2022, data: '2022-05-10' },
  ]) {
    const itemHist = construirItemDePara({
      trilha: 'ENTRADA_XML',
      codigoProduto: `HIST-${ano}`,
      descricaoProduto: 'Cerveja pilsen lata 350ml',
      ncmAtual: '22030000',
      ncmEscrituradoEntrada: '22030000',
      ncmRecomendado: '22030000',
      ncmValidoSiscomex: true,
      confiancaNcmPct: 96,
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: ano,
      dataFatoGerador: data,
      cfopAtual: '1403',
      cstOuCsosnAtual: '60',
      cestAtual: '0302100',
      marcoLegal: marco,
      reforma,
      ds,
    });

    assert.equal(
      itemHist.ocorrencias.some((o) => o.codigo === 'ENQUADRAMENTO_IBS_CBS_PENDENTE'),
      false,
      `Em ${ano} não pode emitir ENQUADRAMENTO_IBS_CBS_PENDENTE`
    );
    assert.equal(itemHist.aliquotasVigentes.reformaTributaria.cstIbsCbs, 'NAO_APLICAVEL_PERIODO');
    assert.equal(itemHist.aliquotasVigentes.reformaTributaria.cClassTrib, 'NAO_APLICAVEL_PERIODO');
    assert.equal(itemHist.aliquotasVigentes.reformaTributaria.enquadramentoPendente, false);
    assert.equal(itemHist.aliquotasVigentes.icmsInternoBasePrPct, 27);

    const cstComp = itemHist.camposComparativos.find((c) => c.campo === 'CST IBS/CBS');
    const ctComp = itemHist.camposComparativos.find((c) => c.campo === 'cClassTrib');
    assert.equal(cstComp?.valorRecomendado, 'NAO_APLICAVEL_PERIODO');
    assert.equal(cstComp?.divergente, false);
    assert.match(cstComp?.justificativa || '', /não vigente na data do fato gerador anterior a 2026/i);
    assert.equal(ctComp?.valorRecomendado, 'NAO_APLICAVEL_PERIODO');
    assert.equal(ctComp?.divergente, false);

    const relHist = consolidarRelatorioDePara([itemHist], {
      trilha: 'ENTRADA_XML',
      operacao: {
        regimeTributario: 'presumido',
        ufOrigem: 'PR',
        ufDestino: 'PR',
        anoCalendario: ano,
        dataFatoGerador: data,
      },
    });
    assert.equal(relHist.resumoKpis.percentualConformidade, 100);
  }

  // 2) Remoção de 22.02 da Cesta Básica PR (2202.10.00 e 2202.99.00 nunca disparam CONFIRMACAO_CESTA_BASICA_PR)
  for (const [ncm2202, desc] of [
    ['22021000', 'Refrigerante cola lata 350ml'],
    ['22029900', 'Néctar de uva caixa 1L'],
  ]) {
    const eval2202 = avaliarDesconformidadeDePara({
      trilha: 'SAIDA_ERP',
      codigoProduto: `BEB-${ncm2202}`,
      descricaoProduto: desc,
      ncmAtual: ncm2202,
      ncmRecomendado: ncm2202,
      ncmValidoSiscomex: true,
      confiancaNcmPct: 95,
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      dataFatoGerador: '2026-06-01',
      anoCalendario: 2026,
      cfopAtual: '5405',
      cstOuCsosnAtual: '60',
      cClassTrib: '000001',
      cstIbsCbs: '000',
    });
    assert.equal(
      eval2202.ocorrencias.some((o) => o.codigo === 'CONFIRMACAO_CESTA_BASICA_PR'),
      false,
      `${ncm2202} não pode disparar CONFIRMACAO_CESTA_BASICA_PR`
    );
  }

  // 3) Bitemporalidade Alíquota Modal PR (18% < 2024-03-18 vs 19,50% >= 2024-03-18 / 2026+)
  const aliq2022 = resolverAliquotasVigentesDePara({
    ncm: '94013900',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    regimeTributario: 'presumido',
    dataFatoGerador: '2022-05-10',
    anoCalendario: 2022,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(aliq2022.icmsInternoBasePrPct, 18);
  assert.equal(aliq2022.reformaTributaria.cClassTrib, 'NAO_APLICAVEL_PERIODO');

  const aliqPreCorte = resolverAliquotasVigentesDePara({
    ncm: '94013900',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    regimeTributario: 'presumido',
    dataFatoGerador: '2024-03-17',
    anoCalendario: 2024,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(aliqPreCorte.icmsInternoBasePrPct, 19);

  const itemPreCorte = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'CAD-2022',
    descricaoProduto: 'Cadeira giratória escritório',
    ncmAtual: '94013900',
    ncmValidoSiscomex: true,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2022-05-10',
    anoCalendario: 2022,
    marcoLegal: marco,
    reforma,
    ds,
  });
  const compIcmsHist = itemPreCorte.camposComparativos.find((c) =>
    c.campo.includes('Alíquota ICMS')
  );
  assert.match(compIcmsHist?.justificativa || '', /histórica de entrada.*18,00%.*19,50%/i);

  const aliqPosCorte = resolverAliquotasVigentesDePara({
    ncm: '94013900',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    regimeTributario: 'presumido',
    dataFatoGerador: '2024-03-18',
    anoCalendario: 2024,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(aliqPosCorte.icmsInternoBasePrPct, 19.5);

  const aliq2026 = resolverAliquotasVigentesDePara({
    ncm: '94013900',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    regimeTributario: 'presumido',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(aliq2026.icmsInternoBasePrPct, 19.5);
});

test('E2-2: Relatório ERP dispensa IBS/CBS no Simples 2026, corrige regApIBSCBSSN, IPI CST 53 na revenda e garante CFOP SSOT', () => {
  // 1) Simples Nacional não híbrido em 2026: mesmo se vier 000/000001/0,90%/0,10%, deve bloquear e aplicar dispensa DAS
  const payloadSimples2026 = {
    contexto: {
      emitente: {
        nome: 'Comércio Simples PR Ltda',
        cnpj: '11222333000181',
        uf: 'PR',
        regime: 'simples',
        crt: '1',
        regApIBSCBSSN: '0',
      },
      destinatario: {
        uf: 'PR',
        ie: '9012345678',
      },
      operacao: {
        tipo: 'interna',
        finalidade: 'comercializacao',
        modelo: '55',
        anoReforma: 2026,
      },
    },
    itens: [
      {
        cProd: 'CAD-01',
        xProd: 'Cadeira giratória estofada',
        ncm: '94013900',
        cfop: '5102',
        csosn: '102',
        cstIpi: '53',
        aliqIpi: '11.7',
        cstPis: '49',
        cstIbsCbs: '000',
        cClassTrib: '000001',
        aliqCbs: '0,90%',
        aliqIbsUf: '0,10%',
        instrucao: 'Parametrizar com CFOP 5102 conforme matriz vigente.',
      },
    ],
  };

  const camposSn = mapearCamposLegais(payloadSimples2026.itens[0], payloadSimples2026.contexto);
  const campoCstIbs = camposSn.find((c) => c.tagXml === 'IBSCBS/CST');
  const campoCClass = camposSn.find((c) => c.tagXml === 'IBSCBS/cClassTrib');
  const campoAliqRef = camposSn.find((c) => c.tagXml === 'IBSCBS/pCBS e pIBSUF');
  const campoRegAp0 = camposSn.find((c) => c.tagXml === 'emit/regApIBSCBSSN');
  const campoIpi = camposSn.find((c) => c.tagXml === 'IPI/CST');

  const esperadoDispensa =
    '— (Apuração no DAS — LC 123/2006; dispensado em 2026 fora da opção híbrida — Ato Conjunto RFB/CGIBS nº 01/2025)';
  assert.equal(campoCstIbs?.codigo, esperadoDispensa);
  assert.equal(campoCClass?.codigo, esperadoDispensa);
  assert.equal(campoAliqRef?.codigo, esperadoDispensa);
  assert.equal(
    campoRegAp0?.codigo,
    '0 (Apuração pelo Simples Nacional — dispensado de destaque próprio fora da opção híbrida)'
  );
  assert.match(campoIpi?.descricao || '', /^Alíquota: 0% \(Não contribuinte de IPI na revenda · cEnq 999\)$/);

  const resHtmlSn = gerarRelatorioErpResumidoHtml(payloadSimples2026);
  const detTxtSn = gerarRelatorioErpDetalhadoTxt(payloadSimples2026);
  for (const out of [resHtmlSn, detTxtSn]) {
    assert.ok(out.includes('Ato Conjunto RFB/CGIBS nº 01/2025'));
    assert.equal(out.includes('000001'), false, 'Não pode vazar cClassTrib 000001 no Simples 2026 não híbrido');
    assert.equal(out.includes('0,90%'), false, 'Não pode exibir CBS 0,90% no Simples 2026');
    assert.equal(out.includes('0,10%'), false, 'Não pode exibir IBS 0,10% no Simples 2026');
    assert.equal(out.includes('11.7%'), false, 'CST 53 na revenda não pode exibir alíquota industrial da TIPI');
  }

  // Rótulo regApIBSCBSSN === '1'
  const camposHibrido = mapearCamposLegais(payloadSimples2026.itens[0], {
    ...payloadSimples2026.contexto,
    emitente: { ...payloadSimples2026.contexto.emitente, regApIBSCBSSN: '1' },
  });
  const campoRegAp1 = camposHibrido.find((c) => c.tagXml === 'emit/regApIBSCBSSN');
  assert.equal(campoRegAp1?.codigo, '1 (Apuração Normal / Opção Híbrida de IBS/CBS)');

  // 2) IPI CST 53 em Regime Normal revenda comercial com aliqIpi 3.25% residual
  const camposLpRevenda = mapearCamposLegais(
    { cProd: 'REV-53', xProd: 'Cadeira comercial', ncm: '94013900', cstIpi: '53', aliqIpi: '3.25' },
    {
      emitente: { cnpj: '11222333000181', uf: 'PR', regime: 'presumido', crt: '3' },
      destinatario: { uf: 'PR', ie: '1234567890' },
      operacao: { tipo: 'interna', finalidade: 'comercializacao', anoReforma: 2026 },
    }
  );
  assert.equal(
    camposLpRevenda.find((c) => c.tagXml === 'IPI/CST')?.descricao,
    'Alíquota: 0% (Não contribuinte de IPI na revenda · cEnq 999)'
  );

  // 3) CFOP SSOT entre tabela e INSTRUÇÃO ERP / PARECER TÉCNICO DE CADASTRO (B2B 6102 e B2C 6108)
  const payloadB2B = {
    contexto: {
      emitente: { cnpj: '11222333000181', uf: 'PR', regime: 'presumido', crt: '3' },
      destinatario: { uf: 'SC', ie: '251040852', indIEDest: '1' },
      operacao: { tipo: 'interestadual', finalidade: 'comercializacao', anoReforma: 2026 },
    },
    itens: [
      {
        cProd: 'B2B-1',
        xProd: 'Cadeira escritório',
        ncm: '94013900',
        cfop: '6102',
        instrucao: 'Parametrizar operação interestadual com CFOP 6108 no emissor.',
      },
    ],
  };
  const b2bResTxt = gerarRelatorioErpResumidoTxt(payloadB2B);
  const b2bDetHtml = gerarRelatorioErpDetalhadoHtml(payloadB2B);
  assert.ok(b2bResTxt.includes('| 6102') && b2bResTxt.includes('INSTRUÇÃO ERP: Parametrizar operação interestadual com CFOP 6102'));
  assert.equal(b2bResTxt.includes('CFOP 6108'), false);
  assert.ok(b2bDetHtml.includes('6102') && !b2bDetHtml.includes('CFOP 6108'));

  const payloadB2C = {
    contexto: {
      emitente: { cnpj: '11222333000181', uf: 'PR', regime: 'presumido', crt: '3' },
      destinatario: { uf: 'SP', ie: '', indIEDest: '9' },
      operacao: { tipo: 'interestadual', finalidade: 'comercializacao', anoReforma: 2026 },
    },
    itens: [
      {
        cProd: 'B2C-1',
        xProd: 'Cadeira escritório',
        ncm: '94013900',
        cfop: '6102',
        instrucao: 'Venda interestadual a consumidor final utilizando CFOP 6102.',
      },
    ],
  };
  const b2cResTxt = gerarRelatorioErpResumidoTxt(payloadB2C);
  const b2cDetTxt = gerarRelatorioErpDetalhadoTxt(payloadB2C);
  assert.ok(b2cResTxt.includes('| 6108'));
  assert.ok(b2cResTxt.includes('INSTRUÇÃO ERP: Venda interestadual a consumidor final utilizando CFOP 6108.'));
  assert.ok(b2cDetTxt.includes('Parâmetro / Código a Gravar no ERP: 6108'));
  assert.ok(b2cDetTxt.includes('PARECER TÉCNICO DE CADASTRO:\nVenda interestadual a consumidor final utilizando CFOP 6108.'));
});

test('E2-3: Fim do State Leak CPC 16 na Aba 04, Alerta IE ISENTO na Aba 00 (JSDOM 0 act), CSV Carga ERP Nunca Vazio e DEP-1', async () => {
  // 1) State Leak CPC 16 na Aba 04: custo de Pão Francês (R$ 197,10 / 18) jamais vaza para Cadeira giratória (94013900)
  const itemPaoEntrada = {
    codigoProduto: 'PAO-01',
    descricao: 'Pão francês tradicional',
    ncm: '19059010',
    custoCpc16: {
      valorProdutoLiquido: 197.1,
      quantidade: 18,
      freteNfe: 0,
      seguroNfe: 0,
      outrasDespesasNfe: 0,
      freteCteFob: 0,
      tributosNaoRecuperaveis: { total: 0, ipi: 0, icmsSt: 0, difalOuAntecipacao: 0, icmsDesoneradoOuEstorno: 0, ibsCbsNaoRecuperavel: 0 },
      creditosRecuperaveis: { total: 0, icmsNfe: 0, icmsCte: 0, icmsTotal: 0, pisCofinsNfe: 0, pisCofinsCte: 0, pisCofinsTotal: 0, ipi: 0, ibs: 0, cbs: 0 },
      cmvLiquidoTotal: 197.1,
      cmvLiquidoUnitario: 10.95,
    },
  };

  assert.equal(normalizarDescricaoCpc16('  PÃO Francês   Tradicional '), 'pao frances tradicional');
  assert.equal(
    gerarChaveCanonicaCustoCpc16({ codigo: 'pao-01', ncm: '1905.90.10', descricao: 'Pão Francês' }),
    'PAO-01|19059010|pao frances'
  );

  const vinculoMesmoProduto = resolverVinculoItemLoteAtivo({
    textoAtivo: 'Pao frances tradicional',
    ncmAtivo: '1905.90.10',
    itemLoteSelecionado: itemPaoEntrada,
  });
  assert.equal(vinculoMesmoProduto.vinculado, true);
  assert.equal(vinculoMesmoProduto.custoCpc16?.valorProdutoLiquido, 197.1);
  assert.equal(vinculoMesmoProduto.custoCpc16?.quantidade, 18);

  const vinculoOutroProduto = resolverVinculoItemLoteAtivo({
    textoAtivo: 'Cadeira giratória executiva',
    ncmAtivo: '9401.39.00',
    itemLoteSelecionado: itemPaoEntrada,
  });
  assert.equal(vinculoOutroProduto.vinculado, false);
  assert.equal(vinculoOutroProduto.custoCpc16, undefined, 'Custo CPC 16 não pode vazar ao trocar de produto');
  assert.equal(vinculoOutroProduto.saneamentoNcm, undefined);

  // 2) Alerta IE: ISENTO na Aba 00 (helper puro + renderização JSDOM sem avisos act)
  const { default: CadastroEmpresas, deveAlertarIeIsentoPr } = await import(
    '../components/CadastroEmpresas.tsx'
  );
  assert.equal(deveAlertarIeIsentoPr({ uf: 'PR', inscricaoEstadual: 'ISENTO' }), true);
  assert.equal(deveAlertarIeIsentoPr({ uf: 'PR', inscricaoEstadual: '' }), true);
  assert.equal(deveAlertarIeIsentoPr({ uf: 'PR', inscricaoEstadual: '90123456-78' }), false);
  assert.equal(deveAlertarIeIsentoPr({ uf: 'SP', inscricaoEstadual: 'ISENTO' }), false);
  assert.equal(
    deveAlertarIeIsentoPr({
      uf: 'PR',
      inscricaoEstadual: 'ISENTO',
      cnaePrincipal: { codigo: '6920601', descricao: 'Atividades de contabilidade' },
    }),
    false
  );

  const envDom = montarJsdom();
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/api/empresas')) {
        return new Response(
          JSON.stringify({
            sucesso: true,
            empresas: [
              {
                id: 'emp-pr-isento',
                cnpj: '11222333000181',
                razaoSocial: 'Comércio PR Sem IE Ltda',
                inscricaoEstadual: 'ISENTO',
                uf: 'PR',
                municipioIbge: '4106902',
                perfis: [],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/motor-v4')) {
        return new Response(JSON.stringify({ sucesso: true, politica: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const rootEl = envDom.dom.window.document.getElementById('e2-root');
    const root = createRoot(rootEl);

    await act(async () => {
      root.render(React.createElement(CadastroEmpresas));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const alertaAtiva = rootEl.querySelector('[data-testid="alerta-ie-isento-pr"]');
    const alertaForm = rootEl.querySelector('[data-testid="alerta-ie-isento-pr-form"]');
    assert.ok(alertaAtiva, 'Deve exibir alerta orientativo para empresa ativa PR com IE = ISENTO');
    assert.ok(alertaForm, 'Deve exibir alerta orientativo no formulário PR com IE vazia/ISENTO');
    assert.match(alertaAtiva.textContent || '', /Art\. 113 RICMS\/PR.*Rejeição SEFAZ 232\/805/i);
    assert.equal(alertaAtiva.getAttribute('role'), 'status');

    // Não bloqueia botão de envio
    const btnSalvar = rootEl.querySelector('button[type="submit"]');
    assert.equal(btnSalvar?.disabled, false);

    await act(async () => {
      root.unmount();
    });
    assert.equal(envDom.actWarnings.length, 0, `Avisos act detectados: ${envDom.actWarnings.join('; ')}`);
    assert.equal(envDom.errosReact.length, 0, `Erros React detectados: ${envDom.errosReact.join('; ')}`);
  } finally {
    globalThis.fetch = origFetch;
    envDom.limpar();
  }

  // 3) CSV de Carga ERP nunca vazio (0 bytes proibido) + UTF-8 BOM + anti-Formula Injection
  const relVazio = consolidarRelatorioDePara([], {
    trilha: 'LOTE_CADASTRO',
    operacao: {
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
    },
  });
  const csvVazio = gerarCsvCargaErpDePara(relVazio, { motivoSemItens: '=CMD|" /C calc"' });
  assert.ok(Buffer.byteLength(csvVazio, 'utf8') > 0);
  assert.ok(csvVazio.startsWith('\uFEFF'), 'CSV deve iniciar com UTF-8 BOM');
  assert.ok(csvVazio.includes('STATUS_CARGA'));
  assert.ok(csvVazio.includes('SEM_ITENS_HOMOLOGADOS_PARA_CARGA'));
  assert.ok(csvVazio.includes("'=CMD"), 'Proteção anti-Formula Injection deve prefixar apóstrofo');

  // Também com itens existentes porém nenhum homologado (CONFORME)
  const itemAlerta = construirItemDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'PEND-1',
    descricaoProduto: 'Camiseta malha algodão',
    ncmAtual: '61091000',
    ncmValidoSiscomex: true,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    anoCalendario: 2026,
    ds,
    reforma,
    marcoLegal: marco,
  });
  const relSemHomologados = consolidarRelatorioDePara([itemAlerta], {
    trilha: 'SAIDA_ERP',
    operacao: {
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
    },
  });
  const csvFiltrado = gerarCsvCargaErpDePara(relSemHomologados, { apenasHomologados: true });
  assert.ok(csvFiltrado.includes('SEM_ITENS_HOMOLOGADOS_PARA_CARGA'));

  // 4) DEP-1 estático nos arquivos alterados da camada lib/
  for (const rel of [
    'lib/fiscal/de-para/aliquotas-vigentes.ts',
    'lib/fiscal/de-para/regras-desconformidade.ts',
    'lib/fiscal/de-para/builder-de-para.ts',
    'lib/relatorio-de-para-csv.ts',
    'lib/relatorio-erp.ts',
  ]) {
    const src = await fs.readFile(path.join(process.cwd(), rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src), `${rel} viola DEP-1 importando node:*`);
    assert.ok(!/from\s+['"](?:@\/|\.\.\/)*(?:components|app)\//.test(src), `${rel} viola DEP-1 importando UI/app`);
  }
});
