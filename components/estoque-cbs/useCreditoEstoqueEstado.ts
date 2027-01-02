'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEmpresaAtiva } from '@/lib/hooks/useEmpresaAtiva';
import {
  consolidarProdutosEstoqueCbs,
  detectarAlertaComplianceSimplesHibrido,
  detectarConflitoRegimeCumulativo,
  extrairTrilhaOverridesLote,
} from '@/lib/fiscal/estoque-cbs-consolidacao';
import { resolverPerfilVigenteNaData } from '@/lib/fiscal/perfil-tributario';
import type { CampoDestinoEstoqueErp } from '@/lib/fiscal/mapeador-colunas-erp';
import type {
  ResumoMergeSpedModoB,
  ResultadoValidacaoEfdMerge,
} from '@/lib/fiscal/exportador-efd-f150-merge';
import type {
  AtualizarCabecalhoLoteInput,
  CriarLoteEstoqueInput,
  LoteEstoqueCbsCompleto,
  LoteEstoqueCbsRecord,
  ProcessoReferenciadoInput,
  ResultadoConciliacaoSpedLote,
  SaneamentoFinoParcelaInput,
  SaneamentoLoteParcelasInput,
  ConciliarSpedOpcoes,
} from '@/lib/types/credito-estoque';
import { baixarBlobSeguro } from './estoque-cbs-formatters';

export interface SugestaoColunaApi {
  colunaOriginal: string;
  campoSugerido: CampoDestinoEstoqueErp | null;
  confianca: number;
  camadaDeteccao?: string;
  origemDeteccao?: string;
  requerConfirmacao: boolean;
  observacao?: string;
}

export interface DeteccaoTemplateApi {
  headersSha256: string;
  headers?: string[];
  totalLinhasPreview?: number;
  abaSelecionada?: string;
  abasDisponiveis?: string[];
  templateSalvo: {
    id: string;
    nome_template: string;
    erp_origem: string | null;
    mapeamento_json: Record<string, string>;
  } | null;
  presetDetectado: string | null;
  sugestoes: SugestaoColunaApi[];
  mapeamentoSugerido: Record<string, CampoDestinoEstoqueErp | null>;
  confiancaMedia: number;
}

export interface ItemQuarentenaDiagnosticoApi {
  linhaPlanilha: number;
  id_item_sku: string;
  codigoMotivo: string;
  mensagem: string;
}

export interface DiagnosticoIngestaoApi {
  codigo?: string;
  mensagem: string;
  totalLinhasLidas: number;
  quarentena: ItemQuarentenaDiagnosticoApi[];
  alertas: Array<{ linhaPlanilha: number; id_item_sku: string; codigo: string; mensagem: string }>;
  headersDetectados?: string[];
  zeroItensValidos?: boolean;
}

export interface ResultadoApuracaoApi {
  versao_motor: string;
  versao_normas: string;
  resumo: {
    credito_legal_total: string;
    credito_escriturado_total: string;
    diferenca_arredondamento: string;
    credito_potencial_pendente: string;
    credito_contingente_judicial: string;
  };
  totais_por_unidade: Record<string, Record<string, string>>;
  espelho_1980: {
    vl_pis: string;
    vl_cofins: string;
    vl_cred_cbs: string;
    vl_cred_cbs_estoque: string;
  };
  projecao12x?: {
    debitoCbsMensalEstimado?: string;
    mesesParaAbsorcaoTotal?: number | null;
    saldoAcumuladoMes12?: string;
    cronogramaProjetado?: Array<Record<string, unknown>>;
    comparativoViradaSimples?: {
      origemCalculo?: string;
      fundamentoCreditoEstoque?: string;
      faturamentoMensal?: string;
      debitoCbsRegimeRegularMensal?: string;
      creditoPresumidoEstoqueEfetivoTotal?: string;
      creditoMensalEstoque1_12?: string;
      cbsLiquidaMensalPosCredito?: string;
      cbsIbsSimplesNacionalEstimado?: string;
      economiaMensalEstimadaVsRegularSemEstoque?: string;
      notaJanelaCancelamentoOpcao?: string;
      observacao?: string;
      [k: string]: unknown;
    } | null;
    origemRtc?: string;
  };
  enriquecimentoNcms?: { totalConsultados: number; itens?: Array<Record<string, unknown>> };
  baseRfb?: { origemRtc?: string; rfbSqliteSha256?: string | null };
  propostas_estorno_pos_transmissao?: Array<Record<string, unknown>>;
  alertas?: Array<{
    codigo: string;
    parcela_id?: string;
    sku?: string;
    num_proc?: string;
    mensagem: string;
  }>;
  content_hash_sha256: string;
}

export interface PreviaSpedApi {
  espelho1980: {
    natBcCred: string;
    vlPis: string;
    vlCofins: string;
    vlCredCbs: string;
    vlCredCbsEstoque: string;
    linhaEspelho: string;
    avisoPge: string;
  };
  resumoLinhas: {
    totalF010: number;
    totalF150: number;
    totalF159: number;
    total0500: number;
    total1010: number;
    total1020: number;
    totalLinhas: number;
  };
  alertas: Array<{ codigo: string; mensagem: string; referencia?: string }>;
  processosOmitidosSemTransito: string[];
  txtConteudo: string;
}

export interface PreviaMergeModoBApi {
  sucesso?: boolean;
  resumoMerge: ResumoMergeSpedModoB;
  espelho1980: PreviaSpedApi['espelho1980'];
  avisos: string[];
  validacaoPosMerge: ResultadoValidacaoEfdMerge;
  linhasInjetadasPreview: string[];
  sha256Base: string;
  sha256Enriquecida: string;
  txtConteudo: string;
}

export interface Gestao12xApi {
  lote: LoteEstoqueCbsRecord;
  cronograma12x: Array<Record<string, unknown>>;
  movimentacoes: Array<Record<string, unknown>>;
  eventosPosEnvio: Array<Record<string, unknown>>;
  resumo9Estados: {
    APURADO: string;
    DECLARADO: string;
    NAO_APROPRIADO: string;
    APROPRIADO: string;
    UTILIZADO: string;
    ESTORNADO: string;
    DISPONIVEL: string;
    SUJEITO_PRESCRICAO: string;
    EM_DISCUSSAO_JUDICIAL: string;
  };
}

export interface DossieGeradoApi {
  dossie: {
    cnpj: string;
    loteId: string;
    hash8: string;
    contentHashSha256: string;
    zipSha256: string;
    nomeArquivoZip: string;
    caminhoRelativoZip: string;
    tamanhoBytes: number;
    criadoEm: string;
  } | null;
  manifesto: Record<string, unknown> | null;
  jaSeladoWorm: boolean;
}

async function lerJsonSeguro(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function useCreditoEstoqueEstado() {
  const { empresaAtiva, perfilAtivo, carregado } = useEmpresaAtiva();

  const [lotes, setLotes] = useState<LoteEstoqueCbsRecord[]>([]);
  const [loteAtivoId, setLoteAtivoId] = useState<string | null>(null);
  const [loteCompleto, setLoteCompleto] = useState<LoteEstoqueCbsCompleto | null>(null);
  const [resultadoApuracao, setResultadoApuracao] = useState<ResultadoApuracaoApi | null>(null);
  const [deteccaoMapeamento, setDeteccaoMapeamento] = useState<DeteccaoTemplateApi | null>(null);
  const [diagnosticoIngestao, setDiagnosticoIngestao] = useState<DiagnosticoIngestaoApi | null>(null);
  const [previaSped, setPreviaSped] = useState<PreviaSpedApi | null>(null);
  const [previaMergeModoB, setPreviaMergeModoB] = useState<PreviaMergeModoBApi | null>(null);
  const [gestao12x, setGestao12x] = useState<Gestao12xApi | null>(null);
  const [dossieGerado, setDossieGerado] = useState<DossieGeradoApi | null>(null);

  const [carregando, setCarregando] = useState<boolean>(false);
  const [acaoEmAndamento, setAcaoEmAndamento] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [avisoSucesso, setAvisoSucesso] = useState<string | null>(null);
  const [avisoAtencao, setAvisoAtencao] = useState<string | null>(null);

  const abortListaRef = useRef<AbortController | null>(null);
  const abortDetalheRef = useRef<AbortController | null>(null);
  const abortAcaoRef = useRef<AbortController | null>(null);
  const timersRevogacaoRef = useRef<Array<{ tid: ReturnType<typeof setTimeout>; url: string }>>([]);
  const montadoRef = useRef<boolean>(true);
  const lotesRef = useRef<LoteEstoqueCbsRecord[]>([]);
  const loteAtivoIdRef = useRef<string | null>(null);

  useEffect(() => {
    lotesRef.current = lotes;
  }, [lotes]);

  useEffect(() => {
    loteAtivoIdRef.current = loteAtivoId;
    setPreviaMergeModoB(null);
    setDiagnosticoIngestao(null);
  }, [loteAtivoId]);

  const limparMensagens = useCallback(() => {
    setErro(null);
    setAvisoSucesso(null);
    setAvisoAtencao(null);
    setDiagnosticoIngestao(null);
  }, []);

  const limparDeteccaoMapeamento = useCallback(() => {
    setDeteccaoMapeamento(null);
    setDiagnosticoIngestao(null);
  }, []);

  const diagnosticoRegimes = useMemo(() => {
    const perfis = empresaAtiva?.perfis ?? [];
    const perfil2026 =
      perfis.length > 0 ? resolverPerfilVigenteNaData(perfis, '2026-12-31') : perfilAtivo;
    const perfil2027 =
      perfis.length > 0 ? resolverPerfilVigenteNaData(perfis, '2027-01-01') : perfilAtivo;

    const r26 = perfil2026?.regimeTributario ?? 'NAO_CONFIGURADO';
    const r27 = perfil2027?.regimeTributario ?? 'NAO_CONFIGURADO';
    const hibrido27 = Boolean(perfil2027?.simplesOptanteHibrido2027);

    const elegivelRegimeRegular2027 =
      r27 === 'LUCRO_REAL' ||
      r27 === 'LUCRO_PRESUMIDO' ||
      r27 === 'SIMPLES_EXCESSO_SUBLIMITE' ||
      (r27 === 'SIMPLES_NACIONAL' && hibrido27);

    const codIncTribSugerido: 1 | 2 | 3 =
      r26 === 'LUCRO_PRESUMIDO' || r26 === 'SIMPLES_NACIONAL' ? 2 : 1;

    return {
      r26,
      r27,
      hibrido27,
      elegivelRegimeRegular2027,
      codIncTribSugerido,
    };
  }, [empresaAtiva, perfilAtivo]);

  const carregarDetalhesLote = useCallback(
    async (id: string, signal?: AbortSignal) => {
      const resDetalhe = await fetch(`/api/estoque-cbs/lotes/${id}`, { signal });
      if (!resDetalhe.ok) {
        const bodyErr = await lerJsonSeguro(resDetalhe);
        throw new Error(String(bodyErr.mensagem ?? 'Falha ao carregar lote de estoque CBS.'));
      }
      const completo = (await resDetalhe.json()) as LoteEstoqueCbsCompleto & { sucesso?: boolean };

      let gestao: Gestao12xApi | null = null;
      try {
        const resGest = await fetch(`/api/estoque-cbs/lotes/${id}/gestao-12x`, { signal });
        if (resGest.ok) {
          gestao = (await resGest.json()) as Gestao12xApi;
        }
      } catch (errGest) {
        if ((errGest as { name?: string })?.name === 'AbortError') throw errGest;
      }

      if (!montadoRef.current || signal?.aborted) return;
      setLoteCompleto(completo);
      setGestao12x(gestao);
    },
    []
  );

  const selecionarLote = useCallback(
    async (id: string | null) => {
      loteAtivoIdRef.current = id;
      setLoteAtivoId(id);
      setPreviaSped(null);
      setPreviaMergeModoB(null);
      setResultadoApuracao(null);
      setDossieGerado(null);
      abortAcaoRef.current?.abort();
      if (!id) {
        setLoteCompleto(null);
        setGestao12x(null);
        return;
      }

      abortListaRef.current?.abort();
      abortDetalheRef.current?.abort();
      const controller = new AbortController();
      abortDetalheRef.current = controller;
      setCarregando(true);
      setErro(null);

      try {
        await carregarDetalhesLote(id, controller.signal);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (montadoRef.current) {
          setErro(err instanceof Error ? err.message : 'Erro ao selecionar lote.');
        }
      } finally {
        if (montadoRef.current && !controller.signal.aborted) {
          setCarregando(false);
        }
      }
    },
    [carregarDetalhesLote]
  );

  // Carregamento automático dos lotes da empresa ativa com AbortController + flag ignore
  useEffect(() => {
    montadoRef.current = true;
    const empId = empresaAtiva?.id?.trim();

    if (!carregado) {
      return () => {
        montadoRef.current = false;
      };
    }

    if (!empId) {
      abortListaRef.current?.abort();
      abortDetalheRef.current?.abort();
      abortAcaoRef.current?.abort();
      setLotes([]);
      setLoteAtivoId(null);
      setLoteCompleto(null);
      setGestao12x(null);
      setResultadoApuracao(null);
      setPreviaSped(null);
      setDossieGerado(null);
      setCarregando(false);
      return () => {
        montadoRef.current = false;
      };
    }

    let ignore = false;
    abortListaRef.current?.abort();
    abortDetalheRef.current?.abort();
    abortAcaoRef.current?.abort();
    const controller = new AbortController();
    abortListaRef.current = controller;

    setCarregando(true);
    setErro(null);

    (async () => {
      try {
        const res = await fetch(`/api/estoque-cbs/lotes?empresaId=${encodeURIComponent(empId)}`, {
          signal: controller.signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao listar lotes da empresa ativa.'));
        }
        if (ignore || controller.signal.aborted || !montadoRef.current) return;

        const lista = Array.isArray(data.lotes) ? (data.lotes as LoteEstoqueCbsRecord[]) : [];
        setLotes(lista);

        if (lista.length > 0) {
          const alvo = lista[0].id;
          setLoteAtivoId(alvo);
          await carregarDetalhesLote(alvo, controller.signal);
        } else {
          setLoteAtivoId(null);
          setLoteCompleto(null);
          setGestao12x(null);
        }
      } catch (err) {
        if (ignore || (err as { name?: string })?.name === 'AbortError' || !montadoRef.current) {
          return;
        }
        setErro(err instanceof Error ? err.message : 'Erro ao carregar lotes de estoque CBS.');
      } finally {
        if (!ignore && montadoRef.current) {
          setCarregando(false);
        }
      }
    })();

    return () => {
      ignore = true;
      controller.abort();
      montadoRef.current = false;
    };
  }, [empresaAtiva?.id, carregado, carregarDetalhesLote]);

  useEffect(() => {
    const timersRef = timersRevogacaoRef;
    return () => {
      montadoRef.current = false;
      abortListaRef.current?.abort();
      abortDetalheRef.current?.abort();
      abortAcaoRef.current?.abort();
      for (const item of timersRef.current) {
        clearTimeout(item.tid);
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(item.url);
        }
      }
      timersRef.current = [];
    };
  }, []);

  const executarComEstado = useCallback(
    async <T,>(nomeAcao: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T | null> => {
      abortAcaoRef.current?.abort();
      const controller = new AbortController();
      abortAcaoRef.current = controller;
      setAcaoEmAndamento(nomeAcao);
      setErro(null);
      setAvisoSucesso(null);
      setAvisoAtencao(null);

      try {
        return await fn(controller.signal);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return null;
        if (montadoRef.current) {
          setErro(err instanceof Error ? err.message : 'Operação não concluída.');
        }
        return null;
      } finally {
        if (montadoRef.current && !controller.signal.aborted) {
          setAcaoEmAndamento(null);
        }
      }
    },
    []
  );

  const criarLote = useCallback(
    async (input: CriarLoteEstoqueInput): Promise<LoteEstoqueCbsRecord | null> =>
      executarComEstado('CRIAR_LOTE', async (signal) => {
        const res = await fetch('/api/estoque-cbs/lotes', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao criar lote de estoque CBS.'));
        }
        const novo = data.lote as LoteEstoqueCbsRecord;
        await carregarDetalhesLote(novo.id, signal);
        if (!montadoRef.current || signal.aborted) return null;
        setLotes((prev) => [novo, ...prev.filter((l) => l.id !== novo.id)]);
        setLoteAtivoId(novo.id);
        setPreviaSped(null);
        setResultadoApuracao(null);
        setDossieGerado(null);
        setAvisoSucesso(`Lote ${novo.pa_competencia} criado para ${novo.cnpj_matriz}.`);
        return novo;
      }),
    [carregarDetalhesLote, executarComEstado]
  );

  const excluirLoteRascunho = useCallback(
    async (id: string): Promise<boolean> => {
      const ok = await executarComEstado('EXCLUIR_LOTE', async (signal) => {
        const res = await fetch(`/api/estoque-cbs/lotes/${id}`, {
          method: 'DELETE',
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao excluir lote.'));
        }
        if (!montadoRef.current || signal.aborted) return false;
        const restantes = lotesRef.current.filter((l) => l.id !== id);
        setLotes(restantes);
        if (loteAtivoId === id) {
          const proxIdSelecionado = restantes[0]?.id ?? null;
          setLoteAtivoId(proxIdSelecionado);
          setPreviaSped(null);
          setResultadoApuracao(null);
          setDossieGerado(null);
          if (proxIdSelecionado) {
            await carregarDetalhesLote(proxIdSelecionado, signal);
          } else {
            setLoteCompleto(null);
            setGestao12x(null);
          }
        }
        if (!montadoRef.current || signal.aborted) return false;
        setAvisoSucesso('Lote removido com sucesso.');
        return true;
      });
      return Boolean(ok);
    },
    [carregarDetalhesLote, executarComEstado, loteAtivoId]
  );

  const baixarModeloCsv = useCallback(
    async (tipo: 'comercio' | 'importacao' | 'industria') =>
      executarComEstado('BAIXAR_MODELO', async (signal) => {
        const res = await fetch(`/api/estoque-cbs/templates/modelo?tipo=${tipo}`, { signal });
        if (!res.ok) {
          const errJson = await lerJsonSeguro(res);
          throw new Error(String(errJson.mensagem ?? 'Falha ao baixar planilha modelo.'));
        }
        const blob = await res.blob();
        if (!montadoRef.current || signal.aborted) return false;
        baixarBlobSeguro(blob, `modelo_estoque_cbs_${tipo}.csv`);
        setAvisoSucesso(`Modelo CSV (${tipo}) baixado.`);
        return true;
      }),
    [executarComEstado]
  );

  const detectarMapeamento = useCallback(
    async (
      headers: string[],
      amostraLinhas: Array<Record<string, unknown> | unknown[]> = []
    ): Promise<DeteccaoTemplateApi | null> =>
      executarComEstado('DETECTAR_TEMPLATE', async (signal) => {
        const res = await fetch('/api/estoque-cbs/templates/detectar', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            empresaId: empresaAtiva?.id ?? null,
            headers,
            amostraLinhas,
          }),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha na detecção de colunas ERP.'));
        }
        const det = data as unknown as DeteccaoTemplateApi;
        if (montadoRef.current) {
          setDeteccaoMapeamento(det);
        }
        return det;
      }),
    [empresaAtiva?.id, executarComEstado]
  );

  const detectarMapeamentoArquivo = useCallback(
    async (arquivo: File): Promise<DeteccaoTemplateApi | null> =>
      executarComEstado('DETECTAR_TEMPLATE', async (signal) => {
        if (montadoRef.current) {
          setDeteccaoMapeamento(null);
          setDiagnosticoIngestao(null);
        }
        const formData = new FormData();
        formData.append('planilha', arquivo);
        if (empresaAtiva?.id) {
          formData.append('empresaId', empresaAtiva.id);
        }
        const res = await fetch('/api/estoque-cbs/templates/detectar', {
          method: 'POST',
          body: formData,
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao detectar colunas da planilha enviada.'));
        }
        const det = data as unknown as DeteccaoTemplateApi;
        if (montadoRef.current) {
          setDeteccaoMapeamento(det);
        }
        return det;
      }),
    [empresaAtiva?.id, executarComEstado]
  );

  const salvarTemplateErp = useCallback(
    async (input: {
      nome_template: string;
      erp_origem?: string | null;
      headers_sha256: string;
      mapeamento_json: Record<string, string | null>;
    }) =>
      executarComEstado('SALVAR_TEMPLATE', async (signal) => {
        const limpo: Record<string, string> = {};
        for (const [k, v] of Object.entries(input.mapeamento_json)) {
          if (v) limpo[k] = v;
        }
        const res = await fetch('/api/estoque-cbs/templates', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            empresa_id: empresaAtiva?.id ?? null,
            nome_template: input.nome_template,
            erp_origem: input.erp_origem ?? null,
            headers_sha256: input.headers_sha256,
            mapeamento_json: limpo,
          }),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao salvar template ERP.'));
        }
        if (montadoRef.current) {
          setAvisoSucesso(`Template "${input.nome_template}" persistido no PostgreSQL.`);
        }
        return data.template;
      }),
    [empresaAtiva?.id, executarComEstado]
  );

  const ingerirDadosLote = useCallback(
    async (payload: FormData | Record<string, unknown>, idAlvo?: string) =>
      executarComEstado('INGERIR', async (signal) => {
        const targetId = idAlvo ?? loteAtivoId;
        if (!targetId) throw new Error('Crie ou selecione um lote antes da ingestão.');
        if (montadoRef.current) {
          setDiagnosticoIngestao(null);
        }
        const ehFormData = typeof FormData !== 'undefined' && payload instanceof FormData;
        let requestBody: BodyInit;
        if (ehFormData) {
          if (payload.has('apurarAposIngerir')) {
            requestBody = payload;
          } else {
            const clone = new FormData();
            payload.forEach((value, key) => {
              clone.append(key, value);
            });
            clone.append('apurarAposIngerir', 'true');
            requestBody = clone;
          }
        } else {
          const obj = payload as Record<string, unknown>;
          requestBody = JSON.stringify(
            obj.apurarAposIngerir === undefined ? { apurarAposIngerir: true, ...obj } : obj
          );
        }
        const res = await fetch(`/api/estoque-cbs/lotes/${targetId}/ingerir`, {
          method: 'POST',
          ...(ehFormData
            ? { body: requestBody }
            : {
                headers: { 'content-type': 'application/json' },
                body: requestBody,
              }),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          const quarentenaResp = Array.isArray(data.quarentena)
            ? (data.quarentena as ItemQuarentenaDiagnosticoApi[])
            : [];
          const alertasResp = Array.isArray(data.alertas)
            ? (data.alertas as DiagnosticoIngestaoApi['alertas'])
            : [];
          const msgErro = String(
            data.mensagem ?? data.error ?? 'Falha na ingestão dos dados do estoque.'
          );
          const ehZeroItens = data.codigo === 'INGESTAO_ZERO_ITENS_VALIDOS';
          if (montadoRef.current && (ehZeroItens || quarentenaResp.length > 0)) {
            setDiagnosticoIngestao({
              codigo: typeof data.codigo === 'string' ? data.codigo : undefined,
              mensagem: msgErro,
              totalLinhasLidas:
                typeof data.totalLinhasLidas === 'number' ? data.totalLinhasLidas : 0,
              quarentena: quarentenaResp,
              alertas: alertasResp,
              headersDetectados: Array.isArray(data.headersDetectados)
                ? (data.headersDetectados as string[])
                : undefined,
              zeroItensValidos: ehZeroItens,
            });
          }
          throw new Error(msgErro);
        }
        const loteCompletoResp = data.loteCompleto as
          | (LoteEstoqueCbsCompleto & { sucesso?: boolean })
          | undefined;
        if (loteCompletoResp?.lote) {
          if (!montadoRef.current || signal.aborted || loteAtivoIdRef.current !== targetId) {
            return data;
          }
          setLoteCompleto(loteCompletoResp);
          try {
            const resGest = await fetch(`/api/estoque-cbs/lotes/${targetId}/gestao-12x`, { signal });
            if (resGest.ok && montadoRef.current && !signal.aborted && loteAtivoIdRef.current === targetId) {
              setGestao12x((await resGest.json()) as Gestao12xApi);
            }
          } catch (errGest) {
            if ((errGest as { name?: string })?.name === 'AbortError') return data;
          }
        } else {
          await carregarDetalhesLote(targetId, signal);
        }
        if (montadoRef.current && !signal.aborted && loteAtivoIdRef.current === targetId) {
          const carga = data.carga as Record<string, unknown> | undefined;
          const itensSalvos = Number(carga?.itensSalvos ?? 0);
          const parcelasSalvas = Number(carga?.parcelasSalvas ?? 0);
          const quarentenaResp = Array.isArray(data.quarentena)
            ? (data.quarentena as ItemQuarentenaDiagnosticoApi[])
            : [];
          const alertasResp = Array.isArray(data.alertasIngestao)
            ? (data.alertasIngestao as DiagnosticoIngestaoApi['alertas'])
            : [];
          if (quarentenaResp.length > 0) {
            setDiagnosticoIngestao({
              mensagem: `${quarentenaResp.length} linha(s) enviada(s) para quarentena durante a ingestão.`,
              totalLinhasLidas:
                typeof data.totalLinhasLidas === 'number' ? data.totalLinhasLidas : 0,
              quarentena: quarentenaResp,
              alertas: alertasResp,
              zeroItensValidos: false,
            });
          }
          if (data.apuracaoAutomaticaExecutada === true) {
            const apurAuto = data.resultadoApuracao as ResultadoApuracaoApi | undefined;
            if (apurAuto) {
              setResultadoApuracao(apurAuto);
            }
            setPreviaSped(null);
            setPreviaMergeModoB(null);
            const loteUpdResp = loteCompletoResp?.lote;
            if (loteUpdResp) {
              setLotes((prev) => prev.map((l) => (l.id === loteUpdResp.id ? loteUpdResp : l)));
            } else {
              setLotes((prev) =>
                prev.map((l) => (l.id === targetId ? { ...l, status_lote: 'APURADO' } : l))
              );
            }
            const creditoLegal = apurAuto?.resumo?.credito_legal_total ?? '0.00';
            setAvisoSucesso(
              `${itensSalvos} itens (${parcelasSalvas} parcelas) ingeridos e classificados automaticamente — Crédito CBS legal: R$ ${creditoLegal} (${quarentenaResp.length} em quarentena).`
            );
          } else if (
            typeof data.avisoApuracaoAutomatica === 'string' &&
            data.avisoApuracaoAutomatica.trim()
          ) {
            setAvisoAtencao(
              `${itensSalvos} itens (${parcelasSalvas} parcelas) salvos em rascunho (${quarentenaResp.length} em quarentena). Apuração automática não executada: ${data.avisoApuracaoAutomatica}`
            );
          } else {
            setAvisoSucesso(
              `${itensSalvos} itens (${parcelasSalvas} parcelas) ingeridos com sucesso (${quarentenaResp.length} em quarentena).`
            );
          }
        }
        return data;
      }),
    [carregarDetalhesLote, executarComEstado, loteAtivoId]
  );

  const executarApuracao = useCallback(
    async (opcoes?: {
      faturamentoMensalEstimado2027?: string | number | null;
      aliqCbsEstimadaPct?: string | number | null;
      usuarioResponsavel?: string;
    }) =>
      executarComEstado('APURAR', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para executar a apuração.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/apurar`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(opcoes ?? {}),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha na apuração determinística do lote.'));
        }
        const apur = data as unknown as ResultadoApuracaoApi;
        await carregarDetalhesLote(loteAtivoId, signal);
        if (montadoRef.current && !signal.aborted && loteAtivoIdRef.current === loteAtivoId) {
          setResultadoApuracao(apur);
          setPreviaSped(null);
          setPreviaMergeModoB(null);
          setLotes((prev) =>
            prev.map((l) => (l.id === loteAtivoId ? { ...l, status_lote: 'APURADO' } : l))
          );
          setAvisoSucesso(
            `Apuração determinística concluída — Crédito Apurado/Declarado (sujeito à homologação — CTN Art. 150): R$ ${apur.resumo.credito_escriturado_total}.`
          );
        }
        return apur;
      }),
    [carregarDetalhesLote, executarComEstado, loteAtivoId]
  );

  const aprovarOuTransmitirLote = useCallback(
    async (input: {
      aprovado_por: string;
      dt_transmissao_efetiva?: string | null;
      ja_transmitiu_f150?: boolean;
      observacao?: string;
    }) =>
      executarComEstado('APROVAR', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para aprovar ou registrar transmissão.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/aprovar`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao aprovar lote.'));
        }
        await carregarDetalhesLote(loteAtivoId, signal);
        if (montadoRef.current) {
          const loteUpd = data.lote as LoteEstoqueCbsRecord | undefined;
          if (loteUpd) {
            setLotes((prev) => prev.map((l) => (l.id === loteUpd.id ? loteUpd : l)));
          }
          setPreviaMergeModoB(null);
          setAvisoSucesso(`Status fiscal atualizado para ${loteUpd?.status_lote ?? 'APROVADO'}.`);
        }
        return data;
      }),
    [carregarDetalhesLote, executarComEstado, loteAtivoId]
  );

  const carregarPreviaSped = useCallback(
    async () =>
      executarComEstado('PREVIA_SPED', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote antes de consultar a prévia SPED.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/sped?format=json`, { signal });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          const errosVal = Array.isArray(data.errosValidacao) ? ` (${data.errosValidacao.join('; ')})` : '';
          throw new Error(`${String(data.mensagem ?? 'Falha ao validar SPED F150.')}${errosVal}`);
        }
        const previa = data as unknown as PreviaSpedApi;
        if (montadoRef.current) {
          setPreviaSped(previa);
          setAvisoSucesso(`Prévia SPED gerada (${previa.resumoLinhas.totalF150} linhas F150, sem |1980| no TXT).`);
        }
        return previa;
      }),
    [executarComEstado, loteAtivoId]
  );

  const baixarSpedModoA = useCallback(
    async () =>
      executarComEstado('BAIXAR_SPED', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para exportar o TXT SPED.');
        const idRequisitado = loteAtivoId;
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/sped`, { signal });
        if (!res.ok) {
          const errJson = await lerJsonSeguro(res);
          const errosVal = Array.isArray(errJson.errosValidacao) ? ` (${errJson.errosValidacao.join('; ')})` : '';
          throw new Error(`${String(errJson.mensagem ?? 'Falha ao gerar arquivo SPED.')}${errosVal}`);
        }
        const blob = await res.blob();
        if (!montadoRef.current || signal.aborted || loteAtivoIdRef.current !== idRequisitado) return false;
        baixarBlobSeguro(blob, 'integracao_f150_f159.txt');
        setAvisoSucesso('Arquivo integracao_f150_f159.txt (ISO-8859-1 / CRLF) baixado.');
        return true;
      }),
    [executarComEstado, loteAtivoId]
  );

  const simularMergeSpedModoB = useCallback(
    async (arquivoEfdBase: File, opcoes?: { substituirF150Existente?: boolean }) =>
      executarComEstado('MERGE_SPED_MODO_B_PREVIA', async (signal) => {
        if (!loteAtivoId) {
          throw new Error('Selecione um lote antes de validar a EFD base no Modo B.');
        }
        const idRequisitado = loteAtivoId;
        const formData = new FormData();
        formData.append('efdBase', arquivoEfdBase);
        formData.append(
          'substituirF150Existente',
          opcoes?.substituirF150Existente ? 'true' : 'false'
        );
        formData.append('format', 'json');

        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/sped-merge?format=json`, {
          method: 'POST',
          body: formData,
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          const errosVal = Array.isArray(data.errosValidacao)
            ? ` (${data.errosValidacao.join('; ')})`
            : '';
          throw new Error(
            `${String(data.mensagem ?? 'Falha ao validar merge SPED Modo B.')}${errosVal}`
          );
        }
        const previa = data as unknown as PreviaMergeModoBApi;
        if (montadoRef.current && !signal.aborted && loteAtivoIdRef.current === idRequisitado) {
          setPreviaMergeModoB(previa);
          setAvisoSucesso(
            `Prévia Modo B validada (${previa.resumoMerge.registrosInjetados.f150} F150 injetado(s), total ${previa.resumoMerge.linhasDepois} linhas, sem |1980| no TXT).`
          );
        }
        return previa;
      }),
    [executarComEstado, loteAtivoId]
  );

  const baixarSpedModoBMerge = useCallback(
    async (arquivoEfdBase: File, opcoes?: { substituirF150Existente?: boolean }) =>
      executarComEstado('BAIXAR_SPED_MODO_B', async (signal) => {
        if (!loteAtivoId) {
          throw new Error('Selecione um lote para baixar a EFD enriquecida (Modo B).');
        }
        const idRequisitado = loteAtivoId;
        const formData = new FormData();
        formData.append('efdBase', arquivoEfdBase);
        formData.append(
          'substituirF150Existente',
          opcoes?.substituirF150Existente ? 'true' : 'false'
        );
        formData.append('format', 'txt');

        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/sped-merge`, {
          method: 'POST',
          body: formData,
          signal,
        });
        if (!res.ok) {
          const errJson = await lerJsonSeguro(res);
          const errosVal = Array.isArray(errJson.errosValidacao)
            ? ` (${errJson.errosValidacao.join('; ')})`
            : '';
          throw new Error(
            `${String(errJson.mensagem ?? 'Falha ao gerar arquivo EFD enriquecida (Modo B).')}${errosVal}`
          );
        }
        const blob = await res.blob();
        if (!montadoRef.current || signal.aborted || loteAtivoIdRef.current !== idRequisitado) return false;
        const cnpjNome = String(loteCompleto?.lote?.cnpj_matriz ?? 'empresa').replace(
          /[^A-Z0-9]/gi,
          ''
        );
        const paNome = String(loteCompleto?.lote?.pa_competencia ?? '2027').replace(/\D/g, '');
        baixarBlobSeguro(blob, `efd_enriquecida_${cnpjNome || 'empresa'}_${paNome || '2027'}.txt`);
        setAvisoSucesso('Arquivo efd_enriquecida.txt (ISO-8859-1 / CRLF) baixado.');
        return true;
      }),
    [executarComEstado, loteAtivoId, loteCompleto]
  );

  const abrirRelatorioExecutivoHtml = useCallback(
    async () =>
      executarComEstado('RELATORIO_HTML', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para abrir o relatório executivo.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/relatorio`, { signal });
        if (!res.ok) {
          const errJson = await lerJsonSeguro(res);
          throw new Error(String(errJson.mensagem ?? 'Falha ao gerar relatório executivo HTML.'));
        }
        const html = await res.text();
        if (!montadoRef.current || signal.aborted) return false;
        const blob = new Blob([html], { type: 'text/html; charset=utf-8' });
        if (
          typeof window !== 'undefined' &&
          typeof window.open === 'function' &&
          typeof URL !== 'undefined' &&
          typeof URL.createObjectURL === 'function'
        ) {
          const url = URL.createObjectURL(blob);
          const popup = window.open(url, '_blank', 'noopener,noreferrer');
          if (!popup) {
            URL.revokeObjectURL(url);
            baixarBlobSeguro(blob, `relatorio_executivo_${loteAtivoId.slice(0, 8)}.html`);
          } else {
            const tid = setTimeout(() => {
              URL.revokeObjectURL(url);
              timersRevogacaoRef.current = timersRevogacaoRef.current.filter((item) => item.tid !== tid);
            }, 5000);
            timersRevogacaoRef.current.push({ tid, url });
          }
        } else {
          baixarBlobSeguro(blob, `relatorio_executivo_${loteAtivoId.slice(0, 8)}.html`);
        }
        if (montadoRef.current) {
          setAvisoSucesso('Relatório executivo determinístico gerado.');
        }
        return true;
      }),
    [executarComEstado, loteAtivoId]
  );

  const gerarDossieWorm = useCallback(
    async (opcoes?: {
      responsavelTecnico?: string;
      crcResponsavel?: string;
      efdEnriquecidaTxt?: string;
    }) =>
      executarComEstado('GERAR_DOSSIE', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para selar o dossiê WORM.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/dossie`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(opcoes ?? {}),
          signal,
        });
        const data = await lerJsonSeguro(res);

        if (res.status === 409 && data.codigo === 'DOSSIE_WORM_JA_EXISTE') {
          if (montadoRef.current) {
            setDossieGerado((prev) => ({
              dossie: prev?.dossie ?? null,
              manifesto: prev?.manifesto ?? null,
              jaSeladoWorm: true,
            }));
            setAvisoSucesso(
              'Dossiê WORM já estava selado para este hash criptográfico; download do ZIP liberado.'
            );
          }
          return { jaSeladoWorm: true };
        }

        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao gerar dossiê digital WORM.'));
        }

        const estadoDossie: DossieGeradoApi = {
          dossie: (data.dossie as DossieGeradoApi['dossie']) ?? null,
          manifesto: (data.manifesto as Record<string, unknown>) ?? null,
          jaSeladoWorm: true,
        };
        if (montadoRef.current) {
          setDossieGerado(estadoDossie);
          setAvisoSucesso(
            `Dossiê WORM selado: ${estadoDossie.dossie?.nomeArquivoZip ?? 'ZIP disponível para download'}.`
          );
        }
        return estadoDossie;
      }),
    [executarComEstado, loteAtivoId]
  );

  const baixarDossieZip = useCallback(
    async () =>
      executarComEstado('BAIXAR_DOSSIE', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para baixar o dossiê ZIP.');
        const idRequisitado = loteAtivoId;
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/dossie`, { signal });
        if (!res.ok) {
          const errJson = await lerJsonSeguro(res);
          throw new Error(String(errJson.mensagem ?? 'Falha ao baixar arquivo ZIP do dossiê.'));
        }
        const disp = res.headers.get('content-disposition') ?? '';
        const matchNome = /filename="([^"]+)"|filename=([^;\s]+)/i.exec(disp);
        const nomeArquivo =
          (matchNome?.[1] || matchNome?.[2] || '').trim() ||
          `DOSSIE_CBS_ESTOQUE_${loteAtivoId.slice(0, 8)}.zip`;
        const blob = await res.blob();
        if (!montadoRef.current || signal.aborted || loteAtivoIdRef.current !== idRequisitado) return false;
        baixarBlobSeguro(blob, nomeArquivo);
        setAvisoSucesso(`Dossiê ${nomeArquivo} baixado com verificação WORM.`);
        return true;
      }),
    [executarComEstado, loteAtivoId]
  );

  const carregarGestao12x = useCallback(
    async () =>
      executarComEstado('CARREGAR_12X', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para consultar a gestão 12x.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/gestao-12x`, { signal });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao consultar gestão 12x.'));
        }
        const gest = data as unknown as Gestao12xApi;
        if (montadoRef.current) {
          setGestao12x(gest);
        }
        return gest;
      }),
    [executarComEstado, loteAtivoId]
  );

  const registrarUtilizacao12x = useCallback(
    async (payload: {
      numero_parcela: number;
      valor_utilizado: string | number;
      observacao?: string;
    }) =>
      executarComEstado('UTILIZAR_12X', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para registrar utilização 12x.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/gestao-12x`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ acao: 'REGISTRAR_UTILIZACAO', ...payload }),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao registrar utilização de parcela 12x.'));
        }
        if (montadoRef.current && data.gestao) {
          setGestao12x(data.gestao as Gestao12xApi);
          setAvisoSucesso(`Utilização registrada na parcela ${payload.numero_parcela}/12.`);
        }
        return data;
      }),
    [executarComEstado, loteAtivoId]
  );

  const registrarEstornoArt611 = useCallback(
    async (payload: {
      tipo_evento: 'DEV_COMPRA' | 'DEV_VENDA' | 'PERDA_SINISTRO' | 'BONIFICACAO' | 'OUTRO';
      dt_hora_evento: string;
      quantidade_evento: string | number;
      valor_fiscal_evento: string | number;
      aliquota_efetiva_pct?: string | number | null;
      parcela_id?: string | null;
      chave_doc_evento?: string | null;
      observacao?: string;
    }) =>
      executarComEstado('ESTORNO_611', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para registrar estorno pós-envio.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/gestao-12x`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ acao: 'REGISTRAR_ESTORNO_POS_ENVIO', ...payload }),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao registrar estorno Art. 611.'));
        }
        await carregarDetalhesLote(loteAtivoId, signal);
        if (montadoRef.current && data.gestao) {
          setGestao12x(data.gestao as Gestao12xApi);
          setAvisoSucesso('Estorno pós-envio (Art. 611 Dec. 12.955/2026) registrado no sub-ledger.');
        }
        return data;
      }),
    [carregarDetalhesLote, executarComEstado, loteAtivoId]
  );

  const hidratarAposMutacao = useCallback(
    async (
      idAlvo: string,
      data: Record<string, unknown>,
      reapurar: boolean | undefined,
      signal: AbortSignal
    ) => {
      const temCompleto =
        Boolean(data.lote) && Array.isArray(data.itens) && Array.isArray(data.parcelas);
      if (temCompleto) {
        if (montadoRef.current && !signal.aborted) {
          setLoteCompleto(data as unknown as LoteEstoqueCbsCompleto);
        }
        if (reapurar) {
          try {
            const resGest = await fetch(`/api/estoque-cbs/lotes/${idAlvo}/gestao-12x`, { signal });
            if (resGest.ok && montadoRef.current && !signal.aborted) {
              setGestao12x((await resGest.json()) as Gestao12xApi);
            }
          } catch (errGest) {
            if ((errGest as { name?: string })?.name === 'AbortError') throw errGest;
          }
        }
      } else {
        await carregarDetalhesLote(idAlvo, signal);
      }
      if (!montadoRef.current || signal.aborted) return;
      if (data.lote) {
        const loteUpd = data.lote as LoteEstoqueCbsRecord;
        setLotes((prev) => prev.map((l) => (l.id === loteUpd.id ? loteUpd : l)));
      }
      if (reapurar && data.apuracao) {
        setResultadoApuracao(data.apuracao as ResultadoApuracaoApi);
        setPreviaSped(null);
        setPreviaMergeModoB(null);
      } else if (reapurar === false) {
        setResultadoApuracao(null);
        setPreviaSped(null);
        setPreviaMergeModoB(null);
      }
    },
    [carregarDetalhesLote]
  );

  const atualizarCabecalhoLote = useCallback(
    async (input: AtualizarCabecalhoLoteInput) =>
      executarComEstado('ATUALIZAR_CABECALHO', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para atualizar o cabeçalho.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao atualizar cabeçalho do lote.'));
        }
        await hidratarAposMutacao(loteAtivoId, data, Boolean(input.reapurarAposSalvar), signal);
        if (!montadoRef.current || signal.aborted) return null;
        setAvisoSucesso(
          input.reapurarAposSalvar
            ? 'Parâmetros do lote atualizados e apuração recalculada com sucesso.'
            : 'Parâmetros do cabeçalho do lote atualizados.'
        );
        return data;
      }),
    [executarComEstado, hidratarAposMutacao, loteAtivoId]
  );

  const sanearParcelaFina = useCallback(
    async (parcelaId: string, input: SaneamentoFinoParcelaInput) =>
      executarComEstado('SANEAMENTO_FINO', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para salvar o saneamento fino.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/parcelas/${parcelaId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao salvar saneamento fino da parcela.'));
        }
        await hidratarAposMutacao(loteAtivoId, data, Boolean(input.reapurarAposSalvar), signal);
        if (!montadoRef.current || signal.aborted) return null;
        setAvisoSucesso(
          input.reapurarAposSalvar
            ? 'Saneamento fino salvo na trilha de auditoria e lote recalculado.'
            : 'Saneamento fino persistido na trilha de auditoria.'
        );
        return data;
      }),
    [executarComEstado, hidratarAposMutacao, loteAtivoId]
  );

  const sanearParcelasEmLote = useCallback(
    async (input: SaneamentoLoteParcelasInput) =>
      executarComEstado('SANEAMENTO_LOTE', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para aplicar saneamento em lote.');
        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/parcelas/saneamento-lote`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao aplicar saneamento em lote.'));
        }
        await hidratarAposMutacao(loteAtivoId, data, Boolean(input.reapurarAposSalvar), signal);
        if (!montadoRef.current || signal.aborted) return null;
        setAvisoSucesso(
          `Saneamento em lote aplicado em ${String(data.parcelasAtualizadas ?? input.parcelaIds.length)} parcela(s).`
        );
        return data;
      }),
    [executarComEstado, hidratarAposMutacao, loteAtivoId]
  );

  const conflitoRegimeCumulativo = useMemo(
    () => detectarConflitoRegimeCumulativo(loteCompleto?.lote, loteCompleto?.parcelas ?? []),
    [loteCompleto]
  );

  const alertaComplianceSimplesHibrido = useMemo(
    () => detectarAlertaComplianceSimplesHibrido(loteCompleto?.lote),
    [loteCompleto]
  );

  const resumoPorProduto = useMemo(
    () => consolidarProdutosEstoqueCbs(loteCompleto),
    [loteCompleto]
  );

  const trilhaOverrides = useMemo(
    () => extrairTrilhaOverridesLote(loteCompleto),
    [loteCompleto]
  );

  const ultimaConciliacaoSped: ResultadoConciliacaoSpedLote | null = useMemo(
    () => loteCompleto?.ultimaConciliacaoSped ?? null,
    [loteCompleto]
  );

  const conciliarArquivosSped = useCallback(
    async (arquivos: File[], opcoes?: ConciliarSpedOpcoes) =>
      executarComEstado('CONCILIAR_SPED', async (signal) => {
        if (!loteAtivoId) throw new Error('Selecione um lote para conciliar arquivos SPED/ECD.');
        if (!arquivos || arquivos.length === 0) {
          throw new Error('Selecione ao menos um arquivo .txt de SPED ou ECD.');
        }

        const formData = new FormData();
        for (const arq of arquivos) {
          formData.append('arquivos', arq);
        }
        formData.append('opcoes', JSON.stringify(opcoes ?? {}));

        const res = await fetch(`/api/estoque-cbs/lotes/${loteAtivoId}/conciliar-sped`, {
          method: 'POST',
          body: formData,
          signal,
        });
        const data = await lerJsonSeguro(res);
        if (!res.ok) {
          throw new Error(String(data.mensagem ?? 'Falha ao conciliar arquivos SPED/ECD.'));
        }
        const payloadHidratacao =
          data.loteCompleto && typeof data.loteCompleto === 'object'
            ? {
                ...(data.loteCompleto as Record<string, unknown>),
                apuracao: data.apuracao,
              }
            : data;
        const houveMutacaoSemReapuracao =
          Boolean(
            opcoes?.aplicarBloqueioAntiDuploCredito ||
              opcoes?.aplicarEnriquecimentoBlocoHErp ||
              opcoes?.aplicarSugestoesBlocoK
          ) && !opcoes?.reapurarAposConciliar;
        const flagReapurar = opcoes?.reapurarAposConciliar
          ? true
          : houveMutacaoSemReapuracao
            ? false
            : undefined;
        await hidratarAposMutacao(
          loteAtivoId,
          payloadHidratacao,
          flagReapurar,
          signal
        );
        if (!montadoRef.current || signal.aborted) return null;
        setAvisoSucesso('Conciliação cruzada SPED/ECD & Radar PUC executada com sucesso.');
        return data;
      }),
    [executarComEstado, hidratarAposMutacao, loteAtivoId]
  );

  return useMemo(
    () => ({
      empresaAtiva,
      perfilAtivo,
      carregado,
      diagnosticoRegimes,
      lotes,
      loteAtivoId,
      loteCompleto,
      conflitoRegimeCumulativo,
      alertaComplianceSimplesHibrido,
      resumoPorProduto,
      trilhaOverrides,
      ultimaConciliacaoSped,
      resultadoApuracao,
      deteccaoMapeamento,
      diagnosticoIngestao,
      previaSped,
      previaMergeModoB,
      gestao12x,
      dossieGerado,
      carregando,
      acaoEmAndamento,
      erro,
      avisoSucesso,
      avisoAtencao,
      limparMensagens,
      limparDeteccaoMapeamento,
      selecionarLote,
      criarLote,
      excluirLoteRascunho,
      atualizarCabecalhoLote,
      sanearParcelaFina,
      sanearParcelasEmLote,
      baixarModeloCsv,
      detectarMapeamento,
      detectarMapeamentoArquivo,
      salvarTemplateErp,
      ingerirDadosLote,
      executarApuracao,
      aprovarOuTransmitirLote,
      carregarPreviaSped,
      conciliarArquivosSped,
      baixarSpedModoA,
      simularMergeSpedModoB,
      baixarSpedModoBMerge,
      abrirRelatorioExecutivoHtml,
      gerarDossieWorm,
      baixarDossieZip,
      carregarGestao12x,
      registrarUtilizacao12x,
      registrarEstornoArt611,
    }),
    [
      abrirRelatorioExecutivoHtml,
      acaoEmAndamento,
      alertaComplianceSimplesHibrido,
      aprovarOuTransmitirLote,
      atualizarCabecalhoLote,
      avisoSucesso,
      avisoAtencao,
      baixarDossieZip,
      baixarModeloCsv,
      baixarSpedModoA,
      baixarSpedModoBMerge,
      carregado,
      carregando,
      carregarGestao12x,
      carregarPreviaSped,
      conciliarArquivosSped,
      conflitoRegimeCumulativo,
      criarLote,
      detectarMapeamento,
      detectarMapeamentoArquivo,
      deteccaoMapeamento,
      diagnosticoIngestao,
      diagnosticoRegimes,
      dossieGerado,
      empresaAtiva,
      erro,
      excluirLoteRascunho,
      executarApuracao,
      gerarDossieWorm,
      gestao12x,
      ingerirDadosLote,
      limparMensagens,
      limparDeteccaoMapeamento,
      loteAtivoId,
      loteCompleto,
      lotes,
      perfilAtivo,
      previaMergeModoB,
      previaSped,
      registrarEstornoArt611,
      registrarUtilizacao12x,
      resultadoApuracao,
      resumoPorProduto,
      salvarTemplateErp,
      sanearParcelaFina,
      sanearParcelasEmLote,
      selecionarLote,
      simularMergeSpedModoB,
      trilhaOverrides,
      ultimaConciliacaoSped,
    ]
  );
}

export type CreditEstoqueEstadoHook = ReturnType<typeof useCreditoEstoqueEstado>;
