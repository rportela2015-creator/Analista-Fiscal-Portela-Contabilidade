/**
 * Camada Isomórfica Multi-UF (PR, SP, SC, RS) — Motor Tributário v8.5 (Fase F3).
 *
 * Consome exclusivamente os artefatos versionados gerados pela F1/F2:
 *  - rules/uf/sp-icms.json
 *  - rules/uf/sc-icms.json
 *  - rules/uf/rs-icms.json
 *  - rules/uf/manifest.json
 *  - rules/mva-st-pr.json, rules/cbenef-pr.json, rules/icms-pr-matriz.json (via engine PR)
 *
 * 100% isomórfico (`DEP-1`): zero imports de `node:*`, `components/*` ou `app/*`.
 */

import spIcmsData from '../../rules/uf/sp-icms.json';
import scIcmsData from '../../rules/uf/sc-icms.json';
import rsIcmsData from '../../rules/uf/rs-icms.json';
import manifestUfData from '../../rules/uf/manifest.json';
import { resolverAliquotaPrBitemporal, verificarExclusaoStPr } from './matriz-icms-pr';
import {
  consultarMetadadosCbenefPr,
  consultarMvaStPr,
  resolverCbenefPr,
  type AjusteEfdCbenefPr,
} from './tabelas-pr';

export interface ResultadoAliquotaUf {
  uf: string;
  nomeEstado: string;
  aliquotaModalPct: number;
  aliquotaInternaPct: number;
  fecopPct: number;
  aliquotaTotalPct: number;
  dispositivoLegal: string;
  manifestoSha256: string;
  cobertaOficialmente: boolean;
}

export interface ResultadoStUf {
  uf: string;
  sujeitoSt: boolean | null;
  stOrigemStatus:
    | 'SUJEITO_ST'
    | 'LISTADO_VIGENTE_SC'
    | 'EXCLUIDO_ST_PR'
    | 'MONOFASICO_AD_REM'
    | 'NAO_LISTADO_PARCIAL_SC'
    | 'NAO_APLICAVEL';
  mvaOriginalPct: number | null;
  mvaInternaPct?: number | null;
  mvaInterestadualPct?: number | null;
  mvaInterestadual4Pct?: number | null;
  mvaStatus: 'OFICIAL_TABELA' | 'PENDENTE_PORTARIA_SRE' | 'NAO_LISTADO' | 'NAO_APLICAVEL';
  cest?: string | null;
  anexoCat68?: string;
  secao?: string;
  segmento?: string;
  descricao?: string;
  protocoloComPrRevogado?: boolean;
  decretoExclusao?: string;
  atoLegal?: string;
  observacao?: string;
}

export interface EntradaCompraInterestadualPr {
  ufFornecedor: string;
  regimeFornecedor: '1' | '2' | '3' | '4' | number | string;
  ncm: string;
  cest?: string | null;
  origemMercadoria?: string | number | null;
  precoUnitario: number;
  freteUnitario?: number;
  ipiUnitario?: number;
  regimeAdquirentePr: string;
  finalidade?: 'REVENDA' | 'USO_CONSUMO_ATIVO' | string;
  dataFatoGerador?: string | null;
  taxaCapitalGiroMensalPct?: number;
  prazoMedioEstoqueDias?: number;
  mvaOriginalOverridePct?: number | null;
}

export interface ResultadoCompraInterestadualPr {
  ufFornecedor: string;
  ufDestino: 'PR';
  ncm: string;
  cest?: string;
  aliquotaInterestadualEfetivaPct: number;
  aliquotaInternaPrPct: number;
  sujeitoStPr: boolean;
  tipoMvaAplicada: 'AJUSTADA' | 'ORIGINAL_CONV_35_2011' | 'ORIGINAL_INTERNA' | 'NAO_APLICAVEL';
  mvaOriginalPct: number;
  mvaAplicadaPct: number;
  icmsOrigemValor: number;
  icmsStValor: number;
  antecipacaoArt16Valor: number;
  difalBaseDuplaValor: number;
  creditoRecuperavelIcms: number;
  desembolsoAntecipadoCaixa: number;
  custoCapitalGiro: number;
  custoEfetivoAterrissado: number;
  protocoloComPrRevogado: boolean;
  stOrigem: ResultadoStUf;
  selosFiscais: string[];
  alertasFiscais: string[];
  justificativaTributaria: string;
}

export interface RegraNfeUf {
  codigoRegra: string;
  grupoXml: string;
  severidade: string;
  cstsAfetados: string[];
  descricao: string;
  baseLegal: string;
}

export interface ResultadoValidacaoCbenefMultiUf {
  ufEmitente: string;
  cBenef: string;
  valido: boolean;
  bloqueado: boolean;
  norma?: string;
  codigoRegraViolada?: string;
  regrasAplicadas: string[];
  ajusteEfd?: AjusteEfdCbenefPr;
  instrucaoEfdE115?: string;
  observacao: string;
}

const UFS_NOMES: Record<string, string> = {
  PR: 'Paraná',
  SP: 'São Paulo',
  SC: 'Santa Catarina',
  RS: 'Rio Grande do Sul',
};

const ORIGENS_IMPORTADAS = new Set(['1', '2', '3', '8']);
const PREFIXOS_AMPARA_RS = ['2203', '2204', '2208', '2402', '3303'];
const PREFIXOS_SC_PROTOCOLO_PR_REVOGADO = [
  '3003', '3004', '3303', '3304', '3305', '3307',
  '3401', '3402', '3917', '4820', '6907', '7318',
  '8471', '8507', '8517', '8528', '8539', '8708',
  '1704', '1806', '1902', '1905',
];

function r2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function finiteOrZero(val: unknown): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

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

function normalizarCst2(cst?: string | null): string {
  const d = limparDigitos(cst);
  if (!d) return '';
  return d.padStart(2, '0').slice(-2);
}

interface ItemTabelaUfGenerico {
  ncm: string;
  prefixoNcm?: string;
  cest?: string | null;
}

function buscarItemHierarquico<T extends ItemTabelaUfGenerico>(
  itens: readonly T[],
  ncmLimpo: string,
  cestLimpo: string
): T | undefined {
  if (!Array.isArray(itens) || itens.length === 0) return undefined;

  if (ncmLimpo.length === 8 && cestLimpo.length === 7) {
    const exatoAmbos = itens.find(
      (it) => limparDigitos(it.ncm) === ncmLimpo && limparDigitos(it.cest) === cestLimpo
    );
    if (exatoAmbos) return exatoAmbos;
  }

  if (ncmLimpo.length === 8) {
    const exatoNcm = itens.find((it) => limparDigitos(it.ncm) === ncmLimpo);
    if (exatoNcm) return exatoNcm;
  }

  if (cestLimpo.length === 7) {
    const exatoCest = itens.find((it) => limparDigitos(it.cest) === cestLimpo);
    if (exatoCest) return exatoCest;
  }

  if (ncmLimpo.length >= 6) {
    const p6 = ncmLimpo.slice(0, 6);
    const match6 = itens.find((it) => {
      const pref = limparDigitos(it.prefixoNcm);
      const itNcm = limparDigitos(it.ncm);
      return pref === p6 || (itNcm.endsWith('00') && itNcm.slice(0, 6) === p6);
    });
    if (match6) return match6;
  }

  if (ncmLimpo.length >= 4) {
    const p4 = ncmLimpo.slice(0, 4);
    const match4 = itens.find((it) => {
      const pref = limparDigitos(it.prefixoNcm);
      const itNcm = limparDigitos(it.ncm);
      return pref === p4 || (itNcm.endsWith('0000') && itNcm.slice(0, 4) === p4);
    });
    if (match4) return match4;
  }

  return undefined;
}

/**
 * Consulta alíquota modal/seletiva vigente da UF (`PR`, `SP`, `SC`, `RS` ou fallback nacional)
 * vinculada ao SHA-256 do manifesto F2 (`rules/uf/manifest.json`).
 */
export function consultarAliquotaUf(
  uf: string,
  ncm?: string | null,
  dataFatoGerador?: string | null
): ResultadoAliquotaUf {
  const ufNorm = normalizarUf(uf) || 'PR';
  const ncmLimpo = limparDigitos(ncm);
  const data = dataFatoGerador || manifestUfData.dataReferencia || '2026-12-02';

  if (ufNorm === 'PR') {
    const pr = resolverAliquotaPrBitemporal(ncmLimpo, data);
    return {
      uf: 'PR',
      nomeEstado: 'Paraná',
      aliquotaModalPct: 19.5,
      aliquotaInternaPct: pr.aliquotaBasePct,
      fecopPct: pr.fecopPct,
      aliquotaTotalPct: pr.aliquotaTotalPct,
      dispositivoLegal: pr.dispositivoLegal,
      manifestoSha256: manifestUfData.schemaSqlSha256,
      cobertaOficialmente: true,
    };
  }

  if (ufNorm === 'SP') {
    return {
      uf: 'SP',
      nomeEstado: spIcmsData.nomeEstado,
      aliquotaModalPct: Number(spIcmsData.aliquotaModal),
      aliquotaInternaPct: Number(spIcmsData.aliquotaModal),
      fecopPct: 0,
      aliquotaTotalPct: Number(spIcmsData.aliquotaModal),
      dispositivoLegal: 'RICMS/SP Decreto nº 45.490/2000, art. 52 (alíquota modal 18%)',
      manifestoSha256: manifestUfData.ufs.SP.sha256,
      cobertaOficialmente: true,
    };
  }

  if (ufNorm === 'SC') {
    return {
      uf: 'SC',
      nomeEstado: scIcmsData.nomeEstado,
      aliquotaModalPct: Number(scIcmsData.aliquotaModal),
      aliquotaInternaPct: Number(scIcmsData.aliquotaModal),
      fecopPct: 0,
      aliquotaTotalPct: Number(scIcmsData.aliquotaModal),
      dispositivoLegal: 'RICMS/SC-01 Decreto nº 2.870/2001, art. 26 (alíquota modal 17%)',
      manifestoSha256: manifestUfData.ufs.SC.sha256,
      cobertaOficialmente: true,
    };
  }

  if (ufNorm === 'RS') {
    const temAmpara =
      ncmLimpo.length >= 4 && PREFIXOS_AMPARA_RS.some((p) => ncmLimpo.startsWith(p));
    const fecopRs = temAmpara ? Number(rsIcmsData.aliquotaFecopAmparaPct ?? 2) : 0;
    const baseRs = Number(rsIcmsData.aliquotaModal);
    return {
      uf: 'RS',
      nomeEstado: rsIcmsData.nomeEstado,
      aliquotaModalPct: baseRs,
      aliquotaInternaPct: baseRs,
      fecopPct: fecopRs,
      aliquotaTotalPct: r2(baseRs + fecopRs),
      dispositivoLegal: 'RICMS/RS Decreto nº 37.699/1997, Livro I, art. 27 (alíquota modal 17%)',
      manifestoSha256: manifestUfData.ufs.RS.sha256,
      cobertaOficialmente: true,
    };
  }

  return {
    uf: ufNorm,
    nomeEstado: UFS_NOMES[ufNorm] || ufNorm,
    aliquotaModalPct: 18,
    aliquotaInternaPct: 18,
    fecopPct: 0,
    aliquotaTotalPct: 18,
    dispositivoLegal: 'Alíquota interna modal padrão de referência (UF sem tabela local compilada).',
    manifestoSha256: manifestUfData.schemaSqlSha256,
    cobertaOficialmente: false,
  };
}

/**
 * Consulta sujeição à Substituição Tributária e MVA por UF (`PR`, `SP`, `SC`, `RS`)
 * preservando a transparência de `mvaOriginalPct: null` (`PENDENTE_PORTARIA_SRE`) em SP
 * e `sujeitoSt: null` (`NAO_LISTADO_PARCIAL_SC`) quando o NCM não consta na amostra parcial de SC.
 */
export function consultarStUf(
  uf: string,
  ncm: string,
  cest?: string | null,
  dataFatoGerador?: string | null
): ResultadoStUf {
  const ufNorm = normalizarUf(uf) || 'PR';
  const ncmLimpo = limparDigitos(ncm);
  const cestLimpo = limparDigitos(cest);
  const data = dataFatoGerador || manifestUfData.dataReferencia || '2026-12-02';

  if (ufNorm === 'PR') {
    const pr = consultarMvaStPr({ ncm: ncmLimpo, cest: cestLimpo || undefined, dataFatoGerador: data });
    if (pr.ehMonofasico) {
      return {
        uf: 'PR',
        sujeitoSt: false,
        stOrigemStatus: 'MONOFASICO_AD_REM',
        mvaOriginalPct: 0,
        mvaStatus: 'NAO_APLICAVEL',
        observacao: pr.motivo,
      };
    }
    if (pr.excluidoDaSt) {
      return {
        uf: 'PR',
        sujeitoSt: false,
        stOrigemStatus: 'EXCLUIDO_ST_PR',
        mvaOriginalPct: 0,
        mvaStatus: 'NAO_APLICAVEL',
        decretoExclusao: pr.decretoExclusao,
        observacao: pr.motivo,
      };
    }
    if (pr.sujeitoSt) {
      return {
        uf: 'PR',
        sujeitoSt: true,
        stOrigemStatus: 'SUJEITO_ST',
        mvaOriginalPct: pr.mvaOriginalPct,
        mvaStatus: 'OFICIAL_TABELA',
        cest: pr.cestTabela ?? (cestLimpo || null),
        segmento: pr.segmento,
        atoLegal: 'Anexo IX RICMS/PR c/c Resolução SEFA nº 571/2019',
      };
    }
    return {
      uf: 'PR',
      sujeitoSt: false,
      stOrigemStatus: 'NAO_APLICAVEL',
      mvaOriginalPct: null,
      mvaStatus: 'NAO_LISTADO',
      observacao: pr.motivo,
    };
  }

  if (ufNorm === 'SP') {
    const achado = buscarItemHierarquico(spIcmsData.itensSt as unknown as ItemTabelaUfGenerico[], ncmLimpo, cestLimpo) as
      | (typeof spIcmsData.itensSt)[number]
      | undefined;
    if (achado) {
      return {
        uf: 'SP',
        sujeitoSt: true,
        stOrigemStatus: 'SUJEITO_ST',
        mvaOriginalPct: null,
        mvaStatus: 'PENDENTE_PORTARIA_SRE',
        cest: achado.cest,
        anexoCat68: achado.anexo,
        segmento: achado.segmento,
        descricao: achado.descricao,
        atoLegal: achado.atoLegal,
        observacao:
          'Portaria CAT 68/2019 confirma sujeição ST/CEST em SP; percentual de MVA pendente de Portaria SRE específica.',
      };
    }
    return {
      uf: 'SP',
      sujeitoSt: false,
      stOrigemStatus: 'NAO_APLICAVEL',
      mvaOriginalPct: null,
      mvaStatus: 'NAO_APLICAVEL',
      observacao: `NCM ${ncmLimpo || '-'} fora dos anexos vigentes da Portaria CAT 68/2019.`,
    };
  }

  if (ufNorm === 'SC') {
    const achado = buscarItemHierarquico(scIcmsData.itensSt as unknown as ItemTabelaUfGenerico[], ncmLimpo, cestLimpo) as
      | (typeof scIcmsData.itensSt)[number]
      | undefined;
    if (achado) {
      return {
        uf: 'SC',
        sujeitoSt: true,
        stOrigemStatus: 'LISTADO_VIGENTE_SC',
        mvaOriginalPct: achado.mvaOriginalPct ?? null,
        mvaStatus: achado.mvaOriginalPct !== null ? 'OFICIAL_TABELA' : 'NAO_APLICAVEL',
        cest: achado.cest ?? null,
        secao: achado.secaoAnexo3,
        segmento: achado.segmento,
        descricao: achado.descricao,
        protocoloComPrRevogado: Boolean(achado.protocoloComPrRevogado),
        atoLegal: achado.atoLegal,
      };
    }
    const protocoloPrDenunciado =
      ncmLimpo.length >= 4 &&
      PREFIXOS_SC_PROTOCOLO_PR_REVOGADO.some((pref) => ncmLimpo.startsWith(pref));
    return {
      uf: 'SC',
      sujeitoSt: null,
      stOrigemStatus: 'NAO_LISTADO_PARCIAL_SC',
      mvaOriginalPct: null,
      mvaStatus: 'NAO_LISTADO',
      protocoloComPrRevogado: protocoloPrDenunciado,
      atoLegal: 'RICMS/SC-01 Anexo 3 e Anexo 1 (cobertura parcial local)',
      observacao: protocoloPrDenunciado
        ? `NCM ${ncmLimpo} fora das seções ST vigentes de SC e com indício de protocolo bilateral denunciado com o PR (exige recolhimento na entrada do PR — Art. 11 Anexo IX).`
        : `NCM ${ncmLimpo || '-'} não localizado nos itens vigentes extraídos do Anexo 3 RICMS/SC-01 (NAO_LISTADO_PARCIAL_SC).`,
    };
  }

  if (ufNorm === 'RS') {
    const achado = buscarItemHierarquico(rsIcmsData.itensSt as unknown as ItemTabelaUfGenerico[], ncmLimpo, cestLimpo) as
      | (typeof rsIcmsData.itensSt)[number]
      | undefined;
    if (achado) {
      return {
        uf: 'RS',
        sujeitoSt: true,
        stOrigemStatus: 'SUJEITO_ST',
        mvaOriginalPct: Number(achado.mvaInternaPct),
        mvaInternaPct: Number(achado.mvaInternaPct),
        mvaInterestadualPct: achado.mvaInterestadualPct ?? null,
        mvaInterestadual4Pct: achado.mvaInterestadual4Pct ?? null,
        mvaStatus: 'OFICIAL_TABELA',
        cest: achado.cest,
        secao: achado.itemApendice,
        segmento: achado.segmento,
        descricao: achado.descricao,
        atoLegal: achado.atoLegal,
      };
    }
    return {
      uf: 'RS',
      sujeitoSt: false,
      stOrigemStatus: 'NAO_APLICAVEL',
      mvaOriginalPct: null,
      mvaStatus: 'NAO_LISTADO',
      observacao: `NCM ${ncmLimpo || '-'} sem previsão vigente no Apêndice II do RICMS/RS.`,
    };
  }

  return {
    uf: ufNorm,
    sujeitoSt: null,
    stOrigemStatus: 'NAO_APLICAVEL',
    mvaOriginalPct: null,
    mvaStatus: 'NAO_LISTADO',
  };
}

/**
 * Avalia o custo efetivo aterrissado e obrigações tributárias para compras de
 * fornecedores de `PR`, `SP`, `SC`, `RS` (ou demais UFs) destinadas ao Paraná (`PR`).
 */
export function avaliarCompraInterestadualParaPr(
  params: EntradaCompraInterestadualPr
): ResultadoCompraInterestadualPr {
  const ufO = normalizarUf(params.ufFornecedor) || 'PR';
  const ncmLimpo = limparDigitos(params.ncm);
  const cestLimpo = limparDigitos(params.cest);
  const data = params.dataFatoGerador || manifestUfData.dataReferencia || '2026-12-02';

  const preco = finiteOrZero(params.precoUnitario);
  const frete = finiteOrZero(params.freteUnitario);
  const ipi = finiteOrZero(params.ipiUnitario);
  const baseOperacao = r2(preco + frete);
  const baseComIpi = r2(preco + frete + ipi);

  const taxaCap = finiteOrZero(params.taxaCapitalGiroMensalPct ?? 1.5) / 100;
  const prazoDias = Math.max(0, finiteOrZero(params.prazoMedioEstoqueDias ?? 45));
  const fatorCapGiro = taxaCap * (prazoDias / 30);

  const crtStr = String(params.regimeFornecedor ?? '3').trim().toUpperCase();
  const ehFornecedorSimples =
    crtStr === '1' ||
    crtStr === '2' ||
    crtStr === '4' ||
    crtStr.includes('SIMPLES') ||
    crtStr === 'SN' ||
    crtStr.includes('MEI');

  const regAdqStr = String(params.regimeAdquirentePr ?? 'presumido').trim().toUpperCase();
  const ehAdqSimples =
    regAdqStr === '1' ||
    regAdqStr === '4' ||
    regAdqStr.includes('SIMPLES') ||
    regAdqStr === 'SN' ||
    regAdqStr.includes('MEI');

  const origStr = String(params.origemMercadoria ?? '0').trim();
  const ehImportado4 = ORIGENS_IMPORTADAS.has(origStr);
  const finalidadeNorm = String(params.finalidade ?? 'REVENDA').trim().toUpperCase();
  const ehUsoConsumoAtivo =
    finalidadeNorm.includes('USO') ||
    finalidadeNorm.includes('CONSUMO') ||
    finalidadeNorm.includes('ATIVO');

  const aliqPr = resolverAliquotaPrBitemporal(ncmLimpo, data);
  const aliqInternaPrPct = aliqPr.ehCombustivelMonofasico ? 0 : aliqPr.aliquotaTotalPct;
  const exclusaoPr = verificarExclusaoStPr(ncmLimpo, cestLimpo || undefined, data);
  const stPr = consultarStUf('PR', ncmLimpo, cestLimpo || undefined, data);
  const stOrigem = consultarStUf(ufO, ncmLimpo, cestLimpo || undefined, data);

  const overrideMva =
    params.mvaOriginalOverridePct !== null &&
    params.mvaOriginalOverridePct !== undefined &&
    Number.isFinite(Number(params.mvaOriginalOverridePct)) &&
    Number(params.mvaOriginalOverridePct) > 0
      ? Number(params.mvaOriginalOverridePct)
      : null;

  const mvaBase = overrideMva ?? (stPr.mvaOriginalPct ?? 0);
  const sujeitoStPr =
    !exclusaoPr.excluidoDaSt &&
    !aliqPr.ehCombustivelMonofasico &&
    (Boolean(stPr.sujeitoSt) || overrideMva !== null) &&
    mvaBase > 0;

  const internaPr = ufO === 'PR';
  const aliqInterestadualPct = internaPr
    ? !ehFornecedorSimples && !ehAdqSimples && !sujeitoStPr && !ehUsoConsumoAtivo && aliqInternaPrPct > 12
      ? 12
      : aliqInternaPrPct
    : ehImportado4
    ? 4
    : 12;

  const icmsOrigemValor = r2(baseOperacao * (aliqInterestadualPct / 100));

  let tipoMvaAplicada: ResultadoCompraInterestadualPr['tipoMvaAplicada'] = 'NAO_APLICAVEL';
  let mvaAplicadaPct = 0;
  let icmsStValor = 0;
  let antecipacaoArt16Valor = 0;
  let difalBaseDuplaValor = 0;

  const selosFiscais: string[] = [];
  const alertasFiscais: string[] = [];

  if (internaPr) {
    selosFiscais.push(`Interna PR ${aliqInterestadualPct}%`);
  } else if (ehImportado4) {
    selosFiscais.push(`Alíq. Inter. 4% (RSF 13/12) → PR ${aliqInternaPrPct}%`);
  } else {
    selosFiscais.push(`Alíq. Inter. ${aliqInterestadualPct}% → PR ${aliqInternaPrPct}%`);
  }

  if (sujeitoStPr && !ehUsoConsumoAtivo) {
    if (internaPr) {
      tipoMvaAplicada = 'ORIGINAL_INTERNA';
      mvaAplicadaPct = r2(mvaBase);
      const baseSt = r2(baseComIpi * (1 + mvaAplicadaPct / 100));
      icmsStValor = r2(Math.max(0, baseSt * (aliqInternaPrPct / 100) - icmsOrigemValor));
    } else if (ehFornecedorSimples) {
      tipoMvaAplicada = 'ORIGINAL_CONV_35_2011';
      mvaAplicadaPct = r2(mvaBase);
      selosFiscais.push('MVA Original Conv. 35/11');
      const baseSt = r2(baseComIpi * (1 + mvaAplicadaPct / 100));
      icmsStValor = r2(Math.max(0, baseSt * (aliqInternaPrPct / 100) - icmsOrigemValor));
    } else {
      tipoMvaAplicada = 'AJUSTADA';
      const fatorAj =
        ((1 + mvaBase / 100) * (1 - aliqInterestadualPct / 100)) /
          (1 - aliqInternaPrPct / 100) -
        1;
      mvaAplicadaPct = r2(Math.max(mvaBase, fatorAj * 100));
      selosFiscais.push('MVA Ajustada');
      const baseSt = r2(baseComIpi * (1 + mvaAplicadaPct / 100));
      icmsStValor = r2(Math.max(0, baseSt * (aliqInternaPrPct / 100) - icmsOrigemValor));
    }
  } else if (!internaPr && ehUsoConsumoAtivo) {
    // DIFAL Base Dupla (LC 190/2022 + Art. 8 §12 RICMS/PR)
    const icmsOrigemDifal = r2(baseComIpi * (aliqInterestadualPct / 100));
    const baseSemIcms = baseComIpi - icmsOrigemDifal;
    const baseDupla = aliqInternaPrPct < 100 ? baseSemIcms / (1 - aliqInternaPrPct / 100) : baseComIpi;
    difalBaseDuplaValor = r2(Math.max(0, baseDupla * (aliqInternaPrPct / 100) - icmsOrigemDifal));
    selosFiscais.push('DIFAL Base Dupla LC 190/22');
  } else if (!internaPr && !sujeitoStPr && (ehAdqSimples || ehImportado4)) {
    const diffPct = Math.max(0, aliqInternaPrPct - aliqInterestadualPct);
    antecipacaoArt16Valor = r2(baseComIpi * (diffPct / 100));
    selosFiscais.push('Antecipação Art. 16 RICMS/PR');
  }

  const protocoloComPrRevogado = !internaPr && ufO === 'SC' && Boolean(stOrigem.protocoloComPrRevogado);
  if (protocoloComPrRevogado) {
    selosFiscais.push('Art. 11 Anexo IX PR (Protocolo SC denunciado)');
    alertasFiscais.push(
      'SC denunciou protocolos ST bilaterais com o PR para este segmento: destinatário no PR responde pelo recolhimento na entrada (Art. 11 Anexo IX RICMS/PR).'
    );
  }

  if (ufO === 'SP' && stOrigem.mvaStatus === 'PENDENTE_PORTARIA_SRE') {
    selosFiscais.push('MVA SP: Pend. Portaria SRE');
    alertasFiscais.push(
      'Portaria CAT 68/2019 confirma sujeição à ST em SP sem informar MVA (mvaStatus=PENDENTE_PORTARIA_SRE). Na entrada no PR, aplica-se a MVA do Anexo IX PR.'
    );
  } else if (ufO === 'SP' && sujeitoStPr) {
    alertasFiscais.push(
      'Item sem percentual de MVA listado na Portaria CAT 68/2019 (SP exige consulta à Portaria SRE correspondente); ST no destino PR apurada pela tabela Anexo IX PR.'
    );
  }

  if (exclusaoPr.excluidoDaSt) {
    alertasFiscais.push(
      `NCM ${ncmLimpo} excluído da ST no PR (${exclusaoPr.decreto || 'Decretos PR 6.048/2024 e 12.828/2026'}).`
    );
  }

  const creditoRecuperavelIcms =
    ehAdqSimples || ehUsoConsumoAtivo || sujeitoStPr ? 0 : icmsOrigemValor;

  const desembolsoAntecipadoCaixa = r2(icmsStValor + antecipacaoArt16Valor + difalBaseDuplaValor);
  const custoCapitalGiro = r2(desembolsoAntecipadoCaixa * fatorCapGiro);
  const custoEfetivoAterrissado = r2(
    baseComIpi - creditoRecuperavelIcms + desembolsoAntecipadoCaixa + custoCapitalGiro
  );

  const justificativaParts: string[] = [];
  if (internaPr) {
    justificativaParts.push(
      sujeitoStPr
        ? `Interna PR (${aliqInternaPrPct}%): MVA Original ${mvaAplicadaPct}% (ST = R$ ${icmsStValor.toFixed(2)}).`
        : !ehFornecedorSimples && !ehAdqSimples && !ehUsoConsumoAtivo
        ? `Interna PR B2B: Diferimento Parcial Art. 28 Anexo VIII (12%).`
        : `Interna PR (${aliqInternaPrPct}%).`
    );
  } else if (ehUsoConsumoAtivo) {
    justificativaParts.push(
      `${ufO} -> PR Uso/Consumo ou Ativo (${aliqInterestadualPct}%): DIFAL Base Dupla = R$ ${difalBaseDuplaValor.toFixed(2)}.`
    );
  } else if (sujeitoStPr) {
    justificativaParts.push(
      `${ufO} -> PR (${ehFornecedorSimples ? 'Simples Conv. 35/11' : 'Normal'}, ${aliqInterestadualPct}%): MVA ${mvaAplicadaPct}% | ST = R$ ${icmsStValor.toFixed(2)}.`
    );
  } else if (antecipacaoArt16Valor > 0) {
    justificativaParts.push(
      `${ufO} -> PR (${aliqInterestadualPct}%): Antecipação Art. 16 = R$ ${antecipacaoArt16Valor.toFixed(2)}.`
    );
  } else {
    justificativaParts.push(
      `${ufO} -> PR (${aliqInterestadualPct}%): Crédito recuperável R$ ${creditoRecuperavelIcms.toFixed(2)}.`
    );
  }

  return {
    ufFornecedor: ufO,
    ufDestino: 'PR',
    ncm: ncmLimpo,
    ...(cestLimpo ? { cest: cestLimpo } : stPr.cest ? { cest: stPr.cest } : {}),
    aliquotaInterestadualEfetivaPct: aliqInterestadualPct,
    aliquotaInternaPrPct: aliqInternaPrPct,
    sujeitoStPr,
    tipoMvaAplicada,
    mvaOriginalPct: r2(mvaBase),
    mvaAplicadaPct,
    icmsOrigemValor,
    icmsStValor,
    antecipacaoArt16Valor,
    difalBaseDuplaValor,
    creditoRecuperavelIcms,
    desembolsoAntecipadoCaixa,
    custoCapitalGiro,
    custoEfetivoAterrissado,
    protocoloComPrRevogado,
    stOrigem,
    selosFiscais,
    alertasFiscais,
    justificativaTributaria: justificativaParts.join(' '),
  };
}

/**
 * Valida `cBenef` segundo a UF emitente (`PR`: Tabela 5.2 + EFD Registro E115;
 * `SC`: padrão `^SC8\d{5}$` e regras NF-e SEF/SC N12-85..98, N14a-10/20, I05h-10).
 */
export function validarCbenefMultiUf(params: {
  ufEmitente: string;
  cstIcms?: string | null;
  cBenef?: string | null;
  ncm?: string | null;
  dataFatoGerador?: string | null;
}): ResultadoValidacaoCbenefMultiUf {
  const uf = normalizarUf(params.ufEmitente) || 'PR';
  const cst = normalizarCst2(params.cstIcms);
  const cBenef = String(params.cBenef ?? '').trim().toUpperCase() || 'SEM_CBENEF';
  const data = params.dataFatoGerador || manifestUfData.dataReferencia || '2026-12-02';

  if (uf === 'SC') {
    const regrasSc = (scIcmsData.regrasNfe || []) as RegraNfeUf[];
    const temBeneficio = cBenef !== '' && cBenef !== 'SEM_CBENEF';
    const cstsProibidos = new Set(['00', '10', '60']);
    const cstsExigem = new Set(['20', '30', '40', '41', '50', '51', '70']);

    if (cst && cstsProibidos.has(cst) && temBeneficio) {
      const regra = regrasSc.find((r) => r.codigoRegra === 'N12-85');
      return {
        ufEmitente: 'SC',
        cBenef,
        valido: false,
        bloqueado: true,
        codigoRegraViolada: 'N12-85',
        regrasAplicadas: ['N12-85', 'N12-86'],
        norma: regra?.baseLegal || 'Nota Técnica 2019.001 SEF/SC',
        observacao: `Regra N12-85/N12-86 SEF/SC: CST ${cst} não admite preenchimento de cBenef (${cBenef}) na NF-e de SC.`,
      };
    }

    if (!temBeneficio) {
      if (cst && cstsExigem.has(cst)) {
        return {
          ufEmitente: 'SC',
          cBenef: 'SEM_CBENEF',
          valido: false,
          bloqueado: true,
          codigoRegraViolada: 'N12-85',
          regrasAplicadas: ['N12-85', 'N14a-10'],
          norma: 'RICMS/SC-01 Anexo 11; NT 2019.001 / NT 2023.004 SEF/SC',
          observacao: `Regra N12-85 SEF/SC: CST ${cst} exige preenchimento de código cBenef no padrão SC8xxxxx.`,
        };
      }
      return {
        ufEmitente: 'SC',
        cBenef: 'SEM_CBENEF',
        valido: true,
        bloqueado: false,
        regrasAplicadas: ['N12-85'],
        observacao: 'Operação sem benefício fiscal declarado em SC.',
      };
    }

    if (!/^SC8\d{5}$/.test(cBenef)) {
      return {
        ufEmitente: 'SC',
        cBenef,
        valido: false,
        bloqueado: true,
        codigoRegraViolada: 'N12-98',
        regrasAplicadas: ['N12-98'],
        norma: 'Tabela 5.2 SEF/SC; Portaria SEF/SC',
        observacao: `Regra N12-98 SEF/SC: código "${cBenef}" fora do padrão estadual SC8xxxxx.`,
      };
    }

    return {
      ufEmitente: 'SC',
      cBenef,
      valido: true,
      bloqueado: false,
      regrasAplicadas: ['N12-85', 'N12-94', 'N12-98', 'N14a-10', 'N14a-20', 'I05h-10'],
      norma: 'RICMS/SC-01 Anexo 11; NTs 2019.001 e 2023.004 SEF/SC',
      observacao: `cBenef ${cBenef} compatível com CST ${cst || '-'} pelas regras SEF/SC (N12-85..98, N14a-10/20, I05h-10).`,
    };
  }

  if (uf === 'PR') {
    const resPr = resolverCbenefPr({
      codigo: cBenef !== 'SEM_CBENEF' ? cBenef : undefined,
      cst: cst || undefined,
      ncm: params.ncm ?? undefined,
      dataFatoGerador: data,
    });
    const metaPr = resPr.valido ? consultarMetadadosCbenefPr(resPr.cBenef, data) : null;
    const ajusteEfd = resPr.ajusteEfd ?? metaPr?.ajusteEfd;
    return {
      ufEmitente: 'PR',
      cBenef: resPr.cBenef,
      valido: resPr.valido,
      bloqueado: Boolean(resPr.bloqueadoRejeicao928 || (cBenef !== 'SEM_CBENEF' && !resPr.valido)),
      ...(resPr.norma ? { norma: resPr.norma } : {}),
      ...(resPr.bloqueadoRejeicao928 ? { codigoRegraViolada: '928' } : {}),
      regrasAplicadas: ['TABELA_5_2_PR', ...(resPr.bloqueadoRejeicao928 ? ['REJEICAO_928'] : [])],
      ...(ajusteEfd ? { ajusteEfd } : {}),
      ...(ajusteEfd
        ? {
            instrucaoEfdE115: `Registro ${ajusteEfd.registro}: COD_INF_ADIC=${resPr.cBenef}; ${ajusteEfd.instrucao}`,
          }
        : {}),
      observacao:
        resPr.observacaoConferencia ||
        (resPr.valido
          ? `cBenef ${resPr.cBenef} validado na Tabela 5.2 SEFA/PR.`
          : 'Código cBenef sem validação vigente na Tabela 5.2 SEFA/PR.'),
    };
  }

  return {
    ufEmitente: uf,
    cBenef,
    valido: true,
    bloqueado: false,
    regrasAplicadas: [],
    observacao: `UF ${uf} sem trava local restritiva de cBenef.`,
  };
}

export interface CotacaoMesaEntradaMultiUf {
  id: string;
  nome: string;
  ufEmitente: string;
  crtEmitente: string | number;
  precoUnitario: number;
  freteUnitario: number;
  vIpiUnitario: number;
}

export interface CotacaoMesaRanqueadaMultiUf {
  id: string;
  nome: string;
  ufEmitente: string;
  crtEmitente: string;
  precoUnitario: number;
  freteUnitario: number;
  vIpiUnitario: number;
  icmsDestacadoOuCredito: number;
  icmsStEntrada: number;
  antecipacaoArt16: number;
  difalBaseDupla: number;
  custoCapitalGiro: number;
  custoEfetivoAterrissado: number;
  justificativaTributaria: string;
  selosFiscais: string[];
  alertasFiscais: string[];
  protocoloComPrRevogado: boolean;
  stOrigem: ResultadoStUf;
}

export interface ResultadoComparativoMesaMultiUf {
  cotacoesRanqueadas: CotacaoMesaRanqueadaMultiUf[];
  melhorOpcao: CotacaoMesaRanqueadaMultiUf;
  piorOpcao: CotacaoMesaRanqueadaMultiUf;
  economiaVsPiorReais: number;
  economiaVsPiorPct: number;
  memoriaCalculo: string[];
}

/**
 * Compara e ranqueia cotações de fornecedores Multi-UF (`PR`, `SP`, `SC`, `RS`, etc.)
 * para comprador no Paraná usando `avaliarCompraInterestadualParaPr`.
 */
export function compararCotacoesMesaMultiUf(params: {
  regimeComprador: string;
  ncm: string;
  cest?: string | null;
  origemMercadoria?: string | null;
  finalidade?: string | null;
  dataFatoGerador?: string | null;
  taxaCapitalGiroMensalPct?: number;
  prazoMedioEstoqueDias?: number;
  mvaOriginalOverridePct?: number | null;
  cotacoes: CotacaoMesaEntradaMultiUf[];
}): ResultadoComparativoMesaMultiUf {
  const ranqueadas: CotacaoMesaRanqueadaMultiUf[] = (params.cotacoes || []).map((cot) => {
    const res = avaliarCompraInterestadualParaPr({
      ufFornecedor: cot.ufEmitente,
      regimeFornecedor: cot.crtEmitente ?? 3,
      ncm: params.ncm,
      cest: params.cest,
      origemMercadoria: params.origemMercadoria ?? '0',
      precoUnitario: finiteOrZero(cot.precoUnitario),
      freteUnitario: finiteOrZero(cot.freteUnitario),
      ipiUnitario: finiteOrZero(cot.vIpiUnitario),
      regimeAdquirentePr: params.regimeComprador,
      finalidade: params.finalidade || 'REVENDA',
      dataFatoGerador: params.dataFatoGerador,
      taxaCapitalGiroMensalPct: params.taxaCapitalGiroMensalPct,
      prazoMedioEstoqueDias: params.prazoMedioEstoqueDias,
      mvaOriginalOverridePct: params.mvaOriginalOverridePct,
    });

    return {
      id: cot.id,
      nome: cot.nome,
      ufEmitente: normalizarUf(cot.ufEmitente) || cot.ufEmitente,
      crtEmitente: String(cot.crtEmitente ?? '3'),
      precoUnitario: finiteOrZero(cot.precoUnitario),
      freteUnitario: finiteOrZero(cot.freteUnitario),
      vIpiUnitario: finiteOrZero(cot.vIpiUnitario),
      icmsDestacadoOuCredito: res.creditoRecuperavelIcms,
      icmsStEntrada: res.icmsStValor,
      antecipacaoArt16: res.antecipacaoArt16Valor,
      difalBaseDupla: res.difalBaseDuplaValor,
      custoCapitalGiro: res.custoCapitalGiro,
      custoEfetivoAterrissado: res.custoEfetivoAterrissado,
      justificativaTributaria: res.justificativaTributaria,
      selosFiscais: res.selosFiscais,
      alertasFiscais: res.alertasFiscais,
      protocoloComPrRevogado: res.protocoloComPrRevogado,
      stOrigem: res.stOrigem,
    };
  });

  ranqueadas.sort((a, b) => a.custoEfetivoAterrissado - b.custoEfetivoAterrissado);

  const fallbackVazio: CotacaoMesaRanqueadaMultiUf = {
    id: 'vazio',
    nome: '-',
    ufEmitente: 'PR',
    crtEmitente: '3',
    precoUnitario: 0,
    freteUnitario: 0,
    vIpiUnitario: 0,
    icmsDestacadoOuCredito: 0,
    icmsStEntrada: 0,
    antecipacaoArt16: 0,
    difalBaseDupla: 0,
    custoCapitalGiro: 0,
    custoEfetivoAterrissado: 0,
    justificativaTributaria: 'Nenhuma cotação informada.',
    selosFiscais: [],
    alertasFiscais: [],
    protocoloComPrRevogado: false,
    stOrigem: consultarStUf('PR', params.ncm, params.cest, params.dataFatoGerador),
  };

  const melhorOpcao = ranqueadas[0] ?? fallbackVazio;
  const piorOpcao = ranqueadas[ranqueadas.length - 1] ?? fallbackVazio;
  const economiaVsPiorReais = r2(
    Math.max(0, piorOpcao.custoEfetivoAterrissado - melhorOpcao.custoEfetivoAterrissado)
  );
  const economiaVsPiorPct =
    piorOpcao.custoEfetivoAterrissado > 0
      ? r2((economiaVsPiorReais / piorOpcao.custoEfetivoAterrissado) * 100)
      : 0;

  return {
    cotacoesRanqueadas: ranqueadas,
    melhorOpcao,
    piorOpcao,
    economiaVsPiorReais,
    economiaVsPiorPct,
    memoriaCalculo: ranqueadas.map((c) => `${c.nome}: R$ ${c.custoEfetivoAterrissado.toFixed(2)} — ${c.justificativaTributaria}`),
  };
}
