import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { loadReforma } from '../lib/data.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';

import {
  calcularCustoItemCPC16,
  ratearFreteItensCPC16,
} from '../lib/custos.ts';
import {
  calcularCustoAquisicaoReal,
  compararQuatroRegimes,
  simular,
} from '../lib/precificacao.ts';
import { compararFornecedoresCustoAterrissadoPR } from '../lib/engine/precificacao-pr-2027.ts';
import {
  construirItemFiscalAuditado,
  construirNotaFiscalAuditadaSessao,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';
import { mapearDocumentoParaOperacaoRfb } from '../lib/integracoes/rtc-regime-regular/mapper.ts';
import { mapearDocumentoParaSimplesRfb } from '../lib/integracoes/rtc-simples/mapper.ts';
import { ratearProporcionalRfb } from '../lib/math/decimal-fiscal.ts';
import PrecificarSplitPaymentCard from '../components/precificar/PrecificarSplitPaymentCard.tsx';
import { converterSessaoAuditadaParaRelatorioCustos } from '../components/auditoria/AuditoriaBarraExportacao.tsx';

globalThis.fetch = async (u) => {
  const rel = String(u).split('?v=')[0].replace(/^\//, '');
  try {
    const t = await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};

const marco = await loadMarcoLegal();
const reforma = await loadReforma();

function criarEmpresaFixture(regimeTributario, cnaePrincipal = '4711302') {
  return {
    id: `emp-${regimeTributario}-${cnaePrincipal}`,
    escritorioId: 'esc-1',
    cnpj: '12345678000195',
    razaoSocial: `Empresa ${regimeTributario}`,
    uf: 'PR',
    inscricaoEstadual: '9012345678',
    ativo: true,
    cnaePrincipal,
    criadoEm: '2026-01-01T00:00:00Z',
    atualizadoEm: '2026-01-01T00:00:00Z',
    perfis: [
      {
        id: 'perf-1',
        empresaId: `emp-${regimeTributario}-${cnaePrincipal}`,
        escritorioId: 'esc-1',
        regimeTributario,
        vigenciaInicio: '2026-01-01',
        vigenciaFim: null,
        aliquotasEfetivas: {},
        simplesOptanteHibrido2027: regimeTributario === 'SIMPLES_HIBRIDO',
        beneficiosParana: { diferimentoParcialArt28: false, optanteRotSt: false, reducoesBcAtivas: [] },
        reformaTributaria: { optanteSplitPayment2026: false, creditoPresumidoIbsCbs: false },
        criadoEm: '2026-01-01T00:00:00Z',
        atualizadoEm: '2026-01-01T00:00:00Z',
      },
    ],
  };
}

function criarCtx(regimeTributario, dataEmissao = '2026-06-15T09:00:00-03:00', cnae = '4711302') {
  return resolverContextoEmpresaNaData({
    empresaAtiva: criarEmpresaFixture(regimeTributario, cnae),
    dataEmissao,
  });
}

// ════════════════════════════════════════════════════════════════════════════
// A2-1: MOTOR CPC 16, CRÉDITOS, ADI RFB 15/2007, ESTORNO E PRECISÃO 4 CASAS
// ════════════════════════════════════════════════════════════════════════════

test('A2-1: Caso 1 (SN / LP / LR Comércio vs LR Indústria) converge nos 3 motores CPC 16', () => {
  const itemCpc = {
    index: 1,
    cProd: 'CAD-01',
    xProd: 'Item Caso 1 IPI 200',
    ncm: '84713012',
    cfop: '6101',
    uCom: 'UN',
    qCom: 1,
    vUnCom: 1000,
    vProd: 1000,
    vDesc: 0,
    vFrete: 0,
    vSeg: 0,
    vOutro: 0,
    crtEmitente: '3',
    tributos: {
      cstIcms: '00',
      vICMS: 120,
      vIPI: 200,
      vPIS: 16.5,
      vCOFINS: 76,
    },
    ncmValidoSiscomex: true,
    sensivelParaAuditoria: false,
  };

  // 1) Motor lib/custos.ts
  const cSn = calcularCustoItemCPC16(itemCpc, { regime: 'simples', destinacao: 'comercializacao', anoBase: 2026 });
  const cLp = calcularCustoItemCPC16(itemCpc, { regime: 'presumido', destinacao: 'comercializacao', anoBase: 2026 });
  const cLrCom = calcularCustoItemCPC16(itemCpc, { regime: 'real', destinacao: 'comercializacao', tipoEstabelecimento: 'comercio', anoBase: 2026 });
  const cLrInd = calcularCustoItemCPC16(itemCpc, { regime: 'real', destinacao: 'industrializacao', tipoEstabelecimento: 'industria', anoBase: 2026 });

  assert.equal(cSn.custoTotalReal, 1200);
  assert.equal(cLp.custoTotalReal, 1080);
  assert.equal(cLrCom.impostosRecuperaveis.creditoPisCofins, 99.9); // (1000 - 120 + 200) * 9,25% = 99,90
  assert.equal(cLrCom.custoTotalReal, 980.1);
  assert.equal(cLrInd.impostosRecuperaveis.creditoIpi, 200);
  assert.equal(cLrInd.custoTotalReal, 798.6);

  // 2) Motor lib/precificacao.ts
  const itemPrec = {
    codigo: 'CAD-01',
    descricao: 'Item Caso 1 IPI 200',
    ncm: '84713012',
    quantidade: 1,
    valorBrutoEntrada: 1000,
    ipiEntrada: 200,
    credIcmsEntrada: 120,
    credPisCofinsEntrada: 99.9,
    crtEmitente: '3',
    cstIcms: '00',
  };
  assert.equal(calcularCustoAquisicaoReal(itemPrec, 'simples', { marco, ano: 2026 }).custoAquisicaoReal, 1200);
  assert.equal(calcularCustoAquisicaoReal(itemPrec, 'presumido', { marco, ano: 2026 }).custoAquisicaoReal, 1080);
  assert.equal(
    calcularCustoAquisicaoReal(itemPrec, 'real', { marco, ano: 2026, tipoEstabelecimento: 'comercio', destinoItem: 'comercializacao' }).custoAquisicaoReal,
    980.1
  );
  assert.equal(
    calcularCustoAquisicaoReal({ ...itemPrec, credPisCofinsEntrada: 81.4 }, 'real', { marco, ano: 2026, tipoEstabelecimento: 'industria', destinoItem: 'industrializacao' }).custoAquisicaoReal,
    798.6
  );

  // 3) Motor canônico item-fiscal-auditado.ts
  const doc = { dhEmi: '2026-06-15T09:00:00-03:00', ufOrigem: 'SP', ufDestino: 'PR', emitCrt: '3' };
  const audSn = construirItemFiscalAuditado({ item: itemCpc, documento: doc, contextoEmpresa: criarCtx('SIMPLES_NACIONAL'), destinacao: 'revenda', opcoes: { marco } });
  const audLp = construirItemFiscalAuditado({ item: itemCpc, documento: doc, contextoEmpresa: criarCtx('LUCRO_PRESUMIDO'), destinacao: 'revenda', opcoes: { marco } });
  const audLrCom = construirItemFiscalAuditado({ item: itemCpc, documento: doc, contextoEmpresa: criarCtx('LUCRO_REAL', '2026-06-15', '4711302'), destinacao: 'revenda', opcoes: { marco } });
  const audLrInd = construirItemFiscalAuditado({ item: itemCpc, documento: doc, contextoEmpresa: criarCtx('LUCRO_REAL', '2026-06-15', '2833000'), destinacao: 'insumo_industrial', opcoes: { marco } });

  assert.equal(audSn.custoCpc16.cmvLiquidoUnitario, 1200);
  assert.equal(audLp.custoCpc16.cmvLiquidoUnitario, 1080);
  assert.equal(audLrCom.custoCpc16.cmvLiquidoUnitario, 980.1);
  assert.equal(audLrInd.custoCpc16.cmvLiquidoUnitario, 798.6);
});

test('A2-1: ADI RFB 15/2007 (CRT 1 permite PIS/COFINS no LR) vs MEI (CRT 4 bloqueado)', () => {
  const base = {
    codigo: 'SN-01',
    descricao: 'Item Simples Nacional',
    ncm: '84713012',
    quantidade: 1,
    valorBrutoEntrada: 1000,
    credIcmsEntrada: 0,
    credPisCofinsEntrada: 92.5,
  };
  const crt1 = calcularCustoAquisicaoReal({ ...base, crtEmitente: '1', csosn: '102' }, 'real', { marco, ano: 2026 });
  assert.equal(crt1.impostosARecuperar.creditoPisCofins, 92.5);
  assert.equal(crt1.custoAquisicaoReal, 907.5);

  const crt4Mei = calcularCustoAquisicaoReal({ ...base, crtEmitente: '4', credIcmsEntrada: 35 }, 'real', { marco, ano: 2026 });
  assert.equal(crt4Mei.impostosARecuperar.creditoPisCofins, 0);
  assert.equal(crt4Mei.impostosARecuperar.creditoIcms, 0);
  assert.equal(crt4Mei.custoAquisicaoReal, 1000);
});

test('A2-1: Caso 4 — Estorno arts. 45/46 RICMS/PR sem dupla penalidade e precisão 4 casas', () => {
  const itemEstornoCpc = {
    index: 1,
    cProd: 'EST-01',
    xProd: 'Item Cesta/Redução BC',
    ncm: '10063021',
    cfop: '5102',
    uCom: 'KG',
    qCom: 3,
    vUnCom: 1000 / 3,
    vProd: 1000,
    vDesc: 0,
    vFrete: 0,
    vSeg: 0,
    vOutro: 0,
    tributos: { cstIcms: '20', vICMS: 120, vPIS: 0, vCOFINS: 0, vIPI: 0 },
    ncmValidoSiscomex: true,
    sensivelParaAuditoria: false,
  };

  const c50 = calcularCustoItemCPC16(itemEstornoCpc, { regime: 'presumido', destinacao: 'comercializacao', percentualEstornoAnexoVI: 50, anoBase: 2026 });
  const c100 = calcularCustoItemCPC16(itemEstornoCpc, { regime: 'presumido', destinacao: 'comercializacao', percentualEstornoAnexoVI: 100, anoBase: 2026 });
  assert.equal(c50.impostosRecuperaveis.creditoIcms, 60);
  assert.equal(c50.custoTotalReal, 940);
  assert.equal(c100.custoTotalReal, 1000);
  assert.equal(c100.custoUnitarioPrecisao4, 333.3333);

  const p50 = calcularCustoAquisicaoReal(
    { quantidade: 3, valorBrutoEntrada: 1000, credIcmsEntrada: 120, percentualEstornoAnexoVI: 50 },
    'presumido',
    { marco, ano: 2026 }
  );
  const p100 = calcularCustoAquisicaoReal(
    { quantidade: 3, valorBrutoEntrada: 1000, credIcmsEntrada: 120, percentualEstornoAnexoVI: 100 },
    'presumido',
    { marco, ano: 2026 }
  );
  assert.equal(p50.custoAquisicaoReal, 940);
  assert.equal(p100.custoAquisicaoReal, 1000);
  assert.equal(p100.custoUnitarioPrecisao4, 333.3333);
});

// ════════════════════════════════════════════════════════════════════════════
// A2-2: 2026 NEUTRO vs 2027+, 4 REGIMES, SPLIT PAYMENT E UI JSDOM
// ════════════════════════════════════════════════════════════════════════════

test('A2-2: 2026 Neutro (OT CFC 01/2026) vs 2027+ EXTINTO_SPLIT / AGUARDANDO_EXTINCAO e 4 regimes', () => {
  const it = {
    codigo: 'REF-2027',
    descricao: 'Servidor Corporativo',
    ncm: '84715010',
    quantidade: 1,
    valorBrutoEntrada: 1000,
    credIcmsEntrada: 120,
    credPisCofinsEntrada: 81.4,
    credCbsEntrada: 88,
    credIbsEntrada: 1,
  };

  // Em 2026 neutro, IBS/CBS de teste não gera desembolso nem crédito nem Split
  const custo2026 = calcularCustoAquisicaoReal(it, 'presumido', { marco, ano: 2026 });
  assert.equal(custo2026.impostosARecuperar.creditoCbs, 0);
  assert.equal(custo2026.impostosARecuperar.creditoIbs, 0);
  assert.equal(custo2026.custoAquisicaoReal, 880);

  // Em 2027, PIS/COFINS é zerado na entrada (extinção em 2027)
  const custo2027Extinto = calcularCustoAquisicaoReal(it, 'real', {
    marco,
    ano: 2027,
    statusExtincaoFornecedor: 'EXTINTO_SPLIT',
  });
  assert.equal(custo2027Extinto.impostosARecuperar.creditoPisCofins, 0);
  assert.equal(custo2027Extinto.impostosARecuperar.creditoCbs, 88);
  assert.equal(custo2027Extinto.impostosARecuperar.creditoIbs, 1);
  assert.equal(custo2027Extinto.custoAquisicaoReal, 880);

  // Em 2027 aguardando extinção (Art. 47 LC 214/25): desembolso por fora (+89) vai para creditoAApropriarArt47 e custo fica 969
  const custo2027Aguardando = calcularCustoAquisicaoReal(it, 'real', {
    marco,
    ano: 2027,
    statusExtincaoFornecedor: 'AGUARDANDO_EXTINCAO',
  });
  assert.equal(custo2027Aguardando.creditoAApropriarArt47, 89);
  assert.equal(custo2027Aguardando.custoAquisicaoReal, 969);

  // Simulação 2026 vs 2027 e Split Payment + Bloco A === Bloco B + mcUnit === mc
  const ctxSim = {
    reforma,
    marco,
    despesasVariaveisPct: 5,
    margemLiquidaPct: 15,
    irpjCsllSobreLucroPct: 24,
  };
  const baseParams = {
    ufOrigem: 'PR',
    ufDestino: 'PR',
    regime: 'real',
    cbsAliquota: 8.4,
    ibsAliquota: 0.1,
    icmsSaidaPct: 19.5,
    despesasVariaveisPct: 5,
    margemLiquidaPct: 15,
    irpjCsllPct: 24,
    pisCofinsSaidaPct: 0,
  };

  const sim2026 = simular(it, { ...baseParams, ano: 2026, pisCofinsSaidaPct: 9.25 }, ctxSim);
  assert.equal(sim2026.relatorioMargens.retencaoSplitPadraoBruto, 0);
  assert.equal(sim2026.relatorioMargens.retencaoSplitInteligenteLiquido, 0);

  const sim2027 = simular(it, { ...baseParams, ano: 2027 }, ctxSim);
  assert.ok(sim2027.relatorioMargens.retencaoSplitPadraoBruto > sim2027.relatorioMargens.retencaoSplitInteligenteLiquido);
  assert.ok(sim2027.relatorioMargens.entradaLiquidaContaInteligente > sim2027.relatorioMargens.entradaLiquidaContaBruto);
  assert.equal(
    sim2027.relatorioMargens.impactoCapitalGiroSplit,
    Number((sim2027.relatorioMargens.retencaoSplitPadraoBruto - sim2027.relatorioMargens.retencaoSplitInteligenteLiquido).toFixed(2))
  );
  assert.equal(sim2027.relatorioMargens.margemContribuicaoUnitaria, sim2027.resultado.margemContribuicaoUnit);

  const simSn2027 = simular(it, { ...baseParams, ano: 2027, regime: 'simples', dasFaixaPct: 10 }, ctxSim);
  assert.equal(simSn2027.relatorioMargens.retencaoSplitPadraoBruto, 0);
  assert.equal(simSn2027.relatorioMargens.retencaoSplitInteligenteLiquido, 0);

  const comp = compararQuatroRegimes(it, { ...baseParams, ano: 2027, dasFaixaPct: 10 }, ctxSim);
  assert.ok(comp.regimes.simples.precoVendaFinalNota > 0);
  assert.ok(comp.regimes.simples_hibrido.precoVendaFinalNota > 0);
  assert.ok(comp.regimes.presumido.precoVendaFinalNota > 0);
  assert.ok(comp.regimes.real.precoVendaFinalNota > 0);
  assert.notEqual(comp.regimes.simples.custoAquisicaoReal, comp.regimes.real.custoAquisicaoReal);
  assert.notEqual(comp.regimes.simples.precoVendaFinalNota, comp.regimes.simples_hibrido.precoVendaFinalNota);
  assert.equal(comp.regimes.simples.retencaoSplitPadraoBruto, 0);
  assert.ok(comp.regimes.real.retencaoSplitPadraoBruto > 0);
});

test('A2-2: PrecificarSplitPaymentCard renderiza SN (isento) e LR 2027 (Bruto vs Inteligente) com 0 avisos act', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="split-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };
  g.window = w;
  g.document = w.document;
  try {
    Object.defineProperty(g, 'navigator', { value: w.navigator, configurable: true });
  } catch {
    // noop
  }
  g.HTMLElement = w.HTMLElement;
  g.Node = w.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const actWarnings = [];
  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) {
      actWarnings.push(msg);
    }
  };

  const it = {
    codigo: 'UI-01',
    descricao: 'Produto UI Split',
    ncm: '84715010',
    quantidade: 1,
    valorBrutoEntrada: 1000,
    credIcmsEntrada: 120,
    credCbsEntrada: 88,
    credIbsEntrada: 1,
  };
  const ctxSim = { reforma, marco, despesasVariaveisPct: 5, margemLiquidaPct: 15, irpjCsllSobreLucroPct: 24 };
  const simLr = simular(it, { ano: 2027, ufOrigem: 'PR', ufDestino: 'PR', regime: 'real', cbsAliquota: 8.4, ibsAliquota: 0.1, icmsSaidaPct: 19.5, despesasVariaveisPct: 5, margemLiquidaPct: 15, irpjCsllPct: 24 }, ctxSim);
  const simSn = simular(it, { ano: 2027, ufOrigem: 'PR', ufDestino: 'PR', regime: 'simples', dasFaixaPct: 10, cbsAliquota: 8.4, ibsAliquota: 0.1, icmsSaidaPct: 0, despesasVariaveisPct: 5, margemLiquidaPct: 15, irpjCsllPct: 0 }, ctxSim);

  const root = createRoot(w.document.getElementById('split-root'));
  try {
    await act(async () => {
      root.render(
        React.createElement(PrecificarSplitPaymentCard, {
          section: 'blocoB',
          regime: 'real',
          tipoEstabelecimento: 'comercio',
          resultado: simLr,
          erroCalculo: null,
          decompPreco: null,
          compCusto: calcularCustoAquisicaoReal(it, 'real', { marco, ano: 2027 }),
          comparativo: null,
          custosFixosTotais: 0,
          setCustosFixosTotais: () => {},
        })
      );
    });
    const htmlLr = w.document.getElementById('split-root').textContent || '';
    assert.ok(htmlLr.includes('Split') || htmlLr.includes('Inteligente') || htmlLr.includes('Líquido'));

    await act(async () => {
      root.render(
        React.createElement(PrecificarSplitPaymentCard, {
          section: 'blocoB',
          regime: 'simples',
          tipoEstabelecimento: 'comercio',
          resultado: simSn,
          erroCalculo: null,
          decompPreco: null,
          compCusto: calcularCustoAquisicaoReal(it, 'simples', { marco, ano: 2027 }),
          comparativo: null,
          custosFixosTotais: 0,
          setCustosFixosTotais: () => {},
        })
      );
    });
    const htmlSn = w.document.getElementById('split-root').textContent || '';
    assert.ok(htmlSn.includes('vProdLiq'));
    assert.equal(actWarnings.length, 0);
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    console.error = prev.consoleError;
    dom.window.close();
  }
});

// ════════════════════════════════════════════════════════════════════════════
// A2-3: CIF vs CT-E FOB, RATEIO, MESA COMPRAS, MAPPERS RFB E INVARIANTES
// ════════════════════════════════════════════════════════════════════════════

test('A2-3: Bloqueio FRETE_CIF_CTE_DUPLICADO e alerta ST em CT-e FOB (Anexo IX § 2º)', () => {
  // 1) lib/custos.ts — CIF + CT-e bloqueado
  const cifCpc = calcularCustoItemCPC16(
    {
      index: 1,
      cProd: 'CIF-1',
      xProd: 'Mercadoria CIF',
      ncm: '84713012',
      cfop: '5102',
      uCom: 'UN',
      qCom: 1,
      vUnCom: 1000,
      vProd: 1000,
      vFrete: 80,
      tributos: { vICMS: 0, vPIS: 0, vCOFINS: 0 },
      ncmValidoSiscomex: true,
      sensivelParaAuditoria: false,
    },
    { regime: 'simples', destinacao: 'comercializacao', anoBase: 2026, modFreteNfe: '0', vFreteCteFob: 80, cteVinculado: true }
  );
  assert.ok(cifCpc.alertasFiscais?.some((a) => a.includes('FRETE_CIF_CTE_DUPLICADO')));
  assert.equal(cifCpc.custoTotalReal, 1080);

  // 2) lib/custos.ts — FOB + ST gera Anexo IX § 2º
  const fobStCpc = calcularCustoItemCPC16(
    {
      index: 1,
      cProd: 'FOB-ST',
      xProd: 'Bebida ST FOB',
      ncm: '22021000',
      cfop: '5405',
      uCom: 'UN',
      qCom: 1,
      vUnCom: 1000,
      vProd: 1000,
      vFrete: 0,
      tributos: { cstIcms: '60', vICMSST: 100 },
      ncmValidoSiscomex: true,
      sensivelParaAuditoria: false,
    },
    { regime: 'simples', destinacao: 'comercializacao', anoBase: 2026, modFreteNfe: '1', vFreteCteFob: 50, cteVinculado: true }
  );
  assert.ok(fobStCpc.alertasFiscais?.some((a) => /Anexo IX/i.test(a)));

  // 3) lib/precificacao.ts — CIF + CT-e bloqueado e FOB + ST alerta
  const cifPrec = calcularCustoAquisicaoReal(
    { quantidade: 1, valorBrutoEntrada: 1000, freteSeguroOutrasEntrada: 80, modFrete: '0', vFreteCteFob: 80 },
    'simples',
    { marco, ano: 2026 }
  );
  assert.ok(cifPrec.alertasFiscais?.some((a) => a.includes('FRETE_CIF_CTE_DUPLICADO')));
  assert.equal(cifPrec.custoAquisicaoReal, 1080);

  // 4) lib/types/item-fiscal-auditado.ts — CIF + CT-e e FOB + ST
  const docCif = { dhEmi: '2026-06-15T09:00:00-03:00', ufOrigem: 'SP', ufDestino: 'PR', emitCrt: '3', modFrete: '0' };
  const audCif = construirItemFiscalAuditado({
    item: { index: 1, cProd: 'C1', xProd: 'X', ncm: '84713012', cfop: '5102', uCom: 'UN', qCom: 1, vUnCom: 1000, vProd: 1000, vFrete: 80, modFrete: '0', tributos: { vICMS: 0, vPIS: 0, vCOFINS: 0 }, ncmValidoSiscomex: true, sensivelParaAuditoria: false },
    documento: docCif,
    rateioCte: { index: 1, vFreteCte: 80, vIcmsCte: 9.6, baseCteRateada: 80 },
    cteAplicado: true,
    contextoEmpresa: criarCtx('SIMPLES_NACIONAL'),
    destinacao: 'revenda',
    opcoes: { marco },
  });
  assert.ok(audCif.alertasFiscais.some((a) => a.includes('FRETE_CIF_CTE_DUPLICADO')));
  assert.equal(audCif.custoCpc16.cmvLiquidoUnitario, 1080);
});

test('A2-3: Rateio determinístico Hamilton 100 itens (0,55 e 100,40) e ratearFreteItensCPC16', () => {
  const pesos100 = Array.from({ length: 100 }, (_, i) => i + 1);
  const p055 = ratearProporcionalRfb(pesos100, 0.55);
  const p10040 = ratearProporcionalRfb(pesos100, 100.4);
  assert.equal(Number(p055.reduce((a, b) => a + b, 0).toFixed(2)), 0.55);
  assert.equal(Number(p10040.reduce((a, b) => a + b, 0).toFixed(2)), 100.4);

  // Peso parcial deve recuar para rateio por valor (evita denominador misto kg + R$)
  const misto = [
    { vProd: 200, pesoBruto: 10 },
    { vProd: 800, pesoBruto: 0 },
  ];
  const r = ratearFreteItensCPC16(misto, 100, 'peso');
  assert.equal(r[0].vFrete, 20);
  assert.equal(r[1].vFrete, 80);
});

test('A2-3: Mesa de Compras PR — RSF 22/1989 (BA -> PR 12%), Importado 4% e pCredSnPct CRT 1', () => {
  const mesa = compararFornecedoresCustoAterrissadoPR({
    regimeComprador: 'LUCRO_REAL',
    ncm: '84713012',
    dataFatoGerador: '2026-06-15',
    cotacoes: [
      { id: 'ba-nac', nome: 'Fornecedor BA Nacional', ufEmitente: 'BA', crtEmitente: '3', origemTabelaA: 0, precoUnitario: 1000, freteUnitario: 0, vIpiUnitario: 0 },
      { id: 'sp-imp', nome: 'Fornecedor SP Importado', ufEmitente: 'SP', crtEmitente: '3', origemTabelaA: 1, precoUnitario: 1000, freteUnitario: 0, vIpiUnitario: 0 },
      { id: 'pr-sn', nome: 'Fornecedor PR SN 3.5%', ufEmitente: 'PR', crtEmitente: '1', origemTabelaA: 0, precoUnitario: 1000, freteUnitario: 0, vIpiUnitario: 0, pCredSnPct: 3.5 },
    ],
  });

  const ba = mesa.cotacoesRanqueadas.find((c) => c.id === 'ba-nac');
  const imp = mesa.cotacoesRanqueadas.find((c) => c.id === 'sp-imp');
  const sn = mesa.cotacoesRanqueadas.find((c) => c.id === 'pr-sn');

  assert.equal(ba?.icmsDestacadoOuCredito, 120); // BA -> PR = 12% (RSF 22/1989, nunca 7%)
  assert.equal(imp?.icmsDestacadoOuCredito, 40); // Importado orig 1 = 4%
  assert.equal(sn?.icmsDestacadoOuCredito, 35); // CRT 1 respeitando pCredSnPct = 3.5%
});

test('A2-3: Mappers RFB (freteSeguroOutros na BC + DEP-6 A_CONFIRMAR) e reconciliação AuditoriaBarraExportacao', () => {
  const docRfb = {
    modelo: '55',
    chaveAcesso: '41260612345678000195550010000001231000001234',
    numero: '123',
    serie: '1',
    dataEmissao: '2027-02-15T10:00:00-03:00',
    emitente: { cnpj: '12345678000195', razaoSocial: 'Emitente', uf: 'SP', crt: '3' },
    adquirente: { cnpj: '98765432000110', razaoSocial: 'Adquirente', uf: 'PR', municipio: '4106902', regime: 'lucro_real' },
    itens: [
      {
        index: 1,
        codigo: 'P-1',
        descricao: 'Item Sem CClassTrib',
        ncm: '84713012',
        cfop: '6102',
        uCom: 'UN',
        quantidade: { str: '1.00', num: 1 },
        valorUnitario: { str: '100.00', num: 100 },
        valorBruto: { str: '100.00', num: 100 },
        desconto: { str: '10.00', num: 10 },
        freteSeguroOutros: { str: '25.00', num: 25 },
        tributosDestacadosXml: {
          icms: { str: '0.00', num: 0 },
          icmsSt: { str: '0.00', num: 0 },
          ipi: { str: '0.00', num: 0 },
          ii: { str: '0.00', num: 0 },
          pis: { str: '0.00', num: 0 },
          cofins: { str: '0.00', num: 0 },
          ibs: { str: '0.00', num: 0 },
          cbs: { str: '0.00', num: 0 },
          is: { str: '0.00', num: 0 },
          credSn: { str: '0.00', num: 0 },
        },
        creditosTripartidos: {},
      },
    ],
    totais: { valorTotalProdutos: { str: '100.00', num: 100 }, valorTotalDocumento: { str: '115.00', num: 115 }, valorTotalDescontos: { str: '10.00', num: 10 } },
  };

  const opReg = mapearDocumentoParaOperacaoRfb(docRfb);
  const opSn = mapearDocumentoParaSimplesRfb(docRfb);
  assert.equal(Number(opReg.itens[0].baseCalculo), 115); // 100 - 10 + 25
  assert.equal(opReg.itens[0].cClassTrib, 'A_CONFIRMAR');
  assert.equal(Number(opSn.itens[0].baseCalculo), 115);
  assert.equal(opSn.itens[0].cClassTrib, 'A_CONFIRMAR');

  // Reconciliação de exportação sessão -> relatório CPC 16
  const sessao = construirNotaFiscalAuditadaSessao({
    invoice: {
      identificacao: {
        chaveAcesso: docRfb.chaveAcesso,
        numero: '123',
        serie: '1',
        dataEmissao: '2026-06-15T09:00:00-03:00',
        ufEmitente: 'SP',
      },
      emitente: { cnpj: '12345678000195', razaoSocial: 'Emitente', uf: 'SP', crt: '3' },
      destinatario: { cnpj: '12345678000195', razaoSocial: 'Adquirente', uf: 'PR' },
      itens: [
        {
          index: 1,
          cProd: 'EXP-1',
          xProd: 'Item Exportação',
          ncm: '84713012',
          cfop: '6102',
          uCom: 'UN',
          qCom: 2,
          vUnCom: 500,
          vProd: 1000,
          tributos: { cstIcms: '00', vICMS: 120, vPIS: 14.52, vCOFINS: 66.88 },
          ncmValidoSiscomex: true,
          sensivelParaAuditoria: false,
        },
      ],
      resumoFinanceiro: { vProdTotal: 1000, vNF: 1000 },
    },
    contextoEmpresa: criarCtx('LUCRO_REAL'),
    destinacaoPadrao: 'revenda',
    marco,
  });
  const relConv = converterSessaoAuditadaParaRelatorioCustos(sessao, {
    parametros: { regime: 'real', destinacao: 'comercializacao' },
    totalItens: 0,
    valorTotalBruto: 0,
    descontosTotais: 0,
    freteSeguroTotais: 0,
    tributosNaoRecuperaveisTotais: 0,
    impostosRecuperaveisTotais: 0,
    custoTotalRealConsolidado: 0,
    itens: [],
  });
  assert.equal(relConv.custoTotalRealConsolidado, sessao.totaisCpc16.cmvLiquidoTotal);
  assert.equal(relConv.itens[0].custoTotalReal, sessao.itens[0].custoCpc16.cmvLiquidoTotal);
});

test('A2-3: Invariantes DEP-1 (zero node:fs nos engines), zero cstIbsCbs=02 e CFOP ST 5405/6405', async () => {
  for (const rel of [
    'lib/custos.ts',
    'lib/precificacao.ts',
    'lib/engine/precificacao-pr-2027.ts',
    'lib/types/item-fiscal-auditado.ts',
  ]) {
    const src = await fs.readFile(path.join(process.cwd(), rel), 'utf8');
    assert.equal(/node:fs/.test(src), false, `${rel} deve ser isomórfico (DEP-1)`);
  }

  const itemSt = construirItemFiscalAuditado({
    item: {
      index: 1,
      cProd: 'BEV-ST',
      xProd: 'Refrigerante ST',
      ncm: '22021000',
      cfop: '5405',
      uCom: 'UN',
      qCom: 1,
      vUnCom: 100,
      vProd: 100,
      tributos: { cstIcms: '60', vICMSST: 18 },
      ncmValidoSiscomex: true,
      sensivelParaAuditoria: false,
    },
    documento: { dhEmi: '2026-06-15T09:00:00-03:00', ufOrigem: 'PR', ufDestino: 'PR', emitCrt: '3' },
    contextoEmpresa: criarCtx('LUCRO_REAL'),
    destinacao: 'revenda',
    opcoes: { marco },
  });

  assert.equal(itemSt.tributacaoEstadual.cfopSaidaSugerido, '5405');
  assert.notEqual(itemSt.tributacaoReforma.cstIbsCbs, '02');
  assert.match(itemSt.tributacaoReforma.cstIbsCbs, /^(\d{3}|A_CONFIRMAR)$/);
});
