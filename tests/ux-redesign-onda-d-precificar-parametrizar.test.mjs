import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolverDescricaoComercialItem,
} from '../lib/extrator-nfe-types.ts';
import { extrairDadosXmlNfe } from '../lib/extrator-nfe.ts';

const rootDir = process.cwd();
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('Onda D — Aba 03 (Precificação), Aba 04 (Parametrização ERP + infAdProd + DEP-6) e Higienização Abas 02/06/07/08', async (t) => {
  // ── Task D1: Aba 03 (Precificação & Margens) ─────────────────────────────
  await t.test('D1.1 Controles destinacao/crtEmitente/origemMercadoria/modFrete acessíveis no modo Gerencial', () => {
    const cenarioSrc = read('components/precificar/PrecificarCenarioCard.tsx');
    const precSrc = read('components/Precificar.tsx');
    assert.ok(
      cenarioSrc.includes('destinacao') &&
        cenarioSrc.includes('crtEmitente') &&
        cenarioSrc.includes('origemMercadoria') &&
        cenarioSrc.includes('modFrete'),
      'PrecificarCenarioCard deve expor destinacao, crtEmitente, origemMercadoria e modFrete mesmo no modo Gerencial'
    );
    assert.ok(
      cenarioSrc.includes('detalhes-operacao-gerencial'),
      'PrecificarCenarioCard deve possuir seção compacta data-testid="detalhes-operacao-gerencial"'
    );
    assert.ok(
      precSrc.includes('setDestinacao={st.setDestinacao}') &&
        precSrc.includes('setModFrete={st.setModFrete}'),
      'Precificar.tsx deve repassar controles operacionais para PrecificarCenarioCard'
    );
  });

  await t.test('D1.2 usePrecificarEstado consome portela_ano_calendario_v1 e portela_perfil_operacao_saida_v1 na montagem', () => {
    const src = read('components/precificar/usePrecificarEstado.ts');
    assert.ok(
      src.includes("localStorage.getItem('portela_ano_calendario_v1')"),
      'usePrecificarEstado deve ler localStorage portela_ano_calendario_v1 na montagem inicial'
    );
    assert.ok(
      src.includes("sessionStorage.getItem('portela_perfil_operacao_saida_v1')"),
      'usePrecificarEstado deve ler sessionStorage portela_perfil_operacao_saida_v1 na montagem inicial'
    );
  });

  await t.test('D1.3 PrecificarExportacaoBar reconcilia rótulo de regime e usa ExportMenuDropdown único', () => {
    const src = read('components/precificar/PrecificarExportacaoBar.tsx');
    assert.ok(
      !src.includes("'Não configurado'"),
      'PrecificarExportacaoBar não deve exibir "Não configurado" contradizendo "Regime Ativo Conectado"'
    );
    assert.ok(
      src.includes('ExportMenuDropdown'),
      'PrecificarExportacaoBar deve usar ExportMenuDropdown único'
    );
    assert.ok(
      !src.includes('Exportar Resumido') && !src.includes('Exportar Detalhado'),
      'Botões duplicados de exportação devem ser unificados no ExportMenuDropdown'
    );
  });

  await t.test('D1.4 Precificar.tsx remove 70% Conforme hardcoded e altera CTA para Ir para Parametrização ERP →', () => {
    const src = read('components/Precificar.tsx');
    assert.ok(
      !src.includes('regularPct: (resultado?.resultado.margemRealizadaPct ?? 0) >= st.margemAlvo ? 70 : 40'),
      'Precificar.tsx não deve conter proporções hardcoded 70/20/10 em KpiStrip'
    );
    assert.ok(
      !src.includes('Exportar / Aplicar Tabela'),
      'CTA enganoso "Exportar / Aplicar Tabela" deve ser substituído'
    );
    assert.ok(
      src.includes('Ir para Parametrização ERP →'),
      'StickyActionBar deve exibir CTA "Ir para Parametrização ERP →"'
    );
    assert.ok(
      src.includes("tab: 'parametrizar'"),
      'CTA deve navegar para aba parametrizar'
    );
  });

  await t.test('D1.5 Bloco B sem fundo verde integral e tabela dos 4 regimes com coluna Δ Economia e destaque vencedor', () => {
    const src = read('components/precificar/PrecificarSplitPaymentCard.tsx');
    assert.ok(
      !src.includes("className=\"card\" style={{ background: 'var(--accent-emerald-glow)'"),
      'Bloco B não deve usar fundo verde integral sobre o container inteiro'
    );
    assert.ok(
      src.includes('Δ Economia'),
      'Tabela comparativa dos 4 regimes deve exibir coluna explícita Δ Economia'
    );
    assert.ok(
      src.includes('Vencedor') || src.includes('isMelhorMargem ?'),
      'Linha do regime vencedor deve receber destaque visual próprio'
    );
  });

  // ── Task D2: Aba 04 (Parametrização ERP) + Eucatex <infAdProd> + DEP-6 ──
  await t.test('D2.1 resolverDescricaoComercialItem resolve descrições ONU ANTT com infAdProd', () => {
    const r1 = resolverDescricaoComercialItem('ONU 1263 Tinta 3 III.', 'EUC GEL REMOVEDOR DE TINTA (BS)');
    assert.equal(r1.titulo, 'EUC GEL REMOVEDOR DE TINTA (BS)');
    assert.equal(r1.subtituloAnTT, 'ONU 1263 Tinta 3 III.');

    const r2 = resolverDescricaoComercialItem('Caixa Sifonada 100mm', 'Info complementar qualquer');
    assert.equal(r2.titulo, 'Caixa Sifonada 100mm');
    assert.equal(r2.subtituloAnTT, undefined);

    const r3 = resolverDescricaoComercialItem('ONU 1263 Tinta 3 III.', '');
    assert.equal(r3.titulo, 'ONU 1263 Tinta 3 III.');
    assert.equal(r3.subtituloAnTT, undefined);
  });

  await t.test('D2.2 NF-e real Eucatex (412611...) propaga <infAdProd> e preserva xProd fiscal', () => {
    const xmlPath = path.join(
      rootDir,
      'tests/fixtures/xml/reais-2026/41261114675270010412550100000143021260795666-procNFe.xml'
    );
    const xml = fs.readFileSync(xmlPath, 'utf8');
    const dados = extrairDadosXmlNfe(xml, new Map());
    assert.ok(dados.itens.length >= 3, 'Eucatex deve conter múltiplos itens');
    assert.equal(dados.itens[0].xProd, 'ONU 1263 Tinta 3 III.');
    assert.equal(dados.itens[0].infAdProd, 'EUC GEL REMOVEDOR DE TINTA (BS)');
    const res0 = resolverDescricaoComercialItem(dados.itens[0].xProd, dados.itens[0].infAdProd);
    assert.equal(res0.titulo, 'EUC GEL REMOVEDOR DE TINTA (BS)');
    assert.equal(res0.subtituloAnTT, 'ONU 1263 Tinta 3 III.');
  });

  await t.test('D2.3 ParametrizacaoItemInput e conversores propagam infAdProd', () => {
    const typesSrc = read('lib/extrator-nfe-types.ts');
    const extratorSrc = read('lib/extrator-nfe.ts');
    const auditSrc = read('lib/types/item-fiscal-auditado.ts');
    assert.match(typesSrc, /interface ParametrizacaoItemInput[\s\S]*?infAdProd\?:/);
    assert.match(extratorSrc, /codigoProduto:[\s\S]*?infAdProd:\s*item\.infAdProd/);
    assert.match(auditSrc, /export function converterAuditadoParaParametrizacao[\s\S]*?infAdProd:\s*auditado\.rawItem\?\.infAdProd/);
  });

  await t.test('D2.4 Trava DEP-6 sem fallback silencioso 000001 em ParametrizacaoERP, Classificar e ParametrizarLoteCard', () => {
    const paramErpSrc = read('components/ParametrizacaoERP.tsx');
    assert.ok(
      !paramErpSrc.includes("|| '000001'"),
      'ParametrizacaoERP.tsx não deve fazer fallback silencioso para 000001'
    );
    assert.ok(
      paramErpSrc.includes('A confirmar (DEP-6)'),
      'ParametrizacaoERP.tsx deve exibir A confirmar (DEP-6) quando ausente'
    );
    assert.ok(
      !paramErpSrc.includes('anoReforma: 2026,'),
      'ParametrizacaoERP.tsx não deve fixar anoReforma: 2026 diretamente'
    );
    assert.ok(
      paramErpSrc.includes("item.pisCofins?.cstPisCofinsEntradaSugerido || item.cstPisCofinsEntrada || '50'"),
      'ParametrizacaoERP.tsx deve possuir fallback || \'50\' no JSX'
    );

    const classificarSrc = read('components/Classificar.tsx');
    assert.ok(
      !classificarSrc.includes("|| '000001'"),
      'Classificar.tsx não deve fazer fallback silencioso para 000001'
    );

    const loteCardSrc = read('components/parametrizar/ParametrizarLoteCard.tsx');
    assert.ok(
      loteCardSrc.includes('A confirmar (DEP-6)'),
      'ParametrizarLoteCard deve exibir badge âmbar A confirmar (DEP-6)'
    );
  });

  await t.test('D2.5 Paginação 10/pág e busca em ParametrizarLoteCard + StickyActionBar com 1 st-btn-primary em Parametrizar', () => {
    const loteCardSrc = read('components/parametrizar/ParametrizarLoteCard.tsx');
    assert.ok(loteCardSrc.includes('10'), 'ParametrizarLoteCard deve paginar em 10 itens por página');
    assert.ok(
      loteCardSrc.includes('busca-lote-parametrizar'),
      'ParametrizarLoteCard deve ter campo de busca SKU/descrição/NCM'
    );
    assert.ok(
      loteCardSrc.includes('Anterior') && loteCardSrc.includes('Próxima'),
      'ParametrizarLoteCard deve ter controles Anterior e Próxima'
    );
    assert.ok(
      loteCardSrc.includes('resolverDescricaoComercialItem'),
      'ParametrizarLoteCard deve usar resolverDescricaoComercialItem'
    );

    const paramSrc = read('components/Parametrizar.tsx');
    assert.ok(
      paramSrc.includes('StickyActionBar') && paramSrc.includes('Exportar Carga ERP'),
      'Parametrizar.tsx deve ter StickyActionBar com CTA Exportar Carga ERP'
    );
    const paramLines = paramSrc.split(/\r?\n/).length;
    assert.ok(paramLines <= 450, `Parametrizar.tsx deve ter <= 450 linhas (atual: ${paramLines})`);
    const precLines = read('components/Precificar.tsx').split(/\r?\n/).length;
    assert.ok(precLines <= 450, `Precificar.tsx deve ter <= 450 linhas (atual: ${precLines})`);
  });

  // ── Task D3: Higienização Final (Abas 02/06/07/08) ───────────────────────
  await t.test('D3.1 Lote.tsx alinha passo 1 para CSV/TSV/TXT', () => {
    const loteSrc = read('components/Lote.tsx');
    assert.ok(
      loteSrc.includes('1. Enviar planilha CSV/TSV/TXT'),
      'Lote.tsx deve exibir título "1. Enviar planilha CSV/TSV/TXT"'
    );
  });

  await t.test('D3.2 ApuracaoAssistidaRfb unifica exportações em ExportMenuDropdown e recolhe telemetria em details', () => {
    const src = read('components/ApuracaoAssistidaRfb.tsx');
    assert.ok(src.includes('ExportMenuDropdown'), 'ApuracaoAssistidaRfb deve usar ExportMenuDropdown');
    assert.ok(
      !src.includes('btn-exportar-html-aba6-topo') && !src.includes('btn-exportar-html-aba6-rodape'),
      'ApuracaoAssistidaRfb não deve duplicar botões HTML topo/rodapé'
    );
    assert.ok(
      src.includes('<details'),
      'Telemetria detalhada dos 3 sidecars deve ficar em <details> compacto recolhível'
    );
    const primaryMatches = src.match(/st-btn-primary/g) || [];
    assert.ok(primaryMatches.length <= 1, `ApuracaoAssistidaRfb deve ter no máximo 1 st-btn-primary (atual: ${primaryMatches.length})`);
  });

  await t.test('D3.3 Aba 07 formata datas em DD/MM/AAAA e exibe código + descrição em DESC_EST', () => {
    const fmtSrc = read('components/estoque-cbs/estoque-cbs-formatters.ts');
    const cfgSrc = read('components/estoque-cbs/EstoqueConfiguracaoPanel.tsx');
    const sanSrc = read('components/estoque-cbs/EstoqueSaneamentoPanel.tsx');
    const drwSrc = read('components/estoque-cbs/EstoqueSaneamentoDrawer.tsx');

    assert.ok(fmtSrc.includes('formatarDataBr') && fmtSrc.includes('DESC_EST_OPCOES'));
    assert.ok(
      cfgSrc.includes('31/12/2026') && !cfgSrc.includes('value="2026-12-31"'),
      'EstoqueConfiguracaoPanel deve exibir 31/12/2026 no campo visual de data-base'
    );
    assert.ok(
      sanSrc.includes('DESC_EST_OPCOES') && drwSrc.includes('DESC_EST_OPCOES'),
      'EstoqueSaneamentoPanel e Drawer devem usar DESC_EST_OPCOES descritivo'
    );
  });

  await t.test('D3.4 Regras.tsx input#update-token possui minHeight 44px', () => {
    const src = read('components/Regras.tsx');
    assert.match(src, /id="update-token"[\s\S]*?minHeight:\s*'44px'/);
  });

  // ── Fix-loop rodada 1 (Onda D & Whole-Branch) ────────────────────────────
  await t.test('Fix-loop #1 Classificar.tsx separa ehSimplesTradicional, badge DEP-6 e regex de ano', () => {
    const src = read('components/Classificar.tsx');
    const ehDecl = src.match(/const ehSimplesTradicional = regimeUi === 'simples'/g) || [];
    assert.ok(ehDecl.length >= 2, 'Classificar (pai) e Resultado devem definir ehSimplesTradicional = regimeUi === \'simples\'');
    assert.ok(
      !/cstIbsCbs:[^\n]*regime === 'simples'/.test(src) &&
        !/cClassTrib:[^\n]*regime === 'simples'/.test(src),
      'Nenhum payload ERP de Classificar.tsx deve testar regime === \'simples\' para cstIbsCbs ou cClassTrib'
    );
    assert.ok(
      /crt:\s*regime === 'simples' \? '1' : '3'/.test(src),
      'crt deve permanecer \'1\' tanto para simples quanto simples_hibrido'
    );
    assert.ok(src.includes('Simples Híbrido (IBS/CBS por fora)'));
    assert.ok(src.includes('<span className="badge amber">A confirmar (DEP-6)</span>'));
    assert.ok(!src.includes("> '31/12/2026'"), 'Classificar.tsx não deve comparar data DD/MM/YYYY lexicograficamente');
    assert.ok(src.includes('/(\\d{4})/'), 'Classificar.tsx deve extrair ano via regex /(\\d{4})/');
  });

  await t.test('Fix-loop #2 ParametrizarLoteCard usa isNcmQuery na busca alfanumérica', () => {
    const src = read('components/parametrizar/ParametrizarLoteCard.tsx');
    assert.ok(
      src.includes('isNcmQuery') && src.includes('!/[a-z]/i.test(termo)'),
      'ParametrizarLoteCard deve proteger busca NCM contra termos alfanuméricos'
    );
  });

  await t.test('Fix-loop #3 e #4 AuditoriaEntrada propaga infAdProd e ParametrizacaoERP usa resolverDescricaoComercialItem + badge DEP-6', () => {
    const audSrc = read('components/AuditoriaEntrada.tsx');
    const erpSrc = read('components/ParametrizacaoERP.tsx');
    const infMatches = audSrc.match(/infAdProd:\s*(aud\.rawItem\?\.infAdProd|it\.infAdProd)/g) || [];
    assert.equal(infMatches.length, 2, 'AuditoriaEntrada.tsx deve propagar infAdProd nos dois mapas de baseAudit.itens');
    assert.ok(erpSrc.includes('resolverDescricaoComercialItem(item.xProd, item.infAdProd)'));
    assert.ok(erpSrc.includes('<span className="badge amber">A confirmar (DEP-6)</span>'));
    assert.ok(!erpSrc.includes('? anoRaw : 2026'), 'ParametrizacaoERP.tsx deve usar fallback 2027');
  });

  await t.test('Fix-loop #5 PrecificarSplitPaymentCard sem #047857 e sem /mês', () => {
    const src = read('components/precificar/PrecificarSplitPaymentCard.tsx');
    assert.ok(!src.includes('#047857'), 'PrecificarSplitPaymentCard não deve ter #047857 hardcoded');
    assert.ok(!src.includes('/mês'), 'PrecificarSplitPaymentCard deve usar /lote em vez de /mês');
  });

  await t.test('Fix-loop #6 e #7 Zero min-h-[44px] em components/** e rótulos legíveis de regime/destinação', () => {
    const acharMinH = (dir) => {
      const encontrados = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) encontrados.push(...acharMinH(full));
        else if (/\.(tsx|ts)$/.test(entry.name)) {
          if (fs.readFileSync(full, 'utf8').includes('min-h-[44px]')) {
            encontrados.push(path.relative(rootDir, full));
          }
        }
      }
      return encontrados;
    };
    assert.deepEqual(acharMinH(path.join(rootDir, 'components')), []);
    assert.ok(!read('components/Precificar.tsx').includes('Regime: {st.regime.toUpperCase()}'));
    assert.ok(read('components/Parametrizar.tsx').includes('obterRotuloRegimeResumo(st.ctx.regime, st.ctx.regApIBSCBSSN)'));
    assert.ok(read('components/Parametrizar.tsx').includes('st.ctx.anoReforma || 2027'));
  });
});
