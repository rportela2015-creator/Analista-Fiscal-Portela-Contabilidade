/**
 * Motor de Fila de Perguntas Adaptativas por Família (Etapa E4)
 * 100% isomórfico (DEP-1): ZERO imports de módulos Node (node:fs, node:path, node:crypto).
 * Cálculos de score executados exclusivamente com DecimalHalfEven.
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import type {
  DominioFiscalFamilia,
  EfeitoOpcaoPergunta,
  EntradaEnquadramentoTrivalente,
  EscopoPredicado,
  EvidenciaMinima,
  FamiliaItensEnquadramento,
  HipoteseImpactadaOpcao,
  ItemAtualizadoRespostaFamilia,
  ItemFilaPerguntasFamilia,
  OpcaoPredicadoPermitida,
  PerguntaAdaptativaFamilia,
  PredicadoPendenteAvaliacao,
  ProveniencaAtributo,
  RespostaPerguntaFamilia,
  ResultadoAplicacaoRespostaFamilia,
  ResultadoEnquadramentoTrivalenteV4,
  StatusDecisaoTrivalente,
  ValorAtributoFato,
} from '../types/enquadramento-trivalente';
import {
  enquadrarOperacaoTrivalente,
  serializarJsonCanonico,
  sha256PuroHex,
  type OpcoesEnquadramentoTrivalente,
} from './enquadramento-trivalente';

const OPCAO_NAO_SEI: OpcaoPredicadoPermitida = {
  codigo: 'NAO_SEI',
  rotulo: 'Não sei / consultar',
  valor: null,
};

const ORDEM_EVIDENCIA: Record<EvidenciaMinima, number> = {
  DECLARADO: 1,
  DOCUMENTAL: 2,
  CONSULTA_OFICIAL: 3,
};

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

export function inferirDominioFiscalNcm(ncm: string): DominioFiscalFamilia {
  const cap = limparDigitos(ncm).slice(0, 2);
  if (['04', '07', '08', '09', '10', '11', '15', '17', '19', '20', '21', '25', '22'].includes(cap)) {
    return 'ALIMENTOS';
  }
  if (cap === '30') return 'MEDICAMENTOS';
  if (cap === '27') return 'COMBUSTIVEIS';
  if (['31', '38'].includes(cap)) return 'AGROPECUARIA';
  return 'GERAL';
}

function isValorAtributoFato(v: unknown): v is ValorAtributoFato {
  return (
    typeof v === 'object' &&
    v !== null &&
    'proveniencia' in v &&
    'valor' in v &&
    typeof (v as ValorAtributoFato).proveniencia === 'string'
  );
}

/**
 * Extrai apenas atributos determinantes já conhecidos (COMPROVADO, REFUTADO ou escalar != 'U').
 * Atributos pendentes ('DESCONHECIDO' / 'U') e 'naturezaOperacao' ficam fora para compor a chave da família.
 */
export function extrairAtributosDeterminantesConhecidos(
  entrada: EntradaEnquadramentoTrivalente
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const attrs = entrada.atributos || {};
  for (const chave of Object.keys(attrs).sort()) {
    if (chave === 'naturezaOperacao') continue;
    const raw = attrs[chave];
    if (raw === undefined || raw === null || raw === 'U') continue;
    if (isValorAtributoFato(raw)) {
      if (raw.proveniencia === 'DESCONHECIDO' || raw.valor === 'U') continue;
      if (raw.proveniencia === 'COMPROVADO' || raw.proveniencia === 'REFUTADO') {
        out[chave] = { valor: raw.valor, proveniencia: raw.proveniencia };
      }
      continue;
    }
    out[chave] = raw;
  }
  return out;
}

function extrairPredicadosPendentesPossiveis(
  resultado: ResultadoEnquadramentoTrivalenteV4
): PredicadoPendenteAvaliacao[] {
  // Exclusivamente predicados pertencentes a hipóteses POSSIVEL
  return resultado.candidatosPossiveis.flatMap((c) => c.predicadosPendentes);
}

/**
 * Agrupa itens fiscais em famílias determinísticas combinando domínio/capítulo NCM (4 dígitos),
 * natureza da operação, atributos determinantes já conhecidos e predicados pendentes comuns.
 */
export function agruparItensEmFamilias(
  itens: ItemFilaPerguntasFamilia[],
  opcoesEnquadramento?: OpcoesEnquadramentoTrivalente
): FamiliaItensEnquadramento[] {
  const mapa = new Map<
    string,
    {
      dominioFiscal: DominioFiscalFamilia;
      ncmPrefixo4: string;
      naturezaOperacao: string;
      atributosDeterminantes: Record<string, unknown>;
      predicadosPendentesComuns: string[];
      itens: ItemFilaPerguntasFamilia[];
    }
  >();

  for (const item of itens) {
    const resultado =
      item.resultado ?? enquadrarOperacaoTrivalente(item.entrada, opcoesEnquadramento);
    const itemComResultado: ItemFilaPerguntasFamilia = {
      ...item,
      resultado,
    };

    const ncmDigitos = limparDigitos(item.entrada.ncm);
    const ncmPrefixo4 = (ncmDigitos.slice(0, 4) || '0000').padEnd(4, '0');
    const dominioFiscal = inferirDominioFiscalNcm(ncmDigitos);
    const naturezaOperacao = String(item.entrada.naturezaOperacao || 'VENDA').trim().toUpperCase();
    const atributosDeterminantes = extrairAtributosDeterminantesConhecidos(item.entrada);
    const pendentesPossiveis = extrairPredicadosPendentesPossiveis(resultado);
    const predicadosPendentesComuns = Array.from(
      new Set(pendentesPossiveis.map((p) => p.atributo))
    ).sort();

    const assinatura = serializarJsonCanonico({
      dominioFiscal,
      ncmPrefixo4,
      naturezaOperacao,
      atributosDeterminantes,
      predicadosPendentesComuns,
    });
    const familiaId = `FAM-${ncmPrefixo4}-${sha256PuroHex(assinatura).slice(0, 12)}`;

    const existente = mapa.get(familiaId);
    if (existente) {
      existente.itens.push(itemComResultado);
    } else {
      mapa.set(familiaId, {
        dominioFiscal,
        ncmPrefixo4,
        naturezaOperacao,
        atributosDeterminantes,
        predicadosPendentesComuns,
        itens: [itemComResultado],
      });
    }
  }

  return Array.from(mapa.entries())
    .map(([familiaId, grupo]) => ({
      familiaId,
      dominioFiscal: grupo.dominioFiscal,
      ncmPrefixo4: grupo.ncmPrefixo4,
      naturezaOperacao: grupo.naturezaOperacao,
      alcance: grupo.itens.length,
      atributosDeterminantes: grupo.atributosDeterminantes,
      predicadosPendentesComuns: grupo.predicadosPendentesComuns,
      itemIds: grupo.itens.map((i) => i.itemId),
      itens: grupo.itens,
    }))
    .sort((a, b) => b.alcance - a.alcance || a.familiaId.localeCompare(b.familiaId));
}

export interface OpcoesConstrucaoFilaPerguntas {
  consultasAutomaticasDisponiveis?: string[];
  escopoAlcance?: 'FAMILIA' | 'LOTE';
  opcoesEnquadramento?: OpcoesEnquadramentoTrivalente;
}

function selecionarEvidenciaMaisEstrita(a: EvidenciaMinima, b: EvidenciaMinima): EvidenciaMinima {
  return ORDEM_EVIDENCIA[a] >= ORDEM_EVIDENCIA[b] ? a : b;
}

function calcularCustoPredicado(
  atributo: string,
  evidenciaMinima: EvidenciaMinima,
  consultasAutomaticas?: string[]
): number {
  if (consultasAutomaticas?.includes(atributo)) {
    return 0.5;
  }
  if (evidenciaMinima === 'DECLARADO') {
    return 1;
  }
  // DOCUMENTAL ou CONSULTA_OFICIAL sem consulta automática disponível
  return 3;
}

function deduplicarOpcoes(opcoes: OpcaoPredicadoPermitida[]): OpcaoPredicadoPermitida[] {
  const vistas = new Set<string>();
  const saida: OpcaoPredicadoPermitida[] = [];
  for (const op of opcoes) {
    if (op.codigo === 'NAO_SEI') continue;
    const key = serializarJsonCanonico(op.valor);
    if (vistas.has(key)) continue;
    vistas.add(key);
    saida.push({ ...op });
  }
  saida.push({ ...OPCAO_NAO_SEI });
  return saida;
}

function simularOpcaoNoRepresentante(
  itemBase: ItemFilaPerguntasFamilia,
  atributo: string,
  op: OpcaoPredicadoPermitida,
  opcoesEnquadramento?: OpcoesEnquadramentoTrivalente
): {
  efeito: EfeitoOpcaoPergunta;
  eliminadasEfetivas: number;
  desempataOuResolve: boolean;
} {
  const resultadoBase =
    itemBase.resultado ?? enquadrarOperacaoTrivalente(itemBase.entrada, opcoesEnquadramento);
  const possiveisAntes = resultadoBase.candidatosPossiveis;
  const elegiveisAntes = resultadoBase.candidatosElegiveis;
  const pendentesAntes = extrairPredicadosPendentesPossiveis(resultadoBase).length;

  if (op.codigo === 'NAO_SEI') {
    return {
      efeito: {
        codigoOpcao: OPCAO_NAO_SEI.codigo,
        rotulo: OPCAO_NAO_SEI.rotulo,
        valor: null,
        hipotesesEliminadas: [],
        hipotesesConfirmadas: [],
        statusResultante: 'INALTERADO',
        cClassTribResultante: resultadoBase.cClassTrib,
        efeitoResumo: 'Mantém atributo em DESCONHECIDO sem alterar hipóteses nem reduzir cobertura.',
      },
      eliminadasEfetivas: 0,
      desempataOuResolve: false,
    };
  }

  const entradaSimulada: EntradaEnquadramentoTrivalente = {
    ...itemBase.entrada,
    atributos: {
      ...(itemBase.entrada.atributos || {}),
      [atributo]: {
        valor: op.valor,
        proveniencia: 'COMPROVADO',
        fonte: 'SIMULACAO_PERGUNTA',
      },
    },
  };

  const sim = enquadrarOperacaoTrivalente(entradaSimulada, opcoesEnquadramento);
  const possiveisDepoisIds = new Set(sim.candidatosPossiveis.map((c) => c.regraId));
  const eliminadasIds = new Set(sim.candidatosEliminados.map((c) => c.regraId));
  const elegiveisAntesIds = new Set(elegiveisAntes.map((c) => c.regraId));

  const hipotesesEliminadas: HipoteseImpactadaOpcao[] = possiveisAntes
    .filter((c) => eliminadasIds.has(c.regraId))
    .map((c) => ({ regraId: c.regraId, cClassTrib: c.cClassTrib, titulo: c.titulo }));

  const hipotesesConfirmadas: HipoteseImpactadaOpcao[] = sim.candidatosElegiveis
    .filter((c) => !elegiveisAntesIds.has(c.regraId))
    .map((c) => ({ regraId: c.regraId, cClassTrib: c.cClassTrib, titulo: c.titulo }));

  const reducaoPossiveis = Math.max(0, possiveisAntes.length - sim.candidatosPossiveis.length);
  const reducaoPendentes = Math.max(
    0,
    pendentesAntes - extrairPredicadosPendentesPossiveis(sim).length
  );

  let eliminadasEfetivas = Math.max(hipotesesEliminadas.length, reducaoPossiveis);
  const resolveOuDesempata =
    eliminadasEfetivas > 0 ||
    hipotesesConfirmadas.length > 0 ||
    sim.status !== resultadoBase.status ||
    reducaoPendentes > 0;

  // Mínimo 1 quando a resposta desempata ou resolve hipótese/pendência jurídica relevante
  if (eliminadasEfetivas === 0 && resolveOuDesempata) {
    eliminadasEfetivas = 1;
  }

  const partesResumo: string[] = [];
  if (hipotesesConfirmadas.length > 0) {
    partesResumo.push(
      `Confirma ${hipotesesConfirmadas.map((h) => h.cClassTrib).join(', ')}`
    );
  }
  if (hipotesesEliminadas.length > 0) {
    partesResumo.push(
      `Elimina ${hipotesesEliminadas.map((h) => h.cClassTrib).join(', ')}`
    );
  }
  if (partesResumo.length === 0) {
    partesResumo.push(
      `Status resultante ${sim.status}${sim.cClassTrib ? ` (${sim.cClassTrib})` : ''}`
    );
  }

  return {
    efeito: {
      codigoOpcao: op.codigo,
      rotulo: op.rotulo,
      valor: op.valor,
      hipotesesEliminadas,
      hipotesesConfirmadas,
      statusResultante: sim.status,
      cClassTribResultante: sim.cClassTrib,
      efeitoResumo: partesResumo.join(' | '),
    },
    eliminadasEfetivas,
    desempataOuResolve: resolveOuDesempata,
  };
}

/**
 * Constrói a fila ranqueada de perguntas adaptativas por família.
 * Considera exclusivamente predicados de hipóteses POSSIVEL e calcula:
 * score(p) = (hipotesesEliminadasNoPiorCaso(p) * alcance(p)) / custo(p) com DecimalHalfEven.
 */
export function construirFilaPerguntasPorFamilia(
  familiasOuItens: FamiliaItensEnquadramento[] | ItemFilaPerguntasFamilia[],
  opcoes?: OpcoesConstrucaoFilaPerguntas
): PerguntaAdaptativaFamilia[] {
  const familias: FamiliaItensEnquadramento[] =
    familiasOuItens.length > 0 && 'familiaId' in familiasOuItens[0]
      ? (familiasOuItens as FamiliaItensEnquadramento[])
      : agruparItensEmFamilias(
          familiasOuItens as ItemFilaPerguntasFamilia[],
          opcoes?.opcoesEnquadramento
        );

  // Alcance global por atributo no lote quando escopoAlcance === 'LOTE'
  const contagemAtributoLote = new Map<string, number>();
  for (const fam of familias) {
    for (const item of fam.itens) {
      const res =
        item.resultado ?? enquadrarOperacaoTrivalente(item.entrada, opcoes?.opcoesEnquadramento);
      const attrsItem = new Set(extrairPredicadosPendentesPossiveis(res).map((p) => p.atributo));
      for (const attr of attrsItem) {
        contagemAtributoLote.set(attr, (contagemAtributoLote.get(attr) ?? 0) + 1);
      }
    }
  }

  const perguntas: PerguntaAdaptativaFamilia[] = [];

  for (const fam of familias) {
    const porAtributo = new Map<
      string,
      {
        escopo: EscopoPredicado;
        evidenciaMinima: EvidenciaMinima;
        perguntaSugerida: string;
        opcoesBrutas: OpcaoPredicadoPermitida[];
        regrasImpactadas: Set<string>;
        itemIdsImpactados: Set<string>;
      }
    >();

    for (const item of fam.itens) {
      const res =
        item.resultado ?? enquadrarOperacaoTrivalente(item.entrada, opcoes?.opcoesEnquadramento);
      const pendentesPossiveis = extrairPredicadosPendentesPossiveis(res);
      for (const pred of pendentesPossiveis) {
        const atual = porAtributo.get(pred.atributo);
        if (!atual) {
          porAtributo.set(pred.atributo, {
            escopo: pred.escopo,
            evidenciaMinima: pred.evidenciaMinima,
            perguntaSugerida: pred.perguntaSugerida,
            opcoesBrutas: [...pred.opcoesPermitidas],
            regrasImpactadas: new Set([pred.regraId]),
            itemIdsImpactados: new Set([item.itemId]),
          });
        } else {
          atual.evidenciaMinima = selecionarEvidenciaMaisEstrita(
            atual.evidenciaMinima,
            pred.evidenciaMinima
          );
          atual.opcoesBrutas.push(...pred.opcoesPermitidas);
          atual.regrasImpactadas.add(pred.regraId);
          atual.itemIdsImpactados.add(item.itemId);
        }
      }
    }

    const itemRepresentante = fam.itens[0];
    if (!itemRepresentante) continue;

    for (const [atributo, info] of porAtributo.entries()) {
      const opcoesPermitidas = deduplicarOpcoes(info.opcoesBrutas);
      const efeitosSimulados = opcoesPermitidas.map((op) =>
        simularOpcaoNoRepresentante(
          itemRepresentante,
          atributo,
          op,
          opcoes?.opcoesEnquadramento
        )
      );

      const ramosDecisorios = efeitosSimulados.filter(
        (e) => e.efeito.codigoOpcao !== 'NAO_SEI'
      );
      if (ramosDecisorios.length === 0) continue;

      const algumAlterou = ramosDecisorios.some((r) => r.desempataOuResolve);
      if (!algumAlterou) {
        // Nunca perguntar o que não altera o resultado jurídico
        continue;
      }

      const contagensEliminadas = ramosDecisorios.map((r) => r.eliminadasEfetivas);
      const piorCasoBruto = Math.min(...contagensEliminadas);
      const melhorCaso = Math.max(...contagensEliminadas);
      const todosResolvem = ramosDecisorios.every((r) => r.desempataOuResolve);
      const hipotesesEliminadasNoPiorCaso =
        piorCasoBruto === 0 && todosResolvem ? 1 : piorCasoBruto;

      const alcance =
        opcoes?.escopoAlcance === 'LOTE'
          ? (contagemAtributoLote.get(atributo) ?? info.itemIdsImpactados.size)
          : info.itemIdsImpactados.size;
      const custo = calcularCustoPredicado(
        atributo,
        info.evidenciaMinima,
        opcoes?.consultasAutomaticasDisponiveis
      );

      const score = new DecimalHalfEven(hipotesesEliminadasNoPiorCaso)
        .mul(alcance)
        .div(custo)
        .toDecimalPlaces(4)
        .toNumber();

      perguntas.push({
        perguntaId: `PERG-${fam.familiaId}-${atributo}`,
        familiaId: fam.familiaId,
        atributo,
        escopo: info.escopo,
        evidenciaMinima: info.evidenciaMinima,
        exigeComprovacaoDocumental: info.evidenciaMinima !== 'DECLARADO',
        perguntaSugerida: info.perguntaSugerida,
        opcoesPermitidas,
        efeitoPorOpcao: efeitosSimulados.map((e) => e.efeito),
        hipotesesEliminadasNoPiorCaso,
        hipotesesEliminadasNoMelhorCaso: melhorCaso,
        alcance,
        custo,
        score,
        regrasImpactadas: Array.from(info.regrasImpactadas).sort(),
        itemIdsImpactados: Array.from(info.itemIdsImpactados),
      });
    }
  }

  return perguntas.sort(
    (a, b) =>
      b.score - a.score ||
      b.hipotesesEliminadasNoMelhorCaso - a.hipotesesEliminadasNoMelhorCaso ||
      b.alcance - a.alcance ||
      a.custo - b.custo ||
      a.atributo.localeCompare(b.atributo) ||
      a.familiaId.localeCompare(b.familiaId)
  );
}

function descobrirEvidenciaMinimaFamilia(
  familia: FamiliaItensEnquadramento,
  atributo: string,
  explicita?: EvidenciaMinima
): EvidenciaMinima {
  let minima: EvidenciaMinima = explicita ?? 'DECLARADO';
  for (const item of familia.itens) {
    const pendentes = item.resultado?.candidatosPossiveis.flatMap((c) => c.predicadosPendentes) ?? [];
    for (const p of pendentes) {
      if (p.atributo === atributo) {
        minima = selecionarEvidenciaMaisEstrita(minima, p.evidenciaMinima);
      }
    }
  }
  return minima;
}

function determinarProvenienciaResposta(
  resposta: RespostaPerguntaFamilia,
  evidenciaMinima: EvidenciaMinima
): ProveniencaAtributo {
  if (resposta.codigoOpcao === 'NAO_SEI' || resposta.valor === 'U') {
    return 'DESCONHECIDO';
  }

  const refLimpa = String(resposta.evidenciaAnexada?.referencia ?? '').trim();
  const temAnexoValido = Boolean(resposta.evidenciaAnexada && refLimpa.length > 0);

  if (evidenciaMinima === 'CONSULTA_OFICIAL') {
    if (temAnexoValido && resposta.evidenciaAnexada?.tipo === 'CONSULTA_OFICIAL') {
      return 'COMPROVADO';
    }
    return 'DECLARADO';
  }

  if (evidenciaMinima === 'DOCUMENTAL') {
    if (
      temAnexoValido &&
      (resposta.evidenciaAnexada?.tipo === 'DOCUMENTAL' ||
        resposta.evidenciaAnexada?.tipo === 'CONSULTA_OFICIAL')
    ) {
      return 'COMPROVADO';
    }
    return 'DECLARADO';
  }

  return temAnexoValido ? 'COMPROVADO' : 'DECLARADO';
}

/**
 * Aplica uma resposta de pergunta na família, reutilizando a evidência apenas nos itens
 * com atributos determinantes equivalentes e reexecutando `enquadrarOperacaoTrivalente()` por item.
 */
export function aplicarRespostaEmFamilia(
  familia: FamiliaItensEnquadramento,
  resposta: RespostaPerguntaFamilia,
  opcoesEnquadramento?: OpcoesEnquadramentoTrivalente
): ResultadoAplicacaoRespostaFamilia {
  const evidenciaMinima = descobrirEvidenciaMinimaFamilia(
    familia,
    resposta.atributo,
    resposta.evidenciaMinimaExigida
  );
  const provenienciaAplicada = determinarProvenienciaResposta(resposta, evidenciaMinima);

  const determinantesReferencia = serializarJsonCanonico(
    resposta.atributosDeterminantesAlvo ?? familia.atributosDeterminantes
  );

  const itensAtualizados: ItemAtualizadoRespostaFamilia[] = [];
  const itensIgnoradosPorDivergenciaDeterminante: Array<{ itemId: string; motivo: string }> = [];
  const resumoStatus: Record<StatusDecisaoTrivalente, number> = {
    AUTO: 0,
    CONDICIONADA: 0,
    REVISAO: 0,
    PROVISORIA_REGULAR: 0,
  };

  for (const item of familia.itens) {
    const resultadoAnterior =
      item.resultado ?? enquadrarOperacaoTrivalente(item.entrada, opcoesEnquadramento);
    const detItem = serializarJsonCanonico(extrairAtributosDeterminantesConhecidos(item.entrada));

    if (detItem !== determinantesReferencia) {
      itensIgnoradosPorDivergenciaDeterminante.push({
        itemId: item.itemId,
        motivo: `Atributos determinantes do item "${item.itemId}" divergem do padrão da família "${familia.familiaId}"; evidência não propagada.`,
      });
      continue;
    }

    const novoValorAtributo: ValorAtributoFato =
      provenienciaAplicada === 'DESCONHECIDO'
        ? {
            valor: 'U',
            proveniencia: 'DESCONHECIDO',
            fonte: 'RESPOSTA_NAO_SEI',
          }
        : {
            valor: resposta.valor,
            proveniencia: provenienciaAplicada,
            fonte:
              provenienciaAplicada === 'COMPROVADO'
                ? resposta.evidenciaAnexada?.referencia || 'EVIDENCIA_ANEXADA'
                : 'DECLARACAO_USUARIO_SEM_PROVA',
          };

    const novaEntrada: EntradaEnquadramentoTrivalente = {
      ...item.entrada,
      atributos: {
        ...(item.entrada.atributos || {}),
        [resposta.atributo]: novoValorAtributo,
      },
    };

    const resultadoNovo = enquadrarOperacaoTrivalente(novaEntrada, opcoesEnquadramento);
    resumoStatus[resultadoNovo.status]++;

    itensAtualizados.push({
      itemId: item.itemId,
      codigoErp: item.codigoErp,
      statusAnterior: resultadoAnterior.status,
      statusNovo: resultadoNovo.status,
      cClassTribAnterior: resultadoAnterior.cClassTrib,
      cClassTribNovo: resultadoNovo.cClassTrib,
      resultado: resultadoNovo,
    });
  }

  return {
    familiaId: familia.familiaId,
    atributo: resposta.atributo,
    codigoOpcao: resposta.codigoOpcao,
    provenienciaAplicada,
    itensAtualizados,
    itensIgnoradosPorDivergenciaDeterminante,
    resumoStatus,
  };
}
