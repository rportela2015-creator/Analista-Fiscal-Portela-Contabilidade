/**
 * Motor Determinístico de Aderência Semântica xProd × NCM (RGI 1–6 + Armadilhas)
 *
 * Totalmente puro, sem chamadas a LLM e sem dependência de módulos Node (`node:fs`),
 * executando tanto no cliente React quanto em APIs/testes Node sobre o Dataset oficial.
 */

import {
  armadilhasAplicaveis,
  classify,
  normalize,
  parseQuery,
  stem,
  tokenize,
  type Candidate,
} from '../engine';
import { describePath, fmtCode, normalizeNcm, type Dataset, type Record8 } from '../data';
import {
  ADJETIVOS_MODIFICADORES_GENERICOS,
  avaliarSinaisNeshComerciais,
} from './glossario-nesh-comercial';
import { detectarConflitoNaturezaPreparo } from './sugestor-classificacao';

export type StatusAderenciaNcm = 'ADERENTE' | 'REQUER_PERICIA' | 'DIVERGENTE';

export interface ValidacaoNcmTabelaOficial {
  valido: boolean;
  ncm: string;
  codigoAlerta?: 'NCM_INEXISTENTE_TABELA_OFICIAL';
  motivo?: string;
}

/**
 * Valida estritamente se um NCM existe na tabela oficial vigente (`public/data/ncm.json` / `ds.byD8`).
 */
export function validarNcmNaTabelaOficial(
  ncmRaw: string,
  ds?: Dataset | null
): ValidacaoNcmTabelaOficial {
  const d8 = normalizeNcm(ncmRaw);
  const formatoOk = d8.length === 8 && !/^0{8}$/.test(d8);
  if (!formatoOk) {
    return {
      valido: false,
      ncm: d8,
      codigoAlerta: 'NCM_INEXISTENTE_TABELA_OFICIAL',
      motivo: `NCM_INEXISTENTE_TABELA_OFICIAL: Código "${ncmRaw}" não possui 8 dígitos válidos na tabela NCM oficial.`,
    };
  }
  if (ds && !ds.byD8.has(d8)) {
    return {
      valido: false,
      ncm: d8,
      codigoAlerta: 'NCM_INEXISTENTE_TABELA_OFICIAL',
      motivo: `NCM_INEXISTENTE_TABELA_OFICIAL: Código ${fmtCode(d8)} não existe na tabela oficial Siscomex vigente (public/data/ncm.json).`,
    };
  }
  return { valido: true, ncm: d8 };
}

export const ORIENTACAO_OPERACIONAL_CCE_NCM =
  'Atenção (Ajuste SINIEF nº 07/2005, cláusula décima quarta-A): Carta de Correção Eletrônica (CC-e) NÃO pode alterar o NCM quando houver impacto em alíquota ou valor de tributo. Mantenha o NCM original do XML na escrituração de entrada (EFD C100/C170) com registro de risco ou exija NF-e complementar/devolução/regularização do fornecedor; aplique o NCM saneado exclusivamente no cadastro de saída (ERP) e na precificação.';

export interface CandidatoRgiSugerido {
  ncm: string;
  ncmFormatado: string;
  descricaoOficial: string;
  hierarquia: string[];
  score: number;
  regraRgiAplicada: string;
  motivoSugestao: string;
}

export interface ResultadoAderenciaNcm {
  ncmInformado: string;
  ncmFormatado: string;
  ncmValidoSiscomex: boolean;
  descricaoOficialNcm?: string;
  hierarquiaNcm: string[];
  scoreAderencia: number;
  statusAderencia: StatusAderenciaNcm;
  codigoBloqueio?: 'NCM_INEXISTENTE_TABELA_OFICIAL';
  motivos: string[];
  armadilhasDetectadas: string[];
  candidatosRgi: CandidatoRgiSugerido[];
}

const REGEX_FOLHA_RESIDUAL_TIPI =
  /^\s*(?:-\s*)?(?:outros|outras|outros\s*\(as\)|demais|partes(?:\s+e\s+acess[oó]rios)?)(?:\s*[:;.-])?\s*$/i;
const REGEX_CONTEXTO_RELOJOARIA_CAP91 =
  /\b(relogi\w*|despertador\w*|cronometr\w*|pulso|mostrador\w*|ponteiro\w*|horolog\w*)\b/i;

function extrairTokensArvore(rec: Record8, ds: Dataset): {
  ownTokens: Set<string>;
  ancTokens: Set<string>;
  hierarquiaTextos: string[];
  folhaResidualTipi: boolean;
} {
  const path = describePath(ds, rec);
  const hierarquiaTextos = path.map((p) => `${fmtCode(p.code)} — ${p.desc}`);
  const ownTokens = new Set(tokenize(rec.desc));
  const folhaResidualTipi = REGEX_FOLHA_RESIDUAL_TIPI.test(rec.desc);
  const ancTokens = new Set<string>();
  for (const p of path) {
    if (p.code === rec.d8) continue;
    const promoverParaProprios = folhaResidualTipi && (p.code.length === 4 || p.code.length === 6);
    for (const tok of tokenize(p.desc)) {
      if (promoverParaProprios) {
        ownTokens.add(tok);
      } else if (!ownTokens.has(tok)) {
        ancTokens.add(tok);
      }
    }
  }
  return { ownTokens, ancTokens, hierarquiaTextos, folhaResidualTipi };
}

const CAPITULOS_FUNCIONAIS_NAO_MATERIA = new Set(['32', '35', '38', '68', '82', '84', '85']);

const REGEX_SUBSTANTIVO_FUNCIONAL =
  /\b(broca|serra|lamina|disco|lixadeira|veda|calha|selante|silicone|pu\s*40|pu40|adesivo|cola)\b/i;

const STOPWORDS_NUCLEO_CABECA = new Set([
  'de', 'da', 'do', 'das', 'dos', 'e', 'ou', 'em', 'o', 'a', 'os', 'as', 'c', 'p',
]);

function extrairTokensNucleoCabeca(descLimpa: string): Set<string> {
  const trechoPrincipal = descLimpa.split(/\b(?:p\/|para|c\/|com\s+fita|com\s+ponta)\b/i)[0] || descLimpa;
  const tokensNorm = normalize(trechoPrincipal).split(/\s+/).filter(Boolean);
  const head = new Set<string>();
  for (const t of tokensNorm) {
    if (t.length < 3) continue;
    if (STOPWORDS_NUCLEO_CABECA.has(t)) continue;
    if (/\d/.test(t)) continue;
    if (/^(?:mm|cm|m|kg|g|gr|mg|ml|l|lt|w|v|hz|pol|rosca|dentes)$/.test(t)) continue;
    if (ADJETIVOS_MODIFICADORES_GENERICOS.has(t)) continue;
    head.add(t);
  }
  return head;
}

const REGEX_DESCRICAO_ALIMENTICIA_BIO =
  /\b(peixe|tambacu|bacalhau|tubarao|tilapia|salmao|queijo|leite|carne|frango|suino|bovino|pao|bolo|biscoito|bolacha|wafer|torta|panetone|chocolate|bombom|trufa|arroz|feijao|macarrao|farinha|acucar|cafe|cha|suco|refrigerante|refrig|gasosa|tubaina|guarana|cerveja|vinho|cachaca|aguardente|fruta|verdura|legume|hortalica|semente|racao|acai|oleo\s+de\s+soja|azeite|azeitona|manteiga|margarina|iogurte|ovo|mel|melancia|uva|manga|tomate|batata|cebola|abacate|canela|banana|maca|laranja|limao|alho|cenoura)\b/i;

const REGEX_CONTEXTO_INSTRUMENTO_LAB_CAP90 =
  /\b(cromatograf\w*|fase\s+gasosa|espectrometr\w*|analisador\w*|laboratori\w*|optic\w*|medic\w*|cirurgic\w*|ortopedic\w*|radiograf\w*|medidor\w*|termost\w*|manometr\w*|sensores?)\b/i;

const REGEX_FALSO_COGNATO_INDUSTRIAL =
  /\b(?:gas\s+refrigerante|cor\s+(?:cafe|chocolate|mel)|tonalidade\s+(?:cafe|chocolate|mel)|tinta\s+(?:cafe|chocolate|mel))\b/i;

function ehDescricaoAlimenticiaOuBiologica(xProdNorm: string): boolean {
  if (REGEX_FALSO_COGNATO_INDUSTRIAL.test(xProdNorm)) return false;
  return REGEX_DESCRICAO_ALIMENTICIA_BIO.test(xProdNorm);
}

const REGEX_TERMOS_INDUSTRIAIS_FERRAMENTAS =
  /\b(broca|serra|lamina|disco|lixadeira|esmerilhadeira|furadeira|parafusadeira|pu\s*40|pu40|veda\s*calha|selante|silicone|adesivo|cunha|espacador|nivelador|suporte|poliuretano|porcelanato|concreto|inox)\b/i;

function materialEhSubstratoOuComponenteSecundario(
  xProdNorm: string,
  material: string,
  d8: string
): boolean {
  const cap = d8.slice(0, 2);
  if (CAPITULOS_FUNCIONAIS_NAO_MATERIA.has(cap) && REGEX_SUBSTANTIVO_FUNCIONAL.test(xProdNorm)) {
    return true;
  }
  const matNorm = normalize(material).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matchMat = new RegExp(`\\b${matNorm}\\b`, 'i').exec(xProdNorm);
  if (matchMat && matchMat.index > 0) {
    const antes = xProdNorm.slice(0, matchMat.index);
    if (
      /\b(?:p\/|para|em|corte|c\/|com|ponta\s+de|com\s+ponta\s+de|fita|com\s+fita|aplicacao|polimento|sobre|uso\s+em)(?:\s+[a-z0-9\s]{0,18})?$/i.test(
        antes
      )
    ) {
      return true;
    }
  }
  return false;
}

function candidatoCompativelComNucleo(
  cand: Candidate,
  headTokens: Set<string>,
  ds: Dataset
): boolean {
  if (headTokens.size === 0) return true;
  const { ownTokens, ancTokens } = extrairTokensArvore(cand.rec, ds);
  for (const h of headTokens) {
    if (ownTokens.has(h) || ancTokens.has(h)) return true;
    const hStem = stem(h);
    if (hStem.length >= 5) {
      const pfx = hStem.slice(0, 5);
      for (const tok of ownTokens) {
        if (tok.startsWith(pfx) || (tok.length >= 5 && h.startsWith(tok.slice(0, 5)))) return true;
      }
      for (const tok of ancTokens) {
        if (tok.startsWith(pfx) || (tok.length >= 5 && h.startsWith(tok.slice(0, 5)))) return true;
      }
    }
  }
  return false;
}

interface RegraConstrucaoFerramentas {
  id: string;
  regex: RegExp;
  posicoesValidas: readonly string[];
  regraLegal: string;
}

const REGRAS_ADERENCIA_CONSTRUCAO_FERRAMENTAS: readonly RegraConstrucaoFerramentas[] = [
  {
    id: 'broca',
    regex: /\bbrocas?\b/i,
    posicoesValidas: ['8207'],
    regraLegal: 'RGI 1 e RGI 6 (NESH Pos. 82.07 — Ferramentas intercambiáveis para perfurar).',
  },
  {
    id: 'serra_lamina',
    regex: /\b(?:lamina\s+de\s+serra|serra\s+circular|serra\s+copo|serra\s+sabre|serra\s+tico|disco\s+de\s+serra)\b/i,
    posicoesValidas: ['8202'],
    regraLegal: 'RGI 1 e RGI 6 (NESH Pos. 82.02 — Serras e lâminas de serras).',
  },
  {
    id: 'disco_corte_diamantado',
    regex: /\bdisco(?:s)?\s+(?:de\s+)?(?:corte|desbaste|diamantad[oa]|abrasiv[oa]|flapp?)\b/i,
    posicoesValidas: ['6804'],
    regraLegal: 'RGI 1 e RGI 6 (NESH Pos. 68.04 — Mós e artefatos abrasivos/diamantados para cortar ou desbastar).',
  },
  {
    id: 'lixadeira',
    regex: /\blixadeira(?:s)?\b/i,
    posicoesValidas: ['8467'],
    regraLegal: 'RGI 1 e RGI 6 (NESH Pos. 84.67 — Ferramentas eletromecânicas de uso manual).',
  },
  {
    id: 'pu_selante_vedante',
    regex: /\b(?:pu\s*40|pu40|veda\s*calha|selante(?:s)?|silicone|adesivo(?:s)?|cola\s+(?:instantanea|pu|epoxi|contato|pva|branca))\b/i,
    posicoesValidas: ['3506', '3214'],
    regraLegal: 'RGI 1 e RGI 6 (NESH Pos. 35.06 / 32.14 — Colas, adesivos e vedantes preparados).',
  },
  {
    id: 'cunha_espacador_nivelador',
    regex: /\b(?:cunha(?:s)?\s+(?:de\s+)?(?:nivelamento|nivelador|piso|porcelanato|slim)|espacador(?:es)?\s+(?:de\s+)?(?:nivelador|nivelamento|piso|porcelanato|cruzeta))\b/i,
    posicoesValidas: ['3925', '3926'],
    regraLegal: 'RGI 1 e RGI 6 (NESH Pos. 39.25 / 39.26 — Artefatos de plástico para construção civil e assentamento).',
  },
  {
    id: 'suporte_poliuretano_polimento',
    regex: /\bsuporte(?:s)?\s+(?:de\s+)?(?:poliuretano|velcro|p\/\s*disco|para\s*disco|polimento|(?:borracha\s+(?:p\/|para)\s*disco|borracha\s+polimento))\b/i,
    posicoesValidas: ['3926', '8466'],
    regraLegal: 'RGI 1 e RGI 6 (NESH Pos. 39.26 / 84.66 — Obras de plástico e acessórios para ferramentas/polimento).',
  },
  {
    id: 'resistencia_eletrotermica_8516',
    regex: /\b(?:resis|resist|res3t|res4t|resistencias?|res\s+(?:loren\w*|fama|hydra|corona|sintex|cardal|zagonel|tramontina|127v|220v|\d{3,4}\s*w|elet\w*|ducha|chuveiro))\b/i,
    posicoesValidas: ['8516'],
    regraLegal: 'RGI 1 e RGI 6 (NESH Pos. 85.16 / 8516.80 — Resistências elétricas de aquecimento).',
  },
  {
    id: 'chuveiro_ducha_aquecedor_8516',
    regex: /\b(?:chuveiros?|aquec(?:edor(?:es)?)?\s+(?:eletric\w*|versatil|agua|banho|127v|220v|\d{3,4}\s*w)|(?:ducha|shower)\s+(?:eletric\w*|eletronic\w*|multitemperatura\w*|127v|220v|\d{3,4}\s*w|loren\w*|futura|hydra|corona|zagonel|bonificad\w*)|chu\s+(?:maxi|loren|futura|bella|advanced|top|duo|acqua|127v|220v|\d{3,4}\s*w)|du\s+(?:loren|comfort|maxi|futura|eletric\w*|127v|220v)|maxi\s*banho|loren\s*comfort|acq(?:ua)?\s*(?:star|storm)|duo\s*shower|top\s*jet)\b/i,
    posicoesValidas: ['8516'],
    regraLegal: 'RGI 1 e RGI 6 (NESH Pos. 85.16 / 8516.10 — Aquecedores elétricos de água, chuveiros e duchas).',
  },
  {
    id: 'desviador_parte_8516',
    regex: /\bdesviador(?:es)?\b/i,
    posicoesValidas: ['8516'],
    regraLegal: 'RGI 1 e RGI 6 (NESH Pos. 85.16 / 8516.90 — Partes de aparelhos eletrotérmicos / desviador de ducha).',
  },
];

function selecionarRegraRgiSugestao(
  cand: Candidate,
  recAtual: Record8 | undefined,
  armadilhasIds: string[]
): { regra: string; motivo: string } {
  if (recAtual && (recAtual.gen === 1 || recAtual.d8.endsWith('90') || recAtual.d8.endsWith('99')) && cand.rec.gen === 0) {
    return {
      regra: 'RGI 3(a) + RGI 6',
      motivo: `Posição nominal mais específica (${fmtCode(cand.rec.d8)}) prevalece sobre código residual/genérico (${fmtCode(recAtual.d8)}).`,
    };
  }
  if (armadilhasIds.length > 0) {
    return {
      regra: 'RGI 1 + Nota Legal / Armadilha',
      motivo: `Aderente às armadilhas normativas aplicáveis à descrição (${armadilhasIds.slice(0, 2).join(', ')}).`,
    };
  }
  const termosCasados = cand.matched.slice(0, 3).map((m) => m.term);
  return {
    regra: 'RGI 1 + RGI 6',
    motivo:
      termosCasados.length > 0
        ? `Casamento direto pelos termos da NESH/Siscomex: ${termosCasados.join(', ')}.`
        : 'Maior aderência lexical e hierárquica (Capítulo -> Posição -> Subitem) na Tabela NCM vigente.',
  };
}

function extrairNucleoSubstantivo(descLimpa: string): string {
  const tokens = normalize(descLimpa)
    .split(/\s+/)
    .filter(Boolean);
  const remover = new Set([
    'de', 'da', 'do', 'das', 'dos', 'com', 'sem', 'para', 'em', 'e', 'ou',
    'recheado', 'recheada', 'tradicional', 'corporativo', 'corporativa', 'especial',
    'portatil', 'executivo', 'executiva', 'polegada', 'polegadas', 'pol',
    'ssd', 'hdd', 'nvme', 'ddr4', 'ddr5', 'ram', 'rom', 'hd', 'fhd', 'uhd', 'led', 'ips',
  ]);
  const filtrados = tokens.filter((t) => {
    if (/^\d+(?:[.,]\d+)?(?:gb|tb|mb|kb|kg|g|gr|mg|ml|l|lt|cm|mm|m|w|v|hz|mah|polegadas?)?$/.test(t)) {
      return false;
    }
    return !remover.has(t);
  });
  return filtrados.join(' ').trim();
}

function verificarConflitoAlimentacaoPanificacao(xProdNorm: string, d8: string): string | null {
  const ehPaoEstrito = d8 === '19059010' || d8 === '19051000' || d8 === '19054000';
  const termosConfeitaria = /\b(bolo|chocolate|rechead|torta|panetone|bombom|trufa|mousse|pav[eê]|pudim|alfajor)\b/i;
  if (ehPaoEstrito && termosConfeitaria.test(xProdNorm)) {
    return `Descrição de confeitaria/bolo/chocolate conflita com NCM específico de pão (${fmtCode(d8)}); risco de uso indevido de alíquota de cesta básica.`;
  }
  const ehBoloConfeitaria = d8.startsWith('190520');
  if (ehBoloConfeitaria && /\b(pao frances|pao de forma|pao de sal)\b/i.test(xProdNorm)) {
    return `Descrição de pão comum conflita com posição específica de pão de especiarias/bolos (${fmtCode(d8)}).`;
  }
  return null;
}

/**
 * Prioriza a descrição comercial real de `<infAdProd>` quando `<xProd>` traz
 * apenas o enquadramento de carga perigosa ONU (ex.: "ONU 1263 Tinta 3 III.").
 */
export function resolverDescricaoComercialParaNcm(
  xProd: string,
  infAdProd?: string | null
): string {
  const bruto = String(xProd || '').trim();
  const extra = String(infAdProd || '')
    .replace(/\s*\((?:BS|BD|GL|LT)\)\s*/gi, ' ')
    .replace(/\b(?:EUC|PEG\s*&\s*PINTE)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^ONU\s+\d{4}\b/i.test(bruto) && extra.length >= 4) {
    return extra;
  }
  return bruto;
}

/**
 * Avalia deterministicamente a aderência semântica entre `xProd` e `ncmRaw` contra o Dataset oficial.
 */
export function avaliarAderenciaNcm(
  xProd: string,
  ncmRaw: string,
  ds?: Dataset | null,
  opcoes?: { infAdProd?: string | null }
): ResultadoAderenciaNcm {
  const d8 = normalizeNcm(ncmRaw);
  const ncmFmt = d8.length === 8 ? fmtCode(d8) : String(ncmRaw || '--------');
  const descLimpa = resolverDescricaoComercialParaNcm(xProd, opcoes?.infAdProd);

  if (!ds) {
    return {
      ncmInformado: d8,
      ncmFormatado: ncmFmt,
      ncmValidoSiscomex: d8.length === 8,
      hierarquiaNcm: [],
      scoreAderencia: 50,
      statusAderencia: 'REQUER_PERICIA',
      motivos: ['Catálogo oficial Siscomex ainda não carregado em memória para confronto semântico completo.'],
      armadilhasDetectadas: [],
      candidatosRgi: [],
    };
  }

  const recAtual = d8.length === 8 ? ds.byD8.get(d8) : undefined;
  const xProdNorm = normalize(descLimpa);
  const nucleoSubstantivo = extrairNucleoSubstantivo(descLimpa);
  const headTokens = extrairTokensNucleoCabeca(descLimpa);
  const neshComercial = avaliarSinaisNeshComerciais(xProdNorm);
  const conflitoNatureza = detectarConflitoNaturezaPreparo(descLimpa, d8);
  const regraConstrucao = REGRAS_ADERENCIA_CONSTRUCAO_FERRAMENTAS.find((r) => r.regex.test(xProdNorm));
  const regraConstrucaoAderente = Boolean(
    regraConstrucao &&
      d8.length === 8 &&
      regraConstrucao.posicoesValidas.some((p4) => d8.startsWith(p4))
  );
  const ehItemIndustrialNaoAlimenticio =
    !ehDescricaoAlimenticiaOuBiologica(xProdNorm) &&
    ((d8.length === 8 && Number(d8.slice(0, 2)) >= 25) ||
      REGEX_TERMOS_INDUSTRIAIS_FERRAMENTAS.test(xProdNorm));
  const cls = classify(descLimpa, ds, { top: 20 });
  const clsNucleo =
    nucleoSubstantivo && nucleoSubstantivo !== xProdNorm
      ? classify(nucleoSubstantivo, ds, { top: 12 })
      : null;

  // Pool combinado ponderando núcleo substantivo acima de atributos técnicos acessórios
  const mapaCandidatos = new Map<string, Candidate>();
  for (const c of cls.candidates) {
    mapaCandidatos.set(c.rec.d8, { ...c });
  }
  if (clsNucleo) {
    for (const cn of clsNucleo.candidates) {
      const existente = mapaCandidatos.get(cn.rec.d8);
      if (existente) {
        existente.score += cn.score * 0.45;
      } else {
        mapaCandidatos.set(cn.rec.d8, { ...cn, score: cn.score * 0.85 });
      }
    }
  }

  const ehMaquinaPortatilDados =
    /\b(notebook|laptop|ultrabook|computador portatil|netbook)\b/i.test(xProdNorm) &&
    !/\b(unidade|disco externo|ssd externo|pendrive|memoria|cabo|fonte|carregador|peca|capa|mochila|maleta|suporte)\b/i.test(xProdNorm);
  const ehBoloConfeitariaDesc =
    /\b(bolo|torta|panetone)\b/i.test(xProdNorm) &&
    !/\b(biscoito|bolacha|wafer|torrada)\b/i.test(xProdNorm);

  if (ehMaquinaPortatilDados) {
    const recPortatil = ds.byD8.get('84713012') || ds.byD8.get('84713019') || ds.byD8.get('84713090');
    if (recPortatil && !mapaCandidatos.has(recPortatil.d8)) {
      mapaCandidatos.set(recPortatil.d8, {
        rec: recPortatil,
        score: 70,
        coverage: 0.7,
        matched: [{ term: 'notebook', w: 10, where: 'propria' }],
        phrase: true,
        penalizedGeneric: false,
      });
    }
    for (const [cod, cand] of mapaCandidatos.entries()) {
      if (cod.startsWith('847130')) {
        cand.score += cod === '84713012' ? 65 : 50;
      } else if (cod.startsWith('847170') || cod.startsWith('8473')) {
        cand.score = Math.max(1, cand.score - 25);
      }
    }
  }

  if (ehBoloConfeitariaDesc) {
    const recBoloOutros = ds.byD8.get('19059090');
    if (recBoloOutros && !mapaCandidatos.has('19059090')) {
      mapaCandidatos.set('19059090', {
        rec: recBoloOutros,
        score: 55,
        coverage: 0.65,
        matched: [{ term: 'bolo', w: 8, where: 'pai' }],
        phrase: false,
        penalizedGeneric: false,
      });
    }
    for (const [cod, cand] of mapaCandidatos.entries()) {
      if (cod === '19059090') {
        cand.score += 55;
      } else if (cod === '19059020' || cod === '19059010') {
        cand.score = Math.max(1, cand.score - 30);
      }
    }
  }

  if (conflitoNatureza.prefixosPreferenciais.length > 0) {
    conflitoNatureza.prefixosPreferenciais.forEach((pref, idxPref) => {
      const recPref = pref.length === 8 ? ds.byD8.get(pref) : undefined;
      if (recPref) {
        const bonusPref = 140 - idxPref * 15;
        const existente = mapaCandidatos.get(recPref.d8);
        if (existente) {
          existente.score = Math.max(existente.score + 40, bonusPref);
        } else {
          mapaCandidatos.set(recPref.d8, {
            rec: recPref,
            score: bonusPref,
            coverage: 0.75,
            matched: [{ term: normalize(descLimpa).split(/\s+/)[0] || 'nesh', w: 10, where: 'propria' }],
            phrase: false,
            penalizedGeneric: recPref.gen === 1,
          });
        }
      }
    });
  }

  const candidatosForcados = new Set<string>(conflitoNatureza.prefixosPreferenciais);
  if (ehMaquinaPortatilDados) {
    for (const cod of mapaCandidatos.keys()) {
      if (cod.startsWith('847130')) candidatosForcados.add(cod);
    }
  }
  if (ehBoloConfeitariaDesc) {
    candidatosForcados.add('19059090');
  }

  const ehContextoRelojoaria = REGEX_CONTEXTO_RELOJOARIA_CAP91.test(xProdNorm);
  const ehContextoInstrumentoLab90 = REGEX_CONTEXTO_INSTRUMENTO_LAB_CAP90.test(xProdNorm);
  const candidatosCalibrados = Array.from(mapaCandidatos.values())
    .filter((cand) => {
      if (ehItemIndustrialNaoAlimenticio && Number(cand.rec.d8.slice(0, 2)) <= 24) {
        return false;
      }
      // Bloqueia captura espúria entre Capítulo 22 (Bebidas) e Capítulo 90 (ex.: "GASOSA" × "cromatografia gasosa" 9027.20.11)
      if (d8.startsWith('22') && cand.rec.d8.startsWith('90') && !ehContextoInstrumentoLab90) {
        return false;
      }
      // Respeita exclusões estruturais das regras NESH (exceto o próprio NCM informado)
      if (cand.rec.d8 !== d8) {
        for (const prefExc of neshComercial.prefixosExcluidos) {
          if (cand.rec.d8.startsWith(prefExc)) return false;
        }
      }
      // Bloqueia captura espúria para Cap. 91 (relojoaria) por tokens genéricos (completo, partes, conjunto, mecanismo)
      if (cand.rec.d8.startsWith('91') && !d8.startsWith('91') && !ehContextoRelojoaria) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.score - a.score);
  const q = cls.query || parseQuery(descLimpa, ds);
  const armadilhas = armadilhasAplicaveis(q, ds);
  const armadilhasIds = armadilhas.map((a) => a.titulo || a.id);

  const ehAlimentoSemMaquina =
    /\b(bolo|chocolate|rechead|torta|panetone|pao|biscoito|bolacha|macarrao|arroz|feijao|cafe|alimento|acai)\b/i.test(
      xProdNorm
    ) && !/\b(forno|maquina|aparelho|equipamento|industrial|batedeira|liquidificador|misturador)\b/i.test(xProdNorm);

  const construirCandidatos = (excluirD8?: string): CandidatoRgiSugerido[] => {
    const vistos = new Set<string>();
    const lista: CandidatoRgiSugerido[] = [];
    for (const cand of candidatosCalibrados) {
      if (!ds.byD8.has(cand.rec.d8)) continue;
      if (excluirD8 && cand.rec.d8 === excluirD8) continue;
      if (conflitoNatureza.tipo === 'acai_em_2007' && cand.rec.d8.startsWith('2007')) continue;
      if (ehAlimentoSemMaquina && (cand.rec.d8.startsWith('84') || cand.rec.d8.startsWith('85'))) continue;
      if (
        regraConstrucaoAderente &&
        regraConstrucao &&
        !regraConstrucao.posicoesValidas.some((p4) => cand.rec.d8.startsWith(p4))
      ) {
        continue;
      }
      if (
        !candidatosForcados.has(cand.rec.d8) &&
        !candidatoCompativelComNucleo(cand, headTokens, ds)
      ) {
        continue;
      }
      if (vistos.has(cand.rec.d8)) continue;
      vistos.add(cand.rec.d8);
      const { hierarquiaTextos } = extrairTokensArvore(cand.rec, ds);
      const rgiInfo = selecionarRegraRgiSugestao(cand, recAtual, armadilhasIds);
      lista.push({
        ncm: cand.rec.d8,
        ncmFormatado: fmtCode(cand.rec.d8),
        descricaoOficial: cand.rec.desc,
        hierarquia: hierarquiaTextos,
        score: Math.round(cand.score * 10) / 10,
        regraRgiAplicada: rgiInfo.regra,
        motivoSugestao: rgiInfo.motivo,
      });
      if (lista.length >= 3) break;
    }
    return lista;
  };

  if (!recAtual) {
    return {
      ncmInformado: d8,
      ncmFormatado: ncmFmt,
      ncmValidoSiscomex: false,
      hierarquiaNcm: [],
      scoreAderencia: 0,
      statusAderencia: 'DIVERGENTE',
      codigoBloqueio: 'NCM_INEXISTENTE_TABELA_OFICIAL',
      motivos: [
        d8.length === 8
          ? `NCM_INEXISTENTE_TABELA_OFICIAL: Código NCM ${ncmFmt} não localizado na tabela oficial Siscomex vigente.`
          : `NCM_INEXISTENTE_TABELA_OFICIAL: Código NCM "${ncmRaw}" em formato inválido (esperados 8 dígitos).`,
      ],
      armadilhasDetectadas: armadilhasIds,
      candidatosRgi: construirCandidatos(),
    };
  }

  const { ownTokens, ancTokens, hierarquiaTextos, folhaResidualTipi } = extrairTokensArvore(recAtual, ds);
  const top1 = candidatosCalibrados[0];
  const top1CompativelNucleo = Boolean(
    top1 && (candidatosForcados.has(top1.rec.d8) || candidatoCompativelComNucleo(top1, headTokens, ds))
  );
  const rankAtual = candidatosCalibrados.findIndex((c) => c.rec.d8 === d8);
  const motivos: string[] = [];

  // Sobreposição ponderada entre termos/sinônimos de xProd e a árvore do NCM do XML
  let pesoTotal = 0;
  let pesoCasado = 0;
  let ownHits = 0;
  for (const [term, w] of q.weights.entries()) {
    pesoTotal += w;
    if (ownTokens.has(term)) {
      pesoCasado += w;
      ownHits++;
    } else if (ancTokens.has(term)) {
      pesoCasado += w * 0.6;
    } else {
      // Verifica correspondência por prefixo morfológico próximo (>= 5 chars) para flexões leves
      const stemTerm = stem(term);
      if (stemTerm.length >= 5) {
        for (const ot of ownTokens) {
          if (ot.startsWith(stemTerm.slice(0, 5)) || stemTerm.startsWith(ot.slice(0, 5))) {
            pesoCasado += w * 0.8;
            ownHits++;
            break;
          }
        }
      }
    }
  }

  const hitRatio = pesoTotal > 0 ? Math.min(1, pesoCasado / pesoTotal) : 0;
  let score = 20 + Math.round(hitRatio * 42);

  if (ownHits > 0) {
    score += Math.min(20, ownHits * 10);
  }

  if (rankAtual === 0) {
    score += 36;
  } else if (rankAtual >= 1 && rankAtual <= 2) {
    score += 30;
  } else if (rankAtual >= 3 && rankAtual <= 5) {
    score += 20;
  } else if (rankAtual >= 6) {
    score += 12;
  } else if (top1) {
    const mesmaPosicao = top1.rec.d8.slice(0, 4) === d8.slice(0, 4);
    const mesmoCapitulo = top1.rec.d8.slice(0, 2) === d8.slice(0, 2);
    if (mesmaPosicao && hitRatio > 0.2) {
      score += 14;
    } else if (mesmoCapitulo && hitRatio > 0.15) {
      score += 6;
    } else if (!mesmoCapitulo && top1CompativelNucleo && top1.score >= 45 && top1.coverage >= 0.3) {
      score -= 28;
      motivos.push(
        `NCM informado (Capítulo ${d8.slice(0, 2)}) não figura entre os candidatos da busca RGI; o motor aponta para Capítulo ${top1.rec.d8.slice(0, 2)} (${fmtCode(top1.rec.d8)}).`
      );
    }
  }

  // Verificação de armadilhas penais sobre o NCM do XML
  for (const a of armadilhas) {
    const candsArm = new Set((a.candidatos || []).map((c) => normalizeNcm(c)));
    const penalizado = (a.penalizar_prefijos || []).some((p) => d8.startsWith(normalizeNcm(p)));
    if (penalizado && !candsArm.has(d8)) {
      score -= 28;
      motivos.push(`Armadilha normativa (${a.titulo}): ${a.explicacao}`);
    }
  }

  // Reconhecimento prévio de tintas, vernizes, solventes e aguarrás (cores como Alumínio/Platina não são artigos metálicos)
  const ehTintasVernizesSolventes =
    (['3208', '3209', '3210', '3214', '3814'].some((p) => d8.startsWith(p)) &&
      /\b(tint\w*|esm|esmalt\w*|sintet\w*|verniz\w*|zarcao|zarc[aã]o|selador\w*|massa|primer|fundo|lac\w*|solvent\w*|removedor\w*|thinner|diluente\w*|stain\w*|textur\w*|acril\w*|epox\w*|alquid\w*)\b/i.test(
        xProdNorm
      )) ||
    (d8 === '27101230' && /\baguarr\w*\b/i.test(xProdNorm));

  // Conflito de matéria declarada vs capítulo (com proteção de contexto para substrato/finalidade/componente secundário)
  if (q.material && top1 && !ehTintasVernizesSolventes && !materialEhSubstratoOuComponenteSecundario(xProdNorm, q.material, d8)) {
    const chapsMat = ds.rules.materiais[q.material] || [];
    if (chapsMat.length > 0 && !chapsMat.some((c) => d8.startsWith(c)) && chapsMat.some((c) => top1.rec.d8.startsWith(c))) {
      score -= 20;
      motivos.push(
        `Material identificado ("${q.material}") aponta para capítulos ${chapsMat.join(', ')}, divergindo do NCM ${ncmFmt}.`
      );
    }
  }

  // Subposição genérica / residual .90 / .99 quando existe item nominal forte compatível com o núcleo (RGI 3(a))
  const ehResidual = recAtual.gen === 1 || d8.endsWith('90') || d8.endsWith('99');
  if (
    ehResidual &&
    !folhaResidualTipi &&
    !regraConstrucaoAderente &&
    top1 &&
    top1CompativelNucleo &&
    top1.rec.d8 !== d8 &&
    top1.rec.gen === 0 &&
    top1.score > (candidatosCalibrados[rankAtual]?.score ?? 0) * 1.15
  ) {
    score -= 18;
    motivos.push(
      `NCM residual/genérico (${ncmFmt} — "${recAtual.desc}") enquanto RGI 3(a) favorece descrição nominal específica (${fmtCode(top1.rec.d8)} — "${top1.rec.desc}").`
    );
  }

  // Regra pericial explícita panificação/cesta básica vs confeitaria/chocolate
  const conflitoAlim = verificarConflitoAlimentacaoPanificacao(xProdNorm, d8);
  if (conflitoAlim) {
    score -= 35;
    motivos.push(conflitoAlim);
  }

  // Conflitos NESH de natureza/preparo (cerveja em 2202, tang em 21069010, bolo/bolacha em 190110, açaí em 2007, bomba pera em 401610, cachaça em 220720)
  if (conflitoNatureza.conflito) {
    score -= 40;
    if (conflitoNatureza.motivo) motivos.push(conflitoNatureza.motivo);
  }

  // Reconhecimento NESH comercial direto (ex.: Sonho de Valsa / Ouro Branco em 1905.32.00; abreviações 8516)
  const neshInfoAtual = neshComercial.ncmsBonus.get(d8);
  const ehParteResidual8516 =
    d8 === '85169000' &&
    !ehContextoRelojoaria &&
    /\b(?:desviador(?:es)?|canopla|bocal|diafragma|espalhador|chuveiro|ducha|aquecedor|resistencia)\b/i.test(xProdNorm);
  if (neshInfoAtual && !conflitoNatureza.conflito && !conflitoAlim) {
    score = Math.max(score + 42, 85);
    motivos.push(neshInfoAtual.regraLegal);
  } else if (ehParteResidual8516 && !conflitoNatureza.conflito && !conflitoAlim) {
    score = Math.max(score, 85);
    motivos.push(
      'RGI 1 e RGI 6 (NESH Pos. 85.16 / 8516.90 — Partes de aparelhos eletrotérmicos; bloqueada reclassificação cross-capítulo por tokens genéricos).'
    );
  } else if (regraConstrucaoAderente && regraConstrucao && !conflitoNatureza.conflito && !conflitoAlim) {
    score = Math.max(score, 85);
    motivos.push(regraConstrucao.regraLegal);
  } else if (ehTintasVernizesSolventes && !conflitoNatureza.conflito) {
    score = Math.max(score, 74);
    motivos.push(
      `Descrição comercial "${descLimpa}" compatível com NESH de tintas, vernizes, solventes e preparações para revestimento (${ncmFmt}).`
    );
  }

  // Caso não haja nenhum termo em comum com a descrição própria nem ranking top 12
  if (ownHits === 0 && hitRatio < 0.15 && rankAtual === -1 && !neshInfoAtual && !ehParteResidual8516 && !regraConstrucaoAderente && !ehTintasVernizesSolventes && top1 && top1.rec.d8 !== d8) {
    score = Math.min(score, 35);
    motivos.push(
      `Descrição "${descLimpa}" não possui interseção relevante com "${recAtual.desc}" (${ncmFmt}).`
    );
  }

  if (descLimpa.length < 4) {
    score = Math.min(score, 50);
    motivos.push('Descrição comercial excessivamente curta para confirmar aderência semântica.');
  }

  const scoreFinal = Math.max(0, Math.min(100, Math.round(score)));
  let statusAderencia: StatusAderenciaNcm = 'ADERENTE';
  if (scoreFinal < 45 || Boolean(conflitoAlim) || Boolean(conflitoNatureza.conflito)) {
    statusAderencia = 'DIVERGENTE';
  } else if (
    scoreFinal < 72 ||
    (ehResidual && !folhaResidualTipi && rankAtual !== 0 && !neshInfoAtual && !ehParteResidual8516 && !regraConstrucaoAderente)
  ) {
    statusAderencia = 'REQUER_PERICIA';
  }

  if (statusAderencia === 'ADERENTE' && motivos.length === 0) {
    motivos.push(`Descrição "${descLimpa}" compatível com a posição oficial ${ncmFmt} (${recAtual.desc}).`);
  }

  return {
    ncmInformado: d8,
    ncmFormatado: ncmFmt,
    ncmValidoSiscomex: true,
    descricaoOficialNcm: recAtual.desc,
    hierarquiaNcm: hierarquiaTextos,
    scoreAderencia: scoreFinal,
    statusAderencia,
    motivos: Array.from(new Set(motivos)),
    armadilhasDetectadas: armadilhasIds,
    candidatosRgi: construirCandidatos(statusAderencia === 'ADERENTE' ? undefined : d8),
  };
}
