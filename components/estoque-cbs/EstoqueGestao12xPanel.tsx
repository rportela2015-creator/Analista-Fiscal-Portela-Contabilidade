'use client';

import React, { useId, useState } from 'react';
import {
  fmtBrlEstoque,
  LABELS_9_ESTADOS_CREDITO,
} from './estoque-cbs-formatters';
import type { CreditEstoqueEstadoHook } from './useCreditoEstoqueEstado';

export interface EstoqueGestao12xPanelProps {
  estado: CreditEstoqueEstadoHook;
}

export default function EstoqueGestao12xPanel({ estado }: EstoqueGestao12xPanelProps) {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO
  const uid = useId();
  const [valoresUtilPorParcela, setValoresUtilPorParcela] = useState<Record<number, string>>({});
  const [tipoEvento, setTipoEvento] = useState<
    'DEV_COMPRA' | 'DEV_VENDA' | 'PERDA_SINISTRO' | 'BONIFICACAO' | 'OUTRO'
  >('DEV_COMPRA');
  const [dtHoraEvento, setDtHoraEvento] = useState<string>('2027-04-20T10:00:00Z');
  const [qtdEvento, setQtdEvento] = useState<string>('1');
  const [valorFiscalEvento, setValorFiscalEvento] = useState<string>('');
  const [aliqEfetivaPct, setAliqEfetivaPct] = useState<string>('9.25');
  const [obsEstorno, setObsEstorno] = useState<string>('');

  const busy = Boolean(estado.acaoEmAndamento);
  const gestao = estado.gestao12x;
  const resumo9 = gestao?.resumo9Estados;
  const cronograma = gestao?.cronograma12x ?? estado.loteCompleto?.cronograma12x ?? [];
  const eventosPos = gestao?.eventosPosEnvio ?? [];

  const handleRegistrarEstorno = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valorFiscalEvento.trim()) return;
    await estado.registrarEstornoArt611({
      tipo_evento: tipoEvento,
      dt_hora_evento: dtHoraEvento.trim(),
      quantidade_evento: qtdEvento.trim() || '0',
      valor_fiscal_evento: valorFiscalEvento.trim(),
      aliquota_efetiva_pct: aliqEfetivaPct.trim() || '9.25',
      observacao: obsEstorno.trim() || undefined,
    });
    setValorFiscalEvento('');
    setObsEstorno('');
  };

  return (
    <div
      data-testid="painel-estoque-gestao-12x"
      style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
    >
      {/* Aviso Legal + Painel dos 9 Estados do Crédito */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '14.5px', color: 'var(--ink)' }}>
              5A. Sub-Ledger do Crédito em 9 Estados &amp; Travas Legais
            </h3>
            <p className="small muted" style={{ margin: '2px 0 0' }}>
              Compensação exclusiva com débitos da própria CBS (12 parcelas mensais iguais e sucessivas). Expressamente vedado ressarcimento em espécie (LC nº 214/2025, art. 381, § 4º).
            </p>
          </div>
          <button
            type="button"
            className="st-btn-secondary st-touch-target"
            disabled={busy || !estado.loteAtivoId}
            onClick={() => estado.carregarGestao12x()}
            style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
          >
            Atualizar Sub-Ledger
          </button>
        </div>

        <div
          data-testid="grid-9-estados-credito"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
            gap: '8px',
          }}
        >
          {LABELS_9_ESTADOS_CREDITO.map((item) => {
            const val = resumo9 ? resumo9[item.chave] : '0.00';
            return (
              <div
                key={item.chave}
                data-testid={`estado-credito-${item.chave}`}
                className="card"
                style={{ padding: '8px 10px' }}
              >
                <div className="small muted" style={{ fontSize: '11px' }}>{item.titulo}</div>
                <strong className="tabular-nums" style={{ fontSize: '13.5px' }}>
                  {fmtBrlEstoque(val)}
                </strong>
              </div>
            );
          })}
        </div>
      </div>

      {/* Tabela Interativa das 12 Parcelas */}
      <div className="card">
        <h3 style={{ margin: '0 0 8px', fontSize: '14.5px', color: 'var(--ink)' }}>
          5B. Cronograma das 12 Parcelas Mensais (Utilização × Saldo Acumulado)
        </h3>
        {cronograma.length === 0 ? (
          <p className="small muted">Execute a apuração (Etapa 3) para gerar o cronograma de 12 parcelas.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table aria-label="Cronograma das 12 parcelas mensais de crédito CBS" data-testid="tabela-cronograma-12x" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
              <thead>
                <tr>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Parcela</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Competência</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Parcela Mensal</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Débito CBS Proj.</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Utilizado</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Estornado</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Saldo Acumulado</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Status</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Registrar Compensação</th>
                </tr>
              </thead>
              <tbody>
                {cronograma.map((row) => {
                  const num = Number(row.numero_parcela);
                  const inputId = `${uid}-util-p-${num}`;
                  const valDraft = valoresUtilPorParcela[num] ?? String(row.valor_utilizado ?? '0.00');
                  return (
                    <tr key={num} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                      <td className="mono" style={{ padding: '6px 8px' }}>{num} / 12</td>
                      <td className="mono" style={{ padding: '6px 8px' }}>{String(row.competencia)}</td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {fmtBrlEstoque(row.valor_parcela)}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {row.debito_cbs_projetado != null ? fmtBrlEstoque(row.debito_cbs_projetado) : '-'}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {fmtBrlEstoque(row.valor_utilizado ?? '0')}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {fmtBrlEstoque(row.valor_estornado ?? '0')}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        <strong>{fmtBrlEstoque(row.saldo_disponivel_acumulado ?? '0')}</strong>
                      </td>
                      <td style={{ padding: '6px 8px' }}>
                        <span className="badge blue">{String(row.status_parcela)}</span>
                      </td>
                      <td style={{ padding: '6px 8px' }}>
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                          <label htmlFor={inputId} className="sr-only">
                            Valor utilizado na parcela {num}
                          </label>
                          <input
                            id={inputId}
                            data-testid={`input-utilizar-parcela-${num}`}
                            style={{ minHeight: '44px', width: '96px' }}
                            value={valDraft}
                            onChange={(e) =>
                              setValoresUtilPorParcela((prev) => ({ ...prev, [num]: e.target.value }))
                            }
                          />
                          <button
                            type="button"
                            data-testid={`btn-utilizar-parcela-${num}`}
                            className="st-btn-secondary st-touch-target"
                            disabled={busy}
                            onClick={() =>
                              estado.registrarUtilizacao12x({
                                numero_parcela: num,
                                valor_utilizado: valDraft,
                              })
                            }
                            style={{ minHeight: '44px', padding: '6px 10px', fontSize: '11.5px' }}
                          >
                            Registrar
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Estorno Pós-Envio (Art. 611 Dec. 12.955/2026) */}
      <div className="card">
        <h3 style={{ margin: '0 0 6px', fontSize: '14.5px', color: 'var(--ink)' }}>
          5C. Registro de Devolução / Estorno Pós-Envio (Art. 611 Dec. 12.955/2026)
        </h3>
        <p className="small muted" style={{ margin: '0 0 10px' }}>
          Eventos posteriores à transmissão F150 não alteram o TXT já enviado: ajustam proporcionalmente o crédito na Apuração Assistida da CBS e reduzem parcelas futuras.
        </p>

        <form onSubmit={handleRegistrarEstorno} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px', alignItems: 'end' }}>
          <div>
            <label htmlFor={`${uid}-ev-tipo`} className="f">Tipo de Evento</label>
            <select
              id={`${uid}-ev-tipo`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={tipoEvento}
              onChange={(e) => setTipoEvento(e.target.value as typeof tipoEvento)}
            >
              <option value="DEV_COMPRA">Devolução de Compra (DEV_COMPRA)</option>
              <option value="DEV_VENDA">Devolução de Venda (DEV_VENDA)</option>
              <option value="PERDA_SINISTRO">Perda / Sinistro (PERDA_SINISTRO)</option>
              <option value="BONIFICACAO">Bonificação (BONIFICACAO)</option>
              <option value="OUTRO">Outro Evento Art. 611</option>
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-ev-dt`} className="f">Data/Hora Evento (ISO)</label>
            <input
              id={`${uid}-ev-dt`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={dtHoraEvento}
              onChange={(e) => setDtHoraEvento(e.target.value)}
              required
            />
          </div>

          <div>
            <label htmlFor={`${uid}-ev-qtd`} className="f">Quantidade</label>
            <input
              id={`${uid}-ev-qtd`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={qtdEvento}
              onChange={(e) => setQtdEvento(e.target.value)}
              required
            />
          </div>

          <div>
            <label htmlFor={`${uid}-ev-val`} className="f">Valor Fiscal Devolvido (R$)</label>
            <input
              id={`${uid}-ev-val`}
              data-testid="input-valor-estorno-art611"
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={valorFiscalEvento}
              onChange={(e) => setValorFiscalEvento(e.target.value)}
              placeholder="1000.00"
              required
            />
          </div>

          <div>
            <label htmlFor={`${uid}-ev-aliq`} className="f">Alíquota Efetiva (%)</label>
            <input
              id={`${uid}-ev-aliq`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={aliqEfetivaPct}
              onChange={(e) => setAliqEfetivaPct(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor={`${uid}-ev-obs`} className="f">Observação</label>
            <input
              id={`${uid}-ev-obs`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={obsEstorno}
              onChange={(e) => setObsEstorno(e.target.value)}
              placeholder="NF-e devolução..."
            />
          </div>

          <div>
            <button
              type="submit"
              data-testid="btn-registrar-estorno-art611"
              className="st-btn-primary st-touch-target"
              disabled={busy || !estado.loteAtivoId}
              style={{ minHeight: '44px', width: '100%', fontSize: '12.5px' }}
            >
              Registrar Estorno Art. 611
            </button>
          </div>
        </form>

        {eventosPos.length > 0 && (
          <div style={{ marginTop: '12px', fontSize: '12px' }}>
            <strong>Histórico de Estornos Pós-Envio ({eventosPos.length}):</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
              {eventosPos.map((ev) => (
                <li key={String(ev.id)}>
                  <span className="mono">{String(ev.tipo_evento)}</span> · Valor fiscal {fmtBrlEstoque(ev.valor_fiscal_evento)} · Crédito estornado:{' '}
                  <strong>{fmtBrlEstoque(ev.credito_afetado)}</strong> ({String(ev.status_processamento)})
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
