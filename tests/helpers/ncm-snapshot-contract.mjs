import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const FALLBACK_NCM_FLOOR = 10515;
const NCM_D8_RE = /^\d{8}$/;

/**
 * Loads the NCM snapshot contract from `rules/snapshot-floors.json` (fallback 10515),
 * `public/data/ncm.json`, and `public/data/meta.json`.
 */
export function loadNcmSnapshotContract(rootDir = process.cwd()) {
  let pisoOficial = FALLBACK_NCM_FLOOR;
  const floorsPath = resolve(rootDir, 'rules', 'snapshot-floors.json');
  try {
    const floors = JSON.parse(readFileSync(floorsPath, 'utf8'));
    const minRecords = Number(floors?.files?.['public/data/ncm.json']?.minRecords);
    if (Number.isFinite(minRecords) && minRecords > 0) {
      pisoOficial = minRecords;
    }
  } catch {
    pisoOficial = FALLBACK_NCM_FLOOR;
  }

  const ncmPath = resolve(rootDir, 'public', 'data', 'ncm.json');
  const publishedNcm = JSON.parse(readFileSync(ncmPath, 'utf8'));
  assert.ok(Array.isArray(publishedNcm), 'public/data/ncm.json deve conter um array de registros');

  const ncmPublicadosUnicos = new Set();
  for (let i = 0; i < publishedNcm.length; i++) {
    const rec = publishedNcm[i];
    assert.ok(
      rec && typeof rec.d8 === 'string' && NCM_D8_RE.test(rec.d8),
      `public/data/ncm.json[${i}] possui código d8 inválido: ${String(rec?.d8)}`
    );
    assert.ok(
      typeof rec.desc === 'string' && rec.desc.trim().length > 0,
      `public/data/ncm.json[${i}] (${rec.d8}) possui descrição oficial vazia`
    );
    assert.ok(
      !ncmPublicadosUnicos.has(rec.d8),
      `public/data/ncm.json contém código d8 duplicado: ${rec.d8}`
    );
    ncmPublicadosUnicos.add(rec.d8);
  }

  assert.equal(
    publishedNcm.length,
    ncmPublicadosUnicos.size,
    `public/data/ncm.json possui duplicatas (${publishedNcm.length} != ${ncmPublicadosUnicos.size})`
  );

  let metaNcmCount = null;
  const metaPath = resolve(rootDir, 'public', 'data', 'meta.json');
  if (existsSync(metaPath)) {
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    if (meta?.contagens && Object.prototype.hasOwnProperty.call(meta.contagens, 'ncm_8_digitos')) {
      metaNcmCount = meta.contagens.ncm_8_digitos;
    }
  }

  return {
    pisoOficial,
    publishedNcm,
    ncmPublicadosUnicos,
    metaNcmCount,
  };
}

/**
 * Validates a collection (`Map` or `Array`) of NCM records against the official snapshot contract.
 */
export function assertNcmSnapshotContract(entries, contract, label = 'Snapshot NCM') {
  const isMap = entries instanceof Map;
  assert.ok(
    isMap || Array.isArray(entries),
    `${label}: esperado Map ou Array, recebido ${typeof entries}`
  );

  const count = isMap ? entries.size : entries.length;
  assert.equal(typeof count, 'number', `${label}: contagem deve ser number`);
  assert.ok(Number.isInteger(count), `${label}: contagem deve ser inteiro`);
  assert.ok(
    count >= contract.pisoOficial,
    `${label}: contagem (${count}) abaixo do piso oficial (${contract.pisoOficial})`
  );

  assert.equal(
    contract.publishedNcm.length,
    contract.ncmPublicadosUnicos.size,
    `${label}: snapshot publicado contém duplicatas`
  );
  assert.equal(
    count,
    contract.ncmPublicadosUnicos.size,
    `${label}: contagem (${count}) diverge do snapshot publicado (${contract.ncmPublicadosUnicos.size})`
  );

  if (contract.metaNcmCount !== null) {
    assert.equal(typeof contract.metaNcmCount, 'number', `${label}: meta.contagens.ncm_8_digitos deve ser number`);
    assert.equal(
      contract.metaNcmCount,
      contract.ncmPublicadosUnicos.size,
      `${label}: meta.json (${contract.metaNcmCount}) diverge do snapshot publicado (${contract.ncmPublicadosUnicos.size})`
    );
  }

  const seen = new Set();
  if (isMap) {
    for (const [key, rec] of entries.entries()) {
      assert.equal(key, rec?.d8, `${label}: chave do Map (${String(key)}) difere de rec.d8 (${String(rec?.d8)})`);
      validateRecord(rec, seen, contract, label);
    }
  } else {
    for (const rec of entries) {
      validateRecord(rec, seen, contract, label);
    }
  }

  assert.equal(
    seen.size,
    contract.ncmPublicadosUnicos.size,
    `${label}: total único (${seen.size}) difere do snapshot publicado (${contract.ncmPublicadosUnicos.size})`
  );

  return { count, pisoOficial: contract.pisoOficial };
}

function validateRecord(rec, seen, contract, label) {
  const d8 = rec?.d8;
  const desc = rec?.desc;
  assert.ok(
    typeof d8 === 'string' && NCM_D8_RE.test(d8),
    `${label}: código d8 malformado (${String(d8)})`
  );
  assert.ok(!seen.has(d8), `${label}: código d8 duplicado (${d8})`);
  assert.ok(
    typeof desc === 'string' && desc.trim().length > 0,
    `${label}: descrição oficial vazia para d8=${d8}`
  );
  assert.ok(
    contract.ncmPublicadosUnicos.has(d8),
    `${label}: código d8=${d8} ausente no snapshot publicado`
  );
  seen.add(d8);
}
