'use client';

import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import type { Dataset, Reforma } from '@/lib/data';
import { loadDataset, loadReforma } from '@/lib/data';
import {
  loadMarcoLegal,
  type MarcoLegal,
  type RegimeTributario,
  type DestinacaoMercadoria,
} from '@/lib/marco-legal';
import {
  type CrtEmitente,
  type CotacaoFornecedorPR,
  type PerfilClienteSaida,
} from '@/lib/precificacao';
import { detectarMonofasiaPisCofins } from '@/lib/fiscal/matriz-tributaria-saida';
import type { PrecificacaoItemInput } from '@/lib/extrator-nfe-types';
import {
  converterAuditadoParaPrecificacao,
  resolverContextoEmpresaNaData,
  type ItemFiscalAuditado,
} from '@/lib/types/item-fiscal-auditado';
import type { DrawerTecnicoTabId } from './PrecificarDrawerTecnico';
import type {
  CenarioFiscalEmpresaPersistido,
  DecisaoSaneamentoProduto,
} from '@/lib/types/persistencia-fiscal';
import type { Empresa, PerfilTributario } from '@/lib/fiscal/perfil-tributario';
import {
  COTACOES_MESA_INICIAIS,
  hidratarItensPrecificacao,
  normalizarRegimeCenario,
} from './precificar-helpers';

export interface UsePrecificarEstadoParams {
  itensIniciais?: PrecificacaoItemInput[];
  itensAuditados?: ItemFiscalAuditado[];
  empresaAtiva: Empresa | null;
  perfilAtivo: PerfilTributario | null;
  cenarioPersistido: CenarioFiscalEmpresaPersistido | null;
  salvarCenario: (payload: Omit<CenarioFiscalEmpresaPersistido, 'atualizadoEm'>) => Promise<CenarioFiscalEmpresaPersistido | null>;
  acertosPorChave: Record<string, DecisaoSaneamentoProduto>;
  recarregarCatalogo: () => Promise<void>;
}

export function usePrecificarEstado({
  itensIniciais,
  itensAuditados,
  empresaAtiva,
  perfilAtivo,
  cenarioPersistido,
  salvarCenario,
  acertosPorChave,
  recarregarCatalogo,
}: UsePrecificarEstadoParams) {
  const [ds, setDs] = useState<Dataset | null>(null);
  const [reforma, setReforma] = useState<Reforma | null>(null);
  const [marco, setMarco] = useState<MarcoLegal | null>(null);
  const [carregando, setCarregando] = useState(true);

  const [itens, setItens] = useState<PrecificacaoItemInput[]>([]);
  const [ncmOriginaisPorIdx, setNcmOriginaisPorIdx] = useState<Record<number, string>>({});
  const [loteAuditados, setLoteAuditados] = useState<ItemFiscalAuditado[]>(itensAuditados || []);
  const [itemIndex, setItemIndex] = useState<number>(0);

  const [ano, setAno] = useState<number>(2027);
  const [regime, setRegime] = useState<RegimeTributario>('presumido');
  const [ufOrigem, setUfOrigem] = useState<string>('PR');
  const [ufDestino, setUfDestino] = useState<string>('PR');
  const [margemAlvo, setMargemAlvo] = useState<number>(20);
  const [despesasVar, setDespesasVar] = useState<number>(5);
  const [rbt12, setRbt12] = useState<number>(360000);
  const [documentoInidoneo, setDocumentoInidoneo] = useState<boolean>(false);

  const [cenarioAberto, setCenarioAberto] = useState<boolean>(false);
  const [aliquotasAbertas, setAliquotasAbertas] = useState<boolean>(false);
  const [drawerTecnicoAberto, setDrawerTecnicoAberto] = useState<boolean>(false);
  const [drawerTabAtiva, setDrawerTabAtiva] = useState<DrawerTecnicoTabId>('todos');
  const [cenarioSalvoRecentemente, setCenarioSalvoRecentemente] = useState<boolean>(false);

  const [destinacao, setDestinacao] = useState<DestinacaoMercadoria>('comercializacao');
  const [crtEmitente, setCrtEmitente] = useState<CrtEmitente>('3');
  const [origemMercadoria, setOrigemMercadoria] = useState<string>('0');
  const [pisCofinsMonofasico, setPisCofinsMonofasico] = useState<boolean>(false);
  const [baseReduzidaSaidaPct, setBaseReduzidaSaidaPct] = useState<number>(100);
  const [tipoEstabelecimento, setTipoEstabelecimento] = useState<'comercio' | 'industria'>('comercio');

  const [modFrete, setModFrete] = useState<'0' | '1'>('0');
  const [freteCteTotal, setFreteCteTotal] = useState<number>(0);
  const [icmsFreteCteTotal, setIcmsFreteCteTotal] = useState<number>(0);
  const [criterioRateio, setCriterioRateio] = useState<'valor' | 'peso'>('valor');

  const [custosFixosTotais, setCustosFixosTotais] = useState<number>(5000);
  const [modoEdicao, setModoEdicao] = useState<boolean>(false);
  const [convenioIcmsSelecionado, setConvenioIcmsSelecionado] = useState<string>('auto');
  const [hibridoComprasCreditoPct, setHibridoComprasCreditoPct] = useState<number>(50);
  const [hibridoMixB2bPct, setHibridoMixB2bPct] = useState<number>(40);

  const [incluirIbsCbsBcIcms, setIncluirIbsCbsBcIcms] = useState<boolean>(true);
  const [splitPaymentAtivo, setSplitPaymentAtivo] = useState<boolean>(true);
  const [perfilSaida, setPerfilSaida] = useState<PerfilClienteSaida>('B2B');
  const [feedbackCenario, setFeedbackCenario] = useState<string | null>(null);
  const [expandirMesaCompras, setExpandirMesaCompras] = useState<boolean>(true);
  const [taxaCapGiroMesa, setTaxaCapGiroMesa] = useState<number>(1.5);
  const [prazoEstoqueMesa, setPrazoEstoqueMesa] = useState<number>(45);
  const [cotacoesMesa, setCotacoesMesa] = useState<CotacaoFornecedorPR[]>(COTACOES_MESA_INICIAIS);

  const montadoRef = useRef<boolean>(true);
  const empresaSincRef = useRef<string | null>(null);
  const cenarioPersistidoRef = useRef(cenarioPersistido);
  cenarioPersistidoRef.current = cenarioPersistido;
  const ultimaHidratacaoRef = useRef<string>('');
  const usuarioEditouCenarioRef = useRef<boolean>(false);
  const putSeqRef = useRef<number>(0);
  const ultimoPutSeqAckRef = useRef<number>(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cenarioSnapshotRef = useRef({
    regime,
    ano,
    ufOrigem,
    ufDestino,
    margemAlvo,
    despesasVar,
    rbt12,
    documentoInidoneo,
    incluirIbsCbsBcIcms,
    perfilSaida,
  });
  cenarioSnapshotRef.current = {
    regime,
    ano,
    ufOrigem,
    ufDestino,
    margemAlvo,
    despesasVar,
    rbt12,
    documentoInidoneo,
    incluirIbsCbsBcIcms,
    perfilSaida,
  };

  const handleFecharDrawerTecnico = useCallback(() => {
    setDrawerTecnicoAberto(false);
  }, []);

  const handleAtualizarCotacaoMesa = useCallback((id: string, patch: Partial<CotacaoFornecedorPR>) => {
    setCotacoesMesa((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  const enviarPutCenario = useCallback(
    (empIdTarget: string, snapshot: typeof cenarioSnapshotRef.current) => {
      if (!empIdTarget) return;
      const uo = String(snapshot.ufOrigem || '').trim().toUpperCase();
      const ud = String(snapshot.ufDestino || '').trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(uo) || !/^[A-Z]{2}$/.test(ud)) return;

      const margemOk = Number.isFinite(snapshot.margemAlvo) ? Math.min(95, Math.max(0, Number(snapshot.margemAlvo))) : 20;
      const despOk = Number.isFinite(snapshot.despesasVar) ? Math.min(95, Math.max(0, Number(snapshot.despesasVar))) : 5;
      const rbt12Ok = Number.isFinite(snapshot.rbt12) ? Math.max(0, Number(snapshot.rbt12)) : 360000;
      const anoOk = Number.isFinite(snapshot.ano) ? Math.min(2040, Math.max(2020, Math.trunc(Number(snapshot.ano)))) : 2027;
      const seq = ++putSeqRef.current;

      void salvarCenario({
        empresaId: empIdTarget,
        regimeTributario: snapshot.regime,
        anoCalendario: anoOk,
        ufOrigem: uo,
        ufDestino: ud,
        margemLiquidaPretendidaPct: margemOk,
        despesasComerciaisVariaveisPct: despOk,
        rbt12: rbt12Ok,
        simularDocumentoInidoneo: Boolean(snapshot.documentoInidoneo),
        aplicarConsultaSefaPr48_2026: Boolean(snapshot.incluirIbsCbsBcIcms),
        perfilClienteSaida: snapshot.perfilSaida,
      }).then((salvo) => {
        if (
          montadoRef.current &&
          salvo &&
          seq >= ultimoPutSeqAckRef.current &&
          empresaSincRef.current === empIdTarget
        ) {
          ultimoPutSeqAckRef.current = seq;
          setCenarioSalvoRecentemente(true);
        }
      });
    },
    [salvarCenario]
  );

  const persistirCenarioComPatch = useCallback(
    (patch: Partial<typeof cenarioSnapshotRef.current>, debounceMs = 0) => {
      const merged = {
        ...cenarioSnapshotRef.current,
        ...patch,
      };
      cenarioSnapshotRef.current = merged;
      usuarioEditouCenarioRef.current = true;

      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      if (!empresaAtiva?.id) return;
      const empIdTarget = empresaAtiva.id;

      if (debounceMs > 0) {
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null;
          enviarPutCenario(empIdTarget, cenarioSnapshotRef.current);
        }, debounceMs);
      } else {
        enviarPutCenario(empIdTarget, merged);
      }
    },
    [empresaAtiva?.id, enviarPutCenario]
  );

  const handleSetRegime = useCallback(
    (val: RegimeTributario) => {
      setRegime(val);
      if (val === 'simples') setSplitPaymentAtivo(false);
      setFeedbackCenario(`Cenário atualizado: Regime ${val.toUpperCase()} · Ano ${ano}`);
      persistirCenarioComPatch({ regime: val }, 0);
    },
    [ano, persistirCenarioComPatch]
  );

  const handleSetAno = useCallback(
    (val: number) => {
      setAno(val);
      setSplitPaymentAtivo(val >= 2027 && regime !== 'simples');
      setFeedbackCenario(`Cenário atualizado: Ano ${val} · Regime ${regime.toUpperCase()}`);
      persistirCenarioComPatch({ ano: val }, 0);
    },
    [regime, persistirCenarioComPatch]
  );

  const handleSetSplitPaymentAtivo = useCallback(
    (val: boolean) => {
      setSplitPaymentAtivo(val);
      setFeedbackCenario(
        val
          ? 'Modo financeiro ativo: Com Split Payment (retenção no ato + quitação imediata de crédito B2B).'
          : 'Modo financeiro ativo: Sem Split Payment (recebimento integral no ato + recolhimento em guia no vencimento).'
      );
    },
    []
  );

  const handleSetUfOrigem = useCallback(
    (val: string) => {
      const up = val.toUpperCase();
      setUfOrigem(up);
      persistirCenarioComPatch({ ufOrigem: up }, 30);
    },
    [persistirCenarioComPatch]
  );

  const handleSetUfDestino = useCallback(
    (val: string) => {
      const up = val.toUpperCase();
      setUfDestino(up);
      persistirCenarioComPatch({ ufDestino: up }, 30);
    },
    [persistirCenarioComPatch]
  );

  const handleSetMargemAlvo = useCallback(
    (val: number) => {
      setMargemAlvo(val);
      persistirCenarioComPatch({ margemAlvo: val }, 30);
    },
    [persistirCenarioComPatch]
  );

  const handleSetDespesasVar = useCallback(
    (val: number) => {
      setDespesasVar(val);
      persistirCenarioComPatch({ despesasVar: val }, 30);
    },
    [persistirCenarioComPatch]
  );

  const handleSetRbt12 = useCallback(
    (val: number) => {
      setRbt12(val);
      persistirCenarioComPatch({ rbt12: val }, 30);
    },
    [persistirCenarioComPatch]
  );

  const handleSetDocumentoInidoneo = useCallback(
    (val: boolean) => {
      setDocumentoInidoneo(val);
      persistirCenarioComPatch({ documentoInidoneo: val }, 0);
    },
    [persistirCenarioComPatch]
  );

  const handleSetIncluirIbsCbsBcIcms = useCallback(
    (val: boolean) => {
      setIncluirIbsCbsBcIcms(val);
      persistirCenarioComPatch({ incluirIbsCbsBcIcms: val }, 0);
    },
    [persistirCenarioComPatch]
  );

  const handleSetPerfilSaida = useCallback(
    (val: PerfilClienteSaida) => {
      setPerfilSaida(val);
      setFeedbackCenario(
        val === 'B2C'
          ? 'Perfil de saída atualizado: B2C (Consumidor Final — indFinal=1, ICMS cheio / CSOSN 102 / CFOP 6108).'
          : 'Perfil de saída atualizado: B2B (Contribuinte — indFinal=0, Diferimento Art. 28 / CSOSN 101 / Crédito B2B).'
      );
      persistirCenarioComPatch({ perfilSaida: val }, 0);
    },
    [persistirCenarioComPatch]
  );

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  const empresaIdAtiva = empresaAtiva?.id || '';
  useEffect(() => {
    const primeiraMontagem = empresaSincRef.current === null;
    if (empresaSincRef.current !== empresaIdAtiva) {
      empresaSincRef.current = empresaIdAtiva;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      ultimaHidratacaoRef.current = '';
      usuarioEditouCenarioRef.current = false;
      setCenarioSalvoRecentemente(false);

      if (!primeiraMontagem) {
        const ctxNova = empresaAtiva
          ? resolverContextoEmpresaNaData({
              empresaAtiva,
              perfilFallback: perfilAtivo,
              dataEmissao: undefined,
            })
          : null;
        const regDef = ctxNova?.regimeMotor ?? 'presumido';
        const uoDef = (empresaAtiva?.uf || 'PR').toUpperCase();
        const udDef = (empresaAtiva?.uf || 'PR').toUpperCase();
        const rbtDef = ctxNova?.faturamentoAnualRbt12 ?? 360000;
        const sefaDef = true;
        setRegime(regDef);
        setAno(2027);
        setUfOrigem(uoDef);
        setUfDestino(udDef);
        setMargemAlvo(20);
        setDespesasVar(5);
        setRbt12(rbtDef);
        setDocumentoInidoneo(false);
        setIncluirIbsCbsBcIcms(sefaDef);
        setPerfilSaida('B2B');
        cenarioSnapshotRef.current = {
          regime: regDef,
          ano: 2027,
          ufOrigem: uoDef,
          ufDestino: udDef,
          margemAlvo: 20,
          despesasVar: 5,
          rbt12: rbtDef,
          documentoInidoneo: false,
          incluirIbsCbsBcIcms: sefaDef,
          perfilSaida: 'B2B',
        };
      }
    }
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [empresaIdAtiva, empresaAtiva, perfilAtivo]);

  useEffect(() => {
    try {
      if (!cenarioPersistidoRef.current && !usuarioEditouCenarioRef.current) {
        const salvoAno = Number(localStorage.getItem('portela_ano_calendario_v1'));
        if ([2026, 2027, 2029, 2033].includes(salvoAno)) {
          setAno((prev) => (prev === salvoAno ? prev : salvoAno));
          setSplitPaymentAtivo(salvoAno >= 2027 && cenarioSnapshotRef.current.regime !== 'simples');
          cenarioSnapshotRef.current = { ...cenarioSnapshotRef.current, ano: salvoAno };
        }
      }
    } catch { /* storage indisponível */ }
    try {
      if (!cenarioPersistidoRef.current && !usuarioEditouCenarioRef.current) {
        const salvoPerfil = sessionStorage.getItem('portela_perfil_operacao_saida_v1');
        if (salvoPerfil === 'B2B' || salvoPerfil === 'B2C') {
          setPerfilSaida((prev) => (prev === salvoPerfil ? prev : salvoPerfil));
          cenarioSnapshotRef.current = { ...cenarioSnapshotRef.current, perfilSaida: salvoPerfil };
        }
      }
    } catch { /* storage indisponível */ }

    const onAnoChanged = (ev: Event) => {
      if (cenarioPersistidoRef.current || usuarioEditouCenarioRef.current) return;
      const novoAno = Number((ev as CustomEvent<{ ano?: number }>).detail?.ano);
      if ([2026, 2027, 2029, 2033].includes(novoAno)) {
        setAno((prev) => (prev === novoAno ? prev : novoAno));
        setSplitPaymentAtivo(novoAno >= 2027 && cenarioSnapshotRef.current.regime !== 'simples');
        cenarioSnapshotRef.current = { ...cenarioSnapshotRef.current, ano: novoAno };
      }
    };
    window.addEventListener('ano_calendario_global_changed', onAnoChanged);
    return () => window.removeEventListener('ano_calendario_global_changed', onAnoChanged);
  }, []);

  useEffect(() => {
    if (!cenarioPersistido || !empresaIdAtiva || cenarioPersistido.empresaId !== empresaIdAtiva) {
      return;
    }
    if (usuarioEditouCenarioRef.current) return;
    const sig = `${cenarioPersistido.empresaId}:${cenarioPersistido.atualizadoEm}`;
    if (ultimaHidratacaoRef.current === sig) return;
    ultimaHidratacaoRef.current = sig;

    const regNorm = normalizarRegimeCenario(cenarioPersistido.regimeTributario);
    const anoNorm = Number(cenarioPersistido.anoCalendario) || 2027;
    const uoNorm = String(cenarioPersistido.ufOrigem || 'PR').toUpperCase();
    const udNorm = String(cenarioPersistido.ufDestino || 'PR').toUpperCase();
    const margemNorm = Number(cenarioPersistido.margemLiquidaPretendidaPct ?? 20);
    const despNorm = Number(cenarioPersistido.despesasComerciaisVariaveisPct ?? 5);
    const rbt12Norm = Number(cenarioPersistido.rbt12 ?? 360000);
    const inidoneoNorm = Boolean(cenarioPersistido.simularDocumentoInidoneo);
    const sefaNorm = Boolean(cenarioPersistido.aplicarConsultaSefaPr48_2026 ?? true);
    const perfilSaidaNorm: PerfilClienteSaida =
      cenarioPersistido.perfilClienteSaida === 'B2C' ? 'B2C' : 'B2B';

    setRegime(regNorm);
    setAno(anoNorm);
    setUfOrigem(uoNorm);
    setUfDestino(udNorm);
    setMargemAlvo(margemNorm);
    setDespesasVar(despNorm);
    setRbt12(rbt12Norm);
    setDocumentoInidoneo(inidoneoNorm);
    setIncluirIbsCbsBcIcms(sefaNorm);
    setPerfilSaida(perfilSaidaNorm);
    cenarioSnapshotRef.current = {
      regime: regNorm,
      ano: anoNorm,
      ufOrigem: uoNorm,
      ufDestino: udNorm,
      margemAlvo: margemNorm,
      despesasVar: despNorm,
      rbt12: rbt12Norm,
      documentoInidoneo: inidoneoNorm,
      incluirIbsCbsBcIcms: sefaNorm,
      perfilSaida: perfilSaidaNorm,
    };
  }, [cenarioPersistido, empresaIdAtiva]);

  const itemAtivoSel = itens[itemIndex] || itens[0];
  const dhEmiAtiva =
    itemAtivoSel?.itemAuditado?.dhEmi ||
    loteAuditados?.[itemIndex]?.dhEmi ||
    loteAuditados?.[0]?.dhEmi;
  const perfilRegimeTributario = perfilAtivo?.regimeTributario;
  const perfilSimplesHibrido2027 = perfilAtivo?.simplesOptanteHibrido2027;
  const perfilRegimeEspecialSefaPr = perfilAtivo?.beneficiosParana?.regimeEspecialSefaPr;
  const perfilDiferimentoArt28 = perfilAtivo?.beneficiosParana?.diferimentoParcialArt28;

  useEffect(() => {
    const podeAplicarPadraoEmpresa = !cenarioPersistido && !usuarioEditouCenarioRef.current;
    if (empresaAtiva) {
      const ctxEmpresa = resolverContextoEmpresaNaData({
        empresaAtiva,
        perfilFallback: perfilAtivo,
        dataEmissao: dhEmiAtiva,
      });
      if (podeAplicarPadraoEmpresa) {
        setRegime((prev) => (prev === ctxEmpresa.regimeMotor ? prev : ctxEmpresa.regimeMotor));
        if (perfilRegimeEspecialSefaPr?.includes('48/2026') || perfilDiferimentoArt28) {
          setIncluirIbsCbsBcIcms((prev) => (prev ? prev : true));
        }
      }
      setTipoEstabelecimento((prev) =>
        prev === ctxEmpresa.tipoEstabelecimento ? prev : ctxEmpresa.tipoEstabelecimento
      );
    } else if (itemAtivoSel?.itemAuditado?.contextoEmpresa) {
      const ctxAud = itemAtivoSel.itemAuditado.contextoEmpresa;
      if (podeAplicarPadraoEmpresa) {
        setRegime((prev) => (prev === ctxAud.regimeMotor ? prev : ctxAud.regimeMotor));
      }
      setTipoEstabelecimento((prev) =>
        prev === ctxAud.tipoEstabelecimento ? prev : ctxAud.tipoEstabelecimento
      );
    }
  }, [
    empresaAtiva,
    perfilAtivo,
    dhEmiAtiva,
    perfilRegimeTributario,
    perfilSimplesHibrido2027,
    perfilRegimeEspecialSefaPr,
    perfilDiferimentoArt28,
    itemAtivoSel,
    cenarioPersistido,
  ]);

  useEffect(() => {
    let ativo = true;
    Promise.all([loadDataset(), loadReforma(), loadMarcoLegal()]).then(([d, ref, m]) => {
      if (ativo) {
        setDs(d);
        setReforma(ref);
        setMarco(m);
        setCarregando(false);
      }
    });
    return () => {
      ativo = false;
    };
  }, []);

  useEffect(() => {
    let auditadosResolvidos: ItemFiscalAuditado[] =
      itensAuditados && itensAuditados.length > 0 ? itensAuditados : [];

    if (auditadosResolvidos.length === 0) {
      try {
        const salvoAud = sessionStorage.getItem('ncm-itens-auditados');
        if (salvoAud) {
          const parsedAud = JSON.parse(salvoAud);
          if (Array.isArray(parsedAud) && parsedAud.length > 0) {
            auditadosResolvidos = parsedAud;
          }
        }
      } catch { /* storage indisponível */ }
    }

    setLoteAuditados(auditadosResolvidos);

    if (itensIniciais && itensIniciais.length > 0) {
      const iniciaisMesclados = itensIniciais.map((it, idx) =>
        it.itemAuditado || !auditadosResolvidos[idx]
          ? it
          : { ...it, itemAuditado: auditadosResolvidos[idx] }
      );
      setItens(iniciaisMesclados);
      setNcmOriginaisPorIdx(
        Object.fromEntries(
          iniciaisMesclados.map((it, idx) => [idx, it.itemAuditado?.ncmEscrituradoEntrada || it.ncm])
        )
      );
      setItemIndex(0);
      return;
    }

    try {
      const salvo = sessionStorage.getItem('ncm-precificar-itens');
      if (salvo) {
        const parsed = JSON.parse(salvo);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const salvosMesclados = parsed.map((it: PrecificacaoItemInput, idx: number) =>
            it.itemAuditado || !auditadosResolvidos[idx]
              ? it
              : { ...it, itemAuditado: auditadosResolvidos[idx] }
          );
          setItens(salvosMesclados);
          setNcmOriginaisPorIdx(
            Object.fromEntries(
              salvosMesclados.map((it: PrecificacaoItemInput, idx: number) => [
                idx,
                it.itemAuditado?.ncmEscrituradoEntrada || it.ncm,
              ])
            )
          );
          setItemIndex(0);
          return;
        }
      }
    } catch { /* storage indisponível */ }

    if (auditadosResolvidos.length > 0) {
      const conv = auditadosResolvidos.map((aud) => converterAuditadoParaPrecificacao(aud));
      setItens(conv);
      setNcmOriginaisPorIdx(
        Object.fromEntries(
          conv.map((it, idx) => [idx, it.itemAuditado?.ncmEscrituradoEntrada || it.ncm])
        )
      );
      setItemIndex(0);
    }
  }, [itensIniciais, itensAuditados]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onParametrizacaoAtualizada = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        decisao?: DecisaoSaneamentoProduto | null;
        precificacaoItens?: PrecificacaoItemInput[];
      }>)?.detail;

      if (Array.isArray(detail?.precificacaoItens) && detail.precificacaoItens.length > 0) {
        setNcmOriginaisPorIdx((prevOrig) => {
          const nextOrig = { ...prevOrig };
          detail.precificacaoItens!.forEach((novoItem, idx) => {
            const candidatoOrig =
              (detail.decisao?.codigoProduto === novoItem.codigo && detail.decisao?.ncmEscrituradoEntrada) ||
              novoItem.itemAuditado?.ncmEscrituradoEntrada ||
              prevOrig[idx] ||
              loteAuditados?.[idx]?.ncmEscrituradoEntrada ||
              novoItem.ncm;
            if (candidatoOrig && !prevOrig[idx]) {
              nextOrig[idx] = candidatoOrig;
            }
          });
          return nextOrig;
        });

        setItens((prev) =>
          detail.precificacaoItens!.map((novoItem, idx) => {
            const audBase = novoItem.itemAuditado || prev[idx]?.itemAuditado || loteAuditados?.[idx];
            const ncmXmlOriginal =
              (detail.decisao?.codigoProduto === novoItem.codigo && detail.decisao?.ncmEscrituradoEntrada) ||
              audBase?.ncmEscrituradoEntrada ||
              prev[idx]?.ncm ||
              novoItem.ncm;
            return audBase
              ? { ...novoItem, itemAuditado: { ...audBase, ncmEscrituradoEntrada: ncmXmlOriginal } }
              : novoItem;
          })
        );
      }

      if (empresaAtiva?.id) {
        void recarregarCatalogo();
      }
    };

    const onStorageSync = (e: StorageEvent) => {
      if (e.key === 'ncm-precificar-itens' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setItens((prev) =>
              (parsed as PrecificacaoItemInput[]).map((novoItem, idx) => {
                const audBase = novoItem.itemAuditado || prev[idx]?.itemAuditado || loteAuditados?.[idx];
                const ncmXmlOriginal =
                  audBase?.ncmEscrituradoEntrada || prev[idx]?.ncm || novoItem.ncm;
                return audBase
                  ? { ...novoItem, itemAuditado: { ...audBase, ncmEscrituradoEntrada: ncmXmlOriginal } }
                  : novoItem;
              })
            );
          }
        } catch { /* JSON inválido ignorado */ }
      } else if (e.key === 'ncm-itens-auditados' && e.newValue) {
        try {
          const parsedAud = JSON.parse(e.newValue);
          if (Array.isArray(parsedAud) && parsedAud.length > 0) {
            setLoteAuditados(parsedAud);
          }
        } catch { /* JSON inválido ignorado */ }
      }
    };

    window.addEventListener('parametrizacao-saneamento-atualizado', onParametrizacaoAtualizada);
    window.addEventListener('storage', onStorageSync);
    return () => {
      window.removeEventListener('parametrizacao-saneamento-atualizado', onParametrizacaoAtualizada);
      window.removeEventListener('storage', onStorageSync);
    };
  }, [empresaAtiva?.id, loteAuditados, recarregarCatalogo]);

  useEffect(() => {
    const itemSel = itens[itemIndex];
    if (itemSel) {
      if (itemSel.destinacao) {
        const d = itemSel.destinacao;
        setDestinacao((prev) => (prev === d ? prev : d));
      }
      if (itemSel.crtEmitente) {
        const c = itemSel.crtEmitente;
        setCrtEmitente((prev) => (prev === c ? prev : c));
      }
      if (itemSel.origemMercadoria) {
        const o = itemSel.origemMercadoria;
        setOrigemMercadoria((prev) => (prev === o ? prev : o));
      }
      const cstPisItem = String(
        itemSel.cstPisCofins ||
          itemSel.detalhesTributos?.cstPis ||
          itemSel.itemAuditado?.rawItem?.tributos?.cstPis ||
          ''
      ).trim();
      const monoDetectado =
        itemSel.pisCofinsMonofasico !== undefined
          ? Boolean(itemSel.pisCofinsMonofasico)
          : cstPisItem === '04' || detectarMonofasiaPisCofins(itemSel.ncm).ehMonofasico;
      setPisCofinsMonofasico((prev) => (prev === monoDetectado ? prev : monoDetectado));
      if (itemSel.baseReduzidaSaidaPct !== undefined) {
        const b = itemSel.baseReduzidaSaidaPct;
        setBaseReduzidaSaidaPct((prev) => (prev === b ? prev : b));
      }
      if (itemSel.tipoEstabelecimento) {
        const t = itemSel.tipoEstabelecimento;
        setTipoEstabelecimento((prev) => (prev === t ? prev : t));
      }
      const itemAny = itemSel as any;
      const aud = itemSel.itemAuditado || loteAuditados?.[itemIndex];
      if (!cenarioPersistidoRef.current && !usuarioEditouCenarioRef.current && empresaSincRef.current === empresaIdAtiva) {
        if (!empresaAtiva) {
          if (aud?.ufOrigem || itemAny.ufOrigem) {
            const uo = aud?.ufOrigem || itemAny.ufOrigem;
            setUfOrigem((prev) => (prev === uo ? prev : uo));
          }
          if (aud?.ufDestino || itemAny.ufDestino) {
            const ud = aud?.ufDestino || itemAny.ufDestino;
            setUfDestino((prev) => (prev === ud ? prev : ud));
          }
        }
      }
      if (itemSel.modFrete === '0' || itemSel.modFrete === '1') {
        const m = itemSel.modFrete;
        setModFrete((prev) => (prev === m ? prev : m));
      }
    }
  }, [itens, itemIndex, loteAuditados, empresaAtiva, empresaIdAtiva]);

  const { itensAtuais, decisoesPorIndice } = useMemo(
    () =>
      hidratarItensPrecificacao({
        itens,
        loteAuditados,
        ncmOriginaisPorIdx,
        acertosPorChave,
      }),
    [itens, loteAuditados, ncmOriginaisPorIdx, acertosPorChave]
  );

  return {
    ds,
    reforma,
    marco,
    carregando,
    itens,
    loteAuditados,
    itemIndex,
    setItemIndex,
    itensAtuais,
    decisoesPorIndice,
    ano,
    regime,
    ufOrigem,
    ufDestino,
    margemAlvo,
    despesasVar,
    rbt12,
    documentoInidoneo,
    cenarioAberto,
    setCenarioAberto,
    aliquotasAbertas,
    setAliquotasAbertas,
    drawerTecnicoAberto,
    setDrawerTecnicoAberto,
    drawerTabAtiva,
    setDrawerTabAtiva,
    handleFecharDrawerTecnico,
    cenarioSalvoRecentemente,
    destinacao,
    setDestinacao,
    crtEmitente,
    setCrtEmitente,
    origemMercadoria,
    setOrigemMercadoria,
    pisCofinsMonofasico,
    setPisCofinsMonofasico,
    baseReduzidaSaidaPct,
    setBaseReduzidaSaidaPct,
    tipoEstabelecimento,
    setTipoEstabelecimento,
    modFrete,
    setModFrete,
    freteCteTotal,
    setFreteCteTotal,
    icmsFreteCteTotal,
    setIcmsFreteCteTotal,
    criterioRateio,
    setCriterioRateio,
    custosFixosTotais,
    setCustosFixosTotais,
    modoEdicao,
    setModoEdicao,
    convenioIcmsSelecionado,
    setConvenioIcmsSelecionado,
    hibridoComprasCreditoPct,
    setHibridoComprasCreditoPct,
    hibridoMixB2bPct,
    setHibridoMixB2bPct,
    incluirIbsCbsBcIcms,
    splitPaymentAtivo,
    handleSetSplitPaymentAtivo,
    perfilSaida,
    handleSetPerfilSaida,
    feedbackCenario,
    expandirMesaCompras,
    setExpandirMesaCompras,
    taxaCapGiroMesa,
    setTaxaCapGiroMesa,
    prazoEstoqueMesa,
    setPrazoEstoqueMesa,
    cotacoesMesa,
    handleAtualizarCotacaoMesa,
    handleSetRegime,
    handleSetAno,
    handleSetUfOrigem,
    handleSetUfDestino,
    handleSetMargemAlvo,
    handleSetDespesasVar,
    handleSetRbt12,
    handleSetDocumentoInidoneo,
    handleSetIncluirIbsCbsBcIcms,
  };
}
