import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  consultarMetadadosCbenefPr,
  consultarMvaStPr,
  getMetricasCoberturaPr,
  resolverCbenefPr,
} from '../lib/engine/tabelas-pr.ts';
import { verificarExclusaoStPr } from '../lib/engine/matriz-icms-pr.ts';
import { resolverAliquotasVigentesDePara } from '../lib/fiscal/de-para/aliquotas-vigentes.ts';
import { construirItemDePara } from '../lib/fiscal/de-para/builder-de-para.ts';
import {
  executarSyncSefaPr,
  extrairCbenefDePaginasPosicionais,
  extrairEnriquecimentoTabela52DePaginasPosicionais,
  extrairMvaDePaginasPosicionais,
  normalizarKerningDescricao,
} from '../scripts/sefa-pr-sync.mjs';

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
    assert.deepEqual(rel.mvaSt.inclusoes, ['21069030|1704900|ATIVO']);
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
    assert.deepEqual(rel1.mvaSt.inclusoes, ['21069030|1704900|ATIVO']);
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

test('E7.2-1 Carga real SEFA/PR expandida valida métricas, DT FINAL, zero Rejeição 928, atoLegal/fonteOficial e MVA oficial 33030010', () => {
  const metricas = getMetricasCoberturaPr('2026-06-01');
  assert.ok(metricas.totalCbenef >= 450, `Esperado >= 450 cBenef, obtido ${metricas.totalCbenef}`);
  assert.ok(metricas.totalMvaSt >= 150, `Esperado >= 150 MVA-ST, obtido ${metricas.totalMvaSt}`);
  assert.ok(metricas.segmentosCobertos.length >= 15, `Esperado >= 15 segmentos, obtido ${metricas.segmentosCobertos.length}`);
  assert.equal(metricas.cstsCbenefCobertos.includes('10'), false, 'CST 10 proibido pela Rejeição 928');

  const cbenefJson = JSON.parse(readFileSync(join(ROOT, 'rules/cbenef-pr.json'), 'utf8'));
  const mvaJson = JSON.parse(readFileSync(join(ROOT, 'rules/mva-st-pr.json'), 'utf8'));

  assert.ok(
    cbenefJson.itens.some((i) => typeof i.vigenciaFim === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(i.vigenciaFim)),
    'Tabela 5.2 V27 deve preservar coluna DT FINAL (vigenciaFim)'
  );
  assert.ok(
    cbenefJson.itens.every((i) => i.fonteOficial && i.atoLegal),
    'Todos os itens de cBenef devem possuir fonteOficial e atoLegal'
  );
  const FONTE_ESPERADA_MVA =
    'SEFA/PR Resolução SEFA nº 571/2019 (compilação 2020-06; cortes Dec. 6.048/2024 e 12.828/2026)';
  const mvaOficiais571 = mvaJson.itens.filter((i) => i.fonteOficial === FONTE_ESPERADA_MVA);
  assert.ok(mvaOficiais571.length >= 340, `Esperado >= 340 itens da Resolução SEFA 571/2019, obtido ${mvaOficiais571.length}`);
  assert.ok(
    mvaOficiais571.every((i) => i.atoLegal === 'Resolução SEFA nº 571/2019'),
    'Todos os itens carregados da Resolução SEFA 571/2019 devem possuir atoLegal padrão'
  );

  const mva3303 = mvaJson.itens.find((i) => i.ncm === '33030010');
  assert.ok(mva3303, '33030010 deve constar em rules/mva-st-pr.json');
  assert.equal(mva3303.mvaOriginalPct, 40.83);
  assert.equal(mva3303.atoLegal, 'Resolução SEFA nº 571/2019');
  assert.ok(
    String(mva3303.descricao || '').toLowerCase().includes('perfumes'),
    `Descrição de 33030010 não deve vazar do item anterior; obtido: ${mva3303.descricao}`
  );

  const mvaAguaColonia = mvaJson.itens.find((i) => i.ncm === '33030020');
  assert.ok(mvaAguaColonia, '33030020 deve constar em rules/mva-st-pr.json');
  assert.equal(mvaAguaColonia.descricao, 'Águas-de-colônia');

  const sec24ExcluidosVigentes = mvaJson.itens.filter(
    (i) => /^130(?:1[3-9]|2[0-8])\d{2}$/.test(String(i.cest || '')) && !i.vigenciaFim
  );
  assert.equal(
    sec24ExcluidosVigentes.length,
    0,
    'Posições 13 a 28 da Seção XXIV (Decreto PR nº 6.048/2024) nunca podem constar como vigentes'
  );
});

test('E7.2-2 Regressão posicional PDF: cabeçalhos repetidos, DT FINAL V27, blocos entre aspas, Revogado, SEÇÃO XXIX, Decretos 6.048/12.828 e não vazamento de descrição', () => {
  // 1) Tabela 5.2 cBenef V27 com 2 páginas, cabeçalho repetido e DT FINAL
  const pagCbenef1 = [
    { x: 200, y: 1014, s: 'CST 40' },
    { x: 260, y: 1014, s: 'CST 10' },
    { x: 320, y: 1014, s: 'CST 51' },
    { x: 1050, y: 1014, s: 'DT INÍCIO' },
    { x: 1120, y: 1014, s: 'DT FINAL' },
    { x: 1410, y: 1014, s: 'DESCRIÇÃO' },
    { x: 70, y: 950, s: 'PR800100' },
    { x: 200, y: 950, s: 'SIM' },
    { x: 1050, y: 950, s: '01/08/2018' },
    { x: 1120, y: 950, s: '31/12/2025' },
    { x: 1275, y: 950, s: 'Isenção hortifrutigranjeiros Anexo V RICMS/2017' },
  ];
  const pagCbenef2 = [
    // Cabeçalho repetido na página 2
    { x: 200, y: 1014, s: 'CST 40' },
    { x: 320, y: 1014, s: 'CST 51' },
    { x: 1050, y: 1014, s: 'DT INÍCIO' },
    { x: 1120, y: 1014, s: 'DT FINAL' },
    { x: 1410, y: 1014, s: 'DESCRIÇÃO' },
    { x: 70, y: 950, s: 'PR830100' },
    { x: 320, y: 950, s: 'SIM' },
    { x: 1050, y: 950, s: '01/01/2020' },
    { x: 1275, y: 950, s: 'Diferimento parcial Art. 28 Anexo VIII RICMS/2017' },
  ];
  const cbenefParsed = extrairCbenefDePaginasPosicionais([pagCbenef1, pagCbenef2]);
  assert.equal(cbenefParsed.length, 2);
  assert.equal(cbenefParsed[0].codigo, 'PR800100');
  assert.deepEqual(cbenefParsed[0].cstPermitidos, ['40']);
  assert.equal(cbenefParsed[0].vigenciaInicio, '2018-08-01');
  assert.equal(cbenefParsed[0].vigenciaFim, '2025-12-31');
  assert.equal(cbenefParsed[1].codigo, 'PR830100');
  assert.deepEqual(cbenefParsed[1].cstPermitidos, ['51']);
  assert.equal(cbenefParsed[1].vigenciaFim, null);

  // 2) Resolução SEFA 571/2019: bloco entre aspas (Redação original), citação + gap vertical sem vazamento,
  //    Revogado o item, seção excluída (Seção IV Celulares Dec. 12.828/2026) e parada em SEÇÃO XXIX
  const pagMva1 = [
    { x: 100, y: 680, s: 'SEÇÃO XX' },
    { x: 179, y: 650, s: '20.006.00' },
    { x: 268, y: 650, s: '33.01' },
    { x: 349, y: 650, s: 'Óleos essenciais' },
    { x: 467, y: 650, s: '54,59' },
    { x: 349, y: 638, s: 'chamados "concretos"' },
    { x: 349, y: 626, s: '"absolutos"; resinóides' },
    { x: 349, y: 605, s: '(Convêni os ICMS 92/2015' },
    { x: 349, y: 593, s: 'e 146/2015)' },
    // Item 7 tem descrição acima da linha âncora
    { x: 349, y: 568, s: 'Perfumes' },
    { x: 349, y: 556, s: '(extratos)' },
    { x: 179, y: 540, s: '20.007.00' },
    { x: 268, y: 540, s: '3303.00.10' },
    { x: 467, y: 540, s: '40,83' },
    // Item revogado na sequência
    { x: 179, y: 480, s: '20.099.00' },
    { x: 268, y: 480, s: '3307.90.00' },
    { x: 349, y: 480, s: 'Item antigo' },
    { x: 467, y: 480, s: '99,99' },
    { x: 110, y: 460, s: 'Revogado o item pelo art. 2º da Res. 889/2019.' },
    // Citação histórica entre aspas NÃO deve gerar item vigente nem vazar MVA antigo
    { x: 110, y: 430, s: 'Redação original em vigor de 01/07/2019 a 31/12/2019:' },
    { x: 110, y: 410, s: '"10 20.007.00 3303.00.10 Perfumes antigos 58,00"' },
    // Seção IV (Decreto 12.828/2026) deve ir para descartadosSecaoRevogada
    { x: 100, y: 360, s: 'SEÇÃO IV' },
    { x: 179, y: 330, s: '21.053.01' },
    { x: 268, y: 330, s: '8517.12.31' },
    { x: 349, y: 330, s: 'Telefones celulares' },
    { x: 467, y: 330, s: '22,00' },
  ];
  const pagMva2 = [
    // Retificações na Seção XXIX devem parar imediatamente o parser
    { x: 100, y: 680, s: 'SEÇÃO XXIX' },
    { x: 179, y: 640, s: '20.007.00' },
    { x: 268, y: 640, s: '3303.00.10' },
    { x: 349, y: 640, s: 'Onde se lê: 99,99' },
    { x: 467, y: 640, s: '99,99' },
  ];

  const mvaParsed = extrairMvaDePaginasPosicionais([pagMva1, pagMva2]);
  const ncmsAtivos = mvaParsed.itens.map((i) => `${i.cest}:${i.ncm}:${i.mvaOriginalPct}`);
  assert.deepEqual(ncmsAtivos, ['2000600:33010000:54.59', '2000700:33030010:40.83']);
  assert.equal(mvaParsed.itens[0].descricao.includes('Perfumes'), false, 'Não vazar descrição do item seguinte');
  assert.equal(mvaParsed.itens[1].descricao, 'Perfumes (extratos)');
  assert.ok(
    mvaParsed.descartadosSecaoRevogada.some((d) => d.cest === '20.099.00' || d.cest === '2009900'),
    'Item com "Revogado o item" deve ser descartado'
  );
  assert.ok(
    mvaParsed.descartadosSecaoRevogada.some((d) => d.secao === 'IV'),
    'Seção IV (Decreto 12.828/2026) deve ser descartada'
  );
});

test('E7.2-3 Expansão reduz PENDENCIA_COBERTURA real para NCMs do Anexo IX e preserva NAO_LISTADO para vestuário fora do Anexo IX', () => {
  const marco = JSON.parse(readFileSync(join(ROOT, 'rules/marco-legal.json'), 'utf8'));
  const reforma = JSON.parse(readFileSync(join(ROOT, 'public/data/reforma.json'), 'utf8'));

  // 73181500 (parafusos), 39269090 (mamadeiras/chupetas plástico), 33030020 (águas-de-colônia) agora estão cobertos!
  for (const ncmCoberto of ['73181500', '39269090', '33030020']) {
    const res = resolverAliquotasVigentesDePara({
      ncm: ncmCoberto,
      origemTabelaA: '0',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      crtEmitente: '3',
      regimeTributario: 'presumido',
      finalidade: 'revenda',
      dataFatoGerador: '2026-06-01',
      anoCalendario: 2026,
      marcoLegal: marco,
      reforma,
    });
    assert.equal(res.stStatus, 'SUJEITO_ST', `${ncmCoberto} deve ter cobertura SUJEITO_ST`);
    assert.ok(!res.coberturaParcialMvaSt, `${ncmCoberto} não deve marcar PENDENCIA_COBERTURA`);
  }

  // 61091000 (camiseta de algodão — vestuário não sujeito à ST no PR) continua fora do Anexo IX
  const resFora = resolverAliquotasVigentesDePara({
    ncm: '61091000',
    origemTabelaA: '0',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    crtEmitente: '3',
    regimeTributario: 'presumido',
    finalidade: 'revenda',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(resFora.stStatus, 'NAO_LISTADO_TABELA_PARCIAL');
  assert.equal(resFora.coberturaParcialMvaSt, true);
});

test('E7.2b-1 Auditoria normativa pré-merge: Seção II (CEST 21 via Dec. 12.828), Seção XXIV (1–12 vigentes vs 13–28 excluídas) e kerning conservador', async () => {
  // 1) Seção II: parser extrai o item sem corte arbitrário de seção; exclusão ocorre pelo Decreto 12.828/2026 (CEST 21)
  const pagSec2 = [
    [
      { x: 266, y: 586, s: 'SEÇÃO II' },
      { x: 114, y: 566, s: 'DAS OPERAÇÕES COM ACUMULADORES ELÉTRICOS' },
      { x: 349, y: 385, s: 'Outros' },
      { x: 349, y: 373, s: 'acumuladores' },
      { x: 179, y: 358, s: '21.039.00' },
      { x: 268, y: 358, s: '8507.80.00' },
      { x: 475, y: 358, s: '40' },
    ],
  ];
  const parsedSec2 = extrairMvaDePaginasPosicionais(pagSec2);
  assert.equal(parsedSec2.itens.length, 1, 'Seção II não deve ser descartada por hardcode de seção no parser');
  assert.equal(parsedSec2.itens[0].cest, '2103900');
  assert.equal(parsedSec2.itens[0].segmento, 'Acumuladores elétricos');

  const workDir = await mkdtemp(join(tmpdir(), 'e72b-audit-'));
  try {
    const cbenefTarget = join(workDir, 'cbenef-pr.json');
    const mvaTarget = join(workDir, 'mva-st-pr.json');
    await copyFile(join(ROOT, 'rules/cbenef-pr.json'), cbenefTarget);
    await copyFile(join(ROOT, 'rules/mva-st-pr.json'), mvaTarget);

    // 1b) Via fonte tabular, 8507.80.00 | 2103900 (Seção II - Acumuladores elétricos) permanece VIGENTE
    //     e é ACEITO, enquanto Seção XXIII (ex.: 8528.72.00 | 2105000) segue bloqueada pelo Decreto 12.828/2026
    const srcSec2 = join(workDir, 'sec2_cest21.csv');
    await writeFile(
      srcSec2,
      'ncm;prefixoNcm;cest;mvaOriginalPct;segmento;vigenciaInicio;vigenciaFim\n85078000;8507;2103900;40,0;Acumuladores elétricos;2019-07-04;\n',
      'utf8'
    );
    const relSec2 = await executarSyncSefaPr({
      cwd: ROOT,
      apply: false,
      sourceMva: srcSec2,
      cbenefTarget,
      mvaTarget,
      autoDiscover: false,
    });
    assert.equal(relSec2.mvaSt.descartadosConflitoSt.length, 0, 'Seção II (8507.80.00 | 2103900) não é revogada pelo Dec. 12.828/2026');

    const srcSec23Conflito = join(workDir, 'sec23_cest21.csv');
    await writeFile(
      srcSec23Conflito,
      'ncm;prefixoNcm;cest;mvaOriginalPct;segmento;vigenciaInicio;vigenciaFim\n85287200;8528;2105000;35,0;Produtos eletrônicos e eletrodomésticos;2019-07-04;\n',
      'utf8'
    );
    await assert.rejects(
      executarSyncSefaPr({
        cwd: ROOT,
        apply: true,
        sourceMva: srcSec23Conflito,
        cbenefTarget,
        mvaTarget,
        autoDiscover: false,
      }),
      (err) => err?.codigo === 'CONFLITO_EXCLUSAO_ST_PR' && String(err.message).includes('12.828/2026')
    );

    // 2) Seção XXIV: posições 1 a 12 vigentes aceitas; posições 13 a 28 vigentes bloqueadas (Decreto 6.048/2024); histórico <= 2024-07-31 aceito
    const srcSec24Ok = join(workDir, 'sec24_ok.csv');
    await writeFile(
      srcSec24Ok,
      [
        'ncm;prefixoNcm;cest;mvaOriginalPct;segmento;vigenciaInicio;vigenciaFim',
        '30049099;3004;1301200;38,24;Medicamentos e produtos farmacêuticos (Lista Positiva);2019-07-04;',
        '30051010;3005;1301300;41,38;Produtos farmacêuticos (histórico revogado);2019-07-04;2024-07-31',
      ].join('\n'),
      'utf8'
    );
    const relSec24Ok = await executarSyncSefaPr({
      cwd: ROOT,
      apply: false,
      sourceMva: srcSec24Ok,
      cbenefTarget,
      mvaTarget,
      autoDiscover: false,
    });
    assert.equal(relSec24Ok.mvaSt.descartadosConflitoSt.length, 0);
    assert.ok(relSec24Ok.mvaSt.inclusoes.includes('30049099|1301200|ATIVO'));

    const srcSec24Excl = join(workDir, 'sec24_excl_13_28.csv');
    await writeFile(
      srcSec24Excl,
      'ncm;prefixoNcm;cest;mvaOriginalPct;segmento;vigenciaInicio;vigenciaFim\n30051010;3005;1302800;41,38;Produtos farmacêuticos posição 28;2019-07-04;\n',
      'utf8'
    );
    await assert.rejects(
      executarSyncSefaPr({
        cwd: ROOT,
        apply: true,
        sourceMva: srcSec24Excl,
        cbenefTarget,
        mvaTarget,
        autoDiscover: false,
      }),
      (err) => err?.codigo === 'CONFLITO_EXCLUSAO_ST_PR' && String(err.message).includes('6.048/2024')
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }

  // 3) Limpeza conservadora de kerning sem afetar siglas MAIÚSCULAS, números ou preposições/unidades
  assert.equal(
    normalizarKerningDescricao('Águas-de-colôni a (Convêni os ICMS 92/2015) — Bebid as hidroeletrolítica s em embalag em'),
    'Águas-de-colônia (Convênios ICMS 92/2015) — Bebidas hidroeletrolíticas em embalagem'
  );
  assert.equal(
    normalizarKerningDescricao('Água minera l com capacidade igual ou superior a 600 ml e tubo PVC 100 mm NCM 3303.00.20'),
    'Água mineral com capacidade igual ou superior a 600 ml e tubo PVC 100 mm NCM 3303.00.20'
  );

  // Também via juntarCelulasLinha (tokens PDF com largura w e gap <= 1.2pt)
  const pagKerning = [
    [
      { x: 179, y: 500, w: 40, s: '20.008.00' },
      { x: 268, y: 500, w: 45, s: '3303.00.20' },
      { x: 349, y: 500, w: 68, s: 'Águas-de-colôni' },
      { x: 417.15, y: 500, w: 5, s: 'a' },
      { x: 467, y: 500, w: 22, s: '31,75' },
    ],
  ];
  const parsedKern = extrairMvaDePaginasPosicionais(pagKerning);
  assert.equal(parsedKern.itens[0].descricao, 'Águas-de-colônia');
});

test('F1-1 Tabela 5.2 enriquecida: 503 códigos cBenef (inclui PR849998/PR849999), ajusteEfd E115, descricaoLegislacao sem vazamento e 14 multi-faixas', () => {
  const cbenefJson = JSON.parse(readFileSync(join(ROOT, 'rules/cbenef-pr.json'), 'utf8'));
  assert.equal(cbenefJson.itens.length, 503, `Esperado exatamente 503 códigos cBenef, obtido ${cbenefJson.itens.length}`);

  const porCodigo = new Map(cbenefJson.itens.map((i) => [i.codigo, i]));
  for (const novo of ['PR849998', 'PR849999']) {
    const it = porCodigo.get(novo);
    assert.ok(it, `${novo} deve constar em rules/cbenef-pr.json`);
    assert.deepEqual(it.cstPermitidos, ['50']);
    assert.equal(it.ajusteEfd?.registro, 'E115');
    assert.ok(it.ajusteEfd?.instrucao.includes('COD_INF_ADIC'));
  }

  const pr810000 = porCodigo.get('PR810000');
  assert.equal(
    pr810000?.descricaoLegislacao,
    undefined,
    'PR810000 (reconhecida judicialmente) não pode vazar descrição legislativa do PR810001'
  );
  assert.equal(pr810000?.ajusteEfd?.registro, 'E115');

  const pr810001 = porCodigo.get('PR810001');
  assert.ok(
    String(pr810001?.descricaoLegislacao || '').includes('AERONAVES'),
    'PR810001 deve conter descricaoLegislacao da TABELA_5_2_ISENCAO.pdf'
  );
  assert.equal(pr810001?.informacaoDeclaratoria, 'Isenção');

  const multiFaixas = cbenefJson.itens.filter((i) => Array.isArray(i.faixasVigencia) && i.faixasVigencia.length >= 2);
  assert.equal(multiFaixas.length, 14, `Esperado 14 códigos com múltiplas faixas históricas, obtido ${multiFaixas.length}`);
  assert.ok(porCodigo.get('PR810021')?.faixasVigencia?.length === 2);
  assert.ok(porCodigo.get('PR810110')?.faixasVigencia?.length === 2);
  assert.ok(porCodigo.get('PR820018')?.faixasVigencia?.length === 2);
  assert.ok(porCodigo.get('PR840026')?.faixasVigencia?.length === 2);
});

test('F1-2 Seção II restaurada (8507.80.00 | 21.039.00 | MVA 40% em 22 segmentos) e trava contra arquivos em quarentena', async () => {
  const mvaJson = JSON.parse(readFileSync(join(ROOT, 'rules/mva-st-pr.json'), 'utf8'));
  assert.equal(mvaJson.itens.length, 354, `Esperado 354 itens MVA-ST, obtido ${mvaJson.itens.length}`);

  const metricas = getMetricasCoberturaPr('2026-06-01');
  assert.equal(metricas.segmentosCobertos.length, 22, `Esperado 22 segmentos cobertos, obtido ${metricas.segmentosCobertos.length}`);
  assert.ok(metricas.segmentosCobertos.includes('Acumuladores elétricos'));

  assert.equal(verificarExclusaoStPr('85078000', '2103900', '2026-06-01').excluidoDaSt, false);
  assert.equal(verificarExclusaoStPr('84715010', '2103000', '2026-06-01').excluidoDaSt, true);
  assert.equal(verificarExclusaoStPr('85171231', '2105301', '2026-06-01').excluidoDaSt, true);

  const mvaAcumulador = consultarMvaStPr({ ncm: '85078000', cest: '2103900', dataFatoGerador: '2026-06-01' });
  assert.equal(mvaAcumulador.sujeitoSt, true);
  assert.equal(mvaAcumulador.mvaOriginalPct, 40);
  assert.equal(Boolean(mvaAcumulador.excluidoDaSt), false);

  // Guarda de quarentena contra RICMS 2012 (106201206080) e redação histórica 2017 (anexo182608_43741)
  await assert.rejects(
    executarSyncSefaPr({
      cwd: ROOT,
      apply: false,
      sourceMva: 'data/raw/sefa-pr/106201206080.pdf',
      autoDiscover: false,
    }),
    (err) => err?.codigo === 'FONTE_QUARENTENA'
  );
  await assert.rejects(
    executarSyncSefaPr({
      cwd: ROOT,
      apply: false,
      sourceMva: 'data/raw/sefa-pr/anexo182608_43741.pdf',
      autoDiscover: false,
    }),
    (err) => err?.codigo === 'FONTE_QUARENTENA'
  );
});

test('F1-3 Parser posicional sintético da Tabela 5.2 Completa/Isenção e idempotência real sobre data/raw/sefa-pr', async () => {
  const pagCompleta = [
    [
      { x: 22.8, y: 791.1, s: 'CÓDIGO' },
      { x: 61.6, y: 794.4, s: 'INFORMAÇÃO' },
      { x: 58.3, y: 787.7, s: 'DECLARATÓRIA' },
      { x: 166, y: 791.1, s: 'DESCRIÇÃO' },
      { x: 264.6, y: 791.1, s: 'DT INÍCIO' },
      { x: 308.2, y: 791.1, s: 'DT FINAL' },
      { x: 440.6, y: 791.1, s: 'AJUSTE - EFD' },
      { x: 21, y: 725, s: 'PR810021' },
      { x: 65, y: 725, s: 'Isenção' },
      { x: 114, y: 725, s: 'Isenção Cesta Básica v1' },
      { x: 263, y: 725, s: '01/08/2018' },
      { x: 306, y: 725, s: '09/09/2019' },
      { x: 346, y: 725, s: 'Gerar o registro E115, informando COD_INF_ADIC.' },
      { x: 21, y: 680, s: 'PR810021' },
      { x: 65, y: 680, s: 'Isenção' },
      { x: 114, y: 680, s: 'Isenção Cesta Básica v2' },
      { x: 263, y: 680, s: '10/09/2019' },
      { x: 346, y: 680, s: 'Gerar o registro E115, informando COD_INF_ADIC.' },
    ],
  ];
  const mapaComp = extrairEnriquecimentoTabela52DePaginasPosicionais(pagCompleta, { tipo: 'completa' });
  const itemComp = mapaComp.get('PR810021');
  assert.ok(itemComp);
  assert.equal(itemComp.ajusteEfd?.registro, 'E115');
  assert.equal(itemComp.faixasVigencia?.length, 2);
  assert.equal(itemComp.vigenciaInicio, '2018-08-01');
  assert.equal(itemComp.vigenciaFim, null);

  const pagIsencao = [
    [
      { x: 24.6, y: 799, s: 'CÓDIGO' },
      { x: 54.3, y: 801.2, s: 'INFORMAÇÃO' },
      { x: 52, y: 796.7, s: 'DECLARATÓRIA' },
      { x: 123.3, y: 799, s: 'DESCRIÇÃO' },
      { x: 185.5, y: 799, s: 'DT INÍCIO' },
      { x: 215.1, y: 799, s: 'DT FINAL' },
      { x: 305.1, y: 799, s: 'AJUSTE - EFD' },
      { x: 460.6, y: 799, s: 'DESCRIÇÃO LEGISLAÇÃO' },
      { x: 23.2, y: 777.9, s: 'PR810000' },
      { x: 61.1, y: 777.9, s: 'Isenção' },
      { x: 93.5, y: 777.9, s: 'Isenção judicial' },
      { x: 184.7, y: 777.9, s: '01/08/2018' },
      { x: 241, y: 777.9, s: 'Gerar o registro E115, informando COD_INF_ADIC.' },
      { x: 23.2, y: 720.3, s: 'PR810001' },
      { x: 61.1, y: 720.3, s: 'Isenção' },
      { x: 93.5, y: 720.3, s: 'Isenção item 1 Anexo V' },
      { x: 184.7, y: 720.3, s: '01/08/2018' },
      { x: 241, y: 720.3, s: 'Gerar o registro E115, informando COD_INF_ADIC.' },
      { x: 410, y: 722.5, s: '1 Operações com AERONAVES' },
      { x: 410, y: 718, s: 'Convênio ICMS 65/2007.' },
    ],
  ];
  const mapaIsen = extrairEnriquecimentoTabela52DePaginasPosicionais(pagIsencao, { tipo: 'isencao' });
  assert.equal(mapaIsen.get('PR810000')?.descricaoLegislacao, undefined);
  assert.ok(String(mapaIsen.get('PR810001')?.descricaoLegislacao || '').includes('AERONAVES'));

  if (
    existsSync(join(ROOT, 'data/raw/sefa-pr/tabela-cbenef-pr-v27-2026-07.pdf')) &&
    existsSync(join(ROOT, 'data/raw/sefa-pr/TABELA_5_2_COMPLETA.pdf')) &&
    existsSync(join(ROOT, 'data/raw/sefa-pr/TABELA_5_2_ISENCAO.pdf')) &&
    existsSync(join(ROOT, 'data/raw/sefa-pr/resolucao-sefa-571-2019-mva.pdf'))
  ) {
    const res = rodarSyncCli(['--dry-run', '--json']);
    assert.equal(res.status, 0, `--dry-run real falhou: ${res.stderr}`);
    const rel = JSON.parse(res.stdout);
    assert.equal(rel.cbenef.depois, 503);
    assert.equal(rel.cbenef.alterado, false, '2ª execução dry-run cBenef deve ter alterado === false (idempotente)');
    assert.equal(rel.mvaSt.depois, 354);
    assert.equal(rel.mvaSt.alterado, false, '2ª execução dry-run MVA-ST deve ter alterado === false (idempotente)');
    assert.equal(rel.cobertura.depois.segmentos.length, 22);
  }
});

test('F1-4 consultarMetadadosCbenefPr e instrução EFD Registro E115 no Playbook/De-Para', () => {
  const marco = JSON.parse(readFileSync(join(ROOT, 'rules/marco-legal.json'), 'utf8'));
  const reforma = JSON.parse(readFileSync(join(ROOT, 'public/data/reforma.json'), 'utf8'));

  const meta = consultarMetadadosCbenefPr('pr830001', '2026-06-01');
  assert.ok(meta);
  assert.equal(meta.ajusteEfd?.registro, 'E115');
  assert.ok(meta.ajusteEfd?.instrucao.includes('VL_INF_ADIC'));

  assert.equal(consultarMetadadosCbenefPr('SEM_CBENEF', '2026-06-01'), null);
  assert.equal(consultarMetadadosCbenefPr('PR810111', '2026-06-01'), null, 'Código encerrado em 2019-09-30 não deve estar vigente em 2026-06-01');
  assert.ok(consultarMetadadosCbenefPr('PR810111', '2019-09-15'), 'Código deve estar vigente dentro da faixa histórica');

  const itemComEfd = construirItemDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'ITEM-E115',
    descricaoProduto: 'Produto com diferimento parcial Art. 28',
    ncmAtual: '84224090',
    ncmRecomendado: '84224090',
    cfopAtual: '5102',
    cstOuCsosnAtual: '51',
    cstOuCsosnRecomendado: '51',
    cBenefAtual: 'PR830001',
    cBenefRecomendado: 'PR830001',
    origemMercadoria: '0',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    regimeTributario: 'lucro_real',
    finalidadeOperacao: 'revenda',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
  });

  const campoCbenef = itemComEfd.camposComparativos.find((c) => c.campo === 'cBenef');
  assert.ok(campoCbenef?.justificativa.includes('E115'));
  assert.ok(campoCbenef?.justificativa.includes('COD_INF_ADIC=PR830001'));

  const passoE115 = itemComEfd.playbookConformidade.find((p) => p.acao.includes('Registro E115'));
  assert.ok(passoE115, 'Playbook deve incluir passo objetivo de escrituração do Registro E115');
  assert.equal(passoE115.responsavel, 'CONTABIL');
  assert.equal(passoE115.codigoAjusteEfd, 'PR830001');
  assert.ok(
    passoE115.acao.includes('COD_INF_ADIC=PR830001') &&
      passoE115.acao.includes('VL_INF_ADIC') &&
      passoE115.acao.includes('DESCR_COMPL_AJ')
  );

  // Item tributado normalmente (CST 00 / SEM_CBENEF) NÃO deve receber passo E115
  const itemSemCbenef = construirItemDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'ITEM-SEM-E115',
    descricaoProduto: 'Mercadoria tributada integralmente',
    ncmAtual: '73181500',
    cfopAtual: '5102',
    cstOuCsosnAtual: '00',
    cBenefAtual: 'SEM_CBENEF',
    origemMercadoria: '0',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    regimeTributario: 'lucro_real',
    finalidadeOperacao: 'revenda',
    dataFatoGerador: '2026-06-01',
    anoCalendario: 2026,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(
    itemSemCbenef.playbookConformidade.some((p) => p.acao.includes('Registro E115')),
    false,
    'Item com SEM_CBENEF não deve gerar instrução de Registro E115'
  );
});
