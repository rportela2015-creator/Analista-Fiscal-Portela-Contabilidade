'use client';

import React, { useCallback, useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import { KpiStrip, ProgressiveSection, type KpiItemData } from '@/components/ui';
import type { ResumoProdutoEstoqueCbs } from '@/lib/fiscal/estoque-cbs-consolidacao';
import type { NivelOperacional } from '@/lib/hooks/useNivelOperacional';
import { DecimalHalfUp } from '@/lib/math/decimal-fiscal';
import type { RegimeEntradaPisCofins } from '@/lib/types/credito-estoque';
import EstoqueConciliacaoSpedPanel from './EstoqueConciliacaoSpedPanel';
import EstoqueSaneamentoDrawer, {
  type LinhaParcelaDrawerInput,
} from './EstoqueSaneamentoDrawer';
import { DESC_EST_OPCOES, fmtBrlEstoque, fmtNumEstoque, toDecEstoque } from './estoque-cbs-formatters';
import type { CreditEstoqueEstadoHook } from './useCreditoEstoqueEstado';

export interface EstoqueSaneamentoPanelProps {
  estado: CreditEstoqueEstadoHook;
  nivelOperacional?: NivelOperacional;
}

type StatusFiltro = 'TODOS' | 'ELEGIVEL' | 'ELEGIVEL_PARCIAL' | 'INELEGIVEL' | 'PENDENTE_ANALISE';
type ModoVisaoSaneamento = 'produto' | 'parcela';
type AcaoLoteTipo = 'CONFIRMAR_CHAVE_ALT' | 'ALTERAR_REGIME_DESC_EST';

const ALIQUOTA_POTENCIAL = new DecimalHalfUp('0.0925');

export default function EstoqueSaneamentoPanel({
  estado,
  nivelOperacional = 'operacional',
}: EstoqueSaneamentoPanelProps) {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO
  const uid = useId();
  const [modoVisao, setModoVisao] = useState<ModoVisaoSaneamento>('produto');
  const [filtroStatus, setFiltroStatus] = useState<StatusFiltro>('TODOS');
  const [busca, setBusca] = useState<string>('');
  const buscaAdiada = useDeferredValue(busca);
  const [pageSize, setPageSize] = useState<number>(25);
  const [paginaAtual, setPaginaAtual] = useState<number>(1);

  const [parcelasSelecionadas, setParcelasSelecionadas] = useState<string[]>([]);
  const [acaoLoteTipo, setAcaoLoteTipo] = useState<AcaoLoteTipo>('CONFIRMAR_CHAVE_ALT');
  const [regimeLote, setRegimeLote] = useState<RegimeEntradaPisCofins>('CUMULATIVO');
  const [descEstLote, setDescEstLote] = useState<string>('');
  const [justificativaLote, setJustificativaLote] = useState<string>('');
  const [responsavelLote, setResponsavelLote] = useState<string>('Contador Responsável');
  const [erroLoteLocal, setErroLoteLocal] = useState<string | null>(null);

  const [drawerAlvo, setDrawerAlvo] = useState<{
    tipo: 'produto' | 'parcela';
    id: string;
  } | null>(null);

  useEffect(() => {
    setParcelasSelecionadas([]);
    setErroLoteLocal(null);
  }, [estado.loteAtivoId]);

  const statusLote = estado.loteCompleto?.lote.status_lote ?? 'RASCUNHO';
  const ehRascunho = Boolean(estado.loteCompleto && statusLote === 'RASCUNHO');
  const loteBloqueado = statusLote === 'APROVADO' || statusLote === 'TRANSMITIDO';
  const busy = Boolean(estado.acaoEmAndamento);

  const { linhas, resumoStatus, potencialRecuperavelTotal } = useMemo(() => {
    const completo = estado.loteCompleto;
    if (!completo) {
      return {
        linhas: [] as LinhaParcelaDrawerInput[],
        resumoStatus: {
          ELEGIVEL: { qtd: 0, valor: new DecimalHalfUp(0) },
          ELEGIVEL_PARCIAL: { qtd: 0, valor: new DecimalHalfUp(0) },
          INELEGIVEL: { qtd: 0, valor: new DecimalHalfUp(0) },
          PENDENTE_ANALISE: { qtd: 0, valor: new DecimalHalfUp(0) },
        },
        potencialRecuperavelTotal: '0.00',
      };
    }

    const itensMap = new Map<string, Record<string, unknown>>();
    for (const it of completo.itens) {
      itensMap.set(String(it.id ?? ''), it);
    }

    const memMap = new Map<string, Record<string, unknown>>();
    for (const m of completo.memorias) {
      memMap.set(String(m.parcela_id ?? ''), m);
    }

    const contadores = {
      ELEGIVEL: { qtd: 0, valor: new DecimalHalfUp(0) },
      ELEGIVEL_PARCIAL: { qtd: 0, valor: new DecimalHalfUp(0) },
      INELEGIVEL: { qtd: 0, valor: new DecimalHalfUp(0) },
      PENDENTE_ANALISE: { qtd: 0, valor: new DecimalHalfUp(0) },
    };

    let potencialSoma = new DecimalHalfUp(0);
    const out: LinhaParcelaDrawerInput[] = [];

    for (const p of completo.parcelas) {
      const pId = String(p.id ?? '');
      const itemId = String(p.inventario_item_id ?? '');
      const it = itensMap.get(itemId) ?? {};
      const mem = memMap.get(pId);

      const statusRaw = String(mem?.status_elegibilidade ?? p.status_elegibilidade ?? 'PENDENTE_ANALISE');
      const status: Exclude<StatusFiltro, 'TODOS'> =
        statusRaw === 'ELEGIVEL' ||
        statusRaw === 'ELEGIVEL_PARCIAL' ||
        statusRaw === 'INELEGIVEL'
          ? statusRaw
          : 'PENDENTE_ANALISE';

      const vTotStr = String(mem?.v_tot ?? p.custo_irpj_parcela ?? '0');
      const vTotDec = toDecEstoque(vTotStr);
      const pctEl = toDecEstoque(p.pct_elegivel_abertura ?? '1', '1');
      const potencialDec =
        status === 'PENDENTE_ANALISE'
          ? vTotDec.times(pctEl).times(ALIQUOTA_POTENCIAL)
          : new DecimalHalfUp(0);

      contadores[status].qtd += 1;
      contadores[status].valor = contadores[status].valor.plus(vTotDec);
      potencialSoma = potencialSoma.plus(potencialDec);

      const modalRaw = String(p.modalidade_aliquota ?? 'AD_VALOREM').toUpperCase();
      const unidade = String(mem?.unidade ?? it.unidade_medida ?? (modalRaw === 'AD_REM' ? 'UN' : 'BRL'));

      out.push({
        parcelaId: pId,
        inventarioItemId: itemId,
        sku: String(it.id_item_sku ?? mem?.sku ?? '-'),
        descricao: String(it.descricao_item ?? 'Item sem descrição'),
        ncm: String(it.ncm ?? '-'),
        tipoItemSped: String(it.tipo_item_sped ?? '00'),
        origemAquisicao: String(p.origem_aquisicao ?? 'NACIONAL'),
        modalidade: modalRaw,
        unidade,
        chaveDoc: String(p.chave_doc ?? ''),
        status,
        motivo: String(mem?.motivo_detalhado ?? p.motivo_classificacao ?? 'AGUARDANDO_APURACAO'),
        regraId: String(mem?.regra_id ?? p.regra_id_aplicada ?? ''),
        vTot: vTotDec.toFixed(2),
        estImp: String(mem?.est_imp ?? (status === 'INELEGIVEL' ? vTotDec.toFixed(2) : '0.00')),
        vElegivel: String(mem?.v_elegivel ?? '0.00'),
        cbsLegal: String(mem?.cbs_total_legal ?? '0.00'),
        potencialRecuperavel: potencialDec.toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP).toFixed(2),
        alertaSemTransito: Boolean(mem?.alerta_processo_sem_transito ?? p.alerta_processo_sem_transito),
      });
    }

    return {
      linhas: out,
      resumoStatus: ehRascunho
        ? {
            ELEGIVEL: { qtd: 0, valor: new DecimalHalfUp(0) },
            ELEGIVEL_PARCIAL: { qtd: 0, valor: new DecimalHalfUp(0) },
            INELEGIVEL: { qtd: 0, valor: new DecimalHalfUp(0) },
            PENDENTE_ANALISE: { qtd: 0, valor: new DecimalHalfUp(0) },
          }
        : contadores,
      potencialRecuperavelTotal: ehRascunho
        ? '0.00'
        : potencialSoma
            .toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP)
            .toFixed(2),
    };
  }, [estado.loteCompleto, ehRascunho]);

  const produtosFiltrados = useMemo(() => {
    if (ehRascunho && filtroStatus !== 'TODOS') return [];
    const termo = buscaAdiada.trim().toLowerCase();
    return estado.resumoPorProduto.filter((prod) => {
      if (filtroStatus !== 'TODOS' && prod.status_consolidado !== filtroStatus) return false;
      if (!termo) return true;
      return (
        prod.sku.toLowerCase().includes(termo) ||
        prod.ncm.toLowerCase().includes(termo) ||
        prod.descricao_item.toLowerCase().includes(termo) ||
        prod.motivos.some((m) => m.toLowerCase().includes(termo))
      );
    });
  }, [buscaAdiada, ehRascunho, estado.resumoPorProduto, filtroStatus]);

  const linhasFiltradas = useMemo(() => {
    if (ehRascunho && filtroStatus !== 'TODOS') return [];
    const termo = buscaAdiada.trim().toLowerCase();
    return linhas.filter((l) => {
      if (filtroStatus !== 'TODOS' && l.status !== filtroStatus) return false;
      if (!termo) return true;
      return (
        l.sku.toLowerCase().includes(termo) ||
        l.ncm.toLowerCase().includes(termo) ||
        l.descricao.toLowerCase().includes(termo) ||
        l.motivo.toLowerCase().includes(termo)
      );
    });
  }, [buscaAdiada, ehRascunho, filtroStatus, linhas]);

  const totalItensListaAtiva =
    modoVisao === 'produto' ? produtosFiltrados.length : linhasFiltradas.length;
  const totalPaginas = Math.max(1, Math.ceil(totalItensListaAtiva / pageSize));
  const paginaSegura = Math.min(paginaAtual, totalPaginas);

  const produtosPaginados = useMemo(() => {
    const inicio = (paginaSegura - 1) * pageSize;
    return produtosFiltrados.slice(inicio, inicio + pageSize);
  }, [pageSize, paginaSegura, produtosFiltrados]);

  const linhasPaginadas = useMemo(() => {
    const inicio = (paginaSegura - 1) * pageSize;
    return linhasFiltradas.slice(inicio, inicio + pageSize);
  }, [linhasFiltradas, pageSize, paginaSegura]);

  const produtoDrawerAtual: ResumoProdutoEstoqueCbs | null = useMemo(() => {
    if (!drawerAlvo || drawerAlvo.tipo !== 'produto') return null;
    return (
      estado.resumoPorProduto.find((p) => p.inventario_item_id === drawerAlvo.id) ?? null
    );
  }, [drawerAlvo, estado.resumoPorProduto]);

  const parcelaDrawerAtual: LinhaParcelaDrawerInput | null = useMemo(() => {
    if (!drawerAlvo || drawerAlvo.tipo !== 'parcela') return null;
    return linhas.find((l) => l.parcelaId === drawerAlvo.id) ?? null;
  }, [drawerAlvo, linhas]);

  const selecaoSet = useMemo(() => new Set(parcelasSelecionadas), [parcelasSelecionadas]);

  const alternarIdsSelecao = useCallback(
    (ids: string[], marcar: boolean) => {
      if (ehRascunho) return;
      setParcelasSelecionadas((prev) => {
        const s = new Set(prev);
        for (const id of ids) {
          if (marcar) s.add(id);
          else s.delete(id);
        }
        return Array.from(s);
      });
    },
    [ehRascunho]
  );

  const alternarSelecionarPagina = useCallback(
    (marcar: boolean) => {
      if (ehRascunho) return;
      const idsPagina =
        modoVisao === 'produto'
          ? produtosPaginados.flatMap((p) => p.parcelaIds)
          : linhasPaginadas.map((l) => l.parcelaId);
      alternarIdsSelecao(idsPagina, marcar);
    },
    [alternarIdsSelecao, ehRascunho, linhasPaginadas, modoVisao, produtosPaginados]
  );

  const todosDaPaginaSelecionados = useMemo(() => {
    const idsPagina =
      modoVisao === 'produto'
        ? produtosPaginados.flatMap((p) => p.parcelaIds)
        : linhasPaginadas.map((l) => l.parcelaId);
    return idsPagina.length > 0 && idsPagina.every((id) => selecaoSet.has(id));
  }, [linhasPaginadas, modoVisao, produtosPaginados, selecaoSet]);

  const handleAplicarSaneamentoEmLote = useCallback(async () => {
    if (ehRascunho || parcelasSelecionadas.length === 0) return;
    if (justificativaLote.trim().length < 10) {
      setErroLoteLocal('Justificativa obrigatória com mínimo de 10 caracteres.');
      return;
    }
    if (responsavelLote.trim().length < 2) {
      setErroLoteLocal('Informe o responsável pela alteração em lote.');
      return;
    }
    setErroLoteLocal(null);

    const alteracoes =
      acaoLoteTipo === 'CONFIRMAR_CHAVE_ALT'
        ? { confirmar_chave_alternativa: true, doc_fiscal_idoneo: true }
        : {
            regime_entrada_pis_cofins: regimeLote,
            ...(descEstLote ? { desc_est_codigo: descEstLote } : {}),
          };

    const res = await estado.sanearParcelasEmLote({
      parcelaIds: parcelasSelecionadas,
      alteracoes,
      justificativa: justificativaLote.trim(),
      responsavel: responsavelLote.trim(),
      reapurarAposSalvar: true,
    });
    if (res) {
      setParcelasSelecionadas([]);
      setJustificativaLote('');
    }
  }, [
    acaoLoteTipo,
    descEstLote,
    ehRascunho,
    estado,
    justificativaLote,
    parcelasSelecionadas,
    regimeLote,
    responsavelLote,
  ]);

  const kpiItems: KpiItemData[] = useMemo(
    () => [
      {
        id: 'kpi-elegivel',
        label: 'Elegível',
        value: resumoStatus.ELEGIVEL.qtd,
        formattedValue: `${resumoStatus.ELEGIVEL.qtd} · ${fmtBrlEstoque(resumoStatus.ELEGIVEL.valor)}`,
        trafficLight: 'success',
        statusLabel: 'Apto ao F150',
        onClick: () => {
          setFiltroStatus((prev) => (prev === 'ELEGIVEL' ? 'TODOS' : 'ELEGIVEL'));
          setPaginaAtual(1);
        },
      },
      {
        id: 'kpi-parcial',
        label: 'Elegível Parcial',
        value: resumoStatus.ELEGIVEL_PARCIAL.qtd,
        formattedValue: `${resumoStatus.ELEGIVEL_PARCIAL.qtd} · ${fmtBrlEstoque(resumoStatus.ELEGIVEL_PARCIAL.valor)}`,
        trafficLight: 'info',
        statusLabel: 'Rateio / BOM aplicado',
        onClick: () => {
          setFiltroStatus((prev) => (prev === 'ELEGIVEL_PARCIAL' ? 'TODOS' : 'ELEGIVEL_PARCIAL'));
          setPaginaAtual(1);
        },
      },
      {
        id: 'kpi-inelegivel',
        label: 'Inelegível (Glosa)',
        value: resumoStatus.INELEGIVEL.qtd,
        formattedValue: `${resumoStatus.INELEGIVEL.qtd} · ${fmtBrlEstoque(resumoStatus.INELEGIVEL.valor)}`,
        trafficLight: 'danger',
        statusLabel: 'Vedação legal',
        onClick: () => {
          setFiltroStatus((prev) => (prev === 'INELEGIVEL' ? 'TODOS' : 'INELEGIVEL'));
          setPaginaAtual(1);
        },
      },
      {
        id: 'kpi-pendente',
        label: 'Pendente de Análise (Quarentena)',
        value: resumoStatus.PENDENTE_ANALISE.qtd,
        formattedValue: `${resumoStatus.PENDENTE_ANALISE.qtd} · ${fmtBrlEstoque(resumoStatus.PENDENTE_ANALISE.valor)}`,
        trafficLight: 'warning',
        statusLabel: ehRascunho ? 'Aguardando 1ª apuração' : 'Aguarda lastro/BOM',
        onClick: () => {
          setFiltroStatus((prev) => (prev === 'PENDENTE_ANALISE' ? 'TODOS' : 'PENDENTE_ANALISE'));
          setPaginaAtual(1);
        },
      },
    ],
    [ehRascunho, resumoStatus]
  );

  return (
    <div
      data-testid="painel-estoque-saneamento"
      style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
    >
      {ehRascunho && (
        <div
          role="status"
          aria-live="polite"
          data-testid="banner-lote-rascunho-saneamento"
          className="card"
          style={{
            borderLeft: '4px solid var(--accent-blue)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ flex: '1 1 300px' }}>
            <strong style={{ color: 'var(--ink)', fontSize: '13.5px', display: 'block' }}>
              Lote ingerido em rascunho — classificação fiscal ainda não executada.
            </strong>
            <span className="small muted">
              Execute a 1ª apuração determinística antes de usar o saneamento em lote ou interpretar exclusões e pendências.
            </span>
          </div>
          <button
            type="button"
            data-testid="btn-classificar-apurar-agora"
            className="st-btn-primary st-touch-target"
            disabled={busy || !estado.loteAtivoId}
            onClick={() => {
              void estado.executarApuracao();
            }}
            style={{ minHeight: '44px', padding: '8px 16px', fontSize: '12.5px' }}
          >
            {estado.acaoEmAndamento === 'APURAR'
              ? 'Classificando e Apurando...'
              : 'Classificar e Apurar Agora'}
          </button>
        </div>
      )}

      <KpiStrip items={kpiItems} density="standard" />

      {/* Card de destaque para Crédito Potencial Recuperável */}
      <div
        className="card"
        data-testid="card-credito-potencial-recuperavel"
        style={{
          borderLeft: '4px solid var(--warn)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: '13.5px', color: 'var(--ink)' }}>
            Crédito Potencial Recuperável (Fila PENDENTE_ANALISE)
          </h3>
          <p className="small muted" style={{ margin: '2px 0 0' }}>
            Valor estimado em R$ (9,25%) caso os documentos NF-e/DI ou composições BOM (03/04) pendentes sejam regularizados antes da transmissão F150.
          </p>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '18px', fontWeight: 700, color: 'var(--ink)' }} className="tabular-nums">
            {fmtBrlEstoque(potencialRecuperavelTotal)}
          </div>
          <span className="small muted">
            {ehRascunho
              ? 'Aguardando 1ª apuração do lote'
              : `${resumoStatus.PENDENTE_ANALISE.qtd} parcela(s) em quarentena`}
          </span>
        </div>
      </div>

      {/* Filtros, Alternador de Visão e Saneamento em Lote */}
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
              data-testid="btn-visao-por-produto"
              aria-pressed={modoVisao === 'produto'}
              onClick={() => {
                setModoVisao('produto');
                setPaginaAtual(1);
              }}
              className={`${modoVisao === 'produto' ? 'st-btn-primary' : 'st-btn-secondary'} st-touch-target`}
              style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12px' }}
            >
              Por Produto (SKU) ({estado.resumoPorProduto.length})
            </button>
            <button
              type="button"
              data-testid="btn-visao-por-parcela"
              aria-pressed={modoVisao === 'parcela'}
              onClick={() => {
                setModoVisao('parcela');
                setPaginaAtual(1);
              }}
              className={`${modoVisao === 'parcela' ? 'st-btn-primary' : 'st-btn-secondary'} st-touch-target`}
              style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12px' }}
            >
              Por Parcela (NF-e/DI) ({linhas.length})
            </button>
          </div>
          {estado.trilhaOverrides.length > 0 && (
            <span className="badge blue">
              {estado.trilhaOverrides.length} alteração(ões) na trilha de saneamento
            </span>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: '12px',
            flexWrap: 'wrap',
            marginBottom: '12px',
          }}
        >
          <div style={{ flex: '1 1 240px' }}>
            <label htmlFor={`${uid}-busca-saneamento`} className="f">
              Buscar por SKU, NCM, descrição ou motivo
            </label>
            <input
              id={`${uid}-busca-saneamento`}
              data-testid="input-busca-saneamento"
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={busca}
              onChange={(e) => {
                setBusca(e.target.value);
                setPaginaAtual(1);
              }}
              placeholder="Ex.: MAT-001, 68118200, PENDENTE_CHAVE..."
            />
          </div>

          <div>
            <label htmlFor={`${uid}-filtro-status`} className="f">Status de Elegibilidade</label>
            <select
              id={`${uid}-filtro-status`}
              data-testid="select-filtro-status-saneamento"
              className="st-touch-target"
              style={{ minHeight: '44px', minWidth: '210px' }}
              value={filtroStatus}
              onChange={(e) => {
                setFiltroStatus(e.target.value as StatusFiltro);
                setPaginaAtual(1);
              }}
            >
              <option value="TODOS">Todos os status ({linhas.length})</option>
              <option value="ELEGIVEL">ELEGIVEL ({resumoStatus.ELEGIVEL.qtd})</option>
              <option value="ELEGIVEL_PARCIAL">ELEGIVEL_PARCIAL ({resumoStatus.ELEGIVEL_PARCIAL.qtd})</option>
              <option value="INELEGIVEL">INELEGIVEL ({resumoStatus.INELEGIVEL.qtd})</option>
              <option value="PENDENTE_ANALISE">PENDENTE_ANALISE ({resumoStatus.PENDENTE_ANALISE.qtd})</option>
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-page-size`} className="f">Itens por página</label>
            <select
              id={`${uid}-page-size`}
              data-testid="select-page-size-saneamento"
              className="st-touch-target"
              style={{ minHeight: '44px', minWidth: '120px' }}
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPaginaAtual(1);
              }}
            >
              <option value={25}>25 por página</option>
              <option value={50}>50 por página</option>
            </select>
          </div>
        </div>

        {/* Barra Contextual de Saneamento em Lote */}
        {!ehRascunho && parcelasSelecionadas.length > 0 && (
          <div
            data-testid="barra-saneamento-lote"
            className="card"
            style={{
              marginBottom: '12px',
              borderLeft: '4px solid var(--accent-emerald)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <strong>
                Saneamento em Lote ({parcelasSelecionadas.length} parcela(s) selecionada(s))
              </strong>
              <button
                type="button"
                className="st-btn-secondary st-touch-target"
                disabled={busy}
                onClick={() => setParcelasSelecionadas([])}
                style={{ minHeight: '44px', padding: '6px 12px', fontSize: '11.5px' }}
              >
                Limpar Seleção
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '8px', alignItems: 'end' }}>
              <div>
                <label htmlFor={`${uid}-lote-acao`} className="f">Ação de Saneamento em Lote</label>
                <select
                  id={`${uid}-lote-acao`}
                  data-testid="select-acao-saneamento-lote"
                  style={{ minHeight: '44px', width: '100%' }}
                  value={acaoLoteTipo}
                  onChange={(e) => setAcaoLoteTipo(e.target.value as AcaoLoteTipo)}
                  disabled={loteBloqueado || busy}
                >
                  <option value="CONFIRMAR_CHAVE_ALT">Confirmar chaves de simulação/alternativas (DV)</option>
                  <option value="ALTERAR_REGIME_DESC_EST">Ajustar Regime de Entrada / DESC_EST</option>
                </select>
              </div>

              {acaoLoteTipo === 'ALTERAR_REGIME_DESC_EST' && (
                <>
                  <div>
                    <label htmlFor={`${uid}-lote-reg`} className="f">Novo Regime Entrada</label>
                    <select
                      id={`${uid}-lote-reg`}
                      style={{ minHeight: '44px', width: '100%' }}
                      value={regimeLote}
                      onChange={(e) => setRegimeLote(e.target.value as RegimeEntradaPisCofins)}
                      disabled={loteBloqueado || busy}
                    >
                      <option value="CUMULATIVO">CUMULATIVO</option>
                      <option value="SIMPLES_NACIONAL_2026">SIMPLES_NACIONAL_2026 (ADI RFB 10/2026)</option>
                      <option value="NAO_CUMULATIVO">NAO_CUMULATIVO</option>
                      <option value="TRIBUTADO_INTEGRAL_NC">TRIBUTADO_INTEGRAL_NC (Glosa NC)</option>
                      <option value="MISTO_RATEIO">MISTO_RATEIO</option>
                      <option value="ST_MONOFASICO">ST_MONOFASICO</option>
                      <option value="ALIQUOTA_ZERO">ALIQUOTA_ZERO</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor={`${uid}-lote-desc`} className="f">DESC_EST (opcional)</label>
                    <select
                      id={`${uid}-lote-desc`}
                      style={{ minHeight: '44px', width: '100%' }}
                      value={descEstLote}
                      onChange={(e) => setDescEstLote(e.target.value)}
                      disabled={loteBloqueado || busy}
                    >
                      <option value="">Manter padrão</option>
                      {DESC_EST_OPCOES.map((opt) => (
                        <option key={opt.codigo} value={opt.codigo}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              <div>
                <label htmlFor={`${uid}-lote-just`} className="f">Justificativa Obrigatória (mín. 10 chars)</label>
                <input
                  id={`${uid}-lote-just`}
                  data-testid="input-justificativa-lote"
                  style={{ minHeight: '44px', width: '100%' }}
                  value={justificativaLote}
                  onChange={(e) => setJustificativaLote(e.target.value)}
                  placeholder="Ex.: Confirmação de chaves de simulação..."
                  disabled={loteBloqueado || busy}
                />
              </div>

              <div>
                <label htmlFor={`${uid}-lote-resp`} className="f">Responsável</label>
                <input
                  id={`${uid}-lote-resp`}
                  data-testid="input-responsavel-lote"
                  style={{ minHeight: '44px', width: '100%' }}
                  value={responsavelLote}
                  onChange={(e) => setResponsavelLote(e.target.value)}
                  disabled={loteBloqueado || busy}
                />
              </div>

              <div>
                <button
                  type="button"
                  data-testid="btn-aplicar-saneamento-lote"
                  className="st-btn-primary st-touch-target"
                  disabled={loteBloqueado || busy}
                  onClick={() => void handleAplicarSaneamentoEmLote()}
                  style={{ minHeight: '44px', width: '100%', fontSize: '12px' }}
                >
                  {estado.acaoEmAndamento === 'SANEAMENTO_LOTE'
                    ? 'Aplicando em Lote...'
                    : 'Aplicar em Lote e Reapurar'}
                </button>
              </div>
            </div>

            {erroLoteLocal && (
              <div role="alert" aria-live="assertive" style={{ color: 'var(--bad)', fontSize: '12px' }}>
                {erroLoteLocal}
              </div>
            )}
          </div>
        )}

        <div role="status" aria-live="polite" className="small muted" style={{ marginBottom: '8px' }}>
          {modoVisao === 'produto'
            ? `Visão por Produto (SKU): Exibindo ${produtosPaginados.length} de ${produtosFiltrados.length} produto(s) · Exibindo ${linhasPaginadas.length} de ${linhasFiltradas.length} parcelas filtradas (Página ${paginaSegura} de ${totalPaginas}).`
            : `Visão por Parcela (NF-e/DI): Exibindo ${linhasPaginadas.length} de ${linhasFiltradas.length} parcelas filtradas (Página ${paginaSegura} de ${totalPaginas}).`}
        </div>

        {totalItensListaAtiva === 0 ? (
          <p className="small muted" style={{ margin: '12px 0' }}>
            Nenhum item encontrado para os filtros selecionados. Carregue ou ingira uma planilha na Etapa 1.
          </p>
        ) : modoVisao === 'produto' ? (
          <div style={{ overflowX: 'auto' }}>
            <table
              aria-label="Tabela consolidada por produto SKU para saneamento"
              data-testid="tabela-saneamento-por-produto"
              style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}
            >
              <thead>
                <tr>
                  <th scope="col" style={{ textAlign: 'center', padding: '6px 8px' }}>
                    <label
                      htmlFor={`${uid}-sel-pagina-prod`}
                      style={{ minWidth: '44px', minHeight: '44px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: ehRascunho || loteBloqueado || busy ? 'not-allowed' : 'pointer' }}
                    >
                      <input
                        id={`${uid}-sel-pagina-prod`}
                        type="checkbox"
                        aria-label="Selecionar todos os produtos da página"
                        checked={todosDaPaginaSelecionados}
                        disabled={ehRascunho || loteBloqueado || busy}
                        onChange={(e) => alternarSelecionarPagina(e.target.checked)}
                        style={{ width: '18px', height: '18px' }}
                      />
                    </label>
                  </th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>SKU</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Descrição</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>NCM / Tipo</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Qtd</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Custo IRPJ</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Exclusão</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Base Elegível</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>CBS Total</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>1/12 Mês</th>
                  <th scope="col" style={{ textAlign: 'center', padding: '6px 8px' }}>Camadas</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Status</th>
                  <th scope="col" style={{ textAlign: 'center', padding: '6px 8px' }}>Ação</th>
                </tr>
              </thead>
              <tbody>
                {produtosPaginados.map((prod) => {
                  const ehAdRem = prod.modalidade_aliquota === 'AD_REM';
                  const selecionado =
                    prod.parcelaIds.length > 0 && prod.parcelaIds.every((id) => selecaoSet.has(id));
                  const chkId = `${uid}-chk-prod-${prod.inventario_item_id}`;
                  return (
                    <tr key={prod.inventario_item_id} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                        <label
                          htmlFor={chkId}
                          style={{ minWidth: '44px', minHeight: '44px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: ehRascunho || loteBloqueado || busy ? 'not-allowed' : 'pointer' }}
                        >
                          <input
                            id={chkId}
                            type="checkbox"
                            aria-label={`Selecionar SKU ${prod.sku}`}
                            checked={selecionado}
                            disabled={ehRascunho || loteBloqueado || busy}
                            onChange={(e) => alternarIdsSelecao(prod.parcelaIds, e.target.checked)}
                            style={{ width: '18px', height: '18px' }}
                          />
                        </label>
                      </td>
                      <td className="mono" style={{ padding: '6px 8px' }}>
                        <div>{prod.sku}</div>
                        {prod.possui_override && (
                          <span className="badge blue" style={{ marginTop: '2px' }}>Sanado</span>
                        )}
                        {prod.possui_chave_dv_invalido && (
                          <span className="badge amber" style={{ marginTop: '2px' }}>DV Inválido</span>
                        )}
                      </td>
                      <td style={{ padding: '6px 8px' }}>{prod.descricao_item}</td>
                      <td className="mono" style={{ padding: '6px 8px' }}>
                        {prod.ncm} · {prod.tipo_item_sped}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {fmtNumEstoque(prod.quantidade, 2)} {prod.unidade_medida}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {fmtBrlEstoque(prod.custo_total_irpj)}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {ehRascunho
                          ? '—'
                          : ehAdRem
                            ? `${fmtNumEstoque(prod.est_imp, 4)} ${prod.unidade_calculo}`
                            : fmtBrlEstoque(prod.est_imp)}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {ehRascunho
                          ? '—'
                          : ehAdRem
                            ? `${fmtNumEstoque(prod.v_elegivel, 4)} ${prod.unidade_calculo}`
                            : fmtBrlEstoque(prod.v_elegivel)}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {ehRascunho ? '—' : fmtBrlEstoque(prod.cbs_total_legal)}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {ehRascunho ? '—' : fmtBrlEstoque(prod.cbs_mensal_1_12)}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'center' }} className="tabular-nums">
                        {prod.qtd_parcelas}
                      </td>
                      <td style={{ padding: '6px 8px' }}>
                        {ehRascunho ? (
                          <span className="badge grey" data-testid="badge-aguardando-apuracao">
                            AGUARDANDO APURAÇÃO
                          </span>
                        ) : (
                          <span
                            className={`badge ${
                              prod.status_consolidado === 'ELEGIVEL'
                                ? 'ok'
                                : prod.status_consolidado === 'INELEGIVEL'
                                  ? 'red'
                                  : prod.status_consolidado === 'PENDENTE_ANALISE'
                                    ? 'amber'
                                    : 'blue'
                            }`}
                          >
                            {prod.status_consolidado}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                        <button
                          type="button"
                          data-testid={`btn-detalhe-parcela-${prod.sku}`}
                          aria-label={`Abrir detalhes e saneamento do SKU ${prod.sku}`}
                          onClick={() =>
                            setDrawerAlvo({ tipo: 'produto', id: prod.inventario_item_id })
                          }
                          className="st-btn-secondary st-touch-target"
                          style={{ minHeight: '44px', padding: '6px 10px', fontSize: '11.5px' }}
                        >
                          Detalhes
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table
              aria-label="Tabela de saneamento e quarentena de parcelas de estoque"
              data-testid="tabela-saneamento-estoque"
              style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}
            >
              <thead>
                <tr>
                  <th scope="col" style={{ textAlign: 'center', padding: '6px 8px' }}>
                    <label
                      htmlFor={`${uid}-sel-pagina-parc`}
                      style={{ minWidth: '44px', minHeight: '44px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: ehRascunho || loteBloqueado || busy ? 'not-allowed' : 'pointer' }}
                    >
                      <input
                        id={`${uid}-sel-pagina-parc`}
                        type="checkbox"
                        aria-label="Selecionar todas as parcelas da página"
                        checked={todosDaPaginaSelecionados}
                        disabled={ehRascunho || loteBloqueado || busy}
                        onChange={(e) => alternarSelecionarPagina(e.target.checked)}
                        style={{ width: '18px', height: '18px' }}
                      />
                    </label>
                  </th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>SKU</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Descrição</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>NCM / Tipo</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Status</th>
                  <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Motivo / Regra</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Custo IRPJ</th>
                  <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>CBS Legal</th>
                  <th scope="col" style={{ textAlign: 'center', padding: '6px 8px' }}>Ação</th>
                </tr>
              </thead>
              <tbody>
                {linhasPaginadas.map((item) => {
                  const chkId = `${uid}-chk-parc-${item.parcelaId}`;
                  return (
                    <tr key={item.parcelaId} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                        <label
                          htmlFor={chkId}
                          style={{ minWidth: '44px', minHeight: '44px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: ehRascunho || loteBloqueado || busy ? 'not-allowed' : 'pointer' }}
                        >
                          <input
                            id={chkId}
                            type="checkbox"
                            aria-label={`Selecionar parcela de ${item.sku}`}
                            checked={selecaoSet.has(item.parcelaId)}
                            disabled={ehRascunho || loteBloqueado || busy}
                            onChange={(e) => alternarIdsSelecao([item.parcelaId], e.target.checked)}
                            style={{ width: '18px', height: '18px' }}
                          />
                        </label>
                      </td>
                      <td className="mono" style={{ padding: '6px 8px' }}>{item.sku}</td>
                      <td style={{ padding: '6px 8px' }}>{item.descricao}</td>
                      <td className="mono" style={{ padding: '6px 8px' }}>
                        {item.ncm} · {item.tipoItemSped}
                      </td>
                      <td style={{ padding: '6px 8px' }}>
                        {ehRascunho ? (
                          <span className="badge grey" data-testid="badge-aguardando-apuracao">
                            AGUARDANDO APURAÇÃO
                          </span>
                        ) : (
                          <span
                            className={`badge ${
                              item.status === 'ELEGIVEL'
                                ? 'ok'
                                : item.status === 'INELEGIVEL'
                                  ? 'red'
                                  : item.status === 'PENDENTE_ANALISE'
                                    ? 'amber'
                                    : 'blue'
                            }`}
                          >
                            {item.status}
                          </span>
                        )}
                      </td>
                      <td className="mono" style={{ padding: '6px 8px' }}>
                        {item.motivo}
                        {item.regraId ? ` (${item.regraId})` : ''}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {fmtBrlEstoque(item.vTot)}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }} className="tabular-nums">
                        {ehRascunho ? '—' : fmtBrlEstoque(item.cbsLegal)}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                        <button
                          type="button"
                          data-testid={`btn-detalhe-parcela-${item.sku}`}
                          aria-label={`Abrir detalhes e saneamento da parcela de ${item.sku}`}
                          onClick={() => setDrawerAlvo({ tipo: 'parcela', id: item.parcelaId })}
                          className="st-btn-secondary st-touch-target"
                          style={{ minHeight: '44px', padding: '6px 10px', fontSize: '11.5px' }}
                        >
                          Detalhes
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPaginas > 1 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', gap: '8px' }}>
            <button
              type="button"
              data-testid="btn-pagina-anterior-saneamento"
              className="st-btn-secondary st-touch-target"
              disabled={paginaSegura <= 1}
              onClick={() => setPaginaAtual((p) => Math.max(1, p - 1))}
              style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
            >
              ← Anterior
            </button>
            <span className="small muted">
              Página {paginaSegura} / {totalPaginas}
            </span>
            <button
              type="button"
              data-testid="btn-pagina-proxima-saneamento"
              className="st-btn-secondary st-touch-target"
              disabled={paginaSegura >= totalPaginas}
              onClick={() => setPaginaAtual((p) => Math.min(totalPaginas, p + 1))}
              style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
            >
              Próxima →
            </button>
          </div>
        )}
      </div>

      <ProgressiveSection
        id="secao-conciliacao-sped-e7b"
        title="Conciliação SPED/ECD & Radar Preventivo PUC (Bloco H / K / ECD / 1950–1959)"
        subtitle="Cruzamento determinístico Bloco H × ERP, ECD I155 × COD_CTA, Anti-Duplo Crédito 2024–2026 e Prévia 1950/1959"
        minLevel="gerencial"
        currentLevel={nivelOperacional}
        collapsible
        defaultExpanded={Boolean(estado.ultimaConciliacaoSped)}
        onDemandTriggerLabel="Abrir Conciliação SPED/ECD & Radar PUC"
      >
        <EstoqueConciliacaoSpedPanel estado={estado} />
      </ProgressiveSection>

      <EstoqueSaneamentoDrawer
        estado={estado}
        produtoDrawer={produtoDrawerAtual}
        parcelaDrawerDireta={parcelaDrawerAtual}
        isOpen={Boolean(drawerAlvo)}
        onClose={() => setDrawerAlvo(null)}
      />
    </div>
  );
}
