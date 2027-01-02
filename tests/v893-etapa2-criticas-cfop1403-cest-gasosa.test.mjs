/**
 * Suíte TDD — Etapa 2 (v8.9.3):
 *  - E2-V893-1: Motor de Críticas Documentais da NF-e de Entrada (7 cenários reais: 567609, 256626, 1359435, 804127)
 *  - E2-V893-2: Paridade CFOP 1403 e CSOSN 500 / CST 60 em entradas internas com ST (zero 1102 / zero CST 10 ecoado)
 *  - E2-V893-3: Preservação de CEST específico por subposição no Demonstrativo 4 Pilares
 *  - E2-V893-4: Saneamento semântico para GASOSA/REFRIGERANTE (2202.10.00) + bloqueio cross-capítulo 22 → 90
 *  - E2-V893-5: Fronteira DEP-1 (zero imports node:* em lib/fiscal/** e lib/types/**)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mods } from 'ncm:libs';

import { auditarCriticasNfeEntrada } from '../lib/fiscal/auditoria-criticas-entrada.ts';
import { resolverCfopEntradaEscrituracao } from '../lib/cfop-resolver.ts';
import { construirItemDePara } from '../lib/fiscal/de-para/builder-de-para.ts';
import { montarDemonstrativoIncidenciasEntrada } from '../lib/fiscal/demonstrativo-incidencias-entrada.ts';
import { avaliarAderenciaNcm } from '../lib/fiscal/aderencia-ncm.ts';
import { avaliarSinaisNeshComerciais } from '../lib/fiscal/glossario-nesh-comercial.ts';

globalThis.fetch = async (u) => {
  const url = String(u).split('?v=')[0];
  const rel = url.replace(/^\//, '');
  try {
    const t = await readFile(join(process.cwd(), 'public', rel), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(t) };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};

const ds = await mods.data.loadDataset();
await ds.pronto;

function criarNfe1359435Inab() {
  const subCests = [
    { idx: 1, ncm: '22029100', cest: '0302203', desc: 'CERVEJA ZERO SEM ALCOOL 350ML' },
    { idx: 2, ncm: '22030000', cest: '0302103', desc: 'CERVEJA PILSEN LATA 350ML' },
    { idx: 3, ncm: '22029100', cest: '0302203', desc: 'CERVEJA ZERO LONG NECK 330ML' },
    { idx: 4, ncm: '22030000', cest: '0302100', desc: 'CERVEJA PURO MALTE 600ML' },
    { idx: 5, ncm: '22030000', cest: '0302103', desc: 'CERVEJA LAGER LATA 473ML' },
    { idx: 6, ncm: '22030000', cest: '0302101', desc: 'CERVEJA GARRAFA 300ML' },
    { idx: 7, ncm: '22030000', cest: '0302100', desc: 'CERVEJA PILSEN 1L' },
    { idx: 8, ncm: '22030000', cest: '0302103', desc: 'CERVEJA MALTE LATA 350ML' },
    { idx: 9, ncm: '22030000', cest: '0302100', desc: 'CERVEJA BARRIL 5L' },
  ];
  return {
    identificacao: {
      numero: '1359435',
      serie: '1',
      dataEmissao: '2026-11-12T10:00:00-03:00',
      finNFe: '1',
      ufEmitente: 'PR',
    },
    emitente: { cnpj: '11222333000144', nome: 'INAB INDUSTRIA DE BEBIDAS', uf: 'PR', crt: '3' },
    destinatario: { cnpj: '08808773000100', nome: 'BEBIDAS EDS LTDA', uf: 'PR' },
    infAdFisco: 'REGIME ESPECIAL 7551/2023. Base ST conforme NPF N. 36/2026.',
    infCpl: 'REDESPACHO via Armazem Geral em Curitiba/PR.',
    pag: { detPag: [{ tPag: '90', vPag: 0 }] },
    cobr: { dup: [{ nDup: '001', vDup: 7761.98 }] },
    resumoFinanceiro: { vProdTotal: 6899.75, vNF: 7761.98, vICMSSTTotal: 458.57, vFCPSTTotal: 201.84 },
    itens: subCests.map((s) => ({
      index: s.idx,
      cProd: `INAB-${s.idx}`,
      xProd: s.desc,
      ncm: s.ncm,
      cest: s.cest,
      cestDeclaradoXml: s.cest,
      cfop: '5105',
      uCom: 'CX',
      qCom: 10,
      vUnCom: 70,
      vProd: 700,
      tributos: {
        cstIcms: '10',
        orig: 0,
        pICMS: 19.5,
        vICMS: 136.5,
        vICMSST: 50.95,
        vFCPST: 22.43,
        cstPis: '02',
        cstCofins: '02',
      },
    })),
  };
}

function criarNfe256626HugoCini() {
  return {
    identificacao: {
      numero: '256626',
      serie: '1',
      dataEmissao: '2026-11-15T10:00:00-03:00',
      finNFe: '1',
      ufEmitente: 'PR',
    },
    emitente: { cnpj: '77888999000111', nome: 'HUGO CINI BEBIDAS LTDA', uf: 'PR', crt: '3' },
    destinatario: { cnpj: '08808773000100', nome: 'MG DAL SANTO NEVES', uf: 'PR' },
    infCpl: 'Exclusao ICMS da base PIS/COFINS conforme acao nº 50072495020194047000.',
    resumoFinanceiro: { vProdTotal: 543.74, vNF: 643.74, vICMSSTTotal: 45.0 },
    itens: [
      {
        index: 1,
        cProd: 'CINI-1',
        xProd: 'GASOSA FRAMBOESA CINI 600 ML | 21,46',
        ncm: '22021000',
        cfop: '5403',
        uCom: 'FD',
        qCom: 5,
        vUnCom: 36.25,
        vProd: 181.25,
        tributos: { cstIcms: '10', orig: 0, pICMS: 19.5, vICMS: 35.34, vICMSST: 15.0, cstPis: '04', cstCofins: '04' },
      },
      {
        index: 2,
        cProd: 'CINI-2',
        xProd: 'GASOSA GUAR/ABACAXI CINI 600 ML | 21,46',
        ncm: '22021000',
        cest: '0301001',
        cestDeclaradoXml: '0301001',
        cfop: '5403',
        uCom: 'FD',
        qCom: 5,
        vUnCom: 36.25,
        vProd: 181.25,
        tributos: { cstIcms: '10', orig: 0, pICMS: 19.5, vICMS: 35.34, vICMSST: 15.0, cstPis: '04', cstCofins: '04' },
      },
      {
        index: 3,
        cProd: 'CINI-3',
        xProd: 'GASOSA LARANJA CINI 600 ML | 21,46',
        ncm: '22021000',
        cfop: '5403',
        uCom: 'FD',
        qCom: 5,
        vUnCom: 36.25,
        vProd: 181.24,
        tributos: { cstIcms: '10', orig: 0, pICMS: 19.5, vICMS: 35.34, vICMSST: 15.0, cstPis: '04', cstCofins: '04' },
      },
    ],
  };
}

// ============================================================================
// E2-V893-1: Motor de Críticas de Entrada (7 cenários reais)
// ============================================================================
test('E2-V893-1: auditarCriticasNfeEntrada detecta os 7 cenários reais (567609, 256626, 1359435, 804127)', () => {
  // 1) 567609 — CONTINGENCIA_SVC_ATIVA (tpEmis = 7) + CEST_AUSENTE_EM_OPERACAO_ST (#4)
  const nfe567609 = {
    identificacao: {
      numero: '567609',
      dataEmissao: '2026-11-11T09:00:00-03:00',
      finNFe: '1',
      tpEmis: '7',
      xJust: 'Indisponibilidade SEFAZ/PR — uso SVC-RS',
    },
    emitente: { cnpj: '00333444000177', nome: 'VIRGINIA', uf: 'PR', crt: '3' },
    destinatario: { cnpj: '08808773000100', nome: 'BEBIDAS EDS LTDA', uf: 'PR' },
    itens: [
      {
        index: 4,
        cProd: 'VG-4',
        xProd: 'BEBIDA ST SEM CEST',
        ncm: '22021000',
        cfop: '5405',
        uCom: 'UN',
        qCom: 10,
        vProd: 500,
        tributos: { cstIcms: '60', vBCSTRet: 600, vICMSSTRet: 117 },
      },
    ],
  };
  const crit567609 = auditarCriticasNfeEntrada({ extracao: nfe567609 });
  assert.ok(crit567609.some((c) => c.codigo === 'CONTINGENCIA_SVC_ATIVA' && c.severidade === 'INFORMATIVA' && c.descricao.includes('SVC-RS')));
  assert.ok(crit567609.some((c) => c.codigo === 'CEST_AUSENTE_EM_OPERACAO_ST' && c.nItem === 4));

  // 2) 256626 — CEST ausente (#1/#3), ação judicial PIS/COFINS, razão social divergente mesmo CNPJ
  const nfe256626 = criarNfe256626HugoCini();
  const crit256626 = auditarCriticasNfeEntrada({
    extracao: nfe256626,
    empresaAtiva: { cnpj: '08808773000100', razaoSocial: 'BEBIDAS EDS LTDA' },
  });
  const cestAus256 = crit256626.filter((c) => c.codigo === 'CEST_AUSENTE_EM_OPERACAO_ST').map((c) => c.nItem);
  assert.deepEqual(cestAus256, [1, 3]);
  assert.ok(crit256626.some((c) => c.codigo === 'BENEFICIO_OU_REGIME_ESPECIAL_INFADIC' && c.severidade === 'ALERTA' && c.descricao.includes('50072495020194047000')));
  assert.ok(crit256626.some((c) => c.codigo === 'RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ' && c.severidade === 'INFORMATIVA'));

  // 3) 1359435 — CFOP 5105 + CST 10, tPag 90 + duplicata, Regime Especial + NPF + Armazém Geral
  const nfe1359435 = criarNfe1359435Inab();
  const crit1359435 = auditarCriticasNfeEntrada({ extracao: nfe1359435 });
  assert.equal(crit1359435.filter((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10').length, 9);
  assert.ok(crit1359435.some((c) => c.codigo === 'TPAG_90_COM_DUPLICATA_COBRANCA' && c.descricao.includes('7.761,98')));
  const critInf1359 = crit1359435.find((c) => c.codigo === 'BENEFICIO_OU_REGIME_ESPECIAL_INFADIC');
  assert.ok(critInf1359);
  assert.equal(critInf1359.severidade, 'ALERTA');
  assert.ok(critInf1359.descricao.includes('7551/2023'));
  assert.ok(critInf1359.descricao.includes('36/2026'));
  assert.ok(critInf1359.descricao.toLowerCase().includes('armazém geral'));

  // Sem falso positivo de "ação judicial" em textos comuns ("operacao sujeita a ICMS/PIS/COFINS")
  const critSemFalsoAcao = auditarCriticasNfeEntrada({
    extracao: {
      identificacao: { numero: '100', finNFe: '1' },
      destinatario: { cnpj: '08808773000100', nome: 'BEBIDAS EDS LTDA' },
      infCpl: 'Operacao de tributacao normal com substituicao tributaria. Valor aprox. ICMS/PIS/COFINS: 500,00.',
      pag: { detPag: [{ tPag: '90', vPag: 0 }, { tPag: '15', vPag: '1.000,00' }] },
      resumoFinanceiro: { vNF: '1.000,00' },
      itens: [{ index: 1, cProd: '1', xProd: 'REMESSA', ncm: '84713012', cfop: '5915', tributos: { cstIcms: '41' } }],
    },
  });
  assert.equal(critSemFalsoAcao.some((c) => c.codigo === 'BENEFICIO_OU_REGIME_ESPECIAL_INFADIC'), false);
  assert.equal(critSemFalsoAcao.some((c) => c.codigo === 'TPAG_90_COM_DUPLICATA_COBRANCA'), false);

  // Remessa sem pagamento (5915) sem duplicata não dispara TPAG_90_COM_DUPLICATA_COBRANCA
  const critRemessa = auditarCriticasNfeEntrada({
    extracao: {
      identificacao: { numero: '101', finNFe: '1' },
      pag: { detPag: [{ tPag: '90', vPag: 0 }] },
      resumoFinanceiro: { vNF: 500 },
      itens: [{ index: 1, cProd: '1', xProd: 'REMESSA CONSERTO', ncm: '84713012', cfop: '5915', tributos: { cstIcms: '41' } }],
    },
  });
  assert.equal(critRemessa.some((c) => c.codigo === 'TPAG_90_COM_DUPLICATA_COBRANCA'), false);

  // 4) 804127 — PIS/COFINS CST 01 em lubrificante NCM 2710.19.32 (R$ 443,41)
  const nfe804127 = {
    identificacao: { numero: '804127', dataEmissao: '2026-11-10T09:00:00-03:00', finNFe: '1' },
    emitente: { cnpj: '00111222000188', nome: 'ACIPAR', uf: 'PR', crt: '3' },
    destinatario: { cnpj: '08808773000100', nome: 'BEBIDAS EDS LTDA', uf: 'PR' },
    itens: [
      {
        index: 1,
        cProd: 'LUB-1',
        xProd: 'OLEO LUBRIFICANTE 5W30',
        ncm: '27101932',
        cest: '0600700',
        cfop: '5655',
        uCom: 'LT',
        qCom: 100,
        vProd: 4793.53,
        tributos: { cstIcms: '60', cstPis: '01', vPIS: 79.09, cstCofins: '01', vCOFINS: 364.32 },
      },
    ],
  };
  const crit804127 = auditarCriticasNfeEntrada({ extracao: nfe804127 });
  const critLub = crit804127.find((c) => c.codigo === 'PIS_COFINS_CST01_LUBRIFICANTE_2710');
  assert.ok(critLub);
  assert.equal(critLub.severidade, 'ALERTA');
  assert.ok(critLub.descricao.includes('443,41'));

  // Acoplamento no Demonstrativo 4 Pilares
  const demo = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe1359435,
    empresaDestinataria: { cnpj: '08808773000100', razaoSocial: 'BEBIDAS EDS LTDA', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
  });
  assert.ok(Array.isArray(demo.criticasEntrada) && demo.criticasEntrada.length > 0);
  assert.ok(demo.criticasEntrada.some((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10'));
});

// ============================================================================
// E2-V893-2: Paridade CFOP 1403 e CSOSN 500 / CST 60 em Entradas Internas ST
// ============================================================================
test('E2-V893-2: Todos os itens de 1359435 (5105/CST10) e 256626 (5403/CST10) resolvem CFOP 1403 e CSOSN 500 (SN) / CST 60 (Normal)', () => {
  assert.equal(
    resolverCfopEntradaEscrituracao({
      cfopEmitente: '5105',
      destinacao: 'revenda',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      cstIcms: '10',
      vIcmsSt: 50.95,
      finNFe: '1',
    }),
    '1403'
  );

  const nfe1359435 = criarNfe1359435Inab();
  const demo1359Sn = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe1359435,
    empresaDestinataria: { cnpj: '08808773000100', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
    destinacaoPadrao: 'comercializacao',
  });
  assert.equal(demo1359Sn.itens.length, 9);
  for (const it of demo1359Sn.itens) {
    assert.equal(it.cfopEntradaSugerido, '1403', `1359435 #${it.nItem} deve resolver CFOP 1403`);
    assert.equal(it.parametrizacaoSaidaErp.cstCsosnSaidaInternaB2C, '500', `1359435 #${it.nItem} SN deve usar CSOSN 500`);
    assert.equal(it.parametrizacaoSaidaErp.cstCsosnSaidaInternaB2B, '500');
  }

  const nfe256626 = criarNfe256626HugoCini();
  const demo256Sn = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe256626,
    empresaDestinataria: { cnpj: '08808773000100', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
    destinacaoPadrao: 'comercializacao',
  });
  assert.equal(demo256Sn.itens.length, 3);
  for (const it of demo256Sn.itens) {
    assert.equal(it.cfopEntradaSugerido, '1403', `256626 #${it.nItem} deve resolver CFOP 1403`);
    assert.equal(it.parametrizacaoSaidaErp.cstCsosnSaidaInternaB2C, '500');
  }

  // builder-de-para: zero 1102 e zero CST 10 ecoado para SN; CST 60 para Lucro Real
  for (const it of nfe1359435.itens) {
    const dpSn = construirItemDePara({
      trilha: 'ENTRADA_XML',
      descricaoProduto: it.xProd,
      ncmAtual: it.ncm,
      cestAtual: it.cest,
      regimeTributario: 'simples_nacional',
      crtDestinatario: '1',
      crtEmitente: '3',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      cfopAtual: it.cfop,
      cstOuCsosnAtual: '10',
      valorIcmsSt: it.tributos.vICMSST,
      stAplicada: true,
      finalidadeOperacao: 'revenda',
      dataFatoGerador: '2026-11-12',
    });
    assert.equal(dpSn.camposComparativos.find((c) => c.campo === 'CFOP')?.valorRecomendado, '1403');
    assert.equal(dpSn.camposComparativos.find((c) => c.campo === 'CST/CSOSN')?.valorRecomendado, '500');

    const dpLr = construirItemDePara({
      trilha: 'ENTRADA_XML',
      descricaoProduto: it.xProd,
      ncmAtual: it.ncm,
      cestAtual: it.cest,
      regimeTributario: 'lucro_real',
      crtDestinatario: '3',
      crtEmitente: '3',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      cfopAtual: it.cfop,
      cstOuCsosnAtual: '10',
      valorIcmsSt: it.tributos.vICMSST,
      stAplicada: true,
      finalidadeOperacao: 'revenda',
      dataFatoGerador: '2026-11-12',
    });
    assert.equal(dpLr.camposComparativos.find((c) => c.campo === 'CFOP')?.valorRecomendado, '1403');
    assert.equal(dpLr.camposComparativos.find((c) => c.campo === 'CST/CSOSN')?.valorRecomendado, '60');
  }
});

// ============================================================================
// E2-V893-3: Preservação de CEST por Subposição no Demonstrativo 4 Pilares
// ============================================================================
test('E2-V893-3: Preserva CEST específico por subposição (03.022.03, 03.021.03, 03.021.01, 03.010.01)', () => {
  const demo1359 = montarDemonstrativoIncidenciasEntrada({
    extracao: criarNfe1359435Inab(),
    empresaDestinataria: { cnpj: '08808773000100', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
    destinacaoPadrao: 'comercializacao',
  });
  assert.equal(demo1359.itens[0].parametrizacaoSaidaErp.cestSaida, '03.022.03'); // #1 2202.91.00
  assert.equal(demo1359.itens[2].parametrizacaoSaidaErp.cestSaida, '03.022.03'); // #3 2202.91.00
  assert.equal(demo1359.itens[1].parametrizacaoSaidaErp.cestSaida, '03.021.03'); // #2 2203.00.00
  assert.equal(demo1359.itens[4].parametrizacaoSaidaErp.cestSaida, '03.021.03'); // #5 2203.00.00
  assert.equal(demo1359.itens[7].parametrizacaoSaidaErp.cestSaida, '03.021.03'); // #8 2203.00.00
  assert.equal(demo1359.itens[5].parametrizacaoSaidaErp.cestSaida, '03.021.01'); // #6 2203.00.00

  const demo256 = montarDemonstrativoIncidenciasEntrada({
    extracao: criarNfe256626HugoCini(),
    empresaDestinataria: { cnpj: '08808773000100', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
    destinacaoPadrao: 'comercializacao',
  });
  assert.equal(demo256.itens[1].parametrizacaoSaidaErp.cestSaida, '03.010.01');
  assert.notEqual(demo256.itens[1].parametrizacaoSaidaErp.cestSaida, '03.007.00');
});

// ============================================================================
// E2-V893-4: Saneamento Semântico GASOSA (2202.10.00) + Bloqueio 22 → 90
// ============================================================================
test('E2-V893-4: GASOSA CINI em 2202.10.00 é ADERENTE, nunca sugere 90272011 e protege negativos', () => {
  const descricoesGasosa = [
    'GASOSA FRAMBOESA CINI 600 ML | 21,46',
    'GASOSA GUAR/ABACAXI CINI 600 ML | 21,46',
    'GASOSA LARANJA CINI 600 ML | 21,46',
  ];
  for (const desc of descricoesGasosa) {
    const res = avaliarAderenciaNcm(desc, '22021000', ds);
    assert.equal(res.statusAderencia, 'ADERENTE', `"${desc}" deve ser ADERENTE em 2202.10.00 (obtido ${res.statusAderencia}, score=${res.scoreAderencia})`);
    assert.ok(
      !res.candidatosRgi.some((c) => c.ncm.startsWith('90')),
      `"${desc}" jamais pode sugerir Capítulo 90 (ex.: 9027.20.11)`
    );
  }

  // Negativos protegidos (não podem ser capturados pela regra de refrigerante)
  const negSodaCaustica = avaliarSinaisNeshComerciais('SODA CAUSTICA 1KG ESCAMAS');
  assert.equal(negSodaCaustica.ncmsBonus.has('22021000'), false);

  const negCromatografo = avaliarSinaisNeshComerciais('CROMATOGRAFO DE FASE GASOSA LABORATORIO');
  assert.equal(negCromatografo.ncmsBonus.has('22021000'), false);

  assert.equal(avaliarSinaisNeshComerciais('GAS REFRIG. R134A').ncmsBonus.has('22021000'), false);
  assert.equal(avaliarSinaisNeshComerciais('SODA PEROLADA 1KG').ncmsBonus.has('22021000'), false);
  const energeticoGuarana = avaliarSinaisNeshComerciais('ENERGETICO GUARANA 473ML');
  assert.equal(energeticoGuarana.regrasAplicadas.some((r) => r.id === 'nesh_refrigerante'), false);
  assert.equal(energeticoGuarana.regrasAplicadas.some((r) => r.id === 'nesh_energetico'), true);
  const cervejaZero = avaliarSinaisNeshComerciais('CERVEJA ZERO LONG NECK 330ML');
  assert.equal(cervejaZero.ncmsBonus.has('22029100'), true);
  assert.equal(cervejaZero.prefixosExcluidos.has('2202'), false);
});

// ============================================================================
// E2-V893-5: Fronteira DEP-1 (zero imports node:*)
// ============================================================================
test('E2-V893-5: Fronteira DEP-1 preservada nos módulos criados/alterados da Etapa 2', async () => {
  const arquivos = [
    'lib/fiscal/auditoria-criticas-entrada.ts',
    'lib/cfop-resolver.ts',
    'lib/types/demonstrativo-incidencias.ts',
    'lib/fiscal/demonstrativo-incidencias-entrada.ts',
    'lib/fiscal/de-para/builder-de-para.ts',
    'lib/fiscal/glossario-nesh-comercial.ts',
    'lib/fiscal/aderencia-ncm.ts',
  ];
  for (const relPath of arquivos) {
    const src = await readFile(join(process.cwd(), relPath), 'utf8');
    assert.equal(
      /from\s+['"]node:/.test(src) || /require\s*\(\s*['"]node:/.test(src),
      false,
      `${relPath} não pode importar módulos node:* (DEP-1)`
    );
  }
});
