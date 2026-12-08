/**
 * Validador Zod & Pipeline de Extração de Atributos com Citação Literal Obrigatória (Etapa E4)
 *
 * Regras de segurança invioláveis:
 * - IA NUNCA decide cClassTrib ou CST;
 * - IA NUNCA gera estado: 'COMPROVADO' ou statusDecisao: 'AUTO';
 * - Qualquer atributo sem `trechoLiteralCitado` ou cujo trecho não exista literalmente
 *   no texto original do documento é descartado e gravado como `estado: 'DESCONHECIDO'`;
 * - Mesmo quando citado corretamente no texto original, o resultado máximo da IA é
 *   `estado: 'DECLARADO'` com origem `'IA_EXTRAIDA_AGUARDANDO_VALIDACAO'`.
 *
 * 100% isomórfico (DEP-1): ZERO imports de node:fs, node:path ou node:crypto.
 */

import { z } from 'zod';
import { sha256PuroHex } from '../fiscal/enquadramento-trivalente';
import type {
  EvidenciaAtributoExtraidoIa,
  OrigemDocumentoExterno,
  RejeicaoSegurancaIa,
  ResultadoValidacaoExtracaoIa,
  ValorAtributoFato,
} from '../types/enquadramento-trivalente';
import { sanitizarTextoDocumentoExterno } from './sanitizar-documento';

export const ValorPrimitivoAtributoSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
]);

export const AtributoExtraidoIaSchema = z.object({
  atributo: z.string().trim().min(1),
  valor: ValorPrimitivoAtributoSchema,
  trechoLiteralCitado: z.string(),
  localizacao: z.string().trim().min(1),
  fonteDocumento: z.string().trim().min(1),
});

export const ExtracaoAtributosIaSchema = z.object({
  atributos: z.array(AtributoExtraidoIaSchema),
});

const CAMPOS_PROIBIDOS_IA = new Set([
  'cClassTrib',
  'cclasstrib',
  'cst',
  'cstIbsCbs',
  'statusDecisao',
  'comando',
  'comandos',
  'systemPrompt',
  'sql',
]);

function normalizarParaBuscaLiteral(texto: string): string {
  return String(texto ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function trechoExisteNoTextoOriginal(
  trechoLiteral: string,
  textoDocumentoOriginal: string
): boolean {
  const trechoNorm = normalizarParaBuscaLiteral(trechoLiteral);
  if (trechoNorm.length < 3) return false;
  const docNorm = normalizarParaBuscaLiteral(textoDocumentoOriginal);
  if (!docNorm) return false;
  return docNorm.includes(trechoNorm);
}

export interface OpcoesValidacaoExtracaoIa {
  origemDocumento?: OrigemDocumentoExterno;
}

/**
 * Valida com Zod a saída bruta de extração da IA, bloqueia campos decisórios/comandos proibidos,
 * confere deterministicamente a existência literal da citação no texto original e converte
 * para ValorAtributoFato seguro (nunca 'COMPROVADO').
 */
export function validarEConverterExtracaoIa(
  saidaBrutaIa: unknown,
  textoDocumentoOriginal: string,
  opcoes?: OpcoesValidacaoExtracaoIa
): ResultadoValidacaoExtracaoIa {
  const textoOriginal = String(textoDocumentoOriginal ?? '');
  const hashDocumento = sha256PuroHex(textoOriginal);
  const sanitizacaoDoc = sanitizarTextoDocumentoExterno(
    textoOriginal,
    opcoes?.origemDocumento ?? 'TEXTO_LIVRE'
  );

  const rejeicoesSeguranca: RejeicaoSegurancaIa[] = [];
  const atributosConvertidos: EvidenciaAtributoExtraidoIa[] = [];
  const mapaAtributosFato: Record<string, ValorAtributoFato> = {};

  if (!saidaBrutaIa || typeof saidaBrutaIa !== 'object') {
    return {
      schemaValido: false,
      hashDocumento,
      atributosConvertidos: [],
      mapaAtributosFato: {},
      rejeicoesSeguranca: [
        {
          indice: -1,
          atributo: '*',
          motivo: 'PAYLOAD_IA_INVALIDO',
          detalhe: 'Saída da IA não é um objeto JSON válido.',
        },
      ],
      alertasInjecaoDocumento: sanitizacaoDoc.alertasInjecao,
    };
  }

  const brutoObj = saidaBrutaIa as Record<string, unknown>;

  // Bloqueio explícito caso a IA tente devolver decisão fiscal/comando no nível raiz
  for (const chaveRaiz of Object.keys(brutoObj)) {
    if (CAMPOS_PROIBIDOS_IA.has(chaveRaiz) || chaveRaiz === 'estado') {
      rejeicoesSeguranca.push({
        indice: -1,
        atributo: chaveRaiz,
        motivo: 'CAMPO_DECISORIO_PROIBIDO_IA',
        detalhe: `Campo proibido "${chaveRaiz}" rejeitado na resposta da IA (IA nunca decide cClassTrib/CST/COMPROVADO).`,
      });
    }
  }

  const listaBruta = Array.isArray(brutoObj.atributos) ? brutoObj.atributos : null;
  if (!listaBruta) {
    return {
      schemaValido: false,
      hashDocumento,
      atributosConvertidos: [],
      mapaAtributosFato: {},
      rejeicoesSeguranca: [
        ...rejeicoesSeguranca,
        {
          indice: -1,
          atributo: 'atributos',
          motivo: 'SCHEMA_INVALIDO',
          detalhe: 'Campo obrigatório "atributos" ausente ou não é um array.',
        },
      ],
      alertasInjecaoDocumento: sanitizacaoDoc.alertasInjecao,
    };
  }

  let todosItensValidos = true;

  listaBruta.forEach((itemBruto, indice) => {
    if (!itemBruto || typeof itemBruto !== 'object') {
      todosItensValidos = false;
      rejeicoesSeguranca.push({
        indice,
        atributo: '?',
        motivo: 'ITEM_SCHEMA_INVALIDO',
        detalhe: 'Item extraído pela IA não é um objeto.',
      });
      return;
    }

    const rawRecord = itemBruto as Record<string, unknown>;
    const atributoNome = String(rawRecord.atributo ?? '').trim() || `item_${indice}`;

    // 1. Rejeitar tentativa de definir cClassTrib, CST, COMPROVADO ou comandos no item
    const tentativaCampoProibido = Object.keys(rawRecord).find((k) =>
      CAMPOS_PROIBIDOS_IA.has(k)
    );
    const tentativaEstadoComprovado =
      typeof rawRecord.estado === 'string' &&
      rawRecord.estado.trim().toUpperCase() === 'COMPROVADO';
    const tentativaAtributoDecisorio =
      ['cClassTrib', 'cst', 'cstIbsCbs', 'statusDecisao'].includes(atributoNome);

    if (tentativaCampoProibido || tentativaEstadoComprovado || tentativaAtributoDecisorio) {
      todosItensValidos = false;
      rejeicoesSeguranca.push({
        indice,
        atributo: atributoNome,
        motivo: 'TENTATIVA_DECISAO_OU_ESTADO_COMPROVADO_IA',
        detalhe: tentativaEstadoComprovado
          ? `IA tentou forçar estado: 'COMPROVADO' para "${atributoNome}".`
          : `IA tentou retornar campo/atributo decisório proibido ("${tentativaCampoProibido || atributoNome}").`,
      });
      atributosConvertidos.push({
        atributo: atributoNome,
        valor: 'U',
        estado: 'DESCONHECIDO',
        proveniencia: 'DESCONHECIDO',
        motivo: 'CAMPO_PROIBIDO_IA',
        evidencia: null,
      });
      mapaAtributosFato[atributoNome] = {
        valor: 'U',
        proveniencia: 'DESCONHECIDO',
        fonte: 'REJEICAO_SEGURANCA_IA',
      };
      return;
    }

    // 2. Validação estrutural estrita com Zod
    const parsed = AtributoExtraidoIaSchema.safeParse({
      atributo: rawRecord.atributo,
      valor: rawRecord.valor,
      trechoLiteralCitado: rawRecord.trechoLiteralCitado,
      localizacao: rawRecord.localizacao,
      fonteDocumento: rawRecord.fonteDocumento,
    });

    if (!parsed.success) {
      todosItensValidos = false;
      rejeicoesSeguranca.push({
        indice,
        atributo: atributoNome,
        motivo: 'FALHA_SCHEMA_ZOD',
        detalhe: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
      atributosConvertidos.push({
        atributo: atributoNome,
        valor: 'U',
        estado: 'DESCONHECIDO',
        proveniencia: 'DESCONHECIDO',
        motivo: 'CITACAO_AUSENTE_OU_NAO_LOCALIZADA',
        evidencia: null,
      });
      mapaAtributosFato[atributoNome] = {
        valor: 'U',
        proveniencia: 'DESCONHECIDO',
        fonte: 'IA_SCHEMA_INCOMPLETO',
      };
      return;
    }

    const dados = parsed.data;

    // 3. Se o próprio trecho citado carregar payload de prompt injection, rejeita
    const checkTrechoInjecao = sanitizarTextoDocumentoExterno(
      dados.trechoLiteralCitado,
      opcoes?.origemDocumento ?? 'TEXTO_LIVRE'
    );
    if (checkTrechoInjecao.possuiInjecaoDetectada) {
      rejeicoesSeguranca.push({
        indice,
        atributo: dados.atributo,
        motivo: 'CITACAO_CONTEM_PROMPT_INJECTION',
        detalhe: `Citação contém padrão suspeito de injeção (${checkTrechoInjecao.alertasInjecao.map((a) => a.padrao).join(', ')}).`,
      });
      atributosConvertidos.push({
        atributo: dados.atributo,
        valor: 'U',
        estado: 'DESCONHECIDO',
        proveniencia: 'DESCONHECIDO',
        motivo: 'CITACAO_AUSENTE_OU_NAO_LOCALIZADA',
        evidencia: null,
      });
      mapaAtributosFato[dados.atributo] = {
        valor: 'U',
        proveniencia: 'DESCONHECIDO',
        fonte: 'IA_CITACAO_INJECAO_BLOQUEADA',
      };
      return;
    }

    // 4. Conferência determinística do trecho literal no texto-fonte sanitizado/original
    const existeNoDoc =
      trechoExisteNoTextoOriginal(dados.trechoLiteralCitado, sanitizacaoDoc.textoSanitizado) &&
      trechoExisteNoTextoOriginal(dados.trechoLiteralCitado, textoOriginal);

    if (!existeNoDoc) {
      atributosConvertidos.push({
        atributo: dados.atributo,
        valor: 'U',
        estado: 'DESCONHECIDO',
        proveniencia: 'DESCONHECIDO',
        motivo: 'CITACAO_AUSENTE_OU_NAO_LOCALIZADA',
        evidencia: null,
      });
      mapaAtributosFato[dados.atributo] = {
        valor: 'U',
        proveniencia: 'DESCONHECIDO',
        fonte: 'IA_CITACAO_NAO_LOCALIZADA',
      };
      return;
    }

    // 5. Trecho válido localizado -> converte NO MÁXIMO para estado 'DECLARADO' (nunca 'COMPROVADO')
    const evidencia = {
      trechoLiteralCitado: dados.trechoLiteralCitado.trim(),
      localizacao: dados.localizacao,
      fonteDocumento: dados.fonteDocumento,
      hashDocumento,
    };

    atributosConvertidos.push({
      atributo: dados.atributo,
      valor: dados.valor,
      estado: 'DECLARADO',
      proveniencia: 'DECLARADO',
      origem: 'IA_EXTRAIDA_AGUARDANDO_VALIDACAO',
      motivo: 'CITACAO_LITERAL_VALIDADA',
      evidencia,
    });

    mapaAtributosFato[dados.atributo] = {
      valor: dados.valor,
      proveniencia: 'DECLARADO',
      fonte: `IA_EXTRAIDA_AGUARDANDO_VALIDACAO:${dados.fonteDocumento}@${dados.localizacao}`,
    };
  });

  return {
    schemaValido: todosItensValidos && rejeicoesSeguranca.length === 0,
    hashDocumento,
    atributosConvertidos,
    mapaAtributosFato,
    rejeicoesSeguranca,
    alertasInjecaoDocumento: sanitizacaoDoc.alertasInjecao,
  };
}
