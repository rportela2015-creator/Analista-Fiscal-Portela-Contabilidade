import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { NextRequest } from 'next/server';

import {
  SpedInvalidoError,
  decodificarConteudoSped,
  detectarTipoArquivoSped,
  parseBlocoHEfdIcmsIpi,
  parseBlocoKEfdIcmsIpi,
  parseEcdSaldosI155,
  parseEfdContribuicoesHistorica,
} from '../lib/fiscal/parsers-sped-estoque.ts';
import {
  analisarRadarPuc1950_1959,
  conciliarBlocoH,
  conciliarEcdI155,
  cruzarAntiDuploCreditoEfds,
  executarConciliacaoSpedCompleta,
  gerarSugestoesComposicaoBlocoK,
} from '../lib/fiscal/conciliacao-sped-estoque.ts';
import { gerarRelatorioExecutivoEstoqueHtml } from '../lib/fiscal/relatorio-estoque-html.ts';
import { checkDatabaseHealth, closeDbPoolForTests } from '../lib/db/client.ts';
import {
  aprovarLoteEstoqueCbs,
  excluirLoteEstoqueCbs,
  obterLoteEstoqueCbs,
} from '../lib/db/estoque-cbs-repository.ts';
import { POST as postCriarLote } from '../app/api/estoque-cbs/lotes/route.ts';
import { POST as postIngerirLote } from '../app/api/estoque-cbs/lotes/[id]/ingerir/route.ts';
import { POST as postApurarLote } from '../app/api/estoque-cbs/lotes/[id]/apurar/route.ts';
import { POST as postConciliarSped } from '../app/api/estoque-cbs/lotes/[id]/conciliar-sped/route.ts';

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

const CHAVE_NFE_DUPLO_CREDITO = gerarChaveNfeMod11('4126108081557400015755001000012345100012345');
const CHAVE_NFE_LIMPA = gerarChaveNfeMod11('4126108081557400015755001000054321100054321');

const EFD_ICMS_IPI_SAMPLE = [
  '|0000|019|0|01122026|31122026|INDUSTRIA MODELO PARANA LTDA|80815574000157||PR|9012345678|4106902|||A|1|',
  '|0200|SKU-CONC|Mercadoria Conciliada Açúcar|7890001||UN|00|17019900|||||',
  '|0200|SKU-DIV|Mercadoria Divergente Qtd|7890002||UN|00|84821010|||||',
  '|0200|SKU-TERC|Mercadoria Terceiros H010|7890003||UN|00|84821010|||||',
  '|0200|SKU-SO-H|Item Apenas Bloco H|7890004||UN|00|39233000|||||',
  '|0200|ACAB-01|Produto Acabado Industrial|7890100||UN|04|84834010|||||',
  '|0210|MP-ACO|2,500000|0,0000|',
  '|0210|EMB-CX|1,000000|0,0000|',
  '|0210|CONS-USO|0,500000|0,0000|',
  '|0200|MP-ACO|Chapa de Aço Insumo|||UN|01|72085100|||||',
  '|0200|EMB-CX|Caixa Papelão Embalagem|||UN|02|48191000|||||',
  '|0200|CONS-USO|Material Uso Consumo Escritório|||UN|07|48201000|||||',
  '|H001|0|',
  '|H005|31122026|18500,00|01|',
  '|H010|SKU-CONC|UN|100,000000|50,000000|5000,00|0|||1.1.04.01.001|5000,00|',
  '|H010|SKU-DIV|UN|90,000000|100,000000|9000,00|0|||1.1.04.01.001|9000,00|',
  '|H010|SKU-TERC|UN|20,000000|100,000000|2000,00|1|FORN01||1.1.04.01.001|2000,00|',
  '|H010|SKU-TERC2|UN|15,000000|100,000000|1500,00|2|FORN02||1.1.04.01.001|1500,00|',
  '|H010|SKU-SO-H|UN|10,000000|250,000000|2500,00|0|||1.1.04.01.002|2500,00|',
  '|K001|0|',
  '|K200|31122026|MP-ACO|40,000000|0||',
  '|K230|01122026|20122026|OP-001|ACAB-01|10,000000|',
  '|K235|10122026|MP-ACO|25,000000||',
  '|K235|10122026|CONS-USO|5,000000||',
  '|9999|25|',
].join('\r\n');

const ECD_SAMPLE = [
  '|0000|LECD|01012026|31122026|INDUSTRIA MODELO PARANA LTDA|80815574000157|PR|9012345678||4106902||||0|||',
  '|I050|01012026|01|S|3|1.1.04.01||ESTOQUES SINTETICA|',
  '|I050|01012026|01|A|4|1.1.04.01.001|1.1.04.01|ESTOQUE DE MERCADORIAS REVENDAS|',
  '|I050|01012026|01|A|4|1.1.04.01.002|1.1.04.01|ALMOXARIFADO INSUMOS|',
  '|I050|01012026|03|A|4|3.1.01.01.001||RECEITA DE VENDAS|',
  '|I150|01112026|30112026|',
  '|I155|1.1.04.01.001||16000,00|D|500,00|0,00|16500,00|D|',
  '|I155|1.1.04.01.002||2500,00|D|0,00|0,00|2500,00|D|',
  '|I150|01122026|31122026|',
  '|I155|1.1.04.01||19000,00|D|5000,00|4000,00|20000,00|D|',
  '|I155|1.1.04.01.001||16500,00|D|2000,00|1000,00|17500,00|D|',
  '|I155|1.1.04.01.002||2500,00|D|0,00|0,00|2500,00|D|',
  '|I155|3.1.01.01.001||0,00|C|0,00|50000,00|50000,00|C|',
  '|9999|11|',
].join('\r\n');

const EFD_CONTRIB_NOV_2026 = [
  '|0000|006|0|||01112026|30112026|INDUSTRIA MODELO PARANA LTDA|80815574000157|PR|4106902||00|0|',
  '|0110|1|1|1||',
  '|0140|MATRIZ|INDUSTRIA MODELO PARANA LTDA|80815574000157|PR||4106902|||',
  '|1100|102026|01||101|900,00||900,00|0,00|0,00|0,00|900,00|0,00|0,00|0,00|0,00|0,00|900,00|',
  '|9999|5|',
].join('\r\n');

const EFD_CONTRIB_DEZ_2026 = [
  '|0000|006|0|||01122026|31122026|INDUSTRIA MODELO PARANA LTDA|80815574000157|PR|4106902||00|0|',
  '|0110|1|1|1||',
  '|0140|MATRIZ|INDUSTRIA MODELO PARANA LTDA|80815574000157|PR||4106902|||',
  `|C100|0|1|FORN01|55|00|1|12345|${CHAVE_NFE_DUPLO_CREDITO}|10122026|10122026|5000,00|`,
  '|C170|1|SKU-CONC|Mercadoria Conciliada|100,00|UN|5000,00|0,00|0|000|1102||5000,00||||||||||||50|5000,00|1,65|0||82,50|50|5000,00|7,60|0||380,00|1.1.04.01.001|',
  `|C100|0|1|FORN01|55|02|1|12346|${CHAVE_NFE_LIMPA}|11122026|11122026|9000,00|`,
  '|C170|1|SKU-DIV|Mercadoria Cancelada C100 COD_SIT 02|100,00|UN|9000,00|0,00|0|000|1102||9000,00||||||||||||50|9000,00|1,65|0||148,50|50|9000,00|7,60|0||684,00|1.1.04.01.001|',
  '|1100|102026|01||101|900,00||900,00|0,00|0,00|0,00|900,00|200,00|0,00|0,00|0,00|0,00|700,00|',
  '|1500|122026|01||201|3200,00||3200,00|0,00|0,00|0,00|3200,00|0,00|0,00|0,00|0,00|0,00|3200,00|',
  '|9999|8|',
].join('\r\n');

function buildMockLoteE7B(overrides = {}) {
  return {
    lote: {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      empresa_id: 'emp-e7b',
      cnpj_matriz: '80815574000157',
      pa_competencia: '202612',
      tipo_escrit: '0',
      num_rec_anterior: null,
      regime_cbs_2027: 'REGULAR',
      regime_irpj_2026: 'LUCRO_REAL',
      cod_inc_trib_2026: 1,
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
      credito_legal_total: '0.00',
      credito_escriturado_total: '0.00',
      diferenca_arredondamento: '0.00',
      credito_contingente_judicial: '0.00',
      aprovado_por: null,
      aprovado_em: null,
      created_at: '2026-12-31T10:00:00Z',
      updated_at: '2026-12-31T10:00:00Z',
      ...(overrides.lote || {}),
    },
    estabelecimentos: [
      { id: 'est-1', cnpj_estabelecimento: '80815574000157', uf: 'PR', is_matriz: true },
    ],
    itens: overrides.itens || [
      {
        id: 'item-conc',
        id_item_sku: 'SKU-CONC',
        descricao_item: 'Mercadoria Conciliada',
        ncm: '17019900',
        tipo_item_sped: '00',
        ind_prop: 0,
        quantidade: '100',
        custo_unitario_irpj: '50',
        custo_total_irpj: '5000.00',
        cod_cta: '1.1.04.01.001',
      },
      {
        id: 'item-div',
        id_item_sku: 'SKU-DIV',
        descricao_item: 'Mercadoria Divergente Qtd',
        ncm: '84821010',
        tipo_item_sped: '00',
        ind_prop: 0,
        quantidade: '100',
        custo_unitario_irpj: '100',
        custo_total_irpj: '10000.00',
        cod_cta: '1.1.04.01.001',
      },
      {
        id: 'item-terc',
        id_item_sku: 'SKU-TERC',
        descricao_item: 'Mercadoria Terceiros',
        ncm: '84821010',
        tipo_item_sped: '00',
        ind_prop: 0,
        quantidade: '20',
        custo_unitario_irpj: '100',
        custo_total_irpj: '2000.00',
        cod_cta: '',
      },
      {
        id: 'item-acab',
        id_item_sku: 'ACAB-01',
        descricao_item: 'Produto Acabado Industrial',
        ncm: '84834010',
        tipo_item_sped: '04',
        ind_prop: 0,
        quantidade: '10',
        custo_unitario_irpj: '200',
        custo_total_irpj: '2000.00',
        cod_cta: '1.1.04.01.001',
      },
      {
        id: 'item-mp',
        id_item_sku: 'MP-ACO',
        descricao_item: 'Chapa de Aço Insumo',
        ncm: '72085100',
        tipo_item_sped: '01',
        ind_prop: 0,
        quantidade: '40',
        custo_unitario_irpj: '30',
        custo_total_irpj: '1200.00',
        cod_cta: '1.1.04.01.002',
      },
    ],
    parcelas: overrides.parcelas || [
      {
        id: 'parc-conc',
        inventario_item_id: 'item-conc',
        chave_doc: CHAVE_NFE_DUPLO_CREDITO,
        regime_entrada_pis_cofins: 'CUMULATIVO',
        apropriou_cred_2024_2026: false,
        pct_elegivel_abertura: '1',
        custo_irpj_parcela: '5000.00',
        status_elegibilidade: 'ELEGIVEL',
      },
      {
        id: 'parc-div',
        inventario_item_id: 'item-div',
        chave_doc: CHAVE_NFE_LIMPA,
        regime_entrada_pis_cofins: 'CUMULATIVO',
        apropriou_cred_2024_2026: false,
        pct_elegivel_abertura: '1',
        custo_irpj_parcela: '10000.00',
        status_elegibilidade: 'ELEGIVEL',
      },
    ],
    detalhesImportacao: [],
    composicoes: [],
    processos: [],
    eventos: [],
    agrupamentosF150: [],
    memorias: [],
    cronograma12x: [],
    movimentacoes: [],
    auditoriaLog: [],
    ultimaConciliacaoSped: null,
  };
}

test('E7B-1 Parsers SPED/ECD: UTF-8/ISO-8859-1 fallback, auto-deteccao e erro em malformado', () => {
  // Decodificação ISO-8859-1 com acentuação ("Açúcar") simulando ERP legado
  const latin1Bytes = new Uint8Array(Buffer.from(EFD_ICMS_IPI_SAMPLE, 'latin1'));
  const textoDecodificado = decodificarConteudoSped(latin1Bytes);
  assert.ok(textoDecodificado.includes('Açúcar'));

  const idIcms = detectarTipoArquivoSped(latin1Bytes, 'efd_icms.txt');
  assert.equal(idIcms.tipo, 'EFD_ICMS_IPI');
  assert.equal(idIcms.cnpj, '80815574000157');

  const idEcd = detectarTipoArquivoSped(ECD_SAMPLE, 'ecd.txt');
  assert.equal(idEcd.tipo, 'ECD');

  const idContrib = detectarTipoArquivoSped(EFD_CONTRIB_DEZ_2026, 'efd_contrib_122026.txt');
  assert.equal(idContrib.tipo, 'EFD_CONTRIBUICOES');

  const blocoH = parseBlocoHEfdIcmsIpi(latin1Bytes, 'efd_icms.txt');
  assert.equal(blocoH.dtInv, '2026-12-31');
  assert.equal(blocoH.motInv, '01');
  assert.equal(blocoH.itensH010.length, 5);
  assert.equal(blocoH.itensH010[2].indProp, '1');
  assert.equal(blocoH.itensH010[3].indProp, '2');

  const blocoK = parseBlocoKEfdIcmsIpi(latin1Bytes, 'efd_icms.txt');
  assert.equal(blocoK.insumos0210.length, 3);
  assert.equal(blocoK.ordensK230.length, 1);
  assert.equal(blocoK.consumosK235.length, 2);
  assert.equal(blocoK.consumosK235[0].codItemAcabado, 'ACAB-01');
  assert.equal(blocoK.consumosK235[0].qtdAcabadaOp, '10.000000');

  const ecd = parseEcdSaldosI155(ECD_SAMPLE, 'ecd.txt');
  assert.equal(ecd.saldosI155.length, 6);
  assert.equal(ecd.contasI050['1.1.04.01'].indCta, 'S');

  const contrib = parseEfdContribuicoesHistorica(EFD_CONTRIB_DEZ_2026, 'efd_contrib.txt');
  assert.equal(contrib.itensC170.length, 1, 'C100 cancelado (COD_SIT=02) deve ser ignorado');
  assert.equal(contrib.itensC170[0].cstPis, '50');
  assert.equal(contrib.saldos1100.length, 1);
  assert.equal(contrib.saldos1500.length, 1);

  // Arquivo malformado ou sem |0000|
  assert.throws(() => parseBlocoHEfdIcmsIpi('SEM PIPE NO INICIO'), SpedInvalidoError);
  assert.throws(() => parseEcdSaldosI155(EFD_ICMS_IPI_SAMPLE), SpedInvalidoError);
  assert.equal(detectarTipoArquivoSped('conteudo invalido').tipo, 'DESCONHECIDO');
});

test('E7B-2 Motor de Conciliacao Cruzada e Radar PUC 1950/1959 (Bloco H, ECD I155, Anti-Duplo C170, Bloco K 01/02 e 1100/1500)', () => {
  const lote = buildMockLoteE7B();
  const blocoH = parseBlocoHEfdIcmsIpi(EFD_ICMS_IPI_SAMPLE, 'icms.txt');
  const blocoK = parseBlocoKEfdIcmsIpi(EFD_ICMS_IPI_SAMPLE, 'icms.txt');
  const ecd = parseEcdSaldosI155(ECD_SAMPLE, 'ecd.txt');
  const contribNov = parseEfdContribuicoesHistorica(EFD_CONTRIB_NOV_2026, 'contrib_112026.txt');
  const contribDez = parseEfdContribuicoesHistorica(EFD_CONTRIB_DEZ_2026, 'contrib_122026.txt');

  // 1. Bloco H x ERP
  const resH = conciliarBlocoH(lote, blocoH);
  assert.equal(resH.disponivel, true);
  assert.equal(resH.alertaDataInventario, null);
  const bySkuH = Object.fromEntries(resH.itens.map((i) => [i.codItem, i]));
  assert.equal(bySkuH['SKU-CONC'].status, 'CONCILIADO');
  assert.equal(bySkuH['SKU-DIV'].status, 'DIVERGENCIA_QUANTIDADE');
  assert.equal(bySkuH['SKU-TERC'].status, 'DIVERGENCIA_IND_PROP');
  assert.equal(bySkuH['SKU-SO-H'].status, 'SO_NO_BLOCO_H');
  assert.equal(bySkuH['ACAB-01'].status, 'SO_NO_ERP');

  // Alerta de data diferente de 31/12/2026
  const efdDataErrada = EFD_ICMS_IPI_SAMPLE.replace('|H005|31122026|', '|H005|01012027|');
  const resHDataErrada = conciliarBlocoH(lote, parseBlocoHEfdIcmsIpi(efdDataErrada));
  assert.ok(resHDataErrada.alertaDataInventario?.includes('2027-01-01'));

  // 2. ECD I155 x COD_CTA (não soma sintética 'S' 1.1.04.01 para evitar dupla contagem!)
  const resEcd = conciliarEcdI155(lote, ecd);
  assert.equal(resEcd.disponivel, true);
  assert.equal(resEcd.totalEcdEstoque, '20000.00'); // 17500 + 2500 (ignora 20000 sintética!)
  assert.equal(resEcd.totalLoteComCodCta, '18200.00'); // 5000 + 10000 + 2000 + 1200
  assert.equal(resEcd.totalLoteSemCodCta, '2000.00'); // SKU-TERC sem COD_CTA
  const contaSemCta = resEcd.contas.find((c) => c.status === 'SEM_VINCULO_COD_CTA');
  assert.ok(contaSemCta);
  assert.equal(contaSemCta.qtdItensSemCodCta, 1);

  // 3. Anti-Duplo Crédito (CST 50..56 em C170) + ADI RFB 10/2026 Simples Híbrido
  const resAntiDuplo = cruzarAntiDuploCreditoEfds(lote, [contribDez]);
  assert.equal(resAntiDuplo.disponivel, true);
  assert.equal(resAntiDuplo.qtdAlertasBloqueio, 1);
  assert.equal(resAntiDuplo.itens[0].codItem, 'SKU-CONC');
  assert.equal(resAntiDuplo.itens[0].tipoRisco, 'DUPLO_CREDITO_DIRECTO');
  assert.equal(resAntiDuplo.itens[0].vlSaldoCbsLote, '462.50'); // 5000 * 9.25%

  const loteSimplesHibrido = buildMockLoteE7B({
    lote: { regime_cbs_2027: 'SIMPLES_HIBRIDO_REGULAR' },
  });
  const resAdi10SemEfd = cruzarAntiDuploCreditoEfds(loteSimplesHibrido, []);
  assert.equal(resAdi10SemEfd.simplesHibridoAdi10Aplicavel, true);
  assert.equal(resAdi10SemEfd.qtdAlertasBloqueio, 0);

  // 4. Bloco K BOM (somente 01 MP e 02 EMBALAGEM; descarta 07 uso e consumo)
  const resK = gerarSugestoesComposicaoBlocoK(lote, blocoK);
  assert.equal(resK.disponivel, true);
  assert.equal(resK.qtdSugestoesValidas, 2); // MP-ACO (01) e EMB-CX (02)
  assert.equal(resK.qtdDescartadasNaoMpEmbalagem, 1); // CONS-USO (07)
  const mpSug = resK.sugestoes.find((s) => s.codItemMp === 'MP-ACO');
  // 2.5 un/acabado * 10 acabados * R$ 30 = R$ 750 sobre R$ 2.000 = 37.5000%
  assert.equal(mpSug?.fatorSugeridoPct, '37.5000');
  const consDescartado = resK.sugestoes.find((s) => s.codItemMp === 'CONS-USO');
  assert.equal(consDescartado?.aplicavelDiretamente, false);
  assert.ok(consDescartado?.motivoDescarte?.toLowerCase().includes('art. 609'));

  // 5. Radar PUC 1950/1959 (deduplica Nov/2026 vs Dez/2026 ficando 700,00 de PIS + 3200,00 de COFINS)
  const resPuc = analisarRadarPuc1950_1959([contribNov, contribDez]);
  assert.equal(resPuc.disponivel, true);
  assert.equal(resPuc.saldoPisRemanescente1100, '700.00');
  assert.equal(resPuc.saldoCofinsRemanescente1500, '3200.00');
  assert.equal(resPuc.saldoTotalGrupo100, '700.00');
  assert.equal(resPuc.saldoTotalGrupo200_300, '3200.00');
  assert.equal(resPuc.previas1950[0].grupoNatureza, 'GRUPO_100_TRIBUTADO_NAO_DESONERADO');
  assert.equal(resPuc.previas1950[1].grupoNatureza, 'GRUPO_200_300_DESONERADO_EXP');
  assert.ok(resPuc.fundamentoLegal.includes('2.355/2026'));

  // 6. Orquestração completa + Seção 6D HTML com escape XSS
  const completoRes = executarConciliacaoSpedCompleta({
    conciliacaoId: randomUUID(),
    executadoEm: '2027-01-15T10:00:00Z',
    responsavel: 'Perito <script>alert(1)</script> CRC',
    loteCompleto: lote,
    arquivosProcessados: [blocoH.identificacao, ecd.identificacao, contribDez.identificacao],
    blocoH,
    blocoK,
    ecd,
    efdsContribuicoes: [contribNov, contribDez],
  });
  lote.ultimaConciliacaoSped = completoRes;
  const html = gerarRelatorioExecutivoEstoqueHtml(lote);
  assert.ok(html.includes('6D. Conciliação SPED/ECD'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('E7B-3 Fluxo E2E PostgreSQL + API /conciliar-sped (FormData, JSON, Opt-in, 409 Bloqueado e 413)', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local obrigatório: ${health.erro || ''}`);

  let loteId = null;

  try {
    const resCriar = await postCriarLote(
      new Request('http://localhost/api/estoque-cbs/lotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresa_id: `emp-e7b-${randomUUID().slice(0, 8)}`,
          cnpj_matriz: '80815574000157',
          pa_competencia: '022027',
          tipo_escrit: '0',
          regime_cbs_2027: 'REGULAR',
          regime_irpj_2026: 'LUCRO_REAL',
          cod_inc_trib_2026: 1,
          metodo_custeio: 'PEPS',
          possui_custos_integrados: true,
          dt_inventario: '2026-12-31',
          dt_transmissao_prevista: '2027-03-15',
          usuario_responsavel: 'Tester E7B',
        }),
      })
    );
    assert.equal(resCriar.status, 201);
    const { lote } = await resCriar.json();
    loteId = lote.id;

    // Ingere itens: SKU-CONC (C170 duplo credito), SKU-TERC (IND_PROP=1 sem COD_CTA), SKU-TERC2 (IND_PROP=2 terceiros), ACAB-01 (04), MP-ACO (01)
    const csvErp = [
      'cnpj_estabelecimento;id_item_sku;descricao_item;ncm;tipo_item_sped;ind_prop;unidade_medida;quantidade;custo_unitario_irpj;custo_total_irpj;cod_cta;origem_aquisicao;tipo_fornecedor;chave_doc;regime_entrada_pis_cofins;doc_fiscal_idoneo',
      `80815574000157;SKU-CONC;Mercadoria Conciliada;17019900;00;0;UN;100;50.00;5000.00;1.1.04.01.001;NACIONAL;PJ_REGIME_NORMAL;${CHAVE_NFE_DUPLO_CREDITO};CUMULATIVO;true`,
      `80815574000157;SKU-TERC;Mercadoria Informante em Terceiros;84821010;00;0;UN;20;100.00;2000.00;;NACIONAL;PJ_REGIME_NORMAL;${CHAVE_NFE_LIMPA};CUMULATIVO;true`,
      `80815574000157;SKU-TERC2;Mercadoria Propriedade Terceiros;84821010;00;0;UN;15;100.00;1500.00;;NACIONAL;PJ_REGIME_NORMAL;${CHAVE_NFE_LIMPA};CUMULATIVO;true`,
      `80815574000157;ACAB-01;Produto Acabado Industrial;84834010;04;0;UN;10;200.00;2000.00;1.1.04.01.001;NACIONAL;PJ_REGIME_NORMAL;${CHAVE_NFE_LIMPA};CUMULATIVO;true`,
      `80815574000157;MP-ACO;Chapa de Aco Insumo;72085100;01;0;UN;40;30.00;1200.00;1.1.04.01.002;NACIONAL;PJ_REGIME_NORMAL;${CHAVE_NFE_LIMPA};CUMULATIVO;true`,
    ].join('\n');

    const resIng = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/ingerir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          csvText: csvErp,
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resIng.status, 200);
    const jsonIng = await resIng.json();
    assert.equal(jsonIng.carga.itensSalvos, 5);
    assert.equal(jsonIng.carga.parcelasSalvas, 5);

    // 0. UUID invalido -> 400 LOTE_ID_INVALIDO
    const resUuidInv = await postConciliarSped(
      new NextRequest('http://localhost/api/estoque-cbs/lotes/nao-e-uuid/conciliar-sped', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          arquivos: [{ nomeArquivo: 'ecd.txt', conteudo: ECD_SAMPLE }],
        }),
      }),
      { params: Promise.resolve({ id: 'nao-e-uuid' }) }
    );
    assert.equal(resUuidInv.status, 400);
    const jsonUuidInv = await resUuidInv.json();
    assert.equal(jsonUuidInv.codigo, 'LOTE_ID_INVALIDO');

    // 1. SPED inválido -> 400
    const resInv = await postConciliarSped(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/conciliar-sped`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          arquivos: [{ nomeArquivo: 'lixo.txt', conteudo: 'NAO_E_SPED' }],
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resInv.status, 400);

    // 2. Payload > 15MB -> 413
    const form413 = new FormData();
    const bigBytes = new Uint8Array(15 * 1024 * 1024 + 10);
    bigBytes[0] = 124; // '|'
    form413.append(
      'arquivos',
      new File([bigBytes], 'gigante.txt', { type: 'text/plain' })
    );
    const res413 = await postConciliarSped(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/conciliar-sped`, {
        method: 'POST',
        body: form413,
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(res413.status, 413);

    // 3. Execução multipart somente leitura (flags default false -> zero mutações nas parcelas)
    const formLeitura = new FormData();
    formLeitura.append(
      'arquivos',
      new File([Buffer.from(EFD_ICMS_IPI_SAMPLE, 'latin1')], 'icms_h_k.txt', {
        type: 'text/plain',
      })
    );
    formLeitura.append('arquivos', new File([ECD_SAMPLE], 'ecd.txt', { type: 'text/plain' }));
    formLeitura.append(
      'arquivos',
      new File([EFD_CONTRIB_DEZ_2026], 'contrib.txt', { type: 'text/plain' })
    );
    formLeitura.append('opcoes', JSON.stringify({ responsavel: 'Auditor Somente Leitura' }));

    const resSomenteLeitura = await postConciliarSped(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/conciliar-sped`, {
        method: 'POST',
        body: formLeitura,
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resSomenteLeitura.status, 200);
    const jsonLeitura = await resSomenteLeitura.json();
    assert.equal(jsonLeitura.sucesso, true);
    assert.equal(jsonLeitura.conciliacao.aplicacoes.bloqueiosAntiDuploCreditoAplicados, 0);
    assert.equal(jsonLeitura.conciliacao.aplicacoes.parcelasEnriquecidasBlocoH, 0);
    assert.equal(jsonLeitura.conciliacao.aplicacoes.composicoesBlocoKAplicadas, 0);
    assert.equal(jsonLeitura.loteCompleto.composicoes.length, 0);
    assert.ok(jsonLeitura.loteCompleto.ultimaConciliacaoSped);

    // 4. Execução JSON com todas as mutações opt-in + reapurarAposConciliar = true
    const resOptIn = await postConciliarSped(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/conciliar-sped`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          arquivos: [
            { nomeArquivo: 'icms_h_k.txt', conteudo: EFD_ICMS_IPI_SAMPLE },
            { nomeArquivo: 'ecd.txt', conteudo: ECD_SAMPLE },
            { nomeArquivo: 'contrib.txt', conteudo: EFD_CONTRIB_DEZ_2026 },
          ],
          opcoes: {
            aplicarBloqueioAntiDuploCredito: true,
            aplicarEnriquecimentoBlocoHErp: true,
            aplicarSugestoesBlocoK: true,
            reapurarAposConciliar: true,
            responsavel: 'Perito Opt-In E7B',
          },
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resOptIn.status, 200);
    const jsonOptIn = await resOptIn.json();
    assert.ok(jsonOptIn.conciliacao.aplicacoes.bloqueiosAntiDuploCreditoAplicados >= 1);
    assert.ok(jsonOptIn.conciliacao.aplicacoes.parcelasEnriquecidasBlocoH >= 1);
    assert.ok(jsonOptIn.conciliacao.aplicacoes.composicoesBlocoKAplicadas >= 1);
    assert.equal(jsonOptIn.conciliacao.aplicacoes.reapuracaoExecutada, true);
    assert.ok(jsonOptIn.apuracao, 'Deve retornar apuração recalculada quando reapurarAposConciliar=true');

    const lotePosOptIn = await obterLoteEstoqueCbs(loteId);
    assert.ok(lotePosOptIn.composicoes.length >= 1, 'Bloco K BOM deve persistir em composicoes');
    const compMpAco = lotePosOptIn.composicoes.find((c) =>
      String(c.descricao_componente).startsWith('MP-ACO')
    );
    assert.ok(compMpAco, 'Composição MP-ACO deve estar persistida');
    assert.equal(
      Number(compMpAco.custo_empregado).toFixed(2),
      '750.00',
      'Custo BOM persistido deve considerar a quantidade total do acabado (2.5 * 10 * 30 = 750.00)'
    );
    const parcConcDb = lotePosOptIn.parcelas.find((p) => {
      const it = lotePosOptIn.itens.find((i) => i.id === p.inventario_item_id);
      return it?.id_item_sku === 'SKU-CONC';
    });
    assert.equal(parcConcDb?.regime_entrada_pis_cofins, 'NAO_CUMULATIVO');
    assert.equal(parcConcDb?.status_elegibilidade, 'INELEGIVEL');

    const itemTercDb = lotePosOptIn.itens.find((i) => i.id_item_sku === 'SKU-TERC');
    assert.equal(Number(itemTercDb.ind_prop), 1, 'SKU-TERC enriquecido com IND_PROP=1 do Bloco H');
    assert.equal(itemTercDb.cod_cta, '1.1.04.01.001');
    const parcTerc1 = lotePosOptIn.parcelas.find((p) => p.inventario_item_id === itemTercDb.id);
    assert.notEqual(
      parcTerc1?.motivo_classificacao,
      'ESTOQUE_TERCEIROS_IND_PROP_2_BLOCO_H',
      'IND_PROP=1 (informante em terceiros) não deve sofrer glosa automática de IND_PROP=2'
    );

    const itemTerc2Db = lotePosOptIn.itens.find((i) => i.id_item_sku === 'SKU-TERC2');
    assert.equal(Number(itemTerc2Db.ind_prop), 2, 'SKU-TERC2 enriquecido com IND_PROP=2 do Bloco H');
    const parcTerc2 = lotePosOptIn.parcelas.find((p) => p.inventario_item_id === itemTerc2Db.id);
    assert.equal(parcTerc2?.status_elegibilidade, 'INELEGIVEL');
    assert.equal(parcTerc2?.motivo_classificacao, 'ESTOQUE_TERCEIROS_IND_PROP_2_BLOCO_H');

    // Apura se necessário e aprova lote para validar trava HTTP 409 CONFLITO_LOTE_BLOQUEADO
    await postApurarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/apurar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ usuario_responsavel: 'Perito Aprovador' }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    await aprovarLoteEstoqueCbs(loteId, {
      aprovado_por: 'Contador Aprovador',
    });

    // Diagnóstico somente leitura em lote APROVADO funciona (200)
    const resDiagAprovado = await postConciliarSped(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/conciliar-sped`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          arquivos: [{ nomeArquivo: 'ecd.txt', conteudo: ECD_SAMPLE }],
          opcoes: { responsavel: 'Auditor Diagnostico' },
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resDiagAprovado.status, 200);

    // Qualquer flag mutante em lote APROVADO (inclusive reapurarAposConciliar) retorna HTTP 409
    const resBloqueado = await postConciliarSped(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/conciliar-sped`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          arquivos: [{ nomeArquivo: 'ecd.txt', conteudo: ECD_SAMPLE }],
          opcoes: { reapurarAposConciliar: true },
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resBloqueado.status, 409);
    const jsonBloq = await resBloqueado.json();
    assert.equal(jsonBloq.codigo, 'CONFLITO_LOTE_BLOQUEADO');
  } finally {
    if (loteId) {
      await excluirLoteEstoqueCbs(loteId, {
        permitirExclusaoBloqueadoParaLimpezaTeste: true,
      }).catch(() => {});
    }
    await closeDbPoolForTests();
  }
});

test('E7B-4 UI JSDOM EstoqueConciliacaoSpedPanel (WCAG AA labels, sub-abas, lote bloqueado, zero act warnings)', async () => {
  const React = (await import('react')).default;
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const EstoqueConciliacaoSpedPanel = (
    await import('../components/estoque-cbs/EstoqueConciliacaoSpedPanel.tsx')
  ).default;

  const loteMock = buildMockLoteE7B();
  const concRes = executarConciliacaoSpedCompleta({
    conciliacaoId: randomUUID(),
    executadoEm: '2027-01-15T12:00:00Z',
    responsavel: 'Contador UI Test',
    loteCompleto: loteMock,
    arquivosProcessados: [
      detectarTipoArquivoSped(EFD_ICMS_IPI_SAMPLE, 'icms.txt'),
      detectarTipoArquivoSped(ECD_SAMPLE, 'ecd.txt'),
      detectarTipoArquivoSped(EFD_CONTRIB_DEZ_2026, 'contrib.txt'),
    ],
    blocoH: parseBlocoHEfdIcmsIpi(EFD_ICMS_IPI_SAMPLE, 'icms.txt'),
    blocoK: parseBlocoKEfdIcmsIpi(EFD_ICMS_IPI_SAMPLE, 'icms.txt'),
    ecd: parseEcdSaldosI155(ECD_SAMPLE, 'ecd.txt'),
    efdsContribuicoes: [parseEfdContribuicoesHistorica(EFD_CONTRIB_DEZ_2026, 'contrib.txt')],
  });
  loteMock.ultimaConciliacaoSped = concRes;

  const dom = new JSDOM('<!doctype html><html><body><div id="e7b-root"></div></body></html>', {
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
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLButtonElement: g.HTMLButtonElement,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    Node: g.Node,
    Text: g.Text,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  for (const k of ['HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'Node', 'Text']) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map((a) => String(a)).join(' ');
    if (msg.includes('not wrapped in act')) actWarnings.push(msg);
  };

  try {
    const host = w.document.getElementById('e7b-root');
    const root = createRoot(host);
    const estadoStub = {
      loteAtivoId: loteMock.lote.id,
      loteCompleto: loteMock,
      ultimaConciliacaoSped: concRes,
      acaoEmAndamento: null,
      conciliarArquivosSped: async () => ({ sucesso: true }),
    };

    await act(async () => {
      root.render(React.createElement(EstoqueConciliacaoSpedPanel, { estado: estadoStub }));
    });

    // Verifica acessibilidade de labels e roles
    const controles = [...host.querySelectorAll('input, select')];
    assert.ok(controles.length >= 6);
    for (const ctrl of controles) {
      const id = ctrl.getAttribute('id');
      assert.ok(id && host.querySelector(`label[for="${id}"]`), `Input sem label[for]: ${ctrl.outerHTML}`);
    }

    const tabs = [...host.querySelectorAll('[role="tab"]')];
    assert.equal(tabs.length, 5);

    const tabList = host.querySelector('[role="tablist"]');
    await act(async () => {
      tabList.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
    assert.equal(tabs[1].getAttribute('tabindex'), '0');
    assert.equal(tabs[0].getAttribute('tabindex'), '-1');
    const tabpanel = host.querySelector('[role="tabpanel"]');
    assert.ok(tabpanel);
    assert.equal(tabpanel.getAttribute('aria-labelledby'), tabs[1].getAttribute('id'));

    await act(async () => {
      tabList.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    assert.equal(tabs[4].getAttribute('aria-selected'), 'true');

    await act(async () => {
      tabList.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true');

    for (let i = 0; i < tabs.length; i++) {
      await act(async () => {
        tabs[i].dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      });
      assert.equal(tabs[i].getAttribute('aria-selected'), 'true');
      const ths = [...host.querySelectorAll('th')];
      for (const th of ths) {
        assert.equal(th.getAttribute('scope'), 'col');
      }
    }
    assert.ok(host.textContent.includes('IN RFB nº 2.355/2026'));

    // Lote APROVADO desabilita checkboxes de mutação e exibe banner informativo
    const loteAprovadoMock = { ...loteMock, lote: { ...loteMock.lote, status_lote: 'APROVADO' } };
    await act(async () => {
      root.render(
        React.createElement(EstoqueConciliacaoSpedPanel, {
          estado: { ...estadoStub, loteCompleto: loteAprovadoMock },
        })
      );
    });
    const chks = [...host.querySelectorAll('input[type="checkbox"]')];
    assert.equal(chks.length, 4);
    for (const chk of chks) {
      assert.equal(chk.disabled, true);
    }
    assert.ok(host.textContent.includes('Mutações automáticas sobre parcelas/composições estão bloqueadas'));

    await act(async () => {
      root.unmount();
    });
    assert.equal(actWarnings.length, 0, `Zero avisos act(): ${actWarnings.join(' | ')}`);
  } finally {
    console.error = prev.consoleError;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    g.window = prev.window;
    g.document = prev.document;
    Object.defineProperty(g, 'navigator', { value: prev.navigator, writable: true, configurable: true });
    for (const k of ['HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'Node', 'Text']) {
      g[k] = prev[k];
    }
  }
});

test('E7B-5 Governanca (DEP-1 zero node:*, zero Ollama/LLM, CreditoEstoqueCbs < 250 linhas)', async () => {
  const orqSrc = await fs.readFile('components/CreditoEstoqueCbs.tsx', 'utf8');
  const linhas = orqSrc.split('\n').length;
  assert.ok(linhas < 250, `CreditoEstoqueCbs.tsx deve ter < 250 linhas (atual: ${linhas})`);

  const arquivosDep1 = [
    'lib/types/credito-estoque.ts',
    'lib/fiscal/parsers-sped-estoque.ts',
    'lib/fiscal/conciliacao-sped-estoque.ts',
    'lib/fiscal/relatorio-estoque-html.ts',
    'components/estoque-cbs/EstoqueConciliacaoSpedPanel.tsx',
    'components/estoque-cbs/EstoqueSaneamentoPanel.tsx',
    'components/estoque-cbs/useCreditoEstoqueEstado.ts',
    'components/CreditoEstoqueCbs.tsx',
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

  for (const arqServer of [
    'lib/db/estoque-cbs-repository.ts',
    'app/api/estoque-cbs/lotes/[id]/conciliar-sped/route.ts',
  ]) {
    const src = await fs.readFile(arqServer, 'utf8');
    assert.equal(regexLlm.test(src), false, `${arqServer} não pode referenciar motores LLM`);
  }
});
