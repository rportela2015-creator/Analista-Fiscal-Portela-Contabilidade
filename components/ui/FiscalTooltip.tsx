'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';

export interface FiscalTooltipProps {
  term: string;
  explanation: string;
  children?: React.ReactNode;
  align?: 'left' | 'right' | 'center';
  className?: string;
}

export default function FiscalTooltip({
  term,
  explanation,
  children,
  align = 'center',
  className = '',
}: FiscalTooltipProps) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const tooltipId = useId();
  const rootRef = useRef<HTMLSpanElement>(null);

  const fechar = useCallback(() => {
    setPinned(false);
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        fechar();
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        fechar();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, fechar]);

  const alignClass =
    align === 'left' ? 'is-align-left' : align === 'right' ? 'is-align-right' : '';

  return (
    <span
      ref={rootRef}
      className={`st-fiscal-tooltip ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => {
        if (!pinned) setOpen(false);
      }}
    >
      <button
        type="button"
        className="st-fiscal-tooltip-trigger"
        style={{ minHeight: '44px' }}
        aria-describedby={open ? tooltipId : undefined}
        aria-expanded={open}
        aria-pressed={pinned}
        onClick={(e) => {
          e.stopPropagation();
          setPinned((prevPinned) => {
            const next = !prevPinned;
            setOpen(next);
            return next;
          });
        }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          if (!pinned && !rootRef.current?.contains(e.relatedTarget as Node | null)) {
            setOpen(false);
          }
        }}
      >
        <span>{children ?? term}</span>
        <span aria-hidden="true" className="st-fiscal-tooltip-badge">?</span>
      </button>

      {open && (
        <span id={tooltipId} role="tooltip" className={`st-fiscal-tooltip-popup ${alignClass}`}>
          <strong className="st-fiscal-tooltip-term">{term}</strong>
          <span className="st-fiscal-tooltip-text">{explanation}</span>
        </span>
      )}
    </span>
  );
}
