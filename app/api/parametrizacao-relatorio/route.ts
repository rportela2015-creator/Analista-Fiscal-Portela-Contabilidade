import { NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { getRtcMode, MENSAGEM_BLOQUEIO_HARDCODED } from '@/lib/integracoes/rfb-health';
import {
  ParametrosErpPayload,
  gerarRelatorioErpResumidoTxt,
  gerarRelatorioErpResumidoHtml,
  gerarRelatorioErpDetalhadoTxt,
  gerarRelatorioErpDetalhadoHtml,
} from '@/lib/relatorio-erp';
import {
  avaliarGuardasCoerenciaRelatorio,
  fromLoteCsv,
  fromParametrizacaoErp,
  projetarEspelhoRelatorioConsolidado,
  type RelatorioDeParaConsolidado,
} from '@/lib/fiscal/de-para';
import { normalizarContextoTemporalRegime } from '@/lib/fiscal/contexto-temporal-regime';
import { gerarHtmlRelatorioDePara } from '@/lib/relatorio-de-para-html';
import { gerarTxtRelatorioDePara } from '@/lib/relatorio-de-para-txt';
import {
  gerarCsvCargaErpDePara,
  gerarCsvDeParaAuditoria,
  gerarJsonRelatorioDePara,
  sanitizarCelulaCsv,
} from '@/lib/relatorio-de-para-csv';
import type { DemonstrativoIncidenciasNfe } from '@/lib/types/demonstrativo-incidencias';

const demonstrativoParamSchema = z
  .object({
    itens: z.array(z.record(z.string(), z.any())).max(1000).optional(),
    guiasAPagar: z.array(z.record(z.string(), z.any())).max(200).optional(),
    itensPendentes: z.array(z.record(z.string(), z.any())).max(200).optional(),
    alertasConsolidados: z.array(z.string()).max(200).optional(),
  })
  .passthrough()
  .optional()
  .nullable();

const parametrizacaoRelatorioSchema = z.object({
  payload: z
    .object({
      contexto: z.record(z.string(), z.any()).optional().default({}),
      itens: z
        .array(z.record(z.string(), z.any()))
        .min(1, 'Informe ao menos um item no payload de parametrização ERP.')
        .max(1000),
      rastreabilidadeSnapshot: z.any().optional(),
    })
    .passthrough(),
  mode: z.enum(['resumido', 'detalhado']).optional().default('resumido'),
  format: z
    .enum([
      'html',
      'txt',
      'de-para-html',
      'de-para-txt',
      'de-para-csv',
      'de-para-json',
      'carga-erp-csv',
    ])
    .optional()
    .default('html'),
  trilha: z.enum(['SAIDA_ERP', 'LOTE_CADASTRO']).optional(),
  linhasLote: z.array(z.record(z.string(), z.any())).max(1000).optional(),
  relatorioDePara: z.any().optional().nullable(),
  demonstrativoIncidencias: demonstrativoParamSchema,
  asAttachment: z.boolean().optional().default(false),
  permitirSimulacaoHardcoded: z.boolean().optional().default(false),
  bloquearIncoerencia: z.boolean().optional().default(false),
  permitirExportacaoComBloqueio: z.boolean().optional().default(false),
});

const DE_PARA_FORMATS = new Set([
  'de-para-html',
  'de-para-txt',
  'de-para-csv',
  'de-para-json',
  'carga-erp-csv',
]);

export async function POST(req: Request) {
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(clientIp, { maxRequests: 30, windowMs: 60_000 });
  if (!rateLimit.success) {
    return NextResponse.json(
      {
        error: 'Limite de requisições excedido para geração de relatórios ERP.',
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
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        {
          error: 'Corpo JSON inválido ou malformado.',
          codigo: 'JSON_MALFORMADO',
        },
        { status: 400 }
      );
    }

    const reqUrl = new URL(req.url);
    const queryFormat = reqUrl.searchParams.get('format');
    const bodyComQuery =
      queryFormat && rawBody && typeof rawBody === 'object'
        ? { ...(rawBody as Record<string, unknown>), format: queryFormat }
        : rawBody;

    const parsed = parametrizacaoRelatorioSchema.safeParse(bodyComQuery);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Payload de parametrização de ERP inválido.',
          codigo: 'PAYLOAD_INVALIDO',
          detalhes: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const body = parsed.data;
    const rtcStatus = await getRtcMode();
    const permitirSimulacaoHardcoded = Boolean(body.permitirSimulacaoHardcoded);
    if ((rtcStatus.bloqueioOperacional || rtcStatus.mode === 'hardcoded') && !permitirSimulacaoHardcoded) {
      return NextResponse.json(
        {
          error: MENSAGEM_BLOQUEIO_HARDCODED,
          codigo: 'RTC_HARDCODED_BLOQUEADO',
          rtcStatus,
        },
        { status: 503 }
      );
    }

    const normasList = [
      rtcStatus.normasVigentes.ntNfe,
      rtcStatus.normasVigentes.ricmsPr,
      rtcStatus.normasVigentes.lcReforma,
    ];
    const callerTrace = body.payload.rastreabilidadeSnapshot;
    const isRascunhoHardcoded = rtcStatus.mode === 'hardcoded' && permitirSimulacaoHardcoded;
    const traceFinal = {
      mode: callerTrace?.mode || rtcStatus.mode,
      rtcMode: rtcStatus.mode,
      updatedAt: callerTrace?.updatedAt || rtcStatus.updatedAt || new Date().toISOString(),
      snapshotSha256: callerTrace?.snapshotSha256 || rtcStatus.snapshotSha256 || 'N/A',
      normasVigentes:
        Array.isArray(callerTrace?.normasVigentes) && callerTrace.normasVigentes.length > 0
          ? callerTrace.normasVigentes
          : normasList,
      rascunhoNaoOficial: isRascunhoHardcoded,
    };
    const payload: ParametrosErpPayload = {
      ...(body.payload as unknown as ParametrosErpPayload),
      rastreabilidadeSnapshot: traceFinal,
    };
    const ctxPayload = (payload.contexto || {}) as Record<string, any>;
    const contextoTemporal = normalizarContextoTemporalRegime({
      empresaId: ctxPayload.empresaId || ctxPayload.empresaAtiva?.id || '',
      regimeTributario: ctxPayload.emitente?.regime || 'presumido',
      regApIBSCBSSN: ctxPayload.emitente?.regApIBSCBSSN,
      dataFatoGerador: ctxPayload.operacao?.dataFatoGerador,
      vigencia: ctxPayload.operacao?.vigencia,
      anoCalendario: ctxPayload.operacao?.anoReforma || 2026,
      snapshotSha256: traceFinal.snapshotSha256,
    });
    const fiscalHeaders = {
      'X-Fiscal-Vigencia': contextoTemporal.vigencia,
      'X-Fiscal-Regime': contextoTemporal.regimeTributario,
      'X-Snapshot-Sha256': contextoTemporal.snapshotSha256,
    };
    const mode: 'resumido' | 'detalhado' = body.mode;
    const format = body.format;
    const asAttachment: boolean = body.asAttachment;

    let content = '';
    let filename = '';
    let contentType = 'text/plain; charset=utf-8';
    let coerenciaStatusHeader: string | undefined;
    const dateStr = new Date().toISOString().slice(0, 10);

    if (DE_PARA_FORMATS.has(format)) {
      const ctxRaw = (payload.contexto || {}) as Record<string, any>;
      const ctxEmit = (ctxRaw.emitente || {}) as Record<string, unknown>;
      const ctxDest = (ctxRaw.destinatario || {}) as Record<string, unknown>;
      const ctxOp = (ctxRaw.operacao || {}) as Record<string, unknown>;
      const ctxDestXml = (ctxRaw.destinatarioXml || {}) as Record<string, unknown>;
      const ctxEmpresaAtiva = (ctxRaw.empresaAtiva || {}) as Record<string, unknown>;
      const limparDoc = (v: unknown) => String(v ?? '').replace(/\D/g, '');
      const docXmlDest = limparDoc(ctxDestXml.cnpj);
      const docEmpAtiva = limparDoc(ctxEmpresaAtiva.cnpj ?? ctxEmit.cnpj);
      const divCnpjSchema = z.object({
        cnpjDestinatarioXml: z.string().max(20),
        razaoSocialDestinatarioXml: z.string().max(200).optional(),
        cnpjEmpresaAtiva: z.string().max(20),
        razaoSocialEmpresaAtiva: z.string().max(200).optional(),
        regimeSimulado: z.string().max(80).optional(),
        mensagem: z.string().max(600),
      });
      const divCnpjParsed = divCnpjSchema.safeParse(ctxRaw.divergenciaCnpjDestinatario);
      const divergenciaCnpjCtx = divCnpjParsed.success
        ? divCnpjParsed.data
        : docXmlDest.length >= 11 &&
            limparDoc(ctxEmpresaAtiva.cnpj).length >= 11 &&
            docXmlDest !== docEmpAtiva
          ? {
              cnpjDestinatarioXml: docXmlDest,
              razaoSocialDestinatarioXml:
                typeof ctxDestXml.nome === 'string' ? ctxDestXml.nome.slice(0, 200) : undefined,
              cnpjEmpresaAtiva: docEmpAtiva,
              razaoSocialEmpresaAtiva:
                typeof (ctxEmpresaAtiva.razaoSocial ?? ctxEmpresaAtiva.nome) === 'string'
                  ? String(ctxEmpresaAtiva.razaoSocial ?? ctxEmpresaAtiva.nome).slice(0, 200)
                  : undefined,
              regimeSimulado:
                typeof (ctxEmpresaAtiva.regime ?? ctxEmit.regime) === 'string'
                  ? String(ctxEmpresaAtiva.regime ?? ctxEmit.regime).slice(0, 80)
                  : undefined,
              mensagem:
                'O destinatário real do XML foi preservado no cabeçalho do documento. O regime tributário simulado provém da empresa ativa selecionada.',
            }
          : undefined;
      const nomeHeaderDePara =
        typeof ctxDestXml.nome === 'string' && ctxDestXml.nome.trim()
          ? ctxDestXml.nome.trim()
          : payload.contexto?.emitente?.nome;
      const cnpjHeaderDePara =
        docXmlDest.length >= 11 ? docXmlDest : payload.contexto?.emitente?.cnpj;
      const consulta48Override =
        typeof ctxOp.incluirIbsCbsBcIcms === 'boolean'
          ? ctxOp.incluirIbsCbsBcIcms
          : typeof ctxOp.consultaSefaPr48_2026Override === 'boolean'
            ? ctxOp.consultaSefaPr48_2026Override
            : undefined;

      const modalidadeSimples =
        typeof ctxEmit.modalidadeSimples === 'string' && ctxEmit.modalidadeSimples.trim()
          ? ctxEmit.modalidadeSimples.trim()
          : typeof ctxOp.modalidadeSimples === 'string' && ctxOp.modalidadeSimples.trim()
            ? ctxOp.modalidadeSimples.trim()
            : ctxEmit.simplesOptanteHibrido === true || ctxOp.simplesOptanteHibrido === true
              ? 'hibrido'
              : ctxEmit.simplesOptanteHibrido === false || ctxOp.simplesOptanteHibrido === false
                ? 'tradicional'
                : undefined;

      const destinatarioContribuinte =
        typeof ctxDest.contribuinte === 'boolean'
          ? ctxDest.contribuinte
          : typeof ctxOp.destinatarioContribuinte === 'boolean'
            ? ctxOp.destinatarioContribuinte
            : typeof ctxOp.operacaoB2B === 'boolean'
              ? ctxOp.operacaoB2B
              : undefined;

      const indFinalExplicit =
        ctxDest.indFinal === 0 || ctxDest.indFinal === 1
          ? ctxDest.indFinal
          : ctxOp.indFinal === 0 || ctxOp.indFinal === 1
            ? ctxOp.indFinal
            : typeof ctxOp.operacaoB2B === 'boolean'
              ? (ctxOp.operacaoB2B ? 0 : 1)
              : undefined;

      const contextoDePara = {
        ...(contextoTemporal.empresaId ? { empresaId: contextoTemporal.empresaId } : {}),
        empresaRazaoSocial: nomeHeaderDePara,
        empresaCnpj: cnpjHeaderDePara,
        regimeTributario: contextoTemporal.regimeTributario,
        regApIBSCBSSN: contextoTemporal.regApIBSCBSSN,
        vigencia: contextoTemporal.vigencia,
        ufOrigem: payload.contexto?.emitente?.uf || 'PR',
        ufDestino: payload.contexto?.destinatario?.uf || payload.contexto?.emitente?.uf || 'PR',
        anoCalendario: (payload.contexto?.operacao?.anoReforma || 2026) as 2026 | 2027 | 2029 | 2033,
        ...(consulta48Override !== undefined ? { consultaSefaPr48_2026Override: consulta48Override } : {}),
        ...(divergenciaCnpjCtx ? { divergenciaCnpjDestinatario: divergenciaCnpjCtx } : {}),
        ...(typeof ctxOp.dataFatoGerador === 'string' && ctxOp.dataFatoGerador.trim()
          ? { dataFatoGerador: ctxOp.dataFatoGerador.trim() }
          : {}),
        ...(modalidadeSimples ? { modalidadeSimples } : {}),
        ...(typeof ctxOp.finalidadeOperacao === 'string' && ctxOp.finalidadeOperacao.trim()
          ? { finalidadeOperacao: ctxOp.finalidadeOperacao.trim() }
          : typeof ctxOp.finalidade === 'string' && ctxOp.finalidade.trim()
            ? { finalidadeOperacao: ctxOp.finalidade.trim() }
            : {}),
        ...(indFinalExplicit !== undefined ? { indFinal: indFinalExplicit as 0 | 1 } : {}),
        ...(destinatarioContribuinte !== undefined ? { destinatarioContribuinte } : {}),
        ...(typeof ctxEmit.cnaePrincipal === 'string' && ctxEmit.cnaePrincipal.trim()
          ? { cnaePrincipal: ctxEmit.cnaePrincipal.trim() }
          : {}),
        ...(typeof ctxEmit.atividade === 'string' && ctxEmit.atividade.trim()
          ? { atividade: ctxEmit.atividade.trim() }
          : {}),
        ...(typeof ctxOp.stForcado === 'boolean' ? { stForcado: ctxOp.stForcado } : {}),
        rastreabilidadeSnapshot: traceFinal,
      };

      let relatorioDePara: RelatorioDeParaConsolidado;
      if (
        body.relatorioDePara &&
        Array.isArray(body.relatorioDePara.itens) &&
        body.relatorioDePara.itens.length > 0
      ) {
        relatorioDePara = {
          ...(body.relatorioDePara as RelatorioDeParaConsolidado),
          operacao: {
            ...(body.relatorioDePara as RelatorioDeParaConsolidado).operacao,
            ...(nomeHeaderDePara ? { empresaRazaoSocial: nomeHeaderDePara } : {}),
            ...(cnpjHeaderDePara ? { empresaCnpj: cnpjHeaderDePara } : {}),
            ...(divergenciaCnpjCtx ? { divergenciaCnpjDestinatario: divergenciaCnpjCtx } : {}),
          },
          rastreabilidadeSnapshot: traceFinal,
        };
      } else if (
        body.trilha === 'LOTE_CADASTRO' ||
        (Array.isArray(body.linhasLote) && body.linhasLote.length > 0)
      ) {
        const linhas =
          Array.isArray(body.linhasLote) && body.linhasLote.length > 0
            ? (body.linhasLote as any[])
            : (payload.itens as any[]);
        relatorioDePara = fromLoteCsv(linhas, contextoDePara);
      } else {
        relatorioDePara = fromParametrizacaoErp(payload.itens, contextoDePara);
      }

      const coerenciaParam = avaliarGuardasCoerenciaRelatorio(relatorioDePara);
      coerenciaStatusHeader = coerenciaParam.coerente ? 'COERENTE' : 'BLOQUEADO_COERENCIA';
      if (
        !body.permitirExportacaoComBloqueio &&
        coerenciaParam.bloqueiaExportacao &&
        (body.bloquearIncoerencia ||
          coerenciaParam.violacoes.some(
            (v) =>
              v.codigo === 'DIVERGENCIA_TOTAIS_CPC16' ||
              v.codigo === 'MARCACAO_CONFORME_INVALIDA'
          ))
      ) {
        return NextResponse.json(
          {
            error: 'Exportação bloqueada por violação de coerência fiscal.',
            codigo: 'BLOQUEIO_COERENCIA_FISCAL',
            coerencia: coerenciaParam,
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

      if (format === 'de-para-json') {
        const jsonRel = gerarJsonRelatorioDePara({
          ...relatorioDePara,
          contextoTemporal,
          coerencia: coerenciaParam,
          espelhoRelatorio: projetarEspelhoRelatorioConsolidado(relatorioDePara),
        });
        return NextResponse.json(jsonRel, {
          status: 200,
          headers: {
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'X-Coerencia-Status': coerenciaParam.coerente ? 'COERENTE' : 'BLOQUEADO_COERENCIA',
            ...fiscalHeaders,
          },
        });
      }

      const demoIncidencias = (body.demonstrativoIncidencias ?? null) as DemonstrativoIncidenciasNfe | null;
      const opcoesRender = {
        rascunhoHardcoded: isRascunhoHardcoded,
        empresaNome: nomeHeaderDePara,
        empresaCnpj: cnpjHeaderDePara,
        demonstrativoIncidencias: demoIncidencias,
      };
      if (format === 'de-para-html') {
        content = gerarHtmlRelatorioDePara(relatorioDePara, opcoesRender);
        contentType = 'text/html; charset=utf-8';
        filename = `relatorio_de_para_erp_${dateStr}.html`;
      } else if (format === 'de-para-txt') {
        content = gerarTxtRelatorioDePara(relatorioDePara, opcoesRender);
        contentType = 'text/plain; charset=utf-8';
        filename = `relatorio_de_para_erp_${dateStr}.txt`;
      } else if (format === 'de-para-csv') {
        content = gerarCsvDeParaAuditoria(relatorioDePara);
        contentType = 'text/csv; charset=utf-8';
        filename = `relatorio_de_para_erp_${dateStr}.csv`;
      } else if (demoIncidencias && Array.isArray(demoIncidencias.itens) && demoIncidencias.itens.length > 0) {
        const cab = [
          'CODIGO',
          'DESCRICAO',
          'NCM_Entrada_XML',
          'NCM_Saida_ERP',
          'CEST_Saida_ERP',
          'CFOP_Saida_Interna_PR',
          'CFOP_Saida_Inter_B2B',
          'CFOP_Saida_Inter_B2C',
          'CST_CSOSN_Saida_B2C',
          'CST_CSOSN_Saida_B2B',
          'Aliq_ICMS_Saida_PR',
          'FECOP_Saida_PR',
          'cBenef_Saida_PR',
          'cBenef_Saida_B2B',
          'CST_PIS_COFINS_Saida',
          'CST_IPI_Saida',
          'CST_IBS_CBS_Saida',
          'cClassTrib_Saida',
          'Aliq_IBS_Saida',
          'Aliq_CBS_Saida',
          'Segregacao_PGDAS_D',
          'Alerta_ADRC_ST_Interestadual',
          'CMV_Unitario_CPC16',
        ].join(';');
        const rows = demoIncidencias.itens.map((it) => {
          const erp = it?.parametrizacaoSaidaErp || ({} as any);
          const ref = erp?.reformaSaida || ({} as any);
          const cmvUnit = Number(erp?.cmvUnitarioCpc16 ?? 0);
          return [
            sanitizarCelulaCsv(it?.cProd ?? ''),
            sanitizarCelulaCsv(it?.xProd ?? ''),
            sanitizarCelulaCsv(it?.ncmEntradaXml ?? ''),
            sanitizarCelulaCsv(erp?.ncmSaida ?? ''),
            sanitizarCelulaCsv(erp?.cestSaida || ''),
            sanitizarCelulaCsv(erp?.cfopSaidaInternaPr ?? ''),
            sanitizarCelulaCsv(erp?.cfopSaidaInterestadualB2B ?? ''),
            sanitizarCelulaCsv(erp?.cfopSaidaInterestadualB2C ?? ''),
            sanitizarCelulaCsv(erp?.cstCsosnSaidaInternaB2C ?? ''),
            sanitizarCelulaCsv(erp?.cstCsosnSaidaInternaB2B ?? ''),
            sanitizarCelulaCsv(erp?.aliquotaIcmsSaidaPrPct ?? 0, true),
            sanitizarCelulaCsv(erp?.fecopSaidaPct ?? 0, true),
            sanitizarCelulaCsv(erp?.cBenefSaidaPr || ''),
            sanitizarCelulaCsv(erp?.cBenefSaidaB2B || ''),
            sanitizarCelulaCsv(erp?.cstPisCofinsSaida ?? ''),
            sanitizarCelulaCsv(erp?.cstIpiSaida ?? ''),
            sanitizarCelulaCsv(ref?.cstIbsCbsSaida ?? ''),
            sanitizarCelulaCsv(ref?.cClassTribSaida ?? ''),
            sanitizarCelulaCsv(ref?.aliqIbsSaidaPct ?? 0, true),
            sanitizarCelulaCsv(ref?.aliqCbsSaidaPct ?? 0, true),
            sanitizarCelulaCsv(erp?.segregacaoPgdasD ?? ''),
            sanitizarCelulaCsv(erp?.alertaAdrcStInterestadual || ''),
            sanitizarCelulaCsv(cmvUnit.toFixed(2).replace('.', ','), true),
          ].join(';');
        });
        content = `\uFEFF${[cab, ...rows].join('\r\n')}`;
        contentType = 'text/csv; charset=utf-8';
        filename = `carga_erp_de_para_${dateStr}.csv`;
      } else {
        content = gerarCsvCargaErpDePara(relatorioDePara);
        contentType = 'text/csv; charset=utf-8';
        filename = `carga_erp_de_para_${dateStr}.csv`;
      }
    } else if (mode === 'resumido') {
      if (format === 'txt') {
        content = gerarRelatorioErpResumidoTxt(payload);
        contentType = 'text/plain; charset=utf-8';
        filename = `parametrizacao_erp_resumido_${dateStr}.txt`;
      } else {
        content = gerarRelatorioErpResumidoHtml(payload);
        contentType = 'text/html; charset=utf-8';
        filename = `parametrizacao_erp_resumido_${dateStr}.html`;
      }
    } else {
      if (format === 'txt') {
        content = gerarRelatorioErpDetalhadoTxt(payload);
        contentType = 'text/plain; charset=utf-8';
        filename = `laudo_parametrizacao_erp_detalhado_${dateStr}.txt`;
      } else {
        content = gerarRelatorioErpDetalhadoHtml(payload);
        contentType = 'text/html; charset=utf-8';
        filename = `laudo_parametrizacao_erp_detalhado_${dateStr}.html`;
      }
    }

    if (asAttachment) {
      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Content-Disposition': `attachment; filename="${filename}"`,
        ...(coerenciaStatusHeader ? { 'X-Coerencia-Status': coerenciaStatusHeader } : {}),
        ...fiscalHeaders,
      };
      if (format === 'html' || format === 'de-para-html') {
        headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
      }
      return new Response(content, {
        status: 200,
        headers,
      });
    }

    return NextResponse.json(
      {
        success: true,
        mode,
        format,
        filename,
        content,
      },
      {
        headers: {
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          ...(coerenciaStatusHeader ? { 'X-Coerencia-Status': coerenciaStatusHeader } : {}),
          ...fiscalHeaders,
        },
      }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Erro ao processar relatório de parametrização ERP.' },
      { status: 500 }
    );
  }
}
