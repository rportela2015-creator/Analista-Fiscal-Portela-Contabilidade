'use client';

import React, { useState } from 'react';
import type { RegimeTributario } from '@/lib/marco-legal';
import { DecimalHalfEven } from '@/lib/math/decimal-fiscal';
import {
  calcularComparativoSplitPayment,
  type ComparativoRegimesResultado,
  type PerfilClienteSaida,
  type ResultadoDetalhado,
} from '@/lib/precificacao';

export interface PrecificarSplitPaymentCardProps {
  section: 'blocoB' | 'blocoC_e_Regimes';
  regime: RegimeTributario;
  perfilSaida?: PerfilClienteSaida;
  ano?: number;
  quantidade?: number;
  despesasVarPct?: number;
  tipoEstabelecimento: 'comercio' | 'industria';
  resultado: ResultadoDetalhado | null;
  erroCalculo: string | null;
  decompPreco: any;
  compCusto: any;
  comparativo: ComparativoRegimesResultado | null;
  custosFixosTotais: number;
  setCustosFixosTotais: (v: number) => void;
}

export default function PrecificarSplitPaymentCard({
  section,
  regime,
  perfilSaida = 'B2B',
  ano,
  quantidade,
  despesasVarPct,
  tipoEstabelecimento,
  resultado,
  erroCalculo,
  decompPreco,
  compCusto,
  comparativo,
  custosFixosTotais,
  setCustosFixosTotais,
}: PrecificarSplitPaymentCardProps) {
  // Hook sempre no topo absoluto (scripts/hookcheck.mjs)
  const [escalaSplit, setEscalaSplit] = useState<'unitario' | 'lote'>('unitario');

  const anoEfetivo = ano ?? resultado?.ano ?? 2027;
  const qEfetiva =
    quantidade && quantidade > 0
      ? quantidade
      : resultado?.relatorioMargens?.quantidade && resultado.relatorioMargens.quantidade > 0
      ? resultado.relatorioMargens.quantidade
      : 1;
  const despVarPctEfetivo =
    despesasVarPct ?? resultado?.relatorioMargens?.despesasVariaveisPct ?? 0;

  if (section === 'blocoB') {
    if (erroCalculo) {
      return (
        <div className="card note critico">
          <b>Falha no Cálculo:</b> {erroCalculo}
        </div>
      );
    }
    if (!resultado) return null;

    const splitComp =
      resultado.comparativoSplitPayment ??
      calcularComparativoSplitPayment({
        vNF: resultado.preco.precoFinal,
        cbsValor: resultado.preco.vCBS,
        ibsValor: resultado.preco.vIBS,
        regime,
        anoApuracao: anoEfetivo,
        quantidade: qEfetiva,
      });

    const tribDentroVal = resultado.relatorioMargens?.tributosVendaPorDentro ?? resultado.preco.vICMS;
    const ivaDualSemIs = resultado.relatorioMargens?.ivaDualPorFora ?? resultado.preco.vCBS + resultado.preco.vIBS;
    const isVal = resultado.preco.vIS ?? resultado.relatorioMargens?.impostoSeletivoValor ?? 0;
    const custoUnitVal =
      resultado.relatorioMargens?.custoUnitarioReal ??
      compCusto?.custoUnitarioReal ??
      resultado.entrada.custoLiquido;
    const fatiasBarra = decompPreco
      ? [
          decompPreco.custo,
          decompPreco.dv,
          decompPreco.tribDentro,
          decompPreco.irpj,
          decompPreco.ivaDual,
          ...(decompPreco.is ? [decompPreco.is] : []),
          decompPreco.margemLiq,
        ]
      : [];

    const splitRetidoExibir =
      escalaSplit === 'lote'
        ? splitComp.comSplitPayment.splitRetidoBancarioLote
        : splitComp.comSplitPayment.splitRetidoBancarioUnit;
    const liqComSplitExibir =
      escalaSplit === 'lote'
        ? splitComp.comSplitPayment.valorLiquidoRecebidoNoAtoLote
        : splitComp.comSplitPayment.valorLiquidoRecebidoNoAtoUnit;
    const liqSemSplitExibir =
      escalaSplit === 'lote'
        ? splitComp.semSplitPayment.valorLiquidoRecebidoNoAtoLote
        : splitComp.semSplitPayment.valorLiquidoRecebidoNoAtoUnit;
    const guiaSemSplitExibir =
      escalaSplit === 'lote'
        ? splitComp.semSplitPayment.saldoIbsCbsGuiaVencimentoLote
        : splitComp.semSplitPayment.saldoIbsCbsGuiaVencimentoUnit;
    const deltaCaixaExibir =
      escalaSplit === 'lote'
        ? splitComp.deltaCaixaImediatoLote
        : splitComp.deltaCaixaImediatoUnit;

    return (
      <div className="card" style={{ background: 'var(--bg-surface-card)', border: '1px solid var(--border-medium)', marginBottom: 20 }}>
        <h3 style={{ margin: '0 0 12px', color: 'var(--ink)' }}>
          Bloco B — Formação de Preço e Demonstração de Resultados
        </h3>

        <div className="tabular-nums" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
          <div style={{ background: 'var(--bg-card)', padding: 12, borderRadius: 6, border: '1px solid var(--border-muted)' }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--ink-2)' }}>Preço Venda Líquido (vProdLiq):</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 700, color: 'var(--ink)' }}>
              R$ {resultado.preco.vProdLiq.toFixed(2)}
            </div>
          </div>

          <div style={{ background: 'var(--accent-emerald-glow)', border: '2px solid var(--ok)', padding: 12, borderRadius: 6 }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--ok)' }}>Preço de Venda Final na Nota (vNF):</div>
            <div style={{ fontSize: '1.4rem', fontWeight: 900, color: 'var(--ok)' }}>
              R$ {resultado.preco.precoFinal.toFixed(2)}
            </div>
          </div>
        </div>

        {decompPreco && (
          <div style={{ marginBottom: 18, background: 'var(--bg-card)', padding: 14, borderRadius: 6, border: '1px solid var(--border-muted)' }}>
            <div className="tabular-nums" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink-2)', textTransform: 'uppercase' }}>
                Decomposição Visual do Preço de Venda (100% vNF)
              </span>
              <span style={{ fontSize: '11px', color: 'var(--ink-2)' }}>
                Total Nota: R$ {resultado.preco.precoFinal.toFixed(2)}
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                height: 32,
                width: '100%',
                borderRadius: 8,
                overflow: 'hidden',
                boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.1)',
                background: 'var(--bg-card-subtle)',
              }}
              role="img"
              aria-label="Gráfico de barras da composição do preço de venda"
            >
              {[...fatiasBarra].map((fatia, i) =>
                fatia.pct > 0 ? (
                  <div
                    key={i}
                    style={{ width: `${fatia.pct}%`, background: fatia.cor, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: 700 }}
                    title={`${fatia.label}: R$ ${fatia.valor.toFixed(2)} (${fatia.pct}%)`}
                  >
                    {fatia.pct >= (i === 0 ? 10 : 7) ? `${fatia.pct}%` : ''}
                  </div>
                ) : null
              )}
            </div>

            <div className="tabular-nums" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginTop: 12, fontSize: '11px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, background: decompPreco.custo.cor, borderRadius: 2 }} />
                <span>Custo Real: <b>R$ {decompPreco.custo.valor.toFixed(2)}</b> ({decompPreco.custo.pct}%)</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, background: decompPreco.dv.cor, borderRadius: 2 }} />
                <span>Desp. Var.: <b>R$ {decompPreco.dv.valor.toFixed(2)}</b> ({decompPreco.dv.pct}%)</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, background: decompPreco.tribDentro.cor, borderRadius: 2 }} />
                <span>Tributos Dentro: <b>R$ {decompPreco.tribDentro.valor.toFixed(2)}</b> ({decompPreco.tribDentro.pct}%)</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, background: decompPreco.irpj.cor, borderRadius: 2 }} />
                <span>IRPJ/CSLL: <b>R$ {decompPreco.irpj.valor.toFixed(2)}</b> ({decompPreco.irpj.pct}%)</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, background: decompPreco.ivaDual.cor, borderRadius: 2 }} />
                <span>IVA Dual (CBS+IBS): <b>R$ {decompPreco.ivaDual.valor.toFixed(2)}</b> ({decompPreco.ivaDual.pct}%)</span>
              </div>
              {decompPreco.is && decompPreco.is.valor > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 10, height: 10, background: decompPreco.is.cor, borderRadius: 2 }} />
                  <span>Imposto Seletivo: <b>R$ {decompPreco.is.valor.toFixed(2)}</b> ({decompPreco.is.pct}%)</span>
                </div>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, background: decompPreco.margemLiq.cor, borderRadius: 2 }} />
                <span style={{ color: 'var(--ok)', fontWeight: 700 }}>Margem Líq.: <b>R$ {decompPreco.margemLiq.valor.toFixed(2)}</b> ({decompPreco.margemLiq.pct}%)</span>
              </div>
            </div>
          </div>
        )}

        <div
          data-testid="card-comparativo-split-payment"
          style={{
            marginBottom: 14,
            padding: 12,
            borderRadius: 6,
            border: '1px solid rgba(16, 185, 129, 0.4)',
            background: 'var(--bg-surface-subtle)',
            fontSize: '0.82rem',
          }}
          className="tabular-nums"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <strong style={{ color: 'var(--ok)' }}>
              🏦 Demonstração Financeira e Fiscal: Com Split Payment × Sem Split Payment
            </strong>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }} role="group" aria-label="Escala do Split Payment">
              <button
                type="button"
                className={escalaSplit === 'unitario' ? 'btn st-touch-target' : 'btn-secundario st-touch-target'}
                aria-pressed={escalaSplit === 'unitario'}
                onClick={() => setEscalaSplit('unitario')}
                style={{ minHeight: '44px', padding: '4px 10px', fontSize: '11.5px' }}
              >
                Unitário
              </button>
              <button
                type="button"
                className={escalaSplit === 'lote' ? 'btn st-touch-target' : 'btn-secundario st-touch-target'}
                aria-pressed={escalaSplit === 'lote'}
                onClick={() => setEscalaSplit('lote')}
                style={{ minHeight: '44px', padding: '4px 10px', fontSize: '11.5px' }}
              >
                Lote ({qEfetiva} un)
              </button>
            </div>
          </div>

          <div style={{ fontSize: '11.5px', color: 'var(--ink-2)', marginBottom: 8 }}>
            {splitComp.motivoLegal}
          </div>

          <table style={{ width: '100%', fontSize: '0.8rem', borderCollapse: 'collapse', background: 'var(--bg-card)', borderRadius: 4 }}>
            <thead>
              <tr style={{ background: 'var(--bg-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border-muted)' }}>
                <th style={{ padding: '6px 8px' }}>Indicador ({escalaSplit === 'lote' ? `Lote ${qEfetiva} un` : 'Unitário'})</th>
                <th style={{ padding: '6px 8px', textAlign: 'right' }}>Com Split Payment</th>
                <th style={{ padding: '6px 8px', textAlign: 'right' }}>Sem Split Payment</th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <td style={{ padding: '6px 8px' }}>Retenção Bancária no Ato (CBS + IBS)</td>
                <td style={{ padding: '6px 8px', textAlign: 'right', color: 'var(--bad)', fontWeight: 700 }}>
                  R$ {splitRetidoExibir.toFixed(2)}
                </td>
                <td style={{ padding: '6px 8px', textAlign: 'right' }}>R$ 0.00</td>
              </tr>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <td style={{ padding: '6px 8px' }}>Valor Líquido Recebido no Ato</td>
                <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 700 }}>
                  R$ {liqComSplitExibir.toFixed(2)}
                </td>
                <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 700, color: 'var(--ok)' }}>
                  R$ {liqSemSplitExibir.toFixed(2)}
                </td>
              </tr>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <td style={{ padding: '6px 8px' }}>Saldo IBS/CBS Guia no Vencimento</td>
                <td style={{ padding: '6px 8px', textAlign: 'right', color: 'var(--ok)' }}>R$ 0.00 (Extinto no ato)</td>
                <td style={{ padding: '6px 8px', textAlign: 'right', color: 'var(--warn)', fontWeight: 700 }}>
                  R$ {guiaSemSplitExibir.toFixed(2)}
                </td>
              </tr>
              <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <td style={{ padding: '6px 8px' }}>Diferença de Caixa Imediato (Δ Caixa)</td>
                <td colSpan={2} style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 700, color: deltaCaixaExibir < 0 ? 'var(--bad)' : 'var(--ink)' }}>
                  R$ {deltaCaixaExibir.toFixed(2)}
                </td>
              </tr>
              <tr>
                <td style={{ padding: '6px 8px' }}>Status Crédito Cliente B2B</td>
                <td style={{ padding: '6px 8px', textAlign: 'right', fontSize: '11px', color: 'var(--ok)', fontWeight: 600 }}>
                  {splitComp.comSplitPayment.statusCreditoClienteB2B === 'APROPRIAVEL_IMEDIATO_ART_27'
                    ? 'Apropriável Imediato (Art. 27 LC 214/25)'
                    : 'Não Aplicável'}
                </td>
                <td style={{ padding: '6px 8px', textAlign: 'right', fontSize: '11px', color: 'var(--warn)', fontWeight: 600 }}>
                  {splitComp.semSplitPayment.statusCreditoClienteB2B === 'A_APROPRIAR_AGUARDANDO_EXTINCAO_ART_47'
                    ? 'A Apropriar — Aguardando Extinção (Art. 47)'
                    : 'Não Aplicável'}
                </td>
              </tr>
            </tbody>
          </table>

          <div style={{ marginTop: 8, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 8, color: 'var(--ink-2)', fontSize: '11.5px' }}>
            <div>
              Split Padrão (Bruto destacado):{' '}
              <b>R$ {(resultado.apuracaoCaixa.retencaoSplitPadraoBruto ?? 0).toFixed(2)}</b> · Em conta:{' '}
              <b>R$ {(resultado.apuracaoCaixa.entradaLiquidaContaBruto ?? resultado.preco.precoFinal).toFixed(2)}</b>
            </div>
            <div>
              Split Inteligente (Líquido Art. 32 §1º):{' '}
              <b>R$ {(resultado.apuracaoCaixa.retencaoSplitInteligenteLiquido ?? 0).toFixed(2)}</b> · Em conta:{' '}
              <b>R$ {(resultado.apuracaoCaixa.entradaLiquidaContaInteligente ?? resultado.apuracaoCaixa.entradaLiquidaConta).toFixed(2)}</b>
            </div>
            <div>
              Alívio Capital de Giro (Inteligente vs Bruto):{' '}
              <b style={{ color: 'var(--ok)' }}>+ R$ {(resultado.apuracaoCaixa.impactoCapitalGiroSplit ?? 0).toFixed(2)}</b>
            </div>
          </div>
        </div>

        <table className="tabular-nums" style={{ width: '100%', fontSize: '0.85rem' }}>
          <tbody>
            <tr>
              <td>Preço de Venda Líquido (vProdLiq):</td>
              <td style={{ textAlign: 'right', fontWeight: 600 }}>
                R$ {resultado.preco.vProdLiq.toFixed(2)}
              </td>
            </tr>
            <tr>
              <td>(+) Tributos de Saída por Dentro (ICMS / DAS):</td>
              <td style={{ textAlign: 'right', fontWeight: 600 }}>
                R$ {tribDentroVal.toFixed(2)}
              </td>
            </tr>
            <tr>
              <td>(+) IVA Dual por Fora (CBS: R$ {resultado.preco.vCBS.toFixed(2)} + IBS: R$ {resultado.preco.vIBS.toFixed(2)}):</td>
              <td style={{ textAlign: 'right', fontWeight: 600 }}>
                R$ {ivaDualSemIs.toFixed(2)}
              </td>
            </tr>
            {isVal > 0 && (
              <tr data-testid="linha-imposto-seletivo-blocob">
                <td>(+) Imposto Seletivo (IS — MP nº 1.399/2026):</td>
                <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--warn)' }}>
                  + R$ {isVal.toFixed(2)}
                </td>
              </tr>
            )}
            <tr style={{ background: 'var(--accent-emerald-glow)', fontWeight: 700 }}>
              <td>(=) Preço de Venda Final na Nota (vNF):</td>
              <td style={{ textAlign: 'right', color: 'var(--ok)' }}>
                R$ {resultado.preco.precoFinal.toFixed(2)}
              </td>
            </tr>
            <tr>
              <td>(-) Custo Unitário Efetivo (CPC 16):</td>
              <td style={{ textAlign: 'right', color: 'var(--bad)' }}>
                - R$ {custoUnitVal.toFixed(2)}
              </td>
            </tr>
            <tr data-testid="linha-despesas-variaveis-blocob">
              <td>(-) Despesas Variáveis / Operacionais / Comissão ({despVarPctEfetivo.toFixed(1)}%):</td>
              <td style={{ textAlign: 'right', color: 'var(--bad)' }}>
                - R$ {resultado.resultado.despesasVariaveis.toFixed(2)}
              </td>
            </tr>
            <tr>
              <td>(-) Provisão de IRPJ e CSLL ({regime}):</td>
              <td style={{ textAlign: 'right', color: 'var(--bad)' }}>
                - R$ {resultado.resultado.irpjCsll.toFixed(2)}
              </td>
            </tr>
            <tr style={{ borderTop: '2px solid var(--border-medium)', fontWeight: 700, background: 'var(--accent-emerald-glow)' }}>
              <td>(=) Margem Líquida Real Realizada:</td>
              <td style={{ textAlign: 'right', color: 'var(--ok)', fontSize: '1rem' }}>
                R$ {resultado.resultado.lucroLiquido.toFixed(2)} ({resultado.resultado.margemRealizadaPct.toFixed(1)}%)
              </td>
            </tr>
            <tr>
              <td>Margem de Contribuição Unitária:</td>
              <td style={{ textAlign: 'right', fontWeight: 600 }}>
                R$ {(resultado.relatorioMargens?.margemContribuicaoUnitaria ?? resultado.resultado.margemContribuicaoUnit).toFixed(2)} ({resultado.resultado.indiceMcPct.toFixed(1)}%)
              </td>
            </tr>
            <tr style={{ background: 'var(--accent-emerald-glow)' }}>
              <td>
                {perfilSaida === 'B2C'
                  ? 'Crédito Fiscal Transferido (Saída B2C — Consumidor Final):'
                  : 'Crédito Transferido para Cliente B2B:'}
                {resultado.relatorioMargens?.creditoB2bFundamentoLegal && (
                  <div style={{ fontSize: '11px', color: 'var(--ink-2)' }}>
                    {resultado.relatorioMargens.creditoB2bFundamentoLegal}
                  </div>
                )}
              </td>
              <td style={{ textAlign: 'right', color: 'var(--ok)', fontWeight: 700 }}>
                R$ {(resultado.relatorioMargens?.creditoTransferidoClienteB2B ?? 0).toFixed(2)}
              </td>
            </tr>
            <tr>
              <td>Custo Efetivo Líquido para o Cliente {perfilSaida}:</td>
              <td style={{ textAlign: 'right', color: 'var(--accent-blue)', fontWeight: 700 }}>
                R${' '}
                {(
                  resultado.relatorioMargens?.custoEfetivoClienteB2B ??
                  new DecimalHalfEven(resultado.preco.precoFinal)
                    .minus(resultado.relatorioMargens?.creditoTransferidoClienteB2B ?? 0)
                    .toDecimalPlaces(2)
                    .toNumber()
                ).toFixed(2)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <>
      {resultado && (
        <div className="card tabular-nums" style={{ marginTop: 20, marginBottom: 24, padding: 16, background: 'var(--bg-card-subtle)', border: '1.5px solid var(--border-medium)' }}>
          <div style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0, color: 'var(--ink)', fontSize: '1.1rem' }}>
              📌 Bloco C — Resumo Executivo Gerencial
            </h3>
            <p className="hint" style={{ margin: '3px 0 0' }}>
              Tríade decisória contábil-comercial: Custo Efetivo de Entrada, Retorno Líquido Real e Preço Final ao Consumidor / Destinatário.
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
            <div style={{ background: 'var(--accent-crimson-subtle)', border: '2px solid var(--border-crimson)', borderRadius: 8, padding: '16px 18px', textAlign: 'center' }}>
              <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--bad)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>
                Custo Efetivo de Entrada Unitário
              </div>
              <div style={{ fontSize: '24px', fontWeight: 900, color: 'var(--bad)', lineHeight: 1.2 }}>
                R$ {compCusto.custoUnitarioReal.toFixed(2)}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--bad)', marginTop: 4, fontWeight: 600 }}>
                Líquido de Tributos Recuperáveis (CPC 16)
              </div>
            </div>

            <div style={{ background: 'var(--accent-emerald-glow)', border: '2px solid var(--border-accent)', borderRadius: 8, padding: '16px 18px', textAlign: 'center' }}>
              <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--ok)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>
                Margem Líquida Realizada (%)
              </div>
              <div style={{ fontSize: '24px', fontWeight: 900, color: 'var(--ok)', lineHeight: 1.2 }}>
                {resultado.resultado.margemRealizadaPct.toFixed(1)}%
              </div>
              <div style={{ fontSize: '11px', color: 'var(--ok)', marginTop: 4, fontWeight: 600 }}>
                R$ {resultado.resultado.lucroLiquido.toFixed(2)} por unidade vendida
              </div>
            </div>

            <div style={{ background: 'var(--accent-blue-subtle)', border: '2px solid var(--accent-blue)', borderRadius: 8, padding: '16px 18px', textAlign: 'center' }}>
              <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-blue)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>
                Preço de Venda Sugerido (vNF)
              </div>
              <div style={{ fontSize: '24px', fontWeight: 900, color: 'var(--accent-blue)', lineHeight: 1.2 }}>
                R$ {resultado.preco.precoFinal.toFixed(2)}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--accent-blue)', marginTop: 4, fontWeight: 600 }}>
                vProd Líquido: R$ {resultado.preco.vProdLiq.toFixed(2)} + Tributos
              </div>
            </div>
          </div>
        </div>
      )}

      {resultado?.relatorioMargens && (
        <div className="card tabular-nums" style={{ marginTop: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0 }}>📊 Governança Contábil, Ponto de Equilíbrio &amp; Arbitramento (CPC 16 / RIR 2018)</h3>
              <p className="hint" style={{ margin: '3px 0 0' }}>
                Auditoria de integridade patrimonial, teste de impairment de estoques e limites fiscais de custeio.
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label htmlFor="custos-fixos-input" style={{ fontSize: '12px', fontWeight: 600 }}>Custos Fixos do Período (R$):</label>
              <input
                id="custos-fixos-input"
                type="number"
                step="500"
                value={custosFixosTotais}
                onChange={(e) => setCustosFixosTotais(Number(e.target.value))}
                style={{ width: 120, padding: '4px 8px' }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16 }}>
            <div style={{ background: 'var(--bg-card-subtle)', padding: 14, borderRadius: 8, border: '1px solid var(--border-muted)' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink-2)', textTransform: 'uppercase', marginBottom: 6 }}>
                1. Teste de Valor Realizável Líquido (CPC 16)
              </div>
              <div style={{ fontSize: '13px', marginBottom: 4 }}>
                Custo Real Unitário: <b>R$ {compCusto.custoUnitarioReal.toFixed(2)}</b>
              </div>
              <div style={{ fontSize: '13px', marginBottom: 8 }}>
                VRL (Preço - Desp. Venda): <b>R$ {(resultado.relatorioMargens.analiseVrlEArbitramento?.valorRealizavelLiquido ?? 0).toFixed(2)}</b>
              </div>
              {resultado.relatorioMargens.analiseVrlEArbitramento?.requerProvisaoImpairment ? (
                <div style={{ background: 'var(--accent-crimson-subtle)', border: '1px solid var(--border-crimson)', padding: '6px 8px', borderRadius: 4, color: 'var(--bad)', fontSize: '12px', fontWeight: 700 }}>
                  ⚠️ ALERTA IMPAIRMENT: Provisão de R$ {(resultado.relatorioMargens.analiseVrlEArbitramento?.valorProvisaoUnitaria ?? 0).toFixed(2)}/un exigida por lei (Art. 183 Lei 6.404/76)!
                </div>
              ) : (
                <div style={{ background: 'var(--accent-emerald-glow)', border: '1px solid var(--border-accent)', padding: '6px 8px', borderRadius: 4, color: 'var(--ok)', fontSize: '12px', fontWeight: 700 }}>
                  ✅ Em Conformidade: VRL supera o custo contábil. Dispensa provisão para perdas.
                </div>
              )}
            </div>

            <div style={{ background: 'var(--bg-card-subtle)', padding: 14, borderRadius: 8, border: '1px solid var(--border-muted)' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink-2)', textTransform: 'uppercase', marginBottom: 6 }}>
                2. Ponto de Equilíbrio Contábil (PEC)
              </div>
              <div style={{ fontSize: '13px', marginBottom: 4 }}>
                Margem Contribuição Unitária: <b>R$ {(resultado.relatorioMargens.margemContribuicaoUnitaria ?? 0).toFixed(2)}</b> ({resultado.resultado.indiceMcPct.toFixed(1)}%)
              </div>
              <div style={{ fontSize: '13px', marginBottom: 4 }}>
                PEC em Volume: <b>{(resultado.relatorioMargens.pontoEquilibrioContabil?.pecVolume ?? 0).toFixed(0)} un</b>
              </div>
              <div style={{ fontSize: '13px', color: 'var(--accent-blue)', fontWeight: 700 }}>
                PEC em Faturamento: R$ {(resultado.relatorioMargens.pontoEquilibrioContabil?.pecValor ?? 0).toFixed(2)}
              </div>
            </div>

            <div style={{ background: 'var(--bg-card-subtle)', padding: 14, borderRadius: 8, border: '1px solid var(--border-muted)' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink-2)', textTransform: 'uppercase', marginBottom: 6 }}>
                3. Limite Arbitramento Fiscal (Art. 309 RIR)
              </div>
              <div style={{ fontSize: '13px', marginBottom: 4 }}>
                Custo Arbitrado Fiscal: <b>R$ {(resultado.relatorioMargens.analiseVrlEArbitramento?.custoArbitradoRir2018 ?? 0).toFixed(2)}</b>
              </div>
              <div style={{ fontSize: '12px', color: 'var(--ink-2)', marginBottom: 6 }}>
                Referência: {tipoEstabelecimento === 'industria' ? '80% (Indústria)' : '70% (Comércio)'} sobre o preço de venda.
              </div>
              <div style={{ fontSize: '11px', color: 'var(--ink-2)' }}>
                Parâmetro de glosa fiscal da RFB caso os registros de inventário sejam desclassificados.
              </div>
            </div>
          </div>
        </div>
      )}

      {comparativo && (
        <div className="card tabular-nums" style={{ marginTop: 24 }}>
          <h3>Bloco C — Comparativo Estratégico nos 4 Regimes Tributários</h3>
          <p className="hint">
            Demonstração de custo real, preço final, margem líquida e atratividade competitiva para vendas B2B.
          </p>

          <table className="tabela-comparativa" style={{ width: '100%', marginTop: 12 }}>
            <thead>
              <tr style={{ background: 'var(--bg-subtle)', textAlign: 'left' }}>
                <th>Regime Tributário</th>
                <th>Custo Real (Unit.)</th>
                <th>Custo Total Lote (Qtd)</th>
                <th>Preço Final (vNF)</th>
                <th>Crédito Gerado p/ Cliente B2B</th>
                <th>Custo Efetivo p/ Cliente B2B</th>
                <th>Margem Líquida (R$)</th>
                <th>Margem Líquida (%)</th>
                <th style={{ textAlign: 'right' }}>Δ Economia</th>
              </tr>
            </thead>
            <tbody>
              {(['simples', 'simples_hibrido', 'presumido', 'real'] as RegimeTributario[]).map((reg) => {
                const info = comparativo.regimes[reg];
                const baseSimples = comparativo.regimes.simples;
                const isSelected = reg === regime;
                const isMelhorMargem = comparativo.melhorMargemLiquida.regime === reg;
                const isMelhorB2B = comparativo.melhorCompetitividadeB2B.regime === reg;
                const custoEfetivoB2B = info.precoVendaFinalNota - info.creditoTransferidoClienteB2B;
                const custoUnitExibir = info.custoUnitarioReal ?? info.custoAquisicaoReal;
                const custoLoteExibir = info.custoTotalReal ?? info.custoAquisicaoReal;
                const qtdReg = info.quantidade ?? qEfetiva;
                const deltaUnit = info.margemLiquidaValor - baseSimples.margemLiquidaValor;
                const deltaLote = deltaUnit * qtdReg;
                const deltaCor = deltaUnit > 0.004 ? 'var(--ok)' : deltaUnit < -0.004 ? 'var(--bad)' : 'var(--ink-2)';

                return (
                  <tr
                    key={reg}
                    style={{
                      background: isMelhorMargem
                        ? 'var(--accent-emerald-glow)'
                        : isSelected
                          ? 'var(--accent-blue-subtle)'
                          : 'transparent',
                      borderLeft: isMelhorMargem ? '3px solid var(--ok)' : undefined,
                      fontWeight: isMelhorMargem || isSelected ? 600 : 'normal',
                    }}
                  >
                    <td>
                      {reg === 'simples' && 'Simples Nacional'}
                      {reg === 'simples_hibrido' && 'Simples Híbrido'}
                      {reg === 'presumido' && 'Lucro Presumido'}
                      {reg === 'real' && 'Lucro Real'}
                      {isMelhorMargem && <span className="badge green" style={{ marginLeft: 6 }}>Vencedor · Maior Margem</span>}
                      {isMelhorB2B && <span className="badge blue" style={{ marginLeft: 6 }}>💼 Melhor B2B</span>}
                    </td>
                    <td>
                      <div>R$ {custoUnitExibir.toFixed(2)}</div>
                      {info.creditosRecuperaveisUnit !== undefined && info.creditosRecuperaveisUnit > 0 && (
                        <div style={{ fontSize: '10.5px', color: 'var(--ok)', fontWeight: 400 }}>
                          - Créd: R$ {info.creditosRecuperaveisUnit.toFixed(2)}/un
                        </div>
                      )}
                    </td>
                    <td>
                      <div>R$ {custoLoteExibir.toFixed(2)}</div>
                      <div style={{ fontSize: '10.5px', color: 'var(--ink-2)', fontWeight: 400 }}>
                        (× {qtdReg} un)
                      </div>
                    </td>
                    <td>R$ {info.precoVendaFinalNota.toFixed(2)}</td>
                    <td style={{ color: 'var(--ok)', fontWeight: 600 }}>R$ {info.creditoTransferidoClienteB2B.toFixed(2)}</td>
                    <td style={{ fontWeight: 700, color: 'var(--accent-blue)' }}>R$ {custoEfetivoB2B.toFixed(2)}</td>
                    <td>R$ {info.margemLiquidaValor.toFixed(2)}</td>
                    <td style={{ color: 'var(--ok)', fontWeight: 600 }}>{info.margemLiquidaPct.toFixed(1)}%</td>
                    <td style={{ textAlign: 'right', color: deltaCor, fontWeight: 600 }}>
                      {reg === 'simples' && Math.abs(deltaUnit) < 0.005 ? (
                        <span>Baseline (R$ 0,00)</span>
                      ) : (
                        <>
                          <div>{deltaUnit >= 0 ? '+' : ''}R$ {deltaUnit.toFixed(2)}/un</div>
                          <div style={{ fontSize: '10.5px', fontWeight: 400 }}>
                            ({deltaLote >= 0 ? '+' : ''}R$ {deltaLote.toFixed(2)}/lote)
                          </div>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
