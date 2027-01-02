'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  validarCnpj,
  sanitizarCnpj,
  formatarCnpj,
  Empresa,
  PerfilTributario,
  RegimeTributario,
} from '@/lib/fiscal/perfil-tributario';
import type { DadosCnpjReceita } from '@/lib/fiscal/cnpj-consulta';
import { buscarCodigoIbgePrPorNome, buscarNomeMunicipioPrPorIbge } from '@/lib/fiscal/municipios-pr';
import { validarIeParana } from '@/lib/fiscal/feriados-pr';
import EmpresaCertificadoA1Card from '@/components/empresas/EmpresaCertificadoA1Card';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import { CHAVE_STORAGE_EMPRESA_ATIVA, notificarEmpresaAtivaChanged } from '@/lib/hooks/useEmpresaAtiva';
import { ProgressiveSection } from '@/components/ui';
import {
  fetchJsonDeduplicado,
  invalidarClientFetchCache,
} from '@/lib/client-fetch-cache';

export { CHAVE_STORAGE_EMPRESA_ATIVA };

const REGEX_CNAE_COMERCIAL_INDUSTRIAL =
  /com[eé]rc|varej|atacad|ind[úu]str|fabric|mercador|padar|supermerc|restaur|lanchon|bar\b|alimen|agro|transp|distrib/i;

export function deveAlertarIeIsentoPr(params: {
  uf?: string | null;
  inscricaoEstadual?: string | null;
  cnaePrincipal?: string | { codigo?: string; descricao?: string } | null;
}): boolean {
  const ufNorm = String(params.uf || '').trim().toUpperCase();
  if (ufNorm !== 'PR') return false;

  const ieNorm = String(params.inscricaoEstadual || '').trim().toUpperCase();
  if (ieNorm !== '' && ieNorm !== 'ISENTO' && ieNorm !== 'ISENTA') {
    return false;
  }

  const cnaeCod =
    typeof params.cnaePrincipal === 'string'
      ? params.cnaePrincipal.replace(/\D/g, '')
      : String(params.cnaePrincipal?.codigo || '').replace(/\D/g, '');
  const cnaeDesc =
    typeof params.cnaePrincipal === 'string'
      ? params.cnaePrincipal
      : String(params.cnaePrincipal?.descricao || '');

  if (cnaeCod.length >= 2) {
    const div = Number(cnaeCod.slice(0, 2));
    if (div >= 62 && div <= 96 && !REGEX_CNAE_COMERCIAL_INDUSTRIAL.test(cnaeDesc)) {
      return false;
    }
  }

  return true;
}

interface SidecarsCache {
  simples: boolean;
  regular: boolean;
  danfse: boolean;
  timestamp: number;
}
let sidecarsCache: SidecarsCache | null = null;
const SIDECARS_CACHE_TTL_MS = 60_000;

export default function CadastroEmpresas() {
  // ==========================================================================
  // 1. DECLARAÇÃO DE TODOS OS HOOKS NO TOPO ABSOLUTO (DoD hookcheck.mjs)
  // ==========================================================================
  const { nivel, isGerencial, isOperacional, isSenior } = useNivelOperacional();
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [empresaAtivaId, setEmpresaAtivaId] = useState<string>('');
  const empresaAtivaIdRef = useRef<string>('');
  const [carregando, setCarregando] = useState<boolean>(true);
  const [salvando, setSalvando] = useState<boolean>(false);
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null);

  // Status de Infraestrutura
  const [dbStatus, setDbStatus] = useState<{ conectado: boolean; modo: string; latencia?: number }>({
    conectado: false,
    modo: 'verificando...',
  });
  const [sidecarsStatus, setSidecarsStatus] = useState<{
    simples: boolean;
    regular: boolean;
    danfse: boolean;
  }>({
    simples: false,
    regular: false,
    danfse: false,
  });
  const [verificandoSidecars, setVerificandoSidecars] = useState<boolean>(false);

  // Formulário de Nova Empresa
  const [formCnpj, setFormCnpj] = useState<string>('');
  const [formRazaoSocial, setFormRazaoSocial] = useState<string>('');
  const [formNomeFantasia, setFormNomeFantasia] = useState<string>('');
  const [formInscricaoEstadual, setFormInscricaoEstadual] = useState<string>('');
  const [formUf, setFormUf] = useState<string>('PR');
  const [formMunicipioIbge, setFormMunicipioIbge] = useState<string>('4106902'); // Curitiba default
  const [formSimplesHibrido2027, setFormSimplesHibrido2027] = useState<boolean>(false);

  // Formulário de Perfil Tributário
  const [perfilRegime, setPerfilRegime] = useState<RegimeTributario>('SIMPLES_NACIONAL');
  const [perfilVigenciaInicio, setPerfilVigenciaInicio] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );
  const [perfilVigenciaFim, setPerfilVigenciaFim] = useState<string>('');
  const [perfilEncerrarAnterior, setPerfilEncerrarAnterior] = useState<boolean>(true);
  const [perfilSimplesHibrido2027, setPerfilSimplesHibrido2027] = useState<boolean>(false);
  const [perfilDiferimentoArt28, setPerfilDiferimentoArt28] = useState<boolean>(true);
  const [perfilRotSt, setPerfilRotSt] = useState<boolean>(false);
  const [perfilRegimeEspecialSefaPr, setPerfilRegimeEspecialSefaPr] = useState<string>('');
  const [perfilSplitPayment, setPerfilSplitPayment] = useState<boolean>(false);
  const [perfilIcmsEfetivo, setPerfilIcmsEfetivo] = useState<string>('3.5');
  const [perfilPisEfetivo, setPerfilPisEfetivo] = useState<string>('0.38');
  const [perfilCofinsEfetivo, setPerfilCofinsEfetivo] = useState<string>('1.60');
  const [perfilFaixaSimples, setPerfilFaixaSimples] = useState<number>(3);
  const [perfilFatorR, setPerfilFatorR] = useState<string>('0.28');

  // Modal / Toggle de Adicionar Perfil à empresa existente
  const [modalNovoPerfil, setModalNovoPerfil] = useState<boolean>(false);

  // Consulta Oficial CNPJ na Receita Federal (Marco 4)
  const [consultandoCnpj, setConsultandoCnpj] = useState<boolean>(false);
  const [dadosReceita, setDadosReceita] = useState<DadosCnpjReceita | null>(null);
  const [statusConsultaCnpj, setStatusConsultaCnpj] = useState<string>('');

  // Política de Risco v4 (Motor Trivalente) por empresa ativa — hooks no topo absoluto
  const [politicaV4Aberta, setPoliticaV4Aberta] = useState<boolean>(false);
  const [politicaV4, setPoliticaV4] = useState<{
    permiteProvisoriaRegular: boolean;
    exigeAprovacaoBeneficio: boolean;
    makerCheckerEstrito: boolean;
    responsavelTecnicoPadrao: string;
    crcPadrao: string;
  }>({
    permiteProvisoriaRegular: false,
    exigeAprovacaoBeneficio: true,
    makerCheckerEstrito: false,
    responsavelTecnicoPadrao: '',
    crcPadrao: '',
  });
  const [carregandoPoliticaV4, setCarregandoPoliticaV4] = useState<boolean>(false);
  const [salvandoPoliticaV4, setSalvandoPoliticaV4] = useState<boolean>(false);
  const [feedbackPoliticaV4, setFeedbackPoliticaV4] = useState<{
    tipo: 'sucesso' | 'erro';
    texto: string;
  } | null>(null);

  // Edição e Exclusão Cadastral da Empresa Ativa (v8.9.5) — hooks no topo absoluto
  const [editandoEmpresa, setEditandoEmpresa] = useState<boolean>(false);
  const [confirmandoExclusao, setConfirmandoExclusao] = useState<boolean>(false);
  const [salvandoEdicao, setSalvandoEdicao] = useState<boolean>(false);
  const [excluindoEmpresa, setExcluindoEmpresa] = useState<boolean>(false);
  const [consultandoCnpjEdicao, setConsultandoCnpjEdicao] = useState<boolean>(false);
  const [editRazaoSocial, setEditRazaoSocial] = useState<string>('');
  const [editNomeFantasia, setEditNomeFantasia] = useState<string>('');
  const [editInscricaoEstadual, setEditInscricaoEstadual] = useState<string>('');
  const [editUf, setEditUf] = useState<string>('PR');
  const [editMunicipio, setEditMunicipio] = useState<string>('');
  const [editMunicipioIbge, setEditMunicipioIbge] = useState<string>('');
  const [editFeriadosMunicipais, setEditFeriadosMunicipais] = useState<string>('');

  useEffect(() => {
    setEditandoEmpresa(false);
    setConfirmandoExclusao(false);
  }, [empresaAtivaId]);

  useEffect(() => {
    if (!empresaAtivaId) return;
    let ativo = true;
    setCarregandoPoliticaV4(true);
    setFeedbackPoliticaV4(null);
    fetch(`/api/motor-v4?empresaId=${encodeURIComponent(empresaAtivaId)}&recurso=politica`, {
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json().catch(() => null);
      })
      .then((data) => {
        if (!ativo || !data?.sucesso || !data?.politica) return;
        setPoliticaV4({
          permiteProvisoriaRegular: Boolean(data.politica.permiteProvisoriaRegular),
          exigeAprovacaoBeneficio: data.politica.exigeAprovacaoBeneficio !== false,
          makerCheckerEstrito: Boolean(data.politica.makerCheckerEstrito),
          responsavelTecnicoPadrao: String(data.politica.responsavelTecnicoPadrao || ''),
          crcPadrao: String(data.politica.crcPadrao || ''),
        });
      })
      .catch(() => {
        /* fallback silencioso quando store/API indisponível */
      })
      .finally(() => {
        if (ativo) setCarregandoPoliticaV4(false);
      });
    return () => {
      ativo = false;
    };
  }, [empresaAtivaId]);

  const handleSalvarPoliticaV4 = useCallback(async () => {
    if (!empresaAtivaId) return;
    setSalvandoPoliticaV4(true);
    setFeedbackPoliticaV4(null);
    try {
      const res = await fetch('/api/motor-v4', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          acao: 'salvar_politica',
          empresaId: empresaAtivaId,
          politica: politicaV4,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.sucesso) {
        setFeedbackPoliticaV4({
          tipo: 'erro',
          texto: data?.mensagem || 'Falha ao salvar Política de Risco v4.',
        });
        return;
      }
      setFeedbackPoliticaV4({
        tipo: 'sucesso',
        texto: 'Política de Risco v4 gravada com sucesso.',
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedbackPoliticaV4({
        tipo: 'erro',
        texto: `Erro ao gravar política v4: ${msg}`,
      });
    } finally {
      setSalvandoPoliticaV4(false);
    }
  }, [empresaAtivaId, politicaV4]);

  // Callbacks
  const carregarEmpresas = useCallback(async (opcoes?: { force?: boolean }) => {
    try {
      setCarregando(true);
      const resCache = await fetchJsonDeduplicado<{ sucesso?: boolean; empresas?: Empresa[] }>(
        '/api/empresas',
        '/api/empresas',
        { ttlMs: 5000, force: Boolean(opcoes?.force) }
      );
      const data = resCache.data || {};
      if (resCache.ok) {
        setDbStatus({
          conectado: true,
          modo: 'PostgreSQL 17 / Persistência Local JSON Ativa',
        });
      } else {
        setDbStatus({ conectado: false, modo: 'Offline' });
      }

      if (data.sucesso && Array.isArray(data.empresas)) {
        setEmpresas(data.empresas);

        // Se houver empresa salva no storage, seleciona ela; senão a primeira
        const salvaJson = typeof window !== 'undefined' ? localStorage.getItem(CHAVE_STORAGE_EMPRESA_ATIVA) : null;
        let idParaAtivar = '';
        let salvaId = '';
        if (salvaJson) {
          try {
            const parsed = JSON.parse(salvaJson);
            if (data.empresas.some((e: Empresa) => e.id === parsed.id)) {
              idParaAtivar = parsed.id;
              salvaId = parsed.id;
            }
          } catch { /* parse error */ }
        }

        if (!idParaAtivar && data.empresas.length > 0) {
          idParaAtivar = data.empresas[0].id;
        }

        if (idParaAtivar) {
          empresaAtivaIdRef.current = idParaAtivar;
          setEmpresaAtivaId(idParaAtivar);
          const selecionada = data.empresas.find((e: Empresa) => e.id === idParaAtivar);
          if (selecionada && typeof window !== 'undefined') {
            // Apenas grava no localStorage e despacha fora do render se a empresa ativa REALMENTE mudou
            if (salvaId !== idParaAtivar) {
              try {
                localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(selecionada));
              } catch { /* sem storage */ }
              notificarEmpresaAtivaChanged(selecionada);
            }
          }
        }
      }
    } catch {
      setDbStatus({ conectado: false, modo: 'Offline' });
      setMensagem({ tipo: 'erro', texto: 'Não foi possível carregar a lista de empresas.' });
    } finally {
      setCarregando(false);
    }
  }, []);

  const checarStatusInfra = useCallback(async (forcar: boolean = false) => {
    const agora = Date.now();
    if (!forcar && sidecarsCache && agora - sidecarsCache.timestamp < SIDECARS_CACHE_TTL_MS) {
      setSidecarsStatus({
        simples: sidecarsCache.simples,
        regular: sidecarsCache.regular,
        danfse: sidecarsCache.danfse,
      });
      return;
    }

    try {
      setVerificandoSidecars(true);
      const resRtc = await fetchJsonDeduplicado<{
        servicos?: {
          simplesNacional?: { online?: boolean };
          regimeRegular?: { online?: boolean };
          danfse?: { online?: boolean };
        };
        circuitBreakers?: Record<string, { online?: boolean }>;
      }>('/api/rtc/status', '/api/rtc/status', { ttlMs: 5000, force: forcar });
      const rtcData = resRtc.data || {};
      if (rtcData.servicos) {
        const novoStatus = {
          simples: Boolean(rtcData.servicos.simplesNacional?.online),
          regular: Boolean(rtcData.servicos.regimeRegular?.online),
          danfse: Boolean(rtcData.servicos.danfse?.online),
        };
        sidecarsCache = { ...novoStatus, timestamp: Date.now() };
        setSidecarsStatus(novoStatus);
      } else if (rtcData.circuitBreakers) {
        const novoStatus = {
          simples: Boolean(rtcData.circuitBreakers['rtc-simples']?.online),
          regular: Boolean(rtcData.circuitBreakers['rtc-regime-regular']?.online),
          danfse: Boolean(rtcData.circuitBreakers['rtc-danfse']?.online),
        };
        sidecarsCache = { ...novoStatus, timestamp: Date.now() };
        setSidecarsStatus(novoStatus);
      }
    } catch {
      const offlineStatus = { simples: false, regular: false, danfse: false };
      sidecarsCache = { ...offlineStatus, timestamp: Date.now() };
      setSidecarsStatus(offlineStatus);
    } finally {
      setVerificandoSidecars(false);
    }
  }, []);

  useEffect(() => {
    carregarEmpresas();
    if (sidecarsCache) {
      setSidecarsStatus({
        simples: sidecarsCache.simples,
        regular: sidecarsCache.regular,
        danfse: sidecarsCache.danfse,
      });
    }
  }, [carregarEmpresas]);

  useEffect(() => {
    const aplicarCnpjRapido = (termo: string) => {
      const limpo = termo.trim();
      if (!limpo) return;
      setFormCnpj(limpo);
    };

    try {
      const salvo = sessionStorage.getItem('portela_quick_search_cnpj');
      if (salvo) {
        aplicarCnpjRapido(salvo);
        sessionStorage.removeItem('portela_quick_search_cnpj');
      }
    } catch { /* sem storage */ }

    const handleNavegarAba = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: string; query?: string }>).detail;
      if (detail?.tab === 'empresas' && detail?.query) {
        aplicarCnpjRapido(detail.query);
        try {
          sessionStorage.removeItem('portela_quick_search_cnpj');
        } catch { /* sem storage */ }
      }
    };

    window.addEventListener('navegar-aba', handleNavegarAba);
    return () => window.removeEventListener('navegar-aba', handleNavegarAba);
  }, []);

  const empresaAtiva = useMemo(() => {
    return empresas.find((e) => e.id === empresaAtivaId) || null;
  }, [empresas, empresaAtivaId]);

  const cnpjValido = useMemo(() => {
    if (!formCnpj) return true; // neutro
    return validarCnpj(formCnpj);
  }, [formCnpj]);

  useEffect(() => {
    empresaAtivaIdRef.current = empresaAtivaId;
  }, [empresaAtivaId]);

  const selecionarEmpresa = useCallback(
    (empresa: Empresa) => {
      const mudou = empresaAtivaIdRef.current !== empresa.id;
      if (!mudou) return;
      empresaAtivaIdRef.current = empresa.id;
      setEmpresaAtivaId(empresa.id);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(empresa));
        } catch { /* sem storage */ }
        notificarEmpresaAtivaChanged(empresa);
      }
    },
    []
  );

  const handleConsultarCnpjReceita = useCallback(async () => {
    const clean = sanitizarCnpj(formCnpj);
    if (!validarCnpj(clean)) {
      setMensagem({ tipo: 'erro', texto: 'Informe um CNPJ válido (14 dígitos) antes de consultar a Receita Federal.' });
      return;
    }

    try {
      setConsultandoCnpj(true);
      setMensagem(null);
      setStatusConsultaCnpj('Consultando Receita Federal (BrasilAPI / CNPJ.ws / ReceitaWS)...');

      const res = await fetch(`/api/cnpj/${clean}`);
      const payload = await res.json();

      if (!res.ok || !payload.sucesso || !payload.dados) {
        const erroMsg = payload.mensagem || 'Não foi possível consultar o CNPJ na Receita Federal.';
        setStatusConsultaCnpj(erroMsg);
        setMensagem({ tipo: 'erro', texto: erroMsg });
        return;
      }

      const dados: DadosCnpjReceita = payload.dados;
      setDadosReceita(dados);

      if (dados.razaoSocial) setFormRazaoSocial(dados.razaoSocial);
      if (dados.nomeFantasia) setFormNomeFantasia(dados.nomeFantasia);
      if (dados.endereco?.uf) setFormUf(dados.endereco.uf);
      if (dados.endereco?.municipioIbge && /^\d{7}$/.test(dados.endereco.municipioIbge)) {
        setFormMunicipioIbge(dados.endereco.municipioIbge);
      } else if (dados.endereco?.uf === 'PR' && dados.endereco?.municipio) {
        const ibgeFallback = buscarCodigoIbgePrPorNome(dados.endereco.municipio);
        if (ibgeFallback) setFormMunicipioIbge(ibgeFallback);
      }
      if (dados.regimeTributarioSugerido) {
        setPerfilRegime(dados.regimeTributarioSugerido);
      }

      const resumoSimples = dados.simplesNacional.optanteMei
        ? 'MEI Optante'
        : dados.simplesNacional.optanteSimples
        ? 'Simples Nacional Optante'
        : 'Regime Normal (Presumido/Real)';

      const okMsg = `Receita Federal (${dados.fonte.toUpperCase()}): ${dados.razaoSocial} · ${dados.situacaoCadastral} · ${resumoSimples}.`;
      setStatusConsultaCnpj(okMsg);
      setMensagem({ tipo: 'sucesso', texto: okMsg });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const falhaMsg = `Falha ao consultar CNPJ: ${msg}`;
      setStatusConsultaCnpj(falhaMsg);
      setMensagem({ tipo: 'erro', texto: falhaMsg });
    } finally {
      setConsultandoCnpj(false);
    }
  }, [formCnpj]);

  const handleAbrirEdicaoEmpresa = useCallback(() => {
    if (!empresaAtiva) return;
    const metaEmp = (empresaAtiva.metadata as Record<string, any> | null) || null;
    const endEmp = metaEmp?.endereco as Record<string, any> | undefined;
    const feriadosLista =
      empresaAtiva.feriadosMunicipais ??
      (Array.isArray(metaEmp?.feriadosMunicipais) ? (metaEmp.feriadosMunicipais as string[]) : []);
    setEditRazaoSocial(empresaAtiva.razaoSocial || '');
    setEditNomeFantasia(empresaAtiva.nomeFantasia || '');
    setEditInscricaoEstadual(empresaAtiva.inscricaoEstadual || '');
    setEditUf((empresaAtiva.uf || 'PR').toUpperCase());
    setEditMunicipio(
      empresaAtiva.municipio ||
        String(endEmp?.municipio || '') ||
        (empresaAtiva.municipioIbge ? buscarNomeMunicipioPrPorIbge(empresaAtiva.municipioIbge) || '' : '')
    );
    setEditMunicipioIbge(empresaAtiva.municipioIbge || String(endEmp?.municipioIbge || ''));
    setEditFeriadosMunicipais(feriadosLista.join(', '));
    setConfirmandoExclusao(false);
    setEditandoEmpresa(true);
  }, [empresaAtiva]);

  const handleAtualizarCnpjEdicaoReceita = useCallback(async () => {
    if (!empresaAtiva) return;
    const clean = sanitizarCnpj(empresaAtiva.cnpj);
    if (!validarCnpj(clean)) return;
    try {
      setConsultandoCnpjEdicao(true);
      setMensagem(null);
      const res = await fetch(`/api/cnpj/${clean}`);
      const payload = await res.json();
      if (!res.ok || !payload.sucesso || !payload.dados) {
        setMensagem({ tipo: 'erro', texto: payload.mensagem || 'Não foi possível consultar o CNPJ na Receita Federal.' });
        return;
      }
      const d: DadosCnpjReceita = payload.dados;
      if (d.razaoSocial) setEditRazaoSocial(d.razaoSocial);
      if (d.nomeFantasia) setEditNomeFantasia(d.nomeFantasia);
      if (d.endereco?.uf) setEditUf(d.endereco.uf);
      if (d.endereco?.municipio) setEditMunicipio(d.endereco.municipio);
      if (d.endereco?.municipioIbge && /^\d{7}$/.test(d.endereco.municipioIbge)) {
        setEditMunicipioIbge(d.endereco.municipioIbge);
      } else if (d.endereco?.uf === 'PR' && d.endereco?.municipio) {
        const ibgeFallback = buscarCodigoIbgePrPorNome(d.endereco.municipio);
        if (ibgeFallback) setEditMunicipioIbge(ibgeFallback);
      }
      setMensagem({ tipo: 'sucesso', texto: `Dados atualizados da Receita Federal (${d.fonte.toUpperCase()}). Revise e salve o cadastro.` });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setMensagem({ tipo: 'erro', texto: `Falha ao atualizar via Receita Federal: ${msg}` });
    } finally {
      setConsultandoCnpjEdicao(false);
    }
  }, [empresaAtiva]);

  const handleSalvarEdicaoEmpresa = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empresaAtiva) return;
    if (!editRazaoSocial.trim()) {
      setMensagem({ tipo: 'erro', texto: 'A Razão Social não pode ficar em branco.' });
      return;
    }
    const feriadosNorm = editFeriadosMunicipais
      .split(/[,\s;]+/)
      .map((s) => s.trim())
      .map((s) => {
        const m = /^(\d{1,2})\/(\d{1,2})$/.exec(s);
        if (!m) return null;
        return `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}`;
      })
      .filter((s): s is string => Boolean(s));
    const ibgeLimpo = editMunicipioIbge.trim();
    if (ibgeLimpo && !/^\d{7}$/.test(ibgeLimpo)) {
      setMensagem({ tipo: 'erro', texto: 'O código IBGE deve conter exatamente 7 dígitos.' });
      return;
    }

    try {
      setSalvandoEdicao(true);
      setMensagem(null);
      const res = await fetch(`/api/empresas/${encodeURIComponent(empresaAtiva.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          razaoSocial: editRazaoSocial.trim(),
          nomeFantasia: editNomeFantasia.trim() || undefined,
          inscricaoEstadual: editInscricaoEstadual.trim() || undefined,
          uf: editUf.trim().toUpperCase(),
          municipio: editMunicipio.trim() || undefined,
          municipioIbge: ibgeLimpo || undefined,
          feriadosMunicipais: feriadosNorm,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.sucesso || !data.empresa) {
        setMensagem({ tipo: 'erro', texto: data.mensagem || 'Falha ao atualizar cadastro da empresa.' });
        return;
      }
      setEditandoEmpresa(false);
      setMensagem({ tipo: 'sucesso', texto: `Cadastro de "${data.empresa.razaoSocial}" atualizado com sucesso.` });
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(data.empresa));
        } catch { /* sem storage */ }
        notificarEmpresaAtivaChanged(data.empresa);
      }
      invalidarClientFetchCache('/api/empresas');
      await carregarEmpresas({ force: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setMensagem({ tipo: 'erro', texto: `Erro ao salvar edição: ${msg}` });
    } finally {
      setSalvandoEdicao(false);
    }
  }, [
    empresaAtiva,
    editRazaoSocial,
    editNomeFantasia,
    editInscricaoEstadual,
    editUf,
    editMunicipio,
    editMunicipioIbge,
    editFeriadosMunicipais,
    carregarEmpresas,
  ]);

  const handleConfirmarExclusaoEmpresa = useCallback(async () => {
    if (!empresaAtiva) return;
    const alvo = empresaAtiva;
    try {
      setExcluindoEmpresa(true);
      setMensagem(null);
      const res = await fetch(`/api/empresas/${encodeURIComponent(alvo.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok || !data.sucesso) {
        setMensagem({ tipo: 'erro', texto: data.mensagem || 'Falha ao excluir empresa.' });
        return;
      }
      const restantes = empresas.filter((e) => e.id !== alvo.id);
      setEmpresas(restantes);
      setConfirmandoExclusao(false);
      setEditandoEmpresa(false);
      const proxima = restantes[0] ?? null;
      empresaAtivaIdRef.current = proxima ? proxima.id : '';
      setEmpresaAtivaId(proxima ? proxima.id : '');
      if (typeof window !== 'undefined') {
        try {
          if (proxima) {
            localStorage.setItem(CHAVE_STORAGE_EMPRESA_ATIVA, JSON.stringify(proxima));
          } else {
            localStorage.removeItem(CHAVE_STORAGE_EMPRESA_ATIVA);
          }
        } catch { /* sem storage */ }
        if (proxima) notificarEmpresaAtivaChanged(proxima);
      }
      setMensagem({ tipo: 'sucesso', texto: `Empresa "${alvo.razaoSocial}" (${formatarCnpj(alvo.cnpj)}) excluída com sucesso.` });
      invalidarClientFetchCache('/api/empresas');
      await carregarEmpresas({ force: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setMensagem({ tipo: 'erro', texto: `Erro ao excluir empresa: ${msg}` });
    } finally {
      setExcluindoEmpresa(false);
    }
  }, [empresaAtiva, empresas, carregarEmpresas]);

  const handleSalvarNovaEmpresa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validarCnpj(formCnpj)) {
      setMensagem({ tipo: 'erro', texto: 'CNPJ inválido. Verifique os dígitos informados.' });
      return;
    }
    if (!formRazaoSocial.trim()) {
      setMensagem({ tipo: 'erro', texto: 'Informe a Razão Social da empresa.' });
      return;
    }

    try {
      setSalvando(true);
      setMensagem(null);

      const cleanCnpj = sanitizarCnpj(formCnpj);
      const metadataReceita =
        dadosReceita && dadosReceita.cnpj === cleanCnpj
          ? {
              situacaoCadastral: dadosReceita.situacaoCadastral,
              porte: dadosReceita.porte,
              naturezaJuridica: dadosReceita.naturezaJuridica,
              endereco: dadosReceita.endereco,
              cnaePrincipal: dadosReceita.cnaePrincipal,
              cnaesSecundarios: dadosReceita.cnaesSecundarios,
              simplesNacional: dadosReceita.simplesNacional,
              regimeTributarioSugerido: dadosReceita.regimeTributarioSugerido,
              fonteReceita: dadosReceita.fonte,
              consultadoEm: dadosReceita.consultadoEm,
            }
          : undefined;

      const payload = {
        cnpj: cleanCnpj,
        razaoSocial: formRazaoSocial.trim(),
        nomeFantasia: formNomeFantasia.trim() || undefined,
        inscricaoEstadual: formInscricaoEstadual.trim() || undefined,
        uf: formUf.toUpperCase(),
        municipioIbge: formMunicipioIbge.trim() || undefined,
        metadata: metadataReceita,
        perfilInicial: {
          regimeTributario: perfilRegime,
          vigenciaInicio: perfilVigenciaInicio,
          vigenciaFim: perfilVigenciaFim.trim() || undefined,
          simplesOptanteHibrido2027:
            perfilRegime === 'SIMPLES_NACIONAL' || perfilRegime === 'SIMPLES_EXCESSO_SUBLIMITE'
              ? formSimplesHibrido2027
              : false,
          aliquotasEfetivas: {
            icmsEfetivo: parseFloat(perfilIcmsEfetivo) || 0,
            pisEfetivo: parseFloat(perfilPisEfetivo) || 0,
            cofinsEfetivo: parseFloat(perfilCofinsEfetivo) || 0,
            faixaSimples: perfilFaixaSimples,
            fatorR: parseFloat(perfilFatorR) || 0,
          },
          beneficiosParana: {
            diferimentoParcialArt28: perfilDiferimentoArt28,
            optanteRotSt: perfilRotSt,
            regimeEspecialSefaPr: perfilRegimeEspecialSefaPr.trim() || undefined,
            reducoesBcAtivas: [],
          },
          reformaTributaria: {
            optanteSplitPayment2026: perfilSplitPayment,
            creditoPresumidoIbsCbs: false,
          },
        },
      };

      const res = await fetch('/api/empresas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.sucesso) {
        setMensagem({ tipo: 'erro', texto: data.mensagem || 'Falha ao salvar empresa.' });
        return;
      }

      setMensagem({ tipo: 'sucesso', texto: `Empresa "${data.empresa.razaoSocial}" cadastrada com sucesso!` });
      // Limpar form
      setFormCnpj('');
      setFormRazaoSocial('');
      setFormNomeFantasia('');
      setFormInscricaoEstadual('');
      setFormSimplesHibrido2027(false);
      setDadosReceita(null);
      setStatusConsultaCnpj('');

      invalidarClientFetchCache('/api/empresas');
      await carregarEmpresas({ force: true });
      if (data.empresa) {
        selecionarEmpresa(data.empresa);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setMensagem({ tipo: 'erro', texto: `Erro de comunicação: ${msg}` });
    } finally {
      setSalvando(false);
    }
  };

  const handleAdicionarPerfil = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empresaAtivaId) return;

    try {
      setSalvando(true);
      setMensagem(null);

      const payload = {
        regimeTributario: perfilRegime,
        vigenciaInicio: perfilVigenciaInicio,
        vigenciaFim: perfilVigenciaFim.trim() || undefined,
        encerrarAnteriorAutomaticamente: perfilEncerrarAnterior,
        simplesOptanteHibrido2027:
          perfilRegime === 'SIMPLES_NACIONAL' || perfilRegime === 'SIMPLES_EXCESSO_SUBLIMITE'
            ? perfilSimplesHibrido2027
            : false,
        aliquotasEfetivas: {
          icmsEfetivo: parseFloat(perfilIcmsEfetivo) || 0,
          pisEfetivo: parseFloat(perfilPisEfetivo) || 0,
          cofinsEfetivo: parseFloat(perfilCofinsEfetivo) || 0,
          faixaSimples: perfilFaixaSimples,
          fatorR: parseFloat(perfilFatorR) || 0,
        },
        beneficiosParana: {
          diferimentoParcialArt28: perfilDiferimentoArt28,
          optanteRotSt: perfilRotSt,
          regimeEspecialSefaPr: perfilRegimeEspecialSefaPr.trim() || undefined,
          reducoesBcAtivas: [],
        },
        reformaTributaria: {
          optanteSplitPayment2026: perfilSplitPayment,
          creditoPresumidoIbsCbs: false,
        },
      };

      const res = await fetch(`/api/empresas/${empresaAtivaId}/perfis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.sucesso) {
        setMensagem({ tipo: 'erro', texto: data.mensagem || 'Falha ao adicionar novo perfil.' });
        return;
      }

      setMensagem({ tipo: 'sucesso', texto: 'Novo perfil tributário adicionado com sucesso!' });
      setPerfilSimplesHibrido2027(false);
      setModalNovoPerfil(false);
      invalidarClientFetchCache('/api/empresas');
      await carregarEmpresas({ force: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setMensagem({ tipo: 'erro', texto: `Erro ao adicionar perfil: ${msg}` });
    } finally {
      setSalvando(false);
    }
  };

  // ==========================================================================
  // RENDERIZAÇÃO
  // ==========================================================================

  const hoje = new Date().toISOString().slice(0, 10);

  return (
    <div className="cadastro-empresas-container" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="st-page-header" style={{ marginBottom: 0 }}>
        <div>
          <div className="st-page-title-row">
            <h2 className="st-page-title">Clientes &amp; Perfis Tributários</h2>
            <span className="st-badge-norma">Multi-Tenant</span>
            <span className="st-badge-norma">Bitemporal PR</span>
            <span className="st-badge-norma">RFB CNPJ</span>
          </div>
          <p className="hint" style={{ margin: '4px 0 0' }}>
            Carteira de contribuintes, consulta oficial na Receita Federal e vigências fiscais segmentadas.
          </p>
        </div>
      </div>

      {/* BARRA DE STATUS DA INFRAESTRUTURA & MULTI-TENANT (PROGRESSIVE SECTION) */}
      <ProgressiveSection
        id="sec-infra-sidecars-db"
        title="Status da Infraestrutura, Multi-Tenant & Sidecars RFB"
        subtitle="Armazenamento relacional PostgreSQL 17 com fallback in-memory e microsserviços RTC"
        minLevel="operacional"
        currentLevel={nivel}
        defaultExpanded={false}
        onDemandTriggerLabel="Exibir Status dos Sidecars RFB e Banco"
        badge={
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              padding: '3px 8px',
              borderRadius: 4,
              background: dbStatus.conectado ? 'var(--accent-emerald-glow)' : 'var(--accent-amber-subtle)',
              color: dbStatus.conectado ? 'var(--ok)' : 'var(--warn)',
              border: `1px solid ${dbStatus.conectado ? 'var(--border-emerald-glow)' : 'rgba(245, 158, 11, 0.35)'}`,
            }}
          >
            DB: {dbStatus.modo}
          </span>
        }
      >
        <section
          className="card-infra-status"
          aria-label="Status dos Serviços e Persistência"
          style={{
            background: 'var(--bg-surface-card)',
            border: '1px solid var(--border-medium)',
            borderRadius: 8,
            padding: '14px 18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginTop: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 20 }}>🏢</span>
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>Portela Contabilidade · Gestão Multi-Tenant</div>
              <div style={{ fontSize: 12, color: 'var(--ink-2)' }}>
                Armazenamento relacional PostgreSQL 17 com fallback in-memory automático
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: '3px 8px',
                borderRadius: 4,
                background: dbStatus.conectado ? 'var(--accent-emerald-glow)' : 'var(--accent-amber-subtle)',
                color: dbStatus.conectado ? 'var(--ok)' : 'var(--warn)',
                border: `1px solid ${dbStatus.conectado ? 'var(--border-emerald-glow)' : 'rgba(245, 158, 11, 0.35)'}`,
              }}
            >
              DB: {dbStatus.modo}
            </span>

            <span
              className="tabular-nums"
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: '3px 8px',
                borderRadius: 4,
                background: sidecarsStatus.simples ? 'var(--accent-emerald-glow)' : 'var(--accent-crimson-subtle)',
                color: sidecarsStatus.simples ? 'var(--ok)' : 'var(--bad)',
                border: `1px solid ${sidecarsStatus.simples ? 'var(--border-emerald-glow)' : 'var(--border-crimson-glow)'}`,
              }}
            >
              Sidecar Simples: {sidecarsStatus.simples ? 'Online (8081)' : 'Offline/Fallback'}
            </span>

            <span
              className="tabular-nums"
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: '3px 8px',
                borderRadius: 4,
                background: sidecarsStatus.regular ? 'var(--accent-emerald-glow)' : 'var(--accent-crimson-subtle)',
                color: sidecarsStatus.regular ? 'var(--ok)' : 'var(--bad)',
                border: `1px solid ${sidecarsStatus.regular ? 'var(--border-emerald-glow)' : 'var(--border-crimson-glow)'}`,
              }}
            >
              Sidecar Regular: {sidecarsStatus.regular ? 'Online (8082)' : 'Offline/Fallback'}
            </span>

            <button
              type="button"
              onClick={() => checarStatusInfra(true)}
              disabled={verificandoSidecars}
              className="st-btn-secondary st-touch-target"
              style={{
                fontSize: 12,
                fontWeight: 600,
                padding: '8px 14px',
                minHeight: '44px',
                borderRadius: 6,
                background: 'var(--bg-surface-subtle)',
                color: 'var(--ink)',
                border: '1px solid var(--border-medium)',
                cursor: verificandoSidecars ? 'wait' : 'pointer',
              }}
            >
              {verificandoSidecars ? 'Verificando...' : 'Verificar Sidecars RFB'}
            </button>
          </div>
        </section>
      </ProgressiveSection>

      {/* FEEDBACK DE MENSAGEM COM ARIA-LIVE */}
      {mensagem && (
        <div
          role="status"
          aria-live="polite"
          style={{
            padding: '12px 16px',
            borderRadius: 6,
            fontSize: 13,
            minHeight: '44px',
            display: 'flex',
            alignItems: 'center',
            background: mensagem.tipo === 'sucesso' ? 'var(--accent-emerald-glow)' : 'var(--accent-crimson-subtle)',
            color: mensagem.tipo === 'sucesso' ? 'var(--ok)' : 'var(--bad)',
            border: `1px solid ${mensagem.tipo === 'sucesso' ? 'var(--border-emerald-glow)' : 'var(--border-crimson-glow)'}`,
          }}
        >
          {mensagem.texto}
        </div>
      )}

      {/* PAINEL PRINCIPAL: SELETOR DE CLIENTE ATIVO E VISUALIZAÇÃO */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 20 }}>
        {/* COLUNA ESQUERDA: LISTA DE EMPRESAS & CADASTRO */}
        <section
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--line)',
            borderRadius: 8,
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Empresas / Clientes ({empresas.length})</h3>
            <button
              type="button"
              onClick={() => carregarEmpresas({ force: true })}
              disabled={carregando}
              style={{
                background: 'transparent',
                border: '1px solid var(--line)',
                color: 'var(--ink)',
                padding: '8px 14px',
                minHeight: '44px',
                borderRadius: 4,
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {carregando ? 'Atualizando...' : '🔄 Atualizar'}
            </button>
          </div>

          {/* LISTA DE EMPRESAS CADASTRADAS */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320, overflowY: 'auto' }}>
            {empresas.length === 0 && !carregando && (
              <div style={{ fontSize: 13, color: 'var(--ink-2)', textAlign: 'center', padding: 20 }}>
                Nenhuma empresa cadastrada no momento. Use o formulário abaixo para adicionar a primeira.
              </div>
            )}

            {empresas.map((emp) => {
              const ativa = emp.id === empresaAtivaId;
              return (
                <div
                  key={emp.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => selecionarEmpresa(emp)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      selecionarEmpresa(emp);
                    }
                  }}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 6,
                    cursor: 'pointer',
                    minHeight: '48px',
                    background: ativa ? 'var(--highlight)' : 'var(--bg-surface-input)',
                    border: `1px solid ${ativa ? 'var(--border-emerald-glow)' : 'var(--border-subtle)'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600, fontSize: 13, color: ativa ? 'var(--ok)' : 'var(--ink)' }}>
                      {emp.razaoSocial}
                    </span>
                    {ativa && (
                      <span
                        style={{
                          fontSize: 10,
                          background: 'var(--portela-brand-cta)',
                          color: 'var(--portela-cta-ink)',
                          padding: '1px 6px',
                          borderRadius: 3,
                          fontWeight: 700,
                        }}
                      >
                        ATIVA
                      </span>
                    )}
                  </div>
                  <div className="tabular-nums" style={{ fontSize: 11, color: 'var(--ink-2)', display: 'flex', gap: 10 }}>
                    <span>CNPJ: {formatarCnpj(emp.cnpj)}</span>
                    <span>UF: {emp.uf}</span>
                    <span>Perfis: {emp.perfis?.length || 0}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <hr style={{ borderColor: 'var(--line)', margin: '4px 0' }} />

          {/* FORMULÁRIO RÁPIDO DE NOVA EMPRESA */}
          <form onSubmit={handleSalvarNovaEmpresa} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h4 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>+ Cadastrar Nova Empresa</h4>

            <div>
              <label htmlFor="formCnpj" style={{ fontSize: 12, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                CNPJ (14 dígitos) *
              </label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'stretch', flexWrap: 'wrap' }}>
                <input
                  id="formCnpj"
                  type="text"
                  className="tabular-nums"
                  value={formCnpj}
                  onChange={(e) => setFormCnpj(e.target.value)}
                  placeholder="00.000.000/0000-00"
                  maxLength={18}
                  required
                  style={{
                    flex: '1 1 170px',
                    minHeight: '44px',
                    padding: '6px 10px',
                    borderRadius: 4,
                    background: 'var(--bg-surface-input)',
                    border: `1px solid ${!cnpjValido ? 'var(--accent-crimson)' : 'var(--border-subtle)'}`,
                    color: 'var(--ink)',
                    fontSize: 13,
                  }}
                />
                <button
                  type="button"
                  onClick={handleConsultarCnpjReceita}
                  disabled={consultandoCnpj || !formCnpj.trim() || !cnpjValido}
                  aria-busy={consultandoCnpj}
                  className="st-touch-target"
                  style={{
                    minHeight: '44px',
                    padding: '8px 14px',
                    borderRadius: 6,
                    border: '1px solid rgba(59, 130, 246, 0.45)',
                    background: consultandoCnpj ? 'var(--bg-surface-subtle)' : 'var(--accent-blue-subtle)',
                    color: 'var(--accent-blue)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: consultandoCnpj ? 'wait' : 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {consultandoCnpj ? 'Consultando RFB...' : '🔍 Consultar Receita Federal (CNPJ)'}
                </button>
              </div>
              {!cnpjValido && formCnpj.length > 0 && (
                <span style={{ fontSize: 11, color: 'var(--bad)', display: 'block', marginTop: 2 }}>
                  Dígitos verificadores do CNPJ inválidos
                </span>
              )}
              <div
                role="status"
                aria-live="polite"
                style={{ fontSize: 11, color: 'var(--accent-blue)', marginTop: statusConsultaCnpj ? 4 : 0, minHeight: statusConsultaCnpj ? '20px' : 0 }}
              >
                {statusConsultaCnpj}
              </div>
            </div>

            {dadosReceita && (
              <div
                style={{
                  background: 'var(--bg-surface-input)',
                  border: '1px solid rgba(59, 130, 246, 0.4)',
                  borderRadius: 6,
                  padding: '10px 12px',
                  fontSize: 11.5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <strong style={{ color: 'var(--accent-blue)' }}>
                    Dados Oficiais Receita Federal ({dadosReceita.fonte.toUpperCase()})
                  </strong>
                  <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 4, background: 'var(--accent-emerald-glow)', color: 'var(--ok)', fontWeight: 700 }}>
                    {dadosReceita.situacaoCadastral}
                  </span>
                </div>
                <div className="tabular-nums">
                  <b>CNAE Principal:</b> {dadosReceita.cnaePrincipal.codigo || '—'} — {dadosReceita.cnaePrincipal.descricao || 'Não informado'}
                </div>
                {dadosReceita.cnaesSecundarios.length > 0 && (
                  <div className="tabular-nums" style={{ color: 'var(--ink-2)' }}>
                    <b>CNAEs Secundários ({dadosReceita.cnaesSecundarios.length}):</b>{' '}
                    {dadosReceita.cnaesSecundarios.slice(0, 3).map((c) => `${c.codigo} (${c.descricao})`).join('; ')}
                    {dadosReceita.cnaesSecundarios.length > 3 ? ` +${dadosReceita.cnaesSecundarios.length - 3}` : ''}
                  </div>
                )}
                <div className="tabular-nums">
                  <b>Endereço:</b> {[
                    dadosReceita.endereco.logradouro,
                    dadosReceita.endereco.numero,
                    dadosReceita.endereco.bairro,
                    `${dadosReceita.endereco.municipio}/${dadosReceita.endereco.uf}`,
                    dadosReceita.endereco.cep ? `CEP ${dadosReceita.endereco.cep}` : '',
                  ].filter(Boolean).join(', ')}
                </div>
                <div style={{ color: 'var(--ink-2)' }}>
                  <b>Natureza Jurídica:</b> {dadosReceita.naturezaJuridica || '—'} · <b>Porte:</b> {dadosReceita.porte || '—'} ·{' '}
                  <b>Regime Sugerido:</b> <span style={{ color: 'var(--ok)', fontWeight: 700 }}>{dadosReceita.regimeTributarioSugerido}</span>{' '}
                  ({dadosReceita.simplesNacional.optanteMei ? 'MEI' : dadosReceita.simplesNacional.optanteSimples ? 'Simples Nacional' : 'Não optante Simples'})
                </div>
              </div>
            )}

            <div>
              <label htmlFor="formRazaoSocial" style={{ fontSize: 12, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                Razão Social *
              </label>
              <input
                id="formRazaoSocial"
                type="text"
                value={formRazaoSocial}
                onChange={(e) => setFormRazaoSocial(e.target.value)}
                placeholder="Ex: Portela & Associados Indústria e Comércio LTDA"
                required
                style={{
                  width: '100%',
                  padding: '6px 10px',
                  borderRadius: 4,
                  background: 'var(--bg)',
                  border: '1px solid var(--line)',
                  color: 'var(--ink)',
                  fontSize: 13,
                }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <label htmlFor="formNomeFantasia" style={{ fontSize: 12, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                  Nome Fantasia
                </label>
                <input
                  id="formNomeFantasia"
                  type="text"
                  value={formNomeFantasia}
                  onChange={(e) => setFormNomeFantasia(e.target.value)}
                  placeholder="Nome Fantasia"
                  style={{
                    width: '100%',
                    padding: '6px 10px',
                    borderRadius: 4,
                    background: 'var(--bg)',
                    border: '1px solid var(--line)',
                    color: 'var(--ink)',
                    fontSize: 13,
                  }}
                />
              </div>

              <div>
                <label htmlFor="formInscricaoEstadual" style={{ fontSize: 12, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                  Inscrição Estadual (IE)
                </label>
                <input
                  id="formInscricaoEstadual"
                  type="text"
                  value={formInscricaoEstadual}
                  onChange={(e) => setFormInscricaoEstadual(e.target.value)}
                  placeholder="Ex: 90123456-78"
                  style={{
                    width: '100%',
                    padding: '6px 10px',
                    borderRadius: 4,
                    background: 'var(--bg)',
                    border: '1px solid var(--line)',
                    color: 'var(--ink)',
                    fontSize: 13,
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '80px 1fr', gap: 8 }}>
              <div>
                <label htmlFor="formUf" style={{ fontSize: 12, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                  UF
                </label>
                <input
                  id="formUf"
                  type="text"
                  value={formUf}
                  onChange={(e) => setFormUf(e.target.value.toUpperCase())}
                  maxLength={2}
                  style={{
                    width: '100%',
                    padding: '6px 10px',
                    borderRadius: 4,
                    background: 'var(--bg)',
                    border: '1px solid var(--line)',
                    color: 'var(--ink)',
                    fontSize: 13,
                  }}
                />
              </div>

              <div>
                <label htmlFor="formMunicipioIbge" style={{ fontSize: 12, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                  Código IBGE Município
                </label>
                <input
                  id="formMunicipioIbge"
                  type="text"
                  className="tabular-nums"
                  value={formMunicipioIbge}
                  onChange={(e) => setFormMunicipioIbge(e.target.value.replace(/\D/g, '').slice(0, 7))}
                  placeholder="4120606 (Prudentópolis)"
                  maxLength={7}
                  style={{
                    width: '100%',
                    padding: '6px 10px',
                    borderRadius: 4,
                    background: 'var(--bg-surface-input)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--ink)',
                    fontSize: 13,
                  }}
                />
                {formMunicipioIbge.length === 7 && buscarNomeMunicipioPrPorIbge(formMunicipioIbge) && (
                  <span style={{ fontSize: 11, color: 'var(--ink-2)', display: 'block', marginTop: 2 }}>
                    {buscarNomeMunicipioPrPorIbge(formMunicipioIbge)}/PR
                  </span>
                )}
              </div>
            </div>

            {deveAlertarIeIsentoPr({
              uf: formUf,
              inscricaoEstadual: formInscricaoEstadual,
              cnaePrincipal: dadosReceita?.cnaePrincipal,
            }) && (
              <div
                role="status"
                aria-live="polite"
                data-testid="alerta-ie-isento-pr-form"
                style={{
                  background: 'var(--accent-amber-subtle)',
                  color: 'var(--warn)',
                  border: '1px solid rgba(245, 158, 11, 0.45)',
                  borderRadius: 6,
                  padding: '8px 12px',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                Atenção (Art. 113 RICMS/PR): contribuinte comercial de ICMS no PR com IE = ISENTO está sujeito a Rejeição SEFAZ 232/805 na emissão de NF-e.
              </div>
            )}

            {(perfilRegime === 'SIMPLES_NACIONAL' || perfilRegime === 'SIMPLES_EXCESSO_SUBLIMITE') && (
              <label
                htmlFor="formSimplesHibrido2027"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  cursor: 'pointer',
                  minHeight: '44px',
                  fontSize: 12,
                  color: 'var(--ink)',
                  padding: '4px 8px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-surface-input)',
                }}
              >
                <input
                  id="formSimplesHibrido2027"
                  type="checkbox"
                  checked={formSimplesHibrido2027}
                  onChange={(e) => setFormSimplesHibrido2027(e.target.checked)}
                />
                <span>Simples Híbrido 2027 (IBS/CBS por fora)</span>
              </label>
            )}

            <button
              type="submit"
              disabled={salvando || (formCnpj.length > 0 && !cnpjValido)}
              className="btn st-touch-target"
              style={{
                marginTop: 6,
                background: 'var(--portela-brand-cta)',
                color: 'var(--portela-cta-ink)',
                border: '1px solid var(--portela-brand-cta)',
                padding: '8px 14px',
                minHeight: '44px',
                borderRadius: 6,
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: 13,
              }}
            >
              {salvando ? 'Salvando...' : 'Salvar Empresa e Perfil'}
            </button>
          </form>
        </section>

        {/* COLUNA DIREITA: DETALHES DA EMPRESA ATIVA & PERFIS BITEMPORAIS */}
        <section
          style={{
            background: 'var(--bg-surface-card)',
            border: '1px solid var(--border-medium)',
            borderRadius: 8,
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {empresaAtiva ? (() => {
            const meta = (empresaAtiva.metadata as Record<string, any> | null) || null;
            const end = meta?.endereco as Record<string, any> | undefined;
            const cnaeP = meta?.cnaePrincipal as { codigo?: string; descricao?: string } | undefined;
            const cnaesSec = Array.isArray(meta?.cnaesSecundarios) ? meta.cnaesSecundarios as Array<{ codigo?: string; descricao?: string }> : [];
            const simples = meta?.simplesNacional as Record<string, any> | undefined;

            return (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{empresaAtiva.razaoSocial}</h3>
                  <div className="tabular-nums" style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 2 }}>
                    CNPJ: <b>{formatarCnpj(empresaAtiva.cnpj)}</b> · UF: <b>{empresaAtiva.uf}</b> · IE:{' '}
                    <b>{empresaAtiva.inscricaoEstadual || 'Isento / Não inf.'}</b>
                    {empresaAtiva.municipioIbge ? <> · IBGE: <b>{empresaAtiva.municipioIbge}</b></> : null}
                  </div>
                  {Boolean(cnaeP) && (
                    <div className="tabular-nums" style={{ fontSize: 11.5, color: 'var(--ink-2)', marginTop: 4 }}>
                      CNAE: <b>{cnaeP?.codigo || '—'}</b> — {cnaeP?.descricao || 'Não informado'}
                      {meta?.situacaoCadastral ? ` · Situação: ${meta.situacaoCadastral}` : ''}
                    </div>
                  )}
                </div>

                <div className="st-emp-header-actions">
                  <button
                    type="button"
                    data-testid="btn-editar-empresa"
                    onClick={() => (editandoEmpresa ? setEditandoEmpresa(false) : handleAbrirEdicaoEmpresa())}
                    className="st-btn-secondary st-touch-target"
                    style={{ padding: '8px 14px', minHeight: '44px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                  >
                    {editandoEmpresa ? 'Cancelar Edição' : 'Editar Cadastro'}
                  </button>
                  <button
                    type="button"
                    data-testid="btn-excluir-empresa"
                    onClick={() => {
                      setEditandoEmpresa(false);
                      setConfirmandoExclusao((v) => !v);
                    }}
                    className="st-emp-danger-btn st-touch-target"
                  >
                    Excluir Empresa
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalNovoPerfil(!modalNovoPerfil)}
                    className={modalNovoPerfil ? 'st-btn-secondary st-touch-target' : 'btn st-touch-target'}
                    style={{
                      padding: '8px 14px',
                      minHeight: '44px',
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {modalNovoPerfil ? 'Cancelar Perfil' : '+ Nova Vigência / Perfil'}
                  </button>
                </div>
              </div>

              {confirmandoExclusao && (
                <div
                  role="alert"
                  data-testid="confirmacao-exclusao-empresa"
                  className="st-emp-delete-box"
                >
                  <div>
                    <strong>Confirmar exclusão permanente?</strong>
                    <p className="st-emp-delete-text">
                      Você está prestes a excluir <b>{empresaAtiva.razaoSocial}</b> (CNPJ:{' '}
                      <span className="tabular-nums">{formatarCnpj(empresaAtiva.cnpj)}</span>) e eventual Certificado A1 vinculado no cofre.
                    </p>
                  </div>
                  <div className="st-emp-delete-actions">
                    <button
                      type="button"
                      data-testid="btn-confirmar-exclusao-empresa"
                      disabled={excluindoEmpresa}
                      onClick={() => void handleConfirmarExclusaoEmpresa()}
                      className="st-emp-danger-solid st-touch-target"
                    >
                      {excluindoEmpresa ? 'Excluindo...' : 'Confirmar Exclusão'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmandoExclusao(false)}
                      className="st-btn-secondary st-touch-target"
                      style={{ minHeight: '44px', padding: '8px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}

              {editandoEmpresa && (() => {
                const ieValidaInfo =
                  editUf.trim().toUpperCase() === 'PR' && editInscricaoEstadual.trim()
                    ? validarIeParana(editInscricaoEstadual)
                    : null;
                return (
                  <form
                    onSubmit={(e) => void handleSalvarEdicaoEmpresa(e)}
                    className="st-emp-edit-form"
                    data-testid="form-editar-empresa"
                    aria-label="Editar cadastro da empresa ativa"
                  >
                    <div className="st-emp-edit-head">
                      <strong>Editar Cadastro — {formatarCnpj(empresaAtiva.cnpj)}</strong>
                      <button
                        type="button"
                        disabled={consultandoCnpjEdicao}
                        onClick={() => void handleAtualizarCnpjEdicaoReceita()}
                        className="st-btn-secondary st-touch-target"
                        style={{ minHeight: '44px', padding: '6px 12px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                      >
                        {consultandoCnpjEdicao ? 'Consultando...' : 'Atualizar Dados via Receita Federal (CNPJ)'}
                      </button>
                    </div>
                    <div className="st-emp-edit-grid">
                      <div>
                        <label htmlFor="edit-emp-razao" className="st-cert-label">Razão Social *</label>
                        <input id="edit-emp-razao" type="text" required value={editRazaoSocial} onChange={(e) => setEditRazaoSocial(e.target.value)} className="st-cert-input" />
                      </div>
                      <div>
                        <label htmlFor="edit-emp-fantasia" className="st-cert-label">Nome Fantasia</label>
                        <input id="edit-emp-fantasia" type="text" value={editNomeFantasia} onChange={(e) => setEditNomeFantasia(e.target.value)} className="st-cert-input" />
                      </div>
                      <div>
                        <label htmlFor="edit-emp-ie" className="st-cert-label">IE / CAD/ICMS</label>
                        <input
                          id="edit-emp-ie"
                          type="text"
                          value={editInscricaoEstadual}
                          onChange={(e) => setEditInscricaoEstadual(e.target.value)}
                          aria-describedby={ieValidaInfo ? 'edit-emp-ie-hint' : undefined}
                          className="st-cert-input tabular-nums"
                        />
                        {ieValidaInfo && (
                          <span id="edit-emp-ie-hint" className={`st-emp-ie-hint ${ieValidaInfo.valida ? 'is-ok' : 'is-warn'}`}>
                            {ieValidaInfo.valida
                              ? ieValidaInfo.padraoAtual90
                                ? 'CAD/ICMS-PR válido (padrão 90).'
                                : ieValidaInfo.mensagem || 'DV válido (formato legado).'
                              : ieValidaInfo.mensagem || 'CAD/ICMS-PR inválido.'}
                          </span>
                        )}
                      </div>
                      <div>
                        <label htmlFor="edit-emp-uf" className="st-cert-label">UF</label>
                        <input id="edit-emp-uf" type="text" maxLength={2} value={editUf} onChange={(e) => setEditUf(e.target.value.toUpperCase())} className="st-cert-input" />
                      </div>
                      <div>
                        <label htmlFor="edit-emp-mun" className="st-cert-label">Município</label>
                        <input id="edit-emp-mun" type="text" value={editMunicipio} onChange={(e) => setEditMunicipio(e.target.value)} className="st-cert-input" />
                      </div>
                      <div>
                        <label htmlFor="edit-emp-ibge" className="st-cert-label">Código IBGE (7 dígitos)</label>
                        <input id="edit-emp-ibge" type="text" maxLength={7} value={editMunicipioIbge} onChange={(e) => setEditMunicipioIbge(e.target.value.replace(/\D/g, '').slice(0, 7))} className="st-cert-input tabular-nums" />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label htmlFor="edit-emp-feriados" className="st-cert-label">Feriados Municipais (DD/MM separados por vírgula)</label>
                        <input id="edit-emp-feriados" type="text" placeholder="Ex.: 12/08, 08/09" value={editFeriadosMunicipais} onChange={(e) => setEditFeriadosMunicipais(e.target.value)} className="st-cert-input tabular-nums" />
                      </div>
                    </div>
                    <div className="st-cert-actions">
                      <button type="submit" disabled={salvandoEdicao} data-testid="btn-salvar-edicao-empresa" className="btn st-touch-target" style={{ minHeight: '44px', padding: '8px 16px', borderRadius: 6, fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>
                        {salvandoEdicao ? 'Salvando...' : 'Salvar Alterações'}
                      </button>
                      <button type="button" onClick={() => setEditandoEmpresa(false)} className="st-btn-secondary st-touch-target" style={{ minHeight: '44px', padding: '8px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                        Cancelar
                      </button>
                    </div>
                  </form>
                );
              })()}

              <EmpresaCertificadoA1Card
                empresaId={empresaAtiva.id}
                empresaCnpj={empresaAtiva.cnpj}
              />

              {deveAlertarIeIsentoPr({
                uf: empresaAtiva.uf,
                inscricaoEstadual: empresaAtiva.inscricaoEstadual,
                cnaePrincipal:
                  cnaeP ??
                  (empresaAtiva as { cnaePrincipal?: string | { codigo?: string; descricao?: string } | null }).cnaePrincipal,
              }) && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="alerta-ie-isento-pr"
                  style={{
                    background: 'var(--accent-amber-subtle)',
                    color: 'var(--warn)',
                    border: '1px solid rgba(245, 158, 11, 0.45)',
                    borderRadius: 6,
                    padding: '8px 12px',
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  Atenção (Art. 113 RICMS/PR): contribuinte comercial de ICMS no PR com IE = ISENTO está sujeito a Rejeição SEFAZ 232/805 na emissão de NF-e.
                </div>
              )}

              {meta && (
                <div
                  style={{
                    background: 'var(--bg-surface-subtle)',
                    border: '1px solid var(--border-medium)',
                    borderRadius: 8,
                    padding: '10px 12px',
                    fontSize: 11.5,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <strong style={{ color: 'var(--accent-blue)' }}>
                      Ficha Cadastral RFB {meta.fonteReceita ? `(${String(meta.fonteReceita).toUpperCase()})` : ''}
                    </strong>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      {meta.situacaoCadastral && (
                        <span
                          className="badge"
                          style={{
                            background: String(meta.situacaoCadastral).toUpperCase().includes('ATIVA')
                              ? 'var(--accent-emerald-glow)'
                              : 'var(--accent-amber-subtle)',
                            color: String(meta.situacaoCadastral).toUpperCase().includes('ATIVA')
                              ? 'var(--ok)'
                              : 'var(--warn)',
                            fontSize: 10,
                          }}
                        >
                          {meta.situacaoCadastral}
                        </span>
                      )}
                      {meta.consultadoEm && (
                        <span className="tabular-nums" style={{ fontSize: 10.5, color: 'var(--ink-2)' }}>
                          Consultado em {new Date(meta.consultadoEm).toLocaleDateString('pt-BR')}
                        </span>
                      )}
                    </div>
                  </div>

                  <div style={{ color: 'var(--ink-2)', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                    {meta.porte && <span><b>Porte:</b> {meta.porte}</span>}
                    {meta.naturezaJuridica && <span><b>Natureza Jurídica:</b> {meta.naturezaJuridica}</span>}
                    {meta.regimeTributarioSugerido && (
                      <span>
                        <b>Regime Sugerido:</b>{' '}
                        <span style={{ color: 'var(--ok)', fontWeight: 700 }}>{meta.regimeTributarioSugerido}</span>
                      </span>
                    )}
                  </div>

                  {end && (
                    <div className="tabular-nums" style={{ color: 'var(--ink-2)' }}>
                      <b>Endereço:</b>{' '}
                      {[
                        end.logradouro,
                        end.numero,
                        end.complemento,
                        end.bairro,
                        end.municipio && end.uf ? `${end.municipio}/${end.uf}` : end.uf,
                        end.cep ? `CEP ${end.cep}` : '',
                        end.municipioIbge ? `IBGE ${end.municipioIbge}` : '',
                      ].filter(Boolean).join(', ') || 'Não informado'}
                    </div>
                  )}

                  {simples && (
                    <div className="tabular-nums" style={{ color: 'var(--ink-2)' }}>
                      <b>Simples / MEI:</b>{' '}
                      {simples.optanteMei
                        ? 'Optante MEI'
                        : simples.optanteSimples
                        ? 'Optante Simples Nacional'
                        : 'Não optante Simples'}
                      {simples.dataOpcaoSimples ? ` · Opção Simples: ${simples.dataOpcaoSimples}` : ''}
                      {simples.dataExclusaoSimples ? ` · Exclusão Simples: ${simples.dataExclusaoSimples}` : ''}
                      {simples.dataOpcaoMei ? ` · Opção MEI: ${simples.dataOpcaoMei}` : ''}
                      {simples.dataExclusaoMei ? ` · Exclusão MEI: ${simples.dataExclusaoMei}` : ''}
                    </div>
                  )}

                  {cnaesSec.length > 0 && (
                    <div className="tabular-nums" style={{ color: 'var(--ink-2)' }}>
                      <b>CNAEs Secundários ({cnaesSec.length}):</b>{' '}
                      {cnaesSec.slice(0, 3).map((c) => `${c.codigo || '—'} (${c.descricao || '—'})`).join('; ')}
                      {cnaesSec.length > 3 ? ` +${cnaesSec.length - 3}` : ''}
                    </div>
                  )}
                </div>
              )}

              {/* SEÇÃO RECOLHÍVEL POLÍTICA DE RISCO v4 (MOTOR TRIVALENTE) */}
              <div
                data-testid="secao-politica-risco-v4"
                style={{
                  background: 'var(--bg-surface-subtle)',
                  border: '1px solid var(--border-medium)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong style={{ fontSize: 13 }}>Política de Risco v4 (Motor Trivalente)</strong>
                    <div style={{ fontSize: 11, color: 'var(--ink-2)' }}>
                      Governança por cliente: provisória regular, aprovação de benefício e responsável CRC padrão.
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="btn-toggle-politica-risco-v4"
                    aria-expanded={politicaV4Aberta}
                    onClick={() => setPoliticaV4Aberta((prev) => !prev)}
                    className="st-btn-secondary st-touch-target"
                    style={{
                      minHeight: '44px',
                      padding: '8px 14px',
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {politicaV4Aberta ? 'Ocultar Política v4' : 'Configurar Política de Risco v4'}
                  </button>
                </div>

                {politicaV4Aberta && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                    {carregandoPoliticaV4 && (
                      <div style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>
                        Carregando política v4 do cliente...
                      </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, fontSize: 12 }}>
                      <label htmlFor="v4PermiteProvisoria" style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: '44px', cursor: 'pointer' }}>
                        <input
                          id="v4PermiteProvisoria"
                          type="checkbox"
                          checked={politicaV4.permiteProvisoriaRegular}
                          onChange={(e) =>
                            setPoliticaV4((p) => ({ ...p, permiteProvisoriaRegular: e.target.checked }))
                          }
                        />
                        <span>Permite saída PROVISORIA_REGULAR (tributação integral sob risco)</span>
                      </label>

                      <label htmlFor="v4ExigeAprovacaoBeneficio" style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: '44px', cursor: 'pointer' }}>
                        <input
                          id="v4ExigeAprovacaoBeneficio"
                          type="checkbox"
                          checked={politicaV4.exigeAprovacaoBeneficio}
                          onChange={(e) =>
                            setPoliticaV4((p) => ({ ...p, exigeAprovacaoBeneficio: e.target.checked }))
                          }
                        />
                        <span>Exige aprovação profissional em benefício/redução</span>
                      </label>

                      <label htmlFor="v4MakerCheckerEstrito" style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: '44px', cursor: 'pointer' }}>
                        <input
                          id="v4MakerCheckerEstrito"
                          type="checkbox"
                          checked={politicaV4.makerCheckerEstrito}
                          onChange={(e) =>
                            setPoliticaV4((p) => ({ ...p, makerCheckerEstrito: e.target.checked }))
                          }
                        />
                        <span>Maker-Checker estrito (proponente != aprovador)</span>
                      </label>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 8 }}>
                      <div>
                        <label htmlFor="v4ResponsavelTecnico" style={{ fontSize: 11, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                          Responsável Técnico Padrão
                        </label>
                        <input
                          id="v4ResponsavelTecnico"
                          type="text"
                          value={politicaV4.responsavelTecnicoPadrao}
                          onChange={(e) =>
                            setPoliticaV4((p) => ({ ...p, responsavelTecnicoPadrao: e.target.value }))
                          }
                          placeholder="Ex: Contador Portela"
                          style={{
                            width: '100%',
                            minHeight: '44px',
                            padding: '6px 10px',
                            borderRadius: 4,
                            background: 'var(--bg-surface-input)',
                            border: '1px solid var(--border-subtle)',
                            color: 'var(--ink)',
                            fontSize: 12,
                          }}
                        />
                      </div>

                      <div>
                        <label htmlFor="v4CrcPadrao" style={{ fontSize: 11, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                          CRC Padrão
                        </label>
                        <input
                          id="v4CrcPadrao"
                          type="text"
                          className="tabular-nums"
                          value={politicaV4.crcPadrao}
                          onChange={(e) =>
                            setPoliticaV4((p) => ({ ...p, crcPadrao: e.target.value }))
                          }
                          placeholder="Ex: CRC-PR 000000/O-0"
                          style={{
                            width: '100%',
                            minHeight: '44px',
                            padding: '6px 10px',
                            borderRadius: 4,
                            background: 'var(--bg-surface-input)',
                            border: '1px solid var(--border-subtle)',
                            color: 'var(--ink)',
                            fontSize: 12,
                          }}
                        />
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        data-testid="btn-salvar-politica-risco-v4"
                        disabled={salvandoPoliticaV4}
                        onClick={() => void handleSalvarPoliticaV4()}
                        className="btn st-touch-target"
                        style={{
                          minHeight: '44px',
                          padding: '8px 14px',
                          borderRadius: 6,
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: salvandoPoliticaV4 ? 'wait' : 'pointer',
                        }}
                      >
                        {salvandoPoliticaV4 ? 'Salvando Política v4...' : 'Salvar Política de Risco v4'}
                      </button>

                      {feedbackPoliticaV4 && (
                        <div
                          role="status"
                          aria-live="polite"
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: feedbackPoliticaV4.tipo === 'sucesso' ? 'var(--ok)' : 'var(--bad)',
                          }}
                        >
                          {feedbackPoliticaV4.texto}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* FORMULÁRIO DE NOVO PERFIL / ATUALIZAÇÃO BITEMPORAL */}
              {modalNovoPerfil && (
                <form
                  onSubmit={handleAdicionarPerfil}
                  style={{
                    background: 'var(--bg-surface-subtle)',
                    border: '1px solid rgba(59, 130, 246, 0.4)',
                    borderRadius: 6,
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                  }}
                >
                  <h4 style={{ margin: 0, fontSize: 14, color: 'var(--accent-blue)', fontWeight: 600 }}>
                    Cadastrar Nova Vigência Tributária (Bitemporal)
                  </h4>

                  <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: 8 }}>
                    <div>
                      <label htmlFor="perfilRegime" style={{ fontSize: 11, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                        Regime Tributário *
                      </label>
                      <select
                        id="perfilRegime"
                        value={perfilRegime}
                        onChange={(e) => setPerfilRegime(e.target.value as RegimeTributario)}
                        style={{
                          width: '100%',
                          padding: '6px 8px',
                          borderRadius: 4,
                          background: 'var(--bg-surface-input)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--ink)',
                          fontSize: 12,
                        }}
                      >
                        <option value="SIMPLES_NACIONAL">Simples Nacional</option>
                        <option value="SIMPLES_EXCESSO_SUBLIMITE">Simples (Excesso Sublimite)</option>
                        <option value="LUCRO_PRESUMIDO">Lucro Presumido</option>
                        <option value="LUCRO_REAL">Lucro Real</option>
                        <option value="MEI">Microempreendedor Individual (MEI)</option>
                      </select>
                    </div>

                    <div>
                      <label htmlFor="perfilVigenciaInicio" style={{ fontSize: 11, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                        Início da Vigência *
                      </label>
                      <input
                        id="perfilVigenciaInicio"
                        type="date"
                        className="tabular-nums"
                        value={perfilVigenciaInicio}
                        onChange={(e) => setPerfilVigenciaInicio(e.target.value)}
                        required
                        style={{
                          width: '100%',
                          padding: '6px 8px',
                          borderRadius: 4,
                          background: 'var(--bg-surface-input)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--ink)',
                          fontSize: 12,
                        }}
                      />
                    </div>

                    <div>
                      <label htmlFor="perfilVigenciaFim" style={{ fontSize: 11, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                        Fim (ou indeterminado)
                      </label>
                      <input
                        id="perfilVigenciaFim"
                        type="date"
                        className="tabular-nums"
                        value={perfilVigenciaFim}
                        onChange={(e) => setPerfilVigenciaFim(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '6px 8px',
                          borderRadius: 4,
                          background: 'var(--bg-surface-input)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--ink)',
                          fontSize: 12,
                        }}
                      />
                    </div>
                  </div>

                  {(perfilRegime === 'SIMPLES_NACIONAL' || perfilRegime === 'SIMPLES_EXCESSO_SUBLIMITE') && (
                    <label
                      htmlFor="perfilSimplesHibrido2027"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        cursor: 'pointer',
                        minHeight: '44px',
                        fontSize: 12,
                        color: 'var(--ink)',
                        padding: '4px 8px',
                        borderRadius: 6,
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-surface-input)',
                      }}
                    >
                      <input
                        id="perfilSimplesHibrido2027"
                        type="checkbox"
                        checked={perfilSimplesHibrido2027}
                        onChange={(e) => setPerfilSimplesHibrido2027(e.target.checked)}
                      />
                      <span>Simples Híbrido 2027 (IBS/CBS por fora)</span>
                    </label>
                  )}

                  <div style={{ marginTop: 6, marginBottom: 6 }}>
                    <ProgressiveSection
                      id="sec-perfil-avancado"
                      title="Parâmetros Avançados & Reforma Tributária 2027"
                      subtitle="Alíquotas efetivas, histórico de sublimites, certificados, ROT-ST e Split Payment"
                      minLevel="senior"
                      currentLevel={nivel}
                      defaultExpanded={false}
                      onDemandTriggerLabel="Configurar Parâmetros Avançados (Sublimites / Certificados / ROT-ST / Split Payment)"
                      badge={<span className="badge amber" style={{ fontSize: '10px' }}>Nível Sênior</span>}
                    >
                      <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 12 }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                          <div>
                            <label htmlFor="perfilIcmsEfetivo" style={{ fontSize: 11, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                              ICMS Efetivo (%)
                            </label>
                            <input
                              id="perfilIcmsEfetivo"
                              type="number"
                              step="0.01"
                              className="tabular-nums"
                              value={perfilIcmsEfetivo}
                              onChange={(e) => setPerfilIcmsEfetivo(e.target.value)}
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: 4,
                                background: 'var(--bg-surface-input)',
                                border: '1px solid var(--border-subtle)',
                                color: 'var(--ink)',
                                fontSize: 12,
                              }}
                            />
                          </div>

                          <div>
                            <label htmlFor="perfilPisEfetivo" style={{ fontSize: 11, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                              PIS Efetivo (%)
                            </label>
                            <input
                              id="perfilPisEfetivo"
                              type="number"
                              step="0.01"
                              className="tabular-nums"
                              value={perfilPisEfetivo}
                              onChange={(e) => setPerfilPisEfetivo(e.target.value)}
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: 4,
                                background: 'var(--bg-surface-input)',
                                border: '1px solid var(--border-subtle)',
                                color: 'var(--ink)',
                                fontSize: 12,
                              }}
                            />
                          </div>

                          <div>
                            <label htmlFor="perfilCofinsEfetivo" style={{ fontSize: 11, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                              COFINS Efetivo (%)
                            </label>
                            <input
                              id="perfilCofinsEfetivo"
                              type="number"
                              step="0.01"
                              className="tabular-nums"
                              value={perfilCofinsEfetivo}
                              onChange={(e) => setPerfilCofinsEfetivo(e.target.value)}
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: 4,
                                background: 'var(--bg-surface-input)',
                                border: '1px solid var(--border-subtle)',
                                color: 'var(--ink)',
                                fontSize: 12,
                              }}
                            />
                          </div>

                          <div>
                            <label htmlFor="perfilFaixaSimples" style={{ fontSize: 11, color: 'var(--ink-2)', display: 'block', marginBottom: 2 }}>
                              Faixa Simples (1-6)
                            </label>
                            <input
                              id="perfilFaixaSimples"
                              type="number"
                              min={1}
                              max={6}
                              className="tabular-nums"
                              value={perfilFaixaSimples}
                              onChange={(e) => setPerfilFaixaSimples(parseInt(e.target.value, 10) || 1)}
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: 4,
                                background: 'var(--bg-surface-input)',
                                border: '1px solid var(--border-subtle)',
                                color: 'var(--ink)',
                                fontSize: 12,
                              }}
                            />
                          </div>
                        </div>

                        {/* TOGGLES ESPECÍFICOS: PARANÁ E REFORMA TRIBUTÁRIA */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', minHeight: '44px' }}>
                            <input
                              type="checkbox"
                              checked={perfilDiferimentoArt28}
                              onChange={(e) => setPerfilDiferimentoArt28(e.target.checked)}
                            />
                            <span>Diferimento Parcial Art. 28 Anexo VIII PR</span>
                          </label>

                          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', minHeight: '44px' }}>
                            <input
                              type="checkbox"
                              checked={perfilRotSt}
                              onChange={(e) => setPerfilRotSt(e.target.checked)}
                            />
                            <span>Optante ROT-ST Paraná (Dispensa Ajuste ST)</span>
                          </label>

                          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', minHeight: '44px' }}>
                            <input
                              type="checkbox"
                              checked={perfilSplitPayment}
                              onChange={(e) => setPerfilSplitPayment(e.target.checked)}
                            />
                            <span>Split Payment Ativo (2026+)</span>
                          </label>
                        </div>
                      </div>
                    </ProgressiveSection>
                  </div>

                  <label htmlFor="encerrarAnterior" style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: '44px', cursor: 'pointer', fontSize: 12, color: 'var(--ink)' }}>
                    <input
                      id="encerrarAnterior"
                      type="checkbox"
                      checked={perfilEncerrarAnterior}
                      onChange={(e) => setPerfilEncerrarAnterior(e.target.checked)}
                    />
                    <span>Encerrar vigência do perfil anterior automaticamente no dia anterior ao novo início</span>
                  </label>

                  <button
                    type="submit"
                    disabled={salvando}
                    className="btn st-touch-target"
                    style={{
                      background: 'var(--portela-brand-cta)',
                      color: 'var(--portela-cta-ink)',
                      border: '1px solid var(--portela-brand-cta)',
                      padding: '8px 14px',
                      minHeight: '44px',
                      borderRadius: 6,
                      cursor: 'pointer',
                      fontWeight: 700,
                      fontSize: 12,
                    }}
                  >
                    {salvando ? 'Registrando...' : 'Gravar Perfil Bitemporal'}
                  </button>
                </form>
              )}

              {/* TIMELINE DE PERFIS VIGENTES */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h4 className="tabular-nums" style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
                  Linha do Tempo de Perfis Tributários ({empresaAtiva.perfis?.length || 0})
                </h4>

                {(!empresaAtiva.perfis || empresaAtiva.perfis.length === 0) && (
                  <div style={{ fontSize: 12, color: 'var(--ink-2)', padding: 10 }}>
                    Nenhum perfil cadastrado para esta empresa. Adicione um perfil acima.
                  </div>
                )}

                {empresaAtiva.perfis?.map((p) => {
                  const vigenteHoje = p.vigenciaInicio <= hoje && (!p.vigenciaFim || p.vigenciaFim >= hoje);
                  const futuro = p.vigenciaInicio > hoje;
                  const expirado = Boolean(p.vigenciaFim && p.vigenciaFim < hoje);

                  let statusBadge = { bg: 'var(--accent-emerald-glow)', cor: 'var(--ok)', border: 'var(--border-emerald-glow)', texto: 'VIGENTE HOJE' };
                  if (futuro) {
                    statusBadge = { bg: 'var(--accent-blue-subtle)', cor: 'var(--accent-blue)', border: 'rgba(59, 130, 246, 0.35)', texto: 'FUTURO' };
                  } else if (expirado) {
                    statusBadge = { bg: 'var(--bg-surface-subtle)', cor: 'var(--ink-2)', border: 'var(--border-medium)', texto: 'ENCERRADO' };
                  }

                  return (
                    <div
                      key={p.id}
                      style={{
                        padding: '12px 14px',
                        borderRadius: 6,
                        background: 'var(--bg-surface-input)',
                        border: `1px solid ${vigenteHoje ? 'var(--border-emerald-glow)' : 'var(--border-subtle)'}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontWeight: 700, fontSize: 13 }}>{p.regimeTributario}</span>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              background: statusBadge.bg,
                              color: statusBadge.cor,
                              border: `1px solid ${statusBadge.border}`,
                              padding: '2px 6px',
                              borderRadius: 4,
                            }}
                          >
                            {statusBadge.texto}
                          </span>
                        </div>
                        <span className="tabular-nums" style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--ink-2)' }}>
                          Vigência: {p.vigenciaInicio} até {p.vigenciaFim || 'indeterminada'}
                        </span>
                      </div>

                      <div className="tabular-nums" style={{ display: 'flex', gap: 14, fontSize: 11, color: 'var(--ink-2)', flexWrap: 'wrap' }}>
                        <span>ICMS Efetivo: <b>{p.aliquotasEfetivas?.icmsEfetivo ?? 'N/A'}%</b></span>
                        <span>PIS Efetivo: <b>{p.aliquotasEfetivas?.pisEfetivo ?? 'N/A'}%</b></span>
                        <span>COFINS Efetivo: <b>{p.aliquotasEfetivas?.cofinsEfetivo ?? 'N/A'}%</b></span>
                        <span>Faixa: <b>{p.aliquotasEfetivas?.faixaSimples ?? 'N/A'}</b></span>
                      </div>

                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                        {p.simplesOptanteHibrido2027 && (
                          <span className="tabular-nums" style={{ fontSize: 10, background: 'var(--accent-blue-subtle)', color: 'var(--accent-blue)', border: '1px solid rgba(59, 130, 246, 0.35)', padding: '1px 6px', borderRadius: 3 }}>
                            ⚡ Simples Híbrido 2027
                          </span>
                        )}
                        {p.beneficiosParana?.diferimentoParcialArt28 && (
                          <span style={{ fontSize: 10, background: 'var(--accent-emerald-glow)', color: 'var(--ok)', border: '1px solid var(--border-emerald-glow)', padding: '1px 6px', borderRadius: 3 }}>
                            ✓ Art. 28 RICMS/PR
                          </span>
                        )}
                        {p.beneficiosParana?.optanteRotSt && (
                          <span style={{ fontSize: 10, background: 'var(--accent-blue-subtle)', color: 'var(--accent-blue)', border: '1px solid rgba(59, 130, 246, 0.35)', padding: '1px 6px', borderRadius: 3 }}>
                            ✓ ROT-ST Ativo
                          </span>
                        )}
                        {p.reformaTributaria?.optanteSplitPayment2026 && (
                          <span style={{ fontSize: 10, background: 'var(--accent-amber-subtle)', color: 'var(--warn)', border: '1px solid rgba(245, 158, 11, 0.35)', padding: '1px 6px', borderRadius: 3 }}>
                            ✓ Split Payment
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
            );
          })() : (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--ink-2)', fontSize: 14 }}>
              👈 Selecione uma empresa na lista ao lado para inspecionar seus perfis ou cadastrar um novo cliente.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
