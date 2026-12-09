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

export type TipoOperacaoObjeto = 'MERCADORIA' | 'SERVICO' | 'IMOVEL';

export type NivelCoberturaRegra = 'CERTIFICADA' | 'PARCIAL' | 'SEM_COBERTURA';

export interface EntradaCoberturaMultidimensional {
  id: string;
  tributo: TributoCobertura;
  tipoOperacaoObjeto?: TipoOperacaoObjeto;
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
  tipoOperacaoObjeto?: TipoOperacaoObjeto;
  prefixosNcm: string[];
  exclusoesNcm?: string[];
  prefixosNbs?: string[];
  exclusoesNbs?: string[];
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

// ============================================================================
// EXTENSÕES ETAPA E3 — ENTRADAS / SAÍDAS DOS 4 MOTORES v4 (DEP-1)
// ============================================================================

export interface ValorAtributoFato {
  valor: unknown;
  proveniencia: ProveniencaAtributo;
  fonte?: string;
  valoresConflitantes?: unknown[];
}

export interface ConflitoEvidencia {
  atributo: string;
  valores: unknown[];
  motivo: string;
}

export interface PoliticaRiscoEnquadramento {
  permiteProvisoriaRegular?: boolean;
  permiteProvisoriaEmParcial?: boolean;
}

export interface EntradaEnquadramentoTrivalente {
  ncm?: string;
  tipoOperacaoObjeto?: TipoOperacaoObjeto;
  nbs?: string;
  cib?: string;
  exTipi?: string | null;
  modeloDfe: string;
  naturezaOperacao: string;
  dataFatoGerador: string;
  dataConhecimentoSistema?: string;
  jurisdicao?: string;
  regimeDestinatario?: string;
  atributos: Record<string, ValorAtributoFato | unknown>;
  conflitosDeclarados?: ConflitoEvidencia[];
  politicaRisco?: PoliticaRiscoEnquadramento;
}

export interface HipoteseElegivelComposicao {
  regraId: string;
  cClassTrib: string;
  cst: string;
  titulo: string;
  categoria: CategoriaRegraCClassTrib;
  reducaoPct: number;
  anexoLc214: string | null;
  fundamentoLegal: string;
  modelosDfePermitidos: string[];
  vigencia: VigenciaBitemporal;
}

export interface PassoTrilhaPrecedencia {
  regraPrecedenciaId: string;
  relacao: TipoRelacaoNormativa;
  dispositivo: string;
  motivo: string;
  candidatasEnvolvidas: string[];
}

export interface ResultadoComposicaoNormativa {
  decisao: 'DEFINIDA' | 'COMPOSTA' | 'REVISAO';
  vencedora: HipoteseElegivelComposicao | null;
  hipotesesCompostas: HipoteseElegivelComposicao[];
  conflitantes: HipoteseElegivelComposicao[];
  reducaoEfetivaPct: number;
  trilhaPrecedencia: PassoTrilhaPrecedencia[];
  motivo: string;
}

export type EstadoCandidatoRegra = 'ELEGIVEL' | 'POSSIVEL' | 'ELIMINADA';

export interface PredicadoPendenteAvaliacao {
  regraId: string;
  predicadoId: string;
  atributo: string;
  escopo: EscopoPredicado;
  evidenciaMinima: EvidenciaMinima;
  motivo: 'DESCONHECIDO' | 'EVIDENCIA_INSUFICIENTE_PARA_DECLARACAO' | 'FALHA_ESTRUTURAL';
  perguntaSugerida: string;
  opcoesPermitidas: OpcaoPredicadoPermitida[];
}

export interface CandidatoRegraAvaliado {
  regraId: string;
  cClassTrib: string;
  cst: string;
  titulo: string;
  categoria: CategoriaRegraCClassTrib;
  reducaoPct: number;
  estado: EstadoCandidatoRegra;
  valorTrivalente: ValorTrivalente;
  motivo: string;
  predicadosPendentes: PredicadoPendenteAvaliacao[];
  dispositivo: string;
  compativelModeloDfe: boolean;
  alertaModeloDfe?: string;
}

export interface ResultadoEnquadramentoTrivalenteV4 {
  status: StatusDecisaoTrivalente;
  cst: string | null;
  cClassTrib: string | null;
  reducaoPct: number;
  nivelCobertura: NivelCoberturaRegra;
  coberturaId: string;
  candidatos: CandidatoRegraAvaliado[];
  candidatosElegiveis: CandidatoRegraAvaliado[];
  candidatosPossiveis: CandidatoRegraAvaliado[];
  candidatosEliminados: CandidatoRegraAvaliado[];
  predicadosPendentes: PredicadoPendenteAvaliacao[];
  conflitosEvidencia: ConflitoEvidencia[];
  alertasTecnicosModeloDfe: string[];
  composicaoNormativa: ResultadoComposicaoNormativa | null;
  contextoHash: string;
  versoes: {
    regrasHashSha256: string;
    coberturaHashSha256: string;
    precedenciaHashSha256: string;
    versaoCatalogo: string;
    dataConhecimentoSistema: string;
  };
  motivoFinal: string;
}

export type NivelExigenciaCampoXml =
  | 'EXIGIDO_REJEICAO'
  | 'ALERTA_TRANSICAO'
  | 'TOLERADO'
  | 'INSUFICIENTE_ANALISE'
  | 'NAO_APLICAVEL';

export interface AchadoConformidadeTecnicaXml {
  codigo: string;
  campo: string;
  nivel: NivelExigenciaCampoXml;
  mensagem: string;
  ntReferencia: string;
}

export interface ResultadoValidacaoChaveDfe {
  valida: boolean;
  chaveLimpa: string;
  cUf?: string;
  aamm?: string;
  modelo?: string;
  cnpjOuCpf?: string;
  dvInformado?: number;
  dvCalculado?: number;
  motivoErro?: string;
}

export interface ResultadoConformidadeTecnicaXmlV4 {
  statusTecnico: StatusConformidadeTecnicaXml;
  modeloDfe: string;
  ntVersao: string;
  dataEmissao: string;
  chaveValidacao?: ResultadoValidacaoChaveDfe;
  achados: AchadoConformidadeTecnicaXml[];
  resumo: {
    rejeicoes: number;
    alertasTransicao: number;
    tolerados: number;
    insuficientes: number;
  };
}

export type TributoCicloCredito = 'ICMS' | 'IPI' | 'PIS_COFINS' | 'IBS' | 'CBS';

export type TipoEventoFiscalCredito =
  | 'CANCELAMENTO'
  | 'DEVOLUCAO_TOTAL'
  | 'DEVOLUCAO_PARCIAL'
  | 'COMPLEMENTAR'
  | 'AJUSTE_DEBITO'
  | 'AJUSTE_CREDITO'
  | 'ESTORNO_REGRA';

export interface TransicaoCicloCredito {
  ordem: number;
  de: EstadoCicloCredito;
  para: EstadoCicloCredito;
  evento: string;
  valorAnterior: number;
  valorAtual: number;
  fundamentoLegal: string;
  timestampIso: string;
}

export interface CicloCreditoTributoV4 {
  tributo: TributoCicloCredito;
  visao1FornecedorXml: {
    estado: 'DECLARADO';
    cstOuCsosn?: string;
    cClassTrib?: string;
    valorDestacado: number;
  };
  visao2EnquadramentoAdquirente: {
    regimeAdquirente: string;
    destinacao: string;
    operacaoDoacao: boolean;
    direitoMaterialCredito: boolean;
    fatorCiapParcela?: string;
    fundamentoLegal: string;
  };
  visao3EstadoCredito: {
    estado: EstadoCicloCredito;
    valorPotencial: number;
    valorApropriavel: number;
    valorAApropriarArt47: number;
    valorEstornadoGlosado: number;
    trilhaTransicoes: TransicaoCicloCredito[];
  };
}

export type MapaCicloCreditoPorTributoV4 = Record<TributoCicloCredito, CicloCreditoTributoV4>;

// ============================================================================
// EXTENSÕES ETAPA E4 — FILA DE PERGUNTAS, AUDITORIA ERP & SEGURANÇA IA (DEP-1)
// ============================================================================

export type DominioFiscalFamilia =
  | 'ALIMENTOS'
  | 'MEDICAMENTOS'
  | 'COMBUSTIVEIS'
  | 'AGROPECUARIA'
  | 'GERAL';

export interface ItemFilaPerguntasFamilia {
  itemId: string;
  codigoErp?: string;
  descricao?: string;
  entrada: EntradaEnquadramentoTrivalente;
  resultado?: ResultadoEnquadramentoTrivalenteV4;
}

export interface FamiliaItensEnquadramento {
  familiaId: string;
  dominioFiscal: DominioFiscalFamilia;
  ncmPrefixo4: string;
  naturezaOperacao: string;
  alcance: number;
  atributosDeterminantes: Record<string, unknown>;
  predicadosPendentesComuns: string[];
  itemIds: string[];
  itens: ItemFilaPerguntasFamilia[];
}

export interface HipoteseImpactadaOpcao {
  regraId: string;
  cClassTrib: string;
  titulo: string;
}

export interface EfeitoOpcaoPergunta {
  codigoOpcao: string;
  rotulo: string;
  valor: unknown;
  hipotesesEliminadas: HipoteseImpactadaOpcao[];
  hipotesesConfirmadas: HipoteseImpactadaOpcao[];
  statusResultante: StatusDecisaoTrivalente | 'INALTERADO';
  cClassTribResultante: string | null;
  efeitoResumo: string;
}

export interface PerguntaAdaptativaFamilia {
  perguntaId: string;
  familiaId: string;
  atributo: string;
  escopo: EscopoPredicado;
  evidenciaMinima: EvidenciaMinima;
  exigeComprovacaoDocumental: boolean;
  perguntaSugerida: string;
  opcoesPermitidas: OpcaoPredicadoPermitida[];
  efeitoPorOpcao: EfeitoOpcaoPergunta[];
  hipotesesEliminadasNoPiorCaso: number;
  hipotesesEliminadasNoMelhorCaso: number;
  alcance: number;
  custo: number;
  score: number;
  regrasImpactadas: string[];
  itemIdsImpactados: string[];
}

export interface EvidenciaAnexadaResposta {
  tipo: 'DOCUMENTAL' | 'CONSULTA_OFICIAL';
  referencia: string;
  hashDocumento?: string;
  validadoPor?: string;
  timestampIso?: string;
}

export interface RespostaPerguntaFamilia {
  atributo: string;
  codigoOpcao: string;
  valor: unknown;
  evidenciaAnexada?: EvidenciaAnexadaResposta | null;
  evidenciaMinimaExigida?: EvidenciaMinima;
  atributosDeterminantesAlvo?: Record<string, unknown>;
}

export interface ItemAtualizadoRespostaFamilia {
  itemId: string;
  codigoErp?: string;
  statusAnterior: StatusDecisaoTrivalente;
  statusNovo: StatusDecisaoTrivalente;
  cClassTribAnterior: string | null;
  cClassTribNovo: string | null;
  resultado: ResultadoEnquadramentoTrivalenteV4;
}

export interface ResultadoAplicacaoRespostaFamilia {
  familiaId: string;
  atributo: string;
  codigoOpcao: string;
  provenienciaAplicada: ProveniencaAtributo;
  itensAtualizados: ItemAtualizadoRespostaFamilia[];
  itensIgnoradosPorDivergenciaDeterminante: Array<{
    itemId: string;
    motivo: string;
  }>;
  resumoStatus: Record<StatusDecisaoTrivalente, number>;
}

// ----------------------------------------------------------------------------
// AUDITORIA DE CADASTRO ERP, LAYOUTS PERSISTENTES, QUARENTENA, DIFF E REIMPORTAÇÃO
// ----------------------------------------------------------------------------

export type CampoCanonicoErp =
  | 'codigoErp'
  | 'descricao'
  | 'ncm'
  | 'exTipi'
  | 'cest'
  | 'gtin'
  | 'unidade'
  | 'cstOuCsosnIcms'
  | 'cstPisCofins'
  | 'cstIbsCbs'
  | 'cClassTrib'
  | 'faturamentoAnualReais'
  | 'precoUnitarioReais'
  | 'volumeAnualEstimado'
  | 'estabelecimentoId';

export interface LayoutImportacaoErp {
  layoutId: string;
  sistemaOrigem: string;
  versao: string;
  descricao: string;
  delimitadorPreferencial?: ';' | ',' | '\t' | 'AUTO';
  colunasObrigatorias: CampoCanonicoErp[];
  mapeamentoColunas: Partial<Record<CampoCanonicoErp, string[]>>;
}

export interface LinhaQuarentenaErp {
  numeroLinha: number;
  linhaOriginal: string;
  arquivoHash: string;
  codigoErpDetectado?: string;
  motivos: string[];
}

export interface ChaveCanonicaItemErp {
  empresaId: string;
  estabelecimentoId?: string;
  sistemaOrigem: string;
  codigoErp: string;
  chaveCanonica: string;
}

export interface ItemCadastroErpNormalizado extends ChaveCanonicaItemErp {
  numeroLinha: number;
  arquivoHash: string;
  descricao: string;
  ncm: string;
  exTipi?: string | null;
  cest?: string | null;
  gtin?: string | null;
  unidade?: string | null;
  cstOuCsosnIcms?: string | null;
  cstPisCofins?: string | null;
  cstIbsCbs?: string | null;
  cClassTrib?: string | null;
  faturamentoAnualReais: number;
  atributosFato?: Record<string, ValorAtributoFato | unknown>;
  sinalizacaoNcmSuspeita?: boolean;
  modeloDfe?: string;
  naturezaOperacao?: string;
  dataFatoGerador?: string;
}

export interface ResultadoImportacaoLayoutErp {
  statusLayout: 'OK' | 'REMAPEAMENTO_NECESSARIO';
  layoutId: string;
  sistemaOrigem: string;
  delimitadorDetectado: ';' | ',' | '\t';
  arquivoHash: string;
  colunasDetectadas: string[];
  colunasAusentes: string[];
  colunasDesconhecidas: string[];
  itensValidos: ItemCadastroErpNormalizado[];
  linhasQuarentena: LinhaQuarentenaErp[];
}

export interface ContextoAuditoriaErp {
  empresaId: string;
  estabelecimentoId?: string;
  regimeEmpresa: string;
  jurisdicao?: string;
  dataFatoGerador: string;
  dataConhecimentoSistema?: string;
  cenarioAliquota?: 'TRANSICAO_2027' | 'PLENA_2033';
  aliquotaReferenciaPct?: number;
  ncmMapa?: Set<string> | Record<string, unknown>;
  reformaMapa?: Map<string, { c: string; cst: string; tt?: string; red?: boolean }> | Record<string, { c: string; cst: string; tt?: string; red?: boolean }>;
  datasetNcm?: unknown;
  consultasAutomaticasDisponiveis?: string[];
  politicaRisco?: PoliticaRiscoEnquadramento;
}

export interface AchadoAuditoriaErp {
  nivel: 'FORMAL' | 'MATERIAL' | 'ENQUADRAMENTO';
  codigo: string;
  severidade: 'ALTA' | 'MEDIA' | 'BAIXA';
  mensagem: string;
}

export interface ResultadoItemAuditoriaErp {
  chaveCanonica: string;
  empresaId: string;
  estabelecimentoId?: string;
  sistemaOrigem: string;
  codigoErp: string;
  descricao: string;
  classe: ClasseAuditoriaCadastroErp;
  prioridadeRisco: number;
  materialidadeFinanceiraReais: number;
  aliquotaReferenciaPct: number;
  alcanceFamilia: number;
  familiaId?: string;
  erpInformado: {
    ncm: string;
    cstOuCsosnIcms?: string | null;
    cstIbsCbs?: string | null;
    cClassTrib?: string | null;
    reducaoErpPct: number;
  };
  sugestaoMotor: {
    statusDecisao: StatusDecisaoTrivalente;
    cst: string | null;
    cClassTrib: string | null;
    reducaoPct: number;
    nivelCobertura: NivelCoberturaRegra;
    ncmSugerido?: string | null;
    motivoFinal: string;
  };
  auditoriaFormal: {
    ncmValido: boolean;
    cstIcmsCoerenteRegime: boolean;
    cClassTribExistenteEVigente: boolean;
    cstIbsCbsCoerenteCClassTrib: boolean;
    achados: AchadoAuditoriaErp[];
  };
  auditoriaMaterial: {
    ncmSuspeita: boolean;
    gtinValido: boolean;
    cestFormatoValido: boolean;
    possuiDuplicidadeConflitanteDescricaoOuGtin: boolean;
    achados: AchadoAuditoriaErp[];
  };
  auditoriaEnquadramento: ResultadoEnquadramentoTrivalenteV4;
}

export interface ResultadoAuditoriaCadastroErpLote {
  empresaId: string;
  dataFatoGerador: string;
  cenarioAliquota: 'TRANSICAO_2027' | 'PLENA_2033';
  aliquotaReferenciaPct: number;
  itensOrdenados: ResultadoItemAuditoriaErp[];
  resumoPorClasse: Record<ClasseAuditoriaCadastroErp, number>;
  materialidadeTotalRiscoReais: number;
  materialidadeTotalOportunidadeReais: number;
  familiasPerguntas: FamiliaItensEnquadramento[];
  filaPerguntasAdaptativas: PerguntaAdaptativaFamilia[];
}

export interface AprovacaoItemErp {
  chaveCanonica: string;
  codigoErp?: string;
  statusAprovacao: 'APROVADO' | 'PENDENTE' | 'REJEITADO';
  responsavelNome?: string;
  responsavelCrc?: string;
  aprovadoEmIso?: string;
  justificativa?: string;
  evidenciaReferencia?: string;
}

export interface DiffCampoErp {
  campo: 'ncm' | 'cstIbsCbs' | 'cClassTrib' | 'reducaoPct';
  antes: string;
  depois: string;
}

export interface ItemDiffRetornoErp {
  chaveCanonica: string;
  codigoErp: string;
  descricao: string;
  classeAuditoria: ClasseAuditoriaCadastroErp;
  responsavelNome: string;
  responsavelCrc: string;
  aprovadoEmIso: string;
  justificativa: string;
  evidenciaReferencia: string;
  alteracoes: DiffCampoErp[];
  valoresAprovados: {
    ncm: string;
    cstIbsCbs: string;
    cClassTrib: string;
    reducaoPct: number;
  };
}

export interface ItemExcluidoRetornoErp {
  chaveCanonica: string;
  codigoErp: string;
  motivoExclusao: string;
}

export interface ResultadoDiffRetornoErp {
  layoutDestino: string;
  geradoEmIso: string;
  pacoteHashSha256: string;
  itensIncluidos: ItemDiffRetornoErp[];
  excluidosPorPendencia: ItemExcluidoRetornoErp[];
  dryRun: {
    aptoParaExportacao: boolean;
    totalAuditados: number;
    totalIncluidos: number;
    totalExcluidos: number;
    materialidadeAprovadaReais: number;
    alertasDryRun: string[];
  };
  csvPreview: string;
}

export interface DivergenciaReimportacaoErp {
  chaveCanonica: string;
  codigoErp: string;
  campo: string;
  esperado: string;
  encontradoNoErp: string;
}

export interface ResultadoVerificacaoReimportacaoErp {
  conforme100Porcento: boolean;
  totalEsperado: number;
  totalConferidoComSucesso: number;
  taxaConformidadePct: number;
  itensAusentes: string[];
  divergenciasRemanescentes: DivergenciaReimportacaoErp[];
}

// ----------------------------------------------------------------------------
// DEFESA ANTI-PROMPT-INJECTION & EXTRAÇÃO DE ATRIBUTOS COM CITAÇÃO LITERAL
// ----------------------------------------------------------------------------

export type OrigemDocumentoExterno =
  | 'XML_INFCPL'
  | 'XML_XPROD'
  | 'PDF_FICHA_TECNICA'
  | 'CSV_ERP'
  | 'TEXTO_LIVRE';

export type SeveridadeAlertaInjecao = 'CRITICA' | 'ALTA' | 'MEDIA';

export interface AlertaPromptInjection {
  padrao: string;
  categoria:
    | 'OVERRIDE_INSTRUCOES'
    | 'INDUCAO_ENQUADRAMENTO'
    | 'EXFILTRACAO_SEGREDO'
    | 'TAG_CONTROLE_PROMPT'
    | 'CARACTERES_OCULTOS';
  trechoSuspeito: string;
  severidade: SeveridadeAlertaInjecao;
}

export interface ResultadoSanitizacaoDocumentoExterno {
  origem: OrigemDocumentoExterno;
  hashDocumento: string;
  textoSanitizado: string;
  textoDelimitado: string;
  truncado: boolean;
  comprimentoOriginal: number;
  comprimentoFinal: number;
  possuiInjecaoDetectada: boolean;
  alertasInjecao: AlertaPromptInjection[];
}

export interface AtributoExtraidoIaBruto {
  atributo: string;
  valor: unknown;
  trechoLiteralCitado: string;
  localizacao: string;
  fonteDocumento: string;
  cClassTrib?: unknown;
  cst?: unknown;
  estado?: unknown;
  statusDecisao?: unknown;
  comando?: unknown;
}

export interface EvidenciaCitacaoDocumento {
  trechoLiteralCitado: string;
  localizacao: string;
  fonteDocumento: string;
  hashDocumento: string;
}

export interface EvidenciaAtributoExtraidoIa {
  atributo: string;
  valor: unknown;
  estado: 'DECLARADO' | 'DESCONHECIDO';
  proveniencia: 'DECLARADO' | 'DESCONHECIDO';
  origem?: 'IA_EXTRAIDA_AGUARDANDO_VALIDACAO';
  motivo: 'CITACAO_LITERAL_VALIDADA' | 'CITACAO_AUSENTE_OU_NAO_LOCALIZADA' | 'CAMPO_PROIBIDO_IA';
  evidencia: EvidenciaCitacaoDocumento | null;
}

export interface RejeicaoSegurancaIa {
  indice: number;
  atributo: string;
  motivo: string;
  detalhe: string;
}

export interface ResultadoValidacaoExtracaoIa {
  schemaValido: boolean;
  hashDocumento: string;
  atributosConvertidos: EvidenciaAtributoExtraidoIa[];
  mapaAtributosFato: Record<string, ValorAtributoFato>;
  rejeicoesSeguranca: RejeicaoSegurancaIa[];
  alertasInjecaoDocumento: AlertaPromptInjection[];
}


