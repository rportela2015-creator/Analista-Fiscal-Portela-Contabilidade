/**
 * Calendário Determinístico de Feriados Bancários / Nacionais / Estaduais PR / Municipais
 * e Validador CAD/ICMS-PR (Módulo 11 — 10 dígitos).
 *
 * NOTA NORMATIVA:
 * - A prorrogação bancária oficial (FEBRABAN / Lei nº 662/1949 / Lei nº 10.607/2002 / Lei nº 14.759/2023)
 *   considera feriados nacionais fixos (01/01, 21/04, 01/05, 07/09, 12/10, 02/11, 15/11, 20/11, 25/12),
 *   feriados móveis vinculados à Páscoa (Carnaval segunda/terça, Sexta-feira Santa, Corpus Christi) e
 *   feriados municipais cadastrados na empresa (`DD/MM`).
 * - O dia `19/12` (Emancipação Política do Paraná — Lei PR nº 4.658/1962) é registrado como referência
 *   estadual informativa: em geral NÃO suspende expediente bancário nacional; confirme no Receita/PR.
 * - 100% isomórfico (DEP-1): zero imports `node:*`, `components/*` ou `app/*`.
 */

export interface FeriadoPrInfo {
  iso: string;
  ddmm: string;
  nome: string;
  abrangencia: 'NACIONAL' | 'MOVEL_FEBRABAN' | 'ESTADUAL_PR' | 'MUNICIPAL';
  bancario: boolean;
}

export interface ResultadoProrrogacaoPr {
  dataIso: string;
  dataBr: string;
  prorrogado: boolean;
  motivo?: string;
}

/** Algoritmo gregoriano (Meeus/Jones/Butcher) para o Domingo de Páscoa. */
export function calcularPascoa(ano: number): string {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

function somarDiasUtc(iso: string, dias: number): string {
  const [y, m, d] = iso.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + dias));
  return dt.toISOString().slice(0, 10);
}

function isoParaDdMm(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

function isoParaBr(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function normalizarFeriadosMunicipaisDdMm(lista?: string[] | null): string[] {
  if (!Array.isArray(lista)) return [];
  const validos = new Set<string>();
  for (const raw of lista) {
    const m = /^(\d{1,2})\/(\d{1,2})$/.exec(String(raw ?? '').trim());
    if (!m) continue;
    const dia = parseInt(m[1], 10);
    const mes = parseInt(m[2], 10);
    if (mes < 1 || mes > 12 || dia < 1 || dia > 31) continue;
    // Ano bissexto 2024 permite validar 29/02 mas rejeita 30/02, 31/02, 31/04 etc.
    const chk = new Date(Date.UTC(2024, mes - 1, dia));
    if (chk.getUTCMonth() === mes - 1 && chk.getUTCDate() === dia) {
      validos.add(`${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}`);
    }
  }
  return Array.from(validos).sort();
}

export function listarFeriadosBancariosPr(
  ano: number,
  feriadosMunicipaisDdMm?: string[] | null
): FeriadoPrInfo[] {
  const pascoa = calcularPascoa(ano);
  const lista: FeriadoPrInfo[] = [
    { iso: `${ano}-01-01`, ddmm: '01/01', nome: 'Confraternização Universal', abrangencia: 'NACIONAL', bancario: true },
    { iso: `${ano}-04-21`, ddmm: '21/04', nome: 'Tiradentes', abrangencia: 'NACIONAL', bancario: true },
    { iso: `${ano}-05-01`, ddmm: '01/05', nome: 'Dia do Trabalho', abrangencia: 'NACIONAL', bancario: true },
    { iso: `${ano}-09-07`, ddmm: '07/09', nome: 'Independência do Brasil', abrangencia: 'NACIONAL', bancario: true },
    { iso: `${ano}-10-12`, ddmm: '12/10', nome: 'Nossa Senhora Aparecida', abrangencia: 'NACIONAL', bancario: true },
    { iso: `${ano}-11-02`, ddmm: '02/11', nome: 'Finados', abrangencia: 'NACIONAL', bancario: true },
    { iso: `${ano}-11-15`, ddmm: '15/11', nome: 'Proclamação da República', abrangencia: 'NACIONAL', bancario: true },
    { iso: `${ano}-11-20`, ddmm: '20/11', nome: 'Dia da Consciência Negra', abrangencia: 'NACIONAL', bancario: true },
    { iso: `${ano}-12-19`, ddmm: '19/12', nome: 'Emancipação Política do PR (data magna não-bancária)', abrangencia: 'ESTADUAL_PR', bancario: false },
    { iso: `${ano}-12-25`, ddmm: '25/12', nome: 'Natal', abrangencia: 'NACIONAL', bancario: true },
    { iso: somarDiasUtc(pascoa, -48), ddmm: isoParaDdMm(somarDiasUtc(pascoa, -48)), nome: 'Carnaval (segunda-feira)', abrangencia: 'MOVEL_FEBRABAN', bancario: true },
    { iso: somarDiasUtc(pascoa, -47), ddmm: isoParaDdMm(somarDiasUtc(pascoa, -47)), nome: 'Carnaval (terça-feira)', abrangencia: 'MOVEL_FEBRABAN', bancario: true },
    { iso: somarDiasUtc(pascoa, -2), ddmm: isoParaDdMm(somarDiasUtc(pascoa, -2)), nome: 'Sexta-feira Santa', abrangencia: 'MOVEL_FEBRABAN', bancario: true },
    { iso: somarDiasUtc(pascoa, 60), ddmm: isoParaDdMm(somarDiasUtc(pascoa, 60)), nome: 'Corpus Christi', abrangencia: 'MOVEL_FEBRABAN', bancario: true },
  ];

  for (const ddmm of normalizarFeriadosMunicipaisDdMm(feriadosMunicipaisDdMm)) {
    const [d, m] = ddmm.split('/');
    lista.push({
      iso: `${ano}-${m}-${d}`,
      ddmm,
      nome: `Feriado municipal (${ddmm})`,
      abrangencia: 'MUNICIPAL',
      bancario: true,
    });
  }

  return lista.sort((a, b) => a.iso.localeCompare(b.iso));
}

export function prorrogarProximoDiaUtilPr(
  isoDate: string,
  feriadosMunicipaisDdMm?: string[] | null
): ResultadoProrrogacaoPr {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate ?? '').trim());
  if (!m) {
    return { dataIso: isoDate, dataBr: isoDate, prorrogado: false };
  }
  const cacheAno = new Map<number, Map<string, FeriadoPrInfo>>();
  const obterMapaAno = (ano: number) => {
    let mapa = cacheAno.get(ano);
    if (!mapa) {
      mapa = new Map<string, FeriadoPrInfo>();
      for (const f of listarFeriadosBancariosPr(ano, feriadosMunicipaisDdMm)) {
        if (f.bancario) mapa.set(f.iso, f);
      }
      cacheAno.set(ano, mapa);
    }
    return mapa;
  };

  let atual = isoDate;
  const motivos: string[] = [];
  for (let i = 0; i < 15; i++) {
    const [ano, mes, dia] = atual.split('-').map((n) => parseInt(n, 10));
    const dt = new Date(Date.UTC(ano, mes - 1, dia));
    const dow = dt.getUTCDay();
    const feriado = obterMapaAno(ano).get(atual);
    if (dow === 6) {
      motivos.push(`sábado (${isoParaBr(atual)})`);
      atual = somarDiasUtc(atual, 1);
      continue;
    }
    if (dow === 0) {
      motivos.push(`domingo (${isoParaBr(atual)})`);
      atual = somarDiasUtc(atual, 1);
      continue;
    }
    if (feriado) {
      motivos.push(`${feriado.nome} (${isoParaBr(atual)})`);
      atual = somarDiasUtc(atual, 1);
      continue;
    }
    break;
  }

  return {
    dataIso: atual,
    dataBr: isoParaBr(atual),
    prorrogado: atual !== isoDate,
    ...(motivos.length > 0 ? { motivo: `Prorrogado devido a: ${motivos.join(', ')}.` } : {}),
  };
}

export interface ValidacaoIeParana {
  ieLimpa: string;
  valida: boolean;
  padraoAtual90: boolean;
  mensagem?: string;
}

/** Valida Inscrição Estadual (CAD/ICMS-PR — 10 dígitos, algoritmo Módulo 11 oficial). */
export function validarIeParana(ieRaw?: string | null): ValidacaoIeParana {
  const d = String(ieRaw ?? '').replace(/\D/g, '');
  if (!d) return { ieLimpa: '', valida: false, padraoAtual90: false, mensagem: 'IE não informada.' };
  if (d.length !== 10) {
    return {
      ieLimpa: d,
      valida: false,
      padraoAtual90: d.startsWith('90'),
      mensagem: `CAD/ICMS-PR deve ter 10 dígitos (recebido: ${d.length}).`,
    };
  }
  if (/^(\d)\1{9}$/.test(d)) {
    return { ieLimpa: d, valida: false, padraoAtual90: false, mensagem: 'CAD/ICMS-PR não pode conter todos os dígitos iguais.' };
  }
  const w1 = [3, 2, 7, 6, 5, 4, 3, 2];
  const w2 = [4, 3, 2, 7, 6, 5, 4, 3, 2];
  let s1 = 0;
  for (let i = 0; i < 8; i++) s1 += parseInt(d[i], 10) * w1[i];
  const r1 = 11 - (s1 % 11);
  const d1 = r1 >= 10 ? 0 : r1;
  if (parseInt(d[8], 10) !== d1) {
    return { ieLimpa: d, valida: false, padraoAtual90: d.startsWith('90'), mensagem: 'Primeiro dígito verificador da IE/PR inválido.' };
  }
  let s2 = 0;
  for (let i = 0; i < 9; i++) s2 += parseInt(d[i], 10) * w2[i];
  const r2 = 11 - (s2 % 11);
  const d2 = r2 >= 10 ? 0 : r2;
  if (parseInt(d[9], 10) !== d2) {
    return { ieLimpa: d, valida: false, padraoAtual90: d.startsWith('90'), mensagem: 'Segundo dígito verificador da IE/PR inválido.' };
  }
  return {
    ieLimpa: d,
    valida: true,
    padraoAtual90: d.startsWith('90'),
    ...(!d.startsWith('90')
      ? { mensagem: 'DV válido, porém formato fora do prefixo atual CAD/ICMS-PR (90...). Confirme no SINTEGRA/Receita/PR.' }
      : {}),
  };
}
