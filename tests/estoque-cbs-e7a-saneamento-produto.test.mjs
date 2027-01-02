import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';

import { getMapaD8 } from '../lib/ai/ncm-server.ts';
import { checkDatabaseHealth, closeDbPoolForTests } from '../lib/db/client.ts';
import { excluirLoteEstoqueCbs } from '../lib/db/estoque-cbs-repository.ts';
import { DecimalHalfUp } from '../lib/math/decimal-fiscal.ts';
import { resolverExecutavelPythonEstoque } from '../lib/integracoes/estoque-cbs-python-runner.ts';

import { POST as postCriarLote } from '../app/api/estoque-cbs/lotes/route.ts';
import {
  DELETE as deleteLoteById,
  GET as getLoteById,
  PATCH as patchCabecalhoLote,
} from '../app/api/estoque-cbs/lotes/[id]/route.ts';
import { POST as postIngerirLote } from '../app/api/estoque-cbs/lotes/[id]/ingerir/route.ts';
import { POST as postApurarLote } from '../app/api/estoque-cbs/lotes/[id]/apurar/route.ts';
import { PATCH as patchParcelaFina } from '../app/api/estoque-cbs/lotes/[id]/parcelas/[parcelaId]/route.ts';
import { POST as postSaneamentoLote } from '../app/api/estoque-cbs/lotes/[id]/parcelas/saneamento-lote/route.ts';
import { GET as getRelatorioLote } from '../app/api/estoque-cbs/lotes/[id]/relatorio/route.ts';
import { POST as postAprovarLote } from '../app/api/estoque-cbs/lotes/[id]/aprovar/route.ts';
import {
  GET as getBaixarDossie,
  POST as postGerarDossie,
} from '../app/api/estoque-cbs/lotes/[id]/dossie/route.ts';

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

function criarMassa30ItensPrV1Csv() {
  const chaveValida = (seq) =>
    gerarChaveNfeMod11(`41261080815574000157550010000${String(seq).padStart(5, '0')}1000001`);
  const chaveDvInvalida = (seq) => {
    const v = chaveValida(seq);
    return `${v.slice(0, 43)}${(Number(v[43]) + 3) % 10}`;
  };

  const ncms = [
    '25232910', // MAT-001
    '72142000', // MAT-002
    '25059000', // MAT-003 (PF)
    '68101100', // MAT-004
    '39172300', // MAT-005
    '68118200', // MAT-006 (ST 68118200 fora Art. 605 II)
    '69072100', // MAT-007 (Parcial 70%)
    '32091010', // MAT-008
    '85365090', // MAT-009
    '85444900', // MAT-010
    '73181500', // MAT-011
    '84818019', // MAT-012
    '39229000', // MAT-013
    '70052900', // MAT-014
    '44071100', // MAT-015
    '35061090', // MAT-016
    '25171000', // MAT-017
    '69041000', // MAT-018
    '72131000', // MAT-019
    '73089010', // MAT-020
    '83014000', // MAT-021
    '83024100', // MAT-022
    '85362000', // MAT-023
    '39251000', // MAT-024
    '39174090', // MAT-025
    '73241000', // MAT-026
    '69101000', // MAT-027
    '82055900', // MAT-028 (Usado)
    '38245000', // MAT-029 (Alíquota Zero)
    '68052000', // MAT-030 (Tipo 07 Uso e Consumo)
  ];

  // Soma exata: 24 elegíveis = 238.126,00; MAT-007 parcial 70% = 11.880,00 (elegível 8.316,00);
  // 5 inelegíveis = 25.160,00 => Total = 275.166,00 | Base Elegível = 246.442,00
  const especificacoes = [
    { sku: 'MAT-001', desc: 'Cimento CP II 50kg', total: '40000.00', dvBad: true },
    { sku: 'MAT-002', desc: 'Vergalhao CA-50 10mm', total: '30000.00', dvBad: true },
    { sku: 'MAT-003', desc: 'Areia Media Fornecedor PF', total: '5000.00', forn: 'PF', cnpjForn: '52998224725' },
    { sku: 'MAT-004', desc: 'Bloco Concreto Estrutural', total: '15000.00', dvBad: true },
    { sku: 'MAT-005', desc: 'Tubo PVC Soldavel 50mm', total: '18000.00', dvBad: true },
    { sku: 'MAT-006', desc: 'Telha Fibrocimento ST Incompativel', total: '3100.00', regime: 'ST_MONOFASICO' },
    { sku: 'MAT-007', desc: 'Porcelanato Retificado Rateio 70%', total: '11880.00', regime: 'MISTO_RATEIO', pct: '0.70' },
  ];

  for (let i = 8; i <= 26; i++) {
    especificacoes.push({
      sku: `MAT-${String(i).padStart(3, '0')}`,
      desc: `Material Construcao Elegivel ${i}`,
      total: '6500.00',
      dvBad: i <= 12,
    });
  }
  especificacoes.push({ sku: 'MAT-027', desc: 'Vaso Sanitario Louca Branca', total: '11626.00' });
  especificacoes.push({ sku: 'MAT-028', desc: 'Andaime Metalico Usado', total: '6000.00', cond: 'USADO' });
  especificacoes.push({ sku: 'MAT-029', desc: 'Argamassa Desonerada Aliq Zero', total: '7000.00', regime: 'ALIQUOTA_ZERO' });
  especificacoes.push({ sku: 'MAT-030', desc: 'Lixa Uso e Consumo Interno', total: '4060.00', tipo: '07' });

  const header = [
    'cnpj_estabelecimento',
    'cod_deposito',
    'id_item_sku',
    'descricao_item',
    'ncm',
    'tipo_item_sped',
    'propriedade_terceiros',
    'condicao_estado_bem',
    'unidade_medida',
    'quantidade',
    'custo_unitario_irpj',
    'custo_total_irpj',
    'cod_cta_contabil',
    'origem_aquisicao',
    'tipo_fornecedor',
    'cnpj_cpf_fornecedor',
    'chave_nfe_ou_di',
    'doc_fiscal_idoneo',
    'regime_entrada_pis_cofins',
    'percentual_vedacao_parcial',
    'cst_pis_aplicavel',
    'cst_cofins_aplicavel',
  ].join(';');

  const linhas = especificacoes.map((item, idx) => {
    const qtd = 100;
    const tot = item.total;
    const unit = (Number(tot) / qtd).toFixed(2);
    const chave = item.dvBad ? chaveDvInvalida(idx + 1) : chaveValida(idx + 1);
    return [
      '80815574000157',
      'MATRIZ-PR',
      item.sku,
      item.desc,
      ncms[idx],
      item.tipo ?? '00',
      'false',
      item.cond ?? 'NOVO',
      'UN',
      String(qtd),
      unit,
      tot,
      '1.1.04.01.001',
      'INTERNO',
      item.forn ?? 'PJ_REGIME_NORMAL',
      item.cnpjForn ?? '11222333000181',
      chave,
      'SIM',
      item.regime ?? 'CUMULATIVO',
      item.pct ?? '1',
      '50',
      '50',
    ].join(';');
  });

  return `\uFEFF${header}\r\n${linhas.join('\r\n')}\r\n`;
}

test('EST-E7A-1 Fluxo E2E PostgreSQL Massa Real 30 Itens PR (v1->v2, conflito regime, DV Mod-11, saneamento fino/lote, HTML/ZIP por produto e 409)', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local obrigatório: ${health.erro || ''}`);

  const mapaNcm = new Set(getMapaD8().keys());
  assert.equal(mapaNcm.has('68118200'), true);

  let loteId = null;
  const cnpjTeste = '80815574000157';

  try {
    // 1. Cria lote inicialmente com COD_INC_TRIB = 1 para disparar alerta preventivo de conflito
    const resCriar = await postCriarLote(
      new Request('http://localhost/api/estoque-cbs/lotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresa_id: `emp-e7a-${randomUUID().slice(0, 8)}`,
          cnpj_matriz: cnpjTeste,
          pa_competencia: '022027',
          tipo_escrit: '0',
          regime_cbs_2027: 'REGULAR',
          regime_irpj_2026: 'LUCRO_PRESUMIDO',
          cod_inc_trib_2026: 1,
          metodo_custeio: 'PEPS',
          possui_custos_integrados: true,
          dt_inventario: '2026-12-31',
          dt_transmissao_prevista: '2027-03-15',
        }),
      })
    );
    assert.equal(resCriar.status, 201);
    const dataCriar = await resCriar.json();
    loteId = dataCriar.lote.id;

    // 1B. Garante rejeição limpa HTTP 400 para JSON malformado na ingestão
    const res400Json = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/ingerir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{invalid-json',
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(res400Json.status, 400);

    // 2. Ingestão v1->v2 dos 30 itens PR
    const csvV1 = criarMassa30ItensPrV1Csv();
    const resIng = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/ingerir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csvText: csvV1 }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resIng.status, 200);
    const dataIng = await resIng.json();
    assert.equal(dataIng.carga.itensSalvos, 30);
    assert.equal(dataIng.carga.parcelasSalvas, 30);
    assert.equal(dataIng.quarentena.length, 0, 'Chaves DV inválidas NUNCA devem ser descartadas da quarentena');
    assert.ok(dataIng.alertasIngestao.some((a) => a.codigo === 'CHAVE_NFE_DV_INVALIDO'));
    assert.equal(dataIng.conflitoRegimeCumulativo.detectado, true);

    // 3. GET lote sinaliza conflito e 30 produtos consolidados
    const resGet1 = await getLoteById(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}`),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resGet1.status, 200);
    const dataGet1 = await resGet1.json();
    assert.equal(dataGet1.conflitoRegimeCumulativo.detectado, true);
    assert.equal(dataGet1.resumoPorProduto.length, 30);

    // Verifica preservação v1->v2 em MAT-007 e MAT-008
    const prodMat007 = dataGet1.resumoPorProduto.find((p) => p.sku === 'MAT-007');
    const parcMat007 = dataGet1.parcelas.find((p) => p.inventario_item_id === prodMat007.inventario_item_id);
    assert.equal(parcMat007.pct_elegivel_abertura.startsWith('0.7'), true);
    assert.equal(parcMat007.cst_pis, '50');
    assert.equal(parcMat007.origem_aquisicao, 'NACIONAL');

    // 4. Corrige COD_INC_TRIB = 2 e reapura via PATCH /lotes/[id]
    const resPatchLote = await patchCabecalhoLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          cod_inc_trib_2026: 2,
          justificativa: 'Correção de COD_INC_TRIB 2026 para Cumulativo (Presumido 2026).',
          responsavel: 'Contador Portela CRC-PR',
          reapurarAposSalvar: true,
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resPatchLote.status, 200);
    const dataPatchLote = await resPatchLote.json();
    assert.equal(dataPatchLote.conflitoRegimeCumulativo.detectado, false);

    // Confirma que chaves DV inválidas ficaram em PENDENTE_CHAVE_DV_INVALIDO após a apuração
    const prodMat002Antes = dataPatchLote.resumoPorProduto.find((p) => p.sku === 'MAT-002');
    assert.equal(prodMat002Antes.status_consolidado, 'PENDENTE_ANALISE');
    assert.ok(prodMat002Antes.motivos.includes('PENDENTE_CHAVE_DV_INVALIDO'));

    // 5. Rejeita saneamento fino sem justificativa mínima (400)
    const parcMat002Id = prodMat002Antes.parcelaIds[0];
    const resBadJust = await patchParcelaFina(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/parcelas/${parcMat002Id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          confirmar_chave_alternativa: true,
          justificativa: 'curta',
          responsavel: 'Contador',
        }),
      }),
      { params: Promise.resolve({ id: loteId, parcelaId: parcMat002Id }) }
    );
    assert.equal(resBadJust.status, 400);

    // 6. Saneamento em lote nos itens DV inválidos (exceto MAT-002, que vai no saneamento fino individual)
    const idsChaveDvExceto002 = dataPatchLote.parcelas
      .filter((p) => p.metadata_json?.chave_dv_invalido === true && p.id !== parcMat002Id)
      .map((p) => p.id);
    assert.ok(idsChaveDvExceto002.length >= 7);

    const resSanLote = await postSaneamentoLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/parcelas/saneamento-lote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelaIds: idsChaveDvExceto002,
          alteracoes: { confirmar_chave_alternativa: true, doc_fiscal_idoneo: true },
          justificativa: 'Chaves de simulação ERP validadas com DANFEs em arquivo.',
          responsavel: 'Contador Portela CRC-PR',
          reapurarAposSalvar: false,
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resSanLote.status, 200);

    // 7. Saneamento fino individual em MAT-002 + recálculo completo
    const resSanFino = await patchParcelaFina(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/parcelas/${parcMat002Id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          confirmar_chave_alternativa: true,
          doc_fiscal_idoneo: true,
          justificativa: 'DANFE física conferida no lote PR (chave alternativa autorizada).',
          responsavel: 'Contador Portela CRC-PR',
          reapurarAposSalvar: true,
        }),
      }),
      { params: Promise.resolve({ id: loteId, parcelaId: parcMat002Id }) }
    );
    assert.equal(resSanFino.status, 200);
    const dataFinal = await resSanFino.json();

    // 8. Conferência numérica EXATA da massa de 30 itens PR (0 centavos)
    assert.equal(dataFinal.resumoPorProduto.length, 30);
    assert.equal(dataFinal.apuracao.resumo.credito_potencial_pendente, '0.00');
    assert.equal(dataFinal.apuracao.agrupamentos_f150.length, 2); // desc_est 1 e 3

    let somaTotProd = 0;
    let somaBcProd = 0;
    let somaExclProd = 0;
    for (const prod of dataFinal.resumoPorProduto) {
      somaTotProd += Number(prod.v_tot);
      somaBcProd += Number(prod.v_elegivel);
      somaExclProd += Number(prod.est_imp);
    }
    assert.equal(somaTotProd.toFixed(2), '275166.00');
    assert.equal(somaBcProd.toFixed(2), '246442.00');
    assert.equal(somaExclProd.toFixed(2), '28724.00');
    assert.equal(Number(dataFinal.apuracao.totais_por_unidade.BRL.v_tot).toFixed(2), '275166.00');
    assert.equal(Number(dataFinal.apuracao.totais_por_unidade.BRL.v_elegivel).toFixed(2), '246442.00');
    assert.equal(Number(dataFinal.apuracao.totais_por_unidade.BRL.est_imp).toFixed(2), '28724.00');

    let somaBcF150 = 0;
    for (const grp of dataFinal.apuracao.agrupamentos_f150) {
      somaBcF150 += Number(grp.vl_bc_est);
    }
    assert.equal(somaBcF150.toFixed(2), '246442.00');

    // CBS Total Legal: 246442.00 * 9.25% = 22795.885 -> ROUND_HALF_UP = 22795.89 (1/12 legal = 1899.66)
    assert.equal(dataFinal.apuracao.resumo.credito_legal_total, '22795.885');
    assert.equal(
      new DecimalHalfUp(dataFinal.apuracao.resumo.credito_legal_total)
        .toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP)
        .toFixed(2),
      '22795.89'
    );
    assert.equal(
      new DecimalHalfUp(dataFinal.apuracao.resumo.credito_legal_total)
        .div(12)
        .toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP)
        .toFixed(2),
      '1899.66'
    );
    // Espelho 1980 (soma dos 2 grupos F150: DESC_EST 1 [327.42+1508.13] + DESC_EST 3 [11.43+52.67]):
    // vl_pis = 338.85, vl_cofins = 1560.80 => vl_cred_cbs = 1899.65 (12x = 22795.80; diff = 0.09)
    assert.equal(dataFinal.apuracao.espelho_1980.vl_pis, '338.85');
    assert.equal(dataFinal.apuracao.espelho_1980.vl_cofins, '1560.80');
    assert.equal(dataFinal.apuracao.espelho_1980.vl_cred_cbs, '1899.65');
    assert.equal(dataFinal.apuracao.espelho_1980.vl_cred_cbs_estoque, '22795.80');
    assert.equal(dataFinal.apuracao.resumo.diferenca_arredondamento, '0.09');

    const prod006 = dataFinal.resumoPorProduto.find((p) => p.sku === 'MAT-006');
    assert.equal(prod006.status_consolidado, 'INELEGIVEL');
    assert.ok(prod006.motivos.includes('GLOSA_ST_MONOFASICO_FORA_ART605_II'));
    assert.equal(prodMat002Antes.sku, 'MAT-002');
    const prod002 = dataFinal.resumoPorProduto.find((p) => p.sku === 'MAT-002');
    assert.equal(prod002.status_consolidado, 'ELEGIVEL');
    assert.equal(prod002.possui_override, true);
    assert.ok(dataFinal.trilhaOverrides.length >= 3);

    // 9. Relatório HTML contém demonstrativo analítico por SKU e trilha de overrides
    const resHtml = await getRelatorioLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/relatorio`),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resHtml.status, 200);
    const html = await resHtml.text();
    assert.ok(html.includes("default-src 'none'; style-src 'unsafe-inline';"));
    assert.ok(html.includes('6B. Demonstrativo Analítico de Cálculo por Produto (SKU)'));
    assert.ok(html.includes('6C. Trilha de Overrides e Decisões de Saneamento Fino'));
    assert.ok(html.includes('MAT-001'));
    assert.ok(html.includes('MAT-006'));
    assert.ok(html.includes('MAT-030'));
    assert.ok(html.includes('22.795,89'));
    assert.ok(html.includes('22.795,80'));
    assert.ok(html.includes('1.899,65'));

    // 10. Aprova lote e garante trava 409 em todos os endpoints de edição
    const resAprov = await postAprovarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/aprovar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ aprovado_por: 'Contador Portela CRC-PR' }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resAprov.status, 200);

    const res409Cab = await patchCabecalhoLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cod_inc_trib_2026: 3, reapurarAposSalvar: false }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(res409Cab.status, 409);

    const res409Parc = await patchParcelaFina(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/parcelas/${parcMat002Id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          justificativa: 'Tentativa após aprovação formal do lote.',
          responsavel: 'Contador',
        }),
      }),
      { params: Promise.resolve({ id: loteId, parcelaId: parcMat002Id }) }
    );
    assert.equal(res409Parc.status, 409);

    const res409Lote = await postSaneamentoLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/parcelas/saneamento-lote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelaIds: [parcMat002Id],
          alteracoes: { desc_est_codigo: '1' },
          justificativa: 'Tentativa em lote após aprovação formal.',
          responsavel: 'Contador',
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(res409Lote.status, 409);

    const res409Del = await deleteLoteById(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(res409Del.status, 409);
    const json409Del = await res409Del.json();
    assert.equal(json409Del.codigo, 'CONFLITO_LOTE_BLOQUEADO');

    // 11. Gera e valida ZIP WORM (calculo_por_produto.xlsx + trilha_overrides_saneamento.json + SHA-256)
    const resDossiePost = await postGerarDossie(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/dossie`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ responsavelTecnico: 'Contador Portela', crcResponsavel: 'PR-000001/O' }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resDossiePost.status, 201);

    const resDossieGet = await getBaixarDossie(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/dossie`),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resDossieGet.status, 200);
    const zipBuf = Buffer.from(await resDossieGet.arrayBuffer());
    const tmpZip = join(process.cwd(), `.tmp-e7a-dossie-${randomUUID().slice(0, 8)}.zip`);
    try {
      await fs.writeFile(tmpZip, zipBuf);
      const pyExe = resolverExecutavelPythonEstoque();
      const scriptCheck = [
        'import hashlib, io, json, sys, zipfile, xml.etree.ElementTree as ET',
        'with zipfile.ZipFile(sys.argv[1], "r") as zf:',
        '    nomes = set(zf.namelist())',
        '    assert "03_MEMORIA_CALCULO/calculo_por_produto.xlsx" in nomes',
        '    assert "08_AUDITORIA/trilha_overrides_saneamento.json" in nomes',
        '    hashes = zf.read("00_MANIFESTO/hashes_sha256.txt").decode("utf-8").strip().splitlines()',
        '    for l in hashes:',
        '        dig, path = l.split("  ", 1)',
        '        assert hashlib.sha256(zf.read(path)).hexdigest() == dig, path',
        '    tr = json.loads(zf.read("08_AUDITORIA/trilha_overrides_saneamento.json").decode("utf-8"))',
        '    assert tr["total_overrides"] >= 3',
        '    with zipfile.ZipFile(io.BytesIO(zf.read("03_MEMORIA_CALCULO/calculo_por_produto.xlsx")), "r") as xzf:',
        '        ss = ET.fromstring(xzf.read("xl/sharedStrings.xml"))',
        '        strs = {"".join(t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t")) for si in ss.findall("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}si")}',
        '        for i in range(1, 31):',
        '            assert f"MAT-{i:03d}" in strs',
      ].join('\n');
      execFileSync(pyExe, ['-c', scriptCheck, tmpZip]);
    } finally {
      await fs.rm(tmpZip, { force: true });
    }
  } finally {
    if (loteId) {
      await excluirLoteEstoqueCbs(loteId, {
        permitirExclusaoBloqueadoParaLimpezaTeste: true,
      }).catch(() => {});
      const dirDossie = join(process.cwd(), 'data', 'dossies-estoque', cnpjTeste, loteId);
      if (existsSync(dirDossie)) {
        const files = await fs.readdir(dirDossie).catch(() => []);
        for (const f of files) {
          await fs.chmod(join(dirDossie, f), 0o666).catch(() => {});
        }
        await fs.rm(dirDossie, { recursive: true, force: true });
      }
    }
    await closeDbPoolForTests();
  }
});

test('EST-E7A-2 UI JSDOM: Visão Produto x Parcela, Drawer 2 Sub-abas + Justificativa, Etapa 1 Conflito e Etapa 3 Demonstrativo SKU', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="e7a-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const actWarnings = [];

  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLTextAreaElement: g.HTMLTextAreaElement,
    HTMLSelectElement: g.HTMLSelectElement,
    HTMLButtonElement: g.HTMLButtonElement,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
    fetch: g.fetch,
  };

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  Object.defineProperty(g, 'localStorage', { value: w.localStorage, writable: true, configurable: true });
  for (const k of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'KeyboardEvent']) {
    if (w[k]) g[k] = w[k];
  }
  w.localStorage.setItem(
    'portela_empresa_ativa_v1',
    JSON.stringify({
      id: 'emp-e7a-ui',
      cnpj: '80815574000157',
      razaoSocial: 'MATERIAIS E7A LTDA',
      uf: 'PR',
      atualizadoEm: '2026-12-01T00:00:00Z',
      perfis: [{ vigenciaInicio: '2026-01-01', vigenciaFim: null, regimeTributario: 'LUCRO_PRESUMIDO', simplesOptanteHibrido2027: false }],
    })
  );
  g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map((a) => String(a ?? '')).join(' ');
    if (/not wrapped in act\(/i.test(msg)) actWarnings.push(msg);
    prev.consoleError(...args);
  };

  const loteId = 'aaaaaaaa-1111-4222-8333-444444444444';
  const estabId = 'bbbbbbbb-1111-4222-8333-444444444444';
  const itemId1 = 'cccccccc-1111-4222-8333-000000000001';
  const parcId1 = 'dddddddd-1111-4222-8333-000000000001';
  const estadoMock = {
    sucesso: true,
    lote: {
      id: loteId,
      empresa_id: 'emp-e7a-ui',
      cnpj_matriz: '80815574000157',
      pa_competencia: '022027',
      tipo_escrit: '0',
      num_rec_anterior: null,
      regime_cbs_2027: 'REGULAR',
      regime_irpj_2026: 'LUCRO_PRESUMIDO',
      cod_inc_trib_2026: 1,
      metodo_custeio: 'PEPS',
      possui_custos_integrados: true,
      dt_inventario: '2026-12-31',
      dt_transmissao_prevista: '2027-03-15',
      dt_transmissao_efetiva: null,
      ja_transmitiu_f150: false,
      status_lote: 'APURADO',
      versao_normas: '2.0.0-normativo',
      rfb_sqlite_sha256: 'b'.repeat(64),
      content_hash_sha256: 'c'.repeat(64),
      credito_legal_total: '0.00',
      credito_escriturado_total: '0.00',
      diferenca_arredondamento: '0.00',
      credito_contingente_judicial: '0.00',
      aprovado_por: null,
      aprovado_em: null,
      created_at: '2027-02-01T00:00:00Z',
      updated_at: '2027-02-01T00:00:00Z',
    },
    estabelecimentos: [{ id: estabId, cnpj_estabelecimento: '80815574000157', uf: 'PR', is_matriz: true }],
    itens: [
      { id: itemId1, estabelecimento_id: estabId, cod_deposito: 'PRINCIPAL', id_item_sku: 'MAT-001', descricao_item: 'Cimento CP II', ncm: '25232910', tipo_item_sped: '00', ind_prop: 0, condicao_estado_bem: 'NOVO', unidade_medida: 'UN', quantidade: '100', custo_unitario_irpj: '40.00', custo_total_irpj: '4000.00', cod_cta: '1.1.04.01' },
    ],
    parcelas: [
      { id: parcId1, inventario_item_id: itemId1, origem_aquisicao: 'NACIONAL', modalidade_aliquota: 'AD_VALOREM', tipo_fornecedor: 'PJ_REGIME_NORMAL', chave_doc: '41261080815574000157550010000000011000001000', doc_fiscal_idoneo: false, regime_entrada_pis_cofins: 'CUMULATIVO', pct_elegivel_abertura: '1', custo_irpj_parcela: '4000.00', status_elegibilidade: 'PENDENTE_ANALISE', motivo_classificacao: 'PENDENTE_CHAVE_DV_INVALIDO', metadata_json: { chave_dv_invalido: true } },
    ],
    detalhesImportacao: [],
    composicoes: [],
    processos: [],
    eventos: [],
    agrupamentosF150: [],
    memorias: [
      { parcela_id: parcId1, sku: 'MAT-001', unidade: 'BRL', v_tot: '4000.00', est_imp: '4000.00', v_elegivel: '0.00', cbs_total_legal: '0.00', status_elegibilidade: 'PENDENTE_ANALISE', motivo_detalhado: 'PENDENTE_CHAVE_DV_INVALIDO', regra_id: 'CBS_EST_005' },
    ],
    cronograma12x: [],
    movimentacoes: [],
    auditoriaLog: [],
  };

  let patchLoteChamado = false;
  let patchParcelaChamado = false;

  g.fetch = async (u, init = {}) => {
    const path = String(typeof u === 'string' ? u : u?.url || '').replace(/^https?:\/\/[^/]+/, '');
    const method = (init.method || 'GET').toUpperCase();
    if (path.startsWith('/api/estoque-cbs/lotes?')) {
      return new Response(JSON.stringify({ sucesso: true, lotes: [estadoMock.lote], total: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (path === `/api/estoque-cbs/lotes/${loteId}` && method === 'PATCH') {
      patchLoteChamado = true;
      estadoMock.lote.cod_inc_trib_2026 = 2;
      return new Response(JSON.stringify({ ...estadoMock, apuracao: { versao_motor: '2.0.0', versao_normas: '2.0.0-normativo', resumo: { credito_legal_total: '0.00', credito_escriturado_total: '0.00', diferenca_arredondamento: '0.00', credito_potencial_pendente: '370.00', credito_contingente_judicial: '0.00' }, totais_por_unidade: {}, espelho_1980: { vl_pis: '0.00', vl_cofins: '0.00', vl_cred_cbs: '0.00', vl_cred_cbs_estoque: '0.00' }, content_hash_sha256: 'c'.repeat(64) } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (path === `/api/estoque-cbs/lotes/${loteId}/parcelas/${parcId1}` && method === 'PATCH') {
      patchParcelaChamado = true;
      estadoMock.parcelas[0].status_elegibilidade = 'ELEGIVEL';
      estadoMock.parcelas[0].doc_fiscal_idoneo = true;
      estadoMock.parcelas[0].metadata_json = { chave_dv_invalido: true, confirmar_chave_alternativa: true, overrides: [{ campo: 'confirmar_chave_alternativa', antes: false, depois: true }] };
      estadoMock.memorias[0].status_elegibilidade = 'ELEGIVEL';
      estadoMock.memorias[0].v_elegivel = '4000.00';
      estadoMock.memorias[0].est_imp = '0.00';
      estadoMock.memorias[0].cbs_total_legal = '370.00';
      return new Response(JSON.stringify({ ...estadoMock }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (path === `/api/estoque-cbs/lotes/${loteId}`) {
      return new Response(JSON.stringify(estadoMock), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (path.endsWith('/gestao-12x')) {
      return new Response(JSON.stringify({ sucesso: true, lote: estadoMock.lote, cronograma12x: [], movimentacoes: [], eventosPosEnvio: [], resumo9Estados: { APURADO: '0.00', DECLARADO: '0.00', NAO_APROPRIADO: '0.00', APROPRIADO: '0.00', UTILIZADO: '0.00', ESTORNADO: '0.00', DISPONIVEL: '0.00', SUJEITO_PRESCRICAO: '0.00', EM_DISCUSSAO_JUDICIAL: '0.00' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const CreditoEstoqueCbs = (await import('../components/CreditoEstoqueCbs.tsx')).default;

    const host = w.document.getElementById('e7a-root');
    const root = createRoot(host);
    await act(async () => { root.render(React.createElement(CreditoEstoqueCbs)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });

    // Etapa 1: Banner de conflito + botão de correção
    const btnCorrigir = host.querySelector('[data-testid="btn-corrigir-regime-cumulativo"]');
    assert.ok(btnCorrigir, 'Deve exibir banner acionável de conflito de regime cumulativo');
    await act(async () => { btnCorrigir.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    assert.equal(patchLoteChamado, true);

    // Etapa 2: Visão Por Produto padrão -> alterna para Por Parcela -> volta para Por Produto
    const tabSan = host.querySelector('[data-testid="estoque-step-saneamento"]');
    await act(async () => { tabSan.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.ok(host.querySelector('[data-testid="tabela-saneamento-por-produto"]'));
    const btnPorParc = host.querySelector('[data-testid="btn-visao-por-parcela"]');
    await act(async () => { btnPorParc.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.ok(host.querySelector('[data-testid="tabela-saneamento-estoque"]'));
    const btnPorProd = host.querySelector('[data-testid="btn-visao-por-produto"]');
    await act(async () => { btnPorProd.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });

    // Seleciona checkbox da linha e verifica barra de saneamento em lote
    const chkSku = host.querySelector('input[aria-label="Selecionar SKU MAT-001"]');
    assert.ok(chkSku);
    await act(async () => { chkSku.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.ok(host.querySelector('[data-testid="barra-saneamento-lote"]'));

    // Abre Drawer -> aba Saneamento Fino -> valida erro sem justificativa -> preenche e salva
    const btnDet = host.querySelector('[data-testid="btn-detalhe-parcela-MAT-001"]');
    await act(async () => { btnDet.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tabSaneamentoDrawer = host.querySelector('[data-testid="drawer-tab-saneamento"]');
    assert.ok(tabSaneamentoDrawer);
    await act(async () => { tabSaneamentoDrawer.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });

    const btnSalvarRec = host.querySelector('[data-testid="btn-salvar-recalcular-saneamento"]');
    await act(async () => { btnSalvarRec.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.ok(host.querySelector('[data-testid="erro-validacao-saneamento-drawer"]'), 'Justificativa curta deve bloquear envio');

    const txtJust = host.querySelector('[data-testid="textarea-justificativa-saneamento"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(txtJust, 'Conferência pericial DANFE autorizada para este SKU.');
      txtJust.dispatchEvent(new w.Event('input', { bubbles: true }));
      txtJust.dispatchEvent(new w.Event('change', { bubbles: true }));
    });
    const chkAlt = host.querySelector('[data-testid="checkbox-confirmar-chave-alternativa"]');
    assert.ok(chkAlt);
    await act(async () => { chkAlt.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await act(async () => { btnSalvarRec.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    assert.equal(patchParcelaChamado, true);

    await act(async () => { w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });

    // Etapa 3: Demonstrativo por Produto (SKU)
    const tabApur = host.querySelector('[data-testid="estoque-step-apuracao"]');
    await act(async () => { tabApur.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const btnApurProd = host.querySelector('[data-testid="btn-apuracao-visao-produto"]');
    assert.ok(btnApurProd);
    await act(async () => { btnApurProd.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.ok(host.querySelector('[data-testid="apuracao-demonstrativo-por-produto"]'));
    assert.ok((host.textContent || '').includes('370,00'));

    await act(async () => { root.unmount(); });
    assert.equal(actWarnings.length, 0, `Zero act(): ${actWarnings.join(' | ')}`);
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    Object.defineProperty(g, 'navigator', { value: prev.navigator, writable: true, configurable: true });
    Object.defineProperty(g, 'localStorage', { value: prev.localStorage, writable: true, configurable: true });
    for (const k of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'KeyboardEvent']) {
      g[k] = prev[k];
    }
    g.ResizeObserver = prev.ResizeObserver;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    console.error = prev.consoleError;
    g.fetch = prev.fetch;
    dom.window.close();
  }
});

test('EST-E7A-3 Governanca DEP-1, tamanho CreditoEstoqueCbs (<250 linhas) e zero referencias LLM nos novos arquivos E7A', async () => {
  const arquivosPure = [
    'lib/fiscal/estoque-cbs-consolidacao.ts',
    'lib/fiscal/mapeador-colunas-erp.ts',
    'lib/fiscal/ingestao-estoque-erp.ts',
    'lib/fiscal/relatorio-estoque-html.ts',
    'lib/types/credito-estoque.ts',
    'components/CreditoEstoqueCbs.tsx',
    'components/estoque-cbs/useCreditoEstoqueEstado.ts',
    'components/estoque-cbs/EstoqueConfiguracaoPanel.tsx',
    'components/estoque-cbs/EstoqueSaneamentoPanel.tsx',
    'components/estoque-cbs/EstoqueSaneamentoDrawer.tsx',
    'components/estoque-cbs/EstoqueApuracaoPanel.tsx',
  ];

  const orqSrc = await fs.readFile('components/CreditoEstoqueCbs.tsx', 'utf8');
  assert.ok(orqSrc.split('\n').length < 250);

  const regexLlm = new RegExp('oll' + 'ama|@google/genai|GoogleGenAI|\\bgenerativelanguage\\b', 'i');
  for (const arq of arquivosPure) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(/(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src), false, `${arq} viola DEP-1`);
    assert.equal(src.includes('dangerouslySetInnerHTML'), false, `${arq} usa dangerouslySetInnerHTML`);
    assert.equal(regexLlm.test(src), false, `${arq} referencia LLM`);
  }
});
