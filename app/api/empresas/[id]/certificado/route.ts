import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { getEmpresasRepository } from '@/lib/db/empresas-repository';
import {
  CertificadoA1Error,
  obterMetadadosCertificadoA1,
  removerCertificadoA1,
  salvarValidarCertificadoA1,
  validarEmpresaIdVault,
  validarOrigemMesmaOrigem,
} from '@/lib/server/certificado-a1-vault';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_PFX_BYTES = 512 * 1024;
const HeadersNoStore = { 'Cache-Control': 'no-store' };

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const rl = checkRateLimit(`cert-get:${getClientIp(req)}`, { maxRequests: 60, windowMs: 60_000 });
  if (!rl.success) {
    return NextResponse.json({ sucesso: false, erro: 'Limite excedido.' }, { status: 429, headers: { ...HeadersNoStore, 'Retry-After': '60' } });
  }
  try {
    const metadados = await obterMetadadosCertificadoA1(id);
    return NextResponse.json({ sucesso: true, configurado: Boolean(metadados), metadados }, { status: 200, headers: HeadersNoStore });
  } catch (err) {
    const status = err instanceof CertificadoA1Error ? err.statusCode : 400;
    const msg = err instanceof Error ? err.message : 'Erro ao consultar metadados do certificado.';
    return NextResponse.json({ sucesso: false, erro: msg }, { status, headers: HeadersNoStore });
  }
}

export async function POST(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const rl = checkRateLimit(`cert-post:${getClientIp(req)}`, { maxRequests: 15, windowMs: 60_000 });
  if (!rl.success) {
    return NextResponse.json({ sucesso: false, erro: 'Limite excedido.' }, { status: 429, headers: { ...HeadersNoStore, 'Retry-After': '60' } });
  }
  if (!validarOrigemMesmaOrigem(req)) {
    return NextResponse.json({ sucesso: false, erro: 'Origem da requisição não autorizada (CSRF).' }, { status: 403, headers: HeadersNoStore });
  }
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ sucesso: false, erro: 'Upload excede o limite de 1 MB.' }, { status: 413, headers: HeadersNoStore });
  }

  let pfxBuffer: Buffer | undefined;
  let passphrase = '';
  try {
    const idValidado = validarEmpresaIdVault(id);
    const repo = getEmpresasRepository();
    const empresa = await repo.buscarPorId(idValidado);
    if (!empresa) {
      return NextResponse.json({ sucesso: false, erro: 'Empresa não encontrada.' }, { status: 404, headers: HeadersNoStore });
    }

    const fd = await req.formData();
    const file = fd.get('certificadoPfx');
    passphrase = String(fd.get('passphrase') ?? fd.get('senhaPfx') ?? '');
    const permitirMatrizFilial = String(fd.get('permitirMatrizFilial') ?? '').toLowerCase() === 'true';

    if (!file || typeof file === 'string') {
      return NextResponse.json({ sucesso: false, erro: 'Envie o arquivo .pfx/.p12.' }, { status: 400, headers: HeadersNoStore });
    }
    if (file.size > MAX_PFX_BYTES) {
      return NextResponse.json({ sucesso: false, erro: 'Arquivo .pfx excede o limite de 512 KB.' }, { status: 400, headers: HeadersNoStore });
    }
    pfxBuffer = Buffer.from(await file.arrayBuffer());

    const metadados = await salvarValidarCertificadoA1({
      empresaId: idValidado,
      empresaCnpj: empresa.cnpj,
      pfxBuffer,
      passphrase,
      permitirMatrizFilial,
    });
    return NextResponse.json({ sucesso: true, metadados }, { status: 200, headers: HeadersNoStore });
  } catch (err) {
    const status = err instanceof CertificadoA1Error ? err.statusCode : 422;
    const msg = err instanceof CertificadoA1Error ? err.message : 'Falha ao validar/salvar certificado A1.';
    return NextResponse.json({ sucesso: false, erro: msg }, { status, headers: HeadersNoStore });
  } finally {
    if (pfxBuffer) pfxBuffer.fill(0);
    passphrase = '';
  }
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const rl = checkRateLimit(`cert-del:${getClientIp(req)}`, { maxRequests: 20, windowMs: 60_000 });
  if (!rl.success) {
    return NextResponse.json({ sucesso: false, erro: 'Limite excedido.' }, { status: 429, headers: { ...HeadersNoStore, 'Retry-After': '60' } });
  }
  if (!validarOrigemMesmaOrigem(req)) {
    return NextResponse.json({ sucesso: false, erro: 'Origem da requisição não autorizada (CSRF).' }, { status: 403, headers: HeadersNoStore });
  }
  try {
    const removido = await removerCertificadoA1(id);
    return NextResponse.json({ sucesso: true, removido }, { status: 200, headers: HeadersNoStore });
  } catch (err) {
    const status = err instanceof CertificadoA1Error ? err.statusCode : 400;
    const msg = err instanceof CertificadoA1Error ? err.message : 'Erro ao remover certificado.';
    return NextResponse.json({ sucesso: false, erro: msg }, { status, headers: HeadersNoStore });
  }
}
