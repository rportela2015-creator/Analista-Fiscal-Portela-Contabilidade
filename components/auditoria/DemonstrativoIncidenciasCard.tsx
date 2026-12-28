'use client';

import React, { useId, useState } from 'react';
import type { DemonstrativoIncidenciasNfe } from '@/lib/types/demonstrativo-incidencias';
import {
  DemonstrativoItemDetalhe,
  brl,
  fmtDoc,
} from './DemonstrativoItemDetalhe';

export interface DemonstrativoIncidenciasCardProps {
  demonstrativo: DemonstrativoIncidenciasNfe | null;
  onExportarExecutivo?: (format: 'html' | 'txt' | 'csv') => void | Promise<void>;
  onExportarCsvErp?: () => void | Promise<void>;
  exportLoading?: boolean;
}

const cardKpiStyle: React.CSSProperties = {
  background: 'var(--bg-card)',
  color: 'var(--ink)',
  border: '1px solid var(--border-medium)',
  borderRadius: 6,
  padding: '10px 12px',
  minWidth: 0,
};

const thStyle: React.CSSProperties = {
  padding: '8px 8px',
  textAlign: 'left',
  fontWeight: 700,
  color: 'var(--ink)',
  borderBottom: '1px solid var(--border-medium)',
  whiteSpace: 'nowrap',
};

const btnTouchStyle: React.CSSProperties = {
  minHeight: '44px',
  padding: '6px 12px',
  fontWeight: 600,
  fontSize: '12px',
  borderRadius: 6,
  border: '1px solid var(--border-medium)',
  background: 'var(--bg-card)',
  color: 'var(--ink)',
  cursor: 'pointer',
};

export default function DemonstrativoIncidenciasCard({
  demonstrativo,
  onExportarExecutivo,
  onExportarCsvErp,
  exportLoading = false,
}: DemonstrativoIncidenciasCardProps) {
  const [expandidos, setExpandidos] = useState<Record<number, boolean>>({});
  const [mostrarTodasCriticas, setMostrarTodasCriticas] = useState(false);
  const baseId = useId();

  if (!demonstrativo) return null;

  const r = demonstrativo.resumoFinanceiro;
  const div = demonstrativo.divergenciaEmpresaAtiva;
  const criticas = Array.isArray(demonstrativo.criticasEntrada) ? demonstrativo.criticasEntrada : [];
  const criticasBloqueantes = criticas.filter((c) => c.severidade === 'BLOQUEANTE');
  const criticasAlertas = criticas.filter((c) => c.severidade === 'ALERTA');
  const criticasInformativas = criticas.filter((c) => c.severidade === 'INFORMATIVA');
  const criticasNaoBloqueantes = [...criticasAlertas, ...criticasInformativas];
  const avisosVisiveis = mostrarTodasCriticas
    ? criticasNaoBloqueantes
    : criticasNaoBloqueantes.slice(0, 10);
  const alternarItem = (nItem: number) =>
    setExpandidos((prev) => ({ ...prev, [nItem]: !prev[nItem] }));

  return (
    <section
      aria-label="Demonstrativo Consolidado de Incidências, Guias e Parametrização de Saída ERP"
      data-testid="demonstrativo-incidencias-card"
      className="card"
      style={{ marginBottom: 14, padding: 14, borderRadius: 8, background: 'var(--bg-card)', color: 'var(--ink)', border: '1.5px solid var(--border-medium)' }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '14.5px', color: 'var(--ink)' }}>
            Demonstrativo Consolidado de Incidências na Entrada (4 Pilares)
          </h3>
          <p style={{ margin: '2px 0 0', fontSize: '11.5px', color: 'var(--ink-2)' }}>
            XML Imutável × Débitos a Recolher × Recuperabilidade CPC 16 × Parametrização Futura de Saída ERP · Destinatário XML: <span className="mono">{fmtDoc(demonstrativo.destinatarioXml.cnpj)}</span>
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {onExportarExecutivo && (
            <>
              <button type="button" disabled={exportLoading} onClick={() => void onExportarExecutivo('html')} style={btnTouchStyle}>
                Exportar HTML
              </button>
              <button type="button" disabled={exportLoading} onClick={() => void onExportarExecutivo('txt')} style={btnTouchStyle}>
                Exportar TXT
              </button>
            </>
          )}
          {(onExportarCsvErp || onExportarExecutivo) && (
            <button
              type="button"
              disabled={exportLoading}
              title="Exportar CSV consolidado de 45 colunas (Entrada + Débitos + Saída ERP)"
              onClick={() => void (onExportarCsvErp ? onExportarCsvErp() : onExportarExecutivo?.('csv'))}
              style={{ ...btnTouchStyle, background: '#1e3a8a', color: '#ffffff', borderColor: '#1e3a8a' }}
            >
              Exportar CSV Consolidado (45 col.)
            </button>
          )}
        </div>
      </div>

      {div.divergente && (
        <div
          role="alert"
          data-testid="alerta-divergencia-cnpj-demo"
          style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 6, background: '#fef2f2', border: '1.5px solid #dc2626', color: '#991b1b', fontSize: '12px' }}
        >
          <strong>Guarda de CNPJ Divergente:</strong> Destinatário do XML (<span className="mono">{fmtDoc(demonstrativo.destinatarioXml.cnpj)}</span>) difere da Empresa Ativa (<span className="mono">{fmtDoc(div.cnpjEmpresaAtiva)}</span>). {div.bloqueioGuiaAutomatica ? 'Geração automática de guia bloqueada até conferência.' : ''} {div.aviso || ''}
        </div>
      )}

      <div
        data-testid="demo-incidencias-kpis"
        className="tabular-nums"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10, marginBottom: 14 }}
      >
        <div style={cardKpiStyle}>
          <span style={{ fontSize: '11px', color: 'var(--ink-2)', fontWeight: 600, display: 'block' }}>1. Impostos no XML (Origem)</span>
          <strong style={{ fontSize: '15px', color: 'var(--ink)' }}>{brl(r.totalDestacadoXml)}</strong>
          <span style={{ fontSize: '10.5px', color: 'var(--ink-2)', display: 'block' }}>ST Retida XML: {brl(r.totalStRetidoXml)}</span>
        </div>
        <div style={{ ...cardKpiStyle, borderColor: '#ea580c', background: '#fff7ed', color: '#7c2d12' }}>
          <span style={{ fontSize: '11px', color: '#9a3412', fontWeight: 700, display: 'block' }}>2. A Recolher na Entrada (Definitivo)</span>
          <strong style={{ fontSize: '15px', color: '#7c2d12' }}>{brl(r.totalDevidoEntradaDefinitivo)}</strong>
          <span style={{ fontSize: '10.5px', color: '#9a3412', display: 'block' }}>A confirmar pagamento</span>
        </div>
        <div style={{ ...cardKpiStyle, borderColor: '#ca8a04', background: '#fefce8', color: '#713f12' }}>
          <span style={{ fontSize: '11px', color: '#854d0e', fontWeight: 700, display: 'block' }}>3. Risco Pendente (Fora da Guia)</span>
          <strong style={{ fontSize: '15px', color: '#713f12' }}>{brl(r.totalRiscoPendente)}</strong>
          <span style={{ fontSize: '10.5px', color: '#854d0e', display: 'block' }}>Nunca somado ao definitivo</span>
        </div>
        <div style={{ ...cardKpiStyle, borderColor: '#16a34a', background: '#f0fdf4', color: '#14532d' }}>
          <span style={{ fontSize: '11px', color: '#166534', fontWeight: 700, display: 'block' }}>4. Créditos Recuperáveis (CPC 16)</span>
          <strong style={{ fontSize: '15px', color: '#14532d' }}>{brl(r.totalRecuperavelCpc16)}</strong>
          <span style={{ fontSize: '10.5px', color: '#166534', display: 'block' }}>CIAP 1/48: {brl(r.totalCiap1_48Cpc16)}</span>
        </div>
        <div style={{ ...cardKpiStyle, borderColor: '#2563eb', background: '#eff6ff', color: '#1e3a8a' }}>
          <span style={{ fontSize: '11px', color: '#1e40af', fontWeight: 700, display: 'block' }}>5. Custo Real Consolidado</span>
          <strong style={{ fontSize: '15px', color: '#1e3a8a' }}>{brl(r.cmvConsolidadoCpc16)}</strong>
          <span style={{ fontSize: '10.5px', color: '#1e40af', display: 'block' }}>Base CPC 16 p/ precificação</span>
        </div>
      </div>

      <h4 style={{ margin: '0 0 8px', fontSize: '13px', color: 'var(--ink)' }}>Plano de Recolhimento (Guias a Pagar)</h4>
      {demonstrativo.guiasAPagar.length === 0 ? (
        <p style={{ margin: '0 0 12px', fontSize: '12px', color: 'var(--ok)' }}>
          Nenhuma guia definitiva devida na entrada para os parâmetros atuais.
        </p>
      ) : (
        <div style={{ overflowX: 'auto', marginBottom: 12, border: '1px solid var(--border-medium)', borderRadius: 6, background: 'var(--bg-card)' }}>
          <table data-testid="tabela-guias-a-pagar" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', color: 'var(--ink)' }}>
            <thead style={{ background: 'var(--bg-card-subtle)' }}>
              <tr>
                <th scope="col" style={thStyle}>Tributo</th>
                <th scope="col" style={thStyle}>CNPJ Obrigado</th>
                <th scope="col" style={thStyle}>Guia / Código Receita</th>
                <th scope="col" style={thStyle}>Itens</th>
                <th scope="col" style={{ ...thStyle, textAlign: 'right' }}>Base</th>
                <th scope="col" style={{ ...thStyle, textAlign: 'right' }}>Valor Principal</th>
                <th scope="col" style={thStyle}>Competência / Vencimentos</th>
                <th scope="col" style={thStyle}>Declaração</th>
              </tr>
            </thead>
            <tbody>
              {demonstrativo.guiasAPagar.map((g, idx) => (
                <tr key={`${g.tributo}-${idx}`} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  <td style={{ padding: '7px 8px' }}><strong>{g.rotuloTributo}</strong></td>
                  <td className="mono" style={{ padding: '7px 8px' }}>{fmtDoc(g.cnpjObrigado)}</td>
                  <td style={{ padding: '7px 8px' }}>
                    <strong>{g.documento}</strong> · <span className="mono">{g.codigoReceita || g.statusCodigoReceita}</span>
                  </td>
                  <td className="mono" style={{ padding: '7px 8px' }}>{g.qtdItens} ({g.itensAbrangidos.join(', ')})</td>
                  <td className="mono tabular-nums" style={{ padding: '7px 8px', textAlign: 'right' }}>{brl(g.baseCalculoTotal)}</td>
                  <td className="mono tabular-nums" style={{ padding: '7px 8px', textAlign: 'right', fontWeight: 700, color: 'var(--warn)' }}>{brl(g.valorPrincipalTotal)}</td>
                  <td style={{ padding: '7px 8px' }}>
                    <div>{g.competenciaApuracao} · Guia: <strong>{g.vencimentoGuia}</strong></div>
                    {g.vencimentoDestda && <div style={{ fontSize: '10.5px', color: 'var(--ink-2)' }}>DeSTDA: {g.vencimentoDestda}</div>}
                  </td>
                  <td style={{ padding: '7px 8px' }}>{g.declaracao}{g.foraDoDas ? ' · Fora do DAS' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {demonstrativo.itensPendentes.length > 0 && (
        <div
          data-testid="bloco-itens-pendentes-risco"
          style={{ marginBottom: 14, padding: '10px 12px', borderRadius: 6, background: '#fefce8', border: '1px solid #ca8a04', fontSize: '11.5px', color: '#713f12' }}
        >
          <strong>Itens Pendentes / Fora do Total das Guias ({demonstrativo.itensPendentes.length}):</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {demonstrativo.itensPendentes.map((p) => (
              <li key={`${p.nItem}-${p.cProd}`}>
                Item #{p.nItem} ({p.cProd}) — {p.xProd} · <strong>{p.statusCalculo}</strong> · Risco estimado: <strong className="mono tabular-nums">{brl(p.valorRiscoEstimado)}</strong> · {p.motivo} ({p.acaoRecomendada})
              </li>
            ))}
          </ul>
        </div>
      )}

      {criticas.length > 0 && (
        <div
          data-testid="bloco-criticas-entrada"
          style={{
            marginBottom: 14,
            padding: '12px',
            borderRadius: 6,
            background: 'var(--bg-card)',
            border: `1.5px solid ${criticasBloqueantes.length > 0 ? '#dc2626' : '#d97706'}`,
            color: 'var(--ink)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <h4 style={{ margin: 0, fontSize: '13px', color: 'var(--ink)' }}>
              Críticas da NF-e de Entrada &amp; Impacto em Créditos
            </h4>
            <div className="tabular-nums" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: '11px', fontWeight: 700 }}>
              <span style={{ padding: '2px 8px', borderRadius: 4, background: '#fef2f2', color: '#991b1b', border: '1px solid #dc2626' }}>
                Bloqueantes: {criticasBloqueantes.length}
              </span>
              <span style={{ padding: '2px 8px', borderRadius: 4, background: '#fffbeb', color: '#92400e', border: '1px solid #d97706' }}>
                Alertas: {criticasAlertas.length}
              </span>
              <span style={{ padding: '2px 8px', borderRadius: 4, background: '#eff6ff', color: '#1e3a8a', border: '1px solid #2563eb' }}>
                Informativas: {criticasInformativas.length}
              </span>
            </div>
          </div>

          {criticasBloqueantes.length > 0 && (
            <div
              role="alert"
              data-testid="criticas-entrada-bloqueantes"
              style={{ marginBottom: criticasNaoBloqueantes.length > 0 ? 10 : 0, overflowX: 'auto', border: '1.5px solid #dc2626', borderRadius: 6, background: '#fef2f2' }}
            >
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', color: '#7f1d1d' }}>
                <thead style={{ background: '#fee2e2' }}>
                  <tr>
                    <th scope="col" style={{ ...thStyle, color: '#7f1d1d', borderBottomColor: '#fca5a5' }}>Severidade</th>
                    <th scope="col" style={{ ...thStyle, color: '#7f1d1d', borderBottomColor: '#fca5a5' }}>Escopo / Item</th>
                    <th scope="col" style={{ ...thStyle, color: '#7f1d1d', borderBottomColor: '#fca5a5' }}>Crítica</th>
                    <th scope="col" style={{ ...thStyle, color: '#7f1d1d', borderBottomColor: '#fca5a5' }}>Impacto em Créditos &amp; Ação Recomendada</th>
                    <th scope="col" style={{ ...thStyle, color: '#7f1d1d', borderBottomColor: '#fca5a5' }}>Base Legal</th>
                  </tr>
                </thead>
                <tbody>
                  {criticasBloqueantes.map((c, idx) => (
                    <tr key={`bloq-${c.codigo}-${c.nItem ?? 'doc'}-${idx}`} style={{ borderBottom: '1px solid #fecaca' }}>
                      <td style={{ padding: '7px 8px', fontWeight: 700, whiteSpace: 'nowrap' }}>{c.severidade}</td>
                      <td className="mono tabular-nums" style={{ padding: '7px 8px', whiteSpace: 'nowrap' }}>
                        {c.nItem !== undefined && c.nItem !== null ? `${c.escopo} #${c.nItem}` : c.escopo}
                      </td>
                      <td style={{ padding: '7px 8px' }}>
                        <div className="mono" style={{ fontSize: '10.5px', fontWeight: 700 }}>{c.codigo}</div>
                        <div><strong>{c.titulo}</strong></div>
                        <div style={{ fontSize: '11px' }}>{c.descricao}</div>
                      </td>
                      <td style={{ padding: '7px 8px' }}>
                        <div>{c.impactoCreditosOuDecisao}</div>
                        <div style={{ fontSize: '11px', marginTop: 2 }}><strong>Ação:</strong> {c.acaoRecomendada}</div>
                      </td>
                      <td style={{ padding: '7px 8px', fontSize: '11px' }}>{c.baseLegal}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {criticasNaoBloqueantes.length > 0 && (
            <div
              role="status"
              aria-live="polite"
              data-testid="criticas-entrada-avisos"
              style={{ overflowX: 'auto', border: '1px solid var(--border-medium)', borderRadius: 6, background: 'var(--bg-card)' }}
            >
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', color: 'var(--ink)' }}>
                <thead style={{ background: 'var(--bg-card-subtle)' }}>
                  <tr>
                    <th scope="col" style={thStyle}>Severidade</th>
                    <th scope="col" style={thStyle}>Escopo / Item</th>
                    <th scope="col" style={thStyle}>Crítica</th>
                    <th scope="col" style={thStyle}>Impacto em Créditos &amp; Ação Recomendada</th>
                    <th scope="col" style={thStyle}>Base Legal</th>
                  </tr>
                </thead>
                <tbody>
                  {avisosVisiveis.map((c, idx) => {
                    const ehAlerta = c.severidade === 'ALERTA';
                    return (
                      <tr key={`aviso-${c.codigo}-${c.nItem ?? 'doc'}-${idx}`} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '7px 8px', whiteSpace: 'nowrap' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '2px 6px',
                              borderRadius: 4,
                              fontSize: '10.5px',
                              fontWeight: 700,
                              background: ehAlerta ? '#fffbeb' : '#eff6ff',
                              color: ehAlerta ? '#92400e' : '#1e3a8a',
                              border: `1px solid ${ehAlerta ? '#d97706' : '#2563eb'}`,
                            }}
                          >
                            {c.severidade}
                          </span>
                        </td>
                        <td className="mono tabular-nums" style={{ padding: '7px 8px', whiteSpace: 'nowrap' }}>
                          {c.nItem !== undefined && c.nItem !== null ? `${c.escopo} #${c.nItem}` : c.escopo}
                        </td>
                        <td style={{ padding: '7px 8px' }}>
                          <div className="mono" style={{ fontSize: '10.5px', color: 'var(--ink-2)' }}>{c.codigo}</div>
                          <div><strong>{c.titulo}</strong></div>
                          <div style={{ fontSize: '11px', color: 'var(--ink-2)' }}>{c.descricao}</div>
                        </td>
                        <td style={{ padding: '7px 8px' }}>
                          <div>{c.impactoCreditosOuDecisao}</div>
                          <div style={{ fontSize: '11px', marginTop: 2 }}><strong>Ação:</strong> {c.acaoRecomendada}</div>
                        </td>
                        <td style={{ padding: '7px 8px', fontSize: '11px', color: 'var(--ink-2)' }}>{c.baseLegal}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {criticasNaoBloqueantes.length > 10 && (
                <div style={{ padding: '8px', textAlign: 'right', borderTop: '1px solid var(--border-subtle)' }}>
                  <button
                    type="button"
                    aria-expanded={mostrarTodasCriticas}
                    onClick={() => setMostrarTodasCriticas((prev) => !prev)}
                    style={{ ...btnTouchStyle, fontSize: '11.5px' }}
                  >
                    {mostrarTodasCriticas
                      ? 'Mostrar apenas 10 críticas'
                      : `Mostrar todas as ${criticasNaoBloqueantes.length} críticas`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <h4 style={{ margin: '0 0 8px', fontSize: '13px', color: 'var(--ink)' }}>Matriz Produto a Produto (4 Pilares)</h4>
      <div style={{ overflowX: 'auto', border: '1px solid var(--border-medium)', borderRadius: 6, background: 'var(--bg-card)' }}>
        <table data-testid="tabela-demo-incidencias-itens" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', color: 'var(--ink)' }}>
          <thead style={{ background: 'var(--bg-card-subtle)' }}>
            <tr>
              <th scope="col" style={thStyle}>#</th>
              <th scope="col" style={thStyle}>Produto / NCM Entrada</th>
              <th scope="col" style={{ ...thStyle, textAlign: 'right' }}>Impostos XML</th>
              <th scope="col" style={{ ...thStyle, textAlign: 'right' }}>A Recolher Entrada</th>
              <th scope="col" style={{ ...thStyle, textAlign: 'right' }}>Recuperável (-)</th>
              <th scope="col" style={{ ...thStyle, textAlign: 'right' }}>CMV Total / Unit.</th>
              <th scope="col" style={thStyle}>Saída ERP (CFOP · CST/CSOSN · cClassTrib)</th>
              <th scope="col" style={thStyle}>Ações</th>
            </tr>
          </thead>
          <tbody>
            {demonstrativo.itens.map((it) => {
              const aberto = Boolean(expandidos[it.nItem]);
              const detalheId = `${baseId}-detalhe-${it.nItem}`;
              const erp = it.parametrizacaoSaidaErp;
              return (
                <React.Fragment key={`${it.nItem}-${it.cProd}`}>
                  <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td className="mono" style={{ padding: '7px 8px' }}>{it.nItem}</td>
                    <td style={{ padding: '7px 8px', maxWidth: 220 }}>
                      <div><strong>{it.cProd}</strong> — {it.xProd}</div>
                      <div className="mono" style={{ fontSize: '10.5px', color: 'var(--ink-2)' }}>NCM XML: {it.ncmEntradaXml}</div>
                    </td>
                    <td className="mono tabular-nums" style={{ padding: '7px 8px', textAlign: 'right' }}>{brl(it.impostosXml.totalDestacadoXml)}</td>
                    <td className="mono tabular-nums" style={{ padding: '7px 8px', textAlign: 'right', fontWeight: 700, color: it.debitosEntrada.totalDevidoEntradaItem > 0 ? 'var(--warn)' : 'var(--ink-2)' }}>
                      {brl(it.debitosEntrada.totalDevidoEntradaItem)}
                    </td>
                    <td className="mono tabular-nums" style={{ padding: '7px 8px', textAlign: 'right', color: 'var(--ok)' }}>
                      {brl(it.destinoContabilCpc16.totalRecuperavel)}
                    </td>
                    <td className="mono tabular-nums" style={{ padding: '7px 8px', textAlign: 'right' }}>
                      <div><strong>{brl(it.destinoContabilCpc16.cmvTotal)}</strong></div>
                      <div style={{ fontSize: '10.5px', color: 'var(--ink-2)' }}>{brl(it.destinoContabilCpc16.cmvUnitario)}/un</div>
                    </td>
                    <td className="mono" style={{ padding: '7px 8px' }}>
                      {erp.cfopSaidaInternaPr} · {erp.cstCsosnSaidaInternaB2C} · {erp.reformaSaida.cClassTribSaida}
                    </td>
                    <td style={{ padding: '7px 8px' }}>
                      <button
                        type="button"
                        aria-expanded={aberto}
                        aria-controls={detalheId}
                        onClick={() => alternarItem(it.nItem)}
                        style={{ ...btnTouchStyle, padding: '6px 10px', fontSize: '11px' }}
                      >
                        {aberto ? 'Ocultar' : 'Detalhes'}
                      </button>
                    </td>
                  </tr>
                  {aberto && (
                    <tr id={detalheId}>
                      <td colSpan={8} style={{ padding: 0 }}><DemonstrativoItemDetalhe it={it} /></td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
