/**
 * Cliente de Conexão Relacional PostgreSQL 17 & Persistência Local Atômica em JSON
 * Compatível com Docker local, Supabase e modo nativo Windows (sem Docker).
 */

import { Pool, PoolConfig } from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_EMPRESAS_STORE_REL_PATH = 'data/db/empresas-store.json';

export type ModoPersistenciaAtivo = 'POSTGRES' | 'JSON_FALLBACK' | 'JSON_LOCAL';

export class StoreCorrompidoError extends Error {
  public readonly filePath: string;
  public readonly code: 'JSON_CORROMPIDO' | 'ERRO_LEITURA_STORE';
  public readonly backupPath?: string;
  public readonly cause?: unknown;

  constructor(
    message: string,
    filePath: string,
    code: 'JSON_CORROMPIDO' | 'ERRO_LEITURA_STORE' = 'JSON_CORROMPIDO',
    backupPath?: string,
    cause?: unknown
  ) {
    super(message);
    this.name = 'StoreCorrompidoError';
    this.filePath = filePath;
    this.code = code;
    this.backupPath = backupPath;
    this.cause = cause;
  }
}

async function preservarEmpresasStoreCorrompido(target: string): Promise<string | undefined> {
  const backupPath = `${target}.corrupt-${Date.now()}`;
  try {
    await fs.copyFile(target, backupPath);
    return backupPath;
  } catch {
    return undefined;
  }
}

export interface EmpresasJsonStoreData<TEmpresa = unknown, TPerfil = unknown> {
  version: number;
  updatedAt: string;
  empresas: TEmpresa[];
  perfis: Record<string, TPerfil[]>;
}

export function resolveEmpresasStorePath(customPath?: string): string {
  if (customPath && customPath.trim().length > 0) {
    return path.resolve(customPath);
  }
  const fromEnv = process.env.EMPRESAS_STORE_PATH?.trim();
  if (fromEnv && fromEnv.length > 0) {
    return path.resolve(fromEnv);
  }
  return path.join(process.cwd(), 'data', 'db', 'empresas-store.json');
}

export async function readEmpresasStoreJson<TEmpresa = unknown, TPerfil = unknown>(
  customPath?: string
): Promise<EmpresasJsonStoreData<TEmpresa, TPerfil>> {
  const target = resolveEmpresasStorePath(customPath);
  let raw: string;
  try {
    raw = await fs.readFile(/*turbopackIgnore: true*/ target, 'utf8');
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT') {
      return {
        version: 1,
        updatedAt: new Date().toISOString(),
        empresas: [],
        perfis: {},
      };
    }
    throw new StoreCorrompidoError(
      `Falha ao ler store de empresas (${code || 'IO_ERROR'}) sem wipe silencioso: ${target}`,
      target,
      'ERRO_LEITURA_STORE',
      undefined,
      err
    );
  }

  if (!raw.trim()) {
    const backupPath = await preservarEmpresasStoreCorrompido(target);
    throw new StoreCorrompidoError(
      `Store de empresas JSON truncado/vazio (0 bytes) em ${target}. Escrita bloqueada e backup preservado.`,
      target,
      'JSON_CORROMPIDO',
      backupPath
    );
  }

  try {
    const parsed = JSON.parse(raw) as Partial<EmpresasJsonStoreData<TEmpresa, TPerfil>>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const backupPath = await preservarEmpresasStoreCorrompido(target);
      throw new StoreCorrompidoError(
        `Estrutura JSON inválida no store de empresas ${target}. Backup preservado.`,
        target,
        'JSON_CORROMPIDO',
        backupPath
      );
    }
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      empresas: Array.isArray(parsed.empresas) ? parsed.empresas : [],
      perfis: parsed.perfis && typeof parsed.perfis === 'object' ? parsed.perfis : {},
    };
  } catch (err: unknown) {
    if (err instanceof StoreCorrompidoError) throw err;
    const backupPath = await preservarEmpresasStoreCorrompido(target);
    throw new StoreCorrompidoError(
      `Store de empresas JSON corrompido em ${target}. Escrita bloqueada e backup preservado.`,
      target,
      'JSON_CORROMPIDO',
      backupPath,
      err
    );
  }
}

const empresasWriteQueues = new Map<string, Promise<unknown>>();

function serializarEscritaEmpresasStore<T>(
  target: string,
  fn: () => Promise<T>
): Promise<T> {
  const anterior = empresasWriteQueues.get(target) ?? Promise.resolve();
  const proxima = anterior.catch(() => undefined).then(fn);
  const marcadora = proxima.then(
    () => undefined,
    () => undefined
  );
  empresasWriteQueues.set(target, marcadora);
  return proxima.finally(() => {
    if (empresasWriteQueues.get(target) === marcadora) {
      empresasWriteQueues.delete(target);
    }
  });
}

export async function writeEmpresasStoreJsonAtomic<TEmpresa = unknown, TPerfil = unknown>(
  data: EmpresasJsonStoreData<TEmpresa, TPerfil>,
  customPath?: string
): Promise<string> {
  const target = resolveEmpresasStorePath(customPath);
  return serializarEscritaEmpresasStore(target, async () => {
    const dir = path.dirname(target);
    await fs.mkdir(dir, { recursive: true });

    const payload: EmpresasJsonStoreData<TEmpresa, TPerfil> = {
      version: data.version ?? 1,
      updatedAt: new Date().toISOString(),
      empresas: Array.isArray(data.empresas) ? data.empresas : [],
      perfis: data.perfis || {},
    };

    const jsonContent = JSON.stringify(payload, null, 2);
    const tempPath = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;

    const handle = await fs.open(/*turbopackIgnore: true*/ tempPath, 'w');
    try {
      await handle.writeFile(jsonContent, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }

    try {
      await fs.rename(tempPath, target);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'EPERM' || code === 'EBUSY' || code === 'EEXIST') {
        await fs.copyFile(tempPath, target);
        await fs.unlink(tempPath).catch(() => {});
      } else {
        await fs.unlink(tempPath).catch(() => {});
        throw err;
      }
    }

    return target;
  });
}

let globalPool: Pool | null = null;
let isDatabaseOffline = false;
let lastDbFailureTime = 0;
const DB_OFFLINE_COOLDOWN_MS = 30_000;

export function markDatabaseOffline(): void {
  isDatabaseOffline = true;
  lastDbFailureTime = Date.now();
}

export function resetDatabaseOfflineStatusForTests(): void {
  isDatabaseOffline = false;
  lastDbFailureTime = 0;
}

export function isDatabaseAccessible(): boolean {
  if (!isDatabaseConfigured()) return false;
  if (isDatabaseOffline) {
    if (Date.now() - lastDbFailureTime > DB_OFFLINE_COOLDOWN_MS) {
      isDatabaseOffline = false;
      return true;
    }
    return false;
  }
  return true;
}

export function isDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL?.trim();
  return Boolean(url && url.length > 0);
}

export function getDbPool(): Pool | null {
  if (!isDatabaseConfigured()) {
    return null;
  }

  if (globalPool) {
    return globalPool;
  }

  const connectionString = process.env.DATABASE_URL?.trim() || '';

  const isSupabaseOrSsl =
    connectionString.includes('supabase') ||
    connectionString.includes('sslmode=require') ||
    process.env.DATABASE_SSL === 'true';

  const config: PoolConfig = {
    connectionString,
    max: parseInt(process.env.DATABASE_POOL_MAX || '10', 10),
    idleTimeoutMillis: parseInt(process.env.DATABASE_IDLE_TIMEOUT_MS || '30000', 10),
    connectionTimeoutMillis: parseInt(process.env.DATABASE_CONNECT_TIMEOUT_MS || '1500', 10),
  };

  if (isSupabaseOrSsl) {
    config.ssl = {
      rejectUnauthorized: false,
    };
  }

  globalPool = new Pool(config);

  globalPool.on('error', (err) => {
    console.error('[PostgreSQL Pool Error]', err);
  });

  return globalPool;
}

export interface DatabaseHealthResult {
  connected: boolean;
  versao?: string;
  duracaoMs: number;
  erro?: string;
}

export async function checkDatabaseHealth(): Promise<DatabaseHealthResult> {
  const inicio = Date.now();
  if (!isDatabaseConfigured()) {
    return {
      connected: false,
      duracaoMs: Date.now() - inicio,
      erro: 'DATABASE_URL não configurada (modo In-Memory ativo)',
    };
  }

  if (!isDatabaseAccessible()) {
    return {
      connected: false,
      duracaoMs: Date.now() - inicio,
      erro: 'PostgreSQL em cooldown offline (modo In-Memory ativo)',
    };
  }

  const pool = getDbPool();
  if (!pool) {
    return {
      connected: false,
      duracaoMs: Date.now() - inicio,
      erro: 'Não foi possível inicializar pool PostgreSQL',
    };
  }

  try {
    const client = await pool.connect();
    try {
      const res = await client.query('SELECT version() AS versao, now() AS timestamp_db');
      isDatabaseOffline = false;
      return {
        connected: true,
        versao: res.rows[0]?.versao,
        duracaoMs: Date.now() - inicio,
      };
    } finally {
      client.release();
    }
  } catch (err: unknown) {
    markDatabaseOffline();
    const msg = err instanceof Error ? err.message : String(err);
    return {
      connected: false,
      duracaoMs: Date.now() - inicio,
      erro: msg,
    };
  }
}

export async function closeDbPoolForTests(): Promise<void> {
  if (globalPool) {
    await globalPool.end();
    globalPool = null;
  }
  resetDatabaseOfflineStatusForTests();
}
