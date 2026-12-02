import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(process.cwd());

function sha256File(filePath) {
  const buf = readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

function rodarEtl(args) {
  return spawnSync('python', ['scripts/etl/etl_fiscal_multi_uf.py', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
}

test('F2-1 ETL multi-UF gera SQLite em diretorio temporario com tabelas populadas, historico flg_ativo=0 e zero vazamento nos JSONs vigentes', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'f2-etl-'));
  const dbPath = join(workDir, 'fiscal_legal.db');
  const outDir = join(workDir, 'uf');

  try {
    const res = rodarEtl([
      '--apply',
      '--json',
      '--db-path',
      dbPath,
      '--out-dir',
      outDir,
    ]);
    assert.equal(res.status, 0, `ETL --apply em temp falhou: ${res.stderr}`);
    const rel = JSON.parse(res.stdout);
    assert.equal(rel.ok, true);
    assert.equal(rel.modoExecucao, 'apply');
    assert.equal(rel.alterado, true);

    const filesTmp = await readdir(workDir);
    assert.equal(
      filesTmp.some((f) => f.includes('.tmp-')),
      false,
      'Não deve restar nenhum arquivo .tmp-* no diretório de staging SQLite'
    );

    // Verifica SQLite via stdlib sqlite3 Python
    const pyCheck = `
import json, sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
counts = {}
for tbl in [
    'tb_fiscal_aliquota_uf',
    'tb_fiscal_anexo_ix_secoes_pr',
    'tb_fiscal_cbenef_pr',
    'tb_fiscal_mva_st_pr',
    'tb_fiscal_ajustes_efd',
    'tb_fiscal_st_sp_cat68',
    'tb_fiscal_st_sc',
    'tb_fiscal_st_rs',
    'tb_fiscal_cbenef_uf',
    'tb_fiscal_regras_nfe_uf',
    'tb_fiscal_execucoes_etl',
]:
    counts[tbl] = conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]

hist = {
    'sp_inativos': conn.execute("SELECT COUNT(*) FROM tb_fiscal_st_sp_cat68 WHERE flg_ativo = 0").fetchone()[0],
    'sp_ativos': conn.execute("SELECT COUNT(*) FROM tb_fiscal_st_sp_cat68 WHERE flg_ativo = 1").fetchone()[0],
    'sc_inativos': conn.execute("SELECT COUNT(*) FROM tb_fiscal_st_sc WHERE flg_ativo = 0").fetchone()[0],
    'sc_ativos': conn.execute("SELECT COUNT(*) FROM tb_fiscal_st_sc WHERE flg_ativo = 1").fetchone()[0],
    'rs_inativos': conn.execute("SELECT COUNT(*) FROM tb_fiscal_st_rs WHERE flg_ativo = 0").fetchone()[0],
    'rs_ativos': conn.execute("SELECT COUNT(*) FROM tb_fiscal_st_rs WHERE flg_ativo = 1").fetchone()[0],
}
conn.close()
print(json.dumps({'counts': counts, 'hist': hist}))
`;
    const dbRes = spawnSync('python', ['-c', pyCheck, dbPath], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(dbRes.status, 0, `Inspeção SQLite falhou: ${dbRes.stderr}`);
    const parsedDb = JSON.parse(dbRes.stdout.trim());

    for (const [tbl, cnt] of Object.entries(parsedDb.counts)) {
      assert.ok(cnt > 0, `Tabela ${tbl} deve estar populada (count=${cnt})`);
    }
    assert.ok(parsedDb.hist.sp_inativos > 0, 'SQLite deve reter histórico SP flg_ativo=0');
    assert.ok(parsedDb.hist.sc_inativos > 0, 'SQLite deve reter histórico SC flg_ativo=0');
    assert.ok(parsedDb.hist.rs_inativos > 0, 'SQLite deve reter histórico RS flg_ativo=0');

    // JSONs exportados nao podem conter itensHistorico nem flgAtivo=0
    for (const ufFile of ['sp-icms.json', 'sc-icms.json', 'rs-icms.json']) {
      const doc = JSON.parse(await readFile(join(outDir, ufFile), 'utf8'));
      assert.equal(doc.itensHistorico, undefined, `${ufFile} não deve exportar itensHistorico`);
      assert.equal(
        doc.itensSt.some((it) => it.flgAtivo === 0),
        false,
        `${ufFile} não pode conter itens com flgAtivo=0 em itensSt`
      );
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('F2-2 rules/uf/sp-icms.json exclui Anexos X e XV revogados pela SRE-64/25 e expoe mvaStatus PENDENTE_PORTARIA_SRE sem 0 silencioso', async () => {
  const sp = JSON.parse(await readFile(join(ROOT, 'rules/uf/sp-icms.json'), 'utf8'));
  assert.equal(sp.uf, 'SP');
  assert.equal(sp.aliquotaModal, 18);
  assert.ok(Array.isArray(sp.itensSt) && sp.itensSt.length >= 50, `Esperado >= 50 itens SP, obtido ${sp.itensSt?.length}`);

  const anexosAtivos = new Set(sp.itensSt.map((it) => it.anexo));
  assert.equal(anexosAtivos.has('ANEXO_X'), false, 'ANEXO_X (Bebidas Alcoólicas) foi revogado em 01/01/2026 pela SRE-64/25');
  assert.equal(anexosAtivos.has('ANEXO_XV'), false, 'ANEXO_XV (Lâmpadas) foi revogado em 01/01/2026 pela SRE-64/25');

  const anexosRev = new Map((sp.anexosRevogados || []).map((a) => [a.anexo, a]));
  assert.equal(anexosRev.get('ANEXO_X')?.dataRevogacao, '2026-01-01');
  assert.equal(anexosRev.get('ANEXO_XV')?.dataRevogacao, '2026-01-01');

  for (const item of sp.itensSt) {
    assert.equal(item.sujeitoSt, true);
    assert.equal(item.mvaOriginalPct, null, `SP item ${item.cest} não pode assumir 0 silencioso`);
    assert.equal(item.mvaStatus, 'PENDENTE_PORTARIA_SRE');
  }
});

test('F2-3 rules/uf/sc-icms.json valida aliquota 17%, itens vigentes, protocolo PR revogado, 7 regras NF-e e fallback cBenef SC', async () => {
  const sc = JSON.parse(await readFile(join(ROOT, 'rules/uf/sc-icms.json'), 'utf8'));
  assert.equal(sc.uf, 'SC');
  assert.equal(sc.aliquotaModal, 17);
  assert.ok(Array.isArray(sc.itensSt) && sc.itensSt.length >= 15, `Esperado >= 15 itens SC, obtido ${sc.itensSt?.length}`);

  for (const item of sc.itensSt) {
    assert.equal(typeof item.protocoloComPrRevogado, 'boolean');
    assert.equal(item.sujeitoSt, true);
  }
  const revPrSec = new Set((sc.secoesProtocoloPrRevogado || []).filter((s) => s.protocoloComPrRevogado).map((s) => s.secao));
  assert.ok(revPrSec.has('SECAO_XII') && revPrSec.has('SECAO_XXX'));
  for (const item of sc.itensSt) {
    assert.equal(revPrSec.has(item.secaoAnexo3), false, `Seção revogada ${item.secaoAnexo3} não pode vazar para sc-icms.itensSt`);
  }

  const codsRegras = new Set((sc.regrasNfe || []).map((r) => r.codigoRegra));
  for (const esperada of ['N12-85', 'N12-86', 'N12-94', 'N12-98', 'N14a-10', 'N14a-20', 'I05h-10']) {
    assert.ok(codsRegras.has(esperada), `Regra NF-e SEF/SC ausente: ${esperada}`);
  }

  // Fallback seguro de extrair_cbenef_sc_pdf.mjs quando diretorio nao tem PDF da Tabela 5.2 SC
  const emptyDir = await mkdtemp(join(tmpdir(), 'f2-sc-empty-'));
  try {
    const nodeRes = spawnSync(process.execPath, ['scripts/etl/extrair_cbenef_sc_pdf.mjs', `--raw-dir=${emptyDir}`], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(nodeRes.status, 0, `Fallback extrair_cbenef_sc_pdf.mjs falhou: ${nodeRes.stderr}`);
    const out = JSON.parse(nodeRes.stdout.trim());
    assert.equal(out.ok, true);
    assert.equal(out.disponivel, false);
    assert.deepEqual(out.itens, []);
  } finally {
    await rm(emptyDir, { recursive: true, force: true });
  }
});

test('F2-4 rules/uf/rs-icms.json valida aliquota 17%, MVAs Apendice II e bloqueio de ITEM REVOGADO', async () => {
  const rs = JSON.parse(await readFile(join(ROOT, 'rules/uf/rs-icms.json'), 'utf8'));
  assert.equal(rs.uf, 'RS');
  assert.equal(rs.aliquotaModal, 17);
  assert.ok(Array.isArray(rs.itensSt) && rs.itensSt.length >= 100, `Esperado >= 100 itens RS, obtido ${rs.itensSt?.length}`);

  const cimento = rs.itensSt.find((i) => i.cest === '0500100' && i.ncm.startsWith('2523'));
  assert.ok(cimento, 'Cimento 2523 / 05.001.00 deve constar em rs-icms.json');
  assert.equal(cimento.mvaInternaPct, 22.79);
  assert.equal(cimento.mvaInterestadualPct, 31.46);

  const led = rs.itensSt.find((i) => i.cest === '0900500' && i.ncm === '85395000');
  assert.ok(led, 'Lâmpada LED 85395000 / 09.005.00 deve constar em rs-icms.json');
  assert.equal(led.mvaInternaPct, 63.67);
  assert.equal(led.mvaInterestadualPct, 75.65);

  const pet = rs.itensSt.find((i) => i.cest === '2200100' && i.ncm.startsWith('2309'));
  assert.ok(pet, 'Ração PET 2309 / 22.001.00 deve constar em rs-icms.json');
  assert.equal(pet.mvaInternaPct, 72.28);
  assert.equal(pet.mvaInterestadualPct, 84.89);

  const itensRevogadosRs = new Set(['ITEM_VII', 'ITEM_XI', 'ITEM_XII', 'ITEM_XV', 'ITEM_XXI', 'ITEM_XXIII', 'ITEM_XXVIII', 'ITEM_XXXIV', 'ITEM_XXXVII', 'ITEM_XXXVIII']);
  assert.equal(
    rs.itensSt.some((i) => itensRevogadosRs.has(i.itemApendice)),
    false,
    'ITEMs revogados do Apêndice II RICMS/RS não podem constar em itensSt'
  );
});

test('F2-5 Manifesto SHA-256, idempotencia --dry-run, trava de quarentena e stdlib Python puro', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'rules/uf/manifest.json'), 'utf8'));
  assert.equal(manifest.schemaSqlSha256, sha256File(join(ROOT, 'scripts/etl/schema_fiscal_multi_uf.sql')));

  for (const uf of ['SP', 'SC', 'RS']) {
    const info = manifest.ufs[uf];
    assert.ok(info, `UF ${uf} deve constar no manifest.json`);
    const diskHash = sha256File(join(ROOT, 'rules/uf', info.arquivo));
    assert.equal(info.sha256, diskHash, `SHA-256 de ${info.arquivo} difere do manifest.json`);
  }

  // Idempotencia na re-execucao --dry-run
  const resDry = rodarEtl(['--dry-run', '--json']);
  assert.equal(resDry.status, 0, `ETL --dry-run falhou: ${resDry.stderr}`);
  const relDry = JSON.parse(resDry.stdout);
  assert.equal(relDry.alterado, false, '2ª execução ETL --dry-run deve reportar alterado === false');
  assert.deepEqual(relDry.arquivosAlterados, []);

  // Trava de quarentena contra 106201206080 e anexo182608_43741
  for (const arqQuarentena of ['data/raw/sefa-pr/Arquivos MD/106201206080.md', 'data/raw/sefa-pr/Arquivos MD/anexo182608_43741.md']) {
    const rQ = rodarEtl(['--dry-run', '--json', '--source-sp', arqQuarentena]);
    assert.equal(rQ.status, 1, `Fonte em quarentena ${arqQuarentena} deve ser rejeitada`);
    assert.ok(rQ.stderr.includes('FONTE_QUARENTENA'));
  }

  // Compilacao limpa e zero imports externos em scripts/etl/**/*.py
  const pyFiles = [
    'scripts/etl/etl_fiscal_multi_uf.py',
    'scripts/etl/parsers_uf/sp_cat68.py',
    'scripts/etl/parsers_uf/sc_ricms.py',
    'scripts/etl/parsers_uf/rs_ricms.py',
  ];
  const comp = spawnSync('python', ['-m', 'py_compile', ...pyFiles], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(comp.status, 0, `py_compile falhou: ${comp.stderr}`);

  for (const f of pyFiles) {
    const src = readFileSync(join(ROOT, f), 'utf8');
    assert.equal(/\b(pypdf|PyPDF2|pdfplumber|fitz|pandas|requests|httpx)\b/i.test(src), false, `${f} deve usar apenas Python stdlib`);
  }
});
