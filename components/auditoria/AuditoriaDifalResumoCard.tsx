'use client';

import React, { useCallback, useId } from 'react';
import { DecimalHalfEven } from '@/lib/math/decimal-fiscal';
import type {
  ItemDemonstrativoDifalPR,
  DemonstrativoConsolidadoDifalPR,
} from '@/lib/fiscal/difal-pr';
import { ItemDetailDrawer } from '@/components/ui';

function formatarBrl(val?: number): string {
  if (val === undefined || val === null || isNaN(val)) return 'R$ 0,00';
  return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export interface AuditoriaDifalResumoCardProps {
  apuracaoDifalNota: {
    resumoDifalNota: any;
    itensDiagnostico: Record<string, any>;
  } | null;
  demonstrativoDifalPR: DemonstrativoConsolidadoDifalPR | null;
  expandirDemonstrativoDifal: boolean;
  setExpandirDemonstrativoDifal: React.Dispatch<React.SetStateAction<boolean>>;
  notasDifalSessao: DemonstrativoConsolidadoDifalPR[];
  somatorioConsolidadoNotas: {
    qtdNotas: number;
    totalBaseDifal: number;
    totalDifalPrincipal: number;
    totalAntecipacaoArt16?: number;
    totalIcmsStEntrada?: number;
    totalFecop: number;
    totalDifalGeral: number;
    qtdItensTributados: number;
  };
  itemDifalSelecionado: ItemDemonstrativoDifalPR | null;
  setItemDifalSelecionado: (v: ItemDemonstrativoDifalPR | null) => void;
  onExportarRelatorio?: (format: 'html' | 'txt' | 'csv') => void | Promise<void>;
  pdfLoading?: boolean;
}

export default function AuditoriaDifalResumoCard({
  apuracaoDifalNota,
  demonstrativoDifalPR,
  expandirDemonstrativoDifal,
  setExpandirDemonstrativoDifal,
  notasDifalSessao,
  somatorioConsolidadoNotas,
  itemDifalSelecionado,
  setItemDifalSelecionado,
  onExportarRelatorio,
  pdfLoading = false,
}: AuditoriaDifalResumoCardProps) {
  const demonstrativoWrapperId = useId();
  const handleFecharDrawer = useCallback(() => {
    setItemDifalSelecionado(null);
  }, [setItemDifalSelecionado]);

  const resumo = apuracaoDifalNota?.resumoDifalNota;
  const somatorio = demonstrativoDifalPR?.somatorio;
  const totalDifalConsAtivo = somatorio?.totalDifalPrincipal ?? resumo?.totalDebitoDifal ?? 0;
  const totalFecop = somatorio?.totalFecop ?? resumo?.totalDebitoFecop ?? 0;
  const totalAntecArt16 = somatorio?.totalAntecipacaoArt16 ?? resumo?.totalAntecipacaoArt16 ?? 0;
  const totalIcmsStEntrada = somatorio?.totalIcmsStEntrada ?? resumo?.totalIcmsStEntrada ?? 0;
  const totalComplementoStEntrada =
    somatorio?.totalComplementoStEntrada ?? resumo?.totalComplementoStEntrada ?? 0;
  const origemDataPrazo = demonstrativoDifalPR?.prazoRecolhimento?.origemDataPrazo;
  const vencimentoDestda = demonstrativoDifalPR?.prazoRecolhimento?.vencimentoDestda;
  const competenciaApuracao = demonstrativoDifalPR?.prazoRecolhimento?.competenciaApuracao;
  const formasRecolhimentoResumo = somatorio?.formasRecolhimentoResumo ?? [];
  const ehSimplesPrazoCard = demonstrativoDifalPR?.perfilContribuinte === 'simples_nacional';
  const totalGeralEstadual =
    somatorio?.totalDifalGeral ??
    resumo?.totalGeralRecolher ??
    new DecimalHalfEven(totalDifalConsAtivo)
      .plus(totalFecop)
      .plus(totalAntecArt16)
      .plus(totalIcmsStEntrada)
      .plus(totalComplementoStEntrada)
      .toDecimalPlaces(2)
      .toNumber();
  const exigeRecolhimentoNota = Boolean(
    demonstrativoDifalPR?.exigeRecolhimento ?? resumo?.exigeRecolhimentoNaNota
  );
  const qtdDifalConsAtivo = somatorio?.qtdItensDifalConsumoAtivo ?? (
    (resumo?.qtdItensUsoConsumo ?? 0) + (resumo?.qtdItensAtivoImobilizado ?? 0)
  );
  const qtdAntecArt16 = somatorio?.qtdItensAntecipacaoArt16 ?? resumo?.qtdItensAntecipacaoArt16 ?? 0;
  const qtdStEntrada = somatorio?.qtdItensStEntradaArt11 ?? resumo?.qtdItensStEntradaArt11 ?? 0;

  return (
    <div role="region" aria-label="Apuração de DIFAL, FECOP e Antecipação Tributária PR">
      {(apuracaoDifalNota || demonstrativoDifalPR) && (
        <div
          className="card"
          style={{
            marginBottom: 14,
            padding: 14,
            borderRadius: 8,
            background: exigeRecolhimentoNota
              ? 'var(--accent-amber-subtle)'
              : 'var(--accent-emerald-glow)',
            border: exigeRecolhimentoNota
              ? '2px solid var(--accent-amber)'
              : '1px solid var(--border-accent)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: '18px' }}>
                {exigeRecolhimentoNota ? '⚠️' : '✅'}
              </span>
              <div>
                <h4
                  style={{
                    margin: 0,
                    fontSize: '14px',
                    color: exigeRecolhimentoNota ? 'var(--warn)' : 'var(--ok)',
                  }}
                >
                  {exigeRecolhimentoNota
                    ? 'APURAÇÃO DE DIFAL, FECOP & ANTECIPAÇÃO TRIBUTÁRIA (RICMS/PR)'
                    : 'DISPENSA DE DIFAL / ANTECIPAÇÃO NA ENTRADA (PR)'}
                </h4>
                <p
                  className="hint"
                  style={{
                    margin: '2px 0 0',
                    fontSize: '11.5px',
                    color: exigeRecolhimentoNota ? 'var(--warn)' : 'var(--ok)',
                  }}
                >
                  {exigeRecolhimentoNota
                    ? 'Foram identificadas obrigações estaduais e impacto no fluxo de caixa na entrada das mercadorias no Paraná.'
                    : 'Nenhuma mercadoria desta nota exige recolhimento de DIFAL ou Antecipação tributária estadual na entrada.'}
                </p>
              </div>
            </div>

            {exigeRecolhimentoNota && (
              <span
                className="badge mono"
                style={{ background: '#c2410c', color: '#ffffff', fontWeight: 700, fontSize: '12px' }}
              >
                Guia: {demonstrativoDifalPR?.prazoRecolhimento.guia || (resumo?.guiasNecessarias || []).join(', ') || 'GR-PR'}
              </span>
            )}
          </div>

          <div
            className="tabular-nums"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 10,
              marginTop: 12,
            }}
          >
            <div
              data-testid="card-difal-consumo-ativo"
              style={{ background: 'var(--bg-card)', padding: '8px 12px', borderRadius: 6, border: '1px solid #fed7aa' }}
            >
              <span style={{ color: 'var(--warn)', fontSize: '11px', display: 'block', fontWeight: 600 }}>
                1. DIFAL Base Dupla (Consumo/Ativo):
              </span>
              <strong style={{ fontSize: '14px', color: 'var(--warn)' }}>
                {formatarBrl(totalDifalConsAtivo)}
              </strong>
            </div>

            <div
              data-testid="card-fecop-pr"
              style={{ background: 'var(--bg-card)', padding: '8px 12px', borderRadius: 6, border: '1px solid #fed7aa' }}
            >
              <span style={{ color: 'var(--warn)', fontSize: '11px', display: 'block', fontWeight: 600 }}>
                2. FECOP 2% (Lei 18.573/2015 / Anexo XII):
              </span>
              <strong style={{ fontSize: '14px', color: 'var(--warn)' }}>
                {formatarBrl(totalFecop)}
              </strong>
            </div>

            <div
              data-testid="card-antecipacao-art16"
              style={{ background: 'var(--bg-card)', padding: '8px 12px', borderRadius: 6, border: '1px solid #fed7aa' }}
            >
              <span style={{ color: 'var(--warn)', fontSize: '11px', display: 'block', fontWeight: 600 }}>
                3. Antecipação Tributária Art. 16 (4% Revenda/Ind.):
              </span>
              <strong style={{ fontSize: '14px', color: 'var(--warn)' }}>
                {formatarBrl(totalAntecArt16)}
              </strong>
            </div>

            <div
              data-testid="card-icms-st-entrada-art11"
              style={{ background: 'var(--bg-card)', padding: '8px 12px', borderRadius: 6, border: '1px solid #fed7aa' }}
            >
              <span style={{ color: 'var(--warn)', fontSize: '11px', display: 'block', fontWeight: 600 }}>
                4. ICMS-ST Entrada (Art. 11 Anexo IX):
              </span>
              <strong style={{ fontSize: '14px', color: 'var(--warn)' }}>
                {formatarBrl(totalIcmsStEntrada)}
              </strong>
            </div>

            {totalComplementoStEntrada > 0 && (
              <div
                data-testid="card-complemento-st-origem"
                style={{ background: 'var(--bg-card)', padding: '8px 12px', borderRadius: 6, border: '1px solid #ea580c' }}
              >
                <span style={{ color: '#9a3412', fontSize: '11px', display: 'block', fontWeight: 700 }}>
                  Complemento ST Origem (Retido a Menor):
                </span>
                <strong style={{ fontSize: '14px', color: '#7c2d12' }}>
                  {formatarBrl(totalComplementoStEntrada)}
                </strong>
              </div>
            )}

            <div
              data-testid="card-total-debito-estadual"
              style={{
                background: exigeRecolhimentoNota
                  ? 'var(--accent-amber-subtle)'
                  : 'var(--accent-emerald-glow)',
                padding: '8px 12px',
                borderRadius: 6,
                border: exigeRecolhimentoNota
                  ? '1.5px solid var(--accent-amber)'
                  : '1px solid var(--border-accent)',
              }}
            >
              <span
                style={{
                  color: exigeRecolhimentoNota ? 'var(--warn)' : 'var(--ok)',
                  fontSize: '11px',
                  display: 'block',
                  fontWeight: 700,
                }}
              >
                5. Total Débito Estadual / Caixa:
              </span>
              <strong
                style={{
                  fontSize: '15px',
                  color: exigeRecolhimentoNota ? 'var(--warn)' : 'var(--ok)',
                }}
              >
                {formatarBrl(totalGeralEstadual)}
              </strong>
            </div>
          </div>

          {demonstrativoDifalPR && (
            <div
              data-testid="faixa-status-prazo-difal"
              aria-live="polite"
              style={{
                marginTop: 10,
                padding: '10px 12px',
                borderRadius: 6,
                background: 'var(--bg-card)',
                border: demonstrativoDifalPR.exigeRecolhimento ? '1px solid var(--accent-amber)' : '1px solid var(--border-accent)',
                fontSize: '11.5px',
                color: demonstrativoDifalPR.exigeRecolhimento ? 'var(--warn)' : 'var(--ok)',
                display: 'flex',
                flexWrap: 'wrap',
                gap: 14,
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
                <div>
                  <strong>Prazo Legal / Vencimento:</strong>{' '}
                  <span className="mono" style={{ fontWeight: 700 }}>
                    {demonstrativoDifalPR.prazoRecolhimento.dataVencimentoFormatada}
                  </span>{' '}
                  ({demonstrativoDifalPR.prazoRecolhimento.regraPrazo})
                  {competenciaApuracao && (
                    <span className="mono" style={{ marginLeft: 6 }}>
                      · Comp.: {competenciaApuracao}
                    </span>
                  )}
                  {vencimentoDestda && (
                    <span className="mono" style={{ marginLeft: 6 }}>
                      · DeSTDA: {vencimentoDestda}
                    </span>
                  )}
                  {origemDataPrazo === 'ESTIMADA_POR_DHEMI_CONFIRMAR_ENTRADA' && (
                    <span style={{ marginLeft: 6, fontWeight: 600, color: 'var(--warn)' }}>
                      (Estimada por dhEmi — confirmar entrada física PR)
                    </span>
                  )}
                </div>
                <div>
                  <strong>Guia / Código:</strong>{' '}
                  <span className="badge blue mono">{demonstrativoDifalPR.prazoRecolhimento.guia}</span>
                  {formasRecolhimentoResumo.length > 0 && (
                    <span className="mono" style={{ marginLeft: 6, fontSize: '10.5px' }}>
                      ({formasRecolhimentoResumo.map((f) => `${f.guia}:${f.statusCodigoReceita}`).join(' · ')})
                    </span>
                  )}
                </div>
                {demonstrativoDifalPR.prazoRecolhimento.codigosEfd.length > 0 && !ehSimplesPrazoCard && (
                  <div>
                    <strong>Códigos EFD:</strong>{' '}
                    <span className="mono">{demonstrativoDifalPR.prazoRecolhimento.codigosEfd.join(' / ')}</span>
                  </div>
                )}
                <div>
                  <strong>Itens Tributados:</strong>{' '}
                  <span className="mono tabular-nums" data-testid="contador-itens-tributados">
                    {demonstrativoDifalPR.somatorio.qtdItensTributados} / {demonstrativoDifalPR.somatorio.qtdItensAnalisados}
                  </span>
                  {(qtdDifalConsAtivo > 0 || qtdAntecArt16 > 0 || qtdStEntrada > 0) && (
                    <span className="mono" style={{ marginLeft: 6, fontSize: '11px' }}>
                      (DIFAL Cons./Ativo: {qtdDifalConsAtivo} · Antec. Art. 16: {qtdAntecArt16} · ST Entrada Art. 11: {qtdStEntrada})
                    </span>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                {onExportarRelatorio && (
                  <>
                    <button
                      type="button"
                      onClick={() => void onExportarRelatorio('html')}
                      disabled={pdfLoading}
                      className="mini min-h-[44px]"
                      style={{ minHeight: '44px', padding: '6px 10px', fontWeight: 600 }}
                      title="Exportar Laudo HTML/PDF com Demonstrativo Produto a Produto e Memória de Cálculo"
                    >
                      📄 HTML
                    </button>
                    <button
                      type="button"
                      onClick={() => void onExportarRelatorio('txt')}
                      disabled={pdfLoading}
                      className="mini min-h-[44px]"
                      style={{ minHeight: '44px', padding: '6px 10px', fontWeight: 600 }}
                      title="Exportar Memória de Cálculo completa em TXT"
                    >
                      📝 TXT
                    </button>
                    <button
                      type="button"
                      onClick={() => void onExportarRelatorio('csv')}
                      disabled={pdfLoading}
                      className="mini min-h-[44px]"
                      style={{ minHeight: '44px', padding: '6px 10px', fontWeight: 600 }}
                      title="Exportar Demonstrativo Produto a Produto DIFAL / Art. 16 em CSV"
                    >
                      📊 CSV
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setExpandirDemonstrativoDifal((v) => !v)}
                  aria-expanded={expandirDemonstrativoDifal}
                  aria-controls={demonstrativoWrapperId}
                  className="mini min-h-[44px]"
                  style={{ minHeight: '44px', padding: '6px 12px', fontWeight: 600 }}
                >
                  {expandirDemonstrativoDifal ? '▲ Ocultar Demonstrativo Produto a Produto' : '▼ Exibir Demonstrativo Produto a Produto'}
                </button>
              </div>
            </div>
          )}

          {notasDifalSessao.length > 1 && (
            <div
              style={{
                marginTop: 10,
                padding: '10px 12px',
                borderRadius: 6,
                background: 'var(--accent-blue-subtle)',
                border: '1px solid var(--accent-blue)',
                fontSize: '12px',
                color: 'var(--accent-blue)',
                display: 'flex',
                flexWrap: 'wrap',
                gap: 16,
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <strong>📚 Somatório Consolidado da Sessão ({somatorioConsolidadoNotas.qtdNotas} notas):</strong>
              </div>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }} className="tabular-nums">
                <span>Base Dupla Total: <b>{formatarBrl(somatorioConsolidadoNotas.totalBaseDifal)}</b></span>
                <span>DIFAL Cons./Ativo: <b>{formatarBrl(somatorioConsolidadoNotas.totalDifalPrincipal)}</b></span>
                <span>Antec. Art. 16: <b>{formatarBrl(somatorioConsolidadoNotas.totalAntecipacaoArt16 ?? 0)}</b></span>
                <span>ICMS-ST Entrada: <b>{formatarBrl(somatorioConsolidadoNotas.totalIcmsStEntrada ?? 0)}</b></span>
                <span>FECOP: <b>{formatarBrl(somatorioConsolidadoNotas.totalFecop)}</b></span>
                <span>Total Estadual: <b>{formatarBrl(somatorioConsolidadoNotas.totalDifalGeral)}</b></span>
                <span>Itens Tributados: <b>{somatorioConsolidadoNotas.qtdItensTributados}</b></span>
              </div>
            </div>
          )}

          {demonstrativoDifalPR && expandirDemonstrativoDifal && (
            <div id={demonstrativoWrapperId} style={{ marginTop: 12, overflowX: 'auto', background: 'var(--bg-card)', borderRadius: 6, border: '1px solid var(--border-muted)' }}>
              <table style={{ width: '100%', fontSize: '11.5px', borderCollapse: 'collapse' }} data-testid="tabela-demonstrativo-difal-pr">
                <thead>
                  <tr style={{ background: 'var(--bg-card-subtle)', borderBottom: '1px solid var(--border-medium)', color: 'var(--ink)', textAlign: 'left' }}>
                    <th scope="col" style={{ padding: '8px' }}>Cód.</th>
                    <th scope="col" style={{ padding: '8px' }}>Produto</th>
                    <th scope="col" style={{ padding: '8px' }}>NCM</th>
                    <th scope="col" style={{ padding: '8px' }}>CFOP / CST</th>
                    <th scope="col" style={{ padding: '8px' }}>Destinação</th>
                    <th scope="col" style={{ padding: '8px', textAlign: 'right' }}>Base Cálculo</th>
                    <th scope="col" style={{ padding: '8px', textAlign: 'right' }}>Alíq. Inter</th>
                    <th scope="col" style={{ padding: '8px', textAlign: 'right' }}>Alíq. Interna Efet. / FECOP</th>
                    <th scope="col" style={{ padding: '8px', textAlign: 'right' }}>DIFAL (Cons./Ativo)</th>
                    <th scope="col" style={{ padding: '8px', textAlign: 'right' }}>Antec. Art. 16</th>
                    <th scope="col" style={{ padding: '8px', textAlign: 'right' }}>MVA Aplicada</th>
                    <th scope="col" style={{ padding: '8px', textAlign: 'right' }}>BC-ST</th>
                    <th scope="col" style={{ padding: '8px', textAlign: 'right' }}>ICMS-ST Entrada</th>
                    <th scope="col" style={{ padding: '8px', textAlign: 'right' }}>FECOP</th>
                    <th scope="col" style={{ padding: '8px', textAlign: 'right' }}>Total Estadual</th>
                    <th scope="col" style={{ padding: '8px' }}>Status</th>
                    <th scope="col" style={{ padding: '8px' }}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {demonstrativoDifalPR.itens.map((it) => {
                    const baseTabela = it.exigeRecolhimento
                      ? (it.baseCalculoTributo ?? (it.baseDupla > 0 ? it.baseDupla : it.vOperacao))
                      : it.vOperacao;
                    const aliqEfet = it.aliqInternaEfetiva ?? it.aliqIntraPR;
                    const totalEstItem = it.valorTotalEstadual ?? it.valorDifalTotal;
                    const antecItem = it.valorAntecipacaoArt16 ?? 0;
                    const stEntradaItem = it.valorIcmsStEntrada ?? 0;
                    const bcStItem = it.baseCalculoSt ?? 0;
                    const mvaEfetivaValor =
                      it.mvaAplicadaTipo === 'ORIGINAL'
                        ? it.mvaOriginalPct
                        : (it.mvaAjustadaPct ?? it.mvaOriginalPct);
                    const mvaLabel =
                      mvaEfetivaValor !== undefined && mvaEfetivaValor > 0
                        ? `${mvaEfetivaValor.toFixed(2).replace('.', ',')}% (${it.mvaAplicadaTipo === 'ORIGINAL' ? 'Orig.' : 'Aj.'})`
                        : '—';
                    const cstDisplay = it.cstIcms || it.csosn || '—';

                    return (
                      <tr key={`${it.nItem}-${it.cProd}`} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td className="mono" style={{ padding: '6px 8px' }}>{it.cProd}</td>
                        <td style={{ padding: '6px 8px', maxWidth: 200 }}>{it.xProd}</td>
                        <td className="mono" style={{ padding: '6px 8px' }}>{it.NCM}</td>
                        <td className="mono" style={{ padding: '6px 8px' }}>
                          {it.CFOP || '—'}{it.cfopEntrada && it.cfopEntrada !== it.CFOP ? ` → ${it.cfopEntrada}` : ''} / {cstDisplay}
                        </td>
                        <td style={{ padding: '6px 8px' }}>{it.destinacao}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">{formatarBrl(baseTabela)}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">{it.aliqInter.toFixed(1)}%</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                          {aliqEfet.toFixed(1)}% / {it.fecop.toFixed(1)}%
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">{formatarBrl(it.valorDifalPrincipal)}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">{formatarBrl(antecItem)}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">{mvaLabel}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">{formatarBrl(bcStItem)}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">{formatarBrl(stEntradaItem)}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">{formatarBrl(it.valorFecop)}</td>
                        <td
                          style={{
                            padding: '6px 8px',
                            textAlign: 'right',
                            fontWeight: 700,
                            color: it.exigeRecolhimento ? 'var(--warn)' : 'var(--ink-2)',
                          }}
                          className="tabular-nums"
                        >
                          {formatarBrl(totalEstItem)}
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          <span className={`badge ${it.exigeRecolhimento ? 'amber' : 'green'}`} style={{ fontSize: '10px', whiteSpace: 'nowrap' }}>
                            {it.statusRotulo || (it.exigeRecolhimento ? 'Tributado' : 'Dispensado')}
                          </span>
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          <button
                            type="button"
                            onClick={() => setItemDifalSelecionado(it)}
                            className="mini min-h-[44px]"
                            style={{ minHeight: '44px', padding: '4px 10px', fontSize: '11px' }}
                          >
                            Inspecionar
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ background: 'var(--accent-amber-subtle)', borderTop: '2px solid var(--accent-amber)', fontWeight: 700, color: 'var(--warn)' }}>
                    <td colSpan={5} style={{ padding: '8px' }}>
                      SOMATÓRIO CONSOLIDADO ({demonstrativoDifalPR.somatorio.qtdItensTributados} de {demonstrativoDifalPR.somatorio.qtdItensAnalisados} itens tributados)
                    </td>
                    <td style={{ padding: '8px', textAlign: 'right' }} className="tabular-nums" data-testid="rodape-base-calculo">
                      {formatarBrl(demonstrativoDifalPR.somatorio.totalBaseCalculo ?? demonstrativoDifalPR.somatorio.totalBaseDifal)}
                    </td>
                    <td colSpan={2} style={{ padding: '8px' }} />
                    <td style={{ padding: '8px', textAlign: 'right' }} className="tabular-nums" data-testid="rodape-difal-consumo">
                      {formatarBrl(demonstrativoDifalPR.somatorio.totalDifalPrincipal)}
                    </td>
                    <td style={{ padding: '8px', textAlign: 'right' }} className="tabular-nums" data-testid="rodape-antec-art16">
                      {formatarBrl(demonstrativoDifalPR.somatorio.totalAntecipacaoArt16 ?? 0)}
                    </td>
                    <td style={{ padding: '8px', textAlign: 'right' }}>—</td>
                    <td style={{ padding: '8px', textAlign: 'right' }} className="tabular-nums" data-testid="rodape-base-st-entrada">
                      {formatarBrl(demonstrativoDifalPR.somatorio.totalBaseStEntrada ?? 0)}
                    </td>
                    <td style={{ padding: '8px', textAlign: 'right' }} className="tabular-nums" data-testid="rodape-icms-st-entrada">
                      {formatarBrl(demonstrativoDifalPR.somatorio.totalIcmsStEntrada ?? 0)}
                    </td>
                    <td style={{ padding: '8px', textAlign: 'right' }} className="tabular-nums" data-testid="rodape-fecop">
                      {formatarBrl(demonstrativoDifalPR.somatorio.totalFecop)}
                    </td>
                    <td style={{ padding: '8px', textAlign: 'right' }} className="tabular-nums" data-testid="rodape-total-estadual">
                      {formatarBrl(demonstrativoDifalPR.somatorio.totalDifalGeral)}
                    </td>
                    <td colSpan={2} style={{ padding: '8px' }}>
                      {demonstrativoDifalPR.prazoRecolhimento.guia}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {resumo?.alertasConsolidados && resumo.alertasConsolidados.length > 0 && (
            <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {resumo.alertasConsolidados.map((alerta: string, idx: number) => (
                <div
                  key={idx}
                  style={{
                    padding: '6px 10px',
                    borderRadius: 6,
                    fontSize: '11.5px',
                    background: alerta.includes('revogação') || alerta.includes('indevido') ? 'var(--accent-crimson-subtle)' : 'var(--accent-amber-subtle)',
                    border: alerta.includes('revogação') || alerta.includes('indevido') ? '1px solid var(--border-crimson)' : '1px solid var(--accent-amber)',
                    color: alerta.includes('revogação') || alerta.includes('indevido') ? 'var(--bad)' : 'var(--warn)',
                  }}
                >
                  {alerta}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <ItemDetailDrawer
        isOpen={Boolean(itemDifalSelecionado)}
        onClose={handleFecharDrawer}
        title={
          itemDifalSelecionado
            ? `${itemDifalSelecionado.statusRotulo || 'Apuração Estadual'} — Item #${itemDifalSelecionado.nItem} (${itemDifalSelecionado.cProd})`
            : 'Detalhes DIFAL / Antecipação PR'
        }
        subtitle={itemDifalSelecionado ? `${itemDifalSelecionado.xProd} · NCM ${itemDifalSelecionado.NCM}` : undefined}
      >
        {itemDifalSelecionado && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ background: 'var(--bg-card-subtle)', padding: 12, borderRadius: 8, border: '1px solid var(--border-muted)' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
                <div><b>CFOP / CST:</b> <span className="mono">{itemDifalSelecionado.CFOP || '—'}{itemDifalSelecionado.cfopEntrada && itemDifalSelecionado.cfopEntrada !== itemDifalSelecionado.CFOP ? ` → ${itemDifalSelecionado.cfopEntrada}` : ''} / {itemDifalSelecionado.cstIcms || itemDifalSelecionado.csosn || '—'}</span></div>
                <div><b>Destinação:</b> {itemDifalSelecionado.destinacao}</div>
                <div><b>Modalidade:</b> <span className="mono">{itemDifalSelecionado.modalidade || itemDifalSelecionado.statusRotulo || '—'}</span></div>
                <div><b>Consulta 48/2026:</b> {(itemDifalSelecionado.parcelaIbsCbsBcIcms ?? 0) > 0 ? `+ ${formatarBrl(itemDifalSelecionado.parcelaIbsCbsBcIcms)} na BC` : 'Sem acréscimo (0,00)'}</div>
                <div><b>Base da Operação:</b> <span className="tabular-nums">{formatarBrl(itemDifalSelecionado.vOperacao)}</span></div>
                <div><b>Base Cálculo Tributo:</b> <span className="tabular-nums">{formatarBrl(itemDifalSelecionado.baseCalculoTributo ?? (itemDifalSelecionado.baseDupla > 0 ? itemDifalSelecionado.baseDupla : itemDifalSelecionado.vOperacao))}</span></div>
                <div><b>Alíq. Inter / Interna Efet.:</b> <span className="tabular-nums">{itemDifalSelecionado.aliqInter.toFixed(1)}% / {(itemDifalSelecionado.aliqInternaEfetiva ?? itemDifalSelecionado.aliqIntraPR).toFixed(1)}%</span></div>
                <div><b>Diferimento Parcial Art. 28:</b> {itemDifalSelecionado.diferimentoParcialAplicado ? 'Aplicado (Carga 12%)' : 'Não aplicado'}</div>
                <div><b>DIFAL (Cons./Ativo):</b> <span className="tabular-nums">{formatarBrl(itemDifalSelecionado.valorDifalPrincipal)}</span></div>
                <div><b>Antecipação Art. 16:</b> <span className="tabular-nums">{formatarBrl(itemDifalSelecionado.valorAntecipacaoArt16 ?? 0)}</span></div>
                <div>
                  <b>MVA Aplicada:</b>{' '}
                  <span className="tabular-nums">
                    {itemDifalSelecionado.mvaOriginalPct !== undefined
                      ? `Orig. ${itemDifalSelecionado.mvaOriginalPct.toFixed(2)}% / Aj. ${(itemDifalSelecionado.mvaAjustadaPct ?? itemDifalSelecionado.mvaOriginalPct).toFixed(2)}% (${itemDifalSelecionado.mvaAplicadaTipo === 'ORIGINAL' ? 'Original' : itemDifalSelecionado.mvaAplicadaTipo === 'AJUSTADA' ? 'Ajustada' : 'N/A'})`
                      : '—'}
                  </span>
                </div>
                <div><b>Base Operação ST:</b> <span className="tabular-nums">{formatarBrl(itemDifalSelecionado.baseOperacaoSt ?? itemDifalSelecionado.vOperacao)}</span></div>
                <div><b>BC-ST (Art. 11 Anexo IX):</b> <span className="tabular-nums">{formatarBrl(itemDifalSelecionado.baseCalculoSt ?? 0)}</span></div>
                <div><b>ICMS-ST Entrada:</b> <span className="tabular-nums">{formatarBrl(itemDifalSelecionado.valorIcmsStEntrada ?? 0)}</span></div>
                <div><b>CEST Anexo IX / Regra:</b> <span className="mono">{itemDifalSelecionado.cestAplicadoAnexoIX || '—'}</span></div>
                <div><b>FECOP ({itemDifalSelecionado.fecop}%):</b> <span className="tabular-nums">{formatarBrl(itemDifalSelecionado.valorFecop)}</span></div>
                <div><b>Guia / Vencimento:</b> <span className="mono">{itemDifalSelecionado.guiaRecolhimento || 'DISPENSADO'}</span></div>
              </div>
              {itemDifalSelecionado.vencimento && (
                <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--ink-2)' }}>
                  <b>Prazo Legal:</b> {itemDifalSelecionado.vencimento}
                </div>
              )}
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border-muted)', fontSize: 13 }}>
                <b>Total Estadual a Recolher:</b>{' '}
                <span className="tabular-nums" style={{ fontWeight: 800, color: itemDifalSelecionado.exigeRecolhimento ? 'var(--warn)' : 'var(--ok)' }}>
                  {formatarBrl(itemDifalSelecionado.valorTotalEstadual ?? itemDifalSelecionado.valorDifalTotal)}
                </span>
              </div>
            </div>

            <div>
              <strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Fundamentação Legal:</strong>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--ink)', lineHeight: 1.5 }}>{itemDifalSelecionado.fundamento}</p>
              {itemDifalSelecionado.motivoDispensa && (
                <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--ok)', fontWeight: 600 }}>
                  Motivo da Dispensa: {itemDifalSelecionado.motivoDispensa}
                </p>
              )}
            </div>

            {itemDifalSelecionado.codigosEfd.length > 0 && !ehSimplesPrazoCard && (
              <div>
                <strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Códigos EFD / Guia:</strong>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {itemDifalSelecionado.codigosEfd.map((cod) => (
                    <span key={cod} className="badge blue mono" style={{ fontSize: 11 }}>{cod}</span>
                  ))}
                </div>
              </div>
            )}

            <div>
              <strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Memória de Cálculo Passo a Passo:</strong>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11.5, color: 'var(--ink)', lineHeight: 1.5 }}>
                {itemDifalSelecionado.memoriaCalculo.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </ItemDetailDrawer>
    </div>
  );
}
