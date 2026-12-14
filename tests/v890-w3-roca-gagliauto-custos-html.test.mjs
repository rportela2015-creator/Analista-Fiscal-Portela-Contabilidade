/**
 * Suíte TDD — Onda Final v8.9.0 (W3)
 *
 * Valida integralmente:
 *  1. NF-e 1421053 (Roca Sanitários, SP -> PR, 1 item 3922.20.00, vNF = 846,87):
 *     entrada 2026 (CMV = 846,87; 70,57/PC; 70,5725) -> saída 2027 Simples Híbrido
 *     (10,5% = 10,4% CBS + 0,1% IBS; CSOSN 500; CFOP 5405; vVenda 1,5x = 1.270,30;
 *      DAS Hib = 46,58; CBS = 132,11; IBS = 1,27; vNF 2027 = 1.403,68; crédito 2026 = 0,00).
 *  2. NF-e 271591 (Gagliauto Auto Peças, PR -> PR, 193 itens, vNF = 13.047,57):
 *     fechamento 0 centavos (vProd 12.118,68 - vDesc 363,60 + vST 1.292,49 = 13.047,57),
 *     correção IEEE-754 nos 12 empates xx,xx5 em DecimalHalfEven (#110 = 11,16 e #184 = 4,36).
 *  3. Blindagem Fiscal sobre Anomalias Reais da NF-e 271591:
 *     - Bloqueio cClassTrib 200004 no #164 (9025.90.90) -> alerta + 000/000001 na saída 2027;
 *     - 18 itens ST sem <CEST> (CEST_OMITIDO_NA_ENTRADA_ST);
 *     - Colisão de segmento CEST (CEST_SEGMENTO_INCOMPATIVEL_NCM): 13 itens 2804300,
 *       4 itens 2001900 em 3917.32.29 e #164 0802300 (sem falso positivo em higiene 3306/3401/9619);
 *     - Regime Especial Atacadista PR (REGIME_ESPECIAL_ST_PR) nos 38 itens vBCST < vBC e #11 (vICMSST = 0,00);
 *     - Monofasia PIS/COFINS (Lei 10.485/2002): 181 itens CST 04 e alerta de inconsistência #157 / #83-#84.
 *  4. Relatório HTML CPC 16 (Resumido & Detalhado) + Estresse consolidado dos 318 itens (124 + 1 + 193).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { mods } from 'ncm:libs';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import { DecimalHalfEven, somarDecimaisRfb } from '../lib/math/decimal-fiscal.ts';
import { extrairDadosXmlNfe } from '../lib/extrator-nfe.ts';
import {
  calcularCustoItemCPC16,
  consolidarCustosEntradaCPC16,
  gerarRelatorioCustosDocumentoHtml,
  gerarRelatorioCustosHtml,
} from '../lib/custos.ts';
import {
  construirNotaFiscalAuditadaSessao,
  converterAuditadoParaParametrizacao,
  converterAuditadoParaPrecificacao,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';
import { calcularApuracaoSimplesNacional } from '../lib/fiscal/simples-nacional.ts';
import { simular } from '../lib/precificacao.ts';
import { detectarColisaoSegmentoCest } from '../lib/fiscal/cest-mva-resolver.ts';
import { validarCClassTribMedicoAnexoXii } from '../lib/fiscal/refino-cclasstrib-beneficios.ts';
import {
  aplicarCenarioSimulacao,
  criarCenarioSimulacaoPadrao,
  fromParametrizacaoErp,
} from '../lib/fiscal/de-para/index.ts';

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

const XML_FIXTURE_DIR = join(process.cwd(), 'tests', 'fixtures', 'xml', 'reais-2026');
const XML_ROCA_FILE = '35261075801902000126550000014210531916127435-procNFe.xml';
const XML_GAGLIAUTO_FILE = '41261204933756000144550010002715911870201187-NFe.xml';
const XML_FIVE_FILES = [
  '41261114675270010412550100000143021260795666-procNFe.xml',
  '41261000842602000277550040004033001047846354-procNFe.xml',
  '35260800385650000100550010002547861991280795-procNFe.xml',
  '41261097181515000509550000000368531135111814-procNFe.xml',
  '33261032223414000176550010002812111674432557-procNFe.xml',
];

function criarEmpresaSimples2026({ cnpj = '80815574000157', razaoSocial = 'ALESSI MATERIAIS DE CONSTRUCAO LTDA', rbt12 = 600000 } = {}) {
  return {
    id: 'emp-teste-pr',
    escritorioId: 'esc-portela',
    cnpj,
    razaoSocial,
    uf: 'PR',
    inscricaoEstadual: '2140106073',
    ativo: true,
    cnaePrincipal: '4744099',
    criadoEm: '2026-01-01T00:00:00Z',
    atualizadoEm: '2026-01-01T00:00:00Z',
    perfis: [
      {
        id: 'perf-2026-sn',
        empresaId: 'emp-teste-pr',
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
    ],
  };
}

const r2 = (n) => new DecimalHalfEven(n).toDecimalPlaces(2).toNumber();
const campoPara = (itemDePara, campo) =>
  itemDePara.camposComparativos.find((c) => c.campo === campo)?.valorRecomendado;

const xmlRoca = await fs.readFile(join(XML_FIXTURE_DIR, XML_ROCA_FILE), 'utf8');
const xmlGagliauto = await fs.readFile(join(XML_FIXTURE_DIR, XML_GAGLIAUTO_FILE), 'utf8');

const invRoca = extrairDadosXmlNfe(xmlRoca, ds.d8Map);
const invGagliauto = extrairDadosXmlNfe(xmlGagliauto, ds.d8Map);

const empresaAlessi = criarEmpresaSimples2026();
const empresaGagliautoDest = criarEmpresaSimples2026({
  cnpj: '09421883000188',
  razaoSocial: 'A L ALESSI & C R ALESSI LTDA',
});

const ctxEmpresaRoca = resolverContextoEmpresaNaData({
  empresaAtiva: empresaAlessi,
  dataEmissao: invRoca.identificacao.dataEmissao || '2026-10-14',
  faturamentoAnualRbt12: 600000,
});
const sessaoRoca = construirNotaFiscalAuditadaSessao({
  invoice: invRoca,
  contextoEmpresa: ctxEmpresaRoca,
  destinacaoPadrao: 'revenda',
  marco,
  ds,
});

const ctxEmpresaGagliauto = resolverContextoEmpresaNaData({
  empresaAtiva: empresaGagliautoDest,
  dataEmissao: invGagliauto.identificacao.dataEmissao || '2026-12-10',
  faturamentoAnualRbt12: 600000,
});
const sessaoGagliauto = construirNotaFiscalAuditadaSessao({
  invoice: invGagliauto,
  contextoEmpresa: ctxEmpresaGagliauto,
  destinacaoPadrao: 'revenda',
  marco,
  ds,
});

const custoConsolGagliauto = consolidarCustosEntradaCPC16(invGagliauto.itens, {
  regime: 'simples',
  destinacao: 'comercializacao',
  anoBase: 2026,
  dataFatoGerador: '2026-12-10',
  ufOrigem: 'PR',
  ufDestino: 'PR',
});

// ============================================================================
// BLOCO 1 — NF-e 1421053 (ROCA SANITÁRIOS, SP -> PR)
// ============================================================================

test('W3-1 · NF-e 1421053 (Roca SP->PR, 3922.20.00): entrada 2026 (CMV 846,87) e saída 2027 Simples Híbrido (10,5%)', () => {
  assert.equal(invRoca.itens.length, 1);
  assert.equal(r2(invRoca.resumoFinanceiro.vProdTotal), 670.68);
  assert.equal(r2(invRoca.resumoFinanceiro.vICMSSTTotal || 0), 176.19);
  assert.equal(r2(invRoca.resumoFinanceiro.vNF), 846.87);

  const rawItem = invRoca.itens[0];
  assert.equal(rawItem.ncm, '39222000');
  assert.equal(rawItem.cest, '1001300');
  assert.equal(rawItem.cfop, '6401');
  assert.equal(rawItem.qCom, 12);
  assert.equal(rawItem.uCom, 'PC');
  assert.equal(rawItem.tributos.cstIcms, '10');
  assert.equal(rawItem.tributos.cClassTrib, '000001');

  const custoDireto = calcularCustoItemCPC16(rawItem, {
    regime: 'simples',
    destinacao: 'comercializacao',
    anoBase: 2026,
    dataFatoGerador: '2026-10-14',
    ufOrigem: 'SP',
    ufDestino: 'PR',
  });
  assert.equal(custoDireto.custoTotalReal, 846.87);
  assert.equal(custoDireto.custoUnitarioReal, 70.57);
  assert.equal(custoDireto.custoUnitarioPrecisao4, 70.5725);
  assert.equal(custoDireto.impostosRecuperaveis.total, 0);

  const audItem = sessaoRoca.itens[0];
  assert.equal(audItem.custoCpc16.cmvLiquidoTotal, 846.87);
  assert.equal(audItem.custoCpc16.cmvLiquidoUnitario, 70.57);
  assert.equal(audItem.custoCpc16.cmvLiquidoUnitarioPrecisao4, 70.5725);
  assert.equal(audItem.custoCpc16.creditosRecuperaveis.total, 0);

  // De-Para Saída ERP 2027 (Simples Híbrido PR)
  const paramRoca = converterAuditadoParaParametrizacao(audItem);
  const relRocaBase = fromParametrizacaoErp([paramRoca], {
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2027-06-01',
    anoCalendario: 2027,
    regimeTributario: 'simples_hibrido',
    modalidadeSimples: 'HIBRIDO',
    empresaRazaoSocial: empresaAlessi.razaoSocial,
    empresaCnpj: empresaAlessi.cnpj,
    ds,
  });
  const cenPadrao = criarCenarioSimulacaoPadrao({ ano: 2027, ufOrigem: 'PR', ufDestino: 'PR', regime: 'simples_hibrido' });
  const simCen = aplicarCenarioSimulacao(cenPadrao, { regime: 'simples_hibrido', ano: 2027, ufOrigem: 'PR', ufDestino: 'PR' });
  assert.equal(simCen.cenario.ano, 2027);

  const dpRoca = relRocaBase.itens[0];
  assert.equal(campoPara(dpRoca, 'CST/CSOSN'), '500');
  assert.equal(campoPara(dpRoca, 'CFOP'), '5405');
  assert.equal(campoPara(dpRoca, 'CST IBS/CBS'), '000');
  assert.equal(campoPara(dpRoca, 'cClassTrib'), '000001');

  // Apuração Saída 2027 Simples Híbrido (1,5x sobre R$ 846,87 = R$ 1.270,30 em HalfEven)
  const vVenda = new DecimalHalfEven(846.87).times(1.5).toDecimalPlaces(2).toNumber();
  assert.equal(vVenda, 1270.30);

  const ap2027 = calcularApuracaoSimplesNacional({
    anexo: 'I',
    rbt12: 600000,
    valorReceita: vVenda,
    modalidade: 'HIBRIDO',
    ano: 2027,
    segregarIcmsSt: true,
    aliqCbsRefPct: 10.4,
    aliqIbsRefPct: 0.1,
    creditoIvaEntrada: 0,
  });
  assert.equal(ap2027.valorDas, 46.58);
  assert.equal(ap2027.vCbsDebito, 132.11);
  assert.equal(ap2027.vIbsDebito, 1.27);
  const vNf2027 = new DecimalHalfEven(vVenda).plus(ap2027.vCbsDebito).plus(ap2027.vIbsDebito).toDecimalPlaces(2).toNumber();
  assert.equal(vNf2027, 1403.68);

  // Precificação deve bloquear crédito de 2026 na venda em 2027
  const precifRoca = converterAuditadoParaPrecificacao(audItem);
  const simRoca27 = simular(
    precifRoca,
    { ano: 2027, regime: 'simples_hibrido', icmsSaidaPct: 19.5, margemLiquidaPct: 20, estimarIvaEntrada: true },
    ctxSim
  );
  assert.equal(simRoca27.entrada.creditoCbsUnit, 0);
  assert.equal(simRoca27.entrada.creditoIbsUnit, 0);
  assert.ok(simRoca27.alertas.some((a) => a.includes('DESCASAMENTO_ESTOQUE_TRANSICAO_2026_2027')));
});

// ============================================================================
// BLOCO 2 — NF-e 271591 (GAGLIAUTO PR -> PR, 193 ITENS) & BUG IEEE-754
// ============================================================================

test('W3-2 · NF-e 271591 (Gagliauto PR, 193 itens): fechamento 0 centavos e 12 empates xx,xx5 em DecimalHalfEven', () => {
  assert.equal(invGagliauto.itens.length, 193);
  assert.equal(r2(invGagliauto.resumoFinanceiro.vProdTotal), 12118.68);
  assert.equal(r2(invGagliauto.resumoFinanceiro.vDescTotal || 0), 363.60);
  assert.equal(r2(invGagliauto.resumoFinanceiro.vICMSSTTotal || 0), 1292.49);
  assert.equal(r2(invGagliauto.resumoFinanceiro.vNF), 13047.57);

  // Consolidação CPC 16
  assert.equal(custoConsolGagliauto.totalItens, 193);
  assert.equal(custoConsolGagliauto.valorTotalBruto, 12118.68);
  assert.equal(custoConsolGagliauto.descontosTotais, 363.60);
  assert.equal(custoConsolGagliauto.tributosNaoRecuperaveisTotais, 1292.49);
  assert.equal(custoConsolGagliauto.impostosRecuperaveisTotais, 0);
  assert.equal(custoConsolGagliauto.custoTotalRealConsolidado, 13047.57);

  // Sessão auditada
  assert.equal(sessaoGagliauto.itens.length, 193);
  assert.equal(sessaoGagliauto.totaisCpc16.valorProdutosBruto, 12118.68);
  assert.equal(sessaoGagliauto.totaisCpc16.tributosNaoRecuperaveisTotal, 1292.49);
  assert.equal(sessaoGagliauto.totaisCpc16.creditosRecuperaveisTotal, 0);
  assert.equal(sessaoGagliauto.totaisCpc16.cmvLiquidoTotal, 13047.57);

  // 12 casos reais de empate xx,xx5 (com destaque para #110 e #184 afetados pelo IEEE-754)
  const empatesEsperados = [
    [4, 18.92, 18.925],
    [10, 36.76, 36.765],
    [63, 19.30, 19.305],
    [73, 4.06, 4.065],
    [84, 15.42, 15.425],
    [104, 34.82, 34.825],
    [106, 58.10, 58.105],
    [110, 11.16, 11.165],
    [130, 48.40, 48.405],
    [143, 5.32, 5.325],
    [184, 4.36, 4.355],
    [191, 58.10, 58.105],
    [192, 36.76, 36.765],
  ];

  for (const [nItem, esp2, esp4] of empatesEsperados) {
    const itCusto = custoConsolGagliauto.itens.find((i) => i.index === nItem);
    const itAud = sessaoGagliauto.itens.find((i) => i.nItem === nItem);
    assert.ok(itCusto, `Item custo #${nItem}`);
    assert.ok(itAud, `Item auditado #${nItem}`);
    assert.equal(itCusto.custoUnitarioReal, esp2, `custos.ts #${nItem} unit 2 casas HalfEven`);
    assert.equal(itCusto.custoUnitarioPrecisao4, esp4, `custos.ts #${nItem} unit 4 casas HalfEven`);
    assert.equal(itAud.custoCpc16.cmvLiquidoUnitario, esp2, `auditado #${nItem} unit 2 casas HalfEven`);
    assert.equal(itAud.custoCpc16.cmvLiquidoUnitarioPrecisao4, esp4, `auditado #${nItem} unit 4 casas HalfEven`);
  }
});

// ============================================================================
// BLOCO 3 — BLINDAGEM FISCAL SOBRE ANOMALIAS REAIS DA NF-e 271591
// ============================================================================

test('W3-3 · NF-e 271591: bloqueio de cClassTrib 200004 no #164 (9025.90.90) e sugestão 000/000001 em 2027', () => {
  const item164 = sessaoGagliauto.itens.find((i) => i.nItem === 164);
  assert.ok(item164);
  assert.equal(item164.ncm, '90259090');
  assert.ok(
    item164.alertasFiscais.some((a) => a.includes('CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA')),
    `Item #164 deve emitir CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA, veio: ${JSON.stringify(item164.alertasFiscais)}`
  );
  assert.notEqual(item164.tributacaoReforma.cClassTrib, '200004');
  assert.equal(item164.tributacaoReforma.cstIbsCbs, '000');
  assert.equal(item164.tributacaoReforma.cClassTrib, '000001');

  const checkHelper = validarCClassTribMedicoAnexoXii({
    cClassTrib: '200004',
    ncm: '90259090',
    descricao: item164.xProd,
  });
  assert.equal(checkHelper.incompativel, true);
  assert.equal(checkHelper.codigo, 'CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA');

  // NCM legítimo do Anexo XII não deve disparar
  const checkMedLegitimo = validarCClassTribMedicoAnexoXii({
    cClassTrib: '200004',
    ncm: '90189099',
    descricao: 'CATETER INTRAVENOSO ESTERIL ANVISA',
  });
  assert.equal(checkMedLegitimo.incompativel, false);

  // De-Para Saída 2027 Simples Híbrido corrige entrada 200004 para 000/000001 e emite bloqueio na entrada
  const param164 = converterAuditadoParaParametrizacao(item164);
  // Simula passagem do 200004 original na entrada XML
  const relEntrada164 = fromParametrizacaoErp([{ ...param164, cClassTribSugerido: '200004', cstIbsCbsSugerido: '200' }], {
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2027-06-01',
    anoCalendario: 2027,
    regimeTributario: 'simples_hibrido',
    modalidadeSimples: 'HIBRIDO',
    ds,
  });
  const dp164 = relEntrada164.itens[0];
  assert.ok(
    dp164.ocorrencias.some((o) => o.codigo === 'CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA'),
    `De-Para deve emitir CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA, veio: ${JSON.stringify(dp164.ocorrencias.map((o) => o.codigo))}`
  );
  assert.equal(campoPara(dp164, 'CST IBS/CBS'), '000');
  assert.equal(campoPara(dp164, 'cClassTrib'), '000001');
});

test('W3-4 · NF-e 271591: 18 itens ST sem CEST e colisão de segmento CEST (13x 2804300, 4x 2001900, 1x 0802300) sem falso positivo em higiene', () => {
  const semCest = sessaoGagliauto.itens.filter((it) =>
    it.alertasFiscais.some((a) => a.includes('CEST_OMITIDO_NA_ENTRADA_ST'))
  );
  assert.equal(semCest.length, 18, `Esperado 18 itens com CEST omitido na ST, veio ${semCest.length}`);

  const colisaoSegmento = sessaoGagliauto.itens.filter((it) =>
    it.alertasFiscais.some((a) => a.includes('CEST_SEGMENTO_INCOMPATIVEL_NCM'))
  );
  const colisao28 = colisaoSegmento.filter((it) => it.cest === '2804300');
  const colisao20 = colisaoSegmento.filter((it) => it.cest === '2001900');
  const colisao08 = colisaoSegmento.filter((it) => it.cest === '0802300');

  assert.equal(colisao28.length, 13, '13 itens com CEST 2804300 (Porta a Porta) em autopeças');
  assert.equal(colisao20.length, 4, '4 itens com CEST 2001900 (Perfumaria) em espaguete 3917.32.29');
  assert.equal(colisao08.length, 1, '1 item (#164) com CEST 0802300 (Ferramentas) em sensor 9025.90.90');
  assert.equal(colisaoSegmento.length, 18);

  // Testes negativos: 20xxxx em NCMs legítimos de higiene/cosméticos NÃO pode disparar colisão
  for (const [ncmLeg, cestLeg, descLeg] of [
    ['33061000', '2002300', 'CREME DENTAL FLUOR'],
    ['34011190', '2003200', 'SABONETE EM BARRA HIDRATANTE'],
    ['96190000', '2004800', 'FRALDA DESCARTAVEL INFANTIL'],
  ]) {
    const chk = detectarColisaoSegmentoCest({ ncm: ncmLeg, cest: cestLeg, descricao: descLeg });
    assert.equal(chk.colisao, false, `NCM ${ncmLeg} com CEST ${cestLeg} não deve dar colisão`);
  }
});

test('W3-5 · NF-e 271591: Regime Especial Atacadista PR (38 itens vBCST < vBC e #11 vICMSST=0,00) + Monofasia Lei 10.485 (#157 e #83/#84)', () => {
  // Regime Especial ST PR (38 itens com vBCST < vBC, incluindo #11 que também tem vICMSST=0,00)
  const itensRegEsp = sessaoGagliauto.itens.filter((it) =>
    it.alertasFiscais.some((a) => a.includes('REGIME_ESPECIAL_ST_PR'))
  );
  assert.equal(itensRegEsp.length, 38, `38 itens com vBCST < vBC (incluindo #11 com vICMSST=0), veio ${itensRegEsp.length}`);

  const item11 = sessaoGagliauto.itens.find((i) => i.nItem === 11);
  assert.ok(item11);
  assert.ok(item11.alertasFiscais.some((a) => a.includes('REGIME_ESPECIAL_ST_PR')));
  assert.equal(item11.custoCpc16.tributosNaoRecuperaveis.icmsSt, 0);
  assert.equal(item11.custoCpc16.cmvLiquidoTotal, 72.56);

  // Monofasia PIS/COFINS: 181 itens CST 04 e inconsistência cadastral em #157 (40103200) e #83/#84 (39269090)
  const itensCst04 = sessaoGagliauto.itens.filter((it) => it.rawItem?.tributos?.cstPis === '04');
  assert.equal(itensCst04.length, 181);

  const item157 = sessaoGagliauto.itens.find((i) => i.nItem === 157);
  assert.ok(item157);
  assert.equal(item157.ncm, '40103200');
  assert.ok(
    item157.alertasFiscais.some((a) => a.includes('INCONSISTENCIA_MONOFASIA_PIS_COFINS_FORNECEDOR')),
    `#157 deve alertar inconsistência de monofasia, veio: ${JSON.stringify(item157.alertasFiscais)}`
  );

  const item83 = sessaoGagliauto.itens.find((i) => i.nItem === 83);
  const item84 = sessaoGagliauto.itens.find((i) => i.nItem === 84);
  assert.ok(item83.alertasFiscais.some((a) => a.includes('INCONSISTENCIA_MONOFASIA_PIS_COFINS_FORNECEDOR')));
  assert.ok(item84.alertasFiscais.some((a) => a.includes('INCONSISTENCIA_MONOFASIA_PIS_COFINS_FORNECEDOR')));

  // Na saída De-Para, item 4010.32.00 é reconhecido como monofásico (CST 04) pela Lei 10.485/2002
  const rel157 = fromParametrizacaoErp([converterAuditadoParaParametrizacao(item157)], {
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2027-06-01',
    anoCalendario: 2027,
    regimeTributario: 'simples_hibrido',
    ds,
  });
  assert.equal(rel157.itens[0].aliquotasVigentes.pisCofinsOuSimples.cstPisCofins, '04');
});

// ============================================================================
// BLOCO 4 — SANEAMENTO DO RELATÓRIO HTML CPC 16 & ESTRESSE 318 ITENS
// ============================================================================

test('W3-6 · Relatório HTML CPC 16 (Resumido & Detalhado): card descontos, header completo sem duplicidade, uCom reais, alertas e XSS', () => {
  const relComMeta = {
    ...custoConsolGagliauto,
    itens: custoConsolGagliauto.itens.map((it) => {
      const aud = sessaoGagliauto.itens.find((a) => a.nItem === it.index);
      return {
        ...it,
        alertasFiscais: aud?.alertasFiscais || it.alertasFiscais,
      };
    }),
    metadadosDocumento: {
      destinatarioNome: 'A L ALESSI & C R ALESSI LTDA',
      destinatarioCnpj: '09421883000188',
      emitenteNome: '*GAGLIAUTO AUTO PECAS LTDA*',
      emitenteCnpj: '04933756000144',
      numeroNf: '271591',
      serieNf: '1',
      chaveNfe: '41261204933756000144550010002715911870201187',
      alertasGlobais: sessaoGagliauto.alertasGlobais,
    },
  };

  const htmlRes = gerarRelatorioCustosHtml(relComMeta, 'resumido', {
    empresaNome: 'A L ALESSI & C R ALESSI LTDA',
    empresaCnpj: '09421883000188',
  });
  const htmlDet = gerarRelatorioCustosDocumentoHtml(relComMeta, 'detalhado', {
    empresaNome: 'A L ALESSI & C R ALESSI LTDA',
    empresaCnpj: '09421883000188',
  });

  // 1. Card Descontos Incondicionais (-) posicionado entre Valor Bruto e Frete / Seguro / Outros
  const idxBruto = htmlRes.indexOf('Valor Bruto:');
  const idxDesc = htmlRes.indexOf('Descontos Incondicionais (-):');
  const idxFrete = htmlRes.indexOf('Frete / Seguro / Outros:');
  assert.ok(idxBruto > 0 && idxDesc > idxBruto && idxFrete > idxDesc, 'Card Descontos Incondicionais (-) deve ficar entre Valor Bruto e Frete / Seguro / Outros');
  assert.ok(htmlRes.includes('363,60'), 'Valor dos descontos R$ 363,60 deve constar nos cards');
  assert.ok(htmlRes.includes('12.118,68'));
  assert.ok(htmlRes.includes('1.292,49'));
  assert.ok(htmlRes.includes('13.047,57'));

  // 2. Cabeçalho completo sem duplicidade
  assert.ok(htmlRes.includes('rel-header__empresa'));
  assert.ok(htmlRes.includes('A L ALESSI &amp; C R ALESSI LTDA'));
  assert.ok(htmlRes.includes('09421883000188'));
  assert.ok(htmlRes.includes('GAGLIAUTO AUTO PECAS LTDA'));
  assert.ok(htmlRes.includes('04933756000144'));
  assert.ok(htmlRes.includes('271591'));
  assert.ok(htmlRes.includes('41261204933756000144550010002715911870201187'));
  assert.equal(htmlRes.includes('Regime do Adquirente:'), false, 'Linha duplicada abaixo do <header> deve ser removida');
  assert.equal(htmlDet.includes('Regime do Adquirente:'), false);

  // 3. Unidades comerciais reais uCom e fallback /un quando vazio
  for (const un of ['/%', '/PC', '/JG', '/KT', '/RL', '/CX']) {
    assert.ok(htmlRes.includes(`${un})`), `Unidade real ${un} deve constar no custo unitário`);
  }
  const relSemUn = {
    ...relComMeta,
    itens: [{ ...relComMeta.itens[0], unidade: '' }],
  };
  const htmlFallbackUn = gerarRelatorioCustosHtml(relSemUn, 'resumido');
  assert.ok(htmlFallbackUn.includes('/un)'), 'Unidade vazia deve usar fallback /un');

  // 4. Bloco compacto de alertas fiscais presente e sanitizado contra XSS
  assert.ok(htmlRes.includes('rel-custos-alertas'), 'Bloco compacto de alertas deve renderizar');
  assert.ok(htmlRes.includes('CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA'));
  assert.ok(htmlRes.includes('CEST_OMITIDO_NA_ENTRADA_ST'));
  assert.ok(htmlRes.includes('CEST_SEGMENTO_INCOMPATIVEL_NCM'));

  const relXss = {
    ...relComMeta,
    itens: [
      {
        ...relComMeta.itens[0],
        xProd: '<script>alert(1)</script>PRODUTO TESTE',
        unidade: '<img src=x onerror=alert(1)>',
        alertasFiscais: ['ALERTA_XSS: <img src=x onerror=alert(1)>'],
      },
    ],
    metadadosDocumento: {
      ...relComMeta.metadadosDocumento,
      emitenteNome: 'EMITENTE <script>evil()</script>',
      alertasGlobais: ['GLOBAL_XSS: <svg onload=alert(1)>'],
    },
  };
  const htmlXss = gerarRelatorioCustosHtml(relXss, 'detalhado');
  assert.equal(htmlXss.includes('<script>alert(1)'), false, 'XSS <script> em xProd deve ser escapado');
  assert.equal(htmlXss.includes('<img src=x onerror='), false, 'XSS <img> em unidade/alerta deve ser escapado');
  assert.equal(htmlXss.includes('<svg onload='), false, 'XSS <svg> em alerta global deve ser escapado');
  assert.ok(htmlXss.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('W3-7 · Estresse consolidado dos 318 itens reais (124 Alessi + 1 Roca + 193 Gagliauto): CPC 16 + HTML em < 5s e 0 centavos', async () => {
  const todosExtracted = [];
  for (const fname of XML_FIVE_FILES) {
    const xml = await fs.readFile(join(XML_FIXTURE_DIR, fname), 'utf8');
    const inv = extrairDadosXmlNfe(xml, ds.d8Map);
    todosExtracted.push(...inv.itens);
  }
  todosExtracted.push(...invRoca.itens);
  todosExtracted.push(...invGagliauto.itens);

  assert.equal(todosExtracted.length, 318, 'Total exato dos 7 XMLs reais = 318 itens');

  const t0 = performance.now();
  const consol318 = consolidarCustosEntradaCPC16(todosExtracted, {
    regime: 'simples',
    destinacao: 'comercializacao',
    anoBase: 2026,
    dataFatoGerador: '2026-10-15',
    ufOrigem: 'PR',
    ufDestino: 'PR',
  });
  const html318 = gerarRelatorioCustosDocumentoHtml(consol318, 'detalhado', {
    empresaNome: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA',
    empresaCnpj: '80815574000157',
  });
  const elapsedMs = performance.now() - t0;

  assert.equal(consol318.totalItens, 318);
  assert.equal(consol318.itens.length, 318);

  const somaExataItens = Number(
    somarDecimaisRfb(consol318.itens.map((it) => it.custoTotalReal))
  );
  assert.equal(consol318.custoTotalRealConsolidado, somaExataItens, 'Consolidação 318 itens fecha a 0 centavos');
  // 65.836,74 (5 XMLs) + 846,87 (Roca) + 13.047,57 (Gagliauto) = 79.731,18
  assert.equal(consol318.custoTotalRealConsolidado, 79731.18);
  assert.ok(html318.includes('Descontos Incondicionais (-):'));
  assert.ok(elapsedMs < 5000, `Consolidar 318 itens + gerar HTML deve levar < 5000ms (levou ${elapsedMs.toFixed(1)}ms)`);
});
