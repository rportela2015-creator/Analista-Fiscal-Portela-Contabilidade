'use client';

import React, { useCallback, useId, useMemo, useState } from 'react';
import {
  buscarDecisaoPersistida,
  reconciliarRelatorioComAcertos,
} from '@/lib/fiscal/de-para/adaptadores';
import { calcularResumoKpisDePara } from '@/lib/fiscal/de-para/regras-desconformidade';
import {
  obterBeneficioFiscalPorCodigo,
  type BeneficioFiscalAplicadoDePara,
} from '@/lib/fiscal/refino-cclasstrib-beneficios';
import type {
  ItemDeParaFiscal,
  OpcaoIbsCbsSugerida,
  RelatorioDeParaConsolidado,
  ResponsavelPassoConformidade,
  SeveridadeDePara,
  SugestaoClassificacaoCandidato,
} from '@/lib/types/de-para-fiscal';
import {
  gerarChaveProdutoSaneamento,
  type DecisaoSaneamentoProduto,
} from '@/lib/types/persistencia-fiscal';
import SugestoesDeterministicasCard from './SugestoesDeterministicasCard';
import ConfirmacaoGranularCamposCard, {
  type ParametrosGranularesConfirmados,
} from './ConfirmacaoGranularCamposCard';

export type { ParametrosGranularesConfirmados };

export type FormatoExportacaoDePara =
  | 'de-para-html'
  | 'de-para-txt'
  | 'de-para-csv'
  | 'carga-erp-csv';

export type FiltroSeveridadeDePara = 'PENDENTES' | 'TODOS' | SeveridadeDePara;

export interface ErroExportacaoDePara {
  codigo?: string;
  mensagem: string;
  bloqueioHardcoded?: boolean;
  formatoBloqueado?: FormatoExportacaoDePara;
}

export interface SentidoDocumentoPainel {
  sentido: 'ENTRADA_TERCEIRO' | 'SAIDA_PROPRIA';
  geraParametrizacaoSaida: boolean;
  explicacao: string;
}

export interface PainelDeParaFiscalProps {
  relatorio: RelatorioDeParaConsolidado;
  titulo?: string;
  itensPorPagina?: number;
  filtroInicial?: FiltroSeveridadeDePara;
  onExportar?: (
    formato: FormatoExportacaoDePara,
    permitirSimulacaoHardcoded?: boolean
  ) => Promise<void> | void;
  exportandoFormato?: string | null;
  erroExportacao?: ErroExportacaoDePara | null;
  onAcaoItem?: (item: ItemDeParaFiscal) => void;
  labelAcaoItem?: string;
  onEscolherSugestao?: (
    item: ItemDeParaFiscal,
    sugestao: SugestaoClassificacaoCandidato,
    opcaoIbsCbs?: OpcaoIbsCbsSugerida
  ) => Promise<void> | void;
  onConfirmarCamposGranulares?: (
    item: ItemDeParaFiscal,
    valores: ParametrosGranularesConfirmados
  ) => Promise<void> | void;
  onReverterAcerto?: (item: ItemDeParaFiscal) => Promise<void> | void;
  acertosPersistidos?: Record<string, DecisaoSaneamentoProduto>;
  salvandoItemChave?: string | null;
  sentidoDocumento?: SentidoDocumentoPainel | null;
}

const BADGE_SEVERIDADE: Record<
  SeveridadeDePara,
  { icone: string; rotulo: string; cor: string; bg: string; borda: string }
> = {
  BLOQUEANTE: {
    icone: '⛔',
    rotulo: 'Bloqueante',
    cor: 'var(--bad)',
    bg: 'var(--accent-crimson-subtle)',
    borda: 'var(--accent-crimson)',
  },
  ALERTA: {
    icone: '⚠️',
    rotulo: 'Alerta',
    cor: 'var(--warn)',
    bg: 'var(--accent-amber-subtle)',
    borda: 'var(--accent-amber)',
  },
  PENDENCIA_COBERTURA: {
    icone: 'ℹ️',
    rotulo: 'Pendência Cobertura PR',
    cor: 'var(--accent-blue)',
    bg: 'var(--accent-blue-subtle)',
    borda: 'var(--accent-blue)',
  },
  CONFORME: {
    icone: '✅',
    rotulo: 'Conforme',
    cor: 'var(--ok)',
    bg: 'var(--accent-emerald-glow)',
    borda: 'var(--accent-emerald)',
  },
};

const ROTULO_RESPONSAVEL: Record<ResponsavelPassoConformidade, string> = {
  FISCAL: 'FISCAL',
  ERP: 'ERP',
  FORNECEDOR: 'FORNECEDOR',
  CONTABIL: 'CONTÁBIL',
};

const ROTULO_TRILHA: Record<RelatorioDeParaConsolidado['trilha'], string> = {
  ENTRADA_XML: 'Auditoria Entrada (XML)',
  SAIDA_ERP: 'Parametrização ERP (Saída)',
  LOTE_CADASTRO: 'Lote Cadastral (CSV)',
};

const ROTULO_STATUS_ST: Record<
  ItemDeParaFiscal['aliquotasVigentes']['stStatus'],
  string
> = {
  SUJEITO_ST: 'Sujeito a ICMS-ST',
  EXCLUIDO_ST_PR: 'Excluído de ST no PR',
  PENDENTE_CONFERENCIA_ANEXO_IX: 'Pendente conferência Anexo IX',
  MONOFASICO_AD_REM: 'Monofásico Ad Rem',
  NAO_LISTADO_TABELA_PARCIAL: 'Não listado (tabela PR parcial)',
  NAO_APLICAVEL: 'ST Não Aplicável',
};

function fmtPct(v?: number): string {
  if (typeof v !== 'number' || Number.isNaN(v)) return '0,00%';
  return `${v.toFixed(2).replace('.', ',')}%`;
}

function formatarDataAcertoBr(iso?: string | null): string {
  const match = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : 'hoje';
}

export default function PainelDeParaFiscal({
  relatorio,
  titulo,
  itensPorPagina = 50,
  filtroInicial,
  onExportar,
  exportandoFormato = null,
  erroExportacao = null,
  onAcaoItem,
  labelAcaoItem = 'Parametrizar no ERP',
  onEscolherSugestao,
  onConfirmarCamposGranulares,
  onReverterAcerto,
  acertosPersistidos,
  salvandoItemChave = null,
  sentidoDocumento = null,
}: PainelDeParaFiscalProps) {
  // ── Hooks sempre no topo absoluto (scripts/hookcheck.mjs) ──
  const rawId = useId();
  const baseId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const buscaInputId = `${baseId}-busca-de-para`;

  const [acertosRecentesIds, setAcertosRecentesIds] = useState<Set<string>>(() => new Set());
  const [beneficiosLocaisPorItemId, setBeneficiosLocaisPorItemId] = useState<
    Record<string, BeneficioFiscalAplicadoDePara>
  >({});
  const [busca, setBusca] = useState('');
  const [pagina, setPagina] = useState(1);
  const [expandidos, setExpandidos] = useState<Set<string>>(() => new Set());
  const [feedbackAcerto, setFeedbackAcerto] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  const relatorioEfetivo = useMemo(() => {
    const reconciliado = reconciliarRelatorioComAcertos(relatorio, acertosPersistidos);
    const ufOp = reconciliado.operacao.ufOrigem || 'PR';
    const ehInterna =
      String(reconciliado.operacao.ufOrigem || '').toUpperCase() ===
      String(reconciliado.operacao.ufDestino || '').toUpperCase();
    let mudou = false;
    const itensComBeneficio = reconciliado.itens.map((it) => {
      const acerto = buscarDecisaoPersistida(acertosPersistidos, {
        codigoProduto: it.codigoProduto,
        ncmOriginal: it.ncmEscrituradoEntrada || it.ncmAtual,
        descricao: it.descricaoProduto,
      });
      const codBenefPersistido = String(acerto?.cBenefSelecionado || '').trim().toUpperCase();
      const ben =
        beneficiosLocaisPorItemId[it.id] ||
        (codBenefPersistido && codBenefPersistido !== 'SEM_CBENEF'
          ? obterBeneficioFiscalPorCodigo(ufOp, codBenefPersistido, reconciliado.operacao.dataFatoGerador)
          : null) ||
        it.beneficioFiscalAplicado ||
        null;
      if (!ben) return it;
      mudou = true;
      const aliqEfetiva =
        ehInterna && typeof ben.aliquotaEfetivaPct === 'number'
          ? ben.aliquotaEfetivaPct
          : null;
      return {
        ...it,
        beneficioFiscalAplicado: ben,
        aliquotasVigentes:
          aliqEfetiva !== null
            ? {
                ...it.aliquotasVigentes,
                icmsInternoBasePrPct: aliqEfetiva,
                fecopPct: 0,
                icmsTotalPrPct: aliqEfetiva,
              }
            : it.aliquotasVigentes,
        camposComparativos: it.camposComparativos.map((c) => {
          if (c.campo === 'cBenef') {
            return {
              ...c,
              valorRecomendado: ben.codigo,
              divergente: c.valorAtual !== ben.codigo,
              justificativa: `${ben.fundamentoLegal}${ben.instrucaoEfd ? ` · EFD: ${ben.instrucaoEfd}` : ''}`,
            };
          }
          if (c.campo === 'Alíquota ICMS/Interestadual' && aliqEfetiva !== null) {
            return {
              ...c,
              valorRecomendado: `${aliqEfetiva}%`,
              justificativa: `Carga efetiva ${aliqEfetiva}% pelo benefício ${ben.codigo} (${ben.fundamentoLegal}).`,
            };
          }
          return c;
        }),
      };
    });
    return mudou ? { ...reconciliado, itens: itensComBeneficio } : reconciliado;
  }, [relatorio, acertosPersistidos, beneficiosLocaisPorItemId]);

  const resumo = useMemo(
    () => calcularResumoKpisDePara(relatorioEfetivo.itens),
    [relatorioEfetivo.itens]
  );
  const totalBloqueantes = resumo.bloqueantes;
  const totalAlertas = resumo.alertas;
  const totalPendencias = resumo.pendenciasCobertura;
  const totalConformes = resumo.conformes;
  const totalItens = resumo.totalItens;
  const totalComPendencia = totalBloqueantes + totalAlertas + totalPendencias;
  const temPendentes = totalComPendencia > 0;
  const pctConformidade =
    totalItens > 0
      ? Number(((totalConformes / totalItens) * 100).toFixed(1))
      : 100;

  const [filtro, setFiltro] = useState<FiltroSeveridadeDePara>(
    () => filtroInicial ?? (temPendentes ? 'PENDENTES' : 'TODOS')
  );

  const pageSize = Math.max(1, itensPorPagina || 50);

  const itensFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return relatorioEfetivo.itens.filter((it) => {
      if (filtro === 'PENDENTES' && it.severidade === 'CONFORME' && !acertosRecentesIds.has(it.id)) {
        return false;
      }
      if (filtro !== 'TODOS' && filtro !== 'PENDENTES' && it.severidade !== filtro) {
        return false;
      }
      if (!termo) return true;
      const camposBusca = [
        it.codigoProduto,
        it.descricaoProduto,
        it.ncmAtual,
        it.ncmRecomendado,
        it.ncmEscrituradoEntrada || '',
      ]
        .join(' ')
        .toLowerCase();
      return camposBusca.includes(termo);
    });
  }, [relatorioEfetivo.itens, filtro, busca, acertosRecentesIds]);

  const acertosRecentesEmPendentes = useMemo(
    () =>
      filtro === 'PENDENTES'
        ? itensFiltrados.filter(
            (it) => it.severidade === 'CONFORME' && acertosRecentesIds.has(it.id)
          ).length
        : 0,
    [filtro, itensFiltrados, acertosRecentesIds]
  );

  const totalPaginas = Math.max(1, Math.ceil(itensFiltrados.length / pageSize));
  const paginaEfetiva = Math.min(Math.max(1, pagina), totalPaginas);

  const itensPaginados = useMemo(() => {
    const inicio = (paginaEfetiva - 1) * pageSize;
    return itensFiltrados.slice(inicio, inicio + pageSize);
  }, [itensFiltrados, paginaEfetiva, pageSize]);

  const handleEscolherSugestaoItem = useCallback(
    async (
      item: ItemDeParaFiscal,
      sugestao: SugestaoClassificacaoCandidato,
      opcaoIbsCbs?: OpcaoIbsCbsSugerida
    ) => {
      if (!onEscolherSugestao) return;
      try {
        await onEscolherSugestao(item, sugestao, opcaoIbsCbs);
        setAcertosRecentesIds((prev) => {
          const next = new Set(prev);
          next.add(item.id);
          return next;
        });
        setFeedbackAcerto({
          tipo: 'ok',
          texto: `Acerto persistido para ${item.codigoProduto}: NCM saída ${sugestao.ncmFormatado || sugestao.ncm} (EFD de entrada preservada).`,
        });
      } catch (err: unknown) {
        setFeedbackAcerto({
          tipo: 'erro',
          texto:
            err instanceof Error
              ? err.message
              : `Falha ao persistir acerto do item ${item.codigoProduto}.`,
        });
      }
    },
    [onEscolherSugestao]
  );

  const handleReverterAcertoItem = useCallback(
    async (item: ItemDeParaFiscal) => {
      if (!onReverterAcerto) return;
      try {
        await onReverterAcerto(item);
        setAcertosRecentesIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        setBeneficiosLocaisPorItemId((prev) => {
          if (!Object.prototype.hasOwnProperty.call(prev, item.id)) return prev;
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        setFeedbackAcerto({
          tipo: 'ok',
          texto: `Acerto revertido para ${item.codigoProduto}. Classificação anterior restaurada.`,
        });
      } catch (err: unknown) {
        setFeedbackAcerto({
          tipo: 'erro',
          texto:
            err instanceof Error
              ? err.message
              : `Falha ao reverter acerto do item ${item.codigoProduto}.`,
        });
      }
    },
    [onReverterAcerto]
  );

  const handleConfirmarCamposGranularesItem = useCallback(
    async (item: ItemDeParaFiscal, valores: ParametrosGranularesConfirmados) => {
      if (!onConfirmarCamposGranulares) return;
      try {
        await onConfirmarCamposGranulares(item, valores);
        setAcertosRecentesIds((prev) => {
          const next = new Set(prev);
          next.add(item.id);
          return next;
        });
        const benSel =
          valores.cBenefSelecionado && valores.cBenefSelecionado !== 'SEM_CBENEF'
            ? obterBeneficioFiscalPorCodigo(
                relatorio.operacao.ufOrigem || 'PR',
                valores.cBenefSelecionado,
                relatorio.operacao.dataFatoGerador
              )
            : null;
        setBeneficiosLocaisPorItemId((prev) => {
          const next = { ...prev };
          if (benSel) next[item.id] = benSel;
          else delete next[item.id];
          return next;
        });
        setFeedbackAcerto({
          tipo: 'ok',
          texto: `Acerto persistido para ${item.codigoProduto}: CFOP ${valores.cfopSaidaSelecionado}, CST/CSOSN ${valores.cstCsosnSaidaSelecionado}, cBenef ${valores.cBenefSelecionado}, IPI ${valores.cstIpiSelecionado}, PIS/COFINS ${valores.cstPisCofinsSelecionado}${valores.cClassTribSelecionado ? `, cClassTrib ${valores.cClassTribSelecionado}` : ''}.`,
        });
      } catch (err: unknown) {
        setFeedbackAcerto({
          tipo: 'erro',
          texto:
            err instanceof Error
              ? err.message
              : `Falha ao confirmar parâmetros granulares do item ${item.codigoProduto}.`,
        });
      }
    },
    [onConfirmarCamposGranulares, relatorio.operacao.ufOrigem, relatorio.operacao.dataFatoGerador]
  );

  const handleTrocarFiltro = (novoFiltro: FiltroSeveridadeDePara) => {
    setFiltro(novoFiltro);
    setPagina(1);
  };

  const handleTrocarBusca = (valor: string) => {
    setBusca(valor);
    setPagina(1);
  };

  const handleToggleItem = (id: string) => {
    setExpandidos((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const shaCurto = relatorio.rastreabilidadeSnapshot?.snapshotSha256
    ? relatorio.rastreabilidadeSnapshot.snapshotSha256.slice(0, 12)
    : 'N/A';

  return (
    <section
      aria-label={titulo || 'Painel De-Para de Conformidade Fiscal'}
      className="card"
      style={{
        marginTop: 18,
        marginBottom: 18,
        padding: 16,
        borderRadius: 10,
        background: 'var(--bg-card)',
        border: '1px solid var(--line)',
      }}
    >
      {/* Cabeçalho do Painel */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, fontSize: 16, color: 'var(--ink)' }}>
              {titulo || 'Relatório De-Para de Conformidade Fiscal'}
            </h3>
            <span className="badge blue mono" style={{ fontSize: 11 }}>
              {ROTULO_TRILHA[relatorio.trilha]}
            </span>
            {relatorio.rastreabilidadeSnapshot?.rtcMode && (
              <span className="badge grey mono" style={{ fontSize: 11 }}>
                RTC: {relatorio.rastreabilidadeSnapshot.rtcMode} · SHA {shaCurto}
              </span>
            )}
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 4 }}>
            Operação: <strong>{relatorio.operacao.ufOrigem}</strong> →{' '}
            <strong>{relatorio.operacao.ufDestino}</strong> · Regime:{' '}
            <strong>{relatorio.operacao.regimeTributario}</strong> · Ano:{' '}
            <strong className="tabular-nums">{relatorio.operacao.anoCalendario}</strong>
            {relatorio.operacao.chaveNfe && (
              <>
                {' '}
                · Chave: <code className="mono">{relatorio.operacao.chaveNfe}</code>
              </>
            )}
          </div>
        </div>

        {/* Cartão % Conformidade */}
        <div
          className="tabular-nums"
          style={{
            padding: '8px 14px',
            borderRadius: 8,
            border: `1px solid ${pctConformidade === 100 ? 'var(--accent-emerald)' : 'var(--accent-amber)'}`,
            background:
              pctConformidade === 100
                ? 'var(--accent-emerald-glow)'
                : 'var(--accent-amber-subtle)',
            textAlign: 'right',
          }}
        >
          <div style={{ fontSize: 11, color: 'var(--ink-2)' }}>Conformidade</div>
          <div
            style={{
              fontSize: 18,
              fontWeight: 700,
              color: pctConformidade === 100 ? 'var(--ok)' : 'var(--warn)',
            }}
          >
            {pctConformidade.toFixed(1).replace('.', ',')}%
          </div>
        </div>
      </div>

      {/* Faixa de Sentido do Documento (Entrada de Terceiro vs. Emissão Própria) */}
      {sentidoDocumento && (
        <div
          data-testid="faixa-sentido-documento"
          style={{
            marginBottom: 12,
            padding: '10px 12px',
            borderRadius: 10,
            border: `1px solid ${sentidoDocumento.sentido === 'ENTRADA_TERCEIRO'
              ? 'var(--accent-blue)'
              : 'var(--accent-emerald)'
              }`,
            background:
              sentidoDocumento.sentido === 'ENTRADA_TERCEIRO'
                ? 'var(--accent-blue-subtle)'
                : 'var(--accent-emerald-glow)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            fontSize: 12,
            color: 'var(--ink)',
          }}
        >
          <span
            className={`badge ${sentidoDocumento.sentido === 'ENTRADA_TERCEIRO' ? 'blue' : 'ok'} mono`}
            style={{ fontSize: 11, fontWeight: 700 }}
          >
            {sentidoDocumento.sentido === 'ENTRADA_TERCEIRO'
              ? 'Entrada de Terceiro → Parametrização de Saída no ERP'
              : 'Emissão Própria (Saída)'}
          </span>
          <span>{sentidoDocumento.explicacao}</span>
        </div>
      )}

      {/* Região Live Acessível para Confirmação / Reversão de Acerto */}
      <div
        role="status"
        aria-live="polite"
        data-testid="feedback-acerto-persistente"
        className={feedbackAcerto ? (feedbackAcerto.tipo === 'erro' ? 'note critico' : 'note info') : undefined}
        style={
          feedbackAcerto
            ? {
              marginBottom: 12,
              fontSize: 12.5,
              fontWeight: 600,
              ...(feedbackAcerto.tipo === 'ok'
                ? {
                  borderLeftColor: 'var(--accent-emerald)',
                  background: 'var(--accent-emerald-glow)',
                  color: 'var(--ink)',
                }
                : {}),
            }
            : {
              position: 'absolute',
              width: 1,
              height: 1,
              overflow: 'hidden',
              clip: 'rect(0 0 0 0)',
              whiteSpace: 'nowrap',
            }
        }
      >
        {feedbackAcerto?.texto || ''}
      </div>

      {/* Faixa de KPIs Clicáveis (Filtros Rápidos) */}
      <div
        role="group"
        aria-label="Filtros por severidade fiscal"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
          gap: 8,
          marginBottom: 14,
        }}
      >
        {(
          [
            {
              key: 'TODOS' as const,
              icone: '📋',
              rotulo: 'Todos',
              qtd: totalItens,
              cor: 'var(--ink)',
              borda: 'var(--line)',
            },
            {
              key: 'PENDENTES' as const,
              icone: '📌',
              rotulo: 'Pendentes',
              qtd: totalComPendencia,
              cor: 'var(--warn)',
              borda: 'var(--accent-amber)',
            },
            {
              key: 'BLOQUEANTE' as const,
              icone: '⛔',
              rotulo: 'Bloqueantes',
              qtd: totalBloqueantes,
              cor: 'var(--bad)',
              borda: 'var(--accent-crimson)',
            },
            {
              key: 'ALERTA' as const,
              icone: '⚠️',
              rotulo: 'Alertas',
              qtd: totalAlertas,
              cor: 'var(--warn)',
              borda: 'var(--accent-amber)',
            },
            {
              key: 'PENDENCIA_COBERTURA' as const,
              icone: 'ℹ️',
              rotulo: 'Pendência Cobertura PR',
              qtd: totalPendencias,
              cor: 'var(--accent-blue)',
              borda: 'var(--accent-blue)',
            },
            {
              key: 'CONFORME' as const,
              icone: '✅',
              rotulo: 'Conformes',
              qtd: totalConformes,
              cor: 'var(--ok)',
              borda: 'var(--accent-emerald)',
            },
          ] as const
        ).map((kpi) => {
          const ativo = filtro === kpi.key;
          return (
            <button
              key={kpi.key}
              type="button"
              className="st-touch-target"
              aria-pressed={ativo}
              onClick={() => handleTrocarFiltro(kpi.key)}
              style={{
                minHeight: '44px',
                padding: '8px 10px',
                borderRadius: 8,
                cursor: 'pointer',
                textAlign: 'left',
                background: ativo ? 'var(--accent-blue-subtle)' : 'var(--bg)',
                border: ativo ? `2px solid ${kpi.borda}` : '1px solid var(--line)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 2,
              }}
            >
              <span style={{ fontSize: 11.5, color: 'var(--ink-2)', fontWeight: 600 }}>
                {kpi.icone} {kpi.rotulo}
              </span>
              <strong
                className="tabular-nums"
                style={{ fontSize: 16, color: kpi.cor }}
              >
                {kpi.qtd}
              </strong>
            </button>
          );
        })}
      </div>

      {/* Barra de Exportação Governada */}
      {onExportar && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            marginBottom: 14,
            padding: 10,
            borderRadius: 8,
            background: 'var(--bg)',
            border: '1px solid var(--line)',
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginRight: 4 }}>
            Exportação De-Para:
          </span>
          <button
            type="button"
            className="btn primary"
            disabled={Boolean(exportandoFormato)}
            onClick={() => void onExportar('de-para-html', false)}
            style={{ minHeight: '44px', padding: '8px 12px', fontSize: 12.5 }}
          >
            {exportandoFormato === 'de-para-html'
              ? 'Gerando HTML/PDF...'
              : 'Relatório De-Para (HTML/PDF)'}
          </button>
          <button
            type="button"
            className="btn-secundario"
            disabled={Boolean(exportandoFormato)}
            onClick={() => void onExportar('de-para-txt', false)}
            style={{ minHeight: '44px', padding: '8px 12px', fontSize: 12.5 }}
          >
            {exportandoFormato === 'de-para-txt'
              ? 'Gerando TXT...'
              : 'Relatório De-Para (TXT)'}
          </button>
          <button
            type="button"
            className="btn-secundario"
            disabled={Boolean(exportandoFormato)}
            onClick={() => void onExportar('de-para-csv', false)}
            style={{ minHeight: '44px', padding: '8px 12px', fontSize: 12.5 }}
          >
            {exportandoFormato === 'de-para-csv'
              ? 'Gerando CSV...'
              : 'CSV De-Para (Auditoria)'}
          </button>
          <button
            type="button"
            className="btn-secundario"
            disabled={Boolean(exportandoFormato)}
            onClick={() => void onExportar('carga-erp-csv', false)}
            style={{ minHeight: '44px', padding: '8px 12px', fontSize: 12.5 }}
          >
            {exportandoFormato === 'carga-erp-csv'
              ? 'Gerando Carga ERP...'
              : 'CSV Carga ERP'}
          </button>
        </div>
      )}

      {/* Alerta de Bloqueio HTTP 503 Hardcoded ou Erro de Exportação */}
      {erroExportacao?.bloqueioHardcoded && (
        <div
          role="alert"
          aria-live="polite"
          style={{
            marginBottom: 14,
            padding: '12px 14px',
            borderRadius: 8,
            background: 'var(--accent-crimson-subtle)',
            border: '1.5px solid var(--border-crimson)',
            color: 'var(--ink)',
            fontSize: 12.5,
          }}
        >
          <div style={{ fontWeight: 700, color: 'var(--bad)', marginBottom: 4 }}>
            ⛔ Exportação Oficial Bloqueada (HTTP 503 —{' '}
            {erroExportacao.codigo || 'RTC_HARDCODED_BLOQUEADO'})
          </div>
          <div style={{ marginBottom: 8 }}>{erroExportacao.mensagem}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>
              Sincronize as tabelas oficiais executando <strong>npm run rfb:refresh</strong> ou
              continue em modo rascunho não oficial:
            </span>
            {onExportar && (
              <button
                type="button"
                className="btn-secundario"
                disabled={Boolean(exportandoFormato)}
                onClick={() =>
                  void onExportar(erroExportacao.formatoBloqueado || 'de-para-html', true)
                }
                style={{
                  minHeight: '44px',
                  padding: '8px 14px',
                  borderColor: 'var(--border-crimson)',
                  color: 'var(--bad)',
                  fontWeight: 700,
                }}
              >
                Gerar Rascunho Não Oficial (Hardcoded)
              </button>
            )}
          </div>
        </div>
      )}

      {erroExportacao && !erroExportacao.bloqueioHardcoded && (
        <div
          role="alert"
          aria-live="polite"
          className="note error"
          style={{ marginBottom: 14 }}
        >
          {erroExportacao.mensagem}
        </div>
      )}

      {/* Busca Textual + Contador acessível (aria-live) */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 280px' }}>
          <label htmlFor={buscaInputId} className="sr-only">
            Buscar por código, descrição ou NCM
          </label>
          <input
            id={buscaInputId}
            type="search"
            aria-label="Buscar por código, descrição ou NCM"
            placeholder="Buscar por código, descrição ou NCM..."
            value={busca}
            onChange={(e) => handleTrocarBusca(e.target.value)}
            style={{
              width: '100%',
              maxWidth: 420,
              minHeight: '44px',
              padding: '8px 12px',
              borderRadius: 6,
              border: '1px solid var(--line)',
              background: 'var(--bg)',
              color: 'var(--ink)',
            }}
          />
          {busca && (
            <button
              type="button"
              className="mini"
              onClick={() => handleTrocarBusca('')}
              style={{ minHeight: '44px', padding: '6px 12px' }}
            >
              Limpar
            </button>
          )}
        </div>

        <div
          role="status"
          aria-live="polite"
          data-testid="status-contagem-de-para"
          className="tabular-nums"
          style={{
            fontSize: 12,
            color: 'var(--ink-2)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <span>
            {exportandoFormato
              ? `Exportando formato ${exportandoFormato}... `
              : null}
            Filtro: <strong>{filtro}</strong> · Exibindo{' '}
            <strong>{itensPaginados.length}</strong> de{' '}
            <strong>{itensFiltrados.length}</strong> itens filtrados ({totalItens} no relatório
            {acertosRecentesEmPendentes > 0
              ? ` · inclui ${acertosRecentesEmPendentes} recém-confirmado(s)`
              : ''}{' '}
            · página {paginaEfetiva} de {totalPaginas})
          </span>
          {(filtro !== 'TODOS' || busca.trim() !== '') && totalItens > 0 && (
            <button
              type="button"
              data-testid="btn-mostrar-todos-de-para"
              className="mini st-touch-target"
              onClick={() => {
                handleTrocarFiltro('TODOS');
                if (busca) handleTrocarBusca('');
              }}
              style={{ minHeight: '44px', padding: '6px 12px', fontSize: 12 }}
            >
              Mostrar todos ({totalItens})
            </button>
          )}
        </div>
      </div>

      {/* Lista de Itens De-Para Expansíveis */}
      {itensPaginados.length === 0 ? (
        <div
          style={{
            padding: 18,
            borderRadius: 8,
            border: '1px dashed var(--line)',
            textAlign: 'center',
            color: 'var(--ink-2)',
            fontSize: 13,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <span>Nenhum item encontrado para o filtro selecionado ({filtro}).</span>
          {totalItens > 0 && (
            <button
              type="button"
              className="btn-secundario st-touch-target"
              onClick={() => {
                handleTrocarFiltro('TODOS');
                if (busca) handleTrocarBusca('');
              }}
              style={{ minHeight: '44px', padding: '8px 14px', fontSize: 12.5 }}
            >
              Exibir todos os {totalItens} itens do relatório
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {itensPaginados.map((item, idx) => {
            const aberto = expandidos.has(item.id);
            const panelId = `${baseId}-detalhe-${item.id.replace(/[^a-zA-Z0-9_-]/g, '_')}-${idx}`;
            const sev = BADGE_SEVERIDADE[item.severidade];
            const divergentes = item.camposComparativos.filter((c) => c.divergente);
            const chaveItem = gerarChaveProdutoSaneamento({
              codigoProduto: item.codigoProduto,
              ncmOriginal: item.ncmEscrituradoEntrada || item.ncmAtual,
              descricao: item.descricaoProduto,
            });
            const acertoItem = buscarDecisaoPersistida(acertosPersistidos, {
              codigoProduto: item.codigoProduto,
              ncmOriginal: item.ncmEscrituradoEntrada || item.ncmAtual,
              descricao: item.descricaoProduto,
            });
            const estaSalvando = Boolean(salvandoItemChave && salvandoItemChave === chaveItem);

            return (
              <article
                key={item.id}
                data-testid="de-para-item"
                style={{
                  border: `1px solid ${acertoItem
                    ? 'var(--border-accent, var(--accent-emerald))'
                    : aberto
                      ? sev.borda
                      : 'var(--line)'
                    }`,
                  borderRadius: 8,
                  background: 'var(--bg)',
                  overflow: 'hidden',
                }}
              >
                {/* Cabeçalho Compacto do Item */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                    padding: '10px 12px',
                  }}
                >
                  <button
                    type="button"
                    className="st-touch-target"
                    aria-expanded={aberto}
                    aria-controls={panelId}
                    onClick={() => handleToggleItem(item.id)}
                    style={{
                      flex: '1 1 320px',
                      minHeight: '44px',
                      background: 'transparent',
                      border: 'none',
                      padding: 0,
                      textAlign: 'left',
                      cursor: 'pointer',
                      color: 'var(--ink)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        padding: '3px 8px',
                        borderRadius: 6,
                        color: sev.cor,
                        background: sev.bg,
                        border: `1px solid ${sev.borda}`,
                      }}
                    >
                      {sev.icone} {sev.rotulo}
                    </span>
                    {acertoItem && (
                      <span
                        className="badge ok selo-oficial mono tabular-nums"
                        style={{ fontSize: 11, fontWeight: 700 }}
                      >
                        ✓ Acerto Persistido ({formatarDataAcertoBr(acertoItem.confirmadoEm)})
                      </span>
                    )}
                    <code className="mono" style={{ fontSize: 12, fontWeight: 700 }}>
                      {item.codigoProduto}
                    </code>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      {item.descricaoProduto}
                    </span>
                    <span className="mono tabular-nums" style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>
                      NCM {item.ncmAtual} → {item.ncmRecomendado}
                    </span>
                    {item.enquadramentoV4 && (
                      <span
                        data-testid="badge-v4-status-item"
                        className={`badge ${item.enquadramentoV4.status === 'AUTO' ? 'ok' : item.enquadramentoV4.status === 'CONDICIONADA' ? 'blue' : 'media'} mono`}
                        style={{ fontSize: 10.5, fontWeight: 700 }}
                        title={item.enquadramentoV4.motivoFinal}
                      >
                        {item.enquadramentoV4.dispensadoSimples2026
                          ? 'Simples 2026 DAS'
                          : item.enquadramentoV4.status === 'AUTO'
                            ? `v4 AUTO · ${item.enquadramentoV4.cClassTribRecomendado || '—'}`
                            : `v4 ${item.enquadramentoV4.status}${item.enquadramentoV4.candidatosPossiveis.length > 0 ? ` · ${item.enquadramentoV4.candidatosPossiveis.length} hip.` : ''}`}
                      </span>
                    )}
                    {item.beneficioFiscalAplicado && (
                      <span
                        data-testid="badge-beneficio-aplicado"
                        className="badge ok mono"
                        style={{ fontSize: 10.5, fontWeight: 700 }}
                      >
                        cBenef {item.beneficioFiscalAplicado.codigo}
                        {item.beneficioFiscalAplicado.aliquotaEfetivaPct !== null
                          ? ` · ${item.beneficioFiscalAplicado.aliquotaEfetivaPct}%`
                          : ''}
                      </span>
                    )}
                    {divergentes.length > 0 && (
                      <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
                        {divergentes.map((c) => (
                          <span
                            key={c.campo}
                            className="badge media mono"
                            style={{ fontSize: 10.5 }}
                          >
                            {c.campo}
                          </span>
                        ))}
                      </span>
                    )}
                    <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--ink-2)', fontWeight: 600 }}>
                      {aberto ? '▲ Recolher edição' : '✏️ Editar campos / Detalhar De-Para'}
                    </span>
                  </button>

                  {onAcaoItem && (
                    <button
                      type="button"
                      className="btn-secundario"
                      onClick={() => onAcaoItem(item)}
                      style={{ minHeight: '44px', padding: '6px 12px', fontSize: 12 }}
                    >
                      {labelAcaoItem}
                    </button>
                  )}
                </div>

                {/* Conteúdo Expandido: 3 Blocos Canônicos */}
                {aberto && (
                  <div
                    id={panelId}
                    style={{
                      borderTop: '1px solid var(--line)',
                      padding: 14,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 14,
                      background: 'var(--bg-card)',
                    }}
                  >
                    {/* BLOCO 1: Comparativo DE -> PARA */}
                    <div>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 8,
                          marginBottom: 8,
                        }}
                      >
                        <h4 style={{ margin: 0, fontSize: 13.5, color: 'var(--ink)' }}>
                          1. Comparativo DE → PARA
                        </h4>
                        {item.trilha === 'ENTRADA_XML' && (
                          <span
                            className="badge blue mono"
                            style={{ fontSize: 11, fontWeight: 700 }}
                          >
                            🔒 NCM Escriturado Imutável (EFD):{' '}
                            {item.ncmEscrituradoEntrada || item.ncmAtual}
                          </span>
                        )}
                      </div>

                      <div style={{ overflowX: 'auto' }}>
                        <table
                          className="tabular-nums"
                          style={{
                            width: '100%',
                            borderCollapse: 'collapse',
                            fontSize: 12,
                          }}
                        >
                          <thead>
                            <tr style={{ borderBottom: '1px solid var(--line)', textAlign: 'left' }}>
                              <th style={{ padding: '6px 8px' }}>Campo</th>
                              <th style={{ padding: '6px 8px' }}>Valor Atual (DE)</th>
                              <th style={{ padding: '6px 8px' }}>Valor Recomendado (PARA)</th>
                              <th style={{ padding: '6px 8px' }}>Status</th>
                              <th style={{ padding: '6px 8px' }}>Justificativa</th>
                            </tr>
                          </thead>
                          <tbody>
                            {item.camposComparativos.map((campo) => (
                              <tr
                                key={campo.campo}
                                style={{
                                  borderBottom: '1px solid var(--line)',
                                  background: campo.divergente
                                    ? 'rgba(245, 158, 11, 0.08)'
                                    : 'transparent',
                                }}
                              >
                                <td style={{ padding: '6px 8px', fontWeight: 700 }}>
                                  {campo.campo}
                                </td>
                                <td className="mono" style={{ padding: '6px 8px' }}>
                                  {campo.valorAtual || '—'}
                                </td>
                                <td className="mono" style={{ padding: '6px 8px', fontWeight: 700 }}>
                                  {campo.valorRecomendado || '—'}
                                </td>
                                <td style={{ padding: '6px 8px' }}>
                                  <span
                                    style={{
                                      fontWeight: 700,
                                      color: campo.divergente ? 'var(--warn)' : 'var(--ok)',
                                    }}
                                  >
                                    {campo.divergente ? '⚠️ Divergente' : '✅ Conforme'}
                                  </span>
                                </td>
                                <td style={{ padding: '6px 8px', color: 'var(--ink-2)' }}>
                                  {campo.justificativa}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Subbloco: Sugestões Determinísticas + Escolha Persistente */}
                    <SugestoesDeterministicasCard
                      item={item}
                      acertoPersistido={acertoItem}
                      salvando={estaSalvando}
                      onEscolherSugestao={
                        onEscolherSugestao
                          ? (sugestao, opcaoIbsCbs) =>
                            handleEscolherSugestaoItem(item, sugestao, opcaoIbsCbs)
                          : undefined
                      }
                      onReverterAcerto={
                        onReverterAcerto ? () => handleReverterAcertoItem(item) : undefined
                      }
                    />

                    {/* Subbloco v4: Hipóteses Trivalentes e Benefício Aplicado */}
                    {(item.enquadramentoV4 || item.beneficioFiscalAplicado) && (
                      <div
                        data-testid="resumo-enquadramento-v4-item"
                        style={{
                          padding: '8px 12px',
                          borderRadius: 8,
                          border: '1px solid var(--line)',
                          background: 'var(--bg)',
                          fontSize: 12,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                        }}
                      >
                        {item.enquadramentoV4 && (
                          <div>
                            <strong>Motor Trivalente v4:</strong>{' '}
                            <span className="mono">{item.enquadramentoV4.status}</span> · Cobertura{' '}
                            <span className="mono">{item.enquadramentoV4.nivelCobertura}</span>
                            {item.enquadramentoV4.candidatosPossiveis.length > 0 && (
                              <span>
                                {' '}
                                · Hipóteses pendentes:{' '}
                                <span className="mono">
                                  {item.enquadramentoV4.candidatosPossiveis
                                    .map((c) => `${c.cClassTrib} (-${c.reducaoPct}%)`)
                                    .join(', ')}
                                </span>
                                {item.enquadramentoV4.predicadosPendentes.length > 0
                                  ? ` (${item.enquadramentoV4.predicadosPendentes.length} requisito(s))`
                                  : ''}
                              </span>
                            )}
                          </div>
                        )}
                        {item.beneficioFiscalAplicado && (
                          <div>
                            <strong>Benefício Estadual Confirmado:</strong>{' '}
                            <span className="mono">{item.beneficioFiscalAplicado.codigo}</span> —{' '}
                            {item.beneficioFiscalAplicado.titulo} ({item.beneficioFiscalAplicado.fundamentoLegal})
                          </div>
                        )}
                      </div>
                    )}

                    {/* Subbloco Granular: Confirmação individual por campo (inclusive quando NCM já é Conforme) */}
                    <ConfirmacaoGranularCamposCard
                      item={item}
                      regimeTributario={relatorioEfetivo.operacao.regimeTributario}
                      ufOrigem={relatorioEfetivo.operacao.ufOrigem}
                      ufDestino={relatorioEfetivo.operacao.ufDestino}
                      dataFatoGerador={relatorioEfetivo.operacao.dataFatoGerador}
                      acertoPersistido={acertoItem}
                      salvando={estaSalvando}
                      onConfirmarCampos={
                        onConfirmarCamposGranulares
                          ? handleConfirmarCamposGranularesItem
                          : undefined
                      }
                      onReverterAcerto={
                        onReverterAcerto ? () => handleReverterAcertoItem(item) : undefined
                      }
                    />

                    {/* BLOCO 2: Alíquotas Vigentes */}
                    <div>
                      <h4 style={{ margin: '0 0 8px', fontSize: 13.5, color: 'var(--ink)' }}>
                        2. Alíquotas Vigentes &amp; Parâmetros Fiscais
                      </h4>
                      <div
                        className="tabular-nums"
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                          gap: 10,
                          fontSize: 12,
                        }}
                      >
                        <div
                          style={{
                            padding: 10,
                            borderRadius: 6,
                            border: '1px solid var(--line)',
                            background: 'var(--bg)',
                          }}
                        >
                          <div style={{ fontWeight: 700, marginBottom: 4 }}>ICMS PR &amp; FECOP</div>
                          <div>
                            ICMS Base PR:{' '}
                            <strong>{fmtPct(item.aliquotasVigentes.icmsInternoBasePrPct)}</strong>
                          </div>
                          <div>
                            FECOP PR:{' '}
                            <strong>{fmtPct(item.aliquotasVigentes.fecopPct)}</strong>
                            {item.aliquotasVigentes.marcacaoFecopErp && (
                              <span className="badge media mono" style={{ marginLeft: 6, fontSize: 10.5 }}>
                                {item.aliquotasVigentes.marcacaoFecopErp}
                              </span>
                            )}
                          </div>
                          <div>
                            ICMS Total PR:{' '}
                            <strong>{fmtPct(item.aliquotasVigentes.icmsTotalPrPct)}</strong>
                          </div>
                          {typeof item.aliquotasVigentes.icmsInterestadualEsperadoPct === 'number' && (
                            <div>
                              ICMS Interestadual Esperado:{' '}
                              <strong>
                                {fmtPct(item.aliquotasVigentes.icmsInterestadualEsperadoPct)}
                              </strong>
                            </div>
                          )}
                        </div>

                        <div
                          style={{
                            padding: 10,
                            borderRadius: 6,
                            border: '1px solid var(--line)',
                            background: 'var(--bg)',
                          }}
                        >
                          <div style={{ fontWeight: 700, marginBottom: 4 }}>ST / MVA &amp; DIFAL</div>
                          <div>
                            Status ST:{' '}
                            <strong>{ROTULO_STATUS_ST[item.aliquotasVigentes.stStatus]}</strong>
                          </div>
                          <div>
                            MVA Original:{' '}
                            <strong>{fmtPct(item.aliquotasVigentes.mvaOriginalPct)}</strong>
                            {typeof item.aliquotasVigentes.mvaAjustadaPct === 'number' && (
                              <>
                                {' '}
                                · Ajustada:{' '}
                                <strong>{fmtPct(item.aliquotasVigentes.mvaAjustadaPct)}</strong>
                              </>
                            )}
                          </div>
                          {item.aliquotasVigentes.decretoExclusaoSt && (
                            <div style={{ color: 'var(--warn)' }}>
                              Exclusão: {item.aliquotasVigentes.decretoExclusaoSt}
                            </div>
                          )}
                          <div>
                            DIFAL:{' '}
                            <strong>
                              {item.aliquotasVigentes.difalAplicavel
                                ? `Aplicável (${fmtPct(item.aliquotasVigentes.difalAliquotaPct)} · ${item.aliquotasVigentes.difalBaseCalculoTipo || 'base_dupla'})`
                                : 'Não aplicável'}
                            </strong>
                          </div>
                        </div>

                        <div
                          style={{
                            padding: 10,
                            borderRadius: 6,
                            border: '1px solid var(--line)',
                            background: 'var(--bg)',
                          }}
                        >
                          <div style={{ fontWeight: 700, marginBottom: 4 }}>Federal / Simples</div>
                          <div>
                            Modalidade:{' '}
                            <strong className="mono">
                              {item.aliquotasVigentes.pisCofinsOuSimples.modalidade}
                            </strong>
                          </div>
                          <div>
                            CST PIS/COFINS:{' '}
                            <strong className="mono">
                              {item.aliquotasVigentes.pisCofinsOuSimples.cstPisCofins}
                            </strong>
                          </div>
                          <div>
                            PIS:{' '}
                            <strong>
                              {fmtPct(item.aliquotasVigentes.pisCofinsOuSimples.aliqPisPct)}
                            </strong>{' '}
                            · COFINS:{' '}
                            <strong>
                              {fmtPct(item.aliquotasVigentes.pisCofinsOuSimples.aliqCofinsPct)}
                            </strong>
                          </div>
                        </div>

                        <div
                          style={{
                            padding: 10,
                            borderRadius: 6,
                            border: '1px solid var(--line)',
                            background: 'var(--bg)',
                          }}
                        >
                          <div style={{ fontWeight: 700, marginBottom: 4 }}>
                            IBS / CBS / IS (RTC)
                          </div>
                          <div>
                            CST / cClassTrib:{' '}
                            <strong className="mono">
                              {item.aliquotasVigentes.reformaTributaria.cstIbsCbs ||
                                (item.aliquotasVigentes.reformaTributaria.enquadramentoPendente
                                  ? 'A_CONFIRMAR'
                                  : '—')}{' '}
                              /{' '}
                              {item.aliquotasVigentes.reformaTributaria.cClassTrib ||
                                (item.aliquotasVigentes.reformaTributaria.requerConferenciaAnexoIX
                                  ? 'ANEXO_IX_PENDENTE'
                                  : 'A_CONFIRMAR')}
                            </strong>
                          </div>
                          <div>
                            CBS:{' '}
                            <strong>
                              {fmtPct(item.aliquotasVigentes.reformaTributaria.aliqCbsPct)}
                            </strong>{' '}
                            · IBS:{' '}
                            <strong>
                              {fmtPct(item.aliquotasVigentes.reformaTributaria.aliqIbsPct)}
                            </strong>
                          </div>
                          <div>
                            Redução:{' '}
                            <strong>
                              {fmtPct(item.aliquotasVigentes.reformaTributaria.reducaoIbsCbsPct)}
                            </strong>{' '}
                            · IS:{' '}
                            <strong>
                              {item.aliquotasVigentes.reformaTributaria.sujeitoIs
                                ? fmtPct(item.aliquotasVigentes.reformaTributaria.aliqIsPct)
                                : 'Não'}
                            </strong>
                          </div>
                        </div>
                      </div>

                      {(item.aliquotasVigentes.consultaSefaPr48_2026Aplicavel ||
                        Boolean(item.aliquotasVigentes.observacaoConsultaSefaPr48_2026)) && (
                        <div
                          role="note"
                          style={{
                            marginTop: 8,
                            padding: '8px 10px',
                            borderRadius: 6,
                            border: '1px solid var(--accent-blue)',
                            background: 'var(--accent-blue-subtle)',
                            color: 'var(--ink)',
                            fontSize: 12,
                          }}
                        >
                          <strong>📜 Consulta SEFA/PR nº 48/2026:</strong>{' '}
                          {item.aliquotasVigentes.observacaoConsultaSefaPr48_2026 ||
                            (item.aliquotasVigentes.consultaSefaPr48_2026Aplicavel
                              ? 'Consulta SEFA/PR nº 48/2026 ATIVA: IBS e CBS compõem a base de cálculo do ICMS/PR.'
                              : 'Vedada a inclusão de IBS e CBS na base de cálculo do ICMS durante o ano-calendário de 2026.')}
                        </div>
                      )}
                    </div>

                    {/* BLOCO 3: Playbook de Conformidade Fiscal */}
                    <div>
                      <h4 style={{ margin: '0 0 8px', fontSize: 13.5, color: 'var(--ink)' }}>
                        3. Como Chegar à Conformidade Fiscal (Playbook)
                      </h4>

                      {item.ocorrencias.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
                          {item.ocorrencias.map((oc) => {
                            const ocSev = BADGE_SEVERIDADE[oc.severidade];
                            return (
                              <div
                                key={`${oc.codigo}-${oc.titulo}`}
                                style={{
                                  padding: '8px 10px',
                                  borderRadius: 6,
                                  border: `1px solid ${ocSev.borda}`,
                                  background: ocSev.bg,
                                  fontSize: 12,
                                }}
                              >
                                <div style={{ fontWeight: 700, color: ocSev.cor }}>
                                  {ocSev.icone} [{oc.codigo}] {oc.titulo}
                                </div>
                                <div style={{ marginTop: 2 }}>{oc.detalhe}</div>
                                <div style={{ marginTop: 4, fontSize: 11.5, color: 'var(--ink-2)' }}>
                                  <strong>Base legal:</strong> {oc.baseLegal} ·{' '}
                                  <strong>Impacto:</strong> {oc.impactoEstimado}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {item.playbookConformidade.length > 0 ? (
                        <ol
                          style={{
                            margin: 0,
                            paddingLeft: 20,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                            fontSize: 12,
                          }}
                        >
                          {item.playbookConformidade.map((passo) => (
                            <li key={`${item.id}-passo-${passo.ordem}`}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                                <span
                                  className="badge blue mono"
                                  style={{ fontSize: 10.5, fontWeight: 700 }}
                                >
                                  {ROTULO_RESPONSAVEL[passo.responsavel]}
                                </span>
                                {passo.codigoAjusteEfd && (
                                  <span
                                    className="badge media mono"
                                    style={{ fontSize: 10.5, fontWeight: 700 }}
                                  >
                                    EFD {passo.codigoAjusteEfd}
                                  </span>
                                )}
                                <span>{passo.acao}</span>
                              </div>
                              {passo.observacao && (
                                <div style={{ fontSize: 11.5, color: 'var(--ink-2)', marginTop: 2 }}>
                                  {passo.observacao}
                                </div>
                              )}
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <div style={{ fontSize: 12, color: 'var(--ok)' }}>
                          ✅ Item em conformidade tributária. Nenhuma ação corretiva necessária.
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Paginação Client-Side */}
      {totalPaginas > 1 && (
        <nav
          aria-label="Paginação dos itens De-Para"
          style={{
            marginTop: 14,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <button
            type="button"
            className="btn-secundario"
            aria-label="Página anterior"
            disabled={paginaEfetiva <= 1}
            onClick={() => setPagina(Math.max(1, paginaEfetiva - 1))}
            style={{ minHeight: '44px', padding: '6px 14px' }}
          >
            ← Anterior
          </button>
          <span className="tabular-nums" style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>
            Página <strong>{paginaEfetiva}</strong> de <strong>{totalPaginas}</strong>
          </span>
          <button
            type="button"
            className="btn-secundario"
            aria-label="Próxima página"
            disabled={paginaEfetiva >= totalPaginas}
            onClick={() => setPagina(Math.min(totalPaginas, paginaEfetiva + 1))}
            style={{ minHeight: '44px', padding: '6px 14px' }}
          >
            Próxima →
          </button>
        </nav>
      )}
    </section>
  );
}
