'use client';

import React, { useRef } from 'react';

export type PrecificarSeniorTabId = 'custos' | 'regimes' | 'mesa';

export interface PrecificarSeniorTabsProps {
  activeTab: PrecificarSeniorTabId;
  onChange: (tab: PrecificarSeniorTabId) => void;
}

const TABS: readonly { id: PrecificarSeniorTabId; label: string }[] = [
  { id: 'custos', label: 'Custos & Preço' },
  { id: 'regimes', label: 'Regimes & Transição 2027' },
  { id: 'mesa', label: 'Mesa de Compras & Premissas' },
] as const;

export default function PrecificarSeniorTabs({
  activeTab,
  onChange,
}: PrecificarSeniorTabsProps) {
  const listRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Sub-abas do modo sênior de precificação"
      className="st-senior-subtabs"
      onKeyDown={(e) => {
        const idx = TABS.findIndex((t) => t.id === activeTab);
        let prox: number | null = null;
        if (e.key === 'ArrowRight') prox = (idx + 1) % TABS.length;
        else if (e.key === 'ArrowLeft') prox = (idx - 1 + TABS.length) % TABS.length;
        else if (e.key === 'Home') prox = 0;
        else if (e.key === 'End') prox = TABS.length - 1;
        if (prox !== null) {
          e.preventDefault();
          onChange(TABS[prox].id);
          listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[prox]?.focus();
        }
      }}
    >
      {TABS.map((t) => {
        const ativo = activeTab === t.id;
        return (
          <button
            key={t.id}
            id={`senior-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={ativo}
            tabIndex={ativo ? 0 : -1}
            onClick={() => onChange(t.id)}
            className={`st-senior-subtab-btn st-touch-target ${ativo ? 'is-active' : ''}`}
            style={{ minHeight: '44px' }}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
