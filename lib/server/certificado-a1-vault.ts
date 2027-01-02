/**
 * Cofre Server-Only Cifrado (AES-256-GCM) para Certificados Digitais A1 (.pfx/.p12).
 *
 * Segurança:
 * - Validação real em memória via `tls.createSecureContext` + `Duplex` in-memory + `crypto.X509Certificate`.
 * - Cifra `{ pfxBase64, passphrase }` com AES-256-GCM (IV 12 bytes + authTag 16 bytes).
 * - Chave derivada via SHA-256 de `process.env.CERT_VAULT_MASTER_KEY`; em dev local sem env,
 *   gera uma vez `<vaultDir>/.vault.key` (modo `0o600`, ignorado no git).
 * - Anti-path-traversal estrito em `empresaId`: `/^[a-zA-Z0-9_-]{1,80}$/`.
 * - Escrita atômica (`.tmp` -> rename) e `Buffer.fill(0)` em todos os buffers sensíveis no `finally`.
 * - Nunca grava senha ou PFX em texto claro nem expõe segredos em logs/metadados.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import tls from 'node:tls';
import { Duplex } from 'node:stream';

const DEFAULT_VAULT_DIR = path.resolve(process.cwd(), 'data', 'db', 'certificados');
const EMPRESA_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const vaultLocks = new Map<string, Promise<unknown>>();

function comLockEmpresa<T>(empresaId: string, fn: () => Promise<T>): Promise<T> {
  const anterior = vaultLocks.get(empresaId) ?? Promise.resolve();
  const proximo = anterior.then(fn);
  const cauda = proximo.then(() => undefined, () => undefined);
  const limpador = cauda.finally(() => {
    if (vaultLocks.get(empresaId) === limpador) vaultLocks.delete(empresaId);
  });
  vaultLocks.set(empresaId, limpador);
  return proximo;
}

export function validarOrigemMesmaOrigem(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const oHost = new URL(origin).host.toLowerCase();
    const rHost = (req.headers.get('host') || new URL(req.url).host).toLowerCase();
    return Boolean(oHost && rHost && oHost === rHost);
  } catch {
    return false;
  }
}

export class CertificadoA1Error extends Error {
  statusCode: number;
  codigo: string;
  constructor(message: string, statusCode = 422, codigo = 'CERT_A1_ERRO') {
    super(message);
    this.name = 'CertificadoA1Error';
    this.statusCode = statusCode;
    this.codigo = codigo;
  }
}

export interface MetadadosCertificadoA1 {
  empresaId: string;
  titular: string;
  cnpjCertificado: string | null;
  emissor: string;
  validoDe: string;
  validoAte: string;
  diasRestantes: number;
  serialNumber: string;
  fingerprintSha256: string;
  expirado: boolean;
  venceEmBreve: boolean;
  cnpjCompativelComEmpresa: boolean;
  matrizFilial: boolean;
  origemChaveCriptografia: 'ENV_MASTER_KEY' | 'LOCAL_VAULT_KEY';
  salvoEm: string;
}

interface ArquivoVaultA1 {
  versao: 1;
  algoritmo: 'aes-256-gcm';
  ivHex: string;
  authTagHex: string;
  ciphertextHex: string;
  metadados: MetadadosCertificadoA1;
}

export interface OpcoesVaultA1 {
  vaultDir?: string;
  env?: NodeJS.ProcessEnv;
}

function resolverVaultDir(opcoes?: OpcoesVaultA1): string {
  return path.resolve(opcoes?.vaultDir ?? DEFAULT_VAULT_DIR);
}

function validarEmpresaId(empresaId: string): string {
  const id = String(empresaId ?? '').trim();
  if (!EMPRESA_ID_RE.test(id)) {
    throw new CertificadoA1Error(
      'ID de empresa inválido (proteção anti-path-traversal).',
      400,
      'EMPRESA_ID_INVALIDO'
    );
  }
  return id;
}

export function validarEmpresaIdVault(empresaId: string): string {
  return validarEmpresaId(empresaId);
}

function resolverArquivoVault(empresaId: string, opcoes?: OpcoesVaultA1): { dir: string; filePath: string } {
  const id = validarEmpresaId(empresaId);
  const dir = resolverVaultDir(opcoes);
  const filePath = path.resolve(dir, `${id}.vault.json`);
  if (!filePath.startsWith(dir + path.sep)) {
    throw new CertificadoA1Error('Caminho de cofre inválido (anti-path-traversal).', 400, 'PATH_TRAVERSAL');
  }
  return { dir, filePath };
}

async function lerChaveLocal(keyFile: string): Promise<Buffer> {
  const raw = (await fs.readFile(keyFile, 'utf8')).trim();
  if (!/^[0-9a-f]{64}$/i.test(raw)) {
    throw new CertificadoA1Error('Arquivo de chave local do cofre (.vault.key) está corrompido.', 500, 'VAULT_KEY_INVALID');
  }
  return Buffer.from(raw, 'hex');
}

async function obterChaveMestra(opcoes?: OpcoesVaultA1): Promise<{ key: Buffer; origem: 'ENV_MASTER_KEY' | 'LOCAL_VAULT_KEY' }> {
  const env = opcoes?.env ?? process.env;
  const master = env.CERT_VAULT_MASTER_KEY?.trim();
  if (master) {
    return {
      key: crypto.createHash('sha256').update(master, 'utf8').digest(),
      origem: 'ENV_MASTER_KEY',
    };
  }
  const dir = resolverVaultDir(opcoes);
  await fs.mkdir(dir, { recursive: true });
  const keyFile = path.join(dir, '.vault.key');
  try {
    return { key: await lerChaveLocal(keyFile), origem: 'LOCAL_VAULT_KEY' };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
  }
  const nova = crypto.randomBytes(32);
  try {
    await fs.writeFile(keyFile, nova.toString('hex'), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return { key: nova, origem: 'LOCAL_VAULT_KEY' };
  } catch (err) {
    nova.fill(0);
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      return { key: await lerChaveLocal(keyFile), origem: 'LOCAL_VAULT_KEY' };
    }
    throw err;
  }
}

function extrairCnpjDoCertificado(x509: crypto.X509Certificate): string | null {
  // 1) Padrão ICP-Brasil mais comum: CN=RAZAO SOCIAL:14DIGITOS
  const cnMatch = /CN=[^,\n]*?:(\d{14})(?![\d])/i.exec(x509.subject);
  if (cnMatch) return cnMatch[1];
  // 2) Subject Alternative Name ou outros atributos textuais contendo 14 dígitos após ':' ou OID 2.16.76.1.3.3
  const san = x509.subjectAltName || '';
  const sanMatch = /(?:2\.16\.76\.1\.3\.3|CNPJ|othername)[^0-9]{0,20}(\d{14})/i.exec(san);
  if (sanMatch) return sanMatch[1];
  // 3) Varredura segura nos bytes DER procurando OID ICP-Brasil 2.16.76.1.3.3 (06 05 60 4C 01 03 03)
  const oidBytes = Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x03]);
  const raw = x509.raw;
  const idx = raw.indexOf(oidBytes);
  if (idx >= 0) {
    const janela = raw.subarray(idx + oidBytes.length, Math.min(raw.length, idx + oidBytes.length + 40)).toString('ascii');
    const cnpjDer = /(\d{14})/.exec(janela);
    if (cnpjDer) return cnpjDer[1];
  }
  return null;
}

function extrairCn(dn: string): string {
  const m = /CN=([^,\n]+)/i.exec(dn);
  return m ? m[1].trim() : dn.trim();
}

async function extrairX509DePkcs12(pfxBuffer: Buffer, passphrase: string): Promise<crypto.X509Certificate> {
  if (!pfxBuffer || pfxBuffer.length === 0) {
    throw new CertificadoA1Error('Arquivo .pfx/.p12 vazio.', 422, 'PFX_VAZIO');
  }
  if (!passphrase) {
    throw new CertificadoA1Error('Informe a senha do certificado digital A1.', 422, 'SENHA_AUSENTE');
  }
  let secureContext: tls.SecureContext;
  try {
    secureContext = tls.createSecureContext({ pfx: pfxBuffer, passphrase });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/mac verify failure|bad decrypt|invalid password|pkcs12/i.test(msg)) {
      throw new CertificadoA1Error('Senha do certificado digital A1 inválida ou arquivo .pfx corrompido.', 422, 'SENHA_OU_PFX_INVALIDO');
    }
    throw new CertificadoA1Error('Não foi possível abrir o certificado PKCS#12 fornecido.', 422, 'PFX_INVALIDO');
  }

  // Handshake TLS 100% em memória (zero porta de rede aberta) para extrair o certificado folha DER
  return new Promise<crypto.X509Certificate>((resolve, reject) => {
    let finalizado = false;
    const done = (fn: () => void) => {
      if (finalizado) return;
      finalizado = true;
      fn();
    };
    let srvRaw: Duplex;
    let cliRaw: Duplex;
    srvRaw = new Duplex({
      read() {},
      write(chunk, _enc, cb) { cliRaw.push(chunk); cb(); },
    });
    cliRaw = new Duplex({
      read() {},
      write(chunk, _enc, cb) { srvRaw.push(chunk); cb(); },
    });
    const srv = new tls.TLSSocket(srvRaw, { isServer: true, secureContext });
    const cli = tls.connect({ socket: cliRaw, rejectUnauthorized: false });
    const timer = setTimeout(() => {
      cli.destroy(); srv.destroy();
      done(() => reject(new CertificadoA1Error('Tempo limite ao ler metadados X.509 do certificado.', 422, 'X509_TIMEOUT')));
    }, 5_000);
    const fail = () => {
      clearTimeout(timer); cli.destroy(); srv.destroy();
      done(() => reject(new CertificadoA1Error('Falha ao inspecionar o certificado X.509 do arquivo .pfx.', 422, 'X509_ERRO')));
    };
    srv.on('error', fail);
    cli.on('error', fail);
    cli.on('secureConnect', () => {
      clearTimeout(timer);
      try {
        const peer = cli.getPeerCertificate(false);
        if (!peer?.raw || peer.raw.length === 0) {
          fail();
          return;
        }
        const x509 = new crypto.X509Certificate(peer.raw);
        cli.destroy(); srv.destroy();
        done(() => resolve(x509));
      } catch {
        fail();
      }
    });
  });
}

export async function salvarValidarCertificadoA1(
  params: {
    empresaId: string;
    empresaCnpj: string;
    pfxBuffer: Buffer;
    passphrase: string;
    permitirMatrizFilial?: boolean;
  },
  opcoes?: OpcoesVaultA1
): Promise<MetadadosCertificadoA1> {
  const { dir, filePath } = resolverArquivoVault(params.empresaId, opcoes);
  return comLockEmpresa(params.empresaId, async () => {
  const cnpjEmp = String(params.empresaCnpj ?? '').replace(/\D/g, '');
  let keyBuf: Buffer | null = null;
  let plainBuf: Buffer | null = null;
  let tmpPath = '';
  try {
    const x509 = await extrairX509DePkcs12(params.pfxBuffer, params.passphrase);
    const cnpjCert = extrairCnpjDoCertificado(x509);
    const validoDeDate = new Date(x509.validFrom);
    const validoAteDate = new Date(x509.validTo);
    const agoraMs = Date.now();
    const diasRestantes = Math.ceil((validoAteDate.getTime() - agoraMs) / 86_400_000);
    const expirado = diasRestantes <= 0;

    if (validoDeDate.getTime() > agoraMs) {
      throw new CertificadoA1Error(
        `Certificado digital A1 ainda não entrou em vigência (válido a partir de ${validoDeDate.toISOString().slice(0, 10)}).`,
        422,
        'CERT_NAO_VIGENTE'
      );
    }
    if (expirado) {
      throw new CertificadoA1Error(
        `Certificado digital A1 expirado em ${validoAteDate.toISOString().slice(0, 10)}.`,
        422,
        'CERT_EXPIRADO'
      );
    }

    if (cnpjEmp.length === 14 && !cnpjCert) {
      throw new CertificadoA1Error(
        'Não foi possível identificar o CNPJ (e-CNPJ) no certificado enviado. Certificados e-CPF ou sem OID 2.16.76.1.3.3/CN:CNPJ são bloqueados.',
        422,
        'CNPJ_NAO_IDENTIFICADO'
      );
    }

    const cnpjCompativel = Boolean(cnpjCert && cnpjEmp && cnpjCert === cnpjEmp);
    const matrizFilial = Boolean(
      cnpjCert && cnpjEmp.length === 14 && cnpjCert !== cnpjEmp && cnpjCert.slice(0, 8) === cnpjEmp.slice(0, 8)
    );
    if (cnpjEmp.length === 14 && cnpjCert && !cnpjCompativel) {
      if (!matrizFilial) {
        throw new CertificadoA1Error(
          `CNPJ do certificado (${cnpjCert}) incompatível com o CNPJ da empresa (${cnpjEmp}).`,
          422,
          'CNPJ_INCOMPATIVEL'
        );
      }
      if (!params.permitirMatrizFilial) {
        throw new CertificadoA1Error(
          `Certificado pertence a matriz/filial (${cnpjCert}) diferente do estabelecimento (${cnpjEmp}). Marque a confirmação de matriz/filial para salvar.`,
          422,
          'MATRIZ_FILIAL_NAO_CONFIRMADO'
        );
      }
    }

    const { key, origem } = await obterChaveMestra(opcoes);
    keyBuf = key;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
    cipher.setAAD(Buffer.from(params.empresaId, 'utf8'));
    plainBuf = Buffer.from(
      JSON.stringify({ pfxBase64: params.pfxBuffer.toString('base64'), passphrase: params.passphrase }),
      'utf8'
    );
    const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const metadados: MetadadosCertificadoA1 = {
      empresaId: params.empresaId,
      titular: extrairCn(x509.subject),
      cnpjCertificado: cnpjCert,
      emissor: extrairCn(x509.issuer),
      validoDe: validoDeDate.toISOString(),
      validoAte: validoAteDate.toISOString(),
      diasRestantes,
      serialNumber: x509.serialNumber,
      fingerprintSha256: x509.fingerprint256,
      expirado: false,
      venceEmBreve: diasRestantes <= 30,
      cnpjCompativelComEmpresa: cnpjCompativel,
      matrizFilial,
      origemChaveCriptografia: origem,
      salvoEm: new Date().toISOString(),
    };

    const envelope: ArquivoVaultA1 = {
      versao: 1,
      algoritmo: 'aes-256-gcm',
      ivHex: iv.toString('hex'),
      authTagHex: authTag.toString('hex'),
      ciphertextHex: ciphertext.toString('hex'),
      metadados,
    };

    await fs.mkdir(dir, { recursive: true });
    tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const fh = await fs.open(tmpPath, 'w', 0o600);
    try {
      await fh.writeFile(JSON.stringify(envelope, null, 2), 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.rename(tmpPath, filePath);
    tmpPath = '';
    return metadados;
  } finally {
    if (tmpPath) await fs.unlink(tmpPath).catch(() => undefined);
    params.pfxBuffer.fill(0);
    if (plainBuf) plainBuf.fill(0);
    if (keyBuf) keyBuf.fill(0);
  }
  });
}

export async function obterMetadadosCertificadoA1(
  empresaId: string,
  opcoes?: OpcoesVaultA1
): Promise<MetadadosCertificadoA1 | null> {
  const { filePath } = resolverArquivoVault(empresaId, opcoes);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as ArquivoVaultA1;
    if (!parsed?.metadados) return null;
    const diasRestantes = Math.ceil((new Date(parsed.metadados.validoAte).getTime() - Date.now()) / 86_400_000);
    return {
      ...parsed.metadados,
      diasRestantes,
      expirado: diasRestantes <= 0,
      venceEmBreve: diasRestantes > 0 && diasRestantes <= 30,
    };
  } catch {
    return null;
  }
}

export async function obterCredenciaisCertificadoA1ParaUso(
  empresaId: string,
  opcoes?: OpcoesVaultA1
): Promise<{ pfxBuffer: Buffer; passphrase: string; metadados: MetadadosCertificadoA1 } | null> {
  const { filePath } = resolverArquivoVault(empresaId, opcoes);
  let keyBuf: Buffer | null = null;
  let plainBuf: Buffer | null = null;
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as ArquivoVaultA1;
    const { key } = await obterChaveMestra(opcoes);
    keyBuf = key;
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, Buffer.from(parsed.ivHex, 'hex'));
    decipher.setAAD(Buffer.from(empresaId, 'utf8'));
    decipher.setAuthTag(Buffer.from(parsed.authTagHex, 'hex'));
    plainBuf = Buffer.concat([decipher.update(Buffer.from(parsed.ciphertextHex, 'hex')), decipher.final()]);
    const secret = JSON.parse(plainBuf.toString('utf8')) as { pfxBase64: string; passphrase: string };
    return {
      pfxBuffer: Buffer.from(secret.pfxBase64, 'base64'),
      passphrase: secret.passphrase,
      metadados: parsed.metadados,
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw new CertificadoA1Error('Falha ao decifrar certificado A1 do cofre.', 500, 'VAULT_DECRYPT_ERROR');
  } finally {
    if (plainBuf) plainBuf.fill(0);
    if (keyBuf) keyBuf.fill(0);
  }
}

export async function removerCertificadoA1(empresaId: string, opcoes?: OpcoesVaultA1): Promise<boolean> {
  const { filePath } = resolverArquivoVault(empresaId, opcoes);
  return comLockEmpresa(empresaId, async () => {
    try {
      await fs.unlink(filePath);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
      throw err;
    }
  });
}
