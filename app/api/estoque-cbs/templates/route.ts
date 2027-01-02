import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { salvarTemplateMapeamentoErp } from '@/lib/db/estoque-cbs-repository';
import { TemplateErpInputSchema } from '@/lib/types/credito-estoque';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = TemplateErpInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          sucesso: false,
          mensagem: 'Dados inválidos para salvar template ERP.',
          erros: parsed.error.issues,
        },
        { status: 400 }
      );
    }

    const salvo = await salvarTemplateMapeamentoErp(parsed.data);
    return NextResponse.json({ sucesso: true, template: salvo }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Erro de validação.', erros: err.issues },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao persistir template de mapeamento ERP.' },
      { status: 500 }
    );
  }
}
