/**
 * Builder Unificado De-Para:
 * Orquestra `resolverAliquotasVigentesDePara` + `avaliarDesconformidadesDePara` + `gerarPlaybookConformidade`,
 * monta todos os `camposComparativos` e consolida KPIs + rastreabilidade do snapshot.
 * 100% isomórfico.
 */

import type { MarcoLegal } from '../../marco-legal';
import type { Dataset, Reforma } from '../../data';
import {
  consultarMetadadosCbenefPr,
  resolverCbenefPr,
} from '../../engine/tabelas-pr';
import { validarCbenefMultiUf } from '../../engine/tabelas-uf';
import { resolverCestMvaSeguro } from '../cest-mva-resolver';
import { resolverTributacaoSaida } from '../matriz-tributaria-saida';
import { resolverRastreabilidadeSnapshot } from '../saneamento-ncm';
import {
  detectarConflitoNaturezaPreparo,
  gerarSugestoesClassificacaoDeterministica,
  normalizarCstIbsCbs,
} from '../sugestor-classificacao';
import { resolverAliquotasVigentesDePara } from './aliquotas-vigentes';
import {
  avaliarDesconformidadesDePara,
  calcularResumoKpisDePara,
  montarCampoComparativoNcm,
  type EntradaAvaliacaoDesconformidade,
} from './regras-desconformidade';
import { gerarPlaybookConformidade } from './playbooks-conformidade';
import type {
  CampoComparativoDePara,
  ItemDeParaFiscal,
  RelatorioDeParaConsolidado,
  SugestaoClassificacaoCandidato,
  TrilhaDePara,
} from '../../types/de-para-fiscal';

export interface EntradaConstrucaoItemDePara extends EntradaAvaliacaoDesconformidade {
  id?: string;
  crtEmitente?: '1' | '2' | '3' | '4' | number;
  crtDestinatario?: '1' | '2' | '3' | '4' | number;
  rbt12Simples?: number;
  coeficienteRedutorMvaPct?: number;
  fatorRedutorMva?: number;
  cfopRecomendado?: string;
  cstOuCsosnRecomendado?: string;
  cestRecomendado?: string;
  cBenefRecomendado?: string;
  cstIbsCbsRecomendado?: string;
  cClassTribRecomendado?: string;
  marcoLegal?: MarcoLegal | null;
  reforma?: Reforma | null;
  ds?: Dataset | null;
  cnaePrincipal?: string;
  cnaesSecundarios?: string[];
  atividade?: string;
  modalidadeSimples?: string;
  sugestoesDeterministicas?: SugestaoClassificacaoCandidato[];
}

export interface MetadadosConsolidacaoDePara {
  trilha: TrilhaDePara;
  operacao: {
    empresaRazaoSocial?: string;
    empresaCnpj?: string;
    regimeTributario: string;
    ufOrigem: string;
    ufDestino: string;
    anoCalendario: number;
    dataFatoGerador: string;
    chaveNfe?: string;
  };
  rastreabilidadeSnapshot?: {
    mode?: string | null;
    rtcMode?: string | null;
    metaVersao?: string | null;
    updatedAt?: string | null;
    snapshotSha256?: string | null;
    normasVigentes?: (string | null | undefined)[] | null;
    rascunhoNaoOficial?: boolean | null;
  } | null;
  geradoEm?: string;
}

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function sugerirCstOuCsosnRecomendado(
  regime: string,
  stStatus: ItemDeParaFiscal['aliquotasVigentes']['stStatus'],
  atual: string,
  crt?: string | number
): string {
  const temSt = stStatus === 'SUJEITO_ST';
  const ssot = resolverTributacaoSaida({ regime, crt, temSt });
  if (ssot.ehSimplesOuMei) {
    if (temSt) return ssot.cstOuCsosnIcms;
    if (!ssot.ehMei && atual.length === 3 && ['101', '102', '103', '300', '400', '900'].includes(atual)) {
      return atual;
    }
    return ssot.cstOuCsosnIcms;
  }
  if (temSt) return ssot.cstOuCsosnIcms;
  return atual.length === 2 && ['00', '20', '40', '41', '51'].includes(atual) ? atual : ssot.cstOuCsosnIcms;
}

export function construirItemDePara(entrada: EntradaConstrucaoItemDePara): ItemDeParaFiscal {
  const ncmAtualLimpo = limparDigitos(entrada.ncmAtual) || entrada.ncmAtual;
  const ncmEscriturado =
    entrada.trilha === 'ENTRADA_XML'
      ? entrada.ncmEscrituradoEntrada ?? entrada.ncmAtual
      : entrada.ncmEscrituradoEntrada;
  const ncmValidoNoDataset = entrada.ds
    ? ncmAtualLimpo.length === 8 && entrada.ds.byD8.has(ncmAtualLimpo)
    : entrada.ncmValidoSiscomex ?? true;

  const sugestoesDeterministicas =
    entrada.sugestoesDeterministicas ??
    (entrada.ds
      ? gerarSugestoesClassificacaoDeterministica(
          {
            descricao: entrada.descricaoProduto,
            ncmAtual: ncmAtualLimpo,
            cnaePrincipal: entrada.cnaePrincipal,
            cnaesSecundarios: entrada.cnaesSecundarios,
            atividade: entrada.atividade,
            regimeTributario: entrada.regimeTributario,
            modalidadeSimples: entrada.modalidadeSimples,
            ufOrigem: entrada.ufOrigem,
            ufDestino: entrada.ufDestino,
            finalidade: entrada.finalidadeOperacao || 'revenda',
            anoCalendario: entrada.anoCalendario,
            dataFatoGerador: entrada.dataFatoGerador,
            reforma: entrada.reforma,
          },
          entrada.ds
        ).candidatos
      : undefined);

  const ncmInformadoSemTrocaExplicita =
    !entrada.ncmRecomendado || limparDigitos(entrada.ncmRecomendado) === ncmAtualLimpo;
  const conflitoNaturezaAtual = detectarConflitoNaturezaPreparo(entrada.descricaoProduto, ncmAtualLimpo);
  const topSugestao = sugestoesDeterministicas?.[0]?.ncm;
  const topSugestaoValida =
    Boolean(topSugestao) &&
    topSugestao !== ncmAtualLimpo &&
    (!entrada.ds || entrada.ds.byD8.has(topSugestao!));

  const ncmRec =
    ncmInformadoSemTrocaExplicita &&
    (!ncmValidoNoDataset || entrada.ncmValidoSiscomex === false || conflitoNaturezaAtual.conflito) &&
    topSugestaoValida
      ? topSugestao!
      : limparDigitos(entrada.ncmRecomendado || ncmAtualLimpo) || ncmAtualLimpo;

  const aliquotasVigentes = resolverAliquotasVigentesDePara({
    ncm: ncmRec,
    cest: entrada.cestRecomendado ?? entrada.cestAtual,
    descricaoProduto: entrada.descricaoProduto,
    origemTabelaA: entrada.origemMercadoria,
    ufOrigem: entrada.ufOrigem,
    ufDestino: entrada.ufDestino,
    crtEmitente: entrada.crtEmitente,
    crtDestinatario: entrada.crtDestinatario,
    regimeTributario: entrada.regimeTributario,
    finalidade: entrada.finalidadeOperacao,
    cfop: entrada.cfopAtual,
    dataFatoGerador: entrada.dataFatoGerador,
    anoCalendario: entrada.anoCalendario,
    ehParteOuPeca: entrada.ehParteOuPeca,
    rbt12Simples: entrada.rbt12Simples,
    coeficienteRedutorMvaPct: entrada.coeficienteRedutorMvaPct,
    fatorRedutorMva: entrada.fatorRedutorMva,
    cClassTrib: entrada.cClassTribRecomendado ?? entrada.cClassTrib,
    cstIbsCbs: entrada.cstIbsCbsRecomendado ?? entrada.cstIbsCbs,
    enquadramentoIbsCbsPendente: entrada.enquadramentoIbsCbsPendente,
    requerConferenciaAnexoIX: entrada.requerConferenciaAnexoIX,
    marcoLegal: entrada.marcoLegal,
    reforma: entrada.reforma,
  });

  const avaliacao = avaliarDesconformidadesDePara({
    ...entrada,
    ncmValidoSiscomex: entrada.ncmValidoSiscomex ?? ncmValidoNoDataset,
    ncmEscrituradoEntrada: ncmEscriturado,
    ncmRecomendado: ncmRec,
  });

  // Monta os 8 campos comparativos canônicos (DE x PARA)
  const cfopBaseComp = avaliacao.camposComparativos.find((c) => c.campo === 'CFOP');
  const cfopAtual = limparDigitos(entrada.cfopAtual) || '—';
  const cfopRec = entrada.cfopRecomendado || cfopBaseComp?.valorRecomendado || cfopAtual;

  const mvaInfo = resolverCestMvaSeguro({
    ncm: ncmRec,
    cest: entrada.cestAtual,
    descricao: entrada.descricaoProduto,
    uf: entrada.ufDestino,
    ufOrigem: entrada.ufOrigem,
    ufDestino: entrada.ufDestino,
    dataFatoGerador: entrada.dataFatoGerador,
  });
  const cestAtual = limparDigitos(entrada.cestAtual) || '—';
  const cestRec =
    aliquotasVigentes.stStatus === 'EXCLUIDO_ST_PR' ||
    aliquotasVigentes.stStatus === 'MONOFASICO_AD_REM' ||
    mvaInfo.cestAmbiguo
      ? '—'
      : limparDigitos(entrada.cestRecomendado || mvaInfo.cestTabela || (!mvaInfo.excluidoDaSt && mvaInfo.sujeitoSt ? entrada.cestAtual : '')) || '—';

  const cstAtual = limparDigitos(entrada.cstOuCsosnAtual) || '—';
  const cstRec =
    entrada.cstOuCsosnRecomendado ||
    sugerirCstOuCsosnRecomendado(
      entrada.regimeTributario,
      aliquotasVigentes.stStatus,
      cstAtual === '—' ? '' : cstAtual,
      entrada.crtEmitente
    );

  const ufOrigemNorm = String(entrada.ufOrigem || '').trim().toUpperCase();
  const cBenefAtual = String(entrada.cBenefAtual || '').trim().toUpperCase() || 'SEM_CBENEF';
  let cBenefRec = entrada.cBenefRecomendado || cBenefAtual;
  if (!entrada.cBenefRecomendado) {
    if (['00', '10', '60', '61', '102', '500'].includes(cstRec)) {
      cBenefRec = 'SEM_CBENEF';
    } else if (ufOrigemNorm === 'SC' && cBenefAtual !== 'SEM_CBENEF') {
      const cbSc = validarCbenefMultiUf({
        ufEmitente: 'SC',
        cstIcms: cstRec,
        cBenef: cBenefAtual,
        ncm: ncmRec,
        dataFatoGerador: entrada.dataFatoGerador,
      });
      cBenefRec = cbSc.valido ? cbSc.cBenef : 'SEM_CBENEF';
    } else if (['20', '40', '41', '51'].includes(cstRec)) {
      const cb = resolverCbenefPr({
        codigo: cBenefAtual !== 'SEM_CBENEF' ? cBenefAtual : undefined,
        cst: cstRec,
        ncm: ncmRec,
        dataFatoGerador: entrada.dataFatoGerador,
      });
      cBenefRec = cb.valido ? cb.cBenef : 'SEM_CBENEF';
    }
  }

  const metaCbenefEfd =
    cBenefRec !== 'SEM_CBENEF' && ufOrigemNorm !== 'SC'
      ? consultarMetadadosCbenefPr(cBenefRec, entrada.dataFatoGerador)
      : null;
  const cBenefEfdPr = metaCbenefEfd?.ajusteEfd?.instrucao
    ? {
        codigo: metaCbenefEfd.codigo,
        registro: metaCbenefEfd.ajusteEfd.registro || 'E115',
        instrucao: metaCbenefEfd.ajusteEfd.instrucao,
      }
    : undefined;

  const ehInterestadual =
    String(entrada.ufOrigem || '').trim().toUpperCase() !== String(entrada.ufDestino || '').trim().toUpperCase();
  const aliqAtualLabel =
    entrada.aliqIcmsAplicadaPct !== undefined ? `${Number(entrada.aliqIcmsAplicadaPct)}%` : '—';
  const aliqEsperadaVal = ehInterestadual
    ? aliquotasVigentes.icmsInterestadualEsperadoPct ?? 12
    : aliquotasVigentes.icmsTotalPrPct;
  const aliqRecLabel = ehInterestadual
    ? `${aliqEsperadaVal}%`
    : aliquotasVigentes.fecopPct > 0
    ? `${aliquotasVigentes.icmsInternoBasePrPct}% + ${aliquotasVigentes.fecopPct}% FECOP`
    : `${aliquotasVigentes.icmsInternoBasePrPct}%`;

  const refOut = aliquotasVigentes.reformaTributaria;
  const cstIbsAtual = String(entrada.cstIbsCbs ?? '').trim() || '—';
  const cstIbsRecNorm = normalizarCstIbsCbs(refOut.cstIbsCbs, refOut.cClassTrib);
  refOut.cstIbsCbs = cstIbsRecNorm;
  const cstIbsRec =
    cstIbsRecNorm || (refOut.enquadramentoPendente ? 'A_CONFIRMAR' : '—');
  const cClassAtual = String(entrada.cClassTrib ?? '').trim() || '—';
  const cClassRec =
    refOut.cClassTrib ||
    (refOut.requerConferenciaAnexoIX ? 'ANEXO_IX_PENDENTE' : 'A_CONFIRMAR');

  const camposComparativos: CampoComparativoDePara[] = [
    montarCampoComparativoNcm({
      valorAtual: ncmAtualLimpo || '—',
      valorRecomendado: ncmRec || '—',
      ocorrencias: avaliacao.ocorrencias,
    }),
    {
      campo: 'CEST',
      valorAtual: cestAtual,
      valorRecomendado: cestRec,
      divergente:
        (aliquotasVigentes.stStatus === 'EXCLUIDO_ST_PR' && cestAtual !== '—') ||
        (cestRec !== '—' && cestAtual !== cestRec),
      justificativa:
        aliquotasVigentes.stStatus === 'EXCLUIDO_ST_PR'
          ? `NCM excluído da ST (${aliquotasVigentes.decretoExclusaoSt || 'Dec. PR 6.048/2024 e 12.828/2026 / Portaria SRE SP'}).`
          : mvaInfo.cestAmbiguo
          ? `CEST_AMBIGUO_REQUER_CONFERENCIA: ${mvaInfo.motivo || 'NCM compartilhado sem descrição inequívoca.'}`
          : aliquotasVigentes.stStatus === 'SUJEITO_ST'
          ? 'CEST vinculado ao Anexo IX RICMS/PR.'
          : 'Sem exigência de CEST identificada.',
    },
    {
      campo: 'CFOP',
      valorAtual: cfopAtual,
      valorRecomendado: cfopRec,
      divergente:
        (cfopAtual !== '—' && cfopAtual !== cfopRec) ||
        avaliacao.ocorrencias.some((o) => o.codigo === 'INCOMPATIBILIDADE_CFOP_OPERACAO_UF'),
      justificativa:
        cfopAtual !== cfopRec
          ? `CFOP ajustado ao sentido/UF da operação e regime de ST (${cfopRec}).`
          : 'CFOP compatível com a operação.',
    },
    {
      campo: 'CST/CSOSN',
      valorAtual: cstAtual,
      valorRecomendado: cstRec,
      divergente:
        (cstAtual !== '—' && cstAtual !== cstRec) ||
        avaliacao.ocorrencias.some((o) => o.codigo === 'INCOMPATIBILIDADE_CST_CSOSN_REGIME'),
      justificativa: 'Alinhamento ao CRT/regime tributário e sujeição à ST.',
    },
    {
      campo: 'cBenef',
      valorAtual: cBenefAtual,
      valorRecomendado: cBenefRec,
      divergente:
        cBenefAtual !== cBenefRec ||
        avaliacao.ocorrencias.some((o) => o.codigo === 'CONFLITO_CBENEF_REJEICAO_928'),
      justificativa: cBenefEfdPr
        ? `Tabela 5.2 SEFA/PR e trava preventiva Rejeição 928. Escriturar Registro ${cBenefEfdPr.registro} na EFD ICMS/IPI (COD_INF_ADIC=${cBenefEfdPr.codigo}, VL_INF_ADIC, DESCR_COMPL_AJ).`
        : ufOrigemNorm === 'SC' && cBenefRec !== 'SEM_CBENEF'
        ? 'Validado conforme regras SEF/SC (N12-85, N12-86, N12-94, N12-98, N14a-10/20, I05h-10).'
        : 'Tabela 5.2 SEFA/PR e trava preventiva Rejeição 928.',
    },
    {
      campo: 'Alíquota ICMS/Interestadual',
      valorAtual: aliqAtualLabel,
      valorRecomendado: aliqRecLabel,
      divergente:
        entrada.aliqIcmsAplicadaPct !== undefined &&
        Math.abs(Number(entrada.aliqIcmsAplicadaPct) - aliqEsperadaVal) > 0.01,
      justificativa: ehInterestadual
        ? 'Resolução Senado 13/2012 (4% importados) e alíquotas interestaduais.'
        : 'Lei PR 11.580/1996 (alíquota base PR + FECOP Anexo XII separado).',
    },
    {
      campo: 'CST IBS/CBS',
      valorAtual: cstIbsAtual,
      valorRecomendado: cstIbsRec,
      divergente: cstIbsAtual !== '—' && cstIbsRec !== 'A_CONFIRMAR' && cstIbsAtual !== cstIbsRec,
      justificativa: 'Tabela oficial CST-IBS/CBS (LC 214/2025).',
    },
    {
      campo: 'cClassTrib',
      valorAtual: cClassAtual,
      valorRecomendado: cClassRec,
      divergente:
        (cClassAtual !== '—' && cClassRec !== 'A_CONFIRMAR' && cClassRec !== 'ANEXO_IX_PENDENTE' && cClassAtual !== cClassRec) ||
        refOut.enquadramentoPendente,
      justificativa: refOut.enquadramentoPendente
        ? 'DEP-6: enquadramento IBS/CBS pendente de conferência oficial (sem atribuição silenciosa de 000001).'
        : 'Código cClassTrib validado em reforma.json.',
    },
  ];

  const playbookConformidade = gerarPlaybookConformidade({
    trilha: entrada.trilha,
    ncmEscrituradoEntrada: ncmEscriturado,
    ncmAtual: ncmAtualLimpo || entrada.ncmAtual,
    ncmRecomendado: ncmRec,
    ocorrencias: avaliacao.ocorrencias,
    aliquotasVigentes,
    camposComparativos,
    operacaoInterestadual: ehInterestadual,
    cBenefEfdPr,
  });

  return {
    id: entrada.id || `${entrada.trilha}-${entrada.codigoProduto || ncmRec}`,
    trilha: entrada.trilha,
    codigoProduto: entrada.codigoProduto || 'S/COD',
    descricaoProduto: entrada.descricaoProduto,
    ...(ncmEscriturado !== undefined ? { ncmEscrituradoEntrada: ncmEscriturado } : {}),
    ncmAtual: ncmAtualLimpo || entrada.ncmAtual,
    ncmRecomendado: ncmRec,
    severidade: avaliacao.severidade,
    camposComparativos,
    aliquotasVigentes,
    ocorrencias: avaliacao.ocorrencias,
    playbookConformidade,
    coberturaTabelasPr: avaliacao.coberturaTabelasPr,
    ...(sugestoesDeterministicas ? { sugestoesDeterministicas } : {}),
  };
}

export function consolidarRelatorioDePara(
  itens: ItemDeParaFiscal[],
  metadados: MetadadosConsolidacaoDePara
): RelatorioDeParaConsolidado {
  const baseKpis = calcularResumoKpisDePara(itens);
  const total = baseKpis.totalItens;
  const percentualConformidade =
    total > 0 ? Math.round((baseKpis.conformes / total) * 10000) / 100 : 0;

  const traceBase = resolverRastreabilidadeSnapshot(metadados.rastreabilidadeSnapshot);
  const rastreabilidadeSnapshot: RelatorioDeParaConsolidado['rastreabilidadeSnapshot'] = {
    ...traceBase,
    ...(metadados.rastreabilidadeSnapshot?.metaVersao !== undefined
      ? { metaVersao: metadados.rastreabilidadeSnapshot.metaVersao }
      : {}),
    ...(metadados.rastreabilidadeSnapshot?.rtcMode
      ? { rtcMode: metadados.rastreabilidadeSnapshot.rtcMode }
      : { rtcMode: traceBase.mode }),
  };

  return {
    versaoContrato: '1.0.0',
    geradoEm: metadados.geradoEm || new Date().toISOString(),
    trilha: metadados.trilha,
    operacao: {
      ...metadados.operacao,
      ufOrigem: String(metadados.operacao.ufOrigem || 'PR').toUpperCase(),
      ufDestino: String(metadados.operacao.ufDestino || 'PR').toUpperCase(),
    },
    rastreabilidadeSnapshot,
    resumoKpis: {
      ...baseKpis,
      total,
      conforme: baseKpis.conformes,
      bloqueante: baseKpis.bloqueantes,
      alerta: baseKpis.alertas,
      pendenciaCobertura: baseKpis.pendenciasCobertura,
      percentualConformidade,
    },
    itens,
  };
}
