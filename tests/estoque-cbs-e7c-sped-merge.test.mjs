import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { NextRequest } from 'next/server';

import {
  mesclarEfdContribuicoesModoB,
  SpedModoBMergeError,
  validarIntegridadeEstruturalEfdMerge,
} from '../lib/fiscal/exportador-efd-f150-merge.ts';
import { checkDatabaseHealth, closeDbPoolForTests } from '../lib/db/client.ts';
import {
  aprovarLoteEstoqueCbs,
  excluirLoteEstoqueCbs,
  obterLoteEstoqueCbs,
} from '../lib/db/estoque-cbs-repository.ts';
import { POST as postCriarLote } from '../app/api/estoque-cbs/lotes/route.ts';
import { POST as postIngerirLote } from '../app/api/estoque-cbs/lotes/[id]/ingerir/route.ts';
import { POST as postApurarLote } from '../app/api/estoque-cbs/lotes/[id]/apurar/route.ts';
import { POST as postSpedMerge } from '../app/api/estoque-cbs/lotes/[id]/sped-merge/route.ts';
import { POST as postGerarDossie, GET as getBaixarDossie } from '../app/api/estoque-cbs/lotes/[id]/dossie/route.ts';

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

function buildEntradaModoB({ tipoEscrit = '0', numRecAnt = null, jaTransmitiu = false, pa = '022027' } = {}) {
  return {
    lote: {
      cnpj_matriz: '80815574000157',
      pa_competencia: pa,
      tipo_escrit: tipoEscrit,
      num_rec_anterior: numRecAnt,
      ja_transmitiu_f150: jaTransmitiu,
      regime_cbs_2027: 'REGULAR',
    },
    estabelecimentos: [
      { id: 'est-1', cnpj_estabelecimento: '80815574000157' },
    ],
    agrupamentosF150: [
      {
        estabelecimento_id: 'est-1',
        desc_est: '1',
        modalidade_aliquota: 'AD_VALOREM',
        cod_cta: '1.1.04.01.001',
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
          {
            num_proc: '50012345620264047000',
            ind_proc: '1',
            transito_em_julgado: true,
            ind_nat_acao: '01',
            desc_dec_jud: 'DECISAO JUDICIAL COM TRANSITO',
            dt_transito_em_julgado: '2026-10-15',
            id_sec_jud: 'PR',
            id_vara: '01',
          },
          {
            num_proc: '1098765432102026',
            ind_proc: '3',
            transito_em_julgado: true,
            ind_nat_acao: '02',
            dt_sent_adm: '2026-11-20',
          },
          {
            num_proc: '50099999920264047000',
            ind_proc: '1',
            transito_em_julgado: false,
            desc_dec_jud: 'LIMINAR SEM TRANSITO EM JULGADO',
          },
        ],
      },
      {
        estabelecimento_id: 'est-1',
        desc_est: '1',
        modalidade_aliquota: 'AD_VALOREM',
        cod_cta: '1.1.04.01.002',
        cst_pis: '50',
        aliq_pis: '1.6500',
        cst_cofins: '50',
        aliq_cofins: '7.6000',
        vl_tot_est: '6000.00',
        est_imp: '0.00',
        vl_bc_est: '6000.00',
        vl_bc_men_est: '500.00',
        vl_cred_pis: '8.25',
        vl_cred_cofins: '38.00',
      },
    ],
    processos: [],
  };
}

function buildEfdBase({
  cnpj = '80815574000157',
  tipoEscrit = '0',
  numRec = '',
  dtIni = '01022027',
  dtFin = '28022027',
  comBlocoFVazio = true,
  comF150Nat18 = false,
  blocoMContaminado = false,
} = {}) {
  const bloco0 = [
    `|0000|006|${tipoEscrit}||${numRec}|${dtIni}|${dtFin}|EMPRESA MODELO PARANA — FILIAL|${cnpj}|PR|4106902||00|0|`,
    '|0001|0|',
    '|0100|CONTADOR TESTE|12345678909|PR000123O|80815574000157|80010000|RUA XV|100||CENTRO|4130000000||email@teste.com|4106902|',
    '|0110|2|1|1||',
    `|0140|MATRIZ|EMPRESA MODELO PARANA|${cnpj}|PR||4106902|||`,
    '|0500|01012026|01|A|5|1.1.04.01.001|ESTOQUE JA CADASTRADO NA BASE|||',
  ];
  bloco0.push(`|0990|${bloco0.length + 1}|`);

  const blocoC = [
    '|C001|0|',
    `|C010|${cnpj}|2|`,
    '|C990|3|',
  ];

  const blocoF = comBlocoFVazio
    ? ['|F001|1|', '|F990|2|']
    : [
        '|F001|0|',
        `|F010|${cnpj}|`,
        '|F100|0||ITEM01|01022027|1000,00|01|1000,00|1,65|16,50|01|1000,00|7,60|76,00|18|0|1.1.04.01.001|COMPRA SERVICO|',
        ...(comF150Nat18
          ? [
              '|F150|18|9999,00|0,00|9999,00|833,25|50|1,6500|13,75|50|7,6000|63,33|1|1.1.04.01.001|',
              '|F159|50012345620264047000|1|',
            ]
          : []),
        '|F120|04|09|0|100,00|0,00|100,00|50|1,65|1,65|50|7,60|7,60|1.1.04.01.001|DEPRECIACAO MAQUINA|',
        '|F130|04|09|0|022027|500,00|0,00|500,00|50|1,65|8,25|50|7,60|38,00|1.1.04.01.001|IMOBILIZADO|',
        '|F990|' + (comF150Nat18 ? '8' : '6') + '|',
      ];

  const blocoM = [
    '|M001|0|',
    `|M100|${blocoMContaminado ? '18' : '101'}|0|1000,00|1,65|0||16,50|0,00|0,00|0,00|16,50|0,00|16,50|`,
    `|M105|${blocoMContaminado ? '18' : '01'}|50|1000,00|1000,00|1000,00|0,00|1000,00|||`,
    '|M500|101|0|1000,00|7,60|0||76,00|0,00|0,00|0,00|76,00|0,00|76,00|',
    '|M505|01|50|1000,00|1000,00|1000,00|0,00|1000,00|||',
    '|M990|6|',
  ];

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

test('E7C-1 Modo B Merge EFD Completa: injeta 0500/F010/F150/F159/1010/1020 sem duplicar, recalcula *990/Bloco 9 e preserva F100/F120/F130', () => {
  // Caso A: EFD com |F001|1| vazio e |1001|1| vazio + conta 1.1.04.01.001 já existente na base
  const efdVazia = buildEfdBase({ comBlocoFVazio: true });
  const entrada = buildEntradaModoB();
  const res = mesclarEfdContribuicoesModoB(entrada, new Uint8Array(Buffer.from(efdVazia, 'utf8')));

  assert.equal(res.ok, true, `Erros inesperados: ${res.errosValidacao.join('; ')}`);
  assert.equal(res.resumoMerge.blocoMLimpo, true);
  assert.equal(res.resumoMerge.registro1980OmitidoNoTxt, true);
  // 1.1.04.01.001 já estava na EFD base; injeta apenas 1.1.04.01.002!
  assert.equal(res.resumoMerge.registrosInjetados.r0500, 1);
  assert.equal(res.resumoMerge.registrosInjetados.f010, 1);
  assert.equal(res.resumoMerge.registrosInjetados.f150, 2);
  // Processo sem trânsito em julgado (50099999920264047000) deve ser omitido do F159 e 1010!
  assert.equal(res.resumoMerge.registrosInjetados.f159, 2);
  assert.equal(res.resumoMerge.registrosInjetados.r1010, 1);
  assert.equal(res.resumoMerge.registrosInjetados.r1020, 1);
  assert.equal(res.txtConteudo.includes('50099999920264047000'), false);
  assert.equal(res.txtConteudo.includes('|1980|'), false);
  assert.equal(res.txtConteudo.includes('\r\n'), true);
  assert.equal(res.txtConteudo.includes('|F001|0|'), true);
  assert.equal(res.txtConteudo.includes('|1001|0|'), true);

  // Validação estrutural completa dos contadores *990 e 9900
  const check = validarIntegridadeEstruturalEfdMerge(res.txtConteudo);
  assert.equal(check.ok, true, check.erros.join('; '));
  assert.equal(check.contadores9900ConferidosOk, true);
  assert.equal(check.integridadeReferencial0500Ok, true);
  assert.equal(check.integridadeReferencial1010_1020Ok, true);

  // Verifica encoding ISO-8859-1 sem caracteres não mapeáveis (travessão normalizado para '-')
  const decodedLatin1 = Buffer.from(res.bytesLatin1).toString('latin1');
  assert.ok(decodedLatin1.includes('EMPRESA MODELO PARANA - FILIAL'));

  // Caso B: EFD Retificadora com |F010| + |F100| + |F120| + |F130| + |F150|18| pré-existente + flag substituirF150Existente: true
  const efdRetif = buildEfdBase({
    tipoEscrit: '1',
    numRec: 'REC1234567890',
    comBlocoFVazio: false,
    comF150Nat18: true,
  });
  const entradaRetif = buildEntradaModoB({
    tipoEscrit: '1',
    numRecAnt: 'REC1234567890',
    jaTransmitiu: true,
  });

  // Sem flag substituirF150Existente=true -> bloqueia
  assert.throws(
    () => mesclarEfdContribuicoesModoB(entradaRetif, efdRetif, { substituirF150Existente: false }),
    (err) => err instanceof SpedModoBMergeError && err.codigo === 'F150_NAT18_JA_EXISTE_RETIFICADORA'
  );

  // Com substituirF150Existente=true -> substitui F150/F159 nat 18 preservando F100/F120/F130!
  const resRetif = mesclarEfdContribuicoesModoB(entradaRetif, efdRetif, {
    substituirF150Existente: true,
  });
  assert.equal(resRetif.ok, true);
  assert.equal(resRetif.resumoMerge.registrosNat18Substituidos, 2);
  assert.equal(resRetif.resumoMerge.registrosInjetados.f010, 0); // reaproveitou o F010 existente
  assert.equal(resRetif.txtConteudo.includes('|F150|18|9999,00|'), false);
  assert.equal(resRetif.txtConteudo.includes('|F150|18|12000,00|'), true);
  assert.equal(resRetif.txtConteudo.includes('|F100|'), true);
  assert.equal(resRetif.txtConteudo.includes('|F120|'), true);
  assert.equal(resRetif.txtConteudo.includes('|F130|'), true);
  assert.equal(validarIntegridadeEstruturalEfdMerge(resRetif.txtConteudo).ok, true);

  // Caso C: EFD base com |0600| e |0900| no Bloco 0 -> |0500| deve ser injetado ANTES de |0600|/|0900|
  const efdCom0600e0900 = efdVazia.replace(
    '|0990|',
    '|0600|01012026|CC01|CENTRO CUSTO 01|\r\n|0900|0,00|0,00|0,00|\r\n|0990|'
  );
  const res0600 = mesclarEfdContribuicoesModoB(entrada, efdCom0600e0900);
  const linhas0600 = res0600.txtConteudo.split('\r\n');
  const idxNovo0500 = linhas0600.findIndex((l) => l.includes('|0500|') && l.includes('|1.1.04.01.002|'));
  const idx0600 = linhas0600.findIndex((l) => l.startsWith('|0600|'));
  const idx0900 = linhas0600.findIndex((l) => l.startsWith('|0900|'));
  assert.ok(idxNovo0500 !== -1 && idxNovo0500 < idx0600 && idxNovo0500 < idx0900, '|0500| deve preceder |0600| e |0900|');

  // Caso D: Substituição de |F150|18| em estabelecimento diferente do lote poda |F010| órfão
  const efdF010Orfao = buildEfdBase({
    cnpj: '80815574000157',
    tipoEscrit: '1',
    numRec: 'REC777',
    comBlocoFVazio: true,
  }).replace(
    '|F001|1|\r\n|F990|2|',
    '|F001|0|\r\n|F010|80815574000238|\r\n|F150|18|1000,00|0,00|1000,00|83,33|50|1,6500|1,37|50|7,6000|6,33|1|1.1.04.01.001|\r\n|F990|4|'
  );
  const resOrfao = mesclarEfdContribuicoesModoB(entradaRetif, efdF010Orfao, {
    substituirF150Existente: true,
  });
  assert.equal(resOrfao.txtConteudo.includes('|F010|80815574000238|'), false, '|F010| órfão deve ser removido');
  assert.equal(validarIntegridadeEstruturalEfdMerge(resOrfao.txtConteudo).ok, true);
});

test('E7C-2 Modo B Fail-Fast: Bloco M NAT=18, F150 duplicado em Original, CNPJ divergente e PA fora de 2027', () => {
  const entrada = buildEntradaModoB();

  // 1. Bloco M contaminado com NAT_BC_CRED=18
  const efdBlocoMSujo = buildEfdBase({ blocoMContaminado: true });
  assert.throws(
    () => mesclarEfdContribuicoesModoB(entrada, efdBlocoMSujo),
    (err) => err instanceof SpedModoBMergeError && err.codigo === 'BLOCO_M_CONTAMINADO_NAT18'
  );

  // 2. F150 nat=18 já existe em EFD Original (TIPO_ESCRIT=0)
  const efdDupOrig = buildEfdBase({ comBlocoFVazio: false, comF150Nat18: true });
  assert.throws(
    () => mesclarEfdContribuicoesModoB(entrada, efdDupOrig, { substituirF150Existente: true }),
    (err) => err instanceof SpedModoBMergeError && err.codigo === 'F150_NAT18_DUPLICADO_ORIGINAL'
  );

  // 3. CNPJ Matriz divergente
  const efdOutroCnpj = buildEfdBase({ cnpj: '04123456000190' });
  assert.throws(
    () => mesclarEfdContribuicoesModoB(entrada, efdOutroCnpj),
    (err) => err instanceof SpedModoBMergeError && err.codigo === 'CNPJ_MATRIZ_DIVERGENTE'
  );

  // 4. PA fora de 01/2027..06/2027
  const efdJulho2027 = buildEfdBase({ dtIni: '01072027', dtFin: '31072027' });
  assert.throws(
    () => mesclarEfdContribuicoesModoB(entrada, efdJulho2027),
    (err) => err instanceof SpedModoBMergeError && err.codigo === 'PERIODO_EFD_FORA_JANELA_2027'
  );
});

test('E7C-3 Fluxo E2E PostgreSQL + POST /sped-merge + Dossie ZIP (efd_enriquecida.txt)', async () => {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/mcm_db';
  }
  const health = await checkDatabaseHealth();
  assert.equal(health.connected, true, `PostgreSQL local obrigatório: ${health.erro || ''}`);

  let loteId = null;
  let wormDir = null;

  try {
    const resCriar = await postCriarLote(
      new Request('http://localhost/api/estoque-cbs/lotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresa_id: `emp-e7c-${randomUUID().slice(0, 8)}`,
          cnpj_matriz: '80815574000157',
          pa_competencia: '022027',
          tipo_escrit: '0',
          regime_cbs_2027: 'REGULAR',
          regime_irpj_2026: 'LUCRO_PRESUMIDO',
          cod_inc_trib_2026: 2,
          metodo_custeio: 'PEPS',
          possui_custos_integrados: true,
          dt_inventario: '2026-12-31',
          dt_transmissao_prevista: '2027-03-15',
        }),
      })
    );
    assert.equal(resCriar.status, 201);
    const { lote } = await resCriar.json();
    loteId = lote.id;

    const chave = gerarChaveNfeMod11('4126108081557400015755001000011111100011111');
    const csvErp = [
      'cnpj_estabelecimento;id_item_sku;descricao_item;ncm;tipo_item_sped;ind_prop;unidade_medida;quantidade;custo_unitario_irpj;custo_total_irpj;cod_cta;origem_aquisicao;tipo_fornecedor;chave_doc;regime_entrada_pis_cofins;doc_fiscal_idoneo;desc_est_codigo',
      `80815574000157;SKU-E7C-1;Mercadoria Merge E7C;84821010;00;0;UN;120;100.00;12000.00;1.1.04.01.002;NACIONAL;PJ_REGIME_NORMAL;${chave};CUMULATIVO;true;1`,
    ].join('\n');

    const resIng = await postIngerirLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/ingerir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csvText: csvErp }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resIng.status, 200);

    const resApur = await postApurarLote(
      new Request(`http://localhost/api/estoque-cbs/lotes/${loteId}/apurar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ usuario_responsavel: 'Perito E7C' }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resApur.status, 200);
    const jsonApur = await resApur.json();
    assert.ok((jsonApur.agrupamentos_f150 ?? []).length >= 1, 'Apuração deve gerar agrupamentos F150 elegíveis');

    // Aprova lote ANTES de rodar Modo B para comprovar que Modo B funciona em lote APROVADO sem alterar updated_at
    await aprovarLoteEstoqueCbs(loteId, { aprovado_por: 'Contador E7C' });
    const loteAprovado = await obterLoteEstoqueCbs(loteId);
    const updatedAtAntes = new Date(loteAprovado.lote.updated_at).toISOString();

    // 1. UUID inválido -> 400
    const res400Uuid = await postSpedMerge(
      new NextRequest('http://localhost/api/estoque-cbs/lotes/invalido/sped-merge', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ efdBaseTexto: buildEfdBase() }),
      }),
      { params: Promise.resolve({ id: 'invalido' }) }
    );
    assert.equal(res400Uuid.status, 400);

    // 2. Lote inexistente -> 404
    const res404 = await postSpedMerge(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${randomUUID()}/sped-merge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ efdBaseTexto: buildEfdBase() }),
      }),
      { params: Promise.resolve({ id: randomUUID() }) }
    );
    assert.equal(res404.status, 404);

    // 3. Payload > 15MB -> 413
    const form413 = new FormData();
    const bigBytes = new Uint8Array(15 * 1024 * 1024 + 50);
    bigBytes[0] = 124;
    form413.append('efdBase', new File([bigBytes], 'grande.txt', { type: 'text/plain' }));
    const res413 = await postSpedMerge(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/sped-merge`, {
        method: 'POST',
        body: form413,
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(res413.status, 413);

    // 4. Bloco M contaminado -> 409 BLOCO_M_CONTAMINADO_NAT18
    const res409BlocoM = await postSpedMerge(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/sped-merge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ efdBaseTexto: buildEfdBase({ blocoMContaminado: true }), format: 'json' }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(res409BlocoM.status, 409);
    assert.equal((await res409BlocoM.json()).codigo, 'BLOCO_M_CONTAMINADO_NAT18');

    // 5. JSON Preview (format=json) em lote APROVADO
    const efdBaseTxt = buildEfdBase();
    const resJson = await postSpedMerge(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/sped-merge?format=json`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ efdBaseTexto: efdBaseTxt, format: 'json', usuarioResponsavel: 'Auditor E7C' }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resJson.status, 200);
    const mergeJson = await resJson.json();
    assert.equal(mergeJson.sucesso, true);
    assert.equal(mergeJson.resumoMerge.blocoMLimpo, true);
    assert.equal(mergeJson.resumoMerge.registro1980OmitidoNoTxt, true);
    assert.equal(mergeJson.sha256Base.length, 64);
    assert.equal(mergeJson.sha256Enriquecida.length, 64);
    assert.ok(mergeJson.txtConteudo.includes('|F150|18|'));

    // 6. Multipart binary download (ISO-8859-1 + CRLF)
    const formDownload = new FormData();
    formDownload.append('efdBase', new File([Buffer.from(efdBaseTxt, 'latin1')], 'efd_base.txt', { type: 'text/plain' }));
    const resBin = await postSpedMerge(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/sped-merge`, {
        method: 'POST',
        body: formDownload,
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resBin.status, 200);
    assert.equal(resBin.headers.get('content-type'), 'text/plain; charset=iso-8859-1');
    assert.equal(resBin.headers.get('x-sped-modo'), 'B-MERGE');
    assert.ok((resBin.headers.get('content-disposition') ?? '').includes('efd_enriquecida_80815574000157_022027.txt'));
    const binBuf = Buffer.from(await resBin.arrayBuffer());
    const binStr = binBuf.toString('latin1');
    assert.ok(binStr.includes('\r\n'));
    assert.equal(binStr.includes('|1980|'), false);

    // Confirma que updated_at do lote APROVADO permaneceu intacto e evento foi logado em auditoria
    const lotePosMerge = await obterLoteEstoqueCbs(loteId);
    assert.equal(new Date(lotePosMerge.lote.updated_at).toISOString(), updatedAtAntes);
    assert.ok(lotePosMerge.auditoriaLog.some((a) => a.acao === 'SPED_MODO_B_MERGE_GERADO'));

    // 7. Rejeita efdEnriquecidaTxt contendo |1980| (incluindo BOM/espaços) ou estrutura inválida no POST /dossie
    const resDossie1980 = await postGerarDossie(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/dossie`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          efdEnriquecidaTxt: `\uFEFF${mergeJson.txtConteudo}| 1980 |18|0,00|0,00|0,00|0,00|\r\n`,
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resDossie1980.status, 409);
    assert.equal((await resDossie1980.json()).codigo, 'VIOLACAO_SPED_1980');

    const resDossieInvalida = await postGerarDossie(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/dossie`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          efdEnriquecidaTxt: 'TEXTO_ARBITRARIO_NAO_SPED',
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resDossieInvalida.status, 409);
    assert.equal((await resDossieInvalida.json()).codigo, 'EFD_ENRIQUECIDA_INVALIDA');

    // 8. Gera Dossiê WORM real com efd_enriquecida.txt empacotado
    const resDossie = await postGerarDossie(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/dossie`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          responsavelTecnico: 'Contador E7C',
          crcResponsavel: 'CRC-PR 000001/O',
          efdEnriquecidaTxt: mergeJson.txtConteudo,
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resDossie.status, 201);
    const dossieJson = await resDossie.json();
    assert.equal(dossieJson.sucesso, true);
    wormDir = join(process.cwd(), dirname(dossieJson.dossie.caminhoRelativoZip));

    // Baixa o ZIP e verifica presença via magic bytes PK
    const resZip = await getBaixarDossie(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/dossie`),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resZip.status, 200);
    const zipBuf = Buffer.from(await resZip.arrayBuffer());
    assert.equal(zipBuf[0], 0x50); // 'P'
    assert.equal(zipBuf[1], 0x4b); // 'K'
    assert.ok(zipBuf.includes(Buffer.from('06_ESCRITURACAO/efd_enriquecida.txt', 'utf8')));

    // 9. Lote com ja_transmitiu_f150=true exige EFD base Retificadora com NUM_REC_ANTERIOR (409 RETIFICADORA_EXIGE_RECIBO)
    await aprovarLoteEstoqueCbs(loteId, {
      aprovado_por: 'Contador E7C',
      ja_transmitiu_f150: true,
    });
    const resReciboObrigatorio = await postSpedMerge(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/sped-merge?format=json`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ efdBaseTexto: efdBaseTxt, format: 'json' }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resReciboObrigatorio.status, 409);
    assert.equal((await resReciboObrigatorio.json()).codigo, 'RETIFICADORA_EXIGE_RECIBO');

    const resComRecibo = await postSpedMerge(
      new NextRequest(`http://localhost/api/estoque-cbs/lotes/${loteId}/sped-merge?format=json`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          efdBaseTexto: buildEfdBase({ tipoEscrit: '1', numRec: 'REC-E7C-2027' }),
          format: 'json',
        }),
      }),
      { params: Promise.resolve({ id: loteId }) }
    );
    assert.equal(resComRecibo.status, 200);
  } finally {
    if (wormDir && existsSync(wormDir)) {
      const files = await fs.readdir(wormDir).catch(() => []);
      for (const f of files) {
        await fs.chmod(join(wormDir, f), 0o666).catch(() => {});
      }
      await fs.rm(wormDir, { recursive: true, force: true }).catch(() => {});
    }
    if (loteId) {
      await excluirLoteEstoqueCbs(loteId, {
        permitirExclusaoBloqueadoParaLimpezaTeste: true,
      }).catch(() => {});
    }
    await closeDbPoolForTests();
  }
});

test('E7C-4 UI JSDOM Modo B em EstoqueEscrituracaoDossiePanel (labels WCAG AA, tabela de contadores, download Blob)', async () => {
  const React = (await import('react')).default;
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const EstoqueEscrituracaoDossiePanel = (
    await import('../components/estoque-cbs/EstoqueEscrituracaoDossiePanel.tsx')
  ).default;

  const resMergeMock = mesclarEfdContribuicoesModoB(buildEntradaModoB(), buildEfdBase());
  const dom = new JSDOM('<!doctype html><html><body><div id="e7c-root"></div></body></html>', {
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
    const host = w.document.getElementById('e7c-root');
    const root = createRoot(host);
    let chamadaPrevia = 0;
    const estadoStub = {
      loteAtivoId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      loteCompleto: {
        lote: {
          id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          status_lote: 'APROVADO',
          aprovado_por: 'Contador E7C',
          content_hash_sha256: 'a'.repeat(64),
          rfb_sqlite_sha256: 'b'.repeat(64),
        },
      },
      acaoEmAndamento: null,
      previaSped: null,
      dossieGerado: null,
      previaMergeModoB: {
        resumoMerge: resMergeMock.resumoMerge,
        espelho1980: resMergeMock.espelho1980,
        avisos: resMergeMock.avisos,
        validacaoPosMerge: resMergeMock.validacaoPosMerge,
        linhasInjetadasPreview: resMergeMock.linhasInjetadasPreview,
        sha256Base: '1'.repeat(64),
        sha256Enriquecida: '2'.repeat(64),
        txtConteudo: resMergeMock.txtConteudo,
      },
      aprovarOuTransmitirLote: async () => ({}),
      carregarPreviaSped: async () => ({}),
      baixarSpedModoA: async () => true,
      simularMergeSpedModoB: async () => {
        chamadaPrevia += 1;
        return {};
      },
      baixarSpedModoBMerge: async () => true,
      abrirRelatorioExecutivoHtml: async () => true,
      gerarDossieWorm: async () => ({}),
      baixarDossieZip: async () => true,
    };

    await act(async () => {
      root.render(React.createElement(EstoqueEscrituracaoDossiePanel, { estado: estadoStub }));
    });

    const controles = [...host.querySelectorAll('input, select')];
    for (const ctrl of controles) {
      const id = ctrl.getAttribute('id');
      assert.ok(id && host.querySelector(`label[for="${id}"]`), `Input sem label[for]: ${ctrl.outerHTML}`);
    }

    const cardModoB = host.querySelector('[data-testid="card-sped-modo-b-merge"]');
    assert.ok(cardModoB);
    assert.ok(host.querySelector('[data-testid="resultado-previa-modo-b"]'));
    assert.ok(cardModoB.textContent.includes('Bloco M Limpo'));
    assert.ok(cardModoB.textContent.includes('|1980| omitido'));

    const ths = [...cardModoB.querySelectorAll('th')];
    assert.equal(ths.length, 3);
    for (const th of ths) assert.equal(th.getAttribute('scope'), 'col');

    // Clicar pré-visualização ou download sem arquivo exibe alerta acessível
    const btnPrev = host.querySelector('[data-testid="btn-previa-sped-modo-b"]');
    await act(async () => {
      btnPrev.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(chamadaPrevia, 0);
    assert.ok(host.querySelector('[role="alert"]')?.textContent?.includes('Selecione uma EFD-Contribuições base'));

    const btnBaixar = host.querySelector('[data-testid="btn-baixar-sped-modo-b"]');
    await act(async () => {
      btnBaixar.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });
    assert.ok(host.querySelector('[role="alert"]')?.textContent?.includes('Selecione uma EFD-Contribuições base'));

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

test('E7C-5 Governanca (DEP-1 zero node:*, CreditoEstoqueCbs < 250 linhas, Zero Ollama/LLM)', async () => {
  const orqSrc = await fs.readFile('components/CreditoEstoqueCbs.tsx', 'utf8');
  assert.ok(orqSrc.split('\n').length < 250, 'CreditoEstoqueCbs.tsx deve permanecer < 250 linhas');

  const regexLlm = new RegExp('oll' + 'ama|@google/genai|GoogleGenAI|\\bgenerativelanguage\\b', 'i');
  for (const arq of [
    'lib/fiscal/exportador-efd-f150-merge.ts',
    'components/estoque-cbs/useCreditoEstoqueEstado.ts',
    'components/estoque-cbs/EstoqueEscrituracaoDossiePanel.tsx',
  ]) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(/(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src), false, `${arq} viola DEP-1`);
    assert.equal(regexLlm.test(src), false, `${arq} não pode referenciar motores LLM`);
  }
});
