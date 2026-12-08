/**
 * Contratos TypeScript puros (DEP-1) do Motor Fiscal v4:
 * - Lógica Trivalente Kleene ('V' | 'F' | 'U') e Árvores AND / OR / NOT
 * - Bitemporalidade e Governança de Publicação
 * - Cobertura Multidimensional e Precedência Normativa (Art. 7º-A LC 214/2025)
 * - Separação Conformidade Técnica XML x Enquadramento Jurídico
 * - Ciclo de Vida do Crédito e 6 Classes de Auditoria ERP
 *
 * 100% isomórfico: ZERO imports de módulos Node (node:fs, node:path, node:crypto).
 */

export type ValorTrivalente = 'V' | 'F' | 'U';

export type ProveniencaAtributo = 'COMPROVADO' | 'DECLARADO' | 'REFUTADO' | 'DESCONHECIDO';

export type EvidenciaMinima = 'DOCUMENTAL' | 'CONSULTA_OFICIAL' | 'DECLARADO';

export type EscopoPredicado = 'PRODUTO' | 'FABRICANTE' | 'OPERACAO' | 'ADQUIRENTE' | 'DOCUMENTO';

export type OperadorPredicado = 'EQ' | 'NEQ' | 'IN' | 'NOT_IN' | 'EXISTS' | 'GTE' | 'LTE';

export interface OpcaoPredicadoPermitida {
  codigo: string;
  rotulo: string;
  valor: unknown;
}

export interface PredicadoFolha {
  tipo: 'PREDICADO';
  id: string;
  escopo: EscopoPredicado;
  atributo: string;
  operador: OperadorPredicado;
  valor: unknown;
  negado?: boolean;
  evidenciaMinima: EvidenciaMinima;
  perguntaSugerida: string;
  opcoesPermitidas: OpcaoPredicadoPermitida[];
}

export type NoCondicaoLogica =
  | { tipo: 'AND'; filhos: NoCondicaoLogica[] }
  | { tipo: 'OR'; filhos: NoCondicaoLogica[] }
  | { tipo: 'NOT'; filho: NoCondicaoLogica }
  | PredicadoFolha;

export type EstadoPublicacaoRegra = 'RASCUNHO' | 'EM_REVISAO' | 'PUBLICADA';

export interface VigenciaBitemporal {
  validFrom: string;
  validTo?: string | null;
  systemFrom: string;
  systemTo?: string | null;
}

export type TributoCobertura = 'IBS_CBS' | 'ICMS' | 'IPI' | 'PIS_COFINS';

export type NivelCoberturaRegra = 'CERTIFICADA' | 'PARCIAL' | 'SEM_COBERTURA';

export interface EntradaCoberturaMultidimensional {
  id: string;
  tributo: TributoCobertura;
  jurisdicao: string;
  prefixoNcmOuNbs: string;
  exTipi?: string | null;
  naturezaOperacao: string;
  regimesDestinatario: string[];
  vigencia: VigenciaBitemporal;
  nivel: NivelCoberturaRegra;
  anexosPesquisados: string[];
  revisadoPor: string;
  revisadoEm: string;
}

export type TipoRelacaoNormativa =
  | 'EXCLUDENTE'
  | 'COEXISTENTE'
  | 'CUMULATIVA_AUTORIZADA'
  | 'MAIOR_REDUCAO'
  | 'REVISAO_OBRIGATORIA';

export interface RegraComposicaoNormativa {
  id: string;
  grupo: string;
  dispositivo: string;
  relacao: TipoRelacaoNormativa;
  ordemCstOuInstituto: string[];
  permiteCumulacao: boolean;
  fundamentoLegal: string;
  vigencia: VigenciaBitemporal;
}

export type StatusConformidadeTecnicaXml =
  | 'CONFORME_TECNICO'
  | 'ALERTA_TRANSICAO'
  | 'INSUFICIENTE_ANALISE'
  | 'INCONSISTENCIA_TECNICA_XML';

export type EstadoCicloCredito =
  | 'NAO_APLICAVEL'
  | 'POTENCIAL_IDENTIFICADO'
  | 'DOCUMENTO_VALIDADO'
  | 'REQUISITOS_AVALIADOS'
  | 'AGUARDANDO_EXTINCAO_DEBITO'
  | 'ELEGIVEL_APROPRIACAO'
  | 'APROPRIADO'
  | 'UTILIZADO_COMPENSADO'
  | 'ESTORNADO_GLOSADO';

export type StatusDecisaoTrivalente =
  | 'AUTO'
  | 'CONDICIONADA'
  | 'REVISAO'
  | 'PROVISORIA_REGULAR';

export type ClasseAuditoriaCadastroErp =
  | 'CONVERGENTE'
  | 'ERP_MAIS_BENEFICO'
  | 'ERP_MAIS_ONEROSO'
  | 'CODIGO_INEXISTENTE_OU_VENCIDO'
  | 'NCM_SUSPEITA'
  | 'INDETERMINADO';

export interface MetadadosCatalogoV4 {
  versao: string;
  dataCompilacao: string;
  versaoTabelaOficial: string;
  reformaSha256: string;
  estadoPublicacao: EstadoPublicacaoRegra;
  hashSha256: string;
}

export type CategoriaRegraCClassTrib =
  | 'NATUREZA_OPERACAO'
  | 'BENEFICIO_PRODUTO'
  | 'RESIDUAL_INTEGRAL';

export interface RegraCClassTribV4 {
  id: string;
  categoria: CategoriaRegraCClassTrib;
  prioridadeAvaliacao: number;
  cst: string;
  cClassTrib: string;
  titulo: string;
  reducaoPct: number;
  anexoLc214: string | null;
  fundamentoLegal: string;
  modelosDfePermitidos: string[];
  prefixosNcm: string[];
  exclusoesNcm?: string[];
  exTipiPermitidas?: string[];
  naturezasOperacao?: string[];
  exigeCoberturaCertificada?: boolean;
  estadoPublicacao: EstadoPublicacaoRegra;
  vigencia: VigenciaBitemporal;
  condicoes: NoCondicaoLogica;
}

export interface CatalogoRegrasCClassTribV4 {
  meta: MetadadosCatalogoV4;
  regras: RegraCClassTribV4[];
}

export interface CatalogoCoberturaMultidimensionalV4 {
  meta: MetadadosCatalogoV4;
  coberturas: EntradaCoberturaMultidimensional[];
}

export interface CatalogoPrecedenciaNormativaV4 {
  meta: MetadadosCatalogoV4;
  regrasPrecedencia: RegraComposicaoNormativa[];
}

/**
 * Validação estrutural recursiva para árvores lógicas AND / OR / NOT / PREDICADO.
 * Impede nós vazios (ex.: AND([]), OR([])) e predicados incompletos.
 */
export function validarNoCondicaoLogica(no: NoCondicaoLogica, caminho = 'raiz'): string[] {
  const erros: string[] = [];
  if (!no || typeof no !== 'object') {
    return [`${caminho}: nó de condição inválido ou ausente`];
  }

  if (no.tipo === 'AND' || no.tipo === 'OR') {
    if (!Array.isArray(no.filhos) || no.filhos.length === 0) {
      erros.push(`${caminho}: operador ${no.tipo} não pode ter lista de filhos vazia`);
      return erros;
    }
    no.filhos.forEach((filho, idx) => {
      erros.push(...validarNoCondicaoLogica(filho, `${caminho}.${no.tipo}[${idx}]`));
    });
    return erros;
  }

  if (no.tipo === 'NOT') {
    if (!no.filho) {
      erros.push(`${caminho}: operador NOT requer filho definido`);
      return erros;
    }
    erros.push(...validarNoCondicaoLogica(no.filho, `${caminho}.NOT`));
    return erros;
  }

  if (no.tipo === 'PREDICADO') {
    if (!no.id || typeof no.id !== 'string') {
      erros.push(`${caminho}: predicado sem id válido`);
    }
    if (!no.atributo || typeof no.atributo !== 'string') {
      erros.push(`${caminho}: predicado "${no.id || '?'}" sem atributo`);
    }
    if (!no.perguntaSugerida || typeof no.perguntaSugerida !== 'string') {
      erros.push(`${caminho}: predicado "${no.id || '?'}" sem perguntaSugerida`);
    }
    if (!Array.isArray(no.opcoesPermitidas) || no.opcoesPermitidas.length === 0) {
      erros.push(`${caminho}: predicado "${no.id || '?'}" sem opcoesPermitidas`);
    }
    return erros;
  }

  erros.push(`${caminho}: tipo de nó desconhecido`);
  return erros;
}
