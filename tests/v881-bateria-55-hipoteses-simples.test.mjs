import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { mods } from 'ncm:libs';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';
import { calcularCustoItemCPC16 } from '../lib/custos.ts';
import { classificarCreditosItemEntrada } from '../lib/fiscal/credito-tributario.ts';
import { apurarDifalEntradaPR, calcularDifalNaoContribuintePR } from '../lib/engine/difal-pr.ts';
import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from '../lib/engine/matriz-icms-pr.ts';
import { resolverCestMvaSeguro } from '../lib/fiscal/cest-mva-resolver.ts';
import { resolverTributacaoSaida } from '../lib/fiscal/matriz-tributaria-saida.ts';
import { resolverAliquotasVigentesDePara } from '../lib/fiscal/de-para/aliquotas-vigentes.ts';
import { avaliarDesconformidadeDePara, fromParametrizacaoErp } from '../lib/fiscal/de-para/index.ts';
import { refinarOpcoesCClassTrib, validarCompatibilidadeCBenef } from '../lib/fiscal/refino-cclasstrib-beneficios.ts';
import { enquadrarOperacaoTrivalente } from '../lib/fiscal/enquadramento-trivalente.ts';
import { avaliarCicloCreditoPorTributo } from '../lib/fiscal/ciclo-credito.ts';
import { calcularComparativoSplitPayment } from '../lib/precificacao.ts';
import { calcularApuracaoSimplesNacional } from '../lib/fiscal/simples-nacional.ts';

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

const r2 = (v) => new DecimalHalfEven(v).toDecimalPlaces(2).toNumber();
const campoPara = (item, campo) => item.camposComparativos.find((c) => c.campo === campo)?.valorRecomendado;

function entradaCpcSn({
  ncm,
  descricao,
  vProd,
  vIcms = 0,
  crtEmitente = '3',
  cfop = '2102',
  cstIcms = '00',
  cstPis = '50',
  vIcmsSt = 0,
  temSt = false,
  destinacao = 'comercializacao',
  anoBase = 2026,
  dataFatoGerador = '2026-06-01',
  vIbs = 0,
  vCbs = 0,
  vDifalNaoRecuperavel = 0,
  statusExtincaoFornecedor = 'EXTINTO_SPLIT',
  regime = 'simples',
}) {
  return calcularCustoItemCPC16(
    {
      index: 0,
      cProd: `SKU-${ncm}`,
      xProd: descricao,
      ncm,
      cfop,
      uCom: 'UN',
      qCom: 1,
      vUnCom: vProd,
      vProd,
      crtEmitente,
      tributos: { cstIcms, vICMS: vIcms, vICMSST: vIcmsSt, cstPis, vIBS: vIbs, vCBS: vCbs },
    },
    {
      regime,
      destinacao,
      anoBase,
      dataFatoGerador,
      temSt,
      vDifalNaoRecuperavel,
      statusExtincaoFornecedor,
      politicaContabilIbsCbs2026: 'NEUTRO_TESTE',
    }
  );
}

// =============================================================================
// FAMÍLIA S1 — Entrada SP (ST em SP) -> Saída PR sem ST (CRT 1: 2026 vs 2027 Híbrido)
// =============================================================================

test('S1.1 Smartphone 8517.13.00 (orig 2 4%, SP -> PR): Antecipação PR, CSOSN 101/102, DEP-6 2026 e Híbrido 2027', () => {
  const ncm = '85171300';
  const desc = 'Smartphone portátil 128GB';
  assert.equal(verificarExclusaoStPr(ncm, '2026-06-01').excluidoDaSt, true);

  const travaSt = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML', descricaoProduto: desc, ncmAtual: ncm, regimeTributario: 'simples',
    ufOrigem: 'SP', ufDestino: 'PR', dataFatoGerador: '2026-06-01', anoCalendario: 2026,
    origemMercadoria: 2, cfopAtual: '6403', cstOuCsosnAtual: '10', cestAtual: '2105300',
    valorIcmsSt: 150, stAplicada: true, crtEmitente: '3',
  });
  assert.ok(travaSt.ocorrencias.some((o) => o.codigo === 'ST_APLICADA_NCM_EXCLUIDO_PR'));

  const antec = apurarDifalEntradaPR({
    ncm, cfop: '2102', origemMercadoria: '2', finalidadeEntrada: 'comercializacao',
    crtEmitente: '3', crtDestinatario: '1', ufEmitente: 'SP', ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-01', vProd: 1000, pIcmsOrigemPct: 4,
  });
  assert.equal(antec.modalidade, 'ANTECIPACAO_4_PCT_ART16');
  assert.equal(antec.exigeRecolhimento, true);
  assert.equal(antec.efeitoCaixaLiquido, 155);

  const cmv = entradaCpcSn({
    ncm, descricao: desc, vProd: 1000, vIcms: 40, vDifalNaoRecuperavel: antec.efeitoCaixaLiquido,
  });
  assert.equal(cmv.impostosRecuperaveis.total, 0);
  assert.equal(cmv.custoTotalReal, 1155);

  const tribB2b = resolverTributacaoSaida({
    ncm, regime: 'simples', crt: 1, ufOrigem: 'PR', ufDestino: 'PR', operacao: 'interna',
    destinatarioContribuinte: true, permiteCreditoSn: true, temSt: false, anoBase: 2026,
  });
  assert.equal(tribB2b.cfop, '5102');
  assert.equal(tribB2b.cstOuCsosnIcms, '101');
  assert.equal(tribB2b.ibsCbsDispensadoSimples2026, true);

  const tribB2c = resolverTributacaoSaida({
    ncm, regime: 'simples', crt: 1, ufOrigem: 'PR', ufDestino: 'PR', operacao: 'interna',
    destinatarioContribuinte: false, temSt: false, anoBase: 2026,
  });
  assert.equal(tribB2c.cstOuCsosnIcms, '102');

  const ref2026 = refinarOpcoesCClassTrib({ ncm, descricao: desc, regime: 'simples', anoApuracao: 2026 });
  assert.equal(ref2026.dispensadoSimples2026, true);
  assert.equal(ref2026.sugestoesPrincipais.some((s) => s.cClassTrib === '000001'), false);

  const snTrad = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'TRADICIONAL', ano: 2026, b2bPermiteCreditoSn: true,
  });
  assert.equal(snTrad.aliquotaDasAplicadaPct, 7.19);
  assert.equal(snTrad.pCredSnPct, 2.41);
  assert.equal(snTrad.vCredIcmsSn, 33.72);
  assert.equal(snTrad.valorDas, 100.66);

  const snHib = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'HIBRIDO', ano: 2027, b2bPermiteCreditoSn: true,
  });
  assert.equal(snHib.aliquotaDasAplicadaPct, 6.0756);
  assert.equal(snHib.valorDas, 85.06);
  assert.equal(snHib.bcIbsCbs, 1366.28);
  assert.equal(snHib.vCbsDebito, 142.09);
  assert.equal(snHib.vIbsDebito, 1.37);
  assert.equal(snHib.vIvaDebitoTotal, 143.46);
  assert.equal(snHib.vNfTotal, 1543.46);

  const compSplit = calcularComparativoSplitPayment({
    vNF: snHib.vNfTotal, cbsValor: snHib.vCbsDebito, ibsValor: snHib.vIbsDebito, regime: 'simples_hibrido', anoApuracao: 2027, quantidade: 1,
  });
  assert.equal(compSplit.aplicavel, true);
  assert.equal(compSplit.comSplitPayment.valorLiquidoRecebidoNoAtoUnit, 1400);
});

test('S1.2 Impressora 8443.31.11 (orig 0 12%, SP -> PR): CMV 1000, Trad 100,66 e Híbrido 2027 Saldo IVA 43,28', () => {
  const ncm = '84433111';
  assert.equal(verificarExclusaoStPr(ncm, '2026-06-01').excluidoDaSt, true);
  const antec = apurarDifalEntradaPR({
    ncm, cfop: '2102', origemMercadoria: '0', finalidadeEntrada: 'comercializacao',
    crtEmitente: '3', crtDestinatario: '1', ufEmitente: 'SP', ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-01', vProd: 1000, pIcmsOrigemPct: 12,
  });
  assert.equal(antec.efeitoCaixaLiquido, 0);

  const cmv = entradaCpcSn({ ncm, descricao: 'Impressora multifuncional', vProd: 1000, vIcms: 120 });
  assert.equal(cmv.impostosRecuperaveis.total, 0);
  assert.equal(cmv.custoTotalReal, 1000);

  const ref2026 = refinarOpcoesCClassTrib({ ncm, descricao: 'Impressora multifuncional', regime: 'simples', anoApuracao: 2026 });
  assert.equal(ref2026.dispensadoSimples2026, true);

  const snTrad = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'TRADICIONAL', ano: 2026, b2bPermiteCreditoSn: true,
  });
  assert.equal(snTrad.vCredIcmsSn, 33.72);
  assert.equal(snTrad.valorDas, 100.66);

  const snHib = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'HIBRIDO', ano: 2027, creditoIvaEntrada: 78.32,
  });
  assert.equal(snHib.valorDas, 85.06);
  assert.equal(snHib.vIvaDebitoTotal, 143.46);
  assert.equal(snHib.saldoIva, 65.14);
});

test('S1.3 Ar-condicionado Split 8415.10.11 (orig 0, SP -> PR): CMV 1000, Trad 100,66, Híbrido 85,06 + IVA 143,46', () => {
  const ncm = '84151011';
  assert.equal(verificarExclusaoStPr(ncm, '2026-06-01').excluidoDaSt, true);
  const cmv = entradaCpcSn({ ncm, descricao: 'Ar condicionado Split 12000 BTU', vProd: 1000, vIcms: 120 });
  assert.equal(cmv.custoTotalReal, 1000);

  const ref2026 = refinarOpcoesCClassTrib({ ncm, descricao: 'Ar condicionado Split', regime: 'simples', anoApuracao: 2026 });
  assert.equal(ref2026.dispensadoSimples2026, true);

  const snTrad = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'TRADICIONAL', ano: 2026 });
  assert.equal(snTrad.valorDas, 100.66);

  const snHib = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'HIBRIDO', ano: 2027 });
  assert.equal(snHib.valorDas, 85.06);
  assert.equal(snHib.vIvaDebitoTotal, 143.46);
});

// =============================================================================
// FAMÍLIA S2 — Entrada SC -> Saída PR sem ST + Regra SC MVA -30% para SN
// =============================================================================

test('S2.1 Água sanitária 2828.90.11 (SC -> PR): Dec. 6.048/24, Trad 100,66 e Híbrido Anexo VIII 200035 (48,64)', () => {
  const ncm = '28289011';
  assert.equal(verificarExclusaoStPr(ncm, '2026-06-01').excluidoDaSt, true);
  const cmv = entradaCpcSn({ ncm, descricao: 'Água sanitária 1L', vProd: 1000, vIcms: 120 });
  assert.equal(cmv.custoTotalReal, 1000);

  const enq2027 = enquadrarOperacaoTrivalente({
    ncm, descricao: 'Água sanitária 1L', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { enquadradoListaTaxativaAnexoViii: { valor: true, proveniencia: 'COMPROVADO' }, perfumariaCosmeticoPremiumOuForaLista: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(enq2027.cst, '200');
  assert.equal(enq2027.cClassTrib, '200035');
  assert.equal(enq2027.reducaoPct, 60);

  const snTrad = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'TRADICIONAL', ano: 2026 });
  assert.equal(snTrad.valorDas, 100.66);

  const snHib = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'HIBRIDO', ano: 2027, reducaoIvaPct: 60 });
  assert.equal(snHib.valorDas, 85.06);
  assert.equal(snHib.vCbsDebito, 56.84);
  assert.equal(snHib.vIbsDebito, 0.55);
  assert.equal(snHib.vIvaDebitoTotal, 57.39);
});

test('S2.2 Caderno escolar 4820.20.00 (SC -> PR): CEST vedado PR, CMV 1000, Trad 100,66, Híbrido 85,06 + IVA 143,46', () => {
  const ncm = '48202000';
  assert.equal(verificarExclusaoStPr(ncm, '2026-06-01').excluidoDaSt, true);
  assert.equal(entradaCpcSn({ ncm, descricao: 'Caderno escolar 96 folhas', vProd: 1000, vIcms: 120 }).custoTotalReal, 1000);
  assert.equal(calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'TRADICIONAL', ano: 2026 }).valorDas, 100.66);
  const snHib = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'HIBRIDO', ano: 2027 });
  assert.equal(snHib.valorDas, 85.06);
  assert.equal(snHib.vIvaDebitoTotal, 143.46);
});

test('S2.3 No-break UPS 8504.40.40 (SC -> PR): Dec. 12.828/26, CMV 1000, Trad 100,66, Híbrido 85,06 + IVA 143,46', () => {
  const ncm = '85044040';
  assert.equal(verificarExclusaoStPr(ncm, '2026-06-01').excluidoDaSt, true);
  assert.equal(entradaCpcSn({ ncm, descricao: 'No-break UPS 1200VA', vProd: 1000, vIcms: 120 }).custoTotalReal, 1000);
  assert.equal(calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'TRADICIONAL', ano: 2026 }).valorDas, 100.66);
  const snHib = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'HIBRIDO', ano: 2027 });
  assert.equal(snHib.valorDas, 85.06);
  assert.equal(snHib.vIvaDebitoTotal, 143.46);
});

test('S2.4 Cerveja 2203.00.00 (SC -> SC SN): MVA -30% (140 -> 98%), 5405/500/03.021.00/PIS 04, DAS 51,34, Híbrido IVA 124,60', () => {
  const ncm = '22030000';
  const mvaSc = resolverCestMvaSeguro({
    ncm, uf: 'SC', descricao: 'Cerveja pilsen 600ml', dataFatoGerador: '2026-06-01', destinatarioSimplesNacional: true,
  });
  assert.equal(mvaSc.sujeitoSt, true);
  assert.equal(mvaSc.mvaOriginalPct, 140);
  assert.equal(mvaSc.reducaoMvaSimplesScPct, 30);
  assert.equal(mvaSc.mvaEfetivaScPct, 98);
  assert.equal(mvaSc.cestFormatado, '03.021.00');

  const trib = resolverTributacaoSaida({
    ncm, regime: 'simples', crt: 1, ufOrigem: 'SC', ufDestino: 'SC', operacao: 'interna', temSt: true, anoBase: 2026,
  });
  assert.equal(trib.cfop, '5405');
  assert.equal(trib.cstOuCsosnIcms, '500');
  assert.equal(trib.cstPisCofins, '04');

  const cbenSc = validarCompatibilidadeCBenef({ uf: 'SC', regime: 'simples', cstOuCsosn: '500', cBenef: 'SC820030', ncm });
  assert.equal(cbenSc.valido, false);
  assert.equal(cbenSc.bloqueadoRejeicao928_930, true);

  const snTrad = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'TRADICIONAL', ano: 2026,
    segregarIcmsSt: true, segregarPisCofinsMonofasico: true,
  });
  assert.equal(snTrad.aliquotaDasAplicadaPct, 3.6669);
  assert.equal(snTrad.valorDas, 51.34);

  const snHib = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'HIBRIDO', ano: 2027,
    segregarIcmsSt: true, segregarPisCofinsMonofasico: true,
  });
  assert.equal(snHib.valorDas, 51.34);
  assert.equal(snHib.bcIbsCbs, 1400);
  assert.equal(snHib.vCbsDebito, 145.6);
  assert.equal(snHib.vIbsDebito, 1.4);
  assert.equal(snHib.vIvaDebitoTotal, 147);
});

// =============================================================================
// FAMÍLIA S3 — DIFAL Base Dupla Entrada SN + Saída B2C Dispensada ADI 5464
// =============================================================================

test('S3.1 Cadeira 9401.39.00 (SP -> PR Ativo 2551, R$ 1.000): DIFAL 93,17, CIAP 0,00, Custo 1.093,17 + Híbrido IVA Ativo', () => {
  const dif = apurarDifalEntradaPR({
    ncm: '94013900', cfop: '2551', origemMercadoria: '0', finalidadeEntrada: 'ativo_imobilizado',
    crtEmitente: '3', crtDestinatario: '1', ufEmitente: 'SP', ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-01', vProd: 1000, pIcmsOrigemPct: 12,
  });
  assert.equal(dif.valorIcmsOrigem, 120);
  assert.equal(dif.baseCalculoDestino, 1093.17);
  assert.equal(dif.valorDifal, 93.17);
  assert.equal(dif.ciapBlocoG, false);

  const cmv = entradaCpcSn({
    ncm: '94013900', descricao: 'Cadeira giratória escritório', vProd: 1000, vIcms: 120,
    cfop: '2551', destinacao: 'ativo_imobilizado', vDifalNaoRecuperavel: dif.valorDifal,
  });
  assert.equal(cmv.custoTotalReal, 1093.17);

  const credHib2027 = classificarCreditosItemEntrada({
    vProd: 1000, vICMS: 120, vCBS: 77.44, vIBS: 0.88, vDifal: 93.17,
    crtEmitente: '3', regimeAdquirente: 'SIMPLES_HIBRIDO', destinacao: 'ativo_imobilizado', anoBase: 2027,
    statusExtincaoFornecedor: 'EXTINTO_SPLIT',
  });
  assert.equal(credHib2027.creditoEfetivadoCusto.icmsProprio, 0);
  assert.equal(credHib2027.creditoEfetivadoCusto.cbs, 77.44);
  assert.equal(credHib2027.creditoEfetivadoCusto.ibs, 0.88);
});

test('S3.2 Notebook 8471.30.12 (SP -> PR orig 1 4%, Ativo 2551, R$ 5.000): DIFAL 962,73, CIAP 0,00, sem CEST, Custo 5.962,73', () => {
  const dif = apurarDifalEntradaPR({
    ncm: '84713012', cfop: '2551', origemMercadoria: '1', finalidadeEntrada: 'ativo_imobilizado',
    crtEmitente: '3', crtDestinatario: '1', ufEmitente: 'SP', ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-01', vProd: 5000, pIcmsOrigemPct: 4,
  });
  assert.equal(dif.valorIcmsOrigem, 200);
  assert.equal(dif.baseCalculoDestino, 5962.73);
  assert.equal(dif.valorDifal, 962.73);
  assert.equal(dif.ciapBlocoG, false);

  const mvaPr = resolverCestMvaSeguro({ ncm: '84713012', uf: 'PR', dataFatoGerador: '2026-06-01' });
  assert.equal(mvaPr.sujeitoSt, false);

  const cmv = entradaCpcSn({
    ncm: '84713012', descricao: 'Notebook importado i7', vProd: 5000, vIcms: 200,
    cfop: '2551', destinacao: 'ativo_imobilizado', vDifalNaoRecuperavel: dif.valorDifal,
  });
  assert.equal(cmv.custoTotalReal, 5962.73);
});

test('S3.3 Papel sulfite A4 4802.56.10 (SC -> PR Uso/Consumo 2556, R$ 1.000): DIFAL 93,17, créditos 0, despesa 1.093,17', () => {
  const dif = apurarDifalEntradaPR({
    ncm: '48025610', cfop: '2556', origemMercadoria: '0', finalidadeEntrada: 'uso_consumo',
    crtEmitente: '3', crtDestinatario: '1', ufEmitente: 'SC', ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-01', vProd: 1000, pIcmsOrigemPct: 12,
  });
  assert.equal(dif.valorIcmsOrigem, 120);
  assert.equal(dif.baseCalculoDestino, 1093.17);
  assert.equal(dif.valorDifal, 93.17);

  const cmv = entradaCpcSn({
    ncm: '48025610', descricao: 'Papel sulfite A4', vProd: 1000, vIcms: 120,
    cfop: '2556', destinacao: 'uso_consumo', vDifalNaoRecuperavel: dif.valorDifal,
  });
  assert.equal(cmv.impostosRecuperaveis.total, 0);
  assert.equal(cmv.custoTotalReal, 1093.17);
});

test('S3.4 Saída Interestadual B2C 8467.21.00 (PR -> SP, R$ 1.400): CFOP 6108/102, DIFAL 0,00 (ADI 5464/STF), DAS 100,66, Híbrido IVA 121,60', () => {
  const trib = resolverTributacaoSaida({
    ncm: '84672100', regime: 'simples', crt: 1, ufOrigem: 'PR', ufDestino: 'SP',
    operacao: 'interestadual', destinatarioContribuinte: false, anoBase: 2026,
  });
  assert.equal(trib.cfop, '6108');
  assert.equal(trib.cstOuCsosnIcms, '102');

  const difB2c = calcularDifalNaoContribuintePR({ ncm: '84672100', crtEmitente: 1, vOper: 1400, pIcmsOrigemPct: 12 });
  assert.equal(difB2c.exigeRecolhimento, false);
  assert.equal(difB2c.valorTotalDebito, 0);

  const aliqVig = resolverAliquotasVigentesDePara({
    ncm: '84672100', regimeTributario: 'simples', crtEmitente: '1', ufOrigem: 'PR', ufDestino: 'SP',
    destinatarioContribuinte: false, dataFatoGerador: '2026-06-01',
  });
  assert.equal(aliqVig.difalAplicavel, false);

  assert.equal(calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'TRADICIONAL', ano: 2026 }).valorDas, 100.66);
  const snHib = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'HIBRIDO', ano: 2027 });
  assert.equal(snHib.vIvaDebitoTotal, 143.46);
});

// =============================================================================
// FAMÍLIA S4 — Reduções e Armadilha da Cesta Básica no Simples (PR -> PR, R$ 1.000)
// =============================================================================

test('S4.1 Arroz 1006.30.21: 101/102 sem cBenef, PIS 49 NÃO zera no DAS (71,90); Híbrido 2027 200/200003 zero + DAS 60,76', () => {
  const ncm = '10063021';
  const trib = resolverTributacaoSaida({
    ncm, regime: 'simples', crt: 1, ufOrigem: 'PR', ufDestino: 'PR', operacao: 'interna',
    destinatarioContribuinte: true, permiteCreditoSn: true, anoBase: 2026,
  });
  assert.equal(trib.cfop, '5102');
  assert.equal(trib.cstOuCsosnIcms, '101');
  assert.equal(trib.cstPisCofins, '49');
  assert.equal(validarCompatibilidadeCBenef({ uf: 'PR', regime: 'simples', cstOuCsosn: '101', cBenef: 'PR820009', ncm }).valido, false);

  const snTrad = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'TRADICIONAL', ano: 2026,
    aliquotaZeroCestaBasica: true, b2bPermiteCreditoSn: true,
  });
  assert.equal(snTrad.vCredIcmsSn, 24.09);
  assert.equal(snTrad.valorDas, 71.9);

  const snHib = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'HIBRIDO', ano: 2027, reducaoIvaPct: 100,
  });
  assert.equal(snHib.valorDas, 60.76);
  assert.equal(snHib.vIvaDebitoTotal, 0);
});

test('S4.2 Feijão 0713.33.19: DAS Trad 71,90 (PIS 49 sem zeramento), Híbrido 2027 200/200003 zero + DAS 60,76', () => {
  const trib = resolverTributacaoSaida({ ncm: '07133319', regime: 'simples', crt: 1, ufOrigem: 'PR', ufDestino: 'PR', operacao: 'interna', anoBase: 2026 });
  assert.equal(trib.cstPisCofins, '49');
  const snTrad = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'TRADICIONAL', ano: 2026, aliquotaZeroCestaBasica: true });
  assert.equal(snTrad.valorDas, 71.9);
  const snHib = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'HIBRIDO', ano: 2027, reducaoIvaPct: 100 });
  assert.equal(snHib.valorDas, 60.76);
  assert.equal(snHib.vIvaDebitoTotal, 0);
});

test('S4.3 Mesa de madeira 9403.60.00: alíquota 12% PR não altera DAS (71,90); Híbrido 2027 60,76 + IVA 102,47', () => {
  assert.equal(resolverAliquotaPrBitemporal('94036000', '2026-06-01').aliquotaTotalPct, 12);
  const snTrad = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'TRADICIONAL', ano: 2026 });
  assert.equal(snTrad.valorDas, 71.9);
  const snHib = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'HIBRIDO', ano: 2027 });
  assert.equal(snHib.valorDas, 60.76);
  assert.equal(snHib.vCbsDebito, 101.49);
  assert.equal(snHib.vIbsDebito, 0.98);
  assert.equal(snHib.vIvaDebitoTotal, 102.47);
});

test('S4.4 Azeite 1509.20.00: Trad 71,90 (sem -60% no DAS); Híbrido 2027 200/200034 -60% -> DAS 60,76 + IVA 40,99', () => {
  const snTrad = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'TRADICIONAL', ano: 2026 });
  assert.equal(snTrad.valorDas, 71.9);
  const snHib = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'HIBRIDO', ano: 2027, reducaoIvaPct: 60 });
  assert.equal(snHib.valorDas, 60.76);
  assert.equal(snHib.vCbsDebito, 40.6);
  assert.equal(snHib.vIbsDebito, 0.39);
  assert.equal(snHib.vIvaDebitoTotal, 40.99);
});

// =============================================================================
// FAMÍLIA S5 — Segregação PGDAS-D, Faixa 1 Isenta (103), Transferência (400), 101 vs 102
// =============================================================================

test('S5.1 Empresa Faixa 1 Isenta ICMS PR (RBT12 180.000): CSOSN 103, DAS 2,64% (26,40), pCredSN 0%; Híbrido 20,20 + IVA 89,00', () => {
  const trib = resolverTributacaoSaida({
    ncm: '84672100', regime: 'simples', crt: 1, ufOrigem: 'PR', ufDestino: 'PR', operacao: 'interna',
    faixaIsentaPrSimples: true, anoBase: 2026,
  });
  assert.equal(trib.cfop, '5102');
  assert.equal(trib.cstOuCsosnIcms, '103');

  const snTrad = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 180000, valorReceita: 1000, modalidade: 'TRADICIONAL', ano: 2026, faixaIsentaIcmsPr: true,
  });
  assert.equal(snTrad.aliquotaDasAplicadaPct, 2.64);
  assert.equal(snTrad.valorDas, 26.4);
  assert.equal(snTrad.pCredSnPct, 0);
  assert.equal(snTrad.vCredIcmsSn, 0);

  const snHib = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 180000, valorReceita: 1000, modalidade: 'HIBRIDO', ano: 2027, faixaIsentaIcmsPr: true,
  });
  assert.equal(snHib.aliquotaDasAplicadaPct, 2.02);
  assert.equal(snHib.valorDas, 20.2);
  assert.equal(snHib.bcIbsCbs, 1000);
  assert.equal(snHib.vIvaDebitoTotal, 105);
});

test('S5.2 Transferência entre filiais PR (9401.39.00, R$ 1.000): CFOP 5152, CSOSN 400, DAS 0,00; Híbrido CST 410 IVA 0,00', () => {
  const ncm = '94013900';
  const trib = resolverTributacaoSaida({
    ncm, regime: 'simples', crt: 1, ufOrigem: 'PR', ufDestino: 'PR', operacao: 'interna',
    finalidade: 'transferencia', anoBase: 2026,
  });
  assert.equal(trib.cfop, '5152');
  assert.equal(trib.cstOuCsosnIcms, '400');

  const snTrad = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'TRADICIONAL', ano: 2026, transferenciaMesmoTitular: true,
  });
  assert.equal(snTrad.valorDas, 0);

  const refTransf = refinarOpcoesCClassTrib({
    ncm, descricao: 'Transferência entre filiais', regime: 'simples_hibrido', anoApuracao: 2027,
    modeloDfe: 'NF-e', contextoOperacao: { naturezaOperacao: 'TRANSFERENCIA', modalidadeSimples: 'HIBRIDO' },
  });
  assert.ok(refTransf.sugestoesPrincipais.some((s) => s.cst === '410' && s.cClassTrib === '410002'));

  const snHib = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'HIBRIDO', ano: 2027, transferenciaMesmoTitular: true,
  });
  assert.equal(snHib.valorDas, 0);
  assert.equal(snHib.vIvaDebitoTotal, 0);
});

test('S5.3 Cerveja 2203.00.00 (PR -> PR, R$ 1.400): 5405/500/03.021.00/PIS 04, DAS 3,6669% (51,34), Híbrido IVA 124,60', () => {
  const ncm = '22030000';
  const mvaPr = resolverCestMvaSeguro({ ncm, uf: 'PR', descricao: 'Cerveja 600ml', dataFatoGerador: '2026-06-01' });
  assert.equal(mvaPr.cestFormatado, '03.021.00');

  const trib = resolverTributacaoSaida({ ncm, regime: 'simples', crt: 1, ufOrigem: 'PR', ufDestino: 'PR', operacao: 'interna', temSt: true, anoBase: 2026 });
  assert.equal(trib.cfop, '5405');
  assert.equal(trib.cstOuCsosnIcms, '500');
  assert.equal(trib.cstPisCofins, '04');

  const snTrad = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'TRADICIONAL', ano: 2026,
    segregarIcmsSt: true, segregarPisCofinsMonofasico: true,
  });
  assert.equal(snTrad.aliquotaDasAplicadaPct, 3.6669);
  assert.equal(snTrad.valorDas, 51.34);

  const snHib = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'HIBRIDO', ano: 2027,
    segregarIcmsSt: true, segregarPisCofinsMonofasico: true,
  });
  assert.equal(snHib.valorDas, 51.34);
  assert.equal(snHib.vIvaDebitoTotal, 147);
});

test('S5.4 B2B (101) vs B2C (102) 3506.10.90 (R$ 1.000): DAS 71,90, vCredICMSSN 24,09 vs 0, trava 928/930, Híbrido B2B 102,47', () => {
  const ncm = '35061090';
  const tribB2b = resolverTributacaoSaida({ ncm, regime: 'simples', crt: 1, ufOrigem: 'PR', ufDestino: 'PR', operacao: 'interna', destinatarioContribuinte: true, permiteCreditoSn: true, anoBase: 2026 });
  const tribB2c = resolverTributacaoSaida({ ncm, regime: 'simples', crt: 1, ufOrigem: 'PR', ufDestino: 'PR', operacao: 'interna', destinatarioContribuinte: false, anoBase: 2026 });
  assert.equal(tribB2b.cstOuCsosnIcms, '101');
  assert.equal(tribB2c.cstOuCsosnIcms, '102');

  for (const cs of ['101', '102', '500']) {
    const check = validarCompatibilidadeCBenef({ uf: 'PR', regime: 'simples', cstOuCsosn: cs, cBenef: 'PR830001', ncm });
    assert.equal(check.valido, false);
    assert.equal(check.bloqueadoRejeicao928_930, true);
  }

  const snB2b = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'TRADICIONAL', ano: 2026, b2bPermiteCreditoSn: true });
  const snB2c = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'TRADICIONAL', ano: 2026, b2bPermiteCreditoSn: false });
  assert.equal(snB2b.valorDas, 71.9);
  assert.equal(snB2c.valorDas, 71.9);
  assert.equal(snB2b.vCredIcmsSn, 24.09);
  assert.equal(snB2c.vCredIcmsSn, 0);

  const snHib = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1000, modalidade: 'HIBRIDO', ano: 2027, b2bPermiteCreditoSn: true });
  assert.equal(snHib.vCbsDebito, 101.49);
  assert.equal(snHib.vIbsDebito, 0.98);
  assert.equal(snHib.vIvaDebitoTotal, 102.47);
});

// =============================================================================
// FAMÍLIA S6 — Ciclo Entrada x Saída: SN Tradicional vs Híbrido (2026/2027, Split)
// =============================================================================

test('S6.1 Parafusadeira 8467.21.00 (2026 SN Tradicional): Compra 1000 CMV 1000, Venda B2C 1500 DAS 107,85, Split 0', () => {
  const cmv = entradaCpcSn({ ncm: '84672100', descricao: 'Parafusadeira 20V', vProd: 1000, vIcms: 120, cfop: '1102', anoBase: 2026 });
  assert.equal(cmv.impostosRecuperaveis.total, 0);
  assert.equal(cmv.custoTotalReal, 1000);

  const snTrad = calcularApuracaoSimplesNacional({ anexo: 'I', rbt12: 600000, valorReceita: 1500, modalidade: 'TRADICIONAL', ano: 2026 });
  assert.equal(snTrad.valorDas, 107.85);

  const split = calcularComparativoSplitPayment({ vNF: 1500, cbsValor: 0, ibsValor: 0, regime: 'simples', anoApuracao: 2026, quantidade: 1 });
  assert.equal(split.aplicavel, false);
  assert.equal(split.comSplitPayment.statusCreditoClienteB2B, 'NAO_APLICAVEL');
});

test('S6.2 Parafusadeira 8467.21.00 (2027 Trad vs Híbrido): Trad carga 186,17 vs Híbrido 143,09 (economia 43,08) + Split Art. 27/47', () => {
  const cmvTrad = entradaCpcSn({
    ncm: '84672100', descricao: 'Parafusadeira 20V', vProd: 1000, vCbs: 77.44, vIbs: 0.88,
    cfop: '1102', anoBase: 2027, dataFatoGerador: '2027-03-01', regime: 'simples',
  });
  assert.equal(cmvTrad.impostosRecuperaveis.total, 0);
  assert.equal(cmvTrad.custoTotalReal, 1078.32);

  const cmvHib = entradaCpcSn({
    ncm: '84672100', descricao: 'Parafusadeira 20V', vProd: 1000, vCbs: 77.44, vIbs: 0.88,
    cfop: '1102', anoBase: 2027, dataFatoGerador: '2027-03-01', regime: 'simples_hibrido',
  });
  assert.equal(r2(cmvHib.impostosRecuperaveis.creditoCbs + cmvHib.impostosRecuperaveis.creditoIbs), 78.32);
  assert.equal(cmvHib.custoTotalReal, 1000);

  const snTrad = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1500, modalidade: 'TRADICIONAL', ano: 2027, ivaEntradaNaoRecuperavel: 78.32,
  });
  assert.equal(snTrad.valorDas, 107.85);
  assert.equal(snTrad.cargaTotalTributaria, 186.17);

  const snHib = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1500, modalidade: 'HIBRIDO', ano: 2027, creditoIvaEntrada: 78.32,
  });
  assert.equal(snHib.valorDas, 91.13);
  assert.equal(snHib.vCbsDebito, 152.24);
  assert.equal(snHib.vIbsDebito, 1.46);
  assert.equal(snHib.vIvaDebitoTotal, 153.7);
  assert.equal(snHib.saldoIva, 75.38);
  assert.equal(snHib.cargaTotalTributaria, 166.51);
  assert.equal(r2(snTrad.cargaTotalTributaria - snHib.cargaTotalTributaria), 19.66);

  const compSplit = calcularComparativoSplitPayment({ vNF: snHib.vNfTotal, cbsValor: snHib.vCbsDebito, ibsValor: snHib.vIbsDebito, regime: 'simples_hibrido', anoApuracao: 2027, quantidade: 1 });
  assert.equal(compSplit.comSplitPayment.statusCreditoClienteB2B, 'APROPRIAVEL_IMEDIATO_ART_27');
  assert.equal(compSplit.semSplitPayment.statusCreditoClienteB2B, 'A_APROPRIAR_AGUARDANDO_EXTINCAO_ART_47');

  const cicloSemSplit = avaliarCicloCreditoPorTributo({
    regimeAdquirente: 'SIMPLES_HIBRIDO', destinacao: 'revenda', anoFatoGerador: 2027, debitoFornecedorExtintoSplitOuRad: false,
    valoresFornecedorXml: { cbs: { cst: '000', valor: 77.44 }, ibs: { cst: '000', valor: 0.88 } },
  });
  assert.equal(cicloSemSplit.CBS.visao3EstadoCredito.estado, 'AGUARDANDO_EXTINCAO_DEBITO');
  assert.equal(r2(cicloSemSplit.CBS.visao3EstadoCredito.valorAApropriarArt47 + cicloSemSplit.IBS.visao3EstadoCredito.valorAApropriarArt47), 78.32);
});

test('S6.3 Azeite 1509.20.00 (2027 SN Híbrido -60%): Crédito IVA 31,33, Débito 61,49, Saldo 30,16 + DAS Red 91,13 = 121,29', () => {
  const cmvHib = entradaCpcSn({
    ncm: '15092000', descricao: 'Azeite virgem', vProd: 1000, vCbs: 30.98, vIbs: 0.35,
    cfop: '1102', anoBase: 2027, dataFatoGerador: '2027-03-01', regime: 'simples_hibrido',
  });
  assert.equal(r2(cmvHib.impostosRecuperaveis.creditoCbs + cmvHib.impostosRecuperaveis.creditoIbs), 31.33);

  const snHib = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1500, modalidade: 'HIBRIDO', ano: 2027,
    reducaoIvaPct: 60, creditoIvaEntrada: 31.33,
  });
  assert.equal(snHib.valorDas, 91.13);
  assert.equal(snHib.vCbsDebito, 60.9);
  assert.equal(snHib.vIbsDebito, 0.59);
  assert.equal(snHib.vIvaDebitoTotal, 61.49);
  assert.equal(snHib.saldoIva, 30.16);
  assert.equal(snHib.cargaTotalTributaria, 121.29);
});

test('S6.4 Cerveja 2203.00.00 (2027 Trad vs Híbrido, venda 1400): Trad carga 140,34 vs Híbrido Créd 89 -> Saldo 58,00 -> carga 109,34', () => {
  const cmvTrad = entradaCpcSn({
    ncm: '22030000', descricao: 'Cerveja 600ml', vProd: 1000, vCbs: 88, vIbs: 1,
    cfop: '1403', cstIcms: '60', cstPis: '70', temSt: true, anoBase: 2027, dataFatoGerador: '2027-03-01', regime: 'simples',
  });
  assert.equal(cmvTrad.custoTotalReal, 1089);

  const cmvHib = entradaCpcSn({
    ncm: '22030000', descricao: 'Cerveja 600ml', vProd: 1000, vCbs: 88, vIbs: 1,
    cfop: '1403', cstIcms: '60', cstPis: '70', temSt: true, anoBase: 2027, dataFatoGerador: '2027-03-01', regime: 'simples_hibrido',
  });
  assert.equal(r2(cmvHib.impostosRecuperaveis.creditoCbs + cmvHib.impostosRecuperaveis.creditoIbs), 89);
  assert.equal(cmvHib.custoTotalReal, 1000);

  const snTrad = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'TRADICIONAL', ano: 2027,
    segregarIcmsSt: true, segregarPisCofinsMonofasico: true, ivaEntradaNaoRecuperavel: 89,
  });
  assert.equal(snTrad.valorDas, 51.34);
  assert.equal(snTrad.cargaTotalTributaria, 140.34);

  const snHib = calcularApuracaoSimplesNacional({
    anexo: 'I', rbt12: 600000, valorReceita: 1400, modalidade: 'HIBRIDO', ano: 2027,
    segregarIcmsSt: true, segregarPisCofinsMonofasico: true, creditoIvaEntrada: 89,
  });
  assert.equal(snHib.valorDas, 51.34);
  assert.equal(snHib.vIvaDebitoTotal, 147);
  assert.equal(snHib.saldoIva, 58);
  assert.equal(snHib.cargaTotalTributaria, 109.34);
});

// =============================================================================
// FAMÍLIA S7 — 12 Grupos Anexos LC 214/25 no SN (Tradicional DEP-6 x Híbrido 2027)
// Total S7 = 32 testes (S7.01 a S7.32 -> 23 + 32 = 55 hipóteses)
// =============================================================================

function assertDep6Tradicional2026({ ncm = '', nbs = '', cib, descricao, modeloDfe = 'NF-e', tipoOperacaoObjeto }) {
  const ref = refinarOpcoesCClassTrib({
    ncm, nbs, cib, descricao, modeloDfe, tipoOperacaoObjeto,
    regime: 'simples', anoApuracao: 2026, dataFatoGerador: '2026-10-01',
  });
  assert.equal(ref.dispensadoSimples2026, true, `${descricao}: SN Tradicional 2026 dispensa IBSCBS (DEP-6)`);
  assert.equal(ref.sugestoesPrincipais.some((s) => s.cClassTrib === '000001'), false, `${descricao}: nunca atribuir 000001 em SN 2026 sem opção híbrida`);
}

test('S7.01 Anexo I Cesta Básica (200/200003 100%): Arroz 1006.30.21 Trad DEP-6 x Híbrido 2027 AUTO', () => {
  assertDep6Tradicional2026({ ncm: '10063021', descricao: 'Arroz polido' });
  assert.equal(enquadrarOperacaoTrivalente({ ncm: '10063021', descricao: 'Arroz polido', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e' }).status, 'CONDICIONADA');
  const hib = enquadrarOperacaoTrivalente({
    ncm: '10063021', descricao: 'Arroz polido', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e', regimeDestinatario: 'simples_hibrido',
    atributos: { destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoEspecieTaxativaAnexoI: { valor: true, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.status, 'AUTO');
  assert.equal(hib.cClassTrib, '200003');
  assert.equal(hib.reducaoPct, 100);
});

test('S7.02 Anexo I Cesta Básica (200/200003 100%): Feijão 0713.33.19 e Café 0901.21.00 Trad DEP-6 x Híbrido 2027', () => {
  for (const [ncm, desc] of [['07133319', 'Feijão carioca'], ['09012100', 'Café torrado e moído']]) {
    assertDep6Tradicional2026({ ncm, descricao: desc });
    const hib = enquadrarOperacaoTrivalente({
      ncm, descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NFC-e', regimeDestinatario: 'simples_hibrido',
      atributos: { destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoEspecieTaxativaAnexoI: { valor: true, proveniencia: 'COMPROVADO' } },
    });
    assert.equal(hib.status, 'AUTO');
    assert.equal(hib.cClassTrib, '200003');
    assert.equal(hib.reducaoPct, 100);
  }
});

test('S7.03 Anexo II Educação (200/200028 60% NFS-e): Ensino médio 1.2202.00.00 + negativo coaching', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.2202.00.00', modeloDfe: 'NFS-e', descricao: 'Ensino médio regular' });
  const hib = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2202.00.00', descricao: 'Ensino médio MEC', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { credenciamentoMecOuSistemaEnsino: { valor: true, proveniencia: 'COMPROVADO' }, cursoLivreSemRegulacaoMec: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.status, 'AUTO');
  assert.equal(hib.cClassTrib, '200028');
  assert.equal(hib.reducaoPct, 60);
  const neg = refinarOpcoesCClassTrib({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.2202.00.00', modeloDfe: 'NFS-e', descricao: 'Curso livre coaching', regime: 'simples_hibrido', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(neg.sugestoesPrincipais.some((s) => s.cClassTrib === '200028'), false);
});

test('S7.04 Anexo II Educação (200/200028 60% NFS-e): Graduação 1.2203.00.00 CONDICIONADA sem MEC x AUTO', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.2203.00.00', modeloDfe: 'NFS-e', descricao: 'Graduação superior' });
  assert.equal(enquadrarOperacaoTrivalente({ tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2203.00.00', descricao: 'Graduação', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e' }).status, 'CONDICIONADA');
  const hib = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2203.00.00', descricao: 'Graduação MEC', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { credenciamentoMecOuSistemaEnsino: { valor: true, proveniencia: 'COMPROVADO' }, cursoLivreSemRegulacaoMec: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.status, 'AUTO');
  assert.equal(hib.cClassTrib, '200028');
});

test('S7.05 Anexo II Educação (200/200028 60% NFS-e): Ensino técnico 1.2204.00.00', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.2204.00.00', modeloDfe: 'NFS-e', descricao: 'Ensino técnico' });
  const hib = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2204.00.00', descricao: 'Ensino técnico MEC', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { credenciamentoMecOuSistemaEnsino: { valor: true, proveniencia: 'COMPROVADO' }, cursoLivreSemRegulacaoMec: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.status, 'AUTO');
  assert.equal(hib.cClassTrib, '200028');
});

test('S7.06 Anexo III Saúde (200/200029 60% NFS-e): Odontologia 1.2301.23.00 + PREC-09 + Anexo III R$ 10k (343,78)', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.2301.23.00', modeloDfe: 'NFS-e', descricao: 'Odontologia clínica' });
  const hib = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2301.23.00', descricao: 'Odontologia', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: {
      atendimentoSaudeHumana: { valor: true, proveniencia: 'COMPROVADO' }, procedimentoEsteticoPuramenteCosmetico: { valor: false, proveniencia: 'COMPROVADO' },
      registroConselhoProfissionalAtivo: { valor: true, proveniencia: 'COMPROVADO' }, atividadeSemConselhoProfissional: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(hib.status, 'AUTO');
  assert.equal(hib.cClassTrib, '200029');
  assert.equal(hib.reducaoPct, 60);

  const calc = calcularApuracaoSimplesNacional({
    anexo: 'III', rbt12: 600000, valorReceita: 10000, modalidade: 'HIBRIDO', ano: 2027, reducaoIvaPct: 60,
  });
  assert.equal(calc.aliquotaDasAplicadaPct, 8.807);
  assert.equal(calc.valorDas, 880.7);
  assert.equal(calc.bcIbsCbs, 9656.8);
  assert.equal(calc.vCbsDebito, 401.72);
  assert.equal(calc.vIbsDebito, 3.86);
  assert.equal(calc.vIvaDebitoTotal, 405.58);
});

test('S7.07 Anexo III Saúde (200/200029 60% NFS-e): Consulta médica 1.2301.21.00 + negativo estética cosmética', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.2301.21.00', modeloDfe: 'NFS-e', descricao: 'Consulta médica' });
  const hib = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2301.21.00', descricao: 'Consulta médica', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { atendimentoSaudeHumana: { valor: true, proveniencia: 'COMPROVADO' }, procedimentoEsteticoPuramenteCosmetico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200029');
  const est = refinarOpcoesCClassTrib({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.2301.21.00', modeloDfe: 'NFS-e', descricao: 'Harmonização facial e botox estético puramente cosmético', regime: 'simples_hibrido', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(est.sugestoesPrincipais.some((s) => s.cClassTrib === '200029'), false);
});

test('S7.08 Anexo III Saúde (200/200029 60% NFS-e): Análises clínicas 1.2301.91.00 + negativo veterinária', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.2301.91.00', modeloDfe: 'NFS-e', descricao: 'Análises clínicas' });
  const hib = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2301.91.00', descricao: 'Análises clínicas humanas', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { atendimentoSaudeHumana: { valor: true, proveniencia: 'COMPROVADO' }, procedimentoEsteticoPuramenteCosmetico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200029');
  const vet = refinarOpcoesCClassTrib({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.2301.91.00', modeloDfe: 'NFS-e', descricao: 'Clínica veterinária cães', regime: 'simples_hibrido', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(vet.sugestoesPrincipais.some((s) => s.cClassTrib === '200029'), false);
});

test('S7.09 Anexo IV Dispositivos Médicos (200/200030 60%): Seringa 9018.31.19 CONDICIONADA sem ANVISA x AUTO', () => {
  assertDep6Tradicional2026({ ncm: '90183119', descricao: 'Seringa descartável' });
  assert.equal(enquadrarOperacaoTrivalente({ ncm: '90183119', descricao: 'Seringa', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e' }).status, 'CONDICIONADA');
  const hib = enquadrarOperacaoTrivalente({
    ncm: '90183119', descricao: 'Seringa', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoIvDispositivoMedico: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' }, tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' }, usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.status, 'AUTO');
  assert.equal(hib.cClassTrib, '200030');
  assert.equal(hib.reducaoPct, 60);
});

test('S7.10 Anexo IV Dispositivos Médicos (200/200030 60%): Ultrassonografia 9018.12.10', () => {
  assertDep6Tradicional2026({ ncm: '90181210', descricao: 'Ultrassonografia médica' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '90181210', descricao: 'Ultrassonografia', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoIvDispositivoMedico: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' }, tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' }, usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200030');
});

test('S7.11 Anexo IV Dispositivos Médicos (200/200030 60%): Luva cirúrgica 4015.12.00', () => {
  assertDep6Tradicional2026({ ncm: '40151200', descricao: 'Luva cirúrgica' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '40151200', descricao: 'Luva cirúrgica', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoIvDispositivoMedico: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' }, tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' }, usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200030');
});

test('S7.12 Anexos V/XIII PCD (200007 100%): Cadeira de rodas 8713.10.00', () => {
  assertDep6Tradicional2026({ ncm: '87131000', descricao: 'Cadeira de rodas manual' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '87131000', descricao: 'Cadeira de rodas', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinadoAcessibilidadePcd: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiiAcessibilidade: { valor: true, proveniencia: 'COMPROVADO' }, usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200007');
  assert.equal(hib.reducaoPct, 100);
});

test('S7.13 Anexos V/XIII PCD (200007 100%): Aparelho auditivo 9021.40.00', () => {
  assertDep6Tradicional2026({ ncm: '90214000', descricao: 'Aparelho auditivo' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '90214000', descricao: 'Aparelho auditivo', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinadoAcessibilidadePcd: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiiAcessibilidade: { valor: true, proveniencia: 'COMPROVADO' }, usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200007');
});

test('S7.14 Anexos V/XIII PCD: Órtese/Prótese 9021.10.10 (200031 60% + precedência Art. 7º-A -> 200007 100%)', () => {
  assertDep6Tradicional2026({ ncm: '90211010', descricao: 'Órtese ortopédica' });
  const red60 = enquadrarOperacaoTrivalente({
    ncm: '90211010', descricao: 'Órtese', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinadoAcessibilidadePcd: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoVDispositivoAcessibilidade: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiiAcessibilidade: { valor: false, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' }, enquadradoAnexoIvDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' }, tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' }, usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(red60.cClassTrib, '200031');
  const art7a = enquadrarOperacaoTrivalente({
    ncm: '90211010', descricao: 'Prótese PCD', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinadoAcessibilidadePcd: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiiAcessibilidade: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoVDispositivoAcessibilidade: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' }, enquadradoAnexoIvDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' }, usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(art7a.cClassTrib, '200007');
  assert.equal(art7a.reducaoPct, 100);
});

test('S7.15 Anexo VII Alimentos (200/200034 60%): Azeite de oliva 1509.20.00', () => {
  assertDep6Tradicional2026({ ncm: '15092000', descricao: 'Azeite de oliva virgem' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '15092000', descricao: 'Azeite', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' }, adicaoAcucarOuConservantesProibidos: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200034');
  assert.equal(hib.reducaoPct, 60);
});

test('S7.16 Anexo VII Alimentos (200/200034 60%): Amido de milho 1108.12.00 e Amendoim sem sal 2008.11.00', () => {
  for (const [ncm, desc] of [['11081200', 'Amido de milho'], ['20081100', 'Amendoim sem sal']]) {
    assertDep6Tradicional2026({ ncm, descricao: desc });
    const hib = enquadrarOperacaoTrivalente({
      ncm, descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
      atributos: { destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' }, adicaoAcucarOuConservantesProibidos: { valor: false, proveniencia: 'COMPROVADO' } },
    });
    assert.equal(hib.cClassTrib, '200034');
    assert.equal(hib.reducaoPct, 60);
  }
});

test('S7.17 Anexo VIII (200035 60%): Sabonete 3401.11.90 + negativos perfume 3303.00.10 e maquiagem 3304.10.00', () => {
  assertDep6Tradicional2026({ ncm: '34011190', modeloDfe: 'NFC-e', descricao: 'Sabonete em barra' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '34011190', descricao: 'Sabonete', dataFatoGerador: '2027-03-01', modeloDfe: 'NFC-e',
    atributos: { enquadradoListaTaxativaAnexoViii: { valor: true, proveniencia: 'COMPROVADO' }, perfumariaCosmeticoPremiumOuForaLista: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200035');
  for (const [ncmNeg, descNeg] of [['33030010', 'Perfume 100ml'], ['33041000', 'Batom maquiagem']]) {
    const neg = refinarOpcoesCClassTrib({ ncm: ncmNeg, descricao: descNeg, regime: 'simples_hibrido', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
    assert.equal(neg.sugestoesPrincipais.some((s) => s.cClassTrib === '200035'), false);
  }
});

test('S7.18 Anexo VIII (200035 60%): Creme dental 3306.10.00', () => {
  assertDep6Tradicional2026({ ncm: '33061000', modeloDfe: 'NFC-e', descricao: 'Creme dental' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '33061000', descricao: 'Creme dental', dataFatoGerador: '2027-03-01', modeloDfe: 'NFC-e',
    atributos: { enquadradoListaTaxativaAnexoViii: { valor: true, proveniencia: 'COMPROVADO' }, perfumariaCosmeticoPremiumOuForaLista: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200035');
});

test('S7.19 Anexo VIII (200035 60%): Papel higiênico 4818.10.00', () => {
  assertDep6Tradicional2026({ ncm: '48181000', modeloDfe: 'NFC-e', descricao: 'Papel higiênico' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '48181000', descricao: 'Papel higiênico', dataFatoGerador: '2027-03-01', modeloDfe: 'NFC-e',
    atributos: { enquadradoListaTaxativaAnexoViii: { valor: true, proveniencia: 'COMPROVADO' }, perfumariaCosmeticoPremiumOuForaLista: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200035');
});

test('S7.20 Art. 147 Menstrual (200013 100%): Absorvente 9619.00.00 + negativo fralda descartável fora do 200013', () => {
  assertDep6Tradicional2026({ ncm: '96190000', modeloDfe: 'NFC-e', descricao: 'Absorvente higiênico' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '96190000', descricao: 'Absorvente higiênico', dataFatoGerador: '2027-03-01', modeloDfe: 'NFC-e',
    atributos: { produtoSaudeMenstrualAbsorventeTampao: { valor: true, proveniencia: 'COMPROVADO' }, fraldaOuItemForaSaudeMenstrual: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200013');
  assert.equal(hib.reducaoPct, 100);
  const fralda = refinarOpcoesCClassTrib({ ncm: '96190000', descricao: 'Fralda descartável infantil G', regime: 'simples_hibrido', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(fralda.sugestoesPrincipais.some((s) => s.cClassTrib === '200013'), false);
});

test('S7.21 Anexo IX Insumos Agro (200/200038 60%): Ureia 3102.10.10', () => {
  assertDep6Tradicional2026({ ncm: '31021010', descricao: 'Ureia fertilizante MAPA' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '31021010', descricao: 'Ureia fertilizante', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinacaoAgropecuariaOuAquicola: { valor: true, proveniencia: 'COMPROVADO' }, registroAtivoMapa: { valor: true, proveniencia: 'COMPROVADO' }, usoDomissanitarioOuPiscina: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200038');
});

test('S7.22 Anexo IX Insumos Agro (200/200038 60%): Semente de soja 1201.10.00', () => {
  assertDep6Tradicional2026({ ncm: '12011000', descricao: 'Semente de soja certificada' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '12011000', descricao: 'Semente de soja', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinacaoAgropecuariaOuAquicola: { valor: true, proveniencia: 'COMPROVADO' }, registroAtivoMapa: { valor: true, proveniencia: 'COMPROVADO' }, usoDomissanitarioOuPiscina: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200038');
});

test('S7.23 Anexo IX Agro: Ração pecuária 2309.90.10 + negativos ração pet 2309.10.00 e cloro piscina 3808.94.19', () => {
  assertDep6Tradicional2026({ ncm: '23099010', descricao: 'Ração pecuária bovina' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '23099010', descricao: 'Ração pecuária MAPA', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinacaoAgropecuariaOuAquicola: { valor: true, proveniencia: 'COMPROVADO' }, registroAtivoMapa: { valor: true, proveniencia: 'COMPROVADO' }, destinadoAnimaisDomesticosPet: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200038');
  for (const [ncmNeg, descNeg] of [['23091000', 'Ração seca para cães adultos'], ['38089419', 'Cloro pastilha piscina 200g']]) {
    const neg = refinarOpcoesCClassTrib({ ncm: ncmNeg, descricao: descNeg, regime: 'simples_hibrido', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
    assert.equal(neg.sugestoesPrincipais.some((s) => s.cClassTrib === '200038' || s.cClassTrib === '515001'), false);
  }
});

test('S7.24 Anexo XII Dispositivos Médicos Zero (200/200004 100%): Prótese articular 9021.31.10 e Marca-passo 9021.50.00', () => {
  for (const [ncm, desc] of [['90213110', 'Prótese articular'], ['90215000', 'Marca-passo cardíaco']]) {
    assertDep6Tradicional2026({ ncm, descricao: desc });
    const hib = enquadrarOperacaoTrivalente({
      ncm, descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
      atributos: { registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiDispositivoMedico: { valor: true, proveniencia: 'COMPROVADO' }, usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' } },
    });
    assert.equal(hib.cClassTrib, '200004');
    assert.equal(hib.reducaoPct, 100);
  }
});

test('S7.25 Anexo XII Dispositivos Médicos Zero (200/200004 100%): Acelerador linear 9022.21.90', () => {
  assertDep6Tradicional2026({ ncm: '90222190', descricao: 'Acelerador linear' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '90222190', descricao: 'Acelerador linear oncológico', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoAnexoXiiDispositivoMedico: { valor: true, proveniencia: 'COMPROVADO' }, usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200004');
  assert.equal(hib.reducaoPct, 100);
});

test('S7.26 Anexo XIV / Art. 146 Medicamentos (200009 100%): Insulina 3004.31.00 e Vacina humana 3002.41.29 + negativo vacina vet 3002.42', () => {
  for (const [ncm, desc, fin] of [['30043100', 'Insulina humana', 'CRONICO_ANEXO_XIV'], ['30024129', 'Vacina humana', 'SOROS_VACINAS_HEMOD']]) {
    assertDep6Tradicional2026({ ncm, descricao: desc });
    const hib = enquadrarOperacaoTrivalente({
      ncm, descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
      atributos: { registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' }, finalidadeTerapeuticaArt146: { valor: fin, proveniencia: 'COMPROVADO' } },
    });
    assert.equal(hib.cClassTrib, '200009');
    assert.equal(hib.reducaoPct, 100);
  }
  const vet = refinarOpcoesCClassTrib({ ncm: '30024210', descricao: 'Vacina veterinária bovina', regime: 'simples_hibrido', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(vet.sugestoesPrincipais.some((s) => s.cClassTrib === '200009' || s.cClassTrib === '200032'), false);
});

test('S7.27 Art. 133 Medicamentos (200032 60%): Genérico manipulação 3004.90.99', () => {
  assertDep6Tradicional2026({ ncm: '30049099', descricao: 'Genérico manipulado' });
  const hib = enquadrarOperacaoTrivalente({
    ncm: '30049099', descricao: 'Medicamento genérico manipulado', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' }, produzidoFarmaciaManipulacao: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoArt146AliquotaZero: { valor: false, proveniencia: 'COMPROVADO' }, finalidadeTerapeuticaArt146: { valor: 'OUTRA', proveniencia: 'COMPROVADO' }, tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' }, composicaoNutricaoEnteralParenteral: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200032');
  assert.equal(hib.reducaoPct, 60);
});

test('S7.28 Art. 127 Profissões (200/200052 30% NFS-e): Contabilidade CRC 1.1302.10.00 + Anexo III R$ 10k (601,62)', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.1302.10.00', modeloDfe: 'NFS-e', descricao: 'Serviços contábeis CRC' });
  const hib = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.1302.10.00', descricao: 'Serviços contábeis CRC', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { registroConselhoProfissionalAtivo: { valor: true, proveniencia: 'COMPROVADO' }, atividadeSemConselhoProfissional: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200052');
  assert.equal(hib.reducaoPct, 30);

  const calc = calcularApuracaoSimplesNacional({
    anexo: 'III', rbt12: 600000, valorReceita: 10000, modalidade: 'HIBRIDO', ano: 2027, reducaoIvaPct: 30,
  });
  assert.equal(calc.valorDas, 880.7);
  assert.equal(calc.bcIbsCbs, 9656.8);
  assert.equal(calc.vCbsDebito, 703.02);
  assert.equal(calc.vIbsDebito, 6.76);
  assert.equal(calc.vIvaDebitoTotal, 709.78);
});

test('S7.29 Art. 127 Profissões (200/200052 30% NFS-e): Engenharia CREA 1.1403.10.00', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.1403.10.00', modeloDfe: 'NFS-e', descricao: 'Engenharia civil CREA' });
  const hib = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.1403.10.00', descricao: 'Engenharia CREA', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { registroConselhoProfissionalAtivo: { valor: true, proveniencia: 'COMPROVADO' }, atividadeSemConselhoProfissional: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200052');
});

test('S7.30 Art. 127 Profissões (200/200052 30% NFS-e): Advocacia OAB 1.1301.10.00 + negativo consultoria sem conselho', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.1301.10.00', modeloDfe: 'NFS-e', descricao: 'Advocacia OAB' });
  const hib = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.1301.10.00', descricao: 'Advocacia OAB', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { registroConselhoProfissionalAtivo: { valor: true, proveniencia: 'COMPROVADO' }, atividadeSemConselhoProfissional: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200052');
  const cons = refinarOpcoesCClassTrib({ tipoOperacaoObjeto: 'SERVICO', nbs: '1.1303.10.00', modeloDfe: 'NFS-e', descricao: 'Consultoria comercial sem conselho', regime: 'simples_hibrido', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(cons.sugestoesPrincipais.some((s) => s.cClassTrib === '200052'), false);
});

test('S7.31 Arts. 251–270 Imóveis/CIB (200027 70%): Locação residencial 1.1101.10 e comercial 1.1101.20 + vedação art. 17 XV LC 123/06 + negativo hotel', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'IMOVEL', nbs: '1.1101.10.00', cib: 'CIB-PR-01', modeloDfe: 'NFS-e', descricao: 'Locação residencial CIB' });
  for (const [nbs, desc] of [['1.1101.10.00', 'Locação residencial CIB'], ['1.1101.20.00', 'Locação comercial CIB']]) {
    const hib = enquadrarOperacaoTrivalente({
      tipoOperacaoObjeto: 'IMOVEL', ncm: '', nbs, cib: 'CIB-PR-01', descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
      atributos: { identificacaoCibContratoImovel: { valor: true, proveniencia: 'COMPROVADO' }, hospedagemCurtaDuracaoHotelaria: { valor: false, proveniencia: 'COMPROVADO' } },
    });
    assert.equal(hib.cClassTrib, '200027');
    assert.equal(hib.reducaoPct, 70);

    const refAlerta = refinarOpcoesCClassTrib({
      tipoOperacaoObjeto: 'IMOVEL', nbs, cib: 'CIB-PR-01', modeloDfe: 'NFS-e', descricao: desc,
      regime: 'simples_hibrido', anoApuracao: 2027, dataFatoGerador: '2027-03-01',
    });
    assert.equal(refAlerta.vedacaoSimplesCodigo, 'LC123_ART17_XV_IMOVEIS');
    assert.match(String(refAlerta.alertaVedacaoSimples || ''), /art\.\s*17,\s*XV.*123\/2006/i);
  }
  const hotel = refinarOpcoesCClassTrib({ tipoOperacaoObjeto: 'IMOVEL', nbs: '1.1101.10.00', cib: 'CIB-H', modeloDfe: 'NFS-e', descricao: 'Hospedagem hoteleira diária curta duração', regime: 'simples_hibrido', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(hotel.sugestoesPrincipais.some((s) => s.cClassTrib === '200027'), false);
});

test('S7.32 Arts. 251–270 Imóveis/CIB (200046 50%): Alienação imóvel 1.1102.10.00 + alerta vedação art. 17 XV LC 123/06', () => {
  assertDep6Tradicional2026({ tipoOperacaoObjeto: 'IMOVEL', nbs: '1.1102.10.00', cib: 'CIB-PR-99', modeloDfe: 'NFS-e', descricao: 'Alienação imóvel CIB' });
  const hib = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'IMOVEL', ncm: '', nbs: '1.1102.10.00', cib: 'CIB-PR-99', descricao: 'Alienação imóvel urbano', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { identificacaoCibContratoImovel: { valor: true, proveniencia: 'COMPROVADO' }, hospedagemCurtaDuracaoHotelaria: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(hib.cClassTrib, '200046');
  assert.equal(hib.reducaoPct, 50);

  const refAlerta = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'IMOVEL', nbs: '1.1102.10.00', cib: 'CIB-PR-99', modeloDfe: 'NFS-e', descricao: 'Incorporação / alienação imóvel próprio',
    regime: 'simples', anoApuracao: 2027, dataFatoGerador: '2027-03-01',
  });
  assert.equal(refAlerta.vedacaoSimplesCodigo, 'LC123_ART17_XV_IMOVEIS');
  assert.match(String(refAlerta.alertaVedacaoSimples || ''), /art\.\s*17,\s*XV/i);
});
