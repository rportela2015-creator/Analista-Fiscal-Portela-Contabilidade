'use client';

import React, { useState, useEffect, useCallback, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import Classificar from '@/components/Classificar';
import Consultar from '@/components/Consultar';

export type SubAbaClassificarConsultar = 'classificar' | 'consultar';

export interface ClassificarConsultarHubProps {
  subAbaInicial?: SubAbaClassificarConsultar;
  onSubAbaChange?: (subAba: SubAbaClassificarConsultar) => void;
  onIrParaParametrizar?: (dados: { ncm: string; descricao?: string }) => void;
}

const OPCOES_HUB: ReadonlyArray<{
  id: SubAbaClassificarConsultar;
  tabId: string;
  panelId: string;
  testId: string;
  label: string;
  hint: string;
}> = [
  {
    id: 'classificar',
    tabId: 'tab-hub-classificar',
    panelId: 'panel-hub-classificar',
    testId: 'hub-subtab-classificar',
    label: 'Classificar Produto (RGI/NESH + IA)',
    hint: 'Descrição da mercadoria -> candidatos de NCM, fundamentação RGI 1-6 e integração com ERP',
  },
  {
    id: 'consultar',
    tabId: 'tab-hub-consultar',
    panelId: 'panel-hub-consultar',
    testId: 'hub-subtab-consultar',
    label: 'Consultar Códigos (NCM / CEST / CFOP / NESH)',
    hint: 'Pesquisa direta na Tabela NCM oficial (Siscomex), TIPI, TEC e CEST com hierarquia SH',
  },
];

export default function ClassificarConsultarHub({
  subAbaInicial = 'classificar',
  onSubAbaChange,
  onIrParaParametrizar,
}: ClassificarConsultarHubProps = {}) {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO (scripts/hookcheck.mjs)
  const [subAba, setSubAba] = useState<SubAbaClassificarConsultar>(subAbaInicial);
  const [anuncio, setAnuncio] = useState<string>('');
  const tablistRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSubAba(subAbaInicial);
  }, [subAbaInicial]);

  const selecionarSubAba = useCallback(
    (proxima: SubAbaClassificarConsultar) => {
      setSubAba(proxima);
      onSubAbaChange?.(proxima);
      const op = OPCOES_HUB.find((item) => item.id === proxima);
      setAnuncio(`Modo ativo: ${op?.label || proxima}`);
    },
    [onSubAbaChange]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onNavegar = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: string; subAba?: SubAbaClassificarConsultar }>).detail;
      if (!detail) return;
      if (detail.tab === 'classificar') {
        selecionarSubAba('classificar');
      } else if (detail.tab === 'consultar') {
        selecionarSubAba('consultar');
      } else if (detail.tab === 'classificar-consultar' && (detail.subAba === 'classificar' || detail.subAba === 'consultar')) {
        selecionarSubAba(detail.subAba);
      }
    };
    window.addEventListener('navegar-aba', onNavegar);
    return () => window.removeEventListener('navegar-aba', onNavegar);
  }, [selecionarSubAba]);

  const handleTabListKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const idx = OPCOES_HUB.findIndex((o) => o.id === subAba);
      if (idx === -1) return;

      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        nextIdx = (idx + 1) % OPCOES_HUB.length;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        nextIdx = (idx - 1 + OPCOES_HUB.length) % OPCOES_HUB.length;
      } else if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = OPCOES_HUB.length - 1;
      }

      if (nextIdx !== null) {
        e.preventDefault();
        const alvo = OPCOES_HUB[nextIdx];
        if (alvo) {
          selecionarSubAba(alvo.id);
          const botoes = tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
          botoes?.[nextIdx]?.focus();
        }
      }
    },
    [subAba, selecionarSubAba]
  );

  const handleSelecionarParaClassificar = useCallback(
    (termo: string) => {
      const limpo = termo.trim();
      if (limpo && typeof window !== 'undefined') {
        try {
          sessionStorage.setItem('portela_quick_search_classificar', limpo);
        } catch {
          /* sem storage */
        }
      }
      selecionarSubAba('classificar');
      if (limpo && typeof window !== 'undefined') {
        setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('navegar-aba', {
              detail: { tab: 'classificar-consultar', subAba: 'classificar', query: limpo, manterNaAbaAtual: true },
            })
          );
        }, 0);
      }
    },
    [selecionarSubAba]
  );

  const ativa = OPCOES_HUB.find((o) => o.id === subAba) ?? OPCOES_HUB[0];

  return (
    <section aria-label="Hub Classificar Produto e Consultar Códigos" data-testid="hub-classificar-consultar">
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
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span className="st-context-code">05</span>
              <h2 style={{ margin: 0, fontSize: '16px', color: 'var(--ink)' }}>
                Classificar Produto / Consultar Códigos
              </h2>
            </div>
            <p className="hint" style={{ margin: '4px 0 0', fontSize: '12.5px' }}>
              {ativa.hint}
            </p>
          </div>

          <div
            ref={tablistRef}
            role="tablist"
            aria-label="Modos do Hub Classificar e Consultar"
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
            {OPCOES_HUB.map((op) => {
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
                  className={`st-touch-target ${selecionada ? 'st-btn-primary' : 'st-btn-secondary'}`}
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
      >
        {subAba === 'classificar' ? (
          <Classificar
            embutidoNoHub
            onIrParaParametrizar={onIrParaParametrizar}
          />
        ) : (
          <Consultar
            embutidoNoHub
            onIrParaParametrizar={onIrParaParametrizar}
            onSelecionarParaClassificar={handleSelecionarParaClassificar}
          />
        )}
      </div>
    </section>
  );
}
