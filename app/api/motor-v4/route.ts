import { NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import {
  consultarDecisaoVigentePorContextoHash,
  lerStoreMotorTrivalente,
  listarDecisoesPorEmpresa,
  listarLayoutsErp,
  obterPoliticaRisco,
  obterResumoGovernancaMotorV4,
  registrarDiffFonteEMarcarReplay,
  registrarEvidenciaEAtributo,
  salvarDecisaoBitemporal,
  salvarLayoutErp,
  salvarPoliticaRisco,
  StoreCorrompidoError,
} from '@/lib/persistencia/motor-trivalente-server';

import {
  normalizarContextoTemporalRegime,
  type ContextoTemporalRegimeFiscal,
} from '@/lib/fiscal/contexto-temporal-regime';
import { getRtcMode } from '@/lib/integracoes/rfb-health';

export const dynamic = 'force-dynamic';

const SECURE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

function montarHeadersFiscal(ctx: ContextoTemporalRegimeFiscal) {
  return {
    ...SECURE_HEADERS,
    'X-Fiscal-Vigencia': ctx.vigencia,
    'X-Fiscal-Regime': ctx.regimeTributario,
    'X-Snapshot-Sha256': ctx.snapshotSha256,
  };
}

const ContextoTemporalCamposSchema = {
  regimeTributario: z.string().max(64).optional(),
  regApIBSCBSSN: z.enum(['0', '1', '2', '']).optional(),
  dataFatoGerador: z.string().max(32).optional(),
  vigencia: z.enum(['2026', '01-02/2027', '03/2027+', '2029-2033']).optional(),
  snapshotSha256: z.string().max(128).optional(),
};

const RecursoGetSchema = z.enum([
  'resumo',
  'layouts',
  'politica',
  'decisoes',
  'diffs',
  'replay',
]);

const PoliticaPayloadSchema = z.object({
  permiteProvisoriaRegular: z.boolean().optional(),
  exigeAprovacaoBeneficio: z.boolean().optional(),
  makerCheckerEstrito: z.boolean().optional(),
  responsavelTecnicoPadrao: z.string().max(255).optional(),
  crcPadrao: z.string().max(64).optional(),
});

const ActionPostSchema = z.discriminatedUnion('acao', [
  z.object({
    acao: z.literal('salvar_politica'),
    empresaId: z.string().trim().min(1, 'empresaId é obrigatório.'),
    ...ContextoTemporalCamposSchema,
    politica: PoliticaPayloadSchema,
  }),
  z.object({
    acao: z.literal('salvar_layout'),
    empresaId: z.string().trim().min(1, 'empresaId é obrigatório.'),
    ...ContextoTemporalCamposSchema,
    id: z.string().optional(),
    nomeLayout: z.string().trim().min(1, 'nomeLayout é obrigatório.').max(150),
    sistemaOrigem: z.string().trim().min(1, 'sistemaOrigem é obrigatório.').max(80),
    versaoLayout: z.string().max(40).optional(),
    mapeamentoColunas: z.record(z.string(), z.array(z.string())),
    cabecalhoHash: z.string().max(64).optional(),
    ativo: z.boolean().optional(),
  }),
  z.object({
    acao: z.literal('salvar_decisao'),
    empresaId: z.string().trim().min(1, 'empresaId é obrigatório.'),
    ...ContextoTemporalCamposSchema,
    produtoChave: z.string().trim().min(1, 'produtoChave é obrigatório.').max(160),
    contexto: z.record(z.string(), z.unknown()).default({}),
    contextoHash: z.string().trim().min(8, 'contextoHash inválido.').max(64),
    dataFato: z.string().trim().min(8).max(32),
    status: z.enum(['AUTO', 'CONDICIONADA', 'REVISAO', 'PROVISORIA_REGULAR']),
    statusTecnicoXml: z.string().max(40).nullable().optional(),
    cst: z.string().max(4).nullable().optional(),
    cClassTrib: z.string().max(6).nullable().optional(),
    versoes: z.record(z.string(), z.unknown()).optional(),
    reprocessamentoPendente: z.boolean().optional(),
    motivoReprocessamento: z.string().max(1000).nullable().optional(),
    propostoPor: z.string().max(120).nullable().optional(),
    aprovadoPor: z.string().max(120).nullable().optional(),
    crcAprovador: z.string().max(64).nullable().optional(),
    aprovadoEm: z.string().max(40).nullable().optional(),
    justificativa: z.string().max(2000).nullable().optional(),
    acaoHistorico: z.string().max(60).optional(),
    validFrom: z.string().max(32).optional(),
    validTo: z.string().max(32).nullable().optional(),
    systemFrom: z.string().max(40).optional(),
    candidatos: z
      .array(
        z.object({
          regraId: z.string().min(1),
          cClassTrib: z.string(),
          cst: z.string(),
          estado: z.enum(['ELEGIVEL', 'POSSIVEL', 'ELIMINADA']),
          motivo: z.string(),
          predicadosPendentes: z.array(z.unknown()).optional(),
        })
      )
      .max(50)
      .optional(),
  }),
  z.object({
    acao: z.literal('registrar_evidencia'),
    empresaId: z.string().trim().min(1, 'empresaId é obrigatório.'),
    ...ContextoTemporalCamposSchema,
    evidencia: z.object({
      tipo: z.string().trim().min(1).max(60),
      fonteDocumento: z.string().trim().min(1).max(255),
      trechoLiteral: z.string().min(1).max(5000),
      localizacao: z.string().max(150).nullable().optional(),
      hashSha256: z.string().max(64).optional(),
      emitidaEm: z.string().max(32).nullable().optional(),
      validaAte: z.string().max(32).nullable().optional(),
      estado: z
        .enum(['VALIDA', 'EXPIRADA', 'CONTESTADA', 'REVOGADA', 'SUBSTITUIDA'])
        .optional(),
      extraidaPor: z.string().trim().min(1).max(120),
      aprovadaPor: z.string().max(120).nullable().optional(),
    }),
    atributo: z.object({
      entidadeTipo: z.string().trim().min(1).max(60),
      entidadeChave: z.string().trim().min(1).max(160),
      atributo: z.string().trim().min(1).max(120),
      valor: z.unknown(),
      estado: z.enum(['COMPROVADO', 'DECLARADO', 'REFUTADO', 'DESCONHECIDO']),
      origem: z.string().trim().min(1).max(120),
      validFrom: z.string().max(32).optional(),
      validTo: z.string().max(32).nullable().optional(),
      systemFrom: z.string().max(40).optional(),
    }),
  }),
  z.object({
    acao: z.literal('registrar_diff'),
    diff: z.object({
      tipoFonte: z.enum(['CCLASSTRIB_RFB', 'NCM_SISCOMEX', 'REGRAS_V4']),
      versaoAnterior: z.string().nullable(),
      versaoNova: z.string().nullable(),
      hashAnterior: z.string().min(8),
      hashNovo: z.string().min(8),
      incluidos: z.array(z.string()),
      alterados: z.array(
        z.object({
          codigo: z.string(),
          camposAlterados: z.array(z.string()),
          anterior: z.record(z.string(), z.unknown()),
          atual: z.record(z.string(), z.unknown()),
        })
      ),
      encerrados: z.array(z.string()),
      totalMudancas: z.number().int().min(0),
      geradoEmIso: z.string(),
    }),
  }),
  z.object({
    acao: z.literal('consultar_replay'),
    empresaId: z.string().trim().min(1, 'empresaId é obrigatório.'),
    ...ContextoTemporalCamposSchema,
    contextoHash: z.string().trim().min(8),
    dataConhecimento: z.string().optional(),
  }),
]);

function responderErroStore(err: unknown, fallbackMsg: string) {
  if (err instanceof StoreCorrompidoError) {
    return NextResponse.json(
      {
        sucesso: false,
        codigo: err.code,
        mensagem:
          'Store JSON do Motor Trivalente v4 corrompido ou inacessível; backup preservado sem sobrescrita.',
      },
      { status: 503, headers: SECURE_HEADERS }
    );
  }
  return NextResponse.json(
    { sucesso: false, mensagem: fallbackMsg },
    { status: 500, headers: SECURE_HEADERS }
  );
}

async function handleMutacao(req: Request) {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`motor-v4-write:${clientIp}`, {
    maxRequests: 120,
    windowMs: 60_000,
  });
  if (!rl.success) {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Limite de requisições excedido.' },
      { status: 429, headers: SECURE_HEADERS }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Corpo JSON inválido ou malformado.' },
      { status: 400, headers: SECURE_HEADERS }
    );
  }

  const parsed = ActionPostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        sucesso: false,
        mensagem: 'Payload inválido para /api/motor-v4.',
        erros: parsed.error.flatten(),
      },
      { status: 400, headers: SECURE_HEADERS }
    );
  }

  const data = parsed.data;
  const rtcInfoPost = await getRtcMode().catch(() => null);
  const dAny = data as Record<string, any>;
  const contextoTemporal = normalizarContextoTemporalRegime({
    empresaId: dAny.empresaId || '',
    regimeTributario: dAny.regimeTributario || 'presumido',
    regApIBSCBSSN: dAny.regApIBSCBSSN,
    dataFatoGerador: dAny.dataFatoGerador || dAny.dataFato,
    vigencia: dAny.vigencia,
    snapshotSha256: dAny.snapshotSha256 || rtcInfoPost?.snapshotSha256,
  });
  const respHeaders = montarHeadersFiscal(contextoTemporal);

  try {
    if (data.acao === 'salvar_politica') {
      const politica = await salvarPoliticaRisco(data.empresaId, data.politica);
      return NextResponse.json(
        { sucesso: true, politica, contextoTemporal },
        { status: 200, headers: respHeaders }
      );
    }

    if (data.acao === 'salvar_layout') {
      const layout = await salvarLayoutErp({
        id: data.id,
        empresaId: data.empresaId,
        nomeLayout: data.nomeLayout,
        sistemaOrigem: data.sistemaOrigem,
        versaoLayout: data.versaoLayout,
        mapeamentoColunas: data.mapeamentoColunas,
        cabecalhoHash: data.cabecalhoHash,
        ativo: data.ativo,
      });
      return NextResponse.json(
        { sucesso: true, layout, contextoTemporal },
        { status: 200, headers: respHeaders }
      );
    }

    if (data.acao === 'salvar_decisao') {
      const registro = await salvarDecisaoBitemporal({
        empresaId: data.empresaId,
        produtoChave: data.produtoChave,
        contexto: { ...data.contexto, contextoTemporal },
        contextoHash: data.contextoHash,
        dataFato: data.dataFato,
        status: data.status,
        statusTecnicoXml: data.statusTecnicoXml,
        cst: data.cst,
        cClassTrib: data.cClassTrib,
        versoes: {
          ...(data.versoes || {}),
          vigencia: contextoTemporal.vigencia,
          snapshotSha256: contextoTemporal.snapshotSha256,
          regApIBSCBSSN: contextoTemporal.regApIBSCBSSN,
        },
        reprocessamentoPendente: data.reprocessamentoPendente,
        motivoReprocessamento: data.motivoReprocessamento,
        propostoPor: data.propostoPor,
        aprovadoPor: data.aprovadoPor,
        crcAprovador: data.crcAprovador,
        aprovadoEm: data.aprovadoEm,
        justificativa: data.justificativa,
        acaoHistorico: data.acaoHistorico,
        validFrom: data.validFrom,
        validTo: data.validTo,
        systemFrom: data.systemFrom,
        candidatos: data.candidatos,
      });
      return NextResponse.json(
        {
          sucesso: true,
          contextoTemporal,
          decisao: registro.decisao,
          candidatos: registro.candidatos,
          historico: registro.historico,
          versaoSubstituidaId: registro.versaoSubstituidaId ?? null,
        },
        { status: 200, headers: respHeaders }
      );
    }

    if (data.acao === 'registrar_evidencia') {
      const res = await registrarEvidenciaEAtributo({
        empresaId: data.empresaId,
        evidencia: data.evidencia,
        atributo: data.atributo,
      });
      return NextResponse.json(
        { sucesso: true, contextoTemporal, ...res },
        { status: 200, headers: respHeaders }
      );
    }

    if (data.acao === 'registrar_diff') {
      const res = await registrarDiffFonteEMarcarReplay(data.diff);
      return NextResponse.json(
        {
          sucesso: true,
          contextoTemporal,
          diffLog: res.diffLog,
          decisoesMarcadasCount: res.decisoesMarcadas.length,
          decisoesMarcadas: res.decisoesMarcadas,
        },
        { status: 200, headers: respHeaders }
      );
    }

    if (data.acao === 'consultar_replay') {
      const replay = await consultarDecisaoVigentePorContextoHash(
        data.empresaId,
        data.contextoHash,
        data.dataConhecimento
      );
      return NextResponse.json(
        {
          sucesso: true,
          contextoTemporal,
          encontrado: Boolean(replay),
          replay,
        },
        { status: 200, headers: respHeaders }
      );
    }

    return NextResponse.json(
      { sucesso: false, mensagem: 'Ação não suportada.' },
      { status: 400, headers: SECURE_HEADERS }
    );
  } catch (err) {
    return responderErroStore(err, 'Erro ao processar operação no Motor Trivalente v4.');
  }
}

export async function GET(req: Request) {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`motor-v4-get:${clientIp}`, {
    maxRequests: 120,
    windowMs: 60_000,
  });
  if (!rl.success) {
    return NextResponse.json(
      { sucesso: false, mensagem: 'Limite de requisições excedido.' },
      { status: 429, headers: SECURE_HEADERS }
    );
  }

  try {
    const url = new URL(req.url);
    const recursoRaw = url.searchParams.get('recurso') || 'resumo';
    const parsedRecurso = RecursoGetSchema.safeParse(recursoRaw);
    if (!parsedRecurso.success) {
      return NextResponse.json(
        {
          sucesso: false,
          mensagem: 'Parâmetro recurso inválido. Use: resumo, layouts, politica, decisoes, diffs ou replay.',
        },
        { status: 400, headers: SECURE_HEADERS }
      );
    }

    const empresaId = String(url.searchParams.get('empresaId') ?? '').trim();
    const recurso = parsedRecurso.data;
    const rtcInfoGet = await getRtcMode().catch(() => null);
    const contextoTemporal = normalizarContextoTemporalRegime({
      empresaId,
      regimeTributario: url.searchParams.get('regimeTributario') || url.searchParams.get('regime') || 'presumido',
      regApIBSCBSSN: url.searchParams.get('regApIBSCBSSN'),
      dataFatoGerador: url.searchParams.get('dataFatoGerador'),
      vigencia: url.searchParams.get('vigencia'),
      snapshotSha256: url.searchParams.get('snapshotSha256') || rtcInfoGet?.snapshotSha256,
    });
    const respHeaders = montarHeadersFiscal(contextoTemporal);

    if (recurso === 'resumo') {
      const resumo = await obterResumoGovernancaMotorV4(empresaId || undefined);
      return NextResponse.json(
        { sucesso: true, resumo, contextoTemporal },
        { status: 200, headers: respHeaders }
      );
    }

    if (recurso === 'diffs') {
      const store = await lerStoreMotorTrivalente();
      return NextResponse.json(
        { sucesso: true, diffs: store.fontesDiffLog, contextoTemporal },
        { status: 200, headers: respHeaders }
      );
    }

    if (!empresaId) {
      return NextResponse.json(
        { sucesso: false, mensagem: `Parâmetro empresaId é obrigatório para recurso=${recurso}.` },
        { status: 400, headers: SECURE_HEADERS }
      );
    }

    if (recurso === 'politica') {
      const politica = await obterPoliticaRisco(empresaId);
      return NextResponse.json(
        { sucesso: true, politica, contextoTemporal },
        { status: 200, headers: respHeaders }
      );
    }

    if (recurso === 'layouts') {
      const layouts = await listarLayoutsErp(empresaId);
      return NextResponse.json(
        { sucesso: true, layouts, contextoTemporal },
        { status: 200, headers: respHeaders }
      );
    }

    if (recurso === 'decisoes') {
      const decisoes = await listarDecisoesPorEmpresa(empresaId);
      return NextResponse.json(
        { sucesso: true, decisoes, contextoTemporal },
        { status: 200, headers: respHeaders }
      );
    }

    if (recurso === 'replay') {
      const contextoHash = String(url.searchParams.get('contextoHash') ?? '').trim();
      const dataConhecimento = url.searchParams.get('dataConhecimento') || undefined;
      if (!contextoHash) {
        return NextResponse.json(
          { sucesso: false, mensagem: 'Parâmetro contextoHash é obrigatório para recurso=replay.' },
          { status: 400, headers: SECURE_HEADERS }
        );
      }
      const replay = await consultarDecisaoVigentePorContextoHash(
        empresaId,
        contextoHash,
        dataConhecimento
      );
      return NextResponse.json(
        { sucesso: true, encontrado: Boolean(replay), replay, contextoTemporal },
        { status: 200, headers: respHeaders }
      );
    }

    return NextResponse.json(
      { sucesso: false, mensagem: 'Recurso não suportado.' },
      { status: 400, headers: SECURE_HEADERS }
    );
  } catch (err) {
    return responderErroStore(err, 'Erro ao consultar dados do Motor Trivalente v4.');
  }
}

export async function POST(req: Request) {
  return handleMutacao(req);
}

export async function PUT(req: Request) {
  return handleMutacao(req);
}
