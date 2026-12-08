import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="e5-root"></div></body></html>', {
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
    Blob: g.Blob,
    URL: g.URL,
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
  if (w.URL) {
    w.URL.createObjectURL = () => 'blob:http://localhost/e5-mock';
    w.URL.revokeObjectURL = () => {};
    g.URL = w.URL;
  }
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
      g.Blob = prevEnv.Blob;
      g.URL = prevEnv.URL;
      dom.window.close();
    },
  };
}

function criarFetchMockPublico(handlersApi = {}) {
  return async (u, init) => {
    let url = String(typeof u === 'string' ? u : u?.url || '');
    if (url.includes('?v=')) url = url.split('?v=')[0];
    const pathClean = url.replace(/^https?:\/\/[^/]+/, '');

    if (handlersApi[pathClean]) {
      return handlersApi[pathClean](url, init);
    }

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
          servicos: {
            regimeRegular: { online: false },
            simplesNacional: { online: false },
            danfse: { online: false },
          },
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
}

function digitarCampo(w, el, valor) {
  const proto =
    el.tagName === 'TEXTAREA'
      ? w.HTMLTextAreaElement
      : el.tagName === 'SELECT'
        ? w.HTMLSelectElement
        : w.HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, valor);
  const ev =
    w.InputEvent && el.tagName !== 'SELECT'
      ? new w.InputEvent('input', { bubbles: true, data: valor, inputType: 'insertReplacementText' })
      : new w.Event('input', { bubbles: true });
  el.dispatchEvent(ev);
  el.dispatchEvent(new w.Event('change', { bubbles: true }));
}

function selecionarCampo(w, sel, valor) {
  Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value').set.call(sel, valor);
  sel.dispatchEvent(new w.Event('change', { bubbles: true }));
}

// ============================================================================
// E5-1 (ABA 1): PainelEnquadramentoV4Card — 3 Dimensoes, XML x Juridico e 2 Caminhos
// ============================================================================

test('E5-1 Aba 1 PainelEnquadramentoV4Card: separacao XML tecnico x merito juridico, 3 dimensoes e Caminho 1/2', async () => {
  const env = montarJsdom();
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const mod = await import('../components/auditoria/PainelEnquadramentoV4Card.tsx');
    const PainelEnquadramentoV4Card = mod.default;
    const { PORTELA_DECISAO_V4_PARAMETRIZAR_KEY } = mod;

    // NF-e com erro tecnico XML (chave 44 digitos com DV invalido + CST 000 divergente de cClassTrib 200003)
    // mas item de merito juridico CONDICIONADA (04012010 Leite UHT)
    const invoiceMock = {
      tipoDocumento: 'XML',
      integridadeDocumental: {
        status: 'AUTORIZADA',
        cStat: '100',
        autorizada: true,
      },
      identificacao: {
        chaveAcesso: '41270312345678000195550010000001231000001230', // DV alterado propositalmente para falhar Mod 11
        numero: '123',
        serie: '1',
        dataEmissao: '2027-03-15T10:00:00-03:00',
        naturezaOperacao: 'VENDA DE MERCADORIA',
        modelo: '55',
        finNFe: '1',
      },
      emitente: {
        cnpj: '12345678000195',
        nome: 'Laticinios Origem Ltda',
        uf: 'PR',
        crt: '3',
      },
      destinatario: {
        cnpj: '98765432000188',
        nome: 'Mercado Destinatario Ltda',
        uf: 'PR',
      },
      resumoFinanceiro: {
        vProdTotal: 1000,
        vNF: 1000,
      },
      totalItens: 1,
      itens: [
        {
          index: 1,
          cProd: 'LEITE-UHT-1L',
          xProd: 'Leite UHT Integral 1L',
          ncm: '04012010',
          ncmValidoSiscomex: true,
          cfop: '5102',
          uCom: 'UN',
          qCom: 100,
          vUnCom: 10,
          vProd: 1000,
          sensivelParaAuditoria: true,
          tributos: {
            cstIcms: '00',
            vICMS: 180,
            cstPis: '01',
            vPIS: 0,
            vCOFINS: 0,
            cstIbsCbs: '000', // diverge de 200003 propositalmente
            cClassTrib: '200003',
            vIBS: 10,
            vCBS: 88,
          },
        },
      ],
    };

    const chamadasCaminho1 = [];
    const chamadasCaminho2 = [];

    const host = env.w.document.getElementById('e5-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(PainelEnquadramentoV4Card, {
          invoice: invoiceMock,
          regimeAdquirente: 'Lucro Real',
          crtDestinatario: '3',
          destinacaoPadrao: 'comercializacao',
          statusExtincaoRtc: 'AGUARDANDO_EXTINCAO',
          onEnviarCaminho1Cpc16: (itens, ctx) => chamadasCaminho1.push({ itens, ctx }),
          onEnviarCaminho2Erp: (itens, ctx) => chamadasCaminho2.push({ itens, ctx }),
        })
      );
    });

    const badgeXml = host.querySelector('[data-testid="badge-conformidade-tecnica-xml"]');
    assert.equal(badgeXml?.textContent?.trim(), 'XML: INCONSISTENCIA_TECNICA_XML');
    assert.ok(host.querySelector('[data-testid="lista-achados-tecnicos-xml"]'));
    assert.ok(/Chave 44d inv[aá]lida/i.test(host.textContent || ''));

    // Enquadramento juridico permanece visivel e classificado como CONDICIONADA (nao apagado pelo erro XML)
    const dim1 = host.querySelector('[data-testid="dimensao-1-xml-fornecedor"]');
    const dim2 = host.querySelector('[data-testid="dimensao-2-enquadramento-v4"]');
    const dim3 = host.querySelector('[data-testid="dimensao-3-ciclo-credito"]');
    assert.ok(dim1 && dim2 && dim3, 'As 3 dimensoes visuais devem estar renderizadas');
    assert.ok(
      dim1.textContent.includes('DECLARADO (evidência operacional, não verdade jurídica)'),
      'Dimensao 1 deve carimbar XML como DECLARADO operacional'
    );

    const badgeStatusV4 = host.querySelector('[data-testid="badge-status-enquadramento-v4"]');
    assert.equal(badgeStatusV4?.textContent?.trim(), 'CONDICIONADA');

    // Expansao de hipoteses descartadas / predicados pendentes
    const btnHip = host.querySelector('[data-testid="btn-toggle-hipoteses-v4"]');
    assert.equal(btnHip?.getAttribute('aria-expanded'), 'false');
    await act(async () => {
      btnHip.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(btnHip?.getAttribute('aria-expanded'), 'true');
    assert.ok(dim2.textContent.includes('destinadoAlimentacaoHumana'));

    // Dimensao 3 com os 5 tributos
    for (const trib of ['ICMS', 'IPI', 'PIS_COFINS', 'IBS', 'CBS']) {
      assert.ok(dim3.textContent.includes(trib), `Dimensao 3 deve listar tributo ${trib}`);
    }

    // Dispara Caminho 1 e Caminho 2
    const btnC1 = host.querySelector('[data-testid="btn-caminho1-cpc16"]');
    const btnC2 = host.querySelector('[data-testid="btn-caminho2-erp"]');
    assert.equal(btnC1?.style.minHeight, '44px');
    assert.equal(btnC2?.style.minHeight, '44px');

    await act(async () => {
      btnC1.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      btnC2.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });

    assert.equal(chamadasCaminho1.length, 1);
    assert.equal(chamadasCaminho2.length, 1);
    assert.equal(chamadasCaminho2[0].ctx.status, 'CONDICIONADA');
    assert.equal(chamadasCaminho2[0].ctx.cClassTrib, null, 'DEP-6: CONDICIONADA nao propaga codigo definitivo');

    const gravadoStorage = JSON.parse(
      env.w.sessionStorage.getItem(PORTELA_DECISAO_V4_PARAMETRIZAR_KEY) || 'null'
    );
    assert.equal(gravadoStorage?.status, 'CONDICIONADA');

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
    assert.equal(env.errosReact.length, 0);
  } finally {
    env.restore();
  }
});

// ============================================================================
// E5-2 (ABA 2): AuditoriaErpV4Panel — Preset Dominio, Quarentena, 6 Classes,
// Perguntas Familia, Diff Seguro Anti-Formula/Anti-XSS & Reimportacao
// ============================================================================

test('E5-2 Aba 2 AuditoriaErpV4Panel: preset Dominio, quarentena, perguntas, diff CSV seguro, HTML esc() e reimportacao', async () => {
  const env = montarJsdom();
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const mod = await import('../components/lote/AuditoriaErpV4Panel.tsx');
    const AuditoriaErpV4Panel = mod.default;

    // CSV no layout Dominio Sistemas com:
    // - ERP_MAIS_BENEFICO (ERP-01 suco com 200034 sem prova)
    // - INDETERMINADO -> promovido para AUTO apos responder as perguntas da familia 04012010 com prova
    // - ERP_MAIS_ONEROSO (ERP-02 + payload XSS/Formula Injection para testar esc() e CSV)
    // - CODIGO_INEXISTENTE_OU_VENCIDO (ERP-03 cClassTrib 200999)
    // - NCM_SUSPEITA (ERP-04 Bolo de chocolate em NCM 19059010)
    // - Linha corrompida na quarentena
    const csvDominio = [
      'COD_PRODUTO;DESC_PRODUTO;NCM;CST_IBS_CBS;CCLASSTRIB;FATURAMENTO_ANUAL',
      'ERP-LEITE-01;Leite UHT Integral 1L <script>alert(1)</script>;04012010;000;000001;100000,00',
      'ERP-SUCO-02;Suco nectar laranja;20091200;200;200034;80000,00',
      'ERP-INEX-03;Acucar cristal;17019900;200;200999;50000,00',
      'ERP-NCM-04;Bolo de chocolate recheado;19059010;200;200034;40000,00',
      "=cmd|'/C calc'!A0;Produto Formula Segura <img src=x onerror=alert(2)>;84713012;200;200034;30000,00",
      ';Sem codigo para quarentena;04012010;000;000001;1000,00',
    ].join('\n');

    const host = env.w.document.getElementById('e5-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(AuditoriaErpV4Panel, {
          csvInicial: csvDominio,
          layoutInicialId: 'LAYOUT_DOMINIO_SISTEMAS_V1',
          empresaId: 'EMP-DOM-E5',
          empresaNome: 'Empresa <script>alert("emp")</script>',
          regimeEmpresa: 'LUCRO_REAL',
          dataFatoGerador: '2027-03-15',
        })
      );
    });

    // Verificar quarentena
    const btnQuar = host.querySelector('[data-testid="btn-toggle-quarentena-v4"]');
    assert.ok(btnQuar?.textContent.includes('Quarentena (1)'), 'Deve detectar 1 linha em quarentena');
    await act(async () => {
      btnQuar.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const tblQuar = host.querySelector('[data-testid="tabela-quarentena-v4"]');
    assert.ok(tblQuar?.textContent.includes('Sem codigo para quarentena'));

    // Verificar KPIs das 6 classes
    for (const cl of [
      'ERP_MAIS_BENEFICO',
      'ERP_MAIS_ONEROSO',
      'CODIGO_INEXISTENTE_OU_VENCIDO',
      'NCM_SUSPEITA',
      'INDETERMINADO',
      'CONVERGENTE',
    ]) {
      const kpiBtn = host.querySelector(`[data-testid="kpi-classe-${cl}"]`);
      assert.ok(kpiBtn, `KPI da classe ${cl} deve existir`);
      assert.equal(kpiBtn.style.minHeight, '44px');
      assert.ok(kpiBtn.textContent.includes('R$'), `KPI ${cl} deve exibir materialidade em R$`);
    }

    // 1) Responder NAO_SEI na primeira pergunta da familia 04012010 -> continua INDETERMINADO
    const filaDiv = host.querySelector('[data-testid="fila-perguntas-familia-v4"]');
    const cardLeite = [...filaDiv.querySelectorAll('[data-testid^="card-pergunta-"]')].find((el) =>
      el.textContent.includes('alimentação humana') || el.textContent.includes('SIF/MAPA')
    );
    assert.ok(cardLeite, 'Pergunta da familia do leite deve aparecer na fila');

    const selOpt1 = cardLeite.querySelector('select[data-testid^="select-opcao-"]');
    const btnApl1 = cardLeite.querySelector('button[data-testid^="btn-aplicar-pergunta-"]');
    await act(async () => {
      selecionarCampo(env.w, selOpt1, 'NAO_SEI');
    });
    await act(async () => {
      btnApl1.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });

    const linhaLeiteAposNaoSei = host.querySelector('[data-testid="linha-erp-ERP-LEITE-01"]');
    assert.ok(linhaLeiteAposNaoSei?.textContent.includes('CONDICIONADA'));

    // 2) Responder com prova documental todas as perguntas da familia 04012010 -> promove ERP-LEITE-01 para AUTO (200/200003)
    for (let passo = 0; passo < 3; passo++) {
      const cardsAtuais = [...host.querySelectorAll('[data-testid^="card-pergunta-"]')];
      const cardAlvo = cardsAtuais.find((el) => el.getAttribute('data-testid')?.includes('FAM-0401-'));
      if (!cardAlvo) break;
      const selOpt = cardAlvo.querySelector('select[data-testid^="select-opcao-"]');
      const selEv = cardAlvo.querySelector('select[data-testid^="select-evidencia-"]');
      const inpEv = cardAlvo.querySelector('input[data-testid^="input-evidencia-"]');
      const btnApl = cardAlvo.querySelector('button[data-testid^="btn-aplicar-pergunta-"]');

      await act(async () => {
        selecionarCampo(env.w, selOpt, 'SIM');
        selecionarCampo(env.w, selEv, 'DOCUMENTAL');
        digitarCampo(env.w, inpEv, 'LAUDO-SIF-MAPA-0401.pdf');
      });
      await act(async () => {
        btnApl.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      });
    }

    const linhaLeitePromovida = host.querySelector('[data-testid="linha-erp-ERP-LEITE-01"]');
    assert.ok(
      linhaLeitePromovida?.textContent.includes('AUTO') &&
        linhaLeitePromovida?.textContent.includes('200/200003'),
      `Leite com prova documental deve promover para AUTO 200/200003; obtido: ${linhaLeitePromovida?.textContent}`
    );

    // 3) Aprovar manualmente ERP-LEITE-01 (AUTO) e formula-item (para testar anti-Formula Injection)
    // deixando ERP-SUCO-02 pendente (deve sair em excluidosPorPendencia)
    await act(async () => {
      digitarCampo(env.w, host.querySelector('[data-testid="input-responsavel-nome"]'), 'Contadora Maria');
      digitarCampo(env.w, host.querySelector('[data-testid="input-responsavel-crc"]'), 'PR-998877/O');
      digitarCampo(
        env.w,
        host.querySelector('[data-testid="input-aprovacao-justificativa"]'),
        'Laudo <script>alert(3)</script> validado'
      );
      digitarCampo(
        env.w,
        host.querySelector('[data-testid="input-aprovacao-evidencia"]'),
        'LAUDO-SIF-MAPA-0401.pdf'
      );
    });

    const btnAprovLeite = host.querySelector('[data-testid="btn-aprovar-item-ERP-LEITE-01"]');
    const btnAprovFormula = host.querySelector(`[data-testid="btn-aprovar-item-=cmd|'/C calc'!A0"]`);
    await act(async () => {
      btnAprovLeite.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      if (btnAprovFormula) {
        btnAprovFormula.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      }
    });

    const dryRunTxt = host.querySelector('[data-testid="dryrun-diff-aprovado-v4"]')?.textContent || '';
    assert.ok(dryRunTxt.includes('2 incluído(s)'), `Dry-run deve incluir os 2 aprovados: ${dryRunTxt}`);
    assert.ok(dryRunTxt.includes('3 excluído(s) por pendência'), `Dry-run deve excluir os 3 pendentes: ${dryRunTxt}`);
    assert.ok(dryRunTxt.includes('ERP-SUCO-02'));

    // 4) Validar helper CSV seguro (BOM + ; + anti-Formula Injection) e HTML seguro (esc())
    const csvSeguro = mod.gerarCsvDiffAprovadoSeguro({
      layoutDestino: 'LAYOUT_DOMINIO_SISTEMAS_V1',
      geradoEmIso: '2027-03-15T12:00:00Z',
      pacoteHashSha256: 'abc'.repeat(21) + 'a',
      itensIncluidos: [
        {
          chaveCanonica: 'EMP::*::::=cmd',
          codigoErp: "=cmd|'/C calc'!A0",
          descricao: '+PERIGO @EXEC <script>alert(1)</script>',
          classeAuditoria: 'ERP_MAIS_BENEFICO',
          responsavelNome: 'Maria',
          responsavelCrc: 'PR-123',
          aprovadoEmIso: '2027-03-15T12:00:00Z',
          justificativa: 'Justificativa <script>xss()</script>',
          evidenciaReferencia: 'DOC-1',
          alteracoes: [],
          valoresAprovados: { ncm: '04012010', cstIbsCbs: '200', cClassTrib: '200003', reducaoPct: 100 },
        },
      ],
      excluidosPorPendencia: [],
      dryRun: {
        aptoParaExportacao: true,
        totalAuditados: 1,
        totalIncluidos: 1,
        totalExcluidos: 0,
        materialidadeAprovadaReais: 100,
        alertasDryRun: [],
      },
      csvPreview: '',
    });

    assert.ok(csvSeguro.startsWith('\uFEFF'), 'CSV deve iniciar com UTF-8 BOM');
    assert.ok(csvSeguro.includes(`"'=cmd|'/C calc'!A0"`), 'CSV deve neutralizar formula iniciada por =');
    assert.ok(csvSeguro.includes(`"'+PERIGO @EXEC`), 'CSV deve neutralizar formula iniciada por +');

    const htmlSeguro = mod.gerarRelatorioDevolutivoHtmlSeguro({
      empresaNome: 'Loja <script>evil()</script>',
      auditoria: {
        empresaId: 'EMP-1',
        dataFatoGerador: '2027-03-15',
        cenarioAliquota: 'TRANSICAO_2027',
        aliquotaReferenciaPct: 8.9,
        itensOrdenados: [],
        resumoPorClasse: {
          CONVERGENTE: 0,
          ERP_MAIS_BENEFICO: 0,
          ERP_MAIS_ONEROSO: 0,
          CODIGO_INEXISTENTE_OU_VENCIDO: 0,
          NCM_SUSPEITA: 0,
          INDETERMINADO: 0,
        },
        materialidadeTotalRiscoReais: 0,
        materialidadeTotalOportunidadeReais: 0,
        familiasPerguntas: [],
        filaPerguntasAdaptativas: [],
      },
      diff: {
        layoutDestino: 'LAYOUT_DOMINIO_SISTEMAS_V1',
        geradoEmIso: '2027-03-15T12:00:00Z',
        pacoteHashSha256: 'hash123',
        itensIncluidos: [
          {
            chaveCanonica: 'k1',
            codigoErp: 'LEITE-1',
            descricao: '<script>alert("desc")</script>',
            classeAuditoria: 'INDETERMINADO',
            responsavelNome: 'Maria',
            responsavelCrc: 'PR-123',
            aprovadoEmIso: '2027-03-15T12:00:00Z',
            justificativa: '<script>alert("just")</script>',
            evidenciaReferencia: 'DOC-1',
            alteracoes: [],
            valoresAprovados: { ncm: '04012010', cstIbsCbs: '200', cClassTrib: '200003', reducaoPct: 100 },
          },
        ],
        excluidosPorPendencia: [],
        dryRun: {
          aptoParaExportacao: true,
          totalAuditados: 1,
          totalIncluidos: 1,
          totalExcluidos: 0,
          materialidadeAprovadaReais: 100,
          alertasDryRun: [],
        },
        csvPreview: '',
      },
      quarentena: [],
    });

    assert.equal(htmlSeguro.includes('<script>'), false, 'HTML Devolutivo nao pode conter <script> literal');
    assert.ok(htmlSeguro.includes('&lt;script&gt;alert(&quot;just&quot;)&lt;/script&gt;'));

    // Acionar botoes de exportacao no DOM
    await act(async () => {
      host.querySelector('[data-testid="btn-exportar-diff-csv-v4"]').dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      host.querySelector('[data-testid="btn-exportar-devolutivo-html-v4"]').dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.ok(host.querySelector('[data-testid="previews-exportacao-v4"]')?.textContent.includes('CSV pronto'));

    // 5) Conferencia de Reimportacao 100% CONFERIDA
    const csvReimportado = [
      'COD_PRODUTO;DESC_PRODUTO;NCM;CST_IBS_CBS;CCLASSTRIB',
      'ERP-LEITE-01;Leite UHT Integral 1L;04012010;200;200003',
      "=cmd|'/C calc'!A0;Produto Formula Segura;84713012;000;000001",
    ].join('\n');
    await act(async () => {
      digitarCampo(env.w, host.querySelector('[data-testid="textarea-reimportacao-v4"]'), csvReimportado);
    });
    await act(async () => {
      host.querySelector('[data-testid="btn-conferir-reimportacao-v4"]').dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const badgeReimp = host.querySelector('[data-testid="badge-reimportacao-status"]')?.textContent || '';
    assert.ok(badgeReimp.includes('100% CONFERIDO'), `Reimportacao deve retornar 100% CONFERIDO, obtido: ${badgeReimp}`);

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
    assert.equal(env.errosReact.length, 0);
  } finally {
    env.restore();
  }
});

// ============================================================================
// E5-3 (ABAS 4, 6 e 7 + GUARDAS): Parametrizar trava, Apuracao ciclo 5 tributos,
// Reforma Cobertura/Precedencia, DEP-1, DEP-6, hookcheck e 0 act() warnings
// ============================================================================

test('E5-3 Abas 4, 6 e 7 + Guardas: trava Parametrizar, ciclo credito Aba 6, governanca v4 Aba 7, DEP-1, DEP-6 e hookcheck', async () => {
  const env = montarJsdom();
  try {
    globalThis.fetch = criarFetchMockPublico();
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');

    // ---- 1. Aba 6 · ApuracaoAssistidaRfb: ciclo 5 tributos + simulador eventos append-only ----
    {
      const ApuracaoAssistidaRfb = (await import('../components/ApuracaoAssistidaRfb.tsx')).default;
      const host = env.w.document.createElement('div');
      env.w.document.body.appendChild(host);
      const root = createRoot(host);

      await act(async () => {
        root.render(React.createElement(ApuracaoAssistidaRfb));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 60));
      });

      const tabelaCiclo = host.querySelector('[data-testid="tabela-ciclo-credito-tributos"]');
      assert.ok(tabelaCiclo, 'Aba 6 deve exibir tabela do ciclo por tributo');
      for (const trib of ['ICMS', 'IPI', 'PIS_COFINS', 'IBS', 'CBS']) {
        assert.ok(host.querySelector(`[data-testid="linha-ciclo-${trib}"]`), `Linha ${trib} deve existir`);
      }

      const linhasTrilhaAntes = host.querySelectorAll('[data-testid="trilha-ciclo-credito-append-only"] tbody tr').length;
      const btnDev = host.querySelector('[data-testid="btn-evento-devolucao-parcial"]');
      assert.equal(btnDev?.style.minHeight, '44px');
      await act(async () => {
        btnDev.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      });
      const linhasTrilhaDepois = host.querySelectorAll('[data-testid="trilha-ciclo-credito-append-only"] tbody tr').length;
      assert.ok(linhasTrilhaDepois > linhasTrilhaAntes, 'Evento DEVOLUCAO_PARCIAL deve incrementar trilha append-only');

      const btnCancel = host.querySelector('[data-testid="btn-evento-cancelamento"]');
      await act(async () => {
        btnCancel.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      });
      assert.ok(
        host.querySelector('[data-testid="linha-ciclo-CBS"]')?.textContent.includes('ESTORNADO_GLOSADO'),
        'Cancelamento deve transicionar CBS para ESTORNADO_GLOSADO'
      );

      await act(async () => {
        root.unmount();
      });
      host.remove();
    }

    // ---- 2. Aba 7 · Reforma: painel recolhivel Cobertura & Precedencia Art. 7o-A ----
    {
      const ReformaTab = (await import('../components/Reforma.tsx')).default;
      const host = env.w.document.createElement('div');
      env.w.document.body.appendChild(host);
      const root = createRoot(host);

      await act(async () => {
        root.render(React.createElement(ReformaTab));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 80));
      });

      const btnGov = host.querySelector('[data-testid="btn-toggle-governanca-v4"]');
      assert.ok(btnGov, 'Botao Governanca v4 deve existir na Aba 7');
      assert.equal(btnGov.getAttribute('aria-expanded'), 'false');
      assert.equal(btnGov.style.minHeight, '44px');

      await act(async () => {
        btnGov.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      });
      assert.equal(btnGov.getAttribute('aria-expanded'), 'true');
      const cardGovTxt = host.querySelector('[data-testid="card-governanca-v4-reforma"]')?.textContent || '';
      assert.ok(cardGovTxt.includes('CERTIFICADA') && cardGovTxt.includes('PARCIAL'));
      assert.ok(cardGovTxt.includes('REVISAO_OBRIGATORIA') && cardGovTxt.includes('Art. 7º-A'));

      await act(async () => {
        root.unmount();
      });
      host.remove();
    }

    // ---- 3. Aba 4 · Parametrizar: selo e trava de definitivo para ERP via sessionStorage ----
    {
      const { PORTELA_DECISAO_V4_PARAMETRIZAR_KEY } = await import(
        '../components/auditoria/PainelEnquadramentoV4Card.tsx'
      );
      const Parametrizar = (await import('../components/Parametrizar.tsx')).default;

      env.w.sessionStorage.setItem(
        PORTELA_DECISAO_V4_PARAMETRIZAR_KEY,
        JSON.stringify({
          status: 'CONDICIONADA',
          cst: null,
          cClassTrib: null,
          reducaoPct: 100,
          nivelCobertura: 'CERTIFICADA',
          predicadosPendentes: [
            {
              atributo: 'destinadoAlimentacaoHumana',
              evidenciaMinima: 'DOCUMENTAL',
              perguntaSugerida: 'Confirma alimentacao humana?',
            },
          ],
          motivoFinal: 'Pendente comprovacao documental.',
          contextoHash: 'hash-condicionada',
          codigoProduto: 'LEITE-1',
          descricao: 'Leite UHT',
          ncm: '04012010',
          geradoEmIso: '2027-03-15T12:00:00Z',
        })
      );

      const host1 = env.w.document.createElement('div');
      env.w.document.body.appendChild(host1);
      const root1 = createRoot(host1);

      await act(async () => {
        root1.render(React.createElement(Parametrizar));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 80));
      });

      const badgeCond = host1.querySelector('[data-testid="badge-status-decisao-v4-param"]');
      const trava = host1.querySelector('[data-testid="trava-definitivo-erp-v4"]');
      const inputDef = host1.querySelector('[data-testid="input-definitivo-erp-v4"]');
      assert.equal(badgeCond?.textContent?.trim(), 'CONDICIONADA');
      assert.ok(trava, 'Deve exibir trava bloqueando marcacao definitiva para ERP');
      assert.equal(inputDef?.disabled, true, 'Checkbox definitivo para ERP deve permanecer disabled com pendencia');

      await act(async () => {
        root1.unmount();
      });
      host1.remove();

      // Remontar com AUTO sem pendencias -> libera checkbox
      env.w.sessionStorage.setItem(
        PORTELA_DECISAO_V4_PARAMETRIZAR_KEY,
        JSON.stringify({
          status: 'AUTO',
          cst: '200',
          cClassTrib: '200003',
          reducaoPct: 100,
          nivelCobertura: 'CERTIFICADA',
          predicadosPendentes: [],
          motivoFinal: 'Enquadramento AUTO confirmado com prova documental.',
          contextoHash: 'hash-auto',
          codigoProduto: 'LEITE-1',
          descricao: 'Leite UHT',
          ncm: '04012010',
          geradoEmIso: '2027-03-15T12:05:00Z',
        })
      );

      const host2 = env.w.document.createElement('div');
      env.w.document.body.appendChild(host2);
      const root2 = createRoot(host2);
      await act(async () => {
        root2.render(React.createElement(Parametrizar));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 80));
      });

      const inputDefAuto = host2.querySelector('[data-testid="input-definitivo-erp-v4"]');
      assert.equal(host2.querySelector('[data-testid="badge-status-decisao-v4-param"]')?.textContent?.trim(), 'AUTO');
      assert.equal(host2.querySelector('[data-testid="trava-definitivo-erp-v4"]'), null);
      assert.equal(inputDefAuto?.disabled, false, 'Decisao AUTO sem pendencias deve habilitar definitivo para ERP');

      await act(async () => {
        root2.unmount();
      });
      host2.remove();
    }

    // ---- 4. Guardas estaticas DEP-1 e hookcheck ----
    for (const arq of [
      'components/auditoria/PainelEnquadramentoV4Card.tsx',
      'components/lote/AuditoriaErpV4Panel.tsx',
      'components/AuditoriaEntrada.tsx',
      'components/Lote.tsx',
      'components/Parametrizar.tsx',
      'components/ApuracaoAssistidaRfb.tsx',
      'components/Reforma.tsx',
    ]) {
      const src = await fs.readFile(arq, 'utf8');
      assert.equal(
        /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src),
        false,
        `${arq} viola DEP-1 ao importar modulo node:*`
      );
    }

    for (const dir of ['components', 'app', 'lib/hooks']) {
      const r = spawnSync(process.execPath, ['scripts/hookcheck.mjs', dir], { encoding: 'utf8' });
      assert.equal(r.status, 0, `hookcheck falhou em ${dir}:\n${r.stdout}\n${r.stderr}`);
    }

    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
    assert.equal(env.errosReact.length, 0, `Zero erros React: ${env.errosReact.join(' | ')}`);
  } finally {
    env.restore();
  }
});
