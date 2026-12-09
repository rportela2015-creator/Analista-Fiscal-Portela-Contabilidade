import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { validarNoCondicaoLogica } from '../lib/types/enquadramento-trivalente.ts';
import {
  obterCatalogoRegrasV4,
  buscarRegrasVigentesPorAbrangencia,
  consultarCoberturaMultidimensional,
  resolverPrecedenciaNormativa,
  validarIntegridadeCatalogosV4,
} from '../lib/fiscal/regras-cclasstrib-catalogo.ts';

function calcularSha256Catalogo(obj) {
  const clone = JSON.parse(JSON.stringify(obj));
  delete clone.meta.hashSha256;
  return crypto.createHash('sha256').update(JSON.stringify(clone)).digest('hex');
}

test('E2-1 Integridade criptografica SHA-256 dos 3 catalogos, zero grupos vazios e paridade 100% com reforma.json + ncm.json', async () => {
  const { regras, cobertura, precedencia } = obterCatalogoRegrasV4();

  assert.equal(
    calcularSha256Catalogo(regras),
    regras.meta.hashSha256,
    'hashSha256 de rules/regras-cclasstrib-lc214.json deve conferir'
  );
  assert.equal(
    calcularSha256Catalogo(cobertura),
    cobertura.meta.hashSha256,
    'hashSha256 de rules/cobertura-regras-lc214.json deve conferir'
  );
  assert.equal(
    calcularSha256Catalogo(precedencia),
    precedencia.meta.hashSha256,
    'hashSha256 de rules/precedencia-normativa.json deve conferir'
  );

  // Impede all([]) / or([]) vazio
  const errosGrupoVazio = validarNoCondicaoLogica({ tipo: 'AND', filhos: [] }, 'testeVazio');
  assert.ok(errosGrupoVazio.length > 0, 'AND com filhos vazios deve ser rejeitado');
  const errosOrVazio = validarNoCondicaoLogica({ tipo: 'OR', filhos: [] }, 'testeOrVazio');
  assert.ok(errosOrVazio.length > 0, 'OR com filhos vazios deve ser rejeitado');

  // Conferencia contra public/data/reforma.json, ncm.json e hierarquia.json
  const reformaJson = JSON.parse(await fs.readFile('public/data/reforma.json', 'utf8'));
  const ncmArr = JSON.parse(await fs.readFile('public/data/ncm.json', 'utf8'));
  const hierObj = JSON.parse(await fs.readFile('public/data/hierarquia.json', 'utf8'));
  const ncmMapa = new Set([...ncmArr.map((r) => r.d8), ...Object.keys(hierObj)]);

  const errosIntegridade = validarIntegridadeCatalogosV4(reformaJson, ncmMapa);
  assert.deepEqual(errosIntegridade, [], `Erros de integridade nos catalogos v4: ${errosIntegridade.join(' | ')}`);
});

test('E2-2 Abrangencia bitemporal, excecao 0709.5/0710.80.00, cobertura multidimensional e precedencia Art. 7-A', () => {
  // Bitemporalidade: antes de 2026-10-01 nao ha regra publicada vigente
  const antesVigencia = buscarRegrasVigentesPorAbrangencia('04012010', '2026-09-30', 'VENDA');
  assert.equal(antesVigencia.length, 0, 'Antes de 2026-10-01 catalogo LC 214 v4 nao deve estar vigente');

  // Leite UHT em 2027-03-15 -> traz Anexo I (200003) antes do residual (000001)
  const regrasLeite = buscarRegrasVigentesPorAbrangencia('04012010', '2027-03-15', 'VENDA');
  assert.ok(regrasLeite.some((r) => r.cClassTrib === '200003'), 'Leite 04012010 deve retornar regra 200003');
  assert.equal(regrasLeite[0].cClassTrib, '200003', 'Regra de produto deve vir antes do residual');

  // Exportacao de arroz: Natureza 410004 vem ANTES de 200003
  const regrasExport = buscarRegrasVigentesPorAbrangencia('10063021', '2027-03-15', 'EXPORTACAO');
  assert.equal(regrasExport[0].cClassTrib, '410004', 'Natureza EXPORTACAO (410004) deve preceder produto 200003');

  // Excecoes do Anexo XV: 0709.5 e 0710.80.00 NAO podem receber 200014
  const cogumelo = buscarRegrasVigentesPorAbrangencia('07095100', '2027-03-15', 'VENDA');
  assert.equal(cogumelo.some((r) => r.cClassTrib === '200014'), false, '0709.5 deve ser excluido do Anexo XV (200014)');
  const cozidoCongelado = buscarRegrasVigentesPorAbrangencia('07108000', '2027-03-15', 'VENDA');
  assert.equal(cozidoCongelado.some((r) => r.cClassTrib === '200014'), false, '0710.80.00 deve ser excluido do Anexo XV (200014)');
  const tomate = buscarRegrasVigentesPorAbrangencia('07020000', '2027-03-15', 'VENDA');
  assert.ok(tomate.some((r) => r.cClassTrib === '200014'), '07020000 deve incluir Anexo XV (200014)');

  // Cobertura multidimensional: CERTIFICADA vs PARCIAL vs SEM_COBERTURA
  assert.equal(consultarCoberturaMultidimensional({ ncmOuNbs: '04012010', dataFato: '2027-03-15' }).nivel, 'CERTIFICADA');
  assert.equal(consultarCoberturaMultidimensional({ ncmOuNbs: '30049099', dataFato: '2027-03-15' }).nivel, 'CERTIFICADA');
  assert.equal(consultarCoberturaMultidimensional({ ncmOuNbs: '22029900', dataFato: '2027-03-15' }).nivel, 'CERTIFICADA');
  assert.equal(consultarCoberturaMultidimensional({ ncmOuNbs: '22021000', dataFato: '2027-03-15' }).nivel, 'PARCIAL');
  assert.equal(consultarCoberturaMultidimensional({ ncmOuNbs: '84713012', dataFato: '2027-03-15' }).nivel, 'SEM_COBERTURA');

  // Precedencia Art. 7-A LC 214/2025: 200009 (100%) > 200032 (60%)
  const precVencedor = resolverPrecedenciaNormativa([
    { cClassTrib: '200032', cst: '200', reducaoPct: 60, categoria: 'BENEFICIO_PRODUTO' },
    { cClassTrib: '200009', cst: '200', reducaoPct: 100, categoria: 'BENEFICIO_PRODUTO' },
  ]);
  assert.equal(precVencedor.requerRevisao, false);
  assert.equal(precVencedor.vencedor?.cClassTrib, '200009', 'Aliquota zero 200009 deve vencer reducao 60% 200032');

  // Empate 200009 x 200010 -> REVISAO obrigatoria
  const precEmpate = resolverPrecedenciaNormativa([
    { cClassTrib: '200009', cst: '200', reducaoPct: 100, categoria: 'BENEFICIO_PRODUTO' },
    { cClassTrib: '200010', cst: '200', reducaoPct: 100, categoria: 'BENEFICIO_PRODUTO' },
  ]);
  assert.equal(precEmpate.requerRevisao, true, 'Empate 200009 x 200010 deve exigir REVISAO');
  assert.equal(precEmpate.regraAplicadaId, 'PREC-03-EMPATE-MED-200009-200010');
});

test('E2-3 Gabarito oficial de 120 casos, 6 classes ERP, secoes 11.1..11.4, DEP-1 e hookcheck', async () => {
  const gabarito = JSON.parse(await fs.readFile('tests/fixtures/gabarito-cclasstrib-v4.json', 'utf8'));
  const ncmArr = JSON.parse(await fs.readFile('public/data/ncm.json', 'utf8'));
  const d8Set = new Set(ncmArr.map((r) => r.d8));
  const reformaJson = JSON.parse(await fs.readFile('public/data/reforma.json', 'utf8'));
  const reformaMap = new Map(reformaJson.classificacoes.map((r) => [r.c, r]));

  assert.ok(gabarito.casos.length >= 200, 'Gabarito v4 deve conter ao menos 200 casos');
  assert.equal(gabarito.meta.totalCasos, gabarito.casos.length);

  const ids = new Set();
  const classesErp = new Set();
  const secoes = new Set();

  for (const caso of gabarito.casos) {
    assert.ok(!ids.has(caso.id), `ID duplicado no gabarito: ${caso.id}`);
    ids.add(caso.id);

    if (caso.tipoOperacaoObjeto === 'SERVICO' || caso.tipoOperacaoObjeto === 'IMOVEL') {
      assert.match(String(caso.nbs || ''), /^\d{9}$/, `NBS deve ter 9 digitos em ${caso.id}`);
    } else {
      assert.match(caso.ncm, /^\d{8}$/, `NCM deve ter 8 digitos em ${caso.id}`);
      assert.ok(d8Set.has(caso.ncm), `NCM ${caso.ncm} (${caso.id}) deve existir em public/data/ncm.json`);
    }

    const oficial = reformaMap.get(caso.esperado.cClassTrib);
    assert.ok(oficial, `cClassTrib ${caso.esperado.cClassTrib} (${caso.id}) deve existir em public/data/reforma.json`);
    assert.equal(oficial.cst, caso.esperado.cst, `CST divergente em ${caso.id}`);

    assert.ok(caso.duplaRevisao?.revisor1 && caso.duplaRevisao?.revisor2 && caso.duplaRevisao?.fundamentoLegal);
    classesErp.add(caso.esperado.classeAuditoriaErp);
    secoes.add(caso.secaoGabarito);
  }

  for (const sec of ['11.1_LEITE_UHT', '11.2_MEDICAMENTOS', '11.3_AUDITORIA_ERP', '11.4_CUSTO_REGIME']) {
    assert.ok(secoes.has(sec), `Secao obrigatoria ausente no gabarito: ${sec}`);
  }

  for (const cls of [
    'CONVERGENTE',
    'ERP_MAIS_BENEFICO',
    'ERP_MAIS_ONEROSO',
    'CODIGO_INEXISTENTE_OU_VENCIDO',
    'NCM_SUSPEITA',
    'INDETERMINADO',
  ]) {
    assert.ok(classesErp.has(cls), `Classe de auditoria ERP ausente no gabarito: ${cls}`);
  }

  // Fronteira DEP-1 nos modulos novos em lib/
  for (const modPath of [
    'lib/types/enquadramento-trivalente.ts',
    'lib/fiscal/regras-cclasstrib-catalogo.ts',
  ]) {
    const src = await fs.readFile(modPath, 'utf8');
    assert.equal(/(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src), false, `${modPath} viola DEP-1`);
  }

  for (const dir of ['components', 'app', 'lib/hooks']) {
    const r = spawnSync(process.execPath, ['scripts/hookcheck.mjs', dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, `hookcheck falhou em ${dir}:\n${r.stdout}\n${r.stderr}`);
  }
});
