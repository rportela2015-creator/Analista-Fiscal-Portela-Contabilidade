/**
 * Resolução Dinâmica de CFOP (Código Fiscal de Operações e Prestações)
 * Aplicativo MCM - Auditoria Fiscal, NCM e Precificação
 *
 * Determina o CFOP cruzando a Natureza da Operação (Entrada/Saída),
 * Localização Geográfica (Interna, Interestadual, Exterior) e o Tratamento Tributário
 * expresso pelo CST do ICMS (ex: ST, Diferimento, Isenção, Tributação Normal),
 * desvinculando o CFOP da dependência estática do NCM.
 */

import type { Operacao, Finalidade } from './parametrizacao';
import { resolverTributacaoSaida } from './fiscal/matriz-tributaria-saida';

export type NaturezaOperacao = 'entrada' | 'saida';

export interface DadosOperacao {
  operacao?: Operacao;
  natureza?: NaturezaOperacao;
  finalidade?: Finalidade;
  origemUf?: string;
  destinoUf?: string;
  isDevolucao?: boolean;
  destinatarioContribuinte?: boolean;
  producaoPropria?: boolean;
  empresaSubstitutaSt?: boolean;
}

export interface ParametrosCfopResolver {
  natureza?: NaturezaOperacao;       // 'saida' (padrão) ou 'entrada'
  operacao?: Operacao;               // 'interna', 'interestadual', 'importacao', 'exportacao'
  finalidade?: Finalidade;           // 'comercializacao', 'industrializacao', 'consumo', 'ativo'
  cst: string;                       // CST ou CSOSN (ex: '00', '10', '20', '40', '51', '60', '500')
  temSt?: boolean;                   // Flag explícita de Substituição Tributária
  isDevolucao?: boolean;             // Flag de operação de devolução/retorno
  destinatarioContribuinte?: boolean;
  producaoPropria?: boolean;
  empresaSubstitutaSt?: boolean;
}

/**
 * Deriva o prefixo do CFOP (1º dígito) com base na natureza e localização da operação.
 */
export function determinarPrefixoCfop(operacao: Operacao, natureza: NaturezaOperacao = 'saida'): string {
  if (natureza === 'saida') {
    switch (operacao) {
      case 'interna':
        return '5';
      case 'interestadual':
        return '6';
      case 'exportacao':
        return '7';
      default:
        return '5';
    }
  } else {
    // entrada
    switch (operacao) {
      case 'interna':
        return '1';
      case 'interestadual':
        return '2';
      case 'importacao':
        return '3';
      default:
        return '1';
    }
  }
}

/**
 * Função principal: Determina o CFOP de forma dinâmica cruzando a Operação com o CST.
 *
 * @param operacao - Operacao ('interna', 'interestadual', 'importacao', 'exportacao') ou objeto completo
 * @param cst - CST do ICMS ('00', '10', '20', '40', '41', '50', '51', '60', '70', '90' ou CSOSN)
 * @returns Código CFOP formatado de 4 dígitos (ex: '5102', '5405', '6403', '1556')
 */
export function determinarCfop(
  operacaoOuParams: Operacao | ParametrosCfopResolver,
  cstParam?: string
): string {
  let opts: ParametrosCfopResolver;

  if (typeof operacaoOuParams === 'string') {
    opts = {
      operacao: operacaoOuParams,
      cst: cstParam || '00',
      natureza: 'saida',
      finalidade: 'comercializacao',
    };
  } else {
    opts = {
      natureza: 'saida',
      operacao: 'interna',
      finalidade: 'comercializacao',
      ...operacaoOuParams,
    };
  }

  const natureza = opts.natureza || 'saida';
  const operacao = opts.operacao || 'interna';
  const finalidade = opts.finalidade || 'comercializacao';
  const cstLimpo = (opts.cst || '').replace(/\D/g, '').slice(-2).padStart(2, '0');
  const csosnLimpo = (opts.cst || '').replace(/\D/g, '');
  const prefixo = determinarPrefixoCfop(operacao, natureza);

  // Identificação de Substituição Tributária
  const isSt =
    opts.temSt === true ||
    cstLimpo === '10' ||
    cstLimpo === '30' ||
    cstLimpo === '60' ||
    cstLimpo === '70' ||
    csosnLimpo === '201' ||
    csosnLimpo === '202' ||
    csosnLimpo === '203' ||
    csosnLimpo === '500';

  // ---------------------------------------------------------------------------
  // 1. OPERAÇÕES DE SAÍDA (Prefixos 5, 6, 7)
  // ---------------------------------------------------------------------------
  if (natureza === 'saida') {
    // Exterior / Exportação
    if (operacao === 'exportacao') {
      return '7102'; // Venda de mercadoria adquirida ou recebida de terceiros para o exterior
    }

    // Devolução de compra
    if (opts.isDevolucao) {
      if (isSt) return `${prefixo}411`; // Devolução de compra de mercadoria sujeita a ST
      return `${prefixo}202`;           // Devolução de compra para comercialização
    }

    // Regras de ST e Saída delegadas ao SSOT (matriz-tributaria-saida.ts)
    const ehSubstituto =
      Boolean(opts.empresaSubstitutaSt) ||
      cstLimpo === '10' ||
      cstLimpo === '30' ||
      cstLimpo === '70' ||
      csosnLimpo === '201' ||
      csosnLimpo === '202' ||
      csosnLimpo === '203';

    return resolverTributacaoSaida({
      regime: csosnLimpo.length === 3 ? 'simples' : 'presumido',
      operacao,
      finalidade,
      producaoPropria: opts.producaoPropria ?? finalidade === 'industrializacao',
      destinatarioContribuinte: opts.destinatarioContribuinte ?? true,
      temSt: isSt,
      empresaSubstitutaSt: ehSubstituto,
    }).cfop;
  }

  // ---------------------------------------------------------------------------
  // 2. OPERAÇÕES DE ENTRADA (Prefixos 1, 2, 3)
  // ---------------------------------------------------------------------------
  // Exterior / Importação
  if (operacao === 'importacao') {
    if (finalidade === 'industrializacao') return '3101';
    if (finalidade === 'consumo') return '3556';
    if (finalidade === 'ativo') return '3551';
    return '3102'; // Importação para comercialização
  }

  // Devolução de venda
  if (opts.isDevolucao) {
    if (isSt) return `${prefixo}411`;
    return `${prefixo}202`;
  }

  // Entrada para Uso e Consumo
  if (finalidade === 'consumo') {
    if (isSt) return `${prefixo}407`; // Compra de mercadoria para uso ou consumo com ST
    return `${prefixo}556`;           // Compra de material para uso ou consumo
  }

  // Entrada para Ativo Imobilizado
  if (finalidade === 'ativo') {
    if (isSt) return `${prefixo}406`; // Compra de bem para o ativo imobilizado com ST
    return `${prefixo}551`;           // Compra de bem para o ativo imobilizado
  }

  // Entrada para Industrialização
  if (finalidade === 'industrializacao') {
    if (isSt) return `${prefixo}401`; // Compra para industrialização em operação sujeita a ST
    return `${prefixo}101`;           // Compra para industrialização
  }

  // Entrada para Revenda / Comercialização
  if (isSt) {
    return `${prefixo}403`;           // Compra para comercialização em operação com mercadoria sujeita a ST
  }

  return `${prefixo}102`;             // Compra para comercialização normal
}

/**
 * Função utilitária de conveniência para determinação de CFOP com desacoplamento completo de NCM.
 *
 * @param operacao - Objeto de dados da operação ou string ('interna', 'interestadual', etc.)
 * @param cst - Código CST ou CSOSN do ICMS
 * @param temSubstituicao - Booleano indicando se a mercadoria/operação está sujeita a Substituição Tributária
 * @returns CFOP resultante de 4 dígitos
 */
export function determinarCfopDaOperacao(
  operacao: Operacao | DadosOperacao,
  cst: string,
  temSubstituicao?: boolean
): string {
  if (typeof operacao === 'string') {
    return determinarCfop({
      operacao,
      cst,
      temSt: temSubstituicao,
      natureza: 'saida',
      finalidade: 'comercializacao',
    });
  }
  return determinarCfop({
    ...operacao,
    cst,
    temSt: temSubstituicao !== undefined ? temSubstituicao : undefined,
  });
}


// ---------------------------------------------------------------------------
// 3. MATRIZ DETERMINÍSTICA DE CFOP DE ESCRITURAÇÃO DE ENTRADA (Etapa A3 — A0-07)
// ---------------------------------------------------------------------------

export type DestinacaoEntradaCfop = 'revenda' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado';

export type NaturezaEntradaCfop = 'compra' | 'bonificacao' | 'amostra_gratis' | 'transferencia' | 'devolucao_venda';

/**
 * Normaliza rótulos de destinação vindos da UI ("Uso/Consumo", "uso e consumo", "Ativo Imobilizado",
 * "Industrialização", "Revenda", "Comercialização", "insumo_industrial"...) para o vocabulário canônico da matriz.
 * Retorna `undefined` quando o rótulo é ausente/ambíguo (jamais assume isenção silenciosamente).
 */
export function normalizarDestinacaoParaCfopEntrada(raw?: string | null): DestinacaoEntradaCfop | undefined {
  const v = String(raw ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s/\\-]+/g, '_');
  if (!v) return undefined;
  if (v === 'revenda' || v === 'comercializacao' || v === 'comercio') return 'revenda';
  if (v === 'industrializacao' || v === 'insumo_industrial' || v === 'insumo' || v === 'producao') return 'industrializacao';
  if (v === 'uso_consumo' || v === 'uso_e_consumo' || v === 'consumo' || v === 'uso') return 'uso_consumo';
  if (v === 'ativo_imobilizado' || v === 'ativo' || v === 'imobilizado') return 'ativo_imobilizado';
  return undefined;
}

/**
 * Infere a natureza da operação de entrada a partir do CFOP de SAÍDA do emitente (terceiro).
 * `x910` → bonificação/doação/brinde; transferências (`x151/x152/x153/x552/x557`) → LC 204/2023;
 * devoluções (`x201/x202/x410/x411`) → devolução de venda; demais → compra.
 */
export function inferirNaturezaEntradaPorCfopEmitente(cfopEmitente?: string | null): NaturezaEntradaCfop {
  const d = String(cfopEmitente ?? '').replace(/\D/g, '');
  const sufixo = d.slice(1);
  if (sufixo === '910') return 'bonificacao';
  if (sufixo === '911') return 'amostra_gratis';
  if (['151', '152', '153', '552', '557'].includes(sufixo)) return 'transferencia';
  if (['201', '202', '410', '411'].includes(sufixo)) return 'devolucao_venda';
  return 'compra';
}

export interface ParametrosCfopEntradaEscrituracao {
  /** CFOP de saída do emitente (5xxx/6xxx/7xxx) ou CFOP de entrada já escriturado (1xxx/2xxx). */
  cfopEmitente?: string | null;
  /** Rótulo da destinação (UI ou canônico). */
  destinacao?: string | null;
  ufOrigem?: string | null;
  ufDestino?: string | null;
  /** Força ST; por padrão infere-se do CFOP do emitente (54xx/64xx) e dos CFOPs de entrada 14xx/24xx. */
  temSt?: boolean;
  /** Status trivalente do binômio NCM × Segmento/CEST no Anexo IX do RICMS/PR. */
  statusSt?: 'SUJEITO_ST' | 'EXCLUIDO_ST_PR' | 'PENDENTE_CONFERENCIA_ANEXO_IX' | 'FORA_ANEXO_IX_PR' | 'MONOFASICO_AD_REM';
  /** CST ICMS do XML (ex.: '10', '60', '70'). */
  cstIcms?: string | null;
  /** CSOSN do XML (ex.: '201', '202', '500'). */
  csosn?: string | null;
  /** Valor de ICMS-ST destacado no item XML. */
  vIcmsSt?: number | null;
  /** Marcação explícita de ST válida retida/cobrada no XML em operação interna. */
  stValidaRetidaXml?: boolean;
  /** Quando true (`CEST_XML_DIVERGENTE_ANEXO_IX_PR`), bloqueia ST na entrada (usa 2102/1102). */
  cestDivergente?: boolean;
  /** Quando true (ST destacada na origem em item EXCLUIDO_ST_PR), bloqueia 2403/1403 na entrada. */
  stRetidaIndevidamente?: boolean;
  /** Natureza explícita; por padrão infere-se do CFOP do emitente. */
  natureza?: NaturezaEntradaCfop;
  /** Finalidade da NF-e (`1` normal, `4` devolução). `1` + CFOP de venda força natureza `compra`. */
  finNFe?: string | number | null;
}

const CFOPS_VENDA_REGULAR = new Set([
  '5101', '5102', '5103', '5104', '5105', '5401', '5403', '5404', '5405',
  '6101', '6102', '6103', '6104', '6105', '6401', '6403', '6404',
]);

/** CFOPs de entrada reservados a devolução de venda (nunca em compra regular). */
export const CFOPS_DEVOLUCAO_ENTRADA = new Set([
  '1201', '1202', '1203', '1204', '1410', '1411',
  '2201', '2202', '2203', '2204', '2410', '2411',
]);

const CFOPS_DEVOLUCAO_ORIGEM = new Set([
  '1201', '1202', '1203', '1204', '1410', '1411',
  '2201', '2202', '2203', '2204', '2410', '2411',
  '5201', '5202', '5203', '5204', '5410', '5411',
  '6201', '6202', '6203', '6204', '6410', '6411',
]);

export interface ParametrosSanitizacaoCfopEntrada extends ParametrosCfopEntradaEscrituracao {
  cfopEntradaCandidato?: string | null;
  naturezaOperacao?: string | null;
}

/** Verdadeiro somente para devolução genuína (finNFe=4, CFOP de origem de devolução ou natOp de devolução fora de finNFe=1). */
export function ehDevolucaoGenuina(p: ParametrosSanitizacaoCfopEntrada): boolean {
  const fin = String(p.finNFe ?? '').trim();
  if (fin === '4') return true;
  const orig = String(p.cfopEmitente ?? '').replace(/\D/g, '');
  if (CFOPS_DEVOLUCAO_ORIGEM.has(orig)) return true;
  if (fin !== '1' && /devolu[cç][aã]o/i.test(String(p.naturezaOperacao ?? ''))) return true;
  return false;
}

/**
 * Rejeita CFOPs de devolução (`x201/x202/x410/x411`) sugeridos para compras regulares e recalcula
 * via matriz determinística. Preserva o candidato quando a operação é devolução genuína.
 */
export function sanitizarCfopEntradaContraDevolucaoIndevida(p: ParametrosSanitizacaoCfopEntrada): string | undefined {
  const cand = String(p.cfopEntradaCandidato ?? '').replace(/\D/g, '');
  const candValido = /^[12]\d{3}$/.test(cand);
  const devolucao = ehDevolucaoGenuina(p);
  if (candValido && (!CFOPS_DEVOLUCAO_ENTRADA.has(cand) || devolucao)) return cand;
  const recalculado = resolverCfopEntradaEscrituracao({
    ...p,
    natureza: devolucao ? 'devolucao_venda' : (p.natureza === 'devolucao_venda' ? 'compra' : p.natureza),
    destinacao: p.destinacao ?? 'revenda',
  });
  return recalculado ?? (candValido && !CFOPS_DEVOLUCAO_ENTRADA.has(cand) ? cand : undefined);
}

/** Adquirente optante pelo Simples Nacional / MEI (CRT 1/4) — entrada PIS/COFINS CST 49. */
export function ehSimplesNacionalRegime(regime?: string | null, crt?: string | number | null): boolean {
  const c = String(crt ?? '').trim();
  if (c === '1' || c === '4') return true;
  if (c === '2' || c === '3') return false;
  const r = String(regime ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return /simples|\bmei\b|\bsn\b/.test(r);
}

/**
 * Matriz determinística de CFOP de Escrituração de Entrada (interna 1xxx / interestadual 2xxx):
 *  - Revenda 102 | ST 403 · Industrialização 101 | ST 401 · Uso/Consumo 556 | ST 407 · Ativo 551 | ST 406
 *  - Bonificação/Doação/Brinde 910
 *  - Transferência (LC 204/2023): revenda 152, indústria 151, uso/consumo 557, ativo 552
 *  - Devolução de venda: revenda 202, produção 201, com ST 411
 * Retorna `undefined` quando a destinação não pode ser determinada.
 */
export function resolverCfopEntradaEscrituracao(p: ParametrosCfopEntradaEscrituracao): string | undefined {
  const destinacao = normalizarDestinacaoParaCfopEntrada(p.destinacao);
  const cfopOrigemLimpo = String(p.cfopEmitente ?? '').replace(/\D/g, '');
  const natureza =
    String(p.finNFe ?? '').trim() === '1' && CFOPS_VENDA_REGULAR.has(cfopOrigemLimpo)
      ? 'compra'
      : (p.natureza ?? inferirNaturezaEntradaPorCfopEmitente(p.cfopEmitente));
  const cLimpo = String(p.cfopEmitente ?? '').replace(/\D/g, '');

  const ufO = String(p.ufOrigem ?? '').toUpperCase();
  const ufD = String(p.ufDestino ?? '').toUpperCase();
  const interestadual =
    cLimpo.startsWith('6') ||
    cLimpo.startsWith('2') ||
    Boolean(ufO && ufD && ufO !== ufD);
  const prefixo = interestadual ? '2' : '1';

  const cstBrutoEnt = String(p.cstIcms ?? '').replace(/\D/g, '');
  const cstLimpoEnt = cstBrutoEnt.length === 2 ? cstBrutoEnt : cstBrutoEnt.length === 1 ? cstBrutoEnt.padStart(2, '0') : '';
  const csosnBrutoEnt = String(p.csosn ?? '').replace(/\D/g, '');
  const csosnLimpoEnt = csosnBrutoEnt.length === 3 ? csosnBrutoEnt : cstBrutoEnt.length === 3 ? cstBrutoEnt : '';
  const bloqueioStAbsoluto =
    p.stRetidaIndevidamente === true ||
    p.statusSt === 'EXCLUIDO_ST_PR' ||
    p.statusSt === 'MONOFASICO_AD_REM';
  const ehStRetidaXml =
    p.stValidaRetidaXml === true ||
    ['10', '60'].includes(cstLimpoEnt) ||
    ['201', '202', '500'].includes(csosnLimpoEnt) ||
    Number(p.vIcmsSt ?? 0) > 0;
  const stInternaValidaXml =
    !interestadual &&
    ehStRetidaXml &&
    !bloqueioStAbsoluto &&
    p.cestDivergente !== true;

  const bloqueioSt =
    bloqueioStAbsoluto ||
    p.cestDivergente === true ||
    (!stInternaValidaXml &&
      (p.statusSt === 'FORA_ANEXO_IX_PR' ||
        p.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX'));
  const temSt =
    !bloqueioSt &&
    (stInternaValidaXml ||
      p.statusSt === 'SUJEITO_ST' ||
      p.temSt === true ||
      cLimpo.startsWith('54') ||
      cLimpo.startsWith('64') ||
      cLimpo.startsWith('14') ||
      cLimpo.startsWith('24') ||
      cLimpo.endsWith('411'));

  if (natureza === 'bonificacao') return `${prefixo}910`;
  if (natureza === 'amostra_gratis') return `${prefixo}911`;

  if (natureza === 'devolucao_venda') {
    if (temSt) return `${prefixo}411`;
    return destinacao === 'industrializacao' ? `${prefixo}201` : `${prefixo}202`;
  }

  if (!destinacao) return undefined;

  if (natureza === 'transferencia') {
    switch (destinacao) {
      case 'revenda':
        return `${prefixo}152`;
      case 'industrializacao':
        return `${prefixo}151`;
      case 'uso_consumo':
        return `${prefixo}557`;
      case 'ativo_imobilizado':
        return `${prefixo}552`;
    }
  }

  switch (destinacao) {
    case 'revenda':
      return temSt ? `${prefixo}403` : `${prefixo}102`;
    case 'industrializacao':
      return temSt ? `${prefixo}401` : `${prefixo}101`;
    case 'uso_consumo':
      return temSt ? `${prefixo}407` : `${prefixo}556`;
    case 'ativo_imobilizado':
      return temSt ? `${prefixo}406` : `${prefixo}551`;
  }
}
