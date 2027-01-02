/**
 * Builder & Parser puro (DEP-1) do WebService GNRE v2.00 (SOAP 1.2).
 *
 * Regras invioláveis:
 * - Zero imports `node:*`, `components/*` ou `app/*`.
 * - Aritmética financeira estrita em `DecimalHalfEven`.
 * - Escape XML completo (`& < > " '`) em todos os campos dinâmicos.
 * - Bloqueio anti-XXE (`<!DOCTYPE` e `<!ENTITY` rejeitados antes de qualquer leitura).
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import type { TributoArrecadacaoPr } from '../types/motor-tributario';

export type AmbienteGnre = 'homologacao' | 'producao';

export interface ReceitaGnrePrInfo {
  codigo: string;
  codigoNumerico: string;
  descricao: string;
  usoPr: string;
}

export const GNRE_RECEITAS_PR: ReceitaGnrePrInfo[] = [
  { codigo: '10009-9', codigoNumerico: '100099', descricao: 'ICMS Substituição Tributária por Operação', usoPr: 'ST entrada / substituto eventual' },
  { codigo: '10004-8', codigoNumerico: '100048', descricao: 'ICMS Substituição Tributária por Apuração', usoPr: 'ST mensal (substituto inscrito)' },
  { codigo: '10014-5', codigoNumerico: '100145', descricao: 'ICMS — DeSTDA (Simples Nacional)', usoPr: 'SN CRT 1 (ST / Antecipação / DIFAL)' },
  { codigo: '10010-2', codigoNumerico: '100102', descricao: 'ICMS Consumidor Final Não Contribuinte por Operação', usoPr: 'DIFAL EC 87/2015' },
  { codigo: '10011-0', codigoNumerico: '100110', descricao: 'ICMS Consumidor Final Não Contribuinte por Apuração', usoPr: 'DIFAL mensal' },
  { codigo: '10012-9', codigoNumerico: '100129', descricao: 'ICMS FECOP por Operação', usoPr: 'Fundo de Combate à Pobreza (2%)' },
  { codigo: '10013-7', codigoNumerico: '100137', descricao: 'ICMS FECOP por Apuração', usoPr: 'Fundo de Combate à Pobreza mensal' },
  { codigo: '10008-0', codigoNumerico: '100080', descricao: 'ICMS Recolhimentos Especiais', usoPr: 'Demais hipóteses especiais' },
];

export const REGEX_RECEITA_GNRE = /^\d{5}-\d$/;

export function sugerirReceitaGnrePr(tributo: TributoArrecadacaoPr, crt: string): string {
  const ehSnCrt1 = String(crt).trim() === '1';
  if (tributo === 'FECOP_2PCT_ANEXO_XII') return '10012-9';
  if (ehSnCrt1) return '10014-5';
  if (tributo === 'DIFAL_BASE_DUPLA_USO_ATIVO') return '10010-2';
  return '10009-9';
}

export function normalizarReceitaGnre(receita: string): string {
  const limpo = String(receita ?? '').trim();
  if (REGEX_RECEITA_GNRE.test(limpo)) return limpo.replace('-', '');
  const dig = limpo.replace(/\D/g, '');
  if (dig.length === 6) return dig;
  throw new Error(`Código de receita GNRE inválido: "${limpo}". Use o formato 10009-9 (6 dígitos).`);
}

export function escaparXml(valor: unknown): string {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function validarContraXxe(xml: string): void {
  const src = String(xml ?? '');
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(src)) {
    throw new Error('Payload XML rejeitado pela proteção anti-XXE (DOCTYPE/ENTITY não permitido).');
  }
}

function apenasDigitos(v?: string | number | null): string {
  return String(v ?? '').replace(/\D/g, '');
}

function fmtDecimal2Ponto(v: number | string): string {
  const d = new DecimalHalfEven(v ?? 0).toDecimalPlaces(2);
  if (!d.isFinite() || d.lt(0)) throw new Error('Valor monetário inválido para GNRE.');
  return d.toFixed(2);
}

function codigoAmbiente(amb: AmbienteGnre): '1' | '2' {
  return amb === 'producao' ? '1' : '2';
}

function envelopeSoap12(servicoNs: string, versaoDados: string, corpoXml: string): string {
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">` +
    `<soap12:Header>` +
    `<gnreCabecMsg xmlns="${servicoNs}"><versaoDados>${escaparXml(versaoDados)}</versaoDados></gnreCabecMsg>` +
    `</soap12:Header>` +
    `<soap12:Body>` +
    `<gnreDadosMsg xmlns="${servicoNs}">${corpoXml}</gnreDadosMsg>` +
    `</soap12:Body>` +
    `</soap12:Envelope>`
  );
}

export interface ParamsConfigUfGnre {
  uf: string;
  receita: string;
  ambiente: AmbienteGnre;
}

export function montarXmlConsConfigUfGnre(params: ParamsConfigUfGnre): string {
  const uf = String(params.uf || 'PR').trim().toUpperCase().slice(0, 2);
  const receitaNum = normalizarReceitaGnre(params.receita);
  const body =
    `<TConsultaConfigUf xmlns="http://www.gnre.pe.gov.br">` +
    `<ambiente>${codigoAmbiente(params.ambiente)}</ambiente>` +
    `<uf>${escaparXml(uf)}</uf>` +
    `<receita courier="N">${escaparXml(receitaNum)}</receita>` +
    `</TConsultaConfigUf>`;
  return envelopeSoap12('http://www.gnre.pe.gov.br/webservice/GnreConfigUF', '2.00', body);
}

export interface CampoExtraGnre {
  codigo: string;
  valor: string;
}

export interface ParamsLoteGnre {
  ambiente: AmbienteGnre;
  ufFavorecida: string;
  receita: string;
  detalhamentoReceita?: string;
  cnpjObrigado: string;
  ie?: string;
  razaoSocial: string;
  municipioIbge?: string;
  numeroDocumento: string;
  periodoReferencia: string; // MM/AAAA
  dataVencimentoIso: string; // YYYY-MM-DD
  valorPrincipal: number;
  camposExtras?: CampoExtraGnre[];
}

export function montarXmlLoteGnre(params: ParamsLoteGnre): string {
  const uf = String(params.ufFavorecida || 'PR').trim().toUpperCase().slice(0, 2);
  const receitaNum = normalizarReceitaGnre(params.receita);
  const cnpj = apenasDigitos(params.cnpjObrigado);
  if (cnpj.length !== 14) {
    throw new Error('CNPJ legalmente obrigado (XML) inválido para emissão GNRE.');
  }
  const ie = apenasDigitos(params.ie);
  const mun = apenasDigitos(params.municipioIbge);
  const valorFmt = fmtDecimal2Ponto(params.valorPrincipal);
  if (new DecimalHalfEven(valorFmt).lte(0)) {
    throw new Error('Valor principal deve ser maior que zero para emitir GNRE.');
  }

  const refMatch = /^(\d{2})\/(\d{4})$/.exec(String(params.periodoReferencia ?? '').trim());
  if (!refMatch) {
    throw new Error('Período de referência inválido para GNRE. Use MM/AAAA.');
  }
  const refMes = refMatch[1];
  const refMesNum = parseInt(refMes, 10);
  if (refMesNum < 1 || refMesNum > 12) {
    throw new Error('Mês do período de referência inválido para GNRE (01 a 12).');
  }
  const refAno = refMatch[2];
  const venc = String(params.dataVencimentoIso ?? '').trim();
  const vencMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(venc);
  if (!vencMatch) {
    throw new Error('Data de vencimento deve estar no formato YYYY-MM-DD.');
  }
  const vencDt = new Date(Date.UTC(Number(vencMatch[1]), Number(vencMatch[2]) - 1, Number(vencMatch[3])));
  if (
    vencDt.getUTCFullYear() !== Number(vencMatch[1]) ||
    vencDt.getUTCMonth() + 1 !== Number(vencMatch[2]) ||
    vencDt.getUTCDate() !== Number(vencMatch[3])
  ) {
    throw new Error(`Data de vencimento inexistente no calendário: ${venc}.`);
  }

  const docOrigemDigits = apenasDigitos(params.numeroDocumento);
  if (!docOrigemDigits) {
    throw new Error('Número do documento de origem inválido para GNRE.');
  }
  const detReceitaXml = params.detalhamentoReceita
    ? `<detalhamentoReceita>${escaparXml(apenasDigitos(params.detalhamentoReceita))}</detalhamentoReceita>`
    : '';
  // GNRE v2.00 XSD: <identificacao> é choice exclusivo (<CNPJ> | <CPF> | <IE>), nunca CNPJ + IE juntos.
  const identificacaoXml = ie
    ? `<IE>${escaparXml(ie)}</IE>`
    : `<CNPJ>${escaparXml(cnpj)}</CNPJ>`;
  const munXml = mun.length === 7 ? `<municipio>${escaparXml(mun)}</municipio>` : '';
  const extrasXml =
    Array.isArray(params.camposExtras) && params.camposExtras.length > 0
      ? `<camposExtras>${params.camposExtras
          .map(
            (ce) =>
              `<campoExtra><codigo>${escaparXml(apenasDigitos(ce.codigo))}</codigo><valor>${escaparXml(ce.valor)}</valor></campoExtra>`
          )
          .join('')}</camposExtras>`
      : '';

  const body =
    `<TLote_GNRE xmlns="http://www.gnre.pe.gov.br" versao="2.00">` +
    `<guias>` +
    `<TDadosGNRE versao="2.00">` +
    `<ufFavorecida>${escaparXml(uf)}</ufFavorecida>` +
    `<tipoGnre>0</tipoGnre>` +
    `<contribuinteEmitente>` +
    `<identificacao>${identificacaoXml}</identificacao>` +
    `<razaoSocial>${escaparXml(params.razaoSocial.slice(0, 60))}</razaoSocial>` +
    `${munXml}` +
    `</contribuinteEmitente>` +
    `<itensGNRE><item>` +
    `<receita>${escaparXml(receitaNum)}</receita>` +
    `${detReceitaXml}` +
    `<documentoOrigem tipo="10">${escaparXml(docOrigemDigits.slice(0, 18))}</documentoOrigem>` +
    `<referencia><periodo>0</periodo><mes>${escaparXml(refMes)}</mes><ano>${escaparXml(refAno)}</ano></referencia>` +
    `<dataVencimento>${escaparXml(venc)}</dataVencimento>` +
    `<valor tipo="11">${valorFmt}</valor>` +
    `${extrasXml}` +
    `</item></itensGNRE>` +
    `<valorGNRE>${valorFmt}</valorGNRE>` +
    `<dataPagamento>${escaparXml(venc)}</dataPagamento>` +
    `</TDadosGNRE>` +
    `</guias>` +
    `</TLote_GNRE>`;

  return envelopeSoap12('http://www.gnre.pe.gov.br/webservice/GnreLoteRecepcao', '2.00', body);
}

export interface ParamsConsResultadoLoteGnre {
  ambiente: AmbienteGnre;
  numeroRecibo: string;
  incluirPdfGuias?: boolean;
  incluirArquivoPagamento?: boolean;
}

export function montarXmlConsResultadoLoteGnre(params: ParamsConsResultadoLoteGnre): string {
  const recibo = apenasDigitos(params.numeroRecibo);
  if (!recibo) throw new Error('Número de recibo inválido para consulta de lote GNRE.');
  const body =
    `<TConsLote_GNRE xmlns="http://www.gnre.pe.gov.br">` +
    `<ambiente>${codigoAmbiente(params.ambiente)}</ambiente>` +
    `<numeroRecibo>${escaparXml(recibo)}</numeroRecibo>` +
    `<incluirPDFGuias>${params.incluirPdfGuias !== false ? 'S' : 'N'}</incluirPDFGuias>` +
    `<incluirArquivoPagamento>${params.incluirArquivoPagamento ? 'S' : 'N'}</incluirArquivoPagamento>` +
    `</TConsLote_GNRE>`;
  return envelopeSoap12('http://www.gnre.pe.gov.br/webservice/GnreResultadoLote', '2.00', body);
}

function extrairTag(xml: string, tag: string): string {
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tag}>`, 'i');
  const m = re.exec(xml);
  if (!m) return '';
  let raw = m[1].trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(raw);
  if (cdata) return cdata[1].trim();
  return decodificarEntidadesBasicas(raw);
}

function extrairBlocos(xml: string, tag: string): string[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tag}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) out.push(m[1]);
  return out;
}

function decodificarEntidadesBasicas(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export interface RetornoConfigUfGnre {
  uf: string;
  codigoSituacao: string;
  descricaoSituacao: string;
  exigeUfFavorecida: boolean;
  exigeReceita: boolean;
  receitas: Array<{ codigo: string; descricao: string; exigeContribuinteEmitente: boolean }>;
}

export function parsearRetornoConfigUfGnre(xml: string): RetornoConfigUfGnre {
  validarContraXxe(xml);
  const sitBloco = extrairTag(xml, 'situacaoConsulta');
  const receitaMatches = [
    ...xml.matchAll(/<(?:[\w-]+:)?receita\b[^>]*codigo="([^"]+)"[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?receita>/gi),
  ];
  const receitas = receitaMatches.map((m) => ({
    codigo: decodificarEntidadesBasicas(m[1]),
    descricao: extrairTag(m[2], 'descricao'),
    exigeContribuinteEmitente: extrairTag(m[2], 'exigeContribuinteEmitente').toUpperCase() === 'S',
  }));
  return {
    uf: extrairTag(xml, 'uf') || 'PR',
    codigoSituacao: sitBloco ? extrairTag(sitBloco, 'codigo') : '',
    descricaoSituacao: sitBloco ? extrairTag(sitBloco, 'descricao') : '',
    exigeUfFavorecida: extrairTag(xml, 'exigeUfFavorecida').toUpperCase() === 'S',
    exigeReceita: extrairTag(xml, 'exigeReceita').toUpperCase() === 'S',
    receitas,
  };
}

export interface RetornoRecepcaoLoteGnre {
  codigoSituacao: string;
  descricaoSituacao: string;
  numeroRecibo: string;
  dataHoraRecibo?: string;
  tempoEstimadoProcMs: number;
}

export function parsearRetornoRecepcaoLoteGnre(xml: string): RetornoRecepcaoLoteGnre {
  validarContraXxe(xml);
  const sitBloco = extrairTag(xml, 'situacaoRecepcao');
  const reciboBloco = extrairTag(xml, 'recibo');
  const tempoRaw = parseInt(extrairTag(reciboBloco || xml, 'tempoEstimadoProc'), 10);
  return {
    codigoSituacao: sitBloco ? extrairTag(sitBloco, 'codigo') : '',
    descricaoSituacao: sitBloco ? extrairTag(sitBloco, 'descricao') : '',
    numeroRecibo: reciboBloco ? extrairTag(reciboBloco, 'numero') : '',
    dataHoraRecibo: reciboBloco ? extrairTag(reciboBloco, 'dataHoraRecibo') || undefined : undefined,
    tempoEstimadoProcMs: Number.isFinite(tempoRaw) && tempoRaw > 0 ? tempoRaw : 0,
  };
}

export interface RejeicaoGnre {
  codigo: string;
  descricao: string;
  campo?: string;
}

export interface RetornoResultadoLoteGnre {
  situacaoProcessamento: string;
  descricaoSituacao: string;
  situacaoGuia?: string;
  linhaDigitavel?: string;
  codigoBarras?: string;
  nossoNumero?: string;
  valorTotal?: string;
  pdfGuiasBase64?: string;
  rejeicoes: RejeicaoGnre[];
}

export function parsearRetornoResultadoLoteGnre(xml: string): RetornoResultadoLoteGnre {
  validarContraXxe(xml);
  const sitBloco = extrairTag(xml, 'situacaoProcess');
  const motivos = extrairBlocos(xml, 'motivo');
  const rejeicoes: RejeicaoGnre[] = motivos.map((b) => ({
    codigo: extrairTag(b, 'codigo'),
    descricao: extrairTag(b, 'descricao'),
    ...(extrairTag(b, 'campo') ? { campo: extrairTag(b, 'campo') } : {}),
  }));
  return {
    situacaoProcessamento: sitBloco ? extrairTag(sitBloco, 'codigo') : '',
    descricaoSituacao: sitBloco ? extrairTag(sitBloco, 'descricao') : '',
    situacaoGuia: extrairTag(xml, 'situacaoGuia') || undefined,
    linhaDigitavel: extrairTag(xml, 'linhaDigitavel') || undefined,
    codigoBarras: extrairTag(xml, 'codigoBarras') || undefined,
    nossoNumero: extrairTag(xml, 'nossoNumero') || undefined,
    valorTotal: extrairTag(xml, 'valorGNRE') || undefined,
    pdfGuiasBase64: extrairTag(xml, 'pdfGuias') || undefined,
    rejeicoes,
  };
}
