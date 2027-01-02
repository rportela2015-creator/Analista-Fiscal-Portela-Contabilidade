import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  aprovarLoteEstoqueCbs,
  ErroRegraNegocioEstoqueCbs,
} from '@/lib/db/estoque-cbs-repository';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const AprovarLoteSchema = z.object({
  aprovado_por: z.string().trim().min(2, 'aprovado_por obrigatório (mínimo 2 caracteres)').max(120),
  dt_transmissao_efetiva: z
    .string()
    .trim()
    .min(10)
    .max(40)
    .refine(
      (v) => /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(v) && !Number.isNaN(Date.parse(v)),
      'dt_transmissao_efetiva deve ser uma data/hora ISO válida'
    )
    .nullable()
    .optional(),
  ja_transmitiu_f150: z.boolean().optional(),
  observacao: z.string().trim().max(500).optional(),
});

export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Identificador de lote inválido (UUID).' },
        { status: 400 }
      );
    }

    let bodyObj: unknown;
    try {
      bodyObj = await req.json();
    } catch {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Corpo JSON inválido.' },
        { status: 400 }
      );
    }

    const parsed = AprovarLoteSchema.safeParse(bodyObj);
    if (!parsed.success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Dados de aprovação inválidos.', erros: parsed.error.issues },
        { status: 400 }
      );
    }

    const lote = await aprovarLoteEstoqueCbs(id, parsed.data);
    if (!lote) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote de estoque CBS não encontrado.' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      sucesso: true,
      lote,
    });
  } catch (err) {
    if (err instanceof ErroRegraNegocioEstoqueCbs) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: err.httpStatus }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro interno ao aprovar lote de estoque CBS.' },
      { status: 500 }
    );
  }
}
