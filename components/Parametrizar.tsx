'use client';

/**
 * PARAMETRIZAÇÃO DE ERP — a tela onde se informa o cadastro da empresa e o cenário da
 * operação; o app devolve os códigos (NCM, CEST/CEF, CFOP, CST/CSOSN, IPI, cClassTrib,
 * CST-IBS/CBS, IS) e a maqueta de XML do item, com as conferências de schema.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Dataset, ErpTabela, Reforma, Record8, loadDataset, loadErpTabela, loadReforma, normalizeNcm } from '@/lib/data';
import { classify } from '@/lib/engine';
import { XmlCtx, cUF, montarXml, MODELOS, XmlParam } from '@/lib/xml';
import { Finalidade, Operacao, Regime, parametrizarLoteNfe } from '@/lib/parametrizacao';
import {
  converterItemExtracaoParaPrecificacao,
  type ParametrizacaoItemInput,
  type PrecificacaoItemInput,
} from '@/lib/extrator-nfe-types';
import { buscarClassificacoes } from '@/lib/reforma';
import {
  ParametrosErpPayload,
  ParametrosErpItem,
  gerarRelatorioErpResumidoTxt,
  gerarRelatorioErpResumidoHtml,
  gerarRelatorioErpDetalhadoTxt,
  gerarRelatorioErpDetalhadoHtml,
} from '@/lib/relatorio-erp';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import { useEmpresaAtiva } from '@/lib/hooks/useEmpresaAtiva';
import { useCatalogoSaneamento } from '@/lib/hooks/useCatalogoSaneamento';
import { ProgressiveSection, LegalCitationBlock, type NormativeCitation } from '@/components/ui';
import {
  converterAuditadoParaPrecificacao,
  resolverContextoEmpresaNaData,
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
import {
  normalizarEstadoInicialOperacaoUf,
  reconciliarOperacaoEUfs,
  type TipoOperacaoFiscal,
} from '@/lib/fiscal/operacao-uf';
import {
  fromParametrizacaoErp,
  gerarSugestoesClassificacaoDeterministica,
  type ItemDeParaFiscal,
  type OpcaoIbsCbsSugerida,
  type RelatorioDeParaConsolidado,
  type SugestaoClassificacaoCandidato,
} from '@/lib/fiscal/de-para';
import {
  buscarDecisaoPersistida,
  reconciliarRelatorioComAcertos,
} from '@/lib/fiscal/de-para/adaptadores';
import {
  gerarChaveProdutoSaneamento,
  type DecisaoSaneamentoProduto,
} from '@/lib/types/persistencia-fiscal';
import PainelDeParaFiscal, {
  type ErroExportacaoDePara,
  type FormatoExportacaoDePara,
  type ParametrosGranularesConfirmados,
} from './relatorios/PainelDeParaFiscal';
import {
  PORTELA_DECISAO_V4_PARAMETRIZAR_KEY,
  type ContextoDecisaoV4Parametrizacao,
} from './auditoria/PainelEnquadramentoV4Card';

const CBENEF_SENTINELAS = new Set(['', '—', 'SEM_CBENEF', 'SEMCBENEF', 'A_CONFIRMAR']);
const CCLASSTRIB_PENDENTES = new Set(['', 'A_CONFIRMAR', 'A CONFIRMAR', 'ANEXO_IX_PENDENTE']);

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

function baixarArquivo(conteudo: string, nomeArquivo: string, mime: string) {
  if (typeof window === 'undefined' || !window.URL?.createObjectURL) return;
  const blob = new Blob([conteudo], { type: mime });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  a.click();
  setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

function abrirEmNovaAba(conteudoHtml: string) {
  if (typeof window === 'undefined') return;
  const win = window.open('', '_blank');
  if (win) {
    win.document.write(conteudoHtml);
    win.document.close();
  }
}

function extrairPayloadErp(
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

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB',
  'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

const SELO_CLASSE: Record<string, string> = { oficial: 'oficial', duvidoso: 'duvidoso', inferido: 'inferido', derivada: 'derivada' };

const FONTES: Record<string, string> = { 'tabela oficial': 'selo-oficial', 'regra do app': 'selo-derivada', 'a preencher': 'selo-inferido' };

export interface ParametrizarProps {
  itensImportados?: ParametrizacaoItemInput[];
  itensAuditados?: ItemFiscalAuditado[];
  decisaoV4Inicial?: ContextoDecisaoV4Parametrizacao | null;
}

const STATUS_V4_VALIDOS = new Set([
  'AUTO',
  'CONDICIONADA',
  'REVISAO',
  'PROVISORIA_REGULAR',
]);

function sanitizarContextoDecisaoV4(raw: unknown): ContextoDecisaoV4Parametrizacao | null {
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

const ESTADO_OPERACAO_INICIAL = normalizarEstadoInicialOperacaoUf({
  ufEmitente: 'PR',
  operacao: 'interna',
  ufDestinatario: 'PR',
});

const ROTULO_REGIME_RESUMO: Record<Regime, string> = {
  simples: 'Simples Nacional (CRT 1)',
  presumido: 'Lucro Presumido (CRT 3)',
  real: 'Lucro Real (CRT 3)',
};

const ROTULO_OPERACAO_RESUMO: Record<Operacao, string> = {
  interna: 'Interna',
  interestadual: 'Interestadual',
  importacao: 'Importação',
  exportacao: 'Exportação',
};

const ROTULO_FINALIDADE_RESUMO: Record<Finalidade, string> = {
  comercializacao: 'Revenda',
  industrializacao: 'Industrialização',
  consumo: 'Uso e Consumo',
  ativo: 'Ativo Imobilizado',
};

function formatarDataParamBr(iso?: string | null): string {
  const m = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : 'hoje';
}

function limparDigitosNcm(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function formatarNcmComPontos(val?: string | null): string {
  const d = limparDigitosNcm(val);
  if (d.length !== 8) return val || '';
  return `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6, 8)}`;
}

function aplicarDecisaoNoParamItem(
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

function aplicarTravaDep6NoXml(xml: XmlParam, ctx: XmlCtx): XmlParam {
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

export default function Parametrizar({
  itensImportados,
  itensAuditados,
  decisaoV4Inicial,
}: ParametrizarProps = {}) {
  const rawCenarioId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const cenarioPanelId = `${rawCenarioId}-cenario-operacao`;
  const [decisaoV4, setDecisaoV4] = useState<ContextoDecisaoV4Parametrizacao | null>(
    () => sanitizarContextoDecisaoV4(decisaoV4Inicial ?? null)
  );
  const [marcadoDefinitivoErpV4, setMarcadoDefinitivoErpV4] = useState<boolean>(false);
  const { nivel, isSenior } = useNivelOperacional();
  const { empresaAtiva, perfilAtivo } = useEmpresaAtiva();
  const {
    acertosPorChave,
    salvandoChave,
    salvarAcerto,
    reverterAcerto,
  } = useCatalogoSaneamento(empresaAtiva?.id);

  const [ds, setDs] = useState<Dataset | null>(null);
  const [reforma, setReforma] = useState<Reforma | null>(null);
  const [erp, setErp] = useState<ErpTabela | null>(null);
  const [cenarioAberto, setCenarioAberto] = useState<boolean>(false);
  const ultimaUfDestInterRef = useRef<string>('SP');
  const [ctx, setCtx] = useState<XmlCtx>({
    cnpj: '',
    ie: '',
    municipioIbge: '4120308',
    ufEmi: ESTADO_OPERACAO_INICIAL.ufEmitente,
    regime: 'presumido',
    modelo: '55',
    operacao: ESTADO_OPERACAO_INICIAL.operacao,
    finalidade: 'comercializacao',
    ufDest: ESTADO_OPERACAO_INICIAL.ufDestinatario,
    cnpjDest: '',
    ieDest: '',
    tpAmb: '1',
    finNFe: '1',
    indFinal: 1,
    indPres: '2',
    modFrete: '9',
    st: false,
    beneficiado: false,
    industrial: false,
    nbs: '',
    cClassTribForcado: '',
    cClassTribRegForcado: '',
    regApIBSCBSSN: '',
    cClassReferenciada: '',
    tpNFCredito: '',
    tpNFDebito: '',
    anoReforma: 2026,
  });
  const [texto, setTexto] = useState('Cadeira de escritório giratória estofada em polipropileno');
  const [ncmManual, setNcmManual] = useState('');
  const [ncmOriginalManual, setNcmOriginalManual] = useState('');
  const [opcoesIbsCbsItem, setOpcoesIbsCbsItem] = useState<Record<string, string>>({});
  const [acertosSessaoLocal, setAcertosSessaoLocal] = useState<Record<string, DecisaoSaneamentoProduto>>({});
  const [aba, setAba] = useState<'xml' | 'tabela'>('xml');
  const [copiado, setCopiado] = useState('');
  const [buscaTabela, setBuscaTabela] = useState('');
  const [soOficial, setSoOficial] = useState(false);
  const [modalRelatorio, setModalRelatorio] = useState<{ aberto: boolean; modo: 'resumido' | 'detalhado' }>({ aberto: false, modo: 'resumido' });
  const [formatoModal, setFormatoModal] = useState<'html' | 'txt'>('html');
  const [relatorioCopiado, setRelatorioCopiado] = useState('');
  const [exportandoRelatorio, setExportandoRelatorio] = useState(false);
  const [erroRelatorioErp, setErroRelatorioErp] = useState<string | null>(null);
  const [relatorioBloqueadoHardcoded, setRelatorioBloqueadoHardcoded] = useState<{
    mensagem: string;
    format: 'html' | 'txt';
    acao: 'baixar' | 'abrir';
  } | null>(null);
  const [loteItens, setLoteItens] = useState<ParametrizacaoItemInput[]>(itensImportados || []);
  const [loteAuditados, setLoteAuditados] = useState<ItemFiscalAuditado[]>(itensAuditados || []);
  const [ncmOriginalPorIdx, setNcmOriginalPorIdx] = useState<Record<number, string>>({});
  const [itemLoteAtivo, setItemLoteAtivo] = useState<number | null>(null);
  const [exportandoDeParaFormato, setExportandoDeParaFormato] = useState<FormatoExportacaoDePara | null>(null);
  const [erroExportacaoDePara, setErroExportacaoDePara] = useState<ErroExportacaoDePara | null>(null);
  const [feedbackAplicacaoDePara, setFeedbackAplicacaoDePara] = useState<string | null>(null);

  const acertosEfetivosPorChave = useMemo(
    () => (empresaAtiva?.id ? acertosPorChave : acertosSessaoLocal),
    [empresaAtiva?.id, acertosPorChave, acertosSessaoLocal]
  );

  useEffect(() => {
    loadDataset().then(async (d) => { setDs(d); await d.pronto; }).catch(() => setDs(null));
    loadReforma().then(setReforma).catch(() => setReforma(null));
    loadErpTabela().then(setErp).catch(() => setErp(null));
  }, []);

  useEffect(() => {
    if (itensImportados && itensImportados.length > 0) {
      setLoteItens(itensImportados);
      const orig: Record<number, string> = {};
      itensImportados.forEach((it, idx) => {
        orig[idx] = limparDigitosNcm(it.itemAuditado?.ncmEscrituradoEntrada || it.ncm);
      });
      setNcmOriginalPorIdx(orig);
    }
  }, [itensImportados]);

  useEffect(() => {
    if (itensAuditados && itensAuditados.length > 0) {
      setLoteAuditados(itensAuditados);
    } else {
      try {
        const salvoAud = sessionStorage.getItem('ncm-itens-auditados');
        if (salvoAud) {
          const parsedAud = JSON.parse(salvoAud);
          if (Array.isArray(parsedAud) && parsedAud.length > 0) {
            setLoteAuditados(parsedAud);
          }
        }
      } catch { /* sem storage */ }
    }
  }, [itensAuditados]);

  useEffect(() => {
    const auditRef =
      loteAuditados[itemLoteAtivo ?? 0] ||
      loteItens[itemLoteAtivo ?? 0]?.itemAuditado;
    const ctxEmpresa = resolverContextoEmpresaNaData({
      empresaAtiva,
      perfilFallback: perfilAtivo,
      dataEmissao: auditRef?.dhEmi,
      regimeFallback: auditRef?.contextoEmpresa?.regimeMotor,
      ufFallback: auditRef?.contextoEmpresa?.uf,
      tipoEstabelecimentoFallback: auditRef?.contextoEmpresa?.tipoEstabelecimento,
      cnaeFallback: auditRef?.contextoEmpresa?.cnaePrincipal,
    });
    if (empresaAtiva) {
      const regimeXml: Regime =
        ctxEmpresa.regimeMotor === 'real'
          ? 'real'
          : ctxEmpresa.regimeMotor === 'presumido'
          ? 'presumido'
          : 'simples';
      setCtx((c) => {
        const novaUf = ctxEmpresa.uf || c.ufEmi;
        const recUf = reconciliarOperacaoEUfs(
          {
            operacao: c.operacao as TipoOperacaoFiscal,
            ufOrigem: c.ufEmi,
            ufDestino: c.ufDest,
            ultimaUfDestInterestadual: ultimaUfDestInterRef.current,
          },
          { tipo: 'syncEmpresa', ufEmpresa: novaUf }
        );
        if (recUf.ultimaUfDestInterestadual) {
          ultimaUfDestInterRef.current = recUf.ultimaUfDestInterestadual;
        }
        return {
          ...c,
          cnpj: empresaAtiva.cnpj || c.cnpj,
          ie: empresaAtiva.inscricaoEstadual || c.ie,
          municipioIbge: empresaAtiva.municipioIbge || c.municipioIbge,
          ufEmi: recUf.ufOrigem,
          ufDest: recUf.ufDestino,
          operacao: recUf.operacao,
          regime: regimeXml,
          industrial: ctxEmpresa.tipoEstabelecimento === 'industria',
          regApIBSCBSSN:
            ctxEmpresa.regimeTributario === 'SN_HIBRIDO' ? '1' : '',
        };
      });
    } else if (auditRef?.contextoEmpresa) {
      const regimeXml: Regime =
        ctxEmpresa.regimeMotor === 'real'
          ? 'real'
          : ctxEmpresa.regimeMotor === 'presumido'
          ? 'presumido'
          : 'simples';
      setCtx((c) => ({
        ...c,
        regime: regimeXml,
        industrial: ctxEmpresa.tipoEstabelecimento === 'industria',
      }));
    }
  }, [empresaAtiva, perfilAtivo, loteAuditados, loteItens, itemLoteAtivo]);

  useEffect(() => {
    const aplicarParametrizacao = (dados: any) => {
      if (!dados) return;
      if (dados.ncm) {
        setNcmManual(dados.ncm);
        setNcmOriginalManual(limparDigitosNcm(dados.ncm));
      }
      if (dados.descricao) setTexto(dados.descricao);
      if (dados.itensErp && Array.isArray(dados.itensErp)) {
        setLoteItens(dados.itensErp);
        setItemLoteAtivo(null);
        const orig: Record<number, string> = {};
        dados.itensErp.forEach((it: ParametrizacaoItemInput, idx: number) => {
          orig[idx] = limparDigitosNcm(it.itemAuditado?.ncmEscrituradoEntrada || it.ncm);
        });
        setNcmOriginalPorIdx(orig);
      }
      if (dados.itensAuditados && Array.isArray(dados.itensAuditados)) {
        setLoteAuditados(dados.itensAuditados);
      }
      if (dados.decisaoV4) {
        const decSan = sanitizarContextoDecisaoV4(dados.decisaoV4);
        if (decSan) {
          setDecisaoV4(decSan);
          if (decSan.status !== 'AUTO' || decSan.predicadosPendentes.length > 0) {
            setMarcadoDefinitivoErpV4(false);
          }
        }
      }
      setCtx((c) => {
        const ufOrigBruta = dados.ufOrigem || c.ufEmi;
        const ufDestBruta = dados.ufDestino || c.ufDest;
        const opBruta = (dados.operacao || c.operacao) as TipoOperacaoFiscal;
        const norm = normalizarEstadoInicialOperacaoUf(
          {
            operacao: opBruta,
            ufOrigem: ufOrigBruta,
            ufDestino: ufDestBruta,
            ultimaUfDestInterestadual: ultimaUfDestInterRef.current,
          },
          {
            priorizar:
              dados.ufDestino && dados.ufOrigem && dados.ufDestino !== dados.ufOrigem
                ? 'ufs'
                : 'operacao',
          }
        );
        if (norm.ultimaUfDestInterestadual) {
          ultimaUfDestInterRef.current = norm.ultimaUfDestInterestadual;
        }
        return {
          ...c,
          operacao: norm.operacao,
          regime: dados.regime || c.regime,
          finalidade: dados.finalidade || c.finalidade,
          ufEmi: norm.ufOrigem,
          ufDest: norm.ufDestino,
          cClassTribForcado: dados.cClassTrib || c.cClassTribForcado,
        };
      });
    };

    try {
      const salvo = sessionStorage.getItem('ncm-para-parametrizar');
      if (salvo) {
        aplicarParametrizacao(JSON.parse(salvo));
        sessionStorage.removeItem('ncm-para-parametrizar');
      }
      const salvoV4 = sessionStorage.getItem(PORTELA_DECISAO_V4_PARAMETRIZAR_KEY);
      if (salvoV4) {
        const decSan = sanitizarContextoDecisaoV4(JSON.parse(salvoV4));
        if (decSan) {
          setDecisaoV4(decSan);
          if (decSan.status !== 'AUTO' || decSan.predicadosPendentes.length > 0) {
            setMarcadoDefinitivoErpV4(false);
          }
        }
      }
      const salvoLote =
        !itensImportados || itensImportados.length === 0
          ? sessionStorage.getItem('ncm-parametrizar-itens')
          : null;
      if (salvoLote) {
        const parsed = JSON.parse(salvoLote);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setLoteItens(parsed);
          const orig: Record<number, string> = {};
          parsed.forEach((it: ParametrizacaoItemInput, idx: number) => {
            orig[idx] = limparDigitosNcm(it.itemAuditado?.ncmEscrituradoEntrada || it.ncm);
          });
          setNcmOriginalPorIdx(orig);
        }
      }
    } catch { /* sem storage */ }

    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail) {
        aplicarParametrizacao(detail);
      }
    };
    window.addEventListener('navegar-aba', handler);
    return () => window.removeEventListener('navegar-aba', handler);
  }, []);

  useEffect(() => {
    if (decisaoV4Inicial !== undefined) {
      const decSan = sanitizarContextoDecisaoV4(decisaoV4Inicial);
      setDecisaoV4(decSan);
      if (!decSan || decSan.status !== 'AUTO' || decSan.predicadosPendentes.length > 0) {
        setMarcadoDefinitivoErpV4(false);
      }
    }
  }, [decisaoV4Inicial]);

  const bloqueadoDefinitivoV4 = useMemo(
    () =>
      Boolean(
        decisaoV4 &&
          (decisaoV4.status !== 'AUTO' || decisaoV4.predicadosPendentes.length > 0)
      ),
    [decisaoV4]
  );

  // Hidratação automática dos itens do lote com decisões persistidas no Catálogo (mantendo ncmEscrituradoEntrada imutável)
  const loteItensEfetivos = useMemo<ParametrizacaoItemInput[]>(() => {
    if (!loteItens.length) return loteItens;
    if (!acertosEfetivosPorChave || Object.keys(acertosEfetivosPorChave).length === 0) {
      return loteItens;
    }
    return loteItens.map((it, idx) => {
      const aud = it.itemAuditado || loteAuditados[idx];
      const ncmBase = limparDigitosNcm(
        aud?.ncmEscrituradoEntrada || ncmOriginalPorIdx[idx] || it.ncm
      );
      const dec = buscarDecisaoPersistida(acertosEfetivosPorChave, {
        codigoProduto: it.codigoProduto || `PROD-${idx + 1}`,
        ncmOriginal: ncmBase,
        descricao: it.descricao,
      });
      if (!dec) return it;
      return aplicarDecisaoNoParamItem(
        aud && !it.itemAuditado ? { ...it, itemAuditado: aud } : it,
        dec,
        ds,
        null
      );
    });
  }, [loteItens, loteAuditados, ncmOriginalPorIdx, acertosEfetivosPorChave, ds]);

  const empresaCnaeInfo = useMemo(() => {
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
  }, [empresaAtiva]);

  const idxItemAtivo = itemLoteAtivo !== null ? itemLoteAtivo : loteItensEfetivos.length > 0 ? 0 : null;
  const itemLoteSelecionado = idxItemAtivo !== null ? loteItensEfetivos[idxItemAtivo] : undefined;
  const audItemSelecionado =
    idxItemAtivo !== null
      ? itemLoteSelecionado?.itemAuditado || loteAuditados[idxItemAtivo]
      : undefined;

  const codigoProdutoAtivo = itemLoteSelecionado?.codigoProduto || '';
  const ncmEscrituradoItemAtivo = limparDigitosNcm(audItemSelecionado?.ncmEscrituradoEntrada);
  const ncmBaseChaveAtiva =
    ncmEscrituradoItemAtivo ||
    (idxItemAtivo !== null ? ncmOriginalPorIdx[idxItemAtivo] : '') ||
    limparDigitosNcm(ncmOriginalManual) ||
    limparDigitosNcm(ncmManual);

  const acertoItemAtivo = useMemo(() => {
    const porBase = buscarDecisaoPersistida(acertosEfetivosPorChave, {
      codigoProduto: codigoProdutoAtivo,
      ncmOriginal: ncmBaseChaveAtiva,
      descricao: texto,
    });
    if (porBase) return porBase;
    const ncmAtualDig = limparDigitosNcm(ncmManual);
    if (ncmAtualDig && ncmAtualDig !== ncmBaseChaveAtiva) {
      return buscarDecisaoPersistida(acertosEfetivosPorChave, {
        codigoProduto: codigoProdutoAtivo,
        ncmOriginal: ncmAtualDig,
        descricao: texto,
      });
    }
    return undefined;
  }, [acertosEfetivosPorChave, codigoProdutoAtivo, ncmBaseChaveAtiva, ncmManual, texto]);

  // Todos os hooks abaixo têm de rodar em qualquer render — um `return` antecipado antes
  // deles mudaria a ordem dos hooks e o React estoura ("rendered more hooks than before").
  const cls = useMemo(() => (ds && texto.trim() ? classify(texto, ds, { top: 6 }) : null), [texto, ds]);
  const rec = useMemo(() => {
    if (!ds) return null;
    const manual = normalizeNcm(ncmManual).replace(/\D/g, '');
    if (manual.length === 8) return ds.byD8.get(manual) || null;
    if (acertoItemAtivo?.ncmSaneadoSaida) {
      return ds.byD8.get(limparDigitosNcm(acertoItemAtivo.ncmSaneadoSaida)) || null;
    }
    return cls?.candidates[0]?.rec || null;
  }, [ncmManual, acertoItemAtivo, cls, ds]);
  const p = useMemo(
    () => (ds ? aplicarTravaDep6NoXml(montarXml(ctx, ds, reforma, rec), ctx) : null),
    [ctx, ds, reforma, rec]
  );

  const sugestoesItemAtivo = useMemo(() => {
    if (!ds || !texto.trim()) return null;
    const ncmAvaliacao =
      limparDigitosNcm(ncmManual) ||
      ncmBaseChaveAtiva ||
      rec?.d8 ||
      '';
    const ufDestEfetiva = ctx.operacao === 'interna' ? ctx.ufEmi : ctx.ufDest;
    return gerarSugestoesClassificacaoDeterministica(
      {
        descricao: texto,
        ncmAtual: ncmAvaliacao,
        cnaePrincipal: empresaCnaeInfo.cnaePrincipal,
        cnaesSecundarios: empresaCnaeInfo.cnaesSecundarios,
        atividade: empresaCnaeInfo.atividade,
        regimeTributario: ctx.regime,
        modalidadeSimples:
          ctx.regime === 'simples' && ctx.regApIBSCBSSN === '1' ? 'hibrido' : undefined,
        ufOrigem: ctx.ufEmi,
        ufDestino: ufDestEfetiva,
        finalidade:
          ctx.finalidade === 'consumo'
            ? 'uso_consumo'
            : ctx.finalidade === 'ativo'
            ? 'ativo_imobilizado'
            : ctx.finalidade,
        anoCalendario: ctx.anoReforma || 2026,
        dataFatoGerador: `${ctx.anoReforma || 2026}-06-01`,
        reforma,
      },
      ds
    );
  }, [ds, texto, ncmManual, ncmBaseChaveAtiva, rec, empresaCnaeInfo, ctx, reforma]);

  const linhasTabela = useMemo(() => {
    if (!erp) return [];
    const t = buscaTabela.trim().toLowerCase();
    return erp.itens.filter((i) => {
      if (soOficial && i.selo !== 'oficial') return false;
      if (!t) return true;
      return i.tag.toLowerCase().includes(t) || i.desc.toLowerCase().includes(t) || i.ex.toLowerCase().includes(t);
    });
  }, [erp, buscaTabela, soOficial]);

  const resultadoDiagnosticoLote = useMemo(() => {
    if (!loteItensEfetivos || loteItensEfetivos.length === 0) return null;
    return parametrizarLoteNfe(loteItensEfetivos, {
      ufOrigem: ctx.ufEmi,
      ufDestino: ctx.ufDest,
    });
  }, [loteItensEfetivos, ctx.ufEmi, ctx.ufDest]);

  useEffect(() => {
    if (!modalRelatorio.aberto || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalRelatorio({ aberto: false, modo: 'resumido' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalRelatorio.aberto]);

  const citacoesNormativas = useMemo<NormativeCitation[]>(() => [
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
  ], []);

  const relatorioDeParaErp = useMemo<RelatorioDeParaConsolidado | null>(() => {
    if (!ds || !p) return null;
    const usaLoteOriginal = loteItens && loteItens.length > 0;
    const itensFonte: (ParametrizacaoItemInput | ParametrosErpItem)[] = usaLoteOriginal
      ? loteItens.map((it, idx) => {
          const aud = it.itemAuditado || loteAuditados[idx];
          const ncmOrig = limparDigitosNcm(
            aud?.ncmEscrituradoEntrada || ncmOriginalPorIdx[idx] || it.ncm
          );
          return {
            ...it,
            ncm: ncmOrig || it.ncm,
            ...(aud && !it.itemAuditado ? { itemAuditado: aud } : {}),
          };
        })
      : extrairPayloadErp(
          ctx,
          ncmBaseChaveAtiva && ncmBaseChaveAtiva.length === 8
            ? ds.byD8.get(ncmBaseChaveAtiva) || rec
            : rec,
          p,
          texto,
          empresaAtiva?.razaoSocial
        ).itens;
    if (!itensFonte || itensFonte.length === 0) return null;

    const ufDestinoEfetiva = ctx.operacao === 'interna' ? ctx.ufEmi : ctx.ufDest;
    const anoRef = ctx.anoReforma || 2026;
    const trace = resolverRastreabilidadeSnapshot({
      mode: 'deterministico-local',
      snapshotSha256: ds?.meta?.versao || erp?.sha256 || 'N/A',
      normasVigentes: [
        ...DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
        ...(ds?.meta?.ncm_ato &&
        !DEFAULT_NORMAS_VIGENTES_SANEAMENTO.some((n) => n.includes(ds.meta.ncm_ato))
          ? [ds.meta.ncm_ato]
          : []),
      ],
    });

    const baseRel = fromParametrizacaoErp(itensFonte, {
      empresaRazaoSocial: empresaAtiva?.razaoSocial,
      empresaCnpj: empresaAtiva?.cnpj || ctx.cnpj,
      regimeTributario: ctx.regime,
      ufOrigem: ctx.ufEmi,
      ufDestino: ufDestinoEfetiva,
      anoCalendario: anoRef,
      dataFatoGerador: `${anoRef}-06-01`,
      reforma,
      ds,
      decisoesPersistidas: acertosEfetivosPorChave,
      cnaePrincipal: empresaCnaeInfo.cnaePrincipal,
      cnaesSecundarios: empresaCnaeInfo.cnaesSecundarios,
      atividade: empresaCnaeInfo.atividade,
      modalidadeSimples:
        ctx.regime === 'simples' && ctx.regApIBSCBSSN === '1' ? 'hibrido' : undefined,
      rastreabilidadeSnapshot: trace,
    });

    // Enriquecer itens do relatório De-Para ERP com ncmEscrituradoEntrada e sugestões determinísticas
    // mantendo a chave de produto idêntica para reconciliação e reversão em PainelDeParaFiscal.
    const itensEnriquecidos: ItemDeParaFiscal[] = baseRel.itens.map((dpItem, idx) => {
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

    return reconciliarRelatorioComAcertos(
      {
        ...baseRel,
        itens: itensEnriquecidos,
      },
      acertosEfetivosPorChave
    );
  }, [
    ds,
    p,
    erp,
    reforma,
    loteItens,
    loteAuditados,
    ncmOriginalPorIdx,
    ncmBaseChaveAtiva,
    ctx,
    rec,
    texto,
    empresaAtiva,
    empresaCnaeInfo,
    acertosEfetivosPorChave,
  ]);

  const atualizarCampoOperacaoOuUf = useCallback(
    (alteracao: { tipo: 'operacao'; operacao: Operacao } | { tipo: 'ufEmi'; uf: string } | { tipo: 'ufDest'; uf: string }) => {
      setCtx((c) => {
        const recUf = reconciliarOperacaoEUfs(
          {
            operacao: c.operacao as TipoOperacaoFiscal,
            ufOrigem: c.ufEmi,
            ufDestino: c.ufDest,
            ultimaUfDestInterestadual: ultimaUfDestInterRef.current,
          },
          alteracao.tipo === 'operacao'
            ? { tipo: 'operacao', operacao: alteracao.operacao as TipoOperacaoFiscal }
            : alteracao.tipo === 'ufEmi'
            ? { tipo: 'ufOrigem', ufOrigem: alteracao.uf }
            : { tipo: 'ufDestino', ufDestino: alteracao.uf }
        );
        if (recUf.ultimaUfDestInterestadual) {
          ultimaUfDestInterRef.current = recUf.ultimaUfDestInterestadual;
        }
        return {
          ...c,
          operacao: recUf.operacao as Operacao,
          ufEmi: recUf.ufOrigem,
          ufDest: recUf.ufDestino,
        };
      });
    },
    []
  );

  const propagarCrossTabParaPrecificacao = useCallback(
    (
      itensErpAtualizados: ParametrizacaoItemInput[],
      decisao?: DecisaoSaneamentoProduto | null
    ) => {
      if (typeof window === 'undefined') return;
      try {
        let precificacaoItens: PrecificacaoItemInput[] = [];
        if (itensErpAtualizados.length > 0) {
          sessionStorage.setItem('ncm-parametrizar-itens', JSON.stringify(itensErpAtualizados));
          const auds = itensErpAtualizados
            .map((it, idx) => it.itemAuditado || loteAuditados[idx])
            .filter((x): x is ItemFiscalAuditado => Boolean(x));
          if (auds.length > 0) {
            sessionStorage.setItem('ncm-itens-auditados', JSON.stringify(auds));
          }
          const existentePrec: PrecificacaoItemInput[] = (() => {
            try {
              const raw = sessionStorage.getItem('ncm-precificar-itens');
              return raw ? (JSON.parse(raw) as PrecificacaoItemInput[]) : [];
            } catch {
              return [];
            }
          })();

          precificacaoItens = itensErpAtualizados.map((it, idx) => {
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
              {
                ufOrigem: ctx.ufEmi,
                ufDestino: ctx.operacao === 'interna' ? ctx.ufEmi : ctx.ufDest,
              }
            );
          });
        } else if (decisao) {
          precificacaoItens = [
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
              {
                ufOrigem: ctx.ufEmi,
                ufDestino: ctx.operacao === 'interna' ? ctx.ufEmi : ctx.ufDest,
              }
            ),
          ];
        }
        if (precificacaoItens.length > 0) {
          sessionStorage.setItem('ncm-precificar-itens', JSON.stringify(precificacaoItens));
          window.dispatchEvent(
            new CustomEvent('parametrizacao-saneamento-atualizado', {
              detail: {
                decisao: decisao || null,
                precificacaoItens,
                itensErp: itensErpAtualizados,
              },
            })
          );
        }
      } catch {
        /* fallback quando storage indisponível */
      }
    },
    [ctx.ufEmi, ctx.ufDest, ctx.operacao, loteAuditados]
  );

  if (!ds || !p) return <div className="card"><span className="spin" /> carregando dataset…</div>;
  const set = <K extends keyof XmlCtx>(k: K, val: XmlCtx[K]) => setCtx((c) => ({ ...c, [k]: val }));

  const exportarLoteCsv = () => {
    if (!loteItensEfetivos || loteItensEfetivos.length === 0) return;
    const diag = resultadoDiagnosticoLote?.diagnosticos || [];
    const header = 'Codigo;Descricao;NCM;CEST;CFOP_Origem;CFOP_Entrada;CFOP_Saida;CST_ICMS;CSOSN;cClassTrib;CST_IBS_CBS;Reducao_IBS_CBS_Pct;Beneficio_PR;FCP_Pct;Status;Alertas\r\n';
    const rows = diag.map((d) => {
      const it = d.item;
      const status = d.conferido ? 'CONFERIDO' : 'BLOQUEANTE';
      const alertas = [...d.bloqueantes, ...d.alertas].join(' | ');
      return `"${it.codigoProduto}";"${(it.descricao || '').replace(/"/g, '""')}";"${it.ncm}";"${it.cest || ''}";"${it.cfopOrigem}";"${it.cfopEntradaSugerido}";"${it.cfopSaidaSugerido}";"${it.cstIcmsOrigem || ''}";"${it.csosnOrigem || ''}";"${it.cClassTribSugerido || ''}";"${it.cstIbsCbsSugerido || ''}";"${it.reducaoIbsCbsPct}%";"${it.beneficioIcmsPr || ''}";"${it.fcpPct || 0}%";"${status}";"${alertas.replace(/"/g, '""')}"`;
    }).join('\r\n');
    baixarArquivo('\uFEFF' + header + rows, 'lote_parametrizado_erp.csv', 'text/csv;charset=utf-8');
  };

  const exportarLoteJson = () => {
    if (!loteItensEfetivos || loteItensEfetivos.length === 0) return;
    const dados = resultadoDiagnosticoLote || { itensParametrizados: loteItensEfetivos };
    baixarArquivo(JSON.stringify(dados, null, 2), 'lote_parametrizado_erp.json', 'application/json');
  };

  const carregarItemDoLote = (item: ParametrizacaoItemInput, idx: number) => {
    const orig = limparDigitosNcm(item.itemAuditado?.ncmEscrituradoEntrada || ncmOriginalPorIdx[idx] || item.ncm);
    setTexto(item.descricao);
    setNcmManual(item.ncm);
    setNcmOriginalManual(orig || '');
    setItemLoteAtivo(idx);
    const aud = item.itemAuditado || loteAuditados[idx];
    setCtx((c) => ({
      ...c,
      cClassTribForcado: item.cClassTribSugerido || '',
      st:
        Boolean(aud?.tributacaoEstadual?.sujeitoStPr) ||
        Boolean(item.cfopEntradaSugerido && ['1403', '2403'].includes(item.cfopEntradaSugerido)),
      industrial: aud?.contextoEmpresa?.tipoEstabelecimento === 'industria',
    }));
  };

  const limparLote = () => {
    setLoteItens([]);
    setLoteAuditados([]);
    setNcmOriginalPorIdx({});
    setItemLoteAtivo(null);
    setErroExportacaoDePara(null);
    setFeedbackAplicacaoDePara(null);
    try {
      sessionStorage.removeItem('ncm-parametrizar-itens');
    } catch { /* sem storage */ }
  };

  const handleExportarDeParaErp = async (
    formato: FormatoExportacaoDePara,
    permitirSimulacaoHardcoded = false
  ) => {
    if (!relatorioDeParaErp) return;
    setExportandoDeParaFormato(formato);
    setErroExportacaoDePara(null);

    const nomePadraoPorFormato: Record<FormatoExportacaoDePara, string> = {
      'de-para-html': 'relatorio_de_para_erp.html',
      'de-para-txt': 'relatorio_de_para_erp.txt',
      'de-para-csv': 'relatorio_de_para_erp.csv',
      'carga-erp-csv': 'carga_erp_saida.csv',
    };

    try {
      const payloadBase = extrairPayloadErp(
        ctx,
        rec,
        p,
        texto,
        empresaAtiva?.razaoSocial,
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

      const res = await fetch(
        `/api/parametrizacao-relatorio?format=${encodeURIComponent(formato)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            payload: payloadBase,
            mode: 'detalhado',
            format: formato,
            trilha: 'SAIDA_ERP',
            relatorioDePara: relatorioDeParaErp,
            asAttachment: true,
            permitirSimulacaoHardcoded: Boolean(permitirSimulacaoHardcoded),
          }),
        }
      );

      if (res.status === 503) {
        const errData = await res.json().catch(() => null);
        if (errData?.codigo === 'RTC_HARDCODED_BLOQUEADO') {
          setErroExportacaoDePara({
            codigo: 'RTC_HARDCODED_BLOQUEADO',
            mensagem:
              errData.error ||
              'Snapshot oficial RFB/Reforma indisponível (modo hardcoded). Execute npm run rfb:refresh antes de gerar laudos oficiais.',
            bloqueioHardcoded: true,
            formatoBloqueado: formato,
          });
          return;
        }
        setErroExportacaoDePara({
          codigo: errData?.codigo,
          mensagem:
            errData?.error ||
            'Serviço de relatório De-Para temporariamente indisponível (HTTP 503).',
        });
        return;
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setErroExportacaoDePara({
          codigo: errData?.codigo,
          mensagem:
            errData?.error || `Erro HTTP ${res.status} ao exportar De-Para (${formato}).`,
        });
        return;
      }

      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const matchNome = cd.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
      const nomeArquivo = matchNome?.[1]?.trim() || nomePadraoPorFormato[formato];
      if (typeof window !== 'undefined' && window.URL?.createObjectURL) {
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nomeArquivo;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      }
    } catch (err: any) {
      setErroExportacaoDePara({
        mensagem: err?.message || 'Falha ao exportar relatório De-Para da Parametrização ERP.',
      });
    } finally {
      setExportandoDeParaFormato(null);
    }
  };

  const handleAplicarParametrizacaoDePara = (itemDePara: ItemDeParaFiscal) => {
    const ref = itemDePara.aliquotasVigentes.reformaTributaria;
    const cClassLimpo = (ref.cClassTrib || '').trim();
    const ehPendente = Boolean(
      ref.enquadramentoPendente ||
        CCLASSTRIB_PENDENTES.has(cClassLimpo.toUpperCase())
    );

    if (loteItensEfetivos.length > 0) {
      const idxPorCodigo = loteItensEfetivos.findIndex(
        (it) => it.codigoProduto === itemDePara.codigoProduto
      );
      const matchIdx = itemDePara.id.match(/^SAIDA_ERP-(\d+)-/);
      const idxFallback = matchIdx ? Number(matchIdx[1]) - 1 : -1;
      const idxAlvo =
        idxPorCodigo >= 0
          ? idxPorCodigo
          : idxFallback >= 0 && idxFallback < loteItensEfetivos.length
          ? idxFallback
          : 0;

      const atualizado = aplicarParametrizacaoDeParaNoItem(
        loteItensEfetivos[idxAlvo],
        itemDePara
      );

      const proximosLote = loteItensEfetivos.map((it, idx) =>
        idx === idxAlvo ? atualizado : it
      );
      setLoteItens(proximosLote);
      propagarCrossTabParaPrecificacao(proximosLote, null);

      if (itemLoteAtivo === idxAlvo || (itemLoteAtivo === null && idxAlvo === 0)) {
        if (atualizado.ncm) setNcmManual(atualizado.ncm);
        setCtx((c) => ({
          ...c,
          cClassTribForcado: ehPendente ? '' : atualizado.cClassTribSugerido || '',
          st: itemDePara.aliquotasVigentes.stStatus === 'SUJEITO_ST' ? true : c.st,
          beneficiado: Boolean(atualizado.beneficioIcmsPr) || c.beneficiado,
        }));
      }

      setFeedbackAplicacaoDePara(
        `Parametrização corrigida aplicada ao item ${atualizado.codigoProduto} (${atualizado.ncm}).` +
          (ehPendente ? ' Enquadramento IBS/CBS mantido pendente (DEP-6).' : '') +
          (atualizado.itemAuditado?.ncmEscrituradoEntrada
            ? ` NCM escriturado na entrada (${atualizado.itemAuditado.ncmEscrituradoEntrada}) preservado imutável.`
            : '')
      );
      return;
    }

    const ncmRec = itemDePara.ncmRecomendado.replace(/\D/g, '');
    if (ncmRec.length === 8) {
      setNcmManual(ncmRec);
    }
    const cBenefPara =
      itemDePara.camposComparativos.find((c) => c.campo === 'cBenef')?.valorRecomendado || '';
    setCtx((c) => ({
      ...c,
      cClassTribForcado: ehPendente ? '' : cClassLimpo,
      st: itemDePara.aliquotasVigentes.stStatus === 'SUJEITO_ST' ? true : c.st,
      beneficiado:
        (Boolean(cBenefPara) && !CBENEF_SENTINELAS.has(cBenefPara.toUpperCase())) ||
        c.beneficiado,
    }));
    setFeedbackAplicacaoDePara(
      `Parametrização corrigida aplicada ao formulário (${ncmRec || itemDePara.ncmAtual}).` +
        (ehPendente ? ' Enquadramento IBS/CBS mantido pendente (DEP-6).' : '')
    );
  };

  const persistirDecisaoParametrizar = async (params: {
    codigoProduto: string;
    descricao: string;
    ncmOriginal: string;
    sentidoOrigem: 'ENTRADA_TERCEIRO' | 'SAIDA_PROPRIA';
    sugestao?: SugestaoClassificacaoCandidato;
    opcaoIbsCbs?: OpcaoIbsCbsSugerida;
    parametrosGranulares?: ParametrosGranularesConfirmados;
    idxLoteAlvo?: number | null;
  }) => {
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

    let decisaoGravada: DecisaoSaneamentoProduto;
    if (empresaAtiva?.id) {
      const salvo = await salvarAcerto({
        chaveProduto,
        codigoProduto: params.codigoProduto,
        descricao: params.descricao,
        sentidoOrigem: params.sentidoOrigem,
        ncmEscrituradoEntrada: ncmOrig,
        ncmSaneadoSaida: ncmSaida,
        cestSelecionado: cestSel,
        cfopSaidaSelecionado: cfopSel,
        cstCsosnSaidaSelecionado: cstIcmsSel,
        cBenefSelecionado: cBenefSel,
        cstIpiSelecionado: cstIpiSel,
        cstPisCofinsSelecionado: cstPisSel,
        cstIbsCbsSelecionado: cstIbsCbsSel,
        cClassTribSelecionado: cClassTribSel,
        origemDecisao: origemDec,
        justificativaLegal: justificativa,
      });
      if (!salvo) {
        throw new Error('Não foi possível gravar a decisão no Catálogo de Saneamento.');
      }
      decisaoGravada = salvo;
    } else {
      decisaoGravada = {
        id: `sessao-${chaveProduto}`,
        empresaId: 'sessao-local',
        chaveProduto,
        codigoProduto: params.codigoProduto,
        descricao: params.descricao,
        sentidoOrigem: params.sentidoOrigem,
        ncmEscrituradoEntrada: ncmOrig,
        ncmSaneadoSaida: ncmSaida,
        cestSelecionado: cestSel,
        cfopSaidaSelecionado: cfopSel,
        cstCsosnSaidaSelecionado: cstIcmsSel,
        cBenefSelecionado: cBenefSel,
        cstIpiSelecionado: cstIpiSel,
        cstPisCofinsSelecionado: cstPisSel,
        cstIbsCbsSelecionado: cstIbsCbsSel,
        cClassTribSelecionado: cClassTribSel,
        origemDecisao: origemDec,
        justificativaLegal: justificativa,
        confirmadoEm: new Date().toISOString(),
      };
      setAcertosSessaoLocal((prev) => ({ ...prev, [chaveProduto]: decisaoGravada }));
    }

    if (!ncmOriginalManual && ncmOrig) {
      setNcmOriginalManual(ncmOrig);
    }

    let proximosLote = loteItensEfetivos;
    const idxAlvo = params.idxLoteAlvo;
    if (
      idxAlvo !== undefined &&
      idxAlvo !== null &&
      idxAlvo >= 0 &&
      idxAlvo < loteItens.length
    ) {
      // Não sobrescrever loteItens/loteAuditados originais: manter snapshot DE imutável e projetar PARA reativamente
      proximosLote = loteItens.map((it, idx) => {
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

    if (idxAlvo === undefined || idxAlvo === null || idxAlvo === idxItemAtivo) {
      setNcmManual(ncmSaida);
      setCtx((c) => ({
        ...c,
        cClassTribForcado: cClassTribSel || (c.regime === 'simples' && c.regApIBSCBSSN !== '1' ? '' : c.cClassTribForcado),
        st: sug ? (sug.statusStPr === 'SUJEITO_ST' ? true : c.st) : ['5405', '6405', '5403', '6403'].includes(cfopSel) ? true : c.st,
        beneficiado:
          (Boolean(cBenefSel) && !CBENEF_SENTINELAS.has(cBenefSel.toUpperCase())) ||
          c.beneficiado,
      }));
    }

    propagarCrossTabParaPrecificacao(proximosLote, decisaoGravada);
    setFeedbackAplicacaoDePara(
      `Acerto persistido: NCM ${decisaoGravada.ncmSaneadoSaida} (${params.codigoProduto || 'Item avulso'})` +
        (ncmOrig ? ` · Entrada XML preservada: ${formatarNcmComPontos(ncmOrig)}` : '') +
        (cClassTribSel ? ` · cClassTrib ${cClassTribSel}` : ' · IBS/CBS mantido pendente (DEP-6)')
    );
  };

  const handleAplicarEPersistirEscolha = async (
    sugestao: SugestaoClassificacaoCandidato,
    opcaoIbsCbs?: OpcaoIbsCbsSugerida
  ) => {
    try {
      const temAuditado = Boolean(audItemSelecionado?.ncmEscrituradoEntrada);
      await persistirDecisaoParametrizar({
        codigoProduto: codigoProdutoAtivo || 'PROD-001',
        descricao: texto,
        ncmOriginal: ncmBaseChaveAtiva || sugestao.ncm,
        sentidoOrigem: temAuditado ? 'ENTRADA_TERCEIRO' : 'SAIDA_PROPRIA',
        sugestao,
        opcaoIbsCbs,
        idxLoteAlvo: idxItemAtivo,
      });
    } catch (err: unknown) {
      setFeedbackAplicacaoDePara(
        err instanceof Error
          ? err.message
          : 'Erro ao gravar a escolha no Catálogo de Saneamento.'
      );
    }
  };

  const handleReverterEscolhaItem = async (decisaoAlvo?: DecisaoSaneamentoProduto | null) => {
    const alvo = decisaoAlvo || acertoItemAtivo;
    if (!alvo) return;
    try {
      if (empresaAtiva?.id) {
        const ok = await reverterAcerto(alvo.chaveProduto);
        if (!ok) {
          throw new Error('Não foi possível reverter o acerto no catálogo.');
        }
      } else {
        setAcertosSessaoLocal((prev) => {
          const copy = { ...prev };
          delete copy[alvo.chaveProduto];
          return copy;
        });
      }

      const nextMapa: Record<string, DecisaoSaneamentoProduto> = { ...acertosEfetivosPorChave };
      delete nextMapa[alvo.chaveProduto];

      const lotePosReversao = loteItens.map((it, idx) => {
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

      const decisaoReversaoForm: DecisaoSaneamentoProduto | null =
        loteItens.length === 0
          ? {
              ...alvo,
              ncmSaneadoSaida: alvo.ncmEscrituradoEntrada || alvo.ncmSaneadoSaida,
              cClassTribSelecionado: '',
              cstIbsCbsSelecionado: '',
            }
          : null;

      propagarCrossTabParaPrecificacao(lotePosReversao, decisaoReversaoForm);

      if (alvo.ncmEscrituradoEntrada) {
        setNcmManual(alvo.ncmEscrituradoEntrada);
      }
      setCtx((c) => ({ ...c, cClassTribForcado: '' }));
      setFeedbackAplicacaoDePara(
        `Acerto revertido (${alvo.codigoProduto || 'Item'}). Cadastro anterior restaurado.`
      );
    } catch (err: unknown) {
      setFeedbackAplicacaoDePara(
        err instanceof Error
          ? err.message
          : 'Erro ao reverter o acerto no catálogo.'
      );
    }
  };

  const handleEscolherSugestaoPainelDePara = async (
    itemDp: ItemDeParaFiscal,
    sugestao: SugestaoClassificacaoCandidato,
    opcaoIbsCbs?: OpcaoIbsCbsSugerida
  ) => {
    const idxPorCodigo = loteItensEfetivos.findIndex(
      (it) => it.codigoProduto === itemDp.codigoProduto
    );
    const matchIdx = itemDp.id.match(/^SAIDA_ERP-(\d+)-/);
    const idxFallback = matchIdx ? Number(matchIdx[1]) - 1 : -1;
    const idxAlvo =
      idxPorCodigo >= 0
        ? idxPorCodigo
        : idxFallback >= 0 && idxFallback < loteItensEfetivos.length
        ? idxFallback
        : null;
    const audAlvo =
      idxAlvo !== null ? loteItensEfetivos[idxAlvo]?.itemAuditado || loteAuditados[idxAlvo] : undefined;
    const ncmOrig =
      limparDigitosNcm(audAlvo?.ncmEscrituradoEntrada) ||
      (idxAlvo !== null ? ncmOriginalPorIdx[idxAlvo] : '') ||
      limparDigitosNcm(itemDp.ncmEscrituradoEntrada || itemDp.ncmAtual);
    await persistirDecisaoParametrizar({
      codigoProduto: itemDp.codigoProduto,
      descricao: itemDp.descricaoProduto,
      ncmOriginal: ncmOrig,
      sentidoOrigem: audAlvo ? 'ENTRADA_TERCEIRO' : 'SAIDA_PROPRIA',
      sugestao,
      opcaoIbsCbs,
      idxLoteAlvo: idxAlvo,
    });
  };

  const handleReverterSugestaoPainelDePara = async (itemDp: ItemDeParaFiscal) => {
    const dec = buscarDecisaoPersistida(acertosEfetivosPorChave, {
      codigoProduto: itemDp.codigoProduto,
      ncmOriginal: itemDp.ncmEscrituradoEntrada || itemDp.ncmAtual,
      descricao: itemDp.descricaoProduto,
    });
    await handleReverterEscolhaItem(dec);
  };

  const handleConfirmarCamposGranularesPainelDePara = async (
    itemDp: ItemDeParaFiscal,
    valores: ParametrosGranularesConfirmados
  ) => {
    const idxPorCodigo = loteItensEfetivos.findIndex(
      (it) => it.codigoProduto === itemDp.codigoProduto
    );
    const matchIdx = itemDp.id.match(/^SAIDA_ERP-(\d+)-/);
    const idxFallback = matchIdx ? Number(matchIdx[1]) - 1 : -1;
    const idxAlvo =
      idxPorCodigo >= 0
        ? idxPorCodigo
        : idxFallback >= 0 && idxFallback < loteItensEfetivos.length
        ? idxFallback
        : null;
    const audAlvo = idxAlvo !== null ? loteAuditados[idxAlvo] : audItemSelecionado;
    const ncmOrig =
      limparDigitosNcm(itemDp.ncmEscrituradoEntrada) ||
      limparDigitosNcm(audAlvo?.ncmEscrituradoEntrada) ||
      (idxAlvo !== null ? ncmOriginalPorIdx[idxAlvo] : '') ||
      limparDigitosNcm(itemDp.ncmAtual);

    await persistirDecisaoParametrizar({
      codigoProduto: itemDp.codigoProduto,
      descricao: itemDp.descricaoProduto,
      ncmOriginal: ncmOrig,
      sentidoOrigem: audAlvo ? 'ENTRADA_TERCEIRO' : 'SAIDA_PROPRIA',
      parametrosGranulares: valores,
      idxLoteAlvo: idxAlvo,
    });
  };

  const copiar = async (rotulo: string, conteudo: string) => {
    try {
      await navigator.clipboard.writeText(conteudo);
      setCopiado(rotulo);
      setTimeout(() => setCopiado(''), 2200);
    } catch { setCopiado('use Ctrl+C (clipboard bloqueado)'); setTimeout(() => setCopiado(''), 2600); }
  };

  const erros = p!.verificacoes.filter((x) => x.nivel === 'erro').length;

  return (
    <>
      <div className="st-page-header">
        <div>
          <div className="st-page-title-row">
            <h2 className="st-page-title">Parametrização de ERP</h2>
            <span className="st-badge-norma">DF-e</span>
            <span className="st-badge-norma">NT 2026.008</span>
            <span className="st-badge-norma">SPED</span>
          </div>
          <p className="hint" style={{ margin: '4px 0 0' }}>
            Configuração de emitente, cenário fiscal, maqueta XML e tabela de códigos para emissores ERP.
          </p>
        </div>
      </div>

      {!empresaAtiva && (
        <div
          role="status"
          aria-live="polite"
          style={{
            background: 'var(--accent-amber-subtle)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: 'var(--warn)',
            borderRadius: 6,
            padding: '8px 14px',
            marginBottom: 14,
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          ⚠️ Nenhuma empresa ativa selecionada: parametrização ERP usando cenário manual/fallback (selecione uma empresa na aba Empresas para propagar CNPJ, CNAE e regime vigentes).
        </div>
      )}

      {decisaoV4 && (
        <div
          className="card"
          data-testid="selo-decisao-v4-parametrizar"
          style={{
            marginBottom: 14,
            border: bloqueadoDefinitivoV4
              ? '1px solid var(--accent-amber)'
              : '1px solid var(--border-accent)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="st-context-code">CAMINHO 2 · MOTOR v4</span>
              <span
                data-testid="badge-status-decisao-v4-param"
                className={`badge mono ${
                  decisaoV4.status === 'AUTO'
                    ? 'green'
                    : decisaoV4.status === 'CONDICIONADA'
                      ? 'amber'
                      : decisaoV4.status === 'PROVISORIA_REGULAR'
                        ? 'blue'
                        : 'red'
                }`}
              >
                {decisaoV4.status}
              </span>
              <span className="badge grey mono">Cobertura: {decisaoV4.nivelCobertura}</span>
              <span className="small mono tabular-nums">
                {decisaoV4.codigoProduto ? `${decisaoV4.codigoProduto} · ` : ''}
                {decisaoV4.status === 'AUTO' && decisaoV4.cClassTrib
                  ? `${decisaoV4.cst}/${decisaoV4.cClassTrib} (-${decisaoV4.reducaoPct}%)`
                  : 'DEP-6: cClassTrib não definitivo'}
              </span>
            </div>

            <label
              className="check st-touch-target"
              style={{
                minHeight: '44px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                cursor: bloqueadoDefinitivoV4 ? 'not-allowed' : 'pointer',
                opacity: bloqueadoDefinitivoV4 ? 0.65 : 1,
              }}
            >
              <input
                type="checkbox"
                data-testid="input-definitivo-erp-v4"
                checked={!bloqueadoDefinitivoV4 && marcadoDefinitivoErpV4}
                disabled={bloqueadoDefinitivoV4}
                onChange={(e) => setMarcadoDefinitivoErpV4(e.target.checked)}
              />
              <span>Marcar como definitivo para ERP</span>
            </label>
          </div>

          <p className="small muted" style={{ margin: '6px 0 0' }}>
            {decisaoV4.motivoFinal}
          </p>

          {bloqueadoDefinitivoV4 && (
            <div
              data-testid="trava-definitivo-erp-v4"
              role="alert"
              aria-live="polite"
              className="note atencao"
              style={{ marginTop: 10 }}
            >
              <div className="t">
                Trava de Governança v4: marcação como definitivo para ERP bloqueada
              </div>
              <div className="x">
                Status atual <b>{decisaoV4.status}</b> impede liberação definitiva no ERP enquanto houver predicado pendente de comprovação documental
                {decisaoV4.predicadosPendentes.length > 0
                  ? `: ${decisaoV4.predicadosPendentes.map((p) => p.atributo).join(', ')}.`
                  : '.'}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ---------------- PAINEL EXECUTIVO: LOTE DE ENTRADA (NF-E) ---------------- */}
      {loteItensEfetivos && loteItensEfetivos.length > 0 && (
        <div className="card" style={{ marginBottom: 16, background: 'var(--bg-surface-subtle)', border: '1px solid var(--border-medium)', padding: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 className="tabular-nums" style={{ margin: 0, fontSize: 16, color: 'var(--ink)' }}>
                📦 Itens Recebidos da Auditoria de Entrada (NF-e) — {loteItensEfetivos.length} {loteItensEfetivos.length === 1 ? 'item' : 'itens'}
              </h3>
              <p className="hint" style={{ margin: '3px 0 0', fontSize: 12.5 }}>
                Parametrização cadastral em lote com de-para de CFOP, detecção O(1) de benefícios fiscais, cClassTrib da Reforma e FCP.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {resultadoDiagnosticoLote && (
                <>
                  <span
                    className="badge tabular-nums"
                    style={{
                      background: resultadoDiagnosticoLote.totalBloqueantes === 0 ? 'var(--accent-emerald-glow)' : 'var(--accent-crimson-subtle)',
                      color: resultadoDiagnosticoLote.totalBloqueantes === 0 ? 'var(--ok)' : 'var(--bad)',
                      border: `1px solid ${resultadoDiagnosticoLote.totalBloqueantes === 0 ? 'var(--border-emerald-glow)' : 'var(--border-crimson-glow)'}`,
                      padding: '4px 10px',
                      fontSize: 12,
                      fontWeight: 650,
                    }}
                  >
                    {resultadoDiagnosticoLote.totalBloqueantes === 0
                      ? '✓ 100% dos Itens Aptos'
                      : `⛔ ${resultadoDiagnosticoLote.totalBloqueantes} bloqueio(s)`}
                  </span>
                  {resultadoDiagnosticoLote.totalAlertas > 0 && (
                    <span
                      className="badge media tabular-nums"
                      style={{ padding: '4px 10px', fontSize: 12, fontWeight: 600 }}
                    >
                      ⚠️ {resultadoDiagnosticoLote.totalAlertas} alerta(s)
                    </span>
                  )}
                </>
              )}
              <button
                type="button"
                className="btn st-touch-target"
                onClick={exportarLoteCsv}
                style={{ fontWeight: 600, padding: '8px 14px', minHeight: '44px' }}
                title="Exportar parâmetros cadastrais dos itens em formato CSV"
              >
                📥 Exportar CSV
              </button>
              <button
                type="button"
                className="st-btn-secondary st-touch-target"
                onClick={exportarLoteJson}
                style={{ background: 'var(--accent-blue-subtle)', color: 'var(--accent-blue)', borderColor: 'rgba(59, 130, 246, 0.35)', fontWeight: 600, padding: '8px 14px', minHeight: '44px' }}
                title="Exportar parâmetros em formato JSON para integração com ERP"
              >
                📥 Exportar JSON
              </button>
              <button
                type="button"
                className="mini st-touch-target"
                onClick={limparLote}
                style={{ color: 'var(--bad)', fontWeight: 600, padding: '6px 12px', minHeight: '44px' }}
                title="Remover itens importados da NF-e"
              >
                ✕ Limpar Lote
              </button>
            </div>
          </div>

          {/* Tabela do Lote */}
          <div className="scroll" style={{ marginTop: 12, maxHeight: '280px' }}>
            <table className="tb" style={{ minWidth: 960, fontSize: 12 }}>
              <thead>
                <tr>
                  <th style={{ width: 40, textAlign: 'center' }}>#</th>
                  <th style={{ width: 100 }}>Cód. Prod</th>
                  <th style={{ minWidth: 220 }}>Descrição Comercial</th>
                  <th style={{ width: 95 }}>NCM</th>
                  <th style={{ width: 130 }}>CFOP Entrada / Saída</th>
                  <th style={{ width: 140 }}>cClassTrib / IBS-CBS</th>
                  <th style={{ minWidth: 160 }}>Benefício Fiscal / Status</th>
                  <th style={{ width: 100, textAlign: 'center' }}>Ação</th>
                </tr>
              </thead>
              <tbody>
                {(resultadoDiagnosticoLote?.diagnosticos || loteItensEfetivos.map(it => ({ item: it, bloqueantes: [], alertas: [], conferido: true }))).map((diag, idx) => {
                  const it = diag.item;
                  const isAtivo = itemLoteAtivo === idx;
                  return (
                    <tr
                      key={idx}
                      style={{
                        background: isAtivo ? 'var(--accent-blue-subtle)' : idx % 2 === 0 ? 'var(--bg-surface-card)' : 'var(--bg-surface-subtle)',
                        cursor: 'pointer',
                      }}
                      onClick={() => carregarItemDoLote(it, idx)}
                    >
                      <td className="tabular-nums" style={{ textAlign: 'center', fontWeight: 600 }}>{idx + 1}</td>
                      <td className="mono tabular-nums" style={{ fontWeight: 600 }}>{it.codigoProduto}</td>
                      <td style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.descricao}>
                        {it.descricao}
                      </td>
                      <td className="mono tabular-nums">{it.ncm}</td>
                      <td>
                        <span className="badge tabular-nums" style={{ background: 'var(--bg-surface-subtle)', color: 'var(--ink)', borderColor: 'var(--border-medium)', fontSize: 10.5 }}>
                          {it.cfopEntradaSugerido} ➔ {it.cfopSaidaSugerido}
                        </span>
                      </td>
                      <td>
                        {it.itemAuditado?.tributacaoReforma?.requerConferenciaAnexoIX ? (
                          <span
                            className="badge media tabular-nums"
                            style={{ fontSize: 10.5 }}
                            title={it.itemAuditado.tributacaoReforma.observacaoNormativa || 'Posição 8432–8701: conferir subitem específico no Anexo IX da LC 214/2025'}
                          >
                            {it.cClassTribSugerido ? `${it.cClassTribSugerido} · Anexo IX LC 214 pendente` : 'Anexo IX LC 214 pendente'}
                          </span>
                        ) : it.itemAuditado?.tributacaoReforma?.enquadramentoPendente ? (
                          <span
                            className="badge blue tabular-nums"
                            style={{ fontSize: 10.5 }}
                            title={it.itemAuditado.tributacaoReforma.observacaoNormativa || 'NCM sem mapeamento automático de cClassTrib na tabela oficial; confirmar enquadramento IBS/CBS'}
                          >
                            cClassTrib a confirmar
                          </span>
                        ) : (
                          <span className="badge tabular-nums" style={{ background: 'var(--accent-emerald-glow)', color: 'var(--ok)', borderColor: 'var(--border-emerald-glow)', fontSize: 10.5 }}>
                            {it.cClassTribSugerido || '—'} {it.reducaoIbsCbsPct > 0 ? `(-${it.reducaoIbsCbsPct}%)` : ''}
                          </span>
                        )}
                      </td>
                      <td>
                        {diag.bloqueantes.length > 0 ? (
                          <span className="badge baixa" style={{ fontSize: 10.5 }}>
                            ⛔ {diag.bloqueantes[0]}
                          </span>
                        ) : it.beneficioIcmsPr ? (
                          <span className="badge" style={{ background: 'var(--accent-amber-subtle)', color: 'var(--warn)', border: '1px solid rgba(245, 158, 11, 0.35)', fontSize: 10.5 }} title={it.beneficioIcmsPr}>
                            🏷️ {it.beneficioIcmsPr}
                          </span>
                        ) : (
                          <span className="badge alta" style={{ fontSize: 10.5 }}>
                            ✓ Apto
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          className="mini st-touch-target"
                          onClick={(e) => {
                            e.stopPropagation();
                            carregarItemDoLote(it, idx);
                          }}
                          style={{
                            padding: '6px 10px',
                            minHeight: '44px',
                            fontSize: 11,
                            background: isAtivo ? 'var(--portela-brand-cta)' : 'var(--bg-surface-subtle)',
                            color: isAtivo ? 'var(--portela-cta-ink)' : 'var(--ok)',
                            borderColor: 'var(--border-emerald-glow)',
                            fontWeight: 600,
                          }}
                          title="Carregar parâmetros deste item no formulário e gerar XML"
                        >
                          {isAtivo ? '✓ Selecionado' : 'Carregar'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {/* ---------------- CARD 1: CENÁRIO DA OPERAÇÃO (FECHADO POR PADRÃO) ---------------- */}
      <div
        className="card"
        data-testid="card-cenario-operacao"
        style={{ marginBottom: 16 }}
      >
        <div
          className="st-context-bar"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: 15.5, color: 'var(--ink)' }}>
              Cenário da Operação
            </h3>
            <span className="badge blue mono tabular-nums" style={{ fontSize: 11.5 }}>
              {ctx.ufEmi} → {ctx.operacao === 'interna' ? ctx.ufEmi : ctx.ufDest}
            </span>
            <span className="badge tabular-nums" style={{ fontSize: 11.5 }}>
              {ROTULO_OPERACAO_RESUMO[ctx.operacao]}
            </span>
            <span className="badge tabular-nums" style={{ fontSize: 11.5 }}>
              {ROTULO_REGIME_RESUMO[ctx.regime]}
            </span>
            <span className="badge mono tabular-nums" style={{ fontSize: 11.5 }}>
              {ctx.modelo === 'nfs-e' ? 'NFS-e' : `NF-e (${ctx.modelo})`}
            </span>
            <span className="badge tabular-nums" style={{ fontSize: 11.5 }}>
              {ROTULO_FINALIDADE_RESUMO[ctx.finalidade]} · {ctx.anoReforma}
            </span>
          </div>

          <button
            type="button"
            data-testid="btn-toggle-cenario-operacao"
            className="st-btn-secondary st-touch-target"
            aria-expanded={cenarioAberto}
            aria-controls={cenarioPanelId}
            onClick={() => setCenarioAberto((prev) => !prev)}
            style={{
              minHeight: '44px',
              minWidth: '44px',
              padding: '8px 14px',
              fontSize: 12.5,
              fontWeight: 600,
            }}
          >
            {cenarioAberto ? '▲ Recolher Cenário' : '✏️ Editar Cenário'}
          </button>
        </div>

        <div
          id={cenarioPanelId}
          hidden={!cenarioAberto}
          style={{
            display: cenarioAberto ? 'block' : 'none',
            marginTop: 14,
            paddingTop: 14,
            borderTop: '1px solid var(--border-subtle, var(--line))',
          }}
        >
          <p className="hint" style={{ marginTop: 0 }}>
            Informe o cadastro da empresa e o cenário da operação. O app devolve os <b>códigos</b> que o emissor
            precisa (NCM, CEST/CEF, CFOP, CST/CSOSN, CST do IPI, PIS/COFINS, CST-IBS/CBS, <b>cClassTrib</b>, IS) e a
            <b> maqueta de XML</b> do documento. Códigos vêm das tabelas oficiais carregadas; campos de
            <i> valor e alíquota estadual</i> saem marcados “a preencher”, porque dependem da UF e do regime.
          </p>

          <h3>Empresa / emitente</h3>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))' }}>
            <label className="field"><span>CNPJ (14 dígitos)</span>
              <input className="tabular-nums" value={ctx.cnpj} onChange={(e) => set('cnpj', e.target.value)} placeholder="ex.: 12.345.678/0001-90" /></label>
            <label className="field"><span>Inscrição Estadual</span>
              <input className="tabular-nums" value={ctx.ie} onChange={(e) => set('ie', e.target.value)} placeholder="número ou ISENTO" /></label>
            <label className="field"><span>Município (código IBGE)</span>
              <input className="tabular-nums" value={ctx.municipioIbge} onChange={(e) => set('municipioIbge', e.target.value)} placeholder="7 dígitos" /></label>
            <label className="field"><span>UF do emitente</span>
              <select value={ctx.ufEmi} onChange={(e) => atualizarCampoOperacaoOuUf({ tipo: 'ufEmi', uf: e.target.value })}>{UFS.map((u) => <option key={u}>{u}</option>)}</select></label>
            <label className="field"><span>Regime tributário</span>
              <select value={ctx.regime} onChange={(e) => set('regime', e.target.value as Regime)}>
                <option value="simples">Simples Nacional (CRT 1)</option>
                <option value="presumido">Lucro Presumido (CRT 3)</option>
                <option value="real">Lucro Real (CRT 3)</option>
              </select></label>
            {ctx.regime === 'simples' && (
              <label className="field"><span>Apuração IBS/CBS no Simples</span>
                <select value={ctx.regApIBSCBSSN} onChange={(e) => set('regApIBSCBSSN', e.target.value as XmlCtx['regApIBSCBSSN'])}>
                  <option value="">— não informado —</option>
                  <option value="0">0 — Apuração pelo Simples Nacional (dispensado fora da opção híbrida)</option>
                  <option value="1">1 — Apuração Normal / Opção Híbrida de IBS/CBS</option>
                </select></label>
            )}
          </div>

          <h3>Documento e operação</h3>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))' }}>
            <label className="field"><span>Modelo</span>
              <select value={ctx.modelo} onChange={(e) => set('modelo', e.target.value as XmlCtx['modelo'])}>
                {MODELOS.map((m) => <option key={m.v} value={m.v}>{m.n}</option>)}
              </select></label>
            <label className="field"><span>Operação</span>
              <select value={ctx.operacao} onChange={(e) => atualizarCampoOperacaoOuUf({ tipo: 'operacao', operacao: e.target.value as Operacao })}>
                <option value="interna">interna (mesma UF)</option>
                <option value="interestadual">interestadual</option>
                <option value="importacao">importação</option>
                <option value="exportacao">exportação</option>
              </select></label>
            <label className="field"><span>Finalidade</span>
              <select value={ctx.finalidade} onChange={(e) => set('finalidade', e.target.value as Finalidade)}>
                <option value="comercializacao">revenda / comercialização</option>
                <option value="industrializacao">industrialização</option>
                <option value="consumo">uso e consumo</option>
                <option value="ativo">ativo imobilizado</option>
              </select></label>
            <label className="field"><span>UF do destinatário</span>
              <select value={ctx.ufDest} onChange={(e) => atualizarCampoOperacaoOuUf({ tipo: 'ufDest', uf: e.target.value })}>{UFS.map((u) => <option key={u}>{u}</option>)}</select></label>
            <label className="field"><span>CNPJ do destinatário</span>
              <input value={ctx.cnpjDest} onChange={(e) => set('cnpjDest', e.target.value)} placeholder="opcional" /></label>
            <label className="field"><span>IE do destinatário</span>
              <input value={ctx.ieDest} onChange={(e) => set('ieDest', e.target.value)} placeholder="se contribuinte" /></label>
            <label className="field"><span>Ambiente</span>
              <select value={ctx.tpAmb} onChange={(e) => set('tpAmb', e.target.value as '1' | '2')}>
                <option value="1">1 — produção</option><option value="2">2 — homologação</option>
              </select></label>
            <label className="field"><span>finNFe</span>
              <select value={ctx.finNFe} onChange={(e) => set('finNFe', e.target.value as XmlCtx['finNFe'])}>
                <option value="1">1 — normal</option><option value="2">2 — complementar valores</option>
                <option value="3">3 — ajuste de nota</option><option value="4">4 — devolução</option>
              </select></label>
            {(ctx.finNFe === '2' || ctx.finNFe === '3') && (
              <label className="field"><span>tpNFCredito / tpNFDebito</span>
                <input value={ctx.tpNFCredito} onChange={(e) => set('tpNFCredito', e.target.value)} placeholder="ex.: 04 (redução de valores)" /></label>
            )}
            <label className="field"><span>indFinal (consumidor final)</span>
              <select value={String(ctx.indFinal)} onChange={(e) => set('indFinal', +e.target.value as 0 | 1)}>
                <option value="1">1 — sim</option><option value="0">0 — não</option>
              </select></label>
            <label className="field"><span>indPres (presença)</span>
              <select value={ctx.indPres} onChange={(e) => set('indPres', e.target.value as XmlCtx['indPres'])}>
                <option value="0">0 — ausente</option><option value="1">1 — presencial</option>
                <option value="2">2 — internet</option><option value="3">3 — teleatendimento</option><option value="9">9 — outros</option>
              </select></label>
            <label className="field"><span>modFrete</span>
              <select value={ctx.modFrete} onChange={(e) => set('modFrete', e.target.value as XmlCtx['modFrete'])}>
                {['0', '1', '2', '3', '4', '9'].map((m) => <option key={m} value={m}>{m}</option>)}
              </select></label>
            {ctx.modelo === 'nfs-e' && (
              <label className="field"><span>NBS do serviço</span>
                <input value={ctx.nbs} onChange={(e) => set('nbs', e.target.value)} placeholder="1.0301.31.00" /></label>
            )}
          </div>
          <div className="row" style={{ marginTop: 6 }}>
            <label className="check" style={{ minHeight: '44px', cursor: 'pointer' }}><input type="checkbox" checked={ctx.st} onChange={(e) => set('st', e.target.checked)} /> sujeito a ICMS-ST</label>
            <label className="check" style={{ minHeight: '44px', cursor: 'pointer' }}><input type="checkbox" checked={ctx.beneficiado} onChange={(e) => set('beneficiado', e.target.checked)} /> benefício fiscal / isenção</label>
            <label className="check" style={{ minHeight: '44px', cursor: 'pointer' }}><input type="checkbox" checked={ctx.industrial} onChange={(e) => set('industrial', e.target.checked)} /> emitente industrial ou equiparado</label>
            <label className="check" style={{ minHeight: '44px', cursor: 'pointer' }}><input type="checkbox" checked={ctx.anoReforma >= 2027} onChange={(e) => set('anoReforma', (e.target.checked ? 2027 : 2026) as 2026 | 2027)} /> parametrizar para 2027 (CBS/IBS plenos + IS)</label>
          </div>
        </div>
      </div>

      {/* ---------------- CARD 2: ITEM + SUGESTÕES DETERMINÍSTICAS POR EVIDÊNCIAS LEGAIS ---------------- */}
      <div className="card" data-testid="card-item-parametrizar">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>Item da Parametrização</h3>
          {acertoItemAtivo && (
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span className="badge ok selo-oficial mono tabular-nums" style={{ fontSize: 11.5, fontWeight: 700 }}>
                ✓ Acerto Persistido ({formatarDataParamBr(acertoItemAtivo.confirmadoEm)}) · Saída {acertoItemAtivo.ncmSaneadoSaida}
              </span>
              <button
                type="button"
                className="st-btn-secondary st-touch-target"
                onClick={() => void handleReverterEscolhaItem()}
                style={{ minHeight: '44px', padding: '6px 12px', fontSize: 12 }}
              >
                Reverter acerto
              </button>
            </div>
          )}
        </div>

        <label className="field" style={{ marginBottom: 8 }}><span>Descrição do produto (para achar o NCM)</span>
          <textarea
            rows={2}
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              if (itemLoteAtivo !== null) setItemLoteAtivo(null);
            }}
          /></label>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))' }}>
          <label className="field"><span>NCM (8 dígitos, vazio = usar a descrição)</span>
            <input
              className="tabular-nums"
              value={ncmManual}
              onChange={(e) => {
                setNcmManual(e.target.value);
                setNcmOriginalManual(limparDigitosNcm(e.target.value));
                if (itemLoteAtivo !== null) setItemLoteAtivo(null);
              }}
              placeholder={rec?.ncm || '8471.30.12'}
            /></label>
          <label className="field"><span>cClassTrib (vazio = sugestão do cenário)</span>
            <input
              className="tabular-nums"
              value={ctx.cClassTribForcado}
              onChange={(e) => set('cClassTribForcado', e.target.value)}
              placeholder={
                ctx.regime === 'simples' && ctx.regApIBSCBSSN !== '1'
                  ? 'Simples Nacional (DAS · DEP-6 pendente)'
                  : 'A confirmar (6 dígitos · DEP-6)'
              }
            /></label>
          <label className="field"><span>cClass da nota referenciada (crédito presumido)</span>
            <input className="tabular-nums" value={ctx.cClassReferenciada} onChange={(e) => set('cClassReferenciada', e.target.value)} placeholder="410014" /></label>
        </div>

        {ctx.regime === 'simples' && ctx.regApIBSCBSSN !== '1' && !ctx.cClassTribForcado && (
          <div className="note info" style={{ marginTop: 10, fontSize: 12 }}>
            <strong>Regime Simples Nacional (CRT 1 · DAS):</strong> sem opção de recolhimento por fora/híbrido, o campo <code className="mono">cClassTrib</code> permanece sem preenchimento silencioso de <code className="mono">000001</code> (trava <b>DEP-6</b>). Se aplicável, selecione uma das opções oficiais filtradas abaixo.
          </div>
        )}

        <div className="row" style={{ marginTop: 8, gap: 8 }}>
          {rec ? (
            <span className="badge blue tabular-nums">{rec.ncm} — {rec.desc.replace(/^[-–\s]+/, '').slice(0, 62)}</span>
          ) : <span className="badge red">sem NCM válido — o item de mercadoria seria rejeitado</span>}
          {(() => {
            const origBruto =
              audItemSelecionado?.ncmEscrituradoEntrada ||
              acertoItemAtivo?.ncmEscrituradoEntrada;
            const origDig = limparDigitosNcm(origBruto);
            if (!origDig) return null;
            const origFmt = formatarNcmComPontos(origDig);
            return (
              <span
                className="badge alta tabular-nums"
                title={audItemSelecionado?.saneamentoNcm?.orientacaoOperacional || 'Registro C100/C170 da entrada preservado imutável'}
              >
                🔒 NCM Entrada XML Imutável: {origFmt}
              </span>
            );
          })()}
          {ncmManual && (
            <button
              className="mini st-touch-target"
              type="button"
              onClick={() => {
                setNcmManual('');
                setNcmOriginalManual('');
              }}
              title="reverter para NCM automático via descrição"
            >
              limpar NCM manual (×)
            </button>
          )}
          {cls && cls.candidates[0] && cls.candidates[0].rec.ncm === rec?.ncm && (
            <span className="small muted tabular-nums">aderência {Math.round(cls.candidates[0].coverage * 100)}%</span>
          )}
          {cls && cls.candidates.length > 1 && !ncmManual && (
            <div className="chips">
              {cls.candidates.slice(0, 5).map((c) => (
                <button key={c.rec.d8} className="chip tabular-nums" type="button" onClick={() => setNcmManual(c.rec.ncm)}>{c.rec.ncm}</button>
              ))}
            </div>
          )}
        </div>

        {/* Feedback acessível para escolhas persistidas */}
        <div
          data-testid="feedback-escolha-parametrizar"
          role="status"
          aria-live="polite"
          className={feedbackAplicacaoDePara ? 'note info' : undefined}
          style={
            feedbackAplicacaoDePara
              ? {
                  marginTop: 10,
                  borderLeftColor: 'var(--accent-emerald)',
                  background: 'var(--accent-emerald-glow)',
                  color: 'var(--ink)',
                  fontSize: 12.5,
                  fontWeight: 600,
                }
              : {
                  position: 'absolute',
                  width: 1,
                  height: 1,
                  overflow: 'hidden',
                  clip: 'rect(0 0 0 0)',
                  whiteSpace: 'nowrap',
                }
          }
        >
          {feedbackAplicacaoDePara || ''}
        </div>

        {/* Sugestões Determinísticas Baseadas em Evidências Legais */}
        {sugestoesItemAtivo && sugestoesItemAtivo.candidatos.length > 0 && (
          <div
            data-testid="sugestoes-item-parametrizar"
            style={{
              marginTop: 14,
              padding: 12,
              borderRadius: 12,
              border: '1px solid var(--border-muted, var(--line))',
              borderLeft: '4px solid var(--accent-emerald)',
              background: 'var(--bg-surface-subtle, var(--bg))',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h4 style={{ margin: 0, fontSize: 13.5, color: 'var(--ink)' }}>
                  Sugestões Determinísticas Baseadas em Evidências Legais (Atividade &amp; Regime)
                </h4>
                <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--ink-2)' }}>
                  Cruzamento determinístico sobre NCM/Siscomex, Anexo IX PR, Tabela 5.2 SEFA/PR V27 e LC 214/2025 (zero IA).
                </p>
              </div>
              {sugestoesItemAtivo.conflitoNaturezaDetectado && (
                <span className="badge media" style={{ fontSize: 11, fontWeight: 700 }}>
                  ⚠️ Conflito de natureza/preparo detectado
                </span>
              )}
            </div>

            {sugestoesItemAtivo.conflitoNaturezaDetectado && sugestoesItemAtivo.motivoConflitoNatureza && (
              <div className="note atencao" style={{ margin: 0, fontSize: 12 }}>
                {sugestoesItemAtivo.motivoConflitoNatureza}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {sugestoesItemAtivo.candidatos.map((cand) => {
                const chaveSel = `${codigoProdutoAtivo || 'avulso'}-${cand.ncm}-${cand.rank}`;
                const selId = `${rawCenarioId}-ibs-${cand.ncm}-${cand.rank}`;
                const ncmPers = limparDigitosNcm(acertoItemAtivo?.ncmSaneadoSaida);
                const ehPersistido = Boolean(ncmPers && ncmPers === limparDigitosNcm(cand.ncm));
                const opcoesSelecionaveis = cand.opcoesIbsCbs.filter(
                  (o) => limparDigitosNcm(o.cClassTrib).length === 6
                );
                const opcoesInformativas = cand.opcoesIbsCbs.filter(
                  (o) => limparDigitosNcm(o.cClassTrib).length !== 6
                );
                const cClassSel = Object.hasOwn(opcoesIbsCbsItem, chaveSel)
                  ? opcoesIbsCbsItem[chaveSel]
                  : ehPersistido &&
                    acertoItemAtivo?.cClassTribSelecionado &&
                    opcoesSelecionaveis.some(
                      (o) => o.cClassTrib === acertoItemAtivo.cClassTribSelecionado
                    )
                  ? acertoItemAtivo.cClassTribSelecionado
                  : '';
                const opcaoObj = cClassSel
                  ? opcoesSelecionaveis.find((o) => o.cClassTrib === cClassSel)
                  : undefined;

                return (
                  <div
                    key={chaveSel}
                    style={{
                      borderRadius: 10,
                      padding: '10px 12px',
                      background: 'var(--bg-card)',
                      border: `1px solid ${
                        ehPersistido || cand.rank === 1
                          ? 'var(--border-accent, var(--accent-emerald))'
                          : 'var(--border-muted, var(--line))'
                      }`,
                      borderLeft: `4px solid ${
                        ehPersistido || cand.rank === 1
                          ? 'var(--accent-emerald)'
                          : 'var(--border-muted, var(--line))'
                      }`,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      flexWrap: 'wrap',
                      gap: 10,
                    }}
                  >
                    <div style={{ flex: '1 1 360px', minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <span
                          className="badge tabular-nums"
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '3px 7px',
                            borderRadius: 6,
                            background: cand.rank === 1 ? 'var(--accent-forest-deep)' : 'var(--bg-card-subtle)',
                            color: cand.rank === 1 ? 'var(--accent-emerald-bright, var(--ok))' : 'var(--ink)',
                          }}
                        >
                          #{cand.rank}
                        </span>
                        <span className="ncm-code mono tabular-nums" style={{ fontSize: 16 }}>
                          {cand.ncmFormatado || cand.ncm}
                        </span>
                        <span className="badge blue mono tabular-nums" style={{ fontSize: 11, fontWeight: 700 }}>
                          Aderência {cand.scoreAderencia}%
                        </span>
                        {cand.ponderacaoAtividadeAplicada && (
                          <span className="st-badge-norma" style={{ fontSize: 10.5 }}>
                            {cand.ponderacaoAtividadeAplicada}
                          </span>
                        )}
                      </div>

                      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)', marginTop: 4 }}>
                        {cand.descricaoOficialNcm}
                      </div>

                      <div
                        className="mono tabular-nums"
                        style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 11.5, color: 'var(--ink-2)', marginTop: 6 }}
                      >
                        <span>CEST: {cand.cestSugerido || '—'}</span>
                        <span>ST: {cand.statusStPr}</span>
                        <span>CFOP Saída: {cand.cfopSaidaSugerido}</span>
                        <span>CST/CSOSN: {cand.cstCsosnSaidaSugerido}</span>
                        <span>cBenef: {cand.cBenefSugerido || 'SEM_CBENEF'}</span>
                        <span>
                          ICMS-PR: {cand.aliquotaIcmsPrBase}%
                          {cand.fecopPct > 0 ? ` + ${cand.fecopPct}% FECOP` : ''}
                        </span>
                      </div>

                      {cand.evidenciaLegal.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                          {cand.evidenciaLegal.map((ev, i) => (
                            <span key={`${chaveSel}-ev-${i}`} className="st-badge-norma" style={{ fontSize: 10.5 }}>
                              {ev}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, minWidth: 230 }}>
                      {opcoesSelecionaveis.length > 0 && (
                        <div style={{ width: '100%', maxWidth: 320 }}>
                          <label htmlFor={selId} style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                            Opção IBS/CBS (LC 214/25 · DEP-6)
                          </label>
                          <select
                            id={selId}
                            className="st-touch-target"
                            value={cClassSel}
                            onChange={(e) =>
                              setOpcoesIbsCbsItem((prev) => ({ ...prev, [chaveSel]: e.target.value }))
                            }
                            style={{
                              width: '100%',
                              minHeight: '44px',
                              padding: '8px 10px',
                              borderRadius: 8,
                              border: '1px solid var(--border-muted, var(--line))',
                              background: 'var(--bg-surface-input, var(--bg))',
                              color: 'var(--ink)',
                              fontSize: 11.5,
                            }}
                          >
                            <option value="">A confirmar — manter pendente (DEP-6)</option>
                            {opcoesSelecionaveis.map((op) => (
                              <option key={`${op.cstIbsCbs}-${op.cClassTrib}`} value={op.cClassTrib}>
                                {op.cClassTrib} · CST {op.cstIbsCbs} · {op.descricao} ({op.reducaoPct}% red.)
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      {opcoesSelecionaveis.length === 0 && opcoesInformativas.length > 0 && (
                        <div className="small muted" style={{ maxWidth: 320, textAlign: 'right', fontSize: 11 }}>
                          {opcoesInformativas[0].descricao} (CST {opcoesInformativas[0].cstIbsCbs})
                        </div>
                      )}

                      <button
                        type="button"
                        className="st-btn-primary st-touch-target"
                        disabled={Boolean(salvandoChave)}
                        onClick={() => void handleAplicarEPersistirEscolha(cand, opcaoObj)}
                        style={{
                          minHeight: '44px',
                          minWidth: '44px',
                          padding: '8px 14px',
                          borderRadius: 10,
                          fontSize: 12.5,
                          fontWeight: 700,
                        }}
                      >
                        {salvandoChave ? 'Salvando...' : 'Aplicar e Persistir Escolha'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="tabs" style={{ marginBottom: 12 }}>
          <button className={`tab ${aba === 'xml' ? 'on' : ''}`} type="button" onClick={() => setAba('xml')}>
            Códigos e XML do documento
          </button>
          <button className={`tab tabular-nums ${aba === 'tabela' ? 'on' : ''}`} type="button" onClick={() => setAba('tabela')}>
            Tabela de campos (sua planilha) {erp ? `· ${erp.linhas}` : ''}
          </button>
          <span style={{ marginLeft: 'auto', alignSelf: 'center' }} className={erros ? 'badge red tabular-nums' : 'badge alta tabular-nums'}>
            {erros ? `${erros} bloqueante(s)` : 'sem bloqueantes'}
          </span>
          <button className="mini st-touch-target" style={{ alignSelf: 'center' }} type="button" onClick={() => copiar('xml', p!.maqueta)}>
            copiar XML {copiado === 'xml' && <span className="copia">copiado ✓</span>}
          </button>
        </div>

        <div style={{
          display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center',
          marginBottom: 14, padding: '10px 14px', background: 'var(--bg-surface-subtle)',
          borderRadius: 10, border: '1px solid var(--border-medium)'
        }}>
          <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--ink)' }}>Relatório para ERP:</span>
          <button
            type="button"
            className="st-btn-secondary st-touch-target"
            style={{ background: 'var(--accent-blue-subtle)', color: 'var(--accent-blue)', borderColor: 'rgba(59, 130, 246, 0.35)', fontWeight: 600, padding: '6px 14px' }}
            onClick={() => {
              setErroRelatorioErp(null);
              setRelatorioBloqueadoHardcoded(null);
              setModalRelatorio({ aberto: true, modo: 'resumido' });
              setFormatoModal('html');
            }}
            title="Gerar relatório de parametrização no modo resumido (somente campo e código correspondente)"
          >
            📋 Gerar Relatório ERP (Modo Resumido)
          </button>
          <button
            type="button"
            className="btn st-touch-target"
            style={{ fontWeight: 600, padding: '6px 14px' }}
            onClick={() => {
              setErroRelatorioErp(null);
              setRelatorioBloqueadoHardcoded(null);
              setModalRelatorio({ aberto: true, modo: 'detalhado' });
              setFormatoModal('html');
            }}
            title="Gerar laudo pericial no modo detalhado com citação legal completa (lei, dispositivo, artigo)"
          >
            ⚖️ Gerar Relatório ERP (Modo Detalhado com Citação Legal)
          </button>
        </div>
        <p className="small muted">{p.resumo}</p>

        {aba === 'xml' && (
          <>
            <h3>Conferências de schema e coerência fiscal</h3>
            {p.verificacoes.map((x, i) => (
              <div key={i} className={`verif ${x.nivel}`}>
                <span className="c mono">{x.campo}</span><span>{x.texto}</span>
              </div>
            ))}

            <h3>Códigos por grupo do XML</h3>
            {p.campos.map((b) => (
              <div key={b.grupo} style={{ marginBottom: 14 }}>
                <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
                  <b className="mono">{b.grupo}</b><span className="small muted">{b.quando}</span>
                </div>
                <div className="scroll" style={{ maxHeight: 'none', border: 'none' }}>
                  <table className="tb">
                    <thead><tr><th style={{ width: 172 }}>tag</th><th style={{ width: 170 }}>valor</th><th>por quê</th><th style={{ width: 112 }}>origem</th></tr></thead>
                    <tbody>
                      {b.campos.map((c, ci) => (
                        <tr key={`${b.tag}/${c.tag}/${ci}`}>
                          <td className="mono">{c.tag}{c.grupo !== b.tag && c.grupo !== b.grupo.split(' ')[0] ? <div className="small muted">em {c.grupo}</div> : null}</td>
                          <td className={`mono tabular-nums ${c.valor ? '' : 'muted'}`}>{c.valor || '— a preencher —'}</td>
                          <td className="small">{c.motivo}</td>
                          <td><span className={`selo ${FONTES[c.fonte] || 'selo-derivada'}`}>{c.fonte}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}

            <h3>Maqueta de XML</h3>
            <pre className="xmlpre">{p.maqueta}</pre>
            <p className="small muted">
              Maqueta de <b>estrutura</b> (tags e códigos), não um arquivo válido para transmissão: faltam
              assinatura, totalizadores e os valores que só o seu ERP tem. Use para configurar o mapeamento de
              campos no emissor e conferir contra o XSD da sua Autorizada.
            </p>
          </>
        )}

        {aba === 'tabela' && (
          erp ? (
            <>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <label className="field" style={{ minWidth: 260 }}>
                  <span>buscar na planilha “{erp.arquivo}”</span>
                  <input value={buscaTabela} onChange={(e) => setBuscaTabela(e.target.value)} placeholder="tag, descrição ou exemplo" />
                </label>
                <label className="check" style={{ minHeight: '44px', cursor: 'pointer' }}><input type="checkbox" checked={soOficial} onChange={(e) => setSoOficial(e.target.checked)} /> só linhas conferidas com tabela oficial</label>
                <span className="small muted tabular-nums">{linhasTabela.length} de {erp.linhas} linhas · sha256 {erp.sha256}</span>
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                {Object.entries(erp.contagens).map(([k, n]) => (
                  <span key={k} className={`selo tabular-nums selo-${SELO_CLASSE[k] || 'derivada'}`}>{k}: {Number(n).toLocaleString('pt-BR')}</span>
                ))}
              </div>
              <p className="small muted" style={{ marginTop: 6 }}>{erp.aviso}</p>
              <div className="scroll">
                <table className="tb">
                  <thead><tr><th>campo / tag</th><th>descrição</th><th>tipo</th><th>tam.</th><th>exemplo</th><th>fonte</th><th>selo</th></tr></thead>
                  <tbody>
                    {linhasTabela.slice(0, 250).map((i, k) => (
                      <tr key={k}>
                        <td className="mono tabular-nums">{i.tag}</td>
                        <td className="small">{i.desc}</td>
                        <td className="small muted">{i.tipo}</td>
                        <td className="small mono tabular-nums">{i.tam}</td>
                        <td className="mono small tabular-nums">{i.ex}</td>
                        <td className="small muted mono">{i.fonte}</td>
                        <td><span className={`selo selo-${i.selo === 'oficial' ? 'oficial' : i.selo === 'duvidoso' ? 'duvidoso' : i.selo === 'inferido' ? 'inferido' : 'derivada'}`} title={i.nota}>{i.selo}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {linhasTabela.length > 250 && <p className="small muted tabular-nums">mostrando 250 de {linhasTabela.length} — refine a busca.</p>}
            </>
          ) : (
            <p className="hint">Tabela de campos não publicada. Rode <code className="mono">python3 scripts/baixar_erp.py</code> (lê o CSV em data/raw/erp) e <code className="mono">npm run dados</code>.</p>
          )
        )}
      </div>

      {ctx.cClassTribForcado && reforma?.disponivel && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>O que a tabela oficial diz sobre o código digitado</h3>
          {buscarClassificacoes(reforma, ctx.cClassTribForcado).map((c) => (
            <div key={c.c} className="note info" style={{ margin: 0 }}>
              <div className="t">{c.c} — CST {c.cst} · {c.cn}</div>
              <div className="x">{c.d}</div>
              <div className="src">tratamento: {c.tt || '—'} · alíquota: {c.ta || '—'} · documentos: {(c.df || []).join(' ') || '—'}</div>
            </div>
          ))}
          {buscarClassificacoes(reforma, ctx.cClassTribForcado).length === 0 && (
            <div className="note critico" style={{ margin: 0 }}>
              <div className="t">{ctx.cClassTribForcado} não consta na tabela oficial vigente</div>
              <div className="x">Emitir com código fora da base leva a rejeição. Consulte a aba “Reforma (IBS/CBS/IS)”.</div>
            </div>
          )}
        </div>
      )}

      {relatorioDeParaErp && relatorioDeParaErp.itens.length > 0 && (
        <PainelDeParaFiscal
          relatorio={relatorioDeParaErp}
          titulo="Painel De-Para de Conformidade — Parametrização ERP (Saída)"
          onExportar={handleExportarDeParaErp}
          exportandoFormato={exportandoDeParaFormato}
          erroExportacao={erroExportacaoDePara}
          onAcaoItem={handleAplicarParametrizacaoDePara}
          labelAcaoItem="Aplicar Parametrização Corrigida"
          acertosPersistidos={acertosEfetivosPorChave}
          salvandoItemChave={salvandoChave}
          onEscolherSugestao={handleEscolherSugestaoPainelDePara}
          onConfirmarCamposGranulares={handleConfirmarCamposGranularesPainelDePara}
          onReverterAcerto={handleReverterSugestaoPainelDePara}
        />
      )}

      {modalRelatorio.aberto && (() => {
        const itemLoteSelModal =
          itemLoteAtivo !== null ? loteItensEfetivos[itemLoteAtivo] : loteItensEfetivos[0];
        const audAtivo =
          (itemLoteAtivo !== null
            ? loteItensEfetivos[itemLoteAtivo]?.itemAuditado || loteAuditados[itemLoteAtivo]
            : loteItensEfetivos[0]?.itemAuditado || loteAuditados[0]);
        const vinculoItemAtivo = resolverVinculoItemLoteAtivo({
          textoAtivo: texto,
          ncmAtivo: ncmManual || (itemLoteSelModal ? '' : rec?.d8 || ''),
          itemLoteSelecionado: itemLoteSelModal,
          audItemSelecionado: audAtivo,
        });
        const custoCpc16Ativo = vinculoItemAtivo.custoCpc16;
        const saneamentoNcmAtivo = vinculoItemAtivo.saneamentoNcm;
        const rastreabilidadeErp = resolverRastreabilidadeSnapshot({
          mode: 'deterministico-local',
          snapshotSha256: ds?.meta?.versao || erp?.sha256 || 'N/A',
          normasVigentes: [
            ...DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
            ...(ds?.meta?.ncm_ato && !DEFAULT_NORMAS_VIGENTES_SANEAMENTO.some((n) => n.includes(ds.meta.ncm_ato))
              ? [ds.meta.ncm_ato]
              : []),
          ],
        });
        const payloadRelatorio = extrairPayloadErp(
          ctx,
          rec,
          p,
          texto,
          empresaAtiva?.razaoSocial,
          custoCpc16Ativo,
          saneamentoNcmAtivo,
          rastreabilidadeErp,
          acertoItemAtivo,
          acertosEfetivosPorChave
        );
        const relatorioHtml = modalRelatorio.modo === 'resumido'
          ? gerarRelatorioErpResumidoHtml(payloadRelatorio)
          : gerarRelatorioErpDetalhadoHtml(payloadRelatorio);
        const relatorioTxt = modalRelatorio.modo === 'resumido'
          ? gerarRelatorioErpResumidoTxt(payloadRelatorio)
          : gerarRelatorioErpDetalhadoTxt(payloadRelatorio);

        const copiarModal = async (conteudo: string) => {
          try {
            await navigator.clipboard.writeText(conteudo);
            setRelatorioCopiado('copiado ✓');
            setTimeout(() => setRelatorioCopiado(''), 2000);
          } catch {
            setRelatorioCopiado('use Ctrl+C');
            setTimeout(() => setRelatorioCopiado(''), 2000);
          }
        };

        const exportarRelatorioViaApi = async (
          format: 'html' | 'txt',
          acao: 'baixar' | 'abrir',
          opts?: { permitirSimulacaoHardcoded?: boolean }
        ) => {
          setExportandoRelatorio(true);
          setErroRelatorioErp(null);
          if (!opts?.permitirSimulacaoHardcoded) {
            setRelatorioBloqueadoHardcoded(null);
          }
          try {
            const res = await fetch('/api/parametrizacao-relatorio', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                payload: payloadRelatorio,
                mode: modalRelatorio.modo,
                format,
                asAttachment: true,
                permitirSimulacaoHardcoded: Boolean(opts?.permitirSimulacaoHardcoded),
              }),
            });

            if (res.status === 503) {
              const errData = await res.json().catch(() => null);
              if (errData?.codigo === 'RTC_HARDCODED_BLOQUEADO') {
                setRelatorioBloqueadoHardcoded({
                  mensagem: errData.error || 'Laudo oficial bloqueado: snapshot RFB/Reforma ausente ou corrompido.',
                  format,
                  acao,
                });
                return;
              }
              throw new Error(errData?.error || 'Serviço temporariamente indisponível (HTTP 503).');
            }

            if (!res.ok) {
              const errData = await res.json().catch(() => null);
              throw new Error(errData?.error || `Erro ao gerar relatório ERP (HTTP ${res.status}).`);
            }

            const conteudo = await res.text();
            setRelatorioBloqueadoHardcoded(null);
            if (acao === 'abrir') {
              abrirEmNovaAba(conteudo);
            } else {
              baixarArquivo(
                conteudo,
                `relatorio_erp_${modalRelatorio.modo}.${format}`,
                format === 'html' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8'
              );
            }
          } catch (err: any) {
            setErroRelatorioErp(err?.message || 'Falha ao exportar relatório de parametrização ERP.');
          } finally {
            setExportandoRelatorio(false);
          }
        };

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Relatório de Parametrização ERP"
            style={{
              position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
              background: 'rgba(14, 21, 17, 0.78)', backdropFilter: 'blur(4px)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              zIndex: 9999, padding: 16
            }}
          >
            <div style={{
              background: 'var(--bg-surface-card)', border: '1px solid var(--border-medium)', color: 'var(--ink)',
              borderRadius: 12, width: '100%', maxWidth: 960, maxHeight: '90vh',
              display: 'flex', flexDirection: 'column', boxShadow: '0 20px 48px rgba(0,0,0,0.45)', overflow: 'hidden'
            }}>
              <div style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '12px 20px', borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-surface-subtle)'
              }}>
                <div>
                  <strong style={{ fontSize: '1.05rem', color: 'var(--ink)', fontFamily: 'var(--font-display)' }}>
                    {modalRelatorio.modo === 'resumido'
                      ? 'Relatório ERP — Modo Resumido (Somente Campo e Código)'
                      : 'Laudo Pericial ERP — Modo Detalhado com Citação Legal'}
                  </strong>
                  <div style={{ fontSize: '0.8rem', color: 'var(--ink-2)' }}>
                    Contabilidade Portela (Desde 1970) · Codificação Parametrizada &amp; Reforma Tributária
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalRelatorio({ aberto: false, modo: 'resumido' })}
                  className="mini st-touch-target"
                  aria-label="Fechar relatório ERP"
                  style={{ minHeight: '44px', minWidth: '44px', fontSize: '1.1rem', fontWeight: 700 }}
                >
                  ×
                </button>
              </div>

              <div style={{
                display: 'flex', gap: 10, padding: '10px 20px', borderBottom: '1px solid var(--border-subtle)',
                alignItems: 'center', flexWrap: 'wrap', background: 'var(--bg-surface-card)'
              }}>
                <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--ink-2)' }}>Visualização:</span>
                <button
                  type="button"
                  className={`mini st-touch-target ${formatoModal === 'html' ? 'on' : ''}`}
                  style={{
                    background: formatoModal === 'html' ? 'var(--portela-brand-cta)' : 'var(--bg-surface-subtle)',
                    color: formatoModal === 'html' ? 'var(--portela-cta-ink)' : 'var(--ink)',
                    borderColor: formatoModal === 'html' ? 'var(--portela-brand-cta)' : 'var(--border-medium)',
                  }}
                  onClick={() => setFormatoModal('html')}
                >
                  Formatada (HTML)
                </button>
                <button
                  type="button"
                  className={`mini st-touch-target ${formatoModal === 'txt' ? 'on' : ''}`}
                  style={{
                    background: formatoModal === 'txt' ? 'var(--portela-brand-cta)' : 'var(--bg-surface-subtle)',
                    color: formatoModal === 'txt' ? 'var(--portela-cta-ink)' : 'var(--ink)',
                    borderColor: formatoModal === 'txt' ? 'var(--portela-brand-cta)' : 'var(--border-medium)',
                  }}
                  onClick={() => setFormatoModal('txt')}
                >
                  Texto Puro (TXT)
                </button>

                <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="mini st-touch-target"
                    disabled={exportandoRelatorio}
                    onClick={() => void exportarRelatorioViaApi('html', 'abrir')}
                  >
                    {exportandoRelatorio ? 'Gerando...' : '↗ Abrir em Nova Aba / Imprimir'}
                  </button>
                  <button
                    type="button"
                    className="mini st-touch-target"
                    disabled={exportandoRelatorio}
                    onClick={() => void exportarRelatorioViaApi('html', 'baixar')}
                    style={{ background: 'var(--accent-blue-subtle)', color: 'var(--accent-blue)', borderColor: 'rgba(59, 130, 246, 0.35)' }}
                  >
                    {exportandoRelatorio ? 'Gerando...' : '⬇ Baixar HTML'}
                  </button>
                  <button
                    type="button"
                    className="mini st-touch-target"
                    disabled={exportandoRelatorio}
                    onClick={() => void exportarRelatorioViaApi('txt', 'baixar')}
                    style={{ background: 'var(--accent-emerald-glow)', color: 'var(--ok)', borderColor: 'var(--border-emerald-glow)' }}
                  >
                    {exportandoRelatorio ? 'Gerando...' : '⬇ Baixar TXT'}
                  </button>
                  <button
                    type="button"
                    className="mini st-touch-target"
                    onClick={() => copiarModal(formatoModal === 'html' ? relatorioHtml : relatorioTxt)}
                  >
                    Copiar {relatorioCopiado ? '✓' : ''}
                  </button>
                </div>
              </div>

              {relatorioBloqueadoHardcoded && (
                <div
                  role="alert"
                  aria-live="polite"
                  style={{
                    margin: '12px 20px 0',
                    padding: '12px 14px',
                    borderRadius: 8,
                    background: 'var(--accent-crimson-subtle)',
                    border: '1.5px solid var(--border-crimson)',
                    color: 'var(--ink)',
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ fontWeight: 700, color: 'var(--bad)', marginBottom: 4 }}>
                    ⛔ Laudo Oficial Bloqueado (HTTP 503 — RTC_HARDCODED_BLOQUEADO)
                  </div>
                  <div style={{ marginBottom: 10 }}>
                    {relatorioBloqueadoHardcoded.mensagem}
                  </div>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-2)' }}>
                      Sincronize via <b>npm run rfb:refresh</b> ou gere um rascunho explícito abaixo:
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void exportarRelatorioViaApi(
                          relatorioBloqueadoHardcoded.format,
                          relatorioBloqueadoHardcoded.acao,
                          { permitirSimulacaoHardcoded: true }
                        )
                      }
                      disabled={exportandoRelatorio}
                      className="btn-secundario st-touch-target"
                      style={{
                        minHeight: '44px',
                        padding: '6px 14px',
                        borderColor: 'var(--accent-amber)',
                        color: 'var(--warn)',
                        fontWeight: 600,
                      }}
                    >
                      ⚠️ Gerar Rascunho Não Oficial (Hardcoded)
                    </button>
                  </div>
                </div>
              )}

              {erroRelatorioErp && !relatorioBloqueadoHardcoded && (
                <div
                  className="note error"
                  role="alert"
                  aria-live="polite"
                  style={{ margin: '12px 20px 0' }}
                >
                  {erroRelatorioErp}
                </div>
              )}

              <div style={{ flex: 1, overflow: 'auto', padding: 20, background: 'var(--bg-app)' }}>
                {formatoModal === 'html' ? (
                  <iframe
                    title="Pré-visualização do Relatório"
                    srcDoc={relatorioHtml}
                    style={{ width: '100%', height: '550px', border: '1px solid var(--border-medium)', background: '#ffffff', borderRadius: 6 }}
                  />
                ) : (
                  <pre
                    className="tabular-nums"
                    style={{
                      background: 'var(--bg-surface-input)',
                      color: 'var(--on-surface)',
                      padding: 16,
                      borderRadius: 6,
                      border: '1px solid var(--border-medium)',
                      fontFamily: 'var(--font-mono)',
                      fontSize: '0.85rem',
                      whiteSpace: 'pre-wrap',
                      maxHeight: '550px',
                      overflow: 'auto',
                    }}
                  >
                    {relatorioTxt}
                  </pre>
                )}
              </div>

              <div style={{ padding: '10px 20px', borderTop: '1px solid var(--border-subtle)', background: 'var(--bg-surface-subtle)', textAlign: 'right' }}>
                <button
                  type="button"
                  onClick={() => setModalRelatorio({ aberto: false, modo: 'resumido' })}
                  className="mini st-touch-target"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      <div style={{ marginTop: 14 }}>
        <ProgressiveSection
          id="sec-parametrizar-normas"
          title="Fundamentação Normativa DF-e"
          subtitle="Base legal para leiaute XML, cClassTrib e regras de parametrização"
          minLevel="senior"
          currentLevel={nivel}
          defaultExpanded={isSenior}
          onDemandTriggerLabel="Exibir Fundamentação Normativa DF-e"
          badge={<span className="badge amber" style={{ fontSize: '10px' }}>Nível Sênior</span>}
        >
          <LegalCitationBlock
            title="Normas de Parametrização ERP"
            citations={citacoesNormativas}
            currentLevel={nivel}
            defaultCollapsed={false}
          />
        </ProgressiveSection>
      </div>
    </>
  );
}
