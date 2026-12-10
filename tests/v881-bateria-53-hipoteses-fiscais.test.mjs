import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { mods } from 'ncm:libs';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';
import { calcularCustoItemCPC16 } from '../lib/custos.ts';
import { classificarCreditosItemEntrada } from '../lib/fiscal/credito-tributario.ts';
import { apurarDifalEntradaPR } from '../lib/engine/difal-pr.ts';
import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from '../lib/engine/matriz-icms-pr.ts';
import { resolverCbenefPr } from '../lib/engine/tabelas-pr.ts';
import { resolverCestMvaSeguro } from '../lib/fiscal/cest-mva-resolver.ts';
import {
  avaliarDesconformidadeDePara,
  fromParametrizacaoErp,
} from '../lib/fiscal/de-para/index.ts';
import {
  refinarOpcoesCClassTrib,
  validarCompatibilidadeCBenef,
} from '../lib/fiscal/refino-cclasstrib-beneficios.ts';
import { enquadrarOperacaoTrivalente } from '../lib/fiscal/enquadramento-trivalente.ts';
import { avaliarCicloCreditoPorTributo } from '../lib/fiscal/ciclo-credito.ts';
import { calcularComparativoSplitPayment } from '../lib/precificacao.ts';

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

const r2 = (dec) => new DecimalHalfEven(dec).toDecimalPlaces(2).toNumber();
const campoPara = (item, campo) =>
  item.camposComparativos.find((c) => c.campo === campo)?.valorRecomendado;

function calcularSaida2026LucroReal({
  vProd,
  aliqIcmsPct,
  pisCofinsIsentoOuMono = false,
  redIvaPct = 0,
}) {
  const vp = new DecimalHalfEven(vProd);
  const icms = vp.mul(aliqIcmsPct).div(100).toDecimalPlaces(2);
  const bcPisCofins = vp.minus(icms).toDecimalPlaces(2);
  const pis = pisCofinsIsentoOuMono ? new DecimalHalfEven(0) : bcPisCofins.mul('0.0165').toDecimalPlaces(2);
  const cofins = pisCofinsIsentoOuMono ? new DecimalHalfEven(0) : bcPisCofins.mul('0.076').toDecimalPlaces(2);
  const bcIva = vp.minus(icms).minus(pis).minus(cofins).toDecimalPlaces(2);
  const fatorRed = new DecimalHalfEven(1).minus(new DecimalHalfEven(redIvaPct).div(100));
  const cbs = bcIva.mul('0.009').mul(fatorRed).toDecimalPlaces(2);
  const ibs = bcIva.mul('0.001').mul(fatorRed).toDecimalPlaces(2);
  return {
    icms: icms.toNumber(),
    bcPisCofins: bcPisCofins.toNumber(),
    pis: pis.toNumber(),
    cofins: cofins.toNumber(),
    bcIva: bcIva.toNumber(),
    cbs: cbs.toNumber(),
    ibs: ibs.toNumber(),
  };
}

function executarEntradaCpc16({
  ncm,
  descricao,
  vProd,
  vIcms,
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
  politicaContabilIbsCbs2026 = 'NEUTRO_TESTE',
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
      tributos: {
        cstIcms,
        vICMS: vIcms,
        vICMSST: vIcmsSt,
        cstPis,
      },
    },
    {
      regime: 'real',
      destinacao,
      anoBase,
      dataFatoGerador,
      temSt,
      vDifalNaoRecuperavel,
      statusExtincaoFornecedor,
      politicaContabilIbsCbs2026,
      ...(vIbs > 0 || vCbs > 0 ? {} : {}),
    }
  );
}

// =============================================================================
// FAMÍLIA 1 — Entrada de SP (ST vigente em SP) -> Saída PR sem ST (2026-06-01)
// =============================================================================

test('C1.1 Smartphone 8517.13.00 (orig 2, SP -> PR): CMV R$ 871,20, B2B 51/PR830001, B2C 00 e trava SP ST indevida', () => {
  const ncm = '85171300';
  const desc = 'Smartphone portátil 128GB';
  // Trava: SP tem ST ou analisa exclusão no PR (Dec. PR 12.828/2026 a partir de 01/03/2026)
  const exclPr = verificarExclusaoStPr(ncm, '2026-06-01');
  assert.equal(exclPr.excluidoDaSt, true, '8517.13.00 excluído da ST no PR desde 01/03/2026');

  const descStIndevida = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    descricaoProduto: desc,
    ncmAtual: ncm,
    regimeTributario: 'real',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    origemMercadoria: 2,
    cfopAtual: '6403',
    cstOuCsosnAtual: '10',
    cestAtual: '2105300',
    valorIcmsSt: 150,
    stAplicada: true,
    crtEmitente: '3',
  });
  assert.equal(descStIndevida.severidade, 'BLOQUEANTE');
  assert.ok(
    descStIndevida.ocorrencias.some((o) => o.codigo === 'ST_APLICADA_NCM_EXCLUIDO_PR'),
    'Fornecedor SP com CFOP 6403/CST 10/CEST deve disparar trava de exclusão ST no PR'
  );

  // Entrada normalizada sem ST: ICMS 4% = 40,00 | BC PIS/COFINS 960,00 | PIS 15,84 | COFINS 72,96 | CMV 871,20
  const cred = classificarCreditosItemEntrada({
    vProd: 1000,
    vICMS: 40,
    crtEmitente: '3',
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'comercializacao',
    ncm,
    anoBase: 2026,
  });
  assert.equal(cred.creditoEfetivadoCusto.icmsProprio, 40);
  assert.equal(cred.memoriaPisCofins?.baseCalculoPisCofins, 960);
  assert.equal(cred.creditoEfetivadoCusto.pis, 15.84);
  assert.equal(cred.creditoEfetivadoCusto.cofins, 72.96);

  const cmv = executarEntradaCpc16({ ncm, descricao: desc, vProd: 1000, vIcms: 40 });
  assert.equal(cmv.custoTotalReal, 871.2);

  // De-Para Saída PR -> PR (B2B CST 51 + PR830001 e B2C CST 00 sem cBenef / sem CEST)
  const saidaB2b = fromParametrizacaoErp(
    [{ codigoProduto: 'C11', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '51', cBenef: 'PR830001', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', destinatarioContribuinte: true, stForcado: false, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saidaB2b, 'CFOP'), '5102');
  assert.equal(campoPara(saidaB2b, 'CST/CSOSN'), '51');
  assert.equal(campoPara(saidaB2b, 'cBenef'), 'PR830001');
  assert.equal(campoPara(saidaB2b, 'CEST'), '—');

  const debB2b = calcularSaida2026LucroReal({ vProd: 1400, aliqIcmsPct: 12 });
  assert.deepEqual(debB2b, { icms: 168, bcPisCofins: 1232, pis: 20.33, cofins: 93.63, bcIva: 1118.04, cbs: 10.06, ibs: 1.12 });

  const saidaB2c = fromParametrizacaoErp(
    [{ codigoProduto: 'C11', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '00', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', indFinal: 1, destinatarioContribuinte: false, stForcado: false, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saidaB2c, 'CFOP'), '5102');
  assert.equal(campoPara(saidaB2c, 'CST/CSOSN'), '00');
  assert.equal(campoPara(saidaB2c, 'cBenef'), 'SEM_CBENEF');
  assert.equal(campoPara(saidaB2c, 'CEST'), '—');
  assert.equal(saidaB2c.aliquotasVigentes.icmsTotalPrPct, 19.5);

  const debB2c = calcularSaida2026LucroReal({ vProd: 1400, aliqIcmsPct: 19.5 });
  assert.deepEqual(debB2c, { icms: 273, bcPisCofins: 1127, pis: 18.6, cofins: 85.65, bcIva: 1022.75, cbs: 9.2, ibs: 1.02 });
});

test('C1.2 Impressora multifuncional 8443.31.11 (orig 0, SP -> PR): CMV R$ 798,60, 19,50% B2C, contraste SN CSOSN 102 e trava SP ST', () => {
  const ncm = '84433111';
  const desc = 'Impressora multifuncional tanque de tinta';
  const exclPr = verificarExclusaoStPr(ncm, '2026-06-01');
  assert.equal(exclPr.excluidoDaSt, true, 'Impressora 8443.31.11 excluída da ST no PR desde 01/03/2026 (Dec. 12.828/2026)');

  const descStIndevida = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    descricaoProduto: desc,
    ncmAtual: ncm,
    regimeTributario: 'real',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    cfopAtual: '6403',
    cstOuCsosnAtual: '10',
    cestAtual: '2107700',
    valorIcmsSt: 120,
    stAplicada: true,
    crtEmitente: '3',
  });
  assert.ok(descStIndevida.ocorrencias.some((o) => o.codigo === 'ST_APLICADA_NCM_EXCLUIDO_PR'));

  const aliqPr = resolverAliquotaPrBitemporal(ncm, '2026-06-01');
  assert.equal(aliqPr.aliquotaTotalPct, 19.5, 'Impressora de escritório 8443.31.11 é alíquota modal PR 19,50% (não máquina industrial 12%)');

  const cmv = executarEntradaCpc16({ ncm, descricao: desc, vProd: 1000, vIcms: 120 });
  assert.equal(cmv.impostosRecuperaveis.creditoIcms, 120);
  assert.equal(cmv.impostosRecuperaveis.creditoPisCofins, r2(14.52 + 66.88));
  assert.equal(cmv.custoTotalReal, 798.6);

  const saidaB2b = fromParametrizacaoErp(
    [{ codigoProduto: 'C12', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '51', cBenef: 'PR830001', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', destinatarioContribuinte: true, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saidaB2b, 'CST/CSOSN'), '51');
  assert.equal(campoPara(saidaB2b, 'cBenef'), 'PR830001');
  assert.equal(campoPara(saidaB2b, 'CEST'), '—');

  const saidaB2c = fromParametrizacaoErp(
    [{ codigoProduto: 'C12', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '00', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', indFinal: 1, destinatarioContribuinte: false, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saidaB2c, 'CST/CSOSN'), '00');
  assert.equal(campoPara(saidaB2c, 'CEST'), '—');
  assert.equal(saidaB2c.aliquotasVigentes.icmsTotalPrPct, 19.5);
  assert.deepEqual(calcularSaida2026LucroReal({ vProd: 1400, aliqIcmsPct: 19.5 }), { icms: 273, bcPisCofins: 1127, pis: 18.6, cofins: 85.65, bcIva: 1022.75, cbs: 9.2, ibs: 1.02 });

  const saidaSn = fromParametrizacaoErp(
    [{ codigoProduto: 'C12-SN', descricao: desc, ncm, cfopOrigem: '5102', csosnOrigem: '102', cClassTribSugerido: '000001', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'simples', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saidaSn, 'CFOP'), '5102');
  assert.equal(campoPara(saidaSn, 'CST/CSOSN'), '102');
  assert.equal(campoPara(saidaSn, 'CEST'), '—');
  assert.equal(saidaSn.aliquotasVigentes.reformaTributaria.cClassTrib, '', 'DEP-6 dispensa IBS/CBS 2026 SN');
});

test('C1.3 Ar-condicionado Split System 8415.10.11 (orig 0, SP -> PR): CMV R$ 798,60, B2B 51/PR830001, B2C 00 e trava SP ST', () => {
  const ncm = '84151011';
  const desc = 'Ar-condicionado Split System Inverter 12000 BTUs';
  assert.equal(verificarExclusaoStPr(ncm, '2026-06-01').excluidoDaSt, true);

  const trava = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    descricaoProduto: desc,
    ncmAtual: ncm,
    regimeTributario: 'real',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    cfopAtual: '6403',
    cstOuCsosnAtual: '10',
    cestAtual: '2109400',
    valorIcmsSt: 180,
    stAplicada: true,
    crtEmitente: '3',
  });
  assert.ok(trava.ocorrencias.some((o) => o.codigo === 'ST_APLICADA_NCM_EXCLUIDO_PR'));

  const cmv = executarEntradaCpc16({ ncm, descricao: desc, vProd: 1000, vIcms: 120 });
  assert.equal(cmv.custoTotalReal, 798.6);

  const saidaB2b = fromParametrizacaoErp(
    [{ codigoProduto: 'C13', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '51', cBenef: 'PR830001', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', destinatarioContribuinte: true, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saidaB2b, 'CFOP'), '5102');
  assert.equal(campoPara(saidaB2b, 'CST/CSOSN'), '51');
  assert.equal(campoPara(saidaB2b, 'cBenef'), 'PR830001');
  assert.equal(campoPara(saidaB2b, 'CEST'), '—');

  const saidaB2c = fromParametrizacaoErp(
    [{ codigoProduto: 'C13', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '00', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', indFinal: 1, destinatarioContribuinte: false, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saidaB2c, 'CST/CSOSN'), '00');
  assert.equal(campoPara(saidaB2c, 'CEST'), '—');
  assert.equal(calcularSaida2026LucroReal({ vProd: 1400, aliqIcmsPct: 12 }).icms, 168);
  assert.equal(calcularSaida2026LucroReal({ vProd: 1400, aliqIcmsPct: 19.5 }).icms, 273);
});

// =============================================================================
// FAMÍLIA 2 — Entrada de SC (ST em SC) -> Saída PR sem ST (2026-06-01)
// =============================================================================

test('C2.1 Água sanitária 2828.90.11 (SC -> PR): CMV R$ 798,60, trava Dec. PR 6.048/24 e IBS/CBS 200/200035 (-60%)', () => {
  const ncm = '28289011';
  const desc = 'Água sanitária alvejante líquido 1L uso doméstico';
  const exclPr = verificarExclusaoStPr(ncm, '2026-06-01');
  assert.equal(exclPr.excluidoDaSt, true, '2828.90.11 (material de limpeza) excluído da ST no PR pelo Dec. 6.048/2024');

  const travaSc = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    descricaoProduto: desc,
    ncmAtual: ncm,
    regimeTributario: 'real',
    ufOrigem: 'SC',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    cfopAtual: '6403',
    cstOuCsosnAtual: '10',
    cestAtual: '1100100',
    valorIcmsSt: 95,
    stAplicada: true,
    crtEmitente: '3',
  });
  assert.ok(travaSc.ocorrencias.some((o) => o.codigo === 'ST_APLICADA_NCM_EXCLUIDO_PR'));

  const cmv = executarEntradaCpc16({ ncm, descricao: desc, vProd: 1000, vIcms: 120 });
  assert.equal(cmv.custoTotalReal, 798.6);

  const saidaB2b = fromParametrizacaoErp(
    [{ codigoProduto: 'C21', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '51', cBenef: 'PR830001', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', destinatarioContribuinte: true, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saidaB2b, 'CFOP'), '5102');
  assert.equal(campoPara(saidaB2b, 'CST/CSOSN'), '51');
  assert.equal(campoPara(saidaB2b, 'cBenef'), 'PR830001');
  assert.equal(campoPara(saidaB2b, 'CEST'), '—');

  const enq = enquadrarOperacaoTrivalente({
    ncm,
    descricao: desc,
    dataFatoGerador: '2026-10-01',
    naturezaOperacao: 'VENDA',
    modeloDfe: 'NF-e',
    atributos: {
      enquadradoListaTaxativaAnexoViii: { valor: true, proveniencia: 'COMPROVADO' },
      perfumariaCosmeticoPremiumOuForaLista: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(enq.status, 'AUTO');
  assert.equal(enq.cst, '200');
  assert.equal(enq.cClassTrib, '200035');
  assert.equal(enq.reducaoPct, 60);

  const deb = calcularSaida2026LucroReal({ vProd: 1400, aliqIcmsPct: 12, redIvaPct: 60 });
  assert.equal(deb.bcIva, 1118.04);
  assert.equal(deb.cbs, 4.02);
  assert.equal(deb.ibs, 0.45);
});

test('C2.2 Caderno universitário 4820.20.00 (SC -> PR): CMV R$ 798,60, trava Dec. 6.048/24, 000/000001', () => {
  const ncm = '48202000';
  const desc = 'Caderno universitário espiral 200 folhas';
  assert.equal(verificarExclusaoStPr(ncm, '2026-06-01').excluidoDaSt, true);

  const trava = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    descricaoProduto: desc,
    ncmAtual: ncm,
    regimeTributario: 'real',
    ufOrigem: 'SC',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    cfopAtual: '6403',
    cstOuCsosnAtual: '10',
    cestAtual: '1900100',
    valorIcmsSt: 80,
    stAplicada: true,
    crtEmitente: '3',
  });
  assert.ok(trava.ocorrencias.some((o) => o.codigo === 'ST_APLICADA_NCM_EXCLUIDO_PR'));

  const cmv = executarEntradaCpc16({ ncm, descricao: desc, vProd: 1000, vIcms: 120 });
  assert.equal(cmv.custoTotalReal, 798.6);

  const saidaB2b = fromParametrizacaoErp(
    [{ codigoProduto: 'C22', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '51', cBenef: 'PR830001', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', destinatarioContribuinte: true, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saidaB2b, 'CST/CSOSN'), '51');
  assert.equal(campoPara(saidaB2b, 'cBenef'), 'PR830001');
  assert.equal(campoPara(saidaB2b, 'CEST'), '—');

  const ref = refinarOpcoesCClassTrib({ ncm, descricao: desc, regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(ref.sugestoesPrincipais[0].cClassTrib, '000001');
});

test('C2.3 No-break / UPS 8504.40.40 (SC -> PR): CMV R$ 798,60, trava Dec. 12.828/26, 000/000001', () => {
  const ncm = '85044040';
  const desc = 'No-break UPS interativo 1200VA';
  assert.equal(verificarExclusaoStPr(ncm, '2026-06-01').excluidoDaSt, true);

  const trava = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    descricaoProduto: desc,
    ncmAtual: ncm,
    regimeTributario: 'real',
    ufOrigem: 'SC',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    cfopAtual: '6403',
    cstOuCsosnAtual: '10',
    cestAtual: '2110700',
    valorIcmsSt: 110,
    stAplicada: true,
    crtEmitente: '3',
  });
  assert.ok(trava.ocorrencias.some((o) => o.codigo === 'ST_APLICADA_NCM_EXCLUIDO_PR'));

  const cmv = executarEntradaCpc16({ ncm, descricao: desc, vProd: 1000, vIcms: 120 });
  assert.equal(cmv.custoTotalReal, 798.6);

  const saidaB2b = fromParametrizacaoErp(
    [{ codigoProduto: 'C23', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '51', cBenef: 'PR830001', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', destinatarioContribuinte: true, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saidaB2b, 'CST/CSOSN'), '51');
  assert.equal(campoPara(saidaB2b, 'cBenef'), 'PR830001');
  assert.equal(campoPara(saidaB2b, 'CEST'), '—');

  const ref = refinarOpcoesCClassTrib({ ncm, descricao: desc, regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(ref.sugestoesPrincipais[0].cClassTrib, '000001');
});

// =============================================================================
// FAMÍLIA 3 — Entrada Interestadual com DIFAL Base Dupla no PR (19,5%)
// =============================================================================

test('C3.1 Cadeira giratória 9401.39.00 (SP -> PR, orig 0, Ativo 2551, R$ 1.000): DIFAL R$ 93,17 + CIAP 1/48', () => {
  const difal = apurarDifalEntradaPR({
    ncm: '94013900',
    cfop: '2551',
    origemMercadoria: 0,
    finalidadeEntrada: 'ativo_imobilizado',
    crtEmitente: '3',
    crtDestinatario: '3',
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-01',
    vProd: 1000,
  });
  assert.equal(difal.sujeitoDifal, true);
  assert.equal(difal.modalidadeBase, 'base_dupla');
  assert.equal(difal.valorIcmsOrigem, 120);
  assert.equal(difal.baseCalculoDifal, 1093.17);
  assert.equal(difal.valorDebitoDifal, 93.17);
  assert.equal(difal.valorFecop, 0);
  assert.equal(difal.ciapBlocoG, true);

  const credReal = classificarCreditosItemEntrada({
    vProd: 1000,
    vICMS: 120,
    vDifal: difal.valorDebitoDifal,
    crtEmitente: '3',
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'ativo_imobilizado',
    anoBase: 2026,
  });
  assert.equal(credReal.modalidadeApropriacaoIcms, 'CIAP_48_AVOS');
  assert.equal(credReal.ciapInformativo?.totalParcelas, 48);
  assert.equal(credReal.ciapInformativo?.creditoTotalBaseCiap, 213.17);
  assert.equal(credReal.ciapInformativo?.parcelaMensalCiap, r2(213.17 / 48));

  const credSn = classificarCreditosItemEntrada({
    vProd: 1000,
    vICMS: 120,
    vDifal: difal.valorDebitoDifal,
    crtEmitente: '3',
    regimeAdquirente: 'SIMPLES_NACIONAL',
    destinacao: 'ativo_imobilizado',
    anoBase: 2026,
  });
  assert.equal(credSn.modalidadeApropriacaoIcms, 'VEDADO');
  assert.equal(credSn.creditoEfetivadoCusto.icmsProprio, 0);
});

test('C3.2 Notebook importado 8471.30.12 (SP -> PR, orig 1, 4%, Ativo 2551, R$ 5.000): DIFAL R$ 962,73, sem CEST', () => {
  const mva = resolverCestMvaSeguro({ ncm: '84713012', uf: 'PR', dataFatoGerador: '2026-06-01' });
  assert.equal(mva.excluidoDaSt, true, '8471.30.12 excluído da ST no PR desde 01/03/2026');

  const difal = apurarDifalEntradaPR({
    ncm: '84713012',
    cfop: '2551',
    origemMercadoria: 1,
    finalidadeEntrada: 'ativo_imobilizado',
    crtEmitente: '3',
    crtDestinatario: '3',
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-01',
    vProd: 5000,
  });
  assert.equal(difal.aliquotaOrigem, 4);
  assert.equal(difal.baseCalculoDifal, 5962.73);
  assert.equal(difal.valorDebitoDifal, 962.73);
  assert.equal(r2(5962.73 * 0.195), 1162.73);
});

test('C3.3 Papel sulfite A4 4802.56.10 (SC -> PR, Uso/Consumo 2556, R$ 1.000): DIFAL R$ 93,17, créditos R$ 0,00, Custo R$ 1.093,17', () => {
  const difal = apurarDifalEntradaPR({
    ncm: '48025610',
    cfop: '2556',
    origemMercadoria: 0,
    finalidadeEntrada: 'uso_consumo',
    crtEmitente: '3',
    crtDestinatario: '3',
    ufEmitente: 'SC',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-01',
    vProd: 1000,
  });
  assert.equal(difal.baseCalculoDifal, 1093.17);
  assert.equal(difal.valorDebitoDifal, 93.17);

  const cmv = executarEntradaCpc16({
    ncm: '48025610',
    descricao: 'Papel sulfite A4 75g',
    vProd: 1000,
    vIcms: 120,
    cfop: '2556',
    destinacao: 'uso_consumo',
    vDifalNaoRecuperavel: difal.valorDebitoDifal,
  });
  assert.equal(cmv.glosado, true);
  assert.equal(cmv.impostosRecuperaveis.total, 0);
  assert.equal(cmv.custoTotalReal, 1093.17);
});

// =============================================================================
// FAMÍLIA 4 — Saída com Redução de BC e Redução de Alíquota (PR -> PR, 2026)
// =============================================================================

test('C4.1 Arroz polido 1006.30.21 (B2B PR 1000): entrada 1102/20 CMV 930; saída 5102/20/PR820009 (70,00) + PIS/COFINS 06 + IBS/CBS 200/200003', () => {
  const ncm = '10063021';
  const desc = 'Arroz branco polido tipo 1 5kg';
  const cmv = executarEntradaCpc16({ ncm, descricao: desc, vProd: 1000, vIcms: 70, cfop: '1102', cstIcms: '20', cstPis: '73' });
  assert.equal(cmv.impostosRecuperaveis.creditoIcms, 70);
  assert.equal(cmv.impostosRecuperaveis.creditoPisCofins, 0);
  assert.equal(cmv.custoTotalReal, 930);

  const cb = validarCompatibilidadeCBenef({ uf: 'PR', regime: 'real', cstOuCsosn: '20', cBenef: 'PR820009', ncm, dataFatoGerador: '2026-06-01' });
  assert.equal(cb.valido, true);
  assert.equal(cb.aliquotaEfetivaPct, 7);

  const pRedBc = r2(new DecimalHalfEven(1).minus(new DecimalHalfEven(7).div(19.5)).mul(100));
  const bcRed = r2(new DecimalHalfEven(1000).mul(new DecimalHalfEven(1).minus(new DecimalHalfEven('64.1026').div(100))));
  assert.equal(bcRed, 358.97);
  assert.equal(r2(bcRed * 0.195), 70);
  assert.ok(Math.abs(pRedBc - 64.1) <= 0.01);

  const saida = fromParametrizacaoErp(
    [{ codigoProduto: 'C41', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '20', cBenef: 'PR820009', valorUnitario: 1000, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', destinatarioContribuinte: true, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saida, 'CFOP'), '5102');
  assert.equal(campoPara(saida, 'CST/CSOSN'), '20');
  assert.equal(campoPara(saida, 'cBenef'), 'PR820009');
  assert.equal(saida.aliquotasVigentes.pisCofinsOuSimples.cstPisCofins, '06');
  assert.equal(saida.aliquotasVigentes.reformaTributaria.cstIbsCbs, '200');
  assert.equal(saida.aliquotasVigentes.reformaTributaria.cClassTrib, '200003');
  assert.equal(saida.aliquotasVigentes.reformaTributaria.aliqCbsPct, 0);
  assert.equal(saida.aliquotasVigentes.reformaTributaria.aliqIbsPct, 0);
});

test('C4.2 Feijão carioca 0713.33.19 (B2B PR 1000): 5102/20/PR820009 (ICMS 70,00), PIS/COFINS 06 e IBS/CBS 200/200003', () => {
  const ncm = '07133319';
  const desc = 'Feijão carioca tipo 1 1kg';
  const saida = fromParametrizacaoErp(
    [{ codigoProduto: 'C42', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '20', cBenef: 'PR820009', valorUnitario: 1000, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', destinatarioContribuinte: true, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saida, 'CFOP'), '5102');
  assert.equal(campoPara(saida, 'CST/CSOSN'), '20');
  assert.equal(campoPara(saida, 'cBenef'), 'PR820009');
  assert.equal(saida.aliquotasVigentes.pisCofinsOuSimples.cstPisCofins, '06');
  assert.equal(saida.aliquotasVigentes.reformaTributaria.cstIbsCbs, '200');
  assert.equal(saida.aliquotasVigentes.reformaTributaria.cClassTrib, '200003');
  assert.equal(calcularSaida2026LucroReal({ vProd: 1000, aliqIcmsPct: 7, pisCofinsIsentoOuMono: true, redIvaPct: 100 }).icms, 70);
});

test('C4.3 Torno CNC Conv. 52/91 8458.11.99 (PR 10.000): 5102/20/PR820022, BC 4.512,82, ICMS 880,00, PIS 150,48, COFINS 693,12, CBS 74,49, IBS 8,28', () => {
  const ncm = '84581199';
  const desc = 'Torno CNC horizontal automático Convênio 52/91';
  const cbMeta = resolverCbenefPr({ codigo: 'PR820022', cst: '20', ncm, dataFatoGerador: '2026-06-01' });
  assert.equal(cbMeta.valido, true);

  const cbRef = validarCompatibilidadeCBenef({ uf: 'PR', regime: 'real', cstOuCsosn: '20', cBenef: 'PR820022', ncm, dataFatoGerador: '2026-06-01' });
  assert.equal(cbRef.valido, true);

  const bcRed = r2(new DecimalHalfEven(10000).mul(new DecimalHalfEven(1).minus(new DecimalHalfEven('54.8718').div(100))));
  assert.equal(bcRed, 4512.82);
  assert.equal(r2(bcRed * 0.195), 880);

  const deb = calcularSaida2026LucroReal({ vProd: 10000, aliqIcmsPct: 8.8 });
  assert.deepEqual(deb, { icms: 880, bcPisCofins: 9120, pis: 150.48, cofins: 693.12, bcIva: 8276.4, cbs: 74.49, ibs: 8.28 });
});

test('C4.4 Mesa/Armário madeira 9403.60.00 (PR 1.000): alíquota 12% Lei 11.580/96 art. 14 II, CST 00 sem cBenef (trava 928), débitos exatos', () => {
  const ncm = '94036000';
  const desc = 'Mesa e armário de madeira para escritório';
  const aliqPr = resolverAliquotaPrBitemporal(ncm, '2026-06-01');
  assert.equal(aliqPr.aliquotaTotalPct, 12, 'Móveis NCM 9403 têm alíquota legal de 12% no PR (Lei 11.580/96, art. 14, II)');

  const trava928 = validarCompatibilidadeCBenef({ uf: 'PR', regime: 'real', cstOuCsosn: '00', cBenef: 'PR820022', ncm, dataFatoGerador: '2026-06-01' });
  assert.equal(trava928.bloqueadoRejeicao928_930, true);

  const saida = fromParametrizacaoErp(
    [{ codigoProduto: 'C44', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '00', valorUnitario: 1000, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saida, 'CST/CSOSN'), '00');
  assert.equal(campoPara(saida, 'cBenef'), 'SEM_CBENEF');
  assert.deepEqual(calcularSaida2026LucroReal({ vProd: 1000, aliqIcmsPct: 12 }), { icms: 120, bcPisCofins: 880, pis: 14.52, cofins: 66.88, bcIva: 798.6, cbs: 7.19, ibs: 0.8 });
});

test('C4.5 Azeite de oliva 1509.20.00 (B2B PR 1.000): 5102/51/PR830001 (120,00), IBS/CBS 200/200034 (-60%): CBS 2,87 / IBS 0,32', () => {
  const ncm = '15092000';
  const desc = 'Azeite de oliva extra virgem 500ml';
  const enq = enquadrarOperacaoTrivalente({
    ncm,
    descricao: desc,
    dataFatoGerador: '2026-10-01',
    naturezaOperacao: 'VENDA',
    modeloDfe: 'NF-e',
    atributos: {
      destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' },
      adicaoAcucarOuConservantesProibidos: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(enq.status, 'AUTO');
  assert.equal(enq.cst, '200');
  assert.equal(enq.cClassTrib, '200034');
  assert.equal(enq.reducaoPct, 60);

  const saida = fromParametrizacaoErp(
    [{ codigoProduto: 'C45', descricao: desc, ncm, cfopOrigem: '5102', cstIcmsOrigem: '51', cBenef: 'PR830001', valorUnitario: 1000, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', destinatarioContribuinte: true, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saida, 'CFOP'), '5102');
  assert.equal(campoPara(saida, 'CST/CSOSN'), '51');
  assert.equal(campoPara(saida, 'cBenef'), 'PR830001');

  const deb = calcularSaida2026LucroReal({ vProd: 1000, aliqIcmsPct: 12, redIvaPct: 60 });
  assert.deepEqual(deb, { icms: 120, bcPisCofins: 880, pis: 14.52, cofins: 66.88, bcIva: 798.6, cbs: 2.87, ibs: 0.32 });
});

// =============================================================================
// FAMÍLIA 5 — Benefícios Fiscais Estaduais & Trava Rejeição 928/930
// =============================================================================

test('C5.1 Arroz polido B2C PR 1006.30.21: 5102/40/PR810021 (tributos 0,00) + equivalente SC SC810255', () => {
  const ncm = '10063021';
  const cbPr = validarCompatibilidadeCBenef({ uf: 'PR', regime: 'real', cstOuCsosn: '40', cBenef: 'PR810021', ncm, dataFatoGerador: '2026-06-01' });
  assert.equal(cbPr.valido, true);
  assert.equal(cbPr.aliquotaEfetivaPct, 0);

  const cbSc = validarCompatibilidadeCBenef({ uf: 'SC', regime: 'real', cstOuCsosn: '40', cBenef: 'SC810255', ncm, dataFatoGerador: '2026-06-01' });
  assert.equal(cbSc.valido, true);

  const saida = fromParametrizacaoErp(
    [{ codigoProduto: 'C51', descricao: 'Arroz branco 5kg B2C', ncm, cfopOrigem: '5102', cstIcmsOrigem: '40', cBenef: 'PR810021', valorUnitario: 1000, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', indFinal: 1, destinatarioContribuinte: false, marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saida, 'CFOP'), '5102');
  assert.equal(campoPara(saida, 'CST/CSOSN'), '40');
  assert.equal(campoPara(saida, 'cBenef'), 'PR810021');
  assert.equal(saida.aliquotasVigentes.reformaTributaria.cClassTrib, '200003');
  assert.deepEqual(calcularSaida2026LucroReal({ vProd: 1000, aliqIcmsPct: 0, pisCofinsIsentoOuMono: true, redIvaPct: 100 }), { icms: 0, bcPisCofins: 1000, pis: 0, cofins: 0, bcIva: 1000, cbs: 0, ibs: 0 });
});

test('C5.2 Maçã fresca / Alface in natura (0808.10.00 / 0705.11.00): PR810128, SC810027, SP010360 e 200/200014', () => {
  for (const [ncm, desc] of [['08081000', 'Maçã gala fresca in natura'], ['07051100', 'Alface crespa fresca in natura']]) {
    assert.equal(validarCompatibilidadeCBenef({ uf: 'PR', regime: 'real', cstOuCsosn: '40', cBenef: 'PR810128', ncm, dataFatoGerador: '2026-06-01' }).valido, true);
    assert.equal(validarCompatibilidadeCBenef({ uf: 'SC', regime: 'real', cstOuCsosn: '40', cBenef: 'SC810027', ncm, dataFatoGerador: '2026-06-01' }).valido, true);
    assert.equal(validarCompatibilidadeCBenef({ uf: 'SP', regime: 'real', cstOuCsosn: '40', cBenef: 'SP010360', ncm, dataFatoGerador: '2026-06-01' }).valido, true);

    const enq = enquadrarOperacaoTrivalente({
      ncm,
      descricao: desc,
      dataFatoGerador: '2026-10-01',
      naturezaOperacao: 'VENDA',
      modeloDfe: 'NF-e',
      atributos: {
        destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' },
        produtoCozidoOuIndustrializado: { valor: false, proveniencia: 'COMPROVADO' },
      },
    });
    assert.equal(enq.status, 'AUTO');
    assert.equal(enq.cst, '200');
    assert.equal(enq.cClassTrib, '200014');
    assert.equal(enq.reducaoPct, 100);
  }
});

test('C5.3 Transferência entre filiais PR 9401.39.00 (LC 204/2023): saída 5152/41/PR800022/410002 e entrada 1152/41/PR800022', () => {
  const ncm = '94013900';
  const cb = validarCompatibilidadeCBenef({ uf: 'PR', regime: 'real', cstOuCsosn: '41', cBenef: 'PR800022', ncm, dataFatoGerador: '2026-06-01' });
  assert.equal(cb.valido, true);
  assert.equal(cb.aliquotaEfetivaPct, 0);

  const saida = fromParametrizacaoErp(
    [{ codigoProduto: 'C53', descricao: 'Transferência cadeira entre filiais', ncm, cfopOrigem: '5152', cstIcmsOrigem: '41', cBenef: 'PR800022', cClassTribSugerido: '410002', cstIbsCbsSugerido: '410', valorUnitario: 1000, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saida, 'CFOP'), '5152');
  assert.equal(campoPara(saida, 'CST/CSOSN'), '41');
  assert.equal(campoPara(saida, 'cBenef'), 'PR800022');
  assert.equal(saida.aliquotasVigentes.reformaTributaria.cstIbsCbs, '410');
  assert.equal(saida.aliquotasVigentes.reformaTributaria.cClassTrib, '410002');

  const enq = enquadrarOperacaoTrivalente({
    ncm,
    descricao: 'Transferência entre estabelecimentos do mesmo titular',
    dataFatoGerador: '2026-10-01',
    naturezaOperacao: 'TRANSFERENCIA_MESMO_TITULAR',
    modeloDfe: 'NF-e',
    atributos: { naturezaOperacao: { valor: 'TRANSFERENCIA_MESMO_TITULAR', proveniencia: 'COMPROVADO' } },
  });
  assert.equal(enq.status, 'AUTO');
  assert.equal(enq.cst, '410');
  assert.equal(enq.cClassTrib, '410002');

  const entradaFilial = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    descricaoProduto: 'Transferência de filial PR',
    ncmAtual: ncm,
    regimeTributario: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    cfopAtual: '1152',
    cstOuCsosnAtual: '41',
    cBenefAtual: 'PR800022',
    crtEmitente: '3',
  });
  assert.equal(entradaFilial.ocorrencias.filter((o) => o.severidade === 'BLOQUEANTE').length, 0);
});

test('C5.4 Cola/Adesivo 3506.10.90 (B2B PR 1.000): 5102/51/PR830001 (120,00) + trava Rejeição 928/930 em CST 00/10/60', () => {
  const ncm = '35061090';
  const cb51 = validarCompatibilidadeCBenef({ uf: 'PR', regime: 'real', cstOuCsosn: '51', cBenef: 'PR830001', ncm, dataFatoGerador: '2026-06-01' });
  assert.equal(cb51.valido, true);
  assert.equal(cb51.aliquotaEfetivaPct, 12);

  for (const cstBloq of ['00', '10', '60']) {
    const check = validarCompatibilidadeCBenef({ uf: 'PR', regime: 'real', cstOuCsosn: cstBloq, cBenef: 'PR830001', ncm, dataFatoGerador: '2026-06-01' });
    assert.equal(check.valido, false);
    assert.equal(check.bloqueadoRejeicao928_930, true, `CST ${cstBloq} deve bloquear cBenef (Rejeição 928/930)`);
  }

  const pDifPct = r2(new DecimalHalfEven(19.5 - 12).div(19.5).mul(100));
  assert.equal(pDifPct, 38.46);
  assert.equal(r2(1000 * 0.12), 120);
});

// =============================================================================
// FAMÍLIA 6 — Ciclo Completo Créditos × Débitos (2026, 2027, Split × Sem Split)
// =============================================================================

test('C6.1-A Parafusadeira 8467.21.00 (2026): entrada 1000 -> venda 1500: saldos ICMS R$ 172,50, PIS R$ 5,40, COFINS R$ 24,89 (Total R$ 202,79)', () => {
  const cmv = executarEntradaCpc16({ ncm: '84672100', descricao: 'Parafusadeira elétrica 20V', vProd: 1000, vIcms: 120, cstIcms: '51' });
  assert.equal(cmv.impostosRecuperaveis.creditoIcms, 120);
  assert.equal(cmv.impostosRecuperaveis.creditoPisCofins, r2(14.52 + 66.88));
  assert.equal(cmv.custoTotalReal, 798.6);

  const deb = calcularSaida2026LucroReal({ vProd: 1500, aliqIcmsPct: 19.5 });
  assert.equal(deb.icms, 292.5);
  assert.equal(deb.pis, 19.92);
  assert.equal(deb.cofins, 91.77);

  const saldoIcms = r2(deb.icms - 120);
  const saldoPis = r2(deb.pis - 14.52);
  const saldoCofins = r2(deb.cofins - 66.88);
  const saldoTotal = r2(saldoIcms + saldoPis + saldoCofins);
  assert.equal(saldoIcms, 172.5);
  assert.equal(saldoPis, 5.4);
  assert.equal(saldoCofins, 24.89);
  assert.equal(saldoTotal, 202.79);
});

test('C6.1-B Parafusadeira 8467.21.00 (2027): entrada BC IVA 880 -> saída vNF 1607,47: saldos ICMS 172,50 / CBS 28,82 / IBS 0,33 + Com/Sem Split', () => {
  const ncm = '84672100';
  const bcEntrada = 880;
  const credCbs = r2(bcEntrada * 0.088);
  const credIbs = r2(bcEntrada * 0.001);
  assert.equal(credCbs, 77.44);
  assert.equal(credIbs, 0.88);

  const bcSaida = r2(1500 - 292.5);
  assert.equal(bcSaida, 1207.5);
  const debCbs = r2(bcSaida * 0.088);
  const debIbs = r2(bcSaida * 0.001);
  assert.equal(debCbs, 106.26);
  assert.equal(debIbs, 1.21);
  const vNf = r2(1500 + debCbs + debIbs);
  assert.equal(vNf, 1607.47);

  assert.equal(r2(292.5 - 120), 172.5);
  assert.equal(r2(debCbs - credCbs), 28.82);
  assert.equal(r2(debIbs - credIbs), 0.33);
  assert.equal(r2(28.82 + 0.33), 29.15);

  const comSplit = classificarCreditosItemEntrada({
    vProd: 1000, vICMS: 120, vCBS: credCbs, vIBS: credIbs,
    crtEmitente: '3', regimeAdquirente: 'LUCRO_REAL', destinacao: 'comercializacao', anoBase: 2027,
    statusExtincaoFornecedor: 'EXTINTO_SPLIT',
  });
  assert.equal(r2(comSplit.creditoEfetivadoCusto.cbs + comSplit.creditoEfetivadoCusto.ibs), 78.32);

  const semSplit = avaliarCicloCreditoPorTributo({
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'revenda',
    anoFatoGerador: 2027,
    debitoFornecedorExtintoSplitOuRad: false,
    valoresFornecedorXml: { icms: { cstOuCsosn: '51', valor: 120 }, cbs: { cst: '000', valor: 77.44 }, ibs: { cst: '000', valor: 0.88 } },
  });
  assert.equal(semSplit.CBS.visao3EstadoCredito.estado, 'AGUARDANDO_EXTINCAO_DEBITO');
  assert.equal(r2(semSplit.CBS.visao3EstadoCredito.valorAApropriarArt47 + semSplit.IBS.visao3EstadoCredito.valorAApropriarArt47), 78.32);

  const compSplit = calcularComparativoSplitPayment({ vNF: vNf, cbsValor: debCbs, ibsValor: debIbs, regime: 'real', anoApuracao: 2027, quantidade: 1 });
  assert.equal(compSplit.comSplitPayment.statusCreditoClienteB2B, 'APROPRIAVEL_IMEDIATO_ART_27');
  assert.equal(compSplit.semSplitPayment.statusCreditoClienteB2B, 'A_APROPRIAR_AGUARDANDO_EXTINCAO_ART_47');
  assert.equal(compSplit.comSplitPayment.valorLiquidoRecebidoNoAtoUnit, 1500);
});

test('C6.2 Azeite 1509.20.00 (2027, Anexo VII -60%): créditos CBS 30,98 / IBS 0,35 -> débitos 42,50 / 0,48 -> saldos ICMS 172,50, IVA 11,65', () => {
  const bcEnt = 880;
  const credCbs = r2(bcEnt * 0.0352);
  const credIbs = r2(bcEnt * 0.0004);
  assert.equal(credCbs, 30.98);
  assert.equal(credIbs, 0.35);

  const bcSai = 1207.5;
  const debCbs = r2(bcSai * 0.0352);
  const debIbs = r2(bcSai * 0.0004);
  assert.equal(debCbs, 42.5);
  assert.equal(debIbs, 0.48);

  const saldoCbs = r2(debCbs - credCbs);
  const saldoIbs = r2(debIbs - credIbs);
  assert.equal(saldoCbs, 11.52);
  assert.equal(saldoIbs, 0.13);
  assert.equal(r2(saldoCbs + saldoIbs), 11.65);

  const cred = classificarCreditosItemEntrada({
    vProd: 1000, vICMS: 120, vCBS: credCbs, vIBS: credIbs,
    crtEmitente: '3', regimeAdquirente: 'LUCRO_REAL', destinacao: 'comercializacao', anoBase: 2027,
    statusExtincaoFornecedor: 'EXTINTO_SPLIT',
  });
  assert.equal(cred.creditoEfetivadoCusto.cbs, 30.98);
  assert.equal(cred.creditoEfetivadoCusto.ibs, 0.35);
});

test('C6.3 Cerveja 600ml 2203.00.00 (2026, ST + Monofásico): entrada 1403/60 CMV 1000; saída 5405/60/PIS 04 sem bitributação', () => {
  const ncm = '22030000';
  const cmv = executarEntradaCpc16({ ncm, descricao: 'Cerveja pilsen garrafa 600ml', vProd: 1000, vIcms: 0, cfop: '1403', cstIcms: '60', cstPis: '70', temSt: true });
  assert.equal(cmv.impostosRecuperaveis.total, 0);
  assert.equal(cmv.custoTotalReal, 1000);

  const saida = fromParametrizacaoErp(
    [{ codigoProduto: 'C63', descricao: 'Cerveja pilsen garrafa 600ml', ncm, cest: '0302100', cfopOrigem: '5405', cstIcmsOrigem: '60', valorUnitario: 1400, quantidade: 1 }],
    { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-01', marco, reforma, ds }
  ).itens[0];
  assert.equal(campoPara(saida, 'CFOP'), '5405');
  assert.equal(campoPara(saida, 'CST/CSOSN'), '60');
  assert.equal(campoPara(saida, 'CEST'), '0302100');
  assert.equal(saida.aliquotasVigentes.pisCofinsOuSimples.cstPisCofins, '04');
  assert.equal(saida.aliquotasVigentes.pisCofinsOuSimples.aliqPisPct, 0);
  assert.equal(saida.aliquotasVigentes.pisCofinsOuSimples.aliqCofinsPct, 0);
});

// =============================================================================
// FAMÍLIA 7 — Cobertura Completa dos Anexos LC 214/2025 (31 Casos + Negativos)
// =============================================================================

test('C7.01 Anexo I (200/200003 100%): Arroz 1006.30.21 AUTO com prova vs CONDICIONADA sem prova', () => {
  const semProva = enquadrarOperacaoTrivalente({ ncm: '10063021', descricao: 'Arroz polido', dataFatoGerador: '2026-10-01', modeloDfe: 'NF-e' });
  assert.equal(semProva.status, 'CONDICIONADA');
  const comProva = enquadrarOperacaoTrivalente({
    ncm: '10063021', descricao: 'Arroz polido', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoEspecieTaxativaAnexoI: { valor: true, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(comProva.status, 'AUTO');
  assert.equal(comProva.cst, '200');
  assert.equal(comProva.cClassTrib, '200003');
  assert.equal(comProva.reducaoPct, 100);
});

test('C7.02 Anexo I (200/200003 100%): Feijão 0713.33.19', () => {
  const comProva = enquadrarOperacaoTrivalente({
    ncm: '07133319', descricao: 'Feijão carioca', dataFatoGerador: '2027-03-01', modeloDfe: 'NFC-e',
    atributos: { destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoEspecieTaxativaAnexoI: { valor: true, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(comProva.status, 'AUTO');
  assert.equal(comProva.cClassTrib, '200003');
  assert.equal(comProva.reducaoPct, 100);
});

test('C7.03 Anexo I (200/200003 100%): Café torrado/moído 0901.21.00', () => {
  const comProva = enquadrarOperacaoTrivalente({
    ncm: '09012100', descricao: 'Café torrado e moído tradicional', dataFatoGerador: '2026-10-01', modeloDfe: 'NF-e',
    atributos: { destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' }, enquadradoEspecieTaxativaAnexoI: { valor: true, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(comProva.status, 'AUTO');
  assert.equal(comProva.cClassTrib, '200003');
});

test('C7.04 Anexo II Educação (200/200028 60% NFS-e): Ensino médio 1.2202.00.00 + negativo curso livre/coaching', () => {
  const ensinoMedio = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2202.00.00', descricao: 'Mensalidade ensino médio regular MEC',
    dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { credenciamentoMecOuSistemaEnsino: { valor: true, proveniencia: 'COMPROVADO' }, cursoLivreSemRegulacaoMec: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(ensinoMedio.status, 'AUTO');
  assert.equal(ensinoMedio.cst, '200');
  assert.equal(ensinoMedio.cClassTrib, '200028');
  assert.equal(ensinoMedio.reducaoPct, 60);

  const negativoCoaching = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'SERVICO', nbs: '1.2202.00.00', modeloDfe: 'NFS-e',
    descricao: 'Curso livre e mentoria coaching empresarial', regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01',
  });
  assert.equal(negativoCoaching.sugestoesPrincipais[0].cClassTrib, '000001');
  assert.equal(negativoCoaching.sugestoesPrincipais.some((s) => s.cClassTrib === '200028'), false);
});

test('C7.05 Anexo II Educação (200/200028 60% NFS-e): Graduação 1.2203.00.00 + trava DEP-6 sem MEC', () => {
  const semMec = enquadrarOperacaoTrivalente({ tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2203.00.00', descricao: 'Curso superior graduação', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e' });
  assert.equal(semMec.status, 'CONDICIONADA');

  const comMec = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2203.00.00', descricao: 'Curso superior graduação', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { credenciamentoMecOuSistemaEnsino: { valor: true, proveniencia: 'COMPROVADO' }, cursoLivreSemRegulacaoMec: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(comMec.status, 'AUTO');
  assert.equal(comMec.cClassTrib, '200028');
});

test('C7.06 Anexo II Educação (200/200028 60% NFS-e): Ensino Técnico 1.2204.00.00', () => {
  const tecnico = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2204.00.00', descricao: 'Educação profissional nível técnico MEC', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { credenciamentoMecOuSistemaEnsino: { valor: true, proveniencia: 'COMPROVADO' }, cursoLivreSemRegulacaoMec: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(tecnico.status, 'AUTO');
  assert.equal(tecnico.cst, '200');
  assert.equal(tecnico.cClassTrib, '200028');
  assert.equal(tecnico.reducaoPct, 60);
});

test('C7.07 Anexo III Saúde Humana (200/200029 60% NFS-e): Odontologia 1.2301.23.00 + precedência PREC-09 (60% > 30%)', () => {
  const res = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2301.23.00', descricao: 'Atendimento odontológico clínico', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: {
      atendimentoSaudeHumana: { valor: true, proveniencia: 'COMPROVADO' },
      procedimentoEsteticoPuramenteCosmetico: { valor: false, proveniencia: 'COMPROVADO' },
      registroConselhoProfissionalAtivo: { valor: true, proveniencia: 'COMPROVADO' },
      atividadeSemConselhoProfissional: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cClassTrib, '200029');
  assert.equal(res.reducaoPct, 60, 'PREC-09: Saúde 60% deve vencer profissão regulamentada 30%');
});

test('C7.08 Anexo III Saúde Humana (200/200029 60% NFS-e): Consulta médica 1.2301.21.00 + negativo estética cosmética', () => {
  const med = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2301.21.00', descricao: 'Consulta médica ambulatorial', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { atendimentoSaudeHumana: { valor: true, proveniencia: 'COMPROVADO' }, procedimentoEsteticoPuramenteCosmetico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(med.status, 'AUTO');
  assert.equal(med.cClassTrib, '200029');

  const est21 = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'SERVICO', nbs: '1.2301.21.00', modeloDfe: 'NFS-e',
    descricao: 'Harmonização facial e botox estético puramente cosmético', regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01',
  });
  assert.equal(est21.sugestoesPrincipais.some((s) => s.cClassTrib === '200029'), false);

  const est99 = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'SERVICO', nbs: '1.2301.99.00', modeloDfe: 'NFS-e',
    descricao: 'Harmonização facial e botox estético puramente cosmético', regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01',
  });
  assert.equal(est99.sugestoesPrincipais[0].cClassTrib, '000001');
  assert.equal(est99.sugestoesPrincipais.some((s) => s.cClassTrib === '200029'), false);
});

test('C7.09 Anexo III Saúde Humana (200/200029 60% NFS-e): Análises clínicas 1.2301.91.00 + negativo veterinária', () => {
  const lab = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.2301.91.00', descricao: 'Serviços de análises clínicas laboratoriais humanas', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { atendimentoSaudeHumana: { valor: true, proveniencia: 'COMPROVADO' }, procedimentoEsteticoPuramenteCosmetico: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(lab.status, 'AUTO');
  assert.equal(lab.cClassTrib, '200029');

  const vet = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'SERVICO', nbs: '1.2301.91.00', modeloDfe: 'NFS-e',
    descricao: 'Clínica veterinária e exames laboratoriais veterinários para cães', regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01',
  });
  assert.equal(vet.sugestoesPrincipais.some((s) => s.cClassTrib === '200029'), false);
});

test('C7.10 Anexo IV Dispositivos Médicos (200/200030 60% NF-e): Seringa 9018.31.19 CONDICIONADA sem ANVISA e AUTO com ANVISA', () => {
  const semAnvisa = enquadrarOperacaoTrivalente({ ncm: '90183119', descricao: 'Seringa descartável 5ml', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e' });
  assert.equal(semAnvisa.status, 'CONDICIONADA');

  const comAnvisa = enquadrarOperacaoTrivalente({
    ncm: '90183119', descricao: 'Seringa descartável 5ml', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: {
      registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoIvDispositivoMedico: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoXiiDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' },
      tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' },
      usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(comAnvisa.status, 'AUTO');
  assert.equal(comAnvisa.cClassTrib, '200030');
  assert.equal(comAnvisa.reducaoPct, 60);
});

test('C7.11 Anexo IV Dispositivos Médicos (200/200030 60% NF-e): Ultrassonografia 9018.12.10', () => {
  const res = enquadrarOperacaoTrivalente({
    ncm: '90181210', descricao: 'Aparelho de ultrassonografia médica', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: {
      registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoIvDispositivoMedico: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoXiiDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' },
      tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' },
      usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cClassTrib, '200030');
});

test('C7.12 Anexo IV Dispositivos Médicos (200/200030 60% NF-e): Luva cirúrgica 4015.12.00', () => {
  const res = enquadrarOperacaoTrivalente({
    ncm: '40151200', descricao: 'Luva cirúrgica estéril hospitalar', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: {
      registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoIvDispositivoMedico: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoXiiDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' },
      tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' },
      usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cClassTrib, '200030');
});

test('C7.13 Anexos V/XIII Acessibilidade PCD (200007 100% NF-e): Cadeira de rodas 8713.10.00 e Aparelho auditivo 9021.40.00', () => {
  for (const [ncm, desc] of [['87131000', 'Cadeira de rodas manual PCD'], ['90214000', 'Aparelho auditivo intra-auricular']]) {
    const res = enquadrarOperacaoTrivalente({
      ncm, descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
      atributos: {
        destinadoAcessibilidadePcd: { valor: true, proveniencia: 'COMPROVADO' },
        enquadradoAnexoXiiiAcessibilidade: { valor: true, proveniencia: 'COMPROVADO' },
        usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' },
      },
    });
    assert.equal(res.status, 'AUTO');
    assert.equal(res.cst, '200');
    assert.equal(res.cClassTrib, '200007');
    assert.equal(res.reducaoPct, 100);
  }
});

test('C7.14 Anexos V/XIII Acessibilidade PCD: Órtese/Prótese 9021.10.10 (200031 60%) + precedência Art. 7º-A (100% > 60%)', () => {
  const red60 = enquadrarOperacaoTrivalente({
    ncm: '90211010', descricao: 'Órtese ortopédica para acessibilidade', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: {
      destinadoAcessibilidadePcd: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoVDispositivoAcessibilidade: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoXiiiAcessibilidade: { valor: false, proveniencia: 'COMPROVADO' },
      enquadradoAnexoXiiDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' },
      enquadradoAnexoIvDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' },
      tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' },
      usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(red60.status, 'AUTO');
  assert.equal(red60.cClassTrib, '200031');
  assert.equal(red60.reducaoPct, 60);

  const art7a = enquadrarOperacaoTrivalente({
    ncm: '90211010', descricao: 'Prótese ortopédica PCD Anexo XIII + V', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: {
      destinadoAcessibilidadePcd: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoXiiiAcessibilidade: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoVDispositivoAcessibilidade: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoXiiDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' },
      enquadradoAnexoIvDispositivoMedico: { valor: false, proveniencia: 'COMPROVADO' },
      usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(art7a.status, 'AUTO');
  assert.equal(art7a.cClassTrib, '200007', 'Art. 7º-A LC 214/25: alíquota zero 100% (200007) vence redução 60% (200031)');
  assert.equal(art7a.reducaoPct, 100);
});

test('C7.15 Anexo VII Alimentos (200/200034 60% NF-e): Azeite de oliva 1509.20.00', () => {
  const res = enquadrarOperacaoTrivalente({
    ncm: '15092000', descricao: 'Azeite de oliva virgem', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' }, adicaoAcucarOuConservantesProibidos: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cClassTrib, '200034');
  assert.equal(res.reducaoPct, 60);
});

test('C7.16 Anexo VII Alimentos (200/200034 60% NF-e): Amido de milho 1108.12.00', () => {
  const res = enquadrarOperacaoTrivalente({
    ncm: '11081200', descricao: 'Amido de milho alimentício', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' }, adicaoAcucarOuConservantesProibidos: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cst, '200');
  assert.equal(res.cClassTrib, '200034');
  assert.equal(res.reducaoPct, 60);
});

test('C7.17 Anexo VII Alimentos (200/200034 60% NF-e): Amendoim sem sal 2008.11.00', () => {
  const res = enquadrarOperacaoTrivalente({
    ncm: '20081100', descricao: 'Amendoim torrado sem sal', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinadoAlimentacaoHumana: { valor: true, proveniencia: 'COMPROVADO' }, adicaoAcucarOuConservantesProibidos: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cClassTrib, '200034');
  assert.equal(res.reducaoPct, 60);
});

test('C7.18 Anexo VIII (200035 60%): Sabonete 3401.11.90 + negativos obrigatórios perfume 3303.00.10 e maquiagem 3304.10.00', () => {
  const sab = enquadrarOperacaoTrivalente({
    ncm: '34011190', descricao: 'Sabonete em barra comum', dataFatoGerador: '2027-03-01', modeloDfe: 'NFC-e',
    atributos: { enquadradoListaTaxativaAnexoViii: { valor: true, proveniencia: 'COMPROVADO' }, perfumariaCosmeticoPremiumOuForaLista: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(sab.status, 'AUTO');
  assert.equal(sab.cClassTrib, '200035');
  assert.equal(sab.reducaoPct, 60);

  for (const [ncmNeg, descNeg] of [['33030010', 'Perfume importado 100ml'], ['33041000', 'Batom maquiagem para lábios']]) {
    const neg = refinarOpcoesCClassTrib({ ncm: ncmNeg, descricao: descNeg, regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
    assert.equal(neg.sugestoesPrincipais[0].cClassTrib, '000001');
    assert.equal(neg.sugestoesPrincipais.some((s) => s.cClassTrib === '200035'), false, `${ncmNeg} jamais pode receber 200035`);
  }
});

test('C7.19 Anexo VIII (200035 60%): Creme dental 3306.10.00 e Papel higiênico 4818.10.00', () => {
  for (const [ncm, desc] of [['33061000', 'Creme dental com flúor 90g'], ['48181000', 'Papel higiênico folha dupla']]) {
    const res = enquadrarOperacaoTrivalente({
      ncm, descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NFC-e',
      atributos: { enquadradoListaTaxativaAnexoViii: { valor: true, proveniencia: 'COMPROVADO' }, perfumariaCosmeticoPremiumOuForaLista: { valor: false, proveniencia: 'COMPROVADO' } },
    });
    assert.equal(res.status, 'AUTO');
    assert.equal(res.cClassTrib, '200035');
    assert.equal(res.reducaoPct, 60);
  }
});

test('C7.20 Art. 147 Saúde Menstrual (200013 100%): Absorvente 9619.00.00 + negativo fralda descartável fora do 200013', () => {
  const abs = enquadrarOperacaoTrivalente({
    ncm: '96190000', descricao: 'Absorvente higiênico feminino externo', dataFatoGerador: '2027-03-01', modeloDfe: 'NFC-e',
    atributos: { produtoSaudeMenstrualAbsorventeTampao: { valor: true, proveniencia: 'COMPROVADO' }, fraldaOuItemForaSaudeMenstrual: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(abs.status, 'AUTO');
  assert.equal(abs.cClassTrib, '200013');
  assert.equal(abs.reducaoPct, 100);

  const fralda = refinarOpcoesCClassTrib({ ncm: '96190000', descricao: 'Fralda descartável infantil G', regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(fralda.sugestoesPrincipais.some((s) => s.cClassTrib === '200013'), false, 'Fralda descartável jamais pode receber 200013');
});

test('C7.21 Anexo IX Insumos Agropecuários (200/200038 60% NF-e): Ureia agrícola 3102.10.10', () => {
  const res = enquadrarOperacaoTrivalente({
    ncm: '31021010', descricao: 'Ureia fertilizante nitrogenado uso agrícola MAPA', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinacaoAgropecuariaOuAquicola: { valor: true, proveniencia: 'COMPROVADO' }, registroAtivoMapa: { valor: true, proveniencia: 'COMPROVADO' }, usoDomissanitarioOuPiscina: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cClassTrib, '200038');
  assert.equal(res.reducaoPct, 60);
});

test('C7.22 Anexo IX Insumos Agropecuários (200/200038 60% NF-e): Semente de soja 1201.10.00', () => {
  const res = enquadrarOperacaoTrivalente({
    ncm: '12011000', descricao: 'Semente de soja certificada para semeadura', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinacaoAgropecuariaOuAquicola: { valor: true, proveniencia: 'COMPROVADO' }, registroAtivoMapa: { valor: true, proveniencia: 'COMPROVADO' }, usoDomissanitarioOuPiscina: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cClassTrib, '200038');
});

test('C7.23 Anexo IX Agro: Ração pecuária 2309.90.10 AUTO + negativos obrigatórios ração pet 2309.10.00 e cloro piscina 3808.94.19', () => {
  const pec = enquadrarOperacaoTrivalente({
    ncm: '23099010', descricao: 'Ração pecuária bovinos leiteiros MAPA', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: { destinacaoAgropecuariaOuAquicola: { valor: true, proveniencia: 'COMPROVADO' }, registroAtivoMapa: { valor: true, proveniencia: 'COMPROVADO' }, destinadoAnimaisDomesticosPet: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(pec.status, 'AUTO');
  assert.equal(pec.cClassTrib, '200038');

  const pet = refinarOpcoesCClassTrib({ ncm: '23091000', descricao: 'Ração seca para cães adultos 15kg', regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(pet.sugestoesPrincipais[0].cClassTrib, '000001');
  assert.equal(pet.sugestoesPrincipais.some((s) => s.cClassTrib === '200038'), false);

  const cloro = refinarOpcoesCClassTrib({ ncm: '38089419', descricao: 'Cloro em pastilha para piscina 200g', regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(cloro.sugestoesPrincipais[0].cClassTrib, '000001');
  assert.equal(cloro.sugestoesPrincipais.some((s) => s.cClassTrib === '200038' || s.cClassTrib === '515001'), false);
});

test('C7.24 Anexo XII Dispositivos Médicos Zero (200/200004 100% NF-e): Prótese articular 9021.31.10 e Marca-passo 9021.50.00', () => {
  for (const [ncm, desc] of [['90213110', 'Prótese articular de quadril'], ['90215000', 'Marca-passo cardíaco implantável']]) {
    const res = enquadrarOperacaoTrivalente({
      ncm, descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
      atributos: {
        registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' },
        enquadradoAnexoXiiDispositivoMedico: { valor: true, proveniencia: 'COMPROVADO' },
        usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' },
      },
    });
    assert.equal(res.status, 'AUTO');
    assert.equal(res.cst, '200');
    assert.equal(res.cClassTrib, '200004');
    assert.equal(res.reducaoPct, 100);
  }
});

test('C7.25 Anexo XII Dispositivos Médicos Zero (200/200004 100% NF-e): Acelerador linear 9022.21.90', () => {
  const res = enquadrarOperacaoTrivalente({
    ncm: '90222190', descricao: 'Acelerador linear para radioterapia oncológica', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: {
      registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoAnexoXiiDispositivoMedico: { valor: true, proveniencia: 'COMPROVADO' },
      usoEsteticoOuIndustrialGenerico: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cClassTrib, '200004');
  assert.equal(res.reducaoPct, 100);
});

test('C7.26 Anexo XIV / Art. 146 Medicamentos (200009 100%): Insulina 3004.31.00 e Vacina humana 3002.41.29 + negativo vacina vet 3002.42', () => {
  for (const [ncm, desc, fin] of [
    ['30043100', 'Insulina humana recombinante', 'CRONICO_ANEXO_XIV'],
    ['30024129', 'Vacina para medicina humana', 'SOROS_VACINAS_HEMOD'],
  ]) {
    const res = enquadrarOperacaoTrivalente({
      ncm, descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
      atributos: { registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' }, finalidadeTerapeuticaArt146: { valor: fin, proveniencia: 'COMPROVADO' } },
    });
    assert.equal(res.status, 'AUTO');
    assert.equal(res.cClassTrib, '200009');
    assert.equal(res.reducaoPct, 100);
  }

  const vetVac = refinarOpcoesCClassTrib({ ncm: '30024210', descricao: 'Vacina para medicina veterinária bovina', regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01' });
  assert.equal(vetVac.sugestoesPrincipais.some((s) => s.cClassTrib === '200009' || s.cClassTrib === '200032'), false, 'Vacina veterinária 3002.42 excluída de medicamentos humanos');
});

test('C7.27 Art. 133 Medicamentos (200032 60%): Medicamento genérico manipulação 3004.90.99', () => {
  const res = enquadrarOperacaoTrivalente({
    ncm: '30049099', descricao: 'Medicamento genérico manipulado', dataFatoGerador: '2027-03-01', modeloDfe: 'NF-e',
    atributos: {
      registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO' },
      produzidoFarmaciaManipulacao: { valor: true, proveniencia: 'COMPROVADO' },
      enquadradoArt146AliquotaZero: { valor: false, proveniencia: 'COMPROVADO' },
      finalidadeTerapeuticaArt146: { valor: 'OUTRA', proveniencia: 'COMPROVADO' },
      tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' },
      composicaoNutricaoEnteralParenteral: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cst, '200');
  assert.equal(res.cClassTrib, '200032');
  assert.equal(res.reducaoPct, 60);
});

test('C7.28 Art. 127 Profissões Regulamentadas (200/200052 30% NFS-e): Contabilidade CRC 1.1302.10.00 e Engenharia CREA 1.1403.10.00', () => {
  for (const [nbs, desc] of [['1.1302.10.00', 'Serviços contábeis CRC'], ['1.1403.10.00', 'Serviços de engenharia civil CREA']]) {
    const res = enquadrarOperacaoTrivalente({
      tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs, descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
      atributos: { registroConselhoProfissionalAtivo: { valor: true, proveniencia: 'COMPROVADO' }, atividadeSemConselhoProfissional: { valor: false, proveniencia: 'COMPROVADO' } },
    });
    assert.equal(res.status, 'AUTO');
    assert.equal(res.cClassTrib, '200052');
    assert.equal(res.reducaoPct, 30);
  }
});

test('C7.29 Art. 127 Profissões Regulamentadas (200/200052 30% NFS-e): Advocacia OAB 1.1301.10.00 + negativo consultoria sem conselho', () => {
  const adv = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO', ncm: '', nbs: '1.1301.10.00', descricao: 'Serviços jurídicos advocatícios OAB', dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { registroConselhoProfissionalAtivo: { valor: true, proveniencia: 'COMPROVADO' }, atividadeSemConselhoProfissional: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(adv.status, 'AUTO');
  assert.equal(adv.cClassTrib, '200052');

  const cons = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'SERVICO', nbs: '1.1303.10.00', modeloDfe: 'NFS-e',
    descricao: 'Consultoria empresarial estratégica comercial', regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01',
  });
  assert.equal(cons.sugestoesPrincipais[0].cClassTrib, '000001');
  assert.equal(cons.sugestoesPrincipais.some((s) => s.cClassTrib === '200052'), false);
});

test('C7.30 Arts. 251–270 Bens Imóveis (200/200027 70%): Locação residencial 1.1101.10.00 e comercial 1.1101.20.00 + negativo hospedagem', () => {
  for (const [nbs, desc] of [['1.1101.10.00', 'Locação residencial CIB'], ['1.1101.20.00', 'Locação comercial sala CIB']]) {
    const res = enquadrarOperacaoTrivalente({
      tipoOperacaoObjeto: 'IMOVEL', ncm: '', nbs, cib: 'CIB-PR-001', descricao: desc, dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
      atributos: { identificacaoCibContratoImovel: { valor: true, proveniencia: 'COMPROVADO' }, hospedagemCurtaDuracaoHotelaria: { valor: false, proveniencia: 'COMPROVADO' } },
    });
    assert.equal(res.status, 'AUTO');
    assert.equal(res.cClassTrib, '200027');
    assert.equal(res.reducaoPct, 70);
  }

  const hotel = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'IMOVEL', nbs: '1.1101.10.00', cib: 'CIB-HOTEL', modeloDfe: 'NFS-e',
    descricao: 'Hospedagem hoteleira diária curta duração', regime: 'real', anoApuracao: 2027, dataFatoGerador: '2027-03-01',
  });
  assert.equal(hotel.sugestoesPrincipais.some((s) => s.cClassTrib === '200027'), false);
});

test('C7.31 Arts. 251–270 Bens Imóveis (200/200046 50%): Alienação de imóvel CIB 1.1102.10.00', () => {
  const res = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'IMOVEL', ncm: '', nbs: '1.1102.10.00', cib: 'CIB-PR-999', descricao: 'Alienação de imóvel residencial urbano',
    dataFatoGerador: '2027-03-01', modeloDfe: 'NFS-e',
    atributos: { identificacaoCibContratoImovel: { valor: true, proveniencia: 'COMPROVADO' }, hospedagemCurtaDuracaoHotelaria: { valor: false, proveniencia: 'COMPROVADO' } },
  });
  assert.equal(res.status, 'AUTO');
  assert.equal(res.cst, '200');
  assert.equal(res.cClassTrib, '200046');
  assert.equal(res.reducaoPct, 50);
});
