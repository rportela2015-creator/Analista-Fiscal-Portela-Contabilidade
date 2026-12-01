import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { JSDOM } from 'jsdom';
import {
  consolidarRelatorioDePara,
  construirItemDePara,
  fromAuditoriaEntrada,
  fromLoteCsv,
} from '../lib/fiscal/de-para/index.ts';
import { reconciliarRelatorioComAcertos } from '../lib/fiscal/de-para/adaptadores.ts';
import { resolverSentidoDocumento } from '../lib/fiscal/sentido-documento.ts';
import {
  gerarChaveProdutoSaneamento,
} from '../lib/types/persistencia-fiscal.ts';
import {
  DELETE as deleteSaneamentoCatalogo,
  GET as getSaneamentoCatalogo,
  PUT as putSaneamentoCatalogo,
} from '../app/api/saneamento-catalogo/route.ts';
import {
  construirNotaFiscalAuditadaSessao,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import { gerarHtmlRelatorioDePara } from '../lib/relatorio-de-para-html.ts';
import { gerarCsvCargaErpDePara } from '../lib/relatorio-de-para-csv.ts';

let datasetCache = null;

async function carregarDatasetReal() {
  if (datasetCache) return datasetCache;
  const lerJson = async (rel) => JSON.parse(await fs.readFile(path.join(process.cwd(), rel), 'utf8'));
  const [records, hier, search, rules, reforma, frio, cest] = await Promise.all([
    lerJson('public/data/ncm.json'),
    lerJson('public/data/hierarquia.json'),
    lerJson('public/data/search.json'),
    lerJson('public/data/regras.json'),
    lerJson('public/data/reforma.json'),
    lerJson('public/data/ncm-frio.json'),
    lerJson('public/data/cest.json'),
  ]);
  const byD8 = new Map();
  for (const r of records) {
    const merged = Object.assign({}, r, frio[r.d8] || { cest: [], attrs: [] });
    byD8.set(merged.d8, merged);
    if (!byD8.has(merged.ncm)) byD8.set(merged.ncm, merged);
  }
  const recsMerged = Array.from(new Set(records.map((r) => byD8.get(r.d8))));
  const ds = {
    records: recsMerged,
    byD8,
    byNcm: byD8,
    hier,
    search,
    rules,
    cest,
    cfop: [],
    attrs: { codigos: [], defs: {} },
    ncmsComCest: new Set(
      recsMerged.filter((r) => Array.isArray(r.cest) && r.cest.length > 0).map((r) => r.d8)
    ),
    normIndex: null,
    stemCache: new Map(),
    reforma,
    meta: { versao: '2026-test' },
    pronto: Promise.resolve(),
  };
  datasetCache = ds;
  return ds;
}

const actWarningsM3 = [];

function montarAmbienteJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="m3-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const prevEnv = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    fetch: g.fetch,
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
    'CustomEvent',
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
      actWarningsM3.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  return {
    dom,
    w,
    restore() {
      g.window = prevEnv.window;
      g.document = prevEnv.document;
      if (prevEnv.navigator !== undefined) {
        Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
      }
      g.fetch = prevEnv.fetch;
      if (prevEnv.localStorage !== undefined) {
        Object.defineProperty(g, 'localStorage', { value: prevEnv.localStorage, writable: true, configurable: true });
      }
      g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
      console.error = prevEnv.consoleError;
      dom.window.close();
    },
  };
}

test('M3-1 PainelDeParaFiscal exibe faixa ENTRADA_TERCEIRO, sugestões determinísticas (Frango Assado e Pão Francês), preserva DEP-6 e grava Acerto Persistido com aria-live', async () => {
  const ds = await carregarDatasetReal();
  const marco = await loadMarcoLegal();
  const reforma = ds.reforma;
  const env = montarAmbienteJsdom();

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const PainelDeParaFiscal = (await import('../components/relatorios/PainelDeParaFiscal.tsx')).default;

    const sentidoDoc = resolverSentidoDocumento({
      cnpjEmitente: '76535764000143',
      cnpjDestinatario: '12345678000195',
      cnpjEmpresaAtiva: '12345678000195',
    });
    assert.equal(sentidoDoc.sentido, 'ENTRADA_TERCEIRO');
    assert.equal(sentidoDoc.geraParametrizacaoSaida, true);

    const itemFrango = construirItemDePara({
      id: 'ENTRADA_XML-1-FRANGO-01',
      trilha: 'ENTRADA_XML',
      codigoProduto: 'FRANGO-01',
      descricaoProduto: 'FRANGO ASSADO TEMPERADO ROTISSERIA KG',
      ncmEscrituradoEntrada: '02071400',
      ncmAtual: '02071400',
      ncmRecomendado: '02071400',
      ncmValidoSiscomex: true,
      confiancaNcmPct: 55,
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      dataFatoGerador: '2026-06-01',
      anoCalendario: 2026,
      cfopAtual: '1102',
      cstOuCsosnAtual: '00',
      cnaePrincipal: '4729699',
      atividade: 'rotisseria e lanchonete',
      ds,
      marcoLegal: marco,
      reforma,
    });

    const itemPao = construirItemDePara({
      id: 'ENTRADA_XML-2-PAO-01',
      trilha: 'ENTRADA_XML',
      codigoProduto: 'PAO-01',
      descricaoProduto: 'PAO FRANCES DE SAL PADARIA KG',
      ncmEscrituradoEntrada: '19012000',
      ncmAtual: '19012000',
      ncmRecomendado: '19012000',
      ncmValidoSiscomex: true,
      confiancaNcmPct: 60,
      regimeTributario: 'simples',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      dataFatoGerador: '2026-06-01',
      anoCalendario: 2026,
      cfopAtual: '1102',
      cstOuCsosnAtual: '102',
      cnaePrincipal: '4721102',
      atividade: 'padaria e confeitaria',
      ds,
      marcoLegal: marco,
      reforma,
    });

    assert.ok(
      Array.isArray(itemFrango.sugestoesDeterministicas) && itemFrango.sugestoesDeterministicas.length > 0,
      'FRANGO ASSADO deve possuir sugestões determinísticas'
    );
    assert.ok(
      Array.isArray(itemPao.sugestoesDeterministicas) && itemPao.sugestoesDeterministicas.length > 0,
      'PAO FRANCES deve possuir sugestões determinísticas'
    );

    const relatorio = consolidarRelatorioDePara([itemFrango, itemPao], {
      trilha: 'ENTRADA_XML',
      operacao: {
        empresaRazaoSocial: 'Mercado & Rotisseria Portela Ltda',
        empresaCnpj: '12345678000195',
        regimeTributario: 'presumido',
        ufOrigem: 'PR',
        ufDestino: 'PR',
        anoCalendario: 2026,
        dataFatoGerador: '2026-06-01',
      },
    });

    const eventosEscolha = [];

    function HarnessPainel() {
      const [acertos, setAcertos] = React.useState({});
      const handleEscolher = async (item, sugestao, opcaoIbsCbs) => {
        eventosEscolha.push({ codigoProduto: item.codigoProduto, sugestao, opcaoIbsCbs });
        const chave = gerarChaveProdutoSaneamento({
          codigoProduto: item.codigoProduto,
          ncmOriginal: item.ncmEscrituradoEntrada || item.ncmAtual,
          descricao: item.descricaoProduto,
        });
        setAcertos((prev) => ({
          ...prev,
          [chave]: {
            id: 'dec-1',
            empresaId: 'emp-m3',
            chaveProduto: chave,
            codigoProduto: item.codigoProduto,
            descricao: item.descricaoProduto,
            sentidoOrigem: 'ENTRADA_TERCEIRO',
            ncmEscrituradoEntrada: item.ncmEscrituradoEntrada || item.ncmAtual,
            ncmSaneadoSaida: sugestao.ncm,
            cestSelecionado: sugestao.cestSugerido || '',
            cfopSaidaSelecionado: sugestao.cfopSaidaSugerido,
            cstCsosnSaidaSelecionado: sugestao.cstCsosnSaidaSugerido,
            cBenefSelecionado: sugestao.cBenefSugerido || 'SEM_CBENEF',
            cstIbsCbsSelecionado: opcaoIbsCbs?.cstIbsCbs || '',
            cClassTribSelecionado: opcaoIbsCbs?.cClassTrib || '',
            origemDecisao: 'SUGESTAO_DETERMINISTICA',
            justificativaLegal: sugestao.evidenciaLegal.join(' | '),
            confirmadoEm: '2026-12-01T14:30:00.000Z',
          },
        }));
      };
      const handleReverter = async (item) => {
        const chave = gerarChaveProdutoSaneamento({
          codigoProduto: item.codigoProduto,
          ncmOriginal: item.ncmEscrituradoEntrada || item.ncmAtual,
          descricao: item.descricaoProduto,
        });
        setAcertos((prev) => {
          const copy = { ...prev };
          delete copy[chave];
          return copy;
        });
      };

      return React.createElement(PainelDeParaFiscal, {
        relatorio,
        itensPorPagina: 50,
        filtroInicial: 'TODOS',
        sentidoDocumento: sentidoDoc,
        acertosPersistidos: acertos,
        onEscolherSugestao: handleEscolher,
        onReverterAcerto: handleReverter,
      });
    }

    const host = env.w.document.getElementById('m3-root');
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(HarnessPainel));
    });

    const textoInicial = host.textContent || '';
    assert.match(textoInicial, /Entrada de Terceiro/i, 'Deve exibir faixa de Entrada de Terceiro');
    assert.match(textoInicial, /Parametrização de Saída no ERP/i, 'Deve informar parametrização de saída no ERP');

    const cards = host.querySelectorAll('[data-testid="de-para-item"]');
    assert.equal(cards.length, 2, 'Deve renderizar Frango Assado e Pão Francês');

    // Expandir card de FRANGO ASSADO
    const btnExpandirFrango = cards[0].querySelector('button[aria-expanded]');
    assert.ok(btnExpandirFrango, 'Botão expandir do item 1 deve existir');
    await act(async () => {
      btnExpandirFrango.click();
    });

    const textoExpandido = cards[0].textContent || '';
    assert.match(textoExpandido, /Sugestões Determinísticas/i, 'Deve exibir card de sugestões determinísticas');

    // Garantir DEP-6: select de IBS/CBS começa vazio (nunca 000001 silencioso)
    const selectsIbs = cards[0].querySelectorAll('select[data-testid="seletor-ibscbs-sugestao"]');
    for (const sel of selectsIbs) {
      assert.equal(sel.value, '', 'Seletor IBS/CBS deve iniciar vazio respeitando DEP-6');
    }

    const botoesEscolher = Array.from(cards[0].querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Escolher e Persistir')
    );
    assert.ok(botoesEscolher.length >= 1, 'Deve haver botão Escolher e Persistir com .st-touch-target');
    assert.ok(botoesEscolher[0].classList.contains('st-touch-target'));

    await act(async () => {
      botoesEscolher[0].click();
    });

    assert.equal(eventosEscolha.length, 1, 'Callback onEscolherSugestao deve ter sido invocado');
    assert.equal(eventosEscolha[0].codigoProduto, 'FRANGO-01');
    assert.equal(
      eventosEscolha[0].opcaoIbsCbs,
      undefined,
      'DEP-6: sem seleção explícita, opcaoIbsCbs não pode preencher 000001 silenciosamente'
    );

    const statusLive = host.querySelector('[role="status"][aria-live="polite"]');
    assert.ok(statusLive, 'Deve existir região aria-live="polite" para feedback');
    assert.match(statusLive.textContent || '', /Acerto persistido/i);

    assert.match(cards[0].textContent || '', /Acerto Persistido/i, 'Card deve exibir selo Acerto Persistido');
    const btnReverter = Array.from(cards[0].querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Reverter acerto')
    );
    assert.ok(btnReverter, 'Botão Reverter acerto deve aparecer após persistência');

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }
});

test('M3-2 Fluxo persistente completo (useCatalogoSaneamento + os.tmpdir + fromAuditoriaEntrada + HTML/CSV) mantém ncmEscrituradoEntrada imutável', async () => {
  const ds = await carregarDatasetReal();
  const marco = await loadMarcoLegal();
  const reforma = ds.reforma;
  const tmpDir = await fs.mkdtemp(path.join(tmpdir(), 'm3-catalogo-'));
  const prevStorePath = process.env.SANEAMENTO_CATALOGO_STORE_PATH;
  process.env.SANEAMENTO_CATALOGO_STORE_PATH = path.join(tmpDir, 'saneamento-catalogo-store.json');
  const env = montarAmbienteJsdom();

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { useCatalogoSaneamento } = await import('../lib/hooks/useCatalogoSaneamento.ts');

    // Mock de /api/saneamento-catalogo delegando às rotas reais sobre os.tmpdir()
    env.w.fetch = async (urlRaw, init = {}) => {
      const u = new URL(String(urlRaw), 'http://localhost');
      const method = String(init.method || 'GET').toUpperCase();
      if (u.pathname === '/api/saneamento-catalogo') {
        const req = new Request(u.toString(), {
          method,
          headers: init.headers,
          body: init.body,
        });
        if (method === 'GET') return getSaneamentoCatalogo(req);
        if (method === 'PUT') return putSaneamentoCatalogo(req);
        if (method === 'DELETE') return deleteSaneamentoCatalogo(req);
      }
      return { ok: false, status: 404, json: async () => ({ error: 'Not Found' }) };
    };
    globalThis.fetch = env.w.fetch;

    let apiHook1 = null;
    function ProbeHook({ empId, onReady }) {
      const hook = useCatalogoSaneamento(empId);
      React.useEffect(() => {
        onReady(hook);
      }, [hook, onReady]);
      return React.createElement('div', { 'data-count': Object.keys(hook.acertosPorChave).length });
    }

    const host1 = env.w.document.getElementById('m3-root');
    const root1 = createRoot(host1);
    await act(async () => {
      root1.render(React.createElement(ProbeHook, { empId: 'emp-m3-e2e', onReady: (h) => { apiHook1 = h; } }));
    });
    assert.ok(apiHook1, 'Hook inicializado');

    const chaveFrango = gerarChaveProdutoSaneamento({
      codigoProduto: 'FRANGO-01',
      ncmOriginal: '02071400',
      descricao: 'FRANGO ASSADO TEMPERADO ROTISSERIA KG',
    });

    await act(async () => {
      await apiHook1.salvarAcerto({
        chaveProduto: chaveFrango,
        codigoProduto: 'FRANGO-01',
        descricao: 'FRANGO ASSADO TEMPERADO ROTISSERIA KG',
        sentidoOrigem: 'ENTRADA_TERCEIRO',
        ncmEscrituradoEntrada: '02071400',
        ncmSaneadoSaida: '16023220',
        cestSelecionado: '1708700',
        cfopSaidaSelecionado: '5102',
        cstCsosnSaidaSelecionado: '00',
        cBenefSelecionado: 'SEM_CBENEF',
        cstIbsCbsSelecionado: '',
        cClassTribSelecionado: '',
        origemDecisao: 'SUGESTAO_DETERMINISTICA',
        justificativaLegal: 'RGI 1 e NESH Cap. 16: carne temperada/assada migra de 02.07 para 16.02.',
      });
    });

    await act(async () => {
      root1.unmount();
    });

    // Segunda montagem simulando reabertura de sessão / reimportação da mesma NF-e
    let apiHook2 = null;
    const host2 = env.w.document.createElement('div');
    env.w.document.body.appendChild(host2);
    const root2 = createRoot(host2);
    await act(async () => {
      root2.render(React.createElement(ProbeHook, { empId: 'emp-m3-e2e', onReady: (h) => { apiHook2 = h; } }));
    });
    // Aguardar fetch GET inicial completar
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok(apiHook2.acertosPorChave[chaveFrango], 'Decisão deve sobreviver a nova instância após remount');
    assert.equal(apiHook2.acertosPorChave[chaveFrango].ncmEscrituradoEntrada, '02071400');
    assert.equal(apiHook2.acertosPorChave[chaveFrango].ncmSaneadoSaida, '16023220');
    assert.equal(apiHook2.acertosPorChave[chaveFrango].cClassTribSelecionado, '');

    const ctxEmp = resolverContextoEmpresaNaData({
      dataEmissao: '2026-06-01',
      regimeFallback: 'LUCRO_PRESUMIDO',
      ufFallback: 'PR',
      inscritoEstadualPR: true,
    });
    const nota = construirNotaFiscalAuditadaSessao({
      invoice: {
        tipoDocumento: 'NFE_XML',
        identificacao: {
          numero: '789',
          serie: '1',
          dataEmissao: '2026-06-01T10:00:00-03:00',
          chaveAcesso: '41260676535764000143550010000007891000007890',
        },
        emitente: { nome: 'Fornecedor PR', cnpj: '76535764000143', uf: 'PR', crt: '3' },
        destinatario: { nome: 'Mercado Portela', cnpj: '12345678000195', uf: 'PR' },
        resumoFinanceiro: { vProd: 250, vNF: 250 },
        itens: [
          {
            index: 1,
            cProd: 'FRANGO-01',
            xProd: 'FRANGO ASSADO TEMPERADO ROTISSERIA KG',
            ncm: '02071400',
            ncmOriginal: '02071400',
            ncmValidoSiscomex: true,
            cfop: '1102',
            uCom: 'KG',
            qCom: 10,
            vUnCom: 25,
            vProd: 250,
            origemTabelaA: 0,
            crtEmitente: '3',
            tributos: { cstIcms: '00', orig: 0, vBC: 250, pICMS: 12, vICMS: 30 },
          },
        ],
      },
      contextoEmpresa: ctxEmp,
      destinacaoPadrao: 'comercializacao',
      destinacaoPorItem: {},
      ds,
      marco,
    });

    const relatorio = fromAuditoriaEntrada(nota.itens, {
      ds,
      marcoLegal: marco,
      reforma,
      decisoesPersistidas: apiHook2.acertosPorChave,
    });

    const itemRel = relatorio.itens[0];
    assert.equal(itemRel.ncmEscrituradoEntrada, '02071400', 'ncmEscrituradoEntrada permanece 100% imutável');
    assert.equal(itemRel.ncmRecomendado, '16023220', 'NCM recomendado reflete decisão persistida');
    assert.ok(
      !itemRel.ocorrencias.some(
        (o) =>
          o.codigo === 'CONFLITO_NATUREZA_PREPARO_NCM' ||
          o.codigo === 'ADERENCIA_SEMANTICA_NCM_BAIXA' ||
          o.codigo === 'NCM_ENTRADA_DIVERGENTE_NATUREZA'
      ),
      'Ocorrências de NCM devem ser resolvidas pela decisão persistida'
    );
    assert.equal(
      itemRel.severidade,
      'ALERTA',
      `Sem cClassTrib (DEP-6), permanece apenas ALERTA de enquadramento; ocorrencias=${JSON.stringify(itemRel.ocorrencias.map((o) => ({ c: o.codigo, s: o.severidade })))}`
    );
    const campoNcm = itemRel.camposComparativos.find((c) => c.campo === 'NCM');
    assert.equal(campoNcm.valorAtual, '02071400');
    assert.equal(campoNcm.valorRecomendado, '16023220');

    // Quando o contador confirma explicitamente cClassTrib oficial (ex.: 200030) na reconciliação, o item passa a CONFORME
    const relatorioComCClass = reconciliarRelatorioComAcertos(relatorio, {
      [chaveFrango]: {
        ...apiHook2.acertosPorChave[chaveFrango],
        cstIbsCbsSelecionado: '200',
        cClassTribSelecionado: '200030',
      },
    });
    assert.equal(relatorioComCClass.itens[0].severidade, 'CONFORME');
    assert.equal(relatorioComCClass.resumoKpis.conformes, 1);
    assert.ok(
      !relatorioComCClass.itens[0].ocorrencias.some((o) => o.codigo === 'ENQUADRAMENTO_IBS_CBS_PENDENTE')
    );

    // Verificar também trilha LOTE_CADASTRO via fromLoteCsv preservando DEP-6 e aplicando decisão
    const relatorioLote = fromLoteCsv(
      [
        {
          id: 1,
          codigo: 'FRANGO-01',
          descricao: 'FRANGO ASSADO TEMPERADO ROTISSERIA KG',
          ncm: '02071400',
          confiancaNcmPct: 55,
          origemNcm: 'MOTOR',
          regimeSaida: 'presumido',
          ufOrigem: 'PR',
          ufDestino: 'PR',
          finalidadeSaida: 'revenda',
          cfopSaida: '5102',
          cstOuCsosnIcms: '00',
          cest: '',
          cBenefPr: 'SEM_CBENEF',
          cstIbsCbs: '',
          cClassTrib: '',
          redIbsCbsPct: 0,
          enquadramentoPendente: true,
          aderenciaErpPct: 75,
          aliqIcmsNominalPct: 12,
          aliqIcmsEfetivaPct: 12,
          reducaoBcIcmsPct: 0,
          mvaOriginalPct: 0,
          cstPisCofins: '01',
          aliqPisPct: 0.65,
          aliqCofinsPct: 3.0,
          origemParam: 'MOTOR',
          justificativaEnquadramento: '',
        },
      ],
      {
        ds,
        marcoLegal: marco,
        reforma,
        decisoesPersistidas: apiHook2.acertosPorChave,
        ncmOriginalPorId: { 1: '02071400' },
      }
    );
    assert.equal(relatorioLote.itens[0].ncmAtual, '02071400');
    assert.equal(relatorioLote.itens[0].ncmRecomendado, '16023220');
    assert.ok(
      !relatorioLote.itens[0].ocorrencias.some((o) => o.codigo === 'CONFLITO_NATUREZA_PREPARO_NCM')
    );

    const html = gerarHtmlRelatorioDePara(relatorio);
    assert.match(html, /16023220|1602\.32\.20/);
    assert.match(html, /02071400|0207\.14\.00/);
    assert.match(html, /A_CONFIRMAR/);

    const csvErp = gerarCsvCargaErpDePara(relatorio);
    assert.match(csvErp, /16023220/);
    assert.match(csvErp, /A_CONFIRMAR/);
    assert.ok(!csvErp.includes(';000001;'), 'DEP-6: CSV carga ERP não pode preencher 000001 silenciosamente');

    await act(async () => {
      root2.unmount();
    });
  } finally {
    if (prevStorePath === undefined) {
      delete process.env.SANEAMENTO_CATALOGO_STORE_PATH;
    } else {
      process.env.SANEAMENTO_CATALOGO_STORE_PATH = prevStorePath;
    }
    env.restore();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M3-3 Guardas arquiteturais: DEP-1 em adaptadores, DEP-6 nos componentes, parseCsv intacto e 0 warnings act()', async () => {
  const [adaptSrc, cardSrc, painelSrc, entSrc, loteSrc] = await Promise.all([
    fs.readFile(path.join(process.cwd(), 'lib/fiscal/de-para/adaptadores.ts'), 'utf8'),
    fs.readFile(path.join(process.cwd(), 'components/relatorios/SugestoesDeterministicasCard.tsx'), 'utf8'),
    fs.readFile(path.join(process.cwd(), 'components/relatorios/PainelDeParaFiscal.tsx'), 'utf8'),
    fs.readFile(path.join(process.cwd(), 'components/AuditoriaEntrada.tsx'), 'utf8'),
    fs.readFile(path.join(process.cwd(), 'components/Lote.tsx'), 'utf8'),
  ]);

  assert.ok(!/from\s+['"]node:fs/.test(adaptSrc), 'DEP-1: adaptadores.ts não pode importar node:fs');
  assert.ok(!/from\s+['"][^'"]*lib\/persistencia\//.test(adaptSrc), 'DEP-1: adaptadores.ts não pode importar lib/persistencia');

  for (const [nome, src] of [
    ['SugestoesDeterministicasCard.tsx', cardSrc],
    ['PainelDeParaFiscal.tsx', painelSrc],
    ['AuditoriaEntrada.tsx', entSrc],
    ['Lote.tsx', loteSrc],
  ]) {
    assert.ok(
      !/\|\|\s*['"]000001['"]/.test(src) && !/\?\?\s*['"]000001['"]/.test(src),
      `DEP-6: ${nome} não pode aplicar 000001 como fallback default`
    );
  }

  assert.ok(loteSrc.includes('function parseCsv('), 'Lote.tsx deve preservar marcador function parseCsv(');
  assert.ok(loteSrc.includes('const esc ='), 'Lote.tsx deve preservar marcador const esc =');
  assert.equal(actWarningsM3.length, 0, `Esperado 0 warnings act(...), obtidos: ${actWarningsM3.join('\n')}`);
});
