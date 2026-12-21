'use client';

import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import ReformaTab from '@/components/Reforma';
import Regras from '@/components/Regras';
import {
  getNormasEstoqueCbs,
  getResumoConformidadeNormativa,
  type StatusValidacaoNorma,
} from '@/lib/fiscal/estoque-cbs-normas';

export type SubAbaLegislacaoRegras = 'reforma' | 'regras' | 'estoque-cbs';

export interface LegislacaoRegrasHubProps {
  subAbaInicial?: SubAbaLegislacaoRegras;
  onSubAbaChange?: (subAba: SubAbaLegislacaoRegras) => void;
}

const OPCOES_SUBABAS: ReadonlyArray<{
  id: SubAbaLegislacaoRegras;
  tabId: string;
  panelId: string;
  testId: string;
  label: string;
  hint: string;
}> = [
  {
    id: 'reforma',
    tabId: 'tab-leg-reforma',
    panelId: 'panel-leg-reforma',
    testId: 'hub-leg-subtab-reforma',
    label: 'Reforma Tributária (LC 214/2025)',
    hint: 'Tabela cClassTrib, CST-IBS/CBS, Imposto Seletivo (IS), cobertura v4 e precedência normativa',
  },
  {
    id: 'regras',
    tabId: 'tab-leg-regras',
    panelId: 'panel-leg-regras',
    testId: 'hub-leg-subtab-regras',
    label: 'Regras de Cálculo & NCM/ICMS',
    hint: 'RGI 1-6, Notas Legais, armadilhas, atualização legal RFB/SEFA e KPIs balanceados v4',
  },
  {
    id: 'estoque-cbs',
    tabId: 'tab-leg-estoque-cbs',
    panelId: 'panel-leg-estoque-cbs',
    testId: 'hub-leg-subtab-estoque-cbs',
    label: 'Estoque CBS & Saldos Legados (NT 013/2026 / PUC)',
    hint: 'Cadastro normativo versionado do crédito presumido de abertura (31/12/2026), DESC_EST Anexo V e PUC IN 2.355/2026',
  },
];

export default function LegislacaoRegrasHub({
  subAbaInicial = 'reforma',
  onSubAbaChange,
}: LegislacaoRegrasHubProps = {}) {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO (scripts/hookcheck.mjs)
  const [subAba, setSubAba] = useState<SubAbaLegislacaoRegras>(subAbaInicial);
  const [anuncio, setAnuncio] = useState<string>('');
  const [buscaNorma, setBuscaNorma] = useState<string>('');
  const [filtroStatus, setFiltroStatus] = useState<'TODAS' | StatusValidacaoNorma>('TODAS');
  const tablistRef = useRef<HTMLDivElement>(null);
  const buscaNormaInputId = useId();

  const catalogoEstoque = useMemo(() => getNormasEstoqueCbs(), []);
  const resumoNormativo = useMemo(() => getResumoConformidadeNormativa(), []);

  useEffect(() => {
    setSubAba(subAbaInicial);
  }, [subAbaInicial]);

  const selecionarSubAba = useCallback(
    (proxima: SubAbaLegislacaoRegras) => {
      setSubAba(proxima);
      onSubAbaChange?.(proxima);
      const op = OPCOES_SUBABAS.find((item) => item.id === proxima);
      setAnuncio(`Sub-aba ativa em Legislação e Regras: ${op?.label || proxima}`);
    },
    [onSubAbaChange]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onNavegar = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ tab?: string; subAba?: SubAbaLegislacaoRegras }>
      ).detail;
      if (!detail) return;
      if (detail.tab === 'reforma') {
        selecionarSubAba('reforma');
      } else if (detail.tab === 'regras') {
        selecionarSubAba('regras');
      } else if (detail.tab === 'estoque-cbs') {
        selecionarSubAba('estoque-cbs');
      } else if (
        detail.tab === 'legislacao-regras' &&
        (detail.subAba === 'reforma' ||
          detail.subAba === 'regras' ||
          detail.subAba === 'estoque-cbs')
      ) {
        selecionarSubAba(detail.subAba);
      }
    };
    window.addEventListener('navegar-aba', onNavegar);
    return () => window.removeEventListener('navegar-aba', onNavegar);
  }, [selecionarSubAba]);

  const handleTabListKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const idx = OPCOES_SUBABAS.findIndex((o) => o.id === subAba);
      if (idx === -1) return;

      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        nextIdx = (idx + 1) % OPCOES_SUBABAS.length;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        nextIdx = (idx - 1 + OPCOES_SUBABAS.length) % OPCOES_SUBABAS.length;
      } else if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = OPCOES_SUBABAS.length - 1;
      }

      if (nextIdx !== null) {
        e.preventDefault();
        const alvo = OPCOES_SUBABAS[nextIdx];
        if (alvo) {
          selecionarSubAba(alvo.id);
          const botoes =
            tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
          botoes?.[nextIdx]?.focus();
        }
      }
    },
    [subAba, selecionarSubAba]
  );

  const regrasFiltradas = useMemo(() => {
    const q = buscaNorma.trim().toLowerCase();
    return catalogoEstoque.regras_fiscais.filter((regra) => {
      if (filtroStatus !== 'TODAS' && regra.status_validacao !== filtroStatus) {
        return false;
      }
      if (!q) return true;
      return (
        regra.regra_id.toLowerCase().includes(q) ||
        regra.categoria.toLowerCase().includes(q) ||
        regra.fundamento_legal.toLowerCase().includes(q) ||
        regra.descricao.toLowerCase().includes(q) ||
        regra.fonte_oficial.toLowerCase().includes(q)
      );
    });
  }, [catalogoEstoque.regras_fiscais, buscaNorma, filtroStatus]);

  const ativa =
    OPCOES_SUBABAS.find((o) => o.id === subAba) ?? OPCOES_SUBABAS[0];

  return (
    <section
      aria-label="Hub Legislação e Regras de Cálculo"
      data-testid="hub-legislacao-regras"
    >
      <div role="status" aria-live="polite" className="sr-only">
        {anuncio}
      </div>

      <div
        className="card"
        style={{
          marginBottom: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          borderColor: 'var(--border-medium)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <span className="st-context-code">08</span>
              <h2 style={{ margin: 0, fontSize: '16px', color: 'var(--ink)' }}>
                Legislação e Regras de Cálculo
              </h2>
            </div>
            <p className="hint" style={{ margin: '4px 0 0', fontSize: '12.5px' }}>
              {ativa.hint}
            </p>
          </div>

          <div
            ref={tablistRef}
            role="tablist"
            aria-label="Sub-abas de Legislação e Regras de Cálculo"
            onKeyDown={handleTabListKeyDown}
            style={{
              display: 'inline-flex',
              flexWrap: 'wrap',
              gap: '6px',
              padding: '4px',
              borderRadius: '10px',
              background: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            {OPCOES_SUBABAS.map((op) => {
              const selecionada = subAba === op.id;
              return (
                <button
                  key={op.id}
                  id={op.tabId}
                  type="button"
                  role="tab"
                  aria-selected={selecionada}
                  aria-controls={op.panelId}
                  tabIndex={selecionada ? 0 : -1}
                  data-testid={op.testId}
                  onClick={() => selecionarSubAba(op.id)}
                  className={`st-touch-target ${
                    selecionada ? 'st-btn-primary' : 'st-btn-secondary'
                  }`}
                  style={{
                    minHeight: '44px',
                    padding: '8px 14px',
                    fontSize: '13px',
                    fontWeight: selecionada ? 700 : 500,
                  }}
                >
                  {op.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div
        role="tabpanel"
        id={ativa.panelId}
        aria-labelledby={ativa.tabId}
        data-testid={`painel-${ativa.id}`}
      >
        {subAba === 'reforma' && <ReformaTab />}
        {subAba === 'regras' && <Regras />}
        {subAba === 'estoque-cbs' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Destaque ADI RFB nº 10/2026 — Simples Híbrido na CBS */}
            <div
              className="card"
              data-testid="destaque-adi-rfb-10-2026"
              style={{
                borderLeft: '4px solid var(--accent-emerald)',
                backgroundColor: 'var(--accent-emerald-glow)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
                <h3 style={{ margin: 0, fontSize: '14.5px', color: 'var(--ink)' }}>
                  ADI RFB nº 10/2026 (DOU 16/12/2026, Seção 1, p. 66) — Simples Nacional no Regime Regular da CBS
                </h3>
                <span className="badge ok">Vigente · CBS_EST_010</span>
              </div>
              <p className="small" style={{ margin: '0 0 6px', color: 'var(--ink)', lineHeight: 1.5 }}>
                O <strong>Ato Declaratório Interpretativo RFB nº 10, de 15/12/2026</strong>, confirma que os optantes pelo Simples Nacional que exercerem a opção pela apuração e recolhimento da CBS pelo regime regular (<strong>Simples Híbrido</strong> — art. 41, § 3º do Dec. 12.955/2026) têm direito ao crédito presumido sobre o estoque de abertura em 31/12/2026 (art. 381 da LC 214/2025), observados integralmente os arts. 605 a 613 do Dec. 12.955/2026. No regime <span className="mono">SIMPLES_DAS</span>, a vedação permanece absoluta.
              </p>
              <p className="small muted" style={{ margin: 0 }}>
                Pendência operacional associada: <span className="mono">CBS_EST_PEND_05</span> (confirmação RFB/SPED sobre entrega do Registro F150 — <span className="mono">0110</span> e <span className="mono">DESC_EST</span> — na EFD-Contribuições para optantes do Simples Híbrido dispensados em 2026).
              </p>
            </div>

            {/* Cabeçalho e Filtros do Cadastro Normativo Estoque CBS */}
            <div className="card">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '12px',
                  flexWrap: 'wrap',
                  marginBottom: '12px',
                }}
              >
                <div>
                  <h3 style={{ margin: 0, fontSize: '15px', color: 'var(--ink)' }}>
                    Cadastro Normativo Versionado — Estoque de Abertura CBS (31/12/2026)
                  </h3>
                  <p className="hint" style={{ margin: '4px 0 0', fontSize: '12.5px' }}>
                    Versão <span className="mono">{resumoNormativo.versao}</span> · Atualizado em{' '}
                    <span className="mono">{resumoNormativo.atualizadoEm}</span> · Regras{' '}
                    <strong>{resumoNormativo.validadas}</strong> validadas e{' '}
                    <strong>{resumoNormativo.pendentes}</strong> pendentes de confirmação operacional
                  </p>
                </div>

                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {(['TODAS', 'VALIDADA', 'PENDENTE'] as const).map((st) => {
                    const ativo = filtroStatus === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        aria-pressed={ativo}
                        data-testid={`filtro-norma-estoque-${st.toLowerCase()}`}
                        onClick={() => setFiltroStatus(st)}
                        className={`st-touch-target ${
                          ativo ? 'st-btn-primary' : 'st-btn-secondary'
                        }`}
                        style={{ minHeight: '44px', padding: '6px 12px', fontSize: '12px' }}
                      >
                        {st === 'TODAS'
                          ? `Todas (${resumoNormativo.total})`
                          : st === 'VALIDADA'
                            ? `Validadas (${resumoNormativo.validadas})`
                            : `Pendentes (${resumoNormativo.pendentes})`}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ marginBottom: '12px' }}>
                <label
                  htmlFor={buscaNormaInputId}
                  className="small"
                  style={{ display: 'block', marginBottom: '6px', fontWeight: 600 }}
                >
                  Pesquisar regra, artigo legal, registro EFD (F150, 1950, 1980) ou DESC_EST
                </label>
                <input
                  id={buscaNormaInputId}
                  type="search"
                  value={buscaNorma}
                  onChange={(e) => setBuscaNorma(e.target.value)}
                  placeholder="Ex.: CBS_EST_001, Dec. 12.955, F150, PUC, art. 609..."
                  data-testid="input-busca-estoque-cbs"
                  style={{ width: '100%', minHeight: '44px' }}
                />
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table aria-label="Cadastro normativo versionado de regras fiscais do Estoque CBS" className="tbl" style={{ width: '100%', fontSize: '12.5px' }}>
                  <thead>
                    <tr>
                      <th scope="col">ID / Versão</th>
                      <th scope="col">Categoria</th>
                      <th scope="col">Fundamento Legal</th>
                      <th scope="col">Regra Operacional</th>
                      <th scope="col">Vigência</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {regrasFiltradas.map((regra) => {
                      const isPendente = regra.status_validacao === 'PENDENTE';
                      return (
                        <tr key={regra.regra_id}>
                          <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                            <strong>{regra.regra_id}</strong>
                            <div className="small muted">
                              {regra.tipo_calculo}
                              {regra.percentual !== null ? ` (${regra.percentual}%)` : ''}
                            </div>
                          </td>
                          <td>{regra.categoria}</td>
                          <td>
                            <div>{regra.fundamento_legal}</div>
                            <div className="small muted">{regra.fonte_oficial}</div>
                          </td>
                          <td>{regra.descricao}</td>
                          <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                            {regra.vigencia_inicio}
                            {regra.vigencia_fim ? ` → ${regra.vigencia_fim}` : ' → vig.'}
                          </td>
                          <td>
                            <span
                              className={`badge ${
                                isPendente ? 'amber' : 'ok'
                              }`}
                            >
                              {regra.status_validacao}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {regrasFiltradas.length === 0 && (
                      <tr>
                        <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: '16px' }}>
                          Nenhuma regra encontrada para o filtro informado.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Tabela Oficial DESC_EST (Anexo V NT 013/2026) + Escalonamento § 21-A */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
                gap: '16px',
              }}
            >
              <div className="card">
                <h4 style={{ margin: '0 0 8px', fontSize: '14px' }}>
                  Tabela DESC_EST (Anexo V — NT EFD-Contribuições 013/2026)
                </h4>
                <p className="hint" style={{ margin: '0 0 10px', fontSize: '12px' }}>
                  Conteúdo inicialmente previsto e parametrizável para escrituração do Registro F150 (<code>NAT_BC_CRED=18</code>).
                </p>
                <div style={{ overflowX: 'auto' }}>
                  <table aria-label="Tabela DESC_EST do Anexo V da NT EFD-Contribuições 013/2026" className="tbl" style={{ width: '100%', fontSize: '12px' }}>
                    <thead>
                      <tr>
                        <th scope="col">Cód.</th>
                        <th scope="col">Origem / Tributação</th>
                        <th scope="col">Descrição</th>
                      </tr>
                    </thead>
                    <tbody>
                      {catalogoEstoque.tabela_desc_est.map((item) => (
                        <tr key={item.codigo}>
                          <td className="mono">
                            <strong>{item.codigo}</strong>
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <div>{item.origem}</div>
                            <span
                              className={`badge ${
                                item.forma_tributacao === 'AD_REM' ? 'amber' : 'blue'
                              }`}
                            >
                              {item.forma_tributacao}
                            </span>
                          </td>
                          <td>
                            <div>{item.descricao}</div>
                            <div className="small muted">{item.fundamento_legal}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div className="card">
                  <h4 style={{ margin: '0 0 8px', fontSize: '14px' }}>
                    Escalonamento Adicional Cofins-Importação (Art. 8º, §§ 21 e 21-A)
                  </h4>
                  <p className="hint" style={{ margin: '0 0 10px', fontSize: '12px' }}>
                    Parcela vedada no cálculo do crédito presumido de CBS na importação (Dec. 12.955/2026, art. 607, § 3º, II), conforme data de registro da DI/Duimp.
                  </p>
                  <table aria-label="Escalonamento do adicional da Cofins-Importação Art. 8º parágrafos 21 e 21-A" className="tbl" style={{ width: '100%', fontSize: '12px' }}>
                    <thead>
                      <tr>
                        <th scope="col">Vigência DI/Duimp</th>
                        <th scope="col">Adicional</th>
                        <th scope="col">Base Legal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {catalogoEstoque.escalonamento_adicional_cofins_art8_p21.map((faixa, idx) => (
                        <tr key={idx}>
                          <td className="mono">
                            {faixa.vigencia_inicio ?? 'Início'} → {faixa.vigencia_fim ?? 'Atual'}
                          </td>
                          <td className="mono">
                            <strong>{faixa.aliquota_pct.toFixed(2)}%</strong>
                          </td>
                          <td className="small">{faixa.fundamento_legal}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="card" data-testid="card-sintese-puc-in2355">
                  <h4 style={{ margin: '0 0 8px', fontSize: '14px' }}>
                    Saldos Legados PIS/Cofins: PUC (IN RFB nº 2.355/2026) &amp; Registros 1950/1959
                  </h4>
                  <ul className="small" style={{ margin: 0, paddingLeft: '18px', lineHeight: 1.55 }}>
                    <li>
                      <strong>Registros 1950 / 1959 (NT 013/2026):</strong> validação histórica de saldos credores acumulados dos blocos <code>1100</code> (PIS) e <code>1500</code> (Cofins) na EFD-Contribuições.
                    </li>
                    <li>
                      <strong>PUC no PER/DCOMP Web (IN RFB 2.355/2026):</strong> Pedido de Utilização de Crédito aplicável aos saldos legados acumulados até a extinção do PIS/Cofins (distinto do estoque de abertura do <code>F150</code> em 12x).
                    </li>
                    <li>
                      <strong>CSTs admitidos no estoque:</strong>{' '}
                      <span className="mono">{catalogoEstoque.csts_credito_permitidos.join(', ')}</span>.
                    </li>
                    <li>
                      <strong>Tipos de Item SPED (00..10, 99):</strong>{' '}
                      {catalogoEstoque.tipos_item_sped.map((t) => `${t.codigo}=${t.tratamento}`).join(' · ')}
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
