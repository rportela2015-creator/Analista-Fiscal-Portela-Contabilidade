/**
 * Suíte v8.9.4 — Emissão Assistida de GR-PR (Paraná) com Campos Dinâmicos & Espelho Imprimível
 *
 * Cobre:
 *  - GRPR-1: Códigos dinâmicos NPF nº 073/2010 / NPF nº 024/2016 (1228, 1015, 1414, 503-7, 504-5, MANUAL),
 *            GNRE 10014-5 (DeSTDA SN), vedação de atribuição automática ao SN (CRT 1), MEI (CRT 4)
 *            e preservação integral de rules/arrecadacao-pr.json.
 *  - GRPR-2: Prazos dinâmicos NF-e 938571 (2026-11-28 -> 11/2026 / 04/01/2027, 2026-12-02 -> 12/2026 / 03/02/2027),
 *            flag emAtraso, desseleção de item em DecimalHalfEven e bloqueio com 0 itens selecionados.
 *  - GRPR-3: Guarda de CNPJ divergente (bloqueio + liberação por confirmação explícita preservando CNPJ do XML)
 *            e Espelho HTML imprimível (CSP <meta>, banner não oficial, zero onclick, escape XSS).
 *  - GRPR-4: Montagem JSDOM do GuiaRecolhimentoPrDrawer (role="dialog", aria-modal, aria-labelledby,
 *            label htmlFor, troca de modalidade, alteração de data, checkbox CNPJ liberando link Portal GR-PR,
 *            0 warnings act(...), <= 350 linhas, DEP-1 zero node:* e TAILWIND_HITS = 0).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import { montarDemonstrativoIncidenciasEntrada } from '../lib/fiscal/demonstrativo-incidencias-entrada.ts';
import {
  URL_PORTAL_PAGAMENTOS_PR,
  URL_PORTAL_GRPR_SEFA_PR,
  URL_PORTAL_GNRE_NACIONAL,
  URL_INSTRUCOES_GRPR_SEFA_PR,
  URL_RECEITA_PR,
  montarCamposDinamicosGrPr,
} from '../lib/fiscal/guia-grpr-campos.ts';
import {
  resolverMunicipioIbgeGuia,
  buscarCodigoIbgePrPorNome,
} from '../lib/fiscal/municipios-pr.ts';
import { gerarEspelhoConferenciaGrPrHtml } from '../lib/fiscal/guia-grpr-espelho-html.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';

const ROOT = process.cwd();

function montarNfe938571(overridesDest = {}) {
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
    destinatario: {
      cnpj: '80815574000157',
      nome: 'ALESSI MATERIAIS DE CONSTRUCAO',
      uf: 'PR',
      crt: '1',
      ie: '2140106073',
      cMun: '4106902',
      ...overridesDest,
    },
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

function criarDemo938571(opts = {}) {
  return montarDemonstrativoIncidenciasEntrada({
    extracao: montarNfe938571(opts.destOverrides),
    empresaDestinataria: {
      cnpj: opts.cnpjEmpresaAtiva ?? '80815574000157',
      razaoSocial: opts.razaoSocialEmpresaAtiva ?? 'ALESSI MATERIAIS DE CONSTRUCAO',
      uf: 'PR',
      regimeTributario: opts.regimeTributario ?? 'simples_nacional',
      crt: opts.crt ?? '1',
      inscritoEstadualPR: true,
      tipoEstabelecimento: 'comercio',
    },
    destinacaoPadrao: opts.destinacaoPadrao ?? 'comercializacao',
    dataEntradaFisicaPR: opts.dataEntradaFisicaPR ?? '2026-11-28',
  });
}

function criarGuiaMock(tributo, extra = {}) {
  return {
    tributo,
    rotuloTributo: tributo,
    cnpjObrigado: '80815574000157',
    documento: 'GR-PR (ReceitaPR)',
    codigoReceita: null,
    statusCodigoReceita: 'CONFERIR_PORTAL_SEFA_PR',
    orientacaoCodigoReceita: 'Confirmar código vigente no portal SEFA/PR.',
    foraDoDas: true,
    declaracao: 'DeSTDA',
    competenciaApuracao: '11/2026',
    vencimentoGuia: '04/01/2027',
    origemDataPrazo: 'DATA_ENTRADA_FISICA_INFORMADA',
    itensAbrangidos: [1],
    qtdItens: 1,
    baseCalculoTotal: 1000,
    valorPrincipalTotal: 120,
    baseLegal: 'RICMS/PR (Dec. nº 7.871/2017)',
    urlOficial: URL_PORTAL_GRPR_SEFA_PR,
    statusPagamento: 'A_CONFIRMAR_PAGAMENTO',
    ...extra,
  };
}

test('GRPR-1: Códigos dinâmicos NPF 073/2010 & NPF 024/2016, GNRE 10014-5, SN CRT 1, MEI CRT 4 e rules/arrecadacao-pr.json intacto', async () => {
  const demoSn = criarDemo938571();
  const guiaSt = demoSn.guiasAPagar[0];
  assert.equal(guiaSt.tributo, 'ICMS_ST_ENTRADA_ART11');

  // URLs oficiais vigentes (zero HTTP 404)
  assert.equal(URL_PORTAL_PAGAMENTOS_PR, 'https://arrecadacao.fazenda.pr.gov.br/');
  assert.equal(URL_PORTAL_GRPR_SEFA_PR, URL_PORTAL_PAGAMENTOS_PR);
  assert.equal(URL_PORTAL_GNRE_NACIONAL, 'https://www.gnre.pe.gov.br/');
  assert.equal(URL_RECEITA_PR, 'https://www.receita.pr.gov.br');
  assert.equal(
    URL_INSTRUCOES_GRPR_SEFA_PR,
    'https://www.fazenda.pr.gov.br/Pagina/Emissao-de-guia-de-recolhimento-do-estado-do-Parana-GR-PR'
  );

  // CRT 1 (Simples Nacional): default oficial DeSTDA é 1015 (não 1228!)
  const rDefaultSn = montarCamposDinamicosGrPr({
    guia: guiaSt,
    demonstrativo: demoSn,
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rDefaultSn.codigoReceita, '1015');
  assert.equal(rDefaultSn.campos.campo01CodigoReceita, '1015');
  assert.equal(rDefaultSn.campos.campo02DataVencimento, '04/01/2027');
  assert.equal(rDefaultSn.campos.campo03CadIcms, '2140106073');
  assert.equal(rDefaultSn.campos.campo04DocumentoIdentificacao, '80.815.574/0001-57');
  assert.equal(rDefaultSn.campos.campo05PeriodoReferencia, '11/2026');
  assert.match(rDefaultSn.campos.campo09ValorReceita, /^R\$\s/);

  // Por operação (1228) — explicitamente selecionável com alerta para CRT 1
  const rOperacao = montarCamposDinamicosGrPr({
    guia: guiaSt,
    demonstrativo: demoSn,
    modalidade: 'POR_OPERACAO',
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rOperacao.codigoReceita, '1228');
  assert.equal(rOperacao.campos.campo01CodigoReceita, '1228');
  assert.ok(rOperacao.bloqueios.some((b) => b.codigo === 'ALERTA_SN_CODIGO_OPERACAO'));

  // Por apuração DeSTDA (1015) — selecionável explicitamente, com aviso de conferência
  const rApur = montarCamposDinamicosGrPr({
    guia: guiaSt,
    demonstrativo: demoSn,
    modalidade: 'POR_APURACAO_DESTDA',
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rApur.codigoReceita, '1015');
  assert.match(rApur.avisoObrigatorio, /SEFA\/PR|Receita\/PR|NPF/i);

  // GNRE 10014-5 (DeSTDA SN)
  const rGnre = montarCamposDinamicosGrPr({
    guia: guiaSt,
    demonstrativo: demoSn,
    modalidade: 'GNRE_SUBSTITUTO',
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rGnre.codigoReceita, '10014-5');

  // DIFAL (1414) por operação
  const demoNormal = criarDemo938571({ regimeTributario: 'lucro_real', crt: '3', destinacaoPadrao: 'uso_consumo' });
  const rDifal = montarCamposDinamicosGrPr({
    guia: criarGuiaMock('DIFAL_BASE_DUPLA_USO_ATIVO', { declaracao: 'EFD-ICMS/IPI', foraDoDas: false }),
    demonstrativo: demoNormal,
    modalidade: 'POR_OPERACAO',
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rDifal.codigoReceita, '1414');

  // FECOP 5037 (operação) e 5045 (apuração) — NPF REPR 37/2026 sem hífen
  const rFecopOp = montarCamposDinamicosGrPr({
    guia: criarGuiaMock('FECOP_2PCT_ANEXO_XII'),
    demonstrativo: demoSn,
    modalidade: 'POR_OPERACAO',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rFecopOp.codigoReceita, '5037');

  const rFecopAp = montarCamposDinamicosGrPr({
    guia: criarGuiaMock('FECOP_2PCT_ANEXO_XII'),
    demonstrativo: demoSn,
    modalidade: 'POR_APURACAO_EFD',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rFecopAp.codigoReceita, '5045');

  // Retrocompatibilidade manual 503-7 / 504-5
  const rFecopMan = montarCamposDinamicosGrPr({
    guia: criarGuiaMock('FECOP_2PCT_ANEXO_XII'),
    demonstrativo: demoSn,
    modalidade: 'MANUAL',
    codigoReceitaManual: '503-7',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rFecopMan.codigoReceita, '503-7');
  assert.equal(rFecopMan.podeAbrirPortalOficial, true);

  // MANUAL com código digitado pelo contador
  const rManual = montarCamposDinamicosGrPr({
    guia: guiaSt,
    demonstrativo: demoSn,
    modalidade: 'MANUAL',
    codigoReceitaManual: '1234',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rManual.codigoReceita, '1234');
  assert.equal(rManual.statusCodigoReceita, 'CONFIRMACAO_MANUAL_OBRIGATORIA');

  // Simples Nacional (CRT 1) — destaque de alerta/regra de confirmação (não presume automaticamente sem alerta)
  assert.equal(rOperacao.proibicaoSnDestacada, true);
  assert.match(rOperacao.campos.observacoes, /Simples Nacional|DAS|DeSTDA|NPF/i);

  // MEI (CRT 4) suportado com default 1228, prazo de SN e destaque específico
  const demoMei = criarDemo938571({ regimeTributario: 'mei', crt: '4' });
  const rMei = montarCamposDinamicosGrPr({
    guia: demoMei.guiasAPagar[0] ?? criarGuiaMock('ICMS_ST_ENTRADA_ART11'),
    demonstrativo: demoMei,
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rMei.codigoReceita, '1228');
  assert.equal(rMei.proibicaoSnDestacada, true);
  assert.equal(rMei.dataVencimento, '04/01/2027');

  // rules/arrecadacao-pr.json intacto: zero '1015' e todos codigoReceita === null
  const rawArrec = await fs.readFile(path.join(ROOT, 'rules', 'arrecadacao-pr.json'), 'utf8');
  assert.equal(rawArrec.includes('1015'), false, 'rules/arrecadacao-pr.json não pode conter 1015');
  const parsedArrec = JSON.parse(rawArrec);
  for (const regra of parsedArrec.regras) {
    assert.equal(regra.codigoReceita, null, `codigoReceita em ${regra.tributo}/${regra.regimeGrupo} deve permanecer null`);
  }
});

test('GRPR-2: Prazos dinâmicos NF-e 938571, atraso, desseleção DecimalHalfEven e bloqueio com 0 itens', () => {
  const demoNov = criarDemo938571({ dataEntradaFisicaPR: '2026-11-28' });
  const guiaNov = demoNov.guiasAPagar[0];

  // 2026-11-28 -> competência 11/2026 -> 03/01/2027 (domingo) -> 04/01/2027
  const rNov = montarCamposDinamicosGrPr({
    guia: guiaNov,
    demonstrativo: demoNov,
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rNov.periodoReferencia, '11/2026');
  assert.equal(rNov.dataVencimento, '04/01/2027');
  assert.equal(rNov.prorrogadoDiaUtil, true);
  assert.equal(rNov.emAtraso, false);

  // 2026-12-02 -> competência 12/2026 -> 03/02/2027 (quarta)
  const rDez = montarCamposDinamicosGrPr({
    guia: guiaNov,
    demonstrativo: demoNov,
    dataEntradaFisicaPR: '2026-12-02',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rDez.periodoReferencia, '12/2026');
  assert.equal(rDez.dataVencimento, '03/02/2027');
  assert.equal(rDez.prorrogadoDiaUtil, false);
  assert.equal(rDez.emAtraso, false);

  // Em atraso quando dataReferenciaHoje > dataVencimentoIso
  const rAtraso = montarCamposDinamicosGrPr({
    guia: guiaNov,
    demonstrativo: demoNov,
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2027-01-10',
  });
  assert.equal(rAtraso.emAtraso, true);
  assert.ok(rAtraso.diasAtraso >= 6);
  assert.ok(rAtraso.avisoAtraso && /atraso|vencid/i.test(rAtraso.avisoAtraso));

  // Todos itens selecionados == guia.valorPrincipalTotal
  assert.equal(rNov.valorPrincipal, guiaNov.valorPrincipalTotal);

  // Desseleção de 1 item em DecimalHalfEven
  assert.ok(guiaNov.itensAbrangidos.length >= 2);
  const itemRemovido = guiaNov.itensAbrangidos[0];
  const subset = guiaNov.itensAbrangidos.slice(1);
  const valRemovido = demoNov.itens.find((i) => i.nItem === itemRemovido).debitosEntrada.valorIcmsStEntrada;
  const esperadoSubset = new DecimalHalfEven(guiaNov.valorPrincipalTotal)
    .minus(valRemovido)
    .toDecimalPlaces(2)
    .toNumber();

  const rSubset = montarCamposDinamicosGrPr({
    guia: guiaNov,
    demonstrativo: demoNov,
    itensSelecionados: subset,
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rSubset.valorPrincipal, esperadoSubset);
  assert.equal(rSubset.itensSelecionados.length, subset.length);
  assert.equal(rSubset.baseCalculoEhEstimada, true);
  assert.match(rSubset.campos.observacoes, /estimada proporcionalmente/i);

  // Zero itens selecionados -> BLOQUEANTE
  const rVazio = montarCamposDinamicosGrPr({
    guia: guiaNov,
    demonstrativo: demoNov,
    itensSelecionados: [],
    dataEntradaFisicaPR: '2026-11-28',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rVazio.valorPrincipal, 0);
  assert.equal(rVazio.podeAbrirPortalOficial, false);
  assert.ok(rVazio.bloqueios.some((b) => b.severidade === 'BLOQUEANTE' && /item/i.test(b.mensagem)));
});

test('GRPR-3: Guarda CNPJ divergente (bloqueio + desbloqueio explícito) e Espelho HTML imprimível seguro (CSP/XSS)', () => {
  const demoDiv = criarDemo938571({
    cnpjEmpresaAtiva: '11222333000181',
    destOverrides: { nome: 'ALESSI <script>alert(1)</script>' },
  });
  const guia = demoDiv.guiasAPagar[0];

  const rBloqueado = montarCamposDinamicosGrPr({
    guia,
    demonstrativo: demoDiv,
    cnpjDivergenteConfirmado: false,
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rBloqueado.divergenciaCnpj, true);
  assert.equal(rBloqueado.cnpjObrigado, '80815574000157');
  assert.equal(rBloqueado.podeAbrirPortalOficial, false);
  assert.ok(rBloqueado.bloqueios.some((b) => b.severidade === 'BLOQUEANTE' && /CNPJ/i.test(b.mensagem)));

  const rLiberado = montarCamposDinamicosGrPr({
    guia,
    demonstrativo: demoDiv,
    cnpjDivergenteConfirmado: true,
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rLiberado.divergenciaCnpj, true);
  assert.equal(rLiberado.cnpjObrigado, '80815574000157');
  assert.equal(rLiberado.podeAbrirPortalOficial, true);

  const html = gerarEspelhoConferenciaGrPrHtml(rLiberado, {
    numeroNota: '938571',
    serieNota: '1',
    chaveAcesso: '35261100808396000521550010009385711260929327',
    razaoSocial: 'ALESSI <script>alert(1)</script>',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    geradoEm: '2026-12-30T11:00:00-03:00',
  });
  assert.match(html, /Content-Security-Policy/i);
  assert.match(html, /NÃO É GUIA OFICIAL/i);
  assert.match(html, /@media print/i);
  assert.equal(/onclick\s*=/i.test(html), false, 'Espelho HTML não deve conter onclick inline');
  assert.equal(/<script/i.test(html), false, 'Espelho HTML deve escapar <script>');
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /80\.815\.574\/0001-57/);
});

test('GRPR-4: JSDOM GuiaRecolhimentoPrDrawer (a11y, interações, 0 act warnings, <= 350 linhas, DEP-1 e 0 Tailwind)', async () => {
  // Verificações estáticas de arquitetura e tamanho
  const drawerPath = path.join(ROOT, 'components', 'auditoria', 'GuiaRecolhimentoPrDrawer.tsx');
  const camposPath = path.join(ROOT, 'lib', 'fiscal', 'guia-grpr-campos.ts');
  const espelhoPath = path.join(ROOT, 'lib', 'fiscal', 'guia-grpr-espelho-html.ts');
  const [drawerSrc, camposSrc, espelhoSrc] = await Promise.all([
    fs.readFile(drawerPath, 'utf8'),
    fs.readFile(camposPath, 'utf8'),
    fs.readFile(espelhoPath, 'utf8'),
  ]);
  const drawerLinhas = drawerSrc.split(/\r?\n/).length;
  assert.ok(drawerLinhas <= 350, `GuiaRecolhimentoPrDrawer.tsx deve ter <= 350 linhas (atual: ${drawerLinhas})`);

  for (const [nome, src] of [
    ['guia-grpr-campos.ts', camposSrc],
    ['guia-grpr-espelho-html.ts', espelhoSrc],
    ['GuiaRecolhimentoPrDrawer.tsx', drawerSrc],
  ]) {
    assert.equal(/from\s+['"]node:/.test(src), false, `DEP-1 violado em ${nome}`);
  }
  assert.equal(
    /\b(bg-(slate|gray|zinc|red|emerald|amber|blue)-\d+|text-(slate|gray|zinc|red|emerald|amber|blue)-\d+|min-h-\[|px-\d+|py-\d+)\b/.test(drawerSrc),
    false,
    'GuiaRecolhimentoPrDrawer.tsx não deve usar classes utilitárias Tailwind'
  );

  // JSDOM setup
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3091/',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const domGlobalKeys = ['HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'Node', 'Text'];
  const prevDomGlobals = Object.fromEntries(domGlobalKeys.map((k) => [k, globalThis[k]]));
  const origConsoleError = console.error;
  const actWarnings = [];

  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const k of domGlobalKeys) {
    if (dom.window[k]) globalThis[k] = dom.window[k];
  }
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map((a) => String(a)).join(' ');
    if (/act\(/i.test(msg)) actWarnings.push(msg);
  };

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const GuiaRecolhimentoPrDrawer = (await import('../components/auditoria/GuiaRecolhimentoPrDrawer.tsx')).default;

    const demoDiv = criarDemo938571({ cnpjEmpresaAtiva: '11222333000181' });
    const guia = demoDiv.guiasAPagar[0];
    let ultimaData = '2026-11-28';
    const root = createRoot(dom.window.document.getElementById('root'));

    const renderDrawer = (dataEntrada) =>
      React.createElement(GuiaRecolhimentoPrDrawer, {
        aberto: true,
        onFechar: () => {},
        guia,
        demonstrativo: demoDiv,
        dataEntradaFisicaPR: dataEntrada,
        onAlterarDataEntradaFisicaPR: (nova) => {
          ultimaData = nova;
        },
        dataReferenciaHoje: '2026-12-30',
      });

    await act(async () => {
      root.render(renderDrawer(ultimaData));
    });

    const dialog = dom.window.document.querySelector('[role="dialog"]');
    assert.ok(dialog, 'Drawer precisa ter role="dialog"');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    assert.ok(labelledBy && dom.window.document.getElementById(labelledBy), 'aria-labelledby deve apontar para título existente');

    // Labels acessíveis
    const controls = dialog.querySelectorAll('select, input[type="date"], input[type="text"]');
    for (const ctrl of controls) {
      const id = ctrl.getAttribute('id');
      assert.ok(id && dialog.querySelector(`label[for="${id}"]`), `Controle ${ctrl.tagName}#${id} precisa de <label htmlFor>`);
    }

    // Inicialmente bloqueado por CNPJ divergente (botão disabled, sem link <a> do Portal GR-PR)
    assert.equal(dialog.querySelector('a[data-testid="grpr-abrir-portal"]'), null);
    const btnBloq = dialog.querySelector('button[data-testid="grpr-abrir-portal-bloqueado"]');
    assert.ok(btnBloq && btnBloq.disabled, 'Botão do portal deve iniciar disabled com CNPJ divergente');

    // Troca de modalidade para POR_OPERACAO -> código 1228 (e depois volta para 1015)
    const selMod = dialog.querySelector('[data-testid="grpr-select-modalidade"]');
    assert.ok(selMod);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value').set;
      setter.call(selMod, 'POR_OPERACAO');
      selMod.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.match(dialog.textContent, /1228/);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value').set;
      setter.call(selMod, 'POR_APURACAO_DESTDA');
      selMod.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.match(dialog.textContent, /1015/);

    // Alteração da data de entrada física
    const inpData = dialog.querySelector('[data-testid="grpr-input-data-entrada"]');
    assert.ok(inpData);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
      setter.call(inpData, '2026-12-02');
      if (inpData._valueTracker) inpData._valueTracker.setValue('2026-11-28');
      inpData.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      inpData.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(ultimaData, '2026-12-02');
    assert.match(dialog.textContent, /03\/02\/2027/);

    // Checkbox de confirmação de CNPJ divergente libera link externo seguro
    const chkCnpj = dialog.querySelector('[data-testid="grpr-checkbox-cnpj-divergente"]');
    assert.ok(chkCnpj);
    await act(async () => {
      chkCnpj.click();
    });
    const linkPortal = dialog.querySelector('a[data-testid="grpr-abrir-portal"]');
    assert.ok(linkPortal, 'Link oficial do Portal GR-PR deve aparecer após confirmar CNPJ divergente');
    assert.equal(linkPortal.getAttribute('href'), URL_PORTAL_PAGAMENTOS_PR);
    assert.equal(linkPortal.getAttribute('target'), '_blank');
    assert.equal(linkPortal.getAttribute('rel'), 'noopener noreferrer');

    await act(async () => {
      root.unmount();
    });
    assert.equal(actWarnings.length, 0, `Esperado 0 avisos act(...), recebido: ${actWarnings.join(' | ')}`);
  } finally {
    console.error = origConsoleError;
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    for (const k of domGlobalKeys) {
      globalThis[k] = prevDomGlobals[k];
    }
    if (prevNavigator) {
      Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
    }
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
});

test('GRPR-5: Fix URL 404, NPF REPR 37/2026, precedência IBGE da Empresa Adquirente e botões Copiar linha a linha', async () => {
  // 1) Nenhuma URL antiga /servicos/Pagamentos/GR-PR-Guia-de-Recolhimento nos módulos v8.9.4
  for (const rel of [
    'lib/fiscal/guia-grpr-campos.ts',
    'lib/fiscal/guia-grpr-espelho-html.ts',
    'components/auditoria/GuiaRecolhimentoPrDrawer.tsx',
  ]) {
    const src = await fs.readFile(path.join(ROOT, rel), 'utf8');
    assert.equal(
      src.includes('/servicos/Pagamentos/GR-PR-Guia-de-Recolhimento'),
      false,
      `${rel} não deve conter a URL 404 antiga`
    );
  }

  // 2) Lookup dos municípios do PR (399 municípios oficiais)
  assert.equal(buscarCodigoIbgePrPorNome('Prudentópolis'), '4120606');
  assert.equal(buscarCodigoIbgePrPorNome('PRUDENTOPOLIS'), '4120606');
  assert.equal(buscarCodigoIbgePrPorNome('Curitiba'), '4106902');
  assert.equal(buscarCodigoIbgePrPorNome('Imbituva'), '4110102');
  assert.equal(buscarCodigoIbgePrPorNome('Foz do Iguaçu'), '4108304');
  assert.equal(buscarCodigoIbgePrPorNome('São Mateus do Sul'), '4125605');

  // 3) Precedência estrita de resolverMunicipioIbgeGuia
  const pManual = resolverMunicipioIbgeGuia({
    codigoMunicipioIbgeOverride: '4119905',
    empresaCodigoMunicipioIbge: '4120606',
    empresaMunicipio: 'Guarapuava',
    empresaUf: 'PR',
    destinatarioXmlCMun: '4106902',
  });
  assert.equal(pManual.codigoIbge, '4119905');
  assert.equal(pManual.origem, 'MANUAL');

  const pEmpresaIbge = resolverMunicipioIbgeGuia({
    empresaCodigoMunicipioIbge: '4120606',
    empresaMunicipio: 'Guarapuava',
    empresaUf: 'PR',
    destinatarioXmlCMun: '4106902',
  });
  assert.equal(pEmpresaIbge.codigoIbge, '4120606');
  assert.equal(pEmpresaIbge.origem, 'CADASTRO_EMPRESA_IBGE');
  assert.equal(pEmpresaIbge.nomeMunicipio, 'Prudentópolis');

  const pEmpresaNome = resolverMunicipioIbgeGuia({
    empresaMunicipio: 'Prudentópolis',
    empresaUf: 'PR',
    destinatarioXmlCMun: '4106902',
  });
  assert.equal(pEmpresaNome.codigoIbge, '4120606');
  assert.equal(pEmpresaNome.origem, 'CADASTRO_EMPRESA_NOME');

  const pXml = resolverMunicipioIbgeGuia({
    destinatarioXmlCMun: '4106902',
  });
  assert.equal(pXml.codigoIbge, '4106902');
  assert.equal(pXml.origem, 'XML_DESTINATARIO');

  // 4) Motor retorna selo, origem e citação NPF REPR nº 37/2026
  const demo = criarDemo938571();
  const guia = demo.guiasAPagar[0];
  const rIbge = montarCamposDinamicosGrPr({
    guia,
    demonstrativo: demo,
    empresaCodigoMunicipioIbge: '4120606',
    empresaMunicipio: 'Prudentópolis',
    empresaUf: 'PR',
    destinatarioXmlCMun: '4106902',
    dataReferenciaHoje: '2026-12-30',
  });
  assert.equal(rIbge.campos.campo07CodigoMunicipio, '4120606');
  assert.equal(rIbge.origemMunicipioIbge, 'CADASTRO_EMPRESA_IBGE');
  assert.equal(rIbge.nomeMunicipioResolvido, 'Prudentópolis');
  assert.match(rIbge.avisoObrigatorio, /NPF REPR nº 37\/2026/);
  assert.equal(rIbge.urlDestino, 'https://arrecadacao.fazenda.pr.gov.br/');

  // 5) JSDOM: Campo 07 já preenchido na abertura + selo de origem + botões Copiar linha a linha
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3091/',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const keys = ['HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'Node', 'Text'];
  const prevGlobals = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const origConsoleError = console.error;
  const actWarnings = [];

  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const k of keys) { if (dom.window[k]) globalThis[k] = dom.window[k]; }
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map((a) => String(a)).join(' ');
    if (/act\(/i.test(msg)) actWarnings.push(msg);
  };

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const GuiaRecolhimentoPrDrawer = (await import('../components/auditoria/GuiaRecolhimentoPrDrawer.tsx')).default;
    const root = createRoot(dom.window.document.getElementById('root'));

    await act(async () => {
      root.render(
        React.createElement(GuiaRecolhimentoPrDrawer, {
          aberto: true,
          onFechar: () => {},
          guia,
          demonstrativo: demo,
          empresaCodigoMunicipioIbge: '4120606',
          empresaMunicipio: 'Prudentópolis',
          empresaUf: 'PR',
          destinatarioXmlCMun: '4106902',
          dataEntradaFisicaPR: '2026-11-28',
          dataReferenciaHoje: '2026-12-30',
        })
      );
    });

    const dialog = dom.window.document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.match(dialog.textContent, /4120606/);
    assert.match(dialog.textContent, /Prudentópolis/i);
    assert.match(dialog.textContent, /Cadastro da Empresa/i);
    for (const campoNum of ['01', '02', '03', '04', '05', '07', '09']) {
      const btn = dialog.querySelector(`[data-testid="grpr-copiar-campo-${campoNum}"]`);
      assert.ok(btn, `Botão Copiar do campo ${campoNum} ausente`);
      assert.ok(btn.getAttribute('aria-label'));
    }
    assert.ok(dialog.querySelector('[data-testid="grpr-copiar-campo-obs"]'), 'Botão Copiar das Observações ausente');
    assert.equal(dialog.querySelector('a[data-testid="grpr-abrir-portal"]').getAttribute('href'), 'https://arrecadacao.fazenda.pr.gov.br/');

    await act(async () => { root.unmount(); });
    assert.equal(actWarnings.length, 0, `Esperado 0 avisos act(...), recebido: ${actWarnings.join(' | ')}`);
  } finally {
    console.error = origConsoleError;
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    for (const k of keys) globalThis[k] = prevGlobals[k];
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
});
