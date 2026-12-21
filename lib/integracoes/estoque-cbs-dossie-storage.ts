/**
 * Armazenamento WORM Local (Write-Once-Read-Many) para Dossiês Digitais
 * de Crédito Presumido de CBS sobre Estoque de Abertura (v2.0).
 *
 * Isolado em `lib/integracoes/*` (server-only) preservando a fronteira DEP-1.
 * Garantias de segurança:
 *  - Validação estrita de `cnpj` (14 chars alfanuméricos) e `loteId` (UUID v4)
 *  - Verificação de contenção via `path.resolve` (zero path traversal)
 *  - Escrita exclusiva com `{ flag: 'wx' }` + `chmod 0o444` nos artefatos finalizados
 *  - Recusa explícita (`DossieWormJaExisteError`) para impedir sobrescrita de hash já gravado
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { normalizarCnpjAlfanumerico } from '../types/credito-estoque';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CNPJ_REGEX = /^[A-Z0-9]{14}$/;
const SHA256_REGEX = /^[0-9a-f]{64}$/i;

export class DossieWormJaExisteError extends Error {
  public readonly codigo = 'DOSSIE_WORM_JA_EXISTE';

  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'DossieWormJaExisteError';
  }
}

export class DossiePathInvalidoError extends Error {
  public readonly codigo = 'DOSSIE_PATH_INVALIDO';

  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'DossiePathInvalidoError';
  }
}

export interface SalvarDossieWormInput {
  cnpj: string;
  loteId: string;
  contentHashSha256: string;
  zipBuffer: Buffer;
  zipSha256: string;
  manifesto: Record<string, unknown>;
  hashesSha256Txt: string;
}

export interface DossieWormMetadata {
  cnpj: string;
  loteId: string;
  hash8: string;
  contentHashSha256: string;
  zipSha256: string;
  nomeArquivoZip: string;
  caminhoRelativoZip: string;
  caminhoAbsolutoZip: string;
  tamanhoBytes: number;
  criadoEm: string;
}

export interface DossieWormLeitura {
  metadata: DossieWormMetadata;
  zipBuffer: Buffer;
  manifestoJson: string | null;
  hashesSha256Txt: string | null;
}

export interface EstoqueDossieStorageAdapter {
  salvarDossieWorm(input: SalvarDossieWormInput): Promise<DossieWormMetadata>;
  obterDossieWorm(
    cnpj: string,
    loteId: string,
    hashSha256?: string
  ): Promise<DossieWormLeitura | null>;
  listarDossiesLote(cnpj: string, loteId: string): Promise<DossieWormMetadata[]>;
}

function validarCnpjELote(cnpj: string, loteId: string): { cnpjNorm: string; loteNorm: string } {
  let cnpjNorm = '';
  try {
    cnpjNorm = normalizarCnpjAlfanumerico(String(cnpj ?? ''));
  } catch {
    throw new DossiePathInvalidoError('CNPJ inválido para armazenamento de dossiê WORM.');
  }
  if (!CNPJ_REGEX.test(cnpjNorm)) {
    throw new DossiePathInvalidoError('CNPJ inválido para armazenamento de dossiê WORM.');
  }
  const loteNorm = String(loteId ?? '').trim().toLowerCase();
  if (!UUID_REGEX.test(loteNorm)) {
    throw new DossiePathInvalidoError('Identificador de lote inválido (UUID obrigatório).');
  }
  return { cnpjNorm, loteNorm };
}

function verificarContencaoPath(baseDir: string, alvo: string): string {
  const baseResolvido = resolve(baseDir);
  const alvoResolvido = resolve(alvo);
  const prefixo = baseResolvido.endsWith(sep) ? baseResolvido : `${baseResolvido}${sep}`;
  if (alvoResolvido !== baseResolvido && !alvoResolvido.startsWith(prefixo)) {
    throw new DossiePathInvalidoError('Tentativa de path traversal bloqueada pelo storage WORM.');
  }
  return alvoResolvido;
}

export class LocalWormEstoqueDossieStorage implements EstoqueDossieStorageAdapter {
  public readonly baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = resolve(baseDir ?? join(process.cwd(), 'data', 'dossies-estoque'));
  }

  private resolverDirLote(cnpj: string, loteId: string): {
    cnpjNorm: string;
    loteNorm: string;
    dirLote: string;
  } {
    const { cnpjNorm, loteNorm } = validarCnpjELote(cnpj, loteId);
    const dirLote = verificarContencaoPath(this.baseDir, join(this.baseDir, cnpjNorm, loteNorm));
    return { cnpjNorm, loteNorm, dirLote };
  }

  async salvarDossieWorm(input: SalvarDossieWormInput): Promise<DossieWormMetadata> {
    const { cnpjNorm, loteNorm, dirLote } = this.resolverDirLote(input.cnpj, input.loteId);

    const hashNorm = String(input.contentHashSha256 || input.zipSha256 || '').trim().toLowerCase();
    if (!SHA256_REGEX.test(hashNorm)) {
      throw new DossiePathInvalidoError('Hash SHA-256 inválido para gravação WORM.');
    }
    const zipHashNorm = String(input.zipSha256 ?? '').trim().toLowerCase();
    if (!SHA256_REGEX.test(zipHashNorm)) {
      throw new DossiePathInvalidoError('SHA-256 do arquivo ZIP inválido.');
    }

    const hash8 = hashNorm.slice(0, 8);
    const nomeArquivoZip = `DOSSIE_CBS_ESTOQUE_2026_${cnpjNorm}_${hash8}.zip`;
    const caminhoZip = verificarContencaoPath(this.baseDir, join(dirLote, nomeArquivoZip));

    await mkdir(dirLote, { recursive: true });

    if (existsSync(caminhoZip)) {
      throw new DossieWormJaExisteError(
        `Dossiê WORM '${nomeArquivoZip}' já finalizado para este hash (${hash8}). Sobrescrita bloqueada.`
      );
    }

    // Grava o ZIP exclusivamente (flag 'wx') e aplica somente leitura
    await writeFile(caminhoZip, input.zipBuffer, { flag: 'wx' });
    await chmod(caminhoZip, 0o444);

    const caminhoManifesto = verificarContencaoPath(this.baseDir, join(dirLote, 'manifesto.json'));
    const caminhoHashes = verificarContencaoPath(this.baseDir, join(dirLote, 'hashes_sha256.txt'));

    const manifestoStr = `${JSON.stringify(input.manifesto, null, 2)}\n`;

    // Preserva integridade de hashes_sha256.txt com o manifesto original e evita conflito entre versões
    const alvoManifesto = existsSync(caminhoManifesto)
      ? verificarContencaoPath(this.baseDir, join(dirLote, `manifesto_${hash8}.json`))
      : caminhoManifesto;
    const alvoHashes = existsSync(caminhoHashes)
      ? verificarContencaoPath(this.baseDir, join(dirLote, `hashes_sha256_${hash8}.txt`))
      : caminhoHashes;

    await writeFile(alvoManifesto, manifestoStr, { encoding: 'utf8', flag: 'wx' });
    await chmod(alvoManifesto, 0o444);

    await writeFile(alvoHashes, input.hashesSha256Txt, { encoding: 'utf8', flag: 'wx' });
    await chmod(alvoHashes, 0o444);

    const relZip = relative(process.cwd(), caminhoZip).replace(/\\/g, '/');

    return {
      cnpj: cnpjNorm,
      loteId: loteNorm,
      hash8,
      contentHashSha256: hashNorm,
      zipSha256: zipHashNorm,
      nomeArquivoZip,
      caminhoRelativoZip: relZip.startsWith('..') ? `data/dossies-estoque/${cnpjNorm}/${loteNorm}/${nomeArquivoZip}` : relZip,
      caminhoAbsolutoZip: caminhoZip,
      tamanhoBytes: input.zipBuffer.length,
      criadoEm: new Date().toISOString(),
    };
  }

  public verificarExistenciaPorHash(cnpj: string, loteId: string, contentHashSha256: string): boolean {
    const { cnpjNorm, dirLote } = this.resolverDirLote(cnpj, loteId);
    const hashNorm = String(contentHashSha256 ?? '').trim().toLowerCase();
    if (!SHA256_REGEX.test(hashNorm)) {
      throw new DossiePathInvalidoError('Hash SHA-256 inválido para verificação WORM.');
    }
    const nomeArquivoZip = `DOSSIE_CBS_ESTOQUE_2026_${cnpjNorm}_${hashNorm.slice(0, 8)}.zip`;
    const caminhoZip = verificarContencaoPath(this.baseDir, join(dirLote, nomeArquivoZip));
    return existsSync(caminhoZip);
  }

  async listarDossiesLote(cnpj: string, loteId: string): Promise<DossieWormMetadata[]> {
    const { cnpjNorm, loteNorm, dirLote } = this.resolverDirLote(cnpj, loteId);
    if (!existsSync(dirLote)) return [];

    const entries = await readdir(dirLote);
    const zips = entries
      .filter((name) => /^DOSSIE_CBS_ESTOQUE_2026_[A-Z0-9]{14}_[0-9a-f]{8}\.zip$/i.test(name))
      .sort();

    const resultado: DossieWormMetadata[] = [];
    for (const nomeZip of zips) {
      const caminhoZip = verificarContencaoPath(this.baseDir, join(dirLote, nomeZip));
      const st = await stat(caminhoZip);
      const matchHash = /_([0-9a-f]{8})\.zip$/i.exec(nomeZip);
      const hash8 = matchHash ? matchHash[1].toLowerCase() : '';

      const caminhoManifesto = existsSync(join(dirLote, `manifesto_${hash8}.json`))
        ? verificarContencaoPath(this.baseDir, join(dirLote, `manifesto_${hash8}.json`))
        : verificarContencaoPath(this.baseDir, join(dirLote, 'manifesto.json'));

      let contentHashSha256 = hash8;
      let zipSha256 = '';
      if (existsSync(caminhoManifesto)) {
        try {
          const parsed = JSON.parse(await readFile(caminhoManifesto, 'utf8')) as Record<string, unknown>;
          if (typeof parsed.content_hash_sha256 === 'string') {
            contentHashSha256 = parsed.content_hash_sha256;
          }
          if (typeof parsed.zip_sha256 === 'string') {
            zipSha256 = parsed.zip_sha256;
          }
        } catch {
          /* mantém fallback */
        }
      }

      const relZip = relative(process.cwd(), caminhoZip).replace(/\\/g, '/');

      resultado.push({
        cnpj: cnpjNorm,
        loteId: loteNorm,
        hash8,
        contentHashSha256,
        zipSha256,
        nomeArquivoZip: nomeZip,
        caminhoRelativoZip: relZip.startsWith('..') ? `data/dossies-estoque/${cnpjNorm}/${loteNorm}/${nomeZip}` : relZip,
        caminhoAbsolutoZip: caminhoZip,
        tamanhoBytes: st.size,
        criadoEm: st.mtime.toISOString(),
      });
    }

    return resultado.sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
  }

  async obterDossieWorm(
    cnpj: string,
    loteId: string,
    hashSha256?: string
  ): Promise<DossieWormLeitura | null> {
    const lista = await this.listarDossiesLote(cnpj, loteId);
    if (lista.length === 0) return null;

    let alvo = lista[0];
    if (hashSha256) {
      const hClean = String(hashSha256).trim().toLowerCase();
      if (!/^[0-9a-f]{8,64}$/i.test(hClean)) {
        throw new DossiePathInvalidoError('Filtro de hash inválido para recuperação do dossiê.');
      }
      const encontrado = lista.find((m) =>
        hClean.length === 8
          ? m.hash8 === hClean
          : m.contentHashSha256.toLowerCase().startsWith(hClean)
      );
      if (!encontrado) return null;
      alvo = encontrado;
    }

    const zipBuffer = await readFile(alvo.caminhoAbsolutoZip);
    if (alvo.zipSha256 && SHA256_REGEX.test(alvo.zipSha256)) {
      const zipShaAtual = createHash('sha256').update(zipBuffer).digest('hex');
      if (zipShaAtual !== alvo.zipSha256.toLowerCase()) {
        throw new DossiePathInvalidoError('Integridade do dossiê WORM corrompida na leitura em disco.');
      }
    }
    const { dirLote } = this.resolverDirLote(cnpj, loteId);

    const manPath = existsSync(join(dirLote, `manifesto_${alvo.hash8}.json`))
      ? verificarContencaoPath(this.baseDir, join(dirLote, `manifesto_${alvo.hash8}.json`))
      : verificarContencaoPath(this.baseDir, join(dirLote, 'manifesto.json'));

    const hashPath = existsSync(join(dirLote, `hashes_sha256_${alvo.hash8}.txt`))
      ? verificarContencaoPath(this.baseDir, join(dirLote, `hashes_sha256_${alvo.hash8}.txt`))
      : verificarContencaoPath(this.baseDir, join(dirLote, 'hashes_sha256.txt'));

    const manifestoJson = existsSync(manPath) ? await readFile(manPath, 'utf8') : null;
    const hashesSha256Txt = existsSync(hashPath) ? await readFile(hashPath, 'utf8') : null;

    return {
      metadata: alvo,
      zipBuffer,
      manifestoJson,
      hashesSha256Txt,
    };
  }
}

export const defaultEstoqueDossieStorage = new LocalWormEstoqueDossieStorage();
