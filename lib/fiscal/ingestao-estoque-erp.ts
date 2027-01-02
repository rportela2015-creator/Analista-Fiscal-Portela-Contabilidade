/**
 * Motor de Ingestão Determinística de Planilhas ERP (CSV + Conversão v2.0 + Modelos Oficiais)
 * 100% isomórfico DEP-1 — ZERO imports `node:*`, ZERO uso de `float` binário (M-05).
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import {
  normalizarCnpjAlfanumerico,
  type ComposicaoIndustrialInput,
  type CriarLoteEstoqueParsed,
  type EstabelecimentoEstoqueInput,
  type ImportacaoDetalheInput,
  type InventarioItemInput,
  type OrigemAquisicaoEstoque,
  type ParcelaEstoqueInput,
  type RegimeEntradaPisCofins,
  type TipoComponenteIndustrial,
  type TipoFornecedorEstoque,
} from '../types/credito-estoque';
import {
  type CampoDestinoEstoqueErp,
  normalizarCabecalho,
  validarChaveNfeModulo11,
  validarCpfModulo11,
} from './mapeador-colunas-erp';

export type TipoModeloPlanilhaEstoque = 'comercio' | 'importacao' | 'industria';

export interface ResultadoParsePlanilhaEstoque {
  headers: string[];
  linhas: Array<Record<string, string>>;
  delimitador: ';' | ',' | '\t';
  encodingDetectado: 'utf-8' | 'utf-8-bom' | 'windows-1252';
  totalLinhas: number;
}

export interface ItemQuarentenaIngestao {
  linhaPlanilha: number;
  id_item_sku: string;
  codigoMotivo: string;
  mensagem: string;
  dadosBrutos: Record<string, string>;
}

export interface AlertaIngestaoPlanilha {
  linhaPlanilha: number;
  id_item_sku: string;
  codigo: string;
  mensagem: string;
}

export interface ResultadoConversaoEntidadesEstoque {
  estabelecimentos: Array<EstabelecimentoEstoqueInput & { id: string }>;
  itens: Array<InventarioItemInput & { id: string }>;
  parcelas: Array<ParcelaEstoqueInput & { id: string }>;
  detalhesImportacao: ImportacaoDetalheInput[];
  composicoes: Array<ComposicaoIndustrialInput & { id: string }>;
  quarentena: ItemQuarentenaIngestao[];
  alertas: AlertaIngestaoPlanilha[];
}

let seqUuidFallback = 0;

function gerarUuidV4Seguro(): string {
  const gCrypto = globalThis.crypto;
  if (gCrypto && typeof gCrypto.randomUUID === 'function') {
    return gCrypto.randomUUID();
  }
  seqUuidFallback = (seqUuidFallback + 1) % 0xfffffff;
  const bloco = seqUuidFallback.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${bloco}`;
}

function decodificarTextoPlanilha(conteudo: string | Uint8Array): {
  texto: string;
  encoding: 'utf-8' | 'utf-8-bom' | 'windows-1252';
} {
  if (typeof conteudo === 'string') {
    const comBom = conteudo.charCodeAt(0) === 0xfeff;
    return {
      texto: comBom ? conteudo.slice(1) : conteudo,
      encoding: comBom ? 'utf-8-bom' : 'utf-8',
    };
  }

  const comBomBytes =
    conteudo.length >= 3 &&
    conteudo[0] === 0xef &&
    conteudo[1] === 0xbb &&
    conteudo[2] === 0xbf;

  const fatia = comBomBytes ? conteudo.subarray(3) : conteudo;

  try {
    const decUtf8 = new TextDecoder('utf-8', { fatal: true });
    return {
      texto: decUtf8.decode(fatia),
      encoding: comBomBytes ? 'utf-8-bom' : 'utf-8',
    };
  } catch {
    const decWin = new TextDecoder('windows-1252');
    return {
      texto: decWin.decode(fatia),
      encoding: 'windows-1252',
    };
  }
}

function detectarDelimitadorCsv(texto: string): ';' | ',' | '\t' {
  let pontoVirgulas = 0;
  let virgulas = 0;
  let tabs = 0;
  let dentroAspas = false;
  let linhasLogicas = 0;
  let linhaTemConteudo = false;

  for (let i = 0; i < texto.length && linhasLogicas < 10; i++) {
    const ch = texto[i];
    const prox = texto[i + 1];

    if (dentroAspas) {
      if (ch === '"' && prox === '"') {
        i++;
      } else if (ch === '"') {
        dentroAspas = false;
      }
      continue;
    }

    if (ch === '"') {
      dentroAspas = true;
      linhaTemConteudo = true;
    } else if (ch === ';') {
      pontoVirgulas++;
      linhaTemConteudo = true;
    } else if (ch === ',') {
      virgulas++;
      linhaTemConteudo = true;
    } else if (ch === '\t') {
      tabs++;
      linhaTemConteudo = true;
    } else if (ch === '\r' && prox === '\n') {
      if (linhaTemConteudo) {
        linhasLogicas++;
        linhaTemConteudo = false;
      }
      i++;
    } else if (ch === '\n' || ch === '\r') {
      if (linhaTemConteudo) {
        linhasLogicas++;
        linhaTemConteudo = false;
      }
    } else if (ch !== ' ' && ch !== '\u00a0') {
      linhaTemConteudo = true;
    }
  }

  if (tabs > pontoVirgulas && tabs > virgulas) return '\t';
  if (virgulas > pontoVirgulas) return ',';
  return ';';
}

function parseLinhasCsvRfc4180(texto: string, delimitador: ';' | ',' | '\t'): string[][] {
  const linhas: string[][] = [];
  let linhaAtual: string[] = [];
  let campoAtual = '';
  let dentroAspas = false;

  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    const prox = texto[i + 1];

    if (dentroAspas) {
      if (ch === '"' && prox === '"') {
        campoAtual += '"';
        i++;
      } else if (ch === '"') {
        dentroAspas = false;
      } else {
        campoAtual += ch;
      }
      continue;
    }

    if (ch === '"') {
      dentroAspas = true;
    } else if (ch === delimitador) {
      linhaAtual.push(campoAtual);
      campoAtual = '';
    } else if (ch === '\r' && prox === '\n') {
      linhaAtual.push(campoAtual);
      linhas.push(linhaAtual);
      linhaAtual = [];
      campoAtual = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      linhaAtual.push(campoAtual);
      linhas.push(linhaAtual);
      linhaAtual = [];
      campoAtual = '';
    } else {
      campoAtual += ch;
    }
  }

  if (campoAtual.length > 0 || linhaAtual.length > 0) {
    linhaAtual.push(campoAtual);
    linhas.push(linhaAtual);
  }

  return linhas.filter((cols) => cols.some((c) => c.trim().length > 0));
}

/**
 * Parser CSV preservando 100% das células como strings puras (zero conversão para float).
 */
export function parseCsvEstoque(conteudo: string | Uint8Array): ResultadoParsePlanilhaEstoque {
  const { texto, encoding } = decodificarTextoPlanilha(conteudo);
  const delimitador = detectarDelimitadorCsv(texto);
  const matriz = parseLinhasCsvRfc4180(texto, delimitador);

  if (matriz.length === 0) {
    return {
      headers: [],
      linhas: [],
      delimitador,
      encodingDetectado: encoding,
      totalLinhas: 0,
    };
  }

  const headers = matriz[0].map((h) => h.trim());
  const linhas: Array<Record<string, string>> = [];

  for (let r = 1; r < matriz.length; r++) {
    const cols = matriz[r];
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const nomeCol = headers[c];
      if (!nomeCol) continue;
      // Preserva valor string exato (apenas remove espaços laterais sem converter para número)
      obj[nomeCol] = String(cols[c] ?? '').trim();
    }
    linhas.push(obj);
  }

  return {
    headers,
    linhas,
    delimitador,
    encodingDetectado: encoding,
    totalLinhas: linhas.length,
  };
}

export const parseCsvEstoqueErp = parseCsvEstoque;

/**
 * Converte números no formato BR ("1.234,56", "R$\u00a05.600,00", "70,00%")
 * ou EN ("5,600.00", "1234.56") para string decimal fixa canônica sem float IEEE-754.
 */
export function converterNumeroBrParaDecimalString(
  raw: string,
  opcoes?: { dividirPercentualPor100?: boolean }
): string | null {
  let limpo = String(raw ?? '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/[\s\u00a0\u202f]+/g, '');
  if (!limpo) return null;

  let negativo = false;
  if (limpo.startsWith('-')) {
    negativo = true;
    limpo = limpo.slice(1);
  } else if (limpo.startsWith('+')) {
    limpo = limpo.slice(1);
  }

  // Remove símbolos monetários antes ou depois do número (R$, BRL, $)
  limpo = limpo.replace(/^(?:R\$|BRL|\$)/i, '').replace(/(?:R\$|BRL|\$)$/i, '');

  if (limpo.startsWith('-')) {
    negativo = true;
    limpo = limpo.slice(1);
  } else if (limpo.startsWith('+')) {
    limpo = limpo.slice(1);
  }

  const temPorcento = limpo.endsWith('%');
  if (temPorcento) {
    limpo = limpo.slice(0, -1);
  }

  if (!limpo) return null;

  const temVirgula = limpo.includes(',');
  const temPonto = limpo.includes('.');

  if (temVirgula && temPonto) {
    if (limpo.lastIndexOf(',') > limpo.lastIndexOf('.')) {
      limpo = limpo.replace(/\./g, '').replace(',', '.');
    } else {
      limpo = limpo.replace(/,/g, '');
    }
  } else if (temVirgula) {
    const partesVirgula = limpo.split(',');
    if (partesVirgula.length > 2 && partesVirgula.slice(1).every((p) => p.length === 3)) {
      limpo = partesVirgula.join('');
    } else if (partesVirgula.length === 2) {
      limpo = limpo.replace(',', '.');
    } else {
      return null;
    }
  } else if (temPonto) {
    const partes = limpo.split('.');
    if (partes.length > 2 && partes.slice(1).every((p) => p.length === 3)) {
      limpo = partes.join('');
    }
  }

  if (!/^\d+(?:\.\d+)?$/.test(limpo)) {
    return null;
  }

  const base = negativo && !/^0+(?:\.0+)?$/.test(limpo) ? `-${limpo}` : limpo;
  if (temPorcento && opcoes?.dividirPercentualPor100) {
    const d = new DecimalHalfEven(base);
    if (!d.isFinite()) return null;
    return d.div(100).toFixed(4);
  }
  return base;
}

function normalizarDataPlanilhaIso(raw: string): string | null {
  const s = String(raw ?? '').trim().replace(/^["']+|["']+$/g, '');
  if (!s) return null;
  let ano = 0;
  let mes = 0;
  let dia = 0;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    ano = Number(isoMatch[1]);
    mes = Number(isoMatch[2]);
    dia = Number(isoMatch[3]);
  } else {
    const brMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
    if (!brMatch) return null;
    dia = Number(brMatch[1]);
    mes = Number(brMatch[2]);
    ano = Number(brMatch[3]);
  }
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || ano < 1900 || ano > 2100) {
    return null;
  }
  const dt = new Date(Date.UTC(ano, mes - 1, dia));
  if (
    dt.getUTCFullYear() !== ano ||
    dt.getUTCMonth() !== mes - 1 ||
    dt.getUTCDate() !== dia
  ) {
    return null;
  }
  return `${String(ano).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

function parseBoolPlanilha(raw: string, padrao: boolean): boolean {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return padrao;
  if (['1', 'S', 'SIM', 'TRUE', 'VERDADEIRO', 'Y', 'YES'].includes(s)) return true;
  if (['0', 'N', 'NAO', 'NÃO', 'FALSE', 'FALSO', 'NO'].includes(s)) return false;
  return padrao;
}

function normalizarRegimeEntrada(raw: string): RegimeEntradaPisCofins {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  const validos: RegimeEntradaPisCofins[] = [
    'CUMULATIVO',
    'NAO_CUMULATIVO',
    'TRIBUTADO_INTEGRAL_NC',
    'MISTO_RATEIO',
    'ST_MONOFASICO',
    'ALIQUOTA_ZERO',
    'ISENTO',
    'SUSPENSO',
    'IMUNE',
    'SEM_INCIDENCIA',
    'SIMPLES_NACIONAL_2026',
  ];
  if (validos.includes(s as RegimeEntradaPisCofins)) {
    return s as RegimeEntradaPisCofins;
  }
  if (s === 'SIMPLES' || s === 'SIMPLES_NACIONAL' || s === 'SIMPLES_2026' || s === 'SN_2026') {
    return 'SIMPLES_NACIONAL_2026';
  }
  if (s === 'CUMULATIVO_2026') return 'CUMULATIVO';
  if (s === 'RATEIO_PARCIAL' || s === 'VEDACAO_PARCIAL') return 'MISTO_RATEIO';
  if (s === 'NAO_INCIDENCIA') return 'SEM_INCIDENCIA';
  return 'CUMULATIVO';
}

function normalizarTipoFornecedor(
  raw: string,
  cpfCnpjLimpo: string | null,
  origem?: OrigemAquisicaoEstoque
): TipoFornecedorEstoque {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'PF' || s === 'PESSOA_FISICA') return 'PESSOA_FISICA';
  if (s === 'SIMPLES' || s === 'PJ_SIMPLES_NACIONAL') return 'PJ_SIMPLES_NACIONAL';
  if (s === 'EXTERIOR' || s === 'IMPORTACAO') return 'EXTERIOR';
  if (s === 'COOPERATIVA') return 'COOPERATIVA';
  if (s === 'PRODUTOR_RURAL') return 'PRODUTOR_RURAL';
  if (s === 'PJ_REGIME_NORMAL' || s === 'PJ') return 'PJ_REGIME_NORMAL';
  if (!s && origem === 'IMPORTADO') return 'EXTERIOR';
  if (cpfCnpjLimpo && cpfCnpjLimpo.length === 11 && validarCpfModulo11(cpfCnpjLimpo)) {
    return 'PESSOA_FISICA';
  }
  return 'PJ_REGIME_NORMAL';
}

const ALIASES_FALLBACK_V1: Partial<Record<CampoDestinoEstoqueErp, string[]>> = {
  chave_doc: [
    'chave_nfe_ou_di',
    'chave_dfe',
    'chavedfe',
    'chave_df_e',
    'chave_nfe',
    'chave_nf_e',
    'chNFe',
    'chnfe',
    'chvnfe',
    'chaveAcesso',
    'chaveacesso',
    'chave_acesso',
    'chave_acesso_nfe',
    'chave_doc_fiscal',
  ],
  cod_cta: ['cod_cta_contabil'],
  cst_pis: ['cst_pis_aplicavel'],
  cst_cofins: ['cst_cofins_aplicavel'],
  cst_pis_entrada: ['cstpisentrada'],
  cst_cofins_entrada: ['cstcofinsentrada'],
  dt_aquisicao: ['data_aquisicao', 'dtaquisicao'],
  em_transito: ['emtransito', 'mercadoria_em_transito'],
  custo_mo_ggf_expurgo: ['customoggfexpurgo', 'expurgo_mod_ggf', 'custo_mod_ggf'],
  valor_devolucao_pre_envio: ['valordevolucaopreenvio', 'devolucao_pre_envio'],
  pct_elegivel_abertura: ['percentual_vedacao_parcial'],
  ind_prop: ['propriedade_terceiros'],
};

function normalizarProporcaoAbertura(
  raw: string,
  numLinha: number,
  sku: string,
  alertas: AlertaIngestaoPlanilha[]
): string {
  const bruto = String(raw ?? '').trim();
  if (!bruto) return '1';
  const temPorcento = bruto.includes('%');
  const dec = converterNumeroBrParaDecimalString(bruto, { dividirPercentualPor100: temPorcento });
  if (dec === null) {
    alertas.push({
      linhaPlanilha: numLinha,
      id_item_sku: sku,
      codigo: 'VALOR_NUMERICO_INVALIDO',
      mensagem: `Percentual inválido em "pct_elegivel_abertura": "${bruto}" (aplicado fallback 1).`,
    });
    return '1';
  }
  const d = new DecimalHalfEven(dec);
  if (!d.isFinite()) return '1';
  if (!temPorcento && d.gt(1) && d.lte(100)) {
    const conv = d.div(100).toFixed(4);
    alertas.push({
      linhaPlanilha: numLinha,
      id_item_sku: sku,
      codigo: 'PCT_ELEGIVEL_CONVERTIDO_BASE_100',
      mensagem: `Valor "${bruto}" em "pct_elegivel_abertura" interpretado na base 0..100 e convertido para ${conv}.`,
    });
    return conv;
  }
  if (d.lt(0) || d.gt(1)) {
    alertas.push({
      linhaPlanilha: numLinha,
      id_item_sku: sku,
      codigo: 'VALOR_NUMERICO_INVALIDO',
      mensagem: `Valor fora do intervalo permitido (0..1) em "pct_elegivel_abertura": "${bruto}" (aplicado fallback 1).`,
    });
    return '1';
  }
  return dec;
}

function extrairValorCampoLinha(
  linha: Record<string, string>,
  inversoMapeamento: Map<CampoDestinoEstoqueErp, string[]>,
  campo: CampoDestinoEstoqueErp
): string {
  const cols = inversoMapeamento.get(campo);
  if (cols) {
    for (const c of cols) {
      const v = linha[c];
      if (v !== undefined && v !== '') return String(v).trim();
    }
  }
  // Fallback se cabeçalho da planilha já tiver exatamente o nome canônico ou alias v1.0
  const direto = linha[campo];
  if (direto !== undefined && direto !== '') return String(direto).trim();
  const aliasesV1 = ALIASES_FALLBACK_V1[campo];
  if (aliasesV1) {
    for (const alias of aliasesV1) {
      const v = linha[alias];
      if (v !== undefined && v !== '') return String(v).trim();
    }
  }
  // Fallback case/accent-insensitive para cabeçalhos equivalentes (ex.: CHAVE_DFE, chNFe, chaveAcesso)
  const alvosNorm = new Set<string>([
    normalizarCabecalho(campo),
    ...(aliasesV1 ?? []).map((a) => normalizarCabecalho(a)),
  ]);
  for (const [k, v] of Object.entries(linha)) {
    if (v === undefined || v === '') continue;
    if (alvosNorm.has(normalizarCabecalho(k))) {
      return String(v).trim();
    }
  }
  return '';
}

function normalizarCst2DigitosOpcional(raw: string): string | null {
  const dig = String(raw ?? '').replace(/\D/g, '');
  if (!dig) return null;
  if (dig.length === 1) return dig.padStart(2, '0');
  if (dig.length === 2) return dig;
  return dig.slice(0, 2);
}

function lerDecimalOpcionalComAlerta(
  raw: string,
  campo: string,
  numLinha: number,
  sku: string,
  alertas: AlertaIngestaoPlanilha[]
): string | null {
  const bruto = String(raw ?? '').trim();
  if (!bruto) return null;
  const conv = converterNumeroBrParaDecimalString(bruto);
  if (conv !== null) return conv;
  alertas.push({
    linhaPlanilha: numLinha,
    id_item_sku: sku,
    codigo: 'VALOR_NUMERICO_INVALIDO',
    mensagem: `Valor numérico inválido em "${campo}": "${bruto}".`,
  });
  return null;
}

function sanitizarCnpjOuCpfOpcional(raw: string): string | null {
  const limpo = String(raw ?? '')
    .trim()
    .replace(/[.\-/\s]/g, '')
    .toUpperCase();
  if (!limpo) return null;
  if (/^[0-9A-Z]{14}$/.test(limpo) && !/^0{14}$/.test(limpo)) return limpo;
  if (/^\d{11}$/.test(limpo) && !/^0{11}$/.test(limpo)) return limpo;
  return null;
}

export function converterLinhasParaEntidadesEstoque(params: {
  lote: {
    cnpj_matriz: string;
    cod_inc_trib_2026: number;
    regime_irpj_2026: string;
  };
  linhas: Array<Record<string, string>>;
  mapeamento: Record<string, CampoDestinoEstoqueErp | null | undefined>;
  ncmsOficiaisSet?: Set<string>;
}): ResultadoConversaoEntidadesEstoque {
  const inverso = new Map<CampoDestinoEstoqueErp, string[]>();
  for (const [colOrig, campoDest] of Object.entries(params.mapeamento)) {
    if (!campoDest) continue;
    const lista = inverso.get(campoDest) ?? [];
    lista.push(colOrig);
    inverso.set(campoDest, lista);
  }

  const estabelecimentosPorCnpj = new Map<string, EstabelecimentoEstoqueInput & { id: string }>();
  const itensPorChave = new Map<string, InventarioItemInput & { id: string }>();
  const parcelas: Array<ParcelaEstoqueInput & { id: string }> = [];
  const detalhesImportacao: ImportacaoDetalheInput[] = [];
  const composicoes: Array<ComposicaoIndustrialInput & { id: string }> = [];
  const quarentena: ItemQuarentenaIngestao[] = [];
  const alertas: AlertaIngestaoPlanilha[] = [];

  for (let idx = 0; idx < params.linhas.length; idx++) {
    const numLinha = idx + 2; // linha 1 = cabeçalho
    const linha = params.linhas[idx];

    const sku = extrairValorCampoLinha(linha, inverso, 'id_item_sku');
    const desc = extrairValorCampoLinha(linha, inverso, 'descricao_item');
    if (!sku || !desc) {
      quarentena.push({
        linhaPlanilha: numLinha,
        id_item_sku: sku || `LINHA_${numLinha}`,
        codigoMotivo: 'SKU_OU_DESCRICAO_AUSENTE',
        mensagem: 'Linha sem código SKU (id_item_sku) ou descrição do item.',
        dadosBrutos: linha,
      });
      continue;
    }

    const cnpjBruto = extrairValorCampoLinha(linha, inverso, 'cnpj_estabelecimento') || params.lote.cnpj_matriz;
    let cnpjEstab: string;
    try {
      cnpjEstab = normalizarCnpjAlfanumerico(cnpjBruto);
    } catch {
      quarentena.push({
        linhaPlanilha: numLinha,
        id_item_sku: sku,
        codigoMotivo: 'CNPJ_ESTABELECIMENTO_INVALIDO',
        mensagem: `CNPJ do estabelecimento inválido: "${cnpjBruto}".`,
        dadosBrutos: linha,
      });
      continue;
    }

    let estab = estabelecimentosPorCnpj.get(cnpjEstab);
    if (!estab) {
      estab = {
        id: gerarUuidV4Seguro(),
        cnpj_estabelecimento: cnpjEstab,
        is_matriz: cnpjEstab === params.lote.cnpj_matriz,
      };
      estabelecimentosPorCnpj.set(cnpjEstab, estab);
    }

    const codDeposito = extrairValorCampoLinha(linha, inverso, 'cod_deposito') || 'PRINCIPAL';
    const chaveItem = `${cnpjEstab}|${codDeposito}|${sku}`;

    const isImovel = parseBoolPlanilha(extrairValorCampoLinha(linha, inverso, 'is_imovel'), false);
    const ncmBruto = extrairValorCampoLinha(linha, inverso, 'ncm');
    const ncmTrim = ncmBruto.trim();
    let ncmDigitos = (
      /^\d+\.0+$/.test(ncmTrim) ? ncmTrim.replace(/\.0+$/, '') : ncmTrim
    ).replace(/\D/g, '');
    if (ncmDigitos.length === 7 && params.ncmsOficiaisSet?.has(`0${ncmDigitos}`)) {
      ncmDigitos = `0${ncmDigitos}`;
    }

    if (!isImovel) {
      if (ncmDigitos.length !== 8) {
        alertas.push({
          linhaPlanilha: numLinha,
          id_item_sku: sku,
          codigo: 'NCM_INCOMPLETO',
          mensagem: `NCM "${ncmBruto}" não possui 8 dígitos; conferir antes da apuração.`,
        });
      } else if (params.ncmsOficiaisSet && !params.ncmsOficiaisSet.has(ncmDigitos)) {
        quarentena.push({
          linhaPlanilha: numLinha,
          id_item_sku: sku,
          codigoMotivo: 'NCM_INEXISTENTE_SISCOMEX',
          mensagem: `NCM ${ncmDigitos} não localizado na tabela oficial (public/data/ncm.json).`,
          dadosBrutos: linha,
        });
        continue;
      }
    }

    let qtdOpt = lerDecimalOpcionalComAlerta(
      extrairValorCampoLinha(linha, inverso, 'quantidade'),
      'quantidade',
      numLinha,
      sku,
      alertas
    );
    let unitOpt = lerDecimalOpcionalComAlerta(
      extrairValorCampoLinha(linha, inverso, 'custo_unitario_irpj'),
      'custo_unitario_irpj',
      numLinha,
      sku,
      alertas
    );
    let totOpt = lerDecimalOpcionalComAlerta(
      extrairValorCampoLinha(linha, inverso, 'custo_total_irpj'),
      'custo_total_irpj',
      numLinha,
      sku,
      alertas
    );

    if (totOpt === null && qtdOpt !== null && unitOpt !== null) {
      totOpt = new DecimalHalfEven(qtdOpt).times(new DecimalHalfEven(unitOpt)).toFixed(2);
    } else if (unitOpt === null && totOpt !== null && qtdOpt !== null) {
      const qDec = new DecimalHalfEven(qtdOpt);
      if (qDec.gt(0)) {
        unitOpt = new DecimalHalfEven(totOpt)
          .div(qDec)
          .toDecimalPlaces(10, DecimalHalfEven.ROUND_HALF_EVEN)
          .toString();
      }
    } else if (qtdOpt === null && totOpt !== null && unitOpt !== null) {
      const uDec = new DecimalHalfEven(unitOpt);
      if (uDec.gt(0)) {
        qtdOpt = new DecimalHalfEven(totOpt)
          .div(uDec)
          .toDecimalPlaces(10, DecimalHalfEven.ROUND_HALF_EVEN)
          .toString();
      }
    }

    const qtdStr = qtdOpt ?? '0';
    const unitStr = unitOpt ?? '0';
    const totStr = totOpt ?? '0';

    const tipoItemBruto = (extrairValorCampoLinha(linha, inverso, 'tipo_item_sped') || '00').trim();
    const tipoItemRaw = tipoItemBruto.replace(/\.0+$/, '');
    const tipoItemNorm = /^\d$/.test(tipoItemRaw) ? `0${tipoItemRaw}` : tipoItemRaw;
    if (!/^(0\d|10|99)$/.test(tipoItemNorm)) {
      quarentena.push({
        linhaPlanilha: numLinha,
        id_item_sku: sku,
        codigoMotivo: 'TIPO_ITEM_SPED_INVALIDO',
        mensagem: `tipo_item_sped inválido: "${tipoItemBruto}".`,
        dadosBrutos: linha,
      });
      continue;
    }

    const indPropMapeadoRaw = extrairValorCampoLinha(linha, inverso, 'ind_prop');
    const indPropExplicitRaw = String(linha['ind_prop'] ?? '').trim();
    const propTerceirosRaw = String(linha['propriedade_terceiros'] ?? '').trim();
    const valorIndProp = indPropMapeadoRaw || indPropExplicitRaw || propTerceirosRaw;
    let indProp: 0 | 1 | 2 = 0;
    if (valorIndProp === '1') {
      indProp = 1;
    } else if (valorIndProp === '2') {
      indProp = 2;
    } else if (valorIndProp !== '' && valorIndProp !== '0') {
      const upperProp = valorIndProp.toUpperCase();
      if (['TRUE', 'VERDADEIRO', 'SIM', 'S', 'Y', 'YES'].includes(upperProp)) {
        indProp = 2;
      } else if (['FALSE', 'FALSO', 'NAO', 'NÃO', 'N', 'NO'].includes(upperProp)) {
        indProp = 0;
      }
    }

    const condRaw = extrairValorCampoLinha(linha, inverso, 'condicao_estado_bem').toUpperCase();
    const condicao = condRaw === 'USADO' ? 'USADO' : 'NOVO';

    let item = itensPorChave.get(chaveItem);
    if (!item) {
      item = {
        id: gerarUuidV4Seguro(),
        estabelecimento_id: estab.id,
        cod_deposito: codDeposito,
        id_item_sku: sku,
        descricao_item: desc.slice(0, 255),
        ncm: ncmDigitos.length === 8 ? ncmDigitos : null,
        is_imovel: isImovel,
        tipo_item_sped: tipoItemNorm,
        ind_prop: indProp,
        condicao_estado_bem: condicao,
        unidade_medida: (extrairValorCampoLinha(linha, inverso, 'unidade_medida') || 'UN').slice(0, 16),
        quantidade: qtdStr,
        custo_unitario_irpj: unitStr,
        custo_total_irpj: totStr,
        ajuste_vrl_avp: '0',
        cod_cta: extrairValorCampoLinha(linha, inverso, 'cod_cta') || null,
        ativo_contrato_concessionaria: parseBoolPlanilha(
          extrairValorCampoLinha(linha, inverso, 'ativo_contrato_concessionaria'),
          false
        ),
        origem_dado: 'PLANILHA_ERP',
      };
      itensPorChave.set(chaveItem, item);
    }

    // Se a linha trouxer componente de composição industrial (BOM) para 03/04
    const tipoCompRaw = extrairValorCampoLinha(linha, inverso, 'tipo_componente').toUpperCase();
    if (tipoCompRaw) {
      const tiposCompValidos: TipoComponenteIndustrial[] = [
        'MP',
        'EMBALAGEM',
        'MO',
        'ENERGIA',
        'DEPRECIACAO',
        'GGF',
        'OUTROS',
      ];
      const tipoComp: TipoComponenteIndustrial = tiposCompValidos.includes(
        tipoCompRaw as TipoComponenteIndustrial
      )
        ? (tipoCompRaw as TipoComponenteIndustrial)
        : 'OUTROS';
      const descComp = extrairValorCampoLinha(linha, inverso, 'descricao_componente') || desc;
      const qtdComp =
        lerDecimalOpcionalComAlerta(
          extrairValorCampoLinha(linha, inverso, 'quantidade_empregada'),
          'quantidade_empregada',
          numLinha,
          sku,
          alertas
        ) ?? qtdStr;
      const custoComp =
        lerDecimalOpcionalComAlerta(
          extrairValorCampoLinha(linha, inverso, 'custo_empregado'),
          'custo_empregado',
          numLinha,
          sku,
          alertas
        ) ?? totStr;

      composicoes.push({
        id: gerarUuidV4Seguro(),
        inventario_item_id: item.id,
        tipo_componente: tipoComp,
        descricao_componente: descComp.slice(0, 255),
        quantidade_empregada: qtdComp,
        custo_empregado: custoComp,
        elegivel_composicao: tipoComp === 'MP' || tipoComp === 'EMBALAGEM',
      });
    }

    // Parcela homogênea da linha (ou primeira parcela do item)
    const chaveDocBruta = extrairValorCampoLinha(linha, inverso, 'chave_doc').replace(/^'+/, '').trim();
    const numDiInformado = extrairValorCampoLinha(linha, inverso, 'numero_di_duimp');
    const origemRaw = extrairValorCampoLinha(linha, inverso, 'origem_aquisicao').toUpperCase();
    const ehFormatoDi = /^\d{2}\/\d+-\d$/.test(chaveDocBruta) || /^\d{2}BR[0-9A-Z]+$/i.test(chaveDocBruta);
    const numDi = numDiInformado || (ehFormatoDi ? chaveDocBruta : '');

    const chaveDocDig = ehFormatoDi ? '' : chaveDocBruta.replace(/\D/g, '');
    let chaveDocPersistida: string | null = null;
    let chaveDvInvalido = false;
    if (chaveDocDig.length > 0) {
      chaveDocPersistida = chaveDocDig.slice(0, 44);
      if (chaveDocDig.length === 44 && validarChaveNfeModulo11(chaveDocDig)) {
        chaveDvInvalido = false;
      } else {
        chaveDvInvalido = true;
        alertas.push({
          linhaPlanilha: numLinha,
          id_item_sku: sku,
          codigo: 'CHAVE_NFE_DV_INVALIDO',
          mensagem: `Chave NF-e "${chaveDocBruta}" possui falha de tamanho/DV Módulo 11 (ingerida como PENDENTE_CHAVE_DV_INVALIDO até saneamento).`,
        });
      }
    }

    const fornDocBruto = extrairValorCampoLinha(linha, inverso, 'cnpj_cpf_fornecedor');
    const fornDocLimpo = sanitizarCnpjOuCpfOpcional(fornDocBruto);
    const origem: OrigemAquisicaoEstoque =
      origemRaw.startsWith('IMPORT') ||
      origemRaw === 'EXTERIOR' ||
      origemRaw === 'IMP' ||
      (!origemRaw && Boolean(numDi))
        ? 'IMPORTADO'
        : 'NACIONAL';
    const modRaw = extrairValorCampoLinha(linha, inverso, 'modalidade_aliquota').toUpperCase();
    const modalidade = modRaw === 'AD_REM' ? 'AD_REM' : 'AD_VALOREM';

    const qtdParcStr =
      lerDecimalOpcionalComAlerta(
        extrairValorCampoLinha(linha, inverso, 'qtd_parcela'),
        'qtd_parcela',
        numLinha,
        sku,
        alertas
      ) ?? qtdStr;
    const custoParcStr =
      lerDecimalOpcionalComAlerta(
        extrairValorCampoLinha(linha, inverso, 'custo_irpj_parcela'),
        'custo_irpj_parcela',
        numLinha,
        sku,
        alertas
      ) ?? totStr;
    const pctElegStr = normalizarProporcaoAbertura(
      extrairValorCampoLinha(linha, inverso, 'pct_elegivel_abertura'),
      numLinha,
      sku,
      alertas
    );

    const parcelaId = gerarUuidV4Seguro();
    const statusSefaz = extrairValorCampoLinha(linha, inverso, 'status_sefaz').toUpperCase() || null;
    const docIdoneoRaw = extrairValorCampoLinha(linha, inverso, 'doc_fiscal_idoneo');
    const docIdoneoBase = docIdoneoRaw
      ? parseBoolPlanilha(docIdoneoRaw, false)
      : Boolean(
          chaveDocPersistida &&
            !chaveDvInvalido &&
            statusSefaz !== 'CANCELADA' &&
            statusSefaz !== 'DENEGADA'
        );

    const dtEmissaoIso = normalizarDataPlanilhaIso(extrairValorCampoLinha(linha, inverso, 'dt_emissao'));
    const dtEntradaIso = normalizarDataPlanilhaIso(extrairValorCampoLinha(linha, inverso, 'dt_entrada'));
    const cstPisEntrada = normalizarCst2DigitosOpcional(
      extrairValorCampoLinha(linha, inverso, 'cst_pis_entrada')
    );
    const cstCofinsEntrada = normalizarCst2DigitosOpcional(
      extrairValorCampoLinha(linha, inverso, 'cst_cofins_entrada')
    );
    const dtAquisicaoIso =
      normalizarDataPlanilhaIso(extrairValorCampoLinha(linha, inverso, 'dt_aquisicao')) ??
      dtEmissaoIso;
    const emTransito = parseBoolPlanilha(
      extrairValorCampoLinha(linha, inverso, 'em_transito'),
      false
    );
    const custoMoGgfExpurgo = lerDecimalOpcionalComAlerta(
      extrairValorCampoLinha(linha, inverso, 'custo_mo_ggf_expurgo'),
      'custo_mo_ggf_expurgo',
      numLinha,
      sku,
      alertas
    );
    const valorDevolucaoPreEnvio = lerDecimalOpcionalComAlerta(
      extrairValorCampoLinha(linha, inverso, 'valor_devolucao_pre_envio'),
      'valor_devolucao_pre_envio',
      numLinha,
      sku,
      alertas
    );

    const metadataObj: Record<string, unknown> = {};
    if (chaveDvInvalido) {
      metadataObj.chave_dv_invalido = true;
      metadataObj.chave_doc_informada = chaveDocBruta;
    }
    if (cstPisEntrada) metadataObj.cst_pis_entrada = cstPisEntrada;
    if (cstCofinsEntrada) metadataObj.cst_cofins_entrada = cstCofinsEntrada;
    if (dtAquisicaoIso && extrairValorCampoLinha(linha, inverso, 'dt_aquisicao')) {
      metadataObj.dt_aquisicao = dtAquisicaoIso;
    }
    if (emTransito) metadataObj.em_transito = true;
    if (custoMoGgfExpurgo !== null) metadataObj.custo_mo_ggf_expurgo = custoMoGgfExpurgo;
    if (valorDevolucaoPreEnvio !== null) {
      metadataObj.valor_devolucao_pre_envio = valorDevolucaoPreEnvio;
    }
    const metadataParcela: Record<string, unknown> | null =
      Object.keys(metadataObj).length > 0 ? metadataObj : null;

    const regimeEntBruto = extrairValorCampoLinha(linha, inverso, 'regime_entrada_pis_cofins');
    const regimeEntNormRaw = regimeEntBruto.trim().toUpperCase().replace(/[\s-]+/g, '_') ;
    const apropRaw = extrairValorCampoLinha(linha, inverso, 'apropriou_cred_2024_2026');
    const apropUpper = apropRaw.trim().toUpperCase();
    let apropriouCred = false;
    if (regimeEntNormRaw === 'TRIBUTADO_INTEGRAL_NC') {
      apropriouCred = true;
      if (apropRaw && ['0', 'N', 'NAO', 'NÃO', 'FALSE', 'FALSO', 'NO'].includes(apropUpper)) {
        alertas.push({
          linhaPlanilha: numLinha,
          id_item_sku: sku,
          codigo: 'CONFLITO_TRIBUTADO_NC_APROPRIOU_FALSE',
          mensagem:
            'regime_entrada_pis_cofins="TRIBUTADO_INTEGRAL_NC" prevalece sobre apropriou_cred_2024_2026 falso (glosa art. 381 LC 214/2025).',
        });
      }
    } else if (apropRaw) {
      if (['1', 'S', 'SIM', 'TRUE', 'VERDADEIRO', 'Y', 'YES'].includes(apropUpper)) {
        apropriouCred = true;
      } else if (!['0', 'N', 'NAO', 'NÃO', 'FALSE', 'FALSO', 'NO'].includes(apropUpper)) {
        alertas.push({
          linhaPlanilha: numLinha,
          id_item_sku: sku,
          codigo: 'BOOLEANO_INVALIDO',
          mensagem: `Valor inválido em "apropriou_cred_2024_2026": "${apropRaw}" (aplicado fallback false).`,
        });
      }
    }

    parcelas.push({
      id: parcelaId,
      inventario_item_id: item.id,
      origem_aquisicao: origem,
      modalidade_aliquota: modalidade,
      tipo_fornecedor: normalizarTipoFornecedor(
        extrairValorCampoLinha(linha, inverso, 'tipo_fornecedor'),
        fornDocLimpo,
        origem
      ),
      cnpj_cpf_fornecedor: fornDocLimpo,
      tipo_doc_fiscal: origem === 'IMPORTADO' && numDi ? 'DI' : chaveDocPersistida ? 'NFE' : null,
      chave_doc: chaveDocPersistida,
      dt_emissao: dtEmissaoIso,
      dt_entrada: dtEntradaIso,
      status_sefaz: statusSefaz,
      doc_fiscal_idoneo:
        origem === 'IMPORTADO' && numDi && !docIdoneoRaw
          ? true
          : chaveDvInvalido
            ? false
            : docIdoneoBase,
      regime_comprador_aquisicao: params.lote.regime_irpj_2026,
      regime_entrada_pis_cofins: normalizarRegimeEntrada(regimeEntBruto),
      apropriou_cred_2024_2026: apropriouCred,
      pct_elegivel_abertura: pctElegStr,
      qtd_parcela: qtdParcStr,
      custo_irpj_parcela: custoParcStr,
      desc_est_codigo: extrairValorCampoLinha(linha, inverso, 'desc_est_codigo') || null,
      cst_pis: extrairValorCampoLinha(linha, inverso, 'cst_pis') || '50',
      cst_cofins: extrairValorCampoLinha(linha, inverso, 'cst_cofins') || '50',
      ...(cstPisEntrada ? { cst_pis_entrada: cstPisEntrada } : {}),
      ...(cstCofinsEntrada ? { cst_cofins_entrada: cstCofinsEntrada } : {}),
      ...(dtAquisicaoIso ? { dt_aquisicao: dtAquisicaoIso } : {}),
      ...(emTransito ? { em_transito: true } : {}),
      ...(custoMoGgfExpurgo !== null ? { custo_mo_ggf_expurgo: custoMoGgfExpurgo } : {}),
      ...(valorDevolucaoPreEnvio !== null
        ? { valor_devolucao_pre_envio: valorDevolucaoPreEnvio }
        : {}),
      status_elegibilidade: 'PENDENTE_ANALISE',
      metadata_json: metadataParcela,
    });

    if (origem === 'IMPORTADO' && numDi) {
      const dtImpBruta = extrairValorCampoLinha(linha, inverso, 'data_importacao');
      const dtImpNorm = normalizarDataPlanilhaIso(dtImpBruta);
      if (!dtImpNorm) {
        alertas.push({
          linhaPlanilha: numLinha,
          id_item_sku: sku,
          codigo: 'DATA_IMPORTACAO_FALLBACK',
          mensagem: `Data de importação ausente ou inválida ("${dtImpBruta}"); aplicado fallback 2026-06-15 para revisão.`,
        });
      }
      const dtImp = dtImpNorm ?? '2026-06-15';
      detalhesImportacao.push({
        parcela_id: parcelaId,
        numero_di_duimp: numDi,
        item_documento_importacao:
          extrairValorCampoLinha(linha, inverso, 'item_documento_importacao') || null,
        data_importacao: dtImp,
        unidade_tributacao_imp:
          extrairValorCampoLinha(linha, inverso, 'unidade_tributacao_imp') || null,
        fator_conversao_unid:
          lerDecimalOpcionalComAlerta(
            extrairValorCampoLinha(linha, inverso, 'fator_conversao_unid'),
            'fator_conversao_unid',
            numLinha,
            sku,
            alertas
          ) ?? '1',
        quantidade_importada:
          lerDecimalOpcionalComAlerta(
            extrairValorCampoLinha(linha, inverso, 'quantidade_importada'),
            'quantidade_importada',
            numLinha,
            sku,
            alertas
          ) ?? qtdParcStr,
        quantidade_saldo_elegivel:
          lerDecimalOpcionalComAlerta(
            extrairValorCampoLinha(linha, inverso, 'quantidade_saldo_elegivel'),
            'quantidade_saldo_elegivel',
            numLinha,
            sku,
            alertas
          ) ?? qtdParcStr,
        valor_aduaneiro:
          lerDecimalOpcionalComAlerta(
            extrairValorCampoLinha(linha, inverso, 'valor_aduaneiro'),
            'valor_aduaneiro',
            numLinha,
            sku,
            alertas
          ) ?? custoParcStr,
        pis_imp_efetivamente_pago:
          lerDecimalOpcionalComAlerta(
            extrairValorCampoLinha(linha, inverso, 'pis_imp_efetivamente_pago'),
            'pis_imp_efetivamente_pago',
            numLinha,
            sku,
            alertas
          ) ?? '0',
        cofins_imp_paga_bruta:
          lerDecimalOpcionalComAlerta(
            extrairValorCampoLinha(linha, inverso, 'cofins_imp_paga_bruta'),
            'cofins_imp_paga_bruta',
            numLinha,
            sku,
            alertas
          ) ?? '0',
        adicional_cofins_art8_p21_pago:
          lerDecimalOpcionalComAlerta(
            extrairValorCampoLinha(linha, inverso, 'adicional_cofins_art8_p21_pago'),
            'adicional_cofins_art8_p21_pago',
            numLinha,
            sku,
            alertas
          ) ?? '0',
        aliq_pis_imp: lerDecimalOpcionalComAlerta(
          extrairValorCampoLinha(linha, inverso, 'aliq_pis_imp'),
          'aliq_pis_imp',
          numLinha,
          sku,
          alertas
        ),
        aliq_cofins_imp_cheia: lerDecimalOpcionalComAlerta(
          extrairValorCampoLinha(linha, inverso, 'aliq_cofins_imp_cheia'),
          'aliq_cofins_imp_cheia',
          numLinha,
          sku,
          alertas
        ),
        comprovante_recolhimento:
          extrairValorCampoLinha(linha, inverso, 'comprovante_recolhimento') || null,
      });
    }
  }

  return {
    estabelecimentos: Array.from(estabelecimentosPorCnpj.values()),
    itens: Array.from(itensPorChave.values()),
    parcelas,
    detalhesImportacao,
    composicoes,
    quarentena,
    alertas,
  };
}

/**
 * Gera os 3 modelos oficiais CSV UTF-8 com BOM (abertura fiel no Excel sem perda de zeros à esquerda).
 */
export function gerarModeloPlanilhaCsv(tipo: TipoModeloPlanilhaEstoque): {
  filename: string;
  content: string;
} {
  if (tipo === 'importacao') {
    const cab = [
      'cnpj_estabelecimento',
      'cod_deposito',
      'id_item_sku',
      'descricao_item',
      'ncm',
      'tipo_item_sped',
      'unidade_medida',
      'quantidade',
      'custo_unitario_irpj',
      'custo_total_irpj',
      'origem_aquisicao',
      'modalidade_aliquota',
      'desc_est_codigo',
      'regime_entrada_pis_cofins',
      'numero_di_duimp',
      'data_importacao',
      'unidade_tributacao_imp',
      'fator_conversao_unid',
      'quantidade_importada',
      'quantidade_saldo_elegivel',
      'valor_aduaneiro',
      'pis_imp_efetivamente_pago',
      'cofins_imp_paga_bruta',
      'adicional_cofins_art8_p21_pago',
      'aliq_pis_imp',
      'aliq_cofins_imp_cheia',
      'cst_pis_entrada',
      'cst_cofins_entrada',
      'dt_aquisicao',
      'em_transito',
      'custo_mo_ggf_expurgo',
      'valor_devolucao_pre_envio',
    ].join(';');
    const l1 = [
      '80815574000157',
      'PRINCIPAL',
      'IMP-ADVAL-001',
      'Rolamento Importado Precisão',
      '84821010',
      '00',
      'UN',
      '50',
      '120,00',
      '6000,00',
      'IMPORTADO',
      'AD_VALOREM',
      '2',
      'CUMULATIVO',
      '26/0001234-5',
      '2026-06-15',
      'UN',
      '1',
      '100',
      '50',
      '5000,00',
      '105,00',
      '512,50',
      '30,00',
      '2,10',
      '10,25',
      '',
      '',
      '2026-06-15',
      'NAO',
      '',
      '',
    ].join(';');
    const l2 = [
      '80815574000157',
      'PRINCIPAL',
      'IMP-ADREM-002',
      'Bebida Importada Regime Específico',
      '22030000',
      '00',
      'CX',
      '10',
      '50,00',
      '500,00',
      'IMPORTADO',
      'AD_REM',
      '21',
      'CUMULATIVO',
      '26/0009999-1',
      '2026-08-10',
      'L',
      '12',
      '10',
      '10',
      '450,00',
      '0,00',
      '0,00',
      '0,00',
      '0,20',
      '0,80',
      '',
      '',
      '2026-08-10',
      'NAO',
      '',
      '',
    ].join(';');
    return {
      filename: 'modelo_estoque_cbs_importacao.csv',
      content: `\uFEFF${cab}\r\n${l1}\r\n${l2}\r\n`,
    };
  }

  if (tipo === 'industria') {
    const cab = [
      'cnpj_estabelecimento',
      'cod_deposito',
      'id_item_sku',
      'descricao_item',
      'ncm',
      'tipo_item_sped',
      'unidade_medida',
      'quantidade',
      'custo_unitario_irpj',
      'custo_total_irpj',
      'cod_cta',
      'origem_aquisicao',
      'regime_entrada_pis_cofins',
      'doc_fiscal_idoneo',
      'tipo_componente',
      'descricao_componente',
      'quantidade_empregada',
      'custo_empregado',
      'cst_pis_entrada',
      'cst_cofins_entrada',
      'dt_aquisicao',
      'em_transito',
      'custo_mo_ggf_expurgo',
      'valor_devolucao_pre_envio',
    ].join(';');
    const l1 = [
      '80815574000157',
      'FAB-01',
      'PA-001',
      'Equipamento Montado Linha A',
      '84821010',
      '04',
      'UN',
      '10',
      '100,00',
      '1000,00',
      '1.1.04.02.001',
      'NACIONAL',
      'CUMULATIVO',
      'SIM',
      'MP',
      'Chapa Aço Fornecedor PJ',
      '10',
      '400,00',
      '',
      '',
      '2027-02-10',
      'NAO',
      '500,00',
      '0,00',
    ].join(';');
    const l2 = [
      '80815574000157',
      'FAB-01',
      'PA-001',
      'Equipamento Montado Linha A',
      '84821010',
      '04',
      'UN',
      '10',
      '100,00',
      '1000,00',
      '1.1.04.02.001',
      'NACIONAL',
      'CUMULATIVO',
      'SIM',
      'EMBALAGEM',
      'Caixa Papelão Reforçada',
      '10',
      '100,00',
      '',
      '',
      '2027-02-10',
      'NAO',
      '0,00',
      '0,00',
    ].join(';');
    const l3 = [
      '80815574000157',
      'FAB-01',
      'PA-001',
      'Equipamento Montado Linha A',
      '84821010',
      '04',
      'UN',
      '10',
      '100,00',
      '1000,00',
      '1.1.04.02.001',
      'NACIONAL',
      'CUMULATIVO',
      'SIM',
      'MO',
      'Mão de Obra Direta + GGF (glosa legal)',
      '10',
      '500,00',
      '',
      '',
      '2027-02-10',
      'NAO',
      '0,00',
      '0,00',
    ].join(';');
    return {
      filename: 'modelo_estoque_cbs_industria.csv',
      content: `\uFEFF${cab}\r\n${l1}\r\n${l2}\r\n${l3}\r\n`,
    };
  }

  const cabComercio = [
    'cnpj_estabelecimento',
    'cod_deposito',
    'id_item_sku',
    'descricao_item',
    'ncm',
    'tipo_item_sped',
    'ind_prop',
    'condicao_estado_bem',
    'unidade_medida',
    'quantidade',
    'custo_unitario_irpj',
    'custo_total_irpj',
    'cod_cta',
    'origem_aquisicao',
    'tipo_fornecedor',
    'cnpj_cpf_fornecedor',
    'chave_doc',
    'dt_emissao',
    'status_sefaz',
    'doc_fiscal_idoneo',
    'regime_entrada_pis_cofins',
    'desc_est_codigo',
    'cst_pis_entrada',
    'cst_cofins_entrada',
    'dt_aquisicao',
    'em_transito',
    'custo_mo_ggf_expurgo',
    'valor_devolucao_pre_envio',
  ].join(';');
  const c1 = [
    '80815574000157',
    'PRINCIPAL',
    'COM-001',
    'Mercadoria Revenda Tributada Cumulativo',
    '84821010',
    '00',
    '0',
    'NOVO',
    'UN',
    '100',
    '50,00',
    '5000,00',
    '1.1.04.01.001',
    'NACIONAL',
    'PJ_REGIME_NORMAL',
    '11222333000181',
    '41261000842602000277550040004033001047846354',
    '2026-10-15',
    'AUTORIZADA',
    'SIM',
    'CUMULATIVO',
    '1',
    '',
    '',
    '2026-10-15',
    'NAO',
    '',
    '',
  ].join(';');
  const c2 = [
    '80815574000157',
    'PRINCIPAL',
    'COM-USO-07',
    'Material Uso e Consumo (Glosa Legal)',
    '39269090',
    '07',
    '0',
    'NOVO',
    'UN',
    '10',
    '20,00',
    '200,00',
    '1.1.04.01.099',
    'NACIONAL',
    'PJ_REGIME_NORMAL',
    '11222333000181',
    '41261000842602000277550040004033001047846354',
    '2026-10-15',
    'AUTORIZADA',
    'SIM',
    'CUMULATIVO',
    '1',
    '',
    '',
    '2026-10-15',
    'NAO',
    '',
    '',
  ].join(';');
  return {
    filename: 'modelo_estoque_cbs_comercio.csv',
    content: `\uFEFF${cabComercio}\r\n${c1}\r\n${c2}\r\n`,
  };
}
