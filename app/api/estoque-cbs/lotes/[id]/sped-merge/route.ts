import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  obterLoteEstoqueCbs,
  registrarAuditoriaSpedModoBMerge,
} from '@/lib/db/estoque-cbs-repository';
import {
  mesclarEfdContribuicoesModoB,
  SpedModoBMergeError,
} from '@/lib/fiscal/exportador-efd-f150-merge';
import { normalizarCnpjAlfanumerico } from '@/lib/types/credito-estoque';

export const dynamic = 'force-dynamic';

const MAX_ARQUIVO_BYTES = 15 * 1024 * 1024; // 15 MB

interface RouteContext {
  params: Promise<{ id: string }>;
}

const MergeJsonBodySchema = z.object({
  efdBaseTexto: z.string().min(1, 'Conteúdo da EFD-Contribuições base obrigatório.'),
  substituirF150Existente: z.boolean().optional().default(false),
  format: z.enum(['txt', 'json']).optional().default('txt'),
  usuarioResponsavel: z.string().trim().min(2).max(120).optional(),
});

function sha256Buffer(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function parseBoolForm(v: FormDataEntryValue | null): boolean {
  if (typeof v !== 'string') return false;
  const s = v.trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'on';
}

export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'LOTE_ID_INVALIDO',
          mensagem: 'Identificador de lote inválido (UUID).',
        },
        { status: 400 }
      );
    }

    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(contentLength) && contentLength > MAX_ARQUIVO_BYTES + 262144) {
        return NextResponse.json(
          {
            sucesso: false,
            codigo: 'PAYLOAD_EXCEDIDO',
            mensagem: 'Corpo da requisição excede o limite de 15 MB para o merge SPED Modo B.',
          },
          { status: 413 }
        );
      }
    }

    const contentType = req.headers.get('content-type') ?? '';
    const url = new URL(req.url);
    const formatQuery = url.searchParams.get('format')?.trim().toLowerCase();

    let efdBaseConteudo: string | Uint8Array;
    let rawBytesParaHash: string | Uint8Array;
    let substituirF150Existente = false;
    let formato: 'txt' | 'json' = formatQuery === 'json' ? 'json' : 'txt';
    let usuarioResponsavel = 'SISTEMA';

    if (contentType.includes('multipart/form-data')) {
      let formData: FormData;
      try {
        formData = await req.formData();
      } catch {
        return NextResponse.json(
          {
            sucesso: false,
            codigo: 'MULTIPART_INVALIDO',
            mensagem: 'Corpo multipart/form-data malformado na requisição de merge SPED Modo B.',
          },
          { status: 400 }
        );
      }
      const entry = formData.get('efdBase') ?? formData.get('arquivo');

      if (!entry) {
        return NextResponse.json(
          {
            sucesso: false,
            codigo: 'EFD_BASE_AUSENTE',
            mensagem: 'Envie o arquivo EFD-Contribuições base no campo "efdBase".',
          },
          { status: 400 }
        );
      }

      if (typeof entry === 'string') {
        const bytesLen = Buffer.byteLength(entry, 'utf8');
        if (bytesLen > MAX_ARQUIVO_BYTES) {
          return NextResponse.json(
            {
              sucesso: false,
              codigo: 'PAYLOAD_EXCEDIDO',
              mensagem: 'A EFD-Contribuições base excede o limite de 15 MB.',
            },
            { status: 413 }
          );
        }
        efdBaseConteudo = entry;
        rawBytesParaHash = entry;
      } else {
        if (entry.size === 0) {
          return NextResponse.json(
            {
              sucesso: false,
              codigo: 'EFD_BASE_VAZIA',
              mensagem: 'Arquivo EFD-Contribuições base vazio.',
            },
            { status: 400 }
          );
        }
        if (entry.size > MAX_ARQUIVO_BYTES) {
          return NextResponse.json(
            {
              sucesso: false,
              codigo: 'PAYLOAD_EXCEDIDO',
              mensagem: `Arquivo "${entry.name}" excede o limite de 15 MB.`,
            },
            { status: 413 }
          );
        }
        const arrBytes = new Uint8Array(await entry.arrayBuffer());
        efdBaseConteudo = arrBytes;
        rawBytesParaHash = arrBytes;
      }

      substituirF150Existente = parseBoolForm(formData.get('substituirF150Existente'));
      const fmtForm = String(formData.get('format') ?? '').trim().toLowerCase();
      if (fmtForm === 'json') formato = 'json';
      else if (fmtForm === 'txt') formato = 'txt';

      const respForm = String(formData.get('usuarioResponsavel') ?? '').trim();
      if (respForm.length >= 2) usuarioResponsavel = respForm.slice(0, 120);
    } else {
      const rawText = await req.text();
      if (Buffer.byteLength(rawText, 'utf8') > MAX_ARQUIVO_BYTES + 262144) {
        return NextResponse.json(
          {
            sucesso: false,
            codigo: 'PAYLOAD_EXCEDIDO',
            mensagem: 'Corpo JSON excede o limite permitido de 15 MB.',
          },
          { status: 413 }
        );
      }
      const parsed = MergeJsonBodySchema.parse(JSON.parse(rawText || '{}'));
      if (Buffer.byteLength(parsed.efdBaseTexto, 'utf8') > MAX_ARQUIVO_BYTES) {
        return NextResponse.json(
          {
            sucesso: false,
            codigo: 'PAYLOAD_EXCEDIDO',
            mensagem: 'A EFD-Contribuições base excede o limite de 15 MB.',
          },
          { status: 413 }
        );
      }
      efdBaseConteudo = parsed.efdBaseTexto;
      rawBytesParaHash = parsed.efdBaseTexto;
      substituirF150Existente = parsed.substituirF150Existente;
      formato = formatQuery === 'json' ? 'json' : parsed.format;
      if (parsed.usuarioResponsavel) usuarioResponsavel = parsed.usuarioResponsavel;
    }

    const completo = await obterLoteEstoqueCbs(id);
    if (!completo) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'LOTE_NAO_ENCONTRADO',
          mensagem: 'Lote de estoque CBS não encontrado.',
        },
        { status: 404 }
      );
    }

    if (completo.agrupamentosF150.length === 0) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'LOTE_SEM_AGRUPAMENTO_F150',
          mensagem: 'Execute a apuração do lote antes de gerar o merge SPED Modo B.',
        },
        { status: 409 }
      );
    }

    const resultado = mesclarEfdContribuicoesModoB(completo, efdBaseConteudo, {
      substituirF150Existente,
    });

    if (!resultado.ok) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'ERRO_VALIDACAO_SPED_MERGE',
          mensagem: 'Falha na autovalidação estrutural pós-merge da EFD-Contribuições.',
          errosValidacao: resultado.errosValidacao,
        },
        { status: 409 }
      );
    }

    const sha256Base = sha256Buffer(rawBytesParaHash);
    const sha256Enriquecida = sha256Buffer(resultado.bytesLatin1);

    await registrarAuditoriaSpedModoBMerge(
      completo.lote.id,
      {
        sha256Base,
        sha256Enriquecida,
        substituirF150Existente,
        formatoSaida: formato,
        resumoMerge: resultado.resumoMerge as unknown as Record<string, unknown>,
      },
      usuarioResponsavel
    );

    if (formato === 'json') {
      return NextResponse.json({
        sucesso: true,
        resumoMerge: resultado.resumoMerge,
        espelho1980: resultado.espelho1980,
        avisos: resultado.avisos,
        validacaoPosMerge: resultado.validacaoPosMerge,
        linhasInjetadasPreview: resultado.linhasInjetadasPreview,
        sha256Base,
        sha256Enriquecida,
        txtConteudo: resultado.txtConteudo,
      });
    }

    const cnpjNome = normalizarCnpjAlfanumerico(completo.lote.cnpj_matriz).replace(/[^A-Z0-9]/g, '');
    const paNome = String(completo.lote.pa_competencia ?? '').replace(/[^0-9]/g, '');
    const filename = `efd_enriquecida_${cnpjNome || 'empresa'}_${paNome || '2027'}.txt`;
    const payloadBytes = new Uint8Array(resultado.bytesLatin1);

    return new Response(payloadBytes, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=iso-8859-1',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Content-Hash-Sha256': sha256Enriquecida,
        'X-Sped-Modo': 'B-MERGE',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    if (err instanceof SpedModoBMergeError) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: err.codigo,
          mensagem: err.message,
          detalhes: err.detalhes,
        },
        { status: err.httpStatus }
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'VALIDACAO_INVALIDA',
          mensagem: 'Parâmetros inválidos na requisição de merge SPED Modo B.',
          erros: err.issues,
        },
        { status: 400 }
      );
    }
    if (err instanceof SyntaxError) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'JSON_INVALIDO',
          mensagem: 'JSON malformado na requisição de merge SPED Modo B.',
        },
        { status: 400 }
      );
    }
    return NextResponse.json(
      {
        sucesso: false,
        codigo: 'ERRO_INTERNO',
        mensagem: 'Erro interno ao processar merge SPED Modo B.',
      },
      { status: 500 }
    );
  }
}
