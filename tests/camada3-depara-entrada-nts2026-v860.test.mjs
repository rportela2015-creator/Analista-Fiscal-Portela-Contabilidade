import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { loadReforma } from '../lib/data.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';

import {
  normalizarDestinacaoParaCfopEntrada,
  inferirNaturezaEntradaPorCfopEmitente,
  resolverCfopEntradaEscrituracao,
} from '../lib/cfop-resolver.ts';
import { resolverSentidoDocumento } from '../lib/fiscal/sentido-documento.ts';
import {
  avaliarDesconformidadeDePara,
  avaliarDispensaCnpjUnicoAto8,
} from '../lib/fiscal/de-para/regras-desconformidade.ts';
import {
  construirItemFiscalAuditado,
  resolverContextoEmpresaNaData,
} from '../lib/types/item-fiscal-auditado.ts';
import { extrairDadosXmlNfe } from '../lib/extrator-nfe.ts';
import { extrairDadosXmlCte } from '../lib/fiscal/extrator-cte.ts';
import { extrairNfseNacionalXml } from '../lib/extrator-nfse.ts';
import {
  auditarNfseNacional,
  resolverMarcoObrigatoriedadeNfseAto7,
} from '../lib/fiscal/auditoria-nfse.ts';
import { classificarCreditosItemEntrada } from '../lib/fiscal/credito-tributario.ts';
import { apurarDifalEntradaPR } from '../lib/engine/difal-pr.ts';
import { gerarLinhasCsvPrecificacaoLote } from '../components/Precificar.tsx';
import { montarPayloadRelatorioAuditoria } from '../components/AuditoriaEntrada.tsx';

globalThis.fetch = async (u) => {
  const rel = String(u).split('?v=')[0].replace(/^\//, '');
  try {
    const t = await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};

const marco = await loadMarcoLegal();
const reforma = await loadReforma();

function criarEmpresaFixture(regimeTributario, cnaePrincipal = '4711302') {
  return {
    id: `emp-${regimeTributario}-${cnaePrincipal}`,
    escritorioId: 'esc-1',
    cnpj: '12345678000195',
    razaoSocial: `Empresa ${regimeTributario}`,
    uf: 'PR',
    inscricaoEstadual: '9012345678',
    ativo: true,
    cnaePrincipal,
    criadoEm: '2026-01-01T00:00:00Z',
    atualizadoEm: '2026-01-01T00:00:00Z',
    perfis: [
      {
        id: 'perf-1',
        empresaId: `emp-${regimeTributario}-${cnaePrincipal}`,
        escritorioId: 'esc-1',
        regimeTributario,
        vigenciaInicio: '2026-01-01',
        vigenciaFim: null,
        aliquotasEfetivas: {},
        simplesOptanteHibrido2027: regimeTributario === 'SIMPLES_HIBRIDO',
        beneficiosParana: { diferimentoParcialArt28: false, optanteRotSt: false, reducoesBcAtivas: [] },
        reformaTributaria: { optanteSplitPayment2026: false, creditoPresumidoIbsCbs: false },
        criadoEm: '2026-01-01T00:00:00Z',
        atualizadoEm: '2026-01-01T00:00:00Z',
      },
    ],
  };
}

function criarCtx(regimeTributario, dataEmissao = '2026-06-15T09:00:00-03:00', cnae = '4711302') {
  return resolverContextoEmpresaNaData({
    empresaAtiva: criarEmpresaFixture(regimeTributario, cnae),
    dataEmissao,
  });
}

// ════════════════════════════════════════════════════════════════════════════
// A3-1: REVERSÃO 2026 SIMPLES HÍBRIDO + CRÍTICA 2 (A0-07) DE-PARA ENTRADA
// ════════════════════════════════════════════════════════════════════════════

test('A3-1.1: Tarefa 0 — Neutralidade 2026 uniforme inclusive para SIMPLES_HIBRIDO (início 01/01/2027)', () => {
  const itemXml = {
    index: 1,
    cProd: 'HIB-01',
    xProd: 'Insumo Tributado IBS/CBS',
    ncm: '84713012',
    cfop: '5101',
    uCom: 'UN',
    qCom: 1,
    vUnCom: 1000,
    vProd: 1000,
    crtEmitente: '3',
    tributos: {
      cstIcms: '00',
      vICMS: 180,
      vIBS: 10,
      vCBS: 9,
    },
    ncmValidoSiscomex: true,
    sensivelParaAuditoria: false,
  };

  const aud2026 = construirItemFiscalAuditado({
    item: itemXml,
    documento: { dhEmi: '2026-06-15T10:00:00-03:00', ufOrigem: 'PR', ufDestino: 'PR', emitCrt: '3' },
    contextoEmpresa: criarCtx('SIMPLES_HIBRIDO', '2026-06-15T10:00:00-03:00'),
    destinacao: 'insumo_industrial',
  });

  assert.equal(aud2026.custoCpc16.creditosRecuperaveis.ibs, 0, 'Em 2026 o crédito de IBS deve permanecer zero');
  assert.equal(aud2026.custoCpc16.creditosRecuperaveis.cbs, 0, 'Em 2026 o crédito de CBS deve permanecer zero');
  assert.equal(aud2026.custoCpc16.tributosNaoRecuperaveis.ibsCbsNaoRecuperavel, 0, 'Neutralidade 2026 (OT CFC 01/2026)');

  const aud2027 = construirItemFiscalAuditado({
    item: itemXml,
    documento: { dhEmi: '2027-02-01T10:00:00-03:00', ufOrigem: 'PR', ufDestino: 'PR', emitCrt: '3' },
    contextoEmpresa: criarCtx('SIMPLES_HIBRIDO', '2027-02-01T10:00:00-03:00'),
    destinacao: 'insumo_industrial',
  });

  assert.equal(aud2027.custoCpc16.creditosRecuperaveis.ibs, 10, 'Em 2027+ Simples Híbrido apropria IBS normalmente');
  assert.equal(aud2027.custoCpc16.creditosRecuperaveis.cbs, 9, 'Em 2027+ Simples Híbrido apropria CBS normalmente');
});

test('A3-1.2: Matriz determinística completa de 7 naturezas/destinações de CFOP de entrada e precedência sobre valor estático', () => {
  assert.equal(normalizarDestinacaoParaCfopEntrada('Uso/Consumo'), 'uso_consumo');
  assert.equal(normalizarDestinacaoParaCfopEntrada('Ativo Imobilizado'), 'ativo_imobilizado');
  assert.equal(normalizarDestinacaoParaCfopEntrada('Industrialização'), 'industrializacao');
  assert.equal(normalizarDestinacaoParaCfopEntrada('Revenda / Comercialização'), undefined);
  assert.equal(normalizarDestinacaoParaCfopEntrada('Comercialização'), 'revenda');
  assert.equal(inferirNaturezaEntradaPorCfopEmitente('5910'), 'bonificacao');
  assert.equal(inferirNaturezaEntradaPorCfopEmitente('6152'), 'transferencia');
  assert.equal(inferirNaturezaEntradaPorCfopEmitente('5202'), 'devolucao_venda');

  // 1. Revenda (normal e ST, interna e interestadual)
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5102', destinacao: 'Revenda' }), '1102');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6102', destinacao: 'Revenda' }), '2102');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5401', destinacao: 'Revenda' }), '1403');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6401', destinacao: 'Revenda' }), '2403');

  // 2. Industrialização
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5102', destinacao: 'Industrialização' }), '1101');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6102', destinacao: 'Industrialização' }), '2101');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5401', destinacao: 'Industrialização' }), '1401');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6401', destinacao: 'Industrialização' }), '2401');

  // 3. Uso/Consumo
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5102', destinacao: 'Uso/Consumo' }), '1556');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6102', destinacao: 'Uso/Consumo' }), '2556');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5401', destinacao: 'Uso/Consumo' }), '1407');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6401', destinacao: 'Uso/Consumo' }), '2407');

  // 4. Ativo Imobilizado
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5102', destinacao: 'Ativo Imobilizado' }), '1551');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6102', destinacao: 'Ativo Imobilizado' }), '2551');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5401', destinacao: 'Ativo Imobilizado' }), '1406');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6401', destinacao: 'Ativo Imobilizado' }), '2406');

  // 5. Bonificação / Doação / Brinde
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5910', destinacao: 'Revenda' }), '1910');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6910', destinacao: 'Uso/Consumo' }), '2910');

  // 6. Transferência (LC 204/2023)
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5152', destinacao: 'Revenda' }), '1152');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6152', destinacao: 'Revenda' }), '2152');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5152', destinacao: 'Industrialização' }), '1151');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6152', destinacao: 'Industrialização' }), '2151');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5152', destinacao: 'Uso/Consumo' }), '1557');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6152', destinacao: 'Uso/Consumo' }), '2557');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5152', destinacao: 'Ativo Imobilizado' }), '1552');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6152', destinacao: 'Ativo Imobilizado' }), '2552');

  // 7. Devolução de venda
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5202', destinacao: 'Revenda' }), '1202');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6202', destinacao: 'Revenda' }), '2202');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5201', destinacao: 'Industrialização' }), '1201');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6201', destinacao: 'Industrialização' }), '2201');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '5411', destinacao: 'Revenda' }), '1411');
  assert.equal(resolverCfopEntradaEscrituracao({ cfopEmitente: '6411', destinacao: 'Revenda' }), '2411');

  // Precedência invertida em construirItemFiscalAuditado (valor recalculado vence cfopEntradaMapeado estático)
  const audUso = construirItemFiscalAuditado({
    item: {
      index: 1,
      cProd: 'USO-01',
      xProd: 'Material de Escritório',
      ncm: '48201000',
      cfop: '5102',
      cfopEntradaMapeado: '1102',
      uCom: 'UN',
      qCom: 10,
      vUnCom: 25,
      vProd: 250,
      tributos: { cstIcms: '00', vICMS: 45 },
      ncmValidoSiscomex: true,
      sensivelParaAuditoria: false,
    },
    documento: { ufOrigem: 'PR', ufDestino: 'PR', emitCrt: '3' },
    contextoEmpresa: criarCtx('LUCRO_REAL'),
    destinacao: 'Uso/Consumo',
  });
  assert.equal(audUso.cfopEntrada, '1556', 'CFOP recalculado para Uso/Consumo deve prevalecer sobre 1102 estático');

  const audAtivo = construirItemFiscalAuditado({
    item: {
      index: 2,
      cProd: 'ATV-01',
      xProd: 'Servidor Rack',
      ncm: '84715010',
      cfop: '6102',
      cfopEntradaMapeado: '2102',
      uCom: 'UN',
      qCom: 1,
      vUnCom: 5000,
      vProd: 5000,
      tributos: { cstIcms: '00', vICMS: 600 },
      ncmValidoSiscomex: true,
      sensivelParaAuditoria: false,
    },
    documento: { ufOrigem: 'SP', ufDestino: 'PR', emitCrt: '3' },
    contextoEmpresa: criarCtx('LUCRO_REAL'),
    destinacao: 'Ativo Imobilizado',
  });
  assert.equal(audAtivo.cfopEntrada, '2551', 'CFOP recalculado para Ativo Imobilizado deve prevalecer sobre 2102 estático');
});

test('A3-1.3: Sentido tpNF="0" (entrada própria) e fim do falso BLOQUEANTE SN x Normal na entrada', () => {
  const sentidoTpNf0 = resolverSentidoDocumento({
    cnpjEmitente: '12.345.678/0001-95',
    cnpjDestinatario: '98.765.432/0001-10',
    cnpjEmpresaAtiva: '12345678000195',
    tpNF: '0',
  });
  assert.equal(sentidoTpNf0.sentido, 'ENTRADA_TERCEIRO');
  assert.equal(sentidoTpNf0.geraParametrizacaoSaida, true);

  // Adquirente Lucro Real recebendo NF-e de fornecedor Simples Nacional (CRT 1, CSOSN 102)
  const diagSnParaLr = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    sentidoDocumento: 'ENTRADA_TERCEIRO',
    crtEmitente: '1',
    codigoProduto: 'P-SN-102',
    descricaoProduto: 'Mercadoria Nacional',
    ncmAtual: '84713012',
    ncmEscrituradoEntrada: '84713012',
    ncmRecomendado: '84713012',
    ncmValidoSiscomex: true,
    regimeTributario: 'lucro_real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    cfopAtual: '1102',
    cstOuCsosnAtual: '102',
    cClassTrib: '000001',
    cstIbsCbs: '000',
  });
  assert.equal(
    diagSnParaLr.ocorrencias.some((o) => o.codigo === 'INCOMPATIBILIDADE_CST_CSOSN_REGIME'),
    false,
    'Entrada XML de fornecedor SN (CRT 1 + CSOSN 102) para adquirente LR não pode gerar falso BLOQUEANTE'
  );

  // Adquirente Simples Nacional recebendo NF-e de fornecedor Regime Normal (CRT 3, CST 00)
  const diagNormalParaSn = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    sentidoDocumento: 'ENTRADA_TERCEIRO',
    crtEmitente: '3',
    codigoProduto: 'P-LR-00',
    descricaoProduto: 'Mercadoria Nacional',
    ncmAtual: '84713012',
    ncmEscrituradoEntrada: '84713012',
    ncmRecomendado: '84713012',
    ncmValidoSiscomex: true,
    regimeTributario: 'simples',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    cfopAtual: '1102',
    cstOuCsosnAtual: '00',
    cClassTrib: '000001',
    cstIbsCbs: '000',
  });
  assert.equal(
    diagNormalParaSn.ocorrencias.some((o) => o.codigo === 'INCOMPATIBILIDADE_CST_CSOSN_REGIME'),
    false,
    'Entrada XML de fornecedor Normal (CRT 3 + CST 00) para adquirente SN não pode gerar falso BLOQUEANTE'
  );

  // Erro real do emitente: CRT 1 usando CST de 2 dígitos (00) na entrada -> BLOQUEANTE mantido
  const diagErroEmitente = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    sentidoDocumento: 'ENTRADA_TERCEIRO',
    crtEmitente: '1',
    codigoProduto: 'P-ERR-01',
    descricaoProduto: 'Mercadoria Nacional',
    ncmAtual: '84713012',
    ncmEscrituradoEntrada: '84713012',
    ncmRecomendado: '84713012',
    ncmValidoSiscomex: true,
    regimeTributario: 'lucro_real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    cfopAtual: '1102',
    cstOuCsosnAtual: '00',
  });
  assert.equal(
    diagErroEmitente.ocorrencias.some(
      (o) => o.codigo === 'INCOMPATIBILIDADE_CST_CSOSN_REGIME' && o.severidade === 'BLOQUEANTE'
    ),
    true,
    'Emitente CRT 1 emitindo com CST de 2 dígitos (00) deve acusar BLOQUEANTE real'
  );
});

// ════════════════════════════════════════════════════════════════════════════
// A3-2: NTs ATC Nº 13/2026 + DECRETO 13.194/2026 + ATOS CONJUNTOS 7 E 8 + RSF 13/12
// ════════════════════════════════════════════════════════════════════════════

test('A3-2.1: NF-e XML NTs 2026.008 v1.02, 2026.006 v1.02 e 2026.005 v1.01 + propagação para ItemFiscalAuditado', () => {
  const xmlNfe = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe41270212345678000195550010000012341000012345" versao="4.00">
      <ide>
        <cUF>41</cUF>
        <nNF>1234</nNF>
        <serie>1</serie>
        <dhEmi>2027-02-15T10:00:00-03:00</dhEmi>
        <tpNF>1</tpNF>
        <mod>55</mod>
        <natOp>VENDA MERCADORIA</natOp>
      </ide>
      <emit>
        <CNPJ>11222333000181</CNPJ>
        <xNome>Fornecedor SN Hibrido Ltda</xNome>
        <enderEmit><UF>PR</UF></enderEmit>
        <CRT>1</CRT>
        <regApIBSCBSSN>1</regApIBSCBSSN>
      </emit>
      <dest>
        <CNPJ>12345678000195</CNPJ>
        <xNome>Adquirente LR PR</xNome>
        <enderDest><UF>PR</UF></enderDest>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>NT-2026</cProd>
          <xProd>Equipamento Teste NTs 2026</xProd>
          <NCM>84713012</NCM>
          <CFOP>5101</CFOP>
          <uCom>UN</uCom>
          <qCom>2.0000</qCom>
          <vUnCom>500.00</vUnCom>
          <vProd>1000.00</vProd>
          <vUnComLiq>475.00</vUnComLiq>
          <vProdLiq>950.00</vProdLiq>
          <nFCI>123e4567-e89b-12d3-a456-426614174000</nFCI>
          <cAtivSN>4711302</cAtivSN>
        </prod>
        <imposto>
          <ICMS>
            <ICMSSN101>
              <orig>3</orig>
              <CSOSN>101</CSOSN>
              <pCredSN>3.50</pCredSN>
              <vCredICMSSN>35.00</vCredICMSSN>
            </ICMSSN101>
          </ICMS>
          <ICMSPrevistoPagAnt>
            <vICMSPrevisto>42.50</vICMSPrevisto>
          </ICMSPrevistoPagAnt>
          <IBSCBS>
            <CST>000</CST>
            <cClassTrib>000001</cClassTrib>
            <gIBSCBS>
              <vBC>950.00</vBC>
              <gIBSUF><pIBSUF>0.10</pIBSUF><vIBSUF>9.50</vIBSUF></gIBSUF>
              <gCBS><pCBS>0.90</pCBS><vCBS>8.55</vCBS></gCBS>
            </gIBSCBS>
            <gTribSN>
              <vIBSSN>9.50</vIBSSN>
              <vCBSSN>8.55</vCBSSN>
            </gTribSN>
          </IBSCBS>
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vProd>1000.00</vProd>
          <vProdLiqTot>950.00</vProdLiqTot>
          <vNF>1000.00</vNF>
        </ICMSTot>
        <ICMSPrevistoPagAntTot>
          <vICMSPrevisto>42.50</vICMSPrevisto>
        </ICMSPrevistoPagAntTot>
      </total>
      <pag>
        <detPag>
          <tPag>17</tPag>
          <vPag>1000.00</vPag>
          <gPgtoVinc>
            <gPgto idTransacao="PIX-SPLIT-2027-001" nPag="1">
              <tpMeioPgto>17</tpMeioPgto>
              <vVinc>1000.00</vVinc>
              <indSplitPayment>1</indSplitPayment>
            </gPgto>
          </gPgtoVinc>
        </detPag>
      </pag>
    </infNFe>
  </NFe>
  <protNFe versao="4.00">
    <infProt>
      <cStat>100</cStat>
      <chNFe>41270212345678000195550010000012341000012345</chNFe>
      <nProt>141270000000001</nProt>
    </infProt>
  </protNFe>
</nfeProc>`;

  const ext = extrairDadosXmlNfe(xmlNfe, { finalidade: 'insumo_industrial' });
  assert.equal(ext.emitente.regimeIbsCbsSimples, 'SIMPLES_HIBRIDO');
  assert.equal(ext.resumoFinanceiro.vProdLiqTot, 950);
  assert.equal(ext.resumoFinanceiro.vICMSPrevistoPagAntTotal, 42.5);
  assert.equal(ext.vinculacaoPagamentoSplit?.vinculado, true);
  assert.equal(ext.vinculacaoPagamentoSplit?.indicadorSplitPayment, true);
  assert.equal(ext.vinculacaoPagamentoSplit?.transacoes[0]?.idTransacao, 'PIX-SPLIT-2027-001');

  const item0 = ext.itens[0];
  assert.equal(item0.vUnComLiq, 475);
  assert.equal(item0.vProdLiq, 950);
  assert.equal(item0.vICMSPrevistoPagAnt, 42.5);
  assert.equal(item0.cAtivSN, '4711302');
  assert.equal(item0.nFCI, '123e4567-e89b-12d3-a456-426614174000');

  const aud = construirItemFiscalAuditado({
    item: item0,
    documento: {
      dhEmi: ext.identificacao.dataEmissao,
      ufOrigem: ext.emitente.uf,
      ufDestino: ext.destinatario.uf,
      emitCrt: ext.emitente.crt,
      regimeIbsCbsSimples: ext.emitente.regimeIbsCbsSimples,
      vinculacaoPagamentoSplit: ext.vinculacaoPagamentoSplit,
    },
    contextoEmpresa: criarCtx('LUCRO_REAL', '2027-02-15T10:00:00-03:00'),
    destinacao: 'insumo_industrial',
  });
  assert.equal(aud.tributacaoReforma.regimeIbsCbsEmitenteSn, 'SIMPLES_HIBRIDO');
  assert.equal(aud.tributacaoReforma.vinculacaoSplitPayment?.idTransacaoPrincipal, 'PIX-SPLIT-2027-001');
});

test('A3-2.2: CT-e XML NTs 2026.004 v1.02 + 2026.005 v1.01 e NFS-e NT 009 + Ato Conjunto nº 7/2026', async () => {
  const xmlCte = `<?xml version="1.0" encoding="UTF-8"?>
<cteProc versao="4.00">
  <CTe>
    <infCte Id="CTe41270211222333000181570010000001001000001001" versao="4.00">
      <ide><nCT>100</nCT><serie>1</serie><mod>57</mod><tpCTe>0</tpCTe><dhEmi>2027-02-10T09:00:00-03:00</dhEmi><toma3><toma>3</toma></toma3></ide>
      <emit><CNPJ>11222333000181</CNPJ><xNome>Transportadora SN</xNome><enderEmit><UF>PR</UF></enderEmit><CRT>1</CRT><regApIBSCBSSN>1</regApIBSCBSSN></emit>
      <dest><CNPJ>12345678000195</CNPJ><xNome>Tomador LR</xNome><enderDest><UF>PR</UF></enderDest></dest>
      <vPrest><vTPrest>500.00</vTPrest><vRec>480.00</vRec><vTPrestLiq>470.00</vTPrestLiq><Comp><xNome>Frete</xNome><vComp>500.00</vComp></Comp></vPrest>
      <imp>
        <ICMS><ICMSSN><indSN>1</indSN></ICMSSN></ICMS>
        <ICMSPrevistoPagAnt><vICMSPrevisto>24.00</vICMSPrevisto></ICMSPrevistoPagAnt>
      </imp>
      <gPgtoVinc>
        <gPgto idTransacao="CTE-SPLIT-99">
          <tpMeioPgto>17</tpMeioPgto>
          <vVinc>500.00</vVinc>
          <indSplitPayment>1</indSplitPayment>
        </gPgto>
      </gPgtoVinc>
      <infCTeNorm><infCarga><vCarga>5000.00</vCarga></infCarga></infCTeNorm>
    </infCte>
  </CTe>
  <protCTe versao="4.00"><infProt><cStat>100</cStat><chCTe>41270211222333000181570010000001001000001001</chCTe><nProt>141270000099</nProt></infProt></protCTe>
</cteProc>`;

  const cte = extrairDadosXmlCte(xmlCte);
  assert.equal(cte.emitente.crt, '1');
  assert.equal(cte.emitente.regimeIbsCbsSimples, 'SIMPLES_HIBRIDO');
  assert.equal(cte.valores.vTPrestLiq, 470);
  assert.equal(cte.icms.vICMSPrevistoPagAnt, 24);
  assert.equal(cte.vinculacaoPagamentoSplit?.vinculado, true);
  assert.equal(cte.vinculacaoPagamentoSplit?.transacoes[0]?.idTransacao, 'CTE-SPLIT-99');

  // NFS-e NT 009 + Ato Conjunto nº 7/2026
  const criarXmlNfse = (cTribNac, dCompet, opSimpNac = '1', comIbs = false) => `<?xml version="1.0" encoding="UTF-8"?>
<NFSe versao="1.00">
  <infNFSe>
    <nNFSe>9001</nNFSe>
    <emit><CNPJ>11222333000181</CNPJ><xNome>Prestador Serv</xNome><enderNac><UF>PR</UF></enderNac></emit>
    <valores><vServ>2000.00</vServ><vBC>2000.00</vBC><vISSQN>40.00</vISSQN><vLiq>1960.00</vLiq></valores>
    ${comIbs ? '<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib></IBSCBS>' : ''}
    <DPS>
      <infDPS>
        <dhEmi>${dCompet}T10:00:00-03:00</dhEmi>
        <dCompet>${dCompet}</dCompet>
        <prest><regTrib><opSimpNac>${opSimpNac}</opSimpNac></regTrib></prest>
        <toma><CNPJ>12345678000195</CNPJ><xNome>Tomador</xNome><end><endNac><cMun>4106902</cMun></endNac><xLgr>Rua A</xLgr></end></toma>
        <serv><cServ><cTribNac>${cTribNac}</cTribNac><xDescServ>Desenvolvimento de Software</xDescServ></cServ></serv>
        <valores><vServPrest><vServ>2000.00</vServPrest></vServPrest></valores>
        <gPgtoVinc><gPgto idTransacao="NFSE-SPLIT-17"><tpMeioPgto>17</tpMeioPgto><vVinc>1960.00</vVinc><indSplitPayment>1</indSplitPayment></gPgto></gPgtoVinc>
      </infDPS>
    </DPS>
  </infNFSe>
</NFSe>`;

  const nfseTiFev = extrairNfseNacionalXml(criarXmlNfse('01.03.01', '2027-02-10', '1', false));
  assert.equal(nfseTiFev.identificacao.temNt009, true);
  assert.equal(nfseTiFev.vinculacaoPagamentoSplit?.vinculado, true);
  assert.equal(nfseTiFev.vinculacaoPagamentoSplit?.transacoes[0]?.idTransacao, 'NFSE-SPLIT-17');

  assert.equal(resolverMarcoObrigatoriedadeNfseAto7(nfseTiFev).dataLimiteObrigatoriedade, '2027-03-01');
  const audTiFev = await auditarNfseNacional(nfseTiFev, { calcularRtcOficial: false });
  assert.equal(
    audTiFev.alertas.some((a) => a.codigo === 'ATO_CONJUNTO_7_2026_MARCO_01_03_2027' && a.severidade === 'INFO'),
    true,
    'TI/software antes de 01/03/2027 deve gerar INFO orientativo (não CRITICO)'
  );

  const nfseSnMar = extrairNfseNacionalXml(criarXmlNfse('14.01.01', '2027-03-15', '3', false));
  assert.equal(resolverMarcoObrigatoriedadeNfseAto7(nfseSnMar).dataLimiteObrigatoriedade, '2027-03-01');
  const audSnMar = await auditarNfseNacional(nfseSnMar, { calcularRtcOficial: false });
  assert.equal(
    audSnMar.alertas.some((a) => a.severidade === 'CRITICO' && /IBSCBS|Ato Conjunto/i.test(a.titulo + a.descricao)),
    true,
    'SN a partir de 01/03/2027 sem grupo IBSCBS deve gerar CRITICO'
  );

  const nfseLocJan = extrairNfseNacionalXml(criarXmlNfse('99.04.01', '2027-01-15', '1', false));
  assert.equal(resolverMarcoObrigatoriedadeNfseAto7(nfseLocJan).dataLimiteObrigatoriedade, '2027-01-01');
});

test('A3-2.3: Decreto 13.194/2026 (doação CFOP 5910 + extinção parcial Split/RAD), Ato Conjunto 8/2026, RSF 13/2012 e DIFAL PR UFs 12%', () => {
  // Decreto 13.194/2026 art. 6º § 6º: doação / bonificação gratuita bloqueia IBS/CBS mesmo destacado
  const credDoacao = classificarCreditosItemEntrada({
    vProd: 500,
    vIBS: 50,
    vCBS: 45,
    crtEmitente: '3',
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'revenda',
    anoFatoGerador: 2027,
    cfop: '5910',
  });
  assert.equal(credDoacao.creditoAdmitidoRegra.ibs, 0);
  assert.equal(credDoacao.creditoAdmitidoRegra.cbs, 0);
  assert.equal(credDoacao.alertasGlosa.some((a) => /13\.194\/2026|doação/i.test(a)), true);

  // Decreto 13.194/2026 art. 27 § 4º II: extinção parcial Split/RAD ignora acréscimos moratórios do fornecedor
  const credParcialSplit = classificarCreditosItemEntrada({
    vProd: 1000,
    vIBS: 40,
    vCBS: 60,
    crtEmitente: '3',
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'revenda',
    anoFatoGerador: 2027,
    cfop: '5102',
    statusExtincaoFornecedor: 'AGUARDANDO_EXTINCAO',
    valorRecolhidoSplitOuRad: 50,
    acrescimosMoratoriosFornecedor: 15,
  });
  assert.equal(
    Number((credParcialSplit.creditoEfetivadoCusto.ibs + credParcialSplit.creditoEfetivadoCusto.cbs).toFixed(2)),
    50,
    'Deve apropriar exatamente os R$ 50 efetivamente recolhidos sem descontar R$ 15 de acréscimo moratório'
  );

  // Ato Conjunto 8/2026: Produtor Rural PF e TAC em 2027-2028 dispensados de CNPJ único
  const dispProdutor = avaliarDispensaCnpjUnicoAto8({
    anoCalendario: 2027,
    cpfEmitente: '12345678901',
    emitenteTipoEspecial: 'PRODUTOR_RURAL_PF',
    emitenteOptanteRegimeRegularIbsCbs: false,
  });
  assert.equal(dispProdutor.dispensadoCnpjUnico, true);
  assert.equal(dispProdutor.exigeCnpjUnico, false);

  const exige2029 = avaliarDispensaCnpjUnicoAto8({
    anoCalendario: 2029,
    cpfEmitente: '12345678901',
    emitenteTipoEspecial: 'TAC_PF',
    emitenteOptanteRegimeRegularIbsCbs: false,
  });
  assert.equal(exige2029.dispensadoCnpjUnico, false);
  assert.equal(exige2029.exigeCnpjUnico, true);

  // RSF 13/2012 (<nFCI> + NCM 2711 + CRT 1/4 isento de erro 4%)
  const diagFciAusente = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    sentidoDocumento: 'ENTRADA_TERCEIRO',
    crtEmitente: '3',
    origemMercadoria: '3',
    aliqIcmsAplicadaPct: 4,
    ncmAtual: '84713012',
    ncmEscrituradoEntrada: '84713012',
    ncmRecomendado: '84713012',
    ncmValidoSiscomex: true,
    regimeTributario: 'lucro_real',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    cfopAtual: '2102',
    cstOuCsosnAtual: '00',
    descricaoProduto: 'Notebook Importado',
  });
  assert.equal(
    diagFciAusente.ocorrencias.some((o) => o.codigo === 'NFCI_AUSENTE_OU_INVALIDA' && o.severidade === 'ALERTA'),
    true
  );

  const diagFciValidoGas = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    sentidoDocumento: 'ENTRADA_TERCEIRO',
    crtEmitente: '3',
    origemMercadoria: '3',
    aliqIcmsAplicadaPct: 12,
    nFCI: '123e4567-e89b-12d3-a456-426614174000',
    ncmAtual: '27112100',
    ncmEscrituradoEntrada: '27112100',
    ncmRecomendado: '27112100',
    ncmValidoSiscomex: true,
    regimeTributario: 'lucro_real',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    cfopAtual: '2102',
    cstOuCsosnAtual: '00',
    descricaoProduto: 'Gás Natural Canalizado',
  });
  assert.equal(diagFciValidoGas.ocorrencias.some((o) => o.codigo === 'NFCI_AUSENTE_OU_INVALIDA'), false);
  assert.equal(diagFciValidoGas.ocorrencias.some((o) => o.codigo === 'ORIGEM_IMPORTADA_ALIQ_DIFERENTE_4'), false);

  // DIFAL PR com origens BA, GO, ES, DF aplicando 12% sem falso alerta (RSF 22/1989) e Uso/Consumo normalizado
  for (const ufOrig12 of ['BA', 'GO', 'ES', 'DF']) {
    const difal = apurarDifalEntradaPR({
      ncm: '84713012',
      cfop: '6102',
      finalidadeEntrada: 'Uso/Consumo',
      crtEmitente: '3',
      crtDestinatario: '3',
      ufEmitente: ufOrig12,
      ufDestinatario: 'PR',
      dataFatoGerador: '2026-06-15',
      vProd: 1000,
      pIcmsOrigemPct: 12,
      vIcmsOrigem: 120,
      origemMercadoria: 0,
    });
    assert.equal(
      difal.alertasAuditoria.some((a) => /RSF nº 22\/1989/.test(a)),
      false,
      `${ufOrig12} -> PR com 12% (RSF 22/1989) não deve gerar falso alerta`
    );
    assert.equal(
      difal.alertasAuditoria.some((a) => /ALERTA DESTINAÇÃO AMBÍGUA/.test(a)),
      false,
      '"Uso/Consumo" da UI deve normalizar silenciosamente em difal-pr.ts'
    );
  }
});

// ════════════════════════════════════════════════════════════════════════════
// A3-3: CORREÇÕES DE UI (DESCOBERTAS 3, 4 E 7) + CHECK ESTÁTICO DEP-1
// ════════════════════════════════════════════════════════════════════════════

test('A3-3.1: Descoberta 3 — gerarLinhasCsvPrecificacaoLote isola atributos por item sem vazar item em foco', () => {
  const itensParaExportar = [
    {
      codigo: 'ITEM-IMP',
      descricao: 'Componente Importado',
      ncm: '84713012',
      cfop: '6102',
      cstIcms: '00',
      origemMercadoria: '1',
      crtEmitente: '3',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      quantidade: 2,
      valorBrutoEntrada: 1000,
      freteSeguroOutrasEntrada: 0,
      descontoIncondicionalEntrada: 0,
      ipiEntrada: 0,
      icmsStEntrada: 0,
      iiEntrada: 0,
      isEntrada: 0,
      credIcmsEntrada: 40,
      credPisCofinsEntrada: 88.8,
      credCbsEntrada: 0,
      credIbsEntrada: 0,
    },
    {
      codigo: 'ITEM-AGRO',
      descricao: 'Semente Nacional',
      ncm: '84329000',
      cfop: '5102',
      cstIcms: '00',
      origemMercadoria: '0',
      crtEmitente: '3',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      quantidade: 4,
      valorBrutoEntrada: 1000,
      freteSeguroOutrasEntrada: 0,
      descontoIncondicionalEntrada: 0,
      ipiEntrada: 0,
      icmsStEntrada: 0,
      iiEntrada: 0,
      isEntrada: 0,
      credIcmsEntrada: 180,
      credPisCofinsEntrada: 75.85,
      credCbsEntrada: 0,
      credIbsEntrada: 0,
    },
  ];

  const linhas = gerarLinhasCsvPrecificacaoLote({
    itensParaExportar,
    itemEmFocoIndex: 0,
    destinacao: 'comercializacao',
    ufOrigem: 'SP',
    ufDestino: 'PR',
    origemMercadoriaFallback: '1',
    crtEmitenteFallback: '3',
    modFreteFallback: '9',
    pisCofinsMonofasicoFallback: false,
    baseReduzidaSaidaPctFallback: 100,
    tipoEstabelecimento: 'comercio',
    regime: 'real',
    documentoInidoneo: false,
    paramsPreco: {
      ano: 2026,
      uf: 'PR',
      regime: 'real',
      destinoItem: 'comercializacao',
      tipoEstabelecimento: 'comercio',
      margemLiquidaPct: 20,
      despesasVariaveisPct: 5,
      icmsSaidaPct: 18,
    },
    custosFixosTotais: 1000,
    ano: 2026,
    rbt12: 1200000,
    convenioIcmsSelecionado: 'diferimento_parcial_pr_12',
    hibridoComprasCreditoPct: 70,
    hibridoMixB2bPct: 50,
    reforma,
    marco,
    overrides: { icmsVendaPct: 4 },
  });

  assert.equal(linhas.length, 3, 'Deve gerar cabeçalho + 2 linhas de itens');
  assert.ok(linhas[1].includes('"2102"'), 'Item 1 (SP->PR) deve usar CFOP entrada 2102');
  assert.ok(linhas[2].includes('"1102"'), 'Item 2 (PR->PR) deve usar CFOP entrada 1102 sem herdar 2102 do item em foco');
  assert.ok(linhas[1].includes('"diferimento_parcial_pr_12"'), 'Convênio do item em foco (index 0) aplica-se ao item 1');
  assert.equal(linhas[2].includes('"diferimento_parcial_pr_12"'), false, 'Convênio do item em foco NÃO deve vazar para o item 2');
});

test('A3-3.2: Descoberta 4 — TabelaItensExtracao exibe 3 Camadas de Crédito reais no Drawer sem zera-las (0 warnings act)', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="a3-drawer-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const prevEnv = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };

  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  for (const k of [
    'HTMLElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'Event',
    'MouseEvent',
    'FocusEvent',
    'KeyboardEvent',
    'InputEvent',
    'Node',
    'Text',
  ]) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const actWarnings = [];
  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) {
      actWarnings.push(msg);
    }
    prevEnv.consoleError(...args);
  };

  let root = null;
  try {
    const TabelaItensExtracao = (await import('../components/TabelaItensExtracao.tsx')).default;

    const itemSensivel = {
      index: 1,
      cProd: 'SENS-01',
      xProd: 'Produto Sensível com Crédito Auditado',
      ncm: '84713012',
      cfop: '5102',
      uCom: 'UN',
      qCom: 1,
      vUnCom: 1000,
      vProd: 1000,
      crtEmitente: '3',
      tributos: { cstIcms: '00', pICMS: 12, vICMS: 120, vPIS: 16.5, vCOFINS: 76 },
      ncmValidoSiscomex: true,
      sensivelParaAuditoria: true,
      motivosSensibilidade: ['VALOR_ALTO'],
    };

    const itemAuditado = construirItemFiscalAuditado({
      item: itemSensivel,
      documento: { ufOrigem: 'PR', ufDestino: 'PR', emitCrt: '3', dhEmi: '2026-06-15T10:00:00-03:00' },
      contextoEmpresa: criarCtx('LUCRO_REAL', '2026-06-15T10:00:00-03:00'),
      destinacao: 'revenda',
    });

    // Ajusta os totais explícitos para o cenário canônico 201,40
    itemAuditado.auditoriaCreditos.destacadoXml.total = 201.4;
    itemAuditado.auditoriaCreditos.creditoAdmitidoRegra.total = 201.4;
    itemAuditado.auditoriaCreditos.creditoEfetivadoCusto.total = 201.4;

    const container = w.document.getElementById('a3-drawer-root');
    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(TabelaItensExtracao, {
          itens: [itemSensivel],
          selectedIndices: [1],
          onToggleSelect: () => {},
          onSelectAll: () => {},
          onDeselectAll: () => {},
          itensAuditadosMap: { 1: itemAuditado },
        })
      );
    });

    const btnInspecionar = Array.from(container.querySelectorAll('button')).find((b) =>
      /Inspecionar/i.test(b.textContent || '')
    );
    assert.ok(btnInspecionar, 'Botão Inspecionar deve estar presente');

    await act(async () => {
      btnInspecionar.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });

    const tabCreditos = Array.from(container.querySelectorAll('[role="tab"], button')).find((b) =>
      /Cr[ée]ditos LC 214/i.test(b.textContent || '')
    );
    assert.ok(tabCreditos, 'Aba Créditos LC 214 deve estar presente no Drawer');

    await act(async () => {
      tabCreditos.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    });

    const elXml = container.querySelector('[data-testid="camada-credito-xml"]');
    const elAdm = container.querySelector('[data-testid="camada-credito-admitido"]');
    const elEfet = container.querySelector('[data-testid="camada-credito-efetivado"]');

    assert.ok(elXml && elAdm && elEfet, 'Os 3 data-testid de camadas de crédito devem renderizar');
    assert.ok(elAdm.textContent.includes('201,40'), `Admitido esperado com 201,40, obtido: ${elAdm.textContent}`);
    assert.ok(elEfet.textContent.includes('201,40'), `Efetivado esperado com 201,40, obtido: ${elEfet.textContent}`);
  } finally {
    if (root) {
      await act(async () => {
        root.unmount();
      });
    }
    g.window = prevEnv.window;
    g.document = prevEnv.document;
    Object.defineProperty(g, 'navigator', { value: prevEnv.navigator, writable: true, configurable: true });
    g.IS_REACT_ACT_ENVIRONMENT = prevEnv.IS_REACT_ACT_ENVIRONMENT;
    console.error = prevEnv.consoleError;
    dom.window.close();
  }

  assert.equal(actWarnings.length, 0, `Não deve emitir warnings de act(...): ${actWarnings.join(' | ')}`);
});

test('A3-3.3: Descoberta 7 — montarPayloadRelatorioAuditoria gera payload mesmo com auditResult=null pós-DAG', () => {
  const payload = montarPayloadRelatorioAuditoria({
    auditResult: null,
    resultadoOrquestracao: {
      parecerConsolidado: {
        statusGlobal: 'Regular',
        resumoExecutivo: 'Orquestração DAG concluída.',
      },
      etapas: { dePara: { alertas: [] } },
    },
    extractedInvoice: {
      identificacao: { numero: '100', serie: '1', naturezaOperacao: 'VENDA', modelo: '55', tipoOperacao: '1' },
      emitente: { cnpj: '11222333000181', nome: 'Emitente Teste', uf: 'PR' },
      destinatario: { cnpj: '12345678000195', nome: 'Destinatario Teste', uf: 'PR' },
      transporte: {},
      resumoFinanceiro: { vProdTotal: 1000, vNF: 1000 },
      itens: [
        {
          index: 1,
          cProd: 'DAG-01',
          xProd: 'Produto DAG',
          ncm: '84713012',
          cfop: '5102',
          cfopEntradaMapeado: '1102',
          uCom: 'UN',
          qCom: 1,
          vUnCom: 1000,
          vProd: 1000,
          tributos: { cstIcms: '00', vICMS: 180 },
          ncmValidoSiscomex: true,
          sensivelParaAuditoria: false,
        },
      ],
      totalItensSensiveis: 0,
      integridadeDocumental: { status: 'AUTORIZADA', autorizada: true },
    },
    notaAuditadaSessao: null,
    apuracaoDifalNota: null,
    destinacaoPorItem: { 1: 'comercializacao' },
    destinacaoPadrao: 'comercializacao',
    regime: 'real',
    finalidade: 'comercializacao',
    datasetSaneamento: null,
    format: 'html',
  });

  assert.ok(payload, 'Payload de relatório pós-DAG não pode ser null quando auditResult é null');
  assert.equal(payload.motor, 'Orquestrador Determinístico DAG');
  assert.equal(payload.itens.length, 1);
  assert.equal(payload.itens[0].cProd, 'DAG-01');
  assert.equal(payload.format, 'html');
});

test('A3-3.4: DEP-1 — Módulos isomórficos alterados na A3 não importam node:fs nem fs', async () => {
  const modulosIsomorficosA3 = [
    'lib/cfop-resolver.ts',
    'lib/engine/difal-pr.ts',
    'lib/extrator-nfe-types.ts',
    'lib/extrator-nfe.ts',
    'lib/extrator-nfse-types.ts',
    'lib/extrator-nfse.ts',
    'lib/fiscal/credito-tributario.ts',
    'lib/fiscal/de-para/adaptadores.ts',
    'lib/fiscal/de-para/regras-desconformidade.ts',
    'lib/fiscal/extrator-cte.ts',
    'lib/fiscal/sentido-documento.ts',
    'lib/types/item-fiscal-auditado.ts',
  ];

  for (const rel of modulosIsomorficosA3) {
    const src = await fs.readFile(path.join(process.cwd(), rel), 'utf8');
    assert.equal(
      /from\s+['"](?:node:)?fs(?:\/promises)?['"]|require\(['"](?:node:)?fs/.test(src),
      false,
      `${rel} viola DEP-1 ao importar fs/node:fs`
    );
  }
});
