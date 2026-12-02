import { NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import {
  DecisaoSaneamentoInputSchema,
  type DecisaoSaneamentoInput,
  type DecisaoSaneamentoProduto,
} from '@/lib/types/persistencia-fiscal';
import {
  listarDecisoesSaneamentoPorEmpresa,
  removerDecisaoSaneamento,
  upsertDecisaoSaneamento,
} from '@/lib/persistencia/catalogo-saneamento-server';

export const dynamic = 'force-dynamic';

const SECURE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

export async function GET(req: Request) {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`saneamento-catalogo-get:${clientIp}`, {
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

    const decisoes = await listarDecisoesSaneamentoPorEmpresa(empresaId);
    const acertosPorChave: Record<string, DecisaoSaneamentoProduto> = {};
    for (const d of decisoes) {
      acertosPorChave[d.chaveProduto] = d;
    }

    return NextResponse.json(
      {
        sucesso: true,
        empresaId,
        total: decisoes.length,
        decisoes,
        acertosPorChave,
      },
      { status: 200, headers: SECURE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao listar catálogo de saneamento.' },
      { status: 500, headers: SECURE_HEADERS }
    );
  }
}

export async function PUT(req: Request) {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`saneamento-catalogo-put:${clientIp}`, {
    maxRequests: 120,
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

  const parsed = DecisaoSaneamentoInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        sucesso: false,
        mensagem: 'Dados inválidos para decisão de saneamento.',
        erros: parsed.error.flatten(),
      },
      { status: 400, headers: SECURE_HEADERS }
    );
  }

  try {
    // Repassa rawBody após validação Zod para preservar chaves omitidas (partial update granular)
    const res = await upsertDecisaoSaneamento(rawBody as DecisaoSaneamentoInput);
    return NextResponse.json(
      {
        sucesso: true,
        decisao: res.decisao,
        criado: res.criado,
        ncmEscrituradoPreservado: res.ncmEscrituradoPreservado,
      },
      { status: 200, headers: SECURE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao salvar decisão no catálogo.' },
      { status: 500, headers: SECURE_HEADERS }
    );
  }
}

export async function DELETE(req: Request) {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`saneamento-catalogo-del:${clientIp}`, {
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
    const chaveProduto = String(url.searchParams.get('chaveProduto') ?? '').trim();

    if (!empresaId || !chaveProduto) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Parâmetros empresaId e chaveProduto são obrigatórios.' },
        { status: 400, headers: SECURE_HEADERS }
      );
    }

    const removido = await removerDecisaoSaneamento(empresaId, chaveProduto);
    return NextResponse.json(
      { sucesso: true, removido, empresaId, chaveProduto },
      { status: 200, headers: SECURE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao remover decisão do catálogo.' },
      { status: 500, headers: SECURE_HEADERS }
    );
  }
}
