'use client';

import React, { useDeferredValue, useId, useMemo, useState } from 'react';
import { DecimalHalfUp } from '@/lib/math/decimal-fiscal';
import { fmtBrlEstoque, fmtNumEstoque, toDecEstoque } from './estoque-cbs-formatters';
import type { CreditEstoqueEstadoHook } from './useCreditoEstoqueEstado';

export interface EstoqueApuracaoPanelProps {
  estado: CreditEstoqueEstadoHook;
}

export default function EstoqueApuracaoPanel({ estado }: EstoqueApuracaoPanelProps) {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO
  const uid = useId();
  const [faturamentoMensal, setFaturamentoMensal] = useState<string>('');
  const [aliqCbsPct, setAliqCbsPct] = useState<string>('10.4');
  const [subVisao, setSubVisao] = useState<'f150' | 'produto'>('f150');
  const [buscaProd, setBuscaProd] = useState<string>('');
  const buscaProdAdiada = useDeferredValue(buscaProd);
  const [pageSizeProd, setPageSizeProd] = useState<number>(25);
  const [paginaProd, setPaginaProd] = useState<number>(1);

  const resumoAgregado = useMemo(() => {
    const completo = estado.loteCompleto;
    const agrupamentos = completo?.agrupamentosF150 ?? [];

    let adValTot = new DecimalHalfUp(0);
    let adValImp = new DecimalHalfUp(0);
    let adValBc = new DecimalHalfUp(0);
    let adValCred = new DecimalHalfUp(0);
    let adValMensal = new DecimalHalfUp(0);
    let adValGrupos = 0;

    let pisMensal1980 = new DecimalHalfUp(0);
    let cofinsMensal1980 = new DecimalHalfUp(0);

    const adRemPorUnidade = new Map<
      string,
      {
        unidade: string;
        qtdTot: InstanceType<typeof DecimalHalfUp>;
        estImp: InstanceType<typeof DecimalHalfUp>;
        qtdBc: InstanceType<typeof DecimalHalfUp>;
        credEscriturado: InstanceType<typeof DecimalHalfUp>;
      }
    >();

    for (const a of agrupamentos) {
      const mod = String(a.modalidade_aliquota ?? 'AD_VALOREM').toUpperCase();
      const un = String(a.unidade_medida_grupo ?? 'UN').trim() || 'UN';
      const vTot = toDecEstoque(a.vl_tot_est);
      const imp = toDecEstoque(a.est_imp);
      const bc = toDecEstoque(a.vl_bc_est);
      const pisM = toDecEstoque(a.vl_cred_pis);
      const cofM = toDecEstoque(a.vl_cred_cofins);
      const credEscr = toDecEstoque(a.credito_escriturado);

      pisMensal1980 = pisMensal1980.plus(pisM);
      cofinsMensal1980 = cofinsMensal1980.plus(cofM);

      if (mod === 'AD_REM') {
        const atual = adRemPorUnidade.get(un) ?? {
          unidade: un,
          qtdTot: new DecimalHalfUp(0),
          estImp: new DecimalHalfUp(0),
          qtdBc: new DecimalHalfUp(0),
          credEscriturado: new DecimalHalfUp(0),
        };
        atual.qtdTot = atual.qtdTot.plus(vTot);
        atual.estImp = atual.estImp.plus(imp);
        atual.qtdBc = atual.qtdBc.plus(bc);
        atual.credEscriturado = atual.credEscriturado.plus(credEscr);
        adRemPorUnidade.set(un, atual);
      } else {
        adValTot = adValTot.plus(vTot);
        adValImp = adValImp.plus(imp);
        adValBc = adValBc.plus(bc);
        adValCred = adValCred.plus(credEscr);
        adValMensal = adValMensal.plus(pisM).plus(cofM);
        adValGrupos++;
      }
    }

    const cbsMensal1980 = pisMensal1980.plus(cofinsMensal1980);
    const total1980 = toDecEstoque(
      estado.resultadoApuracao?.espelho_1980?.vl_cred_cbs_estoque ??
        completo?.lote.credito_escriturado_total ??
        '0'
    );

    return {
      agrupamentos,
      adValorem: {
        grupos: adValGrupos,
        vTot: adValTot.toFixed(2),
        estImp: adValImp.toFixed(2),
        vlBcEst: adValBc.toFixed(2),
        creditoEscriturado: adValCred.toFixed(2),
        parcelaMensal: adValMensal.toFixed(2),
      },
      adRemLista: Array.from(adRemPorUnidade.values()).sort((a, b) =>
        a.unidade.localeCompare(b.unidade)
      ),
      espelho1980: {
        vlPis: estado.resultadoApuracao?.espelho_1980?.vl_pis ?? pisMensal1980.toFixed(2),
        vlCofins: estado.resultadoApuracao?.espelho_1980?.vl_cofins ?? cofinsMensal1980.toFixed(2),
        vlCredCbs: estado.resultadoApuracao?.espelho_1980?.vl_cred_cbs ?? cbsMensal1980.toFixed(2),
        vlCredCbsEstoque: total1980.toFixed(2),
      },
      creditoLegalTotal:
        estado.resultadoApuracao?.resumo.credito_legal_total ??
        completo?.lote.credito_legal_total ??
        '0.00',
      creditoEscrituradoTotal:
        estado.resultadoApuracao?.resumo.credito_escriturado_total ??
        completo?.lote.credito_escriturado_total ??
        '0.00',
      diferencaArredondamento:
        estado.resultadoApuracao?.resumo.diferenca_arredondamento ??
        completo?.lote.diferenca_arredondamento ??
        '0.00',
      creditoContingenteJudicial:
        estado.resultadoApuracao?.resumo.credito_contingente_judicial ??
        completo?.lote.credito_contingente_judicial ??
        '0.00',
    };
  }, [estado.loteCompleto, estado.resultadoApuracao]);

  const produtosFiltradosApur = useMemo(() => {
    const termo = buscaProdAdiada.trim().toLowerCase();
    if (!termo) return estado.resumoPorProduto;
    return estado.resumoPorProduto.filter(
      (p) =>
        p.sku.toLowerCase().includes(termo) ||
        p.ncm.toLowerCase().includes(termo) ||
        p.descricao_item.toLowerCase().includes(termo) ||
        p.motivos.some((m) => m.toLowerCase().includes(termo))
    );
  }, [buscaProdAdiada, estado.resumoPorProduto]);

  const totalPaginasProd = Math.max(1, Math.ceil(produtosFiltradosApur.length / pageSizeProd));
  const paginaProdSegura = Math.min(paginaProd, totalPaginasProd);
  const produtosPaginadosApur = useMemo(() => {
    const ini = (paginaProdSegura - 1) * pageSizeProd;
    return produtosFiltradosApur.slice(ini, ini + pageSizeProd);
  }, [pageSizeProd, paginaProdSegura, produtosFiltradosApur]);

  const busy = Boolean(estado.acaoEmAndamento);
  const lote = estado.loteCompleto?.lote;
  const processosSemTransito = (estado.loteCompleto?.processos ?? []).filter(
    (p) => String(p.ind_proc ?? '') === '1' && !Boolean(p.transito_em_julgado)
  );
  const temContingente =
    toDecEstoque(resumoAgregado.creditoContingenteJudicial).gt(0) ||
    processosSemTransito.length > 0;

  return (
    <div
      data-testid="painel-estoque-apuracao"
      style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
    >
      {/* Disparo Determinístico Python Decimal + RTC */}
      <div className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ flex: '1 1 260px' }}>
            <h3 style={{ margin: 0, fontSize: '14.5px', color: 'var(--ink)' }}>
              3A. Motor Determinístico (Python Decimal + Integração RTC)
            </h3>
            <p className="small muted" style={{ margin: '2px 0 0' }}>
              Calcula com precisão decimal estrita (ROUND_HALF_UP apenas na consolidação F150) e projeta absorção 12x.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div>
              <label htmlFor={`${uid}-fat-2027`} className="f">Faturamento Mensal 2027 (opcional R$)</label>
              <input
                id={`${uid}-fat-2027`}
                className="st-touch-target"
                style={{ minHeight: '44px', width: '190px' }}
                value={faturamentoMensal}
                onChange={(e) => setFaturamentoMensal(e.target.value)}
                placeholder="Ex.: 120000.00"
              />
            </div>

            <div>
              <label htmlFor={`${uid}-aliq-cbs`} className="f">Alíquota CBS Estimada (%)</label>
              <input
                id={`${uid}-aliq-cbs`}
                className="st-touch-target"
                style={{ minHeight: '44px', width: '140px' }}
                value={aliqCbsPct}
                onChange={(e) => setAliqCbsPct(e.target.value)}
              />
            </div>

            <button
              type="button"
              data-testid="btn-executar-apuracao-estoque"
              className="st-btn-primary st-touch-target"
              disabled={busy || !estado.loteAtivoId || lote?.status_lote === 'TRANSMITIDO'}
              onClick={() =>
                estado.executarApuracao({
                  faturamentoMensalEstimado2027: faturamentoMensal.trim() || null,
                  aliqCbsEstimadaPct: aliqCbsPct.trim() || null,
                })
              }
              style={{ minHeight: '44px', padding: '10px 16px', fontSize: '12.5px' }}
            >
              {estado.acaoEmAndamento === 'APURAR'
                ? 'Calculando no motor Decimal...'
                : 'Executar Apuração Determinística'}
            </button>
          </div>
        </div>
      </div>

      {/* Segregação Obrigatória Bloco A (AD_VALOREM R$) vs Bloco B (AD_REM Unidade Física) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))',
          gap: '16px',
        }}
      >
        <div className="card" data-testid="bloco-a-ad-valorem">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <h3 style={{ margin: 0, fontSize: '14px', color: 'var(--ink)' }}>
              Bloco A — Estoque AD_VALOREM (Valores em R$)
            </h3>
            <span className="badge blue">{resumoAgregado.adValorem.grupos} grupo(s)</span>
          </div>
          <p className="small muted" style={{ margin: '0 0 10px' }}>
            Crédito Apurado/Declarado (sujeito à homologação — CTN Art. 150)
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '12.5px' }}>
            <div className="card" style={{ padding: '8px 10px' }}>
              <div className="small muted">Estoque Total (VL_TOT_EST)</div>
              <strong className="tabular-nums">{fmtBrlEstoque(resumoAgregado.adValorem.vTot)}</strong>
            </div>
            <div className="card" style={{ padding: '8px 10px' }}>
              <div className="small muted">Exclusões (EST_IMP)</div>
              <strong className="tabular-nums">{fmtBrlEstoque(resumoAgregado.adValorem.estImp)}</strong>
            </div>
            <div className="card" style={{ padding: '8px 10px' }}>
              <div className="small muted">Base Elegível (VL_BC_EST)</div>
              <strong className="tabular-nums">{fmtBrlEstoque(resumoAgregado.adValorem.vlBcEst)}</strong>
            </div>
            <div className="card" style={{ padding: '8px 10px', borderColor: 'var(--ok)' }}>
              <div className="small muted">Crédito Apurado/Declarado · Parcela 1/12</div>
              <strong className="tabular-nums" style={{ color: 'var(--ok)' }}>
                {fmtBrlEstoque(resumoAgregado.adValorem.creditoEscriturado)} ({fmtBrlEstoque(resumoAgregado.adValorem.parcelaMensal)}/mês)
              </strong>
            </div>
          </div>
        </div>

        <div className="card" data-testid="bloco-b-ad-rem">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <h3 style={{ margin: 0, fontSize: '14px', color: 'var(--ink)' }}>
              Bloco B — Importações AD_REM (Por Unidade Física)
            </h3>
            <span className="badge blue">{resumoAgregado.adRemLista.length} unidade(s)</span>
          </div>
          <p className="small muted" style={{ margin: '0 0 10px' }}>
            Quantidades físicas segregadas por unidade (nunca somadas com valores em R$ do Bloco A).
          </p>
          {resumoAgregado.adRemLista.length === 0 ? (
            <p className="small muted">Nenhuma parcela AD_REM (DESC_EST 21/41) neste lote.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table aria-label="Importações AD_REM segregadas por unidade física" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ textAlign: 'left', padding: '5px 6px' }}>Unidade Física</th>
                    <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>Qtd Total</th>
                    <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>Qtd Elegível</th>
                    <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>Crédito (R$)</th>
                  </tr>
                </thead>
                <tbody>
                  {resumoAgregado.adRemLista.map((b) => (
                    <tr key={b.unidade} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                      <td className="mono" style={{ padding: '5px 6px' }}>{b.unidade}</td>
                      <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums">
                        {fmtNumEstoque(b.qtdTot, 4)} {b.unidade}
                      </td>
                      <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums">
                        {fmtNumEstoque(b.qtdBc, 4)} {b.unidade}
                      </td>
                      <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums">
                        <strong>{fmtBrlEstoque(b.credEscriturado)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Conciliação de Arredondamento & Espelho Registro 1980 */}
      <div className="card" data-testid="card-espelho-1980">
        <h3 style={{ margin: '0 0 8px', fontSize: '14px', color: 'var(--ink)' }}>
          Conciliação de Arredondamento &amp; Espelho do Registro 1980 (PGE)
        </h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: '10px',
            fontSize: '12.5px',
          }}
        >
          <div className="card" style={{ padding: '8px 10px' }}>
            <div className="small muted">Crédito Legal Apurado (Exato)</div>
            <strong className="tabular-nums">{fmtBrlEstoque(resumoAgregado.creditoLegalTotal)}</strong>
          </div>
          <div className="card" style={{ padding: '8px 10px' }}>
            <div className="small muted">Crédito Escriturado (F150) — sujeito à homologação — CTN Art. 150</div>
            <strong className="tabular-nums">{fmtBrlEstoque(resumoAgregado.creditoEscrituradoTotal)}</strong>
          </div>
          <div className="card" style={{ padding: '8px 10px' }}>
            <div className="small muted">Diferença de Arredondamento</div>
            <strong className="tabular-nums">{fmtBrlEstoque(resumoAgregado.diferencaArredondamento)}</strong>
          </div>
          <div className="card" style={{ padding: '8px 10px' }}>
            <div className="small muted">Espelho 1980 (Gerado pelo PGE — NÃO gravado no TXT)</div>
            <div className="mono" style={{ fontSize: '11.5px', marginTop: '2px' }}>
              PIS: {fmtBrlEstoque(resumoAgregado.espelho1980.vlPis)} · COFINS: {fmtBrlEstoque(resumoAgregado.espelho1980.vlCofins)} · CBS Total: {fmtBrlEstoque(resumoAgregado.espelho1980.vlCredCbsEstoque)}
            </div>
          </div>
        </div>
      </div>

      {/* Quadro Condicional de Crédito Contingente Judicial (sem trânsito em julgado) */}
      {temContingente && (
        <div className="card" data-testid="card-credito-contingente-judicial" style={{ borderLeft: '4px solid var(--warn)' }}>
          <h3 style={{ margin: '0 0 6px', fontSize: '14px', color: 'var(--ink)' }}>
            Crédito Contingente em Discussão Judicial (Não Bloqueante)
          </h3>
          <p className="small" style={{ margin: '0 0 6px' }}>
            Valor contingente em discussão: <strong className="tabular-nums">{fmtBrlEstoque(resumoAgregado.creditoContingenteJudicial)}</strong>.
            Processos judiciais sem trânsito em julgado utilizam a regra legal padrão no F150 e têm o registro F159 omitido até decisão definitiva.
          </p>
        </div>
      )}

      {/* Comparativo Simples Nacional (rtc-simples + ADI RFB nº 10/2026) */}
      {(() => {
        const virada = estado.resultadoApuracao?.projecao12x?.comparativoViradaSimples;
        const ehSimplesHibrido = lote?.regime_cbs_2027 === 'SIMPLES_HIBRIDO_REGULAR';
        if (!virada && !ehSimplesHibrido) return null;
        return (
          <div className="card" data-testid="card-comparativo-virada-simples" style={{ borderLeft: '4px solid var(--accent-emerald)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
              <h3 style={{ margin: 0, fontSize: '14px', color: 'var(--ink)' }}>
                Comparativo de Virada de Regime (Simples Híbrido × Regime Regular CBS)
              </h3>
              <span className="badge ok">ADI RFB nº 10/2026 (DOU 16/12/2026)</span>
            </div>
            <p className="small" style={{ margin: '0 0 6px', color: 'var(--ink)' }}>
              <strong>Enquadramento Oficial:</strong>{' '}
              {String(
                virada?.fundamentoCreditoEstoque ??
                  'ADI RFB nº 10, de 15/12/2026 (DOU 16/12/2026) — Simples Híbrido com crédito presumido de estoque (arts. 605 a 613 Dec. 12.955/2026).'
              )}
            </p>
            {virada && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '8px', marginBottom: '8px', fontSize: '12px' }}>
                {Boolean(virada.creditoPresumidoEstoqueEfetivoTotal) && (
                  <div className="card" style={{ padding: '6px 8px' }}>
                    <div className="small muted">Crédito Estoque Apurado (Total)</div>
                    <strong className="tabular-nums">{fmtBrlEstoque(virada.creditoPresumidoEstoqueEfetivoTotal)}</strong>
                  </div>
                )}
                {Boolean(virada.debitoCbsRegimeRegularMensal) && (
                  <div className="card" style={{ padding: '6px 8px' }}>
                    <div className="small muted">Débito CBS Mensal (Regular)</div>
                    <strong className="tabular-nums">{fmtBrlEstoque(virada.debitoCbsRegimeRegularMensal)}</strong>
                  </div>
                )}
                {Boolean(virada.cbsLiquidaMensalPosCredito) && (
                  <div className="card" style={{ padding: '6px 8px' }}>
                    <div className="small muted">CBS Líquida Pós-Crédito 1/12</div>
                    <strong className="tabular-nums">{fmtBrlEstoque(virada.cbsLiquidaMensalPosCredito)}</strong>
                  </div>
                )}
                {Boolean(virada.cbsIbsSimplesNacionalEstimado) && (
                  <div className="card" style={{ padding: '6px 8px' }}>
                    <div className="small muted">Referência RTC Simples Nacional</div>
                    <strong className="tabular-nums">{fmtBrlEstoque(virada.cbsIbsSimplesNacionalEstimado)}</strong>
                  </div>
                )}
              </div>
            )}
            <p className="small muted" style={{ margin: '0 0 4px' }}>
              {String(
                virada?.observacao ??
                  'No Simples Híbrido (CBS Regular), o crédito presumido sobre o estoque de abertura em 31/12/2026 é aproveitado em 12 parcelas mensais contra débitos de CBS.'
              )}
            </p>
            <p className="small" style={{ margin: 0, color: 'var(--warn)' }}>
              {String(
                virada?.notaJanelaCancelamentoOpcao ??
                  'Janela de cancelamento irretratável da opção pelo Simples Híbrido até 20/12/2026 (Resolução CGSN nº 194/2026).'
              )}
            </p>
          </div>
        );
      })()}

      {/* Alternador entre Agrupamentos F150 e Demonstrativo por Produto (SKU) */}
      <div className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
            marginBottom: '12px',
          }}
        >
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="btn-apuracao-visao-f150"
              aria-pressed={subVisao === 'f150'}
              onClick={() => setSubVisao('f150')}
              className={`${subVisao === 'f150' ? 'st-btn-primary' : 'st-btn-secondary'} st-touch-target`}
              style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12px' }}
            >
              Agrupamentos F150 &amp; Espelho 1980 ({resumoAgregado.agrupamentos.length})
            </button>
            <button
              type="button"
              data-testid="btn-apuracao-visao-produto"
              aria-pressed={subVisao === 'produto'}
              onClick={() => setSubVisao('produto')}
              className={`${subVisao === 'produto' ? 'st-btn-primary' : 'st-btn-secondary'} st-touch-target`}
              style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12px' }}
            >
              Demonstrativo por Produto (SKU) ({estado.resumoPorProduto.length})
            </button>
          </div>
        </div>

        {subVisao === 'f150' ? (
          resumoAgregado.agrupamentos.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              Nenhum agrupamento F150 gerado ainda. Execute a apuração determinística acima.
            </p>
          ) : (
            <div>
              <h3 style={{ margin: '0 0 8px', fontSize: '14px', color: 'var(--ink)' }}>
                Agrupamentos Consolidados F150 ({resumoAgregado.agrupamentos.length} linha(s))
              </h3>
              <div style={{ overflowX: 'auto' }}>
                <table aria-label="Agrupamentos consolidados para Registro F150" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                  <thead>
                    <tr>
                      <th scope="col" style={{ textAlign: 'left', padding: '5px 6px' }}>DESC_EST</th>
                      <th scope="col" style={{ textAlign: 'left', padding: '5px 6px' }}>Modalidade</th>
                      <th scope="col" style={{ textAlign: 'left', padding: '5px 6px' }}>Unidade</th>
                      <th scope="col" style={{ textAlign: 'left', padding: '5px 6px' }}>CST PIS/COFINS</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>VL_BC_EST</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>PIS/COFINS Mensal</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>Crédito Escriturado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resumoAgregado.agrupamentos.map((g, idx) => (
                      <tr key={String(g.id ?? idx)} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                        <td className="mono" style={{ padding: '5px 6px' }}>{String(g.desc_est)}</td>
                        <td style={{ padding: '5px 6px' }}>{String(g.modalidade_aliquota)}</td>
                        <td className="mono" style={{ padding: '5px 6px' }}>{String(g.unidade_medida_grupo)}</td>
                        <td className="mono" style={{ padding: '5px 6px' }}>{String(g.cst_pis)}/{String(g.cst_cofins)}</td>
                        <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums">
                          {String(g.modalidade_aliquota) === 'AD_REM'
                            ? `${fmtNumEstoque(g.vl_bc_est, 4)} ${String(g.unidade_medida_grupo)}`
                            : fmtBrlEstoque(g.vl_bc_est)}
                        </td>
                        <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums">
                          {fmtBrlEstoque(g.vl_cred_pis)} / {fmtBrlEstoque(g.vl_cred_cofins)}
                        </td>
                        <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums">
                          <strong>{fmtBrlEstoque(g.credito_escriturado)}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )
        ) : (
          <div data-testid="apuracao-demonstrativo-por-produto" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 240px' }}>
                <label htmlFor={`${uid}-busca-prod-apur`} className="f">
                  Filtrar demonstrativo por SKU, NCM ou descrição
                </label>
                <input
                  id={`${uid}-busca-prod-apur`}
                  className="st-touch-target"
                  style={{ minHeight: '44px', width: '100%' }}
                  value={buscaProd}
                  onChange={(e) => {
                    setBuscaProd(e.target.value);
                    setPaginaProd(1);
                  }}
                  placeholder="Ex.: MAT-001, 68118200..."
                />
              </div>
              <div>
                <label htmlFor={`${uid}-page-size-prod-apur`} className="f">Produtos por página</label>
                <select
                  id={`${uid}-page-size-prod-apur`}
                  className="st-touch-target"
                  style={{ minHeight: '44px', minWidth: '120px' }}
                  value={pageSizeProd}
                  onChange={(e) => {
                    setPageSizeProd(Number(e.target.value));
                    setPaginaProd(1);
                  }}
                >
                  <option value={25}>25 por página</option>
                  <option value={50}>50 por página</option>
                </select>
              </div>
            </div>

            <div role="status" aria-live="polite" className="small muted">
              Exibindo {produtosPaginadosApur.length} de {produtosFiltradosApur.length} produto(s) (Página {paginaProdSegura} de {totalPaginasProd}).
            </div>

            {produtosPaginadosApur.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>Nenhum produto encontrado para o filtro informado.</p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table aria-label="Demonstrativo analítico por produto SKU" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                  <thead>
                    <tr>
                      <th scope="col" style={{ textAlign: 'left', padding: '5px 6px' }}>SKU</th>
                      <th scope="col" style={{ textAlign: 'left', padding: '5px 6px' }}>Descrição</th>
                      <th scope="col" style={{ textAlign: 'left', padding: '5px 6px' }}>NCM / Tipo</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>Custo IRPJ</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>Exclusão</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>Base Elegível</th>
                      <th scope="col" style={{ textAlign: 'left', padding: '5px 6px' }}>Alíquota / Regra</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>CBS Total</th>
                      <th scope="col" style={{ textAlign: 'right', padding: '5px 6px' }}>Parcela 1/12</th>
                      <th scope="col" style={{ textAlign: 'left', padding: '5px 6px' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {produtosPaginadosApur.map((p) => {
                      const ehAdRem = p.modalidade_aliquota === 'AD_REM';
                      return (
                        <tr key={p.inventario_item_id} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                          <td className="mono" style={{ padding: '5px 6px' }}>{p.sku}</td>
                          <td style={{ padding: '5px 6px' }}>{p.descricao_item}</td>
                          <td className="mono" style={{ padding: '5px 6px' }}>{p.ncm} · {p.tipo_item_sped}</td>
                          <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums">{fmtBrlEstoque(p.custo_total_irpj)}</td>
                          <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums">
                            {ehAdRem ? `${fmtNumEstoque(p.est_imp, 4)} ${p.unidade_calculo}` : fmtBrlEstoque(p.est_imp)}
                          </td>
                          <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums">
                            {ehAdRem ? `${fmtNumEstoque(p.v_elegivel, 4)} ${p.unidade_calculo}` : fmtBrlEstoque(p.v_elegivel)}
                          </td>
                          <td style={{ padding: '5px 6px' }}>{p.aliquota_ou_regra}</td>
                          <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums"><strong>{fmtBrlEstoque(p.cbs_total_legal)}</strong></td>
                          <td style={{ padding: '5px 6px', textAlign: 'right' }} className="tabular-nums">{fmtBrlEstoque(p.cbs_mensal_1_12)}</td>
                          <td style={{ padding: '5px 6px' }}>
                            <span className={`badge ${p.status_consolidado === 'ELEGIVEL' ? 'ok' : p.status_consolidado === 'INELEGIVEL' ? 'red' : p.status_consolidado === 'PENDENTE_ANALISE' ? 'amber' : 'blue'}`}>
                              {p.status_consolidado}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {totalPaginasProd > 1 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  className="st-btn-secondary st-touch-target"
                  disabled={paginaProdSegura <= 1}
                  onClick={() => setPaginaProd((p) => Math.max(1, p - 1))}
                  style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
                >
                  ← Anterior
                </button>
                <span className="small muted">Página {paginaProdSegura} / {totalPaginasProd}</span>
                <button
                  type="button"
                  className="st-btn-secondary st-touch-target"
                  disabled={paginaProdSegura >= totalPaginasProd}
                  onClick={() => setPaginaProd((p) => Math.min(totalPaginasProd, p + 1))}
                  style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
                >
                  Próxima →
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
