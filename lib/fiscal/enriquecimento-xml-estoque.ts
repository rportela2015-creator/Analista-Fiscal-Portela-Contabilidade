/**
 * Enriquecimento Determinístico com XMLs NF-e (Entradas 2024–2026 e Devoluções 2027)
 * 100% isomórfico DEP-1 — ZERO imports `node:*`, `parseTagValue: false` para
 * preservar zeros à esquerda e chaves de 44 dígitos.
 */

import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type {
  EventoEstoqueInput,
  InventarioItemInput,
  MetodoCusteioEstoque,
  ParcelaEstoqueInput,
  TipoFornecedorEstoque,
} from '../types/credito-estoque';
import { validarChaveNfeModulo11 } from './mapeador-colunas-erp';

export type TipoDocumentoXmlEstoque = 'ENTRADA' | 'DEVOLUCAO_COMPRA' | 'DEVOLUCAO_VENDA';

export interface ItemXmlNfeEstoque {
  nItem: string;
  cProd: string;
  xProd: string;
  ncm: string;
  cfop: string;
  qCom: string;
  vProd: string;
  cstPis: string | null;
  cstCofins: string | null;
}

export interface ResumoXmlNfeEstoque {
  validoXml: boolean;
  chaveNfe: string;
  chaveNfeValida: boolean;
  dhEmi: string;
  dtEmissaoIso: string | null;
  statusSefaz: string;
  emitente: {
    cnpjCpf: string | null;
    crt: string | null;
    tipoFornecedor: TipoFornecedorEstoque;
  };
  chavesReferenciadas: string[];
  tipoDocumento: TipoDocumentoXmlEstoque;
  itens: ItemXmlNfeEstoque[];
  valorTotalProdutos: string;
}

export interface ResultadoEnriquecimentoXml {
  xmlsProcessados: number;
  entradasIdentificadas: number;
  devolucoesCompraIdentificadas: number;
  devolucoesVendaIdentificadas: number;
  parcelasReconstruidasCount: number;
  parcelasAtualizadas: Array<ParcelaEstoqueInput & { id: string }>;
  eventosGerados: EventoEstoqueInput[];
  resumosXml: ResumoXmlNfeEstoque[];
  alertas: Array<{ codigo: string; chaveNfe: string; mensagem: string }>;
}

const CFOPS_DEVOLUCAO_COMPRA = new Set([
  '5201', '5202', '6201', '6202',
  '5410', '5411', '6410', '6411',
  '5208', '5209', '6208', '6209',
  '5553', '6553', '5556', '6556',
]);

const CFOPS_DEVOLUCAO_VENDA = new Set([
  '1201', '1202', '2201', '2202',
  '1410', '1411', '2410', '2411',
  '1203', '1204', '2203', '2204',
  '1553', '2553', '1660', '1661', '2660', '2661',
]);

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function mapearCStatParaStatusSefaz(infProt: Record<string, unknown> | undefined): string {
  if (!infProt || !infProt.cStat) return 'SEM_PROTOCOLO';
  const cStat = String(infProt.cStat).trim();
  if (cStat === '100' || cStat === '150') return 'AUTORIZADA';
  if (cStat === '101' || cStat === '151') return 'CANCELADA';
  if (cStat === '110' || cStat === '301' || cStat === '302') return 'DENEGADA';
  if (cStat === '102') return 'INUTILIZADA';
  return 'OUTRO';
}

function extrairCstImposto(bloco: unknown): string | null {
  if (!bloco || typeof bloco !== 'object') return null;
  for (const val of Object.values(bloco as Record<string, unknown>)) {
    if (val && typeof val === 'object') {
      const cst = (val as Record<string, unknown>).CST;
      if (cst !== undefined && cst !== null && String(cst).trim() !== '') {
        return String(cst).trim().padStart(2, '0');
      }
    }
  }
  return null;
}

export function extrairResumoXmlNfeEstoque(xmlContent: string): ResumoXmlNfeEstoque {
  const validacao = XMLValidator.validate(xmlContent);
  if (validacao !== true) {
    return {
      validoXml: false,
      chaveNfe: '',
      chaveNfeValida: false,
      dhEmi: '',
      dtEmissaoIso: null,
      statusSefaz: 'INVALIDO',
      emitente: { cnpjCpf: null, crt: null, tipoFornecedor: 'PJ_REGIME_NORMAL' },
      chavesReferenciadas: [],
      tipoDocumento: 'ENTRADA',
      itens: [],
      valorTotalProdutos: '0',
    };
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
    trimValues: true,
  });

  const parsed = parser.parse(xmlContent) as Record<string, unknown>;
  const nfeProc = parsed.nfeProc as Record<string, unknown> | undefined;
  const nfe = (nfeProc?.NFe ?? parsed.NFe) as Record<string, unknown> | undefined;
  const infNFe = nfe?.infNFe as Record<string, unknown> | undefined;

  if (!infNFe) {
    return {
      validoXml: false,
      chaveNfe: '',
      chaveNfeValida: false,
      dhEmi: '',
      dtEmissaoIso: null,
      statusSefaz: 'INVALIDO',
      emitente: { cnpjCpf: null, crt: null, tipoFornecedor: 'PJ_REGIME_NORMAL' },
      chavesReferenciadas: [],
      tipoDocumento: 'ENTRADA',
      itens: [],
      valorTotalProdutos: '0',
    };
  }

  const protNFe = nfeProc?.protNFe as Record<string, unknown> | undefined;
  const infProt = protNFe?.infProt as Record<string, unknown> | undefined;
  const chaveAttr = String(infNFe['@_Id'] ?? '').replace(/^NFe/i, '').replace(/\D/g, '');
  const chaveProt = String(infProt?.chNFe ?? '').replace(/\D/g, '');
  const chaveNfe = chaveProt.length === 44 ? chaveProt : chaveAttr;
  const chaveNfeValida = validarChaveNfeModulo11(chaveNfe);

  const ide = (infNFe.ide as Record<string, unknown>) ?? {};
  const dhEmi = String(ide.dhEmi ?? ide.dEmi ?? '').trim();
  const dtEmissaoIso = /^\d{4}-\d{2}-\d{2}/.test(dhEmi) ? dhEmi.slice(0, 10) : null;

  const statusSefaz = mapearCStatParaStatusSefaz(infProt);

  const emit = (infNFe.emit as Record<string, unknown>) ?? {};
  const emitCnpj = emit.CNPJ ? String(emit.CNPJ).replace(/[^0-9A-Za-z]/g, '').toUpperCase() : null;
  const emitCpf = emit.CPF ? String(emit.CPF).replace(/\D/g, '') : null;
  const crt = emit.CRT !== undefined && emit.CRT !== null ? String(emit.CRT).trim() : null;

  const enderEmit = (emit.enderEmit as Record<string, unknown>) ?? {};
  const ufEmit = String(enderEmit.UF ?? '').trim().toUpperCase();

  let tipoFornecedor: TipoFornecedorEstoque = 'PJ_REGIME_NORMAL';
  if (ufEmit === 'EX' || emit.idEstrangeiro) {
    tipoFornecedor = 'EXTERIOR';
  } else if (emitCpf && !emitCnpj) {
    tipoFornecedor = 'PESSOA_FISICA';
  } else if (crt === '1' || crt === '2' || crt === '4') {
    tipoFornecedor = 'PJ_SIMPLES_NACIONAL';
  }

  const nfRefs = asArray(ide.NFref as Record<string, unknown> | Record<string, unknown>[]);
  const chavesReferenciadas = nfRefs
    .map((ref) => String(ref?.refNFe ?? '').replace(/\D/g, ''))
    .filter((ch) => ch.length === 44);

  const dets = asArray(infNFe.det as Record<string, unknown> | Record<string, unknown>[]);
  const itens: ItemXmlNfeEstoque[] = [];
  let temDevCompra = false;
  let temDevVenda = false;

  for (const det of dets) {
    const prod = (det.prod as Record<string, unknown>) ?? {};
    const imposto = (det.imposto as Record<string, unknown>) ?? {};
    const cfop = String(prod.CFOP ?? '').replace(/\D/g, '');
    if (CFOPS_DEVOLUCAO_COMPRA.has(cfop)) temDevCompra = true;
    if (CFOPS_DEVOLUCAO_VENDA.has(cfop)) temDevVenda = true;

    itens.push({
      nItem: String(det['@_nItem'] ?? ''),
      cProd: String(prod.cProd ?? '').trim(),
      xProd: String(prod.xProd ?? '').trim(),
      ncm: String(prod.NCM ?? '').replace(/\D/g, ''),
      cfop,
      qCom: String(prod.qCom ?? '0').trim(),
      vProd: String(prod.vProd ?? '0').trim(),
      cstPis: extrairCstImposto(imposto.PIS),
      cstCofins: extrairCstImposto(imposto.COFINS),
    });
  }

  let tipoDocumento: TipoDocumentoXmlEstoque = 'ENTRADA';
  if (temDevCompra) tipoDocumento = 'DEVOLUCAO_COMPRA';
  else if (temDevVenda) tipoDocumento = 'DEVOLUCAO_VENDA';

  const total = ((infNFe.total as Record<string, unknown>)?.ICMSTot as Record<string, unknown>) ?? {};
  const valorTotalProdutos = String(total.vProd ?? '0').trim();

  return {
    validoXml: true,
    chaveNfe,
    chaveNfeValida,
    dhEmi,
    dtEmissaoIso,
    statusSefaz,
    emitente: {
      cnpjCpf: emitCnpj || emitCpf || null,
      crt,
      tipoFornecedor,
    },
    chavesReferenciadas,
    tipoDocumento,
    itens,
    valorTotalProdutos,
  };
}

export function enriquecerEstoqueComXmls(params: {
  lote: { metodo_custeio: MetodoCusteioEstoque };
  itens: Array<InventarioItemInput & { id: string }>;
  parcelas: Array<ParcelaEstoqueInput & { id: string }>;
  xmls: string[];
  reconstruirParcelasPorXml?: boolean;
}): ResultadoEnriquecimentoXml {
  const resumosXml = params.xmls.map((xml) => extrairResumoXmlNfeEstoque(xml));
  const alertas: Array<{ codigo: string; chaveNfe: string; mensagem: string }> = [];

  const entradas = resumosXml.filter((r) => r.validoXml && r.tipoDocumento === 'ENTRADA');
  const devolucoesCompra = resumosXml.filter(
    (r) => r.validoXml && r.tipoDocumento === 'DEVOLUCAO_COMPRA'
  );
  const devolucoesVenda = resumosXml.filter(
    (r) => r.validoXml && r.tipoDocumento === 'DEVOLUCAO_VENDA'
  );

  for (const r of resumosXml) {
    if (!r.validoXml) {
      alertas.push({
        codigo: 'XML_MALFORMADO',
        chaveNfe: '',
        mensagem: 'Um arquivo XML enviado é inválido ou não segue o schema NF-e.',
      });
    } else if (r.chaveNfe && !r.chaveNfeValida) {
      alertas.push({
        codigo: 'CHAVE_XML_DV_INVALIDO',
        chaveNfe: r.chaveNfe,
        mensagem: `Chave NF-e ${r.chaveNfe} com falha no DV Módulo 11.`,
      });
    }
  }

  const itemPorId = new Map(params.itens.map((it) => [it.id, it]));
  const parcelasAtualizadas = params.parcelas.map((p) => ({ ...p }));
  let parcelasReconstruidasCount = 0;

  if (params.reconstruirParcelasPorXml) {
    // Em PEPS, saldo final remanescente corresponde às entradas mais recentes (<= 2026-12-31)
    const entradasOrdenadas = [...entradas]
      .filter((e) => !e.dtEmissaoIso || e.dtEmissaoIso <= '2026-12-31')
      .sort((a, b) => {
        if (params.lote.metodo_custeio === 'PEPS') {
          return b.dhEmi.localeCompare(a.dhEmi);
        }
        return a.dhEmi.localeCompare(b.dhEmi);
      });

    for (const parc of parcelasAtualizadas) {
      if (parc.chave_doc && parc.doc_fiscal_idoneo) continue;
      const item = itemPorId.get(parc.inventario_item_id);
      if (!item) continue;

      let matchXml: ResumoXmlNfeEstoque | undefined;
      let matchedBy: 'SKU' | 'NCM' | null = null;

      for (const ent of entradasOrdenadas) {
        if (ent.itens.some((xi) => xi.cProd && xi.cProd === item.id_item_sku)) {
          matchXml = ent;
          matchedBy = 'SKU';
          break;
        }
      }
      if (!matchXml && item.ncm) {
        for (const ent of entradasOrdenadas) {
          if (ent.itens.some((xi) => xi.ncm && xi.ncm === item.ncm)) {
            matchXml = ent;
            matchedBy = 'NCM';
            break;
          }
        }
      }

      if (matchXml && matchedBy) {
        parc.chave_doc = matchXml.chaveNfe || parc.chave_doc || null;
        parc.dt_emissao = matchXml.dtEmissaoIso || parc.dt_emissao || null;
        parc.tipo_fornecedor = matchXml.emitente.tipoFornecedor;
        parc.cnpj_cpf_fornecedor = matchXml.emitente.cnpjCpf || parc.cnpj_cpf_fornecedor || null;
        parc.status_sefaz = matchXml.statusSefaz;
        parc.doc_fiscal_idoneo =
          matchXml.chaveNfeValida &&
          matchXml.statusSefaz !== 'CANCELADA' &&
          matchXml.statusSefaz !== 'DENEGADA' &&
          matchXml.statusSefaz !== 'INUTILIZADA';
        parc.metadata_json = {
          ...(parc.metadata_json ?? {}),
          origem_reconstrucao: {
            metodo_custeio: params.lote.metodo_custeio,
            chaveNfe: matchXml.chaveNfe,
            matchedBy,
          },
        };
        parcelasReconstruidasCount++;
      }
    }
  }

  const entradaPorChave = new Map<string, ResumoXmlNfeEstoque>();
  for (const ent of entradas) {
    if (ent.chaveNfe) entradaPorChave.set(ent.chaveNfe, ent);
  }

  const eventosGerados: EventoEstoqueInput[] = [];
  for (const dev of [...devolucoesCompra, ...devolucoesVenda]) {
    const chaveOrigem = dev.chavesReferenciadas[0] || null;
    const parcelaRef = chaveOrigem
      ? parcelasAtualizadas.find((p) => p.chave_doc === chaveOrigem)
      : undefined;
    const entradaOrigemXml = chaveOrigem ? entradaPorChave.get(chaveOrigem) : undefined;
    const dtEmissaoOrigem =
      entradaOrigemXml?.dtEmissaoIso ?? parcelaRef?.dt_emissao ?? null;

    const tipoEvento =
      dev.tipoDocumento === 'DEVOLUCAO_COMPRA' ? 'DEV_COMPRA' : 'DEV_VENDA';

    const qtdItem = dev.itens[0]?.qCom || '0';
    const valEvento = dev.valorTotalProdutos !== '0' ? dev.valorTotalProdutos : (dev.itens[0]?.vProd || '0');

    eventosGerados.push({
      estabelecimento_id: parcelaRef
        ? itemPorId.get(parcelaRef.inventario_item_id)?.estabelecimento_id ?? null
        : null,
      parcela_id: parcelaRef?.id ?? null,
      tipo_evento: tipoEvento,
      chave_doc_origem: chaveOrigem,
      dt_emissao_origem: dtEmissaoOrigem,
      chave_doc_evento: dev.chaveNfe || null,
      dt_hora_evento: dev.dhEmi || `${dev.dtEmissaoIso || '2027-01-15'}T00:00:00Z`,
      quantidade_evento: qtdItem,
      valor_fiscal_evento: valEvento,
      momento_corte: 'PRE_TRANSMISSAO',
    });
  }

  return {
    xmlsProcessados: resumosXml.length,
    entradasIdentificadas: entradas.length,
    devolucoesCompraIdentificadas: devolucoesCompra.length,
    devolucoesVendaIdentificadas: devolucoesVenda.length,
    parcelasReconstruidasCount,
    parcelasAtualizadas,
    eventosGerados,
    resumosXml,
    alertas,
  };
}
