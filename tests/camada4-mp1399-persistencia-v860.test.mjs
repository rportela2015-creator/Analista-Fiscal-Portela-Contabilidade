import { readFileSync as __readFileSync } from 'node:fs';
const __pkgVersion = JSON.parse(__readFileSync('package.json', 'utf8')).version;
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { loadReforma } from '../lib/data.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import {
  lerStoreCenariosFiscais,
  salvarCenarioFiscalEmpresa,
  StoreCorrompidoError as CenarioStoreCorrompidoError,
} from '../lib/persistencia/cenario-fiscal-server.ts';
import {
  lerStoreCatalogoSaneamento,
  StoreCorrompidoError as CatalogoStoreCorrompidoError,
  upsertDecisaoSaneamento,
} from '../lib/persistencia/catalogo-saneamento-server.ts';
import {
  readEmpresasStoreJson,
  StoreCorrompidoError as EmpresasStoreCorrompidoError,
} from '../lib/db/client.ts';
import {
  DualModeEmpresasRepository,
  JsonFileEmpresasRepository,
} from '../lib/db/empresas-repository.ts';
import { PUT as putSaneamentoCatalogo } from '../app/api/saneamento-catalogo/route.ts';
import { resetRateLimitStore } from '../lib/rate-limit.ts';
import { simularImpactoSaneamentoNcm } from '../lib/fiscal/saneamento-ncm.ts';
import {
  construirItemFiscalAuditado,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';
import { consultarImpostoSeletivoMp1399 } from '../lib/engine/imposto-seletivo-mp1399.ts';
import { simularPrecificacaoDualStack2027PR } from '../lib/engine/precificacao-pr-2027.ts';
import { compararQuatroRegimes, simular } from '../lib/precificacao.ts';
import {
  PORTELA_NORMAS_V860,
  PORTELA_VERSION,
  renderFooterPortela,
  renderHeaderPortela,
} from '../lib/relatorio-header.ts';

globalThis.fetch = async (u) => {
  const rel = String(u).split('?v=')[0].replace(/^\//, '');
  try {
    const t = await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};

const marco = await loadMarcoLegal();
const reforma = await loadReforma();

// ════════════════════════════════════════════════════════════════════════════
// A4-1: PERSISTÊNCIA A0-11 (ANTI-WIPE JSON, ALINHAMENTO SQL, SPLIT-BRAIN, NCM)
// ════════════════════════════════════════════════════════════════════════════

test('A4-1.1: Proteção Anti-Wipe em Stores JSON cria backup .corrupt-* e bloqueia sobrescrita silenciosa', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'portela-a4-antiwipe-'));
  try {
    // 1. ENOENT inicializa store vazio normalmente
    const cenarioVazio = await lerStoreCenariosFiscais({ baseDir: tmpDir });
    assert.deepEqual(cenarioVazio.cenarios, {});

    // 2. CenarioFiscal: JSON corrompido lança StoreCorrompidoError e gera .corrupt-* preservando conteúdo
    const cenarioPath = path.join(tmpDir, 'cenarios-fiscais-store.json');
    await fs.writeFile(cenarioPath, '{"cenarios": CORROMPIDO', 'utf8');
    await assert.rejects(
      () => lerStoreCenariosFiscais({ baseDir: tmpDir }),
      (err) => err instanceof CenarioStoreCorrompidoError && err.code === 'JSON_CORROMPIDO'
    );
    await assert.rejects(
      () =>
        salvarCenarioFiscalEmpresa(
          {
            empresaId: 'emp-antiwipe',
            regimeTributario: 'LUCRO_REAL',
            anoCalendario: 2027,
            ufOrigem: 'PR',
            ufDestino: 'PR',
            margemLiquidaPretendidaPct: 20,
            despesasComerciaisVariaveisPct: 5,
            rbt12: 1000000,
            simularDocumentoInidoneo: false,
            aplicarConsultaSefaPr48_2026: true,
          },
          { baseDir: tmpDir }
        ),
      (err) => err instanceof CenarioStoreCorrompidoError
    );
    const arqs = await fs.readdir(tmpDir);
    const bkpCenario = arqs.find((f) => f.startsWith('cenarios-fiscais-store.json.corrupt-'));
    assert.ok(bkpCenario, 'Backup .corrupt-* do cenário deve existir');
    assert.equal(await fs.readFile(path.join(tmpDir, bkpCenario), 'utf8'), '{"cenarios": CORROMPIDO');

    // 3. CatalogoSaneamento: JSON corrompido lança StoreCorrompidoError + backup
    const catPath = path.join(tmpDir, 'saneamento-catalogo-store.json');
    await fs.writeFile(catPath, '[invalido-array', 'utf8');
    await assert.rejects(
      () => lerStoreCatalogoSaneamento({ baseDir: tmpDir }),
      (err) => err instanceof CatalogoStoreCorrompidoError && err.code === 'JSON_CORROMPIDO'
    );

    // 4. EmpresasStoreJson: JSON corrompido lança StoreCorrompidoError + backup preservando original
    const empPath = path.join(tmpDir, 'empresas-store.json');
    await fs.writeFile(empPath, '{empresas-quebrado', 'utf8');
    await assert.rejects(
      () => readEmpresasStoreJson(empPath),
      (err) => err instanceof EmpresasStoreCorrompidoError && err.code === 'JSON_CORROMPIDO'
    );
    const bkpEmp = (await fs.readdir(tmpDir)).find((f) =>
      f.startsWith('empresas-store.json.corrupt-')
    );
    assert.ok(bkpEmp, 'Backup .corrupt-* do store de empresas deve existir');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('A4-1.2: Alinhamento 100% Schema SQL (0001 + 0002) x Repositórios PostgreSQL (verificação por parser SQL estático)', async () => {
  const sql1 = await fs.readFile(
    path.join(process.cwd(), 'db/migrations/0001_schema_fiscal_portela.sql'),
    'utf8'
  );
  const sql2 = await fs.readFile(
    path.join(process.cwd(), 'db/migrations/0002_alinhamento_repositorios_v860.sql'),
    'utf8'
  );
  const fullSql = `${sql1}\n${sql2}`;

  // Extrai todas as colunas de CREATE TABLE e ALTER TABLE ... ADD COLUMN
  const colunasPorTabela = new Map();
  const ensureTable = (t) => {
    const key = t.toLowerCase();
    if (!colunasPorTabela.has(key)) colunasPorTabela.set(key, new Set());
    return colunasPorTabela.get(key);
  };

  for (const m of fullSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z_]+)\s*\(([\s\S]*?)\);/gi)) {
    const set = ensureTable(m[1]);
    for (const line of m[2].split('\n')) {
      const clean = line.trim();
      if (!clean || /^(CONSTRAINT|PRIMARY KEY|UNIQUE|CHECK|FOREIGN KEY|--)/i.test(clean)) continue;
      const col = clean.match(/^([a-z_][a-z0-9_]*)\s+/i)?.[1];
      if (col) set.add(col.toLowerCase());
    }
  }
  for (const m of fullSql.matchAll(/ALTER TABLE\s+([a-z_]+)\s+([\s\S]*?);/gi)) {
    const set = ensureTable(m[1]);
    for (const addCol of m[2].matchAll(/ADD COLUMN IF NOT EXISTS\s+([a-z_][a-z0-9_]*)/gi)) {
      set.add(addCol[1].toLowerCase());
    }
  }

  const empresasRepoSrc = await fs.readFile(
    path.join(process.cwd(), 'lib/db/empresas-repository.ts'),
    'utf8'
  );
  const docsRepoSrc = await fs.readFile(
    path.join(process.cwd(), 'lib/db/documentos-repository.ts'),
    'utf8'
  );
  const combinedRepo = `${empresasRepoSrc}\n${docsRepoSrc}`;

  // Valida todas as queries INSERT INTO e SELECT ... FROM nos repositórios
  for (const ins of combinedRepo.matchAll(/INSERT INTO\s+([a-z_]+)\s*\(([\s\S]*?)\)\s*VALUES/gi)) {
    const tabela = ins[1].toLowerCase();
    assert.ok(colunasPorTabela.has(tabela), `Tabela inexistente nas migrations: ${tabela}`);
    const schemaCols = colunasPorTabela.get(tabela);
    const cols = ins[2]
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean);
    for (const c of cols) {
      assert.ok(schemaCols.has(c), `Coluna INSERT ${tabela}.${c} ausente nas migrations 0001+0002`);
    }
  }

  for (const sel of combinedRepo.matchAll(/SELECT\s+([\s\S]*?)\s+FROM\s+([a-z_]+)/gi)) {
    const tabela = sel[2].toLowerCase();
    assert.ok(colunasPorTabela.has(tabela), `Tabela SELECT inexistente nas migrations: ${tabela}`);
    const schemaCols = colunasPorTabela.get(tabela);
    const cols = sel[1]
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter((c) => Boolean(c) && !c.includes('('));
    for (const c of cols) {
      assert.ok(schemaCols.has(c), `Coluna SELECT ${tabela}.${c} ausente nas migrations 0001+0002`);
    }
  }
});

test('A4-1.3: DualModeEmpresasRepository trava fallback explícito contra split-brain até reconectar', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'portela-a4-dual-'));
  try {
    const jsonRepo = new JsonFileEmpresasRepository(path.join(tmpDir, 'empresas-store.json'));
    let pgCalls = 0;
    const pgMockFailing = {
      async listar() {
        pgCalls++;
        throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
      },
      async buscarPorId() { return null; },
      async buscarPorCnpj() { return null; },
      async criar() { throw new Error('pg disabled'); },
      async atualizar() { return null; },
      async adicionarPerfil() { throw new Error('pg disabled'); },
      async listarPerfis() { return []; },
      async buscarPerfilVigente() { return null; },
    };

    const dual = new DualModeEmpresasRepository(pgMockFailing, jsonRepo);
    await dual.criar({
      cnpj: '12345678000195',
      razaoSocial: 'Empresa Anti-Split-Brain',
      uf: 'PR',
    });
    const st = dual.obterEstadoPersistencia();
    assert.equal(st.modoPersistenciaAtivo, 'JSON_FALLBACK');
    assert.ok(st.fallbackMotivo);

    // Nova leitura permanece exclusivamente em JSON_FALLBACK (sem alternar para PG)
    const callsBefore = pgCalls;
    const lista = await dual.listar();
    assert.equal(lista.length, 1);
    assert.equal(pgCalls, callsBefore, 'Não deve tentar PG silenciosamente enquanto travado em JSON_FALLBACK');

    dual.reconectarPostgres();
    assert.equal(dual.obterEstadoPersistencia().modoPersistenciaAtivo, 'POSTGRES');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('A4-1.4: Imutabilidade estrita de ncmEscrituradoEntrada em simularImpactoSaneamentoNcm e PUT sem id', async () => {
  const itemAud = construirItemFiscalAuditado({
    item: {
      index: 1,
      cProd: 'COD-IMUT-01',
      xProd: 'Refrigerador Industrial',
      ncm: '84185090',
      cfop: '5102',
      uCom: 'UN',
      qCom: 1,
      vUnCom: 3000,
      vProd: 3000,
      tributos: { cstIcms: '00', vICMS: 540 },
      ncmValidoSiscomex: true,
      sensivelParaAuditoria: false,
    },
    documento: { ufOrigem: 'PR', ufDestino: 'PR', emitCrt: '3' },
    contextoEmpresa: resolverContextoEmpresaNaData({ empresaAtiva: null, regimeFallback: 'LUCRO_REAL' }),
    destinacao: 'revenda',
  });

  const impacto = simularImpactoSaneamentoNcm(itemAud, '84186999', { marco });
  assert.equal(impacto.ncmOriginal, '84185090');
  assert.equal(impacto.itemRecalculado.ncm, '84186999');
  assert.equal(
    impacto.itemRecalculado.ncmEscrituradoEntrada,
    '84185090',
    'simularImpactoSaneamentoNcm deve preservar ncmEscrituradoEntrada imutável'
  );

  // PUT /api/saneamento-catalogo sem id (usando codigoItem/codigoProduto) não pode sobrescrever ncmEscrituradoEntrada
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'portela-a4-put-'));
  const prevCatalogoDir = process.env.SANEAMENTO_CATALOGO_STORE_DIR;
  process.env.SANEAMENTO_CATALOGO_STORE_DIR = tmpDir;
  resetRateLimitStore();

  try {
    await upsertDecisaoSaneamento(
      {
        empresaId: 'emp-imut',
        codigoProduto: 'ITEM-PUT-99',
        descricao: 'Produto Imutável',
        sentidoOrigem: 'ENTRADA_TERCEIRO',
        ncmEscrituradoEntrada: '02071200',
        ncmSaneadoSaida: '16023220',
        cstIbsCbsSelecionado: '',
        cClassTribSelecionado: '',
        origemDecisao: 'SUGESTAO_DETERMINISTICA',
      },
      { baseDir: tmpDir }
    );

    const req = new Request('http://localhost/api/saneamento-catalogo', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        // Sem id e tentando passar outro NCM de entrada via codigoItem
        empresaId: 'emp-imut',
        codigoItem: 'item-put-99',
        descricao: 'Produto Imutável Atualizado',
        sentidoOrigem: 'ENTRADA_TERCEIRO',
        ncmEscrituradoEntrada: '99999999',
        ncmSaneadoSaida: '16023230',
        origemDecisao: 'MANUAL_CONTADOR',
      }),
    });

    const resp = await putSaneamentoCatalogo(req);
    assert.equal(resp.status, 200);
    const json = await resp.json();
    assert.equal(json.ncmEscrituradoPreservado, true);
    assert.equal(json.decisao.ncmEscrituradoEntrada, '02071200');
    assert.equal(json.decisao.ncmSaneadoSaida, '16023230');
  } finally {
    if (prevCatalogoDir === undefined) delete process.env.SANEAMENTO_CATALOGO_STORE_DIR;
    else process.env.SANEAMENTO_CATALOGO_STORE_DIR = prevCatalogoDir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// A4-2: MOTOR TEMPORAL MP Nº 1.399/2026 & CASCATA IS -> CBS/IBS -> ICMS
// ════════════════════════════════════════════════════════════════════════════

test('A4-2.1: MP nº 1.399/2026 — Corte temporal 02/02/2027 e tabelas/isenções exatas', () => {
  // Noventena constitucional: antes de 02/02/2027 retorna incide=false, 0%
  for (const dataAntes of ['2026-12-31', '2027-01-15', '2027-02-01']) {
    const r = consultarImpostoSeletivoMp1399({ ncm: '22030000', dataOperacao: dataAntes });
    assert.equal(r.incide, false, `Em ${dataAntes} IS não deve incidir`);
    assert.equal(r.aliquotaFinalPct, 0);
    assert.match(r.motivo, /02\/02\/2027/);
  }

  // Cerveja 2203.00.00 em 2027-02-02: 4.2% e específica R$ 0,00
  const cerv = consultarImpostoSeletivoMp1399({ ncm: '22030000', dataOperacao: '2027-02-02' });
  assert.equal(cerv.incide, true);
  assert.equal(cerv.aliquotaFinalPct, 4.2);
  assert.equal(cerv.aliquotaEspecificaReais, 0);

  // Pequeno produtor Anexo VI (40.000 L = -40% -> 2.52%)
  const cervPeq = consultarImpostoSeletivoMp1399({
    ncm: '22030000',
    dataOperacao: '2027-02-02',
    volumeAlcoolAnualLitros: 40000,
  });
  assert.equal(cervPeq.aliquotaFinalPct, 2.52);

  // Refrigerante / bebida açucarada 2202.10.00 = 2.6%
  const refri = consultarImpostoSeletivoMp1399({ ncm: '22021000', dataOperacao: '2027-02-02' });
  assert.equal(refri.aliquotaFinalPct, 2.6);

  // Cigarros 2402.20.00 = 66.7% + R$ 3,50; demais fumígenos = 37.5%
  const cig = consultarImpostoSeletivoMp1399({ ncm: '24022000', dataOperacao: '2027-02-02' });
  assert.equal(cig.aliquotaFinalPct, 66.7);
  assert.equal(cig.aliquotaEspecificaReais, 3.5);
  assert.equal(cig.valorReferenciaVarejoPct, 15);
  const fumo = consultarImpostoSeletivoMp1399({ ncm: '24031900', dataOperacao: '2027-02-02' });
  assert.equal(fumo.aliquotaFinalPct, 37.5);

  // Bens minerais extraídos (art. 6º, III, "a"): alíquota reduzida a zero até 31/12/2027
  const minerio = consultarImpostoSeletivoMp1399({ ncm: '26011100', dataOperacao: '2027-03-01' });
  assert.equal(minerio.aliquotaFinalPct, 0);
  assert.match(minerio.motivo, /31\/12\/2027/);

  // Caminhão PBT >= 3.500 kg (não incidência) vs Picape 8704.31.90 (incide × 1.21) vs MDIC sustentável (0%)
  const caminhao = consultarImpostoSeletivoMp1399({
    ncm: '87042210',
    dataOperacao: '2027-03-01',
    veiculoCaminhaoPbtMaiorIgual3500kg: true,
  });
  assert.equal(caminhao.incide, false);
  assert.equal(caminhao.aliquotaFinalPct, 0);

  const picape = consultarImpostoSeletivoMp1399({
    ncm: '87043190',
    dataOperacao: '2027-03-01',
    ajusteSustentabilidadeVeiculoPp: 0.5,
  });
  assert.equal(picape.incide, true);
  assert.equal(picape.aliquotaFinalPct, 5.32); // (3.9 + 0.5) * 1.21 = 5.324 -> 5.32

  const veicMdic = consultarImpostoSeletivoMp1399({
    ncm: '87032210',
    dataOperacao: '2027-03-01',
    veiculoSustentavelMdic: true,
  });
  assert.equal(veicMdic.aliquotaZero, true);
  assert.equal(veicMdic.aliquotaFinalPct, 0);

  // Aeronaves (6.8%) e Embarcações (8903.3 = 12.0%, demais 8903 = 7.8%), elétrica = 0%
  assert.equal(consultarImpostoSeletivoMp1399({ ncm: '88023000', dataOperacao: '2027-03-01' }).aliquotaFinalPct, 6.8);
  assert.equal(consultarImpostoSeletivoMp1399({ ncm: '89033100', dataOperacao: '2027-03-01' }).aliquotaFinalPct, 12.0);
  assert.equal(consultarImpostoSeletivoMp1399({ ncm: '89039900', dataOperacao: '2027-03-01' }).aliquotaFinalPct, 7.8);
  assert.equal(
    consultarImpostoSeletivoMp1399({ ncm: '89033100', dataOperacao: '2027-03-01', embarcacaoOuAeronaveEletrica: true })
      .aliquotaFinalPct,
    0
  );
});

test('A4-2.2: Cascata exata IS -> CBS/IBS -> ICMS nos Modos 1 (SEFA/PR 48/26) e 2 (Tese Judicial)', () => {
  // P_liq = 1000, Cerveja 22030000 em 2027-02-02 (IS = 4.2%), CBS = 8.8%, IBS = 0.1%, ICMS = 19.5%
  const dual = simularPrecificacaoDualStack2027PR({
    precoLiquidoSemTributos: 1000,
    ncm: '22030000',
    dataOperacao: '2027-02-02',
    aliquotaIcmsPrPct: 19.5,
    aliquotaCbsPct: 8.8,
    aliquotaIbsPct: 0.1,
  });

  // vIS = 42.00; BC_CBS_IBS = 1042.00 -> vCBS = 91.70, vIBS = 1.04
  assert.equal(dual.impostoSeletivoMp1399?.aliquotaFinalPct, 4.2);
  assert.equal(dual.modoSefa.valorIs, 42);
  assert.equal(dual.baseIbsCbs, 1042);
  assert.equal(dual.modoSefa.valorCbs, 91.7);
  assert.equal(dual.modoSefa.valorIbs, 1.04);

  // Modo 1: BC_ICMS = (1000 + 42 + 91.70 + 1.04) / 0.805 = 1134.74 / 0.805 = 1409.61
  assert.equal(dual.baseIcmsModo1, 1409.61);
  // Modo 2: BC_ICMS = (1000 + 42) / 0.805 = 1042 / 0.805 = 1294.41; Total = 1294.41 + 91.70 + 1.04 = 1387.15
  assert.equal(dual.baseIcmsModo2, 1294.41);
  assert.equal(dual.precoFinalModo2, 1387.15);

  // Integração via simular() em lib/precificacao.ts usando MP 1399 automática na dataOperacao
  const sim = simular(
    {
      codigo: 'CRV-01',
      descricao: 'Cerveja Pilsen 600ml',
      ncm: '22030000',
      cfop: '5102',
      quantidade: 1,
      valorBrutoEntrada: 10,
      ufOrigem: 'PR',
      ufDestino: 'PR',
    },
    {
      ano: 2027,
      regime: 'real',
      uf: 'PR',
      dataOperacao: '2027-02-02',
      margemLiquidaPct: 20,
      despesasVariaveisPct: 5,
      icmsSaidaPct: 19.5,
      incluirIvaNaBaseIcms: true,
    },
    { reforma, marco }
  );
  assert.equal(sim.aliquotasPct.is, 4.2);
  assert.ok(sim.preco.vIS > 0);
  assert.equal(
    Number((sim.preco.vProdLiq + sim.preco.vIS).toFixed(2)),
    sim.preco.vBcIbsCbs,
    'BC de IBS/CBS deve ser P_liq + vIS'
  );
});

// ════════════════════════════════════════════════════════════════════════════
// A4-3: DEC 13.194/26 ART. 41 § 5º, HEADER v8.6.0 & GUARDAS DEP-1/DEP-6
// ════════════════════════════════════════════════════════════════════════════

test('A4-3: Trava Simples Híbrido art. 41 § 5º Dec 13.194/26, PORTELA_VERSION v8.6.0 + PNCT 2027 e DEP-1', async () => {
  const compComRessarc = compararQuatroRegimes(
    {
      codigo: 'HIB-A4',
      descricao: 'Mercadoria Simples Híbrido',
      ncm: '84713012',
      quantidade: 1,
      valorBrutoEntrada: 500,
    },
    {
      ano: 2027,
      regime: 'simples_hibrido',
      uf: 'PR',
      margemLiquidaPct: 15,
      despesasVariaveisPct: 5,
      icmsSaidaPct: 19.5,
      recebeuRessarcimentoIbsCbsRecente: true,
    },
    { reforma, marco }
  );
  assert.equal(compComRessarc.vedacaoSaidaSimplesHibridoAtiva, true);
  assert.match(compComRessarc.alertaTravaSaidaSimplesHibrido || '', /art\.\s*41,\s*§\s*5º/i);
  assert.match(compComRessarc.alertaTravaSaidaSimplesHibrido || '', /13\.194\/2026/);

  // Header & Footer v8.8.0 + PNCT 2027 (mantendo PORTELA_NORMAS_V860 retrocompatível)
  assert.strictEqual(PORTELA_VERSION, `v${__pkgVersion}`);
  assert.match(PORTELA_VERSION, /^v\d+\.\d+\.\d+$/);
  assert.ok(PORTELA_NORMAS_V860.some((n) => /1\.399\/2026/.test(n)));
  assert.ok(PORTELA_NORMAS_V860.some((n) => /ATC RFB\/CGIBS nº 13\/2026/.test(n)));
  assert.ok(PORTELA_NORMAS_V860.some((n) => /13\.194\/2026/.test(n)));
  assert.ok(PORTELA_NORMAS_V860.some((n) => /PNCT 2027/.test(n)));

  const htmlHdr = renderHeaderPortela({ titulo: `Relatório Teste ${PORTELA_VERSION}` });
  const htmlFtr = renderFooterPortela({ sha256: 'abc123' });
  assert.ok(htmlHdr.includes(PORTELA_VERSION));
  assert.ok(htmlFtr.includes(PORTELA_VERSION));
  assert.ok(htmlFtr.includes('Ato Conjunto RFB/CGIBS nº 9/2026 (PNCT 2027)'));

  // Guarda DEP-1 nos módulos isomórficos alterados/criados na A4
  for (const rel of [
    'lib/engine/imposto-seletivo-mp1399.ts',
    'lib/engine/precificacao-pr-2027.ts',
    'lib/precificacao.ts',
    'lib/fiscal/saneamento-ncm.ts',
    'lib/relatorio-header.ts',
  ]) {
    const src = await fs.readFile(path.join(process.cwd(), rel), 'utf8');
    assert.equal(
      /from\s+['"](?:node:)?fs(?:\/promises)?['"]|require\(['"](?:node:)?fs/.test(src),
      false,
      `${rel} viola DEP-1 ao importar fs/node:fs`
    );
  }
});
