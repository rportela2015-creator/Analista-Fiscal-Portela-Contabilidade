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

const parametrizacaoRelatorioSchema = z.object({
  payload: z
    .object({
      contexto: z.record(z.string(), z.any()).optional().default({}),
      itens: z
        .array(z.record(z.string(), z.any()))
        .min(1, 'Informe ao menos um item no payload de parametrização ERP.'),
      rastreabilidadeSnapshot: z.any().optional(),
    })
    .passthrough(),
  mode: z.enum(['resumido', 'detalhado']).optional().default('resumido'),
  format: z.enum(['html', 'txt']).optional().default('html'),
  asAttachment: z.boolean().optional().default(false),
  permitirSimulacaoHardcoded: z.boolean().optional().default(false),
});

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

    const parsed = parametrizacaoRelatorioSchema.safeParse(rawBody);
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
    if (rtcStatus.mode === 'hardcoded' && !permitirSimulacaoHardcoded) {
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
    const payload: ParametrosErpPayload = {
      ...(body.payload as unknown as ParametrosErpPayload),
      rastreabilidadeSnapshot: {
        mode: callerTrace?.mode || rtcStatus.mode,
        updatedAt: callerTrace?.updatedAt || rtcStatus.updatedAt || new Date().toISOString(),
        snapshotSha256: callerTrace?.snapshotSha256 || rtcStatus.snapshotSha256 || 'N/A',
        normasVigentes: Array.isArray(callerTrace?.normasVigentes) && callerTrace.normasVigentes.length > 0
          ? callerTrace.normasVigentes
          : normasList,
        rascunhoNaoOficial: rtcStatus.mode === 'hardcoded' && permitirSimulacaoHardcoded,
      },
    };
    const mode: 'resumido' | 'detalhado' = body.mode;
    const format: 'html' | 'txt' = body.format;
    const asAttachment: boolean = body.asAttachment;

    let content = '';
    let filename = '';
    const dateStr = new Date().toISOString().slice(0, 10);

    if (mode === 'resumido') {
      if (format === 'txt') {
        content = gerarRelatorioErpResumidoTxt(payload);
        filename = `parametrizacao_erp_resumido_${dateStr}.txt`;
      } else {
        content = gerarRelatorioErpResumidoHtml(payload);
        filename = `parametrizacao_erp_resumido_${dateStr}.html`;
      }
    } else {
      if (format === 'txt') {
        content = gerarRelatorioErpDetalhadoTxt(payload);
        filename = `laudo_parametrizacao_erp_detalhado_${dateStr}.txt`;
      } else {
        content = gerarRelatorioErpDetalhadoHtml(payload);
        filename = `laudo_parametrizacao_erp_detalhado_${dateStr}.html`;
      }
    }

    if (asAttachment) {
      const headers: Record<string, string> = {
        'Content-Type': format === 'html' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Content-Disposition': `attachment; filename="${filename}"`,
      };
      if (format === 'html') {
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
