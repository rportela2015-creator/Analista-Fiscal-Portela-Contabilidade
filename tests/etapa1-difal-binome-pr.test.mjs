/**
 * Suíte Etapa 1 — Base Normativa PR (Res. SEFA nº 1.245/2025 + CEST 12.002.00),
 * Resolver Trivalente Kleene (NCM × Segmento/CEST) e Rule Engine em 5 Camadas (`difal-pr`).
 *
 * 100% determinística, offline, zero Ollama/LLM, zero violações DEP-1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  calcularMvaAjustadaInterestadual,
  resolverCestMvaSeguro,
} from '../lib/fiscal/cest-mva-resolver.ts';
import {
  apurarDifalEntradaPR,
} from '../lib/engine/difal-pr.ts';
import {
  auditarDifalCompletoEntradaPR,
  calcularDifalItemEntradaPR,
  calcularPrazoRecolhimentoDifalPR,
  consolidarMultiplasNotasDifalPR,
} from '../lib/fiscal/difal-pr.ts';
import { verificarExclusaoStPr } from '../lib/engine/matriz-icms-pr.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';

const ROOT = process.cwd();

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
    emitente: {
      cnpj: '00808396000521',
      nome: 'CORTAG INDUSTRIA E COMERCIO LTDA',
      uf: 'SP',
      crt: '3',
    },
    destinatario: {
      cnpj: '80815574000157',
      nome: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA',
      uf: 'PR',
      crt: '1',
      ie: '2140106073',
    },
    itens: [
      // 11 ferramentas (Segmento 08 — Protocolo ICMS nº 111/2026) -> BC-ST = 7993.37, ICMS-ST = 1387.80
      { index: 1, cProd: '62431', xProd: 'BROCA DE ACO RAPIDO 2,0 mm', ncm: '82075011', cest: '0801300', cfop: '6101', vProd: 9.37, tributos: { cstIcms: '00', orig: 5, pICMS: 12, vICMS: 1.12, vIPI: 0.49 } },
      { index: 2, cProd: '62435', xProd: 'BROCA DE ACO RAPIDO 3,5 mm', ncm: '82075011', cest: '0801300', cfop: '6101', vProd: 14.34, tributos: { cstIcms: '00', orig: 5, pICMS: 12, vICMS: 1.72, vIPI: 0.75 } },
      // Itens #3..#7: 3925.90.90 com CEST XML 10.017.00 (diverge de 10.016.00) -> dispensado por CEST_XML_DIVERGENTE_ANEXO_IX_PR
      { index: 3, cProd: '61538', xProd: 'CUNHA NIVELAMENTO SLIM', ncm: '39259090', cest: '1001700', cfop: '6101', vProd: 1592.72, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 191.13, vIPI: 51.76 } },
      { index: 4, cProd: '61334', xProd: 'ESPACADOR NIVELADOR 1,0 mm ECO', ncm: '39259090', cest: '1001700', cfop: '6101', vProd: 759.08, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 91.09, vIPI: 24.67 } },
      { index: 5, cProd: '61534', xProd: 'ESPACADOR NIVELADOR SLIM 1,0 mm', ncm: '39259090', cest: '1001700', cfop: '6101', vProd: 740.27, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 88.83, vIPI: 24.06 } },
      { index: 6, cProd: '61535', xProd: 'ESPACADOR NIVELADOR SLIM 1,5 mm', ncm: '39259090', cest: '1001700', cfop: '6101', vProd: 740.27, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 88.83, vIPI: 24.06 } },
      { index: 7, cProd: '61536', xProd: 'ESPACADOR NIVELADOR SLIM 2,0 mm', ncm: '39259090', cest: '1001700', cfop: '6101', vProd: 2220.77, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 266.50, vIPI: 72.18 } },
      // Mais ferramentas
      { index: 8, cProd: '60753', xProd: 'LAMINA DE SERRA CIRCULAR 185 mm', ncm: '82023100', cest: '0800700', cfop: '6102', vProd: 526.49, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 21.06, vIPI: 27.38 } },
      { index: 9, cProd: '63506', xProd: 'LIXADEIRA DE PAREDE E TETO 750W', ncm: '84672999', cest: '0801900', cfop: '6102', vProd: 1155.38, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 46.22, vIPI: 60.08 } },
      { index: 10, cProd: '60863', xProd: 'DISCO CORTE DIAMANTADO TURBO 110 mm', ncm: '68042119', cest: '0800300', cfop: '6102', vProd: 880.84, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 35.24, vIPI: 0 } },
      // Item #11: NCM 3506.10.90 fora da ST de construção PR
      { index: 11, cProd: '63103', xProd: 'PU 40 HIBRIDO CORTAG 360G (BRANCO)', ncm: '35061090', cfop: '6102', vProd: 228.72, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 27.45, vIPI: 0 } },
      // Item #12: 3926.90.90 / CEST 10.020.00 (MVA 77,03% -> 111,12% ajustada a 4%) ST já retida = R$ 134,92
      { index: 12, cProd: '62152', xProd: 'SUPORTE POLIURETANO DISCO POLIMENTO', ncm: '39269090', cest: '1002000', cfop: '6403', vProd: 327.63, tributos: { cstIcms: '10', orig: 1, pICMS: 4, vICMS: 13.11, vBCST: 759.13, pICMSST: 19.5, vICMSST: 134.92, pMVAST: 111.12, vIPI: 31.94 } },
      // Item #13: NCM 3506.91.20 fora da ST de construção PR
      { index: 13, cProd: '63105', xProd: 'VEDA CALHA ACRILICO CORTAG 400G', ncm: '35069120', cfop: '6102', vProd: 203.04, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 24.36, vIPI: 0 } },
      // Restante das ferramentas (total 11 itens de ferramenta)
      { index: 14, cProd: '60864', xProd: 'LAMINA DE SERRA CIRCULAR 110 mm', ncm: '82023100', cest: '0800700', cfop: '6102', vProd: 855.75, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 34.23, vIPI: 44.50 } },
      { index: 15, cProd: '61825', xProd: 'DISCO DE CORTE INOX 115 mm', ncm: '68042211', cest: '0800300', cfop: '6102', vProd: 451.35, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 18.05, vIPI: 0 } },
      { index: 16, cProd: '62286', xProd: 'BROCA CONCRETO 4,0 mm', ncm: '82075011', cest: '0801300', cfop: '6102', vProd: 23.07, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 0.92, vIPI: 1.20 } },
      { index: 17, cProd: '62289', xProd: 'BROCA CONCRETO 6,5 mm', ncm: '82075011', cest: '0801300', cfop: '6102', vProd: 30.81, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 1.23, vIPI: 1.60 } },
      { index: 18, cProd: '61912', xProd: 'BROCA ACO RAPIDO 3,0 mm', ncm: '82075011', cest: '0801300', cfop: '6102', vProd: 17.77, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 0.71, vIPI: 0.92 } },
      { index: 19, cProd: '60899', xProd: 'LAMINA DE SERRA CIRCULAR 150 mm', ncm: '82023100', cest: '0800700', cfop: '6102', vProd: 260.62, tributos: { cstIcms: '00', orig: 1, pICMS: 4, vICMS: 10.42, vIPI: 4.41 } },
    ],
  };
}

function criarLorenzetti3099864() {
  // 20 itens 8516 + CEST 12.002.00 -> BaseOp = 26471.29 (vProd 26140.83 + vIPI 330.46), BC-ST = 39643.40, ICMS-ST = 4593.56
  const itens = Array.from({ length: 20 }, (_, i) => {
    const ultimo = i === 19;
    const vProd = ultimo ? 1440.83 : 1300.0;
    const vIpi = ultimo ? 16.96 : 16.5;
    const vIcms = new DecimalHalfEven(vProd).mul(0.12).toDecimalPlaces(2).toNumber();
    const ncm = i % 3 === 0 ? '85161000' : i % 3 === 1 ? '85168010' : '85169000';
    return {
      index: i + 1,
      cProd: `LOR-${String(i + 1).padStart(2, '0')}`,
      xProd:
        ncm === '85161000'
          ? 'DUCHA ELETRICA LORENZETTI 220V'
          : ncm === '85168010'
          ? 'RESISTENCIA ELETRICA LORENZETTI'
          : 'PARTE CHUVEIRO ELETRICO LORENZETTI',
      ncm,
      cest: '1200200',
      cfop: '6101',
      vProd,
      tributos: {
        cstIcms: '00',
        orig: 0,
        pICMS: 12,
        vICMS: vIcms,
        vIPI: vIpi,
        vICMSST: 0,
      },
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
    emitente: {
      cnpj: '61413282000143',
      nome: 'LORENZETTI S/A INDUSTRIAS BRASILEIRAS ELETROMETALURGICAS',
      uf: 'SP',
      crt: '3',
    },
    destinatario: {
      cnpj: '80815574000157',
      nome: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA',
      uf: 'PR',
      crt: '1',
      ie: '2140106073',
    },
    itens,
  };
}

function criarLorenzetti3099866() {
  // 7 itens bonificação CFOP 6910 / CST 41 -> BC-ST = 2735.74, ICMS-ST = 533.48 (vICMS = 0)
  const valores = [180.0, 210.0, 240.0, 270.0, 300.0, 310.0, 316.75];
  const itens = valores.map((vProd, i) => ({
    index: i + 1,
    cProd: `BON-${String(i + 1).padStart(2, '0')}`,
    xProd: i % 2 === 0 ? 'DUCHA ELETRICA BONIFICADA' : 'RESISTENCIA BONIFICADA',
    ncm: i % 2 === 0 ? '85161000' : '85168010',
    cest: '1200200',
    cfop: '6910',
    vProd,
    infAdFisco: 'Bonificacao amparada por liminar judicial SP - nao recolhido ICMS',
    tributos: {
      cstIcms: '41',
      orig: 0,
      vICMS: 0,
      vICMSST: 0,
    },
  }));
  return {
    identificacao: {
      chaveAcesso: '35261061413282000143550010030998661000000010',
      numero: '3099866',
      serie: '1',
      dataEmissao: '2026-10-15T11:00:00-03:00',
      ufEmitente: 'SP',
      finNFe: '1',
    },
    emitente: {
      cnpj: '61413282000143',
      nome: 'LORENZETTI S/A',
      uf: 'SP',
      crt: '3',
    },
    destinatario: {
      cnpj: '80815574000157',
      nome: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA',
      uf: 'PR',
      crt: '1',
      ie: '2140106073',
    },
    itens,
  };
}

test('E1-1 Cortag 943189 (CRT 1 Revenda, 19 itens): BC-ST 7.993,37, ST 1.387,80, trava 10.017.00, prova 10.020.00 (77,03%/111,12%), 3506 fora ST e venc. 03/02/2027', () => {
  const res = auditarDifalCompletoEntradaPR(criarCortag943189(), {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
    dataReferenciaPrazo: '2026-12-22',
  });

  assert.equal(res.demonstrativoDifalPR.itens.length, 19);
  assert.equal(res.resumoDifalNota.qtdItensStEntradaArt11, 11);
  assert.equal(res.demonstrativoDifalPR.somatorio.totalBaseStEntrada, 7993.37);
  assert.equal(res.resumoDifalNota.totalBaseStEntrada, 7993.37);
  assert.equal(res.resumoDifalNota.totalIcmsStEntrada, 1387.8);
  assert.equal(res.resumoDifalNota.totalGeralRecolher, 1387.8);
  assert.equal(res.demonstrativoDifalPR.prazoRecolhimento.dataVencimentoFormatada, '03/02/2027');
  assert.equal(res.demonstrativoDifalPR.prazoRecolhimento.statusPrazo, 'EM_ABERTO');
  assert.ok(!res.demonstrativoDifalPR.prazoRecolhimento.codigosEfd.includes('E111'));
  assert.match(res.demonstrativoDifalPR.prazoRecolhimento.fundamentoLegal, /123\/2006/);
  assert.match(res.demonstrativoDifalPR.prazoRecolhimento.fundamentoLegal, /11\.314\/2025/);

  // Protocolo 111/2026 citado nas ferramentas
  assert.match(res.itensDiagnostico['62431'].protocoloRevogado || '', /111\/2026/);
  assert.match(res.itensDiagnostico['62431'].fundamentacaoLegal || '', /111\/2026/);

  // Itens #3..#7: 3925.90.90 / 10.017.00 -> cestDivergente + CEST_XML_DIVERGENTE_ANEXO_IX_PR
  for (const cod of ['61538', '61334', '61534', '61535', '61536']) {
    const d = res.itensDiagnostico[cod];
    assert.equal(d.modalidade, 'DISPENSADO');
    assert.equal(d.cestDivergente, true);
    assert.equal(d.valorTotalDebito, 0);
    assert.ok(d.alertasAuditoria?.some((a) => a.includes('CEST_XML_DIVERGENTE_ANEXO_IX_PR')));
  }

  // Item #12: 3926.90.90 / 10.020.00 -> MVA oficial Res. 1.245/2025 = 77,03% (aj. 4% = 111,12% -> R$ 134,92), dispensado ST retida
  const d12 = res.itensDiagnostico['62152'];
  assert.equal(d12.modalidade, 'DISPENSADO');
  assert.equal(d12.valorTotalDebito, 0);
  assert.equal(d12.mvaOriginalPct, 77.03);
  const aj12 = calcularMvaAjustadaInterestadual({
    mvaOriginalPct: 77.03,
    aliqInterPct: 4,
    aliqIntraDestinoPct: 19.5,
    remetenteSimplesNacional: false,
  });
  assert.equal(aj12.mvaAplicadaPct, 111.12);
  const st12 = new DecimalHalfEven(327.63 + 31.94)
    .mul(2.1112)
    .mul(0.195)
    .minus(13.11)
    .toDecimalPlaces(2)
    .toNumber();
  assert.equal(st12, 134.92);

  // Itens #11 e #13: NCM 3506 fora da ST construção PR
  for (const cod of ['63103', '63105']) {
    const d = res.itensDiagnostico[cod];
    assert.equal(d.statusSt, 'FORA_ANEXO_IX_PR');
    assert.equal(d.modalidade, 'DISPENSADO');
    assert.equal(d.valorTotalDebito, 0);
    assert.ok(!d.alertasAuditoria?.some((a) => a.includes('CEST_XML_DIVERGENTE_ANEXO_IX_PR')));
  }
});

test('E1-2 Lorenzetti 3099864 (20 itens 8516 + 12.002.00): SUJEITO_ST Seg. 12, Prot. 95/2026, BC-ST 39.643,40, ST 4.593,56 e alerta MVA estimada', () => {
  const res = auditarDifalCompletoEntradaPR(criarLorenzetti3099864(), {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
  });

  assert.equal(res.demonstrativoDifalPR.itens.length, 20);
  assert.equal(res.resumoDifalNota.qtdItensStEntradaArt11, 20);
  assert.equal(res.demonstrativoDifalPR.somatorio.totalBaseStEntrada, 39643.4);
  assert.equal(res.resumoDifalNota.totalIcmsStEntrada, 4593.56);
  assert.equal(res.resumoDifalNota.totalGeralRecolher, 4593.56);

  const d1 = res.itensDiagnostico['1'];
  assert.equal(d1.statusSt, 'SUJEITO_ST');
  assert.equal(d1.cestAplicadoAnexoIX, '12.002.00');
  assert.equal(d1.mvaOriginalPct, 37);
  assert.equal(d1.mvaAjustadaPct, 49.76);
  assert.equal(d1.mvaAplicadaTipo, 'AJUSTADA');
  assert.equal(d1.mvaEstimadaPendenteConfirmacao, false);
  assert.match(d1.protocoloRevogado || '', /95\/2026/);
  assert.match(d1.regraMvaFundamento || '', /95\/2026/);

  // Quando flag mvaEstimadaPendenteConfirmacaoOverride === true, deve emitir alerta explícito na memória
  const diagEst = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '1200200',
    xProd: 'DUCHA ELETRICA',
    cfop: '6101',
    cstIcms: '00',
    origemMercadoria: 0,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
    vProd: 1000,
    pIcmsOrigemPct: 12,
    vIcmsOrigem: 120,
    mvaEstimadaPendenteConfirmacaoOverride: true,
  });
  assert.equal(diagEst.mvaEstimadaPendenteConfirmacao, true);
  assert.ok(diagEst.memoriaCalculo.some((m) => m.includes('MVA_ESTIMADA_PENDENTE_CONFIRMACAO') && m.includes('Art. 17')));
  assert.ok(diagEst.alertasAuditoria?.some((a) => a.includes('MVA_ESTIMADA_PENDENTE_CONFIRMACAO')));
});

test('E1-3 Lorenzetti 3099866 (Bonificação CFOP 6910 / CST 41, 7 itens 12.002.00): Consulta SEFA/PR 43/2019, BC-ST 2.735,74, ST 533,48 e consolidado 5.127,04', () => {
  const res64 = auditarDifalCompletoEntradaPR(criarLorenzetti3099864(), {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
  });
  const res66 = auditarDifalCompletoEntradaPR(criarLorenzetti3099866(), {
    crtDestinatario: 1,
    inscritoEstadualPR: true,
    destinacaoPadrao: 'comercializacao',
    incluirIbsCbsBcIcms: false,
  });

  assert.equal(res66.resumoDifalNota.qtdItensStEntradaArt11, 7);
  assert.equal(res66.demonstrativoDifalPR.somatorio.totalBaseStEntrada, 2735.74);
  assert.equal(res66.resumoDifalNota.totalIcmsStEntrada, 533.48);
  assert.equal(res66.resumoDifalNota.totalGeralRecolher, 533.48);

  const d1 = res66.itensDiagnostico['1'];
  assert.equal(d1.valorIcmsOrigem, 0);
  assert.match(d1.fundamentacaoLegal, /43\/2019/);
  assert.ok(d1.memoriaCalculo.some((m) => m.includes('43/2019') && m.includes('não vincula a SEFA/PR')));

  const consolidado = consolidarMultiplasNotasDifalPR([
    res64.demonstrativoDifalPR,
    res66.demonstrativoDifalPR,
  ]);
  assert.equal(consolidado.totalIcmsStEntrada, 5127.04);
  assert.equal(consolidado.totalDifalGeral, 5127.04);
});

test('E1-4 Colisão 8516 (3 ramos Kleene: V / F / U) + fall-through obrigatório pós-exclusão + 8516.60 fora de 12.002.00', () => {
  // Ramo F (12% Revenda): Chaleira elétrica 8516.10.00 + CEST 21.043.00 -> EXCLUIDO_ST_PR + R$ 0,00
  const diagChaleira12 = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '2104300',
    xProd: 'CHALEIRA ELETRICA 1,7L',
    cfop: '6102',
    cstIcms: '00',
    origemMercadoria: 0,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
    vProd: 1000,
    pIcmsOrigemPct: 12,
    vIcmsOrigem: 120,
  });
  assert.equal(diagChaleira12.statusSt, 'EXCLUIDO_ST_PR');
  assert.equal(diagChaleira12.modalidade, 'DISPENSADO');
  assert.equal(diagChaleira12.valorTotalDebito, 0);
  assert.match(diagChaleira12.decretoExclusaoSt || '', /12\.828\/2026/);

  // Ramo F (4% Revenda): fall-through obrigatório para Antecipação Art. 16 (15,5% CRT 1; 8% CRT 3)
  const diagChaleira4Sn = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '2104300',
    xProd: 'CHALEIRA ELETRICA IMPORTADA 1,7L',
    cfop: '6102',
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
  assert.equal(diagChaleira4Sn.statusSt, 'EXCLUIDO_ST_PR');
  assert.equal(diagChaleira4Sn.modalidade, 'ANTECIPACAO_4_PCT_ART16');
  assert.equal(diagChaleira4Sn.valorAntecipacaoArt16, 155);
  assert.equal(diagChaleira4Sn.valorTotalDebito, 155);

  const diagChaleira4Normal = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '2104300',
    xProd: 'CHALEIRA ELETRICA IMPORTADA 1,7L',
    cfop: '6102',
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
  assert.equal(diagChaleira4Normal.statusSt, 'EXCLUIDO_ST_PR');
  assert.equal(diagChaleira4Normal.modalidade, 'ANTECIPACAO_4_PCT_ART16');
  assert.equal(diagChaleira4Normal.valorAntecipacaoArt16, 80);

  // Ramo U: 8516.10.00 SEM <CEST> -> PENDENTE_CONFERENCIA_ANEXO_IX com valorRiscoStEstimado > 0
  const diagSemCest = apurarDifalEntradaPR({
    ncm: '85161000',
    xProd: 'AQUECEDOR ELETRICO NAO IDENTIFICADO',
    cfop: '6102',
    cstIcms: '00',
    origemMercadoria: 0,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
    vProd: 1000,
    pIcmsOrigemPct: 12,
    vIcmsOrigem: 120,
  });
  assert.equal(diagSemCest.statusSt, 'PENDENTE_CONFERENCIA_ANEXO_IX');
  assert.equal(diagSemCest.modalidade, 'PENDENTE_CONFERENCIA_ANEXO_IX');
  assert.deepEqual(diagSemCest.segmentosConflitantes, ['12', '21']);
  assert.equal(diagSemCest.valorTotalDebito, 0);
  assert.ok((diagSemCest.valorRiscoStEstimado ?? 0) > 0);
  assert.equal(diagSemCest.exigeRecolhimento, false);

  // 8516.60.00 (forno/fogareiro) NÃO entra em 12.002.00
  const resForno = resolverCestMvaSeguro({
    ncm: '85166000',
    uf: 'PR',
    dataFatoGerador: '2026-10-15',
  });
  assert.equal(resForno.statusSt, 'EXCLUIDO_ST_PR');
  assert.equal(resForno.sujeitoSt, false);

  // Matriz verifica exclusão respeitando segmento: 85161000 + 1200200 NÃO é excluído
  assert.equal(verificarExclusaoStPr('85161000', '1200200', '2026-10-15').excluidoDaSt, false);
  assert.equal(verificarExclusaoStPr('85161000', '2104300', '2026-10-15').excluidoDaSt, true);
});

test('E1-5 Bonificação fora da ST (CFOP 6910 / CST 41): Dispensado (Bonificação / Não Incidência CST 41), Inter 0,0% e Total 0', () => {
  const item = calcularDifalItemEntradaPR({
    nItem: 1,
    cProd: 'BRINDE-01',
    xProd: 'ADESIVO PROMOCIONAL',
    ncm: '49111090',
    cfop: '6910',
    cstIcms: '41',
    origemMercadoria: 0,
    destinacao: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
    vProd: 500,
    vIcmsOrigem: 0,
  });

  assert.equal(item.modalidade, 'DISPENSADO');
  assert.equal(item.statusRotulo, 'Dispensado (Bonificação / Não Incidência CST 41)');
  assert.equal(item.aliqInter, 0);
  assert.equal(item.valorDifalTotal, 0);
});

test('E1-6 Regras complementares: DIFAL Base Dupla, emit.CRT=1 MVA Original, CST 61, ST indevida, orig×pICMS×nFCI, prazo atraso e Res. 1.245/2025', async () => {
  // 1) DIFAL Base Dupla R$ 1.000,00 -> 12% = R$ 93,17 e 4% = R$ 192,55
  const dif12 = apurarDifalEntradaPR({
    ncm: '84713012',
    vProd: 1000,
    pIcmsOrigemPct: 12,
    vIcmsOrigem: 120,
    finalidadeEntrada: 'uso_consumo',
    crtEmitente: 3,
    crtDestinatario: 3,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
  });
  assert.equal(dif12.valorTotalDebito, 93.17);

  const dif4 = apurarDifalEntradaPR({
    ncm: '84713012',
    origemMercadoria: 1,
    vProd: 1000,
    pIcmsOrigemPct: 4,
    vIcmsOrigem: 40,
    finalidadeEntrada: 'uso_consumo',
    crtEmitente: 3,
    crtDestinatario: 3,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
  });
  assert.equal(dif4.valorTotalDebito, 192.55);

  // 2) emit.CRT = 1 aplica MVA Original (37% sem ajuste)
  const diagSnEmit = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '1200200',
    xProd: 'CHUVEIRO ELETRICO',
    cfop: '6102',
    csosn: '102',
    origemMercadoria: 0,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 1,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
    vProd: 1000,
    vIcmsOrigem: 0,
  });
  assert.equal(diagSnEmit.mvaAplicadaTipo, 'ORIGINAL');
  assert.equal(diagSnEmit.mvaAjustadaPct, 37);

  // 3) Combustível Monofásico CST 61 isolado
  const diagCst61 = apurarDifalEntradaPR({
    ncm: '27101921',
    cstIcms: '61',
    cfop: '6652',
    vProd: 5000,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
  });
  assert.equal(diagCst61.statusSt, 'MONOFASICO_AD_REM');
  assert.equal(diagCst61.valorTotalDebito, 0);
  assert.match(diagCst61.statusRotulo || '', /CST 61/);

  // 4) ST retida indevidamente em item excluído (8516.10.00 + 21.043.00 com vICMSST > 0)
  const diagStIndevida = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '2104300',
    cfop: '6403',
    cstIcms: '10',
    vProd: 1000,
    vIcmsStDestacado: 150,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
  });
  assert.equal(diagStIndevida.stRetidaIndevidamente, true);
  assert.ok(diagStIndevida.alertasAuditoria?.some((a) => a.includes('ST_RETIDA_INDEVIDAMENTE_ITEM_EXCLUIDO_PR')));

  // 5) Auditoria cruzada orig × pICMS × nFCI
  const diagFci = apurarDifalEntradaPR({
    ncm: '84713012',
    origemMercadoria: 3,
    pIcmsOrigemPct: 12,
    vProd: 1000,
    cfop: '6102',
    cstIcms: '00',
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
  });
  assert.ok(diagFci.alertasAuditoria?.some((a) => a.includes('AUSENCIA_NFCI_CONV_38_2013')));
  assert.ok(diagFci.alertasAuditoria?.some((a) => a.includes('13/2012')));

  // 6) Prazo EM_ABERTO vs EM_ATRASO + Lei PR nº 11.580/1996 (Arts. 55 e 77)
  const prazoAberto = calcularPrazoRecolhimentoDifalPR('2026-12-10', 'simples_nacional', true, {
    temStAnexoIx: true,
    temDifalConsumoAtivo: false,
    dataReferenciaPrazo: '2026-12-22',
  });
  assert.equal(prazoAberto.statusPrazo, 'EM_ABERTO');
  assert.match(prazoAberto.baseLegalAtraso || '', /55.*77/);

  const prazoAtraso = calcularPrazoRecolhimentoDifalPR('2026-10-15', 'simples_nacional', true, {
    temStAnexoIx: true,
    temDifalConsumoAtivo: false,
    dataReferenciaPrazo: '2026-12-22',
  });
  assert.equal(prazoAtraso.statusPrazo, 'EM_ATRASO');
  assert.equal(prazoAtraso.dataVencimentoFormatada, '03/12/2026');

  // 7) Res. SEFA nº 1.245/2025 (efeitos 01/04/2026) — antes vs depois
  assert.equal(resolverCestMvaSeguro({ ncm: '39259000', cest: '1001600', uf: 'PR', dataFatoGerador: '2026-03-31' }).mvaOriginalPct, 45);
  assert.equal(resolverCestMvaSeguro({ ncm: '39259000', cest: '1001600', uf: 'PR', dataFatoGerador: '2026-04-01' }).mvaOriginalPct, 62.58);
  assert.equal(resolverCestMvaSeguro({ ncm: '39269090', cest: '1002000', uf: 'PR', dataFatoGerador: '2026-04-01' }).mvaOriginalPct, 77.03);
  assert.equal(resolverCestMvaSeguro({ ncm: '33051000', cest: '2001700', uf: 'PR', dataFatoGerador: '2026-04-01' }).mvaOriginalPct, 42.11);

  // 8) Fronteira DEP-1: zero node:* em lib/fiscal/* e lib/engine/* editados
  for (const rel of ['lib/fiscal/cest-mva-resolver.ts', 'lib/fiscal/difal-pr.ts', 'lib/engine/difal-pr.ts', 'lib/engine/matriz-icms-pr.ts']) {
    const src = await fs.readFile(path.join(ROOT, rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src) && !/require\s*\(\s*['"]node:/.test(src), `Violação DEP-1 em ${rel}`);
  }
});

test('E1-7 Regressões @code-reviewer (4 Críticos + Médios): 3926.90.90 sem CEST, datas DD/MM/YYYY, 8507.80.00+21.043.00, CST 60 excluído, 3506+01.001.00, ufOrigem omitida e consolidado multi-notas', () => {
  // C-1: 3926.90.90 sem <CEST> e sem descrição conclusiva -> PENDENTE_CONFERENCIA_ANEXO_IX (nunca cai em Chupetas 20.040.00)
  const amb3926 = resolverCestMvaSeguro({
    ncm: '39269090',
    descricao: 'PECA PLASTICA GENERICA',
    uf: 'PR',
    dataFatoGerador: '2026-04-01',
    modoEstritoBinomio: true,
  });
  assert.equal(amb3926.statusSt, 'PENDENTE_CONFERENCIA_ANEXO_IX');
  assert.equal(amb3926.sujeitoSt, false);
  assert.deepEqual(amb3926.segmentosConflitantes, ['10', '20']);

  // C-1b: 3926.90.90 sem <CEST> com descrição inequívoca de chupeta continua em 20.040.00
  const chupeta = resolverCestMvaSeguro({
    ncm: '39269090',
    descricao: 'CHUPETA SILICONE INFANTIL',
    uf: 'PR',
    dataFatoGerador: '2026-04-01',
  });
  assert.equal(chupeta.statusSt, 'SUJEITO_ST');
  assert.equal(chupeta.cestTabela, '2004000');

  // C-2: Datas DD/MM/YYYY em calcularPrazoRecolhimentoDifalPR e apurarDifalEntradaPR
  const prazoBr = calcularPrazoRecolhimentoDifalPR('15/10/2026', 'simples_nacional', true, {
    temStAnexoIx: true,
    temDifalConsumoAtivo: false,
    dataReferenciaPrazo: '22/12/2026',
  });
  assert.equal(prazoBr.dataFatoGerador, '2026-10-15');
  assert.equal(prazoBr.dataVencimento, '2026-12-03');
  assert.equal(prazoBr.statusPrazo, 'EM_ATRASO');

  const diagBr = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '2104300',
    cfop: '6102',
    cstIcms: '00',
    origemMercadoria: 1,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '15/10/2026',
    vProd: 1000,
    pIcmsOrigemPct: 4,
    vIcmsOrigem: 40,
  });
  assert.equal(diagBr.statusSt, 'EXCLUIDO_ST_PR');
  assert.equal(diagBr.modalidade, 'ANTECIPACAO_4_PCT_ART16');
  assert.equal(diagBr.valorAntecipacaoArt16, 155);

  // C-3: 8507.80.00 com CEST excluído 21.043.00 -> EXCLUIDO_ST_PR (nunca reescreve para 21.039.00)
  const batExcl = resolverCestMvaSeguro({
    ncm: '85078000',
    cest: '2104300',
    uf: 'PR',
    dataFatoGerador: '2026-10-15',
  });
  assert.equal(batExcl.statusSt, 'EXCLUIDO_ST_PR');
  assert.equal(batExcl.sujeitoSt, false);
  assert.equal(verificarExclusaoStPr('85078000', '2104300', '2026-10-15').excluidoDaSt, true);
  assert.equal(verificarExclusaoStPr('85078000', '2103900', '2026-10-15').excluidoDaSt, false);

  // C-4: CST 60 / CSOSN 500 em item excluído com vICMSST=0 -> stRetidaIndevidamente === true + alerta
  const cst60Excl = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '2104300',
    cfop: '6403',
    cstIcms: '60',
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
    vProd: 1000,
    vIcmsStDestacado: 0,
  });
  assert.equal(cst60Excl.stRetidaIndevidamente, true);
  assert.ok(cst60Excl.alertasAuditoria?.some((a) => a.includes('ST_RETIDA_INDEVIDAMENTE_ITEM_EXCLUIDO_PR')));

  // M-5: 3506.91.20 com CEST 01.001.00 (Autopeças) NÃO é bloqueado pela regra exclusiva de Construção PR (Seg. 10)
  const auto3506 = resolverCestMvaSeguro({
    ncm: '35069120',
    cest: '0100100',
    uf: 'PR',
    dataFatoGerador: '2026-10-15',
  });
  assert.notEqual(auto3506.foraDaStConstrucaoPr, true);

  // M-7: Sem ufOrigem, não presume Protocolo ICMS nº 95/2026 (exclusivo SP -> PR)
  const semUfOrigem = resolverCestMvaSeguro({
    ncm: '85161000',
    cest: '1200200',
    uf: 'PR',
    dataFatoGerador: '2026-10-15',
  });
  assert.equal(semUfOrigem.protocoloRevogado, undefined);

  // M-10: emit.CRT=1 sem vIcmsOrigem não presume crédito de origem de 12%
  const snSemCred = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '1200200',
    xProd: 'CHUVEIRO ELETRICO',
    cfop: '6102',
    csosn: '102',
    origemMercadoria: 0,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 1,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
    vProd: 1000,
    pIcmsOrigemPct: 12,
  });
  assert.equal(snSemCred.valorIcmsOrigem, 0);
  assert.equal(snSemCred.valorIcmsStEntrada, 267.15);

  // M-11: Camada 4C cita Art. 16, caput (nunca Art. 16, § 1º, I)
  const nacExcl = apurarDifalEntradaPR({
    ncm: '85161000',
    cest: '2104300',
    xProd: 'CHALEIRA ELETRICA',
    cfop: '6102',
    cstIcms: '00',
    origemMercadoria: 0,
    finalidadeEntrada: 'comercializacao',
    crtEmitente: 3,
    crtDestinatario: 1,
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-10-15',
    vProd: 1000,
    pIcmsOrigemPct: 12,
    vIcmsOrigem: 120,
  });
  assert.match(nacExcl.motivoDispensa || '', /Art\. 16, caput/);
  assert.ok(!/§ 1º, I/.test(nacExcl.motivoDispensa || ''));

  // Chamada legada de verificarExclusaoStPr passando data como 2º argumento não é tratada como CEST
  assert.equal(verificarExclusaoStPr('85171300', '2026-06-01').excluidoDaSt, true);

  // M-13: consolidarMultiplasNotasDifalPR propaga totalValorRiscoStEstimado e qtdItensPendenteConferenciaSt
  const resPend = auditarDifalCompletoEntradaPR(
    {
      identificacao: { numero: '999', dataEmissao: '2026-10-15' },
      emitente: { uf: 'SP', crt: '3' },
      destinatario: { uf: 'PR', crt: '1' },
      itens: [
        { index: 1, cProd: 'PEND-1', xProd: 'APARELHO 8516 SEM CEST', ncm: '85161000', cfop: '6102', vProd: 1000, tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 120 } },
      ],
    },
    { crtDestinatario: 1, destinacaoPadrao: 'comercializacao' }
  );
  const consPend = consolidarMultiplasNotasDifalPR([resPend.demonstrativoDifalPR]);
  assert.equal(consPend.qtdItensPendenteConferenciaSt, 1);
  assert.ok((consPend.totalValorRiscoStEstimado ?? 0) > 0);
});
