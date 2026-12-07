import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gerarChaveProdutoSaneamento } from '../lib/types/persistencia-fiscal.ts';
import {
  lerStoreCenariosFiscais,
  obterCenarioFiscalEmpresa,
  removerCenarioFiscalEmpresa,
  salvarCenarioFiscalEmpresa,
} from '../lib/persistencia/cenario-fiscal-server.ts';
import {
  lerStoreCatalogoSaneamento,
  listarDecisoesSaneamentoPorEmpresa,
  obterDecisaoSaneamento,
  removerDecisaoSaneamento,
  StoreCorrompidoError,
  upsertDecisaoSaneamento,
} from '../lib/persistencia/catalogo-saneamento-server.ts';
import {
  GET as getCenarioFiscal,
  PUT as putCenarioFiscal,
} from '../app/api/cenario-fiscal/route.ts';
import {
  DELETE as deleteSaneamentoCatalogo,
  GET as getSaneamentoCatalogo,
  PUT as putSaneamentoCatalogo,
} from '../app/api/saneamento-catalogo/route.ts';
import { resetRateLimitStore } from '../lib/rate-limit.ts';

async function listarResiduaisTmp(dir) {
  const entries = await fs.readdir(dir);
  return entries.filter((name) => name.includes('.tmp-'));
}

test('M1-1 CRUD atômico de CenarioFiscalEmpresaPersistido em os.tmpdir() sem .tmp residual', async () => {
  const tmpDir = await fs.mkdtemp(join(tmpdir(), 'm1-cenario-'));
  try {
    const inicial = await obterCenarioFiscalEmpresa('emp-001', { baseDir: tmpDir });
    assert.equal(inicial, null);

    const salvo = await salvarCenarioFiscalEmpresa(
      {
        empresaId: 'emp-001',
        regimeTributario: 'presumido',
        anoCalendario: 2026,
        ufOrigem: 'pr',
        ufDestino: 'sp',
        margemLiquidaPretendidaPct: 18.5,
        despesasComerciaisVariaveisPct: 6.25,
        rbt12: 1800000,
        simularDocumentoInidoneo: false,
        aplicarConsultaSefaPr48_2026: true,
      },
      { baseDir: tmpDir }
    );

    assert.equal(salvo.empresaId, 'emp-001');
    assert.equal(salvo.ufOrigem, 'PR');
    assert.equal(salvo.ufDestino, 'SP');
    assert.equal(salvo.margemLiquidaPretendidaPct, 18.5);
    assert.equal(salvo.despesasComerciaisVariaveisPct, 6.25);
    assert.equal(salvo.rbt12, 1800000);
    assert.equal(salvo.simularDocumentoInidoneo, false);
    assert.equal(salvo.aplicarConsultaSefaPr48_2026, true);
    assert.ok(salvo.atualizadoEm);

    assert.deepEqual(await listarResiduaisTmp(tmpDir), [], 'Não deve restar arquivo .tmp-*');

    // Nova leitura independente (simulando nova instância)
    const lido = await obterCenarioFiscalEmpresa('emp-001', { baseDir: tmpDir });
    assert.deepEqual(lido, salvo);

    await salvarCenarioFiscalEmpresa(
      {
        empresaId: 'emp-002',
        regimeTributario: 'simples',
        anoCalendario: 2026,
        ufOrigem: 'PR',
        ufDestino: 'PR',
        margemLiquidaPretendidaPct: 15,
        despesasComerciaisVariaveisPct: 4,
        rbt12: 320000,
        simularDocumentoInidoneo: true,
        aplicarConsultaSefaPr48_2026: true,
      },
      { baseDir: tmpDir }
    );

    const removido = await removerCenarioFiscalEmpresa('emp-001', { baseDir: tmpDir });
    assert.equal(removido, true);
    assert.equal(await obterCenarioFiscalEmpresa('emp-001', { baseDir: tmpDir }), null);
    assert.ok(await obterCenarioFiscalEmpresa('emp-002', { baseDir: tmpDir }));

    const store = await lerStoreCenariosFiscais({ baseDir: tmpDir });
    assert.equal(Object.keys(store.cenarios).length, 1);
    assert.deepEqual(await listarResiduaisTmp(tmpDir), []);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M1-2 Upsert/Delete de DecisaoSaneamentoProduto preserva ncmEscrituradoEntrada imutável e DEP-6', async () => {
  const tmpDir = await fs.mkdtemp(join(tmpdir(), 'm1-catalogo-'));
  try {
    const chaveA = gerarChaveProdutoSaneamento({
      codigoProduto: ' FRG-001 ',
      ncmOriginal: '0207.12.00',
      descricao: 'Frango Assado Rotisserie',
    });
    const chaveB = gerarChaveProdutoSaneamento({
      codigoProduto: 'frg-001',
      ncmOriginal: '02071200',
      descricao: 'FRANGO ASSADO ROTISSERIE',
    });
    assert.equal(chaveA, chaveB);

    const primeira = await upsertDecisaoSaneamento(
      {
        empresaId: 'emp-001',
        codigoProduto: 'FRG-001',
        descricao: 'FRANGO ASSADO',
        sentidoOrigem: 'ENTRADA_TERCEIRO',
        ncmEscrituradoEntrada: '0207.12.00',
        ncmSaneadoSaida: '1602.32.20',
        cestSelecionado: '17.079.03',
        cfopSaidaSelecionado: '5405',
        cstCsosnSaidaSelecionado: '60',
        cBenefSelecionado: 'SEM_CBENEF',
        cstIbsCbsSelecionado: '',
        cClassTribSelecionado: '',
        origemDecisao: 'SUGESTAO_DETERMINISTICA',
        justificativaLegal: 'RGI 1 e Cap. 16: preparo térmico desloca 0207.12.00 para 1602.32.20.',
      },
      { baseDir: tmpDir }
    );

    assert.equal(primeira.decisao.ncmEscrituradoEntrada, '02071200');
    assert.equal(primeira.decisao.ncmSaneadoSaida, '16023220');
    assert.equal(primeira.decisao.cClassTribSelecionado, '', 'DEP-6: não atribuir 000001 silenciosamente');

    // Segundo upsert tentando alterar ncmEscrituradoEntrada -> deve ser ignorado/preservado imutável (mesmo por id sem chaveProduto)
    const segunda = await upsertDecisaoSaneamento(
      {
        id: primeira.decisao.id,
        empresaId: 'emp-001',
        codigoProduto: 'FRG-001',
        descricao: 'FRANGO ASSADO',
        sentidoOrigem: 'ENTRADA_TERCEIRO',
        ncmEscrituradoEntrada: '99999999',
        ncmSaneadoSaida: '16023230',
        cestSelecionado: '1707908',
        cfopSaidaSelecionado: '5405',
        cstCsosnSaidaSelecionado: '60',
        cBenefSelecionado: 'SEM_CBENEF',
        cstIbsCbsSelecionado: '200',
        cClassTribSelecionado: '',
        origemDecisao: 'MANUAL_CONTADOR',
        justificativaLegal: 'Revisão pericial mantendo EFD entrada imutável.',
      },
      { baseDir: tmpDir }
    );

    assert.equal(segunda.ncmEscrituradoPreservado, true);
    assert.equal(segunda.decisao.id, primeira.decisao.id);
    assert.equal(segunda.decisao.chaveProduto, primeira.decisao.chaveProduto);
    assert.equal(segunda.decisao.ncmEscrituradoEntrada, '02071200', 'ncmEscrituradoEntrada deve ser imutável');
    assert.equal(segunda.decisao.ncmSaneadoSaida, '16023230');
    assert.equal(segunda.decisao.cClassTribSelecionado, '');

    // Leitura tolerante a JSON corrompido e escrita paralela sem .tmp residual
    await Promise.all([
      upsertDecisaoSaneamento(
        {
          empresaId: 'emp-001',
          codigoProduto: 'PAO-01',
          descricao: 'PAO FRANCES',
          sentidoOrigem: 'ENTRADA_TERCEIRO',
          ncmEscrituradoEntrada: '19059010',
          ncmSaneadoSaida: '19059090',
          cClassTribSelecionado: '',
          origemDecisao: 'SUGESTAO_DETERMINISTICA',
        },
        { baseDir: tmpDir }
      ),
      upsertDecisaoSaneamento(
        {
          empresaId: 'emp-001',
          codigoProduto: 'ARZ-01',
          descricao: 'ARROZ TIPO 1',
          sentidoOrigem: 'SAIDA_PROPRIA',
          ncmEscrituradoEntrada: '',
          ncmSaneadoSaida: '10063021',
          cstIbsCbsSelecionado: '200',
          cClassTribSelecionado: '200003',
          origemDecisao: 'SUGESTAO_DETERMINISTICA',
        },
        { baseDir: tmpDir }
      ),
    ]);
    assert.equal((await listarDecisoesSaneamentoPorEmpresa('emp-001', { baseDir: tmpDir })).length, 3);
    assert.deepEqual(await listarResiduaisTmp(tmpDir), []);

    const lista = await listarDecisoesSaneamentoPorEmpresa('emp-001', { baseDir: tmpDir });
    assert.equal(lista.length, 3);
    const porChave = await obterDecisaoSaneamento('emp-001', primeira.decisao.chaveProduto, { baseDir: tmpDir });
    assert.equal(porChave?.ncmEscrituradoEntrada, '02071200');

    const rem = await removerDecisaoSaneamento('emp-001', primeira.decisao.chaveProduto, { baseDir: tmpDir });
    assert.equal(rem, true);
    assert.equal((await listarDecisoesSaneamentoPorEmpresa('emp-001', { baseDir: tmpDir })).length, 2);
    const store = await lerStoreCatalogoSaneamento({ baseDir: tmpDir });
    assert.equal(store.decisoes.length, 2);
    assert.deepEqual(await listarResiduaisTmp(tmpDir), []);

    // Blindagem anti-wipe A0-11: JSON corrompido cria backup .corrupt-* e lança StoreCorrompidoError
    await fs.writeFile(join(tmpDir, 'saneamento-catalogo-store.json'), '{corrompido', 'utf8');
    await assert.rejects(
      () => lerStoreCatalogoSaneamento({ baseDir: tmpDir }),
      (err) => err instanceof StoreCorrompidoError && err.code === 'JSON_CORROMPIDO'
    );
    const arqsCorrupt = (await fs.readdir(tmpDir)).filter((f) =>
      f.startsWith('saneamento-catalogo-store.json.corrupt-')
    );
    assert.ok(arqsCorrupt.length >= 1, 'Deve gerar arquivo de backup .corrupt-* preservando conteúdo');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('M1-3 Rotas /api/cenario-fiscal e /api/saneamento-catalogo + verificação DEP-1', async () => {
  const tmpDir = await fs.mkdtemp(join(tmpdir(), 'm1-api-'));
  const prevCenarioDir = process.env.CENARIOS_FISCAIS_STORE_DIR;
  const prevCatalogoDir = process.env.SANEAMENTO_CATALOGO_STORE_DIR;
  process.env.CENARIOS_FISCAIS_STORE_DIR = tmpDir;
  process.env.SANEAMENTO_CATALOGO_STORE_DIR = tmpDir;
  resetRateLimitStore();

  try {
    // 1) /api/cenario-fiscal
    const rCenario400Get = await getCenarioFiscal(
      new Request('http://localhost/api/cenario-fiscal', { headers: { 'x-forwarded-for': '10.20.1.1' } })
    );
    assert.equal(rCenario400Get.status, 400);
    assert.equal(rCenario400Get.headers.get('x-content-type-options'), 'nosniff');

    const rCenario400Put = await putCenarioFiscal(
      new Request('http://localhost/api/cenario-fiscal', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.20.1.2' },
        body: JSON.stringify({ empresaId: 'emp-api', ufOrigem: 'PRX', margemLiquidaPretendidaPct: 120 }),
      })
    );
    assert.equal(rCenario400Put.status, 400);
    assert.equal(rCenario400Put.headers.get('x-content-type-options'), 'nosniff');

    const rCenario200Put = await putCenarioFiscal(
      new Request('http://localhost/api/cenario-fiscal', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.20.1.3' },
        body: JSON.stringify({
          empresaId: 'emp-api',
          regimeTributario: 'real',
          anoCalendario: 2026,
          ufOrigem: 'PR',
          ufDestino: 'PR',
          margemLiquidaPretendidaPct: 20,
          despesasComerciaisVariaveisPct: 5,
          rbt12: 4500000,
          simularDocumentoInidoneo: false,
          aplicarConsultaSefaPr48_2026: true,
        }),
      })
    );
    assert.equal(rCenario200Put.status, 200);
    assert.equal(rCenario200Put.headers.get('x-content-type-options'), 'nosniff');

    const rCenario200Get = await getCenarioFiscal(
      new Request('http://localhost/api/cenario-fiscal?empresaId=emp-api', {
        headers: { 'x-forwarded-for': '10.20.1.4' },
      })
    );
    assert.equal(rCenario200Get.status, 200);
    assert.equal(rCenario200Get.headers.get('x-content-type-options'), 'nosniff');
    const bodyCenario = await rCenario200Get.json();
    assert.equal(bodyCenario.cenario?.regimeTributario, 'real');

    // 2) /api/saneamento-catalogo
    const rCat400Get = await getSaneamentoCatalogo(
      new Request('http://localhost/api/saneamento-catalogo', { headers: { 'x-forwarded-for': '10.20.2.1' } })
    );
    assert.equal(rCat400Get.status, 400);
    assert.equal(rCat400Get.headers.get('x-content-type-options'), 'nosniff');

    // CST IBS/CBS com 2 dígitos ('01') deve ser rejeitado (HTTP 400)
    const rCat400Put = await putSaneamentoCatalogo(
      new Request('http://localhost/api/saneamento-catalogo', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.20.2.2' },
        body: JSON.stringify({
          empresaId: 'emp-api',
          codigoProduto: 'PAO-01',
          descricao: 'PAO FRANCES',
          sentidoOrigem: 'ENTRADA_TERCEIRO',
          ncmEscrituradoEntrada: '19059010',
          ncmSaneadoSaida: '19059090',
          cstIbsCbsSelecionado: '01',
          cClassTribSelecionado: '',
          origemDecisao: 'SUGESTAO_DETERMINISTICA',
          justificativaLegal: 'Teste CST inválido',
        }),
      })
    );
    assert.equal(rCat400Put.status, 400);
    assert.equal(rCat400Put.headers.get('x-content-type-options'), 'nosniff');

    const rCat200Put = await putSaneamentoCatalogo(
      new Request('http://localhost/api/saneamento-catalogo', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.20.2.3' },
        body: JSON.stringify({
          empresaId: 'emp-api',
          codigoProduto: 'PAO-01',
          descricao: 'PAO FRANCES',
          sentidoOrigem: 'ENTRADA_TERCEIRO',
          ncmEscrituradoEntrada: '19059010',
          ncmSaneadoSaida: '19059090',
          cestSelecionado: '1706200',
          cfopSaidaSelecionado: '5102',
          cstCsosnSaidaSelecionado: '00',
          cBenefSelecionado: 'SEM_CBENEF',
          cstIbsCbsSelecionado: '200',
          cClassTribSelecionado: '',
          origemDecisao: 'SUGESTAO_DETERMINISTICA',
          justificativaLegal: 'Pão francês classificado em 1905.90.90 com conferência DEP-6.',
        }),
      })
    );
    assert.equal(rCat200Put.status, 200);
    assert.equal(rCat200Put.headers.get('x-content-type-options'), 'nosniff');
    const bodyPut = await rCat200Put.json();
    assert.equal(bodyPut.decisao.cClassTribSelecionado, '');
    assert.equal(bodyPut.decisao.ncmEscrituradoEntrada, '19059010');

    const rCat200Get = await getSaneamentoCatalogo(
      new Request('http://localhost/api/saneamento-catalogo?empresaId=emp-api', {
        headers: { 'x-forwarded-for': '10.20.2.4' },
      })
    );
    assert.equal(rCat200Get.status, 200);
    const bodyGet = await rCat200Get.json();
    assert.equal(bodyGet.total, 1);
    assert.equal(bodyGet.decisoes[0].ncmSaneadoSaida, '19059090');
    assert.ok(bodyGet.acertosPorChave[bodyPut.decisao.chaveProduto]);

    const rCat200Del = await deleteSaneamentoCatalogo(
      new Request(
        `http://localhost/api/saneamento-catalogo?empresaId=emp-api&chaveProduto=${encodeURIComponent(bodyPut.decisao.chaveProduto)}`,
        { method: 'DELETE', headers: { 'x-forwarded-for': '10.20.2.5' } }
      )
    );
    assert.equal(rCat200Del.status, 200);
    assert.equal(rCat200Del.headers.get('x-content-type-options'), 'nosniff');
    const bodyDel = await rCat200Del.json();
    assert.equal(bodyDel.removido, true);

    const rCatPosDel = await getSaneamentoCatalogo(
      new Request('http://localhost/api/saneamento-catalogo?empresaId=emp-api', {
        headers: { 'x-forwarded-for': '10.20.2.6' },
      })
    );
    assert.equal((await rCatPosDel.json()).total, 0);

    // 3) DEP-1: zero node:* / server persistencia / components / app nos módulos cliente
    const clientFiles = [
      'lib/types/persistencia-fiscal.ts',
      'lib/hooks/useCenarioFiscalPersistido.ts',
      'lib/hooks/useCatalogoSaneamento.ts',
    ];
    for (const file of clientFiles) {
      const src = await fs.readFile(file, 'utf8');
      assert.ok(!/from\s+['"]node:/.test(src), `${file} não pode importar node:*`);
      assert.ok(!/from\s+['"][^'"]*lib\/persistencia\//.test(src), `${file} não pode importar módulos server-side`);
      assert.ok(!/from\s+['"](?:@\/)?(?:components|app)\//.test(src), `${file} viola DEP-1`);
    }
  } finally {
    if (prevCenarioDir === undefined) delete process.env.CENARIOS_FISCAIS_STORE_DIR;
    else process.env.CENARIOS_FISCAIS_STORE_DIR = prevCenarioDir;
    if (prevCatalogoDir === undefined) delete process.env.SANEAMENTO_CATALOGO_STORE_DIR;
    else process.env.SANEAMENTO_CATALOGO_STORE_DIR = prevCatalogoDir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
