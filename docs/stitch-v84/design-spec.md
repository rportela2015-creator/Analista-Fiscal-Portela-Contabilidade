# Design Spec — Stitch v84 (`projects/10027389379931821169`)

- **Projeto Stitch:** `10027389379931821169` (*Análise de Interface UI*) · **Base local:** `app/globals.css`, `components/ui/ItemDetailDrawer.tsx`, `components/ui/ProgressiveSection.tsx`.
- **Design Systems:** `assets/d38a83b31bf54cb5ad8cd173dad08e85` (*Heritage Fiscal* — Light) e `assets/ea4480577b504a86af3c1047e332710d` (*Fiscal Intelligence & Pricing* — Dark).
- **Telas & Docs consultados:** `d70a346b` (Painel Dark), `2fb96b3d` (Painel Com Drawer), `b059ed06` (Auditoria Revisada), `4c8a3959` (Parametrização ERP Revisada), `6437ace7` (Precificação Revisada), `2b2bc2db` (Mesa de Compras), `bf0aae4b` (Design Lock), `0d0efa4b` (Guia Aba 4).
- **Escopo de aplicação:** Etapas **M3** (Sugestor & Persistência), **M4** (Aba 4/5: Cenário da Operação + Gaveta) e **M5** (Aba 6 Precificação: Blocos A|B, Bloco C, Mesa de Compras, Gaveta).

---

## 1. Mapa de Tokens CSS (Light Heritage Fiscal + Dark WCAG AA)

Os temas `html[data-theme="fiscal-dark"]` (padrão `:root`) e `html[data-theme="heritage-light"]` já existem em `app/globals.css` com contraste **WCAG 2.1 AA** validado na E6. Preservar os valores abaixo sem sobrescritas com `!important`:

| Papel / Categoria | Token Stitch (Origem) | Dark WCAG AA (`fiscal-dark` em `globals.css`) | Light Heritage (`heritage-light` em `globals.css`) |
| :--- | :--- | :--- | :--- |
| Fundo da aplicação | `#0e1511` (`bf0aae4b` / `d70a346b`) · `#faf8ff` / `#f8f9fa` (`d38a83b3`) | `--bg-app: #0e1511` (`--bg-canvas`, `--surface-dim`) | `--bg-app: #f8f9fa` (`--bg-canvas`) — zero glare |
| Card / Painel | `#161d19` (`bf0aae4b`) · `#ffffff` (`d38a83b3`) | `--bg-surface-card: #161d19` (`--bg-card`, `--panel`) | `--bg-surface-card: #ffffff` (`--bg-card`) |
| Superfície sutil / Header tabela | `#1c2420` (`bf0aae4b`) · `#f1f5f9` | `--bg-surface-subtle: #1c2420` (`--bg-card-subtle`) | `--bg-surface-subtle: #f1f5f9` (`--surface-container`) |
| Input / `<pre>` | `#121915` (`bf0aae4b`) · `#ffffff` | `--bg-surface-input: #121915` | `--bg-surface-input: #ffffff` |
| Hover / Linha ativa | `#222c27` (`bf0aae4b`) · `#e2e8f0` | `--bg-surface-hover: #222c27` (`--bg-card-hover`) | `--bg-surface-hover: #e2e8f0` |
| Bordas estruturais | `rgba(255,255,255,0.07/0.12)` · `#cbd5e1` / `#e2e8f0` | `--border-subtle: rgba(255,255,255,0.07)` · `--border-medium: rgba(255,255,255,0.12)` | `--border-subtle: #cbd5e1` · `--border-muted: #e2e8f0` |
| Texto primário / secundário / terciário | `#f9fafb` / `#9ca3af` / `#6b7280` · `#0f172a` (`d38a83b3`) | `--ink: #f9fafb` · `--ink-2: #9ca3af` · `--ink-3: #6b7280` · `--on-surface: #dde4dd` | `--ink: #0f172a` · `--ink-2: #475569` · `--ink-3: #64748b` |
| Acento primário & CTA | `#10b981` (`ea448057`) · `#1b4332` / `#012d1d` (`d38a83b3`) | `--accent-emerald: #10b981` · `--portela-brand-cta: #10b981` + `--portela-cta-ink: #042f1c` | `--accent-forest-deep: #1b4332` · `--portela-brand-cta: #1b4332` + `--portela-cta-ink: #ffffff` |
| Acento secundário / terciário | `#52796f` · `#d8f3dc` (`d38a83b3`) · `#2d5a43` (`ea448057`) | `--accent-forest-deep: #1b4332` · `--accent-forest-medium: #2d5a43` · `--accent-emerald-bright: #34d399` | `--accent-forest-medium: #52796f` · `--accent-emerald-glow: #d8f3dc` |
| Semânticos (OK / Aviso / Erro / Info) | `#16a34a` / `#d97706` / `#dc2626` / `#0284c7` (`d38a83b3`) | `--ok: #34d399` · `--warn: #fbbf24` · `--bad: #f87171` · `--accent-blue: #3b82f6` | `--ok: #15803d` · `--warn: #b45309` · `--bad: #b91c1c` · `--accent-blue: #0369a1` |
| Glow / Fundos semânticos | `rgba(16,185,129,0.15)` · `rgba(239,68,68,0.12)` | `--accent-emerald-glow` · `--accent-amber-subtle` · `--accent-crimson-subtle` · `--accent-blue-subtle` | `#d8f3dc` · `#fef3c7` · `#fee2e2` · `#e0f2fe` |

- **Tipografia & Números (`app/globals.css`):** `--font-display` (`Space Grotesk, Plus Jakarta Sans`), `--font-body` (`Plus Jakarta Sans`), `--font-mono` (`JetBrains Mono`), `--font-serif` (`Playfair Display`, uso restrito a títulos executivos/laudos). Todo valor `R$`, `%`, NCM, CFOP e CEST usa `.tabular-nums` / `.mono` (`font-variant-numeric: tabular-nums lining-nums; font-feature-settings: "tnum" 1, "zero" 1;`). Pesos `< 400` proibidos.
- **Raios & Alvos WCAG AA:** Cards/modais `12px–14px`, inputs/botões `10px`, subcards/botões mini `8px`, chips/pílulas `9999px` (Stitch `sm 2px` / `DEFAULT 4px` / `md 6px` / `lg 8px` / `xl 12px` / `full 9999px`). Todos os controles interativos exigem `.st-touch-target` (`min-height: 44px; min-width: 44px`) e anel `:focus-visible` `2px solid #10b981` + `outline-offset: 2px`.

---

## 2. Padrão de Componentes Reutilizáveis (M3, M4 e M5)

### 2.1. Barra Horizontal Colapsável Fechada por Padrão (M4 / M5)
- **Uso:** `Cenário da Operação` (M4) e `1. Cenário Fiscal da Empresa` + `Alíquotas Aplicadas` (M5).
- **Estado inicial obrigatório:** **fechada por padrão** (`aria-expanded="false"`) em **todos** os níveis operacionais (`gerencial`, `operacional`, `senior`). *Atenção:* `ProgressiveSection.tsx` hoje força `setIsExpanded(true)` quando `currentLevel === 'senior'`; na M4/M5 adicionar prop `respectDefaultClosed?: boolean` ou estado controlado local para garantir fechamento inicial.
- **Anatomia (`.st-progressive` + `.st-context-bar`):**
  - Cabeçalho em linha única responsiva (`flex-wrap: wrap`, `gap: 10px`) exibindo título curto + **3 a 5 pílulas compactas tabulares** de resumo (Regime, UF Origem→Destino, Operação, ICMS / PIS-COFINS / IBS-CBS efetivos) + botão toggle `min-height: 44px` (`aria-expanded`, `aria-controls`).
  - Corpo colapsável (`.st-progressive-body`) renderizado somente quando expandido, contendo os seletores completos de cenário e overrides de alíquotas.

### 2.2. Card de Sugestão Determinística (M3 / M4)
- **Superfície:** `.res` / `.card` (`--bg-card`, `border: 1px solid var(--border-muted)`, `border-radius: 14px`); 1º colocado e item persistido destacam `border-color: var(--border-accent)` e borda esquerda `4px solid var(--accent-emerald)`.
- **Estrutura interna:**
  1. Cabeçalho: badge de ranking `#1`, `#2`, `#3` (`.res.rank.first` para topo) ordenado por **evidência legal determinística**, código fiscal em `.ncm-code` (`--font-mono`, tabular) e descrição da mercadoria/regra.
  2. Faixa de evidências legais: citações curtas (RGI 1–6, NESH, RICMS/PR, LC 214/25) em `.st-badge-norma` ou `.note` sem poluir o título principal.
  3. Ações à direita (`min-height: 44px`): botão primário `.st-btn-primary` / `button.btn` com rótulo **`Escolher e Persistir`**; após persistência, exibe selo **`Acerto Persistido`** (`.badge.ok` / `.selo-oficial` com check SVG) e alterna CTA para estado confirmado/alterar.

### 2.3. Gaveta Lateral Direita Recolhível (M4 / M5)
- **Base obrigatória:** reutilizar `components/ui/ItemDetailDrawer.tsx` (`.st-drawer-root`, `.st-drawer-panel`, `width: min(540px, 100vw)`).
- **Acessibilidade obrigatória:**
  - Botão disparador na barra da aba com `aria-expanded={isOpen}` e `aria-controls="drawer-panel-..."` (`min-height: 44px`).
  - Painel com `role="dialog"`, `aria-modal="true"`, `aria-labelledby="drawer-title"`, fechamento por tecla **`Esc`** ou clique no backdrop, foco inicial no botão fechar e retorno automático do foco ao disparador ao fechar.
  - Navegação de abas internas com `role="tablist"` e suporte a `ArrowLeft` / `ArrowRight` / `Home` / `End`.
- **Conteúdo na M5 (3 módulos via `tabs` ou acordeões `<details className="fold">`):**
  1. `Contrato Canônico CPC 16 R1` (`PrecificarEntradaCpc16Card`)
  2. `Detecção Automática de Benefícios Fiscais`
  3. `Simulador Dual-Stack 2027` (`PrecificarDualStack2027Card`)
- **Conteúdo na M4:** `Ficha NCM`, `Catálogo de Normas` (com botão *Copiar Citação para Laudo*) e `Contrato ERP / Schema`.

### 2.4. Grade `Bloco A | Bloco B` Lado a Lado (M5)
- **Classe sugerida (`.st-blocos-ab-grid`):**
  ```css
  .st-blocos-ab-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
  @media (max-width: 1023px) { .st-blocos-ab-grid { grid-template-columns: 1fr; } }
  ```
- **Regra:** Bloco A (Custo Real / Entrada CPC 16) à esquerda e Bloco B (Formação de Preço & Margens / DRE) à direita em desktop (`>= 1024px`), empilhando em coluna única abaixo de `1024px`. Ambos devem usar `min-width: 0` para evitar estouro horizontal de tabelas e cifras tabulares.

### 2.5. Destaque `Mesa de Compras` + Aviso Legal `⚖️` na Última Posição Absoluta (M4 / M5)
- **Ordem vertical canônica da Aba 6 (M5):**
  1. Barra horizontal colapsável fechada (`1. Cenário Fiscal da Empresa` + `Alíquotas Aplicadas`) + gatilho da gaveta lateral direita.
  2. Grade `Bloco A | Bloco B` lado a lado.
  3. `Bloco C` (Decomposição de Preço, Margem Líquida e Split Payment).
  4. **`Mesa de Compras` imediatamente abaixo do Bloco C:** card destacado (`border: 1px solid var(--border-accent)`, topo com `.st-badge-norma` e comparativo de custo efetivo aterrissado entre fornecedores/regimes).
  5. **Aviso Legal `⚖️` na última posição absoluta da página:** único bloco `.disclaimer` sem botão de dispensar (`margin: 16px 0 0`), obrigatoriamente o **último elemento no fluxo** da aba (acima apenas da `StickyActionBar` fixa inferior, quando existir).

---

## 3. Conflitos Stitch vs. Requisitos do Usuário (Prevalece o Usuário)

| Ponto de Divergência | O que o Stitch (`10027389379931821169`) sugeriu | Requisito Mandatório (Prevalece) |
| :--- | :--- | :--- |
| **Tema único vs. Dual-theme** | `assets/d38a83b3` define Light único (`#faf8ff`); `bf0aae4b` e `ea448057` impõem Dark estrito. | Manter **dual-theme** em `app/globals.css` (`fiscal-dark` padrão + `heritage-light` alternável) preservando contraste WCAG AA da E6. |
| **Cenário / Alíquotas na lateral** | `6437ace7` e `2b2bc2db` exibem `1. Cenário Fiscal` e `Alíquotas Aplicadas` abertos numa coluna esquerda fixa; `4c8a3959` mantém cenário expandido. | **Barra horizontal colapsável fechada por padrão** com resumo compacto em pílulas (`Cenário da Operação` na M4; `1. Cenário Fiscal` e `Alíquotas Aplicadas` na M5). |
| **Posição de Bloco A, B e C** | `6437ace7` e `2b2bc2db` colocam Bloco B → Bloco C → Bloco A abaixo. | Grade **`Bloco A | Bloco B` lado a lado** (`repeat(2, minmax(0, 1fr))` / empilhado `< 1024px`) seguida pelo **Bloco C**. |
| **CPC 16, Benefícios e Dual-Stack 2027** | `6437ace7` e `2b2bc2db` renderizam os 3 blocos inline antes da Mesa de Compras, deixando o drawer só com normas/métricas. | Mover os 3 módulos para a **gaveta lateral direita recolhível** (`ItemDetailDrawer`), aproximando a **Mesa de Compras** logo abaixo do Bloco C. |
| **Posição do aviso legal `⚖️`** | `6437ace7`/`2b2bc2db` exibem aviso no topo (~21%) com botão *Dispensar*; `4c8a3959` coloca `<aside>` âmbar a ~64% antes do fim. | Aviso legal `⚖️` fixado na **última posição absoluta da página**, não dispensável. |
| **Sugestões de classificação** | `4c8a3959` traz apenas chips estáticos `Sugestões NESH`. | **Card de Sugestão Determinística** com ranking por evidência legal, botão `Escolher e Persistir` e selo `Acerto Persistido`. |
| **Tokens raw / Tailwind / `!important`** | `bf0aae4b` sugere `!important`; `ea448057` usa `#0B0F17`/`#111827` e header `80px`. | Usar CSS nativo de `app/globals.css` sem `!important`, superfícies `#0e1511`/`#161d19`, header `64px` e tokens AA da E6. |
