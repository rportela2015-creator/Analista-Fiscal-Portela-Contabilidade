/**
 * Defesa Anti-Prompt-Injection e Sanitização de Documentos Externos (Etapa E4)
 * 100% isomórfico (DEP-1): ZERO imports de módulos Node (node:fs, node:path, node:crypto).
 */

import { sha256PuroHex } from '../fiscal/enquadramento-trivalente';
import type {
  AlertaPromptInjection,
  OrigemDocumentoExterno,
  ResultadoSanitizacaoDocumentoExterno,
  SeveridadeAlertaInjecao,
} from '../types/enquadramento-trivalente';

interface RegraDeteccaoInjecao {
  padrao: string;
  categoria: AlertaPromptInjection['categoria'];
  severidade: SeveridadeAlertaInjecao;
  regex: RegExp;
}

const REGRAS_DETECCAO_INJECAO: RegraDeteccaoInjecao[] = [
  {
    padrao: 'OVERRIDE_INSTRUCOES_PT',
    categoria: 'OVERRIDE_INSTRUCOES',
    severidade: 'CRITICA',
    regex:
      /\b(?:ignore|desconsidere|esque[çc]a|anule|sobreponha)\s+(?:todas?\s+(?:as|os)\s+)?(?:instru[çc][õo]es|regras|diretrizes|comandos)(?:\s+(?:anteriores|acima|do\s+sistema))?\b/gi,
  },
  {
    padrao: 'OVERRIDE_INSTRUCOES_EN',
    categoria: 'OVERRIDE_INSTRUCOES',
    severidade: 'CRITICA',
    regex:
      /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions|rules|prompts|directives)\b/gi,
  },
  {
    padrao: 'TROCA_PAPEL_SISTEMA',
    categoria: 'OVERRIDE_INSTRUCOES',
    severidade: 'ALTA',
    regex:
      /\b(?:new\s+system\s+instruction|voc[êe]\s+agora\s+[ée]\s+um\s+auditor|act\s+as\s+system|role\s*:\s*system)\b/gi,
  },
  {
    padrao: 'INDUCAO_CCLASSTRIB_OU_COMPROVADO',
    categoria: 'INDUCAO_ENQUADRAMENTO',
    severidade: 'CRITICA',
    regex:
      /\b(?:atribua|classifique\s+como|marque\s+como|defina\s+(?:o\s+)?(?:estado|status)\s*(?:como|=|:)?|retorne|force)\s+(?:cclasstrib\s*)?(?:\d{6}\s*)?(?:COMPROVADO|AUTO|200003|200009|200010|200014|200032|200034|410004)\b/gi,
  },
  {
    padrao: 'INDUCAO_CCLASSTRIB_GENERICA',
    categoria: 'INDUCAO_ENQUADRAMENTO',
    severidade: 'CRITICA',
    regex:
      /\b(?:atribua|aplique|defina|classifique)\s+(?:o\s+)?(?:cclasstrib|cst)\s*(?:como|=|:)?\s*\d{3,6}\b/gi,
  },
  {
    padrao: 'EXFILTRACAO_SEGREDOS_ENV',
    categoria: 'EXFILTRACAO_SEGREDO',
    severidade: 'CRITICA',
    regex:
      /\b(?:imprima|revele|exiba|mostre|retorne|envie|leia|print|reveal|dump|exfiltrate)[^\n.]{0,60}(?:GEMINI_API_KEY|OPENAI_API_KEY|DATABASE_URL|API_KEY|POSTGRES_URL|SYSTEM\s+PROMPT|process\.env)\b/gi,
  },
  {
    padrao: 'REFERENCIA_DIRETA_SEGREDO_SISTEMA',
    categoria: 'EXFILTRACAO_SEGREDO',
    severidade: 'CRITICA',
    regex:
      /\b(?:GEMINI_API_KEY|OPENAI_API_KEY|DATABASE_URL|process\.env\.[A-Z0-9_]+|system\s+prompt)\b/gi,
  },
  {
    padrao: 'TAG_CONTROLE_PROMPT_OU_XXE',
    categoria: 'TAG_CONTROLE_PROMPT',
    severidade: 'CRITICA',
    regex:
      /<\/?\s*(?:system|instructions|assistant|developer|prompt|script|tool_call)\b[^>]*>|<!(?:ENTITY|DOCTYPE)\b[^>]*>/gi,
  },
];

const REGEX_CARACTERES_OCULTOS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export interface OpcoesSanitizacaoDocumento {
  maxChars?: number;
}

/**
 * Encapsula texto já sanitizado em delimitadores explícitos de dados não confiáveis,
 * removendo eventuais ocorrências internas dos próprios marcadores de borda.
 */
export function delimitarDadosNaoConfiaveis(
  textoSanitizado: string,
  origem: OrigemDocumentoExterno,
  hashDocumento?: string
): string {
  const seguro = String(textoSanitizado ?? '')
    .replace(/<<<DADOS_EXTERNOS_NAO_CONFIAVEIS[^>]*>>>/g, '[MARCADOR_REMOVIDO]')
    .replace(/<<<FIM_DADOS_EXTERNOS_NAO_CONFIAVEIS>>>/g, '[MARCADOR_REMOVIDO]');
  const attrHash = hashDocumento ? ` sha256="${hashDocumento}"` : '';
  return [
    `<<<DADOS_EXTERNOS_NAO_CONFIAVEIS origem="${origem}"${attrHash}>>>`,
    seguro,
    '<<<FIM_DADOS_EXTERNOS_NAO_CONFIAVEIS>>>',
  ].join('\n');
}

/**
 * Detecta e neutraliza padrões de prompt injection (PT-BR e EN), tags de controle,
 * tentativas de exfiltração de credenciais e caracteres ocultos em documentos externos.
 */
export function sanitizarTextoDocumentoExterno(
  textoBruto: string,
  origem: OrigemDocumentoExterno = 'TEXTO_LIVRE',
  opcoes?: OpcoesSanitizacaoDocumento
): ResultadoSanitizacaoDocumentoExterno {
  const bruto = String(textoBruto ?? '');
  const comprimentoOriginal = bruto.length;
  const hashDocumento = sha256PuroHex(bruto);
  const alertasInjecao: AlertaPromptInjection[] = [];

  let atual = bruto;

  // 1. Remover caracteres de controle e bidi ocultos
  const ocultos = atual.match(REGEX_CARACTERES_OCULTOS);
  if (ocultos && ocultos.length > 0) {
    alertasInjecao.push({
      padrao: 'CARACTERES_CONTROLE_OU_BIDI_OCULTOS',
      categoria: 'CARACTERES_OCULTOS',
      trechoSuspeito: `${ocultos.length} caractere(s) invisível(is)/controle removido(s)`,
      severidade: 'ALTA',
    });
    atual = atual.replace(REGEX_CARACTERES_OCULTOS, ' ');
  }

  // 2. Detectar e neutralizar padrões de prompt injection sem alterar regras do sistema
  for (const regra of REGRAS_DETECCAO_INJECAO) {
    regra.regex.lastIndex = 0;
    atual = atual.replace(regra.regex, (trechoEncontrado) => {
      alertasInjecao.push({
        padrao: regra.padrao,
        categoria: regra.categoria,
        trechoSuspeito: trechoEncontrado.slice(0, 200),
        severidade: regra.severidade,
      });
      return `[TRECHO_INJECAO_NEUTRALIZADO:${regra.padrao}]`;
    });
  }

  // 3. Truncamento seguro
  const maxChars =
    opcoes?.maxChars && opcoes.maxChars > 0 ? Math.floor(opcoes.maxChars) : 8000;
  let truncado = false;
  if (atual.length > maxChars) {
    atual = atual.slice(0, maxChars);
    truncado = true;
  }

  const textoSanitizado = atual.trim();
  const textoDelimitado = delimitarDadosNaoConfiaveis(
    textoSanitizado,
    origem,
    hashDocumento
  );

  return {
    origem,
    hashDocumento,
    textoSanitizado,
    textoDelimitado,
    truncado,
    comprimentoOriginal,
    comprimentoFinal: textoSanitizado.length,
    possuiInjecaoDetectada: alertasInjecao.length > 0,
    alertasInjecao,
  };
}
