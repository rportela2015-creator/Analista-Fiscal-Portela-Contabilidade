import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ErroRegraNegocioEstoqueCbs } from '@/lib/db/estoque-cbs-repository';
import { MotorEstoqueCbsBridgeError } from '@/lib/fiscal/estoque-cbs-motor-bridge';
import { executarApuracaoCompletaLoteEstoqueCbs } from '@/lib/integracoes/estoque-cbs-apurar-service';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const ApurarBodySchema = z
  .object({
    faturamentoMensalEstimado2027: z.union([z.number().nonnegative(), z.string()]).nullable().optional(),
    aliqCbsEstimadaPct: z.union([z.number().nonnegative(), z.string()]).nullable().optional(),
    usuarioResponsavel: z.string().max(120).optional(),
  })
  .optional()
  .default({});

export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Identificador de lote inválido (UUID).' },
        { status: 400 }
      );
    }

    let bodyObj: unknown = {};
    try {
      const txt = await req.text();
      if (txt.trim()) bodyObj = JSON.parse(txt);
    } catch {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Corpo JSON inválido.' },
        { status: 400 }
      );
    }

    const parsedBody = ApurarBodySchema.safeParse(bodyObj);
    if (!parsedBody.success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Parâmetros inválidos.', erros: parsedBody.error.issues },
        { status: 400 }
      );
    }

    const resultado = await executarApuracaoCompletaLoteEstoqueCbs(id, parsedBody.data);
    if (!resultado) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote de estoque CBS não encontrado.' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      sucesso: true,
      ...resultado,
    });
  } catch (err) {
    if (err instanceof ErroRegraNegocioEstoqueCbs) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: err.httpStatus }
      );
    }
    if (err instanceof MotorEstoqueCbsBridgeError) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: err.codigo,
          mensagem: err.message,
        },
        { status: 422 }
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Erro de validação.', erros: err.issues },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao executar apuração do lote de estoque CBS.' },
      { status: 500 }
    );
  }
}
