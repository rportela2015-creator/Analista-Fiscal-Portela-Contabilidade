#!/usr/bin/env node
/**
 * Extrator posicional opcional (via pdfjs-dist) da Tabela 5.2 (cBenef) de Santa Catarina.
 * Caso o PDF oficial da SEF/SC esteja presente em `--raw-dir` (ou subpasta `sefa-pr/`),
 * extrai códigos `SC\d{6}` deterministicamente; caso contrário, emite fallback limpo com exit 0.
 *
 * ZERO LLM · 100% offline.
 */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const QUARENTENA_RE = /(?:106201206080|anexo182608_43741)/i;

function parseArgs(argv) {
  const opts = { rawDir: 'data/raw' };
  for (const a of argv) {
    if (a.startsWith('--raw-dir=')) opts.rawDir = a.slice('--raw-dir='.length);
  }
  return opts;
}

async function localizarPdfCbenefSc(rawDir) {
  if (!existsSync(rawDir)) return null;
  const entries = await readdir(rawDir, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.isFile() && /\.pdf$/i.test(ent.name)) {
      if (QUARENTENA_RE.test(ent.name)) continue;
      if (/(?:cbenef.*sc|sc.*cbenef|tabela.*5.*2.*sc)/i.test(ent.name)) {
        return path.join(rawDir, ent.name);
      }
    }
  }
  return null;
}

async function extrairCbenefScPdf(pdfPath) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const buf = await readFile(pdfPath);
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buf),
    useSystemFonts: true,
    verbosity: 0,
  }).promise;

  const itensMap = new Map();
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const tokens = tc.items
      .filter((i) => i.str && i.str.trim())
      .map((i) => ({
        s: i.str.trim(),
        x: i.transform[4],
        y: i.transform[5],
      }))
      .sort((a, b) => b.y - a.y || a.x - b.x);

    const codes = tokens.filter((t) => /^SC\d{6}$/i.test(t.s));
    for (let idx = 0; idx < codes.length; idx++) {
      const ci = codes[idx];
      const yTop = idx === 0 ? ci.y + 18 : (codes[idx - 1].y + ci.y) / 2;
      const yBot = idx === codes.length - 1 ? 20 : (ci.y + codes[idx + 1].y) / 2;
      const banda = tokens.filter((t) => t.y <= yTop && t.y > yBot && t.x > ci.x + 15);
      const codigo = ci.s.toUpperCase();
      const desc = banda
        .map((t) => t.s)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 260);
      if (!itensMap.has(codigo)) {
        itensMap.set(codigo, {
          codigo,
          descricao: desc || `Código cBenef ${codigo} (Tabela 5.2 SEF/SC)`,
          fonteOficial: path.basename(pdfPath),
        });
      }
    }
  }
  await doc.destroy?.();
  return Array.from(itensMap.values());
}

const { rawDir } = parseArgs(process.argv.slice(2));
const resolved = path.resolve(process.cwd(), rawDir);
let pdfPath = await localizarPdfCbenefSc(resolved);
if (!pdfPath && existsSync(path.join(resolved, 'sefa-pr'))) {
  pdfPath = await localizarPdfCbenefSc(path.join(resolved, 'sefa-pr'));
}

if (!pdfPath) {
  console.log(
    JSON.stringify({
      ok: true,
      disponivel: false,
      uf: 'SC',
      fonte: null,
      itens: [],
      observacao: 'PDF oficial Tabela 5.2 SEF/SC ausente em data/raw/; fallback seguro aplicado.',
    })
  );
  process.exit(0);
}

const itens = await extrairCbenefScPdf(pdfPath);
console.log(
  JSON.stringify({
    ok: true,
    disponivel: true,
    uf: 'SC',
    fonte: path.basename(pdfPath),
    itens,
  })
);
