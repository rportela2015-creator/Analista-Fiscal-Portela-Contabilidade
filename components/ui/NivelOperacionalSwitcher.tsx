'use client';

import React, { useCallback, useRef } from 'react';
import { useNivelOperacional, type NivelOperacional } from '@/lib/hooks/useNivelOperacional';

export interface NivelOperacionalOptionConfig {
  id: 'gerencial' | 'senior';
  label: string;
  badge?: string;
  hint: string;
}

export const OPCOES_NIVEL: readonly NivelOperacionalOptionConfig[] = [
  {
    id: 'gerencial',
    label: 'Gerencial',
    hint: 'Visão Executiva: KPIs financeiros, composição de preço e decisão rápida',
  },
  {
    id: 'senior',
    label: 'Sênior',
    hint: 'Perícia & Auditoria: sub-abas técnicas, memória decimal half-even e fundamentação legal',
  },
] as const;

const NIVEIS_VISUAIS: readonly ('gerencial' | 'senior')[] = ['gerencial', 'senior'] as const;

export interface NivelOperacionalSwitcherProps {
  currentLevel?: NivelOperacional;
  onLevelChange?: (level: NivelOperacional) => void;
  disabled?: boolean;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

export default function NivelOperacionalSwitcher({
  currentLevel,
  onLevelChange,
  disabled = false,
  className = '',
  size = 'md',
}: NivelOperacionalSwitcherProps) {
  const hook = useNivelOperacional();
  const groupRef = useRef<HTMLDivElement>(null);

  const nivelBruto = currentLevel ?? hook.nivel;
  // Normaliza o estado legado 'operacional' para 'gerencial' apenas na camada visual de 2 opções
  const nivelAtivo: 'gerencial' | 'senior' = nivelBruto === 'senior' ? 'senior' : 'gerencial';

  const mudarNivel = useCallback(
    (novo: NivelOperacional) => {
      if (disabled) return;
      if (onLevelChange) {
        onLevelChange(novo);
      } else {
        hook.setNivel(novo);
      }
    },
    [disabled, onLevelChange, hook]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      const indexAtual = NIVEIS_VISUAIS.indexOf(nivelAtivo);
      if (indexAtual === -1) return;

      let novoIndex: number | null = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        novoIndex = (indexAtual + 1) % NIVEIS_VISUAIS.length;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        novoIndex = (indexAtual - 1 + NIVEIS_VISUAIS.length) % NIVEIS_VISUAIS.length;
      } else if (e.key === 'Home') {
        novoIndex = 0;
      } else if (e.key === 'End') {
        novoIndex = NIVEIS_VISUAIS.length - 1;
      }

      if (novoIndex !== null) {
        e.preventDefault();
        const proxNivel = NIVEIS_VISUAIS[novoIndex];
        mudarNivel(proxNivel);
        const buttons = groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
        buttons?.[novoIndex]?.focus();
      }
    },
    [disabled, nivelAtivo, mudarNivel]
  );

  const sizeClass = size === 'sm' ? 'is-sm' : size === 'lg' ? 'is-lg' : 'is-md';

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-label="Nível operacional de detalhamento"
      onKeyDown={handleKeyDown}
      className={`st-switcher ${sizeClass} ${className}`}
      style={{ minHeight: '44px' }}
    >
      {OPCOES_NIVEL.map((op) => {
        const isAtivo = op.id === nivelAtivo;
        return (
          <button
            key={op.id}
            type="button"
            role="radio"
            data-nivel={op.id}
            aria-checked={isAtivo}
            tabIndex={isAtivo ? 0 : -1}
            disabled={disabled}
            title={op.hint}
            onClick={() => mudarNivel(op.id)}
            className={`st-switcher-btn st-touch-target ${sizeClass} ${isAtivo ? 'is-active' : ''}`}
            style={{
              minHeight: size === 'lg' ? '48px' : '44px',
            }}
          >
            <span>{op.label}</span>
            {op.badge && (
              <span className="st-switcher-badge">{op.badge}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
