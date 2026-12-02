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
const PainelDeParaFiscal = (await import('../components/relatorios/PainelDeParaFiscal')).default;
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

// ---------------------------------------------------------------- 0 · Shell / Topbar (Home) & CadastroEmpresas
{
  const h = await montar(Home);
  ok(/Portela|Classificador|Motor Fiscal/i.test(h.txt()), 'Shell Home: renderiza topbar/shell sem erros', h.txt().slice(0, 140));
  ok(!!h.host.querySelector('[role="radiogroup"]'), 'Shell Home: seletor de nível operacional presente na topbar');
  await desmontar(h);

  const ce = await montar(CadastroEmpresas);
  ok(/Empresa|CNPJ|Perfil/i.test(ce.txt()) && ce.txt().length > 120, 'CadastroEmpresas: renderiza sem erros de hook/estado', ce.txt().slice(0, 140));
  await desmontar(ce);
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
  [AuditoriaEntrada, 'Auditoria de Entrada', /Auditar Documento/i],
  [Precificar, 'Precificar', /Precificação|Custo/i],
] as [any, string, RegExp][]) {
  const c = await montar(C);
  ok(re.test(c.txt()) && c.txt().length > 120, `${nome}: renderiza com dados`, c.txt().slice(0, 140));
  if (nome === 'Precificar') {
    const btnDrawer = c.host.querySelector('[data-testid="btn-abrir-drawer-tecnico"]') as any;
    ok(!!btnDrawer, 'Precificar: gatilho da gaveta direita recolhível presente');
    if (btnDrawer) {
      await clicar(btnDrawer);
      await espera(80);
    }
    ok(/Benefícios Fiscais|Reforma Tributária/i.test(c.txt()), 'Precificar: painel de benefícios fiscais (Reforma & ICMS/PR) presente');
    ok(/Simples Híbrido|Ponto de Inflexão/i.test(c.txt()), 'Precificar: simulador de Ponto de Inflexão do Simples Híbrido presente');
    const closeDrawer = c.host.querySelector('button.st-drawer-close') as any;
    if (closeDrawer) {
      await clicar(closeDrawer);
      await espera(80);
    }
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

  const host = w.document.createElement('div');
  w.document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(React.createElement(PainelDeParaFiscal, { relatorio: relatorioSmoke, onExportar: onExportarSmoke }));
  });

  const txt = () => String(host.textContent || '');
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
  ok(
    btnExpandir?.getAttribute('aria-expanded') === 'true' &&
      !!painelExpandido &&
      expandidoTxt.includes('NCM Escriturado Imutável (EFD)') &&
      expandidoTxt.includes('ICMS Base PR') &&
      expandidoTxt.includes('FECOP PR') &&
      expandidoTxt.includes('##FECOP##') &&
      expandidoTxt.includes('Consulta SEFA/PR nº 48/2026') &&
      expandidoTxt.includes('EFD PR020216'),
    'PainelDeParaFiscal: expansão aria-expanded/aria-controls exibe NCM imutável, FECOP, SEFA/PR 48/2026 e EFD'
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
