'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { DiagnosticoParametrizacao } from '@/lib/parametrizacao';
import {
  resolverDescricaoComercialItem,
  type ParametrizacaoItemInput,
} from '@/lib/extrator-nfe-types';
import type { ParametrizacaoLoteResult } from './parametrizar-helpers';

const ITENS_POR_PAGINA = 10;

export interface ParametrizarLoteCardProps {
  loteItensEfetivos: ParametrizacaoItemInput[];
  resultadoDiagnosticoLote: ParametrizacaoLoteResult | null;
  itemLoteAtivo: number | null;
  isSimplesTradicional?: boolean;
  onExportarCsv: () => void;
  onExportarJson: () => void;
  onLimparLote: () => void;
  onCarregarItem: (item: ParametrizacaoItemInput, idx: number) => void;
}

export default function ParametrizarLoteCard({
  loteItensEfetivos,
  resultadoDiagnosticoLote,
  itemLoteAtivo,
  isSimplesTradicional = false,
  onExportarCsv,
  onExportarJson,
  onLimparLote,
  onCarregarItem,
}: ParametrizarLoteCardProps) {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO (scripts/hookcheck.mjs)
  const [busca, setBusca] = useState('');
  const [pagina, setPagina] = useState(1);

  const linhasDiag = useMemo<Array<{ diag: DiagnosticoParametrizacao; idxOriginal: number }>>(() => {
    const base =
      resultadoDiagnosticoLote?.diagnosticos ||
      (loteItensEfetivos || []).map((it) => ({
        item: it,
        bloqueantes: [] as string[],
        alertas: [] as string[],
        conferido: true,
      }));
    const termo = busca.trim().toLowerCase();
    const termoNumerico = termo.replace(/\D/g, '');
    const isNcmQuery = !/[a-z]/i.test(termo) && termoNumerico.length >= 2;
    return base
      .map((diag, idxOriginal) => ({ diag, idxOriginal }))
      .filter(({ diag }) => {
        if (!termo) return true;
        const it = diag.item;
        const descCom = resolverDescricaoComercialItem(it.descricao, it.infAdProd);
        return (
          String(it.codigoProduto || '').toLowerCase().includes(termo) ||
          String(it.descricao || '').toLowerCase().includes(termo) ||
          String(it.infAdProd || '').toLowerCase().includes(termo) ||
          descCom.titulo.toLowerCase().includes(termo) ||
          (isNcmQuery && String(it.ncm || '').replace(/\D/g, '').includes(termoNumerico))
        );
      });
  }, [loteItensEfetivos, resultadoDiagnosticoLote, busca]);

  const totalPaginas = Math.max(1, Math.ceil(linhasDiag.length / ITENS_POR_PAGINA));
  const paginaSegura = Math.min(pagina, totalPaginas);

  useEffect(() => {
    if (pagina !== paginaSegura) {
      setPagina(paginaSegura);
    }
  }, [pagina, paginaSegura]);

  const linhasPagina = useMemo(() => {
    const ini = (paginaSegura - 1) * ITENS_POR_PAGINA;
    return linhasDiag.slice(ini, ini + ITENS_POR_PAGINA);
  }, [linhasDiag, paginaSegura]);

  if (!loteItensEfetivos || loteItensEfetivos.length === 0) return null;

  return (
    <div
      className="card"
      style={{
        marginBottom: 16,
        background: 'var(--bg-surface-subtle)',
        border: '1px solid var(--border-medium)',
        padding: '16px',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div>
          <h3 className="tabular-nums" style={{ margin: 0, fontSize: 16, color: 'var(--ink)' }}>
            📦 Itens Recebidos da Auditoria de Entrada (NF-e) — {loteItensEfetivos.length}{' '}
            {loteItensEfetivos.length === 1 ? 'item' : 'itens'}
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
                  background:
                    resultadoDiagnosticoLote.totalBloqueantes === 0
                      ? 'var(--accent-emerald-glow)'
                      : 'var(--accent-crimson-subtle)',
                  color:
                    resultadoDiagnosticoLote.totalBloqueantes === 0
                      ? 'var(--ok)'
                      : 'var(--bad)',
                  border: `1px solid ${
                    resultadoDiagnosticoLote.totalBloqueantes === 0
                      ? 'var(--border-emerald-glow)'
                      : 'var(--border-crimson-glow)'
                  }`,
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
            className="st-btn-secondary st-touch-target"
            onClick={onExportarCsv}
            style={{ fontWeight: 600, padding: '8px 14px', minHeight: '44px' }}
            title="Exportar parâmetros cadastrais dos itens em formato CSV"
          >
            📥 Exportar CSV
          </button>
          <button
            type="button"
            className="st-btn-secondary st-touch-target"
            onClick={onExportarJson}
            style={{
              background: 'var(--accent-blue-subtle)',
              color: 'var(--accent-blue)',
              borderColor: 'rgba(59, 130, 246, 0.35)',
              fontWeight: 600,
              padding: '8px 14px',
              minHeight: '44px',
            }}
            title="Exportar parâmetros em formato JSON para integração com ERP"
          >
            📥 Exportar JSON
          </button>
          <button
            type="button"
            className="mini st-touch-target"
            onClick={onLimparLote}
            style={{ color: 'var(--bad)', fontWeight: 600, padding: '6px 12px', minHeight: '44px' }}
            title="Remover itens importados da NF-e"
          >
            ✕ Limpar Lote
          </button>
        </div>
      </div>

      <div
        style={{
          marginTop: 12,
          display: 'flex',
          gap: 10,
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
        }}
      >
        <input
          type="search"
          data-testid="busca-lote-parametrizar"
          aria-label="Filtrar itens do lote por SKU, descrição ou NCM"
          placeholder="Filtrar SKU, descrição ou NCM..."
          value={busca}
          onChange={(e) => {
            setBusca(e.target.value);
            setPagina(1);
          }}
          style={{
            minHeight: '44px',
            flex: '1 1 280px',
            maxWidth: 420,
            padding: '8px 12px',
            borderRadius: 8,
            border: '1px solid var(--border-medium)',
            background: 'var(--bg-surface-input, var(--bg))',
            color: 'var(--ink)',
            fontSize: 12.5,
          }}
        />
        <span className="small muted tabular-nums">
          {linhasDiag.length} item(ns) · Página {paginaSegura} de {totalPaginas} ({ITENS_POR_PAGINA}/pág.)
        </span>
      </div>

      <div className="scroll" style={{ marginTop: 10, maxHeight: '420px' }}>
        <table className="tb" style={{ minWidth: 960, fontSize: 12 }}>
          <thead>
            <tr>
              <th style={{ width: 40, textAlign: 'center' }}>#</th>
              <th style={{ width: 100 }}>Cód. Prod</th>
              <th style={{ minWidth: 220 }}>Descrição Comercial</th>
              <th style={{ width: 95 }}>NCM</th>
              <th style={{ width: 130 }}>CFOP Entrada / Saída</th>
              <th style={{ width: 165 }}>cClassTrib / IBS-CBS</th>
              <th style={{ minWidth: 160 }}>Benefício Fiscal / Status</th>
              <th style={{ width: 100, textAlign: 'center' }}>Ação</th>
            </tr>
          </thead>
          <tbody>
            {linhasPagina.map(({ diag, idxOriginal }, rowIdx) => {
              const it = diag.item;
              const isAtivo = itemLoteAtivo === idxOriginal;
              const descCom = resolverDescricaoComercialItem(it.descricao, it.infAdProd);
              const cClassRaw = String(it.cClassTribSugerido || '').trim();
              const dep6Pendente =
                isSimplesTradicional ||
                !cClassRaw ||
                cClassRaw === 'A_CONFIRMAR' ||
                Boolean(it.itemAuditado?.tributacaoReforma?.enquadramentoPendente);

              return (
                <tr
                  key={idxOriginal}
                  style={{
                    background: isAtivo
                      ? 'var(--accent-blue-subtle)'
                      : rowIdx % 2 === 0
                        ? 'var(--bg-surface-card)'
                        : 'var(--bg-surface-subtle)',
                    cursor: 'pointer',
                  }}
                  onClick={() => onCarregarItem(it, idxOriginal)}
                >
                  <td className="tabular-nums" style={{ textAlign: 'center', fontWeight: 600 }}>
                    {idxOriginal + 1}
                  </td>
                  <td className="mono tabular-nums" style={{ fontWeight: 600 }}>
                    {it.codigoProduto}
                  </td>
                  <td
                    style={{
                      minWidth: 220,
                      maxWidth: 340,
                      whiteSpace: 'normal',
                      overflowWrap: 'anywhere',
                      wordBreak: 'break-word',
                    }}
                    title={descCom.subtituloAnTT ? `${descCom.titulo} (${descCom.subtituloAnTT})` : descCom.titulo}
                  >
                    <div>{descCom.titulo}</div>
                    {descCom.subtituloAnTT && (
                      <div className="small muted" style={{ fontSize: 10.5, marginTop: 2 }}>
                        ANTT: {descCom.subtituloAnTT}
                      </div>
                    )}
                  </td>
                  <td className="mono tabular-nums">{it.ncm}</td>
                  <td>
                    <span
                      className="badge tabular-nums"
                      style={{
                        background: 'var(--bg-surface-subtle)',
                        color: 'var(--ink)',
                        borderColor: 'var(--border-medium)',
                        fontSize: 10.5,
                      }}
                    >
                      {it.cfopEntradaSugerido} ➔ {it.cfopSaidaSugerido}
                    </span>
                  </td>
                  <td>
                    {it.itemAuditado?.tributacaoReforma?.requerConferenciaAnexoIX ? (
                      <span
                        className="badge media tabular-nums"
                        style={{ fontSize: 10.5 }}
                        title={
                          it.itemAuditado.tributacaoReforma.observacaoNormativa ||
                          'Posição 8432–8701: conferir subitem específico no Anexo IX da LC 214/2025'
                        }
                      >
                        {cClassRaw
                          ? `${cClassRaw} · Anexo IX LC 214 pendente`
                          : 'Anexo IX LC 214 pendente'}
                      </span>
                    ) : dep6Pendente ? (
                      <span
                        className="badge amber tabular-nums"
                        style={{ fontSize: 10.5, fontWeight: 650 }}
                        title={
                          isSimplesTradicional
                            ? 'DEP-6: Simples Nacional (CRT 1) não presume cClassTrib 000001 silenciosamente.'
                            : it.itemAuditado?.tributacaoReforma?.observacaoNormativa ||
                              'DEP-6: cClassTrib pendente de confirmação oficial.'
                        }
                      >
                        A confirmar (DEP-6)
                      </span>
                    ) : (
                      <span
                        className="badge tabular-nums"
                        style={{
                          background: 'var(--accent-emerald-glow)',
                          color: 'var(--ok)',
                          borderColor: 'var(--border-emerald-glow)',
                          fontSize: 10.5,
                        }}
                      >
                        {cClassRaw}{' '}
                        {it.reducaoIbsCbsPct > 0 ? `(-${it.reducaoIbsCbsPct}%)` : ''}
                      </span>
                    )}
                  </td>
                  <td>
                    {diag.bloqueantes.length > 0 ? (
                      <span className="badge baixa" style={{ fontSize: 10.5 }}>
                        ⛔ {diag.bloqueantes[0]}
                      </span>
                    ) : it.beneficioIcmsPr ? (
                      <span
                        className="badge"
                        style={{
                          background: 'var(--accent-amber-subtle)',
                          color: 'var(--warn)',
                          border: '1px solid rgba(245, 158, 11, 0.35)',
                          fontSize: 10.5,
                        }}
                        title={it.beneficioIcmsPr}
                      >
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
                        onCarregarItem(it, idxOriginal);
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

      {totalPaginas > 1 && (
        <div
          style={{
            marginTop: 10,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            className="st-btn-secondary st-touch-target"
            disabled={paginaSegura <= 1}
            onClick={() => setPagina((p) => Math.max(1, p - 1))}
            style={{ minHeight: '44px', padding: '8px 14px', fontSize: 12 }}
          >
            ‹ Anterior
          </button>
          <span className="small muted tabular-nums">
            Exibindo {(paginaSegura - 1) * ITENS_POR_PAGINA + 1}–
            {Math.min(paginaSegura * ITENS_POR_PAGINA, linhasDiag.length)} de {linhasDiag.length}
          </span>
          <button
            type="button"
            className="st-btn-secondary st-touch-target"
            disabled={paginaSegura >= totalPaginas}
            onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))}
            style={{ minHeight: '44px', padding: '8px 14px', fontSize: 12 }}
          >
            Próxima ›
          </button>
        </div>
      )}
    </div>
  );
}
