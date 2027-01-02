#!/usr/bin/env node
// Sincroniza blocos AUTO do README.md com package.json, scripts/test.mjs e docs/features-manifest.json.
// Uso: node scripts/sync-docs-metadata.mjs --apply | --check [--root <dir>]
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const ri = args.indexOf('--root');
const ROOT = ri >= 0 ? resolve(args[ri + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APPLY = args.includes('--apply');
const CHECK = args.includes('--check');
if (APPLY === CHECK) {
  console.error('Uso: sync-docs-metadata.mjs --apply | --check [--root dir]');
  process.exit(2);
}

const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const readJson = (p) => JSON.parse(read(p).replace(/^\uFEFF/, ''));

function walk(dir, pred, out = []) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return out;
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, pred, out);
    else if (pred(e.name)) out.push(rel);
  }
  return out;
}

export function coletar() {
  const pkg = readJson('package.json');
  const testSrc = existsSync(join(ROOT, 'scripts/test.mjs')) ? read('scripts/test.mjs') : '';
  const suites = testSrc
    .split(/\r?\n/)
    .filter((l) => /^\s*['"]tests\/[^'"]+\.test\.mjs['"]\s*,?\s*$/.test(l)).length;
  let ncms = null;
  try {
    const meta = readJson('public/data/meta.json');
    ncms = meta?.contagens?.ncm_8_digitos ?? null;
  } catch { ncms = null; }
  const rotas = walk('app/api', (n) => n === 'route.ts').length;
  const modulosFiscais = walk('lib/fiscal', (n) => n.endsWith('.ts') && !n.endsWith('.d.ts')).length;
  let manifest = { modulos: [] };
  try { manifest = readJson('docs/features-manifest.json'); } catch { /* ausente */ }
  return {
    version: pkg.version,
    next: (pkg.dependencies?.next ?? '').replace(/^[\^~]/, ''),
    ts: (pkg.devDependencies?.typescript ?? '').replace(/^[\^~]/, ''),
    suites, ncms, rotas, modulosFiscais,
    modulos: [...(manifest.modulos ?? [])], // ordem da jornada UX v9 (00,01,03,04,02,05..08)
  };
}

const major = (v) => (v.match(/\d+(\.\d+)?/) ?? [v])[0];
const badge = (s) => s.replace(/-/g, '--').replace(/ /g, '%20');

export function gerarHeader(m) {
  const ts = m.ts.split('.').slice(0, 2).join('.');
  const nx = m.next.split('.')[0];
  return [
    `# Analista Fiscal Portela Contabilidade · v${m.version}`,
    '',
    `[![Versão](https://img.shields.io/badge/versão-${m.version}-blue.svg)](CHANGELOG.md)`,
    `[![TypeScript](https://img.shields.io/badge/TypeScript-${ts}-blue.svg)](https://www.typescriptlang.org/)`,
    `[![Next.js](https://img.shields.io/badge/Next.js-${nx}-black.svg)](https://nextjs.org/)`,
    `[![Tests](https://img.shields.io/badge/Tests-${m.suites}%20Suítes-brightgreen.svg)](#testes-e-garantia-de-qualidade)`,
    `[![WCAG AA](https://img.shields.io/badge/A11y-WCAG%202.1%20AA-success.svg)](docs/ux-audit/04-qa-final-v7.md)`,
    `[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17%20%C2%B7%20RFB-336791.svg)](docker-compose.yml)`,
  ].join('\n');
}

export function gerarCapabilities(m) {
  const esc = (s) => String(s ?? '').replace(/\|/g, '\\|');
  const linhas = [
    '| Aba | Módulo | Resumo | Desde | Normas |',
    '|-----|--------|--------|-------|--------|',
    ...m.modulos.map((x) => `| ${esc(x.aba)} | ${esc(x.titulo)} | ${esc(x.resumo)} | ${esc(x.versaoIntroduzida)} | ${esc((x.normas ?? []).join('; '))} |`),
    '',
    `**Métricas reais:** ${m.rotas} rotas de API · ${m.modulosFiscais} módulos fiscais · ${m.suites} suítes de teste` +
      (m.ncms != null ? ` · ${m.ncms} NCMs vigentes.` : '.'),
  ];
  return linhas.join('\n');
}

const BLOCOS = [
  ['HEADER', gerarHeader],
  ['CAPABILITIES', gerarCapabilities],
];

export function aplicar(readme, m) {
  let out = readme;
  const faltando = [];
  for (const [nome, gen] of BLOCOS) {
    const re = new RegExp(`(<!-- AUTO:${nome}:START -->)[\\s\\S]*?(<!-- AUTO:${nome}:END -->)`);
    if (!re.test(out)) { faltando.push(nome); continue; }
    out = out.replace(re, (_, a, b) => `${a}\n${gen(m)}\n${b}`);
  }
  return { out, faltando };
}

function diffSimples(a, b) {
  const A = a.split(/\r?\n/), B = b.split(/\r?\n/), r = [];
  const n = Math.max(A.length, B.length);
  for (let i = 0; i < n && r.length < 40; i++) {
    if (A[i] !== B[i]) {
      if (A[i] !== undefined) r.push(`- [L${i + 1}] ${A[i]}`);
      if (B[i] !== undefined) r.push(`+ [L${i + 1}] ${B[i]}`);
    }
  }
  return r.join('\n');
}

const m = coletar();
const readmePath = join(ROOT, 'README.md');
const atual = readFileSync(readmePath, 'utf8');
const eol = atual.includes('\r\n') ? '\r\n' : '\n';
const { out, faltando } = aplicar(atual.replace(/\r\n/g, '\n'), m);
const novo = out.replace(/\n/g, eol);
let erros = 0;

if (faltando.length) {
  console.error(`README.md sem marcadores AUTO: ${faltando.join(', ')}`);
  erros++;
}
const hdrPath = join(ROOT, 'lib/relatorio-header.ts');
if (existsSync(hdrPath)) {
  const hv = readFileSync(hdrPath, 'utf8').match(/PORTELA_VERSION\s*=\s*'v?([^']+)'/)?.[1];
  if (hv !== m.version) {
    console.error(`PORTELA_VERSION (${hv}) diverge de package.json (${m.version}).`);
    erros++;
  }
}

if (APPLY) {
  if (novo !== atual) { writeFileSync(readmePath, novo); console.log('README.md atualizado.'); }
  else console.log('README.md já sincronizado.');
  process.exit(erros ? 1 : 0);
}
if (novo !== atual) {
  console.error('README.md fora de sincronia. Rode `npm run docs:sync`.\n' + diffSimples(atual.replace(/\r\n/g, '\n'), out));
  erros++;
}
if (!erros) console.log(`docs:check OK (v${m.version}, ${m.suites} suítes, ${m.rotas} rotas, ${m.modulosFiscais} módulos fiscais).`);
process.exit(erros ? 1 : 0);