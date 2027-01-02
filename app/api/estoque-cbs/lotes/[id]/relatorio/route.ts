import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { obterLoteEstoqueCbs } from '@/lib/db/estoque-cbs-repository';
import { gerarRelatorioExecutivoEstoqueHtml } from '@/lib/fiscal/relatorio-estoque-html';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Identificador de lote inválido (UUID).' },
        { status: 400 }
      );
    }

    const completo = await obterLoteEstoqueCbs(id);
    if (!completo) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote de estoque CBS não encontrado.' },
        { status: 404 }
      );
    }

    const url = new URL(req.url);
    const download = url.searchParams.get('download') === '1';

    const html = gerarRelatorioExecutivoEstoqueHtml(completo);
    const headers: Record<string, string> = {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    };
    if (download) {
      headers['Content-Disposition'] = 'attachment; filename="relatorio_executivo.html"';
    }

    return new Response(html, {
      status: 200,
      headers,
    });
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro interno ao gerar relatório executivo de estoque CBS.' },
      { status: 500 }
    );
  }
}
