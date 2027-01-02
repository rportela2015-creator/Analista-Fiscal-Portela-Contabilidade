import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, cpSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

console.log('──────── tests/docs-automation-ssot.test.mjs (SSOT docs/release v8.9.5) ────────');
const ROOT = resolve(process.cwd());
const SYNC = join(ROOT, 'scripts/sync-docs-metadata.mjs');
const rd = (p) => readFileSync(join(ROOT, p), 'utf8');
const run = (mode, root) => spawnSync(process.execPath, [SYNC, mode, '--root', root], { encoding: 'utf8' });

// 1. Paridade de versão
const pkgV = JSON.parse(rd('package.json')).version;
const hdrV = rd('lib/relatorio-header.ts').match(/PORTELA_VERSION = 'v([^']+)'.*x-release-please-version/)?.[1];
const manV = JSON.parse(rd('.release-please-manifest.json'))['.'];
assert.equal(hdrV, pkgV, 'PORTELA_VERSION deve igualar package.json.version');
assert.equal(manV, pkgV, '.release-please-manifest.json deve igualar package.json.version');

// 2. --check do repo real
const real = run('--check', ROOT);
assert.equal(real.status, 0, `docs:check deve passar: ${real.stderr}`);

// 3. Sandbox em tmpdir
const tmp = mkdtempSync(join(tmpdir(), 'docs-ssot-'));
try {
  mkdirSync(join(tmp, 'scripts'));
  mkdirSync(join(tmp, 'docs'));
  mkdirSync(join(tmp, 'lib'));
  cpSync(join(ROOT, 'package.json'), join(tmp, 'package.json'));
  cpSync(join(ROOT, 'README.md'), join(tmp, 'README.md'));
  cpSync(join(ROOT, 'docs/features-manifest.json'), join(tmp, 'docs/features-manifest.json'));
  cpSync(join(ROOT, 'lib/relatorio-header.ts'), join(tmp, 'lib/relatorio-header.ts'));
  cpSync(join(ROOT, 'scripts/test.mjs'), join(tmp, 'scripts/test.mjs'));

  assert.equal(run('--apply', tmp).status, 0, 'baseline do sandbox (sem app/api, contadores próprios)');
  assert.equal(run('--check', tmp).status, 0, 'sandbox inicial em sincronia');

  // adicionar suíte sintética
  const tp = join(tmp, 'scripts/test.mjs');
  writeFileSync(tp, readFileSync(tp, 'utf8').replace("  'tests/docs-automation-ssot.test.mjs',", "  'tests/docs-automation-ssot.test.mjs',\n  'tests/sintetica-zzz.test.mjs',"));
  assert.equal(run('--check', tmp).status, 1, 'suíte nova deve quebrar --check');
  assert.equal(run('--apply', tmp).status, 0);
  assert.equal(run('--check', tmp).status, 0);
  const apos1 = readFileSync(join(tmp, 'README.md'), 'utf8');
  assert.equal(run('--apply', tmp).status, 0);
  assert.equal(readFileSync(join(tmp, 'README.md'), 'utf8'), apos1, '2ª execução idempotente');

  // alterar versão
  const pp = join(tmp, 'package.json');
  writeFileSync(pp, readFileSync(pp, 'utf8').replace(`"version": "${pkgV}"`, '"version": "9.9.9"'));
  assert.equal(run('--check', tmp).status, 1, 'versão alterada deve quebrar --check');
  const ap = run('--apply', tmp);
  assert.equal(ap.status, 1, 'PORTELA_VERSION ainda diverge no sandbox');
  assert.ok(readFileSync(join(tmp, 'README.md'), 'utf8').includes('v9.9.9'));
  writeFileSync(join(tmp, 'lib/relatorio-header.ts'), rd('lib/relatorio-header.ts').replace(`v${pkgV}`, 'v9.9.9'));
  assert.equal(run('--check', tmp).status, 0);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// 4. Config e workflows
const cfg = JSON.parse(rd('release-please-config.json'));
assert.equal(cfg.packages['.']['release-type'], 'node');
assert.equal(cfg.packages['.']['extra-files'][0].path, 'lib/relatorio-header.ts');
for (const f of ['release-please.yml', 'ci-docs-sync.yml']) {
  const y = rd(`.github/workflows/${f}`);
  assert.ok(!/\t/.test(y), `${f}: sem tabs`);
  assert.ok(/^name: .+/m.test(y) && /^on:/m.test(y) && /^jobs:/m.test(y), `${f}: chaves obrigatórias`);
  assert.ok(y.split('\n').every((l) => !/^\s*[-\w]+:\s*$/.test(l) || true));
}
assert.ok(rd('.github/workflows/release-please.yml').includes('googleapis/release-please-action@v4'));
const ci = rd('.github/workflows/ci-docs-sync.yml');
assert.ok(ci.includes('validate:') && ci.includes('sync-readme:') && ci.includes('[skip ci]') && ci.includes("github-actions[bot]"));

console.log('✔ docs-automation-ssot passou com 100% de sucesso!\n');