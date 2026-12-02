'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  gerarChaveProdutoSaneamento,
  type DecisaoSaneamentoInput,
  type DecisaoSaneamentoProduto,
} from '@/lib/types/persistencia-fiscal';

export const CHAVE_STORAGE_CATALOGO_SANEAMENTO = 'portela_saneamento_catalogo_v1';
export const EVENTO_CATALOGO_SANEAMENTO = 'portela_saneamento_catalogo_changed';

function normalizarEmpresaId(empresaId?: string | null): string {
  return typeof empresaId === 'string' ? empresaId.trim() : '';
}

function chaveStoragePorEmpresa(empresaId: string): string {
  return `${CHAVE_STORAGE_CATALOGO_SANEAMENTO}:${empresaId}`;
}

function lerAcertosLocal(empresaId: string): Record<string, DecisaoSaneamentoProduto> {
  if (typeof window === 'undefined' || !empresaId) return {};
  try {
    const raw = window.localStorage.getItem(chaveStoragePorEmpresa(empresaId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, DecisaoSaneamentoProduto>;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function gravarAcertosLocal(
  empresaId: string,
  mapa: Record<string, DecisaoSaneamentoProduto>
): void {
  if (typeof window === 'undefined' || !empresaId) return;
  try {
    const k = chaveStoragePorEmpresa(empresaId);
    if (Object.keys(mapa).length === 0) {
      window.localStorage.removeItem(k);
    } else {
      window.localStorage.setItem(k, JSON.stringify(mapa));
    }
  } catch {
    // localStorage indisponível/cheio
  }
}

function notificarCatalogoChanged(
  empresaId: string,
  acertosPorChave: Record<string, DecisaoSaneamentoProduto>
): void {
  if (typeof window === 'undefined') return;
  const dispatch = () => {
    try {
      window.dispatchEvent(
        new CustomEvent(EVENTO_CATALOGO_SANEAMENTO, {
          detail: { empresaId, acertosPorChave },
        })
      );
    } catch {
      /* ambiente sem CustomEvent */
    }
  };
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(dispatch);
  } else {
    setTimeout(dispatch, 0);
  }
}

export interface UseCatalogoSaneamentoReturn {
  acertosPorChave: Record<string, DecisaoSaneamentoProduto>;
  carregando: boolean;
  salvandoChave: string | null;
  erro: string | null;
  salvarAcerto: (
    decisao: Omit<DecisaoSaneamentoInput, 'empresaId'> & { empresaId?: string }
  ) => Promise<DecisaoSaneamentoProduto | null>;
  reverterAcerto: (chaveProduto: string) => Promise<boolean>;
  recarregar: () => Promise<void>;
}

/**
 * Hook reativo cross-tab do Catálogo Unificado de Saneamento por Empresa (Etapa M1).
 * 100% isomórfico; todos os hooks no topo absoluto, com AbortController e guarda contra race conditions.
 */
export function useCatalogoSaneamento(
  empresaId?: string | null
): UseCatalogoSaneamentoReturn {
  const empId = useMemo(() => normalizarEmpresaId(empresaId), [empresaId]);
  const [acertosPorChave, setAcertosPorChave] = useState<
    Record<string, DecisaoSaneamentoProduto>
  >({});
  const [carregando, setCarregando] = useState<boolean>(false);
  const [salvandoChave, setSalvandoChave] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const montadoRef = useRef<boolean>(false);
  const empresaAtivaRef = useRef<string>(empId);
  const reqSeqRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);
  const acertosRef = useRef<Record<string, DecisaoSaneamentoProduto>>({});
  acertosRef.current = acertosPorChave;

  const recarregar = useCallback(async () => {
    const targetEmp = empId;
    const reqId = ++reqSeqRef.current;
    abortRef.current?.abort();

    if (!targetEmp) {
      abortRef.current = null;
      setAcertosPorChave({});
      setErro(null);
      setCarregando(false);
      return;
    }

    const local = lerAcertosLocal(targetEmp);
    setAcertosPorChave(local);
    setCarregando(true);
    setErro(null);

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortRef.current = controller;

    try {
      const res = await fetch(
        `/api/saneamento-catalogo?empresaId=${encodeURIComponent(targetEmp)}`,
        {
          cache: 'no-store',
          ...(controller ? { signal: controller.signal } : {}),
        }
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        sucesso?: boolean;
        acertosPorChave?: Record<string, DecisaoSaneamentoProduto>;
      };
      if (
        !montadoRef.current ||
        reqId !== reqSeqRef.current ||
        empresaAtivaRef.current !== targetEmp
      ) {
        return;
      }
      const remoto =
        json.acertosPorChave && typeof json.acertosPorChave === 'object'
          ? json.acertosPorChave
          : {};
      gravarAcertosLocal(targetEmp, remoto);
      setAcertosPorChave(remoto);
    } catch (e: unknown) {
      if ((e as { name?: string } | null)?.name === 'AbortError') return;
      if (
        !montadoRef.current ||
        reqId !== reqSeqRef.current ||
        empresaAtivaRef.current !== targetEmp
      ) {
        return;
      }
      if (Object.keys(local).length === 0) {
        setErro(
          e instanceof Error ? e.message : 'Falha ao carregar catálogo de saneamento.'
        );
      }
    } finally {
      if (
        montadoRef.current &&
        reqId === reqSeqRef.current &&
        empresaAtivaRef.current === targetEmp
      ) {
        setCarregando(false);
      }
    }
  }, [empId]);

  useEffect(() => {
    montadoRef.current = true;
    empresaAtivaRef.current = empId;
    void recarregar();

    const onCustom = (e: Event) => {
      if (!montadoRef.current || !empId || empresaAtivaRef.current !== empId) return;
      const ce = e as CustomEvent<{
        empresaId?: string;
        acertosPorChave?: Record<string, DecisaoSaneamentoProduto>;
      }>;
      if (ce?.detail?.empresaId === empId && ce.detail.acertosPorChave) {
        setAcertosPorChave(ce.detail.acertosPorChave);
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (!montadoRef.current || !empId || empresaAtivaRef.current !== empId) return;
      if (e.key === chaveStoragePorEmpresa(empId)) {
        setAcertosPorChave(lerAcertosLocal(empId));
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener(EVENTO_CATALOGO_SANEAMENTO, onCustom);
      window.addEventListener('storage', onStorage);
    }

    return () => {
      montadoRef.current = false;
      abortRef.current?.abort();
      if (typeof window !== 'undefined') {
        window.removeEventListener(EVENTO_CATALOGO_SANEAMENTO, onCustom);
        window.removeEventListener('storage', onStorage);
      }
    };
  }, [empId, recarregar]);

  const salvarAcerto = useCallback(
    async (
      dados: Omit<DecisaoSaneamentoInput, 'empresaId'> & { empresaId?: string }
    ): Promise<DecisaoSaneamentoProduto | null> => {
      const targetEmpId = normalizarEmpresaId(dados.empresaId ?? empId);
      if (!targetEmpId) return null;

      const chave =
        dados.chaveProduto?.trim() ||
        gerarChaveProdutoSaneamento({
          codigoProduto: dados.codigoProduto,
          ncmOriginal: dados.ncmEscrituradoEntrada || dados.ncmSaneadoSaida,
          descricao: dados.descricao,
        });

      setSalvandoChave(chave);
      setErro(null);

      try {
        const res = await fetch('/api/saneamento-catalogo', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...dados,
            empresaId: targetEmpId,
            chaveProduto: chave,
            // DEP-6: preservar '' quando pendente (nunca forçar '000001')
            cClassTribSelecionado: dados.cClassTribSelecionado ?? '',
          }),
        });
        const json = (await res.json()) as {
          sucesso?: boolean;
          mensagem?: string;
          decisao?: DecisaoSaneamentoProduto;
        };
        if (!res.ok || !json.sucesso || !json.decisao) {
          throw new Error(json.mensagem || `HTTP ${res.status}`);
        }

        const decisaoSalva = json.decisao;
        const baseMapa =
          empresaAtivaRef.current === targetEmpId
            ? acertosRef.current
            : lerAcertosLocal(targetEmpId);
        const nextMapa: Record<string, DecisaoSaneamentoProduto> = {
          ...baseMapa,
          [decisaoSalva.chaveProduto]: decisaoSalva,
        };

        gravarAcertosLocal(targetEmpId, nextMapa);
        notificarCatalogoChanged(targetEmpId, nextMapa);

        if (montadoRef.current && empresaAtivaRef.current === targetEmpId) {
          setAcertosPorChave(nextMapa);
        }
        return decisaoSalva;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Falha ao persistir acerto.';
        if (montadoRef.current && empresaAtivaRef.current === targetEmpId) {
          setErro(msg);
        }
        return null;
      } finally {
        if (montadoRef.current) {
          setSalvandoChave(null);
        }
      }
    },
    [empId]
  );

  const reverterAcerto = useCallback(
    async (chaveProduto: string): Promise<boolean> => {
      const targetEmpId = empId;
      const chave = String(chaveProduto || '').trim();
      if (!targetEmpId || !chave) return false;

      setSalvandoChave(chave);
      setErro(null);

      try {
        const res = await fetch(
          `/api/saneamento-catalogo?empresaId=${encodeURIComponent(targetEmpId)}&chaveProduto=${encodeURIComponent(chave)}`,
          { method: 'DELETE' }
        );
        const json = (await res.json()) as {
          sucesso?: boolean;
          mensagem?: string;
        };
        if (!res.ok || !json.sucesso) {
          throw new Error(json.mensagem || `HTTP ${res.status}`);
        }

        const baseMapa =
          empresaAtivaRef.current === targetEmpId
            ? acertosRef.current
            : lerAcertosLocal(targetEmpId);
        const nextMapa = { ...baseMapa };
        delete nextMapa[chave];

        gravarAcertosLocal(targetEmpId, nextMapa);
        notificarCatalogoChanged(targetEmpId, nextMapa);

        if (montadoRef.current && empresaAtivaRef.current === targetEmpId) {
          setAcertosPorChave(nextMapa);
        }
        return true;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Falha ao reverter acerto.';
        if (montadoRef.current && empresaAtivaRef.current === targetEmpId) {
          setErro(msg);
        }
        return false;
      } finally {
        if (montadoRef.current) {
          setSalvandoChave(null);
        }
      }
    },
    [empId]
  );

  return {
    acertosPorChave,
    carregando,
    salvandoChave,
    erro,
    salvarAcerto,
    reverterAcerto,
    recarregar,
  };
}
