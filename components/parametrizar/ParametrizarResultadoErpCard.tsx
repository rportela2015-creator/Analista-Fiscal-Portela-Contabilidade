'use client';

import React, { useMemo, useState } from 'react';
import { ErpTabela, Reforma } from '@/lib/data';
import { XmlCtx, XmlParam } from '@/lib/xml';
import { buscarClassificacoes } from '@/lib/reforma';
import { FONTES, SELO_CLASSE } from './parametrizar-helpers';

export interface ParametrizarResultadoErpCardProps {
  p: XmlParam;
  erp: ErpTabela | null;
  ctx: XmlCtx;
  reforma: Reforma | null;
  onAbrirModalRelatorio: (modo: 'resumido' | 'detalhado') => void;
}

export default function ParametrizarResultadoErpCard({
  p,
  erp,
  ctx,
  reforma,
  onAbrirModalRelatorio,
}: ParametrizarResultadoErpCardProps) {
  const [aba, setAba] = useState<'xml' | 'tabela'>('xml');
  const [copiado, setCopiado] = useState('');
  const [buscaTabela, setBuscaTabela] = useState('');
  const [soOficial, setSoOficial] = useState(false);
  const [payloadAberto, setPayloadAberto] = useState(false);

  const linhasTabela = useMemo(() => {
    if (!erp) return [];
    const t = buscaTabela.trim().toLowerCase();
    return erp.itens.filter((i) => {
      if (soOficial && i.selo !== 'oficial') return false;
      if (!t) return true;
      return i.tag.toLowerCase().includes(t) || i.desc.toLowerCase().includes(t) || i.ex.toLowerCase().includes(t);
    });
  }, [erp, buscaTabela, soOficial]);

  const copiar = async (rotulo: string, conteudo: string) => {
    try {
      await navigator.clipboard.writeText(conteudo);
      setCopiado(rotulo);
      setTimeout(() => setCopiado(''), 2200);
    } catch {
      setCopiado('use Ctrl+C (clipboard bloqueado)');
      setTimeout(() => setCopiado(''), 2600);
    }
  };

  const erros = p.verificacoes.filter((x) => x.nivel === 'erro').length;

  return (
    <>
      <div className="card">
        <div className="tabs" style={{ marginBottom: 12 }}>
          <button className={`tab ${aba === 'xml' ? 'on' : ''}`} type="button" onClick={() => setAba('xml')}>
            Códigos e XML do documento
          </button>
          <button className={`tab tabular-nums ${aba === 'tabela' ? 'on' : ''}`} type="button" onClick={() => setAba('tabela')}>
            Tabela de campos (sua planilha) {erp ? `· ${erp.linhas}` : ''}
          </button>
          <span style={{ marginLeft: 'auto', alignSelf: 'center' }} className={erros ? 'badge red tabular-nums' : 'badge alta tabular-nums'}>
            {erros ? `${erros} bloqueante(s)` : 'sem bloqueantes'}
          </span>
          <button className="mini st-touch-target" style={{ alignSelf: 'center' }} type="button" onClick={() => copiar('xml', p.maqueta)}>
            copiar XML {copiado === 'xml' && <span className="copia">copiado ✓</span>}
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
            marginBottom: 14,
            padding: '10px 14px',
            background: 'var(--bg-surface-subtle)',
            borderRadius: 10,
            border: '1px solid var(--border-medium)',
          }}
        >
          <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--ink)' }}>Relatório para ERP:</span>
          <button
            type="button"
            className="st-btn-secondary st-touch-target"
            style={{ background: 'var(--accent-blue-subtle)', color: 'var(--accent-blue)', borderColor: 'rgba(59, 130, 246, 0.35)', fontWeight: 600, padding: '6px 14px' }}
            onClick={() => onAbrirModalRelatorio('resumido')}
            title="Gerar relatório de parametrização no modo resumido (somente campo e código correspondente)"
          >
            📋 Gerar Relatório ERP (Modo Resumido)
          </button>
          <button
            type="button"
            className="st-btn-secondary st-touch-target"
            style={{ fontWeight: 600, padding: '6px 14px', minHeight: '44px' }}
            onClick={() => onAbrirModalRelatorio('detalhado')}
            title="Gerar laudo pericial no modo detalhado com citação legal completa (lei, dispositivo, artigo)"
          >
            ⚖️ Gerar Relatório ERP (Modo Detalhado com Citação Legal)
          </button>
        </div>
        <p className="small muted">{p.resumo}</p>

        {aba === 'xml' && (
          <>
            <h3>Conferências de schema e coerência fiscal</h3>
            {p.verificacoes.map((x, i) => (
              <div key={i} className={`verif ${x.nivel}`}>
                <span className="c mono">{x.campo}</span><span>{x.texto}</span>
              </div>
            ))}

            <h3>Códigos por grupo do XML</h3>
            {p.campos.map((b) => (
              <div key={b.grupo} style={{ marginBottom: 14 }}>
                <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
                  <b className="mono">{b.grupo}</b><span className="small muted">{b.quando}</span>
                </div>
                <div className="scroll" style={{ maxHeight: 'none', border: 'none' }}>
                  <table className="tb">
                    <thead><tr><th style={{ width: 172 }}>tag</th><th style={{ width: 170 }}>valor</th><th>por quê</th><th style={{ width: 112 }}>origem</th></tr></thead>
                    <tbody>
                      {b.campos.map((c, ci) => (
                        <tr key={`${b.tag}/${c.tag}/${ci}`}>
                          <td className="mono">{c.tag}{c.grupo !== b.tag && c.grupo !== b.grupo.split(' ')[0] ? <div className="small muted">em {c.grupo}</div> : null}</td>
                          <td className={`mono tabular-nums ${c.valor ? '' : 'muted'}`}>{c.valor || '— a preencher —'}</td>
                          <td className="small">{c.motivo}</td>
                          <td><span className={`selo ${FONTES[c.fonte] || 'selo-derivada'}`}>{c.fonte}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}

            <div style={{ marginTop: 14, borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
              <button
                type="button"
                className="btn ghost st-touch-target"
                aria-expanded={payloadAberto}
                onClick={() => setPayloadAberto((prev) => !prev)}
                style={{ minHeight: '44px', padding: '8px 14px' }}
              >
                {payloadAberto ? '▲ Recolher Maqueta Técnica XML / Payload' : '▼ Exibir Maqueta Técnica XML / Payload'}
              </button>
              {payloadAberto && (
                <>
                  <h3 style={{ marginTop: 12 }}>Maqueta de XML</h3>
                  <pre className="xmlpre">{p.maqueta}</pre>
                  <p className="small muted">
                    Maqueta de <b>estrutura</b> (tags e códigos), não um arquivo válido para transmissão: faltam
                    assinatura, totalizadores e os valores que só o seu ERP tem. Use para configurar o mapeamento de
                    campos no emissor e conferir contra o XSD da sua Autorizada.
                  </p>
                </>
              )}
            </div>
          </>
        )}

        {aba === 'tabela' && (
          erp ? (
            <>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <label className="field" style={{ minWidth: 260 }}>
                  <span>buscar na planilha “{erp.arquivo}”</span>
                  <input value={buscaTabela} onChange={(e) => setBuscaTabela(e.target.value)} placeholder="tag, descrição ou exemplo" />
                </label>
                <label className="check" style={{ minHeight: '44px', cursor: 'pointer' }}><input type="checkbox" checked={soOficial} onChange={(e) => setSoOficial(e.target.checked)} /> só linhas conferidas com tabela oficial</label>
                <span className="small muted tabular-nums">{linhasTabela.length} de {erp.linhas} linhas · sha256 {erp.sha256}</span>
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                {Object.entries(erp.contagens).map(([k, n]) => (
                  <span key={k} className={`selo tabular-nums selo-${SELO_CLASSE[k] || 'derivada'}`}>{k}: {Number(n).toLocaleString('pt-BR')}</span>
                ))}
              </div>
              <p className="small muted" style={{ marginTop: 6 }}>{erp.aviso}</p>
              <div className="scroll">
                <table className="tb">
                  <thead><tr><th>campo / tag</th><th>descrição</th><th>tipo</th><th>tam.</th><th>exemplo</th><th>fonte</th><th>selo</th></tr></thead>
                  <tbody>
                    {linhasTabela.slice(0, 250).map((i, k) => (
                      <tr key={k}>
                        <td className="mono tabular-nums">{i.tag}</td>
                        <td className="small">{i.desc}</td>
                        <td className="small muted">{i.tipo}</td>
                        <td className="small mono tabular-nums">{i.tam}</td>
                        <td className="mono small tabular-nums">{i.ex}</td>
                        <td className="small muted mono">{i.fonte}</td>
                        <td><span className={`selo selo-${i.selo === 'oficial' ? 'oficial' : i.selo === 'duvidoso' ? 'duvidoso' : i.selo === 'inferido' ? 'inferido' : 'derivada'}`} title={i.nota}>{i.selo}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {linhasTabela.length > 250 && <p className="small muted tabular-nums">mostrando 250 de {linhasTabela.length} — refine a busca.</p>}
            </>
          ) : (
            <p className="hint">Tabela de campos não publicada. Rode <code className="mono">python3 scripts/baixar_erp.py</code> (lê o CSV em data/raw/erp) e <code className="mono">npm run dados</code>.</p>
          )
        )}
      </div>

      {ctx.cClassTribForcado && reforma?.disponivel && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>O que a tabela oficial diz sobre o código digitado</h3>
          {buscarClassificacoes(reforma, ctx.cClassTribForcado).map((c) => (
            <div key={c.c} className="note info" style={{ margin: 0 }}>
              <div className="t">{c.c} — CST {c.cst} · {c.cn}</div>
              <div className="x">{c.d}</div>
              <div className="src">tratamento: {c.tt || '—'} · alíquota: {c.ta || '—'} · documentos: {(c.df || []).join(' ') || '—'}</div>
            </div>
          ))}
          {buscarClassificacoes(reforma, ctx.cClassTribForcado).length === 0 && (
            <div className="note critico" style={{ margin: 0 }}>
              <div className="t">{ctx.cClassTribForcado} não consta na tabela oficial vigente</div>
              <div className="x">Emitir com código fora da base leva a rejeição. Consulte a aba “Reforma (IBS/CBS/IS)”.</div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
