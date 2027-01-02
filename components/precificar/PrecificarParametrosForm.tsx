'use client';

import React from 'react';
import type { RegimeTributario } from '@/lib/marco-legal';
import type { AliquotasSugeridas, PerfilClienteSaida } from '@/lib/precificacao';

export interface PrecificarParametrosFormProps {
  mode: 'cenario' | 'aliquotas';
  regime?: RegimeTributario;
  setRegime?: (v: RegimeTributario) => void;
  perfilSaida?: PerfilClienteSaida;
  setPerfilSaida?: (v: PerfilClienteSaida) => void;
  ano?: number;
  setAno?: (v: number) => void;
  ufOrigem?: string;
  setUfOrigem?: (v: string) => void;
  ufDestino?: string;
  setUfDestino?: (v: string) => void;
  margemAlvo?: number;
  setMargemAlvo?: (v: number) => void;
  despesasVar?: number;
  setDespesasVar?: (v: number) => void;
  rbt12?: number;
  setRbt12?: (v: number) => void;
  documentoInidoneo?: boolean;
  setDocumentoInidoneo?: (v: boolean) => void;
  incluirIbsCbsBcIcms?: boolean;
  setIncluirIbsCbsBcIcms?: (v: boolean) => void;
  compactContainer?: boolean;
  // Modo alíquotas
  temCustomizacao?: boolean;
  camposCustomizados?: string[];
  limparOverrides?: () => void;
  resetLabel?: string;
  modoEdicao?: boolean;
  setModoEdicao?: (v: boolean) => void;
  sugestao?: { aliquotasAplicadas: AliquotasSugeridas; camposEditados: string[] } | null;
  overrides?: Partial<AliquotasSugeridas>;
  aplicarCampoOverride?: (campo: keyof AliquotasSugeridas, valor: number) => void;
  empresaNome?: string;
  aliquotasAbertas?: boolean;
  setAliquotasAbertas?: (v: boolean) => void;
  aliquotasBodyId?: string;
  fundamentacaoResumo?: string;
}

export default function PrecificarParametrosForm(props: PrecificarParametrosFormProps) {
  if (props.mode === 'cenario') {
    const {
      regime = 'presumido',
      setRegime,
      perfilSaida = 'B2B',
      setPerfilSaida,
      ano = 2027,
      setAno,
      ufOrigem = 'PR',
      setUfOrigem,
      ufDestino = 'PR',
      setUfDestino,
      margemAlvo = 20,
      setMargemAlvo,
      despesasVar = 5,
      setDespesasVar,
      rbt12 = 360000,
      setRbt12,
      documentoInidoneo = false,
      setDocumentoInidoneo,
      incluirIbsCbsBcIcms = true,
      setIncluirIbsCbsBcIcms,
      compactContainer = false,
    } = props;

    const conteudoCenario = (
      <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
          <div>
            <label htmlFor="cenario-regime" style={{ fontSize: '12px', fontWeight: 600, display: 'block', marginBottom: 4 }}>
              Regime Tributário Adquirente:
            </label>
            <select id="cenario-regime" value={regime} onChange={(e) => setRegime?.(e.target.value as RegimeTributario)} style={{ minHeight: '44px' }}>
              <option value="simples">Simples Nacional (Tradicional)</option>
              <option value="simples_hibrido">Simples Híbrido (IBS/CBS por fora)</option>
              <option value="presumido">Lucro Presumido</option>
              <option value="real">Lucro Real</option>
            </select>
          </div>

          <div>
            <label htmlFor="cenario-perfil-saida" style={{ fontSize: '12px', fontWeight: 600, display: 'block', marginBottom: 4 }}>
              Perfil do Cliente na Saída (B2B × B2C):
            </label>
            <select
              id="cenario-perfil-saida"
              data-testid="select-perfil-saida"
              value={perfilSaida}
              onChange={(e) => setPerfilSaida?.(e.target.value as PerfilClienteSaida)}
              style={{ minHeight: '44px' }}
            >
              <option value="B2B">B2B — Revenda / Indústria Contribuinte (indFinal = 0)</option>
              <option value="B2C">B2C — Consumidor Final (indFinal = 1)</option>
            </select>
          </div>

          <div>
            <label htmlFor="cenario-ano" style={{ fontSize: '12px', fontWeight: 600, display: 'block', marginBottom: 4 }}>
              Ano de Vigência / Calendário:
            </label>
            <select id="cenario-ano" value={ano} onChange={(e) => setAno?.(Number(e.target.value))} style={{ minHeight: '44px' }}>
              <option value={2026}>2026 (CBS 0,9% / IBS 0,1% Teste)</option>
              <option value={2027}>2027 (CBS 10,4% / IBS 0,1% — 10,5% Senado)</option>
              <option value={2028}>2028 (CBS 10,4% / IBS 0,1% — 10,5%)</option>
              <option value={2029}>2029 (IBS 10% / ICMS 90%)</option>
              <option value={2031}>2031 (IBS 30% / ICMS 70%)</option>
              <option value={2033}>2033 (Vigência Plena 26,5%)</option>
            </select>
          </div>

          <div>
            <label htmlFor="cenario-uf-origem" style={{ fontSize: '12px', fontWeight: 600, display: 'block', marginBottom: 4 }}>
              UF Origem (Compra):
            </label>
            <input id="cenario-uf-origem" type="text" maxLength={2} value={ufOrigem} onChange={(e) => setUfOrigem?.(e.target.value.toUpperCase())} className="mono tabular-nums" style={{ minHeight: '44px' }} />
          </div>

          <div>
            <label htmlFor="cenario-uf-destino" style={{ fontSize: '12px', fontWeight: 600, display: 'block', marginBottom: 4 }}>
              UF Destino (Venda):
            </label>
            <input id="cenario-uf-destino" type="text" maxLength={2} value={ufDestino} onChange={(e) => setUfDestino?.(e.target.value.toUpperCase())} className="mono tabular-nums" style={{ minHeight: '44px' }} />
          </div>

          <div>
            <label htmlFor="cenario-margem" style={{ fontSize: '12px', fontWeight: 600, display: 'block', marginBottom: 4 }}>
              Margem Líquida Pretendida (%):
            </label>
            <input id="cenario-margem" type="number" step="0.5" value={margemAlvo} onChange={(e) => setMargemAlvo?.(Number(e.target.value))} className="tabular-nums" style={{ minHeight: '44px' }} />
          </div>

          <div>
            <label htmlFor="cenario-despesas" style={{ fontSize: '12px', fontWeight: 600, display: 'block', marginBottom: 4 }}>
              Despesas Comerciais / Variáveis (%):
            </label>
            <input id="cenario-despesas" type="number" step="0.5" value={despesasVar} onChange={(e) => setDespesasVar?.(Number(e.target.value))} className="tabular-nums" style={{ minHeight: '44px' }} />
          </div>

          <div>
            <label htmlFor="cenario-rbt12" style={{ fontSize: '12px', fontWeight: 600, display: 'block', marginBottom: 4 }}>
              Receita Bruta 12 Meses (RBT12 - R$):
            </label>
            <input id="cenario-rbt12" type="number" step="10000" value={rbt12} onChange={(e) => setRbt12?.(Number(e.target.value))} className="tabular-nums" style={{ minHeight: '44px' }} />
          </div>
        </div>

        <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 16 }}>
          <label htmlFor="cenario-inidoneo" style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', minHeight: '44px' }}>
            <input
              id="cenario-inidoneo"
              type="checkbox"
              checked={documentoInidoneo}
              onChange={(e) => setDocumentoInidoneo?.(e.target.checked)}
            />
            <span style={{ color: documentoInidoneo ? 'var(--bad)' : 'inherit', fontWeight: 600, fontSize: '12.5px' }}>
              ⚠️ Simular documento fiscal inidôneo (glosar 100% dos créditos fiscais - art. 41 LC 214)
            </span>
          </label>

          <label htmlFor="cenario-sefa-48-2026" style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', minHeight: '44px' }}>
            <input
              id="cenario-sefa-48-2026"
              type="checkbox"
              checked={incluirIbsCbsBcIcms}
              onChange={(e) => setIncluirIbsCbsBcIcms?.(e.target.checked)}
            />
            <span style={{ fontWeight: 600, fontSize: '12.5px' }}>
              📜 Aplicar Consulta SEFA/PR nº 48/2026 (IBS/CBS na BC do ICMS)
            </span>
          </label>
        </div>
      </>
    );

    if (compactContainer) {
      return conteudoCenario;
    }

    return (
      <div className="card" style={{ marginBottom: 20 }}>
        <h3 style={{ margin: '0 0 12px' }}>1. Cenário Fiscal da Empresa</h3>
        {conteudoCenario}
      </div>
    );
  }

  const {
    temCustomizacao = false,
    camposCustomizados = [],
    limparOverrides,
    resetLabel = 'Restaurar Alíquotas Padrão',
    modoEdicao = false,
    setModoEdicao,
    sugestao,
    overrides = {},
    aplicarCampoOverride,
    empresaNome,
    aliquotasAbertas = false,
    setAliquotasAbertas,
    aliquotasBodyId = 'precificar-aliquotas-body',
    fundamentacaoResumo = 'Alíquotas calculadas conforme LC 214/2025, RICMS/PR (Dec. 7.871/17) e matriz bitemporal estadual.',
  } = props;

  const isExpanded = Boolean(aliquotasAbertas || modoEdicao);

  const handleToggleAliquotas = () => {
    const next = !isExpanded;
    if (setAliquotasAbertas) {
      setAliquotasAbertas(next);
    }
    if (!next && modoEdicao && setModoEdicao) {
      setModoEdicao(false);
    }
  };

  const handleToggleEdicao = () => {
    const nextEdit = !modoEdicao;
    setModoEdicao?.(nextEdit);
    if (nextEdit && setAliquotasAbertas) {
      setAliquotasAbertas(true);
    }
  };

  return (
    <div className="card" data-testid="card-aliquotas-aplicadas" style={{ marginBottom: 20, width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0 }}>Alíquotas Aplicadas &amp; Edição</h3>
          {temCustomizacao && (
            <span
              className="badge"
              style={{
                background: 'var(--accent-amber-subtle)',
                color: 'var(--warn)',
                border: '1px solid #f59e0b',
                fontSize: '11px',
                fontWeight: 700,
              }}
              title="Existem alíquotas editadas manualmente salvas para esta empresa"
            >
              ● Customizada ({camposCustomizados.length})
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {temCustomizacao && (
            <button
              type="button"
              onClick={limparOverrides}
              className="btn-secundario st-touch-target"
              style={{
                minHeight: '44px',
                padding: '6px 12px',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: 'var(--bad)',
                borderColor: 'var(--border-crimson)',
                background: 'var(--accent-crimson-subtle)',
              }}
              title="Remover todas as alíquotas customizadas e restaurar os valores oficiais"
            >
              ↺ {resetLabel}
            </button>
          )}
          <button
            type="button"
            className="btn-secundario st-touch-target"
            style={{ fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
            onClick={handleToggleEdicao}
          >
            {modoEdicao ? 'Fechar Edição' : '✏️ Editar Alíquotas (Override)'}
          </button>
          <button
            type="button"
            data-testid="toggle-aliquotas-aplicadas"
            className="btn-secundario st-touch-target"
            aria-expanded={isExpanded}
            aria-controls={aliquotasBodyId}
            onClick={handleToggleAliquotas}
            style={{ fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
          >
            {isExpanded ? '▲ Recolher' : '▼ Expandir'}
          </button>
        </div>
      </div>

      {sugestao ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, marginTop: 12 }}>
            <div className="badge-stat">
              <span className="lbl">
                CBS Saída {overrides.cbsPct !== undefined && <span title="Alíquota customizada" style={{ color: 'var(--warn)' }}>● Custom</span>}
              </span>
              <span className="val tabular-nums">{sugestao.aliquotasAplicadas.cbsPct}%</span>
            </div>
            <div className="badge-stat">
              <span className="lbl">
                IBS Saída {overrides.ibsPct !== undefined && <span title="Alíquota customizada" style={{ color: 'var(--warn)' }}>● Custom</span>}
              </span>
              <span className="val tabular-nums">{sugestao.aliquotasAplicadas.ibsPct}%</span>
            </div>
            <div className="badge-stat">
              <span className="lbl">
                ICMS Saída {overrides.icmsVendaPct !== undefined && <span title="Alíquota customizada" style={{ color: 'var(--warn)' }}>● Custom</span>}
              </span>
              <span className="val tabular-nums">{sugestao.aliquotasAplicadas.icmsVendaPct}%</span>
            </div>
            <div className="badge-stat">
              <span className="lbl">
                Redução IVA {overrides.reducaoIbsCbsPct !== undefined && <span title="Alíquota customizada" style={{ color: 'var(--warn)' }}>● Custom</span>}
              </span>
              <span className="val tabular-nums">{sugestao.aliquotasAplicadas.reducaoIbsCbsPct}%</span>
            </div>
          </div>

          {(sugestao.camposEditados.length > 0 || temCustomizacao) && (
            <div role="status" aria-live="polite" style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="badge yellow" style={{ background: 'var(--accent-amber-subtle)', color: 'var(--warn)', border: '1px solid rgba(245, 158, 11, 0.45)' }}>
                ⚠️ Alíquotas customizadas persistidas ({empresaNome || 'Padrão'}):{' '}
                {(sugestao.camposEditados.length > 0 ? sugestao.camposEditados : camposCustomizados).join(', ')}
              </span>
            </div>
          )}

          <div id={aliquotasBodyId} hidden={!isExpanded} style={{ marginTop: 14, padding: 12, background: 'var(--bg-subtle)', borderRadius: 8 }}>
            <h4 style={{ margin: '0 0 10px', fontSize: '0.9rem' }}>
              Editar Alíquotas Manualmente (Persistência Automática por Empresa):
            </h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              <div>
                <label htmlFor="override-cbs" style={{ fontSize: '0.8rem', display: 'block', marginBottom: 2 }}>
                  CBS (%) {overrides.cbsPct !== undefined && <strong style={{ color: 'var(--warn)' }}>[custom]</strong>}
                </label>
                <input id="override-cbs" type="number" step="0.1" min="0" value={sugestao.aliquotasAplicadas.cbsPct} onChange={(e) => aplicarCampoOverride?.('cbsPct', Number(e.target.value))} />
              </div>
              <div>
                <label htmlFor="override-ibs" style={{ fontSize: '0.8rem', display: 'block', marginBottom: 2 }}>
                  IBS (%) {overrides.ibsPct !== undefined && <strong style={{ color: 'var(--warn)' }}>[custom]</strong>}
                </label>
                <input id="override-ibs" type="number" step="0.1" min="0" value={sugestao.aliquotasAplicadas.ibsPct} onChange={(e) => aplicarCampoOverride?.('ibsPct', Number(e.target.value))} />
              </div>
              <div>
                <label htmlFor="override-is" style={{ fontSize: '0.8rem', display: 'block', marginBottom: 2 }}>
                  IS (%) {overrides.isPct !== undefined && <strong style={{ color: 'var(--warn)' }}>[custom]</strong>}
                </label>
                <input id="override-is" type="number" step="0.1" min="0" value={sugestao.aliquotasAplicadas.isPct} onChange={(e) => aplicarCampoOverride?.('isPct', Number(e.target.value))} />
              </div>
              <div>
                <label htmlFor="override-icms" style={{ fontSize: '0.8rem', display: 'block', marginBottom: 2 }}>
                  ICMS Venda (%) {overrides.icmsVendaPct !== undefined && <strong style={{ color: 'var(--warn)' }}>[custom]</strong>}
                </label>
                <input id="override-icms" type="number" step="0.5" min="0" value={sugestao.aliquotasAplicadas.icmsVendaPct} onChange={(e) => aplicarCampoOverride?.('icmsVendaPct', Number(e.target.value))} />
              </div>
              <div>
                <label htmlFor="override-piscofins" style={{ fontSize: '0.8rem', display: 'block', marginBottom: 2 }}>
                  PIS/COFINS Venda (%) {overrides.pisCofinsVendaPct !== undefined && <strong style={{ color: 'var(--warn)' }}>[custom]</strong>}
                </label>
                <input id="override-piscofins" type="number" step="0.05" min="0" value={sugestao.aliquotasAplicadas.pisCofinsVendaPct} onChange={(e) => aplicarCampoOverride?.('pisCofinsVendaPct', Number(e.target.value))} />
              </div>
              <div>
                <label htmlFor="override-ipi" style={{ fontSize: '0.8rem', display: 'block', marginBottom: 2 }}>
                  IPI (%) {overrides.ipiPct !== undefined && <strong style={{ color: 'var(--warn)' }}>[custom]</strong>}
                </label>
                <input id="override-ipi" type="number" step="0.5" min="0" value={sugestao.aliquotasAplicadas.ipiPct} onChange={(e) => aplicarCampoOverride?.('ipiPct', Number(e.target.value))} />
              </div>
              <div>
                <label htmlFor="override-das" style={{ fontSize: '0.8rem', display: 'block', marginBottom: 2 }}>
                  DAS Efetivo Simples (%) {overrides.dasEfetivoPct !== undefined && <strong style={{ color: 'var(--warn)' }}>[custom]</strong>}
                </label>
                <input id="override-das" type="number" step="0.1" min="0" value={sugestao.aliquotasAplicadas.dasEfetivoPct} onChange={(e) => aplicarCampoOverride?.('dasEfetivoPct', Number(e.target.value))} />
              </div>
              <div>
                <label htmlFor="override-irpj" style={{ fontSize: '0.8rem', display: 'block', marginBottom: 2 }}>
                  IRPJ/CSLL Efetivo (%) {overrides.irpjCsllEfetivoPct !== undefined && <strong style={{ color: 'var(--warn)' }}>[custom]</strong>}
                </label>
                <input id="override-irpj" type="number" step="0.1" min="0" value={sugestao.aliquotasAplicadas.irpjCsllEfetivoPct} onChange={(e) => aplicarCampoOverride?.('irpjCsllEfetivoPct', Number(e.target.value))} />
              </div>
              <div>
                <label htmlFor="override-reducao" style={{ fontSize: '0.8rem', display: 'block', marginBottom: 2 }}>
                  Redução IVA (%) {overrides.reducaoIbsCbsPct !== undefined && <strong style={{ color: 'var(--warn)' }}>[custom]</strong>}
                </label>
                <input id="override-reducao" type="number" step="5" min="0" max="100" value={sugestao.aliquotasAplicadas.reducaoIbsCbsPct} onChange={(e) => aplicarCampoOverride?.('reducaoIbsCbsPct', Number(e.target.value))} />
              </div>
            </div>
            <p className="hint" style={{ margin: '10px 0 0', fontSize: '11.5px' }}>
              <b>Fundamentação:</b> {fundamentacaoResumo}
            </p>
          </div>
        </>
      ) : (
        <div id={aliquotasBodyId} hidden={!isExpanded} style={{ marginTop: 12 }}>
          <p className="hint" style={{ margin: 0, fontSize: '12px' }}>Carregando sugestão oficial de alíquotas...</p>
        </div>
      )}
    </div>
  );
}
