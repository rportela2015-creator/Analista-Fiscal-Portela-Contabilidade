import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';

import { detectarMapeamentoColunasErp } from '../lib/fiscal/mapeador-colunas-erp.ts';
import {
  converterLinhasParaEntidadesEstoque,
  converterNumeroBrParaDecimalString,
  parseCsvEstoqueErp,
} from '../lib/fiscal/ingestao-estoque-erp.ts';
import { resolverExecutavelPythonEstoque } from '../lib/integracoes/estoque-cbs-python-runner.ts';
import { getMapaD8 } from '../lib/ai/ncm-server.ts';
import { checkDatabaseHealth, closeDbPoolForTests } from '../lib/db/client.ts';
import { POST as postDetectarTemplate } from '../app/api/estoque-cbs/templates/detectar/route.ts';
import { POST as postCriarLote } from '../app/api/estoque-cbs/lotes/route.ts';
import { GET as getLoteById, DELETE as deleteLoteById } from '../app/api/estoque-cbs/lotes/[id]/route.ts';
import { POST as postIngerirLote } from '../app/api/estoque-cbs/lotes/[id]/ingerir/route.ts';

test('I1-1 CSV Google Sheets PT-BR: delimitador fora de aspas, NBSP, %, VERDADEIRO/FALSO, datas BR, DI/DUIMP e guarda de colunas auxiliares', () => {
  const ncmsOficiais = new Set(getMapaD8().keys());

  const headers = [
    'id_item_sku',
    'descricao_item',
    'ncm',
    'tipo_item_sped',
    'quantidade',
    'custo_unitario_irpj',
    'custo_total_irpj',
    'pct_elegivel_abertura',
    'doc_fiscal_idoneo',
    'origem_aquisicao',
    'tipo_fornecedor',
    'cnpj_cpf_fornecedor',
    'dt_emissao',
    'dt_entrada',
    'regime_entrada_pis_cofins',
    'numero_di_duimp',
    'data_importacao',
    'unidade_tributacao_imp',
    'fator_conversao_unid',
    'quantidade_importada',
    'quantidade_saldo_elegivel',
    'valor_aduaneiro',
    'pis_imp_efetivamente_pago',
    'cofins_imp_paga_bruta',
    'adicional_cofins_art8_p21_pago',
    // Colunas auxiliares informativas que NÃO podem ser mapeadas
    'uf_origem_ref',
    'situacao_icms_st_ref',
    'caso_de_teste',
    'segmento',
    'vprod',
    'icms_rec',
    'ipi',
    'icms_st',
  ];

  const linha1 = [
    'SHEETS-001',
    '"Rolamento, Esfera Aço"',
    '84821010',
    '0',
    '10',
    '"R$\u00a0560,00"',
    '"R$\u00a05.600,00"',
    '"70,00%"',
    'VERDADEIRO',
    'IMPORTADO',
    'EXTERIOR',
    'EXTERIOR',
    '15/09/2025',
    '20-10-2025',
    'CUMULATIVO',
    '25/0098765-4',
    '10/09/2025',
    'UN',
    '1',
    '20',
    '10',
    '"R$\u202f4.500,00"',
    '"R$\u00a094,50"',
    '"R$\u00a0461,25"',
    '"R$\u00a045,00"',
    'SP',
    'COM_ST',
    'CASO_IMP_1',
    'AUTOPECAS',
    '"R$\u00a05.600,00"',
    '"R$\u00a0672,00"',
    '"R$\u00a0280,00"',
    '"R$\u00a0900,00"',
  ];

  const linha2 = [
    'SHEETS-002',
    '"Válvula Importada, Série B"',
    '84821010',
    '7',
    '2',
    '"R$\u00a0600,25"',
    '', // custo_total_irpj ausente -> deve derivar 2 * 600.25 = 1200.50 em DecimalHalfEven
    '70', // sem '%' na base 0..100 -> alerta PCT_ELEGIVEL_CONVERTIDO_BASE_100
    'FALSO',
    'IMPORTADO',
    '',
    '-',
    '01/08/2025',
    '05/08/2025',
    'CUMULATIVO',
    '25/0098799-9',
    '01/08/2025',
    'PC',
    '1',
    '2',
    '2',
    '"R$\u202f1.200,50"',
    '"R$\u00a025,21"',
    '"R$\u00a0123,05"',
    '"R$\u00a012,01"',
    'PR',
    'SEM_ST',
    'CASO_IMP_2',
    'INDUSTRIA',
    '"R$\u00a01.200,50"',
    '0',
    '0',
    '0',
  ];

  const linha3 = [
    'SHEETS-003',
    'Mercadoria Nacional',
    '39269090',
    '8',
    '5',
    '"R$ 100,00"',
    '"R$ 500,00"',
    '"100%"',
    'VERDADEIRO',
    'NACIONAL',
    'PJ_REGIME_NORMAL',
    '11222333000181',
    '12/11/2025',
    '13/11/2025',
    'CUMULATIVO',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    'PR',
    'SEM_ST',
    'CASO_NAC_1',
    'COMERCIO',
    '"R$ 500,00"',
    '0',
    '0',
    '0',
  ];

  const csvTexto = [headers.join(','), linha1.join(','), linha2.join(','), linha3.join(',')].join('\r\n');
  const parsed = parseCsvEstoqueErp(csvTexto);

  assert.equal(parsed.delimitador, ',');
  assert.equal(parsed.totalLinhas, 3);
  assert.equal(parsed.linhas[0].descricao_item, 'Rolamento, Esfera Aço');
  assert.equal(converterNumeroBrParaDecimalString('"R$\u00a05.600,00"'), '5600.00');
  assert.equal(converterNumeroBrParaDecimalString('"R$\u202f1.200,50"'), '1200.50');
  assert.equal(
    converterNumeroBrParaDecimalString('"70,00%"', { dividirPercentualPor100: true }),
    '0.7000'
  );
  assert.equal(
    converterNumeroBrParaDecimalString('100%', { dividirPercentualPor100: true }),
    '1.0000'
  );

  const det = detectarMapeamentoColunasErp({
    headers: parsed.headers,
    amostraLinhas: parsed.linhas,
    ncmsOficiaisSet: ncmsOficiais,
  });

  // Todas as 10 colunas de DI/DUIMP com confiança >= 0.95
  const colsDi = [
    'numero_di_duimp',
    'data_importacao',
    'unidade_tributacao_imp',
    'fator_conversao_unid',
    'quantidade_importada',
    'quantidade_saldo_elegivel',
    'valor_aduaneiro',
    'pis_imp_efetivamente_pago',
    'cofins_imp_paga_bruta',
    'adicional_cofins_art8_p21_pago',
  ];
  for (const col of colsDi) {
    const sug = det.sugestoes.find((s) => s.colunaOriginal === col);
    assert.ok(sug, `Sugestão ausente para ${col}`);
    assert.equal(sug.campoSugerido, col);
    assert.ok(sug.confianca >= 0.95, `Confiança de ${col} deve ser >= 0.95 (veio ${sug.confianca})`);
  }

  // Colunas auxiliares NÃO podem ser mapeadas
  for (const aux of [
    'uf_origem_ref',
    'situacao_icms_st_ref',
    'caso_de_teste',
    'segmento',
    'vprod',
    'icms_rec',
    'ipi',
    'icms_st',
  ]) {
    assert.equal(det.mapeamentoSugerido[aux], undefined, `Coluna auxiliar ${aux} não deve ser mapeada`);
  }

  const conv = converterLinhasParaEntidadesEstoque({
    lote: { cnpj_matriz: '80815574000157', cod_inc_trib_2026: 2, regime_irpj_2026: 'LUCRO_PRESUMIDO' },
    linhas: parsed.linhas,
    mapeamento: det.mapeamentoSugerido,
    ncmsOficiaisSet: ncmsOficiais,
  });

  assert.equal(conv.quarentena.length, 0);
  assert.equal(conv.itens.length, 3);
  assert.equal(conv.parcelas.length, 3);
  assert.equal(conv.detalhesImportacao.length, 2);

  // Linha 1
  assert.equal(conv.itens[0].tipo_item_sped, '00');
  assert.equal(conv.itens[0].custo_total_irpj, '5600.00');
  assert.equal(conv.parcelas[0].pct_elegivel_abertura, '0.7000');
  assert.equal(conv.parcelas[0].dt_emissao, '2025-09-15');
  assert.equal(conv.parcelas[0].dt_entrada, '2025-10-20');
  assert.equal(conv.parcelas[0].cnpj_cpf_fornecedor, null);
  assert.equal(conv.detalhesImportacao[0].numero_di_duimp, '25/0098765-4');
  assert.equal(conv.detalhesImportacao[0].data_importacao, '2025-09-10');
  assert.equal(conv.detalhesImportacao[0].valor_aduaneiro, '4500.00');
  assert.equal(conv.detalhesImportacao[0].pis_imp_efetivamente_pago, '94.50');
  assert.equal(conv.detalhesImportacao[0].cofins_imp_paga_bruta, '461.25');
  assert.equal(conv.detalhesImportacao[0].adicional_cofins_art8_p21_pago, '45.00');

  // Linha 2: custo_total_irpj derivado + alerta base 100 + tipo_item_sped "7" -> "07" + doc_fiscal_idoneo=FALSO preservado
  assert.equal(conv.itens[1].tipo_item_sped, '07');
  assert.equal(conv.itens[1].custo_total_irpj, '1200.50');
  assert.equal(conv.parcelas[1].pct_elegivel_abertura, '0.7000');
  assert.equal(conv.parcelas[1].tipo_fornecedor, 'EXTERIOR');
  assert.equal(conv.parcelas[1].doc_fiscal_idoneo, false, 'doc_fiscal_idoneo=FALSO explícito deve ser preservado mesmo em DI');
  assert.ok(conv.alertas.some((a) => a.codigo === 'PCT_ELEGIVEL_CONVERTIDO_BASE_100'));

  // Linha 3: tipo_item_sped "8" -> "08"
  assert.equal(conv.itens[2].tipo_item_sped, '08');
  assert.equal(conv.parcelas[2].pct_elegivel_abertura, '1.0000');

  // Regressões cobertas na revisão: NCM formatado ".00", data 31/02/2026 inválida, DI com número inválido e CNPJ alfabético falso
  const convExtra = converterLinhasParaEntidadesEstoque({
    lote: { cnpj_matriz: '80815574000157', cod_inc_trib_2026: 2, regime_irpj_2026: 'LUCRO_PRESUMIDO' },
    linhas: [
      {
        id_item_sku: 'NCM-FMT-1',
        descricao_item: 'Cerveja Formatada',
        ncm: '2203.00.00',
        quantidade: '1',
        custo_total_irpj: '100,00',
        dt_emissao: '31/02/2026',
        origem_aquisicao: 'IMPORTADA',
        numero_di_duimp: '25/1111111-1',
        data_importacao: '10/09/2025',
        pis_imp_efetivamente_pago: '10O,50',
      },
    ],
    mapeamento: {
      id_item_sku: 'id_item_sku',
      descricao_item: 'descricao_item',
      ncm: 'ncm',
      quantidade: 'quantidade',
      custo_total_irpj: 'custo_total_irpj',
      dt_emissao: 'dt_emissao',
      origem_aquisicao: 'origem_aquisicao',
      numero_di_duimp: 'numero_di_duimp',
      data_importacao: 'data_importacao',
      pis_imp_efetivamente_pago: 'pis_imp_efetivamente_pago',
    },
    ncmsOficiaisSet: ncmsOficiais,
  });
  assert.equal(convExtra.itens[0].ncm, '22030000', 'NCM formatado 2203.00.00 não pode perder .00 final');
  assert.equal(convExtra.parcelas[0].dt_emissao, null, 'Data inexistente 31/02/2026 deve ser rejeitada');
  assert.equal(convExtra.parcelas[0].origem_aquisicao, 'IMPORTADO');
  assert.equal(convExtra.detalhesImportacao.length, 1);
  assert.ok(
    convExtra.alertas.some((a) => a.codigo === 'VALOR_NUMERICO_INVALIDO' && a.mensagem.includes('pis_imp_efetivamente_pago')),
    'Valor inválido em DI deve emitir alerta VALOR_NUMERICO_INVALIDO'
  );

  const detPalavra = detectarMapeamentoColunasErp({
    headers: ['COL_GEN_1'],
    amostraLinhas: [{ COL_GEN_1: 'ADMINISTRATIVO' }, { COL_GEN_1: 'ADMINISTRATIVO' }],
  });
  assert.equal(detPalavra.mapeamentoSugerido['COL_GEN_1'], undefined, 'Palavra 14 letras não pode ser sniffada como CNPJ');
});

test('I1-2 XLSX real multi-aba (células esparsas) via multipart /detectar e /ingerir sem mapeamento + 422 zero itens no PostgreSQL', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local deve estar ativo: ${health.erro || ''}`);

  const pyExe = resolverExecutavelPythonEstoque();
  const tmpXlsx = join(process.cwd(), `.tmp-i1-multiaba-${randomUUID().slice(0, 8)}.xlsx`);
  const tmpXlsxInvalido = join(process.cwd(), `.tmp-i1-invalido-${randomUUID().slice(0, 8)}.xlsx`);
  const empresaTesteId = `emp-i1-${randomUUID().slice(0, 8)}`;
  let loteId = null;

  try {
    // Gera XLSX multi-aba com 1ª aba Resumo_Gabarito e 2ª aba com células esparsas (DI nas cols AA..AG)
    const scriptPy = `
import sys, zipfile
out_ok, out_bad = sys.argv[1], sys.argv[2]

shared = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2">
  <si><t>IMP-SP-001</t></si>
  <si><t>26/0007777-8</t></si>
</sst>"""

styles = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="R$ #,##0.00"/></numFmts>
  <cellXfs count="3">
    <xf numFmtId="0"/>
    <xf numFmtId="14"/>
    <xf numFmtId="164"/>
  </cellXfs>
</styleSheet>"""

wb = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Resumo_Gabarito" sheetId="1" r:id="rId1"/>
    <sheet name="modelo_estoque_cbs_comercio" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>"""

rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/>
</Relationships>"""

sheet1 = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>KPI</t></is></c><c r="B1" t="inlineStr"><is><t>Total</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>Resumo</t></is></c><c r="B2"><v>123</v></c></row>
  </sheetData>
</worksheet>"""

sheet2 = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>id_item_sku</t></is></c>
      <c r="B1" t="inlineStr"><is><t>descricao_item</t></is></c>
      <c r="C1" t="inlineStr"><is><t>ncm</t></is></c>
      <c r="D1" t="inlineStr"><is><t>tipo_item_sped</t></is></c>
      <c r="E1" t="inlineStr"><is><t>quantidade</t></is></c>
      <c r="F1" t="inlineStr"><is><t>custo_total_irpj</t></is></c>
      <c r="G1" t="inlineStr"><is><t>origem_aquisicao</t></is></c>
      <c r="H1" t="inlineStr"><is><t>regime_entrada_pis_cofins</t></is></c>
      <c r="I1" t="inlineStr"><is><t>chave_doc</t></is></c>
      <c r="J1" t="inlineStr"><is><t>doc_fiscal_idoneo</t></is></c>
      <c r="AA1" t="inlineStr"><is><t>numero_di_duimp</t></is></c>
      <c r="AB1" t="inlineStr"><is><t>data_importacao</t></is></c>
      <c r="AC1" t="inlineStr"><is><t>unidade_tributacao_imp</t></is></c>
      <c r="AD1" t="inlineStr"><is><t>fator_conversao_unid</t></is></c>
      <c r="AE1" t="inlineStr"><is><t>valor_aduaneiro</t></is></c>
      <c r="AF1" t="inlineStr"><is><t>pis_imp_efetivamente_pago</t></is></c>
      <c r="AG1" t="inlineStr"><is><t>cofins_imp_paga_bruta</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>0</v></c>
      <c r="B2" t="inlineStr"><is><t>Bomba Hidraulica Importada</t></is></c>
      <c r="C2"><v>84821010.0</v></c>
      <c r="D2"><v>0</v></c>
      <c r="E2"><v>5</v></c>
      <c r="F2" s="2"><v>5600.00</v></c>
      <c r="G2" t="inlineStr"><is><t>IMPORTADO</t></is></c>
      <c r="H2" t="inlineStr"><is><t>CUMULATIVO</t></is></c>
      <c r="J2" t="b"><v>1</v></c>
      <c r="AA2" t="s"><v>1</v></c>
      <c r="AB2" s="1"><v>45915</v></c>
      <c r="AC2" t="inlineStr"><is><t>UN</t></is></c>
      <c r="AD2"><v>1.0000</v></c>
      <c r="AE2" s="2"><v>4800.00</v></c>
      <c r="AF2" s="2"><v>100.80</v></c>
      <c r="AG2" s="2"><v>492.00</v></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><t>NAC-SP-002</t></is></c>
      <c r="B3" t="inlineStr"><is><t>Material Uso Interno</t></is></c>
      <c r="C3"><v>39269090</v></c>
      <c r="D3"><v>7</v></c>
      <c r="E3"><v>4</v></c>
      <c r="F3" s="2"><v>400.00</v></c>
      <c r="G3" t="inlineStr"><is><t>NACIONAL</t></is></c>
      <c r="H3" t="inlineStr"><is><t>CUMULATIVO</t></is></c>
      <c r="J3" t="b"><v>1</v></c>
    </row>
  </sheetData>
</worksheet>"""

with zipfile.ZipFile(out_ok, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.writestr("xl/sharedStrings.xml", shared)
    zf.writestr("xl/styles.xml", styles)
    zf.writestr("xl/workbook.xml", wb)
    zf.writestr("xl/_rels/workbook.xml.rels", rels)
    zf.writestr("xl/worksheets/sheet1.xml", sheet1)
    zf.writestr("xl/worksheets/sheet2.xml", sheet2)

sheet_bad = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>id_item_sku</t></is></c>
      <c r="B1" t="inlineStr"><is><t>descricao_item</t></is></c>
      <c r="C1" t="inlineStr"><is><t>ncm</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="inlineStr"><is><t>INV-001</t></is></c>
      <c r="B2" t="inlineStr"><is><t>NCM Inexistente</t></is></c>
      <c r="C2" t="inlineStr"><is><t>99999999</t></is></c>
    </row>
  </sheetData>
</worksheet>"""

with zipfile.ZipFile(out_bad, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.writestr("xl/worksheets/sheet1.xml", sheet_bad)
`;
    execFileSync(pyExe, ['-c', scriptPy, tmpXlsx, tmpXlsxInvalido]);

    const bufOk = await fs.readFile(tmpXlsx);
    const bufBad = await fs.readFile(tmpXlsxInvalido);

    // 1. POST /templates/detectar (multipart/form-data com .xlsx)
    const fdDet = new FormData();
    fdDet.append('empresaId', empresaTesteId);
    fdDet.append(
      'planilha',
      new File([bufOk], 'multiaba.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    );
    const resDet = await postDetectarTemplate(
      new Request('http://localhost/api/estoque-cbs/templates/detectar', {
        method: 'POST',
        body: fdDet,
      })
    );
    assert.equal(resDet.status, 200);
    const jsonDet = await resDet.json();
    assert.equal(jsonDet.abaSelecionada, 'modelo_estoque_cbs_comercio');
    assert.deepEqual(jsonDet.abasDisponiveis, ['Resumo_Gabarito', 'modelo_estoque_cbs_comercio']);
    assert.equal(jsonDet.totalLinhasPreview, 2);
    assert.equal(jsonDet.mapeamentoSugerido['numero_di_duimp'], 'numero_di_duimp');
    assert.ok(jsonDet.sugestoes.find((s) => s.colunaOriginal === 'numero_di_duimp')?.confianca >= 0.95);

    // 2. Criar lote
    const resCriar = await postCriarLote(
      new Request('http://localhost/api/estoque-cbs/lotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresa_id: empresaTesteId,
          cnpj_matriz: '80.815.574/0001-57',
          pa_competencia: '022027',
          tipo_escrit: '0',
          regime_cbs_2027: 'REGULAR',
          regime_irpj_2026: 'LUCRO_PRESUMIDO',
          cod_inc_trib_2026: 2,
          metodo_custeio: 'PEPS',
          dt_inventario: '2026-12-31',
        }),
      })
    );
    assert.equal(resCriar.status, 201);
    loteId = (await resCriar.json()).lote.id;

    // 3. Ingerir XLSX SEM mapeamento manual (e com mapeamentoJson='{}')
    const fdIng = new FormData();
    fdIng.append(
      'planilha',
      new File([bufOk], 'multiaba.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    );
    fdIng.append('mapeamentoJson', '{}');
    const resIng = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/ingerir`, {
        method: 'POST',
        body: fdIng,
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resIng.status, 200);
    const jsonIng = await resIng.json();
    assert.equal(jsonIng.abaSelecionada, 'modelo_estoque_cbs_comercio');
    assert.equal(jsonIng.carga.itensSalvos, 2);
    assert.equal(jsonIng.carga.parcelasSalvas, 2);
    assert.equal(jsonIng.carga.detalhesImportacaoSalvos, 1);

    // Verifica persistência no PostgreSQL sem deslocamento de colunas
    const resGet = await getLoteById(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}`),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resGet.status, 200);
    const loteDb = await resGet.json();
    assert.equal(loteDb.itens.length, 2);
    assert.equal(loteDb.detalhesImportacao.length, 1);
    assert.equal(loteDb.detalhesImportacao[0].numero_di_duimp, '26/0007777-8');
    assert.equal(loteDb.detalhesImportacao[0].data_importacao.slice(0, 10), '2025-09-15');
    assert.equal(Number(loteDb.detalhesImportacao[0].pis_imp_efetivamente_pago), 100.8);
    assert.equal(Number(loteDb.detalhesImportacao[0].cofins_imp_paga_bruta), 492);
    const itemNac = loteDb.itens.find((i) => i.id_item_sku === 'NAC-SP-002');
    assert.equal(itemNac?.tipo_item_sped, '07');

    // 4. Planilha inválida (0 itens válidos) -> HTTP 422 e NÃO sobrescreve dados existentes
    const fdBad = new FormData();
    fdBad.append(
      'planilha',
      new File([bufBad], 'invalido.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    );
    const resBad = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/ingerir`, {
        method: 'POST',
        body: fdBad,
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resBad.status, 422);
    const jsonBad = await resBad.json();
    assert.equal(jsonBad.codigo, 'INGESTAO_ZERO_ITENS_VALIDOS');
    assert.equal(jsonBad.quarentena.length, 1);
    assert.equal(jsonBad.quarentena[0].codigoMotivo, 'NCM_INEXISTENTE_SISCOMEX');
    assert.ok(Array.isArray(jsonBad.headersDetectados));

    const resGetAposErro = await getLoteById(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}`),
      { params: Promise.resolve({ id: loteId }) }
    );
    const loteAposErro = await resGetAposErro.json();
    assert.equal(loteAposErro.itens.length, 2, 'Erro 422 nunca pode apagar ou sobrescrever itens existentes');
  } finally {
    await fs.rm(tmpXlsx, { force: true });
    await fs.rm(tmpXlsxInvalido, { force: true });
    if (loteId) {
      await deleteLoteById(
        new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}`, { method: 'DELETE' }),
        { params: Promise.resolve({ id: loteId }) }
      ).catch(() => {});
    }
  }
});

test('I1-3 UI JSDOM: upload XLSX chama multipart /detectar e HTTP 422 exibe painel role="alert" mantendo na Etapa 1', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="i1-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const chamadas = [];
  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLSelectElement: g.HTMLSelectElement,
    HTMLButtonElement: g.HTMLButtonElement,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    CustomEvent: g.CustomEvent,
    Node: g.Node,
    Text: g.Text,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: g.fetch,
  };

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  Object.defineProperty(g, 'localStorage', { value: w.localStorage, writable: true, configurable: true });
  for (const k of [
    'HTMLElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'HTMLButtonElement',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'CustomEvent',
    'Node',
    'Text',
  ]) {
    if (w[k]) g[k] = w[k];
  }
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const loteId = '11111111-2222-4333-8444-555555555555';
  const loteMock = {
    id: loteId,
    empresa_id: 'emp-i1-ui',
    cnpj_matriz: '80815574000157',
    pa_competencia: '022027',
    tipo_escrit: '0',
    num_rec_anterior: null,
    regime_cbs_2027: 'REGULAR',
    regime_irpj_2026: 'LUCRO_PRESUMIDO',
    cod_inc_trib_2026: 2,
    metodo_custeio: 'PEPS',
    possui_custos_integrados: true,
    dt_inventario: '2026-12-31',
    dt_transmissao_prevista: null,
    dt_transmissao_efetiva: null,
    ja_transmitiu_f150: false,
    status_lote: 'RASCUNHO',
    versao_normas: '2.0.0-normativo',
    rfb_sqlite_sha256: null,
    content_hash_sha256: null,
    credito_legal_total: null,
    credito_escriturado_total: null,
    diferenca_arredondamento: null,
    credito_contingente_judicial: null,
    aprovado_por: null,
    aprovado_em: null,
    created_at: '2026-12-21T00:00:00Z',
    updated_at: '2026-12-21T00:00:00Z',
  };

  w.localStorage.setItem(
    'portela_empresa_ativa_v1',
    JSON.stringify({
      id: 'emp-i1-ui',
      cnpj: '80815574000157',
      razaoSocial: 'EMPRESA I1 UI LTDA',
      uf: 'PR',
      atualizadoEm: '2026-12-21T00:00:00Z',
      perfis: [
        {
          vigenciaInicio: '2026-01-01',
          vigenciaFim: null,
          regimeTributario: 'LUCRO_PRESUMIDO',
          simplesOptanteHibrido2027: false,
        },
      ],
    })
  );

  g.fetch = async (u, init = {}) => {
    const path = String(typeof u === 'string' ? u : u?.url || '').replace(/^https?:\/\/[^/]+/, '');
    chamadas.push({ path, method: init.method || 'GET', ehFormData: init.body instanceof FormData });

    if (path.startsWith('/api/estoque-cbs/lotes?')) {
      return new Response(JSON.stringify({ sucesso: true, lotes: [loteMock], total: 1 }), { status: 200 });
    }
    if (path === `/api/estoque-cbs/lotes/${loteId}`) {
      return new Response(
        JSON.stringify({
          sucesso: true,
          lote: loteMock,
          estabelecimentos: [],
          itens: [],
          parcelas: [],
          detalhesImportacao: [],
          composicoes: [],
          processos: [],
          eventos: [],
          agrupamentosF150: [],
          memorias: [],
          cronograma12x: [],
          movimentacoes: [],
          auditoriaLog: [],
        }),
        { status: 200 }
      );
    }
    if (path === `/api/estoque-cbs/lotes/${loteId}/gestao-12x`) {
      return new Response(
        JSON.stringify({
          sucesso: true,
          lote: loteMock,
          cronograma12x: [],
          movimentacoes: [],
          eventosPosEnvio: [],
          resumo9Estados: {
            APURADO: '0',
            DECLARADO: '0',
            NAO_APROPRIADO: '0',
            APROPRIADO: '0',
            UTILIZADO: '0',
            ESTORNADO: '0',
            DISPONIVEL: '0',
            SUJEITO_PRESCRICAO: '0',
            EM_DISCUSSAO_JUDICIAL: '0',
          },
        }),
        { status: 200 }
      );
    }
    if (path === '/api/estoque-cbs/templates/detectar') {
      return new Response(
        JSON.stringify({
          sucesso: true,
          headersSha256: 'a'.repeat(64),
          abaSelecionada: 'Entrada_30_Itens',
          totalLinhasPreview: 2,
          presetDetectado: 'MODELO_PORTELA',
          templateSalvo: null,
          sugestoes: [
            {
              colunaOriginal: 'id_item_sku',
              campoSugerido: 'id_item_sku',
              confianca: 0.98,
              camadaDeteccao: 'PRESET_EXATO',
              requerConfirmacao: false,
            },
          ],
          mapeamentoSugerido: { id_item_sku: 'id_item_sku' },
          confiancaMedia: 0.98,
        }),
        { status: 200 }
      );
    }
    if (path === `/api/estoque-cbs/lotes/${loteId}/ingerir`) {
      return new Response(
        JSON.stringify({
          sucesso: false,
          error: 'Nenhuma linha válida encontrada para ingestão.',
          mensagem: 'Nenhuma linha válida encontrada para ingestão.',
          codigo: 'INGESTAO_ZERO_ITENS_VALIDOS',
          totalLinhasLidas: 1,
          quarentena: [
            {
              linhaPlanilha: 2,
              id_item_sku: 'BAD-001',
              codigoMotivo: 'NCM_INEXISTENTE_SISCOMEX',
              mensagem: 'NCM 99999999 não localizado na tabela oficial.',
            },
          ],
          alertas: [],
          headersDetectados: ['id_item_sku'],
        }),
        { status: 422 }
      );
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const CreditoEstoqueCbs = (await import('../components/CreditoEstoqueCbs.tsx')).default;

    const host = w.document.getElementById('i1-root');
    const root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(CreditoEstoqueCbs));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const inputArquivo = host.querySelector('[data-testid="input-upload-planilha-estoque"]');
    assert.ok(inputArquivo);
    const arquivoXlsx = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'planilha.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    Object.defineProperty(inputArquivo, 'files', { value: [arquivoXlsx], configurable: true });

    await act(async () => {
      inputArquivo.dispatchEvent(new w.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
    });

    const detCall = chamadas.find((c) => c.path === '/api/estoque-cbs/templates/detectar');
    assert.ok(detCall?.ehFormData, 'Upload XLSX deve acionar /templates/detectar via FormData');
    assert.ok((host.querySelector('[data-testid="badge-aba-selecionada-xlsx"]')?.textContent || '').includes('Entrada_30_Itens'));

    const btnIngerir = host.querySelector('[data-testid="btn-ingerir-lote-estoque"]');
    await act(async () => {
      btnIngerir.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
    });

    const painelQuarentena = host.querySelector('[data-testid="painel-quarentena-ingestao"]');
    assert.ok(painelQuarentena, 'HTTP 422 deve exibir painel explícito de quarentena');
    assert.equal(painelQuarentena.getAttribute('role'), 'alert');
    assert.ok(painelQuarentena.querySelectorAll('th[scope="col"]').length === 4);
    assert.ok((painelQuarentena.textContent || '').includes('BAD-001'));
    assert.ok((painelQuarentena.textContent || '').includes('NCM_INEXISTENTE_SISCOMEX'));

    // Usuário permanece na Etapa 1
    assert.equal(
      host.querySelector('[data-testid="estoque-step-configuracao"]')?.getAttribute('aria-selected'),
      'true'
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    Object.defineProperty(g, 'navigator', { value: prev.navigator, writable: true, configurable: true });
    Object.defineProperty(g, 'localStorage', { value: prev.localStorage, writable: true, configurable: true });
    for (const k of [
      'HTMLElement',
      'HTMLInputElement',
      'HTMLSelectElement',
      'HTMLButtonElement',
      'Event',
      'MouseEvent',
      'KeyboardEvent',
      'CustomEvent',
      'Node',
      'Text',
    ]) {
      g[k] = prev[k];
    }
    g.ResizeObserver = prev.ResizeObserver;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    g.fetch = prev.fetch;
    dom.window.close();
  }
});

test('I1-4 Governança: DEP-1, CreditoEstoqueCbs < 250 linhas e ZERO referências a LLM', async () => {
  const arquivosDep1 = [
    'lib/fiscal/mapeador-colunas-erp.ts',
    'lib/fiscal/ingestao-estoque-erp.ts',
    'components/CreditoEstoqueCbs.tsx',
    'components/estoque-cbs/estoque-cbs-formatters.ts',
    'components/estoque-cbs/useCreditoEstoqueEstado.ts',
    'components/estoque-cbs/EstoqueConfiguracaoPanel.tsx',
  ];
  const regexLlm = new RegExp('oll' + 'ama|@google/genai|GoogleGenAI|\\bgenerativelanguage\\b', 'i');

  for (const arq of arquivosDep1) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(
      /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src),
      false,
      `${arq} viola DEP-1 ao importar node:*`
    );
    assert.equal(regexLlm.test(src), false, `${arq} não pode referenciar motores LLM`);
  }

  const orqSrc = await fs.readFile('components/CreditoEstoqueCbs.tsx', 'utf8');
  assert.ok(orqSrc.split('\n').length < 250);

  // Paridade entre CAMPOS_DESTINO_ESTOQUE_OPTIONS e os 53 campos de CampoDestinoEstoqueErp
  const { CAMPOS_DESTINO_ESTOQUE_OPTIONS } = await import('../components/estoque-cbs/estoque-cbs-formatters.ts');
  const valoresOpt = new Set(CAMPOS_DESTINO_ESTOQUE_OPTIONS.map((o) => o.value));
  for (const campoObrigatorio of [
    'ajuste_vrl_avp',
    'tipo_doc_fiscal',
    'regime_comprador_aquisicao',
    'tipo_componente',
    'descricao_componente',
    'quantidade_empregada',
    'custo_empregado',
  ]) {
    assert.ok(valoresOpt.has(campoObrigatorio), `CAMPOS_DESTINO_ESTOQUE_OPTIONS deve incluir ${campoObrigatorio}`);
  }
});

test('I1-5 POST /ingerir: default RASCUNHO vs apurarAposIngerir=true (APURADO) vs fallback gracioso SIMPLES_DAS', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local precisa estar ativo para o teste I1-5: ${health.erro || ''}`);

  const csvMinimo = [
    'id_item_sku;descricao_item;ncm;tipo_item_sped;unidade_medida;quantidade;custo_unitario_irpj;custo_total_irpj;origem_aquisicao;modalidade_aliquota;tipo_fornecedor;cnpj_cpf_fornecedor;chave_doc;dt_emissao;dt_entrada;status_sefaz;doc_fiscal_idoneo;regime_entrada_pis_cofins;apropriou_cred_2024_2026;pct_elegivel_abertura',
    'AUTO-001;Parafuso Aço Inox;73181500;00;UN;10;100.00;1000.00;NACIONAL;AD_VALOREM;PJ_REGIME_NORMAL;11222333000181;41261011222333000181550010000001231000001238;2026-10-15;2026-10-20;AUTORIZADA;true;CUMULATIVO;false;1',
  ].join('\r\n');

  const lotesCriados = [];
  const criarLoteTeste = async (overrides = {}) => {
    const res = await postCriarLote(
      new Request('http://localhost/api/estoque-cbs/lotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresa_id: `emp-i1-5-${randomUUID().slice(0, 8)}`,
          cnpj_matriz: '80815574000157',
          pa_competencia: '022027',
          tipo_escrit: '0',
          regime_cbs_2027: 'REGULAR',
          regime_irpj_2026: 'LUCRO_PRESUMIDO',
          cod_inc_trib_2026: 2,
          metodo_custeio: 'PEPS',
          possui_custos_integrados: true,
          dt_inventario: '2026-12-31',
          ...overrides,
        }),
      })
    );
    assert.equal(res.status, 201);
    const json = await res.json();
    lotesCriados.push(json.lote.id);
    return json.lote.id;
  };

  try {
    // Caso A: sem apurarAposIngerir -> retrocompatível (RASCUNHO)
    const loteA = await criarLoteTeste();
    const resA = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/ingerir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csvText: csvMinimo }),
      }),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resA.status, 200);
    const jsonA = await resA.json();
    assert.equal(jsonA.sucesso, true);
    assert.equal(jsonA.apuracaoAutomaticaExecutada, false);
    assert.equal(jsonA.resultadoApuracao, undefined);

    const getA = await (
      await getLoteById(
        new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}`),
        { params: Promise.resolve({ id: loteA }) }
      )
    ).json();
    assert.equal(getA.lote.status_lote, 'RASCUNHO');
    assert.equal(getA.memorias.length, 0);

    // Caso B: com apurarAposIngerir=true (FormData) -> APURADO e classificado
    const loteB = await criarLoteTeste();
    const fdB = new FormData();
    fdB.append('planilha', new Blob([csvMinimo], { type: 'text/csv' }), 'auto_apurar.csv');
    fdB.append('apurarAposIngerir', 'true');
    const resB = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteB}/ingerir`, {
        method: 'POST',
        body: fdB,
      }),
      { params: Promise.resolve({ id: loteB }) }
    );
    assert.equal(resB.status, 200);
    const jsonB = await resB.json();
    assert.equal(jsonB.sucesso, true);
    assert.equal(jsonB.apuracaoAutomaticaExecutada, true);
    assert.equal(jsonB.loteCompleto?.lote?.status_lote, 'APURADO');
    assert.equal(
      Number(jsonB.resultadoApuracao?.resumo?.credito_legal_total).toFixed(2),
      '92.50'
    );
    assert.equal(jsonB.loteCompleto?.memorias?.length, 1);
    assert.equal(jsonB.loteCompleto?.memorias?.[0]?.status_elegibilidade, 'ELEGIVEL');

    // Caso C: fallback gracioso em SIMPLES_DAS -> HTTP 200 com itens salvos e avisoApuracaoAutomatica
    const loteC = await criarLoteTeste({
      regime_cbs_2027: 'SIMPLES_DAS',
      regime_irpj_2026: 'SIMPLES_NACIONAL',
    });
    const resC = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteC}/ingerir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csvText: csvMinimo, apurarAposIngerir: true }),
      }),
      { params: Promise.resolve({ id: loteC }) }
    );
    assert.equal(resC.status, 200);
    const jsonC = await resC.json();
    assert.equal(jsonC.sucesso, true);
    assert.equal(jsonC.carga.itensSalvos, 1);
    assert.equal(jsonC.apuracaoAutomaticaExecutada, false);
    assert.equal(typeof jsonC.avisoApuracaoAutomatica, 'string');
    assert.ok(jsonC.avisoApuracaoAutomatica.length > 10);
    assert.equal(jsonC.loteCompleto?.lote?.status_lote, 'RASCUNHO');
    assert.equal(jsonC.loteCompleto?.itens?.length, 1);
  } finally {
    for (const id of lotesCriados) {
      await deleteLoteById(
        new Request(`http://localhost/api/estoque-cbs/lotes/${id}`, { method: 'DELETE' }),
        { params: Promise.resolve({ id }) }
      ).catch(() => {});
    }
  }
});

after(async () => {
  await closeDbPoolForTests();
});
