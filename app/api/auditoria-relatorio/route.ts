import { NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { esc } from '@/lib/html';
import { ehSimplesNacionalRegime, sanitizarCfopEntradaContraDevolucaoIndevida } from '@/lib/cfop-resolver';
import { DecimalHalfEven } from '@/lib/math/decimal-fiscal';
import {
  formatarStatusReformaSaneamento,
  resolverRastreabilidadeSnapshot,
} from '@/lib/fiscal/saneamento-ncm';
import { detectarAlertasOperacionaisInfCpl } from '@/lib/fiscal/operacao-casada-custos';
import {
  avaliarGuardasCoerenciaRelatorio,
  fromAuditoriaEntrada,
  projetarEspelhoRelatorioConsolidado,
  type RelatorioDeParaConsolidado,
} from '@/lib/fiscal/de-para';
import {
  formatarSeloContextoTemporal,
  normalizarContextoTemporalRegime,
} from '@/lib/fiscal/contexto-temporal-regime';
import { validarCoerenciaTotaisCpc16Generico } from '@/lib/custos';
import { gerarHtmlRelatorioDePara } from '@/lib/relatorio-de-para-html';
import { gerarTxtRelatorioDePara } from '@/lib/relatorio-de-para-txt';
import {
  gerarCsvCargaErpDePara,
  gerarCsvDeParaAuditoria,
  gerarJsonRelatorioDePara,
  sanitizarCelulaCsv as sanitizarCelulaCsvShared,
} from '@/lib/relatorio-de-para-csv';
import {
  getRtcMode,
  MENSAGEM_BLOQUEIO_HARDCODED,
} from '@/lib/integracoes/rfb-health';
import {
  PORTELA_COPYRIGHT,
  PORTELA_FOOTER_CSS,
  PORTELA_HEADER_CSS,
  PORTELA_VERSION,
  renderHeaderPortela,
} from '@/lib/relatorio-header';

import type { DemonstrativoIncidenciasNfe } from '@/lib/types/demonstrativo-incidencias';

function sanitizarLinhaTxt(val: unknown): string {
  return String(val ?? '').replace(/\r?\n|\r/g, ' ').trim();
}

function fmtMoeda(val: number | string | undefined | null): string {
  const n = typeof val === 'number' ? val : parseFloat(String(val ?? 0));
  if (isNaN(n)) return 'R$ 0,00';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function fmtPct(val: number | string | undefined | null, casas = 2): string {
  const n = typeof val === 'number' ? val : parseFloat(String(val ?? 0));
  if (isNaN(n)) return '0,00%';
  return `${n.toFixed(casas).replace('.', ',')}%`;
}

function sanitizarCelulaCsv(val: unknown, isNumerico = false): string {
  const cel = sanitizarCelulaCsvShared(val, isNumerico);
  return cel.startsWith('"') && cel.endsWith('"') ? cel : `"${cel.replace(/"/g, '""')}"`;
}

const diagnosticoDifalSchema = z.object({
  sujeitoDifal: z.boolean().optional().nullable(),
  modalidade: z.string().optional().nullable(),
  modalidadeBase: z.string().optional().nullable(),
  baseCalculoOperacao: z.number().optional().nullable(),
  baseCalculoDifal: z.number().optional().nullable(),
  aliquotaOrigem: z.number().optional().nullable(),
  aliquotaDestino: z.number().optional().nullable(),
  aliquotaFecop: z.number().optional().nullable(),
  aliquotaInternaEfetiva: z.number().optional().nullable(),
  valorDebitoDifal: z.number().optional().nullable(),
  valorDebitoFecop: z.number().optional().nullable(),
  valorTotalDebito: z.number().optional().nullable(),
  valorDifalConsumoAtivo: z.number().optional().nullable(),
  valorAntecipacaoArt16: z.number().optional().nullable(),
  mvaOriginalPct: z.number().optional().nullable(),
  mvaAjustadaPct: z.number().optional().nullable(),
  mvaAplicadaTipo: z.string().optional().nullable(),
  baseOperacaoSt: z.number().optional().nullable(),
  baseCalculoSt: z.number().optional().nullable(),
  valorIcmsStEntrada: z.number().optional().nullable(),
  cestAplicadoAnexoIX: z.string().optional().nullable(),
  regraMvaFundamento: z.string().optional().nullable(),
  motivoDispensa: z.string().optional().nullable(),
  statusRotulo: z.string().optional().nullable(),
  cstIcms: z.string().optional().nullable(),
  csosn: z.string().optional().nullable(),
  cfop: z.string().optional().nullable(),
  diferimentoParcialAplicado: z.boolean().optional().nullable(),
  parcelaIbsCbsBcIcms: z.number().optional().nullable(),
  efeitoCaixaLiquido: z.number().optional().nullable(),
  guiaRecolhimento: z.string().optional().nullable(),
  vencimento: z.string().optional().nullable(),
  codigoAjusteEfd: z.string().optional().nullable(),
  obrigacaoAcessoria: z.string().optional().nullable(),
  fundamentacaoLegal: z.string().optional().nullable(),
  memoriaCalculo: z.array(z.string()).optional().nullable(),
  alertasAuditoria: z.array(z.string()).optional().nullable(),
}).passthrough().optional().nullable();

const resumoDifalEntradaSchema = z.object({
  totalItensAnalisados: z.number().optional().nullable(),
  totalItensComDifal: z.number().optional().nullable(),
  totalDifalGeral: z.number().optional().nullable(),
  totalFecopGeral: z.number().optional().nullable(),
  totalGeralRecolher: z.number().optional().nullable(),
  exigeRecolhimentoNaNota: z.boolean().optional().nullable(),
  totalBaseDifal: z.number().optional().nullable(),
  totalDebitoDifal: z.number().optional().nullable(),
  totalDebitoFecop: z.number().optional().nullable(),
  totalAntecipacaoArt16: z.number().optional().nullable(),
  totalBaseStEntrada: z.number().optional().nullable(),
  totalIcmsStEntrada: z.number().optional().nullable(),
  totalComplementoStEntrada: z.number().optional().nullable(),
  qtdItensStEntradaArt11: z.number().optional().nullable(),
  totalEfeitoCaixaLiquido: z.number().optional().nullable(),
  origemDataPrazo: z.string().optional().nullable(),
  vencimentoDestda: z.string().optional().nullable(),
  competenciaApuracao: z.string().optional().nullable(),
  formasRecolhimentoResumo: z.array(z.record(z.string(), z.any())).optional().nullable(),
  guiasNecessarias: z.array(z.string()).optional().nullable(),
  prazoPrincipal: z.string().optional().nullable(),
  obrigacoesAcessorias: z.array(z.string()).optional().nullable(),
  alertasConsolidados: z.array(z.string()).optional().nullable(),
}).passthrough().optional().nullable();

const relatorioItemSchema = z.object({
  cProd: z.string().optional().nullable(),
  xProd: z.string().optional().nullable(),
  ncm: z.string().optional().nullable(),
  cest: z.string().optional().nullable(),
  cBenef: z.string().optional().nullable(),
  cEAN: z.string().optional().nullable(),
  cfopEntrada: z.string().optional().nullable(),
  cstIcmsEntrada: z.string().optional().nullable(),
  aliqIcms: z.string().optional().nullable(),
  permiteCredito: z.boolean().optional().nullable(),
  cstPisCofinsEntrada: z.string().optional().nullable(),
  aliqPis: z.string().optional().nullable(),
  aliqCofins: z.string().optional().nullable(),
  cClassTrib: z.string().optional().nullable(),
  aliqIbsTransitorio: z.string().optional().nullable(),
  aliqCbsTransitorio: z.string().optional().nullable(),
  regimeEspecial: z.string().optional().nullable(),
  instrucaoCadastro: z.string().optional().nullable(),
  destinacao: z.string().optional().nullable(),
  protocoloRevogado: z.string().optional().nullable(),
  statusPrazo: z.string().optional().nullable(),
  statusSt: z.string().optional().nullable(),
  valorRiscoStEstimado: z.number().optional().nullable(),
  segmentosConflitantes: z.array(z.string()).optional().nullable(),
  stRetidaIndevidamente: z.boolean().optional().nullable(),
  vBCSTRet: z.number().optional().nullable(),
  vBcStRet: z.number().optional().nullable(),
  vICMSSubstituto: z.number().optional().nullable(),
  vIcmsSubstituto: z.number().optional().nullable(),
  vICMSSTRet: z.number().optional().nullable(),
  vIcmsStRet: z.number().optional().nullable(),
  pST: z.number().optional().nullable(),
  pStRet: z.number().optional().nullable(),
  diagnosticoDifal: diagnosticoDifalSchema,
}).passthrough();

const empresaEntitySchema = z.object({
  id: z.string().optional().nullable(),
  razaoSocial: z.string().optional().nullable(),
  nomeFantasia: z.string().optional().nullable(),
  cnpj: z.string().optional().nullable(),
  uf: z.string().optional().nullable(),
  regime: z.string().optional().nullable(),
  cnaePrincipal: z.string().optional().nullable(),
  inscricaoEstadual: z.string().optional().nullable(),
}).passthrough().optional().nullable();

const nfeParteSchema = z.object({
  xNome: z.string().optional().nullable(),
  CNPJ: z.string().optional().nullable(),
  CPF: z.string().optional().nullable(),
  IE: z.string().optional().nullable(),
  enderEmit: z.object({ UF: z.string().optional().nullable() }).passthrough().optional().nullable(),
  enderDest: z.object({ UF: z.string().optional().nullable() }).passthrough().optional().nullable(),
}).passthrough().optional().nullable();

const relatorioPayloadSchema = z.object({
  format: z
    .enum([
      'html',
      'txt',
      'csv',
      'json',
      'de-para-html',
      'de-para-txt',
      'de-para-csv',
      'de-para-json',
      'carga-erp-csv',
    ])
    .optional()
    .default('html'),
  asAttachment: z.boolean().optional().default(true),
  bloquearIncoerencia: z.boolean().optional().default(false),
  permitirExportacaoComBloqueio: z.boolean().optional().default(false),
  empresaId: z.string().max(160).optional().nullable(),
  regApIBSCBSSN: z.enum(['0', '1', '2', '']).optional().nullable(),
  vigencia: z.enum(['2026', '01-02/2027', '03/2027+', '2029-2033']).optional().nullable(),
  relatorioDePara: z.any().optional().nullable(),
  parecerTecnicoXml: z.string().max(50_000).optional().nullable(),
  parecerConformidade: z.string().max(50_000).optional().nullable(),
  itens: z.array(relatorioItemSchema).max(1000).optional().nullable(),
  itensAuditados: z.array(z.any()).max(1000).optional().nullable(),
  totaisCpc16: z.any().optional().nullable(),
  cteFobResumo: z.any().optional().nullable(),
  resumoDifalEntrada: resumoDifalEntradaSchema,
  relatorioDifal: resumoDifalEntradaSchema,
  demonstrativoDifalPR: z.object({
    chaveNota: z.string().optional().nullable(),
    numeroNota: z.string().optional().nullable(),
    dataEmissao: z.string().optional().nullable(),
    ufEmitente: z.string().optional().nullable(),
    ufDestinatario: z.string().optional().nullable(),
    operacaoInterestadual: z.boolean().optional().nullable(),
    perfilContribuinte: z.string().optional().nullable(),
    exigeRecolhimento: z.boolean().optional().nullable(),
    itens: z.array(z.object({}).passthrough()).max(1000).optional().nullable(),
    somatorio: z.object({}).passthrough().optional().nullable(),
    prazoRecolhimento: z.object({}).passthrough().optional().nullable(),
    alertas: z.array(z.string()).max(200).optional().nullable(),
    parametrosAplicados: z.object({}).passthrough().optional().nullable(),
  }).passthrough().optional().nullable(),
  demonstrativoIncidencias: z.object({
    itens: z.array(z.record(z.string(), z.any())).max(1000).optional(),
    guiasAPagar: z.array(z.record(z.string(), z.any())).max(200).optional(),
    itensPendentes: z.array(z.record(z.string(), z.any())).max(200).optional(),
    alertasConsolidados: z.array(z.string()).max(200).optional(),
    criticasEntrada: z.array(z.record(z.string(), z.any())).max(500).optional(),
  }).passthrough().optional().nullable(),
  criticasEntrada: z.array(z.record(z.string(), z.any())).max(500).optional().nullable(),
  dataEntradaFisicaPR: z.string().max(30).optional().nullable(),
  itensDifalAntecipacao: z.array(z.object({
    nItem: z.number().optional().nullable(),
    cProd: z.string().optional().nullable(),
    xProd: z.string().optional().nullable(),
    modalidade: z.string().optional().nullable(),
  }).passthrough()).max(1000).optional().nullable(),
  parametrosEntradaPr: z.record(z.string(), z.any()).optional().nullable(),
  // Extensões Ciclo 6 (Sub-Etapas 19.5, 19.6 e 19.7)
  orquestracaoDag: z.any().optional().nullable(),
  auditoriaNfse: z.any().optional().nullable(),
  paridadeRfb: z.any().optional().nullable(),
  sha256: z.string().optional().nullable(),
  rastreabilidadeSnapshot: z.object({
    mode: z.string().optional().nullable(),
    updatedAt: z.string().optional().nullable(),
    snapshotSha256: z.string().optional().nullable(),
    normasVigentes: z.array(z.string()).optional().nullable(),
  }).passthrough().optional().nullable(),
  permitirSimulacaoHardcoded: z.boolean().optional().default(false),
  tituloDocumento: z.string().optional().nullable(),
  ufOrigem: z.string().optional().nullable(),
  ufDestino: z.string().optional().nullable(),
  anoCalendario: z.number().int().optional().nullable(),
  dataFatoGerador: z.string().optional().nullable(),
  chaveNfe: z.string().max(60).optional().nullable(),
  infCpl: z.string().max(10_000).optional().nullable(),
  infAdFisco: z.string().max(10_000).optional().nullable(),
  retirada: z.object({
    cnpj: z.string().max(20).optional().nullable(),
    cpf: z.string().max(16).optional().nullable(),
    xNome: z.string().max(200).optional().nullable(),
    uf: z.string().max(4).optional().nullable(),
    municipio: z.string().max(120).optional().nullable(),
    divergenteEmitenteUf: z.boolean().optional().nullable(),
    alertaUfDivergente: z.string().max(500).optional().nullable(),
  }).passthrough().optional().nullable(),
  alertasOperacionaisXml: z.array(z.object({
    codigo: z.string().max(80).optional().nullable(),
    severidade: z.string().max(20).optional().nullable(),
    origem: z.string().max(20).optional().nullable(),
    titulo: z.string().max(240).optional().nullable(),
    detalhe: z.string().max(1000).optional().nullable(),
    trechoOriginal: z.string().max(500).optional().nullable(),
  }).passthrough()).max(50).optional().nullable(),
  divergenciaCnpjDestinatario: z.object({
    cnpjDestinatarioXml: z.string().max(20),
    razaoSocialDestinatarioXml: z.string().max(200).optional().nullable(),
    cnpjEmpresaAtiva: z.string().max(20),
    razaoSocialEmpresaAtiva: z.string().max(200).optional().nullable(),
    regimeSimulado: z.string().max(80).optional().nullable(),
    mensagem: z.string().max(600),
  }).passthrough().optional().nullable(),
  operacaoCasada: z.record(z.string(), z.unknown()).optional().nullable(),
  // Contexto de Empresa Ativa e NF-e
  empresaAtiva: empresaEntitySchema,
  empresa: empresaEntitySchema,
  nfe: z.object({
    emitente: nfeParteSchema,
    destinatario: nfeParteSchema,
  }).passthrough().optional().nullable(),
  regime: z.string().optional().nullable(),
  finalidade: z.string().optional().nullable(),
}).passthrough();

const DE_PARA_FORMATS = new Set([
  'de-para-html',
  'de-para-txt',
  'de-para-csv',
  'de-para-json',
  'carga-erp-csv',
  'json',
]);

export async function POST(req: Request) {
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(clientIp, { maxRequests: 30, windowMs: 60_000 });
  if (!rateLimit.success) {
    return NextResponse.json(
      {
        error: 'Limite de requisições excedido para geração de relatórios.',
        codigo: 'RATE_LIMIT_EXCEEDED',
      },
      {
        status: 429,
        headers: {
          'Retry-After': String(rateLimit.retryAfterSec),
          'X-RateLimit-Limit': String(rateLimit.limit),
          'X-RateLimit-Remaining': String(rateLimit.remaining),
        },
      }
    );
  }

  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: 'Corpo da requisição JSON inválido ou malformado.', codigo: 'JSON_MALFORMADO' },
        { status: 400 }
      );
    }

    if (!body) {
      return NextResponse.json(
        { error: 'Nenhum dado fornecido para o relatório fiscal.', codigo: 'PAYLOAD_AUSENTE' },
        { status: 400 }
      );
    }

    const reqUrl = new URL(req.url);
    const queryFormat = reqUrl.searchParams.get('format');
    const bodyParaValidar = queryFormat ? { ...body, format: queryFormat } : body;

    const parseResult = relatorioPayloadSchema.safeParse(bodyParaValidar);
    if (!parseResult.success) {
      return NextResponse.json(
        {
          error: 'Estrutura inválida para geração de relatório.',
          detalhes: parseResult.error.issues,
          codigo: 'PAYLOAD_INVALIDO',
        },
        { status: 400 }
      );
    }

    const data = parseResult.data;
    const format = data.format;

    // V2: saneamento determinístico dos itens (CFOP sem devolução indevida, CEST do XML, CST 49 no SN).
    {
      const adqSimples = ehSimplesNacionalRegime(
        String((data.empresaAtiva as any)?.regime ?? (data.empresa as any)?.regime ?? (data as any).regime ?? ''),
        (data as any).parametrosEntradaPr?.crtDestinatario ??
          (data as any).demonstrativoDifalPR?.parametrosAplicados?.crtDestinatario ??
          (data as any).crtDestinatario
      );
      const finNFeRel =
        (data as any).identificacao?.finNFe ??
        (data as any).nfe?.ide?.finNFe ??
        (data as any).finNFe;
      const natOpRel =
        (data as any).identificacao?.naturezaOperacao ??
        (data as any).nfe?.ide?.natOp ??
        (data as any).naturezaOperacao;
      for (const it of (data.itens || []) as any[]) {
        const cfopOrigem = String(it.cfopSaida ?? it.cfopOrigem ?? it.cfop ?? '');
        if (it.cfopEntrada) {
          it.cfopEntrada = sanitizarCfopEntradaContraDevolucaoIndevida({
            cfopEntradaCandidato: it.cfopEntrada,
            cfopEmitente: cfopOrigem || (String(it.cfopEntrada).startsWith('2') ? '6102' : '5102'),
            destinacao: it.destinacao,
            finNFe: finNFeRel,
            naturezaOperacao: natOpRel,
          }) ?? it.cfopEntrada;
        }
        if (!it.cest && it.cestDeclaradoXml) it.cest = it.cestDeclaradoXml;
        if (adqSimples) {
          it.cstPisCofinsEntrada = '49';
        }
      }
    }

    if (DE_PARA_FORMATS.has(format)) {
      const temItensAuditados = Array.isArray(data.itensAuditados) && data.itensAuditados.length > 0;
      const temItensSimples = Array.isArray(data.itens) && data.itens.length > 0;
      const temRelatorioPronto =
        data.relatorioDePara &&
        Array.isArray(data.relatorioDePara.itens) &&
        data.relatorioDePara.itens.length > 0;
      if (!temItensAuditados && !temItensSimples && !temRelatorioPronto) {
        return NextResponse.json(
          {
            error: 'Informe ao menos um item (itensAuditados, itens ou relatorioDePara.itens) para gerar o Relatório De-Para.',
            codigo: 'PAYLOAD_INVALIDO',
          },
          { status: 400 }
        );
      }
    }
    const dataHoraFormatada = new Date().toLocaleString('pt-BR');

    const rtcStatus = await getRtcMode();
    const isRascunhoHardcoded = rtcStatus.mode === 'hardcoded' && Boolean(data.permitirSimulacaoHardcoded);
    if (rtcStatus.mode === 'hardcoded' && !data.permitirSimulacaoHardcoded) {
      return NextResponse.json(
        {
          error: MENSAGEM_BLOQUEIO_HARDCODED,
          codigo: 'RTC_HARDCODED_BLOQUEADO',
          rtcStatus,
        },
        { status: 503 }
      );
    }

    // Extrair dados do DAG, NFS-e e Paridade
    const dag = data.orquestracaoDag;
    const nfse = data.auditoriaNfse;
    const paridade = data.paridadeRfb || dag?.etapas?.rtc?.paridadeRfb;
    const sha256Calculado = data.sha256 || dag?.sha256Xml || nfse?.extracao?.sha256 || rtcStatus.snapshotSha256 || 'N/A';
    const rtcNormasArr = [
      rtcStatus.normasVigentes.ntNfe,
      rtcStatus.normasVigentes.ricmsPr,
      rtcStatus.normasVigentes.lcReforma,
    ];
    const rastreabilidadeSaneamento = resolverRastreabilidadeSnapshot(
      {
        mode: data.rastreabilidadeSnapshot?.mode || rtcStatus.mode,
        updatedAt: data.rastreabilidadeSnapshot?.updatedAt || rtcStatus.updatedAt || new Date().toISOString(),
        snapshotSha256: data.rastreabilidadeSnapshot?.snapshotSha256 || rtcStatus.snapshotSha256 || sha256Calculado,
        normasVigentes:
          Array.isArray(data.rastreabilidadeSnapshot?.normasVigentes) && data.rastreabilidadeSnapshot.normasVigentes.length > 0
            ? data.rastreabilidadeSnapshot.normasVigentes
            : rtcNormasArr,
        rascunhoNaoOficial: isRascunhoHardcoded,
      },
      sha256Calculado
    );

    const contextoTemporal = normalizarContextoTemporalRegime({
      empresaId:
        data.empresaId ||
        data.empresaAtiva?.id ||
        data.empresa?.id ||
        (data.relatorioDePara as any)?.contextoTemporal?.empresaId ||
        (data.relatorioDePara as any)?.operacao?.empresaId ||
        '',
      regimeTributario:
        data.empresaAtiva?.regime ||
        data.empresa?.regime ||
        data.regime ||
        (data.relatorioDePara as any)?.contextoTemporal?.regimeTributario ||
        (data.relatorioDePara as any)?.operacao?.regimeTributario ||
        'presumido',
      regApIBSCBSSN:
        data.regApIBSCBSSN ??
        (data.relatorioDePara as any)?.contextoTemporal?.regApIBSCBSSN ??
        (data.relatorioDePara as any)?.operacao?.regApIBSCBSSN,
      dataFatoGerador:
        data.dataFatoGerador ||
        (data.relatorioDePara as any)?.contextoTemporal?.dataFatoGerador ||
        (data.relatorioDePara as any)?.operacao?.dataFatoGerador ||
        data.demonstrativoDifalPR?.dataEmissao ||
        undefined,
      vigencia:
        data.vigencia ??
        (data.relatorioDePara as any)?.contextoTemporal?.vigencia ??
        (data.relatorioDePara as any)?.operacao?.vigencia,
      anoCalendario:
        data.anoCalendario ||
        (data.relatorioDePara as any)?.operacao?.anoCalendario ||
        undefined,
      snapshotSha256: rastreabilidadeSaneamento.snapshotSha256,
    });
    const fiscalHeaders = {
      'X-Fiscal-Vigencia': contextoTemporal.vigencia,
      'X-Fiscal-Regime': contextoTemporal.regimeTributario,
      'X-Snapshot-Sha256': contextoTemporal.snapshotSha256,
    };

    // Guarda CPC 16: valida totaisCpc16 vs soma dos itensAuditados quando os itens informam os totais correspondentes
    if (
      Array.isArray(data.itensAuditados) &&
      data.itensAuditados.length > 0 &&
      data.totaisCpc16 &&
      typeof data.totaisCpc16 === 'object' &&
      !data.permitirExportacaoComBloqueio
    ) {
      const tcCheck = data.totaisCpc16 as Record<string, any>;
      const audItens = data.itensAuditados as any[];
      const todosTemCmvTotal = audItens.every(
        (aud) =>
          typeof aud?.custoCpc16?.cmvLiquidoTotal === 'number' ||
          typeof aud?.custoTotalReal === 'number'
      );
      const todosTemCredTotal = audItens.every(
        (aud) =>
          typeof aud?.custoCpc16?.creditosRecuperaveis?.total === 'number' ||
          typeof aud?.impostosRecuperaveis?.total === 'number'
      );
      const todosTemTribTotal = audItens.every(
        (aud) =>
          typeof aud?.custoCpc16?.tributosNaoRecuperaveis?.total === 'number' ||
          typeof aud?.tributosNaoRecuperaveis?.total === 'number'
      );

      if (todosTemCmvTotal || todosTemCredTotal || todosTemTribTotal) {
        const valCpc = validarCoerenciaTotaisCpc16Generico({
          itens: audItens.map((aud) => ({
            cmvTotal: aud?.custoCpc16?.cmvLiquidoTotal ?? aud?.custoTotalReal,
            creditosRecuperaveisTotal:
              aud?.custoCpc16?.creditosRecuperaveis?.total ?? aud?.impostosRecuperaveis?.total,
            tributosNaoRecuperaveisTotal:
              aud?.custoCpc16?.tributosNaoRecuperaveis?.total ?? aud?.tributosNaoRecuperaveis?.total,
          })),
          totaisInformados: {
            ...(todosTemCmvTotal
              ? {
                  cmvLiquidoTotal: tcCheck.cmvLiquidoTotal,
                  custoTotalRealConsolidado: tcCheck.custoTotalRealConsolidado,
                }
              : {}),
            ...(todosTemCredTotal
              ? {
                  creditosRecuperaveisTotal: tcCheck.creditosRecuperaveisTotal,
                  impostosRecuperaveisTotais: tcCheck.impostosRecuperaveisTotais,
                }
              : {}),
            ...(todosTemTribTotal
              ? { tributosNaoRecuperaveisTotais: tcCheck.tributosNaoRecuperaveisTotais }
              : {}),
          },
        });
        if (!valCpc.coerente) {
          const coerenciaCpc = {
            coerente: false,
            bloqueiaConforme: true,
            bloqueiaExportacao: true,
            violacoes: valCpc.divergencias.map((d) => ({
              codigo: 'DIVERGENCIA_TOTAIS_CPC16' as const,
              severidade: 'BLOQUEANTE' as const,
              campo: d.campo,
              detalhe: d.detalhe,
              baseLegal: 'CPC 16 (R1), Item 11 — reconciliação exata em centavos (DecimalHalfEven).',
            })),
          };
          return NextResponse.json(
            {
              error: 'Exportação bloqueada por divergência nos totais CPC 16.',
              codigo: 'BLOQUEIO_COERENCIA_FISCAL',
              coerencia: coerenciaCpc,
              contextoTemporal,
            },
            { status: 422, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...fiscalHeaders } }
          );
        }
      }
    }
    const resumoDifal = data.resumoDifalEntrada || data.relatorioDifal;
    const demoDifal = (data.demonstrativoDifalPR as any) || null;
    const paramsPr = (data.parametrosEntradaPr ||
      demoDifal?.parametrosAplicados ||
      resumoDifal?.parametrosAplicados ||
      null) as Record<string, any> | null;

    const itensDifalLista: Array<Record<string, any>> =
      Array.isArray(data.itensDifalAntecipacao) && data.itensDifalAntecipacao.length > 0
        ? data.itensDifalAntecipacao
        : Array.isArray(demoDifal?.itens) && demoDifal.itens.length > 0
        ? demoDifal.itens
        : (data.itens || [])
            .filter((it) => it.diagnosticoDifal)
            .map((it, idx) => {
              const d = it.diagnosticoDifal!;
              const ehDifalCons =
                d.modalidade === 'DIFAL_USO_CONSUMO' || d.modalidade === 'DIFAL_ATIVO_IMOBILIZADO';
              const ehAntec16 = d.modalidade === 'ANTECIPACAO_4_PCT_ART16';
              const ehStEntrada =
                d.modalidade === 'ICMS_ST_ENTRADA_ANEXO_IX' || d.modalidade === 'ICMS_ST_ENTRADA_ART11';
              const valDifalCons = ehDifalCons
                ? Number(d.valorDifalConsumoAtivo ?? d.valorDebitoDifal ?? 0)
                : 0;
              const valAntec = ehAntec16
                ? Number(d.valorAntecipacaoArt16 ?? d.valorDebitoDifal ?? 0)
                : 0;
              const valStEnt = ehStEntrada
                ? Number(d.valorIcmsStEntrada ?? d.valorDebitoDifal ?? 0)
                : 0;
              const valFec = Number(d.valorDebitoFecop ?? 0);
              return {
                nItem: (it as any).index ?? idx + 1,
                cProd: it.cProd || String(idx + 1),
                xProd: it.xProd || 'Item',
                NCM: it.ncm || '',
                CFOP: d.cfop || (it as any).cfopSaida || it.cfopEntrada || '',
                cfopEntrada: it.cfopEntrada || undefined,
                cstIcms: d.cstIcms || it.cstIcmsEntrada || '',
                csosn: d.csosn || '',
                destinacao: it.destinacao || 'comercializacao',
                modalidade: d.modalidade || 'N/A',
                statusRotulo:
                  d.statusRotulo ||
                  (d.exigeRecolhimento
                    ? ehStEntrada
                      ? 'ICMS-ST Entrada Art. 11'
                      : ehAntec16
                      ? 'Antecipação Art. 16'
                      : 'DIFAL Base Dupla'
                    : 'Dispensado'),
                vOperacao: d.baseCalculoOperacao ?? 0,
                baseDupla: d.baseCalculoDifal ?? 0,
                baseCalculoTributo: ehStEntrada
                  ? (d.baseCalculoSt ?? 0)
                  : ehDifalCons
                  ? (d.baseCalculoDifal ?? 0)
                  : (d.baseCalculoOperacao ?? 0),
                mvaOriginalPct: d.mvaOriginalPct,
                mvaAjustadaPct: d.mvaAjustadaPct,
                mvaAplicadaTipo: d.mvaAplicadaTipo,
                baseOperacaoSt: d.baseOperacaoSt ?? d.baseCalculoOperacao ?? 0,
                baseCalculoSt: d.baseCalculoSt ?? 0,
                cestAplicadoAnexoIX: d.cestAplicadoAnexoIX,
                regraMvaFundamento: d.regraMvaFundamento,
                aliqInter: d.aliquotaOrigem ?? 0,
                aliqIntraPR: d.aliquotaDestino ?? 0,
                aliqInternaEfetiva: d.aliquotaInternaEfetiva ?? d.aliquotaDestino ?? 0,
                diferimentoParcialAplicado: d.diferimentoParcialAplicado,
                parcelaIbsCbsBcIcms: d.parcelaIbsCbsBcIcms ?? 0,
                fecop: d.aliquotaFecop ?? 0,
                valorDifalPrincipal: valDifalCons,
                valorAntecipacaoArt16: valAntec,
                valorIcmsStEntrada: valStEnt,
                valorFecop: valFec,
                valorTotalEstadual:
                  d.valorTotalDebito ??
                  new DecimalHalfEven(valDifalCons)
                    .plus(valAntec)
                    .plus(valStEnt)
                    .plus(valFec)
                    .toDecimalPlaces(2)
                    .toNumber(),
                exigeRecolhimento: Boolean(d.exigeRecolhimento ?? d.sujeitoDifal),
                guiaRecolhimento: d.guiaRecolhimento || 'DISPENSADO',
                vencimento: d.vencimento || '',
                fundamento: d.fundamentacaoLegal || '',
                motivoDispensa: d.motivoDispensa || '',
                memoriaCalculo: Array.isArray(d.memoriaCalculo) ? d.memoriaCalculo : [],
              };
            });

    const totDifalConsAtivo = Number(
      demoDifal?.somatorio?.totalDifalPrincipal ?? resumoDifal?.totalDebitoDifal ?? 0
    );
    const totFecopPr = Number(
      demoDifal?.somatorio?.totalFecop ?? resumoDifal?.totalDebitoFecop ?? 0
    );
    const totAntec16Pr = Number(
      demoDifal?.somatorio?.totalAntecipacaoArt16 ?? resumoDifal?.totalAntecipacaoArt16 ?? 0
    );
    const totIcmsStEntradaPr = Number(
      demoDifal?.somatorio?.totalIcmsStEntrada ?? resumoDifal?.totalIcmsStEntrada ?? 0
    );
    const totBaseStEntradaPr = Number(
      demoDifal?.somatorio?.totalBaseStEntrada ?? resumoDifal?.totalBaseStEntrada ?? 0
    );
    const totGeralPr = Number(
      demoDifal?.somatorio?.totalDifalGeral ??
        resumoDifal?.totalGeralRecolher ??
        new DecimalHalfEven(totDifalConsAtivo)
          .plus(totFecopPr)
          .plus(totAntec16Pr)
          .plus(totIcmsStEntradaPr)
          .toDecimalPlaces(2)
          .toNumber()
    );
    const ehSimplesPrRel =
      paramsPr?.perfilContribuinte === 'simples_nacional' ||
      demoDifal?.perfilContribuinte === 'simples_nacional' ||
      String(paramsPr?.crtDestinatario ?? '') === '1' ||
      String(paramsPr?.crtDestinatario ?? '') === '4';
    const totBaseDifalPr = Number(
      demoDifal?.somatorio?.totalBaseCalculo ??
        demoDifal?.somatorio?.totalBaseDifal ??
        resumoDifal?.totalBaseCalculo ??
        resumoDifal?.totalBaseDifal ??
        0
    );
    const qtdTributadosPr = Number(
      demoDifal?.somatorio?.qtdItensTributados ?? resumoDifal?.qtdItensComDebito ?? 0
    );
    const qtdAnalisadosPr = Number(
      demoDifal?.somatorio?.qtdItensAnalisados ?? resumoDifal?.totalItensAnalisados ?? itensDifalLista.length
    );

    // Resolver destinatário real do XML (prioridade absoluta) vs. empresa ativa no seletor
    const empresaRaw = data.empresaAtiva || data.empresa;
    const nfeDest = data.nfe?.destinatario;
    const nfeEmit = data.nfe?.emitente;
    const dagDest = dag?.etapas?.extracao?.destinatario;
    const dagEmit = dag?.etapas?.extracao?.emitente;

    const destXmlNome = nfeDest?.xNome || dagDest?.razaoSocial || undefined;
    const destXmlCnpj = nfeDest?.CNPJ || nfeDest?.CPF || dagDest?.cnpj || undefined;
    const destXmlUf = nfeDest?.enderDest?.UF || dagDest?.uf || undefined;

    const empresaNome =
      destXmlNome ||
      empresaRaw?.razaoSocial ||
      empresaRaw?.nomeFantasia ||
      undefined;
    const empresaCnpj =
      destXmlCnpj ||
      empresaRaw?.cnpj ||
      undefined;
    const empresaUf =
      destXmlUf ||
      empresaRaw?.uf ||
      undefined;
    const empresaRegime =
      empresaRaw?.regime ||
      data.regime ||
      dag?.perfilUtilizado?.regime ||
      undefined;
    const emitenteNome = nfeEmit?.xNome || dagEmit?.razaoSocial || undefined;
    const emitenteCnpj = nfeEmit?.CNPJ || nfeEmit?.CPF || dagEmit?.cnpj || undefined;
    const emitenteUf = nfeEmit?.enderEmit?.UF || dagEmit?.uf || undefined;
    const finalidadeOp = data.finalidade || undefined;

    const soDigDoc = (v?: string | null) => String(v ?? '').replace(/\D/g, '');
    const cnpjAtivaDig = soDigDoc(empresaRaw?.cnpj);
    const cnpjDestXmlDig = soDigDoc(destXmlCnpj);
    const divergenciaCnpj = data.divergenciaCnpjDestinatario
      ? {
          cnpjDestinatarioXml: data.divergenciaCnpjDestinatario.cnpjDestinatarioXml,
          razaoSocialDestinatarioXml: data.divergenciaCnpjDestinatario.razaoSocialDestinatarioXml || undefined,
          cnpjEmpresaAtiva: data.divergenciaCnpjDestinatario.cnpjEmpresaAtiva,
          razaoSocialEmpresaAtiva: data.divergenciaCnpjDestinatario.razaoSocialEmpresaAtiva || undefined,
          regimeSimulado: data.divergenciaCnpjDestinatario.regimeSimulado || empresaRegime,
          mensagem: data.divergenciaCnpjDestinatario.mensagem,
        }
      : cnpjAtivaDig.length >= 11 && cnpjDestXmlDig.length >= 11 && cnpjAtivaDig !== cnpjDestXmlDig
        ? {
            cnpjDestinatarioXml: cnpjDestXmlDig,
            razaoSocialDestinatarioXml: destXmlNome,
            cnpjEmpresaAtiva: cnpjAtivaDig,
            razaoSocialEmpresaAtiva: empresaRaw?.razaoSocial || empresaRaw?.nomeFantasia || undefined,
            regimeSimulado: empresaRegime,
            mensagem:
              'O destinatário real do XML foi preservado no cabeçalho do documento. O regime tributário simulado provém da empresa ativa selecionada no topo.',
          }
        : undefined;

    const anoRefRel =
      data.anoCalendario ||
      Number(String(data.dataFatoGerador || demoDifal?.dataEmissao || '').slice(0, 4)) ||
      2026;
    const regimeNormRel = String(empresaRegime || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    const ehSnCrt1SemHibridoRel =
      !regimeNormRel.includes('hibrid') &&
      !regimeNormRel.includes('sublimite') &&
      (ehSimplesNacionalRegime(empresaRegime || '') || ehSimplesPrRel);
    const ehSn2026Rel = ehSnCrt1SemHibridoRel && anoRefRel === 2026;

    // Alertas operacionais (<infCpl>) e judiciais (<infAdFisco>)
    const alertasOperacionaisRel = (() => {
      const mapa = new Map<string, { codigo: string; origem: string; titulo: string; detalhe: string }>();
      for (const a of detectarAlertasOperacionaisInfCpl(data.infCpl, data.infAdFisco, {
        ufEmitente: emitenteUf,
        ufDestino: empresaUf,
        temStEntradaPr: totIcmsStEntradaPr > 0,
      })) {
        mapa.set(a.codigo, a);
      }
      for (const a of data.alertasOperacionaisXml || []) {
        const cod = String(a?.codigo || a?.titulo || 'ALERTA_XML');
        if (!mapa.has(cod)) {
          mapa.set(cod, {
            codigo: cod,
            origem: String(a?.origem || 'infCpl'),
            titulo: String(a?.titulo || 'Alerta operacional XML'),
            detalhe: String(a?.detalhe || ''),
          });
        }
      }
      return Array.from(mapa.values());
    })();

    // Resumo consolidado dos diagnósticos Etapa 1 (protocoloRevogado, statusPrazo, PENDENTE_CONFERENCIA_ANEXO_IX, stRetidaIndevidamente)
    const protocolosRevogadosRel = Array.from(
      new Set(
        [
          ...itensDifalLista.map((it: any) => it?.protocoloRevogado),
          ...(data.itens || []).map((it: any) => it?.protocoloRevogado || it?.diagnosticoDifal?.protocoloRevogado),
        ]
          .filter(Boolean)
          .map(String)
      )
    );
    const statusPrazoRel =
      (demoDifal?.prazoRecolhimento as any)?.statusPrazo ||
      itensDifalLista.find((it: any) => it?.statusPrazo)?.statusPrazo ||
      (data.itens || []).find((it: any) => it?.statusPrazo)?.statusPrazo ||
      undefined;
    const itensPendentesAnexoIXRel = itensDifalLista.filter(
      (it: any) => it?.statusSt === 'PENDENTE_CONFERENCIA_ANEXO_IX'
    );
    const valorRiscoStTotalRel = itensPendentesAnexoIXRel
      .reduce((acc, it: any) => acc.plus(Number(it?.valorRiscoStEstimado || 0)), new DecimalHalfEven(0))
      .toDecimalPlaces(2)
      .toNumber();
    const segmentosConflitantesRel = Array.from(
      new Set(
        itensPendentesAnexoIXRel.flatMap((it: any) =>
          Array.isArray(it?.segmentosConflitantes) ? it.segmentosConflitantes.map(String) : []
        )
      )
    );
    const qtdStIndevidaRel = itensDifalLista.filter((it: any) => Boolean(it?.stRetidaIndevidamente)).length;
    const cBenefsRel = Array.from(
      new Set(
        [
          ...(data.itens || []).map((it: any) => it?.cBenef),
          ...(Array.isArray(data.itensAuditados)
            ? (data.itensAuditados as any[]).map((a) => a?.cBenef || a?.rawItem?.cBenef)
            : []),
        ]
          .map((v) => String(v ?? '').trim())
          .filter(Boolean)
      )
    );

    // ------------------------------------------------------------------------
    // GERAÇÃO DE RELATÓRIO DE-PARA UNIFICADO (HTML / TXT / CSV / CARGA ERP)
    // ------------------------------------------------------------------------
    if (DE_PARA_FORMATS.has(format)) {
      let relatorioDePara: RelatorioDeParaConsolidado;
      if (
        data.relatorioDePara &&
        Array.isArray(data.relatorioDePara.itens) &&
        data.relatorioDePara.itens.length > 0
      ) {
        relatorioDePara = {
          ...(data.relatorioDePara as RelatorioDeParaConsolidado),
          operacao: {
            ...(data.relatorioDePara as RelatorioDeParaConsolidado).operacao,
            ...(contextoTemporal.empresaId ? { empresaId: contextoTemporal.empresaId } : {}),
            ...(empresaNome ? { empresaRazaoSocial: empresaNome } : {}),
            ...(empresaCnpj ? { empresaCnpj } : {}),
            regApIBSCBSSN: contextoTemporal.regApIBSCBSSN,
            vigencia: contextoTemporal.vigencia,
            ...(divergenciaCnpj ? { divergenciaCnpjDestinatario: divergenciaCnpj } : {}),
          },
          contextoTemporal,
          rastreabilidadeSnapshot: {
            ...rastreabilidadeSaneamento,
            rtcMode: rtcStatus.mode,
          },
        };
      } else if (Array.isArray(data.itensAuditados) && data.itensAuditados.length > 0) {
        relatorioDePara = fromAuditoriaEntrada(data.itensAuditados as any[], {
          empresaId: contextoTemporal.empresaId || undefined,
          empresaRazaoSocial: empresaNome,
          empresaCnpj,
          regimeTributario: contextoTemporal.regimeTributario || empresaRegime || undefined,
          regApIBSCBSSN: contextoTemporal.regApIBSCBSSN,
          vigencia: contextoTemporal.vigencia,
          ufOrigem: data.ufOrigem || emitenteUf || 'PR',
          ufDestino: data.ufDestino || empresaUf || 'PR',
          anoCalendario: data.anoCalendario || undefined,
          dataFatoGerador: contextoTemporal.dataFatoGerador,
          chaveNfe: data.chaveNfe || dag?.chaveAcesso || undefined,
          ...(typeof paramsPr?.incluirIbsCbsBcIcms === 'boolean'
            ? { consultaSefaPr48_2026Override: paramsPr.incluirIbsCbsBcIcms }
            : {}),
          ...(divergenciaCnpj ? { divergenciaCnpjDestinatario: divergenciaCnpj } : {}),
          rastreabilidadeSnapshot: {
            ...rastreabilidadeSaneamento,
            rtcMode: rtcStatus.mode,
          },
        });
      } else {
        const extraidos = (data.itens || []).map((it, idx) => ({
          index: idx,
          cProd: String(it.cProd || `ITEM-${idx + 1}`),
          xProd: String(it.xProd || 'Mercadoria NF-e'),
          ncm: String(it.ncm || ''),
          ncmOriginal: String(it.ncm || ''),
          ncmValidoSiscomex: /^\d{8}$/.test(String(it.ncm || '').replace(/\D/g, '')),
          cest: it.cest || undefined,
          cfop: String(it.cfopEntrada || ''),
          uCom: 'UN',
          qCom: 1,
          vUnCom: 0,
          vProd: 0,
          sensivelParaAuditoria: false,
          tributos: {
            cstIcms: it.cstIcmsEntrada || undefined,
            pICMS: it.aliqIcms ? parseFloat(String(it.aliqIcms).replace(',', '.')) || undefined : undefined,
            cClassTrib: it.cClassTrib || undefined,
          },
        }));
        relatorioDePara = fromAuditoriaEntrada(
          { itensExtraidos: extraidos },
          {
            empresaId: contextoTemporal.empresaId || undefined,
            empresaRazaoSocial: empresaNome,
            empresaCnpj,
            regimeTributario: contextoTemporal.regimeTributario || empresaRegime || 'real',
            regApIBSCBSSN: contextoTemporal.regApIBSCBSSN,
            vigencia: contextoTemporal.vigencia,
            ufOrigem: data.ufOrigem || emitenteUf || 'PR',
            ufDestino: data.ufDestino || empresaUf || 'PR',
            anoCalendario: data.anoCalendario || undefined,
            dataFatoGerador: contextoTemporal.dataFatoGerador,
            chaveNfe: data.chaveNfe || dag?.chaveAcesso || undefined,
            ...(typeof paramsPr?.incluirIbsCbsBcIcms === 'boolean'
              ? { consultaSefaPr48_2026Override: paramsPr.incluirIbsCbsBcIcms }
              : {}),
            ...(divergenciaCnpj ? { divergenciaCnpjDestinatario: divergenciaCnpj } : {}),
            rastreabilidadeSnapshot: {
              ...rastreabilidadeSaneamento,
              rtcMode: rtcStatus.mode,
            },
          }
        );
      }

      const coerenciaRelatorio = avaliarGuardasCoerenciaRelatorio(relatorioDePara, {
        totaisCpc16Informados: (data.totaisCpc16 as any) || null,
      });
      const deveBloquear422 =
        !data.permitirExportacaoComBloqueio &&
        coerenciaRelatorio.bloqueiaExportacao &&
        (data.bloquearIncoerencia ||
          coerenciaRelatorio.violacoes.some(
            (v) =>
              v.codigo === 'DIVERGENCIA_TOTAIS_CPC16' ||
              v.codigo === 'MARCACAO_CONFORME_INVALIDA'
          ));
      if (deveBloquear422) {
        return NextResponse.json(
          {
            error: 'Exportação bloqueada por violação de coerência fiscal.',
            codigo: 'BLOQUEIO_COERENCIA_FISCAL',
            coerencia: coerenciaRelatorio,
            contextoTemporal,
          },
          {
            status: 422,
            headers: {
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store',
              'X-Coerencia-Status': 'BLOQUEADO_COERENCIA',
              ...fiscalHeaders,
            },
          }
        );
      }

      const opcoesRender = {
        rascunhoHardcoded: isRascunhoHardcoded,
        titulo: data.tituloDocumento || undefined,
        empresaNome,
        empresaCnpj,
        demonstrativoIncidencias: (data.demonstrativoIncidencias ?? null) as DemonstrativoIncidenciasNfe | null,
      };
      const dateStr = new Date().toISOString().slice(0, 10);
      let content = '';
      let contentType = 'text/plain; charset=utf-8';
      let filename = `relatorio_de_para_entrada_${dateStr}.txt`;
      const headers: Record<string, string> = {
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Coerencia-Status': coerenciaRelatorio.coerente ? 'COERENTE' : 'BLOQUEADO_COERENCIA',
        ...fiscalHeaders,
      };

      if (format === 'json' || format === 'de-para-json') {
        const payloadJson = gerarJsonRelatorioDePara({
          ...relatorioDePara,
          contextoTemporal,
          coerencia: coerenciaRelatorio,
          espelhoRelatorio: projetarEspelhoRelatorioConsolidado(relatorioDePara),
        });
        return NextResponse.json(
          {
            ...payloadJson,
            ...(data.totaisCpc16 ? { totaisCpc16: data.totaisCpc16 } : {}),
          },
          { status: 200, headers }
        );
      } else if (format === 'de-para-html') {
        content = gerarHtmlRelatorioDePara(relatorioDePara, opcoesRender);
        contentType = 'text/html; charset=utf-8';
        filename = `relatorio_de_para_entrada_${dateStr}.html`;
        headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
      } else if (format === 'de-para-txt') {
        content = gerarTxtRelatorioDePara(relatorioDePara, opcoesRender);
        contentType = 'text/plain; charset=utf-8';
        filename = `relatorio_de_para_entrada_${dateStr}.txt`;
      } else if (format === 'de-para-csv') {
        content = gerarCsvDeParaAuditoria(relatorioDePara);
        contentType = 'text/csv; charset=utf-8';
        filename = `relatorio_de_para_entrada_${dateStr}.csv`;
      } else {
        content = gerarCsvCargaErpDePara(relatorioDePara);
        contentType = 'text/csv; charset=utf-8';
        filename = `carga_erp_de_para_entrada_${dateStr}.csv`;
      }

      headers['Content-Type'] = contentType;
      if (data.asAttachment !== false) {
        headers['Content-Disposition'] = `attachment; filename="${filename}"`;
      }
      return new NextResponse(content, { status: 200, headers });
    }

    // ------------------------------------------------------------------------
    // GERAÇÃO DE MEMÓRIA CSV (45 COLUNAS COM DEMONSTRATIVO OU 25 LEGADO)
    // ------------------------------------------------------------------------
    if (format === 'csv') {
      const demoIncCsv = (data.demonstrativoIncidencias ?? null) as DemonstrativoIncidenciasNfe | null;
      if (demoIncCsv && Array.isArray(demoIncCsv.itens) && demoIncCsv.itens.length > 0) {
        const cols45 = [
          'nItem', 'cProd', 'cEAN', 'xProd', 'NCM_Entrada_XML', 'CEST_XML', 'CFOP_Entrada_PR',
          'Impostos_XML_Total', 'ICMS_ST_Retido_XML', 'Status_Retencao_Origem',
          'ICMS_ST_Entrada_Devido', 'Complemento_ST_Devido', 'Antecipacao_Art16_Devida',
          'DIFAL_Devido', 'FECOP_Devido', 'Total_A_Recolher_Entrada', 'Valor_Risco_Pendente',
          'Creditos_Recuperaveis', 'Custo_Real_Total_CPC16', 'Custo_Real_Unitario_CPC16',
          'Forma_Recolhimento_Guia', 'Codigo_Receita_Status', 'Declaracao_Acessoria',
          'Competencia_Apuracao', 'Vencimento_Guia', 'Vencimento_DeSTDA', 'Origem_Data_Prazo',
          'NCM_Saida_ERP', 'CEST_Saida_ERP', 'CFOP_Saida_Interna_PR', 'CFOP_Saida_Inter_B2B',
          'CFOP_Saida_Inter_B2C', 'CST_CSOSN_Saida_B2C', 'CST_CSOSN_Saida_B2B',
          'Aliq_ICMS_Saida_PR', 'FECOP_Saida_PR', 'cBenef_Saida_PR', 'CST_PIS_COFINS_Saida',
          'CST_IPI_Saida', 'CST_IBS_CBS_Saida', 'cClassTrib_Saida', 'Aliq_IBS_Saida',
          'Aliq_CBS_Saida', 'Segregacao_PGDAS_D', 'Alerta_ADRC_ST_Interestadual',
        ];
        const fmtDec = (v: unknown) => Number(v ?? 0).toFixed(2).replace('.', ',');
        const rows45: string[] = [cols45.map((h) => sanitizarCelulaCsv(h)).join(';')];
        for (const it of demoIncCsv.itens) {
          const xml = it.impostosXml || ({} as any);
          const deb = it.debitosEntrada || ({} as any);
          const cpc = it.destinoContabilCpc16 || ({} as any);
          const erp = it.parametrizacaoSaidaErp || ({} as any);
          const ref = erp.reformaSaida || ({} as any);
          const forma = deb.formaRecolhimento || null;
          rows45.push([
            sanitizarCelulaCsv(it.nItem, true),
            sanitizarCelulaCsv(it.cProd),
            sanitizarCelulaCsv(it.cEAN || ''),
            sanitizarCelulaCsv(it.xProd),
            sanitizarCelulaCsv(it.ncmEntradaXml),
            sanitizarCelulaCsv(it.cestXml || ''),
            sanitizarCelulaCsv(it.cfopEntradaSugerido || it.cfopXml || ''),
            sanitizarCelulaCsv(fmtDec(xml.totalDestacadoXml), true),
            sanitizarCelulaCsv(fmtDec(xml.vIcmsStRetido), true),
            sanitizarCelulaCsv(xml.statusRetencaoOrigem || ''),
            sanitizarCelulaCsv(fmtDec(deb.valorIcmsStEntrada), true),
            sanitizarCelulaCsv(fmtDec(deb.valorComplementoStEntrada), true),
            sanitizarCelulaCsv(fmtDec(deb.valorAntecipacaoArt16), true),
            sanitizarCelulaCsv(fmtDec(deb.valorDifalBaseDupla), true),
            sanitizarCelulaCsv(fmtDec(deb.valorFecopEntrada), true),
            sanitizarCelulaCsv(fmtDec(deb.totalDevidoEntradaItem), true),
            sanitizarCelulaCsv(fmtDec(deb.valorRiscoPendenteItem), true),
            sanitizarCelulaCsv(fmtDec(cpc.totalRecuperavel), true),
            sanitizarCelulaCsv(fmtDec(cpc.cmvTotal), true),
            sanitizarCelulaCsv(fmtDec(cpc.cmvUnitario), true),
            sanitizarCelulaCsv(forma?.guia || (deb.totalDevidoEntradaItem > 0 ? 'GR-PR' : 'DISPENSADO')),
            sanitizarCelulaCsv(forma?.statusCodigoReceita || (deb.totalDevidoEntradaItem > 0 ? 'CONFERIR_PORTAL_SEFA_PR' : '')),
            sanitizarCelulaCsv(forma?.declaracao || ''),
            sanitizarCelulaCsv(deb.competenciaApuracao || demoIncCsv.competenciaApuracao || ''),
            sanitizarCelulaCsv(deb.vencimentoGuia || ''),
            sanitizarCelulaCsv(deb.vencimentoDestda || ''),
            sanitizarCelulaCsv(deb.origemDataPrazo || demoIncCsv.origemDataPrazo || ''),
            sanitizarCelulaCsv(erp.ncmSaida || ''),
            sanitizarCelulaCsv(erp.cestSaida || ''),
            sanitizarCelulaCsv(erp.cfopSaidaInternaPr || ''),
            sanitizarCelulaCsv(erp.cfopSaidaInterestadualB2B || ''),
            sanitizarCelulaCsv(erp.cfopSaidaInterestadualB2C || ''),
            sanitizarCelulaCsv(erp.cstCsosnSaidaInternaB2C || ''),
            sanitizarCelulaCsv(erp.cstCsosnSaidaInternaB2B || ''),
            sanitizarCelulaCsv(fmtDec(erp.aliquotaIcmsSaidaPrPct), true),
            sanitizarCelulaCsv(fmtDec(erp.fecopSaidaPct), true),
            sanitizarCelulaCsv(erp.cBenefSaidaPr || ''),
            sanitizarCelulaCsv(erp.cstPisCofinsSaida || ''),
            sanitizarCelulaCsv(erp.cstIpiSaida || ''),
            sanitizarCelulaCsv(ref.cstIbsCbsSaida || ''),
            sanitizarCelulaCsv(ref.cClassTribSaida || ''),
            sanitizarCelulaCsv(fmtDec(ref.aliqIbsSaidaPct), true),
            sanitizarCelulaCsv(fmtDec(ref.aliqCbsSaidaPct), true),
            sanitizarCelulaCsv(erp.segregacaoPgdasD || ''),
            sanitizarCelulaCsv(erp.alertaAdrcStInterestadual || ''),
          ].join(';'));
        }
        const rf = demoIncCsv.resumoFinanceiro || ({} as any);
        rows45.push([
          sanitizarCelulaCsv('TOTAL'), sanitizarCelulaCsv(''), sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(`CONSOLIDADO (${demoIncCsv.itens.length} itens)`),
          sanitizarCelulaCsv(''), sanitizarCelulaCsv(''), sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(fmtDec(rf.totalDestacadoXml), true),
          sanitizarCelulaCsv(fmtDec(rf.totalStRetidoXml), true),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(fmtDec(demoIncCsv.itens.reduce((acc, x) => new DecimalHalfEven(acc).plus(x.debitosEntrada?.valorIcmsStEntrada || 0).toNumber(), 0)), true),
          sanitizarCelulaCsv(fmtDec(demoIncCsv.itens.reduce((acc, x) => new DecimalHalfEven(acc).plus(x.debitosEntrada?.valorComplementoStEntrada || 0).toNumber(), 0)), true),
          sanitizarCelulaCsv(fmtDec(demoIncCsv.itens.reduce((acc, x) => new DecimalHalfEven(acc).plus(x.debitosEntrada?.valorAntecipacaoArt16 || 0).toNumber(), 0)), true),
          sanitizarCelulaCsv(fmtDec(demoIncCsv.itens.reduce((acc, x) => new DecimalHalfEven(acc).plus(x.debitosEntrada?.valorDifalBaseDupla || 0).toNumber(), 0)), true),
          sanitizarCelulaCsv(fmtDec(demoIncCsv.itens.reduce((acc, x) => new DecimalHalfEven(acc).plus(x.debitosEntrada?.valorFecopEntrada || 0).toNumber(), 0)), true),
          sanitizarCelulaCsv(fmtDec(rf.totalDevidoEntradaDefinitivo), true),
          sanitizarCelulaCsv(fmtDec(rf.totalRiscoPendente), true),
          sanitizarCelulaCsv(fmtDec(rf.totalRecuperavelCpc16), true),
          sanitizarCelulaCsv(fmtDec(rf.cmvConsolidadoCpc16), true),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(''), sanitizarCelulaCsv(''), sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(demoIncCsv.competenciaApuracao || ''),
          sanitizarCelulaCsv(''), sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(demoIncCsv.origemDataPrazo || ''),
          ...Array(18).fill(sanitizarCelulaCsv('')),
        ].join(';'));
        const csv45 = `\uFEFF${rows45.join('\r\n')}\r\n`;
        return new NextResponse(csv45, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store',
            'Content-Disposition': 'attachment; filename="carga_erp_demonstrativo_incidencias.csv"',
            ...fiscalHeaders,
          },
        });
      }

      const headerCols = [
        'Item',
        'Código Produto',
        'Descrição Produto',
        'NCM',
        'CFOP',
        'CST/CSOSN',
        'Destinação',
        'Status',
        'Modalidade',
        'Base Cálculo (R$)',
        'Alíq. Inter (%)',
        'Alíq. Interna Efet. (%)',
        'FECOP (%)',
        'DIFAL Consumo/Ativo (R$)',
        'Antecipação Art. 16 (R$)',
        'MVA (%)',
        'Tipo MVA',
        'BC-ST (R$)',
        'ICMS-ST Entrada (R$)',
        'FECOP (R$)',
        'Total Estadual (R$)',
        'Guia',
        'Prazo Legal',
        'Fundamentação / Motivo Dispensa',
        'Memória de Cálculo Passo a Passo',
      ];
      const linhasCsv: string[] = [headerCols.map((h) => sanitizarCelulaCsv(h)).join(';')];
      for (let i = 0; i < itensDifalLista.length; i++) {
        const it = itensDifalLista[i];
        const baseCsv = it.exigeRecolhimento
          ? Number(it.baseCalculoTributo ?? (it.baseDupla > 0 ? it.baseDupla : it.vOperacao) ?? 0)
          : Number(it.vOperacao ?? 0);
        const cstStr = it.cstIcms || it.csosn || '—';
        const aliqEfetCsv = Number(it.aliqInternaEfetiva ?? it.aliqIntraPR ?? 0);
        const difalCsv = Number(it.valorDifalPrincipal ?? 0);
        const antecCsv = Number(it.valorAntecipacaoArt16 ?? 0);
        const mvaTipoCsv = String(it.mvaAplicadaTipo || '');
        const mvaValorCsv =
          mvaTipoCsv === 'ORIGINAL'
            ? Number(it.mvaOriginalPct ?? 0)
            : Number(it.mvaAjustadaPct ?? it.mvaOriginalPct ?? 0);
        const bcStCsv = Number(it.baseCalculoSt ?? 0);
        const stEntCsv = Number(it.valorIcmsStEntrada ?? 0);
        const fecopCsv = Number(it.valorFecop ?? 0);
        const totEstCsv = Number(it.valorTotalEstadual ?? it.valorDifalTotal ?? 0);
        const memStr = Array.isArray(it.memoriaCalculo) ? it.memoriaCalculo.join(' | ') : '';
        const fundOuDisp = it.exigeRecolhimento
          ? String(it.fundamento || '')
          : String(it.motivoDispensa || it.fundamento || '');

        const nItemNum = Number(it.nItem);
        const nItemVal = Number.isFinite(nItemNum) ? nItemNum : i + 1;
        linhasCsv.push(
          [
            sanitizarCelulaCsv(nItemVal, true),
            sanitizarCelulaCsv(it.cProd || ''),
            sanitizarCelulaCsv(it.xProd || ''),
            sanitizarCelulaCsv(it.NCM || it.ncm || ''),
            sanitizarCelulaCsv(it.CFOP || ''),
            sanitizarCelulaCsv(cstStr),
            sanitizarCelulaCsv(it.destinacao || ''),
            sanitizarCelulaCsv(it.statusRotulo || (it.exigeRecolhimento ? 'Tributado' : 'Dispensado')),
            sanitizarCelulaCsv(it.modalidade || ''),
            sanitizarCelulaCsv(baseCsv.toFixed(2).replace('.', ','), true),
            sanitizarCelulaCsv(Number(it.aliqInter ?? 0).toFixed(2).replace('.', ','), true),
            sanitizarCelulaCsv(aliqEfetCsv.toFixed(2).replace('.', ','), true),
            sanitizarCelulaCsv(Number(it.fecop ?? 0).toFixed(2).replace('.', ','), true),
            sanitizarCelulaCsv(difalCsv.toFixed(2).replace('.', ','), true),
            sanitizarCelulaCsv(antecCsv.toFixed(2).replace('.', ','), true),
            sanitizarCelulaCsv(mvaValorCsv > 0 ? mvaValorCsv.toFixed(2).replace('.', ',') : '', mvaValorCsv > 0),
            sanitizarCelulaCsv(mvaTipoCsv || '—'),
            sanitizarCelulaCsv(bcStCsv.toFixed(2).replace('.', ','), true),
            sanitizarCelulaCsv(stEntCsv.toFixed(2).replace('.', ','), true),
            sanitizarCelulaCsv(fecopCsv.toFixed(2).replace('.', ','), true),
            sanitizarCelulaCsv(totEstCsv.toFixed(2).replace('.', ','), true),
            sanitizarCelulaCsv(it.guiaRecolhimento || demoDifal?.prazoRecolhimento?.guia || 'DISPENSADO'),
            sanitizarCelulaCsv(it.vencimento || demoDifal?.prazoRecolhimento?.dataVencimentoFormatada || ''),
            sanitizarCelulaCsv(fundOuDisp),
            sanitizarCelulaCsv(memStr),
          ].join(';')
        );
      }
      linhasCsv.push(
        [
          sanitizarCelulaCsv('TOTAL'),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(`CONSOLIDADO (${qtdTributadosPr} de ${qtdAnalisadosPr} itens tributados)`),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(totBaseDifalPr.toFixed(2).replace('.', ','), true),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(totDifalConsAtivo.toFixed(2).replace('.', ','), true),
          sanitizarCelulaCsv(totAntec16Pr.toFixed(2).replace('.', ','), true),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(''),
          sanitizarCelulaCsv(totBaseStEntradaPr.toFixed(2).replace('.', ','), true),
          sanitizarCelulaCsv(totIcmsStEntradaPr.toFixed(2).replace('.', ','), true),
          sanitizarCelulaCsv(totFecopPr.toFixed(2).replace('.', ','), true),
          sanitizarCelulaCsv(totGeralPr.toFixed(2).replace('.', ','), true),
          sanitizarCelulaCsv(demoDifal?.prazoRecolhimento?.guia || resumoDifal?.guiasNecessarias?.join(', ') || ''),
          sanitizarCelulaCsv(demoDifal?.prazoRecolhimento?.dataVencimentoFormatada || resumoDifal?.prazoPrincipal || ''),
          sanitizarCelulaCsv(`Consulta 48/2026=${paramsPr?.incluirIbsCbsBcIcms ? 'ATIVA' : 'INATIVA'}${divergenciaCnpj ? ` | DIVERGENCIA_CNPJ: XML=${divergenciaCnpj.cnpjDestinatarioXml} != ATIVA=${divergenciaCnpj.cnpjEmpresaAtiva}` : ''}${protocolosRevogadosRel.length > 0 ? ` | PROTOCOLOS=${protocolosRevogadosRel.join(',')}` : ''}${statusPrazoRel ? ` | PRAZO=${statusPrazoRel}` : ''}${itensPendentesAnexoIXRel.length > 0 ? ` | PENDENTE_ANEXO_IX=${itensPendentesAnexoIXRel.length} (R$ ${valorRiscoStTotalRel.toFixed(2)})` : ''}${cBenefsRel.length > 0 ? ` | CBENEF=${cBenefsRel.join(',')}` : ''}`),
          sanitizarCelulaCsv(''),
        ].join(';')
      );
      const csvBom = `\uFEFF${linhasCsv.join('\r\n')}\r\n`;
      return new NextResponse(csvBom, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'Content-Disposition': 'attachment; filename="memoria_difal_antecipacao_pr.csv"',
          ...fiscalHeaders,
        },
      });
    }

    // ------------------------------------------------------------------------
    // GERAÇÃO DO LAUDO EM FORMATO HTML
    // ------------------------------------------------------------------------
    if (format === 'html') {
      const tituloHeader = data.tituloDocumento || (
        nfse
          ? 'Laudo Técnico Pericial de NFS-e / DPS Nacional'
          : dag
          ? 'Laudo Pericial Unificado — Orquestrador Fiscal DAG & RTC'
          : 'Laudo Técnico de Auditoria Fiscal e Tributária'
      );

      const subtituloBase = nfse
        ? 'Auditoria de Tomador de Serviços — Reforma Tributária (LC 214/2025) e Retenções Federais'
        : dag
        ? 'Auditoria Canônica em 6 Etapas: RFB RTC, ICMS/PR, Créditos 3 Camadas e 4 Regimes'
        : 'Auditoria de Entrada de Documento Fiscal Eletrônico (DF-e)';
      const subtituloHeader = isRascunhoHardcoded
        ? `RASCUNHO NÃO OFICIAL (MODO HARDCODED) — ${subtituloBase}`
        : subtituloBase;

      const docRefHeader = nfse
        ? `NFS-e / DPS: ${nfse.extracao?.identificacao?.nNFSe || nfse.extracao?.identificacao?.nDPS || 'Sem número'}`
        : dag
        ? `NF-e Chave: ${(dag.chaveAcesso || '').substring(0, 22)}... (${dag.etapas?.extracao?.totalItens ?? 0} itens)`
        : data.itens && data.itens.length
        ? `${data.itens.length} itens auditados`
        : undefined;

      const headerPortelaHtml = renderHeaderPortela({
        titulo: tituloHeader,
        subtitulo: subtituloHeader,
        dataHora: dataHoraFormatada,
        documentoRef: docRefHeader,
        empresaNome,
        empresaCnpj,
        empresaRegime,
        contextoTemporal,
      });

      let empresaSectionHtml = '';
      if (!nfse && (empresaNome || empresaCnpj || emitenteNome || emitenteCnpj || empresaRegime || finalidadeOp)) {
        const divCnpjBannerHtml = divergenciaCnpj
          ? `<div class="alerta-box-difal" role="alert" style="margin-bottom:12px; background:#fef2f2; border:1px solid #dc2626; color:#7f1d1d;">
              <strong>⚠️ DIVERGÊNCIA DE CNPJ DETECTADA:</strong> Destinatário real do XML <span class="monospace-sm">${esc(divergenciaCnpj.cnpjDestinatarioXml)}</span>${divergenciaCnpj.razaoSocialDestinatarioXml ? ` (${esc(divergenciaCnpj.razaoSocialDestinatarioXml)})` : ''} ≠ Empresa Ativa no Seletor <span class="monospace-sm">${esc(divergenciaCnpj.cnpjEmpresaAtiva)}</span>${divergenciaCnpj.razaoSocialEmpresaAtiva ? ` (${esc(divergenciaCnpj.razaoSocialEmpresaAtiva)})` : ''}. ${esc(divergenciaCnpj.mensagem)}
            </div>`
          : '';
        const metaXmlHtml =
          data.retirada?.divergenteEmitenteUf ||
          alertasOperacionaisRel.length > 0 ||
          protocolosRevogadosRel.length > 0 ||
          itensPendentesAnexoIXRel.length > 0 ||
          qtdStIndevidaRel > 0 ||
          cBenefsRel.length > 0
            ? `<div class="alerta-box-difal" style="margin-top:12px;">
                <strong>Metadados XML &amp; Diagnósticos de Conformidade:</strong>
                <ul>
                  ${data.retirada?.divergenteEmitenteUf ? `<li><b>Local de Retirada Divergente:</b> ${esc(String(data.retirada.alertaUfDivergente || `UF retirada ${data.retirada.uf} ≠ UF emitente ${emitenteUf}`))}</li>` : ''}
                  ${alertasOperacionaisRel.map((al) => `<li><b>[${esc(al.origem)}] ${esc(al.titulo)}:</b> ${esc(al.detalhe)}</li>`).join('')}
                  ${protocolosRevogadosRel.length > 0 ? `<li><b>Protocolos Revogados:</b> ${esc(protocolosRevogadosRel.join(' · '))}${statusPrazoRel ? ` · <b>Status do Prazo:</b> ${esc(String(statusPrazoRel))}` : ''}</li>` : ''}
                  ${itensPendentesAnexoIXRel.length > 0 ? `<li><b>PENDENTE_CONFERENCIA_ANEXO_IX:</b> ${itensPendentesAnexoIXRel.length} item(ns) · Risco ST estimado: ${fmtMoeda(valorRiscoStTotalRel)}${segmentosConflitantesRel.length > 0 ? ` · Segmentos: ${esc(segmentosConflitantesRel.join(', '))}` : ''}</li>` : ''}
                  ${qtdStIndevidaRel > 0 ? `<li><b>ST Retida Indevidamente:</b> ${qtdStIndevidaRel} item(ns) com risco de bitributação em NCM excluído no PR.</li>` : ''}
                  ${cBenefsRel.length > 0 ? `<li><b>cBenef Declarado no XML:</b> <span class="monospace-sm">${esc(cBenefsRel.join(', '))}</span></li>` : ''}
                </ul>
              </div>`
            : '';
        empresaSectionHtml = `
    <div class="section empresa-section">
      <h2>Identificação da Empresa Ativa e Operação</h2>
      ${divCnpjBannerHtml}
      <div class="grid-container">
        ${(empresaNome || empresaCnpj || empresaUf || empresaRegime) ? `
        <div class="tax-block">
          <div class="tax-title">Destinatário do Documento (XML)</div>
          ${empresaNome ? `<div class="tax-row"><span class="tax-label">Razão Social:</span> <span class="tax-value">${esc(empresaNome)}</span></div>` : ''}
          ${empresaCnpj ? `<div class="tax-row"><span class="tax-label">CNPJ/CPF:</span> <span class="tax-value">${esc(empresaCnpj)}</span></div>` : ''}
          ${empresaUf ? `<div class="tax-row"><span class="tax-label">UF:</span> <span class="tax-value">${esc(empresaUf)}</span></div>` : ''}
          ${empresaRegime ? `<div class="tax-row"><span class="tax-label">Regime Simulado (Empresa Ativa):</span> <span class="tax-value">${esc(empresaRegime)}</span></div>` : ''}
        </div>` : ''}
        ${(emitenteNome || emitenteCnpj || emitenteUf || finalidadeOp) ? `
        <div class="tax-block">
          <div class="tax-title">Fornecedor / Contexto da Operação</div>
          ${emitenteNome ? `<div class="tax-row"><span class="tax-label">Emitente:</span> <span class="tax-value">${esc(emitenteNome)}</span></div>` : ''}
          ${emitenteCnpj ? `<div class="tax-row"><span class="tax-label">CNPJ/CPF Emitente:</span> <span class="tax-value">${esc(emitenteCnpj)}</span></div>` : ''}
          ${emitenteUf ? `<div class="tax-row"><span class="tax-label">UF Origem:</span> <span class="tax-value">${esc(emitenteUf)}</span></div>` : ''}
          ${data.retirada?.uf ? `<div class="tax-row"><span class="tax-label">UF Retirada:</span> <span class="tax-value">${esc(data.retirada.uf)}${data.retirada.divergenteEmitenteUf ? ' (DIVERGENTE)' : ' (Igual ao emitente)'}</span></div>` : ''}
          ${finalidadeOp ? `<div class="tax-row"><span class="tax-label">Finalidade:</span> <span class="tax-value">${esc(finalidadeOp)}</span></div>` : ''}
        </div>` : ''}
      </div>
      ${metaXmlHtml}
    </div>`;
      }

      // 1. Bloco de Parecer Técnico e Parecer de Conformidade
      let pareceresHtml = '';
      if (data.parecerTecnicoXml) {
        pareceresHtml += `
    <div class="section parecer-tecnico">
      <h2>Parecer Técnico do Documento</h2>
      <p>${esc(data.parecerTecnicoXml)}</p>
    </div>`;
      }
      if (data.parecerConformidade) {
        pareceresHtml += `
    <div class="section parecer-conformidade">
      <h2>Parecer Breve de Conformidade e Créditos</h2>
      <p>${esc(data.parecerConformidade)}</p>
    </div>`;
      }

      // 2. Bloco da Auditoria NFS-e / DPS Nacional (se presente)
      let nfseHtml = '';
      if (nfse && nfse.extracao) {
        const ext = nfse.extracao;
        const ident = ext.identificacao || {};
        const prest = ext.prestador || {};
        const tom = ext.tomador || {};
        const serv = ext.servico || {};
        const val = ext.valores || {};
        const ref = ext.reformaTributaria;
        const cred = nfse.creditosTomador;
        const conc = nfse.conciliacaoRtc;

        const alertasRows = (nfse.alertas || []).map((a: any) => {
          const badgeClass = a.severidade === 'CRITICO' ? 'badge-critico' : a.severidade === 'ATENCAO' ? 'badge-atencao' : 'badge-info';
          return `
          <div class="alerta-item ${badgeClass}">
            <div class="alerta-head">
              <span class="alerta-badge">[${esc(a.severidade)}]</span>
              <strong>${esc(a.titulo || a.codigo)}</strong>
            </div>
            <div class="alerta-detalhe">${esc(a.detalhe)}</div>
            ${a.baseLegal ? `<div class="alerta-base"><b>Fundamentação:</b> ${esc(a.baseLegal)}</div>` : ''}
          </div>`;
        }).join('');

        const cibHtml = ref?.cib ? `
        <div class="cib-highlight">
          <span class="cib-title">🏢 Cadastro Imobiliário Brasileiro (CIB) — Art. 265 da LC nº 214/2025</span>
          <div class="cib-val">CIB: <b>${esc(ref.cib)}</b> ${ref.inscImobFisc ? `| Inscrição Imobiliária Municipal: <b>${esc(ref.inscImobFisc)}</b>` : ''}</div>
          ${ref.gLocacao?.nContrato ? `<div>Contrato de Locação Vinculado: <b>${esc(ref.gLocacao.nContrato)}</b></div>` : ''}
        </div>` : '';

        const conciliacaoHtml = conc?.executada ? `
        <div class="conciliacao-box">
          <strong>Conciliação Oficial RFB RTC (NFS-e):</strong> ${esc(conc.origem)} |
          IBS Oficial: <b>${fmtMoeda(conc.vIbsOficial)}</b> (XML: ${fmtMoeda(conc.vIbsXml)}) |
          CBS Oficial: <b>${fmtMoeda(conc.vCbsOficial)}</b> (XML: ${fmtMoeda(conc.vCbsXml)})
          ${conc.divergenciaCentavos ? '<span class="tag-divergente">⚠️ Divergência de Centavos Detectada</span>' : '<span class="tag-conforme">✓ Conforme</span>'}
        </div>` : '';

        nfseHtml = `
    <div class="section nfse-section">
      <h2>Auditoria Pericial de NFS-e / DPS Nacional (Padrão Nacional & RTC)</h2>
      
      <div class="grid-container" style="margin-bottom: 16px;">
        <div class="tax-block">
          <div class="tax-title">Identificação do DF-e</div>
          <div class="tax-row"><span class="tax-label">Documento:</span> <span class="tax-value">${esc(ext.tipoDocumento || 'NFS-e')}</span></div>
          <div class="tax-row"><span class="tax-label">Número:</span> <span class="tax-value">${esc(ident.nNFSe || ident.nDPS || 'S/N')} (Série ${esc(ident.serie || '1')})</span></div>
          <div class="tax-row"><span class="tax-label">Emissão / Competência:</span> <span class="tax-value">${esc(ident.dhEmi || '')} / ${esc(ident.dCompet || '')}</span></div>
          <div class="tax-row"><span class="tax-label">Chave NFS-e:</span> <span class="tax-value monospace-sm">${esc(ident.chNFSe || ident.idDps || 'N/A')}</span></div>
        </div>

        <div class="tax-block">
          <div class="tax-title">Prestador do Serviço</div>
          <div class="tax-row"><span class="tax-label">CNPJ/CPF:</span> <span class="tax-value">${esc(prest.cnpj || prest.cpf || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Razão Social:</span> <span class="tax-value">${esc(prest.xNome || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Município:</span> <span class="tax-value">${esc(prest.endereco?.xMun || prest.endereco?.cMun || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Simples Nacional:</span> <span class="tax-value">${prest.optanteSimplesNacional ? 'Optante' : 'Regime Geral'}</span></div>
        </div>

        <div class="tax-block">
          <div class="tax-title">Tomador do Serviço (Adquirente)</div>
          <div class="tax-row"><span class="tax-label">CNPJ/CPF:</span> <span class="tax-value">${esc(tom.cnpj || tom.cpf || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Razão Social:</span> <span class="tax-value">${esc(tom.xNome || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Município:</span> <span class="tax-value">${esc(tom.endereco?.xMun || tom.endereco?.cMun || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Logradouro:</span> <span class="tax-value">${esc(tom.endereco?.xLgr || 'Não Informado')}</span></div>
        </div>
      </div>

      <div class="servico-box">
        <strong>Serviço:</strong> [${esc(serv.cTribNac || 'S/C')}] ${serv.cNBS ? `(NBS: ${esc(serv.cNBS)})` : ''} — ${esc(serv.xDescServ || 'Sem descrição')}
        <div style="margin-top: 6px;"><b>Valor dos Serviços:</b> ${fmtMoeda(val.vServ)} | <b>Valor Líquido:</b> ${fmtMoeda(val.vLiq)}</div>
      </div>

      ${cibHtml}

      <div class="retencoes-box">
        <div class="retencoes-title">Quadro de Retenções Tributárias na Fonte</div>
        <div class="retencoes-grid">
          <div>IRRF: <b>${fmtMoeda(val.vRetIRRF)}</b></div>
          <div>CSLL: <b>${fmtMoeda(val.vRetCSLL)}</b></div>
          <div>PIS Retido: <b>${fmtMoeda(val.vPIS)}</b></div>
          <div>COFINS Retido: <b>${fmtMoeda(val.vCOFINS)}</b></div>
          <div>ISSQN Retido: <b>${fmtMoeda(val.vISSQN)}</b></div>
          <div style="color: #b91c1c; font-weight: bold;">Total Retido: ${fmtMoeda(val.vTotalRet ?? ((val.vRetIRRF || 0) + (val.vRetCSLL || 0) + (val.vPIS || 0) + (val.vCOFINS || 0) + (val.vISSQN || 0)))}</div>
        </div>
      </div>

      <div class="reforma-box">
        <div class="retencoes-title">Reforma Tributária (IBS / CBS - NT 004 & LC nº 214/2025)</div>
        <div class="reforma-grid">
          <div>IBS Estadual: <b>${fmtMoeda(ref?.vIBSUF)}</b> (${fmtPct(ref?.pIBSUF)})</div>
          <div>IBS Municipal: <b>${fmtMoeda(ref?.vIBSMun)}</b> (${fmtPct(ref?.pIBSMun)})</div>
          <div>CBS: <b>${fmtMoeda(ref?.vCBS)}</b> (${fmtPct(ref?.pCBS)})</div>
          <div style="font-weight: bold; color: #047857;">Total IBS/CBS: ${fmtMoeda((ref?.vIBS || 0) + (ref?.vCBS || 0))}</div>
        </div>
        ${cred ? `
        <div class="credito-nfse-box">
          <p><b>Direito a Crédito do Tomador:</b></p>
          <p>• PIS/COFINS (Lucro Real): <b>${cred.pisCofinsLucroReal.admitido ? `Admitido (${fmtMoeda(cred.pisCofinsLucroReal.valorPis + cred.pisCofinsLucroReal.valorCofins)})` : 'Não admitido'}</b> — ${esc(cred.pisCofinsLucroReal.justificativa)}</p>
          <p>• IBS/CBS (Reforma): <b>${cred.ibsCbsReforma.admitido ? `Admitido (${fmtMoeda(cred.ibsCbsReforma.valorIbs + cred.ibsCbsReforma.valorCbs)})` : 'Vedado'}</b> [Status: ${esc(cred.ibsCbsReforma.statusExtincao)}] — ${esc(cred.ibsCbsReforma.justificativa)}</p>
        </div>` : ''}
      </div>

      ${conciliacaoHtml}

      ${alertasRows ? `
      <div class="alertas-container">
        <h3>Diagnóstico Pericial e Alertas de Conformidade</h3>
        ${alertasRows}
      </div>` : ''}
    </div>`;
      }

      // 3. Bloco do Orquestrador Fiscal DAG (se presente)
      let dagHtml = '';
      if (dag && dag.etapas) {
        const etapas = dag.etapas;
        const rtc = etapas.rtc || {};
        const creditos = etapas.creditos || {};
        const camadas = creditos.camadas || {};
        const custos = etapas.custosEPrecificacao || {};
        const comparativo = custos.comparativoRegimes || {};

        const validacaoXmlStatus = rtc.validacaoXml?.status || 'NAO_APLICAVEL';
        const validacaoBadge = validacaoXmlStatus === 'VALIDO'
          ? '<span class="tag-conforme">✓ XML Válido (/xml/validate RFB)</span>'
          : validacaoXmlStatus === 'INVALIDO'
          ? '<span class="tag-divergente">✗ XML Inválido nos Schemas RFB</span>'
          : `<span class="tag-alerta">Status: ${esc(validacaoXmlStatus)}</span>`;

        // Tabela Comparativa de Créditos em 3 Camadas
        const dXml = camadas.totalDestacadoXml || {};
        const dReg = camadas.totalCreditoAdmitidoRegra || {};
        const dEfe = camadas.totalCreditoEfetivadoCusto || {};

        const tabelaCamadasCredito = `
        <table class="tabela-dag">
          <thead>
            <tr>
              <th scope="col">Tributo</th>
              <th scope="col" style="text-align:right">1. Destacado no XML</th>
              <th scope="col" style="text-align:right">2. Admitido por Regra</th>
              <th scope="col" style="text-align:right">3. Efetivado no Custo</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>ICMS / ICMS-ST</td><td style="text-align:right">${fmtMoeda(dXml.icms)}</td><td style="text-align:right">${fmtMoeda(dReg.icms)}</td><td style="text-align:right; font-weight:bold; color:#047857">${fmtMoeda(dEfe.icms)}</td></tr>
            <tr><td>PIS</td><td style="text-align:right">${fmtMoeda(dXml.pis)}</td><td style="text-align:right">${fmtMoeda(dReg.pis)}</td><td style="text-align:right; font-weight:bold; color:#047857">${fmtMoeda(dEfe.pis)}</td></tr>
            <tr><td>COFINS</td><td style="text-align:right">${fmtMoeda(dXml.cofins)}</td><td style="text-align:right">${fmtMoeda(dReg.cofins)}</td><td style="text-align:right; font-weight:bold; color:#047857">${fmtMoeda(dEfe.cofins)}</td></tr>
            <tr><td>IPI</td><td style="text-align:right">${fmtMoeda(dXml.ipi)}</td><td style="text-align:right">${fmtMoeda(dReg.ipi)}</td><td style="text-align:right; font-weight:bold; color:#047857">${fmtMoeda(dEfe.ipi)}</td></tr>
            <tr><td>IBS (Reforma)</td><td style="text-align:right">${fmtMoeda(dXml.ibs)}</td><td style="text-align:right">${fmtMoeda(dReg.ibs)}</td><td style="text-align:right; font-weight:bold; color:#047857">${fmtMoeda(dEfe.ibs)}</td></tr>
            <tr><td>CBS (Reforma)</td><td style="text-align:right">${fmtMoeda(dXml.cbs)}</td><td style="text-align:right">${fmtMoeda(dReg.cbs)}</td><td style="text-align:right; font-weight:bold; color:#047857">${fmtMoeda(dEfe.cbs)}</td></tr>
            <tr style="background-color: #f1f5f9; font-weight: bold;">
              <td>TOTAL DE CRÉDITOS</td>
              <td style="text-align:right">${fmtMoeda(dXml.total)}</td>
              <td style="text-align:right">${fmtMoeda(dReg.total)}</td>
              <td style="text-align:right; color:#047857">${fmtMoeda(dEfe.total)}</td>
            </tr>
          </tbody>
        </table>`;

        const retidoSplit = creditos.retidoAguardandoExtincaoIbsCbs?.total > 0
          ? `<div class="alerta-box-difal" style="margin-top: 10px;">
              ⚠️ <b>Atenção Split Payment / Art. 47 da LC 214/2025:</b> ${fmtMoeda(creditos.retidoAguardandoExtincaoIbsCbs.total)} em créditos de IBS/CBS foram retidos aguardando liquidação financeira pelo adquirente.
            </div>`
          : '';

        // Tabela do Comparativo dos 4 Regimes
        const regimesKeys: Array<'SIMPLES_TRADICIONAL' | 'SIMPLES_HIBRIDO_2027' | 'LUCRO_PRESUMIDO' | 'LUCRO_REAL'> = [
          'SIMPLES_TRADICIONAL',
          'SIMPLES_HIBRIDO_2027',
          'LUCRO_PRESUMIDO',
          'LUCRO_REAL',
        ];

        const comparativoRows = regimesKeys.map(key => {
          const c = comparativo[key];
          if (!c) return '';
          const isMelhor = c.melhorCenario;
          const rowStyle = isMelhor ? 'background-color: #ecfdf5; font-weight: 600;' : '';
          return `
          <tr style="${rowStyle}">
            <td>
              ${esc(c.nomeExibicao || key)}
              ${isMelhor ? ' <span class="tag-conforme">★ Melhor Cenário</span>' : ''}
            </td>
            <td style="text-align:right">${fmtMoeda(c.cmvLiquidoTotal)}</td>
            <td style="text-align:right; color:#047857">${fmtMoeda(c.creditosAproveitados)}</td>
            <td style="text-align:right">${fmtMoeda(c.precoVendaSugerido)}</td>
            <td style="text-align:right">${fmtPct(c.margemLiquidaPct)}</td>
            <td style="text-align:right">${fmtPct(c.cargaTributariaEfetivaPct)}</td>
          </tr>`;
        }).join('');

        const melhorCenarioObj = Object.values(comparativo).find((c: any) => c.melhorCenario) as any;
        const parecerRegimesHtml = melhorCenarioObj ? `
        <div class="parecer-regime-box">
          <strong>Recomendação de Enquadramento Tributário:</strong> Enquadramento ótimo em <b>${esc(melhorCenarioObj.nomeExibicao)}</b>.
          <p style="margin-top: 4px; margin-bottom: 0;">${esc(melhorCenarioObj.justificativa)}</p>
        </div>` : '';

        dagHtml = `
    <div class="section dag-section">
      <h2>Orquestrador Fiscal DAG — Execução Canônica em 6 Etapas</h2>
      <div class="dag-meta">
        <div>Chave NF-e: <span class="monospace-sm">${esc(dag.chaveAcesso || 'N/A')}</span></div>
        <div>Emissão: <b>${esc(dag.dataEmissao || 'N/A')}</b> | Itens: <b>${esc(String(Number(dag.etapas?.extracao?.totalItens) || 0))}</b> | Status Extinção RTC: <b>${esc(creditos.statusExtincaoFornecedor || 'N/A')}</b></div>
      </div>

      <div class="rtc-status-strip">
        <div>Motor RTC: <b>${esc(rtc.motorRtcUtilizado || 'N/A')}</b> (${esc(rtc.origemCalculoRtc || 'N/A')})</div>
        <div>Latência: <b>${esc(String(Number(rtc.duracaoRtcMs) || 0))}ms</b></div>
        <div>${validacaoBadge}</div>
      </div>

      <div class="metricas-rtc-grid">
        <div class="metrica-rtc-card"><div class="m-label">IBS Estadual</div><div class="m-val">${fmtMoeda(rtc.totaisRtc?.vIbsUf)}</div></div>
        <div class="metrica-rtc-card"><div class="m-label">IBS Municipal</div><div class="m-val">${fmtMoeda(rtc.totaisRtc?.vIbsMun)}</div></div>
        <div class="metrica-rtc-card"><div class="m-label">CBS Federal</div><div class="m-val">${fmtMoeda(rtc.totaisRtc?.vCbs)}</div></div>
        <div class="metrica-rtc-card"><div class="m-label">Imposto Seletivo</div><div class="m-val">${fmtMoeda(rtc.totaisRtc?.vIs)}</div></div>
        <div class="metrica-rtc-card highlight"><div class="m-label">Total IVA Dual</div><div class="m-val">${fmtMoeda(rtc.totaisRtc?.vIvaTotal)}</div></div>
      </div>

      <h3>Classificação Tripartida de Créditos Tributários na Entrada</h3>
      ${tabelaCamadasCredito}
      ${retidoSplit}

      <h3 style="margin-top: 24px;">Comparativo e Simulação dos 4 Regimes Tributários</h3>
      <table class="tabela-dag">
        <thead>
          <tr>
            <th scope="col">Regime Tributário</th>
            <th scope="col" style="text-align:right">CMV Líquido</th>
            <th scope="col" style="text-align:right">Créditos</th>
            <th scope="col" style="text-align:right">Preço Sugerido</th>
            <th scope="col" style="text-align:right">Margem Líq. %</th>
            <th scope="col" style="text-align:right">Carga Efet. %</th>
          </tr>
        </thead>
        <tbody>
          ${comparativoRows}
        </tbody>
      </table>
      ${parecerRegimesHtml}
    </div>`;
      }

      // 4. Bloco de Diagnóstico de Paridade RFB vs. Motor Local (se fornecido)
      let paridadeHtml = '';
      if (paridade) {
        const isTotal = Boolean(paridade.paridadeTotal);
        const totalItens = Number(paridade.qtdItensComparados) || 0;
        const qtdDiv = Number(paridade.qtdDivergencias) || 0;
        const desvio = paridade.maiorDesvioAbsoluto || '0,00';
        const meta = paridade.metadadosVersao || {};

        const divergenciasRows = (paridade.divergencias || []).map((div: any) => `
        <tr>
          <td>${esc(String(div.numeroItem))}</td>
          <td><b>${esc(div.campo)}</b></td>
          <td style="text-align:right">${fmtMoeda(div.valorOficialRfb)}</td>
          <td style="text-align:right">${fmtMoeda(div.valorLocal)}</td>
          <td style="text-align:right; font-weight:bold; color:#b91c1c;">${fmtMoeda(div.diferencaAbsoluta)}</td>
          <td><span class="badge-atencao">${esc(div.causaProvavel)}</span></td>
        </tr>`).join('');

        paridadeHtml = `
    <div class="section paridade-section">
      <h2>Auditoria e Diagnóstico de Paridade: Motor Oficial RFB vs. Motor Local Portela</h2>
      <div class="paridade-strip ${isTotal ? 'paridade-ok' : 'paridade-alerta'}">
        <div>Status: <b>${isTotal ? '✓ Paridade Total (Zero Divergência)' : `⚠️ Divergências Detectadas (${qtdDiv})`}</b></div>
        <div>Itens Auditados: <b>${totalItens}</b> | Maior Desvio: <b>R$ ${esc(desvio)}</b></div>
        <div style="font-size: 0.8rem; color: #64748b;">RFB App: ${esc(meta.versaoAplicacaoRfb || 'v1.0')} · DB: ${esc(meta.versaoBaseDadosRfb || '2026.1')} · Local: ${esc(meta.motorLocalVersao || PORTELA_VERSION)}</div>
      </div>
      ${divergenciasRows ? `
      <table class="tabela-dag" style="margin-top: 14px;">
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col">Campo Auditado</th>
            <th scope="col" style="text-align:right">Oficial RFB</th>
            <th scope="col" style="text-align:right">Motor Local</th>
            <th scope="col" style="text-align:right">Diferença</th>
            <th scope="col">Causa Provável</th>
          </tr>
        </thead>
        <tbody>
          ${divergenciasRows}
        </tbody>
      </table>` : ''}
    </div>`;
      }

      // 5. Bloco DIFAL / FECOP / Antecipação PR (SSOT Unificado + Memória Completa)
      let difalHtml = '';
      if (resumoDifal || demoDifal || itensDifalLista.length > 0) {
        const totalDifalStr = fmtMoeda(totDifalConsAtivo);
        const totalFecopStr = fmtMoeda(totFecopPr);
        const totalAntec16Str = fmtMoeda(totAntec16Pr);
        const totalIcmsStEntStr = fmtMoeda(totIcmsStEntradaPr);
        const totalBaseStEntStr = fmtMoeda(totBaseStEntradaPr);
        const totalGeralStr = fmtMoeda(totGeralPr);
        const guiasStr = esc(
          demoDifal?.prazoRecolhimento?.guia ||
            resumoDifal?.guiasNecessarias?.join(', ') ||
            'Sem guias exigidas'
        );
        const prazoStr = esc(
          demoDifal?.prazoRecolhimento
            ? `${demoDifal.prazoRecolhimento.dataVencimentoFormatada} (${demoDifal.prazoRecolhimento.regraPrazo})`
            : resumoDifal?.prazoPrincipal || 'Sem prazo definido'
        );
        const obriRaw = (resumoDifal?.obrigacoesAcessorias || [])
          .filter((o: string) => !(ehSimplesPrRel && /\bE111\b|EFD-ICMS\/IPI/i.test(o)));
        const obriStr = esc(
          obriRaw.length > 0
            ? obriRaw.join('; ')
            : ehSimplesPrRel
            ? 'DeSTDA / GR-PR (Simples Nacional — dispensado de EFD)'
            : 'Nenhuma'
        );

        const alertasUnificados = Array.from(
          new Set<string>([
            ...(Array.isArray(demoDifal?.alertas) ? demoDifal.alertas : []),
            ...(Array.isArray(resumoDifal?.alertasConsolidados) ? resumoDifal.alertasConsolidados : []),
          ])
        );
        const alertasHtml = alertasUnificados.length > 0
          ? `<div class="alerta-box-difal"><strong>Alertas de Auditoria:</strong><ul>${alertasUnificados.map((a: string) => `<li>${esc(a)}</li>`).join('')}</ul></div>`
          : '';

        const parametrosHtml = paramsPr
          ? `<div class="difal-params-box">
              <strong>Parâmetros Aplicados na Entrada PR:</strong>
              <span>CRT Destinatário: <b>${esc(String(paramsPr.crtDestinatario ?? 'N/D'))} (${esc(String(paramsPr.perfilContribuinte ?? 'N/D'))})</b></span> ·
              <span>Destinação Predominante: <b>${esc(String(paramsPr.destinacaoPredominante ?? 'comercializacao'))}</b></span> ·
              <span>CAD/ICMS-PR: <b>${paramsPr.inscritoCadIcmsPr === false ? 'Não Inscrito (GNRE)' : 'Inscrito Ativo'}</b></span> ·
              <span>Consulta SEFA/PR nº 48/2026 (IBS/CBS/IS na BC): <b>${paramsPr.incluirIbsCbsBcIcms ? 'SIM (Incluso)' : 'NÃO (Excluído)'}</b></span> ·
              <span>Diferimento Parcial Art. 16 (Anexo VIII): <b>${paramsPr.aplicarDiferimentoParcialArt16 ? 'SIM (12% → dif. 8%)' : 'NÃO (Alíq. cheia ex. 19,5% → dif. 15,5%)'}</b></span>
            </div>`
          : '';

        const itensDifalRows = itensDifalLista.map((it, idx) => {
          const baseRow = it.exigeRecolhimento
            ? Number(it.baseCalculoTributo ?? (it.baseDupla > 0 ? it.baseDupla : it.vOperacao) ?? 0)
            : Number(it.vOperacao ?? 0);
          const cstRow = it.cstIcms || it.csosn || '—';
          const aliqEfetRow = Number(it.aliqInternaEfetiva ?? it.aliqIntraPR ?? 0);
          const difalRow = Number(it.valorDifalPrincipal ?? 0);
          const antecRow = Number(it.valorAntecipacaoArt16 ?? 0);
          const mvaTipoRow = String(it.mvaAplicadaTipo || '');
          const mvaValRow =
            mvaTipoRow === 'ORIGINAL'
              ? Number(it.mvaOriginalPct ?? 0)
              : Number(it.mvaAjustadaPct ?? it.mvaOriginalPct ?? 0);
          const mvaRowStr =
            mvaValRow > 0
              ? `${fmtPct(mvaValRow, 2)} (${mvaTipoRow === 'ORIGINAL' ? 'Orig.' : 'Aj.'})`
              : '—';
          const bcStRow = Number(it.baseCalculoSt ?? 0);
          const stEntRow = Number(it.valorIcmsStEntrada ?? 0);
          const fecopRow = Number(it.valorFecop ?? 0);
          const totRow = Number(it.valorTotalEstadual ?? it.valorDifalTotal ?? 0);
          const statusRow = it.statusRotulo || (it.exigeRecolhimento ? 'Tributado' : 'Dispensado');
          return `<tr>
            <td>${esc(String(it.cProd || it.nItem || idx + 1))}</td>
            <td>${esc(String(it.xProd || 'Item'))}</td>
            <td class="monospace-sm">${esc(String(it.NCM || it.ncm || '—'))}</td>
            <td class="monospace-sm">${esc(String(it.CFOP || '—'))}${it.cfopEntrada && it.cfopEntrada !== it.CFOP ? ` → ${esc(String(it.cfopEntrada))}` : ''} / ${esc(String(cstRow))}</td>
            <td>${esc(String(it.destinacao || 'Padrão'))}</td>
            <td style="text-align:right">${fmtMoeda(baseRow)}</td>
            <td style="text-align:right">${fmtPct(it.aliqInter, 1)}</td>
            <td style="text-align:right">${fmtPct(aliqEfetRow, 1)} / ${fmtPct(it.fecop, 1)}</td>
            <td style="text-align:right">${fmtMoeda(difalRow)}</td>
            <td style="text-align:right">${fmtMoeda(antecRow)}</td>
            <td style="text-align:right">${esc(mvaRowStr)}</td>
            <td style="text-align:right">${fmtMoeda(bcStRow)}</td>
            <td style="text-align:right">${fmtMoeda(stEntRow)}</td>
            <td style="text-align:right">${fmtMoeda(fecopRow)}</td>
            <td style="text-align:right; font-weight:bold">${fmtMoeda(totRow)}</td>
            <td><span class="${it.exigeRecolhimento ? 'tag-alerta' : 'tag-conforme'}">${esc(String(statusRow))}</span></td>
          </tr>`;
        }).join('');

        const tabelaItensDifalHtml = itensDifalRows
          ? `<table class="tabela-difal">
              <thead>
                <tr>
                  <th scope="col">Cód.</th>
                  <th scope="col">Produto</th>
                  <th scope="col">NCM</th>
                  <th scope="col">CFOP / CST</th>
                  <th scope="col">Destinação</th>
                  <th scope="col" style="text-align:right">Base Cálculo</th>
                  <th scope="col" style="text-align:right">Alíq. Inter</th>
                  <th scope="col" style="text-align:right">Interna Efet. / FECOP</th>
                  <th scope="col" style="text-align:right">DIFAL (Cons./Ativo)</th>
                  <th scope="col" style="text-align:right">Antec. Art. 16</th>
                  <th scope="col" style="text-align:right">MVA Aplicada</th>
                  <th scope="col" style="text-align:right">BC-ST</th>
                  <th scope="col" style="text-align:right">ICMS-ST Entrada</th>
                  <th scope="col" style="text-align:right">FECOP</th>
                  <th scope="col" style="text-align:right">Total Estadual</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                ${itensDifalRows}
              </tbody>
              <tfoot>
                <tr style="background:#ffedd5; font-weight:bold; color:#7c2d12;">
                  <td colspan="5">SOMATÓRIO CONSOLIDADO (${qtdTributadosPr} de ${qtdAnalisadosPr} itens tributados)</td>
                  <td style="text-align:right">${fmtMoeda(totBaseDifalPr)}</td>
                  <td colspan="2"></td>
                  <td style="text-align:right">${totalDifalStr}</td>
                  <td style="text-align:right">${totalAntec16Str}</td>
                  <td style="text-align:right">—</td>
                  <td style="text-align:right">${totalBaseStEntStr}</td>
                  <td style="text-align:right">${totalIcmsStEntStr}</td>
                  <td style="text-align:right">${totalFecopStr}</td>
                  <td style="text-align:right">${totalGeralStr}</td>
                  <td>${guiasStr}</td>
                </tr>
              </tfoot>
            </table>`
          : '';

        const memoriaDetalhadaHtml = itensDifalLista.length > 0
          ? `<div style="margin-top: 18px;">
              <h3>Memória de Cálculo Detalhada Produto a Produto &amp; Motivos de Dispensa</h3>
              ${itensDifalLista.map((it, idx) => {
                const memPassos = Array.isArray(it.memoriaCalculo) ? it.memoriaCalculo : [];
                const statusItem = it.statusRotulo || (it.exigeRecolhimento ? 'Tributado' : 'Dispensado');
                return `<div class="memoria-item-card">
                  <div class="memoria-item-head">
                    <span><strong>Item #${esc(String(it.nItem ?? idx + 1))} (${esc(String(it.cProd || 'S/N'))}):</strong> ${esc(String(it.xProd || 'Mercadoria'))} · NCM <span class="monospace-sm">${esc(String(it.NCM || it.ncm || '—'))}</span> · CFOP/CST <span class="monospace-sm">${esc(String(it.CFOP || '—'))}/${esc(String(it.cstIcms || it.csosn || '—'))}</span></span>
                    <span class="${it.exigeRecolhimento ? 'tag-alerta' : 'tag-conforme'}">${esc(String(statusItem))} · Total ${fmtMoeda(it.valorTotalEstadual ?? it.valorDifalTotal)}</span>
                  </div>
                  <div class="memoria-item-fund"><b>Fundamentação:</b> ${esc(String(it.fundamento || 'RICMS/PR (Decreto nº 7.871/2017)'))}</div>
                  ${!it.exigeRecolhimento && it.motivoDispensa ? `<div class="memoria-item-disp"><b>Motivo Legal da Dispensa:</b> ${esc(String(it.motivoDispensa))}</div>` : ''}
                  ${memPassos.length > 0 ? `<ul class="memoria-passos">${memPassos.map((passo: string) => `<li>${esc(passo)}</li>`).join('')}</ul>` : ''}
                </div>`;
              }).join('')}
            </div>`
          : '';

        difalHtml = `
    <div class="section difal-section">
      <h2>Apuração de DIFAL, FECOP &amp; Antecipação Tributária (RICMS/PR) — Demonstrativo Produto a Produto e Memória de Cálculo</h2>
      ${parametrosHtml}
      <div class="difal-metrics">
        <div class="difal-metric-card">
          <div class="metric-title">1. DIFAL Base Dupla (Consumo/Ativo)</div>
          <div class="metric-val">${totalDifalStr}</div>
        </div>
        <div class="difal-metric-card">
          <div class="metric-title">2. FECOP 2% (Lei 18.573/2015 / Anexo XII)</div>
          <div class="metric-val">${totalFecopStr}</div>
        </div>
        <div class="difal-metric-card">
          <div class="metric-title">3. Antecipação Tributária Art. 16 (4% Revenda/Ind.)</div>
          <div class="metric-val">${totalAntec16Str}</div>
        </div>
        <div class="difal-metric-card">
          <div class="metric-title">4. ICMS-ST Entrada (Art. 11 Anexo IX)</div>
          <div class="metric-val">${totalIcmsStEntStr}</div>
        </div>
        <div class="difal-metric-card highlight">
          <div class="metric-title">5. Total Débito Estadual / Caixa</div>
          <div class="metric-val">${totalGeralStr}</div>
        </div>
      </div>
      <div class="difal-details">
        <p><strong>Itens Tributados:</strong> ${qtdTributadosPr} / ${qtdAnalisadosPr}</p>
        <p><strong>Guias Necessárias:</strong> ${guiasStr}</p>
        <p><strong>Prazo Principal:</strong> ${prazoStr}</p>
        <p><strong>Obrigações Acessórias:</strong> ${obriStr}</p>
      </div>
      ${alertasHtml}
      ${tabelaItensDifalHtml}
      ${memoriaDetalhadaHtml}
    </div>`;
      }

      // 6. Itens de Parametrização de ERP (se presentes)
      const itensHtml = data.itens && data.itens.length > 0
        ? data.itens.map((item, i) => `
    <div class="item-card">
      <div class="item-header">
        <div class="item-title">Item ${i + 1}: ${esc(item.cProd || 'N/A')} - ${esc(item.xProd || 'N/A')}</div>
        <div class="item-ncm">NCM: ${esc(item.ncm || 'N/A')} | CEST: ${esc(item.cest || 'N/A')}</div>
      </div>

      <div class="grid-container">
        <div class="tax-block icms">
          <div class="tax-title">Bloco ICMS/ST</div>
          <div class="tax-row"><span class="tax-label">CFOP Entrada:</span> <span class="tax-value">${esc(item.cfopEntrada || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">CST ICMS:</span> <span class="tax-value">${esc(item.cstIcmsEntrada || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Alíquota ICMS:</span> <span class="tax-value">${esc(item.aliqIcms || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Permite Crédito:</span> <span class="tax-value">${item.permiteCredito ? 'Sim' : 'Não'}</span></div>
        </div>

        <div class="tax-block pis-cofins">
          <div class="tax-title">Bloco PIS/COFINS</div>
          <div class="tax-row"><span class="tax-label">CST PIS/COFINS:</span> <span class="tax-value">${esc(item.cstPisCofinsEntrada || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Alíquota PIS:</span> <span class="tax-value">${esc(item.aliqPis || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Alíquota COFINS:</span> <span class="tax-value">${esc(item.aliqCofins || 'N/A')}</span></div>
        </div>

        <div class="tax-block reforma">
          <div class="tax-title">Bloco Reforma Tributária (IBS/CBS)</div>
          <div class="tax-row"><span class="tax-label">cClassTrib:</span> <span class="tax-value">${esc(item.cClassTrib || 'N/A')}</span></div>
          <div class="tax-row"><span class="tax-label">Alíquota IBS:</span> <span class="tax-value">${esc(ehSn2026Rel ? '0%' : (item.aliqIbsTransitorio || 'N/A'))}</span></div>
          <div class="tax-row"><span class="tax-label">Alíquota CBS:</span> <span class="tax-value">${esc(ehSn2026Rel ? '0%' : (item.aliqCbsTransitorio || 'N/A'))}</span></div>
          ${ehSn2026Rel ? `<div class="tax-row"><span class="tax-label">Fundamento 2026:</span> <span class="tax-value">Dispensa Simples Nacional (LC nº 214/2025, Art. 348, III)</span></div>` : ''}
          ${item.cBenef ? `<div class="tax-row"><span class="tax-label">cBenef XML:</span> <span class="tax-value">${esc(item.cBenef)}</span></div>` : ''}
          <div class="tax-row"><span class="tax-label">Regime Especial:</span> <span class="tax-value">${esc(item.regimeEspecial || 'N/A')}</span></div>
        </div>
      </div>

      <div class="instruction">
        <strong>Instrução Pericial:</strong> ${esc(item.instrucaoCadastro || 'N/A')}
      </div>
    </div>
        `).join('')
        : '';

      const secaoItensHtml = itensHtml ? `
      <h2>Parametrização de ERP - Detalhamento de Itens</h2>
      ${itensHtml}` : '';

      // 6b. Bloco de Segregação de Custos CPC 16 (R1) e Rateio CT-e FOB por Item
      const itensAudLista = Array.isArray(data.itensAuditados) ? data.itensAuditados : [];
      const cteResumo = data.cteFobResumo as any;
      const totaisCpc = data.totaisCpc16 as any;
      const extrairStAnteriorRelatorio = (
        listaAud: any[],
        listaLeg: any[] | null | undefined,
        totais: any
      ) => {
        const extrairNumSt = (...vals: unknown[]): number => {
          for (const v of vals) {
            if (v === 0) return 0;
            const n = typeof v === 'number' ? v : Number(v);
            if (Number.isFinite(n) && n > 0) return n;
          }
          return 0;
        };
        const mapPorNItem = new Map<string, any>();
        const mapPorCProd = new Map<string, any>();
        for (const leg of Array.isArray(listaLeg) ? listaLeg : []) {
          const chaveNum = leg?.nItem ?? leg?.index;
          if (chaveNum !== undefined && chaveNum !== null) mapPorNItem.set(String(chaveNum), leg);
          if (leg?.cProd) mapPorCProd.set(String(leg.cProd).trim(), leg);
        }
        const itens = listaAud
          .map((aud: any, idx: number) => {
            const nItemRaw = aud?.nItem ?? aud?.index ?? idx + 1;
            const cProdRaw = String(aud?.cProd || '').trim();
            const itemLeg =
              mapPorNItem.get(String(nItemRaw)) ??
              (cProdRaw ? mapPorCProd.get(cProdRaw) : undefined);
            const vBcStRet = extrairNumSt(
              aud?.vBcStRet,
              aud?.vBCSTRet,
              aud?.custoCpc16?.vBcStRet,
              aud?.rawItem?.vBCSTRet,
              aud?.rawItem?.tributos?.vBCSTRet,
              itemLeg?.vBcStRet,
              itemLeg?.vBCSTRet
            );
            const vIcmsSubstituto = extrairNumSt(
              aud?.vIcmsSubstituto,
              aud?.vICMSSubstituto,
              aud?.custoCpc16?.vIcmsSubstituto,
              aud?.rawItem?.vICMSSubstituto,
              aud?.rawItem?.tributos?.vICMSSubstituto,
              itemLeg?.vIcmsSubstituto,
              itemLeg?.vICMSSubstituto
            );
            const vIcmsStRet = extrairNumSt(
              aud?.vIcmsStRet,
              aud?.vICMSSTRet,
              aud?.custoCpc16?.vIcmsStRet,
              aud?.rawItem?.vICMSSTRet,
              aud?.rawItem?.tributos?.vICMSSTRet,
              itemLeg?.vIcmsStRet,
              itemLeg?.vICMSSTRet
            );
            const pStRet = extrairNumSt(
              aud?.pStRet,
              aud?.pST,
              aud?.custoCpc16?.pStRet,
              aud?.rawItem?.pST,
              aud?.rawItem?.tributos?.pST,
              itemLeg?.pStRet,
              itemLeg?.pST
            );
            return {
              nItem: sanitizarLinhaTxt(nItemRaw),
              cProd: sanitizarLinhaTxt(aud?.cProd || itemLeg?.cProd || 'S/N'),
              xProd: sanitizarLinhaTxt(aud?.xProd || itemLeg?.xProd || 'Produto'),
              ncm: sanitizarLinhaTxt(aud?.ncm || itemLeg?.ncm || '—'),
              vBcStRet,
              vIcmsSubstituto,
              vIcmsStRet,
              pStRet,
            };
          })
          .filter((r) => r.vBcStRet > 0 || r.vIcmsSubstituto > 0 || r.vIcmsStRet > 0);
        const totBc =
          itens.length > 0
            ? extrairNumSt(totais?.totalBcStRetXml) ||
              itens
                .reduce((acc, r) => acc.plus(new DecimalHalfEven(r.vBcStRet)), new DecimalHalfEven(0))
                .toDecimalPlaces(2)
                .toNumber()
            : 0;
        const totSub =
          itens.length > 0
            ? extrairNumSt(totais?.totalIcmsSubstitutoXml) ||
              itens
                .reduce((acc, r) => acc.plus(new DecimalHalfEven(r.vIcmsSubstituto)), new DecimalHalfEven(0))
                .toDecimalPlaces(2)
                .toNumber()
            : 0;
        const totRet =
          itens.length > 0
            ? extrairNumSt(totais?.totalIcmsStRetXml) ||
              itens
                .reduce((acc, r) => acc.plus(new DecimalHalfEven(r.vIcmsStRet)), new DecimalHalfEven(0))
                .toDecimalPlaces(2)
                .toNumber()
            : 0;
        return { itens, totBc, totSub, totRet };
      };
      const stAntRel = extrairStAnteriorRelatorio(itensAudLista, data.itens, totaisCpc);
      const stAnteriorCpc16Html =
        stAntRel.itens.length > 0
          ? `
        <div class="rel-custos-st-anterior" style="margin-top:16px; padding:12px; border:1px solid #93c5fd; border-radius:6px; background:#f8fafc;">
          <h3 style="margin:0 0 8px; color:#1e3a8a; font-size:0.95rem;">Rastreabilidade Informativa de ST Anterior (XML — CST 60 / ICMS60)</h3>
          <div role="note" style="background:#eff6ff; border:1px solid #93c5fd; border-left:4px solid #1d4ed8; color:#1e3a8a; padding:8px 12px; border-radius:4px; font-size:0.8rem; font-weight:600; margin-bottom:10px;">
            Informativo para conferência e escrituração/ADRC-ST — NÃO altera o CMV nem integra o Custo Real Consolidado (CPC 16, Item 11).
          </div>
          <table class="tabela-dag">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Produto (cProd / NCM)</th>
                <th scope="col" style="text-align:right">vBCSTRet</th>
                <th scope="col" style="text-align:right">vICMSSubstituto</th>
                <th scope="col" style="text-align:right">pST (%)</th>
                <th scope="col" style="text-align:right">vICMSSTRet</th>
              </tr>
            </thead>
            <tbody>
              ${stAntRel.itens
                .map(
                  (r) => `
              <tr>
                <td>${esc(r.nItem)}</td>
                <td><strong>${esc(r.xProd)}</strong><div class="monospace-sm">${esc(r.cProd)} / ${esc(r.ncm)}</div></td>
                <td style="text-align:right; font-variant-numeric:tabular-nums;">${fmtMoeda(r.vBcStRet)}</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums;">${fmtMoeda(r.vIcmsSubstituto)}</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums;">${r.pStRet > 0 ? fmtPct(r.pStRet, 2) : '—'}</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums;">${fmtMoeda(r.vIcmsStRet)}</td>
              </tr>`
                )
                .join('')}
            </tbody>
            <tfoot>
              <tr style="background:#eff6ff; font-weight:700; color:#1e3a8a;">
                <td colspan="2">TOTAL INFORMATIVO ST ANTERIOR (${stAntRel.itens.length} item(ns))</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums;">${fmtMoeda(stAntRel.totBc)}</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums;">${fmtMoeda(stAntRel.totSub)}</td>
                <td style="text-align:right">—</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums;">${fmtMoeda(stAntRel.totRet)}</td>
              </tr>
            </tfoot>
          </table>
        </div>`
          : '';
      const cpc16Html = itensAudLista.length > 0 ? `
      <div class="section">
        <h2>Segregação de Custos de Entrada (CPC 16 R1) e Rateio CT-e FOB</h2>
        ${cteResumo ? `<p style="font-size:0.86rem; margin-bottom:10px;"><strong>CT-e FOB (Mod. 57):</strong> Nº ${esc(String(cteResumo.numero || 's/n'))} | Chave <span class="monospace-sm">${esc(String(cteResumo.chaveAcesso || 'N/A'))}</span> | Prestação: <b>${fmtMoeda(cteResumo.vTPrest)}</b> | Status Rateio: <b>${cteResumo.aplicado ? 'Aplicado ao Custo' : esc(String(cteResumo.motivoBloqueio || 'Bloqueado'))}</b></p>` : ''}
        <table class="tabela-dag">
          <thead>
            <tr>
              <th scope="col">Item / Produto</th>
              <th scope="col">NCM / Destinação</th>
              <th scope="col" style="text-align:right">vProd Líq.</th>
              <th scope="col" style="text-align:right">Frete NF-e</th>
              <th scope="col" style="text-align:right">Frete CT-e FOB</th>
              <th scope="col" style="text-align:right">Trib. Não Recup.</th>
              <th scope="col" style="text-align:right">Créditos Recup.</th>
              <th scope="col" style="text-align:right">CMV Líq. Unit.</th>
            </tr>
          </thead>
          <tbody>
            ${itensAudLista.map((aud: any) => {
              const cp = aud?.custoCpc16 || {};
              const freteNfe = Number(cp.freteNfe || 0) + Number(cp.seguroNfe || 0) + Number(cp.outrasDespesasNfe || 0);
              return `
              <tr>
                <td><strong>${esc(String(aud?.cProd || 'S/N'))}</strong> — ${esc(String(aud?.xProd || 'Produto'))}</td>
                <td>${esc(String(aud?.ncm || '—'))} · ${esc(String(aud?.destinacaoExplicita || 'Pendente'))}</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums;">${fmtMoeda(cp.valorProdutoLiquido)}</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums;">${fmtMoeda(freteNfe)}</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums;">${fmtMoeda(cp.freteCteFob)}</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums; color:#b91c1c;">+${fmtMoeda(cp.tributosNaoRecuperaveis?.total)}</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums; color:#15803d;">-${fmtMoeda(cp.creditosRecuperaveis?.total)}</td>
                <td style="text-align:right; font-variant-numeric:tabular-nums; font-weight:700;">${fmtMoeda(cp.cmvLiquidoUnitario)}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
        ${totaisCpc ? `<p style="font-size:0.86rem; margin-top:10px;"><strong>Totais Consolidados:</strong> Produtos ${fmtMoeda(totaisCpc.valorProdutosBruto)} | Frete CT-e FOB ${fmtMoeda(totaisCpc.freteCteFobTotal)} | Trib. Não Recup. +${fmtMoeda(totaisCpc.tributosNaoRecuperaveisTotal)} | Créditos -${fmtMoeda(totaisCpc.creditosRecuperaveisTotal)} | <strong>CMV Líquido Total: ${fmtMoeda(totaisCpc.cmvLiquidoTotal)}</strong></p>` : ''}
        ${stAnteriorCpc16Html}
      </div>` : '';

      // 6c. Bloco Divergências xProd × NCM & Saneamento Dual-Track
      const itensSaneamento = itensAudLista.filter(
        (aud: any) =>
          aud?.saneamentoNcm &&
          (aud.saneamentoNcm.overrideAtivo || aud.saneamentoNcm.aderencia?.statusAderencia !== 'ADERENTE')
      );
      const saneamentoHtml = itensSaneamento.length > 0 ? `
      <div class="section" style="background-color:#fffbeb; border:1px solid #fcd34d; border-left:4px solid #d97706;">
        <h2>Divergências de Classificação &amp; Saneamento NCM (Entrada XML × Saída ERP)</h2>
        <div style="margin-bottom:10px; padding:8px 10px; background:#fef3c7; border:1px solid #f59e0b; border-radius:4px; font-size:0.78rem; color:#78350f;">
          <div><strong>Rastreabilidade Snapshot:</strong> <code>mode=${esc(rastreabilidadeSaneamento.mode)}</code> &middot; <strong>snapshotSha256:</strong> <span class="monospace-sm">${esc(rastreabilidadeSaneamento.snapshotSha256)}</span></div>
          <div style="margin-top:3px;"><strong>normasVigentes:</strong> ${esc(rastreabilidadeSaneamento.normasVigentes.join(' | '))}</div>
        </div>
        <table class="tabela-dag">
          <thead>
            <tr>
              <th scope="col">Item / Produto (xProd)</th>
              <th scope="col">Status &amp; Score</th>
              <th scope="col">NCM XML (Entrada)</th>
              <th scope="col">NCM Saneado (Saída)</th>
              <th scope="col">Impacto Antes × Depois</th>
              <th scope="col">Justificativa &amp; Orientação CC-e</th>
            </tr>
          </thead>
          <tbody>
            ${itensSaneamento.map((aud: any) => {
              const san = aud.saneamentoNcm;
              const ad = san.aderencia || {};
              const imp = san.impactoAntesDepois;
              const reformaStatusStr = imp
                ? `LC 214: ${formatarStatusReformaSaneamento(imp.antes).rotulo} → ${formatarStatusReformaSaneamento(imp.depois).rotulo}`
                : aud.tributacaoReforma
                  ? `LC 214: ${formatarStatusReformaSaneamento(aud.tributacaoReforma).rotulo}`
                  : '';
              const impactoStr = imp
                ? `Δ ICMS PR ${imp.deltaAliqIcmsPrPct >= 0 ? '+' : ''}${imp.deltaAliqIcmsPrPct}% | Δ DIFAL ${fmtMoeda(imp.deltaDifalTotal)} | Δ CMV Unit. ${fmtMoeda(imp.deltaCmvUnitario)}${reformaStatusStr ? ` | ${reformaStatusStr}` : ''}`
                : `Simulação pendente${reformaStatusStr ? ` | ${reformaStatusStr}` : ''}`;
              const orig = aud.ncmEscrituradoEntrada || aud.ncm || '—';
              const saida = san.overrideAtivo && san.ncmSaneadoSaida ? san.ncmSaneadoSaida : 'Não aplicado';
              return `
              <tr>
                <td><strong>${esc(String(aud.cProd || 'S/N'))}</strong> — ${esc(String(aud.xProd || 'Produto'))}</td>
                <td>${esc(String(ad.statusAderencia || 'REQUER_PERICIA'))} (${esc(String(ad.scoreAderencia ?? 0))}%)</td>
                <td class="monospace-sm">${esc(String(orig))}</td>
                <td class="monospace-sm"><strong>${esc(String(saida))}</strong></td>
                <td>${esc(impactoStr)}</td>
                <td><div>${esc(String(san.justificativaPericial || ad.motivos?.[0] || ''))}</div><div style="font-size:0.75rem; color:#78350f; margin-top:4px;">${esc(String(san.orientacaoOperacional || ''))}</div></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>` : '';

      // 7. Rodapé Técnico de Governança Pericial
      const rodapeTecnicoHtml = `
      <div class="rodape-tecnico">
        ${isRascunhoHardcoded ? '<div style="margin-bottom:8px; padding:6px 10px; background:#fef2f2; border:1px solid #fecaca; color:#b91c1c; font-weight:700; border-radius:4px;">⚠️ RASCUNHO NÃO OFICIAL — Gerado em modo hardcoded (snapshot oficial RFB/Reforma ausente).</div>' : ''}
        <div class="rodape-linha">
          <div><b>Emissão:</b> ${esc(dataHoraFormatada)}</div>
          <div><b>Plataforma:</b> MargemReal Portela <span class="tag-versao">${esc(PORTELA_VERSION)}</span></div>
          <div><b>Integridade SHA-256:</b> <span class="monospace-sm">${esc(sha256Calculado)}</span></div>
        </div>
        <div class="rodape-motores" style="background:#f8fafc; padding:6px 8px; border:1px solid #e2e8f0; border-radius:4px;">
          <b>Rastreabilidade Snapshot:</b> <code>Modo=${esc(rastreabilidadeSaneamento.mode)}</code> | <b>Atualizado em:</b> ${esc(rastreabilidadeSaneamento.updatedAt || dataHoraFormatada)} | <b>Hash SHA-256:</b> <span class="monospace-sm">${esc(rastreabilidadeSaneamento.snapshotSha256)}</span><br/>
          <b>Normas Vigentes:</b> ${esc(rastreabilidadeSaneamento.normasVigentes.join(' | '))}
        </div>
        <div class="rodape-motores">
          <b>Motores Integrados:</b> RFB RTC Regime Regular v1.0 | RFB RTC Simples Nacional v1.0 | Gerador DANFSE v1.0.0 | Motor ICMS/PR v5.0.0
        </div>
        <div class="rodape-aviso">
          Laudo emitido em estrita conformidade com a EC nº 132/2023, Lei Complementar nº 214/2025, Lei Complementar nº 227/2025, RICMS/PR e instruções normativas da Receita Federal do Brasil e Comitê Gestor do IBS. As diretrizes periciais contidas neste relatório destinam-se ao suporte de decisões contábeis e parametrização fiscal de sistemas.
        </div>
        <div class="rodape-copyright">${esc(PORTELA_COPYRIGHT)}</div>
      </div>`;

      const demoIncHtmlObj = (data.demonstrativoIncidencias ?? null) as DemonstrativoIncidenciasNfe | null;
      const criticasHtmlLista: any[] = Array.isArray(demoIncHtmlObj?.criticasEntrada) && demoIncHtmlObj.criticasEntrada.length > 0
        ? demoIncHtmlObj.criticasEntrada
        : Array.isArray(data.criticasEntrada)
        ? data.criticasEntrada
        : [];
      const criticasEntradaHtml = criticasHtmlLista.length > 0 ? (() => {
        const qtdBloq = criticasHtmlLista.filter((c) => String(c?.severidade || '').toUpperCase() === 'BLOQUEANTE').length;
        const qtdAlerta = criticasHtmlLista.filter((c) => String(c?.severidade || '').toUpperCase() === 'ALERTA').length;
        const qtdInfo = criticasHtmlLista.length - qtdBloq - qtdAlerta;
        const linhasCrit = criticasHtmlLista.map((c) => {
          const sev = String(c?.severidade || 'ALERTA').toUpperCase();
          const escopoItem = c?.nItem !== undefined && c?.nItem !== null && String(c.nItem) !== ''
            ? `${esc(String(c?.escopo || 'ITEM'))} #${esc(String(c.nItem))}`
            : esc(String(c?.escopo || 'DOCUMENTO'));
          const corSev = sev === 'BLOQUEANTE'
            ? 'color:#991b1b; background:#fef2f2; border:1px solid #dc2626;'
            : sev === 'ALERTA'
            ? 'color:#92400e; background:#fffbeb; border:1px solid #d97706;'
            : 'color:#1e3a8a; background:#eff6ff; border:1px solid #2563eb;';
          return `
          <tr>
            <td><span style="display:inline-block; padding:2px 6px; border-radius:4px; font-weight:700; font-size:0.75rem; ${corSev}">${esc(sev)}</span></td>
            <td class="monospace-sm">${escopoItem}</td>
            <td><strong>${esc(String(c?.codigo || ''))}</strong><br/>${esc(String(c?.titulo || ''))}</td>
            <td>${esc(String(c?.descricao || ''))}</td>
            <td>${esc(String(c?.impactoCreditosOuDecisao || ''))}<br/><small><strong>Ação:</strong> ${esc(String(c?.acaoRecomendada || ''))}</small></td>
            <td>${esc(String(c?.baseLegal || ''))}</td>
          </tr>`;
        }).join('');
        return `
      <div class="section" style="background:#ffffff; border:1px solid #cbd5e1; border-left:4px solid ${qtdBloq > 0 ? '#dc2626' : '#d97706'};">
        <h2>Críticas da NF-e de Entrada &amp; Riscos de Crédito</h2>
        <p style="font-size:0.85rem; color:#334155; font-variant-numeric:tabular-nums;">
          Total: <strong>${esc(String(criticasHtmlLista.length))}</strong> ·
          Bloqueantes: <strong style="color:#991b1b;">${esc(String(qtdBloq))}</strong> ·
          Alertas: <strong style="color:#92400e;">${esc(String(qtdAlerta))}</strong> ·
          Informativas: <strong style="color:#1e3a8a;">${esc(String(qtdInfo))}</strong>
        </p>
        <table class="tabela-dag">
          <thead>
            <tr>
              <th scope="col">Severidade</th>
              <th scope="col">Escopo / Item</th>
              <th scope="col">Código &amp; Título</th>
              <th scope="col">Descrição</th>
              <th scope="col">Impacto em Créditos / Ação Recomendada</th>
              <th scope="col">Base Legal</th>
            </tr>
          </thead>
          <tbody>${linhasCrit}</tbody>
        </table>
      </div>`;
      })() : '';
      const demonstrativoIncidenciasHtml = demoIncHtmlObj ? (() => {
        const rf = demoIncHtmlObj.resumoFinanceiro || ({} as any);
        const div = demoIncHtmlObj.divergenciaEmpresaAtiva;
        const guiasRows = (demoIncHtmlObj.guiasAPagar || []).map((g: any) => `
          <tr>
            <td><strong>${esc(String(g.rotuloTributo || g.tributo))}</strong></td>
            <td class="monospace-sm">${esc(String(g.cnpjObrigado || ''))}</td>
            <td>${esc(String(g.documento || ''))} · <span class="monospace-sm">${esc(String(g.codigoReceita || g.statusCodigoReceita || 'CONFERIR_PORTAL_SEFA_PR'))}</span></td>
            <td>${esc(String(g.competenciaApuracao || ''))} · Guia: <strong>${esc(String(g.vencimentoGuia || ''))}</strong>${g.vencimentoDestda ? ` · DeSTDA: ${esc(String(g.vencimentoDestda))}` : ''}</td>
            <td>${esc(String(g.declaracao || ''))}${g.foraDoDas ? ' (Fora do DAS)' : ''}</td>
            <td class="monospace-sm">${esc((g.itensAbrangidos || []).join(', '))}</td>
            <td style="text-align:right">${fmtMoeda(g.baseCalculoTotal)}</td>
            <td style="text-align:right; font-weight:700;">${fmtMoeda(g.valorPrincipalTotal)}</td>
          </tr>`).join('');
        const pendHtml = (demoIncHtmlObj.itensPendentes || []).length > 0 ? `
          <div class="alerta-box-difal" style="background:#fefce8; border-left-color:#ca8a04; color:#713f12;">
            <strong>Itens Pendentes de Enquadramento (Fora do Total a Pagar — ${esc(String(demoIncHtmlObj.itensPendentes.length))}):</strong>
            <ul class="memoria-passos">
              ${demoIncHtmlObj.itensPendentes.map((p: any) => `<li>Item #${esc(String(p.nItem))} (${esc(String(p.cProd))}) — ${esc(String(p.xProd))} · <strong>${esc(String(p.statusCalculo))}</strong> · Risco: ${fmtMoeda(p.valorRiscoEstimado)} · ${esc(String(p.motivo))}</li>`).join('')}
            </ul>
          </div>` : '';
        const itensMatRows = (demoIncHtmlObj.itens || []).map((it: any) => {
          const erp = it.parametrizacaoSaidaErp || {};
          const ref = erp.reformaSaida || {};
          return `
          <tr>
            <td class="monospace-sm">${esc(String(it.nItem))}</td>
            <td><strong>${esc(String(it.cProd))}</strong> — ${esc(String(it.xProd))}<div class="monospace-sm">XML Imutável: ${esc(String(it.ncmEntradaXml))}</div></td>
            <td style="text-align:right">${fmtMoeda(it.impostosXml?.totalDestacadoXml)}</td>
            <td style="text-align:right; font-weight:700;">${fmtMoeda(it.debitosEntrada?.totalDevidoEntradaItem)}</td>
            <td style="text-align:right">${fmtMoeda(it.destinoContabilCpc16?.totalRecuperavel)}</td>
            <td style="text-align:right">${fmtMoeda(it.destinoContabilCpc16?.cmvTotal)}<div style="font-size:0.75rem;">${fmtMoeda(it.destinoContabilCpc16?.cmvUnitario)}/un</div></td>
            <td class="monospace-sm">${esc(String(erp.cfopSaidaInternaPr || ''))} / ${esc(String(erp.cfopSaidaInterestadualB2B || ''))} / ${esc(String(erp.cfopSaidaInterestadualB2C || ''))} · ${esc(String(erp.cstCsosnSaidaInternaB2C || ''))} (B2B ${esc(String(erp.cstCsosnSaidaInternaB2B || ''))}) · ${esc(String(ref.cClassTribSaida || ''))}${erp.alertaAdrcStInterestadual ? `<div><small>${esc(String(erp.alertaAdrcStInterestadual))}</small></div>` : ''}</td>
          </tr>`;
        }).join('');
        return `
      <div class="section" style="background:#ffffff; border:1px solid #cbd5e1; border-left:4px solid #1e3a8a;">
        <h2>Demonstrativo Consolidado de Incidências, Guias a Recolher e Recuperabilidade (CPC 16)</h2>
        ${div?.divergente ? `<div class="alerta-box-difal" role="alert"><strong>Guarda de CNPJ Divergente:</strong> XML ${esc(String(demoIncHtmlObj.destinatarioXml?.cnpj || ''))} != Empresa Ativa ${esc(String(div.cnpjEmpresaAtiva || ''))}. ${esc(String(div.aviso || ''))}</div>` : ''}
        <div class="difal-metrics">
          <div class="difal-metric-card"><div class="metric-title">Impostos XML (Origem)</div><div class="metric-val">${fmtMoeda(rf.totalDestacadoXml)}</div></div>
          <div class="difal-metric-card highlight"><div class="metric-title">A Recolher Entrada (Definitivo)</div><div class="metric-val">${fmtMoeda(rf.totalDevidoEntradaDefinitivo)}</div></div>
          <div class="difal-metric-card"><div class="metric-title">Risco Pendente (Fora da Guia)</div><div class="metric-val">${fmtMoeda(rf.totalRiscoPendente)}</div></div>
          <div class="difal-metric-card"><div class="metric-title">Créditos Recuperáveis (CPC 16)</div><div class="metric-val">${fmtMoeda(rf.totalRecuperavelCpc16)}</div></div>
          <div class="difal-metric-card"><div class="metric-title">CMV Real Consolidado</div><div class="metric-val">${fmtMoeda(rf.cmvConsolidadoCpc16)}</div></div>
        </div>
        <h3>Plano de Guias e Forma de Recolhimento</h3>
        ${guiasRows ? `<table class="tabela-dag"><thead><tr><th scope="col">Tributo</th><th scope="col">CNPJ Obrigado</th><th scope="col">Guia / Cód. Receita</th><th scope="col">Comp. / Vencimentos</th><th scope="col">Declaração</th><th scope="col">Itens</th><th scope="col">Base</th><th scope="col">Valor Principal</th></tr></thead><tbody>${guiasRows}</tbody></table>` : '<p>Nenhuma guia definitiva devida na entrada.</p>'}
        ${pendHtml}
        <h3>Matriz Produto a Produto — Entrada (XML × A Recolher × Recuperável × CMV) &amp; Parametrização de Saída ERP</h3>
        <p style="font-size:0.8rem; color:#475569;">Selo de imutabilidade: a coluna <strong>Saída ERP</strong> orienta exclusivamente operações futuras e não altera o NCM/CFOP/CST/CSOSN do XML recebido.</p>
        <table class="tabela-dag"><thead><tr><th scope="col">#</th><th scope="col">Produto / NCM XML</th><th scope="col">Impostos XML</th><th scope="col">A Recolher</th><th scope="col">Recuperável</th><th scope="col">CMV Total / Unit.</th><th scope="col">Saída ERP (CFOP · CST/CSOSN · cClassTrib)</th></tr></thead><tbody>${itensMatRows}</tbody></table>
      </div>`;
      })() : '';

      const htmlContent = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
  <title>Portela Contabilidade - Laudo Pericial Fiscal</title>
  <style>
    ${PORTELA_HEADER_CSS}
    ${PORTELA_FOOTER_CSS}
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 30px; color: #1e293b; line-height: 1.5; background-color: #f8fafc; }
    .container { max-width: 1100px; margin: 0 auto; background: #ffffff; padding: 32px; border-radius: 8px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1); }
    .section { margin-bottom: 24px; padding: 20px; border-radius: 6px; }
    .empresa-section { background-color: #f8fafc; border: 1px solid #cbd5e1; border-left: 4px solid #5B7B35; }
    .parecer-tecnico { background-color: #f0f9ff; border-left: 4px solid #0284c7; }
    .parecer-conformidade { background-color: #f0fdf4; border-left: 4px solid #16a34a; }
    .dag-section { background-color: #f8fafc; border: 1px solid #cbd5e1; border-left: 4px solid #4f46e5; }
    .nfse-section { background-color: #f0fdf4; border: 1px solid #bbf7d0; border-left: 4px solid #059669; }
    .paridade-section { background-color: #fbfbfe; border: 1px solid #e0e7ff; border-left: 4px solid #6366f1; }
    .difal-section { background-color: #fff7ed; border: 1px solid #fed7aa; border-left: 4px solid #ea580c; border-radius: 6px; }
    h2 { color: #0f172a; margin-top: 0; font-size: 1.25rem; }
    h3 { color: #1e293b; font-size: 1.05rem; margin-top: 18px; margin-bottom: 8px; }
    .item-card { border: 1px solid #e2e8f0; border-radius: 6px; padding: 18px; margin-bottom: 18px; background-color: #ffffff; }
    .item-header { border-bottom: 1px solid #f1f5f9; padding-bottom: 10px; margin-bottom: 14px; }
    .item-title { font-weight: 600; font-size: 1.05rem; color: #0f172a; }
    .item-ncm { font-size: 0.875rem; color: #64748b; font-family: monospace; }
    .grid-container { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
    .tax-block { padding: 12px; border-radius: 6px; background-color: #f8fafc; border: 1px solid #e2e8f0; }
    .tax-block.icms { border-left: 4px solid #2563eb; }
    .tax-block.pis-cofins { border-left: 4px solid #d97706; }
    .tax-block.reforma { border-left: 4px solid #059669; }
    .tax-title { font-weight: 600; margin-bottom: 8px; font-size: 0.9rem; color: #334155; }
    .tax-row { display: flex; justify-content: space-between; font-size: 0.85rem; margin-bottom: 4px; }
    .tax-label { color: #64748b; }
    .tax-value { font-weight: 600; color: #0f172a; font-family: monospace; }
    .instruction { margin-top: 14px; padding: 12px; background-color: #eff6ff; border-radius: 6px; font-size: 0.875rem; border-left: 4px solid #3b82f6; }
    .difal-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin: 16px 0; }
    .difal-metric-card { background: #ffffff; padding: 12px; border-radius: 6px; border: 1px solid #fdba74; }
    .difal-metric-card.highlight { background: #ffedd5; border: 2px solid #ea580c; }
    .metric-title { font-size: 0.8rem; font-weight: 600; color: #9a3412; text-transform: uppercase; }
    .metric-val { font-size: 1.2rem; font-weight: 700; color: #7c2d12; margin-top: 4px; font-family: monospace; }
    .difal-details { margin: 14px 0; font-size: 0.875rem; color: #431407; }
    .difal-params-box { background: #ffffff; border: 1px solid #fdba74; padding: 10px 14px; border-radius: 6px; font-size: 0.82rem; color: #431407; margin: 10px 0; line-height: 1.5; }
    .memoria-item-card { background: #ffffff; border: 1px solid #fed7aa; border-radius: 6px; padding: 10px 14px; margin-bottom: 10px; font-size: 0.82rem; }
    .memoria-item-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 4px; }
    .memoria-item-fund { color: #475569; font-size: 0.78rem; margin-bottom: 4px; }
    .memoria-item-disp { color: #166534; font-size: 0.8rem; font-weight: 600; margin-bottom: 4px; }
    .memoria-passos { margin: 4px 0 0; padding-left: 18px; color: #1e293b; line-height: 1.45; }
    .alerta-box-difal { background: #fee2e2; border-left: 4px solid #ef4444; padding: 10px 14px; margin: 12px 0; border-radius: 4px; color: #991b1b; font-size: 0.85rem; }
    .tabela-difal, .tabela-dag { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 0.85rem; background: #ffffff; border-radius: 6px; overflow: hidden; }
    .tabela-difal th, .tabela-difal td, .tabela-dag th, .tabela-dag td { padding: 8px 10px; border: 1px solid #cbd5e1; }
    .tabela-difal th { background-color: #ffedd5; color: #9a3412; text-align: left; font-weight: 600; }
    .tabela-dag th { background-color: #f1f5f9; color: #334155; text-align: left; font-weight: 600; }
    .dag-meta { font-size: 0.85rem; color: #475569; margin-bottom: 12px; }
    .rtc-status-strip { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; background: #ffffff; padding: 10px 14px; border-radius: 6px; border: 1px solid #cbd5e1; margin-bottom: 14px; font-size: 0.85rem; }
    .tag-conforme { background-color: #dcfce7; color: #166534; padding: 2px 8px; border-radius: 4px; font-weight: 600; font-size: 0.78rem; }
    .tag-divergente { background-color: #fee2e2; color: #991b1b; padding: 2px 8px; border-radius: 4px; font-weight: 600; font-size: 0.78rem; }
    .tag-alerta { background-color: #fef3c7; color: #92400e; padding: 2px 8px; border-radius: 4px; font-weight: 600; font-size: 0.78rem; }
    .tag-versao { background-color: #e0e7ff; color: #3730a3; padding: 2px 6px; border-radius: 4px; font-family: monospace; font-size: 0.8rem; }
    .metricas-rtc-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin-bottom: 16px; }
    .metrica-rtc-card { background: #ffffff; padding: 10px; border-radius: 6px; border: 1px solid #e2e8f0; }
    .metrica-rtc-card.highlight { background: #e0e7ff; border: 1px solid #818cf8; }
    .m-label { font-size: 0.75rem; color: #64748b; font-weight: 600; text-transform: uppercase; }
    .m-val { font-size: 1.1rem; font-weight: 700; color: #0f172a; margin-top: 3px; font-family: monospace; }
    .parecer-regime-box { margin-top: 14px; padding: 12px; background: #ecfdf5; border-radius: 6px; border: 1px solid #a7f3d0; font-size: 0.875rem; color: #065f46; }
    .paridade-strip { padding: 10px 14px; border-radius: 6px; font-size: 0.85rem; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; }
    .paridade-ok { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
    .paridade-alerta { background: #fef3c7; color: #92400e; border: 1px solid #fde68a; }
    .cib-highlight { background: #ecfeff; border: 1px solid #a5f3fc; padding: 10px 14px; border-radius: 6px; margin-bottom: 14px; font-size: 0.85rem; color: #155e75; }
    .cib-title { font-weight: 600; display: block; margin-bottom: 4px; }
    .servico-box { background: #ffffff; padding: 12px; border-radius: 6px; border: 1px solid #e2e8f0; margin-bottom: 14px; font-size: 0.875rem; }
    .retencoes-box, .reforma-box { background: #ffffff; padding: 12px; border-radius: 6px; border: 1px solid #e2e8f0; margin-bottom: 14px; }
    .retencoes-title { font-size: 0.85rem; font-weight: 600; color: #334155; margin-bottom: 8px; text-transform: uppercase; }
    .retencoes-grid, .reforma-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; font-size: 0.85rem; font-family: monospace; }
    .credito-nfse-box { margin-top: 10px; padding: 10px; background: #f8fafc; border-radius: 6px; border: 1px solid #e2e8f0; font-size: 0.825rem; font-family: sans-serif; }
    .conciliacao-box { background: #eff6ff; border: 1px solid #bfdbfe; padding: 10px 14px; border-radius: 6px; font-size: 0.85rem; color: #1e40af; margin-bottom: 14px; }
    .alertas-container { margin-top: 14px; }
    .alerta-item { padding: 10px 12px; border-radius: 6px; margin-bottom: 8px; font-size: 0.825rem; border-left: 4px solid transparent; }
    .badge-critico { background: #fee2e2; border-left-color: #ef4444; color: #7f1d1d; }
    .badge-atencao { background: #fef3c7; border-left-color: #f59e0b; color: #78350f; }
    .badge-info { background: #f1f5f9; border-left-color: #64748b; color: #334155; }
    .alerta-head { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
    .alerta-badge { font-weight: bold; font-size: 0.75rem; }
    .alerta-detalhe { margin-bottom: 2px; }
    .alerta-base { font-size: 0.75rem; color: #475569; }
    .monospace-sm { font-family: monospace; font-size: 0.8rem; }
    .rodape-tecnico { margin-top: 36px; padding-top: 20px; border-top: 2px solid #e2e8f0; font-size: 0.8rem; color: #475569; }
    .rodape-linha { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
    .rodape-motores { margin-bottom: 8px; font-size: 0.78rem; color: #475569; }
    .rodape-aviso { font-size: 0.72rem; line-height: 1.4; color: #475569; text-align: justify; }
    .rodape-copyright { margin-top: 10px; font-size: 0.76rem; font-weight: 600; color: #334155; text-align: center; }
    @media print {
      body { margin: 0; background: #ffffff; }
      .container { max-width: none; box-shadow: none; padding: 12px; }
      .section, .rel-custos-st-anterior, .memoria-item-card, .tabela-dag tr, .tabela-difal tr { break-inside: avoid; page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="container">
    ${headerPortelaHtml}
    ${empresaSectionHtml}
    ${pareceresHtml}
    ${nfseHtml}
    ${dagHtml}
    ${paridadeHtml}
    ${difalHtml}
    ${demonstrativoIncidenciasHtml}
    ${criticasEntradaHtml}
    ${cpc16Html}
    ${saneamentoHtml}
    ${secaoItensHtml}
    ${rodapeTecnicoHtml}
  </div>
</body>
</html>`;

      return new NextResponse(htmlContent, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
          'Content-Disposition': 'attachment; filename="relatorio_executivo.html"',
          ...fiscalHeaders,
        },
      });
    }

    // ------------------------------------------------------------------------
    // GERAÇÃO DO LAUDO EM FORMATO TXT
    // ------------------------------------------------------------------------
    let txtContent = `# Portela Contabilidade - Laudo Pericial de Auditoria Fiscal\n`;
    txtContent += `Data da geração: ${dataHoraFormatada}\n`;
    txtContent += `Plataforma: MargemReal Portela ${PORTELA_VERSION}\n`;
    txtContent += `Contexto Temporal: ${formatarSeloContextoTemporal(contextoTemporal)}\n`;
    txtContent += `Hash de Integridade SHA-256: ${sha256Calculado}\n`;
    txtContent += `================================================================================\n\n`;

    if (!nfse && (empresaNome || empresaCnpj || emitenteNome || emitenteCnpj || empresaRegime || finalidadeOp)) {
      txtContent += `[IDENTIFICAÇÃO DA EMPRESA E DOCUMENTO]\n`;
      if (divergenciaCnpj) {
        txtContent += `[ALERTA DE DIVERGÊNCIA DE CNPJ] Destinatário XML: ${divergenciaCnpj.cnpjDestinatarioXml}${divergenciaCnpj.razaoSocialDestinatarioXml ? ` (${divergenciaCnpj.razaoSocialDestinatarioXml})` : ''} != Empresa Ativa no Seletor: ${divergenciaCnpj.cnpjEmpresaAtiva}${divergenciaCnpj.razaoSocialEmpresaAtiva ? ` (${divergenciaCnpj.razaoSocialEmpresaAtiva})` : ''}. ${divergenciaCnpj.mensagem}\n`;
      }
      if (empresaNome || empresaCnpj) {
        txtContent += `- Destinatário do Documento (XML): ${empresaNome || 'N/A'} (CNPJ/CPF: ${empresaCnpj || 'N/A'})${empresaUf ? ` | UF: ${empresaUf}` : ''}\n`;
      }
      if (empresaRegime) {
        txtContent += `- Regime Tributário (Simulado / Empresa Ativa): ${empresaRegime}\n`;
      }
      if (emitenteNome || emitenteCnpj) {
        txtContent += `- Emitente / Fornecedor: ${emitenteNome || 'N/A'} (CNPJ/CPF: ${emitenteCnpj || 'N/A'})${emitenteUf ? ` | UF: ${emitenteUf}` : ''}\n`;
      }
      if (data.retirada?.uf) {
        txtContent += `- UF Retirada: ${data.retirada.uf}${data.retirada.divergenteEmitenteUf ? ` (DIVERGENTE — ${data.retirada.alertaUfDivergente || 'verificar protocolo ST'})` : ' (Igual ao emitente)'}\n`;
      }
      if (finalidadeOp) {
        txtContent += `- Finalidade da Operação: ${finalidadeOp}\n`;
      }
      if (protocolosRevogadosRel.length > 0) {
        txtContent += `- Protocolos Revogados: ${protocolosRevogadosRel.join(' | ')}${statusPrazoRel ? ` | Status Prazo: ${statusPrazoRel}` : ''}\n`;
      }
      if (itensPendentesAnexoIXRel.length > 0) {
        txtContent += `- PENDENTE_CONFERENCIA_ANEXO_IX: ${itensPendentesAnexoIXRel.length} item(ns) | Risco ST estimado: ${fmtMoeda(valorRiscoStTotalRel)}${segmentosConflitantesRel.length > 0 ? ` | Segmentos: ${segmentosConflitantesRel.join(', ')}` : ''}\n`;
      }
      if (qtdStIndevidaRel > 0) {
        txtContent += `- ST Retida Indevidamente: ${qtdStIndevidaRel} item(ns) com risco de bitributação em NCM excluído no PR.\n`;
      }
      if (cBenefsRel.length > 0) {
        txtContent += `- cBenef Declarado no XML: ${cBenefsRel.join(', ')}\n`;
      }
      for (const al of alertasOperacionaisRel) {
        txtContent += `- [ALERTA ${al.origem}] ${al.titulo}: ${al.detalhe}\n`;
      }
      txtContent += `\n`;
    }

    if (data.parecerTecnicoXml) {
      txtContent += `## Parecer Técnico do Documento\n`;
      txtContent += `${data.parecerTecnicoXml}\n\n`;
    }

    if (data.parecerConformidade) {
      txtContent += `## Parecer Breve de Conformidade e Créditos\n`;
      txtContent += `${data.parecerConformidade}\n\n`;
    }

    // Seção NFS-e / DPS Nacional TXT
    if (nfse && nfse.extracao) {
      const ext = nfse.extracao;
      const ident = ext.identificacao || {};
      const prest = ext.prestador || {};
      const tom = ext.tomador || {};
      const serv = ext.servico || {};
      const val = ext.valores || {};
      const ref = ext.reformaTributaria;
      const cred = nfse.creditosTomador;

      txtContent += `## Auditoria Pericial de NFS-e / DPS Padrão Nacional (LC 214/2025)\n`;
      txtContent += `Documento: ${ext.tipoDocumento || 'NFS-e'} | Número: ${ident.nNFSe || ident.nDPS || 'S/N'} | Série: ${ident.serie || '1'}\n`;
      txtContent += `Chave / ID: ${ident.chNFSe || ident.idDps || 'N/A'}\n`;
      txtContent += `Emissão: ${ident.dhEmi || ''} | Competência: ${ident.dCompet || ''}\n`;
      txtContent += `Prestador: ${prest.xNome || 'N/A'} (CNPJ/CPF: ${prest.cnpj || prest.cpf || 'N/A'})\n`;
      txtContent += `Tomador: ${tom.xNome || 'N/A'} (CNPJ/CPF: ${tom.cnpj || tom.cpf || 'N/A'})\n`;
      txtContent += `Serviço: [${serv.cTribNac || 'S/C'}] ${serv.cNBS ? `(NBS ${serv.cNBS})` : ''} - ${serv.xDescServ || 'Sem descrição'}\n`;
      txtContent += `Valor dos Serviços: ${fmtMoeda(val.vServ)} | Valor Líquido: ${fmtMoeda(val.vLiq)}\n`;

      if (ref?.cib) {
        txtContent += `\n[CIB - CADASTRO IMOBILIÁRIO BRASILEIRO]\n`;
        txtContent += `CIB: ${ref.cib} | Inscrição Imobiliária: ${ref.inscImobFisc || 'N/A'}\n`;
      }

      txtContent += `\n[RETENÇÕES NA FONTE]\n`;
      txtContent += `- IRRF: ${fmtMoeda(val.vRetIRRF)} | CSLL: ${fmtMoeda(val.vRetCSLL)}\n`;
      txtContent += `- PIS: ${fmtMoeda(val.vPIS)} | COFINS: ${fmtMoeda(val.vCOFINS)} | ISSQN: ${fmtMoeda(val.vISSQN)}\n`;

      txtContent += `\n[REFORMA TRIBUTÁRIA IBS / CBS]\n`;
      txtContent += `- IBS Estadual: ${fmtMoeda(ref?.vIBSUF)} (${fmtPct(ref?.pIBSUF)})\n`;
      txtContent += `- IBS Municipal: ${fmtMoeda(ref?.vIBSMun)} (${fmtPct(ref?.pIBSMun)})\n`;
      txtContent += `- CBS Federal: ${fmtMoeda(ref?.vCBS)} (${fmtPct(ref?.pCBS)})\n`;

      if (cred) {
        txtContent += `\n[CRÉDITOS DO TOMADOR]\n`;
        txtContent += `- PIS/COFINS (Lucro Real): ${cred.pisCofinsLucroReal.admitido ? `Admitido (${fmtMoeda(cred.pisCofinsLucroReal.valorPis + cred.pisCofinsLucroReal.valorCofins)})` : 'Não admitido'}\n`;
        txtContent += `- IBS/CBS: ${cred.ibsCbsReforma.admitido ? `Admitido (${fmtMoeda(cred.ibsCbsReforma.valorIbs + cred.ibsCbsReforma.valorCbs)})` : 'Vedado'} [Status: ${cred.ibsCbsReforma.statusExtincao}]\n`;
      }

      if (nfse.alertas && nfse.alertas.length > 0) {
        txtContent += `\n[ALERTAS DE CONFORMIDADE DA NFS-E]\n`;
        nfse.alertas.forEach((a: any) => {
          txtContent += `* [${a.severidade}] ${a.titulo || a.codigo}: ${a.detalhe}\n`;
        });
      }
      txtContent += `\n--------------------------------------------------------------------------------\n\n`;
    }

    // Seção Orquestrador Fiscal DAG TXT
    if (dag && dag.etapas) {
      const etapas = dag.etapas;
      const rtc = etapas.rtc || {};
      const creditos = etapas.creditos || {};
      const camadas = creditos.camadas || {};
      const custos = etapas.custosEPrecificacao || {};
      const comparativo = custos.comparativoRegimes || {};

      txtContent += `## Orquestrador Fiscal DAG — Execução Canônica em 6 Etapas\n`;
      txtContent += `Chave NF-e: ${dag.chaveAcesso || 'N/A'}\n`;
      txtContent += `Motor RTC: ${rtc.motorRtcUtilizado || 'N/A'} (${rtc.origemCalculoRtc || 'N/A'}) | Latência: ${rtc.duracaoRtcMs ?? 0}ms\n`;
      txtContent += `Status Validação XML: ${rtc.validacaoXml?.status || 'N/A'}\n\n`;

      txtContent += `[TOTAIS RTC REFORMA TRIBUTÁRIA]\n`;
      txtContent += `- IBS UF: ${fmtMoeda(rtc.totaisRtc?.vIbsUf)} | IBS Mun: ${fmtMoeda(rtc.totaisRtc?.vIbsMun)}\n`;
      txtContent += `- CBS: ${fmtMoeda(rtc.totaisRtc?.vCbs)} | IS: ${fmtMoeda(rtc.totaisRtc?.vIs)} | Total IVA: ${fmtMoeda(rtc.totaisRtc?.vIvaTotal)}\n\n`;

      txtContent += `[CLASSIFICAÇÃO TRIPARTIDA DE CRÉDITOS]\n`;
      txtContent += `Tributo      | Destacado XML | Admitido Regra | Efetivado Custo\n`;
      txtContent += `---------------------------------------------------------------\n`;
      const dXml = camadas.totalDestacadoXml || {};
      const dReg = camadas.totalCreditoAdmitidoRegra || {};
      const dEfe = camadas.totalCreditoEfetivadoCusto || {};
      ['icms', 'pis', 'cofins', 'ipi', 'ibs', 'cbs', 'total'].forEach(k => {
        const nome = k.toUpperCase().padEnd(12, ' ');
        const vX = fmtMoeda(dXml[k]).padStart(13, ' ');
        const vR = fmtMoeda(dReg[k]).padStart(14, ' ');
        const vE = fmtMoeda(dEfe[k]).padStart(15, ' ');
        txtContent += `${nome} | ${vX} | ${vR} | ${vE}\n`;
      });

      if (creditos.retidoAguardandoExtincaoIbsCbs?.total > 0) {
        txtContent += `\n* ALERTA SPLIT PAYMENT: ${fmtMoeda(creditos.retidoAguardandoExtincaoIbsCbs.total)} retido aguardando liquidação financeira.\n`;
      }

      txtContent += `\n[COMPARATIVO DOS 4 REGIMES TRIBUTÁRIOS]\n`;
      const regimesKeys: Array<'SIMPLES_TRADICIONAL' | 'SIMPLES_HIBRIDO_2027' | 'LUCRO_PRESUMIDO' | 'LUCRO_REAL'> = [
        'SIMPLES_TRADICIONAL',
        'SIMPLES_HIBRIDO_2027',
        'LUCRO_PRESUMIDO',
        'LUCRO_REAL',
      ];
      regimesKeys.forEach(k => {
        const c = comparativo[k];
        if (c) {
          txtContent += `- ${c.nomeExibicao}${c.melhorCenario ? ' [MELHOR CENÁRIO]' : ''}:\n`;
          txtContent += `  CMV Líquido: ${fmtMoeda(c.cmvLiquidoTotal)} | Créditos: ${fmtMoeda(c.creditosAproveitados)} | Preço Sugerido: ${fmtMoeda(c.precoVendaSugerido)}\n`;
          txtContent += `  Margem Líq: ${fmtPct(c.margemLiquidaPct)} | Carga Efetiva: ${fmtPct(c.cargaTributariaEfetivaPct)}\n`;
        }
      });

      txtContent += `\n--------------------------------------------------------------------------------\n\n`;
    }

    // Seção Paridade TXT
    if (paridade) {
      txtContent += `## Auditoria de Paridade: Motor RFB vs. Motor Local Portela\n`;
      txtContent += `Status: ${paridade.paridadeTotal ? 'PARIDADE TOTAL (Zero Divergência)' : `DIVERGÊNCIAS DETECTADAS (${paridade.qtdDivergencias})`}\n`;
      txtContent += `Itens Comparados: ${paridade.qtdItensComparados} | Maior Desvio: R$ ${paridade.maiorDesvioAbsoluto || '0,00'}\n`;
      if (paridade.divergencias && paridade.divergencias.length > 0) {
        paridade.divergencias.forEach((d: any) => {
          txtContent += `* Item ${d.numeroItem} - ${d.campo}: RFB ${fmtMoeda(d.valorOficialRfb)} vs Local ${fmtMoeda(d.valorLocal)} (Dif: ${fmtMoeda(d.diferencaAbsoluta)}) [${d.causaProvavel}]\n`;
        });
      }
      txtContent += `\n--------------------------------------------------------------------------------\n\n`;
    }

    // Seção DIFAL / FECOP / Antecipação PR TXT (SSOT + Demonstrativo Produto a Produto + Memória Passo a Passo)
    if (resumoDifal || demoDifal || itensDifalLista.length > 0) {
      txtContent += `## Apuração de DIFAL, FECOP & Antecipação Tributária (RICMS/PR) — Demonstrativo Produto a Produto e Memória de Cálculo\n`;
      if (paramsPr) {
        txtContent += `[PARÂMETROS APLICADOS]\n`;
        txtContent += `- CRT Destinatário: ${paramsPr.crtDestinatario ?? 'N/D'} (${paramsPr.perfilContribuinte ?? 'N/D'})\n`;
        txtContent += `- Destinação Predominante: ${paramsPr.destinacaoPredominante ?? 'comercializacao'}\n`;
        txtContent += `- CAD/ICMS-PR: ${paramsPr.inscritoCadIcmsPr === false ? 'Não Inscrito (GNRE)' : 'Inscrito Ativo'}\n`;
        txtContent += `- Consulta SEFA/PR nº 48/2026 (IBS/CBS/IS na BC): ${paramsPr.incluirIbsCbsBcIcms ? 'SIM (Incluso)' : 'NÃO (Excluído)'}\n`;
        txtContent += `- Diferimento Parcial Art. 16 (Anexo VIII): ${paramsPr.aplicarDiferimentoParcialArt16 ? 'SIM (Carga 12% -> dif. 8%)' : 'NÃO (Alíq. cheia ex. 19,5% -> dif. 15,5%)'}\n\n`;
      }
      txtContent += `[RESUMO CONSOLIDADO]\n`;
      txtContent += `- 1. DIFAL Base Dupla (Consumo/Ativo): ${fmtMoeda(totDifalConsAtivo)}\n`;
      txtContent += `- 2. FECOP 2% (Lei 18.573/2015 / Anexo XII): ${fmtMoeda(totFecopPr)}\n`;
      txtContent += `- 3. Antecipação Tributária Art. 16 (4% Revenda/Ind.): ${fmtMoeda(totAntec16Pr)}\n`;
      txtContent += `- 4. ICMS-ST Entrada (Art. 11 Anexo IX): ${fmtMoeda(totIcmsStEntradaPr)}\n`;
      txtContent += `- 5. Total Débito Estadual / Caixa: ${fmtMoeda(totGeralPr)}\n`;
      txtContent += `- Itens Tributados: ${qtdTributadosPr} / ${qtdAnalisadosPr}\n`;
      const obriTxtRaw = (resumoDifal?.obrigacoesAcessorias || [])
        .filter((o: string) => !(ehSimplesPrRel && /\bE111\b|EFD-ICMS\/IPI/i.test(o)));
      txtContent += `- Guias: ${demoDifal?.prazoRecolhimento?.guia || resumoDifal?.guiasNecessarias?.join(', ') || 'Nenhuma'}\n`;
      txtContent += `- Obrigações: ${obriTxtRaw.length > 0 ? obriTxtRaw.join('; ') : (ehSimplesPrRel ? 'DeSTDA / GR-PR (Simples Nacional — dispensado de EFD)' : 'Nenhuma')}\n`;
      txtContent += `- Prazo Principal: ${demoDifal?.prazoRecolhimento ? `${demoDifal.prazoRecolhimento.dataVencimentoFormatada} (${demoDifal.prazoRecolhimento.regraPrazo})` : (resumoDifal?.prazoPrincipal || 'N/A')}\n\n`;

      if (itensDifalLista.length > 0) {
        txtContent += `[DEMONSTRATIVO PRODUTO A PRODUTO E MEMÓRIA DE CÁLCULO]\n`;
        itensDifalLista.forEach((it, idx) => {
          const baseTxt = it.exigeRecolhimento
            ? Number(it.baseCalculoTributo ?? (it.baseDupla > 0 ? it.baseDupla : it.vOperacao) ?? 0)
            : Number(it.vOperacao ?? 0);
          const aliqEfetTxt = Number(it.aliqInternaEfetiva ?? it.aliqIntraPR ?? 0);
          const statusTxt = it.statusRotulo || (it.exigeRecolhimento ? 'Tributado' : 'Dispensado');
          const mvaTipoTxt = String(it.mvaAplicadaTipo || '');
          const mvaValTxt =
            mvaTipoTxt === 'ORIGINAL'
              ? Number(it.mvaOriginalPct ?? 0)
              : Number(it.mvaAjustadaPct ?? it.mvaOriginalPct ?? 0);
          const mvaTxt =
            mvaValTxt > 0
              ? `${fmtPct(mvaValTxt, 2)} (${mvaTipoTxt === 'ORIGINAL' ? 'Original' : 'Ajustada'})`
              : 'N/A';
          txtContent += `- Item #${it.nItem ?? idx + 1} (${it.cProd || 'S/N'}) ${it.xProd || 'Mercadoria'} | NCM ${it.NCM || it.ncm || '—'} | CFOP ${it.CFOP || '—'}${it.cfopEntrada && it.cfopEntrada !== it.CFOP ? ` -> ${it.cfopEntrada}` : ''} / CST ${it.cstIcms || it.csosn || '—'} | Destinação: ${it.destinacao || 'Padrão'}\n`;
          txtContent += `  Status: ${statusTxt} | Base Cálculo: ${fmtMoeda(baseTxt)} | Inter: ${fmtPct(it.aliqInter, 1)} | Interna Efet.: ${fmtPct(aliqEfetTxt, 1)} | FECOP: ${fmtPct(it.fecop, 1)} | MVA: ${mvaTxt} | BC-ST: ${fmtMoeda(it.baseCalculoSt ?? 0)}\n`;
          txtContent += `  DIFAL Cons./Ativo: ${fmtMoeda(it.valorDifalPrincipal)} | Antec. Art. 16: ${fmtMoeda(it.valorAntecipacaoArt16)} | ICMS-ST Entrada: ${fmtMoeda(it.valorIcmsStEntrada ?? 0)} | FECOP: ${fmtMoeda(it.valorFecop)} | Total Estadual: ${fmtMoeda(it.valorTotalEstadual ?? it.valorDifalTotal)}\n`;
          txtContent += `  Fundamentação: ${it.fundamento || 'RICMS/PR (Decreto nº 7.871/2017)'}\n`;
          if (!it.exigeRecolhimento && it.motivoDispensa) {
            txtContent += `  Motivo da Dispensa: ${it.motivoDispensa}\n`;
          }
          if (Array.isArray(it.memoriaCalculo) && it.memoriaCalculo.length > 0) {
            it.memoriaCalculo.forEach((passo: string, pIdx: number) => {
              txtContent += `    [${pIdx + 1}] ${passo}\n`;
            });
          }
        });
        txtContent += `SOMATÓRIO CONSOLIDADO: Base ${fmtMoeda(totBaseDifalPr)} | DIFAL Cons./Ativo ${fmtMoeda(totDifalConsAtivo)} | Antec. Art. 16 ${fmtMoeda(totAntec16Pr)} | BC-ST ${fmtMoeda(totBaseStEntradaPr)} | ICMS-ST Entrada ${fmtMoeda(totIcmsStEntradaPr)} | FECOP ${fmtMoeda(totFecopPr)} | Total Estadual ${fmtMoeda(totGeralPr)}\n\n`;
      }
    }

    const demoIncTxt = (data.demonstrativoIncidencias ?? null) as DemonstrativoIncidenciasNfe | null;
    if (demoIncTxt) {
      const rfT = demoIncTxt.resumoFinanceiro || ({} as any);
      txtContent += `## Demonstrativo Consolidado de Incidências, Guias e Saída ERP (4 Pilares)\n`;
      txtContent += `[RESUMO FINANCEIRO]\n`;
      txtContent += `- Impostos no XML (Origem): ${fmtMoeda(rfT.totalDestacadoXml)} (ST Retida XML: ${fmtMoeda(rfT.totalStRetidoXml)})\n`;
      txtContent += `- A Recolher na Entrada (Definitivo): ${fmtMoeda(rfT.totalDevidoEntradaDefinitivo)}\n`;
      txtContent += `- Risco Pendente (Fora da Guia): ${fmtMoeda(rfT.totalRiscoPendente)}\n`;
      txtContent += `- Créditos Recuperáveis (CPC 16): ${fmtMoeda(rfT.totalRecuperavelCpc16)}\n`;
      txtContent += `- CMV Real Consolidado (CPC 16): ${fmtMoeda(rfT.cmvConsolidadoCpc16)}\n`;
      if (demoIncTxt.divergenciaEmpresaAtiva?.divergente) {
        txtContent += `[ALERTA CNPJ DIVERGENTE] XML=${sanitizarLinhaTxt(demoIncTxt.destinatarioXml?.cnpj)} != Empresa Ativa=${sanitizarLinhaTxt(demoIncTxt.divergenciaEmpresaAtiva.cnpjEmpresaAtiva)} (${sanitizarLinhaTxt(demoIncTxt.divergenciaEmpresaAtiva.aviso)})\n`;
      }
      txtContent += `\n[PLANO DE GUIAS E FORMA DE RECOLHIMENTO]\n`;
      if (!demoIncTxt.guiasAPagar?.length) {
        txtContent += `- Nenhuma guia definitiva devida na entrada.\n`;
      } else {
        for (const g of demoIncTxt.guiasAPagar) {
          txtContent += `- ${sanitizarLinhaTxt(g.rotuloTributo)} | CNPJ Obrigado: ${sanitizarLinhaTxt(g.cnpjObrigado)} | Guia: ${sanitizarLinhaTxt(g.documento)} (${sanitizarLinhaTxt(g.codigoReceita || g.statusCodigoReceita)}) | Comp.: ${sanitizarLinhaTxt(g.competenciaApuracao)} | Venc. Guia: ${sanitizarLinhaTxt(g.vencimentoGuia)}${g.vencimentoDestda ? ` | Venc. DeSTDA: ${sanitizarLinhaTxt(g.vencimentoDestda)}` : ''} | Decl.: ${sanitizarLinhaTxt(g.declaracao)} | Itens: ${sanitizarLinhaTxt((g.itensAbrangidos || []).join(','))} | Valor: ${fmtMoeda(g.valorPrincipalTotal)}\n`;
        }
      }
      if (demoIncTxt.itensPendentes?.length) {
        txtContent += `\n[ITENS PENDENTES / RISCO — FORA DAS GUIAS]\n`;
        for (const p of demoIncTxt.itensPendentes) {
          txtContent += `- Item #${sanitizarLinhaTxt(p.nItem)} (${sanitizarLinhaTxt(p.cProd)}) ${sanitizarLinhaTxt(p.xProd)} | ${sanitizarLinhaTxt(p.statusCalculo)} | Risco: ${fmtMoeda(p.valorRiscoEstimado)} | ${sanitizarLinhaTxt(p.motivo)}\n`;
        }
      }
      txtContent += `\n[DETALHAMENTO PRODUTO A PRODUTO — 4 PILARES + SAÍDA ERP]\n`;
      for (const it of demoIncTxt.itens || []) {
        const erp = it.parametrizacaoSaidaErp || ({} as any);
        const ref = erp.reformaSaida || ({} as any);
        txtContent += `- Item #${sanitizarLinhaTxt(it.nItem)} (${sanitizarLinhaTxt(it.cProd)}) ${sanitizarLinhaTxt(it.xProd)} | NCM XML (Imutável): ${sanitizarLinhaTxt(it.ncmEntradaXml)}\n`;
        txtContent += `  XML: ${fmtMoeda(it.impostosXml?.totalDestacadoXml)} (ST Ret.: ${fmtMoeda(it.impostosXml?.vIcmsStRetido)}) | A Recolher: ${fmtMoeda(it.debitosEntrada?.totalDevidoEntradaItem)} | Recup.: ${fmtMoeda(it.destinoContabilCpc16?.totalRecuperavel)} | CMV: ${fmtMoeda(it.destinoContabilCpc16?.cmvTotal)} (${fmtMoeda(it.destinoContabilCpc16?.cmvUnitario)}/un)\n`;
        txtContent += `  SAÍDA ERP: NCM ${sanitizarLinhaTxt(erp.ncmSaida)} | CEST ${sanitizarLinhaTxt(erp.cestSaida || '-')} | CFOP ${sanitizarLinhaTxt(erp.cfopSaidaInternaPr)}/${sanitizarLinhaTxt(erp.cfopSaidaInterestadualB2B)}/${sanitizarLinhaTxt(erp.cfopSaidaInterestadualB2C)} | CST/CSOSN ${sanitizarLinhaTxt(erp.cstCsosnSaidaInternaB2C)} (B2B ${sanitizarLinhaTxt(erp.cstCsosnSaidaInternaB2B)}) | cBenef ${sanitizarLinhaTxt(erp.cBenefSaidaPr || '-')} | IBS/CBS ${sanitizarLinhaTxt(ref.cstIbsCbsSaida)}/${sanitizarLinhaTxt(ref.cClassTribSaida)} | PGDAS-D: ${sanitizarLinhaTxt(erp.segregacaoPgdasD)}${erp.alertaAdrcStInterestadual ? ` | ${sanitizarLinhaTxt(erp.alertaAdrcStInterestadual)}` : ''}\n`;
      }
      txtContent += `\n--------------------------------------------------------------------------------\n\n`;
    }

    const criticasTxtLista: any[] = Array.isArray(demoIncTxt?.criticasEntrada) && demoIncTxt.criticasEntrada.length > 0
      ? demoIncTxt.criticasEntrada
      : Array.isArray(data.criticasEntrada)
      ? data.criticasEntrada
      : [];
    if (criticasTxtLista.length > 0) {
      const qtdBloqT = criticasTxtLista.filter((c) => String(c?.severidade || '').toUpperCase() === 'BLOQUEANTE').length;
      const qtdAlertaT = criticasTxtLista.filter((c) => String(c?.severidade || '').toUpperCase() === 'ALERTA').length;
      const qtdInfoT = criticasTxtLista.length - qtdBloqT - qtdAlertaT;
      txtContent += `[CRÍTICAS DA NF-E DE ENTRADA & RISCOS DE CRÉDITO]\n`;
      txtContent += `Total: ${criticasTxtLista.length} | Bloqueantes: ${qtdBloqT} | Alertas: ${qtdAlertaT} | Informativas: ${qtdInfoT}\n`;
      for (const c of criticasTxtLista) {
        const sevT = sanitizarLinhaTxt(c?.severidade || 'ALERTA');
        const escopoT = c?.nItem !== undefined && c?.nItem !== null && String(c.nItem) !== ''
          ? `${sanitizarLinhaTxt(c?.escopo || 'ITEM')} #${sanitizarLinhaTxt(c.nItem)}`
          : sanitizarLinhaTxt(c?.escopo || 'DOCUMENTO');
        txtContent += `- [${sevT}] (${escopoT}) ${sanitizarLinhaTxt(c?.codigo)} - ${sanitizarLinhaTxt(c?.titulo)}\n`;
        txtContent += `  Descrição: ${sanitizarLinhaTxt(c?.descricao)}\n`;
        txtContent += `  Impacto: ${sanitizarLinhaTxt(c?.impactoCreditosOuDecisao)} | Ação: ${sanitizarLinhaTxt(c?.acaoRecomendada)}\n`;
        txtContent += `  Base Legal: ${sanitizarLinhaTxt(c?.baseLegal)}\n`;
      }
      txtContent += `\n--------------------------------------------------------------------------------\n\n`;
    }

    // Seção CPC 16 (R1) + CT-e FOB TXT
    if (Array.isArray(data.itensAuditados) && data.itensAuditados.length > 0) {
      txtContent += `## Segregação de Custos CPC 16 (R1) e Rateio CT-e FOB por Item\n\n`;
      if (data.cteFobResumo) {
        const cr = data.cteFobResumo as any;
        txtContent += `- CT-e FOB Nº ${cr.numero || 's/n'} (Chave ${cr.chaveAcesso || 'N/A'}) | Prestação: ${fmtMoeda(cr.vTPrest)} | Status: ${cr.aplicado ? 'Aplicado' : (cr.motivoBloqueio || 'Bloqueado')}\n\n`;
      }
      data.itensAuditados.forEach((aud: any, idx: number) => {
        const cp = aud?.custoCpc16 || {};
        const freteNfe = Number(cp.freteNfe || 0) + Number(cp.seguroNfe || 0) + Number(cp.outrasDespesasNfe || 0);
        txtContent += `- Item ${idx + 1}: ${aud?.cProd || 'S/N'} - ${aud?.xProd || 'Produto'} (NCM ${aud?.ncm || '—'})\n`;
        txtContent += `  vProd Líq: ${fmtMoeda(cp.valorProdutoLiquido)} | Frete NF-e: ${fmtMoeda(freteNfe)} | Frete CT-e FOB: ${fmtMoeda(cp.freteCteFob)}\n`;
        txtContent += `  Trib. Não Recup.: +${fmtMoeda(cp.tributosNaoRecuperaveis?.total)} | Créditos Recup.: -${fmtMoeda(cp.creditosRecuperaveis?.total)} | CMV Líq. Unit.: ${fmtMoeda(cp.cmvLiquidoUnitario)}\n`;
      });
      if (data.totaisCpc16) {
        const tc = data.totaisCpc16 as any;
        txtContent += `- CMV Líquido Consolidado da Nota: ${fmtMoeda(tc.cmvLiquidoTotal)} (CT-e FOB: ${fmtMoeda(tc.freteCteFobTotal)})\n`;
      }
      const mapLegTxtNItem = new Map<string, any>();
      const mapLegTxtCProd = new Map<string, any>();
      for (const leg of Array.isArray(data.itens) ? (data.itens as any[]) : []) {
        const kNum = leg?.nItem ?? leg?.index;
        if (kNum !== undefined && kNum !== null) mapLegTxtNItem.set(String(kNum), leg);
        if (leg?.cProd) mapLegTxtCProd.set(String(leg.cProd).trim(), leg);
      }
      const extrairNumStTxt = (...vals: unknown[]): number => {
        for (const v of vals) {
          if (v === 0) return 0;
          const n = typeof v === 'number' ? v : Number(v);
          if (Number.isFinite(n) && n > 0) return n;
        }
        return 0;
      };
      const itensStAntTxt = (data.itensAuditados as any[])
        .map((aud: any, idx: number) => {
          const nItemRaw = aud?.nItem ?? aud?.index ?? idx + 1;
          const cProdRaw = String(aud?.cProd || '').trim();
          const itemLeg =
            mapLegTxtNItem.get(String(nItemRaw)) ??
            (cProdRaw ? mapLegTxtCProd.get(cProdRaw) : undefined);
          const vBcStRet = extrairNumStTxt(
            aud?.vBcStRet,
            aud?.vBCSTRet,
            aud?.custoCpc16?.vBcStRet,
            aud?.rawItem?.vBCSTRet,
            aud?.rawItem?.tributos?.vBCSTRet,
            itemLeg?.vBcStRet,
            itemLeg?.vBCSTRet
          );
          const vIcmsSubstituto = extrairNumStTxt(
            aud?.vIcmsSubstituto,
            aud?.vICMSSubstituto,
            aud?.custoCpc16?.vIcmsSubstituto,
            aud?.rawItem?.vICMSSubstituto,
            aud?.rawItem?.tributos?.vICMSSubstituto,
            itemLeg?.vIcmsSubstituto,
            itemLeg?.vICMSSubstituto
          );
          const vIcmsStRet = extrairNumStTxt(
            aud?.vIcmsStRet,
            aud?.vICMSSTRet,
            aud?.custoCpc16?.vIcmsStRet,
            aud?.rawItem?.vICMSSTRet,
            aud?.rawItem?.tributos?.vICMSSTRet,
            itemLeg?.vIcmsStRet,
            itemLeg?.vICMSSTRet
          );
          const pStRet = extrairNumStTxt(
            aud?.pStRet,
            aud?.pST,
            aud?.custoCpc16?.pStRet,
            aud?.rawItem?.pST,
            aud?.rawItem?.tributos?.pST,
            itemLeg?.pStRet,
            itemLeg?.pST
          );
          return {
            nItem: sanitizarLinhaTxt(nItemRaw),
            cProd: sanitizarLinhaTxt(aud?.cProd || itemLeg?.cProd || 'S/N'),
            xProd: sanitizarLinhaTxt(aud?.xProd || itemLeg?.xProd || 'Produto'),
            ncm: sanitizarLinhaTxt(aud?.ncm || itemLeg?.ncm || '—'),
            vBcStRet,
            vIcmsSubstituto,
            vIcmsStRet,
            pStRet,
          };
        })
        .filter((r) => r.vBcStRet > 0 || r.vIcmsSubstituto > 0 || r.vIcmsStRet > 0);
      if (itensStAntTxt.length > 0) {
        const tcAny = data.totaisCpc16 as any;
        const totBcTxt =
          extrairNumStTxt(tcAny?.totalBcStRetXml) ||
          itensStAntTxt.reduce((acc, r) => acc.plus(new DecimalHalfEven(r.vBcStRet)), new DecimalHalfEven(0)).toDecimalPlaces(2).toNumber();
        const totSubTxt =
          extrairNumStTxt(tcAny?.totalIcmsSubstitutoXml) ||
          itensStAntTxt.reduce((acc, r) => acc.plus(new DecimalHalfEven(r.vIcmsSubstituto)), new DecimalHalfEven(0)).toDecimalPlaces(2).toNumber();
        const totRetTxt =
          extrairNumStTxt(tcAny?.totalIcmsStRetXml) ||
          itensStAntTxt.reduce((acc, r) => acc.plus(new DecimalHalfEven(r.vIcmsStRet)), new DecimalHalfEven(0)).toDecimalPlaces(2).toNumber();
        txtContent += `\n[RASTREABILIDADE INFORMATIVA DE ST ANTERIOR (XML - CST 60 / ICMS60)]\n`;
        txtContent += `Informativo para conferência e escrituração/ADRC-ST — NÃO altera o CMV nem integra o Custo Real Consolidado (CPC 16, Item 11).\n`;
        for (const r of itensStAntTxt) {
          txtContent += `- Item #${r.nItem} (${r.cProd} / NCM ${r.ncm}) ${r.xProd}: vBCSTRet ${fmtMoeda(r.vBcStRet)} | vICMSSubstituto ${fmtMoeda(r.vIcmsSubstituto)} | pST ${r.pStRet > 0 ? fmtPct(r.pStRet, 2) : '—'} | vICMSSTRet ${fmtMoeda(r.vIcmsStRet)}\n`;
        }
        txtContent += `- TOTAL INFORMATIVO ST ANTERIOR: vBCSTRet ${fmtMoeda(totBcTxt)} | vICMSSubstituto ${fmtMoeda(totSubTxt)} | vICMSSTRet ${fmtMoeda(totRetTxt)}\n`;
      }
      txtContent += `\n--------------------------------------------------------------------------------\n\n`;

      const itensSanTxt = (data.itensAuditados as any[]).filter(
        (aud) =>
          aud?.saneamentoNcm &&
          (aud.saneamentoNcm.overrideAtivo || aud.saneamentoNcm.aderencia?.statusAderencia !== 'ADERENTE')
      );
      if (itensSanTxt.length > 0) {
        txtContent += `## Divergências de Classificação & Saneamento NCM (Entrada XML × Saída ERP)\n`;
        txtContent += `Rastreabilidade Snapshot: mode=${rastreabilidadeSaneamento.mode} | snapshotSha256=${rastreabilidadeSaneamento.snapshotSha256} | normasVigentes=${rastreabilidadeSaneamento.normasVigentes.join('; ')}\n\n`;
        itensSanTxt.forEach((aud, idx) => {
          const san = aud.saneamentoNcm;
          const ad = san.aderencia || {};
          const imp = san.impactoAntesDepois;
          const reformaStatusTxt = imp
            ? `${formatarStatusReformaSaneamento(imp.antes).rotulo} -> ${formatarStatusReformaSaneamento(imp.depois).rotulo}`
            : aud.tributacaoReforma
              ? formatarStatusReformaSaneamento(aud.tributacaoReforma).rotulo
              : '';
          txtContent += `- Item ${idx + 1}: ${aud.cProd || 'S/N'} - ${aud.xProd || 'Produto'}\n`;
          txtContent += `  Aderência: ${ad.statusAderencia || 'REQUER_PERICIA'} (${ad.scoreAderencia ?? 0}%) | Entrada XML: ${aud.ncmEscrituradoEntrada || aud.ncm} | Saída Saneada: ${san.ncmSaneadoSaida || 'Não aplicado'}\n`;
          if (san.justificativaPericial) {
            txtContent += `  Justificativa: ${san.justificativaPericial}\n`;
          }
          if (imp) {
            txtContent += `  Impacto Antes × Depois: Δ ICMS PR ${imp.deltaAliqIcmsPrPct}% | Δ DIFAL ${fmtMoeda(imp.deltaDifalTotal)} | Δ CMV Unit. ${fmtMoeda(imp.deltaCmvUnitario)}${reformaStatusTxt ? ` | LC 214: ${reformaStatusTxt}` : ''}\n`;
          } else if (reformaStatusTxt) {
            txtContent += `  LC 214: ${reformaStatusTxt}\n`;
          }
          txtContent += `  Orientação CC-e: ${san.orientacaoOperacional || ''}\n\n`;
        });
        txtContent += `--------------------------------------------------------------------------------\n\n`;
      }
    }

    // Seção Itens Parametrização TXT
    if (data.itens && data.itens.length > 0) {
      txtContent += `## Parametrização de ERP - Detalhamento de Itens\n\n`;
      data.itens.forEach((item, i) => {
        txtContent += `### Item ${i + 1}: ${item.cProd || 'N/A'} - ${item.xProd || 'N/A'}\n`;
        txtContent += `- NCM: ${item.ncm || 'N/A'} | CEST: ${item.cest || 'N/A'}\n`;
        txtContent += `- ICMS: CFOP ${item.cfopEntrada || 'N/A'} | CST ${item.cstIcmsEntrada || 'N/A'} | Alíq ${item.aliqIcms || 'N/A'} | Crédito: ${item.permiteCredito ? 'Sim' : 'Não'}\n`;
        txtContent += `- PIS/COFINS: CST ${item.cstPisCofinsEntrada || 'N/A'} | PIS ${item.aliqPis || 'N/A'} | COFINS ${item.aliqCofins || 'N/A'}\n`;
        txtContent += `- Reforma (IBS/CBS): cClassTrib ${item.cClassTrib || 'N/A'} | IBS ${ehSn2026Rel ? '0%' : (item.aliqIbsTransitorio || 'N/A')} | CBS ${ehSn2026Rel ? '0%' : (item.aliqCbsTransitorio || 'N/A')}${ehSn2026Rel ? ' (Dispensa Simples Nacional — LC nº 214/2025, Art. 348, III)' : ''}${item.cBenef ? ` | cBenef XML: ${item.cBenef}` : ''}\n`;
        txtContent += `Instrução de Cadastro: ${item.instrucaoCadastro || 'N/A'}\n`;
        txtContent += `---------------------------------------------------\n\n`;
      });
    }

    if (isRascunhoHardcoded) {
      txtContent += `[AVISO] RASCUNHO NÃO OFICIAL — MODO HARDCODED (SNAPSHOT RFB AUSENTE)\n`;
    }
    txtContent += `Rastreabilidade Snapshot: Modo=${rastreabilidadeSaneamento.mode} | Atualizado em=${rastreabilidadeSaneamento.updatedAt || dataHoraFormatada} | Hash SHA-256=${rastreabilidadeSaneamento.snapshotSha256}\n`;
    txtContent += `Normas Vigentes: ${rastreabilidadeSaneamento.normasVigentes.join(' | ')}\n`;
    txtContent += `\n================================================================================\n`;
    txtContent += `Laudo emitido em estrita conformidade com a EC nº 132/2023, LC nº 214/2025,\n`;
    txtContent += `LC nº 227/2025, RICMS/PR e normas vigentes da Receita Federal do Brasil.\n`;
    txtContent += `MargemReal Portela ${PORTELA_VERSION} — ${PORTELA_COPYRIGHT}\n`;

    return new NextResponse(txtContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Content-Disposition': 'attachment; filename="relatorio_executivo.txt"',
        ...fiscalHeaders,
      },
    });
  } catch (error: any) {
    console.error('Erro ao gerar relatório:', error);
    return NextResponse.json(
      { error: 'Falha interna ao gerar o relatório executivo.', codigo: 'ERRO_RELATORIO' },
      { status: 500 }
    );
  }
}
