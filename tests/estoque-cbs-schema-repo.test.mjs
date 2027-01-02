import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';

import {
  normalizarCnpjAlfanumerico,
  normalizarNumeroProcessoCnj,
  CriarLoteEstoqueSchema,
  ParcelaEstoqueInputSchema,
  ProcessoReferenciadoInputSchema,
} from '../lib/types/credito-estoque.ts';
import {
  checkDatabaseHealth,
  closeDbPoolForTests,
} from '../lib/db/client.ts';
import {
  sincronizarRegrasFiscaisEstoqueCbs,
  criarLoteEstoqueCbs,
  obterLoteEstoqueCbs,
  listarLotesEstoquePorEmpresa,
  excluirLoteEstoqueCbs,
  salvarEstabelecimentosEItensEmLote,
  salvarProcessosEEventos,
  salvarResultadoApuracao,
  salvarTemplateMapeamentoErp,
  buscarTemplateMapeamentoErp,
  excluirTemplateMapeamentoErp,
} from '../lib/db/estoque-cbs-repository.ts';

function sha256Hex(str) {
  return createHash('sha256').update(str).digest('hex');
}

test('EST-E2-1 Validadores Zod, trava 2026-12-31, bloqueio UEPS, CNPJ alfanumerico e CNJ', () => {
  // CNPJ numérico e alfanumérico (vigente jul/2026+)
  assert.equal(normalizarCnpjAlfanumerico('80.815.574/0001-57'), '80815574000157');
  assert.equal(normalizarCnpjAlfanumerico('12.abc.345/0001-99'), '12ABC345000199');
  assert.throws(() => normalizarCnpjAlfanumerico('12345'));
  assert.throws(() => normalizarCnpjAlfanumerico('00000000000000'));

  // Sanitização CNJ (25 -> 20 chars)
  assert.equal(
    normalizarNumeroProcessoCnj('5001234-56.2025.4.04.7000'),
    '50012345620254047000'
  );
  const procParsed = ProcessoReferenciadoInputSchema.parse({
    num_proc: '5001234-56.2025.4.04.7000',
    ind_proc: '1',
    transito_em_julgado: false,
  });
  assert.equal(procParsed.num_proc, '50012345620254047000');

  const loteValidoBase = {
    empresa_id: 'emp-teste-e2',
    cnpj_matriz: '12.ABC.345/0001-99',
    pa_competencia: '012027',
    regime_cbs_2027: 'LUCRO_REAL',
    regime_irpj_2026: 'LUCRO_REAL',
    cod_inc_trib_2026: 1,
    metodo_custeio: 'PEPS',
    dt_inventario: '2026-12-31',
  };

  const loteOk = CriarLoteEstoqueSchema.parse(loteValidoBase);
  assert.equal(loteOk.cnpj_matriz, '12ABC345000199');
  assert.equal(loteOk.dt_inventario, '2026-12-31');

  // Bloqueio dt_inventario = '2027-01-01'
  assert.equal(
    CriarLoteEstoqueSchema.safeParse({
      ...loteValidoBase,
      dt_inventario: '2027-01-01',
    }).success,
    false,
    'Deve bloquear dt_inventario diferente de 2026-12-31'
  );

  // Bloqueio metodo_custeio = 'UEPS' e aceitação CUSTO_MEDIO
  assert.equal(
    CriarLoteEstoqueSchema.safeParse({
      ...loteValidoBase,
      metodo_custeio: 'UEPS',
    }).success,
    false,
    'Deve bloquear metodo_custeio UEPS'
  );
  assert.equal(
    CriarLoteEstoqueSchema.safeParse({
      ...loteValidoBase,
      metodo_custeio: 'CUSTO_MEDIO',
    }).success,
    true
  );

  // Validação pct_elegivel_abertura em [0, 1]
  const parcelaBase = {
    inventario_item_id: randomUUID(),
    origem_aquisicao: 'NACIONAL',
    tipo_fornecedor: 'PJ_REGIME_NORMAL',
    regime_entrada_pis_cofins: 'NAO_CUMULATIVO',
    pct_elegivel_abertura: '0.7500000000000000',
    qtd_parcela: '100.0000000000',
    custo_irpj_parcela: '5000.000000000000',
  };
  assert.equal(ParcelaEstoqueInputSchema.safeParse(parcelaBase).success, true);
  assert.equal(
    ParcelaEstoqueInputSchema.safeParse({ ...parcelaBase, pct_elegivel_abertura: '1.01' }).success,
    false,
    'Deve rejeitar pct_elegivel_abertura > 1'
  );
  assert.equal(
    ParcelaEstoqueInputSchema.safeParse({ ...parcelaBase, pct_elegivel_abertura: '-0.01' }).success,
    false,
    'Deve rejeitar pct_elegivel_abertura < 0'
  );
});

test('EST-E2-2 Conformidade DEP-1 em lib/types/credito-estoque.ts', async () => {
  const src = await fs.readFile('lib/types/credito-estoque.ts', 'utf8');
  assert.equal(
    /\bnode:(?:fs|path|crypto|child_process)\b/.test(src),
    false,
    'lib/types/credito-estoque.ts não pode importar módulos node:*'
  );
});

test('EST-E2-3 Integracao PostgreSQL: regras, lote, 2 parcelas, importacao, processo, apuracao e cleanup', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }

  const health = await checkDatabaseHealth();
  assert.equal(
    health.connected,
    true,
    `PostgreSQL local deve estar acessível em 127.0.0.1:5432 para validar E2: ${health.erro || ''}`
  );

  const loteId = randomUUID();
  const estabId = randomUUID();
  const itemId = randomUUID();
  const parcelaNacId = randomUUID();
  const parcelaImpId = randomUUID();
  const agrupId = randomUUID();
  const empresaTesteId = `test-e2-${randomUUID().slice(0, 8)}`;
  let templateIdCriado = null;

  try {
    // 1. Sincronizar cadastro normativo
    const sync = await sincronizarRegrasFiscaisEstoqueCbs('AUDITOR_TESTE_E2');
    assert.ok(sync.sincronizadas >= 13, `Esperado >= 13 regras sincronizadas, obtido ${sync.sincronizadas}`);

    // 2. Criar lote com CNPJ alfanumérico
    const lote = await criarLoteEstoqueCbs(
      {
        id: loteId,
        empresa_id: empresaTesteId,
        cnpj_matriz: '12.ABC.345/0001-99',
        pa_competencia: '022027',
        regime_cbs_2027: 'LUCRO_REAL',
        regime_irpj_2026: 'LUCRO_REAL',
        cod_inc_trib_2026: 1,
        metodo_custeio: 'PEPS',
        dt_inventario: '2026-12-31',
        versao_normas: sync.versao,
      },
      'AUDITOR_TESTE_E2'
    );
    assert.equal(lote.id, loteId);
    assert.equal(lote.cnpj_matriz, '12ABC345000199');
    assert.equal(lote.dt_inventario, '2026-12-31');

    // 3. Salvar estabelecimento, item e 2 parcelas homogêneas (nacional + importada)
    const carga = await salvarEstabelecimentosEItensEmLote(
      loteId,
      [
        {
          id: estabId,
          cnpj_estabelecimento: '12ABC345000199',
          uf: 'PR',
          inscricao_estadual: '9012345678',
          is_matriz: true,
        },
      ],
      [
        {
          id: itemId,
          estabelecimento_id: estabId,
          cod_deposito: 'CD-01',
          id_item_sku: 'SKU-E2-001',
          descricao_item: 'Rolamento Industrial Precisão E2',
          ncm: '8482.10.10',
          tipo_item_sped: '00',
          ind_prop: 0,
          unidade_medida: 'UN',
          quantidade: '100.0000000000',
          custo_unitario_irpj: '50.1234567890',
          custo_total_irpj: '5012.345678900000',
        },
      ],
      [
        {
          id: parcelaNacId,
          inventario_item_id: itemId,
          origem_aquisicao: 'NACIONAL',
          modalidade_aliquota: 'AD_VALOREM',
          tipo_fornecedor: 'PJ_REGIME_NORMAL',
          cnpj_cpf_fornecedor: '80.815.574/0001-57',
          tipo_doc_fiscal: 'NFE',
          doc_fiscal_idoneo: true,
          regime_entrada_pis_cofins: 'NAO_CUMULATIVO',
          pct_elegivel_abertura: '1',
          qtd_parcela: '60.0000000000',
          custo_irpj_parcela: '3007.407407340000',
          desc_est_codigo: '3',
          cst_pis: '50',
          cst_cofins: '50',
          status_elegibilidade: 'ELEGIVEL',
          regra_id_aplicada: 'CBS_EST_001',
        },
        {
          id: parcelaImpId,
          inventario_item_id: itemId,
          origem_aquisicao: 'IMPORTADO',
          modalidade_aliquota: 'AD_VALOREM',
          tipo_fornecedor: 'EXTERIOR',
          tipo_doc_fiscal: 'DI',
          doc_fiscal_idoneo: true,
          regime_entrada_pis_cofins: 'NAO_CUMULATIVO',
          pct_elegivel_abertura: '1',
          qtd_parcela: '40.0000000000',
          custo_irpj_parcela: '2004.938271560000',
          desc_est_codigo: '4',
          cst_pis: '50',
          cst_cofins: '50',
          status_elegibilidade: 'ELEGIVEL',
          regra_id_aplicada: 'CBS_EST_002',
          alerta_processo_sem_transito: true,
        },
      ],
      [
        {
          parcela_id: parcelaImpId,
          numero_di_duimp: '26/1234567-8',
          item_documento_importacao: '001',
          data_importacao: '2026-08-15',
          unidade_tributacao_imp: 'UN',
          fator_conversao_unid: '1.0000000000000000',
          quantidade_importada: '100.0000000000',
          quantidade_saldo_elegivel: '40.0000000000',
          valor_aduaneiro: '4500.000000000000',
          pis_imp_efetivamente_pago: '94.500000000000',
          cofins_imp_paga_bruta: '461.250000000000',
          adicional_cofins_art8_p21_pago: '27.000000000000',
          aliq_pis_imp: '2.1000000000',
          aliq_cofins_imp_cheia: '10.2500000000',
          aliq_adicional_aplicada: '0.6000000000',
        },
      ]
    );
    assert.equal(carga.estabelecimentosSalvos, 1);
    assert.equal(carga.itensSalvos, 1);
    assert.equal(carga.parcelasSalvas, 2);
    assert.equal(carga.detalhesImportacaoSalvos, 1);

    // 4. Processo referenciado sem trânsito em julgado + evento DEV_COMPRA
    const procEv = await salvarProcessosEEventos(
      loteId,
      [
        {
          num_proc: '5001234-56.2025.4.04.7000',
          ind_proc: '1',
          transito_em_julgado: false,
          desc_dec_jud: 'Discussão preliminar de crédito sem trânsito',
        },
      ],
      [
        {
          estabelecimento_id: estabId,
          parcela_id: parcelaNacId,
          tipo_evento: 'DEV_COMPRA',
          dt_hora_evento: '2027-01-15T10:00:00Z',
          quantidade_evento: '5.0000000000',
          valor_fiscal_evento: '250.000000000000',
          momento_corte: 'PRE_TRANSMISSAO',
          credito_afetado: '23.125000000000',
        },
      ]
    );
    assert.equal(procEv.processosSalvos, 1);
    assert.equal(procEv.eventosSalvos, 1);

    // 5. Salvar resultado consolidado e cronograma 12x
    const cronograma = Array.from({ length: 12 }, (_, idx) => ({
      numero_parcela: idx + 1,
      competencia: `0${Math.min(idx + 3, 9)}2027`.slice(-6),
      valor_parcela: '43.44',
      status_parcela: 'NAO_APROPRIADO',
    }));
    const resApur = await salvarResultadoApuracao(
      loteId,
      {
        status_lote: 'APURADO',
        credito_legal_total: '521.310000000000',
        credito_escriturado_total: '521.28',
        diferenca_arredondamento: '0.03',
        credito_contingente_judicial: '0.00',
      },
      [
        {
          id: agrupId,
          estabelecimento_id: estabId,
          chave_agrupamento: '3|AD_VALOREM|UN|50|50',
          desc_est: '3',
          modalidade_aliquota: 'AD_VALOREM',
          unidade_medida_grupo: 'UN',
          cst_pis: '50',
          aliq_pis: '1.6500000000',
          cst_cofins: '50',
          aliq_cofins: '7.6000000000',
          vl_tot_est: '5012.35',
          est_imp: '0.00',
          vl_bc_est: '5012.35',
          vl_bc_men_est: '417.70',
          vl_cred_pis: '6.89',
          vl_cred_cofins: '31.75',
          credito_legal_apurado: '521.310000000000',
          credito_escriturado: '521.28',
          diferenca_arredondamento: '0.03',
        },
      ],
      [
        {
          parcela_id: parcelaNacId,
          agrupamento_f150_id: agrupId,
          unidade: 'UN',
          v_tot: '3007.407407340000',
          est_imp: '0.000000000000',
          v_elegivel: '3007.407407340000',
          pis_mensal: '4.135185185092',
          cofins_mensal: '19.046913579820',
          cbs_total_legal: '278.185185178950',
          status_elegibilidade: 'ELEGIVEL',
          motivo_detalhado: 'ELEGIVEL_INTEGRAL_9_25',
          regra_id: 'CBS_EST_001',
          content_hash_sha256: sha256Hex('memoria-nac-e2'),
        },
      ],
      cronograma,
      [
        {
          estado_credito: 'APURADO',
          competencia: '022027',
          valor: '521.28',
          observacao: 'Apuração inicial de teste E2',
        },
      ],
      'AUDITOR_TESTE_E2'
    );
    assert.match(resApur.contentHashSha256, /^[0-9a-f]{64}$/);
    assert.equal(resApur.parcelasCronogramaSalvas, 12);

    // 6. Template ERP persistente
    const headersHash = sha256Hex('sku|descricao|ncm|qtd|custo_irpj');
    const tpl = await salvarTemplateMapeamentoErp({
      empresa_id: empresaTesteId,
      nome_template: 'Template Teste E2 TOTVS',
      erp_origem: 'TOTVS_PROTHEUS',
      headers_sha256: headersHash,
      mapeamento_json: { id_item_sku: 'sku', quantidade: 'qtd' },
    });
    templateIdCriado = tpl.id;
    const tplEncontrado = await buscarTemplateMapeamentoErp(empresaTesteId, headersHash);
    assert.equal(tplEncontrado?.id, tpl.id);
    assert.equal(tplEncontrado?.nome_template, 'Template Teste E2 TOTVS');

    // 7. Leitura completa e verificação de precisão
    const completo = await obterLoteEstoqueCbs(loteId);
    assert.ok(completo);
    assert.equal(completo.estabelecimentos.length, 1);
    assert.equal(completo.itens.length, 1);
    assert.equal(completo.parcelas.length, 2);
    assert.equal(completo.detalhesImportacao.length, 1);
    assert.equal(completo.processos.length, 1);
    assert.equal(completo.processos[0].num_proc, '50012345620254047000');
    assert.equal(completo.eventos.length, 1);
    assert.equal(completo.agrupamentosF150.length, 1);
    assert.equal(completo.memorias.length, 1);
    assert.equal(completo.cronograma12x.length, 12);
    assert.equal(completo.movimentacoes.length, 1);
    assert.ok(completo.auditoriaLog.length >= 4);
    assert.equal(String(completo.itens[0].custo_unitario_irpj), '50.1234567890');
    assert.equal(String(completo.lote.credito_legal_total), '521.310000000000');

    const listaEmpresa = await listarLotesEstoquePorEmpresa(empresaTesteId);
    assert.equal(listaEmpresa.length, 1);
    assert.equal(listaEmpresa[0].id, loteId);
  } finally {
    await excluirLoteEstoqueCbs(loteId).catch(() => {});
    if (templateIdCriado) {
      await excluirTemplateMapeamentoErp(templateIdCriado).catch(() => {});
    }
    const aposExclusao = await obterLoteEstoqueCbs(loteId).catch(() => null);
    assert.equal(aposExclusao, null, 'DELETE do lote deve remover registros por CASCADE');
    await closeDbPoolForTests();
  }
});
