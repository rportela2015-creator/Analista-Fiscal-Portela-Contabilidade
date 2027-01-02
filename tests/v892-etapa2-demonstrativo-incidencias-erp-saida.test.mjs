/**
 * Suíte Etapa 2 (v8.9.2):
 *  - Consolidador Canônico `montarDemonstrativoIncidenciasEntrada` (4 Pilares A/B/C/D)
 *  - Projeção completa de saída ERP (CFOP 5405/5102/6102/6108, CSOSN 500/102/101 vs CST 60/51/00 + PR830001)
 *  - Segregação PGDAS-D (LC 123/2006 Art. 18 § 4º-A I — nunca pós-Antecipação Art. 16)
 *  - Alerta ADRC-ST / PR020211 na venda interestadual com ST
 *  - Dispensa IBS/CBS Simples Tradicional 2026 (Art. 348 III) vs Simples Híbrido 2027+
 *  - Depreciação definitiva do código 1015 nas guias de entrada PR, DEP-1 e DEP-6
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { montarDemonstrativoIncidenciasEntrada } from '../lib/fiscal/demonstrativo-incidencias-entrada.ts';
import { calcularPrazoRecolhimentoDifalPR } from '../lib/fiscal/difal-pr.ts';
import { construirItemDePara } from '../lib/fiscal/de-para/builder-de-para.ts';
import { orquestrarAnaliseNfeCompleta } from '../lib/engine/orquestrador-fiscal.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';

const ROOT = process.cwd();

function montarNfe938571() {
  return {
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
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI MATERIAIS DE CONSTRUCAO', uf: 'PR', crt: '1', ie: '2140106073' },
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
}

function montarNfe943189() {
  return {
    identificacao: { chaveAcesso: '35261200808396000521550010009431891000000010', numero: '943189', serie: '1', dataEmissao: '2026-12-10T10:00:00-03:00', ufEmitente: 'SP', finNFe: '1' },
    emitente: { cnpj: '00808396000521', nome: 'CORTAG', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI MATERIAIS DE CONSTRUCAO', uf: 'PR', crt: '1', ie: '2140106073' },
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
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI MATERIAIS DE CONSTRUCAO', uf: 'PR', crt: '1', ie: '2140106073' },
    itens,
  };
}

function montarNfe3099866() {
  const valores = [180.0, 210.0, 240.0, 270.0, 300.0, 310.0, 316.75];
  const itens = valores.map((vProd, i) => ({
    index: i + 1,
    cProd: `BON-${String(i + 1).padStart(2, '0')}`,
    xProd: i === 0 ? 'DESVIADOR COMPLETO CHUVEIRO' : i % 2 === 0 ? 'DUCHA ELETRICA BONIFICADA' : 'RESISTENCIA BONIFICADA',
    ncm: i === 0 ? '85169000' : i % 2 === 0 ? '85161000' : '85168010',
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
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI MATERIAIS DE CONSTRUCAO', uf: 'PR', crt: '1', ie: '2140106073' },
    itens,
  };
}

test('E2-V892-1 3 NF-es reais (938571 / 943189 / 3099864) em CRT 1 Revenda: guias, prazos, CMV, 43/57 5405/500, 14/57 5102/102, SN 2026 e zero 1015', () => {
  const empSn = {
    cnpj: '80815574000157',
    razaoSocial: 'ALESSI MATERIAIS DE CONSTRUCAO',
    uf: 'PR',
    regimeTributario: 'simples_nacional',
    crt: '1',
    inscritoEstadualPR: true,
    tipoEstabelecimento: 'comercio',
  };

  const d938 = montarDemonstrativoIncidenciasEntrada({
    extracao: montarNfe938571(),
    empresaDestinataria: empSn,
    destinacaoPadrao: 'comercializacao',
    dataEntradaFisicaPR: '2026-11-28',
  });
  assert.equal(d938.vereditoConsolidado, 'RECOLHIMENTO_DEVIDO_A_CONFIRMAR');
  assert.equal(d938.guiasAPagar.length, 1);
  assert.equal(d938.guiasAPagar[0].tributo, 'ICMS_ST_ENTRADA_ART11');
  assert.equal(d938.guiasAPagar[0].qtdItens, 10);
  assert.equal(d938.guiasAPagar[0].valorPrincipalTotal, 1303.31);
  assert.equal(d938.guiasAPagar[0].competenciaApuracao, '11/2026');
  assert.equal(d938.guiasAPagar[0].vencimentoDestda, '28/12/2026');
  assert.equal(d938.guiasAPagar[0].vencimentoGuia, '04/01/2027');
  assert.equal(d938.guiasAPagar[0].cnpjObrigado, '80815574000157');
  assert.equal(d938.guiasAPagar[0].foraDoDas, true);
  assert.equal(d938.guiasAPagar[0].codigoReceita, null);
  assert.equal(d938.guiasAPagar[0].statusCodigoReceita, 'CONFERIR_PORTAL_SEFA_PR');
  assert.equal(d938.guiasAPagar[0].statusPagamento, 'A_CONFIRMAR_PAGAMENTO');
  assert.equal(d938.resumoFinanceiro.cmvConsolidadoCpc16, 12581.49);
  assert.equal(d938.itens[10].impostosXml.statusRetencaoOrigem, 'RETENCAO_ORIGEM_CONFORME');
  assert.equal(d938.itens[10].impostosXml.vIcmsStRetido, 134.92);
  assert.equal(d938.itens.filter((i) => i.parametrizacaoSaidaErp.cfopSaidaInternaPr === '5405').length, 11);
  assert.equal(d938.itens.filter((i) => i.parametrizacaoSaidaErp.cfopSaidaInternaPr === '5102').length, 7);
  for (const idx of [2, 3, 4, 5, 6, 9, 11]) {
    const p = d938.itens[idx].parametrizacaoSaidaErp;
    assert.equal(p.cfopSaidaInternaPr, '5102');
    assert.equal(p.cstCsosnSaidaInternaB2C, '102');
    assert.equal(p.cestSaida, null);
    assert.match(p.segregacaoPgdasD, /^TRIBUTACAO_INTEGRAL_DAS/);
  }
  assert.match(d938.itens[10].parametrizacaoSaidaErp.segregacaoPgdasD, /^SEGREGAR_ICMS_ST_PGDAS_D/);

  const d943 = montarDemonstrativoIncidenciasEntrada({
    extracao: montarNfe943189(),
    empresaDestinataria: empSn,
    destinacaoPadrao: 'comercializacao',
    dataEntradaFisicaPR: '2026-12-10',
  });
  assert.equal(d943.guiasAPagar.length, 1);
  assert.equal(d943.guiasAPagar[0].qtdItens, 11);
  assert.equal(d943.guiasAPagar[0].valorPrincipalTotal, 1387.8);
  assert.equal(d943.guiasAPagar[0].competenciaApuracao, '12/2026');
  assert.equal(d943.guiasAPagar[0].vencimentoDestda, '28/01/2027');
  assert.equal(d943.guiasAPagar[0].vencimentoGuia, '03/02/2027');
  assert.equal(d943.resumoFinanceiro.cmvConsolidadoCpc16, 13704.24);
  assert.equal(d943.itens.filter((i) => i.parametrizacaoSaidaErp.cfopSaidaInternaPr === '5405').length, 12);
  assert.equal(d943.itens.filter((i) => i.parametrizacaoSaidaErp.cfopSaidaInternaPr === '5102').length, 7);

  const d864 = montarDemonstrativoIncidenciasEntrada({
    extracao: montarNfe3099864(),
    empresaDestinataria: empSn,
    destinacaoPadrao: 'comercializacao',
    dataEntradaFisicaPR: '2026-12-12',
  });
  assert.equal(d864.guiasAPagar.length, 1);
  assert.equal(d864.guiasAPagar[0].qtdItens, 20);
  assert.equal(d864.guiasAPagar[0].valorPrincipalTotal, 4593.56);
  assert.equal(d864.guiasAPagar[0].competenciaApuracao, '12/2026');
  assert.equal(d864.guiasAPagar[0].vencimentoGuia, '03/02/2027');
  assert.equal(d864.resumoFinanceiro.cmvConsolidadoCpc16, 31064.86);
  assert.equal(d864.itens.filter((i) => i.parametrizacaoSaidaErp.cfopSaidaInternaPr === '5405').length, 20);
  assert.match(d864.itens[0].parametrizacaoSaidaErp.alertaAdrcStInterestadual || '', /ADRC-ST.*PR020211/);

  // Consolidado das 3 NF-es: 41/57 ST Entrada = 7.284,67 | 43/57 5405/500 | 14/57 5102/102
  const todos = [...d938.itens, ...d943.itens, ...d864.itens];
  assert.equal(todos.length, 57);
  assert.equal(todos.filter((i) => i.debitosEntrada.valorIcmsStEntrada > 0).length, 41);
  assert.equal(
    new DecimalHalfEven(d938.resumoFinanceiro.totalDevidoEntradaDefinitivo)
      .plus(d943.resumoFinanceiro.totalDevidoEntradaDefinitivo)
      .plus(d864.resumoFinanceiro.totalDevidoEntradaDefinitivo)
      .toDecimalPlaces(2)
      .toNumber(),
    7284.67
  );
  assert.equal(
    todos.filter(
      (i) => i.parametrizacaoSaidaErp.cfopSaidaInternaPr === '5405' && i.parametrizacaoSaidaErp.cstCsosnSaidaInternaB2C === '500'
    ).length,
    43
  );
  assert.equal(
    todos.filter(
      (i) => i.parametrizacaoSaidaErp.cfopSaidaInternaPr === '5102' && i.parametrizacaoSaidaErp.cstCsosnSaidaInternaB2C === '102'
    ).length,
    14
  );
  for (const it of todos) {
    assert.equal(it.parametrizacaoSaidaErp.reformaSaida.cstIbsCbsSaida, 'DISPENSADO_SN_2026');
    assert.equal(it.parametrizacaoSaidaErp.reformaSaida.cClassTribSaida, 'DISPENSADO_SN_2026');
    assert.equal(it.parametrizacaoSaidaErp.reformaSaida.aliqIbsSaidaPct, 0);
    assert.equal(it.parametrizacaoSaidaErp.reformaSaida.aliqCbsSaidaPct, 0);
    assert.equal(it.parametrizacaoSaidaErp.cBenefSaidaPr, null);
    assert.equal(it.parametrizacaoSaidaErp.cBenefSaidaB2B, null);
  }
  assert.ok(!JSON.stringify([d938, d943, d864]).includes('"1015"'));
});

test('E2-V892-2 Complemento ST retida a menor (100,00 -> 34,92), builder-de-para e acoplamento no orquestrador', async () => {
  const nfe = montarNfe938571();
  nfe.itens = [
    { ...nfe.itens[10], tributos: { ...nfe.itens[10].tributos, vICMSST: 100.0 } },
  ];
  const demo = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe,
    empresaDestinataria: {
      cnpj: '80815574000157',
      uf: 'PR',
      regimeTributario: 'simples_nacional',
      crt: '1',
    },
    destinacaoPadrao: 'comercializacao',
    dataEntradaFisicaPR: '2026-11-28',
  });
  assert.equal(demo.guiasAPagar.length, 1);
  assert.equal(demo.guiasAPagar[0].tributo, 'ICMS_ST_COMPLEMENTO_ORIGEM');
  assert.equal(demo.guiasAPagar[0].valorPrincipalTotal, 34.92);
  assert.equal(demo.itens[0].debitosEntrada.statusCalculo, 'RETENCAO_ORIGEM_A_MENOR');
  assert.equal(demo.itens[0].parametrizacaoSaidaErp.cfopSaidaInternaPr, '5405');
  assert.equal(demo.itens[0].parametrizacaoSaidaErp.cstCsosnSaidaInternaB2C, '500');
  // vProd 327.63 + vIPI 31.94 + vICMSST 100.00 + Complemento 34.92 = 494.49
  assert.equal(demo.resumoFinanceiro.cmvConsolidadoCpc16, 494.49);

  // builder-de-para: alerta apenas em RETENCAO_ORIGEM_A_MENOR, nunca em CONFORME
  const dpMenor = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: '62152',
    descricaoProduto: 'SUPORTE POLIURETANO',
    ncmAtual: '39269090',
    cestAtual: '1002000',
    cfopAtual: '6403',
    cstOuCsosnAtual: '10',
    regimeTributario: 'simples',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-11-25',
    anoCalendario: 2026,
    statusRetencaoOrigem: 'RETENCAO_ORIGEM_A_MENOR',
    valorComplementoStEntrada: 34.92,
    valorStEsperadoOrigem: 134.92,
    formaRecolhimento: demo.guiasAPagar[0] ? demo.itens[0].debitosEntrada.formaRecolhimento : null,
  });
  assert.ok(dpMenor.ocorrencias.some((o) => o.codigo === 'COMPLEMENTO_ICMS_ST_RETIDO_A_MENOR'));

  const dpConf = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: '62152',
    descricaoProduto: 'SUPORTE POLIURETANO',
    ncmAtual: '39269090',
    cestAtual: '1002000',
    cfopAtual: '6403',
    cstOuCsosnAtual: '10',
    regimeTributario: 'simples',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    dataFatoGerador: '2026-11-25',
    anoCalendario: 2026,
    statusRetencaoOrigem: 'RETENCAO_ORIGEM_CONFORME',
    valorComplementoStEntrada: 0,
  });
  assert.ok(!dpConf.ocorrencias.some((o) => o.codigo === 'COMPLEMENTO_ICMS_ST_RETIDO_A_MENOR'));

  // Orquestrador DAG expõe demonstrativoIncidencias sem quebrar contrato existente
  const resOrq = await orquestrarAnaliseNfeCompleta({
    extracao: nfe,
    perfilAdquirente: { regime: 'SIMPLES_NACIONAL' },
    destinacaoPadrao: 'comercializacao',
    dataEntradaFisicaPR: '2026-11-28',
  });
  assert.ok(resOrq.demonstrativoIncidencias);
  assert.equal(resOrq.demonstrativoIncidencias.resumoFinanceiro.totalDevidoEntradaDefinitivo, 34.92);
});

test('E2-V892-3 Contraste CRT 1 vs CRT 3 Lucro Real + Antecipação Art. 16 + Simples Híbrido 2027', () => {
  const nfe = {
    identificacao: { numero: '5001', dataEmissao: '2026-10-15T10:00:00-03:00', ufEmitente: 'SP', finNFe: '1' },
    emitente: { cnpj: '61413282000143', nome: 'FORNECEDOR SP', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', nome: 'EMPRESA PR', uf: 'PR', crt: '1' },
    itens: [
      {
        index: 1,
        cProd: 'CHAL-01',
        xProd: 'CHALEIRA ELETRICA IMPORTADA',
        ncm: '85161000',
        cest: '2104300',
        cfop: '6102',
        uCom: 'UN',
        qCom: 10,
        vProd: 1000,
        tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 40, cstPis: '01', vPIS: 15.84, cstCofins: '01', vCOFINS: 72.96 },
      },
    ],
  };

  // CRT 1 (2026)
  const dSn = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe,
    empresaDestinataria: { cnpj: '80815574000157', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
    destinacaoPadrao: 'comercializacao',
  });
  assert.equal(dSn.guiasAPagar[0].tributo, 'ANTECIPACAO_ART16_4PCT');
  assert.equal(dSn.guiasAPagar[0].valorPrincipalTotal, 155);
  assert.equal(dSn.itens[0].parametrizacaoSaidaErp.cfopSaidaInternaPr, '5102');
  assert.equal(dSn.itens[0].parametrizacaoSaidaErp.cstCsosnSaidaInternaB2C, '102');
  assert.equal(dSn.itens[0].parametrizacaoSaidaErp.cestSaida, null);
  assert.match(dSn.itens[0].parametrizacaoSaidaErp.segregacaoPgdasD, /^TRIBUTACAO_INTEGRAL_DAS/);

  // CRT 3 Lucro Real (2026)
  const dLr = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe,
    empresaDestinataria: { cnpj: '80815574000157', uf: 'PR', regimeTributario: 'lucro_real', crt: '3', diferimentoParcialArt28: true },
    destinacaoPadrao: 'comercializacao',
  });
  assert.equal(dLr.itens[0].debitosEntrada.valorAntecipacaoArt16, 80);
  assert.equal(dLr.itens[0].destinoContabilCpc16.incidenciasDetalhadas.find((i) => i.codigoTributo === 'ANTECIPACAO_ART16').classificacao, 'RECUPERAVEL');
  assert.equal(dLr.itens[0].parametrizacaoSaidaErp.cfopSaidaInternaPr, '5102');
  assert.equal(dLr.itens[0].parametrizacaoSaidaErp.cstCsosnSaidaInternaB2C, '00');
  assert.equal(dLr.itens[0].parametrizacaoSaidaErp.aliquotaIcmsSaidaPrPct, 19.5);
  assert.equal(dLr.itens[0].parametrizacaoSaidaErp.cBenefSaidaPr, null);
  assert.equal(dLr.itens[0].parametrizacaoSaidaErp.cstCsosnSaidaInternaB2B, '51');
  assert.equal(dLr.itens[0].parametrizacaoSaidaErp.cBenefSaidaB2B, 'PR830001');
  assert.equal(dLr.itens[0].parametrizacaoSaidaErp.aliquotaIcmsSaidaInternaB2BPct, 12);
  assert.equal(dLr.itens[0].parametrizacaoSaidaErp.segregacaoPgdasD, 'NAO_APLICAVEL_REGIME_NORMAL');

  // Simples Híbrido (2027)
  const dHib = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe,
    empresaDestinataria: { cnpj: '80815574000157', uf: 'PR', regimeTributario: 'simples_hibrido', crt: '1', simplesHibrido2027: true },
    destinacaoPadrao: 'comercializacao',
    anoSaidaProjetado: 2027,
  });
  assert.equal(dHib.itens[0].parametrizacaoSaidaErp.reformaSaida.dispensadoSimples2026, false);
  assert.notEqual(dHib.itens[0].parametrizacaoSaidaErp.reformaSaida.cClassTribSaida, 'DISPENSADO_SN_2026');
  assert.equal(dHib.itens[0].parametrizacaoSaidaErp.reformaSaida.cClassTribSaida, 'A_CONFIRMAR');
  assert.equal(dHib.itens[0].parametrizacaoSaidaErp.reformaSaida.aliqIbsSaidaPct, 0.1);
  assert.equal(dHib.itens[0].parametrizacaoSaidaErp.reformaSaida.aliqCbsSaidaPct, 10.4);
});

test('E2-V892-4 Pendência 8516 sem CEST, retenção indevida 21.043.00 e guarda CNPJ divergente', () => {
  const nfe = {
    identificacao: { numero: '6001', dataEmissao: '2026-10-15T10:00:00-03:00', ufEmitente: 'SP', finNFe: '1' },
    emitente: { cnpj: '61413282000143', nome: 'FORNECEDOR SP', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', nome: 'ALESSI PR', uf: 'PR', crt: '1' },
    itens: [
      { index: 1, cProd: 'PEND-1', xProd: 'AQUECEDOR 8516 SEM CEST', ncm: '85161000', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 1000, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 120 } },
      { index: 2, cProd: 'IND-1', xProd: 'CHALEIRA ELETRICA', ncm: '85161000', cest: '2104300', cfop: '6403', uCom: 'UN', qCom: 1, vProd: 1000, tributos: { cstIcms: '10', orig: 0, pICMS: 12, vICMS: 120, vICMSST: 150 } },
    ],
  };

  const demo = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe,
    empresaDestinataria: { cnpj: '09421883000188', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
    destinacaoPadrao: 'comercializacao',
  });
  assert.equal(demo.vereditoConsolidado, 'APURACAO_PENDENTE_BLOQUEADA');
  assert.equal(demo.resumoFinanceiro.totalDevidoEntradaDefinitivo, 0);
  assert.ok(demo.resumoFinanceiro.totalRiscoPendente > 0);
  assert.equal(demo.guiasAPagar.length, 0);
  assert.equal(demo.itensPendentes.length, 2);
  assert.equal(demo.itens[0].debitosEntrada.statusCalculo, 'BLOQUEADO_ENQUADRAMENTO_PENDENTE');
  assert.equal(demo.itens[0].parametrizacaoSaidaErp.sujeitoStNaSaida, false);
  assert.equal(demo.itens[1].debitosEntrada.statusCalculo, 'RETENCAO_INDEVIDA_ITEM_EXCLUIDO');
  assert.equal(demo.itens[1].parametrizacaoSaidaErp.cfopSaidaInternaPr, '5102');
  assert.equal(demo.itens[1].parametrizacaoSaidaErp.cstCsosnSaidaInternaB2C, '102');

  // Guarda CNPJ divergente
  assert.equal(demo.divergenciaEmpresaAtiva.divergente, true);
  assert.equal(demo.divergenciaEmpresaAtiva.bloqueioGuiaAutomatica, true);
  assert.equal(demo.destinatarioXml.cnpj, '80815574000157');
});

test('E2-V892-5 Bonificação 3099866 com ST Entrada + imutabilidade NCM 8516.90.00 (bloqueia 9110.90.00)', () => {
  const nfe = montarNfe3099866();
  const demo = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe,
    empresaDestinataria: { cnpj: '80815574000157', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
    destinacaoPadrao: 'comercializacao',
    ncmSaneadoPorItem: { 1: '91109000' }, // tentativa cross-capítulo deve ser bloqueada
  });
  assert.equal(demo.itens[0].ncmEntradaXml, '85169000');
  assert.equal(demo.itens[0].cfopEntradaSugerido, '2910');
  assert.equal(demo.guiasAPagar.length, 1);
  assert.equal(demo.guiasAPagar[0].tributo, 'ICMS_ST_ENTRADA_ART11');
  assert.equal(demo.guiasAPagar[0].valorPrincipalTotal, 533.48);
  assert.equal(demo.resumoFinanceiro.cmvConsolidadoCpc16, 533.48);
  assert.equal(demo.itens[0].parametrizacaoSaidaErp.cfopSaidaInternaPr, '5405');
  assert.equal(demo.itens[0].parametrizacaoSaidaErp.cstCsosnSaidaInternaB2C, '500');
  assert.equal(demo.itens[0].parametrizacaoSaidaErp.ncmSaida, '85169000');
  assert.notEqual(demo.itens[0].parametrizacaoSaidaErp.ncmSaida, '91109000');
});

test('E2-V892-6 Zero 1015 em PrazoRecolhimentoDifalPR, fronteira DEP-1 e trava DEP-6', async () => {
  const p = calcularPrazoRecolhimentoDifalPR('2026-12-18', 'inscrito_normal', true);
  assert.equal(p.guia, 'GR-PR');
  assert.equal(p.codigoReceita, 'CONFERIR_PORTAL_SEFA_PR');
  assert.ok(!JSON.stringify(p).includes('1015'));

  const alvos = [
    'lib/types/demonstrativo-incidencias.ts',
    'lib/fiscal/demonstrativo-incidencias-entrada.ts',
    'lib/fiscal/difal-pr.ts',
    'lib/fiscal/matriz-tributaria-saida.ts',
    'lib/fiscal/de-para/builder-de-para.ts',
  ];
  for (const rel of alvos) {
    const src = await fs.readFile(path.join(ROOT, rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src) && !/require\s*\(\s*['"]node:/.test(src), `Violação DEP-1 em ${rel}`);
  }
  const difalSrc = await fs.readFile(path.join(ROOT, 'lib/fiscal/difal-pr.ts'), 'utf8');
  assert.ok(!/\b1015\b/.test(difalSrc), 'lib/fiscal/difal-pr.ts não pode conter código legado 1015');
});

test('E2-V892-7 Regressões @code-reviewer: PR->PR ST/combustível, CRT 2 sublimite, xmlCClass reduzido, M1/M5 e orquestrador Art. 16', async () => {
  // 1. Operação interna PR->PR com ST (5405/CST 60/CSOSN 500) e combustível monofásico (2710)
  const nfeInternaPr = {
    identificacao: { numero: '501', serie: '1', dataEmissao: '2026-11-10', ufEmitente: 'PR' },
    emitente: { cnpj: '11222333000181', uf: 'PR', crt: '3' },
    destinatario: { cnpj: '80815574000157', uf: 'PR' },
    itens: [
      {
        index: 1,
        cProd: 'ST-INT',
        xProd: 'Resistência para chuveiro elétrico com ST interna PR',
        ncm: '85169000',
        cest: '1200200',
        cfop: '5405',
        uCom: 'UN',
        qCom: 2,
        vProd: 400,
        tributos: { cstIcms: '60', vICMSST: 40 },
      },
      {
        index: 2,
        cProd: 'GAS-MONO',
        xProd: 'Gasolina automotiva monofásica',
        ncm: '27101259',
        cfop: '5656',
        uCom: 'L',
        qCom: 100,
        vProd: 600,
        tributos: { cstIcms: '61' },
      },
    ],
  };
  const demoIntSn = montarDemonstrativoIncidenciasEntrada({
    extracao: nfeInternaPr,
    empresaDestinataria: { cnpj: '80815574000157', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
  });
  assert.equal(demoIntSn.itens[0].debitosEntrada.statusSt, 'SUJEITO_ST');
  assert.equal(demoIntSn.itens[0].parametrizacaoSaidaErp.sujeitoStNaSaida, true);
  assert.equal(demoIntSn.itens[0].parametrizacaoSaidaErp.cfopSaidaInternaPr, '5405');
  assert.equal(demoIntSn.itens[0].parametrizacaoSaidaErp.cstCsosnSaidaInternaB2C, '500');
  assert.ok(demoIntSn.itens[0].parametrizacaoSaidaErp.segregacaoPgdasD.startsWith('SEGREGAR_ICMS_ST_PGDAS_D'));
  assert.ok(demoIntSn.itens[0].parametrizacaoSaidaErp.alertaAdrcStInterestadual?.includes('PR020211'));
  // Combustível monofásico 2710 -> 5656 / 6656
  assert.equal(demoIntSn.itens[1].debitosEntrada.statusSt, 'MONOFASICO_AD_REM');
  assert.equal(demoIntSn.itens[1].parametrizacaoSaidaErp.cfopSaidaInternaPr, '5656');
  assert.equal(demoIntSn.itens[1].parametrizacaoSaidaErp.cfopSaidaInterestadualB2B, '6656');
  assert.equal(demoIntSn.itens[1].parametrizacaoSaidaErp.cfopSaidaInterestadualB2C, '6656');

  // 2. M1: B2B Normal PR não pode vazar CST 51 / PR830001 em combustível 2710 nem em item com alíquota <= 12%
  const demoIntReal = montarDemonstrativoIncidenciasEntrada({
    extracao: nfeInternaPr,
    empresaDestinataria: { cnpj: '80815574000157', uf: 'PR', regimeTributario: 'lucro_real', crt: '3', diferimentoParcialArt28: true },
  });
  assert.notEqual(demoIntReal.itens[1].parametrizacaoSaidaErp.cstCsosnSaidaInternaB2B, '51');
  assert.equal(demoIntReal.itens[1].parametrizacaoSaidaErp.cBenefSaidaB2B, null);

  // 3. M3 e M4: CRT 2 (sn_sublimite) com item monofásico (NCM 3303.00.10 perfumaria)
  const nfeMono = {
    identificacao: { numero: '502', serie: '1', dataEmissao: '2026-11-10', ufEmitente: 'PR' },
    emitente: { cnpj: '11222333000181', uf: 'PR', crt: '3' },
    destinatario: { cnpj: '80815574000157', uf: 'PR' },
    itens: [
      {
        index: 1,
        cProd: 'MONO-1',
        xProd: 'Perfume eau de parfum',
        ncm: '33030010',
        cfop: '5102',
        uCom: 'UN',
        qCom: 1,
        vProd: 200,
        tributos: { cstIcms: '00' },
      },
    ],
  };
  const demoSublimite = montarDemonstrativoIncidenciasEntrada({
    extracao: nfeMono,
    empresaDestinataria: { cnpj: '80815574000157', uf: 'PR', regimeTributario: 'sn_sublimite', crt: '2' },
  });
  assert.equal(demoSublimite.itens[0].parametrizacaoSaidaErp.segregacaoPgdasD, 'SEGREGAR_PIS_COFINS_MONOFASICO_PGDAS_D');
  const itemDeParaSub = construirItemDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'MONO-1',
    descricaoProduto: 'Perfume eau de parfum',
    ncmAtual: '33030010',
    cfopAtual: '5102',
    cstOuCsosnAtual: '102',
    regimeTributario: 'sn_sublimite',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2026-11-10',
    anoCalendario: 2026,
  });
  assert.equal(itemDeParaSub.camposComparativos.find((c) => c.campo === 'CST/CSOSN')?.valorRecomendado.length, 2);

  // 4. M2: xmlCClass com redução oficial (200038 = 60% / 200003 = 100%) e bloqueio CST incompatível
  const nfeReforma = {
    identificacao: { numero: '503', serie: '1', dataEmissao: '2027-02-10', ufEmitente: 'PR' },
    emitente: { cnpj: '11222333000181', uf: 'PR', crt: '3' },
    destinatario: { cnpj: '80815574000157', uf: 'PR' },
    itens: [
      {
        index: 1,
        cProd: 'ARROZ',
        xProd: 'Arroz branco cesta básica',
        ncm: '10063021',
        cfop: '5102',
        uCom: 'KG',
        qCom: 5,
        vProd: 30,
        tributos: { cstIcms: '00', cstIbsCbs: '200', cClassTrib: '200003' },
      },
      {
        index: 2,
        cProd: 'INS-AGRO',
        xProd: 'Adubo mineral',
        ncm: '31059090',
        cfop: '5102',
        uCom: 'KG',
        qCom: 10,
        vProd: 100,
        tributos: { cstIcms: '00', cstIbsCbs: '200', cClassTrib: '200038' },
      },
      {
        index: 3,
        cProd: 'CST-ERR',
        xProd: 'Item com CST incompatível com cClassTrib',
        ncm: '84713012',
        cfop: '5102',
        uCom: 'UN',
        qCom: 1,
        vProd: 1000,
        tributos: { cstIcms: '00', cstIbsCbs: '000', cClassTrib: '200038' },
      },
    ],
  };
  const demoRef = montarDemonstrativoIncidenciasEntrada({
    extracao: nfeReforma,
    empresaDestinataria: { cnpj: '80815574000157', uf: 'PR', regimeTributario: 'lucro_real', crt: '3' },
    anoSaidaProjetado: 2027,
  });
  assert.equal(demoRef.itens[0].parametrizacaoSaidaErp.reformaSaida.reducaoIbsCbsPct, 100);
  assert.equal(demoRef.itens[0].parametrizacaoSaidaErp.reformaSaida.aliqCbsSaidaPct, 0);
  assert.equal(demoRef.itens[0].parametrizacaoSaidaErp.reformaSaida.aliqIbsSaidaPct, 0);
  assert.equal(demoRef.itens[1].parametrizacaoSaidaErp.reformaSaida.reducaoIbsCbsPct, 60);
  assert.equal(demoRef.itens[1].parametrizacaoSaidaErp.reformaSaida.aliqCbsSaidaPct, 4.16);
  assert.equal(demoRef.itens[1].parametrizacaoSaidaErp.reformaSaida.aliqIbsSaidaPct, 0.04);
  assert.equal(demoRef.itens[2].parametrizacaoSaidaErp.reformaSaida.pendenteConfirmacaoDep6, true);
  assert.equal(demoRef.itens[2].parametrizacaoSaidaErp.reformaSaida.cClassTribSaida, 'A_CONFIRMAR');

  // 5. M5: lista vazia e strings/NaN malformados não lançam exceção DecimalError
  const demoVazio = montarDemonstrativoIncidenciasEntrada({
    extracao: { identificacao: { dataEmissao: '2026-11-10' }, emitente: { uf: 'SP' }, destinatario: { uf: 'PR' }, itens: [] },
  });
  assert.equal(demoVazio.itens.length, 0);
  assert.equal(demoVazio.vereditoConsolidado, 'SEM_RECOLHIMENTO_DEVIDO');

  const demoNan = montarDemonstrativoIncidenciasEntrada({
    extracao: {
      identificacao: { numero: '504', dataEmissao: '2026-11-10', ufEmitente: 'SP' },
      emitente: { uf: 'SP', crt: '3' },
      destinatario: { uf: 'PR', cnpj: '80815574000157' },
      itens: [
        {
          index: 1,
          cProd: 'NAN-1',
          xProd: 'Item malformado',
          ncm: '84713012',
          cfop: '6102',
          qCom: 0,
          vProd: 'abc',
          tributos: { cstIcms: '00', pICMS: 'xyz', vIPI: NaN },
        },
      ],
    },
    cClassTribConfirmadoPorItem: { 1: { cstIbsCbs: '200', cClassTrib: '200038', reducaoPct: Number.NaN } },
  });
  assert.equal(demoNan.itens[0].qCom, 0);
  assert.equal(demoNan.itens[0].vProd, 0);
  assert.equal(demoNan.itens[0].impostosXml.pIcms, 0);

  // 6. C1: Orquestrador alinha Antecipação Art. 16 SN (15,5%, sem divergência 8% x 15,5%) e Pilar A imutável
  const xmlArt16Sn = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe><infNFe Id="NFe35261100808396000521550010009998881260929327" versao="4.00">
    <ide><cUF>35</cUF><mod>55</mod><serie>1</serie><nNF>999888</nNF><dhEmi>2026-11-15T10:00:00-03:00</dhEmi><tpNF>1</tpNF><idDest>2</idDest><finNFe>1</finNFe></ide>
    <emit><CNPJ>00808396000521</CNPJ><xNome>Fornecedor SP</xNome><enderEmit><UF>SP</UF></enderEmit><CRT>3</CRT></emit>
    <dest><CNPJ>80815574000157</CNPJ><xNome>Empresa PR</xNome><enderDest><UF>PR</UF></enderDest><indIEDest>1</indIEDest></dest>
    <det nItem="1">
      <prod><cProd>IMP-4</cProd><xProd>Equipamento eletrônico importado</xProd><NCM>84713012</NCM><CFOP>6102</CFOP><uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>1000.00</vUnCom><vProd>1000.00</vProd></prod>
      <imposto>
        <ICMS><ICMS00><orig>2</orig><CST>00</CST><modBC>3</modBC><vBC>1000.00</vBC><pICMS>4.00</pICMS><vICMS>40.00</vICMS></ICMS00></ICMS>
        <PIS><PISNT><CST>04</CST></PISNT></PIS>
        <COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS>
      </imposto>
    </det>
    <total><ICMSTot><vBC>1000.00</vBC><vICMS>40.00</vICMS><vProd>1000.00</vProd><vNF>1000.00</vNF></ICMSTot></total>
  </infNFe></NFe>
</nfeProc>`;
  const orqSn = await orquestrarAnaliseNfeCompleta({
    xml: xmlArt16Sn,
    perfilAdquirente: { regime: 'SIMPLES_NACIONAL' },
    destinacaoPadrao: 'comercializacao',
    persistir: false,
  });
  const demoOrq = orqSn.demonstrativoIncidencias;
  assert.ok(demoOrq);
  // SN sem diferimento parcial Art. 28: 19,5% - 4% = 15,5% -> R$ 155,00 (e NÃO R$ 80,00!)
  assert.equal(demoOrq.itens[0].debitosEntrada.valorAntecipacaoArt16, 155);
  assert.equal(orqSn.etapas.icmsPr.resumoDifal.totalGeralRecolher, 155);
  // Pilar A preserva vIBS/vCBS = 0 do XML original (não vaza simulação RTC)
  assert.equal(demoOrq.itens[0].impostosXml.vIbs, 0);
  assert.equal(demoOrq.itens[0].impostosXml.vCbs, 0);
});
