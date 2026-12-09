'use client';

import React from 'react';
import { MODELOS, XmlCtx } from '@/lib/xml';
import { Finalidade, Operacao, Regime } from '@/lib/parametrizacao';
import type { ContextoDecisaoV4Parametrizacao } from '../auditoria/PainelEnquadramentoV4Card';
import {
  ROTULO_FINALIDADE_RESUMO,
  ROTULO_OPERACAO_RESUMO,
  ROTULO_REGIME_RESUMO,
  UFS,
} from './parametrizar-helpers';

export interface ParametrizarCenarioFormCardProps {
  ctx: XmlCtx;
  cenarioPanelId: string;
  cenarioAberto: boolean;
  onToggleCenarioAberto: () => void;
  onSetField: <K extends keyof XmlCtx>(k: K, val: XmlCtx[K]) => void;
  onAtualizarOperacaoOuUf: (
    alteracao:
      | { tipo: 'operacao'; operacao: Operacao }
      | { tipo: 'ufEmi'; uf: string }
      | { tipo: 'ufDest'; uf: string }
  ) => void;
  decisaoV4: ContextoDecisaoV4Parametrizacao | null;
  bloqueadoDefinitivoV4: boolean;
  marcadoDefinitivoErpV4: boolean;
  onChangeMarcadoDefinitivoErpV4: (val: boolean) => void;
  loteNode?: React.ReactNode;
}

export default function ParametrizarCenarioFormCard({
  ctx,
  cenarioPanelId,
  cenarioAberto,
  onToggleCenarioAberto,
  onSetField,
  onAtualizarOperacaoOuUf,
  decisaoV4,
  bloqueadoDefinitivoV4,
  marcadoDefinitivoErpV4,
  onChangeMarcadoDefinitivoErpV4,
  loteNode,
}: ParametrizarCenarioFormCardProps) {
  return (
    <>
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
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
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
                onChange={(e) => onChangeMarcadoDefinitivoErpV4(e.target.checked)}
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

      {loteNode}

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
            onClick={onToggleCenarioAberto}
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
              <input className="tabular-nums" value={ctx.cnpj} onChange={(e) => onSetField('cnpj', e.target.value)} placeholder="ex.: 12.345.678/0001-90" /></label>
            <label className="field"><span>Inscrição Estadual</span>
              <input className="tabular-nums" value={ctx.ie} onChange={(e) => onSetField('ie', e.target.value)} placeholder="número ou ISENTO" /></label>
            <label className="field"><span>Município (código IBGE)</span>
              <input className="tabular-nums" value={ctx.municipioIbge} onChange={(e) => onSetField('municipioIbge', e.target.value)} placeholder="7 dígitos" /></label>
            <label className="field"><span>UF do emitente</span>
              <select value={ctx.ufEmi} onChange={(e) => onAtualizarOperacaoOuUf({ tipo: 'ufEmi', uf: e.target.value })}>{UFS.map((u) => <option key={u}>{u}</option>)}</select></label>
            <label className="field"><span>Regime tributário</span>
              <select value={ctx.regime} onChange={(e) => onSetField('regime', e.target.value as Regime)}>
                <option value="simples">Simples Nacional (CRT 1)</option>
                <option value="presumido">Lucro Presumido (CRT 3)</option>
                <option value="real">Lucro Real (CRT 3)</option>
              </select></label>
            {ctx.regime === 'simples' && (
              <label className="field"><span>Apuração IBS/CBS no Simples</span>
                <select value={ctx.regApIBSCBSSN} onChange={(e) => onSetField('regApIBSCBSSN', e.target.value as XmlCtx['regApIBSCBSSN'])}>
                  <option value="">— não informado —</option>
                  <option value="0">0 — Apuração pelo Simples Nacional (dispensado fora da opção híbrida)</option>
                  <option value="1">1 — Apuração Normal / Opção Híbrida de IBS/CBS</option>
                </select></label>
            )}
          </div>

          <h3>Documento e operação</h3>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))' }}>
            <label className="field"><span>Modelo</span>
              <select value={ctx.modelo} onChange={(e) => onSetField('modelo', e.target.value as XmlCtx['modelo'])}>
                {MODELOS.map((m) => <option key={m.v} value={m.v}>{m.n}</option>)}
              </select></label>
            <label className="field"><span>Operação</span>
              <select value={ctx.operacao} onChange={(e) => onAtualizarOperacaoOuUf({ tipo: 'operacao', operacao: e.target.value as Operacao })}>
                <option value="interna">interna (mesma UF)</option>
                <option value="interestadual">interestadual</option>
                <option value="importacao">importação</option>
                <option value="exportacao">exportação</option>
              </select></label>
            <label className="field"><span>Finalidade</span>
              <select value={ctx.finalidade} onChange={(e) => onSetField('finalidade', e.target.value as Finalidade)}>
                <option value="comercializacao">revenda / comercialização</option>
                <option value="industrializacao">industrialização</option>
                <option value="consumo">uso e consumo</option>
                <option value="ativo">ativo imobilizado</option>
              </select></label>
            <label className="field"><span>UF do destinatário</span>
              <select value={ctx.ufDest} onChange={(e) => onAtualizarOperacaoOuUf({ tipo: 'ufDest', uf: e.target.value })}>{UFS.map((u) => <option key={u}>{u}</option>)}</select></label>
            <label className="field"><span>CNPJ do destinatário</span>
              <input value={ctx.cnpjDest} onChange={(e) => onSetField('cnpjDest', e.target.value)} placeholder="opcional" /></label>
            <label className="field"><span>IE do destinatário</span>
              <input value={ctx.ieDest} onChange={(e) => onSetField('ieDest', e.target.value)} placeholder="se contribuinte" /></label>
            <label className="field"><span>Ambiente</span>
              <select value={ctx.tpAmb} onChange={(e) => onSetField('tpAmb', e.target.value as '1' | '2')}>
                <option value="1">1 — produção</option><option value="2">2 — homologação</option>
              </select></label>
            <label className="field"><span>finNFe</span>
              <select value={ctx.finNFe} onChange={(e) => onSetField('finNFe', e.target.value as XmlCtx['finNFe'])}>
                <option value="1">1 — normal</option><option value="2">2 — complementar valores</option>
                <option value="3">3 — ajuste de nota</option><option value="4">4 — devolução</option>
              </select></label>
            {(ctx.finNFe === '2' || ctx.finNFe === '3') && (
              <label className="field"><span>tpNFCredito / tpNFDebito</span>
                <input value={ctx.tpNFCredito} onChange={(e) => onSetField('tpNFCredito', e.target.value)} placeholder="ex.: 04 (redução de valores)" /></label>
            )}
            <label className="field"><span>indFinal (consumidor final)</span>
              <select value={String(ctx.indFinal)} onChange={(e) => onSetField('indFinal', +e.target.value as 0 | 1)}>
                <option value="1">1 — sim</option><option value="0">0 — não</option>
              </select></label>
            <label className="field"><span>indPres (presença)</span>
              <select value={ctx.indPres} onChange={(e) => onSetField('indPres', e.target.value as XmlCtx['indPres'])}>
                <option value="0">0 — ausente</option><option value="1">1 — presencial</option>
                <option value="2">2 — internet</option><option value="3">3 — teleatendimento</option><option value="9">9 — outros</option>
              </select></label>
            <label className="field"><span>modFrete</span>
              <select value={ctx.modFrete} onChange={(e) => onSetField('modFrete', e.target.value as XmlCtx['modFrete'])}>
                {['0', '1', '2', '3', '4', '9'].map((m) => <option key={m} value={m}>{m}</option>)}
              </select></label>
            {ctx.modelo === 'nfs-e' && (
              <label className="field"><span>NBS do serviço</span>
                <input value={ctx.nbs} onChange={(e) => onSetField('nbs', e.target.value)} placeholder="1.0301.31.00" /></label>
            )}
          </div>
          <div className="row" style={{ marginTop: 6 }}>
            <label className="check" style={{ minHeight: '44px', cursor: 'pointer' }}><input type="checkbox" checked={ctx.st} onChange={(e) => onSetField('st', e.target.checked)} /> sujeito a ICMS-ST</label>
            <label className="check" style={{ minHeight: '44px', cursor: 'pointer' }}><input type="checkbox" checked={ctx.beneficiado} onChange={(e) => onSetField('beneficiado', e.target.checked)} /> benefício fiscal / isenção</label>
            <label className="check" style={{ minHeight: '44px', cursor: 'pointer' }}><input type="checkbox" checked={ctx.industrial} onChange={(e) => onSetField('industrial', e.target.checked)} /> emitente industrial ou equiparado</label>
            <label className="check" style={{ minHeight: '44px', cursor: 'pointer' }}><input type="checkbox" checked={ctx.anoReforma >= 2027} onChange={(e) => onSetField('anoReforma', (e.target.checked ? 2027 : 2026) as 2026 | 2027)} /> parametrizar para 2027 (CBS/IBS plenos + IS)</label>
          </div>
        </div>
      </div>
    </>
  );
}
