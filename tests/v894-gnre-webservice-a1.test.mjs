/**
 * Suíte v8.9.4-r2 — GNRE WebService v2.00 (SOAP 1.2 + Certificado A1 mTLS)
 *
 * Cobre:
 *  - GNRE-1: XML Builder SOAP 1.2 v2.00 (`TConsultaConfigUf`, `TLote_GNRE`, `TConsLote_GNRE`),
 *            escape XML, CNPJ obrigado do XML, `DecimalHalfEven` e bloqueio anti-XXE.
 *  - GNRE-2: Parsers (`TConfigUf`, `TRetLote_GNRE`, `TResultLote_GNRE` 402/403), allowlist anti-SSRF,
 *            trava de produção (HTTP 403), trava CNPJ divergente / valor <= 0 (HTTP 422),
 *            `GET /api/gnre/status` sem vazamento de segredos.
 *  - GNRE-3: UI JSDOM (sub-abas GR-PR / GNRE WebService no Drawer, upload efêmero, trava CNPJ,
 *            0 avisos `act(...)`), limites de linhas (<= 350 / <= 300), DEP-1, 0 Tailwind e
 *            `rules/arrecadacao-pr.json` intacto.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import {
  GNRE_RECEITAS_PR,
  sugerirReceitaGnrePr,
  montarXmlConsConfigUfGnre,
  montarXmlLoteGnre,
  montarXmlConsResultadoLoteGnre,
  parsearRetornoConfigUfGnre,
  parsearRetornoRecepcaoLoteGnre,
  parsearRetornoResultadoLoteGnre,
} from '../lib/fiscal/gnre-xml-builder.ts';
import {
  GNRE_ENDPOINTS_ALLOWLIST,
  resolverEndpointGnreSeguro,
  consultarConfigUfGnre,
  emitirLoteGnre,
  consultarResultadoLoteGnre,
} from '../lib/server/gnre-webservice-client.ts';
import { GET as getGnreStatus } from '../app/api/gnre/status/route.ts';
import { POST as postGnreEmitir } from '../app/api/gnre/emitir/route.ts';
import { montarDemonstrativoIncidenciasEntrada } from '../lib/fiscal/demonstrativo-incidencias-entrada.ts';
import { resetRateLimitStore } from '../lib/rate-limit.ts';

const ROOT = process.cwd();

function montarDemoTeste(cnpjEmpresaAtiva = '80815574000157') {
  return montarDemonstrativoIncidenciasEntrada({
    extracao: {
      identificacao: {
        chaveAcesso: '35261100808396000521550010009385711260929327',
        numero: '938571',
        serie: '1',
        dataEmissao: '2026-11-25T22:26:50-03:00',
        ufEmitente: 'SP',
      },
      emitente: { cnpj: '00808396000521', nome: 'CORTAG', uf: 'SP', crt: '3' },
      destinatario: {
        cnpj: '80815574000157',
        nome: 'ALESSI MATERIAIS <TESTE> & CIA',
        uf: 'PR',
        crt: '1',
        ie: '2140106073',
        cMun: '4106902',
      },
      itens: [
        {
          index: 1,
          cProd: '62431',
          xProd: 'BROCA DE ACO RAPIDO 2,0 mm',
          ncm: '82075011',
          cest: '0801300',
          cfop: '6101',
          uCom: 'UN',
          qCom: 10,
          vProd: 93.70,
          tributos: { cstIcms: '00', orig: 5, pICMS: 12, vICMS: 11.24, vIPI: 4.90 },
        },
      ],
    },
    empresaDestinataria: {
      cnpj: cnpjEmpresaAtiva,
      razaoSocial: 'ALESSI MATERIAIS',
      uf: 'PR',
      regimeTributario: 'simples_nacional',
      crt: '1',
      inscritoEstadualPR: true,
      tipoEstabelecimento: 'comercio',
    },
    destinacaoPadrao: 'comercializacao',
    dataEntradaFisicaPR: '2026-11-28',
  });
}

test('GNRE-1: XML Builder SOAP 1.2 v2.00, escape XML, DecimalHalfEven e bloqueio anti-XXE', () => {
  assert.ok(GNRE_RECEITAS_PR.some((r) => r.codigo === '10009-9'));
  assert.ok(GNRE_RECEITAS_PR.some((r) => r.codigo === '10014-5'));
  assert.equal(sugerirReceitaGnrePr('ICMS_ST_ENTRADA_ART11', '1'), '10014-5');
  assert.equal(sugerirReceitaGnrePr('ICMS_ST_ENTRADA_ART11', '3'), '10009-9');
  assert.equal(sugerirReceitaGnrePr('FECOP_2PCT_ANEXO_XII', '3'), '10012-9');

  const xmlCfg = montarXmlConsConfigUfGnre({ uf: 'PR', receita: '10009-9', ambiente: 'homologacao' });
  assert.match(xmlCfg, /http:\/\/www\.w3\.org\/2003\/05\/soap-envelope/);
  assert.match(xmlCfg, /<TConsultaConfigUf[^>]*>/);
  assert.match(xmlCfg, /<uf>PR<\/uf>/);
  assert.match(xmlCfg, /<ambiente>2<\/ambiente>/);
  assert.match(xmlCfg, /<receita[^>]*>100099<\/receita>/);

  const xmlLote = montarXmlLoteGnre({
    ambiente: 'homologacao',
    ufFavorecida: 'PR',
    receita: '10009-9',
    cnpjObrigado: '80.815.574/0001-57',
    ie: '2140106073',
    razaoSocial: 'ALESSI <TESTE> & "CIA" \'PR\'',
    numeroDocumento: '938571',
    periodoReferencia: '11/2026',
    dataVencimentoIso: '2027-01-04',
    valorPrincipal: 1303.305, // HALF_EVEN -> 1303.30
    municipioIbge: '4120606',
  });
  assert.match(xmlLote, /<TLote_GNRE[^>]*versao="2\.00"/);
  assert.match(xmlLote, /<TDadosGNRE[^>]*versao="2\.00"/);
  assert.match(xmlLote, /<ufFavorecida>PR<\/ufFavorecida>/);
  assert.match(xmlLote, /<tipoGnre>0<\/tipoGnre>/);
  // GNRE v2.00 XSD: <identificacao> é choice exclusivo (<IE> quando informado, nunca <CNPJ> + <IE> juntos)
  assert.match(xmlLote, /<identificacao><IE>2140106073<\/IE><\/identificacao>/);
  assert.equal(xmlLote.includes('<CNPJ>'), false);
  const xmlLoteSemIe = montarXmlLoteGnre({
    ambiente: 'homologacao',
    ufFavorecida: 'PR',
    receita: '10009-9',
    cnpjObrigado: '80.815.574/0001-57',
    razaoSocial: 'ALESSI SEM IE',
    numeroDocumento: '938571',
    periodoReferencia: '11/2026',
    dataVencimentoIso: '2027-01-04',
    valorPrincipal: 1303.305,
    municipioIbge: '4120606',
  });
  assert.match(xmlLoteSemIe, /<identificacao><CNPJ>80815574000157<\/CNPJ><\/identificacao>/);
  assert.equal(xmlLoteSemIe.includes('<IE>'), false);
  assert.match(xmlLote, /<valor tipo="11">1303\.30<\/valor>/);
  assert.match(xmlLote, /<valorGNRE>1303\.30<\/valorGNRE>/);
  assert.match(xmlLote, /&lt;TESTE&gt; &amp; &quot;CIA&quot; &apos;PR&apos;/);
  assert.equal(xmlLote.includes('<TESTE>'), false);

  const xmlCons = montarXmlConsResultadoLoteGnre({
    ambiente: 'homologacao',
    numeroRecibo: '20260000123456',
    incluirPdfGuias: true,
    incluirArquivoPagamento: false,
  });
  assert.match(xmlCons, /<TConsLote_GNRE[^>]*>/);
  assert.match(xmlCons, /<ambiente>2<\/ambiente>/);
  assert.match(xmlCons, /<numeroRecibo>20260000123456<\/numeroRecibo>/);
  assert.match(xmlCons, /<incluirPDFGuias>S<\/incluirPDFGuias>/);

  // Anti-XXE em todos os parsers
  const xxe = '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><x>&xxe;</x>';
  assert.throws(() => parsearRetornoConfigUfGnre(xxe), /XXE|DOCTYPE|ENTITY/i);
  assert.throws(() => parsearRetornoRecepcaoLoteGnre(xxe), /XXE|DOCTYPE|ENTITY/i);
  assert.throws(() => parsearRetornoResultadoLoteGnre(xxe), /XXE|DOCTYPE|ENTITY/i);
});

test('GNRE-2: Parsers 402/403, allowlist anti-SSRF, trava de produção 403, trava CNPJ 422 e status sem segredos', async () => {
  resetRateLimitStore();

  // Allowlist anti-SSRF
  assert.equal(GNRE_ENDPOINTS_ALLOWLIST.homologacao.configUf, 'https://www.testegnre.pe.gov.br/gnreWS/services/GnreConfigUF');
  assert.equal(GNRE_ENDPOINTS_ALLOWLIST.producao.loteRecepcao, 'https://www.gnre.pe.gov.br/gnreWS/services/GnreLoteRecepcao');
  assert.throws(() => resolverEndpointGnreSeguro('producao', 'configUf', { ENABLE_GNRE_PRODUCAO: 'false' }), /ENABLE_GNRE_PRODUCAO/i);
  assert.equal(
    resolverEndpointGnreSeguro('homologacao', 'resultadoLote', {}),
    'https://www.testegnre.pe.gov.br/gnreWS/services/GnreResultadoLote'
  );

  // Parsers com XML SOAP 1.2 realista
  const retCfg = parsearRetornoConfigUfGnre(`
    <soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>
      <TConfigUf xmlns="http://www.gnre.pe.gov.br">
        <ambiente>2</ambiente><uf>PR</uf>
        <situacaoConsulta><codigo>450</codigo><descricao>Consulta realizada com sucesso</descricao></situacaoConsulta>
        <exigeUfFavorecida>S</exigeUfFavorecida>
        <exigeReceita>S</exigeReceita>
        <receitas><receita codigo="100099"><descricao>ICMS Substituição Tributária por Operação</descricao><exigeContribuinteEmitente>S</exigeContribuinteEmitente></receita></receitas>
      </TConfigUf>
    </soap:Body></soap:Envelope>
  `);
  assert.equal(retCfg.codigoSituacao, '450');
  assert.equal(retCfg.exigeUfFavorecida, true);
  assert.equal(retCfg.receitas[0].codigo, '100099');

  const retLote = parsearRetornoRecepcaoLoteGnre(`
    <soap:Envelope><soap:Body>
      <TRetLote_GNRE>
        <ambiente>2</ambiente>
        <situacaoRecepcao><codigo>100</codigo><descricao>Lote recebido com sucesso</descricao></situacaoRecepcao>
        <recibo><numero>20269990001122</numero><dataHoraRecibo>2026-12-30T11:00:00</dataHoraRecibo><tempoEstimadoProc>2000</tempoEstimadoProc></recibo>
      </TRetLote_GNRE>
    </soap:Body></soap:Envelope>
  `);
  assert.equal(retLote.codigoSituacao, '100');
  assert.equal(retLote.numeroRecibo, '20269990001122');

  const ret402 = parsearRetornoResultadoLoteGnre(`
    <soap:Envelope><soap:Body>
      <TResultLote_GNRE>
        <ambiente>2</ambiente>
        <situacaoProcess><codigo>402</codigo><descricao>Lote processado com sucesso</descricao></situacaoProcess>
        <resultado><guia>
          <situacaoGuia>0</situacaoGuia>
          <linhaDigitavel>85800000013003300162027010400000000000000000</linhaDigitavel>
          <codigoBarras>8580000001303300162027010400000000000000000</codigoBarras>
          <nossoNumero>000123456789</nossoNumero>
          <valorGNRE>1303.30</valorGNRE>
        </guia>
        <pdfGuias>JVBERi0xLjQK</pdfGuias></resultado>
      </TResultLote_GNRE>
    </soap:Body></soap:Envelope>
  `);
  assert.equal(ret402.situacaoProcessamento, '402');
  assert.equal(ret402.linhaDigitavel, '85800000013003300162027010400000000000000000');
  assert.equal(ret402.nossoNumero, '000123456789');
  assert.equal(ret402.pdfGuiasBase64, 'JVBERi0xLjQK');

  const ret403 = parsearRetornoResultadoLoteGnre(`
    <soap:Envelope><soap:Body>
      <TResultLote_GNRE>
        <situacaoProcess><codigo>403</codigo><descricao>Lote processado com pendência</descricao></situacaoProcess>
        <resultado><guia><situacaoGuia>1</situacaoGuia>
          <motivosRejeicao><motivo><codigo>702</codigo><descricao>CNPJ não autorizado para emissão</descricao></motivo></motivosRejeicao>
        </guia></resultado>
      </TResultLote_GNRE>
    </soap:Body></soap:Envelope>
  `);
  assert.equal(ret403.situacaoProcessamento, '403');
  assert.equal(ret403.rejeicoes.length, 1);
  assert.equal(ret403.rejeicoes[0].codigo, '702');

  // Cliente mTLS com transport mockável + limpeza de Buffer
  const pfxMock = Buffer.from('FAKE_PFX_BYTES');
  let urlCapturada = '';
  const respCfg = await consultarConfigUfGnre(
    { uf: 'PR', receita: '10009-9', ambiente: 'homologacao' },
    { pfxBuffer: pfxMock, passphrase: 'segredo-nao-logar' },
    {
      env: {},
      transport: async ({ url }) => {
        urlCapturada = url;
        return `<TConfigUf><situacaoConsulta><codigo>450</codigo><descricao>OK</descricao></situacaoConsulta></TConfigUf>`;
      },
    }
  );
  assert.equal(urlCapturada, GNRE_ENDPOINTS_ALLOWLIST.homologacao.configUf);
  assert.equal(respCfg.codigoSituacao, '450');
  assert.ok(pfxMock.every((b) => b === 0), 'Buffer do certificado deve ser zerado no finally');

  await emitirLoteGnre(
    {
      ambiente: 'homologacao',
      ufFavorecida: 'PR',
      receita: '10009-9',
      cnpjObrigado: '80815574000157',
      razaoSocial: 'ALESSI',
      numeroDocumento: '938571',
      periodoReferencia: '11/2026',
      dataVencimentoIso: '2027-01-04',
      valorPrincipal: 100,
    },
    { pfxBuffer: Buffer.from('MOCK2'), passphrase: 'x' },
    { env: {}, transport: async () => `<TRetLote_GNRE><situacaoRecepcao><codigo>100</codigo></situacaoRecepcao><recibo><numero>123</numero></recibo></TRetLote_GNRE>` }
  );
  await consultarResultadoLoteGnre(
    { ambiente: 'homologacao', numeroRecibo: '123' },
    { pfxBuffer: Buffer.from('MOCK3'), passphrase: 'x' },
    { env: {}, transport: async () => `<TResultLote_GNRE><situacaoProcess><codigo>401</codigo></situacaoProcess></TResultLote_GNRE>` }
  );

  // GET /api/gnre/status nunca expõe segredos
  const resStatus = await getGnreStatus();
  assert.equal(resStatus.status, 200);
  assert.equal(resStatus.headers.get('cache-control'), 'no-store');
  const jsonStatus = await resStatus.json();
  assert.equal(typeof jsonStatus.certificadoEnvConfigurado, 'boolean');
  assert.equal(typeof jsonStatus.producaoHabilitada, 'boolean');
  assert.equal('passphrase' in jsonStatus, false);
  assert.equal('pfxPath' in jsonStatus, false);

  // POST /api/gnre/emitir -> bloqueio 422 CNPJ divergente não confirmado
  const reqDiv = new Request('http://localhost/api/gnre/emitir', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.9.1' },
    body: JSON.stringify({
      ambiente: 'homologacao',
      receita: '10009-9',
      cnpjObrigado: '80815574000157',
      divergenciaCnpj: true,
      confirmouCnpjDivergente: false,
      razaoSocial: 'ALESSI',
      numeroDocumento: '938571',
      periodoReferencia: '11/2026',
      dataVencimentoIso: '2027-01-04',
      valorPrincipal: 100,
    }),
  });
  const resDiv = await postGnreEmitir(reqDiv);
  assert.equal(resDiv.status, 422);

  // POST /api/gnre/emitir -> bloqueio 403 Produção sem flag ENABLE_GNRE_PRODUCAO=true
  const reqProd = new Request('http://localhost/api/gnre/emitir', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.9.2' },
    body: JSON.stringify({
      ambiente: 'producao',
      receita: '10009-9',
      cnpjObrigado: '80815574000157',
      divergenciaCnpj: false,
      confirmouCnpjDivergente: true,
      razaoSocial: 'ALESSI',
      numeroDocumento: '938571',
      periodoReferencia: '11/2026',
      dataVencimentoIso: '2027-01-04',
      valorPrincipal: 100,
    }),
  });
  const resProd = await postGnreEmitir(reqProd);
  assert.equal(resProd.status, 403);
});

test('GNRE-3: UI JSDOM sub-abas GR-PR/GNRE, limites de linhas, DEP-1, 0 Tailwind e arrecadacao-pr.json intacto', async () => {
  const drawerSrc = await fs.readFile(path.join(ROOT, 'components/auditoria/GuiaRecolhimentoPrDrawer.tsx'), 'utf8');
  const panelSrc = await fs.readFile(path.join(ROOT, 'components/auditoria/GuiaGnreWebservicePanel.tsx'), 'utf8');
  const builderSrc = await fs.readFile(path.join(ROOT, 'lib/fiscal/gnre-xml-builder.ts'), 'utf8');
  const munSrc = await fs.readFile(path.join(ROOT, 'lib/fiscal/municipios-pr.ts'), 'utf8');

  const drawerLines = drawerSrc.split(/\r?\n/).length;
  const panelLines = panelSrc.split(/\r?\n/).length;
  assert.ok(drawerLines <= 350, `GuiaRecolhimentoPrDrawer.tsx <= 350 linhas (atual: ${drawerLines})`);
  assert.ok(panelLines <= 300, `GuiaGnreWebservicePanel.tsx <= 300 linhas (atual: ${panelLines})`);

  for (const [nome, src] of [
    ['GuiaRecolhimentoPrDrawer.tsx', drawerSrc],
    ['GuiaGnreWebservicePanel.tsx', panelSrc],
    ['gnre-xml-builder.ts', builderSrc],
    ['municipios-pr.ts', munSrc],
  ]) {
    assert.equal(/from\s+['"]node:/.test(src), false, `DEP-1 violado em ${nome}`);
  }
  const twRe = /\b(bg-(slate|gray|zinc|red|emerald|amber|blue)-\d+|text-(slate|gray|zinc|red|emerald|amber|blue)-\d+|min-h-\[|px-\d+|py-\d+)\b/;
  assert.equal(twRe.test(drawerSrc), false, 'Drawer sem Tailwind');
  assert.equal(twRe.test(panelSrc), false, 'Panel GNRE sem Tailwind');

  const arrecRaw = await fs.readFile(path.join(ROOT, 'rules/arrecadacao-pr.json'), 'utf8');
  assert.equal(arrecRaw.includes('1015'), false);

  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3091/',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevFetch = globalThis.fetch;
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const keys = ['HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'Node', 'Text'];
  const prevGlobals = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const origConsoleError = console.error;
  const actWarnings = [];

  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const k of keys) { if (dom.window[k]) globalThis[k] = dom.window[k]; }
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/gnre/status')) {
      return new Response(
        JSON.stringify({ certificadoEnvConfigurado: false, producaoHabilitada: false, ambientePadrao: 'homologacao' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ erro: 'mock' }), { status: 400 });
  };
  console.error = (...args) => {
    const msg = args.map((a) => String(a)).join(' ');
    if (/act\(/i.test(msg)) actWarnings.push(msg);
    else origConsoleError(...args);
  };

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const GuiaRecolhimentoPrDrawer = (await import('../components/auditoria/GuiaRecolhimentoPrDrawer.tsx')).default;
    const demoDiv = montarDemoTeste('11222333000181');
    assert.ok(demoDiv.guiasAPagar.length > 0, `Esperado >= 1 guia, got ${demoDiv.guiasAPagar.length} (veredito=${demoDiv.vereditoConsolidado}, pend=${demoDiv.itensPendentes.length})`);
    const guia = demoDiv.guiasAPagar[0];
    const root = createRoot(dom.window.document.getElementById('root'));

    await act(async () => {
      root.render(
        React.createElement(GuiaRecolhimentoPrDrawer, {
          aberto: true,
          onFechar: () => {},
          guia,
          demonstrativo: demoDiv,
          dataEntradaFisicaPR: '2026-11-28',
          dataReferenciaHoje: '2026-12-30',
        })
      );
    });

    const tablist = dom.window.document.querySelector('[role="tablist"]');
    assert.ok(tablist, 'Drawer deve possuir role="tablist" com 2 sub-abas');
    const tabGnre = dom.window.document.querySelector('[data-testid="grpr-tab-gnre"]');
    assert.ok(tabGnre);

    await act(async () => { tabGnre.click(); });
    const panelGnre = dom.window.document.querySelector('[data-testid="gnre-ws-panel"]');
    assert.ok(panelGnre, 'Painel GNRE WebService deve renderizar ao trocar de aba');
    assert.ok(dom.window.document.querySelector('[data-testid="gnre-input-pfx"]'), 'Upload efêmero .pfx deve aparecer sem cert no servidor');
    const btnEmitir = dom.window.document.querySelector('[data-testid="gnre-btn-emitir"]');
    assert.ok(btnEmitir && btnEmitir.disabled, 'Emitir GNRE deve ficar disabled com CNPJ divergente não confirmado');
    assert.match(panelGnre.textContent, /não aceita PIX/i);

    await act(async () => { root.unmount(); });
    assert.equal(actWarnings.length, 0, `Esperado 0 avisos act(...), recebido: ${actWarnings.join(' | ')}`);
  } finally {
    console.error = origConsoleError;
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.fetch = prevFetch;
    for (const k of keys) globalThis[k] = prevGlobals[k];
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
});
