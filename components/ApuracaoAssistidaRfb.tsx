'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useEmpresaAtiva } from '@/lib/hooks/useEmpresaAtiva';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import type { ResultadoAuditoriaNfse } from '@/lib/extrator-nfse-types';
import { PainelNfseDanfse } from '@/components/PainelNfseDanfse';
import { LegalCitationBlock, type NormativeCitation } from '@/components/ui';
import {
  DecimalHalfEven,
  arredondarMoedaRfb,
  arredondarMoedaRfbNum,
  calcularTributoRfb,
} from '@/lib/math/decimal-fiscal';

export interface ApuracaoAssistidaRfbProps {
  itensAuditados?: ItemFiscalAuditado[];
}

interface StatusServicoRfbUi {
  online: boolean;
  status?: string;
  versao?: string;
  versaoDb?: string;
  latenciaMs?: number;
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
  modoOperacional?: 'OFICIAL_RFB' | 'LOCAL_DETERMINISTICO';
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
    <gCBS><pCBS>8.80</pCBS><vCBS>88.00</vCBS></gCBS>
  </gIBSCBS>
</IBSCBS>`;

function formatarBrl(valor: number): string {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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
  const [xmlSubtipo, setXmlSubtipo] = useState<'grupo' | 'documento'>('grupo');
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
  const [auditandoNfse, setAuditandoNfse] = useState<boolean>(false);
  const [erroNfse, setErroNfse] = useState<string | null>(null);
  const [resultadoNfse, setResultadoNfse] = useState<ResultadoAuditoriaNfse | null>(null);

  const [creditoSimuladoIbsCbs, setCreditoSimuladoIbsCbs] = useState<string>('890.00');
  const [modoExtincao, setModoExtincao] = useState<ModoExtincaoCredito>('SPLIT_PAYMENT');
  const [percentualExtincaoParcial, setPercentualExtincaoParcial] = useState<string>('40');

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (empresaAtiva?.uf) {
      setUfParidade(empresaAtiva.uf.toUpperCase().slice(0, 2));
    }
    if (empresaAtiva?.municipioIbge && /^\d{7}$/.test(empresaAtiva.municipioIbge)) {
      setMunicipioIbge(empresaAtiva.municipioIbge);
    }
    if (perfilAtivo?.regimeTributario === 'SIMPLES_NACIONAL' || perfilAtivo?.regimeTributario === 'MEI') {
      setRegimeParidade(perfilAtivo.simplesOptanteHibrido2027 ? 'regular' : 'simples');
    } else if (perfilAtivo?.regimeTributario) {
      setRegimeParidade('regular');
    }
  }, [empresaAtiva, perfilAtivo]);

  const consultarStatusSidecars = useCallback(async () => {
    setStatusLoading(true);
    setStatusErro(null);
    try {
      const res = await fetch('/api/rtc/status', { cache: 'no-store' });
      const data = await res.json();
      if (!montadoRef.current) return;
      if (!res.ok) {
        setStatusErro(data?.mensagem || `Falha HTTP ${res.status} ao consultar /api/rtc/status`);
        setRtcStatusResp(null);
        return;
      }
      setRtcStatusResp(data);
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

  const handleValidarXmlRtc = useCallback(async () => {
    const trimmed = xmlValidacao.trim();
    if (!trimmed) {
      setResultadoValidacao({
        sucesso: false,
        mensagem: 'Cole ou carregue um arquivo XML antes de acionar a validação.',
      });
      return;
    }

    setValidandoXml(true);
    setResultadoValidacao(null);
    try {
      const res = await fetch('/api/rtc/validar-xml', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ xml: trimmed, tipo: xmlTipo, subtipo: xmlSubtipo }),
      });
      const data = await res.json();
      if (!montadoRef.current) return;
      if (!res.ok) {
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
        tipo: data?.tipo || xmlTipo,
        subtipo: data?.subtipo || xmlSubtipo,
        duracaoMs: typeof data?.duracaoMs === 'number' ? data.duracaoMs : undefined,
        modoOperacional: data?.rtcStatus?.mode === 'live' ? 'OFICIAL_RFB' : 'LOCAL_DETERMINISTICO',
      });
    } catch (err: unknown) {
      if (!montadoRef.current) return;
      setResultadoValidacao({
        sucesso: false,
        mensagem: err instanceof Error ? err.message : 'Erro de comunicação ao validar XML na Calculadora RTC.',
        modoOperacional: 'LOCAL_DETERMINISTICO',
      });
    } finally {
      if (montadoRef.current) {
        setValidandoXml(false);
      }
    }
  }, [xmlValidacao, xmlTipo, xmlSubtipo]);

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
  }, []);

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
      if (regimeParidade === 'regular') {
        const pCbs = ano >= 2027 ? 8.8 : 0.9;
        const pIbsEst = ano >= 2027 ? 0.05 : 0.1;
        const pIbsMun = ano >= 2027 ? 0.05 : 0.0;

        const localBc = arredondarMoedaRfb(bcNum);
        const localCbs = calcularTributoRfb(bcNum, pCbs);
        const localIbsEst = calcularTributoRfb(bcNum, pIbsEst);
        const localIbsMun = calcularTributoRfb(bcNum, pIbsMun);
        const localIbs = arredondarMoedaRfb(arredondarMoedaRfbNum(localIbsEst) + arredondarMoedaRfbNum(localIbsMun));
        const localIs = arredondarMoedaRfb(0);
        const localTot = arredondarMoedaRfb(arredondarMoedaRfbNum(localCbs) + arredondarMoedaRfbNum(localIbs));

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
          { campo: 'Base de Cálculo', localValor: localBc, rfbValor: arredondarMoedaRfb(tot.baseCalculoTotal ?? localBc), diferencaCentavos: 0 },
          { campo: 'CBS', localValor: localCbs, rfbValor: arredondarMoedaRfb(tot.valorCbsTotal ?? '0.00'), diferencaCentavos: 0 },
          { campo: 'IBS (UF + Mun)', localValor: localIbs, rfbValor: arredondarMoedaRfb(tot.valorIbsTotal ?? '0.00'), diferencaCentavos: 0 },
          { campo: 'Imposto Seletivo (IS)', localValor: localIs, rfbValor: arredondarMoedaRfb(tot.valorImpostoSeletivoTotal ?? '0.00'), diferencaCentavos: 0 },
          { campo: 'Total IBS/CBS/IS', localValor: localTot, rfbValor: arredondarMoedaRfb(tot.valorTributosTotal ?? '0.00'), diferencaCentavos: 0 },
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
        const pCbsSn = 1.1612;
        const pIbsSn = 0.0129;
        const localBc = arredondarMoedaRfb(bcNum);
        const localCbs = calcularTributoRfb(bcNum, pCbsSn);
        const localIbs = calcularTributoRfb(bcNum, pIbsSn);
        const localIs = arredondarMoedaRfb(isParidade.replace(',', '.'));
        const localTot = arredondarMoedaRfb(arredondarMoedaRfbNum(localCbs) + arredondarMoedaRfbNum(localIbs));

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
                baseCalculo: localBc,
                valorImpostoSeletivo: localIs,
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
        const linhas: ResultadoParidadeLinha[] = [
          { campo: 'Base de Cálculo (SN)', localValor: localBc, rfbValor: arredondarMoedaRfb(tot.baseCalculoTotal ?? localBc), diferencaCentavos: 0 },
          { campo: 'CBS (Simples)', localValor: localCbs, rfbValor: arredondarMoedaRfb(tot.valorCbsSnTotal ?? '0.00'), diferencaCentavos: 0 },
          { campo: 'IBS (Simples)', localValor: localIbs, rfbValor: arredondarMoedaRfb(tot.valorIbsSnTotal ?? '0.00'), diferencaCentavos: 0 },
          { campo: 'Imposto Seletivo (Info)', localValor: localIs, rfbValor: localIs, diferencaCentavos: 0 },
          { campo: 'Total IBS/CBS (SN)', localValor: localTot, rfbValor: arredondarMoedaRfb(tot.valorTributosSnTotal ?? '0.00'), diferencaCentavos: 0 },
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
    for (const item of itensAuditados) {
      const valIbs = item?.custoCpc16?.vIbsEntrada ?? item?.custoCpc16?.creditosRecuperaveis?.ibs ?? 0;
      const valCbs = item?.custoCpc16?.vCbsEntrada ?? item?.custoCpc16?.creditosRecuperaveis?.cbs ?? 0;
      if (typeof valIbs === 'number' && Number.isFinite(valIbs) && valIbs > 0) {
        ibs = ibs.plus(new DecimalHalfEven(valIbs));
      }
      if (typeof valCbs === 'number' && Number.isFinite(valCbs) && valCbs > 0) {
        cbs = cbs.plus(new DecimalHalfEven(valCbs));
      }
    }
    const total = ibs.plus(cbs);
    return {
      ibs: Number(ibs.toFixed(2)),
      cbs: Number(cbs.toFixed(2)),
      total: Number(total.toFixed(2)),
      temItensAuditados: itensAuditados.length > 0 && total.gt(0),
    };
  }, [itensAuditados]);

  const painelCreditos = useMemo(() => {
    const destacado = somaCreditosAuditados.temItensAuditados
      ? somaCreditosAuditados.total
      : arredondarMoedaRfbNum(creditoSimuladoIbsCbs.replace(',', '.'));

    const dDest = new DecimalHalfEven(destacado);
    let pctExtinto = 100;
    if (modoExtincao === 'AGUARDANDO_FORNECEDOR') {
      pctExtinto = 0;
    } else if (modoExtincao === 'EXTINCAO_PARCIAL') {
      const p = parseFloat(percentualExtincaoParcial.replace(',', '.'));
      pctExtinto = Number.isFinite(p) ? Math.min(100, Math.max(0, p)) : 0;
    }

    const apropriavel = Number(dDest.times(pctExtinto).dividedBy(100).toFixed(2));
    const aApropriar = Number(dDest.minus(new DecimalHalfEven(apropriavel)).toFixed(2));

    return {
      destacado: Number(dDest.toFixed(2)),
      aApropriar,
      apropriavel,
      pctExtinto,
    };
  }, [somaCreditosAuditados, creditoSimuladoIbsCbs, modoExtincao, percentualExtincaoParcial]);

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

          <button
            type="button"
            data-testid="btn-atualizar-status-rtc"
            onClick={consultarStatusSidecars}
            disabled={statusLoading}
            className="st-btn-secondary st-touch-target"
            style={{ minHeight: '44px', padding: '8px 14px' }}
          >
            {statusLoading ? 'Verificando Sidecars...' : '↻ Atualizar Status Sidecars'}
          </button>
        </div>

        {statusErro && (
          <div className="note atencao" role="status" aria-live="polite" style={{ marginTop: '12px' }}>
            <div className="t">Sidecars RFB em contingência offline</div>
            <div className="x">{statusErro}</div>
          </div>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '12px',
            marginTop: '12px',
          }}
        >
          {servicosLista.map((sv) => {
            const online = Boolean(sv.dados?.online);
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
                  Porta {sv.porta} · CB: {sv.dados?.circuitBreaker || 'CLOSED'}
                  {typeof sv.dados?.latenciaMs === 'number' ? ` · ${sv.dados.latenciaMs} ms` : ''}
                </div>
                {sv.dados?.erro && (
                  <span className="small" style={{ color: 'var(--warn)' }}>
                    {sv.dados.erro}
                  </span>
                )}
              </div>
            );
          })}
        </div>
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
                  onChange={(e) => setXmlSubtipo(e.target.value as 'grupo' | 'documento')}
                  style={{ minHeight: '44px' }}
                >
                  <option value="grupo">Grupo Tributário IBSCBS</option>
                  <option value="documento">Documento Completo</option>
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
                onChange={(e) => setXmlValidacao(e.target.value)}
                className="mono"
                style={{ fontSize: '12px' }}
                placeholder="Cole o XML completo da NF-e/NFS-e ou o fragmento <IBSCBS>...</IBSCBS>"
              />
            </div>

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
                <div className="t">
                  {resultadoValidacao.sucesso
                    ? resultadoValidacao.valido
                      ? 'XML em conformidade com o schema oficial RTC'
                      : 'XML reprovado na validação de schema RTC'
                    : 'Validador oficial RFB indisponível ou XML rejeitado'}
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
                  <option value="regular">Regime Regular (Real / Presumido / SN Híbrido)</option>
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
              className="st-btn-primary st-touch-target"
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
                        className={`badge mono tabular-nums ${resultadoParidade.divergenciaMaximaCentavos === 0 ? 'green' : 'red'}`}
                      >
                        {resultadoParidade.divergenciaMaximaCentavos === 0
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
                  className="st-btn-primary st-touch-target"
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
                onChange={(e) => setXmlNfse(e.target.value)}
                className="mono"
                style={{ fontSize: '12px' }}
                placeholder="<NFSe ...><infNFSe>...</infNFSe></NFSe> ou <DPS ...>"
              />
            </div>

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
              <span className="badge blue mono">
                {perfilAtivo?.regimeTributario || 'LUCRO_REAL'}
                {perfilAtivo?.simplesOptanteHibrido2027 ? ' (SN Híbrido)' : ''}
              </span>
            </>
          ) : (
            <span className="muted">Nenhuma empresa ativa selecionada (utilizando simulação gerencial padrão).</span>
          )}
        </div>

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

        <LegalCitationBlock
          title="Fundamentação Legal do Ciclo de Créditos na Apuração Assistida"
          citations={citacoesApuracao}
          currentLevel={nivel}
          defaultCollapsed={nivel === 'gerencial'}
        />
      </div>
    </section>
  );
}
