'use client';

import React, { useEffect, useState } from 'react';
import { Dataset, ErpTabela, Record8 } from '@/lib/data';
import { XmlCtx, XmlParam } from '@/lib/xml';
import type { ParametrizacaoItemInput } from '@/lib/extrator-nfe-types';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import type { DecisaoSaneamentoProduto } from '@/lib/types/persistencia-fiscal';
import {
  gerarRelatorioErpDetalhadoHtml,
  gerarRelatorioErpDetalhadoTxt,
  gerarRelatorioErpResumidoHtml,
  gerarRelatorioErpResumidoTxt,
} from '@/lib/relatorio-erp';
import {
  DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
  abrirEmNovaAba,
  baixarArquivo,
  extrairPayloadErp,
  resolverRastreabilidadeSnapshot,
  resolverVinculoItemLoteAtivo,
} from './parametrizar-helpers';

export interface ParametrizarModalRelatorioProps {
  aberto: boolean;
  modo: 'resumido' | 'detalhado';
  onFechar: () => void;
  ctx: XmlCtx;
  rec: Record8 | null;
  p: XmlParam;
  ds: Dataset;
  erp: ErpTabela | null;
  texto: string;
  ncmManual: string;
  empresaRazaoSocial?: string;
  loteItensEfetivos: ParametrizacaoItemInput[];
  loteAuditados: ItemFiscalAuditado[];
  itemLoteAtivo: number | null;
  acertoItemAtivo?: DecisaoSaneamentoProduto;
  acertosEfetivosPorChave: Record<string, DecisaoSaneamentoProduto>;
}

export default function ParametrizarModalRelatorio({
  aberto,
  modo,
  onFechar,
  ctx,
  rec,
  p,
  ds,
  erp,
  texto,
  ncmManual,
  empresaRazaoSocial,
  loteItensEfetivos,
  loteAuditados,
  itemLoteAtivo,
  acertoItemAtivo,
  acertosEfetivosPorChave,
}: ParametrizarModalRelatorioProps) {
  const [formatoModal, setFormatoModal] = useState<'html' | 'txt'>('html');
  const [relatorioCopiado, setRelatorioCopiado] = useState('');
  const [exportandoRelatorio, setExportandoRelatorio] = useState(false);
  const [erroRelatorioErp, setErroRelatorioErp] = useState<string | null>(null);
  const [relatorioBloqueadoHardcoded, setRelatorioBloqueadoHardcoded] = useState<{
    mensagem: string;
    format: 'html' | 'txt';
    acao: 'baixar' | 'abrir';
  } | null>(null);

  useEffect(() => {
    if (aberto) {
      setFormatoModal('html');
      setErroRelatorioErp(null);
      setRelatorioBloqueadoHardcoded(null);
    }
  }, [aberto, modo]);

  useEffect(() => {
    if (!aberto || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onFechar();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [aberto, onFechar]);

  if (!aberto) return null;

  const itemLoteSelModal =
    itemLoteAtivo !== null ? loteItensEfetivos[itemLoteAtivo] : loteItensEfetivos[0];
  const audAtivo =
    itemLoteAtivo !== null
      ? loteItensEfetivos[itemLoteAtivo]?.itemAuditado || loteAuditados[itemLoteAtivo]
      : loteItensEfetivos[0]?.itemAuditado || loteAuditados[0];
  const vinculoItemAtivo = resolverVinculoItemLoteAtivo({
    textoAtivo: texto,
    ncmAtivo: ncmManual || (itemLoteSelModal ? '' : rec?.d8 || ''),
    itemLoteSelecionado: itemLoteSelModal,
    audItemSelecionado: audAtivo,
  });
  const rastreabilidadeErp = resolverRastreabilidadeSnapshot({
    mode: 'deterministico-local',
    snapshotSha256: ds.meta?.versao || erp?.sha256 || 'N/A',
    normasVigentes: [
      ...DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
      ...(ds.meta?.ncm_ato && !DEFAULT_NORMAS_VIGENTES_SANEAMENTO.some((n) => n.includes(ds.meta.ncm_ato))
        ? [ds.meta.ncm_ato]
        : []),
    ],
  });
  const payloadRelatorio = extrairPayloadErp(
    ctx,
    rec,
    p,
    texto,
    empresaRazaoSocial,
    vinculoItemAtivo.custoCpc16,
    vinculoItemAtivo.saneamentoNcm,
    rastreabilidadeErp,
    acertoItemAtivo,
    acertosEfetivosPorChave
  );
  const relatorioHtml =
    modo === 'resumido'
      ? gerarRelatorioErpResumidoHtml(payloadRelatorio)
      : gerarRelatorioErpDetalhadoHtml(payloadRelatorio);
  const relatorioTxt =
    modo === 'resumido'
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
          mode: modo,
          format,
          asAttachment: true,
          permitirSimulacaoHardcoded: Boolean(opts?.permitirSimulacaoHardcoded),
        }),
      });

      if (res.status === 503) {
        const errData = await res.json().catch(() => null);
        if (errData?.codigo === 'RTC_HARDCODED_BLOQUEADO') {
          setRelatorioBloqueadoHardcoded({
            mensagem:
              errData.error || 'Laudo oficial bloqueado: snapshot RFB/Reforma ausente ou corrompido.',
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
          `relatorio_erp_${modo}.${format}`,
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
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(14, 21, 17, 0.78)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        padding: 16,
      }}
    >
      <div
        style={{
          background: 'var(--bg-surface-card)',
          border: '1px solid var(--border-medium)',
          color: 'var(--ink)',
          borderRadius: 12,
          width: '100%',
          maxWidth: 960,
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 20px 48px rgba(0,0,0,0.45)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '12px 20px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface-subtle)',
          }}
        >
          <div>
            <strong style={{ fontSize: '1.05rem', color: 'var(--ink)', fontFamily: 'var(--font-display)' }}>
              {modo === 'resumido'
                ? 'Relatório ERP — Modo Resumido (Somente Campo e Código)'
                : 'Laudo Pericial ERP — Modo Detalhado com Citação Legal'}
            </strong>
            <div style={{ fontSize: '0.8rem', color: 'var(--ink-2)' }}>
              Contabilidade Portela (Desde 1970) · Codificação Parametrizada &amp; Reforma Tributária
            </div>
          </div>
          <button
            type="button"
            onClick={onFechar}
            className="mini st-touch-target"
            aria-label="Fechar relatório ERP"
            style={{ minHeight: '44px', minWidth: '44px', fontSize: '1.1rem', fontWeight: 700 }}
          >
            ×
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            gap: 10,
            padding: '10px 20px',
            borderBottom: '1px solid var(--border-subtle)',
            alignItems: 'center',
            flexWrap: 'wrap',
            background: 'var(--bg-surface-card)',
          }}
        >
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
            onClick={onFechar}
            className="mini st-touch-target"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
