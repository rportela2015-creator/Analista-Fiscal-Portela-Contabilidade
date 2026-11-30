/**
 * Classificação estruturada de falhas de provedores IA (Gemini Cloud + Ollama Local)
 * e montagem de respostas HTTP claras preservando resultados determinísticos.
 */

export type CodigoErroIA =
  | 'AI_AUTH_BILLING_ERROR'
  | 'AI_QUOTA_EXCEEDED'
  | 'AI_TIMEOUT'
  | 'AI_PROVIDER_ERROR'
  | 'AI_UNAVAILABLE';

export interface ErroProvedorIA {
  codigo: CodigoErroIA;
  statusHttp: number;
  categoria: 'auth_billing' | 'quota' | 'timeout' | 'indisponivel' | 'erro_provedor';
  detalheCurto: string;
  mensagemUsuario: string;
}

function extrairTextoErro(err: unknown): { texto: string; statusNum?: number } {
  if (!err) return { texto: '' };
  if (typeof err === 'string') return { texto: err };
  const anyErr = err as Record<string, any>;
  const statusNum =
    typeof anyErr.status === 'number'
      ? anyErr.status
      : typeof anyErr.statusCode === 'number'
      ? anyErr.statusCode
      : typeof anyErr.response?.status === 'number'
      ? anyErr.response.status
      : undefined;

  const partes: string[] = [];
  if (typeof anyErr.message === 'string') partes.push(anyErr.message);
  if (typeof anyErr.code === 'string') partes.push(anyErr.code);
  if (typeof anyErr.statusText === 'string') partes.push(anyErr.statusText);
  if (typeof anyErr.error?.message === 'string') partes.push(anyErr.error.message);
  if (typeof anyErr.error?.status === 'string') partes.push(anyErr.error.status);

  if (partes.length === 0) {
    try {
      partes.push(JSON.stringify(err));
    } catch {
      partes.push(String(err));
    }
  }

  return { texto: partes.join(' | '), statusNum };
}

export function classificarErroProvedorIA(err: unknown, provedor = 'Gemini Cloud'): ErroProvedorIA {
  const { texto, statusNum } = extrairTextoErro(err);
  const norm = texto.toUpperCase();

  if (
    statusNum === 401 ||
    statusNum === 403 ||
    norm.includes('403') ||
    norm.includes('PERMISSION_DENIED') ||
    norm.includes('API_KEY_INVALID') ||
    norm.includes('API KEY NOT VALID') ||
    norm.includes('UNAUTHENTICATED') ||
    norm.includes('BILLING') ||
    norm.includes('HAS NOT BEEN USED IN PROJECT') ||
    norm.includes('DISABLED')
  ) {
    return {
      codigo: 'AI_AUTH_BILLING_ERROR',
      statusHttp: 503,
      categoria: 'auth_billing',
      detalheCurto: `Falha de autenticação/faturamento em ${provedor} (HTTP ${statusNum || 403} / PERMISSION_DENIED).`,
      mensagemUsuario: `${provedor} recusou a requisição (HTTP ${statusNum || 403} PERMISSION_DENIED / chave ou faturamento pendente).`,
    };
  }

  if (
    statusNum === 402 ||
    statusNum === 429 ||
    norm.includes('402') ||
    norm.includes('429') ||
    norm.includes('RESOURCE_EXHAUSTED') ||
    norm.includes('QUOTA') ||
    norm.includes('CREDITS ARE DEPLETED') ||
    norm.includes('RATE LIMIT')
  ) {
    return {
      codigo: 'AI_QUOTA_EXCEEDED',
      statusHttp: 503,
      categoria: 'quota',
      detalheCurto: `Cota ou créditos esgotados em ${provedor} (HTTP ${statusNum || 429} / RESOURCE_EXHAUSTED).`,
      mensagemUsuario: `${provedor} retornou limite de cota/créditos esgotados (HTTP ${statusNum || 429}).`,
    };
  }

  if (
    norm.includes('TIMEOUT') ||
    norm.includes('TIMED OUT') ||
    norm.includes('ABORTERROR') ||
    norm.includes('ETIMEDOUT')
  ) {
    return {
      codigo: 'AI_TIMEOUT',
      statusHttp: 504,
      categoria: 'timeout',
      detalheCurto: `Tempo limite excedido ao consultar ${provedor}.`,
      mensagemUsuario: `Tempo limite excedido ao aguardar resposta de ${provedor}.`,
    };
  }

  return {
    codigo: 'AI_PROVIDER_ERROR',
    statusHttp: 503,
    categoria: 'erro_provedor',
    detalheCurto: texto ? `${provedor}: ${texto.slice(0, 180)}` : `Falha ao consultar ${provedor}.`,
    mensagemUsuario: texto
      ? `Falha ao consultar ${provedor}: ${texto.slice(0, 180)}.`
      : `Falha desconhecida ao consultar ${provedor}.`,
  };
}

export function montarRespostaIndisponibilidadeIA(opts: {
  erroCloud?: unknown;
  erroOllama?: unknown;
  ollamaOnline: boolean;
  temChaveCloud: boolean;
  modoSoberano: boolean;
  contexto: string;
}): {
  status: number;
  body: {
    error: string;
    codigo: CodigoErroIA;
    provedores: {
      cloud: string;
      ollama: string;
    };
    resultadoDeterministicoPreservado: true;
  };
} {
  const ollamaResumo = !opts.ollamaOnline
    ? 'Ollama local (http://127.0.0.1:11434) está offline.'
    : opts.erroOllama
    ? classificarErroProvedorIA(opts.erroOllama, 'Ollama Local').detalheCurto
    : 'Ollama local online, porém não retornou JSON válido.';

  if (opts.modoSoberano) {
    return {
      status: 503,
      body: {
        error: `Modo de Soberania Estrita ativo (AI_SOVEREIGNTY_MODE=local_strict) para ${opts.contexto}. ${ollamaResumo} O envio para provedores externos em nuvem foi bloqueado e os resultados determinísticos foram preservados.`,
        codigo: 'AI_UNAVAILABLE',
        provedores: {
          cloud: 'Bloqueado por AI_SOVEREIGNTY_MODE=local_strict',
          ollama: ollamaResumo,
        },
        resultadoDeterministicoPreservado: true,
      },
    };
  }

  const cloudClassificado = opts.erroCloud
    ? classificarErroProvedorIA(opts.erroCloud, 'Gemini Cloud')
    : null;

  const cloudResumo = !opts.temChaveCloud
    ? 'GEMINI_API_KEY não configurada.'
    : cloudClassificado
    ? cloudClassificado.detalheCurto
    : 'Gemini Cloud não retornou resposta válida.';

  const codigoFinal: CodigoErroIA = cloudClassificado
    ? cloudClassificado.codigo
    : opts.erroOllama && opts.ollamaOnline
    ? classificarErroProvedorIA(opts.erroOllama, 'Ollama Local').codigo
    : 'AI_UNAVAILABLE';

  const statusFinal = cloudClassificado?.statusHttp || 503;

  const mensagem = [
    `Não foi possível concluir ${opts.contexto} por IA.`,
    cloudClassificado ? cloudClassificado.mensagemUsuario : cloudResumo,
    ollamaResumo,
    'As classificações e parametrizações determinísticas já calculadas foram preservadas.',
  ].join(' ');

  return {
    status: statusFinal,
    body: {
      error: mensagem,
      codigo: codigoFinal,
      provedores: {
        cloud: cloudResumo,
        ollama: ollamaResumo,
      },
      resultadoDeterministicoPreservado: true,
    },
  };
}
