import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const maxDuration = 1500;

// Trava em memória contra concorrência
let isUpdating = false;

const tipoSchema = z.enum(['fontes', 'completo', 'reforma', 'marco-legal', 'pipeline']);

const pyCmd = process.platform === 'win32' ? 'python' : 'python3';

const run = (cmd: string, args: string[], timeoutMs: number) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const p = spawn(cmd, args, { cwd: process.cwd() });
    let out = '';
    let er = '';
    const killer = setTimeout(() => {
      try {
        p.kill('SIGKILL');
      } catch {
        /* ignora falha de kill */
      }
    }, timeoutMs);

    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (er += d));
    p.on('close', (code) => {
      clearTimeout(killer);
      resolve({ code: code ?? -1, stdout: out, stderr: er });
    });
    p.on('error', (err) => {
      clearTimeout(killer);
      resolve({ code: -1, stdout: out, stderr: `${er}\n${err.message}` });
    });
  });

function constantTimeCompare(a: string, b: string): boolean {
  try {
    const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
    const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
    return crypto.timingSafeEqual(hashA, hashB);
  } catch {
    return false;
  }
}

function truncateStdout(str: string, maxBytes = 20 * 1024): string {
  if (str.length <= maxBytes) return str;
  return `... [truncado - exibindo últimos 20 KB]\n${str.slice(-maxBytes)}`;
}

/**
 * POST /api/atualizar?tipo=fontes|completo|reforma|marco-legal|pipeline
 *
 * Delega integralmente a publicação para `node scripts/rfb-refresh.mjs` com
 * staging em `.rfb-stage/`, validação de pisos (`rules/snapshot-floors.json`)
 * e atualização atômica de `public/data/*` + `public/data/rfb-status.json`.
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

  const tipo = tipoValidation.data;

  if (isUpdating) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Uma operação de atualização já está em andamento. Aguarde a finalização antes de disparar outra.',
        codigo: 'ATUALIZACAO_EM_ANDAMENTO',
      },
      { status: 409 }
    );
  }

  isUpdating = true;
  const partes: string[] = [];

  try {
    if (tipo === 'marco-legal') {
      const ml = await run(pyCmd, ['scripts/atualizar_marco_legal.py', '--check'], 120_000);
      partes.push(`$ ${pyCmd} scripts/atualizar_marco_legal.py --check\n${ml.stdout}${ml.stderr ? `\n[stderr]\n${ml.stderr}` : ''}`);
      if (ml.code !== 0) {
        return NextResponse.json(
          { ok: false, tipo, exitCode: ml.code, stdout: truncateStdout(partes.join('\n\n')) },
          { status: 502 }
        );
      }
    }

    const refreshArgsMap: Record<typeof tipo, string[]> = {
      reforma: ['scripts/rfb-refresh.mjs', '--scope=reforma', '--force'],
      fontes: ['scripts/rfb-refresh.mjs', '--scope=fontes', '--force'],
      completo: ['scripts/rfb-refresh.mjs', '--scope=completo', '--force'],
      pipeline: ['scripts/rfb-refresh.mjs', '--skip-download', '--force'],
      'marco-legal': ['scripts/rfb-refresh.mjs', '--skip-download', '--force'],
    };

    const refreshArgs = refreshArgsMap[tipo];
    const timeoutMs = tipo === 'completo' ? 900_000 : 480_000;
    const ref = await run(process.execPath, refreshArgs, timeoutMs);
    partes.push(`$ node ${refreshArgs.join(' ')}\n${ref.stdout}${ref.stderr ? `\n[stderr]\n${ref.stderr}` : ''}`);

    return NextResponse.json(
      { ok: ref.code === 0, tipo, exitCode: ref.code, stdout: truncateStdout(partes.join('\n\n')) },
      { status: ref.code === 0 ? 200 : 502 }
    );
  } catch (error: any) {
    return NextResponse.json(
      {
        ok: false,
        tipo,
        error: error?.message || 'Erro inesperado durante a execução da atualização.',
        stdout: truncateStdout(partes.join('\n\n')),
      },
      { status: 500 }
    );
  } finally {
    isUpdating = false;
  }
}

export async function GET() {
  const isEnabled = process.env.ENABLE_UPDATE_ROUTE === 'true';
  return NextResponse.json({
    ok: true,
    ativo: isEnabled,
    uso: 'POST /api/atualizar?tipo=fontes|completo|reforma|marco-legal|pipeline',
    autenticacao: 'Header Authorization: Bearer <UPDATE_TOKEN>',
    governanca: 'scripts/rfb-refresh.mjs + rules/snapshot-floors.json',
    fontes: 'https://portalunico.siscomex.gov.br/classif/api/publico/nomenclatura/download/json',
  });
}
