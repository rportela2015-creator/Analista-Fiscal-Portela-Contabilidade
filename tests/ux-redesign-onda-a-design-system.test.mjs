import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();

async function read(rel) {
  return fs.readFile(path.join(ROOT, rel), 'utf8');
}

test('A1: tokens.lock.css e app/globals.css unificam paleta oliva Portela e corrigem contrastes dual-theme', async () => {
  const tokensCss = await read('tokens.lock.css');
  const globalsCss = await read('app/globals.css');

  // Conflito siscomex removido e split-payment atualizado no dark
  assert.equal(
    /--color-fiscal-siscomex:\s*#3b82f6\s*!important/i.test(tokensCss),
    false,
    'tokens.lock.css não deve conter --color-fiscal-siscomex: #3b82f6 !important conflitante'
  );
  assert.match(tokensCss, /--color-split-payment:\s*#a5b4fc/i, 'tokens.lock.css deve usar --color-split-payment: #a5b4fc');
  assert.match(tokensCss, /--portela-brand-cta:\s*#8fb85c/i, 'tokens.lock.css deve expor --portela-brand-cta: #8fb85c');

  // Tokens institucionais oliva e semânticos em app/globals.css
  for (const token of [
    '--portela-brand-cta:',
    '--portela-cta-ink:',
    '--olive-deep:',
    '--olive-hover:',
    '--olive-mid:',
    '--color-split-payment:',
    '--amber-fg:',
    '--amber-tint-fg:',
    '--amber-tint-bg:',
    '--crimson-fg:',
    '--crimson-tint-fg:',
    '--crimson-tint-bg:',
    '--emerald-fg:',
    '--emerald-tint-fg:',
    '--emerald-tint-bg:',
    '--info-fg:',
    '--info-tint-fg:',
    '--info-tint-bg:',
    '--split-fg:',
    '--split-tint-fg:',
    '--split-tint-bg:',
  ]) {
    assert.ok(globalsCss.includes(token), `app/globals.css deve definir o token ${token}`);
  }

  // Overrides heritage-light corrigindo falhas críticas < 4,5:1
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\][\s\S]*--ink-3:\s*#4a574d/i,
    'heritage-light deve corrigir --ink-3 para #4a574d'
  );
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\]\s+\.st-theme-btn[\s\S]*?background:\s*#2c3817/i,
    'heritage-light deve sobrescrever .st-theme-btn com alto contraste'
  );
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\]\s+\.st-sidebar-toggle-btn[\s\S]*?background:\s*#2c3817/i,
    'heritage-light deve sobrescrever .st-sidebar-toggle-btn com alto contraste'
  );
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\]\s+\.st-infra-pill\.is-ok[\s\S]*?#14532d/i,
    'heritage-light deve sobrescrever .st-infra-pill.is-ok com #14532d'
  );
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\]\s+\.st-infra-pill\.is-warn[\s\S]*?#78350f/i,
    'heritage-light deve sobrescrever .st-infra-pill.is-warn com #78350f'
  );
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\]\s+\.st-infra-pill\.is-err[\s\S]*?#991b1b/i,
    'heritage-light deve sobrescrever .st-infra-pill.is-err com #991b1b'
  );
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\]\s+\.res\.rank[\s\S]*?#3a4a1e/i,
    'heritage-light deve sobrescrever .res.rank com fundo #3a4a1e'
  );
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\]\s+\.badge\.ok[\s\S]*?#14532d/i,
    'heritage-light deve sobrescrever .badge.ok/.green/.alta com #14532d sobre #dcfce7'
  );
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\]\s+\.note\.info/i,
    'heritage-light deve definir override para .note.info'
  );
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\]\s+\.note\.atencao/i,
    'heritage-light deve definir override para .note.atencao'
  );
  assert.match(
    globalsCss,
    /html\[data-theme="heritage-light"\]\s+\.st-company-cnpj\s*\{\s*color:\s*#14532d/i,
    'heritage-light deve sobrescrever .st-company-cnpj com #14532d para alto contraste'
  );
  const companyChipLightMatches = globalsCss.match(/html\[data-theme="heritage-light"\]\s+\.st-company-chip\s*\{/g) ?? [];
  assert.equal(
    companyChipLightMatches.length,
    1,
    'app/globals.css não deve ter override duplicado de html[data-theme="heritage-light"] .st-company-chip'
  );
  const spedBtnRule = globalsCss.match(/\.st-sped-btn\s*\{[^}]*\}/);
  assert.ok(spedBtnRule, '.st-sped-btn deve existir em app/globals.css');
  assert.equal(
    spedBtnRule[0].includes('--portela-brand-cta'),
    false,
    '.st-sped-btn não deve aplicar background/border primário --portela-brand-cta (botão secundário)'
  );

  // Busca limitada a 220px, padding-bottom 96px no main, slide-over drawer em <= 1439px
  assert.match(
    globalsCss,
    /\.st-quick-search-btn\s*\{[\s\S]*?max-width:\s*220px/i,
    '.st-quick-search-btn deve limitar largura a max-width: 220px'
  );
  assert.match(
    globalsCss,
    /\.st-main-wrap\s*\{[\s\S]*?padding-bottom:\s*96px/i,
    'Área principal (.st-main-wrap) deve garantir padding-bottom: 96px'
  );
  assert.match(
    globalsCss,
    /@media\s*\(max-width:\s*1439px\)[\s\S]*?\.st-drawer-slideover[\s\S]*?position:\s*fixed/i,
    '.st-drawer-slideover deve operar como slide-over fixo em <= 1439px'
  );

  // Classes nativas .st-sped-* e estilo de botão desabilitado neutro
  for (const cls of [
    '.st-sped-panel',
    '.st-sped-grid',
    '.st-sped-field',
    '.st-sped-input',
    '.st-sped-check',
    '.st-sped-tabs',
    '.st-sped-tab',
    '.st-sped-btn',
    '.st-sped-table-wrap',
  ]) {
    assert.ok(globalsCss.includes(cls), `app/globals.css deve definir a classe nativa ${cls}`);
  }
  assert.match(
    globalsCss,
    /button:disabled[\s\S]*?opacity:\s*0\.55|btn-primary:disabled[\s\S]*?opacity:\s*0\.55/i,
    'Botão desabilitado deve usar estilo neutro com opacity: 0.55'
  );
});

test('A2: EstoqueConciliacaoSpedPanel.tsx remove 100% das classes utilitárias Tailwind mortas', async () => {
  const src = await read('components/estoque-cbs/EstoqueConciliacaoSpedPanel.tsx');

  const padroesTailwind = [
    'min-h-[44px]',
    'grid-cols-',
    'space-y-',
    'bg-[var(',
    'text-[var(',
    'border-[var(',
    'rounded-md',
    'rounded-lg',
    'px-4 py-2',
    'h-5 w-5',
    'md:grid-cols-',
    'overflow-x-auto',
    'flex-wrap',
    'inline-flex',
    'text-xs',
    'text-[11px]',
    'font-medium',
    'font-semibold',
    'list-disc',
    'border-collapse',
  ];

  for (const p of padroesTailwind) {
    assert.equal(src.includes(p), false, `EstoqueConciliacaoSpedPanel.tsx não deve conter classe Tailwind morta: ${p}`);
  }

  // Garante migração para classes nativas .st-sped-*
  for (const cls of [
    'st-sped-panel',
    'st-sped-grid',
    'st-sped-field',
    'st-sped-input',
    'st-sped-check',
    'st-sped-tabs',
    'st-sped-tab',
    'st-sped-btn',
    'st-sped-table-wrap',
  ]) {
    assert.ok(src.includes(cls), `EstoqueConciliacaoSpedPanel.tsx deve usar a classe nativa ${cls}`);
  }

  // Fronteira DEP-1
  assert.equal(/(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src), false, 'Violação DEP-1');
});

test('A3: app/page.tsx consolida topbar 1 linha, SIMPLES_HIBRIDO, Ano-Calendário global, sidebar por jornada, h1 único e bug Home', async () => {
  const src = await read('app/page.tsx');

  // SIMPLES_HIBRIDO e simplesOptanteHibrido2027 sem truncar
  assert.ok(src.includes('SIMPLES_HIBRIDO'), 'regimeBadgeLabel deve tratar SIMPLES_HIBRIDO');
  assert.ok(src.includes('SIMPLES_HIBRIDO_REGULAR'), 'regimeBadgeLabel deve tratar SIMPLES_HIBRIDO_REGULAR');
  assert.ok(src.includes('simplesOptanteHibrido2027'), 'regimeBadgeLabel deve considerar simplesOptanteHibrido2027');
  assert.ok(src.includes("'Simples Híbrido'"), 'regimeBadgeLabel deve retornar exatamente "Simples Híbrido"');

  // CTA verde removido da topbar
  assert.equal(src.includes('HEADER_CTA_POR_ABA'), false, 'HEADER_CTA_POR_ABA não deve existir na topbar');
  assert.equal(src.includes('st-header-cta'), false, 'Topbar não deve renderizar .st-header-cta verde');

  // Ano-Calendário global
  assert.ok(src.includes('portela_ano_calendario_v1'), 'Seletor global deve persistir em portela_ano_calendario_v1');
  assert.ok(src.includes('ano_calendario_global_changed'), 'Seletor global deve disparar evento ano_calendario_global_changed');
  for (const ano of ['2026', '2027', '2029', '2033']) {
    assert.ok(src.includes(ano), `Seletor global de Ano-Calendário deve conter ${ano}`);
  }

  // 4 grupos na sidebar e rótulos novos
  for (const grp of ['Preparar', 'Auditar & Decidir', 'Escala & Obrigações', 'Referência']) {
    assert.ok(src.includes(grp), `Sidebar deve agrupar abas com título "${grp}"`);
  }
  for (const rotulo of [
    '00 · Empresas',
    '01 · Entrada XML',
    '03 · Precificação',
    '04 · Parametrização ERP',
    '02 · Lote CSV',
    '05 · Classificar',
    '06 · Apuração RFB',
    '07 · Crédito Estoque CBS',
    '08 · Legislação & Regras',
  ]) {
    assert.ok(src.includes(rotulo), `Sidebar deve conter o rótulo "${rotulo}"`);
  }

  // Status RFB no rodapé da sidebar (após </nav> e antes de </aside>)
  const navEnd = src.indexOf('</nav>');
  const asideEnd = src.indexOf('</aside>');
  const infraPos = src.indexOf('st-infra-pill');
  assert.ok(navEnd > 0 && asideEnd > navEnd, 'Sidebar deve ter </nav> e </aside>');
  assert.ok(
    infraPos > navEnd && infraPos < asideEnd,
    'Status RFB compacto (.st-infra-pill) deve ficar no rodapé da sidebar'
  );

  // h1 semântico único
  const h1Matches = src.match(/<h1[\s>]/g) ?? [];
  assert.equal(h1Matches.length, 1, `app/page.tsx deve renderizar exatamente 1 <h1> (encontrado: ${h1Matches.length})`);

  // Correção do bug Home no tablist e ARIA 1.2 válido (sem role="group" dentro de role="tablist")
  assert.match(
    src,
    /closest\('\[role="tab"\]'\)/,
    'handleTabListKeyDown deve checar e.target.closest(\'[role="tab"]\')'
  );
  const navStart = src.indexOf('role="tablist"');
  const navClose = src.indexOf('</nav>', navStart);
  assert.ok(navStart > 0 && navClose > navStart, 'nav[role="tablist"] deve existir');
  const tablistBlock = src.slice(navStart, navClose);
  assert.equal(
    tablistBlock.includes('role="group"'),
    false,
    'nav[role="tablist"] não deve conter role="group" (usar role="none" para ARIA 1.2 válido)'
  );
  assert.match(
    src,
    /!e\.ctrlKey\s*&&\s*!e\.metaKey\s*&&\s*!e\.altKey/,
    'handleTabListKeyDown deve ignorar atalhos com ctrl/meta/alt'
  );
});
