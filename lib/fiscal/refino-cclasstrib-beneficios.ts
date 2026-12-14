/**
 * Motor Puro de Refino de cClassTrib (LC 214/2025) & Catálogo Guiado de Benefícios Estaduais (cBenef).
 * 100% isomórfico (DEP-1): ZERO imports de node:fs, node:path ou node:crypto.
 * Preserva DEP-6 (sem atribuição silenciosa de 000001 e sem promoção de CONDICIONADA para AUTO)
 * e implementa trava anti-Rejeição 928/930 multi-UF (PR, SC, SP).
 */

import reformaOficialJson from '../../public/data/reforma.json';
import scRicmsRegrasData from '../../rules/sc-ricms-regras.json';
import spSreBitemporalData from '../../rules/sp-sre-bitemporal.json';
import {
  consultarMetadadosCbenefPr,
  resolverCbenefPr,
} from '../engine/tabelas-pr';
import { validarCbenefMultiUf } from '../engine/tabelas-uf';
import { ehSaneanteOuDomissanitario3808 } from './cest-mva-resolver';
import { enquadrarOperacaoTrivalente } from './enquadramento-trivalente';
import {
  modeloDfeCompativelComLista,
  normalizarModeloDfe,
  normalizarNbs,
} from './regras-cclasstrib-catalogo';
import {
  buscarClassTribPorNcmOficial,
  extrairReducaoOficialClassTrib,
  obterClassTribOficial,
  validarClassTribOficial,
  type ClassTribOficialEntry,
} from './reforma-tabela-oficial';
import type {
  CandidatoRegraAvaliado,
  NivelCoberturaRegra,
  PredicadoPendenteAvaliacao,
  RegraCClassTribV4,
  ResultadoEnquadramentoTrivalenteV4,
  StatusDecisaoTrivalente,
  TipoOperacaoObjeto,
  ValorAtributoFato,
} from '../types/enquadramento-trivalente';

// ============================================================================
// 1. CONTRATOS E MODULE AUGMENTATION DE-PARA V4
// ============================================================================

export type OrigemStatusSugestaoCClassTrib =
  | 'AUTO'
  | 'CONDICIONADA'
  | 'REVISAO'
  | 'REGULAR_EXPLICITA';

export interface OpcaoCClassTribRefinada {
  cClassTrib: string;
  cst: string;
  descricao: string;
  tipoTributacao: string;
  reducaoPct: number;
  statusV4: OrigemStatusSugestaoCClassTrib;
  regraId?: string;
  fundamentoLegal: string;
  motivo: string;
  predicadosPendentes: PredicadoPendenteAvaliacao[];
}

export interface ContextoOperacaoRefinoV4 {
  naturezaOperacao?: string;
  modeloDfe?: string;
  modalidadeSimples?: string;
  jurisdicao?: string;
  operacaoB2B?: boolean;
  registroMapaConfirmado?: boolean;
  usoAgropecuarioConfirmado?: boolean;
  atributos?: Record<string, ValorAtributoFato | unknown>;
}

export interface EntradaRefinoCClassTrib {
  ncm?: string;
  nbs?: string;
  cib?: string;
  tipoOperacaoObjeto?: TipoOperacaoObjeto;
  modeloDfe?: string;
  descricao?: string;
  regime?: string;
  anoApuracao?: number;
  dataFatoGerador?: string;
  contextoOperacao?: ContextoOperacaoRefinoV4;
  catalogoOficial?: { classificacoes: ClassTribOficialEntry[] } | ClassTribOficialEntry[] | null;
  busca?: string;
}

export interface ResultadoRefinoCClassTrib {
  ncm: string;
  nbs?: string;
  tipoOperacaoObjeto: TipoOperacaoObjeto;
  anoApuracao: number;
  dispensadoSimples2026: boolean;
  motivoDispensa?: string;
  vedacaoSimplesCodigo?: 'LC123_ART17_XV_IMOVEIS';
  alertaVedacaoSimples?: string;
  statusV4: StatusDecisaoTrivalente;
  nivelCobertura: NivelCoberturaRegra;
  sugestoesPrincipais: OpcaoCClassTribRefinada[];
  catalogoCompletoFiltrado: OpcaoCClassTribRefinada[];
  codigosExcluidosPorIncompatibilidade: string[];
  enquadramentoV4: ResultadoEnquadramentoTrivalenteV4;
}

export interface BeneficioFiscalAplicadoDePara {
  uf: string;
  codigo: string;
  titulo: string;
  cstSugerido: string;
  cstCompativeis: string[];
  aliquotaEfetivaPct: number | null;
  reducaoBcPct?: number;
  operacaoIndicada: 'B2C' | 'B2B' | 'AMBAS';
  fundamentoLegal: string;
  instrucaoEfd?: string;
  origemCatalogo: 'CURADO_UF' | 'TABELA_5_2_PR' | 'TABELA_5_2A_SC';
  permiteEmCst00CreditoPresumido?: boolean;
}

export interface ValidacaoCompatibilidadeCBenefResultado {
  valido: boolean;
  bloqueadoRejeicao928_930: boolean;
  exigeCBenef: boolean;
  codigoRegra?: 'REJEICAO_928' | 'REJEICAO_930' | 'SIMPLES_CSOSN_SEM_CBENEF';
  regraSefazUf?: string;
  cstAtual: string;
  cBenef: string;
  cstSugerido?: string;
  aliquotaEfetivaPct?: number | null;
  fundamentoLegal?: string;
  instrucaoEfd?: string;
  mensagem: string;
  beneficio?: BeneficioFiscalAplicadoDePara | null;
}

export interface EnquadramentoV4DeParaResumo {
  status: StatusDecisaoTrivalente;
  cstRecomendado: string | null;
  cClassTribRecomendado: string | null;
  reducaoPct: number;
  nivelCobertura: NivelCoberturaRegra;
  dispensadoSimples2026: boolean;
  motivoDispensa?: string;
  motivoFinal: string;
  candidatosElegiveis: CandidatoRegraAvaliado[];
  candidatosPossiveis: CandidatoRegraAvaliado[];
  predicadosPendentes: PredicadoPendenteAvaliacao[];
  sugestoesPrincipais: OpcaoCClassTribRefinada[];
}

declare module '../types/de-para-fiscal' {
  interface ItemDeParaFiscal {
    enquadramentoV4?: EnquadramentoV4DeParaResumo;
    beneficioFiscalAplicado?: BeneficioFiscalAplicadoDePara;
  }
}

// ============================================================================
// 2. CONSTANTES, REGRAS EXTRAS ANEXO VII/I & HELPER DE VIGÊNCIA 2026+
// ============================================================================

const REGRAS_EXTRAS_ANEXOS_V4: RegraCClassTribV4[] = [
  {
    id: 'ALIM-200034-ANEXO7-AMIDO-MILHO',
    categoria: 'BENEFICIO_PRODUTO',
    prioridadeAvaliacao: 121,
    cst: '200',
    cClassTrib: '200034',
    titulo: 'Amidos destinados ao consumo humano — Redução de 60% (Anexo VII)',
    reducaoPct: 60,
    anexoLc214: 'Anexo VII',
    fundamentoLegal: 'LC 214/2025, art. 135 e Anexo VII (amidos e féculas para alimentação humana)',
    modelosDfePermitidos: ['Duimp', 'NF-e', 'NFC-e'],
    prefixosNcm: ['11081200', '11081100', '11081300', '11081900'],
    estadoPublicacao: 'PUBLICADA',
    vigencia: {
      validFrom: '2026-10-01',
      validTo: null,
      systemFrom: '2026-12-08',
      systemTo: null,
    },
    condicoes: {
      tipo: 'AND',
      filhos: [
        {
          tipo: 'PREDICADO',
          id: 'P_ANEXO7_AMIDO_DEST_HUMANA',
          escopo: 'PRODUTO',
          atributo: 'destinadoAlimentacaoHumana',
          operador: 'EQ',
          valor: true,
          evidenciaMinima: 'DOCUMENTAL',
          perguntaSugerida:
            'O amido (ex.: amido de milho 1108.12.00) destina-se à alimentação humana (não industrial/têxtil/cola)?',
          opcoesPermitidas: [
            { codigo: 'SIM', rotulo: 'Sim, consumo/uso alimentar humano', valor: true },
            { codigo: 'NAO', rotulo: 'Não (uso industrial não alimentar)', valor: false },
          ],
        },
      ],
    },
  },
];

const CSTS_BLOQUEADOS_CBENEF = new Set(['00', '10', '60', '61']);
const CSTS_EXIGEM_CBENEF = new Set(['20', '30', '40', '41', '50', '51', '70']);
const UFS_OBRIGATORIAS_CBENEF = new Set(['PR', 'SC', 'SP']);
const CSOSNS_VALIDOS = new Set(['101', '102', '103', '201', '202', '203', '300', '400', '500', '900']);
const NATUREZAS_VENDA_MERCANTIL_REGULAR = new Set([
  '',
  'VENDA',
  'REVENDA',
  'INTERNA',
  'INTERESTADUAL',
  'COMERCIALIZACAO',
  'CONSUMIDOR_FINAL',
  'INDUSTRIALIZACAO',
]);
const TERMOS_EXCLUDENTES_ANEXO_I = /\b(racao|pet|animal|semente|industrial|cosmetic|limpeza|piscina)\b/i;
const REGEX_PET_DOMESTICO_2309 =
  /\b(pet|caes|cao|cachorro|cachorros|gato|gatos|felino|felinos|canino|caninos|petisco|petiscos|bifinho|bifinhos)\b/i;
const REGEX_FRALDA_9619 = /\b(fralda|fraldas|cueiro|cueiros|geriatric[ao]s?|infantil)\b/i;
const REGEX_ABSORVENTE_9619 = /\b(absorvente|absorventes|tampao|tampoes|menstru\w*|coletor)\b/i;
const REGEX_ESTETICA_COSMETICA =
  /\b(estetic[ao]\s+(?:puramente\s+)?cosmetic[ao]|estetica\s+corporal|harmonizacao\s+facial|botox\s+estetico|depilacao\s+a\s+laser|design\s+de\s+sobrancelha|manicure|pedicure|bronzeamento|limpeza\s+de\s+pele|spa\s+estetico|massagem\s+relaxante)\b/i;
const REGEX_ESTETICA_REPARADORA =
  /\b(reparadora|reconstruc\w*|pos[\s-]operatori[ao]|oncologic[ao]|queimadura)\b/i;
const REGEX_VETERINARIO_OU_PETSHOP =
  /\b(veterinari[ao]s?|pet\s*shop|banho\s+e\s+tosa|tosa\s+higienica|clinica\s+veterinaria|hotel\s+pet|canino|felino|animais\s+domesticos)\b/i;
const REGEX_PETSHOP_PURO = /\b(pet\s*shop|banho\s+e\s+tosa|hotel\s+pet|estetica\s+animal)\b/i;
const REGEX_CURSO_LIVRE_PALESTRA =
  /\b(curso\s+livre|cursos\s+livres|coaching|mentoria|palestra\s+corporativa|palestra\s+motivacional|workshop\s+livre|treinamento\s+corporativo\s+livre|treinamento\s+livre|infoproduto)\b/i;
const REGEX_REGULACAO_MEC = /\b(mec|credenciad[ao]\s+mec|ensino\s+(?:basico|fundamental|medio|superior|tecnico)|graduacao|pos[\s-]graduacao|educacao\s+infantil)\b/i;
const REGEX_CONSULTORIA_INTERM_SEM_CONSELHO =
  /\b(consultoria\s+empresarial|consultoria\s+estrategica|consultoria\s+comercial|consultoria\s+de\s+vendas|intermediacao\s+comum|intermediacao\s+comercial|representacao\s+comercial|agenciamento\s+comercial|marketing\s+digital)\b/i;
const REGEX_CONSELHO_PROFISSIONAL = /\b(crc|oab|crea|cau|crmv|crp|crf|corecon|cra|crbio)\b/i;
const REGEX_HOSPEDAGEM_CURTA =
  /\b(hospedagem|hotel|hotelaria|pousada|motel|hostel|resort|diaria\s+hoteleira|curta\s+duracao|alojamento\s+turistico)\b/i;

const CATALOGO_BENEFICIOS_UF: Record<'PR' | 'SC' | 'SP', BeneficioFiscalAplicadoDePara[]> = {
  PR: [
    {
      uf: 'PR',
      codigo: 'PR810021',
      titulo: 'Isenção Cesta Básica B2C (Consumidor Final — Anexo V item 21 RICMS/PR)',
      cstSugerido: '40',
      cstCompativeis: ['40'],
      aliquotaEfetivaPct: 0,
      operacaoIndicada: 'B2C',
      fundamentoLegal: 'Anexo V, item 21 do RICMS/PR (Decreto nº 7.871/2017) c/c art. 1º Lei nº 14.978/2005.',
      origemCatalogo: 'CURADO_UF',
    },
    {
      uf: 'PR',
      codigo: 'PR820009',
      titulo: 'Redução de Base de Cálculo Cesta Básica B2B — Carga 7% (Anexo VI item 9)',
      cstSugerido: '20',
      cstCompativeis: ['20', '70'],
      aliquotaEfetivaPct: 7,
      reducaoBcPct: 64.1026,
      operacaoIndicada: 'B2B',
      fundamentoLegal: 'Anexo VI, item 9 do RICMS/PR (Decreto nº 7.871/2017) — carga efetiva 7%.',
      origemCatalogo: 'CURADO_UF',
    },
    {
      uf: 'PR',
      codigo: 'PR820022',
      titulo: 'Redução de Base de Cálculo Máquinas Industriais Convênio ICMS 52/91 (Anexo VI item 22)',
      cstSugerido: '20',
      cstCompativeis: ['20', '70'],
      aliquotaEfetivaPct: 8.8,
      reducaoBcPct: 54.8718,
      operacaoIndicada: 'AMBAS',
      fundamentoLegal: 'Anexo VI, item 22 do RICMS/PR (Decreto nº 7.871/2017) c/c Convênio ICMS 52/1991 — carga efetiva 8,80%.',
      origemCatalogo: 'CURADO_UF',
    },
    {
      uf: 'PR',
      codigo: 'PR810128',
      titulo: 'Isenção Hortifrutícolas em Estado Natural (Anexo V item 128 RICMS/PR)',
      cstSugerido: '40',
      cstCompativeis: ['40'],
      aliquotaEfetivaPct: 0,
      operacaoIndicada: 'AMBAS',
      fundamentoLegal: 'Anexo V, item 128 do RICMS/PR (Decreto nº 7.871/2017 — hortifrutigranjeiros in natura).',
      origemCatalogo: 'CURADO_UF',
    },
    {
      uf: 'PR',
      codigo: 'PR830001',
      titulo: 'Diferimento Parcial B2B — Carga Efetiva 12% (Art. 28, I, Anexo VIII)',
      cstSugerido: '51',
      cstCompativeis: ['51'],
      aliquotaEfetivaPct: 12,
      operacaoIndicada: 'B2B',
      fundamentoLegal: 'Art. 28, I, "a" do Anexo VIII do RICMS/PR (Decreto nº 7.871/2017 e Dec. 5.143/2024).',
      origemCatalogo: 'CURADO_UF',
    },
    {
      uf: 'PR',
      codigo: 'PR800022',
      titulo: 'Transferência mesmo titular / Sem destaque do ICMS (LC 204/2023 · Art. 395 § 2º)',
      cstSugerido: '41',
      cstCompativeis: ['41'],
      aliquotaEfetivaPct: 0,
      operacaoIndicada: 'AMBAS',
      fundamentoLegal: 'LC nº 204/2023 c/c Art. 395, § 2º do RICMS/PR (Decreto nº 7.871/2017).',
      origemCatalogo: 'CURADO_UF',
    },
  ],
  SC: (scRicmsRegrasData.tabela52aCbenefSc || []).map((item) => ({
    uf: 'SC',
    codigo: item.codigo,
    titulo: item.titulo,
    cstSugerido: item.cstSugerido,
    cstCompativeis: item.cstCompativeis,
    aliquotaEfetivaPct: item.aliquotaEfetivaPct ?? null,
    ...(typeof item.reducaoBcPct === 'number' ? { reducaoBcPct: item.reducaoBcPct } : {}),
    operacaoIndicada: (item.operacaoIndicada as 'B2C' | 'B2B' | 'AMBAS') || 'AMBAS',
    fundamentoLegal: item.fundamentoLegal,
    origemCatalogo: 'TABELA_5_2A_SC' as const,
    ...(item.permiteEmCst00CreditoPresumido ? { permiteEmCst00CreditoPresumido: true } : {}),
  })),
  SP: [
    {
      uf: 'SP',
      codigo: 'SP010360',
      titulo: 'Isenção Hortifruti In Natura (RICMS/SP Anexo I Art. 36)',
      cstSugerido: '40',
      cstCompativeis: ['40'],
      aliquotaEfetivaPct: 0,
      operacaoIndicada: 'AMBAS',
      fundamentoLegal: 'RICMS/SP (Decreto nº 45.490/2000), Anexo I, Art. 36 (hortifrutigranjeiros).',
      origemCatalogo: 'CURADO_UF',
    },
    {
      uf: 'SP',
      codigo: 'SP020030',
      titulo: 'Redução de Base de Cálculo Cesta Básica — Carga 7% (RICMS/SP Anexo II Art. 3º)',
      cstSugerido: '20',
      cstCompativeis: ['20'],
      aliquotaEfetivaPct: 7,
      reducaoBcPct: 61.11,
      operacaoIndicada: 'AMBAS',
      fundamentoLegal: 'RICMS/SP (Decreto nº 45.490/2000), Anexo II, Art. 3º (cesta básica).',
      origemCatalogo: 'CURADO_UF',
    },
    {
      uf: 'SP',
      codigo: 'SP058825',
      titulo: 'Diferimento — Resíduos, Sucatas e Materiais Recicláveis (RICMS/SP Art. 392)',
      cstSugerido: '51',
      cstCompativeis: ['51'],
      aliquotaEfetivaPct: 0,
      operacaoIndicada: 'B2B',
      fundamentoLegal: 'RICMS/SP (Decreto nº 45.490/2000), Art. 392 (diferimento interno de resíduos/sucatas).',
      origemCatalogo: 'CURADO_UF',
    },
    {
      uf: 'SP',
      codigo: 'SP070140',
      titulo: 'Não Incidência — Saída de Ativo Imobilizado (RICMS/SP Art. 7º XIV)',
      cstSugerido: '41',
      cstCompativeis: ['41'],
      aliquotaEfetivaPct: 0,
      operacaoIndicada: 'AMBAS',
      fundamentoLegal: 'RICMS/SP (Decreto nº 45.490/2000), Art. 7º, inciso XIV (ativo imobilizado).',
      origemCatalogo: 'CURADO_UF',
    },
  ],
};

const CODIGOS_PR_TABELA_AUXILIAR = [
  'PR820011',
  'PR820001',
  'PR810128',
  'PR830002',
  'PR800001',
];

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function normalizarTexto(val?: string | null): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normalizarUf(uf?: string | null): string {
  return String(uf ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 2);
}

function normalizarRegimeChave(regime?: string | null): string {
  return normalizarTexto(regime).replace(/[\s-]+/g, '_');
}

function ehRegimeSimplesOuMei(regime?: string | null): boolean {
  const r = normalizarRegimeChave(regime);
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

function ehSimplesTradicionalSemHibrido(regime?: string | null, modalidadeSimples?: string | null): boolean {
  const r = normalizarRegimeChave(regime);
  const mod = normalizarRegimeChave(modalidadeSimples);
  if (r === 'simples_hibrido' || r === 'sn_hibrido' || mod === 'hibrido' || mod === 'simples_hibrido') {
    return false;
  }
  return r === 'simples' || r === 'sn' || r === 'simples_nacional' || r === 'mei' || r === 'sn_sublimite';
}

export function normalizarDataVigenciaV4(anoApuracao: number, dataFatoGerador?: string | null): string {
  const s = String(dataFatoGerador ?? '').trim();
  const dataLimpa = /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
  if (anoApuracao >= 2026) {
    if (!dataLimpa || dataLimpa < '2026-10-01') {
      return '2026-10-01';
    }
    return dataLimpa;
  }
  return dataLimpa || `${Math.trunc(anoApuracao)}-06-01`;
}

function inferirAtributosCestaAnexoITaxativa(
  ncm8: string,
  descricao?: string | null,
  atributosFornecidos?: Record<string, ValorAtributoFato | unknown>
): Record<string, ValorAtributoFato | unknown> {
  const base: Record<string, ValorAtributoFato | unknown> = { ...(atributosFornecidos || {}) };
  if (
    Object.prototype.hasOwnProperty.call(base, 'destinadoAlimentacaoHumana') ||
    Object.prototype.hasOwnProperty.call(base, 'enquadradoEspecieTaxativaAnexoI')
  ) {
    return base;
  }

  const descNorm = normalizarTexto(descricao);
  if (descNorm && TERMOS_EXCLUDENTES_ANEXO_I.test(descNorm)) {
    return base;
  }

  const taxativoArroz = ncm8.startsWith('1006') && (!descNorm || descNorm.includes('arroz'));
  const taxativoAcucar = ncm8.startsWith('1701') && (!descNorm || descNorm.includes('acucar'));
  const taxativoAveia = ncm8 === '11041200' && (!descNorm || descNorm.includes('aveia'));
  const taxativoFeijao = ncm8.startsWith('0713') && descNorm.includes('feijao');
  const taxativoCafe = ncm8.startsWith('0901') && descNorm.includes('cafe');

  if (taxativoArroz || taxativoAcucar || taxativoAveia || taxativoFeijao || taxativoCafe) {
    base.destinadoAlimentacaoHumana = { valor: true, proveniencia: 'COMPROVADO' };
    base.enquadradoEspecieTaxativaAnexoI = { valor: true, proveniencia: 'COMPROVADO' };
  }

  return base;
}

export function ehRacaoPetDomestica2309(
  ncmRaw: string | null | undefined,
  descricao?: string | null,
  opcoes?: { usoAgropecuarioConfirmado?: boolean }
): boolean {
  const ncm = limparDigitos(ncmRaw);
  if (ncm.startsWith('230910')) return true;
  if (!ncm.startsWith('2309')) return false;
  if (opcoes?.usoAgropecuarioConfirmado === true) return false;
  return REGEX_PET_DOMESTICO_2309.test(normalizarTexto(descricao));
}

export function ehPerfumariaOuCosmeticoForaAnexoViii(ncmRaw: string | null | undefined): boolean {
  const ncm = limparDigitos(ncmRaw);
  return ncm.startsWith('3303') || ncm.startsWith('3304') || ncm.startsWith('3305');
}

export function ehFraldaForaSaudeMenstrual9619(
  ncmRaw: string | null | undefined,
  descricao?: string | null
): boolean {
  const ncm = limparDigitos(ncmRaw);
  if (!ncm.startsWith('9619')) return false;
  const desc = normalizarTexto(descricao);
  if (!desc) return false;
  return REGEX_FRALDA_9619.test(desc) && !REGEX_ABSORVENTE_9619.test(desc);
}

export function ehEsteticaPuramenteCosmeticaForaAnexoIii(
  nbsRaw?: string | null,
  descricao?: string | null
): boolean {
  const desc = normalizarTexto(descricao);
  if (!desc) return false;
  if (REGEX_ESTETICA_REPARADORA.test(desc)) return false;
  return REGEX_ESTETICA_COSMETICA.test(desc);
}

export function ehVeterinarioOuPetShopForaSaudeHumana(
  nbsRaw?: string | null,
  descricao?: string | null
): boolean {
  const nbs = normalizarNbs(nbsRaw);
  if (nbs.startsWith('11409')) return true;
  const desc = normalizarTexto(descricao);
  if (!desc) return false;
  return REGEX_VETERINARIO_OU_PETSHOP.test(desc);
}

export function ehCursoLivreOuPalestraForaAnexoIi(
  nbsRaw?: string | null,
  descricao?: string | null
): boolean {
  const desc = normalizarTexto(descricao);
  if (!desc) return false;
  if (REGEX_REGULACAO_MEC.test(desc) && !/\b(palestra|coaching|curso\s+livre)\b/i.test(desc)) {
    return false;
  }
  return REGEX_CURSO_LIVRE_PALESTRA.test(desc);
}

export function ehConsultoriaOuIntermediacaoSemConselho30(
  nbsRaw?: string | null,
  descricao?: string | null
): boolean {
  const nbs = normalizarNbs(nbsRaw);
  if (nbs.startsWith('11303') || nbs.startsWith('11406')) return true;
  const desc = normalizarTexto(descricao);
  if (!desc) return false;
  if (REGEX_CONSELHO_PROFISSIONAL.test(desc)) return false;
  return REGEX_CONSULTORIA_INTERM_SEM_CONSELHO.test(desc);
}

export function ehHospedagemCurtaDuracaoForaLocacao(
  nbsRaw?: string | null,
  descricao?: string | null
): boolean {
  const nbs = normalizarNbs(nbsRaw);
  if (nbs.startsWith('10301')) return true;
  const desc = normalizarTexto(descricao);
  if (!desc) return false;
  return REGEX_HOSPEDAGEM_CURTA.test(desc);
}

function formatarEntryCatalogo(
  entry: ClassTribOficialEntry,
  statusV4: OrigemStatusSugestaoCClassTrib = 'REGULAR_EXPLICITA',
  motivo?: string
): OpcaoCClassTribRefinada {
  const codigo = String(entry.c || '').padStart(6, '0');
  const cst = String(entry.cst || '').padStart(3, '0');
  const tt = String(entry.tt || '').trim();
  const desc = String(entry.d || '').trim();
  return {
    cClassTrib: codigo,
    cst,
    descricao: tt && desc ? `${tt} — ${desc}` : desc || tt || `cClassTrib ${codigo}`,
    tipoTributacao: tt,
    reducaoPct: extrairReducaoOficialClassTrib(entry),
    statusV4,
    fundamentoLegal: 'LC nº 214/2025 — Tabela Oficial RFB/CGIBS.',
    motivo: motivo || `Alternativa oficial da tabela RFB (CST ${cst} · ${codigo}).`,
    predicadosPendentes: [],
  };
}

// ============================================================================
// 3. MOTOR DE REFINO DE cClassTrib (ABRE 1..6 SUGESTÕES + BUSCA + CATÁLOGO)
// ============================================================================

export function refinarOpcoesCClassTrib(params: EntradaRefinoCClassTrib): ResultadoRefinoCClassTrib {
  const ncm = limparDigitos(params.ncm);
  const nbs = normalizarNbs(params.nbs);
  const ctxOp = params.contextoOperacao || {};
  const modeloDfe = normalizarModeloDfe(params.modeloDfe || ctxOp.modeloDfe || (nbs ? 'NFS-e' : 'NF-e'));
  const tipoOperacaoObjeto: TipoOperacaoObjeto =
    params.tipoOperacaoObjeto ||
    (nbs.startsWith('11101') || nbs.startsWith('11102') || params.cib
      ? 'IMOVEL'
      : nbs.length > 0 || modeloDfe === 'NFS-e'
        ? 'SERVICO'
        : 'MERCADORIA');
  const anoApuracao =
    typeof params.anoApuracao === 'number' && Number.isFinite(params.anoApuracao)
      ? Math.trunc(params.anoApuracao)
      : 2026;
  const natBruta = String(ctxOp.naturezaOperacao || 'VENDA').trim().toUpperCase();
  const naturezaOp =
    natBruta === 'TRANSFERENCIA' || natBruta === 'TRANSFERENCIA_FILIAIS'
      ? 'TRANSFERENCIA_MESMO_TITULAR'
      : natBruta;
  const dispensadoSimples2026 =
    anoApuracao === 2026 && ehSimplesTradicionalSemHibrido(params.regime, ctxOp.modalidadeSimples);
  const motivoDispensa = dispensadoSimples2026
    ? 'Apuração unificada no DAS (LC nº 123/2006): Simples Nacional sem opção híbrida está dispensado de destaque próprio de IBS/CBS em 2026 (Ato Conjunto RFB/CGIBS nº 01/2025).'
    : undefined;

  const dataConsultaV4 = normalizarDataVigenciaV4(anoApuracao, params.dataFatoGerador);
  const atributosV4 =
    tipoOperacaoObjeto === 'MERCADORIA'
      ? inferirAtributosCestaAnexoITaxativa(ncm, params.descricao, ctxOp.atributos)
      : { ...(ctxOp.atributos || {}) };
  if (
    naturezaOp === 'TRANSFERENCIA_MESMO_TITULAR' &&
    !Object.prototype.hasOwnProperty.call(atributosV4, 'naturezaOperacao')
  ) {
    atributosV4.naturezaOperacao = {
      valor: 'TRANSFERENCIA_MESMO_TITULAR',
      proveniencia: 'COMPROVADO',
    };
  }

  const ehSaneante3808 =
    tipoOperacaoObjeto === 'MERCADORIA' &&
    ehSaneanteOuDomissanitario3808(ncm, params.descricao, {
      registroMapaConfirmado: ctxOp.registroMapaConfirmado,
      usoAgropecuarioConfirmado: ctxOp.usoAgropecuarioConfirmado,
    });
  const ehRacaoPet =
    tipoOperacaoObjeto === 'MERCADORIA' &&
    ehRacaoPetDomestica2309(ncm, params.descricao, {
      usoAgropecuarioConfirmado: ctxOp.usoAgropecuarioConfirmado,
    });
  const ehPerfumaria = tipoOperacaoObjeto === 'MERCADORIA' && ehPerfumariaOuCosmeticoForaAnexoViii(ncm);
  const ehFralda9619 =
    tipoOperacaoObjeto === 'MERCADORIA' && ehFraldaForaSaudeMenstrual9619(ncm, params.descricao);

  const ehEsteticaCosmetica = ehEsteticaPuramenteCosmeticaForaAnexoIii(nbs, params.descricao);
  const ehVetOuPet = ehVeterinarioOuPetShopForaSaudeHumana(nbs, params.descricao);
  const ehPetShopPuro = REGEX_PETSHOP_PURO.test(normalizarTexto(params.descricao));
  const ehCursoLivre = ehCursoLivreOuPalestraForaAnexoIi(nbs, params.descricao);
  const ehConsultoriaSemConselho = ehConsultoriaOuIntermediacaoSemConselho30(nbs, params.descricao);
  const ehHospedagemHotel = ehHospedagemCurtaDuracaoForaLocacao(nbs, params.descricao);

  if (ehSaneante3808 && !Object.prototype.hasOwnProperty.call(atributosV4, 'usoDomissanitarioOuPiscina')) {
    atributosV4.usoDomissanitarioOuPiscina = { valor: true, proveniencia: 'COMPROVADO' };
  }
  if (ehRacaoPet && !Object.prototype.hasOwnProperty.call(atributosV4, 'destinadoAnimaisDomesticosPet')) {
    atributosV4.destinadoAnimaisDomesticosPet = { valor: true, proveniencia: 'COMPROVADO' };
  }
  if (ehPerfumaria && !Object.prototype.hasOwnProperty.call(atributosV4, 'perfumariaCosmeticoPremiumOuForaLista')) {
    atributosV4.perfumariaCosmeticoPremiumOuForaLista = { valor: true, proveniencia: 'COMPROVADO' };
  }
  if (ehFralda9619) {
    if (!Object.prototype.hasOwnProperty.call(atributosV4, 'fraldaOuItemForaSaudeMenstrual')) {
      atributosV4.fraldaOuItemForaSaudeMenstrual = { valor: true, proveniencia: 'COMPROVADO' };
    }
    if (!Object.prototype.hasOwnProperty.call(atributosV4, 'produtoSaudeMenstrualAbsorventeTampao')) {
      atributosV4.produtoSaudeMenstrualAbsorventeTampao = { valor: false, proveniencia: 'COMPROVADO' };
    }
  }
  if (ehEsteticaCosmetica && !Object.prototype.hasOwnProperty.call(atributosV4, 'procedimentoEsteticoPuramenteCosmetico')) {
    atributosV4.procedimentoEsteticoPuramenteCosmetico = { valor: true, proveniencia: 'COMPROVADO' };
  }
  if (ehVetOuPet && !Object.prototype.hasOwnProperty.call(atributosV4, 'atendimentoSaudeHumana')) {
    atributosV4.atendimentoSaudeHumana = { valor: false, proveniencia: 'COMPROVADO' };
  }
  if (ehPetShopPuro && !Object.prototype.hasOwnProperty.call(atributosV4, 'atividadeSemConselhoProfissional')) {
    atributosV4.atividadeSemConselhoProfissional = { valor: true, proveniencia: 'COMPROVADO' };
  }
  if (ehCursoLivre && !Object.prototype.hasOwnProperty.call(atributosV4, 'cursoLivreSemRegulacaoMec')) {
    atributosV4.cursoLivreSemRegulacaoMec = { valor: true, proveniencia: 'COMPROVADO' };
  }
  if (ehConsultoriaSemConselho && !Object.prototype.hasOwnProperty.call(atributosV4, 'atividadeSemConselhoProfissional')) {
    atributosV4.atividadeSemConselhoProfissional = { valor: true, proveniencia: 'COMPROVADO' };
  }
  if (ehHospedagemHotel && !Object.prototype.hasOwnProperty.call(atributosV4, 'hospedagemCurtaDuracaoHotelaria')) {
    atributosV4.hospedagemCurtaDuracaoHotelaria = { valor: true, proveniencia: 'COMPROVADO' };
  }

  const enquadramentoV4 = enquadrarOperacaoTrivalente(
    {
      ncm,
      tipoOperacaoObjeto,
      ...(nbs ? { nbs } : {}),
      ...(params.cib ? { cib: params.cib } : {}),
      modeloDfe,
      naturezaOperacao: naturezaOp,
      dataFatoGerador: dataConsultaV4,
      jurisdicao: ctxOp.jurisdicao || 'BR',
      regimeDestinatario: params.regime || '*',
      atributos: atributosV4,
    },
    { regrasExtras: REGRAS_EXTRAS_ANEXOS_V4 }
  );

  const ehVendaMercantilRegular = NATUREZAS_VENDA_MERCANTIL_REGULAR.has(naturezaOp);

  type ClassTribCatalogoComDf = ClassTribOficialEntry & { df?: string[] };
  const rawCatalogo: ClassTribCatalogoComDf[] = Array.isArray(params.catalogoOficial)
    ? (params.catalogoOficial as ClassTribCatalogoComDf[])
    : Array.isArray(params.catalogoOficial?.classificacoes)
      ? (params.catalogoOficial.classificacoes as ClassTribCatalogoComDf[])
      : (reformaOficialJson as { classificacoes?: ClassTribCatalogoComDf[] }).classificacoes || [];

  const excluidos = new Set<string>();
  if (ehSaneante3808 || ehRacaoPet) {
    excluidos.add('200038');
    excluidos.add('515001');
  }
  if (ehPerfumaria) {
    excluidos.add('200035');
    excluidos.add('200013');
  }
  if (ehFralda9619) {
    excluidos.add('200013');
  }
  if (ehEsteticaCosmetica || ehVetOuPet) {
    excluidos.add('200029');
  }
  if (ehCursoLivre) {
    excluidos.add('200028');
  }
  if (ehConsultoriaSemConselho || ehPetShopPuro) {
    excluidos.add('200052');
  }
  if (ehHospedagemHotel) {
    excluidos.add('200027');
    excluidos.add('200046');
  }
  if (ehVendaMercantilRegular) {
    for (const entry of rawCatalogo) {
      if (String(entry.cst || '').padStart(3, '0') === '410') {
        excluidos.add(String(entry.c || '').padStart(6, '0'));
      }
    }
  }
  if (modeloDfe) {
    for (const entry of rawCatalogo) {
      if (Array.isArray(entry.df) && entry.df.length > 0 && !modeloDfeCompativelComLista(entry.df, modeloDfe)) {
        excluidos.add(String(entry.c || '').padStart(6, '0'));
      }
    }
  }

  const mapaPrincipais = new Map<string, OpcaoCClassTribRefinada>();

  const adicionarCandidato = (cand: CandidatoRegraAvaliado, statusV4: OrigemStatusSugestaoCClassTrib) => {
    const cod = String(cand.cClassTrib || '').padStart(6, '0');
    if (!/^\d{6}$/.test(cod) || excluidos.has(cod) || mapaPrincipais.has(cod)) return;
    const oficial = obterClassTribOficial(cod) as ClassTribCatalogoComDf | null;
    if (oficial?.df && Array.isArray(oficial.df) && oficial.df.length > 0 && modeloDfe && !modeloDfeCompativelComLista(oficial.df, modeloDfe)) {
      return;
    }
    mapaPrincipais.set(cod, {
      cClassTrib: cod,
      cst: oficial?.cst ? String(oficial.cst).padStart(3, '0') : cand.cst,
      descricao: oficial?.d ? `${cand.titulo} — ${oficial.d}` : cand.titulo,
      tipoTributacao: oficial?.tt || '',
      reducaoPct: cand.reducaoPct,
      statusV4,
      regraId: cand.regraId,
      fundamentoLegal: cand.dispositivo,
      motivo: cand.motivo,
      predicadosPendentes: cand.predicadosPendentes,
    });
  };

  const elegiveisOrdenados = [...enquadramentoV4.candidatosElegiveis].sort(
    (a, b) => b.reducaoPct - a.reducaoPct
  );
  for (const cand of elegiveisOrdenados) {
    adicionarCandidato(
      cand,
      enquadramentoV4.status === 'REVISAO' ? 'REVISAO' : 'AUTO'
    );
  }

  const possiveisOrdenados = [...enquadramentoV4.candidatosPossiveis].sort(
    (a, b) => b.reducaoPct - a.reducaoPct
  );
  for (const cand of possiveisOrdenados) {
    adicionarCandidato(cand, 'CONDICIONADA');
  }

  const mapOficial =
    tipoOperacaoObjeto === 'MERCADORIA' && ncm.length >= 4
      ? buscarClassTribPorNcmOficial(ncm, {
          descricao: params.descricao,
          registroMapaConfirmado: ctxOp.registroMapaConfirmado,
          usoAgropecuarioConfirmado: ctxOp.usoAgropecuarioConfirmado,
        })
      : null;
  if (mapOficial && !excluidos.has(mapOficial.cClassTrib) && !mapaPrincipais.has(mapOficial.cClassTrib)) {
    const oficial = obterClassTribOficial(mapOficial.cClassTrib);
    if (oficial) {
      mapaPrincipais.set(mapOficial.cClassTrib, {
        ...formatarEntryCatalogo(
          oficial,
          'CONDICIONADA',
          mapOficial.observacaoNormativa ||
            `Hipótese setorial (${mapOficial.tema}) condicionada à conferência documental.`
        ),
        reducaoPct: mapOficial.reducaoIbsCbsPct,
        fundamentoLegal: mapOficial.normaId,
      });
    }
  }

  if (!dispensadoSimples2026 && !mapaPrincipais.has('000001') && !excluidos.has('000001')) {
    const regular = obterClassTribOficial('000001');
    if (regular) {
      const temBeneficioSugerido = mapaPrincipais.size > 0;
      mapaPrincipais.set(
        '000001',
        formatarEntryCatalogo(
          regular,
          'REGULAR_EXPLICITA',
          temBeneficioSugerido
            ? 'Alternativa regular explícita (000/000001) caso os requisitos de redução/isenção não sejam comprovados.'
            : enquadramentoV4.nivelCobertura === 'CERTIFICADA'
              ? 'Tributação integral padrão em segmento sem benefício especial aplicável.'
              : 'Alternativa regular explícita sujeita à conferência técnica (DEP-6 / sem atribuição silenciosa).'
        )
      );
    }
  }

  const sugestoesPrincipais = Array.from(mapaPrincipais.values()).slice(0, 6);

  const termoBusca = normalizarTexto(params.busca);
  const catalogoCompletoFiltrado: OpcaoCClassTribRefinada[] = [];
  for (const entry of rawCatalogo) {
    const cod = String(entry?.c || '').padStart(6, '0');
    if (!/^\d{6}$/.test(cod) || excluidos.has(cod)) continue;
    const itemSug = mapaPrincipais.get(cod);
    const opcao = itemSug || formatarEntryCatalogo(entry, cod === '000001' ? 'REGULAR_EXPLICITA' : 'CONDICIONADA');

    if (termoBusca) {
      const alvo = normalizarTexto(
        `${opcao.cClassTrib} ${opcao.cst} ${opcao.tipoTributacao} ${opcao.descricao}`
      );
      if (!alvo.includes(termoBusca)) continue;
    }

    catalogoCompletoFiltrado.push(opcao);
  }

  const ehRegimeSimplesQualquer =
    ehRegimeSimplesOuMei(params.regime) ||
    normalizarRegimeChave(params.regime) === 'simples_hibrido' ||
    normalizarRegimeChave(params.regime) === 'sn_hibrido';
  const vedacaoImoveisSn =
    tipoOperacaoObjeto === 'IMOVEL' && ehRegimeSimplesQualquer;

  return {
    ncm,
    ...(nbs ? { nbs } : {}),
    tipoOperacaoObjeto,
    anoApuracao,
    dispensadoSimples2026,
    ...(motivoDispensa ? { motivoDispensa } : {}),
    ...(vedacaoImoveisSn
      ? {
          vedacaoSimplesCodigo: 'LC123_ART17_XV_IMOVEIS' as const,
          alertaVedacaoSimples:
            'Vedação legal (art. 17, XV da LC nº 123/2006): empresas que exerçam atividade de locação, loteamento ou incorporação de imóveis próprios não podem optar/permanecer no Simples Nacional.',
        }
      : {}),
    statusV4: enquadramentoV4.status,
    nivelCobertura: enquadramentoV4.nivelCobertura,
    sugestoesPrincipais,
    catalogoCompletoFiltrado,
    codigosExcluidosPorIncompatibilidade: Array.from(excluidos).sort(),
    enquadramentoV4,
  };
}

// ============================================================================
// 4. CATÁLOGO GUIADO DE BENEFÍCIOS (cBenef) & TRAVA ANTI-REJEIÇÃO 928/930
// ============================================================================

function enriquecerBeneficioPr(
  base: BeneficioFiscalAplicadoDePara,
  dataFatoGerador?: string | null
): BeneficioFiscalAplicadoDePara {
  const meta = consultarMetadadosCbenefPr(base.codigo, dataFatoGerador);
  if (!meta) return base;
  return {
    ...base,
    instrucaoEfd: meta.ajusteEfd?.instrucao || base.instrucaoEfd,
    fundamentoLegal: base.fundamentoLegal || meta.norma,
  };
}

export function obterBeneficioFiscalPorCodigo(
  ufRaw: string,
  codigoRaw: string | null | undefined,
  dataFatoGerador?: string | null
): BeneficioFiscalAplicadoDePara | null {
  const uf = normalizarUf(ufRaw) || 'PR';
  const codigo = String(codigoRaw ?? '').trim().toUpperCase();
  if (!codigo || codigo === 'SEM_CBENEF') return null;

  const listaUf =
    uf === 'PR' || uf === 'SC' || uf === 'SP' ? CATALOGO_BENEFICIOS_UF[uf] : [];
  const achadoCurado = listaUf.find((b) => b.codigo === codigo);
  if (achadoCurado) {
    return uf === 'PR' ? enriquecerBeneficioPr(achadoCurado, dataFatoGerador) : achadoCurado;
  }

  if (uf === 'PR') {
    const meta = consultarMetadadosCbenefPr(codigo, dataFatoGerador);
    if (meta) {
      const cstSug = meta.cstPermitidos[0] || '20';
      return {
        uf: 'PR',
        codigo: meta.codigo,
        titulo: meta.descricao || meta.norma,
        cstSugerido: cstSug,
        cstCompativeis: meta.cstPermitidos,
        aliquotaEfetivaPct: cstSug === '40' || cstSug === '41' ? 0 : cstSug === '51' ? 12 : null,
        operacaoIndicada: 'AMBAS',
        fundamentoLegal: meta.norma,
        instrucaoEfd: meta.ajusteEfd?.instrucao,
        origemCatalogo: 'TABELA_5_2_PR',
      };
    }
  }

  return null;
}

export function listarBeneficiosFiscaisAplicaveis(params: {
  uf: string;
  regime: string;
  cstOuCsosn?: string | null;
  ncm?: string | null;
  descricao?: string | null;
  operacaoB2B?: boolean;
  dataFatoGerador?: string | null;
}): BeneficioFiscalAplicadoDePara[] {
  const uf = normalizarUf(params.uf) || 'PR';
  const cst = limparDigitos(params.cstOuCsosn);
  const ncm = limparDigitos(params.ncm);
  const ehSimples = ehRegimeSimplesOuMei(params.regime) || CSOSNS_VALIDOS.has(cst);

  const semBeneficio: BeneficioFiscalAplicadoDePara = {
    uf,
    codigo: 'SEM_CBENEF',
    titulo: ehSimples
      ? 'SEM_CBENEF — Simples Nacional / CSOSN sem destaque próprio de cBenef'
      : 'SEM_CBENEF — Tributação sem benefício fiscal estadual (trava Rejeição 928/930)',
    cstSugerido: cst || (ehSimples ? '102' : '00'),
    cstCompativeis: ehSimples ? ['101', '102', '103', '201', '202', '203', '300', '400', '500', '900'] : ['00', '10', '60', '61'],
    aliquotaEfetivaPct: null,
    operacaoIndicada: 'AMBAS',
    fundamentoLegal: 'NT 2019.001 SEFAZ — Regra de Validação N12-85 / N12-86 (Rejeição 928/930).',
    origemCatalogo: 'CURADO_UF',
  };

  if (ehSimples) {
    return [semBeneficio];
  }

  const mapa = new Map<string, BeneficioFiscalAplicadoDePara>();
  mapa.set('SEM_CBENEF', semBeneficio);

  const curados = uf === 'PR' || uf === 'SC' || uf === 'SP' ? CATALOGO_BENEFICIOS_UF[uf] : [];
  if (uf === 'SC') {
    const dataRef = /^\d{4}-\d{2}-\d{2}/.test(String(params.dataFatoGerador ?? '').trim())
      ? String(params.dataFatoGerador).trim().slice(0, 10)
      : '2026-07-01';
    const metasSc = new Map(
      (scRicmsRegrasData.tabela52aCbenefSc || []).map((m) => [m.codigo, m])
    );
    const ordenadosSc = [...curados]
      .filter((ben) => {
        const meta = metasSc.get(ben.codigo);
        if (meta?.vigenciaInicio && dataRef < meta.vigenciaInicio) return false;
        if (cst === '00') return Boolean(ben.permiteEmCst00CreditoPresumido);
        return true;
      })
      .sort((a, b) => {
        const mA = metasSc.get(a.codigo);
        const mB = metasSc.get(b.codigo);
        const matchA =
          ncm.length >= 4 && Array.isArray(mA?.prefixosNcm) && mA.prefixosNcm.some((p) => ncm.startsWith(p))
            ? 1
            : 0;
        const matchB =
          ncm.length >= 4 && Array.isArray(mB?.prefixosNcm) && mB.prefixosNcm.some((p) => ncm.startsWith(p))
            ? 1
            : 0;
        return matchB - matchA;
      });
    for (const ben of ordenadosSc) {
      mapa.set(ben.codigo, ben);
    }
  } else {
    for (const ben of curados) {
      const benEnriquecido = uf === 'PR' ? enriquecerBeneficioPr(ben, params.dataFatoGerador) : ben;
      mapa.set(benEnriquecido.codigo, benEnriquecido);
    }
  }

  if (uf === 'PR') {
    const ehSaneante = ehSaneanteOuDomissanitario3808(ncm, params.descricao);
    for (const cod of CODIGOS_PR_TABELA_AUXILIAR) {
      if (mapa.has(cod)) continue;
      if (ehSaneante && (cod === 'PR830002' || cod === 'PR800001')) continue;
      const meta = consultarMetadadosCbenefPr(cod, params.dataFatoGerador);
      if (!meta) continue;
      const prefixos = meta.ncmsOuCriterios?.prefixosNcm;
      if (Array.isArray(prefixos) && prefixos.length > 0 && ncm.length >= 4) {
        if (!prefixos.some((p) => ncm.startsWith(p))) continue;
      }
      const cstSug = meta.cstPermitidos[0] || '20';
      mapa.set(meta.codigo, {
        uf: 'PR',
        codigo: meta.codigo,
        titulo: meta.descricao || meta.norma,
        cstSugerido: cstSug,
        cstCompativeis: meta.cstPermitidos,
        aliquotaEfetivaPct: cstSug === '40' || cstSug === '41' ? 0 : cstSug === '51' ? 12 : null,
        operacaoIndicada: 'AMBAS',
        fundamentoLegal: meta.norma,
        instrucaoEfd: meta.ajusteEfd?.instrucao,
        origemCatalogo: 'TABELA_5_2_PR',
      });
    }
  }

  return Array.from(mapa.values());
}

export function validarCompatibilidadeCBenef(params: {
  uf: string;
  regime: string;
  cstOuCsosn?: string | null;
  cBenef?: string | null;
  ncm?: string | null;
  dataFatoGerador?: string | null;
}): ValidacaoCompatibilidadeCBenefResultado {
  const uf = normalizarUf(params.uf) || 'PR';
  const cst = limparDigitos(params.cstOuCsosn);
  const cBenefBruto = String(params.cBenef ?? '').trim().toUpperCase();
  const ehSemCbenefComEspaco = cBenefBruto === 'SEM CBENEF';
  const cBenef =
    !cBenefBruto || cBenefBruto === 'SEM_CBENEF' || ehSemCbenefComEspaco ? 'SEM_CBENEF' : cBenefBruto;
  const dataRef = /^\d{4}-\d{2}-\d{2}/.test(String(params.dataFatoGerador ?? '').trim())
    ? String(params.dataFatoGerador).trim().slice(0, 10)
    : '2026-07-01';
  const ehSimples = ehRegimeSimplesOuMei(params.regime) || CSOSNS_VALIDOS.has(cst);
  const beneficio = cBenef !== 'SEM_CBENEF' ? obterBeneficioFiscalPorCodigo(uf, cBenef, dataRef) : null;

  if (ehSimples) {
    if (cBenef !== 'SEM_CBENEF') {
      return {
        valido: false,
        bloqueadoRejeicao928_930: true,
        exigeCBenef: false,
        codigoRegra: 'SIMPLES_CSOSN_SEM_CBENEF',
        cstAtual: cst,
        cBenef,
        mensagem: `Trava Rejeição 928/930: CSOSN/Simples (${cst || 'SN'}) não admite preenchimento de cBenef "${cBenef}" na NF-e.`,
        beneficio,
      };
    }
    return {
      valido: true,
      bloqueadoRejeicao928_930: false,
      exigeCBenef: false,
      cstAtual: cst,
      cBenef: 'SEM_CBENEF',
      mensagem: 'Simples Nacional / CSOSN sem destaque de cBenef (conforme NT 2019.001).',
      beneficio: null,
    };
  }

  if (CSTS_BLOQUEADOS_CBENEF.has(cst)) {
    if (cBenef !== 'SEM_CBENEF') {
      // SC Regra N14a-10 (Ato DIAT 79/2022): CST 00 admite exclusivamente crédito presumido SC85xxxx autorizado
      if (uf === 'SC') {
        const ehCredPresumidoSc =
          cst === '00' &&
          (Boolean(beneficio?.permiteEmCst00CreditoPresumido) || /^SC85\d{4}$/.test(cBenef));
        if (ehCredPresumidoSc) {
          return {
            valido: true,
            bloqueadoRejeicao928_930: false,
            exigeCBenef: false,
            regraSefazUf: 'N14a-10',
            cstAtual: cst,
            cBenef,
            cstSugerido: '00',
            aliquotaEfetivaPct: beneficio?.aliquotaEfetivaPct ?? null,
            fundamentoLegal:
              beneficio?.fundamentoLegal ||
              'RICMS/SC-01 Anexo 2 c/c Regra N14a-10 SEF/SC (Ato DIAT nº 79/2022).',
            mensagem: `Regra N14a-10 SEF/SC (Ato DIAT 79/2022): crédito presumido ${cBenef} autorizado em CST 00.`,
            beneficio: beneficio || null,
          };
        }
        return {
          valido: false,
          bloqueadoRejeicao928_930: true,
          exigeCBenef: false,
          codigoRegra: cst === '10' ? 'REJEICAO_928' : 'REJEICAO_930',
          regraSefazUf: 'N14a-10',
          cstAtual: cst,
          cBenef,
          cstSugerido: beneficio?.cstSugerido,
          aliquotaEfetivaPct: beneficio?.aliquotaEfetivaPct,
          fundamentoLegal: beneficio?.fundamentoLegal,
          mensagem: `Regra N14a-10 / N12-85 (SEF/SC): CST ${cst} proíbe preenchimento de cBenef "${cBenef}" (crédito presumido em CST 00 permitido apenas para códigos SC85xxxx autorizados).`,
          beneficio,
        };
      }

      const codigoRegra = cst === '10' ? 'REJEICAO_928' : 'REJEICAO_930';
      return {
        valido: false,
        bloqueadoRejeicao928_930: true,
        exigeCBenef: false,
        codigoRegra,
        cstAtual: cst,
        cBenef,
        cstSugerido: beneficio?.cstSugerido,
        aliquotaEfetivaPct: beneficio?.aliquotaEfetivaPct,
        fundamentoLegal: beneficio?.fundamentoLegal,
        instrucaoEfd: beneficio?.instrucaoEfd,
        mensagem:
          cst === '10'
            ? `Rejeição 928 (SEFAZ): CST 10 proíbe preenchimento de cBenef "${cBenef}".${beneficio ? ` Sincronize para CST ${beneficio.cstSugerido} para aplicar o benefício.` : ''}`
            : `Rejeição 930 / N12-85: CST ${cst} proíbe preenchimento de cBenef "${cBenef}".${beneficio ? ` Use o botão "Aplicar benefício e sincronizar CST ${beneficio.cstSugerido}".` : ''}`,
        beneficio,
      };
    }
    return {
      valido: true,
      bloqueadoRejeicao928_930: false,
      exigeCBenef: false,
      cstAtual: cst,
      cBenef: 'SEM_CBENEF',
      mensagem: `CST ${cst} sem cBenef (em conformidade com a regra anti-Rejeição 928/930).`,
      beneficio: null,
    };
  }

  if (CSTS_EXIGEM_CBENEF.has(cst)) {
    if (cBenef === 'SEM_CBENEF') {
      if (uf === 'SP') {
        const iniSp = spSreBitemporalData.cbenefSpCronograma.inicioObrigatoriedade;
        const fimSemSp = spSreBitemporalData.cbenefSpCronograma.fimSemCbenefGenerico;
        if (dataRef < iniSp) {
          return {
            valido: true,
            bloqueadoRejeicao928_930: false,
            exigeCBenef: false,
            regraSefazUf: 'PRE_SRE_70_2025',
            cstAtual: cst,
            cBenef: 'SEM_CBENEF',
            mensagem: `Data ${dataRef} anterior ao início da Portaria SRE 70/2025 (06/04/2026) em SP.`,
            beneficio: null,
          };
        }
        if (dataRef < fimSemSp && ehSemCbenefComEspaco) {
          return {
            valido: true,
            bloqueadoRejeicao928_930: false,
            exigeCBenef: true,
            regraSefazUf: 'SRE-70-2025-TRANSICAO',
            cstAtual: cst,
            cBenef: 'SEM CBENEF',
            mensagem: `Portaria SRE 70/2025 (SP): "SEM CBENEF" tolerado apenas até 30/06/2026; a partir de 01/07/2026 será obrigatório código SPxxxxxx específico.`,
            beneficio: null,
          };
        }
        return {
          valido: false,
          bloqueadoRejeicao928_930: dataRef >= fimSemSp,
          exigeCBenef: true,
          codigoRegra: 'REJEICAO_930',
          regraSefazUf: 'SRE-70-2025',
          cstAtual: cst,
          cBenef: ehSemCbenefComEspaco ? 'SEM CBENEF' : 'SEM_CBENEF',
          mensagem:
            dataRef >= fimSemSp
              ? `Portaria SRE nº 70/2025 c/c Dec. 69.981/2025 (SP): fim de "${ehSemCbenefComEspaco ? 'SEM CBENEF' : 'SEM_CBENEF'}" em 01/07/2026; CST ${cst} exige código cBenef específico da Tabela 5.2 SP (ex.: SP020030, SP010360).`
              : `Portaria SRE nº 70/2025 (SP): CST ${cst} exige cBenef específico da Tabela 5.2 SP desde 06/04/2026.`,
          beneficio: null,
        };
      }

      const obrigatoria = UFS_OBRIGATORIAS_CBENEF.has(uf);
      return {
        valido: !obrigatoria,
        bloqueadoRejeicao928_930: uf === 'SC' ? true : false,
        exigeCBenef: obrigatoria,
        ...(obrigatoria ? { codigoRegra: 'REJEICAO_930' as const } : {}),
        ...(uf === 'SC' ? { regraSefazUf: 'N12-85' } : {}),
        cstAtual: cst,
        cBenef: 'SEM_CBENEF',
        mensagem:
          uf === 'SC'
            ? `Regra N12-85 SEF/SC (Ato DIAT 79/2022): CST ${cst} em SC exige código cBenef no padrão SC8xxxxx (Rejeição 930).`
            : obrigatoria
              ? `CST ${cst} em ${uf} exige preenchimento de código cBenef correspondente ao benefício aplicado (Rejeição 930 / Regra N12-85).`
              : `CST ${cst} informado sem cBenef.`,
        beneficio: null,
      };
    }

    if (!beneficio) {
      if (uf === 'PR') {
        const resPr = resolverCbenefPr({
          codigo: cBenef,
          cst,
          ncm: params.ncm ?? undefined,
          dataFatoGerador: dataRef,
        });
        if (resPr.valido) {
          return {
            valido: true,
            bloqueadoRejeicao928_930: false,
            exigeCBenef: false,
            cstAtual: cst,
            cBenef: resPr.cBenef,
            cstSugerido: cst,
            fundamentoLegal: resPr.norma,
            instrucaoEfd: resPr.ajusteEfd?.instrucao,
            mensagem: `cBenef ${resPr.cBenef} validado na Tabela 5.2 SEFA/PR para CST ${cst}.`,
            beneficio: null,
          };
        }
      } else if (uf === 'SC') {
        const resSc = validarCbenefMultiUf({
          ufEmitente: 'SC',
          cstIcms: cst,
          cBenef,
          ncm: params.ncm ?? undefined,
          dataFatoGerador: dataRef,
        });
        if (resSc.valido) {
          return {
            valido: true,
            bloqueadoRejeicao928_930: false,
            exigeCBenef: false,
            regraSefazUf: 'N12-85',
            cstAtual: cst,
            cBenef: resSc.cBenef,
            cstSugerido: cst,
            fundamentoLegal: resSc.norma,
            mensagem: resSc.observacao,
            beneficio: null,
          };
        }
      } else if (uf === 'SP' && /^SP\d{6}$/.test(cBenef)) {
        return {
          valido: true,
          bloqueadoRejeicao928_930: false,
          exigeCBenef: false,
          regraSefazUf: 'SRE-70-2025',
          cstAtual: cst,
          cBenef,
          cstSugerido: cst,
          fundamentoLegal: 'Portaria SRE nº 70/2025 c/c Tabela 5.2 SEFAZ/SP.',
          mensagem: `cBenef ${cBenef} compatível com o padrão Tabela 5.2 SEFAZ/SP para CST ${cst}.`,
          beneficio: null,
        };
      }
      return {
        valido: false,
        bloqueadoRejeicao928_930: true,
        exigeCBenef: false,
        codigoRegra: 'REJEICAO_930',
        cstAtual: cst,
        cBenef,
        mensagem: `Código cBenef "${cBenef}" não reconhecido ou incompatível na UF ${uf} para o CST ${cst}.`,
        beneficio: null,
      };
    }

    if (!beneficio.cstCompativeis.includes(cst)) {
      return {
        valido: false,
        bloqueadoRejeicao928_930: true,
        exigeCBenef: false,
        codigoRegra: 'REJEICAO_930',
        ...(uf === 'SC' ? { regraSefazUf: 'N12-85' } : {}),
        cstAtual: cst,
        cBenef: beneficio.codigo,
        cstSugerido: beneficio.cstSugerido,
        aliquotaEfetivaPct: beneficio.aliquotaEfetivaPct,
        fundamentoLegal: beneficio.fundamentoLegal,
        instrucaoEfd: beneficio.instrucaoEfd,
        mensagem: `Rejeição 930 / N12-86: cBenef "${beneficio.codigo}" exige CST ${beneficio.cstCompativeis.join('/')} (CST atual: ${cst}).`,
        beneficio,
      };
    }

    return {
      valido: true,
      bloqueadoRejeicao928_930: false,
      exigeCBenef: false,
      ...(uf === 'SC' ? { regraSefazUf: 'N12-85' } : uf === 'SP' ? { regraSefazUf: 'SRE-70-2025' } : {}),
      cstAtual: cst,
      cBenef: beneficio.codigo,
      cstSugerido: beneficio.cstSugerido,
      aliquotaEfetivaPct: beneficio.aliquotaEfetivaPct,
      fundamentoLegal: beneficio.fundamentoLegal,
      instrucaoEfd: beneficio.instrucaoEfd,
      mensagem: `Benefício ${beneficio.codigo} compatível com CST ${cst}${beneficio.aliquotaEfetivaPct !== null ? ` (alíquota efetiva ${beneficio.aliquotaEfetivaPct}%)` : ''}.`,
      beneficio,
    };
  }

  return {
    valido: cBenef === 'SEM_CBENEF' || Boolean(beneficio),
    bloqueadoRejeicao928_930: cBenef !== 'SEM_CBENEF' && !beneficio,
    exigeCBenef: false,
    cstAtual: cst,
    cBenef,
    cstSugerido: beneficio?.cstSugerido,
    aliquotaEfetivaPct: beneficio?.aliquotaEfetivaPct,
    fundamentoLegal: beneficio?.fundamentoLegal,
    instrucaoEfd: beneficio?.instrucaoEfd,
    mensagem: beneficio
      ? `Benefício ${beneficio.codigo} selecionado.`
      : cBenef === 'SEM_CBENEF'
        ? 'Sem benefício fiscal.'
        : `cBenef "${cBenef}" não validado para ${uf}.`,
    beneficio,
  };
}

export interface ResultadoValidacaoCClassTribMedicoAnexoXii {
  incompativel: boolean;
  codigo?: 'CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA';
  motivo?: string;
}

const PREFIXOS_NCM_ANEXO_XII_MEDICO = ['9018', '9019', '9021', '9022', '3005', '40151200'];
const EXCLUSOES_NCM_ANEXO_XII_MEDICO = ['90214000'];

/**
 * Bloqueia cClassTrib 200004 (Dispositivos Médicos — Anexo XII LC 214/2025, Alíquota Zero)
 * quando aplicado em NCM alheio ao Anexo XII (ex.: autopeça 9025.90.90 sensor de temperatura).
 */
export function validarCClassTribMedicoAnexoXii(params: {
  cClassTrib?: string | null;
  ncm?: string | null;
  descricao?: string | null;
}): ResultadoValidacaoCClassTribMedicoAnexoXii {
  const cClass = String(params.cClassTrib ?? '').replace(/\D/g, '').trim();
  if (cClass !== '200004') {
    return { incompativel: false };
  }

  const ncm8 = String(params.ncm ?? '').replace(/\D/g, '').trim();
  if (!ncm8) {
    return { incompativel: false };
  }

  const excluido = EXCLUSOES_NCM_ANEXO_XII_MEDICO.some((ex) => ncm8.startsWith(ex));
  const compativelAnexoXii =
    !excluido && PREFIXOS_NCM_ANEXO_XII_MEDICO.some((p) => ncm8.startsWith(p));

  if (compativelAnexoXii) {
    return { incompativel: false };
  }

  return {
    incompativel: true,
    codigo: 'CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA',
    motivo: `CCLASSTRIB_MEDICO_INDEVIDO_ENTRADA: cClassTrib 200004 (Dispositivos Médicos — Anexo XII LC 214/2025, alíquota zero) é incompatível com o NCM ${ncm8}${params.descricao ? ` ("${params.descricao}")` : ''}. Na saída tributada em 2027, utilizar CST 000 / cClassTrib 000001.`,
  };
}
