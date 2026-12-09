/**
 * Motor Determinístico de Alíquotas Vigentes para o Relatório De-Para Unificado.
 * Consome diretamente matriz-icms-pr.ts, tabelas-pr.ts, difal-pr.ts, marco-legal.ts e reforma-tabela-oficial.ts,
 * sem duplicar tabelas legais e mantendo 100% de isomorfismo.
 */

import marcoLegalDefaultJson from '../../../rules/marco-legal.json';
import reformaDefaultJson from '../../../public/data/reforma.json';
import type { Reforma } from '../../data';
import { apurarDifalEntradaPR } from '../../engine/difal-pr';
import {
  aliquotasDoAno,
  calcularMvaAjustada,
  icmsInterestadual,
  icmsInternoUf,
  obterFaixaSimples,
  type MarcoLegal,
} from '../../marco-legal';
import { resolverAliquotaPrSegura, resolverCestMvaSeguro } from '../cest-mva-resolver';
import {
  buscarClassTribPorNcmOficial,
  sanitizarParClassTribReducao,
  validarClassTribOficial,
} from '../reforma-tabela-oficial';
import type { AliquotasVigentesDePara } from '../../types/de-para-fiscal';

export interface EntradaAliquotasVigentesDePara {
  ncm: string;
  cest?: string;
  origemTabelaA?: string | number;
  ufOrigem: string;
  ufDestino: string;
  crtEmitente?: '1' | '2' | '3' | '4' | number;
  crtDestinatario?: '1' | '2' | '3' | '4' | number;
  regimeTributario?: string;
  finalidade?: string;
  cfop?: string;
  dataFatoGerador?: string;
  anoCalendario?: number;
  ehParteOuPeca?: boolean;
  rbt12Simples?: number;
  coeficienteRedutorMvaPct?: number;
  fatorRedutorMva?: number;
  cClassTrib?: string;
  cstIbsCbs?: string;
  enquadramentoIbsCbsPendente?: boolean;
  requerConferenciaAnexoIX?: boolean;
  consultaSefaPr48_2026Override?: boolean;
  descricaoProduto?: string;
  registroMapaConfirmado?: boolean;
  usoAgropecuarioConfirmado?: boolean;
  marcoLegal?: MarcoLegal | null;
  reforma?: Reforma | null;
}

const r2 = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;
const ORIGENS_IMPORTADAS = new Set(['1', '2', '3', '8']);

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function normalizarUf(uf?: string | null): string {
  return String(uf ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 2);
}

function normalizarData(data?: string | null): string {
  if (!data) return new Date().toISOString().slice(0, 10);
  const s = String(data).trim();
  if (s.includes('T')) return s.split('T')[0];
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
}

function resolverAno(ano?: number, data?: string): number {
  if (typeof ano === 'number' && Number.isFinite(ano) && ano >= 2000) return Math.trunc(ano);
  if (data && /^\d{4}/.test(data)) return Number(data.slice(0, 4));
  return 2026;
}

function normalizarRegime(regime?: string): string {
  return String(regime || 'presumido')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function ehRegimeSimples(regime?: string): boolean {
  const r = normalizarRegime(regime);
  return (
    r === 'simples' ||
    r === 'simples_hibrido' ||
    r === 'sn' ||
    r === 'sn_sublimite' ||
    r === 'sn_hibrido' ||
    r === 'mei' ||
    r === 'simples_nacional'
  );
}

function resolverFederalOuSimples(
  regime: string,
  ano: number,
  rbt12?: number,
  marco?: MarcoLegal
): AliquotasVigentesDePara['pisCofinsOuSimples'] {
  const norm = normalizarRegime(regime);

  if (norm === 'simples_hibrido' || norm === 'sn_hibrido') {
    return {
      modalidade: 'SIMPLES_HIBRIDO',
      cstPisCofins: '49',
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: 'Simples Híbrido (Res. CGSN 186/2026 / LC 214): ICMS no DAS com IBS/CBS por fora.',
    };
  }

  if (ehRegimeSimples(norm)) {
    let obs = 'Tributos federais unificados no DAS (LC nº 123/2006).';
    if (marco && typeof rbt12 === 'number' && Number.isFinite(rbt12) && rbt12 > 0) {
      const faixa = obterFaixaSimples(marco, rbt12);
      const aliqEfetiva = r2(((rbt12 * faixa.aliquota_nominal_pct) / 100 - faixa.deducao) / rbt12 * 100);
      obs = `Simples Nacional Anexo I Faixa ${faixa.faixa} (alíquota efetiva DAS ${aliqEfetiva}%).`;
    }
    return {
      modalidade: 'SIMPLES_NACIONAL_DAS',
      cstPisCofins: '49',
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: obs,
    };
  }

  if (ano >= 2027) {
    return {
      modalidade: 'EXTINTO_CBS_2027',
      cstPisCofins: '49',
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: 'PIS/COFINS extintos em 2027+ e substituídos pela CBS (EC nº 132/2023 e LC nº 214/2025).',
    };
  }

  if (norm === 'real' || norm === 'lr' || norm === 'lucro_real') {
    return {
      modalidade: 'PIS_COFINS_NAO_CUMULATIVO',
      cstPisCofins: '01',
      aliqPisPct: 1.65,
      aliqCofinsPct: 7.6,
    };
  }

  return {
    modalidade: 'PIS_COFINS_CUMULATIVO',
    cstPisCofins: '01',
    aliqPisPct: 0.65,
    aliqCofinsPct: 3.0,
  };
}

/**
 * Resolve as alíquotas vigentes (ICMS-PR + FECOP separado, Interestadual, ST/MVA com coeficiente
 * redutor antes do ajuste, DIFAL PR, PIS/COFINS/Simples e Reforma IBS/CBS/IS) de forma determinística.
 */
export function resolverAliquotasVigentesDePara(
  params: EntradaAliquotasVigentesDePara
): AliquotasVigentesDePara {
  const ncm = limparDigitos(params.ncm);
  const ufO = normalizarUf(params.ufOrigem) || 'PR';
  const ufD = normalizarUf(params.ufDestino) || ufO;
  const interna = ufO === ufD;
  const envolvePr = ufO === 'PR' || ufD === 'PR';
  const data = params.dataFatoGerador
    ? normalizarData(params.dataFatoGerador)
    : typeof params.anoCalendario === 'number' &&
        Number.isFinite(params.anoCalendario) &&
        params.anoCalendario >= 2000
      ? `${Math.trunc(params.anoCalendario)}-06-01`
      : normalizarData(params.dataFatoGerador);
  const ano = resolverAno(params.anoCalendario, data);
  const regime = params.regimeTributario || (String(params.crtEmitente) === '1' ? 'simples' : 'presumido');

  const marco = (params.marcoLegal || (marcoLegalDefaultJson as unknown as MarcoLegal));
  const reforma = (params.reforma || (reformaDefaultJson as unknown as Reforma));

  // 1. ICMS-PR + FECOP (Anexo XII) rigorosamente separados
  const aliqPr = resolverAliquotaPrSegura(ncm, data, {
    ehParteOuPeca: Boolean(params.ehParteOuPeca),
    descricao: params.descricaoProduto,
  });
  const marcacaoFecopErp =
    aliqPr.fecopPct > 0 ? `##FECOP${aliqPr.fecopPct.toFixed(2)}##` : undefined;

  // 2. Interestadual & ST/MVA (anti-colisão CEST/MVA + revogações PR/SP + Simples Conv. 35/2011)
  const origemStr = params.origemTabelaA !== undefined ? String(params.origemTabelaA).trim() : '0';
  const ehImportado = ORIGENS_IMPORTADAS.has(origemStr);
  const icmsInterEsperado = !interna
    ? icmsInterestadual(marco, ufO, ufD, ehImportado)
    : undefined;

  const mvaRes = resolverCestMvaSeguro({
    ncm,
    cest: params.cest,
    descricao: params.descricaoProduto,
    uf: ufD,
    ufOrigem: ufO,
    ufDestino: ufD,
    dataFatoGerador: data,
  });

  let stStatus: AliquotasVigentesDePara['stStatus'] = 'NAO_APLICAVEL';
  let mvaOriginalPct = 0;
  let mvaBaseAntesAjustePct: number | undefined;
  let mvaAjustadaPct: number | undefined;
  let tipoMvaAplicada: AliquotasVigentesDePara['tipoMvaAplicada'] = 'nao_aplicavel';
  let coberturaParcialMvaSt: boolean | undefined;

  if (mvaRes.ehMonofasico || aliqPr.ehCombustivelMonofasico) {
    stStatus = 'MONOFASICO_AD_REM';
  } else if (mvaRes.excluidoDaSt) {
    stStatus = 'EXCLUIDO_ST_PR';
    mvaOriginalPct = 0;
    mvaAjustadaPct = 0;
  } else if (mvaRes.sujeitoSt) {
    stStatus = 'SUJEITO_ST';
    mvaOriginalPct = mvaRes.mvaOriginalPct;

    // Aplicação do coeficiente redutor sobre a MVA Original ANTES da fórmula da MVA Ajustada
    let mvaReduzida = mvaOriginalPct;
    if (
      typeof params.fatorRedutorMva === 'number' &&
      Number.isFinite(params.fatorRedutorMva) &&
      params.fatorRedutorMva > 0 &&
      params.fatorRedutorMva <= 1
    ) {
      mvaReduzida = r2(mvaOriginalPct * params.fatorRedutorMva);
    } else if (
      typeof params.coeficienteRedutorMvaPct === 'number' &&
      Number.isFinite(params.coeficienteRedutorMvaPct) &&
      params.coeficienteRedutorMvaPct > 0 &&
      params.coeficienteRedutorMvaPct <= 100
    ) {
      mvaReduzida = r2(mvaOriginalPct * (1 - params.coeficienteRedutorMvaPct / 100));
    }
    mvaBaseAntesAjustePct = mvaReduzida;

    const crtEmit = String(params.crtEmitente || (ehRegimeSimples(regime) ? '1' : '3'));
    if (crtEmit === '1' || crtEmit === '4') {
      // Convênio ICMS 35/2011: Simples Nacional utiliza MVA Original (não ajustada)
      tipoMvaAplicada = 'original_conv_35_2011';
      mvaAjustadaPct = mvaReduzida;
    } else if (!interna && icmsInterEsperado !== undefined) {
      tipoMvaAplicada = 'ajustada';
      const aliqDestino = ufD === 'PR' ? aliqPr.aliquotaTotalPct : icmsInternoUf(marco, ufD);
      mvaAjustadaPct = calcularMvaAjustada(mvaReduzida, icmsInterEsperado, aliqDestino);
    } else {
      tipoMvaAplicada = 'original_interna';
      mvaAjustadaPct = mvaReduzida;
    }
  } else if (envolvePr && ncm.length === 8) {
    stStatus = 'NAO_LISTADO_TABELA_PARCIAL';
    coberturaParcialMvaSt = true;
  }

  // 3. DIFAL PR via difal-pr.ts
  let difalAplicavel = false;
  let difalAliquotaPct: number | undefined;
  let difalBaseCalculoTipo: AliquotasVigentesDePara['difalBaseCalculoTipo'] = 'nao_aplicavel';

  if (!interna && ufD === 'PR' && ncm.length === 8) {
    const crtDest = String(params.crtDestinatario || (ehRegimeSimples(regime) ? '1' : '3')) as '1' | '2' | '3' | '4';
    const crtEmit = String(params.crtEmitente || '3') as '1' | '2' | '3' | '4';
    const origemNorm = (['0', '1', '2', '3', '4', '5', '6', '7', '8'].includes(origemStr)
      ? origemStr
      : '0') as '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8';
    const diagDifal = apurarDifalEntradaPR({
      ncm,
      cest: params.cest,
      cfop: params.cfop,
      origemMercadoria: origemNorm,
      finalidadeEntrada: params.finalidade || 'comercializacao',
      crtEmitente: crtEmit,
      crtDestinatario: crtDest,
      ufEmitente: ufO,
      ufDestinatario: ufD,
      dataFatoGerador: data,
      vProd: 1000,
      pIcmsOrigemPct: icmsInterEsperado,
      sujeitoStInternaPr: stStatus === 'SUJEITO_ST',
      aliqInternaPrOverridePct: aliqPr.aliquotaBasePct,
      aliqFecopPrOverridePct: aliqPr.fecopPct,
    });
    if (diagDifal.sujeitoDifal) {
      difalAplicavel = true;
      difalAliquotaPct = r2(
        Math.max(0, (diagDifal.aliquotaInternaEfetiva || aliqPr.aliquotaTotalPct) - diagDifal.aliquotaOrigem)
      );
      difalBaseCalculoTipo = diagDifal.modalidadeBase === 'base_dupla' ? 'base_dupla' : 'base_unica';
    }
  }

  // 4. Reforma Tributária (IBS/CBS/IS) preservando DEP-6 e corte temporal < 2026
  const mapeamentoOficial =
    ano >= 2026
      ? buscarClassTribPorNcmOficial(ncm, {
          descricao: params.descricaoProduto,
          registroMapaConfirmado: params.registroMapaConfirmado,
          usoAgropecuarioConfirmado: params.usoAgropecuarioConfirmado,
        })
      : null;
  const cClassBruto = String(params.cClassTrib ?? '').trim();
  const marcadorPendente = cClassBruto === 'A_CONFIRMAR' || cClassBruto === 'ANEXO_IX_PENDENTE';
  const checkCt =
    ano >= 2026 && cClassBruto && !marcadorPendente
      ? validarClassTribOficial(cClassBruto)
      : null;

  let cstIbsCbs = ano < 2026 ? 'NAO_APLICAVEL_PERIODO' : String(params.cstIbsCbs ?? '').trim();
  let cClassTrib = ano < 2026 ? 'NAO_APLICAVEL_PERIODO' : '';
  let reducaoIbsCbsPct = 0;
  let enquadramentoPendente =
    ano < 2026
      ? false
      : Boolean(params.enquadramentoIbsCbsPendente || params.requerConferenciaAnexoIX);

  if (ano < 2026) {
    cstIbsCbs = 'NAO_APLICAVEL_PERIODO';
    cClassTrib = 'NAO_APLICAVEL_PERIODO';
    reducaoIbsCbsPct = 0;
    enquadramentoPendente = false;
  } else {
    if (checkCt?.valido && !enquadramentoPendente) {
      cClassTrib = checkCt.codigo;
      cstIbsCbs = cstIbsCbs || checkCt.cstOficial;
      reducaoIbsCbsPct = checkCt.reducaoOficialPct;
    } else if (mapeamentoOficial && !params.enquadramentoIbsCbsPendente && !cClassBruto) {
      cClassTrib = mapeamentoOficial.cClassTrib;
      cstIbsCbs = cstIbsCbs || mapeamentoOficial.cstIbsCbs;
      reducaoIbsCbsPct = mapeamentoOficial.reducaoIbsCbsPct;
      enquadramentoPendente = Boolean(
        mapeamentoOficial.enquadramentoPendente || mapeamentoOficial.requerConferenciaAnexoIX
      );
    } else {
      // DEP-6: sem fallback silencioso '000001'
      cClassTrib = '';
      enquadramentoPendente = true;
    }

    const sanitizadoRef = sanitizarParClassTribReducao({
      cClassTrib,
      cstIbsCbs,
      reducaoIbsCbsPct,
      ncm,
      operacao: params.finalidade || (interna ? 'interna' : 'interestadual'),
      descricao: params.descricaoProduto,
    });
    cClassTrib = sanitizadoRef.cClassTrib;
    cstIbsCbs = sanitizadoRef.cstIbsCbs;
    reducaoIbsCbsPct = sanitizadoRef.reducaoIbsCbsPct;
  }

  const requerConferenciaAnexoIX =
    ano < 2026
      ? false
      : Boolean(params.requerConferenciaAnexoIX || mapeamentoOficial?.requerConferenciaAnexoIX);

  let aliqCbsNominal = ano < 2026 ? 0 : 0.9;
  let aliqIbsNominal = ano < 2026 ? 0 : 0.1;
  if (ano >= 2027) {
    try {
      const aliqAno = aliquotasDoAno(reforma, marco, ano, ufD);
      aliqCbsNominal = aliqAno.cbs;
      aliqIbsNominal = aliqAno.ibs;
    } catch {
      aliqCbsNominal = 8.8;
      aliqIbsNominal = 17.7;
    }
  } else if (
    ano < 2026 ||
    normalizarRegime(regime) === 'simples' ||
    normalizarRegime(regime) === 'sn' ||
    normalizarRegime(regime) === 'mei'
  ) {
    aliqCbsNominal = 0;
    aliqIbsNominal = 0;
  }

  const fatorRed = 1 - reducaoIbsCbsPct / 100;
  const aliqCbsPct = ano < 2026 ? 0 : r2(aliqCbsNominal * fatorRed);
  const aliqIbsPct = ano < 2026 ? 0 : r2(aliqIbsNominal * fatorRed);

  const isInfo = ncm.length === 8 ? reforma?.is_itens?.[ncm] : undefined;
  const sujeitoIs = Boolean(isInfo?.is) && ano >= 2027;
  const aliqIsPct = sujeitoIs ? Number(isInfo?.adv ?? 0) : 0;

  const consultaSefaPr48_2026Aplicavel =
    params.consultaSefaPr48_2026Override !== undefined
      ? Boolean(params.consultaSefaPr48_2026Override)
      : envolvePr && ano >= 2026;

  return {
    anoCalendario: ano,
    icmsInternoBasePrPct: aliqPr.aliquotaBasePct,
    fecopPct: aliqPr.fecopPct,
    icmsTotalPrPct: aliqPr.aliquotaTotalPct,
    ...(marcacaoFecopErp ? { marcacaoFecopErp } : {}),
    ...(icmsInterEsperado !== undefined ? { icmsInterestadualEsperadoPct: icmsInterEsperado } : {}),
    stStatus,
    mvaOriginalPct,
    ...(params.coeficienteRedutorMvaPct !== undefined
      ? { coeficienteRedutorMvaPct: params.coeficienteRedutorMvaPct }
      : {}),
    ...(mvaBaseAntesAjustePct !== undefined ? { mvaBaseAntesAjustePct } : {}),
    ...(mvaAjustadaPct !== undefined ? { mvaAjustadaPct } : {}),
    tipoMvaAplicada,
    ...(mvaRes.decretoExclusao ? { decretoExclusaoSt: mvaRes.decretoExclusao } : {}),
    ...(coberturaParcialMvaSt ? { coberturaParcialMvaSt: true } : {}),
    difalAplicavel,
    ...(difalAliquotaPct !== undefined ? { difalAliquotaPct } : {}),
    difalBaseCalculoTipo,
    regimeTributario: regime,
    pisCofinsOuSimples: resolverFederalOuSimples(regime, ano, params.rbt12Simples, marco),
    reformaTributaria: {
      cstIbsCbs,
      cClassTrib,
      reducaoIbsCbsPct,
      aliqCbsPct,
      aliqIbsPct,
      sujeitoIs,
      aliqIsPct,
      enquadramentoPendente,
      ...(requerConferenciaAnexoIX ? { requerConferenciaAnexoIX: true } : {}),
    },
    consultaSefaPr48_2026Aplicavel,
    ...(consultaSefaPr48_2026Aplicavel
      ? {
          observacaoConsultaSefaPr48_2026:
            'Consulta SEFA/PR nº 48/2026: CBS e IBS na transição (2026+) não compõem a base de cálculo do ICMS/PR.',
        }
      : {}),
  };
}
