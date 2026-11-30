/**
 * Núcleo server-only do fluxo `/api/atualizar` -> `scripts/rfb-refresh.mjs`.
 * Separado de `app/api/atualizar/route.ts` para preservar Next.js App Router route exports
 * e permitir testes determinísticos sem gravação em `public/data/`.
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  extrairAvisosParciaisStdout,
  type RespostaAtualizacaoLegal,
  type TipoAtualizacaoLegal,
} from '@/lib/atualizacao-legal';
import { resetRtcModeCacheForTests } from '@/lib/integracoes/rfb-health';
import { resetMapaD8Cache, resetServerDatasetCache } from '@/lib/ai/ncm-server';

export interface ResultadoComandoAtualizacao {
  code: number;
  stdout: string;
  stderr: string;
}

export type AtualizarCommandRunner = (
  cmd: string,
  args: string[],
  timeoutMs: number
) => Promise<ResultadoComandoAtualizacao>;

let isUpdating = false;
let customRunnerForTests: AtualizarCommandRunner | null = null;

const pyCmd = process.platform === 'win32' ? 'python' : 'python3';

const defaultRunner: AtualizarCommandRunner = (cmd, args, timeoutMs) =>
  new Promise<ResultadoComandoAtualizacao>((resolve) => {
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

export function setAtualizarRunnerForTests(runner: AtualizarCommandRunner | null): void {
  customRunnerForTests = runner;
}

export function resetAtualizarLockForTests(): void {
  isUpdating = false;
}

export function isAtualizacaoEmAndamento(): boolean {
  return isUpdating;
}

export function mapearArgsRfbRefresh(tipo: TipoAtualizacaoLegal): string[] {
  const map: Record<TipoAtualizacaoLegal, string[]> = {
    reforma: ['scripts/rfb-refresh.mjs', '--scope=reforma', '--force'],
    fontes: ['scripts/rfb-refresh.mjs', '--scope=fontes', '--force'],
    completo: ['scripts/rfb-refresh.mjs', '--scope=completo', '--force'],
    pipeline: ['scripts/rfb-refresh.mjs', '--skip-download', '--force'],
    'marco-legal': ['scripts/rfb-refresh.mjs', '--skip-download', '--force'],
  };
  return map[tipo];
}

export function truncateStdout(str: string, maxBytes = 20 * 1024): string {
  if (str.length <= maxBytes) return str;
  return `... [truncado - exibindo últimos 20 KB]\n${str.slice(-maxBytes)}`;
}

async function lerResumoSnapshotAtual(): Promise<RespostaAtualizacaoLegal['snapshot']> {
  try {
    const raw = await readFile(path.join(process.cwd(), 'public', 'data', 'rfb-status.json'), 'utf8');
    const st = JSON.parse(raw);
    return {
      updatedAt: st?.updatedAt ?? null,
      snapshotSha256: st?.snapshotSha256 ?? null,
      metaVersao: st?.metaVersao ?? null,
      totalArquivos: Array.isArray(st?.files) ? st.files.length : undefined,
    };
  } catch {
    return null;
  }
}

export async function executarFluxoAtualizacao(
  tipo: TipoAtualizacaoLegal
): Promise<{ status: number; body: RespostaAtualizacaoLegal }> {
  if (isUpdating) {
    return {
      status: 409,
      body: {
        ok: false,
        tipo,
        codigo: 'ATUALIZACAO_EM_ANDAMENTO',
        error: 'Uma operação de atualização já está em andamento. Aguarde a finalização antes de disparar outra.',
      },
    };
  }

  const run = customRunnerForTests || defaultRunner;
  isUpdating = true;
  const partes: string[] = [];

  try {
    if (tipo === 'marco-legal') {
      const ml = await run(pyCmd, ['scripts/atualizar_marco_legal.py', '--check'], 120_000);
      partes.push(
        `$ ${pyCmd} scripts/atualizar_marco_legal.py --check\n${ml.stdout}${ml.stderr ? `\n[stderr]\n${ml.stderr}` : ''}`
      );
      if (ml.code !== 0) {
        const stdout = truncateStdout(partes.join('\n\n'));
        return {
          status: 502,
          body: {
            ok: false,
            tipo,
            exitCode: ml.code,
            codigo: 'FALHA_PIPELINE_ATUALIZACAO',
            error: `Falha ao validar marco legal (exitCode=${ml.code}). O snapshot anterior foi preservado.`,
            avisosParciais: extrairAvisosParciaisStdout(stdout),
            stdout,
          },
        };
      }
    }

    const refreshArgs = mapearArgsRfbRefresh(tipo);
    const timeoutMs = tipo === 'completo' ? 900_000 : 480_000;
    const ref = await run(process.execPath, refreshArgs, timeoutMs);
    partes.push(
      `$ node ${refreshArgs.join(' ')}\n${ref.stdout}${ref.stderr ? `\n[stderr]\n${ref.stderr}` : ''}`
    );

    const stdoutCompleto = partes.join('\n\n');
    const avisosParciais = extrairAvisosParciaisStdout(stdoutCompleto);
    const stdout = truncateStdout(stdoutCompleto);

    if (ref.code !== 0) {
      return {
        status: 502,
        body: {
          ok: false,
          tipo,
          exitCode: ref.code,
          codigo: 'FALHA_PIPELINE_ATUALIZACAO',
          error: `Falha ao executar scripts/rfb-refresh.mjs (${tipo}, exitCode=${ref.code}). O snapshot anterior em public/data/ foi preservado.`,
          avisosParciais,
          stdout,
        },
      };
    }

    // Invalida caches server-side imediatamente após publicação atômica em public/data/
    resetRtcModeCacheForTests();
    resetMapaD8Cache();
    resetServerDatasetCache();

    const snapshot = await lerResumoSnapshotAtual();
    const codigo = avisosParciais.length > 0 ? 'ATUALIZADO_COM_AVISOS' : 'ATUALIZADO_COM_SUCESSO';
    const resumo =
      avisosParciais.length > 0
        ? `Atualização "${tipo}" concluída com ${avisosParciais.length} aviso(s) parcial(is) não-bloqueante(s).`
        : `Atualização "${tipo}" concluída com sucesso e snapshot validado.`;

    return {
      status: 200,
      body: {
        ok: true,
        tipo,
        exitCode: 0,
        codigo,
        resumo,
        avisosParciais,
        snapshot,
        stdout,
      },
    };
  } catch (error: any) {
    const stdout = truncateStdout(partes.join('\n\n'));
    return {
      status: 500,
      body: {
        ok: false,
        tipo,
        codigo: 'ERRO_INTERNO_ATUALIZACAO',
        error: error?.message || 'Erro inesperado durante a execução da atualização.',
        avisosParciais: extrairAvisosParciaisStdout(stdout),
        stdout,
      },
    };
  } finally {
    isUpdating = false;
  }
}
