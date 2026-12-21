import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  aplicarSaneamentoFinoParcela,
  ErroRegraNegocioEstoqueCbs,
  obterLoteEstoqueCbs,
} from '@/lib/db/estoque-cbs-repository';
import {
  consolidarProdutosEstoqueCbs,
  detectarConflitoRegimeCumulativo,
  extrairTrilhaOverridesLote,
} from '@/lib/fiscal/estoque-cbs-consolidacao';
import { MotorEstoqueCbsBridgeError } from '@/lib/fiscal/estoque-cbs-motor-bridge';
import { executarApuracaoCompletaLoteEstoqueCbs } from '@/lib/integracoes/estoque-cbs-apurar-service';
import { SaneamentoFinoParcelaSchema } from '@/lib/types/credito-estoque';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; parcelaId: string }>;
}

const UuidSchema = z.string().uuid();

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const { id, parcelaId } = await context.params;
    if (!UuidSchema.safeParse(id).success || !UuidSchema.safeParse(parcelaId).success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Identificadores de lote ou parcela inválidos (UUID).' },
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

    const parsed = SaneamentoFinoParcelaSchema.safeParse(bodyObj);
    if (!parsed.success) {
      return NextResponse.json(
        {
          sucesso: false,
          mensagem: parsed.error.issues[0]?.message || 'Dados de saneamento fino inválidos.',
          erros: parsed.error.issues,
        },
        { status: 400 }
      );
    }

    const resultado = await aplicarSaneamentoFinoParcela(id, parcelaId, parsed.data);
    if (!resultado) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote ou parcela não encontrados.' },
        { status: 404 }
      );
    }

    let apuracao: unknown = null;
    if (parsed.data.reapurarAposSalvar) {
      apuracao = await executarApuracaoCompletaLoteEstoqueCbs(id, {
        usuarioResponsavel: parsed.data.responsavel,
      });
    }

    const completo = await obterLoteEstoqueCbs(id);
    if (!completo) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote não encontrado após saneamento.' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      sucesso: true,
      parcelaAtualizada: resultado.parcelaAtualizada,
      itemAtualizado: resultado.itemAtualizado,
      ...completo,
      apuracao,
      conflitoRegimeCumulativo: detectarConflitoRegimeCumulativo(completo.lote, completo.parcelas),
      resumoPorProduto: consolidarProdutosEstoqueCbs(completo),
      trilhaOverrides: extrairTrilhaOverridesLote(completo),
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
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: 422 }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro interno ao aplicar saneamento fino na parcela.' },
      { status: 500 }
    );
  }
}
