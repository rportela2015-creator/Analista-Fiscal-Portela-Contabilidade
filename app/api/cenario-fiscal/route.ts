import { NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { CenarioFiscalEmpresaInputSchema } from '@/lib/types/persistencia-fiscal';
import {
  obterCenarioFiscalEmpresa,
  salvarCenarioFiscalEmpresa,
  StoreCorrompidoError,
} from '@/lib/persistencia/cenario-fiscal-server';

export const dynamic = 'force-dynamic';

const SECURE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

export async function GET(req: Request) {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`cenario-fiscal-get:${clientIp}`, {
    maxRequests: 120,
    windowMs: 60_000,
  });
  if (!rl.success) {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Limite de requisições excedido.' },
      { status: 429, headers: SECURE_HEADERS }
    );
  }

  try {
    const url = new URL(req.url);
    const empresaId = String(url.searchParams.get('empresaId') ?? '').trim();
    if (!empresaId) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Parâmetro empresaId é obrigatório.' },
        { status: 400, headers: SECURE_HEADERS }
      );
    }

    const cenario = await obterCenarioFiscalEmpresa(empresaId);
    return NextResponse.json(
      { sucesso: true, empresaId, cenario },
      { status: 200, headers: SECURE_HEADERS }
    );
  } catch (err: unknown) {
    if (err instanceof StoreCorrompidoError) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: err.code,
          mensagem: 'Store de cenário fiscal corrompido ou indisponível. Backup preservado sem sobrescrita.',
        },
        { status: 503, headers: SECURE_HEADERS }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao consultar cenário fiscal.' },
      { status: 500, headers: SECURE_HEADERS }
    );
  }
}

export async function PUT(req: Request) {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`cenario-fiscal-put:${clientIp}`, {
    maxRequests: 60,
    windowMs: 60_000,
  });
  if (!rl.success) {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Limite de requisições excedido.' },
      { status: 429, headers: SECURE_HEADERS }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Corpo JSON inválido.' },
      { status: 400, headers: SECURE_HEADERS }
    );
  }

  const parsed = CenarioFiscalEmpresaInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        sucesso: false,
        mensagem: 'Dados inválidos para cenário fiscal da empresa.',
        erros: parsed.error.flatten(),
      },
      { status: 400, headers: SECURE_HEADERS }
    );
  }

  try {
    const cenario = await salvarCenarioFiscalEmpresa(parsed.data);
    return NextResponse.json(
      { sucesso: true, cenario },
      { status: 200, headers: SECURE_HEADERS }
    );
  } catch (err: unknown) {
    if (err instanceof StoreCorrompidoError) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: err.code,
          mensagem: 'Store de cenário fiscal corrompido ou indisponível. Backup preservado sem sobrescrita.',
        },
        { status: 503, headers: SECURE_HEADERS }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao persistir cenário fiscal.' },
      { status: 500, headers: SECURE_HEADERS }
    );
  }
}
