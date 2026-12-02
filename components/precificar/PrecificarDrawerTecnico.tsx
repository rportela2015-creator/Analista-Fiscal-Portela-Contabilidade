'use client';

import React from 'react';
import ItemDetailDrawer, { type DrawerTabItem } from '@/components/ui/ItemDetailDrawer';

export type DrawerTecnicoTabId = 'todos' | 'cpc16' | 'beneficios' | 'dualstack';

export interface PrecificarDrawerTecnicoProps {
  drawerId: string;
  isOpen: boolean;
  onClose: () => void;
  activeTab: DrawerTecnicoTabId;
  onTabChange: (tabId: DrawerTecnicoTabId) => void;
  subtitle?: string;
  contratoCpc16Node: React.ReactNode;
  beneficiosNode: React.ReactNode;
  dualStackNode: React.ReactNode;
}

const DRAWER_TABS: DrawerTabItem[] = [
  { id: 'todos', label: 'Todos (3)' },
  { id: 'cpc16', label: '🔗 CPC 16 R1' },
  { id: 'beneficios', label: '🔍 Benefícios Fiscais' },
  { id: 'dualstack', label: '⚡ Dual-Stack 2027' },
];

export default function PrecificarDrawerTecnico({
  drawerId,
  isOpen,
  onClose,
  activeTab,
  onTabChange,
  subtitle,
  contratoCpc16Node,
  beneficiosNode,
  dualStackNode,
}: PrecificarDrawerTecnicoProps) {
  const showTodos = activeTab === 'todos';

  return (
    <div id={drawerId} data-testid="drawer-tecnico-precificar" data-open={isOpen ? 'true' : 'false'}>
      <ItemDetailDrawer
        isOpen={isOpen}
        onClose={onClose}
        title="Gaveta Técnica: CPC 16 R1, Benefícios Fiscais & Dual-Stack 2027"
        subtitle={subtitle}
        tabs={DRAWER_TABS}
        activeTabId={activeTab}
        onTabChange={(tabId) => onTabChange(tabId as DrawerTecnicoTabId)}
        width="540px"
        footerActions={
          <button
            type="button"
            className="btn-secundario st-touch-target"
            onClick={onClose}
            style={{ minHeight: '44px' }}
          >
            Fechar Gaveta (Esc)
          </button>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {(showTodos || activeTab === 'cpc16') && <div>{contratoCpc16Node}</div>}
          {(showTodos || activeTab === 'beneficios') && <div>{beneficiosNode}</div>}
          {(showTodos || activeTab === 'dualstack') && <div>{dualStackNode}</div>}
        </div>
      </ItemDetailDrawer>
    </div>
  );
}
