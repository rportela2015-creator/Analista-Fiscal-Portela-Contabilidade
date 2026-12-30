'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type {
  CenarioFiscalEmpresaInput,
  CenarioFiscalEmpresaPersistido,
} from '@/lib/types/persistencia-fiscal';
import {
  fetchJsonDeduplicado,
  invalidarClientFetchCache,
} from '@/lib/client-fetch-cache';
import {
  normalizarContextoTemporalRegime,
  type ContextoTemporalRegimeFiscal,
} from '@/lib/fiscal/contexto-temporal-regime';

export const CHAVE_STORAGE_CENARIO_FISCAL = 'portela_cenario_fiscal_v1';
export const EVENTO_CENARIO_FISCAL = 'portela_cenario_fiscal_changed';

function normalizarEmpresaId(empresaId?: string | null): string {
  return typeof empresaId === 'string' ? empresaId.trim() : '';
}

function chaveStoragePorEmpresa(empresaId: string): string {
  return `${CHAVE_STORAGE_CENARIO_FISCAL}:${empresaId}`;
}

function lerCenarioLocal(empresaId: string): CenarioFiscalEmpresaPersistido | null {
  if (typeof window === 'undefined' || !empresaId) return null;
  try {
    const raw = window.localStorage.getItem(chaveStoragePorEmpresa(empresaId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CenarioFiscalEmpresaPersistido;
    return parsed && typeof parsed === 'object' && parsed.empresaId === empresaId ? parsed : null;
  } catch {
    return null;
  }
}

function gravarCenarioLocal(
  empresaId: string,
  cenario: CenarioFiscalEmpresaPersistido | null
): void {
  if (typeof window === 'undefined' || !empresaId) return;
  try {
    const k = chaveStoragePorEmpresa(empresaId);
    if (!cenario) {
      window.localStorage.removeItem(k);
    } else {
      window.localStorage.setItem(k, JSON.stringify(cenario));
    }
  } catch {
    // localStorage indisponível/cheio
  }
}

function notificarCenarioChanged(
  empresaId: string,
  cenario: CenarioFiscalEmpresaPersistido | null
): void {
  if (typeof window === 'undefined') return;
  const dispatch = () => {
    try {
      window.dispatchEvent(
        new CustomEvent(EVENTO_CENARIO_FISCAL, { detail: { empresaId, cenario } })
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

export interface UseCenarioFiscalPersistidoReturn {
  cenario: CenarioFiscalEmpresaPersistido | null;
  contextoTemporal: ContextoTemporalRegimeFiscal;
  carregando: boolean;
  salvando: boolean;
  erro: string | null;
  salvarCenario: (
    dados: Omit<CenarioFiscalEmpresaInput, 'empresaId'> & { empresaId?: string }
  ) => Promise<CenarioFiscalEmpresaPersistido | null>;
  recarregar: () => Promise<void>;
}

/**
 * Hook reativo cross-tab de persistência do cenário fiscal por empresa (Etapa M1).
 * 100% isomórfico; todos os hooks no topo absoluto, com AbortController e guarda contra race conditions.
 */
export function useCenarioFiscalPersistido(
  empresaId?: string | null
): UseCenarioFiscalPersistidoReturn {
  const empId = useMemo(() => normalizarEmpresaId(empresaId), [empresaId]);
  const [cenario, setCenario] = useState<CenarioFiscalEmpresaPersistido | null>(null);
  const [carregando, setCarregando] = useState<boolean>(false);
  const [salvando, setSalvando] = useState<boolean>(false);
  const [erro, setErro] = useState<string | null>(null);
  const montadoRef = useRef<boolean>(false);
  const empresaAtivaRef = useRef<string>(empId);
  const reqSeqRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);

  const recarregar = useCallback(async () => {
    const targetEmp = empId;
    const reqId = ++reqSeqRef.current;
    abortRef.current?.abort();

    if (!targetEmp) {
      abortRef.current = null;
      setCenario(null);
      setErro(null);
      setCarregando(false);
      return;
    }

    const local = lerCenarioLocal(targetEmp);
    setCenario(local);
    setCarregando(true);
    setErro(null);

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortRef.current = controller;

    try {
      const urlCenario = `/api/cenario-fiscal?empresaId=${encodeURIComponent(targetEmp)}`;
      const resCache = await fetchJsonDeduplicado<{
        sucesso?: boolean;
        cenario?: CenarioFiscalEmpresaPersistido | null;
      }>(urlCenario, urlCenario, {
        ttlMs: 5000,
        init: controller ? { signal: controller.signal } : undefined,
      });
      if (!resCache.ok) {
        throw new Error(`HTTP ${resCache.status}`);
      }
      const json = resCache.data || {};
      if (
        !montadoRef.current ||
        reqId !== reqSeqRef.current ||
        empresaAtivaRef.current !== targetEmp
      ) {
        return;
      }
      const remoto = json.cenario ?? null;
      if (remoto) {
        gravarCenarioLocal(targetEmp, remoto);
        setCenario(remoto);
      } else if (!local) {
        setCenario(null);
      }
    } catch (e: unknown) {
      if ((e as { name?: string } | null)?.name === 'AbortError') return;
      if (
        !montadoRef.current ||
        reqId !== reqSeqRef.current ||
        empresaAtivaRef.current !== targetEmp
      ) {
        return;
      }
      if (!local) {
        setErro(e instanceof Error ? e.message : 'Falha ao carregar cenário fiscal.');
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
        cenario?: CenarioFiscalEmpresaPersistido | null;
      }>;
      if (ce?.detail?.empresaId === empId) {
        setCenario(ce.detail.cenario ?? null);
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (!montadoRef.current || !empId || empresaAtivaRef.current !== empId) return;
      if (e.key === chaveStoragePorEmpresa(empId)) {
        setCenario(lerCenarioLocal(empId));
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener(EVENTO_CENARIO_FISCAL, onCustom);
      window.addEventListener('storage', onStorage);
    }

    return () => {
      montadoRef.current = false;
      abortRef.current?.abort();
      if (typeof window !== 'undefined') {
        window.removeEventListener(EVENTO_CENARIO_FISCAL, onCustom);
        window.removeEventListener('storage', onStorage);
      }
    };
  }, [empId, recarregar]);

  const salvarCenario = useCallback(
    async (
      dados: Omit<CenarioFiscalEmpresaInput, 'empresaId'> & { empresaId?: string }
    ): Promise<CenarioFiscalEmpresaPersistido | null> => {
      const targetEmpId = normalizarEmpresaId(dados.empresaId ?? empId);
      if (!targetEmpId) return null;

      setSalvando(true);
      setErro(null);

      const ctxNorm = normalizarContextoTemporalRegime({
        empresaId: targetEmpId,
        regimeTributario: dados.regimeTributario,
        regApIBSCBSSN: dados.regApIBSCBSSN,
        dataFatoGerador: dados.dataFatoGerador,
        vigencia: dados.vigencia,
        anoCalendario: Number(dados.anoCalendario),
        snapshotSha256: dados.snapshotSha256,
      });

      const payload: CenarioFiscalEmpresaPersistido = {
        empresaId: targetEmpId,
        regimeTributario: dados.regimeTributario,
        regApIBSCBSSN: ctxNorm.regApIBSCBSSN,
        anoCalendario: Number(dados.anoCalendario),
        dataFatoGerador: ctxNorm.dataFatoGerador,
        vigencia: ctxNorm.vigencia,
        snapshotSha256: ctxNorm.snapshotSha256,
        ufOrigem: String(dados.ufOrigem || 'PR').trim().toUpperCase(),
        ufDestino: String(dados.ufDestino || 'PR').trim().toUpperCase(),
        margemLiquidaPretendidaPct: Number(dados.margemLiquidaPretendidaPct),
        despesasComerciaisVariaveisPct: Number(dados.despesasComerciaisVariaveisPct),
        rbt12: Number(dados.rbt12),
        simularDocumentoInidoneo: Boolean(dados.simularDocumentoInidoneo),
        aplicarConsultaSefaPr48_2026: Boolean(dados.aplicarConsultaSefaPr48_2026 ?? true),
        atualizadoEm: new Date().toISOString(),
      };

      try {
        const res = await fetch('/api/cenario-fiscal', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, empresaId: targetEmpId }),
        });
        const json = (await res.json()) as {
          sucesso?: boolean;
          mensagem?: string;
          cenario?: CenarioFiscalEmpresaPersistido;
        };
        if (!res.ok || !json.sucesso || !json.cenario) {
          throw new Error(json.mensagem || `HTTP ${res.status}`);
        }
        gravarCenarioLocal(targetEmpId, json.cenario);
        invalidarClientFetchCache(`/api/cenario-fiscal?empresaId=${encodeURIComponent(targetEmpId)}`);
        if (montadoRef.current && empresaAtivaRef.current === targetEmpId) {
          setCenario(json.cenario);
        }
        notificarCenarioChanged(targetEmpId, json.cenario);
        return json.cenario;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Falha ao salvar cenário fiscal.';
        if (montadoRef.current && empresaAtivaRef.current === targetEmpId) {
          setErro(msg);
        }
        return null;
      } finally {
        if (montadoRef.current) {
          setSalvando(false);
        }
      }
    },
    [empId]
  );

  const contextoTemporal = useMemo<ContextoTemporalRegimeFiscal>(
    () =>
      normalizarContextoTemporalRegime({
        empresaId: cenario?.empresaId || empId,
        regimeTributario: cenario?.regimeTributario || 'presumido',
        regApIBSCBSSN: cenario?.regApIBSCBSSN,
        dataFatoGerador: cenario?.dataFatoGerador,
        vigencia: cenario?.vigencia,
        anoCalendario: cenario?.anoCalendario ?? 2026,
        snapshotSha256: cenario?.snapshotSha256,
      }),
    [cenario, empId]
  );

  return {
    cenario,
    contextoTemporal,
    carregando,
    salvando,
    erro,
    salvarCenario,
    recarregar,
  };
}
