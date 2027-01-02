import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  ErroRegraNegocioEstoqueCbs,
  obterGestao12xLote,
  registrarEstornoPosEnvioArt611,
  registrarUtilizacaoParcela12x,
} from '@/lib/db/estoque-cbs-repository';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const DecimalParamSchema = z.union([
  z.number().finite(),
  z.string().trim().regex(/^\d+(\.\d+)?$/),
]);

const PostGestao12xSchema = z.discriminatedUnion('acao', [
  z.object({
    acao: z.literal('REGISTRAR_UTILIZACAO'),
    numero_parcela: z.number().int().min(1).max(12),
    valor_utilizado: DecimalParamSchema,
    debito_cbs_projetado: DecimalParamSchema.nullable().optional(),
    observacao: z.string().trim().max(500).optional(),
    usuario_responsavel: z.string().trim().max(120).optional(),
  }),
  z.object({
    acao: z.literal('REGISTRAR_ESTORNO_POS_ENVIO'),
    tipo_evento: z
      .enum(['DEV_COMPRA', 'DEV_VENDA', 'PERDA_SINISTRO', 'BONIFICACAO', 'OUTRO'])
      .default('DEV_COMPRA'),
    parcela_id: z.string().uuid().nullable().optional(),
    estabelecimento_id: z.string().uuid().nullable().optional(),
    chave_doc_origem: z.string().trim().max(44).nullable().optional(),
    dt_emissao_origem: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    chave_doc_evento: z.string().trim().max(44).nullable().optional(),
    dt_hora_evento: z
      .string()
      .trim()
      .min(10)
      .max(40)
      .refine(
        (v) => /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(v) && !Number.isNaN(Date.parse(v)),
        'dt_hora_evento deve ser uma data/hora ISO válida'
      ),
    quantidade_evento: DecimalParamSchema,
    valor_fiscal_evento: DecimalParamSchema,
    aliquota_efetiva_pct: DecimalParamSchema.nullable().optional(),
    observacao: z.string().trim().max(500).optional(),
    usuario_responsavel: z.string().trim().max(120).optional(),
  }),
]);

export async function GET(_req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Identificador de lote inválido (UUID).' },
        { status: 400 }
      );
    }

    const gestao = await obterGestao12xLote(id);
    if (!gestao) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote de estoque CBS não encontrado.' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      sucesso: true,
      ...gestao,
    });
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro interno ao consultar gestão 12x do lote.' },
      { status: 500 }
    );
  }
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

    const parsed = PostGestao12xSchema.safeParse(bodyObj);
    if (!parsed.success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Parâmetros de gestão 12x inválidos.', erros: parsed.error.issues },
        { status: 400 }
      );
    }

    const payload = parsed.data;
    let operacaoResultado: unknown;

    if (payload.acao === 'REGISTRAR_UTILIZACAO') {
      operacaoResultado = await registrarUtilizacaoParcela12x(id, payload);
    } else {
      operacaoResultado = await registrarEstornoPosEnvioArt611(id, payload);
    }

    if (!operacaoResultado) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote de estoque CBS não encontrado.' },
        { status: 404 }
      );
    }

    const gestaoAtualizada = await obterGestao12xLote(id);
    return NextResponse.json({
      sucesso: true,
      acao: payload.acao,
      resultado: operacaoResultado,
      gestao: gestaoAtualizada,
    });
  } catch (err) {
    if (err instanceof ErroRegraNegocioEstoqueCbs) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: err.httpStatus }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro interno ao atualizar gestão 12x / estornos Art. 611.' },
      { status: 500 }
    );
  }
}
