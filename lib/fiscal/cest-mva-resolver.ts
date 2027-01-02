/**
 * Resolvedor Determinístico Anti-Colisão de NCM → CEST / MVA,
 * Alíquota Seletiva PR em Bebidas Quentes e Guardas de Benefícios.
 *
 * Hierarquia estrita:
 * 1. Combustíveis monofásicos ad rem (nunca ST/MVA)
 * 2. Exclusões e revogações bitemporais por UF (PR: Dec. 6.048/2024 e 12.828/2026;
 *    SP: Portaria CAT 68/2019 e Portarias SRE, incluindo 17.094.00)
 * 3. Desambiguação semântica em NCMs compartilhados (1211.90.90, 2106.90.*, 1905.90.10, 1905.90.90)
 * 4. Match 8 dígitos exato > CEST 7 dígitos compatível > Wildcard 6 dígitos (xx00) > Wildcard 4 dígitos (xxxx0000)
 *
 * 100% isomórfico (DEP-1): zero imports de `node:*`, `components/*` ou `app/*`.
 */

import cestOficialData from '../../public/data/cest.json';
import mvaStData from '../../rules/mva-st-pr.json';
import prMvaSaneamentoData from '../../rules/pr-mva-saneamento.json';
import spIcmsData from '../../rules/uf/sp-icms.json';
import scIcmsData from '../../rules/uf/sc-icms.json';
import spSreBitemporalData from '../../rules/sp-sre-bitemporal.json';
import scRicmsRegrasData from '../../rules/sc-ricms-regras.json';
import { DecimalHalfEven } from '../math/decimal-fiscal';
import {
  resolverAliquotaPrBitemporal,
  verificarExclusaoStPr,
  type ResultadoAliquotaPr,
} from '../engine/matriz-icms-pr';
import type { StatusStBinomioPr } from '../types/motor-tributario';

export interface EntradaCestMvaSeguro {
  ncm: string;
  cest?: string | null;
  descricao?: string | null;
  uf?: string | null;
  ufOrigem?: string | null;
  ufDestino?: string | null;
  dataFatoGerador?: string | null;
  destinatarioSimplesNacional?: boolean;
  modoEstritoBinomio?: boolean;
}

export interface ResultadoCestMvaSeguro {
  sujeitoSt: boolean;
  statusSt?: StatusStBinomioPr;
  mvaOriginalPct: number;
  encontradoNaTabela: boolean;
  ehMonofasico?: boolean;
  excluidoDaSt?: boolean;
  decretoExclusao?: string;
  normaExclusao?: string;
  vigenciaExclusao?: string;
  segmentoExcluido?: string;
  codigoRevogacaoSp?: string;
  orientacaoCreditoEstoque?: string;
  cstRecomendadosPosRevogacao?: string[];
  mvaEfetivaScPct?: number;
  reducaoMvaSimplesScPct?: number;
  segmento?: string;
  cestTabela?: string;
  cestFormatado?: string;
  cestOficial?: string;
  encontradoPorPrefixo?: boolean;
  cestDivergente?: boolean;
  cestTabelaDivergente?: string;
  segmentoTabelaDivergente?: string;
  foraDaStConstrucaoPr?: boolean;
  protocoloRevogado?: string;
  mvaEstimadaPendenteConfirmacao?: boolean;
  fonteMva?: string;
  segmentosConflitantes?: string[];
  mvaRiscoEstimada?: number;
  cestAmbiguo?: boolean;
  codigoAlerta?:
    | 'CEST_AMBIGUO_REQUER_CONFERENCIA'
    | 'PENDENTE_CONFERENCIA_ANEXO_IX'
    | 'CEST_XML_DIVERGENTE_ANEXO_IX_PR';
  motivo?: string;
  ufAplicada: string;
}

export interface EntradaMvaAjustadaInterestadual {
  mvaOriginalPct: number;
  aliqInterPct: number;
  aliqIntraDestinoPct: number;
  remetenteSimplesNacional?: boolean;
}

export interface ResultadoMvaAjustadaInterestadual {
  mvaOriginalPct: number;
  mvaAplicadaPct: number;
  tipoMva: 'AJUSTADA' | 'ORIGINAL_CONV_35_2011' | 'ORIGINAL_SEM_AJUSTE';
  fundamentoLegal: string;
}

export interface EntradaMvaEfetivaSc {
  mvaOriginal?: number;
  mvaOriginalPct?: number;
  destinatarioSimplesNacional?: boolean;
  segmentoElegivel?: boolean;
}

export interface ResultadoMvaEfetivaSc {
  mvaOriginalPct: number;
  mvaEfetivaPct: number;
  reducaoAplicadaPct: number;
  fundamentoLegal: string;
}

interface CestCatalogEntry {
  d?: string;
  s?: string;
}

interface ItemMvaTabela {
  ncm: string;
  prefixoNcm?: string;
  cest: string;
  cestFormatado?: string;
  mvaOriginalPct: number;
  mvaEstimadaPendenteConfirmacao?: boolean;
  fonteMva?: string;
  protocoloRevogado?: string;
  excluirNcmPrefixos?: string[];
  segmento: string;
  segmentoCodigo?: string;
  descricao?: string;
  vigenciaInicio?: string | null;
  vigenciaFim?: string | null;
  atoLegal?: string;
  fonteOficial?: string;
}

interface ProtocoloRevogadoPr {
  protocolo: string;
  protocoloAnteriorRevogado?: string;
  despacho?: string;
  ufOrigem: string;
  ufDestino: string;
  vigenciaInicio: string;
  segmentos: string[];
  secaoAnexoIX?: string;
  descricao?: string;
}

interface ExclusaoPorBinomioPr {
  decreto: string;
  norma: string;
  dispositivo?: string;
  vigenciaInicio: string;
  vigenciaFim?: string | null;
  segmentosExcluidos: string[];
  prefixosNcm: string[];
  cestsExcluidosEspecificos?: string[];
  cestsExcluidosRegex?: string;
  excluirCests?: string[];
  excluirNcms?: string[];
  orientacao?: string;
}

interface NcmsForaStConstrucaoPr {
  prefixosNcm?: string[];
  ncmsExatos?: string[];
  cestsForaStConstrucao?: string[];
  atoLegal?: string;
  motivo?: string;
}

interface ItemSpTabela {
  anexo?: string;
  segmento?: string;
  cest: string;
  cestFormatado?: string;
  ncm: string;
  prefixoNcm?: string;
  descricao?: string;
  sujeitoSt?: boolean;
  mvaOriginalPct?: number | null;
  vigenciaInicio?: string | null;
  vigenciaFim?: string | null;
  atoLegal?: string;
}

interface OndaRevogacaoSp {
  codigo: string;
  dataRevogacao: string;
  atoLegal: string;
  anexos: string[];
  cests: string[];
  cestsExcluidos?: string[];
  cestIntervalos?: string[][];
  prefixosNcm: string[];
  motivo: string;
}

interface ItemScTabela {
  secaoAnexo3?: string;
  segmento?: string;
  cest?: string | null;
  ncm: string;
  prefixoNcm?: string;
  descricao?: string;
  mvaOriginalPct?: number | null;
  sujeitoSt?: boolean;
  atoLegal?: string;
}

const CEST_MAP = cestOficialData as unknown as Record<string, CestCatalogEntry>;
const MVA_PR_BRUTO_DOC = mvaStData as unknown as {
  itens?: ItemMvaTabela[];
  atualizacoesRes1245_2025?: ItemMvaTabela[];
  itensComplementaresAnexoIX?: ItemMvaTabela[];
  protocolosRevogados?: ProtocoloRevogadoPr[];
  exclusoesPorBinomio?: ExclusaoPorBinomioPr[];
  ncmsForaStConstrucaoPr?: NcmsForaStConstrucaoPr;
};
const MVA_PR_BRUTO = (MVA_PR_BRUTO_DOC.itens || []) as ItemMvaTabela[];
const MVA_PR_OVERLAY = ((prMvaSaneamentoData as unknown as { itens?: ItemMvaTabela[] }).itens || []) as ItemMvaTabela[];
const MVA_PR_RES1245 = (MVA_PR_BRUTO_DOC.atualizacoesRes1245_2025 || []) as ItemMvaTabela[];
const MVA_PR_COMPLEMENTARES = (MVA_PR_BRUTO_DOC.itensComplementaresAnexoIX || []) as ItemMvaTabela[];
const PR_PROTOCOLOS_REVOGADOS = (MVA_PR_BRUTO_DOC.protocolosRevogados || []) as ProtocoloRevogadoPr[];
const PR_EXCLUSOES_BINOMIO = (MVA_PR_BRUTO_DOC.exclusoesPorBinomio || []) as ExclusaoPorBinomioPr[];
const PR_FORA_ST_CONSTRUCAO = MVA_PR_BRUTO_DOC.ncmsForaStConstrucaoPr;

function montarMapaItensPrBase(): Map<string, ItemMvaTabela> {
  const mapa = new Map<string, ItemMvaTabela>();
  const chave = (it: ItemMvaTabela): string =>
    `${String(it.ncm || '').replace(/\D/g, '')}|${String(it.cest || '').replace(/\D/g, '')}`;
  for (const it of MVA_PR_BRUTO) {
    mapa.set(chave(it), it);
  }
  for (const ov of MVA_PR_OVERLAY) {
    const k = chave(ov);
    const anterior = mapa.get(k);
    mapa.set(k, anterior ? { ...anterior, ...ov } : ov);
  }
  for (const comp of MVA_PR_COMPLEMENTARES) {
    const k = chave(comp);
    const anterior = mapa.get(k);
    mapa.set(k, anterior ? { ...anterior, ...comp } : comp);
  }
  return mapa;
}

const MVA_PR_ITENS: ItemMvaTabela[] = Array.from(montarMapaItensPrBase().values());

function obterItensMvaPrVigentes(data: string): ItemMvaTabela[] {
  const mapa = montarMapaItensPrBase();
  const chave = (it: ItemMvaTabela): string =>
    `${String(it.ncm || '').replace(/\D/g, '')}|${String(it.cest || '').replace(/\D/g, '')}`;

  let res1245Ativa = false;
  for (const ov of MVA_PR_RES1245) {
    if (!dentroVigencia(data, ov.vigenciaInicio, ov.vigenciaFim)) continue;
    res1245Ativa = true;
    const k = chave(ov);
    const anterior = mapa.get(k);
    mapa.set(k, anterior ? { ...anterior, ...ov } : ov);
  }
  // Na Res. SEFA 1.245/2025, 3926.90 pertence ao CEST 10.020.00 (77,03%), não ao 10.019.00 legado (postigos/estores)
  if (res1245Ativa) {
    mapa.delete('39269000|1001900');
  }

  return Array.from(mapa.values()).filter((it) =>
    dentroVigencia(data, it.vigenciaInicio, it.vigenciaFim)
  );
}

function itemMvaCompativelComNcm(it: ItemMvaTabela, ncm: string): boolean {
  const itNcm = limparDigitos(it.ncm);
  if (!itNcm || !ncm) return false;
  if (Array.isArray(it.excluirNcmPrefixos) && it.excluirNcmPrefixos.some((exc) => ncm.startsWith(limparDigitos(exc)))) {
    return false;
  }
  if (itNcm === ncm) return true;
  if (itNcm.endsWith('0000') && ncm.startsWith(itNcm.slice(0, 4))) return true;
  if (itNcm.endsWith('00') && !itNcm.endsWith('0000') && ncm.startsWith(itNcm.slice(0, 6))) return true;
  if (it.prefixoNcm && ncm.startsWith(limparDigitos(it.prefixoNcm))) return true;
  return false;
}

const REGEX_EXCLUSAO_CACHE = new Map<string, RegExp>();
function obterRegexExclusao(pattern: string): RegExp {
  let r = REGEX_EXCLUSAO_CACHE.get(pattern);
  if (!r) {
    r = new RegExp(pattern);
    REGEX_EXCLUSAO_CACHE.set(pattern, r);
  }
  return r;
}

function resolverProtocoloRevogadoPr(params: {
  cestLimpo: string;
  ufOrigem?: string | null;
  ufDestino?: string | null;
  data: string;
  fallbackProtocolo?: string;
}): string | undefined {
  const ufO = normalizarUf(params.ufOrigem);
  const ufD = normalizarUf(params.ufDestino);
  const seg = params.cestLimpo.length >= 2 ? params.cestLimpo.slice(0, 2) : '';
  if (!ufO || !ufD || !seg) return undefined;
  const prot = PR_PROTOCOLOS_REVOGADOS.find(
    (p) =>
      p.ufOrigem === ufO &&
      p.ufDestino === ufD &&
      params.data >= p.vigenciaInicio &&
      p.segmentos.includes(seg)
  );
  if (!prot) return undefined;
  if (params.fallbackProtocolo) return params.fallbackProtocolo;
  return `${prot.protocolo}${prot.protocoloAnteriorRevogado ? ` (revogou ${prot.protocoloAnteriorRevogado} em ${prot.vigenciaInicio.split('-').reverse().join('/')})` : ''}`;
}

export function obterTabelaMvaPrSaneada(): readonly ItemMvaTabela[] {
  return MVA_PR_ITENS;
}
const SP_ITENS = ((spIcmsData as unknown as { itensSt?: ItemSpTabela[] }).itensSt || []) as ItemSpTabela[];
const SP_HISTORICO_ITENS = ((spSreBitemporalData as unknown as { itensHistoricoBitemporal?: ItemSpTabela[] }).itensHistoricoBitemporal || []) as ItemSpTabela[];
const SP_ONDAS_REVOGACAO = ((spSreBitemporalData as unknown as { ondasRevogacao?: OndaRevogacaoSp[] }).ondasRevogacao || []) as OndaRevogacaoSp[];
const SC_ITENS = ((scIcmsData as unknown as { itensSt?: ItemScTabela[] }).itensSt || []) as ItemScTabela[];
const SP_ANEXOS_REVOGADOS = ((spIcmsData as unknown as {
  anexosRevogados?: Array<{ anexo: string; dataRevogacao: string; motivo: string }>;
}).anexosRevogados || []);

const CESTS_SP_REVOGADOS = new Map<string, { norma: string; vigenciaFim?: string }>([
  [
    '1709400',
    {
      norma: 'Portaria CAT nº 68/2019 / Portarias SRE (item 17.094.00 — doces, geleias, marmelades e pastas de frutas revogado em SP)',
    },
  ],
]);

const MAPA_SEGMENTO_ANEXO_SP_REVOGADO: Array<{
  anexo: string;
  cestPrefixos?: string[];
  ncmPrefixos?: string[];
}> = [
  { anexo: 'ANEXO_VII', cestPrefixos: ['16'], ncmPrefixos: ['4011', '4013'] },
  { anexo: 'ANEXO_VIII', cestPrefixos: ['24'], ncmPrefixos: ['3208', '3209', '3210'] },
  { anexo: 'ANEXO_IX', cestPrefixos: ['13'], ncmPrefixos: ['3003', '3004'] },
  { anexo: 'ANEXO_X', cestPrefixos: ['02'], ncmPrefixos: ['2204', '2205', '2206', '2208'] },
  { anexo: 'ANEXO_XI', cestPrefixos: ['20'], ncmPrefixos: ['3303', '3304', '3305', '3307'] },
  { anexo: 'ANEXO_XII', cestPrefixos: ['22'], ncmPrefixos: ['2309'] },
  { anexo: 'ANEXO_XIII', cestPrefixos: ['11'], ncmPrefixos: ['3401', '3402'] },
  { anexo: 'ANEXO_XIV', cestPrefixos: ['01'], ncmPrefixos: ['8708'] },
  { anexo: 'ANEXO_XV', cestPrefixos: ['09'], ncmPrefixos: ['8539'] },
  { anexo: 'ANEXO_XVIII', cestPrefixos: ['08'] },
  { anexo: 'ANEXO_XIX', cestPrefixos: ['19'], ncmPrefixos: ['4818', '4820'] },
  { anexo: 'ANEXO_XX', cestPrefixos: ['14'], ncmPrefixos: ['3924'] },
  { anexo: 'ANEXO_XXI', cestPrefixos: ['12'], ncmPrefixos: ['8536', '8544'] },
];

const REGEX_DOMISSANITARIO_3808 =
  /\b(cloro|pastilha\w*|piscina\w*|desinfetante\w*|alvejante\w*|agua\s+sanitaria|algicida\w*|clarificante\w*|saneante\w*|limpeza|detergente\w*|domissanit\w*|banheiro\w*|higieniz\w*|sanitizante\w*|tricloro\w*|hipoclorito|dicloro\w*|elevador\s+de\s+ph|redutor\s+de\s+ph|limpa\s+bordas)\b/i;

const REGEX_CARBURANTE_2207 =
  /\b(combustivel|carburante|etanol\s+anidro|etanol\s+hidratado\s+combustivel|alcool\s+etilico\s+hidratado\s+combustivel|eac|ehc)\b/i;

const REGEX_BEBIDA_ALCOOLICA_2207 =
  /\b(cachaca\w*|aguardente\w*|pinga\w*|caninha\w*|destilad[oa]\w*|bebida\s+alcoolica)\b/i;

const REGEX_HENNA = /\bhen+a\b/i;
const REGEX_CHA_ERVA_1211 =
  /\b(abacateiro|alecrim|boldo|camomila|arnica|alfazema|cha|chas|erva|ervas|hibisco|hortela|melissa|cidreira|mulungu|sene|espinheira|cavalinha|carqueja|quebra[\s-]*pedra|marcela|macela|guaco|dente[\s-]*de[\s-]*leao|manjericao|salvia|oregano|tomilho|louro|anis|cravo|canela|gengibre|curcuma|acafrao|mate|carobinha|douradinha|folha\s+de|casca\s+de|raiz\s+de|flor\s+de|planta\s+medicinal|fitoterapic\w*)\b/i;

const REGEX_XAROPE_PRE_MIX =
  /\b(xarope|pre[\s-]*mix|post[\s-]*mix|extrato\s+concentrado.*refrigerante|concentrado.*maquina)\b/i;
const REGEX_ENERGETICO = /\b(energetic[oa]s?|energy\s+drink|red\s*bull|monster)\b/i;
const REGEX_ISOTONICO = /\b(isotonico\w*|hidroeletrolitic[oa]s?|gatorade|powerade)\b/i;
const REGEX_SORVETE_MAQUINA =
  /\b(sorvete\w*|gelato\w*|milk[\s-]*shake|base\s+para\s+sorvete|preparado\s+para\s+sorvete)\b/i;
const REGEX_NAO_BEBIDA_2106 =
  /\b(melatonina|colageno|calcio|magnesio|vitamina\w*|suplemento\w*|capsula\w*|comprimido\w*|adocante\w*|stevia|sucralose|xilitol|eritritol|barra\s+proteic\w*|proteina\w*|whey|lanche\w*|chiclete\w*|trident|goma\s+de\s+mascar|pastilha\w*|po\s+para\s+refresco|refresco\s+em\s+po|tang|clight|mid|suco\s+em\s+po|acai|creme|acalentus)\b/i;

const REGEX_POLVILHO =
  /\b(biscoit\w*\s+(?:de\s+)?polvilho|polvilho\s+assado|rosquinha\w*\s+(?:de\s+)?polvilho|chipa\w*\s+(?:de\s+)?polvilho|biscoit\w*.*polvilho)\b/i;
const REGEX_SALGADINHO_1905 =
  /\b(salgadinh\w*|doritos|ruffles|cheetos|fandangos|baconzitos|bacon\b|stiksy|pingo\s+d|pingo\b|torcida|elma\s*chips|snack\w*|nacho\w*|tortilha\w*|batata\s+palha|pipoca\s+pronta|mandioca\s+frita)\b/i;
const REGEX_PAO_COMUM_1905 =
  /\b(pao|paes)\b.*\b(frances(?:es)?|de\s+sal|cacetinho|careca|comum|caseiro|de\s+agua|italiano|bisnaga|baguete)\b/i;

const REGEX_VOLUME_MAIOR_IGUAL_600 = /\b(600\s*ml|750\s*ml|1\s*l|1000\s*ml|1[.,]5\s*l|2\s*l)\b/i;

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function normalizarTextoSimples(s?: string | null): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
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

function dentroVigencia(data: string, inicio?: string | null, fim?: string | null): boolean {
  if (inicio && data < inicio) return false;
  if (fim && data > fim) return false;
  return true;
}

export function formatarCestCodigo(cestRaw?: string | null): string | undefined {
  const d = limparDigitos(cestRaw);
  if (d.length !== 7) return undefined;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 7)}`;
}

export function obterDescricaoCestOficial(cestRaw?: string | null): CestCatalogEntry | null {
  const fmt = formatarCestCodigo(cestRaw);
  if (!fmt) return null;
  return CEST_MAP[fmt] ?? null;
}

/**
 * Identifica saneantes, desinfetantes, cloros e domissanitários na posição 3808
 * que NÃO podem usufruir automaticamente do benefício de Defensivos Agrícolas (200038 / 60%)
 * nem do Convênio ICMS 100/1997 sem comprovação expressa de registro MAPA/uso agropecuário.
 */
export function ehSaneanteOuDomissanitario3808(
  ncmRaw: string,
  descricao?: string | null,
  opcoes?: {
    registroMapaConfirmado?: boolean;
    usoAgropecuarioConfirmado?: boolean;
  }
): boolean {
  const ncm = limparDigitos(ncmRaw);
  if (!ncm.startsWith('3808')) return false;

  const descNorm = normalizarTextoSimples(descricao);
  if (descNorm && REGEX_DOMISSANITARIO_3808.test(descNorm)) {
    return true;
  }

  if (ncm.startsWith('380894')) {
    return !(opcoes?.registroMapaConfirmado === true || opcoes?.usoAgropecuarioConfirmado === true);
  }

  return false;
}

/**
 * Wrapper seguro sobre `resolverAliquotaPrBitemporal` aplicando corretamente
 * a alíquota seletiva paranaense de bebidas quentes/destilados (`27% ICMS Base + 2% FECOP = 29% Total`)
 * inclusive quando aguardente/cachaça vem emitida em `2207.20.20`.
 */
export function resolverAliquotaPrSegura(
  ncmRaw: string,
  dataFatoGerador: string,
  opcoes?: { ehParteOuPeca?: boolean; descricao?: string | null }
): ResultadoAliquotaPr {
  const ncm = limparDigitos(ncmRaw);
  const data = normalizarData(dataFatoGerador);
  const descNorm = normalizarTextoSimples(opcoes?.descricao);

  const ehBebidaQuente2208 = ncm.startsWith('2208');
  const ehAguardente22072020 = ncm === '22072020';
  const ehOutro220720Bebida =
    ncm.startsWith('220720') &&
    ncm !== '22072010' &&
    (!descNorm || !REGEX_CARBURANTE_2207.test(descNorm));
  const eh2207PorDescricaoBebida =
    ncm.startsWith('2207') &&
    ncm !== '22071000' &&
    ncm !== '22072010' &&
    Boolean(descNorm && REGEX_BEBIDA_ALCOOLICA_2207.test(descNorm));

  if (ehBebidaQuente2208 || ehAguardente22072020 || ehOutro220720Bebida || eh2207PorDescricaoBebida) {
    return {
      aliquotaIcmsPct: 27,
      aliquotaBasePct: 27,
      aliquotaFecopPct: 2,
      fecopPct: 2,
      aliquotaTotalPct: 29,
      sujeitoFecop: true,
      ehCombustivelMonofasico: false,
      dispositivoLegal:
        'Art. 14, III e Art. 14-A da Lei Estadual nº 11.580/1996 c/c Anexo XII RICMS/PR (Bebidas alcoólicas destiladas/aguardentes: 27% ICMS Base + 2% FECOP = 29%)',
      tipoAliquota: 'seletiva',
      validacaoNormativa: 'validado',
    };
  }

  return resolverAliquotaPrBitemporal(ncm, data, Boolean(opcoes?.ehParteOuPeca));
}

function selecionarMelhorItemPorCestEDesc(
  candidatos: readonly ItemMvaTabela[],
  cest: string,
  descNorm: string
): ItemMvaTabela {
  if (cest.length === 7) {
    const porCest = candidatos.find((c) => limparDigitos(c.cest) === cest);
    if (porCest) return porCest;
  }
  if (descNorm) {
    const tokens = descNorm.split(/\s+/).filter((t) => t.length >= 4);
    let melhor = candidatos[0];
    let melhorScore = -1;
    for (const c of candidatos) {
      const alvo = normalizarTextoSimples(`${c.descricao || ''} ${c.segmento || ''}`);
      let sc = 0;
      for (const t of tokens) {
        if (alvo.includes(t)) sc++;
      }
      if (sc > melhorScore) {
        melhorScore = sc;
        melhor = c;
      }
    }
    return melhor;
  }
  return candidatos[0];
}

function itemEhEspecificoDemaisParaPrefixo(item: ItemMvaTabela, descNorm: string): boolean {
  const cest = limparDigitos(item.cest);
  if (cest === '2300200') {
    return !REGEX_SORVETE_MAQUINA.test(descNorm);
  }
  if (['0301300', '0301400', '0301500', '0301600'].includes(cest)) {
    return !(REGEX_ENERGETICO.test(descNorm) || REGEX_ISOTONICO.test(descNorm));
  }
  if (cest === '0301200') {
    return !REGEX_XAROPE_PRE_MIX.test(descNorm);
  }
  return false;
}

function resolverCompartilhadosSemCestIndevido(params: {
  ncm: string;
  cest: string;
  descNorm: string;
  ufAlvo: string;
  data: string;
}): ResultadoCestMvaSeguro | null {
  const { ncm, cest, descNorm, ufAlvo, data } = params;

  // 1. NCM 1211.90.90: Henna Cosméticos (20.001.00) vs Ervas/Chás Medicinais (17.097.00, nunca 20.001.00)
  if (ncm === '12119090') {
    const ehHenna = REGEX_HENNA.test(descNorm);
    const ehChaOuErva = REGEX_CHA_ERVA_1211.test(descNorm);
    const mvaHenna = data >= '2026-04-01' ? 46.78 : 42;

    if (ehHenna && !ehChaOuErva) {
      return {
        sujeitoSt: true,
        mvaOriginalPct: mvaHenna,
        encontradoNaTabela: true,
        segmento: 'Cosméticos, perfumaria, higiene pessoal e toucador',
        cestTabela: '2000100',
        cestFormatado: '20.001.00',
        motivo: 'NCM 1211.90.90 identificado como henna (CEST 20.001.00 — embalagens <= 200g).',
        ufAplicada: ufAlvo,
      };
    }

    if (ehChaOuErva) {
      return {
        sujeitoSt: false,
        mvaOriginalPct: 0,
        encontradoNaTabela: true,
        segmento: 'Chás, ervas e plantas medicinais (fora de Cosméticos 20.001.00)',
        cestTabela: '1709700',
        cestFormatado: '17.097.00',
        motivo:
          'NCM 1211.90.90 com descrição de erva/planta medicinal/chá pertence ao segmento de chás (17.097.00 quando aplicável), nunca ao CEST cosmético 20.001.00 (Henna).',
        ufAplicada: ufAlvo,
      };
    }

    if (cest === '2000100') {
      return {
        sujeitoSt: true,
        mvaOriginalPct: mvaHenna,
        encontradoNaTabela: true,
        segmento: 'Cosméticos, perfumaria, higiene pessoal e toucador',
        cestTabela: '2000100',
        cestFormatado: '20.001.00',
        ufAplicada: ufAlvo,
      };
    }

    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      cestAmbiguo: true,
      codigoAlerta: 'CEST_AMBIGUO_REQUER_CONFERENCIA',
      motivo:
        'NCM 1211.90.90 compartilhado (Henna Cosméticos 20.001.00 vs Ervas/Chás 17.097.00): confirmar descrição/embalagem antes de aplicar CEST/ST.',
      ufAplicada: ufAlvo,
    };
  }

  // 2. Posição 2106.90.*: Xarope pré-mix (03.012.00) e Energéticos/Isotônicos (03.013..03.016)
  //    vs Suplementos/Melatonina (2106.90.30), Gomas sem açúcar (2106.90.50), Adoçantes/Lanches/Pós (2106.90.90)
  if (ncm.startsWith('210690')) {
    const ehNaoBebida = REGEX_NAO_BEBIDA_2106.test(descNorm);
    const ehXaropePreMix = REGEX_XAROPE_PRE_MIX.test(descNorm);
    const ehEnerg = REGEX_ENERGETICO.test(descNorm);
    const ehIsot = REGEX_ISOTONICO.test(descNorm);
    const ehSorvete = REGEX_SORVETE_MAQUINA.test(descNorm);

    if (ncm === '21069010' && !ehNaoBebida && (ehXaropePreMix || cest === '0301200')) {
      return {
        sujeitoSt: true,
        mvaOriginalPct: 140,
        encontradoNaTabela: true,
        segmento: 'Água mineral, cerveja e refrigerante',
        cestTabela: '0301200',
        cestFormatado: '03.012.00',
        ufAplicada: ufAlvo,
      };
    }

    if ((ehEnerg || ehIsot) && !ehNaoBebida) {
      const grande = REGEX_VOLUME_MAIOR_IGUAL_600.test(descNorm);
      const cestBeb = ehEnerg ? (grande ? '0301400' : '0301300') : grande ? '0301600' : '0301500';
      return {
        sujeitoSt: true,
        mvaOriginalPct: 140,
        encontradoNaTabela: true,
        segmento: 'Água mineral, cerveja e refrigerante',
        cestTabela: cestBeb,
        cestFormatado: formatarCestCodigo(cestBeb),
        ufAplicada: ufAlvo,
      };
    }

    if (ehSorvete && !ehNaoBebida) {
      return {
        sujeitoSt: true,
        mvaOriginalPct: 328,
        encontradoNaTabela: true,
        segmento: 'Sorvetes e preparados para fabricação de sorvetes',
        cestTabela: '2300200',
        cestFormatado: '23.002.00',
        ufAplicada: ufAlvo,
      };
    }

    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      motivo: `NCM ${ncm} sem compatibilidade semântica com xarope pré-mix (03.012.00), energético/isotônico (03.013.00–03.016.00) ou sorvete (23.002.00): bloqueada colisão indevida.`,
      ufAplicada: ufAlvo,
    };
  }

  // 3. Pão de Forma (1905.90.10): nunca herda 17.031.00 (salgadinho)
  if (ncm === '19059010') {
    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      segmento: 'Produtos alimentícios (Pão de forma — Convênio ICMS 142/2018)',
      cestTabela: '1706000',
      cestFormatado: '17.060.00',
      motivo:
        'NCM 1905.90.10 (Pão de forma) corresponde ao CEST 17.060.00 (Conv. ICMS 142/2018), sem MVA-ST no Anexo IX PR vigente; bloqueada colisão com 17.031.00.',
      ufAplicada: ufAlvo,
    };
  }

  // 4. NCM 1905.90.90: Salgadinho (17.031.00) vs Biscoito de Polvilho (17.031.02) vs Pão Francês/Caseiro vs Ambíguo
  if (ncm === '19059090') {
    const ehPolvilho = REGEX_POLVILHO.test(descNorm);
    const ehSalgadinho = REGEX_SALGADINHO_1905.test(descNorm);
    const ehPaoComum = REGEX_PAO_COMUM_1905.test(descNorm);

    if (ehPolvilho || cest === '1703102') {
      return {
        sujeitoSt: true,
        mvaOriginalPct: 55.15,
        encontradoNaTabela: true,
        segmento: 'Produtos alimentícios',
        cestTabela: '1703102',
        cestFormatado: '17.031.02',
        motivo: 'NCM 1905.90.90 identificado como biscoito de polvilho (CEST 17.031.02, MVA 55,15%).',
        ufAplicada: ufAlvo,
      };
    }

    if (ehSalgadinho || cest === '1703100' || cest === '1703101') {
      const cestSalg = cest === '1703101' ? '1703101' : '1703100';
      return {
        sujeitoSt: true,
        mvaOriginalPct: 55.15,
        encontradoNaTabela: true,
        segmento: 'Produtos alimentícios',
        cestTabela: cestSalg,
        cestFormatado: formatarCestCodigo(cestSalg),
        motivo: `NCM 1905.90.90 identificado como salgadinho/snack (CEST ${formatarCestCodigo(cestSalg)}, MVA 55,15% — sujeito à ST no PR).`,
        ufAplicada: ufAlvo,
      };
    }

    if (ehPaoComum) {
      return {
        sujeitoSt: false,
        mvaOriginalPct: 0,
        encontradoNaTabela: false,
        motivo:
          'NCM 1905.90.90 (pão francês / pão caseiro): fora do CEST 17.031.00 de salgadinhos (enquadramento em 17.062.00 / cesta básica conforme requisitos).',
        ufAplicada: ufAlvo,
      };
    }

    if (cest === '1705600' || cest === '1706000' || cest === '1706200') {
      return {
        sujeitoSt: false,
        mvaOriginalPct: 0,
        encontradoNaTabela: false,
        cestTabela: cest,
        cestFormatado: formatarCestCodigo(cest),
        motivo: `CEST ${formatarCestCodigo(cest)} informado em 1905.90.90 sem previsão de ST no Anexo IX PR.`,
        ufAplicada: ufAlvo,
      };
    }

    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      ...(descNorm
        ? {
            cestAmbiguo: true as const,
            codigoAlerta: 'CEST_AMBIGUO_REQUER_CONFERENCIA' as const,
          }
        : {}),
      motivo:
        'NCM 1905.90.90 é residual (pão comum/caseiro vs salgadinhos 17.031.00 vs biscoito de polvilho 17.031.02): requer descrição inequívoca ou CEST específico antes de impor ST.',
      ufAplicada: ufAlvo,
    };
  }

  return null;
}

function resolverSpEstrito(params: {
  ncm: string;
  cest: string;
  descNorm: string;
  data: string;
}): ResultadoCestMvaSeguro {
  const { ncm, cest, descNorm, data } = params;

  const itensValidosSp = [...SP_HISTORICO_ITENS, ...SP_ITENS].filter((it) => {
    const itNcm = limparDigitos(it.ncm);
    return itNcm.length === 8 && itNcm !== '20260000';
  });

  const buscarCandidatoSp = (lista: readonly ItemSpTabela[]): ItemSpTabela | undefined => {
    let cand =
      lista.find((it) => limparDigitos(it.ncm) === ncm && (!cest || limparDigitos(it.cest) === cest)) ||
      lista.find((it) => limparDigitos(it.ncm) === ncm);

    if (!cand && cest.length === 7) {
      cand = lista.find((it) => limparDigitos(it.cest) === cest);
    }
    if (!cand && ncm.length >= 6) {
      const p6 = ncm.slice(0, 6);
      cand = lista.find((it) => {
        const itNcm = limparDigitos(it.ncm);
        return itNcm.endsWith('00') && !itNcm.endsWith('0000') && itNcm.slice(0, 6) === p6;
      });
    }
    if (!cand && ncm.length >= 4) {
      const p4 = ncm.slice(0, 4);
      cand = lista.find((it) => {
        const itNcm = limparDigitos(it.ncm);
        return itNcm.endsWith('0000') && itNcm.slice(0, 4) === p4;
      });
    }
    return cand;
  };

  const itensVigentesNaData = itensValidosSp.filter((it) =>
    dentroVigencia(data, it.vigenciaInicio, it.vigenciaFim)
  );
  const candidatoVigente = buscarCandidatoSp(itensVigentesNaData);
  const candidatoBruto = candidatoVigente || buscarCandidatoSp(itensValidosSp);
  const candCest = limparDigitos(candidatoBruto?.cest);
  const cestEfetivo = cest || candCest;
  const anexoEfetivo = candidatoBruto?.anexo;

  if (cest && CESTS_SP_REVOGADOS.has(cest)) {
    const rev = CESTS_SP_REVOGADOS.get(cest)!;
    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      excluidoDaSt: true,
      codigoRevogacaoSp: 'REVOGADO_SP_SRE_64_2025',
      decretoExclusao: rev.norma,
      orientacaoCreditoEstoque: spSreBitemporalData.creditoEstoqueNorma,
      cstRecomendadosPosRevogacao: ['00', '20', '40', '41', '51'],
      motivo: rev.norma,
      ufAplicada: 'SP',
    };
  }

  for (const onda of SP_ONDAS_REVOGACAO) {
    if (data < onda.dataRevogacao) continue;
    const cestExcluidoOnda = Boolean(cestEfetivo && onda.cestsExcluidos?.includes(cestEfetivo));
    if (cestExcluidoOnda) continue;

    const bateCestDireto = Boolean(cestEfetivo && onda.cests.includes(cestEfetivo));
    const bateIntervaloCest = Boolean(
      cestEfetivo &&
        onda.cestIntervalos?.some(([ini, fim]) => cestEfetivo >= ini && cestEfetivo <= fim)
    );
    const bateAnexo = Boolean(anexoEfetivo && onda.anexos.includes(anexoEfetivo));
    const bateNcm = Boolean(ncm && onda.prefixosNcm.some((p) => ncm.startsWith(p)));

    if (bateCestDireto || bateIntervaloCest || bateAnexo || bateNcm) {
      return {
        sujeitoSt: false,
        mvaOriginalPct: 0,
        encontradoNaTabela: false,
        excluidoDaSt: true,
        codigoRevogacaoSp: onda.codigo,
        decretoExclusao: `${onda.atoLegal} (${onda.codigo})`,
        orientacaoCreditoEstoque: spSreBitemporalData.creditoEstoqueNorma,
        cstRecomendadosPosRevogacao: ['00', '20', '40', '41', '51'],
        motivo: onda.motivo,
        ufAplicada: 'SP',
      };
    }
  }

  for (const mapa of MAPA_SEGMENTO_ANEXO_SP_REVOGADO) {
    const anexoRev = SP_ANEXOS_REVOGADOS.find(
      (a) => a.anexo === mapa.anexo && data >= a.dataRevogacao
    );
    if (!anexoRev) continue;
    const bateCest = Boolean(cestEfetivo && mapa.cestPrefixos?.some((p) => cestEfetivo.startsWith(p)));
    const bateNcm = Boolean(ncm && mapa.ncmPrefixos?.some((p) => ncm.startsWith(p)));
    if (bateCest || bateNcm) {
      return {
        sujeitoSt: false,
        mvaOriginalPct: 0,
        encontradoNaTabela: false,
        excluidoDaSt: true,
        decretoExclusao: anexoRev.motivo,
        orientacaoCreditoEstoque: spSreBitemporalData.creditoEstoqueNorma,
        cstRecomendadosPosRevogacao: ['00', '20', '40', '41', '51'],
        motivo: anexoRev.motivo,
        ufAplicada: 'SP',
      };
    }
  }

  const shared = resolverCompartilhadosSemCestIndevido({ ncm, cest, descNorm, ufAlvo: 'SP', data });
  if (shared && !shared.sujeitoSt && !shared.cestTabela) {
    return shared;
  }

  const candidato = candidatoVigente;
  if (!candidato) {
    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      excluidoDaSt: false,
      motivo: `NCM ${ncm || '-'} sem sujeição à ST nas regras estritas vigentes de SP em ${data}.`,
      ufAplicada: 'SP',
    };
  }

  const cestCandLimpo = limparDigitos(candidato.cest);
  if (CESTS_SP_REVOGADOS.has(cestCandLimpo)) {
    const rev = CESTS_SP_REVOGADOS.get(cestCandLimpo)!;
    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      excluidoDaSt: true,
      codigoRevogacaoSp: 'REVOGADO_SP_SRE_64_2025',
      decretoExclusao: rev.norma,
      orientacaoCreditoEstoque: spSreBitemporalData.creditoEstoqueNorma,
      cstRecomendadosPosRevogacao: ['00', '20', '40', '41', '51'],
      motivo: rev.norma,
      ufAplicada: 'SP',
    };
  }

  const anexoRev = SP_ANEXOS_REVOGADOS.find(
    (a) => a.anexo === candidato.anexo && data >= a.dataRevogacao
  );
  if (anexoRev) {
    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      excluidoDaSt: true,
      decretoExclusao: anexoRev.motivo,
      orientacaoCreditoEstoque: spSreBitemporalData.creditoEstoqueNorma,
      cstRecomendadosPosRevogacao: ['00', '20', '40', '41', '51'],
      motivo: anexoRev.motivo,
      ufAplicada: 'SP',
    };
  }

  const encerradoPorVigencia = Boolean(candidato.vigenciaFim && data > candidato.vigenciaFim);
  const descCand = candidato.descricao || '';
  const mencionaVigenciaFutura2027 =
    /\b(?:01\/02\/2027|01\/04\/2027|fevereiro\s+de\s+2027|abril\s+de\s+2027|2027)\b/i.test(descCand) &&
    data < '2027-02-01';
  const revogadoSemVigenciaFim =
    !candidato.vigenciaFim && !mencionaVigenciaFutura2027 && /\brevogad[oa]\b/i.test(descCand);
  if (encerradoPorVigencia || revogadoSemVigenciaFim) {
    const motivoRev = candidato.atoLegal || candidato.descricao || 'Item revogado em SP.';
    return {
      sujeitoSt: false,
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      excluidoDaSt: true,
      decretoExclusao: motivoRev,
      orientacaoCreditoEstoque: spSreBitemporalData.creditoEstoqueNorma,
      cstRecomendadosPosRevogacao: ['00', '20', '40', '41', '51'],
      motivo: motivoRev,
      ufAplicada: 'SP',
    };
  }

  return {
    sujeitoSt: true,
    mvaOriginalPct: Number(candidato.mvaOriginalPct ?? 0),
    encontradoNaTabela: true,
    excluidoDaSt: false,
    segmento: candidato.segmento,
    cestTabela: cestCandLimpo,
    cestFormatado: formatarCestCodigo(cestCandLimpo),
    motivo: `VIGENTE (ST) em SP em ${data}: ${candidato.atoLegal || candidato.segmento || 'Portaria CAT 68/2019'}`,
    ufAplicada: 'SP',
  };
}

function resolverScEstrito(params: {
  ncm: string;
  cest: string;
  destinatarioSimplesNacional: boolean;
}): ResultadoCestMvaSeguro {
  const { ncm, cest, destinatarioSimplesNacional } = params;

  let cand =
    SC_ITENS.find((it) => limparDigitos(it.ncm) === ncm && (!cest || limparDigitos(it.cest) === cest)) ||
    SC_ITENS.find((it) => limparDigitos(it.ncm) === ncm);

  if (!cand && cest.length === 7) {
    cand = SC_ITENS.find((it) => limparDigitos(it.cest) === cest);
  }
  if (!cand && ncm.length >= 6) {
    const p6 = ncm.slice(0, 6);
    cand = SC_ITENS.find((it) => {
      const itNcm = limparDigitos(it.ncm);
      return itNcm.endsWith('00') && !itNcm.endsWith('0000') && itNcm.slice(0, 6) === p6;
    });
  }
  if (!cand && ncm.length >= 4) {
    const p4 = ncm.slice(0, 4);
    cand = SC_ITENS.find((it) => {
      const itNcm = limparDigitos(it.ncm);
      return itNcm.endsWith('0000') && itNcm.slice(0, 4) === p4;
    });
  }

  const segRegra = (scRicmsRegrasData.segmentosAnexo1e3 || []).find((s) =>
    s.prefixosNcm.some((p) => ncm.startsWith(p))
  );

  if (cand && cand.sujeitoSt !== false) {
    const mvaOrig = Number(cand.mvaOriginalPct ?? 0);
    const segElegivel = segRegra ? segRegra.elegivelReducaoMvaSimples : true;
    const calcSc = calcularMvaEfetivaSc({
      mvaOriginalPct: mvaOrig,
      destinatarioSimplesNacional,
      segmentoElegivel: segElegivel,
    });
    const candCest = limparDigitos(cand.cest);
    return {
      sujeitoSt: true,
      mvaOriginalPct: calcSc.mvaOriginalPct,
      mvaEfetivaScPct: calcSc.mvaEfetivaPct,
      reducaoMvaSimplesScPct: calcSc.reducaoAplicadaPct,
      encontradoNaTabela: true,
      excluidoDaSt: false,
      segmento: cand.segmento || segRegra?.segmento,
      ...(candCest ? { cestTabela: candCest, cestFormatado: formatarCestCodigo(candCest) } : {}),
      motivo: destinatarioSimplesNacional && calcSc.reducaoAplicadaPct > 0
        ? `${cand.atoLegal || 'RICMS/SC-01 Anexo 3'} — ${calcSc.fundamentoLegal}`
        : cand.atoLegal || 'RICMS/SC-01 Anexo 3',
      ufAplicada: 'SC',
    };
  }

  const segRegraSt = segRegra as (typeof segRegra & {
    cestPadrao?: string;
    mvaOriginalPadraoPct?: number;
  }) | undefined;
  if (
    !cand &&
    segRegraSt?.sujeitoStPadrao &&
    typeof segRegraSt.mvaOriginalPadraoPct === 'number'
  ) {
    const calcSc = calcularMvaEfetivaSc({
      mvaOriginalPct: segRegraSt.mvaOriginalPadraoPct,
      destinatarioSimplesNacional,
      segmentoElegivel: segRegraSt.elegivelReducaoMvaSimples,
    });
    const segCest = limparDigitos(segRegraSt.cestPadrao);
    return {
      sujeitoSt: true,
      mvaOriginalPct: calcSc.mvaOriginalPct,
      mvaEfetivaScPct: calcSc.mvaEfetivaPct,
      reducaoMvaSimplesScPct: calcSc.reducaoAplicadaPct,
      encontradoNaTabela: true,
      excluidoDaSt: false,
      segmento: segRegraSt.segmento,
      ...(segCest ? { cestTabela: segCest, cestFormatado: formatarCestCodigo(segCest) } : {}),
      motivo: destinatarioSimplesNacional && calcSc.reducaoAplicadaPct > 0
        ? `${segRegraSt.dispositivo} — ${calcSc.fundamentoLegal}`
        : segRegraSt.dispositivo,
      ufAplicada: 'SC',
    };
  }

  return {
    sujeitoSt: false,
    mvaOriginalPct: 0,
    mvaEfetivaScPct: 0,
    reducaoMvaSimplesScPct: 0,
    encontradoNaTabela: false,
    excluidoDaSt: false,
    ...(segRegra ? { segmento: segRegra.segmento } : {}),
    motivo: segRegra
      ? segRegra.dispositivo
      : `NCM ${ncm || '-'} sem previsão vigente de ST no Anexo 3 do RICMS/SC-01.`,
    ufAplicada: 'SC',
  };
}

/**
 * Calcula a MVA Ajustada interestadual conforme Convênio ICMS 35/2011 e RSF 13/2012
 * com precisão exata em `DecimalHalfEven`.
 */
export function calcularMvaAjustadaInterestadual(
  params: EntradaMvaAjustadaInterestadual
): ResultadoMvaAjustadaInterestadual {
  const mvaBruta = Number.isFinite(params.mvaOriginalPct) ? Math.max(0, params.mvaOriginalPct) : 0;
  const mvaOrigDec = new DecimalHalfEven(mvaBruta).toDecimalPlaces(2);

  if (params.remetenteSimplesNacional === true) {
    return {
      mvaOriginalPct: mvaOrigDec.toNumber(),
      mvaAplicadaPct: mvaOrigDec.toNumber(),
      tipoMva: 'ORIGINAL_CONV_35_2011',
      fundamentoLegal:
        'Convênio ICMS nº 35/2011, Cláusula 1ª (remetente optante pelo Simples Nacional aplica MVA Original sem ajuste).',
    };
  }

  const inter = Number(params.aliqInterPct);
  const intra = Number(params.aliqIntraDestinoPct);
  if (!Number.isFinite(inter) || !Number.isFinite(intra) || inter >= intra || intra >= 100) {
    return {
      mvaOriginalPct: mvaOrigDec.toNumber(),
      mvaAplicadaPct: mvaOrigDec.toNumber(),
      tipoMva: 'ORIGINAL_SEM_AJUSTE',
      fundamentoLegal:
        'Alíquota interestadual igual ou superior à interna de destino: aplica MVA Original (sem ajuste negativo).',
    };
  }

  const umMaisMva = new DecimalHalfEven(1).plus(mvaOrigDec.dividedBy(100));
  const fatorInter = new DecimalHalfEven(1).minus(new DecimalHalfEven(inter).dividedBy(100));
  const fatorIntra = new DecimalHalfEven(1).minus(new DecimalHalfEven(intra).dividedBy(100));
  const ajustada = umMaisMva
    .times(fatorInter)
    .dividedBy(fatorIntra)
    .minus(1)
    .times(100)
    .toDecimalPlaces(2);

  return {
    mvaOriginalPct: mvaOrigDec.toNumber(),
    mvaAplicadaPct: ajustada.toNumber(),
    tipoMva: 'AJUSTADA',
    fundamentoLegal: `MVA Ajustada interestadual em DecimalHalfEven (ALQ inter ${inter}% → ALQ intra destino ${intra}%).`,
  };
}

/**
 * Aplica redução de 30% sobre a MVA original para destinatário Simples Nacional em Santa Catarina
 * (Anexo 3 do RICMS/SC-01) usando `DecimalHalfEven`.
 */
export function calcularMvaEfetivaSc(params: EntradaMvaEfetivaSc): ResultadoMvaEfetivaSc {
  const mvaBase = Number(params.mvaOriginal ?? params.mvaOriginalPct ?? 0);
  const mvaOrigDec = new DecimalHalfEven(
    Number.isFinite(mvaBase) ? Math.max(0, mvaBase) : 0
  ).toDecimalPlaces(2);

  if (params.destinatarioSimplesNacional === true && params.segmentoElegivel !== false) {
    const mvaEfetiva = mvaOrigDec.times('0.70').toDecimalPlaces(2);
    return {
      mvaOriginalPct: mvaOrigDec.toNumber(),
      mvaEfetivaPct: mvaEfetiva.toNumber(),
      reducaoAplicadaPct: 30,
      fundamentoLegal: scRicmsRegrasData.reducaoMvaSimplesNacional.fundamentoLegal,
    };
  }

  return {
    mvaOriginalPct: mvaOrigDec.toNumber(),
    mvaEfetivaPct: mvaOrigDec.toNumber(),
    reducaoAplicadaPct: 0,
    fundamentoLegal: 'RICMS/SC-01, Anexo 3 (MVA integral sem redução para destinatário Regime Normal).',
  };
}

/**
 * Resolve CEST / ST / MVA sem colisão gulosa por prefixo:
 * - Exatidão de 8 dígitos prevalece sobre prefixo;
 * - Wildcard de 6/4 dígitos exige NCM genérico terminado em `00`/`0000` (nunca herda CEST de outro subitem de 8 dígitos);
 * - NCMs compartilhados passam por desambiguação semântica pela descrição;
 * - Respeita exclusões e revogações por UF e data do fato gerador.
 */
export function resolverCestMvaSeguro(params: EntradaCestMvaSeguro): ResultadoCestMvaSeguro {
  const ncm = limparDigitos(params.ncm);
  const cest = limparDigitos(params.cest);
  const data = normalizarData(params.dataFatoGerador);
  const descNorm = normalizarTextoSimples(params.descricao);
  const ufAlvo = normalizarUf(params.uf || params.ufDestino || params.ufOrigem) || 'PR';

  // 1. Combustível monofásico ad rem (nunca ST por MVA)
  const aliqPr = resolverAliquotaPrSegura(ncm, data, { descricao: params.descricao });
  if (aliqPr.ehCombustivelMonofasico) {
    return {
      sujeitoSt: false,
      statusSt: 'MONOFASICO_AD_REM',
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      ehMonofasico: true,
      motivo: `NCM ${ncm} sujeita à tributação monofásica ad rem (${aliqPr.dispositivoLegal}); MVA/ST inaplicável.`,
      ufAplicada: ufAlvo,
    };
  }

  // 2. Se UF alvo for SP ou SC, aplica resolução bitemporal e regras estaduais específicas
  if (ufAlvo === 'SP') {
    return resolverSpEstrito({ ncm, cest, descNorm, data });
  }
  if (ufAlvo === 'SC') {
    return resolverScEstrito({
      ncm,
      cest,
      destinatarioSimplesNacional: Boolean(params.destinatarioSimplesNacional),
    });
  }

  // 3. Carrega tabela vigente bitemporal do PR (base 571/2019 + saneamento + 12.002.00 + Res. SEFA 1.245/2025)
  const vigentesTodos = obterItensMvaPrVigentes(data);
  const segXml = cest.length === 7 ? cest.slice(0, 2) : '';

  // Segmentos vigentes do Anexo IX que abrangem este NCM (exclui subposições expressamente excetuadas, ex.: 851660)
  const candidatosVigentesNcm =
    ncm.length >= 4 ? vigentesTodos.filter((it) => itemMvaCompativelComNcm(it, ncm)) : [];
  const segmentosVigentesNcm = new Set<string>(
    candidatosVigentesNcm.map((it) => limparDigitos(it.cest).slice(0, 2)).filter(Boolean)
  );

  // 3b. Exclusões bitemporais por binômio (NCM, segmentoXml) — Lógica Trivalente Kleene (V / F / U)
  for (const excl of PR_EXCLUSOES_BINOMIO) {
    if (!dentroVigencia(data, excl.vigenciaInicio, excl.vigenciaFim)) continue;

    const ehCestExcecao =
      cest.length === 7 && excl.excluirCests?.some((exc) => limparDigitos(exc) === cest);
    const ehNcmExcecao =
      ncm.length > 0 && excl.excluirNcms?.some((exc) => {
        const e = limparDigitos(exc);
        return e.length > 0 && (ncm === e || ncm.startsWith(e));
      });
    // Só aplica exceção por NCM quando não há CEST declarado ou quando o CEST coincide com excluirCests (ex.: 21.039.00)
    if (ehCestExcecao || (ehNcmExcecao && !segXml)) continue;

    const matchCestRegex = Boolean(
      cest.length === 7 && excl.cestsExcluidosRegex && obterRegexExclusao(excl.cestsExcluidosRegex).test(cest)
    );
    const matchCestEspecifico = Boolean(
      cest.length === 7 && excl.cestsExcluidosEspecificos?.some((c) => limparDigitos(c) === cest)
    );
    const matchSegExcluido = Boolean(segXml && excl.segmentosExcluidos.includes(segXml));
    const matchPrefixoNcm = Boolean(
      ncm.length >= 4 && excl.prefixosNcm.some((pref) => ncm.startsWith(limparDigitos(pref)))
    );

    // Ramo F: CEST do XML pertence diretamente a segmento/código excluído
    if (matchCestRegex || matchCestEspecifico || matchSegExcluido) {
      return {
        sujeitoSt: false,
        statusSt: 'EXCLUIDO_ST_PR',
        mvaOriginalPct: 0,
        encontradoNaTabela: false,
        excluidoDaSt: true,
        decretoExclusao: excl.norma,
        normaExclusao: excl.norma,
        vigenciaExclusao: excl.vigenciaInicio,
        segmentoExcluido: segXml || excl.segmentosExcluidos[0],
        motivo: excl.orientacao || `NCM ${ncm} (segmento ${segXml}) excluída da ST no PR (${excl.norma}).`,
        ufAplicada: ufAlvo,
      };
    }

    if (matchPrefixoNcm) {
      // Com segmento no XML que NÃO está na lista de excluídos:
      // se existe segmento vigente compatível (ex.: 8516.10.00 + CEST 12.002.00), NÃO exclui!
      if (segXml) {
        if (segmentosVigentesNcm.size === 0 || !segmentosVigentesNcm.has(segXml)) {
          // Ex.: NCM 8516.10.00 com segmento desconhecido/fora do Anexo IX
          if (segmentosVigentesNcm.size === 0) {
            return {
              sujeitoSt: false,
              statusSt: 'EXCLUIDO_ST_PR',
              mvaOriginalPct: 0,
              encontradoNaTabela: false,
              excluidoDaSt: true,
              decretoExclusao: excl.norma,
              normaExclusao: excl.norma,
              vigenciaExclusao: excl.vigenciaInicio,
              segmentoExcluido: excl.segmentosExcluidos[0],
              motivo: excl.orientacao || `NCM ${ncm} excluída da ST no PR (${excl.norma}), sem segmento vigente no Anexo IX.`,
              ufAplicada: ufAlvo,
            };
          }
          // Se o XML informou CEST de outro segmento que conflita com segmentos vigentes e excluídos
          continue;
        }
        continue;
      }

      // Sem <CEST> no XML: se NCM colide simultaneamente com segmento vigente (ex.: 12) e excluído (ex.: 21) -> Ramo U!
      if (segmentosVigentesNcm.size > 0) {
        const segmentosConflitantes = Array.from(
          new Set([...Array.from(segmentosVigentesNcm), ...excl.segmentosExcluidos])
        ).sort();
        const mvaRisco = Number(candidatosVigentesNcm[0]?.mvaOriginalPct ?? 0);
        return {
          sujeitoSt: false,
          statusSt: 'PENDENTE_CONFERENCIA_ANEXO_IX',
          mvaOriginalPct: 0,
          encontradoNaTabela: false,
          excluidoDaSt: false,
          cestAmbiguo: true,
          segmentosConflitantes,
          mvaRiscoEstimada: mvaRisco,
          codigoAlerta: 'PENDENTE_CONFERENCIA_ANEXO_IX',
          motivo: `NCM ${ncm} sem <CEST> colide simultaneamente entre segmento vigente (${Array.from(segmentosVigentesNcm).sort().join('/')}) e segmento excluído (${excl.segmentosExcluidos.join('/')} — ${excl.norma}). Confirmar binômio NCM × Descrição × Segmento antes de afastar ou recolher ICMS-ST.`,
          ufAplicada: ufAlvo,
        };
      }

      // Sem <CEST> e sem nenhum segmento vigente no Anexo IX -> Ramo F (excluído)
      return {
        sujeitoSt: false,
        statusSt: 'EXCLUIDO_ST_PR',
        mvaOriginalPct: 0,
        encontradoNaTabela: false,
        excluidoDaSt: true,
        decretoExclusao: excl.norma,
        normaExclusao: excl.norma,
        vigenciaExclusao: excl.vigenciaInicio,
        segmentoExcluido: excl.segmentosExcluidos[0],
        motivo: excl.orientacao || `NCM ${ncm} excluída da ST no PR (${excl.norma}).`,
        ufAplicada: ufAlvo,
      };
    }
  }

  // Fallback para exclusão legada (caso matriz-icms-pr contenha regra extra)
  const exclusaoPr = verificarExclusaoStPr(ncm, params.cest ?? undefined, data);
  if (exclusaoPr.excluidoDaSt) {
    return {
      sujeitoSt: false,
      statusSt: 'EXCLUIDO_ST_PR',
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      excluidoDaSt: true,
      decretoExclusao: exclusaoPr.decreto,
      normaExclusao: exclusaoPr.decreto,
      vigenciaExclusao: exclusaoPr.dataExclusao,
      segmentoExcluido: segXml || undefined,
      motivo: exclusaoPr.orientacao || `NCM ${ncm} excluída da ST no PR (${exclusaoPr.decreto}).`,
      ufAplicada: ufAlvo,
    };
  }

  // 3c. NCMs expressamente fora da ST de Materiais de Construção PR (ex.: 3506.10.90 / 3506.91.20)
  // Restrito a ausência de CEST ou Segmento 10 (nunca bloqueia CEST explícito de outro segmento, ex.: 01 Autopeças)
  if (
    (!segXml || segXml === '10') &&
    PR_FORA_ST_CONSTRUCAO &&
    (PR_FORA_ST_CONSTRUCAO.ncmsExatos?.includes(ncm) ||
      PR_FORA_ST_CONSTRUCAO.prefixosNcm?.some((p) => ncm.startsWith(limparDigitos(p))))
  ) {
    return {
      sujeitoSt: false,
      statusSt: 'FORA_ANEXO_IX_PR',
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      foraDaStConstrucaoPr: true,
      motivo:
        PR_FORA_ST_CONSTRUCAO.motivo ||
        `NCM ${ncm} fora da Substituição Tributária de Materiais de Construção no PR (${PR_FORA_ST_CONSTRUCAO.atoLegal || 'Anexo IX'}).`,
      ufAplicada: ufAlvo,
    };
  }

  // 4. Desambiguação semântica obrigatória em NCMs compartilhados
  const desambiguado = resolverCompartilhadosSemCestIndevido({ ncm, cest, descNorm, ufAlvo, data });
  if (desambiguado) {
    return {
      ...desambiguado,
      statusSt: desambiguado.sujeitoSt ? 'SUJEITO_ST' : 'FORA_ANEXO_IX_PR',
      ...(desambiguado.cestFormatado ? { cestOficial: desambiguado.cestFormatado } : {}),
    };
  }

  // 5. Match hierárquico estrito no Anexo IX PR vigente
  // V2: CEST válido do XML restringe a busca ao MESMO segmento (2 primeiros dígitos) — nunca troca 10.xxx por 20.xxx.
  const vigentes = segXml
    ? vigentesTodos.filter((it) => limparDigitos(it.cest).slice(0, 2) === segXml)
    : vigentesTodos;

  const montarRetornoSujeitoSt = (escolhido: ItemMvaTabela, porPrefixo = false): ResultadoCestMvaSeguro => {
    const cestTabLimpo = limparDigitos(escolhido.cest);
    const cestFmt = formatarCestCodigo(cestTabLimpo);
    const protocoloRevogado = resolverProtocoloRevogadoPr({
      cestLimpo: cestTabLimpo,
      ufOrigem: params.ufOrigem,
      ufDestino: params.ufDestino || ufAlvo,
      data,
      fallbackProtocolo: escolhido.protocoloRevogado,
    });
    return {
      sujeitoSt: true,
      statusSt: 'SUJEITO_ST',
      mvaOriginalPct: Number(escolhido.mvaOriginalPct),
      encontradoNaTabela: true,
      ...(porPrefixo ? { encontradoPorPrefixo: true } : {}),
      segmento: escolhido.segmento,
      cestTabela: cestTabLimpo,
      cestFormatado: cestFmt,
      cestOficial: cestFmt,
      mvaEstimadaPendenteConfirmacao: Boolean(escolhido.mvaEstimadaPendenteConfirmacao ?? false),
      ...(escolhido.fonteMva || escolhido.fonteOficial
        ? { fonteMva: escolhido.fonteMva || escolhido.fonteOficial }
        : {}),
      ...(protocoloRevogado ? { protocoloRevogado } : {}),
      ufAplicada: ufAlvo,
    };
  };

  const montarRetornoCestDivergente = (escolhido: ItemMvaTabela): ResultadoCestMvaSeguro => {
    const cestTabLimpo = limparDigitos(escolhido.cest);
    const cestTabFmt = formatarCestCodigo(cestTabLimpo) || cestTabLimpo;
    const cestXmlFmt = formatarCestCodigo(cest) || cest;
    const foraConstrucao = Boolean(
      PR_FORA_ST_CONSTRUCAO?.cestsForaStConstrucao?.includes(cest)
    );
    return {
      sujeitoSt: false,
      statusSt: 'FORA_ANEXO_IX_PR',
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      encontradoPorPrefixo: true,
      cestDivergente: true,
      cestTabela: cestTabLimpo,
      cestFormatado: cestTabFmt,
      cestTabelaDivergente: cestTabFmt,
      segmentoTabelaDivergente: escolhido.segmento,
      ...(foraConstrucao ? { foraDaStConstrucaoPr: true } : {}),
      codigoAlerta: 'CEST_XML_DIVERGENTE_ANEXO_IX_PR',
      motivo: `CEST_XML_DIVERGENTE_ANEXO_IX_PR: Item NCM ${ncm} com CEST XML ${cestXmlFmt} diverge do registro por prefixo no Anexo IX/PR (${cestTabFmt} — ${escolhido.segmento}). Não enquadrado automaticamente em ICMS-ST na entrada; conferir binômio NCM × Descrição no Anexo IX do RICMS/PR.`,
      ufAplicada: ufAlvo,
    };
  };

  // 5b. Guarda anti-colisão inter-segmentos quando <CEST> está ausente em NCM disputado (ex.: 3926.90.90: Seg. 10 vs Seg. 20)
  // Ativada sob modoEstritoBinomio=true (sempre ligado em difal-pr.ts) para manter retrocompatibilidade com consumidores legados.
  if (params.modoEstritoBinomio === true && !segXml && ncm.length === 8 && segmentosVigentesNcm.size > 1) {
    const ehChupetaBico20 =
      ncm === '39269090' && /\b(chupeta\w*|bico\w*|mamadeira\w*)\b/i.test(descNorm);
    const ehObraConstrucao10 =
      ncm === '39269090' && /\b(construc\w*|suporte|disco|polimento|porcelanato|rejunte|espacador|cunha|ralo|vedacao|tubo|conexao)\b/i.test(descNorm);
    if (!ehChupetaBico20 && !ehObraConstrucao10) {
      const segsOrdenados = Array.from(segmentosVigentesNcm).sort();
      const mvaRisco = Math.max(...candidatosVigentesNcm.map((c) => Number(c.mvaOriginalPct || 0)));
      return {
        sujeitoSt: false,
        statusSt: 'PENDENTE_CONFERENCIA_ANEXO_IX',
        mvaOriginalPct: 0,
        encontradoNaTabela: false,
        excluidoDaSt: false,
        cestAmbiguo: true,
        segmentosConflitantes: segsOrdenados,
        mvaRiscoEstimada: mvaRisco,
        codigoAlerta: 'PENDENTE_CONFERENCIA_ANEXO_IX',
        motivo: `NCM ${ncm} sem <CEST> colide simultaneamente entre múltiplos segmentos vigentes no Anexo IX PR (${segsOrdenados.join('/')}). Confirmar binômio NCM × Descrição × Segmento antes de impor ou afastar ICMS-ST.`,
        ufAplicada: ufAlvo,
      };
    }
    if (ehObraConstrucao10) {
      const itemSeg10 = candidatosVigentesNcm.find((it) => limparDigitos(it.cest).slice(0, 2) === '10');
      if (itemSeg10) {
        return montarRetornoSujeitoSt(itemSeg10, true);
      }
    }
  }

  // Nível 1: Exatidão de 8 dígitos
  if (ncm.length === 8) {
    const exatos8 = vigentes.filter((it) => limparDigitos(it.ncm) === ncm);
    if (exatos8.length > 0) {
      if (cest.length === 7 && !exatos8.some((it) => limparDigitos(it.cest) === cest)) {
        const cestValidoMesmoNcm = vigentes.some(
          (it) => limparDigitos(it.cest) === cest && itemMvaCompativelComNcm(it, ncm)
        );
        if (!cestValidoMesmoNcm) {
          return montarRetornoCestDivergente(exatos8[0]);
        }
      }
      const escolhido = selecionarMelhorItemPorCestEDesc(exatos8, cest, descNorm);
      return montarRetornoSujeitoSt(escolhido, false);
    }
  }

  // Nível 2: CEST de 7 dígitos exato, desde que compatível com o NCM (mesmo 8d ou wildcard compatível)
  if (cest.length === 7) {
    const porCest = vigentes.find((it) => {
      if (limparDigitos(it.cest) !== cest) return false;
      return itemMvaCompativelComNcm(it, ncm);
    });
    if (porCest) {
      return montarRetornoSujeitoSt(porCest, false);
    }
  }

  // Nível 3: Wildcard de 6 dígitos (SOMENTE entradas genéricas terminadas em '00', nunca outro 8d distinto!)
  if (ncm.length >= 6) {
    const p6 = ncm.slice(0, 6);
    const wild6 = vigentes.filter((it) => {
      const itNcm = limparDigitos(it.ncm);
      if (!(itNcm.endsWith('00') && !itNcm.endsWith('0000') && itNcm.slice(0, 6) === p6)) return false;
      if (Array.isArray(it.excluirNcmPrefixos) && it.excluirNcmPrefixos.some((exc) => ncm.startsWith(limparDigitos(exc)))) {
        return false;
      }
      return !itemEhEspecificoDemaisParaPrefixo(it, descNorm);
    });
    if (wild6.length > 0) {
      const escolhido = selecionarMelhorItemPorCestEDesc(wild6, cest, descNorm);
      if (cest.length === 7 && limparDigitos(escolhido.cest) !== cest) {
        return montarRetornoCestDivergente(escolhido);
      }
      return montarRetornoSujeitoSt(escolhido, true);
    }
  }

  // Nível 4: Wildcard de 4 dígitos (SOMENTE entradas genéricas terminadas em '0000', nunca colisão entre subitens 8d distintos!)
  if (ncm.length >= 4) {
    const p4 = ncm.slice(0, 4);
    const wild4 = vigentes.filter((it) => {
      const itNcm = limparDigitos(it.ncm);
      if (!(itNcm.endsWith('0000') && itNcm.slice(0, 4) === p4)) return false;
      if (Array.isArray(it.excluirNcmPrefixos) && it.excluirNcmPrefixos.some((exc) => ncm.startsWith(limparDigitos(exc)))) {
        return false;
      }
      return !itemEhEspecificoDemaisParaPrefixo(it, descNorm);
    });
    if (wild4.length > 0) {
      const escolhido = selecionarMelhorItemPorCestEDesc(wild4, cest, descNorm);
      if (cest.length === 7 && limparDigitos(escolhido.cest) !== cest) {
        return montarRetornoCestDivergente(escolhido);
      }
      return montarRetornoSujeitoSt(escolhido, true);
    }
  }

  if (segXml && ncm.length === 8 && vigentesTodos.some((it) => itemMvaCompativelComNcm(it, ncm))) {
    return {
      sujeitoSt: false,
      statusSt: 'FORA_ANEXO_IX_PR',
      mvaOriginalPct: 0,
      encontradoNaTabela: false,
      cestTabela: cest,
      cestFormatado: formatarCestCodigo(cest),
      motivo: `NCM ${ncm} consta no Anexo IX PR apenas em segmento CEST distinto do declarado no XML (${formatarCestCodigo(cest)}); CEST do XML preservado, sem substituição entre segmentos.`,
      ufAplicada: ufAlvo,
    };
  }

  return {
    sujeitoSt: false,
    statusSt: 'FORA_ANEXO_IX_PR',
    mvaOriginalPct: 0,
    encontradoNaTabela: false,
    motivo: `NCM ${ncm || '-'} sem previsão exata de MVA-ST no Anexo IX PR (colisão por prefixo de subitem distinto bloqueada).`,
    ufAplicada: ufAlvo,
  };
}

export interface ResultadoColisaoSegmentoCest {
  colisao: boolean;
  codigo?: 'CEST_SEGMENTO_INCOMPATIVEL_NCM';
  segmentoCest?: string;
  nomeSegmento?: string;
  motivo?: string;
}

const PREFIXOS_HIGIENE_PERFUMARIA_20 = [
  '3303',
  '3304',
  '3305',
  '3306',
  '3307',
  '3401',
  '3402',
  '4818',
  '8212',
  '8214',
  '9603',
  '9615',
  '9616',
  '9619',
  '3005',
  '3006',
  '4014',
  '4015',
];

const CAPITULOS_AUTOPECAS_ELETRICOS_PLASTICOS_28 = new Set(['39', '40', '73', '84', '85', '87', '90']);
const PREFIXOS_AUTOPECAS_ELETRICOS_08 = ['9025', '8708', '8512', '8536', '8539', '8545', '8409', '4010', '3917', '3926'];

/**
 * Detecta colisão explícita entre o segmento do CEST (2 primeiros dígitos, Convênio ICMS 142/2018)
 * e o NCM/natureza do item auditado, preservando CESTs legítimos de higiene/cosméticos (segmento 20)
 * em NCMs dos capítulos 33, 34, 48, 82, 96, etc.
 */
export function detectarColisaoSegmentoCest(params: {
  cest?: string | null;
  ncm?: string | null;
  descricao?: string | null;
}): ResultadoColisaoSegmentoCest {
  const cest7 = limparDigitos(params.cest);
  const ncm8 = limparDigitos(params.ncm);
  if (cest7.length !== 7 || ncm8.length < 4) {
    return { colisao: false };
  }

  const seg2 = cest7.slice(0, 2);
  const cap2 = ncm8.slice(0, 2);
  const descNorm = normalizarTextoSimples(params.descricao);

  // Segmento 28 — Venda de mercadorias pelo sistema porta a porta (ex.: 28.043.00 usado em autopeças)
  if (seg2 === '28' && (cest7 === '2804300' || CAPITULOS_AUTOPECAS_ELETRICOS_PLASTICOS_28.has(cap2))) {
    return {
      colisao: true,
      codigo: 'CEST_SEGMENTO_INCOMPATIVEL_NCM',
      segmentoCest: '28',
      nomeSegmento: 'Venda de mercadorias pelo sistema porta a porta (Anexo XXVI)',
      motivo: `CEST_SEGMENTO_INCOMPATIVEL_NCM: CEST ${cest7} (Segmento 28 — Porta a Porta) é incompatível com o NCM ${ncm8} ("${params.descricao || ''}").`,
    };
  }

  // Segmento 20 — Produtos de perfumaria e de higiene pessoal e cosméticos (Anexo XIX)
  if (seg2 === '20') {
    const ehNcmHigieneLegitimo =
      PREFIXOS_HIGIENE_PERFUMARIA_20.some((p) => ncm8.startsWith(p)) ||
      (ncm8 === '12119090' && REGEX_HENNA.test(descNorm));

    if (!ehNcmHigieneLegitimo && (ncm8.startsWith('3917') || CAPITULOS_AUTOPECAS_ELETRICOS_PLASTICOS_28.has(cap2) || cest7 === '2001900')) {
      return {
        colisao: true,
        codigo: 'CEST_SEGMENTO_INCOMPATIVEL_NCM',
        segmentoCest: '20',
        nomeSegmento: 'Produtos de perfumaria e de higiene pessoal e cosméticos (Anexo XIX)',
        motivo: `CEST_SEGMENTO_INCOMPATIVEL_NCM: CEST ${cest7} (Segmento 20 — Perfumaria/Higiene) é incompatível com o NCM ${ncm8} ("${params.descricao || ''}").`,
      };
    }
  }

  // Segmento 08 — Ferramentas (Anexo VIII) aplicado indevidamente em autopeças/sensores
  if (seg2 === '08' && PREFIXOS_AUTOPECAS_ELETRICOS_08.some((p) => ncm8.startsWith(p))) {
    return {
      colisao: true,
      codigo: 'CEST_SEGMENTO_INCOMPATIVEL_NCM',
      segmentoCest: '08',
      nomeSegmento: 'Ferramentas (Anexo VIII)',
      motivo: `CEST_SEGMENTO_INCOMPATIVEL_NCM: CEST ${cest7} (Segmento 08 — Ferramentas) é incompatível com o NCM ${ncm8} ("${params.descricao || ''}").`,
    };
  }

  // Segmento 03 — Cervejas, chopes, refrigerantes, águas e outras bebidas (Anexo IV Conv. ICMS 142/2018)
  if (seg2 === '03' && !['04', '19', '20', '21', '22'].includes(cap2)) {
    return {
      colisao: true,
      codigo: 'CEST_SEGMENTO_INCOMPATIVEL_NCM',
      segmentoCest: '03',
      nomeSegmento: 'Cervejas, chopes, refrigerantes, águas e outras bebidas (Anexo IV)',
      motivo: `CEST_SEGMENTO_INCOMPATIVEL_NCM: CEST ${cest7} (Segmento 03 — Bebidas) é incompatível com o NCM ${ncm8} ("${params.descricao || ''}").`,
    };
  }

  return { colisao: false };
}
