import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { obterLoteEstoqueCbs } from '@/lib/db/estoque-cbs-repository';
import {
  adaptarLoteCompletoParaSped,
  gerarIntegracaoSpedF150,
} from '@/lib/fiscal/exportador-efd-f150';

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

    if (completo.agrupamentosF150.length === 0) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'LOTE_SEM_AGRUPAMENTO_F150',
          mensagem: 'Execute a apuração do lote antes de exportar o arquivo SPED F150/F159.',
        },
        { status: 409 }
      );
    }

    const resultado = gerarIntegracaoSpedF150(adaptarLoteCompletoParaSped(completo));
    if (!resultado.ok) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'ERRO_VALIDACAO_SPED_F150',
          mensagem: 'Falha na validação pré-geração do SPED Modo A (F150/F159).',
          errosValidacao: resultado.errosValidacao,
          alertas: resultado.alertas,
        },
        { status: 409 }
      );
    }

    const url = new URL(req.url);
    const format = url.searchParams.get('format')?.trim().toLowerCase();
    if (format === 'json') {
      return NextResponse.json({
        sucesso: true,
        espelho1980: resultado.espelho1980,
        resumoLinhas: resultado.resumoLinhas,
        alertas: resultado.alertas,
        deltas: resultado.deltas,
        processosOmitidosSemTransito: resultado.processosOmitidosSemTransito,
        txtConteudo: resultado.txtConteudo,
      });
    }

    const payloadBytes = new Uint8Array(resultado.bytesLatin1);
    return new Response(payloadBytes, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=iso-8859-1',
        'Content-Disposition': 'attachment; filename="integracao_f150_f159.txt"',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro interno ao gerar arquivo SPED F150/F159.' },
      { status: 500 }
    );
  }
}
