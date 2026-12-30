/**
 * Entrada do `scripts/ui-smoke.mjs`: monta cada componente em um DOM de verdade (jsdom),
 * com o dataset real servido de public/data, e verifica o comportamento entre renders.
 * Não é importado pelo app — só pelo bundle do smoke.
 */
/**
 * O jsdom tem de existir ANTES de `react-dom/client` ser carregado: o React decide
 * `canUseDOM`/`isInputEventSupported` na carga do módulo — sem isso ele cai no polyfill
 * de IE e todo `dispatchEvent('input')` quebra (attachEvent is not a function).
 * Por isso tudo é importado dinamicamente, depois do bootstrap.
 */
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';

const dom = new JSDOM('<!doctype html><html><body><div id="raiz"></div></body></html>',
  { url: 'http://localhost/', pretendToBeVisual: true });
const w = dom.window as any;
const g = globalThis as any;
g.window = w; g.document = w.document; Object.defineProperty(g, "navigator", { value: w.navigator, writable: true, configurable: true });
for (const k of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'InputEvent',
  'Event', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'CustomEvent', 'Node', 'Text', 'DocumentFragment',
  'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'DOMParser', 'XMLSerializer',
  'localStorage', 'sessionStorage']) g[k] = w[k] ?? g[k];
w.matchMedia = w.matchMedia || (() => ({
  matches: false,
  media: '',
  onchange: null,
  addListener: () => {},
  removeListener: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => false,
}));
g.matchMedia = w.matchMedia;
w.scrollTo = w.scrollTo || (() => {});
g.ResizeObserver = g.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
g.requestAnimationFrame = (cb: any) => setTimeout(() => cb(0), 0);
g.cancelAnimationFrame = (id: any) => clearTimeout(id);
g.IS_REACT_ACT_ENVIRONMENT = true;

// os dados do build e endpoints mockados de infraestrutura/cadastro em JSDOM
g.fetch = async (u: any) => {
  let url = String(typeof u === 'string' ? u : u.url);
  if (url.includes('?v=')) {
    url = url.split('?v=')[0];
  }
  const pathClean = url.replace(/^https?:\/\/[^/]+/, '');
  if (pathClean.startsWith('/api/estoque-cbs/')) {
    return new Response(
      JSON.stringify({ sucesso: true, lotes: [], total: 0 }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }
  if (pathClean === '/api/empresas') {
    return new Response(
      JSON.stringify({ sucesso: true, empresas: [], total: 0, modo: 'json-local' }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }
  if (pathClean === '/api/rtc/status') {
    return new Response(
      JSON.stringify({
        modoOperacao: 'hybrid_fallback',
        servicos: {
          regimeRegular: { online: false },
          simplesNacional: { online: false },
          danfse: { online: false },
        },
        rtcStatus: {
          mode: 'snapshot',
          stale: false,
          ageDays: 0,
          updatedAt: '2026-11-30T14:00:00Z',
          snapshotSha256: 'a'.repeat(64),
          normasVigentes: {
            ntNfe: 'NT 2025.002 v1.52 / NT 2026.008 v1.01',
            ricmsPr: 'Dec. 7.871/2017 + Dec. 6.048/2024 + Dec. 12.828/2026',
            lcReforma: 'LC 214/2025 + LC 227/2026 + Res. CGSN 186/2026 e 194/2026',
          },
          bloqueioOperacional: false,
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }

  const rel = pathClean.replace(/^\//, '');
  try {
    const buf = await readFile(process.cwd() + '/public/' + rel);
    return new Response(buf, { status: 200, headers: { 'content-type': 'application/json' } });
  } catch {
    return new Response('{}', { status: 404 });
  }
};

const React = (await import('react')).default;
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const Home = (await import('../app/page')).default;
const CadastroEmpresas = (await import('../components/CadastroEmpresas')).default;
const Classificar = (await import('../components/Classificar')).default;
const Lote = (await import('../components/Lote')).default;
const ConsultaTab = (await import('../components/Consultar')).default;
const Parametrizar = (await import('../components/Parametrizar')).default;
const ReformaTab = (await import('../components/Reforma')).default;
const Regras = (await import('../components/Regras')).default;
const AuditoriaEntrada = (await import('../components/AuditoriaEntrada')).default;
const Precificar = (await import('../components/Precificar')).default;
const ClassificarConsultarHub = (await import('../components/ClassificarConsultarHub')).default;
const ApuracaoAssistidaRfb = (await import('../components/ApuracaoAssistidaRfb')).default;
const CreditoEstoqueCbs = (await import('../components/CreditoEstoqueCbs')).default;
const LegislacaoRegrasHub = (await import('../components/LegislacaoRegrasHub')).default;
const PainelDeParaFiscal = (await import('../components/relatorios/PainelDeParaFiscal')).default;
const { resolverTributacaoSaida } = await import('../lib/fiscal/matriz-tributaria-saida');
const { consolidarRelatorioDePara, construirItemDePara } = await import('../lib/fiscal/de-para');

let falhas = 0;
const avisos: string[] = [];
const erroOriginal = console.error;
(console as any).error = (...a: any[]) => { avisos.push(a.map(String).join(' ')); erroOriginal(...a); };
const ok = (cond: boolean, msg: string, detalhe = '') => {
  if (cond) console.log('OK  ' + msg);
  else { falhas++; console.log('XX  ' + msg + (detalhe ? '\n    ' + detalhe.slice(0, 220) : '')); }
};
const espera = async (ms = 50) => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
    await Promise.resolve();
  });
};

async function montar(C: any) {
  const host = w.document.createElement('div');
  w.document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(React.createElement(C));
  });
  await espera(60);
  await espera(60); // efeitos + fetch do dataset
  return { host, root, txt: () => String(host.textContent || '') };
}

async function desmontar(c: { host: any; root: any }) {
  await espera(30);
  await act(async () => {
    c.root.unmount();
  });
  c.host.remove();
}

/** escreve num input/textarea como o usuário (o setter nativo engana o dedupe de valor do React) */
const digitar = (el: any, v: string) => {
  const proto = el.tagName === 'TEXTAREA' ? w.HTMLTextAreaElement : el.tagName === 'SELECT' ? w.HTMLSelectElement : w.HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, v);
  const ev = w.InputEvent && el.tagName !== 'SELECT'
    ? new w.InputEvent('input', { bubbles: true, data: v, inputType: 'insertReplacementText' })
    : new w.Event('input', { bubbles: true });
  el.dispatchEvent(ev);
  el.dispatchEvent(new w.Event('change', { bubbles: true }));
};
const escolher = (sel: any, v: string) => {
  Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value')!.set!.call(sel, v);
  sel.dispatchEvent(new w.Event('change', { bubbles: true, composed: true }));
};
/** o <input>/<select> de um <label class="field"> pelo texto do rótulo */
const porRotulo = (host: any, re: RegExp) => {
  const alvo = [...host.querySelectorAll('label.field')].find((l: any) => re.test(l.querySelector('span')?.textContent || ''));
  return alvo ? (alvo.querySelector('input,textarea,select')) : null;
};
const clicar = async (el: any) => {
  await act(async () => { el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
  await espera(30);
};

// ---------------------------------------------------------------- 0 · Shell / Topbar (Home 0..8) & CadastroEmpresas
{
  const h = await montar(Home);
  ok(/Portela|Classificador|Motor Fiscal/i.test(h.txt()), 'Shell Home: renderiza topbar/shell sem erros', h.txt().slice(0, 140));
  ok(!!h.host.querySelector('[role="radiogroup"]'), 'Shell Home: seletor de nível operacional presente na topbar');

  const tabsEsperadas = [
    ['clientes', /00 · Empresas/],
    ['auditoria', /01 · Entrada XML/],
    ['precificar', /03 · Precificação/],
    ['parametrizar', /04 · Parametrização ERP/],
    ['lote', /02 · Lote CSV/],
    ['classificar-consultar', /05 · Classificar/],
    ['apuracao-rfb', /06 · Apuração RFB/],
    ['credito-estoque', /07 · Crédito Estoque CBS/],
    ['legislacao-regras', /08 · Legislação & Regras/],
  ] as const;

  const botoesAba = [...h.host.querySelectorAll('nav[role="tablist"] [role="tab"]')] as any[];
  ok(botoesAba.length === 9, 'Shell Home: exatamente 9 abas na navegação lateral (00..08 por jornada)', `qtd=${botoesAba.length}`);

  const h1CountInicial = h.host.querySelectorAll('main h1').length;
  ok(h1CountInicial === 1, 'Shell Home: exatamente 1 <h1> semântico na área principal', `h1Count=${h1CountInicial}`);

  let ordemOk = botoesAba.length === 9;
  for (let i = 0; i < tabsEsperadas.length; i++) {
    const [expectedId, expectedLabel] = tabsEsperadas[i];
    const btn = botoesAba[i];
    if (!btn) {
      ordemOk = false;
      continue;
    }
    const labelOk = expectedLabel.test(String(btn.textContent || ''));
    const ctrlOk = btn.getAttribute('aria-controls') === expectedId;
    await clicar(btn);
    const selectedOk = btn.getAttribute('aria-selected') === 'true';
    const mainEl = h.host.querySelector('main');
    const mainIdOk = mainEl?.getAttribute('id') === expectedId;
    const h1CountAba = h.host.querySelectorAll('main h1').length;
    if (!labelOk || !ctrlOk || !selectedOk || !mainIdOk || h1CountAba !== 1) {
      ordemOk = false;
    }
  }
  ok(ordemOk, 'Shell Home: ordem por jornada (00,01,03,04,02,05,06,07,08), aria-controls, aria-selected, <h1> único e alternância válidos');
  await desmontar(h);

  const ce = await montar(CadastroEmpresas);
  ok(/Empresa|CNPJ|Perfil/i.test(ce.txt()) && ce.txt().length > 120, 'CadastroEmpresas: renderiza sem erros de hook/estado', ce.txt().slice(0, 140));
  await desmontar(ce);
}

// ---------------------------------------------------------------- 5 · Hub Classificar / Consultar Códigos
{
  const hub = await montar(ClassificarConsultarHub);
  const subClass = hub.host.querySelector('[data-testid="hub-subtab-classificar"]') as any;
  const subCons = hub.host.querySelector('[data-testid="hub-subtab-consultar"]') as any;
  ok(
    !!subClass &&
      !!subCons &&
      subClass.getAttribute('role') === 'tab' &&
      subCons.getAttribute('role') === 'tab' &&
      subClass.getAttribute('aria-selected') === 'true' &&
      subCons.getAttribute('aria-selected') === 'false',
    'ClassificarConsultarHub: sub-abas acessíveis iniciam em Classificar Produto'
  );
  if (subCons) {
    await clicar(subCons);
    await espera(80);
  }
  ok(
    subCons?.getAttribute('aria-selected') === 'true' && /Consulta NCM|Siscomex/i.test(hub.txt()),
    'ClassificarConsultarHub: alterna para Consultar Códigos preservando tabela oficial'
  );
  if (subClass) {
    await clicar(subClass);
    await espera(80);
  }
  ok(
    subClass?.getAttribute('aria-selected') === 'true' && /descri[çc][ãa]o da mercadoria/i.test(hub.txt()),
    'ClassificarConsultarHub: retorna ao modo Classificar Produto sem erros'
  );
  await desmontar(hub);
}

// ---------------------------------------------------------------- 6 · Apuração Assistida RFB
{
  const apuracao = await montar(ApuracaoAssistidaRfb);
  const c1 = apuracao.host.querySelector('[data-testid="card-saude-sidecars-rfb"]');
  const c2 = apuracao.host.querySelector('[data-testid="card-validador-paridade-rfb"]');
  const c3 = apuracao.host.querySelector('[data-testid="card-danfse-nfse-rfb"]');
  const c4 = apuracao.host.querySelector('[data-testid="card-creditos-ibs-cbs-rfb"]');
  const tblCiclo = apuracao.host.querySelector('[data-testid="tabela-ciclo-credito-tributos"]');
  const trilhaCiclo = apuracao.host.querySelector('[data-testid="trilha-ciclo-credito-append-only"]');
  const modoBadge = apuracao.host.querySelector('[data-testid="badge-modo-operacional-rtc"]');
  const txtAp = apuracao.txt();
  ok(
    !!c1 &&
      !!c2 &&
      !!c3 &&
      !!c4 &&
      !!tblCiclo &&
      !!trilhaCiclo &&
      String(modoBadge?.textContent || '').includes('LOCAL_DETERMINISTICO') &&
      txtAp.includes('Crédito Destacado no DF-e') &&
      txtAp.includes('A Apropriar') &&
      txtAp.includes('Apropriável / Extinto'),
    'ApuracaoAssistidaRfb: renderiza os 4 cards, ciclo v4 dos 5 tributos, trilha append-only e fallback LOCAL_DETERMINISTICO'
  );
  await desmontar(apuracao);
}

// ---------------------------------------------------------------- 7 · Estoque CBS & 8 · Hub Legislação e Regras
{
  const est = await montar(CreditoEstoqueCbs);
  const tabIds = ['configuracao', 'saneamento', 'apuracao', 'escrituracao', 'gestao-12x'];
  const tabsOkInicial = tabIds.every((id) => !!est.host.querySelector(`[data-testid="estoque-step-${id}"]`));
  const tabApur = est.host.querySelector('[data-testid="estoque-step-apuracao"]') as any;
  if (tabApur) {
    await clicar(tabApur);
    await espera(20);
  }
  const apurSelecionada = tabApur?.getAttribute('aria-selected') === 'true' && !!est.host.querySelector('[data-testid="painel-estoque-apuracao"]');
  const tabGest = est.host.querySelector('[data-testid="estoque-step-gestao-12x"]') as any;
  if (tabGest) {
    await clicar(tabGest);
    await espera(20);
  }
  const gestSelecionada = tabGest?.getAttribute('aria-selected') === 'true' && !!est.host.querySelector('[data-testid="painel-estoque-gestao-12x"]');
  const tabConf = est.host.querySelector('[data-testid="estoque-step-configuracao"]') as any;
  if (tabConf) {
    await clicar(tabConf);
    await espera(20);
  }
  ok(
    !!est.host.querySelector('[data-testid="modulo-credito-estoque-cbs"]') &&
      !!est.host.querySelector('[data-testid="card-estoque-prontidao-normativa"]') &&
      tabsOkInicial &&
      apurSelecionada &&
      gestSelecionada &&
      /Crédito Presumido CBS/i.test(est.txt()),
    'CreditoEstoqueCbs: renderiza Aba 7 completa, prontidão normativa e alterna entre as 5 etapas sem erros'
  );
  await desmontar(est);

  const hubLeg = await montar(LegislacaoRegrasHub);
  const subRef = hubLeg.host.querySelector('[data-testid="hub-leg-subtab-reforma"]') as any;
  const subReg = hubLeg.host.querySelector('[data-testid="hub-leg-subtab-regras"]') as any;
  const subEst = hubLeg.host.querySelector('[data-testid="hub-leg-subtab-estoque-cbs"]') as any;
  ok(
    !!subRef &&
      !!subReg &&
      !!subEst &&
      subRef.getAttribute('aria-selected') === 'true',
    'LegislacaoRegrasHub: 3 sub-abas acessíveis iniciando em Reforma Tributária'
  );
  if (subEst) {
    await clicar(subEst);
    await espera(50);
  }
  ok(
    subEst?.getAttribute('aria-selected') === 'true' &&
      hubLeg.txt().includes('CBS_EST_001') &&
      hubLeg.txt().includes('DESC_EST'),
    'LegislacaoRegrasHub: alterna para Estoque CBS & Saldos Legados exibindo regras e DESC_EST'
  );
  await desmontar(hubLeg);
}

// ---------------------------------------------------------------- 1 · Classificar
{
  const c = await montar(Classificar);
  ok(/descri[çc][ãa]o da mercadoria/i.test(c.txt()), 'Classificar: formulário renderiza');
  const ta = c.host.querySelector('textarea') || c.host.querySelector('input');
  ok(!!ta, 'Classificar: há campo de descrição');
  if (ta) {
    await act(async () => { digitar(ta, 'cadeira giratória de escritório estofada em polipropileno'); });
    await espera(500);
    ok(/9401/.test(c.txt()), 'Classificar: classifica ao digitar (9401.31.00 na tela)');
    ok(/parametrizar no ERP/i.test(c.txt()), 'Classificar: atalho para a parametrização de ERP');
    const detalhe = [...c.host.querySelectorAll('button')].find((b: any) => /fundamentação/i.test(b.textContent || ''));
    if (detalhe) {
      await clicar(detalhe);
      ok(/Reforma tribut[áa]ria do consumo/i.test(c.txt()), 'Classificar: bloco da reforma no resultado');
      ok(/parametriza[çc][ãa]o|Catálogo/i.test(c.txt()), 'Classificar: abrir detalhes mostra parametrização/catálogo');
    } else ok(false, 'Classificar: botão de detalhes ausente');
  }
  await desmontar(c);
}

// ---------------------------------------------------------------- 4 · Parametrizar
{
  const c = await montar(Parametrizar);
  ok(/Parametriza[çc][ãa]o de ERP/i.test(c.txt()), 'Parametrizar: título');
  const cardCenario = c.host.querySelector('[data-testid="card-cenario-operacao"]') as any;
  const btnToggleCenario = c.host.querySelector('[data-testid="btn-toggle-cenario-operacao"]') as any;
  const cenarioPanelId = btnToggleCenario?.getAttribute('aria-controls');
  const panelCenario = cenarioPanelId ? (c.host.querySelector(`#${cenarioPanelId}`) as any) : null;
  ok(
    !!cardCenario &&
      !!btnToggleCenario &&
      btnToggleCenario.getAttribute('aria-expanded') === 'false' &&
      Boolean(panelCenario?.hidden),
    'Parametrizar: Cenário da Operação inicia fechado por padrão (aria-expanded="false")'
  );
  const resumoCenarioTxt = String(cardCenario?.textContent || '');
  ok(
    /PR\s*→\s*PR/.test(resumoCenarioTxt) &&
      /Interna/i.test(resumoCenarioTxt) &&
      !/PR\s*→\s*SP/.test(resumoCenarioTxt),
    'Parametrizar: operação PR + Interna sem contradição PR → SP',
    resumoCenarioTxt.slice(0, 120)
  );
  if (btnToggleCenario) {
    await clicar(btnToggleCenario);
    ok(
      btnToggleCenario.getAttribute('aria-expanded') === 'true' && !panelCenario?.hidden,
      'Parametrizar: Cenário da Operação abre sob demanda ao clicar'
    );
  }
  const selects = [...c.host.querySelectorAll('select')];
  ok(selects.length >= 6, 'Parametrizar: selects de cadastro/operação', `selects=${selects.length}`);
  ok(c.host.querySelectorAll('input').length >= 5, 'Parametrizar: campos de CNPJ/IE/município/NCM');

  // sem CNPJ, a conferência de schema tem de gritar — e a tela continuar montada
  ok(/emit\/CNPJ/.test(c.txt()), 'Parametrizar: CNPJ vazio apontado na conferência');
  ok(/bloqueante/.test(c.txt()), 'Parametrizar: resumo conta bloqueantes');

  // digitar CNPJ válido → re-render (ordem de hooks) mantém a tela e resolve o erro
  const cnpj = porRotulo(c.host, /CNPJ/);
  ok(!!cnpj, 'Parametrizar: campo de CNPJ encontrado pelo rótulo');
  await act(async () => { digitar(cnpj, '11.222.333/0001-81'); });
  await espera(40);
  ok(/11222333000181/.test(c.txt()), 'Parametrizar: CNPJ digitado aparece no emit/CNPJ');
  ok(/d[íi]gitos verificadores conferem/.test(c.txt()), 'Parametrizar: validador de CNPJ aceita o número');

  // códigos oficiais no resultado
  ok(/NCM/.test(c.txt()) && /cClassTrib/.test(c.txt()), 'Parametrizar: NCM e cClassTrib nos códigos');
  const btnXmlPayload = [...c.host.querySelectorAll('button')].find((b: any) =>
    /Maqueta Técnica XML/i.test(String(b.textContent || ''))
  ) as HTMLButtonElement | undefined;
  ok(btnXmlPayload?.getAttribute('aria-expanded') === 'false', 'Parametrizar: Maqueta XML inicia recolhida por padrão');
  if (btnXmlPayload) {
    await act(async () => { btnXmlPayload.click(); });
    await espera(30);
  }
  const pre = c.host.querySelector('pre');
  ok(!!pre, 'Parametrizar: maqueta de XML presente');
  ok(/<NCM>\d{8}<\/NCM>/.test(pre?.textContent || ''), 'Parametrizar: <NCM> preenchido com 8 dígitos',
    (pre?.textContent || '').slice(0, 200));
  ok(/<cClassTrib>\d{6}<\/cClassTrib>/.test(pre?.textContent || ''), 'Parametrizar: <cClassTrib> de 6 dígitos');
  ok(/<ide>|<emit>/.test(pre?.textContent || ''), 'Parametrizar: blocos ide/emit na maqueta');

  // modelo 65 (NFC-e) com indFinal=0 → erro específico, sem quebrar
  const selModelo = porRotulo(c.host, /Modelo/) as any;
  await act(async () => { escolher(selModelo, '65'); });
  await espera(40);
  ok(/NFC-e/.test(c.txt()), 'Parametrizar: trocar para NFC-e reflete na tela');

  // cClassTrib inventado → precisa ser barrado pela conferência
  const cc = porRotulo(c.host, /cClassTrib/);
  if (cc) {
    await act(async () => { digitar(cc, '999999'); });
    await espera(40);
    ok(/999999 não consta na tabela oficial/.test(c.txt()),
      'Parametrizar: cClassTrib fora da tabela oficial é rejeitado na conferência', c.txt().slice(0, 200));
    await act(async () => { digitar(cc, '000001'); });
    await espera(40);
    ok(/000001 existe na tabela oficial/.test(c.txt()), 'Parametrizar: cClassTrib válido confirmado pela tabela');
  } else ok(false, 'Parametrizar: campo de cClassTrib manual ausente');

  // Simples Nacional → CRT 1 + regApIBSCBSSN no emit
  const selRegime = porRotulo(c.host, /Regime tribut[áa]rio/) as any;
  if (selRegime) {
    await act(async () => { escolher(selRegime, 'simples'); });
    await espera(40);
    ok(/regApIBSCBSSN/.test(c.txt()), 'Parametrizar: Simples Nacional traz o regime de apuração IBS/CBS');
    ok(/CSOSN/.test(c.txt()), 'Parametrizar: Simples usa CSOSN em vez de CST de ICMS');
  } else ok(false, 'Parametrizar: select de regime ausente');

  // aba da tabela de campos (planilha do usuário)
  const abas = [...c.host.querySelectorAll('.tab')] as any[];
  const abaTabela = abas.find((b) => /planilha/i.test(b.textContent || ''));
  ok(!!abaTabela, 'Parametrizar: aba da tabela de campos existe');
  if (abaTabela) {
    await clicar(abaTabela);
    ok(/linhas/.test(c.txt()) && /selo|oficial/i.test(c.txt()), 'Parametrizar: tabela publicada com selos de origem',
      c.txt().slice(0, 200));
    const busca = [...c.host.querySelectorAll('input')].find((i: any) => /tag, descri/.test(i.placeholder || '')) as any;
    if (busca) {
      await act(async () => { digitar(busca, 'cClassTrib'); });
      await espera(30);
      ok(/cClassTrib/.test(c.txt()), 'Parametrizar: busca na planilha filtra por tag');
    } else ok(false, 'Parametrizar: campo de busca da planilha ausente');
  }
  await desmontar(c);
}

// ---------------------------------------------------------------- os demais componentes
for (const [C, nome, re] of [
  [Lote, 'Lote', /lote|CSV/i],
  [ConsultaTab, 'Consultar', /consultar|tabela NCM/i],
  [ReformaTab, 'Reforma (aba)', /cClassTrib|reforma/i],
  [Regras, 'Regras e fontes', /fontes|regras/i],
  [AuditoriaEntrada, 'Auditoria de Entrada', /Parâmetros da Operação|Iniciar Auditoria da NF-e/i],
  [Precificar, 'Precificar', /Precificação|Custo/i],
] as [any, string, RegExp][]) {
  const c = await montar(C);
  ok(re.test(c.txt()) && c.txt().length > 120, `${nome}: renderiza com dados`, c.txt().slice(0, 140));
  if (nome === 'Auditoria de Entrada') {
    const uploadNfe = c.host.querySelector('#auditoria-upload-nfe') as any;
    const btnIniciar = c.host.querySelector('[data-testid="btn-iniciar-auditoria-nfe"]') as any;
    const pill = c.host.querySelector('[data-testid="upload-status-pill"]') as any;
    const btnConfirmar = c.host.querySelector('[data-testid="btn-confirmar-parametros"]') as any;
    ok(
      !!uploadNfe && uploadNfe.disabled === true && !!btnIniciar && btnIniciar.disabled === true,
      'Auditoria de Entrada (Passo 1): upload e CTA iniciam bloqueados antes da confirmação'
    );
    ok(
      !!pill && /Aguardando confirmação dos parâmetros acima/i.test(pill.textContent || ''),
      'Auditoria de Entrada (Passo 1): pílula de bloqueio visível antes da confirmação'
    );
    if (btnConfirmar) {
      await clicar(btnConfirmar);
      ok(
        uploadNfe.disabled === false &&
          /Parâmetros confirmados/i.test(c.host.querySelector('[data-testid="upload-status-pill"]')?.textContent || ''),
        'Auditoria de Entrada (Passo 1): confirmar parâmetros libera upload'
      );
      ok(
        btnIniciar.disabled === true,
        'Auditoria de Entrada (Passo 1): CTA Iniciar Auditoria permanece desabilitado sem arquivo selecionado'
      );
    }
  }
  if (nome === 'Reforma (aba)') {
    const btnGovV4 = c.host.querySelector('[data-testid="btn-toggle-governanca-v4"]') as any;
    ok(
      !!btnGovV4 && btnGovV4.getAttribute('aria-expanded') === 'false',
      'Reforma: Governança v4 (Cobertura & Precedência) inicia recolhida'
    );
    if (btnGovV4) {
      await clicar(btnGovV4);
      const govTxt = c.txt();
      ok(
        btnGovV4.getAttribute('aria-expanded') === 'true' &&
          govTxt.includes('CERTIFICADA') &&
          govTxt.includes('PARCIAL') &&
          /Art\. 7º-A/.test(govTxt),
        'Reforma: Governança v4 expande exibindo Cobertura Multidimensional e Precedência Art. 7º-A'
      );
    }
  }
  if (nome === 'Precificar') {
    const toggleCenario = c.host.querySelector('[data-testid="toggle-cenario-fiscal"]') as any;
    ok(
      !!toggleCenario && toggleCenario.getAttribute('aria-expanded') === 'false',
      'Precificar: card-cenario-fiscal inicia fechado por padrão (aria-expanded="false")'
    );

    const toggleAliq = c.host.querySelector('[data-testid="toggle-aliquotas-aplicadas"]') as any;
    const aliqAntes = toggleAliq?.getAttribute('aria-expanded');
    ok(!!toggleAliq && aliqAntes === 'false', 'Precificar: card-aliquotas-aplicadas inicia recolhido');
    if (toggleAliq) {
      await clicar(toggleAliq);
      const aliqDepois = toggleAliq.getAttribute('aria-expanded');
      await clicar(toggleAliq);
      const aliqRestaurado = toggleAliq.getAttribute('aria-expanded');
      ok(
        aliqDepois === 'true' && aliqRestaurado === 'false',
        'Precificar: card-aliquotas-aplicadas alterna expandir/recolher'
      );
    }

    // Em modo Gerencial (padrão visual): primeira dobra enxuta sem Bloco A nem Mesa de Compras expandidos
    const gridABGerencial = c.host.querySelector('[data-testid="grid-blocos-a-b"]') as any;
    ok(
      !!gridABGerencial && !c.host.querySelector('[data-testid="bloco-a-custo"]'),
      'Precificar (Gerencial): primeira dobra enxuta oculta Bloco A técnico por padrão'
    );

    const btnDrawer = c.host.querySelector('[data-testid="btn-abrir-drawer-tecnico"]') as any;
    ok(!!btnDrawer, 'Precificar: gatilho da gaveta direita recolhível presente');
    if (btnDrawer) {
      await act(async () => {
        btnDrawer.focus();
      });
      await clicar(btnDrawer);
      await espera(80);
    }

    const drawerWrapper = c.host.querySelector('[data-testid="drawer-tecnico-precificar"]') as any;
    const drawerTxt = String(drawerWrapper?.textContent || '');
    ok(
      drawerWrapper?.getAttribute('data-open') === 'true' &&
        /CPC 16 R1/i.test(drawerTxt) &&
        /Benef[íi]cios Fiscais/i.test(drawerTxt) &&
        /Dual-Stack 2027/i.test(drawerTxt) &&
        !drawerTxt.includes('CST 01') &&
        !drawerTxt.includes('CST 02'),
      'Precificar: gaveta direita aberta exibe os 3 módulos (CPC 16 R1, Benefícios Fiscais, Dual-Stack 2027) sem CST 01/02'
    );

    const tabsDrawer = [...(drawerWrapper?.querySelectorAll('[role="tab"]') || [])] as any[];
    const tabAdrcSt = tabsDrawer.find((el) => /ADRC-ST/i.test(String(el?.textContent || '')));
    ok(!!tabAdrcSt, 'Precificar: gaveta direita possui 4ª aba ADRC-ST vs. ROT-ST');
    if (tabAdrcSt) {
      await clicar(tabAdrcSt);
      await espera(40);
      const adrcTxt = String(drawerWrapper?.textContent || '');
      ok(
        /ADRC-ST/i.test(adrcTxt) &&
          /ROT-ST/i.test(adrcTxt) &&
          /Registro 1200/i.test(adrcTxt) &&
          /Registro 9000/i.test(adrcTxt),
        'Precificar: 4ª aba ADRC-ST vs. ROT-ST renderiza Registros 1200 e 9000 sem erros'
      );
    }

    await act(async () => {
      w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await espera(80);
    ok(
      drawerWrapper?.getAttribute('data-open') === 'false' && w.document.activeElement === btnDrawer,
      'Precificar: Escape fecha a gaveta direita e restaura o foco ao botão gatilho'
    );

    // Alterna para Modo Sênior e valida as 3 sub-abas limpas + Bloco A + Mesa de Compras
    await act(async () => {
      w.localStorage.setItem('portela_nivel_operacional_v1', 'senior');
      w.dispatchEvent(new w.CustomEvent('nivel_operacional_changed', { detail: 'senior' }));
    });
    await espera(60);

    const subtabsSenior = [...c.host.querySelectorAll('.st-senior-subtabs [role="tab"]')] as any[];
    ok(subtabsSenior.length === 3, 'Precificar (Sênior): exibe exatamente 3 sub-abas técnicas');

    const gridAB = c.host.querySelector('[data-testid="grid-blocos-a-b"]') as any;
    const blocoA = c.host.querySelector('[data-testid="bloco-a-custo"]') as any;
    ok(
      !!gridAB &&
        !!blocoA &&
        gridAB.contains(blocoA) &&
        !/Contrato Canônico CPC 16 R1/i.test(String(blocoA.textContent || '')),
      'Precificar (Sênior): Bloco A no grid-blocos-a-b sem Contrato Canônico CPC 16 R1 inline'
    );

    const tabMesa = subtabsSenior.find((el) => /Mesa de Compras/i.test(String(el?.textContent || '')));
    if (tabMesa) {
      await clicar(tabMesa);
      await espera(40);
    }
    const mesaCompras = c.host.querySelector('[data-testid="destaque-mesa-compras"]') as any;
    ok(
      !!mesaCompras,
      'Precificar (Sênior): sub-aba Mesa de Compras & Premissas renderiza destaque-mesa-compras'
    );
    await act(async () => {
      w.localStorage.removeItem('portela_nivel_operacional_v1');
      w.dispatchEvent(new w.CustomEvent('nivel_operacional_changed', { detail: 'operacional' }));
    });
    await espera(30);

    const pageSection = c.host.querySelector('section.painel-precificacao') as any;
    const avisoRodape = c.host.querySelector('[data-testid="aviso-legal-rodape"]') as any;
    ok(
      !!pageSection && !!avisoRodape && pageSection.lastElementChild === avisoRodape,
      'Precificar: aviso-legal-rodape é o último elemento absoluto (lastElementChild) da seção'
    );
  }
  await desmontar(c);
}

// ---------------------------------------------------------------- 5 · PainelDeParaFiscal (WCAG AA + 4 severidades + FECOP + SEFA/PR 48/2026 + 503)
{
  const itemBloq = {
    ...construirItemDePara({
      id: 'ENTRADA_XML-1-SMK-BLOQ-01',
      trilha: 'ENTRADA_XML',
      codigoProduto: 'SMK-BLOQ-01',
      descricaoProduto: 'Bebida Isotônica Lata 350ml',
      ncmEscrituradoEntrada: '22021000',
      ncmAtual: '22021000',
      ncmRecomendado: '22029900',
      ncmValidoSiscomex: true,
      regimeTributario: 'real',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      dataFatoGerador: '2026-06-01',
      anoCalendario: 2026,
      cfopAtual: '1102',
      cfopRecomendado: '1403',
      cstOuCsosnAtual: '00',
    }),
    severidade: 'BLOQUEANTE' as const,
    ocorrencias: [
      {
        codigo: 'ST_PENDENTE_ENTRADA',
        severidade: 'BLOQUEANTE' as const,
        titulo: 'ICMS-ST / FECOP PR não destacado',
        detalhe: 'Operação interestadual sujeita a FECOP 2% no PR.',
        baseLegal: 'Art. 299 RICMS/PR + Lei PR 18.573/2015',
        impactoEstimado: 'R$ 38,00',
      },
    ],
    playbookConformidade: [
      {
        ordem: 1,
        responsavel: 'FISCAL' as const,
        acao: 'Escriturar ajuste EFD e guia complementar PR',
        codigoAjusteEfd: 'PR020216',
      },
    ],
    sugestoesDeterministicas: [
      {
        rank: 1,
        ncm: '22029900',
        ncmFormatado: '2202.99.00',
        descricaoOficialNcm: 'Outras águas, incluídas as águas minerais e as águas gaseificadas, adicionadas de açúcar',
        hierarquiaNcm: ['22 · Bebidas', '2202.99 · Outras bebidas não alcoólicas'],
        scoreAderencia: 94,
        evidenciaLegal: ['NESH Posição 22.02', 'RICMS/PR Anexo IX ST'],
        ponderacaoAtividadeAplicada: 'Comércio Varejista (+12 pts)',
        cestSugerido: '03.007.00',
        statusStPr: 'SUJEITO_ST' as const,
        cfopSaidaSugerido: '5405',
        cstCsosnSaidaSugerido: '60',
        cBenefSugerido: 'PR800000',
        aliquotaIcmsPrBase: 19.5,
        fecopPct: 2,
        mvaOriginalPct: 40,
        opcoesIbsCbs: [
          {
            cstIbsCbs: '000',
            cClassTrib: '000001',
            descricao: 'Tributação integral padrão LC 214/2025',
            reducaoPct: 0,
            anexoLc214: null,
            requerConfirmacaoManual: false,
          },
        ],
        requerConfirmacaoManual: false,
      },
    ],
  };
  itemBloq.aliquotasVigentes.icmsInternoBasePrPct = 19.5;
  itemBloq.aliquotasVigentes.fecopPct = 2;
  itemBloq.aliquotasVigentes.icmsTotalPrPct = 21.5;
  itemBloq.aliquotasVigentes.marcacaoFecopErp = '##FECOP##';
  itemBloq.aliquotasVigentes.consultaSefaPr48_2026Aplicavel = true;

  const itemAlerta = {
    ...construirItemDePara({
      id: 'ENTRADA_XML-2-SMK-ALRT-02',
      trilha: 'ENTRADA_XML',
      codigoProduto: 'SMK-ALRT-02',
      descricaoProduto: 'Trator Agrícola — Anexo IX Pendente',
      ncmEscrituradoEntrada: '87019490',
      ncmAtual: '87019490',
      ncmRecomendado: '87019490',
      ncmValidoSiscomex: true,
      confiancaNcmPct: 72,
      regimeTributario: 'real',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      dataFatoGerador: '2026-06-01',
      anoCalendario: 2026,
      cfopAtual: '1102',
      cstOuCsosnAtual: '00',
      cstIbsCbs: '',
      cClassTrib: '',
      enquadramentoIbsCbsPendente: true,
      requerConferenciaAnexoIX: true,
    }),
    severidade: 'ALERTA' as const,
  };

  const itemPend = {
    ...construirItemDePara({
      id: 'ENTRADA_XML-3-SMK-PEND-03',
      trilha: 'ENTRADA_XML',
      codigoProduto: 'SMK-PEND-03',
      descricaoProduto: 'Parafuso M8 Não Listado MVA PR',
      ncmEscrituradoEntrada: '73181500',
      ncmAtual: '73181500',
      ncmRecomendado: '73181500',
      ncmValidoSiscomex: true,
      regimeTributario: 'real',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      dataFatoGerador: '2026-06-01',
      anoCalendario: 2026,
      cfopAtual: '1102',
      cstOuCsosnAtual: '00',
    }),
    severidade: 'PENDENCIA_COBERTURA' as const,
  };

  const itemConf = {
    ...construirItemDePara({
      id: 'ENTRADA_XML-4-SMK-CONF-04',
      trilha: 'ENTRADA_XML',
      codigoProduto: 'SMK-CONF-04',
      descricaoProduto: 'Item Conforme Smoke E6',
      ncmEscrituradoEntrada: '39269090',
      ncmAtual: '39269090',
      ncmRecomendado: '39269090',
      ncmValidoSiscomex: true,
      regimeTributario: 'real',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      dataFatoGerador: '2026-06-01',
      anoCalendario: 2026,
      cfopAtual: '1102',
      cstOuCsosnAtual: '00',
    }),
    severidade: 'CONFORME' as const,
  };

  const relatorioSmoke = consolidarRelatorioDePara([itemBloq, itemAlerta, itemPend, itemConf], {
    trilha: 'ENTRADA_XML',
    operacao: {
      empresaRazaoSocial: 'Portela Contabilidade Smoke PR Ltda',
      empresaCnpj: '12345678000195',
      regimeTributario: 'real',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-01',
    },
    rastreabilidadeSnapshot: {
      mode: 'snapshot',
      rtcMode: 'snapshot',
      updatedAt: '2026-06-01T00:00:00Z',
      snapshotSha256: 'smoke1234567890ab',
      normasVigentes: ['LC 214/2025'],
    },
  });

  const chamadasExport: Array<{ fmt: string; permitir: boolean }> = [];
  const onExportarSmoke = async (fmt: string, permitir?: boolean) => {
    chamadasExport.push({ fmt, permitir: Boolean(permitir) });
  };

  const sentidoSmoke = {
    sentido: 'ENTRADA_TERCEIRO' as const,
    geraParametrizacaoSaida: true,
    explicacao: 'NF-e de compra recebida de terceiro; sugestões orientam parametrização de saída no ERP.',
  };
  const onEscolherSugestaoSmoke = async () => {};
  const chamadasGranulares: any[] = [];
  const onConfirmarCamposGranularesSmoke = async (it: any, vals: any) => {
    chamadasGranulares.push({ codigoProduto: it.codigoProduto, vals });
  };

  const host = w.document.createElement('div');
  w.document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      React.createElement(PainelDeParaFiscal, {
        relatorio: relatorioSmoke,
        onExportar: onExportarSmoke,
        sentidoDocumento: sentidoSmoke,
        onEscolherSugestao: onEscolherSugestaoSmoke,
        onConfirmarCamposGranulares: onConfirmarCamposGranularesSmoke,
        acertosPersistidos: {},
      })
    );
  });

  const txt = () => String(host.textContent || '');
  const faixaSentido = host.querySelector('[data-testid="faixa-sentido-documento"]');
  ok(
    !!faixaSentido && /Entrada de Terceiro/i.test(String(faixaSentido.textContent || '')),
    'PainelDeParaFiscal: exibe faixa/pill ENTRADA_TERCEIRO para NF-e de compra'
  );
  let cards = host.querySelectorAll('[data-testid="de-para-item"]');
  ok(cards.length === 3 && !txt().includes('SMK-CONF-04'),
    'PainelDeParaFiscal: filtro inicial PENDENTES exibe 3 pendências e oculta Conforme');

  const inputBusca = host.querySelector('input[type="search"]');
  const labelBusca = inputBusca?.id ? host.querySelector(`label[for="${inputBusca.id}"]`) : null;
  ok(!!inputBusca && !!labelBusca, 'PainelDeParaFiscal: input de busca possui <label htmlFor> acessível');

  const btnTodos = [...host.querySelectorAll('button')].find((b: any) => /Todos/i.test(b.textContent || ''));
  if (btnTodos) await clicar(btnTodos);
  cards = host.querySelectorAll('[data-testid="de-para-item"]');
  ok(cards.length === 4, 'PainelDeParaFiscal: clicar KPI Todos exibe os 4 estados');

  const btnConformes = [...host.querySelectorAll('button')].find((b: any) => /Conformes/i.test(b.textContent || ''));
  if (btnConformes) await clicar(btnConformes);
  cards = host.querySelectorAll('[data-testid="de-para-item"]');
  ok(
    cards.length === 1 && btnConformes?.getAttribute('aria-pressed') === 'true' && txt().includes('SMK-CONF-04'),
    'PainelDeParaFiscal: KPI Conformes filtra com aria-pressed="true"'
  );

  const btnBloq = [...host.querySelectorAll('button')].find((b: any) => /Bloqueantes/i.test(b.textContent || ''));
  if (btnBloq) await clicar(btnBloq);
  cards = host.querySelectorAll('[data-testid="de-para-item"]');
  const btnExpandir = cards[0]?.querySelector('button[aria-expanded]');
  if (btnExpandir) await clicar(btnExpandir);
  const panelId = btnExpandir?.getAttribute('aria-controls');
  const painelExpandido = panelId ? host.querySelector(`#${panelId}`) : null;
  const expandidoTxt = String(painelExpandido?.textContent || '');
  const cardSugestoes = painelExpandido?.querySelector('[data-testid="sugestoes-deterministicas-card"]');
  const btnEscolherPersistir = [...(cardSugestoes?.querySelectorAll('button.st-touch-target') || [])].find((b: any) =>
    /Escolher e Persistir/i.test(b.textContent || '')
  );
  ok(
    btnExpandir?.getAttribute('aria-expanded') === 'true' &&
      !!painelExpandido &&
      !!cardSugestoes &&
      !!btnEscolherPersistir &&
      expandidoTxt.includes('NCM Escriturado Imutável (EFD)') &&
      expandidoTxt.includes('ICMS Base PR') &&
      expandidoTxt.includes('FECOP PR') &&
      expandidoTxt.includes('##FECOP##') &&
      expandidoTxt.includes('Consulta SEFA/PR nº 48/2026') &&
      expandidoTxt.includes('EFD PR020216'),
    'PainelDeParaFiscal: expansão exibe SugestoesDeterministicasCard (.st-touch-target Escolher e Persistir), NCM imutável, FECOP, SEFA/PR 48/2026 e EFD'
  );

  // Cobertura Smoke ConfirmacaoGranularCamposCard + cenários fio de cobre (8544.49.00) e cerveja (2203.00.00)
  const cardGranular = painelExpandido?.querySelector('[data-testid="confirmacao-granular-campos-card"]');
  const selectsGranulares = [...(cardGranular?.querySelectorAll('select.st-touch-target') || [])] as any[];
  const todosComLabel =
    selectsGranulares.length >= 6 &&
    selectsGranulares.every((s: any) => Boolean(s.id && cardGranular?.querySelector(`label[for="${s.id}"]`)));
  const btnConfirmarGranular = cardGranular?.querySelector('[data-testid="btn-confirmar-granular"]') as any;
  if (btnConfirmarGranular) await clicar(btnConfirmarGranular);
  const fioSnSmoke = resolverTributacaoSaida({ ncm: '85444900', regime: 'simples', crt: '1', ufOrigem: 'PR', ufDestino: 'PR', temSt: true, anoBase: 2026 });
  const cervSnSmoke = resolverTributacaoSaida({ ncm: '22030000', regime: 'simples', crt: '1', ufOrigem: 'PR', ufDestino: 'PR', temSt: true, sujeitoImpostoSeletivo: true, anoBase: 2026 });
  ok(
    !!cardGranular &&
      todosComLabel &&
      !!btnConfirmarGranular &&
      chamadasGranulares.length === 1 &&
      fioSnSmoke.cfop === '5405' &&
      fioSnSmoke.cstOuCsosnIcms === '500' &&
      cervSnSmoke.cstPisCofins === '04' &&
      cervSnSmoke.exigirBlocoIsXml === false,
    'ConfirmacaoGranularCamposCard: 6 seletores .st-touch-target com <label htmlFor>, confirmação funcional + cenários fio de cobre e cerveja'
  );

  await act(async () => {
    root.render(
      React.createElement(PainelDeParaFiscal, {
        relatorio: relatorioSmoke,
        onExportar: onExportarSmoke,
        erroExportacao: {
          codigo: 'RTC_HARDCODED_BLOQUEADO',
          mensagem: 'Snapshot RFB em modo hardcoded. Execute npm run rfb:refresh.',
          bloqueioHardcoded: true,
          formatoBloqueado: 'de-para-html',
        },
      })
    );
  });
  const alert503 = host.querySelector('[role="alert"][aria-live="polite"]');
  const btnRascunho = [...(alert503?.querySelectorAll('button') || [])].find((b: any) =>
    /Gerar Rascunho Não Oficial \(Hardcoded\)/i.test(b.textContent || '')
  );
  if (btnRascunho) await clicar(btnRascunho);
  ok(
    !!alert503 &&
      chamadasExport.length === 1 &&
      chamadasExport[0].fmt === 'de-para-html' &&
      chamadasExport[0].permitir === true,
    'PainelDeParaFiscal: alerta HTTP 503 role="alert" + aria-live="polite" e rascunho hardcoded funcional'
  );

  await desmontar({ host, root });
}

const ruins = avisos.filter((a) => /hook|Rendered more|Rendered fewer|should have a key|unmounted component|Cannot read|is not a function|Minified React error/i.test(a)
  && !/Could not parse CSS|Not implemented/i.test(a));
ok(ruins.length === 0, 'React: nenhum aviso de hook/key/estado entre renders', ruins.slice(0, 2).join(' | '));

const avisosAct = avisos.filter((a) => /not wrapped in act/i.test(a));
ok(avisosAct.length === 0, 'React: nenhum aviso de act(...) no smoke test', avisosAct.slice(0, 2).join(' | '));

console.log(falhas === 0
  ? '\nUI SMOKE OK ✓ (componentes montados, atualizados e desmontados em DOM real)'
  : `\nUI SMOKE: ${falhas} problema(s)`);
w.close();
process.exit(falhas === 0 ? 0 : 1);
