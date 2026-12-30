# Redesign UX v9 (MargemReal Portela) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Executar em 4 ondas cirúrgicas (A → B → C → D) o redesign UX validado no Google Stitch MCP (`projects/493441100653362175`), corrigindo contrastes `heritage-light`, Tailwind morto na Aba 07, fragmentação do *Simples Híbrido*, sobrecarga das Abas 01/03/04, estados vazios falsos e acessibilidade (`<h1>`, tooltips, alvos `>= 44px`).

**Architecture:** Evolução incremental sobre a arquitetura Next.js 16 / React 19 / CSS puro já existente (`app/globals.css` + `tokens.lock.css`), preservando integralmente os motores fiscais (`lib/fiscal/*`, `lib/custos.ts`, `lib/precificacao.ts`) e a fronteira `DEP-1` (zero `node:*` em `components/**` e `lib/fiscal/*`). Cada onda altera exclusivamente sua fatia de UI/tokens e termina com suíte de regressão verde (`typecheck`, `hookcheck`, `tests/ux-*.test.mjs`, `scripts/ui-smoke.mjs`).

**Tech Stack:** Next.js 16.3.4, React 19, TypeScript, CSS Custom Properties nativo (**ZERO Tailwind**), Node Test Runner (`node scripts/test.mjs`), JSDOM (`scripts/ui-smoke.mjs`), `scripts/hookcheck.mjs`.

**Spec:** [`guia-visual-impacto-economico.md`](./guia-visual-impacto-economico.md) · [`diagnostico-interacao-usuario.md`](../diagnostico-ux-2026-12/diagnostico-interacao-usuario.md) · [`stitch/stitch-manifest.json`](./stitch/stitch-manifest.json)

## Global Constraints

- **Windows PowerShell 5.1:** NUNCA usar `&&` ou `||`; usar `;` ou linhas separadas.
- **Proteção de dados e regras:** NÃO alterar `rules/rules.json`, `public/data/*`, `data/db/empresas-store.json`, `db/migrations/*` nem `.env.local`.
- **Zero Tailwind:** proibido introduzir classes utilitárias Tailwind (`tailwindcss` não está em `package.json`).
- **Fronteira `DEP-1` e `hookcheck`:** zero imports `node:*` em `lib/fiscal/*`, `lib/types/*` e `components/**`; manter ordem fixa de React Hooks (`node scripts/hookcheck.mjs` = 0 violações).
- **Contraste e Ergonomia:** todo par foreground/background `>= 4,5:1` nos dois temas (`fiscal-dark` e `heritage-light`); todos os botões/inputs/summaries interativos com `min-height: 44px`; `<h1>` único por aba; `padding-bottom: 96px` no `<main>`.
- **Hierarquia de botões:** exatamente **1 `st-btn-primary`** por tela/estado (na `StickyActionBar`); exportações unificadas em `<ExportMenuDropdown />`; botões desabilitados em cinza neutro (`opacity: 0.55`).
- **DEP-6:** nunca presumir `cClassTrib = '000001'` silenciosamente em `Simples Nacional (CRT 1)`.

## Review Focus

1. **Topbar sem truncamento em `1280×720` e `1440×900`:** nomes longos de empresa + `Simples Híbrido 2027` + `Ano: 2027` não podem quebrar em 2 linhas nem truncar o rótulo do regime para `SIMPLES_HIBR`.
2. **Drawer lateral em `1280×720`–`1439px`:** abrir o detalhe de item na Aba 01 ou edição SKU na Aba 04 não pode recortar a coluna de ação da tabela (`Detalhar` / `Editar`); usar modo *slide-over* em `< 1440px`.
3. **Preservação de contratos de testes existentes:** `tests/ux-auditoria-entrada-niveis.test.mjs`, `tests/ux-precificacao-empresas-niveis.test.mjs`, `tests/ux-classificar-lote-reforma-niveis.test.mjs` e `scripts/ui-smoke.mjs` verificam strings literais (`Item / Cód.`, `btn-inspect`, `order 0..8`) — manter compatibilidade ou atualizar explicitamente no mesmo commit da onda.
4. **Regra `DEP-6` e descrições reais na Aba 04:** ao receber 82 itens da NF-e Eucatex, o fallback de descrição comercial não pode copiar `infCpl`/transporte perigoso (`ONU 1263 Tinta 3 III.`) no lugar de `prod.xProd`, e `cClassTrib` deve aparecer como `A confirmar (DEP-6)` quando não confirmado.
5. **Reconciliação de KPIs na Aba 01 (SSOT):** `KpiStrip`, `CPC 16`, `DIFAL` e `StickyActionBar` devem ler exatamente a mesma contagem de glosas/créditos (sem `R$ 0,00` divergindo nem `80 vs 79 glosas`).

---

## Onda A — Design System, `heritage-light`, Topbar 1 Linha, Sidebar por Jornada & Tailwind Morto (Aba 07)

**Impacto em testes existentes:** `scripts/ui-entry.tsx` (linhas 177–212: atualizar ordem e rótulo `7 · Crédito Estoque CBS` + asserção `h1`), `tests/ux-release-v7-integridade.test.mjs`.

### Task A1: Unificar tokens oliva Portela e corrigir contrastes `heritage-light` / `fiscal-dark`
**Files:**
- Modify: `tokens.lock.css:1-47`
- Modify: `app/globals.css:1-180,280-560,1295-1410,1950-2040,2430-2470,2715-2735,2850-2865`
- Test: `tests/ux-redesign-onda-a-design-system.test.mjs` (Create)

**Interfaces:**
- Produces: tokens CSS unificados (`--portela-brand-cta`, `--portela-cta-ink`, `--olive-deep`, `--olive-mid`, `--color-split-payment`, `--amber-*`, `--crimson-*`, `--emerald-*`, `--info-*`), overrides `html[data-theme="heritage-light"]` para `.st-theme-btn`, `.st-sidebar-toggle-btn`, `.st-infra-pill`, `.res.rank`, `.badge.ok`, `--ink-3`, classes nativas `.st-sped-*` para Aba 07 e `min-height: 44px` em `.st-header-cta`, `.st-normas-toggle-btn`, `.st-right-accordion-summary`, `summary`.

- [ ] **Step 1: Escrever teste falhando em `tests/ux-redesign-onda-a-design-system.test.mjs`** — validar presença de overrides `html[data-theme="heritage-light"]` para `.st-theme-btn`, `.st-sidebar-toggle-btn`, `.st-infra-pill`, `.res.rank`, `.badge.ok` (`#14532d`/`#dcfce7`), `--color-split-payment` atualizado (`#a5b4fc`), `padding-bottom: 96px` no `<main>` e ausência de `#3b82f6 !important` conflitante em `tokens.lock.css`.
- [ ] **Step 2: Rodar teste** — `node scripts/test.mjs tests/ux-redesign-onda-a-design-system.test.mjs` → Esperado: FAIL.
- [ ] **Step 3: Atualizar `tokens.lock.css` e `app/globals.css`** aplicando exatamente a tabela de tokens da Seção 2 do [`guia-visual-impacto-economico.md`](./guia-visual-impacto-economico.md) e adicionando as classes `.st-sped-panel`, `.st-sped-grid`, `.st-sped-field`, `.st-sped-input`, `.st-sped-check`, `.st-sped-tabs`, `.st-sped-tab`.
- [ ] **Step 4: Rodar teste** — `node scripts/test.mjs tests/ux-redesign-onda-a-design-system.test.mjs` → Esperado: PASS.

### Task A2: Eliminar as 124 classes Tailwind mortas em `EstoqueConciliacaoSpedPanel.tsx`
**Files:**
- Modify: `components/estoque-cbs/EstoqueConciliacaoSpedPanel.tsx`
- Test: `tests/ux-redesign-onda-a-design-system.test.mjs` (estender)

**Interfaces:**
- Consumes: classes `.st-sped-*`, `.st-btn-secondary`, `.st-btn-primary`, `.badge` criadas em `app/globals.css` (Task A1).

- [ ] **Step 1: Adicionar asserção ao teste** garantindo zero ocorrências de utilitários Tailwind (`min-h-[44px]`, `grid-cols-`, `space-y-`, `bg-[var(`, `rounded-md`, `px-4 py-2`, `h-5 w-5`) em `components/estoque-cbs/EstoqueConciliacaoSpedPanel.tsx`.
- [ ] **Step 2: Rodar teste** → Esperado: FAIL.
- [ ] **Step 3: Substituir todas as classes Tailwind pelas classes nativas `.st-sped-*`** mantendo 100% da lógica de upload/conciliação e `min-height: 44px` em botões, inputs, checkboxes e tabs.
- [ ] **Step 4: Rodar `node scripts/test.mjs tests/ux-redesign-onda-a-design-system.test.mjs tests/estoque-cbs-ui.test.mjs`** → Esperado: PASS.

### Task A3: Topbar em 1 linha, Sidebar por jornada humana, `<h1>` único, bug `Home` e `SIMPLES_HIBRIDO` na topbar
**Files:**
- Modify: `app/page.tsx`
- Modify: `scripts/ui-entry.tsx:177-212`
- Modify: `tests/ux-release-v7-integridade.test.mjs`
- Test: `tests/ux-redesign-onda-a-design-system.test.mjs` (estender)

**Interfaces:**
- Produces: `regimeBadgeLabel` tratando `SIMPLES_HIBRIDO`/`SIMPLES_HIBRIDO_REGULAR` → `'Simples Híbrido'`; `<select>` global de Ano-Calendário (`2026 | 2027 | 2029 | 2033`) despachando evento `ano_calendario_global_changed`; sidebar agrupada (`Preparar`, `Auditar & Decidir`, `Escala & Obrigações`, `Referência`); rótulo `7 · Crédito Estoque CBS`; `<h1>` único renderizado para a aba ativa; correção do handler `Home` no `tablist` (`if (e.target.closest('[role="tab"]'))`).

- [ ] **Step 1: Adicionar testes** verificando: `SIMPLES_HIBRIDO` em `regimeBadgeLabel`, 4 grupos na sidebar, rótulo `7 · Crédito Estoque CBS`, presença de `<h1>`, `Home` restrito ao `tablist` e topbar `flex-wrap: nowrap`.
- [ ] **Step 2: Rodar teste** → Esperado: FAIL.
- [ ] **Step 3: Editar `app/page.tsx`** consolidando a topbar em linha única (`[Logo] [Busca Ctrl+K] [Empresa + Regime completo] [Ano] [Claro/Escuro] [Normas]`), removendo o CTA verde de negócio da topbar (`HEADER_CTA_POR_ABA`), movendo o status RFB para o rodapé compacto da sidebar (popover) e corrigindo `Home`.
- [ ] **Step 4: Atualizar `scripts/ui-entry.tsx:177-212` e rodar verificação da Onda A:**
  - `node scripts/hookcheck.mjs`
  - `npm run typecheck`
  - `node scripts/test.mjs tests/ux-redesign-onda-a-design-system.test.mjs tests/ux-release-v7-integridade.test.mjs`
  - `node scripts/ui-smoke.mjs`

---

## Onda B — Unificação dos 7 Pontos do *Simples Híbrido*, Configurações Globais & Estados Vazios Educativos

**Impacto em testes existentes:** `tests/ux-classificar-lote-reforma-niveis.test.mjs`, `tests/ux-precificacao-empresas-niveis.test.mjs`, `tests/ux-fundacao-componentes.test.mjs`, `scripts/ui-entry.tsx`.

### Task B1: Unificar *Simples Híbrido* e nomenclatura em todos os 7 elos
**Files:**
- Modify: `components/CadastroEmpresas.tsx:871-1149,1588-1702`
- Modify: `components/AuditoriaEntrada.tsx:650,820-828`
- Modify: `components/auditoria/AuditoriaUploadPanel.tsx:65-69,130-143`
- Modify: `components/ParametrizacaoERP.tsx:78-84,100-101`
- Modify: `components/parametrizar/ParametrizarCenarioFormCard.tsx:264,401-413`
- Modify: `components/parametrizar/parametrizar-helpers.ts:80-84`
- Modify: `components/Classificar.tsx:163-171,562-566`
- Modify: `components/ApuracaoAssistidaRfb.tsx:741,1342`
- Modify: `components/estoque-cbs/EstoqueConfiguracaoPanel.tsx:63-66,445-446`
- Test: `tests/ux-redesign-onda-b-simples-hibrido-estados-vazios.test.mjs` (Create)

**Interfaces:**
- Produces: rótulo canônico `'Simples Híbrido (IBS/CBS por fora)'` / enum `'SIMPLES_HIBRIDO'` propagado de `useEmpresaAtiva.contextoTemporal` até Abas `00–08` sem perda nem truncamento.

- [ ] **Step 1: Escrever teste falhando** verificando que todos os 7 componentes expõem opção de *Simples Híbrido* e que `ROTULO_REGIME_RESUMO` não mapeia `simples_hibrido` para `'Simples Nacional (CRT 1)'`.
- [ ] **Step 2: Rodar teste** → Esperado: FAIL.
- [ ] **Step 3: Atualizar os 9 arquivos** (expondo checkbox `simplesOptanteHibrido2027` fora de `minLevel="senior"` na Aba 00; lendo `contextoTemporal` em `AuditoriaEntrada`; adicionando opção nos selects das Abas 01/04/05; unificando rótulos nas Abas 06/07).
- [ ] **Step 4: Rodar teste** → Esperado: PASS.

### Task B2: Propagar Ano-Calendário global, remover `70/20/10` hardcoded e corrigir estados vazios falsos
**Files:**
- Modify: `components/Reforma.tsx:233-248`
- Modify: `components/Lote.tsx:1371-1430`
- Modify: `components/precificar/precificar-helpers.ts:842`
- Modify: `components/parametrizar/useParametrizarEstado.ts:108-112`
- Modify: `components/AuditoriaEntrada.tsx` (consumir `useCenarioFiscalPersistido` / evento `ano_calendario_global_changed`)
- Test: `tests/ux-redesign-onda-b-simples-hibrido-estados-vazios.test.mjs` (estender)

- [ ] **Step 1: Adicionar testes** garantindo: (a) `Reforma.tsx` não contém `regularPct: 70, warningPct: 20, riskPct: 10`; (b) `Lote.tsx` com `itens.length === 0` exibe onboarding neutro em 3 passos sem `Incompleto` nem `Ação Necessária`; (c) `Precificar` e `Parametrizar` exibem aviso explícito quando não há NF-e importada (em vez de injetar silenciosamente `ITEM_PADRAO` / `"Cadeira de escritório..."`); (d) `AuditoriaEntrada` reage ao evento global de Ano-Calendário.
- [ ] **Step 2: Rodar teste** → Esperado: FAIL.
- [ ] **Step 3: Implementar as correções nos 5 arquivos.**
- [ ] **Step 4: Rodar verificação da Onda B:**
  - `node scripts/hookcheck.mjs`
  - `npm run typecheck`
  - `node scripts/test.mjs tests/ux-redesign-onda-b-simples-hibrido-estados-vazios.test.mjs tests/ux-classificar-lote-reforma-niveis.test.mjs tests/ux-fundacao-componentes.test.mjs`
  - `node scripts/ui-smoke.mjs`

---

## Onda C — Aglutinação da Aba 01 (3 Camadas, Meta < 30s) & Drawer Lateral Direito

**Impacto em testes existentes:** `tests/ux-auditoria-entrada-niveis.test.mjs` (preservar `useNivelOperacional`, `ItemDetailDrawer`, `LegalCitationBlock`, 7 colunas e `btn-inspect`), `tests/v892-p0-p1-fluxo-paridade-ux.test.mjs`, `tests/v892-etapa3-ui-exportadores-erp-saida.test.mjs`.

### Task C1: Criar componentes compartilhados `<ExportMenuDropdown />` e `<FiscalTooltip />`
**Files:**
- Create: `components/ui/ExportMenuDropdown.tsx`
- Create: `components/ui/FiscalTooltip.tsx`
- Modify: `components/ui/index.ts`
- Test: `tests/ux-redesign-onda-c-aba01-3camadas.test.mjs` (Create)

**Interfaces:**
- Produces:
  - `ExportMenuDropdown({ items: { id: string; label: string; onSelect: () => void; disabled?: boolean }[]; disabled?: boolean; label?: string })` (alvos `>= 44px`, teclado `Escape`/setas).
  - `FiscalTooltip({ term: string; explanation: string; children?: ReactNode })` (`role="tooltip"`, `aria-describedby`, abre por hover **e** clique/foco).

- [ ] **Step 1: Escrever testes unitários/estáticos** cobrindo acessibilidade `role="tooltip"`, `aria-describedby`, `minHeight: 44px` e zero `node:*`.
- [ ] **Step 2: Rodar teste** → Esperado: FAIL.
- [ ] **Step 3: Criar `ExportMenuDropdown.tsx` e `FiscalTooltip.tsx` e exportar em `components/ui/index.ts`.**
- [ ] **Step 4: Rodar teste** → Esperado: PASS.

### Task C2: Remover cores claras hardcoded e unificar 4 KPIs SSOT (com CMV unitário acima da dobra)
**Files:**
- Modify: `components/AuditoriaEntrada.tsx:1650-1715,2270-2505,2669-2740`
- Modify: `components/auditoria/AuditoriaDifalResumoCard.tsx:155-248`
- Modify: `components/auditoria/DemonstrativoIncidenciasCard.tsx:110-155,200-320`
- Modify: `components/auditoria/DemonstrativoItemDetalhe.tsx:115-125`
- Modify: `components/auditoria/AuditoriaUploadPanel.tsx:65-75,100-303`
- Modify: `components/auditoria/AuditoriaBarraExportacao.tsx:360-435,500-666`
- Test: `tests/ux-redesign-onda-c-aba01-3camadas.test.mjs` (estender)

- [ ] **Step 1: Adicionar testes** garantindo: zero `#fef2f2`, `#fff7ed`, `#f0fdf4`, `#eff6ff` hardcoded nos componentes acima; `KpiStrip` exibindo faixa de CMV unitário + ST retida na origem acima da dobra; mesma fonte SSOT para glosas/créditos entre `KpiStrip` e `StickyActionBar`; barra contextual unificada (Finalidade com 4 opções pré e pós-upload, Data Entrada PR, Perfil B2B/B2C, `Parâmetros Avançados`).
- [ ] **Step 2: Rodar teste** → Esperado: FAIL.
- [ ] **Step 3: Implementar refatoração cirúrgica nos 6 arquivos**, substituindo as 4 barras de exportação por `<ExportMenuDropdown />` e mantendo apenas **1 `st-btn-primary`** na `StickyActionBar` (`Avançar para Precificação →`).
- [ ] **Step 4: Rodar teste** → Esperado: PASS.

### Task C3: Camada 2 em abas internas paginadas + Camada 3 no Drawer Lateral com 4 Pilares
**Files:**
- Modify: `components/AuditoriaEntrada.tsx:2508-2665`
- Modify: `components/TabelaItensExtracao.tsx`
- Modify: `components/ui/NormasRightSidebar.tsx`
- Test: `tests/ux-redesign-onda-c-aba01-3camadas.test.mjs` (estender)

- [ ] **Step 1: Adicionar testes** verificando abas internas (`Resumo & Guias`, `Itens da NF-e`, `Saída ERP (DE→PARA)`, `Comparativo 4 Regimes`), paginação de itens (`<= 20` linhas por página — fim dos `11.228 px` com 82 itens), drawer direito *slide-over* em `< 1440px` com glossário (`DEP-6`, `DAG`, `ADRC-ST`, `cClassTrib`) via `FiscalTooltip`.
- [ ] **Step 2: Rodar teste** → Esperado: FAIL.
- [ ] **Step 3: Implementar abas internas, paginação e drawer** preservando integralmente o contrato de `tests/ux-auditoria-entrada-niveis.test.mjs` (`Item / Cód.`, `btn-inspect`, `ItemDetailDrawer`, `LegalCitationBlock`).
- [ ] **Step 4: Rodar verificação da Onda C:**
  - `node scripts/hookcheck.mjs`
  - `npm run typecheck`
  - `node scripts/test.mjs tests/ux-redesign-onda-c-aba01-3camadas.test.mjs tests/ux-auditoria-entrada-niveis.test.mjs tests/v892-p0-p1-fluxo-paridade-ux.test.mjs tests/v892-etapa3-ui-exportadores-erp-saida.test.mjs`
  - `node scripts/ui-smoke.mjs`

---

## Onda D — Refino das Abas 03 (Precificação) e 04 (Parametrização ERP) + Higienização Final Abas 06/07

**Impacto em testes existentes:** `tests/ux-precificacao-empresas-niveis.test.mjs`, `tests/v880-f4-fatiamento-ui-release.test.mjs`, `tests/de-para-ui-erp-lote.test.mjs`, `scripts/ui-entry.tsx`.

### Task D1: Refino da Aba 03 (`Precificação & Margens`)
**Files:**
- Modify: `components/Precificar.tsx`
- Modify: `components/precificar/PrecificarExportacaoBar.tsx`
- Modify: `components/precificar/PrecificarCenarioCard.tsx`
- Modify: `components/precificar/PrecificarSplitPaymentCard.tsx`
- Modify: `components/precificar/PrecificarDualStack2027Card.tsx`
- Test: `tests/ux-redesign-onda-d-precificar-parametrizar.test.mjs` (Create)

- [ ] **Step 1: Escrever teste falhando** verificando: `destinacao`/`crtEmitente`/`modFrete` acessíveis no modo Gerencial; reconciliação do rótulo `Regime Sincronizado` (sem contradição com `Regime Ativo Conectado`); coluna explícita `Δ Economia` na tabela dos 4 regimes; ausência do fundo verde integral no Bloco B; `ExportMenuDropdown` único e CTA `Ir para Parametrização ERP →` (corrigindo `Exportar / Aplicar Tabela`).
- [ ] **Step 2: Rodar teste** → Esperado: FAIL.
- [ ] **Step 3: Atualizar os 5 arquivos da Aba 03.**
- [ ] **Step 4: Rodar teste** → Esperado: PASS.

### Task D2: Refino da Aba 04 (`Parametrização de ERP`) e trava `DEP-6`
**Files:**
- Modify: `components/Parametrizar.tsx`
- Modify: `components/parametrizar/ParametrizarCenarioFormCard.tsx`
- Modify: `components/parametrizar/ParametrizarLoteCard.tsx`
- Modify: `components/parametrizar/ParametrizarItemSugestoesCard.tsx`
- Modify: `components/parametrizar/ParametrizarResultadoErpCard.tsx`
- Modify: `components/ParametrizacaoERP.tsx:100-120`
- Test: `tests/ux-redesign-onda-d-precificar-parametrizar.test.mjs` (estender)

- [ ] **Step 1: Adicionar testes** garantindo: eliminação do fallback de descrição `ONU 1263 Tinta 3 III.` em favor de `prod.xProd` real; zero fallback silencioso `cClassTrib = '000001'` em `ParametrizacaoERP.tsx` e `Classificar.tsx` (exibir `A confirmar (DEP-6)` âmbar sob CRT 1); paginação de 10 itens/página no lote; painel único de cenário (fim da duplicação Barra Rápida × Form Expandido); `StickyActionBar` com 1 CTA (`Exportar Carga ERP`).
- [ ] **Step 2: Rodar teste** → Esperado: FAIL.
- [ ] **Step 3: Implementar as alterações nos 6 arquivos.**
- [ ] **Step 4: Rodar teste** → Esperado: PASS.

### Task D3: Higienização final das Abas 06, 07 e 08 + Bateria Completa
**Files:**
- Modify: `components/ApuracaoAssistidaRfb.tsx:1050-1100,2100-2125`
- Modify: `components/estoque-cbs/EstoqueConfiguracaoPanel.tsx`
- Modify: `components/estoque-cbs/EstoqueSaneamentoPanel.tsx:620-632`
- Modify: `components/estoque-cbs/EstoqueSaneamentoDrawer.tsx:702-714`
- Modify: `components/Regras.tsx:533`
- Test: `tests/ux-redesign-onda-d-precificar-parametrizar.test.mjs` (estender)

- [ ] **Step 1: Adicionar testes** cobrindo: unificação de `Exportar Laudo HTML` na Aba 06 (`ExportMenuDropdown`); padronização de datas `DD/MM/AAAA` na Aba 07; código + descrição nos `<select>` de `DESC_EST`; `input#update-token` com `minHeight: '44px'` em `Regras.tsx`.
- [ ] **Step 2: Rodar teste** → Esperado: FAIL.
- [ ] **Step 3: Aplicar as correções cirúrgicas nos 5 arquivos.**
- [ ] **Step 4: Rodar bateria completa de encerramento:**
  - `node scripts/hookcheck.mjs`
  - `npm run typecheck`
  - `npm test`
  - `node scripts/ui-smoke.mjs`
  - `npm run build`
- [ ] **Step 5: Re-auditoria visual no browser (`1440×900` e `1280×720`, `fiscal-dark` e `heritage-light`)** confirmando `scrollHeight` reduzido, contraste `>= 4,5:1`, `h1Count = 1` em todas as 9 abas e zero regressão funcional.

---

## Self-Review
- **Cobertura da spec:** Todas as 4 entregas do prompt (Shell/Topbar/Sidebar/Botões, Aba 01 em 3 camadas, Abas 03/04, e Correções Globais `heritage-light` + Estados Vazios + Tailwind morto Aba 07) estão mapeadas em Tasks A1–D3 com caminhos exatos e comandos verificáveis.
- **Consistência de interfaces:** `ExportMenuDropdown`, `FiscalTooltip`, `regimeBadgeLabel`, `ano_calendario_global_changed`, `.st-sped-*` e `DEP-6` usam nomes idênticos entre ondas.
- **Proporção:** Documento conciso com decisões explícitas de arquitetura/contrato, sem transcrever corpos de funções inteiros.
- **Review Focus:** Todos os 5 riscos críticos (truncamento `1280×720`, drawer *slide-over*, contratos dos testes `ux-*.test.mjs`, `ONU 1263`/`DEP-6`, SSOT de KPIs Aba 01) têm testes dedicados em suas tarefas donas.
