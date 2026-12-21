import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

import {
  executarMotorEstoqueCbs,
  resolverExecutavelPythonEstoque,
} from '../lib/fiscal/estoque-cbs-motor-bridge.ts';

test('EST-E3-1 Bridge DEP-1 resolve .venv-estoque e executa calculo completo TS -> Python Decimal', async () => {
  const bridgeSrc = await fs.readFile('lib/fiscal/estoque-cbs-motor-bridge.ts', 'utf8');
  assert.equal(
    /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(bridgeSrc),
    false,
    'lib/fiscal/estoque-cbs-motor-bridge.ts deve respeitar DEP-1 (zero imports node:*)'
  );

  const pythonExe = resolverExecutavelPythonEstoque();
  assert.ok(
    pythonExe.includes('.venv-estoque'),
    `Esperado uso de .venv-estoque, obtido: ${pythonExe}`
  );

  function criarEntrada(comUuidsDiferentes = false) {
    const estId = randomUUID();
    const itemNacId = randomUUID();
    const itemImpId = randomUUID();
    const parcNacId = randomUUID();
    const parcImpId = randomUUID();
    const loteId = randomUUID();
    const skuSuffix = comUuidsDiferentes ? '' : '';

    return {
      lote: {
        id: loteId,
        empresa_id: 'emp-bridge-e3',
        cnpj_matriz: '80.815.574/0001-57',
        pa_competencia: '022027',
        tipo_escrit: '0',
        regime_cbs_2027: 'REGULAR',
        regime_irpj_2026: 'LUCRO_PRESUMIDO',
        cod_inc_trib_2026: 2,
        metodo_custeio: 'PEPS',
        possui_custos_integrados: true,
        dt_inventario: '2026-12-31',
        dt_transmissao_prevista: '2027-03-10',
        ja_transmitiu_f150: false,
      },
      estabelecimentos: [
        {
          id: estId,
          cnpj_estabelecimento: '80.815.574/0001-57',
          uf: 'PR',
          is_matriz: true,
        },
      ],
      itens: [
        {
          id: itemNacId,
          estabelecimento_id: estId,
          id_item_sku: `SKU-NAC${skuSuffix}`,
          descricao_item: 'Produto Nacional Bridge E3',
          ncm: '84821010',
          tipo_item_sped: '00',
          ind_prop: 0,
          condicao_estado_bem: 'NOVO',
          unidade_medida: 'UN',
          quantidade: '100',
          custo_unitario_irpj: '100.00',
          custo_total_irpj: '10000.00',
        },
        {
          id: itemImpId,
          estabelecimento_id: estId,
          id_item_sku: `SKU-IMP${skuSuffix}`,
          descricao_item: 'Produto Importado Bridge E3',
          ncm: '85011000',
          tipo_item_sped: '00',
          ind_prop: 0,
          condicao_estado_bem: 'NOVO',
          unidade_medida: 'UN',
          quantidade: '50',
          custo_unitario_irpj: '120.00',
          custo_total_irpj: '6000.00',
        },
      ],
      parcelas: [
        {
          id: parcNacId,
          inventario_item_id: itemNacId,
          origem_aquisicao: 'NACIONAL',
          modalidade_aliquota: 'AD_VALOREM',
          tipo_fornecedor: 'PJ_REGIME_NORMAL',
          cnpj_cpf_fornecedor: '11.222.333/0001-81',
          chave_doc: '41261000842602000277550040004033001047846354',
          dt_emissao: '2026-10-10',
          status_sefaz: 'AUTORIZADA',
          doc_fiscal_idoneo: true,
          regime_entrada_pis_cofins: 'CUMULATIVO',
          apropriou_cred_2024_2026: false,
          pct_elegivel_abertura: '1',
          qtd_parcela: '100',
          custo_irpj_parcela: '10000.00',
          desc_est_codigo: '1',
          cst_pis: '50',
          cst_cofins: '50',
        },
        {
          id: parcImpId,
          inventario_item_id: itemImpId,
          origem_aquisicao: 'IMPORTADO',
          modalidade_aliquota: 'AD_VALOREM',
          tipo_fornecedor: 'EXTERIOR',
          doc_fiscal_idoneo: true,
          regime_entrada_pis_cofins: 'CUMULATIVO',
          apropriou_cred_2024_2026: false,
          pct_elegivel_abertura: '1',
          qtd_parcela: '50',
          custo_irpj_parcela: '6000.00',
          desc_est_codigo: '2',
          cst_pis: '50',
          cst_cofins: '50',
        },
      ],
      detalhes_importacao: [
        {
          parcela_id: parcImpId,
          numero_di_duimp: '26/0001234-5',
          data_importacao: '2026-06-15',
          quantidade_importada: '100',
          quantidade_saldo_elegivel: '50',
          valor_aduaneiro: '5000.00',
          pis_imp_efetivamente_pago: '105.00',
          cofins_imp_paga_bruta: '512.50',
          adicional_cofins_art8_p21_pago: '30.00',
          aliq_pis_imp: '2.10',
          aliq_cofins_imp_cheia: '10.25',
        },
      ],
      processos: [
        {
          num_proc: '5001234-56.2025.4.04.7000',
          ind_proc: '1',
          transito_em_julgado: false,
          aliq_pis_auth: '2.00',
          aliq_cofins_auth: '9.00',
          escopo_json: { skus: ['SKU-NAC'] },
        },
      ],
      eventos: [],
    };
  }

  const res1 = await executarMotorEstoqueCbs(criarEntrada(false));
  const res2 = await executarMotorEstoqueCbs(criarEntrada(true));

  assert.equal(res1.ok, true);
  // Nacional: 10000 * 9.25% = 925.00; Importado: (105 + (512.50 - 30.00)) * 0.5 = 293.75 => Total 1218.75
  assert.equal(res1.resumo.credito_legal_total, '1218.75');
  assert.ok(Number(res1.resumo.credito_contingente_judicial) > 0, 'Deve apurar crédito contingente judicial');
  assert.equal(res1.agrupamentos_f150.length, 2);
  assert.equal(res1.agrupamentos_f150.every((g) => g.processos_f159.length === 0), true, 'Não deve emitir F159 sem trânsito em julgado');

  const memNac = res1.memorias.find((m) => m.sku === 'SKU-NAC');
  assert.equal(memNac?.alerta_processo_sem_transito, true);

  assert.equal(
    res1.content_hash_sha256,
    res2.content_hash_sha256,
    'content_hash_sha256 deve ser idêntico em 2 execuções com UUIDs distintos'
  );
  assert.equal(res1.cronograma_12x.length, 12);
});
