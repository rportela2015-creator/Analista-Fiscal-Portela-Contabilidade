import { NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { obterStatusGnreCompleto } from '@/lib/server/gnre-webservice-client';

export const dynamic = 'force-dynamic';

/**
 * GET /api/gnre/status?empresaId=...
 * Informa apenas metadados públicos (booleanos e datas X.509). Nunca expõe segredos.
 */
export async function GET(req?: Request) {
  if (req) {
    const rl = checkRateLimit(`gnre-status:${getClientIp(req)}`, { maxRequests: 60, windowMs: 60_000 });
    if (!rl.success) {
      return NextResponse.json({ erro: 'Limite de requisições excedido.' }, { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
    }
  }
  let empresaId: string | null = null;
  if (req?.url) {
    try {
      empresaId = new URL(req.url).searchParams.get('empresaId');
    } catch { empresaId = null; }
  }
  const status = await obterStatusGnreCompleto(empresaId);
  return NextResponse.json(status, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
