/**
 * Avaliador Determinístico de Desconformidades Fiscais (De-Para Unificado).
 * Classifica itens em BLOQUEANTE | ALERTA | PENDENCIA_COBERTURA | CONFORME
 * sem inventar normas, preservando DEP-6 e ncmEscrituradoEntrada imutável.
 * 100% isomórfico.
 */

import cbenefData from '../../../rules/cbenef-pr.json';
import matrizPrData from '../../../rules/icms-pr-matriz.json';
import { detectarColisaoSegmentoCest, resolverAliquotaPrSegura, resolverCestMvaSeguro } from '../cest-mva-resolver';
import { resolverCbenefPr } from '../../engine/tabelas-pr';
import { validarCbenefMultiUf } from '../../engine/tabelas-uf';
import { validarCClassTribMedicoAnexoXii, validarCompatibilidadeCBenef } from '../refino-cclasstrib-beneficios';
import {
  buscarClassTribPorNcmOficial,
  sanitizarParClassTribReducao,
  validarClassTribOficial,
} from '../reforma-tabela-oficial';
import { resolverTributacaoSaida } from '../matriz-tributaria-saida';
import {
  normalizarDestinacaoParaCfopEntrada,
  resolverCfopEntradaEscrituracao,
} from '../../cfop-resolver';
import {
  detectarConflitoNaturezaPreparo,
  normalizarCstIbsCbs,
} from '../sugestor-classificacao';
import type {
  AliquotasVigentesDePara,
  CampoComparativoDePara,
  OcorrenciaDePara,
  ResumoKpisDePara,
  SeveridadeDePara,
  TrilhaDePara,
} from '../../types/de-para-fiscal';

export { normalizarCstIbsCbs };

export interface EntradaAvaliacaoDesconformidade {
  trilha: TrilhaDePara;
  codigoProduto?: string;
  descricaoProduto: string;
  ncmAtual: string;
  ncmEscrituradoEntrada?: string;
  ncmRecomendado?: string;
  ncmValidoSiscomex?: boolean;
  confiancaNcmPct?: number;
  regimeTributario: string;
  ufOrigem: string;
  ufDestino: string;
  dataFatoGerador?: string;
  anoCalendario?: number;
  origemMercadoria?: string | number;
  cfopAtual?: string;
  cstOuCsosnAtual?: string;
  cBenefAtual?: string;
  cestAtual?: string;
  aliqIcmsAplicadaPct?: number;
  stAplicada?: boolean;
  mvaAplicadaPct?: number;
  valorIcmsSt?: number;
  ehParteOuPeca?: boolean;
  cestaBasicaConfirmar?: boolean;
  cstIbsCbs?: string;
  cClassTrib?: string;
  enquadramentoIbsCbsPendente?: boolean;
  requerConferenciaAnexoIX?: boolean;
  diferimentoParcialArt28?: boolean;
  finalidadeOperacao?: string;
  difalAplicavel?: boolean;
  /** Campos adicionados na Etapa A3 (A0-07, RSF 13/2012 e Ato Conjunto 8/2026) */
  crtEmitente?: '1' | '2' | '3' | '4' | number | string;
  sentidoDocumento?: 'ENTRADA_TERCEIRO' | 'SAIDA_PROPRIA';
  nFCI?: string;
  cpfEmitente?: string;
  cnpjEmitente?: string;
  emitenteTipoEspecial?: 'PRODUTOR_RURAL_PF' | 'TAC_PF' | 'OUTRO';
  emitenteOptanteRegimeRegularIbsCbs?: boolean;
  /** Campos adicionados na Etapa E1 v8.7.1 */
  registroMapaConfirmado?: boolean;
  usoAgropecuarioConfirmado?: boolean;
  /** Campos adicionados na Etapa v8.8.0-F4 (simulação de saída e ST/contribuinte) */
  destinatarioContribuinte?: boolean;
  stForcado?: boolean;
  /** CST PIS/COFINS declarado na entrada para preservação de monofasia quando compatível. */
  cstPisEntrada?: string;
  /** Override explícito da flag Consulta SEFA/PR nº 48/2026 (IBS/CBS na BC do ICMS/PR). */
  consultaSefaPr48_2026Override?: boolean;
}

const UUID_FCI_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ResultadoDispensaAto8 {
  dispensadoCnpjUnico: boolean;
  exigeCnpjUnico: boolean;
  baseLegal: string;
  motivo: string;
}

/**
 * Ato Conjunto RFB/CGIBS nº 8/2026: em 2027 e 2028, Produtor Rural PF (art. 164 LC 214/25)
 * e Transportador Autônomo de Carga — TAC (art. 169 LC 214/25) não optantes pelo regime regular
 * ficam dispensados da obrigatoriedade de CNPJ único nas operações de IBS/CBS.
 */
export function avaliarDispensaCnpjUnicoAto8(params: {
  anoCalendario?: number;
  cpfEmitente?: string | null;
  cnpjEmitente?: string | null;
  emitenteTipoEspecial?: 'PRODUTOR_RURAL_PF' | 'TAC_PF' | 'OUTRO';
  emitenteOptanteRegimeRegularIbsCbs?: boolean;
}): ResultadoDispensaAto8 {
  const ano = params.anoCalendario ?? 2026;
  const temCnpj = String(params.cnpjEmitente ?? '').replace(/\D/g, '').length === 14;
  const temCpf = String(params.cpfEmitente ?? '').replace(/\D/g, '').length === 11;
  const tipo = params.emitenteTipoEspecial;
  const ehRuralOuTac = tipo === 'PRODUTOR_RURAL_PF' || tipo === 'TAC_PF';
  const naoOptante = !params.emitenteOptanteRegimeRegularIbsCbs;

  if (ano >= 2027 && ano <= 2028 && ehRuralOuTac && naoOptante) {
    return {
      dispensadoCnpjUnico: true,
      exigeCnpjUnico: false,
      baseLegal:
        'Ato Conjunto RFB/CGIBS nº 8/2026 c/c Arts. 164 e 169 da LC nº 214/2025.',
      motivo: `${tipo === 'TAC_PF' ? 'Transportador Autônomo de Carga (TAC)' : 'Produtor Rural PF'} não optante pelo regime regular em ${ano}: dispensa expressa de inscrição no CNPJ para fins de IBS/CBS.`,
    };
  }

  if (ano >= 2027 && temCpf && !temCnpj && (!ehRuralOuTac || !naoOptante || ano >= 2029)) {
    return {
      dispensadoCnpjUnico: false,
      exigeCnpjUnico: true,
      baseLegal:
        'Ato Conjunto RFB/CGIBS nº 8/2026 c/c LC nº 214/2025 (identificação por CNPJ único).',
      motivo: `Operação emitida apenas com CPF em ${ano} fora das hipóteses de dispensa (ou optante pelo regime regular / exercício >= 2029): conferir exigência de CNPJ único.`,
    };
  }

  return {
    dispensadoCnpjUnico: false,
    exigeCnpjUnico: false,
    baseLegal: 'Ato Conjunto RFB/CGIBS nº 8/2026.',
    motivo: 'Cadastro do emitente compatível com a regra vigente.',
  };
}

export interface ResultadoAvaliacaoDesconformidade {
  severidade: SeveridadeDePara;
  ocorrencias: OcorrenciaDePara[];
  camposComparativos: CampoComparativoDePara[];
  aliquotasVigentes: AliquotasVigentesDePara;
  coberturaTabelasPr: {
    cbenefCoberto: boolean;
    mvaStCoberto: boolean;
    observacao?: string;
  };
  ncmEscrituradoEntrada?: string;
}

const REGIMES_SIMPLES = new Set([
  'simples',
  'simples_hibrido',
  'sn',
  'sn_sublimite',
  'sn_hibrido',
  'mei',
  'simples_nacional',
]);

const REGIMES_NORMAIS = new Set([
  'presumido',
  'real',
  'lp',
  'lr',
  'lucro_presumido',
  'lucro_real',
]);

const CSTS_ST = new Set(['10', '30', '60', '70']);
const CSOSNS_ST = new Set(['201', '202', '203', '500']);
const CFOPS_ST = new Set(['1401', '1403', '1407', '2401', '2403', '2407', '5401', '5403', '5405', '6401', '6403', '6404', '6405']);
const ORIGENS_IMPORTADAS = new Set(['1', '2', '3', '8']);
const UFS_SUL_SUDESTE_MENOR = new Set(['MG', 'PR', 'RJ', 'RS', 'SC', 'SP']);

const REGRA_FAIXA_12_EXCLUI_PECAS = (matrizPrData.aliquotas_seletivas_pr || []).find(
  (s: any) => s?.exclui_partes_e_pecas === true
) as { prefixos_ncm?: string[]; dispositivo_legal?: string } | undefined;

const REGEX_PARTE_PECA = /\b(parte|partes|pe[çc]a|pe[çc]as|acess[óo]rio|acess[óo]rios|componente|sobressalente|reposi[çc][ãa]o)\b/i;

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

function extrairAno(ano?: number, data?: string): number {
  if (typeof ano === 'number' && Number.isFinite(ano) && ano >= 2000) return Math.trunc(ano);
  if (data && /^\d{4}/.test(data)) return Number(data.slice(0, 4));
  return 2026;
}

function normalizarRegimeChave(regime: string): string {
  return String(regime || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function ehRegimeSimples(regime: string): boolean {
  return REGIMES_SIMPLES.has(normalizarRegimeChave(regime));
}

function ehRegimeSimplesSemHibrido(regime: string): boolean {
  const r = normalizarRegimeChave(regime);
  // CRT 2 (sn_sublimite) e Simples Híbrido não entram na dispensa IBS/CBS do Art. 348, III da LC 214/2025.
  if (r === 'simples_hibrido' || r === 'sn_hibrido' || r === 'sn_sublimite') return false;
  return REGIMES_SIMPLES.has(r);
}

function ehRegimeNormal(regime: string): boolean {
  return REGIMES_NORMAIS.has(normalizarRegimeChave(regime));
}

function calcularAliqInterestadualEsperada(
  ufO: string,
  ufD: string,
  origem?: string | number
): number | undefined {
  if (!ufO || !ufD || ufO === ufD) return undefined;
  const origStr = String(origem ?? '').trim();
  if (ORIGENS_IMPORTADAS.has(origStr)) return 4;
  if (UFS_SUL_SUDESTE_MENOR.has(ufO) && !UFS_SUL_SUDESTE_MENOR.has(ufD)) return 7;
  return 12;
}

function inferirCfopRecomendado(
  trilha: TrilhaDePara,
  interna: boolean,
  temSt: boolean,
  finalidade?: string,
  regime = 'presumido',
  cfopAtual?: string,
  destinatarioContribuinte?: boolean,
  opcoesSt?: {
    statusSt?: 'SUJEITO_ST' | 'EXCLUIDO_ST_PR' | 'PENDENTE_CONFERENCIA_ANEXO_IX' | 'FORA_ANEXO_IX_PR' | 'MONOFASICO_AD_REM';
    cestDivergente?: boolean;
    stRetidaIndevidamente?: boolean;
  }
): string {
  if (trilha === 'ENTRADA_XML') {
    const finNorm = normalizarDestinacaoParaCfopEntrada(finalidade) || 'revenda';
    return (
      resolverCfopEntradaEscrituracao({
        cfopEmitente: cfopAtual || (interna ? '5102' : '6102'),
        destinacao: finNorm,
        ufOrigem: interna ? 'PR' : 'SP',
        ufDestino: 'PR',
        temSt,
        statusSt: opcoesSt?.statusSt,
        cestDivergente: opcoesSt?.cestDivergente,
        stRetidaIndevidamente: opcoesSt?.stRetidaIndevidamente,
      }) || (temSt ? (interna ? '1403' : '2403') : interna ? '1102' : '2102')
    );
  }
  return resolverTributacaoSaida({
    regime,
    operacao: interna ? 'interna' : 'interestadual',
    finalidade,
    temSt,
    ...(destinatarioContribuinte !== undefined ? { destinatarioContribuinte } : {}),
  }).cfop;
}

function resolverPisCofinsOuSimples(
  regime: string,
  ano: number,
  ncm?: string | null,
  finalidade?: string | null,
  cstPisEntrada?: string | null
): AliquotasVigentesDePara['pisCofinsOuSimples'] {
  const r = normalizarRegimeChave(regime);
  const ssot = resolverTributacaoSaida({
    ncm,
    regime,
    finalidade,
    anoBase: ano,
  });

  if (ssot.regimePisCofins === 'MONOFASICO' || String(cstPisEntrada ?? '').trim() === '04') {
    return {
      modalidade: r === 'simples_hibrido' || r === 'sn_hibrido' ? 'SIMPLES_HIBRIDO' : 'SIMPLES_NACIONAL_DAS',
      cstPisCofins: '04',
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao:
        ssot.regimePisCofins === 'MONOFASICO'
          ? ssot.orientacaoPisCofins
          : 'Operação com segregação monofásica de PIS/COFINS (CST 04) preservada.',
    };
  }
  if (r === 'simples_hibrido' || r === 'sn_hibrido') {
    return {
      modalidade: 'SIMPLES_HIBRIDO',
      cstPisCofins: ssot.cstPisCofins,
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: 'ICMS no Simples Nacional com apuração IBS/CBS por fora (LC 214/2025).',
    };
  }
  if (ehRegimeSimples(r)) {
    return {
      modalidade: 'SIMPLES_NACIONAL_DAS',
      cstPisCofins: ssot.cstPisCofins,
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: 'Tributos federais unificados no DAS (LC nº 123/2006).',
    };
  }
  if (ano >= 2027) {
    return {
      modalidade: 'EXTINTO_CBS_2027',
      cstPisCofins: ssot.cstPisCofins,
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: 'PIS/COFINS extintos a partir de 2027 e substituídos pela CBS (EC 132/2023).',
    };
  }
  if (ssot.regimePisCofins === 'ALIQUOTA_ZERO_CESTA') {
    return {
      modalidade: r === 'real' || r === 'lr' || r === 'lucro_real' ? 'PIS_COFINS_NAO_CUMULATIVO' : 'PIS_COFINS_CUMULATIVO',
      cstPisCofins: '06',
      aliqPisPct: 0,
      aliqCofinsPct: 0,
      observacao: ssot.orientacaoPisCofins,
    };
  }
  if (r === 'real' || r === 'lr' || r === 'lucro_real') {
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

export const CODIGOS_OCORRENCIA_NCM = new Set([
  'NCM_INVALIDO_SISCOMEX',
  'NCM_INEXISTENTE_TABELA_OFICIAL',
  'NCM_ENTRADA_DIVERGENTE_NATUREZA',
  'ADERENCIA_SEMANTICA_NCM_BAIXA',
  'CONFLITO_NATUREZA_PREPARO_NCM',
]);

export function montarCampoComparativoNcm(params: {
  valorAtual: string;
  valorRecomendado: string;
  ocorrencias: readonly Pick<OcorrenciaDePara, 'codigo'>[];
}): CampoComparativoDePara {
  const atualLimpo = limparDigitos(params.valorAtual);
  const recLimpo = limparDigitos(params.valorRecomendado);
  const ocorrenciaNcm = params.ocorrencias.find((o) =>
    CODIGOS_OCORRENCIA_NCM.has(o.codigo)
  );
  const mudouCodigo = Boolean(atualLimpo !== recLimpo && (atualLimpo || recLimpo));

  return {
    campo: 'NCM',
    valorAtual: params.valorAtual || '—',
    valorRecomendado: params.valorRecomendado || '—',
    divergente: mudouCodigo || Boolean(ocorrenciaNcm),
    justificativa: mudouCodigo
      ? 'Reclassificação técnica pela natureza da mercadoria (RGI 1/6).'
      : ocorrenciaNcm
      ? ocorrenciaNcm.codigo === 'NCM_INVALIDO_SISCOMEX'
        ? 'NCM inválido ou inexistente na Tabela Siscomex — selecione um NCM candidato abaixo para sanear a saída.'
        : 'Divergência semântica/natureza detectada — selecione um NCM candidato abaixo para sanear a saída.'
      : 'NCM alinhado.',
  };
}

export function determinarSeveridadeConsolidada(
  ocorrencias: readonly Pick<OcorrenciaDePara, 'severidade'>[]
): SeveridadeDePara {
  if (ocorrencias.some((o) => o.severidade === 'BLOQUEANTE')) return 'BLOQUEANTE';
  if (ocorrencias.some((o) => o.severidade === 'ALERTA')) return 'ALERTA';
  if (ocorrencias.some((o) => o.severidade === 'PENDENCIA_COBERTURA')) return 'PENDENCIA_COBERTURA';
  return 'CONFORME';
}

export function calcularResumoKpisDePara(
  itens: readonly { severidade: SeveridadeDePara; ocorrencias?: readonly unknown[] }[]
): ResumoKpisDePara {
  let bloqueantes = 0;
  let alertas = 0;
  let pendenciasCobertura = 0;
  let conformes = 0;
  let totalOcorrencias = 0;

  for (const it of itens) {
    if (it.severidade === 'BLOQUEANTE') bloqueantes++;
    else if (it.severidade === 'ALERTA') alertas++;
    else if (it.severidade === 'PENDENCIA_COBERTURA') pendenciasCobertura++;
    else conformes++;
    totalOcorrencias += Array.isArray(it.ocorrencias) ? it.ocorrencias.length : 0;
  }

  return {
    totalItens: itens.length,
    bloqueantes,
    alertas,
    pendenciasCobertura,
    conformes,
    totalOcorrencias,
  };
}

/**
 * Avalia deterministicamente ocorrências fiscais de um item nas trilhas
 * ENTRADA_XML, SAIDA_ERP ou LOTE_CADASTRO.
 */
export function avaliarDesconformidadeDePara(
  entrada: EntradaAvaliacaoDesconformidade
): ResultadoAvaliacaoDesconformidade {
  const ncmAtual8 = limparDigitos(entrada.ncmAtual);
  const ncmEscrituradoEntrada =
    entrada.trilha === 'ENTRADA_XML'
      ? entrada.ncmEscrituradoEntrada ?? entrada.ncmAtual
      : entrada.ncmEscrituradoEntrada;
  const ncmEntrada8 = limparDigitos(ncmEscrituradoEntrada);
  const ncmRec8 = limparDigitos(entrada.ncmRecomendado || ncmAtual8);
  const ncmRef = ncmRec8.length === 8 ? ncmRec8 : ncmAtual8;

  const ufO = normalizarUf(entrada.ufOrigem) || 'PR';
  const ufD = normalizarUf(entrada.ufDestino) || ufO;
  const interna = ufO === ufD;
  const envolvePr = ufO === 'PR' || ufD === 'PR';
  const data = entrada.dataFatoGerador
    ? normalizarData(entrada.dataFatoGerador)
    : typeof entrada.anoCalendario === 'number' &&
        Number.isFinite(entrada.anoCalendario) &&
        entrada.anoCalendario >= 2000
      ? `${Math.trunc(entrada.anoCalendario)}-06-01`
      : normalizarData(entrada.dataFatoGerador);
  const ano = extrairAno(entrada.anoCalendario, data);

  const ehParte =
    Boolean(entrada.ehParteOuPeca) || REGEX_PARTE_PECA.test(entrada.descricaoProduto || '');

  const aliqPr = resolverAliquotaPrSegura(ncmRef || ncmAtual8, data, {
    ehParteOuPeca: ehParte,
    descricao: entrada.descricaoProduto,
  });
  const mvaRes = resolverCestMvaSeguro({
    ncm: ncmRef || ncmAtual8,
    cest: entrada.cestAtual,
    descricao: entrada.descricaoProduto,
    uf: ufD,
    ufOrigem: ufO,
    ufDestino: ufD,
    dataFatoGerador: data,
    modoEstritoBinomio: entrada.trilha === 'ENTRADA_XML',
  });
  const exclusaoSt = {
    excluidoDaSt: Boolean(mvaRes.excluidoDaSt),
    decreto: mvaRes.decretoExclusao,
  };
  const ehDestSimples = ehRegimeSimples(entrada.regimeTributario);

  const ocorrencias: OcorrenciaDePara[] = [];
  const camposComparativos: CampoComparativoDePara[] = [];

  // ───────── 1. REGRAS BLOQUEANTES ─────────
  const ncmSintaticamenteValido = ncmAtual8.length === 8 && !/^0{8}$/.test(ncmAtual8);
  if (entrada.ncmValidoSiscomex === false && ncmSintaticamenteValido) {
    ocorrencias.push({
      codigo: 'NCM_INEXISTENTE_TABELA_OFICIAL',
      severidade: 'BLOQUEANTE',
      titulo: 'NCM inexistente na tabela oficial Siscomex vigente (public/data/ncm.json)',
      detalhe: `O código NCM "${entrada.ncmAtual}" possui 8 dígitos, mas não existe na tabela NCM oficial vigente; acionado ranking de sugestões NCM/NESH.`,
      baseLegal: 'Resolução Gecex nº 926/2026 (Tabela NCM/SH) e RGI 1 e 6 (IN RFB nº 2.169/2023).',
      impactoEstimado: 'Rejeição cStat 778 na SEFAZ e inconsistência crítica na tributação e apuração EFD.',
    });
  }
  if (entrada.ncmValidoSiscomex === false || !ncmSintaticamenteValido) {
    ocorrencias.push({
      codigo: 'NCM_INVALIDO_SISCOMEX',
      severidade: 'BLOQUEANTE',
      titulo: 'NCM inválido ou inexistente na Tabela Siscomex',
      detalhe: `O código NCM "${entrada.ncmAtual || '(vazio)'}" não corresponde a subitem válido de 8 dígitos vigente no Siscomex.`,
      baseLegal: 'Resolução Gecex nº 926/2026 (Tabela NCM/SH) e RGI 1 e 6 (IN RFB nº 2.169/2023).',
      impactoEstimado: 'Rejeição NF-e/NFC-e na SEFAZ (cStat 778) e erro de enquadramento de ICMS, IPI, CEST e IBS/CBS.',
    });
  }

  if (
    entrada.trilha === 'ENTRADA_XML' &&
    ncmEntrada8.length === 8 &&
    ncmRec8.length === 8 &&
    ncmEntrada8 !== ncmRec8
  ) {
    ocorrencias.push({
      codigo: 'NCM_ENTRADA_DIVERGENTE_NATUREZA',
      severidade: 'BLOQUEANTE',
      titulo: 'NCM escriturado na entrada XML diverge da natureza da mercadoria',
      detalhe: `XML de entrada registra NCM ${ncmEscrituradoEntrada}, incompatível com a descrição "${entrada.descricaoProduto}" (NCM saneado recomendado: ${ncmRec8}). Registro de entrada preservado imutável.`,
      baseLegal: 'Art. 299 do RICMS/PR (Decreto nº 7.871/2017) e Ajuste SINIEF nº 07/2005 Cl. 14ª-A.',
      impactoEstimado: 'Aproveitamento indevido de crédito, erro de ICMS-ST/DIFAL e glosa fiscal em cruzamento EFD C170.',
    });
  }

  const cfopLimpo = limparDigitos(entrada.cfopAtual);
  const cstLimpo = limparDigitos(entrada.cstOuCsosnAtual);
  const stInformada =
    Boolean(entrada.stAplicada) ||
    CSTS_ST.has(cstLimpo) ||
    CSOSNS_ST.has(cstLimpo) ||
    CFOPS_ST.has(cfopLimpo) ||
    Number(entrada.mvaAplicadaPct || 0) > 0 ||
    Number(entrada.valorIcmsSt || 0) > 0;

  if (ufD === 'SP' && exclusaoSt.excluidoDaSt && stInformada) {
    ocorrencias.push({
      codigo: 'ST_APLICADA_NCM_EXCLUIDO_SP',
      severidade: 'BLOQUEANTE',
      titulo: `ICMS-ST aplicada em NCM excluído do regime em São Paulo (${mvaRes.codigoRevogacaoSp || 'Portaria SRE'})`,
      detalhe: `O NCM ${ncmRef} foi excluído da Substituição Tributária em SP (${exclusaoSt.decreto || 'Portarias SRE 2025-2027'}). Veda CEST e CST 10/60; orienta CST 00/20/40/41/51 e ${mvaRes.orientacaoCreditoEstoque || 'crédito de estoque em 12 parcelas (Portaria CAT 28/2020)'}.`,
      baseLegal: `${exclusaoSt.decreto || 'Portarias SRE/SP'} c/c Portaria CAT nº 28/2020.`,
      impactoEstimado: 'Retenção indevida de ICMS-ST em SP e perda do crédito parcelado de estoque em 12 meses.',
    });
  } else if (envolvePr && exclusaoSt.excluidoDaSt && stInformada) {
    ocorrencias.push({
      codigo: 'ST_APLICADA_NCM_EXCLUIDO_PR',
      severidade: 'BLOQUEANTE',
      titulo: 'ICMS-ST aplicada em NCM excluído do regime no Paraná (risco de bitributação)',
      detalhe: `O NCM ${ncmRef} foi excluído da Substituição Tributária no PR (${exclusaoSt.decreto || 'Decretos PR 6.048/2024 e 12.828/2026'}), mas o documento/cadastro indica cobrança ou CST/CSOSN/CFOP de ST. Risco de bitributação: orientar recusa/devolução ou restituição (não parametrizar saída com ${ehDestSimples ? 'CSOSN 500' : 'CST 60'}). Transição de estoque: Arts. 19 e 21 do Anexo IX do RICMS/PR (${ehDestSimples ? 'segregação PGDAS-D no Simples Nacional' : '6 parcelas no Regime Normal'}).`,
      baseLegal: `${exclusaoSt.decreto || 'Decretos PR nº 6.048/2024 e nº 12.828/2026'} — Arts. 19 e 21 do Anexo IX do RICMS/PR.`,
      impactoEstimado: 'Destaque ou retenção indevida de ICMS-ST, risco de bitributação e distorção de CMV; requer recusa/devolução ou restituição.',
    });
  }

  if (mvaRes.cestDivergente === true) {
    ocorrencias.push({
      codigo: 'CEST_XML_DIVERGENTE_ANEXO_IX_PR',
      severidade: 'ALERTA',
      titulo: 'CEST do XML diverge do Anexo IX do RICMS/PR — item mantido fora da ST',
      detalhe:
        mvaRes.motivo ||
        `NCM ${ncmRef} com CEST XML "${entrada.cestAtual || '—'}" diverge do registro por prefixo no Anexo IX/PR. Mantido fora da ST (CFOP ${interna ? '1102' : '2102'} / ${ehDestSimples ? 'CSOSN 102' : 'CST 00'}); conferir binômio NCM × Descrição.`,
      baseLegal: 'Convênio ICMS nº 142/2018 e Anexo IX do RICMS/PR (Decreto nº 7.871/2017).',
      impactoEstimado: 'Evita recolhimento indevido de ICMS-ST na entrada; exige conferência documental do binômio NCM × Descrição.',
    });
  }

  if (mvaRes.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX') {
    const segs = mvaRes.segmentosConflitantes?.join('/') || 'múltiplos';
    ocorrencias.push({
      codigo: 'PENDENTE_CONFERENCIA_ANEXO_IX',
      severidade: 'ALERTA',
      titulo: 'Conferência obrigatória do binômio NCM × Segmento/CEST no Anexo IX/PR',
      detalhe:
        mvaRes.motivo ||
        `NCM ${ncmRef} sem <CEST> colide entre segmentos (${segs}) do Anexo IX/PR. Status trivalente U impede conformidade automática até definição do CEST/segmento.`,
      baseLegal: 'Convênio ICMS nº 142/2018 e Anexo IX do RICMS/PR (Decreto nº 7.871/2017).',
      impactoEstimado: 'Item retido em análise preventiva até confirmação do segmento (evita recolhimento ou afastamento indevido de ST).',
    });
  }

  const cBenefNorm = String(entrada.cBenefAtual || '').trim().toUpperCase();
  const ehSemCbenef = !cBenefNorm || cBenefNorm === 'SEM_CBENEF' || cBenefNorm === 'SEM CBENEF';
  const temCbenef = !ehSemCbenef;
  const matchUfCbenef = /^([A-Z]{2})[0-9A-Z]+$/.exec(cBenefNorm);
  const ufCbenef = matchUfCbenef?.[1];
  const ehCbenefOutraUfPr = Boolean(ufCbenef && ufCbenef !== 'PR');
  const ehBonificacaoOrigem = /^(5910|6910|1910|2910)$/.test(cfopLimpo);
  if (temCbenef) {
    if (entrada.trilha === 'ENTRADA_XML' && ehDestSimples && ehCbenefOutraUfPr) {
      // Adquirente Simples Nacional (CRT 1) recebendo XML de outra UF com cBenef da origem (ex.: SP099090):
      // dispensa validação contra Tabela 5.2 SEFA/PR (Ajuste SINIEF 02/2009 / Res. CGSN 140/2018).
    } else if (
      entrada.trilha === 'ENTRADA_XML' &&
      ufO === 'SP' &&
      ufCbenef === 'SP' &&
      (cBenefNorm === 'SP099090' || (ehBonificacaoOrigem && cstLimpo === '41'))
    ) {
      // cBenef válido de origem SP em bonificação/CST 41 na entrada PR
    } else if (ufO === 'SC') {
      if (cstLimpo === '00' && /^SC85\d{4}$/.test(cBenefNorm)) {
        const checkScPres = validarCompatibilidadeCBenef({
          uf: 'SC',
          regime: entrada.regimeTributario,
          cstOuCsosn: cstLimpo,
          cBenef: cBenefNorm,
          ncm: ncmRef,
          dataFatoGerador: data,
        });
        if (!checkScPres.valido) {
          ocorrencias.push({
            codigo: 'CONFLITO_CBENEF_REJEICAO_928',
            severidade: 'BLOQUEANTE',
            titulo: 'Conflito cBenef × CST na SEF/SC (N14a-10)',
            detalhe: checkScPres.mensagem,
            baseLegal: 'RICMS/SC-01 Anexo 11; Regras de Validação SEF/SC N12-85 e N14a-10.',
            impactoEstimado: 'Rejeição da NF-e na autorização SEF/SC.',
          });
        }
      } else {
        const checkSc = validarCbenefMultiUf({
          ufEmitente: 'SC',
          cstIcms: cstLimpo || undefined,
          cBenef: cBenefNorm,
          ncm: ncmRef,
          dataFatoGerador: data,
        });
        if (!checkSc.valido) {
          ocorrencias.push({
            codigo: 'CONFLITO_CBENEF_REJEICAO_928',
            severidade: 'BLOQUEANTE',
            titulo: `Conflito cBenef × CST na SEF/SC (${checkSc.codigoRegraViolada || 'N12-85'})`,
            detalhe: checkSc.observacao,
            baseLegal:
              'RICMS/SC-01 Anexo 11; Regras de Validação SEF/SC N12-85, N12-86, N12-94, N12-98, N14a-10/20 e I05h-10.',
            impactoEstimado: 'Rejeição da NF-e na autorização SEF/SC.',
          });
        }
      }
    } else if (ufO === 'SP') {
      const checkSp = validarCompatibilidadeCBenef({
        uf: 'SP',
        regime: entrada.regimeTributario,
        cstOuCsosn: cstLimpo || undefined,
        cBenef: cBenefNorm,
        ncm: ncmRef,
        dataFatoGerador: data,
      });
      if (!checkSp.valido) {
        ocorrencias.push({
          codigo: 'CONFLITO_CBENEF_REJEICAO_928',
          severidade: 'BLOQUEANTE',
          titulo: `Conflito cBenef × CST na SEFAZ/SP (${checkSp.codigoRegra || 'REJEICAO_930'})`,
          detalhe: checkSp.mensagem,
          baseLegal: 'Portaria SRE nº 70/2025 e Regras de Validação N12-85/930 SEFAZ/SP.',
          impactoEstimado: 'Rejeição da NF-e na autorização SEFAZ/SP.',
        });
      }
    } else {
      const cbenefBloqueado = cstLimpo && cbenefData.cstsBloqueadosCbenef.includes(cstLimpo);
      const checkCbenef = resolverCbenefPr({
        codigo: cBenefNorm,
        cst: cstLimpo || undefined,
        ncm: ncmRef,
        dataFatoGerador: data,
      });
      if (cbenefBloqueado || checkCbenef.bloqueadoRejeicao928 || !checkCbenef.valido) {
        ocorrencias.push({
          codigo: 'CONFLITO_CBENEF_REJEICAO_928',
          severidade: 'BLOQUEANTE',
          titulo:
            cstLimpo === '10' || checkCbenef.bloqueadoRejeicao928
              ? 'Conflito cBenef × CST 10 (Rejeição 928 SEFAZ/PR)'
              : 'Código cBenef incompatível com CST/NCM na Tabela 5.2 SEFA/PR',
          detalhe:
            checkCbenef.observacaoConferencia ||
            `cBenef "${cBenefNorm}" incompatível com CST "${cstLimpo || '-'}" e NCM "${ncmRef}".`,
          baseLegal: 'Tabela 5.2 SEFA/PR (NT 2019.001) e Regra de Validação N12-86 / Rejeição 928 SEFAZ/PR.',
          impactoEstimado: 'Denegação ou rejeição imediata da NF-e na autorização SEFAZ/PR (Rejeição 928).',
        });
      }
    }
  } else if (
    (ufO === 'SP' || ufO === 'SC') &&
    ['20', '30', '40', '41', '50', '51', '70'].includes(cstLimpo) &&
    !ehRegimeSimples(entrada.regimeTributario)
  ) {
    const checkFaltaCbenef = validarCompatibilidadeCBenef({
      uf: ufO,
      regime: entrada.regimeTributario,
      cstOuCsosn: cstLimpo,
      cBenef: cBenefNorm || 'SEM_CBENEF',
      ncm: ncmRef,
      dataFatoGerador: data,
    });
    if (!checkFaltaCbenef.valido) {
      ocorrencias.push({
        codigo: 'CONFLITO_CBENEF_REJEICAO_928',
        severidade: 'BLOQUEANTE',
        titulo:
          ufO === 'SP'
            ? 'Falta de cBenef específico em SP após fim de SEM CBENEF (Portaria SRE 70/2025)'
            : 'Falta de cBenef SC8xxxxx obrigatório em SC (Regra N12-85)',
        detalhe: checkFaltaCbenef.mensagem,
        baseLegal:
          ufO === 'SP'
            ? 'Portaria SRE nº 70/2025 c/c Decreto nº 69.981/2025 (SEFAZ/SP).'
            : 'Ato DIAT nº 79/2022 c/c Regra N12-85 SEF/SC.',
        impactoEstimado: `Rejeição na autorização da NF-e em ${ufO} por ausência de cBenef compatível com CST ${cstLimpo}.`,
      });
    }
  }

  const origStr = entrada.origemMercadoria !== undefined ? String(entrada.origemMercadoria).trim() : '';
  const crtEmitenteStr = entrada.crtEmitente !== undefined ? String(entrada.crtEmitente).trim() : '';
  const origExigeFci = ['3', '5', '8'].includes(origStr);
  const fciValida = Boolean(entrada.nFCI && UUID_FCI_RE.test(entrada.nFCI.trim()));

  if (origExigeFci && !fciValida) {
    ocorrencias.push({
      codigo: 'NFCI_AUSENTE_OU_INVALIDA',
      severidade: 'ALERTA',
      titulo: 'Número da FCI (<nFCI>) ausente ou inválido para mercadoria com Conteúdo de Importação',
      detalhe: `Origem ${origStr} exige preenchimento do número UUID da Ficha de Conteúdo de Importação (<nFCI>) na NF-e (${entrada.nFCI ? `valor informado "${entrada.nFCI}" é inválido` : 'não informado'}).`,
      baseLegal: 'Resolução do Senado Federal nº 13/2012 e Cláusula 7ª do Convênio ICMS nº 38/2013.',
      impactoEstimado: 'Risco de rejeição/glosa na fiscalização eletrônica por ausência de vínculo com a FCI declarada.',
    });
  }

  const ehGasNatural2711 = ncmRef.startsWith('2711');
  const emitenteSnOuMeiCrt = crtEmitenteStr === '1' || crtEmitenteStr === '4';
  if (
    !interna &&
    ORIGENS_IMPORTADAS.has(origStr) &&
    entrada.aliqIcmsAplicadaPct !== undefined &&
    !ehGasNatural2711 &&
    !emitenteSnOuMeiCrt
  ) {
    const aliqInf = Number(entrada.aliqIcmsAplicadaPct);
    if (Number.isFinite(aliqInf) && Math.abs(aliqInf - 4) > 0.01) {
      ocorrencias.push({
        codigo: 'ORIGEM_IMPORTADA_ALIQ_DIFERENTE_4',
        severidade: 'BLOQUEANTE',
        titulo: 'Mercadoria importada em operação interestadual com alíquota divergente de 4%',
        detalhe: `Origem ${origStr} em operação interestadual (${ufO} -> ${ufD}) exige alíquota de 4% (salvo exceções da lista CAMEX sem similar nacional ou PPB/Zona Franca), mas consta ${aliqInf}%.`,
        baseLegal: 'Resolução do Senado Federal nº 13/2012 (art. 1º, § 4º CAMEX/PPB/gás natural) e Art. 14, § 10 da Lei Estadual nº 11.580/1996.',
        impactoEstimado: 'Crédito ou destaque interestadual a maior/menor e autuação automática por cruzamento de FCI/origem (conferir lista CAMEX / PPB se aplicável).',
      });
    }
  }

  // Ato Conjunto nº 8/2026: Produtor Rural PF (art. 164) e TAC (art. 169) em 2027-2028
  const checkAto8 = avaliarDispensaCnpjUnicoAto8({
    anoCalendario: ano,
    cpfEmitente: entrada.cpfEmitente,
    cnpjEmitente: entrada.cnpjEmitente,
    emitenteTipoEspecial: entrada.emitenteTipoEspecial,
    emitenteOptanteRegimeRegularIbsCbs: entrada.emitenteOptanteRegimeRegularIbsCbs,
  });
  if (checkAto8.exigeCnpjUnico) {
    ocorrencias.push({
      codigo: 'AUSENCIA_CNPJ_UNICO_IBS_CBS',
      severidade: 'ALERTA',
      titulo: 'Operação com CPF sem CNPJ único no período de vigência IBS/CBS',
      detalhe: checkAto8.motivo,
      baseLegal: checkAto8.baseLegal,
      impactoEstimado: 'Possível impossibilidade de aproveitamento/escrituração automática de crédito IBS/CBS na apuração assistida.',
    });
  }

  // A0-07 (Crítica 2): em documentos ENTRADA_TERCEIRO (ENTRADA_XML), valida CST/CSOSN contra o CRT do EMITENTE,
  // jamais contra o regime do adquirente (evita falso BLOQUEANTE quando SN compra de Normal ou Normal compra de SN).
  if (cstLimpo) {
    const ehEntradaTerceiro =
      entrada.trilha === 'ENTRADA_XML' || entrada.sentidoDocumento === 'ENTRADA_TERCEIRO';

    if (ehEntradaTerceiro) {
      if (crtEmitenteStr === '1' || crtEmitenteStr === '4' || crtEmitenteStr === '2' || crtEmitenteStr === '3') {
        const emitEhSn = crtEmitenteStr === '1' || crtEmitenteStr === '4';
        const emitEhNormal = crtEmitenteStr === '2' || crtEmitenteStr === '3';
        if ((emitEhSn && cstLimpo.length === 2) || (emitEhNormal && cstLimpo.length === 3)) {
          ocorrencias.push({
            codigo: 'INCOMPATIBILIDADE_CST_CSOSN_REGIME',
            severidade: 'BLOQUEANTE',
            titulo: 'Incompatibilidade entre CST/CSOSN e CRT do emitente',
            detalhe: emitEhSn
              ? `Emitente Simples Nacional/MEI (CRT ${crtEmitenteStr}) exige CSOSN (3 dígitos), porém foi informado CST "${cstLimpo}".`
              : `Emitente Regime Normal/Sublimite (CRT ${crtEmitenteStr}) exige CST (2 dígitos), porém foi informado CSOSN "${cstLimpo}".`,
            baseLegal: 'LC nº 123/2006 e Ajuste SINIEF nº 07/2005 (Tabela B — Origem e CST/CSOSN do emitente).',
            impactoEstimado: 'Inconsistência na NF-e do fornecedor entre CRT e código tributário destacado.',
          });
        }
      }
    } else {
      const ehSimples = ehRegimeSimples(entrada.regimeTributario);
      const ehNormal = ehRegimeNormal(entrada.regimeTributario);
      if ((ehSimples && cstLimpo.length === 2) || (ehNormal && cstLimpo.length === 3)) {
        ocorrencias.push({
          codigo: 'INCOMPATIBILIDADE_CST_CSOSN_REGIME',
          severidade: 'BLOQUEANTE',
          titulo: 'Incompatibilidade entre CST/CSOSN e Regime Tributário',
          detalhe: ehSimples
            ? `Regime Simples Nacional exige CSOSN (3 dígitos), porém foi informado CST "${cstLimpo}".`
            : `Regime Normal (${entrada.regimeTributario}) exige CST (2 dígitos), porém foi informado CSOSN "${cstLimpo}".`,
          baseLegal: 'LC nº 123/2006 e Ajuste SINIEF nº 07/2005 (Tabela B — Origem e CST/CSOSN).',
          impactoEstimado: 'Rejeição cadastral ou emissão de NF-e com código tributário incompatível com o CRT.',
        });
      }
    }
  }

  if (cfopLimpo.length === 4) {
    const prefixo = cfopLimpo[0];
    const direcaoInvalida =
      entrada.trilha === 'ENTRADA_XML' ? !['1', '2', '3'].includes(prefixo) : !['5', '6', '7'].includes(prefixo);
    const ufIncoerente =
      (interna && (prefixo === '2' || prefixo === '6')) ||
      (!interna && (prefixo === '1' || prefixo === '5'));
    if (direcaoInvalida || ufIncoerente) {
      ocorrencias.push({
        codigo: 'INCOMPATIBILIDADE_CFOP_OPERACAO_UF',
        severidade: 'BLOQUEANTE',
        titulo: 'CFOP incompatível com sentido da operação ou UFs de origem/destino',
        detalhe: `CFOP ${cfopLimpo} é incompatível com ${entrada.trilha} em operação ${interna ? 'interna' : 'interestadual'} (${ufO} -> ${ufD}).`,
        baseLegal: 'Convênio s/nº de 1970 (Anexo II — Código Fiscal de Operações e Prestações) e Art. 235 do RICMS/PR.',
        impactoEstimado: 'Erro na apuração de ICMS, escrituração EFD e rejeição na validação UF emitente × destinatário.',
      });
    }
  }

  // Conflito NESH explícito de natureza / preparo térmico (ex.: Frango Assado em 0207.12 vs Cap. 16; Pão Francês em 1905.90.10)
  const conflitoNatureza = detectarConflitoNaturezaPreparo(entrada.descricaoProduto, ncmAtual8);
  if (conflitoNatureza.conflito) {
    ocorrencias.push({
      codigo: 'CONFLITO_NATUREZA_PREPARO_NCM',
      severidade: ncmAtual8 === ncmRec8 ? 'BLOQUEANTE' : 'ALERTA',
      titulo: 'Conflito de natureza/grau de preparo entre descrição e NCM informado',
      detalhe:
        conflitoNatureza.motivo ||
        `Descrição "${entrada.descricaoProduto}" diverge da natureza/preparo do NCM ${ncmAtual8}.`,
      baseLegal: 'RGI 1 e RGI 6 (IN RFB nº 2.169/2023 — NESH) e Art. 299 do RICMS/PR.',
      impactoEstimado: 'Erro de alíquota ICMS, CEST/ST e enquadramento IBS/CBS (Cesta Básica / Anexo I).',
    });
  }

  // ───────── 2. REGRAS DE ALERTA ─────────
  if (entrada.confiancaNcmPct !== undefined && Number(entrada.confiancaNcmPct) < 85) {
    ocorrencias.push({
      codigo: 'ADERENCIA_SEMANTICA_NCM_BAIXA',
      severidade: 'ALERTA',
      titulo: 'Aderência semântica xProd × NCM abaixo do limite seguro (< 85%)',
      detalhe: `Aderência calculada em ${entrada.confiancaNcmPct}% para "${entrada.descricaoProduto}". Requer revisão técnica pelas Regras Gerais de Interpretação (RGI 1/6).`,
      baseLegal: 'RGI 1 e RGI 6 (IN RFB nº 2.169/2023 — NESH).',
      impactoEstimado: 'Risco moderado a alto de reclassificação fiscal em auditoria.',
    });
  }

  const ehPosicao2202 = ncmRef.startsWith('2202');
  const deveAlertarCestaBasicaPr =
    envolvePr &&
    !ehPosicao2202 &&
    (Boolean(entrada.cestaBasicaConfirmar) ||
      aliqPr.aliquotaBasePct === 7 ||
      (Boolean(aliqPr.requerConferenciaNormativa) &&
        !aliqPr.sujeitoFecop &&
        /cesta|art\.\s*14,\s*i\b|prefixo amplo/i.test(aliqPr.motivoConferenciaNormativa || '')));

  if (deveAlertarCestaBasicaPr) {
    ocorrencias.push({
      codigo: 'CONFIRMACAO_CESTA_BASICA_PR',
      severidade: 'ALERTA',
      titulo: 'Alíquota reduzida/cesta básica PR condicionada à lista legal',
      detalhe:
        aliqPr.motivoConferenciaNormativa ||
        `NCM ${ncmRef} envolve verificação dos requisitos da Cesta Básica / Art. 14, I da Lei nº 11.580/1996 antes da fruição da alíquota de 7%.`,
      baseLegal: 'Art. 14, I da Lei Estadual nº 11.580/1996 (PR) e Decreto RICMS/PR vigente.',
      impactoEstimado: 'Diferença potencial entre 7% e alíquota modal de 19,5% caso a subposição específica não esteja contemplada.',
    });
  }

  const prefixosFaixa12 = REGRA_FAIXA_12_EXCLUI_PECAS?.prefixos_ncm || [];
  const ncmNaFaixa12 = ncmRef.length >= 4 && prefixosFaixa12.some((p) => ncmRef.startsWith(p));
  if (envolvePr && ncmNaFaixa12 && ehParte) {
    ocorrencias.push({
      codigo: 'RESTRICAO_PARTES_PECAS_FAIXA_12',
      severidade: 'ALERTA',
      titulo: 'Restrição legal: partes e peças excluídas da faixa reduzida de 12% no PR',
      detalhe: `Embora a posição ${ncmRef.slice(0, 4)} integre máquinas industriais/agrícolas, o item foi identificado como parte/peça, mantendo tributação modal (19,5%) no PR.`,
      baseLegal: REGRA_FAIXA_12_EXCLUI_PECAS?.dispositivo_legal || 'Art. 14, II da Lei nº 11.580/1996 c/c Item 22 Anexo VI RICMS/PR.',
      impactoEstimado: 'Subtributação de 7,5 p.p. (12% vs. 19,5%) caso seja aplicada a alíquota reduzida indevidamente a peças.',
    });
  }

  // Validação estrita IBS/CBS — DEP-6: sem fallback silencioso '000001' quando pendente
  // Fatos geradores anteriores a 2026: Reforma Tributária (LC 214/2025) não vigente
  const cestAtual8 = limparDigitos(entrada.cestAtual);
  if (cestAtual8.length === 7) {
    const colisaoCest = detectarColisaoSegmentoCest({
      cest: cestAtual8,
      ncm: ncmRef || ncmAtual8,
      descricao: entrada.descricaoProduto,
    });
    if (colisaoCest.colisao && colisaoCest.motivo) {
      ocorrencias.push({
        codigo: 'CEST_SEGMENTO_INCOMPATIVEL_NCM',
        severidade: 'ALERTA',
        titulo: 'Colisão de segmento entre CEST e NCM informado',
        detalhe: colisaoCest.motivo,
        baseLegal: 'Convênio ICMS nº 142/2018 e Anexo IX do RICMS/PR.',
        impactoEstimado: 'Evita vinculação de CEST pertencente a segmento estranho à mercadoria.',
      });
    }
  }

  const cClassBruto = String(entrada.cClassTrib ?? '').trim();
  const marcadorPendente = cClassBruto === 'A_CONFIRMAR' || cClassBruto === 'ANEXO_IX_PENDENTE';
  const checkMed200004 =
    ano >= 2026
      ? validarCClassTribMedicoAnexoXii({
          cClassTrib: cClassBruto,
          ncm: ncmRef || ncmAtual8,
          descricao: entrada.descricaoProduto,
        })
      : { incompativel: false };

  if (checkMed200004.incompativel && checkMed200004.motivo) {
    ocorrencias.push({
      codigo: 'CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA',
      severidade: 'BLOQUEANTE',
      titulo: 'cClassTrib 200004 (Anexo XII — Dispositivos Médicos) incompatível com o NCM',
      detalhe: checkMed200004.motivo,
      baseLegal: 'LC nº 214/2025, art. 144 e Anexo XII (rol taxativo de dispositivos médicos).',
      impactoEstimado: 'Alíquota zero indevida na entrada/saída de autopeça ou mercadoria fora do Anexo XII.',
    });
  }

  const mapeamentoOficial =
    ano >= 2026
      ? buscarClassTribPorNcmOficial(ncmRef, {
          descricao: entrada.descricaoProduto,
          registroMapaConfirmado: entrada.registroMapaConfirmado,
          usoAgropecuarioConfirmado: entrada.usoAgropecuarioConfirmado,
        })
      : null;

  let cClassFinal = ano < 2026 ? 'NAO_APLICAVEL_PERIODO' : '';
  let cstIbsCbsFinal =
    ano < 2026
      ? 'NAO_APLICAVEL_PERIODO'
      : checkMed200004.incompativel
      ? ''
      : normalizarCstIbsCbs(entrada.cstIbsCbs, cClassBruto);
  let reducaoIbsCbsPct = 0;
  let enquadramentoPendente =
    ano < 2026 ? false : Boolean(entrada.enquadramentoIbsCbsPendente || entrada.requerConferenciaAnexoIX);

  if (ano >= 2026) {
    const checkCtInformado =
      cClassBruto && !marcadorPendente && !checkMed200004.incompativel
        ? validarClassTribOficial(cClassBruto)
        : null;

    if (checkCtInformado?.valido && !enquadramentoPendente) {
      cClassFinal = checkCtInformado.codigo;
      cstIbsCbsFinal = normalizarCstIbsCbs(cstIbsCbsFinal || checkCtInformado.cstOficial, cClassFinal);
      reducaoIbsCbsPct = checkCtInformado.reducaoOficialPct;
    } else if (mapeamentoOficial && !entrada.enquadramentoIbsCbsPendente && (!cClassBruto || checkMed200004.incompativel)) {
      cClassFinal = mapeamentoOficial.cClassTrib;
      cstIbsCbsFinal = normalizarCstIbsCbs(mapeamentoOficial.cstIbsCbs, cClassFinal);
      reducaoIbsCbsPct = mapeamentoOficial.reducaoIbsCbsPct;
      enquadramentoPendente = Boolean(
        mapeamentoOficial.enquadramentoPendente || mapeamentoOficial.requerConferenciaAnexoIX
      );
    } else {
      // DEP-6: quando pendente ou ausente sem validação, cClassTrib permanece ''
      cClassFinal = enquadramentoPendente ? '' : checkCtInformado?.valido ? checkCtInformado.codigo : '';
      cstIbsCbsFinal = normalizarCstIbsCbs(cstIbsCbsFinal, cClassFinal);
      if (!cClassFinal) enquadramentoPendente = true;
    }

    const sanitizadoRef = sanitizarParClassTribReducao({
      cClassTrib: cClassFinal,
      cstIbsCbs: cstIbsCbsFinal,
      reducaoIbsCbsPct,
      ncm: ncmRef,
      operacao: entrada.finalidadeOperacao || (interna ? 'interna' : 'interestadual'),
      descricao: entrada.descricaoProduto,
    });
    cClassFinal = sanitizadoRef.cClassTrib;
    cstIbsCbsFinal = sanitizadoRef.cstIbsCbs;
    reducaoIbsCbsPct = sanitizadoRef.reducaoIbsCbsPct;
  }

  if (mvaRes.cestAmbiguo) {
    ocorrencias.push({
      codigo: 'CEST_AMBIGUO_REQUER_CONFERENCIA',
      severidade: 'ALERTA',
      titulo: 'NCM compartilhado sem descrição inequívoca para CEST/ST',
      detalhe: mvaRes.motivo || `NCM ${ncmRef} requer conferência da descrição comercial para definição de CEST/MVA-ST.`,
      baseLegal: 'Convênio ICMS nº 142/2018 e Anexo IX do RICMS/PR.',
      impactoEstimado: 'Evita imposição indevida de ICMS-ST/MVA sobre produto não sujeito.',
    });
  }

  const requerAnexoIX =
    ano < 2026
      ? false
      : Boolean(entrada.requerConferenciaAnexoIX || mapeamentoOficial?.requerConferenciaAnexoIX);

  if (ano >= 2026 && (enquadramentoPendente || marcadorPendente || requerAnexoIX)) {
    ocorrencias.push({
      codigo: 'ENQUADRAMENTO_IBS_CBS_PENDENTE',
      severidade: 'ALERTA',
      titulo: requerAnexoIX
        ? 'Enquadramento IBS/CBS sujeito à conferência no Anexo IX da LC 214/2025'
        : 'Enquadramento IBS/CBS (cClassTrib) pendente de confirmação fiscal',
      detalhe: requerAnexoIX
        ? `NCM ${ncmRef} exige validação do subitem específico no Anexo IX da LC 214/2025 antes do fechamento definitivo de cClassTrib.`
        : `NCM ${ncmRef} sem cClassTrib validado deterministicamente (${cClassBruto || 'A_CONFIRMAR'}); mantido vazio sem atribuição silenciosa de 000001.`,
      baseLegal: 'LC nº 214/2025 (Anexos e Catálogo cClassTrib oficial da Calculadora RFB).',
      impactoEstimado: 'Necessidade de confirmação do grupo gIBSCBS antes da emissão no leiaute NT 2025.002 / 2026.008.',
    });
  }

  // ───────── 3. PENDÊNCIA DE COBERTURA PR (TRAVA CONTRA FALSO CONFORME) ─────────
  let mvaStCoberto = true;
  let cbenefCoberto = true;
  const notasCobertura: string[] = [];

  if (envolvePr && ncmSintaticamenteValido) {
    mvaStCoberto = Boolean(
      mvaRes.encontradoNaTabela ||
        mvaRes.excluidoDaSt ||
        mvaRes.ehMonofasico ||
        mvaRes.cestDivergente ||
        mvaRes.foraDaStConstrucaoPr ||
        mvaRes.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX'
    );
    if (!mvaStCoberto) {
      notasCobertura.push(
        `NCM ${ncmRef} não consta nas amostras indexadas de rules/mva-st-pr.json nem nas exclusões/monofásicos.`
      );
    }

    const ehSpBonificacaoCst41Entrada =
      entrada.trilha === 'ENTRADA_XML' &&
      ufO === 'SP' &&
      ufCbenef === 'SP' &&
      (cBenefNorm === 'SP099090' || (ehBonificacaoOrigem && cstLimpo === '41'));
    const exigeBeneficio =
      !ehDestSimples &&
      !ehSpBonificacaoCst41Entrada &&
      ((ufO === 'SC' && temCbenef) ||
        (ufO === 'SP' && temCbenef) ||
        (!ehCbenefOutraUfPr && ufO === 'PR' && (['20', '40', '41', '51'].includes(cstLimpo) || temCbenef)));
    if (exigeBeneficio) {
      if (ufO === 'SC' && temCbenef) {
        const resSc = validarCbenefMultiUf({
          ufEmitente: 'SC',
          cstIcms: cstLimpo || undefined,
          cBenef: cBenefNorm,
          ncm: ncmRef,
          dataFatoGerador: data,
        });
        cbenefCoberto = resSc.valido;
        if (!cbenefCoberto) {
          notasCobertura.push(resSc.observacao);
        }
      } else if (ufO === 'SP' && temCbenef) {
        const resSp = validarCompatibilidadeCBenef({
          uf: 'SP',
          regime: entrada.regimeTributario,
          cstOuCsosn: cstLimpo || undefined,
          cBenef: cBenefNorm,
          ncm: ncmRef,
          dataFatoGerador: data,
        });
        cbenefCoberto = resSp.valido;
        if (!cbenefCoberto) {
          notasCobertura.push(resSp.mensagem);
        }
      } else {
        const resCb = resolverCbenefPr({
          codigo: temCbenef ? cBenefNorm : undefined,
          tipoBeneficio:
            !temCbenef && cstLimpo === '51' && entrada.diferimentoParcialArt28
              ? 'diferimento_parcial_art28'
              : undefined,
          cst: cstLimpo || undefined,
          ncm: ncmRef,
          dataFatoGerador: data,
        });
        cbenefCoberto = resCb.valido;
        if (!cbenefCoberto) {
          notasCobertura.push(
            `CST ${cstLimpo || '-'} / cBenef ${cBenefNorm || '(não informado)'} sem regra específica coberta em rules/cbenef-pr.json para NCM ${ncmRef}.`
          );
        }
      }
    }

    if (!mvaStCoberto || !cbenefCoberto) {
      ocorrencias.push({
        codigo: 'COBERTURA_PARCIAL_TABELAS_PR',
        severidade: 'PENDENCIA_COBERTURA',
        titulo: 'Cobertura parcial nas tabelas estaduais PR (MVA-ST / cBenef)',
        detalhe: `${notasCobertura.join(' ')} Item impedido de receber status CONFORME automático até conferência integral no Anexo IX / Tabela 5.2 SEFA/PR.`,
        baseLegal: 'RICMS/PR Decreto nº 7.871/2017 — Anexo IX (MVA-ST) e Tabela 5.2 SEFA/PR (cBenef).',
        impactoEstimado: 'Exige conferência manual do CEST/MVA-ST ou benefício aplicável antes de homologação definitiva.',
      });
    }
  }

  // ───────── 4. CAMPOS COMPARATIVOS (DE -> PARA) ─────────
  const stRetidaIndevidamente = Boolean(exclusaoSt.excluidoDaSt && stInformada);
  const bloqueioStEfetiva = Boolean(
    exclusaoSt.excluidoDaSt ||
      aliqPr.ehCombustivelMonofasico ||
      mvaRes.cestDivergente ||
      mvaRes.foraDaStConstrucaoPr ||
      mvaRes.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX'
  );
  const temStEfetiva =
    entrada.stForcado === false
      ? false
      : entrada.stForcado === true
        ? !bloqueioStEfetiva
        : Boolean(mvaRes.sujeitoSt && !bloqueioStEfetiva);
  const cfopRecomendado = inferirCfopRecomendado(
    entrada.trilha,
    interna,
    temStEfetiva,
    entrada.finalidadeOperacao,
    entrada.regimeTributario,
    cfopLimpo,
    entrada.destinatarioContribuinte,
    {
      statusSt: mvaRes.statusSt,
      cestDivergente: mvaRes.cestDivergente,
      stRetidaIndevidamente,
    }
  );

  camposComparativos.push(
    montarCampoComparativoNcm({
      valorAtual: ncmAtual8 || entrada.ncmAtual || '—',
      valorRecomendado: ncmRec8 || ncmAtual8 || '—',
      ocorrencias,
    })
  );

  if (entrada.cfopAtual !== undefined) {
    camposComparativos.push({
      campo: 'CFOP',
      valorAtual: cfopLimpo || '—',
      valorRecomendado: cfopRecomendado,
      divergente: Boolean(
        ocorrencias.some(
          (o) =>
            o.codigo === 'INCOMPATIBILIDADE_CFOP_OPERACAO_UF' ||
            o.codigo === 'ST_APLICADA_NCM_EXCLUIDO_PR'
        )
      ),
      justificativa: temStEfetiva
        ? 'Operação sujeita à Substituição Tributária conforme Anexo IX RICMS/PR.'
        : 'Operação com tributação normal / sem ST no PR.',
    });
  }

  if (temCbenef || cstLimpo === '10') {
    const cBenefRec =
      cstLimpo === '10' || cstLimpo === '00' || cstLimpo === '60' || cstLimpo === '61'
        ? 'SEM_CBENEF'
        : cBenefNorm || 'SEM_CBENEF';
    camposComparativos.push({
      campo: 'cBenef (PR)',
      valorAtual: cBenefNorm || 'SEM_CBENEF',
      valorRecomendado: cBenefRec,
      divergente: Boolean(ocorrencias.some((o) => o.codigo === 'CONFLITO_CBENEF_REJEICAO_928')),
      justificativa: 'Conformidade com a Tabela 5.2 SEFA/PR e trava preventiva Rejeição 928.',
    });
  }

  // ───────── 5. ALÍQUOTAS VIGENTES ─────────
  const aliqInter = calcularAliqInterestadualEsperada(ufO, ufD, entrada.origemMercadoria);
  const difalAplicavel =
    entrada.difalAplicavel !== undefined
      ? Boolean(entrada.difalAplicavel)
      : !interna &&
        (String(entrada.finalidadeOperacao || '').toLowerCase().includes('consumo') ||
          String(entrada.finalidadeOperacao || '').toLowerCase().includes('ativo') ||
          /^(1556|2556|1551|2551)/.test(cfopLimpo));

  const marcacaoFecopErp =
    aliqPr.fecopPct > 0 ? `##FECOP${aliqPr.fecopPct.toFixed(2)}##` : undefined;

  const stStatus: AliquotasVigentesDePara['stStatus'] = aliqPr.ehCombustivelMonofasico
    ? 'MONOFASICO_AD_REM'
    : exclusaoSt.excluidoDaSt
    ? 'EXCLUIDO_ST_PR'
    : mvaRes.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX'
    ? 'PENDENTE_CONFERENCIA_ANEXO_IX'
    : mvaRes.cestDivergente || mvaRes.foraDaStConstrucaoPr
    ? 'NAO_APLICAVEL'
    : mvaRes.sujeitoSt
    ? 'SUJEITO_ST'
    : mvaStCoberto
    ? 'NAO_APLICAVEL'
    : 'NAO_LISTADO_TABELA_PARCIAL';

  const consultaSefa48Aplicavel =
    entrada.consultaSefaPr48_2026Override !== undefined
      ? Boolean(entrada.consultaSefaPr48_2026Override)
      : envolvePr && ano >= 2027;
  const exibirObsConsulta48 = envolvePr && ano >= 2026;
  const aliquotasVigentes: AliquotasVigentesDePara = {
    anoCalendario: ano,
    icmsInternoBasePrPct: aliqPr.aliquotaBasePct,
    fecopPct: aliqPr.fecopPct,
    icmsTotalPrPct: aliqPr.aliquotaTotalPct,
    ...(marcacaoFecopErp ? { marcacaoFecopErp } : {}),
    ...(aliqInter !== undefined ? { icmsInterestadualEsperadoPct: aliqInter } : {}),
    stStatus,
    ...(mvaRes.cestDivergente ? { cestDivergente: true } : {}),
    ...(stRetidaIndevidamente ? { stRetidaIndevidamente: true } : {}),
    ...(mvaRes.segmentosConflitantes?.length ? { segmentosConflitantes: mvaRes.segmentosConflitantes } : {}),
    ...(mvaRes.protocoloRevogado ? { protocoloRevogado: mvaRes.protocoloRevogado } : {}),
    mvaOriginalPct: mvaRes.mvaOriginalPct,
    ...(exclusaoSt.decreto ? { decretoExclusaoSt: exclusaoSt.decreto } : {}),
    difalAplicavel,
    ...(difalAplicavel ? { difalAliquotaPct: Math.max(0, aliqPr.aliquotaTotalPct - (aliqInter ?? 12)) } : {}),
    regimeTributario: entrada.regimeTributario,
    pisCofinsOuSimples: resolverPisCofinsOuSimples(
      entrada.regimeTributario,
      ano,
      ncmRef || ncmAtual8,
      entrada.finalidadeOperacao,
      entrada.cstPisEntrada
    ),
    reformaTributaria: {
      cstIbsCbs: cstIbsCbsFinal,
      cClassTrib: cClassFinal,
      reducaoIbsCbsPct,
      aliqCbsPct:
        ano < 2026
          ? 0
          : ano >= 2027
          ? 10.4
          : ehRegimeSimplesSemHibrido(entrada.regimeTributario)
          ? 0
          : 0.9,
      aliqIbsPct:
        ano < 2026
          ? 0
          : ano >= 2029
          ? 17.7
          : ano === 2026 && ehRegimeSimplesSemHibrido(entrada.regimeTributario)
          ? 0
          : 0.1,
      sujeitoIs: false,
      aliqIsPct: 0,
      enquadramentoPendente,
      ...(requerAnexoIX ? { requerConferenciaAnexoIX: true } : {}),
    },
    consultaSefaPr48_2026Aplicavel: consultaSefa48Aplicavel,
    ...(exibirObsConsulta48
      ? {
          observacaoConsultaSefaPr48_2026: consultaSefa48Aplicavel
            ? 'Consulta SEFA/PR nº 48/2026 ATIVA: IBS e CBS compõem a base de cálculo do ICMS/PR.'
            : 'Consulta SEFA/PR nº 48/2026 NÃO aplicada (Excluído): CBS e IBS na transição de 2026 (ano-teste) não integram a base de cálculo do ICMS/PR.',
        }
      : {}),
  };

  return {
    severidade: determinarSeveridadeConsolidada(ocorrencias),
    ocorrencias,
    camposComparativos,
    aliquotasVigentes,
    coberturaTabelasPr: {
      cbenefCoberto,
      mvaStCoberto,
      ...(notasCobertura.length > 0 ? { observacao: notasCobertura.join(' ') } : {}),
    },
    ...(ncmEscrituradoEntrada !== undefined ? { ncmEscrituradoEntrada } : {}),
  };
}

export const avaliarDesconformidadesDePara = avaliarDesconformidadeDePara;
