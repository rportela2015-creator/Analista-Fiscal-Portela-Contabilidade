/**
 * Diagnóstico e tipos compartilhados (100% isomórfico, cliente/servidor)
 * do fluxo de atualização legal via `/api/atualizar`.
 */

export type TipoAtualizacaoLegal = 'fontes' | 'completo' | 'reforma' | 'marco-legal' | 'pipeline';

export interface RespostaAtualizacaoLegal {
  ok: boolean;
  tipo?: TipoAtualizacaoLegal;
  exitCode?: number;
  codigo?: string;
  error?: string;
  resumo?: string;
  avisosParciais?: string[];
  stdout?: string;
  snapshot?: {
    updatedAt?: string | null;
    snapshotSha256?: string | null;
    metaVersao?: string | null;
    totalArquivos?: number;
  } | null;
}

export interface DiagnosticoAtualizacaoUi {
  nivel: 'sucesso' | 'aviso' | 'erro';
  titulo: string;
  mensagem: string;
  codigo?: string;
  avisosParciais: string[];
  detalhes?: string;
}

/**
 * Extrai avisos parciais não-bloqueantes dos scripts Python (ex.: anos futuros 2027/2029/2033
 * ainda não publicados pela API da Calculadora RFB com HTTP 404, preservação de cache local).
 */
export function extrairAvisosParciaisStdout(stdout: string): string[] {
  if (!stdout) return [];
  const linhas = String(stdout).split(/\r?\n/);
  const vistos = new Set<string>();
  const avisos: string[] = [];

  for (const bruta of linhas) {
    const linha = bruta.trim();
    if (!linha) continue;

    const ehAvisoParcial =
      /^~\s+/.test(linha) ||
      /nao_publicado_pela_api|não publicado pela API/i.test(linha) ||
      /cache local preservado|usando cache/i.test(linha) ||
      /^\s*(?:!|AVISO:|WARNING:|\[aviso\])/i.test(linha);

    if (!ehAvisoParcial) continue;

    const limpa = linha.replace(/^~\s+/, '').replace(/\s+/g, ' ').slice(0, 220);
    if (!vistos.has(limpa)) {
      vistos.add(limpa);
      avisos.push(limpa);
      if (avisos.length >= 12) break;
    }
  }

  return avisos;
}

/**
 * Traduz a resposta HTTP de `/api/atualizar` para diagnóstico claro na UI (`Regras.tsx`),
 * evitando que sucessos com avisos parciais ou erros de autorização/lock fiquem ambíguos.
 */
export function diagnosticarRespostaAtualizacao(
  status: number,
  body: Partial<RespostaAtualizacaoLegal> | null
): DiagnosticoAtualizacaoUi {
  const codigo = body?.codigo;
  const avisosParciais = Array.isArray(body?.avisosParciais)
    ? body.avisosParciais.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : extrairAvisosParciaisStdout(String(body?.stdout || ''));

  if (status >= 200 && status < 300 && body?.ok) {
    const shaCurto = body.snapshot?.snapshotSha256
      ? ` (snapshot ${body.snapshot.snapshotSha256.slice(0, 12)}…)`
      : '';
    if (avisosParciais.length > 0) {
      return {
        nivel: 'aviso',
        titulo: 'Atualização concluída com avisos parciais',
        mensagem:
          body.resumo ||
          `Snapshot oficial publicado${shaCurto} e cache local recarregado, com ${avisosParciais.length} aviso(s) não-bloqueante(s) (ex.: tabelas/alíquotas de anos futuros ainda não publicadas pela Calculadora RFB).`,
        codigo: codigo || 'ATUALIZADO_COM_AVISOS',
        avisosParciais,
      };
    }

    return {
      nivel: 'sucesso',
      titulo: 'Atualização concluída e cache recarregado',
      mensagem:
        body.resumo ||
        `Fontes oficiais validadas pelos pisos e snapshot publicado${shaCurto}. Caches cliente e servidor recarregados.`,
      codigo: codigo || 'ATUALIZADO_COM_SUCESSO',
      avisosParciais: [],
    };
  }

  if (status === 403 && codigo === 'ROTA_DESATIVADA') {
    return {
      nivel: 'erro',
      titulo: 'Rota de atualização desativada no ambiente (HTTP 403)',
      mensagem:
        body?.error ||
        'A rota POST /api/atualizar está bloqueada porque ENABLE_UPDATE_ROUTE!=true. Defina ENABLE_UPDATE_ROUTE=true e UPDATE_TOKEN no .env.local ou execute npm run rfb:refresh no terminal.',
      codigo,
      avisosParciais,
    };
  }

  if (status === 401 || codigo === 'NAO_AUTORIZADO') {
    return {
      nivel: 'erro',
      titulo: 'Autenticação Bearer obrigatória (HTTP 401)',
      mensagem:
        body?.error ||
        'Informe o token administrativo (UPDATE_TOKEN) no campo Authorization: Bearer antes de disparar a atualização.',
      codigo: codigo || 'NAO_AUTORIZADO',
      avisosParciais,
    };
  }

  if (status === 403 && codigo === 'TOKEN_INVALIDO') {
    return {
      nivel: 'erro',
      titulo: 'Token de atualização inválido (HTTP 403)',
      mensagem:
        body?.error ||
        'O token Bearer informado não confere com UPDATE_TOKEN configurado no servidor.',
      codigo,
      avisosParciais,
    };
  }

  if (status === 409 || codigo === 'ATUALIZACAO_EM_ANDAMENTO') {
    return {
      nivel: 'aviso',
      titulo: 'Atualização já em andamento (HTTP 409)',
      mensagem:
        body?.error ||
        'Outra execução de atualização está utilizando o lock no servidor. Aguarde a conclusão antes de tentar novamente.',
      codigo: codigo || 'ATUALIZACAO_EM_ANDAMENTO',
      avisosParciais,
    };
  }

  if (status >= 500) {
    return {
      nivel: 'erro',
      titulo: `Falha ao executar atualização no servidor (HTTP ${status})`,
      mensagem:
        body?.error ||
        `A execução retornou código ${body?.exitCode ?? 'desconhecido'}. O snapshot anterior em public/data/ foi preservado pela publicação atômica.`,
      codigo: codigo || 'FALHA_PIPELINE_ATUALIZACAO',
      avisosParciais,
      detalhes: body?.stdout ? body.stdout.slice(-1200) : undefined,
    };
  }

  return {
    nivel: 'erro',
    titulo: `Resposta inesperada (HTTP ${status})`,
    mensagem:
      body?.error || 'Não foi possível concluir a atualização legal. Verifique o log técnico abaixo.',
    codigo,
    avisosParciais,
  };
}
