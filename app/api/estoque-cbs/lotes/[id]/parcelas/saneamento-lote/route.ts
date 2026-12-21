import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  aplicarSaneamentoEmLoteParcelas,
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
import { SaneamentoLoteParcelasSchema } from '@/lib/types/credito-estoque';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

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

    const parsed = SaneamentoLoteParcelasSchema.safeParse(bodyObj);
    if (!parsed.success) {
      return NextResponse.json(
        {
          sucesso: false,
          mensagem: parsed.error.issues[0]?.message || 'Parâmetros de saneamento em lote inválidos.',
          erros: parsed.error.issues,
        },
        { status: 400 }
      );
    }

    const resultado = await aplicarSaneamentoEmLoteParcelas(id, parsed.data);
    if (!resultado) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote de estoque CBS não encontrado.' },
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
        { sucesso: false, mensagem: 'Lote não encontrado após saneamento em lote.' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      sucesso: true,
      parcelasAtualizadas: resultado.parcelasAtualizadas,
      skusAfetados: resultado.skusAfetados,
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
      { sucesso: false, mensagem: 'Erro interno ao aplicar saneamento em lote.' },
      { status: 500 }
    );
  }
}
