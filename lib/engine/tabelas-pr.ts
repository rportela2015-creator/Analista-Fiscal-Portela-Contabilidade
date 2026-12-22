/**
 * Camada de Consulta às Tabelas Oficiais Validadas do Paraná:
 *  - Tabela 5.2 SEFA/PR (cBenef) — rules/cbenef-pr.json
 *  - Anexo IX RICMS/PR (MVA ICMS-ST) — rules/mva-st-pr.json
 *
 * 100% isomórfico (zero imports de node:* ou components/*).
 */

import cbenefData from '../../rules/cbenef-pr.json';
import mvaStData from '../../rules/mva-st-pr.json';
import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from './matriz-icms-pr';

export interface CriteriosNcmCbenefPr {
  criterio?: string;
  prefixosNcm?: string[];
  ncmsExatos?: string[];
}

export interface AjusteEfdCbenefPr {
  registro: string;
  instrucao: string;
}

export interface FaixaVigenciaCbenefPr {
  vigenciaInicio: string;
  vigenciaFim: string | null;
  descricao?: string;
}

export interface ItemCbenefPr {
  codigo: string;
  descricao?: string;
  cstPermitidos: string[];
  tipoBeneficio: string;
  norma: string;
  vigenciaInicio: string | null;
  vigenciaFim: string | null;
  ncmsOuCriterios?: CriteriosNcmCbenefPr;
  atoLegal?: string;
  fonteOficial?: string;
  informacaoDeclaratoria?: string;
  ajusteEfd?: AjusteEfdCbenefPr;
  descricaoLegislacao?: string;
  faixasVigencia?: FaixaVigenciaCbenefPr[];
}

export interface TabelaCbenefPr {
  versao: string;
  fonte: string;
  cstsBloqueadosCbenef: string[];
  regraRejeicao928: {
    rejeicao: string;
    descricao: string;
    cstBloqueado: string;
  };
  itens: ItemCbenefPr[];
}

export interface ItemMvaStPr {
  ncm: string;
  prefixoNcm: string;
  cest: string;
  mvaOriginalPct: number;
  segmento: string;
  descricao?: string;
  vigenciaInicio: string | null;
  vigenciaFim: string | null;
  atoLegal?: string;
  fonteOficial?: string;
}

export interface TabelaMvaStPr {
  versao: string;
  fonte: string;
  itens: ItemMvaStPr[];
}

export interface MetricasCoberturaPr {
  dataReferencia: string;
  versaoCbenef: string;
  versaoMvaSt: string;
  totalCbenef: number;
  totalCbenefVigentes: number;
  totalMvaSt: number;
  totalMvaStVigentes: number;
  segmentosCobertos: string[];
  cstsCbenefCobertos: string[];
}

export interface ResultadoCbenefPr {
  cBenef: string;
  valido: boolean;
  norma?: string;
  tipoBeneficio?: string;
  bloqueadoRejeicao928?: boolean;
  observacaoConferencia?: string;
  ajusteEfd?: AjusteEfdCbenefPr;
}

export interface ResultadoMvaStPr {
  sujeitoSt: boolean;
  mvaOriginalPct: number;
  encontradoNaTabela: boolean;
  ehMonofasico?: boolean;
  excluidoDaSt?: boolean;
  decretoExclusao?: string;
  segmento?: string;
  cestTabela?: string;
  motivo?: string;
}

function limparDigitos(val?: string | null): string {
  return val ? String(val).replace(/\D/g, '') : '';
}

function normalizarData(data?: string | null): string {
  if (!data) return new Date().toISOString().slice(0, 10);
  const s = String(data).trim();
  if (s.includes('T')) return s.split('T')[0];
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
}

function dentroVigencia(data: string, inicio?: string | null, fim?: string | null): boolean {
  if (inicio && data < inicio) return false;
  if (fim && data > fim) return false;
  return true;
}

/**
 * Resolve ou valida um código cBenef/PR contra a Tabela 5.2 estruturada (rules/cbenef-pr.json).
 * Bloqueia explicitamente cBenef em CST 10 (Rejeição 928) e em CSTs tributados/ST incompatíveis.
 */
export function resolverCbenefPr(params: {
  codigo?: string | null;
  cst?: string | null;
  ncm?: string | null;
  tipoBeneficio?: string | null;
  dataFatoGerador?: string | null;
}): ResultadoCbenefPr {
  const cst = String(params.cst ?? '').replace(/\D/g, '').padStart(2, '0').slice(-2);
  const ncm = limparDigitos(params.ncm);
  const data = normalizarData(params.dataFatoGerador);
  const codigoSolicitado = params.codigo ? String(params.codigo).trim().toUpperCase() : '';

  if (cst && cbenefData.cstsBloqueadosCbenef.includes(cst)) {
    const ehRej928 = cst === '10';
    return {
      cBenef: 'SEM_CBENEF',
      valido: false,
      bloqueadoRejeicao928: ehRej928,
      observacaoConferencia: ehRej928
        ? 'CST 10 proíbe preenchimento de cBenef (Rejeição 928 SEFAZ/PR); retornado SEM_CBENEF.'
        : `CST ${cst} não admite código cBenef segundo Tabela 5.2 SEFA/PR.`,
    };
  }

  for (const item of cbenefData.itens) {
    if (!dentroVigencia(data, item.vigenciaInicio, item.vigenciaFim)) continue;

    const matchCodigo = codigoSolicitado
      ? item.codigo.toUpperCase() === codigoSolicitado
      : false;
    const matchTipo = params.tipoBeneficio
      ? item.tipoBeneficio === params.tipoBeneficio
      : false;

    if (!matchCodigo && !matchTipo) continue;

    if (cst && !item.cstPermitidos.includes(cst)) {
      continue;
    }

    const prefixos = item.ncmsOuCriterios?.prefixosNcm;
    if (Array.isArray(prefixos) && prefixos.length > 0 && ncm.length >= 4) {
      const bateNcm = prefixos.some((pref: string) => ncm.startsWith(pref));
      if (!bateNcm) continue;
    }

    const ajusteEfdItem = (item as ItemCbenefPr).ajusteEfd;
    return {
      cBenef: item.codigo,
      valido: true,
      norma: item.norma,
      tipoBeneficio: item.tipoBeneficio,
      ...(ajusteEfdItem ? { ajusteEfd: ajusteEfdItem } : {}),
    };
  }

  return {
    cBenef: 'SEM_CBENEF',
    valido: false,
    observacaoConferencia:
      codigoSolicitado && codigoSolicitado !== 'SEM_CBENEF'
        ? `Código cBenef "${codigoSolicitado}" sem correspondência válida na Tabela 5.2 SEFA/PR para CST ${cst || '-'} e NCM ${ncm || '-'}.`
        : 'Benefício sem cBenef específico validado na Tabela 5.2 SEFA/PR; conferir enquadramento.',
  };
}

/**
 * Consulta metadados completos de um código cBenef/PR na Tabela 5.2 estruturada
 * (`rules/cbenef-pr.json`), incluindo `ajusteEfd` (Registro E115), `informacaoDeclaratoria`,
 * `descricaoLegislacao` e `faixasVigencia`.
 * Quando `dataFatoGerador` é informada, valida vigência (raiz ou alguma faixa histórica).
 */
export function consultarMetadadosCbenefPr(
  codigo?: string | null,
  dataFatoGerador?: string | null
): ItemCbenefPr | null {
  const codigoNorm = String(codigo ?? '').trim().toUpperCase();
  if (!codigoNorm || codigoNorm === 'SEM_CBENEF') {
    return null;
  }

  const cbenef = cbenefData as unknown as TabelaCbenefPr;
  const itens = Array.isArray(cbenef?.itens) ? cbenef.itens : [];
  const item = itens.find((it) => String(it.codigo || '').toUpperCase() === codigoNorm);
  if (!item) {
    return null;
  }

  if (dataFatoGerador) {
    const data = normalizarData(dataFatoGerador);
    const vigenteRaiz = dentroVigencia(data, item.vigenciaInicio, item.vigenciaFim);
    const vigenteEmFaixa =
      Array.isArray(item.faixasVigencia) &&
      item.faixasVigencia.some((faixa) =>
        dentroVigencia(data, faixa.vigenciaInicio, faixa.vigenciaFim)
      );
    if (!vigenteRaiz && !vigenteEmFaixa) {
      return null;
    }
  }

  return item;
}

/**
 * Consulta a MVA Original oficial do Anexo IX RICMS/PR (rules/mva-st-pr.json),
 * respeitando trava para combustíveis monofásicos ad rem e exclusões bitemporais (Decretos PR 6.048/2024 e 12.828/2026).
 */
export function consultarMvaStPr(params: {
  ncm: string;
  cest?: string | null;
  dataFatoGerador?: string | null;
}): ResultadoMvaStPr {
  const ncm = limparDigitos(params.ncm);
  const cest = limparDigitos(params.cest);
  const data = normalizarData(params.dataFatoGerador);

  // 1. Combustíveis monofásicos ad rem NÃO são ST por MVA
  const aliqPr = resolverAliquotaPrBitemporal(ncm, data);
  if (aliqPr.ehCombustivelMonofasico) {
    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      ehMonofasico: true,
      motivo: `NCM ${ncm} sujeita à tributação monofásica ad rem (${aliqPr.dispositivoLegal}); MVA inaplicável.`,
    };
  }

  // 2. Exclusões bitemporais de ST no PR (Decretos 6.048/2024 e 12.828/2026)
  const exclusao = verificarExclusaoStPr(ncm, params.cest ?? undefined, data);
  if (exclusao.excluidoDaSt) {
    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      excluidoDaSt: true,
      decretoExclusao: exclusao.decreto,
      motivo: exclusao.orientacao || `NCM ${ncm} excluída da ST no PR pelo ${exclusao.decreto}.`,
    };
  }

  // 3. Guarda contra falso positivo em 19059090 (pão francês/comum cesta básica PR sem ST vs. salgadinhos/biscoitos CEST 17.031.00 com ST)
  const cestsSt19059090 = new Set(['1703100', '1703101', '1703102', '1705600', '1706000', '1706200']);
  if (ncm === '19059090' && (!cest || !cestsSt19059090.has(cest))) {
    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      motivo:
        'NCM 19059090 é residual (pão francês/comum da cesta básica PR sem ST vs. salgadinhos/biscoitos CEST 17.031.00 com ST): sem CEST específico de ST, não presumir ICMS-ST.',
    };
  }

  // 4. Busca determinística com overlay bitemporal da Res. SEFA nº 1.245/2025 + itens complementares Anexo IX
  type ItemMvaLocal = (typeof mvaStData.itens)[number] & {
    excluirNcmPrefixos?: string[];
  };
  const docMva = mvaStData as unknown as {
    itens: ItemMvaLocal[];
    itensComplementaresAnexoIX?: ItemMvaLocal[];
    atualizacoesRes1245_2025?: ItemMvaLocal[];
    ncmsForaStConstrucaoPr?: {
      vigenciaInicio?: string;
      vigenciaFim?: string | null;
      prefixos?: string[];
      cests?: string[];
      orientacao?: string;
    };
  };
  const foraSt = docMva.ncmsForaStConstrucaoPr;
  if (
    foraSt &&
    dentroVigencia(data, foraSt.vigenciaInicio, foraSt.vigenciaFim) &&
    ((ncm.length >= 4 && (foraSt.prefixos || []).some((p) => ncm.startsWith(limparDigitos(p)))) ||
      (cest.length === 7 && (foraSt.cests || []).includes(cest)))
  ) {
    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      motivo: foraSt.orientacao || `NCM ${ncm} fora da ST de materiais de construção no Anexo IX do RICMS/PR.`,
    };
  }

  const mapaVigentes = new Map<string, ItemMvaLocal>();
  for (const it of [...docMva.itens, ...(docMva.itensComplementaresAnexoIX || [])]) {
    if (!dentroVigencia(data, it.vigenciaInicio, it.vigenciaFim)) continue;
    mapaVigentes.set(`${limparDigitos(it.ncm)}|${limparDigitos(it.cest)}`, it);
  }
  let res1245Ativa = false;
  for (const ov of docMva.atualizacoesRes1245_2025 || []) {
    if (!dentroVigencia(data, ov.vigenciaInicio, ov.vigenciaFim)) continue;
    res1245Ativa = true;
    const chave = `${limparDigitos(ov.ncm)}|${limparDigitos(ov.cest)}`;
    const anterior = mapaVigentes.get(chave);
    mapaVigentes.set(chave, anterior ? { ...anterior, ...ov } : ov);
  }
  if (res1245Ativa) {
    mapaVigentes.delete('39269000|1001900');
  }
  const vigentes = Array.from(mapaVigentes.values()).filter(
    (it) =>
      !(
        Array.isArray(it.excluirNcmPrefixos) &&
        ncm.length > 0 &&
        it.excluirNcmPrefixos.some((exc) => ncm.startsWith(limparDigitos(exc)))
      )
  );

  let match =
    (ncm.length === 8 && cest.length === 7
      ? vigentes.find((it) => limparDigitos(it.ncm) === ncm && limparDigitos(it.cest) === cest)
      : undefined) ||
    (ncm.length === 8 ? vigentes.find((it) => limparDigitos(it.ncm) === ncm) : undefined) ||
    (cest.length === 7 ? vigentes.find((it) => limparDigitos(it.cest) === cest) : undefined) ||
    (ncm.length >= 4 ? vigentes.find((it) => it.prefixoNcm && ncm.startsWith(it.prefixoNcm)) : undefined);

  if (match) {
    return {
      sujeitoSt: true,
      mvaOriginalPct: Number(match.mvaOriginalPct),
      encontradoNaTabela: true,
      segmento: match.segmento,
      cestTabela: match.cest,
    };
  }

  return {
    sujeitoSt: false,
    mvaOriginalPct: 0,
    encontradoNaTabela: false,
    motivo: `NCM ${ncm || '-'} sem previsão de MVA ST na tabela Anexo IX PR (rules/mva-st-pr.json); não presumir MVA genérico.`,
  };
}

/**
 * Retorna métricas auditáveis da cobertura vigente das tabelas oficiais do Paraná
 * (Tabela 5.2 cBenef e Anexo IX MVA-ST) para rastrear redução de `PENDENCIA_COBERTURA`.
 */
export function getMetricasCoberturaPr(dataReferencia?: string | null): MetricasCoberturaPr {
  const data = normalizarData(dataReferencia);
  const cbenef = cbenefData as unknown as TabelaCbenefPr;
  const mvaSt = mvaStData as unknown as TabelaMvaStPr;

  const itensCbenef = Array.isArray(cbenef?.itens) ? cbenef.itens : [];
  const itensMva = Array.isArray(mvaSt?.itens) ? mvaSt.itens : [];

  const cbenefVigentes = itensCbenef.filter((it) =>
    dentroVigencia(data, it.vigenciaInicio, it.vigenciaFim)
  );
  const mvaVigentes = itensMva.filter((it) =>
    dentroVigencia(data, it.vigenciaInicio, it.vigenciaFim)
  );

  const segmentosSet = new Set<string>();
  for (const it of mvaVigentes) {
    const seg = String(it.segmento || '').trim();
    if (seg) segmentosSet.add(seg);
  }

  const cstsSet = new Set<string>();
  for (const it of cbenefVigentes) {
    for (const cst of it.cstPermitidos || []) {
      const limpo = String(cst || '').trim();
      if (limpo) cstsSet.add(limpo);
    }
  }

  return {
    dataReferencia: data,
    versaoCbenef: String(cbenef?.versao || ''),
    versaoMvaSt: String(mvaSt?.versao || ''),
    totalCbenef: itensCbenef.length,
    totalCbenefVigentes: cbenefVigentes.length,
    totalMvaSt: itensMva.length,
    totalMvaStVigentes: mvaVigentes.length,
    segmentosCobertos: Array.from(segmentosSet).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    cstsCbenefCobertos: Array.from(cstsSet).sort(),
  };
}
