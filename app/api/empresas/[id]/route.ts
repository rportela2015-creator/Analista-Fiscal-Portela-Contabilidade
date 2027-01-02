import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { EmpresaInputSchema } from '@/lib/fiscal/perfil-tributario';
import { getEmpresasRepository } from '@/lib/db/empresas-repository';
import { removerCertificadoA1, validarOrigemMesmaOrigem } from '@/lib/server/certificado-a1-vault';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/empresas/[id]
 * Detalhes da empresa com todos os perfis tributários cadastrados.
 */
export async function GET(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(`empresa-get-one:${clientIp}`, { maxRequests: 60, windowMs: 60_000 });
  if (!rateLimit.success) {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Limite de requisições excedido.' },
      { status: 429 }
    );
  }

  try {
    const repo = getEmpresasRepository();
    const empresa = await repo.buscarPorId(id);

    if (!empresa) {
      return NextResponse.json(
        { sucesso: false, mensagem: `Empresa ${id} não encontrada.` },
        { status: 404 }
      );
    }

    return NextResponse.json({
      sucesso: true,
      empresa,
    });
  } catch (err: unknown) {
    console.error('[api/empresas/[id] GET]', err);
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao buscar empresa' },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/empresas/[id]
 * Atualiza campos cadastrais da empresa.
 */
export async function PATCH(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(`empresa-patch:${clientIp}`, { maxRequests: 30, windowMs: 60_000 });
  if (!rateLimit.success) {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Limite de requisições excedido.' },
      { status: 429 }
    );
  }
  if (!validarOrigemMesmaOrigem(req)) {
    return NextResponse.json({ sucesso: false, mensagem: 'Origem da requisição não autorizada (CSRF).' }, { status: 403 });
  }

  try {
    const rawBody = await req.json();
    const partialSchema = EmpresaInputSchema.partial();
    const parseResult = partialSchema.safeParse(rawBody);

    if (!parseResult.success) {
      return NextResponse.json(
        {
          sucesso: false,
          mensagem: 'Dados inválidos para atualização',
          erros: parseResult.error.flatten(),
        },
        { status: 400 }
      );
    }

    const repo = getEmpresasRepository();
    const dadosNormalizados = {
      ...parseResult.data,
      ...(parseResult.data.municipioIbge ?? parseResult.data.codigoMunicipioIbge
        ? { municipioIbge: parseResult.data.municipioIbge ?? parseResult.data.codigoMunicipioIbge }
        : {}),
    };
    const empresaAtualizada = await repo.atualizar(id, dadosNormalizados);

    if (!empresaAtualizada) {
      return NextResponse.json(
        { sucesso: false, mensagem: `Empresa ${id} não encontrada.` },
        { status: 404 }
      );
    }

    return NextResponse.json({
      sucesso: true,
      mensagem: 'Empresa atualizada com sucesso',
      empresa: empresaAtualizada,
    });
  } catch (err: unknown) {
    console.error('[api/empresas/[id] PATCH]', err);
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao atualizar empresa' },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/empresas/[id]
 * Atualização cadastral completa (Razão Social, Fantasia, IE, UF, Município/IBGE, Feriados Municipais).
 */
export async function PUT(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(`empresa-put:${clientIp}`, { maxRequests: 30, windowMs: 60_000 });
  if (!rateLimit.success) {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Limite de requisições excedido.' },
      { status: 429 }
    );
  }
  if (!validarOrigemMesmaOrigem(req)) {
    return NextResponse.json({ sucesso: false, mensagem: 'Origem da requisição não autorizada (CSRF).' }, { status: 403 });
  }

  try {
    const rawBody = await req.json();
    const parseResult = EmpresaInputSchema.partial().safeParse(rawBody);
    if (!parseResult.success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Dados inválidos para edição de empresa.', erros: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const repo = getEmpresasRepository();
    const existente = await repo.buscarPorId(id);
    if (!existente) {
      return NextResponse.json({ sucesso: false, mensagem: `Empresa ${id} não encontrada.` }, { status: 404 });
    }

    const d = parseResult.data;
    const metaAtual = (existente.metadata as Record<string, unknown> | null) || {};
    const endAtual = (metaAtual.endereco as Record<string, unknown> | undefined) || {};
    const ibgeFinal = d.municipioIbge ?? d.codigoMunicipioIbge;
    const metadataMesclada: Record<string, unknown> = {
      ...metaAtual,
      ...(d.metadata || {}),
      ...(d.feriadosMunicipais !== undefined ? { feriadosMunicipais: d.feriadosMunicipais } : {}),
      ...(d.regimePadrao !== undefined ? { regimePadrao: d.regimePadrao } : {}),
      ...(d.municipio !== undefined || ibgeFinal !== undefined || d.uf !== undefined
        ? {
            endereco: {
              ...endAtual,
              ...(d.municipio !== undefined ? { municipio: d.municipio } : {}),
              ...(ibgeFinal !== undefined ? { municipioIbge: ibgeFinal } : {}),
              ...(d.uf !== undefined ? { uf: d.uf } : {}),
            },
          }
        : {}),
    };

    const empresaAtualizada = await repo.atualizar(id, {
      ...d,
      ...(ibgeFinal !== undefined ? { municipioIbge: ibgeFinal } : {}),
      metadata: metadataMesclada,
    });
    return NextResponse.json({
      sucesso: true,
      mensagem: 'Cadastro da empresa atualizado com sucesso.',
      empresa: empresaAtualizada,
    });
  } catch (err: unknown) {
    console.error('[api/empresas/[id] PUT]', err);
    return NextResponse.json({ sucesso: false, mensagem: 'Erro ao atualizar empresa.' }, { status: 500 });
  }
}

/**
 * DELETE /api/empresas/[id]
 * Remove a empresa e eventual certificado A1 associado no cofre cifrado.
 */
export async function DELETE(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(`empresa-delete:${clientIp}`, { maxRequests: 20, windowMs: 60_000 });
  if (!rateLimit.success) {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Limite de requisições excedido.' },
      { status: 429 }
    );
  }
  if (!validarOrigemMesmaOrigem(req)) {
    return NextResponse.json({ sucesso: false, mensagem: 'Origem da requisição não autorizada (CSRF).' }, { status: 403 });
  }

  try {
    const repo = getEmpresasRepository();
    const ok = await repo.excluir(id);
    if (!ok) {
      return NextResponse.json({ sucesso: false, mensagem: `Empresa ${id} não encontrada.` }, { status: 404 });
    }
    try {
      await removerCertificadoA1(id);
    } catch (err) {
      console.warn('[api/empresas/[id] DELETE] falha ao limpar cert A1:', err);
    }
    return NextResponse.json({ sucesso: true, mensagem: 'Empresa excluída com sucesso.' });
  } catch (err: unknown) {
    console.error('[api/empresas/[id] DELETE]', err);
    return NextResponse.json({ sucesso: false, mensagem: 'Erro ao excluir empresa.' }, { status: 500 });
  }
}
