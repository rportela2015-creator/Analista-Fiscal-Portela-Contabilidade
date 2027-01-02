/**
 * Cache e deduplicação em memória para chamadas GET de infraestrutura e estado compartilhado
 * no browser (zero imports node:* — DEP-1).
 *
 * Isolamento seguro para testes JSDOM: se `globalThis.fetch` mudar entre casos de teste,
 * entradas cacheadas de mocks anteriores são ignoradas automaticamente.
 */

export interface ResultadoFetchCache<T = unknown> {
  ok: boolean;
  status: number;
  data: T | null;
}

interface CacheEntry {
  ts: number;
  result: ResultadoFetchCache<unknown>;
  fetchRef: unknown;
}

const CACHE = new Map<string, CacheEntry>();
const IN_FLIGHT = new Map<string, { promise: Promise<ResultadoFetchCache<unknown>>; fetchRef: unknown }>();

export function invalidarClientFetchCache(prefixOrKey?: string): void {
  if (!prefixOrKey) {
    CACHE.clear();
    IN_FLIGHT.clear();
    return;
  }
  for (const k of Array.from(CACHE.keys())) {
    if (k === prefixOrKey || k.startsWith(prefixOrKey)) {
      CACHE.delete(k);
    }
  }
  for (const k of Array.from(IN_FLIGHT.keys())) {
    if (k === prefixOrKey || k.startsWith(prefixOrKey)) {
      IN_FLIGHT.delete(k);
    }
  }
}

export async function fetchJsonDeduplicado<T = unknown>(
  key: string,
  url: string,
  options?: { ttlMs?: number; force?: boolean; init?: RequestInit }
): Promise<ResultadoFetchCache<T>> {
  const ttlMs = options?.ttlMs ?? 5000;
  const force = Boolean(options?.force);
  const currentFetchRef = typeof globalThis !== 'undefined' ? globalThis.fetch : undefined;

  if (!force) {
    const cached = CACHE.get(key);
    if (cached && cached.fetchRef === currentFetchRef && Date.now() - cached.ts < ttlMs) {
      return cached.result as ResultadoFetchCache<T>;
    }
    const existing = IN_FLIGHT.get(key);
    if (existing && existing.fetchRef === currentFetchRef) {
      return existing.promise as Promise<ResultadoFetchCache<T>>;
    }
  }

  const exec = (async (): Promise<ResultadoFetchCache<T>> => {
    try {
      const res = await fetch(url, { cache: 'no-store', ...(options?.init ?? {}) });
      const data = (await res.json().catch(() => null)) as T | null;
      const result: ResultadoFetchCache<T> = {
        ok: res.ok,
        status: res.status,
        data,
      };
      if (res.ok) {
        CACHE.set(key, {
          ts: Date.now(),
          result: result as ResultadoFetchCache<unknown>,
          fetchRef: currentFetchRef,
        });
      }
      return result;
    } finally {
      const current = IN_FLIGHT.get(key);
      if (current && current.fetchRef === currentFetchRef) {
        IN_FLIGHT.delete(key);
      }
    }
  })();

  if (!force) {
    IN_FLIGHT.set(key, {
      promise: exec as Promise<ResultadoFetchCache<unknown>>,
      fetchRef: currentFetchRef,
    });
  }

  return exec;
}
