import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import {
  codificarLatin1Seguro,
  gerarIntegracaoSpedF150,
} from '../lib/fiscal/exportador-efd-f150.ts';
import { gerarRelatorioExecutivoEstoqueHtml } from '../lib/fiscal/relatorio-estoque-html.ts';
import { LocalWormEstoqueDossieStorage, DossiePathInvalidoError } from '../lib/integracoes/estoque-cbs-dossie-storage.ts';
import { checkDatabaseHealth, closeDbPoolForTests } from '../lib/db/client.ts';
import { excluirLoteEstoqueCbs } from '../lib/db/estoque-cbs-repository.ts';

import { POST as postCriarLote } from '../app/api/estoque-cbs/lotes/route.ts';
import { DELETE as deleteLoteById } from '../app/api/estoque-cbs/lotes/[id]/route.ts';
import { POST as postIngerirLote } from '../app/api/estoque-cbs/lotes/[id]/ingerir/route.ts';
import { POST as postApurarLote } from '../app/api/estoque-cbs/lotes/[id]/apurar/route.ts';
import { POST as postAprovarLote } from '../app/api/estoque-cbs/lotes/[id]/aprovar/route.ts';
import { GET as getSpedLote } from '../app/api/estoque-cbs/lotes/[id]/sped/route.ts';
import { GET as getRelatorioLote } from '../app/api/estoque-cbs/lotes/[id]/relatorio/route.ts';
import { POST as postGerarDossie, GET as getBaixarDossie } from '../app/api/estoque-cbs/lotes/[id]/dossie/route.ts';
import { GET as getGestao12x, POST as postGestao12x } from '../app/api/estoque-cbs/lotes/[id]/gestao-12x/route.ts';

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

test('EST-E5-1 Adaptador SPED Modo A (F010/F150/F159, deltas 0500/1010/1020, CRLF, ISO-8859-1, AD_REM, sem |1980|)', () => {
  const res = gerarIntegracaoSpedF150({
    lote: {
      cnpj_matriz: '80.815.574/0001-57',
      pa_competencia: '022027',
      tipo_escrit: '0',
      ja_transmitiu_f150: false,
    },
    estabelecimentos: [
      { id: 'est-1', cnpj_estabelecimento: '80815574000157' },
    ],
    processos: [
      {
        num_proc: '00011122220264047000',
        ind_proc: '1',
        transito_em_julgado: false,
      },
      {
        num_proc: '00033344420254047000',
        ind_proc: '1',
        transito_em_julgado: true,
        id_sec_jud: 'JFPR',
        id_vara: '01',
        dt_transito_em_julgado: '2026-10-05',
      },
      {
        num_proc: '10980000123202611',
        ind_proc: '3',
        transito_em_julgado: false,
        dt_sent_adm: '2026-11-20',
      },
    ],
    agrupamentosF150: [
      {
        estabelecimento_id: 'est-1',
        desc_est: '1',
        modalidade_aliquota: 'AD_VALOREM',
        cod_cta: '1.1.04|01\nTESTE',
        cst_pis: '50',
        aliq_pis: '1.6500',
        cst_cofins: '50',
        aliq_cofins: '7.6000',
        vl_tot_est: '12000.00',
        est_imp: '0.00',
        vl_bc_est: '12000.00',
        vl_bc_men_est: '1000.00',
        vl_cred_pis: '16.50',
        vl_cred_cofins: '76.00',
        processos_f159: [
          { num_proc: '00011122220264047000', ind_proc: '1', transito_em_julgado: false },
          { num_proc: '00033344420254047000', ind_proc: '1', transito_em_julgado: true },
          { num_proc: '10980000123202611', ind_proc: '3', transito_em_julgado: false },
        ],
      },
      {
        estabelecimento_id: 'est-1',
        desc_est: '21',
        modalidade_aliquota: 'AD_REM',
        cod_cta: '1.1.04.02',
        cst_pis: '50',
        aliq_pis: '0.2000',
        cst_cofins: '50',
        aliq_cofins: '0.9000',
        vl_tot_est: '2400.00',
        est_imp: '0.00',
        vl_bc_est: '2400.00',
        vl_bc_men_est: '200.00',
        vl_cred_pis: '40.00',
        vl_cred_cofins: '180.00',
      },
    ],
  });

  assert.equal(res.ok, true, `Erros inesperados: ${res.errosValidacao.join('; ')}`);
  assert.ok(res.txtConteudo.includes('\r\n'), 'Deve usar CRLF');
  assert.equal(res.txtConteudo.includes('|1980|'), false, 'TXT NUNCA pode conter registro |1980|');
  assert.ok(res.espelho1980.linhaEspelho.startsWith('|1980|18|'));

  const linhas = res.txtConteudo.trimEnd().split('\r\n');
  assert.equal(linhas[0], '|F010|80815574000157|');

  const linhasF150 = linhas.filter((l) => l.startsWith('|F150|'));
  assert.equal(linhasF150.length, 2);
  for (const lf of linhasF150) {
    // Entre o pipe inicial e final há exatamente 14 campos
    const campos = lf.slice(1, -1).split('|');
    assert.equal(campos.length, 14, `F150 deve ter exatamente 14 campos: ${lf}`);
    assert.equal(campos[1], '18');
  }
  assert.ok(linhasF150[0].includes('|1.1.04 01 TESTE|'), 'Pipe e quebra de linha devem ser sanitizados');

  const linhasF159 = linhas.filter((l) => l.startsWith('|F159|'));
  assert.equal(linhasF159.length, 2, 'Processo judicial sem trânsito deve ser omitido do F159');
  assert.ok(linhasF159.some((l) => l === '|F159|00033344420254047000|1|'));
  assert.ok(linhasF159.some((l) => l === '|F159|10980000123202611|3|'));
  assert.equal(res.processosOmitidosSemTransito.includes('00011122220264047000'), true);

  assert.equal(res.resumoLinhas.total0500, 2);
  assert.equal(res.resumoLinhas.total1010, 1);
  assert.equal(res.resumoLinhas.total1020, 1);

  // Validação ISO-8859-1 determinística
  const latin1 = codificarLatin1Seguro('Crédito — Teste “Portela” €');
  assert.ok(latin1 instanceof Uint8Array);
  assert.equal(Buffer.from(latin1).toString('latin1'), 'Crédito - Teste "Portela" EUR');

  // Rejeição fail-fast para PA fora de 012027..062027 e VL_BC_EST == 0
  const falha = gerarIntegracaoSpedF150({
    lote: { cnpj_matriz: '80815574000157', pa_competencia: '072027', tipo_escrit: '0' },
    estabelecimentos: [{ id: 'e1', cnpj_estabelecimento: '80815574000157' }],
    agrupamentosF150: [
      {
        estabelecimento_id: 'e1',
        desc_est: '1',
        cst_pis: '50',
        aliq_pis: '1.65',
        cst_cofins: '50',
        aliq_cofins: '7.60',
        vl_tot_est: '100.00',
        est_imp: '100.00',
        vl_bc_est: '0.00',
        vl_bc_men_est: '0.00',
        vl_cred_pis: '0.00',
        vl_cred_cofins: '0.00',
      },
    ],
  });
  assert.equal(falha.ok, false);
  assert.ok(falha.errosValidacao.some((e) => e.includes('012027 a 062027')));
  assert.ok(falha.errosValidacao.some((e) => e.includes('VL_BC_EST igual ou inferior a 0,00')));
});

test('EST-E5-2 Relatorio Executivo HTML: protecao XSS, terminologia CTN Art. 150 e segregacao AD_VALOREM x AD_REM', () => {
  const payloadXss = 'Item <script>alert(1)</script> "Aspas" \'Simples\'';
  const html = gerarRelatorioExecutivoEstoqueHtml({
    lote: {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      empresa_id: 'emp-html',
      cnpj_matriz: '12ABC345000199',
      pa_competencia: '032027',
      tipo_escrit: '0',
      num_rec_anterior: null,
      regime_cbs_2027: 'REGULAR',
      regime_irpj_2026: 'LUCRO_REAL',
      cod_inc_trib_2026: 1,
      metodo_custeio: 'CUSTO_MEDIO',
      possui_custos_integrados: true,
      dt_inventario: '2026-12-31',
      dt_transmissao_prevista: '2027-04-10',
      dt_transmissao_efetiva: null,
      ja_transmitiu_f150: false,
      status_lote: 'APURADO',
      versao_normas: '2.0.0-normativo',
      rfb_sqlite_sha256: 'hash-rfb-sqlite',
      content_hash_sha256: 'hash-conteudo-lote',
      credito_legal_total: '1125.00',
      credito_escriturado_total: '1124.88',
      diferenca_arredondamento: '0.12',
      credito_contingente_judicial: '40.00',
      aprovado_por: 'Auditor <img src=x onerror=alert(2)>',
      aprovado_em: '2027-03-05T12:00:00Z',
      created_at: '2027-02-01T00:00:00Z',
      updated_at: '2027-03-05T12:00:00Z',
    },
    estabelecimentos: [{ id: 'est-1', cnpj_estabelecimento: '12ABC345000199' }],
    itens: [
      { id: 'it-1', id_item_sku: 'SKU-XSS', descricao_item: payloadXss, custo_total_irpj: '1000.00' },
    ],
    parcelas: [
      {
        id: 'p-1',
        inventario_item_id: 'it-1',
        custo_irpj_parcela: '1000.00',
        doc_fiscal_idoneo: false,
        status_elegibilidade: 'PENDENTE_ANALISE',
        motivo_classificacao: 'PENDENTE_DOC_FISCAL',
        regra_id_aplicada: 'CBS_EST_005',
      },
    ],
    detalhesImportacao: [],
    composicoes: [],
    processos: [
      { num_proc: '00099988820264047000', ind_proc: '1', transito_em_julgado: false, desc_dec_jud: 'Mandado' },
    ],
    eventos: [],
    agrupamentosF150: [
      {
        estabelecimento_id: 'est-1',
        desc_est: '1',
        modalidade_aliquota: 'AD_VALOREM',
        unidade_medida_grupo: 'BRL',
        cod_cta: '1.1.04',
        cst_pis: '50',
        aliq_pis: '1.65',
        cst_cofins: '50',
        aliq_cofins: '7.60',
        vl_tot_est: '10000.00',
        est_imp: '0.00',
        vl_bc_est: '10000.00',
        vl_bc_men_est: '833.33',
        vl_cred_pis: '13.75',
        vl_cred_cofins: '63.33',
        credito_legal_apurado: '925.00',
        credito_escriturado: '924.96',
        diferenca_arredondamento: '0.04',
      },
      {
        estabelecimento_id: 'est-1',
        desc_est: '21',
        modalidade_aliquota: 'AD_REM',
        unidade_medida_grupo: 'L',
        cod_cta: '1.1.04',
        cst_pis: '50',
        aliq_pis: '0.20',
        cst_cofins: '50',
        aliq_cofins: '0.80',
        vl_tot_est: '240.00',
        est_imp: '0.00',
        vl_bc_est: '240.00',
        vl_bc_men_est: '20.00',
        vl_cred_pis: '4.00',
        vl_cred_cofins: '16.00',
        credito_legal_apurado: '240.00',
        credito_escriturado: '240.00',
        diferenca_arredondamento: '0.00',
      },
    ],
    memorias: [],
    cronograma12x: [
      {
        numero_parcela: 1,
        competencia: '042027',
        valor_parcela: '93.74',
        valor_utilizado: '0.00',
        valor_estornado: '0.00',
        saldo_disponivel_acumulado: '0.00',
        status_parcela: 'NAO_APROPRIADO',
      },
    ],
    movimentacoes: [],
    auditoriaLog: [],
  });

  // 1. Zero XSS bruto
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('<img src=x'), false);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&quot;Aspas&quot;'));
  assert.ok(html.includes('&#39;Simples&#39;') || html.includes('&#x27;Simples&#x27;'));

  // 2. Terminologia CTN Art. 150 (nunca chamar o crédito de "homologado")
  assert.ok(html.includes('Crédito Total Apurado/Declarado (sujeito à homologação — CTN Art. 150)'));
  assert.equal(/\bhomologado\b/i.test(html), false, 'Relatório não deve usar o termo "homologado"');

  // 3. Segregação AD_VALOREM vs AD_REM + vedação a ressarcimento + omissão F159
  assert.ok(html.includes('Bloco A — Estoque AD_VALOREM'));
  assert.ok(html.includes('Bloco B — Importações AD_REM'));
  assert.ok(html.includes('vedado o ressarcimento em espécie'));
  assert.ok(html.includes('Crédito Potencial Recuperável'));
  assert.ok(html.includes('Créditos Contingentes em Discussão Judicial'));
  assert.ok(html.includes('omitiu o Registro <code>F159</code>'));
});

test('EST-E5-3 Seguranca WORM Storage contra Path Traversal', async () => {
  const storage = new LocalWormEstoqueDossieStorage();
  await assert.rejects(
    () =>
      storage.obterDossieWorm(
        '../../etc/passwd',
        '11111111-2222-4333-8444-555555555555'
      ),
    DossiePathInvalidoError
  );
  await assert.rejects(
    () =>
      storage.obterDossieWorm(
        '80815574000157',
        '../not-a-uuid'
      ),
    DossiePathInvalidoError
  );
});

test('EST-E5-4 Fluxo E2E completo (criar -> ingerir -> apurar -> aprovar -> sped -> relatorio -> dossie WORM -> gestao 12x & Art. 611)', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local deve estar ativo: ${health.erro || ''}`);

  let loteIdCriado = null;
  const cnpjTeste = '80815574000157';
  const empresaTesteId = `emp-e5-e2e-${randomUUID().slice(0, 8)}`;

  try {
    // 1. Criar lote
    const resCriar = await postCriarLote(
      new Request('http://localhost/api/estoque-cbs/lotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresa_id: empresaTesteId,
          cnpj_matriz: cnpjTeste,
          pa_competencia: '022027',
          tipo_escrit: '0',
          regime_cbs_2027: 'REGULAR',
          regime_irpj_2026: 'LUCRO_REAL',
          cod_inc_trib_2026: 1,
          metodo_custeio: 'PEPS',
          dt_inventario: '2026-12-31',
          dt_transmissao_prevista: '2027-03-15',
        }),
      })
    );
    assert.equal(resCriar.status, 201);
    loteIdCriado = (await resCriar.json()).lote.id;

    // 2. Ingestão CSV + XML idôneo
    const chaveEnt = gerarChaveNfeMod11('4126100084260200027755004000403300104784635');
    const csvIngestao = [
      'id_item_sku;descricao_item;ncm;tipo_item_sped;unidade_medida;quantidade;custo_total_irpj;origem_aquisicao;regime_entrada_pis_cofins;chave_doc;cod_cta',
      `SKU-E5-01;Produto <script>alert(1)</script> E5;84821010;00;UN;100;12000,00;NACIONAL;NAO_CUMULATIVO;${chaveEnt};1.1.04.01.001`,
    ].join('\n');
    const xmlEnt = `<nfeProc><NFe><infNFe Id="NFe${chaveEnt}"><ide><dhEmi>2026-11-10T10:00:00-03:00</dhEmi></ide><emit><CNPJ>11222333000181</CNPJ><CRT>3</CRT></emit><det nItem="1"><prod><cProd>SKU-E5-01</cProd><xProd>Produto E5</xProd><NCM>84821010</NCM><CFOP>1102</CFOP><qCom>100</qCom><vProd>12000.00</vProd></prod></det><total><ICMSTot><vProd>12000.00</vProd></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat><chNFe>${chaveEnt}</chNFe></infProt></protNFe></nfeProc>`;

    const resIng = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/ingerir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          csvText: csvIngestao,
          xmls: [xmlEnt],
          reconstruirParcelasPorXml: true,
        }),
      }),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resIng.status, 200);

    // 3. Apurar lote
    const resApur = await postApurarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/apurar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resApur.status, 200);
    const jsonApur = await resApur.json();
    // 12000 * 9.25% = 1110.00 => 12 parcelas de 92.50
    assert.equal(jsonApur.resumo.credito_escriturado_total, '1110.00');

    // 4. Aprovar o lote para emissão fiscal (pré-transmissão)
    const resAprov = await postAprovarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/aprovar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          aprovado_por: 'Contador Responsável E5',
        }),
      }),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resAprov.status, 200);
    const jsonAprov = await resAprov.json();
    assert.equal(jsonAprov.lote.status_lote, 'APROVADO');

    // 5. GET /sped (TXT Latin-1 sem |1980| e ?format=json com espelho 1980)
    const resSpedTxt = await getSpedLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/sped`),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resSpedTxt.status, 200);
    assert.match(resSpedTxt.headers.get('content-type') ?? '', /iso-8859-1/i);
    const bufSped = Buffer.from(await resSpedTxt.arrayBuffer());
    const strSped = bufSped.toString('latin1');
    assert.ok(strSped.includes('|F150|18|'));
    assert.equal(strSped.includes('|1980|'), false);

    const resSpedJson = await getSpedLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/sped?format=json`),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resSpedJson.status, 200);
    const jsonSped = await resSpedJson.json();
    assert.equal(jsonSped.espelho1980.vlCredCbsEstoque, '1110.00');

    // 6. GET /relatorio (CSP rígido + XSS escapado + CTN Art. 150)
    const resRel = await getRelatorioLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/relatorio`),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resRel.status, 200);
    assert.equal(resRel.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'");
    const htmlRel = await resRel.text();
    assert.equal(htmlRel.includes('<script>alert(1)</script>'), false);
    assert.ok(htmlRel.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(htmlRel.includes('CTN Art. 150'));

    // 7. POST /dossie (201 WORM + 409 em duplicata) e GET /dossie (ZIP PK\x03\x04)
    const resDossie1 = await postGerarDossie(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/dossie`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ responsavelTecnico: 'Perito Contador E5', crcResponsavel: 'PR-000123/O' }),
      }),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    const jsonDossie1 = await resDossie1.json();
    assert.equal(resDossie1.status, 201, `POST /dossie falhou: ${JSON.stringify(jsonDossie1)}`);
    assert.equal(jsonDossie1.dossie.caminhoAbsolutoZip, undefined, 'caminhoAbsolutoZip não deve vazar no payload HTTP');
    assert.ok(existsSync(join(process.cwd(), jsonDossie1.dossie.caminhoRelativoZip)));

    const resDossieDup = await postGerarDossie(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/dossie`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resDossieDup.status, 409, 'Segunda gravação com mesmo hash deve ser bloqueada (WORM)');

    const resDossieZip = await getBaixarDossie(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/dossie`),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resDossieZip.status, 200);
    assert.equal(resDossieZip.headers.get('content-type'), 'application/zip');
    assert.equal(
      resDossieZip.headers.get('x-content-hash-sha256'),
      jsonDossie1.dossie.contentHashSha256
    );
    const zipBytes = new Uint8Array(await resDossieZip.arrayBuffer());
    assert.equal(zipBytes[0], 0x50); // P
    assert.equal(zipBytes[1], 0x4b); // K
    assert.equal(zipBytes[2], 0x03);
    assert.equal(zipBytes[3], 0x04);

    // 7b. Registrar transmissão F150 e confirmar trava de unicidade no SPED sem retificação
    const resTrans = await postAprovarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/aprovar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          aprovado_por: 'Contador Responsável E5',
          ja_transmitiu_f150: true,
          dt_transmissao_efetiva: '2027-03-15T14:00:00Z',
        }),
      }),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resTrans.status, 200);
    const jsonTrans = await resTrans.json();
    assert.equal(jsonTrans.lote.status_lote, 'TRANSMITIDO');

    const resSpedUnicidade = await getSpedLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/sped`),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resSpedUnicidade.status, 409, 'Lote transmitido sem retificadora deve bloquear nova exportação F150');

    // 8. Gestão 12x (9 estados + utilização parcial com transporte + estorno Art. 611)
    const resGest0 = await getGestao12x(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/gestao-12x`),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resGest0.status, 200);
    const jsonGest0 = await resGest0.json();
    assert.equal(jsonGest0.resumo9Estados.APURADO, '1110.00');
    assert.equal(jsonGest0.resumo9Estados.DECLARADO, '1110.00');

    // Parcela 1 = 92.50, utiliza 50.00 -> saldo acumulado transportado = 42.50
    const resUtil1 = await postGestao12x(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/gestao-12x`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          acao: 'REGISTRAR_UTILIZACAO',
          numero_parcela: 1,
          valor_utilizado: '50.00',
        }),
      }),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resUtil1.status, 200);
    const jsonUtil1 = await resUtil1.json();
    assert.equal(jsonUtil1.resultado.saldo_disponivel_pos_lancamento, '42.50');
    assert.equal(jsonUtil1.gestao.resumo9Estados.UTILIZADO, '50.00');
    assert.equal(jsonUtil1.gestao.resumo9Estados.DISPONIVEL, '42.50');

    // Estorno pós-envio Art. 611 sobre devolução fiscal de R$ 1.000,00 @ 9,25% = R$ 92,50
    const resEstorno = await postGestao12x(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteIdCriado}/gestao-12x`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          acao: 'REGISTRAR_ESTORNO_POS_ENVIO',
          tipo_evento: 'DEV_COMPRA',
          dt_hora_evento: '2027-04-20T09:30:00Z',
          quantidade_evento: '10',
          valor_fiscal_evento: '1000.00',
          aliquota_efetiva_pct: '9.25',
        }),
      }),
      { params: Promise.resolve({ id: loteIdCriado }) }
    );
    assert.equal(resEstorno.status, 200);
    const jsonEstorno = await resEstorno.json();
    assert.equal(jsonEstorno.resultado.credito_afetado, '92.50');
    assert.equal(jsonEstorno.gestao.resumo9Estados.ESTORNADO, '92.50');
    assert.equal(jsonEstorno.gestao.eventosPosEnvio.length, 1);
  } finally {
    if (loteIdCriado) {
      await excluirLoteEstoqueCbs(loteIdCriado, {
        permitirExclusaoBloqueadoParaLimpezaTeste: true,
      }).catch(() => {});

      // Limpeza restrita exclusivamente ao diretório sintético deste teste WORM
      const dirCnpjTeste = join(process.cwd(), 'data', 'dossies-estoque', cnpjTeste);
      const dirSintetico = join(dirCnpjTeste, loteIdCriado);
      if (existsSync(dirSintetico)) {
        const files = await fs.readdir(dirSintetico);
        for (const f of files) {
          await fs.chmod(join(dirSintetico, f), 0o666).catch(() => {});
        }
        await fs.rm(dirSintetico, { recursive: true, force: true }).catch(() => {});
        const rem = await fs.readdir(dirCnpjTeste).catch(() => ['keep']);
        if (rem.length === 0) {
          await fs.rmdir(dirCnpjTeste).catch(() => {});
        }
      }
    }
    await closeDbPoolForTests();
  }
});

test('EST-E5-5 Fronteira DEP-1 e ZERO referencias a motores LLM nos novos modulos E5', async () => {
  const arquivosDep1 = [
    'lib/fiscal/exportador-efd-f150.ts',
    'lib/fiscal/relatorio-estoque-html.ts',
  ];

  for (const arq of arquivosDep1) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(
      /(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src),
      false,
      `${arq} viola DEP-1 ao importar node:*`
    );
  }

  const arquivosE5 = [
    ...arquivosDep1,
    'lib/integracoes/estoque-cbs-dossie-storage.ts',
    'lib/integracoes/estoque-cbs-python-runner.ts',
    'lib/db/estoque-cbs-repository.ts',
    'scripts/estoque_cbs_dossie.py',
    'scripts/estoque_cbs_worker.py',
    'app/api/estoque-cbs/lotes/[id]/aprovar/route.ts',
    'app/api/estoque-cbs/lotes/[id]/sped/route.ts',
    'app/api/estoque-cbs/lotes/[id]/relatorio/route.ts',
    'app/api/estoque-cbs/lotes/[id]/dossie/route.ts',
    'app/api/estoque-cbs/lotes/[id]/gestao-12x/route.ts',
  ];

  const regexLlmProibido = new RegExp('oll' + 'ama|@google/genai|GoogleGenAI|\\bgenerativelanguage\\b', 'i');
  for (const arq of arquivosE5) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(
      regexLlmProibido.test(src),
      false,
      `${arq} não pode referenciar motor LLM`
    );
  }
});
