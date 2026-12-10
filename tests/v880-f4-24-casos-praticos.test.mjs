import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { mods } from 'ncm:libs';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';
import {
  aplicarCenarioSimulacao,
  criarCenarioSimulacaoPadrao,
  fromParametrizacaoErp,
  recalcularCenarioFiscal,
} from '../lib/fiscal/de-para/index.ts';
import { reconciliarRelatorioComAcertos } from '../lib/fiscal/de-para/adaptadores.ts';
import { resolverCestMvaSeguro } from '../lib/fiscal/cest-mva-resolver.ts';
import { refinarOpcoesCClassTrib, validarCompatibilidadeCBenef } from '../lib/fiscal/refino-cclasstrib-beneficios.ts';
import {
  calcularCustoAquisicaoReal,
  calcularComparativoSplitPayment,
} from '../lib/precificacao.ts';
import { gerarHtmlRelatorioDePara } from '../lib/relatorio-de-para-html.ts';
import { gerarTxtRelatorioDePara } from '../lib/relatorio-de-para-txt.ts';
import { gerarCsvDeParaAuditoria } from '../lib/relatorio-de-para-csv.ts';
import { gerarRelatorioErpDetalhadoHtml, mapearCamposLegais } from '../lib/relatorio-erp.ts';

const PUBLIC_CACHE = new Map();
async function lerPublicJsonTexto(rel) {
  if (!PUBLIC_CACHE.has(rel)) {
    PUBLIC_CACHE.set(rel, await fs.readFile(join(process.cwd(), 'public', rel), 'utf8'));
  }
  return PUBLIC_CACHE.get(rel);
}

globalThis.fetch = async (urlRaw) => {
  const cleanUrl = String(urlRaw).split('?')[0];
  const u = new URL(cleanUrl, 'http://localhost');
  if (u.pathname.startsWith('/data/')) {
    const rel = u.pathname.replace(/^\//, '');
    const t = await lerPublicJsonTexto(rel);
    return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t };
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' };
};

const ds = await mods.data.loadDataset();
await ds.pronto;
const marco = await loadMarcoLegal();
const reforma = await mods.data.loadReforma();

const campoPara = (item, campo) =>
  item.camposComparativos.find((c) => c.campo === campo)?.valorRecomendado;
const campoDe = (item, campo) =>
  item.camposComparativos.find((c) => c.campo === campo)?.valorAtual;

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="casos-root"></div></body></html>', {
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
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;

  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) {
      actWarnings.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  g.fetch = async (urlRaw) => {
    const cleanUrl = String(urlRaw).split('?')[0];
    const u = new URL(cleanUrl, 'http://localhost');
    if (u.pathname.startsWith('/data/')) {
      const rel = u.pathname.replace(/^\//, '');
      const t = await lerPublicJsonTexto(rel);
      return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t };
    }
    if (u.pathname.startsWith('/api/empresas')) {
      return { ok: true, status: 200, json: async () => ({ empresas: [] }) };
    }
    if (u.pathname.startsWith('/api/cenario-fiscal')) {
      return { ok: true, status: 200, json: async () => ({ cenario: null }) };
    }
    if (u.pathname.startsWith('/api/saneamento-catalogo')) {
      return { ok: true, status: 200, json: async () => ({ acertos: {} }) };
    }
    return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' };
  };

  return {
    w,
    actWarnings,
    restore() {
      console.error = prevEnv.consoleError;
      g.window = prevEnv.window;
      g.document = prevEnv.document;
      g.fetch = prevEnv.fetch;
      g.ResizeObserver = prevEnv.ResizeObserver;
      g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
      if (prevEnv.navigator !== undefined) {
        Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
      }
      if (prevEnv.localStorage !== undefined) {
        Object.defineProperty(g, 'localStorage', { value: prevEnv.localStorage, writable: true, configurable: true });
      }
      if (prevEnv.sessionStorage !== undefined) {
        Object.defineProperty(g, 'sessionStorage', { value: prevEnv.sessionStorage, writable: true, configurable: true });
      }
      dom.window.close();
    },
  };
}

function setSelectOrInputValue(w, el, val) {
  const proto =
    el.tagName === 'SELECT'
      ? w.HTMLSelectElement
      : el.tagName === 'TEXTAREA'
        ? w.HTMLTextAreaElement
        : w.HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, val);
  el.dispatchEvent(new w.Event('input', { bubbles: true }));
  el.dispatchEvent(new w.Event('change', { bubbles: true }));
}

// ───────────────────── C01..C06: DE -> PARA SAIDA_ERP, CFOP SAÍDA & CST/CSOSN ─────────────────────

test('C01 Item 2932 (5405 vs 1403): SAIDA_ERP jamais converte CFOP de saída em 1403/1102 nem com acerto contaminado', () => {
  const acertosContaminados = {
    '2932|22030000|cerveja pilsen lata 350ml': {
      id: 'dec-2932',
      empresaId: 'emp-1',
      chaveProduto: '2932|22030000|cerveja pilsen lata 350ml',
      codigoProduto: '2932',
      descricao: 'Cerveja pilsen lata 350ml',
      sentidoOrigem: 'ENTRADA_TERCEIRO',
      ncmEscrituradoEntrada: '22030000',
      ncmSaneadoSaida: '22030000',
      cestSelecionado: '0302200',
      cfopSaidaSelecionado: '1403', // contaminação oriunda de XML de entrada
      cstCsosnSaidaSelecionado: '500',
      cBenefSelecionado: 'SEM_CBENEF',
      cstIpiSelecionado: '53',
      cstPisCofinsSelecionado: '04',
      cstIbsCbsSelecionado: '',
      cClassTribSelecionado: '',
      origemDecisao: 'MANUAL_CONTADOR',
      justificativaLegal: 'Entrada ST',
      confirmadoEm: '2026-06-01T10:00:00.000Z',
    },
  };

  const rel = fromParametrizacaoErp(
    [
      {
        codigoProduto: '2932',
        descricao: 'Cerveja pilsen lata 350ml',
        ncm: '22030000',
        cest: '0302200',
        cfopOrigem: '5405',
        cfopEntradaSugerido: '1403',
        cfopSaidaSugerido: '1403', // vazamento simulado no payload
        cstIcmsOrigem: '60',
        reducaoIbsCbsPct: 0,
        fcpPct: 2,
        valorUnitario: 5.5,
        quantidade: 12,
      },
    ],
    {
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
      decisoesPersistidas: acertosContaminados,
      marco,
      reforma,
      ds,
    }
  );

  const reconciliado = reconciliarRelatorioComAcertos(rel, acertosContaminados);
  const item = reconciliado.itens[0];
  assert.equal(campoPara(item, 'CFOP'), '5405', 'SAIDA_ERP deve sair com CFOP 5405, nunca 1403');
  assert.notEqual(campoPara(item, 'CFOP'), '1403');
  assert.equal(campoPara(item, 'CST/CSOSN'), '60', 'Presumido ST usa CST 60, jamais CSOSN 500');
});

test('C02 Fornecedor CRT 1 (SN) vendido por empresa em Lucro Presumido: não vaza CSOSN 500 -> gera CST 60', () => {
  const rel = fromParametrizacaoErp(
    [
      {
        codigoProduto: 'BEV-02',
        descricao: 'Cerveja artesanal garrafa 600ml',
        ncm: '22030000',
        cest: '0302200',
        cfopOrigem: '5405',
        cfopEntradaSugerido: '1403',
        cfopSaidaSugerido: '5405',
        csosnOrigem: '500',
        reducaoIbsCbsPct: 0,
        fcpPct: 2,
        valorUnitario: 12,
        quantidade: 6,
        itemAuditado: {
          nItem: 1,
          cProd: 'BEV-02',
          xProd: 'Cerveja artesanal garrafa 600ml',
          ncm: '22030000',
          ncmEscrituradoEntrada: '22030000',
          origTabelaA: 0,
          emitCrt: '1', // fornecedor Simples Nacional CRT 1
          ufOrigem: 'PR',
          ufDestino: 'PR',
          dhEmi: '2026-06-01T10:00:00-03:00',
          cfopEntrada: '1403',
          cstOuCsosnEntrada: '500',
          tributacaoEstadual: { sujeitoStPr: true },
        },
      },
    ],
    {
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
      marco,
      reforma,
      ds,
    }
  );

  const it = rel.itens[0];
  assert.equal(campoPara(it, 'CFOP'), '5405');
  assert.equal(campoPara(it, 'CST/CSOSN'), '60', 'Lucro Presumido nunca pode herdar CRT 1 / CSOSN 500 do fornecedor');
});

test('C03 Lucro Real + produto monofásico com ST: CST ICMS 60, CFOP 5405, PIS/COFINS CST 04 (0%)', () => {
  const rel = fromParametrizacaoErp(
    [
      {
        codigoProduto: 'LR-03',
        descricao: 'Cerveja pilsen 350ml lata',
        ncm: '22030000',
        cest: '0302200',
        cfopOrigem: '5405',
        cfopEntradaSugerido: '1403',
        cfopSaidaSugerido: '5405',
        cstIcmsOrigem: '60',
        reducaoIbsCbsPct: 0,
        fcpPct: 2,
        valorUnitario: 4.5,
        quantidade: 24,
      },
    ],
    {
      regimeTributario: 'real',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
      marco,
      reforma,
      ds,
    }
  );

  const it = rel.itens[0];
  assert.equal(campoPara(it, 'CFOP'), '5405');
  assert.equal(campoPara(it, 'CST/CSOSN'), '60');
  assert.equal(it.aliquotasVigentes.pisCofinsOuSimples.cstPisCofins, '04');
  assert.equal(it.aliquotasVigentes.pisCofinsOuSimples.aliqPisPct, 0);
  assert.equal(it.aliquotasVigentes.pisCofinsOuSimples.aliqCofinsPct, 0);
});

test('C04 Simples Nacional Tradicional (2026): CSOSN 500 com ST e trava DEP-6 (sem 000001 silencioso)', () => {
  const rel = fromParametrizacaoErp(
    [
      {
        codigoProduto: 'SN-04',
        descricao: 'Cerveja lata 350ml',
        ncm: '22030000',
        cest: '0302200',
        cfopOrigem: '5405',
        cfopEntradaSugerido: '1403',
        cfopSaidaSugerido: '5405',
        csosnOrigem: '500',
        cClassTribSugerido: '000001',
        cstIbsCbsSugerido: '000',
        reducaoIbsCbsPct: 0,
        fcpPct: 2,
        valorUnitario: 5,
        quantidade: 10,
      },
    ],
    {
      regimeTributario: 'simples',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
      marco,
      reforma,
      ds,
    }
  );

  const it = rel.itens[0];
  assert.equal(campoPara(it, 'CFOP'), '5405');
  assert.equal(campoPara(it, 'CST/CSOSN'), '500');
  assert.equal(it.aliquotasVigentes.reformaTributaria.cClassTrib, '', 'DEP-6: Simples Tradicional 2026 não grava 000001');
  assert.equal(it.aliquotasVigentes.reformaTributaria.aliqCbsPct, 0);
  assert.equal(it.aliquotasVigentes.reformaTributaria.aliqIbsPct, 0);
  assert.equal(it.enquadramentoV4?.dispensadoSimples2026, true);
});

test('C05 Simples Híbrido (CRT 1 + IBS/CBS por fora): CSOSN 500 e regime híbrido reconhecido em mapearCamposLegais', () => {
  const cenario = criarCenarioSimulacaoPadrao({
    regime: 'simples_hibrido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    ano: 2027,
    splitPayment: true,
  });
  const res = recalcularCenarioFiscal({
    cenario,
    itens: [
      {
        codigoProduto: 'HIB-05',
        descricao: 'Cerveja pilsen lata',
        ncm: '22030000',
        cest: '0302200',
        cClassTrib: '000001',
        cstIbsCbs: '000',
        quantidade: 10,
        valorUnitario: 10,
        temSt: true,
      },
    ],
    marco,
    reforma,
    ds,
  });

  const item = res.itens[0];
  assert.equal(item.cfopSaida, '5405');
  assert.equal(item.cstOuCsosn, '500');
  assert.equal(item.splitPaymentAplicavel, true);

  const campos = mapearCamposLegais(
    {
      cProd: 'HIB-05',
      xProd: 'Cerveja pilsen lata',
      ncm: '22030000',
      cfop: '5405',
      csosn: '500',
      cClassTrib: '000001',
      cstIbsCbs: '000',
    },
    {
      emitente: { uf: 'PR', regime: 'simples', crt: '1', regApIBSCBSSN: '1' },
      destinatario: { uf: 'PR', indIEDest: '1' },
      operacao: { tipo: 'interna', finalidade: 'comercializacao', anoReforma: 2027 },
    }
  );
  const campoApSn = campos.find((c) => c.tagXml === 'emit/regApIBSCBSSN');
  assert.ok(campoApSn && campoApSn.codigo.startsWith('1'), 'Simples Híbrido deve registrar regApIBSCBSSN = 1');
});

test('C06 Interestadual PR -> SP sem ST: B2B (6102, 12% ou 4% importado) vs Consumidor Final (6108 + DIFAL)', () => {
  const b2b = fromParametrizacaoErp(
    [
      {
        codigoProduto: 'INT-06A',
        descricao: 'Cadeira giratória ergonômica escritório',
        ncm: '94013900',
        cfopOrigem: '5102',
        cfopEntradaSugerido: '1102',
        cfopSaidaSugerido: '5102',
        cstIcmsOrigem: '00',
        reducaoIbsCbsPct: 0,
        fcpPct: 0,
        valorUnitario: 500,
        quantidade: 2,
      },
    ],
    {
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'SP',
      finalidadeOperacao: 'comercializacao',
      indFinal: 0,
      destinatarioContribuinte: true,
      stForcado: false,
      anoCalendario: 2026,
      marco,
      reforma,
      ds,
    }
  );
  assert.equal(campoPara(b2b.itens[0], 'CFOP'), '6102');
  assert.equal(campoPara(b2b.itens[0], 'CST/CSOSN'), '00');
  assert.equal(b2b.itens[0].aliquotasVigentes.icmsInterestadualEsperadoPct, 12);

  const pf = fromParametrizacaoErp(
    [
      {
        codigoProduto: 'INT-06B',
        descricao: 'Cadeira giratória ergonômica importada',
        ncm: '94013900',
        cfopOrigem: '5102',
        cfopEntradaSugerido: '2102',
        cfopSaidaSugerido: '5102',
        cstIcmsOrigem: '00',
        reducaoIbsCbsPct: 0,
        fcpPct: 0,
        valorUnitario: 500,
        quantidade: 1,
        itemAuditado: {
          nItem: 1,
          cProd: 'INT-06B',
          xProd: 'Cadeira giratória ergonômica importada',
          ncm: '94013900',
          ncmEscrituradoEntrada: '94013900',
          origTabelaA: 2,
          emitCrt: '3',
          ufOrigem: 'PR',
          ufDestino: 'SP',
          dhEmi: '2026-06-01T10:00:00-03:00',
          cfopEntrada: '2102',
          cstOuCsosnEntrada: '00',
        },
      },
    ],
    {
      regimeTributario: 'real',
      ufOrigem: 'PR',
      ufDestino: 'SP',
      finalidadeOperacao: 'uso_consumo',
      indFinal: 1,
      destinatarioContribuinte: false,
      stForcado: false,
      anoCalendario: 2026,
      marco,
      reforma,
      ds,
    }
  );
  assert.equal(campoPara(pf.itens[0], 'CFOP'), '6108');
  assert.equal(pf.itens[0].aliquotasVigentes.icmsInterestadualEsperadoPct, 4);
  assert.equal(pf.itens[0].aliquotasVigentes.difalAplicavel, true);
});

// ───────────────────── C07..C12: DISPARO REATIVO DE CENÁRIO ─────────────────────

test('C07 Recálculo reativo na troca sequencial de REGIME (simples -> simples_hibrido -> presumido -> real)', () => {
  const itens = [
    {
      codigoProduto: 'SKU-07',
      descricao: 'Papel sulfite A4 75g caixa 10 resmas',
      ncm: '48025610',
      quantidade: 5,
      valorUnitario: 220,
      credIcmsEntrada: 132,
      credPisCofinsEntrada: 101.75,
      temSt: false,
    },
  ];
  let cen = criarCenarioSimulacaoPadrao({ regime: 'simples', ufOrigem: 'PR', ufDestino: 'PR', ano: 2026 });

  const rSn = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(rSn.itens[0].cstOuCsosn, '102');
  assert.equal(rSn.itens[0].cClassTrib, '');

  cen = aplicarCenarioSimulacao(cen, { regime: 'simples_hibrido', ano: 2027 }).cenario;
  const rHib = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(rHib.itens[0].cstOuCsosn, '102');
  assert.equal(rHib.itens[0].splitPaymentAtivoNoCenario, true);

  cen = aplicarCenarioSimulacao(cen, { regime: 'presumido' }).cenario;
  const rLp = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(rLp.itens[0].cstOuCsosn, '00');
  assert.equal(rLp.itens[0].cfopSaida, '5102');

  cen = aplicarCenarioSimulacao(cen, { regime: 'real' }).cenario;
  const rLr = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(rLr.itens[0].cstOuCsosn, '00');
  assert.ok(rLr.itens[0].custoUnitarioReal < rSn.itens[0].custoUnitarioReal, 'Lucro Real aproveita créditos na entrada normal');
});

test('C08 Recálculo reativo na troca de UF DESTINO (PR -> SP -> SC -> PR): CFOP, operação e MVA ajustada', () => {
  const itens = [
    {
      codigoProduto: 'SKU-08',
      descricao: 'Cimento Portland CP-II 50kg',
      ncm: '25230000',
      cest: '0500100',
      quantidade: 10,
      valorUnitario: 35,
      temSt: true,
    },
  ];
  let cen = criarCenarioSimulacaoPadrao({ regime: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', ano: 2026 });
  const resPr = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(resPr.cenario.operacao, 'interna');
  assert.equal(resPr.itens[0].cfopSaida, '5405');

  cen = aplicarCenarioSimulacao(cen, { ufDestino: 'SP' }).cenario;
  const resSp = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(resSp.cenario.operacao, 'interestadual');
  assert.equal(resSp.itens[0].cfopSaida, '6405');
  assert.equal(resSp.itens[0].aliqInterestadualPct, 12);
  assert.ok(resSp.itens[0].mvaAjustadaPct >= resSp.itens[0].mvaOriginalPct);

  cen = aplicarCenarioSimulacao(cen, { ufDestino: 'SC' }).cenario;
  const resSc = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(resSc.cenario.operacao, 'interestadual');
  assert.equal(resSc.itens[0].cfopSaida, '6405');
  assert.ok(resSc.itens[0].mvaAjustadaPct >= resSc.itens[0].mvaOriginalPct);

  cen = aplicarCenarioSimulacao(cen, { ufDestino: 'PR' }).cenario;
  const resBack = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(resBack.cenario.operacao, 'interna');
  assert.equal(resBack.itens[0].cfopSaida, '5405');
});

test('C09 Recálculo reativo na troca de FINALIDADE (comercializacao -> uso_consumo -> ativo_imobilizado)', () => {
  const itens = [
    {
      codigoProduto: 'SKU-09',
      descricao: 'Compressor industrial portátil 2HP',
      ncm: '84148019',
      quantidade: 1,
      valorUnitario: 1000,
      credIcmsEntrada: 120,
      credPisCofinsEntrada: 92.5,
      temSt: false,
    },
  ];
  let cen = criarCenarioSimulacaoPadrao({ regime: 'real', ufOrigem: 'PR', ufDestino: 'PR', finalidade: 'comercializacao', ano: 2026, stForcado: false });
  const resRev = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(resRev.itens[0].cfopSaida, '5102');

  cen = aplicarCenarioSimulacao(cen, { finalidade: 'uso_consumo' }).cenario;
  const resCons = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.ok(resCons.itens[0].custoUnitarioReal > resRev.itens[0].custoUnitarioReal, 'Uso/consumo glosa crédito CPC 16');

  cen = aplicarCenarioSimulacao(cen, { finalidade: 'ativo_imobilizado' }).cenario;
  const resAtivo = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(resAtivo.itens[0].cfopSaida, '5551', 'Venda de bem do ativo imobilizado usa CFOP 5551');
});

test('C10 Recálculo reativo na troca de indFinal (0 contribuinte -> 1 consumidor final) altera CFOP 6102 <-> 6108', () => {
  const itens = [
    {
      codigoProduto: 'SKU-10',
      descricao: 'Caderno universitário 200 folhas',
      ncm: '48202000',
      quantidade: 20,
      valorUnitario: 25,
      temSt: false,
    },
  ];
  let cen = criarCenarioSimulacaoPadrao({
    regime: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'RJ',
    indFinal: 0,
    stForcado: false,
    ano: 2026,
  });
  const r0 = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(r0.itens[0].cfopSaida, '6102');

  cen = aplicarCenarioSimulacao(cen, { indFinal: 1 }).cenario;
  assert.equal(cen.destinatarioContribuinte, false);
  const r1 = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(r1.itens[0].cfopSaida, '6108');
});

test('C11 Recálculo reativo na troca de ANO (2026 -> 2027) ativa Imposto Seletivo MP 1.399/2026 e alíquotas 2027', () => {
  const itens = [
    {
      codigoProduto: 'SKU-11',
      descricao: 'Cerveja de malte lata 350ml',
      ncm: '22030000',
      cest: '0302200',
      quantidade: 10,
      valorUnitario: 6,
      temSt: true,
    },
  ];
  let cen = criarCenarioSimulacaoPadrao({ regime: 'real', ufOrigem: 'PR', ufDestino: 'PR', ano: 2026 });
  const r26 = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.equal(r26.itens[0].aliqIsPct, 0, 'Em 2026 IS é zero (vigência inicia em 02/02/2027)');
  assert.equal(r26.itens[0].vIsUnit, 0);

  cen = aplicarCenarioSimulacao(cen, { ano: 2027 }).cenario;
  const r27 = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  assert.ok(r27.itens[0].aliqIsPct > 0, 'Em 2027 (15/06/2027 >= 02/02/2027) IS incide para cerveja 2203');
  assert.ok(r27.itens[0].vIsUnit > 0);
  assert.ok(r27.itens[0].aliqCbsPct >= 8.8);
});

test('C12 Recálculo reativo Com Split Payment vs Sem Split Payment fecha em 0 centavos (DecimalHalfEven)', () => {
  const itens = [
    {
      codigoProduto: 'SKU-12',
      descricao: 'Notebook corporativo 14 polegadas',
      ncm: '84713012',
      cClassTrib: '000001',
      cstIbsCbs: '000',
      quantidade: 3,
      valorUnitario: 3500,
      temSt: false,
    },
  ];
  let cen = criarCenarioSimulacaoPadrao({
    regime: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    ano: 2027,
    splitPayment: true,
    stForcado: false,
  });
  const comSplit = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  const itCom = comSplit.itens[0];
  assert.equal(itCom.splitPaymentAtivoNoCenario, true);
  assert.ok(itCom.splitRetidoUnit > 0);
  assert.equal(itCom.saldoGuiaVencimentoUnit, 0);

  const somaComDec = new DecimalHalfEven(itCom.valorLiquidoRecebidoNoAtoUnit)
    .plus(itCom.splitRetidoUnit)
    .toDecimalPlaces(2)
    .toNumber();
  assert.equal(somaComDec, itCom.precoFinalUnit, 'Fechamento Com Split Payment em 0 centavos');

  cen = aplicarCenarioSimulacao(cen, { splitPayment: false }).cenario;
  const semSplit = recalcularCenarioFiscal({ cenario: cen, itens, marco, reforma, ds });
  const itSem = semSplit.itens[0];
  assert.equal(itSem.splitPaymentAtivoNoCenario, false);
  assert.equal(itSem.splitRetidoUnit, 0);
  assert.equal(itSem.valorLiquidoRecebidoNoAtoUnit, itSem.precoFinalUnit);
  assert.equal(itSem.saldoGuiaVencimentoUnit, itCom.splitRetidoUnit);
});

// ───────────────────── C13..C17: MVA / ALÍQUOTAS MULTI-UF & CPC 16 ─────────────────────

test('C13 MVA/Alíquota PR conhecida: Cerveja 2203.00.00 -> MVA 140%, ICMS 27% + 2% FECOP (29%) e modal regular 19,50%', () => {
  const res = resolverCestMvaSeguro({
    ncm: '22030000',
    cest: '0302200',
    descricao: 'Cerveja pilsen 350ml',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(res.sujeitoSt, true);
  assert.equal(res.mvaOriginalPct, 140);

  const cen = criarCenarioSimulacaoPadrao({ regime: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', ano: 2026 });
  const calc = recalcularCenarioFiscal({
    cenario: cen,
    itens: [
      { codigoProduto: 'C13A', descricao: 'Cerveja pilsen', ncm: '22030000', cest: '0302200', quantidade: 1, valorUnitario: 10, temSt: true },
      { codigoProduto: 'C13B', descricao: 'Cadeira ergonômica escritório', ncm: '94013900', quantidade: 1, valorUnitario: 500, temSt: false },
    ],
    marco,
    reforma,
    ds,
  });
  assert.equal(calc.itens[0].aliqIcmsPct, 27);
  assert.equal(calc.itens[0].fecopPct, 2);
  assert.equal(calc.itens[1].aliqIcmsPct, 19.5);
  assert.equal(calc.itens[1].fecopPct, 0);
});

test('C14 Multi-UF SC: redução de 30% na MVA para Simples Nacional + cBenef SC800001 compatível', () => {
  const mvaGeral = resolverCestMvaSeguro({
    ncm: '25230000',
    cest: '0500100',
    descricao: 'Cimento Portland CP-II 50kg',
    uf: 'SC',
    dataFatoGerador: '2026-06-01',
    destinatarioSimplesNacional: false,
  });
  const mvaSn = resolverCestMvaSeguro({
    ncm: '25230000',
    cest: '0500100',
    descricao: 'Cimento Portland CP-II 50kg',
    uf: 'SC',
    dataFatoGerador: '2026-06-01',
    destinatarioSimplesNacional: true,
  });
  assert.equal(mvaSn.reducaoMvaSimplesScPct, 30);
  const esperado = new DecimalHalfEven(mvaGeral.mvaOriginalPct).mul(0.7).toDecimalPlaces(2).toNumber();
  assert.equal(mvaSn.mvaEfetivaScPct, esperado);

  const valCbSc = validarCompatibilidadeCBenef({
    uf: 'SC',
    regime: 'presumido',
    cstOuCsosn: '40',
    cBenef: 'SC800001',
    ncm: '84148019',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(valCbSc.valido, true);
});

test('C15 Multi-UF SP: exclusão bitemporal de ST para autopeça 8708.29.99 em 01/10/2026 + trava cBenef SP pós 07/2026', () => {
  const antes = resolverCestMvaSeguro({
    ncm: '87082999',
    cest: '0101200',
    descricao: 'Para-choque dianteiro automotivo',
    uf: 'SP',
    dataFatoGerador: '2026-06-01',
  });
  const depois = resolverCestMvaSeguro({
    ncm: '87082999',
    cest: '0101200',
    descricao: 'Para-choque dianteiro automotivo',
    uf: 'SP',
    dataFatoGerador: '2026-10-01',
  });
  assert.equal(antes.sujeitoSt, true);
  assert.equal(depois.sujeitoSt, false);
  assert.equal(depois.excluidoDaSt, true);

  const checkSemCbSp = validarCompatibilidadeCBenef({
    uf: 'SP',
    regime: 'real',
    cstOuCsosn: '40',
    cBenef: 'SEM_CBENEF',
    ncm: '87082999',
    dataFatoGerador: '2026-07-15',
  });
  assert.equal(checkSemCbSp.bloqueadoRejeicao928_930, true);
});

test('C16 CPC 16 entrada ST CRT 1 (1403 / CSOSN 500): sem acréscimo artificial de ICMS e soma fecha 0 centavos', () => {
  const itemBase = {
    codigo: 'ST-16',
    descricao: 'Cerveja pilsen',
    ncm: '22030000',
    crtEmitente: '1',
    csosn: '500',
    cfopEntradaMapeado: '1403',
    temSt: true,
    pisCofinsMonofasico: true,
    destinacao: 'comercializacao',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    quantidade: 10,
    valorBrutoEntrada: 280,
    icmsStEntrada: 0,
    credIcmsEntrada: 0,
    credPisCofinsEntrada: 0,
  };

  for (const reg of ['simples', 'simples_hibrido', 'presumido', 'real']) {
    const c = calcularCustoAquisicaoReal(itemBase, reg, {
      destinoItem: 'comercializacao',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      ano: 2026,
      marco,
    });
    assert.equal(c.custoAquisicaoReal, 280, `${reg}: compra CRT 1 ST não pode inflar custo`);
    assert.equal(c.custoUnitarioReal, 28);
  }
});

test('C17 CPC 16 entrada normal CRT 3 (CST 00): comparação Real (aproveita ICMS+PIS/COFINS) vs Presumido vs Simples', () => {
  const itemNormal = {
    codigo: 'NRM-17',
    descricao: 'Cloro granular uso geral',
    ncm: '28289011',
    crtEmitente: '3',
    cstIcms: '00',
    cfopEntradaMapeado: '1102',
    temSt: false,
    destinacao: 'comercializacao',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    quantidade: 10,
    valorBrutoEntrada: 1000,
    ipiEntrada: 0,
    credIcmsEntrada: 120,
    credPisCofinsEntrada: 92.5,
  };

  const cReal = calcularCustoAquisicaoReal(itemNormal, 'real', {
    destinoItem: 'comercializacao',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    ano: 2026,
    marco,
  });
  const cPres = calcularCustoAquisicaoReal(itemNormal, 'presumido', {
    destinoItem: 'comercializacao',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    ano: 2026,
    marco,
  });
  const cSn = calcularCustoAquisicaoReal(itemNormal, 'simples', {
    destinoItem: 'comercializacao',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    ano: 2026,
    marco,
  });

  assert.equal(cReal.custoAquisicaoReal, 787.5);
  assert.equal(cPres.custoAquisicaoReal, 880);
  assert.equal(cSn.custoAquisicaoReal, 1000);
});

// ───────────────────── C18..C21: BLOQUEIOS, DEP-6, ANTI-LEAK & ANTI-TRUNCAMENTO ─────────────────────

test('C18 Bloqueio Rejeição 928 (CST 10 + PR820001): severidade BLOQUEANTE e cBenef PARA = SEM_CBENEF', () => {
  const rel = fromParametrizacaoErp(
    [
      {
        codigoProduto: '928-18',
        descricao: 'Perfume 100ml',
        ncm: '33030010',
        cest: '2000700',
        cfopOrigem: '5405',
        cfopEntradaSugerido: '1403',
        cfopSaidaSugerido: '5405',
        cstIcmsOrigem: '10',
        beneficioIcmsPr: 'PR820001',
        cClassTribSugerido: '000001',
        cstIbsCbsSugerido: '000',
        reducaoIbsCbsPct: 0,
        fcpPct: 2,
        valorUnitario: 100,
        quantidade: 1,
      },
    ],
    {
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
      marco,
      reforma,
      ds,
    }
  );
  const it = rel.itens[0];
  assert.equal(it.severidade, 'BLOQUEANTE');
  assert.ok(it.ocorrencias.some((o) => o.codigo === 'CONFLITO_CBENEF_REJEICAO_928'));
  assert.equal(campoPara(it, 'cBenef'), 'SEM_CBENEF');
});

test('C19 Preservação v8.7.1-E1: 3808.94.19 Cloro Pastilha Piscina sem MAPA bloqueado de Anexo IX', () => {
  const refino = refinarOpcoesCClassTrib({
    ncm: '38089419',
    descricao: 'Cloro em pastilha para piscina 200g',
    regime: 'real',
    anoApuracao: 2027,
    dataFatoGerador: '2027-06-01',
  });
  assert.equal(refino.enquadramentoV4.status, 'AUTO');
  assert.equal(refino.sugestoesPrincipais[0]?.cClassTrib, '000001');
  assert.equal(refino.sugestoesPrincipais[0]?.reducaoPct, 0);
  const codigosAgroBloqueados = new Set(['200038', '515001']);
  const sugAgro = refino.sugestoesPrincipais.find((s) => codigosAgroBloqueados.has(s.cClassTrib));
  const catAgro = refino.catalogoCompletoFiltrado.find((s) => codigosAgroBloqueados.has(s.cClassTrib));
  assert.equal(sugAgro, undefined, 'Domissanitário/piscina sem MAPA jamais pode receber Anexo IX em sugestoesPrincipais');
  assert.equal(catAgro, undefined, 'Domissanitário/piscina sem MAPA jamais pode receber Anexo IX em catalogoCompletoFiltrado');
});

test('C20 Anti-State Leak + Imutabilidade XML: vínculo isolado em Parametrizar e DEP-6 preservado', async () => {
  const { resolverVinculoItemLoteAtivo, aplicarParametrizacaoDeParaNoItem } = await import('../components/Parametrizar.tsx');

  const vinc = resolverVinculoItemLoteAtivo({
    textoAtivo: 'Biscoito recheado chocolate',
    ncmAtivo: '19053100',
    itemLoteSelecionado: {
      codigoProduto: 'ARROZ-1',
      descricao: 'Arroz branco tipo 1 5kg',
      ncm: '10063021',
      cfopOrigem: '5102',
      cfopEntradaSugerido: '1102',
      cfopSaidaSugerido: '5102',
      reducaoIbsCbsPct: 0,
      fcpPct: 0,
      valorUnitario: 25,
      quantidade: 1,
      custoCpc16: {
        quantidade: 1,
        valorProdutoBruto: 25,
        descontoIncondicional: 0,
        valorProdutoLiquido: 25,
        freteNfe: 0,
        seguroNfe: 0,
        outrasDespesasNfe: 0,
        freteCteFob: 0,
        freteCteFobUnitario: 0,
        icmsCteFob: 0,
        freteSeguroOutrosTotal: 0,
        vPisEntrada: 0,
        vCofinsEntrada: 0,
        vIbsEntrada: 0,
        vCbsEntrada: 0,
        vIsEntrada: 0,
        vFecopSt: 0,
        vDifalCalculado: 0,
        vFecopDifalCalculado: 0,
        vAntecipacao4Pct: 0,
        tributosNaoRecuperaveis: { ipi: 0, icmsSt: 0, fecopSt: 0, ii: 0, impostoSeletivo: 0, difalOuAntecipacao: 0, ibsCbsNaoRecuperavel: 0, total: 0 },
        creditosRecuperaveis: { icmsNfe: 0, icmsCteFob: 0, icmsTotal: 0, pisCofinsNfe: 0, pisCofinsCteFob: 0, pisCofinsTotal: 0, ipi: 0, ibs: 0, cbs: 0, total: 0 },
        tributosInclusosSemCreditoInformativo: 0,
        custoAterrissadoBruto: 25,
        cmvLiquidoTotal: 25,
        cmvLiquidoUnitario: 25,
        cmvLiquidoUnitarioPrecisao4: 25,
        glosadoPorDestinacao: false,
        memoriaCalculo: [],
      },
    },
  });
  assert.equal(vinc.vinculado, false);
  assert.equal(vinc.custoCpc16, undefined);

  const relPendente = fromParametrizacaoErp(
    [
      {
        codigoProduto: 'DEP6-20',
        descricao: 'Trator agrícola pesado 180cv',
        ncm: '87019490',
        cfopOrigem: '5102',
        cfopEntradaSugerido: '1102',
        cfopSaidaSugerido: '5102',
        cstIcmsOrigem: '00',
        reducaoIbsCbsPct: 0,
        fcpPct: 0,
        valorUnitario: 100000,
        quantidade: 1,
        itemAuditado: {
          nItem: 1,
          cProd: 'DEP6-20',
          xProd: 'Trator agrícola pesado 180cv',
          ncm: '87019490',
          ncmEscrituradoEntrada: '02071400',
          origTabelaA: 0,
          emitCrt: '3',
          ufOrigem: 'PR',
          ufDestino: 'PR',
          dhEmi: '2026-06-01T10:00:00-03:00',
          cfopEntrada: '1102',
          cstOuCsosnEntrada: '00',
          tributacaoReforma: { enquadramentoPendente: true, requerConferenciaAnexoIX: true, reducaoIbsCbsPct: 0 },
        },
      },
    ],
    { regimeTributario: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, marco, reforma, ds }
  );

  const aplicado = aplicarParametrizacaoDeParaNoItem(
    {
      codigoProduto: 'DEP6-20',
      descricao: 'Trator agrícola pesado 180cv',
      ncm: '87019490',
      cfopOrigem: '5102',
      cfopEntradaSugerido: '1102',
      cfopSaidaSugerido: '5102',
      reducaoIbsCbsPct: 0,
      fcpPct: 0,
      valorUnitario: 100000,
      quantidade: 1,
      itemAuditado: {
        nItem: 1,
        cProd: 'DEP6-20',
        xProd: 'Trator agrícola pesado 180cv',
        ncm: '87019490',
        ncmEscrituradoEntrada: '02071400',
      },
    },
    relPendente.itens[0]
  );
  assert.equal(aplicado.itemAuditado.ncmEscrituradoEntrada, '02071400');
  assert.equal(aplicado.cClassTribSugerido, '', 'DEP-6 proíbe 000001 quando Anexo IX está pendente');
});

test('C21 Relatórios HTML/TXT/CSV & ERP sem truncamento de códigos/descrições longas e protegidos contra XSS', () => {
  const codLongo = 'SKU-PORTELA-EXTRA-LONG-2026-ABCDE-99887766';
  const descLonga =
    'Equipamento Industrial de Precisão Hidráulica com Comando Eletroeletrônico Integrado Modelo Serie 9000 <script>alert(1)</script> Garantia Estendida';
  const rel = fromParametrizacaoErp(
    [
      {
        codigoProduto: codLongo,
        descricao: descLonga,
        ncm: '84713012',
        cfopOrigem: '5102',
        cfopEntradaSugerido: '1102',
        cfopSaidaSugerido: '5102',
        cstIcmsOrigem: '00',
        reducaoIbsCbsPct: 0,
        fcpPct: 0,
        valorUnitario: 5000,
        quantidade: 1,
      },
    ],
    { regimeTributario: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, marco, reforma, ds }
  );

  const html = gerarHtmlRelatorioDePara(rel);
  const txt = gerarTxtRelatorioDePara(rel);
  const csv = gerarCsvDeParaAuditoria(rel);

  assert.ok(html.includes(codLongo));
  assert.ok(html.includes('Garantia Estendida'));
  assert.equal(html.includes('<script>'), false, 'HTML deve escapar script via esc()');
  assert.ok(html.includes('overflow-wrap: anywhere'));
  assert.ok(txt.includes(codLongo));
  assert.ok(txt.includes('Garantia Estendida'));
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes(codLongo));

  const erpHtml = gerarRelatorioErpDetalhadoHtml({
    contexto: {
      emitente: { uf: 'PR', regime: 'presumido', crt: '3' },
      destinatario: { uf: 'PR' },
      operacao: { tipo: 'interna', finalidade: 'comercializacao', anoReforma: 2026 },
    },
    itens: [{ cProd: codLongo, xProd: descLonga, ncm: '84713012', cfop: '1403', cstIcms: '60' }],
  });
  assert.ok(erpHtml.includes(codLongo));
  assert.ok(erpHtml.includes('Garantia Estendida'));
  assert.equal(erpHtml.includes('<script>'), false);
  assert.ok(erpHtml.includes('overflow-wrap: anywhere'));
  assert.ok(!/>1403</.test(erpHtml), 'Relatório ERP não deve emitir CFOP 1403 de entrada');
});

// ───────────────────── C22..C24: JSDOM UI, PARIDADE KPI, ACT=0 & DEP-1 ─────────────────────

test('C22 PainelDeParaFiscal + ConfirmacaoGranularCamposCard em JSDOM: paridade KPIs, botão Mostrar Todos (44px) e bloqueio CFOP 1403', async () => {
  const env = montarJsdom();
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const PainelDeParaFiscal = (await import('../components/relatorios/PainelDeParaFiscal.tsx')).default;

    const relDivergenteKpi = fromParametrizacaoErp(
      [
        {
          codigoProduto: 'UI-01',
          descricao: 'Cerveja pilsen lata',
          ncm: '22030000',
          cest: '0302200',
          cfopOrigem: '5405',
          cfopEntradaSugerido: '1403',
          cfopSaidaSugerido: '5405',
          cstIcmsOrigem: '60',
          cClassTribSugerido: '000001',
          cstIbsCbsSugerido: '000',
          reducaoIbsCbsPct: 0,
          fcpPct: 2,
          valorUnitario: 10,
          quantidade: 1,
        },
        {
          codigoProduto: 'UI-02',
          descricao: 'Trator agrícola pesado',
          ncm: '87019490',
          cfopOrigem: '5102',
          cfopEntradaSugerido: '1102',
          cfopSaidaSugerido: '5102',
          cstIcmsOrigem: '00',
          reducaoIbsCbsPct: 0,
          fcpPct: 0,
          valorUnitario: 10000,
          quantidade: 1,
        },
      ],
      { regimeTributario: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, marco, reforma, ds }
    );
    // Simular KPI legado desatualizado no input para comprovar recálculo paritário no componente
    relDivergenteKpi.resumoKpis.totalItens = 999;

    // Também simular item ENTRADA_XML com 1403 no CFOP para garantir que ConfirmacaoGranularCamposCard não inicialize com 1403
    relDivergenteKpi.itens[1].camposComparativos = relDivergenteKpi.itens[1].camposComparativos.map((c) =>
      c.campo === 'CFOP' ? { ...c, valorRecomendado: '1403' } : c
    );

    const host = env.w.document.getElementById('casos-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(PainelDeParaFiscal, {
          relatorio: relDivergenteKpi,
          filtroInicial: 'PENDENTES',
        })
      );
    });

    const statusContagem = host.querySelector('[data-testid="status-contagem-de-para"]');
    assert.ok(statusContagem, 'Status de contagem deve existir');
    assert.ok(statusContagem.textContent.includes('2 no relatório'), 'KPI deve bater exatamente com os 2 itens reais (não 999)');

    const btnMostrarTodos = host.querySelector('[data-testid="btn-mostrar-todos-de-para"]');
    assert.ok(btnMostrarTodos, 'Botão Mostrar todos deve estar visível sob filtro PENDENTES');
    assert.equal(btnMostrarTodos.style.minHeight, '44px');

    await act(async () => {
      btnMostrarTodos.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const cardsTodos = host.querySelectorAll('[data-testid="de-para-item"]');
    assert.equal(cardsTodos.length, 2, 'Mostrar todos exibe todos os 2 itens');

    // Expandir item 2 e checar rótulo de descoberta + select CFOP de saída nunca com 1403
    const btnExpandir2 = cardsTodos[1].querySelector('button[aria-expanded]');
    assert.ok(btnExpandir2.textContent.includes('Editar campos'));
    await act(async () => {
      btnExpandir2.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const selCfop = cardsTodos[1].querySelector('[data-testid="select-granular-cfop"]');
    assert.ok(selCfop, 'Select granular de CFOP deve renderizar');
    assert.notEqual(selCfop.value, '1403', 'ConfirmacaoGranularCamposCard jamais deve inicializar CFOP de Saída com 1403');
    assert.ok(/^[567]\d{3}$/.test(selCfop.value));

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero warnings act(): ${env.actWarnings.join(' | ')}`);
  } finally {
    env.restore();
  }
});

test('C23 Parametrizar em JSDOM: barra rápida de simulação de regime (44px, label htmlFor, aria-live) recalcula De-Para sem act()', async () => {
  const env = montarJsdom();
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Parametrizar = (await import('../components/Parametrizar.tsx')).default;

    const host = env.w.document.getElementById('casos-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(Parametrizar, {
          itensImportados: [
            {
              codigoProduto: 'SIM-23',
              descricao: 'Cerveja pilsen 350ml',
              ncm: '22030000',
              cest: '0302200',
              cfopOrigem: '5405',
              cfopEntradaSugerido: '1403',
              cfopSaidaSugerido: '5405',
              cstIcmsOrigem: '60',
              reducaoIbsCbsPct: 0,
              fcpPct: 2,
              valorUnitario: 6,
              quantidade: 10,
            },
          ],
        })
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 90));
    });

    const toggleCenario = host.querySelector('[data-testid="btn-toggle-cenario-operacao"]');
    assert.equal(toggleCenario.getAttribute('aria-expanded'), 'false', 'Mantém card-cenario-operacao inicialmente fechado');

    const selRegimeRapido = host.querySelector('[data-testid="select-simulacao-regime"]');
    assert.ok(selRegimeRapido, 'Seletor rápido de simulação de regime deve estar visível');
    assert.equal(selRegimeRapido.style.minHeight, '44px');
    const lblRegime = host.querySelector(`label[for="${selRegimeRapido.id}"]`);
    assert.ok(lblRegime, 'Seletor rápido deve ter <label htmlFor> acessível');

    const statusCenario = host.querySelector('[data-testid="feedback-cenario-simulacao"][role="status"][aria-live="polite"]');
    assert.ok(statusCenario, 'Feedback de cenário acessível deve existir');

    // Trocar regime para Simples Nacional via barra rápida -> maqueta XML e De-Para recalculam para CSOSN 500 e DEP-6
    await act(async () => {
      setSelectOrInputValue(env.w, selRegimeRapido, 'simples');
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.match(statusCenario.textContent || '', /Simples Nacional/);

    // Trocar regime para Lucro Real via barra rápida -> recalcula para CST 60 e CFOP 5405
    await act(async () => {
      setSelectOrInputValue(env.w, selRegimeRapido, 'real');
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.match(statusCenario.textContent || '', /Lucro Real/);

    // Expandir item no De-Para e confirmar CFOP 5405 + CST/CSOSN 60 (jamais 1403 ou 500)
    const itemCard = host.querySelector('[data-testid="de-para-item"]');
    assert.ok(itemCard, 'Item De-Para deve estar visível');
    const btnDetalhar = itemCard.querySelector('button[aria-expanded]');
    await act(async () => {
      btnDetalhar.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    const textoTabela = itemCard.textContent || '';
    assert.ok(textoTabela.includes('5405'));
    assert.equal(/\b1403\b/.test(textoTabela), false, 'SAIDA_ERP em Lucro Real não pode exibir CFOP 1403 no De-Para');

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0, `Zero warnings act(): ${env.actWarnings.join(' | ')}`);
  } finally {
    env.restore();
  }
});

test('C24 Precificar toggle Split Payment + invariantes DEP-1, limites <=450 linhas e hookcheck zero violações', async () => {
  const env = montarJsdom();
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const Precificar = (await import('../components/Precificar.tsx')).default;

    const host = env.w.document.getElementById('casos-root');
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Precificar));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const btnSplit = host.querySelector('[data-testid="toggle-split-payment-cenario"]');
    assert.ok(btnSplit, 'Botão toggle Com/Sem Split Payment deve existir no PrecificarCenarioCard');
    assert.equal(btnSplit.style.minHeight, '44px');
    assert.equal(btnSplit.getAttribute('aria-pressed'), 'true');

    await act(async () => {
      btnSplit.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(btnSplit.getAttribute('aria-pressed'), 'false');
    const fbPrec = host.querySelector('[data-testid="feedback-cenario-precificar"][role="status"][aria-live="polite"]');
    assert.ok(fbPrec && /Sem Split Payment/i.test(fbPrec.textContent || ''));

    await act(async () => {
      root.unmount();
    });

    // Verificação DEP-1 em lib/fiscal/* e lib/types/*
    const checkNoNodeImports = (dir) => {
      for (const ent of readdirSync(dir)) {
        const full = join(dir, ent);
        if (statSync(full).isDirectory()) checkNoNodeImports(full);
        else if (/\.(ts|tsx)$/.test(ent)) {
          const src = readFileSync(full, 'utf8');
          assert.equal(
            /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src),
            false,
            `${full} viola DEP-1 ao importar módulo node:*`
          );
        }
      }
    };
    checkNoNodeImports('lib/fiscal');
    checkNoNodeImports('lib/types');

    // Limites estruturais fatiamento UI
    const paramLines = (await fs.readFile('components/Parametrizar.tsx', 'utf8')).split(/\r?\n/).length;
    const precLines = (await fs.readFile('components/Precificar.tsx', 'utf8')).split(/\r?\n/).length;
    assert.ok(paramLines <= 450, `Parametrizar.tsx deve manter <= 450 linhas (atual: ${paramLines})`);
    assert.ok(precLines <= 450, `Precificar.tsx deve manter <= 450 linhas (atual: ${precLines})`);

    // hookcheck em 3 diretórios
    for (const dir of ['components', 'app', 'lib/hooks']) {
      const r = spawnSync(process.execPath, ['scripts/hookcheck.mjs', dir], { encoding: 'utf8' });
      assert.equal(r.status, 0, `hookcheck falhou em ${dir}:\n${r.stdout}\n${r.stderr}`);
    }
    assert.equal(env.actWarnings.length, 0, `Zero warnings act(): ${env.actWarnings.join(' | ')}`);
  } finally {
    env.restore();
  }
});
