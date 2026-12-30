import { NextResponse } from 'next/server';
import { extrairDadosNfe, FiscalExtractionError } from '@/lib/extrator-nfe';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { normalizarContextoTemporalRegime } from '@/lib/fiscal/contexto-temporal-regime';
import { getRtcMode } from '@/lib/integracoes/rfb-health';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

export async function POST(request: Request) {
  const t0 = performance.now();
  const clientIp = getClientIp(request);
  const rateLimit = checkRateLimit(clientIp, { maxRequests: 30, windowMs: 60_000 });
  if (!rateLimit.success) {
    return NextResponse.json(
      {
        error: 'Limite de requisições excedido para extração de NF-e. Aguarde antes de enviar nova requisição.',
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
    const contentType = request.headers.get('content-type') || '';
    if (!contentType.includes('multipart/form-data')) {
      return NextResponse.json(
        {
          error: "Tipo de conteúdo inválido. A requisição deve ser enviada como 'multipart/form-data'.",
          codigo: 'CONTENT_TYPE_INVALIDO',
        },
        { status: 400 }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const regime = (formData.get('regime') as string) || undefined;
    const finalidade = (formData.get('finalidade') as string) || undefined;

    if (!file) {
      return NextResponse.json(
        {
          error: "Nenhum arquivo enviado. Forneça o arquivo XML ou PDF no campo 'file'.",
          codigo: 'ARQUIVO_AUSENTE',
        },
        { status: 400 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json(
        {
          error: 'O arquivo enviado está vazio (0 bytes).',
          codigo: 'ARQUIVO_VAZIO',
        },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        {
          error: `O arquivo enviado excede o limite máximo permitido de 10MB (${(file.size / (1024 * 1024)).toFixed(2)}MB recebido).`,
          codigo: 'TAMANHO_EXCEDIDO',
          limiteMaximoBytes: MAX_FILE_SIZE,
          tamanhoRecebidoBytes: file.size,
        },
        { status: 413 }
      );
    }

    const filename = file.name || 'documento';
    const ext = filename.toLowerCase();
    if (!ext.endsWith('.xml') && !ext.endsWith('.pdf')) {
      return NextResponse.json(
        {
          error: 'Formato de arquivo não suportado. Apenas arquivos .xml (NF-e) ou .pdf (DANFE) são aceitos.',
          codigo: 'FORMATO_INVALIDO',
        },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Executa extração determinística pura (zero LLM, < 200ms)
    const dadosExtraidos = await extrairDadosNfe(buffer, filename, { regime, finalidade });
    dadosExtraidos.tempoExtracaoMs = Math.round(performance.now() - t0);
    const rtcInfo = await getRtcMode().catch(() => null);
    const contextoTemporal = normalizarContextoTemporalRegime({
      empresaId: (formData.get('empresaId') as string) || '',
      regimeTributario: (formData.get('regimeTributario') as string) || regime || 'presumido',
      regApIBSCBSSN: formData.get('regApIBSCBSSN') as string | null,
      dataFatoGerador:
        (formData.get('dataFatoGerador') as string) ||
        dadosExtraidos.identificacao?.dataEmissao ||
        undefined,
      vigencia: formData.get('vigencia') as string | null,
      snapshotSha256: (formData.get('snapshotSha256') as string) || rtcInfo?.snapshotSha256,
    });
    (dadosExtraidos as any).contextoTemporal = contextoTemporal;

    return NextResponse.json(dadosExtraidos, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Extraction-Time-Ms': String(dadosExtraidos.tempoExtracaoMs),
        'X-Fiscal-Vigencia': contextoTemporal.vigencia,
        'X-Fiscal-Regime': contextoTemporal.regimeTributario,
        'X-Snapshot-Sha256': contextoTemporal.snapshotSha256,
      },
    });
  } catch (err: any) {
    const elapsed = Math.round(performance.now() - t0);
    console.error('Erro na extração determinística:', err);

    const statusCode = err instanceof FiscalExtractionError ? err.statusCode : (err.statusCode || 400);
    const codigo = err instanceof FiscalExtractionError ? err.codigo : (err.codigo || 'ERRO_EXTRACAO');

    return NextResponse.json(
      {
        error: err.message || 'Falha ao processar o documento fiscal.',
        codigo,
        tempoExecucaoMs: elapsed,
      },
      { status: statusCode }
    );
  }
}
