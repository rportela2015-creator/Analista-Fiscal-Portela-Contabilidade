import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  ErroRegraNegocioEstoqueCbs,
  confirmarReapuracaoConciliacaoSpedLote,
  obterLoteEstoqueCbs,
  salvarConciliacaoSpedLote,
} from '@/lib/db/estoque-cbs-repository';
import { MotorEstoqueCbsBridgeError } from '@/lib/fiscal/estoque-cbs-motor-bridge';
import { executarConciliacaoSpedCompleta } from '@/lib/fiscal/conciliacao-sped-estoque';
import {
  SpedInvalidoError,
  detectarTipoArquivoSped,
  parseBlocoHEfdIcmsIpi,
  parseBlocoKEfdIcmsIpi,
  parseEcdSaldosI155,
  parseEfdContribuicoesHistorica,
} from '@/lib/fiscal/parsers-sped-estoque';
import { executarApuracaoCompletaLoteEstoqueCbs } from '@/lib/integracoes/estoque-cbs-apurar-service';
import {
  ConciliarSpedOpcoesSchema,
  type ConciliarSpedOpcoesResolved,
  type ResultadoBlocoH,
  type ResultadoBlocoK,
  type ResultadoEcd,
  type ResultadoEfdContribuicoes,
  type SpedIdentificacaoArquivo,
} from '@/lib/types/credito-estoque';

export const dynamic = 'force-dynamic';

const MAX_ARQUIVO_BYTES = 15 * 1024 * 1024; // 15 MB por arquivo
const MAX_TOTAL_BYTES = 45 * 1024 * 1024; // 45 MB por requisição

interface RouteContext {
  params: Promise<{ id: string }>;
}

const ArquivoJsonSchema = z.object({
  nomeArquivo: z.string().trim().max(255).optional(),
  conteudo: z.string().min(1, 'Conteúdo SPED vazio.'),
});

const ConciliarSpedJsonBodySchema = z.object({
  arquivos: z.array(ArquivoJsonSchema).min(1, 'Informe ao menos um arquivo SPED/ECD.').max(24),
  opcoes: ConciliarSpedOpcoesSchema.optional(),
});

interface EntradaArquivoBruto {
  nomeArquivo: string;
  conteudo: string | Uint8Array;
  tamanhoBytes: number;
}

function parseBooleanForm(valor: FormDataEntryValue | null): boolean {
  if (typeof valor !== 'string') return false;
  return valor === 'true' || valor === '1' || valor === 'on';
}

function mesclarBlocoH(atual: ResultadoBlocoH | null, novo: ResultadoBlocoH): ResultadoBlocoH {
  if (!atual) return novo;
  return {
    ...atual,
    dtInv: novo.dtInv ?? atual.dtInv,
    motInv: novo.motInv ?? atual.motInv,
    vlInvTotal: novo.vlInvTotal ?? atual.vlInvTotal,
    itens0200: { ...atual.itens0200, ...novo.itens0200 },
    itensH010: [...atual.itensH010, ...novo.itensH010],
    alertas: Array.from(new Set([...atual.alertas, ...novo.alertas])),
  };
}

function mesclarBlocoK(atual: ResultadoBlocoK | null, novo: ResultadoBlocoK): ResultadoBlocoK {
  if (!atual) return novo;
  return {
    ...atual,
    itens0200: { ...atual.itens0200, ...novo.itens0200 },
    insumos0210: [...atual.insumos0210, ...novo.insumos0210],
    estoquesK200: [...atual.estoquesK200, ...novo.estoquesK200],
    ordensK230: [...atual.ordensK230, ...novo.ordensK230],
    consumosK235: [...atual.consumosK235, ...novo.consumosK235],
    alertas: Array.from(new Set([...atual.alertas, ...novo.alertas])),
  };
}

function mesclarEcd(atual: ResultadoEcd | null, novo: ResultadoEcd): ResultadoEcd {
  if (!atual) return novo;
  return {
    ...atual,
    contasI050: { ...atual.contasI050, ...novo.contasI050 },
    saldosI155: [...atual.saldosI155, ...novo.saldosI155],
    alertas: Array.from(new Set([...atual.alertas, ...novo.alertas])),
  };
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { id: loteId } = await context.params;
    if (!z.string().uuid().safeParse(loteId).success) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'LOTE_ID_INVALIDO',
          mensagem: 'Identificador do lote deve ser um UUID válido.',
        },
        { status: 400 }
      );
    }
    const contentType = request.headers.get('content-type') ?? '';

    const arquivosEntrada: EntradaArquivoBruto[] = [];
    let opcoes: ConciliarSpedOpcoesResolved = ConciliarSpedOpcoesSchema.parse({});

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const chaves = ['arquivos', 'arquivo', 'blocoH', 'blocoK', 'ecd', 'efdContribuicoes'];
      for (const chave of chaves) {
        const entradas = formData.getAll(chave);
        for (const entrada of entradas) {
          if (entrada && typeof entrada === 'object' && 'arrayBuffer' in entrada) {
            const file = entrada as File;
            if (file.size === 0) continue;
            if (file.size > MAX_ARQUIVO_BYTES) {
              return NextResponse.json(
                {
                  sucesso: false,
                  codigo: 'PAYLOAD_EXCEDIDO',
                  mensagem: `Arquivo "${file.name}" excede o limite máximo de 15 MB por arquivo.`,
                },
                { status: 413 }
              );
            }
            const bytes = new Uint8Array(await file.arrayBuffer());
            arquivosEntrada.push({
              nomeArquivo: file.name || `${chave}.txt`,
              conteudo: bytes,
              tamanhoBytes: file.size,
            });
          }
        }
      }

      const opcoesRaw = formData.get('opcoes');
      if (typeof opcoesRaw === 'string' && opcoesRaw.trim()) {
        opcoes = ConciliarSpedOpcoesSchema.parse(JSON.parse(opcoesRaw));
      } else {
        opcoes = ConciliarSpedOpcoesSchema.parse({
          aplicarBloqueioAntiDuploCredito: parseBooleanForm(
            formData.get('aplicarBloqueioAntiDuploCredito')
          ),
          aplicarEnriquecimentoBlocoHErp: parseBooleanForm(
            formData.get('aplicarEnriquecimentoBlocoHErp')
          ),
          aplicarSugestoesBlocoK: parseBooleanForm(formData.get('aplicarSugestoesBlocoK')),
          reapurarAposConciliar: parseBooleanForm(formData.get('reapurarAposConciliar')),
          responsavel:
            typeof formData.get('responsavel') === 'string' &&
            String(formData.get('responsavel')).trim().length >= 2
              ? String(formData.get('responsavel')).trim()
              : undefined,
        });
      }
    } else {
      const bodyRaw = await request.json();
      const bodyParsed = ConciliarSpedJsonBodySchema.parse(bodyRaw);
      opcoes = ConciliarSpedOpcoesSchema.parse(bodyParsed.opcoes ?? {});
      for (let i = 0; i < bodyParsed.arquivos.length; i += 1) {
        const arq = bodyParsed.arquivos[i];
        const tamanhoBytes = Buffer.byteLength(arq.conteudo, 'utf8');
        if (tamanhoBytes > MAX_ARQUIVO_BYTES) {
          return NextResponse.json(
            {
              sucesso: false,
              codigo: 'PAYLOAD_EXCEDIDO',
              mensagem: `Arquivo "${arq.nomeArquivo ?? `arquivo_${i + 1}.txt`}" excede o limite máximo de 15 MB.`,
            },
            { status: 413 }
          );
        }
        arquivosEntrada.push({
          nomeArquivo: arq.nomeArquivo || `arquivo_${i + 1}.txt`,
          conteudo: arq.conteudo,
          tamanhoBytes,
        });
      }
    }

    if (arquivosEntrada.length === 0) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'ARQUIVOS_AUSENTES',
          mensagem: 'Envie ao menos um arquivo SPED (.txt) de Bloco H, Bloco K, ECD ou EFD-Contribuições.',
        },
        { status: 400 }
      );
    }

    const totalBytes = arquivosEntrada.reduce((acc, a) => acc + a.tamanhoBytes, 0);
    if (totalBytes > MAX_TOTAL_BYTES) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'PAYLOAD_EXCEDIDO',
          mensagem: 'Tamanho acumulado dos arquivos SPED excede o limite de 45 MB por requisição.',
        },
        { status: 413 }
      );
    }

    const loteCompletoAntes = await obterLoteEstoqueCbs(loteId);
    if (!loteCompletoAntes) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'LOTE_NAO_ENCONTRADO',
          mensagem: `Lote "${loteId}" não encontrado.`,
        },
        { status: 404 }
      );
    }

    const arquivosProcessados: SpedIdentificacaoArquivo[] = [];
    let blocoH: ResultadoBlocoH | null = null;
    let blocoK: ResultadoBlocoK | null = null;
    let ecd: ResultadoEcd | null = null;
    const efdsContribuicoes: ResultadoEfdContribuicoes[] = [];

    for (const arq of arquivosEntrada) {
      const ident = detectarTipoArquivoSped(arq.conteudo, arq.nomeArquivo);
      if (ident.tipo === 'DESCONHECIDO') {
        throw new SpedInvalidoError(
          `Tipo de arquivo SPED não reconhecido para "${arq.nomeArquivo}". Verifique o registro |0000|.`,
          { nomeArquivo: arq.nomeArquivo }
        );
      }
      arquivosProcessados.push(ident);

      if (ident.tipo === 'EFD_ICMS_IPI') {
        const parsedH = parseBlocoHEfdIcmsIpi(arq.conteudo, arq.nomeArquivo);
        const parsedK = parseBlocoKEfdIcmsIpi(arq.conteudo, arq.nomeArquivo);
        if (parsedH.itensH010.length > 0 || parsedH.dtInv) {
          blocoH = mesclarBlocoH(blocoH, parsedH);
        }
        if (
          parsedK.insumos0210.length > 0 ||
          parsedK.ordensK230.length > 0 ||
          parsedK.estoquesK200.length > 0
        ) {
          blocoK = mesclarBlocoK(blocoK, parsedK);
        }
      } else if (ident.tipo === 'ECD') {
        const parsedEcd = parseEcdSaldosI155(arq.conteudo, arq.nomeArquivo);
        ecd = mesclarEcd(ecd, parsedEcd);
      } else if (ident.tipo === 'EFD_CONTRIBUICOES') {
        const parsedContrib = parseEfdContribuicoesHistorica(arq.conteudo, arq.nomeArquivo);
        efdsContribuicoes.push(parsedContrib);
      }
    }

    const responsavel = opcoes.responsavel ?? 'Conciliação SPED Determinística';
    const resultadoConciliacao = executarConciliacaoSpedCompleta({
      conciliacaoId: randomUUID(),
      executadoEm: new Date().toISOString(),
      responsavel,
      loteCompleto: loteCompletoAntes,
      arquivosProcessados,
      blocoH,
      blocoK,
      ecd,
      efdsContribuicoes,
    });

    let resultadoPersistido = await salvarConciliacaoSpedLote(
      loteId,
      resultadoConciliacao,
      opcoes
    );

    let apuracao: Awaited<ReturnType<typeof executarApuracaoCompletaLoteEstoqueCbs>> | null = null;
    if (opcoes.reapurarAposConciliar) {
      apuracao = await executarApuracaoCompletaLoteEstoqueCbs(loteId, {
        usuarioResponsavel: responsavel,
      });
      resultadoPersistido = await confirmarReapuracaoConciliacaoSpedLote(
        loteId,
        resultadoPersistido,
        responsavel
      );
    }

    const loteAtualizado = await obterLoteEstoqueCbs(loteId);

    return NextResponse.json({
      sucesso: true,
      conciliacao: resultadoPersistido,
      loteCompleto: loteAtualizado,
      apuracao,
    });
  } catch (err) {
    if (err instanceof MotorEstoqueCbsBridgeError) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: err.codigo,
          mensagem: err.message,
        },
        { status: 422 }
      );
    }
    if (err instanceof SpedInvalidoError) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: err.codigo,
          mensagem: err.message,
          detalhes: err.detalhes,
        },
        { status: 400 }
      );
    }
    if (err instanceof ErroRegraNegocioEstoqueCbs) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: err.codigo,
          mensagem: err.message,
        },
        { status: err.httpStatus }
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'VALIDACAO_INVALIDA',
          mensagem: 'Parâmetros inválidos na requisição de conciliação SPED.',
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
          mensagem: 'JSON malformado no corpo ou campo opcoes.',
        },
        { status: 400 }
      );
    }
    return NextResponse.json(
      {
        sucesso: false,
        codigo: 'ERRO_INTERNO',
        mensagem: 'Erro interno ao executar conciliação SPED/ECD do lote.',
      },
      { status: 500 }
    );
  }
}
