/**
 * Suíte Estrita de Saneamento Assistido xProd × NCM, Simulação Antes × Depois,
 * Dual-Track Imutável (Entrada XML vs. Saída/ERP/Precificação) e Escape XSS.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { NextRequest } from 'next/server';
import { mods } from 'ncm:libs';

import { avaliarAderenciaNcm } from '../lib/fiscal/aderencia-ncm.ts';
import { resolverCestMvaSeguro } from '../lib/fiscal/cest-mva-resolver.ts';
import { construirItemDePara } from '../lib/fiscal/de-para/builder-de-para.ts';
import {
  formatarStatusReformaSaneamento,
  resolverRastreabilidadeSnapshot,
  simularImpactoSaneamentoNcm,
  aplicarSaneamentoNcmNoItem,
  reverterSaneamentoNcmNoItem,
} from '../lib/fiscal/saneamento-ncm.ts';
import {
  resolverContextoEmpresaNaData,
  construirItemFiscalAuditado,
  converterAuditadoParaParametrizacao,
  converterAuditadoParaPrecificacao,
} from '../lib/types/item-fiscal-auditado.ts';
import {
  gerarRelatorioErpResumidoHtml,
  gerarRelatorioErpDetalhadoHtml,
  gerarRelatorioErpResumidoTxt,
  gerarRelatorioErpDetalhadoTxt,
} from '../lib/relatorio-erp.ts';
import { POST as gerarRelatorioAuditoriaPost } from '../app/api/auditoria-relatorio/route.ts';

globalThis.fetch = async (u) => {
  const url = String(u).split('?v=')[0];
  const rel = url.replace(/^\//, '');
  try {
    const t = await readFile(process.cwd() + '/public/' + rel, 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(t) };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};

const ds = await mods.data.loadDataset();
await ds.pronto;
const marco = await mods.marco.loadMarcoLegal();

const EMPRESA_LP = {
  id: 'emp-lp-pr',
  escritorioId: 'esc-1',
  cnpj: '12345678000195',
  razaoSocial: 'Comercial Paranaense Ltda',
  uf: 'PR',
  inscricaoEstadual: '9012345678',
  ativo: true,
  cnaePrincipal: '4711302',
  criadoEm: '2026-01-01T00:00:00Z',
  atualizadoEm: '2026-01-01T00:00:00Z',
  perfis: [
    {
      id: 'perf-lp',
      empresaId: 'emp-lp-pr',
      escritorioId: 'esc-1',
      regimeTributario: 'LUCRO_PRESUMIDO',
      vigenciaInicio: '2026-01-01',
      vigenciaFim: null,
      aliquotasEfetivas: {},
      simplesOptanteHibrido2027: false,
      beneficiosParana: { diferimentoParcialArt28: false, optanteRotSt: false, reducoesBcAtivas: [] },
      reformaTributaria: { optanteSplitPayment2026: false, creditoPresumidoIbsCbs: false },
      criadoEm: '2026-01-01T00:00:00Z',
      atualizadoEm: '2026-01-01T00:00:00Z',
    },
  ],
};

function criarItemNfe(overrides = {}) {
  return {
    index: 1,
    cProd: 'PROD-01',
    xProd: 'Camisa de algodão de malha',
    ncm: '61091000',
    ncmValidoSiscomex: true,
    cfop: '6101',
    uCom: 'UN',
    qCom: 1,
    vUnCom: 1000,
    vProd: 1000,
    vFrete: 0,
    vSeg: 0,
    vDesc: 0,
    vOutro: 0,
    origemMercadoria: '0',
    origemTabelaA: 0,
    crtEmitente: '3',
    sensivelParaAuditoria: false,
    tributos: {
      cstIcms: '00',
      orig: 0,
      vBC: 1000,
      pICMS: 12,
      vICMS: 120,
      pIPI: 0,
      vIPI: 0,
      ...(overrides.tributos || {}),
    },
    ...overrides,
  };
}

// ════════════════════════════════════════════════════════════════════════════
// TESTE 1: DETECÇÃO DE DIVERGÊNCIA REAL xProd × NCM
// ════════════════════════════════════════════════════════════════════════════
test('SAN-1 Detecta divergência real xProd × NCM (confeitaria sob pão / eletrônico sob plástico)', () => {
  const boloSobPao = avaliarAderenciaNcm('Bolo de Chocolate Recheado 500g', '19059010', ds);
  assert.notEqual(boloSobPao.statusAderencia, 'ADERENTE');
  assert.equal(boloSobPao.statusAderencia, 'DIVERGENTE');
  assert.ok(boloSobPao.scoreAderencia < 45);
  assert.ok(boloSobPao.candidatosRgi.length > 0);
  for (const c of boloSobPao.candidatosRgi) {
    assert.ok(ds.byD8.has(c.ncm), `Candidato ${c.ncm} deve existir no Siscomex`);
    assert.ok(!c.ncm.startsWith('84') && !c.ncm.startsWith('85'), `Bolo não deve sugerir máquina (${c.ncm})`);
  }

  const notebookSobPlastico = avaliarAderenciaNcm('Notebook 15 polegadas 16GB SSD', '39269090', ds);
  assert.equal(notebookSobPlastico.statusAderencia, 'DIVERGENTE');
  assert.ok(notebookSobPlastico.scoreAderencia < 45);
  assert.ok(notebookSobPlastico.candidatosRgi.length > 0);
  assert.ok(
    notebookSobPlastico.candidatosRgi.some((c) => c.ncm.startsWith('8471')),
    `Esperado candidato 8471, obtido: ${notebookSobPlastico.candidatosRgi.map((c) => c.ncm).join(', ')}`
  );

  const ncmInexistente = avaliarAderenciaNcm('Notebook 15 polegadas 16GB SSD', '99999999', ds);
  assert.equal(ncmInexistente.ncmValidoSiscomex, false);
  assert.equal(ncmInexistente.statusAderencia, 'DIVERGENTE');
  assert.equal(ncmInexistente.scoreAderencia, 0);

  console.log(
    '[SANEAMENTO_EXEMPLOS_DETECCAO]',
    JSON.stringify({
      boloSobPao: {
        ncmXml: boloSobPao.ncmFormatado,
        status: boloSobPao.statusAderencia,
        score: boloSobPao.scoreAderencia,
        topCandidato: boloSobPao.candidatosRgi[0]?.ncmFormatado,
      },
      notebookSobPlastico: {
        ncmXml: notebookSobPlastico.ncmFormatado,
        status: notebookSobPlastico.statusAderencia,
        score: notebookSobPlastico.scoreAderencia,
        topCandidato: notebookSobPlastico.candidatosRgi[0]?.ncmFormatado,
      },
    })
  );
});

// ════════════════════════════════════════════════════════════════════════════
// TESTE 2: CASO ADERENTE SEM FALSO POSITIVO
// ════════════════════════════════════════════════════════════════════════════
test('SAN-2 Caso aderente retorna ADERENTE sem falso positivo', () => {
  const camiseta = avaliarAderenciaNcm('Camiseta de algodão de malha', '61091000', ds);
  assert.equal(camiseta.ncmValidoSiscomex, true);
  assert.equal(camiseta.statusAderencia, 'ADERENTE');
  assert.ok(camiseta.scoreAderencia >= 72, `Score esperado >= 72, obtido ${camiseta.scoreAderencia}`);

  const pao = avaliarAderenciaNcm('Pão de forma tradicional 500g', '19059010', ds);
  assert.equal(pao.statusAderencia, 'ADERENTE');
  assert.ok(pao.scoreAderencia >= 72, `Score esperado >= 72, obtido ${pao.scoreAderencia}`);
});

// ════════════════════════════════════════════════════════════════════════════
// TESTE 3: SIMULAÇÃO ANTES × DEPOIS COM PRECISÃO DECIMAL
// ════════════════════════════════════════════════════════════════════════════
test('SAN-3 Simulação Antes × Depois recalcula ICMS PR, ST/Exclusão, cClassTrib e CMV com precisão decimal', () => {
  const ctxLp = resolverContextoEmpresaNaData({ empresaAtiva: EMPRESA_LP, dataEmissao: '2026-06-15' });
  const doc = { dhEmi: '2026-06-15', ufOrigem: 'SP', ufDestino: 'PR', emitCrt: '3' };

  // Exemplo A: Item de uso e consumo declarado indevidamente como Arroz/Cesta Básica (10063021: 7% PR / 200003) -> saneado p/ 84713012 (19,5% PR / excluído ST Dec. 12.828/2026)
  const audUsoConsumo = construirItemFiscalAuditado({
    item: criarItemNfe({ xProd: 'Notebook corporativo 16GB SSD', ncm: '10063021' }),
    documento: doc,
    contextoEmpresa: ctxLp,
    destinacao: 'uso_consumo',
    opcoes: { marco, ds },
  });
  const impDifal = simularImpactoSaneamentoNcm(audUsoConsumo, '84713012', { ds, marco });

  assert.equal(impDifal.antes.aliqIcmsPrPct, 7);
  assert.equal(impDifal.antes.cClassTrib, '200003');
  assert.equal(impDifal.antes.reducaoIbsCbsPct, 100);
  assert.equal(impDifal.depois.aliqIcmsPrPct, 19.5);
  assert.equal(impDifal.depois.excluidoStPr, true);
  assert.equal(impDifal.depois.enquadramentoPendente, true);
  assert.equal(impDifal.deltaAliqIcmsPrPct, 12.5);
  assert.ok(impDifal.deltaDifalTotal > 0);
  assert.equal(impDifal.deltaCmvUnitario, impDifal.deltaDifalTotal);
  assert.equal(impDifal.haImpactoTributario, true);

  // Exemplo B: Troca de NCM com ST PR (33030010, MVA oficial 47,77% Res. SEFA 1.245/2025) para excluído ST (84713012, MVA 0%)
  const audSt = construirItemFiscalAuditado({
    item: criarItemNfe({ xProd: 'Notebook portátil 15 polegadas', ncm: '33030010', cest: '2000700' }),
    documento: doc,
    contextoEmpresa: ctxLp,
    destinacao: 'revenda',
    opcoes: { marco, ds },
  });
  const impSt = simularImpactoSaneamentoNcm(audSt, '84713012', { ds, marco });
  assert.equal(impSt.antes.sujeitoStPr, true);
  assert.equal(impSt.antes.mvaOriginalPrPct, 47.77);
  assert.equal(impSt.depois.excluidoStPr, true);
  assert.equal(impSt.depois.mvaOriginalPrPct, 0);

  console.log(
    '[SANEAMENTO_EXEMPLOS_DELTA]',
    JSON.stringify({
      difalAntesDepois: {
        antesNcm: impDifal.antes.ncmFormatado,
        depoisNcm: impDifal.depois.ncmFormatado,
        deltaAliqIcmsPrPct: impDifal.deltaAliqIcmsPrPct,
        difalAntes: impDifal.antes.totalDifalRecolher,
        difalDepois: impDifal.depois.totalDifalRecolher,
        deltaDifal: impDifal.deltaDifalTotal,
        cmvAntes: impDifal.antes.cmvLiquidoUnitario,
        cmvDepois: impDifal.depois.cmvLiquidoUnitario,
      },
      stAntesDepois: {
        antesStMva: impSt.antes.mvaOriginalPrPct,
        depoisExcluidoSt: impSt.depois.excluidoStPr,
        depoisMva: impSt.depois.mvaOriginalPrPct,
      },
    })
  );
});

// ════════════════════════════════════════════════════════════════════════════
// TESTE 4: DUAL-TRACK IMUTÁVEL + PROPAGAÇÃO + REVERSÃO
// ════════════════════════════════════════════════════════════════════════════
test('SAN-4 Preserva ncmEscrituradoEntrada imutável, propaga ncmSaneadoSaida para ERP/Precificação e reverte', () => {
  const ctxLp = resolverContextoEmpresaNaData({ empresaAtiva: EMPRESA_LP, dataEmissao: '2026-06-15' });
  const baseAuditado = construirItemFiscalAuditado({
    item: criarItemNfe({ cProd: 'BOL-500', xProd: 'Bolo de Chocolate Recheado 500g', ncm: '19059010' }),
    documento: { dhEmi: '2026-06-15', ufOrigem: 'SP', ufDestino: 'PR', emitCrt: '3' },
    contextoEmpresa: ctxLp,
    destinacao: 'revenda',
    opcoes: { marco, ds },
  });

  const saneado = aplicarSaneamentoNcmNoItem(baseAuditado, {
    ncmSaneado: '19059090',
    justificativaPericial: 'RGI 1 e RGI 6: bolo recheado com chocolate diverge de pão de forma (1905.90.10).',
    ds,
    marco,
    agoraIso: '2026-11-26T12:00:00Z',
  });

  assert.equal(saneado.ncmEscrituradoEntrada, '19059010');
  assert.equal(saneado.saneamentoNcm?.overrideAtivo, true);
  assert.equal(saneado.saneamentoNcm?.ncmSaneadoSaida, '19059090');
  assert.match(saneado.saneamentoNcm?.orientacaoOperacional || '', /Ajuste SINIEF.*CC-e/i);

  const paraErp = converterAuditadoParaParametrizacao(saneado, marco);
  const paraPrec = converterAuditadoParaPrecificacao(saneado);
  assert.equal(paraErp.ncm, '19059090');
  assert.equal(paraPrec.ncm, '19059090');
  assert.equal(paraErp.itemAuditado?.ncmEscrituradoEntrada, '19059010');
  assert.equal(paraPrec.itemAuditado?.ncmEscrituradoEntrada, '19059010');

  const revertido = reverterSaneamentoNcmNoItem(saneado, ds);
  assert.equal(revertido.ncmEscrituradoEntrada, '19059010');
  assert.equal(revertido.saneamentoNcm?.overrideAtivo, false);
  assert.equal(revertido.saneamentoNcm?.ncmSaneadoSaida, null);
  assert.equal(converterAuditadoParaParametrizacao(revertido, marco).ncm, '19059010');
  assert.equal(converterAuditadoParaPrecificacao(revertido).ncm, '19059010');
});

// ════════════════════════════════════════════════════════════════════════════
// TESTE 5: ESCAPE XSS EM LAUDOS HTML (ERP + AUDITORIA API)
// ════════════════════════════════════════════════════════════════════════════
test('SAN-5 Escapa XSS (<script>, aspas) no bloco de saneamento dos relatórios ERP e Auditoria HTML', async () => {
  const ctxLp = resolverContextoEmpresaNaData({ empresaAtiva: EMPRESA_LP, dataEmissao: '2026-06-15' });
  const baseAuditado = construirItemFiscalAuditado({
    item: criarItemNfe({
      cProd: 'XSS-01',
      xProd: 'Bolo "Especial" <script>alert("xss")</script>',
      ncm: '19059010',
    }),
    documento: { dhEmi: '2026-06-15', ufOrigem: 'SP', ufDestino: 'PR', emitCrt: '3' },
    contextoEmpresa: ctxLp,
    destinacao: 'revenda',
    opcoes: { marco, ds },
  });

  const saneado = aplicarSaneamentoNcmNoItem(baseAuditado, {
    ncmSaneado: '19059090',
    justificativaPericial: `RGI 1 <script>alert("xss")</script> & 'aspas'`,
    ds,
    marco,
  });

  const payloadErp = {
    contexto: { emitente: { nome: 'Empresa Teste', cnpj: '12345678000195', uf: 'PR', regime: 'presumido', crt: '3' } },
    itens: [
      {
        cProd: saneado.cProd,
        xProd: saneado.xProd,
        ncm: saneado.saneamentoNcm?.ncmSaneadoSaida || saneado.ncm,
        cfop: '5102',
        custoCpc16: saneado.custoCpc16,
        saneamentoNcm: saneado.saneamentoNcm,
      },
    ],
  };

  const htmlRes = gerarRelatorioErpResumidoHtml(payloadErp);
  const htmlDet = gerarRelatorioErpDetalhadoHtml(payloadErp);
  const txtRes = gerarRelatorioErpResumidoTxt(payloadErp);

  assert.match(htmlRes, /Divergências de Classificação &amp; Saneamento NCM/);
  assert.match(htmlDet, /Divergências de Classificação &amp; Saneamento NCM/);
  assert.match(txtRes, /DIVERGÊNCIAS DE CLASSIFICAÇÃO & SANEAMENTO NCM/);
  assert.ok(!htmlRes.includes('<script>alert("xss")</script>'));
  assert.ok(!htmlDet.includes('<script>alert("xss")</script>'));

  const req = new NextRequest('http://localhost/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format: 'html',
      itensAuditados: [saneado],
      totaisCpc16: {
        valorProdutosBruto: 1000,
        freteNfeTotal: 0,
        freteCteFobTotal: 0,
        tributosNaoRecuperaveisTotal: 0,
        creditosRecuperaveisTotal: 120,
        cmvLiquidoTotal: 880,
      },
    }),
  });
  const resp = await gerarRelatorioAuditoriaPost(req);
  assert.equal(resp.status, 200);
  const apiHtml = await resp.text();
  assert.match(apiHtml, /Divergências de Classificação &amp; Saneamento NCM/);
  assert.ok(!apiHtml.includes('<script>alert("xss")</script>'));
  assert.ok(apiHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
});

// ════════════════════════════════════════════════════════════════════════════
// TESTE 6: DIFERENCIAÇÃO ANEXO IX LC 214 PENDENTE VS. cClassTrib A CONFIRMAR
// ════════════════════════════════════════════════════════════════════════════
test('SAN-6 Diferencia requerConferenciaAnexoIX (8432..8701) de enquadramentoPendente genérico (8471.30.12)', async () => {
  const ctxLp = resolverContextoEmpresaNaData({ empresaAtiva: EMPRESA_LP, dataEmissao: '2026-06-15' });
  const doc = { dhEmi: '2026-06-15', ufOrigem: 'SP', ufDestino: 'PR', emitCrt: '3' };

  // Notebook 8471.30.12: enquadramentoPendente=true, requerConferenciaAnexoIX=false
  const notebookAuditado = construirItemFiscalAuditado({
    item: criarItemNfe({ cProd: 'NB-01', xProd: 'Notebook 15 polegadas 16GB SSD', ncm: '84713012' }),
    documento: doc,
    contextoEmpresa: ctxLp,
    destinacao: 'revenda',
    opcoes: { marco, ds },
  });
  assert.equal(notebookAuditado.tributacaoReforma.enquadramentoPendente, true);
  assert.equal(notebookAuditado.tributacaoReforma.requerConferenciaAnexoIX, false);

  const statusNotebook = formatarStatusReformaSaneamento(notebookAuditado.tributacaoReforma);
  assert.equal(statusNotebook.tipo, 'cclasstrib_confirmar');
  assert.equal(statusNotebook.rotulo, 'cClassTrib a confirmar');
  assert.ok(!/Anexo IX/i.test(statusNotebook.rotulo), '8471.30.12 nunca deve exibir Anexo IX pendente');

  // Grade agrícola 8432.29.00: requerConferenciaAnexoIX=true
  const agroAuditado = construirItemFiscalAuditado({
    item: criarItemNfe({ cProd: 'AGRO-8432', xProd: 'Grade aradora agrícola de discos', ncm: '84322900' }),
    documento: doc,
    contextoEmpresa: ctxLp,
    destinacao: 'revenda',
    opcoes: { marco, ds },
  });
  assert.equal(agroAuditado.tributacaoReforma.requerConferenciaAnexoIX, true);
  const statusAgro = formatarStatusReformaSaneamento(agroAuditado.tributacaoReforma);
  assert.equal(statusAgro.tipo, 'anexo_ix_pendente');
  assert.match(statusAgro.rotulo, /Anexo IX LC 214 pendente/);

  // Simular saneamento de NCM divergente (39269090 -> 84713012) e verificar relatório ERP + Auditoria
  const notebookDivergente = construirItemFiscalAuditado({
    item: criarItemNfe({ cProd: 'NB-DIV', xProd: 'Notebook 15 polegadas 16GB SSD', ncm: '39269090' }),
    documento: doc,
    contextoEmpresa: ctxLp,
    destinacao: 'revenda',
    opcoes: { marco, ds },
  });
  const notebookSaneado = aplicarSaneamentoNcmNoItem(notebookDivergente, {
    ncmSaneado: '84713012',
    justificativaPericial: 'RGI 1: máquina automática para processamento de dados.',
    ds,
    marco,
  });

  const payloadErpNb = {
    contexto: { emitente: { nome: 'Empresa Teste', cnpj: '12345678000195', uf: 'PR', regime: 'presumido', crt: '3' } },
    itens: [
      {
        cProd: notebookSaneado.cProd,
        xProd: notebookSaneado.xProd,
        ncm: '84713012',
        cfop: '5102',
        saneamentoNcm: notebookSaneado.saneamentoNcm,
      },
    ],
  };

  const erpHtml = gerarRelatorioErpResumidoHtml(payloadErpNb);
  const erpTxt = gerarRelatorioErpResumidoTxt(payloadErpNb);
  assert.match(erpHtml, /cClassTrib a confirmar/);
  assert.ok(!/Anexo IX.*pendente/i.test(erpHtml));
  assert.match(erpTxt, /cClassTrib a confirmar/);
  assert.ok(!/Anexo IX.*pendente/i.test(erpTxt));

  const apiReqTxt = new NextRequest('http://localhost/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'txt', itensAuditados: [notebookSaneado] }),
  });
  const apiRespTxt = await gerarRelatorioAuditoriaPost(apiReqTxt);
  assert.equal(apiRespTxt.status, 200);
  const apiTxt = await apiRespTxt.text();
  assert.match(apiTxt, /cClassTrib a confirmar/);
  assert.ok(!/Anexo IX.*pendente/i.test(apiTxt));
});

// ════════════════════════════════════════════════════════════════════════════
// TESTE 7: CARIMBO DE RASTREABILIDADE DO SNAPSHOT NOS RELATÓRIOS + ESCAPE XSS
// ════════════════════════════════════════════════════════════════════════════
test('SAN-7 Imprime mode, snapshotSha256 e normasVigentes junto à seção de saneamento NCM e escapa XSS', async () => {
  const ctxLp = resolverContextoEmpresaNaData({ empresaAtiva: EMPRESA_LP, dataEmissao: '2026-06-15' });
  const baseAuditado = construirItemFiscalAuditado({
    item: criarItemNfe({ cProd: 'SAN-TRACE', xProd: 'Bolo de Chocolate Recheado 500g', ncm: '19059010' }),
    documento: { dhEmi: '2026-06-15', ufOrigem: 'SP', ufDestino: 'PR', emitCrt: '3' },
    contextoEmpresa: ctxLp,
    destinacao: 'revenda',
    opcoes: { marco, ds },
  });
  const saneado = aplicarSaneamentoNcmNoItem(baseAuditado, {
    ncmSaneado: '19059090',
    justificativaPericial: 'RGI 1 e RGI 6.',
    ds,
    marco,
  });

  const rastreabilidade = resolverRastreabilidadeSnapshot({
    mode: 'deterministico-local<script>alert("xss-mode")</script>',
    snapshotSha256: '26b6bcda9999sha256<script>alert("xss-sha")</script>',
    normasVigentes: [
      'LC nº 214/2025 (Anexo IX)',
      'Dec. PR nº 12.828/2026 <script>alert("xss-norma")</script>',
    ],
  });

  const payloadErp = {
    contexto: { emitente: { nome: 'Empresa Teste', cnpj: '12345678000195', uf: 'PR', regime: 'presumido', crt: '3' } },
    rastreabilidadeSnapshot: rastreabilidade,
    itens: [
      {
        cProd: saneado.cProd,
        xProd: saneado.xProd,
        ncm: '19059090',
        cfop: '5102',
        saneamentoNcm: saneado.saneamentoNcm,
      },
    ],
  };

  for (const htmlOut of [gerarRelatorioErpResumidoHtml(payloadErp), gerarRelatorioErpDetalhadoHtml(payloadErp)]) {
    assert.match(htmlOut, /Rastreabilidade Snapshot:/);
    assert.match(htmlOut, /deterministico-local/);
    assert.match(htmlOut, /26b6bcda9999sha256/);
    assert.match(htmlOut, /LC nº 214\/2025 \(Anexo IX\)/);
    assert.match(htmlOut, /Dec\. PR nº 12\.828\/2026/);
    assert.ok(!htmlOut.includes('<script>alert('));
  }

  for (const txtOut of [gerarRelatorioErpResumidoTxt(payloadErp), gerarRelatorioErpDetalhadoTxt(payloadErp)]) {
    assert.match(txtOut, /Rastreabilidade Snapshot: mode=/);
    assert.match(txtOut, /snapshotSha256=26b6bcda9999sha256/);
    assert.match(txtOut, /normasVigentes=.*Dec\. PR nº 12\.828\/2026/);
  }

  const reqHtml = new NextRequest('http://localhost/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format: 'html',
      itensAuditados: [saneado],
      rastreabilidadeSnapshot: rastreabilidade,
    }),
  });
  const respHtml = await gerarRelatorioAuditoriaPost(reqHtml);
  assert.equal(respHtml.status, 200);
  const apiHtml = await respHtml.text();
  assert.match(apiHtml, /Divergências de Classificação &amp; Saneamento NCM/);
  assert.match(apiHtml, /Rastreabilidade Snapshot:/);
  assert.match(apiHtml, /26b6bcda9999sha256/);
  assert.match(apiHtml, /LC nº 214\/2025 \(Anexo IX\)/);
  assert.ok(!apiHtml.includes('<script>alert('));

  const reqTxt = new NextRequest('http://localhost/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format: 'txt',
      itensAuditados: [saneado],
      rastreabilidadeSnapshot: rastreabilidade,
    }),
  });
  const respTxt = await gerarRelatorioAuditoriaPost(reqTxt);
  assert.equal(respTxt.status, 200);
  const apiTxt = await respTxt.text();
  assert.match(apiTxt, /## Divergências de Classificação & Saneamento NCM/);
  assert.match(apiTxt, /Rastreabilidade Snapshot: mode=/);
  assert.match(apiTxt, /snapshotSha256=26b6bcda9999sha256/);
  assert.match(apiTxt, /normasVigentes=.*Dec\. PR nº 12\.828\/2026/);
});

// ════════════════════════════════════════════════════════════════════════════
// TESTE 8: CALIBRAÇÃO RGI (NÚCLEO SUBSTANTIVO ACIMA DE ATRIBUTOS ACESSÓRIOS)
// ════════════════════════════════════════════════════════════════════════════
test('SAN-8 Calibração RGI prioriza núcleo substantivo: Notebook -> 8471.30.* e Bolo -> 1905.90.90', () => {
  const nb = avaliarAderenciaNcm('Notebook 15 polegadas 16GB SSD', '39269090', ds);
  assert.ok(nb.candidatosRgi.length >= 2, 'Notebook deve ter ao menos 2 candidatos RGI');
  assert.ok(
    nb.candidatosRgi[0].ncm.startsWith('847130'),
    `Top 1 para Notebook deve ser subposição 8471.30.*, obtido ${nb.candidatosRgi[0].ncmFormatado}`
  );
  const idx847130 = nb.candidatosRgi.findIndex((c) => c.ncm.startsWith('847130'));
  const idx847170 = nb.candidatosRgi.findIndex((c) => c.ncm.startsWith('847170'));
  assert.ok(idx847130 === 0 && (idx847170 === -1 || idx847130 < idx847170));

  const bolo = avaliarAderenciaNcm('Bolo de Chocolate Recheado 500g', '19059010', ds);
  assert.ok(bolo.candidatosRgi.length >= 1, 'Bolo deve ter candidatos RGI');
  assert.equal(
    bolo.candidatosRgi[0].ncm,
    '19059090',
    `Top 1 para Bolo de Chocolate deve ser 1905.90.90, obtido ${bolo.candidatosRgi[0].ncmFormatado}`
  );
  const idx19059090 = bolo.candidatosRgi.findIndex((c) => c.ncm === '19059090');
  const idx19059020 = bolo.candidatosRgi.findIndex((c) => c.ncm === '19059020');
  assert.ok(idx19059090 === 0 && (idx19059020 === -1 || idx19059090 < idx19059020));
});

// ════════════════════════════════════════════════════════════════════════════
// TESTE 9 (ETAPA V2): 18 ITENS REAIS DA NF-e 938571 — ADERÊNCIA E ZERO ALUCINAÇÕES
// ════════════════════════════════════════════════════════════════════════════
const ITENS_REAIS_NFE_938571 = [
  { nItem: 1, cProd: '62431', ncm: '82075011', cest: '0801300', cfop: '6101', xProd: 'BROCA DE ACO RAPIDO 2,0 mm' },
  { nItem: 2, cProd: '62435', ncm: '82075011', cest: '0801300', cfop: '6101', xProd: 'BROCA DE ACO RAPIDO 3,5 mm' },
  { nItem: 3, cProd: '61538', ncm: '39259090', cest: '1001700', cfop: '6101', xProd: 'CUNHA NIVELAMENTO SLIM' },
  { nItem: 4, cProd: '61334', ncm: '39259090', cest: '1001700', cfop: '6101', xProd: 'ESPACADOR NIVELADOR 1,0 mm ECO (AZUL) - CX 12 UN' },
  { nItem: 5, cProd: '61534', ncm: '39259090', cest: '1001700', cfop: '6101', xProd: 'ESPACADOR NIVELADOR SLIM 1,0 mm' },
  { nItem: 6, cProd: '61535', ncm: '39259090', cest: '1001700', cfop: '6101', xProd: 'ESPACADOR NIVELADOR SLIM 1,5 mm' },
  { nItem: 7, cProd: '61536', ncm: '39259090', cest: '1001700', cfop: '6101', xProd: 'ESPACADOR NIVELADOR SLIM 2,0 mm' },
  { nItem: 8, cProd: '60753', ncm: '82023100', cest: '0800700', cfop: '6102', xProd: 'LAMINA DE SERRA CIRCULAR P/ MADEIRA 24 DENTES o 185 mm' },
  { nItem: 9, cProd: '63506', ncm: '84672999', cest: '0801900', cfop: '6102', xProd: 'LIXADEIRA DE PAREDE E TETO 750W 220V C/ FITA LED - LPT750' },
  { nItem: 10, cProd: '63103', ncm: '35061090', cest: '', cfop: '6102', xProd: 'PU 40 HIBRIDO CORTAG 360G (BRANCO)' },
  { nItem: 11, cProd: '62152', ncm: '39269090', cest: '1002000', cfop: '6403', xProd: 'SUPORTE DE POLIURETANO P/ DISCO POLIMENTO o100 mm ROSCA M14' },
  { nItem: 12, cProd: '63105', ncm: '35069120', cest: '', cfop: '6102', xProd: 'VEDA CALHA ACRILICO CORTAG 400G (CINZA)' },
  { nItem: 13, cProd: '60863', ncm: '68042119', cest: '0800300', cfop: '6102', xProd: 'DISCO DE CORTE DIAMANTADO TURBO PORCELANATO 110 mm' },
  { nItem: 14, cProd: '60864', ncm: '82023100', cest: '0800700', cfop: '6102', xProd: 'LAMINA DE SERRA CIRCULAR P/ MADEIRA 24 DENTES o 110 mm' },
  { nItem: 15, cProd: '61825', ncm: '68042211', cest: '0800300', cfop: '6102', xProd: 'DISCO DE CORTE INOX 115 mm x 1,0 mm x 22,22 mm' },
  { nItem: 16, cProd: '62286', ncm: '82075011', cest: '0801300', cfop: '6102', xProd: 'BROCA C/ PONTA DE METAL DURO P/ CONCRETO 4,0mm x 75 mm - PC' },
  { nItem: 17, cProd: '62289', ncm: '82075011', cest: '0801300', cfop: '6102', xProd: 'BROCA C/ PONTA DE METAL DURO P/ CONCRETO 6,5mm x 100mm - PC' },
  { nItem: 18, cProd: '61912', ncm: '82075011', cest: '0801300', cfop: '6102', xProd: 'BROCA DE ACO RAPIDO 3,0 mm - PACOTE C/ 10 UN' },
];

const NCMS_ABSURDOS_V2 = new Set([
  '03038965', '04064000', '03055310', '03048810', '76071910',
  '94054200', '39231010', '82019000', '84553020', '72271000',
  '44130000', '39069064', '73269020', '73170030',
]);

test('SAN-9 (V2) Todos os 18 itens reais da NF-e 938571 retornam ADERENTE sem alucinações RGI', () => {
  for (const it of ITENS_REAIS_NFE_938571) {
    const res = avaliarAderenciaNcm(it.xProd, it.ncm, ds);
    assert.equal(
      res.statusAderencia,
      'ADERENTE',
      `Item #${it.nItem} (${it.cProd} ${it.ncm} "${it.xProd}") deveria ser ADERENTE, obtido ${res.statusAderencia} (score=${res.scoreAderencia}, motivos=${res.motivos.join(' | ')})`
    );
    assert.ok(
      res.scoreAderencia >= 72,
      `Item #${it.nItem} score esperado >= 72, obtido ${res.scoreAderencia}`
    );
    for (const c of res.candidatosRgi) {
      assert.ok(
        !NCMS_ABSURDOS_V2.has(c.ncm),
        `Item #${it.nItem} não deve sugerir código absurdo ${c.ncm} (${c.descricaoOficial})`
      );
      assert.ok(
        Number(c.ncm.slice(0, 2)) >= 25,
        `Item #${it.nItem} não deve sugerir capítulo alimentício/animal ${c.ncm}`
      );
    }
  }

  // Divergência real continua sendo detectada (ex.: Broca declarada em plástico 3926.90.90)
  const brocaErrada = avaliarAderenciaNcm('BROCA DE ACO RAPIDO 3,5 mm', '39269090', ds);
  assert.notEqual(brocaErrada.statusAderencia, 'ADERENTE');
});

// ════════════════════════════════════════════════════════════════════════════
// TESTE 10 (ETAPA V2): PRESERVAÇÃO DE CEST E BLOQUEIO DE TROCA ENTRE SEGMENTOS
// ════════════════════════════════════════════════════════════════════════════
test('SAN-10 (V2) Preserva CEST 1002000 (item #11) e CEST 1001700 (itens #3..#7) sem troca entre segmentos', () => {
  // Item #11: 39269090 com CEST XML 1002000 (seg. 10) vs. tabela PR 2004000 (seg. 20)
  const mva11 = resolverCestMvaSeguro({
    ncm: '39269090',
    cest: '1002000',
    descricao: 'SUPORTE DE POLIURETANO P/ DISCO POLIMENTO o100 mm ROSCA M14',
    uf: 'PR',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-11-15',
  });
  assert.notEqual(mva11.cestTabela, '2004000', 'Nunca trocar seg. 10 (1002000) por seg. 20 (2004000)');
  assert.equal(mva11.cestTabela?.slice(0, 2), '10', 'Segmento retornado deve permanecer 10');

  const dp11 = construirItemDePara({
    index: 11,
    codigoProduto: '62152',
    descricaoProduto: 'SUPORTE DE POLIURETANO P/ DISCO POLIMENTO o100 mm ROSCA M14',
    ncmAtual: '39269090',
    cestAtual: '1002000',
    cfopAtual: '6403',
    cstOuCsosnAtual: '10',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    trilha: 'ENTRADA_XML',
    regime: 'simples',
    finalidade: 'comercializacao',
    dataFatoGerador: '2026-11-15',
  });
  const campoCest11 = dp11.camposComparativos.find((c) => c.campo === 'CEST');
  assert.equal(campoCest11?.valorRecomendado, '1002000');
  assert.notEqual(campoCest11?.valorRecomendado, '2004000');
  assert.notEqual(campoCest11?.valorRecomendado, '1001900');

  // Itens #3..#7: 39259090 com CEST XML 1001700 não pode ser sobrescrito por 1001600
  for (const it of ITENS_REAIS_NFE_938571.filter((x) => x.nItem >= 3 && x.nItem <= 7)) {
    const dp = construirItemDePara({
      index: it.nItem,
      codigoProduto: it.cProd,
      descricaoProduto: it.xProd,
      ncmAtual: it.ncm,
      cestAtual: it.cest,
      cfopAtual: it.cfop,
      cstOuCsosnAtual: '00',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      trilha: 'ENTRADA_XML',
      regime: 'simples',
      finalidade: 'comercializacao',
      dataFatoGerador: '2026-11-15',
    });
    const campoCest = dp.camposComparativos.find((c) => c.campo === 'CEST');
    assert.equal(campoCest?.valorRecomendado, '1001700', `Item #${it.nItem} não deve sobrescrever 1001700`);
    assert.notEqual(campoCest?.valorRecomendado, '1001600');
  }
});
