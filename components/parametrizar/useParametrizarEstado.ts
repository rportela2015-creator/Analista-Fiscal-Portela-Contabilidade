'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Dataset, ErpTabela, Reforma, loadDataset, loadErpTabela, loadReforma, normalizeNcm } from '@/lib/data';
import { classify } from '@/lib/engine';
import { XmlCtx, montarXml } from '@/lib/xml';
import { Operacao, Regime, parametrizarLoteNfe } from '@/lib/parametrizacao';
import type { ParametrizacaoItemInput, PrecificacaoItemInput } from '@/lib/extrator-nfe-types';
import {
  resolverContextoEmpresaNaData,
  type ItemFiscalAuditado,
} from '@/lib/types/item-fiscal-auditado';
import {
  normalizarEstadoInicialOperacaoUf,
  reconciliarOperacaoEUfs,
  type TipoOperacaoFiscal,
} from '@/lib/fiscal/operacao-uf';
import {
  aplicarCenarioSimulacao,
  type AlteracaoCenarioSimulacao,
  type CenarioSimulacaoFiscal,
} from '@/lib/fiscal/cenario-simulacao';
import {
  gerarSugestoesClassificacaoDeterministica,
  type ItemDeParaFiscal,
  type OpcaoIbsCbsSugerida,
  type SugestaoClassificacaoCandidato,
} from '@/lib/fiscal/de-para';
import { buscarDecisaoPersistida } from '@/lib/fiscal/de-para/adaptadores';
import type { DecisaoSaneamentoProduto } from '@/lib/types/persistencia-fiscal';
import type { Empresa, PerfilTributario } from '@/lib/fiscal/perfil-tributario';
import type { ParametrosGranularesConfirmados } from '../relatorios/PainelDeParaFiscal';
import {
  PORTELA_DECISAO_V4_PARAMETRIZAR_KEY,
  type ContextoDecisaoV4Parametrizacao,
} from '../auditoria/PainelEnquadramentoV4Card';
import {
  CBENEF_SENTINELAS,
  CCLASSTRIB_PENDENTES,
  ESTADO_OPERACAO_INICIAL,
  aplicarDecisaoNoParamItem,
  aplicarParametrizacaoDeParaNoItem,
  aplicarTravaDep6NoXml,
  extrairEmpresaCnaeInfo,
  formatarNcmComPontos,
  limparDigitosNcm,
  montarItensPrecificacaoCrossTab,
  montarRegistroDecisaoSaneamento,
  reconstruirLoteAposDecisao,
  reconstruirLoteAposReversao,
  resolverIndiceItemDePara,
  sanitizarContextoDecisaoV4,
} from './parametrizar-helpers';

const TEXTO_EXEMPLO_PARAMETRIZAR = 'Cadeira de escritório giratória estofada em polipropileno';

export interface UseParametrizarEstadoParams {
  itensImportados?: ParametrizacaoItemInput[];
  itensAuditados?: ItemFiscalAuditado[];
  decisaoV4Inicial?: ContextoDecisaoV4Parametrizacao | null;
  empresaAtiva: Empresa | null;
  perfilAtivo: PerfilTributario | null;
  acertosPorChave: Record<string, DecisaoSaneamentoProduto>;
  salvarAcerto: (dados: Omit<DecisaoSaneamentoProduto, 'id' | 'empresaId' | 'confirmadoEm'>) => Promise<DecisaoSaneamentoProduto | null>;
  reverterAcerto: (chaveProduto: string) => Promise<boolean>;
}

export function useParametrizarEstado({
  itensImportados,
  itensAuditados,
  decisaoV4Inicial,
  empresaAtiva,
  perfilAtivo,
  acertosPorChave,
  salvarAcerto,
  reverterAcerto,
}: UseParametrizarEstadoParams) {
  const rawCenarioId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const cenarioPanelId = `${rawCenarioId}-cenario-operacao`;

  const [decisaoV4, setDecisaoV4] = useState<ContextoDecisaoV4Parametrizacao | null>(
    () => sanitizarContextoDecisaoV4(decisaoV4Inicial ?? null)
  );
  const [marcadoDefinitivoErpV4, setMarcadoDefinitivoErpV4] = useState<boolean>(false);
  const [ds, setDs] = useState<Dataset | null>(null);
  const [reforma, setReforma] = useState<Reforma | null>(null);
  const [erp, setErp] = useState<ErpTabela | null>(null);
  const [cenarioAberto, setCenarioAberto] = useState<boolean>(false);
  const ultimaUfDestInterRef = useRef<string>('SP');
  const [ctx, setCtx] = useState<XmlCtx>({
    cnpj: '',
    ie: '',
    municipioIbge: '4120308',
    ufEmi: ESTADO_OPERACAO_INICIAL.ufEmitente,
    regime: 'presumido',
    modelo: '55',
    operacao: ESTADO_OPERACAO_INICIAL.operacao,
    finalidade: 'comercializacao',
    ufDest: ESTADO_OPERACAO_INICIAL.ufDestinatario,
    cnpjDest: '',
    ieDest: '',
    tpAmb: '1',
    finNFe: '1',
    indFinal: 1,
    indPres: '2',
    modFrete: '9',
    st: false,
    beneficiado: false,
    industrial: false,
    nbs: '',
    cClassTribForcado: '',
    cClassTribRegForcado: '',
    regApIBSCBSSN: '',
    cClassReferenciada: '',
    tpNFCredito: '',
    tpNFDebito: '',
    anoReforma: 2027,
  });
  const [texto, setTexto] = useState(TEXTO_EXEMPLO_PARAMETRIZAR);
  const [ncmManual, setNcmManual] = useState('');
  const [ncmOriginalManual, setNcmOriginalManual] = useState('');
  const [opcoesIbsCbsItem, setOpcoesIbsCbsItem] = useState<Record<string, string>>({});
  const [acertosSessaoLocal, setAcertosSessaoLocal] = useState<Record<string, DecisaoSaneamentoProduto>>({});
  const [modalRelatorio, setModalRelatorio] = useState<{ aberto: boolean; modo: 'resumido' | 'detalhado' }>({
    aberto: false,
    modo: 'resumido',
  });
  const [loteItens, setLoteItens] = useState<ParametrizacaoItemInput[]>(itensImportados || []);
  const [loteAuditados, setLoteAuditados] = useState<ItemFiscalAuditado[]>(itensAuditados || []);
  const [ncmOriginalPorIdx, setNcmOriginalPorIdx] = useState<Record<number, string>>({});
  const [itemLoteAtivo, setItemLoteAtivo] = useState<number | null>(null);
  const [feedbackAplicacaoDePara, setFeedbackAplicacaoDePara] = useState<string | null>(null);
  const [feedbackCenario, setFeedbackCenario] = useState<string | null>(null);

  const acertosEfetivosPorChave = useMemo(
    () => (empresaAtiva?.id ? acertosPorChave : acertosSessaoLocal),
    [empresaAtiva?.id, acertosPorChave, acertosSessaoLocal]
  );

  useEffect(() => {
    loadDataset().then(async (d) => { setDs(d); await d.pronto; }).catch(() => setDs(null));
    loadReforma().then(setReforma).catch(() => setReforma(null));
    loadErpTabela().then(setErp).catch(() => setErp(null));
  }, []);

  useEffect(() => {
    try {
      const salvo = Number(localStorage.getItem('portela_ano_calendario_v1'));
      if ([2026, 2027, 2029, 2033].includes(salvo)) {
        setCtx((c) => (c.anoReforma === salvo ? c : { ...c, anoReforma: salvo }));
      }
    } catch { /* sem storage */ }
    const onAnoChanged = (ev: Event) => {
      const ano = Number((ev as CustomEvent<{ ano?: number }>).detail?.ano);
      if ([2026, 2027, 2029, 2033].includes(ano)) {
        setCtx((c) => (c.anoReforma === ano ? c : { ...c, anoReforma: ano }));
      }
    };
    window.addEventListener('ano_calendario_global_changed', onAnoChanged);
    return () => window.removeEventListener('ano_calendario_global_changed', onAnoChanged);
  }, []);

  useEffect(() => {
    if (itensImportados && itensImportados.length > 0) {
      setLoteItens(itensImportados);
      const orig: Record<number, string> = {};
      itensImportados.forEach((it, idx) => {
        orig[idx] = limparDigitosNcm(it.itemAuditado?.ncmEscrituradoEntrada || it.ncm);
      });
      setNcmOriginalPorIdx(orig);
      if (itensImportados[0]?.descricao) {
        setTexto((prev) => (prev === TEXTO_EXEMPLO_PARAMETRIZAR ? itensImportados[0].descricao : prev));
      }
    }
  }, [itensImportados]);

  useEffect(() => {
    if (itensAuditados && itensAuditados.length > 0) {
      setLoteAuditados(itensAuditados);
    } else {
      try {
        const salvoAud = sessionStorage.getItem('ncm-itens-auditados');
        if (salvoAud) {
          const parsedAud = JSON.parse(salvoAud);
          if (Array.isArray(parsedAud) && parsedAud.length > 0) {
            setLoteAuditados(parsedAud);
          }
        }
      } catch { /* sem storage */ }
    }
  }, [itensAuditados]);

  useEffect(() => {
    const auditRef =
      loteAuditados[itemLoteAtivo ?? 0] ||
      loteItens[itemLoteAtivo ?? 0]?.itemAuditado;
    const ctxEmpresa = resolverContextoEmpresaNaData({
      empresaAtiva,
      perfilFallback: perfilAtivo,
      dataEmissao: auditRef?.dhEmi,
      regimeFallback: auditRef?.contextoEmpresa?.regimeMotor,
      ufFallback: auditRef?.contextoEmpresa?.uf,
      tipoEstabelecimentoFallback: auditRef?.contextoEmpresa?.tipoEstabelecimento,
      cnaeFallback: auditRef?.contextoEmpresa?.cnaePrincipal,
    });
    if (empresaAtiva) {
      const regimeXml: Regime =
        ctxEmpresa.regimeMotor === 'real'
          ? 'real'
          : ctxEmpresa.regimeMotor === 'presumido'
            ? 'presumido'
            : 'simples';
      setCtx((c) => {
        const novaUf = ctxEmpresa.uf || c.ufEmi;
        const recUf = reconciliarOperacaoEUfs(
          {
            operacao: c.operacao as TipoOperacaoFiscal,
            ufOrigem: c.ufEmi,
            ufDestino: c.ufDest,
            ultimaUfDestInterestadual: ultimaUfDestInterRef.current,
          },
          { tipo: 'syncEmpresa', ufEmpresa: novaUf }
        );
        if (recUf.ultimaUfDestInterestadual) {
          ultimaUfDestInterRef.current = recUf.ultimaUfDestInterestadual;
        }
        return {
          ...c,
          cnpj: empresaAtiva.cnpj || c.cnpj,
          ie: empresaAtiva.inscricaoEstadual || c.ie,
          municipioIbge: empresaAtiva.municipioIbge || c.municipioIbge,
          ufEmi: recUf.ufOrigem,
          ufDest: recUf.ufDestino,
          operacao: recUf.operacao,
          regime: regimeXml,
          industrial: ctxEmpresa.tipoEstabelecimento === 'industria',
          regApIBSCBSSN: ctxEmpresa.regimeTributario === 'SN_HIBRIDO' ? '1' : '',
        };
      });
    } else if (auditRef?.contextoEmpresa) {
      const regimeXml: Regime =
        ctxEmpresa.regimeMotor === 'real'
          ? 'real'
          : ctxEmpresa.regimeMotor === 'presumido'
            ? 'presumido'
            : 'simples';
      setCtx((c) => ({
        ...c,
        regime: regimeXml,
        industrial: ctxEmpresa.tipoEstabelecimento === 'industria',
      }));
    }
  }, [empresaAtiva, perfilAtivo, loteAuditados, loteItens, itemLoteAtivo]);

  useEffect(() => {
    const aplicarParametrizacao = (dados: any) => {
      if (!dados) return;
      if (dados.ncm) {
        setNcmManual(dados.ncm);
        setNcmOriginalManual(limparDigitosNcm(dados.ncm));
      }
      if (dados.descricao) setTexto(dados.descricao);
      if (dados.itensErp && Array.isArray(dados.itensErp)) {
        setLoteItens(dados.itensErp);
        setItemLoteAtivo(null);
        const orig: Record<number, string> = {};
        dados.itensErp.forEach((it: ParametrizacaoItemInput, idx: number) => {
          orig[idx] = limparDigitosNcm(it.itemAuditado?.ncmEscrituradoEntrada || it.ncm);
        });
        setNcmOriginalPorIdx(orig);
        if (!dados.descricao && dados.itensErp[0]?.descricao) {
          setTexto((prev) => (prev === TEXTO_EXEMPLO_PARAMETRIZAR ? dados.itensErp[0].descricao : prev));
        }
      }
      if (dados.itensAuditados && Array.isArray(dados.itensAuditados)) {
        setLoteAuditados(dados.itensAuditados);
      }
      if (dados.decisaoV4) {
        const decSan = sanitizarContextoDecisaoV4(dados.decisaoV4);
        if (decSan) {
          setDecisaoV4(decSan);
          if (decSan.status !== 'AUTO' || decSan.predicadosPendentes.length > 0) {
            setMarcadoDefinitivoErpV4(false);
          }
        }
      }
      setCtx((c) => {
        const ufOrigBruta = dados.ufOrigem || c.ufEmi;
        const ufDestBruta = dados.ufDestino || c.ufDest;
        const opBruta = (dados.operacao || c.operacao) as TipoOperacaoFiscal;
        const norm = normalizarEstadoInicialOperacaoUf(
          {
            operacao: opBruta,
            ufOrigem: ufOrigBruta,
            ufDestino: ufDestBruta,
            ultimaUfDestInterestadual: ultimaUfDestInterRef.current,
          },
          {
            priorizar:
              dados.ufDestino && dados.ufOrigem && dados.ufDestino !== dados.ufOrigem
                ? 'ufs'
                : 'operacao',
          }
        );
        if (norm.ultimaUfDestInterestadual) {
          ultimaUfDestInterRef.current = norm.ultimaUfDestInterestadual;
        }
        return {
          ...c,
          operacao: norm.operacao,
          regime: dados.regime || c.regime,
          finalidade: dados.finalidade || c.finalidade,
          ufEmi: norm.ufOrigem,
          ufDest: norm.ufDestino,
          cClassTribForcado: dados.cClassTrib || c.cClassTribForcado,
        };
      });
    };

    try {
      const salvo = sessionStorage.getItem('ncm-para-parametrizar');
      if (salvo) {
        aplicarParametrizacao(JSON.parse(salvo));
        sessionStorage.removeItem('ncm-para-parametrizar');
      }
      const salvoV4 = sessionStorage.getItem(PORTELA_DECISAO_V4_PARAMETRIZAR_KEY);
      if (salvoV4) {
        const decSan = sanitizarContextoDecisaoV4(JSON.parse(salvoV4));
        if (decSan) {
          setDecisaoV4(decSan);
          if (decSan.status !== 'AUTO' || decSan.predicadosPendentes.length > 0) {
            setMarcadoDefinitivoErpV4(false);
          }
        }
      }
      const salvoLote =
        !itensImportados || itensImportados.length === 0
          ? sessionStorage.getItem('ncm-parametrizar-itens')
          : null;
      if (salvoLote) {
        const parsed = JSON.parse(salvoLote);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setLoteItens(parsed);
          const orig: Record<number, string> = {};
          parsed.forEach((it: ParametrizacaoItemInput, idx: number) => {
            orig[idx] = limparDigitosNcm(it.itemAuditado?.ncmEscrituradoEntrada || it.ncm);
          });
          setNcmOriginalPorIdx(orig);
          if (parsed[0]?.descricao) {
            setTexto((prev) => (prev === TEXTO_EXEMPLO_PARAMETRIZAR ? parsed[0].descricao : prev));
          }
        }
      }
    } catch { /* sem storage */ }

    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail) aplicarParametrizacao(detail);
    };
    window.addEventListener('navegar-aba', handler);
    return () => window.removeEventListener('navegar-aba', handler);
  }, []);

  useEffect(() => {
    if (decisaoV4Inicial !== undefined) {
      const decSan = sanitizarContextoDecisaoV4(decisaoV4Inicial);
      setDecisaoV4(decSan);
      if (!decSan || decSan.status !== 'AUTO' || decSan.predicadosPendentes.length > 0) {
        setMarcadoDefinitivoErpV4(false);
      }
    }
  }, [decisaoV4Inicial]);

  const bloqueadoDefinitivoV4 = useMemo(
    () =>
      Boolean(
        decisaoV4 &&
          (decisaoV4.status !== 'AUTO' || decisaoV4.predicadosPendentes.length > 0)
      ),
    [decisaoV4]
  );

  const loteItensEfetivos = useMemo<ParametrizacaoItemInput[]>(() => {
    if (!loteItens.length) return loteItens;
    if (!acertosEfetivosPorChave || Object.keys(acertosEfetivosPorChave).length === 0) {
      return loteItens;
    }
    return loteItens.map((it, idx) => {
      const aud = it.itemAuditado || loteAuditados[idx];
      const ncmBase = limparDigitosNcm(
        aud?.ncmEscrituradoEntrada || ncmOriginalPorIdx[idx] || it.ncm
      );
      const dec = buscarDecisaoPersistida(acertosEfetivosPorChave, {
        codigoProduto: it.codigoProduto || `PROD-${idx + 1}`,
        ncmOriginal: ncmBase,
        descricao: it.descricao,
      });
      if (!dec) return it;
      return aplicarDecisaoNoParamItem(
        aud && !it.itemAuditado ? { ...it, itemAuditado: aud } : it,
        dec,
        ds,
        null
      );
    });
  }, [loteItens, loteAuditados, ncmOriginalPorIdx, acertosEfetivosPorChave, ds]);

  const empresaCnaeInfo = useMemo(() => extrairEmpresaCnaeInfo(empresaAtiva), [empresaAtiva]);

  const idxItemAtivo = itemLoteAtivo !== null ? itemLoteAtivo : loteItensEfetivos.length > 0 ? 0 : null;
  const itemLoteSelecionado = idxItemAtivo !== null ? loteItensEfetivos[idxItemAtivo] : undefined;
  const audItemSelecionado =
    idxItemAtivo !== null
      ? itemLoteSelecionado?.itemAuditado || loteAuditados[idxItemAtivo]
      : undefined;

  const codigoProdutoAtivo = itemLoteSelecionado?.codigoProduto || '';
  const ncmEscrituradoItemAtivo = limparDigitosNcm(audItemSelecionado?.ncmEscrituradoEntrada);
  const ncmBaseChaveAtiva =
    ncmEscrituradoItemAtivo ||
    (idxItemAtivo !== null ? ncmOriginalPorIdx[idxItemAtivo] : '') ||
    limparDigitosNcm(ncmOriginalManual) ||
    limparDigitosNcm(ncmManual);

  const acertoItemAtivo = useMemo(() => {
    const porBase = buscarDecisaoPersistida(acertosEfetivosPorChave, {
      codigoProduto: codigoProdutoAtivo,
      ncmOriginal: ncmBaseChaveAtiva,
      descricao: texto,
    });
    if (porBase) return porBase;
    const ncmAtualDig = limparDigitosNcm(ncmManual);
    if (ncmAtualDig && ncmAtualDig !== ncmBaseChaveAtiva) {
      return buscarDecisaoPersistida(acertosEfetivosPorChave, {
        codigoProduto: codigoProdutoAtivo,
        ncmOriginal: ncmAtualDig,
        descricao: texto,
      });
    }
    return undefined;
  }, [acertosEfetivosPorChave, codigoProdutoAtivo, ncmBaseChaveAtiva, ncmManual, texto]);

  const cls = useMemo(() => (ds && texto.trim() ? classify(texto, ds, { top: 6 }) : null), [texto, ds]);
  const rec = useMemo(() => {
    if (!ds) return null;
    const manual = normalizeNcm(ncmManual).replace(/\D/g, '');
    if (manual.length === 8) return ds.byD8.get(manual) || null;
    if (acertoItemAtivo?.ncmSaneadoSaida) {
      return ds.byD8.get(limparDigitosNcm(acertoItemAtivo.ncmSaneadoSaida)) || null;
    }
    return cls?.candidates[0]?.rec || null;
  }, [ncmManual, acertoItemAtivo, cls, ds]);

  const p = useMemo(
    () => (ds ? aplicarTravaDep6NoXml(montarXml(ctx, ds, reforma, rec), ctx) : null),
    [ctx, ds, reforma, rec]
  );

  const sugestoesItemAtivo = useMemo(() => {
    if (!ds || !texto.trim()) return null;
    const ncmAvaliacao = limparDigitosNcm(ncmManual) || ncmBaseChaveAtiva || rec?.d8 || '';
    const ufDestEfetiva = ctx.operacao === 'interna' ? ctx.ufEmi : ctx.ufDest;
    return gerarSugestoesClassificacaoDeterministica(
      {
        descricao: texto,
        ncmAtual: ncmAvaliacao,
        cnaePrincipal: empresaCnaeInfo.cnaePrincipal,
        cnaesSecundarios: empresaCnaeInfo.cnaesSecundarios,
        atividade: empresaCnaeInfo.atividade,
        regimeTributario: ctx.regime,
        modalidadeSimples:
          ctx.regime === 'simples' && ctx.regApIBSCBSSN === '1' ? 'hibrido' : undefined,
        ufOrigem: ctx.ufEmi,
        ufDestino: ufDestEfetiva,
        finalidade:
          ctx.finalidade === 'consumo'
            ? 'uso_consumo'
            : ctx.finalidade === 'ativo'
              ? 'ativo_imobilizado'
              : ctx.finalidade,
        anoCalendario: ctx.anoReforma || 2026,
        dataFatoGerador: `${ctx.anoReforma || 2026}-06-01`,
        reforma,
      },
      ds
    );
  }, [ds, texto, ncmManual, ncmBaseChaveAtiva, rec, empresaCnaeInfo, ctx, reforma]);

  const resultadoDiagnosticoLote = useMemo(() => {
    if (!loteItensEfetivos || loteItensEfetivos.length === 0) return null;
    return parametrizarLoteNfe(loteItensEfetivos, {
      ufOrigem: ctx.ufEmi,
      ufDestino: ctx.ufDest,
    });
  }, [loteItensEfetivos, ctx.ufEmi, ctx.ufDest]);

  const setField = useCallback(<K extends keyof XmlCtx>(k: K, val: XmlCtx[K]) => {
    setCtx((c) => ({ ...c, [k]: val }));
  }, []);

  const atualizarCampoOperacaoOuUf = useCallback(
    (alteracao: { tipo: 'operacao'; operacao: Operacao } | { tipo: 'ufEmi'; uf: string } | { tipo: 'ufDest'; uf: string }) => {
      setCtx((c) => {
        const recUf = reconciliarOperacaoEUfs(
          {
            operacao: c.operacao as TipoOperacaoFiscal,
            ufOrigem: c.ufEmi,
            ufDestino: c.ufDest,
            ultimaUfDestInterestadual: ultimaUfDestInterRef.current,
          },
          alteracao.tipo === 'operacao'
            ? { tipo: 'operacao', operacao: alteracao.operacao as TipoOperacaoFiscal }
            : alteracao.tipo === 'ufEmi'
              ? { tipo: 'ufOrigem', ufOrigem: alteracao.uf }
              : { tipo: 'ufDestino', ufDestino: alteracao.uf }
        );
        if (recUf.ultimaUfDestInterestadual) {
          ultimaUfDestInterRef.current = recUf.ultimaUfDestInterestadual;
        }
        return {
          ...c,
          operacao: recUf.operacao as Operacao,
          ufEmi: recUf.ufOrigem,
          ufDest: recUf.ufDestino,
        };
      });
    },
    []
  );

  const aplicarCenarioSimulacaoParametrizar = useCallback(
    (alteracao: AlteracaoCenarioSimulacao) => {
      let resumoGerado = '';
      setCtx((c) => {
        const atual: CenarioSimulacaoFiscal = {
          regime:
            c.regime === 'simples' && c.regApIBSCBSSN === '1'
              ? 'simples_hibrido'
              : c.regime,
          ufOrigem: c.ufEmi,
          ufDestino: c.operacao === 'interna' ? c.ufEmi : c.ufDest,
          operacao: c.operacao as TipoOperacaoFiscal,
          finalidade:
            c.finalidade === 'consumo'
              ? 'uso_consumo'
              : c.finalidade === 'ativo'
                ? 'ativo_imobilizado'
                : c.finalidade === 'industrializacao'
                  ? 'industrializacao'
                  : 'comercializacao',
          indFinal: c.indFinal,
          destinatarioContribuinte: !(c.indFinal === 1 && !c.ieDest),
          ano: c.anoReforma || 2026,
          splitPayment: (c.anoReforma || 2026) >= 2027,
          stForcado: c.st,
          beneficiado: c.beneficiado,
        };
        const res = aplicarCenarioSimulacao(atual, alteracao);
        resumoGerado = res.resumoAlteracao;
        const prox = res.cenario;
        if (prox.ufDestino && prox.ufDestino !== prox.ufOrigem) {
          ultimaUfDestInterRef.current = prox.ufDestino;
        }
        const regimeXml: Regime =
          prox.regime === 'simples_hibrido' ? 'simples' : (prox.regime as Regime);
        const regAp: XmlCtx['regApIBSCBSSN'] =
          prox.regime === 'simples_hibrido'
            ? '1'
            : regimeXml === 'simples'
              ? c.regApIBSCBSSN === '1'
                ? '0'
                : c.regApIBSCBSSN
              : '';
        const finXml: XmlCtx['finalidade'] =
          prox.finalidade === 'uso_consumo'
            ? 'consumo'
            : prox.finalidade === 'ativo_imobilizado'
              ? 'ativo'
              : prox.finalidade === 'industrializacao'
                ? 'industrializacao'
                : 'comercializacao';
        return {
          ...c,
          regime: regimeXml,
          regApIBSCBSSN: regAp,
          ufEmi: prox.ufOrigem,
          ufDest: prox.ufDestino,
          operacao: prox.operacao as Operacao,
          finalidade: finXml,
          indFinal: prox.indFinal,
          anoReforma: prox.ano,
          ...(prox.stForcado !== undefined ? { st: prox.stForcado } : {}),
          ...(prox.beneficiado !== undefined ? { beneficiado: prox.beneficiado } : {}),
          ...(regimeXml === 'simples' && regAp !== '1' ? { cClassTribForcado: '' } : {}),
        };
      });
      if (resumoGerado) setFeedbackCenario(resumoGerado);
    },
    []
  );

  const propagarCrossTabParaPrecificacao = useCallback(
    (itensErpAtualizados: ParametrizacaoItemInput[], decisao?: DecisaoSaneamentoProduto | null) => {
      if (typeof window === 'undefined') return;
      try {
        if (itensErpAtualizados.length > 0) {
          sessionStorage.setItem('ncm-parametrizar-itens', JSON.stringify(itensErpAtualizados));
          const auds = itensErpAtualizados
            .map((it, idx) => it.itemAuditado || loteAuditados[idx])
            .filter((x): x is ItemFiscalAuditado => Boolean(x));
          if (auds.length > 0) {
            sessionStorage.setItem('ncm-itens-auditados', JSON.stringify(auds));
          }
        }
        const existentePrec: PrecificacaoItemInput[] = (() => {
          try {
            const raw = sessionStorage.getItem('ncm-precificar-itens');
            return raw ? (JSON.parse(raw) as PrecificacaoItemInput[]) : [];
          } catch {
            return [];
          }
        })();
        const precificacaoItens = montarItensPrecificacaoCrossTab({
          itensErpAtualizados,
          loteAuditados,
          ufOrigem: ctx.ufEmi,
          ufDestino: ctx.operacao === 'interna' ? ctx.ufEmi : ctx.ufDest,
          decisao,
          existentePrec,
        });
        if (precificacaoItens.length > 0) {
          sessionStorage.setItem('ncm-precificar-itens', JSON.stringify(precificacaoItens));
          window.dispatchEvent(
            new CustomEvent('parametrizacao-saneamento-atualizado', {
              detail: {
                decisao: decisao || null,
                precificacaoItens,
                itensErp: itensErpAtualizados,
              },
            })
          );
        }
      } catch { /* fallback quando storage indisponível */ }
    },
    [ctx.ufEmi, ctx.ufDest, ctx.operacao, loteAuditados]
  );

  const carregarItemDoLote = (item: ParametrizacaoItemInput, idx: number) => {
    const orig = limparDigitosNcm(item.itemAuditado?.ncmEscrituradoEntrada || ncmOriginalPorIdx[idx] || item.ncm);
    setTexto(item.descricao);
    setNcmManual(item.ncm);
    setNcmOriginalManual(orig || '');
    setItemLoteAtivo(idx);
    const aud = item.itemAuditado || loteAuditados[idx];
    setCtx((c) => ({
      ...c,
      cClassTribForcado: item.cClassTribSugerido || '',
      st:
        Boolean(aud?.tributacaoEstadual?.sujeitoStPr) ||
        Boolean(item.cfopEntradaSugerido && ['1403', '2403'].includes(item.cfopEntradaSugerido)),
      industrial: aud?.contextoEmpresa?.tipoEstabelecimento === 'industria',
    }));
  };

  const persistirDecisaoParametrizar = async (params: {
    codigoProduto: string;
    descricao: string;
    ncmOriginal: string;
    sentidoOrigem: 'ENTRADA_TERCEIRO' | 'SAIDA_PROPRIA';
    sugestao?: SugestaoClassificacaoCandidato;
    opcaoIbsCbs?: OpcaoIbsCbsSugerida;
    parametrosGranulares?: ParametrosGranularesConfirmados;
    idxLoteAlvo?: number | null;
  }) => {
    const dados = montarRegistroDecisaoSaneamento(params);
    let decisaoGravada: DecisaoSaneamentoProduto;
    if (empresaAtiva?.id) {
      const salvo = await salvarAcerto({
        chaveProduto: dados.chaveProduto,
        codigoProduto: params.codigoProduto,
        descricao: params.descricao,
        sentidoOrigem: params.sentidoOrigem,
        ncmEscrituradoEntrada: dados.ncmOrig,
        ncmSaneadoSaida: dados.ncmSaida,
        cestSelecionado: dados.cestSel,
        cfopSaidaSelecionado: dados.cfopSel,
        cstCsosnSaidaSelecionado: dados.cstIcmsSel,
        cBenefSelecionado: dados.cBenefSel,
        cstIpiSelecionado: dados.cstIpiSel,
        cstPisCofinsSelecionado: dados.cstPisSel,
        cstIbsCbsSelecionado: dados.cstIbsCbsSel,
        cClassTribSelecionado: dados.cClassTribSel,
        origemDecisao: dados.origemDec,
        justificativaLegal: dados.justificativa,
      });
      if (!salvo) throw new Error('Não foi possível gravar a decisão no Catálogo de Saneamento.');
      decisaoGravada = salvo;
    } else {
      decisaoGravada = {
        id: `sessao-${dados.chaveProduto}`,
        empresaId: 'sessao-local',
        chaveProduto: dados.chaveProduto,
        codigoProduto: params.codigoProduto,
        descricao: params.descricao,
        sentidoOrigem: params.sentidoOrigem,
        ncmEscrituradoEntrada: dados.ncmOrig,
        ncmSaneadoSaida: dados.ncmSaida,
        cestSelecionado: dados.cestSel,
        cfopSaidaSelecionado: dados.cfopSel,
        cstCsosnSaidaSelecionado: dados.cstIcmsSel,
        cBenefSelecionado: dados.cBenefSel,
        cstIpiSelecionado: dados.cstIpiSel,
        cstPisCofinsSelecionado: dados.cstPisSel,
        cstIbsCbsSelecionado: dados.cstIbsCbsSel,
        cClassTribSelecionado: dados.cClassTribSel,
        origemDecisao: dados.origemDec,
        justificativaLegal: dados.justificativa,
        confirmadoEm: new Date().toISOString(),
      };
      setAcertosSessaoLocal((prev) => ({ ...prev, [dados.chaveProduto]: decisaoGravada }));
    }

    if (!ncmOriginalManual && dados.ncmOrig) setNcmOriginalManual(dados.ncmOrig);

    let proximosLote = loteItensEfetivos;
    const idxAlvo = params.idxLoteAlvo;
    if (idxAlvo !== undefined && idxAlvo !== null && idxAlvo >= 0 && idxAlvo < loteItens.length) {
      proximosLote = reconstruirLoteAposDecisao({
        loteItens,
        loteAuditados,
        ncmOriginalPorIdx,
        acertosEfetivosPorChave,
        idxAlvo,
        decisaoGravada,
        ds,
      });
    }

    if (idxAlvo === undefined || idxAlvo === null || idxAlvo === idxItemAtivo) {
      setNcmManual(dados.ncmSaida);
      setCtx((c) => ({
        ...c,
        cClassTribForcado: dados.cClassTribSel || (c.regime === 'simples' && c.regApIBSCBSSN !== '1' ? '' : c.cClassTribForcado),
        st: params.sugestao
          ? params.sugestao.statusStPr === 'SUJEITO_ST' ? true : c.st
          : ['5405', '6405', '5403', '6403'].includes(dados.cfopSel) ? true : c.st,
        beneficiado:
          (Boolean(dados.cBenefSel) && !CBENEF_SENTINELAS.has(dados.cBenefSel.toUpperCase())) ||
          c.beneficiado,
      }));
    }

    propagarCrossTabParaPrecificacao(proximosLote, decisaoGravada);
    setFeedbackAplicacaoDePara(
      `Acerto persistido: NCM ${decisaoGravada.ncmSaneadoSaida} (${params.codigoProduto || 'Item avulso'})` +
        (dados.ncmOrig ? ` · Entrada XML preservada: ${formatarNcmComPontos(dados.ncmOrig)}` : '') +
        (dados.cClassTribSel ? ` · cClassTrib ${dados.cClassTribSel}` : ' · IBS/CBS mantido pendente (DEP-6)')
    );
  };

  const handleAplicarParametrizacaoDePara = (itemDePara: ItemDeParaFiscal) => {
    const ref = itemDePara.aliquotasVigentes.reformaTributaria;
    const cClassLimpo = (ref.cClassTrib || '').trim();
    const ehPendente = Boolean(
      ref.enquadramentoPendente || CCLASSTRIB_PENDENTES.has(cClassLimpo.toUpperCase())
    );

    if (loteItensEfetivos.length > 0) {
      const idxAlvo = resolverIndiceItemDePara(loteItensEfetivos, itemDePara) ?? 0;
      const atualizado = aplicarParametrizacaoDeParaNoItem(loteItensEfetivos[idxAlvo], itemDePara);
      const proximosLote = loteItensEfetivos.map((it, idx) => (idx === idxAlvo ? atualizado : it));
      setLoteItens(proximosLote);
      propagarCrossTabParaPrecificacao(proximosLote, null);

      if (itemLoteAtivo === idxAlvo || (itemLoteAtivo === null && idxAlvo === 0)) {
        if (atualizado.ncm) setNcmManual(atualizado.ncm);
        setCtx((c) => ({
          ...c,
          cClassTribForcado: ehPendente ? '' : atualizado.cClassTribSugerido || '',
          st: itemDePara.aliquotasVigentes.stStatus === 'SUJEITO_ST' ? true : c.st,
          beneficiado: Boolean(atualizado.beneficioIcmsPr) || c.beneficiado,
        }));
      }

      setFeedbackAplicacaoDePara(
        `Parametrização corrigida aplicada ao item ${atualizado.codigoProduto} (${atualizado.ncm}).` +
          (ehPendente ? ' Enquadramento IBS/CBS mantido pendente (DEP-6).' : '') +
          (atualizado.itemAuditado?.ncmEscrituradoEntrada
            ? ` NCM escriturado na entrada (${atualizado.itemAuditado.ncmEscrituradoEntrada}) preservado imutável.`
            : '')
      );
      return;
    }

    const ncmRec = itemDePara.ncmRecomendado.replace(/\D/g, '');
    if (ncmRec.length === 8) setNcmManual(ncmRec);
    const cBenefPara =
      itemDePara.camposComparativos.find((c) => c.campo === 'cBenef')?.valorRecomendado || '';
    setCtx((c) => ({
      ...c,
      cClassTribForcado: ehPendente ? '' : cClassLimpo,
      st: itemDePara.aliquotasVigentes.stStatus === 'SUJEITO_ST' ? true : c.st,
      beneficiado:
        (Boolean(cBenefPara) && !CBENEF_SENTINELAS.has(cBenefPara.toUpperCase())) || c.beneficiado,
    }));
    setFeedbackAplicacaoDePara(
      `Parametrização corrigida aplicada ao formulário (${ncmRec || itemDePara.ncmAtual}).` +
        (ehPendente ? ' Enquadramento IBS/CBS mantido pendente (DEP-6).' : '')
    );
  };

  const handleAplicarEPersistirEscolha = async (
    sugestao: SugestaoClassificacaoCandidato,
    opcaoIbsCbs?: OpcaoIbsCbsSugerida
  ) => {
    try {
      const temAuditado = Boolean(audItemSelecionado?.ncmEscrituradoEntrada);
      await persistirDecisaoParametrizar({
        codigoProduto: codigoProdutoAtivo || 'PROD-001',
        descricao: texto,
        ncmOriginal: ncmBaseChaveAtiva || sugestao.ncm,
        sentidoOrigem: temAuditado ? 'ENTRADA_TERCEIRO' : 'SAIDA_PROPRIA',
        sugestao,
        opcaoIbsCbs,
        idxLoteAlvo: idxItemAtivo,
      });
    } catch (err: unknown) {
      setFeedbackAplicacaoDePara(
        err instanceof Error ? err.message : 'Erro ao gravar a escolha no Catálogo de Saneamento.'
      );
    }
  };

  const handleReverterEscolhaItem = async (decisaoAlvo?: DecisaoSaneamentoProduto | null) => {
    const alvo = decisaoAlvo || acertoItemAtivo;
    if (!alvo) return;
    try {
      if (empresaAtiva?.id) {
        const ok = await reverterAcerto(alvo.chaveProduto);
        if (!ok) throw new Error('Não foi possível reverter o acerto no catálogo.');
      } else {
        setAcertosSessaoLocal((prev) => {
          const copy = { ...prev };
          delete copy[alvo.chaveProduto];
          return copy;
        });
      }

      const nextMapa: Record<string, DecisaoSaneamentoProduto> = { ...acertosEfetivosPorChave };
      delete nextMapa[alvo.chaveProduto];
      const lotePosReversao = reconstruirLoteAposReversao({
        loteItens,
        loteAuditados,
        ncmOriginalPorIdx,
        nextMapa,
        ds,
      });
      const decisaoReversaoForm: DecisaoSaneamentoProduto | null =
        loteItens.length === 0
          ? {
              ...alvo,
              ncmSaneadoSaida: alvo.ncmEscrituradoEntrada || alvo.ncmSaneadoSaida,
              cClassTribSelecionado: '',
              cstIbsCbsSelecionado: '',
            }
          : null;

      propagarCrossTabParaPrecificacao(lotePosReversao, decisaoReversaoForm);
      if (alvo.ncmEscrituradoEntrada) setNcmManual(alvo.ncmEscrituradoEntrada);
      setCtx((c) => ({ ...c, cClassTribForcado: '' }));
      setFeedbackAplicacaoDePara(
        `Acerto revertido (${alvo.codigoProduto || 'Item'}). Cadastro anterior restaurado.`
      );
    } catch (err: unknown) {
      setFeedbackAplicacaoDePara(
        err instanceof Error ? err.message : 'Erro ao reverter o acerto no catálogo.'
      );
    }
  };

  const handleEscolherSugestaoPainelDePara = async (
    itemDp: ItemDeParaFiscal,
    sugestao: SugestaoClassificacaoCandidato,
    opcaoIbsCbs?: OpcaoIbsCbsSugerida
  ) => {
    const idxAlvo = resolverIndiceItemDePara(loteItensEfetivos, itemDp);
    const audAlvo =
      idxAlvo !== null ? loteItensEfetivos[idxAlvo]?.itemAuditado || loteAuditados[idxAlvo] : undefined;
    const ncmOrig =
      limparDigitosNcm(audAlvo?.ncmEscrituradoEntrada) ||
      (idxAlvo !== null ? ncmOriginalPorIdx[idxAlvo] : '') ||
      limparDigitosNcm(itemDp.ncmEscrituradoEntrada || itemDp.ncmAtual);
    await persistirDecisaoParametrizar({
      codigoProduto: itemDp.codigoProduto,
      descricao: itemDp.descricaoProduto,
      ncmOriginal: ncmOrig,
      sentidoOrigem: audAlvo ? 'ENTRADA_TERCEIRO' : 'SAIDA_PROPRIA',
      sugestao,
      opcaoIbsCbs,
      idxLoteAlvo: idxAlvo,
    });
  };

  const handleReverterSugestaoPainelDePara = async (itemDp: ItemDeParaFiscal) => {
    const dec = buscarDecisaoPersistida(acertosEfetivosPorChave, {
      codigoProduto: itemDp.codigoProduto,
      ncmOriginal: itemDp.ncmEscrituradoEntrada || itemDp.ncmAtual,
      descricao: itemDp.descricaoProduto,
    });
    await handleReverterEscolhaItem(dec);
  };

  const handleConfirmarCamposGranularesPainelDePara = async (
    itemDp: ItemDeParaFiscal,
    valores: ParametrosGranularesConfirmados
  ) => {
    const idxAlvo = resolverIndiceItemDePara(loteItensEfetivos, itemDp);
    const audAlvo = idxAlvo !== null ? loteAuditados[idxAlvo] : audItemSelecionado;
    const ncmOrig =
      limparDigitosNcm(itemDp.ncmEscrituradoEntrada) ||
      limparDigitosNcm(audAlvo?.ncmEscrituradoEntrada) ||
      (idxAlvo !== null ? ncmOriginalPorIdx[idxAlvo] : '') ||
      limparDigitosNcm(itemDp.ncmAtual);
    await persistirDecisaoParametrizar({
      codigoProduto: itemDp.codigoProduto,
      descricao: itemDp.descricaoProduto,
      ncmOriginal: ncmOrig,
      sentidoOrigem: audAlvo ? 'ENTRADA_TERCEIRO' : 'SAIDA_PROPRIA',
      parametrosGranulares: valores,
      idxLoteAlvo: idxAlvo,
    });
  };

  const limparLote = () => {
    setLoteItens([]);
    setLoteAuditados([]);
    setNcmOriginalPorIdx({});
    setItemLoteAtivo(null);
    setFeedbackAplicacaoDePara(null);
    try {
      sessionStorage.removeItem('ncm-parametrizar-itens');
    } catch { /* sem storage */ }
  };

  const usandoItemExemplo =
    loteItens.length === 0 &&
    !ncmManual.trim() &&
    texto.trim() === TEXTO_EXEMPLO_PARAMETRIZAR;

  return {
    rawCenarioId,
    cenarioPanelId,
    decisaoV4,
    bloqueadoDefinitivoV4,
    marcadoDefinitivoErpV4,
    setMarcadoDefinitivoErpV4,
    ds,
    reforma,
    erp,
    cenarioAberto,
    setCenarioAberto,
    ctx,
    texto,
    setTexto,
    usandoItemExemplo,
    ncmManual,
    setNcmManual,
    setNcmOriginalManual,
    opcoesIbsCbsItem,
    setOpcoesIbsCbsItem,
    acertosEfetivosPorChave,
    modalRelatorio,
    setModalRelatorio,
    loteItens,
    loteAuditados,
    ncmOriginalPorIdx,
    itemLoteAtivo,
    setItemLoteAtivo,
    feedbackAplicacaoDePara,
    feedbackCenario,
    loteItensEfetivos,
    empresaCnaeInfo,
    audItemSelecionado,
    codigoProdutoAtivo,
    ncmBaseChaveAtiva,
    acertoItemAtivo,
    cls,
    rec,
    p,
    sugestoesItemAtivo,
    resultadoDiagnosticoLote,
    setField,
    atualizarCampoOperacaoOuUf,
    aplicarCenarioSimulacaoParametrizar,
    carregarItemDoLote,
    limparLote,
    handleAplicarParametrizacaoDePara,
    handleAplicarEPersistirEscolha,
    handleReverterEscolhaItem,
    handleEscolherSugestaoPainelDePara,
    handleReverterSugestaoPainelDePara,
    handleConfirmarCamposGranularesPainelDePara,
  };
}
