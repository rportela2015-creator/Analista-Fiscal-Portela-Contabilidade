'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  simularAdrcStVsRotStPr,
  type OpcaoRegistro1200,
  type OpcaoRegistro1300,
  type OpcaoRegistro1400,
  type RegimeEmpresaAdrcSt,
} from '@/lib/engine/adrc-st-pr';

export interface PrecificarAdrcStCardProps {
  ncmAtivo?: string;
  regimeEmpresa: RegimeEmpresaAdrcSt;
  aliquotaIcmsInicialPct: number;
  aliquotaFecopInicialPct: number;
  bcIcmsStUnitInicial: number;
  icmsStSuportadoUnitInicial: number;
  precoVendaUnitarioB2cInicial: number;
  mvaOriginalInicialPct?: number;
}

function parseNonNeg(raw: string): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export default function PrecificarAdrcStCard({
  ncmAtivo = '',
  regimeEmpresa,
  aliquotaIcmsInicialPct,
  aliquotaFecopInicialPct,
  bcIcmsStUnitInicial,
  icmsStSuportadoUnitInicial,
  precoVendaUnitarioB2cInicial,
  mvaOriginalInicialPct = 40,
}: PrecificarAdrcStCardProps) {
  const baseId = useId();
  const [enquadradoLimiteRotSt, setEnquadradoLimiteRotSt] = useState<boolean>(true);
  const [aliquotaIcmsItemPct, setAliquotaIcmsItemPct] = useState<number>(aliquotaIcmsInicialPct);
  const [aliquotaFecopPct, setAliquotaFecopPct] = useState<number>(aliquotaFecopInicialPct);
  const [bcIcmsStUnitMediaEntrada, setBcIcmsStUnitMediaEntrada] = useState<number>(bcIcmsStUnitInicial);
  const [icmsStSuportadoUnitMedioEntrada, setIcmsStSuportadoUnitMedioEntrada] = useState<number>(
    icmsStSuportadoUnitInicial
  );
  const [qtdSaidaB2c, setQtdSaidaB2c] = useState<number>(100);
  const [precoVendaUnitarioB2c, setPrecoVendaUnitarioB2c] = useState<number>(
    precoVendaUnitarioB2cInicial
  );
  const [opcaoR1200, setOpcaoR1200] = useState<OpcaoRegistro1200>('0_CONTA_GRAFICA');
  const [qtdSaidaInterestadual, setQtdSaidaInterestadual] = useState<number>(0);
  const [icmsEfetivoInterestadualTotal, setIcmsEfetivoInterestadualTotal] = useState<number>(0);
  const [opcaoR1300, setOpcaoR1300] = useState<OpcaoRegistro1300>('0_CONTA_GRAFICA');
  const [qtdSaidaArt119, setQtdSaidaArt119] = useState<number>(0);
  const [icmsEfetivoArt119Total, setIcmsEfetivoArt119Total] = useState<number>(0);
  const [opcaoR1400, setOpcaoR1400] = useState<OpcaoRegistro1400>('0_CONTA_GRAFICA');
  const [qtdSaidaSimplesNacional, setQtdSaidaSimplesNacional] = useState<number>(0);
  const [mvaOriginalPct, setMvaOriginalPct] = useState<number>(mvaOriginalInicialPct);
  const [percentualReducaoBcPct, setPercentualReducaoBcPct] = useState<number>(0);

  useEffect(() => {
    setAliquotaIcmsItemPct(aliquotaIcmsInicialPct);
    setAliquotaFecopPct(aliquotaFecopInicialPct);
    setBcIcmsStUnitMediaEntrada(bcIcmsStUnitInicial);
    setIcmsStSuportadoUnitMedioEntrada(icmsStSuportadoUnitInicial);
    setPrecoVendaUnitarioB2c(precoVendaUnitarioB2cInicial);
    setMvaOriginalPct(mvaOriginalInicialPct);
  }, [
    ncmAtivo,
    aliquotaIcmsInicialPct,
    aliquotaFecopInicialPct,
    bcIcmsStUnitInicial,
    icmsStSuportadoUnitInicial,
    precoVendaUnitarioB2cInicial,
    mvaOriginalInicialPct,
  ]);

  const resultado = useMemo(
    () =>
      simularAdrcStVsRotStPr({
        regimeEmpresa,
        enquadradoLimiteRotSt,
        aliquotaIcmsItemPct,
        aliquotaFecopPct,
        bcIcmsStUnitMediaEntrada,
        icmsStSuportadoUnitMedioEntrada,
        qtdSaidaB2c,
        precoVendaUnitarioB2c,
        opcaoR1200,
        qtdSaidaInterestadual,
        icmsEfetivoInterestadualTotal,
        opcaoR1300,
        qtdSaidaArt119,
        icmsEfetivoArt119Total,
        opcaoR1400,
        qtdSaidaSimplesNacional,
        mvaOriginalPct,
        percentualReducaoBcPct,
      }),
    [
      regimeEmpresa,
      enquadradoLimiteRotSt,
      aliquotaIcmsItemPct,
      aliquotaFecopPct,
      bcIcmsStUnitMediaEntrada,
      icmsStSuportadoUnitMedioEntrada,
      qtdSaidaB2c,
      precoVendaUnitarioB2c,
      opcaoR1200,
      qtdSaidaInterestadual,
      icmsEfetivoInterestadualTotal,
      opcaoR1300,
      qtdSaidaArt119,
      icmsEfetivoArt119Total,
      opcaoR1400,
      qtdSaidaSimplesNacional,
      mvaOriginalPct,
      percentualReducaoBcPct,
    ]
  );

  const ids = {
    rot: `${baseId}-rot`,
    b10: `${baseId}-b10`,
    b11: `${baseId}-b11`,
    d04: `${baseId}-d04`,
    d06: `${baseId}-d06`,
    qtdB2c: `${baseId}-qtd-b2c`,
    pvB2c: `${baseId}-pv-b2c`,
    op1200: `${baseId}-op-1200`,
    qtdInter: `${baseId}-qtd-inter`,
    h03: `${baseId}-h03`,
    op1300: `${baseId}-op-1300`,
    qtd119: `${baseId}-qtd-119`,
    j03: `${baseId}-j03`,
    op1400: `${baseId}-op-1400`,
    qtdSn: `${baseId}-qtd-sn`,
    mva: `${baseId}-mva`,
    redBc: `${baseId}-redbc`,
  };

  const corBanner =
    resultado.recomendacao === 'APURAR_ADRC_ST_RECUPERAR'
      ? { bg: 'var(--accent-emerald-glow)', border: 'var(--ok)', text: 'var(--ok)', tag: 'Recuperação ADRC-ST' }
      : resultado.recomendacao === 'ADERIR_ROT_ST'
      ? { bg: 'var(--bg-card-subtle)', border: 'var(--warn)', text: 'var(--warn)', tag: 'Adesão ROT-ST' }
      : { bg: 'var(--bg-card-subtle)', border: 'var(--bad)', text: 'var(--bad)', tag: 'ADRC-ST Obrigatório' };

  const linhasReg9000 = [
    { campo: 'X02', registro: 'Reg. 1200', descricao: 'ICMS-ST a recuperar / ressarcir', valor: resultado.registro9000.reg1200IcmsStRecuperarRessarcirX02, tipo: 'ok' },
    { campo: 'X03', registro: 'Reg. 1200', descricao: 'ICMS-ST a complementar', valor: resultado.registro9000.reg1200IcmsStComplementarX03, tipo: 'bad' },
    { campo: 'X04', registro: 'Reg. 1300', descricao: 'ICMS-ST interestadual (H06)', valor: resultado.registro9000.reg1300IcmsStRecuperarRessarcirX04, tipo: 'ok' },
    { campo: 'X05', registro: 'Reg. 1400', descricao: 'ICMS-ST art. 119 Anexo IX (J05)', valor: resultado.registro9000.reg1400IcmsStRecuperarRessarcirX05, tipo: 'ok' },
    { campo: 'X06', registro: 'Reg. 1500', descricao: 'ICMS-ST saída Simples Nacional (L03)', valor: resultado.registro9000.reg1500IcmsStRecuperarX06, tipo: 'ok' },
    { campo: 'X07', registro: 'Reg. 9000', descricao: 'FECOP a ressarcir (F09 + H07)', valor: resultado.registro9000.reg9000FecopRessarcirX07, tipo: 'ok' },
    { campo: 'X08', registro: 'Reg. 9000', descricao: 'FECOP a complementar (F10)', valor: resultado.registro9000.reg9000FecopComplementarX08, tipo: 'bad' },
  ];

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '6px 10px',
    fontSize: '12px',
    minHeight: '44px',
    background: 'var(--bg-card)',
    color: 'var(--ink)',
    border: '1px solid var(--border-medium)',
    borderRadius: 6,
  };

  return (
    <section
      data-testid="card-adrc-st-rot-st"
      className="card tabular-nums"
      style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border-muted)',
        borderRadius: 8,
        padding: 14,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <div>
          <span className="st-badge-norma">Manual ADRC-ST PR v1.3 · Dec. PR 3.886/2020 & ROT-ST 5.799/2020</span>
          <h4 style={{ margin: '4px 0 2px', color: 'var(--ink)', fontSize: '14px' }}>
            📊 Simulador Determinístico ADRC-ST vs. ROT-ST {ncmAtivo ? `· NCM ${ncmAtivo}` : ''}
          </h4>
          <p className="hint" style={{ margin: 0, fontSize: '11.5px', color: 'var(--ink-2)' }}>
            Apura Registro 1200 (B2C), Registro 1300 (Interestadual), Registro 1400 (Art. 119), Registro 1500 (Simples Nacional) e consolidação no Registro 9000.
          </p>
        </div>
        <button
          type="button"
          id={ids.rot}
          aria-pressed={enquadradoLimiteRotSt}
          className="btn-secundario st-touch-target"
          onClick={() => setEnquadradoLimiteRotSt((v) => !v)}
          style={{
            minHeight: '44px',
            padding: '6px 12px',
            fontSize: '11.5px',
            fontWeight: 700,
            borderColor: enquadradoLimiteRotSt ? 'var(--ok)' : 'var(--bad)',
            color: enquadradoLimiteRotSt ? 'var(--ok)' : 'var(--bad)',
          }}
        >
          {enquadradoLimiteRotSt
            ? '✓ Enquadrado no limite ROT-ST (Dec. 5.799/20)'
            : '✕ Fora do limite ROT-ST (ADRC-ST Obrigatório)'}
        </button>
      </div>

      {/* Recomendação e KPIs */}
      <div
        data-testid="banner-recomendacao-adrc-st"
        style={{
          padding: '10px 12px',
          borderRadius: 6,
          background: corBanner.bg,
          border: `1.5px solid ${corBanner.border}`,
          marginBottom: 12,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <strong style={{ color: corBanner.text, fontSize: '12.5px' }}>
            {corBanner.tag} · {resultado.recomendacao}
          </strong>
          <span className="badge blue" style={{ fontSize: '11px' }}>
            Saldo ADRC-ST: R$ {resultado.saldoLiquidoAdrcSt.toFixed(2)} vs. ROT-ST: R$ {resultado.saldoLiquidoRotSt.toFixed(2)}
          </span>
        </div>
        <div style={{ fontSize: '11.5px', color: 'var(--ink)', marginTop: 4 }}>
          {resultado.resumoRecomendacao}
        </div>
      </div>

      {/* Parâmetros Entrada (B10, B11, D04, D06) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, marginBottom: 12 }}>
        <div>
          <label htmlFor={ids.b10} style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 3 }}>
            Alíq. Item B10 (%)
          </label>
          <input id={ids.b10} type="number" step="0.5" min="0" className="st-touch-target" style={inputStyle} value={aliquotaIcmsItemPct} onChange={(e) => setAliquotaIcmsItemPct(parseNonNeg(e.target.value))} />
        </div>
        <div>
          <label htmlFor={ids.b11} style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 3 }}>
            FECOP B11 (%)
          </label>
          <input id={ids.b11} type="number" step="0.5" min="0" className="st-touch-target" style={inputStyle} value={aliquotaFecopPct} onChange={(e) => setAliquotaFecopPct(parseNonNeg(e.target.value))} />
        </div>
        <div>
          <label htmlFor={ids.d04} style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 3 }}>
            BC ST Unit. D04 (R$)
          </label>
          <input id={ids.d04} type="number" step="1" min="0" className="st-touch-target" style={inputStyle} value={bcIcmsStUnitMediaEntrada} onChange={(e) => setBcIcmsStUnitMediaEntrada(parseNonNeg(e.target.value))} />
        </div>
        <div>
          <label htmlFor={ids.d06} style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 3 }}>
            ICMS Sup. D06 (R$)
          </label>
          <input id={ids.d06} type="number" step="0.5" min="0" className="st-touch-target" style={inputStyle} value={icmsStSuportadoUnitMedioEntrada} onChange={(e) => setIcmsStSuportadoUnitMedioEntrada(parseNonNeg(e.target.value))} />
        </div>
      </div>

      {/* Registro 1200 (B2C) */}
      <div style={{ padding: 10, borderRadius: 6, background: 'var(--bg-card-subtle)', border: '1px solid var(--border-muted)', marginBottom: 10 }}>
        <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--ink)', marginBottom: 6 }}>
          Registro 1200 — Saídas Internas B2C (PR) · F03=R$ {resultado.registro1200.vlTotIcmsEfetivoF03.toFixed(2)} | F04=R$ {resultado.registro1200.vlConfrontoEntradaF04.toFixed(2)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
          <div>
            <label htmlFor={ids.qtdB2c} style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 3 }}>Qtd. Saída B2C</label>
            <input id={ids.qtdB2c} type="number" step="1" min="0" className="st-touch-target" style={inputStyle} value={qtdSaidaB2c} onChange={(e) => setQtdSaidaB2c(parseNonNeg(e.target.value))} />
          </div>
          <div>
            <label htmlFor={ids.pvB2c} style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 3 }}>PV Unit. B2C (R$)</label>
            <input id={ids.pvB2c} type="number" step="1" min="0" className="st-touch-target" style={inputStyle} value={precoVendaUnitarioB2c} onChange={(e) => setPrecoVendaUnitarioB2c(parseNonNeg(e.target.value))} />
          </div>
          <div>
            <label htmlFor={ids.op1200} style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 3 }}>Opção Reg. 1200</label>
            <select id={ids.op1200} className="st-touch-target" style={inputStyle} value={opcaoR1200} onChange={(e) => setOpcaoR1200(e.target.value as OpcaoRegistro1200)}>
              <option value="0_CONTA_GRAFICA">0 · Conta Gráfica</option>
              <option value="1_RESSARCIMENTO">1 · Ressarcimento</option>
              <option value="2_COMPLEMENTO">2 · Complemento</option>
            </select>
          </div>
        </div>
      </div>

      {/* Registros 1300, 1400 e 1500 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10, marginBottom: 12 }}>
        <div style={{ padding: 10, borderRadius: 6, background: 'var(--bg-card-subtle)', border: '1px solid var(--border-muted)' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--ink)', marginBottom: 6 }}>
            Registro 1300 (Inter.) · H06=R$ {resultado.registro1300.apurIcmsStRecuperarRessarcirH06.toFixed(2)} | H07=R$ {resultado.registro1300.apurFecopRessarcirH07.toFixed(2)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <div>
              <label htmlFor={ids.qtdInter} style={{ display: 'block', fontSize: '10.5px', color: 'var(--ink-2)', marginBottom: 2 }}>Qtd. Inter.</label>
              <input id={ids.qtdInter} type="number" step="1" min="0" className="st-touch-target" style={inputStyle} value={qtdSaidaInterestadual} onChange={(e) => setQtdSaidaInterestadual(parseNonNeg(e.target.value))} />
            </div>
            <div>
              <label htmlFor={ids.h03} style={{ display: 'block', fontSize: '10.5px', color: 'var(--ink-2)', marginBottom: 2 }}>ICMS Efet. H03</label>
              <input id={ids.h03} type="number" step="1" min="0" className="st-touch-target" style={inputStyle} value={icmsEfetivoInterestadualTotal} onChange={(e) => setIcmsEfetivoInterestadualTotal(parseNonNeg(e.target.value))} />
            </div>
          </div>
          <div style={{ marginTop: 6 }}>
            <label htmlFor={ids.op1300} style={{ display: 'block', fontSize: '10.5px', color: 'var(--ink-2)', marginBottom: 2 }}>Opção Reg. 1300</label>
            <select id={ids.op1300} className="st-touch-target" style={inputStyle} value={opcaoR1300} onChange={(e) => setOpcaoR1300(e.target.value as OpcaoRegistro1300)}>
              <option value="0_CONTA_GRAFICA">0 · Conta Gráfica (H05=H04)</option>
              <option value="1_RESSARCIMENTO">1 · Ressarcimento (H04-H03)</option>
            </select>
          </div>
        </div>

        <div style={{ padding: 10, borderRadius: 6, background: 'var(--bg-card-subtle)', border: '1px solid var(--border-muted)' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--ink)', marginBottom: 6 }}>
            Reg. 1400 (Art. 119) & 1500 (SN) · J05=R$ {resultado.registro1400.resultRecuperarRessarcirJ05.toFixed(2)} | L03=R$ {resultado.registro1500.apurIcmsStRecuperarL03.toFixed(2)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <div>
              <label htmlFor={ids.qtd119} style={{ display: 'block', fontSize: '10.5px', color: 'var(--ink-2)', marginBottom: 2 }}>Qtd. Art. 119</label>
              <input id={ids.qtd119} type="number" step="1" min="0" className="st-touch-target" style={inputStyle} value={qtdSaidaArt119} onChange={(e) => setQtdSaidaArt119(parseNonNeg(e.target.value))} />
            </div>
            <div>
              <label htmlFor={ids.j03} style={{ display: 'block', fontSize: '10.5px', color: 'var(--ink-2)', marginBottom: 2 }}>ICMS Efet. J03</label>
              <input id={ids.j03} type="number" step="1" min="0" className="st-touch-target" style={inputStyle} value={icmsEfetivoArt119Total} onChange={(e) => setIcmsEfetivoArt119Total(parseNonNeg(e.target.value))} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, marginTop: 6 }}>
            <div>
              <label htmlFor={ids.qtdSn} style={{ display: 'block', fontSize: '10.5px', color: 'var(--ink-2)', marginBottom: 2 }}>Qtd. SN (1500)</label>
              <input id={ids.qtdSn} type="number" step="1" min="0" className="st-touch-target" style={inputStyle} value={qtdSaidaSimplesNacional} onChange={(e) => setQtdSaidaSimplesNacional(parseNonNeg(e.target.value))} />
            </div>
            <div>
              <label htmlFor={ids.mva} style={{ display: 'block', fontSize: '10.5px', color: 'var(--ink-2)', marginBottom: 2 }}>MVA (%)</label>
              <input id={ids.mva} type="number" step="1" min="0" className="st-touch-target" style={inputStyle} value={mvaOriginalPct} onChange={(e) => setMvaOriginalPct(parseNonNeg(e.target.value))} />
            </div>
            <div>
              <label htmlFor={ids.redBc} style={{ display: 'block', fontSize: '10.5px', color: 'var(--ink-2)', marginBottom: 2 }}>Red.BC (%)</label>
              <input id={ids.redBc} type="number" step="1" min="0" max="100" className="st-touch-target" style={inputStyle} value={percentualReducaoBcPct} onChange={(e) => setPercentualReducaoBcPct(parseNonNeg(e.target.value))} />
            </div>
          </div>
          <div style={{ marginTop: 6 }}>
            <label htmlFor={ids.op1400} style={{ display: 'block', fontSize: '10.5px', color: 'var(--ink-2)', marginBottom: 2 }}>Opção Reg. 1400</label>
            <select id={ids.op1400} className="st-touch-target" style={inputStyle} value={opcaoR1400} onChange={(e) => setOpcaoR1400(e.target.value as OpcaoRegistro1400)}>
              <option value="0_CONTA_GRAFICA">0 · Conta Gráfica (J05=J04)</option>
              <option value="1_RESSARCIMENTO">1 · Ressarcimento (J04-J03)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Tabela Registro 9000 */}
      <div style={{ overflowX: 'auto', marginBottom: 10 }}>
        <table style={{ width: '100%', fontSize: '11.5px', borderCollapse: 'collapse', border: '1px solid var(--border-muted)' }}>
          <thead>
            <tr style={{ background: 'var(--bg-card-subtle)', borderBottom: '1.5px solid var(--border-medium)', color: 'var(--ink)' }}>
              <th style={{ padding: '6px 8px', textAlign: 'left' }}>Registro 9000</th>
              <th style={{ padding: '6px 8px', textAlign: 'left' }}>Descrição Fiscal</th>
              <th style={{ padding: '6px 8px', textAlign: 'right' }}>Valor (R$)</th>
            </tr>
          </thead>
          <tbody>
            {linhasReg9000.map((l) => (
              <tr key={l.campo} style={{ borderBottom: '1px solid var(--border-muted)' }}>
                <td style={{ padding: '5px 8px', fontWeight: 700, color: 'var(--ink)' }}>
                  {l.campo} · {l.registro}
                </td>
                <td style={{ padding: '5px 8px', color: 'var(--ink-2)' }}>{l.descricao}</td>
                <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700, color: l.valor > 0 ? (l.tipo === 'bad' ? 'var(--bad)' : 'var(--ok)') : 'var(--ink-2)' }}>
                  R$ {l.valor.toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Códigos EFD-ICMS/IPI PR */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        {resultado.codigosEfd.map((c) => (
          <span
            key={c.codigo}
            className={c.aplicavel ? 'badge green' : 'badge'}
            style={{ fontSize: '10.5px', padding: '3px 8px', opacity: c.aplicavel ? 1 : 0.72 }}
            title={`${c.titulo} — ${c.fundamentoLegal}`}
          >
            EFD {c.registroEfd} · {c.codigo}: R$ {c.valorReferencia.toFixed(2)}
          </span>
        ))}
      </div>

      <details style={{ fontSize: '11px', color: 'var(--ink-2)' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
          Memória de cálculo auditável (Manual ADRC-ST SEFA/PR v1.3)
        </summary>
        <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
          {resultado.memoriaCalculo.map((linha) => (
            <li key={linha}>{linha}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
