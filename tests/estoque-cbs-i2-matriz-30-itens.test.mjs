import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { DecimalHalfUp } from '../lib/math/decimal-fiscal.ts';

import { checkDatabaseHealth, closeDbPoolForTests } from '../lib/db/client.ts';
import { resolverExecutavelPythonEstoque } from '../lib/integracoes/estoque-cbs-python-runner.ts';
import { POST as postDetectarTemplate } from '../app/api/estoque-cbs/templates/detectar/route.ts';
import { POST as postCriarLote } from '../app/api/estoque-cbs/lotes/route.ts';
import { GET as getLoteById, DELETE as deleteLoteById } from '../app/api/estoque-cbs/lotes/[id]/route.ts';
import { POST as postIngerirLote } from '../app/api/estoque-cbs/lotes/[id]/ingerir/route.ts';
import { POST as postApurarLote } from '../app/api/estoque-cbs/lotes/[id]/apurar/route.ts';
import { GET as getSpedLote } from '../app/api/estoque-cbs/lotes/[id]/sped/route.ts';
import { GET as getRelatorioLote } from '../app/api/estoque-cbs/lotes/[id]/relatorio/route.ts';
import { POST as postDossieLote, GET as getDossieLote } from '../app/api/estoque-cbs/lotes/[id]/dossie/route.ts';
import { PATCH as patchParcela } from '../app/api/estoque-cbs/lotes/[id]/parcelas/[parcelaId]/route.ts';

const FIXTURE_PATH = join(process.cwd(), 'tests', 'fixtures', 'estoque-cbs-30-itens-15-casos.json');

const HEADERS_CSV = [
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
  'chave_doc',
  'dt_emissao',
  'dt_entrada',
  'status_sefaz',
  'doc_fiscal_idoneo',
  'regime_entrada_pis_cofins',
  'pct_elegivel_abertura',
  'desc_est_codigo',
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
  'uf_origem_ref',
  'situacao_icms_st_ref',
];

function fmtBrlSheets(valor) {
  if (valor === '' || valor === null || valor === undefined) return '';
  const n = Number(valor);
  if (!Number.isFinite(n)) return String(valor);
  const fixo = n.toFixed(2).replace('.', ',');
  const [intP, decP] = fixo.split(',');
  const intMil = intP.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `"R$\u00a0${intMil},${decP}"`;
}

function fmtPctSheets(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return '""';
  const pct = (n * 100).toFixed(2).replace('.', ',');
  return `"${pct}%"`;
}

function fmtDataBr(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
}

function escCsv(val) {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes(';') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function gerarCsvCanonico(itens) {
  const linhas = [HEADERS_CSV.join(';')];
  for (const it of itens) {
    const row = HEADERS_CSV.map((h) => {
      if (h === 'doc_fiscal_idoneo') return it[h] ? 'true' : 'false';
      return String(it[h] ?? '');
    });
    linhas.push(row.join(';'));
  }
  return `\uFEFF${linhas.join('\r\n')}\r\n`;
}

function gerarCsvGoogleSheetsPtBr(itens) {
  const colsMoeda = new Set([
    'custo_unitario_irpj',
    'custo_total_irpj',
    'valor_aduaneiro',
    'pis_imp_efetivamente_pago',
    'cofins_imp_paga_bruta',
    'adicional_cofins_art8_p21_pago',
  ]);
  const colsData = new Set(['dt_emissao', 'dt_entrada', 'data_importacao']);

  const linhas = [HEADERS_CSV.join(',')];
  for (const it of itens) {
    const row = HEADERS_CSV.map((h) => {
      const v = it[h];
      if (h === 'doc_fiscal_idoneo') return v ? 'VERDADEIRO' : 'FALSO';
      if (h === 'pct_elegivel_abertura') return fmtPctSheets(v);
      if (colsMoeda.has(h)) return fmtBrlSheets(v);
      if (colsData.has(h)) return fmtDataBr(v);
      return escCsv(v);
    });
    linhas.push(row.join(','));
  }
  return `${linhas.join('\r\n')}\r\n`;
}

function validarApuracaoContraGabarito(jsonApur, gab, label) {
  assert.equal(jsonApur.memorias.length, 30, `${label}: 30 memórias esperadas`);
  assert.equal(jsonApur.agrupamentos_f150.length, gab.totalAgrupamentosF150, `${label}: 8 F150`);
  assert.equal(
    new DecimalHalfUp(jsonApur.resumo.credito_legal_total).toFixed(2),
    gab.cbsLegalTotal,
    `${label}: legal total`
  );
  assert.equal(jsonApur.resumo.credito_escriturado_total, gab.espelho1980.vl_cred_cbs_estoque, `${label}: escriturado total`);
  assert.equal(jsonApur.resumo.diferenca_arredondamento, gab.diferencaArredondamento, `${label}: diff arred`);
  assert.equal(jsonApur.resumo.credito_potencial_pendente, gab.creditoPotencialPendente, `${label}: potencial`);
  assert.deepEqual(jsonApur.espelho_1980, gab.espelho1980, `${label}: espelho 1980`);

  const cont = { ELEGIVEL: 0, ELEGIVEL_PARCIAL: 0, INELEGIVEL: 0, PENDENTE_ANALISE: 0 };
  for (const m of jsonApur.memorias) cont[m.status_elegibilidade]++;
  assert.deepEqual(cont, gab.contagens, `${label}: contagens 4 status`);

  const gImp = jsonApur.agrupamentos_f150.find((a) => a.desc_est === '2');
  assert.ok(gImp, `${label}: grupo DESC_EST=2 deve existir`);
  assert.equal(gImp.vl_tot_est, '20000.00');
  assert.equal(gImp.vl_bc_est, '20000.00');
  assert.equal(gImp.vl_bc_men_est, '1666.67');
  assert.equal(gImp.vl_cred_pis, '28.00');
  assert.equal(gImp.vl_cred_cofins, '128.67');
  assert.equal(gImp.credito_escriturado, '1880.04');
  assert.equal(new DecimalHalfUp(gImp.credito_legal_apurado).toFixed(2), '1880.00');
  assert.equal(new DecimalHalfUp(gImp.aliq_pis).toFixed(4), '1.6800');
  assert.equal(new DecimalHalfUp(gImp.aliq_cofins).toFixed(4), '7.7200');
}

test('I2 Matriz 30 Produtos (15 casos x 2) E2E nos 3 formatos + F150 + Dossiê + Saneamento + Zero DeprecationWarning pg', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local deve estar ativo: ${health.erro || ''}`);

  const pgDeprecationWarnings = [];
  const onWarning = (w) => {
    const msg = `${w?.name || ''}: ${w?.message || ''}`;
    if (/Calling client\.query\(\) when the client is already executing/i.test(msg)) {
      pgDeprecationWarnings.push(msg);
    }
  };
  process.on('warning', onWarning);

  const fixture = JSON.parse(await fs.readFile(FIXTURE_PATH, 'utf8'));
  const gab = fixture.gabarito;
  const lotesCriados = [];
  const pyExe = resolverExecutavelPythonEstoque();
  const tmpXlsx = join(tmpdir(), `portela-i2-30-itens-${randomUUID().slice(0, 8)}.xlsx`);
  const tmpDossieZip = join(tmpdir(), `portela-i2-dossie-${randomUUID().slice(0, 8)}.zip`);
  const empresaId = `emp-i2-${randomUUID().slice(0, 8)}`;

  async function criarLoteTeste() {
    const resCriar = await postCriarLote(
      new Request('http://localhost/api/estoque-cbs/lotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresa_id: empresaId,
          ...fixture.lote,
        }),
      })
    );
    assert.equal(resCriar.status, 201);
    const id = (await resCriar.json()).lote.id;
    lotesCriados.push(id);
    return id;
  }

  try {
    // ────────────────────────────────────────────────────────────────────────
    // FORMATO A — CSV Canônico (;) + SPED Modo A + HTML + Dossiê ZIP + Saneamento
    // ────────────────────────────────────────────────────────────────────────
    const loteA = await criarLoteTeste();
    const csvA = gerarCsvCanonico(fixture.itens);
    const fdA = new FormData();
    fdA.append('planilha', new File([csvA], 'modelo_teste_aba7_estoque_cbs_30_itens.csv', { type: 'text/csv' }));
    const resIngA = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/ingerir`, { method: 'POST', body: fdA }),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resIngA.status, 200);
    const jsonIngA = await resIngA.json();
    assert.equal(jsonIngA.carga.itensSalvos, 30);
    assert.equal(jsonIngA.carga.detalhesImportacaoSalvos, 2);

    const resApurA = await postApurarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/apurar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resApurA.status, 200);
    const jsonApurA = await resApurA.json();
    validarApuracaoContraGabarito(jsonApurA, gab, 'Formato A (CSV Canônico)');

    // SPED Modo A (0 erros inclusive DESC_EST=2, 8 linhas F150, zero |1980|)
    const resSpedJson = await getSpedLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/sped?format=json`),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resSpedJson.status, 200);
    const spedJson = await resSpedJson.json();
    assert.equal(spedJson.sucesso, true);
    assert.equal(spedJson.resumoLinhas.totalF150, 8);
    assert.equal(/^\|1980\|/m.test(spedJson.txtConteudo), false, 'TXT nunca pode conter |1980|');
    assert.ok(spedJson.txtConteudo.includes('|1666,67|50|1,6800|28,00|50|7,7200|128,67|2|1.1.04.02.001|'));
    assert.equal(spedJson.espelho1980.vlCredCbsEstoque, '9280.20');

    // Relatório HTML (30 SKUs + R$ 9.280,00)
    const resRelHtml = await getRelatorioLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/relatorio`),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resRelHtml.status, 200);
    const html = await resRelHtml.text();
    for (const it of fixture.itens) {
      assert.ok(html.includes(it.id_item_sku), `Relatório HTML deve conter SKU ${it.id_item_sku}`);
    }
    assert.ok(html.includes('9.280,00'), 'Relatório HTML deve exibir crédito legal R$ 9.280,00');

    // Dossiê ZIP WORM contendo calculo_por_produto.xlsx com os 30 produtos
    const resPostDossie = await postDossieLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/dossie`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ responsavelTecnico: 'Auditor I2', crcResponsavel: 'PR-000000/O' }),
      }),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resPostDossie.status, 201);

    const resGetDossie = await getDossieLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/dossie`),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resGetDossie.status, 200);
    const zipBuf = Buffer.from(await resGetDossie.arrayBuffer());
    await fs.writeFile(tmpDossieZip, zipBuf);

    // Extrai e valida contagem dos 30 SKUs em calculo_por_produto.xlsx via Python
    const countPy = execFileSync(
      pyExe,
      [
        '-c',
        `import sys, zipfile
sys.path.insert(0, 'scripts')
import base64, estoque_cbs_worker as w
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
    nomes = [n for n in zf.namelist() if n.endswith('calculo_por_produto.xlsx')]
    assert len(nomes) == 1, zf.namelist()
    parsed = w._parse_xlsx_base64_como_strings(base64.b64encode(zf.read(nomes[0])).decode('ascii'))
    print(parsed['totalLinhas'])`,
        tmpDossieZip,
      ],
      { encoding: 'utf8' }
    ).trim();
    assert.equal(Number(countPy), 30, 'calculo_por_produto.xlsx dentro do ZIP deve conter 30 produtos');

    // Saneamento fino em PD-001 e PD-002 -> recálculo para R$ 10.205,00 (1/12 = R$ 850,42)
    const loteDbAntes = await (
      await getLoteById(new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}`), {
        params: Promise.resolve({ id: loteA }),
      })
    ).json();
    const itemPd1 = loteDbAntes.itens.find((i) => i.id_item_sku === 'PD-001');
    const itemPd2 = loteDbAntes.itens.find((i) => i.id_item_sku === 'PD-002');
    const parcPd1 = loteDbAntes.parcelas.find((p) => p.inventario_item_id === itemPd1.id);
    const parcPd2 = loteDbAntes.parcelas.find((p) => p.inventario_item_id === itemPd2.id);

    const resPatch1 = await patchParcela(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/parcelas/${parcPd1.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chave_doc: fixture.chavesRegularizacaoPosSaneamento['PD-001'],
          doc_fiscal_idoneo: true,
          justificativa: 'Regularização documental NF-e localizada para PD-001.',
          responsavel: 'Auditor Fiscal I2',
          reapurarAposSalvar: false,
        }),
      }),
      { params: Promise.resolve({ id: loteA, parcelaId: parcPd1.id }) }
    );
    assert.equal(resPatch1.status, 200);

    const resPatch2 = await patchParcela(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/parcelas/${parcPd2.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chave_doc: fixture.chavesRegularizacaoPosSaneamento['PD-002'],
          doc_fiscal_idoneo: true,
          justificativa: 'Correção do dígito verificador da chave NF-e PD-002.',
          responsavel: 'Auditor Fiscal I2',
          reapurarAposSalvar: true,
        }),
      }),
      { params: Promise.resolve({ id: loteA, parcelaId: parcPd2.id }) }
    );
    assert.equal(resPatch2.status, 200);
    const jsonPatch2 = await resPatch2.json();
    const apurPos = jsonPatch2.apuracao;
    assert.equal(
      new DecimalHalfUp(apurPos.resumo.credito_legal_total).toFixed(2),
      gab.posSaneamento.cbsLegalTotal
    );
    assert.equal(apurPos.resumo.credito_potencial_pendente, gab.posSaneamento.creditoPotencialPendente);
    const pendentesPos = apurPos.memorias.filter((m) => m.status_elegibilidade === 'PENDENTE_ANALISE');
    assert.equal(pendentesPos.length, 0);

    // ────────────────────────────────────────────────────────────────────────
    // FORMATO B — CSV Google Sheets PT-BR (vírgula, NBSP, %, VERDADEIRO/FALSO, DD/MM/YYYY)
    // ────────────────────────────────────────────────────────────────────────
    const loteB = await criarLoteTeste();
    const csvB = gerarCsvGoogleSheetsPtBr(fixture.itens);
    const fdDetB = new FormData();
    fdDetB.append('planilha', new File([csvB], 'sheets_ptbr_30.csv', { type: 'text/csv' }));
    const resDetB = await postDetectarTemplate(
      new Request('http://localhost/api/estoque-cbs/templates/detectar', { method: 'POST', body: fdDetB })
    );
    assert.equal(resDetB.status, 200);
    const detB = await resDetB.json();
    assert.equal(detB.mapeamentoSugerido['uf_origem_ref'], undefined);
    assert.equal(detB.mapeamentoSugerido['situacao_icms_st_ref'], undefined);

    const fdIngB = new FormData();
    fdIngB.append('planilha', new File([csvB], 'sheets_ptbr_30.csv', { type: 'text/csv' }));
    const resIngB = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteB}/ingerir`, { method: 'POST', body: fdIngB }),
      { params: Promise.resolve({ id: loteB }) }
    );
    assert.equal(resIngB.status, 200);

    const resApurB = await postApurarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteB}/apurar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: loteB }) }
    );
    assert.equal(resApurB.status, 200);
    validarApuracaoContraGabarito(await resApurB.json(), gab, 'Formato B (CSV Google Sheets PT-BR)');

    // ────────────────────────────────────────────────────────────────────────
    // FORMATO C — XLSX Multi-Aba Estilo Google Sheets (células esparsas + Resumo_Gabarito)
    // ────────────────────────────────────────────────────────────────────────
    const scriptXlsx = `
import json, sys, datetime, xlsxwriter
fix_path, out_path = sys.argv[1], sys.argv[2]
headers = json.loads(sys.argv[3])
fix = json.load(open(fix_path, encoding='utf-8'))

wb = xlsxwriter.Workbook(out_path)
fmt_moeda = wb.add_format({'num_format': 'R$ #,##0.00'})
fmt_pct = wb.add_format({'num_format': '0.00%'})
fmt_data = wb.add_format({'num_format': 'dd/mm/yyyy'})

ws1 = wb.add_worksheet('modelo_estoque_cbs_comercio')
ws1.write_row(0, 0, headers)
cols_moeda = {'custo_unitario_irpj','custo_total_irpj','valor_aduaneiro','pis_imp_efetivamente_pago','cofins_imp_paga_bruta','adicional_cofins_art8_p21_pago'}
cols_data = {'dt_emissao','dt_entrada','data_importacao'}
cols_num = {'quantidade','fator_conversao_unid','quantidade_importada','quantidade_saldo_elegivel','aliq_pis_imp','aliq_cofins_imp_cheia'}

for r_idx, it in enumerate(fix['itens'], start=1):
    for c_idx, h in enumerate(headers):
        val = it.get(h, '')
        if val == '' or val is None:
            continue # deixa célula esparsa vazia propositalmente
        if h == 'doc_fiscal_idoneo':
            ws1.write_boolean(r_idx, c_idx, bool(val))
        elif h == 'pct_elegivel_abertura':
            ws1.write_number(r_idx, c_idx, float(val), fmt_pct)
        elif h in cols_moeda:
            ws1.write_number(r_idx, c_idx, float(val), fmt_moeda)
        elif h in cols_data:
            dt = datetime.date.fromisoformat(str(val)[:10])
            serial = (dt - datetime.date(1899, 12, 30)).days
            ws1.write_number(r_idx, c_idx, serial, fmt_data)
        elif h == 'tipo_item_sped':
            ws1.write_number(r_idx, c_idx, int(str(val)))
        elif h == 'ncm':
            ws1.write_number(r_idx, c_idx, int(str(val)))
        elif h in cols_num:
            ws1.write_number(r_idx, c_idx, float(val))
        else:
            ws1.write_string(r_idx, c_idx, str(val))

ws2 = wb.add_worksheet('Resumo_Gabarito')
ws2.write_row(0, 0, ['Indicador', 'Valor'])
ws2.write_row(1, 0, ['CBS_LEGAL_TOTAL', 9280.00])
wb.close()
`;
    execFileSync(pyExe, ['-c', scriptXlsx, FIXTURE_PATH, tmpXlsx, JSON.stringify(HEADERS_CSV)]);
    const bufXlsx = await fs.readFile(tmpXlsx);

    const loteC = await criarLoteTeste();
    const fdDetC = new FormData();
    fdDetC.append(
      'planilha',
      new File([bufXlsx], 'sheets_multiaba_30.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    );
    const resDetC = await postDetectarTemplate(
      new Request('http://localhost/api/estoque-cbs/templates/detectar', { method: 'POST', body: fdDetC })
    );
    assert.equal(resDetC.status, 200);
    const detC = await resDetC.json();
    assert.equal(detC.abaSelecionada, 'modelo_estoque_cbs_comercio');
    assert.deepEqual(detC.abasDisponiveis, ['modelo_estoque_cbs_comercio', 'Resumo_Gabarito']);

    const fdIngC = new FormData();
    fdIngC.append(
      'planilha',
      new File([bufXlsx], 'sheets_multiaba_30.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    );
    const resIngC = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteC}/ingerir`, { method: 'POST', body: fdIngC }),
      { params: Promise.resolve({ id: loteC }) }
    );
    assert.equal(resIngC.status, 200);

    const resApurC = await postApurarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteC}/apurar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: loteC }) }
    );
    assert.equal(resApurC.status, 200);
    validarApuracaoContraGabarito(await resApurC.json(), gab, 'Formato C (XLSX Multi-Aba)');

    // Zero DeprecationWarnings do driver pg!
    assert.equal(
      pgDeprecationWarnings.length,
      0,
      `Não deve haver DeprecationWarning do pg: ${pgDeprecationWarnings.join(' | ')}`
    );
  } finally {
    process.off('warning', onWarning);
    await fs.rm(tmpXlsx, { force: true });
    await fs.rm(tmpDossieZip, { force: true });
    for (const id of lotesCriados) {
      try {
        const resDel = await deleteLoteById(
          new Request(`http://localhost/api/estoque-cbs/lotes/${id}`, { method: 'DELETE' }),
          { params: Promise.resolve({ id }) }
        );
        if (resDel.status !== 200 && resDel.status !== 404) {
          console.warn(`[I2 cleanup] Falha ao remover lote ${id}: HTTP ${resDel.status}`);
        }
      } catch (err) {
        console.warn(`[I2 cleanup] Exceção ao remover lote ${id}:`, err?.message || err);
      }
      await fs
        .rm(join(process.cwd(), 'data', 'dossies-estoque', fixture.lote.cnpj_matriz, id), {
          recursive: true,
          force: true,
        })
        .catch(() => {});
    }
    const cnpjDir = join(process.cwd(), 'data', 'dossies-estoque', fixture.lote.cnpj_matriz);
    const restantes = await fs.readdir(cnpjDir).catch(() => ['__nao_existe__']);
    if (restantes.length === 0) {
      await fs.rmdir(cnpjDir).catch(() => {});
    }
    await closeDbPoolForTests();
  }
});

test('I2 Governança: DEP-1 e ZERO referências a LLM em lib/fiscal/', async () => {
  const dirFiscal = join(process.cwd(), 'lib', 'fiscal');
  const entradas = await fs.readdir(dirFiscal, { withFileTypes: true });
  const arquivos = entradas
    .filter((e) => e.isFile() && e.name.endsWith('.ts'))
    .map((e) => join('lib', 'fiscal', e.name));
  const regexLlm = new RegExp('oll' + 'ama|@google/genai|GoogleGenAI|\\bgenerativelanguage\\b', 'i');
  for (const arq of arquivos) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(
      /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src),
      false,
      `${arq} viola DEP-1 ao importar node:*`
    );
    if (arq.includes('estoque') || arq.includes('efd-f150') || arq.includes('mapeador-colunas')) {
      assert.equal(regexLlm.test(src), false, `${arq} não pode referenciar LLM`);
    }
  }
});
