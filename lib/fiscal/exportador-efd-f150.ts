/**
 * Adaptador SPED EFD-Contribuições Modo A — Estoque de Abertura CBS (v2.0)
 *
 * Gera o arquivo TXT `integracao_f150_f159.txt` (Registros F010, F150, F159 e
 * deltas complementares 0500, 1010, 1020) em formato ISO-8859-1 / CRLF,
 * seguindo integralmente a NT EFD-Contribuições 013/2026, LC nº 214/2025 art. 381,
 * Decreto nº 12.955/2026 e Decreto nº 13.194/2026.
 *
 * REGRA ARQUITETURAL (DEP-1): 100% isomórfico, ZERO imports `node:*`.
 * REGRA SPED: Registro 1980 é gerado exclusivamente pelo PGE e NUNCA é gravado
 * no TXT — é retornado apenas no espelho de conferência (`espelho1980`).
 */

import { DecimalHalfUp } from '../math/decimal-fiscal';
import {
  normalizarCnpjAlfanumerico,
  normalizarNumeroProcessoCnj,
  type LoteEstoqueCbsCompleto,
} from '../types/credito-estoque';
import {
  getDescEstPorCodigo,
  getNormasEstoqueCbs,
  isDescEstAdRem,
} from './estoque-cbs-normas';

export interface ProcessoF159Exportacao {
  num_proc: string;
  ind_proc: '1' | '3' | '9' | string;
  transito_em_julgado: boolean;
  ind_nat_acao?: string | null;
  desc_dec_jud?: string | null;
  dt_sent_adm?: string | null;
  dt_transito_em_julgado?: string | null;
  id_sec_jud?: string | null;
  id_vara?: string | null;
}

export interface AgrupamentoF150Exportacao {
  id?: string;
  estabelecimento_id: string;
  cnpj_estabelecimento?: string;
  chave_agrupamento?: string;
  nat_bc_cred?: string;
  desc_est: string;
  modalidade_aliquota?: 'AD_VALOREM' | 'AD_REM' | string;
  unidade_medida_grupo?: string;
  cod_cta?: string | null;
  cst_pis: string;
  aliq_pis: string | number;
  cst_cofins: string;
  aliq_cofins: string | number;
  vl_tot_est: string | number;
  est_imp: string | number;
  vl_bc_est: string | number;
  vl_bc_men_est: string | number;
  vl_cred_pis: string | number;
  vl_cred_cofins: string | number;
  credito_legal_apurado?: string | number;
  credito_escriturado?: string | number;
  diferenca_arredondamento?: string | number;
  processos_f159?: ProcessoF159Exportacao[];
  processos_f159_json?: unknown[];
}

export interface EntradaExportadorSpedF150 {
  lote: {
    cnpj_matriz: string;
    pa_competencia: string;
    tipo_escrit: '0' | '1' | string;
    num_rec_anterior?: string | null;
    ja_transmitiu_f150?: boolean;
    regime_cbs_2027?: string;
    dt_inventario?: string;
    dataBaseInventario?: string;
  };
  estabelecimentos: Array<{
    id?: string;
    cnpj_estabelecimento: string;
  }>;
  agrupamentosF150: AgrupamentoF150Exportacao[];
  processos?: ProcessoF159Exportacao[];
}

export interface EspelhoRegistro1980 {
  natBcCred: '18';
  vlPis: string;
  vlCofins: string;
  vlCredCbs: string;
  vlCredCbsEstoque: string;
  linhaEspelho: string;
  avisoPge: string;
}

export interface AlertaSpedF150 {
  codigo: string;
  mensagem: string;
  referencia?: string;
}

export interface ResultadoExportacaoSpedF150 {
  ok: boolean;
  errosValidacao: string[];
  alertas: AlertaSpedF150[];
  txtConteudo: string;
  bytesLatin1: Uint8Array;
  espelho1980: EspelhoRegistro1980;
  resumoLinhas: {
    totalF010: number;
    totalF150: number;
    totalF159: number;
    total0500: number;
    total1010: number;
    total1020: number;
    totalLinhas: number;
  };
  deltas: {
    registros0500: string[];
    registros1010: string[];
    registros1020: string[];
  };
  processosOmitidosSemTransito: string[];
}

const ZERO = new DecimalHalfUp(0);
const DOZE = new DecimalHalfUp(12);
const CEM = new DecimalHalfUp(100);
const TOLERANCIA_ARRED = new DecimalHalfUp('0.02');

function tentarConverterDec(
  val: string | number | null | undefined,
  fallback = '0'
): { valor: InstanceType<typeof DecimalHalfUp>; valido: boolean } {
  if (val === null || val === undefined || val === '') {
    return { valor: new DecimalHalfUp(fallback), valido: true };
  }
  const bruto = String(val).trim();
  const str = bruto.includes(',') && bruto.includes('.')
    ? (bruto.lastIndexOf(',') > bruto.lastIndexOf('.')
        ? bruto.replace(/\./g, '').replace(',', '.')
        : bruto.replace(/,/g, ''))
    : bruto.replace(',', '.');
  try {
    const d = new DecimalHalfUp(str);
    if (!d.isFinite()) return { valor: new DecimalHalfUp(fallback), valido: false };
    return { valor: d, valido: true };
  } catch {
    return { valor: new DecimalHalfUp(fallback), valido: false };
  }
}

function toDec(val: string | number | null | undefined, fallback = '0'): InstanceType<typeof DecimalHalfUp> {
  return tentarConverterDec(val, fallback).valor;
}

function round2(d: InstanceType<typeof DecimalHalfUp>): InstanceType<typeof DecimalHalfUp> {
  return d.toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP);
}

/**
 * Sanitiza campo textual SPED removendo pipes `|`, quebras de linha, BOM e caracteres de controle.
 */
export function sanitizarCampoSpedF150(valor: unknown, maxLen?: number): string {
  const bruto = String(valor ?? '')
    .replace(/\uFEFF/g, '')
    .replace(/[|\r\n\t\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (maxLen && maxLen > 0 && bruto.length > maxLen) {
    return bruto.slice(0, maxLen).trim();
  }
  return bruto;
}

/**
 * Formata valor decimal para padrão físico SPED EFD-Contribuições:
 * vírgula como separador decimal e zero separador de milhar.
 */
export function formatarDecimalSpedF150(
  valor: string | number | InstanceType<typeof DecimalHalfUp>,
  casas: 2 | 4
): string {
  const dec = valor instanceof DecimalHalfUp ? valor : toDec(valor);
  const arred = dec.toDecimalPlaces(casas, DecimalHalfUp.ROUND_HALF_UP);
  return arred.toFixed(casas).replace('.', ',');
}

/**
 * Codifica texto em ISO-8859-1 (Latin-1) de forma determinística e isomórfica (DEP-1),
 * substituindo caracteres fora da faixa 0x00..0xFF antes da serialização em bytes.
 */
export function codificarLatin1Seguro(texto: string): Uint8Array {
  const substituicoes: Record<string, string> = {
    '—': '-',
    '–': '-',
    '―': '-',
    '“': '"',
    '”': '"',
    '‘': "'",
    '’': "'",
    '•': '*',
    '…': '...',
    '€': 'EUR',
    '™': 'TM',
    '≥': '>=',
    '≤': '<=',
    '≠': '!=',
    '×': 'x',
  };

  let normalizado = '';
  for (const ch of texto) {
    if (substituicoes[ch]) {
      normalizado += substituicoes[ch];
    } else {
      const cp = ch.codePointAt(0) ?? 63;
      if (cp <= 0xff) {
        normalizado += ch;
      } else {
        normalizado += '?';
      }
    }
  }

  const bytes = new Uint8Array(normalizado.length);
  for (let i = 0; i < normalizado.length; i++) {
    const code = normalizado.charCodeAt(i);
    bytes[i] = code <= 0xff ? code : 0x3f;
  }
  return bytes;
}

export interface OpcoesExportacaoSpedF150 {
  permitirSnapshotHistorico?: boolean;
}

function tentarNormalizarProcesso(bruto: unknown): { numProc: string; erro?: string } {
  const s = String(bruto ?? '').trim();
  if (!s) return { numProc: '', erro: 'NUM_PROC vazio no processo referenciado.' };
  const limpo = sanitizarCampoSpedF150(s).replace(/[.\-/\s]/g, '').toUpperCase();
  if (!/^[A-Z0-9]+$/.test(limpo)) {
    return { numProc: limpo.slice(0, 20), erro: `NUM_PROC '${s}' contém caracteres inválidos para SPED F159.` };
  }
  if (limpo.length > 20) {
    return { numProc: limpo, erro: `NUM_PROC '${limpo}' excede 20 caracteres suportados pelo F159/SPED.` };
  }
  try {
    return { numProc: normalizarNumeroProcessoCnj(limpo) };
  } catch (err) {
    return { numProc: limpo, erro: err instanceof Error ? err.message : 'NUM_PROC inválido.' };
  }
}

function extrairProcessosAgrupamento(
  agr: AgrupamentoF150Exportacao,
  erros: string[],
  refLabel: string
): ProcessoF159Exportacao[] {
  const listaBruta = Array.isArray(agr.processos_f159)
    ? agr.processos_f159
    : Array.isArray(agr.processos_f159_json)
      ? agr.processos_f159_json
      : [];

  const out: ProcessoF159Exportacao[] = [];
  for (const item of listaBruta) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const norm = tentarNormalizarProcesso(rec.num_proc);
    if (norm.erro) {
      erros.push(`${refLabel}: ${norm.erro}`);
      continue;
    }
    const indProc = String(rec.ind_proc ?? '').trim();
    if (!norm.numProc || !indProc) continue;
    out.push({
      num_proc: norm.numProc,
      ind_proc: indProc,
      transito_em_julgado: Boolean(rec.transito_em_julgado),
      ind_nat_acao: rec.ind_nat_acao != null ? String(rec.ind_nat_acao) : null,
      desc_dec_jud: rec.desc_dec_jud != null ? String(rec.desc_dec_jud) : null,
      dt_sent_adm: rec.dt_sent_adm != null ? String(rec.dt_sent_adm) : null,
      dt_transito_em_julgado: rec.dt_transito_em_julgado != null ? String(rec.dt_transito_em_julgado) : null,
      id_sec_jud: rec.id_sec_jud != null ? String(rec.id_sec_jud) : null,
      id_vara: rec.id_vara != null ? String(rec.id_vara) : null,
    });
  }
  return out;
}

function formatarDataSpedDDMMAAAA(dataIso: string | null | undefined, fallback = '31122026'): string {
  const s = String(dataIso ?? '').trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return fallback;
  return `${m[3]}${m[2]}${m[1]}`;
}

/**
 * Converte o agregado completo do banco (`LoteEstoqueCbsCompleto`) no payload de entrada
 * esperado por `gerarIntegracaoSpedF150`.
 */
export function adaptarLoteCompletoParaSped(completo: LoteEstoqueCbsCompleto): EntradaExportadorSpedF150 {
  return {
    lote: {
      cnpj_matriz: completo.lote.cnpj_matriz,
      pa_competencia: completo.lote.pa_competencia,
      tipo_escrit: completo.lote.tipo_escrit,
      num_rec_anterior: completo.lote.num_rec_anterior,
      ja_transmitiu_f150: completo.lote.ja_transmitiu_f150,
      regime_cbs_2027: completo.lote.regime_cbs_2027,
      dt_inventario: completo.lote.dt_inventario,
    },
    estabelecimentos: completo.estabelecimentos.map((e) => ({
      id: e.id != null ? String(e.id) : undefined,
      cnpj_estabelecimento: String(e.cnpj_estabelecimento ?? ''),
    })),
    agrupamentosF150: completo.agrupamentosF150.map((a) => ({
      id: a.id != null ? String(a.id) : undefined,
      estabelecimento_id: String(a.estabelecimento_id ?? ''),
      chave_agrupamento: a.chave_agrupamento != null ? String(a.chave_agrupamento) : undefined,
      nat_bc_cred: a.nat_bc_cred != null ? String(a.nat_bc_cred) : '18',
      desc_est: String(a.desc_est ?? ''),
      modalidade_aliquota: a.modalidade_aliquota != null ? String(a.modalidade_aliquota) : undefined,
      unidade_medida_grupo: a.unidade_medida_grupo != null ? String(a.unidade_medida_grupo) : undefined,
      cod_cta: a.cod_cta != null ? String(a.cod_cta) : null,
      cst_pis: String(a.cst_pis ?? ''),
      aliq_pis: String(a.aliq_pis ?? '0'),
      cst_cofins: String(a.cst_cofins ?? ''),
      aliq_cofins: String(a.aliq_cofins ?? '0'),
      vl_tot_est: String(a.vl_tot_est ?? '0'),
      est_imp: String(a.est_imp ?? '0'),
      vl_bc_est: String(a.vl_bc_est ?? '0'),
      vl_bc_men_est: String(a.vl_bc_men_est ?? '0'),
      vl_cred_pis: String(a.vl_cred_pis ?? '0'),
      vl_cred_cofins: String(a.vl_cred_cofins ?? '0'),
      credito_legal_apurado: a.credito_legal_apurado != null ? String(a.credito_legal_apurado) : undefined,
      credito_escriturado: a.credito_escriturado != null ? String(a.credito_escriturado) : undefined,
      diferenca_arredondamento:
        a.diferenca_arredondamento != null ? String(a.diferenca_arredondamento) : undefined,
      processos_f159_json: Array.isArray(a.processos_f159_json) ? a.processos_f159_json : [],
    })),
    processos: completo.processos.map((p) => ({
      num_proc: String(p.num_proc ?? ''),
      ind_proc: String(p.ind_proc ?? ''),
      transito_em_julgado: Boolean(p.transito_em_julgado),
      ind_nat_acao: p.ind_nat_acao != null ? String(p.ind_nat_acao) : null,
      desc_dec_jud: p.desc_dec_jud != null ? String(p.desc_dec_jud) : null,
      dt_sent_adm: p.dt_sent_adm != null ? String(p.dt_sent_adm) : null,
      dt_transito_em_julgado: p.dt_transito_em_julgado != null ? String(p.dt_transito_em_julgado) : null,
      id_sec_jud: p.id_sec_jud != null ? String(p.id_sec_jud) : null,
      id_vara: p.id_vara != null ? String(p.id_vara) : null,
    })),
  };
}

/**
 * Executa a validação fail-fast e gera o arquivo TXT de integração SPED Modo A
 * (Registros F010, F150, F159 e deltas 0500, 1010, 1020) com espelho 1980 separado.
 */
export function gerarIntegracaoSpedF150(
  entrada: EntradaExportadorSpedF150,
  opcoes: OpcoesExportacaoSpedF150 = {}
): ResultadoExportacaoSpedF150 {
  const normas = getNormasEstoqueCbs();
  const cstsPermitidos = new Set(normas.csts_credito_permitidos);
  const erros: string[] = [];
  const alertas: AlertaSpedF150[] = [];
  const processosOmitidosSemTransito: string[] = [];

  if (entrada.lote.regime_cbs_2027 !== undefined) {
    const regimeCbs = sanitizarCampoSpedF150(entrada.lote.regime_cbs_2027, 32).toUpperCase();
    if (regimeCbs !== 'REGULAR' && regimeCbs !== 'SIMPLES_HIBRIDO_REGULAR') {
      erros.push(
        `Regime CBS '${regimeCbs || 'VAZIO'}' vedado para escrituração F150 (LC 214/2025, art. 381): requer REGULAR ou SIMPLES_HIBRIDO_REGULAR.`
      );
    } else if (regimeCbs === 'SIMPLES_HIBRIDO_REGULAR') {
      alertas.push({
        codigo: 'CBS_EST_PEND_05_SIMPLES_HIBRIDO',
        referencia: 'CBS_EST_PEND_05',
        mensagem:
          'Optante pelo Simples Híbrido (ADI RFB nº 10/2026): confirmar orientação operacional da RFB/SPED sobre entrega do Registro F150 (0110 e DESC_EST) na EFD-Contribuições para contribuintes dispensados em 2026.',
      });
    }
  }

  const dataBaseInv = sanitizarCampoSpedF150(
    entrada.lote.dataBaseInventario ?? entrada.lote.dt_inventario ?? '2026-12-31',
    10
  );
  const ehPosStf2027 = dataBaseInv === '2027-02-28';
  const paRegex = ehPosStf2027 ? /^0[3-8]2027$/ : /^0[1-6]2027$/;
  const data0500 = ehPosStf2027 ? '28022027' : '31122026';

  const pa = sanitizarCampoSpedF150(entrada.lote.pa_competencia, 6);
  if (!paRegex.test(pa)) {
    erros.push(
      ehPosStf2027
        ? `Competência PA '${pa}' inválida para o F150 (data-base 2027-02-28): admite exclusivamente 032027 a 082027 (até 31/08/2027).`
        : `Competência PA '${pa}' inválida para o F150: a NT EFD-Contribuições 013/2026 admite exclusivamente 012027 a 062027.`
    );
  }

  const tipoEscrit = sanitizarCampoSpedF150(entrada.lote.tipo_escrit, 1);
  const numRecAnt = sanitizarCampoSpedF150(entrada.lote.num_rec_anterior ?? '', 41);
  if (
    !opcoes.permitirSnapshotHistorico &&
    entrada.lote.ja_transmitiu_f150 &&
    (tipoEscrit !== '1' || numRecAnt.length === 0)
  ) {
    erros.push(
      'Lote já transmitiu F150 anteriormente: exige tipo_escrit="1" (Retificadora) e num_rec_anterior preenchido.'
    );
  }

  const estabMap = new Map<string, string>();
  for (const est of entrada.estabelecimentos) {
    const cnpjNorm = normalizarCnpjAlfanumerico(est.cnpj_estabelecimento);
    if (!/^[A-Z0-9]{14}$/.test(cnpjNorm)) {
      erros.push(`CNPJ de estabelecimento inválido: '${est.cnpj_estabelecimento}'.`);
      continue;
    }
    if (est.id) estabMap.set(est.id, cnpjNorm);
    estabMap.set(cnpjNorm, cnpjNorm);
  }

  const processosCatalogoMap = new Map<string, ProcessoF159Exportacao>();
  for (const pr of entrada.processos ?? []) {
    const norm = tentarNormalizarProcesso(pr.num_proc);
    if (norm.erro) {
      erros.push(`Catálogo de processos: ${norm.erro}`);
      continue;
    }
    const key = `${pr.ind_proc}:${norm.numProc}`;
    processosCatalogoMap.set(key, { ...pr, num_proc: norm.numProc });
  }

  const linhasPorEstab = new Map<
    string,
    Array<{ linhaF150: string; linhasF159: string[] }>
  >();

  const codCtasReferenciados = new Set<string>();
  const processosJudiciais1010 = new Map<string, ProcessoF159Exportacao>();
  const processosAdm1020 = new Map<string, ProcessoF159Exportacao>();

  let totalPisMensal = ZERO;
  let totalCofinsMensal = ZERO;
  let totalCredEscriturado = ZERO;
  let totalF150 = 0;
  let totalF159 = 0;

  for (let idx = 0; idx < entrada.agrupamentosF150.length; idx++) {
    const agr = entrada.agrupamentosF150[idx];
    const refLabel = agr.chave_agrupamento || `agrupamento[${idx}]`;

    const cnpjEstab =
      (agr.cnpj_estabelecimento ? normalizarCnpjAlfanumerico(agr.cnpj_estabelecimento) : '') ||
      estabMap.get(agr.estabelecimento_id) ||
      normalizarCnpjAlfanumerico(entrada.lote.cnpj_matriz);

    if (!/^[A-Z0-9]{14}$/.test(cnpjEstab)) {
      erros.push(`${refLabel}: CNPJ do estabelecimento inválido ('${cnpjEstab}').`);
      continue;
    }

    const descEst = sanitizarCampoSpedF150(agr.desc_est, 10);
    const itemDescEst = getDescEstPorCodigo(descEst);
    if (!itemDescEst) {
      erros.push(`${refLabel}: DESC_EST '${descEst}' não cadastrado em rules/estoque-cbs-regras.json.`);
    }

    const cstPis = sanitizarCampoSpedF150(agr.cst_pis, 2).padStart(2, '0');
    const cstCofins = sanitizarCampoSpedF150(agr.cst_cofins, 2).padStart(2, '0');
    if (!cstsPermitidos.has(cstPis)) {
      erros.push(`${refLabel}: CST_PIS '${cstPis}' não permitido para crédito (esperado 50..56).`);
    }
    if (!cstsPermitidos.has(cstCofins)) {
      erros.push(`${refLabel}: CST_COFINS '${cstCofins}' não permitido para crédito (esperado 50..56).`);
    }

    const pVlTot = tentarConverterDec(agr.vl_tot_est);
    const pEstImp = tentarConverterDec(agr.est_imp);
    const pVlBc = tentarConverterDec(agr.vl_bc_est);
    const pVlBcMen = tentarConverterDec(agr.vl_bc_men_est);
    const pAliqPis = tentarConverterDec(agr.aliq_pis);
    const pAliqCofins = tentarConverterDec(agr.aliq_cofins);
    const pVlCredPis = tentarConverterDec(agr.vl_cred_pis);
    const pVlCredCofins = tentarConverterDec(agr.vl_cred_cofins);
    for (const [nomeCampo, parsedCampo] of [
      ['VL_TOT_EST', pVlTot],
      ['EST_IMP', pEstImp],
      ['VL_BC_EST', pVlBc],
      ['VL_BC_MEN_EST', pVlBcMen],
      ['ALIQ_PIS', pAliqPis],
      ['ALIQ_COFINS', pAliqCofins],
      ['VL_CRED_PIS', pVlCredPis],
      ['VL_CRED_COFINS', pVlCredCofins],
    ] as const) {
      if (!parsedCampo.valido) {
        erros.push(`${refLabel}: Valor numérico inválido no campo ${nomeCampo}.`);
      }
    }
    const vlTot = round2(pVlTot.valor);
    const estImp = round2(pEstImp.valor);
    const vlBc = round2(pVlBc.valor);
    const vlBcMen = round2(pVlBcMen.valor);
    const aliqPis = pAliqPis.valor;
    const aliqCofins = pAliqCofins.valor;
    const vlCredPis = round2(pVlCredPis.valor);
    const vlCredCofins = round2(pVlCredCofins.valor);

    if (vlTot.lte(ZERO)) {
      erros.push(`${refLabel}: VL_TOT_EST deve ser maior que zero (recebido ${vlTot.toFixed(2)}).`);
    }
    if (estImp.lt(ZERO) || estImp.gt(vlTot)) {
      erros.push(
        `${refLabel}: EST_IMP (${estImp.toFixed(2)}) fora do intervalo [0, VL_TOT_EST (${vlTot.toFixed(2)})].`
      );
    }
    if (vlBc.lte(ZERO)) {
      erros.push(`${refLabel}: Nenhuma linha F150 pode ser emitida com VL_BC_EST igual ou inferior a 0,00.`);
    }
    const vlBcEsperado = round2(vlTot.minus(estImp));
    if (!vlBc.eq(vlBcEsperado)) {
      erros.push(
        `${refLabel}: Inconsistência contábil VL_BC_EST (${vlBc.toFixed(2)}) != VL_TOT_EST - EST_IMP (${vlBcEsperado.toFixed(2)}).`
      );
    }
    const vlBcMenEsperado = round2(vlBc.div(DOZE));
    if (!vlBcMen.eq(vlBcMenEsperado)) {
      erros.push(
        `${refLabel}: VL_BC_MEN_EST (${vlBcMen.toFixed(2)}) diverge de round2(VL_BC_EST / 12) = ${vlBcMenEsperado.toFixed(2)}.`
      );
    }

    if (aliqPis.lt(ZERO) || aliqCofins.lt(ZERO)) {
      erros.push(`${refLabel}: Alíquotas ALIQUOTA_PIS / ALIQUOTA_COFINS não podem ser negativas.`);
    }
    if (vlCredPis.lt(ZERO) || vlCredCofins.lt(ZERO)) {
      erros.push(`${refLabel}: Créditos VL_CRED_PIS / VL_CRED_COFINS não podem ser negativos.`);
    }

    // Validação de processos F159 vinculados ao agrupamento (com deduplicação por ind_proc:num_proc)
    const procsBrutos = extrairProcessosAgrupamento(agr, erros, refLabel);
    const procsValidos: ProcessoF159Exportacao[] = [];
    const procsValidosVistos = new Set<string>();

    for (const pr of procsBrutos) {
      const cat = processosCatalogoMap.get(`${pr.ind_proc}:${pr.num_proc}`);
      const prEfetivo: ProcessoF159Exportacao = cat ? { ...cat, ...pr } : pr;
      if (prEfetivo.num_proc.length > 20) {
        erros.push(
          `${refLabel}: NUM_PROC '${prEfetivo.num_proc}' excede 20 caracteres suportados pelo F159/SPED.`
        );
        continue;
      }
      if (!['1', '3', '9'].includes(prEfetivo.ind_proc)) {
        erros.push(`${refLabel}: IND_PROC inválido ('${prEfetivo.ind_proc}') no processo '${prEfetivo.num_proc}'.`);
        continue;
      }
      if (prEfetivo.ind_proc === '1' && !prEfetivo.transito_em_julgado) {
        processosOmitidosSemTransito.push(prEfetivo.num_proc);
        alertas.push({
          codigo: 'F159_OMITIDO_SEM_TRANSITO',
          referencia: prEfetivo.num_proc,
          mensagem: `Processo judicial ${prEfetivo.num_proc} sem trânsito em julgado omitido do registro F159 (mantida regra legal padrão no F150).`,
        });
        continue;
      }
      const chaveProc = `${prEfetivo.ind_proc}:${prEfetivo.num_proc}`;
      if (procsValidosVistos.has(chaveProc)) {
        continue;
      }
      procsValidosVistos.add(chaveProc);
      procsValidos.push(prEfetivo);
      if (prEfetivo.ind_proc === '1') {
        processosJudiciais1010.set(prEfetivo.num_proc, prEfetivo);
      } else {
        processosAdm1020.set(prEfetivo.num_proc, prEfetivo);
      }
    }

    const ehAdRem = agr.modalidade_aliquota === 'AD_REM' || isDescEstAdRem(descEst);
    if (
      itemDescEst &&
      agr.modalidade_aliquota &&
      ((agr.modalidade_aliquota === 'AD_REM' && itemDescEst.forma_tributacao === 'AD_VALOREM') ||
        (agr.modalidade_aliquota === 'AD_VALOREM' && itemDescEst.forma_tributacao === 'AD_REM'))
    ) {
      erros.push(
        `${refLabel}: Modalidade '${agr.modalidade_aliquota}' incompatível com DESC_EST '${descEst}' (${itemDescEst.forma_tributacao}).`
      );
    }
    if (ehAdRem) {
      // AD_REM (DESC_EST 21/41): cálculo direto por unidade física SEM divisão por 100
      const credPisSemCem = round2(vlBcMen.times(aliqPis));
      const credCofSemCem = round2(vlBcMen.times(aliqCofins));
      if (
        vlCredPis.minus(credPisSemCem).abs().gt(TOLERANCIA_ARRED) ||
        vlCredCofins.minus(credCofSemCem).abs().gt(TOLERANCIA_ARRED)
      ) {
        erros.push(
          `${refLabel}: Agrupamento AD_REM (DESC_EST ${descEst}) com crédito divergente do cálculo sem divisão por 100 (esperado PIS=${credPisSemCem.toFixed(2)}, COFINS=${credCofSemCem.toFixed(2)}; obtido PIS=${vlCredPis.toFixed(2)}, COFINS=${vlCredCofins.toFixed(2)}).`
        );
      }
    } else if (itemDescEst?.origem === 'NACIONAL') {
      if (procsValidos.length === 0 && (!aliqPis.eq(new DecimalHalfUp('1.65')) || !aliqCofins.eq(new DecimalHalfUp('7.6')))) {
        erros.push(
          `${refLabel}: Estoque nacional sem F159 válido deve utilizar alíquotas padrão 1,6500 / 7,6000 (recebido ${aliqPis.toFixed(4)} / ${aliqCofins.toFixed(4)}).`
        );
      }
      if (vlBcMen.gt(ZERO)) {
        const credPisAdVal = round2(vlBcMen.times(aliqPis).div(CEM));
        const credCofAdVal = round2(vlBcMen.times(aliqCofins).div(CEM));
        if (
          vlCredPis.minus(credPisAdVal).abs().gt(TOLERANCIA_ARRED) ||
          vlCredCofins.minus(credCofAdVal).abs().gt(TOLERANCIA_ARRED)
        ) {
          erros.push(
            `${refLabel}: Crédito PIS/COFINS (${vlCredPis.toFixed(2)}/${vlCredCofins.toFixed(2)}) diverge de VL_BC_MEN_EST * alíquota / 100 (${credPisAdVal.toFixed(2)}/${credCofAdVal.toFixed(2)}).`
          );
        }
      }
    } else if (itemDescEst?.origem === 'IMPORTADO') {
      // Obs. 4 do F150 (NT EFD-Contribuições 013/2026): em bens importados AD_VALOREM
      // (DESC_EST 2 e 4), o crédito corresponde ao PIS/Cofins-Importação efetivamente pago
      // proporcional ao saldo (expurgado o adicional art. 8º, §§ 21 e 21-A da Lei nº 10.865/2004,
      // redação da Lei nº 14.973/2024). As alíquotas ALIQ_PIS / ALIQ_COFINS devem refletir
      // a alíquota efetiva sobre VL_BC_EST para coerência matemática com VL_CRED_PIS / VL_CRED_COFINS.
      const credLegalInf =
        agr.credito_legal_apurado !== undefined && agr.credito_legal_apurado !== null && agr.credito_legal_apurado !== ''
          ? toDec(agr.credito_legal_apurado)
          : null;
      const cred12x = round2(vlCredPis.plus(vlCredCofins).times(DOZE));
      if (credLegalInf !== null && cred12x.minus(credLegalInf).abs().gt(new DecimalHalfUp('0.12'))) {
        erros.push(
          `${refLabel}: Crédito escriturado 12x (${cred12x.toFixed(2)}) diverge do crédito legal apurado (${credLegalInf.toFixed(2)}) acima da tolerância de arredondamento (R$ 0,12).`
        );
      }
      if (vlBcMen.gt(ZERO)) {
        const credPisEfet = round2(vlBcMen.times(aliqPis).div(CEM));
        const credCofEfet = round2(vlBcMen.times(aliqCofins).div(CEM));
        // Tolerância proporcional ao arredondamento de 4 casas decimais em % (±0.00005% = 5e-7) + R$ 0,02
        const tolImp = round2(vlBcMen.times(new DecimalHalfUp('0.0000005'))).plus(TOLERANCIA_ARRED);
        if (
          vlCredPis.minus(credPisEfet).abs().gt(tolImp) ||
          vlCredCofins.minus(credCofEfet).abs().gt(tolImp)
        ) {
          erros.push(
            `${refLabel}: Estoque importado AD_VALOREM (DESC_EST ${descEst}) com alíquotas (${aliqPis.toFixed(4)}%/${aliqCofins.toFixed(4)}%) incoerentes com VL_CRED_PIS/VL_CRED_COFINS (${vlCredPis.toFixed(2)}/${vlCredCofins.toFixed(2)}; esperado por VL_BC_MEN_EST * alíquota / 100 = ${credPisEfet.toFixed(2)}/${credCofEfet.toFixed(2)}).`
          );
        }
      }
      if (vlCredPis.plus(vlCredCofins).lte(ZERO)) {
        if (credLegalInf !== null && credLegalInf.gt(ZERO)) {
          alertas.push({
            codigo: 'CREDITO_IMPORTADO_SUB_CENTAVO_MENSAL',
            referencia: refLabel,
            mensagem: `Saldo residual de importação (${credLegalInf.toFixed(2)}) arredondou para 0,00 mensal no F150.`,
          });
        } else {
          erros.push(
            `${refLabel}: Agrupamento importado AD_VALOREM (DESC_EST ${descEst}) emitido com crédito total zerado.`
          );
        }
      }
    }

    const codCta = sanitizarCampoSpedF150(agr.cod_cta ?? '', 255);
    if (codCta) codCtasReferenciados.add(codCta);

    // Exatos 14 campos entre os pipes de borda (NT EFD-Contribuições 013/2026)
    const camposF150 = [
      'F150',
      '18',
      formatarDecimalSpedF150(vlTot, 2),
      formatarDecimalSpedF150(estImp, 2),
      formatarDecimalSpedF150(vlBc, 2),
      formatarDecimalSpedF150(vlBcMen, 2),
      cstPis,
      formatarDecimalSpedF150(aliqPis, 4),
      formatarDecimalSpedF150(vlCredPis, 2),
      cstCofins,
      formatarDecimalSpedF150(aliqCofins, 4),
      formatarDecimalSpedF150(vlCredCofins, 2),
      descEst,
      codCta,
    ];
    const linhaF150 = `|${camposF150.join('|')}|`;

    const linhasF159 = procsValidos.map(
      (pr) => `|F159|${sanitizarCampoSpedF150(pr.num_proc, 20)}|${sanitizarCampoSpedF150(pr.ind_proc, 1)}|`
    );

    const bucket = linhasPorEstab.get(cnpjEstab) ?? [];
    bucket.push({ linhaF150, linhasF159 });
    linhasPorEstab.set(cnpjEstab, bucket);

    totalPisMensal = totalPisMensal.plus(vlCredPis);
    totalCofinsMensal = totalCofinsMensal.plus(vlCredCofins);
    totalCredEscriturado = totalCredEscriturado.plus(
      agr.credito_escriturado !== undefined && agr.credito_escriturado !== null && agr.credito_escriturado !== ''
        ? round2(toDec(agr.credito_escriturado))
        : round2(vlCredPis.plus(vlCredCofins).times(DOZE))
    );
    totalF150++;
    totalF159 += linhasF159.length;
  }

  // Verificar integridade referencial de todos F159 emitidos contra deltas 1010/1020
  const registros0500: string[] = [];
  for (const codCta of Array.from(codCtasReferenciados).sort()) {
    const contaSanitizada = sanitizarCampoSpedF150(codCta, 255);
    registros0500.push(`|0500|${data0500}|01|A|5|${contaSanitizada}|CREDITO PRESUMIDO CBS ESTOQUE ABERTURA|||`);
  }

  const registros1010: string[] = [];
  for (const numProc of Array.from(processosJudiciais1010.keys()).sort()) {
    const pr = processosJudiciais1010.get(numProc)!;
    const secJud = sanitizarCampoSpedF150(pr.id_sec_jud ?? '', 60);
    const idVara = sanitizarCampoSpedF150(pr.id_vara ?? '', 16);
    const natAcao = sanitizarCampoSpedF150(pr.ind_nat_acao ?? '01', 8);
    const descDec = sanitizarCampoSpedF150(pr.desc_dec_jud ?? 'DECISAO JUDICIAL TRANSITADA EM JULGADO', 100);
    const dtSent = formatarDataSpedDDMMAAAA(pr.dt_transito_em_julgado, '31122026');
    registros1010.push(`|1010|${numProc}|${secJud}|${idVara}|${natAcao}|${descDec}|${dtSent}|`);
  }

  const registros1020: string[] = [];
  for (const numProc of Array.from(processosAdm1020.keys()).sort()) {
    const pr = processosAdm1020.get(numProc)!;
    const natAcao = sanitizarCampoSpedF150(pr.ind_nat_acao ?? '01', 8);
    const dtAdm = formatarDataSpedDDMMAAAA(pr.dt_sent_adm, '31122026');
    registros1020.push(`|1020|${numProc}|${natAcao}|${dtAdm}|`);
  }

  // Montar linhas do TXT Modo A (sempre CRLF, SEM registro 1980)
  const linhasTxt: string[] = [];
  let totalF010 = 0;

  for (const cnpjEstab of Array.from(linhasPorEstab.keys()).sort()) {
    linhasTxt.push(`|F010|${cnpjEstab}|`);
    totalF010++;
    for (const bloco of linhasPorEstab.get(cnpjEstab) ?? []) {
      linhasTxt.push(bloco.linhaF150);
      for (const f159 of bloco.linhasF159) {
        linhasTxt.push(f159);
      }
    }
  }

  for (const reg of registros0500) linhasTxt.push(reg);
  for (const reg of registros1010) linhasTxt.push(reg);
  for (const reg of registros1020) linhasTxt.push(reg);

  const txtConteudo = erros.length === 0 ? (linhasTxt.length > 0 ? `${linhasTxt.join('\r\n')}\r\n` : '') : '';
  const bytesLatin1 = codificarLatin1Seguro(txtConteudo);

  const vlCredCbsMensal = round2(totalPisMensal.plus(totalCofinsMensal));
  const linhaEspelho1980 = `|1980|18|${formatarDecimalSpedF150(totalPisMensal, 2)}|${formatarDecimalSpedF150(totalCofinsMensal, 2)}|${formatarDecimalSpedF150(vlCredCbsMensal, 2)}|${formatarDecimalSpedF150(totalCredEscriturado, 2)}|`;

  return {
    ok: erros.length === 0,
    errosValidacao: erros,
    alertas,
    txtConteudo,
    bytesLatin1,
    espelho1980: {
      natBcCred: '18',
      vlPis: totalPisMensal.toFixed(2),
      vlCofins: totalCofinsMensal.toFixed(2),
      vlCredCbs: vlCredCbsMensal.toFixed(2),
      vlCredCbsEstoque: totalCredEscriturado.toFixed(2),
      linhaEspelho: linhaEspelho1980,
      avisoPge:
        'Registro 1980 é gerado automaticamente pelo PVA/PGE da EFD-Contribuições (não gravado no TXT de integração).',
    },
    resumoLinhas: {
      totalF010,
      totalF150,
      totalF159,
      total0500: registros0500.length,
      total1010: registros1010.length,
      total1020: registros1020.length,
      totalLinhas: linhasTxt.length,
    },
    deltas: {
      registros0500,
      registros1010,
      registros1020,
    },
    processosOmitidosSemTransito: Array.from(new Set(processosOmitidosSemTransito)),
  };
}
