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

const FONTE_CBENEF_V27 = 'SEFA/PR Tabela cBenef V27 (17/07/2026)';
const FONTE_CBENEF_COMPLETA = 'SEFA/PR Tabela 5.2 Completa (Valores Declaratórios)';
const FONTE_MVA_571 =
  'SEFA/PR Resolução SEFA nº 571/2019 (compilação 2020-06; cortes Dec. 6.048/2024 e 12.828/2026)';
const ATO_MVA_571 = 'Resolução SEFA nº 571/2019';

/** Documentos históricos revogados/defasados que jamais podem ser ingeridos nas tabelas vigentes */
const FONTES_QUARENTENA_RE = /(?:106201206080|anexo182608_43741)/i;

/** Seções da Resolução SEFA 571/2019 expressamente excluídas da ST pelos Decretos PR 6.048/2024 e 12.828/2026 */
const SECOES_MVA_REVOGADAS_PR = {
  IV: 'Decreto Estadual nº 12.828/2026 (Seção IV - Aparelhos Celulares e Cartões Inteligentes)',
  VI: 'Decreto Estadual nº 6.048/2024 (Seção VI - Artefatos de Uso Doméstico)',
  VII: 'Decreto Estadual nº 6.048/2024 (Seção VII - Artigos de Papelaria)',
  XVIII: 'Decreto Estadual nº 6.048/2024 (Seção XVIII - Materiais de Limpeza)',
  XXIII: 'Decreto Estadual nº 12.828/2026 (Seção XXIII - Produtos Eletrônicos, Eletroeletrônicos e Eletrodomésticos)',
};

const TITULO_SECAO_MVA = {
  II: 'Acumuladores elétricos',
  III: 'Água mineral, cerveja e refrigerante',
  VIII: 'Bebidas quentes e alcoólicas',
  IX: 'Cigarros e produtos derivados do fumo',
  X: 'Cimento',
  XI: 'Combustíveis e lubrificantes',
  XII: 'Cosméticos, perfumaria, higiene pessoal e toucador',
  XIII: 'Ferramentas',
  XIV: 'Lâminas e aparelhos de barbear e isqueiros',
  XV: 'Lâmpadas, reatores e starter',
  XVI: 'Materiais de construção, acabamento e bricolagem',
  XVII: 'Materiais elétricos',
  XIX: 'Máquinas e aparelhos mecânicos, elétricos e eletromecânicos',
  XXI: 'Pneumáticos, câmaras de ar e protetores de borracha',
  XXII: 'Produtos alimentícios',
  XXIV: 'Produtos farmacêuticos',
  XXV: 'Rações para animais domésticos',
  XXVI: 'Sorvetes e preparados para fabricação de sorvetes',
  XXVII: 'Tintas, vernizes e outras mercadorias da indústria química',
  XXVIII: 'Veículos automotores novos',
};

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
  const br = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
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

/** Extrai entradas de um arquivo ZIP/XLSX usando apenas node:zlib */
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

function derivarTipoBeneficioPr(codigo, descricao) {
  if (codigo.startsWith('PR80')) return 'nao_incidencia_ou_imunidade';
  if (codigo.startsWith('PR81')) return 'isencao';
  if (codigo.startsWith('PR82')) return 'reducao_bc';
  if (codigo.startsWith('PR83')) return 'diferimento';
  if (codigo.startsWith('PR84')) return 'suspensao';
  if (codigo.startsWith('PR85')) return 'credito_presumido';
  if (/isent/i.test(descricao)) return 'isencao';
  if (/diferimento/i.test(descricao)) return 'diferimento';
  if (/redu[çc][ãa]o/i.test(descricao)) return 'reducao_bc';
  if (/suspens/i.test(descricao)) return 'suspensao';
  return 'beneficio_fiscal_pr';
}

function extrairAtoLegalDeDescricao(descricao) {
  const m = String(descricao || '').match(
    /(?:art\.?\s*\d+[^\n.;]*?RICMS\/\d{4}|Anexo\s+[IVXLC]+[^\n.;]*?RICMS\/\d{4}|Decreto\s+n[º°.]?\s*[\d.]+\/\d{4}|Conv[êe]nio\s+ICMS\s+\d+\/\d{4})/i
  );
  return m ? m[0].replace(/\s+/g, ' ').trim() : 'RICMS/PR Decreto nº 7.871/2017';
}

function derivarCstsPadraoPorPrefixoPr(codigo) {
  if (codigo.startsWith('PR80')) return ['41'];
  if (codigo.startsWith('PR81')) return ['40'];
  if (codigo.startsWith('PR82')) return ['20'];
  if (codigo.startsWith('PR83')) return ['51'];
  if (codigo.startsWith('PR84')) return ['50'];
  if (codigo.startsWith('PR85')) return ['90'];
  return ['90'];
}

function juntarTokensPorLinhaPosicional(tokens, gapLinha = 2.5) {
  if (!tokens || tokens.length === 0) return '';
  const ordenados = [...tokens].sort((a, b) =>
    Math.abs(b.y - a.y) > gapLinha ? b.y - a.y : a.x - b.x
  );
  const linhas = [];
  for (const it of ordenados) {
    const last = linhas[linhas.length - 1];
    if (last && Math.abs(last.y - it.y) <= gapLinha) last.cells.push(it);
    else linhas.push({ y: it.y, cells: [it] });
  }
  return linhas
    .map((l) => juntarCelulasLinha(l.cells))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function atribuirBlocosColunaPorCentroY(colTokens, codes, gapLinha = 2.2, gapBloco = 6.8) {
  const mapa = new Map(codes.map((_, idx) => [idx, []]));
  if (!colTokens.length || !codes.length) return mapa;
  const ordenados = [...colTokens].sort((a, b) =>
    Math.abs(b.y - a.y) > gapLinha ? b.y - a.y : a.x - b.x
  );
  const lines = [];
  for (const it of ordenados) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) <= gapLinha) last.tokens.push(it);
    else lines.push({ y: it.y, tokens: [it] });
  }
  const blocks = [];
  for (const ln of lines) {
    const prev = blocks[blocks.length - 1];
    if (prev && prev.yMin - ln.y <= gapBloco) {
      prev.lines.push(ln);
      prev.yMin = ln.y;
    } else {
      blocks.push({ yMax: ln.y, yMin: ln.y, lines: [ln] });
    }
  }
  for (const blk of blocks) {
    const yMid = (blk.yMax + blk.yMin) / 2;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let idx = 0; idx < codes.length; idx++) {
      const dist = Math.abs(codes[idx].y - yMid);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    }
    const texto = blk.lines
      .map((l) => juntarCelulasLinha(l.tokens))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (texto) mapa.get(bestIdx).push(texto);
  }
  return mapa;
}

/**
 * Parser posicional (x, y) para PDFs oficiais complementares da Tabela 5.2 SEFA/PR
 * (`TABELA_5_2_COMPLETA.pdf` e `TABELA_5_2_ISENCAO.pdf`).
 * Retorna Map<codigo, { codigo, informacaoDeclaratoria, descricao, vigenciaInicio, vigenciaFim, ajusteEfd, descricaoLegislacao, faixasVigencia }>.
 * Exportado como helper puro para testes sobre páginas sintéticas.
 */
export function extrairEnriquecimentoTabela52DePaginasPosicionais(paginasTokens, opcoes = {}) {
  const ocorrenciasPorCodigo = new Map();

  for (const pageTokens of paginasTokens || []) {
    const items = (pageTokens || []).filter((i) => i && i.s && String(i.s).trim().length > 0);
    if (items.length === 0) continue;

    let yHeader = Infinity;
    let xDtIniHdr;
    let xDtFinHdr;
    for (const it of items) {
      if (/^C[ÓO]DIGO$/i.test(it.s)) yHeader = Math.min(yHeader, it.y);
      else if (/^DT\s+IN[ÍI]CIO$/i.test(it.s)) xDtIniHdr = it.x - 4;
      else if (/^DT\s+FINAL$/i.test(it.s)) xDtFinHdr = it.x - 4;
    }
    if (!Number.isFinite(yHeader)) yHeader = 790;

    const ehIsencao =
      opcoes.tipo === 'isencao' ||
      items.some((i) => /^DESCRI[ÇC][ÃA]O\s+LEGISLA[ÇC][ÃA]O$/i.test(i.s));

    const xInfo = ehIsencao ? 48 : 52;
    const xDesc = ehIsencao ? 90 : 110;
    const xDtIni = xDtIniHdr ?? (ehIsencao ? 182 : 260);
    const xDtFin = xDtFinHdr ?? (ehIsencao ? 212 : 304);
    const xEfd = ehIsencao ? 238 : 342;
    const xLeg = ehIsencao ? 400 : Infinity;

    const body = items.filter((i) => i.y < yHeader - 5 && i.y > 28);
    const codes = body
      .filter((i) => i.x < xInfo && /^PR\d{6}$/i.test(i.s))
      .sort((a, b) => b.y - a.y);
    if (codes.length === 0) continue;

    if (ehIsencao) {
      const infoMap = atribuirBlocosColunaPorCentroY(
        body.filter((i) => i.x >= xInfo && i.x < xDesc),
        codes,
        2.2,
        6.8
      );
      const descMap = atribuirBlocosColunaPorCentroY(
        body.filter((i) => i.x >= xDesc && i.x < xDtIni),
        codes,
        2.2,
        6.8
      );
      const efdMap = atribuirBlocosColunaPorCentroY(
        body.filter((i) => i.x >= xEfd && i.x < xLeg),
        codes,
        2.2,
        6.8
      );
      const legMap = atribuirBlocosColunaPorCentroY(
        body.filter((i) => i.x >= xLeg),
        codes,
        2.2,
        6.8
      );
      const dateTokens = body.filter((i) => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(i.s));

      for (let idx = 0; idx < codes.length; idx++) {
        const ci = codes[idx];
        const codigo = ci.s.toUpperCase();
        const datasLinha = dateTokens.filter((d) => Math.abs(d.y - ci.y) <= 8);
        const dtIniTok = datasLinha.find((d) => d.x >= xDtIni && d.x < xDtFin);
        const dtFinTok = datasLinha.find((d) => d.x >= xDtFin && d.x < xEfd);

        const row = {
          codigo,
          informacaoDeclaratoria: (infoMap.get(idx) || []).join(' ').trim(),
          descricao: (descMap.get(idx) || []).join(' ').trim(),
          vigenciaInicio: normalizarDataIso(dtIniTok?.s || '2018-08-01', false) || '2018-08-01',
          vigenciaFim: normalizarDataIso(dtFinTok?.s || null, true),
          efdTexto: (efdMap.get(idx) || []).join(' ').trim(),
          descricaoLegislacao: (legMap.get(idx) || []).join(' ').trim(),
        };
        if (!ocorrenciasPorCodigo.has(codigo)) ocorrenciasPorCodigo.set(codigo, []);
        ocorrenciasPorCodigo.get(codigo).push(row);
      }
    } else {
      for (let idx = 0; idx < codes.length; idx++) {
        const ci = codes[idx];
        const codigo = ci.s.toUpperCase();
        const yTop = idx === 0 ? yHeader - 5 : (codes[idx - 1].y + ci.y) / 2;
        const yBot = idx === codes.length - 1 ? 28 : (ci.y + codes[idx + 1].y) / 2;
        const band = body.filter((i) => i.y <= yTop && i.y > yBot);

        const dates = band.filter((i) => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(i.s));
        const dtIniTok = dates.find((d) => d.x >= xDtIni && d.x < xDtFin);
        const dtFinTok = dates.find((d) => d.x >= xDtFin && d.x < xEfd);

        const row = {
          codigo,
          informacaoDeclaratoria: juntarTokensPorLinhaPosicional(
            band.filter((i) => i.x >= xInfo && i.x < xDesc)
          ),
          descricao: juntarTokensPorLinhaPosicional(
            band.filter((i) => i.x >= xDesc && i.x < xDtIni)
          ),
          vigenciaInicio: normalizarDataIso(dtIniTok?.s || '2018-08-01', false) || '2018-08-01',
          vigenciaFim: normalizarDataIso(dtFinTok?.s || null, true),
          efdTexto: juntarTokensPorLinhaPosicional(
            band.filter((i) => i.x >= xEfd && i.x < xLeg)
          ),
          descricaoLegislacao: '',
        };
        if (!ocorrenciasPorCodigo.has(codigo)) ocorrenciasPorCodigo.set(codigo, []);
        ocorrenciasPorCodigo.get(codigo).push(row);
      }
    }
  }

  const consolidado = new Map();
  for (const [codigo, rows] of ocorrenciasPorCodigo.entries()) {
    const ordenadas = [...rows].sort((a, b) => a.vigenciaInicio.localeCompare(b.vigenciaInicio));
    const faixasMap = new Map();
    for (const r of ordenadas) {
      const fk = `${r.vigenciaInicio}|${r.vigenciaFim ?? 'ATIVO'}`;
      if (!faixasMap.has(fk)) {
        faixasMap.set(fk, {
          vigenciaInicio: r.vigenciaInicio,
          vigenciaFim: r.vigenciaFim,
          ...(r.descricao ? { descricao: r.descricao } : {}),
        });
      }
    }
    const faixas = Array.from(faixasMap.values());
    const ultima = ordenadas[ordenadas.length - 1];
    const primeira = ordenadas[0];
    const infoDecl =
      ordenadas.find((r) => r.informacaoDeclaratoria)?.informacaoDeclaratoria || '';
    const desc = ultima.descricao || primeira.descricao || '';
    const efdTxt = ordenadas.find((r) => r.efdTexto)?.efdTexto || '';
    const legTxt = ordenadas
      .map((r) => r.descricaoLegislacao)
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    const regMatch = efdTxt.match(/registro\s+([A-Z]\d{3})\b/i);
    const ajusteEfd = efdTxt
      ? {
          registro: (regMatch ? regMatch[1] : 'E115').toUpperCase(),
          instrucao: efdTxt,
        }
      : undefined;

    consolidado.set(codigo, {
      codigo,
      ...(infoDecl ? { informacaoDeclaratoria: infoDecl } : {}),
      ...(desc ? { descricao: desc } : {}),
      vigenciaInicio: primeira.vigenciaInicio,
      vigenciaFim: ultima.vigenciaFim,
      ...(ajusteEfd ? { ajusteEfd } : {}),
      ...(legTxt ? { descricaoLegislacao: legTxt } : {}),
      ...(faixas.length >= 2 ? { faixasVigencia: faixas } : {}),
    });
  }

  return consolidado;
}

/**
 * Parser posicional (x, y) para PDF oficial da Tabela 5.2 cBenef SEFA/PR (ex.: V27 Jul/2026).
 * Exportado também como helper puro para testes de regressão sobre páginas sintéticas.
 */
export function extrairCbenefDePaginasPosicionais(paginasTokens, fonteOficial = FONTE_CBENEF_V27) {
  const cstsConhecidos = ['00', '10', '20', '30', '40', '41', '50', '51', '53', '60', '70', '90'];
  const registros = [];

  for (const pageTokens of paginasTokens) {
    const items = pageTokens.filter((i) => i && i.s && String(i.s).trim().length > 0);
    const hdrMap = {};
    let yHeader = 1014;
    let xDescStart = 1270;

    for (const it of items) {
      const mCst = it.s.match(/^CST\s+(\d{2})$/);
      if (mCst) {
        hdrMap[mCst[1]] = it.x;
        yHeader = Math.min(yHeader, it.y);
      } else if (/^DT\s+IN[ÍI]CIO$/i.test(it.s)) {
        hdrMap.dtIni = it.x;
      } else if (/^DT\s+FINAL$/i.test(it.s)) {
        hdrMap.dtFin = it.x;
      } else if (/^DESCRI[ÇC][ÃA]O$/i.test(it.s)) {
        xDescStart = Math.min(xDescStart, Math.max(1250, it.x - 145));
      }
    }

    const codeItems = items
      .filter((i) => i.x < 180 && /^PR\d{6}$/i.test(i.s))
      .sort((a, b) => b.y - a.y);

    for (let idx = 0; idx < codeItems.length; idx++) {
      const ci = codeItems[idx];
      const yTop = idx === 0 ? Math.min(yHeader - 10, ci.y + 22) : (codeItems[idx - 1].y + ci.y) / 2;
      const yBot = idx === codeItems.length - 1 ? 35 : (ci.y + codeItems[idx + 1].y) / 2;

      const rowItems = items.filter((i) => i.y <= yTop && i.y > yBot && i.y < yHeader - 5);
      const sims = rowItems.filter((i) => i.s === 'SIM');
      const cstPermitidos = Array.from(
        new Set(
          sims
            .map((sim) => {
              let best = null;
              let bestDist = 45;
              for (const cst of cstsConhecidos) {
                if (hdrMap[cst] === undefined) continue;
                const dist = Math.abs(sim.x - hdrMap[cst]);
                if (dist < bestDist) {
                  bestDist = dist;
                  best = cst;
                }
              }
              return best;
            })
            .filter(Boolean)
        )
      ).sort();

      const dates = rowItems.filter((i) => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(i.s));
      const dtIniTok =
        hdrMap.dtIni !== undefined
          ? dates.find((d) => Math.abs(d.x - hdrMap.dtIni) < 48)
          : dates[0];
      const dtFinTok =
        hdrMap.dtFin !== undefined
          ? dates.find((d) => Math.abs(d.x - hdrMap.dtFin) < 48)
          : null;

      const descTokens = rowItems
        .filter((i) => i.x >= xDescStart)
        .sort((a, b) => (Math.abs(b.y - a.y) > 4 ? b.y - a.y : a.x - b.x));
      const descricao = descTokens
        .map((t) => t.s)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      const codigo = ci.s.toUpperCase();
      registros.push({
        codigo,
        descricao: descricao || `Código de benefício ${codigo} (Tabela 5.2 SEFA/PR)`,
        cstPermitidos,
        tipoBeneficio: derivarTipoBeneficioPr(codigo, descricao),
        norma: descricao || `Tabela 5.2 SEFA/PR — Código ${codigo}`,
        vigenciaInicio: normalizarDataIso(dtIniTok?.s || '2018-08-01', false) || '2018-08-01',
        vigenciaFim: normalizarDataIso(dtFinTok?.s || null, true),
        atoLegal: extrairAtoLegalDeDescricao(descricao),
        fonteOficial,
      });
    }
  }

  return registros;
}

const PALAVRAS_CURTAS_VALIDAS_PT = new Set([
  'a', 'e', 'o', 'u', 'à', 'é', 'ou', 'de', 'do', 'da', 'em', 'no', 'na', 'os', 'as', 'ao', 'um', 'se', 'às', 'eu',
  'cm', 'mm', 'ml', 'kl', 'kg', 'mg', 'kw', 'kv', 'hz', 'pc', 'un', 'id', 'cd', 'tv', 'ac', 'dc', 'uv', 'ir', 'ph',
]);

/**
 * Une tokens adjacentes na mesma linha com base na largura real do glifo (`w`),
 * eliminando quebras internas de kerning do PDF quando gap <= 1.2pt.
 */
function juntarCelulasLinha(cells) {
  const ordenadas = [...cells].sort((a, b) => a.x - b.x);
  let out = '';
  for (let i = 0; i < ordenadas.length; i++) {
    const cur = ordenadas[i];
    const txt = String(cur.s ?? '').trim();
    if (!txt) continue;
    if (!out) {
      out = txt;
      continue;
    }
    const prev = ordenadas[i - 1];
    const temLargura = typeof prev?.w === 'number' && prev.w > 0;
    const gap = temLargura ? cur.x - (prev.x + prev.w) : Infinity;
    out += gap <= 1.2 ? txt : ` ${txt}`;
  }
  return out;
}

/**
 * Normalização conservadora de kerning/quebra de linha em descrições extraídas de PDFs,
 * sem alterar siglas em caixa alta, números ou preposições/artigos/unidades reais.
 */
export function normalizarKerningDescricao(texto) {
  let out = String(texto ?? '')
    .replace(/^(?:Leia-se:\s*[“"][^”"]*[”"]\s*)+/i, '')
    .replace(/\s+([,;.)])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/([a-zà-ÿ])\s+-([a-zà-ÿ])/g, '$1-$2')
    .replace(/\s+/g, ' ')
    .trim();

  // Consoante minúscula isolada após palavra minúscula (ex.: "hidroeletrolítica s", "minera l", "similare s")
  out = out.replace(/([a-zà-ÿ]{2,})\s+([bcdfghjklmnpqrstvwxyz])(?=$|[\s,;.)])/g, '$1$2');

  // Fragmentos curtos específicos de kerning do PDF (não altera siglas MAIÚSCULAS nem preposições/artigos reais)
  out = out
    .replace(/([A-Za-zÀ-ÿ]*[âêô]ni)\s+([ao]s?)(?=$|[\s,;.)])/gi, '$1$2')
    .replace(/\b([Bb]ebid)\s+(as?)(?=$|[\s,;.)])/g, '$1$2')
    .replace(/\b(embalag)\s+(ens|em)(?=$|[\s,;.)])/gi, '$1$2')
    .replace(/\b(excet)\s+(o|os|a|as)(?=$|[\s,;.)])/gi, '$1$2')
    .replace(/\b(pl)\s+(ástic[oa]s?)(?=$|[\s,;.)])/gi, '$1$2');

  // Fragmento de 1-2 letras minúsculas fora da lista fechada de palavras/unidades válidas após letra minúscula
  out = out.replace(
    /([A-ZÀ-Ý]?[a-zà-ÿ]{3,})\s+([a-zà-ÿ]{1,2})(?=$|[\s,;.)])/g,
    (full, left, right) => (PALAVRAS_CURTAS_VALIDAS_PT.has(right.toLowerCase()) ? full : `${left}${right}`)
  );

  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Parser posicional (x, y) para PDF oficial da Resolução SEFA nº 571/2019 (MVA-ST PR).
 * Exportado como helper puro para testes de regressão sobre páginas sintéticas.
 */
export function extrairMvaDePaginasPosicionais(paginasTokens, fonteOficial = FONTE_MVA_571) {
  let curSec = 'I';
  let curSecTitle = '';
  let inQuoted = false;
  let stopAll = false;
  const rawAnchorRows = [];
  let pendingDescAbove = [];
  let lastDescY = null;
  let lastDescPage = null;

  for (let pageIdx = 0; pageIdx < paginasTokens.length; pageIdx++) {
    if (stopAll) break;
    const pNum = pageIdx + 1;
    const toks = paginasTokens[pageIdx]
      .filter((i) => i && i.s && String(i.s).trim().length > 0)
      .filter((i) => i.y < 700 && i.y > 160)
      .sort((a, b) => b.y - a.y || a.x - b.x);

    const lines = [];
    for (const it of toks) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - it.y) <= 3.5) last.cells.push(it);
      else lines.push({ y: it.y, cells: [it] });
    }

    for (let li = 0; li < lines.length; li++) {
      const lineY = lines[li].y;
      const cells = lines[li].cells.sort((a, b) => a.x - b.x);
      const fullText = juntarCelulasLinha(cells).replace(/\s+/g, ' ').trim();

      // Para antes da Seção XXIX (Disposições Finais + Retificações "onde se lê")
      if (/^SE[ÇC][ÃA]O\s+XXIX\b/i.test(fullText)) {
        stopAll = true;
        break;
      }

      const secMatch = fullText.match(/^SE[ÇC][ÃA]O\s+([IVXLCDM]+)\b/i);
      if (secMatch) {
        curSec = secMatch[1].toUpperCase();
        const nextLineText = lines[li + 1] ? juntarCelulasLinha(lines[li + 1].cells).trim() : '';
        const titleJoined = /^DAS?\s+OPERA/i.test(nextLineText)
          ? nextLineText.replace(/^DAS?\s+OPERA[ÇC][ÕO]ES\s+COM\s+/i, '').trim()
          : '';
        curSecTitle =
          TITULO_SECAO_MVA[curSec] ||
          (titleJoined ? titleJoined.charAt(0).toUpperCase() + titleJoined.slice(1).toLowerCase() : `Seção ${curSec}`);
        inQuoted = false;
        pendingDescAbove = [];
        lastDescY = null;
        lastDescPage = null;
        continue;
      }

      // Bloco histórico entre aspas ("Redação original...", "Redação anterior...", "Onde se lê:")
      if (/^(?:Reda[çc][ãa]o\s+(?:original|anterior)|Onde se l[êe]:)/i.test(fullText)) {
        inQuoted = true;
        pendingDescAbove = [];
        lastDescY = null;
        lastDescPage = null;
        continue;
      }
      if (inQuoted) {
        const apenasDescricao = cells.every((c) => c.x >= 340 && c.x < 445);
        if (!apenasDescricao && /["”]$/.test(fullText)) {
          inQuoted = false;
        }
        if (/^(?:Leia-se:|Nova reda[çc][ãa]o|Acrescentad[oa]|Revogad[oa]|Art\.\s*\d)/i.test(fullText)) {
          inQuoted = false;
        } else {
          continue;
        }
      }

      // Linha iniciada por aspas de citação legal avulsa (não confundir com aspas dentro da coluna descrição)
      const apenasColunaDescricao = cells.every((c) => c.x >= 340 && c.x < 445);
      if (!apenasColunaDescricao && /^[“"]/.test(fullText)) continue;

      // Nota de revogação explícita
      if (/^Revogad[oa]\b/i.test(fullText)) {
        if (
          rawAnchorRows.length > 0 &&
          /^Revogad[oa]\s+(?:o\s+item|pelo\s+art\.)/i.test(fullText) &&
          rawAnchorRows[rawAnchorRows.length - 1].sec === curSec &&
          pNum - rawAnchorRows[rawAnchorRows.length - 1].p <= 1
        ) {
          rawAnchorRows[rawAnchorRows.length - 1].revogado = true;
        }
        pendingDescAbove = [];
        lastDescY = null;
        lastDescPage = null;
        continue;
      }

      // Nota de alteração/acréscimo/retificação fora de tabela
      if (/^(?:Nova reda[çc][ãa]o|Acrescentad[oa]|Retificad[oa]|Par[áa]grafo|Art\.\s*\d)/i.test(fullText)) {
        continue;
      }

      const cestCell = cells.find(
        (c) => c.x >= 160 && c.x < 245 && /^\d{2}\.\d{3}\.\d{2}$/.test(c.s)
      );
      if (cestCell) {
        const mvaCell = cells.find((c) => c.x >= 445 && /^\d+(?:[.,]\d+)?$/.test(c.s));
        const ncmStr = cells
          .filter((c) => c.x >= 245 && c.x < 342)
          .map((c) => c.s)
          .join('')
          .replace(/^\*+/, '');
        const descParts = [...pendingDescAbove];
        pendingDescAbove = [];
        const descOnSameLine = juntarCelulasLinha(cells.filter((c) => c.x >= 342 && c.x < 445));
        if (descOnSameLine) {
          descParts.push(descOnSameLine);
          lastDescY = lineY;
          lastDescPage = pNum;
        }

        rawAnchorRows.push({
          p: pNum,
          sec: curSec,
          secTitle: curSecTitle || TITULO_SECAO_MVA[curSec] || `Seção ${curSec}`,
          cest: cestCell.s,
          ncmRawTokens: ncmStr ? [ncmStr] : [],
          descTokens: descParts,
          mva: mvaCell?.s || null,
          revogado: false,
          inCitationBlock: false,
          citationClosed: false,
          readyForNextDesc: false,
        });
      } else {
        const extraDesc = juntarCelulasLinha(
          cells.filter((c) => c.x >= 342 && c.x < 445 && !/^DESCRI/i.test(c.s))
        ).trim();

        const last = rawAnchorRows.length > 0 ? rawAnchorRows[rawAnchorRows.length - 1] : null;
        if (last && pNum - last.p <= 1 && last.sec === curSec && !last.revogado) {
          const extraNcm = cells
            .filter((c) => c.x >= 245 && c.x < 342 && /^[\*\d]/.test(c.s) && !/^NCM/i.test(c.s))
            .map((c) => c.s)
            .join('')
            .replace(/^\*+/, '');
          if (extraNcm) last.ncmRawTokens.push(extraNcm);

          if (!last.mva) {
            const extraMva = cells.find((c) => c.x >= 445 && /^\d+(?:[.,]\d+)?$/.test(c.s));
            if (extraMva) last.mva = extraMva.s;
          }

          if (extraDesc) {
            const extraNoSpace = extraDesc.replace(/\s+/g, '');
            const iniciaCitacao = /^\((?:Protocolos?|Conv[êe]nios?|Ajuste)/i.test(extraNoSpace);
            const gapVertical =
              lastDescPage === pNum && lastDescY !== null && lastDescY - lineY >= 18;

            if (last.readyForNextDesc) {
              if (!iniciaCitacao && pendingDescAbove.length < 12) {
                pendingDescAbove.push(extraDesc);
              }
            } else if (iniciaCitacao && !last.inCitationBlock) {
              last.inCitationBlock = true;
              last.citationClosed = /\)\s*$/.test(extraDesc);
            } else if (last.inCitationBlock) {
              const continuaCitacao =
                !last.citationClosed ||
                iniciaCitacao ||
                (/^\(/.test(extraDesc) && /(?:ICMS|Protocolo|Conv[êe]|Ajuste|\d{2,4}\/\d{4})/i.test(extraNoSpace)) ||
                (/^\(/.test(extraDesc) && !gapVertical);
              if (continuaCitacao) {
                last.citationClosed = /\)\s*$/.test(extraDesc);
              } else if (last.citationClosed && (!/^\(/.test(extraDesc) || gapVertical)) {
                last.readyForNextDesc = true;
                if (pendingDescAbove.length < 12) pendingDescAbove.push(extraDesc);
              }
            } else if (last.descTokens.length < 12) {
              last.descTokens.push(extraDesc);
            }

            lastDescY = lineY;
            lastDescPage = pNum;
          }
        } else if (extraDesc && !/^\((?:Protocolo|Protocolos|Conv[êe]nio|Conv[êe]nios|Ajuste)\b/i.test(extraDesc)) {
          if (pendingDescAbove.length < 12) pendingDescAbove.push(extraDesc);
          lastDescY = lineY;
          lastDescPage = pNum;
        }
      }
    }
  }

  const normalizados = [];
  const descartadosSecaoRevogada = [];
  const vistosNcmCest = new Map();

  for (const row of rawAnchorRows) {
    if (row.revogado) {
      descartadosSecaoRevogada.push({
        cest: row.cest,
        secao: row.sec,
        motivo: 'Item revogado na própria Resolução SEFA nº 571/2019',
      });
      continue;
    }

    const decretoSecao = SECOES_MVA_REVOGADAS_PR[row.sec];
    const mvaNum = normalizarNumeroPct(row.mva);
    const ncmJoined = row.ncmRawTokens.join(' ');
    const ncmMatches = ncmJoined.match(/\d[\d.]{2,9}\d/g) || [];
    const descLimpa = normalizarKerningDescricao(
      row.descTokens
        .join(' ')
        .replace(/\((?:Protocolo|Protocolos|Conv[êe]nio|Conv[êe]nios)[^)]*\)/gi, '')
    ).slice(0, 180);

    for (const ncmTok of ncmMatches) {
      const dig = limparDigitos(ncmTok);
      // Descartar typos notórios de CEST impresso na coluna NCM (ex.: 21.063.00 -> 7 dígitos com ponto 2+3+2)
      if (/^\d{2}\.\d{3}\.\d{2}$/.test(ncmTok)) continue;
      if (dig.length < 4 || dig.length > 8) continue;

      const prefixoNcm = dig.length === 8 ? dig.slice(0, 4) : dig;
      const ncm8 = dig.length === 8 ? dig : dig.padEnd(8, '0');
      const cest7 = limparDigitos(row.cest);

      if (decretoSecao) {
        descartadosSecaoRevogada.push({
          ncm: ncm8,
          cest: cest7,
          secao: row.sec,
          decreto: decretoSecao,
        });
        continue;
      }

      if (!Number.isFinite(mvaNum) || mvaNum < 0) continue;

      const item = {
        ncm: ncm8,
        prefixoNcm,
        cest: cest7,
        mvaOriginalPct: Number(mvaNum.toFixed(2)),
        segmento: row.secTitle || TITULO_SECAO_MVA[row.sec] || `Seção ${row.sec}`,
        ...(descLimpa ? { descricao: descLimpa } : {}),
        vigenciaInicio: '2019-07-04',
        vigenciaFim: null,
        atoLegal: ATO_MVA_571,
        fonteOficial: fonteOficial,
      };

      const chaveUnica = `${item.ncm}|${item.cest}`;
      vistosNcmCest.set(chaveUnica, item);
    }
  }

  for (const it of vistosNcmCest.values()) {
    normalizados.push(it);
  }

  return {
    itens: normalizados,
    descartadosSecaoRevogada,
  };
}

async function lerPaginasPosicionaisPdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    verbosity: 0,
  }).promise;

  const paginas = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    paginas.push(
      tc.items
        .filter((i) => i.str && i.str.trim())
        .map((i) => ({
          s: i.str.trim(),
          x: i.transform[4],
          y: i.transform[5],
          w: Number(i.width || 0),
        }))
    );
  }
  await doc.destroy?.();
  return paginas;
}

async function carregarRegistrosBrutos(arquivoPath, tipoTabela) {
  const ext = path.extname(arquivoPath).toLowerCase();
  const buf = await readFile(arquivoPath);

  if (ext === '.json') {
    const parsed = JSON.parse(buf.toString('utf8'));
    if (Array.isArray(parsed)) return { itens: parsed, origemPdf: false, descartadosPdf: [] };
    if (parsed && Array.isArray(parsed.itens)) {
      return { itens: parsed.itens, origemPdf: false, descartadosPdf: [] };
    }
    throw new SefaPrSyncError('JSON_INVALIDO', `JSON em ${arquivoPath} deve ser array ou { itens }.`);
  }
  if (ext === '.csv' || ext === '.tsv' || ext === '.txt') {
    return { itens: rowsParaObjetos(parseCsvRows(buf.toString('utf8'))), origemPdf: false, descartadosPdf: [] };
  }
  if (ext === '.xlsx') {
    return { itens: rowsParaObjetos(parseXlsxRows(buf)), origemPdf: false, descartadosPdf: [] };
  }
  if (ext === '.pdf') {
    const paginas = await lerPaginasPosicionaisPdf(buf);
    if (tipoTabela === 'cbenef') {
      return {
        itens: extrairCbenefDePaginasPosicionais(paginas, FONTE_CBENEF_V27),
        origemPdf: true,
        descartadosPdf: [],
      };
    }
    const extraidoMva = extrairMvaDePaginasPosicionais(paginas, FONTE_MVA_571);
    return {
      itens: extraidoMva.itens,
      origemPdf: true,
      descartadosPdf: extraidoMva.descartadosSecaoRevogada,
    };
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

  const descricao = String(raw.descricao || '').trim();
  const atoLegal = String(raw.atoLegal ?? raw.ato_legal ?? '').trim();
  const fonteOficial = String(raw.fonteOficial ?? raw.fonte_oficial ?? nomeFontePadrao ?? '').trim();
  const informacaoDeclaratoria = String(
    raw.informacaoDeclaratoria ?? raw.informacao_declaratoria ?? ''
  )
    .replace(/\s+/g, ' ')
    .trim();

  let ajusteEfd;
  if (raw.ajusteEfd && typeof raw.ajusteEfd === 'object') {
    const reg = String(raw.ajusteEfd.registro || 'E115').trim().toUpperCase();
    const instrucao = String(raw.ajusteEfd.instrucao || '').replace(/\s+/g, ' ').trim();
    if (instrucao) {
      ajusteEfd = { registro: reg || 'E115', instrucao };
    }
  }

  const descricaoLegislacao = String(
    raw.descricaoLegislacao ?? raw.descricao_legislacao ?? ''
  )
    .replace(/\s+/g, ' ')
    .trim();

  let faixasVigencia;
  if (Array.isArray(raw.faixasVigencia) && raw.faixasVigencia.length >= 2) {
    const faixasNorm = raw.faixasVigencia
      .map((f) => {
        const ini = normalizarDataIso(f?.vigenciaInicio, false);
        const fim = normalizarDataIso(f?.vigenciaFim ?? null, true);
        if (!ini) return null;
        if (fim && fim < ini) {
          throw new SefaPrSyncError(
            'VIGENCIA_INCONSISTENTE',
            `cBenef ${codigo} faixaVigencia inconsistente: vigenciaFim (${fim}) anterior a vigenciaInicio (${ini}).`
          );
        }
        const descFaixa = String(f?.descricao || '').replace(/\s+/g, ' ').trim();
        return {
          vigenciaInicio: ini,
          vigenciaFim: fim,
          ...(descFaixa ? { descricao: descFaixa } : {}),
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.vigenciaInicio.localeCompare(b.vigenciaInicio));
    if (faixasNorm.length >= 2) {
      faixasVigencia = faixasNorm;
    }
  }

  return {
    codigo,
    ...(descricao ? { descricao } : {}),
    cstPermitidos,
    tipoBeneficio,
    norma,
    vigenciaInicio,
    vigenciaFim,
    ...(ncmsOuCriterios ? { ncmsOuCriterios } : {}),
    ...(atoLegal ? { atoLegal } : {}),
    ...(fonteOficial ? { fonteOficial } : {}),
    ...(informacaoDeclaratoria ? { informacaoDeclaratoria } : {}),
    ...(ajusteEfd ? { ajusteEfd } : {}),
    ...(descricaoLegislacao ? { descricaoLegislacao } : {}),
    ...(faixasVigencia ? { faixasVigencia } : {}),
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

  const descricao = String(raw.descricao || '').trim();
  const atoLegal = String(raw.atoLegal ?? raw.ato_legal ?? '').trim();
  const fonteOficial = String(raw.fonteOficial ?? raw.fonte_oficial ?? nomeFontePadrao ?? '').trim();

  return {
    ncm,
    prefixoNcm: prefixoRaw,
    cest,
    mvaOriginalPct,
    segmento,
    ...(descricao ? { descricao } : {}),
    vigenciaInicio,
    vigenciaFim,
    ...(atoLegal ? { atoLegal } : {}),
    ...(fonteOficial ? { fonteOficial } : {}),
  };
}

function detectarConflitoExclusaoSt(item, exclusoesSt, combustiveis) {
  const ncm = limparDigitos(item.ncm);
  const cest = limparDigitos(item.cest);

  // Checa se NCM é combustível monofásico ad rem (não sujeito a MVA-ST)
  for (const per of combustiveis || []) {
    for (const comb of Object.values(per?.aliquotas || {})) {
      if (comb?.prefixos_ncm?.some((pref) => ncm.startsWith(pref))) {
        if (!item.vigenciaFim || item.vigenciaFim >= per.vigencia_inicio) {
          return {
            ncm: item.ncm,
            cest: item.cest,
            decreto: per.dispositivo_legal || 'LC 192/2022 (Monofásico Ad Rem)',
            vigenciaExclusaoInicio: per.vigencia_inicio,
            vigenciaFimInformada: item.vigenciaFim,
          };
        }
      }
    }
  }

  for (const excl of exclusoesSt || []) {
    const ehCestExcluido =
      cest.length > 0 &&
      Array.isArray(excl.excluir_cests) &&
      excl.excluir_cests.some((exc) => {
        const excLimpo = limparDigitos(exc);
        return excLimpo.length > 0 && excLimpo === cest;
      });
    const ehNcmExcluido =
      ncm.length > 0 &&
      Array.isArray(excl.excluir_ncms) &&
      excl.excluir_ncms.some((exc) => {
        const excLimpo = limparDigitos(exc);
        return excLimpo.length > 0 && (ncm === excLimpo || ncm.startsWith(excLimpo));
      });
    if (ehCestExcluido || ehNcmExcluido) {
      continue;
    }

    const matchCest =
      cest.length >= 2 &&
      Array.isArray(excl.segmentos_cest) &&
      excl.segmentos_cest.some((seg) => cest.startsWith(seg));
    const matchNcm =
      Array.isArray(excl.prefixos_ncm) &&
      excl.prefixos_ncm.some((pref) => ncm.startsWith(pref));

    if (!matchCest && !matchNcm) continue;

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

  // Decreto PR nº 6.048/2024: Seção XXIV (Produtos Farmacêuticos) mantém vigentes apenas posições 1 a 12; posições 13 a 28 excluídas em 01/08/2024.
  if (/^130(?:1[3-9]|2[0-8])\d{2}$/.test(cest)) {
    if (!item.vigenciaFim || item.vigenciaFim >= '2024-08-01') {
      return {
        ncm: item.ncm,
        cest: item.cest,
        decreto: 'Decreto Estadual nº 6.048/2024 (Seção XXIV, posições 13 a 28)',
        vigenciaExclusaoInicio: '2024-08-01',
        vigenciaFimInformada: item.vigenciaFim,
      };
    }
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
  return it.vigenciaFim === null
    ? `${it.ncm}|${it.cest}|ATIVO`
    : `${it.ncm}|${it.cest}|${it.vigenciaInicio || '2017-10-01'}`;
}

function mesclarCbenef(atualItem, novoItem, ehPdf) {
  if (!atualItem) return novoItem;
  if (!ehPdf) return novoItem;
  // Em carga oficial PDF da Tabela 5.2, preservar seletores do motor (ncmsOuCriterios e tipoBeneficio específico dos seeds)
  // mantendo ordem canônica fixa das chaves para garantir idempotência de JSON.stringify.
  const ncmsOuCriterios = atualItem.ncmsOuCriterios || novoItem.ncmsOuCriterios;
  const informacaoDeclaratoria = novoItem.informacaoDeclaratoria || atualItem.informacaoDeclaratoria;
  const ajusteEfd = novoItem.ajusteEfd || atualItem.ajusteEfd;
  const descricaoLegislacao = novoItem.descricaoLegislacao || atualItem.descricaoLegislacao;
  const faixasVigencia = novoItem.faixasVigencia || atualItem.faixasVigencia;
  return {
    codigo: novoItem.codigo,
    ...(novoItem.descricao ? { descricao: novoItem.descricao } : {}),
    cstPermitidos: novoItem.cstPermitidos,
    tipoBeneficio: atualItem.tipoBeneficio || novoItem.tipoBeneficio,
    norma: atualItem.ncmsOuCriterios ? atualItem.norma : novoItem.norma,
    vigenciaInicio: novoItem.vigenciaInicio,
    vigenciaFim: novoItem.vigenciaFim,
    ...(ncmsOuCriterios ? { ncmsOuCriterios } : {}),
    ...(novoItem.atoLegal ? { atoLegal: novoItem.atoLegal } : {}),
    ...(novoItem.fonteOficial ? { fonteOficial: novoItem.fonteOficial } : {}),
    ...(informacaoDeclaratoria ? { informacaoDeclaratoria } : {}),
    ...(ajusteEfd ? { ajusteEfd } : {}),
    ...(descricaoLegislacao ? { descricaoLegislacao } : {}),
    ...(Array.isArray(faixasVigencia) && faixasVigencia.length >= 2 ? { faixasVigencia } : {}),
  };
}

function mergeListas(atuais, recebidos, chaveFn, modo, codRegressao, nomeTabela, mesclarFn = (_a, n) => n) {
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
    const resolvido = mesclarFn(prev, novo);
    if (!prev) {
      inclusoes.push(k);
      mapaFinal.set(k, resolvido);
    } else if (JSON.stringify(prev) !== JSON.stringify(resolvido)) {
      atualizacoes.push(k);
      mapaFinal.set(k, resolvido);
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
    alterado:
      inclusoes.length > 0 ||
      atualizacoes.length > 0 ||
      (modo === 'replace' && itensFinais.length !== atuais.length),
  };
}

function garantirFonteSemQuarentena(arquivoPath, papel) {
  if (!arquivoPath) return;
  const base = path.basename(arquivoPath);
  if (FONTES_QUARENTENA_RE.test(base)) {
    throw new SefaPrSyncError(
      'FONTE_QUARENTENA',
      `Fonte em quarentena recusada para ${papel}: "${base}" (documento histórico revogado/defasado não deve ser ingerido).`
    );
  }
}

async function descobrirFontesLocais(rawDir) {
  if (!existsSync(rawDir)) {
    return { cbenef: null, cbenefCompleta: null, cbenefIsencao: null, mva: null };
  }
  const arquivos = (await readdir(rawDir)).filter(
    (f) => /\.(csv|tsv|txt|json|xlsx|pdf)$/i.test(f) && !FONTES_QUARENTENA_RE.test(f)
  );
  const cbenef =
    arquivos.find((f) => /cbenef.*v27/i.test(f)) ||
    arquivos.find((f) => /cbenef/i.test(f) && !/completa|isencao/i.test(f)) ||
    arquivos.find((f) => /5\.?2/i.test(f) && !/completa|isencao/i.test(f));
  const cbenefCompleta = arquivos.find((f) => /tabela[_.\s-]*5[_.\s-]*2[_.\s-]*completa/i.test(f));
  const cbenefIsencao = arquivos.find((f) => /tabela[_.\s-]*5[_.\s-]*2[_.\s-]*isencao/i.test(f));
  const mva =
    arquivos.find((f) => /resolucao.*571.*mva/i.test(f)) ||
    arquivos.find((f) => /mva/i.test(f)) ||
    arquivos.find((f) => /anexo.?ix|571/i.test(f));
  return {
    cbenef: cbenef ? path.join(rawDir, cbenef) : null,
    cbenefCompleta: cbenefCompleta ? path.join(rawDir, cbenefCompleta) : null,
    cbenefIsencao: cbenefIsencao ? path.join(rawDir, cbenefIsencao) : null,
    mva: mva ? path.join(rawDir, mva) : null,
  };
}

async function carregarMapaEnriquecimentoPdf(arquivoPath, tipo) {
  if (!arquivoPath || !existsSync(arquivoPath)) return new Map();
  const ext = path.extname(arquivoPath).toLowerCase();
  if (ext !== '.pdf') {
    throw new SefaPrSyncError(
      'FORMATO_NAO_SUPORTADO',
      `Fonte complementar Tabela 5.2 (${tipo}) exige PDF posicional: ${arquivoPath}`
    );
  }
  const buf = await readFile(arquivoPath);
  const paginas = await lerPaginasPosicionaisPdf(buf);
  return extrairEnriquecimentoTabela52DePaginasPosicionais(paginas, { tipo });
}

function enriquecerItensCbenef(brutosPrimarios, mapaCompleta, mapaIsencao) {
  const temCompleta = mapaCompleta && mapaCompleta.size > 0;
  const temIsencao = mapaIsencao && mapaIsencao.size > 0;
  if (!temCompleta && !temIsencao) return brutosPrimarios;

  const vistos = new Set();
  const enriquecidos = [];

  for (const raw of brutosPrimarios) {
    const cod = String(raw.codigo || raw.cbenef || raw.cod_cbenef || raw.codigo_cbenef || '')
      .trim()
      .toUpperCase();
    vistos.add(cod);
    const comp = mapaCompleta.get(cod);
    const isen = mapaIsencao.get(cod);

    const informacaoDeclaratoria =
      raw.informacaoDeclaratoria || comp?.informacaoDeclaratoria || isen?.informacaoDeclaratoria;
    const ajusteEfd = raw.ajusteEfd || comp?.ajusteEfd || isen?.ajusteEfd;
    const descricaoLegislacao = raw.descricaoLegislacao || isen?.descricaoLegislacao;
    const faixasVigencia =
      Array.isArray(raw.faixasVigencia) && raw.faixasVigencia.length >= 2
        ? raw.faixasVigencia
        : Array.isArray(comp?.faixasVigencia) && comp.faixasVigencia.length >= 2
        ? comp.faixasVigencia
        : Array.isArray(isen?.faixasVigencia) && isen.faixasVigencia.length >= 2
        ? isen.faixasVigencia
        : undefined;

    enriquecidos.push({
      ...raw,
      ...(informacaoDeclaratoria ? { informacaoDeclaratoria } : {}),
      ...(ajusteEfd ? { ajusteEfd } : {}),
      ...(descricaoLegislacao ? { descricaoLegislacao } : {}),
      ...(faixasVigencia ? { faixasVigencia } : {}),
    });
  }

  if (temCompleta) {
    for (const [cod, comp] of mapaCompleta.entries()) {
      if (vistos.has(cod)) continue;
      vistos.add(cod);
      const isen = mapaIsencao.get(cod);
      const desc = comp.descricao || isen?.descricao || `Código de benefício ${cod} (Tabela 5.2 SEFA/PR)`;
      enriquecidos.push({
        codigo: cod,
        descricao: desc,
        cstPermitidos: derivarCstsPadraoPorPrefixoPr(cod),
        tipoBeneficio: derivarTipoBeneficioPr(cod, desc),
        norma: desc,
        vigenciaInicio: comp.vigenciaInicio,
        vigenciaFim: comp.vigenciaFim,
        atoLegal: extrairAtoLegalDeDescricao(desc),
        fonteOficial: FONTE_CBENEF_COMPLETA,
        ...(comp.informacaoDeclaratoria ? { informacaoDeclaratoria: comp.informacaoDeclaratoria } : {}),
        ...(comp.ajusteEfd ? { ajusteEfd: comp.ajusteEfd } : {}),
        ...(isen?.descricaoLegislacao ? { descricaoLegislacao: isen.descricaoLegislacao } : {}),
        ...(Array.isArray(comp.faixasVigencia) && comp.faixasVigencia.length >= 2
          ? { faixasVigencia: comp.faixasVigencia }
          : {}),
      });
    }
  }

  return enriquecidos;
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
  let sourceCbenefCompleta = options.sourceCbenefCompleta
    ? path.resolve(root, options.sourceCbenefCompleta)
    : null;
  let sourceCbenefIsencao = options.sourceCbenefIsencao
    ? path.resolve(root, options.sourceCbenefIsencao)
    : null;
  let sourceMva = options.sourceMva ? path.resolve(root, options.sourceMva) : null;

  if (!sourceCbenef && !sourceMva && options.autoDiscover !== false) {
    const descobertas = await descobrirFontesLocais(path.resolve(root, options.rawDir || DEFAULT_RAW_DIR));
    sourceCbenef = descobertas.cbenef;
    sourceCbenefCompleta = sourceCbenefCompleta || descobertas.cbenefCompleta;
    sourceCbenefIsencao = sourceCbenefIsencao || descobertas.cbenefIsencao;
    sourceMva = descobertas.mva;
  }

  garantirFonteSemQuarentena(sourceCbenef, 'cbenef');
  garantirFonteSemQuarentena(sourceCbenefCompleta, 'cbenefCompleta');
  garantirFonteSemQuarentena(sourceCbenefIsencao, 'cbenefIsencao');
  garantirFonteSemQuarentena(sourceMva, 'mvaSt');

  const cbenefAtual = JSON.parse(await readFile(cbenefTarget, 'utf8'));
  const mvaAtual = JSON.parse(await readFile(mvaTarget, 'utf8'));
  const matriz = JSON.parse(await readFile(matrizPath, 'utf8'));
  const exclusoesSt = Array.isArray(matriz?.exclusoes_st_pr) ? matriz.exclusoes_st_pr : [];
  const combustiveis = Array.isArray(matriz?.combustiveis_monofasicos_ad_rem)
    ? matriz.combustiveis_monofasicos_ad_rem
    : [];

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
    const { itens: brutosBase, origemPdf } = await carregarRegistrosBrutos(sourceCbenef, 'cbenef');
    if (sourceCbenefCompleta && !existsSync(sourceCbenefCompleta)) {
      throw new SefaPrSyncError(
        'FONTE_AUSENTE',
        `Arquivo fonte cBenef Completa não encontrado: ${sourceCbenefCompleta}`
      );
    }
    if (sourceCbenefIsencao && !existsSync(sourceCbenefIsencao)) {
      throw new SefaPrSyncError(
        'FONTE_AUSENTE',
        `Arquivo fonte cBenef Isenção não encontrado: ${sourceCbenefIsencao}`
      );
    }

    const mapaCompleta = sourceCbenefCompleta
      ? await carregarMapaEnriquecimentoPdf(sourceCbenefCompleta, 'completa')
      : new Map();
    const mapaIsencao = sourceCbenefIsencao
      ? await carregarMapaEnriquecimentoPdf(sourceCbenefIsencao, 'isencao')
      : new Map();
    const brutos = enriquecerItensCbenef(brutosBase, mapaCompleta, mapaIsencao);

    const cstsBloqueados = new Set((cbenefAtual.cstsBloqueadosCbenef || ['00', '10', '60', '61']).map(normalizarCst));
    const vistos = new Set();
    const normalizados = [];

    for (const raw of brutos) {
      const item = canonicalizarCbenefItem(raw, origemPdf ? FONTE_CBENEF_V27 : path.basename(sourceCbenef));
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
      'cbenef-pr.json',
      (atualIt, novoIt) => mesclarCbenef(atualIt, novoIt, origemPdf)
    );

    relatorio.cbenef = {
      executado: true,
      fonte: sourceCbenef,
      ...(sourceCbenefCompleta || sourceCbenefIsencao
        ? {
            fontesComplementares: [sourceCbenefCompleta, sourceCbenefIsencao].filter(Boolean),
            comAjusteEfd: merged.itensFinais.filter((x) => Boolean(x.ajusteEfd)).length,
            comDescricaoLegislacao: merged.itensFinais.filter((x) => Boolean(x.descricaoLegislacao)).length,
            comMultiplasFaixas: merged.itensFinais.filter((x) => Array.isArray(x.faixasVigencia) && x.faixasVigencia.length >= 2).length,
          }
        : {}),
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
      ...(origemPdf ? { versao: '2026.07-V27' } : {}),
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
    const { itens: brutos, origemPdf, descartadosPdf } = await carregarRegistrosBrutos(sourceMva, 'mva');
    const vistos = new Set();
    const normalizados = [];
    const conflitos = [...(descartadosPdf || [])];

    for (const raw of brutos) {
      const item = canonicalizarMvaItem(raw, origemPdf ? FONTE_MVA_571 : path.basename(sourceMva));
      const k = chaveMva(item);
      if (vistos.has(k)) {
        throw new SefaPrSyncError('MVA_DUPLICADO', `Registro MVA-ST duplicado na fonte: ${k}`);
      }
      vistos.add(k);

      const conflito = detectarConflitoExclusaoSt(item, exclusoesSt, combustiveis);
      if (conflito) {
        conflitos.push(conflito);
      } else {
        normalizados.push(item);
      }
    }

    // Em fontes tabulares diretas (CSV/XLSX/JSON), conflito ST com item ativo aborta estritamente com exit 1.
    // No PDF consolidado da Resolução SEFA 571/2019, itens de seções revogadas/excluídas são filtrados e auditados em descartadosConflitoSt.
    if (!origemPdf && conflitos.length > 0) {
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
      descartadosConflitoSt: conflitos,
      alterado: merged.alterado,
    };
    relatorio.cobertura.depois.totalMvaSt = merged.itensFinais.length;
    relatorio.cobertura.depois.segmentos = Array.from(
      new Set(merged.itensFinais.map((x) => x.segmento).filter(Boolean))
    ).sort();

    proximoMvaObj = {
      ...mvaAtual,
      ...(origemPdf ? { versao: '2026.2-SEFA571' } : {}),
      itens: merged.itensFinais,
    };
  }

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
    else if (arg.startsWith('--source-cbenef-completa=')) {
      opts.sourceCbenefCompleta = arg.slice('--source-cbenef-completa='.length);
    } else if (arg.startsWith('--source-cbenef-isencao=')) {
      opts.sourceCbenefIsencao = arg.slice('--source-cbenef-isencao='.length);
    } else if (arg.startsWith('--source-mva=')) opts.sourceMva = arg.slice('--source-mva='.length);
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
        `  MVA-ST: executado=${rel.mvaSt.executado} | antes=${rel.mvaSt.antes} -> depois=${rel.mvaSt.depois} (+${rel.mvaSt.inclusoes.length} ~${rel.mvaSt.atualizacoes.length} | descartadosConflitoSt=${rel.mvaSt.descartadosConflitoSt.length})`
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
