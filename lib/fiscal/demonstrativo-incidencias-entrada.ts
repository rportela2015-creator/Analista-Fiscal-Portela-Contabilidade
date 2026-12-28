/**
 * Consolidador Canônico (SSOT) do Demonstrativo de Incidências na Entrada em 4 Pilares:
 *   Pilar A — Identificação & Impostos Destacados/Retidos no XML (Origem — Imutável)
 *   Pilar B — Débitos Devidos na Entrada Apurados pelo Motor (A Recolher / A Confirmar Pagamento)
 *   Pilar C — Destino Contábil CPC 16 (Recuperável × Custo para Precificação)
 *   Pilar D — Parametrização Completa de Saída para ERP (Projeção Futura)
 *
 * 100% isomórfico (DEP-1): zero imports de `node:*`, `components/*` ou `app/*`.
 * Aritmética financeira estrita em `DecimalHalfEven`, zero mutação dos inputs e trava DEP-6.
 */

import arrecadacaoPrData from '../../rules/arrecadacao-pr.json';
import { calcularCustoItemCPC16 } from '../custos';
import { consultarFormaRecolhimentoPr, normalizarDataIsoEstrita } from '../engine/difal-pr';
import { resolverAliquotaPrBitemporal } from '../engine/matriz-icms-pr';
import type { DestinacaoMercadoria, RegimeTributario } from '../marco-legal';
import { DecimalHalfEven } from '../math/decimal-fiscal';
import type {
  DebitosEntradaItemIncidencia,
  DemonstrativoIncidenciasNfe,
  DestinoContabilCpc16ItemIncidencia,
  GuiaRecolhimentoConsolidada,
  ItemDemonstrativoIncidencia,
  ItemPendenteDemonstrativo,
  ParametrizacaoSaidaErpItem,
  ParametrosDemonstrativoIncidenciasEntrada,
  ReformaSaidaErpItem,
  StatusCalculoDebitoEntrada,
  VereditoConsolidadoIncidencias,
} from '../types/demonstrativo-incidencias';
import type { FormaRecolhimentoPr, TributoArrecadacaoPr } from '../types/motor-tributario';
import { formatarCestCodigo, resolverCestMvaSeguro } from './cest-mva-resolver';
import { auditarDifalCompletoEntradaPR, inferirDestinacaoPorCfop } from './difal-pr';
import { detectarMonofasiaPisCofins, resolverTributacaoSaida } from './matriz-tributaria-saida';
import { validarClassTribOficial } from './reforma-tabela-oficial';
import { resolverCfopEntradaEscrituracao } from '../cfop-resolver';
import { auditarCriticasNfeEntrada } from './auditoria-criticas-entrada';

const URL_PORTAL_SEFA_PR =
  ((arrecadacaoPrData as unknown as { urlPortalSefaPr?: string }).urlPortalSefaPr) ||
  'https://www.fazenda.pr.gov.br/servicos/Pagamentos/GR-PR-Guia-de-Recolhimento';

function digitos(v?: string | number | null): string {
  return String(v ?? '').replace(/\D/g, '');
}

function numSeguro(v: unknown, fallback = 0): number {
  const n = Number(v ?? fallback);
  return Number.isFinite(n) ? n : fallback;
}

function dec2(v: number | string | undefined | null): InstanceType<typeof DecimalHalfEven> {
  return new DecimalHalfEven(numSeguro(v, 0)).toDecimalPlaces(2);
}

function normalizarRegimeDestinatario(
  rawRegime?: string | null,
  rawCrt?: string | number | null,
  simplesHibrido2027?: boolean
): {
  regimeMotor: RegimeTributario;
  regimeChave: string;
  crt: '1' | '2' | '3' | '4';
  ehSimplesTradicional: boolean;
  ehSimplesHibrido: boolean;
} {
  const regNorm = String(rawRegime ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const crtStr = String(rawCrt ?? '').trim();

  if (regNorm === 'simples_hibrido' || regNorm === 'sn_hibrido') {
    return {
      regimeMotor: 'simples_hibrido',
      regimeChave: 'simples_hibrido',
      crt: '1',
      ehSimplesTradicional: false,
      ehSimplesHibrido: true,
    };
  }
  if (crtStr === '4' || regNorm === 'mei') {
    return {
      regimeMotor: simplesHibrido2027 ? 'simples_hibrido' : 'simples',
      regimeChave: simplesHibrido2027 ? 'simples_hibrido' : 'mei',
      crt: '4',
      ehSimplesTradicional: !simplesHibrido2027,
      ehSimplesHibrido: Boolean(simplesHibrido2027),
    };
  }
  if (
    crtStr === '2' ||
    regNorm === 'sn_sublimite' ||
    regNorm === 'simples_excesso_sublimite' ||
    regNorm === 'simples_sublimite'
  ) {
    return {
      regimeMotor: simplesHibrido2027 ? 'simples_hibrido' : 'presumido',
      regimeChave: 'sn_sublimite',
      crt: '2',
      ehSimplesTradicional: false,
      ehSimplesHibrido: Boolean(simplesHibrido2027),
    };
  }
  if (regNorm === 'real' || regNorm === 'lr' || regNorm === 'lucro_real') {
    return {
      regimeMotor: 'real',
      regimeChave: 'lucro_real',
      crt: '3',
      ehSimplesTradicional: false,
      ehSimplesHibrido: false,
    };
  }
  if (regNorm === 'presumido' || regNorm === 'lp' || regNorm === 'lucro_presumido') {
    return {
      regimeMotor: 'presumido',
      regimeChave: 'lucro_presumido',
      crt: '3',
      ehSimplesTradicional: false,
      ehSimplesHibrido: false,
    };
  }
  // Simples Nacional (CRT 1)
  if (simplesHibrido2027) {
    return {
      regimeMotor: 'simples_hibrido',
      regimeChave: 'simples_hibrido',
      crt: '1',
      ehSimplesTradicional: false,
      ehSimplesHibrido: true,
    };
  }
  return {
    regimeMotor: 'simples',
    regimeChave: 'simples_nacional',
    crt: '1',
    ehSimplesTradicional: true,
    ehSimplesHibrido: false,
  };
}

function resolverNcmSaidaSeguro(
  ncmEntradaXml: string,
  nItem: number,
  cProd: string,
  saneadoMap?: Record<string | number, string>
): string {
  const raw = saneadoMap?.[nItem] ?? saneadoMap?.[String(nItem)] ?? saneadoMap?.[cProd];
  if (!raw) return ncmEntradaXml;
  const cand = digitos(raw);
  // Trava anti-salto cross-capítulo (ex.: 8516.90.00 jamais vira 9110.90.00 sem ato formal)
  if (cand.length === 8 && ncmEntradaXml.length === 8 && cand.slice(0, 2) === ncmEntradaXml.slice(0, 2)) {
    return cand;
  }
  return ncmEntradaXml;
}

function resolverStatusCalculoItem(diag: any, totalDevidoItem: number): StatusCalculoDebitoEntrada {
  if (
    diag?.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX' ||
    diag?.modalidade === 'PENDENTE_CONFERENCIA_ANEXO_IX'
  ) {
    return 'BLOQUEADO_ENQUADRAMENTO_PENDENTE';
  }
  if (
    diag?.statusRetencaoOrigem === 'RETENCAO_INDEVIDA_ITEM_EXCLUIDO' ||
    Boolean(diag?.stRetidaIndevidamente)
  ) {
    return 'RETENCAO_INDEVIDA_ITEM_EXCLUIDO';
  }
  if (diag?.statusRetencaoOrigem === 'RETENCAO_ORIGEM_A_MENOR') {
    return 'RETENCAO_ORIGEM_A_MENOR';
  }
  if (diag?.statusRetencaoOrigem === 'RETENCAO_ORIGEM_A_MAIOR') {
    return 'RETENCAO_ORIGEM_A_MAIOR';
  }
  if (diag?.statusRetencaoOrigem === 'RETENCAO_ORIGEM_CONFORME') {
    return 'RETENCAO_ORIGEM_CONFORME';
  }
  if (totalDevidoItem > 0) {
    return 'CALCULADO_COM_REGRA_CONFIRMADA';
  }
  return 'NAO_DEVIDO_COM_FUNDAMENTO_CONFIRMADO';
}

function resolverDocumentoGuia(forma: FormaRecolhimentoPr | null, guiaFallback?: string): string {
  if (forma) {
    if (forma.guia === 'CONTA_GRAFICA_EFD') return 'CONTA_GRAFICA_EFD';
    if (forma.guiaApartada) return 'GR-PR (Guia Apartada FECOP)';
    return 'GR-PR';
  }
  if (guiaFallback === 'GNRE') return 'GNRE';
  if (guiaFallback === 'CONTA_GRAFICA_EFD') return 'CONTA_GRAFICA_EFD';
  return 'GR-PR';
}

function formatarSegregacaoPgdasD(params: {
  crt: '1' | '2' | '3' | '4';
  sujeitoStNaSaida: boolean;
  ehMonofasicoPisCofins: boolean;
}): string {
  if (params.crt === '3') {
    return 'NAO_APLICAVEL_REGIME_NORMAL';
  }
  if (params.crt === '2') {
    return params.ehMonofasicoPisCofins
      ? 'SEGREGAR_PIS_COFINS_MONOFASICO_PGDAS_D'
      : 'NAO_APLICAVEL_ICMS_REGIME_NORMAL_PIS_COFINS_NO_DAS';
  }
  if (params.sujeitoStNaSaida && params.ehMonofasicoPisCofins) {
    return 'SEGREGAR_ICMS_ST_E_PIS_COFINS_MONOFASICO_PGDAS_D';
  }
  if (params.sujeitoStNaSaida) {
    return 'SEGREGAR_ICMS_ST_PGDAS_D (LC 123/2006 Art. 18, § 4º-A, I)';
  }
  if (params.ehMonofasicoPisCofins) {
    return 'SEGREGAR_PIS_COFINS_MONOFASICO_PGDAS_D';
  }
  return 'TRIBUTACAO_INTEGRAL_DAS (sem segregação de ST)';
}

function resolverCestSaidaPreservandoSubposicao(args: {
  sujeitoStNaSaida: boolean;
  ncmSaida: string;
  cestXml?: string;
  cestTabelaFallback?: string;
}): string | null {
  if (!args.sujeitoStNaSaida) return null;
  const xml7 = digitos(args.cestXml);
  const tab7 = digitos(args.cestTabelaFallback);
  const ncm8 = digitos(args.ncmSaida);

  const compativelComSubposicaoBebidas = (cest: string): boolean => {
    if (cest.length !== 7) return false;
    if (ncm8.startsWith('220291')) return cest.startsWith('03022');
    if (ncm8.startsWith('220300')) return cest.startsWith('03021') || cest.startsWith('03023');
    if (ncm8.startsWith('220210')) {
      return (
        cest.startsWith('03010') ||
        cest.startsWith('03011') ||
        cest.startsWith('03007') ||
        cest.startsWith('03008')
      );
    }
    return true;
  };

  if (xml7.length === 7) {
    const mesmoSegmento = tab7.length !== 7 || xml7.slice(0, 2) === tab7.slice(0, 2);
    if (mesmoSegmento && compativelComSubposicaoBebidas(xml7)) {
      return formatarCestCodigo(xml7) || xml7;
    }
  }
  if (tab7.length === 7) {
    return formatarCestCodigo(tab7) || tab7;
  }
  return null;
}

/**
 * Monta o Demonstrativo Consolidado de Incidências na Entrada em 4 Pilares (A/B/C/D)
 * com zero mutação dos inputs, `DecimalHalfEven` estrito e conformidade DEP-1/DEP-6.
 */
export function montarDemonstrativoIncidenciasEntrada(
  params: ParametrosDemonstrativoIncidenciasEntrada
): DemonstrativoIncidenciasNfe {
  const extracao: any = params.extracao || {};
  const ident: any = extracao.identificacao || {};
  const emit: any = extracao.emitente || {};
  const dest: any = extracao.destinatario || {};
  const itensRaw: any[] = Array.isArray(extracao.itens) ? extracao.itens : [];

  const emp = params.empresaDestinataria;
  const reg = normalizarRegimeDestinatario(
    emp?.regimeTributario ?? 'simples_nacional',
    emp?.crt,
    emp?.simplesHibrido2027
  );
  const inscritoEstadualPR = emp?.inscritoEstadualPR ?? true;
  const tipoEstabelecimento = emp?.tipoEstabelecimento ?? 'comercio';
  const diferimentoParcialArt28 = emp?.diferimentoParcialArt28 ?? true;

  const ufOrigem = String(emit.uf || ident.ufEmitente || 'SP').trim().toUpperCase();
  const ufDestino = String(dest.uf || emp?.uf || 'PR').trim().toUpperCase();
  const dataEmissaoRaw = String(ident.dataEmissao || new Date().toISOString().slice(0, 10));
  const dataEmissao = normalizarDataIsoEstrita(dataEmissaoRaw) ?? dataEmissaoRaw.slice(0, 10);
  const anoEmissao = parseInt(dataEmissao.slice(0, 4), 10) || 2026;
  const anoSaidaProjetado = params.anoSaidaProjetado ?? anoEmissao;

  const dataEntradaValida = normalizarDataIsoEstrita(params.dataEntradaFisicaPR);

  // Guarda de identidade: CNPJ obrigado da guia é SEMPRE o do destinatário no XML
  const cnpjDestXml = digitos(dest.cnpj);
  const cnpjEmpAtiva = digitos(emp?.cnpj);
  const divergente =
    cnpjDestXml.length === 14 && cnpjEmpAtiva.length === 14 && cnpjDestXml !== cnpjEmpAtiva;
  const divergenciaEmpresaAtiva = divergente
    ? {
        divergente: true,
        cnpjEmpresaAtiva: cnpjEmpAtiva,
        bloqueioGuiaAutomatica: true,
        aviso: `CNPJ da empresa ativa (${cnpjEmpAtiva}) diverge do destinatário do XML (${cnpjDestXml}). Guia automática bloqueada até conferência; o CNPJ legalmente obrigado permanece ${cnpjDestXml}.`,
      }
    : {
        divergente: false,
        ...(cnpjEmpAtiva.length === 14 ? { cnpjEmpresaAtiva: cnpjEmpAtiva } : {}),
        bloqueioGuiaAutomatica: false,
      };

  const destinacaoPadrao: DestinacaoMercadoria = params.destinacaoPadrao ?? 'comercializacao';
  const destinacaoPorItem = params.destinacaoPorItem || {};

  // 1. Executa motor DIFAL/ST/Antecipação PR (Etapa 1)
  const audDifal = auditarDifalCompletoEntradaPR(extracao, {
    crtDestinatario: reg.crt,
    inscritoEstadualPR,
    destinacaoPadrao,
    destinacaoPorItem,
    incluirIbsCbsBcIcms: params.incluirIbsCbsBcIcms,
    aplicarDiferimentoParcialArt16: params.aplicarDiferimentoParcialArt16,
    aplicarCarga12Art16SN: params.aplicarCarga12Art16SN,
    dataEntradaFisicaPR: dataEntradaValida,
    dataReferenciaPrazo: params.dataReferenciaPrazo,
  });

  const prazoNota = audDifal.demonstrativoDifalPR.prazoRecolhimento;
  const origemDataPrazoNota = prazoNota.origemDataPrazo ?? 'ESTIMADA_POR_DHEMI_CONFIRMAR_ENTRADA';
  const competenciaNota = prazoNota.competenciaApuracao ?? `${dataEmissao.slice(5, 7)}/${dataEmissao.slice(0, 4)}`;

  const itens: ItemDemonstrativoIncidencia[] = [];
  const itensPendentes: ItemPendenteDemonstrativo[] = [];
  const alertasSet = new Set<string>(audDifal.demonstrativoDifalPR.alertas || []);
  if (divergenciaEmpresaAtiva.aviso) {
    alertasSet.add(divergenciaEmpresaAtiva.aviso);
  }

  interface GuiaAcc {
    tributo: TributoArrecadacaoPr;
    rotuloTributo: string;
    cnpjObrigado: string;
    documento: string;
    codigoReceita: string | null;
    statusCodigoReceita: 'CONFERIR_PORTAL_SEFA_PR' | 'CONFIRMADO';
    orientacaoCodigoReceita: string;
    foraDoDas: boolean;
    declaracao: 'DeSTDA' | 'EFD-ICMS/IPI';
    competenciaApuracao: string;
    vencimentoGuia: string;
    vencimentoDestda?: string;
    origemDataPrazo: typeof origemDataPrazoNota;
    itensAbrangidos: Set<number>;
    baseCalculoDec: InstanceType<typeof DecimalHalfEven>;
    valorPrincipalDec: InstanceType<typeof DecimalHalfEven>;
    baseLegal: string;
    urlOficial: string;
  }

  const guiasMap = new Map<string, GuiaAcc>();

  const acumularGuia = (args: {
    tributo: TributoArrecadacaoPr;
    nItem: number;
    baseCalculo: number;
    valorPrincipal: number;
    forma: FormaRecolhimentoPr | null;
    guiaFallback?: string;
    competencia: string;
    vencimentoGuia: string;
    vencimentoDestda?: string;
    origemDataPrazo: typeof origemDataPrazoNota;
  }) => {
    const valDec = dec2(args.valorPrincipal);
    if (valDec.lte(0)) return;
    const forma =
      args.forma ??
      (inscritoEstadualPR ? consultarFormaRecolhimentoPr(args.tributo, reg.crt) : null);
    const documento = resolverDocumentoGuia(forma, args.guiaFallback);
    const codigoReceita = forma ? forma.codigoReceita : null;
    const statusCodigoReceita = forma ? forma.statusCodigoReceita : 'CONFERIR_PORTAL_SEFA_PR';
    const key = [
      args.tributo,
      documento,
      codigoReceita ?? statusCodigoReceita,
      args.competencia,
      args.vencimentoGuia,
    ].join('|');

    let acc = guiasMap.get(key);
    if (!acc) {
      acc = {
        tributo: args.tributo,
        rotuloTributo: forma?.rotulo ?? args.tributo,
        cnpjObrigado: cnpjDestXml || cnpjEmpAtiva,
        documento,
        codigoReceita,
        statusCodigoReceita,
        orientacaoCodigoReceita:
          forma?.observacao ??
          'Confirmar o código de receita vigente no portal SEFA/PR antes da emissão da guia.',
        foraDoDas: forma ? forma.foraDoDas : reg.crt === '1' || reg.crt === '4',
        declaracao: forma?.declaracao ?? (reg.crt === '1' || reg.crt === '4' ? 'DeSTDA' : 'EFD-ICMS/IPI'),
        competenciaApuracao: args.competencia,
        vencimentoGuia: args.vencimentoGuia,
        ...(args.vencimentoDestda ? { vencimentoDestda: args.vencimentoDestda } : {}),
        origemDataPrazo: args.origemDataPrazo,
        itensAbrangidos: new Set<number>(),
        baseCalculoDec: dec2(0),
        valorPrincipalDec: dec2(0),
        baseLegal: forma?.fundamentoLegal ?? 'RICMS/PR (Dec. nº 7.871/2017).',
        urlOficial: URL_PORTAL_SEFA_PR,
      };
      guiasMap.set(key, acc);
    }
    acc.itensAbrangidos.add(args.nItem);
    acc.baseCalculoDec = acc.baseCalculoDec.plus(dec2(args.baseCalculo));
    acc.valorPrincipalDec = acc.valorPrincipalDec.plus(valDec);
  };

  let totalDestacadoXmlDec = dec2(0);
  let totalStRetidoXmlDec = dec2(0);
  let totalDevidoDefinitivoDec = dec2(0);
  let totalRiscoPendenteDec = dec2(0);
  let totalRecuperavelCpc16Dec = dec2(0);
  let totalCiap1_48Dec = dec2(0);
  let totalCustoPorForaDec = dec2(0);
  let totalCustoEmbutidoDec = dec2(0);
  let cmvConsolidadoDec = dec2(0);

  for (let idx = 0; idx < itensRaw.length; idx++) {
    const it = itensRaw[idx];
    const nItem = Number(it.index ?? idx + 1);
    const cProd = String(it.cProd ?? nItem);
    const xProd = String(it.xProd ?? `Item ${nItem}`);
    const ncmEntradaXml = digitos(it.ncm);
    const cestXml = it.cest ? digitos(it.cest) || undefined : undefined;
    const cfopXml = digitos(it.cfop);
    const trib = it.tributos || {};
    const cstCsosnXml = String(trib.cstIcms ?? trib.csosn ?? '').trim();
    const orig = numSeguro(it.origemTabelaA ?? it.origemMercadoria ?? trib.orig, 0);
    const uCom = String(it.uCom ?? 'UN');
    const qComXml = numSeguro(it.qCom, 0);
    const qComDiv = qComXml > 0 ? qComXml : 1;
    const qCom = qComXml;

    const destOverride =
      destinacaoPorItem[nItem] ?? destinacaoPorItem[String(nItem)] ?? destinacaoPorItem[cProd];
    const destinacao: DestinacaoMercadoria =
      destOverride ?? inferirDestinacaoPorCfop(cfopXml, destinacaoPadrao);

    const diag =
      audDifal.itensDiagnostico[String(nItem)] ?? audDifal.itensDiagnostico[cProd];
    const itemDemo = audDifal.demonstrativoDifalPR.itens[idx];

    // ── Pilar A: Impostos XML (imutáveis) ──────────────────────────────────
    const vProd = dec2(it.vProd).toNumber();
    const vDesc = dec2(it.vDesc).toNumber();
    const vFrete = dec2(it.vFrete).toNumber();
    const vSeg = dec2(it.vSeg).toNumber();
    const vOutro = dec2(it.vOutro).toNumber();

    const vIcmsProprio = dec2(trib.vICMS ?? trib.vIcms).toNumber();
    const pIcms = numSeguro(trib.pICMS ?? trib.pIcms, 0);
    const vIpi = dec2(trib.vIPI ?? trib.vIpi ?? it.vIPI).toNumber();
    const vIcmsStRetido = dec2(trib.vICMSST ?? trib.vIcmsSt).toNumber();
    const vFcpSt = dec2(trib.vFCPST ?? trib.vFcpSt).toNumber();
    const vPis = dec2(trib.vPIS ?? trib.vPis).toNumber();
    const vCofins = dec2(trib.vCOFINS ?? trib.vCofins).toNumber();
    const vIbs = dec2(trib.vIBS ?? trib.vIbs).toNumber();
    const vCbs = dec2(trib.vCBS ?? trib.vCbs).toNumber();
    const vIs = dec2(trib.vIS ?? trib.vIs).toNumber();

    const totalDestacadoXmlDecItem = dec2(vIcmsProprio)
      .plus(vIpi)
      .plus(vIcmsStRetido)
      .plus(vFcpSt)
      .plus(vPis)
      .plus(vCofins)
      .plus(vIbs)
      .plus(vCbs)
      .plus(vIs);
    const totalDestacadoXml = totalDestacadoXmlDecItem.toNumber();
    totalDestacadoXmlDec = totalDestacadoXmlDec.plus(totalDestacadoXmlDecItem);
    totalStRetidoXmlDec = totalStRetidoXmlDec.plus(vIcmsStRetido);

    // ── Pilar B: Débitos Devidos na Entrada ────────────────────────────────
    const ehDifal =
      diag?.modalidade === 'DIFAL_USO_CONSUMO' || diag?.modalidade === 'DIFAL_ATIVO_IMOBILIZADO';
    const ehAntec16 = diag?.modalidade === 'ANTECIPACAO_4_PCT_ART16';
    const ehComplementoSt = diag?.statusRetencaoOrigem === 'RETENCAO_ORIGEM_A_MENOR';
    const ehStEntrada =
      !ehComplementoSt &&
      (diag?.modalidade === 'ICMS_ST_ENTRADA_ANEXO_IX' ||
        diag?.modalidade === 'ICMS_ST_ENTRADA_ART11');

    const valorIcmsStEntrada = ehStEntrada ? dec2(diag?.valorIcmsStEntrada).toNumber() : 0;
    const valorComplementoStEntrada = ehComplementoSt
      ? dec2(diag?.valorComplementoStEntrada).toNumber()
      : 0;
    const valorAntecipacaoArt16 = ehAntec16
      ? dec2(diag?.valorAntecipacaoArt16 ?? diag?.valorDebitoDifal).toNumber()
      : 0;
    const valorDifalBaseDupla = ehDifal
      ? dec2(diag?.valorDifalConsumoAtivo ?? diag?.valorDebitoDifal).toNumber()
      : 0;
    const valorFecopEntrada = dec2(diag?.valorDebitoFecop).toNumber();

    const totalDevidoItemDec = dec2(valorIcmsStEntrada)
      .plus(valorComplementoStEntrada)
      .plus(valorAntecipacaoArt16)
      .plus(valorDifalBaseDupla)
      .plus(valorFecopEntrada);
    const totalDevidoEntradaItem = totalDevidoItemDec.toNumber();
    const statusCalculo = resolverStatusCalculoItem(diag, totalDevidoEntradaItem);
    const ehPendenteAnexoIX = statusCalculo === 'BLOQUEADO_ENQUADRAMENTO_PENDENTE';
    const valorRiscoPendenteItem = ehPendenteAnexoIX
      ? dec2(diag?.valorRiscoStEstimado).toNumber()
      : 0;

    totalDevidoDefinitivoDec = totalDevidoDefinitivoDec.plus(totalDevidoItemDec);
    totalRiscoPendenteDec = totalRiscoPendenteDec.plus(valorRiscoPendenteItem);

    const competenciaItem = diag?.competenciaApuracao ?? competenciaNota;
    const vencGuiaItem = prazoNota.dataVencimentoFormatada || diag?.vencimento || 'A confirmar';
    const vencDestdaItem = diag?.vencimentoDestda ?? prazoNota.vencimentoDestda;
    const origemPrazoItem = diag?.origemDataPrazo ?? origemDataPrazoNota;

    const ehOperacaoInternaPr = ufOrigem === 'PR' && ufDestino === 'PR';
    const resMvaInternaPr = ehOperacaoInternaPr
      ? resolverCestMvaSeguro({
          ncm: ncmEntradaXml,
          cest: cestXml,
          descricao: xProd,
          uf: 'PR',
          ufOrigem: 'PR',
          ufDestino: 'PR',
          dataFatoGerador: dataEmissao,
          modoEstritoBinomio: true,
        })
      : null;
    const ehCombustivelInternaPr =
      ehOperacaoInternaPr &&
      (ncmEntradaXml.startsWith('2710') ||
        cstCsosnXml === '61' ||
        ['5655', '5656', '5667'].includes(cfopXml));
    const cestTabNormItem = digitos(resMvaInternaPr?.cestTabela ?? resMvaInternaPr?.cestOficial);
    const cestDivergenteReal =
      Boolean(resMvaInternaPr?.cestDivergente) &&
      !(cestXml && cestTabNormItem && cestXml.slice(0, 2) === cestTabNormItem.slice(0, 2));
    const temSinalStXmlInterna =
      ehOperacaoInternaPr &&
      !cestDivergenteReal &&
      (['5405', '5403', '5401'].includes(cfopXml) ||
        ['10', '60', '201', '202', '500'].includes(cstCsosnXml) ||
        vIcmsStRetido > 0);
    const statusStEfetivo = ehOperacaoInternaPr
      ? ehCombustivelInternaPr
        ? 'MONOFASICO_AD_REM'
        : resMvaInternaPr?.statusSt === 'EXCLUIDO_ST_PR'
        ? 'EXCLUIDO_ST_PR'
        : resMvaInternaPr?.statusSt === 'SUJEITO_ST' ||
          (temSinalStXmlInterna && !diag?.stRetidaIndevidamente)
        ? 'SUJEITO_ST'
        : resMvaInternaPr?.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX'
        ? 'PENDENTE_CONFERENCIA_ANEXO_IX'
        : 'FORA_ANEXO_IX_PR'
      : diag?.statusSt ?? 'FORA_ANEXO_IX_PR';

    const debitosEntrada: DebitosEntradaItemIncidencia = {
      valorIcmsStEntrada,
      valorComplementoStEntrada,
      valorAntecipacaoArt16,
      valorDifalBaseDupla,
      valorFecopEntrada,
      totalDevidoEntradaItem,
      valorRiscoPendenteItem,
      statusSt: statusStEfetivo,
      statusCalculo,
      formaRecolhimento: diag?.formaRecolhimento ?? null,
      competenciaApuracao: competenciaItem,
      vencimentoGuia: vencGuiaItem,
      ...(vencDestdaItem ? { vencimentoDestda: vencDestdaItem } : {}),
      origemDataPrazo: origemPrazoItem,
      fundamentacaoLegal: diag?.fundamentacaoLegal ?? '',
      memoriaCalculo: diag?.memoriaCalculo ?? [],
      alertas: diag?.alertasAuditoria ?? [],
    };

    for (const a of debitosEntrada.alertas) alertasSet.add(a);

    if (valorIcmsStEntrada > 0) {
      acumularGuia({
        tributo: 'ICMS_ST_ENTRADA_ART11',
        nItem,
        baseCalculo: diag?.baseCalculoSt ?? diag?.baseOperacaoSt ?? 0,
        valorPrincipal: valorIcmsStEntrada,
        forma: diag?.formaRecolhimento ?? null,
        guiaFallback: diag?.guiaRecolhimento,
        competencia: competenciaItem,
        vencimentoGuia: vencGuiaItem,
        vencimentoDestda: vencDestdaItem,
        origemDataPrazo: origemPrazoItem,
      });
    }
    if (valorComplementoStEntrada > 0) {
      acumularGuia({
        tributo: 'ICMS_ST_COMPLEMENTO_ORIGEM',
        nItem,
        baseCalculo: diag?.baseCalculoSt ?? diag?.baseOperacaoSt ?? 0,
        valorPrincipal: valorComplementoStEntrada,
        forma: diag?.formaRecolhimento ?? null,
        guiaFallback: diag?.guiaRecolhimento,
        competencia: competenciaItem,
        vencimentoGuia: vencGuiaItem,
        vencimentoDestda: vencDestdaItem,
        origemDataPrazo: origemPrazoItem,
      });
    }
    if (valorAntecipacaoArt16 > 0) {
      acumularGuia({
        tributo: 'ANTECIPACAO_ART16_4PCT',
        nItem,
        baseCalculo: diag?.baseCalculoOperacao ?? 0,
        valorPrincipal: valorAntecipacaoArt16,
        forma: diag?.formaRecolhimento ?? null,
        guiaFallback: diag?.guiaRecolhimento,
        competencia: competenciaItem,
        vencimentoGuia: vencGuiaItem,
        vencimentoDestda: vencDestdaItem,
        origemDataPrazo: origemPrazoItem,
      });
    }
    if (valorDifalBaseDupla > 0) {
      acumularGuia({
        tributo: 'DIFAL_BASE_DUPLA_USO_ATIVO',
        nItem,
        baseCalculo: diag?.baseCalculoDifal ?? 0,
        valorPrincipal: valorDifalBaseDupla,
        forma: diag?.formaRecolhimento ?? null,
        guiaFallback: diag?.guiaRecolhimento,
        competencia: competenciaItem,
        vencimentoGuia: vencGuiaItem,
        vencimentoDestda: vencDestdaItem,
        origemDataPrazo: origemPrazoItem,
      });
    }
    if (valorFecopEntrada > 0) {
      acumularGuia({
        tributo: 'FECOP_2PCT_ANEXO_XII',
        nItem,
        baseCalculo: diag?.baseCalculoSt ?? diag?.baseCalculoDifal ?? diag?.baseCalculoOperacao ?? 0,
        valorPrincipal: valorFecopEntrada,
        forma: inscritoEstadualPR ? consultarFormaRecolhimentoPr('FECOP_2PCT_ANEXO_XII', reg.crt) : null,
        guiaFallback: diag?.guiaRecolhimento,
        competencia: competenciaItem,
        vencimentoGuia: vencGuiaItem,
        vencimentoDestda: vencDestdaItem,
        origemDataPrazo: origemPrazoItem,
      });
    }

    if (
      statusCalculo === 'BLOQUEADO_ENQUADRAMENTO_PENDENTE' ||
      statusCalculo === 'RETENCAO_INDEVIDA_ITEM_EXCLUIDO'
    ) {
      itensPendentes.push({
        nItem,
        cProd,
        xProd,
        ncmEntradaXml,
        ...(cestXml ? { cestXml } : {}),
        statusCalculo,
        valorRiscoEstimado:
          statusCalculo === 'BLOQUEADO_ENQUADRAMENTO_PENDENTE'
            ? valorRiscoPendenteItem
            : dec2(vIcmsStRetido).plus(vFcpSt).toNumber(),
        ...(diag?.segmentosConflitantes ? { segmentosConflitantes: diag.segmentosConflitantes } : {}),
        motivo: diag?.motivoDispensa ?? diag?.alertasAuditoria?.[0] ?? statusCalculo,
        acaoRecomendada:
          statusCalculo === 'BLOQUEADO_ENQUADRAMENTO_PENDENTE'
            ? 'Confirmar segmento/CEST no Anexo IX do RICMS/PR (descrição física do produto) antes de gerar guia ou marcar saída com ST.'
            : 'Orientar recusa/devolução ou pedido de restituição da ST destacada indevidamente sobre item excluído no PR; manter saída fora da ST.',
      });
    }

    // ── Pilar C: Destino Contábil CPC 16 ───────────────────────────────────
    const ehBonificacaoOuAmostraGratuita =
      ['5910', '6910', '1910', '2910', '5911', '6911', '1911', '2911'].includes(cfopXml) ||
      String(it.tPag ?? '').trim() === '90' ||
      /amostra\s*gr[aá]tis/i.test(xProd);

    const custo = calcularCustoItemCPC16(it, {
      regime: reg.regimeMotor,
      destinacao,
      tipoEstabelecimento,
      ufOrigem,
      ufDestino,
      anoBase: anoEmissao,
      dataFatoGerador: dataEmissao,
      vIcmsStEntradaArt11: valorIcmsStEntrada,
      vComplementoStEntrada: valorComplementoStEntrada,
      vAntecipacaoArt16: valorAntecipacaoArt16,
      vDifalNaoRecuperavel: valorDifalBaseDupla,
      vFecopEntrada: valorFecopEntrada,
      tPag: it.tPag,
    });

    const incidenciasDetalhadas = custo.incidenciasTributarias ?? [];
    let itemRecupDec = dec2(0);
    let itemCiapDec = dec2(0);
    let itemPorForaDec = dec2(0);
    let itemEmbutidoDec = dec2(0);
    for (const inc of incidenciasDetalhadas) {
      if (inc.classificacao === 'RECUPERAVEL') {
        itemRecupDec = itemRecupDec.plus(
          inc.embutidoNoVProd ? dec2(inc.impactoNoCmv).abs() : dec2(inc.valor)
        );
      } else if (inc.classificacao === 'CIAP_1_48') {
        itemCiapDec = itemCiapDec.plus(dec2(inc.valor));
      } else if (inc.classificacao === 'CUSTO_CMV') {
        if (inc.embutidoNoVProd) {
          itemEmbutidoDec = itemEmbutidoDec.plus(dec2(inc.valor));
        } else {
          itemPorForaDec = itemPorForaDec.plus(dec2(inc.impactoNoCmv));
        }
      }
    }

    const totalRecuperavel = itemRecupDec.toNumber();
    const totalCiap1_48 = itemCiapDec.toNumber();
    const totalCustoTributarioPorFora = itemPorForaDec.toNumber();
    const totalCustoTributarioEmbutidoVProd = itemEmbutidoDec.toNumber();
    const cmvTotal = dec2(custo.custoTotalReal).toNumber();
    const cmvUnitario = dec2(custo.custoUnitarioReal).toNumber();
    const cmvUnitarioPrecisao4 = Number(
      custo.custoUnitarioPrecisao4 ??
        new DecimalHalfEven(cmvTotal).div(qComDiv).toDecimalPlaces(4).toNumber()
    );

    totalRecuperavelCpc16Dec = totalRecuperavelCpc16Dec.plus(totalRecuperavel);
    totalCiap1_48Dec = totalCiap1_48Dec.plus(totalCiap1_48);
    totalCustoPorForaDec = totalCustoPorForaDec.plus(totalCustoTributarioPorFora);
    totalCustoEmbutidoDec = totalCustoEmbutidoDec.plus(totalCustoTributarioEmbutidoVProd);
    cmvConsolidadoDec = cmvConsolidadoDec.plus(cmvTotal);

    const fundCpc16 =
      custo.fundamentacaoLegal.find((f) => /Bonifica/i.test(f.norma))?.explicacao ??
      custo.fundamentacaoLegal[0]?.explicacao ??
      'Custo apurado segundo o Item 11 do CPC 16 (R1).';

    const destinoContabilCpc16: DestinoContabilCpc16ItemIncidencia = {
      incidenciasDetalhadas,
      totalRecuperavel,
      totalCiap1_48,
      totalCustoTributarioPorFora,
      totalCustoTributarioEmbutidoVProd,
      cmvTotal,
      cmvUnitario,
      cmvUnitarioPrecisao4,
      ehBonificacaoOuAmostraGratuita,
      justificativaCpc16: fundCpc16,
    };

    // ── Pilar D: Parametrização Completa de Saída para ERP ──────────────────
    const ncmSaida = resolverNcmSaidaSeguro(
      ncmEntradaXml,
      nItem,
      cProd,
      params.ncmSaneadoPorItem
    );

    const sujeitoStNaSaida = Boolean(
      diag?.modalidade !== 'ANTECIPACAO_4_PCT_ART16' &&
        statusStEfetivo === 'SUJEITO_ST' &&
        !diag?.stRetidaIndevidamente &&
        (ehOperacaoInternaPr ||
          diag?.statusRetencaoOrigem === 'RETENCAO_ORIGEM_CONFORME' ||
          diag?.statusRetencaoOrigem === 'RETENCAO_ORIGEM_A_MAIOR' ||
          diag?.statusRetencaoOrigem === 'ST_ANTERIOR_CST60' ||
          valorIcmsStEntrada > 0 ||
          valorComplementoStEntrada > 0)
    );

    const ehCombustivelMonofasico =
      statusStEfetivo === 'MONOFASICO_AD_REM' || ncmSaida.startsWith('2710');
    const cestTabelaFallbackRaw = digitos(
      diag?.cestAplicadoAnexoIX ??
        resMvaInternaPr?.cestTabela ??
        resMvaInternaPr?.cestOficial
    );
    const cestSaida = resolverCestSaidaPreservandoSubposicao({
      sujeitoStNaSaida,
      ncmSaida,
      cestXml,
      cestTabelaFallback: cestTabelaFallbackRaw || undefined,
    });

    const cfopSaidaInternaPr = ehCombustivelMonofasico
      ? '5656'
      : sujeitoStNaSaida
      ? '5405'
      : '5102';
    const cfopSaidaInterestadualB2B = ehCombustivelMonofasico ? '6656' : '6102';
    const cfopSaidaInterestadualB2C = ehCombustivelMonofasico ? '6656' : '6108';
    const alertaAdrcStInterestadual = sujeitoStNaSaida
      ? 'Venda interestadual de mercadoria com ICMS-ST recolhido/retido: emitir com CFOP 6102 e avaliar ressarcimento/restituição via ADRC-ST PR (Registro 1200 / ajuste EFD PR020211).'
      : undefined;

    const ssotB2C = resolverTributacaoSaida({
      ncm: ncmSaida,
      descricao: xProd,
      regime: reg.regimeMotor,
      crt: reg.crt,
      ufOrigem: ufDestino,
      ufDestino: ufDestino,
      operacao: 'interna',
      finalidade: 'comercializacao',
      producaoPropria: false,
      destinatarioContribuinte: false,
      temSt: sujeitoStNaSaida,
      anoBase: anoSaidaProjetado,
      regApIBSCBSSN: reg.ehSimplesHibrido ? '1' : '0',
      faixaIsentaPrSimples: emp?.faixaIsentaPrSimples,
    });

    const dadosPrSaida = resolverAliquotaPrBitemporal(
      ncmSaida,
      `${anoSaidaProjetado}-06-15`
    );

    const aplicarDifB2BPr =
      ufDestino === 'PR' &&
      !sujeitoStNaSaida &&
      !ehCombustivelMonofasico &&
      dadosPrSaida.aliquotaIcmsPct > 12 &&
      reg.crt !== '1' &&
      reg.crt !== '4' &&
      diferimentoParcialArt28;

    const ssotB2B = resolverTributacaoSaida({
      ncm: ncmSaida,
      descricao: xProd,
      regime: reg.regimeMotor,
      crt: reg.crt,
      ufOrigem: ufDestino,
      ufDestino: ufDestino,
      operacao: 'interna',
      finalidade: 'comercializacao',
      producaoPropria: false,
      destinatarioContribuinte: true,
      temSt: sujeitoStNaSaida,
      anoBase: anoSaidaProjetado,
      regApIBSCBSSN: reg.ehSimplesHibrido ? '1' : '0',
      permiteCreditoSn: reg.crt === '1' && !emp?.faixaIsentaPrSimples,
      faixaIsentaPrSimples: emp?.faixaIsentaPrSimples,
      aplicarDiferimentoParcialB2BPr: aplicarDifB2BPr,
    });

    const aliquotaIcmsSaidaPrPct =
      sujeitoStNaSaida || ehCombustivelMonofasico ? 0 : dadosPrSaida.aliquotaIcmsPct;
    const aliquotaIcmsSaidaInternaB2BPct =
      sujeitoStNaSaida || ehCombustivelMonofasico
        ? 0
        : ssotB2B.cstOuCsosnIcms === '51'
        ? Math.min(12, dadosPrSaida.aliquotaIcmsPct)
        : dadosPrSaida.aliquotaIcmsPct;
    const fecopSaidaPct =
      sujeitoStNaSaida || ehCombustivelMonofasico ? 0 : dadosPrSaida.aliquotaFecopPct;

    // Reforma na saída (DEP-6 + LC 214/2025 Art. 348, III para SN Tradicional 2026)
    const confReforma =
      params.cClassTribConfirmadoPorItem?.[nItem] ??
      params.cClassTribConfirmadoPorItem?.[String(nItem)] ??
      params.cClassTribConfirmadoPorItem?.[cProd];
    const xmlCClass = String(trib.cClassTrib ?? '').replace(/\D/g, '');
    const xmlCstIbs = String(trib.cstIbsCbs ?? '').replace(/\D/g, '');

    let reformaSaida: ReformaSaidaErpItem;
    if (ssotB2C.ibsCbsDispensadoSimples2026) {
      reformaSaida = {
        cstIbsCbsSaida: 'DISPENSADO_SN_2026',
        cClassTribSaida: 'DISPENSADO_SN_2026',
        aliqIbsSaidaPct: 0,
        aliqCbsSaidaPct: 0,
        reducaoIbsCbsPct: 0,
        dispensadoSimples2026: true,
        pendenteConfirmacaoDep6: false,
        observacao:
          'Dispensa de destaque próprio de IBS/CBS em 2026 para Simples Nacional tradicional (LC nº 214/2025, Art. 348, III).',
      };
    } else if (confReforma && validarClassTribOficial(confReforma.cClassTrib).valido) {
      const red = Math.max(0, Math.min(100, numSeguro(confReforma.reducaoPct, 0)));
      const fator = new DecimalHalfEven(1).minus(new DecimalHalfEven(red).div(100));
      reformaSaida = {
        cstIbsCbsSaida: confReforma.cstIbsCbs,
        cClassTribSaida: confReforma.cClassTrib,
        aliqIbsSaidaPct: new DecimalHalfEven(ssotB2C.aliqIbsPadraoAnoPct ?? 0)
          .mul(fator)
          .toDecimalPlaces(2)
          .toNumber(),
        aliqCbsSaidaPct: new DecimalHalfEven(ssotB2C.aliqCbsPadraoAnoPct ?? 0)
          .mul(fator)
          .toDecimalPlaces(2)
          .toNumber(),
        reducaoIbsCbsPct: red,
        dispensadoSimples2026: false,
        pendenteConfirmacaoDep6: false,
        observacao: 'cClassTrib confirmado explicitamente pelo usuário/catálogo oficial.',
      };
    } else {
      const validXml =
        xmlCClass.length === 6 && xmlCstIbs.length === 3
          ? validarClassTribOficial(xmlCClass)
          : null;
      const xmlCstCompativel =
        validXml?.valido && (!validXml.cstOficial || validXml.cstOficial === xmlCstIbs);

      if (validXml && xmlCstCompativel) {
        const redXml = Math.max(0, Math.min(100, numSeguro(validXml.reducaoOficialPct, 0)));
        const fatorXml = new DecimalHalfEven(1).minus(new DecimalHalfEven(redXml).div(100));
        reformaSaida = {
          cstIbsCbsSaida: xmlCstIbs,
          cClassTribSaida: xmlCClass,
          aliqIbsSaidaPct: new DecimalHalfEven(ssotB2C.aliqIbsPadraoAnoPct ?? 0)
            .mul(fatorXml)
            .toDecimalPlaces(2)
            .toNumber(),
          aliqCbsSaidaPct: new DecimalHalfEven(ssotB2C.aliqCbsPadraoAnoPct ?? 0)
            .mul(fatorXml)
            .toDecimalPlaces(2)
            .toNumber(),
          reducaoIbsCbsPct: redXml,
          dispensadoSimples2026: false,
          pendenteConfirmacaoDep6: false,
          observacao:
            reg.ehSimplesHibrido && anoSaidaProjetado >= 2027
              ? `Simples Híbrido ${anoSaidaProjetado}: IBS/CBS por fora (LC nº 214/2025) usando cClassTrib válido do XML${redXml > 0 ? ` (redução oficial ${redXml}%)` : ''}.`
              : `cClassTrib válido proveniente do XML e conferido na tabela oficial${redXml > 0 ? ` (redução oficial ${redXml}%)` : ''}.`,
        };
      } else {
        reformaSaida = {
          cstIbsCbsSaida: 'A_CONFIRMAR',
          cClassTribSaida: 'A_CONFIRMAR',
          aliqIbsSaidaPct: ssotB2C.aliqIbsPadraoAnoPct ?? 0,
          aliqCbsSaidaPct: ssotB2C.aliqCbsPadraoAnoPct ?? 0,
          reducaoIbsCbsPct: 0,
          dispensadoSimples2026: false,
          pendenteConfirmacaoDep6: true,
          observacao:
            'DEP-6: enquadramento IBS/CBS pendente de confirmação oficial (sem atribuição silenciosa de 000001).',
        };
      }
    }

    const mono = detectarMonofasiaPisCofins(ncmSaida);
    const segregacaoPgdasD = formatarSegregacaoPgdasD({
      crt: reg.crt,
      sujeitoStNaSaida,
      ehMonofasicoPisCofins: mono.ehMonofasico,
    });

    const parametrizacaoSaidaErp: ParametrizacaoSaidaErpItem = {
      ncmSaida,
      cestSaida,
      sujeitoStNaSaida,
      cfopSaidaInternaPr,
      cfopSaidaInterestadualB2B,
      cfopSaidaInterestadualB2C,
      ...(alertaAdrcStInterestadual ? { alertaAdrcStInterestadual } : {}),
      cstCsosnSaidaInternaB2C: ssotB2C.cstOuCsosnIcms,
      cstCsosnSaidaInternaB2B: ssotB2B.cstOuCsosnIcms,
      aliquotaIcmsSaidaPrPct,
      aliquotaIcmsSaidaInternaB2BPct,
      fecopSaidaPct,
      cBenefSaidaPr: null, // Trava Rejeição 928/930: nunca em SN nem em CST 00/10/60
      cBenefSaidaB2B: ssotB2B.cBenefSaidaSugerido ?? null,
      cstPisCofinsSaida: ssotB2C.cstPisCofins,
      cstIpiSaida: ssotB2C.cstIpi,
      reformaSaida,
      segregacaoPgdasD,
      cmvUnitarioCpc16: cmvUnitario,
      orientacaoImutabilidadeXml:
        ['5911', '6911', '1911', '2911'].includes(cfopXml) || /amostra\s*gr[aá]tis/i.test(xProd)
          ? 'Amostra grátis (não comercializável): projeção de saída meramente referencial caso haja futura revenda; não altera o XML recebido.'
          : 'Orientação para operações futuras — não altera o NCM/CFOP/CST/CSOSN original do XML recebido.',
    };

    const cfopEntradaSugeridoCalc =
      ehOperacaoInternaPr &&
      temSinalStXmlInterna &&
      statusStEfetivo === 'SUJEITO_ST' &&
      !diag?.stRetidaIndevidamente &&
      !cestDivergenteReal
        ? resolverCfopEntradaEscrituracao({
            cfopEmitente: cfopXml || '5102',
            destinacao,
            ufOrigem,
            ufDestino,
            cstIcms: trib.cstIcms,
            csosn: trib.csosn,
            vIcmsSt: vIcmsStRetido,
            stValidaRetidaXml: true,
            statusSt: statusStEfetivo,
            cestDivergente: cestDivergenteReal,
            finNFe: ident.finNFe,
          })
        : itemDemo?.cfopEntrada;

    itens.push({
      nItem,
      cProd,
      ...(it.cEAN ? { cEAN: String(it.cEAN) } : {}),
      xProd,
      ncmEntradaXml,
      ...(cestXml ? { cestXml } : {}),
      cfopXml,
      ...(cfopEntradaSugeridoCalc ? { cfopEntradaSugerido: cfopEntradaSugeridoCalc } : {}),
      cstCsosnXml,
      orig,
      uCom,
      qCom,
      vProd,
      vDesc,
      vFrete,
      vSeg,
      vOutro,
      destinacao,
      impostosXml: {
        vIcmsProprio,
        pIcms,
        vIpi,
        vIcmsStRetido,
        vFcpSt,
        vPis,
        vCofins,
        vIbs,
        vCbs,
        vIs,
        totalDestacadoXml,
        ...(diag?.statusRetencaoOrigem ? { statusRetencaoOrigem: diag.statusRetencaoOrigem } : {}),
        ...(diag?.valorStEsperadoOrigem !== undefined
          ? { valorStEsperadoOrigem: diag.valorStEsperadoOrigem }
          : {}),
        ...(diag?.diferencaStOrigem !== undefined
          ? { diferencaStOrigem: diag.diferencaStOrigem }
          : {}),
      },
      debitosEntrada,
      destinoContabilCpc16,
      parametrizacaoSaidaErp,
    });
  }

  const guiasAPagar: GuiaRecolhimentoConsolidada[] = Array.from(guiasMap.values()).map((g) => ({
    tributo: g.tributo,
    rotuloTributo: g.rotuloTributo,
    cnpjObrigado: g.cnpjObrigado,
    documento: g.documento,
    codigoReceita: g.codigoReceita,
    statusCodigoReceita: g.statusCodigoReceita,
    orientacaoCodigoReceita: g.orientacaoCodigoReceita,
    foraDoDas: g.foraDoDas,
    declaracao: g.declaracao,
    competenciaApuracao: g.competenciaApuracao,
    vencimentoGuia: g.vencimentoGuia,
    ...(g.vencimentoDestda ? { vencimentoDestda: g.vencimentoDestda } : {}),
    origemDataPrazo: g.origemDataPrazo,
    itensAbrangidos: Array.from(g.itensAbrangidos).sort((a, b) => a - b),
    qtdItens: g.itensAbrangidos.size,
    baseCalculoTotal: g.baseCalculoDec.toDecimalPlaces(2).toNumber(),
    valorPrincipalTotal: g.valorPrincipalDec.toDecimalPlaces(2).toNumber(),
    baseLegal: g.baseLegal,
    urlOficial: g.urlOficial,
    statusPagamento: 'A_CONFIRMAR_PAGAMENTO',
  }));

  const totalDevidoEntradaDefinitivo = totalDevidoDefinitivoDec.toDecimalPlaces(2).toNumber();
  const totalRiscoPendente = totalRiscoPendenteDec.toDecimalPlaces(2).toNumber();

  let vereditoConsolidado: VereditoConsolidadoIncidencias;
  if (totalDevidoEntradaDefinitivo > 0) {
    vereditoConsolidado =
      itensPendentes.length > 0
        ? 'RECOLHIMENTO_COM_PENDENCIAS'
        : 'RECOLHIMENTO_DEVIDO_A_CONFIRMAR';
  } else if (itensPendentes.length > 0) {
    vereditoConsolidado = 'APURACAO_PENDENTE_BLOQUEADA';
  } else {
    vereditoConsolidado = 'SEM_RECOLHIMENTO_DEVIDO';
  }

  const criticasEntrada = auditarCriticasNfeEntrada({
    extracao,
    empresaAtiva: emp
      ? {
          cnpj: emp.cnpj,
          razaoSocial: emp.razaoSocial,
          regime: reg.regimeChave,
        }
      : null,
    destinacaoPadrao,
    destinacaoPorItem,
  });

  return {
    versaoContrato: '1.0.0',
    geradoEm: params.geradoEm ?? new Date().toISOString(),
    ...(ident.chaveAcesso ? { chaveAcesso: String(ident.chaveAcesso) } : {}),
    ...(ident.numero ? { numeroNota: String(ident.numero) } : {}),
    ...(ident.serie ? { serieNota: String(ident.serie) } : {}),
    dataEmissao,
    ...(dataEntradaValida ? { dataEntradaFisicaPR: dataEntradaValida } : {}),
    origemDataPrazo: origemDataPrazoNota,
    competenciaApuracao: competenciaNota,
    ufOrigem,
    ufDestino,
    regimeDestinatario: reg.regimeChave,
    crtDestinatario: reg.crt,
    anoSaidaProjetado,
    destinatarioXml: {
      cnpj: cnpjDestXml,
      ...(dest.nome ? { razaoSocial: String(dest.nome) } : {}),
      uf: ufDestino,
      ...(dest.ie ? { ie: String(dest.ie) } : {}),
    },
    divergenciaEmpresaAtiva,
    resumoFinanceiro: {
      totalDestacadoXml: totalDestacadoXmlDec.toDecimalPlaces(2).toNumber(),
      totalStRetidoXml: totalStRetidoXmlDec.toDecimalPlaces(2).toNumber(),
      totalDevidoEntradaDefinitivo,
      totalRiscoPendente,
      totalRecuperavelCpc16: totalRecuperavelCpc16Dec.toDecimalPlaces(2).toNumber(),
      totalCiap1_48Cpc16: totalCiap1_48Dec.toDecimalPlaces(2).toNumber(),
      totalCustoTributarioPorForaCpc16: totalCustoPorForaDec.toDecimalPlaces(2).toNumber(),
      totalCustoTributarioEmbutidoVProdCpc16: totalCustoEmbutidoDec.toDecimalPlaces(2).toNumber(),
      cmvConsolidadoCpc16: cmvConsolidadoDec.toDecimalPlaces(2).toNumber(),
    },
    guiasAPagar,
    itensPendentes,
    itens,
    vereditoConsolidado,
    alertasConsolidados: Array.from(alertasSet),
    criticasEntrada,
  };
}
