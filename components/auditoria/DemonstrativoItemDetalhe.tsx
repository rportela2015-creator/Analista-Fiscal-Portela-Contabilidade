'use client';

import React from 'react';
import type { ItemDemonstrativoIncidencia } from '@/lib/types/demonstrativo-incidencias';

export function brl(val?: number | null): string {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return 'R$ 0,00';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function pct(val?: number | null): string {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return '0,00%';
  return `${n.toFixed(2).replace('.', ',')}%`;
}

export function fmtDoc(doc?: string | null): string {
  const d = String(doc ?? '').replace(/\D/g, '');
  if (d.length === 14) {
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  }
  return d || '—';
}

const secStyle: React.CSSProperties = {
  background: 'var(--bg-card)',
  color: 'var(--ink)',
  border: '1px solid var(--border-medium)',
  borderRadius: 6,
  padding: 10,
};

export function DemonstrativoItemDetalhe({ it }: { it: ItemDemonstrativoIncidencia }) {
  const xml = it.impostosXml;
  const deb = it.debitosEntrada;
  const cpc = it.destinoContabilCpc16;
  const erp = it.parametrizacaoSaidaErp;
  const ref = erp.reformaSaida;

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
        gap: 12,
        padding: 12,
        background: 'var(--bg-card-subtle)',
        borderTop: '1px solid var(--border-medium)',
        fontSize: '11.5px',
        color: 'var(--ink)',
      }}
    >
      <section aria-label={`Pilar A XML item ${it.nItem}`} style={secStyle}>
        <h5 style={{ margin: '0 0 6px', fontSize: '12px', color: 'var(--ink)' }}>
          Pilar A — Impostos no XML (Origem Imutável)
        </h5>
        <div className="mono tabular-nums" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
          <span>ICMS ({pct(xml.pIcms)}): {brl(xml.vIcmsProprio)}</span>
          <span>IPI: {brl(xml.vIpi)}</span>
          <span>ICMS-ST Ret.: {brl(xml.vIcmsStRetido)}</span>
          <span>FCP-ST: {brl(xml.vFcpSt)}</span>
          <span>PIS: {brl(xml.vPis)}</span>
          <span>COFINS: {brl(xml.vCofins)}</span>
          <span>IBS: {brl(xml.vIbs)}</span>
          <span>CBS: {brl(xml.vCbs)}</span>
          <span>IS: {brl(xml.vIs)}</span>
          <strong>Total XML: {brl(xml.totalDestacadoXml)}</strong>
        </div>
        {xml.statusRetencaoOrigem && (
          <p style={{ margin: '6px 0 0', color: 'var(--ink-2)' }}>
            <strong>Auditoria ST Origem:</strong> {xml.statusRetencaoOrigem}
            {xml.valorStEsperadoOrigem !== undefined ? ` (esperado ${brl(xml.valorStEsperadoOrigem)})` : ''}
          </p>
        )}
      </section>

      <section aria-label={`Pilar B Débitos item ${it.nItem}`} style={{ ...secStyle, borderColor: 'var(--accent-amber)' }}>
        <h5 style={{ margin: '0 0 6px', fontSize: '12px', color: 'var(--warn)' }}>
          Pilar B — Débitos Devidos na Entrada
        </h5>
        <div className="mono tabular-nums" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
          <span>ICMS-ST Ent.: {brl(deb.valorIcmsStEntrada)}</span>
          <span>Compl. ST: {brl(deb.valorComplementoStEntrada)}</span>
          <span>Antec. Art. 16: {brl(deb.valorAntecipacaoArt16)}</span>
          <span>DIFAL Dupla: {brl(deb.valorDifalBaseDupla)}</span>
          <span>FECOP 2%: {brl(deb.valorFecopEntrada)}</span>
          <strong>Total: {brl(deb.totalDevidoEntradaItem)}</strong>
        </div>
        <p style={{ margin: '6px 0 4px', color: 'var(--ink-2)' }}>
          <strong>Status:</strong> {deb.statusCalculo} · <strong>Guia:</strong> {deb.formaRecolhimento?.guia || 'DISPENSADO'} ({deb.formaRecolhimento?.statusCodigoReceita || '—'})
        </p>
        {deb.memoriaCalculo.length > 0 && (
          <ul style={{ margin: '4px 0 0', paddingLeft: 16, color: 'var(--ink-2)' }}>
            {deb.memoriaCalculo.map((m, idx) => (
              <li key={idx}>{m}</li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label={`Pilar C CPC 16 item ${it.nItem}`} style={{ ...secStyle, borderColor: 'var(--border-accent)' }}>
        <h5 style={{ margin: '0 0 6px', fontSize: '12px', color: 'var(--ok)' }}>
          Pilar C — Destino Contábil CPC 16
        </h5>
        <p style={{ margin: '0 0 6px', color: 'var(--ink-2)' }}>
          Embutido vProd: <strong className="mono">{brl(cpc.totalCustoTributarioEmbutidoVProd)}</strong> · Por fora: <strong className="mono">{brl(cpc.totalCustoTributarioPorFora)}</strong> · Recuperável: <strong className="mono">{brl(cpc.totalRecuperavel)}</strong> · CIAP: <strong className="mono">{brl(cpc.totalCiap1_48)}</strong>
        </p>
        <ul style={{ margin: 0, paddingLeft: 16, color: 'var(--ink-2)' }}>
          {cpc.incidenciasDetalhadas.map((inc, idx) => (
            <li key={idx}>
              <strong>{inc.rotulo || inc.codigoTributo}</strong> [{inc.classificacao}] ({inc.embutidoNoVProd ? 'Embutido no vProd' : 'Por fora do vProd'}): <span className="mono">{brl(inc.valor)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label={`Pilar D Saída ERP item ${it.nItem}`} style={{ ...secStyle, background: 'var(--info-tint-bg)', borderColor: 'var(--info-fg)', color: 'var(--ink)' }}>
        <h5 style={{ margin: '0 0 6px', fontSize: '12px', color: 'var(--info-tint-fg)' }}>
          Pilar D — Orientação para Operações Futuras (ERP) — Não altera o XML recebido
        </h5>
        <div className="mono" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
          <span>NCM Saída: {erp.ncmSaida}</span>
          <span>CEST Saída: {erp.cestSaida || '—'}</span>
          <span>CFOP Int. PR: {erp.cfopSaidaInternaPr}</span>
          <span>CFOP Inter B2B/B2C: {erp.cfopSaidaInterestadualB2B} / {erp.cfopSaidaInterestadualB2C}</span>
          <span>CST/CSOSN B2C: {erp.cstCsosnSaidaInternaB2C}</span>
          <span>CST/CSOSN B2B: {erp.cstCsosnSaidaInternaB2B}</span>
          <span>cBenef PR/B2B: {erp.cBenefSaidaPr || '—'} / {erp.cBenefSaidaB2B || '—'}</span>
          <span>PIS/COFINS · IPI: {erp.cstPisCofinsSaida} · {erp.cstIpiSaida}</span>
          <span>IBS/CBS: {ref.cstIbsCbsSaida} / {ref.cClassTribSaida}</span>
          <span>Alíq. IBS/CBS: {pct(ref.aliqIbsSaidaPct)} / {pct(ref.aliqCbsSaidaPct)}</span>
        </div>
        <p style={{ margin: '6px 0 0', color: 'var(--info-tint-fg)' }}>
          <strong>PGDAS-D:</strong> {erp.segregacaoPgdasD}
        </p>
        {erp.alertaAdrcStInterestadual && (
          <p style={{ margin: '4px 0 0', color: 'var(--amber-fg)', fontWeight: 600 }}>
            {erp.alertaAdrcStInterestadual}
          </p>
        )}
      </section>
    </div>
  );
}
