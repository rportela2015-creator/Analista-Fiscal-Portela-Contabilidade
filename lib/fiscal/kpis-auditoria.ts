/**
 * Motor Puro de KPIs Balanceados de Qualidade, Eficiência, Cobertura e Replay (Etapa E6)
 * 100% isomórfico (DEP-1): ZERO imports de módulos Node (node:fs, node:path, node:crypto).
 * Todos os cálculos monetários e percentuais usam DecimalHalfEven (ADR003 RFB).
 */

import { DecimalHalfEven, r2HalfEven } from '../math/decimal-fiscal';
import type {
  ClasseAuditoriaCadastroErp,
  NivelCoberturaRegra,
  ResultadoAuditoriaCadastroErpLote,
  StatusDecisaoTrivalente,
} from '../types/enquadramento-trivalente';

export interface DecisaoParaKpiV4 {
  id?: string;
  status: StatusDecisaoTrivalente;
  fundamentoCompleto?: boolean;
  nivelCobertura?: NivelCoberturaRegra;
  perguntasAteResolucao?: number;
  classeDivergenciaErp?: ClasseAuditoriaCadastroErp;
  erpReducaoPct?: number;
  motorReducaoPct?: number;
  materialidadeFinanceiraReais?: number;
  systemTo?: string | null;
}

export interface PerguntaRespondidaKpi {
  familiaId: string;
  qtdPerguntas?: number;
}

export interface ReversaoDecisaoKpi {
  decisaoId: string;
  statusAnterior: StatusDecisaoTrivalente;
  statusNovo: StatusDecisaoTrivalente;
}

export interface ResultadoReplayKpi {
  decisaoId: string;
  reproduzidaIdenticamente: boolean;
}

export interface EntradaKpisAuditoriaV4 {
  decisoes: DecisaoParaKpiV4[];
  auditoriaErp?: Pick<
    ResultadoAuditoriaCadastroErpLote,
    'itensOrdenados' | 'materialidadeTotalRiscoReais' | 'materialidadeTotalOportunidadeReais'
  > | null;
  perguntasRespondidas?: PerguntaRespondidaKpi[];
  historicoReversoes?: ReversaoDecisaoKpi[];
  resultadosReplay?: ResultadoReplayKpi[];
}

export interface ResultadoKpisAuditoriaV4 {
  totalDecisoes: number;
  contagemStatus: Record<StatusDecisaoTrivalente, number>;
  percentualAuto: number;
  percentualAutoComFundamento: number;
  percentualCondicionada: number;
  percentualRevisao: number;
  percentualProvisoriaRegular: number;
  mediaPerguntasPorFamilia: number;
  percentualCondicionadaResolvidaAte2Perguntas: number;
  taxaReversaoAutoPct: number;
  falsosPositivosBeneficio: number;
  falsosNegativosBeneficio: number;
  coberturaCertificadaPct: number;
  materialidadeRiscoP1Reais: number;
  materialidadeOportunidadeP2Reais: number;
  taxaReprodutibilidadeReplayPct: number;
}

function pctHalfEven(numerador: number, denominador: number): number {
  if (!Number.isFinite(numerador) || !Number.isFinite(denominador) || denominador <= 0) {
    return 0;
  }
  const res = new DecimalHalfEven(numerador).div(denominador).mul(100);
  return r2HalfEven(res.toFixed(6));
}

function divHalfEven(numerador: number, denominador: number): number {
  if (!Number.isFinite(numerador) || !Number.isFinite(denominador) || denominador <= 0) {
    return 0;
  }
  const res = new DecimalHalfEven(numerador).div(denominador);
  return r2HalfEven(res.toFixed(6));
}

/**
 * Calcula KPIs balanceados da arquitetura v4 em DecimalHalfEven,
 * separando explicitamente Falsos Positivos de Benefício (risco P1) de Falsos Negativos (oportunidade P2).
 */
export function calcularKpisAuditoriaV4(
  entrada: EntradaKpisAuditoriaV4
): ResultadoKpisAuditoriaV4 {
  const ativas = (Array.isArray(entrada?.decisoes) ? entrada.decisoes : []).filter(
    (d) => !d.systemTo
  );
  const totalDecisoes = ativas.length;

  const contagemStatus: Record<StatusDecisaoTrivalente, number> = {
    AUTO: 0,
    CONDICIONADA: 0,
    REVISAO: 0,
    PROVISORIA_REGULAR: 0,
  };

  let autoComFundamento = 0;
  let coberturaCertificada = 0;
  let condicionadasComMetaPergunta = 0;
  let condicionadasResolvidasAte2 = 0;

  let fpPorDecisao = 0;
  let fnPorDecisao = 0;
  let riscoP1Decisoes = new DecimalHalfEven(0);
  let oportunidadeP2Decisoes = new DecimalHalfEven(0);

  for (const dec of ativas) {
    if (dec.status in contagemStatus) {
      contagemStatus[dec.status] += 1;
    }
    if (dec.status === 'AUTO' && dec.fundamentoCompleto !== false) {
      autoComFundamento += 1;
    }
    if (dec.nivelCobertura === 'CERTIFICADA') {
      coberturaCertificada += 1;
    }

    if (typeof dec.perguntasAteResolucao === 'number' && Number.isFinite(dec.perguntasAteResolucao)) {
      condicionadasComMetaPergunta += 1;
      if (dec.perguntasAteResolucao <= 2) {
        condicionadasResolvidasAte2 += 1;
      }
    }

    const mat = new DecimalHalfEven(
      typeof dec.materialidadeFinanceiraReais === 'number' &&
        Number.isFinite(dec.materialidadeFinanceiraReais) &&
        dec.materialidadeFinanceiraReais > 0
        ? dec.materialidadeFinanceiraReais
        : 0
    );

    const ehFalsoPositivo =
      dec.classeDivergenciaErp === 'ERP_MAIS_BENEFICO' ||
      (typeof dec.erpReducaoPct === 'number' &&
        typeof dec.motorReducaoPct === 'number' &&
        dec.erpReducaoPct > dec.motorReducaoPct);

    const ehFalsoNegativo =
      !ehFalsoPositivo &&
      (dec.classeDivergenciaErp === 'ERP_MAIS_ONEROSO' ||
        (typeof dec.erpReducaoPct === 'number' &&
          typeof dec.motorReducaoPct === 'number' &&
          dec.erpReducaoPct < dec.motorReducaoPct));

    if (ehFalsoPositivo) {
      fpPorDecisao += 1;
      riscoP1Decisoes = riscoP1Decisoes.plus(mat);
    } else if (ehFalsoNegativo) {
      fnPorDecisao += 1;
      oportunidadeP2Decisoes = oportunidadeP2Decisoes.plus(mat);
    }
  }

  // Separação explícita FP (benefício indevido / risco fiscal P1) vs FN (pagamento a maior / oportunidade P2)
  let falsosPositivosBeneficio = fpPorDecisao;
  let falsosNegativosBeneficio = fnPorDecisao;
  let riscoP1Total = riscoP1Decisoes;
  let oportunidadeP2Total = oportunidadeP2Decisoes;

  if (entrada.auditoriaErp && Array.isArray(entrada.auditoriaErp.itensOrdenados)) {
    let fpErp = 0;
    let fnErp = 0;
    let somaRiscoErp = new DecimalHalfEven(0);
    let somaOportunidadeErp = new DecimalHalfEven(0);

    for (const item of entrada.auditoriaErp.itensOrdenados) {
      const matItem = new DecimalHalfEven(
        typeof item.materialidadeFinanceiraReais === 'number' &&
          Number.isFinite(item.materialidadeFinanceiraReais) &&
          item.materialidadeFinanceiraReais > 0
          ? item.materialidadeFinanceiraReais
          : 0
      );
      if (item.classe === 'ERP_MAIS_BENEFICO') {
        fpErp += 1;
        somaRiscoErp = somaRiscoErp.plus(matItem);
      } else if (item.classe === 'ERP_MAIS_ONEROSO') {
        fnErp += 1;
        somaOportunidadeErp = somaOportunidadeErp.plus(matItem);
      } else if (item.classe === 'CODIGO_INEXISTENTE_OU_VENCIDO' || item.classe === 'NCM_SUSPEITA') {
        somaRiscoErp = somaRiscoErp.plus(matItem);
      }
    }

    falsosPositivosBeneficio = fpErp + fpPorDecisao;
    falsosNegativosBeneficio = fnErp + fnPorDecisao;
    const riscoLote =
      typeof entrada.auditoriaErp.materialidadeTotalRiscoReais === 'number' &&
      entrada.auditoriaErp.materialidadeTotalRiscoReais >= 0
        ? new DecimalHalfEven(entrada.auditoriaErp.materialidadeTotalRiscoReais)
        : somaRiscoErp;
    const opLote =
      typeof entrada.auditoriaErp.materialidadeTotalOportunidadeReais === 'number' &&
      entrada.auditoriaErp.materialidadeTotalOportunidadeReais >= 0
        ? new DecimalHalfEven(entrada.auditoriaErp.materialidadeTotalOportunidadeReais)
        : somaOportunidadeErp;
    riscoP1Total = riscoP1Decisoes.plus(riscoLote);
    oportunidadeP2Total = oportunidadeP2Decisoes.plus(opLote);
  }

  // Perguntas por família
  const perguntasLista = Array.isArray(entrada.perguntasRespondidas)
    ? entrada.perguntasRespondidas
    : [];
  let mediaPerguntasPorFamilia = 0;
  if (perguntasLista.length > 0) {
    const porFamilia = new Map<string, number>();
    for (const p of perguntasLista) {
      const fid = String(p.familiaId || 'GERAL');
      const inc = typeof p.qtdPerguntas === 'number' && p.qtdPerguntas > 0 ? p.qtdPerguntas : 1;
      porFamilia.set(fid, (porFamilia.get(fid) ?? 0) + inc);
    }
    const somaPerg = [...porFamilia.values()].reduce((acc, v) => acc + v, 0);
    mediaPerguntasPorFamilia = divHalfEven(somaPerg, porFamilia.size);
  } else if (condicionadasComMetaPergunta > 0) {
    const somaMeta = ativas.reduce(
      (acc, d) =>
        acc +
        (typeof d.perguntasAteResolucao === 'number' && Number.isFinite(d.perguntasAteResolucao)
          ? d.perguntasAteResolucao
          : 0),
      0
    );
    mediaPerguntasPorFamilia = divHalfEven(somaMeta, condicionadasComMetaPergunta);
  }

  // Reversões de AUTO
  const reversoes = Array.isArray(entrada.historicoReversoes) ? entrada.historicoReversoes : [];
  const reversoesAuto = reversoes.filter(
    (r) => r.statusAnterior === 'AUTO' && r.statusNovo !== 'AUTO'
  ).length;
  const denominadorReversao =
    contagemStatus.AUTO > 0
      ? contagemStatus.AUTO
      : reversoes.filter((r) => r.statusAnterior === 'AUTO').length;

  // Replay determinístico
  const replays = Array.isArray(entrada.resultadosReplay) ? entrada.resultadosReplay : [];
  const replaysOk = replays.filter((r) => r.reproduzidaIdenticamente).length;

  return {
    totalDecisoes,
    contagemStatus,
    percentualAuto: pctHalfEven(contagemStatus.AUTO, totalDecisoes),
    percentualAutoComFundamento: pctHalfEven(autoComFundamento, totalDecisoes),
    percentualCondicionada: pctHalfEven(contagemStatus.CONDICIONADA, totalDecisoes),
    percentualRevisao: pctHalfEven(contagemStatus.REVISAO, totalDecisoes),
    percentualProvisoriaRegular: pctHalfEven(contagemStatus.PROVISORIA_REGULAR, totalDecisoes),
    mediaPerguntasPorFamilia,
    percentualCondicionadaResolvidaAte2Perguntas: pctHalfEven(
      condicionadasResolvidasAte2,
      condicionadasComMetaPergunta
    ),
    taxaReversaoAutoPct: pctHalfEven(reversoesAuto, denominadorReversao),
    falsosPositivosBeneficio,
    falsosNegativosBeneficio,
    coberturaCertificadaPct: pctHalfEven(coberturaCertificada, totalDecisoes),
    materialidadeRiscoP1Reais: r2HalfEven(riscoP1Total.toFixed(4)),
    materialidadeOportunidadeP2Reais: r2HalfEven(oportunidadeP2Total.toFixed(4)),
    taxaReprodutibilidadeReplayPct: pctHalfEven(replaysOk, replays.length),
  };
}
