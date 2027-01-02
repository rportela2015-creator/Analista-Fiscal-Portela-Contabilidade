# Guia Visual & de Impacto Econômico — MargemReal Portela (Etapa 2)

**Data:** 2026-12-29 · **Status:** Proposta para aprovação (zero alterações em código de produção)  
**Conector Google Stitch MCP:** **ATIVO** (`StitchMCP` conectado; projeto criado e 4 telas geradas com o mesmo Design System institucional).  
**Base diagnóstica:** [`diagnostico-interacao-usuario.md`](../diagnostico-ux-2026-12/diagnostico-interacao-usuario.md) · [`metricas-dom.json`](../diagnostico-ux-2026-12/metricas-dom.json)

---

## 1. Protótipos Gerados no Google Stitch MCP

- **Projeto Stitch:** `MargemReal Portela — Redesign UX v9 (Etapa 2)`
  - ID: `493441100653362175`
  - Resource: `projects/493441100653362175`
  - Link: https://stitch.withgoogle.com/projects/493441100653362175
- **Design System:** `MargemReal Portela — Fiscal Cockpit` (`assets/5d3eb1d234e541b1ba66128cb8ead4f1`)
- **Manifest local:** [`stitch/stitch-manifest.json`](./stitch/stitch-manifest.json)
- **Preview Dual-Theme CSS puro (zero Tailwind):** [`prototypes/design-system-dual-theme-preview.html`](./prototypes/design-system-dual-theme-preview.html)

| # | Entrega | Screen ID (Stitch) | PNG Local | HTML Local |
|---|---|---|---|---|
| 1 | **Shell Global + Topbar 1 Linha + Sidebar por Jornada + Aba 02 Vazia Educativa** | `590b6771c9554245b4833f8c9fbc84a1` | [`01-shell-global-vazio.png`](./stitch/01-shell-global-vazio.png) | [`01-shell-global-vazio.html`](./stitch/01-shell-global-vazio.html) |
| 2 | **Aba 01 · Auditoria de Entrada (3 Camadas + Drawer Pericial)** | `8980c4e4c55a47e08ebd579bc314dd26` | [`02-aba01-auditoria-entrada.png`](./stitch/02-aba01-auditoria-entrada.png) | [`02-aba01-auditoria-entrada.html`](./stitch/02-aba01-auditoria-entrada.html) |
| 3 | **Aba 03 · Precificação & Margens (Gerencial Completo + Δ Economia R$)** | `ab5cebc3c1924ecca621ad4b3067f3d6` | [`03-aba03-precificacao.png`](./stitch/03-aba03-precificacao.png) | [`03-aba03-precificacao.html`](./stitch/03-aba03-precificacao.html) |
| 4 | **Aba 04 · Parametrização de ERP (Paginada + DEP-6 + Drawer XML)** | `37a2faad4d934ecc9fdd4b14392a8cdc` | [`04-aba04-parametrizacao-erp.png`](./stitch/04-aba04-parametrizacao-erp.png) | [`04-aba04-parametrizacao-erp.html`](./stitch/04-aba04-parametrizacao-erp.html) |

**Notas de inspeção visual para a implementação (Etapa 3):**
1. Na topbar (`1440px`), limitar a busca a `max-width: 220px` para impedir corte no nome da empresa e manter `Simples Híbrido 2027` 100% visível sem truncamento.
2. Na Aba 01, o Drawer direito (`360px`) deve operar como *slide-over* em viewports `<= 1439px` para evitar recorte horizontal da coluna `Detalhar`.
3. Na Aba 03 e demais abas com `StickyActionBar`, manter `position: fixed; bottom: 0` + `padding-bottom: 96px` no `<main>` para não cobrir KPIs em `1280×720`.

---

## 2. Tokens Cromáticos Unificados (`fiscal-dark` e `heritage-light` — Zero Tailwind)

Identidade institucional **Contabilidade Portela** (verde-oliva sóbrio `#3A4A1E` / `#5B7B35` / `#8FB85C`), mantendo `tabular-nums` (`JetBrains Mono`) em todos os valores monetários, alíquotas e códigos fiscais. Todos os contrastes abaixo foram calculados matematicamente segundo WCAG 2.1 (`>= 4,5:1` obrigatório).

### 2.1 Tema `fiscal-dark` (padrão)

| Token CSS / Papel | Foreground | Background | Razão WCAG | Nível |
|---|---|---|---:|---|
| `--ink` sobre `--bg-app` | `#F4F7F4` | `#0E1511` | **17,16:1** | AAA |
| `--ink-2` sobre `--bg-surface-card` | `#B6C2B9` | `#161D19` | **9,32:1** | AAA |
| `--ink-3` sobre `--bg-surface-subtle` | `#99A89E` | `#1C2420` | **6,39:1** | AA |
| `--portela-brand-cta` (CTA primário único) | `#0E1511` | `#8FB85C` | **8,09:1** | AAA |
| Oliva institucional profundo (chip/rank) | `#FFFFFF` | `#3A4A1E` | **9,64:1** | AAA |
| Oliva hover/secundário preenchido | `#FFFFFF` | `#4B662B` | **6,49:1** | AA |
| Oliva médio (`#5B7B35` com texto branco) | `#FFFFFF` | `#5B7B35` | **4,85:1** | AA |
| **Imposto a Recolher / Caixa** (card) | `#FBBF24` | `#161D19` | **10,28:1** | AAA |
| **Imposto a Recolher / Caixa** (tint) | `#FDE68A` | `#2D2412` | **12,28:1** | AAA |
| **Risco Bloqueante / Glosa** (card) | `#FCA5A5` | `#161D19` | **9,04:1** | AAA |
| **Risco Bloqueante / Glosa** (tint) | `#FCA5A5` | `#2D1618` | **8,93:1** | AAA |
| **Crédito / Economia R$** (card) | `#6EE7B7` | `#161D19` | **11,26:1** | AAA |
| **Crédito / Economia R$** (tint) | `#A7F3D0` | `#112920` | **12,02:1** | AAA |
| **Informativo / Norma** (tint) | `#93C5FD` | `#132234` | **8,92:1** | AAA |
| **Split Payment** (substitui `#6366F1` — antes 3,84:1!) | `#A5B4FC` | `#161D19` | **8,61:1** | AAA |

### 2.2 Tema `heritage-light` (correção integral de todas as falhas `< 4,5:1`)

| Token CSS / Papel | Antes (Etapa 1) | Novo Foreground | Novo Background | Razão WCAG | Nível |
|---|---|---|---:|---:|---|
| `--ink` sobre `--bg-app` | — | `#111812` | `#F7F8F5` | **16,94:1** | AAA |
| `--ink-2` sobre `--bg-surface-card` | — | `#3F4B41` | `#FFFFFF` | **9,15:1** | AAA |
| `--ink-3` sobre `--bg-surface-subtle` | `4,34:1` (FALHA) | `#4A574D` | `#EFF2EB` | **6,72:1** | AA |
| `--ink-3` em `.note.info` | `4,15:1` (FALHA) | `#4A574D` | `#E0F2FE` | **6,63:1** | AA |
| `--ink-3` em `.note.atencao` | `4,27:1` (FALHA) | `#4A574D` | `#FEF3C7` | **6,83:1** | AA |
| `--portela-brand-cta` (CTA primário único) | `11,08:1` | `#FFFFFF` | `#3A4A1E` | **9,64:1** | AAA |
| Topbar `.st-theme-btn` / `.st-sidebar-toggle-btn` | **`1,13:1` (CRÍTICA)** | `#F4F7F4` | `#2C3817` | **11,55:1** | AAA |
| Topbar `.st-empresa-pill` | — | `#1F2B12` | `#EFF2EB` | **13,15:1** | AAA |
| `.st-infra-pill.is-ok` | **`1,92:1` (CRÍTICA)** | `#14532D` | `#DCFCE7` | **8,30:1** | AAA |
| `.st-infra-pill.is-warn` | **`1,67:1` (CRÍTICA)** | `#78350F` | `#FEF3C7` | **8,15:1** | AAA |
| `.st-infra-pill.is-err` | **`2,77:1` (CRÍTICA)** | `#991B1B` | `#FEE2E2` | **6,80:1** | AA |
| `.res.rank` | **`1,10:1` (CRÍTICA)** | `#FFFFFF` | `#3A4A1E` | **9,64:1** | AAA |
| `.badge.ok` / `.green` / `.alta` | **`4,24:1` (FALHA)** | `#14532D` | `#DCFCE7` | **8,30:1** | AAA |
| **Imposto a Recolher / Caixa** (`.badge.amber`) | `4,51:1` (limite) | `#92400E` | `#FEF3C7` | **6,37:1** | AA |
| **Risco Bloqueante / Glosa** (`.badge.err`) | — | `#991B1B` | `#FEE2E2` | **6,80:1** | AA |
| **Informativo / Norma** (`.badge.info`) | — | `#075985` | `#E0F2FE` | **6,59:1** | AA |
| **Split Payment** | — | `#3730A3` | `#E0E7FF` | **8,06:1** | AAA |
| Acento oliva em card claro | — | `#3A4A1E` | `#EFF2EB` | **8,53:1** | AAA |

**Regra de higiene de CSS:**
- **Remover conflito `tokens.lock.css` vs `app/globals.css`** (`--color-fiscal-siscomex` `#3b82f6 !important` vs `#60a5fa`, `--color-split-payment` `#6366f1` → `#a5b4fc` no dark).
- **Proibir cores claras hardcoded** (`#fef2f2`, `#fff7ed`, `#f0fdf4`, `#eff6ff`, `#fffbeb`, `#fee2e2`) dentro de JSX/TSX; usar exclusivamente tokens CSS.
- **Zero Tailwind:** `tailwindcss` não está instalado em `package.json`; todas as 124 classes Tailwind de `EstoqueConciliacaoSpedPanel.tsx` serão substituídas por classes nativas `.st-sped-*` em `app/globals.css`.

---

## 3. Regra Fixa de Posição e Hierarquia de Botões

| Zona | O que é permitido | Limite rígido | Estilo / Alvo |
|---|---|---|---|
| **Topbar Global** (linha única `56px` em `1440×900` e `1280×720`) | Logo, Busca `Ctrl+K`, Empresa Ativa + Regime completo (sem truncar `Simples Híbrido`), Ano-Calendário global, Tema (`Claro`/`Escuro`), `Normas` | **Zero CTA verde de negócio** | `min-height: 44px`, `flex-wrap: nowrap` |
| **Sidebar Esquerda** | 4 grupos por jornada humana (`Preparar` · `Auditar & Decidir` · `Escala & Obrigações` · `Referência`) + rodapé compacto RFB (`popover`) | 9 abas (`00–08`), tecla `Home` corrigida | Indicador lateral oliva, `>= 44px` |
| **Header da Aba** | 1 único **`<h1>`**, subtítulo 1 linha, **1 dropdown `Exportar ▾`** (`secondary`) + máx. 1 link ghost contextual (`Trocar XML` / `Voltar`) | **Máx. 2 botões** | `st-btn-secondary` |
| **Dentro de Cards e Tabelas** | Ações locais (`Detalhar`, `Editar`, `Filtrar`, `Aplicar no Item`) | **PROIBIDO** usar `st-btn-primary` sólido dentro de cards | `secondary` / `ghost` / `link`, `>= 44px` |
| **`StickyActionBar` (rodapé fixo `64px`)** | Resumo 1 linha + máx. 2 secundários (`Revisar pendentes` / `Exportar ▾`) + **EXATAMENTE 1 CTA Primário** | **1 único botão sólido oliva por tela/estado** | `st-btn-primary` (`#8FB85C` dark / `#3A4A1E` light); desabilitado sempre em cinza neutro (`opacity: 0.55`) |
| **Área `<main>`** | Espaçamento reservado | `padding-bottom: 96px` obrigatório | Nunca cobrir KPIs em `1280×720` |

---

## 4. Matriz de 3 Camadas (Canvas × Tabs Internas × Drawer Lateral)

| Tela / Aba | Camada 1 — Canvas (Sempre visível, < 5s) | Camada 2 — Tabs Internas (Zero scroll infinito) | Camada 3 — Drawer Lateral Direito (Sob demanda) |
|---|---|---|---|
| **00 · Empresas** | Carteira + Empresa Ativa (regime real incl. *Simples Híbrido*) + CTA `+ Nova Empresa` | `Perfis / Vigências` \| `Dados RFB` | Form `+ Nova Empresa`, `Política de Risco v4`, telemetria PostgreSQL/Sidecars |
| **01 · Entrada XML** | Barra contextual 1 linha (Empresa, Regime/Híbrido, Ano, Finalidade 4 opções, Data PR, B2B/B2C) + **4 KPIs SSOT** (A Recolher, Críticas, CMV Total + **Unitário**, Créditos) + 1 alerta consolidado | `Resumo & Guias` \| `Itens da NF-e (paginado)` \| `Saída ERP (DE→PARA)` \| `Comparativo 4 Regimes` | 4 Pilares do item, memória passo a passo (`MVA`, `BC-ST`, `Art. 16`), `Orquestrador DAG`, Motor IA, XML/CT-e, tooltips (`DEP-6`, `DAG`, `ADRC-ST`, `cClassTrib`) |
| **02 · Lote CSV** | Onboarding neutro 3 passos (zero badges falsos) / KPIs após carga + Dropzone | `Pendências De-Para` \| `Visão Completa` \| `Auditoria v4` | Evidências por família, hash, fundamentação SPED |
| **03 · Precificação** | Barra de cenário completa (incl. *Simples Híbrido*, `destinacao`, `crtEmitente`, `modFrete` no modo Gerencial!) + **4 KPIs** (CMV, PV, Margem, **Melhor Regime + Δ R$**) | `Formação & DRE (Unit. / Lote)` \| `Comparativo 4 Regimes` *(com coluna Δ Economia R$)* | Gaveta Técnica (`CPC 16`, `Benefícios`, `Dual-Stack`, `ADRC-ST/ROT-ST`, `Mesa de Compras`, `Radar Combustíveis`, `28 Normas`) |
| **04 · Parametrização ERP** | Painel único de cenário (*Simples Híbrido* consistente!) + resumo `Aptos / DEP-6 / Bloqueantes` | `Itens do Lote (paginado)` \| `De-Para Conformidade` \| `Planilha ERP` \| `Maqueta XML` | Edição do SKU, descrição comercial real, trava `DEP-6`, campos avançados XML (`indPres`, `finNFe`, `NBS`), prévia XML |
| **07 · Crédito Estoque CBS** | 5 etapas claras + `KpiStrip` (4 KPIs) + 1 CTA na `StickyActionBar` | `Bloco A × B × 1980` \| `Escrituração (Modo A / B)` \| `Cronograma 12x` | `Conciliação SPED` (CSS nativo `.st-sped-*`!), hashes `SHA-256`, prévia TXT ISO-8859-1, `DESC_EST` + descrições |

---

## 5. Comparativo Objetivo — Antes × Depois

| Métrica | Antes (Etapa 1 — Auditado) | Depois (Meta Etapa 2 / Stitch) |
|---|---|---|
| **Topbar em `1440×900` e `1280×720`** | Quebra em **2 linhas** em 7/9 abas; trunca `SIMPLES_HIBR` | **1 linha fixa**; nome da empresa e `Simples Híbrido 2027` legíveis |
| **Altura Aba 01 (82 itens PR→PR)** | **11.228 px** (`12,48×`), 19 blocos, 445 badges, 239 botões | **~1.600–1.900 px** (`~2×`), 3 camadas paginadas |
| **Altura Aba 04 (82 itens)** | **10.986 px** (`14,82×` em `1280×720`), 55 cards, 544 badges | **~1.500–1.800 px** (`~2×`), tabela paginada + drawer |
| **CTAs primários simultâneos (Aba 01 / Aba 07 E4)** | **8–10** (Aba 01) · **5** (Aba 07 E4) · 4 barras Exportar | **1 único CTA primário** na `StickyActionBar` + 1 `Exportar ▾` |
| **Pior contraste `heritage-light`** | **`1,10:1`** (`.res.rank`), **`1,13:1`** (`.st-theme-btn`/toggle) | **`>= 6,37:1`** (AA/AAA em todos os tokens) |
| **Pior contraste `fiscal-dark`** | **`3,84:1`** (`--color-split-payment`) + banners claros `#fef2f2` | **`>= 6,39:1`** (zero flash claro no modo escuro) |
| **Tempo p/ responder CMV unitário (Aba 01)** | **> 30s** (fora da dobra na Matriz 4 Pilares) | **< 5s** (faixa `R$ 40,84 – R$ 317,47 / un` no KPI #3) |
| **Classes Tailwind mortas (`EstoqueConciliacaoSpedPanel`)** | **124 `className=`** sem `tailwindcss` instalado | **0** (100% CSS nativo em `app/globals.css`) |
| **Acessibilidade `<h1>` / Tooltips** | **`h1Count = 0`** nas 9 abas · **0** `role="tooltip"` (Abas 06–08) | **1 `<h1>` semântico por aba** + `FiscalTooltip` acessível |
| **Estado vazio Aba 02** | Badges falsos `Incompleto` (vermelho) e `Ação Necessária` (azul) | Onboarding neutro em 3 passos (zero falsos alarmes) |
| **Consistência *Simples Híbrido*** | Fragmentado em **7 pontos** (ausente em 01/05, truncado na topbar) | **100% unificado** da topbar às Abas `00–08` |
| **Descrição Aba 04 & `DEP-6`** | `ONU 1263 Tinta 3 III.` repetido + `000001` verde sob CRT 1 | Descrição comercial real + `A confirmar (DEP-6)` âmbar |
