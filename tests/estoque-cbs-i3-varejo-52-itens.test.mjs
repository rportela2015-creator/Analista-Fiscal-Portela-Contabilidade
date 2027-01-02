import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';

import { DecimalHalfUp } from '../lib/math/decimal-fiscal.ts';
import { validarIntegridadeEstruturalEfdMerge } from '../lib/fiscal/exportador-efd-f150-merge.ts';
import { checkDatabaseHealth, closeDbPoolForTests } from '../lib/db/client.ts';
import { resolverExecutavelPythonEstoque } from '../lib/integracoes/estoque-cbs-python-runner.ts';

import { POST as postDetectarTemplate } from '../app/api/estoque-cbs/templates/detectar/route.ts';
import { POST as postCriarLote } from '../app/api/estoque-cbs/lotes/route.ts';
import { GET as getLoteById, DELETE as deleteLoteById } from '../app/api/estoque-cbs/lotes/[id]/route.ts';
import { POST as postIngerirLote } from '../app/api/estoque-cbs/lotes/[id]/ingerir/route.ts';
import { POST as postApurarLote } from '../app/api/estoque-cbs/lotes/[id]/apurar/route.ts';
import { GET as getSpedLote } from '../app/api/estoque-cbs/lotes/[id]/sped/route.ts';
import { POST as postSpedMerge } from '../app/api/estoque-cbs/lotes/[id]/sped-merge/route.ts';
import { GET as getRelatorioLote } from '../app/api/estoque-cbs/lotes/[id]/relatorio/route.ts';
import { POST as postDossieLote, GET as getDossieLote } from '../app/api/estoque-cbs/lotes/[id]/dossie/route.ts';
import { PATCH as patchParcela } from '../app/api/estoque-cbs/lotes/[id]/parcelas/[parcelaId]/route.ts';

const FIXTURE_PATH = join(process.cwd(), 'tests', 'fixtures', 'estoque-cbs-52-itens-varejo.json');

// 33 colunas canônicas (SEM aliq_pis_imp / aliq_cofins_imp_cheia para provar cálculo efetivo automático em DESC_EST=2)
const HEADERS_33 = [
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
  return `"${(n * 100).toFixed(2).replace('.', ',')}%"`;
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
  const linhas = [HEADERS_33.join(';')];
  for (const it of itens) {
    linhas.push(
      HEADERS_33.map((h) => (h === 'doc_fiscal_idoneo' ? (it[h] ? 'true' : 'false') : String(it[h] ?? ''))).join(';')
    );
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
  const headers = [...HEADERS_33, 'caso', 'uf_origem_ref', 'situacao_icms_st_ref'];
  const linhas = [headers.join(',')];
  for (const it of itens) {
    linhas.push(
      headers
        .map((h) => {
          const v = it[h];
          if (h === 'doc_fiscal_idoneo') return v ? 'VERDADEIRO' : 'FALSO';
          if (h === 'pct_elegivel_abertura') return fmtPctSheets(v);
          if (colsMoeda.has(h)) return fmtBrlSheets(v);
          if (colsData.has(h)) return fmtDataBr(v);
          return escCsv(v);
        })
        .join(',')
    );
  }
  return `${linhas.join('\r\n')}\r\n`;
}

function buildEfdBase012027(cnpj = '80815574000157') {
  const bloco0 = [
    `|0000|006|0|||01012027|31012027|VAREJO TESTE 52 ITENS|${cnpj}|PR|4106902||00|0|`,
    '|0001|0|',
    `|0100|CONTADOR TESTE|12345678909|PR000123O|${cnpj}|80010000|RUA XV|100||CENTRO|4130000000||email@teste.com|4106902|`,
    '|0110|3|1|1||',
    `|0140|MATRIZ|VAREJO TESTE 52 ITENS|${cnpj}|PR||4106902|||`,
  ];
  bloco0.push(`|0990|${bloco0.length + 1}|`);
  const blocoC = ['|C001|0|', `|C010|${cnpj}|2|`, '|C990|3|'];
  const blocoF = ['|F001|1|', '|F990|2|'];
  const blocoM = ['|M001|0|', '|M100|101|0|1000,00|1,65|0||16,50|0,00|0,00|0,00|16,50|0,00|16,50|', '|M990|3|'];
  const bloco1 = ['|1001|1|', '|1990|2|'];
  const body = [...bloco0, ...blocoC, ...blocoF, ...blocoM, ...bloco1];

  const contagem = new Map();
  const ordem = [];
  for (const l of body) {
    const r = l.slice(1, l.indexOf('|', 1));
    if (!contagem.has(r)) ordem.push(r);
    contagem.set(r, (contagem.get(r) ?? 0) + 1);
  }
  for (const rb of ['9001', '9900', '9990', '9999']) {
    if (!contagem.has(rb)) ordem.push(rb);
  }
  contagem.set('9001', 1);
  contagem.set('9900', ordem.length);
  contagem.set('9990', 1);
  contagem.set('9999', 1);

  const bloco9 = ['|9001|0|'];
  for (const r of ordem) bloco9.push(`|9900|${r}|${contagem.get(r)}|`);
  bloco9.push(`|9990|${bloco9.length + 2}|`);
  bloco9.push(`|9999|${body.length + bloco9.length + 1}|`);
  return `${[...body, ...bloco9].join('\r\n')}\r\n`;
}

function validarApuracaoContraGabarito52(jsonApur, gab, label) {
  assert.equal(jsonApur.memorias.length, 52, `${label}: 52 memórias esperadas`);
  assert.equal(jsonApur.agrupamentos_f150.length, gab.totalAgrupamentosF150, `${label}: total F150`);
  assert.equal(
    new DecimalHalfUp(jsonApur.resumo.credito_legal_total).toFixed(2),
    gab.cbsLegalTotal,
    `${label}: crédito legal`
  );
  assert.equal(jsonApur.resumo.credito_escriturado_total, gab.espelho1980.vl_cred_cbs_estoque, `${label}: escriturado`);
  assert.equal(jsonApur.resumo.diferenca_arredondamento, gab.diferencaArredondamento, `${label}: diff arred`);
  assert.equal(jsonApur.resumo.credito_potencial_pendente, gab.creditoPotencialPendente, `${label}: potencial`);
  assert.deepEqual(jsonApur.espelho_1980, gab.espelho1980, `${label}: espelho 1980`);

  const cont = { ELEGIVEL: 0, ELEGIVEL_PARCIAL: 0, INELEGIVEL: 0, PENDENTE_ANALISE: 0 };
  for (const m of jsonApur.memorias) cont[m.status_elegibilidade]++;
  assert.deepEqual(cont, gab.contagens, `${label}: contagens 4 status`);

  const gImp = jsonApur.agrupamentos_f150.find((a) => a.desc_est === '2');
  assert.ok(gImp, `${label}: grupo DESC_EST=2 obrigatório`);
  assert.equal(gImp.vl_tot_est, '32000.00');
  assert.equal(gImp.vl_bc_est, '32000.00');
  assert.equal(gImp.vl_bc_men_est, '2666.67');
  assert.equal(new DecimalHalfUp(gImp.aliq_pis).toFixed(4), '1.6800');
  assert.equal(gImp.vl_cred_pis, '44.80');
  assert.equal(new DecimalHalfUp(gImp.aliq_cofins).toFixed(4), '7.7200');
  assert.equal(gImp.vl_cred_cofins, '205.87');
  assert.equal(new DecimalHalfUp(gImp.credito_legal_apurado).toFixed(2), '3008.00');
  assert.equal(gImp.credito_escriturado, '3008.04');
}

test('I3 Matriz 52 Produtos de Varejo E2E nos 3 formatos + apurarAposIngerir + SPED Modo A/B + Dossiê + Saneamento 1.221,00', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local obrigatório: ${health.erro || ''}`);

  const pgDeprecationWarnings = [];
  const onWarning = (w) => {
    const msg = `${w?.name || ''}: ${w?.message || ''}`;
    if (/Calling client\.query\(\) when the client is already executing/i.test(msg)) {
      pgDeprecationWarnings.push(msg);
    }
  };
  process.on('warning', onWarning);

  const fixture = JSON.parse(await fs.readFile(FIXTURE_PATH, 'utf8'));
  const gabVig = fixture.gabaritoLegislacaoVigente;
  const gabF159 = fixture.gabaritoComF159BebidasFrias;
  const lotesCriados = [];
  const pyExe = resolverExecutavelPythonEstoque();
  const tmpXlsx = join(tmpdir(), `portela-i3-52-varejo-${randomUUID().slice(0, 8)}.xlsx`);
  const tmpDossieZip = join(tmpdir(), `portela-i3-dossie-${randomUUID().slice(0, 8)}.zip`);
  const empresaId = `emp-i3-${randomUUID().slice(0, 8)}`;

  async function criarLoteTeste() {
    const resCriar = await postCriarLote(
      new Request('http://localhost/api/estoque-cbs/lotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ empresa_id: empresaId, ...fixture.lote }),
      })
    );
    assert.equal(resCriar.status, 201);
    const id = (await resCriar.json()).lote.id;
    lotesCriados.push(id);
    return id;
  }

  try {
    // ── FORMATO A: CSV canônico (;) + apurarAposIngerir=true + SPED A/B + HTML + Dossiê ZIP + Saneamento ──
    const loteA = await criarLoteTeste();
    const fdA = new FormData();
    fdA.append('planilha', new File([gerarCsvCanonico(fixture.itens)], 'varejo_52.csv', { type: 'text/csv' }));
    fdA.append('apurarAposIngerir', 'true');
    const resIngA = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/ingerir`, { method: 'POST', body: fdA }),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resIngA.status, 200);
    const jsonIngA = await resIngA.json();
    assert.equal(jsonIngA.carga.itensSalvos, 52);
    assert.equal(jsonIngA.carga.detalhesImportacaoSalvos, 3);
    assert.equal(jsonIngA.apuracaoAutomaticaExecutada, true);
    assert.equal(jsonIngA.loteCompleto.lote.status_lote, 'APURADO');
    validarApuracaoContraGabarito52(jsonIngA.resultadoApuracao, gabVig, 'Formato A (CSV canônico + auto-apuração)');

    // GET /sped Modo A
    const resSpedA = await getSpedLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/sped?format=json`),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resSpedA.status, 200);
    const spedA = await resSpedA.json();
    assert.equal(spedA.sucesso, true);
    assert.equal(spedA.resumoLinhas.totalF150, gabVig.totalAgrupamentosF150);
    assert.equal(/^\|1980\|/m.test(spedA.txtConteudo), false);
    assert.ok(spedA.txtConteudo.includes('|32000,00|0,00|32000,00|2666,67|50|1,6800|44,80|50|7,7200|205,87|2|1.1.04.02.001|'));
    assert.equal(spedA.espelho1980.vlCredCbsEstoque, gabVig.espelho1980.vl_cred_cbs_estoque);

    // POST /sped-merge Modo B
    const resMerge = await postSpedMerge(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteA}/sped-merge?format=json`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ efdBaseTexto: buildEfdBase012027(), format: 'json' }),
      }),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resMerge.status, 200);
    const mergeJson = await resMerge.json();
    assert.equal(mergeJson.sucesso, true);
    assert.equal(mergeJson.resumoMerge.blocoMLimpo, true);
    assert.equal(mergeJson.resumoMerge.registro1980OmitidoNoTxt, true);
    const checkMerge = validarIntegridadeEstruturalEfdMerge(mergeJson.txtConteudo);
    assert.equal(checkMerge.ok, true, checkMerge.erros.join(' | '));
    assert.equal(checkMerge.contadores9900ConferidosOk, true);

    // GET /relatorio HTML contendo todos os 52 SKUs
    const resHtml = await getRelatorioLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/relatorio`),
      { params: Promise.resolve({ id: loteA }) }
    );
    assert.equal(resHtml.status, 200);
    const html = await resHtml.text();
    for (const it of fixture.itens) {
      assert.ok(html.includes(it.id_item_sku), `HTML deve conter SKU ${it.id_item_sku}`);
    }
    assert.ok(html.includes('CTN Art. 150'));

    // POST/GET /dossie ZIP WORM com calculo_por_produto.xlsx de 52 SKUs
    const resPostDossie = await postDossieLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}/dossie`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ responsavelTecnico: 'Auditor I3', crcResponsavel: 'PR-000000/O' }),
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
    assert.equal(zipBuf[0], 0x50);
    assert.equal(zipBuf[1], 0x4b);
    await fs.writeFile(tmpDossieZip, zipBuf);
    const countPy = execFileSync(
      pyExe,
      [
        '-c',
        `import sys, zipfile, base64
sys.path.insert(0, 'scripts')
import estoque_cbs_worker as w
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
    nomes = [n for n in zf.namelist() if n.endswith('calculo_por_produto.xlsx')]
    assert len(nomes) == 1, zf.namelist()
    parsed = w._parse_xlsx_base64_como_strings(base64.b64encode(zf.read(nomes[0])).decode('ascii'))
    print(parsed['totalLinhas'])`,
        tmpDossieZip,
      ],
      { encoding: 'utf8' }
    ).trim();
    assert.equal(Number(countPy), 52, 'calculo_por_produto.xlsx deve conter 52 produtos');

    // Saneamento fino nos 2 pendentes da norma vigente (TN-004 + EL-003 -> +R$ 925,00)
    const loteADb = await (
      await getLoteById(new Request(`http://localhost/api/estoque-cbs/lotes/${loteA}`), {
        params: Promise.resolve({ id: loteA }),
      })
    ).json();
    const sanear = async (loteId, loteData, sku, reapurar) => {
      const it = loteData.itens.find((i) => i.id_item_sku === sku);
      const parc = loteData.parcelas.find((p) => p.inventario_item_id === it.id);
      const resP = await patchParcela(
        new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/parcelas/${parc.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chave_doc: fixture.chavesRegularizacaoPosSaneamento[sku],
            doc_fiscal_idoneo: true,
            justificativa: `Regularização documental NF-e para ${sku}.`,
            responsavel: 'Auditor Fiscal I3',
            reapurarAposSalvar: reapurar,
          }),
        }),
        { params: Promise.resolve({ id: loteId, parcelaId: parc.id }) }
      );
      assert.equal(resP.status, 200);
      return await resP.json();
    };
    await sanear(loteA, loteADb, 'TN-004', false);
    const posVig = await sanear(loteA, loteADb, 'EL-003', true);
    assert.equal(new DecimalHalfUp(posVig.apuracao.resumo.credito_legal_total).toFixed(2), gabVig.posSaneamento.cbsLegalTotal);
    assert.equal(posVig.apuracao.resumo.credito_potencial_pendente, '0.00');
    assert.equal(posVig.apuracao.memorias.filter((m) => m.status_elegibilidade === 'PENDENTE_ANALISE').length, 0);

    // ── Sub-lote com F159 transitado em julgado para Bebidas Frias + saneamento dos 3 pendentes (+R$ 1.221,00) ──
    const loteF = await criarLoteTeste();
    const fdF = new FormData();
    fdF.append('planilha', new File([gerarCsvCanonico(fixture.itens)], 'varejo_52_f159.csv', { type: 'text/csv' }));
    fdF.append('processosJson', JSON.stringify([fixture.processoF159BebidasFrias]));
    fdF.append('apurarAposIngerir', 'true');
    const resIngF = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteF}/ingerir`, { method: 'POST', body: fdF }),
      { params: Promise.resolve({ id: loteF }) }
    );
    assert.equal(resIngF.status, 200);
    const jsonIngF = await resIngF.json();
    validarApuracaoContraGabarito52(jsonIngF.resultadoApuracao, gabF159, 'Sub-lote F159 Bebidas Frias');

    const loteFDb = await (
      await getLoteById(new Request(`http://localhost/api/estoque-cbs/lotes/${loteF}`), {
        params: Promise.resolve({ id: loteF }),
      })
    ).json();
    await sanear(loteF, loteFDb, 'TN-004', false);
    await sanear(loteF, loteFDb, 'EL-003', false);
    const posF159 = await sanear(loteF, loteFDb, 'BB-004', true);
    assert.equal(new DecimalHalfUp(posF159.apuracao.resumo.credito_legal_total).toFixed(2), gabF159.posSaneamento.cbsLegalTotal);
    const acrescimo = new DecimalHalfUp(posF159.apuracao.resumo.credito_legal_total).minus(
      new DecimalHalfUp(jsonIngF.resultadoApuracao.resumo.credito_legal_total)
    );
    assert.equal(acrescimo.toFixed(2), '1221.00');
    assert.equal(posF159.apuracao.resumo.credito_potencial_pendente, '0.00');
    assert.equal(posF159.apuracao.memorias.filter((m) => m.status_elegibilidade === 'PENDENTE_ANALISE').length, 0);

    // ── FORMATO B: CSV Google Sheets PT-BR (vírgula, NBSP, %, VERDADEIRO/FALSO, DD/MM/YYYY) ──
    const loteB = await criarLoteTeste();
    const csvB = gerarCsvGoogleSheetsPtBr(fixture.itens);
    const fdDetB = new FormData();
    fdDetB.append('planilha', new File([csvB], 'sheets_ptbr_52.csv', { type: 'text/csv' }));
    const resDetB = await postDetectarTemplate(
      new Request('http://localhost/api/estoque-cbs/templates/detectar', { method: 'POST', body: fdDetB })
    );
    assert.equal(resDetB.status, 200);
    const detB = await resDetB.json();
    assert.equal(detB.mapeamentoSugerido['caso'], undefined);
    assert.equal(detB.mapeamentoSugerido['uf_origem_ref'], undefined);
    assert.equal(detB.mapeamentoSugerido['situacao_icms_st_ref'], undefined);

    const fdIngB = new FormData();
    fdIngB.append('planilha', new File([csvB], 'sheets_ptbr_52.csv', { type: 'text/csv' }));
    fdIngB.append('apurarAposIngerir', 'true');
    const resIngB = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteB}/ingerir`, { method: 'POST', body: fdIngB }),
      { params: Promise.resolve({ id: loteB }) }
    );
    assert.equal(resIngB.status, 200);
    const jsonIngB = await resIngB.json();
    assert.equal(jsonIngB.sucesso, true);
    assert.equal(jsonIngB.apuracaoAutomaticaExecutada, true);
    validarApuracaoContraGabarito52(jsonIngB.resultadoApuracao, gabVig, 'Formato B (CSV Google Sheets PT-BR)');

    // ── FORMATO C: XLSX Multi-Aba Estilo Google Sheets (33 colunas, t="b", serial sem/com estilo, NCM 7 díg.) ──
    const scriptXlsx = `
import json, sys, datetime, xlsxwriter
fix_path, out_path = sys.argv[1], sys.argv[2]
headers = json.loads(sys.argv[3])
fix = json.load(open(fix_path, encoding='utf-8'))

wb = xlsxwriter.Workbook(out_path)
fmt_moeda = wb.add_format({'num_format': 'R$ #,##0.00'})
fmt_pct = wb.add_format({'num_format': '0.00%'})
fmt_data = wb.add_format({'num_format': 'dd/mm/yyyy'})

ws1 = wb.add_worksheet('Estoque_Varejo_52')
ws1.write_row(0, 0, headers)
cols_moeda = {'custo_unitario_irpj','custo_total_irpj','valor_aduaneiro','pis_imp_efetivamente_pago','cofins_imp_paga_bruta','adicional_cofins_art8_p21_pago'}
cols_data = {'dt_emissao','dt_entrada','data_importacao'}
cols_num = {'quantidade','fator_conversao_unid','quantidade_importada','quantidade_saldo_elegivel'}

for r_idx, it in enumerate(fix['itens'], start=1):
    for c_idx, h in enumerate(headers):
        val = it.get(h, '')
        if val == '' or val is None:
            continue
        if h == 'doc_fiscal_idoneo':
            ws1.write_boolean(r_idx, c_idx, bool(val))
        elif h == 'pct_elegivel_abertura':
            ws1.write_number(r_idx, c_idx, float(val), fmt_pct)
        elif h in cols_moeda:
            ws1.write_number(r_idx, c_idx, float(val), fmt_moeda)
        elif h in cols_data:
            dt = datetime.date.fromisoformat(str(val)[:10])
            serial = (dt - datetime.date(1899, 12, 30)).days
            # IM-001 usa serial puro sem estilo de data para testar inferencia por cabecalho data_importacao
            if h == 'data_importacao' and it['id_item_sku'] == 'IM-001':
                ws1.write_number(r_idx, c_idx, float(serial))
            else:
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
ws2.write_row(1, 0, ['TOTAL_IRPJ', 278500.00])
wb.close()
`;
    execFileSync(pyExe, ['-c', scriptXlsx, FIXTURE_PATH, tmpXlsx, JSON.stringify(HEADERS_33)]);
    const bufXlsx = await fs.readFile(tmpXlsx);

    const loteC = await criarLoteTeste();
    const fdDetC = new FormData();
    fdDetC.append(
      'planilha',
      new File([bufXlsx], 'sheets_multiaba_52.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    );
    const resDetC = await postDetectarTemplate(
      new Request('http://localhost/api/estoque-cbs/templates/detectar', { method: 'POST', body: fdDetC })
    );
    assert.equal(resDetC.status, 200);
    const detC = await resDetC.json();
    assert.equal(detC.abaSelecionada, 'Estoque_Varejo_52');
    assert.deepEqual(detC.abasDisponiveis, ['Estoque_Varejo_52', 'Resumo_Gabarito']);

    const fdIngC = new FormData();
    fdIngC.append(
      'planilha',
      new File([bufXlsx], 'sheets_multiaba_52.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    );
    fdIngC.append('apurarAposIngerir', 'true');
    const resIngC = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteC}/ingerir`, { method: 'POST', body: fdIngC }),
      { params: Promise.resolve({ id: loteC }) }
    );
    assert.equal(resIngC.status, 200);
    const jsonIngC = await resIngC.json();
    assert.equal(jsonIngC.apuracaoAutomaticaExecutada, true);
    validarApuracaoContraGabarito52(jsonIngC.resultadoApuracao, gabVig, 'Formato C (XLSX 33 col. multi-aba)');

    // Zero DeprecationWarnings do driver pg
    assert.equal(
      pgDeprecationWarnings.length,
      0,
      `Zero DeprecationWarning esperado do pg: ${pgDeprecationWarnings.join(' | ')}`
    );
  } finally {
    process.off('warning', onWarning);
    await fs.rm(tmpXlsx, { force: true });
    await fs.rm(tmpDossieZip, { force: true });
    for (const id of lotesCriados) {
      await deleteLoteById(
        new Request(`http://localhost/api/estoque-cbs/lotes/${id}`, { method: 'DELETE' }),
        { params: Promise.resolve({ id }) }
      ).catch(() => {});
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

test('I3 Governança: DEP-1, CreditoEstoqueCbs < 250 linhas e ZERO referências a LLM', async () => {
  const orqSrc = await fs.readFile('components/CreditoEstoqueCbs.tsx', 'utf8');
  assert.ok(orqSrc.split('\n').length < 250, 'CreditoEstoqueCbs.tsx deve permanecer < 250 linhas');

  const regexLlm = new RegExp('oll' + 'ama|@google/genai|GoogleGenAI|\\bgenerativelanguage\\b', 'i');
  for (const arq of [
    'lib/fiscal/estoque-cbs-normas.ts',
    'lib/fiscal/exportador-efd-f150.ts',
    'lib/fiscal/exportador-efd-f150-merge.ts',
    'lib/fiscal/mapeador-colunas-erp.ts',
  ]) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(
      /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src),
      false,
      `${arq} viola DEP-1 ao importar node:*`
    );
    assert.equal(regexLlm.test(src), false, `${arq} não pode referenciar LLM`);
  }
});
