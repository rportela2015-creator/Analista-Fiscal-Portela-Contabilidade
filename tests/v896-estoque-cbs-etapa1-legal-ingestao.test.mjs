import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { DecimalHalfUp } from '../lib/math/decimal-fiscal.ts';
import { checkDatabaseHealth, closeDbPoolForTests } from '../lib/db/client.ts';
import {
  getNormasEstoqueCbs,
  getRegraFiscalPorId,
  getMarcoTemporalEstoqueCbs,
  obterJanelaPaCompetencia,
  DATA_BASE_INVENTARIO_PADRAO,
  DATA_BASE_INVENTARIO_OPCIONAL_IRPJ,
} from '../lib/fiscal/estoque-cbs-normas.ts';
import {
  detectarMapeamentoColunasErp,
  validarChaveNfeModulo11,
} from '../lib/fiscal/mapeador-colunas-erp.ts';
import {
  converterLinhasParaEntidadesEstoque,
  gerarModeloPlanilhaCsv,
  parseCsvEstoque,
} from '../lib/fiscal/ingestao-estoque-erp.ts';
import {
  CriarLoteEstoqueSchema,
  RegimeEntradaPisCofinsEnum,
} from '../lib/types/credito-estoque.ts';
import { executarMotorEstoqueCbs } from '../lib/fiscal/estoque-cbs-motor-bridge.ts';
import { resolverExecutavelPythonEstoque } from '../lib/integracoes/estoque-cbs-python-runner.ts';
import { POST as postDetectarTemplate } from '../app/api/estoque-cbs/templates/detectar/route.ts';
import { POST as postCriarLote } from '../app/api/estoque-cbs/lotes/route.ts';
import {
  GET as getLoteById,
  DELETE as deleteLoteById,
} from '../app/api/estoque-cbs/lotes/[id]/route.ts';
import { POST as postIngerirLote } from '../app/api/estoque-cbs/lotes/[id]/ingerir/route.ts';
import { POST as postApurarLote } from '../app/api/estoque-cbs/lotes/[id]/apurar/route.ts';
import { GET as getSpedLote } from '../app/api/estoque-cbs/lotes/[id]/sped/route.ts';

const FIXTURE_30_PATH = join(
  process.cwd(),
  'tests',
  'fixtures',
  'estoque-cbs-30-itens-15-casos.json'
);

function gerarChaveNfeMod11(base43) {
  let soma = 0;
  let peso = 2;
  for (let i = 42; i >= 0; i--) {
    soma += Number(base43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dv = resto < 2 ? 0 : 11 - resto;
  return `${base43}${dv}`;
}

test('V896-1 Cadastro normativo pos-STF (ADIs 8.053/8.071, P&R RFB Q1-Q5, ADI RFB 10, Res. CGSN 200, Dec. 13.194)', () => {
  const normas = getNormasEstoqueCbs();
  assert.equal(DATA_BASE_INVENTARIO_PADRAO, '2027-02-28');
  assert.equal(DATA_BASE_INVENTARIO_OPCIONAL_IRPJ, '2026-12-31');

  const marco = getMarcoTemporalEstoqueCbs();
  assert.ok(marco, 'marco_temporal_stf_2027 deve estar presente no JSON');
  assert.equal(marco.data_base_padrao, '2027-02-28');
  assert.equal(marco.vigencia_cbs_inicio, '2027-03-01');
  assert.equal(marco.janela_f150_fim, '2027-08-31');
  assert.equal(marco.data_base_opcional_irpj_ecf, '2026-12-31');
  assert.equal(marco.pa_competencia_min_2027_02_28, '032027');
  assert.equal(marco.pa_competencia_max_2027_02_28, '082027');

  const janelaPadrao = obterJanelaPaCompetencia('2027-02-28');
  assert.equal(janelaPadrao.min, '032027');
  assert.equal(janelaPadrao.max, '082027');
  const janelaIrpj = obterJanelaPaCompetencia('2026-12-31');
  assert.equal(janelaIrpj.min, '012027');
  assert.equal(janelaIrpj.max, '062027');

  const r005 = getRegraFiscalPorId('CBS_EST_005');
  assert.ok(r005, 'CBS_EST_005 deve existir');
  assert.match(r005.descricao, /1º período de utilização do crédito/i);
  assert.match(r005.fundamento_legal, /13\.194\/2026/);

  const r010 = getRegraFiscalPorId('CBS_EST_010');
  assert.ok(r010, 'CBS_EST_010 deve existir');
  assert.match(r010.fundamento_legal, /ADI RFB|Ato Declaratório Interpretativo RFB nº 10/i);
  assert.match(`${r010.fundamento_legal} ${r010.descricao}`, /CGSN nº 200\/2026/);
  assert.match(r010.descricao, /01\/03\/2027/);

  assert.ok(
    Array.isArray(normas.notas_pr_rfb_2026_q1_q5) &&
      normas.notas_pr_rfb_2026_q1_q5.length >= 5,
    'notas_pr_rfb_2026_q1_q5 deve conter Q1 a Q5'
  );
  const textoPr = JSON.stringify(normas.notas_pr_rfb_2026_q1_q5);
  assert.match(textoPr, /8\.053/);
  assert.match(textoPr, /8\.071/);
  assert.match(textoPr, /CST 04/);
  assert.match(textoPr, /CST 06/);
});

test('V896-2 Schema Zod dataBaseInventario padrao 2027-02-28, PA ate 082027 e preservacao TRIBUTADO_INTEGRAL_NC', () => {
  assert.ok(RegimeEntradaPisCofinsEnum.options.includes('TRIBUTADO_INTEGRAL_NC'));

  const base = {
    empresa_id: 'emp-v896-zod',
    cnpj_matriz: '80815574000157',
    pa_competencia: '082027',
    regime_cbs_2027: 'REGULAR',
    regime_irpj_2026: 'LUCRO_PRESUMIDO',
    cod_inc_trib_2026: 2,
    metodo_custeio: 'CUSTO_MEDIO',
  };

  // Sem dt_inventario -> assume padrao 2027-02-28
  const pDefault = CriarLoteEstoqueSchema.parse(base);
  assert.equal(pDefault.dt_inventario, '2027-02-28');
  assert.equal(pDefault.pa_competencia, '082027');

  // Alias dataBaseInventario
  const pAlias = CriarLoteEstoqueSchema.parse({
    ...base,
    dataBaseInventario: '2027-02-28',
    pa_competencia: '032027',
  });
  assert.equal(pAlias.dt_inventario, '2027-02-28');

  // Rejeita 2027-01-01
  assert.equal(
    CriarLoteEstoqueSchema.safeParse({ ...base, dt_inventario: '2027-01-01' }).success,
    false
  );
  // Rejeita PA 022027 com data-base 2027-02-28 (anterior a vigencia 01/03/2027)
  assert.equal(
    CriarLoteEstoqueSchema.safeParse({ ...base, pa_competencia: '022027', dt_inventario: '2027-02-28' }).success,
    false
  );
  // Aceita 2026-12-31 com PA 012027..062027 e rejeita 082027
  assert.equal(
    CriarLoteEstoqueSchema.safeParse({ ...base, pa_competencia: '062027', dt_inventario: '2026-12-31' }).success,
    true
  );
  assert.equal(
    CriarLoteEstoqueSchema.safeParse({ ...base, pa_competencia: '082027', dt_inventario: '2026-12-31' }).success,
    false
  );
});

test('V896-3 Mapeador e Templates: aliases chave_dfe/chNFe/chaveAcesso, guarda cclasstrib e 6 colunas opcionais nos modelos CSV', () => {
  for (const alias of ['chave_dfe', 'chNFe', 'chaveAcesso', 'chave_nfe', 'chave_doc']) {
    const det = detectarMapeamentoColunasErp({ headers: [alias, 'cclasstrib'], amostraLinhas: [] });
    assert.equal(
      det.mapeamentoSugerido[alias],
      'chave_doc',
      `Alias ${alias} deve mapear para chave_doc`
    );
    assert.equal(
      det.mapeamentoSugerido['cclasstrib'],
      undefined,
      'Coluna auxiliar cclasstrib não pode ser mapeada automaticamente'
    );
  }

  // Sniffing com apenas 40% de chaves validas (mistura com importados/pendentes)
  const k1 = gerarChaveNfeMod11('4126101122233300018155001000000001110000001');
  const k2 = gerarChaveNfeMod11('4126101122233300018155001000000002110000002');
  const detSniff = detectarMapeamentoColunasErp({
    headers: ['COL_X'],
    amostraLinhas: [
      { COL_X: k1 },
      { COL_X: k2 },
      { COL_X: '' },
      { COL_X: '' },
      { COL_X: '' },
    ],
  });
  assert.equal(detSniff.mapeamentoSugerido['COL_X'], 'chave_doc');

  // Os 3 modelos CSV exportados devem conter as 6 novas colunas opcionais
  const colunasNovas = [
    'cst_pis_entrada',
    'cst_cofins_entrada',
    'dt_aquisicao',
    'em_transito',
    'custo_mo_ggf_expurgo',
    'valor_devolucao_pre_envio',
  ];
  for (const tipo of ['comercio', 'importacao', 'industria']) {
    const modelo = gerarModeloPlanilhaCsv(tipo);
    const parsed = parseCsvEstoque(modelo.content);
    for (const col of colunasNovas) {
      assert.ok(
        parsed.headers.includes(col),
        `Modelo ${tipo} deve incluir coluna opcional ${col}`
      );
    }
  }

  // Fallback case-insensitive para chave_dfe em ingestao direta sem mapeamento explicito
  const conv = converterLinhasParaEntidadesEstoque({
    lote: { cnpj_matriz: '80815574000157', cod_inc_trib_2026: 2, regime_irpj_2026: 'LUCRO_PRESUMIDO' },
    linhas: [
      {
        id_item_sku: 'T-CHV',
        descricao_item: 'Mercadoria Chave Alias',
        ncm: '25232910',
        tipo_item_sped: '00',
        quantidade: '10',
        custo_total_irpj: '1000.00',
        chave_dfe: k1,
        regime_entrada_pis_cofins: 'TRIBUTADO_INTEGRAL_NC',
      },
    ],
    mapeamento: {},
  });
  assert.equal(conv.parcelas[0].chave_doc, k1);
  assert.equal(conv.parcelas[0].doc_fiscal_idoneo, true);
  assert.equal(conv.parcelas[0].regime_entrada_pis_cofins, 'TRIBUTADO_INTEGRAL_NC');
  assert.equal(conv.parcelas[0].apropriou_cred_2024_2026, true);
});

test('V896-4 E2E 30 SKUs equivalente a modelo_estoque_cbs_ampliado_cclasstrib.xlsx (alias chave_dfe + cclasstrib + DB + apuracao)', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local obrigatório: ${health.erro || ''}`);

  const fixture = JSON.parse(await fs.readFile(FIXTURE_30_PATH, 'utf8'));
  const pyExe = resolverExecutavelPythonEstoque();
  const tmpXlsx = join(tmpdir(), `portela-v896-30-cclasstrib-${randomUUID().slice(0, 8)}.xlsx`);
  const lotesCriados = [];
  const empresaId = `emp-v896-${randomUUID().slice(0, 8)}`;

  try {
    // Gera XLSX com alias chave_dfe (simula modelo_estoque_cbs_ampliado_cclasstrib.xlsx),
    // chave_doc numerica/string e coluna cclasstrib extra, alem de remover chave de NC-001/NC-002
    // para provar precedencia estrita de GLOSA_JA_CREDITADO_NC sobre PENDENTE_DOC_FISCAL.
    const headers = [
      'id_item_sku',
      'descricao_item',
      'ncm',
      'tipo_item_sped',
      'ind_prop',
      'condicao_estado_bem',
      'unidade_medida',
      'quantidade',
      'custo_unitario_irpj',
      'custo_total_irpj',
      'cod_cta',
      'origem_aquisicao',
      'modalidade_aliquota',
      'tipo_fornecedor',
      'cnpj_cpf_fornecedor',
      'chave_dfe',
      'dt_emissao',
      'dt_entrada',
      'status_sefaz',
      'doc_fiscal_idoneo',
      'regime_entrada_pis_cofins',
      'pct_elegivel_abertura',
      'desc_est_codigo',
      'cclasstrib',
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
      'aliq_pis_imp',
      'aliq_cofins_imp_cheia',
    ];

    const itensMod = fixture.itens.map((it) => ({
      ...it,
      chave_dfe:
        it.id_item_sku === 'NC-001' || it.id_item_sku === 'NC-002'
          ? ''
          : it.chave_doc,
      cclasstrib: '000001',
    }));

    const tmpJson = join(tmpdir(), `portela-v896-items-${randomUUID().slice(0, 8)}.json`);
    await fs.writeFile(tmpJson, JSON.stringify({ headers, itens: itensMod }), 'utf8');

    const pyGen = `
import json, sys, datetime, xlsxwriter
data = json.load(open(sys.argv[1], encoding='utf-8'))
wb = xlsxwriter.Workbook(sys.argv[2])
ws = wb.add_worksheet('estoque_ampliado')
fmt_moeda = wb.add_format({'num_format': 'R$ #,##0.00'})
fmt_data = wb.add_format({'num_format': 'dd/mm/yyyy'})
headers = data['headers']
ws.write_row(0, 0, headers)
cols_moeda = {'custo_unitario_irpj','custo_total_irpj','valor_aduaneiro','pis_imp_efetivamente_pago','cofins_imp_paga_bruta','adicional_cofins_art8_p21_pago'}
cols_data = {'dt_emissao','dt_entrada','data_importacao'}
cols_num = {'quantidade','fator_conversao_unid','quantidade_importada','quantidade_saldo_elegivel','aliq_pis_imp','aliq_cofins_imp_cheia','pct_elegivel_abertura'}
for r_idx, it in enumerate(data['itens'], start=1):
    for c_idx, h in enumerate(headers):
        val = it.get(h, '')
        if val == '' or val is None:
            continue
        if h == 'chave_dfe':
            # Simula celula numerica inteira de 44 digitos (sem apostrofo) em parte das linhas
            ws.write_string(r_idx, c_idx, "'" + str(val)) if r_idx % 2 == 0 else ws.write_string(r_idx, c_idx, str(val))
        elif h == 'doc_fiscal_idoneo':
            ws.write_boolean(r_idx, c_idx, bool(val))
        elif h in cols_moeda:
            ws.write_number(r_idx, c_idx, float(val), fmt_moeda)
        elif h in cols_data:
            dt = datetime.date.fromisoformat(str(val)[:10])
            ws.write_number(r_idx, c_idx, (dt - datetime.date(1899, 12, 30)).days, fmt_data)
        elif h in cols_num:
            ws.write_number(r_idx, c_idx, float(val))
        else:
            ws.write_string(r_idx, c_idx, str(val))
wb.close()
`;
    try {
      execFileSync(pyExe, ['-c', pyGen, tmpJson, tmpXlsx]);
    } finally {
      await fs.rm(tmpJson, { force: true });
    }

    const bufXlsx = await fs.readFile(tmpXlsx);

    // 1. Deteccao automatica mapeia chave_dfe -> chave_doc e ignora cclasstrib
    const fdDet = new FormData();
    fdDet.append(
      'planilha',
      new File([bufXlsx], 'modelo_estoque_cbs_ampliado_cclasstrib.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    );
    const resDet = await postDetectarTemplate(
      new Request('http://localhost/api/estoque-cbs/templates/detectar', { method: 'POST', body: fdDet })
    );
    assert.equal(resDet.status, 200);
    const det = await resDet.json();
    assert.equal(det.mapeamentoSugerido['chave_dfe'], 'chave_doc');
    assert.equal(det.mapeamentoSugerido['cclasstrib'], undefined);

    // 2. Cria lote no marco temporal pos-STF (2027-02-28 / PA 032027)
    const resCriar = await postCriarLote(
      new Request('http://localhost/api/estoque-cbs/lotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresa_id: empresaId,
          cnpj_matriz: fixture.lote.cnpj_matriz,
          pa_competencia: '032027',
          tipo_escrit: '0',
          regime_cbs_2027: 'REGULAR',
          regime_irpj_2026: 'LUCRO_PRESUMIDO',
          cod_inc_trib_2026: 3,
          metodo_custeio: 'CUSTO_MEDIO',
          dt_inventario: '2027-02-28',
          dt_transmissao_prevista: '2027-04-15',
        }),
      })
    );
    assert.equal(resCriar.status, 201);
    const loteCriado = (await resCriar.json()).lote;
    lotesCriados.push(loteCriado.id);
    assert.equal(loteCriado.dt_inventario, '2027-02-28');
    assert.equal(loteCriado.data_base_inventario, '2027-02-28');

    // 3. Ingestao XLSX
    const fdIng = new FormData();
    fdIng.append(
      'planilha',
      new File([bufXlsx], 'modelo_estoque_cbs_ampliado_cclasstrib.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    );
    const resIng = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteCriado.id}/ingerir`, {
        method: 'POST',
        body: fdIng,
      }),
      { params: Promise.resolve({ id: loteCriado.id }) }
    );
    assert.equal(resIng.status, 200);
    const jsonIng = await resIng.json();
    assert.equal(jsonIng.carga.itensSalvos, 30);

    // 4. Apuracao
    const resApur = await postApurarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteCriado.id}/apurar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: loteCriado.id }) }
    );
    assert.equal(resApur.status, 200);
    const apur = await resApur.json();

    const cont = { ELEGIVEL: 0, ELEGIVEL_PARCIAL: 0, INELEGIVEL: 0, PENDENTE_ANALISE: 0 };
    const memPorSku = {};
    for (const m of apur.memorias) {
      cont[m.status_elegibilidade]++;
      memPorSku[m.sku] = m;
    }
    assert.deepEqual(cont, {
      ELEGIVEL: 14,
      ELEGIVEL_PARCIAL: 2,
      INELEGIVEL: 12,
      PENDENTE_ANALISE: 2,
    });

    // Verifica NC-001 e NC-002 glosados com GLOSA_JA_CREDITADO_NC mesmo sem chave_doc
    assert.equal(memPorSku['NC-001'].status_elegibilidade, 'INELEGIVEL');
    assert.equal(memPorSku['NC-001'].motivo_detalhado, 'GLOSA_JA_CREDITADO_NC');
    assert.equal(memPorSku['NC-002'].status_elegibilidade, 'INELEGIVEL');
    assert.equal(memPorSku['NC-002'].motivo_detalhado, 'GLOSA_JA_CREDITADO_NC');

    // Verifica PD-001 e PD-002
    assert.equal(memPorSku['PD-001'].status_elegibilidade, 'PENDENTE_ANALISE');
    assert.equal(memPorSku['PD-001'].motivo_detalhado, 'PENDENTE_DOC_FISCAL');
    assert.equal(memPorSku['PD-002'].status_elegibilidade, 'PENDENTE_ANALISE');
    assert.equal(memPorSku['PD-002'].motivo_detalhado, 'PENDENTE_CHAVE_DV_INVALIDO');

    // Totais exatos
    assert.equal(new DecimalHalfUp(apur.resumo.credito_legal_total).toFixed(2), '9280.00');
    assert.equal(apur.resumo.credito_potencial_pendente, '925.00');
    assert.equal(new DecimalHalfUp(memPorSku['IM-001'].cbs_total_legal).toFixed(2), '940.00');
    assert.equal(new DecimalHalfUp(memPorSku['IM-002'].cbs_total_legal).toFixed(2), '940.00');

    const somaBase = apur.memorias.reduce(
      (acc, m) => acc.plus(new DecimalHalfUp(m.v_elegivel)),
      new DecimalHalfUp(0)
    );
    const somaBaseParcial = ['RD-001', 'RD-002'].reduce(
      (acc, sku) => acc.plus(new DecimalHalfUp(memPorSku[sku].v_elegivel)),
      new DecimalHalfUp(0)
    );
    const somaCustoElegivel = apur.memorias
      .filter((m) => m.status_elegibilidade === 'ELEGIVEL')
      .reduce((acc, m) => acc.plus(new DecimalHalfUp(m.v_tot)), new DecimalHalfUp(0));
    const somaCredNacional = apur.memorias
      .filter((m) => !['IM-001', 'IM-002'].includes(m.sku))
      .reduce((acc, m) => acc.plus(new DecimalHalfUp(m.cbs_total_legal)), new DecimalHalfUp(0));

    assert.equal(somaCustoElegivel.toFixed(2), '91700.00');
    assert.equal(somaBaseParcial.toFixed(2), '8300.00');
    assert.equal(somaBase.toFixed(2), '100000.00');
    assert.equal(somaCredNacional.toFixed(2), '7400.00');

    // Verifica persistencia das chaves de 44 digitos (sem apostrofo) no PostgreSQL
    const loteDb = await (
      await getLoteById(new Request(`http://localhost/api/estoque-cbs/lotes/${loteCriado.id}`), {
        params: Promise.resolve({ id: loteCriado.id }),
      })
    ).json();
    assert.equal(loteDb.lote.dt_inventario, '2027-02-28');
    const itemPorId = new Map(loteDb.itens.map((i) => [i.id, i]));
    const rv001Parc = loteDb.parcelas.find((p) => itemPorId.get(p.inventario_item_id)?.id_item_sku === 'RV-001');
    assert.ok(rv001Parc?.chave_doc && validarChaveNfeModulo11(rv001Parc.chave_doc));
    assert.equal(rv001Parc.chave_doc.length, 44);
    assert.equal(rv001Parc.chave_doc.startsWith("'"), false);

    // SPED Modo A aceita PA 032027..082027 com data-base 2027-02-28 e grava 0500 com data 28022027
    const resSped = await getSpedLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteCriado.id}/sped?format=json`),
      { params: Promise.resolve({ id: loteCriado.id }) }
    );
    assert.equal(resSped.status, 200);
    const spedJson = await resSped.json();
    assert.ok(spedJson.txtConteudo.includes('|0500|28022027|'));
    assert.equal(/^\|1980\|/m.test(spedJson.txtConteudo), false);
  } finally {
    await fs.rm(tmpXlsx, { force: true });
    for (const id of lotesCriados) {
      await deleteLoteById(
        new Request(`http://localhost/api/estoque-cbs/lotes/${id}`, { method: 'DELETE' }),
        { params: Promise.resolve({ id }) }
      ).catch(() => {});
    }
    await closeDbPoolForTests();
  }
});

test('V896-5 Precedencia estrita 1..8 (glosas de merito vencem ausencia de chave_doc)', async () => {
  const cenarios = [
    { sku: 'P1', ind_prop: 2, motivo: 'GLOSA_PROPRIEDADE_TERCEIROS' },
    { sku: 'P2', tipo_item_sped: '07', motivo: 'GLOSA_TIPO_ITEM_EXCLUIDO' },
    { sku: 'P3', tipo_item_sped: '08', motivo: 'GLOSA_TIPO_ITEM_EXCLUIDO' },
    { sku: 'P4', condicao_estado_bem: 'USADO', motivo: 'GLOSA_BEM_USADO' },
    { sku: 'P5', tipo_fornecedor: 'PESSOA_FISICA', motivo: 'GLOSA_FORNECEDOR_PF' },
    { sku: 'P6', regime_entrada_pis_cofins: 'TRIBUTADO_INTEGRAL_NC', motivo: 'GLOSA_JA_CREDITADO_NC' },
    { sku: 'P7', regime_entrada_pis_cofins: 'ALIQUOTA_ZERO', cst_pis_entrada: '06', motivo: 'GLOSA_ENTRADA_DESONERADA' },
    { sku: 'P8', regime_entrada_pis_cofins: 'ST_MONOFASICO', ncm: '68118200', motivo: 'GLOSA_ST_MONOFASICO_FORA_ART605_II' },
  ];

  const estabId = randomUUID();
  const itens = [];
  const parcelas = [];

  for (const c of cenarios) {
    const iId = randomUUID();
    itens.push({
      id: iId,
      estabelecimento_id: estabId,
      cod_deposito: 'PRINCIPAL',
      id_item_sku: c.sku,
      descricao_item: `Teste Precedencia ${c.sku}`,
      ncm: c.ncm ?? '25232910',
      tipo_item_sped: c.tipo_item_sped ?? '00',
      ind_prop: c.ind_prop ?? 0,
      condicao_estado_bem: c.condicao_estado_bem ?? 'NOVO',
      unidade_medida: 'UN',
      quantidade: '1',
      custo_unitario_irpj: '1000.00',
      custo_total_irpj: '1000.00',
      cod_cta: '1.1.04.01.001',
    });
    parcelas.push({
      id: randomUUID(),
      inventario_item_id: iId,
      origem_aquisicao: 'NACIONAL',
      tipo_fornecedor: c.tipo_fornecedor ?? 'PJ_REGIME_NORMAL',
      chave_doc: null, // SEM chave para testar precedencia
      doc_fiscal_idoneo: false,
      regime_entrada_pis_cofins: c.regime_entrada_pis_cofins ?? 'CUMULATIVO',
      apropriou_cred_2024_2026: false,
      pct_elegivel_abertura: '1',
      qtd_parcela: '1',
      custo_irpj_parcela: '1000.00',
      cst_pis_entrada: c.cst_pis_entrada ?? null,
    });
  }

  const res = await executarMotorEstoqueCbs({
    lote: {
      empresa_id: 'emp-prec',
      cnpj_matriz: '80815574000157',
      pa_competencia: '032027',
      regime_cbs_2027: 'REGULAR',
      regime_irpj_2026: 'LUCRO_PRESUMIDO',
      cod_inc_trib_2026: 2,
      metodo_custeio: 'CUSTO_MEDIO',
      dt_inventario: '2027-02-28',
    },
    estabelecimentos: [{ id: estabId, cnpj_estabelecimento: '80815574000157', is_matriz: true }],
    itens,
    parcelas,
  });

  const porSku = Object.fromEntries(res.memorias.map((m) => [m.sku, m]));
  for (const c of cenarios) {
    assert.equal(porSku[c.sku].status_elegibilidade, 'INELEGIVEL', `${c.sku} deve ser INELEGIVEL`);
    assert.equal(porSku[c.sku].motivo_detalhado, c.motivo, `${c.sku} motivo`);
  }
  assert.equal(res.resumo.credito_potencial_pendente, '0.00');
});

test('V896-6 Novas regras 2027: PA 082027 (cronograma 092027..082028), aviso 2026-12-31, Q2 CST 04 vs 06, Q3 IND_PROP=1/emTransito, Q4 MOD/GGF + devolucao pre-envio', async () => {
  const estabId = randomUUID();
  const chaveValida = gerarChaveNfeMod11('4127021122233300018155001000000099110000099');

  const iMono04 = randomUUID();
  const iZero06 = randomUUID();
  const iTransitoOk = randomUUID();
  const iTransitoApos = randomUUID();
  const iTransitoSemCta = randomUUID();
  const iIndustria = randomUUID();

  const res = await executarMotorEstoqueCbs({
    lote: {
      empresa_id: 'emp-v896-r27',
      cnpj_matriz: '80815574000157',
      pa_competencia: '082027',
      regime_cbs_2027: 'REGULAR',
      regime_irpj_2026: 'LUCRO_PRESUMIDO',
      cod_inc_trib_2026: 2,
      metodo_custeio: 'PEPS',
      dt_inventario: '2027-02-28',
    },
    estabelecimentos: [{ id: estabId, cnpj_estabelecimento: '80815574000157', is_matriz: true }],
    itens: [
      {
        id: iMono04,
        estabelecimento_id: estabId,
        id_item_sku: 'MONO-04',
        descricao_item: 'Cosmetico revenda distribuidor CST 04',
        ncm: '33049990',
        tipo_item_sped: '00',
        ind_prop: 0,
        unidade_medida: 'UN',
        quantidade: '10',
        custo_unitario_irpj: '100.00',
        custo_total_irpj: '1000.00',
        cod_cta: '1.1.04.05.001',
      },
      {
        id: iZero06,
        estabelecimento_id: estabId,
        id_item_sku: 'ZERO-06',
        descricao_item: 'Aliquota zero propria CST 06',
        ncm: '07019000',
        tipo_item_sped: '00',
        ind_prop: 0,
        unidade_medida: 'KG',
        quantidade: '100',
        custo_unitario_irpj: '10.00',
        custo_total_irpj: '1000.00',
        cod_cta: '1.1.04.01.001',
      },
      {
        id: iTransitoOk,
        estabelecimento_id: estabId,
        id_item_sku: 'TRANS-OK',
        descricao_item: 'Em transito proprio adquirido ate 28/02/2027',
        ncm: '25232910',
        tipo_item_sped: '00',
        ind_prop: 1,
        unidade_medida: 'SC',
        quantidade: '20',
        custo_unitario_irpj: '100.00',
        custo_total_irpj: '2000.00',
        cod_cta: '1.1.04.01.010',
      },
      {
        id: iTransitoApos,
        estabelecimento_id: estabId,
        id_item_sku: 'TRANS-APOS',
        descricao_item: 'Em transito adquirido apos 28/02/2027',
        ncm: '25232910',
        tipo_item_sped: '00',
        ind_prop: 1,
        unidade_medida: 'SC',
        quantidade: '10',
        custo_unitario_irpj: '100.00',
        custo_total_irpj: '1000.00',
        cod_cta: '1.1.04.01.010',
      },
      {
        id: iTransitoSemCta,
        estabelecimento_id: estabId,
        id_item_sku: 'TRANS-SEMCTA',
        descricao_item: 'Em poder terceiros sem COD_CTA',
        ncm: '25232910',
        tipo_item_sped: '00',
        ind_prop: 1,
        unidade_medida: 'SC',
        quantidade: '10',
        custo_unitario_irpj: '100.00',
        custo_total_irpj: '1000.00',
        cod_cta: null,
      },
      {
        id: iIndustria,
        estabelecimento_id: estabId,
        id_item_sku: 'IND-04',
        descricao_item: 'Produto Acabado com Expurgo MOD/GGF e Devolucao',
        ncm: '84821010',
        tipo_item_sped: '04',
        ind_prop: 0,
        unidade_medida: 'UN',
        quantidade: '10',
        custo_unitario_irpj: '1000.00',
        custo_total_irpj: '10000.00',
        cod_cta: '1.1.04.04.001',
      },
    ],
    parcelas: [
      {
        id: randomUUID(),
        inventario_item_id: iMono04,
        origem_aquisicao: 'NACIONAL',
        tipo_fornecedor: 'PJ_REGIME_NORMAL',
        chave_doc: chaveValida,
        doc_fiscal_idoneo: true,
        regime_entrada_pis_cofins: 'ALIQUOTA_ZERO', // mesmo vindo do ERP como aliq zero distribuidor, CST 04 + rol art. 605 II prevalece!
        cst_pis_entrada: '04',
        cst_cofins_entrada: '04',
        qtd_parcela: '10',
        custo_irpj_parcela: '1000.00',
      },
      {
        id: randomUUID(),
        inventario_item_id: iZero06,
        origem_aquisicao: 'NACIONAL',
        tipo_fornecedor: 'PJ_REGIME_NORMAL',
        chave_doc: chaveValida,
        doc_fiscal_idoneo: true,
        regime_entrada_pis_cofins: 'CUMULATIVO',
        cst_pis_entrada: '06',
        cst_cofins_entrada: '06',
        qtd_parcela: '100',
        custo_irpj_parcela: '1000.00',
      },
      {
        id: randomUUID(),
        inventario_item_id: iTransitoOk,
        origem_aquisicao: 'NACIONAL',
        tipo_fornecedor: 'PJ_REGIME_NORMAL',
        chave_doc: chaveValida,
        doc_fiscal_idoneo: true,
        regime_entrada_pis_cofins: 'CUMULATIVO',
        dt_aquisicao: '2027-02-20',
        em_transito: true,
        qtd_parcela: '20',
        custo_irpj_parcela: '2000.00',
      },
      {
        id: randomUUID(),
        inventario_item_id: iTransitoApos,
        origem_aquisicao: 'NACIONAL',
        tipo_fornecedor: 'PJ_REGIME_NORMAL',
        chave_doc: chaveValida,
        doc_fiscal_idoneo: true,
        regime_entrada_pis_cofins: 'CUMULATIVO',
        dt_aquisicao: '2027-03-02',
        em_transito: true,
        qtd_parcela: '10',
        custo_irpj_parcela: '1000.00',
      },
      {
        id: randomUUID(),
        inventario_item_id: iTransitoSemCta,
        origem_aquisicao: 'NACIONAL',
        tipo_fornecedor: 'PJ_REGIME_NORMAL',
        chave_doc: chaveValida,
        doc_fiscal_idoneo: true,
        regime_entrada_pis_cofins: 'CUMULATIVO',
        dt_aquisicao: '2027-02-15',
        em_transito: true,
        qtd_parcela: '10',
        custo_irpj_parcela: '1000.00',
      },
      {
        id: randomUUID(),
        inventario_item_id: iIndustria,
        origem_aquisicao: 'NACIONAL',
        tipo_fornecedor: 'PJ_REGIME_NORMAL',
        chave_doc: chaveValida,
        doc_fiscal_idoneo: true,
        regime_entrada_pis_cofins: 'CUMULATIVO',
        custo_mo_ggf_expurgo: '2500.00',
        valor_devolucao_pre_envio: '500.00',
        qtd_parcela: '10',
        custo_irpj_parcela: '10000.00',
      },
    ],
  });

  // Cronograma 12x a partir do mes subsequente a 082027 -> 092027..082028
  assert.equal(res.cronograma_12x[0].competencia, '092027');
  assert.equal(res.cronograma_12x[11].competencia, '082028');

  const porSku = Object.fromEntries(res.memorias.map((m) => [m.sku, m]));
  assert.equal(porSku['MONO-04'].status_elegibilidade, 'ELEGIVEL');
  assert.equal(new DecimalHalfUp(porSku['MONO-04'].cbs_total_legal).toFixed(2), '92.50');

  assert.equal(porSku['ZERO-06'].status_elegibilidade, 'INELEGIVEL');
  assert.equal(porSku['ZERO-06'].motivo_detalhado, 'GLOSA_ENTRADA_DESONERADA');

  assert.equal(porSku['TRANS-OK'].status_elegibilidade, 'ELEGIVEL');
  assert.equal(new DecimalHalfUp(porSku['TRANS-OK'].cbs_total_legal).toFixed(2), '185.00');

  assert.equal(porSku['TRANS-APOS'].status_elegibilidade, 'INELEGIVEL');
  assert.equal(porSku['TRANS-APOS'].motivo_detalhado, 'GLOSA_AQUISICAO_APOS_DATA_BASE');

  assert.equal(porSku['TRANS-SEMCTA'].status_elegibilidade, 'PENDENTE_ANALISE');

  // Industria 04: 10000 - 2500 (MOD/GGF) - 500 (dev pre-envio) = 7000 elegivel, EST_IMP = 3000, credito = 647.50
  assert.equal(porSku['IND-04'].status_elegibilidade, 'ELEGIVEL_PARCIAL');
  assert.equal(new DecimalHalfUp(porSku['IND-04'].est_imp).toFixed(2), '3000.00');
  assert.equal(new DecimalHalfUp(porSku['IND-04'].v_elegivel).toFixed(2), '7000.00');
  assert.equal(new DecimalHalfUp(porSku['IND-04'].cbs_total_legal).toFixed(2), '647.50');

  // Verifica aviso comparativo ao usar data-base opcional 2026-12-31
  const resLegado = await executarMotorEstoqueCbs({
    lote: {
      empresa_id: 'emp-v896-leg',
      cnpj_matriz: '80815574000157',
      pa_competencia: '022027',
      regime_cbs_2027: 'REGULAR',
      regime_irpj_2026: 'LUCRO_PRESUMIDO',
      cod_inc_trib_2026: 2,
      metodo_custeio: 'PEPS',
      dt_inventario: '2026-12-31',
    },
    estabelecimentos: [{ id: estabId, cnpj_estabelecimento: '80815574000157', is_matriz: true }],
    itens: [
      {
        id: iMono04,
        estabelecimento_id: estabId,
        id_item_sku: 'LEG-01',
        descricao_item: 'Item base 2026-12-31',
        ncm: '25232910',
        tipo_item_sped: '00',
        unidade_medida: 'UN',
        quantidade: '1',
        custo_unitario_irpj: '100.00',
        custo_total_irpj: '100.00',
        cod_cta: '1.1.04.01.001',
      },
    ],
    parcelas: [
      {
        id: randomUUID(),
        inventario_item_id: iMono04,
        origem_aquisicao: 'NACIONAL',
        tipo_fornecedor: 'PJ_REGIME_NORMAL',
        chave_doc: chaveValida,
        doc_fiscal_idoneo: true,
        regime_entrada_pis_cofins: 'CUMULATIVO',
        qtd_parcela: '1',
        custo_irpj_parcela: '100.00',
      },
    ],
  });
  assert.ok(
    resLegado.alertas.some((a) => a.codigo === 'ALERTA_DATA_BASE_OPCIONAL_2026_12_31'),
    'Deve emitir alerta comparativo quando data-base for 2026-12-31'
  );
});

test('V896-7 Governanca DEP-1 e zero LLM nos arquivos da Etapa 1', async () => {
  const arquivosDep1 = [
    'lib/types/credito-estoque.ts',
    'lib/fiscal/estoque-cbs-normas.ts',
    'lib/fiscal/mapeador-colunas-erp.ts',
    'lib/fiscal/ingestao-estoque-erp.ts',
    'lib/fiscal/exportador-efd-f150.ts',
    'lib/fiscal/exportador-efd-f150-merge.ts',
    'lib/fiscal/estoque-cbs-consolidacao.ts',
    'lib/fiscal/relatorio-estoque-html.ts',
    'components/CreditoEstoqueCbs.tsx',
    'components/estoque-cbs/EstoqueConfiguracaoPanel.tsx',
    'components/estoque-cbs/EstoqueSaneamentoDrawer.tsx',
    'components/estoque-cbs/EstoqueSaneamentoPanel.tsx',
    'components/estoque-cbs/estoque-cbs-formatters.ts',
  ];
  const regexLlm = new RegExp('oll' + 'ama|@google/genai|GoogleGenAI|\\bgenerativelanguage\\b', 'i');
  for (const arq of arquivosDep1) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(
      /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src),
      false,
      `${arq} viola DEP-1 ao importar node:*`
    );
    assert.equal(regexLlm.test(src), false, `${arq} não pode referenciar LLM`);
  }
  const orqSrc = await fs.readFile('components/CreditoEstoqueCbs.tsx', 'utf8');
  assert.ok(orqSrc.split('\n').length < 250, 'CreditoEstoqueCbs.tsx deve manter < 250 linhas');
});
