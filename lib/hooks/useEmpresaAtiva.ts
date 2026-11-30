'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { Empresa, PerfilTributario } from '@/lib/fiscal/perfil-tributario';
import { resolverPerfilVigenteNaData } from '@/lib/fiscal/perfil-tributario';

export const CHAVE_STORAGE_EMPRESA_ATIVA = 'portela_empresa_ativa_v1';

/**
 * Dispara o evento `empresa_ativa_changed` fora do ciclo síncrono de render/updater do React,
 * evitando `Warning: Cannot update a component (Home/filhos) while rendering a different component`.
 */
export function notificarEmpresaAtivaChanged(empresa: Empresa | null): void {
  if (typeof window === 'undefined') return;
  const dispatch = () => {
    try {
      window.dispatchEvent(new CustomEvent('empresa_ativa_changed', { detail: empresa }));
    } catch {
      /* ambiente sem CustomEvent/window ativo */
    }
  };
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(dispatch);
  } else {
    setTimeout(dispatch, 0);
  }
}

function aplicarEmpresaSeMudou(prev: Empresa | null, nova: Empresa | null): Empresa | null {
  if (prev === nova) return prev;
  if (!prev && !nova) return null;
  if (prev?.id === nova?.id && prev?.atualizadoEm === nova?.atualizadoEm) {
    return prev;
  }
  return nova;
}

export function useEmpresaAtiva() {
  const [empresaAtiva, setEmpresaAtivaState] = useState<Empresa | null>(null);
  const [carregado, setCarregado] = useState<boolean>(false);
  const montadoRef = useRef<boolean>(false);

  const carregarEmpresaLocal = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      const salvo = localStorage.getItem(CHAVE_STORAGE_EMPRESA_ATIVA);
      if (salvo) {
        const parsed = JSON.parse(salvo);
        setEmpresaAtivaState((prev) => aplicarEmpresaSeMudou(prev, parsed));
      } else {
        setEmpresaAtivaState((prev) => (prev === null ? prev : null));
      }
    } catch {
      setEmpresaAtivaState((prev) => (prev === null ? prev : null));
    }
  }, []);

  useEffect(() => {
    montadoRef.current = true;
    carregarEmpresaLocal();
    setCarregado(true);

    const onEmpresaChanged = (e: Event) => {
      if (!montadoRef.current) return;
      const customEvent = e as CustomEvent<Empresa | null>;
      if (customEvent && customEvent.detail !== undefined) {
        const nova = customEvent.detail;
        setEmpresaAtivaState((prev) => aplicarEmpresaSeMudou(prev, nova));
      } else {
        // Disparado sem detail: fallback seguro recarregando do localStorage
        carregarEmpresaLocal();
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (!montadoRef.current) return;
      if (e.key === CHAVE_STORAGE_EMPRESA_ATIVA) {
        carregarEmpresaLocal();
      }
    };

    window.addEventListener('empresa_ativa_changed', onEmpresaChanged);
    window.addEventListener('storage', onStorage);

    return () => {
      montadoRef.current = false;
      window.removeEventListener('empresa_ativa_changed', onEmpresaChanged);
      window.removeEventListener('storage', onStorage);
    };
  }, [carregarEmpresaLocal]);

  const setEmpresaAtiva = useCallback((empresa: Empresa | null) => {
    setEmpresaAtivaState((prev) => aplicarEmpresaSeMudou(prev, empresa));
    if (typeof window !== 'undefined') {
      let salvoId: string | null = null;
      let salvoAtualizadoEm: string | null = null;
      try {
        const salvo = localStorage.getItem(CHAVE_STORAGE_EMPRESA_ATIVA);
        if (salvo) {
          const parsed = JSON.parse(salvo);
          salvoId = parsed.id;
          salvoAtualizadoEm = parsed.atualizadoEm;
        }
      } catch {}

      if (salvoId !== empresa?.id || salvoAtualizadoEm !== empresa?.atualizadoEm) {
        if (empresa) {
          localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(empresa));
        } else {
          localStorage.removeItem(CHAVE_STORAGE_EMPRESA_ATIVA);
        }
        notificarEmpresaAtivaChanged(empresa);
      }
    }
  }, []);

  const limparEmpresaAtiva = useCallback(() => {
    setEmpresaAtiva(null);
  }, [setEmpresaAtiva]);

  const perfilAtivo = useMemo<PerfilTributario | null>(() => {
    if (!empresaAtiva || !empresaAtiva.perfis || empresaAtiva.perfis.length === 0) {
      return null;
    }
    const hoje = new Date().toISOString().slice(0, 10);
    return resolverPerfilVigenteNaData(empresaAtiva.perfis, hoje);
  }, [empresaAtiva]);

  return {
    empresaAtiva,
    perfilAtivo,
    carregado,
    setEmpresaAtiva,
    limparEmpresaAtiva,
  };
}
