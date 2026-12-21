import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  consolidarProdutosEstoqueCbs,
  detectarConflitoRegimeCumulativo,
  extrairTrilhaOverridesLote,
} from '@/lib/fiscal/estoque-cbs-consolidacao';
import {
  atualizarCabecalhoLoteEstoqueCbs,
  ErroRegraNegocioEstoqueCbs,
  excluirLoteEstoqueCbs,
  obterLoteEstoqueCbs,
} from '@/lib/db/estoque-cbs-repository';
import { MotorEstoqueCbsBridgeError } from '@/lib/fiscal/estoque-cbs-motor-bridge';
import { executarApuracaoCompletaLoteEstoqueCbs } from '@/lib/integracoes/estoque-cbs-apurar-service';
import { AtualizarCabecalhoLoteSchema } from '@/lib/types/credito-estoque';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const UuidSchema = z.string().uuid();

export async function GET(_req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!UuidSchema.safeParse(id).success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Identificador de lote inválido (esperado UUID).' },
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

    const contagemStatus = {
      ELEGIVEL: 0,
      ELEGIVEL_PARCIAL: 0,
      INELEGIVEL: 0,
      PENDENTE_ANALISE: 0,
    };

    for (const p of completo.parcelas) {
      const st = String(p.status_elegibilidade || 'PENDENTE_ANALISE');
      if (st in contagemStatus) {
        contagemStatus[st as keyof typeof contagemStatus]++;
      }
    }

    const conflitoRegimeCumulativo = detectarConflitoRegimeCumulativo(
      completo.lote,
      completo.parcelas
    );
    const resumoPorProduto = consolidarProdutosEstoqueCbs(completo);
    const trilhaOverrides = extrairTrilhaOverridesLote(completo);

    return NextResponse.json({
      sucesso: true,
      ...completo,
      contagemStatusParcelas: contagemStatus,
      conflitoRegimeCumulativo,
      resumoPorProduto,
      trilhaOverrides,
    });
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Falha ao obter detalhes do lote de estoque CBS.' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!UuidSchema.safeParse(id).success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Identificador de lote inválido (esperado UUID).' },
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

    const parsed = AtualizarCabecalhoLoteSchema.safeParse(bodyObj);
    if (!parsed.success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Parâmetros de cabeçalho inválidos.', erros: parsed.error.issues },
        { status: 400 }
      );
    }

    const loteAtualizado = await atualizarCabecalhoLoteEstoqueCbs(id, parsed.data);
    if (!loteAtualizado) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote de estoque CBS não encontrado.' },
        { status: 404 }
      );
    }

    let apuracao: unknown = null;
    if (parsed.data.reapurarAposSalvar) {
      apuracao = await executarApuracaoCompletaLoteEstoqueCbs(id, {
        usuarioResponsavel: parsed.data.responsavel ?? 'ATUALIZACAO_CABECALHO_E7A',
      });
    }

    const completo = await obterLoteEstoqueCbs(id);
    if (!completo) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote não encontrado após atualização.' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      sucesso: true,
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
      { sucesso: false, mensagem: 'Falha ao atualizar cabeçalho do lote de estoque CBS.' },
      { status: 500 }
    );
  }
}

export async function DELETE(_req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!UuidSchema.safeParse(id).success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Identificador de lote inválido (esperado UUID).' },
        { status: 400 }
      );
    }

    const removido = await excluirLoteEstoqueCbs(id);
    if (!removido) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote não encontrado para exclusão.' },
        { status: 404 }
      );
    }

    return NextResponse.json({ sucesso: true, id, excluido: true });
  } catch (err) {
    if (err instanceof ErroRegraNegocioEstoqueCbs) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, erro: err.message, mensagem: err.message },
        { status: err.httpStatus }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao excluir lote de estoque CBS.' },
      { status: 500 }
    );
  }
}
