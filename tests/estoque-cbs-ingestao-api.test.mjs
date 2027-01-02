import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import {
  detectarMapeamentoColunasErp,
  gerarAssinaturaCabecalhosNormalizada,
  validarChaveNfeModulo11,
  validarCpfModulo11,
} from '../lib/fiscal/mapeador-colunas-erp.ts';
import {
  converterLinhasParaEntidadesEstoque,
  converterNumeroBrParaDecimalString,
  gerarModeloPlanilhaCsv,
  parseCsvEstoque,
} from '../lib/fiscal/ingestao-estoque-erp.ts';
import {
  enriquecerEstoqueComXmls,
  extrairResumoXmlNfeEstoque,
} from '../lib/fiscal/enriquecimento-xml-estoque.ts';
import {
  parsePlanilhaXlsxViaPython,
  resolverExecutavelPythonEstoque,
} from '../lib/integracoes/estoque-cbs-python-runner.ts';
import { getMapaD8 } from '../lib/ai/ncm-server.ts';
import { checkDatabaseHealth, closeDbPoolForTests } from '../lib/db/client.ts';
import { excluirTemplateMapeamentoErp } from '../lib/db/estoque-cbs-repository.ts';

import { GET as getModeloCsv } from '../app/api/estoque-cbs/templates/modelo/route.ts';
import { POST as postDetectarTemplate } from '../app/api/estoque-cbs/templates/detectar/route.ts';
import { POST as postSalvarTemplate } from '../app/api/estoque-cbs/templates/route.ts';
import { GET as getLotes, POST as postCriarLote } from '../app/api/estoque-cbs/lotes/route.ts';
import { GET as getLoteById, DELETE as deleteLoteById } from '../app/api/estoque-cbs/lotes/[id]/route.ts';
import { POST as postIngerirLote } from '../app/api/estoque-cbs/lotes/[id]/ingerir/route.ts';
import { POST as postApurarLote } from '../app/api/estoque-cbs/lotes/[id]/apurar/route.ts';

function gerarChaveNfeMod11(base43) {
  let soma = 0;
  let peso = 2;
  for (let i = 42; i >= 0; i--) {
    soma += Number(base43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  const dv = r < 2 ? 0 : 11 - r;
  return `${base43}${dv}`;
}

function gerarCpfValido(base9) {
  let s1 = 0;
  for (let i = 0; i < 9; i++) s1 += Number(base9[i]) * (10 - i);
  const r1 = (s1 * 10) % 11;
  const dv1 = r1 === 10 ? 0 : r1;
  const d10 = `${base9}${dv1}`;
  let s2 = 0;
  for (let i = 0; i < 10; i++) s2 += Number(d10[i]) * (11 - i);
  const r2 = (s2 * 10) % 11;
  const dv2 = r2 === 10 ? 0 : r2;
  return `${d10}${dv2}`;
}

test('EST-E4-1 Mapeador deterministico: presets (Dominio/TOTVS/Bling), fuzzy e content sniffing generico', () => {
  const ncmsOficiais = new Set(getMapaD8().keys());
  assert.ok(ncmsOficiais.has('84821010'), 'NCM 84821010 deve constar em public/data/ncm.json');

  // 1. Presets TOTVS/Protheus & Dominio
  const detTotvs = detectarMapeamentoColunasErp({
    headers: ['B1_COD', 'B1_DESC', 'B1_POSIPI', 'B1_UM', 'B2_QATU', 'B2_CM1', 'B2_VATU1'],
  });
  assert.equal(detTotvs.presetDetectado, 'TOTVS_PROTHEUS');
  assert.equal(detTotvs.mapeamentoSugerido['B1_COD'], 'id_item_sku');
  assert.equal(detTotvs.mapeamentoSugerido['B1_POSIPI'], 'ncm');
  assert.equal(detTotvs.mapeamentoSugerido['B2_QATU'], 'quantidade');

  const detDominio = detectarMapeamentoColunasErp({
    headers: ['codi_psv', 'desc_psv', 'classificacao_fiscal', 'qtd_estoque', 'valor_total'],
  });
  assert.equal(detDominio.presetDetectado, 'DOMINIO');
  assert.equal(detDominio.mapeamentoSugerido['codi_psv'], 'id_item_sku');

  const detBling = detectarMapeamentoColunasErp({
    headers: ['SKU', 'Descricao', 'NCM', 'Estoque', 'Unidade'],
  });
  assert.equal(detBling.mapeamentoSugerido['SKU'], 'id_item_sku');
  assert.equal(detBling.mapeamentoSugerido['Estoque'], 'quantidade');

  // 2. Content Sniffing com cabeçalhos genéricos COL_01..COL_06
  const chaveValida = gerarChaveNfeMod11('4126100084260200027755004000403300104784635');
  const chaveInvalida = `${chaveValida.slice(0, 43)}${(Number(chaveValida[43]) + 1) % 10}`;
  assert.equal(validarChaveNfeModulo11(chaveValida), true);
  assert.equal(validarChaveNfeModulo11(chaveInvalida), false);

  const cpfValido = gerarCpfValido('529982247');
  assert.equal(validarCpfModulo11(cpfValido), true);

  const detGenerica = detectarMapeamentoColunasErp({
    headers: ['COL_01', 'COL_02', 'COL_03', 'COL_04', 'COL_05', 'COL_06'],
    amostraLinhas: [
      {
        COL_01: chaveValida,
        COL_02: '84821010',
        COL_03: '12.ABC.345/0001-99',
        COL_04: cpfValido,
        COL_05: '00',
        COL_06: '1.1.04.01.001',
      },
      {
        COL_01: chaveValida,
        COL_02: '39269090',
        COL_03: '12.ABC.345/0001-99',
        COL_04: cpfValido,
        COL_05: '04',
        COL_06: '1.1.04.02.005',
      },
    ],
    ncmsOficiaisSet: ncmsOficiais,
  });

  assert.equal(detGenerica.mapeamentoSugerido['COL_01'], 'chave_doc');
  assert.equal(detGenerica.mapeamentoSugerido['COL_02'], 'ncm');
  assert.equal(detGenerica.mapeamentoSugerido['COL_03'], 'cnpj_estabelecimento');
  assert.equal(detGenerica.mapeamentoSugerido['COL_04'], 'cnpj_cpf_fornecedor');
  assert.equal(detGenerica.mapeamentoSugerido['COL_05'], 'tipo_item_sped');
  assert.equal(detGenerica.mapeamentoSugerido['COL_06'], 'cod_cta');

  const sugCpf = detGenerica.sugestoes.find((s) => s.colunaOriginal === 'COL_04');
  assert.equal(sugCpf?.tipoFornecedorInferido, 'PF');
  assert.ok(gerarAssinaturaCabecalhosNormalizada(['B', 'A']).startsWith('a|b'));
});

test('EST-E4-2 Parser CSV + XLSX preserva zeros a esquerda, chaves 44 digitos e gera 3 modelos', async () => {
  const chave44 = gerarChaveNfeMod11('4126100084260200027755004000403300104784635');
  const csvTexto = `\uFEFFid_item_sku;descricao_item;ncm;tipo_item_sped;quantidade;custo_unitario_irpj;custo_total_irpj;chave_doc\r\n000123;"Parafuso Especial; Aço";84821010;00;10;12,34;1.234,56;${chave44}\r\n`;
  const parsedCsv = parseCsvEstoque(csvTexto);

  assert.equal(parsedCsv.delimitador, ';');
  assert.equal(parsedCsv.encodingDetectado, 'utf-8-bom');
  assert.equal(parsedCsv.linhas[0]['id_item_sku'], '000123');
  assert.equal(parsedCsv.linhas[0]['tipo_item_sped'], '00');
  assert.equal(parsedCsv.linhas[0]['chave_doc'], chave44);
  assert.equal(converterNumeroBrParaDecimalString(parsedCsv.linhas[0]['custo_total_irpj']), '1234.56');

  // Teste real de XLSX gerado via .venv-estoque + xlsxwriter e parseado via worker Python
  const pyExe = resolverExecutavelPythonEstoque();
  const tmpXlsx = join(process.cwd(), `.tmp-e4-teste-${randomUUID().slice(0, 8)}.xlsx`);
  try {
    const scriptPy = [
      'import xlsxwriter, sys',
      'wb = xlsxwriter.Workbook(sys.argv[1])',
      'ws = wb.add_worksheet()',
      'ws.write_row(0, 0, ["id_item_sku", "tipo_item_sped", "chave_doc"])',
      `ws.write_string(1, 0, "000123")`,
      `ws.write_string(1, 1, "04")`,
      `ws.write_string(1, 2, "${chave44}")`,
      'wb.close()',
    ].join('\n');
    execFileSync(pyExe, ['-c', scriptPy, tmpXlsx]);
    const bufXlsx = await fs.readFile(tmpXlsx);
    const parsedXlsx = await parsePlanilhaXlsxViaPython(bufXlsx);

    assert.equal(parsedXlsx.totalLinhas, 1);
    assert.equal(parsedXlsx.linhas[0]['id_item_sku'], '000123');
    assert.equal(parsedXlsx.linhas[0]['tipo_item_sped'], '04');
    assert.equal(parsedXlsx.linhas[0]['chave_doc'], chave44);
  } finally {
    await fs.rm(tmpXlsx, { force: true });
  }

  // Quarentena e alertas em NCM inexistente e chave inválida
  const ncmsOficiais = new Set(getMapaD8().keys());
  const conv = converterLinhasParaEntidadesEstoque({
    lote: { cnpj_matriz: '80815574000157', cod_inc_trib_2026: 2, regime_irpj_2026: 'LUCRO_PRESUMIDO' },
    linhas: [
      {
        id_item_sku: 'SKU-INV',
        descricao_item: 'NCM Inventado',
        ncm: '99999999',
        quantidade: '1',
        custo_total_irpj: '100',
      },
      {
        id_item_sku: 'SKU-CHV-BAD',
        descricao_item: 'Chave Invalida',
        ncm: '84821010',
        quantidade: '1',
        custo_total_irpj: '100',
        chave_doc: '41261000842602000277550040004033001047846350',
      },
    ],
    mapeamento: {
      id_item_sku: 'id_item_sku',
      descricao_item: 'descricao_item',
      ncm: 'ncm',
      quantidade: 'quantidade',
      custo_total_irpj: 'custo_total_irpj',
      chave_doc: 'chave_doc',
    },
    ncmsOficiaisSet: ncmsOficiais,
  });
  assert.equal(conv.quarentena.length, 1);
  assert.equal(conv.quarentena[0].codigoMotivo, 'NCM_INEXISTENTE_SISCOMEX');
  assert.ok(conv.alertas.some((a) => a.codigo === 'CHAVE_NFE_DV_INVALIDO'));

  // 3 Modelos oficiais
  for (const tp of ['comercio', 'importacao', 'industria']) {
    const mod = gerarModeloPlanilhaCsv(tp);
    assert.ok(mod.content.startsWith('\uFEFF'), `Modelo ${tp} deve iniciar com UTF-8 BOM`);
    assert.ok(mod.filename.includes(tp));
  }
});

test('EST-E4-3 Enriquecimento XML NF-e: entrada 2026 + devolucao compra (<refNFe>) vs devolucao venda', () => {
  const chaveEntrada = gerarChaveNfeMod11('4126100084260200027755004000403300104784635');
  const chaveDevCompra = gerarChaveNfeMod11('4127020084260200027755004000409900104784635');
  const chaveDevVenda = gerarChaveNfeMod11('4127020084260200027755004000409901104784635');

  const xmlEntrada = `<?xml version="1.0" encoding="utf-8"?>
<nfeProc><NFe><infNFe Id="NFe${chaveEntrada}">
  <ide><dhEmi>2026-10-10T10:00:00-03:00</dhEmi></ide>
  <emit><CNPJ>11222333000181</CNPJ><CRT>3</CRT><enderEmit><UF>PR</UF></enderEmit></emit>
  <det nItem="1"><prod><cProd>SKU-XML-01</cProd><xProd>Rolamento XML</xProd><NCM>84821010</NCM><CFOP>1102</CFOP><qCom>10</qCom><vProd>1000.00</vProd></prod><imposto><PIS><PISAliq><CST>50</CST></PISAliq></PIS><COFINS><COFINSAliq><CST>50</CST></COFINSAliq></COFINS></imposto></det>
  <total><ICMSTot><vProd>1000.00</vProd></ICMSTot></total>
</infNFe></NFe><protNFe><infProt><cStat>100</cStat><chNFe>${chaveEntrada}</chNFe></infProt></protNFe></nfeProc>`;

  const xmlDevCompra = `<?xml version="1.0" encoding="utf-8"?>
<nfeProc><NFe><infNFe Id="NFe${chaveDevCompra}">
  <ide><dhEmi>2027-01-20T14:00:00-03:00</dhEmi><NFref><refNFe>${chaveEntrada}</refNFe></NFref></ide>
  <emit><CNPJ>80815574000157</CNPJ><CRT>3</CRT></emit>
  <det nItem="1"><prod><cProd>SKU-XML-01</cProd><xProd>Devolução Compra</xProd><NCM>84821010</NCM><CFOP>5202</CFOP><qCom>2</qCom><vProd>200.00</vProd></prod></det>
  <total><ICMSTot><vProd>200.00</vProd></ICMSTot></total>
</infNFe></NFe><protNFe><infProt><cStat>100</cStat><chNFe>${chaveDevCompra}</chNFe></infProt></protNFe></nfeProc>`;

  const xmlDevVenda = `<?xml version="1.0" encoding="utf-8"?>
<nfeProc><NFe><infNFe Id="NFe${chaveDevVenda}">
  <ide><dhEmi>2027-01-25T09:00:00-03:00</dhEmi><NFref><refNFe>${chaveEntrada}</refNFe></NFref></ide>
  <emit><CNPJ>11222333000181</CNPJ><CRT>3</CRT></emit>
  <det nItem="1"><prod><cProd>SKU-XML-01</cProd><xProd>Devolução Venda</xProd><NCM>84821010</NCM><CFOP>1202</CFOP><qCom>1</qCom><vProd>100.00</vProd></prod></det>
  <total><ICMSTot><vProd>100.00</vProd></ICMSTot></total>
</infNFe></NFe><protNFe><infProt><cStat>100</cStat><chNFe>${chaveDevVenda}</chNFe></infProt></protNFe></nfeProc>`;

  assert.equal(extrairResumoXmlNfeEstoque(xmlDevCompra).tipoDocumento, 'DEVOLUCAO_COMPRA');
  assert.equal(extrairResumoXmlNfeEstoque(xmlDevVenda).tipoDocumento, 'DEVOLUCAO_VENDA');

  const itemId = randomUUID();
  const parcId = randomUUID();
  const enr = enriquecerEstoqueComXmls({
    lote: { metodo_custeio: 'PEPS' },
    itens: [
      {
        id: itemId,
        estabelecimento_id: randomUUID(),
        id_item_sku: 'SKU-XML-01',
        descricao_item: 'Rolamento XML',
        ncm: '84821010',
        tipo_item_sped: '00',
        unidade_medida: 'UN',
        quantidade: '10',
        custo_unitario_irpj: '100',
        custo_total_irpj: '1000',
      },
    ],
    parcelas: [
      {
        id: parcId,
        inventario_item_id: itemId,
        origem_aquisicao: 'NACIONAL',
        tipo_fornecedor: 'PJ_REGIME_NORMAL',
        regime_entrada_pis_cofins: 'CUMULATIVO',
        qtd_parcela: '10',
        custo_irpj_parcela: '1000',
        doc_fiscal_idoneo: false,
      },
    ],
    xmls: [xmlEntrada, xmlDevCompra, xmlDevVenda],
    reconstruirParcelasPorXml: true,
  });

  assert.equal(enr.parcelasReconstruidasCount, 1);
  assert.equal(enr.parcelasAtualizadas[0].chave_doc, chaveEntrada);
  assert.equal(enr.parcelasAtualizadas[0].doc_fiscal_idoneo, true);
  assert.equal(enr.parcelasAtualizadas[0].metadata_json?.origem_reconstrucao?.matchedBy, 'SKU');

  assert.equal(enr.eventosGerados.length, 2);
  const evComp = enr.eventosGerados.find((e) => e.tipo_evento === 'DEV_COMPRA');
  const evVend = enr.eventosGerados.find((e) => e.tipo_evento === 'DEV_VENDA');
  assert.equal(evComp?.chave_doc_origem, chaveEntrada);
  assert.equal(evComp?.dt_emissao_origem, '2026-10-10');
  assert.equal(evComp?.valor_fiscal_evento, '200.00');
  assert.equal(evVend?.tipo_evento, 'DEV_VENDA');
});

test('EST-E4-4 Fluxo completo API REST /api/estoque-cbs/* contra PostgreSQL local', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local deve estar ativo: ${health.erro || ''}`);

  let loteIdCriado = null;
  let templateIdCriado = null;
  const empresaTesteId = `emp-e4-api-${randomUUID().slice(0, 8)}`;

  try {
    // 1. Download modelo CSV
    const resMod = await getModeloCsv(new Request('http://localhost/api/estoque-cbs/templates/modelo?tipo=comercio'));
    assert.equal(resMod.status, 200);
    const csvModeloTxt = await resMod.text();
    assert.ok(csvModeloTxt.includes('id_item_sku'));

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
          dt_transmissao_prevista: '2027-03-10',
        }),
      })
    );
    assert.equal(resCriar.status, 201);
    const jsonCriar = await resCriar.json();
    loteIdCriado = jsonCriar.lote.id;
    assert.ok(loteIdCriado);

    // 3. Detectar e salvar template ERP
    const headersCsv = ['codi_psv', 'desc_psv', 'classificacao_fiscal', 'qtd_estoque', 'valor_total', 'chave_nfe'];
    const resDet1 = await postDetectarTemplate(
      new Request('http://localhost/api/estoque-cbs/templates/detectar', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ empresaId: empresaTesteId, headers: headersCsv, amostraLinhas: [] }),
      })
    );
    assert.equal(resDet1.status, 200);
    const det1 = await resDet1.json();
    assert.equal(det1.templateSalvo, null);
    assert.equal(det1.mapeamentoSugerido['codi_psv'], 'id_item_sku');

    const resTpl = await postSalvarTemplate(
      new Request('http://localhost/api/estoque-cbs/templates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresa_id: empresaTesteId,
          nome_template: 'Template E4 Teste',
          erp_origem: 'DOMINIO',
          headers_sha256: det1.headersSha256,
          mapeamento_json: det1.mapeamentoSugerido,
        }),
      })
    );
    assert.equal(resTpl.status, 201);
    const jsonTpl = await resTpl.json();
    templateIdCriado = jsonTpl.template.id;

    // 4. Ingestão CSV + XML de entrada + devolução pré-corte
    const chaveEnt = gerarChaveNfeMod11('4126100084260200027755004000403300104784635');
    const chaveDev = gerarChaveNfeMod11('4127020084260200027755004000409900104784635');
    const csvIngestao = [
      headersCsv.join(';'),
      `SKU-API-01;Mercadoria Teste API;84821010;100;10000,00;${chaveEnt}`,
    ].join('\n');
    const xmlEnt = `<nfeProc><NFe><infNFe Id="NFe${chaveEnt}"><ide><dhEmi>2026-11-10T10:00:00-03:00</dhEmi></ide><emit><CNPJ>11222333000181</CNPJ><CRT>3</CRT></emit><det nItem="1"><prod><cProd>SKU-API-01</cProd><xProd>Mercadoria Teste API</xProd><NCM>84821010</NCM><CFOP>1102</CFOP><qCom>100</qCom><vProd>10000.00</vProd></prod></det><total><ICMSTot><vProd>10000.00</vProd></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat><chNFe>${chaveEnt}</chNFe></infProt></protNFe></nfeProc>`;
    const xmlDev = `<nfeProc><NFe><infNFe Id="NFe${chaveDev}"><ide><dhEmi>2027-02-01T10:00:00-03:00</dhEmi><NFref><refNFe>${chaveEnt}</refNFe></NFref></ide><emit><CNPJ>80815574000157</CNPJ><CRT>3</CRT></emit><det nItem="1"><prod><cProd>SKU-API-01</cProd><xProd>Devolução Parcial</xProd><NCM>84821010</NCM><CFOP>5202</CFOP><qCom>10</qCom><vProd>1000.00</vProd></prod></det><total><ICMSTot><vProd>1000.00</vProd></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat><chNFe>${chaveDev}</chNFe></infProt></protNFe></nfeProc>`;

    const resIng = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/ingerir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          csvText: csvIngestao,
          mapeamento: det1.mapeamentoSugerido,
          xmls: [xmlEnt, xmlDev],
          reconstruirParcelasPorXml: true,
        }),
      }),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resIng.status, 200);
    const jsonIng = await resIng.json();
    assert.equal(jsonIng.carga.itensSalvos, 1);
    assert.equal(jsonIng.processosEEventos.eventosSalvos, 1);

    // 5. Apuração completa (Python Decimal + RTC)
    const resApur = await postApurarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/apurar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ faturamentoMensalEstimado2027: '5000.00', aliqCbsEstimadaPct: '10.4' }),
      }),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resApur.status, 200);
    const jsonApur = await resApur.json();
    // 10000 - 1000 devolução pré-transmissão = 9000 * 9.25% = 832.50
    assert.equal(jsonApur.resumo.credito_legal_total, '832.5');
    assert.equal(jsonApur.resumo.credito_escriturado_total, '832.56');
    assert.equal(jsonApur.projecao12x.cronogramaProjetado.length, 12);
    assert.equal(jsonApur.projecao12x.debitoCbsMensalEstimado, '520.00');
    assert.equal(jsonApur.projecao12x.cronogramaProjetado[0].valor_utilizado, '69.38');
    assert.ok(jsonApur.enriquecimentoNcms.totalConsultados >= 1);

    // 6. GET lote completo e listar por empresa
    const resGet = await getLoteById(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}`),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resGet.status, 200);
    const jsonGet = await resGet.json();
    assert.equal(jsonGet.agrupamentosF150.length, 1);

    const resLista = await getLotes(
      new Request(`http://localhost/api/estoque-cbs/lotes?empresaId=${empresaTesteId}`)
    );
    assert.equal(resLista.status, 200);
    const jsonLista = await resLista.json();
    assert.equal(jsonLista.total, 1);
  } finally {
    if (loteIdCriado) {
      const resDel = await deleteLoteById(
        new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}`, { method: 'DELETE' }),
        { params: Promise.resolve({ id: loteIdCriado }) }
      );
      assert.equal(resDel.status, 200);
    }
    if (templateIdCriado) {
      await excluirTemplateMapeamentoErp(templateIdCriado).catch(() => {});
    }
    await closeDbPoolForTests();
  }
});

test('EST-E4-5 Fronteira DEP-1 e ZERO referencias a Ollama/LLM nos modulos Estoque CBS', async () => {
  const arquivosDep1 = [
    'lib/fiscal/mapeador-colunas-erp.ts',
    'lib/fiscal/ingestao-estoque-erp.ts',
    'lib/fiscal/enriquecimento-xml-estoque.ts',
    'lib/fiscal/estoque-cbs-motor-bridge.ts',
    'lib/fiscal/estoque-cbs-normas.ts',
  ];

  for (const arq of arquivosDep1) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(
      /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src),
      false,
      `${arq} viola DEP-1 ao importar node:*`
    );
  }

  const todosArquivosEstoque = [
    ...arquivosDep1,
    'lib/integracoes/estoque-cbs-python-runner.ts',
    'lib/integracoes/estoque-cbs-rtc.ts',
    'lib/db/estoque-cbs-repository.ts',
    'scripts/estoque_cbs_motor.py',
    'scripts/estoque_cbs_worker.py',
    'app/api/estoque-cbs/lotes/route.ts',
    'app/api/estoque-cbs/lotes/[id]/route.ts',
    'app/api/estoque-cbs/lotes/[id]/ingerir/route.ts',
    'app/api/estoque-cbs/lotes/[id]/apurar/route.ts',
    'app/api/estoque-cbs/templates/route.ts',
    'app/api/estoque-cbs/templates/detectar/route.ts',
    'app/api/estoque-cbs/templates/modelo/route.ts',
  ];

  for (const arq of todosArquivosEstoque) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(
      /ollama|@google\/genai|GoogleGenAI|\bgenerativelanguage\b/i.test(src),
      false,
      `${arq} não pode referenciar Ollama/Gemini/LLM (motor 100% determinístico)`
    );
  }
});
