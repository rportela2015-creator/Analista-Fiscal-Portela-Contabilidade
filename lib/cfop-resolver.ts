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
  /** Natureza explícita; por padrão infere-se do CFOP do emitente. */
  natureza?: NaturezaEntradaCfop;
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
  const natureza = p.natureza ?? inferirNaturezaEntradaPorCfopEmitente(p.cfopEmitente);
  const cLimpo = String(p.cfopEmitente ?? '').replace(/\D/g, '');

  const ufO = String(p.ufOrigem ?? '').toUpperCase();
  const ufD = String(p.ufDestino ?? '').toUpperCase();
  const interestadual =
    cLimpo.startsWith('6') ||
    cLimpo.startsWith('2') ||
    Boolean(ufO && ufD && ufO !== ufD);
  const prefixo = interestadual ? '2' : '1';

  const temSt =
    p.temSt === true ||
    cLimpo.startsWith('54') ||
    cLimpo.startsWith('64') ||
    cLimpo.startsWith('14') ||
    cLimpo.startsWith('24') ||
    cLimpo.endsWith('411');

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
