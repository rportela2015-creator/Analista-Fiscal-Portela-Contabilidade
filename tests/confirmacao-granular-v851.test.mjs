import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { loadDataset, loadReforma } from '../lib/data.ts';
import { classify } from '../lib/engine.ts';
import { gerarSugestoesClassificacaoDeterministica } from '../lib/fiscal/sugestor-classificacao.ts';
import {
  fromParametrizacaoErp,
  reconciliarRelatorioComAcertos,
} from '../lib/fiscal/de-para/adaptadores.ts';
import {
  consolidarRelatorioDePara as consolidarBuilder,
  construirItemDePara as construirBuilder,
} from '../lib/fiscal/de-para/builder-de-para.ts';
import { gerarHtmlRelatorioDePara } from '../lib/relatorio-de-para-html.ts';
import { gerarCsvCargaErpDePara } from '../lib/relatorio-de-para-csv.ts';
import {
  gerarRelatorioErpCsv,
  gerarRelatorioErpDetalhadoHtml,
  gerarRelatorioErpResumidoHtml,
} from '../lib/relatorio-erp.ts';
import { montarXml } from '../lib/xml.ts';
import { resolverTributacaoSaida } from '../lib/fiscal/matriz-tributaria-saida.ts';
import {
  DecisaoSaneamentoInputSchema,
  gerarChaveProdutoSaneamento,
} from '../lib/types/persistencia-fiscal.ts';
import {
  resolveCatalogoSaneamentoStorePath,
} from '../lib/persistencia/catalogo-saneamento-server.ts';
import { GET as getSaneamentoCatalogo, PUT as putSaneamentoCatalogo } from '../app/api/saneamento-catalogo/route.ts';
import PainelDeParaFiscal from '../components/relatorios/PainelDeParaFiscal.tsx';

globalThis.fetch = async (u) => {
  let url = String(u);
  if (url.includes('?v=')) url = url.split('?v=')[0];
  const rel = url.replace(/^\//, '');
  const t = await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(t) };
};

const ds = await loadDataset();
await ds.pronto;
const reforma = await loadReforma();

test('H3-1 (Caso real 83014000 fechadura — NCM Conforme, confirmação granular em PainelDeParaFiscal JSDOM)', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="h3-root"></div></body></html>', {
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
    if (/not wrapped in act/i.test(msg)) actWarnings.push(msg);
  };

  try {
    const itemFechadura = construirBuilder({
      id: 'ENTRADA_XML-1-FECH01',
      trilha: 'ENTRADA_XML',
      codigoProduto: 'FECH01',
      descricaoProduto: 'FECHADURA PORTA EXTERNA CROMADA',
      ncmEscrituradoEntrada: '83014000',
      ncmAtual: '83014000',
      ncmRecomendado: '83014000',
      ncmValidoSiscomex: true,
      confiancaNcmPct: 98,
      regimeTributario: 'simples',
      crtEmitente: '1',
      ufOrigem: 'PR',
      ufDestino: 'SP',
      dataFatoGerador: '2026-06-01',
      anoCalendario: 2026,
      cfopAtual: '5102',
      cstOuCsosnAtual: '102',
      enquadramentoIbsCbsPendente: true,
      reforma,
      ds,
    });

    const relatorio = consolidarBuilder([itemFechadura], {
      trilha: 'ENTRADA_XML',
      operacao: {
        regimeTributario: 'simples',
        ufOrigem: 'PR',
        ufDestino: 'SP',
        anoCalendario: 2026,
        dataFatoGerador: '2026-06-01',
      },
      rastreabilidadeSnapshot: { mode: 'snapshot', snapshotSha256: 'abc123def456' },
    });

    const acertosMap = {};
    const chave = gerarChaveProdutoSaneamento({
      codigoProduto: 'FECH01',
      ncmOriginal: '83014000',
      descricao: 'FECHADURA PORTA EXTERNA CROMADA',
    });

    const host = w.document.getElementById('h3-root');
    const root = createRoot(host);

    const Wrapper = () => {
      const [acertos, setAcertos] = React.useState(acertosMap);
      return React.createElement(PainelDeParaFiscal, {
        relatorio,
        filtroInicial: 'TODOS',
        acertosPersistidos: acertos,
        onConfirmarCamposGranulares: async (it, valores) => {
          setAcertos((prevAcertos) => ({
            ...prevAcertos,
            [chave]: {
              id: `dec-${chave}`,
              empresaId: 'emp-h3',
              chaveProduto: chave,
              codigoProduto: it.codigoProduto,
              descricao: it.descricaoProduto,
              sentidoOrigem: 'ENTRADA_TERCEIRO',
              ncmEscrituradoEntrada: '83014000',
              ncmSaneadoSaida: valores.ncmSaida,
              cestSelecionado: valores.cestSelecionado,
              cfopSaidaSelecionado: valores.cfopSaidaSelecionado,
              cstCsosnSaidaSelecionado: valores.cstCsosnSaidaSelecionado,
              cBenefSelecionado: valores.cBenefSelecionado,
              cstIpiSelecionado: valores.cstIpiSelecionado,
              cstPisCofinsSelecionado: valores.cstPisCofinsSelecionado,
              cstIbsCbsSelecionado: valores.cstIbsCbsSelecionado,
              cClassTribSelecionado: valores.cClassTribSelecionado,
              origemDecisao: 'MANUAL_CONTADOR',
              justificativaLegal: valores.justificativaLegal,
              confirmadoEm: '2026-12-02T16:00:00Z',
            },
          }));
        },
      });
    };

    await act(async () => {
      root.render(React.createElement(Wrapper));
    });

    // Expandir item 83014000 (NCM Conforme, campos divergentes)
    const btnExpandir = host.querySelector('[data-testid="de-para-item"] button[aria-expanded]');
    assert.ok(btnExpandir);
    await act(async () => {
      btnExpandir.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });

    const cardGran = host.querySelector('[data-testid="confirmacao-granular-campos-card"]');
    assert.ok(cardGran, 'ConfirmacaoGranularCamposCard deve renderizar mesmo quando NCM já é Conforme');

    const selCfop = cardGran.querySelector('[data-testid="select-granular-cfop"]');
    const selIcms = cardGran.querySelector('[data-testid="select-granular-icms"]');
    const selIpi = cardGran.querySelector('[data-testid="select-granular-ipi"]');
    const selPis = cardGran.querySelector('[data-testid="select-granular-piscofins"]');
    const selCt = cardGran.querySelector('[data-testid="select-granular-cclasstrib"]');

    // DEP-6: cClassTrib inicia estritamente vazio antes da seleção explícita
    assert.equal(selCt.value, '');

    const setSelect = (el, val) => {
      Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value').set.call(el, val);
      el.dispatchEvent(new w.Event('change', { bubbles: true }));
    };

    await act(async () => {
      setSelect(selCfop, '6405');
      setSelect(selIcms, '500');
      setSelect(selIpi, '53');
      setSelect(selPis, '49');
      setSelect(selCt, '000001');
    });

    assert.equal(
      cardGran.querySelector('[data-testid="badge-granular-cst-ibscbs"]')?.textContent?.trim(),
      '000'
    );

    const btnConfirmar = cardGran.querySelector('[data-testid="btn-confirmar-granular"]');
    await act(async () => {
      btnConfirmar.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });

    const txtAtual = host.textContent || '';
    assert.match(txtAtual, /✓ Acerto Persistido/);
    assert.match(txtAtual, /6405/);
    const liveGran = cardGran.querySelector('[role="status"][aria-live="polite"]');
    assert.match(liveGran?.textContent || '', /Parâmetros granulares confirmados para FECH01/);
    const itemReconciliado = reconciliarRelatorioComAcertos(relatorio, {
      [chave]: {
        id: `dec-${chave}`,
        empresaId: 'emp-h3',
        chaveProduto: chave,
        codigoProduto: 'FECH01',
        descricao: 'FECHADURA PORTA EXTERNA CROMADA',
        sentidoOrigem: 'ENTRADA_TERCEIRO',
        ncmEscrituradoEntrada: '83014000',
        ncmSaneadoSaida: '83014000',
        cestSelecionado: '',
        cfopSaidaSelecionado: '6405',
        cstCsosnSaidaSelecionado: '500',
        cBenefSelecionado: 'SEM_CBENEF',
        cstIpiSelecionado: '53',
        cstPisCofinsSelecionado: '49',
        cstIbsCbsSelecionado: '000',
        cClassTribSelecionado: '000001',
        origemDecisao: 'MANUAL_CONTADOR',
        justificativaLegal: 'Confirmado',
        confirmadoEm: '2026-12-02T16:00:00Z',
      },
    }).itens[0];
    assert.equal(itemReconciliado.camposComparativos.find((c) => c.campo === 'CFOP')?.divergente, false);
    assert.equal(itemReconciliado.camposComparativos.find((c) => c.campo === 'CST/CSOSN')?.divergente, false);
    assert.equal(itemReconciliado.camposComparativos.find((c) => c.campo === 'cClassTrib')?.divergente, false);
    assert.equal(actWarnings.length, 0, `0 warnings act(...) esperados, obteve ${actWarnings.length}`);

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
});

test('H3-2 (Persistência retrocompatível + atualização parcial + fromParametrizacaoErp + Relatórios)', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'h3-store-'));
  const prevEnv = process.env.SANEAMENTO_CATALOGO_STORE_DIR;
  process.env.SANEAMENTO_CATALOGO_STORE_DIR = tmpDir;

  try {
    // 1. Store legado v8.4 sem cstIpiSelecionado e cstPisCofinsSelecionado
    const chave = gerarChaveProdutoSaneamento({
      codigoProduto: 'PAO01',
      ncmOriginal: '19059010',
      descricao: 'PAO FRANCES',
    });
    const storePath = resolveCatalogoSaneamentoStorePath();
    await fs.mkdir(path.dirname(storePath), { recursive: true });
    await fs.writeFile(
      storePath,
      JSON.stringify({
        version: 1,
        updatedAt: '2026-12-01T10:00:00Z',
        decisoes: [
          {
            id: 'legacy-1',
            empresaId: 'emp-retro',
            chaveProduto: chave,
            codigoProduto: 'PAO01',
            descricao: 'PAO FRANCES',
            sentidoOrigem: 'ENTRADA_TERCEIRO',
            ncmEscrituradoEntrada: '19059010',
            ncmSaneadoSaida: '19059090',
            cestSelecionado: '',
            cfopSaidaSelecionado: '5102',
            cstCsosnSaidaSelecionado: '20',
            cBenefSelecionado: 'PR820011',
            cstIbsCbsSelecionado: '',
            cClassTribSelecionado: '',
            origemDecisao: 'SUGESTAO_DETERMINISTICA',
            justificativaLegal: 'Registro legado v8.4',
            confirmadoEm: '2026-12-01T10:00:00Z',
          },
        ],
      }),
      'utf8'
    );

    const parsedLegacy = DecisaoSaneamentoInputSchema.parse({
      empresaId: 'emp-retro',
      codigoProduto: 'PAO01',
      descricao: 'PAO FRANCES',
      sentidoOrigem: 'ENTRADA_TERCEIRO',
      ncmEscrituradoEntrada: '19059010',
      ncmSaneadoSaida: '19059090',
      origemDecisao: 'SUGESTAO_DETERMINISTICA',
    });
    assert.equal(parsedLegacy.cstIpiSelecionado, '');
    assert.equal(parsedLegacy.cstPisCofinsSelecionado, '');

    // 2. Primeira gravação granular (define IPI = 53, PIS/COFINS = 06, cBenef = PR820011)
    const put1 = await putSaneamentoCatalogo(
      new Request('http://localhost/api/saneamento-catalogo', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresaId: 'emp-retro',
          chaveProduto: chave,
          codigoProduto: 'PAO01',
          descricao: 'PAO FRANCES',
          sentidoOrigem: 'ENTRADA_TERCEIRO',
          ncmEscrituradoEntrada: '99999999', // tentativa de alterar deve ser ignorada (imutabilidade EFD)
          ncmSaneadoSaida: '19059090',
          cfopSaidaSelecionado: '5102',
          cstCsosnSaidaSelecionado: '20',
          cBenefSelecionado: 'PR820011',
          cstIpiSelecionado: '53',
          cstPisCofinsSelecionado: '06',
          origemDecisao: 'MANUAL_CONTADOR',
        }),
      })
    );
    assert.equal(put1.status, 200);
    const json1 = await put1.json();
    assert.equal(json1.decisao.ncmEscrituradoEntrada, '19059010');
    assert.equal(json1.ncmEscrituradoPreservado, true);

    // 3. Atualização parcial: confirma APENAS CFOP + cClassTrib omitindo IPI/PIS/cBenef
    const put2 = await putSaneamentoCatalogo(
      new Request('http://localhost/api/saneamento-catalogo', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          empresaId: 'emp-retro',
          chaveProduto: chave,
          descricao: 'PAO FRANCES',
          sentidoOrigem: 'ENTRADA_TERCEIRO',
          ncmSaneadoSaida: '19059090',
          cfopSaidaSelecionado: '5101',
          cstIbsCbsSelecionado: '200',
          cClassTribSelecionado: '200003',
          origemDecisao: 'MANUAL_CONTADOR',
        }),
      })
    );
    assert.equal(put2.status, 200);

    const getRes = await getSaneamentoCatalogo(
      new Request('http://localhost/api/saneamento-catalogo?empresaId=emp-retro')
    );
    const getJson = await getRes.json();
    const dec = getJson.acertosPorChave[chave];
    assert.equal(dec.ncmEscrituradoEntrada, '19059010', 'Entrada EFD permanece imutável');
    assert.equal(dec.cfopSaidaSelecionado, '5101');
    assert.equal(dec.cstCsosnSaidaSelecionado, '20', 'CST 20 anterior preservado');
    assert.equal(dec.cBenefSelecionado, 'PR820011', 'cBenef anterior preservado');
    assert.equal(dec.cstIpiSelecionado, '53', 'CST IPI anterior preservado');
    assert.equal(dec.cstPisCofinsSelecionado, '06', 'CST PIS/COFINS anterior preservado');
    assert.equal(dec.cstIbsCbsSelecionado, '200');
    assert.equal(dec.cClassTribSelecionado, '200003');

    // 4. Propagação para fromParametrizacaoErp + HTML + CSV Carga ERP + relatorio-erp
    const relErpDePara = fromParametrizacaoErp(
      [
        {
          cProd: 'PAO01',
          xProd: 'PAO FRANCES',
          ncm: '19059010',
          cfop: '5102',
          cstIcms: '00',
        },
      ],
      {
        regimeTributario: 'presumido',
        ufOrigem: 'PR',
        ufDestino: 'PR',
        anoCalendario: 2026,
        ds,
        reforma,
        decisoesPersistidas: getJson.acertosPorChave,
      }
    );
    const itDp = relErpDePara.itens[0];
    assert.equal(itDp.ncmRecomendado, '19059090');
    assert.equal(itDp.camposComparativos.find((c) => c.campo === 'CFOP')?.valorRecomendado, '5101');
    assert.equal(itDp.camposComparativos.find((c) => c.campo === 'CST/CSOSN')?.valorRecomendado, '20');
    assert.equal(itDp.camposComparativos.find((c) => c.campo === 'cBenef')?.valorRecomendado, 'PR820011');
    assert.equal(itDp.camposComparativos.find((c) => c.campo === 'CST IPI')?.valorRecomendado, '53');
    assert.equal(itDp.camposComparativos.find((c) => c.campo === 'CST PIS/COFINS')?.valorRecomendado, '06');
    assert.equal(itDp.camposComparativos.find((c) => c.campo === 'cClassTrib')?.valorRecomendado, '200003');
    assert.ok(
      itDp.playbookConformidade.some((p) => p.codigoAjusteEfd === 'E115' && p.acao.includes('PR820011')),
      'Playbook deve incluir instrução EFD E115 de PR820011'
    );

    const htmlDePara = gerarHtmlRelatorioDePara(relErpDePara);
    assert.ok(htmlDePara.includes('5101') && htmlDePara.includes('PR820011') && htmlDePara.includes('200003'));

    const csvCarga = gerarCsvCargaErpDePara(relErpDePara);
    assert.ok(csvCarga.includes(';5101;20;PR820011;') && csvCarga.includes(';06;') && csvCarga.includes(';200;200003;'));

    const payloadErp = {
      contexto: {
        emitente: { cnpj: '11222333000181', uf: 'PR', regime: 'presumido', crt: '3' },
        destinatario: { uf: 'PR', ie: '1234567890' },
        operacao: { tipo: 'interna', finalidade: 'comercializacao', anoReforma: 2026 },
      },
      itens: [{ cProd: 'PAO01', xProd: 'PAO FRANCES', ncm: '19059010' }],
      decisoesPersistidas: getJson.acertosPorChave,
    };
    const erpResumido = gerarRelatorioErpResumidoHtml(payloadErp);
    const erpDetalhado = gerarRelatorioErpDetalhadoHtml(payloadErp);
    const erpCsv = gerarRelatorioErpCsv(payloadErp);
    for (const out of [erpResumido, erpDetalhado, erpCsv]) {
      assert.ok(out.includes('5101'), 'Relatório ERP deve refletir CFOP 5101');
      assert.ok(out.includes('PR820011'), 'Relatório ERP deve refletir PR820011');
      assert.ok(out.includes('53'), 'Relatório ERP deve refletir CST IPI 53');
      assert.ok(out.includes('06'), 'Relatório ERP deve refletir CST PIS/COFINS 06');
      assert.ok(out.includes('200003'), 'Relatório ERP deve refletir cClassTrib 200003');
    }
  } finally {
    if (prevEnv === undefined) delete process.env.SANEAMENTO_CATALOGO_STORE_DIR;
    else process.env.SANEAMENTO_CATALOGO_STORE_DIR = prevEnv;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('H3-3 (Fluxo ponta a ponta Fio de Cobre 8544.49.00 & Cerveja 2203.00.00 + DEP-1 + DEP-6)', async () => {
  // 1. Fio de cobre flexivel 2,5mm -> 85444900 (5405 / 500 / 53 / 49)
  const clsFio = classify('fio de cobre flexivel 2,5mm', ds, { top: 5 });
  assert.equal(clsFio.candidates[0].rec.d8, '85444900');
  const sugFio = gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'fio de cobre flexivel 2,5mm',
      regimeTributario: 'simples',
      crt: '1',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      reforma,
    },
    ds
  ).candidatos[0];
  assert.equal(sugFio.ncm, '85444900');
  assert.equal(sugFio.cfopSaidaSugerido, '5405');
  assert.equal(sugFio.cstCsosnSaidaSugerido, '500');
  assert.equal(sugFio.cBenefSugerido, 'SEM_CBENEF');
  const ssotFio = resolverTributacaoSaida({
    ncm: '85444900',
    regime: 'simples',
    crt: '1',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    temSt: true,
    anoBase: 2026,
  });
  assert.equal(ssotFio.cstIpi, '53');
  assert.equal(ssotFio.cstPisCofins, '49');

  // 2. Cerveja de malte -> 22030000 (5405 / 500 / 53 / 04 monofásico, sem <IS> em 2026)
  const clsCerv = classify('cerveja de malte', ds, { top: 5 });
  assert.equal(clsCerv.candidates[0].rec.d8, '22030000');
  const ssotCerv = resolverTributacaoSaida({
    ncm: '22030000',
    regime: 'simples',
    crt: '1',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    temSt: true,
    sujeitoImpostoSeletivo: true,
    anoBase: 2026,
  });
  assert.equal(ssotCerv.cfop, '5405');
  assert.equal(ssotCerv.cstOuCsosnIcms, '500');
  assert.equal(ssotCerv.cstIpi, '53');
  assert.equal(ssotCerv.cstPisCofins, '04');
  assert.equal(ssotCerv.exigirBlocoIsXml, false);

  const xmlCerv2026 = montarXml(
    {
      cnpj: '11222333000181',
      ie: '9012345678',
      municipioIbge: '4106902',
      ufEmi: 'PR',
      regime: 'simples',
      crt: '1',
      modelo: '55',
      operacao: 'interna',
      finalidade: 'comercializacao',
      ufDest: 'PR',
      cnpjDest: '22333444000199',
      ieDest: '1234567890',
      tpAmb: '2',
      finNFe: '1',
      indFinal: 0,
      indPres: '1',
      modFrete: '0',
      st: true,
      beneficiado: false,
      industrial: false,
      nbs: '',
      cClassTribForcado: '',
      cClassTribRegForcado: '',
      regApIBSCBSSN: '',
      cClassReferenciada: '',
      tpNFCredito: '',
      tpNFDebito: '',
      anoReforma: 2026,
    },
    ds,
    reforma,
    ds.byD8.get('22030000')
  );
  assert.equal(xmlCerv2026.campos.some((b) => b.tag === 'IS'), false, 'Sem bloco <IS> em 2026');

  // 3. DEP-1 estático nos módulos isomórficos alterados na H3
  for (const rel of [
    'lib/types/persistencia-fiscal.ts',
    'lib/fiscal/de-para/adaptadores.ts',
    'lib/relatorio-erp.ts',
  ]) {
    const src = await fs.readFile(path.join(process.cwd(), rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src), `${rel} viola DEP-1 importando node:*`);
    assert.ok(
      !/from\s+['"](?:@\/|\.\.\/)*(?:components|app)\//.test(src),
      `${rel} viola DEP-1 importando UI/app`
    );
  }
});
