'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { Empresa, PerfilTributario } from '@/lib/fiscal/perfil-tributario';
import { resolverPerfilVigenteNaData } from '@/lib/fiscal/perfil-tributario';
import {
  normalizarContextoTemporalRegime,
  type ContextoTemporalRegimeFiscal,
} from '@/lib/fiscal/contexto-temporal-regime';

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

export interface UseEmpresaAtivaOptions {
  dataFatoGerador?: string;
  snapshotSha256?: string;
}

export function useEmpresaAtiva(opcoes?: UseEmpresaAtivaOptions) {
  const [empresaAtiva, setEmpresaAtivaState] = useState<Empresa | null>(null);
  const [carregado, setCarregado] = useState<boolean>(false);
  const montadoRef = useRef<boolean>(false);
  const dataRefOpt = opcoes?.dataFatoGerador;
  const snapshotShaOpt = opcoes?.snapshotSha256;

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
    const dataAlvo =
      typeof dataRefOpt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dataRefOpt.trim())
        ? dataRefOpt.trim().slice(0, 10)
        : new Date().toISOString().slice(0, 10);
    return resolverPerfilVigenteNaData(empresaAtiva.perfis, dataAlvo);
  }, [empresaAtiva, dataRefOpt]);

  const contextoTemporal = useMemo<ContextoTemporalRegimeFiscal>(() => {
    const regPerfil = String(perfilAtivo?.regimeTributario || '').trim();
    const regimeBruto =
      regPerfil === 'SIMPLES_NACIONAL'
        ? perfilAtivo?.simplesOptanteHibrido2027
          ? 'simples_hibrido'
          : 'simples'
        : regPerfil === 'SIMPLES_EXCESSO_SUBLIMITE'
          ? 'sn_sublimite'
          : regPerfil === 'LUCRO_REAL'
            ? 'real'
            : regPerfil === 'LUCRO_PRESUMIDO'
              ? 'presumido'
              : regPerfil === 'MEI'
                ? 'mei'
                : 'presumido';
    return normalizarContextoTemporalRegime({
      empresaId: empresaAtiva?.id || '',
      regimeTributario: regimeBruto,
      simplesOptanteHibrido: Boolean(perfilAtivo?.simplesOptanteHibrido2027),
      dataFatoGerador: dataRefOpt || new Date().toISOString().slice(0, 10),
      snapshotSha256: snapshotShaOpt,
    });
  }, [empresaAtiva?.id, perfilAtivo, dataRefOpt, snapshotShaOpt]);

  return {
    empresaAtiva,
    perfilAtivo,
    contextoTemporal,
    carregado,
    setEmpresaAtiva,
    limparEmpresaAtiva,
  };
}
