/**
 * Suíte de Regressão e Integridade Estrutural das Tabelas Legais & Coletor RICMS/PR.
 * 100% determinística e offline (zero chamadas de rede).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

import { verificarExclusaoStPr } from '../lib/engine/matriz-icms-pr.ts';

const ROOT = resolve(process.cwd());

test('TAB-1 public/data/cest.json tem >= 500 registros, códigos válidos e descrições preenchidas', async () => {
  const cest = JSON.parse(await readFile(join(ROOT, 'public/data/cest.json'), 'utf8'));
  assert.equal(typeof cest, 'object');
  assert.equal(Array.isArray(cest), false);

  const entries = Object.entries(cest);
  assert.ok(entries.length >= 500, `Esperado >= 500 CESTs, encontrado ${entries.length}`);

  for (const [codigo, val] of entries) {
    assert.match(codigo, /^(\d{2}\.\d{3}\.\d{2}|\d{7})$/, `Código CEST inválido: ${codigo}`);
    assert.ok(val && typeof val === 'object', `Entrada CEST ${codigo} deve ser objeto`);
    assert.equal(typeof val.d, 'string', `Descrição de CEST ${codigo} deve ser string`);
    assert.ok(val.d.trim().length > 0, `Descrição de CEST ${codigo} vazia`);
  }
});

test('TAB-2 public/data/cfop.json tem >= 400 códigos de 4 dígitos (1/2/3/5/6/7) sem duplicatas', async () => {
  const cfops = JSON.parse(await readFile(join(ROOT, 'public/data/cfop.json'), 'utf8'));
  assert.ok(Array.isArray(cfops), 'cfop.json deve ser array');
  assert.ok(cfops.length >= 400, `Esperado >= 400 CFOPs, encontrado ${cfops.length}`);

  const vistos = new Set();
  for (const row of cfops) {
    const digitos = String(row?.c || '').replace(/\D/g, '');
    assert.match(digitos, /^[123567]\d{3}$/, `Código CFOP inválido: ${row?.c}`);
    assert.equal(vistos.has(digitos), false, `CFOP duplicado: ${digitos}`);
    vistos.add(digitos);
    assert.equal(typeof row.d, 'string');
    assert.ok(row.d.trim().length > 0, `Descrição vazia para CFOP ${digitos}`);
  }
});

test('TAB-3 public/data/atributos.json possui codigos (> 0) e defs consistentes', async () => {
  const attrs = JSON.parse(await readFile(join(ROOT, 'public/data/atributos.json'), 'utf8'));
  assert.ok(attrs && typeof attrs === 'object');
  assert.ok(Array.isArray(attrs.codigos), 'atributos.codigos deve ser array');
  assert.ok(attrs.codigos.length > 0, 'atributos.codigos não pode ser vazio');
  assert.ok(attrs.defs && typeof attrs.defs === 'object', 'atributos.defs deve ser objeto');

  for (const cod of attrs.codigos.slice(0, 100)) {
    assert.ok(typeof cod === 'string' && cod.trim().length > 0, `Código de atributo inválido: ${cod}`);
    assert.ok(attrs.defs[cod], `Definição ausente em defs para ${cod}`);
  }
});

test('TAB-4 rules/reforma-extra.json e public/data/fontes-legais.json válidos', async () => {
  const reformaExtra = JSON.parse(await readFile(join(ROOT, 'rules/reforma-extra.json'), 'utf8'));
  assert.ok(Array.isArray(reformaExtra) && reformaExtra.length > 0, 'reforma-extra.json deve ser array não vazio');
  for (const nota of reformaExtra) {
    assert.ok(typeof nota.id === 'string' && nota.id.trim().length > 0);
    assert.ok(typeof nota.titulo === 'string' && nota.titulo.trim().length > 0);
    assert.ok(typeof nota.texto === 'string' && nota.texto.trim().length > 0);
  }

  const fontesPath = join(ROOT, 'public/data/fontes-legais.json');
  if (existsSync(fontesPath)) {
    const fl = JSON.parse(await readFile(fontesPath, 'utf8'));
    assert.ok(fl && typeof fl === 'object');
    assert.ok(Array.isArray(fl.documentos) && fl.documentos.length > 0, 'fontes-legais.documentos não pode ser vazio');
    assert.ok(Array.isArray(fl.trechos) && fl.trechos.length > 0, 'fontes-legais.trechos não pode ser vazio');
    assert.equal(fl.totalDocumentos, fl.documentos.length);
    assert.equal(fl.totalTrechos, fl.trechos.length);
    for (const doc of fl.documentos) {
      assert.ok(typeof doc.id === 'string' && doc.id.trim().length > 0);
      assert.ok(typeof doc.titulo === 'string' && doc.titulo.trim().length > 0);
      assert.ok(typeof doc.arquivo === 'string' && doc.arquivo.trim().length > 0);
    }
  }
});

test('TAB-5 rules/cbenef-pr.json segue padrão PR\\d{6}, sem duplicatas e preserva Rejeição 928', async () => {
  const cbenef = JSON.parse(await readFile(join(ROOT, 'rules/cbenef-pr.json'), 'utf8'));
  assert.ok(Array.isArray(cbenef.cstsBloqueadosCbenef) && cbenef.cstsBloqueadosCbenef.includes('10'));
  assert.equal(cbenef.regraRejeicao928?.rejeicao, '928');
  assert.equal(cbenef.regraRejeicao928?.cstBloqueado, '10');
  assert.ok(Array.isArray(cbenef.itens) && cbenef.itens.length >= 503, `Esperado >= 503 códigos cBenef, encontrado ${cbenef.itens?.length}`);

  const codigos = new Set();
  for (const item of cbenef.itens) {
    assert.match(String(item.codigo || ''), /^PR\d{6}$/, `Código cBenef fora do padrão PR\\d{6}: ${item.codigo}`);
    assert.equal(codigos.has(item.codigo), false, `cBenef duplicado: ${item.codigo}`);
    codigos.add(item.codigo);
    assert.ok(Array.isArray(item.cstPermitidos) && item.cstPermitidos.length > 0, `${item.codigo} deve declarar cstPermitidos`);
    assert.equal(item.cstPermitidos.includes('10'), false, `${item.codigo} viola Rejeição 928 ao permitir CST 10`);

    if (item.ajusteEfd !== undefined) {
      assert.equal(typeof item.ajusteEfd.registro, 'string');
      assert.ok(item.ajusteEfd.registro.trim().length > 0, `${item.codigo} ajusteEfd.registro vazio`);
      assert.equal(typeof item.ajusteEfd.instrucao, 'string');
      assert.ok(item.ajusteEfd.instrucao.trim().length > 0, `${item.codigo} ajusteEfd.instrucao vazia`);
    }

    if (item.faixasVigencia !== undefined) {
      assert.ok(Array.isArray(item.faixasVigencia) && item.faixasVigencia.length >= 2, `${item.codigo} faixasVigencia deve ter >= 2 faixas`);
      for (const faixa of item.faixasVigencia) {
        assert.match(String(faixa.vigenciaInicio || ''), /^\d{4}-\d{2}-\d{2}$/);
        if (faixa.vigenciaFim !== null) {
          assert.match(String(faixa.vigenciaFim), /^\d{4}-\d{2}-\d{2}$/);
          assert.ok(faixa.vigenciaFim >= faixa.vigenciaInicio, `${item.codigo} faixa com fim anterior ao início`);
        }
      }
    }
  }

  assert.ok(codigos.has('PR849998'), 'PR849998 deve constar em rules/cbenef-pr.json');
  assert.ok(codigos.has('PR849999'), 'PR849999 deve constar em rules/cbenef-pr.json');
});

test('TAB-6 rules/mva-st-pr.json tem MVAs numéricas válidas e zero conflito silencioso com exclusões ST ativas', async () => {
  const mva = JSON.parse(await readFile(join(ROOT, 'rules/mva-st-pr.json'), 'utf8'));
  const matriz = JSON.parse(await readFile(join(ROOT, 'rules/icms-pr-matriz.json'), 'utf8'));
  assert.ok(Array.isArray(mva.itens) && mva.itens.length >= 354, `Esperado >= 354 itens MVA-ST, encontrado ${mva.itens?.length}`);

  for (const item of mva.itens) {
    assert.match(String(item.ncm || ''), /^\d{8}$/, `NCM inválido em mva-st-pr.json: ${item.ncm}`);
    assert.match(String(item.prefixoNcm || ''), /^\d{4,8}$/, `prefixoNcm inválido: ${item.prefixoNcm}`);
    assert.ok(item.ncm.startsWith(item.prefixoNcm), `NCM ${item.ncm} inconsistente com prefixo ${item.prefixoNcm}`);
    assert.equal(typeof item.mvaOriginalPct, 'number');
    assert.ok(Number.isFinite(item.mvaOriginalPct) && item.mvaOriginalPct >= 0, `MVA inválida em ${item.ncm}`);

    if (item.vigenciaFim === null) {
      const excl = verificarExclusaoStPr(item.ncm, item.cest, '2026-06-01');
      assert.equal(
        excl.excluidoDaSt,
        false,
        `Conflito silencioso: NCM vigente ${item.ncm} em mva-st-pr.json colide com exclusão ST (${excl.decreto})`
      );
    }
  }

  const sec2 = mva.itens.find((i) => i.ncm === '85078000' && i.cest === '2103900' && i.vigenciaFim === null);
  assert.ok(sec2, '85078000 | 2103900 (Seção II - Acumuladores elétricos) deve constar vigente');
  assert.equal(sec2.mvaOriginalPct, 40);
  assert.equal(verificarExclusaoStPr('85078000', '2103900', '2026-06-01').excluidoDaSt, false);
  assert.equal(verificarExclusaoStPr('84715010', '2103000', '2026-06-01').excluidoDaSt, true);

  const dec12828 = matriz.exclusoes_st_pr.find((e) => e.decreto === 'DECRETO_12828_2026');
  const notasTxt = (dec12828?.notas_normativas || []).join(' ');
  assert.ok(notasTxt.includes('89/2025') && notasTxt.includes('Seção II'), 'Notas normativas do Dec. 12.828/2026 devem registrar Convênio 89/2025 e Seção II');
});

test('TAB-7 scripts/fetchers/fetcher_ricms_pr.py compila e resolve override/descoberta dinâmica antes do fallback 2024-01 (offline)', () => {
  const pyCompile = spawnSync('python', ['-m', 'py_compile', 'scripts/fetchers/fetcher_ricms_pr.py'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(pyCompile.status, 0, `py_compile falhou: ${pyCompile.stderr}`);

  const pyScript = `
import json, os, sys, tempfile
from pathlib import Path
sys.path.insert(0, str(Path(os.getcwd()) / 'scripts' / 'fetchers'))
from fetcher_ricms_pr import FetcherRicmsPr

with tempfile.TemporaryDirectory() as tmp:
    f = FetcherRicmsPr(base_dir=Path(tmp))
    assert f.MIN_BYTES_PDF >= 51200
    assert f.MAGIC_BYTES_PDF == b'%PDF-'

    html_mock = '''
      <html><body>
        <a href="/files/manual-outro.pdf">Outro</a>
        <a href="/sites/default/files/2026-11/ricms_pr_consolidado_atual.pdf">RICMS Consolidado</a>
      </body></html>
    '''
    os.environ['RICMS_PR_PDF_URL'] = 'https://cdn.exemplo.pr.gov.br/override_ricms.pdf'
    urls = f.resolver_urls_candidatas(permitir_descoberta_remota=False, html_indice=html_mock)
    print(json.dumps(urls))
`;
  const res = spawnSync('python', ['-c', pyScript], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(res.status, 0, `Execução offline do coletor falhou: ${res.stderr}`);

  const urls = JSON.parse(res.stdout.trim());
  assert.equal(urls[0], 'https://cdn.exemplo.pr.gov.br/override_ricms.pdf', 'Override RICMS_PR_PDF_URL deve ter prioridade #1');
  assert.equal(
    urls[1],
    'https://www.fazenda.pr.gov.br/sites/default/files/2026-11/ricms_pr_consolidado_atual.pdf',
    'Link RICMS descoberto dinamicamente deve vir antes de outros PDFs e do fallback'
  );
  assert.equal(
    urls[urls.length - 1],
    'https://www.fazenda.pr.gov.br/sites/default/arquivos_restritos/files/documento/2024-01/ricms_pr_consolidado.pdf',
    'URL legada 2024-01 deve permanecer apenas como último fallback'
  );
});
