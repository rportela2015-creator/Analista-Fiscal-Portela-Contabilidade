import { NextRequest, NextResponse } from 'next/server';
import {
  gerarModeloPlanilhaCsv,
  type TipoModeloPlanilhaEstoque,
} from '@/lib/fiscal/ingestao-estoque-erp';

export const dynamic = 'force-dynamic';

const TIPOS_VALIDOS = new Set<TipoModeloPlanilhaEstoque>(['comercio', 'importacao', 'industria']);

export async function GET(req: NextRequest) {
  try {
    const tipoParam = (req.nextUrl?.searchParams?.get('tipo') ||
      new URL(req.url).searchParams.get('tipo') ||
      'comercio') as TipoModeloPlanilhaEstoque;

    if (!TIPOS_VALIDOS.has(tipoParam)) {
      return NextResponse.json(
        {
          sucesso: false,
          mensagem: 'Parâmetro "tipo" inválido. Utilize: comercio, importacao ou industria.',
        },
        { status: 400 }
      );
    }

    const { filename, content } = gerarModeloPlanilhaCsv(tipoParam);
    return new NextResponse(content, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Falha ao gerar modelo de planilha CSV.' },
      { status: 500 }
    );
  }
}
