# Diagnóstico UX & Cognitive Walkthrough — MargemReal Portela

**Data:** 2026-12-29 · **Escopo:** Etapa 1 (100% diagnóstico, zero alterações em código de produção)  
**Aplicação auditada:** `http://127.0.0.1:3091` (build de produção Next.js 16.3.4)  
**Diretório de artefatos:** `docs/ux-audit/diagnostico-ux-2026-12/`  
**Métricas brutas:** [`metricas-dom.json`](./metricas-dom.json) · **Capturas:** [`screenshots/`](./screenshots/) (18 PNGs)

---

## Status de Ferramentas, Conectores e Skills

| Ferramenta / Conector / Skill | Status nesta sessão | Uso / Fallback adotado |
|---|---|---|
| **Browser do Antigravity (`browser`)** | **ATIVO** | Navegação real nas 9 abas (`00–08`) em `http://127.0.0.1:3091`, upload dos 2 XMLs reais, 18 screenshots em `1440×900` e `1280×720`, temas `fiscal-dark` e `heritage-light`, e telemetria DOM estruturada. *(Limitação do Worker isolado: `page.evaluate/getComputedStyle` indisponível — contrastes calculados matematicamente sobre `app/globals.css` e `tokens.lock.css` e conferidos visualmente nos PNGs.)* |
| **Playwright / Chrome DevTools MCP** | **INDISPONÍVEL** | `playwright` não consta em `package.json`; Chrome DevTools MCP não está conectado nesta sessão. Coberto pelo subagente `browser` integrado + auditoria estática de DOM/CSS. |
| **`ui-ux-pro-max`** | **INDISPONÍVEL** | Skill não instalada neste ambiente. Fallback explícito aplicando heurísticas equivalentes de densidade visual, hierarquia de informação, Lei de Fitts (alvos `≥ 44px`), saliência econômica e divulgação progressiva em 3 camadas. |
| **`@a11y-debugging`** | **ATIVO** | Aplicado sobre landmarks, `<h1>`, `<label>`, tooltips, contraste WCAG 2.1 AA/AAA e navegação por teclado. |
| **`dispatching-parallel-agents`** | **ATIVO** | 4 agentes executados em paralelo: `browser` ao vivo + `Agente A` (Abas 00–01), `Agente B` (Abas 02–05) e `Agente C` (Abas 06–08 & Design System). |
| **`verification-before-completion`** | **ATIVO** | Todos os achados ancorados em `arquivo:linha`, métricas DOM e/ou screenshot real em `screenshots/`. |

> **Nota sobre fixtures XML:** Não existe fixture XML de bebidas em `tests/fixtures/`. Na Tarefa 2 foram utilizadas duas NF-es reais de 2026 do repositório:
> 1. **SP→PR com ST:** `tests/fixtures/xml/reais-2026/35260800385650000100550010002547861991280795-procNFe.xml` (`ATCO PLASTICOS LTDA`, 6 itens, CFOP `6401`, `vNF = R$ 10.234,46`, `vICMSST = R$ 229,39`).
> 2. **PR→PR com ST (alto volume):** `tests/fixtures/xml/reais-2026/41261114675270010412550100000143021260795666-procNFe.xml` (`EUCATEX INDUSTRIA E COMERCIO LTDA`, 82 itens, CFOP `5102,5403,5401,5101`, `vICMSST = R$ 132,08`).

---

## 1. Diário do Usuário Aprendiz (*Cognitive Walkthrough* — 4 Tarefas)

Persona assumida: **contador/analista fiscal abrindo o sistema pela primeira vez**, sem ler o código previamente.

### Tarefa 1 — Onboarding & Contexto (`00-clientes.png`)
- **O que funcionou:** A empresa ativa aparece destacada na lista (`A.L.ALESSI & C.R.ALESSI LTDA`, CNPJ `09.421.883/0001-88`, PR) e o botão `+ Nova Vigência / Perfil` fica a **1 clique**.
- **Atritos observados (ordem de impacto):**
  1. **Zero perfis tributários cadastrados (`Perfis: 0`) vs. badge `ATIVA`:** a ficha RFB sugere `SIMPLES_NACIONAL`, mas a timeline está vazia — o aprendiz não sabe se já está no Simples Nacional ou se precisa cadastrar um perfil antes de auditar.
  2. **Bloco de infraestrutura técnica acima da carteira:** `Status da Infraestrutura, Multi-Tenant & Sidecars RFB — PostgreSQL 17 com fallback in-memory e microsserviços RTC` ocupa a largura total acima dos clientes e confunde quem só quer escolher uma empresa.
  3. **Formulário `+ Cadastrar Nova Empresa` sempre aberto:** compete com a lista de empresas e empurra o botão `Salvar Empresa e Perfil` para baixo da dobra.
  4. **Topbar em 2 linhas em `1440×900`:** em 7 das 9 abas o cabeçalho quebra para duas linhas, truncando o campo de busca (`Buscar NCM, CNPJ, aba...`) e o nome da empresa (`A.L.ALESSI & C.R.AL...`).

### Tarefa 2 — Auditoria de NF-e de Entrada (`01-auditoria-vazia.png` → `sp-pr` → `pr-pr`)
- **Tentativa de responder em < 30 segundos (SP→PR ATCO Plásticos, `NF-e 254786`):**
  - **(a) Tenho imposto a pagar nessa entrada? Quanto e em qual guia?**
    - Resposta correta: **R$ 0,00** (`DISPENSADO` — ST já retida na origem).
    - **Hesitação:** O KPI `DÉBITO DIFAL + FECOP PR: R$ 0,00 (Isento)` responde o zero, mas **não explica acima da dobra** que a ST de `R$ 1.916,13` já veio retida no XML (nem qual é o total de impostos da nota). Além disso, o **banner vermelho gigante de Divergência de CNPJ** (fundo `#fef2f2` claro quebrando o tema escuro em `01-auditoria-xml-sp-pr-topo.png`) monopoliza a atenção acima dos KPIs.
  - **(b) A nota tem algum erro que impede crédito?**
    - Resposta correta no Simples Nacional: **sem apropriação de crédito regular (`- R$ 0,00`)**.
    - **Falso alarme e contradição:** Acima da dobra, o card 1 grita `CONFORMIDADE GERAL: 0.0% (0 de 6 itens regulares)` e o card 3 grita `ITENS COM GLOSA / RISCO: 6 (Trava ST)`, assustando o aprendiz mesmo com guia zerada. Pior: na tabela inferior `Itens da Nota Fiscal`, a coluna `Crédito Efetivo` chegou a exibir `PIS/COF R$ 78,51` enquanto o resumo CPC 16 dizia `Impostos a Recuperar: - R$ 0,00`.
  - **(c) Qual foi o custo real unitário (CMV)?**
    - **Falha na meta de < 30s:** o resumo CPC 16 mostra apenas o total (`R$ 10.234,46`). Para achar o **CMV unitário por SKU**, o aprendiz precisa rolar muito abaixo da dobra até a `Matriz Produto a Produto (4 Pilares)` — e em `1440×900` o botão `Custo Individualizado por Produto` e o card de Parâmetros PR são parcialmente cobertos pela `StickyActionBar`.
- **Outros atritos na Tarefa 2:**
  - **Passo 1 obrigatório mesmo com empresa sincronizada:** `parametrosConfirmados` inicia `false` (`AuditoriaEntrada.tsx:657`), exigindo clique extra antes do upload — e volta a travar sempre que o usuário clica `Carregar Outro Arquivo` (`AuditoriaEntrada.tsx:730,829`).
  - **Botões de execução fora da dobra:** após o upload, `Iniciar Auditoria da NF-e` e `Executar Orquestração Completa` ficam abaixo de `900px`.
  - **Escala com 82 itens (Eucatex PR→PR, `01-auditoria-xml-pr-pr.png`):** `scrollHeight` salta para **11.228 px (`12,48×` a viewport)**, com **445 badges** e **239 botões**, sem paginação/virtualização. E aparece **contradição numérica** acima da dobra: `2.4% (2 de 82)` no KPI vs. `4% Conforme` na barra semáforo; `80 divergências` no KPI vs. `79 glosas` na barra fixa inferior.

### Tarefa 3 — Decisão de Preço & Cadastro ERP (`03-precificar.png`, `04-parametrizar.png`)
- **Transferência de itens:** Os 82 itens da auditoria foram transferidos automaticamente para Precificação (`03-precificar-heritage-light.png`) e Parametrização (`04-parametrizar.png`), mas sem trilha de retorno clara (`← Voltar à Auditoria`) nem indicação de qual NF-e originou o lote.
- **Contradições em Precificação (Aba 03):**
  - Faixa superior exibe **`Regime Sincronizado: Não configurado`** ao lado do badge **`Regime Ativo Conectado (2026-11-27)`** (`03-precificar-heritage-light.png`).
  - KPI destaca **`Simples Híbrido`** enquanto o bloco de Break-Even aponta **`Simples Tradicional`**.
  - Em `1280×720`, a barra fixa inferior cobre os valores numéricos dos 4 KPIs.
  - Em modo **Gerencial**, os controles de `destinacao`, `crtEmitente`, `origemMercadoria` e `modFrete` **desaparecem completamente** (`Precificar.tsx:359,377`).
- **Contradições críticas em Parametrização de ERP (Aba 04, `04-parametrizar.png`):**
  - Todos os 4 itens visíveis no topo mostram a descrição genérica de transporte perigoso **`ONU 1263 Tinta 3 III.`** (com códigos `8507130.04`, `8501054.01`, `8501054.04`, `6000097.16`) e `100% dos Itens Aptos` com **`cClassTrib 000001`** em verde — **contradizendo** o formulário abaixo, que bloqueia `000001` no Simples Nacional (`trava DEP-6`) e ainda pré-preenche a descrição demo `"Cadeira de escritório giratória..."` (`useParametrizarEstado.ts:110`).
  - O `<select>` rápido mostra **`Simples Nacional (CRT 1 · DAS)`**, mas se o usuário troca para *Simples Híbrido*, o badge superior e a linha de status continuam exibindo **`Simples Nacional (CRT 1)`** (`parametrizar-helpers.ts:80-84`).

### Tarefa 4 — Obrigações e Consultas (`02-lote.png`, `05-classificar-consultar.png`, `06-apuracao-rfb.png`, `07-credito-estoque.png`, `08-legislacao-regras.png`)
- **Aba 02 (Lote):** Mesmo **vazia** (`0 itens`), exibe badge azul **`Ação Necessária`** em `0 pendências` e badge vermelho **`Incompleto`** em `0%` (`02-lote.png`).
- **Aba 05 (Classificar / Consultar):** Assume silenciosamente **Lucro Presumido** (`CBS 0,90% · IBS 0,10%`), divergindo do Simples Nacional da empresa ativa; **não possui** seletor de *Simples Híbrido* nem de *Ano-Calendário*.
- **Aba 06 (Apuração RFB):** Toda a primeira dobra é ocupada pela telemetria de infraestrutura dos 3 sidecars (`Porta 8080 · Disjuntor: Pronto (CLOSED) · 8 ms · App 1.7.2 · Base V0073`, `06-apuracao-rfb.png`), empurrando o cálculo de créditos e os exportadores PR para baixo.
- **Aba 07 (Estoque):** Rótulo lateral **`7 · Estoque`** parece controle físico de almoxarifado, ocultando que se trata de crédito presumido de CBS (LC 214/25 art. 381). Inicia com **`REGULAR (Lucro Real / Lucro Presumido)`** mesmo com empresa ativa no Simples Nacional, e mistura formatos de data na mesma linha (`2026-12-31` vs `15/03/2027`, `07-credito-estoque.png`).
- **Aba 08 (Legislação e Regras):** Exibe cabeçalho triplicado (`08 Legislação e Regras de Cálculo` 2× + `Reforma Tributária`) e uma barra **`Diagnóstico Consolidado de Risco: 70% Conforme`** com números **hardcoded** (`Reforma.tsx:241-243`, `08-legislacao-regras.png`).
- **Bug de teclado ARIA global:** Pressionar `Home` após clicar em uma aba do `tablist` lateral navega de volta para a Aba 00 (`#clientes`).

---

## 2. Telemetria de Sobrecarga Cognitiva (Abas `00–08`)

Dados reais coletados no DOM em `http://127.0.0.1:3091` (detalhe integral em [`metricas-dom.json`](./metricas-dom.json)):

| Aba / Estado | Viewport / Tema | `scrollHeight` | `ratio` | Cards | KPIs | Badges | Tabelas (`rows`) | Botões | Above Fold (C/Bt/Bg) | `h1` |
|---|---|---:|---:|---:|---:|---:|---|---:|---|---:|
| `00-clientes` | 1440×900 dark | 1.453 px | **1,61×** | 3 | 0 | 17 | 0 (0) | 28 | 3 / 27 / 17 | 0 |
| `01-auditoria-vazia` | 1440×900 dark | 1.519 px | **1,69×** | 3 | 0 | 22 | 0 (0) | 31 | 3 / 27 / 21 | 0 |
| `01-auditoria-xml-sp-pr-topo` | 1440×900 dark | 5.259 px | **5,84×** | 17 | 37 | 74 | 3 (17) | 66 | 8 / 23 / 25 | 0 |
| `01-auditoria-xml-sp-pr-topo` | 1280×720 dark | 4.629 px | **6,43×** | 17 | 37 | 74 | 3 (17) | 66 | 7 / 23 / 25 | 0 |
| `01-auditoria-xml-pr-pr` (82 itens) | 1440×900 dark | **11.228 px** | **12,48×** | 17 | 37 | **445** | 3 (169) | **239** | 8 / 23 / 23 | 0 |
| `02-lote` (vazia) | 1440×900 dark | 1.029 px | **1,14×** | 7 | 34 | 19 | 0 (0) | 25 | 7 / 25 / 19 | 0 |
| `03-precificar` (82 itens) | 1440×900 dark | 4.283 px | **4,76×** | 14 | **41** | 33 | 3 (20) | 37 | 8 / 26 / 23 | 0 |
| `03-precificar` | 1280×720 dark | 3.933 px | **5,46×** | 14 | **41** | 33 | 3 (20) | 37 | 7 / 26 / 22 | 0 |
| `04-parametrizar` (82 itens) | 1440×900 dark | **10.986 px** | **12,21×** | **55** | 0 | **544** | 8 (144) | **234** | 2 / 30 / 41 | 0 |
| `04-parametrizar` | 1280×720 dark | **10.673 px** | **14,82×** | **55** | 0 | **544** | 8 (144) | **234** | 2 / 28 / 40 | 0 |
| `05-classificar-consultar` | 1440×900 dark | 1.456 px | **1,62×** | 8 | 34 | 33 | 0 (0) | 35 | 8 / 30 / 30 | 0 |
| `06-apuracao-rfb` | 1440×900 dark | 4.189 px | **4,65×** | 18 | 0 | 22 | 2 (10) | 39 | 8 / 21 / 17 | 0 |
| `07-credito-estoque` | 1440×900 dark | 1.803 px | **2,00×** | 6 | 0 | 18 | 0 (0) | 35 | 4 / 27 / 15 | 0 |
| `07-credito-estoque` | 1280×720 dark | 1.659 px | **2,30×** | 6 | 0 | 18 | 0 (0) | 35 | 3 / 27 / 15 | 0 |
| `08-legislacao-regras` | 1440×900 dark | 2.112 px | **2,35×** | 10 | 37 | 39 | 1 (25) | 31 | 8 / 25 / 22 | 0 |

**Destaques estruturais:**
- **Muralhas de dados críticas:** Aba `01` com 82 itens (**12,48×**, 445 badges) e Aba `04` (**14,82×** em `1280×720`, 55 cards, 544 badges, 8 tabelas).
- **Zero `<h1>` em toda a aplicação (`h1Count = 0` nas 9 abas)** — confirmado por varredura em `app/page.tsx` e `components/*.tsx`.
- **Contaminação de CSS morto:** `components/estoque-cbs/EstoqueConciliacaoSpedPanel.tsx` possui **124 atributos `className=`** com utilitários Tailwind (`min-h-[44px]`, `grid-cols-1 md:grid-cols-2`, `bg-[var(--portela-brand-cta)]`, `space-y-4`), mas `tailwindcss` **não está instalado** em `package.json`. Todo o painel de conciliação SPED renderiza sem grid, sem bordas, sem espaçamento e com controles abaixo de `44px`.

---

## 3. Auditoria de *Discoverability* de Configurações Críticas

| Configuração | Onde fica | Visível / Colapsada | Cliques | Achado / Evidência |
|---|---|---|---:|---|
| **Empresa Ativa** | Aba 00 (`CadastroEmpresas.tsx:817-866`) e Aba 01 vazia (`AuditoriaUploadPanel.tsx:425-470`) | **Desaparece** na Aba 01 após carregar XML | 1–2 | Sem seletor rápido de empresa dentro da Aba 01 carregada. |
| **Regime / *Simples Híbrido*** | Fragmentado (ver diagnóstico abaixo) | Inconsistente entre 9 telas | 1–3 | Ver subseção dedicada abaixo. |
| **Ano-Calendário** | **AUSENTE** na Aba 00, 01 e 05! Presente em 02/03/04 com **listas e defaults divergentes** | Oculto ou inconsistente | N/A | Aba 02: `[2026,2027,2029,2033]` default `2026`; Aba 03: `[2026,2027,2028,2029,2031,2033]` default `2027`; Aba 04: `[2026,2027]` default `2026`; Aba 05: hardcoded `2026` (`Classificar.tsx:397,452,683,738`). `useCenarioFiscalPersistido` **não é importado** em `AuditoriaEntrada.tsx`! |
| **Finalidade (`Revenda`/`Uso`/`Ativo`)** | Aba 01 pré-upload (`AuditoriaUploadPanel.tsx:71-75`) e pós-XML (`:148-167`) | Visível em ambos | 1 | **Contradição:** 3 opções antes do upload (funde Uso e Ativo) vs. 4 opções depois. |
| **Data de Entrada Física PR** | Aba 01 pós-XML (`AuditoriaUploadPanel.tsx:263-282`) | **Invisível pré-upload** (~8ª dobra lógica) | Scroll + input | Sempre reseta para `''` a cada upload (`AuditoriaEntrada.tsx:909`). |
| **Consulta SEFA/PR nº 48/2026** | Aba 01 pós-XML (`AuditoriaUploadPanel.tsx:171-211`) | **Invisível pré-upload** | Scroll + 1 | Resetada por ano no upload (`AuditoriaEntrada.tsx:906-908`); não persiste. |
| **Diferimento Parcial Art. 16** | Aba 01 pós-XML (`AuditoriaUploadPanel.tsx:239-261`) | **Invisível pré-upload** | Scroll + 1 | Auto-ligado em CRT 2/3 (`AuditoriaEntrada.tsx:790-793`), mas invisível na Etapa 1. |
| **Perfil B2B / B2C** | **AUSENTE** na Aba 01; presente na Aba 03 (`PrecificarCenarioCard.tsx`) | Ausente na entrada | N/A | Na Aba 01, exibe B2B e B2C lado a lado no detalhe e fixa B2C na tabela (`DemonstrativoIncidenciasCard.tsx:399`). |
| **Margem / Despesas Variáveis & Fixas** | Aba 03 (`usePrecificarEstado.ts:75`, `PrecificarSplitPaymentCard.tsx:491-497`) | **Colapsadas / enterradas** | 1–2 | `margemAlvo`/`despesasVar` ficam em card fechado por padrão; `custosFixosTotais` fica na sub-aba `regimes` dentro de Governança/PEC. |
| **Destinação / CRT Emitente / Frete (Aba 03)** | `Precificar.tsx:359,377` | **INACESSÍVEL em `!isSenior`** | Impossível | Usuários Gerencial e Operacional não têm acesso a `destinacao`, `crtEmitente`, `origemMercadoria`, `tipoEstabelecimento`, `modFrete` (CIF/FOB). |
| **Feedback ao alterar parâmetro** | Silencioso em `AuditoriaEntrada` e parcial em `Precificar` | Sem toast/highlight | — | Alterar `Consulta 48/2026`, `Art. 16`, `Data Entrada`, `ufOrigem`, `margemAlvo` recalcula sem sinalizar visualmente o que mudou abaixo da dobra. |

### Por que o *Simples Híbrido* aparece em alguns lugares e some em outros? (Causa-Raiz Comprovada)
1. **Topbar (`app/page.tsx:270-279`):** `regimeBadgeLabel` **não trata** `SIMPLES_HIBRIDO`/`SIMPLES_HIBRIDO_REGULAR` — trunca para `SIMPLES_HIBR`.
2. **Aba 00 — Cadastro (`CadastroEmpresas.tsx:871-1149, 1588-1702`):** ausente no form de Nova Empresa; no form de Perfil, fica enterrado em `ProgressiveSection id="sec-perfil-avancado"` com **`minLevel="senior"`** e **`defaultExpanded={false}`**.
3. **Aba 01 (`AuditoriaEntrada.tsx:650,820-828`, `AuditoriaUploadPanel.tsx:65-69,130-143`):** descarta `contextoTemporal` e `simplesOptanteHibrido2027` vindos de `useEmpresaAtiva.ts:147-162`, achatando o regime em 3 strings fixas (`Simples Nacional`, `Lucro Presumido`, `Lucro Real`).
4. **Aba 01 inline (`ParametrizacaoERP.tsx:78-84,100-101`):** trata todo Simples como CRT `1` / CST `49`.
5. **Aba 04 (`ParametrizarCenarioFormCard.tsx:264,401-413`, `parametrizar-helpers.ts:80-84`):** existe na *Barra Rápida*, **falta** no `<select>` expandido e **falta** em `ROTULO_REGIME_RESUMO` (badge superior mente mostrando `Simples Nacional (CRT 1)`!).
6. **Aba 05 (`Classificar.tsx:562-566`):** completamente ausente (`simples`, `presumido`, `real`).
7. **Abas 06/07/08:** presente, mas com **3 nomenclaturas diferentes** (`SIMPLES_HIBRIDO`, `SN Híbrido`, `SIMPLES_HIBRIDO_REGULAR` e `SIMPLES_NACIONAL_2026`).

---

## 4. Mapa de Redundâncias, Contradições Visuais e Matriz de Aglutinação ("De → Para")

### Redundâncias & Contradições Críticas
- **ST / DIFAL / Art. 16 / FECOP:** repetido em **6 lugares** na Aba 01 (`KpiStrip`, `AuditoriaDifalResumoCard` cards + tabela 17 col., `DemonstrativoIncidenciasCard` KPI + tabela Guias, `DemonstrativoItemDetalhe`). *Contradição:* `KpiStrip` chama de `"Débito DIFAL + FECOP PR"` um total que também inclui Antecipação Art. 16 e ICMS-ST Entrada Art. 11.
- **CMV Real (CPC 16):** repetido em **5 lugares** na Aba 01 e **6 lugares** na Aba 03, podendo divergir na Aba 01 porque `DemonstrativoIncidenciasCard` não recebe CT-e FOB nem `statusExtincaoRtc`.
- **Créditos Recuperáveis:** `KpiStrip` (`AuditoriaEntrada.tsx:1661-1662`) lê `resultadoOrquestracao` — mostra **`R$ 0,00`** se não rodar DAG, contradizendo `CPC 16` e `DemonstrativoIncidenciasCard` logo abaixo!
- **Divergência de CNPJ e Críticas da NF-e:** ambos aparecem **duplicados em sequência** (`AuditoriaEntrada.tsx:2273-2297` + `DemonstrativoIncidenciasCard.tsx:113-121`; e `:2470-2498` + `:220-358`).
- **Violação DEP-6 em componentes paralelos:** `ParametrizacaoERP.tsx:110-111` e `Classificar.tsx:409-412,464-467,1296-1297,1337-1338` fazem fallback silencioso para `cClassTrib = '000001'` / `cstIbsCbs = '000'`, contradizendo `ParametrizarItemSugestoesCard.tsx:125` e `Lote.tsx:934`.
- **Status RFB / Snapshot / SHA-256:** repetido em **4 lugares** (Topbar `app/page.tsx:1007`, Aba 06 `ApuracaoAssistidaRfb.tsx:1050`, Aba 08 `Reforma.tsx:203` — pill clonada! — e `Regras.tsx:517`).
- **Exportação duplicada na mesma tela:** Aba 01 tem **4 barras de exportação** diferentes; Aba 03 duplica `Resumido/Detalhado/CSV` no topo e no `StickyActionBar` (e o CTA **`Exportar / Aplicar Tabela`** apenas baixa HTML!); Aba 06 duplica `Exportar Laudo HTML` como **`secondary` no topo** (`:1080`) e **`primary` no rodapé** (`:2114`).
- **Disclaimer jurídico triplicado:** rodapé global (`app/page.tsx:1182`), `NormasRightSidebar.tsx:404` e `LegalCitationBlock` em cada aba.
- **Nomenclatura divergente no Shell:** `7 · Estoque` (`app/page.tsx:36`) vs `Estoque CBS` (`:83`) vs `Estoque de Abertura CBS` (`NormasRightSidebar:100`); `8 · Legislação e Regras` vs `Regras & LC 214`.

### Matriz de Aglutinação ("De N Quadros → Para M Quadros")

| Aba | De (N atuais) | Para (M consolidados) | O que é fundido (sem perder nenhum dado) |
|---|---:|---:|---|
| **00 · Clientes** | 8 blocos | **3 blocos** | (1) Master-detail Clientes + drawer `+ Nova Empresa`; (2) Identidade Fiscal + timeline de vigências (com *Simples Híbrido* visível); (3) Accordion único `Governança & Integrações` (Sidecars + Política v4). |
| **01 · Auditoria** *(com XML)* | **19 blocos / 5 tabelas** | **5 quadros** | (1) Cabeçalho Executivo único + 1 faixa de alertas críticos; (2) **Painel Financeiro SSOT (4 KPIs)** — A Recolher, Risco Pendente, Créditos, CMV; (3) Barra única de Parâmetros (Regime incl. Híbrido, Ano, Finalidade 4 opções, Data PR, Art. 16, SEFA/PR 48, B2B/B2C) + Guias/Críticas em abas; (4) **Workstation Unificada de Itens** (1 tabela com 4 abas: Geral, DIFAL/ST, De-Para, v4/CPC 16); (5) `StickyActionBar` única com dropdown `Exportar ▾`. |
| **02 · Lote** | ~8 blocos | **4 blocos** | (1) Contexto + KPIs (com estado vazio neutro!) + Upload; (2) Workbench em abas (`Pendências De-Para`, `Visão 13 cols`, `Auditoria v4`); (3) Drawer de famílias/evidências; (4) Barra sticky única. |
| **03 · Precificar** | **~13 blocos** (+ 4 tabs drawer) | **5 blocos** | (1) Cabeçalho + Premissas editáveis (incl. Ano, B2B/B2C, Margem, Desp. Var., Split); (2) 4 KPIs decisórios (eliminando Bloco C repetido); (3) Formação de Preço (Bloco A+B unificados, toggle Unit./Lote); (4) Tabela 4 Regimes (com `Δ Economia R$` e Simples Híbrido expansível inline); (5) Gaveta Técnica completa (incl. Rastreabilidade/Frete liberado em todos os níveis!). |
| **04 · Parametrizar** | ~8 blocos (+ N tabelas XML) | **4 blocos** | (1) Cenário único (fim da duplicação Barra Rápida × Form Expandido + *Simples Híbrido* consistente); (2) Item + Sugestões Determinísticas (sem descrição demo silenciosa!); (3) Saída ERP em abas (`Por Grupo`, `De-Para`, `Planilha`, `XML`); (4) `StickyActionBar` padronizado. |
| **05 · Classificar / Consultar** | 7 subseções por candidato | **3 blocos** (Classif.) / **2** (Consult.) | Entrada com Regime incl. Híbrido + Ano → Lista enxuta de candidatos → Drawer de fundamentação (RGI/NESH, `cClassTrib`, DUIMP/CADA). |
| **06 · Apuração RFB** | 5 cards + 11 subcards | **3 zonas** | Barra compacta de status + 1 dropdown Exportar → Workspace em abas (`Validador XML`, `Paridade`, `DANFSe`, `Exportadores PR`) → Resumo Ciclo de Créditos + Split Payment. |
| **07 · Estoque CBS** | ~37 blocos (19 mini-cards na E3) | **12–14 blocos** (~3/etapa) | `KpiStrip` único por etapa; E3 une Bloco A/B/1980 em resumo tabular; E4 une Modo A e Modo B por alternador; E5 condensa 9 estados em 4 KPIs + expansível. |
| **08 · Legislação** | ~16 cards | **8 cards** | Remover pill `rtcStatus` duplicada e barra hardcoded `70/20/10`; fundir Governança v4 de `Reforma`+`Regras`; tabs/accordion em `estoque-cbs`. |
| **App Shell (Topbar)** | 9 controles em 2 linhas | **6 controles em 1 linha** | `[Menu] [Marca] [Busca ⌘K] [Empresa+Regime/UF] [RFB Status popover] [Gerencial\|Sênior] [⚙ Tema/Normas/Atalhos]`. |

---

## 5. Arquitetura de 3 Camadas (Divulgação Progressiva & Drawers Laterais)

| Camada | Objetivo | Exemplos concretos (sempre aplicados) |
|---|---|---|
| **Camada 1 — Decisão Imediata (sempre visível, 5s)** | Responder *quanto pagar, qual o risco, qual o custo e qual a próxima ação*. | Topbar enxuta; 4 KPIs SSOT com saliência monetária (`R$`); 1 único alerta bloqueante consolidado; barra rápida de parâmetros essenciais (Empresa, Regime incl. Híbrido, Ano, Finalidade); tabela enxuta (5–7 colunas); **1 único CTA primário** na `StickyActionBar`. |
| **Camada 2 — Conferência Operacional (tabs internas / expansíveis)** | Conferência item a item, guias e saída ERP sem empilhar muralhas. | Tabela `DIFAL / Art. 16 / ST` (17 col.), `Guias a Pagar & Críticas`, `De-Para & Saneamento NCM`, `Comparativo 4 Regimes`, `Mesa de Compras Multi-UF`, `Validador XML / Paridade / DANFSe / Exportadores PR`, `Conciliação SPED` (após remover Tailwind morto), `DESC_EST` e `cClassTrib`. |
| **Camada 3 — Auditoria Pericial & Base Legal (Drawer / `NormasRightSidebar`)** | Rastreabilidade pericial, memória de cálculo e parâmetros avançados sob demanda. | Artigos `RICMS/PR`, `LC 214/2025`, `ADI RFB 10/2026`, `NT 013/2026`, `CPC 16 R1`, `Consulta SEFA/PR 48/2026`; fórmulas `DecimalHalfEven` / `ADR003`; XML bruto / TXT ISO-8859-1; `SHA-256` e logs de snapshot; `ADRC-ST` / `ROT-ST`; `Política de Risco v4` / `Maker-Checker`; `Sidecars RFB` (portas/disjuntores). |

---

## 6. Foco de Tela, Glossário de Jargões Expostos e Fluxo Humanizado

**Diagnóstico global:** **ZERO `role="tooltip"`** nas Abas `06–08` e quase nenhum tooltip acessível (`aria-describedby` + popover clicável/teclado) em todo o app — apenas `title=` nativo esporádico, inacessível em toque e invisível ao escanear.

| Jargão / Sigla exposta | Onde aparece (`arquivo:linha`) | Microcopy / Tooltip sugerido |
|---|---|---|
| `DEP-6` | `PainelEnquadramentoV4Card.tsx:549`, `Lote.tsx:1668`, `ParametrizarItemSugestoesCard.tsx:115`, `NormasRightSidebar.tsx:174` | *"Trava de segurança: não preenche código da Reforma sem confirmação"* |
| `DAG` | `AuditoriaUploadPanel.tsx:666,670`, `AuditoriaEntrada.tsx:2403,2687` | *"Análise Completa Automática"* |
| `EXTINTO_SPLIT` / `EXTINTO_PAGAMENTO` | `AuditoriaUploadPanel.tsx:574-577`, `AuditoriaBarraExportacao.tsx:369` | *"Baixa automática no pagamento (Split Payment)"* |
| `CST 60` / `CSOSN` / `cClassTrib` / `cBenef` | `AuditoriaDifalResumoCard.tsx:383`, `DemonstrativoItemDetalhe.tsx:127-130`, `PainelDeParaFiscal.tsx:1084,1388`, `Classificar.tsx:662` | Explicação curta inline + código técnico discreto |
| `ADRC-ST` / `ROT-ST` / `B10..X08` | `DemonstrativoItemDetalhe.tsx:136`, `CadastroEmpresas.tsx:1590`, `PrecificarAdrcStCard.tsx:183-388` | *"Ressarcimento/Complemento de ST no PR"* |
| `F150` / `F159` / `1980` / `1950` / `1959` / `PUC` | `CreditoEstoqueCbs.tsx:88`, `LegislacaoRegrasHub.tsx:348,504`, `EstoqueApuracaoPanel.tsx:17-35` | *"Registros do SPED para crédito de estoque (F150) e saldos antigos (PUC)"* |
| `WORM` | `EstoqueEscrituracaoDossiePanel.tsx:72,187` | *"Arquivo travado para auditoria (imutável após selado)"* |
| `CIRCUIT BREAKER` / `Disjuntor: CLOSED` | `ApuracaoAssistidaRfb.tsx:130-135,1146` | *"Conexão estável (monitoramento automático)"* |
| `LOCAL_DETERMINISTICO` | `ApuracaoAssistidaRfb.tsx:86,1069` | *"Cálculo local offline (sem consulta ao servidor RFB)"* |
| `DESC_EST` (`1`, `2`, `21`, `3`...) | `EstoqueSaneamentoPanel.tsx:625`, `EstoqueSaneamentoDrawer.tsx:707` | Mostrar **código + descrição** no `<select>` |
| `indFinal`, `indPres`, `modFrete`, `finNFe`, `gTribRegular` | `ParametrizarCenarioFormCard.tsx:448-466`, `PrecificarEntradaCpc16Card.tsx:365` | Substituir nome cru da tag XML por rótulo de negócio |
| `ADR003` / `DecimalHalfEven` / `Kleene V/F/U` / `DV Mod-11` | `NormasRightSidebar.tsx:107,151`, `PainelEnquadramentoV4Card.tsx:382,405` | Mover para Camada 3 (explicação técnica pericial) |

**Fluxo Humanizado Ideal (4 perguntas orientadoras):**
1. *Quem é a empresa e em qual regime/ano estamos?* → Contexto único persistente no topo (incl. *Simples Híbrido*).
2. *Esta nota gera imposto a pagar, risco ou crédito? Qual o custo real unitário?* → Aba 01 com resposta visual em < 5s (KPIs SSOT + botão `Ver CMV unitário`).
3. *Por quanto devo vender e qual regime economiza mais?* → Aba 03 pré-carregada com vínculo da nota, coluna `Δ Economia (R$)` e link de retorno.
4. *Quais códigos exatos cadastro no ERP?* → Aba 04 com descrição real do produto (corrigir `ONU 1263`!), `DEP-6` consistente e exportação em menu único.

---

## 7. Auditoria de Posição e Hierarquia dos Botões + Padrão Unificado

### Problemas Encontrados
- **Competição severa de CTAs primários sólidos:**
  - Aba `01`: **8–10 botões estilo primário** simultâneos (`Confirmar`, `Iniciar Auditoria`, `Enviar DAG`, `Custo Individualizado`, `Enviar Todos Precificação`, `Enviar Todos ERP`, `Exportar CSV 45 col.`, `Caminho 2 ERP`, `Auditar Itens`, `De-Para HTML`, `StickyActionBar`).
  - Aba `00`: **4 primários** (`Salvar Empresa`, `+ Nova Vigência`, `Salvar Política v4`, `Gravar Perfil`).
  - Aba `06`: **4+ primários** na página + `Exportar Laudo HTML` trocando de `secondary` (topo) para `primary` (rodapé).
  - Aba `07`: Etapa 4 (`EstoqueEscrituracaoDossiePanel.tsx:118,151,231,374`) soma **4 primários + 1 na `StickyActionBar` = 5 sólidos verdes**.
  - Aba `08`: `Reforma` tem `StickyActionBar`; `Regras` e `estoque-cbs` **não têm**.
- **`HEADER_CTA_POR_ABA` (`app/page.tsx:76-86`) inconsistente:** apenas navega para outra aba (nunca age na aba atual) e **desaparece abaixo de `1440px`** (`app/globals.css:2856-2859`).
- **Botões desabilitados parecem ativos:** em `02-lote.png` e `05-classificar-consultar.png`, CTAs desabilitados mantêm fundo verde escuro com texto escuro de baixo contraste.
- **Alvos `< 44px` detectados na auditoria estática** *(no browser ao vivo `totalBotoesMenores44px` deu `0` nos estados iniciais porque `EstoqueConciliacaoSpedPanel` não estava aberto e `globals.css` garante `min-height: 44px` nos `.btn`/`.st-btn-*`)*:
  - `components/estoque-cbs/EstoqueConciliacaoSpedPanel.tsx` (124 `className=` Tailwind mortos — botões/tabs/inputs/checkboxes `< 44px`).
  - `components/ui/NormasRightSidebar.tsx:379,408,427,510` (`<summary>` ~36–38px) e `:448-455` (`a.st-right-link`).
  - `components/Regras.tsx:533` (`input#update-token` com `minHeight: 38px`).
  - `components/Reforma.tsx:213` (`span.st-infra-pill` com `minHeight: 32px`).
  - `components/Classificar.tsx:1434` e `components/precificar/PrecificarAdrcStCard.tsx:393` (`<summary>` nativo ~18–22px).
  - `app/globals.css:2436,2458` (`.st-header-cta` e `.st-normas-toggle-btn` sem `min-height: 44px` declarado no CSS).

### Padrão Unificado de Botões Proposto (Todas as Abas)
| Zona | Tipo permitido | Regra |
|---|---|---|
| **Topbar Global** | Navegação/Contexto (zero CTA verde de negócio) | Empresa, Status RFB (popover), `Gerencial \| Sênior`, Menu `⚙` (Tema + Normas). |
| **Header da Aba** | 1 menu dropdown **`Exportar ▾`** (`secondary`) + 1 ação contextual discreta | Substitui as 3–4 barras de exportação repetidas. |
| **Dentro de Cards / Tabelas** | Apenas `secondary` / `ghost` / `link` (altura `≥ 44px`) | **PROIBIDO** múltiplos sólidos verdes no mesmo card; desabilitado deve usar cinza neutro (`opacity: 0.55`), nunca verde. |
| **`StickyActionBar` (rodapé)** | **Exatamente 1 `st-btn-primary` por aba** + máx. 2 secundários + 1 destrutivo (`Reset`) | Sempre presente em todas as abas de fluxo (`01–08`), com `padding-bottom: 96px` no `<main>` para **nunca** cobrir KPIs em `1280×720`. |

---

## 8. Auditoria Cromática, Contraste WCAG e Saliência Econômica

### Falhas Críticas de Contraste Calculadas (WCAG 2.1 exato)
| Tema | Seletor / Elemento (`arquivo:linha`) | FG | BG efetivo | Razão | Status |
|---|---|---|---|---:|---|
| **`heritage-light`** | `.st-theme-btn` (`globals.css:538-555`, sem override) | `#e5e7eb` | `#f1f5f9` | **1,13:1** | **CRÍTICA (invisível)** |
| **`heritage-light`** | `.st-sidebar-toggle-btn` (`globals.css:283-297`, sem override) | `#e5e7eb` | `#f1f5f9` | **1,13:1** | **CRÍTICA (invisível)** |
| **`heritage-light`** | `.res.rank` (`globals.css:1955`, sem override) | `#ffffff` | `#f1f5f9` | **1,10:1** | **CRÍTICA (invisível)** |
| **`heritage-light`** | `.st-infra-pill` (default / `.is-ok` / `.is-warn` / `.is-err`) | `#dde4dd` / `#34d399` / `#fbbf24` / `#f87171` | `#ffffff` | **1,30–2,77:1** | **CRÍTICA** |
| **`heritage-light`** | `.badge.ok` / `.green` / `.alta` (`globals.css:146-147,1979`) | `#15803d` | `#d8f3dc` | **4,24:1** | **FALHA AA** |
| **`heritage-light`** | `--ink-3` sobre `--bg-surface-subtle` / `.note.info` / `.note.atencao` | `#64748b` | `#f1f5f9` / `#e0f2fe` / `#fef3c7` | **4,15–4,34:1** | **FALHA AA** |
| **`fiscal-dark`** | `--color-split-payment` (`tokens.lock.css:28`) em card | `#6366f1` | `#161d19` | **3,84:1** | **FALHA AA (texto normal)** |
| **`fiscal-dark`** | Cores **claras hardcoded** em `AuditoriaEntrada.tsx:2280,2319,2488`, `DemonstrativoIncidenciasCard.tsx:118-149,202-314`, `AuditoriaUploadPanel.tsx:293` | texto escuro | `#fef2f2` / `#fff7ed` / `#f0fdf4` / `#eff6ff` | Flash visual | **QUEBRA DO DARK MODE** |

*(Positivos: `.st-btn-primary` passa AA no dark **5,80:1** e AAA no light **11,08:1**; badges no dark passam 5,36–8,37:1.)*  
**Conflito de tokens:** `tokens.lock.css:27` força `--color-fiscal-siscomex: #3b82f6 !important`, sobrescrevendo `app/globals.css:76` (`#60a5fa`).

### Tabela de Semântica Visual Proposta (Saliência Econômica)
| Categoria | Cor semântica exclusiva | Onde usar | O que **parar** de misturar nessa cor |
|---|---|---|---|
| **Imposto a Recolher / Impacto Caixa** | **Âmbar Intenso** (`#f59e0b` dark / `#92400e` light) | DIFAL, Antecipação Art. 16, ICMS-ST a pagar, FECOP, guias vencendo | Badges neutros (`Nível Sênior`), modo offline, contagem de normas, dados do emitente. |
| **Risco Bloqueante / Glosa / Erro** | **Carmim** (`#ef4444` dark / `#b91c1c` light) | Divergência de CNPJ bloqueante, crédito glosado, `IMPAIRMENT`, erro fiscal real | Custo operacional normal (CMV não é "erro"!). |
| **Economia / Crédito Recuperável** | **Esmeralda** (`#10b981` dark / `#14532d` light) | Crédito CPC 16, `Δ Economia R$` do melhor regime, oportunidade P2 | CTAs repetidos em todo card, status técnico `ONLINE`, caixa normativa `ADI RFB 10/2026`. |
| **Ação Primária (único botão)** | **Verde Floresta Sólido** (`#10b981` / `#1b4332`) | **1 único CTA primário** na `StickyActionBar` | Botões de navegação, filtros, sub-abas e exportações secundárias. |
| **Informativo / Normativo / Neutro** | **Slate / Azul Discreto** (`#60a5fa` / `#0369a1`) | Normas, referências legais, `ONLINE`, `vProd`, metadados | Oportunidade P2 de economia (`AuditoriaErpV4Panel.tsx:56` deve virar Esmeralda!). |

---

## 9. Briefing Estruturado por Tela para o Google Stitch MCP (Top 5 Telas Críticas — Etapa 2)

### Tela 1 — **Aba 01 · Auditoria de Entrada (Passo 1 + Resultado com XML)** *(Prioridade P0)*
- **Manter:** Stepper claro `1 Parâmetros → 2 Arquivo XML`; cabeçalho NF-e resumido; os 4 conceitos financeiros (`A Recolher`, `Risco/Glosa`, `Créditos`, `CMV Real`); cálculo determinístico `DecimalHalfEven`; alertas de divergência de CNPJ.
- **Fundir:**
  - `KpiStrip` + KPIs de `CPC 16` + KPIs de `DIFAL` + KPIs de `DemonstrativoIncidencias` → **1 único `KpiStrip` SSOT** com 4 cards grandes (`tabular-nums`, sem truncar subtítulos!) + **CMV unitário médio/faixa** e **ST retida na origem** visíveis acima da dobra.
  - Banners duplicados de CNPJ e Críticas → **1 única faixa consolidada** respeitando tokens do tema escuro (zero `#fef2f2` hardcoded!).
  - 5 tabelas repetidas do mesmo item → **1 Workstation Unificada** com 4 abas internas (`Visão Geral`, `DIFAL/Art.16/ST`, `De-Para & Saneamento`, `Enquadramento v4 / CPC 16`) e **paginação virtual** para 82+ itens.
  - 4 barras de exportação → **1 menu dropdown `Exportar ▾`** + **1 único CTA primário** na `StickyActionBar`.
- **Mover para Drawer Lateral (`NormasRightSidebar` / `ItemDetailDrawer`):** `Orquestrador DAG`, `Motor de IA`, memória passo a passo (`MVA`, `BC-ST`, `Art. 16`), textos de `RICMS/PR`, `LC 214`, `DEP-6`, `Kleene V/F/U` e `DV Mod-11`.
- **Corrigir na tela:** incluir **Simples Híbrido**, **Ano**, **Finalidade (4 opções)**, **Data Entrada PR**, **Art. 16**, **SEFA/PR 48/2026** e **B2B/B2C** em barra única compacta (visível pré e pós-upload, com feedback de recálculo).

### Tela 2 — **Aba 03 · Precificação & Margens** *(Prioridade P0)*
- **Manter:** Barra de composição visual de preço, tabela comparativa dos 4 regimes, suporte a Split Payment, Dual-Stack 2027 e Contrato CPC 16.
- **Fundir:**
  - Bloco C duplicado + `KpiStrip` → **4 KPIs decisórios únicos** (`CMV Real`, `Preço Sugerido vNF`, `Margem Líquida`, `Melhor Regime` + **`Δ Economia R$`**).
  - Bloco A + Bloco B → **1 card 2-colunas** com toggle `Unitário / Lote` (eliminando o fundo verde total do Bloco B).
  - Comparativo 4 regimes + card Simples Híbrido → **1 tabela unificada** destacando o **melhor** regime (não só o selecionado) com linha expansível do Híbrido.
  - Exportações duplicadas topo/rodapé → **1 dropdown `Exportar ▾`** (corrigir rótulo `Exportar / Aplicar Tabela`).
- **Mover para Drawer Lateral:** `Rastreabilidade & Frete CT-e` *(liberado em todos os níveis!)*, `Overrides de Alíquotas`, `CPC 16`, `Benefícios`, `ADRC-ST/ROT-ST`, `VRL/PEC`, `Mesa de Compras Multi-UF`, `Radar Combustíveis` e `Catálogo 28 Normas`.
- **Corrigir na tela:** estado vazio educativo (remover `ITEM_PADRAO` silencioso) e reconciliar `Regime Sincronizado: Não configurado` × `Regime Ativo Conectado`.

### Tela 3 — **Aba 04 · Parametrização de ERP** *(Prioridade P1)*
- **Manter:** De-Para de CFOP (`1102 → 5102`, `1403 → 5405`), status por item, validação `DEP-6`, maqueta XML e exportação CSV/JSON.
- **Fundir:**
  - *Barra Rápida* + *Form Expandido (19 campos)* → **1 único painel de Cenário** contendo `simples_hibrido` no `<select>` e corrigindo o badge de resumo.
  - N tabelas XML + tabela planilha 250 linhas + `PainelDeParaFiscal` → **1 container com 4 abas internas** (`Por Grupo`, `De-Para`, `Planilha ERP`, `XML`) + paginação (fim dos **10.986px**!).
- **Mover para Drawer Lateral:** campos avançados (`cnpjDest`, `indPres`, `finNFe`, `tpNFCredito`, `NBS`), logs `DEP-6` e notas técnicas `NT 2026.008`.
- **Corrigir na tela:** eliminar descrição genérica `ONU 1263 Tinta 3 III.` e descrição demo `"Cadeira de escritório..."`, alinhar `DEP-6` (não exibir `000001` verde para Simples Nacional) e adotar `StickyActionBar`.

### Tela 4 — **App Shell + Aba 00 · Clientes & Onboarding** *(Prioridade P1)*
- **Manter:** Navegação lateral esquerda `00–08`, busca rápida `⌘K`, alternância `Gerencial \| Sênior`, alternância de tema e painel direito `Normas`.
- **Fundir:**
  - Topbar de 9 controles (quebrando em 2 linhas) → **6 controles em 1 linha limpa** (`[Menu] [Marca] [⌘K] [Empresa+Regime] [RFB Status popover] [Gerencial\|Sênior] [⚙ Menu: Tema/Normas]`).
  - Formulário `+ Nova Empresa` sempre aberto → **Drawer/Modal** acionado por botão.
  - Infra/Sidecars RFB + Política de Risco v4 → **Accordion único `Governança & Integrações`**.
- **Mover para Drawer Lateral:** Ficha Cadastral RFB estendida (CNAEs secundários, natureza jurídica, endereço), `Política de Risco v4` e detalhes técnicos de PostgreSQL/Sidecars.
- **Corrigir na tela:** overrides `heritage-light` (`.st-theme-btn`, `.st-sidebar-toggle-btn`, `.st-infra-pill`, `.res.rank`, `.badge.ok`, `--ink-3`), `SIMPLES_HIBRIDO` em `regimeBadgeLabel`, renomear `7 · Estoque` → `7 · Crédito Estoque CBS`, adicionar `<h1>` semântico em todas as abas e corrigir bug da tecla `Home` no `tablist`.

### Tela 5 — **Aba 07 · Crédito Presumido CBS (Estoque de Abertura)** *(Prioridade P2)*
- **Manter:** Fluxo em 5 etapas, trava `31/12/2026`, vedação `UEPS`, dossiê imutável `WORM`, `F150`/`1980` e cronograma 12x.
- **Fundir:**
  - 19 mini-cards da Etapa 3 → **`KpiStrip` (4 KPIs)** + tabela resumo Bloco A × Bloco B × Espelho `1980`.
  - 4 cards da Etapa 4 (4A/4B/4C/4D) → **2 cards** (Fechamento/Dossiê + Escrituração com toggle `Modo A / Modo B`).
  - 9 cards de estado da Etapa 5 → **4 KPIs** + painel expansível dos 9 estados.
- **Mover para Drawer Lateral:** hashes `SHA-256`, prévia TXT ISO-8859-1, contadores `|0990|–|9999|`, `EstoqueConciliacaoSpedPanel` (reescrito **sem Tailwind!**) e fundamentação `ADI RFB 10/2026` / `NT 013/2026`.
- **Corrigir na tela:** pré-selecionar corretamente `SIMPLES_DAS` / `SIMPLES_HIBRIDO_REGULAR` da empresa ativa, padronizar datas para `DD/MM/AAAA`, exibir código + descrição em `DESC_EST` e manter apenas 1 CTA primário sólido na `StickyActionBar`.
