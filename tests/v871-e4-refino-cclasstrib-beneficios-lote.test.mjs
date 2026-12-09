import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { mods } from 'ncm:libs';
import {
  listarBeneficiosFiscaisAplicaveis,
  refinarOpcoesCClassTrib,
  validarCompatibilidadeCBenef,
} from '../lib/fiscal/refino-cclasstrib-beneficios.ts';
import {
  construirItemDePara,
  consolidarRelatorioDePara,
  fromLoteCsv,
} from '../lib/fiscal/de-para/index.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';
import ConfirmacaoGranularCamposCard from '../components/relatorios/ConfirmacaoGranularCamposCard.tsx';
import PainelDeParaFiscal from '../components/relatorios/PainelDeParaFiscal.tsx';

globalThis.fetch = async (u) => {
  let url = String(u);
  if (url.includes('?v=')) url = url.split('?v=')[0];
  const rel = url.replace(/^\//, '');
  const t = await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(t) };
};

const ds = await mods.data.loadDataset();
await ds.pronto;
const marco = await loadMarcoLegal();
const reforma = await mods.data.loadReforma();
const { gerarParametrizacaoErpResumida } = mods['lote-erp'];

test('E4-1 (Refino cClassTrib): 1..6 sugestões pertinentes, bloqueios 3808.94/410, dispensa Simples 2026 e busca/catálogo completo', () => {
  // 1) Arroz, Mortadela, Açúcar, Aveia e Cloro piscina -> 1..6 sugestões pertinentes frente aos 173+ códigos
  const arroz = refinarOpcoesCClassTrib({
    ncm: '10062020',
    descricao: 'ARROZ PARBOILIZADO TIPO 1 5KG',
    regime: 'presumido',
    anoApuracao: 2026,
  });
  assert.ok(arroz.sugestoesPrincipais.length >= 1 && arroz.sugestoesPrincipais.length <= 6);
  assert.equal(arroz.sugestoesPrincipais[0].cClassTrib, '200003');
  assert.equal(arroz.sugestoesPrincipais[0].statusV4, 'AUTO');
  assert.equal(arroz.sugestoesPrincipais[0].reducaoPct, 100);

  const mortadela = refinarOpcoesCClassTrib({
    ncm: '16010000',
    descricao: '33 - MORTADELA AURORA PEPERI FRIMESA',
    regime: 'real',
    anoApuracao: 2026,
  });
  assert.ok(mortadela.sugestoesPrincipais.length >= 1 && mortadela.sugestoesPrincipais.length <= 6);
  assert.ok(
    !mortadela.sugestoesPrincipais.some((s) => s.cst === '410') &&
      !mortadela.catalogoCompletoFiltrado.some((s) => s.cst === '410'),
    'Mortadela em venda mercantil regular jamais deve sugerir CST 410'
  );
  assert.equal(mortadela.sugestoesPrincipais[0].cClassTrib, '000001');

  const acucar = refinarOpcoesCClassTrib({
    ncm: '17019900',
    descricao: 'ACUCAR CRISTAL UNIAO 1KG',
    regime: 'real',
    anoApuracao: 2026,
  });
  assert.ok(acucar.sugestoesPrincipais.length >= 1 && acucar.sugestoesPrincipais.length <= 6);
  assert.equal(acucar.sugestoesPrincipais[0].cClassTrib, '200003');
  assert.equal(acucar.sugestoesPrincipais[0].statusV4, 'AUTO');

  const aveia = refinarOpcoesCClassTrib({
    ncm: '11041200',
    descricao: 'AVEIA EM FLOCOS FINOS QUAKER 165G',
    regime: 'presumido',
    anoApuracao: 2026,
  });
  assert.ok(aveia.sugestoesPrincipais.length >= 1 && aveia.sugestoesPrincipais.length <= 6);
  assert.equal(aveia.sugestoesPrincipais[0].cClassTrib, '200003');
  assert.equal(aveia.sugestoesPrincipais[0].statusV4, 'AUTO');

  const cloro = refinarOpcoesCClassTrib({
    ncm: '38089419',
    descricao: '17453 CLORO PASTILHA 200G PISCINA',
    regime: 'presumido',
    anoApuracao: 2026,
  });
  assert.ok(cloro.sugestoesPrincipais.length >= 1 && cloro.sugestoesPrincipais.length <= 6);
  assert.ok(
    !cloro.sugestoesPrincipais.some((s) => s.cClassTrib === '200038' || s.cClassTrib === '515001') &&
      !cloro.catalogoCompletoFiltrado.some((s) => s.cClassTrib === '200038' || s.cClassTrib === '515001'),
    'Saneante 3808.94.19 de piscina nunca deve sugerir 200038/515001 agrícola'
  );
  assert.equal(cloro.sugestoesPrincipais[0].cClassTrib, '000001');

  // 2) Simples Nacional 2026 -> dispensa legal explícita sem 000001 silencioso
  const simples2026 = refinarOpcoesCClassTrib({
    ncm: '16010000',
    descricao: 'MORTADELA DEFUMADA',
    regime: 'simples',
    anoApuracao: 2026,
  });
  assert.equal(simples2026.dispensadoSimples2026, true);
  assert.match(simples2026.motivoDispensa || '', /DAS|LC nº 123\/2006/i);
  assert.ok(
    !simples2026.sugestoesPrincipais.some((s) => s.cClassTrib === '000001'),
    'Simples 2026 dispensado não deve empurrar 000001 como sugestão principal'
  );
  assert.ok(
    simples2026.catalogoCompletoFiltrado.length > 50,
    'Catálogo completo RFB continua disponível sob demanda'
  );

  // 3) Busca instantânea no catálogo completo
  const buscaCesta = refinarOpcoesCClassTrib({
    ncm: '10062020',
    descricao: 'ARROZ TIPO 1',
    regime: 'real',
    anoApuracao: 2026,
    busca: '200003',
  });
  assert.equal(buscaCesta.catalogoCompletoFiltrado.length, 1);
  assert.equal(buscaCesta.catalogoCompletoFiltrado[0].cClassTrib, '200003');

  const buscaMed = refinarOpcoesCClassTrib({
    ncm: '30049099',
    descricao: 'MEDICAMENTO ANVISA',
    regime: 'real',
    anoApuracao: 2026,
    busca: 'medicamento',
  });
  assert.ok(buscaMed.catalogoCompletoFiltrado.some((c) => c.cClassTrib === '200032'));
  assert.ok(buscaMed.catalogoCompletoFiltrado.some((c) => c.cClassTrib === '200009'));
});

test('E4-2 (Benefícios cBenef & Trava Anti-Rejeição 928/930): PR, SC e SP + atualização builder-de-para', () => {
  const listaPr = listarBeneficiosFiscaisAplicaveis({
    uf: 'PR',
    regime: 'presumido',
    cstOuCsosn: '00',
    ncm: '10062020',
    descricao: 'ARROZ BRANCO 5KG',
    operacaoB2B: true,
  });
  for (const cod of ['SEM_CBENEF', 'PR810021', 'PR820009', 'PR830001', 'PR800022']) {
    assert.ok(listaPr.some((b) => b.codigo === cod), `PR deve listar ${cod}`);
  }

  const listaSc = listarBeneficiosFiscaisAplicaveis({
    uf: 'SC',
    regime: 'real',
    cstOuCsosn: '20',
    ncm: '10062020',
    descricao: 'ARROZ BRANCO 5KG',
  });
  for (const cod of ['SC810027', 'SC810255', 'SC820030', 'SC820003', 'SC820004']) {
    assert.ok(listaSc.some((b) => b.codigo === cod), `SC deve listar ${cod}`);
  }

  const listaSp = listarBeneficiosFiscaisAplicaveis({
    uf: 'SP',
    regime: 'presumido',
    cstOuCsosn: '20',
    ncm: '10062020',
    descricao: 'ARROZ BRANCO 5KG',
  });
  for (const cod of ['SP010360', 'SP020030', 'SP058825', 'SP070140']) {
    assert.ok(listaSp.some((b) => b.codigo === cod), `SP deve listar ${cod}`);
  }

  // Bloqueio 928/930 em CST 00 / 10 / 60 e CSOSN 102 / 500
  for (const cstBloq of ['00', '10', '60']) {
    const resBloq = validarCompatibilidadeCBenef({
      uf: 'PR',
      regime: 'presumido',
      cstOuCsosn: cstBloq,
      cBenef: 'PR820009',
    });
    assert.equal(resBloq.valido, false, `CST ${cstBloq} deve bloquear PR820009`);
    assert.equal(resBloq.bloqueadoRejeicao928_930, true);
    assert.equal(resBloq.cstSugerido, '20');
  }

  for (const csosn of ['102', '500']) {
    const resSn = validarCompatibilidadeCBenef({
      uf: 'PR',
      regime: 'simples',
      cstOuCsosn: csosn,
      cBenef: 'PR810021',
    });
    assert.equal(resSn.valido, false, `CSOSN ${csosn} deve bloquear cBenef`);
    assert.equal(resSn.bloqueadoRejeicao928_930, true);
  }

  // Exigência de cBenef em CST 20 / 40 / 51
  for (const cstExige of ['20', '40', '51']) {
    const resExige = validarCompatibilidadeCBenef({
      uf: 'PR',
      regime: 'presumido',
      cstOuCsosn: cstExige,
      cBenef: 'SEM_CBENEF',
    });
    assert.equal(resExige.valido, false);
    assert.equal(resExige.exigeCBenef, true);
  }

  // Validação positiva PR820009, PR830001, SC820030, SP020030
  const okPr20 = validarCompatibilidadeCBenef({ uf: 'PR', regime: 'presumido', cstOuCsosn: '20', cBenef: 'PR820009' });
  assert.equal(okPr20.valido, true);
  assert.equal(okPr20.aliquotaEfetivaPct, 7);

  const okPr51 = validarCompatibilidadeCBenef({ uf: 'PR', regime: 'real', cstOuCsosn: '51', cBenef: 'PR830001' });
  assert.equal(okPr51.valido, true);
  assert.equal(okPr51.aliquotaEfetivaPct, 12);

  const okSc20 = validarCompatibilidadeCBenef({ uf: 'SC', regime: 'presumido', cstOuCsosn: '20', cBenef: 'SC820030' });
  assert.equal(okSc20.valido, true);
  assert.equal(okSc20.aliquotaEfetivaPct, 7);

  const okSp20 = validarCompatibilidadeCBenef({ uf: 'SP', regime: 'real', cstOuCsosn: '20', cBenef: 'SP020030' });
  assert.equal(okSp20.valido, true);
  assert.equal(okSp20.aliquotaEfetivaPct, 7);

  // Aplicação em builder-de-para.ts sincroniza CST, cBenef e alíquota efetiva sem falso 928
  const itemCestaB2B = construirItemDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'ARR-01',
    descricaoProduto: 'ARROZ BRANCO TIPO 1 5KG',
    ncmAtual: '10062020',
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    anoCalendario: 2026,
    cstOuCsosnAtual: '00',
    beneficioFiscalSelecionado: 'PR820009',
    marcoLegal: marco,
    reforma,
    ds,
  });
  assert.equal(itemCestaB2B.camposComparativos.find((c) => c.campo === 'CST/CSOSN')?.valorRecomendado, '20');
  assert.equal(itemCestaB2B.camposComparativos.find((c) => c.campo === 'cBenef')?.valorRecomendado, 'PR820009');
  assert.equal(itemCestaB2B.aliquotasVigentes.icmsInternoBasePrPct, 7);
  assert.equal(itemCestaB2B.aliquotasVigentes.icmsTotalPrPct, 7);
  assert.equal(itemCestaB2B.beneficioFiscalAplicado?.codigo, 'PR820009');
  assert.ok(!itemCestaB2B.ocorrencias.some((o) => o.codigo === 'CONFLITO_CBENEF_REJEICAO_928'));

  const itemDif12 = construirItemDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'PAR-01',
    descricaoProduto: 'PARAFUSO INOX INDUSTRIAL',
    ncmAtual: '73181500',
    regimeTributario: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    anoCalendario: 2026,
    cstOuCsosnAtual: '00',
    beneficioFiscalSelecionado: 'PR830001',
    marcoLegal: marco,
    reforma,
    ds,
  });
  assert.equal(itemDif12.camposComparativos.find((c) => c.campo === 'CST/CSOSN')?.valorRecomendado, '51');
  assert.equal(itemDif12.camposComparativos.find((c) => c.campo === 'cBenef')?.valorRecomendado, 'PR830001');
  assert.equal(itemDif12.aliquotasVigentes.icmsTotalPrPct, 12);
});

test('E4-3 (Lote v4 + UI JSDOM + Guardas DEP-1/DEP-6/act): integração LOTE_CADASTRO e ConfirmacaoGranularCamposCard', async () => {
  // 1) Integração LOTE_CADASTRO 2026
  const ctxLote = {
    regimeSaida: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    finalidadeSaida: 'revenda',
    anoCalendario: 2026,
  };

  const entradas = [
    { codigo: 'ACU-14', descricao: 'ACUCAR CRISTAL CANA 5KG', ncm: '17011400', confiancaNcmPct: 96, origemNcm: 'MOTOR' },
    { codigo: 'ACU-99', descricao: 'ACUCAR REFINADO ESPECIAL 1KG', ncm: '17019900', confiancaNcmPct: 96, origemNcm: 'MOTOR' },
    { codigo: 'AVE-01', descricao: 'AVEIA EM FLOCOS INTEGRAL 200G', ncm: '11041200', confiancaNcmPct: 96, origemNcm: 'MOTOR' },
    { codigo: 'AMI-01', descricao: 'AMIDO DE MILHO TRADICIONAL 500G', ncm: '11081200', confiancaNcmPct: 96, origemNcm: 'MOTOR' },
    { codigo: 'AME-01', descricao: 'AMENDOIM TORRADO SEM PELE 500G', ncm: '20081100', confiancaNcmPct: 96, origemNcm: 'MOTOR' },
    { codigo: 'LEI-01', descricao: 'LEITE UHT INTEGRAL 1L', ncm: '04011010', confiancaNcmPct: 96, origemNcm: 'MOTOR' },
    { codigo: 'MED-01', descricao: 'MEDICAMENTO ANTIBIOTICO CX 14 COMP', ncm: '30049099', confiancaNcmPct: 96, origemNcm: 'MOTOR' },
  ].map((it, idx) => {
    const l = gerarParametrizacaoErpResumida(it, ctxLote, ds, reforma);
    l.id = idx + 1;
    return l;
  });

  const relLote = fromLoteCsv(entradas, { ...ctxLote, ds, reforma, marcoLegal: marco });
  const porCod = new Map(relLote.itens.map((i) => [i.codigoProduto, i]));

  for (const codAuto of ['ACU-14', 'ACU-99', 'AVE-01']) {
    const it = porCod.get(codAuto);
    assert.ok(it, `${codAuto} presente no relatório do lote`);
    assert.equal(it.enquadramentoV4?.status, 'AUTO');
    assert.equal(it.aliquotasVigentes.reformaTributaria.cstIbsCbs, '200');
    assert.equal(it.aliquotasVigentes.reformaTributaria.cClassTrib, '200003');
    assert.equal(it.aliquotasVigentes.reformaTributaria.reducaoIbsCbsPct, 100);
    assert.equal(it.aliquotasVigentes.reformaTributaria.enquadramentoPendente, false);
  }

  for (const codCond of ['AMI-01', 'AME-01', 'LEI-01']) {
    const it = porCod.get(codCond);
    assert.ok(it, `${codCond} presente no relatório do lote`);
    assert.equal(it.enquadramentoV4?.status, 'CONDICIONADA');
    assert.equal(it.aliquotasVigentes.reformaTributaria.cClassTrib, '', `DEP-6 em ${codCond}: cClassTrib vazio até comprovação`);
    assert.equal(it.aliquotasVigentes.reformaTributaria.enquadramentoPendente, true);
    assert.ok((it.enquadramentoV4?.candidatosPossiveis.length ?? 0) >= 1);
    assert.ok((it.enquadramentoV4?.predicadosPendentes.length ?? 0) >= 1);
  }
  const medItem = porCod.get('MED-01');
  assert.equal(medItem?.enquadramentoV4?.status, 'CONDICIONADA');
  assert.ok((medItem?.enquadramentoV4?.candidatosPossiveis.length ?? 0) >= 1);

  // 2) Renderização JSDOM de ConfirmacaoGranularCamposCard + PainelDeParaFiscal (0 act warnings)
  const dom = new JSDOM('<!doctype html><html><body><div id="e4-ui-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };
  const actWarnings = [];
  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  for (const k of [
    'HTMLElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'HTMLButtonElement',
    'Event',
    'MouseEvent',
    'Node',
  ]) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) {
      actWarnings.push(msg);
    }
  };

  try {
    const itemAmido = porCod.get('AMI-01');
    const host = w.document.getElementById('e4-ui-root');
    const root = createRoot(host);
    const confirmados = [];

    await act(async () => {
      root.render(
        React.createElement(ConfirmacaoGranularCamposCard, {
          item: itemAmido,
          regimeTributario: 'presumido',
          ufOrigem: 'PR',
          ufDestino: 'PR',
          dataFatoGerador: '2026-10-01',
          onConfirmarCampos: async (_it, vals) => {
            confirmados.push(vals);
          },
        })
      );
    });

    // Busca instantânea + catálogo completo
    const inputBusca = host.querySelector('[data-testid="input-busca-cclasstrib"]');
    const btnToggle = host.querySelector('[data-testid="btn-toggle-catalogo-cclasstrib"]');
    const selCt = host.querySelector('[data-testid="select-granular-cclasstrib"]');
    assert.ok(inputBusca && btnToggle && selCt);
    assert.equal(btnToggle.getAttribute('aria-expanded'), 'false');

    // Inicialmente catálogo completo fechado -> número reduzido de options (não 173+)
    const qtdInicialOptions = selCt.querySelectorAll('option').length;
    assert.ok(qtdInicialOptions < 15, `Dropdown inicial deve ser enxuto (obteve ${qtdInicialOptions})`);

    // Abrir catálogo completo sob demanda
    await act(async () => {
      btnToggle.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(btnToggle.getAttribute('aria-expanded'), 'true');
    assert.ok(selCt.querySelectorAll('option').length > 50);

    // Fechar catálogo e testar busca instantânea
    await act(async () => {
      btnToggle.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(inputBusca, '200034');
      inputBusca.dispatchEvent(new w.Event('input', { bubbles: true }));
      inputBusca.dispatchEvent(new w.Event('change', { bubbles: true }));
    });

    // Selecionar chip v4 200034
    const chip200034 = host.querySelector('[data-testid="chip-cclasstrib-200034"]');
    assert.ok(chip200034, 'Chip 200034 deve estar visível para Amido 11081200');
    await act(async () => {
      chip200034.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(selCt.value, '200034');

    // Selecionar benefício PR820009 enquanto CST ICMS é 00 -> trava 928/930 dispara e bloqueia confirmação
    const selIcms = host.querySelector('[data-testid="select-granular-icms"]');
    const selBenef = host.querySelector('[data-testid="select-granular-cbenef"]');
    const btnConfirmar = host.querySelector('[data-testid="btn-confirmar-granular"]');
    const setSelect = (el, val) => {
      Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value').set.call(el, val);
      el.dispatchEvent(new w.Event('change', { bubbles: true }));
    };

    await act(async () => {
      setSelect(selIcms, '00');
      setSelect(selBenef, 'PR820009');
    });

    const alertaTrava = host.querySelector('[data-testid="alerta-trava-rejeicao-928-930"]');
    assert.ok(alertaTrava, 'Trava Anti-Rejeição 928/930 deve aparecer para PR820009 com CST 00');

    await act(async () => {
      btnConfirmar.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(confirmados.length, 0, 'Confirmação deve ser bloqueada enquanto houver conflito 928/930');

    // Clicar em "Aplicar benefício e sincronizar CST 20" e confirmar
    const btnSync = host.querySelector('[data-testid="btn-aplicar-beneficio-sincronizar"]');
    assert.ok(btnSync);
    await act(async () => {
      btnSync.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(selIcms.value, '20');
    assert.equal(host.querySelector('[data-testid="alerta-trava-rejeicao-928-930"]'), null);

    await act(async () => {
      btnConfirmar.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(confirmados.length, 1);
    assert.equal(confirmados[0].cBenefSelecionado, 'PR820009');
    assert.equal(confirmados[0].cstCsosnSaidaSelecionado, '20');
    assert.equal(confirmados[0].cClassTribSelecionado, '200034');
    assert.equal(confirmados[0].aliquotaIcmsBeneficioPct, 7);

    // Renderizar PainelDeParaFiscal exibindo badges v4 e benefício
    const relPainel = consolidarRelatorioDePara([itemAmido, porCod.get('ACU-14')], {
      trilha: 'LOTE_CADASTRO',
      operacao: {
        regimeTributario: 'presumido',
        ufOrigem: 'PR',
        ufDestino: 'PR',
        anoCalendario: 2026,
        dataFatoGerador: '2026-10-01',
      },
    });
    await act(async () => {
      root.render(
        React.createElement(PainelDeParaFiscal, {
          relatorio: relPainel,
          filtroInicial: 'TODOS',
        })
      );
    });
    const badgesV4 = host.querySelectorAll('[data-testid="badge-v4-status-item"]');
    assert.equal(badgesV4.length, 2);

    await act(async () => {
      root.unmount();
    });
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    if (prev.navigator !== undefined) {
      Object.defineProperty(g, 'navigator', { value: prev.navigator, writable: true, configurable: true });
    }
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    console.error = prev.consoleError;
    w.close();
  }

  assert.equal(actWarnings.length, 0, `0 avisos act(...) esperados, obteve ${actWarnings.length}`);

  // 3) Guarda DEP-1: zero imports node:* em refino-cclasstrib-beneficios.ts e builder-de-para.ts
  for (const arq of [
    'lib/fiscal/refino-cclasstrib-beneficios.ts',
    'lib/fiscal/de-para/builder-de-para.ts',
    'lib/fiscal/de-para/regras-desconformidade.ts',
  ]) {
    const src = await fs.readFile(path.join(process.cwd(), arq), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src), `${arq} viola DEP-1 ao importar node:*`);
  }
});
