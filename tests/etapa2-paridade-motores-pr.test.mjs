/**
 * Suíte Etapa 2 — Paridade Entre Motores (`builder-de-para`, `cfop-resolver`, `custos` CPC 16),
 * Saneamento Semântico NCM (`aderencia-ncm` + `glossario-nesh-comercial`) e Pendências Normativas
 * (Split-brain M-6 `rules/icms-pr-matriz.json` + Res. SEFA nº 1.245/2025 `20.007.00` e `20.001.00`).
 *
 * 100% determinística, offline, zero Ollama/LLM, zero violações DEP-1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { resolverCestMvaSeguro } from '../lib/fiscal/cest-mva-resolver.ts';
import { verificarExclusaoStPr } from '../lib/engine/matriz-icms-pr.ts';
import { consultarMvaStPr } from '../lib/engine/tabelas-pr.ts';
import { auditarDifalCompletoEntradaPR } from '../lib/fiscal/difal-pr.ts';
import {
  construirItemDePara,
  fromAuditoriaEntrada,
} from '../lib/fiscal/de-para/index.ts';
import { resolverCfopEntradaEscrituracao } from '../lib/cfop-resolver.ts';
import {
  calcularCustoItemCPC16,
  consolidarCustosEntradaCPC16,
} from '../lib/custos.ts';
import { avaliarAderenciaNcm } from '../lib/fiscal/aderencia-ncm.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';
import {
  construirItemFiscalAuditado,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';

const ROOT = process.cwd();
let dsCache = null;
let marcoCache = null;
let reformaCache = null;

async function carregarBase() {
  if (dsCache) return { ds: dsCache, marco: marcoCache, reforma: reformaCache };
  const ler = async (rel) => JSON.parse(await fs.readFile(path.join(ROOT, rel), 'utf8'));
  const [records, hier, search, rules, reforma, frio, cest, marco] = await Promise.all([
    ler('public/data/ncm.json'),
    ler('public/data/hierarquia.json'),
    ler('public/data/search.json'),
    ler('public/data/regras.json'),
    ler('public/data/reforma.json'),
    ler('public/data/ncm-frio.json'),
    ler('public/data/cest.json'),
    ler('rules/marco-legal.json'),
  ]);
  const byD8 = new Map();
  for (const r of records) {
    const merged = Object.assign({}, r, frio[r.d8] || { cest: [], attrs: [] });
    byD8.set(merged.d8, merged);
    if (!byD8.has(merged.ncm)) byD8.set(merged.ncm, merged);
  }
  dsCache = {
    records: Array.from(new Set(records.map((r) => byD8.get(r.d8)))),
    byD8,
    hier,
    search,
    rules,
    cest,
  };
  marcoCache = marco;
  reformaCache = reforma;
  return { ds: dsCache, marco: marcoCache, reforma: reformaCache };
}

function campo(item, nome) {
  return item.camposComparativos.find((c) => c.campo === nome);
}

function criarCortag943189() {
  return {
    identificacao: {
      chaveAcesso: '35261200808396000521550010009431891000000010',
      numero: '943189',
      serie: '1',
      dataEmissao: '2026-12-10T10:00:00-03:00',
      ufEmitente: 'SP',
      finNFe: '1',
    },
    emitente: { cnpj: '00808396000521', nome: 'CORTAG INDUSTRIA', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI', uf: 'PR', crt: '1', ie: '2140106073' },
    itens: [
      { index: 1, cProd: '62431', xProd: 'BROCA DE ACO RAPIDO 2,0 mm', ncm: '82075011', cest: '0801300', cfop: '6101', uCom: 'PC', qCom: 10, vProd: 9.37, tributos: { cstIcms: '00', orig: 5, pICMS: 12, vICMS: 1.12, vIPI: 0.49 } },
      { index: 2, cProd: '62435', xProd: 'BROCA DE ACO RAPIDO 3,5 mm', ncm: '82075011', cest: '0801300', cfop: '6101', uCom: 'PC', qCom: 10, vProd: 14.34, tributos: { cstIcms: '00', orig: 5, pICMS: 12, vICMS: 1.72, vIPI: 0.75 } },
      { index: 3, cProd: '61538', xProd: 'CUNHA NIVELAMENTO SLIM', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'PC', qCom: 10, vProd: 1962.72, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 235.54, vIPI: 68.35 } },
      { index: 4, cProd: '61334', xProd: 'ESPACADOR NIVELADOR 1,0 mm ECO', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'PC', qCom: 10, vProd: 1129.13, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 135.51, vIPI: 41.26 } },
      { index: 5, cProd: '61534', xProd: 'ESPACADOR NIVELADOR SLIM 1,0 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'PC', qCom: 10, vProd: 740.27, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 88.83, vIPI: 24.06 } },
      { index: 6, cProd: '61535', xProd: 'ESPACADOR NIVELADOR SLIM 1,5 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'PC', qCom: 10, vProd: 740.27, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 88.83, vIPI: 24.06 } },
      { index: 7, cProd: '61536', xProd: 'ESPACADOR NIVELADOR SLIM 2,0 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'PC', qCom: 10, vProd: 2220.77, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 266.5, vIPI: 72.18 } },
      { index: 8, cProd: '60753', xProd: 'LAMINA DE SERRA CIRCULAR 185 mm', ncm: '82023100', cest: '0800700', cfop: '6102', uCom: 'PC', qCom: 10, vProd: 526.49, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 21.06, vIPI: 27.38 } },
      { index: 9, cProd: '63506', xProd: 'LIXADEIRA DE PAREDE E TETO 750W', ncm: '84672999', cest: '0801900', cfop: '6102', uCom: 'PC', qCom: 1, vProd: 1155.38, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 46.22, vIPI: 60.08 } },
      { index: 10, cProd: '60863', xProd: 'DISCO CORTE DIAMANTADO TURBO 110 mm', ncm: '68042119', cest: '0800300', cfop: '6102', uCom: 'PC', qCom: 10, vProd: 880.84, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 35.24, vIPI: 0 } },
      { index: 11, cProd: '63103', xProd: 'PU 40 HIBRIDO CORTAG 360G (BRANCO)', ncm: '35061090', cfop: '6102', uCom: 'PC', qCom: 10, vProd: 228.72, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 27.45, vIPI: 0 } },
      { index: 12, cProd: '62152', xProd: 'SUPORTE POLIURETANO DISCO POLIMENTO', ncm: '39269090', cest: '1002000', cfop: '6403', uCom: 'PC', qCom: 10, vProd: 327.63, tributos: { cstIcms: '10', orig: 1, pICMS: 4, vICMS: 13.11, vBCST: 759.13, pICMSST: 19.5, vICMSST: 134.92, pMVAST: 111.12, vIPI: 31.94 } },
      { index: 13, cProd: '63105', xProd: 'VEDA CALHA ACRILICO CORTAG 400G', ncm: '35069120', cfop: '6102', uCom: 'PC', qCom: 10, vProd: 203.04, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 24.36, vIPI: 0 } },
      { index: 14, cProd: '60864', xProd: 'LAMINA DE SERRA CIRCULAR 110 mm', ncm: '82023100', cest: '0800700', cfop: '6102', uCom: 'PC', qCom: 10, vProd: 855.75, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 34.23, vIPI: 44.5 } },
      { index: 15, cProd: '61825', xProd: 'DISCO DE CORTE INOX 115 mm', ncm: '68042211', cest: '0800300', cfop: '6102', uCom: 'PC', qCom: 10, vProd: 451.35, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 18.05, vIPI: 0 } },
      { index: 16, cProd: '62286', xProd: 'BROCA CONCRETO 4,0 mm', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'PC', qCom: 10, vProd: 23.07, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 0.92, vIPI: 1.2 } },
      { index: 17, cProd: '62289', xProd: 'BROCA CONCRETO 6,5 mm', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'PC', qCom: 10, vProd: 30.81, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 1.23, vIPI: 1.6 } },
      { index: 18, cProd: '61912', xProd: 'BROCA ACO RAPIDO 3,0 mm', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'PC', qCom: 10, vProd: 17.77, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 0.71, vIPI: 0.92 } },
      { index: 19, cProd: '60899', xProd: 'LAMINA DE SERRA CIRCULAR 150 mm', ncm: '82023100', cest: '0800700', cfop: '6102', uCom: 'PC', qCom: 10, vProd: 260.62, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 10.42, vIPI: 4.41 } },
    ],
  };
}

function criarLorenzetti3099864() {
  const itens = Array.from({ length: 20 }, (_, i) => {
    const ultimo = i === 19;
    const vProd = ultimo ? 1440.83 : 1300.0;
    const vIpi = ultimo ? 16.97 : 16.5;
    const vIcms = new DecimalHalfEven(vProd).mul(0.12).toDecimalPlaces(2).toNumber();
    const ncm = i % 3 === 0 ? '85161000' : i % 3 === 1 ? '85168010' : '85169000';
    return {
      index: i + 1,
      cProd: `LOR-${String(i + 1).padStart(2, '0')}`,
      xProd:
        ncm === '85161000'
          ? 'CHU MAXI BANHO LOREN COMFORT 220V'
          : ncm === '85168010'
          ? 'RES4T RESIST LORENZETTI 220V'
          : '086 DESVIADOR COMPLETO C/10',
      ncm,
      cest: '1200200',
      cfop: '6101',
      uCom: 'PC',
      qCom: 10,
      vProd,
      tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: vIcms, vIPI: vIpi, vICMSST: 0 },
    };
  });
  return {
    identificacao: {
      chaveAcesso: '35261061413282000143550010030998641000000010',
      numero: '3099864',
      serie: '1',
      dataEmissao: '2026-10-15T10:00:00-03:00',
      ufEmitente: 'SP',
      finNFe: '1',
    },
    emitente: { cnpj: '61413282000143', nome: 'LORENZETTI S/A', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI', uf: 'PR', crt: '1', ie: '2140106073' },
    itens,
  };
}

function criarLorenzetti3099866() {
  const valores = [180.0, 210.0, 240.0, 270.0, 300.0, 310.0, 316.75];
  const itens = valores.map((vProd, i) => {
    const ultimo = i === 6;
    return {
      index: i + 1,
      cProd: `BON-${String(i + 1).padStart(2, '0')}`,
      xProd: ultimo
        ? '086 DESVIADOR COMPLETO C/10'
        : i % 2 === 0
        ? 'DUCHA ELETRICA BONIFICADA'
        : 'RESIS BONIFICADA',
      ncm: ultimo ? '85169000' : i % 2 === 0 ? '85161000' : '85168010',
      cest: '1200200',
      cBenef: 'SP099090',
      cfop: '6910',
      uCom: 'PC',
      qCom: ultimo ? 10 : 8,
      vProd,
      infAdFisco: 'Bonificacao amparada por liminar judicial SP - nao recolhido ICMS',
      tributos: { cstIcms: '41', orig: 0, vICMS: 0, vICMSST: 0, cBenef: 'SP099090' },
    };
  });
  return {
    identificacao: {
      chaveAcesso: '35261061413282000143550010030998661000000010',
      numero: '3099866',
      serie: '1',
      dataEmissao: '2026-10-15T11:00:00-03:00',
      ufEmitente: 'SP',
      finNFe: '1',
    },
    emitente: { cnpj: '61413282000143', nome: 'LORENZETTI S/A', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI', uf: 'PR', crt: '1', ie: '2140106073' },
    itens,
  };
}

const EMPRESA_SN = {
  id: 'emp-alessi',
  cnpj: '80815574000157',
  razaoSocial: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA',
  uf: 'PR',
  regimeTributario: 'simples',
  crt: '1',
};

test('E2-1 Paridade Cortag 943189 (CRT 1 Revenda): CFOP 2403/2102, CSOSN 500/102, score 85% sem alerta, ST Art. 11 R$ 1.387,80 e CMV R$ 13.704,24', async () => {
  const { ds, marco, reforma } = await carregarBase();
  const nfe = criarCortag943189();
  const difal = auditarDifalCompletoEntradaPR(nfe, {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
  });
  const ctx = resolverContextoEmpresaNaData({ empresaAtiva: EMPRESA_SN, dataEmissao: '2026-12-10' });
  const itensAuditados = nfe.itens.map((it) =>
    construirItemFiscalAuditado({
      item: it,
      documento: { dhEmi: '2026-12-10', ufOrigem: 'SP', ufDestino: 'PR', emitCrt: '3' },
      contextoEmpresa: ctx,
      destinacao: 'revenda',
      opcoes: { marco, ds },
    })
  );

  // #3..#7 (3925.90.90 / 10.017.00): fora da ST em difal-pr E builder-de-para (CFOP 2102, CSOSN 102)
  const rel = fromAuditoriaEntrada(
    { itensAuditados, itensExtraidos: nfe.itens },
    {
      empresaRazaoSocial: EMPRESA_SN.razaoSocial,
      empresaCnpj: EMPRESA_SN.cnpj,
      regimeTributario: 'simples',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      dataFatoGerador: '2026-12-10',
      anoCalendario: 2026,
      marcoLegal: marco,
      reforma,
      ds,
    }
  );

  for (const cod of ['61538', '61334', '61534', '61535', '61536']) {
    const d = difal.itensDiagnostico[cod];
    assert.equal(d.cestDivergente, true);
    const dp = rel.itens.find((i) => i.codigoProduto === cod);
    assert.notEqual(dp.aliquotasVigentes.stStatus, 'SUJEITO_ST');
    assert.equal(campo(dp, 'CFOP').valorRecomendado, '2102');
    assert.equal(campo(dp, 'CST/CSOSN').valorRecomendado, '102');
  }

  // 11 ferramentas com ST Entrada Art. 11 -> CFOP 2403 e CSOSN 500 (zero CST 00 ecoado)
  const ferramentas = ['62431', '62435', '60753', '63506', '60863', '60864', '61825', '62286', '62289', '61912', '60899'];
  for (const cod of ferramentas) {
    const dp = rel.itens.find((i) => i.codigoProduto === cod);
    assert.equal(campo(dp, 'CFOP').valorRecomendado, '2403', `Ferramenta ${cod} deve gerar CFOP 2403`);
    assert.equal(campo(dp, 'CST/CSOSN').valorRecomendado, '500', `Ferramenta ${cod} deve gerar CSOSN 500`);
    assert.notEqual(campo(dp, 'CST/CSOSN').valorRecomendado, '00');
  }

  // #11 e #13 (3506): fora da ST sem falsa pendência de cobertura MVA-ST
  for (const cod of ['63103', '63105']) {
    const dp = rel.itens.find((i) => i.codigoProduto === cod);
    assert.notEqual(dp.aliquotasVigentes.stStatus, 'SUJEITO_ST');
    assert.equal(dp.coberturaTabelasPr.mvaStCoberto, true);
  }

  // Score exatamente 85% NÃO dispara ADERENCIA_SEMANTICA_NCM_BAIXA
  const dpScore85 = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'S85',
    descricaoProduto: 'BROCA DE ACO RAPIDO 2,0 mm',
    ncmAtual: '82075011',
    ncmRecomendado: '82075011',
    ncmValidoSiscomex: true,
    confiancaNcmPct: 85,
    regimeTributario: 'simples',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    cfopAtual: '2403',
    cstOuCsosnAtual: '00',
    cestAtual: '0801300',
    dataFatoGerador: '2026-12-10',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
    ds,
  });
  assert.ok(!dpScore85.ocorrencias.some((o) => o.codigo === 'ADERENCIA_SEMANTICA_NCM_BAIXA'));

  // Zero obrigação/ajuste EFD-ICMS/IPI / PR020216 para CRT 1 em todos os playbooks (menção apenas como dispensa legal)
  for (const dp of rel.itens) {
    for (const p of dp.playbookConformidade) {
      const txtPasso = `${p.acao} ${p.codigoAjusteEfd || ''} ${p.observacao || ''}`;
      assert.ok(
        !/PR020216|PR000092|PR020021|PR020170|Registros C100\/C170|\bE111\b|\bE115\b|Lançar ajuste de estorno/i.test(txtPasso),
        `Playbook SN ${dp.codigoProduto} vazou obrigação/ajuste EFD: ${txtPasso}`
      );
      if (/EFD-ICMS|EFD-Contribui/i.test(txtPasso)) {
        assert.ok(
          /dispensad[ao] de EFD|sem obrigação de EFD|Dispensa de EFD/i.test(txtPasso),
          `Playbook SN ${dp.codigoProduto} mencionou EFD fora de nota de dispensa: ${txtPasso}`
        );
      }
    }
  }

  // Totais calibrados da NF-e real 943189: vProd=11.778,34 | vIPI=403,18 | vICMS=1.051,05 | vST=134,92 | ST Art.11=1.387,80 -> CMV=13.704,24
  const sumField = (fn) =>
    nfe.itens.reduce((acc, it) => acc.plus(fn(it)), new DecimalHalfEven(0)).toDecimalPlaces(2).toNumber();
  assert.equal(sumField((it) => it.vProd), 11778.34);
  assert.equal(sumField((it) => it.tributos?.vIPI || 0), 403.18);
  assert.equal(sumField((it) => it.tributos?.vICMS || 0), 1051.05);
  assert.equal(sumField((it) => it.tributos?.vICMSST || 0), 134.92);
  assert.equal(difal.resumoDifalNota.totalIcmsStEntrada, 1387.80);

  const custos = nfe.itens.map((it) => {
    const d = difal.itensDiagnostico[it.cProd];
    return calcularCustoItemCPC16(it, {
      regime: 'simples',
      destinacao: 'comercializacao',
      dataFatoGerador: '2026-12-10',
      vIcmsStEntradaArt11: d?.valorIcmsStEntrada || 0,
    });
  });
  const totalCmv = custos.reduce((acc, c) => new DecimalHalfEven(acc).plus(c.custoTotalReal).toNumber(), 0);
  assert.equal(new DecimalHalfEven(totalCmv).toDecimalPlaces(2).toNumber(), 13704.24);
});

test('E2-2 Paridade Lorenzetti 3099864 (CRT 1 Revenda, 20 itens 12.002.00): CFOP 2403, CSOSN 500, CMV R$ 31.064,86 e abreviações 8516', async () => {
  const { ds, marco, reforma } = await carregarBase();
  const nfe = criarLorenzetti3099864();
  const difal = auditarDifalCompletoEntradaPR(nfe, {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
  });
  assert.equal(difal.resumoDifalNota.totalIcmsStEntrada, 4593.56);

  const custos = nfe.itens.map((it) =>
    calcularCustoItemCPC16(it, {
      regime: 'simples',
      destinacao: 'comercializacao',
      dataFatoGerador: '2026-10-15',
      vIcmsStEntradaArt11: difal.itensDiagnostico[it.cProd]?.valorIcmsStEntrada || 0,
    })
  );
  const cmvTotal = custos.reduce((acc, c) => new DecimalHalfEven(acc).plus(c.custoTotalReal).toNumber(), 0);
  assert.equal(new DecimalHalfEven(cmvTotal).toDecimalPlaces(2).toNumber(), 31064.86);

  const dp1 = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'LOR-01',
    descricaoProduto: 'CHU MAXI BANHO LOREN COMFORT 220V',
    ncmAtual: '85161000',
    ncmValidoSiscomex: true,
    regimeTributario: 'simples',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    cfopAtual: '6101',
    cstOuCsosnAtual: '00',
    cestAtual: '1200200',
    dataFatoGerador: '2026-10-15',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
    ds,
  });
  assert.equal(campo(dp1, 'CFOP').valorRecomendado, '2403');
  assert.equal(campo(dp1, 'CST/CSOSN').valorRecomendado, '500');

  // Abreviações industriais elétricas/hidráulicas (8516) retornam ADERENTE com score >= 85
  const abreviacoes = [
    ['RES LORENZETTI 220V', '85168010'],
    ['RESIS LOREN 127V', '85168010'],
    ['RES4T RESIST 220V', '85168010'],
    ['AQUEC VERSATIL 220V', '85161000'],
    ['CHU FUTURA 220V', '85161000'],
    ['DU LOREN COMFORT', '85161000'],
    ['MAXI BANHO ULTRA', '85161000'],
    ['086 DESVIADOR COMPLETO C/10', '85169000'],
  ];
  for (const [desc, ncm] of abreviacoes) {
    const ad = avaliarAderenciaNcm(desc, ncm, ds);
    assert.equal(ad.statusAderencia, 'ADERENTE', `"${desc}" (${ncm}) deveria ser ADERENTE, veio ${ad.statusAderencia} (${ad.scoreAderencia}%)`);
    assert.ok(ad.scoreAderencia >= 85, `"${desc}" (${ncm}) esperado score >= 85, veio ${ad.scoreAderencia}`);
    assert.ok(!ad.candidatosRgi.some((c) => c.ncm.startsWith('91')), `"${desc}" não pode sugerir Cap. 91`);
  }
});

test('E2-3 Paridade Lorenzetti 3099866 (CRT 1 Bonificação 6910 / CST 41 / SP099090 / 12.002.00): CFOP 2910, CSOSN 500, CMV R$ 533,48 e zero EFD/falso cBenef', async () => {
  const { ds, marco, reforma } = await carregarBase();
  const nfe = criarLorenzetti3099866();
  const difal = auditarDifalCompletoEntradaPR(nfe, {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
  });
  assert.equal(difal.resumoDifalNota.totalIcmsStEntrada, 533.48);

  const custos = nfe.itens.map((it) =>
    calcularCustoItemCPC16(it, {
      regime: 'simples',
      destinacao: 'comercializacao',
      dataFatoGerador: '2026-10-15',
      vIcmsStEntradaArt11: difal.itensDiagnostico[it.cProd]?.valorIcmsStEntrada || 0,
    })
  );
  const totalCmv = custos.reduce((acc, c) => new DecimalHalfEven(acc).plus(c.custoTotalReal).toNumber(), 0);
  assert.equal(new DecimalHalfEven(totalCmv).toDecimalPlaces(2).toNumber(), 533.48);
  assert.ok(
    custos[0].fundamentacaoLegal.some((f) => f.norma.includes('CPC 16') && f.explicacao.includes('bonificação')),
    'Deve explicitar justificativa de gratuidade CPC 16 Item 11'
  );

  // Item #7: 086 DESVIADOR COMPLETO C/10 (8516.90.00) JAMAIS reclassificado para 9110.90.00
  const adDesv = avaliarAderenciaNcm('086 DESVIADOR COMPLETO C/10', '85169000', ds);
  assert.equal(adDesv.statusAderencia, 'ADERENTE');
  assert.ok(!adDesv.candidatosRgi.some((c) => c.ncm.startsWith('9110')));

  const ctx = resolverContextoEmpresaNaData({ empresaAtiva: EMPRESA_SN, dataEmissao: '2026-10-15' });
  const itensAuditados = nfe.itens.map((it) =>
    construirItemFiscalAuditado({
      item: it,
      documento: { dhEmi: '2026-10-15', ufOrigem: 'SP', ufDestino: 'PR', emitCrt: '3' },
      contextoEmpresa: ctx,
      destinacao: 'revenda',
      opcoes: { marco, ds },
    })
  );
  for (const aud of itensAuditados) {
    assert.equal(aud.cfopEntrada, '2910', 'Bonificação 6910 deve preservar CFOP 2910 na entrada');
    assert.ok(!aud.alertasFiscais.some((a) => a.includes('tributação normal sem ST')));
  }

  const rel = fromAuditoriaEntrada(
    { itensAuditados, itensExtraidos: nfe.itens },
    {
      empresaRazaoSocial: EMPRESA_SN.razaoSocial,
      empresaCnpj: EMPRESA_SN.cnpj,
      regimeTributario: 'simples',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      dataFatoGerador: '2026-10-15',
      anoCalendario: 2026,
      marcoLegal: marco,
      reforma,
      ds,
    }
  );
  for (const dp of rel.itens) {
    assert.equal(campo(dp, 'CFOP').valorRecomendado, '2910');
    assert.equal(campo(dp, 'CST/CSOSN').valorRecomendado, '500');
    assert.equal(campo(dp, 'cBenef').valorAtual, 'SP099090');
    assert.ok(!dp.ocorrencias.some((o) => o.codigo === 'COBERTURA_PARCIAL_TABELAS_PR'));
    const txtOcor = dp.ocorrencias.map((o) => o.detalhe).join(' ');
    assert.ok(!txtOcor.includes('(não informado)'));
    for (const p of dp.playbookConformidade) {
      const txtPasso = `${p.acao} ${p.codigoAjusteEfd || ''} ${p.observacao || ''}`;
      assert.ok(
        !/PR020216|PR000092|PR020021|PR020170|Registros C100\/C170|\bE111\b|\bE115\b/i.test(txtPasso),
        `Playbook SN ${dp.codigoProduto} vazou ajuste EFD: ${txtPasso}`
      );
      if (/EFD-ICMS|EFD-Contribui/i.test(txtPasso)) {
        assert.ok(
          /dispensad[ao] de EFD|sem obrigação de EFD|Dispensa de EFD/i.test(txtPasso),
          `Playbook SN ${dp.codigoProduto} mencionou EFD fora de nota de dispensa: ${txtPasso}`
        );
      }
    }
  }
});

test('E2-4 Bonificação fora da ST (6910 / CST 41 não-ST): CFOP 2910, CSOSN 102, CMV R$ 0,00 com justificativa CPC 16 Item 11', async () => {
  const { ds, marco, reforma } = await carregarBase();
  assert.equal(
    resolverCfopEntradaEscrituracao({
      cfopEmitente: '6910',
      destinacao: 'revenda',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      statusSt: 'FORA_ANEXO_IX_PR',
    }),
    '2910'
  );
  const dp = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'BR-01',
    descricaoProduto: 'ADESIVO PROMOCIONAL BONIFICADO',
    ncmAtual: '49111090',
    ncmValidoSiscomex: true,
    regimeTributario: 'simples',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    cfopAtual: '6910',
    cstOuCsosnAtual: '41',
    dataFatoGerador: '2026-10-15',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
    ds,
  });
  assert.equal(campo(dp, 'CFOP').valorRecomendado, '2910');
  assert.equal(campo(dp, 'CST/CSOSN').valorRecomendado, '102');

  const custo = calcularCustoItemCPC16(
    { index: 1, cProd: 'BR-01', xProd: 'ADESIVO PROMOCIONAL', ncm: '49111090', cfop: '6910', uCom: 'UN', qCom: 10, vProd: 282.8, tributos: { cstIcms: '41', orig: 0, vICMS: 0, vICMSST: 0 } },
    { regime: 'simples', destinacao: 'comercializacao', dataFatoGerador: '2026-10-15', tPag: '90' }
  );
  assert.equal(custo.custoTotalReal, 0);
  assert.ok(custo.fundamentacaoLegal.some((f) => f.explicacao.includes('282.80') && f.explicacao.includes('CPC 16')));
});

test('E2-5 Recuperabilidade CRT 3 vs CRT 1 (Art. 16, CIAP 1/48, Art. 25 §11), CSOSN 102 pós-Antecipação e stRetidaIndevidamente', async () => {
  const { ds, marco, reforma } = await carregarBase();
  // 1) Item 8516 + 21.043.00 (orig=1, 4%, Revenda) -> CRT 1 soma Art. 16 no CMV e CSOSN 102; CRT 3 Art. 16 fora do CMV
  const item8516Excl = { index: 1, cProd: 'CH-1', xProd: 'CHALEIRA ELETRICA 1,7L', ncm: '85161000', cest: '2104300', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 1000, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 40, vICMSST: 0 } };
  const custoSn = calcularCustoItemCPC16(item8516Excl, {
    regime: 'simples',
    destinacao: 'comercializacao',
    dataFatoGerador: '2026-10-15',
    vAntecipacaoArt16: 155,
  });
  assert.equal(custoSn.custoTotalReal, 1155);
  assert.equal(custoSn.tributosNaoRecuperaveis.antecipacaoArt16, 155);

  const custoNormal = calcularCustoItemCPC16(item8516Excl, {
    regime: 'real',
    destinacao: 'comercializacao',
    anoBase: 2026,
    dataFatoGerador: '2026-10-15',
    vAntecipacaoArt16: 80,
  });
  assert.equal(custoNormal.impostosRecuperaveis.creditoAntecipacaoArt16, 80);
  assert.equal(custoNormal.tributosNaoRecuperaveis.antecipacaoArt16, undefined);

  const dpArt16Sn = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'CH-1',
    descricaoProduto: 'CHALEIRA ELETRICA 1,7L',
    ncmAtual: '85161000',
    cestAtual: '2104300',
    origemMercadoria: 1,
    cfopAtual: '6102',
    cstOuCsosnAtual: '00',
    regimeTributario: 'simples',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-10-15',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
    ds,
  });
  assert.equal(dpArt16Sn.aliquotasVigentes.stStatus, 'EXCLUIDO_ST_PR');
  assert.equal(campo(dpArt16Sn, 'CFOP').valorRecomendado, '2102');
  assert.equal(campo(dpArt16Sn, 'CST/CSOSN').valorRecomendado, '102');
  assert.ok(dpArt16Sn.playbookConformidade.some((p) => p.acao.includes('Arts. 19 e 21')));

  // 2) Ativo Imobilizado (2551) CRT 3 -> DIFAL recuperável CIAP 1/48 (PR020021)
  const custoAtivo = calcularCustoItemCPC16(
    { index: 1, cProd: 'AT-1', xProd: 'CADEIRA GIRATORIA', ncm: '94013900', cfop: '6551', uCom: 'UN', qCom: 1, vProd: 1000, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 120 } },
    { regime: 'real', destinacao: 'ativo_imobilizado', anoBase: 2026, dataFatoGerador: '2026-10-15', vDifalNaoRecuperavel: 93.17 }
  );
  assert.equal(custoAtivo.tributosNaoRecuperaveis.difal, 0);
  assert.equal(custoAtivo.impostosRecuperaveis.creditoDifalCiap, 93.17);
  assert.equal(custoAtivo.ciapInformativo?.codigoAjusteEfd, 'PR020021');
  assert.equal(custoAtivo.ciapInformativo?.creditoTotalBaseCiap, 213.17);

  // 3) ICMS-ST em insumo industrial (CRT 3 + industrialização) -> recuperável (Art. 25 § 11 RICMS/PR)
  const custoInd = calcularCustoItemCPC16(
    { index: 1, cProd: 'IN-1', xProd: 'INSUMO ST', ncm: '85168010', cfop: '6401', uCom: 'UN', qCom: 1, vProd: 1000, tributos: { cstIcms: '10', orig: 0, pICMS: 12, vICMS: 120, vICMSST: 150 } },
    { regime: 'real', destinacao: 'industrializacao', anoBase: 2026, dataFatoGerador: '2026-10-15' }
  );
  assert.equal(custoInd.tributosNaoRecuperaveis.icmsSt, 0);
  assert.equal(custoInd.impostosRecuperaveis.creditoIcmsStInsumo, 150);

  // 4) ST retida indevidamente em item EXCLUIDO_ST_PR -> bloqueia CSOSN 500 e alerta bitributação
  const dpIndevida = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'IND-1',
    descricaoProduto: 'CHALEIRA ELETRICA',
    ncmAtual: '85161000',
    cestAtual: '2104300',
    cfopAtual: '6403',
    cstOuCsosnAtual: '10',
    valorIcmsSt: 120,
    stAplicada: true,
    regimeTributario: 'simples',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-10-15',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
    ds,
  });
  assert.equal(campo(dpIndevida, 'CST/CSOSN').valorRecomendado, '102');
  assert.ok(dpIndevida.ocorrencias.some((o) => o.codigo === 'ST_APLICADA_NCM_EXCLUIDO_PR' && /bitributa/i.test(o.detalhe)));
});

test('E2-6 Split-brain M-6, Res. SEFA nº 1.245/2025 (20.007.00 / 20.001.00) e fronteira DEP-1', async () => {
  const matrizPr = JSON.parse(await fs.readFile(path.join(ROOT, 'rules/icms-pr-matriz.json'), 'utf8'));
  const dec6048 = matrizPr.exclusoes_st_pr.find((e) => e.decreto === 'DECRETO_6048_2024');
  assert.equal(dec6048.cestsExcluidosRegex, '^130(?:1[3-9]|2[0-8])\\d{2}$');
  assert.equal(verificarExclusaoStPr('30049099', '1301300', '2026-06-01').excluidoDaSt, true);
  assert.equal(verificarExclusaoStPr('30049099', '1300100', '2026-06-01').excluidoDaSt, false);

  // Res. SEFA nº 1.245/2025 vigente >= 2026-04-01 nos DOIS resolvers
  assert.equal(resolverCestMvaSeguro({ ncm: '33030010', cest: '2000700', uf: 'PR', dataFatoGerador: '2026-06-01' }).mvaOriginalPct, 47.77);
  assert.equal(consultarMvaStPr({ ncm: '33030010', cest: '2000700', dataFatoGerador: '2026-06-01' }).mvaOriginalPct, 47.77);
  assert.equal(resolverCestMvaSeguro({ ncm: '12119090', descricao: 'Henna em po', uf: 'PR', dataFatoGerador: '2026-06-01' }).mvaOriginalPct, 46.78);
  assert.equal(consultarMvaStPr({ ncm: '12119090', cest: '2000100', dataFatoGerador: '2026-06-01' }).mvaOriginalPct, 46.78);
  // Antes de 2026-04-01 preserva histórico 571/2019
  assert.equal(consultarMvaStPr({ ncm: '33030010', cest: '2000700', dataFatoGerador: '2026-03-31' }).mvaOriginalPct, 40.83);

  // Fronteira DEP-1
  for (const rel of [
    'lib/cfop-resolver.ts',
    'lib/custos.ts',
    'lib/fiscal/cest-mva-resolver.ts',
    'lib/fiscal/aderencia-ncm.ts',
    'lib/fiscal/glossario-nesh-comercial.ts',
    'lib/fiscal/de-para/builder-de-para.ts',
    'lib/fiscal/de-para/regras-desconformidade.ts',
    'lib/fiscal/de-para/aliquotas-vigentes.ts',
    'lib/fiscal/de-para/playbooks-conformidade.ts',
    'lib/fiscal/de-para/adaptadores.ts',
    'lib/types/de-para-fiscal.ts',
  ]) {
    const src = await fs.readFile(path.join(ROOT, rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src) && !/require\s*\(\s*['"]node:/.test(src), `Violação DEP-1 em ${rel}`);
  }
});

test('E2-7 Regressões @code-reviewer (3 Críticos + 6 Médios + Baixos)', async () => {
  const { ds, marco, reforma } = await carregarBase();

  // Crítico #1: 85169000 não força ADERENTE para descrição sem vínculo eletrotérmico
  const martelo = avaliarAderenciaNcm('MARTELO UNHA CABO MADEIRA', '85169000', ds);
  assert.notEqual(martelo.statusAderencia, 'ADERENTE');

  // Médio #5: tokens ambíguos (DU, RES, DUCHA HIGIENICA, FUTURA) não capturam 8516
  for (const [desc, ncm] of [
    ['DUCHA HIGIENICA METAL CROMADO', '84818019'],
    ['SABONETE DU CAMPO 90G', '34011190'],
    ['TINTA RES EPOXI CINZA', '32089010'],
  ]) {
    const r = avaliarAderenciaNcm(desc, ncm, ds);
    assert.ok(!r.candidatosRgi.some((c) => c.ncm.startsWith('8516')), `"${desc}" não pode sugerir 8516`);
  }

  // Crítico #2: impostosRecuperaveis.total fecha exatamente com seus campos sem dupla dedução no CMV
  const item8516 = { index: 1, cProd: 'CH-1', xProd: 'CHALEIRA ELETRICA 1,7L', ncm: '85161000', cest: '2104300', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 1000, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 40, vICMSST: 0 } };
  const cNorm = calcularCustoItemCPC16(item8516, { regime: 'real', destinacao: 'comercializacao', anoBase: 2026, dataFatoGerador: '2026-10-15', vAntecipacaoArt16: 80 });
  const somaRec = new DecimalHalfEven(cNorm.impostosRecuperaveis.creditoIcms)
    .plus(cNorm.impostosRecuperaveis.creditoPisCofins)
    .plus(cNorm.impostosRecuperaveis.creditoIpi)
    .plus(cNorm.impostosRecuperaveis.creditoAntecipacaoArt16 || 0)
    .plus(cNorm.impostosRecuperaveis.creditoDifalCiap || 0)
    .plus(cNorm.impostosRecuperaveis.creditoIcmsStInsumo || 0)
    .plus(cNorm.impostosRecuperaveis.creditoCbs)
    .plus(cNorm.impostosRecuperaveis.creditoIbs)
    .toDecimalPlaces(2)
    .toNumber();
  assert.equal(cNorm.impostosRecuperaveis.total, somaRec);
  assert.equal(cNorm.custoTotalReal, new DecimalHalfEven(1000).minus(cNorm.impostosRecuperaveis.creditoIcms).minus(cNorm.impostosRecuperaveis.creditoPisCofins).toDecimalPlaces(2).toNumber());

  // Crítico #3: sn_sublimite (CRT 2) NÃO é dispensado de EFD-ICMS/IPI nem recebe CSOSN
  const dpSub = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'SUB-1',
    descricaoProduto: 'PRODUTO TRIBUTADO NORMAL',
    ncmAtual: '39259090',
    cestAtual: '1001700',
    cfopAtual: '6101',
    cstOuCsosnAtual: '00',
    regimeTributario: 'sn_sublimite',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-10-15',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
    ds,
  });
  assert.equal(campo(dpSub, 'CST/CSOSN').valorRecomendado.length, 2);
  assert.ok(dpSub.playbookConformidade.some((p) => /EFD-ICMS\/IPI/i.test(p.acao) && !/dispensad/i.test(p.acao)));

  // Médio #4: consultarMvaStPr paridade Res. SEFA 1.245/2025 (96190000+2005000, 39269000 remove 1001900, 85161000 complementar)
  assert.equal(consultarMvaStPr({ ncm: '96190000', cest: '2005000', dataFatoGerador: '2026-06-01' }).mvaOriginalPct, 49.67);
  assert.equal(consultarMvaStPr({ ncm: '85161000', cest: '1200200', dataFatoGerador: '2026-10-15' }).sujeitoSt, true);
  assert.equal(consultarMvaStPr({ ncm: '35061090', dataFatoGerador: '2026-10-15' }).sujeitoSt, false);

  // Médio #7: SP099090 bonificação CST 41 em CRT 3 não dispara falso COBERTURA_PARCIAL_TABELAS_PR
  const dpSpCrt3 = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'BON-CRT3',
    descricaoProduto: 'DUCHA ELETRICA BONIFICADA',
    ncmAtual: '85161000',
    cestAtual: '1200200',
    cBenefAtual: 'SP099090',
    cfopAtual: '6910',
    cstOuCsosnAtual: '41',
    regimeTributario: 'real',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-10-15',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
    ds,
  });
  assert.ok(!dpSpCrt3.ocorrencias.some((o) => o.codigo === 'COBERTURA_PARCIAL_TABELAS_PR'));

  // Médio #8: verificarExclusaoStPr sem CEST em 85161000 evita exclusão precipitada
  assert.equal(verificarExclusaoStPr('85161000', undefined, '2026-10-15').excluidoDaSt, false);

  // Baixo #10: PENDENTE_CONFERENCIA_ANEXO_IX bloqueia conversão automática de 6403 -> 2403
  assert.equal(
    resolverCfopEntradaEscrituracao({
      cfopEmitente: '6403',
      destinacao: 'revenda',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      statusSt: 'PENDENTE_CONFERENCIA_ANEXO_IX',
    }),
    '2102'
  );
});
