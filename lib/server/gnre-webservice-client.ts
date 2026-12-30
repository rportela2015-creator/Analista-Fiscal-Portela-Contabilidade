/**
 * Cliente server-only HTTPS/mTLS para WebService GNRE v2.00 (SOAP 1.2).
 *
 * Segurança:
 * - Allowlist estrita anti-SSRF (somente os 6 endpoints oficiais fixos da SEFAZ/PE).
 * - Produção exige `ENABLE_GNRE_PRODUCAO === 'true'`.
 * - Certificado A1 (`.pfx`/`.p12`) apenas em memória; `Buffer.fill(0)` + `agent.destroy()` no `finally`.
 * - Nunca grava `.pfx` ou senha em disco/logs e sanitiza qualquer erro retornado.
 */

import crypto from 'node:crypto';
import https from 'node:https';
import fs from 'node:fs/promises';
import {
  obterCredenciaisCertificadoA1ParaUso,
  obterMetadadosCertificadoA1,
} from './certificado-a1-vault';
import {
  montarXmlConsConfigUfGnre,
  montarXmlConsResultadoLoteGnre,
  montarXmlLoteGnre,
  parsearRetornoConfigUfGnre,
  parsearRetornoRecepcaoLoteGnre,
  parsearRetornoResultadoLoteGnre,
  type AmbienteGnre,
  type ParamsConfigUfGnre,
  type ParamsConsResultadoLoteGnre,
  type ParamsLoteGnre,
  type RetornoConfigUfGnre,
  type RetornoRecepcaoLoteGnre,
  type RetornoResultadoLoteGnre,
} from '../fiscal/gnre-xml-builder';

export type ServicoGnreWs = 'configUf' | 'loteRecepcao' | 'resultadoLote';

export const GNRE_ENDPOINTS_ALLOWLIST: Record<AmbienteGnre, Record<ServicoGnreWs, string>> = {
  homologacao: {
    configUf: 'https://www.testegnre.pe.gov.br/gnreWS/services/GnreConfigUF',
    loteRecepcao: 'https://www.testegnre.pe.gov.br/gnreWS/services/GnreLoteRecepcao',
    resultadoLote: 'https://www.testegnre.pe.gov.br/gnreWS/services/GnreResultadoLote',
  },
  producao: {
    configUf: 'https://www.gnre.pe.gov.br/gnreWS/services/GnreConfigUF',
    loteRecepcao: 'https://www.gnre.pe.gov.br/gnreWS/services/GnreLoteRecepcao',
    resultadoLote: 'https://www.gnre.pe.gov.br/gnreWS/services/GnreResultadoLote',
  },
};

const SOAP_ACTIONS: Record<ServicoGnreWs, string> = {
  configUf: 'http://www.gnre.pe.gov.br/webservice/GnreConfigUF/consultar',
  loteRecepcao: 'http://www.gnre.pe.gov.br/webservice/GnreLoteRecepcao/processar',
  resultadoLote: 'http://www.gnre.pe.gov.br/webservice/GnreResultadoLote/consultar',
};

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export interface CredencialCertificadoA1 {
  pfxBuffer?: Buffer;
  passphrase?: string;
  empresaId?: string;
}

export interface TransportGnreArgs {
  url: string;
  soapXml: string;
  soapAction: string;
  pfxBuffer: Buffer;
  passphrase: string;
  timeoutMs: number;
}

export interface OpcoesExecucaoGnre {
  env?: NodeJS.ProcessEnv;
  transport?: (args: TransportGnreArgs) => Promise<string>;
}

export class GnreClientError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'GnreClientError';
    this.statusCode = statusCode;
  }
}

export function obterStatusGnreServidor(env: NodeJS.ProcessEnv = process.env): {
  certificadoEnvConfigurado: boolean;
  producaoHabilitada: boolean;
  ambientePadrao: AmbienteGnre;
  exigeTokenApi: boolean;
} {
  const temPfx = Boolean(env.GNRE_CERT_PFX_PATH || env.GNRE_CERT_PFX_BASE64);
  const temSenha = Boolean(env.GNRE_CERT_PASSWORD);
  const producaoHabilitada = env.ENABLE_GNRE_PRODUCAO === 'true';
  return {
    certificadoEnvConfigurado: temPfx && temSenha,
    producaoHabilitada,
    ambientePadrao: 'homologacao',
    exigeTokenApi: Boolean(env.GNRE_API_TOKEN?.trim()),
  };
}

export async function obterStatusGnreCompleto(
  empresaId?: string | null,
  env: NodeJS.ProcessEnv = process.env
) {
  const base = obterStatusGnreServidor(env);
  let certificadoEmpresaMetadados = null;
  if (empresaId) {
    try {
      certificadoEmpresaMetadados = await obterMetadadosCertificadoA1(empresaId, { env });
    } catch {
      certificadoEmpresaMetadados = null;
    }
  }
  return {
    ...base,
    certificadoEmpresaConfigurado: Boolean(certificadoEmpresaMetadados && !certificadoEmpresaMetadados.expirado),
    certificadoEmpresaMetadados,
  };
}

export function validarAutorizacaoGnreServidor(
  req: Request,
  opcoes: { usaCertificadoServidor: boolean; ambiente: AmbienteGnre },
  env: NodeJS.ProcessEnv = process.env
): { ok: boolean; status: number; erro?: string } {
  const tokenCfg = env.GNRE_API_TOKEN?.trim() || '';
  const precisaAuth = opcoes.usaCertificadoServidor || opcoes.ambiente === 'producao' || tokenCfg.length > 0;
  if (!precisaAuth) return { ok: true, status: 200 };
  if (!tokenCfg) {
    return {
      ok: false,
      status: 403,
      erro: 'Operação com certificado do servidor ou em Produção exige GNRE_API_TOKEN configurado no servidor.',
    };
  }
  const auth = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) {
    return { ok: false, status: 401, erro: 'Token Bearer GNRE_API_TOKEN ausente.' };
  }
  const fornecido = auth.slice(7).trim();
  const hA = crypto.createHash('sha256').update(fornecido, 'utf8').digest();
  const hB = crypto.createHash('sha256').update(tokenCfg, 'utf8').digest();
  if (!crypto.timingSafeEqual(hA, hB)) {
    return { ok: false, status: 403, erro: 'Token GNRE_API_TOKEN inválido.' };
  }
  return { ok: true, status: 200 };
}

export function resolverEndpointGnreSeguro(
  ambiente: AmbienteGnre,
  servico: ServicoGnreWs,
  env: NodeJS.ProcessEnv = process.env
): string {
  if (ambiente === 'producao' && env.ENABLE_GNRE_PRODUCAO !== 'true') {
    throw new GnreClientError(
      'Emissão GNRE em Produção bloqueada. Defina ENABLE_GNRE_PRODUCAO=true no servidor para habilitar.',
      403
    );
  }
  const ambObj = Object.hasOwn(GNRE_ENDPOINTS_ALLOWLIST, ambiente)
    ? GNRE_ENDPOINTS_ALLOWLIST[ambiente]
    : undefined;
  const url = ambObj && Object.hasOwn(ambObj, servico) ? ambObj[servico] : undefined;
  if (!url) {
    throw new GnreClientError('Endpoint GNRE não permitido pela allowlist oficial.', 400);
  }
  return url;
}

async function carregarCredencialA1(
  cred: CredencialCertificadoA1 | undefined,
  env: NodeJS.ProcessEnv
): Promise<{ pfxBuffer: Buffer; passphrase: string; deveZerar: boolean }> {
  if (cred?.pfxBuffer && cred.pfxBuffer.length > 0) {
    if (!cred.passphrase) {
      throw new GnreClientError('Informe a senha do certificado digital A1 (.pfx/.p12).', 400);
    }
    return { pfxBuffer: cred.pfxBuffer, passphrase: cred.passphrase, deveZerar: true };
  }

  if (cred?.empresaId) {
    const doCofre = await obterCredenciaisCertificadoA1ParaUso(cred.empresaId, { env });
    if (!doCofre) {
      throw new GnreClientError('Nenhum certificado digital A1 salvo para a empresa informada. Cadastre-o na Aba 00 ou envie um .pfx temporário.', 404);
    }
    if (doCofre.metadados.expirado) {
      doCofre.pfxBuffer.fill(0);
      throw new GnreClientError('Certificado digital A1 salvo para a empresa está expirado. Atualize na Aba 00.', 422);
    }
    return { pfxBuffer: doCofre.pfxBuffer, passphrase: doCofre.passphrase, deveZerar: true };
  }

  const passphraseEnv = env.GNRE_CERT_PASSWORD || '';
  if (env.GNRE_CERT_PFX_BASE64) {
    if (!passphraseEnv) {
      throw new GnreClientError('GNRE_CERT_PASSWORD não configurada no servidor.', 503);
    }
    return {
      pfxBuffer: Buffer.from(env.GNRE_CERT_PFX_BASE64, 'base64'),
      passphrase: passphraseEnv,
      deveZerar: true,
    };
  }

  if (env.GNRE_CERT_PFX_PATH) {
    if (!passphraseEnv) {
      throw new GnreClientError('GNRE_CERT_PASSWORD não configurada no servidor.', 503);
    }
    try {
      const buf = await fs.readFile(env.GNRE_CERT_PFX_PATH);
      return { pfxBuffer: buf, passphrase: passphraseEnv, deveZerar: true };
    } catch {
      throw new GnreClientError('Falha ao carregar certificado A1 configurado no servidor.', 503);
    }
  }

  throw new GnreClientError(
    'Certificado digital A1 não fornecido. Envie o arquivo .pfx/.p12 com senha ou configure GNRE_CERT_PFX_PATH/GNRE_CERT_PFX_BASE64 e GNRE_CERT_PASSWORD no servidor.',
    400
  );
}

function sanitizarErroTls(err: unknown, passphrase: string, pfxPath?: string): string {
  let msg = err instanceof Error ? err.message : String(err ?? 'Erro de comunicação GNRE');
  if (passphrase) msg = msg.split(passphrase).join('[OCULTO]');
  if (pfxPath) {
    msg = msg.split(pfxPath).join('[CERTIFICADO_A1]');
    msg = msg.split(pfxPath.replace(/\\/g, '/')).join('[CERTIFICADO_A1]');
    msg = msg.split(pfxPath.replace(/\//g, '\\')).join('[CERTIFICADO_A1]');
  }
  if (/mac verify failure|bad decrypt|invalid password/i.test(msg)) {
    return 'Senha do certificado digital A1 inválida ou arquivo .pfx corrompido.';
  }
  if (/ECONNABORTED|timeout/i.test(msg)) {
    return 'Tempo limite excedido ao comunicar com o WebService GNRE.';
  }
  return `Falha na comunicação mTLS com a GNRE: ${msg.slice(0, 240)}`;
}

async function enviarSoapMtlsReal(args: TransportGnreArgs): Promise<string> {
  const parsed = new URL(args.url);
  if (parsed.protocol !== 'https:') {
    throw new GnreClientError('Protocolo não permitido para GNRE.', 400);
  }
  const agent = new https.Agent({
    pfx: args.pfxBuffer,
    passphrase: args.passphrase,
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2',
    keepAlive: false,
  });

  try {
    return await new Promise<string>((resolve, reject) => {
      const payload = Buffer.from(args.soapXml, 'utf8');
      const req = https.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || 443,
          path: `${parsed.pathname}${parsed.search}`,
          method: 'POST',
          agent,
          timeout: args.timeoutMs,
          headers: {
            'Content-Type': `application/soap+xml; charset=utf-8; action="${args.soapAction}"`,
            'Content-Length': String(payload.length),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let total = 0;
          res.on('data', (chunk: Buffer) => {
            total += chunk.length;
            if (total > MAX_RESPONSE_BYTES) {
              req.destroy(new Error('Resposta GNRE excedeu o limite permitido.'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            const ct = String(res.headers['content-type'] || '').toLowerCase();
            if ((res.statusCode ?? 500) >= 400 && (!ct.includes('xml') || /<html/i.test(text))) {
              reject(new GnreClientError(`WebService GNRE retornou HTTP ${res.statusCode}.`, 502));
              return;
            }
            resolve(text);
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', (err) => reject(err));
      req.write(payload);
      req.end();
    });
  } finally {
    agent.destroy();
  }
}

async function executarChamadaGnre(
  ambiente: AmbienteGnre,
  servico: ServicoGnreWs,
  soapXml: string,
  cred?: CredencialCertificadoA1,
  opcoes?: OpcoesExecucaoGnre
): Promise<string> {
  const env = opcoes?.env ?? process.env;
  const url = resolverEndpointGnreSeguro(ambiente, servico, env);
  const loaded = await carregarCredencialA1(cred, env);
  const transport = opcoes?.transport ?? enviarSoapMtlsReal;

  try {
    return await transport({
      url,
      soapXml,
      soapAction: SOAP_ACTIONS[servico],
      pfxBuffer: loaded.pfxBuffer,
      passphrase: loaded.passphrase,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (err) {
    if (err instanceof GnreClientError) throw err;
    throw new GnreClientError(sanitizarErroTls(err, loaded.passphrase, env.GNRE_CERT_PFX_PATH), 502);
  } finally {
    if (loaded.deveZerar) {
      loaded.pfxBuffer.fill(0);
    }
  }
}

export async function consultarConfigUfGnre(
  params: ParamsConfigUfGnre,
  cred?: CredencialCertificadoA1,
  opcoes?: OpcoesExecucaoGnre
): Promise<RetornoConfigUfGnre> {
  const xml = montarXmlConsConfigUfGnre(params);
  const ret = await executarChamadaGnre(params.ambiente, 'configUf', xml, cred, opcoes);
  return parsearRetornoConfigUfGnre(ret);
}

export async function emitirLoteGnre(
  params: ParamsLoteGnre,
  cred?: CredencialCertificadoA1,
  opcoes?: OpcoesExecucaoGnre
): Promise<RetornoRecepcaoLoteGnre> {
  const xml = montarXmlLoteGnre(params);
  const ret = await executarChamadaGnre(params.ambiente, 'loteRecepcao', xml, cred, opcoes);
  return parsearRetornoRecepcaoLoteGnre(ret);
}

export async function consultarResultadoLoteGnre(
  params: ParamsConsResultadoLoteGnre,
  cred?: CredencialCertificadoA1,
  opcoes?: OpcoesExecucaoGnre
): Promise<RetornoResultadoLoteGnre> {
  const xml = montarXmlConsResultadoLoteGnre(params);
  const ret = await executarChamadaGnre(params.ambiente, 'resultadoLote', xml, cred, opcoes);
  return parsearRetornoResultadoLoteGnre(ret);
}
