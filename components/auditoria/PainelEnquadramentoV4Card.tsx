'use client';

import React, { useId, useMemo, useState } from 'react';
import type { ExtractedInvoiceData, ExtractedItem } from '@/lib/extrator-nfe-types';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import type { StatusExtincaoDebitoFornecedor } from '@/lib/fiscal/credito-tributario';
import {
  enquadrarOperacaoTrivalente,
} from '@/lib/fiscal/enquadramento-trivalente';
import {
  avaliarConformidadeTecnicaXml,
  type TabelaOficialReformaLookup,
} from '@/lib/fiscal/conformidade-tecnica-xml';
import { avaliarCicloCreditoPorTributo } from '@/lib/fiscal/ciclo-credito';
import type {
  EvidenciaMinima,
  NivelCoberturaRegra,
  StatusConformidadeTecnicaXml,
  StatusDecisaoTrivalente,
  TributoCicloCredito,
} from '@/lib/types/enquadramento-trivalente';

export const PORTELA_DECISAO_V4_PARAMETRIZAR_KEY = 'portela_decisao_v4_parametrizar';

export interface ContextoDecisaoV4Parametrizacao {
  status: StatusDecisaoTrivalente;
  cst: string | null;
  cClassTrib: string | null;
  reducaoPct: number;
  nivelCobertura: NivelCoberturaRegra;
  predicadosPendentes: Array<{
    atributo: string;
    evidenciaMinima: EvidenciaMinima;
    perguntaSugerida: string;
  }>;
  motivoFinal: string;
  contextoHash: string;
  codigoProduto: string;
  descricao: string;
  ncm: string;
  statusTecnicoXml?: StatusConformidadeTecnicaXml;
  geradoEmIso: string;
}

export interface PainelEnquadramentoV4CardProps {
  invoice: ExtractedInvoiceData;
  itensAuditados?: ItemFiscalAuditado[];
  selectedIndices?: Set<number>;
  regimeAdquirente?: string;
  crtDestinatario?: '1' | '2' | '3' | '4';
  destinacaoPadrao?: 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado';
  destinacaoPorItem?: Record<
    string | number,
    'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado'
  >;
  statusExtincaoRtc?: StatusExtincaoDebitoFornecedor;
  reformaTabela?: TabelaOficialReformaLookup;
  onEnviarCaminho1Cpc16?: (
    itens: ExtractedItem[],
    contextoDecisaoV4?: ContextoDecisaoV4Parametrizacao
  ) => void;
  onEnviarCaminho2Erp?: (
    itens: ExtractedItem[],
    contextoDecisaoV4: ContextoDecisaoV4Parametrizacao
  ) => void;
}

const TRIBUTOS_ORDEM: TributoCicloCredito[] = ['ICMS', 'IPI', 'PIS_COFINS', 'IBS', 'CBS'];

function formatarBrl(valor: number): string {
  return (Number.isFinite(valor) ? valor : 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function normalizarRegimeParaMotorV4(regime?: string, crt?: '1' | '2' | '3' | '4'): string {
  const s = String(regime ?? '').toUpperCase();
  if (s.includes('HIBRIDO')) return 'SIMPLES_HIBRIDO';
  if (s.includes('SIMPLES') || crt === '1' || crt === '4') return 'SIMPLES_NACIONAL';
  if (s.includes('PRESUMIDO')) return 'LUCRO_PRESUMIDO';
  return 'LUCRO_REAL';
}

function inferirNaturezaOperacaoXml(invoice: ExtractedInvoiceData, item: ExtractedItem): string {
  const nat = String(invoice.identificacao?.naturezaOperacao ?? '').toUpperCase();
  const cfop = String(item.cfop ?? '').replace(/\D/g, '');
  const fin = String(invoice.identificacao?.finNFe ?? '');
  if (fin === '4' || nat.includes('DEVOLU')) return 'DEVOLUCAO';
  if (cfop.endsWith('910') || cfop.endsWith('911') || nat.includes('BONIF')) return 'BONIFICACAO';
  if (nat.includes('DOAC')) return 'DOACAO';
  if (cfop.startsWith('7') || nat.includes('EXPORT')) return 'EXPORTACAO';
  if (cfop.endsWith('915') || nat.includes('CONSERTO') || nat.includes('REPARO')) {
    return 'REMESSA_CONSERTO';
  }
  if (nat.includes('DEMONSTR')) return 'REMESSA_DEMONSTRACAO';
  return 'VENDA';
}

function mapearDestinacaoCiclo(
  dest?: 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado'
): 'revenda' | 'industrializacao' | 'insumo' | 'uso_consumo' | 'ativo_imobilizado' {
  if (dest === 'industrializacao') return 'industrializacao';
  if (dest === 'uso_consumo') return 'uso_consumo';
  if (dest === 'ativo_imobilizado') return 'ativo_imobilizado';
  return 'revenda';
}

function corBadgeStatusDecisao(status: StatusDecisaoTrivalente): string {
  if (status === 'AUTO') return 'green';
  if (status === 'CONDICIONADA') return 'amber';
  if (status === 'PROVISORIA_REGULAR') return 'blue';
  return 'red';
}

function corBadgeConformidadeXml(status: StatusConformidadeTecnicaXml): string {
  if (status === 'CONFORME_TECNICO') return 'green';
  if (status === 'ALERTA_TRANSICAO') return 'amber';
  if (status === 'INSUFICIENTE_ANALISE') return 'grey';
  return 'red';
}

export default function PainelEnquadramentoV4Card({
  invoice,
  itensAuditados = [],
  selectedIndices,
  regimeAdquirente = 'Regime Regular',
  crtDestinatario = '3',
  destinacaoPadrao = 'comercializacao',
  destinacaoPorItem = {},
  statusExtincaoRtc = 'EXTINTO_SPLIT',
  reformaTabela,
  onEnviarCaminho1Cpc16,
  onEnviarCaminho2Erp,
}: PainelEnquadramentoV4CardProps) {
  // TODOS OS HOOKS NO TOPO ABSOLUTO (scripts/hookcheck.mjs)
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [itemIndiceAtivo, setItemIndiceAtivo] = useState<number>(0);
  const [detalhesAbertos, setDetalhesAbertos] = useState<boolean>(false);
  const [avisoSaida, setAvisoSaida] = useState<string>('');

  const itensDisponiveis = useMemo(() => invoice?.itens || [], [invoice]);

  const itemAtivo = useMemo<ExtractedItem | null>(() => {
    if (itensDisponiveis.length === 0) return null;
    const porIdx = itensDisponiveis[itemIndiceAtivo];
    if (porIdx) return porIdx;
    return itensDisponiveis[0];
  }, [itensDisponiveis, itemIndiceAtivo]);

  const auditadoCorrespondente = useMemo<ItemFiscalAuditado | undefined>(() => {
    if (!itemAtivo) return undefined;
    return itensAuditados.find(
      (a) => a.nItem === itemAtivo.index || a.cProd === itemAtivo.cProd
    );
  }, [itemAtivo, itensAuditados]);

  const dataFato = useMemo(() => {
    const raw = invoice?.identificacao?.dataEmissao || '';
    return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : '2027-01-15';
  }, [invoice?.identificacao?.dataEmissao]);

  const conformidadeXml = useMemo(() => {
    if (!itemAtivo) return null;
    if (auditadoCorrespondente?.conformidadeTecnicaXmlV4) {
      return auditadoCorrespondente.conformidadeTecnicaXmlV4;
    }
    const somaVProd = itensDisponiveis.reduce((acc, it) => acc + (Number(it.vProd) || 0), 0);
    const temTagsIbsCbs = Boolean(
      itemAtivo.tributos?.cstIbsCbs ||
        itemAtivo.tributos?.cClassTrib ||
        (itemAtivo.tributos?.vIBS ?? itemAtivo.tributos?.vIbs ?? 0) > 0 ||
        (itemAtivo.tributos?.vCBS ?? itemAtivo.tributos?.vCbs ?? 0) > 0
    );
    return avaliarConformidadeTecnicaXml(
      {
        chaveAcesso: invoice?.identificacao?.chaveAcesso,
        modeloDfe: invoice?.identificacao?.modelo || '55',
        dataEmissao: dataFato,
        cStat: invoice?.integridadeDocumental?.cStat,
        cstIbsCbs: itemAtivo.tributos?.cstIbsCbs,
        cClassTrib: itemAtivo.tributos?.cClassTrib,
        temTagsIbsCbs,
        totais:
          invoice?.resumoFinanceiro?.vProdTotal !== undefined
            ? {
                vProd: invoice.resumoFinanceiro.vProdTotal,
                somaItensVProd: Number(somaVProd.toFixed(2)),
              }
            : undefined,
      },
      reformaTabela ? { reformaTabela } : undefined
    );
  }, [itemAtivo, auditadoCorrespondente, itensDisponiveis, invoice, dataFato, reformaTabela]);

  const regimeNorm = useMemo(
    () => normalizarRegimeParaMotorV4(regimeAdquirente, crtDestinatario),
    [regimeAdquirente, crtDestinatario]
  );

  const enquadramentoV4 = useMemo(() => {
    if (!itemAtivo) return null;
    if (auditadoCorrespondente?.enquadramentoTrivalenteV4) {
      return auditadoCorrespondente.enquadramentoTrivalenteV4;
    }
    return enquadrarOperacaoTrivalente({
      ncm: itemAtivo.ncm || '',
      modeloDfe: invoice?.identificacao?.modelo || '55',
      naturezaOperacao: inferirNaturezaOperacaoXml(invoice, itemAtivo),
      dataFatoGerador: dataFato,
      jurisdicao: invoice?.destinatario?.uf || 'PR',
      regimeDestinatario: regimeNorm,
      // Jamais elevar tags XML declaradas pelo fornecedor para COMPROVADO
      atributos: {},
      politicaRisco: {
        permiteProvisoriaRegular: true,
        permiteProvisoriaEmParcial: true,
      },
    });
  }, [itemAtivo, auditadoCorrespondente, invoice, dataFato, regimeNorm]);

  const cicloCredito = useMemo(() => {
    if (!itemAtivo || !conformidadeXml) return null;
    if (auditadoCorrespondente?.cicloCreditoPorTributo) {
      return auditadoCorrespondente.cicloCreditoPorTributo;
    }
    const destItem =
      destinacaoPorItem[itemAtivo.index] ||
      destinacaoPorItem[itemAtivo.cProd] ||
      destinacaoPadrao;
    const nat = inferirNaturezaOperacaoXml(invoice, itemAtivo);
    const ano = Number(dataFato.slice(0, 4)) || 2027;
    const vIbs = Number(itemAtivo.tributos?.vIBS ?? itemAtivo.tributos?.vIbs ?? 0);
    const vCbs = Number(itemAtivo.tributos?.vCBS ?? itemAtivo.tributos?.vCbs ?? 0);

    return avaliarCicloCreditoPorTributo({
      regimeAdquirente: regimeNorm,
      crtAdquirente: crtDestinatario,
      simplesHibrido: regimeNorm === 'SIMPLES_HIBRIDO',
      destinacao: mapearDestinacaoCiclo(destItem),
      operacaoDoacao: nat === 'DOACAO',
      anoFatoGerador: ano,
      documentoValidadoTecnicamente:
        conformidadeXml.statusTecnico !== 'INCONSISTENCIA_TECNICA_XML',
      debitoFornecedorExtintoSplitOuRad:
        statusExtincaoRtc === 'EXTINTO_SPLIT' || statusExtincaoRtc === 'EXTINTO_PAGAMENTO',
      valorMercadoriaOuOperacao: itemAtivo.vProd,
      valoresFornecedorXml: {
        icms: {
          cstOuCsosn: itemAtivo.tributos?.cstIcms || itemAtivo.tributos?.csosn,
          valor: Number(itemAtivo.tributos?.vICMS ?? 0),
        },
        ipi: {
          cst: itemAtivo.tributos?.cstIpi,
          valor: Number(itemAtivo.tributos?.vIPI ?? 0),
        },
        pisCofins: {
          cst: itemAtivo.tributos?.cstPis || itemAtivo.tributos?.cstCofins,
          valor: Number((itemAtivo.tributos?.vPIS ?? 0) + (itemAtivo.tributos?.vCOFINS ?? 0)),
        },
        ibs: {
          cst: itemAtivo.tributos?.cstIbsCbs,
          cClassTrib: itemAtivo.tributos?.cClassTrib,
          valor: vIbs,
        },
        cbs: {
          cst: itemAtivo.tributos?.cstIbsCbs,
          cClassTrib: itemAtivo.tributos?.cClassTrib,
          valor: vCbs,
        },
      },
      timestampIso: `${dataFato}T12:00:00Z`,
    });
  }, [
    itemAtivo,
    conformidadeXml,
    auditadoCorrespondente,
    destinacaoPorItem,
    destinacaoPadrao,
    invoice,
    dataFato,
    regimeNorm,
    crtDestinatario,
    statusExtincaoRtc,
  ]);

  const contextoSaidaV4 = useMemo<ContextoDecisaoV4Parametrizacao | null>(() => {
    if (!itemAtivo || !enquadramentoV4) return null;
    // DEP-6: nao propagar 000001 como definitivo se houver pendencia ou status nao AUTO
    const podeDefinirCodigo = enquadramentoV4.status === 'AUTO';
    return {
      status: enquadramentoV4.status,
      cst: podeDefinirCodigo ? enquadramentoV4.cst : null,
      cClassTrib: podeDefinirCodigo ? enquadramentoV4.cClassTrib : null,
      reducaoPct: enquadramentoV4.reducaoPct,
      nivelCobertura: enquadramentoV4.nivelCobertura,
      predicadosPendentes: enquadramentoV4.predicadosPendentes.map((p) => ({
        atributo: p.atributo,
        evidenciaMinima: p.evidenciaMinima,
        perguntaSugerida: p.perguntaSugerida,
      })),
      motivoFinal: enquadramentoV4.motivoFinal,
      contextoHash: enquadramentoV4.contextoHash,
      codigoProduto: itemAtivo.cProd || `ITEM-${itemAtivo.index}`,
      descricao: itemAtivo.xProd || '',
      ncm: itemAtivo.ncm || '',
      statusTecnicoXml: conformidadeXml?.statusTecnico,
      geradoEmIso: new Date().toISOString(),
    };
  }, [itemAtivo, enquadramentoV4, conformidadeXml]);

  const itensSelecionadosSaida = useMemo(() => {
    if (!selectedIndices || selectedIndices.size === 0) {
      return itemAtivo ? [itemAtivo] : itensDisponiveis;
    }
    const filtrados = itensDisponiveis.filter((it) => selectedIndices.has(it.index));
    return filtrados.length > 0 ? filtrados : itemAtivo ? [itemAtivo] : [];
  }, [itensDisponiveis, selectedIndices, itemAtivo]);

  if (!itemAtivo || !conformidadeXml || !enquadramentoV4 || !cicloCredito || !contextoSaidaV4) {
    return null;
  }

  const detalhesPanelId = `${baseId}-hipoteses-v4`;
  const selectItemId = `${baseId}-select-item-v4`;

  const handleCaminho1 = () => {
    setAvisoSaida(
      `Caminho 1 · Custo CPC 16 acionado para ${itensSelecionadosSaida.length} item(ns) (${enquadramentoV4.status}).`
    );
    onEnviarCaminho1Cpc16?.(itensSelecionadosSaida, contextoSaidaV4);
  };

  const handleCaminho2 = () => {
    try {
      sessionStorage.setItem(PORTELA_DECISAO_V4_PARAMETRIZAR_KEY, JSON.stringify(contextoSaidaV4));
    } catch {
      /* fallback quando sessionStorage indisponivel */
    }
    setAvisoSaida(
      `Caminho 2 · Códigos para ERP propagados com status ${enquadramentoV4.status}${
        enquadramentoV4.predicadosPendentes.length > 0
          ? ' (com trava documental na Aba 4)'
          : ''
      }.`
    );
    onEnviarCaminho2Erp?.(itensSelecionadosSaida, contextoSaidaV4);
  };

  return (
    <section
      className="card"
      data-testid="painel-enquadramento-v4-card"
      aria-label="Enquadramento Trivalente v4 e Separação Técnico × Jurídico"
      style={{
        marginTop: 16,
        marginBottom: 16,
        border: '1px solid var(--border-medium)',
        padding: 16,
      }}
    >
      {/* CABEÇALHO + BADGE TÉCNICO INDEPENDENTE */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 12,
          paddingBottom: 12,
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="st-context-code">MOTOR v4 · FLUXO A</span>
            <h3 style={{ margin: 0, fontSize: 16, color: 'var(--ink)' }}>
              Enquadramento Trivalente, Conformidade Técnica XML &amp; Ciclo do Crédito
            </h3>
          </div>
          <p className="hint" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
            Separação rigorosa entre o que o fornecedor declarou no XML, o enquadramento jurídico do destinatário (Lógica de Kleene V/F/U) e o estágio de apropriação de cada tributo.
          </p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span
              data-testid="badge-conformidade-tecnica-xml"
              className={`badge mono ${corBadgeConformidadeXml(conformidadeXml.statusTecnico)}`}
            >
              XML: {conformidadeXml.statusTecnico}
            </span>
            <span className="badge grey mono tabular-nums">{conformidadeXml.ntVersao}</span>
          </div>
          {conformidadeXml.chaveValidacao && (
            <span
              data-testid="status-dv-chave-44d"
              className="small mono tabular-nums"
              style={{
                color: conformidadeXml.chaveValidacao.valida ? 'var(--ok)' : 'var(--bad)',
              }}
            >
              {conformidadeXml.chaveValidacao.valida
                ? '✓ Chave 44d DV Módulo 11 válida'
                : `⛔ Chave 44d inválida: ${conformidadeXml.chaveValidacao.motivoErro}`}
            </span>
          )}
        </div>
      </div>

      {/* ACHADOS TÉCNICOS XML (EXIBIDOS SEM APAGAR O ENQUADRAMENTO JURÍDICO) */}
      {conformidadeXml.achados.length > 0 && (
        <div
          data-testid="lista-achados-tecnicos-xml"
          role="region"
          aria-label="Achados Técnicos do XML"
          className={`note ${
            conformidadeXml.statusTecnico === 'INCONSISTENCIA_TECNICA_XML' ? 'critico' : 'atencao'
          }`}
          style={{ marginTop: 12 }}
        >
          <div className="t">
            Validação Técnica Documental ({conformidadeXml.achados.length} achado(s) — análise jurídica preservada abaixo)
          </div>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12 }}>
            {conformidadeXml.achados.map((ach, idx) => (
              <li key={`${ach.codigo}-${idx}`}>
                <span className="mono">{ach.codigo}</span> [{ach.campo}]: {ach.mensagem}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* SELETOR DO ITEM INSPECTADO QUANDO HA MULTIPLOS ITENS */}
      {itensDisponiveis.length > 1 && (
        <div style={{ marginTop: 12, maxWidth: 480 }}>
          <label htmlFor={selectItemId} className="f">
            Item da NF-e em inspeção v4 ({itensDisponiveis.length} itens)
          </label>
          <select
            id={selectItemId}
            value={itemIndiceAtivo}
            onChange={(e) => setItemIndiceAtivo(Number(e.target.value))}
            style={{ minHeight: '44px' }}
          >
            {itensDisponiveis.map((it, idx) => (
              <option key={`${it.cProd}-${it.index}-${idx}`} value={idx}>
                #{it.index} · {it.cProd} — {it.xProd} (NCM {it.ncm})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* AS 3 DIMENSOES SEPARADAS VISUALMENTE */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
          gap: 12,
          marginTop: 14,
        }}
      >
        {/* DIMENSAO 1 — DECLARADO NO XML (FORNECEDOR) */}
        <div
          className="st-subcard"
          data-testid="dimensao-1-xml-fornecedor"
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13.5, color: 'var(--ink)' }}>
              1 · Declarado no XML (Fornecedor)
            </strong>
            <span className="badge amber mono" style={{ fontSize: 10.5 }}>
              DECLARADO (evidência operacional, não verdade jurídica)
            </span>
          </div>

          <div className="small" style={{ color: 'var(--ink-2)' }}>
            <b>{itemAtivo.cProd}</b> — {itemAtivo.xProd}
          </div>

          <div
            className="tabular-nums mono"
            style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 12 }}
          >
            <div>NCM XML: <b>{itemAtivo.ncm || '—'}</b></div>
            <div>CFOP XML: <b>{itemAtivo.cfop || '—'}</b></div>
            <div>
              ICMS: CST/CSOSN <b>{itemAtivo.tributos?.cstIcms || itemAtivo.tributos?.csosn || '—'}</b> ·{' '}
              {formatarBrl(Number(itemAtivo.tributos?.vICMS ?? 0))}
            </div>
            <div>
              IPI: CST <b>{itemAtivo.tributos?.cstIpi || '—'}</b> ·{' '}
              {formatarBrl(Number(itemAtivo.tributos?.vIPI ?? 0))}
            </div>
            <div>
              PIS/COFINS: CST <b>{itemAtivo.tributos?.cstPis || '—'}</b> ·{' '}
              {formatarBrl(Number((itemAtivo.tributos?.vPIS ?? 0) + (itemAtivo.tributos?.vCOFINS ?? 0)))}
            </div>
            <div>
              IBS/CBS XML:{' '}
              <b>
                {itemAtivo.tributos?.cstIbsCbs || '—'} / {itemAtivo.tributos?.cClassTrib || '—'}
              </b>
            </div>
            <div>
              vIBS XML: <b>{formatarBrl(Number(itemAtivo.tributos?.vIBS ?? itemAtivo.tributos?.vIbs ?? 0))}</b>
            </div>
            <div>
              vCBS XML: <b>{formatarBrl(Number(itemAtivo.tributos?.vCBS ?? itemAtivo.tributos?.vCbs ?? 0))}</b>
            </div>
          </div>
        </div>

        {/* DIMENSAO 2 — ENQUADRAMENTO DO DESTINATARIO (MOTOR TRIVALENTE V4) */}
        <div
          className="st-subcard"
          data-testid="dimensao-2-enquadramento-v4"
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13.5, color: 'var(--ink)' }}>
              2 · Enquadramento do Destinatário (Motor Trivalente v4)
            </strong>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <span
                data-testid="badge-status-enquadramento-v4"
                className={`badge mono ${corBadgeStatusDecisao(enquadramentoV4.status)}`}
              >
                {enquadramentoV4.status}
              </span>
              <span data-testid="badge-cobertura-v4" className="badge grey mono">
                Cobertura: {enquadramentoV4.nivelCobertura}
              </span>
            </div>
          </div>

          <div className="mono tabular-nums" style={{ fontSize: 12.5 }}>
            {enquadramentoV4.status === 'AUTO' ? (
              <span>
                Recomendado oficial: CST <b>{enquadramentoV4.cst}</b> · cClassTrib{' '}
                <b>{enquadramentoV4.cClassTrib}</b> (Redução {enquadramentoV4.reducaoPct}%)
              </span>
            ) : (
              <span>
                DEP-6 (sem atribuição definitiva automática): status <b>{enquadramentoV4.status}</b>
                {enquadramentoV4.cClassTrib
                  ? ` · Hipótese condicionada ${enquadramentoV4.cst}/${enquadramentoV4.cClassTrib} (-${enquadramentoV4.reducaoPct}%)`
                  : ' · A confirmar'}
              </span>
            )}
          </div>

          <p className="small muted" style={{ margin: 0 }}>
            {enquadramentoV4.motivoFinal}
          </p>

          <button
            type="button"
            data-testid="btn-toggle-hipoteses-v4"
            className="st-btn-secondary st-touch-target"
            aria-expanded={detalhesAbertos}
            aria-controls={detalhesPanelId}
            onClick={() => setDetalhesAbertos((v) => !v)}
            style={{ minHeight: '44px', padding: '6px 12px', fontSize: 12, alignSelf: 'flex-start' }}
          >
            {detalhesAbertos ? '▲ Ocultar' : '▼ Ver'} Hipóteses Descartadas ({enquadramentoV4.candidatosEliminados.length}) &amp; Pendências ({enquadramentoV4.predicadosPendentes.length})
          </button>

          <div
            id={detalhesPanelId}
            hidden={!detalhesAbertos}
            style={{ display: detalhesAbertos ? 'flex' : 'none', flexDirection: 'column', gap: 8, fontSize: 12 }}
          >
            {enquadramentoV4.predicadosPendentes.length > 0 && (
              <div>
                <strong>Predicados pendentes (evidência necessária):</strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {enquadramentoV4.predicadosPendentes.map((p, i) => (
                    <li key={`${p.predicadoId}-${i}`}>
                      <span className="mono">{p.atributo}</span> ({p.evidenciaMinima}): {p.perguntaSugerida}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {enquadramentoV4.candidatosEliminados.length > 0 && (
              <div>
                <strong>Hipóteses descartadas (1º F curto-circuito):</strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {enquadramentoV4.candidatosEliminados.map((cand) => (
                    <li key={cand.regraId}>
                      <span className="mono">{cand.cClassTrib}</span> ({cand.titulo}): {cand.motivo}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>

        {/* DIMENSAO 3 — CICLO DE VIDA DO CREDITO */}
        <div
          className="st-subcard"
          data-testid="dimensao-3-ciclo-credito"
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <strong style={{ fontSize: 13.5, color: 'var(--ink)' }}>
            3 · Ciclo de Vida do Crédito (5 Tributos)
          </strong>

          <div className="scroll">
            <table className="tb" style={{ fontSize: 11.5 }}>
              <thead>
                <tr>
                  <th>Tributo</th>
                  <th>Estágio</th>
                  <th className="num">Potencial</th>
                  <th className="num">A Apropriar (Art. 47)</th>
                  <th className="num">Apropriável (Art. 27)</th>
                </tr>
              </thead>
              <tbody>
                {TRIBUTOS_ORDEM.map((trib) => {
                  const dados = cicloCredito[trib];
                  const v3 = dados.visao3EstadoCredito;
                  return (
                    <tr key={trib}>
                      <td className="mono">{trib}</td>
                      <td className="mono">{v3.estado}</td>
                      <td className="num mono tabular-nums">{formatarBrl(v3.valorPotencial)}</td>
                      <td className="num mono tabular-nums">{formatarBrl(v3.valorAApropriarArt47)}</td>
                      <td className="num mono tabular-nums">{formatarBrl(v3.valorApropriavel)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* PACOTE DE SAIDA (2 CAMINHOS) */}
      <div
        style={{
          marginTop: 14,
          paddingTop: 12,
          borderTop: '1px solid var(--border-subtle)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div className="small muted">
          Pacote de Saída v4 ({itensSelecionadosSaida.length} item(ns)): contexto hash{' '}
          <span className="mono">{enquadramentoV4.contextoHash.slice(0, 12)}</span>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="btn-caminho1-cpc16"
            className="st-btn-secondary st-touch-target"
            onClick={handleCaminho1}
            style={{ minHeight: '44px', padding: '8px 14px' }}
          >
            Caminho 1 · Custo CPC 16 (Aba 3 Precificação)
          </button>

          <button
            type="button"
            data-testid="btn-caminho2-erp"
            className="st-btn-secondary st-touch-target"
            onClick={handleCaminho2}
            style={{ minHeight: '44px', padding: '8px 14px' }}
          >
            Caminho 2 · Códigos para ERP (Aba 4 Parametrização)
          </button>
        </div>
      </div>

      {avisoSaida && (
        <div role="status" aria-live="polite" className="small" style={{ marginTop: 8, color: 'var(--ok)' }}>
          {avisoSaida}
        </div>
      )}
    </section>
  );
}
