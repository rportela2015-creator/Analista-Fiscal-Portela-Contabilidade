'use client';

import { Dataset, Reforma, Record8 } from '@/lib/data';
import { XmlCtx, XmlParam } from '@/lib/xml';
import { Finalidade, Operacao, Regime, type DiagnosticoParametrizacao, parametrizarLoteNfe } from '@/lib/parametrizacao';
import {
  converterItemExtracaoParaPrecificacao,
  type ParametrizacaoItemInput,
  type PrecificacaoItemInput,
} from '@/lib/extrator-nfe-types';
import { ParametrosErpPayload, ParametrosErpItem } from '@/lib/relatorio-erp';
import type { NormativeCitation } from '@/components/ui';
import {
  converterAuditadoParaPrecificacao,
  type CustoCpc16Segregado,
  type ItemFiscalAuditado,
} from '@/lib/types/item-fiscal-auditado';
import {
  DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
  aplicarSaneamentoNcmNoItem,
  resolverRastreabilidadeSnapshot,
  type RastreabilidadeSnapshotFiscal,
  type SaneamentoNcmAuditado,
} from '@/lib/fiscal/saneamento-ncm';
import { normalizarEstadoInicialOperacaoUf } from '@/lib/fiscal/operacao-uf';
import {
  gerarSugestoesClassificacaoDeterministica,
  type ItemDeParaFiscal,
  type OpcaoIbsCbsSugerida,
  type RelatorioDeParaConsolidado,
  type SugestaoClassificacaoCandidato,
} from '@/lib/fiscal/de-para';
import {
  buscarDecisaoPersistida,
} from '@/lib/fiscal/de-para/adaptadores';
import {
  gerarChaveProdutoSaneamento,
  type DecisaoSaneamentoProduto,
} from '@/lib/types/persistencia-fiscal';
import type { ParametrosGranularesConfirmados } from '../relatorios/PainelDeParaFiscal';
import type { ContextoDecisaoV4Parametrizacao } from '../auditoria/PainelEnquadramentoV4Card';
import type { Empresa } from '@/lib/fiscal/perfil-tributario';

export type ParametrizacaoLoteResult = ReturnType<typeof parametrizarLoteNfe>;

export const CBENEF_SENTINELAS = new Set(['', '—', 'SEM_CBENEF', 'SEMCBENEF', 'A_CONFIRMAR']);
export const CCLASSTRIB_PENDENTES = new Set(['', 'A_CONFIRMAR', 'A CONFIRMAR', 'ANEXO_IX_PENDENTE']);

export const UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB',
  'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

export const SELO_CLASSE: Record<string, string> = {
  oficial: 'oficial',
  duvidoso: 'duvidoso',
  inferido: 'inferido',
  derivada: 'derivada',
};

export const FONTES: Record<string, string> = {
  'tabela oficial': 'selo-oficial',
  'regra do app': 'selo-derivada',
  'a preencher': 'selo-inferido',
};

export const STATUS_V4_VALIDOS = new Set([
  'AUTO',
  'CONDICIONADA',
  'REVISAO',
  'PROVISORIA_REGULAR',
]);

export const ESTADO_OPERACAO_INICIAL = normalizarEstadoInicialOperacaoUf({
  ufEmitente: 'PR',
  operacao: 'interna',
  ufDestinatario: 'PR',
});

export const ROTULO_REGIME_RESUMO: Record<Regime, string> = {
  simples: 'Simples Nacional (CRT 1)',
  presumido: 'Lucro Presumido (CRT 3)',
  real: 'Lucro Real (CRT 3)',
};

export function obterRotuloRegimeResumo(regime: Regime, regApIBSCBSSN?: string | null): string {
  if (regime === 'simples' && String(regApIBSCBSSN ?? '') === '1') {
    return 'Simples Híbrido (CRT 1 · IBS/CBS por fora)';
  }
  return ROTULO_REGIME_RESUMO[regime];
}

export const ROTULO_OPERACAO_RESUMO: Record<Operacao, string> = {
  interna: 'Interna',
  interestadual: 'Interestadual',
  importacao: 'Importação',
  exportacao: 'Exportação',
};

export const ROTULO_FINALIDADE_RESUMO: Record<Finalidade, string> = {
  comercializacao: 'Revenda',
  industrializacao: 'Industrialização',
  consumo: 'Uso e Consumo',
  ativo: 'Ativo Imobilizado',
};

export const CITACOES_NORMATIVAS_PARAMETRIZAR: NormativeCitation[] = [
  {
    id: 'cit-param-nfe',
    norma: 'Manual de Orientação do Contribuinte (MOC) NF-e / NFC-e & NT 2026.008',
    artigo: 'Grupos <ide>, <emit>, <prod>, <ICMS>, <PIS/COFINS> e <IBSCBS>',
    ementa: 'Estrutura de campos fiscais e regras de validação de schema XML para parametrização de emissores ERP.',
    esfera: 'federal',
    statusVigencia: 'vigente',
  },
  {
    id: 'cit-param-lc214',
    norma: 'Lei Complementar nº 214/2025 & RICMS/PR Decreto nº 7.871/2017',
    artigo: 'cClassTrib, CST-IBS/CBS, CEST e CFOP',
    ementa: 'Vinculação do cenário operacional (regime, UF e finalidade) aos códigos oficiais exigidos na emissão.',
    esfera: 'federal',
    statusVigencia: 'vigente',
  },
];

export function normalizarDescricaoCpc16(s?: string | null): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function gerarChaveCanonicaCustoCpc16(params: {
  codigo?: string | null;
  ncm?: string | null;
  descricao?: string | null;
}): string {
  const cod = String(params.codigo ?? '').trim().toUpperCase();
  const ncm = String(params.ncm ?? '').replace(/\D/g, '');
  const desc = normalizarDescricaoCpc16(params.descricao);
  return `${cod}|${ncm}|${desc}`;
}

export function resolverVinculoItemLoteAtivo(params: {
  textoAtivo: string;
  ncmAtivo?: string | null;
  itemLoteSelecionado?: ParametrizacaoItemInput;
  audItemSelecionado?: ItemFiscalAuditado;
}): {
  vinculado: boolean;
  custoCpc16?: CustoCpc16Segregado;
  saneamentoNcm?: SaneamentoNcmAuditado;
} {
  const { textoAtivo, ncmAtivo, itemLoteSelecionado, audItemSelecionado } = params;
  if (!itemLoteSelecionado && !audItemSelecionado) {
    return { vinculado: false };
  }

  const descAtiva = normalizarDescricaoCpc16(textoAtivo);
  const ncmDigAtivo = String(ncmAtivo ?? '').replace(/\D/g, '');

  const candDescs = [itemLoteSelecionado?.descricao, audItemSelecionado?.xProd]
    .map(normalizarDescricaoCpc16)
    .filter(Boolean);

  const candNcms = [
    itemLoteSelecionado?.ncm,
    audItemSelecionado?.ncmEscrituradoEntrada,
    audItemSelecionado?.ncm,
    audItemSelecionado?.saneamentoNcm?.ncmSaneadoSaida,
  ]
    .map((n) => String(n ?? '').replace(/\D/g, ''))
    .filter((n) => n.length === 8);

  const descCompat = !descAtiva || candDescs.length === 0 || candDescs.includes(descAtiva);
  const ncmCompat = ncmDigAtivo.length !== 8 || candNcms.length === 0 || candNcms.includes(ncmDigAtivo);
  const vinculado = Boolean((candDescs.length > 0 || candNcms.length > 0) && descCompat && ncmCompat);

  if (!vinculado) {
    return { vinculado: false, custoCpc16: undefined, saneamentoNcm: undefined };
  }

  return {
    vinculado: true,
    custoCpc16: itemLoteSelecionado?.custoCpc16 || audItemSelecionado?.custoCpc16,
    saneamentoNcm: audItemSelecionado?.saneamentoNcm,
  };
}

/**
 * Helper puro para aplicar parâmetros `PARA` recomendados em Parametrização ERP:
 * - Preserva intacto `itemAuditado.ncmEscrituradoEntrada` (imutabilidade de entrada XML).
 * - Preserva `DEP-6` (quando `enquadramentoPendente === true` / `cClassTrib` vazio/pendente, jamais grava `'000001'`).
 */
export function aplicarParametrizacaoDeParaNoItem(
  itemAtual: ParametrizacaoItemInput,
  itemDePara: ItemDeParaFiscal
): ParametrizacaoItemInput {
  const getPara = (campoNome: string): string =>
    (itemDePara.camposComparativos.find((c) => c.campo === campoNome)?.valorRecomendado || '').trim();

  const ncmRecDig = (itemDePara.ncmRecomendado || getPara('NCM')).replace(/\D/g, '');
  const cestRec = getPara('CEST');
  const cfopRec = getPara('CFOP').replace(/\D/g, '');
  const cstRec = getPara('CST/CSOSN').replace(/\D/g, '');
  const cBenefRec = getPara('cBenef');

  const ref = itemDePara.aliquotasVigentes.reformaTributaria;
  const cClassLimpo = (ref.cClassTrib || '').trim();
  const ehPendente = Boolean(
    ref.enquadramentoPendente || CCLASSTRIB_PENDENTES.has(cClassLimpo.toUpperCase())
  );

  let nextCstIcms = itemAtual.cstIcmsOrigem;
  let nextCsosn = itemAtual.csosnOrigem;
  if (cstRec.length === 3) {
    nextCsosn = cstRec;
    nextCstIcms = undefined;
  } else if (cstRec.length === 2) {
    nextCstIcms = cstRec;
    nextCsosn = undefined;
  }

  return {
    ...itemAtual,
    ncm: ncmRecDig.length === 8 ? ncmRecDig : itemAtual.ncm,
    cest: cestRec && cestRec !== '—' ? cestRec : itemAtual.cest,
    cfopSaidaSugerido: cfopRec.length === 4 ? cfopRec : itemAtual.cfopSaidaSugerido,
    cstIcmsOrigem: nextCstIcms,
    csosnOrigem: nextCsosn,
    beneficioIcmsPr:
      cBenefRec && !CBENEF_SENTINELAS.has(cBenefRec.toUpperCase())
        ? cBenefRec
        : itemAtual.beneficioIcmsPr,
    cstIbsCbsSugerido: ehPendente
      ? ''
      : ref.cstIbsCbs || itemAtual.cstIbsCbsSugerido || '',
    cClassTribSugerido: ehPendente ? '' : cClassLimpo,
    reducaoIbsCbsPct: ehPendente ? itemAtual.reducaoIbsCbsPct : ref.reducaoIbsCbsPct,
    itemAuditado: itemAtual.itemAuditado,
  };
}

export function baixarArquivo(conteudo: string, nomeArquivo: string, mime: string) {
  if (typeof window === 'undefined' || !window.URL?.createObjectURL) return;
  const blob = new Blob([conteudo], { type: mime });
  baixarBlobArquivo(blob, nomeArquivo);
}

export function baixarBlobArquivo(blob: Blob, nomeArquivo: string) {
  if (typeof window === 'undefined' || !window.URL?.createObjectURL) return;
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

export function enriquecerItensDeParaParametrizacao(params: {
  baseRel: RelatorioDeParaConsolidado;
  usaLoteOriginal: boolean;
  loteItens: ParametrizacaoItemInput[];
  loteAuditados: ItemFiscalAuditado[];
  ncmOriginalPorIdx: Record<number, string>;
  ncmBaseChaveAtiva: string;
  empresaCnaeInfo: { cnaePrincipal?: string; cnaesSecundarios?: string[]; atividade?: string };
  ctx: XmlCtx;
  ufDestinoEfetiva: string;
  anoRef: number;
  reforma: Reforma | null;
  ds: Dataset;
}): ItemDeParaFiscal[] {
  const {
    baseRel,
    usaLoteOriginal,
    loteItens,
    loteAuditados,
    ncmOriginalPorIdx,
    ncmBaseChaveAtiva,
    empresaCnaeInfo,
    ctx,
    ufDestinoEfetiva,
    anoRef,
    reforma,
    ds,
  } = params;

  return baseRel.itens.map((dpItem, idx) => {
    const fonte = usaLoteOriginal ? loteItens[idx] : undefined;
    const aud = fonte?.itemAuditado || (usaLoteOriginal ? loteAuditados[idx] : undefined);
    const ncmOrig =
      limparDigitosNcm(aud?.ncmEscrituradoEntrada) ||
      (usaLoteOriginal ? ncmOriginalPorIdx[idx] : ncmBaseChaveAtiva) ||
      limparDigitosNcm(dpItem.ncmAtual);
    const sugestoes =
      dpItem.sugestoesDeterministicas ??
      gerarSugestoesClassificacaoDeterministica(
        {
          descricao: dpItem.descricaoProduto,
          ncmAtual: ncmOrig,
          cnaePrincipal: empresaCnaeInfo.cnaePrincipal,
          cnaesSecundarios: empresaCnaeInfo.cnaesSecundarios,
          atividade: empresaCnaeInfo.atividade,
          regimeTributario: ctx.regime,
          modalidadeSimples:
            ctx.regime === 'simples' && ctx.regApIBSCBSSN === '1' ? 'hibrido' : undefined,
          ufOrigem: ctx.ufEmi,
          ufDestino: ufDestinoEfetiva,
          finalidade:
            ctx.finalidade === 'consumo'
              ? 'uso_consumo'
              : ctx.finalidade === 'ativo'
                ? 'ativo_imobilizado'
                : ctx.finalidade,
          anoCalendario: anoRef,
          dataFatoGerador: `${anoRef}-06-01`,
          reforma,
        },
        ds
      ).candidatos;
    return {
      ...dpItem,
      ...(ncmOrig ? { ncmEscrituradoEntrada: ncmOrig, ncmAtual: ncmOrig } : {}),
      sugestoesDeterministicas: sugestoes,
    };
  });
}

export function abrirEmNovaAba(conteudoHtml: string) {
  if (typeof window === 'undefined') return;
  const win = window.open('', '_blank', 'noopener,noreferrer');
  if (win) {
    win.document.write(conteudoHtml);
    win.document.close();
  }
}

export function extrairPayloadErp(
  ctx: XmlCtx,
  rec: Record8 | null,
  p: XmlParam | null,
  texto: string,
  emitenteNome?: string,
  custoCpc16?: CustoCpc16Segregado,
  saneamentoNcm?: SaneamentoNcmAuditado,
  rastreabilidadeSnapshot?: RastreabilidadeSnapshotFiscal,
  decisaoPersistida?: DecisaoSaneamentoProduto | null,
  decisoesPersistidas?: Record<string, DecisaoSaneamentoProduto> | null,
): ParametrosErpPayload {
  const camposProd = p?.campos.find((b) => b.tag === 'prod')?.campos || [];
  const camposIcms = p?.campos.find((b) => b.grupo.startsWith('ICMS'))?.campos || [];
  const camposIpi = p?.campos.find((b) => b.grupo === 'IPI' || b.tag === 'gIPI')?.campos || [];
  const camposPis = p?.campos.find((b) => b.grupo === 'PIS/COFINS' || b.tag === 'tributosPisCofins')?.campos || [];
  const camposIbs = p?.campos.find((b) => b.tag === 'IBSCBS')?.campos || [];
  const camposIs = p?.campos.find((b) => b.tag === 'IS')?.campos || [];
  const simplesSemHibrido = ctx.regime === 'simples' && ctx.regApIBSCBSSN !== '1';
  const cClassForcadoLimpo = (ctx.cClassTribForcado || '').trim();
  const cClassXmlBruto = camposIbs.find((c) => c.tag === 'cClassTrib')?.valor || '';
  const cClassTrib =
    cClassForcadoLimpo || (simplesSemHibrido ? '' : cClassXmlBruto);
  const cstIbsCbsBruto = camposIbs.find((c) => c.tag === 'CST')?.valor || '';
  const cstIbsCbs = cClassTrib ? cstIbsCbsBruto : '';

  const cfopTag = camposProd.find((c) => c.tag === 'CFOP')?.valor || (ctx.operacao === 'interna' ? '5.102' : '6.102');
  const cestTag = camposProd.find((c) => c.tag === 'CEST')?.valor || (rec?.cest || [])[0] || '';
  const cstIcms = camposIcms.find((c) => c.tag === 'CST')?.valor || '';
  const csosn = camposIcms.find((c) => c.tag === 'CSOSN')?.valor || '';
  const cstIpi = camposIpi.find((c) => c.tag === 'CST')?.valor || '';
  const aliqIpiBruta = camposIpi.find((c) => c.tag === 'pIPI')?.valor || (rec?.ipi != null ? String(rec.ipi) : '');
  const ehRevendaIpi = ctx.finalidade === 'comercializacao';
  const aliqIpi =
    cstIpi === '53' && (ehRevendaIpi || ctx.regime === 'simples') && !ctx.industrial
      ? '0'
      : aliqIpiBruta;
  const cstPis = camposPis.find((c) => c.tag === 'PIS/CST')?.valor || '';
  const cstCofins = camposPis.find((c) => c.tag === 'COFINS/CST')?.valor || '';
  const aliqCbs = camposIbs.find((c) => c.tag === 'pCBS')?.valor || '';
  const aliqIbsUf = camposIbs.find((c) => c.tag === 'pIBSUF')?.valor || '';
  const aliqIbsMun = camposIbs.find((c) => c.tag === 'pIBSMun')?.valor || '';
  const isTributa = camposIs.length > 0;
  const cstIs = camposIs.find((c) => c.tag === 'CSTIS')?.valor || '';
  const aliqIsAdv = camposIs.find((c) => c.tag === 'pIS')?.valor || '';
  const resumoSincronizado = (p?.resumo || 'Parametrização gerada conforme regras oficiais.').replace(
    /\bCFOP\s+\d\.?\d{3}\b/gi,
    `CFOP ${String(cfopTag).replace(/\D/g, '')}`
  );

  const item: ParametrosErpItem = {
    cProd: 'PROD-001',
    xProd: texto.trim() || rec?.desc?.replace(/^[-–\s]+/, '') || 'Produto parametrizado',
    ncm: rec?.d8 || '',
    descricaoNcm: rec?.desc?.replace(/^[-–\s]+/, '') || '',
    cest: cestTag,
    cfop: cfopTag,
    cstIcms: cstIcms,
    csosn: csosn,
    cstIpi: cstIpi,
    aliqIpi: aliqIpi,
    cstPis: cstPis,
    cstCofins: cstCofins,
    cstIbsCbs: cstIbsCbs,
    cClassTrib: cClassTrib,
    aliqCbs: aliqCbs,
    aliqIbsUf: aliqIbsUf,
    aliqIbsMun: aliqIbsMun,
    isTributa: isTributa,
    cstIs: cstIs,
    aliqIsAdv: aliqIsAdv,
    instrucao: resumoSincronizado,
    ...(custoCpc16 ? { custoCpc16 } : {}),
    ...(saneamentoNcm ? { saneamentoNcm } : {}),
    ...(decisaoPersistida ? { decisaoPersistida } : {}),
  };

  return {
    contexto: {
      emitente: {
        nome: emitenteNome || undefined,
        cnpj: ctx.cnpj,
        ie: ctx.ie,
        municipioIbge: ctx.municipioIbge,
        uf: ctx.ufEmi,
        regime: ctx.regime,
        crt: ctx.regime === 'simples' ? '1' : '3',
        regApIBSCBSSN: ctx.regApIBSCBSSN,
      },
      destinatario: {
        cnpjCpf: ctx.cnpjDest,
        ie: ctx.ieDest,
        uf: ctx.ufDest,
        indIEDest: ctx.indFinal === 1 && !ctx.ieDest ? '9' : '1',
      },
      operacao: {
        tipo: ctx.operacao,
        finalidade: ctx.finalidade,
        modelo: ctx.modelo,
        anoReforma: ctx.anoReforma,
      },
    },
    itens: [item],
    ...(rastreabilidadeSnapshot ? { rastreabilidadeSnapshot } : {}),
    ...(decisoesPersistidas ? { decisoesPersistidas } : {}),
  };
}

export function sanitizarContextoDecisaoV4(raw: unknown): ContextoDecisaoV4Parametrizacao | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const statusStr = String(obj.status ?? '');
  if (!STATUS_V4_VALIDOS.has(statusStr)) return null;
  const pendBruto = Array.isArray(obj.predicadosPendentes) ? obj.predicadosPendentes : [];
  const predicadosPendentes = pendBruto
    .filter((p) => p && typeof p === 'object')
    .map((p) => {
      const rec = p as Record<string, unknown>;
      const ev = String(rec.evidenciaMinima ?? 'DOCUMENTAL');
      return {
        atributo: String(rec.atributo ?? ''),
        evidenciaMinima: (
          ev === 'CONSULTA_OFICIAL' || ev === 'DECLARADO' ? ev : 'DOCUMENTAL'
        ) as 'DOCUMENTAL' | 'CONSULTA_OFICIAL' | 'DECLARADO',
        perguntaSugerida: String(rec.perguntaSugerida ?? ''),
      };
    })
    .filter((p) => p.atributo.length > 0);
  const cobRaw = String(obj.nivelCobertura ?? 'PARCIAL');
  const nivelCobertura =
    cobRaw === 'CERTIFICADA' || cobRaw === 'SEM_COBERTURA' ? cobRaw : 'PARCIAL';
  return {
    status: statusStr as ContextoDecisaoV4Parametrizacao['status'],
    cst: typeof obj.cst === 'string' && /^\d{3}$/.test(obj.cst) ? obj.cst : null,
    cClassTrib:
      typeof obj.cClassTrib === 'string' && /^\d{6}$/.test(obj.cClassTrib)
        ? obj.cClassTrib
        : null,
    reducaoPct: Number.isFinite(Number(obj.reducaoPct)) ? Number(obj.reducaoPct) : 0,
    nivelCobertura,
    predicadosPendentes,
    motivoFinal: String(obj.motivoFinal ?? '').slice(0, 500),
    contextoHash: String(obj.contextoHash ?? '').slice(0, 64),
    codigoProduto: String(obj.codigoProduto ?? '').slice(0, 80),
    descricao: String(obj.descricao ?? '').slice(0, 200),
    ncm: String(obj.ncm ?? '').replace(/\D/g, '').slice(0, 8),
    statusTecnicoXml:
      typeof obj.statusTecnicoXml === 'string'
        ? (obj.statusTecnicoXml as ContextoDecisaoV4Parametrizacao['statusTecnicoXml'])
        : undefined,
    geradoEmIso: String(obj.geradoEmIso ?? ''),
  };
}

export function formatarDataParamBr(iso?: string | null): string {
  const m = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : 'hoje';
}

export function limparDigitosNcm(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

export function formatarNcmComPontos(val?: string | null): string {
  const d = limparDigitosNcm(val);
  if (d.length !== 8) return val || '';
  return `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6, 8)}`;
}

export function aplicarDecisaoNoParamItem(
  it: ParametrizacaoItemInput,
  dec: DecisaoSaneamentoProduto,
  ds: Dataset | null,
  marco: any
): ParametrizacaoItemInput {
  const cClassLimpo = limparDigitosNcm(dec.cClassTribSelecionado);
  const temCClass = cClassLimpo.length === 6;
  const cstIbs = limparDigitosNcm(dec.cstIbsCbsSelecionado);
  const cstSel = limparDigitosNcm(dec.cstCsosnSaidaSelecionado);
  const nextAud = it.itemAuditado
    ? aplicarSaneamentoNcmNoItem(it.itemAuditado, {
        ncmSaneado: dec.ncmSaneadoSaida,
        justificativaPericial:
          dec.justificativaLegal || 'Acerto persistido no Catálogo de Saneamento.',
        ds,
        marco,
        agoraIso: dec.confirmadoEm,
      })
    : undefined;

  return {
    ...it,
    ncm: dec.ncmSaneadoSaida || it.ncm,
    cest: dec.cestSelecionado || it.cest,
    cfopSaidaSugerido: dec.cfopSaidaSelecionado || it.cfopSaidaSugerido,
    cstIcmsOrigem: cstSel.length === 2 ? cstSel : cstSel.length === 3 ? undefined : it.cstIcmsOrigem,
    csosnOrigem: cstSel.length === 3 ? cstSel : cstSel.length === 2 ? undefined : it.csosnOrigem,
    beneficioIcmsPr:
      dec.cBenefSelecionado && !CBENEF_SENTINELAS.has(dec.cBenefSelecionado)
        ? dec.cBenefSelecionado
        : it.beneficioIcmsPr,
    cstIbsCbsSugerido: temCClass ? cstIbs || it.cstIbsCbsSugerido || '' : '',
    cClassTribSugerido: temCClass ? cClassLimpo : '',
    ...(nextAud ? { itemAuditado: nextAud } : {}),
  };
}

export function aplicarTravaDep6NoXml(xml: XmlParam, ctx: XmlCtx): XmlParam {
  const simplesSemHibrido = ctx.regime === 'simples' && ctx.regApIBSCBSSN !== '1';
  if (!simplesSemHibrido || (ctx.cClassTribForcado || '').trim() !== '') {
    return xml;
  }

  const camposAtualizados = xml.campos.map((bloco) => {
    if (bloco.tag !== 'IBSCBS') return bloco;
    return {
      ...bloco,
      campos: bloco.campos.map((c) => {
        if (c.tag === 'CST' || c.tag === 'cClassTrib') {
          return {
            ...c,
            valor: '',
            fonte: 'a preencher' as const,
            motivo:
              'DEP-6 / Simples Nacional (CRT 1): sem atribuição silenciosa de 000001; selecione opção oficial se aplicável ou habilite apuração por fora.',
          };
        }
        return c;
      }),
    };
  });

  const maquetaAtualizada = xml.maqueta.replace(
    /<IBSCBS>[\s\S]*?<\/IBSCBS>/,
    (blocoXml) =>
      blocoXml
        .replace(/<CST>[^<]*<\/CST>/, '<CST />')
        .replace(
          /<cClassTrib>[^<]*<\/cClassTrib>/,
          '<cClassTrib /><!-- DEP-6: Simples Nacional (CRT 1) sem preenchimento silencioso de 000001 -->'
        )
  );

  return {
    ...xml,
    campos: camposAtualizados,
    maqueta: maquetaAtualizada,
  };
}

export function extrairEmpresaCnaeInfo(empresaAtiva?: Empresa | null): {
  cnaePrincipal?: string;
  cnaesSecundarios?: string[];
  atividade?: string;
} {
  const extCod = (c?: string | { codigo?: string; descricao?: string } | null): string =>
    typeof c === 'string' ? c : c?.codigo || '';
  const extDesc = (c?: string | { codigo?: string; descricao?: string } | null): string =>
    typeof c === 'string' ? c : c?.descricao || '';
  const cnaePrincipal = extCod(empresaAtiva?.cnaePrincipal) || undefined;
  const cnaesSecundarios = Array.isArray(empresaAtiva?.cnaesSecundarios)
    ? empresaAtiva.cnaesSecundarios.map(extCod).filter(Boolean)
    : undefined;
  const atividade = extDesc(empresaAtiva?.cnaePrincipal) || undefined;
  return { cnaePrincipal, cnaesSecundarios, atividade };
}

export function montarItensPrecificacaoCrossTab(params: {
  itensErpAtualizados: ParametrizacaoItemInput[];
  loteAuditados: ItemFiscalAuditado[];
  ufOrigem: string;
  ufDestino: string;
  decisao?: DecisaoSaneamentoProduto | null;
  existentePrec?: PrecificacaoItemInput[];
}): PrecificacaoItemInput[] {
  const {
    itensErpAtualizados,
    loteAuditados,
    ufOrigem,
    ufDestino,
    decisao,
    existentePrec = [],
  } = params;

  if (itensErpAtualizados.length > 0) {
    return itensErpAtualizados.map((it, idx) => {
      const aud = it.itemAuditado || loteAuditados[idx];
      if (aud) {
        return converterAuditadoParaPrecificacao(aud);
      }
      const prevPrec = existentePrec[idx];
      if (prevPrec) {
        return {
          ...prevPrec,
          ncm: it.ncm,
          cest: it.cest || prevPrec.cest,
          cfop: it.cfopSaidaSugerido || prevPrec.cfop,
          cstIcms: it.cstIcmsOrigem || prevPrec.cstIcms,
          csosn: it.csosnOrigem || prevPrec.csosn,
          cstIbsCbs: it.cstIbsCbsSugerido ?? prevPrec.cstIbsCbs,
          cClassTrib: it.cClassTribSugerido ?? prevPrec.cClassTrib,
        };
      }
      return converterItemExtracaoParaPrecificacao(
        {
          index: idx + 1,
          cProd: it.codigoProduto || `PROD-${idx + 1}`,
          xProd: it.descricao,
          ncm: it.ncm,
          ncmOriginal: it.ncm,
          ncmValidoSiscomex: true,
          sensivelParaAuditoria: false,
          cest: it.cest,
          cfop: it.cfopSaidaSugerido || it.cfopOrigem || '5102',
          uCom: 'UN',
          qCom: 1,
          vUnCom: 100,
          vProd: 100,
          tributos: {
            cstIcms: it.cstIcmsOrigem,
            csosn: it.csosnOrigem,
            cstIbsCbs: it.cstIbsCbsSugerido,
            cClassTrib: it.cClassTribSugerido,
          },
        },
        { ufOrigem, ufDestino }
      );
    });
  }

  if (decisao) {
    return [
      converterItemExtracaoParaPrecificacao(
        {
          index: 1,
          cProd: decisao.codigoProduto || 'PROD-001',
          xProd: decisao.descricao,
          ncm: decisao.ncmSaneadoSaida,
          ncmOriginal: decisao.ncmEscrituradoEntrada || decisao.ncmSaneadoSaida,
          ncmValidoSiscomex: true,
          sensivelParaAuditoria: false,
          cest: decisao.cestSelecionado || undefined,
          cfop: decisao.cfopSaidaSelecionado || '5102',
          uCom: 'UN',
          qCom: 1,
          vUnCom: 100,
          vProd: 100,
          tributos: {
            cstIcms:
              decisao.cstCsosnSaidaSelecionado.length === 2
                ? decisao.cstCsosnSaidaSelecionado
                : undefined,
            csosn:
              decisao.cstCsosnSaidaSelecionado.length === 3
                ? decisao.cstCsosnSaidaSelecionado
                : undefined,
            cstIbsCbs: decisao.cstIbsCbsSelecionado || undefined,
            cClassTrib: decisao.cClassTribSelecionado || undefined,
          },
        },
        { ufOrigem, ufDestino }
      ),
    ];
  }

  return [];
}

export function exportarLoteParametrizadoCsv(
  loteItensEfetivos: ParametrizacaoItemInput[],
  resultadoDiagnosticoLote: ParametrizacaoLoteResult | null
) {
  if (!loteItensEfetivos || loteItensEfetivos.length === 0) return;
  const diag = resultadoDiagnosticoLote?.diagnosticos || [];
  const header =
    'Codigo;Descricao;NCM;CEST;CFOP_Origem;CFOP_Entrada;CFOP_Saida;CST_ICMS;CSOSN;cClassTrib;CST_IBS_CBS;Reducao_IBS_CBS_Pct;Beneficio_PR;FCP_Pct;Status;Alertas\r\n';
  const rows = diag
    .map((d: DiagnosticoParametrizacao) => {
      const it = d.item;
      const status = d.conferido ? 'CONFERIDO' : 'BLOQUEANTE';
      const alertas = [...d.bloqueantes, ...d.alertas].join(' | ');
      return `"${it.codigoProduto}";"${(it.descricao || '').replace(/"/g, '""')}";"${it.ncm}";"${it.cest || ''}";"${it.cfopOrigem}";"${it.cfopEntradaSugerido}";"${it.cfopSaidaSugerido}";"${it.cstIcmsOrigem || ''}";"${it.csosnOrigem || ''}";"${it.cClassTribSugerido || ''}";"${it.cstIbsCbsSugerido || ''}";"${it.reducaoIbsCbsPct}%";"${it.beneficioIcmsPr || ''}";"${it.fcpPct || 0}%";"${status}";"${alertas.replace(/"/g, '""')}"`;
    })
    .join('\r\n');
  baixarArquivo('\uFEFF' + header + rows, 'lote_parametrizado_erp.csv', 'text/csv;charset=utf-8');
}

export function exportarLoteParametrizadoJson(
  loteItensEfetivos: ParametrizacaoItemInput[],
  resultadoDiagnosticoLote: ParametrizacaoLoteResult | null
) {
  if (!loteItensEfetivos || loteItensEfetivos.length === 0) return;
  const dados = resultadoDiagnosticoLote || { itensParametrizados: loteItensEfetivos };
  baixarArquivo(JSON.stringify(dados, null, 2), 'lote_parametrizado_erp.json', 'application/json');
}

export function montarPayloadExportacaoDePara(params: {
  ctx: XmlCtx;
  rec: Record8 | null;
  p: XmlParam;
  texto: string;
  empresaRazaoSocial?: string;
  relatorioDeParaErp: RelatorioDeParaConsolidado;
  acertoItemAtivo?: DecisaoSaneamentoProduto;
  acertosEfetivosPorChave: Record<string, DecisaoSaneamentoProduto>;
  loteItensEfetivos: ParametrizacaoItemInput[];
}): ParametrosErpPayload {
  const {
    ctx,
    rec,
    p,
    texto,
    empresaRazaoSocial,
    relatorioDeParaErp,
    acertoItemAtivo,
    acertosEfetivosPorChave,
    loteItensEfetivos,
  } = params;

  const payloadBase = extrairPayloadErp(
    ctx,
    rec,
    p,
    texto,
    empresaRazaoSocial,
    undefined,
    undefined,
    relatorioDeParaErp.rastreabilidadeSnapshot,
    acertoItemAtivo,
    acertosEfetivosPorChave
  );

  if (loteItensEfetivos.length > 0) {
    payloadBase.itens = loteItensEfetivos.map((it, idx) => ({
      cProd: it.codigoProduto || `PROD-${idx + 1}`,
      xProd: it.descricao || 'Produto parametrizado',
      ncm: it.ncm,
      descricaoNcm: it.descricao || '',
      cest: it.cest || '',
      cfop: it.cfopSaidaSugerido || it.cfopOrigem || '5102',
      cstIcms: it.cstIcmsOrigem || '',
      csosn: it.csosnOrigem || '',
      cstIpi: '',
      aliqIpi: '',
      cstPis: '',
      cstCofins: '',
      cstIbsCbs: it.cstIbsCbsSugerido || '',
      cClassTrib: it.cClassTribSugerido || '',
      aliqCbs: '',
      aliqIbsUf: '',
      aliqIbsMun: '',
      isTributa: false,
      cstIs: '',
      aliqIsAdv: '',
      instrucao: it.beneficioIcmsPr || 'Parametrização ERP em lote.',
    }));
  }

  return payloadBase;
}

export function resolverIndiceItemDePara(
  loteItensEfetivos: ParametrizacaoItemInput[],
  itemDp: ItemDeParaFiscal
): number | null {
  const idxPorCodigo = loteItensEfetivos.findIndex(
    (it) => it.codigoProduto === itemDp.codigoProduto
  );
  const matchIdx = itemDp.id.match(/^SAIDA_ERP-(\d+)-/);
  const idxFallback = matchIdx ? Number(matchIdx[1]) - 1 : -1;
  if (idxPorCodigo >= 0) return idxPorCodigo;
  if (idxFallback >= 0 && idxFallback < loteItensEfetivos.length) return idxFallback;
  return null;
}

export function montarRegistroDecisaoSaneamento(params: {
  codigoProduto: string;
  descricao: string;
  ncmOriginal: string;
  sentidoOrigem: 'ENTRADA_TERCEIRO' | 'SAIDA_PROPRIA';
  sugestao?: SugestaoClassificacaoCandidato;
  opcaoIbsCbs?: OpcaoIbsCbsSugerida;
  parametrosGranulares?: ParametrosGranularesConfirmados;
}) {
  const ncmOrig = limparDigitosNcm(params.ncmOriginal);
  const chaveProduto = gerarChaveProdutoSaneamento({
    codigoProduto: params.codigoProduto,
    ncmOriginal: ncmOrig,
    descricao: params.descricao,
  });
  const gran = params.parametrosGranulares;
  const sug = params.sugestao;
  const ncmSaida = gran
    ? limparDigitosNcm(gran.ncmSaida) || ncmOrig
    : sug?.ncm || ncmOrig;
  const cestSel = gran ? gran.cestSelecionado : sug?.cestSugerido || '';
  const cfopSel = gran ? gran.cfopSaidaSelecionado : sug?.cfopSaidaSugerido || '';
  const cstIcmsSel = gran
    ? gran.cstCsosnSaidaSelecionado
    : sug?.cstCsosnSaidaSugerido || '';
  const cBenefSel = gran ? gran.cBenefSelecionado : sug?.cBenefSugerido || 'SEM_CBENEF';
  const cstIpiSel = gran?.cstIpiSelecionado || '';
  const cstPisSel = gran?.cstPisCofinsSelecionado || '';
  const justificativa =
    gran?.justificativaLegal ||
    sug?.evidenciaLegal.join(' | ') ||
    `Classificação determinística NCM ${sug?.ncmFormatado || ncmSaida}`;
  // DEP-6: nunca preencher 000001 silenciosamente sem seleção explícita
  const cClassTribSel = gran
    ? gran.cClassTribSelecionado || ''
    : params.opcaoIbsCbs?.cClassTrib || '';
  const cstIbsCbsSel = gran
    ? cClassTribSel
      ? gran.cstIbsCbsSelecionado || ''
      : ''
    : params.opcaoIbsCbs?.cstIbsCbs || '';
  const origemDec = gran ? ('MANUAL_CONTADOR' as const) : ('SUGESTAO_DETERMINISTICA' as const);

  return {
    ncmOrig,
    chaveProduto,
    ncmSaida,
    cestSel,
    cfopSel,
    cstIcmsSel,
    cBenefSel,
    cstIpiSel,
    cstPisSel,
    justificativa,
    cClassTribSel,
    cstIbsCbsSel,
    origemDec,
  };
}

export function reconstruirLoteAposDecisao(params: {
  loteItens: ParametrizacaoItemInput[];
  loteAuditados: ItemFiscalAuditado[];
  ncmOriginalPorIdx: Record<number, string>;
  acertosEfetivosPorChave: Record<string, DecisaoSaneamentoProduto>;
  idxAlvo: number;
  decisaoGravada: DecisaoSaneamentoProduto;
  ds: Dataset | null;
}): ParametrizacaoItemInput[] {
  const {
    loteItens,
    loteAuditados,
    ncmOriginalPorIdx,
    acertosEfetivosPorChave,
    idxAlvo,
    decisaoGravada,
    ds,
  } = params;

  return loteItens.map((it, idx) => {
    const aud = it.itemAuditado || loteAuditados[idx];
    const base = aud && !it.itemAuditado ? { ...it, itemAuditado: aud } : it;
    if (idx === idxAlvo) {
      return aplicarDecisaoNoParamItem(base, decisaoGravada, ds, null);
    }
    const ncmBaseOutro = limparDigitosNcm(
      aud?.ncmEscrituradoEntrada || ncmOriginalPorIdx[idx] || it.ncm
    );
    const decOutro = buscarDecisaoPersistida(acertosEfetivosPorChave, {
      codigoProduto: it.codigoProduto || `PROD-${idx + 1}`,
      ncmOriginal: ncmBaseOutro,
      descricao: it.descricao,
    });
    return decOutro ? aplicarDecisaoNoParamItem(base, decOutro, ds, null) : base;
  });
}

export function reconstruirLoteAposReversao(params: {
  loteItens: ParametrizacaoItemInput[];
  loteAuditados: ItemFiscalAuditado[];
  ncmOriginalPorIdx: Record<number, string>;
  nextMapa: Record<string, DecisaoSaneamentoProduto>;
  ds: Dataset | null;
}): ParametrizacaoItemInput[] {
  const { loteItens, loteAuditados, ncmOriginalPorIdx, nextMapa, ds } = params;
  return loteItens.map((it, idx) => {
    const aud = it.itemAuditado || loteAuditados[idx];
    const base = aud && !it.itemAuditado ? { ...it, itemAuditado: aud } : it;
    const ncmBase = limparDigitosNcm(
      aud?.ncmEscrituradoEntrada || ncmOriginalPorIdx[idx] || it.ncm
    );
    const decRestante = buscarDecisaoPersistida(nextMapa, {
      codigoProduto: it.codigoProduto || `PROD-${idx + 1}`,
      ncmOriginal: ncmBase,
      descricao: it.descricao,
    });
    return decRestante ? aplicarDecisaoNoParamItem(base, decRestante, ds, null) : base;
  });
}

export { resolverRastreabilidadeSnapshot, DEFAULT_NORMAS_VIGENTES_SANEAMENTO };
