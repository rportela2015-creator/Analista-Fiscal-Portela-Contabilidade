/**
 * Suíte TDD da Etapa A1 (Release v8.6.0) — Camada 1 do Fluxo Fiscal Gerencial
 *
 * Cobre:
 *  - A1-1: Parser NF-e & CT-e (NT 2025.002 gIBSCBS/gIBSUF/gIBSMun/gCBS, namespace <nfe:>,
 *          separação estrita vICMSST vs vICMSSTRet, FCP/FCPST, rateio <ICMSTot> com Hamilton DecimalHalfEven,
 *          integridade documental protNFe/protCTe cStat, finNFe 5/6, CRT 4, modFrete, tpCTe 1/2).
 *  - A1-2: Apropriação de Impostos CRT 1/2/3/4, Lei 14.592/2023 + IPI não recuperável (IN RFB 2.121/22),
 *          ADI RFB 15/2007 (crédito PIS/COFINS de fornecedor SN no Lucro Real), CIAP 1/48 PR020021
 *          e SN Sublimite (CRT 2) com CST ICMS de 2 dígitos.
 *  - A1-3: Paridade dos 3 motores DIFAL PR (engine/difal-pr, fiscal/difal-pr e marco-legal),
 *          precisão DecimalHalfEven (35.855 -> 35.86; 10.075 -> 10.08), DEP-1 e DEP-6.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { extrairDadosXmlNfe } from '../lib/extrator-nfe.ts';
import { extrairDadosXmlCte, ratearCteSobreItensNfe } from '../lib/fiscal/extrator-cte.ts';
import { classificarCreditosItemEntrada } from '../lib/fiscal/credito-tributario.ts';
import { resolverTributacaoSaida } from '../lib/fiscal/matriz-tributaria-saida.ts';
import { apurarDifalEntradaPR, auditarDifalNotaEntrada } from '../lib/engine/difal-pr.ts';
import {
  apurarDemonstrativoDifalEntradaPR,
  calcularDifalItemEntradaPR,
  calcularPrazoRecolhimentoDifalPR,
} from '../lib/fiscal/difal-pr.ts';
import { calcularDifalDetalhado } from '../lib/marco-legal.ts';
import { r2HalfEven, ratearProporcionalRfb, somarDecimaisRfb } from '../lib/math/decimal-fiscal.ts';

const marco = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'rules', 'marco-legal.json'), 'utf8')
);
const mapaD8 = new Map([
  ['84713012', { ncm: '84713012', desc: 'Máquinas automáticas de processamento de dados portáteis' }],
  ['33030010', { ncm: '33030010', desc: 'Perfumes (extratos)' }],
  ['22030000', { ncm: '22030000', desc: 'Cervejas de malte' }],
]);

// ============================================================================
// A1-1: PARSER NF-E & CT-E — INTEGRIDADE, NT 2025.002, ICMS60, FCP, RATEIO
// ============================================================================

test('A1-1.1 Parser NF-e com namespace <nfe:nfeProc>, NT 2025.002 (gIBSCBS), CRT 4, finNFe 5, FCP e ICMS60 sem dupla contagem', () => {
  const xmlPrefixed = `<?xml version="1.0" encoding="UTF-8"?>
  <nfe:nfeProc xmlns:nfe="http://www.portalfiscal.inf.br/nfe" versao="4.00">
    <nfe:NFe>
      <nfe:infNFe Id="NFe35270311111111000191550010000001001123456789" versao="4.00">
        <nfe:ide>
          <nfe:cUF>35</nfe:cUF>
          <nfe:natOp>NOTA DE DEBITO / TESTE NT 2025.002</nfe:natOp>
          <nfe:mod>55</nfe:mod>
          <nfe:serie>1</nfe:serie>
          <nfe:nNF>100</nfe:nNF>
          <nfe:dhEmi>2027-03-15T10:00:00-03:00</nfe:dhEmi>
          <nfe:tpNF>1</nfe:tpNF>
          <nfe:finNFe>5</nfe:finNFe>
          <nfe:tpNFDebito>02</nfe:tpNFDebito>
        </nfe:ide>
        <nfe:emit>
          <nfe:CNPJ>11111111000191</nfe:CNPJ>
          <nfe:xNome>MEI EMITENTE TESTE</nfe:xNome>
          <nfe:CRT>4</nfe:CRT>
        </nfe:emit>
        <nfe:dest>
          <nfe:CNPJ>22222222000182</nfe:CNPJ>
          <nfe:xNome>COMPRADOR PR</nfe:xNome>
          <nfe:enderDest><nfe:UF>PR</nfe:UF></nfe:enderDest>
        </nfe:dest>
        <nfe:det nItem="1">
          <nfe:prod>
            <nfe:cProd>P-ICMS60</nfe:cProd>
            <nfe:xProd>NOTEBOOK PORTATIL</nfe:xProd>
            <nfe:NCM>84713012</nfe:NCM>
            <nfe:CFOP>6102</nfe:CFOP>
            <nfe:uCom>UN</nfe:uCom>
            <nfe:qCom>10</nfe:qCom>
            <nfe:vUnCom>100.00</nfe:vUnCom>
            <nfe:vProd>1000.00</nfe:vProd>
          </nfe:prod>
          <nfe:imposto>
            <nfe:ICMS>
              <nfe:ICMS60>
                <nfe:orig>0</nfe:orig>
                <nfe:CST>60</nfe:CST>
                <nfe:vBCSTRet>1000.00</nfe:vBCSTRet>
                <nfe:pST>19.50</nfe:pST>
                <nfe:vICMSSTRet>200.00</nfe:vICMSSTRet>
                <nfe:vFCPSTRet>20.00</nfe:vFCPSTRet>
              </nfe:ICMS60>
            </nfe:ICMS>
            <nfe:IBSCBS>
              <nfe:CST>000</nfe:CST>
              <nfe:cClassTrib>200001</nfe:cClassTrib>
              <nfe:gIBSCBS>
                <nfe:vBC>1000.00</nfe:vBC>
                <nfe:gIBSUF><nfe:pIBSUF>0.05</nfe:pIBSUF><nfe:vIBSUF>0.50</nfe:vIBSUF></nfe:gIBSUF>
                <nfe:gIBSMun><nfe:pIBSMun>0.05</nfe:pIBSMun><nfe:vIBSMun>0.50</nfe:vIBSMun></nfe:gIBSMun>
                <nfe:vIBS>1.00</nfe:vIBS>
                <nfe:gCBS><nfe:pCBS>8.80</nfe:pCBS><nfe:vCBS>88.00</nfe:vCBS></nfe:gCBS>
              </nfe:gIBSCBS>
            </nfe:IBSCBS>
            <nfe:IS>
              <nfe:CSTIS>001</nfe:CSTIS>
              <nfe:cClassTribIS>100001</nfe:cClassTribIS>
              <nfe:vBCIS>1000.00</nfe:vBCIS>
              <nfe:pIS>1.00</nfe:pIS>
              <nfe:vIS>10.00</nfe:vIS>
            </nfe:IS>
          </nfe:imposto>
        </nfe:det>
        <nfe:det nItem="2">
          <nfe:prod>
            <nfe:cProd>P-FCP</nfe:cProd>
            <nfe:xProd>PERFUME EXTRATO</nfe:xProd>
            <nfe:NCM>33030010</nfe:NCM>
            <nfe:CFOP>6401</nfe:CFOP>
            <nfe:uCom>UN</nfe:uCom>
            <nfe:qCom>5</nfe:qCom>
            <nfe:vUnCom>200.00</nfe:vUnCom>
            <nfe:vProd>1000.00</nfe:vProd>
          </nfe:prod>
          <nfe:imposto>
            <nfe:ICMS>
              <nfe:ICMS10>
                <nfe:orig>0</nfe:orig>
                <nfe:CST>10</nfe:CST>
                <nfe:vBC>1000.00</nfe:vBC>
                <nfe:pICMS>12.00</nfe:pICMS>
                <nfe:vICMS>120.00</nfe:vICMS>
                <nfe:vBCFCP>1000.00</nfe:vBCFCP>
                <nfe:pFCP>2.00</nfe:pFCP>
                <nfe:vFCP>20.00</nfe:vFCP>
                <nfe:vBCST>1400.00</nfe:vBCST>
                <nfe:pICMSST>23.00</nfe:pICMSST>
                <nfe:vICMSST>202.00</nfe:vICMSST>
                <nfe:vBCFCPST>1400.00</nfe:vBCFCPST>
                <nfe:pFCPST>2.00</nfe:pFCPST>
                <nfe:vFCPST>28.00</nfe:vFCPST>
              </nfe:ICMS10>
            </nfe:ICMS>
          </nfe:imposto>
        </nfe:det>
        <nfe:total>
          <nfe:ICMSTot>
            <nfe:vProd>2000.00</nfe:vProd>
            <nfe:vFCP>20.00</nfe:vFCP>
            <nfe:vST>202.00</nfe:vST>
            <nfe:vFCPST>28.00</nfe:vFCPST>
            <nfe:vFCPSTRet>20.00</nfe:vFCPSTRet>
            <nfe:vFrete>100.00</nfe:vFrete>
            <nfe:vSeg>20.00</nfe:vSeg>
            <nfe:vDesc>50.00</nfe:vDesc>
            <nfe:vOutro>30.00</nfe:vOutro>
            <nfe:vNF>2350.00</nfe:vNF>
          </nfe:ICMSTot>
          <nfe:IBSCBSTot>
            <nfe:vBCIBSCBS>1000.00</nfe:vBCIBSCBS>
            <nfe:gIBS>
              <nfe:gIBSUF><nfe:vIBSUF>0.50</nfe:vIBSUF></nfe:gIBSUF>
              <nfe:gIBSMun><nfe:vIBSMun>0.50</nfe:vIBSMun></nfe:gIBSMun>
              <nfe:vIBS>1.00</nfe:vIBS>
            </nfe:gIBS>
            <nfe:gCBS><nfe:vCBS>88.00</nfe:vCBS></nfe:gCBS>
          </nfe:IBSCBSTot>
          <nfe:ISTot><nfe:vIS>10.00</nfe:vIS></nfe:ISTot>
        </nfe:total>
        <nfe:transp><nfe:modFrete>3</nfe:modFrete></nfe:transp>
      </nfe:infNFe>
    </nfe:NFe>
    <nfe:protNFe versao="4.00">
      <nfe:infProt>
        <nfe:chNFe>35270311111111000191550010000001001123456789</nfe:chNFe>
        <nfe:nProt>135270000000100</nfe:nProt>
        <nfe:cStat>100</nfe:cStat>
        <nfe:xMotivo>Autorizado o uso da NF-e</nfe:xMotivo>
      </nfe:infProt>
    </nfe:protNFe>
  </nfe:nfeProc>`;

  const doc = extrairDadosXmlNfe(xmlPrefixed, {}, mapaD8);
  assert.equal(doc.totalItens, 2);
  assert.equal(doc.integridadeDocumental?.status, 'AUTORIZADA');
  assert.equal(doc.integridadeDocumental?.autorizada, true);
  assert.equal(doc.identificacao.finNFe, '5');
  assert.equal(doc.identificacao.tpNFDebito, '02');
  assert.equal(doc.identificacao.ufEmitente, 'SP'); // cUF 35 convertido para SP
  assert.equal(doc.emitente.crt, '4');
  assert.match(doc.emitente.regimeDescricao || '', /MEI/i);
  assert.equal(doc.transporte?.modFrete, '3');

  // Item 1 (ICMS60 + NT 2025.002 + IS)
  const it1 = doc.itens[0];
  assert.equal(it1.tributos.vICMSST, undefined, 'ICMS60 vICMSSTRet NÃO pode coalescer para vICMSST');
  assert.equal(it1.tributos.vBCST, undefined);
  assert.equal(it1.tributos.vICMSSTRet, 200);
  assert.equal(it1.tributos.vFCPSTRet, 20);
  assert.equal(it1.tributos.vBCIbsCbs, 1000);
  assert.equal(it1.tributos.pIBSUF, 0.05);
  assert.equal(it1.tributos.vIBSUF, 0.5);
  assert.equal(it1.tributos.pIBSMun, 0.05);
  assert.equal(it1.tributos.vIBSMun, 0.5);
  assert.equal(it1.tributos.vIBS, 1.0);
  assert.equal(it1.tributos.pCBS, 8.8);
  assert.equal(it1.tributos.vCBS, 88.0);
  assert.equal(it1.tributos.cstIs, '001');
  assert.equal(it1.tributos.vIS, 10.0);
  assert.ok(it1.motivosSensibilidade?.includes('SUBSTITUICAO_TRIBUTARIA'));

  // Item 2 (FCP e FCPST)
  const it2 = doc.itens[1];
  assert.equal(it2.tributos.vICMSST, 202);
  assert.equal(it2.tributos.vFCP, 20);
  assert.equal(it2.tributos.vFCPST, 28);
  assert.equal(it2.vFCP, 20);
  assert.equal(it2.vFCPST, 28);

  // Totais FCP / IBSCBSTot / ISTot
  assert.equal(doc.resumoFinanceiro.vFCPTotal, 20);
  assert.equal(doc.resumoFinanceiro.vFCPSTTotal, 28);
  assert.equal(doc.resumoFinanceiro.vFCPSTRetTotal, 20);
  assert.equal(doc.resumoFinanceiro.vBCIBSCBSTotal, 1000);
  assert.equal(doc.resumoFinanceiro.vIBSTotal, 1);
  assert.equal(doc.resumoFinanceiro.vCBSTotal, 88);
  assert.equal(doc.resumoFinanceiro.vISTotal, 10);

  // Rateio de <ICMSTot> (ambos os itens têm vProd=1000 -> 50/50 exato)
  assert.equal(doc.despesasRateadasDoTotal, true);
  assert.equal(it1.vFrete, 50);
  assert.equal(it2.vFrete, 50);
  assert.equal(it1.vSeg, 10);
  assert.equal(it1.vDesc, 25);
  assert.equal(it1.vOutro, 15);
});

test('A1-1.2 Integridade documental NF-e (150, 101, 301, ausente), finNFe 6, rateio Hamilton 100 itens e CT-e tpCTe 1/2', () => {
  const baseXml = (extraIde, protBlock) => `<?xml version="1.0" encoding="UTF-8"?>
  <nfeProc xmlns="http://www.portalfiscal.inf.br/nfe">
    <NFe><infNFe Id="NFe41260100000000000100550010000000011000000010" versao="4.00">
      <ide><cUF>41</cUF><nNF>1</nNF><mod>55</mod>${extraIde}</ide>
      <emit><CNPJ>11111111000191</CNPJ><enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT></emit>
      <det nItem="1"><prod><cProd>A</cProd><xProd>PROD</xProd><NCM>84713012</NCM><CFOP>5102</CFOP><qCom>1</qCom><vProd>100</vProd></prod></det>
    </infNFe></NFe>
    ${protBlock}
  </nfeProc>`;

  const foraPrazo = extrairDadosXmlNfe(
    baseXml('<finNFe>6</finNFe><tpNFCredito>01</tpNFCredito>', '<protNFe><infProt><cStat>150</cStat></infProt></protNFe>'),
    {},
    mapaD8
  );
  assert.equal(foraPrazo.integridadeDocumental?.status, 'AUTORIZADA_FORA_PRAZO');
  assert.equal(foraPrazo.integridadeDocumental?.autorizada, true);
  assert.equal(foraPrazo.identificacao.finNFe, '6');
  assert.equal(foraPrazo.identificacao.tpNFCredito, '01');

  const cancelada = extrairDadosXmlNfe(baseXml('', '<protNFe><infProt><cStat>101</cStat></infProt></protNFe>'), {}, mapaD8);
  assert.equal(cancelada.integridadeDocumental?.status, 'CANCELADA');
  assert.equal(cancelada.integridadeDocumental?.autorizada, false);

  const denegada = extrairDadosXmlNfe(baseXml('', '<protNFe><infProt><cStat>301</cStat></infProt></protNFe>'), {}, mapaD8);
  assert.equal(denegada.integridadeDocumental?.status, 'DENEGADA');
  assert.equal(denegada.integridadeDocumental?.autorizada, false);

  const semProt = extrairDadosXmlNfe(
    `<NFe><infNFe Id="NFe41260100000000000100550010000000011000000010" versao="4.00"><ide><cUF>41</cUF><nNF>1</nNF></ide><emit><CNPJ>11111111000191</CNPJ><CRT>3</CRT></emit><det nItem="1"><prod><cProd>A</cProd><xProd>PROD</xProd><NCM>84713012</NCM><CFOP>5102</CFOP><qCom>1</qCom><vProd>100</vProd></prod></det></infNFe></NFe>`,
    {},
    mapaD8
  );
  assert.equal(semProt.integridadeDocumental?.status, 'SEM_PROTOCOLO');
  assert.equal(semProt.integridadeDocumental?.autorizada, false);

  // Rateio de R$ 0,55 entre 100 itens (zero negativos, fechamento exato ao centavo)
  const pesos100 = Array.from({ length: 100 }, () => 10);
  const parcelas055 = ratearProporcionalRfb(pesos100, 0.55);
  assert.equal(parcelas055.length, 100);
  assert.ok(parcelas055.every((v) => v >= 0), 'Nenhuma parcela pode ser negativa');
  assert.equal(somarDecimaisRfb(parcelas055), '0.55');

  const dets100 = Array.from({ length: 100 }, (_, i) =>
    `<det nItem="${i + 1}"><prod><cProd>I${i + 1}</cProd><xProd>ITEM ${i + 1}</xProd><NCM>84713012</NCM><CFOP>5102</CFOP><qCom>1</qCom><vProd>10.00</vProd></prod></det>`
  ).join('');
  const xml100 = `<nfeProc><NFe><infNFe Id="NFe41260100000000000100550010000000011000000010" versao="4.00"><ide><cUF>41</cUF><nNF>99</nNF></ide><emit><CNPJ>11111111000191</CNPJ><CRT>3</CRT></emit>${dets100}<total><ICMSTot><vProd>1000.00</vProd><vFrete>0.55</vFrete><vNF>1000.55</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat></infProt></protNFe></nfeProc>`;
  const ext100 = extrairDadosXmlNfe(xml100, {}, mapaD8);
  assert.ok(ext100.itens.every((it) => (it.vFrete ?? 0) >= 0));
  assert.equal(somarDecimaisRfb(ext100.itens.map((it) => it.vFrete ?? 0)), '0.55');

  // CT-e Complementar (tpCTe=1) e Anulação (tpCTe=2)
  const chaveOrigCte = '41260111111111000191570010000000011000000001';
  const cteComp = extrairDadosXmlCte(`<cteProc><CTe><infCte Id="CTe41260111111111000191570010000000021000000002"><ide><nCT>2</nCT><serie>1</serie><mod>57</mod><tpCTe>1</tpCTe><UFIni>SP</UFIni><UFFim>PR</UFFim><toma3><toma>3</toma></toma3></ide><emit><CNPJ>33333333000173</CNPJ></emit><dest><CNPJ>22222222000182</CNPJ></dest><vPrest><vTPrest>50.00</vTPrest></vPrest><infCteComp><chCTe>${chaveOrigCte}</chCTe></infCteComp></infCte></CTe><protCTe><infProt><cStat>100</cStat></infProt></protCTe></cteProc>`);
  assert.equal(cteComp.tpCTe, '1');
  assert.equal(cteComp.tipoCteDescricao, 'COMPLEMENTAR');
  assert.equal(cteComp.chaveCteComplementado, chaveOrigCte);
  assert.equal(cteComp.integridadeDocumental?.autorizada, true);

  const cteAnu = extrairDadosXmlCte(`<cteProc><CTe><infCte Id="CTe41260111111111000191570010000000031000000003"><ide><nCT>3</nCT><serie>1</serie><mod>57</mod><tpCTe>2</tpCTe><UFIni>SP</UFIni><UFFim>PR</UFFim><toma3><toma>3</toma></toma3></ide><emit><CNPJ>33333333000173</CNPJ></emit><dest><CNPJ>22222222000182</CNPJ></dest><vPrest><vTPrest>50.00</vTPrest></vPrest></infCte></CTe><protCTe><infProt><cStat>101</cStat></infProt></protCTe></cteProc>`);
  assert.equal(cteAnu.tpCTe, '2');
  assert.equal(cteAnu.tipoCteDescricao, 'ANULACAO');
  assert.equal(cteAnu.integridadeDocumental?.status, 'CANCELADA');
  const rateioAnu = ratearCteSobreItensNfe(
    [{ index: 1, cProd: 'A', vProd: 100, qCom: 1 }],
    cteAnu,
    { cnpjEmpresaAtiva: '22222222000182' }
  );
  assert.equal(rateioAnu.aplicado, false);
  assert.match(rateioAnu.motivoBloqueio || '', /Anulação/i);
});

// ============================================================================
// A1-2: CRÉDITOS CRT 1/2/3/4, LEI 14.592/2023 + IPI N/REC, ADI 15/2007, CIAP
// ============================================================================

test('A1-2 Créditos Caso 1 (Lucro Real IPI n/rec + Tema 69), Caso 2 (CRT 1/2/4 + ADI 15/2007), CIAP 1/48 e CST 2d SN_SUBLIMITE', () => {
  // Caso 1: qCom=10, vProd=1000, vDesc=50, vFrete=100, vSeg=20, vOutro=30, vIPI=100, vICMS=120 -> Base=1080 -> 99.90 (PIS 17.82 + COFINS 82.08)
  const c1 = classificarCreditosItemEntrada({
    vProd: 1000,
    vDesc: 50,
    vFrete: 100,
    vSeg: 20,
    vOutro: 30,
    vIPI: 100,
    vICMS: 120,
    vPIS: 16.5,
    vCOFINS: 76.0,
    crtEmitente: '3',
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'revenda',
    ehIndustria: false,
  });
  assert.equal(c1.creditoEfetivadoCusto.icmsProprio, 120);
  assert.equal(c1.memoriaPisCofins?.baseCalculoPisCofins, 1080);
  assert.equal(c1.memoriaPisCofins?.icmsExcluidoTema69, 120);
  assert.equal(c1.memoriaPisCofins?.ipiNaoRecuperavelIncluido, 100);
  assert.equal(c1.creditoEfetivadoCusto.pis, 17.82);
  assert.equal(c1.creditoEfetivadoCusto.cofins, 82.08);
  assert.equal(c1.creditoEfetivadoCusto.total, 219.9);

  // Caso 2a: Emitente MEI CRT 4 -> ICMS=0 e PIS/COFINS=0
  const cMei = classificarCreditosItemEntrada({
    vProd: 1000,
    vICMS: 120,
    crtEmitente: '4',
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'revenda',
  });
  assert.equal(cMei.creditoAdmitidoRegra.icmsProprio, 0);
  assert.equal(cMei.creditoAdmitidoRegra.pis, 0);
  assert.equal(cMei.creditoAdmitidoRegra.cofins, 0);

  // Caso 2b: Emitente SN CRT 1 com pCredSN=2.5 (sem vCredICMSSN) -> ICMS=25.00 + PIS/COFINS 9.25% (ADI 15/2007)
  const cSnPcred = classificarCreditosItemEntrada({
    vProd: 1000,
    pCredSN: 2.5,
    crtEmitente: '1',
    emitenteSnIsentoPr: false,
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'revenda',
  });
  assert.equal(cSnPcred.creditoAdmitidoRegra.icmsProprio, 25);
  assert.equal(cSnPcred.memoriaPisCofins?.emitenteSimplesAdi15, true);
  assert.equal(cSnPcred.creditoAdmitidoRegra.pis, 16.5);
  assert.equal(cSnPcred.creditoAdmitidoRegra.cofins, 76);

  // Caso 2c: Emitente SN CRT 1 com produto monofásico -> bloqueia PIS/COFINS
  const cSnMono = classificarCreditosItemEntrada({
    vProd: 1000,
    ncm: '22030000',
    crtEmitente: '1',
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'revenda',
  });
  assert.equal(cSnMono.creditoAdmitidoRegra.pis, 0);
  assert.equal(cSnMono.creditoAdmitidoRegra.cofins, 0);

  // Caso 2d: Emitente SN Sublimite CRT 2 -> transfere ICMS normal (120)
  const cCrt2Emit = classificarCreditosItemEntrada({
    vProd: 1000,
    vICMS: 120,
    crtEmitente: '2',
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'revenda',
  });
  assert.equal(cCrt2Emit.creditoAdmitidoRegra.icmsProprio, 120);

  // Caso 2e: Adquirente SN_SUBLIMITE (CRT 2) -> entrada credita ICMS e saída gera CST 2 dígitos
  const cCrt2Adq = classificarCreditosItemEntrada({
    vProd: 1000,
    vICMS: 120,
    vPIS: 16.5,
    vCOFINS: 76,
    crtEmitente: '3',
    regimeAdquirente: 'SN_SUBLIMITE',
    destinacao: 'revenda',
  });
  assert.equal(cCrt2Adq.creditoAdmitidoRegra.icmsProprio, 120);
  assert.equal(cCrt2Adq.creditoAdmitidoRegra.pis, 0);
  const saidaCrt2 = resolverTributacaoSaida({
    ncm: '84713012',
    regime: 'SN_SUBLIMITE',
    crt: '2',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    operacao: 'interna',
    anoBase: 2026,
  });
  assert.equal(saidaCrt2.regimeNormalizado, 'SN_SUBLIMITE');
  assert.equal(saidaCrt2.tipoCodigoIcms, 'CST');
  assert.equal(saidaCrt2.cstOuCsosnIcms, '00');

  // Ativo Imobilizado: CIAP 1/48 (PR020021)
  const cAtivo = classificarCreditosItemEntrada({
    vProd: 1000,
    vICMS: 120,
    vDifal: 120,
    crtEmitente: '3',
    regimeAdquirente: 'LUCRO_REAL',
    destinacao: 'ativo_imobilizado',
  });
  assert.equal(cAtivo.modalidadeApropriacaoIcms, 'CIAP_48_AVOS');
  assert.equal(cAtivo.ciapInformativo?.codigoAjusteEfd, 'PR020021');
  assert.equal(cAtivo.ciapInformativo?.parcelaMensalCiap, 5); // 240 / 48 = 5.00
  assert.equal(cAtivo.creditoEfetivadoCusto.icmsProprio, 5);
});

// ============================================================================
// A1-3: PARIDADE DOS 3 MOTORES DIFAL PR + DECIMAL HALF_EVEN + DEP-1 / DEP-6
// ============================================================================

test('A1-3 Paridade dos 3 motores DIFAL PR (Caso 3 = R$ 141,61 / FECOP R$ 0,00), prazo unificado e precisão HALF_EVEN', () => {
  const notaCaso3 = {
    identificacao: { numero: '300', dataEmissao: '2026-06-15' },
    emitente: { uf: 'SP', crt: '3' },
    destinatario: { uf: 'PR' },
    itens: [
      {
        index: 1,
        cProd: 'C3',
        xProd: 'EQUIPAMENTO USO CONSUMO',
        ncm: '84713012',
        cfop: '6102', // CFOP do fornecedor não deve anular destinacaoPadrao='uso_consumo'
        vProd: 1000,
        vDesc: 50,
        vFrete: 100,
        vSeg: 20,
        vOutro: 30,
        tributos: { cstIcms: '00', orig: 0, pICMS: 12, vICMS: 120, vIPI: 100 },
      },
    ],
  };

  // Motor 1: lib/engine/difal-pr.ts
  const m1LR = auditarDifalNotaEntrada(notaCaso3, {
    crtDestinatario: '3',
    destinacaoPadrao: 'uso_consumo',
  });
  const m1SN = apurarDifalEntradaPR({
    ncm: '84713012',
    finalidadeEntrada: 'uso_consumo',
    crtEmitente: '3',
    crtDestinatario: '1',
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-15',
    vProd: 1000,
    vDesc: 50,
    vFrete: 100,
    vSeg: 20,
    vOutro: 30,
    vIpi: 100,
    pIcmsOrigemPct: 12,
    vIcmsOrigem: 120,
  });

  // Motor 2: lib/fiscal/difal-pr.ts
  const m2LR = apurarDemonstrativoDifalEntradaPR(notaCaso3, {
    crtDestinatario: '3',
    destinacaoPadrao: 'uso_consumo',
  });
  const m2SN = apurarDemonstrativoDifalEntradaPR(notaCaso3, {
    crtDestinatario: '1',
    destinacaoPadrao: 'uso_consumo',
  });

  // Motor 3: lib/marco-legal.ts (inclusive metodologia='base_unica' forçada para SN -> PR exige Base Dupla)
  const m3LR = calcularDifalDetalhado({
    valorOperacao: 1200,
    aliqInterestadualPct: 12,
    aliqInternaDestinoPct: 19.5,
    ufDestino: 'PR',
    metodologia: 'base_dupla',
    incluirFcp: true,
    marco,
    vIpi: 100,
    vIcmsOrigem: 120,
  });
  const m3SN = calcularDifalDetalhado({
    valorOperacao: 1200,
    aliqInterestadualPct: 12,
    aliqInternaDestinoPct: 19.5,
    ufDestino: 'PR',
    metodologia: 'base_unica',
    incluirFcp: true,
    marco,
    vIpi: 100,
    vIcmsOrigem: 120,
    crtDestinatario: '1',
  });

  // Todos devem concordar em R$ 141,61 de DIFAL e R$ 0,00 de FECOP
  assert.equal(m1LR.resumoDifalNota.totalDifalGeral, 141.61);
  assert.equal(m1LR.resumoDifalNota.totalFecopGeral, 0);
  assert.equal(m1SN.valorDebitoDifal, 141.61);
  assert.equal(m1SN.valorDebitoFecop, 0);
  assert.equal(m2LR.somatorio.totalDifalPrincipal, 141.61);
  assert.equal(m2LR.somatorio.totalFecop, 0);
  assert.equal(m2SN.somatorio.totalDifalPrincipal, 141.61);
  assert.equal(m2SN.somatorio.totalFecop, 0);
  assert.equal(m3LR.metodologia, 'base_dupla');
  assert.equal(m3LR.valorDifalLiquido, 141.61);
  assert.equal(m3LR.valorFcpDestino, 0);
  assert.equal(m3SN.metodologia, 'base_dupla');
  assert.equal(m3SN.valorDifalLiquido, 141.61);
  assert.equal(m3SN.valorFcpDestino, 0);

  // NCM com FECOP real no PR (33030010 -> 2%) deve manter paridade nos 3 motores
  const fcpEng = apurarDifalEntradaPR({
    ncm: '33030010',
    finalidadeEntrada: 'uso_consumo',
    crtEmitente: '3',
    crtDestinatario: '3',
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-15',
    vProd: 1000,
    pIcmsOrigemPct: 4,
    vIcmsOrigem: 40,
  });
  const fcpFis = calcularDifalItemEntradaPR({
    ncm: '33030010',
    destinacao: 'uso_consumo',
    crtEmitente: '3',
    crtDestinatario: '3',
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-15',
    vProd: 1000,
    pIcmsOrigemPct: 4,
    vIcmsOrigem: 40,
  });
  const fcpMar = calcularDifalDetalhado({
    ncm: '33030010',
    valorOperacao: 1000,
    aliqInterestadualPct: 4,
    aliqInternaDestinoPct: 23,
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-15',
    incluirFcp: true,
    marco,
  });
  assert.equal(fcpEng.valorDebitoFecop, 25.6);
  assert.equal(fcpFis.valorFecop, 25.6);
  assert.equal(fcpMar.valorFcpDestino, 25.6);

  // Prazo SN unificado (Dia 3 do 2º mês subsequente) e CRT 2 como Normal (Dia 12 + PR020021 + CIAP 1/48)
  const prazoSNFis = calcularPrazoRecolhimentoDifalPR('2026-06-15', 'simples_nacional', true);
  assert.equal(prazoSNFis.dataVencimento, '2026-08-03');
  assert.match(m1SN.vencimento || '', /Dia 3 do 2º mês/i);

  const difalAtivoCrt2 = apurarDifalEntradaPR({
    ncm: '84713012',
    finalidadeEntrada: 'ativo_imobilizado',
    crtEmitente: '3',
    crtDestinatario: '2',
    ufEmitente: 'SP',
    ufDestinatario: 'PR',
    dataFatoGerador: '2026-06-15',
    vProd: 1000,
    pIcmsOrigemPct: 12,
    vIcmsOrigem: 120,
  });
  assert.equal(difalAtivoCrt2.ciapBlocoG, true);
  assert.equal(difalAtivoCrt2.codigoAjusteEfd, 'PR020021');
  assert.match(difalAtivoCrt2.vencimento || '', /Dia 12/i);
  assert.ok((difalAtivoCrt2.parcelaMensalCiap ?? 0) > 0);

  // Precisão DecimalHalfEven nos pontos onde IEEE-754 + Number.EPSILON falhava
  assert.equal(r2HalfEven(35.855), 35.86);
  assert.equal(r2HalfEven(10.075), 10.08);

  // Guard DEP-1: zero node:* nos módulos isomórficos alterados na Camada 1
  const modulosA1 = [
    'lib/math/decimal-fiscal.ts',
    'lib/extrator-nfe-types.ts',
    'lib/extrator-nfe.ts',
    'lib/fiscal/extrator-cte.ts',
    'lib/fiscal/credito-tributario.ts',
    'lib/fiscal/matriz-tributaria-saida.ts',
    'lib/engine/difal-pr.ts',
    'lib/fiscal/difal-pr.ts',
    'lib/marco-legal.ts',
  ];
  for (const rel of modulosA1) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.ok(
      !/\b(?:from\s+['"]node:fs|import\s*\(\s*['"]node:fs|require\s*\(\s*['"]node:fs)/.test(src),
      `${rel} não pode importar node:fs (DEP-1)`,
    );
  }
});
