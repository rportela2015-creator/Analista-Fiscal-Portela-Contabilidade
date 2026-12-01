import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  executarFluxoAtualizacao,
  isAtualizacaoEmAndamento,
} from '@/lib/atualizacao-legal-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 1500;

const tipoSchema = z.enum(['fontes', 'completo', 'reforma', 'marco-legal', 'pipeline']);

function constantTimeCompare(a: string, b: string): boolean {
  try {
    const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
    const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
    return crypto.timingSafeEqual(hashA, hashB);
  } catch {
    return false;
  }
}

/**
 * POST /api/atualizar?tipo=fontes|completo|reforma|marco-legal|pipeline
 *
 * Delega integralmente a publicação para `scripts/rfb-refresh.mjs` com
 * staging em `.rfb-stage/`, validação de pisos (`rules/snapshot-floors.json`),
 * atualização atômica de `public/data/*` + `public/data/rfb-status.json`
 * e invalidação dos caches server-side.
 */
export async function POST(req: Request) {
  if (process.env.ENABLE_UPDATE_ROUTE !== 'true') {
    return NextResponse.json(
      {
        ok: false,
        error: 'Rota de atualização desativada por configuração de ambiente (ENABLE_UPDATE_ROUTE!=true).',
        codigo: 'ROTA_DESATIVADA',
      },
      { status: 403 }
    );
  }

  const expectedToken = process.env.UPDATE_TOKEN;
  if (!expectedToken || expectedToken.trim().length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Serviço de atualização não configurado no servidor (UPDATE_TOKEN não definido).',
        codigo: 'TOKEN_NAO_CONFIGURADO',
      },
      { status: 500 }
    );
  }

  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Autenticação obrigatória. Forneça o token via cabeçalho Authorization: Bearer <token>.',
        codigo: 'NAO_AUTORIZADO',
      },
      { status: 401 }
    );
  }

  const providedToken = authHeader.slice(7).trim();
  if (!constantTimeCompare(providedToken, expectedToken.trim())) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Token de atualização inválido ou não autorizado.',
        codigo: 'TOKEN_INVALIDO',
      },
      { status: 403 }
    );
  }

  const url = new URL(req.url);
  const rawTipo = url.searchParams.get('tipo') || 'completo';
  const tipoValidation = tipoSchema.safeParse(rawTipo);

  if (!tipoValidation.success) {
    return NextResponse.json(
      {
        ok: false,
        error: `Parâmetro 'tipo' inválido: '${rawTipo}'. Valores aceitos: 'fontes', 'completo', 'reforma', 'marco-legal', 'pipeline'.`,
        detalhes: tipoValidation.error.issues,
        codigo: 'TIPO_INVALIDO',
      },
      { status: 400 }
    );
  }

  const resultado = await executarFluxoAtualizacao(tipoValidation.data);
  return NextResponse.json(resultado.body, { status: resultado.status });
}

export async function GET() {
  const isEnabled = process.env.ENABLE_UPDATE_ROUTE === 'true';
  const tokenConfigurado = Boolean(process.env.UPDATE_TOKEN && process.env.UPDATE_TOKEN.trim().length > 0);
  return NextResponse.json({
    ok: true,
    ativo: isEnabled,
    requerToken: true,
    tokenConfigurado,
    emAndamento: isAtualizacaoEmAndamento(),
    uso: 'POST /api/atualizar?tipo=fontes|completo|reforma|marco-legal|pipeline',
    autenticacao: 'Header Authorization: Bearer <UPDATE_TOKEN>',
    governanca: 'scripts/rfb-refresh.mjs + rules/snapshot-floors.json',
    fontes: 'https://portalunico.siscomex.gov.br/classif/api/publico/nomenclatura/download/json',
  });
}
