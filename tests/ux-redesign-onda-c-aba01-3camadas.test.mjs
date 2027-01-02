import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = process.cwd();

function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function montarJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="onda-c-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const actWarnings = [];
  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };
  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  for (const k of ['HTMLElement', 'HTMLButtonElement', 'HTMLInputElement', 'Event', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'Node', 'Text']) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map((a) => String(a ?? '')).join(' ');
    if (/not wrapped in act\(/i.test(msg)) actWarnings.push(msg);
    prev.consoleError(...args);
  };
  return {
    w,
    actWarnings,
    restore() {
      g.window = prev.window;
      g.document = prev.document;
      if (prev.navigator !== undefined) {
        Object.defineProperty(g, 'navigator', { value: prev.navigator, writable: true, configurable: true });
      }
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      console.error = prev.consoleError;
      dom.window.close();
    },
  };
}

test('Onda C1: ExportMenuDropdown e FiscalTooltip acessiveis, >= 44px e zero DEP-1', async (t) => {
  await t.test('arquivos existem, sao exportados em components/ui/index.ts e sem node:*', () => {
    const exportPath = path.join(ROOT, 'components/ui/ExportMenuDropdown.tsx');
    const tipPath = path.join(ROOT, 'components/ui/FiscalTooltip.tsx');
    assert.ok(fs.existsSync(exportPath), 'ExportMenuDropdown.tsx deve existir');
    assert.ok(fs.existsSync(tipPath), 'FiscalTooltip.tsx deve existir');

    const exportSrc = readSrc('components/ui/ExportMenuDropdown.tsx');
    const tipSrc = readSrc('components/ui/FiscalTooltip.tsx');
    const indexSrc = readSrc('components/ui/index.ts');

    assert.ok(exportSrc.includes('aria-haspopup="menu"'));
    assert.ok(exportSrc.includes('aria-expanded'));
    assert.ok(exportSrc.includes('role="menu"'));
    assert.ok(exportSrc.includes('role="menuitem"'));
    assert.ok(exportSrc.includes('Escape'));
    assert.ok(exportSrc.includes('44px'));
    assert.ok(!/from\s+['"]node:/.test(exportSrc), 'DEP-1 violado em ExportMenuDropdown');

    assert.ok(tipSrc.includes('role="tooltip"'));
    assert.ok(tipSrc.includes('aria-describedby'));
    assert.ok(tipSrc.includes('Escape'));
    assert.ok(!/from\s+['"]node:/.test(tipSrc), 'DEP-1 violado em FiscalTooltip');

    assert.ok(indexSrc.includes('ExportMenuDropdown'), 'index.ts deve exportar ExportMenuDropdown');
    assert.ok(indexSrc.includes('FiscalTooltip'), 'index.ts deve exportar FiscalTooltip');

    const css = readSrc('app/globals.css');
    assert.ok(css.includes('.st-export-menu'), 'globals.css deve estilizar .st-export-menu');
    assert.ok(css.includes('.st-fiscal-tooltip'), 'globals.css deve estilizar .st-fiscal-tooltip');
  });

  await t.test('interacao JSDOM: ExportMenuDropdown abre menu, navega e fecha com Escape', async () => {
    const env = montarJsdom();
    try {
      const React = (await import('react')).default;
      const { act } = await import('react');
      const { createRoot } = await import('react-dom/client');
      const ExportMenuDropdown = (await import('../components/ui/ExportMenuDropdown.tsx')).default;

      let acionado = '';
      const host = env.w.document.getElementById('onda-c-root');
      const root = createRoot(host);

      await act(async () => {
        root.render(
          React.createElement(ExportMenuDropdown, {
            label: 'Exportar',
            align: 'left',
            dataTestId: 'export-menu-test',
            items: [
              { id: 'html', label: 'Laudo HTML', onSelect: () => { acionado = 'html'; } },
              { id: 'csv', label: 'Planilha CSV', onSelect: () => { acionado = 'csv'; } },
            ],
          })
        );
      });

      const trigger = host.querySelector('[data-testid="export-menu-test"]');
      assert.ok(trigger);
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');

      await act(async () => {
        trigger.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      });
      assert.equal(trigger.getAttribute('aria-expanded'), 'true');
      const menu = host.querySelector('[role="menu"]');
      assert.ok(menu, 'Menu deve abrir ao clicar');
      assert.ok(menu.className.includes('is-align-left'), 'Menu deve suportar align="left"');
      const items = menu.querySelectorAll('[role="menuitem"]');
      assert.equal(items.length, 2);

      // Navegacao ArrowDown
      await act(async () => {
        menu.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      });
      assert.equal(env.w.document.activeElement, items[0], 'ArrowDown deve mover foco para o primeiro menuitem');

      await act(async () => {
        items[1].dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      });
      assert.equal(acionado, 'csv');
      assert.equal(host.querySelector('[role="menu"]'), null, 'Menu deve fechar apos selecionar');
      assert.equal(env.w.document.activeElement, trigger, 'Foco deve retornar ao trigger apos selecao');

      // Reabre e fecha com Escape
      await act(async () => {
        trigger.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      });
      assert.ok(host.querySelector('[role="menu"]'));
      await act(async () => {
        env.w.document.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      assert.equal(host.querySelector('[role="menu"]'), null, 'Escape deve fechar o menu');
      assert.equal(env.w.document.activeElement, trigger, 'Foco deve retornar ao trigger apos Escape');

      await act(async () => {
        root.unmount();
      });
      assert.equal(env.actWarnings.length, 0);
    } finally {
      env.restore();
    }
  });

  await t.test('interacao JSDOM: FiscalTooltip abre por clique/hover/foco e fecha com Escape', async () => {
    const env = montarJsdom();
    try {
      const React = (await import('react')).default;
      const { act } = await import('react');
      const { createRoot } = await import('react-dom/client');
      const FiscalTooltip = (await import('../components/ui/FiscalTooltip.tsx')).default;

      const host = env.w.document.getElementById('onda-c-root');
      const root = createRoot(host);

      await act(async () => {
        root.render(
          React.createElement(FiscalTooltip, {
            term: 'DEP-6',
            explanation: 'Nunca presumir cClassTrib 000001 sem confirmacao.',
          })
        );
      });

      const trigger = host.querySelector('button');
      assert.ok(trigger);
      assert.equal(host.querySelector('[role="tooltip"]'), null);

      await act(async () => {
        trigger.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
      });
      const tip = host.querySelector('[role="tooltip"]');
      assert.ok(tip, 'Tooltip deve abrir ao clicar (suporte touch)');
      assert.equal(trigger.getAttribute('aria-describedby'), tip.id);
      assert.equal(trigger.getAttribute('aria-pressed'), 'true', 'Clique deve fixar tooltip (pinned)');
      assert.ok(tip.textContent?.includes('000001'));

      // mouseout nao deve fechar quando pinned
      await act(async () => {
        trigger.parentElement?.dispatchEvent(new env.w.MouseEvent('mouseout', { bubbles: true }));
      });
      assert.ok(host.querySelector('[role="tooltip"]'), 'MouseLeave nao deve fechar tooltip quando pinned');

      await act(async () => {
        env.w.document.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      assert.equal(host.querySelector('[role="tooltip"]'), null, 'Escape deve fechar tooltip');

      await act(async () => {
        trigger.focus();
      });
      assert.ok(host.querySelector('[role="tooltip"]'), 'Tooltip deve abrir no foco');

      await act(async () => {
        env.w.document.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      assert.equal(host.querySelector('[role="tooltip"]'), null, 'Escape deve fechar tooltip apos foco');

      await act(async () => {
        trigger.parentElement?.dispatchEvent(new env.w.MouseEvent('mouseover', { bubbles: true }));
      });
      assert.ok(host.querySelector('[role="tooltip"]'), 'Tooltip deve abrir no hover');

      await act(async () => {
        root.unmount();
      });
      assert.equal(env.actWarnings.length, 0);
    } finally {
      env.restore();
    }
  });
});

test('Onda C2: Zero cores claras hardcoded e 4 KPIs SSOT com CMV unitario + barra contextual', () => {
  const arquivosAlvo = [
    'components/AuditoriaEntrada.tsx',
    'components/auditoria/AuditoriaUploadPanel.tsx',
    'components/auditoria/AuditoriaDifalResumoCard.tsx',
    'components/auditoria/DemonstrativoIncidenciasCard.tsx',
    'components/auditoria/DemonstrativoItemDetalhe.tsx',
    'components/auditoria/AuditoriaBarraExportacao.tsx',
  ];
  const proibidas = /#fef2f2|#fff7ed|#f0fdf4|#eff6ff|#fffbeb|#fee2e2|#fefce8|#e2e8f0|#c2410c|#451a03/i;

  for (const rel of arquivosAlvo) {
    const src = readSrc(rel);
    const m = src.match(proibidas);
    assert.equal(m, null, `Cor hardcoded ${m?.[0]} encontrada em ${rel}`);
    assert.ok(!/from\s+['"]node:/.test(src), `DEP-1 violado em ${rel}`);
  }

  const aud = readSrc('components/AuditoriaEntrada.tsx');
  assert.ok(aud.includes('A Recolher na Entrada'), 'KPI 1: A Recolher na Entrada');
  assert.ok(aud.includes('ST retida na origem'), 'KPI 1 deve informar ST retida na origem');
  assert.ok(aud.includes('portela_perfil_operacao_saida_v1'), 'Perfil B2B/B2C deve persistir em sessionStorage');
  assert.ok(aud.includes('perfilSaidaProjetada={perfilOperacao}'), 'AuditoriaEntrada deve repassar perfilSaidaProjetada ao DemonstrativoIncidenciasCard');

  const demo = readSrc('components/auditoria/DemonstrativoIncidenciasCard.tsx');
  assert.ok(demo.includes("perfilSaidaProjetada = 'B2C'"), 'DemonstrativoIncidenciasCard deve aceitar perfilSaidaProjetada com default B2C');
  assert.ok(demo.includes('erp.cstCsosnSaidaInternaB2B') && demo.includes('erp.cstCsosnSaidaInternaB2C'), 'DemonstrativoIncidenciasCard deve alternar saida B2B vs B2C');
  assert.ok(aud.includes('Críticas / Risco Bloqueante'), 'KPI 2: Críticas / Risco Bloqueante');
  assert.ok(aud.includes('Custo Real (CMV CPC 16)'), 'KPI 3: Custo Real (CMV CPC 16)');
  assert.ok(aud.includes('Unitário:'), 'KPI 3 deve exibir CMV unitario/faixa acima da dobra');
  assert.ok(aud.includes('Créditos Recuperáveis'), 'KPI 4: Créditos Recuperáveis');
  assert.ok(aud.includes('totalGlosasSsot'), 'KPI 2, barra semaforo e StickyActionBar devem usar SSOT');
  assert.ok(aud.includes('totalAlertasBloqueantesSsot'), 'Invariante criticasBloqueantes => riskPct/riskCount > 0');
  assert.ok(aud.includes('regularPct = Math.min(regularPct, 99)'), 'Barra semaforo nao pode exibir 100% conforme quando ha bloqueantes');
  assert.ok(aud.includes('creditosRecuperaveisSsot'), 'KPI 4 deve ler SSOT CPC 16 / DAG');
  assert.ok(aud.includes('Avançar para Precificação →'), 'CTA primario na StickyActionBar');
  assert.ok(aud.includes('ExportMenuDropdown'), 'Aba 01 deve usar ExportMenuDropdown');

  const enq = readSrc('components/auditoria/PainelEnquadramentoV4Card.tsx');
  assert.ok(!enq.includes('st-btn-primary'), 'PainelEnquadramentoV4Card nao deve concorrer com CTA primario da StickyActionBar');

  const css = readSrc('app/globals.css');
  assert.ok(/\.st-drawer-slideover\s*\{[^}]*z-index:\s*60/.test(css), '.st-drawer-slideover deve ter z-index: 60');
  assert.ok(!readSrc('components/TabelaItensExtracao.tsx').includes('st-drawer-slideover'), 'ItemDetailDrawer em TabelaItensExtracao nao deve receber st-drawer-slideover');
  assert.ok(!readSrc('components/auditoria/AuditoriaDifalResumoCard.tsx').includes('st-drawer-slideover'), 'ItemDetailDrawer em AuditoriaDifalResumoCard nao deve receber st-drawer-slideover');

  const upload = readSrc('components/auditoria/AuditoriaUploadPanel.tsx');
  assert.ok(upload.includes("value: 'Ativo Imobilizado'"), 'Pre-upload deve ter 4 opcoes de Finalidade');
  assert.ok(upload.includes('Parâmetros Avançados'), 'Contexto PR deve ter toggle Parâmetros Avançados');
  assert.ok(upload.includes('Perfil B2B/B2C'), 'Contexto PR deve expor Perfil B2B/B2C');

  const barra = readSrc('components/auditoria/AuditoriaBarraExportacao.tsx');
  assert.ok(!barra.includes('className="btn primary"'), 'Cards internos nao devem usar btn primary solido');
});

test('Onda C3: Camada 2 em 4 abas internas, paginacao <= 15 itens/pagina e Drawer slide-over com glossario', async () => {
  const aud = readSrc('components/AuditoriaEntrada.tsx');
  assert.ok(aud.includes('Resumo & Guias'), 'Aba interna 1: Resumo & Guias');
  assert.ok(aud.includes('Itens da NF-e'), 'Aba interna 2: Itens da NF-e');
  assert.ok(aud.includes('Saída ERP (DE→PARA)'), 'Aba interna 3: Saída ERP (DE→PARA)');
  assert.ok(aud.includes('Comparativo 4 Regimes'), 'Aba interna 4: Comparativo 4 Regimes');
  assert.ok(aud.includes('ocultarAlertaCnpj'), 'Nao duplicar alerta CNPJ quando demonstrativo esta dentro da Aba 01');
  assert.ok(!aud.includes('data-testid="resumo-criticas-entrada-banner"'), 'Nao duplicar banner de criticas fora de DemonstrativoIncidenciasCard');

  const sidebar = readSrc('components/ui/NormasRightSidebar.tsx');
  assert.ok(sidebar.includes('st-drawer-slideover'), 'NormasRightSidebar deve usar .st-drawer-slideover');
  assert.ok(sidebar.includes('FiscalTooltip'), 'NormasRightSidebar deve usar FiscalTooltip');
  for (const termo of ['DEP-6', 'DAG', 'ADRC-ST', 'cClassTrib']) {
    assert.ok(sidebar.includes(termo), `Glossario no NormasRightSidebar deve explicar ${termo}`);
    assert.ok(aud.includes(termo), `Aba 01 deve incluir tooltip para ${termo}`);
  }

  const tabela = readSrc('components/TabelaItensExtracao.tsx');
  assert.ok(tabela.includes('ITENS_POR_PAGINA = 15'), 'TabelaItensExtracao deve paginar em 15 itens');

  // Teste JSDOM da paginacao com 35 itens
  const env = montarJsdom();
  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const TabelaItensExtracao = (await import('../components/TabelaItensExtracao.tsx')).default;

    const itens35 = Array.from({ length: 35 }, (_, i) => ({
      index: i + 1,
      cProd: `SKU-${i + 1}`,
      xProd: `Produto de Teste ${i + 1}`,
      ncm: '39174090',
      cfop: '6102',
      uCom: 'UN',
      qCom: 1,
      vUnCom: 100,
      vProd: 100,
      ncmValidoSiscomex: true,
      sensivelParaAuditoria: false,
      tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 12, vPIS: 1.65, vCOFINS: 7.6 },
    }));

    const host = env.w.document.getElementById('onda-c-root');
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TabelaItensExtracao, {
          itens: itens35,
          selectedIndices: new Set([1]),
          onToggleSelect: () => {},
          onSelectAll: () => {},
          onDeselectAll: () => {},
        })
      );
    });

    assert.equal(host.querySelectorAll('tbody tr').length, 15, 'Pagina 1 deve renderizar exatamente 15 linhas');
    assert.ok(host.textContent?.includes('Página 1 de 3'), 'Deve exibir indicador de pagina 1 de 3');

    const btnProx = Array.from(host.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes('Próxima')
    );
    assert.ok(btnProx, 'Botao Próxima deve existir');
    await act(async () => {
      btnProx.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(host.querySelectorAll('tbody tr').length, 15, 'Pagina 2 deve renderizar 15 linhas');
    assert.ok(host.textContent?.includes('SKU-16'), 'Pagina 2 deve exibir item 16');

    await act(async () => {
      btnProx.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(host.querySelectorAll('tbody tr').length, 5, 'Pagina 3 deve renderizar 5 linhas restantes');

    await act(async () => {
      root.unmount();
    });
    assert.equal(env.actWarnings.length, 0);
  } finally {
    env.restore();
  }
});
