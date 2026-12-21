'use client';

import { useEffect, useState, useCallback, useRef, useMemo, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import dynamic from 'next/dynamic';
import { useEmpresaAtiva } from '@/lib/hooks/useEmpresaAtiva';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import NivelOperacionalSwitcher from '@/components/ui/NivelOperacionalSwitcher';
import ErrorBoundary from '@/components/ui/ErrorBoundary';
import {
  fetchJsonDeduplicado,
  invalidarClientFetchCache,
} from '@/lib/client-fetch-cache';
import type { PrecificacaoItemInput, ParametrizacaoItemInput } from '@/lib/extrator-nfe-types';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import type { SubAbaLegislacaoRegras } from '@/components/LegislacaoRegrasHub';

const CadastroEmpresas = dynamic(() => import('@/components/CadastroEmpresas'), { ssr: false });
const Lote = dynamic(() => import('@/components/Lote'), { ssr: false });
const Parametrizar = dynamic(() => import('@/components/Parametrizar'), { ssr: false });
const AuditoriaEntrada = dynamic(() => import('@/components/AuditoriaEntrada'), { ssr: false });
const Precificar = dynamic(() => import('@/components/Precificar'), { ssr: false });
const ClassificarConsultarHub = dynamic(() => import('@/components/ClassificarConsultarHub'), { ssr: false });
const ApuracaoAssistidaRfb = dynamic(() => import('@/components/ApuracaoAssistidaRfb'), { ssr: false });
const CreditoEstoqueCbs = dynamic(() => import('@/components/CreditoEstoqueCbs'), { ssr: false });
const LegislacaoRegrasHub = dynamic(() => import('@/components/LegislacaoRegrasHub'), { ssr: false });

const TABS = [
  { id: 'clientes', codigo: '00', shortNome: 'Clientes & Perfis', nome: '0 · Clientes & Perfis Tributários', hint: 'gestão de empresas, CNPJs, perfis tributários bitemporais e status dos sidecars' },
  { id: 'auditoria', codigo: '01', shortNome: 'Auditoria (Entrada)', nome: '1 · Auditoria (Entrada)', hint: 'upload de NF-e/CT-e/NFS-e para análise fiscal, De-Para e extração de parâmetros' },
  { id: 'lote', codigo: '02', shortNome: 'Auditar em Lote (CSV)', nome: '2 · Auditar em Lote (CSV)', hint: 'centenas de itens de uma vez, com triagem por confiança' },
  { id: 'precificar', codigo: '03', shortNome: 'Precificação & Margens', nome: '3 · Precificação & Margens', hint: 'composição de custo real CPC 16, alíquotas nos 4 regimes e formação de preço' },
  { id: 'parametrizar', codigo: '04', shortNome: 'Parametrização de ERP', nome: '4 · Parametrização de ERP', hint: 'cadastro + cenário → códigos e maqueta de XML da NF-e/NFS-e' },
  { id: 'classificar-consultar', codigo: '05', shortNome: 'Classificar / Consultar', nome: '5 · Classificar Produto / Consultar Códigos', hint: 'classificação RGI/NESH + IA e consulta oficial NCM/CEST/CFOP/NESH' },
  { id: 'apuracao-rfb', codigo: '06', shortNome: 'Apuração Assistida RFB', nome: '6 · Apuração Assistida RFB', hint: 'sidecars oficiais RFB/CGIBS, validador XML RTC, paridade, DANFSe e créditos LC 214/25' },
  { id: 'credito-estoque', codigo: '07', shortNome: 'Estoque', nome: '7 · Estoque', hint: 'crédito presumido de CBS sobre estoque de abertura (31/12/2026), dossiê e SPED F150' },
  { id: 'legislacao-regras', codigo: '08', shortNome: 'Legislação e Regras', nome: '8 · Legislação e Regras de Cálculo', hint: 'Reforma LC 214/25, Regras NCM/ICMS, Estoque CBS (NT 013/26) e PUC' },
] as const;

type TabId = (typeof TABS)[number]['id'];
type HubSubAba = 'classificar' | 'consultar';

interface InfraStatus {
  dbOnline: boolean;
  totalEmpresas: number;
  sidecarsOnline: number;
  sidecarsTotal: number;
  modo: string;
  rtcMode: 'live' | 'snapshot' | 'hardcoded';
  rtcStale: boolean;
  rtcAgeDays: number | null;
  rtcUpdatedAt: string | null;
  rtcSnapshotSha256: string | null;
  rtcNormasTexto: string;
  rtcBloqueio: boolean;
  carregado: boolean;
}

interface QuickJumpItem {
  id: string;
  tab: TabId;
  subAbaHub?: HubSubAba;
  subAbaLeg?: SubAbaLegislacaoRegras;
  legacyEventTab?: string;
  codigo: string;
  label: string;
  hint: string;
  storageKey?: string;
  queryText?: string;
}

const CHAVE_SIDEBAR_STORAGE = 'portela_sidebar_expanded_v1';
const CHAVE_TEMA_STORAGE = 'portela_theme_v1';
const CHAVE_ABA_STORAGE = 'portela_aba_ativa_v4';
const CHAVES_ABA_LEGADAS = ['portela_aba_ativa_v1', 'portela_aba_ativa', 'ncm-abas'] as const;

function normalizarDestinoAba(
  raw: unknown,
  opcoes?: { legado?: boolean }
): { tab: TabId; subAbaHub?: HubSubAba; subAbaLeg?: SubAbaLegislacaoRegras } | null {
  if (raw === null || raw === undefined) return null;
  const val = String(raw).trim().toLowerCase().replace(/^#/, '');
  if (!val) return null;

  if (TABS.some((t) => t.id === val)) {
    return { tab: val as TabId };
  }

  if (opcoes?.legado) {
    switch (val) {
      case 'empresas':
      case '0':
      case '00':
        return { tab: 'clientes' };
      case 'classificar':
      case '1':
      case '01':
        return { tab: 'classificar-consultar', subAbaHub: 'classificar' };
      case 'lote':
      case '2':
      case '02':
        return { tab: 'lote' };
      case 'consultar':
      case '3':
      case '03':
        return { tab: 'classificar-consultar', subAbaHub: 'consultar' };
      case 'parametrizar':
      case '4':
      case '04':
        return { tab: 'parametrizar' };
      case 'auditoria-entrada':
      case 'entrada':
      case '5':
      case '05':
        return { tab: 'auditoria' };
      case 'precificar':
      case 'precificacao':
      case '6':
      case '06':
        return { tab: 'precificar' };
      case 'reforma':
      case '7':
      case '07':
        return { tab: 'legislacao-regras', subAbaLeg: 'reforma' };
      case 'regras':
      case '8':
      case '08':
        return { tab: 'legislacao-regras', subAbaLeg: 'regras' };
      default:
        return null;
    }
  }

  switch (val) {
    case 'empresas':
    case 'clientes':
    case '0':
    case '00':
      return { tab: 'clientes' };
    case 'auditoria-entrada':
    case 'entrada':
    case 'auditoria':
    case '1':
    case '01':
      return { tab: 'auditoria' };
    case 'lote':
    case '2':
    case '02':
      return { tab: 'lote' };
    case 'precificar':
    case 'precificacao':
    case '3':
    case '03':
      return { tab: 'precificar' };
    case 'parametrizar':
    case '4':
    case '04':
      return { tab: 'parametrizar' };
    case 'classificar':
      return { tab: 'classificar-consultar', subAbaHub: 'classificar' };
    case 'consultar':
      return { tab: 'classificar-consultar', subAbaHub: 'consultar' };
    case 'classificar-consultar':
    case '5':
    case '05':
      return { tab: 'classificar-consultar' };
    case 'apuracao-rfb':
    case 'rfb':
    case '6':
    case '06':
      return { tab: 'apuracao-rfb' };
    case 'credito-estoque':
    case 'estoque':
    case '7':
    case '07':
      return { tab: 'credito-estoque' };
    case 'reforma':
      return { tab: 'legislacao-regras', subAbaLeg: 'reforma' };
    case 'regras':
      return { tab: 'legislacao-regras', subAbaLeg: 'regras' };
    case 'estoque-cbs':
      return { tab: 'legislacao-regras', subAbaLeg: 'estoque-cbs' };
    case 'legislacao-regras':
    case '8':
    case '08':
      return { tab: 'legislacao-regras' };
    default:
      return null;
  }
}

export default function Home() {
  // 1. TODOS OS HOOKS DECLARADOS NO TOPO ABSOLUTO (scripts/hookcheck.mjs)
  const [tab, setTab] = useState<TabId>('clientes');
  const [hubSubAba, setHubSubAba] = useState<HubSubAba>('classificar');
  const [legSubAba, setLegSubAba] = useState<SubAbaLegislacaoRegras>('reforma');
  const [itensPrecificacao, setItensPrecificacao] = useState<PrecificacaoItemInput[]>([]);
  const [itensParametrizacao, setItensParametrizacao] = useState<ParametrizacaoItemInput[]>([]);
  const [itensAuditados, setItensAuditados] = useState<ItemFiscalAuditado[]>([]);
  const [statusAnuncio, setStatusAnuncio] = useState<string>('');
  const [sidebarExpanded, setSidebarExpanded] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [quickSearchOpen, setQuickSearchOpen] = useState<boolean>(false);
  const [quickSearchQuery, setQuickSearchQuery] = useState<string>('');
  const [infraStatus, setInfraStatus] = useState<InfraStatus>({
    dbOnline: true,
    totalEmpresas: 0,
    sidecarsOnline: 0,
    sidecarsTotal: 3,
    modo: 'hybrid_fallback',
    rtcMode: 'snapshot',
    rtcStale: false,
    rtcAgeDays: 0,
    rtcUpdatedAt: null,
    rtcSnapshotSha256: null,
    rtcNormasTexto: '',
    rtcBloqueio: false,
    carregado: false,
  });

  const headerRef = useRef<HTMLElement>(null);
  const quickSearchInputRef = useRef<HTMLInputElement>(null);
  const quickSearchListRef = useRef<HTMLDivElement>(null);
  const quickSearchPrevFocusRef = useRef<HTMLElement | null>(null);
  const wasQuickSearchOpenRef = useRef<boolean>(false);
  const tablistRef = useRef<HTMLElement>(null);

  const { empresaAtiva } = useEmpresaAtiva();
  const { nivel, setNivel } = useNivelOperacional();

  const activeTabMeta = useMemo(
    () => TABS.find((t) => t.id === tab) ?? TABS[0],
    [tab]
  );

  const quickSearchMatches = useMemo<QuickJumpItem[]>(() => {
    const q = quickSearchQuery.trim();
    const qLower = q.toLowerCase();

    const filteredTabs: QuickJumpItem[] = TABS.filter((t) => {
      if (!qLower) return true;
      return (
        t.nome.toLowerCase().includes(qLower) ||
        t.shortNome.toLowerCase().includes(qLower) ||
        t.hint.toLowerCase().includes(qLower) ||
        t.codigo.includes(qLower)
      );
    }).map((t) => ({
      id: `tab-${t.id}`,
      tab: t.id,
      codigo: t.codigo,
      label: t.nome,
      hint: t.hint,
    }));

    if (!q) return filteredTabs;

    const smartActions: QuickJumpItem[] = [
      {
        id: 'jump-ncm',
        tab: 'classificar-consultar',
        subAbaHub: 'consultar',
        legacyEventTab: 'consultar',
        codigo: 'NCM',
        label: `Consultar NCM "${q}" na Tabela Oficial`,
        hint: 'Abre a aba 5 · Consultar Códigos e preserva a chave de pesquisa',
        storageKey: 'portela_quick_search_ncm',
        queryText: q,
      },
      {
        id: 'jump-classificar',
        tab: 'classificar-consultar',
        subAbaHub: 'classificar',
        legacyEventTab: 'classificar',
        codigo: 'IA',
        label: `Classificar produto "${q}"`,
        hint: 'Abre a aba 5 · Classificar Produto com o termo informado',
        storageKey: 'portela_quick_search_classificar',
        queryText: q,
      },
      {
        id: 'jump-cnpj',
        tab: 'clientes',
        legacyEventTab: 'empresas',
        codigo: 'CNPJ',
        label: `Buscar / cadastrar CNPJ "${q}"`,
        hint: 'Abre a aba 0 · Clientes & Perfis Tributários para consulta RFB',
        storageKey: 'portela_quick_search_cnpj',
        queryText: q,
      },
      {
        id: 'jump-auditoria',
        tab: 'auditoria',
        legacyEventTab: 'auditoria-entrada',
        codigo: 'NF-e',
        label: `Auditar entrada / chave "${q}"`,
        hint: 'Abre a aba 1 · Auditoria (Entrada) preservando o termo',
        storageKey: 'portela_quick_search_auditoria',
        queryText: q,
      },
      {
        id: 'jump-apuracao-rfb',
        tab: 'apuracao-rfb',
        codigo: 'RFB',
        label: 'Abrir Apuração Assistida RFB / CGIBS',
        hint: 'Abre a aba 6 · Sidecars RFB, validador XSD RTC, paridade e DANFSe',
      },
    ];

    return [...smartActions, ...filteredTabs];
  }, [quickSearchQuery]);

  const refreshInfraStatus = useCallback(async (opcoes?: { force?: boolean; skipRtc?: boolean }) => {
    const force = Boolean(opcoes?.force);
    const skipRtc = Boolean(opcoes?.skipRtc);
    try {
      const [empRes, rtcRes] = await Promise.allSettled([
        fetchJsonDeduplicado<{ sucesso?: boolean; total?: number }>(
          '/api/empresas',
          '/api/empresas',
          { ttlMs: 5000, force }
        ),
        skipRtc
          ? Promise.resolve(null)
          : fetchJsonDeduplicado<{
              modoOperacao?: string;
              servicos?: {
                regimeRegular?: { online?: boolean };
                simplesNacional?: { online?: boolean };
                danfse?: { online?: boolean };
              };
              rtcStatus?: {
                mode?: 'live' | 'snapshot' | 'hardcoded';
                stale?: boolean;
                ageDays?: number | null;
                updatedAt?: string | null;
                snapshotSha256?: string | null;
                bloqueioOperacional?: boolean;
                normasVigentes?: { ntNfe?: string; ricmsPr?: string; lcReforma?: string };
              };
            }>('/api/rtc/status', '/api/rtc/status', { ttlMs: 5000, force }),
      ]);

      let dbOnline = false;
      let totalEmpresas = 0;
      if (empRes.status === 'fulfilled' && empRes.value.ok && empRes.value.data) {
        const empData = empRes.value.data;
        if (empData?.sucesso) {
          dbOnline = true;
          totalEmpresas = typeof empData.total === 'number' ? empData.total : 0;
        }
      }

      if (skipRtc) {
        setInfraStatus((prev) => ({
          ...prev,
          dbOnline,
          totalEmpresas,
          carregado: true,
        }));
        return;
      }

      let sidecarsOnline = 0;
      const sidecarsTotal = 3;
      let modo = 'hybrid_fallback';
      let rtcMode: 'live' | 'snapshot' | 'hardcoded' = 'snapshot';
      let rtcStale = false;
      let rtcAgeDays: number | null = null;
      let rtcUpdatedAt: string | null = null;
      let rtcSnapshotSha256: string | null = null;
      let rtcNormasTexto = '';
      let rtcBloqueio = false;
      if (rtcRes.status === 'fulfilled' && rtcRes.value && rtcRes.value.ok && rtcRes.value.data) {
        const rtcData = rtcRes.value.data;
        const servicos = rtcData?.servicos;
        if (servicos) {
          sidecarsOnline = [
            Boolean(servicos.regimeRegular?.online),
            Boolean(servicos.simplesNacional?.online),
            Boolean(servicos.danfse?.online),
          ].filter(Boolean).length;
        }
        if (typeof rtcData?.modoOperacao === 'string') {
          modo = rtcData.modoOperacao;
        }
        const st = rtcData?.rtcStatus;
        if (st) {
          if (st.mode === 'live' || st.mode === 'snapshot' || st.mode === 'hardcoded') {
            rtcMode = st.mode;
          }
          rtcStale = Boolean(st.stale);
          rtcAgeDays = typeof st.ageDays === 'number' ? st.ageDays : null;
          rtcUpdatedAt = typeof st.updatedAt === 'string' ? st.updatedAt : null;
          rtcSnapshotSha256 = typeof st.snapshotSha256 === 'string' ? st.snapshotSha256 : null;
          rtcBloqueio = Boolean(st.bloqueioOperacional);
          if (st.normasVigentes) {
            rtcNormasTexto = [
              st.normasVigentes.ntNfe,
              st.normasVigentes.ricmsPr,
              st.normasVigentes.lcReforma,
            ].filter(Boolean).join(' | ');
          }
        }
      }

      setInfraStatus({
        dbOnline,
        totalEmpresas,
        sidecarsOnline,
        sidecarsTotal,
        modo,
        rtcMode,
        rtcStale,
        rtcAgeDays,
        rtcUpdatedAt,
        rtcSnapshotSha256,
        rtcNormasTexto,
        rtcBloqueio,
        carregado: true,
      });
    } catch {
      setInfraStatus((prev) => ({
        ...prev,
        dbOnline: false,
        carregado: true,
      }));
    }
  }, []);

  const handleMudarAba = useCallback(
    (novaAba: TabId, opcoes?: { subAbaHub?: HubSubAba; subAbaLeg?: SubAbaLegislacaoRegras }) => {
      setTab(novaAba);
      if (opcoes?.subAbaHub) {
        setHubSubAba(opcoes.subAbaHub);
      }
      if (opcoes?.subAbaLeg) {
        setLegSubAba(opcoes.subAbaLeg);
      }
      setMobileMenuOpen(false);
      const abaObj = TABS.find((t) => t.id === novaAba);
      setStatusAnuncio(`Navegou para a aba ${abaObj?.nome || novaAba}`);
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.removeItem('ncm-abas');
          localStorage.setItem(CHAVE_ABA_STORAGE, novaAba);
          if (window.location.hash !== `#${novaAba}`) {
            window.history.replaceState(null, '', `#${novaAba}`);
          }
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch { /* sem window */ }
      }
    },
    []
  );

  const handleMudarNivel = useCallback((novoNivel: typeof nivel) => {
    setNivel(novoNivel);
    setStatusAnuncio(`Nível operacional alterado para ${novoNivel}`);
  }, [setNivel]);

  const handleToggleSidebar = useCallback(() => {
    const mobile = typeof window !== 'undefined' ? window.innerWidth < 1024 : isMobileViewport;
    if (mobile) {
      const nextMobile = !mobileMenuOpen;
      setMobileMenuOpen(nextMobile);
      setStatusAnuncio(nextMobile ? 'Menu lateral aberto' : 'Menu lateral fechado');
      return;
    }

    const nextExpanded = !sidebarExpanded;
    setSidebarExpanded(nextExpanded);
    setMobileMenuOpen(false);
    try {
      localStorage.setItem(CHAVE_SIDEBAR_STORAGE, nextExpanded ? '1' : '0');
    } catch { /* sem storage */ }
    setStatusAnuncio(nextExpanded ? 'Menu lateral expandido' : 'Menu lateral recolhido');
  }, [isMobileViewport, mobileMenuOpen, sidebarExpanded]);

  const handleToggleTheme = useCallback(() => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    try {
      localStorage.setItem(CHAVE_TEMA_STORAGE, nextTheme);
    } catch { /* sem storage */ }
    setStatusAnuncio(
      nextTheme === 'dark'
        ? 'Tema Fiscal Intelligence (Dark Cockpit) ativado'
        : 'Tema Heritage Fiscal (Claro) ativado'
    );
  }, [theme]);

  const handleQuickSearchSelect = useCallback((item: QuickJumpItem) => {
    if (item.storageKey && item.queryText) {
      try {
        sessionStorage.setItem(item.storageKey, item.queryText);
      } catch { /* sem storage */ }
    }
    if (item.subAbaHub) {
      setHubSubAba(item.subAbaHub);
    }
    if (item.subAbaLeg) {
      setLegSubAba(item.subAbaLeg);
    }
    if (typeof window !== 'undefined' && item.queryText) {
      window.dispatchEvent(
        new CustomEvent('navegar-aba', {
          detail: {
            tab: item.tab,
            subAba: item.subAbaHub ?? item.subAbaLeg,
            legacyTab: item.legacyEventTab,
            query: item.queryText,
            manterNaAbaAtual: false,
          },
        })
      );
      if (item.legacyEventTab) {
        window.dispatchEvent(
          new CustomEvent('navegar-aba', {
            detail: { tab: item.legacyEventTab, query: item.queryText, manterNaAbaAtual: true },
          })
        );
      }
    }
    handleMudarAba(item.tab, { subAbaHub: item.subAbaHub, subAbaLeg: item.subAbaLeg });
    setQuickSearchOpen(false);
    setQuickSearchQuery('');
  }, [handleMudarAba]);

  const handleQuickSearchModalKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setQuickSearchOpen(false);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;

    const items = Array.from(
      quickSearchListRef.current?.querySelectorAll<HTMLButtonElement>('.st-cmdk-item') ?? []
    );
    if (items.length === 0) return;

    e.preventDefault();
    const activeEl = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    const currentIndex = items.findIndex((el) => el === activeEl);

    if (e.key === 'ArrowDown') {
      if (activeEl === quickSearchInputRef.current || currentIndex === -1) {
        items[0].focus();
      } else if (currentIndex < items.length - 1) {
        items[currentIndex + 1].focus();
      } else {
        quickSearchInputRef.current?.focus();
      }
      return;
    }

    if (activeEl === quickSearchInputRef.current || currentIndex === -1) {
      items[items.length - 1].focus();
    } else if (currentIndex > 0) {
      items[currentIndex - 1].focus();
    } else {
      quickSearchInputRef.current?.focus();
    }
  }, []);

  const handleTabListKeyDown = useCallback((e: ReactKeyboardEvent<HTMLElement>) => {
    const currentIndex = TABS.findIndex((t) => t.id === tab);
    if (currentIndex === -1) return;

    let nextIndex: number | null = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const targetTab = TABS[nextIndex];
      if (targetTab) {
        handleMudarAba(targetTab.id);
        const tabButtons = tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
        tabButtons?.[nextIndex]?.focus();
      }
    }
  }, [tab, handleMudarAba]);

  useEffect(() => {
    try {
      const savedSidebar = localStorage.getItem(CHAVE_SIDEBAR_STORAGE);
      if (savedSidebar === '1') setSidebarExpanded(true);
      const savedTheme = localStorage.getItem(CHAVE_TEMA_STORAGE);
      if (savedTheme === 'light' || savedTheme === 'dark') setTheme(savedTheme);
    } catch { /* sem storage */ }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme === 'light' ? 'heritage-light' : 'fiscal-dark');
      document.documentElement.style.setProperty('--sidebar-width', sidebarExpanded ? '248px' : '64px');
    }
  }, [theme, sidebarExpanded]);

  useEffect(() => {
    if (typeof window === 'undefined' || !headerRef.current) return;
    const el = headerRef.current;
    const syncHeaderHeight = () => {
      const rect = el.getBoundingClientRect();
      const h = Math.max(56, Math.round(rect.height));
      document.documentElement.style.setProperty('--header-height', `${h}px`);
    };
    syncHeaderHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncHeaderHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncViewport = () => {
      const mobile = window.innerWidth < 1024;
      setIsMobileViewport(mobile);
      if (!mobile) {
        setMobileMenuOpen(false);
      }
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setQuickSearchOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  useEffect(() => {
    if (quickSearchOpen) {
      if (!wasQuickSearchOpenRef.current && typeof document !== 'undefined') {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl && !activeEl.closest('.st-cmdk-modal')) {
          quickSearchPrevFocusRef.current = activeEl;
        }
      }
      wasQuickSearchOpenRef.current = true;
      const timer = setTimeout(() => {
        quickSearchInputRef.current?.focus();
      }, 30);
      return () => clearTimeout(timer);
    }

    if (wasQuickSearchOpenRef.current) {
      wasQuickSearchOpenRef.current = false;
      const prev = quickSearchPrevFocusRef.current;
      quickSearchPrevFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    }
  }, [quickSearchOpen]);

  useEffect(() => {
    refreshInfraStatus();
    const onEmpresaChanged = () => {
      refreshInfraStatus({ skipRtc: true });
    };
    const onDadosFiscaisAtualizados = () => {
      invalidarClientFetchCache('/api/rtc/status');
      refreshInfraStatus({ force: true });
    };
    window.addEventListener('empresa_ativa_changed', onEmpresaChanged);
    window.addEventListener('dados_fiscais_atualizados', onDadosFiscaisAtualizados);
    return () => {
      window.removeEventListener('empresa_ativa_changed', onEmpresaChanged);
      window.removeEventListener('dados_fiscais_atualizados', onDadosFiscaisAtualizados);
    };
  }, [refreshInfraStatus]);

  useEffect(() => {
    try {
      const salvoAuditados = sessionStorage.getItem('ncm-itens-auditados');
      if (salvoAuditados) {
        const parsedAud = JSON.parse(salvoAuditados);
        if (Array.isArray(parsedAud) && parsedAud.length > 0) {
          setItensAuditados(parsedAud);
        }
      }
      const salvoPrec = sessionStorage.getItem('ncm-precificar-itens');
      if (salvoPrec) {
        const parsedPrec = JSON.parse(salvoPrec);
        if (Array.isArray(parsedPrec) && parsedPrec.length > 0) {
          setItensPrecificacao(parsedPrec);
        }
      }
      const salvoParam = sessionStorage.getItem('ncm-parametrizar-itens');
      if (salvoParam) {
        const parsedParam = JSON.parse(salvoParam);
        if (Array.isArray(parsedParam) && parsedParam.length > 0) {
          setItensParametrizacao(parsedParam);
        }
      }

      const salvoSession = sessionStorage.getItem('ncm-abas');
      const destinoSession = normalizarDestinoAba(salvoSession, { legado: true });
      if (destinoSession) {
        setTab(destinoSession.tab);
        if (destinoSession.subAbaHub) setHubSubAba(destinoSession.subAbaHub);
        if (destinoSession.subAbaLeg) setLegSubAba(destinoSession.subAbaLeg);
        localStorage.setItem(CHAVE_ABA_STORAGE, destinoSession.tab);
        sessionStorage.removeItem('ncm-abas');
      } else if (typeof window !== 'undefined' && window.location.hash) {
        const destinoHash = normalizarDestinoAba(window.location.hash);
        if (destinoHash) {
          setTab(destinoHash.tab);
          if (destinoHash.subAbaHub) setHubSubAba(destinoHash.subAbaHub);
          if (destinoHash.subAbaLeg) setLegSubAba(destinoHash.subAbaLeg);
          localStorage.setItem(CHAVE_ABA_STORAGE, destinoHash.tab);
        }
      } else {
        const atualStorage = localStorage.getItem(CHAVE_ABA_STORAGE);
        const destinoAtual = normalizarDestinoAba(atualStorage);
        if (destinoAtual) {
          setTab(destinoAtual.tab);
          if (destinoAtual.subAbaHub) setHubSubAba(destinoAtual.subAbaHub);
          if (destinoAtual.subAbaLeg) setLegSubAba(destinoAtual.subAbaLeg);
        } else {
          for (const chaveLegada of CHAVES_ABA_LEGADAS) {
            const valorLegado = localStorage.getItem(chaveLegada);
            const destinoLegado = normalizarDestinoAba(valorLegado, { legado: true });
            if (destinoLegado) {
              setTab(destinoLegado.tab);
              if (destinoLegado.subAbaHub) setHubSubAba(destinoLegado.subAbaHub);
              if (destinoLegado.subAbaLeg) setLegSubAba(destinoLegado.subAbaLeg);
              localStorage.setItem(CHAVE_ABA_STORAGE, destinoLegado.tab);
              localStorage.removeItem(chaveLegada);
              break;
            }
          }
        }
      }
    } catch { /* sem storage */ }

    const onHashChange = () => {
      const destino = normalizarDestinoAba(window.location.hash);
      if (destino) {
        setTab(destino.tab);
        if (destino.subAbaHub) setHubSubAba(destino.subAbaHub);
        if (destino.subAbaLeg) setLegSubAba(destino.subAbaLeg);
        try {
          sessionStorage.removeItem('ncm-abas');
          localStorage.setItem(CHAVE_ABA_STORAGE, destino.tab);
        } catch { /* sem storage */ }
      }
    };

    const onNavegar = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const destino = normalizarDestinoAba(detail?.tab);
      if (destino) {
        if (detail?.itens && Array.isArray(detail.itens)) {
          setItensPrecificacao(detail.itens);
        }
        if (detail?.itensErp && Array.isArray(detail.itensErp)) {
          setItensParametrizacao(detail.itensErp);
        }
        if (detail?.itensAuditados && Array.isArray(detail.itensAuditados)) {
          setItensAuditados(detail.itensAuditados);
        }
        const subExplicitaHub = detail?.subAba === 'classificar' || detail?.subAba === 'consultar'
          ? (detail.subAba as HubSubAba)
          : destino.subAbaHub;
        const subExplicitaLeg =
          detail?.subAba === 'reforma' ||
          detail?.subAba === 'regras' ||
          detail?.subAba === 'estoque-cbs'
            ? (detail.subAba as SubAbaLegislacaoRegras)
            : destino.subAbaLeg;
        if (!detail?.manterNaAbaAtual) {
          setTab(destino.tab);
          if (subExplicitaHub) setHubSubAba(subExplicitaHub);
          if (subExplicitaLeg) setLegSubAba(subExplicitaLeg);
          try {
            sessionStorage.removeItem('ncm-abas');
            localStorage.setItem(CHAVE_ABA_STORAGE, destino.tab);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } catch { /* sem window */ }
        }
      }
    };

    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('navegar-aba', onNavegar);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('navegar-aba', onNavegar);
    };
  }, []);

  const infraVariant = !infraStatus.carregado
    ? 'is-warn'
    : !infraStatus.dbOnline || infraStatus.rtcMode === 'hardcoded'
      ? 'is-err'
      : infraStatus.rtcMode === 'live' || (infraStatus.rtcMode === 'snapshot' && !infraStatus.rtcStale)
        ? 'is-ok'
        : 'is-warn';

  const infraLabel = !infraStatus.carregado
    ? 'Verificando...'
    : !infraStatus.dbOnline
      ? '⛔ Base Offline'
      : infraStatus.rtcMode === 'live'
        ? '✓ RFB Live'
        : infraStatus.rtcMode === 'hardcoded'
          ? '⛔ Hardcoded — Fechamento Bloqueado'
          : infraStatus.rtcStale
            ? `⚠️ Snapshot Vencido (${infraStatus.rtcAgeDays ?? '?'}d)`
            : `✓ Snapshot Validado (${infraStatus.rtcAgeDays ?? 0}d)`;

  const isSidebarControlExpanded = isMobileViewport ? mobileMenuOpen : sidebarExpanded;

  return (
    <div
      className="st-shell"
      style={{ ['--sidebar-width' as string]: sidebarExpanded ? '248px' : '64px' }}
    >
      {/* Região aria-live global para anúncios de acessibilidade */}
      <div role="status" aria-live="polite" className="sr-only">
        {statusAnuncio}
      </div>

      {/* HEADER STICKY COMPACTO EM LINHA ÚNICA (DESIGN LOCK STITCH) */}
      <header ref={headerRef} className="st-topbar" style={{ minHeight: '56px' }}>
        <div className="st-topbar-row">
          {/* Toggle Sidebar + Identidade Corporativa Portela */}
          <div className="st-topbar-brand">
            <button
              id="headerSidebarToggleBtn"
              type="button"
              onClick={handleToggleSidebar}
              aria-expanded={isSidebarControlExpanded}
              aria-label={isSidebarControlExpanded ? 'Recolher menu lateral' : 'Expandir menu lateral'}
              title={isSidebarControlExpanded ? 'Recolher menu lateral' : 'Expandir menu lateral'}
              className="st-sidebar-toggle-btn st-touch-target"
              style={{ minHeight: '44px', minWidth: '44px' }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                {isSidebarControlExpanded ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>

            <div className="st-logo-frame">
              <img
                src="/logo-portela.jpg"
                alt="Contabilidade Portela - Desde 1970"
                className="st-logo-img"
              />
            </div>

            <div className="st-brand-copy">
              <div className="st-brand-title-line">
                <span className="st-brand-name">MargemReal Portela</span>
                <span className="st-brand-badge">INTELIGÊNCIA FISCAL</span>
              </div>
              <p className="st-brand-sub">
                NCM, Auditoria &amp; Precificação • Desde 1970
              </p>
            </div>
          </div>

          {/* Atalho Global [CTRL + K] */}
          <button
            type="button"
            onClick={() => setQuickSearchOpen(true)}
            aria-label="Abrir busca rápida (Ctrl+K)"
            title="Busca rápida de NCM, CNPJ ou módulo (Ctrl+K)"
            className="st-quick-search-btn st-touch-target"
            style={{ minHeight: '44px' }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35m1.85-5.15a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <span className="st-quick-search-text">Buscar NCM, CNPJ, aba...</span>
            </span>
            <kbd className="st-quick-search-kbd">CTRL + K</kbd>
          </button>

          {/* Controles Direitos: Empresa Ativa + Status Sidecar/DB + Switcher 3 Níveis + Tema + Crédito */}
          <div className="st-topbar-controls">
            <button
              type="button"
              onClick={() => handleMudarAba('clientes')}
              title={empresaAtiva ? `Empresa Ativa: ${empresaAtiva.razaoSocial} (${empresaAtiva.cnpj})` : 'Clique para selecionar uma empresa'}
              className="st-company-chip st-touch-target"
              style={{ minHeight: '44px' }}
            >
              <span className="st-company-dot" aria-hidden="true" />
              <span className="st-company-name">
                {empresaAtiva ? empresaAtiva.razaoSocial : 'Selecionar Empresa'}
              </span>
              {empresaAtiva && (
                <span className="st-company-cnpj">• {empresaAtiva.cnpj}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => refreshInfraStatus({ force: true })}
              title={`Modo RTC: ${infraStatus.rtcMode} | Empresas: ${infraStatus.totalEmpresas}${infraStatus.rtcUpdatedAt ? ` | Atualizado: ${infraStatus.rtcUpdatedAt}` : ''}${infraStatus.rtcSnapshotSha256 ? ` | SHA-256: ${infraStatus.rtcSnapshotSha256.slice(0, 12)}` : ''}${infraStatus.rtcNormasTexto ? ` | Normas: ${infraStatus.rtcNormasTexto}` : ''}. Clique para atualizar.`}
              aria-label={`Status de infraestrutura: ${infraLabel}`}
              className={`st-infra-pill st-touch-target ${infraVariant}`}
              style={{ minHeight: '44px' }}
            >
              <span className="st-infra-dot" aria-hidden="true" />
              <span>{infraLabel}</span>
            </button>

            <NivelOperacionalSwitcher
              currentLevel={nivel}
              onLevelChange={handleMudarNivel}
              size="sm"
            />

            <button
              type="button"
              onClick={handleToggleTheme}
              title={theme === 'dark' ? 'Alternar para Heritage Fiscal (Claro)' : 'Alternar para Fiscal Intelligence (Dark Cockpit)'}
              aria-label="Alternar tema visual"
              className="st-theme-btn st-touch-target"
              style={{ minHeight: '44px', minWidth: '44px' }}
            >
              <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
              <span className="st-theme-label">{theme === 'dark' ? 'Heritage' : 'Cockpit'}</span>
            </button>

            <div className="st-topbar-credit">
              <span className="st-topbar-credit-main">Desenvolvido por Contabilidade Portela</span>
              <span className="st-topbar-credit-sub">TODOS OS DIREITOS RESERVADOS</span>
            </div>
          </div>
        </div>
      </header>

      <div className="st-body-layout">
        {mobileMenuOpen && (
          <button
            type="button"
            aria-label="Fechar menu lateral"
            className="st-sidebar-backdrop"
            onClick={() => setMobileMenuOpen(false)}
          />
        )}

        {/* SIDEBAR CANÔNICA RECOLHÍVEL DE 9 ABAS (64px <-> 248px) */}
        <aside
          id="appSidebar"
          aria-label="Navegação lateral de módulos fiscais"
          className={`st-sidebar ${sidebarExpanded ? 'is-expanded' : 'is-collapsed'} ${mobileMenuOpen ? 'is-mobile-open' : ''}`}
        >
          <nav
            ref={tablistRef}
            role="tablist"
            aria-orientation="vertical"
            aria-label="Abas de operações fiscais"
            onKeyDown={handleTabListKeyDown}
            className="st-sidebar-nav tabs"
          >
            {TABS.map((t) => {
              const isSelected = tab === t.id;
              return (
                <button
                  key={t.id}
                  role="tab"
                  type="button"
                  aria-selected={isSelected}
                  aria-controls={t.id}
                  tabIndex={isSelected ? 0 : -1}
                  title={t.nome}
                  onClick={() => handleMudarAba(t.id)}
                  className={`st-sidebar-item st-touch-target ${isSelected ? 'is-active' : ''}`}
                  style={{ minHeight: '44px' }}
                >
                  <span className="st-sidebar-icon" aria-hidden="true">
                    {t.codigo}
                  </span>
                  <span className={sidebarExpanded || mobileMenuOpen ? 'st-sidebar-label' : 'st-sidebar-label sr-only'}>
                    {t.nome}
                  </span>
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={handleToggleSidebar}
            aria-expanded={isSidebarControlExpanded}
            title={isSidebarControlExpanded ? 'Recolher Menu' : 'Expandir Menu'}
            className="st-sidebar-collapse-btn st-touch-target"
            style={{ minHeight: '44px' }}
          >
            <span aria-hidden="true">{isSidebarControlExpanded ? '«' : '»'}</span>
            {isSidebarControlExpanded && <span>Recolher Menu</span>}
          </button>
        </aside>

        {/* CONTAINER PRINCIPAL COM ID DINÂMICO E ERROR BOUNDARY POR MÓDULO */}
        <main className="st-main-wrap" id={tab} style={{ minHeight: '600px' }}>
          <div className="wrap">
            {/* Faixa Contextual da Aba Ativa */}
            <div className="st-context-bar" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <div className="st-context-pill">
                  <span className="st-context-code">{activeTabMeta.codigo}</span>
                  <span>{activeTabMeta.nome.replace(/^\d+\s*·\s*/, '')}</span>
                </div>
                <span className="st-context-hint">{activeTabMeta.hint}</span>
              </div>
              {(tab === 'auditoria' || tab === 'precificar') && (
                <button
                  type="button"
                  data-testid="shortcut-apuracao-rfb"
                  onClick={() => handleMudarAba('apuracao-rfb')}
                  className="mini st-touch-target"
                  style={{ minHeight: '44px' }}
                >
                  Apuração Assistida RFB (Aba 6) →
                </button>
              )}
            </div>

            {/* Aviso Legal Conciso */}
            <div className="disclaimer">
              <span style={{ fontSize: 16 }} aria-hidden="true">⚖️</span>
              <div className="small">
                <b>Apoio à decisão técnica, não parecer fiscal vinculante.</b> Classificação e apuração exigem
                conferência com as Notas da NESH, Resoluções Gecex, RICMS/PR (Dec. 7.871/17) e legislação da Reforma (LC 214/2025).
              </div>
            </div>

            {/* Renderização Condicional de Abas protegida por ErrorBoundary */}
            <ErrorBoundary key={tab} fallbackTitle={`Falha no módulo ${activeTabMeta.nome}`}>
              <div>
                {tab === 'clientes' && <CadastroEmpresas />}
                {tab === 'auditoria' && <AuditoriaEntrada />}
                {tab === 'lote' && <Lote />}
                {tab === 'precificar' && <Precificar itensIniciais={itensPrecificacao} itensAuditados={itensAuditados} />}
                {tab === 'parametrizar' && <Parametrizar itensImportados={itensParametrizacao} itensAuditados={itensAuditados} />}
                {tab === 'classificar-consultar' && (
                  <ClassificarConsultarHub
                    subAbaInicial={hubSubAba}
                    onSubAbaChange={setHubSubAba}
                  />
                )}
                {tab === 'apuracao-rfb' && <ApuracaoAssistidaRfb itensAuditados={itensAuditados} />}
                {tab === 'credito-estoque' && <CreditoEstoqueCbs />}
                {tab === 'legislacao-regras' && (
                  <LegislacaoRegrasHub
                    subAbaInicial={legSubAba}
                    onSubAbaChange={setLegSubAba}
                  />
                )}
              </div>
            </ErrorBoundary>

            <footer className="small muted" style={{ marginTop: 26, borderTop: '1px solid var(--border-muted)', paddingTop: 14, display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <span>
                Motor Local-First, sem envio de dados sensíveis a terceiros: processamento seguro no navegador com persistência atômica e auditoria pericial.
              </span>
              <strong style={{ color: 'var(--ink)' }}>
                Desenvolvido por Contabilidade Portela — TODOS OS DIREITOS RESERVADOS
              </strong>
            </footer>
          </div>
        </main>
      </div>

      {/* MODAL DE BUSCA RÁPIDA [CTRL + K] */}
      {quickSearchOpen && (
        <div
          role="presentation"
          className="st-cmdk-backdrop"
          onClick={() => setQuickSearchOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Busca rápida e navegação entre módulos"
            className="st-cmdk-modal"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleQuickSearchModalKeyDown}
          >
            <div className="st-cmdk-header">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35m1.85-5.15a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                ref={quickSearchInputRef}
                type="search"
                value={quickSearchQuery}
                onChange={(e) => setQuickSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && quickSearchMatches.length > 0) {
                    e.preventDefault();
                    handleQuickSearchSelect(quickSearchMatches[0]);
                  }
                }}
                placeholder="Digite NCM, descrição, CNPJ, chave ou nome da aba..."
                aria-label="Termo de busca rápida"
                className="st-cmdk-input"
              />
              <button
                type="button"
                onClick={() => setQuickSearchOpen(false)}
                aria-label="Fechar busca rápida (Esc)"
                className="st-btn-secondary st-touch-target"
                style={{ minHeight: '44px', minWidth: '44px' }}
              >
                ESC
              </button>
            </div>

            <div ref={quickSearchListRef} className="st-cmdk-list">
              <div className="st-cmdk-section-lbl">
                {quickSearchQuery.trim() ? 'Ações fiscais e módulos encontrados' : 'Módulos fiscais (0 a 8)'}
              </div>
              {quickSearchMatches.length === 0 ? (
                <div style={{ padding: '16px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                  Nenhum módulo correspondente encontrado.
                </div>
              ) : (
                quickSearchMatches.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleQuickSearchSelect(item)}
                    className="st-cmdk-item st-touch-target"
                    style={{ minHeight: '44px' }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                      <span className="st-context-code">{item.codigo}</span>
                      <span>{item.label}</span>
                    </span>
                    <span className="st-cmdk-item-hint">{item.hint}</span>
                  </button>
                ))
              )}
            </div>

            <div className="st-cmdk-footer">
              <span>Enter para abrir o primeiro resultado · Esc para fechar</span>
              <span className="mono">MargemReal Portela</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
