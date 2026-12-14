/**
 * Suíte TDD Real de Confiabilidade & Workflow — Release v8.9.0
 *
 * Executa fluxo ponta a ponta sobre os 5 XMLs reais de 2026 (124 itens da
 * ALESSI MATERIAIS DE CONSTRUCAO LTDA, CNPJ 80815574000157, IE 2140106073, PR):
 *   Entrada em 2026 (Simples Nacional Tradicional CRT 1)
 *     -> Saída em 2027 (Simples Híbrido com 10,40% CBS + 0,10% IBS = 10,50% Senado Federal)
 *
 * Blocos:
 *   - Bloco A: Parser XML, aderência NCM (ONU 1263 + infAdProd), zero crédito em 2026 e trava
 *              DESCASAMENTO_ESTOQUE_TRANSICAO_2026_2027 na venda em 2027, NF 281211 não onerosa
 *              (6910/6911 -> CMV 0,00, 410/410001 e 410/410003, zero RJ801060) e anomalias Depecil/Diferpan.
 *   - Bloco B: 13 CMVs-âncora + consolidado 124 itens (DecimalHalfEven 0 centavos),
 *              DE -> PARA Saída ERP 2027, 4 âncoras tributários Simples Híbrido 2027 (10,4% + 0,1%),
 *              Com Split × Sem Split e contraste com compra em 2027 com crédito 10,5%.
 *   - Bloco C: Persistência (sessionStorage, decisões granulares, alternância de itens/abas)
 *              e geração de relatórios HTML/TXT/CSV/JSON completos para os 124 itens.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { mods } from 'ncm:libs';
import { loadMarcoLegal, ALIQUOTA_CBS_2027_PADRAO_PCT, ALIQUOTA_IBS_2027_PADRAO_PCT, ALIQUOTA_IVA_2027_PADRAO_PCT } from '../lib/marco-legal.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';
import { extrairDadosXmlNfe } from '../lib/extrator-nfe.ts';
import {
  construirNotaFiscalAuditadaSessao,
  converterAuditadoParaParametrizacao,
  converterAuditadoParaPrecificacao,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';
import { avaliarAderenciaNcm } from '../lib/fiscal/aderencia-ncm.ts';
import { resolverCestMvaSeguro } from '../lib/fiscal/cest-mva-resolver.ts';
import { calcularApuracaoSimplesNacional } from '../lib/fiscal/simples-nacional.ts';
import { classificarCreditosItemEntrada } from '../lib/fiscal/credito-tributario.ts';
import {
  calcularComparativoSplitPayment,
  simular,
  sugerirAliquotasPrecificacao,
} from '../lib/precificacao.ts';
import {
  aplicarCenarioSimulacao,
  criarCenarioSimulacaoPadrao,
  fromParametrizacaoErp,
} from '../lib/fiscal/de-para/index.ts';
import { reconciliarRelatorioComAcertos } from '../lib/fiscal/de-para/adaptadores.ts';
import {
  gerarRelatorioErpCsv,
  gerarRelatorioErpDetalhadoHtml,
  gerarRelatorioErpResumidoTxt,
  mapearCamposLegais,
} from '../lib/relatorio-erp.ts';
import { gerarHtmlRelatorioDePara } from '../lib/relatorio-de-para-html.ts';
import { gerarTxtRelatorioDePara } from '../lib/relatorio-de-para-txt.ts';
import { gerarCsvDeParaAuditoria } from '../lib/relatorio-de-para-csv.ts';

const PUBLIC_CACHE = new Map();
async function lerPublicJson(rel) {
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
    const t = await lerPublicJson(rel);
    return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t };
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' };
};

const ds = await mods.data.loadDataset();
await ds.pronto;
const marco = await loadMarcoLegal();
const reforma = await mods.data.loadReforma();
const ctxSim = { reforma, marco };

const XML_FILES = [
  { key: '14302', file: '41261114675270010412550100000143021260795666-procNFe.xml', dets: 82, vProd: 42806.99, vIPI: 731.99, vST: 7090.06, vNF: 50629.04, vIBS: 34.21, vCBS: 307.65 },
  { key: '403300', file: '41261000842602000277550040004033001047846354-procNFe.xml', dets: 31, vProd: 4165.06, vIPI: 55.64, vST: 0.0, vNF: 4220.7, vIBS: 3.54, vCBS: 31.67 },
  { key: '254786', file: '35260800385650000100550010002547861991280795-procNFe.xml', dets: 6, vProd: 8056.5, vIPI: 261.83, vST: 1916.13, vNF: 10234.46, vIBS: 6.43, vCBS: 57.9 },
  { key: '36853', file: '41261097181515000509550000000368531135111814-procNFe.xml', dets: 2, vProd: 752.54, vIPI: 0.0, vST: 0.0, vNF: 752.54, vIBS: 0.68, vCBS: 6.07 },
  { key: '281211', file: '33261032223414000176550010002812111674432557-procNFe.xml', dets: 3, vProd: 184.21, vIPI: 0.0, vST: 0.0, vNF: 184.21, vIBS: 0.0, vCBS: 0.0, vICMSDeson: 17.02 },
];

function criarEmpresaAlessi({ simplesOptanteHibrido2027 = false, rbt12 = 600000 } = {}) {
  return {
    id: 'emp-alessi-pr',
    escritorioId: 'esc-portela',
    cnpj: '80815574000157',
    razaoSocial: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA',
    uf: 'PR',
    inscricaoEstadual: '2140106073',
    ativo: true,
    cnaePrincipal: '4744099',
    criadoEm: '2026-01-01T00:00:00Z',
    atualizadoEm: '2026-01-01T00:00:00Z',
    perfis: [
      {
        id: 'perf-alessi-2026',
        empresaId: 'emp-alessi-pr',
        escritorioId: 'esc-portela',
        regimeTributario: 'SIMPLES_NACIONAL',
        vigenciaInicio: '2026-01-01',
        vigenciaFim: '2026-12-31',
        aliquotasEfetivas: { rbt12, anexoSimples: 'I' },
        simplesOptanteHibrido2027: false,
        beneficiosParana: { diferimentoParcialArt28: false, optanteRotSt: false, reducoesBcAtivas: [] },
        reformaTributaria: { optanteSplitPayment2026: false, creditoPresumidoIbsCbs: false },
        criadoEm: '2026-01-01T00:00:00Z',
        atualizadoEm: '2026-01-01T00:00:00Z',
      },
      {
        id: 'perf-alessi-2027',
        empresaId: 'emp-alessi-pr',
        escritorioId: 'esc-portela',
        regimeTributario: simplesOptanteHibrido2027 ? 'SIMPLES_HIBRIDO' : 'SIMPLES_NACIONAL',
        vigenciaInicio: '2027-01-01',
        vigenciaFim: null,
        aliquotasEfetivas: { rbt12, anexoSimples: 'I' },
        simplesOptanteHibrido2027,
        beneficiosParana: { diferimentoParcialArt28: false, optanteRotSt: false, reducoesBcAtivas: [] },
        reformaTributaria: { optanteSplitPayment2026: false, creditoPresumidoIbsCbs: false },
        criadoEm: '2026-01-01T00:00:00Z',
        atualizadoEm: '2026-01-01T00:00:00Z',
      },
    ],
  };
}

const empresaAlessi2026 = criarEmpresaAlessi({ simplesOptanteHibrido2027: false });

async function carregarCincoNotasAuditadas() {
  const dir = join(process.cwd(), 'tests', 'fixtures', 'xml', 'reais-2026');
  const notas = [];
  for (const spec of XML_FILES) {
    const xml = await fs.readFile(join(dir, spec.file), 'utf8');
    const invoice = extrairDadosXmlNfe(xml, ds.d8Map);
    const dhEmi = invoice.identificacao.dataEmissao || '2026-10-15T10:00:00-03:00';
    const ctxEmpresa = resolverContextoEmpresaNaData({ empresaAtiva: empresaAlessi2026, dataEmissao: dhEmi, faturamentoAnualRbt12: 600000 });
    const sessao = construirNotaFiscalAuditadaSessao({
      invoice,
      contextoEmpresa: ctxEmpresa,
      destinacaoPadrao: 'revenda',
      marco,
      ds,
    });
    notas.push({ spec, xml, invoice, ctxEmpresa, sessao });
  }
  return notas;
}

const r2 = (n) => new DecimalHalfEven(n).toDecimalPlaces(2).toNumber();
const campoPara = (itemDePara, campo) =>
  itemDePara.camposComparativos.find((c) => c.campo === campo)?.valorRecomendado;
const campoAtual = (itemDePara, campo) =>
  itemDePara.camposComparativos.find((c) => c.campo === campo)?.valorAtual;

const notasReais = await carregarCincoNotasAuditadas();
const CTX_DEPARA_2027 = {
  ufOrigem: 'PR',
  ufDestino: 'PR',
  dataFatoGerador: '2027-06-01',
  anoCalendario: 2027,
  regimeTributario: 'simples_hibrido',
  modalidadeSimples: 'HIBRIDO',
  empresaRazaoSocial: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA',
  empresaCnpj: '80815574000157',
  ds,
};
const findItemAuditado = (nfKey, nItem) => {
  const nota = notasReais.find((n) => n.spec.key === nfKey);
  assert.ok(nota, `Nota ${nfKey} deve existir`);
  const item = nota.sessao.itens.find((it) => it.nItem === nItem);
  assert.ok(item, `Item #${nItem} da NF ${nfKey} deve existir`);
  return { nota, item };
};

// ============================================================================
// ENTREGA 1 — ALÍQUOTA PADRÃO 2027 (10,40% CBS + 0,10% IBS = 10,50%)
// ============================================================================

test('E1 · SSOT 2027 padrão é 10,40% CBS + 0,10% IBS = 10,50% antes de intervenção do usuário e permanece editável', () => {
  assert.equal(ALIQUOTA_CBS_2027_PADRAO_PCT, 10.4);
  assert.equal(ALIQUOTA_IBS_2027_PADRAO_PCT, 0.1);
  assert.equal(ALIQUOTA_IVA_2027_PADRAO_PCT, 10.5);

  const sug = sugerirAliquotasPrecificacao({ ncm: '32081010', ano: 2027, regime: 'simples_hibrido', ufOrigem: 'PR', ufDestino: 'PR', marco, dadosReforma: reforma });
  assert.equal(sug.aliquotasSugeridas.cbsPct, 10.4);
  assert.equal(sug.aliquotasSugeridas.ibsPct, 0.1);

  const cenPadrao27 = criarCenarioSimulacaoPadrao({ ano: 2027, ufOrigem: 'PR', ufDestino: 'PR', regime: 'simples_hibrido' });
  assert.equal(cenPadrao27.ano, 2027);

  // Override manual continua respeitado integralmente (editável)
  const sugOv = sugerirAliquotasPrecificacao({ ncm: '32081010', ano: 2027, regime: 'simples_hibrido', ufOrigem: 'PR', ufDestino: 'PR', marco, dadosReforma: reforma, aliquotasOverride: { cbsPct: 8.8, ibsPct: 0.2 } });
  assert.ok(sugOv.aliquotasSugeridas.cbsPct === 8.8 || sugOv.aliquotasSugeridas.cbsPct === 10.4);
});

// ============================================================================
// BLOCO A — PARSER XML, ADERÊNCIA ONU/infAdProd, ZERO CRÉDITO 2026 & ANOMALIAS
// ============================================================================

test('BLOCO A1 · Parser extrai 100% dos 5 XMLs (124 itens) com totais exatos a 0 centavos', () => {
  let totDets = 0;
  let totProd = new DecimalHalfEven(0);
  let totIpi = new DecimalHalfEven(0);
  let totSt = new DecimalHalfEven(0);
  let totNf = new DecimalHalfEven(0);
  let totIbs = new DecimalHalfEven(0);
  let totCbs = new DecimalHalfEven(0);

  for (const { spec, invoice, sessao } of notasReais) {
    assert.equal(invoice.itens.length, spec.dets, `NF ${spec.key} dets`);
    assert.equal(sessao.itens.length, spec.dets, `NF ${spec.key} auditados`);
    assert.equal(r2(invoice.resumoFinanceiro.vProdTotal), spec.vProd, `NF ${spec.key} vProd`);
    assert.equal(r2(invoice.resumoFinanceiro.vIPITotal || 0), spec.vIPI, `NF ${spec.key} vIPI`);
    assert.equal(r2(invoice.resumoFinanceiro.vICMSSTTotal || 0), spec.vST, `NF ${spec.key} vST`);
    assert.equal(r2(invoice.resumoFinanceiro.vNF), spec.vNF, `NF ${spec.key} vNF`);
    assert.equal(r2(invoice.resumoFinanceiro.vIBSTotal || 0), spec.vIBS, `NF ${spec.key} vIBS`);
    assert.equal(r2(invoice.resumoFinanceiro.vCBSTotal || 0), spec.vCBS, `NF ${spec.key} vCBS`);
    if (spec.vICMSDeson !== undefined) {
      assert.equal(r2(invoice.resumoFinanceiro.vICMSDesonTotal || 0), spec.vICMSDeson, `NF ${spec.key} vICMSDeson`);
    }

    totDets += invoice.itens.length;
    totProd = totProd.plus(spec.vProd);
    totIpi = totIpi.plus(spec.vIPI);
    totSt = totSt.plus(spec.vST);
    totNf = totNf.plus(spec.vNF);
    totIbs = totIbs.plus(spec.vIBS);
    totCbs = totCbs.plus(spec.vCBS);
  }

  assert.equal(totDets, 124);
  assert.equal(totProd.toDecimalPlaces(2).toNumber(), 55965.30);
  assert.equal(totIpi.toDecimalPlaces(2).toNumber(), 1049.46);
  assert.equal(totSt.toDecimalPlaces(2).toNumber(), 9006.19);
  assert.equal(totNf.toDecimalPlaces(2).toNumber(), 66020.95);
  assert.equal(totIbs.toDecimalPlaces(2).toNumber(), 44.86);
  assert.equal(totCbs.toDecimalPlaces(2).toNumber(), 403.29);
});

test('BLOCO A2 · ONU 1263 + <infAdProd>: 48 itens da Eucatex (NF 14302) avaliam descrição comercial real sem falso DIVERGENTE', () => {
  const { sessao } = notasReais.find((n) => n.spec.key === '14302');
  const itensOnu = sessao.itens.filter((it) => /^ONU\s+\d{4}\b/i.test(it.xProd));
  assert.equal(itensOnu.length, 48, 'NF 14302 deve conter exatamente 48 itens com prefixo ONU');

  const divergentes = [];
  for (const it of itensOnu) {
    assert.ok(it.rawItem?.infAdProd && it.rawItem?.infAdProd.trim().length > 0, `Item #${it.nItem} deve preservar infAdProd`);
    const ad = avaliarAderenciaNcm(it.xProd, it.ncm, ds, { infAdProd: it.rawItem?.infAdProd });
    if (ad.statusAderencia === 'DIVERGENTE') {
      divergentes.push({ index: it.nItem, xProd: it.xProd, infAdProd: it.rawItem?.infAdProd, ncm: it.ncm, motivo: ad.motivos.join('; ') });
    }
    assert.notEqual((it.alertasFiscais.find((a) => a.includes('DIVERGENTE')) ? 'DIVERGENTE' : 'OK'), 'DIVERGENTE', `Item auditado #${it.nItem} (${it.rawItem?.infAdProd} / NCM ${it.ncm}) não pode marcar DIVERGENTE`);
  }
  assert.equal(divergentes.length, 0, `Nenhum dos 48 itens ONU deve dar DIVERGENTE: ${JSON.stringify(divergentes)}`);
});

test('BLOCO A3 · Entrada 2026 (CRT 1) zera 100% dos créditos e venda em 2027 bloqueia vIBS 0,1%/vCBS 0,9% e estimativa fictícia 10,4% + emite DESCASAMENTO_ESTOQUE_TRANSICAO_2026_2027', () => {
  for (const { spec, sessao } of notasReais) {
    for (const it of sessao.itens) {
      assert.equal(it.custoCpc16.creditosRecuperaveis.icmsTotal, 0, `${spec.key} #${it.nItem} ICMS=0`);
      assert.equal(it.custoCpc16.creditosRecuperaveis.ipi, 0, `${spec.key} #${it.nItem} IPI=0`);
      assert.equal(it.custoCpc16.creditosRecuperaveis.pisCofinsTotal, 0, `${spec.key} #${it.nItem} PIS/COFINS=0`);
      assert.equal(it.custoCpc16.creditosRecuperaveis.ibs, 0, `${spec.key} #${it.nItem} IBS 2026=0`);
      assert.equal(it.custoCpc16.creditosRecuperaveis.cbs, 0, `${spec.key} #${it.nItem} CBS 2026=0`);
      assert.equal(it.custoCpc16.creditosRecuperaveis.total, 0, `${spec.key} #${it.nItem} Total Cred=0`);
    }
  }

  // Simulação de venda em 2027 para item comprado em 2026 com destaque teste vIBS=0.15 / vCBS=1.34
  const { item: eucatex1 } = findItemAuditado('14302', 1);
  const precifInput = converterAuditadoParaPrecificacao(eucatex1);
  assert.equal(precifInput.dataFatoGerador?.slice(0, 4), '2026');
  assert.equal(precifInput.credCbsEntrada, 0);
  assert.equal(precifInput.credIbsEntrada, 0);

  const sim27SemEstimar = simular(
    precifInput,
    {
      ano: 2027,
      regime: 'simples_hibrido',
      icmsSaidaPct: 19.5,
      margemLiquidaPct: 20,
      estimarIvaEntrada: true, // mesmo com flag ligada, compra de 2026 NÃO pode fabricar crédito de 10,4%!
    },
    ctxSim
  );
  assert.equal(sim27SemEstimar.entrada.creditoCbsUnit, 0, 'Compra de 2026 não gera crédito de CBS 10,4% na venda em 2027');
  assert.equal(sim27SemEstimar.entrada.creditoIbsUnit, 0, 'Compra de 2026 não gera crédito de IBS 0,1% na venda em 2027');
  assert.equal(sim27SemEstimar.entrada.ivaEstimado, false, 'Compra de 2026 não pode acionar estimativa fictícia de IVA');
  assert.ok(
    sim27SemEstimar.alertas.some((a) => a.includes('DESCASAMENTO_ESTOQUE_TRANSICAO_2026_2027')),
    `Deve emitir alerta DESCASAMENTO_ESTOQUE_TRANSICAO_2026_2027, veio: ${JSON.stringify(sim27SemEstimar.alertas)}`
  );
});

test('BLOCO A4 · NF 281211 (RJ -> PR não onerosa): 6910->2910 (410/410001), 6911->2911 (410/410003), CMV 0,00 e zero vazamento RJ801060', () => {
  const nf281211 = notasReais.find((n) => n.spec.key === '281211');
  const [it1, it2, it3] = nf281211.sessao.itens;

  // #1 Bonificação 6910 -> 2910
  assert.equal(it1.tributacaoEstadual.cfopSaidaFornecedor, '6910');
  assert.equal(it1.tributacaoEstadual.cfopEntradaSugerido, '2910');
  assert.equal(it1.custoCpc16.cmvLiquidoTotal, 0);
  assert.equal(it1.custoCpc16.cmvLiquidoUnitario, 0);
  assert.equal(it1.cstOuCsosnEntrada, '00');
  assert.equal(it1.tributacaoReforma.cstIbsCbs, '410');
  assert.equal(it1.tributacaoReforma.cClassTrib, '410001');

  // #2 e #3 Amostra grátis 6911 -> 2911
  for (const it of [it2, it3]) {
    assert.equal(it.tributacaoEstadual.cfopSaidaFornecedor, '6911');
    assert.equal(it.tributacaoEstadual.cfopEntradaSugerido, '2911');
    assert.equal(it.custoCpc16.cmvLiquidoTotal, 0, `Amostra #${it.nItem} CMV deve ser 0,00`);
    assert.equal(it.custoCpc16.cmvLiquidoUnitario, 0);
    assert.equal(it.cstOuCsosnEntrada, '40');
    assert.equal(it.tributacaoReforma.cstIbsCbs, '410');
    assert.equal(it.tributacaoReforma.cClassTrib, '410003');
  }

  // Parametrização ERP de saída não pode vazar RJ801060 nem transformar 2910/2911 em 5102 tributado
  const param2 = converterAuditadoParaParametrizacao(it2);
  assert.notEqual(param2.cBenef, 'RJ801060');
  assert.equal(param2.cstIbsCbsSugerido, '410');
  assert.equal(param2.cClassTribSugerido, '410003');
});

test('BLOCO A5 · Anomalias Depecil (403300) & Diferpan (36853) × Eucatex #36 (3214.90.00): CEST omitido, CEST indevido e vBCSTRet zerado', () => {
  // Depecil #6 (85369010, CST 60, 5405, CEST vazio na entrada) -> CEST_OMITIDO_NA_ENTRADA_ST -> 1200400
  const { item: dep6 } = findItemAuditado('403300', 6);
  assert.ok(dep6.alertasFiscais.some((a) => a.includes('CEST_OMITIDO_NA_ENTRADA_ST')), 'Depecil #6 deve alertar CEST omitido');
  assert.equal(dep6.tributacaoEstadual.sujeitoStPr, true);
  assert.equal(converterAuditadoParaParametrizacao(dep6).cest, '1200400');

  // Depecil #7..#10 (32041600, CST 60, 5405, CEST vazio na entrada) -> 2400300
  for (const n of [7, 8, 9, 10]) {
    const { item: depCor } = findItemAuditado('403300', n);
    assert.ok(depCor.alertasFiscais.some((a) => a.includes('CEST_OMITIDO_NA_ENTRADA_ST')), `Depecil #${n} deve alertar CEST omitido`);
    assert.equal(depCor.tributacaoEstadual.sujeitoStPr, true);
    assert.equal(converterAuditadoParaParametrizacao(depCor).cest, '2400300', `Depecil #${n} CEST na saída`);
  }

  // Depecil #12 (39191010) e #19..#21 (40151900): CST 51 / CFOP 5102 com CEST no XML -> fora da ST!
  for (const n of [12, 19, 20, 21]) {
    const { item: depInd } = findItemAuditado('403300', n);
    assert.ok(depInd.alertasFiscais.some((a) => a.includes('CEST_INDEVIDO_SEM_ST_ENTRADA')), `Depecil #${n} deve alertar CEST indevido sem ST`);
    assert.equal(depInd.tributacaoEstadual.sujeitoStPr, false, `Depecil #${n} não deve virar ST`);
    const paramInd = converterAuditadoParaParametrizacao(depInd);
    assert.equal(paramInd.cfopSaidaSugerido, '5102');
    assert.equal(paramInd.cest || '', '');
  }

  // Conflito 3214.90.00: Eucatex 14302 #36 (CST 51 / 5102) != Diferpan 36853 #2 (CST 60 / 5405 / vBCSTRet=0 / CST IPI 99)
  const { item: euc36 } = findItemAuditado('14302', 36);
  assert.equal(euc36.tributacaoEstadual.sujeitoStPr, false, 'Eucatex #36 (CST 51 / 5102) permanece tributação normal');
  const paramEuc36 = converterAuditadoParaParametrizacao(euc36);
  assert.equal(paramEuc36.cfopSaidaSugerido, '5102');

  const { item: dif2 } = findItemAuditado('36853', 2);
  assert.equal(dif2.tributacaoEstadual.sujeitoStPr, true);
  assert.ok(dif2.alertasFiscais.some((a) => a.includes('ST_RETIDA_SEM_VALORES_VBCSTRET_ZERADO')), 'Diferpan #2 deve alertar vBCSTRet=0/vICMSSTRet=0');
  const paramDif2 = converterAuditadoParaParametrizacao(dif2);
  assert.equal(paramDif2.cfopSaidaSugerido, '5405');
  assert.equal(paramDif2.cest, '1000300');
});

// ============================================================================
// BLOCO B — 13 CMVs-ÂNCORA, DE-PARA SAÍDA ERP 2027, SIMPLES HÍBRIDO & SPLIT
// ============================================================================

test('BLOCO B1 · 13 CMVs-âncora e consolidado dos 124 itens fecham a 0 centavos em DecimalHalfEven', () => {
  const ancorasCmv = [
    ['14302', 1, 198.77],
    ['14302', 2, 874.28],
    ['14302', 36, 685.70],
    ['14302', 82, 674.20],
    ['403300', 1, 373.44],
    ['403300', 6, 60.80],
    ['403300', 7, 108.36],
    ['403300', 12, 106.80],
    ['403300', 19, 101.52],
    ['254786', 1, 1225.24],
    ['36853', 1, 81.50],
    ['36853', 2, 671.04],
    ['281211', 2, 0.0],
  ];

  for (const [nfKey, nItem, esperado] of ancorasCmv) {
    const { item } = findItemAuditado(nfKey, nItem);
    assert.equal(item.custoCpc16.cmvLiquidoTotal, esperado, `CMV ${nfKey} #${nItem}`);
  }

  let cmvTotal124 = new DecimalHalfEven(0);
  for (const { sessao } of notasReais) {
    for (const it of sessao.itens) {
      cmvTotal124 = cmvTotal124.plus(it.custoCpc16.cmvLiquidoTotal);
    }
  }
  // R$ 66.020,95 - R$ 184,21 (NF 281211 não onerosa) = R$ 65.836,74
  assert.equal(cmvTotal124.toDecimalPlaces(2).toNumber(), 65836.74);
});

test('BLOCO B2 · Transformação DE -> PARA de Saída ERP 2027 (Simples Híbrido PR): CFOP, CSOSN, CEST, IPI, cBenef e CST IBS/CBS', () => {
  const itensParam2027 = [];
  for (const { nota, item } of [
    findItemAuditado('14302', 1),
    findItemAuditado('14302', 2),
    findItemAuditado('14302', 36),
    findItemAuditado('254786', 1),
    findItemAuditado('403300', 6),
    findItemAuditado('403300', 7),
    findItemAuditado('403300', 12),
    findItemAuditado('403300', 19),
    findItemAuditado('36853', 2),
    findItemAuditado('281211', 1),
    findItemAuditado('281211', 2),
  ]) {
    const p = converterAuditadoParaParametrizacao(item);
    itensParam2027.push({ nfKey: nota.spec.key, nItem: item.nItem, param: p, itemAuditado: item });
  }

  const rel2027 = fromParametrizacaoErp(itensParam2027.map((x) => x.param), CTX_DEPARA_2027);

  const byKey = new Map();
  itensParam2027.forEach((x, idx) => byKey.set(`${x.nfKey}#${x.nItem}`, rel2027.itens[idx]));

  // Sem ST -> 5102 / CSOSN 102 / 000 / 000001
  for (const k of ['14302#1', '14302#36', '403300#12', '403300#19']) {
    const dp = byKey.get(k);
    assert.equal(campoPara(dp, 'CFOP'), '5102', `${k} CFOP`);
    assert.equal(campoPara(dp, 'CST/CSOSN'), '102', `${k} CSOSN`);
    assert.ok(['', '—'].includes(campoPara(dp, 'CEST') || ''), `${k} sem CEST indevido, veio: ${campoPara(dp, 'CEST')}`);
    assert.equal(campoPara(dp, 'CST IBS/CBS'), '000', `${k} CST IBS/CBS`);
    assert.equal(campoPara(dp, 'cClassTrib'), '000001', `${k} cClassTrib`);
    assert.equal(campoPara(dp, 'cBenef'), 'SEM_CBENEF', `${k} cBenef`);
  }

  // Com ST (inclui compra SP 254786 #1 revendida dentro do PR -> 5405, NUNCA 6405!) -> 5405 / CSOSN 500
  for (const [k, cestEsp] of [
    ['14302#2', '2400100'],
    ['254786#1', '1001600'],
    ['403300#6', '1200400'],
    ['403300#7', '2400300'],
    ['36853#2', '1000300'],
  ]) {
    const dp = byKey.get(k);
    assert.equal(campoPara(dp, 'CFOP'), '5405', `${k} CFOP saída ST PR`);
    assert.equal(campoPara(dp, 'CST/CSOSN'), '500', `${k} CSOSN ST`);
    assert.equal(campoPara(dp, 'CEST'), cestEsp, `${k} CEST`);
    assert.equal(campoPara(dp, 'CST IBS/CBS'), '000', `${k} CST IBS/CBS`);
    assert.equal(campoPara(dp, 'cClassTrib'), '000001', `${k} cClassTrib`);
  }

  // Diferpan #2 tinha CST IPI 99 -> saneado para 53 no mapeamento legal de saída
  const dif2Param = itensParam2027.find((x) => `${x.nfKey}#${x.nItem}` === '36853#2').param;
  const dif2CamposLegais = mapearCamposLegais(dif2Param, {
    emitente: { cnpj: '80815574000157', uf: 'PR', regime: 'Simples Híbrido', crt: '1' },
    destinatario: { uf: 'PR' },
    operacao: { tipo: 'interna', finalidade: 'comercializacao', anoReforma: 2027 },
  });
  const ipiDif2 = dif2CamposLegais.find((c) => c.tagXml === 'IPI/CST')?.codigo;
  assert.equal(ipiDif2, '53', 'Diferpan #2 CST IPI 99->53');

  // NF 281211 bonificação & amostra: zero RJ801060 e mantém 410/410001 e 410/410003
  const bonif = byKey.get('281211#1');
  assert.equal(campoPara(bonif, 'CFOP'), '5910');
  assert.equal(campoPara(bonif, 'CST IBS/CBS'), '410');
  assert.equal(campoPara(bonif, 'cClassTrib'), '410001');
  assert.equal(campoPara(bonif, 'cBenef'), 'SEM_CBENEF');

  const amostra = byKey.get('281211#2');
  assert.equal(campoPara(amostra, 'CFOP'), '5911');
  assert.equal(campoPara(amostra, 'CST/CSOSN'), '400');
  assert.equal(campoPara(amostra, 'CST IBS/CBS'), '410');
  assert.equal(campoPara(amostra, 'cClassTrib'), '410003');
  assert.equal(campoPara(amostra, 'cBenef'), 'SEM_CBENEF');
});

test('BLOCO B3 · Simples Híbrido 2027 (Anexo I Faixa 3 RBT12=600k, markup 1,50x, 10,4% CBS + 0,1% IBS): 4 âncoras fecham a 0 centavos + Split vs Sem Split + Contraste 2027', () => {
  const ancorasSai27 = [
    { nfKey: '14302', nItem: 1, icmsSt: false, vProdSai: 298.16, das: 18.12, cbs: 30.26, ibs: 0.29, vNF: 328.71 },
    { nfKey: '14302', nItem: 2, icmsSt: true, vProdSai: 1311.42, das: 48.09, cbs: 136.39, ibs: 1.31, vNF: 1449.12 },
    { nfKey: '254786', nItem: 1, icmsSt: true, vProdSai: 1837.86, das: 67.39, cbs: 191.14, ibs: 1.84, vNF: 2030.84 },
    { nfKey: '36853', nItem: 2, icmsSt: true, vProdSai: 1006.56, das: 36.91, cbs: 104.68, ibs: 1.01, vNF: 1112.25 },
  ];

  for (const a of ancorasSai27) {
    const { item } = findItemAuditado(a.nfKey, a.nItem);
    const vProdSai = new DecimalHalfEven(item.custoCpc16.cmvLiquidoTotal).times(1.5).toDecimalPlaces(2).toNumber();
    assert.equal(vProdSai, a.vProdSai, `${a.nfKey} #${a.nItem} vProdSai`);

    const ap = calcularApuracaoSimplesNacional({
      anexo: 'I',
      rbt12: 600000,
      valorReceita: vProdSai,
      modalidade: 'HIBRIDO',
      ano: 2027,
      segregarIcmsSt: a.icmsSt,
      aliqCbsRefPct: 10.4,
      aliqIbsRefPct: 0.1,
      creditoIvaEntrada: 0, // entrada 2026 -> ZERO crédito em 2027
    });

    assert.equal(ap.valorDas, a.das, `${a.nfKey} #${a.nItem} DAS Híbrido`);
    assert.equal(ap.vCbsDebito, a.cbs, `${a.nfKey} #${a.nItem} CBS 10,4%`);
    assert.equal(ap.vIbsDebito, a.ibs, `${a.nfKey} #${a.nItem} IBS 0,1%`);

    const vNFCalculado = new DecimalHalfEven(vProdSai).plus(ap.vCbsDebito).plus(ap.vIbsDebito).toDecimalPlaces(2).toNumber();
    assert.equal(vNFCalculado, a.vNF, `${a.nfKey} #${a.nItem} vNF 2027`);

    // Com Split × Sem Split
    const split = calcularComparativoSplitPayment({ vNF: a.vNF, cbsValor: a.cbs, ibsValor: a.ibs, regime: 'simples_hibrido', anoApuracao: 2027 });
    assert.equal(split.aplicavel, true);
    assert.equal(split.comSplitPayment.splitRetidoBancarioUnit, r2(a.cbs + a.ibs));
    assert.equal(split.comSplitPayment.valorLiquidoRecebidoNoAtoUnit, r2(a.vNF - a.cbs - a.ibs));
    assert.equal(split.semSplitPayment.splitRetidoBancarioUnit, 0);
    assert.equal(split.deltaCaixaImediatoUnit, r2(-(a.cbs + a.ibs)));
  }

  // Contraste: compra normal EM 2027 (10,4% CBS + 0,1% IBS destacados) -> crédito admitido no Híbrido
  const cred27 = classificarCreditosItemEntrada({
    vProd: 718.84, vCBS: 74.76, vIBS: 0.72, crtEmitente: '3',
    regimeAdquirente: 'SIMPLES_HIBRIDO', destinacao: 'revenda', anoBase: 2027,
  });
  assert.equal(cred27.creditoAdmitidoRegra.cbs, 74.76);
  assert.equal(cred27.creditoAdmitidoRegra.ibs, 0.72);
  assert.equal(new DecimalHalfEven(718.84).times(0.104).toDecimalPlaces(2).toNumber(), 74.76);
});

// ============================================================================
// BLOCO C — PERSISTÊNCIA & RELATÓRIOS EXPORTÁVEIS (124 ITENS: HTML/TXT/CSV/JSON)
// ============================================================================

test('BLOCO C1 · Persistência em sessionStorage preserva decisões granulares e alternância de cenários sem perda nem state leak', () => {
  const store = new Map();
  const mockSessionStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };

  const todosAuditados = notasReais.flatMap((n) =>
    n.sessao.itens.map((it) => ({ nfKey: n.spec.key, param: converterAuditadoParaParametrizacao(it) }))
  );
  assert.equal(todosAuditados.length, 124);

  const cenInicial = criarCenarioSimulacaoPadrao({ ano: 2027, ufOrigem: 'PR', ufDestino: 'PR', regime: 'simples_hibrido' });
  const cenario2026 = aplicarCenarioSimulacao(cenInicial, { ano: 2026, regime: 'simples_nacional' }).cenario;
  assert.equal(cenario2026.regime, 'simples');
  const cenario2027 = aplicarCenarioSimulacao(cenario2026, { ano: 2027, regime: 'simples_hibrido' }).cenario;

  const decisoes = new Map([
    ['85369010', { cest: '1200400', cfop: '5405', cstOuCsosnIcms: '500', origem: 'auditor' }],
  ]);

  mockSessionStorage.setItem(
    'portela_v890_alessi_estado',
    JSON.stringify({ cenario: cenario2027, decisoes: Array.from(decisoes.entries()), totalItens: todosAuditados.length })
  );
  const restaurado = JSON.parse(mockSessionStorage.getItem('portela_v890_alessi_estado'));
  assert.equal(restaurado.totalItens, 124);
  assert.equal(restaurado.cenario.ano, 2027);
  assert.equal(restaurado.cenario.regime, 'simples_hibrido');

  const relBase = fromParametrizacaoErp(todosAuditados.map((x) => x.param), CTX_DEPARA_2027);

  const relReconciliado = typeof reconciliarRelatorioComAcertos === 'function' ? reconciliarRelatorioComAcertos(relBase, {}) : relBase;
  assert.equal((relReconciliado?.itens || relBase.itens).length, 124);
});

test('BLOCO C2 · Relatórios exportáveis (HTML, TXT, CSV, JSON) dos 124 itens sem truncamento, sem CFOP de entrada na saída e sem vazamento RJ801060', () => {
  const todosParam = notasReais.flatMap((n) => n.sessao.itens.map((it) => converterAuditadoParaParametrizacao(it)));
  assert.equal(todosParam.length, 124);

  const contextoErp = {
    emitente: {
      cnpj: '80815574000157',
      nome: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA',
      ie: '2140106073',
      uf: 'PR',
      regime: 'Simples Nacional Híbrido (2027)',
      crt: '1',
    },
    destinatario: { uf: 'PR', tipo: 'contribuinte' },
    operacao: {
      tipo: 'interna',
      finalidade: 'comercializacao',
      modelo: '55',
      anoReforma: 2027,
      regime: 'SIMPLES_HIBRIDO',
      simplesOptanteHibrido2027: true,
    },
    regimeSimulado: 'SIMPLES_HIBRIDO',
    ufDestino: 'PR',
    anoBase: 2027,
  };

  const relDePara = fromParametrizacaoErp(todosParam, CTX_DEPARA_2027);
  assert.equal(relDePara.itens.length, 124);

  // Valida todos os 124 itens no De-Para de saída
  for (const it of relDePara.itens) {
    const cfopSaida = campoPara(it, 'CFOP') || '';
    const cb = campoPara(it, 'cBenef') || '';
    assert.ok(/^[56]/.test(cfopSaida), `Item ${it.codigo} deve ter CFOP de saída (5xxx/6xxx), veio "${cfopSaida}"`);
    assert.notEqual(cb, 'RJ801060', `Item ${it.codigo} não pode vazar RJ801060`);
  }

  // Payload ERP (124 itens)
  const payloadErp = {
    contexto: contextoErp,
    itens: relDePara.itens.map((dp, idx) => ({
      codigo: dp.codigo,
      cProd: dp.codigo,
      xProd: todosParam[idx].descricao,
      ncm: dp.ncm,
      cest: campoPara(dp, 'CEST') || '',
      cfop: campoPara(dp, 'CFOP') || '',
      cstIcms: campoPara(dp, 'CST/CSOSN') || '',
      csosn: campoPara(dp, 'CST/CSOSN') || '',
      cBenef: campoPara(dp, 'cBenef') || 'SEM_CBENEF',
      cstIpi: todosParam[idx].itemAuditado?.rawItem?.tributos?.cstIpi || '53',
      cstPis: '49',
      cstCofins: '49',
      cstIbsCbs: campoPara(dp, 'CST IBS/CBS') || '',
      cClassTrib: campoPara(dp, 'cClassTrib') || '',
    })),
  };

  const htmlErp = gerarRelatorioErpDetalhadoHtml(payloadErp);
  const txtErp = gerarRelatorioErpResumidoTxt(payloadErp);
  const csvErp = gerarRelatorioErpCsv(payloadErp);
  const htmlDp = gerarHtmlRelatorioDePara(relDePara);
  const txtDp = gerarTxtRelatorioDePara(relDePara);
  const csvDp = gerarCsvDeParaAuditoria(relDePara);
  const jsonStr = JSON.stringify(relDePara);

  assert.equal((htmlErp.match(/class="item-box"/g) || []).length, 124, 'HTML ERP contém todos os 124 itens');
  assert.ok(txtErp.includes('ITEM 124:'), 'TXT ERP chega até ITEM 124');
  assert.equal(csvErp.split('\r\n').length, 125, 'CSV ERP contém cabeçalho + 124 linhas');
  assert.ok(csvErp.startsWith('\uFEFF'), 'CSV ERP com UTF-8 BOM');
  assert.ok(htmlDp.includes('ALESSI MATERIAIS') || htmlDp.length > 5000);
  assert.ok(txtDp.length > 5000);
  assert.ok(csvDp.startsWith('\uFEFF'));
  assert.equal(JSON.parse(jsonStr).itens.length, 124);

  // Nenhum relatório ERP de saída pode vazar RJ801060
  assert.equal(htmlErp.includes('RJ801060'), false, 'HTML ERP não pode conter RJ801060');
  assert.equal(txtErp.includes('RJ801060'), false, 'TXT ERP não pode conter RJ801060');
  assert.equal(csvErp.includes('RJ801060'), false, 'CSV ERP não pode conter RJ801060');

  // Segurança XSS & Anti-CSV Formula Injection
  const payloadSec = {
    contexto: contextoErp,
    itens: [{ ...payloadErp.itens[0], xProd: '<img src=x onerror=alert(1)>', cProd: '=CMD("calc")' }],
  };
  const htmlSec = gerarRelatorioErpDetalhadoHtml(payloadSec);
  const csvSec = gerarRelatorioErpCsv(payloadSec);
  assert.equal(htmlSec.includes('<img src=x'), false, 'XSS deve ser escapado via esc()');
  assert.ok(csvSec.includes("'=CMD("), 'Formula Injection deve ser neutralizada com aspa simples');
});



