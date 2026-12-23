/**
 * Suíte Etapa 3 (v8.9.2):
 *  - E3-V892-1: 3 NF-es reais (938571 / 943189 / 3099864) em /api/auditoria-relatorio (HTML, TXT, CSV 45 col.)
 *  - E3-V892-2: Complemento ST a menor (34,92), item pendente 8516 fora da guia, escape XSS/CRLF/Formula Injection
 *  - E3-V892-3: Contraste CRT 1 vs CRT 3 em /api/parametrizacao-relatorio (HTML, TXT, Carga ERP CSV) + DEP-6
 *  - E3-V892-4: UI JSDOM & A11y (DemonstrativoIncidenciasCard + AuditoriaUploadPanel + 0 warnings act())
 *  - E3-V892-5: Limpeza definitiva de 1015 em UI/fontes/relatórios e fronteira DEP-1 (zero node:*)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import { montarDemonstrativoIncidenciasEntrada } from '../lib/fiscal/demonstrativo-incidencias-entrada.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';
import { POST as postAuditoriaRelatorio } from '../app/api/auditoria-relatorio/route.ts';
import { POST as postParametrizacaoRelatorio } from '../app/api/parametrizacao-relatorio/route.ts';
import { resetRateLimitStore } from '../lib/rate-limit.ts';
import { resetRtcModeCacheForTests } from '../lib/integracoes/rfb-health.ts';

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

const EMP_SN = {
  cnpj: '80815574000157',
  razaoSocial: 'ALESSI MATERIAIS DE CONSTRUCAO',
  uf: 'PR',
  regimeTributario: 'simples_nacional',
  crt: '1',
  inscritoEstadualPR: true,
};

test('E3-V892-1 3 NF-es reais (938571 / 943189 / 3099864) em /api/auditoria-relatorio HTML, TXT e CSV 45 colunas', async () => {
  resetRateLimitStore();
  resetRtcModeCacheForTests();

  const casos = [
    { nfe: montarNfe938571(), entrada: '2026-11-28', st: '1.303,31', cmv: '12.581,49', venc: '04/01/2027', qtd5405: 11, qtd5102: 7 },
    { nfe: montarNfe943189(), entrada: undefined, st: '1.387,80', cmv: '13.704,24', venc: '03/02/2027', qtd5405: 12, qtd5102: 7 },
    { nfe: montarNfe3099864(), entrada: undefined, st: '4.593,56', cmv: '31.064,86', venc: '', qtd5405: 20, qtd5102: 0 },
  ];

  let total5405 = 0;
  let total5102 = 0;

  for (const caso of casos) {
    const demo = montarDemonstrativoIncidenciasEntrada({
      extracao: caso.nfe,
      empresaDestinataria: EMP_SN,
      destinacaoPadrao: 'comercializacao',
      dataEntradaFisicaPR: caso.entrada,
    });
    const bodyBase = {
      regime: 'simples_nacional',
      finalidade: 'comercializacao',
      empresaAtiva: { cnpj: EMP_SN.cnpj, razaoSocial: EMP_SN.razaoSocial, uf: 'PR', regime: 'simples_nacional' },
      nfe: { emitente: { xNome: caso.nfe.emitente.nome, CNPJ: caso.nfe.emitente.cnpj, enderEmit: { UF: 'SP' } }, destinatario: { xNome: EMP_SN.razaoSocial, CNPJ: EMP_SN.cnpj, enderDest: { UF: 'PR' } } },
      demonstrativoIncidencias: demo,
      permitirSimulacaoHardcoded: true,
    };

    const rHtml = await postAuditoriaRelatorio(new Request('http://localhost/api/auditoria-relatorio?format=html', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.1.1' }, body: JSON.stringify({ ...bodyBase, format: 'html' }) }));
    assert.equal(rHtml.status, 200);
    assert.ok(rHtml.headers.get('Content-Security-Policy')?.includes("default-src 'none'"));
    const html = await rHtml.text();
    assert.ok(html.includes(caso.st), `HTML ${caso.nfe.identificacao.numero} deve exibir ST ${caso.st}`);
    assert.ok(html.includes(caso.cmv), `HTML ${caso.nfe.identificacao.numero} deve exibir CMV ${caso.cmv}`);
    assert.ok(html.includes('DeSTDA') && html.includes('CONFERIR_PORTAL_SEFA_PR'));
    if (caso.venc) assert.ok(html.includes(caso.venc), `HTML deve exibir vencimento ${caso.venc}`);
    assert.ok(!/\b1015\b/.test(html) && !/\bE111\b/i.test(html), 'HTML CRT 1 sem 1015 e sem E111');

    const rTxt = await postAuditoriaRelatorio(new Request('http://localhost/api/auditoria-relatorio?format=txt', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.1.2' }, body: JSON.stringify({ ...bodyBase, format: 'txt' }) }));
    assert.equal(rTxt.status, 200);
    const txt = await rTxt.text();
    assert.ok(txt.includes(caso.st) && txt.includes('DeSTDA') && txt.includes('SAÍDA ERP'));
    assert.ok(!/\b1015\b/.test(txt) && !/\bE111\b/i.test(txt), 'TXT CRT 1 sem 1015 e sem E111');

    const rCsv = await postAuditoriaRelatorio(new Request('http://localhost/api/auditoria-relatorio?format=csv', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.1.3' }, body: JSON.stringify({ ...bodyBase, format: 'csv' }) }));
    assert.equal(rCsv.status, 200);
    const csvBytes = new Uint8Array(await rCsv.arrayBuffer());
    assert.deepEqual(Array.from(csvBytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
    const csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvBytes);
    const linhas = csv.trim().split('\r\n');
    const header = linhas[0];
    assert.equal(header.split(';').length, 45);
    for (const col of ['CFOP_Saida_Interna_PR', 'CST_CSOSN_Saida_B2C', 'cClassTrib_Saida', 'Segregacao_PGDAS_D', 'Alerta_ADRC_ST_Interestadual']) {
      assert.ok(header.includes(`"${col}"`), `CSV deve conter coluna ${col}`);
    }
    const colsHeader = header.split(';').map((s) => s.replace(/^"|"$/g, ''));
    const idxCfop = colsHeader.indexOf('CFOP_Saida_Interna_PR');
    const idxCst = colsHeader.indexOf('CST_CSOSN_Saida_B2C');
    let c5405 = 0;
    let c5102 = 0;
    for (let i = 1; i <= demo.itens.length; i++) {
      const cells = linhas[i].split(';').map((s) => s.replace(/^"|"$/g, ''));
      if (cells[idxCfop] === '5405' && cells[idxCst] === '500') c5405++;
      if (cells[idxCfop] === '5102' && cells[idxCst] === '102') c5102++;
    }
    assert.equal(c5405, caso.qtd5405);
    assert.equal(c5102, caso.qtd5102);
    total5405 += c5405;
    total5102 += c5102;
  }

  assert.equal(total5405, 43);
  assert.equal(total5102, 14);
});

test('E3-V892-2 Complemento ST a menor (34,92), risco pendente isolado e sanitização XSS/CRLF/Formula Injection', async () => {
  resetRateLimitStore();
  const nfe = montarNfe938571();
  nfe.itens = [
    {
      ...nfe.itens[10],
      xProd: '=HYPERLINK("http://evil") <script>alert(1)</script>\r\nINJETADO',
      tributos: { ...nfe.itens[10].tributos, vICMSST: 100.0 },
    },
    {
      index: 2,
      cProd: 'PEND-8516',
      xProd: 'Aparelho elétrico sem CEST',
      ncm: '85169000',
      cfop: '6102',
      uCom: 'UN',
      qCom: 1,
      vProd: 500,
      tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 60 },
    },
  ];
  const demo = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe,
    empresaDestinataria: { ...EMP_SN, razaoSocial: '+1+1 <img src=x onerror=alert(2)>' },
    destinacaoPadrao: 'comercializacao',
    dataEntradaFisicaPR: '2026-11-28',
  });
  assert.equal(demo.guiasAPagar.length, 1);
  assert.equal(demo.guiasAPagar[0].tributo, 'ICMS_ST_COMPLEMENTO_ORIGEM');
  assert.equal(demo.guiasAPagar[0].valorPrincipalTotal, 34.92);
  assert.equal(demo.itensPendentes.length, 1);
  assert.ok(demo.resumoFinanceiro.totalRiscoPendente > 0);
  assert.equal(demo.resumoFinanceiro.totalDevidoEntradaDefinitivo, 34.92);

  const payload = {
    format: 'html',
    regime: 'simples_nacional',
    empresaAtiva: { cnpj: EMP_SN.cnpj, razaoSocial: EMP_SN.razaoSocial, uf: 'PR', regime: 'simples_nacional' },
    demonstrativoIncidencias: demo,
    permitirSimulacaoHardcoded: true,
  };

  const rHtml = await postAuditoriaRelatorio(new Request('http://localhost/api/auditoria-relatorio?format=html', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.2.1' }, body: JSON.stringify(payload) }));
  const html = await rHtml.text();
  assert.ok(html.includes('34,92') && html.includes('PEND-8516'));
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  const rTxt = await postAuditoriaRelatorio(new Request('http://localhost/api/auditoria-relatorio?format=txt', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.2.2' }, body: JSON.stringify({ ...payload, format: 'txt' }) }));
  const txt = await rTxt.text();
  assert.ok(txt.includes('34,92') && txt.includes('ITENS PENDENTES'));
  assert.equal(txt.includes('\r\nINJETADO'), false, 'CRLF deve ser removido em campos livres do TXT');

  const rCsv = await postAuditoriaRelatorio(new Request('http://localhost/api/auditoria-relatorio?format=csv', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.2.3' }, body: JSON.stringify({ ...payload, format: 'csv' }) }));
  const csv = await rCsv.text();
  assert.ok(csv.includes("'=HYPERLINK"), 'CSV deve neutralizar Formula Injection');
  assert.ok(csv.includes('34,92'));
});

test('E3-V892-3 Contraste CRT 1 vs CRT 3 em /api/parametrizacao-relatorio (HTML, TXT, Carga ERP CSV) + DEP-6', async () => {
  resetRateLimitStore();
  resetRtcModeCacheForTests();
  const nfe = {
    identificacao: { numero: '701', dataEmissao: '2026-11-10', ufEmitente: 'SP' },
    emitente: { cnpj: '00808396000521', uf: 'SP', crt: '3' },
    destinatario: { cnpj: '80815574000157', uf: 'PR' },
    itens: [
      { index: 1, cProd: 'ST-ITEM', xProd: 'Ducha elétrica ST', ncm: '85161000', cest: '1200200', cfop: '6101', uCom: 'UN', qCom: 1, vProd: 500, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 60 } },
      { index: 2, cProd: 'REG-ITEM', xProd: 'Veda calha acrílico', ncm: '35069120', cfop: '6102', uCom: 'UN', qCom: 1, vProd: 200, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 24 } },
    ],
  };
  const demoSn = montarDemonstrativoIncidenciasEntrada({ extracao: nfe, empresaDestinataria: EMP_SN });
  const demoReal = montarDemonstrativoIncidenciasEntrada({
    extracao: nfe,
    empresaDestinataria: { cnpj: EMP_SN.cnpj, uf: 'PR', regimeTributario: 'lucro_real', crt: '3', diferimentoParcialArt28: true },
  });

  const baseBody = (regime, demo) => ({
    payload: {
      contexto: { emitente: { nome: 'ALESSI', cnpj: EMP_SN.cnpj, uf: 'PR', regime }, destinatario: { uf: 'PR' }, operacao: { anoReforma: 2026 } },
      itens: nfe.itens.map((it) => ({ cProd: it.cProd, xProd: it.xProd, ncm: it.ncm, cest: it.cest, cfop: it.cfop })),
    },
    trilha: 'SAIDA_ERP',
    demonstrativoIncidencias: demo,
    asAttachment: true,
    permitirSimulacaoHardcoded: true,
  });

  const rSnCsv = await postParametrizacaoRelatorio(new Request('http://localhost/api/parametrizacao-relatorio?format=carga-erp-csv', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.3.1' }, body: JSON.stringify({ ...baseBody('simples_nacional', demoSn), format: 'carga-erp-csv' }) }));
  assert.equal(rSnCsv.status, 200);
  const snCsv = await rSnCsv.text();
  assert.ok(snCsv.includes('5405') && snCsv.includes('500') && snCsv.includes('5102') && snCsv.includes('102'));
  assert.ok(snCsv.includes('DISPENSADO_SN_2026') && snCsv.includes('SEGREGAR_ICMS_ST_PGDAS_D'));
  assert.ok(snCsv.includes('PR020211'));

  const rRealHtml = await postParametrizacaoRelatorio(new Request('http://localhost/api/parametrizacao-relatorio?format=de-para-html', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.3.2' }, body: JSON.stringify({ ...baseBody('lucro_real', demoReal), format: 'de-para-html' }) }));
  assert.equal(rRealHtml.status, 200);
  const realHtml = await rRealHtml.text();
  assert.ok(realHtml.includes('PR830001') && realHtml.includes('51') && realHtml.includes('60') && realHtml.includes('A_CONFIRMAR'));
  assert.ok(realHtml.includes('PR020211'));

  const rRealTxt = await postParametrizacaoRelatorio(new Request('http://localhost/api/parametrizacao-relatorio?format=de-para-txt', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.3.3' }, body: JSON.stringify({ ...baseBody('lucro_real', demoReal), format: 'de-para-txt' }) }));
  assert.equal(rRealTxt.status, 200);
  const realTxt = await rRealTxt.text();
  assert.ok(realTxt.includes('PR830001') && realTxt.includes('A_CONFIRMAR') && realTxt.includes('PR020211'));
});

test('E3-V892-4 UI JSDOM & A11y: DemonstrativoIncidenciasCard + AuditoriaUploadPanel + 0 warnings act()', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="e3-v892-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const prev = { window: g.window, document: g.document, navigator: g.navigator, IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT, consoleError: console.error };
  const actWarnings = [];
  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  for (const k of ['HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'Node', 'Text']) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) actWarnings.push(msg);
    prev.consoleError(...args);
  };

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const DemonstrativoIncidenciasCard = (await import('../components/auditoria/DemonstrativoIncidenciasCard.tsx')).default;
    const AuditoriaUploadPanel = (await import('../components/auditoria/AuditoriaUploadPanel.tsx')).default;

    const demo = montarDemonstrativoIncidenciasEntrada({
      extracao: montarNfe938571(),
      empresaDestinataria: { ...EMP_SN, cnpj: '11222333000181' }, // divergente para testar role="alert"
      destinacaoPadrao: 'comercializacao',
    });

    const container = w.document.getElementById('e3-v892-root');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(AuditoriaUploadPanel, {
            section: 'contexto_pr',
            extractedInvoice: montarNfe938571(),
            dataEntradaFisicaPR: '',
            exibirAvisoDataEntradaEstimada: true,
          }),
          React.createElement(DemonstrativoIncidenciasCard, { demonstrativo: demo })
        )
      );
    });

    const labelData = container.querySelector('label[for="auditoria-data-entrada-fisica-pr"]');
    const inputData = container.querySelector('#auditoria-data-entrada-fisica-pr');
    assert.ok(labelData && inputData, 'Input Data de Entrada Física no PR deve possuir <label htmlFor>');
    assert.ok(container.querySelector('[role="alert"][data-testid="alerta-divergencia-cnpj-demo"]'));
    assert.ok(container.querySelector('[data-testid="demo-incidencias-kpis"]'));
    assert.ok(container.querySelector('[data-testid="tabela-guias-a-pagar"]'));

    const btnDetalhe = container.querySelector('table[data-testid="tabela-demo-incidencias-itens"] button[aria-expanded]');
    assert.ok(btnDetalhe);
    assert.equal(btnDetalhe.getAttribute('aria-expanded'), 'false');
    await act(async () => {
      btnDetalhe.click();
    });
    assert.equal(btnDetalhe.getAttribute('aria-expanded'), 'true');
    assert.ok(container.textContent?.includes('Pilar D — Orientação para Operações Futuras (ERP)'));
    assert.equal(actWarnings.length, 0, `Avisos act(): ${actWarnings.join(' | ')}`);

    await act(async () => {
      root.unmount();
    });
  } finally {
    console.error = prev.consoleError;
    g.window = prev.window;
    g.document = prev.document;
    if (prev.navigator !== undefined) Object.defineProperty(g, 'navigator', { value: prev.navigator, writable: true, configurable: true });
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
});

test('E3-V892-5 Limpeza definitiva de 1015 e fronteira DEP-1', async () => {
  const sem1015 = [
    'components/auditoria/AuditoriaUploadPanel.tsx',
    'components/auditoria/AuditoriaDifalResumoCard.tsx',
    'components/auditoria/DemonstrativoIncidenciasCard.tsx',
    'lib/fiscal/fontes-normativas.ts',
    'lib/fiscal/difal-pr.ts',
  ];
  for (const rel of sem1015) {
    const src = await fs.readFile(path.join(ROOT, rel), 'utf8');
    assert.ok(!/\b1015\b/.test(src), `${rel} não pode conter código legado 1015`);
  }
  const dep1 = [
    'components/auditoria/DemonstrativoIncidenciasCard.tsx',
    'lib/relatorio-de-para-html.ts',
    'lib/relatorio-de-para-txt.ts',
    'lib/fiscal/demonstrativo-incidencias-entrada.ts',
    'lib/fiscal/fontes-normativas.ts',
  ];
  for (const rel of dep1) {
    const src = await fs.readFile(path.join(ROOT, rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src) && !/require\s*\(\s*['"]node:/.test(src), `Violação DEP-1 em ${rel}`);
  }
});
