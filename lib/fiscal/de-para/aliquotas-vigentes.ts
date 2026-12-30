/**
 * Motor Determinístico de Alíquotas Vigentes para o Relatório De-Para Unificado.
 * Consome diretamente matriz-icms-pr.ts, tabelas-pr.ts, difal-pr.ts, marco-legal.ts e reforma-tabela-oficial.ts,
 * sem duplicar tabelas legais e mantendo 100% de isomorfismo.
 */

import marcoLegalDefaultJson from '../../../rules/marco-legal.json';
import reformaDefaultJson from '../../../public/data/reforma.json';
import spSreBitemporalData from '../../../rules/sp-sre-bitemporal.json';
import scRicmsRegrasData from '../../../rules/sc-ricms-regras.json';
import type { Reforma } from '../../data';
import { apurarDifalEntradaPR } from '../../engine/difal-pr';
import type { ResultadoAliquotaPr } from '../../engine/matriz-icms-pr';
import { DecimalHalfEven } from '../../math/decimal-fiscal';
import {
  aliquotasDoAno,
  icmsInterestadual,
  icmsInternoUf,
  obterFaixaSimples,
  type MarcoLegal,
} from '../../marco-legal';
import {
  calcularMvaAjustadaInterestadual,
  calcularMvaEfetivaSc,
  resolverAliquotaPrSegura,
  resolverCestMvaSeguro,
} from '../cest-mva-resolver';
import {
  buscarClassTribPorNcmOficial,
  sanitizarParClassTribReducao,
  validarClassTribOficial,
} from '../reforma-tabela-oficial';
import { validarCClassTribMedicoAnexoXii } from '../refino-cclasstrib-beneficios';
import {
  detectarAliquotaZeroCestaPisCofins,
  detectarMonofasiaPisCofins,
} from '../matriz-tributaria-saida';
import { consultarImpostoSeletivoMp1399 } from '../../engine/imposto-seletivo-mp1399';
import { resolverVigenciaReforma } from '../contexto-temporal-regime';
import type { AliquotasVigentesDePara } from '../../types/de-para-fiscal';

export interface EntradaAliquotasVigentesDePara {
  ncm: string;
  cest?: string;
  origemTabelaA?: string | number;
  ufOrigem: string;
  ufDestino: string;
  crtEmitente?: '1' | '2' | '3' | '4' | number;
  crtDestinatario?: '1' | '2' | '3' | '4' | number;
  destinatarioContribuinte?: boolean;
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
  modoEstritoBinomio?: boolean;
  cstPisEntrada?: string;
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
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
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
  marco?: MarcoLegal,
  ncm?: string,
  cstPisEntrada?: string
): AliquotasVigentesDePara['pisCofinsOuSimples'] {
  const norm = normalizarRegime(regime);
  const mono = detectarMonofasiaPisCofins(ncm);
  const ehMonofasico = mono.ehMonofasico || String(cstPisEntrada ?? '').trim() === '04';

  if (norm === 'simples_hibrido' || norm === 'sn_hibrido') {
    return {
      modalidade: 'SIMPLES_HIBRIDO',
      cstPisCofins: ehMonofasico ? '04' : '49',
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: ehMonofasico
        ? `Simples Híbrido — segregação monofásica PIS/COFINS (${mono.fundamento || 'CST 04'}) preservada com IBS/CBS por fora.`
        : 'Simples Híbrido (Res. CGSN 186/2026 / LC 214): ICMS no DAS com IBS/CBS por fora.',
    };
  }

  if (ehRegimeSimples(norm)) {
    let obs = 'Tributos federais unificados no DAS (LC nº 123/2006).';
    if (marco && typeof rbt12 === 'number' && Number.isFinite(rbt12) && rbt12 > 0) {
      const faixa = obterFaixaSimples(marco, rbt12);
      const aliqEfetiva = r2(((rbt12 * faixa.aliquota_nominal_pct) / 100 - faixa.deducao) / rbt12 * 100);
      obs = `Simples Nacional Anexo I Faixa ${faixa.faixa} (alíquota efetiva DAS ${aliqEfetiva}%).`;
    }
    if (ehMonofasico) {
      obs = `${obs} Segregação monofásica PGDAS-D (${mono.fundamento || 'CST 04'}).`;
    }
    return {
      modalidade: 'SIMPLES_NACIONAL_DAS',
      cstPisCofins: ehMonofasico ? '04' : '49',
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: obs,
    };
  }

  if (ano >= 2027) {
    return {
      modalidade: 'EXTINTO_CBS_2027',
      cstPisCofins: ehMonofasico ? '04' : '49',
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: 'PIS/COFINS extintos em 2027+ e substituídos pela CBS (EC nº 132/2023 e LC nº 214/2025).',
    };
  }

  const ehReal = norm === 'real' || norm === 'lr' || norm === 'lucro_real';
  const modalidadeBase = ehReal ? 'PIS_COFINS_NAO_CUMULATIVO' : 'PIS_COFINS_CUMULATIVO';
  if (mono.ehMonofasico) {
    return {
      modalidade: modalidadeBase,
      cstPisCofins: '04',
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: `Tributação monofásica na revenda (CST 04 — alíquota zero; ${mono.fundamento || 'Lei nº 13.097/2015'}).`,
    };
  }
  if (detectarAliquotaZeroCestaPisCofins(ncm)) {
    return {
      modalidade: modalidadeBase,
      cstPisCofins: '06',
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: 'Alíquota zero de PIS/COFINS — Cesta Básica (CST 06, Lei nº 10.925/2004, art. 1º).',
    };
  }

  if (ehReal) {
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

export interface ResultadoAliquotaModalUfBitemporal {
  uf: string;
  aliquotaBasePct: number;
  fecopPct: number;
  aliquotaTotalPct: number;
  dispositivoLegal: string;
  ehCombustivelMonofasico: boolean;
  aliqPrDetalhe?: ResultadoAliquotaPr;
}

/**
 * Resolve alíquota modal/seletiva bitemporal multi-UF (`PR`: 18% / 19% / 19,5% + FECOP Anexo XII;
 * `SP`: 18% modal sem FECOP; `SC`: 17% modal sem FECOP; demais UFs: tabela interna padrão).
 */
export function resolverAliquotaModalUfBitemporal(
  ufRaw: string,
  ncmRaw?: string | null,
  dataFatoGerador?: string | null,
  opcoes?: { ehParteOuPeca?: boolean; descricao?: string | null; marcoLegal?: MarcoLegal | null }
): ResultadoAliquotaModalUfBitemporal {
  const uf = normalizarUf(ufRaw) || 'PR';
  const ncm = limparDigitos(ncmRaw);
  const data = normalizarData(dataFatoGerador);
  const aliqPr = resolverAliquotaPrSegura(ncm, data, {
    ehParteOuPeca: Boolean(opcoes?.ehParteOuPeca),
    descricao: opcoes?.descricao,
  });

  if (uf === 'PR') {
    return {
      uf: 'PR',
      aliquotaBasePct: aliqPr.aliquotaBasePct,
      fecopPct: aliqPr.fecopPct,
      aliquotaTotalPct: aliqPr.aliquotaTotalPct,
      dispositivoLegal: aliqPr.dispositivoLegal,
      ehCombustivelMonofasico: aliqPr.ehCombustivelMonofasico,
      aliqPrDetalhe: aliqPr,
    };
  }

  if (uf === 'SP') {
    return {
      uf: 'SP',
      aliquotaBasePct: Number(spSreBitemporalData.aliquotaModalPct ?? 18),
      fecopPct: Number(spSreBitemporalData.fecopPct ?? 0),
      aliquotaTotalPct: Number(spSreBitemporalData.aliquotaModalPct ?? 18),
      dispositivoLegal: spSreBitemporalData.dispositivoModal,
      ehCombustivelMonofasico: aliqPr.ehCombustivelMonofasico,
    };
  }

  if (uf === 'SC') {
    return {
      uf: 'SC',
      aliquotaBasePct: Number(scRicmsRegrasData.aliquotaModalPct ?? 17),
      fecopPct: Number(scRicmsRegrasData.fecopPct ?? 0),
      aliquotaTotalPct: Number(scRicmsRegrasData.aliquotaModalPct ?? 17),
      dispositivoLegal: scRicmsRegrasData.dispositivoModal,
      ehCombustivelMonofasico: aliqPr.ehCombustivelMonofasico,
    };
  }

  const marco = opcoes?.marcoLegal || (marcoLegalDefaultJson as unknown as MarcoLegal);
  const padrao = icmsInternoUf(marco, uf);
  return {
    uf,
    aliquotaBasePct: padrao,
    fecopPct: 0,
    aliquotaTotalPct: padrao,
    dispositivoLegal: `Alíquota interna de referência da UF ${uf} (${padrao}%).`,
    ehCombustivelMonofasico: aliqPr.ehCombustivelMonofasico,
  };
}

/**
 * Resolve as alíquotas vigentes (ICMS-PR + FECOP separado, multi-UF SP 18% / SC 17%,
 * Interestadual, ST/MVA com redução SC -30% Simples e MVA Ajustada em DecimalHalfEven Conv. 35/2011,
 * DIFAL PR, PIS/COFINS/Simples e Reforma IBS/CBS/IS) de forma determinística.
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

  // 1. Alíquota modal/seletiva bitemporal (PR com FECOP Anexo XII separado; SP 18% / SC 17% sem FECOP)
  const aliqPr = resolverAliquotaPrSegura(ncm, data, {
    ehParteOuPeca: Boolean(params.ehParteOuPeca),
    descricao: params.descricaoProduto,
  });
  const aliqDestinoUf = resolverAliquotaModalUfBitemporal(ufD, ncm, data, {
    ehParteOuPeca: Boolean(params.ehParteOuPeca),
    descricao: params.descricaoProduto,
    marcoLegal: marco,
  });
  const baseIcmsExibida = envolvePr ? aliqPr.aliquotaBasePct : aliqDestinoUf.aliquotaBasePct;
  const fecopExibido = envolvePr ? aliqPr.fecopPct : aliqDestinoUf.fecopPct;
  const totalIcmsExibido = envolvePr ? aliqPr.aliquotaTotalPct : aliqDestinoUf.aliquotaTotalPct;
  const marcacaoFecopErp =
    fecopExibido > 0 ? `##FECOP${fecopExibido.toFixed(2)}##` : undefined;

  // 2. Interestadual & ST/MVA (anti-colisão CEST/MVA + ondas SP/PR + SC -30% Simples + Conv. 35/2011 DecimalHalfEven)
  const origemStr = params.origemTabelaA !== undefined ? String(params.origemTabelaA).trim() : '0';
  const ehImportado = ORIGENS_IMPORTADAS.has(origemStr);
  const icmsInterEsperado = !interna
    ? icmsInterestadual(marco, ufO, ufD, ehImportado)
    : undefined;

  const crtDestEfetivo = String(
    params.crtDestinatario || (interna && ehRegimeSimples(regime) ? '1' : '3')
  );
  const destSimplesSc = ufD === 'SC' && (crtDestEfetivo === '1' || crtDestEfetivo === '4');

  const mvaRes = resolverCestMvaSeguro({
    ncm,
    cest: params.cest,
    descricao: params.descricaoProduto,
    uf: ufD,
    ufOrigem: ufO,
    ufDestino: ufD,
    dataFatoGerador: data,
    destinatarioSimplesNacional: destSimplesSc,
    modoEstritoBinomio: params.modoEstritoBinomio,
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
  } else if (mvaRes.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX') {
    stStatus = 'PENDENTE_CONFERENCIA_ANEXO_IX';
    mvaOriginalPct = 0;
    coberturaParcialMvaSt = false;
  } else if (mvaRes.cestDivergente === true || mvaRes.foraDaStConstrucaoPr === true) {
    stStatus = 'NAO_APLICAVEL';
    mvaOriginalPct = 0;
    coberturaParcialMvaSt = false;
  } else if (mvaRes.sujeitoSt) {
    stStatus = 'SUJEITO_ST';
    mvaOriginalPct = mvaRes.mvaOriginalPct;

    // Redução de 30% MVA SC para destinatário Simples Nacional (Anexo 3 RICMS/SC-01) + eventuais redutores explícitos
    let mvaReduzida =
      destSimplesSc && mvaRes.mvaEfetivaScPct !== undefined
        ? mvaRes.mvaEfetivaScPct
        : mvaOriginalPct;
    if (
      destSimplesSc &&
      mvaRes.mvaEfetivaScPct === undefined &&
      mvaRes.reducaoMvaSimplesScPct !== 30
    ) {
      mvaReduzida = calcularMvaEfetivaSc({
        mvaOriginalPct,
        destinatarioSimplesNacional: true,
        segmentoElegivel: true,
      }).mvaEfetivaPct;
    }

    if (
      typeof params.fatorRedutorMva === 'number' &&
      Number.isFinite(params.fatorRedutorMva) &&
      params.fatorRedutorMva > 0 &&
      params.fatorRedutorMva <= 1
    ) {
      mvaReduzida = new DecimalHalfEven(mvaReduzida)
        .times(params.fatorRedutorMva)
        .toDecimalPlaces(2)
        .toNumber();
    } else if (
      typeof params.coeficienteRedutorMvaPct === 'number' &&
      Number.isFinite(params.coeficienteRedutorMvaPct) &&
      params.coeficienteRedutorMvaPct > 0 &&
      params.coeficienteRedutorMvaPct <= 100
    ) {
      const fator = new DecimalHalfEven(1).minus(
        new DecimalHalfEven(params.coeficienteRedutorMvaPct).dividedBy(100)
      );
      mvaReduzida = new DecimalHalfEven(mvaReduzida).times(fator).toDecimalPlaces(2).toNumber();
    }
    mvaBaseAntesAjustePct = mvaReduzida;

    const crtEmit = String(params.crtEmitente || (ehRegimeSimples(regime) ? '1' : '3'));
    if (crtEmit === '1' || crtEmit === '4') {
      // Convênio ICMS 35/2011: Simples Nacional utiliza MVA Original (não ajustada)
      const conv35 = calcularMvaAjustadaInterestadual({
        mvaOriginalPct: mvaReduzida,
        aliqInterPct: icmsInterEsperado ?? 12,
        aliqIntraDestinoPct: aliqDestinoUf.aliquotaTotalPct,
        remetenteSimplesNacional: true,
      });
      tipoMvaAplicada = 'original_conv_35_2011';
      mvaAjustadaPct = conv35.mvaAplicadaPct;
    } else if (!interna && icmsInterEsperado !== undefined) {
      const aliqDestino = ufD === 'PR' ? aliqPr.aliquotaTotalPct : aliqDestinoUf.aliquotaTotalPct;
      const calcAj = calcularMvaAjustadaInterestadual({
        mvaOriginalPct: mvaReduzida,
        aliqInterPct: icmsInterEsperado,
        aliqIntraDestinoPct: aliqDestino,
        remetenteSimplesNacional: false,
      });
      tipoMvaAplicada = calcAj.tipoMva === 'AJUSTADA' ? 'ajustada' : 'original_interna';
      mvaAjustadaPct = calcAj.mvaAplicadaPct;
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
  let valorRiscoStEstimado: number | undefined;
  let stRetidaIndevidamente: boolean | undefined;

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
    if (diagDifal.valorRiscoStEstimado && diagDifal.valorRiscoStEstimado > 0) {
      valorRiscoStEstimado = diagDifal.valorRiscoStEstimado;
    }
    if (diagDifal.stRetidaIndevidamente) {
      stRetidaIndevidamente = true;
    }
  } else if (!interna && ufD !== 'PR' && ncm.length === 8) {
    const finNorm = String(params.finalidade || '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    const ehNaoContribuinte = params.destinatarioContribuinte === false;
    const ehConsumoOuAtivo =
      finNorm.includes('consumo') ||
      finNorm === 'uso' ||
      finNorm.includes('ativo') ||
      finNorm.includes('imobilizado');
    const ehSimplesEmitente =
      ehRegimeSimples(regime) ||
      String(params.crtEmitente || '') === '1' ||
      String(params.crtEmitente || '') === '4';
    // Dispensa constitucional (ADIs 5464 e 5469 STF): Simples Nacional não recolhe DIFAL B2C interestadual
    const aplicaDifalSaidaB2c = ehNaoContribuinte && !ehSimplesEmitente;
    if ((aplicaDifalSaidaB2c || ehConsumoOuAtivo) && stStatus !== 'MONOFASICO_AD_REM') {
      const difalDiff = new DecimalHalfEven(aliqDestinoUf.aliquotaTotalPct)
        .minus(icmsInterEsperado ?? 12)
        .toDecimalPlaces(2)
        .toNumber();
      if (difalDiff > 0) {
        difalAplicavel = true;
        difalAliquotaPct = difalDiff;
        difalBaseCalculoTipo = ehNaoContribuinte ? 'base_unica' : 'base_dupla';
      }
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
  const checkMed200004 =
    ano >= 2026
      ? validarCClassTribMedicoAnexoXii({
          cClassTrib: cClassBruto,
          ncm,
          descricao: params.descricaoProduto,
        })
      : { incompativel: false };
  const checkCt =
    ano >= 2026 && cClassBruto && !marcadorPendente && !checkMed200004.incompativel
      ? validarClassTribOficial(cClassBruto)
      : null;

  let cstIbsCbs =
    ano < 2026
      ? 'NAO_APLICAVEL_PERIODO'
      : checkMed200004.incompativel
      ? ''
      : String(params.cstIbsCbs ?? '').trim();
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
    } else if (mapeamentoOficial && !params.enquadramentoIbsCbsPendente && (!cClassBruto || checkMed200004.incompativel)) {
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
      aliqCbsNominal = 10.4;
      aliqIbsNominal = ano <= 2028 ? 0.1 : 17.7;
    }
  } else if (
    ano < 2026 ||
    ['simples', 'sn', 'mei', 'simples_nacional'].includes(normalizarRegime(regime))
  ) {
    aliqCbsNominal = 0;
    aliqIbsNominal = 0;
  }

  const fatorRed = 1 - reducaoIbsCbsPct / 100;
  const aliqCbsPct = ano < 2026 ? 0 : r2(aliqCbsNominal * fatorRed);
  const aliqIbsPct = ano < 2026 ? 0 : r2(aliqIbsNominal * fatorRed);

  const vigenciaReforma = resolverVigenciaReforma(data, ano);
  const isInfo = ncm.length === 8 ? reforma?.is_itens?.[ncm] : undefined;
  let sujeitoIs = false;
  let aliqIsPct = 0;
  if (ano >= 2027 && ncm.length === 8) {
    const resMp = consultarImpostoSeletivoMp1399({ ncm, dataOperacao: data });
    if (resMp.vigente && resMp.incide) {
      sujeitoIs = true;
      aliqIsPct = resMp.aliquotaFinalPct;
    } else if (data >= '2027-02-02' && Boolean(isInfo?.is)) {
      // Fallback para lista de reforma.json somente após o fim da noventena constitucional (02/02/2027)
      sujeitoIs = true;
      aliqIsPct = Number(isInfo?.adv ?? 0);
    }
  }

  const consultaSefaPr48_2026Aplicavel =
    params.consultaSefaPr48_2026Override !== undefined
      ? Boolean(params.consultaSefaPr48_2026Override)
      : envolvePr && ano >= 2027;
  const exibirObsConsulta48 = envolvePr && ano >= 2026;

  return {
    anoCalendario: ano,
    icmsInternoBasePrPct: baseIcmsExibida,
    fecopPct: fecopExibido,
    icmsTotalPrPct: totalIcmsExibido,
    ...(marcacaoFecopErp ? { marcacaoFecopErp } : {}),
    ...(icmsInterEsperado !== undefined ? { icmsInterestadualEsperadoPct: icmsInterEsperado } : {}),
    stStatus,
    ...(mvaRes.cestDivergente ? { cestDivergente: true } : {}),
    ...(stRetidaIndevidamente ? { stRetidaIndevidamente: true } : {}),
    ...(mvaRes.segmentosConflitantes?.length ? { segmentosConflitantes: mvaRes.segmentosConflitantes } : {}),
    ...(valorRiscoStEstimado !== undefined ? { valorRiscoStEstimado } : {}),
    ...(mvaRes.protocoloRevogado ? { protocoloRevogado: mvaRes.protocoloRevogado } : {}),
    ...(mvaRes.mvaEstimadaPendenteConfirmacao !== undefined
      ? { mvaEstimadaPendenteConfirmacao: mvaRes.mvaEstimadaPendenteConfirmacao }
      : {}),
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
    pisCofinsOuSimples: resolverFederalOuSimples(
      regime,
      ano,
      params.rbt12Simples,
      marco,
      ncm,
      params.cstPisEntrada
    ),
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
      vigenciaReforma,
    },
    consultaSefaPr48_2026Aplicavel,
    ...(exibirObsConsulta48
      ? {
          observacaoConsultaSefaPr48_2026: consultaSefaPr48_2026Aplicavel
            ? 'Consulta SEFA/PR nº 48/2026 ATIVA: IBS e CBS compõem a base de cálculo do ICMS/PR.'
            : 'Consulta SEFA/PR nº 48/2026 NÃO aplicada (Excluído): CBS e IBS na transição de 2026 (ano-teste) não compõem a base de cálculo do ICMS/PR.',
        }
      : {}),
  };
}
