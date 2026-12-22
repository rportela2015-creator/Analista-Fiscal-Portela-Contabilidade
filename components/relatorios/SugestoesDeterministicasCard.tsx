'use client';

import React, { useId, useState } from 'react';
import type {
  ItemDeParaFiscal,
  OpcaoIbsCbsSugerida,
  SugestaoClassificacaoCandidato,
} from '@/lib/types/de-para-fiscal';
import type { DecisaoSaneamentoProduto } from '@/lib/types/persistencia-fiscal';

export interface SugestoesDeterministicasCardProps {
  item: ItemDeParaFiscal;
  acertoPersistido?: DecisaoSaneamentoProduto | null;
  salvando?: boolean;
  onEscolherSugestao?: (
    sugestao: SugestaoClassificacaoCandidato,
    opcaoIbsCbs?: OpcaoIbsCbsSugerida
  ) => Promise<void> | void;
  onReverterAcerto?: () => Promise<void> | void;
}

function formatarDataBr(iso?: string | null): string {
  const clean = String(iso || '').trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  return 'hoje';
}

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

const ROTULO_ST_SUGESTAO: Record<
  SugestaoClassificacaoCandidato['statusStPr'],
  string
> = {
  SUJEITO_ST: 'Sujeito ST',
  EXCLUIDO_ST_PR: 'Excluído ST/PR',
  PENDENTE_CONFERENCIA_ANEXO_IX: 'Pendente Anexo IX',
  MONOFASICO_AD_REM: 'Monofásico',
  NAO_LISTADO_TABELA_PARCIAL: 'Não listado PR',
  NAO_APLICAVEL: 'Sem ST',
};

export default function SugestoesDeterministicasCard({
  item,
  acertoPersistido = null,
  salvando = false,
  onEscolherSugestao,
  onReverterAcerto,
}: SugestoesDeterministicasCardProps) {
  // Todos os hooks no topo absoluto (scripts/hookcheck.mjs)
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [opcoesSelecionadas, setOpcoesSelecionadas] = useState<Record<string, string>>({});

  const sugestoes = item.sugestoesDeterministicas || [];
  if (sugestoes.length === 0 && !acertoPersistido) {
    return null;
  }

  const ncmPersistido = limparDigitos(acertoPersistido?.ncmSaneadoSaida);

  return (
    <div
      data-testid="sugestoes-deterministicas-card"
      style={{
        padding: 12,
        borderRadius: 12,
        border: `1px solid ${acertoPersistido ? 'var(--border-accent, var(--accent-emerald))' : 'var(--border-muted, var(--line))'}`,
        borderLeft: `4px solid ${acertoPersistido ? 'var(--accent-emerald)' : 'var(--accent-blue)'}`,
        background: 'var(--bg-surface-subtle, var(--bg))',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      {/* Cabeçalho do Subbloco */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div>
          <h4 style={{ margin: 0, fontSize: 13.5, color: 'var(--ink)' }}>
            Sugestões Determinísticas (Atividade, Regime &amp; Evidência Legal)
          </h4>
          <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--ink-2)' }}>
            Ranking oficial baseado nas tabelas NCM/Siscomex, RICMS/PR e LC 214/2025 (zero inferência opaca).
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          {acertoPersistido && (
            <span
              className="badge ok selo-oficial mono tabular-nums"
              style={{ fontSize: 11.5, fontWeight: 700, padding: '4px 10px' }}
            >
              ✓ Acerto Persistido ({formatarDataBr(acertoPersistido.confirmadoEm)}) · NCM{' '}
              {acertoPersistido.ncmSaneadoSaida}
            </span>
          )}
          {acertoPersistido && onReverterAcerto && (
            <button
              type="button"
              className="st-touch-target st-btn-secondary"
              disabled={salvando}
              onClick={() => {
                void onReverterAcerto();
              }}
              style={{
                minHeight: '44px',
                minWidth: '44px',
                padding: '6px 12px',
                fontSize: 12,
              }}
            >
              Reverter acerto
            </button>
          )}
        </div>
      </div>

      {/* Lista de Candidatos */}
      {sugestoes.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {sugestoes.map((cand) => {
            const candDig = limparDigitos(cand.ncm);
            const ehPersistido = Boolean(ncmPersistido && ncmPersistido === candDig);
            const ehTop = cand.rank === 1;
            const selectId = `${rawId}-ibs-${cand.ncm}-${cand.rank}`;
            const valorPersistidoCompat =
              ehPersistido &&
              acertoPersistido?.cClassTribSelecionado &&
              cand.opcoesIbsCbs.some((op) => op.cClassTrib === acertoPersistido.cClassTribSelecionado)
                ? acertoPersistido.cClassTribSelecionado
                : '';
            const chaveSel = `${cand.ncm}-${cand.rank}`;
            const cClassEscolhido = Object.hasOwn(opcoesSelecionadas, chaveSel)
              ? opcoesSelecionadas[chaveSel]
              : valorPersistidoCompat;
            const opcaoObj = cand.opcoesIbsCbs.find((op) => op.cClassTrib === cClassEscolhido);

            return (
              <div
                key={chaveSel}
                className="res"
                data-testid={`sugestao-candidato-${cand.rank}`}
                style={{
                  borderRadius: 12,
                  background: 'var(--bg-card)',
                  border: `1px solid ${
                    ehPersistido || ehTop
                      ? 'var(--border-accent, var(--accent-emerald))'
                      : 'var(--border-muted, var(--line))'
                  }`,
                  borderLeft: `4px solid ${
                    ehPersistido
                      ? 'var(--accent-emerald)'
                      : ehTop
                      ? 'var(--accent-emerald)'
                      : 'var(--border-muted, var(--line))'
                  }`,
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <div style={{ flex: '1 1 360px', minWidth: 0 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 8,
                      }}
                    >
                      <span
                        className="badge tabular-nums"
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '3px 7px',
                          borderRadius: 6,
                          background: ehTop ? 'var(--accent-forest-deep)' : 'var(--bg-card-subtle)',
                          color: ehTop ? '#34d399' : 'var(--ink)',
                        }}
                      >
                        #{cand.rank}
                      </span>
                      <span className="ncm-code mono tabular-nums" style={{ fontSize: 16 }}>
                        {cand.ncmFormatado || cand.ncm}
                      </span>
                      <span
                        className="badge blue mono tabular-nums"
                        style={{ fontSize: 11, fontWeight: 700 }}
                      >
                        Aderência {cand.scoreAderencia}%
                      </span>
                      {cand.ponderacaoAtividadeAplicada && (
                        <span className="st-badge-norma" style={{ fontSize: 10.5 }}>
                          {cand.ponderacaoAtividadeAplicada}
                        </span>
                      )}
                      {ehPersistido && (
                        <span
                          className="badge ok selo-oficial"
                          style={{ fontSize: 10.5, fontWeight: 700 }}
                        >
                          Selecionado no catálogo
                        </span>
                      )}
                    </div>

                    <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)', marginTop: 4 }}>
                      {cand.descricaoOficialNcm}
                    </div>

                    <div
                      className="mono tabular-nums"
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 10,
                        fontSize: 11.5,
                        color: 'var(--ink-2)',
                        marginTop: 6,
                      }}
                    >
                      <span>CEST: {cand.cestSugerido || '—'}</span>
                      <span>ST: {ROTULO_ST_SUGESTAO[cand.statusStPr]}</span>
                      <span>CFOP Saída: {cand.cfopSaidaSugerido}</span>
                      <span>CST/CSOSN: {cand.cstCsosnSaidaSugerido}</span>
                      <span>cBenef: {cand.cBenefSugerido || 'SEM_CBENEF'}</span>
                      <span>
                        ICMS-PR: {cand.aliquotaIcmsPrBase}%
                        {cand.fecopPct > 0 ? ` + ${cand.fecopPct}% FECOP` : ''}
                      </span>
                      {cand.mvaOriginalPct > 0 && <span>MVA PR: {cand.mvaOriginalPct}%</span>}
                    </div>

                    {cand.alertaConflitoNatureza && (
                      <div
                        style={{
                          marginTop: 6,
                          padding: '5px 8px',
                          borderRadius: 6,
                          background: 'var(--accent-amber-subtle)',
                          color: 'var(--warn)',
                          fontSize: 11.5,
                          fontWeight: 600,
                        }}
                      >
                        ⚠️ {cand.alertaConflitoNatureza}
                      </div>
                    )}

                    {cand.evidenciaLegal.length > 0 && (
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 6,
                          marginTop: 6,
                        }}
                      >
                        {cand.evidenciaLegal.map((ev, i) => (
                          <span
                            key={`${chaveSel}-ev-${i}`}
                            className="st-badge-norma"
                            style={{ fontSize: 10.5 }}
                          >
                            {ev}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Ação e Seletor Opcional DEP-6 */}
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-end',
                      gap: 8,
                      minWidth: 220,
                    }}
                  >
                    {cand.opcoesIbsCbs.length > 0 && (
                      <div style={{ width: '100%', maxWidth: 320 }}>
                        <label
                          htmlFor={selectId}
                          style={{
                            display: 'block',
                            fontSize: 11,
                            fontWeight: 600,
                            color: 'var(--ink-2)',
                            marginBottom: 4,
                          }}
                        >
                          Enquadramento IBS/CBS (LC 214/25 · DEP-6)
                        </label>
                        <select
                          id={selectId}
                          data-testid="seletor-ibscbs-sugestao"
                          className="st-touch-target"
                          value={cClassEscolhido}
                          onChange={(e) =>
                            setOpcoesSelecionadas((prev) => ({
                              ...prev,
                              [chaveSel]: e.target.value,
                            }))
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
                          <option value="">
                            A confirmar — manter pendente (DEP-6)
                          </option>
                          {cand.opcoesIbsCbs.map((op) => (
                            <option key={`${op.cstIbsCbs}-${op.cClassTrib}`} value={op.cClassTrib}>
                              {op.cClassTrib} · CST {op.cstIbsCbs} · {op.descricao} ({op.reducaoPct}% red.)
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {onEscolherSugestao && (
                      <button
                        type="button"
                        className="st-touch-target st-btn-primary"
                        disabled={salvando}
                        onClick={() => {
                          void onEscolherSugestao(cand, opcaoObj);
                        }}
                        style={{
                          minHeight: '44px',
                          minWidth: '44px',
                          padding: '8px 14px',
                          borderRadius: 10,
                          fontSize: 12.5,
                          fontWeight: 700,
                        }}
                      >
                        {salvando
                          ? 'Salvando...'
                          : ehPersistido
                          ? 'Atualizar Acerto Persistido'
                          : 'Escolher e Persistir'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
