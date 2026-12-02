/**
 * Motor Determinístico de Sugestão Filtrada (Atividade/CNAE, Regime, Descrição/NCM).
 *
 * 100% isomórfico (zero node:*, zero LLM, zero import de UI/rotas).
 * Utiliza exclusivamente tabelas oficiais carregadas (ncm.json, regras.json, reforma.json,
 * cbenef-pr.json, mva-st-pr.json e icms-pr-matriz.json) com índice memoizado por Dataset.
 */

import reformaOficialJson from '../../public/data/reforma.json';
import cbenefPrJson from '../../rules/cbenef-pr.json';
import {
  describePath,
  fmtCode,
  normalizeNcm,
  type Dataset,
  type Record8,
  type Reforma,
} from '../data';
import {
  armadilhasAplicaveis,
  classify,
  normalize,
  parseQuery,
  type Candidate,
} from '../engine';
import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from '../engine/matriz-icms-pr';
import { consultarMvaStPr, resolverCbenefPr, type TabelaCbenefPr } from '../engine/tabelas-pr';
import {
  buscarClassTribPorNcmOficial,
  extrairReducaoOficialClassTrib,
  obterClassTribOficial,
} from './reforma-tabela-oficial';
import { resolverTributacaoSaida } from './matriz-tributaria-saida';
import type {
  AliquotasVigentesDePara,
  OpcaoIbsCbsSugerida,
  SugestaoClassificacaoCandidato,
} from '../types/de-para-fiscal';

export interface EntradaSugestorClassificacao {
  descricao: string;
  ncmAtual?: string | null;
  cnaePrincipal?: string | null;
  cnaesSecundarios?: string[] | null;
  atividade?: string | null;
  regimeTributario: string;
  modalidadeSimples?: string | null;
  crt?: string | number | null;
  ufOrigem: string;
  ufDestino: string;
  finalidade?: string | null;
  destinatarioContribuinte?: boolean;
  producaoPropria?: boolean;
  empresaSubstitutaSt?: boolean;
  anoCalendario?: number;
  dataFatoGerador?: string;
  limiteCandidatos?: number;
  reforma?: Reforma | null;
}

export interface ResultadoSugestorClassificacao {
  descricaoNormalizada: string;
  ncmAtualNormalizado: string;
  conflitoNaturezaDetectado: boolean;
  motivoConflitoNatureza?: string;
  capitulosAtividade: string[];
  candidatos: SugestaoClassificacaoCandidato[];
}

export interface ResultadoConflitoNatureza {
  conflito: boolean;
  tipo?: 'carne_preparada_cap16' | 'pao_frances_vs_forma' | 'confeitaria_vs_pao';
  motivo?: string;
  prefixosPreferenciais: string[];
  prefixosPenalizados: string[];
}

interface IndiceDatasetSugestor {
  byPrefix4: Map<string, Record8[]>;
  byPrefix6: Map<string, Record8[]>;
}

const INDICES_DATASET = new WeakMap<Dataset, IndiceDatasetSugestor>();
const CSTS_BLOQUEADOS_CBENEF = new Set(
  ((cbenefPrJson as unknown as TabelaCbenefPr).cstsBloqueadosCbenef || ['00', '10', '60', '61'])
);
const CSTS_IBS_CBS_OFICIAIS = new Set<string>(
  ((reformaOficialJson as unknown as Reforma).cst || [])
    .map((c) => String(c?.codigo ?? '').replace(/\D/g, ''))
    .filter((c) => c.length === 3)
);

function obterIndiceDataset(ds: Dataset): IndiceDatasetSugestor {
  let idx = INDICES_DATASET.get(ds);
  if (idx) return idx;
  const byPrefix4 = new Map<string, Record8[]>();
  const byPrefix6 = new Map<string, Record8[]>();

  for (let i = 0; i < ds.records.length; i++) {
    const rec = ds.records[i];
    const p4 = rec.d8.slice(0, 4);
    const p6 = rec.d8.slice(0, 6);
    let arr4 = byPrefix4.get(p4);
    if (!arr4) {
      arr4 = [];
      byPrefix4.set(p4, arr4);
    }
    arr4.push(rec);
    let arr6 = byPrefix6.get(p6);
    if (!arr6) {
      arr6 = [];
      byPrefix6.set(p6, arr6);
    }
    arr6.push(rec);
  }

  idx = { byPrefix4, byPrefix6 };
  INDICES_DATASET.set(ds, idx);
  return idx;
}

/**
 * Normaliza o CST IBS/CBS garantindo estritamente 3 dígitos oficiais da LC 214/2025
 * (rejeitando códigos de ICMS com 2 dígitos como `'01'`).
 */
export function normalizarCstIbsCbs(
  cst?: string | null,
  cClassTrib?: string | null
): string {
  const ctLimpo = String(cClassTrib ?? '').replace(/\D/g, '');
  if (ctLimpo.length === 6) {
    const oficial = obterClassTribOficial(ctLimpo);
    if (oficial?.cst) {
      const cstOf = String(oficial.cst).replace(/\D/g, '');
      if (cstOf.length === 3 && CSTS_IBS_CBS_OFICIAIS.has(cstOf)) {
        return cstOf;
      }
    }
    const prefix3 = ctLimpo.slice(0, 3);
    if (CSTS_IBS_CBS_OFICIAIS.has(prefix3)) {
      return prefix3;
    }
  }

  const cstLimpo = String(cst ?? '').replace(/\D/g, '');
  if (cstLimpo.length === 3 && CSTS_IBS_CBS_OFICIAIS.has(cstLimpo)) {
    return cstLimpo;
  }

  return '';
}

/**
 * Detecta conflitos NESH clássicos de natureza e grau de preparo da mercadoria
 * (ex.: frango assado em 0207.12 vs Cap. 16; pão francês em 1905.90.10 vs 1905.90.90).
 */
export function detectarConflitoNaturezaPreparo(
  descricao: string,
  ncmAtualRaw?: string | null
): ResultadoConflitoNatureza {
  const descNorm = normalize(descricao || '');
  const d8 = normalizeNcm(ncmAtualRaw || '');

  // 1. Carnes, aves e peixes preparados/assados/cozidos vs Cap. 02/03 (carnes frescas/congeladas)
  const temPreparoTermico =
    /\b(assad[oa]s?|cozid[oa]s?|grelhad[oa]s?|frit[oa]s?|empanad[oa]s?|defumad[oa]s?|rotisseri[ae]?|desfiad[oa]s?|temperad[oa]s?\s+pront[oa]s?|assad[oa]\s+de\s+padaria)\b/i.test(
      descNorm
    );
  const ehAve = /\b(frang[oa]s?|galinh[ae]s?|ave[s]?|peru[s]?|chester|sobrecox[ae]s?|cox[ae]s?\s+de\s+frango|peito\s+de\s+frango)\b/i.test(
    descNorm
  );
  const ehSuino = /\b(suin[oa]s?|porc[oa]s?|pernil|lombo|costelinha|bacon|linguic[ae]s?)\b/i.test(descNorm);
  const ehBovino = /\b(bovin[oa]s?|boi|alcatra|picanha|maminha|contrafile|carne\s+assada|cupim)\b/i.test(
    descNorm
  );
  const ehPeixe = /\b(peixe[s]?|salmao|tilapia|atum|sardinha|bacalhau)\b/i.test(descNorm);

  if (temPreparoTermico && (ehAve || ehSuino || ehBovino || ehPeixe)) {
    const prefs = ehAve
      ? ['160232', '160231', '160239']
      : ehSuino
      ? ['160249', '160241', '160242']
      : ehBovino
      ? ['160250', '160290']
      : ['160419', '160420', '1604'];
    const conflitoAtual = !d8 || d8.startsWith('02') || d8.startsWith('03');
    return {
      conflito: conflitoAtual,
      tipo: 'carne_preparada_cap16',
      motivo: conflitoAtual
        ? `Mercadoria submetida a preparo térmico/cocção ("${descricao.trim()}") não se classifica no Cap. 02/03 (carnes frescas, refrigeradas ou congeladas); pela RGI 1 e Notas do Cap. 16 desloca-se para preparações de carne (${prefs[0]}).`
        : undefined,
      prefixosPreferenciais: prefs,
      prefixosPenalizados: ['02', '03'],
    };
  }

  // 2. Pão francês / pão de sal vs 1905.90.10 (Pão de forma)
  const ehPaoComum =
    /\b(pao\s+frances|pao\s+de\s+sal|pao\s+cacetinho|pao\s+careca|pao\s+comum|pao\s+caseiro|pao\s+de\s+agua|paes\s+franceses)\b/i.test(
      descNorm
    );
  if (ehPaoComum) {
    const conflitoAtual = d8 === '19059010' || d8 === '19059020' || d8.startsWith('190520');
    return {
      conflito: conflitoAtual,
      tipo: 'pao_frances_vs_forma',
      ...(conflitoAtual
        ? {
            motivo:
              'A subposição 1905.90.10 é restrita a "Pão de forma" (CEST 17.060.00). Pão francês/comum classifica-se em 1905.90.90 ("Outros" — atenção à diferença de CEST: pão comum/cesta básica vs salgadinhos CEST 17.031.00 e outros pães CEST 17.062.00).',
          }
        : {}),
      prefixosPreferenciais: ['19059090', '190590'],
      prefixosPenalizados: ['19059010', '19059020', '190520'],
    };
  }

  // 3. Confeitaria/bolo/chocolate classificado erroneamente como pão
  const ehConfeitaria = /\b(bolo|chocolate|rechead|torta|panetone|bombom|trufa|pudim)\b/i.test(descNorm);
  if (ehConfeitaria && (d8 === '19059010' || d8 === '19051000' || d8 === '19054000')) {
    return {
      conflito: true,
      tipo: 'confeitaria_vs_pao',
      motivo: `Item de confeitaria/bolo ("${descricao.trim()}") conflita com código específico de pão (${fmtCode(d8)}).`,
      prefixosPreferenciais: ['19059090', '190520', '1806'],
      prefixosPenalizados: ['19059010', '19051000', '19054000'],
    };
  }

  return {
    conflito: false,
    prefixosPreferenciais: [],
    prefixosPenalizados: [],
  };
}

function resolverCapitulosPorAtividade(
  atividade?: string | null,
  cnaePrincipal?: string | null,
  cnaesSecundarios?: string[] | null
): string[] {
  const texto = normalize(
    [atividade || '', cnaePrincipal || '', ...(cnaesSecundarios || [])].join(' ')
  );
  const digits = [cnaePrincipal || '', ...(cnaesSecundarios || [])]
    .map((c) => String(c || '').replace(/\D/g, ''))
    .filter(Boolean);
  const temCnae = (prefs: string[]) => digits.some((d) => prefs.some((p) => d.startsWith(p)));

  const caps = new Set<string>();
  if (/\b(padaria|panific|confeitaria)\b/.test(texto) || temCnae(['1091', '4721'])) {
    ['19', '11', '04', '16', '21'].forEach((c) => caps.add(c));
  }
  if (/\b(rotisseri|restaurante|lanchonete|refeic|alimentac)\b/.test(texto) || temCnae(['5611', '5612', '5620'])) {
    ['16', '19', '20', '21', '22'].forEach((c) => caps.add(c));
  }
  if (/\b(acougue|frigorif|abate|aves|carnes)\b/.test(texto) || temCnae(['4722', '1011', '1012', '1013'])) {
    ['02', '16'].forEach((c) => caps.add(c));
  }
  if (/\b(supermercado|minimercado|mercearia|varejista\s+de\s+mercadorias)\b/.test(texto) || temCnae(['4711', '4712'])) {
    ['02', '04', '07', '09', '10', '15', '16', '19', '20', '21', '22'].forEach((c) => caps.add(c));
  }
  if (/\b(construc|ferrag|eletric|hidraulic|tintas)\b/.test(texto) || temCnae(['4744', '4742', '4741'])) {
    ['25', '32', '39', '68', '69', '72', '73', '83', '84', '85'].forEach((c) => caps.add(c));
  }
  if (/\b(farmac|drogaria|medicament)\b/.test(texto) || temCnae(['4771', '4644'])) {
    ['30', '33'].forEach((c) => caps.add(c));
  }
  if (/\b(informatica|computad|eletronic|tecnologia)\b/.test(texto) || temCnae(['4751', '4651', '4752'])) {
    ['84', '85'].forEach((c) => caps.add(c));
  }
  return Array.from(caps);
}

function normalizarRegimeEntrada(regime: string, modalidadeSimples?: string | null): {
  chave: 'simples_tradicional' | 'simples_hibrido' | 'presumido' | 'real';
  ehSimples: boolean;
  ehSimplesTradicional: boolean;
} {
  const norm = String(regime || 'presumido')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const mod = String(modalidadeSimples || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  if (norm === 'simples_hibrido' || norm === 'sn_hibrido' || (norm.includes('simples') && mod === 'hibrido')) {
    return { chave: 'simples_hibrido', ehSimples: true, ehSimplesTradicional: false };
  }
  if (
    norm === 'simples' ||
    norm === 'simples_nacional' ||
    norm === 'sn' ||
    norm === 'mei'
  ) {
    return { chave: 'simples_tradicional', ehSimples: true, ehSimplesTradicional: true };
  }
  if (norm === 'real' || norm === 'lr' || norm === 'lucro_real') {
    return { chave: 'real', ehSimples: false, ehSimplesTradicional: false };
  }
  return { chave: 'presumido', ehSimples: false, ehSimplesTradicional: false };
}

function gerarOpcoesIbsCbs(
  ncm8: string,
  regimeInfo: ReturnType<typeof normalizarRegimeEntrada>,
  reformaOverride?: Reforma | null
): OpcaoIbsCbsSugerida[] {
  if (regimeInfo.ehSimplesTradicional) {
    return [
      {
        cstIbsCbs: '410',
        cClassTrib: '',
        descricao:
          'Simples Nacional Tradicional (LC 123/2006): dispensado do destaque de IBS/CBS na transição; recolhimento unificado no DAS.',
        reducaoPct: 0,
        requerConfirmacaoManual: true,
        observacaoRegime:
          'Sem atribuição automática de 000001 (DEP-6). Caso o contribuinte opte pelo Simples Híbrido, selecione manualmente a classificação aplicável.',
      },
    ];
  }

  const opcoes: OpcaoIbsCbsSugerida[] = [];
  const adicionados = new Set<string>();
  const overrideMap = reformaOverride?.classificacoes?.length
    ? new Map(reformaOverride.classificacoes.map((c) => [String(c.c).padStart(6, '0'), c]))
    : null;
  const addOficial = (codigo6: string, requerConfirmacaoManual: boolean, obs?: string) => {
    if (adicionados.has(codigo6)) return;
    const rawEntry = overrideMap?.get(codigo6) ?? obterClassTribOficial(codigo6);
    if (!rawEntry) return;
    const entry = {
      c: rawEntry.c,
      cst: rawEntry.cst,
      cn: rawEntry.cn,
      d: rawEntry.d,
      ta: rawEntry.ta,
      tt: rawEntry.tt || '',
      red: rawEntry.red,
    };
    const cst3 = normalizarCstIbsCbs(entry.cst, entry.c);
    if (!cst3) return;
    adicionados.add(codigo6);
    opcoes.push({
      cstIbsCbs: cst3,
      cClassTrib: entry.c,
      descricao: `${entry.tt} — ${entry.d}`,
      reducaoPct: extrairReducaoOficialClassTrib(entry),
      requerConfirmacaoManual,
      ...(obs ? { observacaoRegime: obs } : {}),
    });
  };

  const mapOficial = buscarClassTribPorNcmOficial(ncm8);
  if (mapOficial) {
    addOficial(
      mapOficial.cClassTrib,
      true,
      mapOficial.observacaoNormativa || 'Mapeamento oficial LC 214/2025 — confirmar subitem legal.'
    );
  }

  const cap = ncm8.slice(0, 2);
  const ehAlimentoPotencial = ['02', '04', '07', '08', '09', '10', '11', '15', '16', '19', '20', '21'].includes(cap);
  if (ehAlimentoPotencial) {
    const candidatoCestaAnexoI =
      ['02', '04', '07', '09', '10', '11', '15'].includes(cap) || ncm8.startsWith('190590');
    if (candidatoCestaAnexoI) {
      addOficial(
        '200003',
        true,
        'DEP-6: verificar enquadramento literal na lista do Anexo I da LC 214/2025 (Cesta Básica Nacional).'
      );
    }
    addOficial(
      '200034',
      true,
      'DEP-6: verificar se o item integra a lista específica de alimentos com redução de 60% (Anexo VII LC 214/2025).'
    );
  }

  addOficial(
    '000001',
    true,
    'DEP-6: tributação integral padrão (confirmar apenas se não aplicável redução/alíquota zero).'
  );

  return opcoes;
}

function sugerirCbenefPorCandidato(
  cstSaida: string,
  ncm8: string,
  data: string
): string {
  if (!cstSaida || cstSaida.length === 3 || CSTS_BLOQUEADOS_CBENEF.has(cstSaida)) {
    return 'SEM_CBENEF';
  }
  const cb = resolverCbenefPr({
    cst: cstSaida,
    ncm: ncm8,
    dataFatoGerador: data,
  });
  return cb.valido ? cb.cBenef : 'SEM_CBENEF';
}

/**
 * Gera sugestões determinísticas ranqueadas de NCM e parâmetros fiscais filtrados
 * por atividade/CNAE, regime tributário, descrição e UF/operação (zero LLM).
 */
export function gerarSugestoesClassificacaoDeterministica(
  entrada: EntradaSugestorClassificacao,
  ds: Dataset
): ResultadoSugestorClassificacao {
  const descLimpa = String(entrada.descricao || '').trim();
  const descNorm = normalize(descLimpa);
  const ncmAtualNorm = normalizeNcm(entrada.ncmAtual || '');
  const ufOrigem = String(entrada.ufOrigem || 'PR').trim().toUpperCase().slice(0, 2) || 'PR';
  const ufDestino = String(entrada.ufDestino || ufOrigem).trim().toUpperCase().slice(0, 2) || ufOrigem;
  const interna = ufOrigem === ufDestino;
  const data = entrada.dataFatoGerador || `${entrada.anoCalendario || 2026}-06-01`;
  const limite = Math.max(3, Math.min(5, entrada.limiteCandidatos ?? 5));

  const idx = obterIndiceDataset(ds);
  const regimeInfo = normalizarRegimeEntrada(entrada.regimeTributario, entrada.modalidadeSimples);
  const capitulosAtividade = resolverCapitulosPorAtividade(
    entrada.atividade,
    entrada.cnaePrincipal,
    entrada.cnaesSecundarios
  );
  const conflito = detectarConflitoNaturezaPreparo(descLimpa, ncmAtualNorm);

  const cls = classify(descLimpa, ds, { top: 18 });
  const topRgi1D8 = cls.candidates[0]?.rec.d8;
  const q = cls.query || parseQuery(descLimpa, ds);
  const armadilhas = armadilhasAplicaveis(q, ds);

  // Pool de pontuação combinada
  const pool = new Map<string, {
    rec: Record8;
    score: number;
    evidencias: string[];
    alertaConflito?: string;
    ponderacaoAtividade?: string;
  }>();

  const garantirEntrada = (rec: Record8, scoreInicial: number, evidenciasIniciais: string[]) => {
    let item = pool.get(rec.d8);
    if (!item) {
      item = { rec, score: scoreInicial, evidencias: [...evidenciasIniciais] };
      pool.set(rec.d8, item);
    } else {
      item.score = Math.max(item.score, scoreInicial);
      for (const e of evidenciasIniciais) {
        if (!item.evidencias.includes(e)) item.evidencias.push(e);
      }
    }
    return item;
  };

  for (let i = 0; i < cls.candidates.length; i++) {
    const c: Candidate = cls.candidates[i];
    const termos = c.matched.slice(0, 3).map((m) => m.term);
    const ev: string[] = [
      termos.length > 0
        ? `RGI 1/6 (NESH): correspondência direta pelos termos ${termos.join(', ')}.`
        : 'RGI 1/6: correspondência hierárquica na Tabela NCM vigente.',
    ];
    if (c.rec.d8 === topRgi1D8) {
      ev.push('Candidato dominante pela RGI 1 no motor lexical.');
    }
    garantirEntrada(c.rec, c.score, ev);
  }

  // Injeção determinística por conflito de natureza/preparo sobre o próprio dataset
  if (conflito.prefixosPreferenciais.length > 0) {
    const boostedPref = new Set<string>();
    let prioridadePref = 0;
    for (const pref of conflito.prefixosPreferenciais) {
      const listaBruta = pref.length >= 6
        ? idx.byPrefix6.get(pref.slice(0, 6)) || []
        : pref.length === 4
        ? idx.byPrefix4.get(pref) || []
        : [];
      const lista = pref.length > 6
        ? listaBruta.filter((rec) => rec.d8.startsWith(pref))
        : listaBruta;
      for (const rec of lista) {
        if (boostedPref.has(rec.d8)) continue;
        if (conflito.prefixosPenalizados.some((p) => rec.d8.startsWith(p))) continue;
        boostedPref.add(rec.d8);
        let bonus = 140 - prioridadePref * 15;
        // Para frango assado/cozido, priorizar subitem cozido (16023220) acima de não cozidas (16023210)
        if (conflito.tipo === 'carne_preparada_cap16') {
          const descRec = normalize(rec.desc);
          if (descRec.includes('cozid') && !descRec.includes('nao cozid')) bonus += 35;
          else if (descRec.includes('nao cozid')) bonus -= 20;
          else if (rec.gen === 1) bonus -= 5;
        }
        // Para pão francês, priorizar 1905.90.90 ("Outros") frente ao genérico 1905.90.10
        if (conflito.tipo === 'pao_frances_vs_forma' && rec.d8 === '19059090') {
          bonus += 45;
        }
        const entry = garantirEntrada(rec, bonus, [
          conflito.motivo || 'Reclassificação determinística pela natureza e grau de preparo (RGI 1 + NESH).',
        ]);
        entry.score = Math.max(entry.score + 40, bonus);
        if (conflito.motivo) entry.alertaConflito = conflito.motivo;
      }
      prioridadePref++;
    }
  }

  // Garante inclusão do NCM atual (se válido no dataset) para transparência comparativa, mas penalizado se houver conflito
  if (ncmAtualNorm.length === 8) {
    const recAtual = ds.byD8.get(ncmAtualNorm);
    if (recAtual) {
      const entryAtual = garantirEntrada(recAtual, 30, [
        `NCM informado atualmente no documento/cadastro (${fmtCode(ncmAtualNorm)}).`,
      ]);
      if (conflito.conflito && conflito.prefixosPenalizados.some((p) => ncmAtualNorm.startsWith(p))) {
        entryAtual.score = Math.max(1, entryAtual.score - 90);
        if (conflito.motivo) entryAtual.alertaConflito = conflito.motivo;
      }
    }
  }

  // Ponderação suave por atividade/CNAE (nunca oculta o dominante da RGI 1)
  for (const item of pool.values()) {
    const cap = item.rec.d8.slice(0, 2);
    if (conflito.prefixosPenalizados.some((p) => item.rec.d8.startsWith(p))) {
      item.score = Math.max(1, item.score - 60);
    }
    if (capitulosAtividade.length > 0 && capitulosAtividade.includes(cap)) {
      item.score += 8;
      item.ponderacaoAtividade = `Alinhado ao capítulo ${cap} esperado para a atividade/CNAE informada.`;
    }
    if (item.rec.d8 === topRgi1D8 && !conflito.prefixosPenalizados.some((p) => item.rec.d8.startsWith(p))) {
      item.score += 6;
    }
  }

  for (const arm of armadilhas) {
    for (const cNcm of arm.candidatos || []) {
      const d8Arm = normalizeNcm(cNcm);
      const item = pool.get(d8Arm);
      if (item) {
        item.score += 12;
        item.evidencias.push(`Armadilha normativa (${arm.titulo}): ${arm.fonte}.`);
      }
    }
  }

  const ordenados = Array.from(pool.values()).sort(
    (a, b) => b.score - a.score || a.rec.d8.localeCompare(b.rec.d8)
  );

  // Preserva o candidato dominante da RGI 1 no resultado quando não penalizado por conflito de natureza
  const selecionados = ordenados.slice(0, limite);
  if (
    topRgi1D8 &&
    !conflito.prefixosPenalizados.some((p) => topRgi1D8.startsWith(p)) &&
    !selecionados.some((s) => s.rec.d8 === topRgi1D8)
  ) {
    const rgiItem = pool.get(topRgi1D8);
    if (rgiItem && selecionados.length >= limite) {
      selecionados[selecionados.length - 1] = rgiItem;
    }
  }

  const maxScore = Math.max(1, selecionados[0]?.score ?? 1);
  const candidatos: SugestaoClassificacaoCandidato[] = selecionados.map((item, pos) => {
    const d8 = item.rec.d8;
    const aliqPr = resolverAliquotaPrBitemporal(d8, data);
    const cestEntrada =
      d8 === '19059090' && !/salgadinho|biscoito|bolacha|torrada/i.test(descLimpa)
        ? undefined
        : item.rec.cest?.[0];
    const exclusao = verificarExclusaoStPr(d8, cestEntrada, data);
    const mvaRes = consultarMvaStPr({ ncm: d8, cest: cestEntrada, dataFatoGerador: data });

    const statusStPr: AliquotasVigentesDePara['stStatus'] = aliqPr.ehCombustivelMonofasico
      ? 'MONOFASICO_AD_REM'
      : exclusao.excluidoDaSt
      ? 'EXCLUIDO_ST_PR'
      : mvaRes.sujeitoSt
      ? 'SUJEITO_ST'
      : 'NAO_APLICAVEL';

    const temSt = statusStPr === 'SUJEITO_ST';
    const ssotCand = resolverTributacaoSaida({
      ncm: d8,
      descricao: descLimpa,
      regime: entrada.regimeTributario,
      crt: entrada.crt,
      ufOrigem,
      ufDestino,
      operacao: interna ? 'interna' : 'interestadual',
      finalidade: entrada.finalidade,
      producaoPropria: entrada.producaoPropria,
      destinatarioContribuinte: entrada.destinatarioContribuinte ?? true,
      temSt,
      empresaSubstitutaSt: entrada.empresaSubstitutaSt,
      anoBase: entrada.anoCalendario || Number(data.slice(0, 4)) || 2026,
    });
    const cfopSaidaSugerido = ssotCand.cfop;
    const cstCsosnSaidaSugerido = ssotCand.cstOuCsosnIcms;

    const cBenefSugerido = sugerirCbenefPorCandidato(cstCsosnSaidaSugerido, d8, data);
    const cestSugerido =
      exclusao.excluidoDaSt || aliqPr.ehCombustivelMonofasico || (d8 === '19059090' && !temSt)
        ? null
        : mvaRes.cestTabela || cestEntrada || null;

    const opcoesIbsCbs = gerarOpcoesIbsCbs(d8, regimeInfo, entrada.reforma);
    const requerConfirmacaoManual =
      opcoesIbsCbs.some((o) => o.requerConfirmacaoManual) ||
      Boolean(aliqPr.requerConferenciaNormativa) ||
      Boolean(item.alertaConflito);

    const evidencias = [...item.evidencias];
    if (d8 === '19059090' || (d8 === '19059010' && conflito.tipo === 'pao_frances_vs_forma')) {
      const notaPao =
        'Diferenciar pão comum/francês (cesta básica / 1905.90.90) de pão de forma (1905.90.10) e salgadinhos com ST (CEST 17.031.00).';
      if (!evidencias.includes(notaPao)) evidencias.push(notaPao);
    }
    if (aliqPr.motivoConferenciaNormativa) {
      evidencias.push(aliqPr.motivoConferenciaNormativa);
    }

    const hierarquiaNcm = describePath(ds, item.rec).map(
      (p) => `${fmtCode(p.code)} — ${p.desc}`
    );
    const scoreAderencia = Math.max(
      1,
      Math.min(99, Math.round((item.score / maxScore) * 95))
    );

    return {
      rank: pos + 1,
      ncm: d8,
      ncmFormatado: fmtCode(d8),
      descricaoOficialNcm: item.rec.desc,
      hierarquiaNcm,
      scoreAderencia,
      evidenciaLegal: Array.from(new Set(evidencias)),
      ...(item.alertaConflito ? { alertaConflitoNatureza: item.alertaConflito } : {}),
      ...(item.ponderacaoAtividade ? { ponderacaoAtividadeAplicada: item.ponderacaoAtividade } : {}),
      cestSugerido,
      statusStPr,
      ...(exclusao.decreto ? { decretoExclusaoSt: exclusao.decreto } : {}),
      cfopSaidaSugerido,
      cstCsosnSaidaSugerido,
      cBenefSugerido,
      aliquotaIcmsPrBase: aliqPr.aliquotaBasePct,
      fecopPct: aliqPr.fecopPct,
      mvaOriginalPct: mvaRes.mvaOriginalPct,
      opcoesIbsCbs,
      requerConfirmacaoManual,
    };
  });

  return {
    descricaoNormalizada: descNorm,
    ncmAtualNormalizado: ncmAtualNorm,
    conflitoNaturezaDetectado: conflito.conflito,
    ...(conflito.motivo ? { motivoConflitoNatureza: conflito.motivo } : {}),
    capitulosAtividade,
    candidatos,
  };
}
