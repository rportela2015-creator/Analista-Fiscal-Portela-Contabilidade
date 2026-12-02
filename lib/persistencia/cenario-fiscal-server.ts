/**
 * Store Atômico Server-Side para Cenário Fiscal Persistido por Empresa (Etapa M1).
 * Escrita atômica (.tmp-<pid>-<ts>-<rand> -> rename) com fila serializada por caminho.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CenarioFiscalEmpresaInputSchema,
  type CenarioFiscalEmpresaInput,
  type CenarioFiscalEmpresaPersistido,
} from '../types/persistencia-fiscal';

export interface StoreCenariosFiscaisData {
  version: number;
  updatedAt: string;
  cenarios: Record<string, CenarioFiscalEmpresaPersistido>;
}

export interface StorePathOptions {
  baseDir?: string;
  filePath?: string;
}

const FILAS_ESCRITA = new Map<string, Promise<unknown>>();

export function serializarEscritaArquivo<T>(
  target: string,
  fn: () => Promise<T>
): Promise<T> {
  const anterior = FILAS_ESCRITA.get(target) ?? Promise.resolve();
  const proxima = anterior.catch(() => undefined).then(fn);
  const marcadora = proxima.then(
    () => undefined,
    () => undefined
  );
  FILAS_ESCRITA.set(target, marcadora);
  return proxima.finally(() => {
    if (FILAS_ESCRITA.get(target) === marcadora) {
      FILAS_ESCRITA.delete(target);
    }
  });
}

export async function lerJsonStoreSeguro<T>(
  target: string,
  criarVazio: () => T
): Promise<T> {
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ target, 'utf8');
    if (!raw.trim()) return criarVazio();
    const parsed = JSON.parse(raw) as T;
    return parsed && typeof parsed === 'object' ? parsed : criarVazio();
  } catch {
    return criarVazio();
  }
}

export async function escreverJsonStoreAtomico<T>(
  target: string,
  payload: T
): Promise<string> {
  const dir = path.dirname(target);
  await fs.mkdir(dir, { recursive: true });

  const jsonContent = JSON.stringify(payload, null, 2);
  const tempPath = `${target}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  try {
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
        throw err;
      }
    }
  } catch (err) {
    await fs.unlink(tempPath).catch(() => {});
    throw err;
  }

  return target;
}

export function resolveCenarioFiscalStorePath(opts?: StorePathOptions): string {
  if (opts?.filePath && opts.filePath.trim()) {
    return path.resolve(opts.filePath.trim());
  }
  if (opts?.baseDir && opts.baseDir.trim()) {
    return path.join(path.resolve(opts.baseDir.trim()), 'cenarios-fiscais-store.json');
  }
  const envPath = process.env.CENARIOS_FISCAIS_STORE_PATH?.trim();
  if (envPath) return path.resolve(envPath);
  const envDir = process.env.CENARIOS_FISCAIS_STORE_DIR?.trim();
  if (envDir) return path.join(path.resolve(envDir), 'cenarios-fiscais-store.json');
  return path.join(process.cwd(), 'data', 'db', 'cenarios-fiscais-store.json');
}

function storeVazioCenarios(): StoreCenariosFiscaisData {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    cenarios: {},
  };
}

export async function lerStoreCenariosFiscais(
  opts?: StorePathOptions
): Promise<StoreCenariosFiscaisData> {
  const target = resolveCenarioFiscalStorePath(opts);
  const data = await lerJsonStoreSeguro<Partial<StoreCenariosFiscaisData>>(
    target,
    storeVazioCenarios
  );
  return {
    version: typeof data.version === 'number' ? data.version : 1,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
    cenarios:
      data.cenarios && typeof data.cenarios === 'object' && !Array.isArray(data.cenarios)
        ? data.cenarios
        : {},
  };
}

export async function obterCenarioFiscalEmpresa(
  empresaId: string,
  opts?: StorePathOptions
): Promise<CenarioFiscalEmpresaPersistido | null> {
  const id = String(empresaId || '').trim();
  if (!id) return null;
  const store = await lerStoreCenariosFiscais(opts);
  return Object.hasOwn(store.cenarios, id) ? store.cenarios[id] : null;
}

export async function salvarCenarioFiscalEmpresa(
  rawInput: CenarioFiscalEmpresaInput,
  opts?: StorePathOptions
): Promise<CenarioFiscalEmpresaPersistido> {
  const parsed = CenarioFiscalEmpresaInputSchema.parse(rawInput);
  const target = resolveCenarioFiscalStorePath(opts);

  return serializarEscritaArquivo(target, async () => {
    const store = await lerStoreCenariosFiscais(opts);
    const agora = new Date().toISOString();
    const registro: CenarioFiscalEmpresaPersistido = {
      empresaId: parsed.empresaId,
      regimeTributario: parsed.regimeTributario,
      anoCalendario: parsed.anoCalendario,
      ufOrigem: parsed.ufOrigem,
      ufDestino: parsed.ufDestino,
      margemLiquidaPretendidaPct: parsed.margemLiquidaPretendidaPct,
      despesasComerciaisVariaveisPct: parsed.despesasComerciaisVariaveisPct,
      rbt12: parsed.rbt12,
      simularDocumentoInidoneo: parsed.simularDocumentoInidoneo,
      aplicarConsultaSefaPr48_2026: parsed.aplicarConsultaSefaPr48_2026,
      atualizadoEm: parsed.atualizadoEm || agora,
    };

    const nextStore: StoreCenariosFiscaisData = {
      version: store.version || 1,
      updatedAt: agora,
      cenarios: {
        ...store.cenarios,
        [registro.empresaId]: registro,
      },
    };

    await escreverJsonStoreAtomico(target, nextStore);
    return registro;
  });
}

export async function removerCenarioFiscalEmpresa(
  empresaId: string,
  opts?: StorePathOptions
): Promise<boolean> {
  const id = String(empresaId || '').trim();
  if (!id) return false;
  const target = resolveCenarioFiscalStorePath(opts);

  return serializarEscritaArquivo(target, async () => {
    const store = await lerStoreCenariosFiscais(opts);
    if (!Object.hasOwn(store.cenarios, id)) return false;

    const rest = { ...store.cenarios };
    delete rest[id];

    await escreverJsonStoreAtomico(target, {
      version: store.version || 1,
      updatedAt: new Date().toISOString(),
      cenarios: rest,
    });
    return true;
  });
}
