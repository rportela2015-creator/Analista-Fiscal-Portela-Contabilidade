import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getMapaD8 } from '@/lib/ai/ncm-server';
import { buscarTemplateMapeamentoErp } from '@/lib/db/estoque-cbs-repository';
import { parseCsvEstoqueErp } from '@/lib/fiscal/ingestao-estoque-erp';
import { detectarMapeamentoColunasErp } from '@/lib/fiscal/mapeador-colunas-erp';
import {
  MotorEstoqueCbsBridgeError,
  parsePlanilhaXlsxViaPython,
} from '@/lib/integracoes/estoque-cbs-python-runner';

export const dynamic = 'force-dynamic';

const MAX_ARQUIVO_BYTES = 15 * 1024 * 1024; // 15 MB

const DetectarTemplateBodySchema = z.object({
  empresaId: z.string().min(1).nullable().optional(),
  headers: z
    .array(z.string().max(255))
    .min(1, 'Lista de cabeçalhos não pode estar vazia')
    .max(500, 'Número máximo de colunas excedido (500).'),
  amostraLinhas: z
    .array(z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]))
    .max(100)
    .optional()
    .default([]),
});

function ehMagicZipXlsx(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) || (buf[2] === 0x05 && buf[3] === 0x06))
  );
}

export async function POST(req: NextRequest) {
  try {
    const contentType = String(req.headers.get('content-type') || '').toLowerCase();

    let empresaId: string | null = null;
    let headers: string[] = [];
    let amostraLinhas: Array<Record<string, unknown> | unknown[]> = [];
    let totalLinhasPreview: number | undefined;
    let abaSelecionada: string | undefined;
    let abasDisponiveis: string[] | undefined;

    if (contentType.includes('multipart/form-data')) {
      const contentLength = Number(req.headers.get('content-length') || 0);
      if (contentLength > MAX_ARQUIVO_BYTES * 2) {
        return NextResponse.json(
          { sucesso: false, mensagem: 'Payload excede o limite permitido (15 MB por arquivo).' },
          { status: 413 }
        );
      }

      const form = await req.formData();
      const empRaw = form.get('empresaId');
      if (typeof empRaw === 'string' && empRaw.trim()) {
        empresaId = empRaw.trim();
      }

      const arquivoPlanilha = form.get('planilha');
      if (!arquivoPlanilha || typeof arquivoPlanilha === 'string') {
        return NextResponse.json(
          { sucesso: false, mensagem: 'Campo multipart "planilha" (.csv ou .xlsx) é obrigatório.' },
          { status: 400 }
        );
      }
      if (arquivoPlanilha.size > MAX_ARQUIVO_BYTES) {
        return NextResponse.json(
          { sucesso: false, mensagem: 'Arquivo de planilha excede o limite de 15 MB.' },
          { status: 413 }
        );
      }

      const buf = Buffer.from(await arquivoPlanilha.arrayBuffer());
      const nome = (arquivoPlanilha.name || '').toLowerCase();
      const ehZipXlsx = ehMagicZipXlsx(buf);

      if (nome.endsWith('.xlsx') || ehZipXlsx) {
        const parsedXlsx = await parsePlanilhaXlsxViaPython(buf);
        headers = parsedXlsx.headers.filter((h) => h.trim().length > 0);
        amostraLinhas = parsedXlsx.linhas.slice(0, 50);
        totalLinhasPreview = parsedXlsx.totalLinhas;
        abaSelecionada = parsedXlsx.abaSelecionada;
        abasDisponiveis = parsedXlsx.abasDisponiveis;
      } else {
        const parsedCsv = parseCsvEstoqueErp(buf);
        headers = parsedCsv.headers.filter((h) => h.trim().length > 0);
        amostraLinhas = parsedCsv.linhas.slice(0, 50);
        totalLinhasPreview = parsedCsv.totalLinhas;
      }

      if (headers.length === 0) {
        return NextResponse.json(
          {
            sucesso: false,
            mensagem: 'Não foi possível identificar cabeçalhos válidos na planilha enviada.',
          },
          { status: 400 }
        );
      }
    } else {
      const bodyRaw = await req.text();
      if (Buffer.byteLength(bodyRaw, 'utf8') > MAX_ARQUIVO_BYTES) {
        return NextResponse.json(
          { sucesso: false, mensagem: 'Corpo JSON excede o limite permitido (15 MB).' },
          { status: 413 }
        );
      }
      let body: unknown;
      try {
        body = JSON.parse(bodyRaw || '{}');
      } catch {
        return NextResponse.json(
          { sucesso: false, mensagem: 'JSON malformado na detecção de template ERP.' },
          { status: 400 }
        );
      }
      const parsed = DetectarTemplateBodySchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          {
            sucesso: false,
            mensagem: 'Payload inválido para detecção de template ERP.',
            erros: parsed.error.issues,
          },
          { status: 400 }
        );
      }
      empresaId = parsed.data.empresaId ?? null;
      headers = parsed.data.headers;
      amostraLinhas = parsed.data.amostraLinhas;
      totalLinhasPreview = parsed.data.amostraLinhas.length;
    }

    let ncmsOficiaisSet: Set<string> | undefined;
    try {
      const mapaD8 = getMapaD8();
      ncmsOficiaisSet = new Set(mapaD8.keys());
    } catch {
      ncmsOficiaisSet = undefined;
    }

    const deteccao = detectarMapeamentoColunasErp({
      headers,
      amostraLinhas,
      ncmsOficiaisSet,
    });

    const headersSha256 = createHash('sha256')
      .update(deteccao.assinaturaCanonica)
      .digest('hex');

    let templateSalvo = null;
    try {
      templateSalvo = await buscarTemplateMapeamentoErp(empresaId, headersSha256);
    } catch {
      templateSalvo = null;
    }

    return NextResponse.json({
      sucesso: true,
      headersSha256,
      headers,
      totalLinhasPreview,
      ...(abaSelecionada ? { abaSelecionada } : {}),
      ...(abasDisponiveis ? { abasDisponiveis } : {}),
      templateSalvo,
      assinaturaCanonica: deteccao.assinaturaCanonica,
      presetDetectado: deteccao.presetDetectado,
      sugestoes: deteccao.sugestoes,
      mapeamentoSugerido: deteccao.mapeamentoSugerido,
      confiancaMedia: deteccao.confiancaMedia,
    });
  } catch (err) {
    if (err instanceof MotorEstoqueCbsBridgeError) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: 422 }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro ao detectar mapeamento de colunas ERP.' },
      { status: 500 }
    );
  }
}
