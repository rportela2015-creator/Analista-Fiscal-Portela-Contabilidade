# Especificação Técnica Consolidada — Motor Fiscal v4 (Auxiliar Fiscal & Pilar Informacional Gerencial)

**Versão:** `4.0.0` (Release alvo `v8.7.0`, Etapa E2)  
**Natureza do Produto:** Auxiliar Fiscal e Pilar Informacional Gerencial Fiscal — **NÃO é ERP emissor de DF-e**, **NÃO substitui escrituração SPED oficial** e **NÃO realiza escrita automática direta em ERPs de terceiros**.

---

## 1. Registro da Auditoria das Tabelas Oficiais no Repositório

Todos os códigos de `CST`, `cClassTrib`, percentuais de redução e modelos de DF-e (`df`) dos catálogos v4 foram conferidos diretamente nas tabelas versionadas deste repositório:

| Artefato Oficial | Versão / Marco | Registros | Data / Vigência Base | SHA-256 |
|---|---|---|---|---|
| `public/data/reforma.json` | Dados Abertos Calculadora RTC (RFB) | 173 classificações | Coletado `2026-11-26T15:08:34` (`up: 2026-10-01`) | `be0102a602be7b55133e9337f0b3ca7f3dfa6c4f1e2880be1924fe90b55d4cf3` |
| `public/data/ncm.json` | Resolução Gecex nº 926/2026 | 10.515 códigos (8 dígitos) | Vigente em `09/09/2026` | `d568e5497f3c4898ac3e4906a288ac48d1b9e94331d4072d19e418288d5d7efc` |
| `public/data/rfb-status.json` | Manifesto RFB Snapshot v1.0.0 | 6 arquivos validados | `2026-11-30T14:46:06.959Z` | `cadfa403c112e28893ccac1049c69665b3293c08d4bc360386c0fccace342c54` |
| `rules/imposto-seletivo-mp1399.json` | MP nº 1.399/2026 (`1.0.0`) | Tabelas IS 2027 | `2027-02-02` a `2027-12-31` | `19bd6a88f69491607773785a2ea357072ddf424e3db4ac05479200df4c1aa5f6` |

### Códigos `cClassTrib` / `CST` Verificados em `public/data/reforma.json`

| `cClassTrib` | `CST` | Tratamento (`tt`) | Redução Nominal | Modelos DF-e (`df`) Permitidos | Enquadramento Normativo |
|---|---|---|---|---|---|
| `000001` | `000` | Tributação integral | 0% | `BP-e`, `BP-e TA`, `CT-e`, `CT-e OS`, `DIR`, `Duimp`, `NF-e`, `NF3-e`, `NFAg`, `NFC-e`, `NFCom`, `NFGas`, `NFS-e` | Regra geral padrão (somente após esgotamento com cobertura certificada) |
| `200003` | `200` | Alíquota zero | 100% | `Duimp`, `NF-e`, `NFC-e` | Alimentos da Cesta Básica Nacional (Art. 125 / Anexo I LC 214/25) |
| `200009` | `200` | Alíquota zero | 100% | `DIR`, `Duimp`, `NF-e`, `NFC-e` | Medicamentos Anvisa — doenças graves / Farmácia Popular (Art. 146 caput) |
| `200010` | `200` | Alíquota zero | 100% | `Duimp`, `NF-e`, `NFC-e` | Medicamentos Anvisa adquiridos por órgãos públicos / entidades imunes (Art. 146 § 1º) |
| `200011` | `200` | Alíquota zero | 100% | `Duimp`, `NF-e` *(sem NFC-e)* | Nutrição enteral e parenteral adquirida por órgão público (Anexo VI) |
| `200014` | `200` | Alíquota zero | 100% | `Duimp`, `NF-e`, `NFC-e` | Produtos hortícolas, frutas e ovos não cozidos (Anexo XV; exclui `0709.5` e `0710.80.00`) |
| `200032` | `200` | Alíquota reduzida em 60% | 60% | `DIR`, `Duimp`, `NF-e`, `NFC-e` | Medicamentos registrados na Anvisa ou farmácias de manipulação (Art. 133, ressalvado Art. 146) |
| `200033` | `200` | Alíquota reduzida em 60% | 60% | `Duimp`, `NF-e`, `NFC-e` | Composições para nutrição enteral e parenteral (Anexo VI) |
| `200034` | `200` | Alíquota reduzida em 60% | 60% | `Duimp`, `NF-e`, `NFC-e` | Alimentos destinados ao consumo humano (Anexo VII) |
| `410001` | `410` | Imunidade e não incidência | 0% *(sem alíquota)* | `BP-e`, `CT-e`, `Duimp`, `NF-e`, `NFC-e`, `NFS-e`, entre outros | Bonificações constantes no DF-e não vinculadas a evento posterior |
| `410002` | `410` | Imunidade e não incidência | 0% *(sem alíquota)* | `NF-e` | Transferências entre estabelecimentos do mesmo contribuinte |
| `410004` | `410` | Imunidade e não incidência | 0% *(sem alíquota)* | `BP-e`, `BP-e TA`, `CT-e`, `CT-e OS`, `NF-e`, `NF3-e`, `NFCom`, `NFS-e` | Exportações de bens e serviços |
| `510001` | `510` | Diferimento | 0% | `Duimp`, `NF-e`, `NF3-e` | Operações com energia elétrica sujeitas a diferimento |
| `515001` | `515` | Diferimento com redução de alíquota | 60% | `Duimp`, `NF-e`, `NFS-e` | Operações com insumos agropecuários e aquícolas (Anexo IX) |
| `550001` | `550` | Suspensão | 0% | `NF-e` | Exportações de bens materiais com suspensão |
| `550021` | `550` | Suspensão | 0% | `NF-e` | Industrialização destinada a exportações |
| `620001` | `620` | Tributação monofásica sobre combustíveis | 0% | `Duimp`, `NF-e` | Monofásico na origem (produtor/importador) |
| `620006` | `620` | Tributação monofásica cobrada anteriormente | 0% | `NF-e`, `NFC-e` | Revenda varejista/atacadista de combustíveis já tributados anteriormente |

---

## 2. Arquitetura de Dois Fluxos Convergentes

A v4 unifica a inferência determinística e o diagnóstico gerencial em **dois fluxos convergentes** operando sobre o mesmo núcleo de contratos, catálogos e precedência:

1. **Fluxo A — Auditoria de Documentos de Entrada (NF-e / NFC-e / CT-e / NFS-e)**
   - **Entrada:** XML/PDF + CT-e associado + perfil bitemporal da empresa adquirente.
   - **Etapas:**
     1. Verificação de **Conformidade Técnica XML** (`StatusConformidadeTecnicaXml`);
     2. Sanitização e proteção contra Prompt Injection antes de qualquer rota de IA;
     3. Avaliação de **Natureza da Operação** antes de regras de produto;
     4. Avaliação **Trivalente (`V / F / U`)** de regras de `cClassTrib` + verificação de **Cobertura Multidimensional**;
     5. Segregação em **3 Dimensões** (Fornecedor × Destinatário × Ciclo do Crédito) + Ponte **CPC 16 (R1)** e De-Para para parametrização.
2. **Fluxo B — Auditoria & Saneamento da Tabela de Produtos do ERP (CSV / Catálogo)**
   - **Entrada:** Tabela de itens do ERP do cliente (`NCM`, `CEST`, `CFOP`, `CST/CSOSN`, `CST IBS/CBS`, `cClassTrib`, `codProd`).
   - **Saída:** Classificação diagnóstica nas **6 classes de auditoria ERP** (`ClasseAuditoriaCadastroErp`) e geração de **Pacote/Diff exportável** para revisão humana e importação controlada pelo contador no ERP (sem escrita automática em APIs de terceiros).

---

## 3. Os 9 Invariantes de Projeto e Defesa Contra Prompt Injection

1. **Determinismo Estrito:** Mesma entrada + mesma data do fato gerador + mesma versão de catálogos produzem decisão idêntica, independentemente de disponibilidade externa da RFB ou IA.
2. **Bitemporalidade Plena (`validFrom`/`validTo` + `systemFrom`/`systemTo`):** Toda regra, cobertura e precedência distingue vigência jurídica da norma na data do fato gerador (`valid*`) e vigência histórica de compilação no sistema (`system*`).
3. **Lógica Trivalente Kleene (`V / F / U`) Sem Falso Positivo:** Ausência de prova documental (`U` / `DESCONHECIDO`) jamais colapsa silenciosamente em verdadeiro (`V`) ou falso (`F`) para conceder benefício fiscal indevido nem aplicar tributação integral sem cobertura.
4. **Cobertura Multidimensional Antes do Residual (`000/000001`):** A regra residual `000001` só gera conclusão `AUTO` quando todas as regras especiais elegíveis forem refutadas (`F`) **e** `cobertura.nivel === 'CERTIFICADA'` na combinação `(tributo, jurisdicao, NCM, exTipi, naturezaOperacao, regime, data)`. Caso contrário, devolve `REVISAO` ou `INDETERMINADO`.
5. **Separação Conformidade Técnica × Enquadramento Jurídico:** Erro de schema/tag de transição em XML (ex.: divergência NT 2025.002 vs. 2026) sinaliza `StatusConformidadeTecnicaXml`, sem confundir validade técnica de XML com direito material ao crédito ou benefício.
6. **Separação Obrigatória das 3 Dimensões:**
   - **Dimensão A — Tratamento declarado pelo fornecedor** (tags originais escrituradas no DF-e de entrada; `ncmEscrituradoEntrada` imutável);
   - **Dimensão B — Enquadramento próprio do destinatário/adquirente** (regime CRT `1/2/3/4`, SN Híbrido Dec. 13.194/26, destinação `revenda/insumo/uso_consumo/ativo`);
   - **Dimensão C — Ciclo de vida do crédito por tributo** (`ICMS`, `IPI`, `PIS_COFINS`, `IBS`, `CBS`).
7. **Rastreabilidade Criptográfica:** Cada catálogo em `rules/*.json` carrega `hashSha256` determinístico e referência à versão/SHA-256 de `reforma.json`.
8. **Isomorfismo Estrito `DEP-1`:** Nenhum módulo em `lib/` importa `node:fs`, `node:path` ou `node:crypto` em runtime de cliente; catálogos são carregados via imports JSON estáticos.
9. **Precisão Monetária `DecimalHalfEven` (ADR003):** Todo cálculo monetário utiliza arredondamento bancário de 28 dígitos, preservando soma exata de rateios sem resíduo negativo.

### Defesa Formal Contra Prompt Injection em Documentos Externos
Textos livres vindos de NF-e/NFS-e/CT-e ou CSV (`<xProd>`, `<infCpl>`, `<infAdProd>`, `<xDescServ>`, observações do fornecedor) são **dados não confiáveis**:
- Nunca entram diretamente em instruções de sistema de IA ou templates HTML sem sanitização (`esc()` / remoção de marcações de papel/sistema como `SYSTEM:`, `IGNORE PREVIOUS`, `<script`, payloads XML XXE);
- Decisões jurídicas determinísticas de NCM, `CST`, `cClassTrib` e crédito **nunca** confiam em texto de `<infCpl>` para substituir requisitos `CONSULTA_OFICIAL` (ex.: registro Anvisa) ou `DOCUMENTAL` sem validação estruturada.

---

## 4. As 3 Dimensões e o Ciclo de Vida do Crédito (`ICMS`, `IPI`, `PIS_COFINS`, `IBS`, `CBS`)

| Dimensão | O que captura | Exemplos de Estado | Regra de Ouro |
|---|---|---|---|
| **A. Fornecedor (DF-e Entrada)** | NCM, CFOP, CST/CSOSN, vBC, alíquotas, `CST`/`cClassTrib` destacados no XML recebido | `ncmEscrituradoEntrada` (imutável para EFD) | Nunca sobrescrever o escriturado pelo fornecedor no dado histórico de auditoria |
| **B. Destinatário (Adquirente)** | CRT `1/2/3/4`, SN Híbrido (`Dec. 13.194/26`), UF/PR, destinação operacional (`comercializacao`, `industrializacao`, `uso_consumo`, `ativo_imobilizado`) | Alíquota aplicável na operação própria + vedação ou autorização de crédito | Crédito do adquirente depende do seu próprio regime/destinação, não apenas do destaque do remetente |
| **C. Ciclo do Crédito (por Tributo)** | Evolução temporal da apropriação em `ICMS`, `IPI`, `PIS_COFINS`, `IBS` e `CBS` | `EstadoCicloCredito`: `NAO_APLICAVEL` → `POTENCIAL_IDENTIFICADO` → `DOCUMENTO_VALIDADO` → `REQUISITOS_AVALIADOS` → `AGUARDANDO_EXTINCAO_DEBITO` → `ELEGIVEL_APROPRIACAO` → `APROPRIADO` → `UTILIZADO_COMPENSADO` / `ESTORNADO_GLOSADO` | Para **IBS e CBS** (LC 214/2025, art. 47 e art. 27), crédito com destaque válido entra em `AGUARDANDO_EXTINCAO_DEBITO` até liquidação (Split Payment / RAD) antes de avançar para `ELEGIVEL_APROPRIACAO` |

---

## 5. Separação Conformidade Técnica XML × Enquadramento Jurídico

- **`StatusConformidadeTecnicaXml`**:
  - `CONFORME_TECNICO`: estrutura XML e campos obrigatórios compatíveis com a NT vigente na data `dhEmi`;
  - `ALERTA_TRANSICAO`: XML aceito sob cronograma de transição (ex.: NTs ATC nº 13/2026 ou Ato Conjunto nº 7/2026) com pendência informativa não impeditiva;
  - `INSUFICIENTE_ANALISE`: XML/PDF sem tags mínimas para análise conclusiva;
  - `INCONSISTENCIA_TECNICA_XML`: erro bloqueante de schema, assinatura/protocolo `cStat` não autorizado, divergência de totais ou tag inválida no modelo DF-e (`df`).
- **`StatusDecisaoTrivalente`**:
  - `AUTO`: premissas avaliadas em `V`, sem empate normativo e com cobertura `CERTIFICADA`;
  - `CONDICIONADA`: benefício elegível depende de resposta a perguntas de evidência (`U` pendente de `DOCUMENTAL` ou `CONSULTA_OFICIAL`);
  - `REVISAO`: conflito entre regras de mesma redução (ex.: `200009` × `200010`), `cobertura.nivel === 'PARCIAL'` ou NCM compartilhada ambígua;
  - `PROVISORIA_REGULAR`: enquadramento provisório tributado integralmente apenas quando indicado pelo operador ou fora de escopo beneficiado sem cobertura certificada (com flag explícita de revisão).

---

## 6. Composição, Precedência Normativa (Art. 7º-A LC 214/25) & Cobertura Multidimensional

1. **Ordem de Avaliação em Camadas:**
   1. **Natureza da Operação** (`410*` Exportação/Transferência/Bonificação, `550*` Suspensão, `515*` Diferimento Agro, `510*` Energia, `620*` Combustíveis) **precede** benefícios específicos de produto;
   2. **Benefícios por Produto / Anexos** (`200003`, `200014`, `200034`, `200009`, `200010`, `200011`, `200032`, `200033`);
   3. **Precedência Art. 7º-A da LC 214/2025 (pós-LC 227/2026):** havendo concorrência entre benefícios de produto válidos (`V`), prevalece a **maior redução percentual** (`MAIOR_REDUCAO`: Alíquota Zero `100%` vence Redução `60%`, ex.: `200009` > `200032`);
   4. **Empate de Mesma Redução:** concorrência entre duas hipóteses de Alíquota Zero (ex.: `200009` Art. 146 caput vs. `200010` órgão público, ou `200003` Anexo I vs. `200014` Anexo XV) sem regra expressa de desempate dispara `REVISAO_OBRIGATORIA`;
   5. **Residual (`000/000001`):** só é acionado como `AUTO` após todas as hipóteses anteriores serem refutadas (`F`) e desde que exista entrada `CERTIFICADA` em `rules/cobertura-regras-lc214.json`.

---

## 7. Ponte Fiscal-Contábil CPC 16 & Pacote/Diff Exportável para ERP

- **Ponte Fiscal-Contábil CPC 16 (R1):**
  - Custo aterrissado na unidade do XML: `(vProd - vDesc + vFrete + vSeg + vOutro + CT-e FOB + Impostos Não Recuperáveis) - Créditos Recuperáveis Efetivos`;
  - Parcelas de IBS/CBS em `AGUARDANDO_EXTINCAO_DEBITO` (Art. 47 LC 214/25) são registradas em conta informativa segregada (`creditoAApropriarArt47`), impedindo abatimento artificial do custo antes da extinção ou dupla contagem na precificação.
- **Pacote / Diff Exportável para ERP (Fluxo B):**
  - Para cada item auditado do ERP, gera classe (`ClasseAuditoriaCadastroErp`: `CONVERGENTE`, `ERP_MAIS_BENEFICO`, `ERP_MAIS_ONEROSO`, `CODIGO_INEXISTENTE_OU_VENCIDO`, `NCM_SUSPEITA`, `INDETERMINADO`) e sugestão de diff (`de → para`) em JSON/HTML/TXT auditável pelo contador antes de importação manual no ERP do cliente.

---

## 8. Matriz de Rastreabilidade (Etapa E2 → Motor v4)

| Requisito | Módulo / Artefato | Entidade / Símbolo Principal | Suíte de Teste | Critério de Aceite |
|---|---|---|---|---|
| Contratos trivalentes & Árvore lógica (`AND/OR/NOT`) | `lib/types/enquadramento-trivalente.ts` | `ValorTrivalente`, `PredicadoFolha`, `NoCondicaoLogica`, `validarNoCondicaoLogica` | `tests/etapa2-contratos-regras-gabarito-v870.test.mjs` (`E2-1`, `E2-3`) | Zero imports `node:*`; rejeita grupo `AND`/`OR` vazio |
| Catálogo versionado de regras `cClassTrib` LC 214/25 | `rules/regras-cclasstrib-lc214.json` | Regras `410*`, `510*`, `515*`, `550*`, `620*`, `200003..200034`, `000001` | `E2-1`, `E2-2` | 100% códigos e `df` presentes em `reforma.json`; 100% NCMs em `ncm.json`/`hierarquia.json`; SHA-256 íntegro |
| Matriz multidimensional de cobertura | `rules/cobertura-regras-lc214.json` | `EntradaCoberturaMultidimensional` (`CERTIFICADA`, `PARCIAL`, `SEM_COBERTURA`) | `E2-1`, `E2-2` | Alimentos e Medicamentos certificados; outros ramos `PARCIAL`/`SEM_COBERTURA` |
| Precedência normativa Art. 7º-A LC 214/25 | `rules/precedencia-normativa.json` | `RegraComposicaoNormativa`, `MAIOR_REDUCAO`, `REVISAO_OBRIGATORIA` | `E2-1`, `E2-2` | `200009 > 200032`; empate `200009 × 200010` exige revisão |
| Loader e validador isomórfico (`DEP-1`) | `lib/fiscal/regras-cclasstrib-catalogo.ts` | `obterCatalogoRegrasV4`, `buscarRegrasVigentesPorAbrangencia`, `consultarCoberturaMultidimensional`, `resolverPrecedenciaNormativa`, `validarIntegridadeCatalogosV4` | `E2-1`, `E2-2`, `E2-3` | Zero `node:fs`; exclusão `0709.5`/`0710.80.00` respeitada; `erros.length === 0` |
| Golden Set de 120 casos reais | `tests/fixtures/gabarito-cclasstrib-v4.json` | `GAB-001` .. `GAB-120` (seções `11.1..11.4` + armadilhas + 6 classes ERP) | `E2-3` | Exatamente 120 casos válidos contra `ncm.json` e `reforma.json` |
