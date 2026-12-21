import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  criarLoteEstoqueCbs,
  listarLotesEstoquePorEmpresa,
  sincronizarRegrasFiscaisEstoqueCbs,
} from '@/lib/db/estoque-cbs-repository';
import { CriarLoteEstoqueSchema } from '@/lib/types/credito-estoque';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const empresaId =
      req.nextUrl?.searchParams?.get('empresaId') ??
      new URL(req.url).searchParams.get('empresaId') ??
      '';

    if (!empresaId.trim()) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Parâmetro "empresaId" é obrigatório.' },
        { status: 400 }
      );
    }

    const lotes = await listarLotesEstoquePorEmpresa(empresaId.trim());
    return NextResponse.json({ sucesso: true, lotes, total: lotes.length });
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Falha ao listar lotes de estoque CBS.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = CriarLoteEstoqueSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          sucesso: false,
          mensagem: 'Dados inválidos para criação do lote de estoque CBS.',
          erros: parsed.error.issues,
        },
        { status: 400 }
      );
    }

    await sincronizarRegrasFiscaisEstoqueCbs('SISTEMA_CRIACAO_LOTE');
    const lote = await criarLoteEstoqueCbs(parsed.data);

    return NextResponse.json({ sucesso: true, lote }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Erro de validação.', erros: err.issues },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao criar lote de estoque CBS.' },
      { status: 500 }
    );
  }
}
