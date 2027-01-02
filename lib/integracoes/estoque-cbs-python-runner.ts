/**
 * Executor Node.js (server-only) para o worker Python do Motor Estoque CBS v2.0.
 * Isola imports `node:child_process`, `node:fs` e `node:path` fora de `lib/fiscal/*`
 * preservando integralmente a fronteira isomórfica DEP-1.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export class MotorEstoqueCbsBridgeError extends Error {
  public readonly codigo: string;

  constructor(codigo: string, mensagem: string) {
    super(mensagem);
    this.name = 'MotorEstoqueCbsBridgeError';
    this.codigo = codigo;
  }
}

export function resolverExecutavelPythonEstoque(rootDir?: string): string {
  const root = rootDir ? resolve(rootDir) : process.cwd();
  const winVenv = join(root, '.venv-estoque', 'Scripts', 'python.exe');
  if (existsSync(winVenv)) {
    return winVenv;
  }
  const posixVenv = join(root, '.venv-estoque', 'bin', 'python');
  if (existsSync(posixVenv)) {
    return posixVenv;
  }
  return 'python';
}

export async function invocarWorkerEstoqueCbsPython(
  payloadJson: string,
  opcoes?: {
    rootDir?: string;
    timeoutMs?: number;
    action?: 'calcular' | 'parse-planilha' | 'gerar-dossie';
  }
): Promise<string> {
  const root = opcoes?.rootDir ? resolve(opcoes.rootDir) : process.cwd();
  const timeoutMs = opcoes?.timeoutMs ?? 30_000;
  const action = opcoes?.action ?? 'calcular';

  const pythonExe = resolverExecutavelPythonEstoque(root);
  const workerScript = join(root, 'scripts', 'estoque_cbs_worker.py');

  if (!existsSync(workerScript)) {
    throw new MotorEstoqueCbsBridgeError(
      'WORKER_AUSENTE',
      'Worker Python do Motor Estoque CBS não encontrado no ambiente.'
    );
  }

  return new Promise<string>((resolvePromise, rejectPromise) => {
    const child = spawn(pythonExe, [workerScript, '--action', action], {
      cwd: root,
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
      },
    });

    const MAX_STDOUT_BYTES = 64 * 1024 * 1024;
    const MAX_STDERR_BYTES = 1 * 1024 * 1024;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let finalizado = false;

    const timer = setTimeout(() => {
      if (finalizado) return;
      finalizado = true;
      try {
        child.kill('SIGTERM');
      } catch {
        /* processo já encerrado */
      }
      rejectPromise(
        new MotorEstoqueCbsBridgeError(
          'TIMEOUT_MOTOR_ESTOQUE',
          `Motor Python excedeu o tempo limite de ${timeoutMs}ms.`
        )
      );
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (finalizado) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      stdoutBytes += buf.length;
      if (stdoutBytes > MAX_STDOUT_BYTES) {
        finalizado = true;
        clearTimeout(timer);
        try {
          child.kill('SIGTERM');
        } catch {
          /* processo já encerrado */
        }
        rejectPromise(
          new MotorEstoqueCbsBridgeError(
            'SAIDA_WORKER_EXCEDEU_LIMITE',
            'Saída do worker Python excedeu o limite máximo em memória (64 MB).'
          )
        );
        return;
      }
      stdoutChunks.push(buf);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (finalizado) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (stderrBytes < MAX_STDERR_BYTES) {
        stderrChunks.push(buf);
        stderrBytes += buf.length;
      }
    });

    child.on('error', () => {
      if (finalizado) return;
      finalizado = true;
      clearTimeout(timer);
      rejectPromise(
        new MotorEstoqueCbsBridgeError(
          'FALHA_SPAWN_PYTHON',
          'Falha ao iniciar o executável Python do motor de estoque.'
        )
      );
    });

    child.stdin.on('error', () => {
      /* Ignora EPIPE caso o processo filho encerre antes de consumir todo o stdin;
         o tratamento definitivo ocorre no evento 'close'. */
    });

    child.on('close', (code: number | null) => {
      if (finalizado) return;
      finalizado = true;
      clearTimeout(timer);

      const stdoutText = Buffer.concat(stdoutChunks).toString('utf8').trim();
      const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();

      if (code !== 0) {
        if (stderrText) {
          try {
            const erroJson = JSON.parse(stderrText) as {
              codigo?: string;
              mensagem?: string;
            };
            if (erroJson?.codigo && erroJson?.mensagem) {
              rejectPromise(
                new MotorEstoqueCbsBridgeError(erroJson.codigo, erroJson.mensagem)
              );
              return;
            }
          } catch {
            /* stderr texto bruto */
          }
        }
        rejectPromise(
          new MotorEstoqueCbsBridgeError(
            'ERRO_EXECUCAO_WORKER',
            `Worker Python encerrou com código ${code ?? 'desconhecido'}.`
          )
        );
        return;
      }

      if (!stdoutText) {
        rejectPromise(
          new MotorEstoqueCbsBridgeError(
            'SAIDA_VAZIA_WORKER',
            'Worker Python retornou stdout vazio.'
          )
        );
        return;
      }

      resolvePromise(stdoutText);
    });

    child.stdin.write(payloadJson, 'utf8');
    child.stdin.end();
  });
}

export async function parsePlanilhaXlsxViaPython(
  buffer: Buffer,
  opcoes?: {
    rootDir?: string;
    timeoutMs?: number;
  }
): Promise<{
  headers: string[];
  linhas: Array<Record<string, string>>;
  totalLinhas: number;
  abaSelecionada?: string;
  abasDisponiveis?: string[];
}> {
  const stdoutText = await invocarWorkerEstoqueCbsPython(
    JSON.stringify({ xlsxBase64: buffer.toString('base64') }),
    {
      rootDir: opcoes?.rootDir,
      timeoutMs: opcoes?.timeoutMs,
      action: 'parse-planilha',
    }
  );
  const parsed = JSON.parse(stdoutText) as {
    ok?: boolean;
    headers?: string[];
    linhas?: Array<Record<string, string>>;
    totalLinhas?: number;
    abaSelecionada?: string;
    abasDisponiveis?: string[];
    mensagem?: string;
  };
  if (!parsed?.ok) {
    throw new MotorEstoqueCbsBridgeError(
      'ERRO_PARSE_XLSX',
      parsed?.mensagem || 'Falha ao ler arquivo XLSX no worker Python.'
    );
  }
  return {
    headers: Array.isArray(parsed.headers) ? parsed.headers : [],
    linhas: Array.isArray(parsed.linhas) ? parsed.linhas : [],
    totalLinhas: typeof parsed.totalLinhas === 'number' ? parsed.totalLinhas : 0,
    ...(typeof parsed.abaSelecionada === 'string' && parsed.abaSelecionada
      ? { abaSelecionada: parsed.abaSelecionada }
      : {}),
    ...(Array.isArray(parsed.abasDisponiveis)
      ? { abasDisponiveis: parsed.abasDisponiveis.map((a) => String(a)) }
      : {}),
  };
}

export interface ResultadoGeracaoDossiePython {
  zipBuffer: Buffer;
  zipSha256: string;
  tamanhoBytes: number;
  manifesto: Record<string, unknown>;
  hashesSha256Txt: string;
}

export async function gerarDossieEstoqueCbsViaPython(
  payload: Record<string, unknown>,
  opcoes?: {
    rootDir?: string;
    timeoutMs?: number;
  }
): Promise<ResultadoGeracaoDossiePython> {
  const tempZipPath = join(tmpdir(), `estoque-cbs-dossie-${randomUUID()}.zip`);
  try {
    const stdoutText = await invocarWorkerEstoqueCbsPython(
      JSON.stringify({
        ...payload,
        outputZipPath: tempZipPath,
      }),
      {
        rootDir: opcoes?.rootDir,
        timeoutMs: opcoes?.timeoutMs ?? 60_000,
        action: 'gerar-dossie',
      }
    );

    const parsed = JSON.parse(stdoutText) as {
      ok?: boolean;
      zipSha256?: string;
      tamanhoBytes?: number;
      manifesto?: Record<string, unknown>;
      hashesSha256Txt?: string;
      mensagem?: string;
    };

    if (!parsed?.ok || !parsed.zipSha256 || !parsed.manifesto || !parsed.hashesSha256Txt) {
      throw new MotorEstoqueCbsBridgeError(
        'ERRO_GERACAO_DOSSIE',
        parsed?.mensagem || 'Worker Python retornou estrutura incompleta ao gerar dossiê.'
      );
    }

    const zipBuffer = await readFile(tempZipPath);
    return {
      zipBuffer,
      zipSha256: parsed.zipSha256,
      tamanhoBytes: parsed.tamanhoBytes ?? zipBuffer.length,
      manifesto: parsed.manifesto,
      hashesSha256Txt: parsed.hashesSha256Txt,
    };
  } finally {
    await rm(tempZipPath, { force: true }).catch(() => {});
  }
}
