import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { JSDOM } from 'jsdom';

function criarLoteCompletoMock() {
  const loteId = '99999999-1111-4222-8333-444444444444';
  const estabId = '88888888-1111-4222-8333-444444444444';

  const itens = [];
  const parcelas = [];
  const memorias = [];

  for (let i = 1; i <= 28; i++) {
    const itemId = `item-${String(i).padStart(3, '0')}`;
    const parcId = `parc-${String(i).padStart(3, '0')}`;
    const status =
      i === 1
        ? 'ELEGIVEL'
        : i === 2
          ? 'ELEGIVEL_PARCIAL'
          : i === 3
            ? 'INELEGIVEL'
            : i === 4
              ? 'PENDENTE_ANALISE'
              : 'ELEGIVEL';
    const motivo =
      status === 'ELEGIVEL'
        ? 'ELEGIVEL_INTEGRAL_9_25'
        : status === 'ELEGIVEL_PARCIAL'
          ? 'ELEGIVEL_PARCIAL_RATEIO_9_25'
          : status === 'INELEGIVEL'
            ? 'GLOSA_TERCEIRO_IND_PROP_2'
            : 'PENDENTE_DOC_FISCAL';
    const regraId =
      status === 'ELEGIVEL' || status === 'ELEGIVEL_PARCIAL'
        ? 'CBS_EST_001'
        : status === 'PENDENTE_ANALISE'
          ? 'CBS_EST_005'
          : 'CBS_EST_004';

    itens.push({
      id: itemId,
      estabelecimento_id: estabId,
      id_item_sku: `SKU-${String(i).padStart(3, '0')}`,
      descricao_item: `Mercadoria Teste ${i}`,
      ncm: '84821010',
      tipo_item_sped: '00',
      unidade_medida: i === 2 ? 'L' : 'UN',
      custo_total_irpj: '1000.00',
    });

    parcelas.push({
      id: parcId,
      inventario_item_id: itemId,
      origem_aquisicao: i === 2 ? 'IMPORTADO' : 'NACIONAL',
      modalidade_aliquota: i === 2 ? 'AD_REM' : 'AD_VALOREM',
      chave_doc: i === 4 ? null : '41261000842602000277550040004033001047846354',
      custo_irpj_parcela: '1000.00',
      pct_elegivel_abertura: status === 'ELEGIVEL_PARCIAL' ? '0.50' : '1',
      status_elegibilidade: status,
      motivo_classificacao: motivo,
      regra_id_aplicada: regraId,
      alerta_processo_sem_transito: i === 1,
    });

    memorias.push({
      parcela_id: parcId,
      sku: `SKU-${String(i).padStart(3, '0')}`,
      unidade: i === 2 ? 'L' : 'BRL',
      v_tot: '1000.00',
      est_imp: status === 'INELEGIVEL' ? '1000.00' : '0.00',
      v_elegivel: status === 'INELEGIVEL' || status === 'PENDENTE_ANALISE' ? '0.00' : i === 2 ? '500.0000' : '1000.00',
      cbs_total_legal: status === 'INELEGIVEL' || status === 'PENDENTE_ANALISE' ? '0.00' : '92.50',
      status_elegibilidade: status,
      motivo_detalhado: motivo,
      regra_id: regraId,
      alerta_processo_sem_transito: i === 1,
    });
  }

  return {
    sucesso: true,
    lote: {
      id: loteId,
      empresa_id: 'emp-ui-test',
      cnpj_matriz: '80815574000157',
      pa_competencia: '022027',
      tipo_escrit: '0',
      num_rec_anterior: null,
      regime_cbs_2027: 'REGULAR',
      regime_irpj_2026: 'LUCRO_REAL',
      cod_inc_trib_2026: 1,
      metodo_custeio: 'PEPS',
      possui_custos_integrados: true,
      dt_inventario: '2026-12-31',
      dt_transmissao_prevista: '2027-03-15',
      dt_transmissao_efetiva: null,
      ja_transmitiu_f150: false,
      status_lote: 'APURADO',
      versao_normas: '2.0.0-normativo',
      rfb_sqlite_sha256: 'b'.repeat(64),
      content_hash_sha256: 'c'.repeat(64),
      credito_legal_total: '2497.50',
      credito_escriturado_total: '2497.50',
      diferenca_arredondamento: '0.00',
      credito_contingente_judicial: '150.00',
      aprovado_por: null,
      aprovado_em: null,
      created_at: '2027-02-01T00:00:00Z',
      updated_at: '2027-02-01T00:00:00Z',
    },
    estabelecimentos: [
      { id: estabId, cnpj_estabelecimento: '80815574000157', uf: 'PR', is_matriz: true },
    ],
    itens,
    parcelas,
    detalhesImportacao: [],
    composicoes: [],
    processos: [
      {
        num_proc: '00011122220264047000',
        ind_proc: '1',
        transito_em_julgado: false,
        desc_dec_jud: 'Mandado sem trânsito',
      },
    ],
    eventos: [],
    agrupamentosF150: [
      {
        id: 'agr-brl',
        estabelecimento_id: estabId,
        desc_est: '1',
        modalidade_aliquota: 'AD_VALOREM',
        unidade_medida_grupo: 'BRL',
        cod_cta: '1.1.04.01.001',
        cst_pis: '50',
        aliq_pis: '1.6500',
        cst_cofins: '50',
        aliq_cofins: '7.6000',
        vl_tot_est: '25000.00',
        est_imp: '0.00',
        vl_bc_est: '25000.00',
        vl_bc_men_est: '2083.33',
        vl_cred_pis: '34.38',
        vl_cred_cofins: '158.33',
        credito_legal_apurado: '2312.50',
        credito_escriturado: '2312.52',
        diferenca_arredondamento: '-0.02',
      },
      {
        id: 'agr-adrem',
        estabelecimento_id: estabId,
        desc_est: '21',
        modalidade_aliquota: 'AD_REM',
        unidade_medida_grupo: 'L',
        cod_cta: '1.1.04.01.002',
        cst_pis: '50',
        aliq_pis: '0.2000',
        cst_cofins: '50',
        aliq_cofins: '0.8000',
        vl_tot_est: '500.0000',
        est_imp: '0.0000',
        vl_bc_est: '500.0000',
        vl_bc_men_est: '41.67',
        vl_cred_pis: '3.08',
        vl_cred_cofins: '12.33',
        credito_legal_apurado: '185.00',
        credito_escriturado: '184.98',
        diferenca_arredondamento: '0.02',
      },
    ],
    memorias,
    cronograma12x: Array.from({ length: 12 }, (_, idx) => ({
      numero_parcela: idx + 1,
      competencia: idx + 3 <= 12 ? `${String(idx + 3).padStart(2, '0')}2027` : `${String(idx - 9).padStart(2, '0')}2028`,
      valor_parcela: '208.13',
      debito_cbs_projetado: '500.00',
      valor_utilizado: '0.00',
      valor_estornado: '0.00',
      saldo_disponivel_acumulado: '0.00',
      status_parcela: 'NAO_APROPRIADO',
    })),
    movimentacoes: [],
    auditoriaLog: [],
  };
}

function montarAmbienteUi(customFetchHandler) {
  const dom = new JSDOM('<!doctype html><html><body><div id="e6-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const actWarnings = [];

  const createdUrls = [];
  const revokedUrls = [];
  const origCreateObj = g.URL?.createObjectURL;
  const origRevokeObj = g.URL?.revokeObjectURL;

  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    localStorage: g.localStorage,
    sessionStorage: g.sessionStorage,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLSelectElement: g.HTMLSelectElement,
    HTMLButtonElement: g.HTMLButtonElement,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    CustomEvent: g.CustomEvent,
    Node: g.Node,
    Text: g.Text,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
    fetch: g.fetch,
  };

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  Object.defineProperty(g, 'localStorage', { value: w.localStorage, writable: true, configurable: true });
  Object.defineProperty(g, 'sessionStorage', { value: w.sessionStorage, writable: true, configurable: true });

  for (const k of [
    'HTMLElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'HTMLButtonElement',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'CustomEvent',
    'Node',
    'Text',
  ]) {
    if (w[k]) g[k] = w[k];
  }

  // Empresa ativa no localStorage para carregar automaticamente os lotes mockados
  w.localStorage.setItem(
    'portela_empresa_ativa_v1',
    JSON.stringify({
      id: 'emp-ui-test',
      cnpj: '80815574000157',
      razaoSocial: 'EMPRESA TESTE E6 LTDA',
      uf: 'PR',
      atualizadoEm: '2026-12-01T00:00:00Z',
      perfis: [
        {
          vigenciaInicio: '2026-01-01',
          vigenciaFim: null,
          regimeTributario: 'LUCRO_REAL',
          simplesOptanteHibrido2027: false,
        },
      ],
    })
  );

  w.HTMLAnchorElement.prototype.click = () => {};
  g.URL.createObjectURL = (blob) => {
    const url = `blob:http://localhost/${createdUrls.length + 1}-${blob?.size ?? 0}`;
    createdUrls.push(url);
    return url;
  };
  g.URL.revokeObjectURL = (url) => {
    revokedUrls.push(url);
  };
  if (w.URL) {
    w.URL.createObjectURL = g.URL.createObjectURL;
    w.URL.revokeObjectURL = g.URL.revokeObjectURL;
  }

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
  g.fetch = customFetchHandler;

  return {
    w,
    actWarnings,
    createdUrls,
    revokedUrls,
    restore() {
      g.window = prev.window;
      g.document = prev.document;
      Object.defineProperty(g, 'navigator', { value: prev.navigator, writable: true, configurable: true });
      Object.defineProperty(g, 'localStorage', { value: prev.localStorage, writable: true, configurable: true });
      Object.defineProperty(g, 'sessionStorage', { value: prev.sessionStorage, writable: true, configurable: true });
      for (const k of [
        'HTMLElement',
        'HTMLInputElement',
        'HTMLSelectElement',
        'HTMLButtonElement',
        'Event',
        'MouseEvent',
        'KeyboardEvent',
        'CustomEvent',
        'Node',
        'Text',
      ]) {
        g[k] = prev[k];
      }
      g.ResizeObserver = prev.ResizeObserver;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      console.error = prev.consoleError;
      g.fetch = prev.fetch;
      if (origCreateObj) g.URL.createObjectURL = origCreateObj;
      if (origRevokeObj) g.URL.revokeObjectURL = origRevokeObj;
      dom.window.close();
    },
  };
}

function criarRouterFetchMock() {
  const completo = criarLoteCompletoMock();
  const gestao = {
    sucesso: true,
    lote: completo.lote,
    cronograma12x: completo.cronograma12x,
    movimentacoes: [],
    eventosPosEnvio: [],
    resumo9Estados: {
      APURADO: '2497.50',
      DECLARADO: '0.00',
      NAO_APROPRIADO: '2497.50',
      APROPRIADO: '0.00',
      UTILIZADO: '0.00',
      ESTORNADO: '0.00',
      DISPONIVEL: '0.00',
      SUJEITO_PRESCRICAO: '0.00',
      EM_DISCUSSAO_JUDICIAL: '150.00',
    },
  };
  let dossieTentativas = 0;

  return async (u, init = {}) => {
    const url = String(typeof u === 'string' ? u : u?.url || '');
    const path = url.replace(/^https?:\/\/[^/]+/, '');

    if (path.startsWith('/api/estoque-cbs/lotes?')) {
      return new Response(JSON.stringify({ sucesso: true, lotes: [completo.lote], total: 1 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (path === `/api/estoque-cbs/lotes/${completo.lote.id}`) {
      return new Response(JSON.stringify(completo), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (path === `/api/estoque-cbs/lotes/${completo.lote.id}/gestao-12x`) {
      if ((init.method || 'GET').toUpperCase() === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        if (body.acao === 'REGISTRAR_UTILIZACAO') {
          gestao.cronograma12x[0].valor_utilizado = '100.00';
          gestao.cronograma12x[0].saldo_disponivel_acumulado = '108.13';
          gestao.cronograma12x[0].status_parcela = 'PARCIALMENTE_UTILIZADO';
          gestao.resumo9Estados.UTILIZADO = '100.00';
          gestao.resumo9Estados.DISPONIVEL = '108.13';
          return new Response(
            JSON.stringify({
              sucesso: true,
              resultado: { numero_parcela: 1, valor_utilizado: '100.00', saldo_disponivel_pos_lancamento: '108.13' },
              gestao,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (body.acao === 'REGISTRAR_ESTORNO_POS_ENVIO') {
          gestao.resumo9Estados.ESTORNADO = '92.50';
          gestao.eventosPosEnvio.push({
            id: 'ev-611-1',
            tipo_evento: body.tipo_evento,
            valor_fiscal_evento: body.valor_fiscal_evento,
            credito_afetado: '92.50',
            status_processamento: 'ESTORNADO',
          });
          return new Response(
            JSON.stringify({
              sucesso: true,
              resultado: { evento_id: 'ev-611-1', credito_afetado: '92.50' },
              gestao,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
      }
      return new Response(JSON.stringify(gestao), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (path.endsWith('/sped?format=json')) {
      return new Response(
        JSON.stringify({
          sucesso: true,
          espelho1980: { natBcCred: '18', vlPis: '34.38', vlCofins: '158.33', vlCredCbs: '192.71', vlCredCbsEstoque: '2312.52', linhaEspelho: '|1980|18|34,38|158,33|192,71|2312,52|', avisoPge: 'Omitido do TXT' },
          resumoLinhas: { totalF010: 1, totalF150: 2, totalF159: 0, total0500: 1, total1010: 0, total1020: 0, totalLinhas: 4 },
          alertas: [],
          processosOmitidosSemTransito: ['00011122220264047000'],
          txtConteudo: '|F010|80815574000157|\r\n|F150|18|25000,00|0,00|25000,00|2083,33|50|1,6500|34,38|50|7,6000|158,33|1|1.1.04.01.001|\r\n',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (path.endsWith('/sped')) {
      return new Response(new Uint8Array([0x7c, 0x46, 0x31, 0x35, 0x30, 0x7c]), {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=iso-8859-1' },
      });
    }
    if (path.endsWith('/dossie') && (init.method || 'GET').toUpperCase() === 'POST') {
      dossieTentativas++;
      if (dossieTentativas > 1) {
        return new Response(
          JSON.stringify({ sucesso: false, codigo: 'DOSSIE_WORM_JA_EXISTE', mensagem: 'Já selado.' }),
          { status: 409, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          sucesso: true,
          dossie: { nomeArquivoZip: 'DOSSIE_CBS_ESTOQUE_2026_80815574000157_cccccccc.zip' },
          manifesto: { total_arquivos: 23 },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } }
      );
    }
    if (path.endsWith('/dossie')) {
      return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
        status: 200,
        headers: {
          'content-type': 'application/zip',
          'content-disposition': 'attachment; filename="DOSSIE_CBS_ESTOQUE_2026_80815574000157_cccccccc.zip"',
        },
      });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

test('EST-E6-1..4 Navegacao teclado/clique 5 etapas, Saneamento+Drawer, Segregacao AD_VALOREM x AD_REM, Download ObjectURL e Gestao 12x', async () => {
  const env = montarAmbienteUi(criarRouterFetchMock());
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const CreditoEstoqueCbs = (await import('../components/CreditoEstoqueCbs.tsx')).default;

    const host = env.w.document.getElementById('e6-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(CreditoEstoqueCbs));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    // EST-E6-1: 5 abas com min-height 44px e navegação por teclado
    const tabList = host.querySelector('[role="tablist"]');
    const tabs = [...host.querySelectorAll('[role="tab"]')];
    assert.equal(tabs.length, 5);
    for (const t of tabs) {
      assert.equal(t.style.minHeight, '44px');
      assert.ok(t.getAttribute('aria-controls'));
    }

    await act(async () => {
      tabList.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true', 'ArrowRight deve ir para Etapa 2 (Saneamento)');

    // EST-E6-2: Saneamento (4 status + Crédito Potencial Recuperável + paginação > 25 + ItemDetailDrawer)
    const textoSan = host.textContent || '';
    assert.ok(textoSan.includes('Crédito Potencial Recuperável'));
    assert.ok(textoSan.includes('Exibindo 25 de 28 parcelas'));
    const btnProx = host.querySelector('[data-testid="btn-pagina-proxima-saneamento"]');
    await act(async () => {
      btnProx.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.ok((host.textContent || '').includes('Exibindo 3 de 28 parcelas'));

    // Volta para página 1 e abre ItemDetailDrawer do SKU-001
    const btnAnt = host.querySelector('[data-testid="btn-pagina-anterior-saneamento"]');
    await act(async () => {
      btnAnt.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const btnDet = host.querySelector('[data-testid="btn-detalhe-parcela-SKU-001"]');
    await act(async () => {
      btnDet.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const drawer = host.querySelector('[data-testid="conteudo-drawer-parcela"]');
    assert.ok(drawer, 'ItemDetailDrawer deve abrir com detalhes da parcela');
    assert.ok((drawer.textContent || '').includes('CBS_EST_001'));

    // Fecha drawer via Escape e verifica AD_REM no SKU-002 (unidade L, sem R$ indevido)
    await act(async () => {
      env.w.document.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    const btnDetAdRem = host.querySelector('[data-testid="btn-detalhe-parcela-SKU-002"]');
    await act(async () => {
      btnDetAdRem.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const drawerAdRem = host.querySelector('[data-testid="conteudo-drawer-parcela"]');
    assert.ok((drawerAdRem?.textContent || '').includes('500,0000 L'), 'AD_REM deve exibir unidade física no Drawer');
    await act(async () => {
      env.w.document.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // EST-E6-3: Navega via ArrowRight para Etapa 3 (Apuração & 1980)
    await act(async () => {
      tabList.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    assert.equal(tabs[2].getAttribute('aria-selected'), 'true');
    const blocoA = host.querySelector('[data-testid="bloco-a-ad-valorem"]');
    const blocoB = host.querySelector('[data-testid="bloco-b-ad-rem"]');
    const cardCont = host.querySelector('[data-testid="card-credito-contingente-judicial"]');
    assert.ok(blocoA && blocoB && cardCont);
    assert.ok((blocoB.textContent || '').includes('500,0000 L'), 'Bloco B deve manter unidade física segregada');
    const textoApur = host.textContent || '';
    assert.ok(textoApur.includes('CTN Art. 150'));
    assert.equal(/\bhomologado\b/i.test(textoApur), false, 'Nunca usar "homologado" isolado');

    // EST-E6-4a: Etapa 4 (Escrituração & Dossiê WORM + revogação ObjectURL)
    await act(async () => {
      tabs[3].dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const btnSped = host.querySelector('[data-testid="btn-baixar-sped-f150"]');
    await act(async () => {
      btnSped.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const btnSelarDossie = host.querySelector('[data-testid="btn-gerar-dossie-worm"]');
    await act(async () => {
      btnSelarDossie.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    // Segunda tentativa recebe 409 WORM e não gera banner de erro
    await act(async () => {
      btnSelarDossie.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(host.querySelector('[data-testid="banner-erro-estoque-cbs"]'), null);

    const btnBaixarZip = host.querySelector('[data-testid="btn-baixar-dossie-zip"]');
    await act(async () => {
      btnBaixarZip.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(env.createdUrls.length, 2, 'SPED e ZIP devem criar exatamente 2 ObjectURLs');
    assert.equal(env.revokedUrls.length, 2, 'Todo ObjectURL deve ser revogado imediatamente');

    // EST-E6-4b: Etapa 5 (Gestão 12x: 9 estados + utilização + estorno Art. 611)
    await act(async () => {
      tabs[4].dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const grid9 = host.querySelector('[data-testid="grid-9-estados-credito"]');
    assert.equal(grid9.querySelectorAll('[data-testid^="estado-credito-"]').length, 9);

    const btnUtil1 = host.querySelector('[data-testid="btn-utilizar-parcela-1"]');
    await act(async () => {
      btnUtil1.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.ok((host.querySelector('[data-testid="estado-credito-UTILIZADO"]').textContent || '').includes('100,00'));

    // Dispara estorno pós-envio Art. 611
    const inputEstorno = host.querySelector('[data-testid="input-valor-estorno-art611"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(env.w.HTMLInputElement.prototype, 'value').set;
      setter.call(inputEstorno, '1000.00');
      inputEstorno.dispatchEvent(new env.w.Event('input', { bubbles: true }));
      inputEstorno.dispatchEvent(new env.w.Event('change', { bubbles: true }));
    });
    const btnEstorno = host.querySelector('[data-testid="btn-registrar-estorno-art611"]');
    await act(async () => {
      btnEstorno.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.ok((host.querySelector('[data-testid="estado-credito-ESTORNADO"]').textContent || '').includes('92,50'));

    // Verifica que todo input/select renderizado tem label associada (A11y zero órfãos)
    const controles = [...host.querySelectorAll('input, select')];
    for (const ctrl of controles) {
      const id = ctrl.getAttribute('id');
      const hasLabel = id && host.querySelector(`label[for="${id}"]`);
      const hasAria = ctrl.getAttribute('aria-label') || ctrl.getAttribute('aria-labelledby');
      assert.ok(hasLabel || hasAria, `Controle sem label acessível: ${ctrl.outerHTML.slice(0, 120)}`);
    }

    // Navega de volta ao início via Home
    await act(async () => {
      tabList.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true');

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
  } finally {
    env.restore();
  }
});

test('EST-E6-5 Governanca (<250 linhas em CreditoEstoqueCbs.tsx, DEP-1, zero XSS/LLM)', async () => {
  const arquivos = [
    'components/CreditoEstoqueCbs.tsx',
    'components/estoque-cbs/estoque-cbs-formatters.ts',
    'components/estoque-cbs/useCreditoEstoqueEstado.ts',
    'components/estoque-cbs/EstoqueConfiguracaoPanel.tsx',
    'components/estoque-cbs/EstoqueSaneamentoPanel.tsx',
    'components/estoque-cbs/EstoqueApuracaoPanel.tsx',
    'components/estoque-cbs/EstoqueEscrituracaoDossiePanel.tsx',
    'components/estoque-cbs/EstoqueGestao12xPanel.tsx',
    'components/estoque-cbs/EstoqueSaneamentoDrawer.tsx',
    'components/estoque-cbs/EstoqueConciliacaoSpedPanel.tsx',
  ];

  const orqSrc = await fs.readFile('components/CreditoEstoqueCbs.tsx', 'utf8');
  const linhasOrq = orqSrc.split('\n').length;
  assert.ok(linhasOrq < 250, `CreditoEstoqueCbs.tsx deve ter < 250 linhas (atual: ${linhasOrq})`);

  const regexLlm = new RegExp('oll' + 'ama|@google/genai|GoogleGenAI|\\bgenerativelanguage\\b', 'i');
  for (const arq of arquivos) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(
      /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src),
      false,
      `${arq} viola DEP-1 ao importar node:*`
    );
    assert.equal(src.includes('dangerouslySetInnerHTML'), false, `${arq} não pode usar dangerouslySetInnerHTML`);
    assert.equal(regexLlm.test(src), false, `${arq} não pode referenciar motores LLM`);
  }
});

test('EST-E6-6 Etapa 2 em RASCUNHO: AGUARDANDO APURAÇÃO, banner Classificar e Apurar Agora, KPI zerado e saneamento em lote bloqueado', async () => {
  const loteId = '77777777-1111-4222-8333-444444444444';
  const estabId = '66666666-1111-4222-8333-444444444444';
  let apurarChamado = false;

  const estado = {
    sucesso: true,
    lote: {
      id: loteId,
      empresa_id: 'emp-ui-test',
      cnpj_matriz: '80815574000157',
      pa_competencia: '022027',
      tipo_escrit: '0',
      num_rec_anterior: null,
      regime_cbs_2027: 'REGULAR',
      regime_irpj_2026: 'LUCRO_PRESUMIDO',
      cod_inc_trib_2026: 2,
      metodo_custeio: 'PEPS',
      possui_custos_integrados: true,
      dt_inventario: '2026-12-31',
      dt_transmissao_prevista: '2027-03-15',
      dt_transmissao_efetiva: null,
      ja_transmitiu_f150: false,
      status_lote: 'RASCUNHO',
      versao_normas: '2.0.0-normativo',
      rfb_sqlite_sha256: null,
      content_hash_sha256: null,
      credito_legal_total: null,
      credito_escriturado_total: null,
      diferenca_arredondamento: null,
      credito_contingente_judicial: null,
      aprovado_por: null,
      aprovado_em: null,
      created_at: '2027-02-01T00:00:00Z',
      updated_at: '2027-02-01T00:00:00Z',
    },
    estabelecimentos: [
      { id: estabId, cnpj_estabelecimento: '80815574000157', uf: 'PR', is_matriz: true },
    ],
    itens: [
      { id: 'it-r1', estabelecimento_id: estabId, cod_deposito: 'PRINCIPAL', id_item_sku: 'RAS-001', descricao_item: 'Item Rascunho 1', ncm: '73181500', tipo_item_sped: '00', unidade_medida: 'UN', quantidade: '10', custo_unitario_irpj: '100.00', custo_total_irpj: '1000.00' },
      { id: 'it-r2', estabelecimento_id: estabId, cod_deposito: 'PRINCIPAL', id_item_sku: 'RAS-002', descricao_item: 'Item Rascunho 2', ncm: '73181500', tipo_item_sped: '00', unidade_medida: 'UN', quantidade: '5', custo_unitario_irpj: '200.00', custo_total_irpj: '1000.00' },
    ],
    parcelas: [
      { id: 'pr-r1', inventario_item_id: 'it-r1', origem_aquisicao: 'NACIONAL', modalidade_aliquota: 'AD_VALOREM', chave_doc: '41261011222333000181550010000001231000001230', custo_irpj_parcela: '1000.00', pct_elegivel_abertura: '1', status_elegibilidade: 'PENDENTE_ANALISE', motivo_classificacao: 'AGUARDANDO_APURACAO' },
      { id: 'pr-r2', inventario_item_id: 'it-r2', origem_aquisicao: 'NACIONAL', modalidade_aliquota: 'AD_VALOREM', chave_doc: '41261011222333000181550010000001241000001240', custo_irpj_parcela: '1000.00', pct_elegivel_abertura: '1', status_elegibilidade: 'PENDENTE_ANALISE', motivo_classificacao: 'AGUARDANDO_APURACAO' },
    ],
    detalhesImportacao: [],
    composicoes: [],
    processos: [],
    eventos: [],
    agrupamentosF150: [],
    memorias: [],
    cronograma12x: [],
    movimentacoes: [],
    auditoriaLog: [],
  };

  const env = montarAmbienteUi(async (u, init = {}) => {
    const path = String(typeof u === 'string' ? u : u?.url || '').replace(/^https?:\/\/[^/]+/, '');
    const method = (init.method || 'GET').toUpperCase();
    if (path.startsWith('/api/estoque-cbs/lotes?')) {
      return new Response(JSON.stringify({ sucesso: true, lotes: [estado.lote], total: 1 }), { status: 200 });
    }
    if (path === `/api/estoque-cbs/lotes/${loteId}/apurar` && method === 'POST') {
      apurarChamado = true;
      estado.lote.status_lote = 'APURADO';
      estado.lote.credito_legal_total = '185.00';
      estado.lote.credito_escriturado_total = '185.00';
      estado.parcelas[0].status_elegibilidade = 'ELEGIVEL';
      estado.parcelas[1].status_elegibilidade = 'ELEGIVEL';
      estado.memorias = [
        { parcela_id: 'pr-r1', sku: 'RAS-001', unidade: 'BRL', v_tot: '1000.00', est_imp: '0.00', v_elegivel: '1000.00', cbs_total_legal: '92.50', status_elegibilidade: 'ELEGIVEL', motivo_detalhado: 'ELEGIVEL_INTEGRAL_9_25', regra_id: 'CBS_EST_001' },
        { parcela_id: 'pr-r2', sku: 'RAS-002', unidade: 'BRL', v_tot: '1000.00', est_imp: '0.00', v_elegivel: '1000.00', cbs_total_legal: '92.50', status_elegibilidade: 'ELEGIVEL', motivo_detalhado: 'ELEGIVEL_INTEGRAL_9_25', regra_id: 'CBS_EST_001' },
      ];
      return new Response(
        JSON.stringify({
          sucesso: true,
          versao_motor: '2.0.0',
          versao_normas: '2.0.0-normativo',
          resumo: {
            credito_legal_total: '185.00',
            credito_escriturado_total: '185.00',
            diferenca_arredondamento: '0.00',
            credito_potencial_pendente: '0.00',
            credito_contingente_judicial: '0.00',
          },
          totais_por_unidade: {},
          espelho_1980: { vl_pis: '0.00', vl_cofins: '0.00', vl_cred_cbs: '0.00', vl_cred_cbs_estoque: '0.00' },
          content_hash_sha256: 'd'.repeat(64),
        }),
        { status: 200 }
      );
    }
    if (path === `/api/estoque-cbs/lotes/${loteId}`) {
      return new Response(JSON.stringify(estado), { status: 200 });
    }
    if (path.endsWith('/gestao-12x')) {
      return new Response(
        JSON.stringify({
          sucesso: true,
          lote: estado.lote,
          cronograma12x: [],
          movimentacoes: [],
          eventosPosEnvio: [],
          resumo9Estados: { APURADO: '0.00', DECLARADO: '0.00', NAO_APROPRIADO: '0.00', APROPRIADO: '0.00', UTILIZADO: '0.00', ESTORNADO: '0.00', DISPONIVEL: '0.00', SUJEITO_PRESCRICAO: '0.00', EM_DISCUSSAO_JUDICIAL: '0.00' },
        }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 200 });
  });

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const CreditoEstoqueCbs = (await import('../components/CreditoEstoqueCbs.tsx')).default;

    const host = env.w.document.getElementById('e6-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(CreditoEstoqueCbs));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    // Ir para Etapa 2 (Saneamento)
    await act(async () => {
      host.querySelector('[data-testid="estoque-step-saneamento"]').dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });

    const banner = host.querySelector('[data-testid="banner-lote-rascunho-saneamento"]');
    assert.ok(banner, 'Banner de rascunho deve aparecer na Etapa 2');
    assert.equal(banner.getAttribute('role'), 'status');
    assert.equal(banner.getAttribute('aria-live'), 'polite');
    assert.ok((banner.textContent || '').includes('Lote ingerido em rascunho — classificação fiscal ainda não executada.'));

    const btnApurar = host.querySelector('[data-testid="btn-classificar-apurar-agora"]');
    assert.ok(btnApurar, 'Botão Classificar e Apurar Agora deve estar presente');
    assert.equal(btnApurar.style.minHeight, '44px');
    assert.ok((btnApurar.textContent || '').includes('Classificar e Apurar Agora'));

    const tabelaProd = host.querySelector('[data-testid="tabela-saneamento-por-produto"]');
    assert.ok(tabelaProd);
    const badgesAguardando = tabelaProd.querySelectorAll('[data-testid="badge-aguardando-apuracao"]');
    assert.equal(badgesAguardando.length, 2, 'Ambas linhas devem exibir AGUARDANDO APURAÇÃO');
    assert.equal((tabelaProd.textContent || '').includes('PENDENTE_ANALISE'), false, 'Tabela em rascunho não deve exibir PENDENTE_ANALISE');

    // Colunas Exclusão, Base Elegível, CBS Total e 1/12 Mês exibem '—'
    const tr0Cells = [...tabelaProd.querySelectorAll('tbody tr')[0].querySelectorAll('td')].map((td) => td.textContent?.trim());
    assert.equal(tr0Cells[6], '—', 'Exclusão deve exibir —');
    assert.equal(tr0Cells[7], '—', 'Base Elegível deve exibir —');
    assert.equal(tr0Cells[8], '—', 'CBS Total deve exibir —');
    assert.equal(tr0Cells[9], '—', '1/12 Mês deve exibir —');

    // KPI Pendente de Análise zerado e Crédito Potencial Recuperável R$ 0,00
    const cardPot = host.querySelector('[data-testid="card-credito-potencial-recuperavel"]');
    assert.ok((cardPot?.textContent || '').includes('0,00'));
    assert.ok((cardPot?.textContent || '').includes('Aguardando 1ª apuração do lote'));

    // Checkboxes desabilitados e barra de saneamento em lote ausente
    const checkboxes = [...tabelaProd.querySelectorAll('input[type="checkbox"]')];
    assert.ok(checkboxes.length >= 3);
    assert.ok(checkboxes.every((chk) => chk.disabled), 'Todos os checkboxes devem estar desabilitados em RASCUNHO');
    assert.equal(host.querySelector('[data-testid="barra-saneamento-lote"]'), null);

    // Visão Por Parcela também deve respeitar RASCUNHO
    await act(async () => {
      host.querySelector('[data-testid="btn-visao-por-parcela"]').dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const tabelaParc = host.querySelector('[data-testid="tabela-saneamento-estoque"]');
    assert.ok(tabelaParc);
    assert.equal(tabelaParc.querySelectorAll('[data-testid="badge-aguardando-apuracao"]').length, 2);
    assert.equal((tabelaParc.textContent || '').includes('PENDENTE_ANALISE'), false);
    assert.ok([...tabelaParc.querySelectorAll('input[type="checkbox"]')].every((chk) => chk.disabled));
    await act(async () => {
      host.querySelector('[data-testid="btn-visao-por-produto"]').dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });

    // Clicar em "Classificar e Apurar Agora" aciona POST /apurar e libera classificação
    await act(async () => {
      btnApurar.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    assert.equal(apurarChamado, true);
    assert.equal(host.querySelector('[data-testid="banner-lote-rascunho-saneamento"]'), null);
    const tabelaApos = host.querySelector('[data-testid="tabela-saneamento-por-produto"]');
    assert.ok((tabelaApos?.textContent || '').includes('ELEGIVEL'));
    assert.equal((tabelaApos?.textContent || '').includes('AGUARDANDO APURAÇÃO'), false);

    // Zero inputs/selects sem rótulo acessível
    for (const ctrl of [...host.querySelectorAll('input, select')]) {
      const id = ctrl.getAttribute('id');
      const hasLabel = id && host.querySelector(`label[for="${id}"]`);
      const hasAria = ctrl.getAttribute('aria-label') || ctrl.getAttribute('aria-labelledby');
      assert.ok(hasLabel || hasAria, `Controle sem label acessível: ${ctrl.outerHTML.slice(0, 120)}`);
    }

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero avisos act(): ${env.actWarnings.join(' | ')}`);
  } finally {
    env.restore();
  }
});
