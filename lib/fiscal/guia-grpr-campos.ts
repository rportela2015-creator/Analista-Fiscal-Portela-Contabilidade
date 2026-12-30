/**
 * Motor puro (DEP-1) de preenchimento assistido dos campos oficiais da GR-PR (Paraná)
 * segundo a NPF nº 073/2010 (Campos 01 a 13 + Observações), NPF nº 024/2016 (FECOP),
 * RICMS/PR (Dec. nº 7.871/2017, Anexo IX Art. 11, Art. 16 e Art. 74 § 16 II; Dec. PR nº 11.314/2025
 * para Art. 16 §§ 4º e 5º).
 *
 * IMPORTANTE:
 * - Zero imports `node:*`, `components/*` ou `app/*`.
 * - Aritmética financeira estrita em `DecimalHalfEven`.
 * - Não altera nem presume códigos em `rules/arrecadacao-pr.json`; os códigos exibidos são
 *   referências dinâmicas selecionáveis que exigem conferência no portal Receita/PR.
 * - Não gera código de barras oficial nem transmite guia.
 */

import { normalizarDataIsoEstrita } from '../engine/difal-pr';
import { DecimalHalfEven } from '../math/decimal-fiscal';
import {
  prorrogarProximoDiaUtilPr,
  validarIeParana,
} from './feriados-pr';
import {
  resolverMunicipioIbgeGuia,
  type OrigemMunicipioIbge,
} from './municipios-pr';
import type {
  DemonstrativoIncidenciasNfe,
  GuiaRecolhimentoConsolidada,
  ItemDemonstrativoIncidencia,
} from '../types/demonstrativo-incidencias';
import type { OrigemDataPrazoPr, TributoArrecadacaoPr } from '../types/motor-tributario';

export const URL_PORTAL_PAGAMENTOS_PR = 'https://arrecadacao.fazenda.pr.gov.br/';
export const URL_PORTAL_GRPR_SEFA_PR = URL_PORTAL_PAGAMENTOS_PR;
export const URL_INSTRUCOES_GRPR_SEFA_PR =
  'https://www.fazenda.pr.gov.br/Pagina/Emissao-de-guia-de-recolhimento-do-estado-do-Parana-GR-PR';
export const URL_RECEITA_PR = 'https://www.receita.pr.gov.br';
export const URL_PORTAL_GNRE_NACIONAL = 'https://www.gnre.pe.gov.br/';
export const INSTRUCAO_PORTAL_PAGAMENTOS_PR =
  'No portal, clique em Emitir → Emitir GR-PR (aceita PIX)';

export type ModalidadeRecolhimentoGrPr =
  | 'POR_OPERACAO'
  | 'POR_APURACAO_DESTDA'
  | 'POR_APURACAO_EFD'
  | 'GNRE_SUBSTITUTO'
  | 'MANUAL';

export interface OpcaoModalidadeGrPr {
  id: ModalidadeRecolhimentoGrPr;
  rotulo: string;
  codigoReferencia: string;
  documento: string;
  orientacao: string;
}

export interface BloqueioGrPr {
  codigo: string;
  severidade: 'BLOQUEANTE' | 'ALERTA';
  mensagem: string;
}

/** Campos oficiais da GR-PR conforme NPF nº 073/2010 (01 a 13 + Observações). */
export interface CamposOficiaisGrPr {
  campo01CodigoReceita: string;
  campo02DataVencimento: string;
  campo03CadIcms: string;
  campo04DocumentoIdentificacao: string;
  campo05PeriodoReferencia: string;
  campo06NumeroDocumento: string;
  campo07CodigoMunicipio: string;
  campo08CodigoProduto: string;
  campo09ValorReceita: string;
  campo10ValorMulta: string;
  campo11AcrescimoFinanceiro: string;
  campo12ValorJuros: string;
  campo13TotalRecolher: string;
  observacoes: string;
}

export interface InputMontarCamposGrPr {
  guia: GuiaRecolhimentoConsolidada;
  demonstrativo: DemonstrativoIncidenciasNfe;
  modalidade?: ModalidadeRecolhimentoGrPr;
  codigoReceitaManual?: string;
  codigoProdutoAnexo?: string;
  itensSelecionados?: number[];
  dataEntradaFisicaPR?: string;
  dataReferenciaHoje?: string;
  codigoMunicipioIbge?: string;
  empresaCodigoMunicipioIbge?: string;
  empresaMunicipio?: string;
  empresaUf?: string;
  empresaCnpj?: string;
  empresaInscricaoEstadual?: string;
  feriadosMunicipaisDdMm?: string[];
  destinatarioXmlCMun?: string;
  destinatarioXmlXMun?: string;
  multa?: number;
  acrescimoFinanceiro?: number;
  juros?: number;
  cnpjDivergenteConfirmado?: boolean;
  basesPorItem?: Record<number, number>;
}

export interface ResultadoCamposGrPr {
  modalidade: ModalidadeRecolhimentoGrPr;
  modalidadesPermitidas: OpcaoModalidadeGrPr[];
  codigoReceita: string;
  rotuloCodigoReceita: string;
  statusCodigoReceita:
    | 'REFERENCIA_OFICIAL_NPF073'
    | 'REFERENCIA_OFICIAL_NPF024'
    | 'REFERENCIA_GNRE_DESTDA'
    | 'CONFIRMACAO_MANUAL_OBRIGATORIA';
  guiaDocumento: string;
  periodoReferencia: string;
  dataVencimento: string;
  dataVencimentoIso: string;
  dataVencimentoOriginal: string;
  prorrogadoDiaUtil: boolean;
  motivoProrrogacao?: string;
  origemDataPrazo: OrigemDataPrazoPr;
  emAtraso: boolean;
  diasAtraso: number;
  avisoAtraso: string | null;
  itensSelecionados: number[];
  baseCalculoSelecionada: number;
  baseCalculoEhEstimada: boolean;
  valorPrincipal: number;
  multa: number;
  acrescimoFinanceiro: number;
  juros: number;
  totalRecolher: number;
  cnpjObrigado: string;
  razaoSocialContribuinte: string;
  divergenciaCnpj: boolean;
  proibicaoSnDestacada: boolean;
  bloqueios: BloqueioGrPr[];
  podeAbrirPortalOficial: boolean;
  urlDestino: string;
  origemMunicipioIbge: OrigemMunicipioIbge;
  nomeMunicipioResolvido: string | null;
  seloMunicipioIbge: string;
  campos: CamposOficiaisGrPr;
  textoCopiarResumo: string;
  avisoObrigatorio: string;
}

const REGEX_CODIGO_RECEITA_MANUAL = /^\d{3,5}(-\d)?$/;

function apenasDigitos(v?: string | number | null): string {
  return String(v ?? '').replace(/\D/g, '');
}

function formatarCnpj(v?: string | null): string {
  const d = apenasDigitos(v);
  if (d.length !== 14) return d || '—';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function formatarBrl(val: number): string {
  const d = new DecimalHalfEven(Number.isFinite(val) ? val : 0).toDecimalPlaces(2);
  return `R$ ${d.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

function dec2(v?: number | string | null): InstanceType<typeof DecimalHalfEven> {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return new DecimalHalfEven(0);
  return new DecimalHalfEven(n).toDecimalPlaces(2);
}

function obterHojeIsoBrasil(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function valorItemPorTributo(item: ItemDemonstrativoIncidencia, tributo: TributoArrecadacaoPr): number {
  const deb = item.debitosEntrada;
  switch (tributo) {
    case 'ICMS_ST_ENTRADA_ART11':
      return dec2(deb.valorIcmsStEntrada).toNumber();
    case 'ICMS_ST_COMPLEMENTO_ORIGEM':
      return dec2(deb.valorComplementoStEntrada).toNumber();
    case 'ANTECIPACAO_ART16_4PCT':
      return dec2(deb.valorAntecipacaoArt16).toNumber();
    case 'DIFAL_BASE_DUPLA_USO_ATIVO':
      return dec2(deb.valorDifalBaseDupla).toNumber();
    case 'FECOP_2PCT_ANEXO_XII':
      return dec2(deb.valorFecopEntrada).toNumber();
    default:
      return 0;
  }
}

function adicionarMesesDiaFixoUtc(dataIso: string, meses: number, diaFixo: number): { iso: string; br: string } {
  const [anoStr, mesStr] = dataIso.split('-');
  const anoBase = parseInt(anoStr, 10);
  const mesBaseIdx = parseInt(mesStr, 10) - 1;
  const totalMeses = anoBase * 12 + mesBaseIdx + meses;
  const anoAlvo = Math.floor(totalMeses / 12);
  const mesAlvoIdx = totalMeses % 12;
  const ultimoDia = new Date(Date.UTC(anoAlvo, mesAlvoIdx + 1, 0)).getUTCDate();
  const diaAlvo = Math.min(diaFixo, ultimoDia);
  const mm = String(mesAlvoIdx + 1).padStart(2, '0');
  const dd = String(diaAlvo).padStart(2, '0');
  return { iso: `${anoAlvo}-${mm}-${dd}`, br: `${dd}/${mm}/${anoAlvo}` };
}

function diferencaDiasUtc(isoInicio: string, isoFim: string): number {
  const a = normalizarDataIsoEstrita(isoInicio);
  const b = normalizarDataIsoEstrita(isoFim);
  if (!a || !b) return 0;
  const [y1, m1, d1] = a.split('-').map((n) => parseInt(n, 10));
  const [y2, m2, d2] = b.split('-').map((n) => parseInt(n, 10));
  return Math.max(0, Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000));
}

export interface CodigoSugeridoGuiaPr {
  codigoGrPr: string;
  descricaoGrPr: string;
  codigoGnre: string;
  modalidadePadrao: ModalidadeRecolhimentoGrPr;
  campo08Dispensado: boolean;
}

export function resolverCodigoSugeridoGuiaPr(
  guia: Pick<GuiaRecolhimentoConsolidada, 'tributo'>,
  demonstrativo: Pick<DemonstrativoIncidenciasNfe, 'crtDestinatario'>
): CodigoSugeridoGuiaPr {
  const crt = String(demonstrativo.crtDestinatario ?? '1').trim();
  if (guia.tributo === 'FECOP_2PCT_ANEXO_XII') {
    const ehApur = crt === '1';
    return {
      codigoGrPr: ehApur ? '5045' : '5037',
      descricaoGrPr: ehApur ? 'FECOP Apuração' : 'FECOP Operação',
      codigoGnre: ehApur ? '10013-7' : '10012-9',
      modalidadePadrao: ehApur ? 'POR_APURACAO_DESTDA' : 'POR_OPERACAO',
      campo08Dispensado: false,
    };
  }
  if (crt === '1') {
    return {
      codigoGrPr: '1015',
      descricaoGrPr: 'DeSTDA',
      codigoGnre: '10014-5',
      modalidadePadrao: 'POR_APURACAO_DESTDA',
      campo08Dispensado: true,
    };
  }
  if (crt === '4') {
    const ehDifal = guia.tributo === 'DIFAL_BASE_DUPLA_USO_ATIVO';
    return {
      codigoGrPr: ehDifal ? '1414' : '1228',
      descricaoGrPr: ehDifal ? 'MEI DIFAL' : 'MEI Antecipado',
      codigoGnre: ehDifal ? '10010-2' : '10009-9',
      modalidadePadrao: 'POR_OPERACAO',
      campo08Dispensado: false,
    };
  }
  const ehDifal = guia.tributo === 'DIFAL_BASE_DUPLA_USO_ATIVO';
  return {
    codigoGrPr: ehDifal ? '1414' : '1228',
    descricaoGrPr: ehDifal ? 'DIFAL Operação' : 'ST/Antec. Operação',
    codigoGnre: ehDifal ? '10010-2' : '10009-9',
    modalidadePadrao: 'POR_OPERACAO',
    campo08Dispensado: false,
  };
}

function construirModalidadesPermitidas(
  tributo: TributoArrecadacaoPr,
  ehSimplesCrt1: boolean,
  ehMeiCrt4: boolean
): OpcaoModalidadeGrPr[] {
  const ehSimplesOuMei = ehSimplesCrt1 || ehMeiCrt4;
  const idApuracao = ehSimplesOuMei ? 'POR_APURACAO_DESTDA' : 'POR_APURACAO_EFD';

  if (tributo === 'FECOP_2PCT_ANEXO_XII') {
    const opApur: OpcaoModalidadeGrPr = {
      id: idApuracao,
      rotulo: 'GR-PR por Apuração Mensal (FECOP — 5045)',
      codigoReferencia: '5045',
      documento: 'GR-PR (Guia Apartada FECOP)',
      orientacao: 'NPF REPR nº 37/2026 / NPF nº 024/2016 — FECOP consolidado por apuração mensal.',
    };
    const opOper: OpcaoModalidadeGrPr = {
      id: 'POR_OPERACAO',
      rotulo: 'GR-PR por Operação (FECOP — 5037)',
      codigoReferencia: '5037',
      documento: 'GR-PR (Guia Apartada FECOP)',
      orientacao: 'NPF REPR nº 37/2026 / NPF nº 024/2016 — FECOP vinculado à operação específica.',
    };
    const opManual: OpcaoModalidadeGrPr = {
      id: 'MANUAL',
      rotulo: 'Código Manual (Conferido no Receita/PR)',
      codigoReferencia: '',
      documento: 'GR-PR (Guia Apartada FECOP)',
      orientacao: 'Informe o código exato exibido no portal SEFA/PR.',
    };
    return ehSimplesCrt1 ? [opApur, opOper, opManual] : [opOper, opApur, opManual];
  }

  const codOperacao = tributo === 'DIFAL_BASE_DUPLA_USO_ATIVO' ? '1414' : '1228';
  const opOper: OpcaoModalidadeGrPr = {
    id: 'POR_OPERACAO',
    rotulo:
      codOperacao === '1414'
        ? 'GR-PR por Operação (DIFAL — 1414)'
        : 'GR-PR por Operação / Antecipado (1228)',
    codigoReferencia: codOperacao,
    documento: 'GR-PR (ReceitaPR)',
    orientacao: ehSimplesCrt1
      ? 'Atenção: para Simples Nacional (CRT 1) sujeito à DeSTDA, a SEFA/PR recomenda 1015 ou GNRE 10014-5; 1228/1414 restringem-se a MEI e casos fora da DeSTDA.'
      : 'NPF REPR nº 37/2026 (substitui NPF nº 073/2010) — Recolhimento por operação / entradas interestaduais.',
  };
  const opApur: OpcaoModalidadeGrPr = {
    id: idApuracao,
    rotulo: ehSimplesOuMei
      ? 'GR-PR por Apuração DeSTDA (1015)'
      : 'GR-PR por Apuração EFD / GIA-ST (1015)',
    codigoReferencia: '1015',
    documento: 'GR-PR (ReceitaPR)',
    orientacao: 'Regime Mensal de Apuração (DeSTDA/EFD/GIA-ST). Confirmar no portal SEFA/PR antes de emitir.',
  };
  const opGnre: OpcaoModalidadeGrPr = {
    id: 'GNRE_SUBSTITUTO',
    rotulo: 'GNRE — ICMS DeSTDA Simples Nacional (10014-5)',
    codigoReferencia: '10014-5',
    documento: 'GNRE (Referência DeSTDA)',
    orientacao: 'No Paraná priorize GR-PR; 10014-5 é exclusivo de DeSTDA na GNRE Nacional.',
  };
  const opManual: OpcaoModalidadeGrPr = {
    id: 'MANUAL',
    rotulo: 'Código Manual (Conferido no Receita/PR)',
    codigoReferencia: '',
    documento: 'GR-PR (ReceitaPR)',
    orientacao: 'Informe o código exato exibido no portal SEFA/PR.',
  };

  if (ehSimplesCrt1) return [opApur, opGnre, opOper, opManual];
  if (ehMeiCrt4) return [opOper, opApur, opGnre, opManual];
  return [opOper, opApur, opManual];
}

function resolverRotuloCodigo(codigo: string, modalidade: ModalidadeRecolhimentoGrPr): string {
  if (modalidade === 'MANUAL') {
    return codigo ? `Código manual informado (${codigo})` : 'Código manual pendente';
  }
  switch (codigo) {
    case '1228':
      return 'Recolhimento Antecipado / Entradas de Outros Estados (NPF 073/2010)';
    case '1015':
      return 'Regime Mensal de Apuração — DeSTDA/EFD/GIA-ST (conferir SEFA/PR)';
    case '1414':
      return 'DIFAL — Diferencial de Alíquota por Operação (NPF 073/2010)';
    case '5037':
    case '503-7':
      return 'FECOP — Fundo Estadual de Combate à Pobreza por Operação (NPF REPR 37/2026)';
    case '5045':
    case '504-5':
      return 'FECOP — Fundo Estadual de Combate à Pobreza por Apuração (NPF REPR 37/2026)';
    case '10014-5':
      return 'GNRE — ICMS DeSTDA (Simples Nacional; PR prioriza GR-PR)';
    default:
      return 'Conferir código no portal SEFA/PR';
  }
}

export function montarCamposDinamicosGrPr(input: InputMontarCamposGrPr): ResultadoCamposGrPr {
  const { guia, demonstrativo } = input;
  const crt = demonstrativo.crtDestinatario;
  const ehSimplesCrt1 = crt === '1';
  const ehMeiCrt4 = crt === '4';
  const ehSimplesOuMei = ehSimplesCrt1 || ehMeiCrt4;

  const modalidadesPermitidas = construirModalidadesPermitidas(guia.tributo, ehSimplesCrt1, ehMeiCrt4);
  const modalidadeDefault: ModalidadeRecolhimentoGrPr = ehSimplesCrt1
    ? 'POR_APURACAO_DESTDA'
    : 'POR_OPERACAO';
  let modalidadeSolicitada = input.modalidade ?? modalidadeDefault;
  // Alias seguro entre modalidades de apuração para evitar fallback silencioso para POR_OPERACAO
  if (ehSimplesOuMei && modalidadeSolicitada === 'POR_APURACAO_EFD') {
    modalidadeSolicitada = 'POR_APURACAO_DESTDA';
  } else if (!ehSimplesOuMei && modalidadeSolicitada === 'POR_APURACAO_DESTDA') {
    modalidadeSolicitada = 'POR_APURACAO_EFD';
  }

  const opcaoAtiva =
    modalidadesPermitidas.find((m) => m.id === modalidadeSolicitada) ?? modalidadesPermitidas[0];
  const modalidade = opcaoAtiva.id;

  const codigoReceitaManualLimpo = String(input.codigoReceitaManual ?? '').trim().slice(0, 12);
  const codigoReceita =
    modalidade === 'MANUAL' ? codigoReceitaManualLimpo : opcaoAtiva.codigoReferencia;
  const statusCodigoReceita: ResultadoCamposGrPr['statusCodigoReceita'] =
    modalidade === 'MANUAL'
      ? 'CONFIRMACAO_MANUAL_OBRIGATORIA'
      : codigoReceita === '5037' || codigoReceita === '5045' || codigoReceita === '503-7' || codigoReceita === '504-5'
        ? 'REFERENCIA_OFICIAL_NPF024'
        : codigoReceita === '10014-5'
          ? 'REFERENCIA_GNRE_DESTDA'
          : 'REFERENCIA_OFICIAL_NPF073';

  // Seleção de itens e cálculo exato em DecimalHalfEven
  const abrangidos = [...guia.itensAbrangidos].sort((a, b) => a - b);
  const setAbrangidos = new Set(abrangidos);
  const itensSelecionados = Array.isArray(input.itensSelecionados)
    ? [...new Set(input.itensSelecionados.filter((n) => setAbrangidos.has(n)))].sort((a, b) => a - b)
    : abrangidos;

  const todosSelecionados =
    itensSelecionados.length === abrangidos.length &&
    abrangidos.every((n, idx) => itensSelecionados[idx] === n);

  let principalDec = new DecimalHalfEven(0);
  if (todosSelecionados) {
    principalDec = dec2(guia.valorPrincipalTotal);
  } else if (itensSelecionados.length > 0) {
    const mapaItens = new Map(demonstrativo.itens.map((it) => [it.nItem, it]));
    for (const nItem of itensSelecionados) {
      const it = mapaItens.get(nItem);
      if (it) principalDec = principalDec.plus(dec2(valorItemPorTributo(it, guia.tributo)));
    }
  }
  const valorPrincipal = principalDec.toDecimalPlaces(2).toNumber();

  let baseDec = new DecimalHalfEven(0);
  let baseCalculoEhEstimada = false;
  if (todosSelecionados) {
    baseDec = dec2(guia.baseCalculoTotal);
  } else if (itensSelecionados.length > 0) {
    if (input.basesPorItem && itensSelecionados.every((n) => input.basesPorItem?.[n] !== undefined)) {
      for (const n of itensSelecionados) baseDec = baseDec.plus(dec2(input.basesPorItem[n]));
    } else if (guia.valorPrincipalTotal > 0) {
      baseCalculoEhEstimada = true;
      baseDec = dec2(guia.baseCalculoTotal)
        .mul(principalDec)
        .div(dec2(guia.valorPrincipalTotal))
        .toDecimalPlaces(2);
    }
  }
  const baseCalculoSelecionada = baseDec.toDecimalPlaces(2).toNumber();

  const multaDec = dec2(Math.max(0, input.multa ?? 0));
  const acrescDec = dec2(Math.max(0, input.acrescimoFinanceiro ?? 0));
  const jurosDec = dec2(Math.max(0, input.juros ?? 0));
  const totalRecolherDec = principalDec.plus(multaDec).plus(acrescDec).plus(jurosDec).toDecimalPlaces(2);

  // Prazo dinâmico (Art. 74 § 16 II RICMS/PR; prorrogação sáb/dom -> segunda)
  const entradaNorm =
    normalizarDataIsoEstrita(input.dataEntradaFisicaPR) ??
    normalizarDataIsoEstrita(demonstrativo.dataEntradaFisicaPR);
  const emissaoNorm = normalizarDataIsoEstrita(demonstrativo.dataEmissao);
  const dataBaseIso = entradaNorm ?? emissaoNorm ?? null;
  const origemDataPrazo: OrigemDataPrazoPr = entradaNorm
    ? 'DATA_ENTRADA_FISICA_INFORMADA'
    : 'ESTIMADA_POR_DHEMI_CONFIRMAR_ENTRADA';

  let periodoReferencia = guia.competenciaApuracao;
  let dataVencimentoOriginal = guia.vencimentoGuia;
  let dataVencimento = guia.vencimentoGuia;
  let dataVencimentoIso = '';
  let prorrogadoDiaUtil = false;
  let motivoProrrogacao: string | undefined;

  if (dataBaseIso) {
    const [ano, mes] = dataBaseIso.split('-');
    periodoReferencia = `${mes}/${ano}`;
    const alvo = ehSimplesOuMei
      ? adicionarMesesDiaFixoUtc(dataBaseIso, 2, 3)
      : adicionarMesesDiaFixoUtc(dataBaseIso, 1, 12);
    dataVencimentoOriginal = alvo.br;
    const prorrogado = prorrogarProximoDiaUtilPr(alvo.iso, input.feriadosMunicipaisDdMm);
    dataVencimento = prorrogado.dataBr;
    dataVencimentoIso = prorrogado.dataIso;
    prorrogadoDiaUtil = prorrogado.prorrogado;
    motivoProrrogacao = prorrogado.motivo;
  }

  const hojeIso = normalizarDataIsoEstrita(input.dataReferenciaHoje) ?? obterHojeIsoBrasil();
  const emAtraso = Boolean(dataVencimentoIso && hojeIso > dataVencimentoIso);
  const diasAtraso = emAtraso ? diferencaDiasUtc(dataVencimentoIso, hojeIso) : 0;
  const avisoAtraso = emAtraso
    ? `Guia vencida em ${dataVencimento} (${diasAtraso} dia(s) de atraso em relação a ${hojeIso.split('-').reverse().join('/')}). Atualize multa, acréscimo financeiro e juros no portal Receita/PR antes do pagamento.`
    : null;

  const cnpjObrigado = apenasDigitos(demonstrativo.destinatarioXml.cnpj || guia.cnpjObrigado);
  const divergenciaCnpj = Boolean(demonstrativo.divergenciaEmpresaAtiva.divergente);
  const bloqueios: BloqueioGrPr[] = [];

  if (divergenciaCnpj && !input.cnpjDivergenteConfirmado) {
    bloqueios.push({
      codigo: 'CNPJ_DIVERGENTE_NAO_CONFIRMADO',
      severidade: 'BLOQUEANTE',
      mensagem: `CNPJ da Empresa Ativa (${formatarCnpj(demonstrativo.divergenciaEmpresaAtiva.cnpjEmpresaAtiva)}) diverge do destinatário do XML (${formatarCnpj(cnpjObrigado)}). Confirme explicitamente que deseja preparar a guia no CNPJ legalmente obrigado do XML.`,
    });
  }
  if (itensSelecionados.length === 0 || valorPrincipal <= 0) {
    bloqueios.push({
      codigo: 'SEM_ITENS_SELECIONADOS',
      severidade: 'BLOQUEANTE',
      mensagem: 'Selecione ao menos 1 item com valor positivo para preparar a GR-PR.',
    });
  }
  if (modalidade === 'MANUAL' && !REGEX_CODIGO_RECEITA_MANUAL.test(codigoReceitaManualLimpo)) {
    bloqueios.push({
      codigo: 'CODIGO_MANUAL_OBRIGATORIO',
      severidade: 'BLOQUEANTE',
      mensagem: 'Informe um código de receita válido (3 a 5 dígitos, opcionalmente -d) conferido no portal SEFA/PR.',
    });
  }
  if (!dataBaseIso) {
    bloqueios.push({
      codigo: 'DATA_BASE_AUSENTE',
      severidade: 'ALERTA',
      mensagem: 'Data de entrada física e data de emissão ausentes ou inválidas; confirme o vencimento diretamente no Receita/PR.',
    });
  }
  if (ehSimplesCrt1 && (codigoReceita === '1228' || codigoReceita === '1414')) {
    bloqueios.push({
      codigo: 'ALERTA_SN_CODIGO_OPERACAO',
      severidade: 'ALERTA',
      mensagem: `Contribuinte Simples Nacional (CRT 1) sujeito à DeSTDA deve usar 1015 (GR-PR) ou 10014-5 (GNRE); o código ${codigoReceita} restringe-se a MEI (CRT 4) e hipóteses fora da DeSTDA.`,
    });
  }
  if (ehSimplesOuMei) {
    bloqueios.push({
      codigo: 'ALERTA_SN_MEI_CONFIRMACAO',
      severidade: 'ALERTA',
      mensagem:
        'Contribuinte Simples Nacional / MEI: recolhimento fora do DAS (LC 123/2006, Art. 13, § 1º, XIII) via DeSTDA/GR-PR. Confirme o código vigente no Receita/PR.',
    });
  }
  if (origemDataPrazo !== 'DATA_ENTRADA_FISICA_INFORMADA') {
    bloqueios.push({
      codigo: 'DATA_ENTRADA_ESTIMADA',
      severidade: 'ALERTA',
      mensagem:
        'Data de entrada física no PR não informada; vencimento estimado pela emissão da NF-e. Confirme o recebimento físico (Art. 74, § 16, II RICMS/PR) e feriados nacionais/estaduais no Receita/PR.',
    });
  } else {
    bloqueios.push({
      codigo: 'ALERTA_FERIADOS_RECEITA',
      severidade: 'ALERTA',
      mensagem: motivoProrrogacao
        ? `${motivoProrrogacao} Feriados nacionais/móveis FEBRABAN e municipais cadastrados já aplicados.`
        : 'Vencimento validado contra fins de semana, feriados nacionais/móveis FEBRABAN e feriados municipais cadastrados.',
    });
  }
  if (emAtraso && avisoAtraso) {
    bloqueios.push({
      codigo: 'GUIA_EM_ATRASO',
      severidade: 'ALERTA',
      mensagem: avisoAtraso,
    });
  }

  const razaoSocialContribuinte = demonstrativo.destinatarioXml.razaoSocial || 'Não informado no XML';
  const ieXml = apenasDigitos(demonstrativo.destinatarioXml.ie);
  const ieEmpresa = apenasDigitos(input.empresaInscricaoEstadual);
  const cnpjEmpInput = apenasDigitos(input.empresaCnpj || demonstrativo.divergenciaEmpresaAtiva.cnpjEmpresaAtiva);
  const usarIeEmpresa = Boolean(ieEmpresa && (!cnpjEmpInput || cnpjEmpInput === cnpjObrigado));
  const cadIcms = (usarIeEmpresa ? ieEmpresa : ieXml) || 'Não informado';
  if (usarIeEmpresa && ieXml && ieEmpresa !== ieXml) {
    bloqueios.push({
      codigo: 'IE_DIVERGENTE_XML',
      severidade: 'ALERTA',
      mensagem: `IE do XML (${ieXml}) diverge da IE cadastrada na empresa (${ieEmpresa}). Priorizado CAD/ICMS da empresa no Campo 03; confirme no Receita/PR.`,
    });
  }
  if (cadIcms !== 'Não informado' && (demonstrativo.ufDestino === 'PR' || String(input.empresaUf || '').toUpperCase() === 'PR')) {
    const valIe = validarIeParana(cadIcms);
    if (!valIe.valida || !valIe.padraoAtual90) {
      bloqueios.push({
        codigo: 'IE_PR_FORMATO_ALERTA',
        severidade: 'ALERTA',
        mensagem: valIe.mensagem || 'Verifique o formato do CAD/ICMS-PR (10 dígitos iniciando em 90).',
      });
    }
  }
  const podeAbrirPortalOficial = !bloqueios.some((b) => b.severidade === 'BLOQUEANTE');
  const municipioResolvido = resolverMunicipioIbgeGuia({
    codigoMunicipioIbgeOverride: input.codigoMunicipioIbge,
    empresaCodigoMunicipioIbge: input.empresaCodigoMunicipioIbge,
    empresaMunicipio: input.empresaMunicipio,
    empresaUf: input.empresaUf,
    destinatarioXmlCMun: input.destinatarioXmlCMun,
    destinatarioXmlXMun: input.destinatarioXmlXMun,
  });
  const cMun = municipioResolvido.codigoIbge || 'Confirmar Anexo II';
  const codProduto = String(input.codigoProdutoAnexo ?? '').trim()
    || (codigoReceita === '1015'
      ? 'Não exigido no fluxo padrão / confirmar dispensa na emissão oficial (Art. 33, NPF REPR nº 37/2026)'
      : 'Não exigido / confirmar Anexo III-VI');
  const numNota = demonstrativo.numeroNota || 'S/N';
  const serieNota = demonstrativo.serieNota || '1';
  const chaveResumo = demonstrativo.chaveAcesso ? ` | Chave: ${demonstrativo.chaveAcesso}` : '';
  const rotuloBase = baseCalculoEhEstimada ? 'Base de cálculo (estimada proporcionalmente)' : 'Base de cálculo';

  const observacoes = [
    `Contribuinte: ${razaoSocialContribuinte}.`,
    `Ref.: NF-e ${numNota} (Série ${serieNota})${chaveResumo}.`,
    `Tributo: ${guia.rotuloTributo}. Itens: ${itensSelecionados.join(', ') || 'nenhum'}.`,
    `${rotuloBase}: ${formatarBrl(baseCalculoSelecionada)}.`,
    ehSimplesOuMei
      ? 'Simples Nacional / MEI — Recolhimento fora do DAS / DeSTDA (conferir código no Receita/PR, NPF REPR nº 37/2026, que substitui NPF nº 073/2010).'
      : `Declaração vinculada: ${guia.declaracao}. Confirmar código no portal Receita/PR (NPF REPR nº 37/2026, que substitui NPF nº 073/2010).`,
    prorrogadoDiaUtil
      ? `Vencimento original (${dataVencimentoOriginal}) prorrogado para o próximo dia útil (${dataVencimento})${motivoProrrogacao ? ` — ${motivoProrrogacao}` : ''}.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  // Mapeamento exato NPF nº 073/2010 (Campos 01 a 13)
  const campos: CamposOficiaisGrPr = {
    campo01CodigoReceita: codigoReceita || 'CONFERIR SEFA/PR',
    campo02DataVencimento: dataVencimento,
    campo03CadIcms: cadIcms,
    campo04DocumentoIdentificacao: formatarCnpj(cnpjObrigado),
    campo05PeriodoReferencia: periodoReferencia,
    campo06NumeroDocumento: `NF-e ${numNota} / Série ${serieNota}`,
    campo07CodigoMunicipio: cMun,
    campo08CodigoProduto: codProduto,
    campo09ValorReceita: formatarBrl(valorPrincipal),
    campo10ValorMulta: formatarBrl(multaDec.toNumber()),
    campo11AcrescimoFinanceiro: formatarBrl(acrescDec.toNumber()),
    campo12ValorJuros: formatarBrl(jurosDec.toNumber()),
    campo13TotalRecolher: formatarBrl(totalRecolherDec.toNumber()),
    observacoes,
  };

  const avisoObrigatorio =
    'Apoio técnico (NPF REPR nº 37/2026 — revoga/substitui NPF nº 073/2010 / NPF nº 024/2016): este espelho NÃO é guia oficial de arrecadação e NÃO possui código de barras. No portal de pagamentos do PR, clique em Emitir → Emitir GR-PR (aceita PIX). Confirme código de receita, vencimento (incluindo feriados) e acréscimos legais antes do pagamento.';

  const textoCopiarResumo = [
    `ESPELHO GR-PR — ${guia.rotuloTributo}`,
    `Contribuinte (XML): ${razaoSocialContribuinte}`,
    `01 Código da Receita: ${campos.campo01CodigoReceita}`,
    `02 Data de Vencimento: ${campos.campo02DataVencimento}`,
    `03 CAD/ICMS/PR (IE): ${campos.campo03CadIcms}`,
    `04 CNPJ/CPF (XML): ${campos.campo04DocumentoIdentificacao}`,
    `05 Período de Referência: ${campos.campo05PeriodoReferencia}`,
    `06 Número do Documento: ${campos.campo06NumeroDocumento}`,
    `07 Código do Município (Anexo II): ${campos.campo07CodigoMunicipio}`,
    `08 Código do Produto (Anexo III/VI): ${campos.campo08CodigoProduto}`,
    `09 Valor da Receita: ${campos.campo09ValorReceita}`,
    `10 Valor da Multa: ${campos.campo10ValorMulta}`,
    `11 Valor do Acréscimo Financeiro: ${campos.campo11AcrescimoFinanceiro}`,
    `12 Valor dos Juros: ${campos.campo12ValorJuros}`,
    `13 Total a Recolher: ${campos.campo13TotalRecolher}`,
    `Observações: ${campos.observacoes}`,
  ].join('\n');

  return {
    modalidade,
    modalidadesPermitidas,
    codigoReceita,
    rotuloCodigoReceita: resolverRotuloCodigo(codigoReceita, modalidade),
    statusCodigoReceita,
    guiaDocumento: opcaoAtiva.documento,
    periodoReferencia,
    dataVencimento,
    dataVencimentoIso,
    dataVencimentoOriginal,
    prorrogadoDiaUtil,
    ...(motivoProrrogacao ? { motivoProrrogacao } : {}),
    origemDataPrazo,
    emAtraso,
    diasAtraso,
    avisoAtraso,
    itensSelecionados,
    baseCalculoSelecionada,
    baseCalculoEhEstimada,
    valorPrincipal,
    multa: multaDec.toNumber(),
    acrescimoFinanceiro: acrescDec.toNumber(),
    juros: jurosDec.toNumber(),
    totalRecolher: totalRecolherDec.toNumber(),
    cnpjObrigado,
    razaoSocialContribuinte,
    divergenciaCnpj,
    proibicaoSnDestacada: ehSimplesOuMei,
    bloqueios,
    podeAbrirPortalOficial,
    urlDestino: URL_PORTAL_PAGAMENTOS_PR,
    origemMunicipioIbge: municipioResolvido.origem,
    nomeMunicipioResolvido: municipioResolvido.nomeMunicipio,
    seloMunicipioIbge: municipioResolvido.seloOrigem,
    campos,
    textoCopiarResumo,
    avisoObrigatorio,
  };
}
