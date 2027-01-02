'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useEmpresaAtiva } from '@/lib/hooks/useEmpresaAtiva';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import type { ResultadoAuditoriaNfse } from '@/lib/extrator-nfse-types';
import { PainelNfseDanfse } from '@/components/PainelNfseDanfse';
import { ExportadoresFiscaisPrCard } from '@/components/relatorios/ExportadoresFiscaisPrCard';
import { ExportMenuDropdown, LegalCitationBlock, type NormativeCitation } from '@/components/ui';
import {
  DecimalHalfEven,
  arredondarMoedaRfb,
  arredondarMoedaRfbNum,
} from '@/lib/math/decimal-fiscal';
import {
  calcularParidadeLocalRegimeRegular,
  calcularParidadeLocalSimples,
} from '@/lib/fiscal/aliquota-paridade-rtc';
import { fetchJsonDeduplicado } from '@/lib/client-fetch-cache';
import {
  avaliarCicloCreditoPorTributo,
  aplicarEventoFiscalNoCicloCredito,
  type EventoFiscalCicloCredito,
} from '@/lib/fiscal/ciclo-credito';
import {
  calcularPainelCreditosPorRegime,
  detectarMetadadosXmlDfe,
  executarValidacaoXmlFallbackLocal,
  gerarMemoriaApuracaoRfbCsv,
  gerarRelatorioApuracaoRfbHtml,
  resolverRegimeEmpresaAtiva,
  type AchadoFallbackLocalXml,
  type MetadadosXmlDfe,
} from '@/lib/fiscal/relatorio-apuracao-rfb';
import type {
  MapaCicloCreditoPorTributoV4,
  TributoCicloCredito,
} from '@/lib/types/enquadramento-trivalente';

const TRIBUTOS_CICLO_ORDEM: TributoCicloCredito[] = ['ICMS', 'IPI', 'PIS_COFINS', 'IBS', 'CBS'];

export interface ApuracaoAssistidaRfbProps {
  itensAuditados?: ItemFiscalAuditado[];
}

interface StatusServicoRfbUi {
  online: boolean;
  status?: string;
  versao?: string;
  versaoDb?: string;
  versaoBaseDados?: string;
  latenciaMs?: number;
  duracaoMs?: number;
  circuitBreaker?: string;
  erro?: string;
}

interface RespostaStatusRtc {
  modoOperacao?: string;
  verificadoEm?: string;
  rtcStatus?: {
    mode?: 'live' | 'snapshot' | 'hardcoded';
    stale?: boolean;
    ageDays?: number | null;
    updatedAt?: string | null;
    snapshotSha256?: string | null;
    bloqueioOperacional?: boolean;
  };
  servicos?: {
    regimeRegular?: StatusServicoRfbUi;
    simplesNacional?: StatusServicoRfbUi;
    danfse?: StatusServicoRfbUi;
  };
}

interface ResultadoValidacaoXmlUi {
  sucesso: boolean;
  valido?: boolean;
  tipo?: string;
  subtipo?: string;
  duracaoMs?: number;
  mensagem?: string;
  status?: number;
  problemDetail?: { title?: string; detail?: string } | null;
  modoOperacional?: 'OFICIAL_RFB' | 'LOCAL_DETERMINISTICO' | 'FALLBACK_LOCAL_DETERMINISTICO';
  xsdOficialRfbPendente?: boolean;
  alertaPeriodoAnterior2026?: boolean;
  metadados?: MetadadosXmlDfe | null;
  achadosFallback?: AchadoFallbackLocalXml[];
}

interface ResultadoParidadeLinha {
  campo: string;
  localValor: string;
  rfbValor: string;
  diferencaCentavos: number;
}

interface ResultadoParidadeUi {
  origemCalculo: 'OFICIAL_RFB' | 'FALLBACK_LOCAL_ESTIMADO';
  versaoMotor?: string;
  duracaoMs?: number;
  aviso?: string;
  erro?: string;
  linhas: ResultadoParidadeLinha[];
  divergenciaMaximaCentavos: number;
}

type ModoExtincaoCredito = 'SPLIT_PAYMENT' | 'EXTINCAO_PARCIAL' | 'AGUARDANDO_FORNECEDOR';

const MAX_XML_BYTES = 5 * 1024 * 1024;

const XML_EXEMPLO_RTC = `<IBSCBS>
  <CST>000</CST>
  <cClassTrib>000001</cClassTrib>
  <gIBSCBS>
    <vBC>1000.00</vBC>
    <gIBSUF><pIBSUF>0.05</pIBSUF><vIBSUF>0.50</vIBSUF></gIBSUF>
    <gIBSMun><pIBSMun>0.05</pIBSMun><vIBSMun>0.50</vIBSMun></gIBSMun>
    <vIBS>1.00</vIBS>
    <gCBS><pCBS>10.40</pCBS><vCBS>104.00</vCBS></gCBS>
  </gIBSCBS>
</IBSCBS>`;

function formatarBrl(valor: number): string {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatarEstadoDisjuntor(estado?: string, semResposta?: boolean): string {
  if (semResposta || !estado) return 'Sem resposta do servidor';
  if (estado === 'CLOSED') return 'Pronto (CLOSED)';
  if (estado === 'OPEN') return 'Bloqueado 30s (OPEN)';
  if (estado === 'HALF_OPEN') return 'Em teste (HALF_OPEN)';
  return estado;
}

function navegarParaAba(tab: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('navegar-aba', { detail: { tab } }));
}

export default function ApuracaoAssistidaRfb({
  itensAuditados = [],
}: ApuracaoAssistidaRfbProps = {}) {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO (scripts/hookcheck.mjs)
  const { empresaAtiva, perfilAtivo } = useEmpresaAtiva();
  const { nivel } = useNivelOperacional();
  const montadoRef = useRef<boolean>(true);

  const [statusLoading, setStatusLoading] = useState<boolean>(false);
  const [statusErro, setStatusErro] = useState<string | null>(null);
  const [rtcStatusResp, setRtcStatusResp] = useState<RespostaStatusRtc | null>(null);

  const [xmlValidacao, setXmlValidacao] = useState<string>(XML_EXEMPLO_RTC);
  const [xmlTipo, setXmlTipo] = useState<'nfe' | 'nfce' | 'nfse'>('nfe');
  const [xmlSubtipo, setXmlSubtipo] = useState<'grupo' | 'nota'>('grupo');
  const [avisoDeteccaoXml, setAvisoDeteccaoXml] = useState<string | null>(null);
  const [validandoXml, setValidandoXml] = useState<boolean>(false);
  const [resultadoValidacao, setResultadoValidacao] = useState<ResultadoValidacaoXmlUi | null>(null);

  const [regimeParidade, setRegimeParidade] = useState<'regular' | 'simples'>('regular');
  const [baseParidade, setBaseParidade] = useState<string>('1000.00');
  const [dataParidade, setDataParidade] = useState<string>('2027-03-01');
  const [ufParidade, setUfParidade] = useState<string>('PR');
  const [municipioIbge, setMunicipioIbge] = useState<string>('4106902');
  const [ncmParidade, setNcmParidade] = useState<string>('84713012');
  const [cstParidade, setCstParidade] = useState<string>('000');
  const [cClassTribParidade, setCClassTribParidade] = useState<string>('000001');
  const [isParidade, setIsParidade] = useState<string>('0.00');
  const [calculandoParidade, setCalculandoParidade] = useState<boolean>(false);
  const [resultadoParidade, setResultadoParidade] = useState<ResultadoParidadeUi | null>(null);

  const [xmlNfse, setXmlNfse] = useState<string>('');
  const [avisoNfseTipoInvalido, setAvisoNfseTipoInvalido] = useState<string | null>(null);
  const [auditandoNfse, setAuditandoNfse] = useState<boolean>(false);
  const [erroNfse, setErroNfse] = useState<string | null>(null);
  const [resultadoNfse, setResultadoNfse] = useState<ResultadoAuditoriaNfse | null>(null);

  const [creditoSimuladoIbsCbs, setCreditoSimuladoIbsCbs] = useState<string>('890.00');
  const [modoExtincao, setModoExtincao] = useState<ModoExtincaoCredito>('SPLIT_PAYMENT');
  const [percentualExtincaoParcial, setPercentualExtincaoParcial] = useState<string>('40');
  const [eventosCiclo, setEventosCiclo] = useState<
    Array<{ id: string; evento: EventoFiscalCicloCredito }>
  >([]);
  const [proporcaoDevolucaoPct, setProporcaoDevolucaoPct] = useState<string>('30');
  const [tributoFiltroTrilha, setTributoFiltroTrilha] = useState<'TODOS' | TributoCicloCredito>(
    'TODOS'
  );
  const [feedbackEventoCiclo, setFeedbackEventoCiclo] = useState<string>('');
  const [feedbackExportacao, setFeedbackExportacao] = useState<string>('');
  const prevEmpresaIdRef = useRef<string | null | undefined>(undefined);

  const regimeResolvido = useMemo(
    () => resolverRegimeEmpresaAtiva(empresaAtiva, perfilAtivo),
    [empresaAtiva, perfilAtivo]
  );

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  useEffect(() => {
    const idAtual = empresaAtiva?.id ?? null;
    if (prevEmpresaIdRef.current !== undefined && prevEmpresaIdRef.current !== idAtual) {
      setEventosCiclo([]);
      setFeedbackEventoCiclo('');
      setFeedbackExportacao('');
    }
    prevEmpresaIdRef.current = idAtual;

    if (empresaAtiva?.uf) {
      setUfParidade(empresaAtiva.uf.toUpperCase().slice(0, 2));
    }
    if (empresaAtiva?.municipioIbge && /^\d{7}$/.test(empresaAtiva.municipioIbge)) {
      setMunicipioIbge(empresaAtiva.municipioIbge);
    }
    setRegimeParidade(regimeResolvido.ehSimplesTradicional ? 'simples' : 'regular');
  }, [empresaAtiva, regimeResolvido.ehSimplesTradicional]);

  const consultarStatusSidecars = useCallback(async (opcoes?: { force?: boolean }) => {
    setStatusLoading(true);
    setStatusErro(null);
    try {
      const resCache = await fetchJsonDeduplicado<RespostaStatusRtc & { mensagem?: string }>(
        '/api/rtc/status',
        '/api/rtc/status',
        { ttlMs: 5000, force: Boolean(opcoes?.force) }
      );
      if (!montadoRef.current) return;
      if (!resCache.ok) {
        setStatusErro(resCache.data?.mensagem || `Falha HTTP ${resCache.status} ao consultar /api/rtc/status`);
        setRtcStatusResp(null);
        return;
      }
      setRtcStatusResp(resCache.data);
    } catch (err: unknown) {
      if (!montadoRef.current) return;
      const msg = err instanceof Error ? err.message : 'Sidecars indisponíveis';
      setStatusErro(`Sidecars inacessíveis (${msg}). Operando em modo LOCAL_DETERMINISTICO.`);
      setRtcStatusResp(null);
    } finally {
      if (montadoRef.current) {
        setStatusLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    consultarStatusSidecars();
  }, [consultarStatusSidecars]);

  const aplicarDeteccaoXmlValidacao = useCallback((texto: string): {
    tipo: 'nfe' | 'nfce' | 'nfse';
    subtipo: 'grupo' | 'nota';
  } => {
    const meta = detectarMetadadosXmlDfe(texto);
    const proxTipo = meta.tipoUiSugerido ?? xmlTipo;
    const subtipoDetectado: 'grupo' | 'nota' =
      meta.subtipoUiSugerido === 'grupo' ? 'grupo' : 'nota';
    const proxSubtipo = subtipoDetectado ?? xmlSubtipo;

    if (meta.tipoUiSugerido && meta.tipoUiSugerido !== xmlTipo) {
      setXmlTipo(meta.tipoUiSugerido);
    }
    if (subtipoDetectado && subtipoDetectado !== xmlSubtipo) {
      setXmlSubtipo(subtipoDetectado);
    }
    if (meta.modelo !== 'DESCONHECIDO') {
      const partes = [
        `Modelo ${meta.modelo} detectado automaticamente (${meta.tipoUiSugerido?.toUpperCase()})`,
      ];
      if (meta.anoEmissao) partes.push(`emissão ${meta.anoEmissao}`);
      if (meta.anoEmissao && meta.anoEmissao < 2026) {
        partes.push('período anterior a 2026 (<IBSCBS> não exigido)');
      }
      setAvisoDeteccaoXml(partes.join(' · '));
    } else {
      setAvisoDeteccaoXml(null);
    }
    return { tipo: proxTipo, subtipo: proxSubtipo };
  }, [xmlTipo, xmlSubtipo]);

  const handleValidarXmlRtc = useCallback(async () => {
    const trimmed = xmlValidacao.trim();
    if (!trimmed) {
      setResultadoValidacao({
        sucesso: false,
        mensagem: 'Cole ou carregue um arquivo XML antes de acionar a validação.',
      });
      return;
    }

    const detectado = aplicarDeteccaoXmlValidacao(trimmed);
    const tipoEfetivo = detectado.tipo;
    const subtipoEfetivo = detectado.subtipo;

    setValidandoXml(true);
    setResultadoValidacao(null);
    try {
      const res = await fetch('/api/rtc/validar-xml', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ xml: trimmed, tipo: tipoEfetivo, subtipo: subtipoEfetivo }),
      });
      const data = await res.json();
      if (!montadoRef.current) return;
      if (!res.ok) {
        const erroSidecarIndisponivel =
          res.status >= 500 ||
          data?.circuitBreakerState === 'OPEN' ||
          /fetch failed|offline|indispon|circuit/i.test(String(data?.mensagem || ''));

        if (erroSidecarIndisponivel) {
          const fb = executarValidacaoXmlFallbackLocal({
            xml: trimmed,
            tipoSelecionado: tipoEfetivo,
            subtipoSelecionado: subtipoEfetivo,
            erroRedeSidecar: String(data?.mensagem || `HTTP ${res.status}`),
          });
          setResultadoValidacao({
            sucesso: fb.sucesso,
            valido: fb.validoEstruturalmente,
            tipo: tipoEfetivo,
            subtipo: subtipoEfetivo,
            status: res.status,
            mensagem: fb.resumoDiagnostico,
            problemDetail: data?.problemDetail || null,
            modoOperacional: fb.modoOperacional,
            xsdOficialRfbPendente: fb.xsdOficialRfbPendente,
            alertaPeriodoAnterior2026: fb.alertaPeriodoAnterior2026,
            metadados: fb.metadados,
            achadosFallback: fb.achados,
          });
          return;
        }

        setResultadoValidacao({
          sucesso: false,
          status: res.status,
          mensagem: data?.mensagem || `Validação falhou (HTTP ${res.status})`,
          problemDetail: data?.problemDetail || null,
          modoOperacional: 'LOCAL_DETERMINISTICO',
        });
        return;
      }
      setResultadoValidacao({
        sucesso: true,
        valido: Boolean(data?.valido),
        tipo: data?.tipo || tipoEfetivo,
        subtipo: data?.subtipo || subtipoEfetivo,
        duracaoMs: typeof data?.duracaoMs === 'number' ? data.duracaoMs : undefined,
        modoOperacional: data?.rtcStatus?.mode === 'live' ? 'OFICIAL_RFB' : 'LOCAL_DETERMINISTICO',
      });
    } catch (err: unknown) {
      if (!montadoRef.current) return;
      const msgBruta = err instanceof Error ? err.message : 'Sidecar offline';
      const fb = executarValidacaoXmlFallbackLocal({
        xml: trimmed,
        tipoSelecionado: tipoEfetivo,
        subtipoSelecionado: subtipoEfetivo,
        erroRedeSidecar: msgBruta,
      });
      setResultadoValidacao({
        sucesso: fb.sucesso,
        valido: fb.validoEstruturalmente,
        tipo: tipoEfetivo,
        subtipo: subtipoEfetivo,
        mensagem: fb.resumoDiagnostico,
        modoOperacional: fb.modoOperacional,
        xsdOficialRfbPendente: fb.xsdOficialRfbPendente,
        alertaPeriodoAnterior2026: fb.alertaPeriodoAnterior2026,
        metadados: fb.metadados,
        achadosFallback: fb.achados,
      });
    } finally {
      if (montadoRef.current) {
        setValidandoXml(false);
      }
    }
  }, [xmlValidacao, aplicarDeteccaoXmlValidacao]);

  const handleCarregarArquivoXmlValidacao = useCallback(async (file: File | null) => {
    if (!file) return;
    if (file.size > MAX_XML_BYTES) {
      setResultadoValidacao({
        sucesso: false,
        mensagem: 'Arquivo XML excede o limite de 5 MB.',
      });
      return;
    }
    const text = await file.text();
    if (!montadoRef.current) return;
    setXmlValidacao(text);
    aplicarDeteccaoXmlValidacao(text);
  }, [aplicarDeteccaoXmlValidacao]);

  const handleSimularParidade = useCallback(async () => {
    const bcNum = arredondarMoedaRfbNum(baseParidade.replace(',', '.'));
    if (bcNum <= 0) {
      setResultadoParidade({
        origemCalculo: 'FALLBACK_LOCAL_ESTIMADO',
        erro: 'Informe uma base de cálculo maior que zero.',
        linhas: [],
        divergenciaMaximaCentavos: 0,
      });
      return;
    }

    setCalculandoParidade(true);
    setResultadoParidade(null);

    const dataRef = /^\d{4}-\d{2}-\d{2}$/.test(dataParidade) ? dataParidade : '2027-03-01';
    const ano = parseInt(dataRef.slice(0, 4), 10);
    const ncmClean = ncmParidade.replace(/\D/g, '').padEnd(8, '0').slice(0, 8);
    const cstClean = cstParidade.replace(/\D/g, '').padStart(3, '0').slice(0, 3);
    const cClassClean = cClassTribParidade.replace(/\D/g, '').padStart(6, '0').slice(0, 6);
    const ibgeNum = parseInt(municipioIbge.replace(/\D/g, ''), 10) || 4106902;
    const ufClean = (ufParidade || 'PR').toUpperCase().slice(0, 2);

    try {
      const isNum = arredondarMoedaRfbNum(isParidade.replace(',', '.'));
      if (regimeParidade === 'regular') {
        const calcLocal = calcularParidadeLocalRegimeRegular({
          baseCalculo: bcNum,
          ano,
          cst: cstClean,
          cClassTrib: cClassClean,
          valorIs: isNum,
        });

        const res = await fetch('/api/rtc/calcular-regular', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: `paridade-reg-${Date.now()}`,
            versao: '1.0.0',
            dhFatoGerador: `${dataRef}T12:00:00-03:00`,
            municipio: ibgeNum >= 1000000 && ibgeNum <= 9999999 ? ibgeNum : 4106902,
            uf: ufClean.length === 2 ? ufClean : 'PR',
            tpDoc: 55,
            itens: [
              {
                numero: 1,
                ncm: ncmClean,
                cst: cstClean,
                cClassTrib: cClassClean,
                baseCalculo: bcNum,
              },
            ],
          }),
        });

        const data = await res.json();
        if (!montadoRef.current) return;
        if (!res.ok) {
          setResultadoParidade({
            origemCalculo: 'FALLBACK_LOCAL_ESTIMADO',
            erro: data?.mensagem || `Erro HTTP ${res.status} em /api/rtc/calcular-regular`,
            linhas: [],
            divergenciaMaximaCentavos: 0,
          });
          return;
        }

        const tot = data?.totais || {};
        const linhas: ResultadoParidadeLinha[] = [
          { campo: 'Base de Cálculo', localValor: calcLocal.baseCalculo, rfbValor: arredondarMoedaRfb(tot.baseCalculoTotal ?? calcLocal.baseCalculo), diferencaCentavos: 0 },
          { campo: 'CBS', localValor: calcLocal.valorCbs, rfbValor: arredondarMoedaRfb(tot.valorCbsTotal ?? '0.00'), diferencaCentavos: 0 },
          { campo: 'IBS (UF + Mun)', localValor: calcLocal.valorIbsTotal, rfbValor: arredondarMoedaRfb(tot.valorIbsTotal ?? '0.00'), diferencaCentavos: 0 },
          { campo: 'Imposto Seletivo (IS)', localValor: calcLocal.valorImpostoSeletivo, rfbValor: arredondarMoedaRfb(tot.valorImpostoSeletivoTotal ?? '0.00'), diferencaCentavos: 0 },
          { campo: 'Total IBS/CBS/IS', localValor: calcLocal.valorTotal, rfbValor: arredondarMoedaRfb(tot.valorTributosTotal ?? '0.00'), diferencaCentavos: 0 },
        ].map((l) => ({
          ...l,
          diferencaCentavos: Math.round((arredondarMoedaRfbNum(l.rfbValor) - arredondarMoedaRfbNum(l.localValor)) * 100),
        }));

        const maxDiv = Math.max(0, ...linhas.map((l) => Math.abs(l.diferencaCentavos)));
        setResultadoParidade({
          origemCalculo: data?.origemCalculo === 'OFICIAL_RFB' ? 'OFICIAL_RFB' : 'FALLBACK_LOCAL_ESTIMADO',
          versaoMotor: data?.versaoMotor,
          duracaoMs: data?.duracaoMs,
          aviso: data?.aviso,
          linhas,
          divergenciaMaximaCentavos: maxDiv,
        });
      } else {
        const calcLocal = calcularParidadeLocalSimples({
          baseCalculo: bcNum,
          ano,
          cst: cstClean,
          cClassTrib: cClassClean,
          valorIs: isNum,
        });

        const res = await fetch('/api/rtc/calcular-simples', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: `paridade-sn-${Date.now()}`,
            versao: '3.0.0',
            data: dataRef,
            tpDoc: '55',
            CRT: '1',
            itens: [
              {
                numero: 1,
                cAtivSN: '01',
                cClassTrib: cClassClean,
                ncm: ncmClean,
                baseCalculo: calcLocal.baseCalculo,
                valorImpostoSeletivo: calcLocal.valorImpostoSeletivo,
              },
            ],
          }),
        });

        const data = await res.json();
        if (!montadoRef.current) return;
        if (!res.ok) {
          setResultadoParidade({
            origemCalculo: 'FALLBACK_LOCAL_ESTIMADO',
            erro: data?.mensagem || `Erro HTTP ${res.status} em /api/rtc/calcular-simples`,
            linhas: [],
            divergenciaMaximaCentavos: 0,
          });
          return;
        }

        const tot = data?.totais || {};
        const rfbIsRaw = tot.valorImpostoSeletivoTotal ?? '0.00';
        const linhas: ResultadoParidadeLinha[] = [
          { campo: 'Base de Cálculo (SN)', localValor: calcLocal.baseCalculo, rfbValor: arredondarMoedaRfb(tot.baseCalculoTotal ?? calcLocal.baseCalculo), diferencaCentavos: 0 },
          { campo: 'CBS (Simples)', localValor: calcLocal.valorCbsSn, rfbValor: arredondarMoedaRfb(tot.valorCbsSnTotal ?? '0.00'), diferencaCentavos: 0 },
          { campo: 'IBS (Simples)', localValor: calcLocal.valorIbsSn, rfbValor: arredondarMoedaRfb(tot.valorIbsSnTotal ?? '0.00'), diferencaCentavos: 0 },
          { campo: 'Imposto Seletivo (Info)', localValor: calcLocal.valorImpostoSeletivo, rfbValor: arredondarMoedaRfb(rfbIsRaw), diferencaCentavos: 0 },
          { campo: 'Total IBS/CBS (SN)', localValor: calcLocal.valorTotal, rfbValor: arredondarMoedaRfb(tot.valorTributosSnTotal ?? '0.00'), diferencaCentavos: 0 },
        ].map((l) => ({
          ...l,
          diferencaCentavos: Math.round((arredondarMoedaRfbNum(l.rfbValor) - arredondarMoedaRfbNum(l.localValor)) * 100),
        }));

        const maxDiv = Math.max(0, ...linhas.map((l) => Math.abs(l.diferencaCentavos)));
        setResultadoParidade({
          origemCalculo: data?.origemCalculo === 'OFICIAL_RFB' ? 'OFICIAL_RFB' : 'FALLBACK_LOCAL_ESTIMADO',
          versaoMotor: data?.versaoMotor,
          duracaoMs: data?.duracaoMs,
          aviso: data?.aviso,
          linhas,
          divergenciaMaximaCentavos: maxDiv,
        });
      }
    } catch (err: unknown) {
      if (!montadoRef.current) return;
      setResultadoParidade({
        origemCalculo: 'FALLBACK_LOCAL_ESTIMADO',
        erro: err instanceof Error ? err.message : 'Falha de conexão na simulação de paridade.',
        linhas: [],
        divergenciaMaximaCentavos: 0,
      });
    } finally {
      if (montadoRef.current) {
        setCalculandoParidade(false);
      }
    }
  }, [
    baseParidade,
    dataParidade,
    ncmParidade,
    cstParidade,
    cClassTribParidade,
    municipioIbge,
    ufParidade,
    regimeParidade,
    isParidade,
  ]);

  const handleAuditarNfseDanfse = useCallback(async (xmlOverride?: string) => {
    const xmlAlvo = (xmlOverride ?? xmlNfse).trim();
    if (!xmlAlvo) {
      setErroNfse('Cole ou selecione o XML da NFS-e / DPS Padrão Nacional para auditar e gerar o DANFSe.');
      return;
    }

    setAuditandoNfse(true);
    setErroNfse(null);
    try {
      const res = await fetch('/api/fiscal/auditar-nfse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          xml: xmlAlvo,
          empresaId: empresaAtiva?.id,
          calcularRtcOficial: true,
        }),
      });
      const data = await res.json();
      if (!montadoRef.current) return;
      if (!res.ok || data?.sucesso === false) {
        setErroNfse(data?.mensagem || `Falha HTTP ${res.status} ao auditar NFS-e / DPS.`);
        return;
      }
      setResultadoNfse(data as ResultadoAuditoriaNfse);
    } catch (err: unknown) {
      if (!montadoRef.current) return;
      setErroNfse(err instanceof Error ? err.message : 'Erro ao conectar com /api/fiscal/auditar-nfse.');
    } finally {
      if (montadoRef.current) {
        setAuditandoNfse(false);
      }
    }
  }, [xmlNfse, empresaAtiva?.id]);

  const handleUploadNfseXml = useCallback(async (file: File | null) => {
    if (!file) return;
    if (file.size > MAX_XML_BYTES) {
      setErroNfse('Arquivo XML da NFS-e excede o limite máximo de 5 MB.');
      return;
    }
    const text = await file.text();
    if (!montadoRef.current) return;
    setXmlNfse(text);
    const metaNfse = detectarMetadadosXmlDfe(text);
    if (metaNfse.modelo === '55' || metaNfse.modelo === '65') {
      setAvisoNfseTipoInvalido(
        `XML identificado como Modelo ${metaNfse.modelo} (${metaNfse.modelo === '65' ? 'NFC-e' : 'NF-e'}). Utilize o Validador XML RTC no Card 2 acima para este documento.`
      );
      return;
    }
    setAvisoNfseTipoInvalido(null);
    await handleAuditarNfseDanfse(text);
  }, [handleAuditarNfseDanfse]);

  const modoOperacionalSaude = useMemo<'OFICIAL_RFB' | 'LOCAL_DETERMINISTICO'>(() => {
    const sv = rtcStatusResp?.servicos;
    const algumOnline = Boolean(sv?.regimeRegular?.online || sv?.simplesNacional?.online || sv?.danfse?.online);
    if (rtcStatusResp?.rtcStatus?.mode === 'live' || algumOnline) {
      return 'OFICIAL_RFB';
    }
    return 'LOCAL_DETERMINISTICO';
  }, [rtcStatusResp]);

  const somaCreditosAuditados = useMemo(() => {
    let ibs = new DecimalHalfEven(0);
    let cbs = new DecimalHalfEven(0);
    let icms = new DecimalHalfEven(0);
    let ipi = new DecimalHalfEven(0);
    let pisCofins = new DecimalHalfEven(0);
    let temCreditos2027 = false;
    for (const item of itensAuditados) {
      const dataStr =
        (item as { documento?: { dhEmi?: string }; custoCpc16?: { dataEmissao?: string } })?.documento
          ?.dhEmi ??
        (item as { custoCpc16?: { dataEmissao?: string } })?.custoCpc16?.dataEmissao ??
        null;
      const mAno = typeof dataStr === 'string' ? dataStr.match(/\b(20\d{2})\b/) : null;
      const anoItem = mAno ? Number(mAno[1]) : null;
      const credRec = item?.custoCpc16?.creditosRecuperaveis;

      // OT CFC 01/2026 / LC 214/2025: valores teste IBS/CBS em <= 2026 são puramente informativos
      let valIbs = 0;
      let valCbs = 0;
      if (anoItem === null || anoItem >= 2027) {
        if (credRec !== undefined) {
          valIbs = credRec?.ibs ?? 0;
          valCbs = credRec?.cbs ?? 0;
        } else if (anoItem !== null && anoItem >= 2027) {
          valIbs = item?.custoCpc16?.vIbsEntrada ?? 0;
          valCbs = item?.custoCpc16?.vCbsEntrada ?? 0;
        }
      }

      const valIcms = credRec?.icmsTotal ?? 0;
      const valIpi = credRec?.ipi ?? 0;
      const valPis = credRec?.pisCofinsTotal ?? 0;
      if (typeof valIbs === 'number' && Number.isFinite(valIbs) && valIbs > 0) {
        ibs = ibs.plus(new DecimalHalfEven(valIbs));
      }
      if (typeof valCbs === 'number' && Number.isFinite(valCbs) && valCbs > 0) {
        cbs = cbs.plus(new DecimalHalfEven(valCbs));
      }
      if (typeof valIcms === 'number' && Number.isFinite(valIcms) && valIcms > 0) {
        icms = icms.plus(new DecimalHalfEven(valIcms));
      }
      if (typeof valIpi === 'number' && Number.isFinite(valIpi) && valIpi > 0) {
        ipi = ipi.plus(new DecimalHalfEven(valIpi));
      }
      if (typeof valPis === 'number' && Number.isFinite(valPis) && valPis > 0) {
        pisCofins = pisCofins.plus(new DecimalHalfEven(valPis));
      }
      if (anoItem !== null && anoItem >= 2027) {
        temCreditos2027 = true;
      }
    }
    const total = ibs.plus(cbs);
    return {
      ibs: Number(ibs.toFixed(2)),
      cbs: Number(cbs.toFixed(2)),
      icms: Number(icms.toFixed(2)),
      ipi: Number(ipi.toFixed(2)),
      pisCofins: Number(pisCofins.toFixed(2)),
      total: Number(total.toFixed(2)),
      temItensAuditados: itensAuditados.length > 0 && (total.gt(0) || !temCreditos2027),
    };
  }, [itensAuditados]);

  const anoNotaAuditada = useMemo<number | null>(() => {
    if (itensAuditados.length === 0) return null;
    for (const item of itensAuditados) {
      const dataStr =
        (item as { documento?: { dhEmi?: string }; custoCpc16?: { dataEmissao?: string } })?.documento
          ?.dhEmi ??
        (item as { custoCpc16?: { dataEmissao?: string } })?.custoCpc16?.dataEmissao ??
        null;
      const mAno = typeof dataStr === 'string' ? dataStr.match(/\b(20\d{2})\b/) : null;
      if (mAno) return Number(mAno[1]);
    }
    return null;
  }, [itensAuditados]);

  const mapaCicloCreditoBase = useMemo<MapaCicloCreditoPorTributoV4>(() => {
    const destacado = somaCreditosAuditados.temItensAuditados
      ? somaCreditosAuditados.total
      : arredondarMoedaRfbNum(creditoSimuladoIbsCbs.replace(',', '.'));

    const dTotal = new DecimalHalfEven(Math.max(0, destacado));
    const dIbsSim = somaCreditosAuditados.temItensAuditados
      ? new DecimalHalfEven(somaCreditosAuditados.ibs)
      : dTotal.times(0.1).div(10.5).toDecimalPlaces(2);
    const dCbsSim = somaCreditosAuditados.temItensAuditados
      ? new DecimalHalfEven(somaCreditosAuditados.cbs)
      : dTotal.minus(dIbsSim).toDecimalPlaces(2);

    const anoBaseManual = /^\d{4}/.test(dataParidade) ? Number(dataParidade.slice(0, 4)) : 2027;
    const anoCicloEfetivo = anoNotaAuditada ?? (anoBaseManual >= 2027 ? anoBaseManual : 2027);
    const regimeCiclo = regimeResolvido.regime;
    const crtCiclo: '1' | '3' =
      regimeCiclo === 'SIMPLES_NACIONAL' || regimeCiclo === 'SIMPLES_HIBRIDO' ? '1' : '3';

    return avaliarCicloCreditoPorTributo({
      regimeAdquirente: regimeCiclo,
      crtAdquirente: crtCiclo,
      simplesHibrido: regimeResolvido.simplesOptanteHibrido,
      destinacao: 'revenda',
      anoFatoGerador: anoCicloEfetivo,
      documentoValidadoTecnicamente: resultadoValidacao
        ? (resultadoValidacao.valido ?? resultadoValidacao.sucesso)
        : true,
      debitoFornecedorExtintoSplitOuRad: modoExtincao === 'SPLIT_PAYMENT',
      valoresFornecedorXml: {
        icms: {
          cstOuCsosn: regimeResolvido.ehSimplesTradicional ? '102' : '00',
          valor: somaCreditosAuditados.temItensAuditados
            ? somaCreditosAuditados.icms
            : regimeResolvido.ehSimplesTradicional
              ? 0
              : 195.0,
        },
        ipi: {
          cst: '50',
          valor: somaCreditosAuditados.temItensAuditados ? somaCreditosAuditados.ipi : 0,
        },
        pisCofins: {
          cst: '01',
          valor: somaCreditosAuditados.temItensAuditados ? somaCreditosAuditados.pisCofins : 0,
        },
        ibs: {
          cst: cstParidade || '000',
          cClassTrib: cClassTribParidade || '000001',
          valor: dIbsSim.toNumber(),
        },
        cbs: {
          cst: cstParidade || '000',
          cClassTrib: cClassTribParidade || '000001',
          valor: dCbsSim.toNumber(),
        },
      },
      timestampIso: `${/^\d{4}-\d{2}-\d{2}$/.test(dataParidade) ? dataParidade : '2027-03-01'}T12:00:00Z`,
    });
  }, [
    somaCreditosAuditados,
    anoNotaAuditada,
    creditoSimuladoIbsCbs,
    dataParidade,
    regimeResolvido,
    resultadoValidacao,
    modoExtincao,
    cstParidade,
    cClassTribParidade,
  ]);

  const mapaCicloCreditoAtual = useMemo<MapaCicloCreditoPorTributoV4>(() => {
    let atual = mapaCicloCreditoBase;
    for (const item of eventosCiclo) {
      atual = aplicarEventoFiscalNoCicloCredito(atual, item.evento);
    }
    return atual;
  }, [mapaCicloCreditoBase, eventosCiclo]);

  const trilhaEventosConsolidada = useMemo(() => {
    const tributos =
      tributoFiltroTrilha === 'TODOS' ? TRIBUTOS_CICLO_ORDEM : [tributoFiltroTrilha];
    return tributos.flatMap((trib) =>
      mapaCicloCreditoAtual[trib].visao3EstadoCredito.trilhaTransicoes.map((t) => ({
        tributo: trib,
        ...t,
      }))
    );
  }, [mapaCicloCreditoAtual, tributoFiltroTrilha]);

  const painelPorRegime = useMemo(() => {
    const destacadoBase = somaCreditosAuditados.temItensAuditados
      ? somaCreditosAuditados.total
      : arredondarMoedaRfbNum(creditoSimuladoIbsCbs.replace(',', '.'));
    const ano = /^\d{4}/.test(dataParidade) ? Number(dataParidade.slice(0, 4)) : 2027;
    const anoApuracaoEfetivo = anoNotaAuditada ?? (ano >= 2027 ? ano : 2027);
    const pct = parseFloat(percentualExtincaoParcial.replace(',', '.'));
    return calcularPainelCreditosPorRegime({
      regimeEmpresa: regimeResolvido.regime,
      simplesOptanteHibrido: regimeResolvido.simplesOptanteHibrido,
      creditoDestacadoSimulado: destacadoBase,
      estagioExtincao: modoExtincao,
      percentualExtincaoParcial: Number.isFinite(pct) ? pct : 0,
      anoApuracao: anoApuracaoEfetivo,
    });
  }, [
    somaCreditosAuditados,
    anoNotaAuditada,
    creditoSimuladoIbsCbs,
    dataParidade,
    percentualExtincaoParcial,
    regimeResolvido,
    modoExtincao,
  ]);

  const painelCreditos = useMemo(() => {
    if (painelPorRegime.vedacaoSimplesTradicional) {
      return {
        destacado: 0,
        aApropriar: 0,
        apropriavel: 0,
        pctExtinto: 0,
      };
    }

    const ibsV3 = mapaCicloCreditoAtual.IBS.visao3EstadoCredito;
    const cbsV3 = mapaCicloCreditoAtual.CBS.visao3EstadoCredito;

    const potMotor = new DecimalHalfEven(ibsV3.valorPotencial).plus(
      new DecimalHalfEven(cbsV3.valorPotencial)
    );
    const apropMotor = new DecimalHalfEven(ibsV3.valorApropriavel).plus(
      new DecimalHalfEven(cbsV3.valorApropriavel)
    );
    const aApropMotor = new DecimalHalfEven(ibsV3.valorAApropriarArt47).plus(
      new DecimalHalfEven(cbsV3.valorAApropriarArt47)
    );

    if (eventosCiclo.length === 0 && modoExtincao === 'EXTINCAO_PARCIAL' && potMotor.gt(0)) {
      const p = parseFloat(percentualExtincaoParcial.replace(',', '.'));
      const pctExtinto = Number.isFinite(p) ? Math.min(100, Math.max(0, p)) : 0;
      const apropriavel = Number(potMotor.times(pctExtinto).dividedBy(100).toFixed(2));
      const aApropriar = Number(potMotor.minus(new DecimalHalfEven(apropriavel)).toFixed(2));
      return {
        destacado: Number(potMotor.toFixed(2)),
        aApropriar,
        apropriavel,
        pctExtinto,
      };
    }

    const potNum = Number(potMotor.toFixed(2));
    const apropNum = Number(apropMotor.toFixed(2));
    const aApropNum = Number(aApropMotor.toFixed(2));
    const pctExtinto =
      potNum > 0
        ? Number(new DecimalHalfEven(apropNum).times(100).div(potNum).toDecimalPlaces(1).toNumber())
        : 0;

    return {
      destacado: potNum,
      aApropriar: aApropNum,
      apropriavel: apropNum,
      pctExtinto,
    };
  }, [
    painelPorRegime.vedacaoSimplesTradicional,
    mapaCicloCreditoAtual,
    eventosCiclo.length,
    modoExtincao,
    percentualExtincaoParcial,
  ]);

  const citacoesApuracao = useMemo<NormativeCitation[]>(() => [
    {
      id: 'cit-lc214-art47',
      norma: 'Lei Complementar nº 214/2025 & OT CFC nº 01/2026',
      artigo: 'Art. 47 (Regra Geral de Crédito Condicionado à Extinção)',
      ementa: 'O direito ao crédito de IBS e CBS no documento de entrada fica condicionado à efetiva extinção dos débitos pelo fornecedor (Split Payment, RAD ou compensação), segregando a parcela A Apropriar da parcela Apropriável.',
      esfera: 'federal',
      statusVigencia: 'vigente',
    },
    {
      id: 'cit-lc214-art27-31',
      norma: 'Lei Complementar nº 214/2025',
      artigo: 'Art. 27 e Arts. 31 a 35 (Split Payment & Apuração Assistida)',
      ementa: 'Extinção imediata dos débitos no ato da liquidação financeira via Split Payment (inteligente ou simplificado), liberando o crédito em tempo real no Relatório de Apuração Assistida (RAD) da RFB e do CGIBS.',
      esfera: 'federal',
      statusVigencia: 'vigente',
    },
  ], []);

  const servicosLista = useMemo(
    () => [
      {
        nome: 'rtc-regime-regular',
        titulo: 'Calculadora RTC — Regime Regular (IBS/CBS/IS + XSD)',
        porta: '8080',
        dados: rtcStatusResp?.servicos?.regimeRegular,
      },
      {
        nome: 'rtc-simples',
        titulo: 'Calculadora RTC — Simples Nacional & Atividades',
        porta: '8082',
        dados: rtcStatusResp?.servicos?.simplesNacional,
      },
      {
        nome: 'rtc-danfse',
        titulo: 'Gerador Oficial DANFSe em PDF (RFB Go)',
        porta: '8084',
        dados: rtcStatusResp?.servicos?.danfse,
      },
    ],
    [rtcStatusResp]
  );

  const construirPayloadExportacao = useCallback(() => {
    return {
      empresa: empresaAtiva
        ? {
            razaoSocial: empresaAtiva.razaoSocial,
            cnpj: empresaAtiva.cnpj,
            uf: empresaAtiva.uf,
          }
        : null,
      regimeResolvido,
      modoOperacionalSaude,
      servicos: servicosLista.map((s) => ({
        nome: s.nome,
        titulo: s.titulo,
        porta: s.porta,
        online: Boolean(s.dados?.online),
        circuitBreaker: s.dados?.circuitBreaker,
        latenciaMs: s.dados?.latenciaMs ?? s.dados?.duracaoMs,
        erro: s.dados?.erro,
      })),
      validacaoXml: resultadoValidacao
        ? {
            modoOperacional: resultadoValidacao.modoOperacional || 'LOCAL_DETERMINISTICO',
            valido: Boolean(resultadoValidacao.valido),
            tipo: resultadoValidacao.tipo || xmlTipo,
            subtipo: resultadoValidacao.subtipo || xmlSubtipo,
            mensagem:
              resultadoValidacao.mensagem ||
              resultadoValidacao.problemDetail?.detail ||
              (resultadoValidacao.valido ? 'Conforme' : 'Pendências'),
            metadados: resultadoValidacao.metadados || null,
            achados: resultadoValidacao.achadosFallback || [],
          }
        : null,
      paridade: resultadoParidade
        ? {
            origemCalculo: resultadoParidade.origemCalculo,
            divergenciaMaximaCentavos: resultadoParidade.divergenciaMaximaCentavos,
            aviso: resultadoParidade.aviso,
            linhas: resultadoParidade.linhas,
          }
        : null,
      painelPorRegime,
      painelCreditos,
      mapaCicloCredito: mapaCicloCreditoAtual,
      trilhaEventos: trilhaEventosConsolidada,
    };
  }, [
    empresaAtiva,
    regimeResolvido,
    modoOperacionalSaude,
    servicosLista,
    resultadoValidacao,
    xmlTipo,
    xmlSubtipo,
    resultadoParidade,
    painelPorRegime,
    painelCreditos,
    mapaCicloCreditoAtual,
    trilhaEventosConsolidada,
  ]);

  const dispararDownloadLocal = useCallback((conteudo: string, nomeArquivo: string, mime: string) => {
    if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      try {
        const blob = new Blob([conteudo], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nomeArquivo;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      } catch {
        // Ambiente de teste JSDOM sem URL.createObjectURL compatível com Blob local
      }
    }
  }, []);

  const handleExportarLaudoHtml = useCallback(() => {
    const html = gerarRelatorioApuracaoRfbHtml(construirPayloadExportacao());
    const dataIso = new Date().toISOString().slice(0, 10);
    const arquivo = `relatorio_apuracao_rfb_${dataIso}.html`;
    dispararDownloadLocal(html, arquivo, 'text/html;charset=utf-8');
    setFeedbackExportacao(`Laudo HTML exportado com sucesso: ${arquivo}`);
  }, [construirPayloadExportacao, dispararDownloadLocal]);

  const handleExportarMemoriaCsv = useCallback(() => {
    const csv = gerarMemoriaApuracaoRfbCsv(construirPayloadExportacao());
    const dataIso = new Date().toISOString().slice(0, 10);
    const arquivo = `memoria_apuracao_rfb_${dataIso}.csv`;
    dispararDownloadLocal(csv, arquivo, 'text/csv;charset=utf-8');
    setFeedbackExportacao(`Memória CSV exportada com sucesso: ${arquivo}`);
  }, [construirPayloadExportacao, dispararDownloadLocal]);

  return (
    <section aria-label="Cockpit Operacional de Apuração Assistida RFB e CGIBS" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* CARD 1: SAÚDE & CONEXÃO DOS SIDECARS OFICIAIS RFB/CGIBS */}
      <div className="card" data-testid="card-saude-sidecars-rfb" style={{ marginBottom: 0 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
            paddingBottom: '12px',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span className="st-context-code">06 · RFB/CGIBS</span>
              <h2 style={{ margin: 0, fontSize: '16px', color: 'var(--ink)' }}>
                Saúde & Conexão dos Sidecars Oficiais RFB/CGIBS
              </h2>
              <span
                data-testid="badge-modo-operacional-rtc"
                className={`badge mono ${modoOperacionalSaude === 'OFICIAL_RFB' ? 'green' : 'amber'}`}
              >
                {modoOperacionalSaude}
              </span>
            </div>
            <p className="hint" style={{ margin: '4px 0 0', fontSize: '12.5px' }}>
              Monitoramento de disponibilidade em tempo real dos motores Java/Go oficiais da Receita Federal e fallback local determinístico.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span
              data-testid="resumo-online-sidecars"
              className={`badge mono ${servicosLista.every((s) => Boolean(s.dados?.online)) ? 'green' : servicosLista.some((s) => Boolean(s.dados?.online)) ? 'blue' : 'amber'}`}
              style={{ fontSize: '11.5px' }}
            >
              {servicosLista.some((s) => Boolean(s.dados?.online)) ? 'ONLINE' : 'OFFLINE'} ·{' '}
              {servicosLista.filter((s) => Boolean(s.dados?.online)).length}/{servicosLista.length}
            </span>
            <ExportMenuDropdown
              label="Exportar"
              dataTestId="btn-exportar-menu-aba6"
              items={[
                {
                  id: 'laudo-html',
                  label: '📄 Exportar Laudo HTML',
                  onSelect: handleExportarLaudoHtml,
                  title: 'Gerar laudo HTML consolidado da Apuração Assistida RFB/CGIBS',
                },
                {
                  id: 'memoria-csv',
                  label: '📊 Exportar Memória CSV',
                  onSelect: handleExportarMemoriaCsv,
                  title: 'Exportar memória de cálculo e trilha de créditos em CSV',
                },
              ]}
            />
            <button
              type="button"
              data-testid="btn-atualizar-status-rtc"
              onClick={() => consultarStatusSidecars({ force: true })}
              disabled={statusLoading}
              className="st-btn-secondary st-touch-target"
              style={{ minHeight: '44px', padding: '8px 14px' }}
            >
              {statusLoading ? 'Verificando Sidecars...' : '↻ Atualizar Status Sidecars'}
            </button>
          </div>
        </div>

        {feedbackExportacao && (
          <div
            data-testid="feedback-exportacao-aba6"
            role="status"
            aria-live="polite"
            className="small"
            style={{ color: 'var(--ok)', fontWeight: 600, marginTop: '10px' }}
          >
            {feedbackExportacao}
          </div>
        )}

        {statusErro && (
          <div className="note atencao" role="status" aria-live="polite" style={{ marginTop: '12px' }}>
            <div className="t">Sidecars RFB em contingência offline</div>
            <div className="x">{statusErro}</div>
          </div>
        )}

        <details style={{ marginTop: '12px' }}>
          <summary
            style={{
              cursor: 'pointer',
              fontSize: '12.5px',
              fontWeight: 600,
              color: 'var(--ink-2)',
              padding: '6px 0',
              userSelect: 'none',
            }}
          >
            Telemetria detalhada dos sidecars ({servicosLista.filter((s) => Boolean(s.dados?.online)).length}/{servicosLista.length} ONLINE)
          </summary>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: '12px',
              marginTop: '10px',
            }}
          >
            {servicosLista.map((sv) => {
              const online = Boolean(sv.dados?.online);
              const latenciaMs = sv.dados?.latenciaMs ?? sv.dados?.duracaoMs;
              const versaoDb = sv.dados?.versaoDb ?? sv.dados?.versaoBaseDados;
              const versaoApp = sv.dados?.versao;
              return (
                <div
                  key={sv.nome}
                  data-testid={`sidecar-card-${sv.nome}`}
                  className="st-subcard"
                  style={{
                    borderColor: online ? 'rgba(16, 185, 129, 0.4)' : 'var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <strong className="mono" style={{ fontSize: '12.5px', color: 'var(--ink)' }}>
                      {sv.nome}
                    </strong>
                    <span className={`badge mono ${online ? 'green' : 'grey'}`}>
                      {online ? 'ONLINE' : 'OFFLINE'}
                    </span>
                  </div>
                  <span className="small muted">{sv.titulo}</span>
                  <div className="small mono tabular-nums" style={{ color: 'var(--ink-2)' }}>
                    Porta {sv.porta} · Disjuntor: {formatarEstadoDisjuntor(sv.dados?.circuitBreaker, Boolean(statusErro && !sv.dados))}
                    {typeof latenciaMs === 'number' ? ` · ${latenciaMs} ms` : ''}
                  </div>
                  {(versaoApp || versaoDb) && (
                    <div className="small mono muted" data-testid={`sidecar-versao-${sv.nome}`}>
                      {[versaoApp ? `App ${versaoApp}` : null, versaoDb ? `Base ${versaoDb}` : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                  {!online && sv.dados?.status === 'OFFLINE_SNAPSHOT' && !sv.dados?.erro && (
                    <span className="small muted">
                      Modo snapshot local (sidecar Docker desligado ou RTC_LIVE_PROBE inativo)
                    </span>
                  )}
                  {sv.dados?.erro && (
                    <span className="small" style={{ color: 'var(--warn)' }}>
                      {sv.dados.erro}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </details>
      </div>

      {/* CARD 2: VALIDADOR OFICIAL XML RTC & SIMULADOR DE PARIDADE LOCAL x RFB */}
      <div className="card" data-testid="card-validador-paridade-rfb" style={{ marginBottom: 0 }}>
        <div style={{ marginBottom: '12px', paddingBottom: '10px', borderBottom: '1px solid var(--border-subtle)' }}>
          <h2 style={{ margin: 0, fontSize: '16px', color: 'var(--ink)' }}>
            Validador Oficial XML RTC & Simulador de Paridade Local × RFB
          </h2>
          <p className="hint" style={{ margin: '4px 0 0', fontSize: '12.5px' }}>
            Confronto estrutural XSD (NT 2025.002 / ATC nº 13/2026) e paridade centavo a centavo (ADR003 DecimalHalfEven) entre o motor local e a Calculadora Oficial RTC.
          </p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px' }}>
          {/* Sub-bloco 2A: Validador Oficial XML RTC */}
          <div className="st-subcard" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <h3 style={{ margin: 0, fontSize: '14px', color: 'var(--ink)' }}>
              1. Validador Oficial XML RTC (XSD RFB)
            </h3>

            <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label className="f" htmlFor="rtc-xml-tipo">Documento (tipo)</label>
                <select
                  id="rtc-xml-tipo"
                  value={xmlTipo}
                  onChange={(e) => setXmlTipo(e.target.value as 'nfe' | 'nfce' | 'nfse')}
                  style={{ minHeight: '44px' }}
                >
                  <option value="nfe">NF-e (Mod. 55)</option>
                  <option value="nfce">NFC-e (Mod. 65)</option>
                  <option value="nfse">NFS-e Nacional</option>
                </select>
              </div>
              <div>
                <label className="f" htmlFor="rtc-xml-subtipo">Escopo (subtipo)</label>
                <select
                  id="rtc-xml-subtipo"
                  value={xmlSubtipo}
                  onChange={(e) => setXmlSubtipo(e.target.value as 'grupo' | 'nota')}
                  style={{ minHeight: '44px' }}
                >
                  <option value="grupo">Grupo Tributário IBSCBS</option>
                  <option value="nota">Documento Completo</option>
                </select>
              </div>
            </div>

            <div>
              <label className="f" htmlFor="rtc-xml-file">Carregar arquivo .xml (máx. 5 MB)</label>
              <input
                id="rtc-xml-file"
                type="file"
                accept=".xml"
                onChange={(e) => handleCarregarArquivoXmlValidacao(e.target.files?.[0] || null)}
                style={{ minHeight: '44px' }}
              />
            </div>

            <div>
              <label className="f" htmlFor="rtc-xml-textarea">XML / Grupo IBSCBS para validação</label>
              <textarea
                id="rtc-xml-textarea"
                rows={6}
                value={xmlValidacao}
                onChange={(e) => {
                  const val = e.target.value;
                  setXmlValidacao(val);
                  aplicarDeteccaoXmlValidacao(val);
                }}
                className="mono"
                style={{ fontSize: '12px' }}
                placeholder="Cole o XML completo da NF-e/NFS-e ou o fragmento <IBSCBS>...</IBSCBS>"
              />
            </div>

            {avisoDeteccaoXml && (
              <div
                data-testid="aviso-deteccao-xml-rtc"
                role="status"
                aria-live="polite"
                className="note info"
                style={{ margin: 0 }}
              >
                <div className="x">{avisoDeteccaoXml}</div>
              </div>
            )}

            <button
              type="button"
              data-testid="btn-validar-xml-rtc"
              onClick={handleValidarXmlRtc}
              disabled={validandoXml}
              className="st-btn-primary st-touch-target"
              style={{ minHeight: '44px' }}
            >
              {validandoXml ? 'Validando na Calculadora RTC...' : '✓ Validar XML Oficial RTC'}
            </button>

            {resultadoValidacao && (
              <div
                data-testid="resultado-validacao-xml-rtc"
                role={resultadoValidacao.sucesso ? 'status' : 'alert'}
                aria-live="polite"
                className={`note ${
                  resultadoValidacao.sucesso && resultadoValidacao.valido
                    ? 'info'
                    : resultadoValidacao.sucesso
                      ? 'atencao'
                      : 'critico'
                }`}
              >
                <div className="t" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span>
                    {resultadoValidacao.modoOperacional === 'FALLBACK_LOCAL_DETERMINISTICO'
                      ? resultadoValidacao.valido
                        ? 'Validação estrutural local concluída (XSD oficial RFB pendente)'
                        : 'Validação estrutural local identificou pendências (XSD oficial RFB pendente)'
                      : resultadoValidacao.sucesso
                        ? resultadoValidacao.valido
                          ? 'XML em conformidade com o schema oficial RTC'
                          : 'XML reprovado na validação de schema RTC'
                        : 'Validador oficial RFB indisponível ou XML rejeitado'}
                  </span>
                  {resultadoValidacao.modoOperacional && (
                    <span
                      data-testid="badge-modo-validacao-xml"
                      className={`badge mono ${
                        resultadoValidacao.modoOperacional === 'OFICIAL_RFB' ? 'green' : 'amber'
                      }`}
                    >
                      {resultadoValidacao.modoOperacional}
                    </span>
                  )}
                </div>
                <div className="x">
                  {resultadoValidacao.mensagem ||
                    resultadoValidacao.problemDetail?.detail ||
                    `Tipo: ${resultadoValidacao.tipo} · Subtipo: ${resultadoValidacao.subtipo}${
                      typeof resultadoValidacao.duracaoMs === 'number'
                        ? ` · Tempo: ${resultadoValidacao.duracaoMs} ms`
                        : ''
                    }`}
                </div>
                {resultadoValidacao.achadosFallback && resultadoValidacao.achadosFallback.length > 0 && (
                  <ul style={{ margin: '6px 0 0', paddingLeft: '18px', fontSize: '12px' }}>
                    {resultadoValidacao.achadosFallback.map((a, idx) => (
                      <li key={`${a.codigo}-${idx}`}>
                        <strong className="mono">[{a.codigo}]</strong> {a.mensagem}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Sub-bloco 2B: Simulador de Paridade Local x RFB */}
          <div className="st-subcard" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <h3 style={{ margin: 0, fontSize: '14px', color: 'var(--ink)' }}>
              2. Simulador de Paridade Local × RFB (ADR003)
            </h3>

            <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label className="f" htmlFor="paridade-regime">Regime na Calculadora RTC</label>
                <select
                  id="paridade-regime"
                  value={regimeParidade}
                  onChange={(e) => setRegimeParidade(e.target.value as 'regular' | 'simples')}
                  style={{ minHeight: '44px' }}
                >
                  <option value="regular">Regime Regular (Real / Presumido / Simples Híbrido — IBS/CBS por fora)</option>
                  <option value="simples">Simples Nacional (Não Assistido)</option>
                </select>
              </div>
              <div>
                <label className="f" htmlFor="paridade-base">Base de Cálculo (R$)</label>
                <input
                  id="paridade-base"
                  type="text"
                  value={baseParidade}
                  onChange={(e) => setBaseParidade(e.target.value)}
                  className="mono tabular-nums"
                  style={{ minHeight: '44px' }}
                />
              </div>
            </div>

            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '10px' }}>
              <div>
                <label className="f" htmlFor="paridade-data">Data Fato Gerador</label>
                <input
                  id="paridade-data"
                  type="date"
                  value={dataParidade}
                  onChange={(e) => setDataParidade(e.target.value)}
                  style={{ minHeight: '44px' }}
                />
              </div>
              <div>
                <label className="f" htmlFor="paridade-ncm">NCM</label>
                <input
                  id="paridade-ncm"
                  type="text"
                  value={ncmParidade}
                  onChange={(e) => setNcmParidade(e.target.value)}
                  className="mono tabular-nums"
                  style={{ minHeight: '44px' }}
                />
              </div>
              <div>
                <label className="f" htmlFor="paridade-cst">CST IBS/CBS</label>
                <input
                  id="paridade-cst"
                  type="text"
                  value={cstParidade}
                  onChange={(e) => setCstParidade(e.target.value)}
                  className="mono tabular-nums"
                  style={{ minHeight: '44px' }}
                />
              </div>
              <div>
                <label className="f" htmlFor="paridade-cclasstrib">cClassTrib</label>
                <input
                  id="paridade-cclasstrib"
                  type="text"
                  value={cClassTribParidade}
                  onChange={(e) => setCClassTribParidade(e.target.value)}
                  className="mono tabular-nums"
                  style={{ minHeight: '44px' }}
                />
              </div>
            </div>

            <div className="grid" style={{ gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
              <div>
                <label className="f" htmlFor="paridade-uf">UF</label>
                <input
                  id="paridade-uf"
                  type="text"
                  maxLength={2}
                  value={ufParidade}
                  onChange={(e) => setUfParidade(e.target.value.toUpperCase())}
                  className="mono"
                  style={{ minHeight: '44px' }}
                />
              </div>
              <div>
                <label className="f" htmlFor="paridade-ibge">Município IBGE</label>
                <input
                  id="paridade-ibge"
                  type="text"
                  maxLength={7}
                  value={municipioIbge}
                  onChange={(e) => setMunicipioIbge(e.target.value)}
                  className="mono tabular-nums"
                  style={{ minHeight: '44px' }}
                />
              </div>
              <div>
                <label className="f" htmlFor="paridade-is">IS Informado (R$)</label>
                <input
                  id="paridade-is"
                  type="text"
                  value={isParidade}
                  onChange={(e) => setIsParidade(e.target.value)}
                  className="mono tabular-nums"
                  style={{ minHeight: '44px' }}
                />
              </div>
            </div>

            <button
              type="button"
              data-testid="btn-simular-paridade-rtc"
              onClick={handleSimularParidade}
              disabled={calculandoParidade}
              className="st-btn-secondary st-touch-target"
              style={{ minHeight: '44px' }}
            >
              {calculandoParidade ? 'Comparando Local × RFB...' : '⚖️ Confrontar Motor Local × Calculadora RTC'}
            </button>

            {resultadoParidade && (
              <div data-testid="resultado-paridade-rtc" role="status" aria-live="polite">
                {resultadoParidade.erro ? (
                  <div className="note critico">
                    <div className="t">Falha no confronto de paridade</div>
                    <div className="x">{resultadoParidade.erro}</div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span className={`badge mono ${resultadoParidade.origemCalculo === 'OFICIAL_RFB' ? 'green' : 'amber'}`}>
                        {resultadoParidade.origemCalculo}
                      </span>
                      <span
                        data-testid="badge-divergencia-paridade"
                        className={`badge mono tabular-nums ${
                          resultadoParidade.origemCalculo !== 'OFICIAL_RFB'
                            ? 'amber'
                            : resultadoParidade.divergenciaMaximaCentavos === 0
                              ? 'green'
                              : 'red'
                        }`}
                      >
                        {resultadoParidade.origemCalculo !== 'OFICIAL_RFB'
                          ? 'Simulação Local — Sidecar RFB Offline (sem confronto oficial)'
                          : resultadoParidade.divergenciaMaximaCentavos === 0
                            ? 'Paridade Exata (0 centavos)'
                            : `Divergência máxima: ${resultadoParidade.divergenciaMaximaCentavos} centavo(s)`}
                      </span>
                    </div>

                    {resultadoParidade.aviso && (
                      <p className="small" style={{ margin: 0, color: 'var(--warn)' }}>
                        {resultadoParidade.aviso}
                      </p>
                    )}

                    <div className="scroll">
                      <table className="tb">
                        <thead>
                          <tr>
                            <th>Tributo / Base</th>
                            <th className="num">Local (Half-Even)</th>
                            <th className="num">RTC RFB</th>
                            <th className="num">Δ (centavos)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resultadoParidade.linhas.map((linha) => (
                            <tr key={linha.campo}>
                              <td>{linha.campo}</td>
                              <td className="num mono tabular-nums">R$ {linha.localValor}</td>
                              <td className="num mono tabular-nums">R$ {linha.rfbValor}</td>
                              <td
                                className="num mono tabular-nums"
                                style={{
                                  fontWeight: 700,
                                  color: linha.diferencaCentavos === 0 ? 'var(--ok)' : 'var(--bad)',
                                }}
                              >
                                {linha.diferencaCentavos > 0 ? `+${linha.diferencaCentavos}` : linha.diferencaCentavos}¢
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* CARD 3: DANFSe PADRÃO NACIONAL & NFS-e */}
      <div className="card" data-testid="card-danfse-nfse-rfb" style={{ marginBottom: 0 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
            marginBottom: '12px',
            paddingBottom: '10px',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '16px', color: 'var(--ink)' }}>
              DANFSe Padrão Nacional & Auditoria de NFS-e / DPS
            </h2>
            <p className="hint" style={{ margin: '4px 0 0', fontSize: '12.5px' }}>
              Auditoria determinística (NTs 004, 007, 008 e 009 + Ato Conjunto nº 7/2026) e geração oficial do DANFSe PDF via sidecar Go (rtc-danfse:8084).
            </p>
          </div>
        </div>

        {resultadoNfse ? (
          <PainelNfseDanfse
            resultado={resultadoNfse}
            empresaAtivaNome={empresaAtiva?.razaoSocial}
            onVoltarParaUpload={() => setResultadoNfse(null)}
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' }}>
              <div>
                <label className="f" htmlFor="danfse-nfse-file">Upload de XML NFS-e / DPS Padrão Nacional</label>
                <input
                  id="danfse-nfse-file"
                  type="file"
                  accept=".xml"
                  onChange={(e) => handleUploadNfseXml(e.target.files?.[0] || null)}
                  style={{ minHeight: '44px' }}
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  data-testid="btn-auditar-nfse-rfb"
                  onClick={() => handleAuditarNfseDanfse()}
                  disabled={auditandoNfse}
                  className="st-btn-secondary st-touch-target"
                  style={{ minHeight: '44px', padding: '8px 16px' }}
                >
                  {auditandoNfse ? 'Auditando NFS-e...' : '📄 Auditar NFS-e e Abrir Painel DANFSe'}
                </button>
              </div>
            </div>

            <div>
              <label className="f" htmlFor="danfse-nfse-xml">Ou cole o XML da NFS-e / DPS Nacional</label>
              <textarea
                id="danfse-nfse-xml"
                rows={4}
                value={xmlNfse}
                onChange={(e) => {
                  const val = e.target.value;
                  setXmlNfse(val);
                  const metaNfse = detectarMetadadosXmlDfe(val);
                  if (metaNfse.modelo === '55' || metaNfse.modelo === '65') {
                    setAvisoNfseTipoInvalido(
                      `XML identificado como Modelo ${metaNfse.modelo} (${metaNfse.modelo === '65' ? 'NFC-e' : 'NF-e'}). Utilize o Validador XML RTC no Card 2 acima para este documento.`
                    );
                  } else {
                    setAvisoNfseTipoInvalido(null);
                  }
                }}
                className="mono"
                style={{ fontSize: '12px' }}
                placeholder="<NFSe ...><infNFSe>...</infNFSe></NFSe> ou <DPS ...>"
              />
            </div>

            {avisoNfseTipoInvalido && (
              <div className="note atencao" role="status" aria-live="polite" data-testid="aviso-nfse-tipo-invalido">
                <div className="t">Documento não é NFS-e / DPS</div>
                <div className="x">{avisoNfseTipoInvalido}</div>
              </div>
            )}

            {erroNfse && (
              <div className="note critico" role="alert">
                <div className="t">Atenção na leitura de NFS-e / DPS</div>
                <div className="x">{erroNfse}</div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* CARD 4: PAINEL GERENCIAL DE CRÉDITOS IBS/CBS (LC 214/2025 ARTS. 27, 31-35 E 47) */}
      <div className="card" data-testid="card-creditos-ibs-cbs-rfb" style={{ marginBottom: 0 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
            marginBottom: '12px',
            paddingBottom: '10px',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '16px', color: 'var(--ink)' }}>
              Painel Gerencial de Créditos IBS/CBS (Ciclo LC 214/2025 Arts. 27, 31–35 e 47)
            </h2>
            <p className="hint" style={{ margin: '4px 0 0', fontSize: '12.5px' }}>
              Controle dos 3 estágios do crédito na Apuração Assistida: Destacado no DF-e, A Apropriar (pendente de extinção) e Apropriável / Extinto (Split Payment / RAD).
            </p>
          </div>

          <button
            type="button"
            data-testid="btn-atalho-empresa-aba6"
            onClick={() => navegarParaAba('clientes')}
            className="st-btn-secondary st-touch-target"
            style={{ minHeight: '44px', padding: '8px 14px' }}
          >
            {empresaAtiva ? `Empresa: ${empresaAtiva.razaoSocial}` : 'Selecionar Empresa (Aba 0)'}
          </button>
        </div>

        <div className="st-subcard" style={{ marginBottom: '12px', fontSize: '12.5px' }}>
          <strong>Empresa Ativa:</strong>{' '}
          {empresaAtiva ? (
            <>
              <span>{empresaAtiva.razaoSocial}</span> · CNPJ{' '}
              <span className="mono tabular-nums">{empresaAtiva.cnpj}</span> · Regime:{' '}
              <span
                data-testid="badge-regime-empresa-aba6"
                className={`badge mono ${regimeResolvido.ehSimplesTradicional ? 'amber' : 'blue'}`}
              >
                {regimeResolvido.regime}
              </span>{' '}
              <span className="small muted">({regimeResolvido.rotulo})</span>
            </>
          ) : (
            <>
              <span className="muted">Nenhuma empresa ativa selecionada</span> ·{' '}
              <span data-testid="badge-regime-empresa-aba6" className="badge blue mono">
                {regimeResolvido.regime}
              </span>{' '}
              <span className="small muted">({regimeResolvido.rotulo})</span>
            </>
          )}
        </div>

        {painelPorRegime.vedacaoSimplesTradicional && (
          <div
            data-testid="aviso-vedacao-simples-aba6"
            className="note atencao"
            role="status"
            aria-live="polite"
            style={{ marginBottom: '12px' }}
          >
            <div className="t">Regime do Simples Nacional sem apropriação própria de créditos</div>
            <div className="x">
              {painelPorRegime.avisoIcms}. {painelPorRegime.orientacaoRegime}
            </div>
          </div>
        )}

        <div
          className="grid"
          style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', marginBottom: '14px' }}
        >
          <div className="st-subcard" data-testid="estagio-credito-1">
            <span className="small muted" style={{ display: 'block' }}>
              1. Crédito Destacado no DF-e (Potencial)
            </span>
            <strong className="mono tabular-nums" style={{ fontSize: '18px', color: 'var(--accent-blue)' }}>
              {formatarBrl(painelCreditos.destacado)}
            </strong>
            <span className="small muted" style={{ display: 'block', marginTop: '4px' }}>
              {somaCreditosAuditados.temItensAuditados
                ? `Originado de ${itensAuditados.length} item(ns) auditado(s) na Entrada`
                : 'Base potencial destacada nas aquisições de entrada'}
            </span>
          </div>

          <div className="st-subcard" data-testid="estagio-credito-2">
            <span className="small muted" style={{ display: 'block' }}>
              2. A Apropriar (Aguardando Extinção — Art. 47 LC 214/25)
            </span>
            <strong className="mono tabular-nums" style={{ fontSize: '18px', color: 'var(--warn)' }}>
              {formatarBrl(painelCreditos.aApropriar)}
            </strong>
            <span className="small muted" style={{ display: 'block', marginTop: '4px' }}>
              Aguardando liquidação pelo fornecedor (OT CFC 01/2026)
            </span>
          </div>

            <div className="st-subcard" data-testid="estagio-credito-3">
            <span className="small muted" style={{ display: 'block' }}>
              3. Apropriável / Extinto (Split Payment / RAD — Art. 27)
            </span>
            <strong className="mono tabular-nums" style={{ fontSize: '18px', color: 'var(--ok)' }}>
              {formatarBrl(painelCreditos.apropriavel)}
            </strong>
            <span className="small muted" style={{ display: 'block', marginTop: '4px' }}>
              Crédito disponível para compensação imediata ({painelCreditos.pctExtinto}%)
            </span>
          </div>
        </div>

        {/* COMPARATIVO COM SPLIT PAYMENT x SEM SPLIT PAYMENT */}
        <div
          data-testid="comparativo-split-apuracao-rfb"
          className="st-subcard"
          style={{ marginBottom: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <strong style={{ fontSize: 13.5 }}>
              Comparativo Com Split Payment (Art. 27) × Sem Split Payment (Art. 47 / OT CFC 01/2026)
            </strong>
            <span className="badge mono tabular-nums">
              Δ Capital de Giro Imediato: {formatarBrl(painelPorRegime.comparativoSplitApuracao.deltaCapitalDeGiro)}
            </span>
          </div>

          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' }}>
            <div className="st-subcard" style={{ borderColor: 'rgba(16, 185, 129, 0.35)' }}>
              <span className="small muted" style={{ display: 'block' }}>
                Com Split Payment (Arts. 27 e 31–35 LC 214/25)
              </span>
              <strong className="mono tabular-nums" style={{ fontSize: '16px', color: 'var(--ok)' }}>
                Apropriável Imediato: {formatarBrl(painelPorRegime.comparativoSplitApuracao.comSplitPayment.apropriavelImediato)}
              </strong>
              <div className="small mono tabular-nums" style={{ marginTop: '4px' }}>
                A Apropriar: {formatarBrl(painelPorRegime.comparativoSplitApuracao.comSplitPayment.aApropriar)} ·{' '}
                {painelPorRegime.comparativoSplitApuracao.comSplitPayment.status}
              </div>
              <div className="small muted" style={{ marginTop: '2px' }}>
                {painelPorRegime.comparativoSplitApuracao.comSplitPayment.fundamentoLegal}
              </div>
            </div>

            <div className="st-subcard" style={{ borderColor: 'rgba(245, 158, 11, 0.35)' }}>
              <span className="small muted" style={{ display: 'block' }}>
                Sem Split Payment (Art. 47 LC 214/25 · OT CFC 01/2026)
              </span>
              <strong className="mono tabular-nums" style={{ fontSize: '16px', color: 'var(--warn)' }}>
                Apropriável Imediato: {formatarBrl(painelPorRegime.comparativoSplitApuracao.semSplitPayment.apropriavelImediato)}
              </strong>
              <div className="small mono tabular-nums" style={{ marginTop: '4px' }}>
                A Apropriar: {formatarBrl(painelPorRegime.comparativoSplitApuracao.semSplitPayment.aApropriar)} ·{' '}
                {painelPorRegime.comparativoSplitApuracao.semSplitPayment.status}
              </div>
              <div className="small muted" style={{ marginTop: '2px' }}>
                {painelPorRegime.comparativoSplitApuracao.semSplitPayment.fundamentoLegal}
              </div>
            </div>
          </div>

          {painelPorRegime.comparativoSplitApuracao.motivoNaoAplicavel && (
            <div className="small muted">
              {painelPorRegime.comparativoSplitApuracao.motivoNaoAplicavel}
            </div>
          )}
        </div>

        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px', marginBottom: '12px' }}>
          {!somaCreditosAuditados.temItensAuditados && (
            <div>
              <label className="f" htmlFor="creditos-potenciais-input">Crédito Destacado Simulado (R$)</label>
              <input
                id="creditos-potenciais-input"
                type="text"
                value={creditoSimuladoIbsCbs}
                onChange={(e) => setCreditoSimuladoIbsCbs(e.target.value)}
                className="mono tabular-nums"
                style={{ minHeight: '44px' }}
              />
            </div>
          )}

          <div>
            <label className="f" htmlFor="creditos-modo-extincao">Estágio de Extinção Financeira (RAD / Split)</label>
            <select
              id="creditos-modo-extincao"
              value={modoExtincao}
              onChange={(e) => setModoExtincao(e.target.value as ModoExtincaoCredito)}
              style={{ minHeight: '44px' }}
            >
              <option value="SPLIT_PAYMENT">Split Payment Liquidado (100% Apropriável)</option>
              <option value="EXTINCAO_PARCIAL">Extinção Parcial na Liquidação</option>
              <option value="AGUARDANDO_FORNECEDOR">Aguardando Extinção do Débito (0% Apropriável)</option>
            </select>
          </div>

          {modoExtincao === 'EXTINCAO_PARCIAL' && (
            <div>
              <label className="f" htmlFor="creditos-pct-extinto">Percentual Extinto (%)</label>
              <input
                id="creditos-pct-extinto"
                type="number"
                min={0}
                max={100}
                value={percentualExtincaoParcial}
                onChange={(e) => setPercentualExtincaoParcial(e.target.value)}
                className="mono tabular-nums"
                style={{ minHeight: '44px' }}
              />
            </div>
          )}
        </div>

        {/* EVOLUCAO V4: MATRIZ DOS 5 TRIBUTOS NO CICLO DO CREDITO */}
        <div style={{ marginTop: 12, marginBottom: 12 }}>
          <strong style={{ display: 'block', fontSize: 13.5, marginBottom: 8 }}>
            Ciclo de Vida do Crédito por Tributo (Motor v4 · 3 Visões)
          </strong>
          <div className="scroll">
            <table className="tb" data-testid="tabela-ciclo-credito-tributos" style={{ fontSize: 12 }}>
              <thead>
                <tr>
                  <th>Tributo</th>
                  <th>Visão 1 · XML Fornecedor</th>
                  <th>Visão 2 · Direito Adquirente</th>
                  <th>Visão 3 · Estado</th>
                  <th className="num">Potencial</th>
                  <th className="num">A Apropriar (Art. 47)</th>
                  <th className="num">Apropriável</th>
                  <th className="num">Estornado / Glosado</th>
                </tr>
              </thead>
              <tbody>
                {TRIBUTOS_CICLO_ORDEM.map((trib) => {
                  const dado = mapaCicloCreditoAtual[trib];
                  const v1 = dado.visao1FornecedorXml;
                  const v2 = dado.visao2EnquadramentoAdquirente;
                  const v3 = dado.visao3EstadoCredito;
                  return (
                    <tr key={trib} data-testid={`linha-ciclo-${trib}`}>
                      <td className="mono">{trib}</td>
                      <td className="mono small tabular-nums">
                        {v1.estado} · {v1.cstOuCsosn || '—'} · {formatarBrl(v1.valorDestacado)}
                      </td>
                      <td className="small">
                        {v2.direitoMaterialCredito ? 'Elegível' : 'Sem direito'} ({v2.destinacao})
                      </td>
                      <td className="mono">{v3.estado}</td>
                      <td className="num mono tabular-nums">{formatarBrl(v3.valorPotencial)}</td>
                      <td className="num mono tabular-nums">{formatarBrl(v3.valorAApropriarArt47)}</td>
                      <td className="num mono tabular-nums">{formatarBrl(v3.valorApropriavel)}</td>
                      <td className="num mono tabular-nums">{formatarBrl(v3.valorEstornadoGlosado)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* SIMULADOR RAPIDO DE EVENTOS DERIVADOS (APPEND-ONLY) */}
        <div
          data-testid="simulador-eventos-ciclo-credito"
          className="st-subcard"
          style={{ marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 13 }}>
              Simulador de Eventos Derivados (Trilha Append-Only)
            </strong>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <label htmlFor="ciclo-devolucao-pct" className="small muted">
                % Devolução Parcial:
              </label>
              <input
                id="ciclo-devolucao-pct"
                type="number"
                min={1}
                max={100}
                value={proporcaoDevolucaoPct}
                onChange={(e) => setProporcaoDevolucaoPct(e.target.value)}
                className="mono tabular-nums"
                style={{ width: 80, minHeight: '44px' }}
              />
              <label htmlFor="ciclo-filtro-tributo" className="small muted">
                Tributo trilha:
              </label>
              <select
                id="ciclo-filtro-tributo"
                value={tributoFiltroTrilha}
                onChange={(e) =>
                  setTributoFiltroTrilha(e.target.value as 'TODOS' | TributoCicloCredito)
                }
                style={{ minHeight: '44px' }}
              >
                <option value="TODOS">Todos os 5 tributos</option>
                {TRIBUTOS_CICLO_ORDEM.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="btn-evento-extincao-split"
              className="st-btn-secondary st-touch-target"
              style={{ minHeight: '44px', padding: '6px 12px' }}
              onClick={() => {
                setModoExtincao('SPLIT_PAYMENT');
                setEventosCiclo([]);
                setFeedbackEventoCiclo(
                  'Extinção Split/RAD confirmada (Art. 27 LC 214/25): saldo IBS/CBS apropriável atualizado.'
                );
              }}
            >
              ✓ Extinção Split/RAD
            </button>

            <button
              type="button"
              data-testid="btn-evento-devolucao-parcial"
              className="st-btn-secondary st-touch-target"
              style={{ minHeight: '44px', padding: '6px 12px' }}
              onClick={() => {
                const p = Math.min(
                  100,
                  Math.max(1, parseFloat(proporcaoDevolucaoPct.replace(',', '.')) || 30)
                );
                const prop = p / 100;
                const ts = new Date().toISOString();
                setEventosCiclo((prev) => [
                  ...prev,
                  {
                    id: `ev-${prev.length + 1}`,
                    evento: {
                      tipo: 'DEVOLUCAO_PARCIAL',
                      proporcaoDevolucao: prop,
                      motivo: `Devolução parcial ${p}%`,
                      fundamentoLegal: 'Art. 47 LC 214/2025 / Ajuste NF-e devolução',
                      timestampIso: ts,
                    },
                  },
                ]);
                setFeedbackEventoCiclo(`Evento DEVOLUCAO_PARCIAL (${p}%) registrado na trilha.`);
              }}
            >
              ↩ Devolução Parcial
            </button>

            <button
              type="button"
              data-testid="btn-evento-cancelamento"
              className="st-btn-secondary st-touch-target"
              style={{ minHeight: '44px', padding: '6px 12px' }}
              onClick={() => {
                const ts = new Date().toISOString();
                setEventosCiclo((prev) => [
                  ...prev,
                  {
                    id: `ev-${prev.length + 1}`,
                    evento: {
                      tipo: 'CANCELAMENTO',
                      motivo: 'Cancelamento do DF-e de entrada',
                      fundamentoLegal: 'MOC NF-e / Estorno integral por cancelamento',
                      timestampIso: ts,
                    },
                  },
                ]);
                setFeedbackEventoCiclo('Evento CANCELAMENTO registrado: créditos estornados.');
              }}
            >
              ✕ Cancelamento
            </button>

            <button
              type="button"
              data-testid="btn-evento-estorno"
              className="st-btn-secondary st-touch-target"
              style={{ minHeight: '44px', padding: '6px 12px' }}
              onClick={() => {
                const ts = new Date().toISOString();
                setEventosCiclo((prev) => [
                  ...prev,
                  {
                    id: `ev-${prev.length + 1}`,
                    evento: {
                      tipo: 'ESTORNO_REGRA',
                      motivo: 'Estorno por glosa / destinação não creditável',
                      fundamentoLegal: 'LC 87/96 + Art. 57 LC 214/2025',
                      timestampIso: ts,
                    },
                  },
                ]);
                setFeedbackEventoCiclo('Evento ESTORNO registrado na trilha append-only.');
              }}
            >
              ⛔ Estorno
            </button>

            {eventosCiclo.length > 0 && (
              <button
                type="button"
                data-testid="btn-resetar-eventos-ciclo"
                className="mini st-touch-target"
                style={{ minHeight: '44px', padding: '6px 12px' }}
                onClick={() => {
                  setEventosCiclo([]);
                  setFeedbackEventoCiclo('Eventos simulados limpos.');
                }}
              >
                ↺ Resetar Eventos
              </button>
            )}
          </div>

          {feedbackEventoCiclo && (
            <div role="status" aria-live="polite" className="small" style={{ color: 'var(--ok)' }}>
              {feedbackEventoCiclo}
            </div>
          )}

          <div data-testid="trilha-ciclo-credito-append-only" className="scroll">
            <table className="tb" style={{ fontSize: 11.5 }}>
              <thead>
                <tr>
                  <th>Tributo</th>
                  <th>Ordem</th>
                  <th>Transição</th>
                  <th>Evento</th>
                  <th className="num">Anterior → Atual</th>
                  <th>Fundamento Legal</th>
                </tr>
              </thead>
              <tbody>
                {trilhaEventosConsolidada.map((tr, idx) => (
                  <tr key={`${tr.tributo}-${tr.ordem}-${idx}`}>
                    <td className="mono">{tr.tributo}</td>
                    <td className="mono tabular-nums">{tr.ordem}</td>
                    <td className="mono">
                      {tr.de} → {tr.para}
                    </td>
                    <td>{tr.evento}</td>
                    <td className="num mono tabular-nums">
                      {formatarBrl(tr.valorAnterior)} → {formatarBrl(tr.valorAtual)}
                    </td>
                    <td className="small">{tr.fundamentoLegal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <LegalCitationBlock
          title="Fundamentação Legal do Ciclo de Créditos na Apuração Assistida"
          citations={citacoesApuracao}
          currentLevel={nivel}
          defaultCollapsed={nivel === 'gerencial'}
        />
      </div>

      <ExportadoresFiscaisPrCard empresaAtiva={empresaAtiva} />
    </section>
  );
}
