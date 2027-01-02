import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  obterLoteEstoqueCbs,
  registrarAuditoriaDossieGerado,
} from '@/lib/db/estoque-cbs-repository';
import {
  consolidarProdutosEstoqueCbs,
  extrairTrilhaOverridesLote,
} from '@/lib/fiscal/estoque-cbs-consolidacao';
import { getNormasEstoqueCbs } from '@/lib/fiscal/estoque-cbs-normas';
import {
  adaptarLoteCompletoParaSped,
  gerarIntegracaoSpedF150,
} from '@/lib/fiscal/exportador-efd-f150';
import { validarIntegridadeEstruturalEfdMerge } from '@/lib/fiscal/exportador-efd-f150-merge';
import { converterDataSpedParaIso, normalizarCnpjSped } from '@/lib/fiscal/parsers-sped-estoque';
import { gerarRelatorioExecutivoEstoqueHtml } from '@/lib/fiscal/relatorio-estoque-html';
import {
  defaultEstoqueDossieStorage,
  DossiePathInvalidoError,
  DossieWormJaExisteError,
} from '@/lib/integracoes/estoque-cbs-dossie-storage';
import {
  gerarDossieEstoqueCbsViaPython,
  MotorEstoqueCbsBridgeError,
} from '@/lib/integracoes/estoque-cbs-python-runner';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const MAX_EFD_ENRIQUECIDA_BYTES = 16 * 1024 * 1024; // 16 MB (acomoda EFD base <= 15 MB após injeção)

function contemRegistro1980Sped(texto: string): boolean {
  const semBom = texto.replace(/^\uFEFF/, '');
  for (const linha of semBom.split(/\r?\n/)) {
    const t = linha.trim();
    if (!t.startsWith('|')) continue;
    const partes = t.split('|');
    if ((partes[1] ?? '').trim() === '1980') return true;
  }
  return false;
}

const GerarDossieBodySchema = z
  .object({
    responsavelTecnico: z.string().trim().max(120).optional(),
    crcResponsavel: z.string().trim().max(40).optional(),
    usuarioResponsavel: z.string().trim().max(120).optional(),
    efdEnriquecidaTxt: z.string().max(MAX_EFD_ENRIQUECIDA_BYTES).optional(),
  })
  .optional()
  .default({});

function normDateIso(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
}

function normTsIso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  return String(v ?? '');
}

export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Identificador de lote inválido (UUID).' },
        { status: 400 }
      );
    }

    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(contentLength) && contentLength > MAX_EFD_ENRIQUECIDA_BYTES + 262144) {
        return NextResponse.json(
          { sucesso: false, codigo: 'PAYLOAD_EXCEDIDO', mensagem: 'Corpo da requisição excede o limite de 16 MB.' },
          { status: 413 }
        );
      }
    }

    let bodyObj: unknown = {};
    try {
      const txt = await req.text();
      if (Buffer.byteLength(txt, 'utf8') > MAX_EFD_ENRIQUECIDA_BYTES + 262144) {
        return NextResponse.json(
          { sucesso: false, codigo: 'PAYLOAD_EXCEDIDO', mensagem: 'Corpo JSON excede o limite de 16 MB.' },
          { status: 413 }
        );
      }
      if (txt.trim()) bodyObj = JSON.parse(txt);
    } catch {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Corpo JSON inválido.' },
        { status: 400 }
      );
    }

    const parsedBody = GerarDossieBodySchema.safeParse(bodyObj);
    if (!parsedBody.success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Parâmetros inválidos.', erros: parsedBody.error.issues },
        { status: 400 }
      );
    }

    const completo = await obterLoteEstoqueCbs(id);
    if (!completo) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote de estoque CBS não encontrado.' },
        { status: 404 }
      );
    }

    if (
      completo.lote.status_lote === 'RASCUNHO' ||
      !completo.lote.content_hash_sha256 ||
      completo.agrupamentosF150.length === 0
    ) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'LOTE_NAO_APURADO_PARA_DOSSIE',
          mensagem: 'O lote deve estar apurado com agrupamentos F150 antes da emissão do Dossiê WORM.',
        },
        { status: 409 }
      );
    }

    if (
      defaultEstoqueDossieStorage.verificarExistenciaPorHash(
        completo.lote.cnpj_matriz,
        completo.lote.id,
        completo.lote.content_hash_sha256
      )
    ) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'DOSSIE_WORM_JA_EXISTE',
          mensagem: 'Dossiê WORM já finalizado para este hash. Sobrescrita bloqueada.',
        },
        { status: 409 }
      );
    }

    const sped = gerarIntegracaoSpedF150(adaptarLoteCompletoParaSped(completo), {
      permitirSnapshotHistorico: Boolean(completo.lote.ja_transmitiu_f150),
    });
    if (!sped.ok) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'ERRO_VALIDACAO_SPED_F150',
          mensagem: 'Não foi possível gerar o dossiê devido a inconsistências no SPED F150.',
          errosValidacao: sped.errosValidacao,
        },
        { status: 409 }
      );
    }

    const relatorioHtml = gerarRelatorioExecutivoEstoqueHtml(completo, {
      responsavelTecnico: parsedBody.data.responsavelTecnico,
      crcResponsavel: parsedBody.data.crcResponsavel,
    });
    const catalogo = getNormasEstoqueCbs();
    const resumoPorProduto = consolidarProdutosEstoqueCbs(completo);
    const trilhaOverrides = extrairTrilhaOverridesLote(completo);

    const efdEnriquecidaTxt = parsedBody.data.efdEnriquecidaTxt?.trim()
      ? parsedBody.data.efdEnriquecidaTxt.replace(/^\uFEFF/, '')
      : undefined;
    if (efdEnriquecidaTxt) {
      if (Buffer.byteLength(efdEnriquecidaTxt, 'utf8') > MAX_EFD_ENRIQUECIDA_BYTES) {
        return NextResponse.json(
          {
            sucesso: false,
            codigo: 'PAYLOAD_EXCEDIDO',
            mensagem: 'efdEnriquecidaTxt excede o limite máximo permitido de 16 MB.',
          },
          { status: 413 }
        );
      }
      if (contemRegistro1980Sped(efdEnriquecidaTxt)) {
        return NextResponse.json(
          {
            sucesso: false,
            codigo: 'VIOLACAO_SPED_1980',
            mensagem: 'efdEnriquecidaTxt não pode conter registro |1980| (gerado exclusivamente pelo PGE).',
          },
          { status: 409 }
        );
      }
      const validacaoEfd = validarIntegridadeEstruturalEfdMerge(efdEnriquecidaTxt);
      if (!validacaoEfd.ok) {
        return NextResponse.json(
          {
            sucesso: false,
            codigo: 'EFD_ENRIQUECIDA_INVALIDA',
            mensagem: 'efdEnriquecidaTxt falhou na validação estrutural SPED pós-merge.',
            errosValidacao: validacaoEfd.erros,
          },
          { status: 409 }
        );
      }
      const linha0000 = efdEnriquecidaTxt.split(/\r?\n/).find((l) => l.trim().startsWith('|'));
      const c0000 = (linha0000 ?? '').trim().split('|');
      const cnpjEfd = normalizarCnpjSped(c0000[9]);
      const dtIniIso = converterDataSpedParaIso(c0000[6]);
      const paEfd = dtIniIso ? `${dtIniIso.slice(5, 7)}${dtIniIso.slice(0, 4)}` : '';
      const cnpjLote = normalizarCnpjSped(completo.lote.cnpj_matriz);
      const paLote = String(completo.lote.pa_competencia ?? '').trim();
      if ((cnpjLote && cnpjEfd !== cnpjLote) || (paLote && paEfd !== paLote)) {
        return NextResponse.json(
          {
            sucesso: false,
            codigo: 'EFD_ENRIQUECIDA_LOTE_DIVERGENTE',
            mensagem: `efdEnriquecidaTxt (${cnpjEfd}/${paEfd}) diverge do lote (${cnpjLote}/${paLote}).`,
          },
          { status: 409 }
        );
      }
    }

    const payloadPython: Record<string, unknown> = {
      lote: completo.lote,
      estabelecimentos: completo.estabelecimentos,
      itens: completo.itens,
      parcelas: completo.parcelas.map((p) => ({
        ...p,
        dt_emissao: normDateIso(p.dt_emissao),
        dt_entrada: normDateIso(p.dt_entrada),
      })),
      detalhesImportacao: completo.detalhesImportacao.map((d) => ({
        ...d,
        data_importacao: normDateIso(d.data_importacao),
      })),
      composicoes: completo.composicoes,
      processos: completo.processos.map((pr) => ({
        ...pr,
        dt_transito_em_julgado: normDateIso(pr.dt_transito_em_julgado),
        dt_sent_adm: normDateIso(pr.dt_sent_adm),
      })),
      eventos: completo.eventos.map((ev) => ({
        ...ev,
        dt_emissao_origem: normDateIso(ev.dt_emissao_origem),
        dt_hora_evento: normTsIso(ev.dt_hora_evento),
      })),
      agrupamentosF150: completo.agrupamentosF150,
      memorias: completo.memorias,
      cronograma12x: completo.cronograma12x,
      movimentacoes: completo.movimentacoes.map((m) => ({
        ...m,
        created_at: normTsIso(m.created_at),
      })),
      auditoriaLog: completo.auditoriaLog.map((a) => ({
        ...a,
        created_at: normTsIso(a.created_at),
      })),
      relatorioHtml,
      spedTxt: sped.txtConteudo,
      efdEnriquecidaTxt,
      espelho1980: sped.espelho1980,
      resumoPorProduto,
      trilhaOverrides,
      conciliacaoSped: completo.ultimaConciliacaoSped ?? null,
      regrasAplicadas: catalogo.regras_fiscais,
      validacoesExecutadas: {
        spedResumoLinhas: sped.resumoLinhas,
        spedAlertas: sped.alertas,
        processosOmitidosSemTransito: sped.processosOmitidosSemTransito,
      },
    };

    const gerado = await gerarDossieEstoqueCbsViaPython(payloadPython);

    const metadata = await defaultEstoqueDossieStorage.salvarDossieWorm({
      cnpj: completo.lote.cnpj_matriz,
      loteId: completo.lote.id,
      contentHashSha256: completo.lote.content_hash_sha256,
      zipBuffer: gerado.zipBuffer,
      zipSha256: gerado.zipSha256,
      manifesto: gerado.manifesto,
      hashesSha256Txt: gerado.hashesSha256Txt,
    });

    await registrarAuditoriaDossieGerado(
      completo.lote.id,
      parsedBody.data.usuarioResponsavel ?? completo.lote.aprovado_por ?? 'SISTEMA',
      {
        nomeArquivoZip: metadata.nomeArquivoZip,
        contentHashSha256: metadata.contentHashSha256,
        zipSha256: metadata.zipSha256,
        tamanhoBytes: metadata.tamanhoBytes,
      }
    );

    const { caminhoAbsolutoZip: _omitirAbsPath, ...dossiePublico } = metadata;

    return NextResponse.json(
      {
        sucesso: true,
        dossie: dossiePublico,
        manifesto: gerado.manifesto,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof DossieWormJaExisteError) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: 409 }
      );
    }
    if (err instanceof DossiePathInvalidoError) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: 400 }
      );
    }
    if (err instanceof MotorEstoqueCbsBridgeError) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: 422 }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro interno ao gerar dossiê digital ZIP.' },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Identificador de lote inválido (UUID).' },
        { status: 400 }
      );
    }

    const completo = await obterLoteEstoqueCbs(id);
    if (!completo) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote de estoque CBS não encontrado.' },
        { status: 404 }
      );
    }

    const url = new URL(req.url);
    const hashQuery = url.searchParams.get('hash') ?? undefined;

    const leitura = await defaultEstoqueDossieStorage.obterDossieWorm(
      completo.lote.cnpj_matriz,
      completo.lote.id,
      hashQuery
    );

    if (!leitura) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'DOSSIE_NAO_GERADO',
          mensagem: 'Nenhum dossiê WORM encontrado para este lote; execute POST /dossie primeiro.',
        },
        { status: 404 }
      );
    }

    const nomeSanitizado = leitura.metadata.nomeArquivoZip.replace(/[^A-Za-z0-9_.-]/g, '_');
    const bodyBytes = new Uint8Array(leitura.zipBuffer);

    return new Response(bodyBytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${nomeSanitizado}"`,
        'X-Content-Hash-Sha256': leitura.metadata.contentHashSha256,
        'X-Zip-Sha256': leitura.metadata.zipSha256,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    if (err instanceof DossiePathInvalidoError) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro interno ao baixar dossiê digital ZIP.' },
      { status: 500 }
    );
  }
}
