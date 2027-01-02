import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mods } from 'ncm:libs';
import {
  resolverAliquotasVigentesDePara,
  consolidarRelatorioDePara,
  fromAuditoriaEntrada,
  fromParametrizacaoErp,
  fromLoteCsv,
} from '../lib/fiscal/de-para/index.ts';
import {
  construirItemFiscalAuditado,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';

import { loadMarcoLegal } from '../lib/marco-legal.ts';

globalThis.fetch = async (u) => {
  let url = String(u);
  if (url.includes('?v=')) url = url.split('?v=')[0];
  const rel = url.replace(/^\//, '');
  const t = await fs.readFile(`${process.cwd()}/public/${rel}`, 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(t) };
};

const ds = await mods.data.loadDataset();
await ds.pronto;
const marco = await loadMarcoLegal();
const reforma = await mods.data.loadReforma();
const { gerarParametrizacaoErpResumida } = mods['lote-erp'];

test('E2-1 resolverAliquotasVigentesDePara valida ICMS base PR + FECOP 2% separado, exclusão ST, origem 4%, MVA com redutor antes do ajuste e transição 2026 vs 2027', () => {
  // 1) Perfume 33030010 em SP -> PR (Regime Normal vs Simples + coeficiente redutor 30% ANTES da MVA Ajustada)
  const aliqNormal = resolverAliquotasVigentesDePara({
    ncm: '33030010',
    cest: '2000700',
    origemTabelaA: '1', // Importado -> interestadual 4%
    ufOrigem: 'SP',
    ufDestino: 'PR',
    crtEmitente: '3',
    regimeTributario: 'real',
    finalidade: 'revenda',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    coeficienteRedutorMvaPct: 30, // 47.77% * 0.70 = 33.439% -> 33.44% ANTES da fórmula MVA Ajustada
    marcoLegal: marco,
    reforma,
  });

  assert.equal(aliqNormal.icmsInternoBasePrPct, 23, 'Base ICMS PR sem FECOP deve ser 23%');
  assert.equal(aliqNormal.fecopPct, 2, 'FECOP Anexo XII deve vir separado (2%)');
  assert.equal(aliqNormal.icmsTotalPrPct, 25);
  assert.equal(aliqNormal.marcacaoFecopErp, '##FECOP2.00##');
  assert.equal(aliqNormal.icmsInterestadualEsperadoPct, 4, 'Origem 1 interestadual deve esperar 4%');
  assert.equal(aliqNormal.stStatus, 'SUJEITO_ST');
  assert.equal(aliqNormal.mvaOriginalPct, 47.77);
  assert.equal(aliqNormal.mvaBaseAntesAjustePct, 33.44, 'Redutor de 30% sobre MVA oficial 47,77% (Res. SEFA 1.245/2025) deve dar 33,44% antes do ajuste');
  // [(1 + 0.3344) * (1 - 0.04) / (1 - 0.25) - 1] * 100 = 70.8032 -> 70.80%
  assert.equal(aliqNormal.mvaAjustadaPct, 70.8);
  assert.equal(aliqNormal.tipoMvaAplicada, 'ajustada');
  assert.equal(aliqNormal.consultaSefaPr48_2026Aplicavel, false);
  assert.ok(aliqNormal.observacaoConsultaSefaPr48_2026?.includes('Consulta SEFA/PR nº 48/2026'));
  assert.equal(aliqNormal.reformaTributaria.aliqCbsPct, 0.9);
  assert.equal(aliqNormal.reformaTributaria.aliqIbsPct, 0.1);

  // Simples Nacional como emitente mantém MVA Original (Conv. ICMS 35/2011)
  const aliqSn = resolverAliquotasVigentesDePara({
    ncm: '33030010',
    cest: '2000700',
    origemTabelaA: '0',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    crtEmitente: '1',
    regimeTributario: 'simples',
    finalidade: 'revenda',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(aliqSn.tipoMvaAplicada, 'original_conv_35_2011');
  assert.equal(aliqSn.mvaAjustadaPct, 47.77);
  assert.equal(aliqSn.pisCofinsOuSimples.modalidade, 'SIMPLES_NACIONAL_DAS');

  // 2) Notebook 84713012 excluído da ST pelo Decreto 12.828/2026 em 2027 (transição IBS/CBS + extinção PIS/COFINS)
  const aliqNotebook2027 = resolverAliquotasVigentesDePara({
    ncm: '84713012',
    origemTabelaA: '0',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    crtEmitente: '3',
    crtDestinatario: '3',
    regimeTributario: 'real',
    finalidade: 'uso_consumo',
    dataFatoGerador: '2027-06-01',
    anoCalendario: 2027,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(aliqNotebook2027.stStatus, 'EXCLUIDO_ST_PR');
  assert.equal(aliqNotebook2027.mvaOriginalPct, 0);
  assert.ok(aliqNotebook2027.decretoExclusaoSt && aliqNotebook2027.decretoExclusaoSt.includes('12.828/2026'));
  assert.equal(aliqNotebook2027.difalAplicavel, true);
  assert.equal(aliqNotebook2027.difalBaseCalculoTipo, 'base_dupla');
  assert.equal(aliqNotebook2027.pisCofinsOuSimples.modalidade, 'EXTINTO_CBS_2027');
  assert.ok(aliqNotebook2027.reformaTributaria.aliqCbsPct > 1, 'Em 2027 CBS deve usar tabela vigente (> 1%)');
  assert.equal(aliqNotebook2027.consultaSefaPr48_2026Aplicavel, true);
});

test('E2-2 fromAuditoriaEntrada gera ENTRADA_XML, preserva ncmEscrituradoEntrada após saneamento e emite playbook Art. 299 + ajustes EFD PR*', () => {
  const ctxEmp = resolverContextoEmpresaNaData({
    regimeFallback: 'LUCRO_REAL',
    ufFallback: 'PR',
    dataEmissao: '2026-06-01',
  });

  const itemAuditado = construirItemFiscalAuditado({
    item: {
      index: 0,
      cProd: 'NB-ENT-01',
      xProd: 'Notebook portátil tela 14 polegadas',
      ncm: '39269090',
      ncmValidoSiscomex: true,
      cfop: '2556',
      uCom: 'UN',
      qCom: 1,
      vUnCom: 2500,
      vProd: 2500,
      origemTabelaA: 0,
      crtEmitente: '3',
      tributos: { cstIcms: '60', vICMSST: 150, pICMS: 12 },
    },
    documento: {
      chaveNfe: '41260612345678000195550010000001001000001000',
      dhEmi: '2026-06-01T10:00:00-03:00',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      emitCrt: '3',
    },
    contextoEmpresa: ctxEmp,
    destinacao: 'uso_consumo',
    opcoes: { marco, ds },
  });

  // Simula saneamento NCM para saída (84713012) mantendo ncmEscrituradoEntrada imutável
  itemAuditado.saneamentoNcm = {
    overrideAtivo: true,
    ncmSaneadoSaida: '84713012',
    justificativaPericial: 'RGI 1/6: máquina automática portátil de processamento de dados.',
    orientacaoOperacional: 'Manter C170 imutável.',
    aderencia: {
      ncmInformado: '39269090',
      ncmFormatado: '3926.90.90',
      scoreAderencia: 10,
      statusAderencia: 'DIVERGENTE',
      topCandidatoMotor: { ncm: '84713012', ncmFormatado: '8471.30.12', desc: 'Notebooks', score: 95 },
      motivoDivergencia: 'Produto eletrônico classificado em plástico.',
    },
  };

  const relatorio = fromAuditoriaEntrada([itemAuditado], {
    ufOrigem: 'SP',
    ufDestino: 'PR',
    anoCalendario: 2026,
    dataFatoGerador: '2026-06-01',
    rastreabilidadeSnapshot: { mode: 'snapshot', snapshotSha256: 'sha-e2-entrada', metaVersao: '20261130' },
  });

  assert.equal(relatorio.trilha, 'ENTRADA_XML');
  assert.equal(relatorio.itens.length, 1);
  const it = relatorio.itens[0];
  assert.equal(it.ncmEscrituradoEntrada, '39269090', 'ncmEscrituradoEntrada deve permanecer intocado');
  assert.equal(it.ncmAtual, '39269090', 'DE deve exibir NCM escriturado da entrada');
  assert.equal(it.ncmRecomendado, '84713012', 'PARA deve exibir NCM saneado para saída');
  assert.equal(it.severidade, 'BLOQUEANTE');

  const ncmComp = it.camposComparativos.find((c) => c.campo === 'NCM');
  assert.ok(ncmComp && ncmComp.divergente === true);
  assert.equal(ncmComp.valorAtual, '39269090');
  assert.equal(ncmComp.valorRecomendado, '84713012');

  const acoes = it.playbookConformidade.map((p) => `${p.acao} ${p.observacao || ''}`).join('\n');
  const codigos = it.playbookConformidade.map((p) => p.codigoAjusteEfd).filter(Boolean);
  assert.ok(/Art\. 299/i.test(acoes), 'Deve alertar vedação de CC-e (Art. 299 RICMS/PR)');
  assert.ok(codigos.includes('PR020216') && codigos.includes('PR000092') && codigos.includes('PR020170'));
});

test('E2-3 fromParametrizacaoErp gera SAIDA_ERP com campos comparativos e alíquotas vigentes coerentes', () => {
  const relatorio = fromParametrizacaoErp(
    [
      {
        codigoProduto: 'COS-01',
        descricao: 'Perfume floral 100ml',
        ncm: '33030010',
        cest: '2000700',
        cfopOrigem: '6102',
        cfopEntradaSugerido: '1403',
        cfopSaidaSugerido: '5405',
        cstIcmsOrigem: '10',
        beneficioIcmsPr: 'PR820001',
        cClassTribSugerido: '000001',
        cstIbsCbsSugerido: '000',
        reducaoIbsCbsPct: 0,
        fcpPct: 2,
        valorUnitario: 120,
        quantidade: 2,
      },
    ],
    {
      empresaRazaoSocial: 'Portela Teste Ltda',
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
    }
  );

  assert.equal(relatorio.trilha, 'SAIDA_ERP');
  assert.equal(relatorio.itens.length, 1);
  const it = relatorio.itens[0];
  assert.equal(it.severidade, 'BLOQUEANTE', 'CST 10 + PR820001 dispara Rejeição 928 e CFOP 6102 em PR->PR bloqueia');
  assert.equal(it.aliquotasVigentes.fecopPct, 2);
  assert.equal(it.aliquotasVigentes.marcacaoFecopErp, '##FECOP2.00##');
  assert.ok(it.camposComparativos.some((c) => c.campo === 'CFOP' && c.valorAtual === '6102' && c.valorRecomendado === '5405'));
  assert.ok(it.camposComparativos.some((c) => c.campo === 'cBenef' && c.divergente === true && c.valorRecomendado === 'SEM_CBENEF'));
});

test('E2-4 fromLoteCsv gera LOTE_CADASTRO, preserva DEP-6, captura confiança <= 85% em ALERTA e itens fora das tabelas PR em PENDENCIA_COBERTURA', () => {
  const ctxLote = {
    regimeSaida: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    finalidadeSaida: 'revenda',
    anoCalendario: 2026,
  };

  // 1) Item sem regra em reforma.json e fora de mva-st-pr/cbenef-pr -> DEP-6 + PENDENCIA_COBERTURA
  const linhaPendente = gerarParametrizacaoErpResumida(
    {
      codigo: 'CAM-01',
      descricao: 'Camiseta algodão masculina',
      ncm: '61091000',
      confiancaNcmPct: 92,
      origemNcm: 'MOTOR',
    },
    ctxLote,
    ds
  );

  // 2) Item com confiança <= 85% porém coberto nas tabelas PR
  const linhaBaixaConf = gerarParametrizacaoErpResumida(
    {
      codigo: 'REFRI-01',
      descricao: 'Bebida variedade lata',
      ncm: '22021000',
      confiancaNcmPct: 75,
      origemNcm: 'MOTOR',
    },
    ctxLote,
    ds
  );

  const relatorio = fromLoteCsv([linhaPendente, linhaBaixaConf], {
    ...ctxLote,
    rastreabilidadeSnapshot: { mode: 'snapshot', snapshotSha256: 'sha-lote-e2', metaVersao: '20261130' },
  });

  assert.equal(relatorio.trilha, 'LOTE_CADASTRO');
  assert.equal(relatorio.itens.length, 2);

  const itemCam = relatorio.itens[0];
  assert.equal(itemCam.aliquotasVigentes.reformaTributaria.cClassTrib, '', 'DEP-6: cClassTrib vazio quando pendente');
  assert.equal(itemCam.aliquotasVigentes.reformaTributaria.enquadramentoPendente, true);
  assert.equal(itemCam.coberturaTabelasPr.mvaStCoberto, false);
  assert.ok(itemCam.ocorrencias.some((o) => o.codigo === 'COBERTURA_PARCIAL_TABELAS_PR'));
  const compCt = itemCam.camposComparativos.find((c) => c.campo === 'cClassTrib');
  assert.equal(compCt?.valorRecomendado, 'A_CONFIRMAR');

  const itemRefri = relatorio.itens[1];
  assert.equal(itemRefri.severidade, 'ALERTA');
  assert.ok(itemRefri.ocorrencias.some((o) => o.codigo === 'ADERENCIA_SEMANTICA_NCM_BAIXA'));
});

test('E2-5 consolidarRelatorioDePara calcula resumoKpis determinísticos e anexa rastreabilidade completa', () => {
  const linhaConforme = gerarParametrizacaoErpResumida(
    {
      codigo: 'CERV-01',
      descricao: 'Cerveja pilsen lata 350ml',
      ncm: '22030000',
      confiancaNcmPct: 96,
      origemNcm: 'MOTOR',
    },
    {
      regimeSaida: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      finalidadeSaida: 'revenda',
      anoCalendario: 2026,
    },
    ds
  );

  const rel = consolidarRelatorioDePara(
    fromLoteCsv([linhaConforme], {
      regimeSaida: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
    }).itens,
    {
      trilha: 'LOTE_CADASTRO',
      operacao: {
        regimeTributario: 'presumido',
        ufOrigem: 'PR',
        ufDestino: 'PR',
        anoCalendario: 2026,
        dataFatoGerador: '2026-06-01',
      },
      rastreabilidadeSnapshot: {
        mode: 'snapshot',
        rtcMode: 'snapshot',
        metaVersao: '20261130',
        snapshotSha256: 'sha-consolidado-123',
      },
    }
  );

  const k = rel.resumoKpis;
  assert.equal(k.totalItens, 1);
  assert.equal(k.total, 1);
  assert.equal(
    (k.bloqueante ?? 0) + (k.alerta ?? 0) + (k.pendenciaCobertura ?? 0) + (k.conforme ?? 0),
    k.total
  );
  assert.equal(k.percentualConformidade, k.conforme === 1 ? 100 : 0);
  assert.equal(rel.rastreabilidadeSnapshot.snapshotSha256, 'sha-consolidado-123');
  assert.equal(rel.rastreabilidadeSnapshot.metaVersao, '20261130');
  assert.equal(rel.rastreabilidadeSnapshot.rtcMode, 'snapshot');
});

test('E2-6 Isomorfismo estrito e zero violações DEP-1 em todos os módulos de-para', async () => {
  const arquivos = [
    'lib/types/de-para-fiscal.ts',
    'lib/fiscal/de-para/aliquotas-vigentes.ts',
    'lib/fiscal/de-para/builder-de-para.ts',
    'lib/fiscal/de-para/adaptadores.ts',
    'lib/fiscal/de-para/regras-desconformidade.ts',
    'lib/fiscal/de-para/playbooks-conformidade.ts',
    'lib/fiscal/de-para/index.ts',
  ];
  for (const arq of arquivos) {
    const src = await fs.readFile(arq, 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src), `${arq} não pode importar node:*`);
    assert.ok(!/from\s+['"](?:@\/)?(?:components|app)\//.test(src), `${arq} viola DEP-1`);
  }
});
