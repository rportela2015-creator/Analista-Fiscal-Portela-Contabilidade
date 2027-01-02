/**
 * Suíte Etapa 3 — Exportadores, Trava de CNPJ, Paridade de Metadados XML,
 * Operações Casadas (EANs repetidos venda + bonificação), UI/A11y JSDOM e DEP-1.
 *
 * 100% determinística, offline, zero Ollama/LLM, zero violações DEP-1/DEP-6.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { JSDOM } from 'jsdom';

import { extrairDadosXmlNfe } from '../lib/extrator-nfe.ts';
import { formatarStatusReformaSaneamento } from '../lib/fiscal/saneamento-ncm.ts';
import { resolverAliquotasVigentesDePara } from '../lib/fiscal/de-para/aliquotas-vigentes.ts';
import {
  detectarAlertasOperacionaisInfCpl,
  detectarOperacaoCasadaNotas,
} from '../lib/fiscal/operacao-casada-custos.ts';
import {
  auditarDifalCompletoEntradaPR,
} from '../lib/fiscal/difal-pr.ts';
import { calcularCustoItemCPC16 } from '../lib/custos.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';
import { POST as postAuditoriaRelatorio } from '../app/api/auditoria-relatorio/route.ts';
import { POST as postParametrizacaoRelatorio } from '../app/api/parametrizacao-relatorio/route.ts';
import { resetRateLimitStore } from '../lib/rate-limit.ts';
import { resetRtcModeCacheForTests } from '../lib/integracoes/rfb-health.ts';
import {
  detectarDivergenciaCnpjDestinatario,
  montarPayloadRelatorioAuditoria,
} from '../components/AuditoriaEntrada.tsx';
import AuditoriaEntrada from '../components/AuditoriaEntrada.tsx';

const ROOT = process.cwd();

function montarXmlNfe(opts = {}) {
  const ufEmit = opts.ufEmit || 'SP';
  const ufRetirada = opts.ufRetirada;
  const cBenef = opts.cBenef || 'SP099090';
  const cEAN = opts.cEAN || '7896451849892';
  const infCpl = opts.infCpl || 'COLETAR PRODUTOS COM DEFEITOS NA PROXIMA VISITA';
  const infAdFisco =
    opts.infAdFisco ||
    'PROC. 00.12060-70.2005.8.26.0053 TRANSITO JULGADO EM 10/06/2008 - 5 VFP-SP';
  const retiradaXml = ufRetirada
    ? `<retirada><CNPJ>61413282000143</CNPJ><xNome>CD RETIRADA</xNome><xLgr>RUA X</xLgr><nro>1</nro><xBairro>CENTRO</xBairro><cMun>3550308</cMun><xMun>SAO PAULO</xMun><UF>${ufRetirada}</UF></retirada>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe35261061413282000143550010030998661000000010" versao="4.00">
      <ide>
        <cUF>35</cUF><natOp>BONIFICACAO</natOp><mod>55</mod><serie>1</serie><nNF>3099866</nNF>
        <dhEmi>2026-10-15T11:00:00-03:00</dhEmi><tpNF>1</tpNF><idDest>2</idDest><finNFe>1</finNFe>
      </ide>
      <emit>
        <CNPJ>61413282000143</CNPJ><xNome>LORENZETTI S/A</xNome><CRT>3</CRT><IE>108203220110</IE>
        <enderEmit><UF>${ufEmit}</UF><xMun>SAO PAULO</xMun></enderEmit>
      </emit>
      <dest>
        <CNPJ>80815574000157</CNPJ><xNome>ALESSI MATERIAIS DE CONSTRUCAO LTDA</xNome><IE>2140106073</IE>
        <enderDest><UF>PR</UF><xMun>CASCAVEL</xMun></enderDest>
      </dest>
      ${retiradaXml}
      <det nItem="1">
        <prod>
          <cProd>3056F</cProd><cEAN>${cEAN}</cEAN><xProd>3056F RES LORENZETTI 220V</xProd>
          <NCM>85168010</NCM><CEST>1200200</CEST><cBenef>${cBenef}</cBenef>
          <CFOP>6910</CFOP><uCom>PC</uCom><qCom>8</qCom><vUnCom>30.00</vUnCom><vProd>240.00</vProd>
        </prod>
        <imposto>
          <ICMS><ICMS40><orig>0</orig><CST>41</CST></ICMS40></ICMS>
        </imposto>
      </det>
      <total><ICMSTot><vProd>240.00</vProd><vNF>240.00</vNF></ICMSTot></total>
      <infAdic>
        <infAdFisco>${infAdFisco}</infAdFisco>
        <infCpl>${infCpl}</infCpl>
      </infAdic>
    </infNFe>
  </NFe>
</nfeProc>`;
}

test('E3-1 Extrator XML extrai infAdFisco, retirada.UF (divergente vs igual), cBenef, cEAN e infCpl', async () => {
  const extIgual = await extrairDadosXmlNfe(
    montarXmlNfe({ ufEmit: 'SP', ufRetirada: 'SP' })
  );
  assert.ok(extIgual.infAdFisco?.includes('00.12060-70.2005.8.26.0053'));
  assert.ok(extIgual.infCpl?.includes('COLETAR PRODUTOS COM DEFEITOS'));
  assert.equal(extIgual.retirada?.uf, 'SP');
  assert.equal(extIgual.retirada?.divergenteEmitenteUf, false);
  assert.equal(extIgual.retirada?.alertaUfDivergente, undefined);
  assert.equal(extIgual.itens[0].cBenef, 'SP099090');
  assert.equal(extIgual.itens[0].cEAN, '7896451849892');

  const extDiv = await extrairDadosXmlNfe(
    montarXmlNfe({ ufEmit: 'SP', ufRetirada: 'MG' })
  );
  assert.equal(extDiv.retirada?.uf, 'MG');
  assert.equal(extDiv.retirada?.divergenteEmitenteUf, true);
  assert.ok(extDiv.retirada?.alertaUfDivergente?.includes('MG'));
  assert.ok(extDiv.retirada?.alertaUfDivergente?.includes('SP'));
});

test('E3-2 Guarda de CNPJ em /api/auditoria-relatorio (HTML/TXT/CSV/De-Para) e /api/parametrizacao-relatorio + anti-XSS/Formula Injection', async () => {
  resetRateLimitStore();
  resetRtcModeCacheForTests();

  const div = detectarDivergenciaCnpjDestinatario({
    empresaAtiva: { cnpj: '09421883000188', razaoSocial: 'EMPRESA ATIVA <script>alert(1)</script>' },
    destinatarioXml: { cnpj: '80815574000157', nome: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA' },
    regime: 'Simples Nacional',
  });
  assert.ok(div);
  assert.equal(div.cnpjDestinatarioXml, '80815574000157');
  assert.equal(div.cnpjEmpresaAtiva, '09421883000188');

  const payloadBase = {
    permitirSimulacaoHardcoded: true,
    regime: 'Simples Nacional',
    finalidade: 'Revenda/Comercialização',
    anoCalendario: 2026,
    dataFatoGerador: '2026-10-15',
    empresaAtiva: {
      cnpj: '09421883000188',
      razaoSocial: 'EMPRESA ATIVA <script>alert("xss")</script>',
      uf: 'PR',
      regime: 'simples',
    },
    nfe: {
      emitente: { xNome: 'LORENZETTI S/A', CNPJ: '61413282000143', enderEmit: { UF: 'SP' } },
      destinatario: {
        xNome: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA',
        CNPJ: '80815574000157',
        enderDest: { UF: 'PR' },
      },
    },
    infCpl: 'COLETAR PRODUTOS COM DEFEITOS',
    infAdFisco: 'PROC. 00.12060-70.2005.8.26.0053 TRANSITO JULGADO EM 10/06/2008 - 5 VFP-SP',
    retirada: { uf: 'MG', divergenteEmitenteUf: true, alertaUfDivergente: 'UF retirada MG diverge de SP' },
    parametrosEntradaPr: {
      crtDestinatario: 1,
      perfilContribuinte: 'simples_nacional',
      destinacaoPredominante: 'comercializacao',
      inscritoCadIcmsPr: true,
      incluirIbsCbsBcIcms: false,
      aplicarDiferimentoParcialArt16: false,
    },
    itens: [
      {
        cProd: '3056F',
        xProd: '=CMD|" /C calc"!A0 RESISTENCIA',
        ncm: '85168010',
        cest: '1200200',
        cBenef: 'SP099090',
        cfopEntrada: '2910',
        cstIcmsEntrada: '41',
        cstPisCofinsEntrada: '49',
        aliqIbsTransitorio: '0,1%',
        aliqCbsTransitorio: '0,9%',
        protocoloRevogado: 'Protocolo ICMS nº 95/2026',
        statusPrazo: 'EM_ABERTO',
      },
    ],
    itensDifalAntecipacao: [
      {
        nItem: 1,
        cProd: '3056F',
        xProd: '=CMD|" /C calc"!A0 RESISTENCIA',
        NCM: '85168010',
        CFOP: '6910',
        cfopEntrada: '2910',
        cstIcms: '41',
        statusSt: 'PENDENTE_CONFERENCIA_ANEXO_IX',
        valorRiscoStEstimado: 199.9,
        segmentosConflitantes: ['12', '21'],
        protocoloRevogado: 'Protocolo ICMS nº 95/2026',
        statusPrazo: 'EM_ABERTO',
        exigeRecolhimento: true,
        valorIcmsStEntrada: 533.48,
        valorTotalEstadual: 533.48,
        fundamento: 'RICMS/PR Anexo IX Art. 11',
      },
    ],
  };

  // HTML Executivo
  const rHtml = await postAuditoriaRelatorio(
    new Request('http://localhost:3000/api/auditoria-relatorio?format=html', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payloadBase, format: 'html' }),
    })
  );
  assert.equal(rHtml.status, 200);
  const html = await rHtml.text();
  assert.ok(html.includes('80815574000157'));
  assert.ok(html.includes('09421883000188'));
  assert.ok(html.includes('DIVERGÊNCIA DE CNPJ'));
  assert.ok(!html.includes('<script>alert("xss")</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  // SN 2026: 0% IBS / 0% CBS (LC 214/2025 Art. 348, III)
  assert.ok(html.includes('Art. 348, III'));
  assert.ok(!html.includes('<span class="tax-value">0,1%</span>'));
  assert.ok(!html.includes('<span class="tax-value">0,9%</span>'));
  // Consulta 48/2026 = NÃO em 2026
  assert.ok(html.includes('NÃO (Excluído)'));
  // Diagnósticos Etapa 1 & XML
  assert.ok(html.includes('Protocolo ICMS nº 95/2026'));
  assert.ok(html.includes('PENDENTE_CONFERENCIA_ANEXO_IX'));
  assert.ok(html.includes('199,90'));
  assert.ok(html.includes('SP099090'));
  assert.ok(html.includes('não vincula a SEFA/PR') || html.includes('NÃO vincula a SEFA/PR'));
  assert.ok(html.includes('coleta de produtos com defeito'));
  assert.ok(!html.includes('PR020216'));

  // TXT Executivo
  const rTxt = await postAuditoriaRelatorio(
    new Request('http://localhost:3000/api/auditoria-relatorio?format=txt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payloadBase, format: 'txt' }),
    })
  );
  assert.equal(rTxt.status, 200);
  const txt = await rTxt.text();
  assert.ok(txt.includes('[ALERTA DE DIVERGÊNCIA DE CNPJ]'));
  assert.ok(txt.includes('80815574000157') && txt.includes('09421883000188'));
  assert.ok(txt.includes('IBS 0% | CBS 0%'));
  assert.ok(txt.includes('Protocolo ICMS nº 95/2026'));
  assert.ok(txt.includes('SP099090'));
  assert.ok(!txt.includes('PR020216'));

  // CSV DIFAL (BOM + anti-Formula Injection + metadados)
  const rCsv = await postAuditoriaRelatorio(
    new Request('http://localhost:3000/api/auditoria-relatorio?format=csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payloadBase, format: 'csv' }),
    })
  );
  assert.equal(rCsv.status, 200);
  const csvBytes = new Uint8Array(await rCsv.arrayBuffer());
  assert.deepEqual(Array.from(csvBytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
  const csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvBytes);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=CMD"));
  assert.ok(csv.includes('Consulta 48/2026=INATIVA'));
  assert.ok(csv.includes('DIVERGENCIA_CNPJ: XML=80815574000157 != ATIVA=09421883000188'));
  assert.ok(csv.includes('PROTOCOLOS=Protocolo ICMS nº 95/2026'));
  assert.ok(csv.includes('CBENEF=SP099090'));

  // De-Para HTML via /api/auditoria-relatorio
  const rDpHtml = await postAuditoriaRelatorio(
    new Request('http://localhost:3000/api/auditoria-relatorio?format=de-para-html', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payloadBase, format: 'de-para-html' }),
    })
  );
  assert.equal(rDpHtml.status, 200);
  const dpHtml = await rDpHtml.text();
  assert.ok(dpHtml.includes('DIVERGÊNCIA DE CNPJ'));
  assert.ok(dpHtml.includes('80815574000157'));
  assert.ok(dpHtml.includes('Não (Excluído'));

  // /api/parametrizacao-relatorio com destinatarioXml != empresaAtiva
  const rParam = await postParametrizacaoRelatorio(
    new Request('http://localhost:3000/api/parametrizacao-relatorio?format=de-para-html', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        permitirSimulacaoHardcoded: true,
        format: 'de-para-html',
        payload: {
          contexto: {
            emitente: { nome: 'EMPRESA ATIVA', cnpj: '09421883000188', uf: 'PR', regime: 'simples' },
            destinatarioXml: { nome: 'ALESSI MATERIAIS DE CONSTRUCAO LTDA', cnpj: '80815574000157', uf: 'PR' },
            empresaAtiva: { razaoSocial: 'EMPRESA ATIVA', cnpj: '09421883000188', regime: 'simples' },
            operacao: { anoReforma: 2026, incluirIbsCbsBcIcms: false },
          },
          itens: [{ cProd: '3056F', xProd: 'RESISTENCIA', ncm: '85168010', cfop: '5405', csosn: '500' }],
        },
      }),
    })
  );
  assert.equal(rParam.status, 200);
  const paramHtml = await rParam.text();
  assert.ok(paramHtml.includes('80815574000157'));
  assert.ok(paramHtml.includes('DIVERGÊNCIA DE CNPJ'));
});

test('E3-3 Paridade Consulta SEFA/PR 48/2026 (2026=false, 2027=true), IBS/CBS SN 2026 e bloqueio 000001 (-100%)', () => {
  // 2026 padrão = false (Excluído), mantendo citação
  const a2026 = resolverAliquotasVigentesDePara({
    ncm: '85161000',
    cest: '1200200',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    regimeTributario: 'simples',
    dataFatoGerador: '2026-10-15',
    anoCalendario: 2026,
  });
  assert.equal(a2026.consultaSefaPr48_2026Aplicavel, false);
  assert.ok(a2026.observacaoConsultaSefaPr48_2026?.includes('Consulta SEFA/PR nº 48/2026'));

  // 2027 padrão = true (Incluso)
  const a2027 = resolverAliquotasVigentesDePara({
    ncm: '85161000',
    cest: '1200200',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    regimeTributario: 'real',
    dataFatoGerador: '2027-06-15',
    anoCalendario: 2027,
  });
  assert.equal(a2027.consultaSefaPr48_2026Aplicavel, true);
  assert.ok(a2027.observacaoConsultaSefaPr48_2026?.includes('ATIVA'));

  // formatarStatusReformaSaneamento jamais imprime (-100%) para 000001
  const st000001 = formatarStatusReformaSaneamento({ cClassTrib: '000001', reducaoIbsCbsPct: 100 });
  assert.equal(st000001.rotulo, '000001');
  assert.ok(!st000001.rotulo.includes('-100%'));
  const stReduzido = formatarStatusReformaSaneamento({ cClassTrib: '200003', reducaoIbsCbsPct: 100 });
  assert.equal(stReduzido.rotulo, '200003 (-100%)');

  // montarPayloadRelatorioAuditoria zera IBS/CBS para SN 2026
  const payloadSn = montarPayloadRelatorioAuditoria({
    auditResult: null,
    resultadoOrquestracao: null,
    extractedInvoice: {
      tipoDocumento: 'XML',
      identificacao: { numero: '1', dataEmissao: '2026-10-15T10:00:00-03:00' },
      emitente: { cnpj: '61413282000143', nome: 'LORENZETTI', uf: 'SP', crt: '3' },
      destinatario: { cnpj: '80815574000157', nome: 'ALESSI', uf: 'PR' },
      resumoFinanceiro: { vProdTotal: 100, vNF: 100 },
      totalItens: 1,
      itens: [
        {
          index: 1,
          cProd: 'X1',
          xProd: 'PROD',
          ncm: '85168010',
          ncmValidoSiscomex: true,
          cBenef: 'SP099090',
          cfop: '6101',
          uCom: 'PC',
          qCom: 1,
          vUnCom: 100,
          vProd: 100,
          sensivelParaAuditoria: false,
          tributos: { cstIcms: '00', pICMS: 12, vICMS: 12 },
        },
      ],
    },
    notaAuditadaSessao: null,
    apuracaoDifalNota: null,
    destinacaoPorItem: {},
    destinacaoPadrao: 'comercializacao',
    regime: 'Simples Nacional',
    finalidade: 'comercializacao',
    datasetSaneamento: null,
    format: 'html',
  });
  assert.equal(payloadSn.itens[0].aliqIbsTransitorio, '0%');
  assert.equal(payloadSn.itens[0].aliqCbsTransitorio, '0%');
  assert.equal(payloadSn.itens[0].cBenef, 'SP099090');
});

test('E3-4 Operação casada Lorenzetti 3099864 + 3099866 (EANs 7896451849892 e 7896451800404) e alertas infCpl/infAdFisco', () => {
  const res = detectarOperacaoCasadaNotas([
    {
      numero: '3099864',
      emitenteCnpj: '61413282000143',
      destinatarioCnpj: '80815574000157',
      itens: [
        { cProd: '3056F', cEAN: '7896451849892', xProd: '3056F RES', cfop: '6101', qCom: 32, vProd: 1192.46, vIcmsStEntrada: 213.87 },
        { cProd: '086', cEAN: '7896451800404', xProd: '086 DESVIADOR', cfop: '6101', qCom: 10, vProd: 145.97, vIcmsStEntrada: 26.71 },
      ],
    },
    {
      numero: '3099866',
      emitenteCnpj: '61413282000143',
      destinatarioCnpj: '80815574000157',
      itens: [
        { cProd: '3056F-B', cEAN: '7896451849892', xProd: '3056F RES BONIF', cfop: '6910', qCom: 8, vProd: 298.12, vIcmsStEntrada: 82.59 },
        { cProd: '086-B', cEAN: '7896451800404', xProd: '086 DESVIADOR BONIF', cfop: '6910', qCom: 10, vProd: 145.97, vIcmsStEntrada: 39.13 },
        { cProd: 'R1', cEAN: '7896451800001', xProd: 'RES EXCL 1', cfop: '6910', qCom: 5, vProd: 100, vIcmsStEntrada: 10 },
        { cProd: 'R2', cEAN: '7896451800002', xProd: 'RES EXCL 2', cfop: '6910', qCom: 5, vProd: 100, vIcmsStEntrada: 10 },
        { cProd: 'R3', cEAN: '7896451800003', xProd: 'RES EXCL 3', cfop: '6910', qCom: 5, vProd: 100, vIcmsStEntrada: 10 },
        { cProd: 'R4', cEAN: '7896451800004', xProd: 'RES EXCL 4', cfop: '6910', qCom: 5, vProd: 100, vIcmsStEntrada: 10 },
        { cProd: 'R5', cEAN: '7896451800005', xProd: 'RES EXCL 5', cfop: '6910', qCom: 5, vProd: 100, vIcmsStEntrada: 10 },
      ],
    },
  ]);

  assert.equal(res.possuiOperacaoCasada, true);
  assert.equal(res.eansCombinados.length, 2);
  const eanRes = res.eansCombinados.find((e) => e.cEAN === '7896451849892');
  const eanDesv = res.eansCombinados.find((e) => e.cEAN === '7896451800404');
  assert.equal(eanRes.quantidadeCombinada, 40);
  assert.equal(eanRes.custoUnitarioVendaIsoladaComSt, 43.95);
  assert.equal(eanRes.custoMedioCombinadoComSt, 37.22);
  assert.equal(eanDesv.quantidadeCombinada, 20);
  assert.equal(eanDesv.custoUnitarioVendaIsoladaComSt, 17.27);
  assert.equal(eanDesv.custoMedioCombinadoComSt, 10.59);
  assert.equal(res.itensExclusivosBonificacao.length, 5);
  assert.ok(res.itensExclusivosBonificacao.every((i) => i.recomendacaoPrecificacao.includes('custo de reposição')));

  const alertas = detectarAlertasOperacionaisInfCpl(
    'COLETAR PRODUTOS COM DEFEITOS - TROCA',
    'PROC. 00.12060-70.2005.8.26.0053 TRANSITO JULGADO EM 10/06/2008 - 5 VFP-SP',
    { ufEmitente: 'SP', ufDestino: 'PR', temStEntradaPr: true }
  );
  assert.ok(alertas.some((a) => a.codigo === 'INFCPL_COLETA_DEFEITOS'));
  assert.ok(alertas.some((a) => a.codigo === 'INFADFISCO_DECISAO_JUDICIAL_OUTRA_UF' && /SEFA\/PR/.test(a.detalhe)));
});

test('E3-5 Montagem JSDOM AuditoriaEntrada (0 act warnings) e fronteira DEP-1 nos arquivos Etapa 3', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const warnings = [];
  const origError = console.error;
  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (msg.includes('act(')) warnings.push(msg);
  };
  try {
    const root = createRoot(dom.window.document.getElementById('root'));
    await act(async () => {
      root.render(React.createElement(AuditoriaEntrada));
    });
    await act(async () => {
      root.unmount();
    });
    assert.equal(warnings.length, 0, `Avisos act(...) inesperados: ${warnings.join('\n')}`);
  } finally {
    console.error = origError;
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
  }

  for (const rel of [
    'lib/fiscal/operacao-casada-custos.ts',
    'lib/fiscal/saneamento-ncm.ts',
    'lib/fiscal/de-para/aliquotas-vigentes.ts',
    'lib/types/de-para-fiscal.ts',
    'components/AuditoriaEntrada.tsx',
    'components/relatorios/PainelDeParaFiscal.tsx',
  ]) {
    const src = await fs.readFile(path.join(ROOT, rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src) && !/require\s*\(\s*['"]node:/.test(src), `Violação DEP-1 em ${rel}`);
  }
});

test('E3-6 Regressões @code-reviewer (ReDoS O(n), simples_nacional 2026, Híbrido acentuado, -SP e HTML PENDENTE)', () => {
  // Crítico #1: zero backtracking quadrático em infCpl longo
  const t0 = Date.now();
  detectarAlertasOperacionaisInfCpl('COLETA' + 'A'.repeat(25000));
  assert.ok(Date.now() - t0 < 100, 'Regex de infCpl não pode sofrer ReDoS');

  // Crítico #2: 'Simples Nacional' em 2026 zera IBS/CBS (Art. 348, III LC 214/2025)
  const sn2026 = resolverAliquotasVigentesDePara({
    ncm: '85161000',
    cest: '1200200',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    regimeTributario: 'Simples Nacional',
    dataFatoGerador: '2026-10-15',
    anoCalendario: 2026,
  });
  assert.equal(sn2026.reformaTributaria.aliqCbsPct, 0);
  assert.equal(sn2026.reformaTributaria.aliqIbsPct, 0);

  // Médio #4: 'Simples Nacional - Híbrido' com acento NÃO zera IBS/CBS em 2026
  const payloadHib = montarPayloadRelatorioAuditoria({
    auditResult: null,
    resultadoOrquestracao: null,
    extractedInvoice: {
      tipoDocumento: 'XML',
      identificacao: { numero: '2', dataEmissao: '2026-10-15T10:00:00-03:00' },
      emitente: { cnpj: '61413282000143', nome: 'EMIT', uf: 'SP', crt: '3' },
      destinatario: { cnpj: '80815574000157', nome: 'DEST', uf: 'PR' },
      resumoFinanceiro: { vProdTotal: 100, vNF: 100 },
      totalItens: 1,
      itens: [
        {
          index: 1,
          cProd: 'H1',
          xProd: 'PROD HIB',
          ncm: '85168010',
          ncmValidoSiscomex: true,
          cfop: '6101',
          uCom: 'PC',
          qCom: 1,
          vUnCom: 100,
          vProd: 100,
          sensivelParaAuditoria: false,
          tributos: { cstIcms: '00', pICMS: 12, vICMS: 12 },
        },
      ],
    },
    notaAuditadaSessao: null,
    apuracaoDifalNota: null,
    destinacaoPorItem: {},
    destinacaoPadrao: 'comercializacao',
    regime: 'Simples Nacional - Híbrido',
    finalidade: 'comercializacao',
    datasetSaneamento: null,
    format: 'html',
  });
  assert.equal(payloadHib.itens[0].aliqIbsTransitorio, '0,1%');
  assert.equal(payloadHib.itens[0].aliqCbsTransitorio, '0,9%');

  // Médio #7: '-SP' solto em nota de MG não atribui falsamente a SP
  const alMg = detectarAlertasOperacionaisInfCpl(
    undefined,
    'PROC. 12345 LIMINAR RUA X - SP',
    { ufEmitente: 'MG', ufDestino: 'PR', temStEntradaPr: true }
  );
  assert.ok(alMg[0].detalhe.includes('MG') && !alMg[0].detalhe.includes('remetente em SP'));
});
