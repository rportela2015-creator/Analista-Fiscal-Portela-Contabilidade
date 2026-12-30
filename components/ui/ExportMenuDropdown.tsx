'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';

export interface ExportMenuDropdownItem {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  title?: string;
}

export interface ExportMenuDropdownProps {
  items: ExportMenuDropdownItem[];
  disabled?: boolean;
  label?: string;
  dataTestId?: string;
  align?: 'left' | 'right';
  className?: string;
}

export default function ExportMenuDropdown({
  items,
  disabled = false,
  label = 'Exportar',
  dataTestId,
  align = 'right',
  className = '',
}: ExportMenuDropdownProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const limparTimer = useCallback(() => {
    if (focusTimerRef.current) {
      clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
  }, []);

  const closeMenu = useCallback((returnFocus = false) => {
    limparTimer();
    setOpen(false);
    if (returnFocus) {
      triggerRef.current?.focus();
    }
  }, [limparTimer]);

  useEffect(() => {
    return () => {
      limparTimer();
    };
  }, [limparTimer]);

  useEffect(() => {
    if (!open) return;

    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        closeMenu(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
      }
    };

    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, closeMenu]);

  const handleMenuKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const botoes = Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') || []
      );
      if (e.key === 'Tab') {
        closeMenu(false);
        return;
      }
      if (botoes.length === 0) return;

      const idxAtual = botoes.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        botoes[(idxAtual + 1) % botoes.length]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        botoes[(idxAtual - 1 + botoes.length) % botoes.length]?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        botoes[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        botoes[botoes.length - 1]?.focus();
      }
    },
    [closeMenu]
  );

  const handleBlur = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      if (open && !rootRef.current?.contains(e.relatedTarget as Node | null)) {
        closeMenu(false);
      }
    },
    [open, closeMenu]
  );

  const triggerDisabled = disabled || items.length === 0;

  return (
    <div ref={rootRef} className={`st-export-menu ${className}`} onBlur={handleBlur}>
      <button
        ref={triggerRef}
        type="button"
        data-testid={dataTestId}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={triggerDisabled}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open && !triggerDisabled) {
            e.preventDefault();
            setOpen(true);
            limparTimer();
            focusTimerRef.current = setTimeout(() => {
              menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus();
              focusTimerRef.current = null;
            }, 0);
          } else if (e.key === 'Tab' && open) {
            closeMenu(false);
          }
        }}
        className="st-btn-secondary st-export-menu-trigger st-touch-target"
        style={{ minHeight: '44px' }}
      >
        <span>{label}</span>
        <span aria-hidden="true" className="st-export-menu-caret">
          {open ? '▴' : '▾'}
        </span>
      </button>

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
          className={`st-export-menu-panel ${align === 'left' ? 'is-align-left' : ''}`}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              title={item.title}
              className="st-export-menu-item"
              style={{ minHeight: '44px' }}
              onClick={() => {
                if (item.disabled) return;
                closeMenu(true);
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
