/**
 * Módulo Puro de Temporalidade, Vigência da Reforma Tributária e Regime (DEP-1).
 * Zero imports `node:*`, 100% isomórfico.
 *
 * Centraliza a propagação canônica de:
 *   (empresaId, regimeTributario, regApIBSCBSSN, dataFatoGerador, vigencia, snapshotSha256)
 */

export type VigenciaReformaTributaria =
  | '2026'
  | '01-02/2027'
  | '03/2027+'
  | '2029-2033';

export type RegApIbsCbsSn = '0' | '1' | '2' | '';

export interface ContextoTemporalRegimeFiscal {
  empresaId: string;
  regimeTributario: string;
  regApIBSCBSSN: RegApIbsCbsSn;
  dataFatoGerador: string;
  vigencia: VigenciaReformaTributaria;
  snapshotSha256: string;
}

export interface InputContextoTemporalRegime {
  empresaId?: string | null;
  regimeTributario?: string | null;
  regApIBSCBSSN?: string | null;
  dataFatoGerador?: string | null;
  vigencia?: VigenciaReformaTributaria | string | null;
  snapshotSha256?: string | null;
  anoCalendario?: number | null;
  simplesOptanteHibrido?: boolean | null;
  modalidadeSimples?: string | null;
}

const VIGENCIAS_VALIDAS = new Set<VigenciaReformaTributaria>([
  '2026',
  '01-02/2027',
  '03/2027+',
  '2029-2033',
]);

function limparLinhaUnica(valor?: string | null): string {
  return String(valor ?? '')
    .replace(/\r?\n|\r/g, ' ')
    .trim();
}

function normalizarDataIso(data?: string | null): string {
  const s = limparLinhaUnica(data);
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{4}$/.test(s)) return `${s}-06-01`;
  return '';
}

function normalizarRegimeTexto(regime?: string | null): string {
  return String(regime ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

/**
 * Resolve a faixa temporal canônica da Reforma Tributária (LC 214/2025 + MP 1.399/2026):
 * - '2026': até 31/12/2026 (ano-teste CBS 0,9% / IBS 0,1%)
 * - '01-02/2027': 01/01/2027 a 28/02/2027 (transição CBS plena; noventena IS MP 1.399/2026 até 01/02/2027)
 * - '03/2027+': 01/03/2027 a 31/12/2028 (CBS 10,4% + IBS 0,1% + IS MP 1.399/2026 vigente)
 * - '2029-2033': a partir de 01/01/2029 (escalonamento gradual IBS / redução ICMS)
 */
export function resolverVigenciaReforma(
  dataFatoGerador?: string | null,
  anoCalendario?: number | null
): VigenciaReformaTributaria {
  const dataIso = normalizarDataIso(dataFatoGerador);
  if (dataIso) {
    if (dataIso >= '2029-01-01') return '2029-2033';
    if (dataIso >= '2027-03-01') return '03/2027+';
    if (dataIso >= '2027-01-01') return '01-02/2027';
    return '2026';
  }

  if (typeof anoCalendario === 'number' && Number.isFinite(anoCalendario)) {
    const ano = Math.trunc(anoCalendario);
    if (ano >= 2029) return '2029-2033';
    if (ano >= 2027) return '03/2027+';
    return '2026';
  }

  return '2026';
}

/**
 * Resolve o código oficial `regApIBSCBSSN` (NT 2026.005 / LC 214/2025 art. 41):
 * - '1': Simples Nacional optante pelo regime regular IBS/CBS (Híbrido)
 * - '0': Simples Nacional / MEI no DAS tradicional
 * - '2': Regime híbrido intermediário explícito (se informado)
 * - '': Regime Normal (Lucro Presumido / Lucro Real / Sublimite)
 */
export function resolverRegApIbsCbsSn(params: {
  regimeTributario?: string | null;
  regApIBSCBSSN?: string | null;
  simplesOptanteHibrido?: boolean | null;
  modalidadeSimples?: string | null;
}): RegApIbsCbsSn {
  const explicito = limparLinhaUnica(params.regApIBSCBSSN);
  if (explicito === '0' || explicito === '1' || explicito === '2') {
    return explicito;
  }

  const regimeNorm = normalizarRegimeTexto(params.regimeTributario);
  const modNorm = normalizarRegimeTexto(params.modalidadeSimples);

  if (
    regimeNorm === 'simples_hibrido' ||
    regimeNorm === 'sn_hibrido' ||
    params.simplesOptanteHibrido === true ||
    modNorm === 'hibrido'
  ) {
    return '1';
  }

  if (
    regimeNorm === 'simples' ||
    regimeNorm === 'simples_nacional' ||
    regimeNorm === 'sn' ||
    regimeNorm === 'mei'
  ) {
    return '0';
  }

  return '';
}

/**
 * Normaliza integralmente o contexto temporal e de regime propagado entre
 * hooks, rotas de API, espelho de projeção e cabeçalhos de exportação.
 */
export function normalizarContextoTemporalRegime(
  input?: InputContextoTemporalRegime | null
): ContextoTemporalRegimeFiscal {
  const empresaId = limparLinhaUnica(input?.empresaId);
  const regimeRaw = limparLinhaUnica(input?.regimeTributario) || 'presumido';
  const regimeNorm = normalizarRegimeTexto(regimeRaw);

  const regApIBSCBSSN = resolverRegApIbsCbsSn({
    regimeTributario: regimeRaw,
    regApIBSCBSSN: input?.regApIBSCBSSN,
    simplesOptanteHibrido: input?.simplesOptanteHibrido,
    modalidadeSimples: input?.modalidadeSimples,
  });

  const dataIsoExplicita = normalizarDataIso(input?.dataFatoGerador);
  const anoFallback =
    typeof input?.anoCalendario === 'number' &&
    Number.isFinite(input.anoCalendario) &&
    input.anoCalendario >= 2000
      ? Math.trunc(input.anoCalendario)
      : undefined;

  const vigenciaRaw = limparLinhaUnica(input?.vigencia) as VigenciaReformaTributaria;
  const vigencia: VigenciaReformaTributaria = dataIsoExplicita
    ? resolverVigenciaReforma(dataIsoExplicita, anoFallback)
    : VIGENCIAS_VALIDAS.has(vigenciaRaw)
      ? vigenciaRaw
      : resolverVigenciaReforma(undefined, anoFallback);

  const dataFatoGerador =
    dataIsoExplicita ||
    (anoFallback !== undefined
      ? `${anoFallback}-06-01`
      : vigencia === '2029-2033'
        ? '2029-01-01'
        : vigencia === '03/2027+'
          ? '2027-03-01'
          : vigencia === '01-02/2027'
            ? '2027-01-01'
            : '2026-06-01');

  const snapshotSha256 = limparLinhaUnica(input?.snapshotSha256) || 'N/A';

  return {
    empresaId,
    regimeTributario: regimeNorm || regimeRaw,
    regApIBSCBSSN,
    dataFatoGerador,
    vigencia,
    snapshotSha256,
  };
}

/**
 * Serializa o contexto temporal em linha única segura (sem CR/LF) para cabeçalhos TXT/HTML.
 */
export function formatarSeloContextoTemporal(
  ctx: ContextoTemporalRegimeFiscal
): string {
  const partes: string[] = [];
  if (ctx.empresaId) partes.push(`empresaId=${limparLinhaUnica(ctx.empresaId)}`);
  partes.push(`regime=${limparLinhaUnica(ctx.regimeTributario)}`);
  if (ctx.regApIBSCBSSN !== '') {
    partes.push(`regApIBSCBSSN=${limparLinhaUnica(ctx.regApIBSCBSSN)}`);
  }
  partes.push(`dataFatoGerador=${limparLinhaUnica(ctx.dataFatoGerador)}`);
  partes.push(`vigencia=${limparLinhaUnica(ctx.vigencia)}`);
  partes.push(`snapshotSha256=${limparLinhaUnica(ctx.snapshotSha256 || 'N/A')}`);
  return partes.join(' | ');
}
