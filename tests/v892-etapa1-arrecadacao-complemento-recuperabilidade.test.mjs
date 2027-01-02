/**
 * Suíte Etapa 1 (v8.9.2):
 *  - Catálogo de Arrecadação PR (`rules/arrecadacao-pr.json`) sem código de receita chumbado (`1015`)
 *  - Auditoria quantitativa de ICMS-ST retida na origem e complemento pelo adquirente PR
 *  - Controle de data de entrada física (`dataEntradaFisicaPR` vs. `dhEmi`, Art. 74 § 16 II / Dec. 11.314/2025)
 *  - Matriz de Recuperabilidade × Custo CPC 16 (`incidenciasTributarias` + `resumoIncidencias`)
 *  - Regra de invariante algébrica em `DecimalHalfEven` e fronteira DEP-1
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  apurarDifalEntradaPR,
  consultarFormaRecolhimentoPr,
} from '../lib/engine/difal-pr.ts';
import {
  auditarDifalCompletoEntradaPR,
  calcularPrazoRecolhimentoDifalPR,
  consolidarMultiplasNotasDifalPR,
} from '../lib/fiscal/difal-pr.ts';
import {
  calcularCustoItemCPC16,
  consolidarCustosEntradaCPC16,
} from '../lib/custos.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';

const ROOT = process.cwd();

function montarNfe938571(overrides = {}) {
  const base = {
    identificacao: {
      chaveAcesso: '35261100808396000521550010009385711260929327',
      numero: '938571',
      serie: '1',
      dataEmissao: '2026-11-25T22:26:50-03:00',
      naturezaOperacao: 'VENDA DE PRODUCAO',
      modelo: '55',
      tipoOperacao: '1',
      finNFe: '1',
      ufEmitente: 'SP',
    },
    emitente: { cnpj: '00808396000521', nome: 'CORTAG', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI', uf: 'PR', crt: '1', ie: '2140106073' },
    itens: [
      { index: 1, cProd: '62431', xProd: 'BROCA DE ACO RAPIDO 2,0 mm', ncm: '82075011', cest: '0801300', cfop: '6101', uCom: 'UN', qCom: 10, vProd: 9.37, tributos: { cstIcms: '00', orig: 5, pICMS: 12, vICMS: 1.12, vIPI: 0.49, vPIS: 0.14, vCOFINS: 0.63 } },
      { index: 2, cProd: '62435', xProd: 'BROCA DE ACO RAPIDO 3,5 mm', ncm: '82075011', cest: '0801300', cfop: '6101', uCom: 'UN', qCom: 10, vProd: 14.34, tributos: { cstIcms: '00', orig: 5, pICMS: 12, vICMS: 1.72, vIPI: 0.75, vPIS: 0.21, vCOFINS: 0.96 } },
      { index: 3, cProd: '61538', xProd: 'CUNHA NIVELAMENTO SLIM', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 120, vProd: 1592.72, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 191.13, vIPI: 51.76, vPIS: 23.13, vCOFINS: 106.52 } },
      { index: 4, cProd: '61334', xProd: 'ESPACADOR NIVELADOR 1,0 mm ECO', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 120, vProd: 759.08, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 91.09, vIPI: 24.67, vPIS: 11.02, vCOFINS: 50.77 } },
      { index: 5, cProd: '61534', xProd: 'ESPACADOR NIVELADOR SLIM 1,0 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 120, vProd: 740.27, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 88.83, vIPI: 24.06, vPIS: 10.75, vCOFINS: 49.51 } },
      { index: 6, cProd: '61535', xProd: 'ESPACADOR NIVELADOR SLIM 1,5 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 120, vProd: 740.27, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 88.83, vIPI: 24.06, vPIS: 10.75, vCOFINS: 49.51 } },
      { index: 7, cProd: '61536', xProd: 'ESPACADOR NIVELADOR SLIM 2,0 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 360, vProd: 2220.77, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 266.5, vIPI: 72.18, vPIS: 32.25, vCOFINS: 148.52 } },
      { index: 8, cProd: '60753', xProd: 'LAMINA DE SERRA CIRCULAR 185 mm', ncm: '82023100', cest: '0800700', cfop: '6102', uCom: 'UN', qCom: 20, vProd: 526.49, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 21.06, vIPI: 27.38, vPIS: 8.34, vCOFINS: 38.41 } },
      { index: 9, cProd: '63506', xProd: 'LIXADEIRA DE PAREDE E TETO 750W', ncm: '84672999', cest: '0801900', cfop: '6102', uCom: 'UN', qCom: 2, vProd: 1155.38, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 46.22, vIPI: 60.08, vPIS: 18.3, vCOFINS: 84.3 } },
      { index: 10, cProd: '63103', xProd: 'PU 40 HIBRIDO CORTAG 360G', ncm: '35061090', cfop: '6102', uCom: 'UN', qCom: 24, vProd: 228.72, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 27.45, vIPI: 0, vPIS: 3.32, vCOFINS: 15.3 } },
      { index: 11, cProd: '62152', xProd: 'SUPORTE POLIURETANO DISCO POLIMENTO', ncm: '39269090', cest: '1002000', cfop: '6403', uCom: 'UN', qCom: 24, vProd: 327.63, tributos: { cstIcms: '10', orig: 1, pICMS: 4, vICMS: 13.11, vBCST: 759.13, pICMSST: 19.5, vICMSST: 134.92, pMVAST: 111.12, vIPI: 31.94, vPIS: 5.19, vCOFINS: 23.9 } },
      { index: 12, cProd: '63105', xProd: 'VEDA CALHA ACRILICO CORTAG 400G', ncm: '35069120', cfop: '6102', uCom: 'UN', qCom: 24, vProd: 203.04, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 24.36, vIPI: 0, vPIS: 2.95, vCOFINS: 13.58 } },
      { index: 13, cProd: '60863', xProd: 'DISCO CORTE DIAMANTADO TURBO 110 mm', ncm: '68042119', cest: '0800300', cfop: '6102', uCom: 'UN', qCom: 50, vProd: 880.84, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 35.24, vIPI: 0, vPIS: 13.95, vCOFINS: 64.27 } },
      { index: 14, cProd: '60864', xProd: 'LAMINA DE SERRA CIRCULAR 110 mm', ncm: '82023100', cest: '0800700', cfop: '6102', uCom: 'UN', qCom: 100, vProd: 855.75, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 34.23, vIPI: 44.5, vPIS: 13.56, vCOFINS: 62.44 } },
      { index: 15, cProd: '61825', xProd: 'DISCO DE CORTE INOX 115 mm', ncm: '68042211', cest: '0800300', cfop: '6102', uCom: 'UN', qCom: 500, vProd: 451.35, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 18.05, vIPI: 0, vPIS: 7.15, vCOFINS: 32.93 } },
      { index: 16, cProd: '62286', xProd: 'BROCA CONCRETO 4,0 mm', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'UN', qCom: 10, vProd: 23.07, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 0.92, vIPI: 1.2, vPIS: 0.37, vCOFINS: 1.68 } },
      { index: 17, cProd: '62289', xProd: 'BROCA CONCRETO 6,5 mm', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'UN', qCom: 10, vProd: 30.81, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 1.23, vIPI: 1.6, vPIS: 0.49, vCOFINS: 2.25 } },
      { index: 18, cProd: '61912', xProd: 'BROCA ACO RAPIDO 3,0 mm', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'UN', qCom: 20, vProd: 17.77, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 0.71, vIPI: 0.92, vPIS: 0.28, vCOFINS: 1.3 } },
    ],
  };
  return { ...base, ...overrides };
}

function montarNfe943189() {
  return {
    identificacao: { chaveAcesso: '35261200808396000521550010009431891000000010', numero: '943189', serie: '1', dataEmissao: '2026-12-10T10:00:00-03:00', ufEmitente: 'SP', finNFe: '1' },
    emitente: { cnpj: '00808396000521', nome: 'CORTAG', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI', uf: 'PR', crt: '1', ie: '2140106073' },
    itens: [
      { index: 1, cProd: '62431', xProd: 'BROCA DE ACO RAPIDO 2,0 mm', ncm: '82075011', cest: '0801300', cfop: '6101', uCom: 'UN', qCom: 1, vProd: 9.37, tributos: { cstIcms: '00', orig: 5, pICMS: 12, vICMS: 1.12, vIPI: 0.49 } },
      { index: 2, cProd: '62435', xProd: 'BROCA DE ACO RAPIDO 3,5 mm', ncm: '82075011', cest: '0801300', cfop: '6101', uCom: 'UN', qCom: 1, vProd: 14.34, tributos: { cstIcms: '00', orig: 5, pICMS: 12, vICMS: 1.72, vIPI: 0.75 } },
      { index: 3, cProd: '61538', xProd: 'CUNHA NIVELAMENTO SLIM', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 1, vProd: 1962.72, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 235.54, vIPI: 68.35 } },
      { index: 4, cProd: '61334', xProd: 'ESPACADOR NIVELADOR 1,0 mm ECO', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 1, vProd: 1129.13, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 135.51, vIPI: 41.26 } },
      { index: 5, cProd: '61534', xProd: 'ESPACADOR NIVELADOR SLIM 1,0 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 1, vProd: 740.27, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 88.83, vIPI: 24.06 } },
      { index: 6, cProd: '61535', xProd: 'ESPACADOR NIVELADOR SLIM 1,5 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 1, vProd: 740.27, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 88.83, vIPI: 24.06 } },
      { index: 7, cProd: '61536', xProd: 'ESPACADOR NIVELADOR SLIM 2,0 mm', ncm: '39259090', cest: '1001700', cfop: '6101', uCom: 'UN', qCom: 1, vProd: 2220.77, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 266.5, vIPI: 72.18 } },
      { index: 8, cProd: '60753', xProd: 'LAMINA DE SERRA CIRCULAR 185 mm', ncm: '82023100', cest: '0800700', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 526.49, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 21.06, vIPI: 27.38 } },
      { index: 9, cProd: '63506', xProd: 'LIXADEIRA DE PAREDE E TETO 750W', ncm: '84672999', cest: '0801900', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 1155.38, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 46.22, vIPI: 60.08 } },
      { index: 10, cProd: '60863', xProd: 'DISCO CORTE DIAMANTADO TURBO 110 mm', ncm: '68042119', cest: '0800300', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 880.84, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 35.24, vIPI: 0 } },
      { index: 11, cProd: '63103', xProd: 'PU 40 HIBRIDO CORTAG 360G', ncm: '35061090', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 228.72, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 27.45, vIPI: 0 } },
      { index: 12, cProd: '62152', xProd: 'SUPORTE POLIURETANO DISCO POLIMENTO', ncm: '39269090', cest: '1002000', cfop: '6403', uCom: 'UN', qCom: 1, vProd: 327.63, tributos: { cstIcms: '10', orig: 1, pICMS: 4, vICMS: 13.11, vBCST: 759.13, pICMSST: 19.5, vICMSST: 134.92, pMVAST: 111.12, vIPI: 31.94 } },
      { index: 13, cProd: '63105', xProd: 'VEDA CALHA ACRILICO CORTAG 400G', ncm: '35069120', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 203.04, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 24.36, vIPI: 0 } },
      { index: 14, cProd: '60864', xProd: 'LAMINA DE SERRA CIRCULAR 110 mm', ncm: '82023100', cest: '0800700', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 855.75, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 34.23, vIPI: 44.5 } },
      { index: 15, cProd: '61825', xProd: 'DISCO DE CORTE INOX 115 mm', ncm: '68042211', cest: '0800300', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 451.35, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 18.05, vIPI: 0 } },
      { index: 16, cProd: '62286', xProd: 'BROCA CONCRETO 4,0 mm', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 23.07, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 0.92, vIPI: 1.2 } },
      { index: 17, cProd: '62289', xProd: 'BROCA CONCRETO 6,5 mm', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 30.81, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 1.23, vIPI: 1.6 } },
      { index: 18, cProd: '61912', xProd: 'BROCA ACO RAPIDO 3,0 mm', ncm: '82075011', cest: '0801300', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 17.77, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 0.71, vIPI: 0.92 } },
      { index: 19, cProd: '60899', xProd: 'LAMINA DE SERRA CIRCULAR 150 mm', ncm: '82023100', cest: '0800700', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 260.62, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 10.42, vIPI: 4.41 } },
    ],
  };
}

function montarNfe3099864() {
  const itens = Array.from({ length: 20 }, (_, i) => {
    const ultimo = i === 19;
    const vProd = ultimo ? 1440.83 : 1300.0;
    const vIpi = ultimo ? 16.97 : 16.5;
    const vIcms = new DecimalHalfEven(vProd).mul(0.12).toDecimalPlaces(2).toNumber();
    const ncm = i % 3 === 0 ? '85161000' : i % 3 === 1 ? '85168010' : '85169000';
    return {
      index: i + 1,
      cProd: `LOR-${String(i + 1).padStart(2, '0')}`,
      xProd: ncm === '85161000' ? 'DUCHA ELETRICA' : ncm === '85168010' ? 'RESISTENCIA ELETRICA' : 'PARTE CHUVEIRO',
      ncm,
      cest: '1200200',
      cfop: '6101',
      uCom: 'UN',
      qCom: 1,
      vProd,
      tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: vIcms, vIPI: vIpi, vICMSST: 0 },
    };
  });
  return {
    identificacao: { chaveAcesso: '35261061413282000143550010030998641000000010', numero: '3099864', serie: '1', dataEmissao: '2026-10-15T10:00:00-03:00', ufEmitente: 'SP', finNFe: '1' },
    emitente: { cnpj: '61413282000143', nome: 'LORENZETTI', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI', uf: 'PR', crt: '1', ie: '2140106073' },
    itens,
  };
}

function montarNfe3099866() {
  const valores = [180.0, 210.0, 240.0, 270.0, 300.0, 310.0, 316.75];
  const itens = valores.map((vProd, i) => ({
    index: i + 1,
    cProd: `BON-${String(i + 1).padStart(2, '0')}`,
    xProd: i % 2 === 0 ? 'DUCHA ELETRICA BONIFICADA' : 'RESISTENCIA BONIFICADA',
    ncm: i % 2 === 0 ? '85161000' : '85168010',
    cest: '1200200',
    cfop: '6910',
    uCom: 'UN',
    qCom: 1,
    vProd,
    tributos: { cstIcms: '41', orig: 0, vICMS: 0, vICMSST: 0 },
  }));
  return {
    identificacao: { chaveAcesso: '35261061413282000143550010030998661000000010', numero: '3099866', serie: '1', dataEmissao: '2026-10-15T11:00:00-03:00', ufEmitente: 'SP', finNFe: '1' },
    emitente: { cnpj: '61413282000143', nome: 'LORENZETTI', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI', uf: 'PR', crt: '1', ie: '2140106073' },
    itens,
  };
}

function conferirInvarianteCpc16(itemCusto, ehBonificacao = false) {
  const somaImp = (itemCusto.incidenciasTributarias || []).reduce(
    (acc, inc) => acc.plus(ehBonificacao ? Math.max(0, inc.impactoNoCmv) : inc.impactoNoCmv),
    new DecimalHalfEven(0)
  );
  const esperado = ehBonificacao
    ? new DecimalHalfEven(itemCusto.freteSeguroOutros).plus(somaImp).toDecimalPlaces(2).toNumber()
    : new DecimalHalfEven(itemCusto.valorBruto)
        .minus(itemCusto.descontoIncondicional)
        .plus(itemCusto.freteSeguroOutros)
        .plus(somaImp)
        .toDecimalPlaces(2)
        .toNumber();
  assert.equal(
    itemCusto.custoTotalReal,
    esperado,
    `Invariante CPC 16 quebrada no item ${itemCusto.cProd}: esperado ${esperado}, obtido ${itemCusto.custoTotalReal}`
  );
}

test('E1-V892-1 Catálogo rules/arrecadacao-pr.json e consultarFormaRecolhimentoPr sem código 1015 chumbado', async () => {
  const raw = await fs.readFile(path.join(ROOT, 'rules/arrecadacao-pr.json'), 'utf8');
  assert.ok(!raw.includes('1015'), 'rules/arrecadacao-pr.json não pode conter o código 1015');
  const json = JSON.parse(raw);
  assert.equal(json.regras.length, 10, 'Deve conter exatamente 5 rubricas × 2 regimeGrupo');

  for (const r of json.regras) {
    assert.equal(r.codigoReceita, null);
    assert.equal(r.statusCodigoReceita, 'CONFERIR_PORTAL_SEFA_PR');
  }

  const rubricas = [
    'ICMS_ST_ENTRADA_ART11',
    'ICMS_ST_COMPLEMENTO_ORIGEM',
    'ANTECIPACAO_ART16_4PCT',
    'DIFAL_BASE_DUPLA_USO_ATIVO',
    'FECOP_2PCT_ANEXO_XII',
  ];
  for (const trib of rubricas) {
    const sn1 = consultarFormaRecolhimentoPr(trib, 1);
    const sn4 = consultarFormaRecolhimentoPr(trib, 4);
    assert.equal(sn1.regimeGrupo, 'CRT_1_SIMPLES');
    assert.equal(sn1.foraDoDas, true);
    assert.equal(sn1.declaracao, 'DeSTDA');
    assert.equal(sn4.regimeGrupo, 'CRT_1_SIMPLES');

    const n2 = consultarFormaRecolhimentoPr(trib, 2);
    const n3 = consultarFormaRecolhimentoPr(trib, 3);
    assert.equal(n2.regimeGrupo, 'CRT_2_3_NORMAL_ESTADUAL');
    assert.equal(n2.declaracao, 'EFD-ICMS/IPI');
    assert.equal(n3.regimeGrupo, 'CRT_2_3_NORMAL_ESTADUAL');
  }
});

test('E1-V892-2 Auditoria quantitativa de ICMS-ST retida na origem e complemento (conforme, a menor, a maior, excluído, sem MVA e CST 60)', () => {
  // 1) Conforme (134,92)
  const diagConf = apurarDifalEntradaPR({
    nItem: 11,
    cProd: '62152',
    xProd: 'SUPORTE POLIURETANO',
    ncm: '39269090',
    cest: '1002000',
    cfop: '6403',
    cstIcms: '10',
    origemMercadoria: 1,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-11-25',
    vProd: 327.63,
    vIpi: 31.94,
    pIcmsOrigemPct: 4,
    vIcmsOrigem: 13.11,
    vIcmsStDestacado: 134.92,
  });
  assert.equal(diagConf.statusRetencaoOrigem, 'RETENCAO_ORIGEM_CONFORME');
  assert.equal(diagConf.valorStEsperadoOrigem, 134.92);
  assert.equal(diagConf.valorStRetidoXml, 134.92);
  assert.equal(diagConf.diferencaStOrigem, 0);
  assert.equal(diagConf.valorComplementoStEntrada, 0);
  assert.equal(diagConf.exigeRecolhimento, false);

  // 2) A menor (simulado 100,00 -> complemento 34,92 sem dupla contagem)
  const nfeMenor = montarNfe938571();
  nfeMenor.itens = [
    {
      ...nfeMenor.itens[10],
      tributos: { ...nfeMenor.itens[10].tributos, vICMSST: 100.0 },
    },
  ];
  const resMenor = auditarDifalCompletoEntradaPR(nfeMenor, {
    crtDestinatario: 1,
    destinacaoPadrao: 'comercializacao',
  });
  const dMenor = resMenor.itensDiagnostico['62152'];
  assert.equal(dMenor.statusRetencaoOrigem, 'RETENCAO_ORIGEM_A_MENOR');
  assert.equal(dMenor.valorComplementoStEntrada, 34.92);
  assert.equal(dMenor.valorIcmsStEntrada, 0);
  assert.equal(dMenor.exigeRecolhimento, true);
  assert.equal(dMenor.modalidade, 'ICMS_ST_ENTRADA_ART11');
  assert.equal(dMenor.formaRecolhimento?.tributo, 'ICMS_ST_COMPLEMENTO_ORIGEM');
  assert.match(dMenor.fundamentacaoLegal, /11\.580\/1996.*Art\. 21/);
  assert.equal(resMenor.resumoDifalNota.totalIcmsStEntrada, 0);
  assert.equal(resMenor.resumoDifalNota.totalComplementoStEntrada, 34.92);
  assert.equal(resMenor.resumoDifalNota.totalGeralRecolher, 34.92);
  assert.equal(resMenor.resumoDifalNota.totalDebitoEstadual, 34.92);
  assert.equal(resMenor.demonstrativoDifalPR.somatorio.totalComplementoStEntrada, 34.92);
  assert.equal(resMenor.demonstrativoDifalPR.somatorio.totalDifalGeral, 34.92);

  // 3) A maior (simulado 150,00 -> alerta restituição, complemento 0)
  const diagMaior = apurarDifalEntradaPR({
    ncm: '39269090',
    cest: '1002000',
    cfop: '6403',
    cstIcms: '10',
    origemMercadoria: 1,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-11-25',
    vProd: 327.63,
    vIpi: 31.94,
    pIcmsOrigemPct: 4,
    vIcmsOrigem: 13.11,
    vIcmsStDestacado: 150.0,
  });
  assert.equal(diagMaior.statusRetencaoOrigem, 'RETENCAO_ORIGEM_A_MAIOR');
  assert.equal(diagMaior.valorComplementoStEntrada, 0);
  assert.equal(diagMaior.exigeRecolhimento, false);
  assert.ok(diagMaior.alertasAuditoria?.some((a) => /restitui|ressarcimento/i.test(a)));

  // 4) Excluído da ST (8516.10.00 + 21.043.00)
  const diagExcl = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '2104300',
    cfop: '6403',
    cstIcms: '10',
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-11-25',
    vProd: 1000,
    vIcmsStDestacado: 150,
  });
  assert.equal(diagExcl.statusRetencaoOrigem, 'RETENCAO_INDEVIDA_ITEM_EXCLUIDO');
  assert.equal(diagExcl.stRetidaIndevidamente, true);

  // 5) Sem MVA na tabela local
  const diagSemMva = apurarDifalEntradaPR({
    ncm: '49111090',
    cfop: '6403',
    cstIcms: '10',
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-11-25',
    vProd: 500,
    vIcmsStDestacado: 80,
  });
  assert.equal(diagSemMva.statusRetencaoOrigem, 'NAO_AUDITAVEL_SEM_MVA');
  assert.equal(diagSemMva.valorComplementoStEntrada, 0);

  // 6) CST 60 sem vICMSST
  const diagCst60 = apurarDifalEntradaPR({
    ncm: '73181500',
    cfop: '6403',
    cstIcms: '60',
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-11-25',
    vProd: 500,
    vIcmsStDestacado: 0,
  });
  assert.equal(diagCst60.statusRetencaoOrigem, 'ST_ANTERIOR_CST60');
});

test('E1-V892-3 Controle de dataEntradaFisicaPR vs dhEmi na NF-e 938571 (25/11/2026)', () => {
  const nfe = montarNfe938571();

  // Omitida: mantém compatibilidade legada 03/01/2027 com alerta de virada de mês
  const rSem = auditarDifalCompletoEntradaPR(nfe, {
    crtDestinatario: 1,
    destinacaoPadrao: 'comercializacao',
  });
  assert.equal(rSem.demonstrativoDifalPR.prazoRecolhimento.origemDataPrazo, 'ESTIMADA_POR_DHEMI_CONFIRMAR_ENTRADA');
  assert.equal(rSem.demonstrativoDifalPR.prazoRecolhimento.dataVencimentoFormatada, '03/01/2027');
  assert.ok(rSem.demonstrativoDifalPR.alertas.some((a) => a.includes('DATA_ENTRADA_NAO_INFORMADA_VIRADA_MES')));

  // 2026-11-28 -> competência 11/2026, DeSTDA 28/12/2026, guia 04/01/2027 (domingo -> segunda!)
  const rNov = auditarDifalCompletoEntradaPR(nfe, {
    crtDestinatario: 1,
    destinacaoPadrao: 'comercializacao',
    dataEntradaFisicaPR: '2026-11-28',
  });
  assert.equal(rNov.demonstrativoDifalPR.prazoRecolhimento.origemDataPrazo, 'DATA_ENTRADA_FISICA_INFORMADA');
  assert.equal(rNov.demonstrativoDifalPR.prazoRecolhimento.competenciaApuracao, '11/2026');
  assert.equal(rNov.demonstrativoDifalPR.prazoRecolhimento.vencimentoDestda, '28/12/2026');
  assert.equal(rNov.demonstrativoDifalPR.prazoRecolhimento.dataVencimentoFormatada, '04/01/2027');
  assert.equal(rNov.demonstrativoDifalPR.prazoRecolhimento.prorrogadoDiaUtil, true);

  // 2026-12-02 -> competência 12/2026, DeSTDA 28/01/2027, guia 03/02/2027
  const rDez = auditarDifalCompletoEntradaPR(nfe, {
    crtDestinatario: 1,
    destinacaoPadrao: 'comercializacao',
    dataEntradaFisicaPR: '2026-12-02',
  });
  assert.equal(rDez.demonstrativoDifalPR.prazoRecolhimento.origemDataPrazo, 'DATA_ENTRADA_FISICA_INFORMADA');
  assert.equal(rDez.demonstrativoDifalPR.prazoRecolhimento.competenciaApuracao, '12/2026');
  assert.equal(rDez.demonstrativoDifalPR.prazoRecolhimento.vencimentoDestda, '28/01/2027');
  assert.equal(rDez.demonstrativoDifalPR.prazoRecolhimento.dataVencimentoFormatada, '03/02/2027');
  assert.equal(rDez.demonstrativoDifalPR.prazoRecolhimento.prorrogadoDiaUtil, false);

  // Helper direto também valida prorrogação
  const p = calcularPrazoRecolhimentoDifalPR('2026-11-25', 'simples_nacional', true, {
    temStAnexoIx: true,
    dataEntradaFisicaPR: '2026-11-28',
  });
  assert.equal(p.dataVencimento, '2027-01-04');
  assert.equal(p.vencimentoDestda, '28/12/2026');
});

test('E1-V892-4 Fechamento das 3 NF-es reais (938571 / 943189 / 3099864) + invariante CPC 16', () => {
  const nfe938 = montarNfe938571();
  const nfe943 = montarNfe943189();
  const nfe864 = montarNfe3099864();

  const r938 = auditarDifalCompletoEntradaPR(nfe938, { crtDestinatario: 1, destinacaoPadrao: 'comercializacao' });
  const r943 = auditarDifalCompletoEntradaPR(nfe943, { crtDestinatario: 1, destinacaoPadrao: 'comercializacao' });
  const r864 = auditarDifalCompletoEntradaPR(nfe864, { crtDestinatario: 1, destinacaoPadrao: 'comercializacao' });

  const cons = consolidarMultiplasNotasDifalPR([
    r938.demonstrativoDifalPR,
    r943.demonstrativoDifalPR,
    r864.demonstrativoDifalPR,
  ]);
  assert.equal(cons.qtdItensStEntradaArt11, 41);
  assert.equal(cons.qtdItensAnalisados, 57);
  assert.equal(cons.totalIcmsStEntrada, 7284.67);
  assert.equal(cons.totalStRetidoConforme, 269.84);
  assert.equal(cons.totalComplementoStEntrada, 0);

  // Custos CPC 16 item a item + invariante algébrica
  const apurarCmv = (nfe, res) => {
    let total = new DecimalHalfEven(0);
    for (const it of nfe.itens) {
      const d = res.itensDiagnostico[String(it.index)];
      const c = calcularCustoItemCPC16(it, {
        regime: 'simples',
        destinacao: 'comercializacao',
        anoBase: 2026,
        vIcmsStEntradaArt11: d?.valorIcmsStEntrada ?? 0,
        vComplementoStEntrada: d?.valorComplementoStEntrada ?? 0,
        vAntecipacaoArt16: d?.valorAntecipacaoArt16 ?? 0,
      });
      conferirInvarianteCpc16(c, false);
      total = total.plus(c.custoTotalReal);
    }
    return total.toDecimalPlaces(2).toNumber();
  };

  assert.equal(apurarCmv(nfe938, r938), 12581.49);
  assert.equal(apurarCmv(nfe943, r943), 13704.24);
  assert.equal(apurarCmv(nfe864, r864), 31064.86);
});

test('E1-V892-5 Recuperabilidade CRT 1 vs CRT 3 Lucro Real (8516.10.00 / 21.043.00 a 4%) e bonificação 3099866', () => {
  const itemChaleira = {
    index: 1,
    cProd: 'CHAL-01',
    xProd: 'CHALEIRA ELETRICA IMPORTADA',
    ncm: '85161000',
    cest: '2104300',
    cfop: '6102',
    uCom: 'UN',
    qCom: 10,
    vProd: 1000,
    tributos: {
      cstIcms: '00',
      orig: 1,
      pICMS: 4,
      vICMS: 40,
      cstPis: '01',
      pPIS: 1.65,
      vPIS: 15.84,
      cstCofins: '01',
      pCOFINS: 7.6,
      vCOFINS: 72.96,
      vIBS: 1,
      vCBS: 9,
    },
  };

  const diagSn = apurarDifalEntradaPR({
    ncm: itemChaleira.ncm,
    cest: itemChaleira.cest,
    cfop: itemChaleira.cfop,
    cstIcms: '00',
    origemMercadoria: 1,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
    vProd: 1000,
    pIcmsOrigemPct: 4,
    vIcmsOrigem: 40,
  });
  assert.equal(diagSn.valorAntecipacaoArt16, 155);
  const relSn = consolidarCustosEntradaCPC16([itemChaleira], {
    regime: 'simples',
    destinacao: 'comercializacao',
    anoBase: 2026,
    vAntecipacaoArt16: diagSn.valorAntecipacaoArt16,
  });
  conferirInvarianteCpc16(relSn.itens[0], false);
  const incAntSn = relSn.itens[0].incidenciasTributarias.find((i) => i.codigoTributo === 'ANTECIPACAO_ART16');
  assert.equal(incAntSn.classificacao, 'CUSTO_CMV');
  assert.equal(incAntSn.impactoNoCmv, 155);
  assert.equal(relSn.itens[0].incidenciasTributarias.find((i) => i.codigoTributo === 'ICMS_PROPRIO_XML').impactoNoCmv, 0);
  assert.equal(relSn.itens[0].incidenciasTributarias.find((i) => i.codigoTributo === 'IBS_XML').classificacao, 'NEUTRO_2026');
  assert.equal(relSn.resumoIncidencias.totalNeutro2026, 10);

  const diagLr = apurarDifalEntradaPR({
    ncm: itemChaleira.ncm,
    cest: itemChaleira.cest,
    cfop: itemChaleira.cfop,
    cstIcms: '00',
    origemMercadoria: 1,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 3,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
    vProd: 1000,
    pIcmsOrigemPct: 4,
    vIcmsOrigem: 40,
  });
  assert.equal(diagLr.valorAntecipacaoArt16, 80);
  const relLr = consolidarCustosEntradaCPC16([itemChaleira], {
    regime: 'real',
    destinacao: 'comercializacao',
    anoBase: 2026,
    vAntecipacaoArt16: diagLr.valorAntecipacaoArt16,
  });
  conferirInvarianteCpc16(relLr.itens[0], false);
  assert.equal(relLr.itens[0].incidenciasTributarias.find((i) => i.codigoTributo === 'ANTECIPACAO_ART16').classificacao, 'RECUPERAVEL');
  assert.equal(relLr.itens[0].incidenciasTributarias.find((i) => i.codigoTributo === 'ANTECIPACAO_ART16').impactoNoCmv, 0);
  assert.equal(relLr.itens[0].incidenciasTributarias.find((i) => i.codigoTributo === 'ICMS_PROPRIO_XML').impactoNoCmv, -40);
  assert.equal(relLr.itens[0].incidenciasTributarias.find((i) => i.codigoTributo === 'PIS_XML').classificacao, 'RECUPERAVEL');
  assert.equal(relLr.itens[0].incidenciasTributarias.find((i) => i.codigoTributo === 'COFINS_XML').classificacao, 'RECUPERAVEL');

  // Bonificação 3099866: CMV = 533,48 (ST Entrada não recuperável)
  const nfeBon = montarNfe3099866();
  const resBon = auditarDifalCompletoEntradaPR(nfeBon, {
    crtDestinatario: 1,
    destinacaoPadrao: 'comercializacao',
  });
  let totalBonCmv = new DecimalHalfEven(0);
  for (const it of nfeBon.itens) {
    const d = resBon.itensDiagnostico[String(it.index)];
    const c = calcularCustoItemCPC16(it, {
      regime: 'simples',
      destinacao: 'comercializacao',
      anoBase: 2026,
      vIcmsStEntradaArt11: d?.valorIcmsStEntrada ?? 0,
    });
    conferirInvarianteCpc16(c, true);
    totalBonCmv = totalBonCmv.plus(c.custoTotalReal);
  }
  assert.equal(totalBonCmv.toDecimalPlaces(2).toNumber(), 533.48);
});

test('E1-V892-6 Fronteira DEP-1: zero imports node:* nos módulos alterados', async () => {
  const alvos = [
    'lib/types/motor-tributario.ts',
    'lib/types/item-fiscal-auditado.ts',
    'lib/engine/difal-pr.ts',
    'lib/fiscal/difal-pr.ts',
    'lib/custos.ts',
  ];
  for (const rel of alvos) {
    const src = await fs.readFile(path.join(ROOT, rel), 'utf8');
    assert.ok(
      !/from\s+['"]node:/.test(src) && !/require\s*\(\s*['"]node:/.test(src),
      `Violação DEP-1 encontrada em ${rel}`
    );
  }
});

test('E1-V892-7 Regressões @code-reviewer: vFCPST separado, data inválida, CRT 3 E210/E250, NaN/negativo, FECOP e industrialização/ativo/uso_consumo', () => {
  // 1) ST com vFCPST separado (MÉDIO #1): FECOP 2% não gera falso complemento
  const diagFcpSep = apurarDifalEntradaPR({
    ncm: '39269090',
    cest: '1002000',
    cfop: '6403',
    cstIcms: '10',
    origemMercadoria: 1,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-11-25',
    vProd: 327.63,
    vIpi: 31.94,
    pIcmsOrigemPct: 4,
    vIcmsOrigem: 13.11,
    aliqInternaPrOverridePct: 17.5,
    aliqFecopPrOverridePct: 2,
    // Total intra+FECOP = 19,5% -> ST esperada total = 134,92 (vICMSST 119,74 + vFCPST 15,18)
    vIcmsStDestacado: 119.74,
    vFcpStDestacado: 15.18,
  });
  assert.equal(diagFcpSep.statusRetencaoOrigem, 'RETENCAO_ORIGEM_CONFORME');
  assert.equal(diagFcpSep.valorComplementoStEntrada, 0);

  // 2) dataEntradaFisicaPR inválida ("31/02/2026") não ativa DATA_ENTRADA_FISICA_INFORMADA (MÉDIO #3)
  const prazoInv = calcularPrazoRecolhimentoDifalPR('2026-11-25', 'simples_nacional', true, {
    temStAnexoIx: true,
    dataEntradaFisicaPR: '31/02/2026',
  });
  assert.equal(prazoInv.origemDataPrazo, 'ESTIMADA_POR_DHEMI_CONFIRMAR_ENTRADA');
  assert.equal(prazoInv.dataVencimento, '2027-01-03');

  // 3) Complemento ST em CRT 3 -> codigosEfd ['E210', 'E250'] e baseCalculoTributo > 0 (BAIXO #6)
  const nfeCompCrt3 = montarNfe938571();
  nfeCompCrt3.itens = [
    { ...nfeCompCrt3.itens[10], tributos: { ...nfeCompCrt3.itens[10].tributos, vICMSST: 100.0 } },
  ];
  const rCompCrt3 = auditarDifalCompletoEntradaPR(nfeCompCrt3, {
    crtDestinatario: 3,
    destinacaoPadrao: 'comercializacao',
  });
  const itCompCrt3 = rCompCrt3.demonstrativoDifalPR.itens[0];
  assert.equal(itCompCrt3.statusRetencaoOrigem, 'RETENCAO_ORIGEM_A_MENOR');
  assert.deepEqual(itCompCrt3.codigosEfd, ['E210', 'E250']);
  assert.ok((itCompCrt3.baseCalculoTributo ?? 0) > 0);

  // 4) Guarda contra NaN / negativo (MÉDIO #4)
  const diagNeg = apurarDifalEntradaPR({
    ncm: '49111090',
    cfop: '6403',
    cstIcms: '10',
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-11-25',
    vProd: 500,
    vIcmsStDestacado: -50,
  });
  assert.equal(diagNeg.valorStRetidoXml, 0);

  // 5) Invariante CPC 16 em bordas: uso_consumo, ativo_imobilizado (CIAP 1/48), industrialização (ST insumo), vFecopEntrada, vprodIncluiIbsCbs 2027
  const itemBase = {
    index: 1,
    cProd: 'BORD-1',
    xProd: 'EQUIPAMENTO INDUSTRIAL',
    ncm: '84713012',
    cfop: '6551',
    uCom: 'UN',
    qCom: 1,
    vProd: 1000,
    tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 120, vIPI: 50, vPIS: 14.52, vCOFINS: 66.88, vIBS: 1, vCBS: 104 },
  };
  for (const params of [
    { regime: 'real', destinacao: 'uso_consumo', anoBase: 2026, vDifalNaoRecuperavel: 93.17, vFecopEntrada: 20 },
    { regime: 'real', destinacao: 'ativo_imobilizado', anoBase: 2026, vDifalNaoRecuperavel: 93.17 },
    { regime: 'real', destinacao: 'industrializacao', tipoEstabelecimento: 'industria', anoBase: 2026, vIcmsStEntradaArt11: 120, vComplementoStEntrada: 30 },
    { regime: 'real', destinacao: 'comercializacao', anoBase: 2027, vprodIncluiIbsCbs: true },
  ]) {
    const c = calcularCustoItemCPC16(itemBase, params);
    conferirInvarianteCpc16(c, false);
  }
});
