/**
 * Motor de Composição e Precedência Normativa — Etapa E3 (100% isomórfico DEP-1)
 * Consome rules/precedencia-normativa.json via loader isomórfico.
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import {
  obterCatalogoRegrasV4,
  regraVigenteNaData,
} from './regras-cclasstrib-catalogo';
import type {
  HipoteseElegivelComposicao,
  PassoTrilhaPrecedencia,
  RegraComposicaoNormativa,
  ResultadoComposicaoNormativa,
} from '../types/enquadramento-trivalente';

export interface OpcoesComposicaoNormativa {
  regrasPrecedenciaExtras?: RegraComposicaoNormativa[];
}

const PRIORIDADE_CATEGORIA: Record<string, number> = {
  NATUREZA_OPERACAO: 1,
  BENEFICIO_PRODUTO: 2,
  RESIDUAL_INTEGRAL: 3,
};

function calcularReducaoCumulativaPercentual(reducoes: number[]): number {
  let fatorResidual = new DecimalHalfEven(1);
  for (const r of reducoes) {
    const pct = new DecimalHalfEven(Math.min(100, Math.max(0, r))).dividedBy(100);
    fatorResidual = fatorResidual.times(new DecimalHalfEven(1).minus(pct));
  }
  const reducaoTotal = new DecimalHalfEven(1).minus(fatorResidual).times(100);
  return Number(reducaoTotal.toDecimalPlaces(2).toNumber());
}

/**
 * Compõe múltiplas hipóteses jurídicas elegíveis ('V') observando estritamente
 * `rules/precedencia-normativa.json` e Art. 7º-A da LC 214/2025 (pós-LC 227/2026).
 * Nunca inventa desempate por ordem de array quando não há regra normativa publicada.
 */
export function comporHipoteseElegiveis(
  elegiveis: HipoteseElegivelComposicao[],
  dataFato: string,
  opcoes?: OpcoesComposicaoNormativa
): ResultadoComposicaoNormativa {
  const trilhaPrecedencia: PassoTrilhaPrecedencia[] = [];

  if (!Array.isArray(elegiveis) || elegiveis.length === 0) {
    return {
      decisao: 'REVISAO',
      vencedora: null,
      hipotesesCompostas: [],
      conflitantes: [],
      reducaoEfetivaPct: 0,
      trilhaPrecedencia,
      motivo: 'Nenhuma hipótese elegível informada para composição normativa.',
    };
  }

  if (elegiveis.length === 1) {
    const unica = elegiveis[0];
    return {
      decisao: 'DEFINIDA',
      vencedora: unica,
      hipotesesCompostas: [unica],
      conflitantes: [],
      reducaoEfetivaPct: unica.reducaoPct,
      trilhaPrecedencia,
      motivo: `Hipótese única elegível (${unica.cClassTrib}).`,
    };
  }

  const { precedencia } = obterCatalogoRegrasV4();
  const regrasAtivas = [
    ...precedencia.regrasPrecedencia,
    ...(opcoes?.regrasPrecedenciaExtras ?? []),
  ].filter((r) => regraVigenteNaData(r.vigencia, dataFato));

  // 1. Verifica regras explícitas de COEXISTENTE ou CUMULATIVA_AUTORIZADA
  const codigosSet = new Set(elegiveis.map((e) => e.cClassTrib));
  const cstsSet = new Set(elegiveis.map((e) => e.cst));
  const regraCumulativa = regrasAtivas.find(
    (r) =>
      (r.relacao === 'COEXISTENTE' || r.relacao === 'CUMULATIVA_AUTORIZADA') &&
      r.permiteCumulacao &&
      r.ordemCstOuInstituto.every((item) => codigosSet.has(item) || cstsSet.has(item))
  );

  if (regraCumulativa) {
    const envolvidas = elegiveis.filter(
      (e) =>
        regraCumulativa.ordemCstOuInstituto.includes(e.cClassTrib) ||
        regraCumulativa.ordemCstOuInstituto.includes(e.cst)
    );
    const baseComposicao = envolvidas.length >= 2 ? envolvidas : elegiveis;
    const redEfetiva =
      regraCumulativa.relacao === 'CUMULATIVA_AUTORIZADA'
        ? calcularReducaoCumulativaPercentual(baseComposicao.map((h) => h.reducaoPct))
        : Math.max(...baseComposicao.map((h) => h.reducaoPct));

    trilhaPrecedencia.push({
      regraPrecedenciaId: regraCumulativa.id,
      relacao: regraCumulativa.relacao,
      dispositivo: regraCumulativa.dispositivo,
      motivo: regraCumulativa.fundamentoLegal,
      candidatasEnvolvidas: baseComposicao.map((b) => b.cClassTrib),
    });

    return {
      decisao: 'COMPOSTA',
      vencedora: baseComposicao[0],
      hipotesesCompostas: baseComposicao,
      conflitantes: [],
      reducaoEfetivaPct: redEfetiva,
      trilhaPrecedencia,
      motivo: `${regraCumulativa.relacao}: ${regraCumulativa.fundamentoLegal}`,
    };
  }

  // 2. EXCLUDENTE: Natureza da Operação > Benefício por Produto > Residual
  const menorPrioridadeCat = Math.min(
    ...elegiveis.map((e) => PRIORIDADE_CATEGORIA[e.categoria] ?? 99)
  );
  let pool = elegiveis.filter(
    (e) => (PRIORIDADE_CATEGORIA[e.categoria] ?? 99) === menorPrioridadeCat
  );

  if (pool.length < elegiveis.length) {
    const regraNat = regrasAtivas.find((r) => r.id === 'PREC-01-NATUREZA-SOBRE-PRODUTO');
    trilhaPrecedencia.push({
      regraPrecedenciaId: regraNat?.id || 'PREC-01-NATUREZA-SOBRE-PRODUTO',
      relacao: 'EXCLUDENTE',
      dispositivo: regraNat?.dispositivo || 'LC 214/2025, arts. 6º, 8º, 79, 82 e 172',
      motivo:
        regraNat?.fundamentoLegal ||
        'Hierarquia legal aplicada: Natureza da Operação > Benefício de Produto > Residual.',
      candidatasEnvolvidas: elegiveis.map((e) => e.cClassTrib),
    });

    if (pool.length === 1) {
      return {
        decisao: 'DEFINIDA',
        vencedora: pool[0],
        hipotesesCompostas: [pool[0]],
        conflitantes: [],
        reducaoEfetivaPct: pool[0].reducaoPct,
        trilhaPrecedencia,
        motivo: `Precedência hierárquica definida: ${pool[0].cClassTrib} prevalece.`,
      };
    }
  }

  // 3. Verifica regras explícitas de REVISAO_OBRIGATORIA antes ou em empate
  const codigosPool = new Set(pool.map((p) => p.cClassTrib));
  const regraRevisaoExplicita = regrasAtivas.find(
    (r) =>
      r.relacao === 'REVISAO_OBRIGATORIA' &&
      r.ordemCstOuInstituto.length >= 2 &&
      r.ordemCstOuInstituto.every((cod) => codigosPool.has(cod))
  );

  if (regraRevisaoExplicita) {
    const confl = pool.filter((p) => regraRevisaoExplicita.ordemCstOuInstituto.includes(p.cClassTrib));
    // Se houver hipótese de redução maior que todas as conflitantes (e diferente delas), MAIOR_REDUCAO ainda pode vencer,
    // caso contrário empate exige revisão obrigatória.
    const maxReducaoPool = Math.max(...pool.map((p) => p.reducaoPct));
    const maxConfl = Math.max(...confl.map((c) => c.reducaoPct));
    if (maxConfl >= maxReducaoPool) {
      trilhaPrecedencia.push({
        regraPrecedenciaId: regraRevisaoExplicita.id,
        relacao: 'REVISAO_OBRIGATORIA',
        dispositivo: regraRevisaoExplicita.dispositivo,
        motivo: regraRevisaoExplicita.fundamentoLegal,
        candidatasEnvolvidas: confl.map((c) => c.cClassTrib),
      });
      return {
        decisao: 'REVISAO',
        vencedora: null,
        hipotesesCompostas: [],
        conflitantes: confl,
        reducaoEfetivaPct: maxConfl,
        trilhaPrecedencia,
        motivo: regraRevisaoExplicita.fundamentoLegal,
      };
    }
  }

  // 4. MAIOR_REDUCAO (Art. 7º-A LC 214/2025)
  const maiorReducao = Math.max(...pool.map((p) => p.reducaoPct));
  const melhores = pool.filter((p) => p.reducaoPct === maiorReducao);
  const regraMaiorRed = regrasAtivas.find((r) => r.relacao === 'MAIOR_REDUCAO');

  if (melhores.length === 1 && regraMaiorRed) {
    trilhaPrecedencia.push({
      regraPrecedenciaId: regraMaiorRed.id,
      relacao: 'MAIOR_REDUCAO',
      dispositivo: regraMaiorRed.dispositivo,
      motivo: regraMaiorRed.fundamentoLegal,
      candidatasEnvolvidas: pool.map((p) => p.cClassTrib),
    });

    return {
      decisao: 'DEFINIDA',
      vencedora: melhores[0],
      hipotesesCompostas: [melhores[0]],
      conflitantes: [],
      reducaoEfetivaPct: melhores[0].reducaoPct,
      trilhaPrecedencia,
      motivo: `${regraMaiorRed.dispositivo}: ${melhores[0].cClassTrib} (${melhores[0].reducaoPct}%) vence por maior redução.`,
    };
  }

  // 5. Verifica se ordem explícita EXCLUDENTE (que não seja só CST genérico) desempata códigos específicos
  const regraExcludenteEspecifica = regrasAtivas.find(
    (r) =>
      r.relacao === 'EXCLUDENTE' &&
      !r.permiteCumulacao &&
      r.ordemCstOuInstituto.some((cod) => cod.length === 6 && codigosPool.has(cod))
  );

  if (regraExcludenteEspecifica) {
    for (const cod of regraExcludenteEspecifica.ordemCstOuInstituto) {
      const encontrado = melhores.find((m) => m.cClassTrib === cod);
      if (encontrado) {
        trilhaPrecedencia.push({
          regraPrecedenciaId: regraExcludenteEspecifica.id,
          relacao: 'EXCLUDENTE',
          dispositivo: regraExcludenteEspecifica.dispositivo,
          motivo: regraExcludenteEspecifica.fundamentoLegal,
          candidatasEnvolvidas: melhores.map((m) => m.cClassTrib),
        });
        return {
          decisao: 'DEFINIDA',
          vencedora: encontrado,
          hipotesesCompostas: [encontrado],
          conflitantes: [],
          reducaoEfetivaPct: encontrado.reducaoPct,
          trilhaPrecedencia,
          motivo: regraExcludenteEspecifica.fundamentoLegal,
        };
      }
    }
  }

  // 6. Ausência de regra de desempate publicada -> REVISAO obrigatória (jamais desempatar por ordem do array)
  trilhaPrecedencia.push({
    regraPrecedenciaId: 'EMPATE_SEM_REGRA_DESEMPATE',
    relacao: 'REVISAO_OBRIGATORIA',
    dispositivo: 'Art. 7º-A LC 214/2025 (empate normativo sem precedência publicada)',
    motivo: `Múltiplas hipóteses elegíveis em empate (${melhores.map((m) => m.cClassTrib).join(' × ')}) requerem revisão fiscal.`,
    candidatasEnvolvidas: melhores.map((m) => m.cClassTrib),
  });

  return {
    decisao: 'REVISAO',
    vencedora: null,
    hipotesesCompostas: [],
    conflitantes: melhores,
    reducaoEfetivaPct: maiorReducao,
    trilhaPrecedencia,
    motivo: `Empate normativo sem regra de desempate publicada entre: ${melhores.map((m) => m.cClassTrib).join(', ')}.`,
  };
}
