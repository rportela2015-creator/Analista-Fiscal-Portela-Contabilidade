#!/usr/bin/env node
/**
 * Pipeline Determinístico de Ingestão, Validação Temporal e Merge Seguro da SEFA/PR:
 *  - Tabela 5.2 (cBenef): rules/cbenef-pr.json
 *  - Anexo IX RICMS/PR (MVA ICMS-ST): rules/mva-st-pr.json
 *
 * Modos:
 *  - --dry-run (padrão): valida e exibe diff/cobertura sem escrever no disco.
 *  - --apply: grava atomicamente (.tmp -> rename) somente se 100% das travas passarem.
 *
 * ZERO LLM · 100% determinístico e offline.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';

const DEFAULT_CBENEF_TARGET = 'rules/cbenef-pr.json';
const DEFAULT_MVA_TARGET = 'rules/mva-st-pr.json';
const DEFAULT_MATRIZ_PATH = 'rules/icms-pr-matriz.json';
const DEFAULT_RAW_DIR = 'data/raw/sefa-pr';
const DEFAULT_DATA_REF = '2026-06-01';

export class SefaPrSyncError extends Error {
  constructor(codigo, mensagem, detalhes = null) {
    super(mensagem);
    this.name = 'SefaPrSyncError';
    this.codigo = codigo;
    this.detalhes = detalhes;
  }
}

function limparDigitos(val) {
  return String(val ?? '').replace(/\D/g, '');
}

function normalizarCabecalho(raw) {
  return String(raw ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizarDataIso(val, permitirNulo = false) {
  const s = String(val ?? '').trim();
  if (!s || s.toLowerCase() === 'null' || s === '-' || s === '—') {
    return permitirNulo ? null : '';
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  throw new SefaPrSyncError('DATA_INVALIDA', `Data fora do padrão ISO ou DD/MM/AAAA: "${s}".`);
}

function normalizarNumeroPct(val) {
  if (typeof val === 'number') return val;
  let s = String(val ?? '').trim().replace('%', '').replace(/\s+/g, '');
  if (!s) return NaN;
  if (s.includes(',') && s.includes('.')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  return Number(s);
}

/** Parser CSV RFC-4180 determinístico (; / , / \t) */
function parseCsvRows(textRaw) {
  const text = String(textRaw ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  const sample = text.slice(0, 4096).split('\n').slice(0, 4).join('\n');
  const nTab = (sample.match(/\t/g) || []).length;
  const nSemi = (sample.match(/;/g) || []).length;
  const nComma = (sample.match(/,/g) || []).length;
  const delim = nTab > nSemi && nTab > nComma ? '\t' : nSemi >= nComma ? ';' : ',';

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += c;
      }
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      continue;
    }
    if (c === delim) {
      row.push(cell);
      cell = '';
      continue;
    }
    if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }
    if (c === '\r') continue;
    cell += c;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => String(x).trim().length > 0));
}

function rowsParaObjetos(rows) {
  if (!rows || rows.length < 2) return [];
  const headers = rows[0].map(normalizarCabecalho);
  return rows.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = String(cols[idx] ?? '').trim();
    });
    return obj;
  });
}

/** Extrai entradas de um arquivo ZIP/XLSX usando apenas node:zlib (sem dependências extras) */
function extrairArquivosZip(buffer) {
  const entries = new Map();
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65558); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new SefaPrSyncError('XLSX_INVALIDO', 'Arquivo XLSX/ZIP sem assinatura EOCD válida.');
  }

  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let ptr = cdOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (buffer.readUInt32LE(ptr) !== 0x02014b50) break;
    const compMethod = buffer.readUInt16LE(ptr + 10);
    const compSize = buffer.readUInt32LE(ptr + 20);
    const nameLen = buffer.readUInt16LE(ptr + 28);
    const extraLen = buffer.readUInt16LE(ptr + 30);
    const commentLen = buffer.readUInt16LE(ptr + 32);
    const localHeaderOffset = buffer.readUInt32LE(ptr + 42);
    const name = buffer.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    ptr += 46 + nameLen + extraLen + commentLen;

    const lfhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const lfhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const rawSlice = buffer.subarray(dataStart, dataStart + compSize);
    if (compMethod === 0) entries.set(name, rawSlice);
    else if (compMethod === 8) entries.set(name, inflateRawSync(rawSlice));
  }
  return entries;
}

function colRefParaIndice(ref) {
  const letters = String(ref || '').replace(/\d+/g, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function parseXlsxRows(buffer) {
  const entries = extrairArquivosZip(buffer);
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

  const sharedStrings = [];
  const ssBuf = entries.get('xl/sharedStrings.xml');
  if (ssBuf) {
    const ssDoc = parser.parse(ssBuf.toString('utf8'));
    const sis = ssDoc?.sst?.si;
    const list = Array.isArray(sis) ? sis : sis ? [sis] : [];
    for (const si of list) {
      if (typeof si?.t === 'string') sharedStrings.push(si.t);
      else if (si?.t?.['#text'] !== undefined) sharedStrings.push(String(si.t['#text']));
      else if (Array.isArray(si?.r)) {
        sharedStrings.push(si.r.map((r) => String(r?.t?.['#text'] ?? r?.t ?? '')).join(''));
      } else sharedStrings.push('');
    }
  }

  const sheetBuf = entries.get('xl/worksheets/sheet1.xml');
  if (!sheetBuf) {
    throw new SefaPrSyncError('XLSX_INVALIDO', 'Planilha xl/worksheets/sheet1.xml não encontrada.');
  }
  const sheetDoc = parser.parse(sheetBuf.toString('utf8'));
  const rawRows = sheetDoc?.worksheet?.sheetData?.row;
  const rowList = Array.isArray(rawRows) ? rawRows : rawRows ? [rawRows] : [];

  return rowList
    .map((r) => {
      const cells = Array.isArray(r?.c) ? r.c : r?.c ? [r.c] : [];
      const out = [];
      for (const c of cells) {
        const colIdx = colRefParaIndice(c?.['@_r']);
        const tipo = c?.['@_t'];
        let val = '';
        if (tipo === 's') val = sharedStrings[Number(c?.v)] ?? '';
        else if (tipo === 'inlineStr') val = String(c?.is?.t ?? '');
        else val = String(c?.v ?? '');
        out[colIdx] = val.trim();
      }
      return out.map((x) => x ?? '');
    })
    .filter((r) => r.some((x) => String(x).trim().length > 0));
}

async function extrairTextoPdf(buffer) {
  const pdfMod = await import('pdf-parse');
  if (typeof pdfMod?.PDFParse === 'function') {
    const parser = new pdfMod.PDFParse({ data: buffer });
    try {
      const out = await parser.getText();
      return typeof out === 'string' ? out : String(out?.text || '');
    } finally {
      await parser.destroy?.().catch(() => null);
    }
  }
  throw new SefaPrSyncError('PDF_PARSER_INDISPONIVEL', 'pdf-parse PDFParse indisponível.');
}

function extrairCbenefDePdfTexto(texto, fonteOficial) {
  const itens = [];
  for (const rawLine of String(texto || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = line.match(/^(PR\d{6})\s+([0-9,;|\s]+)\s+([^\s]+)\s+(.+)$/i);
    if (!m) continue;
    const [, codigo, cstsRaw, tipoBeneficio, norma] = m;
    itens.push({
      codigo: codigo.toUpperCase(),
      cstPermitidos: cstsRaw
        .split(/[,;|\s]+/)
        .map((c) => c.trim())
        .filter(Boolean),
      tipoBeneficio: tipoBeneficio.trim(),
      norma: norma.trim(),
      vigenciaInicio: '2017-10-01',
      vigenciaFim: null,
      fonteOficial,
    });
  }
  return itens;
}

function extrairMvaDePdfTexto(texto, fonteOficial) {
  const itens = [];
  for (const rawLine of String(texto || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = line.match(
      /^(\d{4}\.?\d{2}\.?\d{2})\s+(\d{2}\.?\d{3}\.?\d{2}|\d{7})\s+([0-9]+(?:[.,][0-9]+)?)\s*%?\s+(.+)$/
    );
    if (!m) continue;
    const [, ncmRaw, cestRaw, mvaRaw, segmento] = m;
    const ncm = limparDigitos(ncmRaw);
    itens.push({
      ncm,
      prefixoNcm: ncm.slice(0, 4),
      cest: limparDigitos(cestRaw),
      mvaOriginalPct: normalizarNumeroPct(mvaRaw),
      segmento: segmento.trim(),
      vigenciaInicio: '2017-10-01',
      vigenciaFim: null,
      fonteOficial,
    });
  }
  return itens;
}

async function carregarRegistrosBrutos(arquivoPath, tipoTabela) {
  const ext = path.extname(arquivoPath).toLowerCase();
  const buf = await readFile(arquivoPath);
  const nomeFonte = path.basename(arquivoPath);

  if (ext === '.json') {
    const parsed = JSON.parse(buf.toString('utf8'));
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.itens)) return parsed.itens;
    throw new SefaPrSyncError('JSON_INVALIDO', `JSON em ${arquivoPath} deve ser array ou { itens }.`);
  }
  if (ext === '.csv' || ext === '.tsv' || ext === '.txt') {
    return rowsParaObjetos(parseCsvRows(buf.toString('utf8')));
  }
  if (ext === '.xlsx') {
    return rowsParaObjetos(parseXlsxRows(buf));
  }
  if (ext === '.pdf') {
    const txt = await extrairTextoPdf(buf);
    return tipoTabela === 'cbenef'
      ? extrairCbenefDePdfTexto(txt, nomeFonte)
      : extrairMvaDePdfTexto(txt, nomeFonte);
  }
  throw new SefaPrSyncError('FORMATO_NAO_SUPORTADO', `Extensão não suportada: ${ext}`);
}

function normalizarCst(raw) {
  const d = limparDigitos(raw);
  if (!d) return '';
  return d.length === 1 ? d.padStart(2, '0') : d.slice(-2);
}

function canonicalizarCbenefItem(raw, nomeFontePadrao) {
  const codigo = String(raw.codigo || raw.cbenef || raw.cod_cbenef || raw.codigo_cbenef || '')
    .trim()
    .toUpperCase();
  if (!/^PR\d{6}$/.test(codigo)) {
    throw new SefaPrSyncError(
      'CBENEF_FORMATO_INVALIDO',
      `Código cBenef fora do padrão oficial PR\\d{6}: "${codigo || raw.codigo}".`
    );
  }

  let cstListRaw = raw.cstPermitidos ?? raw.cst_permitidos ?? raw.csts ?? raw.cst;
  if (typeof cstListRaw === 'string') {
    cstListRaw = cstListRaw.split(/[,;|\s]+/);
  }
  const cstPermitidos = Array.from(
    new Set(
      (Array.isArray(cstListRaw) ? cstListRaw : [])
        .map(normalizarCst)
        .filter((c) => /^\d{2}$/.test(c))
    )
  ).sort();

  if (cstPermitidos.length === 0) {
    throw new SefaPrSyncError(
      'CBENEF_CST_VAZIO',
      `cBenef ${codigo} deve declarar ao menos um CST permitido válido.`
    );
  }
  if (cstPermitidos.includes('10')) {
    throw new SefaPrSyncError(
      'CBENEF_REJEICAO_928',
      `cBenef ${codigo} viola a Rejeição 928 SEFAZ/PR ao permitir CST 10.`
    );
  }

  const tipoBeneficio = String(raw.tipoBeneficio || raw.tipo_beneficio || raw.tipo || '').trim();
  const norma = String(raw.norma || raw.fundamentacao || raw.ato_legal || raw.atoLegal || '').trim();
  if (!tipoBeneficio || !norma) {
    throw new SefaPrSyncError(
      'CBENEF_CAMPOS_OBRIGATORIOS',
      `cBenef ${codigo} exige tipoBeneficio e norma preenchidos.`
    );
  }

  const vigenciaInicio =
    normalizarDataIso(raw.vigenciaInicio ?? raw.vigencia_inicio ?? '2017-10-01', false) ||
    '2017-10-01';
  const vigenciaFim = normalizarDataIso(raw.vigenciaFim ?? raw.vigencia_fim ?? null, true);
  if (vigenciaFim && vigenciaFim < vigenciaInicio) {
    throw new SefaPrSyncError(
      'VIGENCIA_INCONSISTENTE',
      `cBenef ${codigo}: vigenciaFim (${vigenciaFim}) anterior a vigenciaInicio (${vigenciaInicio}).`
    );
  }

  let ncmsOuCriterios = raw.ncmsOuCriterios;
  if (!ncmsOuCriterios) {
    const prefRaw = raw.prefixosNcm ?? raw.prefixos_ncm;
    const criterio = String(raw.criterio || '').trim();
    const prefixos = (
      typeof prefRaw === 'string'
        ? prefRaw.split(/[,;|\s]+/)
        : Array.isArray(prefRaw)
        ? prefRaw
        : []
    )
      .map(limparDigitos)
      .filter((p) => p.length >= 2);
    if (prefixos.length > 0) ncmsOuCriterios = { prefixosNcm: prefixos };
    else if (criterio) ncmsOuCriterios = { criterio };
  }

  const atoLegal = String(raw.atoLegal ?? raw.ato_legal ?? '').trim();
  const fonteOficial = String(raw.fonteOficial ?? raw.fonte_oficial ?? nomeFontePadrao ?? '').trim();

  return {
    codigo,
    cstPermitidos,
    tipoBeneficio,
    norma,
    vigenciaInicio,
    vigenciaFim,
    ...(ncmsOuCriterios ? { ncmsOuCriterios } : {}),
    ...(atoLegal ? { atoLegal } : {}),
    ...(fonteOficial ? { fonteOficial } : {}),
  };
}

function canonicalizarMvaItem(raw, nomeFontePadrao) {
  const ncm = limparDigitos(raw.ncm ?? raw.ncm_sh ?? raw.codigo_ncm);
  if (!/^\d{8}$/.test(ncm)) {
    throw new SefaPrSyncError(
      'MVA_SCHEMA_INVALIDO',
      `NCM inválido em registro Anexo IX MVA-ST: "${raw.ncm ?? ''}".`
    );
  }

  const prefixoRaw = limparDigitos(raw.prefixoNcm ?? raw.prefixo_ncm) || ncm.slice(0, 4);
  if (!/^\d{4,8}$/.test(prefixoRaw) || !ncm.startsWith(prefixoRaw)) {
    throw new SefaPrSyncError(
      'MVA_SCHEMA_INVALIDO',
      `prefixoNcm "${prefixoRaw}" inconsistente com NCM "${ncm}".`
    );
  }

  const cest = limparDigitos(raw.cest ?? raw.codigo_cest);
  if (!/^\d{7}$/.test(cest)) {
    throw new SefaPrSyncError(
      'MVA_SCHEMA_INVALIDO',
      `CEST inválido (esperados 7 dígitos) para NCM ${ncm}: "${raw.cest ?? ''}".`
    );
  }

  const mvaOriginalPct = normalizarNumeroPct(raw.mvaOriginalPct ?? raw.mva_original_pct ?? raw.mva);
  if (!Number.isFinite(mvaOriginalPct) || mvaOriginalPct < 0) {
    throw new SefaPrSyncError(
      'MVA_SCHEMA_INVALIDO',
      `mvaOriginalPct inválido para NCM ${ncm}: "${raw.mvaOriginalPct ?? raw.mva ?? ''}".`
    );
  }

  const segmento = String(raw.segmento || raw.descricao_segmento || '').trim();
  if (!segmento) {
    throw new SefaPrSyncError(
      'MVA_SCHEMA_INVALIDO',
      `Segmento obrigatório ausente para NCM ${ncm}.`
    );
  }

  const vigenciaInicio =
    normalizarDataIso(raw.vigenciaInicio ?? raw.vigencia_inicio ?? '2017-10-01', false) ||
    '2017-10-01';
  const vigenciaFim = normalizarDataIso(raw.vigenciaFim ?? raw.vigencia_fim ?? null, true);
  if (vigenciaFim && vigenciaFim < vigenciaInicio) {
    throw new SefaPrSyncError(
      'VIGENCIA_INCONSISTENTE',
      `NCM ${ncm}: vigenciaFim (${vigenciaFim}) anterior a vigenciaInicio (${vigenciaInicio}).`
    );
  }

  const atoLegal = String(raw.atoLegal ?? raw.ato_legal ?? '').trim();
  const fonteOficial = String(raw.fonteOficial ?? raw.fonte_oficial ?? nomeFontePadrao ?? '').trim();

  return {
    ncm,
    prefixoNcm: prefixoRaw,
    cest,
    mvaOriginalPct,
    segmento,
    vigenciaInicio,
    vigenciaFim,
    ...(atoLegal ? { atoLegal } : {}),
    ...(fonteOficial ? { fonteOficial } : {}),
  };
}

function detectarConflitoExclusaoSt(item, exclusoesSt) {
  const ncm = limparDigitos(item.ncm);
  const cest = limparDigitos(item.cest);

  for (const excl of exclusoesSt || []) {
    const matchCest =
      cest.length >= 2 &&
      Array.isArray(excl.segmentos_cest) &&
      excl.segmentos_cest.some((seg) => cest.startsWith(seg));
    const matchNcm =
      Array.isArray(excl.prefixos_ncm) &&
      excl.prefixos_ncm.some((pref) => ncm.startsWith(pref));

    if (!matchCest && !matchNcm) continue;

    // Se o registro MVA tiver encerramento explícito estritamente anterior à vigência da exclusão, é histórico válido.
    if (item.vigenciaFim && item.vigenciaFim < excl.vigencia_inicio) {
      continue;
    }

    return {
      ncm: item.ncm,
      cest: item.cest,
      decreto: excl.norma,
      vigenciaExclusaoInicio: excl.vigencia_inicio,
      vigenciaFimInformada: item.vigenciaFim,
    };
  }
  return null;
}

async function escreverAtomico(targetPath, obj) {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  const conteudo = JSON.stringify(obj, null, 2) + '\n';
  await writeFile(tmpPath, conteudo, 'utf8');
  try {
    await rename(tmpPath, targetPath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => null);
    throw err;
  }
}

function chaveMva(it) {
  return `${it.ncm}|${it.cest}|${it.vigenciaInicio || '2017-10-01'}`;
}

function mergeListas(atuais, recebidos, chaveFn, modo, codRegressao, nomeTabela) {
  if (modo === 'replace' && recebidos.length < atuais.length) {
    throw new SefaPrSyncError(
      codRegressao,
      `Regressão de piso bloqueada em ${nomeTabela}: fonte tem ${recebidos.length} registro(s), abaixo do piso atual (${atuais.length}).`
    );
  }

  const mapaAtual = new Map();
  for (const it of atuais) {
    mapaAtual.set(chaveFn(it), it);
  }

  const inclusoes = [];
  const atualizacoes = [];
  const inalterados = [];

  const mapaFinal = modo === 'replace' ? new Map() : new Map(mapaAtual);

  for (const novo of recebidos) {
    const k = chaveFn(novo);
    const prev = mapaAtual.get(k);
    if (!prev) {
      inclusoes.push(k);
      mapaFinal.set(k, novo);
    } else if (JSON.stringify(prev) !== JSON.stringify(novo)) {
      atualizacoes.push(k);
      mapaFinal.set(k, novo);
    } else {
      inalterados.push(k);
    }
  }

  const itensFinais = Array.from(mapaFinal.values());
  if (itensFinais.length < atuais.length) {
    throw new SefaPrSyncError(
      codRegressao,
      `Regressão de piso bloqueada em ${nomeTabela}: resultado (${itensFinais.length}) inferior ao piso atual (${atuais.length}).`
    );
  }

  return {
    itensFinais,
    inclusoes,
    atualizacoes,
    inalterados,
    alterado: inclusoes.length > 0 || atualizacoes.length > 0 || (modo === 'replace' && itensFinais.length !== atuais.length),
  };
}

async function descobrirFontesLocais(rawDir) {
  if (!existsSync(rawDir)) return { cbenef: null, mva: null };
  const arquivos = (await readdir(rawDir)).filter((f) =>
    /\.(csv|tsv|txt|json|xlsx|pdf)$/i.test(f)
  );
  const cbenef = arquivos.find((f) => /cbenef|5\.?2/i.test(f));
  const mva = arquivos.find((f) => /mva|anexo.?ix/i.test(f));
  return {
    cbenef: cbenef ? path.join(rawDir, cbenef) : null,
    mva: mva ? path.join(rawDir, mva) : null,
  };
}

export async function executarSyncSefaPr(options = {}) {
  const root = path.resolve(options.cwd || process.cwd());
  const apply = Boolean(options.apply);
  const dryRun = !apply;
  const mode = options.mode === 'replace' ? 'replace' : 'merge';
  const dataRef = normalizarDataIso(options.dataRef || DEFAULT_DATA_REF, false) || DEFAULT_DATA_REF;

  const cbenefTarget = path.resolve(root, options.cbenefTarget || DEFAULT_CBENEF_TARGET);
  const mvaTarget = path.resolve(root, options.mvaTarget || DEFAULT_MVA_TARGET);
  const matrizPath = path.resolve(root, options.matrizPath || DEFAULT_MATRIZ_PATH);

  let sourceCbenef = options.sourceCbenef ? path.resolve(root, options.sourceCbenef) : null;
  let sourceMva = options.sourceMva ? path.resolve(root, options.sourceMva) : null;

  if (!sourceCbenef && !sourceMva && options.autoDiscover !== false) {
    const descobertas = await descobrirFontesLocais(path.resolve(root, options.rawDir || DEFAULT_RAW_DIR));
    sourceCbenef = descobertas.cbenef;
    sourceMva = descobertas.mva;
  }

  const cbenefAtual = JSON.parse(await readFile(cbenefTarget, 'utf8'));
  const mvaAtual = JSON.parse(await readFile(mvaTarget, 'utf8'));
  const matriz = JSON.parse(await readFile(matrizPath, 'utf8'));
  const exclusoesSt = Array.isArray(matriz?.exclusoes_st_pr) ? matriz.exclusoes_st_pr : [];

  const relatorio = {
    modoExecucao: apply ? 'apply' : 'dry-run',
    mode,
    dataReferencia: dataRef,
    cbenef: {
      executado: false,
      fonte: sourceCbenef,
      antes: cbenefAtual.itens.length,
      depois: cbenefAtual.itens.length,
      inclusoes: [],
      atualizacoes: [],
      inalterados: cbenefAtual.itens.length,
      alterado: false,
    },
    mvaSt: {
      executado: false,
      fonte: sourceMva,
      antes: mvaAtual.itens.length,
      depois: mvaAtual.itens.length,
      inclusoes: [],
      atualizacoes: [],
      inalterados: mvaAtual.itens.length,
      descartadosConflitoSt: [],
      alterado: false,
    },
    cobertura: {
      antes: {
        totalCbenef: cbenefAtual.itens.length,
        totalMvaSt: mvaAtual.itens.length,
        segmentos: Array.from(new Set(mvaAtual.itens.map((x) => x.segmento).filter(Boolean))).sort(),
      },
      depois: {
        totalCbenef: cbenefAtual.itens.length,
        totalMvaSt: mvaAtual.itens.length,
        segmentos: Array.from(new Set(mvaAtual.itens.map((x) => x.segmento).filter(Boolean))).sort(),
      },
    },
  };

  let proximoCbenefObj = null;
  if (sourceCbenef) {
    if (!existsSync(sourceCbenef)) {
      throw new SefaPrSyncError('FONTE_AUSENTE', `Arquivo fonte cBenef não encontrado: ${sourceCbenef}`);
    }
    const brutos = await carregarRegistrosBrutos(sourceCbenef, 'cbenef');
    const cstsBloqueados = new Set((cbenefAtual.cstsBloqueadosCbenef || ['00', '10', '60', '61']).map(normalizarCst));
    const vistos = new Set();
    const normalizados = [];

    for (const raw of brutos) {
      const item = canonicalizarCbenefItem(raw, path.basename(sourceCbenef));
      if (vistos.has(item.codigo)) {
        throw new SefaPrSyncError('CBENEF_DUPLICADO', `Código cBenef duplicado na fonte: ${item.codigo}`);
      }
      for (const cst of item.cstPermitidos) {
        if (cstsBloqueados.has(cst)) {
          throw new SefaPrSyncError(
            cst === '10' ? 'CBENEF_REJEICAO_928' : 'CBENEF_CST_BLOQUEADO',
            `cBenef ${item.codigo} contém CST bloqueado "${cst}" na Tabela 5.2.`
          );
        }
      }
      vistos.add(item.codigo);
      normalizados.push(item);
    }

    const merged = mergeListas(
      cbenefAtual.itens,
      normalizados,
      (x) => x.codigo,
      mode,
      'REGRESSAO_PISO_CBENEF',
      'cbenef-pr.json'
    );

    relatorio.cbenef = {
      executado: true,
      fonte: sourceCbenef,
      antes: cbenefAtual.itens.length,
      depois: merged.itensFinais.length,
      inclusoes: merged.inclusoes,
      atualizacoes: merged.atualizacoes,
      inalterados: merged.inalterados.length,
      alterado: merged.alterado,
    };
    relatorio.cobertura.depois.totalCbenef = merged.itensFinais.length;

    proximoCbenefObj = {
      ...cbenefAtual,
      cstsBloqueadosCbenef: cbenefAtual.cstsBloqueadosCbenef?.includes('10')
        ? cbenefAtual.cstsBloqueadosCbenef
        : ['00', '10', '60', '61'],
      regraRejeicao928: cbenefAtual.regraRejeicao928?.rejeicao === '928'
        ? cbenefAtual.regraRejeicao928
        : {
            rejeicao: '928',
            descricao:
              'CST 10 (Tributada e com cobrança do ICMS por substituição tributária) não admite preenchimento de cBenef na SEFA/PR.',
            cstBloqueado: '10',
          },
      itens: merged.itensFinais,
    };
  }

  let proximoMvaObj = null;
  if (sourceMva) {
    if (!existsSync(sourceMva)) {
      throw new SefaPrSyncError('FONTE_AUSENTE', `Arquivo fonte MVA-ST não encontrado: ${sourceMva}`);
    }
    const brutos = await carregarRegistrosBrutos(sourceMva, 'mva');
    const vistos = new Set();
    const normalizados = [];
    const conflitos = [];

    for (const raw of brutos) {
      const item = canonicalizarMvaItem(raw, path.basename(sourceMva));
      const k = chaveMva(item);
      if (vistos.has(k)) {
        throw new SefaPrSyncError('MVA_DUPLICADO', `Registro MVA-ST duplicado na fonte: ${k}`);
      }
      vistos.add(k);

      const conflito = detectarConflitoExclusaoSt(item, exclusoesSt);
      if (conflito) {
        conflitos.push(conflito);
      } else {
        normalizados.push(item);
      }
    }

    if (conflitos.length > 0) {
      relatorio.mvaSt.descartadosConflitoSt = conflitos;
      const resumo = conflitos
        .slice(0, 3)
        .map((c) => `${c.ncm} (${c.decreto}, início ${c.vigenciaExclusaoInicio})`)
        .join('; ');
      throw new SefaPrSyncError(
        'CONFLITO_EXCLUSAO_ST_PR',
        `Conflito ST detectado: ${conflitos.length} registro(s) vigente(s) colide(m) com exclusão ST no PR sem vigenciaFim anterior à revogação [${resumo}].`,
        conflitos
      );
    }

    const merged = mergeListas(
      mvaAtual.itens,
      normalizados,
      chaveMva,
      mode,
      'REGRESSAO_PISO_MVA',
      'mva-st-pr.json'
    );

    relatorio.mvaSt = {
      executado: true,
      fonte: sourceMva,
      antes: mvaAtual.itens.length,
      depois: merged.itensFinais.length,
      inclusoes: merged.inclusoes,
      atualizacoes: merged.atualizacoes,
      inalterados: merged.inalterados.length,
      descartadosConflitoSt: [],
      alterado: merged.alterado,
    };
    relatorio.cobertura.depois.totalMvaSt = merged.itensFinais.length;
    relatorio.cobertura.depois.segmentos = Array.from(
      new Set(merged.itensFinais.map((x) => x.segmento).filter(Boolean))
    ).sort();

    proximoMvaObj = {
      ...mvaAtual,
      itens: merged.itensFinais,
    };
  }

  // Só grava atomicamente quando --apply for explicitamente solicitado e houver alteração válida
  if (!dryRun && apply) {
    if (proximoCbenefObj && relatorio.cbenef.alterado) {
      await escreverAtomico(cbenefTarget, proximoCbenefObj);
    }
    if (proximoMvaObj && relatorio.mvaSt.alterado) {
      await escreverAtomico(mvaTarget, proximoMvaObj);
    }
  }

  return relatorio;
}

function parseCliArgs(argv) {
  const opts = {
    apply: false,
    json: false,
    mode: 'merge',
  };
  for (const arg of argv) {
    if (arg === '--apply') opts.apply = true;
    else if (arg === '--dry-run') opts.apply = false;
    else if (arg === '--json') opts.json = true;
    else if (arg.startsWith('--source-cbenef=')) opts.sourceCbenef = arg.slice('--source-cbenef='.length);
    else if (arg.startsWith('--source-mva=')) opts.sourceMva = arg.slice('--source-mva='.length);
    else if (arg.startsWith('--cbenef-target=')) opts.cbenefTarget = arg.slice('--cbenef-target='.length);
    else if (arg.startsWith('--mva-target=')) opts.mvaTarget = arg.slice('--mva-target='.length);
    else if (arg.startsWith('--matriz-path=')) opts.matrizPath = arg.slice('--matriz-path='.length);
    else if (arg.startsWith('--data-ref=')) opts.dataRef = arg.slice('--data-ref='.length);
    else if (arg.startsWith('--mode=')) opts.mode = arg.slice('--mode='.length);
    else if (arg.startsWith('--raw-dir=')) opts.rawDir = arg.slice('--raw-dir='.length);
  }
  return opts;
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) &&
  path.basename(process.argv[1]) === 'sefa-pr-sync.mjs';

if (isMainModule) {
  const cliOpts = parseCliArgs(process.argv.slice(2));
  try {
    const rel = await executarSyncSefaPr(cliOpts);
    if (cliOpts.json) {
      console.log(JSON.stringify(rel, null, 2));
    } else {
      console.log(`[sefa-pr-sync] modo=${rel.modoExecucao} | ref=${rel.dataReferencia}`);
      console.log(
        `  cBenef: executado=${rel.cbenef.executado} | antes=${rel.cbenef.antes} -> depois=${rel.cbenef.depois} (+${rel.cbenef.inclusoes.length} ~${rel.cbenef.atualizacoes.length})`
      );
      console.log(
        `  MVA-ST: executado=${rel.mvaSt.executado} | antes=${rel.mvaSt.antes} -> depois=${rel.mvaSt.depois} (+${rel.mvaSt.inclusoes.length} ~${rel.mvaSt.atualizacoes.length})`
      );
      console.log(
        `  Segmentos cobertos (${rel.cobertura.depois.segmentos.length}): ${rel.cobertura.depois.segmentos.join(', ')}`
      );
    }
  } catch (err) {
    const codigo = err?.codigo || 'SEFA_PR_SYNC_ERRO';
    const mensagem = err?.message || String(err);
    if (cliOpts.json) {
      console.error(JSON.stringify({ ok: false, codigo, mensagem, detalhes: err?.detalhes ?? null }));
    } else {
      console.error(`[sefa-pr-sync] ERRO (${codigo}): ${mensagem}`);
    }
    process.exit(1);
  }
}
