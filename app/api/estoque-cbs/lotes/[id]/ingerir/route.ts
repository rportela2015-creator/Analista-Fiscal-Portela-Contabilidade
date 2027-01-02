import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getMapaD8 } from '@/lib/ai/ncm-server';
import {
  ErroRegraNegocioEstoqueCbs,
  obterLoteEstoqueCbs,
  salvarEstabelecimentosEItensEmLote,
  salvarProcessosEEventos,
} from '@/lib/db/estoque-cbs-repository';
import { detectarConflitoRegimeCumulativo } from '@/lib/fiscal/estoque-cbs-consolidacao';
import {
  converterLinhasParaEntidadesEstoque,
  parseCsvEstoque,
} from '@/lib/fiscal/ingestao-estoque-erp';
import {
  detectarMapeamentoColunasErp,
  type CampoDestinoEstoqueErp,
} from '@/lib/fiscal/mapeador-colunas-erp';
import { enriquecerEstoqueComXmls } from '@/lib/fiscal/enriquecimento-xml-estoque';
import {
  MotorEstoqueCbsBridgeError,
  parsePlanilhaXlsxViaPython,
} from '@/lib/integracoes/estoque-cbs-python-runner';
import { executarApuracaoCompletaLoteEstoqueCbs } from '@/lib/integracoes/estoque-cbs-apurar-service';
import {
  EventoEstoqueInputSchema,
  ProcessoReferenciadoInputSchema,
} from '@/lib/types/credito-estoque';

export const dynamic = 'force-dynamic';

const MAX_ARQUIVO_BYTES = 15 * 1024 * 1024; // 15 MB por arquivo
const MAX_MULTIPART_TOTAL_BYTES = MAX_ARQUIVO_BYTES * 4; // margem para múltiplos XMLs
const MAX_JSON_BODY_BYTES = Math.ceil(MAX_ARQUIVO_BYTES * 1.4) + 1024 * 1024; // margem para xlsxBase64

function ehMagicZipXlsx(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) || (buf[2] === 0x05 && buf[3] === 0x06))
  );
}

interface RouteContext {
  params: Promise<{ id: string }>;
}

const CampoDestinoZod = z.enum([
  'cnpj_estabelecimento',
  'cod_deposito',
  'id_item_sku',
  'descricao_item',
  'ncm',
  'is_imovel',
  'tipo_item_sped',
  'ind_prop',
  'condicao_estado_bem',
  'unidade_medida',
  'quantidade',
  'custo_unitario_irpj',
  'custo_total_irpj',
  'ajuste_vrl_avp',
  'cod_cta',
  'ativo_contrato_concessionaria',
  'origem_aquisicao',
  'modalidade_aliquota',
  'tipo_fornecedor',
  'cnpj_cpf_fornecedor',
  'tipo_doc_fiscal',
  'chave_doc',
  'dt_emissao',
  'dt_entrada',
  'status_sefaz',
  'doc_fiscal_idoneo',
  'regime_comprador_aquisicao',
  'regime_entrada_pis_cofins',
  'apropriou_cred_2024_2026',
  'pct_elegivel_abertura',
  'qtd_parcela',
  'custo_irpj_parcela',
  'desc_est_codigo',
  'cst_pis',
  'cst_cofins',
  'cst_pis_entrada',
  'cst_cofins_entrada',
  'dt_aquisicao',
  'em_transito',
  'custo_mo_ggf_expurgo',
  'valor_devolucao_pre_envio',
  'numero_di_duimp',
  'item_documento_importacao',
  'data_importacao',
  'unidade_tributacao_imp',
  'fator_conversao_unid',
  'quantidade_importada',
  'quantidade_saldo_elegivel',
  'valor_aduaneiro',
  'pis_imp_efetivamente_pago',
  'cofins_imp_paga_bruta',
  'adicional_cofins_art8_p21_pago',
  'aliq_pis_imp',
  'aliq_cofins_imp_cheia',
  'comprovante_recolhimento',
  'tipo_componente',
  'descricao_componente',
  'quantidade_empregada',
  'custo_empregado',
]);

const MapeamentoRecordZod = z.record(z.string(), CampoDestinoZod.nullable().optional());

const IngestaoJsonBodySchema = z.object({
  csvText: z.string().optional(),
  xlsxBase64: z.string().optional(),
  headers: z.array(z.string()).optional(),
  linhas: z.array(z.record(z.string(), z.string())).optional(),
  mapeamento: MapeamentoRecordZod.optional(),
  xmls: z.array(z.string()).optional().default([]),
  reconstruirParcelasPorXml: z.boolean().optional().default(false),
  apurarAposIngerir: z.boolean().optional().default(false),
  processos: z.array(ProcessoReferenciadoInputSchema).optional().default([]),
  eventos: z.array(EventoEstoqueInputSchema).optional().default([]),
});

function parseJsonSeguro(raw: string, campo: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new ErroRegraNegocioEstoqueCbs(
      'JSON_INVALIDO',
      400,
      `JSON malformado no campo "${campo}".`
    );
  }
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

    const contentLength = Number(req.headers.get('content-length') || 0);
    if (contentLength > MAX_MULTIPART_TOTAL_BYTES) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Payload excede o limite total permitido (60 MB; máx. 15 MB por arquivo).' },
        { status: 413 }
      );
    }

    const completo = await obterLoteEstoqueCbs(id);
    if (!completo) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Lote não encontrado.' },
        { status: 404 }
      );
    }

    if (completo.lote.status_lote === 'APROVADO' || completo.lote.status_lote === 'TRANSMITIDO') {
      return NextResponse.json(
        {
          sucesso: false,
          codigo: 'CONFLITO_LOTE_BLOQUEADO',
          mensagem: `Lote em status ${completo.lote.status_lote} está bloqueado para nova ingestão.`,
        },
        { status: 409 }
      );
    }

    const contentType = String(req.headers.get('content-type') || '').toLowerCase();

    let headers: string[] = [];
    let linhas: Array<Record<string, string>> = [];
    let abaSelecionada: string | undefined;
    let abasDisponiveis: string[] | undefined;
    let mapeamentoExplicito: Record<string, CampoDestinoEstoqueErp | null | undefined> | undefined;
    let xmls: string[] = [];
    let reconstruirParcelasPorXml = false;
    let apurarAposIngerir = false;
    let processos: z.input<typeof ProcessoReferenciadoInputSchema>[] = [];
    let eventosManuais: z.input<typeof EventoEstoqueInputSchema>[] = [];

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const arquivoPlanilha = form.get('planilha');
      if (arquivoPlanilha && typeof arquivoPlanilha !== 'string') {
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
          headers = parsedXlsx.headers;
          linhas = parsedXlsx.linhas;
          abaSelecionada = parsedXlsx.abaSelecionada;
          abasDisponiveis = parsedXlsx.abasDisponiveis;
        } else {
          const parsedCsv = parseCsvEstoque(buf);
          headers = parsedCsv.headers;
          linhas = parsedCsv.linhas;
        }
      }

      const mapRaw = form.get('mapeamentoJson');
      if (typeof mapRaw === 'string' && mapRaw.trim()) {
        const mapJson = parseJsonSeguro(mapRaw, 'mapeamentoJson');
        mapeamentoExplicito = MapeamentoRecordZod.parse(mapJson) as Record<
          string,
          CampoDestinoEstoqueErp | null | undefined
        >;
      }

      const recRaw = form.get('reconstruirParcelasPorXml');
      reconstruirParcelasPorXml = String(recRaw || '').toLowerCase() === 'true';

      const apurarRaw = form.get('apurarAposIngerir');
      apurarAposIngerir = String(apurarRaw || '').trim().toLowerCase() === 'true';

      const xmlEntries = form.getAll('xmls');
      for (const entry of xmlEntries) {
        if (typeof entry === 'string') {
          if (Buffer.byteLength(entry, 'utf8') > MAX_ARQUIVO_BYTES) {
            return NextResponse.json(
              { sucesso: false, mensagem: 'XML excede o limite de 15 MB.' },
              { status: 413 }
            );
          }
          xmls.push(entry);
        } else {
          if (entry.size > MAX_ARQUIVO_BYTES) {
            return NextResponse.json(
              { sucesso: false, mensagem: `Arquivo XML "${entry.name}" excede o limite de 15 MB.` },
              { status: 413 }
            );
          }
          xmls.push(await entry.text());
        }
      }

      const procRaw = form.get('processosJson');
      if (typeof procRaw === 'string' && procRaw.trim()) {
        processos = z
          .array(ProcessoReferenciadoInputSchema)
          .parse(parseJsonSeguro(procRaw, 'processosJson'));
      }
      const evRaw = form.get('eventosJson');
      if (typeof evRaw === 'string' && evRaw.trim()) {
        eventosManuais = z
          .array(EventoEstoqueInputSchema)
          .parse(parseJsonSeguro(evRaw, 'eventosJson'));
      }
    } else {
      const bodyRaw = await req.text();
      if (Buffer.byteLength(bodyRaw, 'utf8') > MAX_JSON_BODY_BYTES) {
        return NextResponse.json(
          { sucesso: false, mensagem: 'Corpo JSON excede o limite máximo permitido (15 MB decodificado).' },
          { status: 413 }
        );
      }
      const jsonObj = parseJsonSeguro(bodyRaw || '{}', 'body');
      const parsedBody = IngestaoJsonBodySchema.safeParse(jsonObj);
      if (!parsedBody.success) {
        return NextResponse.json(
          {
            sucesso: false,
            mensagem: 'Payload de ingestão inválido.',
            erros: parsedBody.error.issues,
          },
          { status: 400 }
        );
      }

      const d = parsedBody.data;
      if (d.xlsxBase64) {
        const buf = Buffer.from(d.xlsxBase64, 'base64');
        if (buf.byteLength > MAX_ARQUIVO_BYTES) {
          return NextResponse.json(
            { sucesso: false, mensagem: 'Arquivo XLSX excede o limite de 15 MB.' },
            { status: 413 }
          );
        }
        const parsedXlsx = await parsePlanilhaXlsxViaPython(buf);
        headers = parsedXlsx.headers;
        linhas = parsedXlsx.linhas;
        abaSelecionada = parsedXlsx.abaSelecionada;
        abasDisponiveis = parsedXlsx.abasDisponiveis;
      } else if (d.csvText) {
        if (Buffer.byteLength(d.csvText, 'utf8') > MAX_ARQUIVO_BYTES) {
          return NextResponse.json(
            { sucesso: false, mensagem: 'Conteúdo CSV excede o limite de 15 MB.' },
            { status: 413 }
          );
        }
        const parsedCsv = parseCsvEstoque(d.csvText);
        headers = parsedCsv.headers;
        linhas = parsedCsv.linhas;
      } else if (d.linhas) {
        linhas = d.linhas;
        headers = d.headers ?? (d.linhas[0] ? Object.keys(d.linhas[0]) : []);
      }

      mapeamentoExplicito = d.mapeamento as Record<string, CampoDestinoEstoqueErp | null> | undefined;
      xmls = d.xmls;
      reconstruirParcelasPorXml = d.reconstruirParcelasPorXml;
      apurarAposIngerir = d.apurarAposIngerir;
      processos = d.processos;
      eventosManuais = d.eventos;
    }

    let ncmsOficiaisSet: Set<string> | undefined;
    try {
      ncmsOficiaisSet = new Set(getMapaD8().keys());
    } catch {
      ncmsOficiaisSet = undefined;
    }

    const temMapeamentoValido =
      mapeamentoExplicito != null &&
      Object.values(mapeamentoExplicito).some(
        (v) => typeof v === 'string' && v.trim().length > 0
      );

    const mapeamentoResolvido = temMapeamentoValido
      ? (mapeamentoExplicito as Record<string, CampoDestinoEstoqueErp | null | undefined>)
      : detectarMapeamentoColunasErp({
          headers,
          amostraLinhas: linhas.slice(0, 50),
          ncmsOficiaisSet,
        }).mapeamentoSugerido;

    const convertido = converterLinhasParaEntidadesEstoque({
      lote: completo.lote,
      linhas,
      mapeamento: mapeamentoResolvido,
      ncmsOficiaisSet,
    });

    if (convertido.itens.length === 0) {
      return NextResponse.json(
        {
          sucesso: false,
          error: 'Nenhuma linha válida encontrada para ingestão.',
          mensagem: 'Nenhuma linha válida encontrada para ingestão.',
          codigo: 'INGESTAO_ZERO_ITENS_VALIDOS',
          totalLinhasLidas: linhas.length,
          ...(abaSelecionada ? { abaSelecionada } : {}),
          ...(abasDisponiveis ? { abasDisponiveis } : {}),
          quarentena: convertido.quarentena,
          alertas: convertido.alertas,
          headersDetectados: headers,
          mapeamentoUsado: mapeamentoResolvido,
        },
        { status: 422 }
      );
    }

    let enriquecimento = null;
    let parcelasFinais = convertido.parcelas;
    const eventosFinais = [...eventosManuais];

    if (xmls.length > 0) {
      enriquecimento = enriquecerEstoqueComXmls({
        lote: { metodo_custeio: completo.lote.metodo_custeio },
        itens: convertido.itens,
        parcelas: convertido.parcelas,
        xmls,
        reconstruirParcelasPorXml,
      });
      parcelasFinais = enriquecimento.parcelasAtualizadas;
      eventosFinais.push(...enriquecimento.eventosGerados);
    }

    const cargaResumo = await salvarEstabelecimentosEItensEmLote(
      id,
      convertido.estabelecimentos,
      convertido.itens,
      parcelasFinais,
      convertido.detalhesImportacao,
      convertido.composicoes,
      'INGESTAO_API_E4'
    );

    const procEvResumo =
      processos.length > 0 || eventosFinais.length > 0
        ? await salvarProcessosEEventos(id, processos, eventosFinais, 'INGESTAO_API_E4')
        : { processosSalvos: 0, eventosSalvos: 0 };

    const conflitoRegimeCumulativo = detectarConflitoRegimeCumulativo(
      completo.lote,
      parcelasFinais as unknown as Array<Record<string, unknown>>
    );

    let apuracaoAutomaticaExecutada = false;
    let avisoApuracaoAutomatica: string | null = null;
    let resultadoApuracao: Awaited<ReturnType<typeof executarApuracaoCompletaLoteEstoqueCbs>> | null = null;
    let loteCompletoAtualizado: Awaited<ReturnType<typeof obterLoteEstoqueCbs>> | null = null;

    if (apurarAposIngerir && cargaResumo.itensSalvos > 0) {
      try {
        resultadoApuracao = await executarApuracaoCompletaLoteEstoqueCbs(id, {
          usuarioResponsavel: 'INGESTAO_AUTO_APURAR',
        });
        if (resultadoApuracao) {
          apuracaoAutomaticaExecutada = true;
        }
      } catch (errApurar) {
        apuracaoAutomaticaExecutada = false;
        if (
          errApurar instanceof MotorEstoqueCbsBridgeError ||
          errApurar instanceof ErroRegraNegocioEstoqueCbs
        ) {
          avisoApuracaoAutomatica = errApurar.message;
        } else {
          avisoApuracaoAutomatica =
            'Não foi possível executar a apuração automática pós-ingestão. Revise os parâmetros do lote e acione a apuração manualmente.';
        }
      }
      try {
        loteCompletoAtualizado = await obterLoteEstoqueCbs(id);
      } catch {
        loteCompletoAtualizado = null;
      }
    }

    return NextResponse.json({
      sucesso: true,
      loteId: id,
      totalLinhasLidas: linhas.length,
      ...(abaSelecionada ? { abaSelecionada } : {}),
      ...(abasDisponiveis ? { abasDisponiveis } : {}),
      mapeamentoUsado: mapeamentoResolvido,
      carga: cargaResumo,
      processosEEventos: procEvResumo,
      quarentena: convertido.quarentena,
      alertasIngestao: convertido.alertas,
      conflitoRegimeCumulativo,
      apuracaoAutomaticaExecutada,
      ...(avisoApuracaoAutomatica ? { avisoApuracaoAutomatica } : {}),
      ...(resultadoApuracao ? { resultadoApuracao } : {}),
      ...(loteCompletoAtualizado ? { loteCompleto: loteCompletoAtualizado } : {}),
      enriquecimentoXml: enriquecimento
        ? {
            xmlsProcessados: enriquecimento.xmlsProcessados,
            entradasIdentificadas: enriquecimento.entradasIdentificadas,
            devolucoesCompraIdentificadas: enriquecimento.devolucoesCompraIdentificadas,
            devolucoesVendaIdentificadas: enriquecimento.devolucoesVendaIdentificadas,
            parcelasReconstruidasCount: enriquecimento.parcelasReconstruidasCount,
            eventosGeradosCount: enriquecimento.eventosGerados.length,
            alertas: enriquecimento.alertas,
          }
        : null,
    });
  } catch (err) {
    if (err instanceof MotorEstoqueCbsBridgeError) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: 422 }
      );
    }
    if (err instanceof ErroRegraNegocioEstoqueCbs) {
      return NextResponse.json(
        { sucesso: false, codigo: err.codigo, mensagem: err.message },
        { status: err.httpStatus }
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { sucesso: false, mensagem: 'Erro de validação na ingestão.', erros: err.issues },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { sucesso: false, mensagem: 'Erro interno ao processar ingestão de estoque CBS.' },
      { status: 500 }
    );
  }
}
