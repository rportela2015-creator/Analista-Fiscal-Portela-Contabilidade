'use client';

import React from 'react';
import type { Record8 } from '@/lib/data';
import { classify } from '@/lib/engine';
import type { XmlCtx } from '@/lib/xml';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import type { DecisaoSaneamentoProduto } from '@/lib/types/persistencia-fiscal';
import type {
  OpcaoIbsCbsSugerida,
  ResultadoSugestorClassificacao,
  SugestaoClassificacaoCandidato,
} from '@/lib/fiscal/de-para';
import {
  formatarDataParamBr,
  formatarNcmComPontos,
  limparDigitosNcm,
} from './parametrizar-helpers';

export interface ParametrizarItemSugestoesCardProps {
  rawCenarioId: string;
  texto: string;
  onChangeTexto: (val: string) => void;
  ncmManual: string;
  onChangeNcmManual: (val: string) => void;
  onClearNcmManual: () => void;
  ctx: XmlCtx;
  onSetField: <K extends keyof XmlCtx>(k: K, val: XmlCtx[K]) => void;
  rec: Record8 | null;
  cls: ReturnType<typeof classify> | null;
  audItemSelecionado?: ItemFiscalAuditado;
  acertoItemAtivo?: DecisaoSaneamentoProduto;
  codigoProdutoAtivo: string;
  feedbackAplicacaoDePara: string | null;
  sugestoesItemAtivo: ResultadoSugestorClassificacao | null;
  opcoesIbsCbsItem: Record<string, string>;
  onChangeOpcaoIbsCbs: (chaveSel: string, valor: string) => void;
  salvandoChave: string | null;
  onReverterEscolha: () => void;
  onAplicarEPersistirEscolha: (
    cand: SugestaoClassificacaoCandidato,
    opcaoObj?: OpcaoIbsCbsSugerida
  ) => void;
}

export default function ParametrizarItemSugestoesCard({
  rawCenarioId,
  texto,
  onChangeTexto,
  ncmManual,
  onChangeNcmManual,
  onClearNcmManual,
  ctx,
  onSetField,
  rec,
  cls,
  audItemSelecionado,
  acertoItemAtivo,
  codigoProdutoAtivo,
  feedbackAplicacaoDePara,
  sugestoesItemAtivo,
  opcoesIbsCbsItem,
  onChangeOpcaoIbsCbs,
  salvandoChave,
  onReverterEscolha,
  onAplicarEPersistirEscolha,
}: ParametrizarItemSugestoesCardProps) {
  const origBruto =
    audItemSelecionado?.ncmEscrituradoEntrada ||
    acertoItemAtivo?.ncmEscrituradoEntrada;
  const origDig = limparDigitosNcm(origBruto);

  return (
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
              onClick={onReverterEscolha}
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
          onChange={(e) => onChangeTexto(e.target.value)}
        /></label>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))' }}>
        <label className="field"><span>NCM (8 dígitos, vazio = usar a descrição)</span>
          <input
            className="tabular-nums"
            value={ncmManual}
            onChange={(e) => onChangeNcmManual(e.target.value)}
            placeholder={rec?.ncm || '8471.30.12'}
          /></label>
        <label className="field"><span>cClassTrib (vazio = sugestão do cenário)</span>
          <input
            className="tabular-nums"
            value={ctx.cClassTribForcado}
            onChange={(e) => onSetField('cClassTribForcado', e.target.value)}
            placeholder={
              ctx.regime === 'simples' && ctx.regApIBSCBSSN !== '1'
                ? 'Simples Nacional (DAS · DEP-6 pendente)'
                : 'A confirmar (6 dígitos · DEP-6)'
            }
          /></label>
        <label className="field"><span>cClass da nota referenciada (crédito presumido)</span>
          <input className="tabular-nums" value={ctx.cClassReferenciada} onChange={(e) => onSetField('cClassReferenciada', e.target.value)} placeholder="410014" /></label>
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
        {origDig && (
          <span
            className="badge alta tabular-nums"
            title={audItemSelecionado?.saneamentoNcm?.orientacaoOperacional || 'Registro C100/C170 da entrada preservado imutável'}
          >
            🔒 NCM Entrada XML Imutável: {formatarNcmComPontos(origDig)}
          </span>
        )}
        {ncmManual && (
          <button
            className="mini st-touch-target"
            type="button"
            onClick={onClearNcmManual}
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
              <button key={c.rec.d8} className="chip tabular-nums" type="button" onClick={() => onChangeNcmManual(c.rec.ncm)}>{c.rec.ncm}</button>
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
                          onChange={(e) => onChangeOpcaoIbsCbs(chaveSel, e.target.value)}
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
                      className="st-btn-secondary st-touch-target"
                      disabled={Boolean(salvandoChave)}
                      onClick={() => onAplicarEPersistirEscolha(cand, opcaoObj)}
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
  );
}
