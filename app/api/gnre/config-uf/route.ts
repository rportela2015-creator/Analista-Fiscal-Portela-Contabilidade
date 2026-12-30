import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import {
  consultarConfigUfGnre,
  GnreClientError,
  validarAutorizacaoGnreServidor,
} from '@/lib/server/gnre-webservice-client';
import { CertificadoA1Error, validarOrigemMesmaOrigem } from '@/lib/server/certificado-a1-vault';

export const dynamic = 'force-dynamic';

const MAX_PFX_BYTES = 512 * 1024;
const MAX_BODY_BYTES = 1024 * 1024;
const HeadersNoStore = { 'Cache-Control': 'no-store' };

const SchemaConfigUf = z.object({
  uf: z.string().trim().length(2).default('PR'),
  receita: z.string().trim().min(5).max(8),
  ambiente: z.enum(['homologacao', 'producao']).default('homologacao'),
  empresaId: z.string().trim().max(80).optional(),
});

export async function POST(req: NextRequest) {
  const rl = checkRateLimit(`gnre-config:${getClientIp(req)}`, { maxRequests: 20, windowMs: 60_000 });
  if (!rl.success) {
    return NextResponse.json({ erro: 'Limite de requisições excedido.' }, { status: 429, headers: { ...HeadersNoStore, 'Retry-After': '60' } });
  }
  if (!validarOrigemMesmaOrigem(req)) {
    return NextResponse.json({ erro: 'Origem da requisição não autorizada (CSRF).' }, { status: 403, headers: HeadersNoStore });
  }
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ erro: 'Corpo da requisição excede o limite de 1 MB.' }, { status: 413, headers: HeadersNoStore });
  }

  let pfxBuffer: Buffer | undefined;
  let passphrase: string | undefined;
  let raw: Record<string, unknown> = {};

  try {
    const ct = req.headers.get('content-type') || '';
    if (ct.includes('multipart/form-data')) {
      const fd = await req.formData();
      raw = {
        uf: String(fd.get('uf') ?? 'PR'),
        receita: String(fd.get('receita') ?? ''),
        ambiente: String(fd.get('ambiente') ?? 'homologacao'),
        empresaId: String(fd.get('empresaId') ?? '') || undefined,
      };
      passphrase = String(fd.get('senhaPfx') ?? '') || undefined;
      const certFile = fd.get('certificadoPfx');
      if (certFile && typeof certFile !== 'string') {
        if (certFile.size > MAX_PFX_BYTES) {
          return NextResponse.json({ erro: 'Certificado .pfx excede o limite de 512 KB.' }, { status: 400, headers: HeadersNoStore });
        }
        pfxBuffer = Buffer.from(await certFile.arrayBuffer());
      }
    } else {
      raw = (await req.json()) as Record<string, unknown>;
    }

    const parsed = SchemaConfigUf.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ erro: 'Parâmetros inválidos para ConfigUF.', detalhes: parsed.error.flatten() }, { status: 400, headers: HeadersNoStore });
    }

    const authRes = validarAutorizacaoGnreServidor(req, {
      usaCertificadoServidor: !pfxBuffer && !parsed.data.empresaId,
      ambiente: parsed.data.ambiente,
    });
    if (!authRes.ok) {
      return NextResponse.json({ sucesso: false, erro: authRes.erro }, { status: authRes.status, headers: HeadersNoStore });
    }
    const resultado = await consultarConfigUfGnre(parsed.data, { pfxBuffer, passphrase, empresaId: parsed.data.empresaId });
    return NextResponse.json({ sucesso: true, configUf: resultado }, { status: 200, headers: HeadersNoStore });
  } catch (err) {
    const status = err instanceof GnreClientError ? err.statusCode : err instanceof CertificadoA1Error ? err.statusCode : 502;
    const msg = (err instanceof GnreClientError || err instanceof CertificadoA1Error) ? err.message : 'Falha ao consultar ConfigUF GNRE.';
    return NextResponse.json({ sucesso: false, erro: msg }, { status, headers: HeadersNoStore });
  } finally {
    if (pfxBuffer) pfxBuffer.fill(0);
    passphrase = undefined;
  }
}
