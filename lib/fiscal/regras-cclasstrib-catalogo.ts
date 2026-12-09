/**
 * Módulo-folha 100% isomórfico (DEP-1) de consulta e validação estrutural dos
 * 3 catálogos versionados v4 (Regras cClassTrib LC 214/25, Cobertura Multidimensional e Precedência Normativa).
 * ZERO imports de node:fs, node:path ou node:crypto.
 */

import regrasRaw from '../../rules/regras-cclasstrib-lc214.json';
import coberturaRaw from '../../rules/cobertura-regras-lc214.json';
import precedenciaRaw from '../../rules/precedencia-normativa.json';
import {
  validarNoCondicaoLogica,
  type CatalogoCoberturaMultidimensionalV4,
  type CatalogoPrecedenciaNormativaV4,
  type CatalogoRegrasCClassTribV4,
  type CategoriaRegraCClassTrib,
  type EntradaCoberturaMultidimensional,
  type RegraCClassTribV4,
  type TributoCobertura,
  type VigenciaBitemporal,
} from '../types/enquadramento-trivalente';

const catalogoRegras = regrasRaw as unknown as CatalogoRegrasCClassTribV4;
const catalogoCobertura = coberturaRaw as unknown as CatalogoCoberturaMultidimensionalV4;
const catalogoPrecedencia = precedenciaRaw as unknown as CatalogoPrecedenciaNormativaV4;

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function normalizarDataIso(dataFato?: string | null): string {
  const s = String(dataFato ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return '2027-01-01';
}

export function regraVigenteNaData(vigencia: VigenciaBitemporal, dataIso: string): boolean {
  const ref = normalizarDataIso(dataIso);
  if (vigencia.validFrom && ref < vigencia.validFrom) return false;
  if (vigencia.validTo && ref > vigencia.validTo) return false;
  return true;
}

export function obterCatalogoRegrasV4(): {
  regras: CatalogoRegrasCClassTribV4;
  cobertura: CatalogoCoberturaMultidimensionalV4;
  precedencia: CatalogoPrecedenciaNormativaV4;
} {
  return {
    regras: catalogoRegras,
    cobertura: catalogoCobertura,
    precedencia: catalogoPrecedencia,
  };
}

/**
 * Busca regras vigentes por abrangência NCM, data do fato gerador, natureza da operação e Ex-TIPI.
 * Regras de Natureza da Operação vêm ordenadas antes de Benefício de Produto e Residual.
 */
export function buscarRegrasVigentesPorAbrangencia(
  ncm: string,
  dataFato: string,
  naturezaOperacao?: string,
  exTipi?: string | null
): RegraCClassTribV4[] {
  const ncmLimpo = limparDigitos(ncm);
  const dataIso = normalizarDataIso(dataFato);
  const natNorm = String(naturezaOperacao ?? '').trim().toUpperCase();
  const exNorm = String(exTipi ?? '').trim();

  const elegiveis = catalogoRegras.regras.filter((regra) => {
    if (regra.estadoPublicacao !== 'PUBLICADA') return false;
    if (!regraVigenteNaData(regra.vigencia, dataIso)) return false;

    if (regra.exclusoesNcm?.some((excl) => ncmLimpo.startsWith(limparDigitos(excl)))) {
      return false;
    }

    if (regra.exTipiPermitidas && regra.exTipiPermitidas.length > 0) {
      if (!exNorm || !regra.exTipiPermitidas.includes(exNorm)) return false;
    }

    if (regra.categoria === 'NATUREZA_OPERACAO') {
      const natMatch =
        Array.isArray(regra.naturezasOperacao) &&
        natNorm.length > 0 &&
        regra.naturezasOperacao.includes(natNorm);
      if (!natMatch) return false;
      if (regra.prefixosNcm.length > 0) {
        return regra.prefixosNcm.some((p) => ncmLimpo.startsWith(limparDigitos(p)));
      }
      return true;
    }

    if (regra.categoria === 'RESIDUAL_INTEGRAL') {
      return true;
    }

    if (regra.prefixosNcm.length === 0) return false;
    return regra.prefixosNcm.some((p) => ncmLimpo.startsWith(limparDigitos(p)));
  });

  return [...elegiveis].sort((a, b) => a.prioridadeAvaliacao - b.prioridadeAvaliacao);
}

export interface ContextoCoberturaMultidimensional {
  tributo?: TributoCobertura;
  jurisdicao?: string;
  ncmOuNbs: string;
  exTipi?: string | null;
  naturezaOperacao?: string;
  regimeDestinatario?: string;
  dataFato?: string;
}

/**
 * Consulta a matriz multidimensional de cobertura antes de autorizar fallback residual 000/000001.
 * Prioriza o prefixo NCM/NBS mais específico (maior comprimento).
 */
export function consultarCoberturaMultidimensional(
  contexto: ContextoCoberturaMultidimensional
): EntradaCoberturaMultidimensional {
  const ncmLimpo = limparDigitos(contexto.ncmOuNbs);
  const tributoAlvo: TributoCobertura = contexto.tributo || 'IBS_CBS';
  const jurisdicaoAlvo = String(contexto.jurisdicao || 'BR').toUpperCase();
  const dataIso = normalizarDataIso(contexto.dataFato);
  const natAlvo = String(contexto.naturezaOperacao || '*').toUpperCase();
  const regAlvo = String(contexto.regimeDestinatario || '*').toUpperCase();
  const exAlvo = contexto.exTipi ?? null;

  const candidatas = catalogoCobertura.coberturas
    .filter((entry) => {
      if (entry.tributo !== tributoAlvo) return false;
      if (entry.jurisdicao !== jurisdicaoAlvo && entry.jurisdicao !== '*') return false;
      if (!regraVigenteNaData(entry.vigencia, dataIso)) return false;
      if (entry.exTipi && entry.exTipi !== exAlvo) return false;
      if (entry.naturezaOperacao !== '*' && entry.naturezaOperacao !== natAlvo) return false;
      if (
        !entry.regimesDestinatario.includes('*') &&
        !entry.regimesDestinatario.map((r) => r.toUpperCase()).includes(regAlvo)
      ) {
        return false;
      }
      const pref = limparDigitos(entry.prefixoNcmOuNbs);
      return pref.length > 0 && ncmLimpo.startsWith(pref);
    })
    .sort((a, b) => limparDigitos(b.prefixoNcmOuNbs).length - limparDigitos(a.prefixoNcmOuNbs).length);

  if (candidatas.length > 0) {
    return candidatas[0];
  }

  return {
    id: `COB-FALLBACK-SEM-${ncmLimpo || '0000'}`,
    tributo: tributoAlvo,
    jurisdicao: jurisdicaoAlvo,
    prefixoNcmOuNbs: ncmLimpo || '0000',
    exTipi: exAlvo,
    naturezaOperacao: natAlvo,
    regimesDestinatario: [regAlvo],
    vigencia: {
      validFrom: '2026-10-01',
      validTo: null,
      systemFrom: '2026-12-08',
      systemTo: null,
    },
    nivel: 'SEM_COBERTURA',
    anexosPesquisados: [],
    revisadoPor: 'SISTEMA',
    revisadoEm: '2026-12-08',
  };
}

export interface CandidatoPrecedenciaV4 {
  cClassTrib: string;
  cst: string;
  reducaoPct: number;
  categoria: CategoriaRegraCClassTrib;
}

export interface ResultadoPrecedenciaNormativaV4 {
  vencedor: CandidatoPrecedenciaV4 | null;
  requerRevisao: boolean;
  regraAplicadaId: string | null;
  motivo: string;
  candidatosEmpatados: CandidatoPrecedenciaV4[];
}

/**
 * Resolve composição e precedência normativa conforme Art. 7º-A da LC 214/2025 e catálogo versionado.
 */
export function resolverPrecedenciaNormativa(
  candidatos: CandidatoPrecedenciaV4[]
): ResultadoPrecedenciaNormativaV4 {
  if (!Array.isArray(candidatos) || candidatos.length === 0) {
    return {
      vencedor: null,
      requerRevisao: true,
      regraAplicadaId: null,
      motivo: 'Nenhum candidato normativo informado.',
      candidatosEmpatados: [],
    };
  }

  if (candidatos.length === 1) {
    return {
      vencedor: candidatos[0],
      requerRevisao: false,
      regraAplicadaId: null,
      motivo: 'Candidato único sem concorrência normativa.',
      candidatosEmpatados: [],
    };
  }

  // 1. Natureza da operação precede benefícios de produto e residual
  const naturezas = candidatos.filter((c) => c.categoria === 'NATUREZA_OPERACAO');
  if (naturezas.length > 0) {
    const ordenadosNat = [...naturezas].sort((a, b) => b.reducaoPct - a.reducaoPct);
    const regraNat = catalogoPrecedencia.regrasPrecedencia.find((r) => r.id === 'PREC-01-NATUREZA-SOBRE-PRODUTO');
    return {
      vencedor: ordenadosNat[0],
      requerRevisao: ordenadosNat.length > 1,
      regraAplicadaId: regraNat?.id || 'PREC-01-NATUREZA-SOBRE-PRODUTO',
      motivo: regraNat?.fundamentoLegal || 'Natureza da operação precede benefícios por produto.',
      candidatosEmpatados: ordenadosNat.length > 1 ? ordenadosNat : [],
    };
  }

  // 2. Descarta residual se houver benefício específico de produto
  const beneficios = candidatos.filter((c) => c.categoria === 'BENEFICIO_PRODUTO');
  const pool = beneficios.length > 0 ? beneficios : candidatos;

  // 3. Art. 7º-A LC 214/2025 — Maior redução vence (ex.: 100% > 60%)
  const maiorReducao = Math.max(...pool.map((c) => c.reducaoPct));
  const empatadosMaior = pool.filter((c) => c.reducaoPct === maiorReducao);

  if (empatadosMaior.length === 1) {
    const regraArt7A = catalogoPrecedencia.regrasPrecedencia.find((r) => r.id === 'PREC-02-ART7A-MAIOR-REDUCAO');
    return {
      vencedor: empatadosMaior[0],
      requerRevisao: false,
      regraAplicadaId: regraArt7A?.id || 'PREC-02-ART7A-MAIOR-REDUCAO',
      motivo: regraArt7A?.fundamentoLegal || 'Art. 7º-A LC 214/2025: aplicada a hipótese de maior redução.',
      candidatosEmpatados: [],
    };
  }

  // 4. Verifica regra explícita de REVISAO_OBRIGATORIA para empates (ex.: 200009 x 200010 ou 200003 x 200014)
  const codigosEmpate = new Set(empatadosMaior.map((c) => c.cClassTrib));
  const regraEmpate = catalogoPrecedencia.regrasPrecedencia.find(
    (r) =>
      r.relacao === 'REVISAO_OBRIGATORIA' &&
      r.ordemCstOuInstituto.every((cod) => codigosEmpate.has(cod))
  );

  return {
    vencedor: null,
    requerRevisao: true,
    regraAplicadaId: regraEmpate?.id || 'EMPATE_SEM_DESEMPATE_OFICIAL',
    motivo:
      regraEmpate?.fundamentoLegal ||
      'Empate entre múltiplas hipóteses de mesma redução sem precedência oficial expressa.',
    candidatosEmpatados: empatadosMaior,
  };
}

export interface ReformaOficialMinimal {
  classificacoes: Array<{
    c: string;
    cst: string;
    tt?: string;
    df?: string[];
  }>;
}

function inferirReducaoOficialReforma(tt?: string): number | null {
  const s = String(tt ?? '').toLowerCase();
  if (s.includes('alíquota zero')) return 100;
  if (s.includes('reduzida em 60%')) return 60;
  if (s.includes('reduzida em 30%')) return 30;
  if (s.includes('diferimento com redução')) return 60;
  if (s.includes('tributação integral') || s.includes('imunidade') || s.includes('suspensão') || s.includes('diferimento') || s.includes('monofásica')) {
    return 0;
  }
  return null;
}

function prefixoExisteEmNcmMapa(
  prefixo: string,
  ncmMapa: Set<string> | Record<string, unknown>
): boolean {
  const limpo = limparDigitos(prefixo);
  if (!limpo) return false;
  if (ncmMapa instanceof Set) {
    if (ncmMapa.has(limpo)) return true;
    for (const k of ncmMapa) {
      if (k.startsWith(limpo)) return true;
    }
    return false;
  }
  if (Object.prototype.hasOwnProperty.call(ncmMapa, limpo)) return true;
  return Object.keys(ncmMapa).some((k) => k.startsWith(limpo));
}

/**
 * Valida estruturalmente os 3 catálogos v4 contra public/data/reforma.json e mapa de NCMs/hierarquia.
 */
export function validarIntegridadeCatalogosV4(
  reformaJson: ReformaOficialMinimal,
  ncmMapa: Set<string> | Record<string, unknown>
): string[] {
  const erros: string[] = [];
  const reformaMap = new Map(reformaJson.classificacoes.map((item) => [item.c, item]));

  if (catalogoRegras.meta.estadoPublicacao !== 'PUBLICADA') {
    erros.push('Catálogo de regras não está no estado PUBLICADA');
  }
  if (!catalogoRegras.meta.hashSha256 || catalogoRegras.meta.hashSha256.length !== 64) {
    erros.push('Catálogo de regras sem hashSha256 válido');
  }
  if (!catalogoCobertura.meta.hashSha256 || catalogoCobertura.meta.hashSha256.length !== 64) {
    erros.push('Catálogo de cobertura sem hashSha256 válido');
  }
  if (!catalogoPrecedencia.meta.hashSha256 || catalogoPrecedencia.meta.hashSha256.length !== 64) {
    erros.push('Catálogo de precedência sem hashSha256 válido');
  }

  for (const regra of catalogoRegras.regras) {
    const errosArvore = validarNoCondicaoLogica(regra.condicoes, `regra[${regra.id}]`);
    erros.push(...errosArvore);

    const oficial = reformaMap.get(regra.cClassTrib);
    if (!oficial) {
      erros.push(`Regra ${regra.id}: cClassTrib ${regra.cClassTrib} inexistente em reforma.json`);
      continue;
    }
    if (oficial.cst !== regra.cst) {
      erros.push(`Regra ${regra.id}: CST ${regra.cst} diverge de ${oficial.cst} em reforma.json`);
    }
    const redOficial = inferirReducaoOficialReforma(oficial.tt);
    if (redOficial !== null && redOficial !== regra.reducaoPct) {
      erros.push(`Regra ${regra.id}: reducaoPct ${regra.reducaoPct}% diverge de ${redOficial}% (${oficial.tt})`);
    }
    if (Array.isArray(oficial.df)) {
      for (const modelo of regra.modelosDfePermitidos) {
        if (!oficial.df.includes(modelo)) {
          erros.push(`Regra ${regra.id}: modelo DF-e "${modelo}" não listado em df[] de ${regra.cClassTrib}`);
        }
      }
    }

    for (const pref of regra.prefixosNcm) {
      if (!prefixoExisteEmNcmMapa(pref, ncmMapa)) {
        erros.push(`Regra ${regra.id}: prefixo NCM "${pref}" inexistente em ncm/hierarquia`);
      }
    }
    for (const excl of regra.exclusoesNcm || []) {
      if (!prefixoExisteEmNcmMapa(excl, ncmMapa)) {
        erros.push(`Regra ${regra.id}: exclusão NCM "${excl}" inexistente em ncm/hierarquia`);
      }
    }
  }

  for (const cob of catalogoCobertura.coberturas) {
    if (!prefixoExisteEmNcmMapa(cob.prefixoNcmOuNbs, ncmMapa)) {
      erros.push(`Cobertura ${cob.id}: prefixo NCM "${cob.prefixoNcmOuNbs}" inexistente em ncm/hierarquia`);
    }
  }

  for (const prec of catalogoPrecedencia.regrasPrecedencia) {
    for (const codigo of prec.ordemCstOuInstituto || []) {
      if (/^\d{6}$/.test(codigo) && !reformaMap.has(codigo)) {
        erros.push(`Precedência ${prec.id}: cClassTrib "${codigo}" inexistente em reforma.json`);
      }
    }
  }

  return erros;
}
