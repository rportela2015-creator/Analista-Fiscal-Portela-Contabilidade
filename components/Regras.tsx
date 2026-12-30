'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dataset,
  RfbStatusPublico,
  invalidarCacheDados,
  loadDataset,
  loadRfbStatus,
  notificarDadosFiscaisAtualizados,
} from '@/lib/data';
import { invalidarCacheMarcoLegal, loadMarcoLegal } from '@/lib/marco-legal';
import {
  diagnosticarRespostaAtualizacao,
  type DiagnosticoAtualizacaoUi,
  type RespostaAtualizacaoLegal,
} from '@/lib/atualizacao-legal';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import {
  calcularKpisAuditoriaV4,
  type ResultadoKpisAuditoriaV4,
} from '@/lib/fiscal/kpis-auditoria';
import {
  KpiStrip,
  ProgressiveSection,
  LegalCitationBlock,
  type KpiItemData,
  type NormativeCitation,
} from '@/components/ui';

const CHAVE_SESSAO_TOKEN_ATUALIZAR = 'portela_update_token_session';

export default function Regras() {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO (antes de qualquer return condicional)
  const { nivel, isSenior } = useNivelOperacional();
  const [ds, setDs] = useState<Dataset | null>(null);
  const [rfbStatus, setRfbStatus] = useState<RfbStatusPublico | null>(null);
  const [statusRotaAtualizar, setStatusRotaAtualizar] = useState<{
    ativo: boolean;
    tokenConfigurado?: boolean;
    emAndamento?: boolean;
  } | null>(null);
  const [tokenAtualizacao, setTokenAtualizacao] = useState('');
  const [diagnostico, setDiagnostico] = useState<DiagnosticoAtualizacaoUi | null>(null);
  const [recarregandoCache, setRecarregandoCache] = useState(false);
  const [abrindo, setAbrindo] = useState('');
  const [saida, setSaida] = useState('');
  const [trabalhando, setTrabalhando] = useState(false);
  const [governancaV4Aberta, setGovernancaV4Aberta] = useState(false);
  const [esferaFiltro, setEsferaFiltro] = useState<'todas' | 'federal' | 'estadual-pr' | 'reforma' | 'harmonizado-wco'>('todas');
  const [carregandoGovernancaV4, setCarregandoGovernancaV4] = useState(false);
  const [resumoMotorV4, setResumoMotorV4] = useState<{
    ultimoDiff: {
      tipoFonte: string;
      versaoAnterior?: string | null;
      versaoNova?: string | null;
      incluidos: string[];
      alterados: unknown[];
      encerrados: string[];
      decisoesImpactadasCount: number;
      registradoEm: string;
    } | null;
    decisoesAtivasCount: number;
    pendentesReplayCount: number;
    kpis: ResultadoKpisAuditoriaV4;
  } | null>(null);
  const montadoRef = useRef(true);

  useEffect(() => {
    montadoRef.current = true;
    try {
      const tokenSalvo = sessionStorage.getItem(CHAVE_SESSAO_TOKEN_ATUALIZAR);
      if (tokenSalvo) setTokenAtualizacao(tokenSalvo);
    } catch {
      /* ambiente sem sessionStorage */
    }

    loadDataset()
      .then(async (d) => {
        if (!montadoRef.current) return;
        setDs(d);
        await d.pronto;
      })
      .catch(() => {
        if (montadoRef.current) setDs(null);
      });

    loadRfbStatus()
      .then((st) => {
        if (montadoRef.current) setRfbStatus(st);
      })
      .catch(() => {
        /* opcional */
      });

    fetch('/api/atualizar', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json().catch(() => null);
      })
      .then((info) => {
        if (montadoRef.current && info && typeof info.ativo === 'boolean') {
          setStatusRotaAtualizar({
            ativo: info.ativo,
            tokenConfigurado: info.tokenConfigurado,
            emAndamento: info.emAndamento,
          });
        }
      })
      .catch(() => {
        /* silencioso em ambiente sem API */
      });

    setCarregandoGovernancaV4(true);
    fetch('/api/motor-v4?recurso=resumo', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json().catch(() => null);
      })
      .then((data) => {
        if (montadoRef.current && data?.sucesso && data?.resumo) {
          setResumoMotorV4({
            ultimoDiff: data.resumo.ultimoDiff ?? null,
            decisoesAtivasCount: Number(data.resumo.decisoesAtivasCount ?? 0),
            pendentesReplayCount: Number(data.resumo.pendentesReplayCount ?? 0),
            kpis: data.resumo.kpis,
          });
        }
      })
      .catch(() => {
        /* opcional em ambiente offline/testes */
      })
      .finally(() => {
        if (montadoRef.current) setCarregandoGovernancaV4(false);
      });

    return () => {
      montadoRef.current = false;
    };
  }, []);

  const recarregarBasesLocais = useCallback(
    async (snapshotHint?: { updatedAt?: string | null; snapshotSha256?: string | null }) => {
      setRecarregandoCache(true);
      try {
        invalidarCacheDados();
        invalidarCacheMarcoLegal();
        const [novoDs, novoStatus] = await Promise.all([
          loadDataset().then(async (d) => {
            await d.pronto;
            return d;
          }),
          loadRfbStatus({ force: true }),
          loadMarcoLegal(),
        ]);
        if (!montadoRef.current) return;
        setDs(novoDs);
        setRfbStatus(novoStatus);
        notificarDadosFiscaisAtualizados({
          updatedAt: snapshotHint?.updatedAt || novoStatus?.updatedAt || novoDs.meta.gerado_em,
          snapshotSha256: snapshotHint?.snapshotSha256 || novoStatus?.snapshotSha256 || null,
        });
      } finally {
        if (montadoRef.current) setRecarregandoCache(false);
      }
    },
    []
  );

  const kpiItems = useMemo<KpiItemData[]>(() => {
    const r = ds?.rules;
    const totalNcms = ds?.records?.length ?? 0;
    const totalRgi = r?.rgi?.length ?? 0;
    const totalNotas = r?.notas_legais?.length ?? 0;
    const totalArmadilhas = r?.armadilhas?.length ?? 0;
    const invalidos = Number(ds?.meta?.validacao?.invalidos ?? 0);

    return [
      {
        id: 'kpi-regras-ncms',
        label: 'Base Oficial NCM (Siscomex)',
        value: totalNcms > 0 ? totalNcms.toLocaleString('pt-BR') : '—',
        subValue: ds?.meta?.ncm_vigente || 'Tabela NCM vigente',
        trafficLight: totalNcms > 0 ? 'info' : 'warning',
        statusLabel: 'Oficial',
      },
      {
        id: 'kpi-regras-rgi-notas',
        label: 'Camadas RGI & Notas Legais',
        value: `${totalRgi} RGI · ${totalNotas} Notas`,
        subValue: 'Regras Gerais de Interpretação SH',
        trafficLight: 'success',
        statusLabel: 'Ativo',
      },
      {
        id: 'kpi-regras-armadilhas',
        label: 'Armadilhas Monitoradas',
        value: `${totalArmadilhas} regras`,
        subValue: 'Travamento preventivo de ambiguidade',
        trafficLight: totalArmadilhas > 0 ? 'warning' : 'info',
        statusLabel: 'Auditoria',
      },
      {
        id: 'kpi-regras-integridade',
        label: 'Integridade das Referências',
        value: `${invalidos} inválidos`,
        subValue: `${Number(ds?.meta?.validacao?.ncs_citados_nas_regras ?? 0).toLocaleString('pt-BR')} NCMs validados`,
        trafficLight: invalidos === 0 ? 'success' : 'danger',
        statusLabel: invalidos === 0 ? '100% Íntegro' : 'Verificar',
      },
    ];
  }, [ds]);

  const citacoesNormativas = useMemo<NormativeCitation[]>(() => [
    {
      id: 'cit-regras-nesh',
      norma: 'IN RFB nº 2.169/2023 & NESH',
      artigo: 'Regras Gerais para Interpretação do Sistema Harmonizado (RGI 1 a 6)',
      ementa: 'Critérios hierárquicos determinísticos para classificação de mercadorias com notas explicativas oficiais.',
      esfera: 'harmonizado-wco',
      statusVigencia: 'vigente',
    },
    {
      id: 'cit-regras-lc214',
      norma: 'LC 214/2025 — Arts. 12, 14 e 47 (IBS/CBS por fora e não cumulatividade)',
      artigo: 'Arts. 12, 14 e 47 · NT 2026.008 · Padrão 2027 (CBS 10,40% + IBS 0,10% = 10,50%)',
      ementa: 'Integração das tabelas abertas da Calculadora de Tributos do Consumo (RFB) ao motor de parametrização, com IBS/CBS por fora e não cumulatividade vinculada ao Split Payment.',
      esfera: 'federal',
      statusVigencia: 'vigente',
    },
  ], []);

  const kpisBalanceadosV4 = useMemo<ResultadoKpisAuditoriaV4>(() => {
    if (resumoMotorV4?.kpis) return resumoMotorV4.kpis;
    return calcularKpisAuditoriaV4({ decisoes: [] });
  }, [resumoMotorV4]);

  if (!ds) return <div className="card"><span className="spin" /> carregando…</div>;
  const r = ds.rules;

  const atualizar = async (tipo: 'fontes' | 'completo' | 'reforma') => {
    setTrabalhando(true);
    setDiagnostico(null);
    setSaida('Executando atualização no servidor…');
    try {
      const headers: Record<string, string> = {};
      const tokenLimpo = tokenAtualizacao.trim();
      if (tokenLimpo) {
        headers.Authorization = `Bearer ${tokenLimpo}`;
        try {
          sessionStorage.setItem(CHAVE_SESSAO_TOKEN_ATUALIZAR, tokenLimpo);
        } catch {
          /* ambiente sem sessionStorage */
        }
      }

      const res = await fetch(`/api/atualizar?tipo=${tipo}`, { method: 'POST', headers });
      const j = (await res.json().catch(() => null)) as Partial<RespostaAtualizacaoLegal> | null;
      const diag = diagnosticarRespostaAtualizacao(res.status, j);

      setSaida(
        [`HTTP ${res.status}${j?.codigo ? ` (${j.codigo})` : ''}`, j?.stdout?.slice(-6000) || '', j?.error || '']
          .filter(Boolean)
          .join('\n\n')
      );

      if (res.ok && j?.ok) {
        await recarregarBasesLocais(j.snapshot || undefined);
      }

      if (montadoRef.current) {
        setDiagnostico(diag);
      }
    } catch (e: any) {
      const msg = e?.message || String(e);
      if (montadoRef.current) {
        setDiagnostico({
          nivel: 'erro',
          titulo: 'Erro de comunicação ao chamar /api/atualizar',
          mensagem: msg,
          avisosParciais: [],
        });
        setSaida(msg);
      }
    } finally {
      if (montadoRef.current) setTrabalhando(false);
    }
  };

  return (
    <>
      <div className="st-page-header">
        <div>
          <div className="st-page-title-row">
            <h2 className="st-page-title">Regras e Fontes</h2>
            <span className="st-badge-norma">RGI 1–6</span>
            <span className="st-badge-norma">NESH</span>
            <span className="st-badge-norma">Siscomex</span>
            <span className="st-badge-norma">LC 214/2025</span>
          </div>
          <p className="hint" style={{ margin: '4px 0 0' }}>
            Motor determinístico auditável, camadas de regras legais e fontes oficiais do Portal Único e RFB.
          </p>
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <KpiStrip items={kpiItems} level={nivel} />
      </div>

      {/* Filtro de Esfera Normativa no topo (Padrão Unificado Aba 8) */}
      <div className="card" style={{ marginBottom: 14, padding: '12px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <strong style={{ fontSize: 13, color: 'var(--ink)' }}>Filtrar por Esfera Normativa:</strong>
          <div role="group" aria-label="Filtro de esfera normativa" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(
              [
                ['todas', 'Todas as Esferas'],
                ['harmonizado-wco', 'SH / NESH (OMA)'],
                ['federal', 'Federal (RFB / TIPI)'],
                ['estadual-pr', 'Estadual (PR / ICMS)'],
                ['reforma', 'Reforma (LC 214/2025)'],
              ] as const
            ).map(([cod, label]) => (
              <button
                key={cod}
                type="button"
                aria-pressed={esferaFiltro === cod}
                onClick={() => setEsferaFiltro(cod)}
                className={esferaFiltro === cod ? 'btn st-touch-target' : 'mini st-touch-target'}
                style={{ minHeight: '44px', padding: '6px 12px' }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Critérios de Decisão</h2>
        <p className="hint">
          O motor é determinístico e auditável: retrieval lexical sobre a Tabela NCM vigente + camadas das Regras
          Gerais de Interpretação e das Notas Legais. Nada aqui é opinião de modelo de linguagem sobre tributação —
          cada código exibido existe na tabela oficial baixada do Portal Único.
        </p>
        <ol style={{ margin: 0, paddingLeft: 20 }}>
          {r.resumo_rotina.map((x, i) => <li key={i} className="small" style={{ marginBottom: 4 }}>{x}</li>)}
        </ol>
      </div>

      {(esferaFiltro === 'todas' || esferaFiltro === 'harmonizado-wco') && (
        <div style={{ marginTop: 14 }}>
          <ProgressiveSection
            id="sec-regras-rgi"
            title="Regras RGI e RLI (Sistema Harmonizado)"
            subtitle="Regras Gerais de Interpretação (RGI 1 a 6) e Regras Legais de Interpretação"
            minLevel="senior"
            currentLevel={nivel}
            defaultExpanded={false}
            onDemandTriggerLabel="Expandir Regras RGI e RLI"
          >
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(340px,1fr))' }}>
              {r.rgi.map((g) => (
                <div key={g.id} className="note info" style={{ margin: 0 }}>
                  <div className="t tabular-nums">{g.id} — {g.titulo}</div>
                  <div className="x">{g.texto}</div>
                  <div className="src"><b>Quando:</b> {g.quando}</div>
                </div>
              ))}
            </div>
          </ProgressiveSection>
        </div>
      )}

      {(esferaFiltro === 'todas' || esferaFiltro === 'harmonizado-wco' || esferaFiltro === 'federal') && (
        <div style={{ marginTop: 14 }}>
          <ProgressiveSection
            id="sec-regras-notas-legais"
            title="Notas Legais de Seção e Capítulo"
            subtitle="Restrições legais que deslocam o produto entre capítulos do SH"
            minLevel="senior"
            currentLevel={nivel}
            defaultExpanded={false}
            onDemandTriggerLabel="Expandir Notas Legais"
          >
            {r.notas_legais.map((n, idx) => (
              <div key={(n as any).id || n.alcance || (n as any).titulo || idx} className="note atencao" style={{ margin: '0 0 10px' }}>
                <div className="t">{n.alcance || (n as any).titulo || (n as any).id || 'Nota Legal'}</div>
                <div className="x">{n.texto}</div>
                <div className="mini-list">{n.ncms.map((c) => <span key={c} className="badge grey mono tabular-nums" title={ds.byD8.get(c.replace(/\D/g, ''))?.desc || 'fora da lista'}>{c}</span>)}</div>
              </div>
            ))}
          </ProgressiveSection>
        </div>
      )}

      {(esferaFiltro === 'todas' || esferaFiltro === 'estadual-pr' || esferaFiltro === 'federal' || esferaFiltro === 'reforma') && (
        <div className="card" style={{ marginTop: 14 }}>
          <h2>Armadilhas Monitoradas</h2>
          <p className="hint">Padrões em que o cadastro de produto quase sempre chega incompleto. Cada um gera nota e, quando aplicável, pedido explícito do dado que falta.</p>
          {r.armadilhas.map((a) => (
            <details key={a.id} className="fold" style={{ border: '1px solid var(--border-medium)', borderRadius: 10, marginBottom: 8 }}
              open={abrindo === a.id} onToggle={(e) => setAbrindo((e.target as HTMLDetailsElement).open ? a.id : '')}>
              <summary>{a.titulo}</summary>
              <div className="foldbody">
                <div className="x small">{a.explicacao}</div>
                <dl className="kv" style={{ marginTop: 10 }}>
                  <dt>Dispara por</dt><dd className="small">{a.quando.join(' · ')}</dd>
                  <dt>Ação</dt><dd className="small mono">{a.acao}</dd>
                  <dt>Códigos guias</dt>
                  <dd>{(a.candidatos || []).map((c) => <span key={c} className="badge grey mono tabular-nums" style={{ marginRight: 4 }} title={ds.byD8.get(c.replace(/\D/g, ''))?.desc || ''}>{c}</span>)}</dd>
                  <dt>Base</dt><dd className="small muted">{a.fonte}</dd>
                </dl>
              </div>
            </details>
          ))}
          <p className="small muted tabular-nums">
            Vocabulário carregado: {Object.keys(r.sinonimos).length} apelidos comerciais → nomes técnicos,{' '}
            {Object.keys(r.materiais).length} matérias, {Object.keys(r.usos).length} usos,{' '}
            {r.genericas.length} descrições residuais, {r.jargao_sem_valor_fiscal?.length || 0} termos de catálogo sem
            valor fiscal. Todos os NCMs citados nestas regras foram validados contra a tabela oficial na geração do
            dataset.
          </p>
        </div>
      )}

      <div style={{ marginTop: 14 }}>
        <ProgressiveSection
          id="sec-regras-historico-atualizacoes"
          title="Fontes Oficiais & Histórico de Atualizações do Motor"
          subtitle="Rastreabilidade de datasets, contagens, SHA-256 e sincronização RFB/Siscomex"
          minLevel="senior"
          currentLevel={nivel}
          defaultExpanded={false}
          onDemandTriggerLabel="Expandir Histórico de Atualizações do Motor e Sincronização"
        >
        <p className="hint tabular-nums">
          Dataset gerado em <b>{new Date(ds.meta.gerado_em).toLocaleString('pt-BR')}</b> · Tabela NCM{' '}
          <b>{ds.meta.ncm_vigente}</b> · <b>{ds.meta.ncm_ato}</b>
        </p>
        {ds.meta.aviso_fontes && (
          <div className="note critico" style={{ margin: '0 0 10px' }}>
            <div className="t">Dados desatualizados — fonte indisponível na última coleta</div>
            <div className="x">{ds.meta.aviso_fontes}</div>
          </div>
        )}
        <table className="tb">
          <thead><tr><th>base</th><th>origem</th><th>status</th><th className="num">linhas</th></tr></thead>
          <tbody>
            {Object.entries(ds.meta.fontes).map(([k, f]) => (
              <tr key={k}>
                <td className="mono small">{k}</td>
                <td className="small">{f.nome}{f.api ? <> · <a href={f.api} target="_blank" rel="noreferrer" className="mono small">api</a></> : ''}{f.url ? <> · <a href={f.url} target="_blank" rel="noreferrer" className="mono small">portal</a></> : ''}</td>
                <td className="small muted">{f.status}</td>
                <td className="num tabular-nums">{f.linhas?.toLocaleString('pt-BR') ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3>Contagens e validação</h3>
        <div className="row">
          {Object.entries(ds.meta.contagens).map(([k, v]) => (
            <span key={k} className="badge grey tabular-nums">{k}: {Number(v).toLocaleString('pt-BR')}</span>
          ))}
          <span className="badge alta tabular-nums">NCMs citados nas regras: {Number(ds.meta.validacao.ncs_citados_nas_regras ?? 0).toLocaleString('pt-BR')}</span>
          <span className="badge alta tabular-nums">códigos inexistentes na tabela: {Number(ds.meta.validacao.invalidos ?? 0)}</span>
        </div>
        <p className="small muted" style={{ marginTop: 8 }}>
          Validação registrada na geração: NCMs do agregador vs. Siscomex oficial —{' '}
          <span className="mono tabular-nums">{String(ds.meta.validacao.ncm_agregador_vs_siscomex)}</span>.
          PIS/COFINS e CEST são derivados e marcados como <i>confirmar</i>; IPI/II vêm de tabelas secundárias e
          devem ser conferidos no texto legal antes de uso fiscal.
        </p>

        <h3>Tabelas da reforma do consumo (IBS/CBS/IS)</h3>
        <p className="small muted tabular-nums">
          Vêm dos dados abertos da Calculadora de Tributos do Consumo (RFB), sem chave: tabela de
          CST-IBS/CBS, os {Number(ds.meta.validacao.reform_classes ?? 0).toLocaleString('pt-BR')} códigos cClassTrib com a fundamentação
          da LC 214/2025, as alíquotas de referência por UF/ano e a base do Imposto Seletivo por NCM
          (1 requisição por código — o script <code className="mono">scripts/baixar_is.py</code> retoma do
          cache se for interrompido). Se nada disso estiver disponível, o app não inventa código: o bloco
          “Reforma” do resultado avisa que a tabela não foi carregada.
        </p>

        <h3>Rebaixar dados do Portal Único Siscomex</h3>
        <p className="small muted">
          Aciona <code className="mono">POST /api/atualizar</code> delegando para <code className="mono">scripts/rfb-refresh.mjs</code>{' '}
          (staging + validação contra <code className="mono">rules/snapshot-floors.json</code> + publicação atômica em{' '}
          <code className="mono">public/data/</code> e recarga automática do cache local).
        </p>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 12px',
            marginBottom: 12,
            borderRadius: 8,
            background: 'var(--bg-surface-subtle)',
            border: '1px solid var(--border-medium)',
          }}
        >
          <div className="small tabular-nums" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span className={`badge ${statusRotaAtualizar?.ativo ? 'alta' : 'media'}`}>
              {statusRotaAtualizar?.ativo ? '✅ Rota /api/atualizar ativa' : '🔒 Rota /api/atualizar desativada (ENABLE_UPDATE_ROUTE)'}
            </span>
            {rfbStatus?.snapshotSha256 && (
              <span className="badge grey mono" title={`Snapshot completo SHA-256: ${rfbStatus.snapshotSha256}`}>
                Snapshot {rfbStatus.snapshotSha256.slice(0, 12)}… · {new Date(rfbStatus.updatedAt).toLocaleString('pt-BR')}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <label htmlFor="update-token" className="small muted" style={{ fontWeight: 600 }}>
              Token Bearer:
            </label>
            <input
              id="update-token"
              type="password"
              autoComplete="off"
              placeholder="UPDATE_TOKEN (Bearer)"
              value={tokenAtualizacao}
              onChange={(e) => setTokenAtualizacao(e.target.value)}
              style={{
                padding: '6px 10px',
                fontSize: '0.8rem',
                borderRadius: 6,
                border: '1px solid var(--border-medium)',
                minHeight: '44px',
                minWidth: 210,
              }}
            />
          </div>
        </div>

        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn st-touch-target" style={{ minHeight: '44px' }} type="button" onClick={() => atualizar('completo')} disabled={trabalhando || recarregandoCache}>
            {trabalhando ? <><span className="spin" /> atualizando…</> : 'baixar fontes + regenerar dataset'}
          </button>
          <button className="btn ghost st-touch-target" style={{ minHeight: '44px' }} type="button" onClick={() => atualizar('fontes')} disabled={trabalhando || recarregandoCache}>só baixar fontes</button>
          <button className="btn ghost st-touch-target" style={{ minHeight: '44px' }} type="button" onClick={() => atualizar('reforma')} disabled={trabalhando || recarregandoCache} title="Tabelas oficiais de IBS/CBS/IS + Imposto Seletivo por NCM (lento)">
            baixar tabelas da reforma
          </button>
          <button
            className="mini st-touch-target"
            style={{ minHeight: '44px', padding: '6px 12px' }}
            type="button"
            onClick={() => void recarregarBasesLocais()}
            disabled={trabalhando || recarregandoCache}
            title="Invalida cache local e recarrega meta.json, rfb-status.json e tabelas sem F5"
          >
            {recarregandoCache ? 'Recarregando…' : '↻ Recarregar cache local'}
          </button>
        </div>

        {diagnostico && (
          <div
            role={diagnostico.nivel === 'erro' ? 'alert' : 'status'}
            aria-live="polite"
            className={`note ${diagnostico.nivel === 'sucesso' ? 'info' : diagnostico.nivel === 'aviso' ? 'atencao' : 'critico'}`}
            style={{ marginTop: 12 }}
          >
            <div className="t">
              {diagnostico.nivel === 'sucesso' ? '✅ ' : diagnostico.nivel === 'aviso' ? '⚠️ ' : '⛔ '}
              {diagnostico.titulo}
            </div>
            <div className="x">{diagnostico.mensagem}</div>
            {diagnostico.avisosParciais.length > 0 && (
              <ul className="small" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                {diagnostico.avisosParciais.map((av, idx) => (
                  <li key={idx} className="mono">{av}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {saida && (
          <pre
            className="mono small tabular-nums"
            style={{
              background: 'var(--bg-surface-input)',
              color: 'var(--on-surface)',
              border: '1px solid var(--border-medium)',
              padding: 12,
              borderRadius: 10,
              overflow: 'auto',
              maxHeight: 320,
              whiteSpace: 'pre-wrap',
              marginTop: 12,
            }}
          >
            {saida}
          </pre>
        )}
        </ProgressiveSection>
      </div>

      <div style={{ marginTop: 14 }} className="card" data-testid="card-governanca-v4-regras">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 style={{ margin: 0 }}>Governança v4 · Diff de Fontes, Replay &amp; KPIs Balanceados</h2>
            <p className="hint" style={{ margin: '4px 0 0' }}>
              Monitoramento bitemporal de alterações RFB/Siscomex, decisões pendentes de replay e equilíbrio entre risco fiscal (FP) e oportunidade (FN).
            </p>
          </div>
          <button
            type="button"
            data-testid="btn-toggle-governanca-v4-regras"
            aria-expanded={governancaV4Aberta}
            onClick={() => setGovernancaV4Aberta((prev) => !prev)}
            className="btn ghost st-touch-target"
            style={{ minHeight: '44px' }}
          >
            {governancaV4Aberta ? 'Recolher Governança v4' : 'Expandir Governança v4'}
          </button>
        </div>

        {governancaV4Aberta && (
          <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {carregandoGovernancaV4 && (
              <div className="small muted">Consultando resumo bitemporal em /api/motor-v4…</div>
            )}

            <div className="row tabular-nums" style={{ gap: 10, flexWrap: 'wrap' }}>
              <div
                data-testid="resumo-diff-fontes-v4"
                className="note info"
                style={{ margin: 0, flex: '1 1 280px' }}
              >
                <div className="t">Último Diff de Fontes Oficiais</div>
                <div className="x">
                  {resumoMotorV4?.ultimoDiff ? (
                    <>
                      Fonte: <b>{resumoMotorV4.ultimoDiff.tipoFonte}</b> · Incluídos:{' '}
                      <b>{resumoMotorV4.ultimoDiff.incluidos.length}</b> · Alterados:{' '}
                      <b>{resumoMotorV4.ultimoDiff.alterados.length}</b> · Encerrados:{' '}
                      <b>{resumoMotorV4.ultimoDiff.encerrados.length}</b>
                    </>
                  ) : (
                    'Nenhum diff estruturado registrado no store v4 até o momento.'
                  )}
                </div>
              </div>

              <div
                data-testid="contador-replay-pendente-v4"
                className={`note ${(resumoMotorV4?.pendentesReplayCount ?? 0) > 0 ? 'atencao' : 'info'}`}
                style={{ margin: 0, flex: '0 1 260px' }}
              >
                <div className="t">Fila de Replay Bitemporal</div>
                <div className="x">
                  Decisões ativas: <b>{resumoMotorV4?.decisoesAtivasCount ?? 0}</b> · Pendentes de replay:{' '}
                  <b>{resumoMotorV4?.pendentesReplayCount ?? 0}</b>
                </div>
              </div>
            </div>

            <div
              data-testid="quadro-kpis-balanceados-v4"
              className="grid tabular-nums"
              style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 10 }}
            >
              <div className="note info" style={{ margin: 0 }}>
                <div className="t">% AUTO (com fundamento)</div>
                <div className="x">{kpisBalanceadosV4.percentualAuto}% ({kpisBalanceadosV4.percentualAutoComFundamento}% completo)</div>
              </div>
              <div className="note info" style={{ margin: 0 }}>
                <div className="t">% CONDICIONADA / REVISAO</div>
                <div className="x">{kpisBalanceadosV4.percentualCondicionada}% / {kpisBalanceadosV4.percentualRevisao}%</div>
              </div>
              <div className="note critico" style={{ margin: 0 }}>
                <div className="t">Falsos Positivos Benefício (Risco P1)</div>
                <div className="x">{kpisBalanceadosV4.falsosPositivosBeneficio} item(ns) · R$ {kpisBalanceadosV4.materialidadeRiscoP1Reais.toFixed(2)}</div>
              </div>
              <div className="note atencao" style={{ margin: 0 }}>
                <div className="t">Falsos Negativos Benefício (Pag. a Maior P2)</div>
                <div className="x">{kpisBalanceadosV4.falsosNegativosBeneficio} item(ns) · R$ {kpisBalanceadosV4.materialidadeOportunidadeP2Reais.toFixed(2)}</div>
              </div>
              <div className="note info" style={{ margin: 0 }}>
                <div className="t">Cobertura Certificada</div>
                <div className="x">{kpisBalanceadosV4.coberturaCertificadaPct}%</div>
              </div>
              <div className="note info" style={{ margin: 0 }}>
                <div className="t">Reversão AUTO / Replay</div>
                <div className="x">{kpisBalanceadosV4.taxaReversaoAutoPct}% reversão · {kpisBalanceadosV4.taxaReprodutibilidadeReplayPct}% replay</div>
              </div>
            </div>
          </div>
        )}
      </div>

      <div style={{ marginTop: 14 }}>
        <ProgressiveSection
          id="sec-regras-fundamentacao"
          title="Fundamentação Normativa do Motor"
          subtitle="Base jurídica do Sistema Harmonizado, NESH e tabelas da Reforma"
          minLevel="senior"
          currentLevel={nivel}
          defaultExpanded={false}
          onDemandTriggerLabel="Exibir Fundamentação Normativa das Regras"
          badge={<span className="badge amber" style={{ fontSize: '10px' }}>Nível Sênior</span>}
        >
          <LegalCitationBlock
            title="Normas e Fontes Oficiais"
            citations={citacoesNormativas}
            currentLevel={nivel}
            defaultCollapsed={false}
          />
        </ProgressiveSection>
      </div>
    </>
  );
}
