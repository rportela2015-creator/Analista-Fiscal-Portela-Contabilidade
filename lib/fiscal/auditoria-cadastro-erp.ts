/**
 * Motor de Auditoria de Cadastro ERP, Layouts Persistentes, Quarentena, Diff & Reimportação (Etapa E4)
 * 100% isomórfico (DEP-1): ZERO imports de módulos Node (node:fs, node:path, node:crypto).
 * Aritmética financeira e de materialidade executada com DecimalHalfEven.
 */

import type { Dataset } from '../data';
import { DecimalHalfEven } from '../math/decimal-fiscal';
import type {
  AprovacaoItemErp,
  AchadoAuditoriaErp,
  CampoCanonicoErp,
  ClasseAuditoriaCadastroErp,
  ContextoAuditoriaErp,
  DiffCampoErp,
  DivergenciaReimportacaoErp,
  EntradaEnquadramentoTrivalente,
  ItemCadastroErpNormalizado,
  ItemDiffRetornoErp,
  ItemExcluidoRetornoErp,
  ItemFilaPerguntasFamilia,
  LayoutImportacaoErp,
  LinhaQuarentenaErp,
  ResultadoAuditoriaCadastroErpLote,
  ResultadoDiffRetornoErp,
  ResultadoImportacaoLayoutErp,
  ResultadoItemAuditoriaErp,
  ResultadoVerificacaoReimportacaoErp,
} from '../types/enquadramento-trivalente';
import { avaliarAderenciaNcm } from './aderencia-ncm';
import {
  enquadrarOperacaoTrivalente,
  serializarJsonCanonico,
  sha256PuroHex,
} from './enquadramento-trivalente';
import {
  agruparItensEmFamilias,
  construirFilaPerguntasPorFamilia,
} from './fila-perguntas-familia';
import {
  extrairReducaoOficialClassTrib,
  obterClassTribOficial,
} from './reforma-tabela-oficial';

// ============================================================================
// 1. PRESETS OFICIAIS VERSIONADOS DE LAYOUT ERP
// ============================================================================

export const LAYOUT_GENERICO_CSV_V1: LayoutImportacaoErp = {
  layoutId: 'LAYOUT_GENERICO_CSV_V1',
  sistemaOrigem: 'CSV_GENERICO',
  versao: '1.0.0',
  descricao: 'Layout genérico CSV/TSV com autodetecção de delimitador (;, , ou TAB) e cabeçalhos flexíveis.',
  delimitadorPreferencial: 'AUTO',
  colunasObrigatorias: ['codigoErp', 'descricao', 'ncm'],
  mapeamentoColunas: {
    codigoErp: ['codigo_erp', 'codigo', 'cod_prod', 'cod_produto', 'sku', 'id_produto', 'item'],
    descricao: ['descricao', 'desc_produto', 'produto', 'xprod', 'nome_produto', 'denominacao'],
    ncm: ['ncm', 'cod_ncm', 'ncm_sh'],
    exTipi: ['ex', 'ex_tipi', 'extipi'],
    cest: ['cest', 'cod_cest'],
    gtin: ['gtin', 'ean', 'cean', 'cod_barras'],
    unidade: ['un', 'unidade', 'ucom'],
    cstOuCsosnIcms: ['cst_icms', 'csosn', 'cst_csosn_icms', 'cst_ou_csosn_icms', 'icms_cst'],
    cstPisCofins: ['cst_pis_cofins', 'cst_pis', 'pis_cofins_cst'],
    cstIbsCbs: ['cst_ibs_cbs', 'cst_ibscbs', 'ibs_cbs_cst'],
    cClassTrib: ['cclasstrib', 'c_class_trib', 'classtrib', 'cod_classtrib'],
    faturamentoAnualReais: ['faturamento_anual', 'faturamento_anual_reais', 'receita_anual', 'valor_anual'],
    precoUnitarioReais: ['preco_venda', 'preco_unitario', 'valor_unitario', 'vuncom'],
    volumeAnualEstimado: ['volume_anual', 'qtd_anual', 'quantidade_anual'],
    estabelecimentoId: ['estabelecimento', 'estabelecimento_id', 'filial', 'cod_filial'],
  },
};

export const LAYOUT_DOMINIO_SISTEMAS_V1: LayoutImportacaoErp = {
  layoutId: 'LAYOUT_DOMINIO_SISTEMAS_V1',
  sistemaOrigem: 'DOMINIO_SISTEMAS',
  versao: '1.0.0',
  descricao: 'Preset oficial compatível com exportação de produtos do Domínio Sistemas / Thomson Reuters.',
  delimitadorPreferencial: ';',
  colunasObrigatorias: ['codigoErp', 'descricao', 'ncm'],
  mapeamentoColunas: {
    codigoErp: ['cod_produto', 'codigo', 'cod_item', 'codigo_produto', 'codigo_erp'],
    descricao: ['desc_produto', 'descricao', 'descricao_produto', 'produto'],
    ncm: ['ncm', 'codigo_ncm'],
    exTipi: ['ex', 'ex_tipi'],
    cest: ['cest', 'codigo_cest'],
    gtin: ['gtin', 'ean', 'codigo_barras'],
    unidade: ['un', 'unid', 'unidade_medida'],
    cstOuCsosnIcms: ['cst_csosn_icms', 'cst_icms', 'csosn_icms', 'sit_trib_icms'],
    cstPisCofins: ['cst_pis_cofins', 'cst_pis', 'cst_cofins'],
    cstIbsCbs: ['cst_ibs_cbs', 'cst_reforma', 'cst_cbs_ibs'],
    cClassTrib: ['cclasstrib', 'class_trib_ibs_cbs', 'codigo_classtrib'],
    faturamentoAnualReais: ['faturamento_anual', 'receita_bruta_anual', 'valor_movimento_anual'],
    precoUnitarioReais: ['preco_venda', 'valor_venda', 'preco_unitario'],
    volumeAnualEstimado: ['qtd_anual', 'volume_anual'],
    estabelecimentoId: ['cod_filial', 'estabelecimento', 'estabelecimento_id'],
  },
};

const PRIORIDADE_CLASSE_ERP: Record<ClasseAuditoriaCadastroErp, number> = {
  ERP_MAIS_BENEFICO: 1,
  ERP_MAIS_ONEROSO: 2,
  CODIGO_INEXISTENTE_OU_VENCIDO: 3,
  NCM_SUSPEITA: 4,
  INDETERMINADO: 5,
  CONVERGENTE: 6,
};

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function normalizarHeader(h: string): string {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function detectarDelimitador(
  linhaCabecalho: string,
  preferencial?: ';' | ',' | '\t' | 'AUTO'
): ';' | ',' | '\t' {
  if (preferencial && preferencial !== 'AUTO') {
    if (linhaCabecalho.includes(preferencial)) return preferencial;
  }
  const contar = (delim: string): number => {
    let emAspas = false;
    let total = 0;
    for (let i = 0; i < linhaCabecalho.length; i++) {
      const ch = linhaCabecalho[i];
      if (ch === '"') emAspas = !emAspas;
      else if (!emAspas && ch === delim) total++;
    }
    return total;
  };
  const contagem: Array<{ d: ';' | ',' | '\t'; c: number }> = [
    { d: ';', c: contar(';') },
    { d: ',', c: contar(',') },
    { d: '\t', c: contar('\t') },
  ];
  contagem.sort((a, b) => b.c - a.c);
  return contagem[0].c > 0 ? contagem[0].d : ';';
}

function parseLinhaCsv(linha: string, delim: string): string[] {
  const campos: string[] = [];
  let atual = '';
  let emAspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (ch === '"') {
      if (emAspas && linha[i + 1] === '"') {
        atual += '"';
        i++;
      } else {
        emAspas = !emAspas;
      }
    } else if (ch === delim && !emAspas) {
      campos.push(atual.trim());
      atual = '';
    } else {
      atual += ch;
    }
  }
  campos.push(atual.trim());
  return campos;
}

function parseNumeroPtBr(raw?: string | null): { valido: boolean; valor: number } {
  const s = String(raw ?? '').trim();
  if (!s) return { valido: true, valor: 0 };
  const limpo = s.replace(/R\$\s*/gi, '').replace(/\s+/g, '');
  // Se possui vírgula como separador decimal (ex: 1.234,56)
  const normalizado = limpo.includes(',')
    ? limpo.replace(/\./g, '').replace(',', '.')
    : limpo;
  if (!/^-?\d+(?:\.\d+)?$/.test(normalizado)) {
    return { valido: false, valor: NaN };
  }
  const d = new DecimalHalfEven(normalizado);
  if (!d.isFinite() || d.isNegative()) {
    return { valido: false, valor: NaN };
  }
  return { valido: true, valor: d.toDecimalPlaces(2).toNumber() };
}

function construirChaveCanonica(
  empresaId: string,
  estabelecimentoId: string | undefined,
  sistemaOrigem: string,
  codigoErp: string
): string {
  return `${empresaId}::${estabelecimentoId || '*'}::${sistemaOrigem}::${codigoErp}`;
}

export interface OpcoesImportacaoLayoutErp {
  empresaId: string;
  estabelecimentoId?: string;
  layout?: LayoutImportacaoErp;
  mapeamentoCustomizado?: Partial<Record<CampoCanonicoErp, string[]>>;
  colunasEsperadasExplicitas?: string[];
  dataFatoGeradorDefault?: string;
  modeloDfeDefault?: string;
  naturezaOperacaoDefault?: string;
}

/**
 * Importa e normaliza tabela de produtos ERP aplicando layout persistente/preset,
 * detectando mudanças estruturais de layout e enviando linhas inválidas/duplicadas para quarentena.
 */
export function aplicarLayoutImportacaoErp(
  conteudoCsv: string,
  opcoes: OpcoesImportacaoLayoutErp
): ResultadoImportacaoLayoutErp {
  const layout = opcoes.layout ?? LAYOUT_GENERICO_CSV_V1;
  const textoLimpo = String(conteudoCsv ?? '').replace(/^\uFEFF/, '');
  const arquivoHash = sha256PuroHex(textoLimpo);
  const linhasRaw = textoLimpo.split(/\r?\n/).filter((l) => l.trim().length > 0);

  if (linhasRaw.length === 0) {
    return {
      statusLayout: 'REMAPEAMENTO_NECESSARIO',
      layoutId: layout.layoutId,
      sistemaOrigem: layout.sistemaOrigem,
      delimitadorDetectado: ';',
      arquivoHash,
      colunasDetectadas: [],
      colunasAusentes: [...layout.colunasObrigatorias],
      colunasDesconhecidas: [],
      itensValidos: [],
      linhasQuarentena: [],
    };
  }

  const delim = detectarDelimitador(linhasRaw[0], layout.delimitadorPreferencial);
  const headersOriginais = parseLinhaCsv(linhasRaw[0], delim);
  const headersNorm = headersOriginais.map(normalizarHeader);

  const mapeamentoEfetivo: Partial<Record<CampoCanonicoErp, string[]>> = {
    ...layout.mapeamentoColunas,
    ...(opcoes.mapeamentoCustomizado || {}),
  };

  const indicePorCampo = new Map<CampoCanonicoErp, number>();
  const indicesMapeados = new Set<number>();

  for (const [campo, aliases] of Object.entries(mapeamentoEfetivo) as Array<
    [CampoCanonicoErp, string[] | undefined]
  >) {
    if (!aliases || aliases.length === 0) continue;
    const aliasesNorm = aliases.map(normalizarHeader);
    const idx = headersNorm.findIndex((h) => aliasesNorm.includes(h));
    if (idx >= 0) {
      indicePorCampo.set(campo, idx);
      indicesMapeados.add(idx);
    }
  }

  const colunasAusentes: string[] = [];
  for (const obg of layout.colunasObrigatorias) {
    if (!indicePorCampo.has(obg)) {
      colunasAusentes.push(obg);
    }
  }
  if (opcoes.colunasEsperadasExplicitas) {
    for (const esp of opcoes.colunasEsperadasExplicitas) {
      const espNorm = normalizarHeader(esp);
      if (!headersNorm.includes(espNorm)) {
        colunasAusentes.push(esp);
      }
    }
  }

  const colunasDesconhecidas = headersOriginais.filter((_, idx) => !indicesMapeados.has(idx));

  if (colunasAusentes.length > 0) {
    return {
      statusLayout: 'REMAPEAMENTO_NECESSARIO',
      layoutId: layout.layoutId,
      sistemaOrigem: layout.sistemaOrigem,
      delimitadorDetectado: delim,
      arquivoHash,
      colunasDetectadas: headersOriginais,
      colunasAusentes,
      colunasDesconhecidas,
      itensValidos: [],
      linhasQuarentena: linhasRaw.slice(1).map((linhaOriginal, idx) => ({
        numeroLinha: idx + 2,
        linhaOriginal,
        arquivoHash,
        motivos: [`Layout "${layout.layoutId}" requer remapeamento: colunas ausentes (${colunasAusentes.join(', ')}).`],
      })),
    };
  }

  const lerCampo = (cols: string[], campo: CampoCanonicoErp): string => {
    const idx = indicePorCampo.get(campo);
    return idx !== undefined && idx >= 0 && idx < cols.length ? (cols[idx] ?? '').trim() : '';
  };

  const itensValidos: ItemCadastroErpNormalizado[] = [];
  const linhasQuarentena: LinhaQuarentenaErp[] = [];
  const chavesVistas = new Map<string, string>();

  for (let i = 1; i < linhasRaw.length; i++) {
    const numeroLinha = i + 1;
    const linhaOriginal = linhasRaw[i];
    const cols = parseLinhaCsv(linhaOriginal, delim);
    const motivos: string[] = [];

    const codigoErp = lerCampo(cols, 'codigoErp');
    const descricao = lerCampo(cols, 'descricao');
    const ncmRaw = lerCampo(cols, 'ncm');
    const ncmDigitos = limparDigitos(ncmRaw);
    const estabelecimentoLinha = lerCampo(cols, 'estabelecimentoId') || opcoes.estabelecimentoId;

    if (!codigoErp) {
      motivos.push('Código ERP do produto vazio ou ausente.');
    }
    if (!descricao) {
      motivos.push('Descrição do produto vazia.');
    }
    if (ncmDigitos.length !== 8 || /^0{8}$/.test(ncmDigitos)) {
      motivos.push(`NCM malformado "${ncmRaw}" (esperados 8 dígitos válidos).`);
    }

    const fatParsed = parseNumeroPtBr(lerCampo(cols, 'faturamentoAnualReais'));
    const precoParsed = parseNumeroPtBr(lerCampo(cols, 'precoUnitarioReais'));
    const volParsed = parseNumeroPtBr(lerCampo(cols, 'volumeAnualEstimado'));
    if (!fatParsed.valido || !precoParsed.valido || !volParsed.valido) {
      motivos.push('Campo numérico financeiro/quantidade corrompido ou negativo.');
    }

    let faturamentoAnualReais = 0;
    if (fatParsed.valido && fatParsed.valor > 0) {
      faturamentoAnualReais = fatParsed.valor;
    } else if (precoParsed.valido && precoParsed.valor > 0) {
      const volEfetivo = volParsed.valido && volParsed.valor > 0 ? volParsed.valor : 1;
      faturamentoAnualReais = new DecimalHalfEven(precoParsed.valor)
        .mul(volEfetivo)
        .toDecimalPlaces(2)
        .toNumber();
    }

    const chaveCanonica = construirChaveCanonica(
      opcoes.empresaId,
      estabelecimentoLinha,
      layout.sistemaOrigem,
      codigoErp || `LINHA_${numeroLinha}`
    );

    const resumoLinha = serializarJsonCanonico({
      descricao,
      ncm: ncmDigitos,
      cClassTrib: limparDigitos(lerCampo(cols, 'cClassTrib')),
      cstIbsCbs: limparDigitos(lerCampo(cols, 'cstIbsCbs')),
    });

    if (codigoErp) {
      const anterior = chavesVistas.get(chaveCanonica);
      if (anterior !== undefined) {
        motivos.push(
          anterior === resumoLinha
            ? `Linha duplicada para chave canônica "${chaveCanonica}".`
            : `Duplicidade conflitante para chave canônica "${chaveCanonica}" (dados divergentes).`
        );
      } else if (motivos.length === 0) {
        chavesVistas.set(chaveCanonica, resumoLinha);
      }
    }

    if (motivos.length > 0) {
      linhasQuarentena.push({
        numeroLinha,
        linhaOriginal,
        arquivoHash,
        codigoErpDetectado: codigoErp || undefined,
        motivos,
      });
      continue;
    }

    const cstIbsRaw = limparDigitos(lerCampo(cols, 'cstIbsCbs'));
    const cClassRaw = limparDigitos(lerCampo(cols, 'cClassTrib'));
    const cstIcmsRaw = limparDigitos(lerCampo(cols, 'cstOuCsosnIcms'));
    const cstPisRaw = limparDigitos(lerCampo(cols, 'cstPisCofins'));
    const cestRaw = limparDigitos(lerCampo(cols, 'cest'));
    const gtinRaw = limparDigitos(lerCampo(cols, 'gtin'));
    const exRaw = lerCampo(cols, 'exTipi');
    const unidadeRaw = lerCampo(cols, 'unidade');

    itensValidos.push({
      empresaId: opcoes.empresaId,
      estabelecimentoId: estabelecimentoLinha,
      sistemaOrigem: layout.sistemaOrigem,
      codigoErp,
      chaveCanonica,
      numeroLinha,
      arquivoHash,
      descricao,
      ncm: ncmDigitos,
      exTipi: exRaw || null,
      cest: cestRaw || null,
      gtin: gtinRaw || null,
      unidade: unidadeRaw || null,
      cstOuCsosnIcms: cstIcmsRaw || null,
      cstPisCofins: cstPisRaw || null,
      cstIbsCbs: cstIbsRaw || null,
      cClassTrib: cClassRaw || null,
      faturamentoAnualReais,
      modeloDfe: opcoes.modeloDfeDefault || 'NF-e',
      naturezaOperacao: opcoes.naturezaOperacaoDefault || 'VENDA',
      dataFatoGerador: opcoes.dataFatoGeradorDefault,
    });
  }

  return {
    statusLayout: 'OK',
    layoutId: layout.layoutId,
    sistemaOrigem: layout.sistemaOrigem,
    delimitadorDetectado: delim,
    arquivoHash,
    colunasDetectadas: headersOriginais,
    colunasAusentes: [],
    colunasDesconhecidas,
    itensValidos,
    linhasQuarentena,
  };
}

// ============================================================================
// 2. AUDITORIA EM 3 NÍVEIS + 6 CLASSES + MATERIALIDADE R$ (DECIMAL HALF EVEN)
// ============================================================================

const CSTS_NORMAIS_VALIDOS = new Set(['00', '10', '20', '30', '40', '41', '50', '51', '60', '61', '70', '90']);
const CSOSNS_SIMPLES_VALIDOS = new Set(['101', '102', '103', '201', '202', '203', '300', '400', '500', '900']);

function validarGtinGs1(gtin?: string | null): boolean {
  const s = limparDigitos(gtin);
  if (!s) return true; // opcional
  if (![8, 12, 13, 14].includes(s.length)) return false;
  if (/^0+$/.test(s)) return false;
  const corpo = s.slice(0, -1);
  const dvInformado = Number(s[s.length - 1]);
  let soma = 0;
  for (let i = corpo.length - 1, pos = 1; i >= 0; i--, pos++) {
    const dig = Number(corpo[i]);
    soma += pos % 2 === 1 ? dig * 3 : dig;
  }
  const dvCalc = (10 - (soma % 10)) % 10;
  return dvInformado === dvCalc;
}

function ncmExisteNoMapa(
  ncm8: string,
  ncmMapa?: Set<string> | Record<string, unknown>,
  datasetNcm?: Dataset | null
): boolean {
  if (datasetNcm?.byD8) {
    return datasetNcm.byD8.has(ncm8);
  }
  if (!ncmMapa) {
    return /^\d{8}$/.test(ncm8) && !/^0{8}$/.test(ncm8);
  }
  if (ncmMapa instanceof Set) return ncmMapa.has(ncm8);
  return Object.prototype.hasOwnProperty.call(ncmMapa, ncm8);
}

function detectarConflitoSemanticoHeuristico(descricao: string, ncm8: string): {
  suspeita: boolean;
  motivo?: string;
} {
  const desc = String(descricao || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  // Pão francês / comum x confeitaria/bolo
  if (
    (ncm8 === '19059010' || ncm8 === '19059090') &&
    /\b(bolo|torta|panetone|alfajor|chocolate|trufa|brigadeiro|cookie)\b/.test(desc) &&
    ncm8 === '19059010'
  ) {
    return {
      suspeita: true,
      motivo: 'Descrição de confeitaria/bolo conflita com NCM específico de pão (1905.90.10).',
    };
  }
  // Leite fluido 0401 x composto lácteo / bebida láctea / achocolatado / refrigerante
  if (
    ncm8.startsWith('0401') &&
    /\b(composto lacteo|bebida lactea|achocolatado|refrigerante|cerveja|whey|suplemento)\b/.test(desc)
  ) {
    return {
      suspeita: true,
      motivo: `Descrição ("${descricao}") indica produto composto/bebida incompatível com leite fluido (${ncm8}).`,
    };
  }
  // Leite em pó 0402 x composto/suplemento/whey em 2106
  if (
    ncm8.startsWith('0402') &&
    /\b(suplemento|whey|creatina|composto lacteo|achocolatado|pre treino)\b/.test(desc)
  ) {
    return {
      suspeita: true,
      motivo: `Descrição de suplemento/composto lácteo conflita com NCM de leite em pó puro (${ncm8}).`,
    };
  }
  // Medicamentos 3003/3004 x cosmético/suplemento alimentar
  if (
    (ncm8.startsWith('3003') || ncm8.startsWith('3004')) &&
    /\b(shampoo|condicionador|perfume|batom|protetor solar|creatina|whey|suplemento alimentar)\b/.test(desc)
  ) {
    return {
      suspeita: true,
      motivo: `Descrição cosmética/suplemento diverge da posição de medicamentos (${ncm8}).`,
    };
  }
  // Hardware / autopeça / metalúrgico em capítulos de alimentos (01..24)
  const cap = Number(ncm8.slice(0, 2));
  if (
    cap >= 1 &&
    cap <= 24 &&
    /\b(notebook|smartphone|parafuso|cabo hdmi|pneu|amortecedor|compressor|furadeira)\b/.test(desc)
  ) {
    return {
      suspeita: true,
      motivo: `Descrição de bem industrializado/eletrônico incompatível com capítulo alimentício (${ncm8.slice(0, 2)}).`,
    };
  }
  return { suspeita: false };
}

function obterInfoReformaErp(
  cClassTrib: string,
  contexto: ContextoAuditoriaErp
): { existe: boolean; vigente: boolean; cstOficial: string; reducaoPct: number } {
  const cod = limparDigitos(cClassTrib).padStart(6, '0');
  if (contexto.reformaMapa) {
    const rec =
      contexto.reformaMapa instanceof Map
        ? contexto.reformaMapa.get(cod)
        : contexto.reformaMapa[cod];
    if (!rec) {
      return { existe: false, vigente: false, cstOficial: '', reducaoPct: 0 };
    }
    const red = extrairReducaoOficialClassTrib({
      c: rec.c,
      cst: rec.cst,
      cn: '',
      d: '',
      tt: rec.tt || '',
      red: rec.red,
    });
    const recVigencia = (rec as { vigente?: boolean; validTo?: string | null }).vigente;
    const validTo = (rec as { validTo?: string | null }).validTo;
    const vigente =
      recVigencia === false
        ? false
        : validTo && contexto.dataFatoGerador > validTo
          ? false
          : true;
    return { existe: true, vigente, cstOficial: rec.cst, reducaoPct: red };
  }

  const oficial = obterClassTribOficial(cod);
  if (!oficial) {
    return { existe: false, vigente: false, cstOficial: '', reducaoPct: 0 };
  }
  return {
    existe: true,
    vigente: true,
    cstOficial: oficial.cst,
    reducaoPct: extrairReducaoOficialClassTrib(oficial),
  };
}

function calcularMaterialidadeFinanceira(
  faturamentoAnualReais: number,
  aliquotaReferenciaPct: number,
  deltaReducaoPct: number
): number {
  if (!faturamentoAnualReais || faturamentoAnualReais <= 0 || deltaReducaoPct <= 0) {
    return 0;
  }
  return new DecimalHalfEven(faturamentoAnualReais)
    .mul(aliquotaReferenciaPct)
    .div(100)
    .mul(deltaReducaoPct)
    .div(100)
    .toDecimalPlaces(2)
    .toNumber();
}

function normalizarTextoSimples(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Executa Auditoria em 3 Níveis (Formal, Material e Enquadramento Trivalente v4),
 * classifica nas 6 classes oficiais, calcula materialidade R$ e constrói fila de perguntas por família.
 */
export function auditarCadastroErpLote(
  itens: ItemCadastroErpNormalizado[],
  contexto: ContextoAuditoriaErp
): ResultadoAuditoriaCadastroErpLote {
  const cenarioAliquota = contexto.cenarioAliquota ?? 'TRANSICAO_2027';
  const aliquotaReferenciaPct =
    contexto.aliquotaReferenciaPct ?? (cenarioAliquota === 'PLENA_2033' ? 26.5 : 10.5);
  const ds = (contexto.datasetNcm as Dataset | undefined) ?? null;

  // Detector de produtos potencialmente repetidos com códigos ERP diferentes e tratamento tributário conflitante
  const assinaturaDesc = new Map<string, Set<string>>();
  const assinaturaGtin = new Map<string, Set<string>>();
  for (const it of itens) {
    const tribKey = `${it.ncm}|${it.cClassTrib || ''}|${it.cstIbsCbs || ''}`;
    const descNorm = normalizarTextoSimples(it.descricao);
    if (descNorm) {
      const setD = assinaturaDesc.get(descNorm) ?? new Set<string>();
      setD.add(tribKey);
      assinaturaDesc.set(descNorm, setD);
    }
    const gtinLimpo = limparDigitos(it.gtin);
    if (gtinLimpo) {
      const setG = assinaturaGtin.get(gtinLimpo) ?? new Set<string>();
      setG.add(tribKey);
      assinaturaGtin.set(gtinLimpo, setG);
    }
  }

  // Primeiro passo: montar entradas trivalentes e agrupar famílias para obter alcanceFamilia
  const itensParaFamilia: ItemFilaPerguntasFamilia[] = itens.map((it) => {
    const entrada: EntradaEnquadramentoTrivalente = {
      ncm: it.ncm,
      exTipi: it.exTipi ?? null,
      modeloDfe: it.modeloDfe || 'NF-e',
      naturezaOperacao: it.naturezaOperacao || 'VENDA',
      dataFatoGerador: it.dataFatoGerador || contexto.dataFatoGerador,
      dataConhecimentoSistema: contexto.dataConhecimentoSistema,
      jurisdicao: contexto.jurisdicao || 'BR',
      regimeDestinatario: contexto.regimeEmpresa,
      atributos: it.atributosFato || {},
      politicaRisco: contexto.politicaRisco ?? {
        permiteProvisoriaRegular: true,
        permiteProvisoriaEmParcial: false,
      },
    };
    const resultado = enquadrarOperacaoTrivalente(entrada);
    return {
      itemId: it.chaveCanonica,
      codigoErp: it.codigoErp,
      descricao: it.descricao,
      entrada,
      resultado,
    };
  });

  const familias = agruparItensEmFamilias(itensParaFamilia);
  const familiaPorChave = new Map<string, { familiaId: string; alcance: number }>();
  for (const fam of familias) {
    for (const id of fam.itemIds) {
      familiaPorChave.set(id, { familiaId: fam.familiaId, alcance: fam.alcance });
    }
  }

  const filaPerguntasAdaptativas = construirFilaPerguntasPorFamilia(familias, {
    consultasAutomaticasDisponiveis: contexto.consultasAutomaticasDisponiveis,
  });

  const itensAuditados: ResultadoItemAuditoriaErp[] = itens.map((it, idx) => {
    const itemFam = itensParaFamilia[idx];
    const enquadramento = itemFam.resultado!;
    const famInfo = familiaPorChave.get(it.chaveCanonica);
    const achadosFormais: AchadoAuditoriaErp[] = [];
    const achadosMateriais: AchadoAuditoriaErp[] = [];

    // -------- NÍVEL 1: FORMAL --------
    const ncmValido = ncmExisteNoMapa(it.ncm, contexto.ncmMapa, ds);
    if (!ncmValido) {
      achadosFormais.push({
        nivel: 'FORMAL',
        codigo: 'NCM_INEXISTENTE_OU_REVOGADA',
        severidade: 'ALTA',
        mensagem: `NCM "${it.ncm}" não localizada na tabela NCM vigente.`,
      });
    }

    let cstIcmsCoerenteRegime = true;
    if (it.cstOuCsosnIcms) {
      const limpo = limparDigitos(it.cstOuCsosnIcms);
      const ehSimples = /SIMPLES|MEI/i.test(contexto.regimeEmpresa) && !/EXCESSO/i.test(contexto.regimeEmpresa);
      cstIcmsCoerenteRegime = ehSimples
        ? CSOSNS_SIMPLES_VALIDOS.has(limpo)
        : CSTS_NORMAIS_VALIDOS.has(limpo.padStart(2, '0'));
      if (!cstIcmsCoerenteRegime) {
        achadosFormais.push({
          nivel: 'FORMAL',
          codigo: 'CST_ICMS_INCOERENTE_REGIME',
          severidade: 'ALTA',
          mensagem: `CST/CSOSN ICMS "${it.cstOuCsosnIcms}" incompatível com o regime "${contexto.regimeEmpresa}".`,
        });
      }
    }

    let cClassTribExistenteEVigente = true;
    let cstIbsCbsCoerenteCClassTrib = true;
    let reducaoErpPct = 0;

    if (it.cClassTrib) {
      const infoErp = obterInfoReformaErp(it.cClassTrib, contexto);
      if (!infoErp.existe || !infoErp.vigente) {
        cClassTribExistenteEVigente = false;
        achadosFormais.push({
          nivel: 'FORMAL',
          codigo: !infoErp.existe ? 'CCLASSTRIB_INEXISTENTE' : 'CCLASSTRIB_VENCIDO',
          severidade: 'ALTA',
          mensagem: !infoErp.existe
            ? `Código cClassTrib "${it.cClassTrib}" inexistente na tabela oficial RFB/RTC.`
            : `Código cClassTrib "${it.cClassTrib}" vencido para o fato gerador ${contexto.dataFatoGerador}.`,
        });
      } else {
        reducaoErpPct = infoErp.reducaoPct;
        const prefixoCstEsperado = it.cClassTrib.padStart(6, '0').slice(0, 3);
        if (
          it.cstIbsCbs &&
          (it.cstIbsCbs.padStart(3, '0') !== prefixoCstEsperado ||
            it.cstIbsCbs.padStart(3, '0') !== infoErp.cstOficial)
        ) {
          cstIbsCbsCoerenteCClassTrib = false;
          achadosFormais.push({
            nivel: 'FORMAL',
            codigo: 'CST_INCOERENTE_COM_CCLASSTRIB',
            severidade: 'ALTA',
            mensagem: `CST IBS/CBS "${it.cstIbsCbs}" diverge do prefixo/CST oficial "${infoErp.cstOficial}" de cClassTrib "${it.cClassTrib}".`,
          });
        }
      }
    }

    // -------- NÍVEL 2: MATERIAL --------
    let ncmSuspeita = Boolean(it.sinalizacaoNcmSuspeita);
    let ncmSugerido: string | null = null;
    if (ds) {
      const aderencia = avaliarAderenciaNcm(it.descricao, it.ncm, ds);
      if (aderencia.statusAderencia === 'DIVERGENTE') {
        ncmSuspeita = true;
        ncmSugerido = aderencia.candidatosRgi[0]?.ncm ?? null;
        achadosMateriais.push({
          nivel: 'MATERIAL',
          codigo: 'ADERENCIA_NCM_DIVERGENTE',
          severidade: 'ALTA',
          mensagem: aderencia.motivos.join(' '),
        });
      }
    } else {
      const heur = detectarConflitoSemanticoHeuristico(it.descricao, it.ncm);
      if (heur.suspeita) {
        ncmSuspeita = true;
        achadosMateriais.push({
          nivel: 'MATERIAL',
          codigo: 'ADERENCIA_NCM_HEURISTICA_SUSPEITA',
          severidade: 'ALTA',
          mensagem: heur.motivo || 'Inconsistência material NCM × descrição.',
        });
      }
    }

    const gtinValido = validarGtinGs1(it.gtin);
    if (!gtinValido) {
      achadosMateriais.push({
        nivel: 'MATERIAL',
        codigo: 'GTIN_INVALIDO',
        severidade: 'MEDIA',
        mensagem: `GTIN "${it.gtin}" com formato ou dígito verificador GS1 inválido.`,
      });
    }

    const cestFormatoValido = !it.cest || limparDigitos(it.cest).length === 7;
    if (!cestFormatoValido) {
      achadosMateriais.push({
        nivel: 'MATERIAL',
        codigo: 'CEST_FORMATO_INVALIDO',
        severidade: 'MEDIA',
        mensagem: `CEST "${it.cest}" fora do padrão de 7 dígitos.`,
      });
    }

    const descNorm = normalizarTextoSimples(it.descricao);
    const gtinLimpo = limparDigitos(it.gtin);
    const possuiDupDesc = (assinaturaDesc.get(descNorm)?.size ?? 0) > 1;
    const possuiDupGtin = gtinLimpo ? (assinaturaGtin.get(gtinLimpo)?.size ?? 0) > 1 : false;
    const possuiDuplicidadeConflitanteDescricaoOuGtin = possuiDupDesc || possuiDupGtin;
    if (possuiDuplicidadeConflitanteDescricaoOuGtin) {
      achadosMateriais.push({
        nivel: 'MATERIAL',
        codigo: 'PRODUTO_REPETIDO_CODIGOS_CONFLITANTES',
        severidade: 'MEDIA',
        mensagem:
          'Mesma descrição ou GTIN localizado em múltiplos códigos ERP com tributação distinta (sem fusão automática).',
      });
    }

    // -------- NÍVEL 3: ENQUADRAMENTO E CLASSIFICAÇÃO NAS 6 CLASSES --------
    let classe: ClasseAuditoriaCadastroErp;
    let deltaReducaoPct = 0;

    if (ncmSuspeita) {
      classe = 'NCM_SUSPEITA';
      deltaReducaoPct = Math.abs(reducaoErpPct - enquadramento.reducaoPct);
    } else if (
      !ncmValido ||
      !cClassTribExistenteEVigente ||
      !cstIbsCbsCoerenteCClassTrib ||
      !cstIcmsCoerenteRegime
    ) {
      classe = 'CODIGO_INEXISTENTE_OU_VENCIDO';
      deltaReducaoPct = enquadramento.reducaoPct;
    } else if (enquadramento.status === 'AUTO') {
      const cClassMotor = enquadramento.cClassTrib || '000001';
      const cstMotor = enquadramento.cst || '000';
      if (!it.cClassTrib) {
        classe = 'INDETERMINADO';
        deltaReducaoPct = enquadramento.reducaoPct;
      } else if (
        it.cClassTrib.padStart(6, '0') === cClassMotor &&
        (!it.cstIbsCbs || it.cstIbsCbs.padStart(3, '0') === cstMotor)
      ) {
        classe = 'CONVERGENTE';
        deltaReducaoPct = 0;
      } else if (reducaoErpPct > enquadramento.reducaoPct) {
        classe = 'ERP_MAIS_BENEFICO';
        deltaReducaoPct = Math.abs(reducaoErpPct - enquadramento.reducaoPct);
      } else if (reducaoErpPct < enquadramento.reducaoPct) {
        classe = 'ERP_MAIS_ONEROSO';
        deltaReducaoPct = Math.abs(enquadramento.reducaoPct - reducaoErpPct);
      } else {
        // Mesma redução com enquadramento distinto sem comprovação direta para o código do ERP
        classe = 'ERP_MAIS_BENEFICO';
        deltaReducaoPct = reducaoErpPct > 0 ? reducaoErpPct : 0;
      }
    } else {
      // CONDICIONADA, REVISAO ou PROVISORIA_REGULAR
      if (reducaoErpPct > 0) {
        // ERP aplica benefício (redução/alíquota zero) sem prova documental/oficial comprovada
        classe = 'ERP_MAIS_BENEFICO';
        deltaReducaoPct = reducaoErpPct;
      } else {
        classe = 'INDETERMINADO';
        // Estima potencial máximo entre hipóteses POSSIVEL quando disponível
        const maxRedPossivel = enquadramento.candidatosPossiveis.reduce(
          (mx, c) => Math.max(mx, c.reducaoPct),
          0
        );
        deltaReducaoPct = maxRedPossivel;
      }
    }

    const materialidadeFinanceiraReais = calcularMaterialidadeFinanceira(
      it.faturamentoAnualReais,
      aliquotaReferenciaPct,
      deltaReducaoPct
    );

    return {
      chaveCanonica: it.chaveCanonica,
      empresaId: it.empresaId,
      estabelecimentoId: it.estabelecimentoId,
      sistemaOrigem: it.sistemaOrigem,
      codigoErp: it.codigoErp,
      descricao: it.descricao,
      classe,
      prioridadeRisco: PRIORIDADE_CLASSE_ERP[classe],
      materialidadeFinanceiraReais,
      aliquotaReferenciaPct,
      alcanceFamilia: famInfo?.alcance ?? 1,
      familiaId: famInfo?.familiaId,
      erpInformado: {
        ncm: it.ncm,
        cstOuCsosnIcms: it.cstOuCsosnIcms ?? null,
        cstIbsCbs: it.cstIbsCbs ?? null,
        cClassTrib: it.cClassTrib ?? null,
        reducaoErpPct,
      },
      sugestaoMotor: {
        statusDecisao: enquadramento.status,
        cst: enquadramento.cst,
        cClassTrib: enquadramento.cClassTrib,
        reducaoPct: enquadramento.reducaoPct,
        nivelCobertura: enquadramento.nivelCobertura,
        ncmSugerido,
        motivoFinal: enquadramento.motivoFinal,
      },
      auditoriaFormal: {
        ncmValido,
        cstIcmsCoerenteRegime,
        cClassTribExistenteEVigente,
        cstIbsCbsCoerenteCClassTrib,
        achados: achadosFormais,
      },
      auditoriaMaterial: {
        ncmSuspeita,
        gtinValido,
        cestFormatoValido,
        possuiDuplicidadeConflitanteDescricaoOuGtin,
        achados: achadosMateriais,
      },
      auditoriaEnquadramento: enquadramento,
    };
  });

  // Ordenação oficial: (prioridadeRisco ASC, materialidade DESC, alcanceFamilia DESC, codigoErp ASC)
  const itensOrdenados = [...itensAuditados].sort(
    (a, b) =>
      a.prioridadeRisco - b.prioridadeRisco ||
      b.materialidadeFinanceiraReais - a.materialidadeFinanceiraReais ||
      b.alcanceFamilia - a.alcanceFamilia ||
      a.codigoErp.localeCompare(b.codigoErp)
  );

  const resumoPorClasse: Record<ClasseAuditoriaCadastroErp, number> = {
    ERP_MAIS_BENEFICO: 0,
    ERP_MAIS_ONEROSO: 0,
    CODIGO_INEXISTENTE_OU_VENCIDO: 0,
    NCM_SUSPEITA: 0,
    INDETERMINADO: 0,
    CONVERGENTE: 0,
  };

  let riscoDec = new DecimalHalfEven(0);
  let oportDec = new DecimalHalfEven(0);

  for (const item of itensOrdenados) {
    resumoPorClasse[item.classe]++;
    if (item.classe === 'ERP_MAIS_BENEFICO' || item.classe === 'NCM_SUSPEITA' || item.classe === 'CODIGO_INEXISTENTE_OU_VENCIDO') {
      riscoDec = riscoDec.plus(new DecimalHalfEven(item.materialidadeFinanceiraReais));
    } else if (item.classe === 'ERP_MAIS_ONEROSO') {
      oportDec = oportDec.plus(new DecimalHalfEven(item.materialidadeFinanceiraReais));
    }
  }

  return {
    empresaId: contexto.empresaId,
    dataFatoGerador: contexto.dataFatoGerador,
    cenarioAliquota,
    aliquotaReferenciaPct,
    itensOrdenados,
    resumoPorClasse,
    materialidadeTotalRiscoReais: riscoDec.toDecimalPlaces(2).toNumber(),
    materialidadeTotalOportunidadeReais: oportDec.toDecimalPlaces(2).toNumber(),
    familiasPerguntas: familias,
    filaPerguntasAdaptativas,
  };
}

// ============================================================================
// 3. DIFF DE RETORNO APROVADO, DRY-RUN E VERIFICAÇÃO DE REIMPORTAÇÃO
// ============================================================================

export interface OpcoesDiffRetornoErp {
  layoutDestino?: string;
  geradoEmIso?: string;
}

/**
 * Gera pacote/diff campo-a-campo e dry-run de retorno para ERP contendo
 * EXCLUSIVAMENTE itens explicitamente aprovados com responsável Nome/CRC, timestamp, justificativa e evidência.
 */
export function gerarDiffRetornoErp(
  auditoria: ResultadoAuditoriaCadastroErpLote | ResultadoItemAuditoriaErp[],
  aprovacoes: AprovacaoItemErp[],
  opcoes?: OpcoesDiffRetornoErp
): ResultadoDiffRetornoErp {
  const itens = Array.isArray(auditoria) ? auditoria : auditoria.itensOrdenados;
  const mapaAprovacoes = new Map<string, AprovacaoItemErp>();
  for (const ap of aprovacoes) {
    mapaAprovacoes.set(ap.chaveCanonica, ap);
  }

  const itensIncluidos: ItemDiffRetornoErp[] = [];
  const excluidosPorPendencia: ItemExcluidoRetornoErp[] = [];
  const alertasDryRun: string[] = [];
  let materialidadeAprovadaDec = new DecimalHalfEven(0);

  for (const item of itens) {
    const aprov = mapaAprovacoes.get(item.chaveCanonica);
    if (!aprov || aprov.statusAprovacao !== 'APROVADO') {
      excluidosPorPendencia.push({
        chaveCanonica: item.chaveCanonica,
        codigoErp: item.codigoErp,
        motivoExclusao: aprov
          ? `Status "${aprov.statusAprovacao}" impede inclusão no pacote de retorno.`
          : 'Item sem aprovação explícita do responsável técnico.',
      });
      continue;
    }

    const nomeOk = Boolean(aprov.responsavelNome?.trim());
    const crcOk = Boolean(aprov.responsavelCrc?.trim());
    const tsOk = Boolean(aprov.aprovadoEmIso?.trim());
    const justOk = Boolean(aprov.justificativa?.trim());
    const evidRef = aprov.evidenciaReferencia?.trim() || (
      item.sugestaoMotor.statusDecisao === 'AUTO'
        ? `MOTOR_V4_AUTO:${item.auditoriaEnquadramento.contextoHash.slice(0, 12)}`
        : ''
    );

    if (!nomeOk || !crcOk || !tsOk || !justOk || !evidRef) {
      excluidosPorPendencia.push({
        chaveCanonica: item.chaveCanonica,
        codigoErp: item.codigoErp,
        motivoExclusao:
          'Aprovação incompleta: obrigatório Nome, CRC, timestamp, justificativa técnica e evidência válida.',
      });
      continue;
    }

    if (item.sugestaoMotor.statusDecisao !== 'AUTO' && !aprov.evidenciaReferencia?.trim()) {
      excluidosPorPendencia.push({
        chaveCanonica: item.chaveCanonica,
        codigoErp: item.codigoErp,
        motivoExclusao: `Decisão "${item.sugestaoMotor.statusDecisao}" sem evidência explícita anexada na aprovação.`,
      });
      continue;
    }

    const ncmDepois = item.sugestaoMotor.ncmSugerido || item.erpInformado.ncm;
    const cstDepois = item.sugestaoMotor.cst || item.erpInformado.cstIbsCbs || '000';
    const cClassDepois = item.sugestaoMotor.cClassTrib || item.erpInformado.cClassTrib || '000001';
    const redDepois = item.sugestaoMotor.reducaoPct;

    const alteracoes: DiffCampoErp[] = [];
    if (ncmDepois !== item.erpInformado.ncm) {
      alteracoes.push({ campo: 'ncm', antes: item.erpInformado.ncm, depois: ncmDepois });
    }
    if (cstDepois !== (item.erpInformado.cstIbsCbs || '')) {
      alteracoes.push({
        campo: 'cstIbsCbs',
        antes: item.erpInformado.cstIbsCbs || '',
        depois: cstDepois,
      });
    }
    if (cClassDepois !== (item.erpInformado.cClassTrib || '')) {
      alteracoes.push({
        campo: 'cClassTrib',
        antes: item.erpInformado.cClassTrib || '',
        depois: cClassDepois,
      });
    }
    if (redDepois !== item.erpInformado.reducaoErpPct) {
      alteracoes.push({
        campo: 'reducaoPct',
        antes: String(item.erpInformado.reducaoErpPct),
        depois: String(redDepois),
      });
    }

    materialidadeAprovadaDec = materialidadeAprovadaDec.plus(
      new DecimalHalfEven(item.materialidadeFinanceiraReais)
    );

    itensIncluidos.push({
      chaveCanonica: item.chaveCanonica,
      codigoErp: item.codigoErp,
      descricao: item.descricao,
      classeAuditoria: item.classe,
      responsavelNome: aprov.responsavelNome!.trim(),
      responsavelCrc: aprov.responsavelCrc!.trim(),
      aprovadoEmIso: aprov.aprovadoEmIso!.trim(),
      justificativa: aprov.justificativa!.trim(),
      evidenciaReferencia: evidRef,
      alteracoes,
      valoresAprovados: {
        ncm: ncmDepois,
        cstIbsCbs: cstDepois,
        cClassTrib: cClassDepois,
        reducaoPct: redDepois,
      },
    });
  }

  if (itensIncluidos.length === 0) {
    alertasDryRun.push('Nenhum item aprovado com evidência para exportação.');
  }
  if (excluidosPorPendencia.length > 0) {
    alertasDryRun.push(
      `${excluidosPorPendencia.length} item(ns) excluído(s) do pacote de retorno por pendência de evidência ou aprovação.`
    );
  }

  const geradoEmIso = opcoes?.geradoEmIso ?? '2026-12-08T12:00:00Z';
  const layoutDestino = opcoes?.layoutDestino ?? LAYOUT_DOMINIO_SISTEMAS_V1.layoutId;
  const pacoteHashSha256 = sha256PuroHex(
    serializarJsonCanonico({ layoutDestino, itensIncluidos })
  );

  const linhasCsv = [
    'CHAVE_CANONICA;COD_PRODUTO;NCM;CST_IBS_CBS;CCLASSTRIB;RESPONSAVEL_CRC;APROVADO_EM',
    ...itensIncluidos.map((i) =>
      [
        i.chaveCanonica,
        i.codigoErp,
        i.valoresAprovados.ncm,
        i.valoresAprovados.cstIbsCbs,
        i.valoresAprovados.cClassTrib,
        i.responsavelCrc,
        i.aprovadoEmIso,
      ].join(';')
    ),
  ];

  return {
    layoutDestino,
    geradoEmIso,
    pacoteHashSha256,
    itensIncluidos,
    excluidosPorPendencia,
    dryRun: {
      aptoParaExportacao: itensIncluidos.length > 0,
      totalAuditados: itens.length,
      totalIncluidos: itensIncluidos.length,
      totalExcluidos: excluidosPorPendencia.length,
      materialidadeAprovadaReais: materialidadeAprovadaDec.toDecimalPlaces(2).toNumber(),
      alertasDryRun,
    },
    csvPreview: linhasCsv.join('\n'),
  };
}

/**
 * Confirma após nova exportação do ERP se os valores reimportados batem 100% com o pacote/diff aprovado.
 */
export function verificarReimportacaoErp(
  diffAprovado: ResultadoDiffRetornoErp,
  novaTabelaReimportada: ResultadoImportacaoLayoutErp | ItemCadastroErpNormalizado[]
): ResultadoVerificacaoReimportacaoErp {
  const itensErp = Array.isArray(novaTabelaReimportada)
    ? novaTabelaReimportada
    : novaTabelaReimportada.itensValidos;

  const porChave = new Map<string, ItemCadastroErpNormalizado>();
  const porCodigo = new Map<string, ItemCadastroErpNormalizado>();
  for (const row of itensErp) {
    porChave.set(row.chaveCanonica, row);
    porCodigo.set(row.codigoErp, row);
  }

  const itensAusentes: string[] = [];
  const divergenciasRemanescentes: DivergenciaReimportacaoErp[] = [];
  let totalConferidoComSucesso = 0;

  for (const esp of diffAprovado.itensIncluidos) {
    const atual = porChave.get(esp.chaveCanonica) ?? porCodigo.get(esp.codigoErp);
    if (!atual) {
      itensAusentes.push(esp.codigoErp);
      continue;
    }

    let divergenteItem = false;
    if (limparDigitos(atual.ncm) !== limparDigitos(esp.valoresAprovados.ncm)) {
      divergenciasRemanescentes.push({
        chaveCanonica: esp.chaveCanonica,
        codigoErp: esp.codigoErp,
        campo: 'ncm',
        esperado: esp.valoresAprovados.ncm,
        encontradoNoErp: atual.ncm,
      });
      divergenteItem = true;
    }
    if (limparDigitos(atual.cstIbsCbs) !== limparDigitos(esp.valoresAprovados.cstIbsCbs)) {
      divergenciasRemanescentes.push({
        chaveCanonica: esp.chaveCanonica,
        codigoErp: esp.codigoErp,
        campo: 'cstIbsCbs',
        esperado: esp.valoresAprovados.cstIbsCbs,
        encontradoNoErp: atual.cstIbsCbs ?? '',
      });
      divergenteItem = true;
    }
    if (limparDigitos(atual.cClassTrib) !== limparDigitos(esp.valoresAprovados.cClassTrib)) {
      divergenciasRemanescentes.push({
        chaveCanonica: esp.chaveCanonica,
        codigoErp: esp.codigoErp,
        campo: 'cClassTrib',
        esperado: esp.valoresAprovados.cClassTrib,
        encontradoNoErp: atual.cClassTrib ?? '',
      });
      divergenteItem = true;
    }

    if (!divergenteItem) {
      totalConferidoComSucesso++;
    }
  }

  const totalEsperado = diffAprovado.itensIncluidos.length;
  const taxaConformidadePct =
    totalEsperado === 0
      ? 100
      : new DecimalHalfEven(totalConferidoComSucesso)
          .mul(100)
          .div(totalEsperado)
          .toDecimalPlaces(2)
          .toNumber();

  return {
    conforme100Porcento:
      totalEsperado > 0 &&
      itensAusentes.length === 0 &&
      divergenciasRemanescentes.length === 0,
    totalEsperado,
    totalConferidoComSucesso,
    taxaConformidadePct,
    itensAusentes,
    divergenciasRemanescentes,
  };
}
