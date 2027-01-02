'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { LegalCitationBlock, StickyActionBar } from '@/components/ui';
import { getResumoConformidadeNormativa } from '@/lib/fiscal/estoque-cbs-normas';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import EstoqueApuracaoPanel from './estoque-cbs/EstoqueApuracaoPanel';
import EstoqueConfiguracaoPanel from './estoque-cbs/EstoqueConfiguracaoPanel';
import EstoqueEscrituracaoDossiePanel from './estoque-cbs/EstoqueEscrituracaoDossiePanel';
import EstoqueGestao12xPanel from './estoque-cbs/EstoqueGestao12xPanel';
import EstoqueSaneamentoPanel from './estoque-cbs/EstoqueSaneamentoPanel';
import {
  CITACOES_ESTOQUE_CBS,
  ETAPAS_ESTOQUE_CBS,
  type EtapaEstoqueCbsId,
} from './estoque-cbs/estoque-cbs-formatters';
import { useCreditoEstoqueEstado } from './estoque-cbs/useCreditoEstoqueEstado';

function navegarParaAba(tab: string, subAba?: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('navegar-aba', {
      detail: subAba ? { tab, subAba } : { tab },
    })
  );
}

export default function CreditoEstoqueCbs() {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO (scripts/hookcheck.mjs)
  const estado = useCreditoEstoqueEstado();
  const { nivel } = useNivelOperacional();
  const [etapaAtiva, setEtapaAtiva] = useState<EtapaEstoqueCbsId>('configuracao');
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const resumoNormativo = useMemo(() => getResumoConformidadeNormativa(), []);

  const handleTabKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const idx = ETAPAS_ESTOQUE_CBS.findIndex((et) => et.id === etapaAtiva);
      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % ETAPAS_ESTOQUE_CBS.length;
      else if (e.key === 'ArrowLeft')
        nextIdx = (idx - 1 + ETAPAS_ESTOQUE_CBS.length) % ETAPAS_ESTOQUE_CBS.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = ETAPAS_ESTOQUE_CBS.length - 1;

      if (nextIdx !== null) {
        e.preventDefault();
        const alvo = ETAPAS_ESTOQUE_CBS[nextIdx];
        if (alvo) {
          setEtapaAtiva(alvo.id);
          const tabs = tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
          tabs?.[nextIdx]?.focus();
        }
      }
    },
    [etapaAtiva]
  );

  const acaoPrimariaContextual = useMemo(() => {
    const busy = Boolean(estado.acaoEmAndamento);
    if (etapaAtiva === 'configuracao') {
      return {
        label: 'Ir para Saneamento (Etapa 2) →',
        onClick: () => setEtapaAtiva('saneamento'),
        disabled: busy,
      };
    }
    if (etapaAtiva === 'saneamento') {
      return {
        label: 'Calcular Apuração CBS (Etapa 3) →',
        onClick: () => setEtapaAtiva('apuracao'),
        disabled: busy,
      };
    }
    if (etapaAtiva === 'apuracao') {
      return {
        label: 'Executar Apuração Determinística',
        onClick: () => {
          void estado.executarApuracao();
        },
        loading: estado.acaoEmAndamento === 'APURAR',
        loadingText: 'Apurando...',
        disabled: busy || !estado.loteAtivoId,
      };
    }
    if (etapaAtiva === 'escrituracao') {
      return {
        label: 'Baixar SPED F150/F159 (TXT)',
        onClick: () => {
          void estado.baixarSpedModoA();
        },
        loading: estado.acaoEmAndamento === 'BAIXAR_SPED',
        loadingText: 'Exportando...',
        disabled: busy || !estado.loteAtivoId,
      };
    }
    return {
      label: 'Atualizar Gestão 12x',
      onClick: () => {
        void estado.carregarGestao12x();
      },
      loading: estado.acaoEmAndamento === 'CARREGAR_12X',
      loadingText: 'Atualizando...',
      disabled: busy || !estado.loteAtivoId,
    };
  }, [estado, etapaAtiva]);

  return (
    <section
      aria-label="Módulo Crédito Presumido de CBS sobre Estoque de Abertura"
      aria-busy={estado.carregando || Boolean(estado.acaoEmAndamento)}
      data-testid="modulo-credito-estoque-cbs"
      style={{ display: 'flex', flexDirection: 'column', gap: '16px', paddingBottom: '76px' }}
    >
      {/* Cabeçalho Operacional + Prontidão Normativa */}
      <div className="card" style={{ borderColor: 'var(--border-medium)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span className="st-context-code">07</span>
              <h2 style={{ margin: 0, fontSize: '16px', color: 'var(--ink)' }}>
                Crédito Presumido CBS — Estoque de Abertura (31/12/2026)
              </h2>
              <span
                className="badge ok"
                data-testid="card-estoque-prontidao-normativa"
              >
                {resumoNormativo.validadas} Validadas · {resumoNormativo.pendentes} Pendentes Operacionais
              </span>
            </div>
            <p className="hint" style={{ margin: '6px 0 0', fontSize: '12.5px' }}>
              Crédito Apurado/Declarado (sujeito à homologação — CTN Art. 150) · LC 214/2025, art. 381; Dec. 12.955/2026, arts. 605–611; NT EFD-Contribuições 013/2026.
            </p>
          </div>
          <button
            type="button"
            data-testid="btn-estoque-ver-normas"
            onClick={() => navegarParaAba('legislacao-regras', 'estoque-cbs')}
            className="st-btn-secondary st-touch-target"
            style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12.5px' }}
          >
            Ver Cadastro Normativo (Aba 8) →
          </button>
        </div>

        {!estado.empresaAtiva && estado.carregado && (
          <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span className="small muted">Selecione a empresa ativa para vincular os lotes em PostgreSQL.</span>
            <button
              type="button"
              data-testid="btn-estoque-ir-clientes"
              onClick={() => navegarParaAba('clientes')}
              className="st-btn-primary st-touch-target"
              style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
            >
              Selecionar Empresa (Aba 0) →
            </button>
          </div>
        )}
      </div>

      {/* Banners aria-live para feedback e erros */}
      {estado.erro && (
        <div role="alert" aria-live="assertive" data-testid="banner-erro-estoque-cbs" className="card" style={{ borderLeft: '4px solid var(--bad)', color: 'var(--bad)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}><span>{estado.erro}</span><button type="button" onClick={estado.limparMensagens} className="st-btn-secondary st-touch-target" style={{ minHeight: '44px', padding: '6px 10px', fontSize: '11.5px' }}>Fechar</button></div>
      )}
      {estado.avisoSucesso && (
        <div role="status" aria-live="polite" data-testid="banner-sucesso-estoque-cbs" className="card" style={{ borderLeft: '4px solid var(--ok)', color: 'var(--ok)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}><span>{estado.avisoSucesso}</span><button type="button" onClick={estado.limparMensagens} className="st-btn-secondary st-touch-target" style={{ minHeight: '44px', padding: '6px 10px', fontSize: '11.5px' }}>Fechar</button></div>
      )}
      {estado.avisoAtencao && (
        <div role="status" aria-live="polite" data-testid="banner-atencao-estoque-cbs" className="card" style={{ borderLeft: '4px solid var(--warn)', color: 'var(--warn)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}><span>{estado.avisoAtencao}</span><button type="button" onClick={estado.limparMensagens} className="st-btn-secondary st-touch-target" style={{ minHeight: '44px', padding: '6px 10px', fontSize: '11.5px' }}>Fechar</button></div>
      )}

      {/* Barra Acessível de 5 Passos (tablist + teclado) */}
      <div
        ref={tabListRef}
        role="tablist"
        aria-label="Etapas do Fluxo de Crédito CBS sobre Estoque"
        onKeyDown={handleTabKeyDown}
        style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}
      >
        {ETAPAS_ESTOQUE_CBS.map((et) => {
          const ativa = etapaAtiva === et.id;
          return (
            <button
              key={et.id}
              type="button"
              role="tab"
              id={`estoque-tab-${et.id}`}
              data-testid={`estoque-step-${et.id}`}
              aria-selected={ativa}
              aria-controls={`estoque-tabpanel-${et.id}`}
              tabIndex={ativa ? 0 : -1}
              onClick={() => setEtapaAtiva(et.id)}
              className={`${ativa ? 'st-btn-primary' : 'st-btn-secondary'} st-touch-target`}
              style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12.5px' }}
            >
              {et.numero}. {et.titulo}
            </button>
          );
        })}
      </div>

      {/* Painel Ativo */}
      <div
        role="tabpanel"
        tabIndex={0}
        id={`estoque-tabpanel-${etapaAtiva}`}
        aria-labelledby={`estoque-tab-${etapaAtiva}`}
      >
        {etapaAtiva === 'configuracao' && (
          <EstoqueConfiguracaoPanel estado={estado} nivelOperacional={nivel} onIrParaEtapa={setEtapaAtiva} />
        )}
        {etapaAtiva === 'saneamento' && (
          <EstoqueSaneamentoPanel estado={estado} nivelOperacional={nivel} />
        )}
        {etapaAtiva === 'apuracao' && <EstoqueApuracaoPanel estado={estado} />}
        {etapaAtiva === 'escrituracao' && <EstoqueEscrituracaoDossiePanel estado={estado} />}
        {etapaAtiva === 'gestao-12x' && <EstoqueGestao12xPanel estado={estado} />}
      </div>

      <LegalCitationBlock
        citations={CITACOES_ESTOQUE_CBS}
        currentLevel={nivel}
        title="Fundamentação Legal — Estoque de Abertura CBS (31/12/2026)"
        auditHashSha256={estado.loteCompleto?.lote.content_hash_sha256 ?? undefined}
      />

      <StickyActionBar
        screenState={estado.loteCompleto ? 'audited' : 'staged'}
        summary={{
          itemCount: estado.loteCompleto?.itens.length ?? 0,
          customMessage: estado.loteCompleto
            ? `PA ${estado.loteCompleto.lote.pa_competencia} · ${estado.loteCompleto.lote.status_lote} · Sujeito à homologação (CTN Art. 150)`
            : 'Nenhum lote selecionado',
        }}
        primaryAction={acaoPrimariaContextual}
      />
    </section>
  );
}
