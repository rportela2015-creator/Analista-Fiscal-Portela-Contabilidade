import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import {
  consultarResultadoLoteGnre,
  emitirLoteGnre,
  GnreClientError,
  resolverEndpointGnreSeguro,
  validarAutorizacaoGnreServidor,
} from '@/lib/server/gnre-webservice-client';
import { CertificadoA1Error, validarOrigemMesmaOrigem } from '@/lib/server/certificado-a1-vault';

export const dynamic = 'force-dynamic';

const MAX_PFX_BYTES = 512 * 1024;
const MAX_BODY_BYTES = 1024 * 1024;
const HeadersNoStore = { 'Cache-Control': 'no-store' };

const SchemaEmitir = z.object({
  ambiente: z.enum(['homologacao', 'producao']).default('homologacao'),
  ufFavorecida: z.string().trim().length(2).default('PR'),
  receita: z.string().trim().min(5).max(8),
  detalhamentoReceita: z.string().trim().max(10).optional(),
  cnpjObrigado: z.string().trim().min(14).max(18),
  ie: z.string().trim().max(20).optional(),
  razaoSocial: z.string().trim().min(1).max(120),
  municipioIbge: z.string().trim().max(10).optional(),
  numeroDocumento: z.string().trim().min(1).max(20),
  periodoReferencia: z.string().trim().regex(/^(0[1-9]|1[0-2])\/\d{4}$/, 'Use MM/AAAA (mês 01–12).'),
  dataVencimentoIso: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.'),
  valorPrincipal: z.coerce.number().finite(),
  divergenciaCnpj: z.boolean().default(false),
  confirmouCnpjDivergente: z.boolean().default(false),
  consultarResultadoInicial: z.boolean().default(false),
  empresaId: z.string().trim().max(80).optional(),
});

function parseBoolForm(val: FormDataEntryValue | null): boolean {
  const s = String(val ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'on';
}

export async function POST(req: NextRequest) {
  const rl = checkRateLimit(`gnre-emitir:${getClientIp(req)}`, { maxRequests: 15, windowMs: 60_000 });
  if (!rl.success) {
    return NextResponse.json({ erro: 'Limite de requisições excedido.' }, { status: 429, headers: { ...HeadersNoStore, 'Retry-After': '60' } });
  }
  if (!validarOrigemMesmaOrigem(req)) {
    return NextResponse.json({ erro: 'Origem da requisição não autorizada (CSRF).' }, { status: 403, headers: HeadersNoStore });
  }
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ erro: 'Corpo da requisição excede o limite de 1 MB.' }, { status: 413, headers: HeadersNoStore });
  }

  let pfxBuffer: Buffer | undefined;
  let passphrase: string | undefined;

  try {
    const ct = req.headers.get('content-type') || '';
    let raw: Record<string, unknown> = {};
    if (ct.includes('multipart/form-data')) {
      const fd = await req.formData();
      raw = {
        ambiente: String(fd.get('ambiente') ?? 'homologacao'),
        ufFavorecida: String(fd.get('ufFavorecida') ?? 'PR'),
        receita: String(fd.get('receita') ?? ''),
        detalhamentoReceita: String(fd.get('detalhamentoReceita') ?? '') || undefined,
        cnpjObrigado: String(fd.get('cnpjObrigado') ?? ''),
        ie: String(fd.get('ie') ?? '') || undefined,
        razaoSocial: String(fd.get('razaoSocial') ?? ''),
        municipioIbge: String(fd.get('municipioIbge') ?? '') || undefined,
        numeroDocumento: String(fd.get('numeroDocumento') ?? ''),
        periodoReferencia: String(fd.get('periodoReferencia') ?? ''),
        dataVencimentoIso: String(fd.get('dataVencimentoIso') ?? ''),
        valorPrincipal: fd.get('valorPrincipal'),
        divergenciaCnpj: parseBoolForm(fd.get('divergenciaCnpj')),
        confirmouCnpjDivergente: parseBoolForm(fd.get('confirmouCnpjDivergente')),
        consultarResultadoInicial: parseBoolForm(fd.get('consultarResultadoInicial')),
        empresaId: String(fd.get('empresaId') ?? '') || undefined,
      };
      passphrase = String(fd.get('senhaPfx') ?? '') || undefined;
      const certFile = fd.get('certificadoPfx');
      if (certFile && typeof certFile !== 'string') {
        if (certFile.size > MAX_PFX_BYTES) {
          return NextResponse.json({ erro: 'Certificado .pfx excede o limite de 512 KB.' }, { status: 400, headers: HeadersNoStore });
        }
        pfxBuffer = Buffer.from(await certFile.arrayBuffer());
      }
    } else {
      raw = (await req.json()) as Record<string, unknown>;
    }

    const parsed = SchemaEmitir.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ erro: 'Dados inválidos para emissão GNRE.', detalhes: parsed.error.flatten() }, { status: 400, headers: HeadersNoStore });
    }
    const d = parsed.data;

    // Travas obrigatórias (antes de abrir conexão mTLS)
    resolverEndpointGnreSeguro(d.ambiente, 'loteRecepcao');
    if (d.divergenciaCnpj && !d.confirmouCnpjDivergente) {
      return NextResponse.json(
        { sucesso: false, erro: 'Emissão bloqueada: CNPJ da empresa ativa diverge do XML sem confirmação explícita.' },
        { status: 422, headers: HeadersNoStore }
      );
    }
    if (d.valorPrincipal <= 0) {
      return NextResponse.json(
        { sucesso: false, erro: 'Emissão bloqueada: valor principal deve ser maior que zero.' },
        { status: 422, headers: HeadersNoStore }
      );
    }
    const authRes = validarAutorizacaoGnreServidor(req, {
      usaCertificadoServidor: !pfxBuffer && !d.empresaId,
      ambiente: d.ambiente,
    });
    if (!authRes.ok) {
      return NextResponse.json({ sucesso: false, erro: authRes.erro }, { status: authRes.status, headers: HeadersNoStore });
    }

    // Cópia separada caso façamos consulta inicial em seguida (pois emitirLoteGnre zera o buffer recebido)
    const pfxParaConsulta = pfxBuffer ? Buffer.from(pfxBuffer) : undefined;
    try {
      const recepcao = await emitirLoteGnre(
        {
          ambiente: d.ambiente,
          ufFavorecida: d.ufFavorecida,
          receita: d.receita,
          detalhamentoReceita: d.detalhamentoReceita,
          cnpjObrigado: d.cnpjObrigado,
          ie: d.ie,
          razaoSocial: d.razaoSocial,
          municipioIbge: d.municipioIbge,
          numeroDocumento: d.numeroDocumento,
          periodoReferencia: d.periodoReferencia,
          dataVencimentoIso: d.dataVencimentoIso,
          valorPrincipal: d.valorPrincipal,
        },
        { pfxBuffer, passphrase, empresaId: d.empresaId }
      );

      let resultadoInicial = null;
      let consultaErro: string | null = null;
      if (d.consultarResultadoInicial && recepcao.numeroRecibo) {
        try {
          const esperaMs = Math.min(Math.max(recepcao.tempoEstimadoProcMs || 1500, 500), 5000);
          await new Promise((r) => setTimeout(r, esperaMs));
          resultadoInicial = await consultarResultadoLoteGnre(
            { ambiente: d.ambiente, numeroRecibo: recepcao.numeroRecibo, incluirPdfGuias: true },
            { pfxBuffer: pfxParaConsulta, passphrase, empresaId: d.empresaId }
          );
        } catch (errConsulta) {
          consultaErro =
            errConsulta instanceof Error
              ? errConsulta.message
              : 'Lote recebido, mas consulta inicial falhou; consulte manualmente pelo número do recibo.';
        }
      }

      return NextResponse.json(
        {
          sucesso: true,
          recepcao,
          ...(resultadoInicial ? { resultado: resultadoInicial } : {}),
          ...(consultaErro ? { consultaErro } : {}),
        },
        { status: 200, headers: HeadersNoStore }
      );
    } finally {
      if (pfxParaConsulta) pfxParaConsulta.fill(0);
    }
  } catch (err) {
    const status = err instanceof GnreClientError ? err.statusCode : err instanceof CertificadoA1Error ? err.statusCode : 502;
    const msg = (err instanceof GnreClientError || err instanceof CertificadoA1Error) ? err.message : 'Falha ao emitir lote GNRE.';
    return NextResponse.json({ sucesso: false, erro: msg }, { status, headers: HeadersNoStore });
  } finally {
    if (pfxBuffer) pfxBuffer.fill(0);
    passphrase = undefined;
  }
}
