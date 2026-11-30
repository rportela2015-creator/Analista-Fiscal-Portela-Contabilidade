import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

async function runTests() {
    console.log('──────── tests/pipeline.test.mjs ────────');
    const metaPath = path.join(process.cwd(), 'public', 'data', 'meta.json');
    const content = await fs.readFile(metaPath, 'utf8');
    const meta = JSON.parse(content);

    assert.ok(meta.versao, 'versao must be present in meta.json');
    assert.equal(typeof meta.versao, 'string', 'versao must be a string');
    assert.equal(meta.versao.length, 8, 'versao must be 8 chars long');

    assert.ok(meta.gerado_em, 'gerado_em must be present in meta.json');

    const artefatos = [
        'ncm.json',
        'reforma.json',
        'regras.json',
        'marco-legal.json',
        'cest.json',
        'cfop.json',
        'atributos.json',
        'erp-parametros.json',
    ];
    const hasher = crypto.createHash('sha256');
    for (const artefato of artefatos) {
        const filePath = path.join(process.cwd(), 'public', 'data', artefato);
        let bytes = Buffer.alloc(0);
        try {
            bytes = await fs.readFile(filePath);
        } catch (err) {
            if (err?.code !== 'ENOENT') throw err;
        }
        hasher.update(Buffer.from(artefato, 'utf8'));
        hasher.update(Buffer.from(':'));
        hasher.update(bytes);
        hasher.update(Buffer.from('\n'));
    }
    const expectedHash = hasher.digest('hex').slice(0, 8);

    assert.equal(meta.versao, expectedHash, 'meta.versao does not match the actual SHA-256 hash of the 8 versioned public/data/*.json artifacts');
    console.log('OK  Pipeline: (e) meta.json tem versao e gerado_em após o pipeline');
}

await runTests();
