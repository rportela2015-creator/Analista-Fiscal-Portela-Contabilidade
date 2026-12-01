import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  consultarMvaStPr,
  getMetricasCoberturaPr,
  resolverCbenefPr,
} from '../lib/engine/tabelas-pr.ts';
import { executarSyncSefaPr } from '../scripts/sefa-pr-sync.mjs';

const ROOT = resolve(process.cwd());

function rodarSyncCli(args) {
  return spawnSync(process.execPath, ['scripts/sefa-pr-sync.mjs', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
}

test('E7.1-1 getMetricasCoberturaPr retorna métricas válidas e lib/engine/tabelas-pr.ts mantém isomorfismo estrito', () => {
  const metricas = getMetricasCoberturaPr('2026-06-01');
  assert.equal(metricas.dataReferencia, '2026-06-01');
  assert.ok(metricas.totalCbenef >= 4, 'Deve contar >= 4 itens na Tabela 5.2 cBenef');
  assert.ok(metricas.totalCbenefVigentes >= 4);
  assert.ok(metricas.totalMvaSt >= 9, 'Deve contar >= 9 itens no Anexo IX MVA-ST');
  assert.ok(metricas.totalMvaStVigentes >= 9);
  assert.ok(Array.isArray(metricas.segmentosCobertos) && metricas.segmentosCobertos.length >= 6);
  assert.equal(
    new Set(metricas.segmentosCobertos).size,
    metricas.segmentosCobertos.length,
    'segmentosCobertos não deve ter duplicatas'
  );
  assert.equal(
    metricas.cstsCbenefCobertos.includes('10'),
    false,
    'CST 10 nunca pode aparecer em cstsCbenefCobertos (Rejeição 928)'
  );

  // Retrocompatibilidade das funções existentes
  const cbenef = resolverCbenefPr({ codigo: 'PR830001', cst: '51', dataFatoGerador: '2026-06-01' });
  assert.equal(cbenef.valido, true);
  const mvaExcl = consultarMvaStPr({ ncm: '84715010', dataFatoGerador: '2026-06-01' });
  assert.equal(mvaExcl.sujeitoSt, false);
  assert.equal(mvaExcl.excluidoDaSt, true);

  // Isomorfismo estrito em lib/engine/tabelas-pr.ts
  const src = readFileSync(join(ROOT, 'lib/engine/tabelas-pr.ts'), 'utf8');
  assert.equal(/from\s+['"]node:|import\s+['"]node:/.test(src), false, 'tabelas-pr.ts não pode importar node:*');
  assert.equal(/from\s+['"][^'"]*components\//.test(src), false, 'tabelas-pr.ts respeita DEP-1');
});

test('E7.1-2 --dry-run valida diff e cobertura em fixtures temporárias sem mutar arquivos alvo (e no-op sem fonte)', async () => {
  // Sem fonte local em data/raw/sefa-pr -> exit 0 limpo sem mutar
  const rawVazio = await mkdtemp(join(tmpdir(), 'e7-noop-'));
  try {
    const resNoop = rodarSyncCli(['--dry-run', '--json', `--raw-dir=${rawVazio}`]);
    assert.equal(resNoop.status, 0, `--dry-run sem fontes deve sair 0: ${resNoop.stderr}`);
    const relNoop = JSON.parse(resNoop.stdout);
    assert.equal(relNoop.modoExecucao, 'dry-run');
    assert.equal(relNoop.cbenef.executado, false);
    assert.equal(relNoop.mvaSt.executado, false);
  } finally {
    await rm(rawVazio, { recursive: true, force: true });
  }

  const workDir = await mkdtemp(join(tmpdir(), 'e7-dry-'));
  try {
    const cbenefTarget = join(workDir, 'cbenef-pr.json');
    const mvaTarget = join(workDir, 'mva-st-pr.json');
    await copyFile(join(ROOT, 'rules/cbenef-pr.json'), cbenefTarget);
    await copyFile(join(ROOT, 'rules/mva-st-pr.json'), mvaTarget);
    const antesCbenef = await readFile(cbenefTarget, 'utf8');
    const antesMva = await readFile(mvaTarget, 'utf8');

    const srcCbenef = join(workDir, 'tabela_52_teste.csv');
    const srcMva = join(workDir, 'anexo_ix_teste.csv');
    await writeFile(
      srcCbenef,
      [
        'codigo;cstPermitidos;tipoBeneficio;norma;vigenciaInicio;vigenciaFim;prefixosNcm;atoLegal;fonteOficial',
        'PR800099;40,41;isencao_teste_sefa;Anexo V RICMS/PR Teste;2024-01-01;;3004;Decreto Teste 2024;Tabela 5.2 SEFA/PR',
      ].join('\n'),
      'utf8'
    );
    await writeFile(
      srcMva,
      [
        'ncm;prefixoNcm;cest;mvaOriginalPct;segmento;vigenciaInicio;vigenciaFim;atoLegal;fonteOficial',
        '2106.90.30;2106;17.049.00;45,50%;Suplementos alimentares;2024-01-01;;RICMS/PR Anexo IX;Anexo IX PR',
      ].join('\n'),
      'utf8'
    );

    const res = rodarSyncCli([
      '--dry-run',
      '--json',
      `--source-cbenef=${srcCbenef}`,
      `--source-mva=${srcMva}`,
      `--cbenef-target=${cbenefTarget}`,
      `--mva-target=${mvaTarget}`,
    ]);
    assert.equal(res.status, 0, `--dry-run falhou: ${res.stderr}`);
    const rel = JSON.parse(res.stdout);
    assert.equal(rel.modoExecucao, 'dry-run');
    assert.deepEqual(rel.cbenef.inclusoes, ['PR800099']);
    assert.deepEqual(rel.mvaSt.inclusoes, ['21069030|1704900|2024-01-01']);
    assert.ok(rel.cobertura.depois.totalCbenef === rel.cobertura.antes.totalCbenef + 1);
    assert.ok(rel.cobertura.depois.totalMvaSt === rel.cobertura.antes.totalMvaSt + 1);
    assert.ok(rel.cobertura.depois.segmentos.includes('Suplementos alimentares'));

    // Arquivos alvo permanecem 100% intactos em --dry-run
    assert.equal(await readFile(cbenefTarget, 'utf8'), antesCbenef);
    assert.equal(await readFile(mvaTarget, 'utf8'), antesMva);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('E7.1-3 Rejeição automática de conflito ST com NCM excluído (8471.50.10 / Decreto 12.828/2026) vs histórico encerrado', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'e7-st-'));
  try {
    const cbenefTarget = join(workDir, 'cbenef-pr.json');
    const mvaTarget = join(workDir, 'mva-st-pr.json');
    await copyFile(join(ROOT, 'rules/cbenef-pr.json'), cbenefTarget);
    await copyFile(join(ROOT, 'rules/mva-st-pr.json'), mvaTarget);
    const antesMva = await readFile(mvaTarget, 'utf8');

    // Caso 1: 8471.50.10 vigente (sem vigenciaFim) -> colide com Decreto 12.828/2026 -> exit 1 obrigatório
    const mvaConflito = join(workDir, 'mva_conflito_8471.csv');
    await writeFile(
      mvaConflito,
      [
        'ncm;prefixoNcm;cest;mvaOriginalPct;segmento;vigenciaInicio;vigenciaFim',
        '84715010;8471;2103000;35,0;Equipamentos de informática;2017-10-01;',
      ].join('\n'),
      'utf8'
    );

    const resConflito = rodarSyncCli([
      '--apply',
      '--json',
      `--source-mva=${mvaConflito}`,
      `--cbenef-target=${cbenefTarget}`,
      `--mva-target=${mvaTarget}`,
    ]);
    assert.equal(resConflito.status, 1, 'Conflito ST vigente com 8471.50.10 deve abortar com exit 1');
    const errObj = JSON.parse(resConflito.stderr.trim());
    assert.equal(errObj.codigo, 'CONFLITO_EXCLUSAO_ST_PR');
    assert.ok(errObj.mensagem.includes('84715010') && errObj.mensagem.includes('12.828/2026'));
    assert.equal(await readFile(mvaTarget, 'utf8'), antesMva, 'Target não pode ser gravado em erro');

    // Caso 2: 8471.50.10 com vigenciaFim=2026-02-28 (anterior a 2026-03-01) -> histórico válido aceito
    const mvaHistorico = join(workDir, 'mva_hist_8471.csv');
    await writeFile(
      mvaHistorico,
      [
        'ncm;prefixoNcm;cest;mvaOriginalPct;segmento;vigenciaInicio;vigenciaFim;atoLegal',
        '84715010;8471;2103000;35,0;Equipamentos de informática (histórico);2017-10-01;2026-02-28;Revogado Dec. 12.828/2026',
      ].join('\n'),
      'utf8'
    );

    const resHist = rodarSyncCli([
      '--apply',
      '--json',
      `--source-mva=${mvaHistorico}`,
      `--cbenef-target=${cbenefTarget}`,
      `--mva-target=${mvaTarget}`,
    ]);
    assert.equal(resHist.status, 0, `Registro histórico encerrado antes da revogação deve ser aceito: ${resHist.stderr}`);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('E7.1-4 Rejeição de cBenef inválido (^PR\\d{6}$), duplicado, Rejeição 928 e regressão de piso', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'e7-val-'));
  try {
    const cbenefTarget = join(workDir, 'cbenef-pr.json');
    const mvaTarget = join(workDir, 'mva-st-pr.json');
    await copyFile(join(ROOT, 'rules/cbenef-pr.json'), cbenefTarget);
    await copyFile(join(ROOT, 'rules/mva-st-pr.json'), mvaTarget);
    const antesCbenef = await readFile(cbenefTarget, 'utf8');
    const antesMva = await readFile(mvaTarget, 'utf8');

    // 1) Código fora de PR\d{6}
    const fInvalido = join(workDir, 'cb_invalido.csv');
    await writeFile(
      fInvalido,
      'codigo;cstPermitidos;tipoBeneficio;norma\nXX123456;40;isencao;Anexo V\n',
      'utf8'
    );
    const rInv = rodarSyncCli([
      '--apply',
      '--json',
      `--source-cbenef=${fInvalido}`,
      `--cbenef-target=${cbenefTarget}`,
      `--mva-target=${mvaTarget}`,
    ]);
    assert.equal(rInv.status, 1);
    assert.equal(JSON.parse(rInv.stderr.trim()).codigo, 'CBENEF_FORMATO_INVALIDO');

    // 2) Duplicata
    const fDup = join(workDir, 'cb_dup.csv');
    await writeFile(
      fDup,
      [
        'codigo;cstPermitidos;tipoBeneficio;norma',
        'PR830099;51;diferimento;Art. 28',
        'PR830099;51;diferimento;Art. 28',
      ].join('\n'),
      'utf8'
    );
    const rDup = rodarSyncCli([
      '--apply',
      '--json',
      `--source-cbenef=${fDup}`,
      `--cbenef-target=${cbenefTarget}`,
      `--mva-target=${mvaTarget}`,
    ]);
    assert.equal(rDup.status, 1);
    assert.equal(JSON.parse(rDup.stderr.trim()).codigo, 'CBENEF_DUPLICADO');

    // 3) Rejeição 928 (CST 10 proibido)
    const f928 = join(workDir, 'cb_928.csv');
    await writeFile(
      f928,
      'codigo;cstPermitidos;tipoBeneficio;norma\nPR830099;10;st_proibida;Art. 10\n',
      'utf8'
    );
    const r928 = rodarSyncCli([
      '--apply',
      '--json',
      `--source-cbenef=${f928}`,
      `--cbenef-target=${cbenefTarget}`,
      `--mva-target=${mvaTarget}`,
    ]);
    assert.equal(r928.status, 1);
    assert.equal(JSON.parse(r928.stderr.trim()).codigo, 'CBENEF_REJEICAO_928');

    // 4) Regressão de piso (--mode=replace com menos itens que o piso atual)
    const fPisoCb = join(workDir, 'cb_piso.csv');
    await writeFile(
      fPisoCb,
      'codigo;cstPermitidos;tipoBeneficio;norma\nPR830099;51;diferimento;Art. 28\n',
      'utf8'
    );
    const rPisoCb = rodarSyncCli([
      '--apply',
      '--mode=replace',
      '--json',
      `--source-cbenef=${fPisoCb}`,
      `--cbenef-target=${cbenefTarget}`,
      `--mva-target=${mvaTarget}`,
    ]);
    assert.equal(rPisoCb.status, 1);
    assert.equal(JSON.parse(rPisoCb.stderr.trim()).codigo, 'REGRESSAO_PISO_CBENEF');

    const fPisoMva = join(workDir, 'mva_piso.csv');
    await writeFile(
      fPisoMva,
      'ncm;prefixoNcm;cest;mvaOriginalPct;segmento\n21069030;2106;1704900;45,5;Suplementos\n',
      'utf8'
    );
    const rPisoMva = rodarSyncCli([
      '--apply',
      '--mode=replace',
      '--json',
      `--source-mva=${fPisoMva}`,
      `--cbenef-target=${cbenefTarget}`,
      `--mva-target=${mvaTarget}`,
    ]);
    assert.equal(rPisoMva.status, 1);
    assert.equal(JSON.parse(rPisoMva.stderr.trim()).codigo, 'REGRESSAO_PISO_MVA');

    assert.equal(await readFile(cbenefTarget, 'utf8'), antesCbenef);
    assert.equal(await readFile(mvaTarget, 'utf8'), antesMva);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('E7.1-5 --apply executa escrita atômica sem .tmp residual e garante idempotência (diff zero na 2ª execução)', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'e7-idem-'));
  try {
    const cbenefTarget = join(workDir, 'cbenef-pr.json');
    const mvaTarget = join(workDir, 'mva-st-pr.json');
    await copyFile(join(ROOT, 'rules/cbenef-pr.json'), cbenefTarget);
    await copyFile(join(ROOT, 'rules/mva-st-pr.json'), mvaTarget);

    const srcCbenef = join(workDir, 'cbenef_oficial.json');
    const srcMva = join(workDir, 'mva_oficial.json');

    await writeFile(
      srcCbenef,
      JSON.stringify({
        itens: [
          {
            codigo: 'PR820099',
            cstPermitidos: ['20'],
            tipoBeneficio: 'reducao_bc_cesta',
            norma: 'Anexo VI RICMS/PR Teste',
            vigenciaInicio: '2024-01-01',
            vigenciaFim: null,
            atoLegal: 'Decreto Teste PR',
            fonteOficial: 'Tabela 5.2 Oficial',
          },
        ],
      }),
      'utf8'
    );
    await writeFile(
      srcMva,
      JSON.stringify({
        itens: [
          {
            ncm: '21069030',
            prefixoNcm: '2106',
            cest: '1704900',
            mvaOriginalPct: 45.5,
            segmento: 'Suplementos alimentares',
            vigenciaInicio: '2024-01-01',
            vigenciaFim: null,
            atoLegal: 'Anexo IX RICMS/PR',
            fonteOficial: 'SEFA/PR Anexo IX',
          },
        ],
      }),
      'utf8'
    );

    // 1ª execução (--apply)
    const rel1 = await executarSyncSefaPr({
      cwd: ROOT,
      apply: true,
      sourceCbenef: srcCbenef,
      sourceMva: srcMva,
      cbenefTarget,
      mvaTarget,
      autoDiscover: false,
    });
    assert.equal(rel1.modoExecucao, 'apply');
    assert.deepEqual(rel1.cbenef.inclusoes, ['PR820099']);
    assert.deepEqual(rel1.mvaSt.inclusoes, ['21069030|1704900|2024-01-01']);
    assert.equal(rel1.cbenef.alterado, true);
    assert.equal(rel1.mvaSt.alterado, true);

    const arqList = await readdir(workDir);
    assert.equal(
      arqList.some((f) => f.includes('.tmp-')),
      false,
      'Não deve restar nenhum arquivo .tmp após rename atômico'
    );

    const cbenefPos1 = await readFile(cbenefTarget, 'utf8');
    const mvaPos1 = await readFile(mvaTarget, 'utf8');
    assert.ok(JSON.parse(cbenefPos1).itens.some((i) => i.codigo === 'PR820099' && i.atoLegal === 'Decreto Teste PR'));
    assert.ok(JSON.parse(mvaPos1).itens.some((i) => i.ncm === '21069030' && i.fonteOficial === 'SEFA/PR Anexo IX'));

    // 2ª execução sobre exatamente os mesmos insumos -> diff zero
    const rel2 = await executarSyncSefaPr({
      cwd: ROOT,
      apply: true,
      sourceCbenef: srcCbenef,
      sourceMva: srcMva,
      cbenefTarget,
      mvaTarget,
      autoDiscover: false,
    });
    assert.equal(rel2.cbenef.inclusoes.length, 0);
    assert.equal(rel2.cbenef.atualizacoes.length, 0);
    assert.equal(rel2.cbenef.alterado, false);
    assert.equal(rel2.mvaSt.inclusoes.length, 0);
    assert.equal(rel2.mvaSt.atualizacoes.length, 0);
    assert.equal(rel2.mvaSt.alterado, false);
    assert.equal(await readFile(cbenefTarget, 'utf8'), cbenefPos1);
    assert.equal(await readFile(mvaTarget, 'utf8'), mvaPos1);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});
