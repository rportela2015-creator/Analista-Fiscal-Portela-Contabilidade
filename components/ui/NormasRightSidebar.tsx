'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NivelOperacional } from '@/lib/hooks/useNivelOperacional';
import {
  obterFontesNormativasPorAba,
  type AbaSistemaFontes,
} from '@/lib/fiscal/fontes-normativas';
import type { NormativeCitation } from '@/lib/types/normative-citation';
import FiscalTooltip from './FiscalTooltip';

export type RightSidebarTabId = 'normas' | 'memoria' | 'aprofundamento';

export interface NormasRightSidebarProps {
  activeTab: string;
  nivel: NivelOperacional;
  empresaNome?: string;
  empresaRegime?: string;
  empresaUf?: string;
  open: boolean;
  onToggle: () => void;
}

interface MemoriaFormulaItem {
  id: string;
  titulo: string;
  formula: string;
  nota: string;
}

interface AprofundamentoItem {
  id: string;
  titulo: string;
  badge: string;
  conteudo: string;
}

const CITACAO_REFORMA_PADRAO: NormativeCitation = {
  id: 'lc-214-2025-core',
  norma: 'LC 214/2025 — Arts. 12, 14 e 47 (IBS/CBS por fora e não cumulatividade)',
  artigo: 'Arts. 12, 14 e 47 · Transição 2027 (Senado Federal)',
  ementa:
    'IBS e CBS incidem "por fora" com não cumulatividade ampla vinculada à extinção financeira do débito (Split Payment). Padrão 2027: CBS 10,40% + IBS 0,10% = 10,50%.',
  esfera: 'federal',
  statusVigencia: 'transicao',
};

function mapearAbaParaFontes(activeTab: string): AbaSistemaFontes {
  switch (activeTab) {
    case 'auditoria':
      return 'auditoria';
    case 'precificar':
      return 'precificacao';
    case 'legislacao-regras':
      return 'reforma';
    case 'credito-estoque':
      return 'reforma';
    case 'apuracao-rfb':
      return 'auditoria';
    case 'lote':
    case 'parametrizar':
    case 'classificar-consultar':
    case 'clientes':
    default:
      return 'reforma';
  }
}

const CITACAO_AUDITORIA_PRIORITARIA = {
  id: 'ricms-pr-destinacao-passo1',
  titulo: 'RICMS/PR Dec. 7.871/17 — Destinação',
  texto:
    'A incidência de DIFAL, FECOP (2%) e a aplicação de MVA Ajustada na entrada dependem diretamente do regime do adquirente e da destinação (revenda vs. uso/consumo).',
  copiarTexto:
    'RICMS/PR Dec. 7.871/17 — Destinação: A incidência de DIFAL, FECOP (2%) e a aplicação de MVA Ajustada na entrada dependem diretamente do regime do adquirente e da destinação (revenda vs. uso/consumo).',
};

const CITACOES_AUDITORIA_SECUNDARIAS = [
  {
    id: 'cpc16-aquisicao-passo1',
    titulo: 'CPC 16 (R1) — Custo de Aquisição',
    texto:
      'Define quais tributos são recuperáveis (crédito fiscal) e quais integram o custo do estoque conforme o regime tributário.',
  },
  {
    id: 'lc214-art47-passo1',
    titulo: 'LC 214/2025 — Art. 47 (IBS/CBS)',
    texto:
      'Apropriação de créditos e tratamento na transição para IBS/CBS a partir de 2027.',
  },
];

const TITULO_ABA: Record<string, string> = {
  clientes: 'Clientes & Perfis Tributários',
  auditoria: 'Enquadramento Prévio da Entrada',
  lote: 'Auditoria em Lote (CSV)',
  precificar: 'Precificação & Margens',
  parametrizar: 'Parametrização de ERP',
  'classificar-consultar': 'Classificação & Consulta NCM',
  'apuracao-rfb': 'Apuração Assistida RFB',
  'credito-estoque': 'Estoque de Abertura CBS',
  'legislacao-regras': 'Legislação e Regras',
};

const MEMORIAS_POR_ABA: Record<string, MemoriaFormulaItem[]> = {
  precificar: [
    {
      id: 'mem-preco-vnf',
      titulo: 'Fechamento da Composição do vNF (100,0%)',
      formula: 'vNF = Custo CPC 16 + Desp. Var. + Trib. Dentro + IRPJ/CSLL + IVA Dual + IS + Margem Líq.',
      nota: 'Arredondamento DecimalHalfEven ajustando resíduo centesimal para fechamento exato em 100,0% do vNF.',
    },
    {
      id: 'mem-2027',
      titulo: 'Padrão de Transição 2027 (Senado Federal)',
      formula: 'CBS 10,40% + IBS 0,10% = 10,50% (por fora)',
      nota: '2026 mantém alíquota-teste informativa (CBS 0,90% + IBS 0,10%) sem aumento de carga.',
    },
    {
      id: 'mem-split',
      titulo: 'Impacto de Caixa — Split Payment (Art. 47)',
      formula: 'Líquido no Ato = vNF − (CBS + IBS retidos bancariamente)',
      nota: 'Sem Split Payment o caixa entra integralmente e o IBS/CBS é quitado na guia de vencimento.',
    },
  ],
  auditoria: [
    {
      id: 'mem-difal-bd',
      titulo: 'DIFAL Base Dupla PR (Uso/Consumo ou Ativo)',
      formula: 'BC_PR = (vOper + vIPI − ICMS_Orig) / (1 − Aliq_Intra_Total)',
      nota: 'RICMS/PR Dec. 7.871/2017, Art. 8º, § 12. Diferencial recolhido com FECOP apartado quando cabível.',
    },
    {
      id: 'mem-mva-aj',
      titulo: 'MVA Ajustada Interestadual (Conv. 35/2011)',
      formula: 'MVA_Aj = (((1 + MVA_Orig) × (1 − Aliq_Inter)) / (1 − Aliq_Intra)) − 1',
      nota: 'Remetente Simples Nacional (CRT 1) mantém MVA Original; Regime Normal (CRT 3) aplica MVA Ajustada.',
    },
    {
      id: 'mem-cpc16',
      titulo: 'Custo de Aquisição Real (CPC 16 R1)',
      formula: 'CMV = vProd + vFrete + vSeg + vOutro + vIPI + vST + vII − vDesc − Créditos Recuperáveis',
      nota: 'Em CRT 1 (Simples), ICMS/PIS/COFINS não são recuperáveis e integram integralmente o custo.',
    },
  ],
  'legislacao-regras': [
    {
      id: 'mem-leg-2027',
      titulo: 'Alíquota Padrão 2027',
      formula: 'CBS 10,40% + IBS 0,10% = 10,50%',
      nota: 'Extinção gradual de PIS/COFINS em 2027 e transição do IBS até 2033.',
    },
    {
      id: 'mem-leg-estorno',
      titulo: 'Não Cumulatividade (LC 214/2025, Art. 47)',
      formula: 'Crédito Apropriável = Min(Débito Destacado, Valor Extinto por Split/Pagamento)',
      nota: 'Veda crédito sobre operações sem extinção financeira do débito pelo fornecedor.',
    },
  ],
};

const APROFUNDAMENTO_ITENS: AprofundamentoItem[] = [
  {
    id: 'apr-lc214',
    titulo: 'Reforma Tributária — Por Fora e Não Cumulatividade',
    badge: 'LC 214/2025',
    conteudo:
      'LC 214/2025 — Arts. 12, 14 e 47 (IBS/CBS por fora e não cumulatividade). A base de cálculo do IBS e da CBS não integra a própria base nem os tributos residuais na transição, com exceção do acompanhamento da Consulta SEFA/PR nº 48/2026.',
  },
  {
    id: 'apr-nt2026',
    titulo: 'Leiaute NF-e / NFC-e & Validação XML',
    badge: 'NT 2026.008',
    conteudo:
      'A Nota Técnica 2026.008 v1.01 define os grupos IBSCBS, gTribRegular e validação de cClassTrib. Sob DEP-6, o motor nunca presume 000001 silenciosamente sem confirmação.',
  },
  {
    id: 'apr-ricms-pr',
    titulo: 'Paraná — Sublimites, Art. 16 e Anexo IX ST',
    badge: 'RICMS/PR',
    conteudo:
      'Decreto nº 7.871/2017: Antecipação Art. 16 para compras interestaduais a 4% (com opção de diferimento parcial Anexo VIII Art. 28) e ICMS-ST Entrada Art. 11 pelo binômio NCM × CEST/Segmento.',
  },
  {
    id: 'apr-nesh-rgi',
    titulo: 'Regras Gerais de Interpretação (RGI 1 a 6)',
    badge: 'NESH',
    conteudo:
      'A classificação de mercadorias segue hierarquia determinística: RGI 1 (títulos e notas legais), RGI 2/3 (incompletos, misturas, mais específica), RGI 4–5 (analogia e embalagens) e RGI 6 (subposições).',
  },
  {
    id: 'apr-split',
    titulo: 'Split Payment e Fluxo de Caixa 2027+',
    badge: 'Art. 47',
    conteudo:
      'Com Split Payment ativo, a instituição de pagamento liquida CBS/IBS automaticamente no ato do recebimento, reduzindo capital de giro imediato e acelerando a apropriação de crédito pelo adquirente.',
  },
];

export default function NormasRightSidebar({
  activeTab,
  nivel,
  empresaNome,
  empresaRegime,
  empresaUf,
  open,
  onToggle,
}: NormasRightSidebarProps) {
  // Todos os hooks no topo absoluto (scripts/hookcheck.mjs)
  const [abaAtiva, setAbaAtiva] = useState<RightSidebarTabId>('normas');
  const [copiadoId, setCopiadoId] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const tablistRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onToggle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onToggle]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const citacoes = useMemo<NormativeCitation[]>(() => {
    const abaFonte = mapearAbaParaFontes(activeTab);
    const lista = obterFontesNormativasPorAba(abaFonte);
    const temLc214 = lista.some((c) => c.id === 'lc-214-2025');
    return temLc214 ? lista : [CITACAO_REFORMA_PADRAO, ...lista];
  }, [activeTab]);

  const formulas = useMemo<MemoriaFormulaItem[]>(() => {
    return (
      MEMORIAS_POR_ABA[activeTab] || [
        {
          id: 'mem-geral-2027',
          titulo: 'Transição Reforma Tributária 2027',
          formula: 'CBS 10,40% + IBS 0,10% = 10,50%',
          nota: 'Referência padrão do sistema (editável manualmente em simulações).',
        },
        {
          id: 'mem-geral-dec',
          titulo: 'Precisão Aritmética Pericial (ADR003)',
          formula: 'DecimalHalfEven (arredondamento bancário de 2 casas finais)',
          nota: 'Elimina deriva binária IEEE-754 nos totais de nota, rateio e margem.',
        },
      ]
    );
  }, [activeTab]);

  const handleCopiar = useCallback((id: string, texto: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(texto)
      .then(() => {
        setCopiadoId(id);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          setCopiadoId(null);
          timerRef.current = null;
        }, 1800);
      })
      .catch(() => {});
  }, []);

  if (!open) {
    return null;
  }

  const tituloContexto = TITULO_ABA[activeTab] || 'Módulo Fiscal';
  const isAuditoria = activeTab === 'auditoria';
  const citacoesComplementares = isAuditoria
    ? citacoes.filter((c) => {
        const lower = `${c.id} ${c.norma}`.toLowerCase();
        return (
          !lower.includes('ricms') &&
          !lower.includes('7.871') &&
          !lower.includes('cpc 16') &&
          !lower.includes('cpc-16') &&
          !lower.includes('lc 214') &&
          !lower.includes('lc-214')
        );
      })
    : citacoes;

  return (
    <aside
      id="normasRightSidebar"
      aria-label="Painel lateral de normas, memória de cálculo e aprofundamento"
      className="st-right-sidebar st-drawer-slideover"
    >
      <div className="st-right-sidebar-header">
        <div style={{ minWidth: 0 }}>
          <div className="st-right-sidebar-eyebrow">
            {isAuditoria
              ? 'Enquadramento Legal · Entrada'
              : `Painel Técnico · ${nivel === 'senior' ? 'Sênior' : 'Gerencial'}`}
          </div>
          <h2 className="st-right-sidebar-title">{tituloContexto}</h2>
          {isAuditoria && (
            <div className="st-right-sidebar-subtitle">
              Por que parametrizar antes de ler o XML
            </div>
          )}
          {(empresaNome || empresaRegime || empresaUf) && (
            <div className="st-right-sidebar-meta">
              {empresaNome ? <span>{empresaNome}</span> : null}
              {empresaRegime ? <span className="st-badge-norma">{empresaRegime}</span> : null}
              {empresaUf ? <span className="st-badge-norma">{empresaUf}</span> : null}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onToggle}
          aria-label="Recolher painel lateral direito"
          title="Recolher painel de normas"
          className="mini st-touch-target"
          style={{ minHeight: '44px', minWidth: '44px', flexShrink: 0 }}
        >
          ✕
        </button>
      </div>

      <div
        ref={tablistRef}
        role="tablist"
        aria-label="Seções do painel técnico lateral"
        className="st-right-sidebar-tabs"
        onKeyDown={(e) => {
          const ordem: RightSidebarTabId[] = ['normas', 'memoria', 'aprofundamento'];
          const idx = ordem.indexOf(abaAtiva);
          let prox: number | null = null;
          if (e.key === 'ArrowRight') prox = (idx + 1) % ordem.length;
          else if (e.key === 'ArrowLeft') prox = (idx - 1 + ordem.length) % ordem.length;
          else if (e.key === 'Home') prox = 0;
          else if (e.key === 'End') prox = ordem.length - 1;
          if (prox !== null) {
            e.preventDefault();
            setAbaAtiva(ordem[prox]);
            tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[prox]?.focus();
          }
        }}
      >
        {(
          [
            { id: 'normas', label: 'Normas Legais' },
            { id: 'memoria', label: 'Memória de Cálculo' },
            { id: 'aprofundamento', label: 'Aprofundamento' },
          ] as const
        ).map((tab) => {
          const ativo = abaAtiva === tab.id;
          return (
            <button
              key={tab.id}
              id={`right-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={ativo}
              aria-controls={`right-panel-${tab.id}`}
              tabIndex={ativo ? 0 : -1}
              onClick={() => setAbaAtiva(tab.id)}
              className={`st-right-sidebar-tab st-touch-target ${ativo ? 'is-active' : ''}`}
              style={{ minHeight: '44px' }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div role="status" aria-live="polite" className="sr-only">
        {copiadoId ? 'Citação copiada!' : ''}
      </div>

      <div className="st-right-sidebar-body">
        {abaAtiva === 'normas' && (
          <div id="right-panel-normas" role="tabpanel" aria-labelledby="right-tab-normas" className="st-right-sidebar-section">
            {isAuditoria && (
              <>
                <details open className="st-right-accordion is-priority">
                  <summary className="st-right-accordion-summary">
                    <span className="st-right-accordion-title">
                      <span className="st-right-priority-dot" aria-hidden="true" />
                      {CITACAO_AUDITORIA_PRIORITARIA.titulo}
                    </span>
                    <span className="st-right-pill">PR</span>
                  </summary>
                  <div className="st-right-accordion-body">
                    <p className="st-right-ementa">{CITACAO_AUDITORIA_PRIORITARIA.texto}</p>
                    <div className="st-right-accordion-actions">
                      <button
                        type="button"
                        data-testid="btn-copiar-citacao-laudo"
                        className="btn primary st-touch-target"
                        style={{ minHeight: '44px', width: '100%' }}
                        onClick={() =>
                          handleCopiar(
                            CITACAO_AUDITORIA_PRIORITARIA.id,
                            CITACAO_AUDITORIA_PRIORITARIA.copiarTexto
                          )
                        }
                      >
                        {copiadoId === CITACAO_AUDITORIA_PRIORITARIA.id
                          ? 'Citação copiada!'
                          : 'Copiar citação para laudo'}
                      </button>
                    </div>
                  </div>
                </details>

                {CITACOES_AUDITORIA_SECUNDARIAS.map((sec) => (
                  <details key={sec.id} className="st-right-accordion">
                    <summary className="st-right-accordion-summary">
                      <span className="st-right-accordion-title">{sec.titulo}</span>
                    </summary>
                    <div className="st-right-accordion-body">
                      <p className="st-right-ementa">{sec.texto}</p>
                    </div>
                  </details>
                ))}
              </>
            )}

            <div className="st-right-legal-notice">
              <span aria-hidden="true">⚖️</span>
              <span>
                <b>Apoio à decisão técnica, não parecer fiscal vinculante.</b> Conferir NESH, Resoluções Gecex, RICMS/PR (Dec. 7.871/17) e LC 214/2025.
              </span>
            </div>

            <div className="st-right-formula-card" aria-label="Glossário de siglas fiscais">
              <div className="st-right-formula-title">Glossário Rápido</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <FiscalTooltip
                  term="DEP-6"
                  align="left"
                  explanation="Trava de segurança: nunca presume cClassTrib 000001 silenciosamente em Simples Nacional (CRT 1) sem confirmação explícita."
                />
                <FiscalTooltip
                  term="DAG"
                  align="left"
                  explanation="Grafo Acíclico Dirigido do Orquestrador Fiscal: executa extração XML, RFB RTC, ICMS/PR, créditos em 3 camadas e 4 regimes em cadeia."
                />
                <FiscalTooltip
                  term="ADRC-ST"
                  align="right"
                  explanation="Arquivo Digital de Recuperação, Ressarcimento e Complementação do ICMS-ST no Paraná (NPF 052/2018)."
                />
                <FiscalTooltip
                  term="cClassTrib"
                  align="right"
                  explanation="Código de Classificação Tributária de 6 dígitos da LC 214/2025 que define alíquota, redução e regime do IBS/CBS."
                />
              </div>
            </div>

            {citacoesComplementares.map((c) => {
              const textoCopia = `${c.norma} — ${c.artigo}: ${c.ementa}`;
              return (
                <details key={c.id} className="st-right-accordion">
                  <summary className="st-right-accordion-summary">
                    <span className="st-right-accordion-title">{c.norma}</span>
                    {c.esfera && <span className="st-right-pill">{c.esfera}</span>}
                  </summary>
                  <div className="st-right-accordion-body">
                    <p className="st-right-article">{c.artigo}</p>
                    <p className="st-right-ementa">{c.ementa}</p>
                    <div className="st-right-accordion-actions">
                      <button
                        type="button"
                        className="mini st-touch-target"
                        style={{ minHeight: '44px' }}
                        onClick={() => handleCopiar(c.id, textoCopia)}
                      >
                        {copiadoId === c.id ? 'Copiado ✓' : 'Copiar citação'}
                      </button>
                      {c.linkOficial && (
                        <a
                          href={c.linkOficial}
                          target="_blank"
                          rel="noreferrer"
                          className="st-right-link"
                        >
                          Fonte oficial ↗
                        </a>
                      )}
                    </div>
                  </div>
                </details>
              );
            })}
          </div>
        )}

        {abaAtiva === 'memoria' && (
          <div id="right-panel-memoria" role="tabpanel" aria-labelledby="right-tab-memoria" className="st-right-sidebar-section">
            {isAuditoria && (
              <div className="st-right-formula-card st-right-priority-card">
                <div className="st-right-formula-kicker">Ordem de Processamento</div>
                <p className="st-right-ementa">
                  1. Empresa + Regime + Finalidade definidos pelo contador → 2. Leitura XML/PDF → 3. Motor v4 calcula DIFAL, ST e De-Para sem retrabalho.
                </p>
              </div>
            )}
            {formulas.map((f) => (
              <div key={f.id} className="st-right-formula-card">
                <div className="st-right-formula-title">{f.titulo}</div>
                <code className="st-right-formula-code mono tabular-nums">{f.formula}</code>
                <p className="st-right-ementa">{f.nota}</p>
                <button
                  type="button"
                  className="mini st-touch-target"
                  style={{ minHeight: '44px', marginTop: 6 }}
                  onClick={() => handleCopiar(f.id, `${f.titulo}: ${f.formula}`)}
                >
                  {copiadoId === f.id ? 'Copiado ✓' : 'Copiar fórmula'}
                </button>
              </div>
            ))}
          </div>
        )}

        {abaAtiva === 'aprofundamento' && (
          <div id="right-panel-aprofundamento" role="tabpanel" aria-labelledby="right-tab-aprofundamento" className="st-right-sidebar-section">
            {isAuditoria && (
              <div className="st-right-formula-card st-right-priority-card">
                <div className="st-right-formula-kicker">Eliminação de Redundância</div>
                <p className="st-right-ementa">
                  Ao definir o regime e a finalidade antes do upload, os painéis pós-leitura não repetem esses seletores na tela de itens.
                </p>
              </div>
            )}
            {APROFUNDAMENTO_ITENS.map((item) => (
              <details key={item.id} className="st-right-accordion">
                <summary className="st-right-accordion-summary">
                  <span className="st-right-accordion-title">{item.titulo}</span>
                  <span className="st-right-pill">{item.badge}</span>
                </summary>
                <div className="st-right-accordion-body">
                  <p className="st-right-ementa">{item.conteudo}</p>
                </div>
              </details>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
